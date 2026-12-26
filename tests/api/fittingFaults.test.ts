import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import express from 'express';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-fitting-api-'));
const tempDbPath = path.join(tempDir, 'test.db');
const prevDbPath = process.env.AINVENTORY_DB_PATH;
process.env.AINVENTORY_DB_PATH = tempDbPath;

const dbMod = await import('../../server/db.js');
const { default: db, initDb, hashPassword, closeAndFlushDatabase } = dbMod;
await initDb();

const rbacMod = await import('../../server/rbac.js');
const { ensureRbacSchemaAndSeeds, assignUserRole } = rbacMod;
await ensureRbacSchemaAndSeeds(db);

const closetMod = await import('../../server/closetService.js');
const { ensureClosetSchemaAndBackfill } = closetMod;
await ensureClosetSchemaAndBackfill(db);

const quotaMod = await import('../../server/aiQuotaService.js');
const {
  MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY,
  QUOTA_WINDOW_MS,
  ensureAiQuotaTable,
  getUserAiQuotaSnapshot,
} = quotaMod;
await ensureAiQuotaTable(db);

const tokenMod = await import('../../server/sessionTokenStore.js');
const { hashSessionToken } = tokenMod;

const routerMod = await import('../../server/vtonRouter.js');
const { createVtonRouter } = routerMod;

const { encodeRgbaToPngDataUrl } = await import('../../server/vtonQcMiddleware.js');

const consentMod = await import('../../server/aiProcessingConsent.js');
const { createAiConsentRequiredError } = consentMod;

const geminiVtonMod = await import('../../server/vton/gemini.js');
const { generateWithGeminiModelChain } = geminiVtonMod;

const jobMod = await import('../../server/vtonJobService.js');
const { createVtonProviderCallTracker } = jobMod;

// The smallest picture the server takes for a real one: 64x64.
const TINY_PNG_DATA_URL = encodeRgbaToPngDataUrl(
  64,
  64,
  new Uint8ClampedArray(64 * 64 * 4).fill(255)
);

const servers: http.Server[] = [];

async function seedConsentedMember(tag: string) {
  const username = `ff_member_${tag}_${crypto.randomBytes(3).toString('hex')}`;
  const closet = `closet_${username}`;
  const nowIso = new Date().toISOString();
  const inserted = await db
    .prepare(
      `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, ai_processing_consent_at, verified_at)
       VALUES (?, ?, ?, ?, 'member', ?, ?, ?)`
    )
    .run(username, `${username}@example.test`, hashPassword('pw-test-12345'), username, closet, nowIso, nowIso);
  const userId = Number(inserted.lastInsertRowid);
  await assignUserRole(db, userId, 'member');
  const rawToken = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await db
    .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashSessionToken(rawToken), userId, expiresAt);
  return { userId, token: rawToken, closet };
}

async function startRouterServer(options: Record<string, unknown>) {
  const app = express();
  app.use('/api/vton', createVtonRouter({ db, ...options }));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return `http://127.0.0.1:${addr.port}`;
}

async function postJson(
  baseUrl: string,
  routePath: string,
  token: string,
  rawBody: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: rawBody,
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

async function getJson(
  baseUrl: string,
  routePath: string,
  token: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

async function getVtonQuota(userId: number) {
  const snapshot = await getUserAiQuotaSnapshot(db, {
    userId,
    role: 'member',
    subscriptionTier: 'free',
  });
  return snapshot.vton;
}

async function waitForTerminalJob(
  baseUrl: string,
  jobId: string,
  token: string,
  label: string
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const polled = await getJson(baseUrl, `/api/vton/jobs/${encodeURIComponent(jobId)}`, token);
    assert.equal(polled.status, 200, `${label} poll status`);
    const candidate = polled.body.job;
    if (
      candidate &&
      typeof candidate === 'object' &&
      !Array.isArray(candidate) &&
      'status' in candidate &&
      (candidate.status === 'completed' || candidate.status === 'failed')
    ) {
      return candidate as Record<string, unknown>;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`${label} reached terminal state`);
}

async function submitJobAndWait(
  baseUrl: string,
  token: string,
  payload: Record<string, unknown>,
  label: string
): Promise<Record<string, unknown>> {
  const created = await postJson(baseUrl, '/api/vton/jobs', token, JSON.stringify(payload));
  assert.equal(created.status, 202, label);
  const initialJob = created.body.job;
  if (
    typeof initialJob !== 'object' ||
    initialJob === null ||
    !('id' in initialJob) ||
    typeof initialJob.id !== 'string'
  ) {
    assert.fail(`${label} returned job id`);
  }
  return waitForTerminalJob(baseUrl, initialJob.id, token, label);
}

async function backdateUserVtonLogs(userId: number, ageMs = QUOTA_WINDOW_MS + 60_000) {
  const pastIso = new Date(Date.now() - ageMs).toISOString();
  await db
    .prepare(
      "UPDATE ai_usage_logs SET created_at = ? WHERE user_id = ? AND feature = 'vton_synthesize'"
    )
    .run(pastIso, String(userId));
}

function createGatedJobsDb() {
  let armed = false;
  let releaseRunning: (() => void) | null = null;
  let runningGate = Promise.resolve();
  const gatedDb = {
    dialect: db.dialect,
    exec: (sql: string) => db.exec(sql),
    get: (sql: string, ...args: unknown[]) => db.get(sql, ...args),
    all: (sql: string, ...args: unknown[]) => db.all(sql, ...args),
    run: (sql: string, ...args: unknown[]) => db.run(sql, ...args),
    transaction: <T>(work: (txDb: typeof db) => Promise<T>) => db.transaction(work),
    prepare: (sql: string) => {
      const stmt = db.prepare(sql);
      if (sql.includes('UPDATE vton_jobs')) {
        return {
          get: (...args: unknown[]) => stmt.get(...args),
          all: (...args: unknown[]) => stmt.all(...args),
          run: async (...args: unknown[]) => {
            if (armed && args[0] === 'running') {
              armed = false;
              await runningGate;
            }
            return stmt.run(...args);
          },
        };
      }
      return stmt;
    },
  };
  return {
    gatedDb,
    armGate: () => {
      armed = true;
      runningGate = new Promise<void>((resolve) => {
        releaseRunning = resolve;
      });
    },
    releaseGate: () => {
      releaseRunning?.();
      releaseRunning = null;
    },
  };
}

const NO_PICTURE_FALLBACK_RESULT: Record<string, unknown> = {
  ok: true,
  provider: 'flatlay-fallback',
  geminiUsed: false,
  compositeImageUrl: null,
  fallbackReason: 'gemini_empty_image_part',
};

const SUCCESS_VTON_RESULT: Record<string, unknown> = {
  ok: true,
  provider: 'gemini-vton',
  geminiUsed: true,
  layout: 'turnaround_4x2',
  compositeImageUrl: TINY_PNG_DATA_URL,
  equippedSlots: ['top'],
};

const STANDARD_SYNTH_PAYLOAD: Record<string, unknown> = {
  turnaroundSheet: true,
  turnaroundLayout: 'turnaround_4x2',
  slots: { top: { id: 101, name: 'Tee', category: 'top' } },
};

async function runNoPictureAttempt(
  directBaseUrl: string,
  jobsBaseUrl: string,
  token: string,
  kind: 'direct-fallback' | 'direct-throw' | 'job-fallback' | 'job-throw',
  label: string
): Promise<{ quotaRefunded: boolean; message: string }> {
  if (kind === 'direct-fallback') {
    const res = await postJson(
      directBaseUrl,
      '/api/vton/synthesize',
      token,
      JSON.stringify(STANDARD_SYNTH_PAYLOAD)
    );
    assert.equal(res.status, 200, `${label} status`);
    return {
      quotaRefunded: Boolean(res.body.quotaRefunded),
      message: String(res.body.stageLabel || ''),
    };
  }
  if (kind === 'direct-throw') {
    const res = await postJson(
      directBaseUrl,
      '/api/vton/synthesize',
      token,
      JSON.stringify(STANDARD_SYNTH_PAYLOAD)
    );
    assert.equal(res.status, 500, `${label} status`);
    return {
      quotaRefunded: Boolean(res.body.quotaRefunded),
      message: String(res.body.error || ''),
    };
  }
  const finalJob = await submitJobAndWait(jobsBaseUrl, token, STANDARD_SYNTH_PAYLOAD, label);
  assert.equal(finalJob.status, kind === 'job-throw' ? 'failed' : 'completed', `${label} status`);
  return {
    quotaRefunded: Boolean(finalJob.quotaRefunded),
    message: String(finalJob.stageLabel || ''),
  };
}

after(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
    )
  );
  closeAndFlushDatabase();
  if (prevDbPath === undefined) delete process.env.AINVENTORY_DB_PATH;
  else process.env.AINVENTORY_DB_PATH = prevDbPath;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('fittingFaults api', () => {
  test('1: angle 0 repair stays single-angle while legacy bare front request stays 4x2', async () => {
    let capturedParams: Record<string, unknown> | null = null;
    const baseUrl = await startRouterServer({
      maxQcAttempts: 1,
      synthesizeVtonLookImpl: async (params: Record<string, unknown>) => {
        // Keep the first request params; 1x1 test fixtures trigger a single-front QC rescue retry.
        if (capturedParams === null) capturedParams = params;
        return {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          layout: params.turnaroundSheet ? 'turnaround_4x2' : 'single',
          viewAngleDeg: params.viewAngleDeg,
          compositeImageUrl: TINY_PNG_DATA_URL,
          equippedSlots: ['top'],
        };
      },
    });

    const cases: Array<{
      name: string;
      payload: Record<string, unknown>;
      expectTurnaround: boolean;
      expectLayout: string | null;
    }> = [
      {
        name: 'angle 0 with explicit angleRepair flag',
        payload: { turnaroundSheet: false, viewAngleDeg: 0, angleRepair: true },
        expectTurnaround: false,
        expectLayout: null,
      },
      {
        name: 'angle 0 matching angleRepair.ts (skipVisionQc: true)',
        payload: { turnaroundSheet: false, viewAngleDeg: 0, skipVisionQc: true },
        expectTurnaround: false,
        expectLayout: null,
      },
      {
        name: 'angle 0 with correctionHint',
        payload: { turnaroundSheet: false, viewAngleDeg: 0, correctionHint: 'fix collar' },
        expectTurnaround: false,
        expectLayout: null,
      },
      {
        name: 'angle 0 with masterAnchorDataUrl',
        payload: {
          turnaroundSheet: false,
          viewAngleDeg: 0,
          masterAnchorDataUrl: TINY_PNG_DATA_URL,
        },
        expectTurnaround: false,
        expectLayout: null,
      },
      {
        name: 'angle 90 repair',
        payload: { turnaroundSheet: false, viewAngleDeg: 90 },
        expectTurnaround: false,
        expectLayout: null,
      },
      {
        name: 'legacy bare front request still upgrades to 4x2',
        payload: { turnaroundSheet: false, viewAngleDeg: 0 },
        expectTurnaround: true,
        expectLayout: 'turnaround_4x2',
      },
      {
        name: 'explicit turnaroundSheet: true',
        payload: { turnaroundSheet: true, viewAngleDeg: 0 },
        expectTurnaround: true,
        expectLayout: null,
      },
    ];

    for (const [idx, tc] of cases.entries()) {
      const user = await seedConsentedMember(`angle_${idx}`);
      capturedParams = null;
      const res = await postJson(baseUrl, '/api/vton/synthesize', user.token, JSON.stringify(tc.payload));
      assert.equal(res.status, 200, tc.name);
      assert.ok(capturedParams, `${tc.name} invoked synthesizer`);
      const params = capturedParams as Record<string, unknown>;
      assert.equal(params.turnaroundSheet, tc.expectTurnaround, `${tc.name} turnaroundSheet`);
      assert.equal(params.turnaroundLayout, tc.expectLayout, `${tc.name} turnaroundLayout`);
    }
  });

  test('2: flatlay-fallback or no-picture synthesis refunds the member daily try exactly once', async () => {
    const cases: Array<{
      name: string;
      payload: Record<string, unknown>;
      result: Record<string, unknown>;
      expectUsed: number;
      expectRefunded: number;
    }> = [
      {
        name: 'immediate flatlay-fallback',
        payload: { turnaroundSheet: true },
        result: {
          ok: true,
          provider: 'flatlay-fallback',
          geminiUsed: false,
          compositeImageUrl: null,
          fallbackReason: 'gemini_empty_image_part',
        },
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'provider flatlay-fallback even with url field',
        payload: { turnaroundSheet: true },
        result: {
          ok: true,
          provider: 'flatlay-fallback',
          geminiUsed: true,
          compositeImageUrl: TINY_PNG_DATA_URL,
          fallbackReason: 'qc_validation_failed',
        },
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'missing compositeImageUrl even with geminiUsed true',
        payload: { turnaroundSheet: true },
        result: {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          compositeImageUrl: null,
          fallbackReason: 'empty_image',
        },
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'single non-zero angle QC failure -> flatlay-fallback',
        payload: { turnaroundSheet: false, viewAngleDeg: 90, skipVisionQc: true },
        result: {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          layout: 'single',
          viewAngleDeg: 90,
          compositeImageUrl: 'data:image/png;base64,bm90LWEtcG5n',
          equippedSlots: ['top'],
        },
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'successful picture consumes 1 try',
        payload: { turnaroundSheet: true, turnaroundLayout: 'turnaround_4x2' },
        result: {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          layout: 'turnaround_4x2',
          compositeImageUrl: TINY_PNG_DATA_URL,
          equippedSlots: ['top'],
        },
        expectUsed: 1,
        expectRefunded: 0,
      },
    ];

    for (const [idx, tc] of cases.entries()) {
      const user = await seedConsentedMember(`quota_${idx}`);
      const baseUrl = await startRouterServer({
        maxQcAttempts: 1,
        qcLogFilePath: path.join(tempDir, `qc-${idx}.jsonl`),
        synthesizeVtonLookImpl: async () => tc.result,
      });

      const res = await postJson(baseUrl, '/api/vton/synthesize', user.token, JSON.stringify(tc.payload));
      assert.equal(res.status, 200, tc.name);

      const snapshot = await getUserAiQuotaSnapshot(db, {
        userId: user.userId,
        role: 'member',
        subscriptionTier: 'free',
      });
      assert.equal(snapshot.vton.used, tc.expectUsed, `${tc.name} used`);
      assert.equal(snapshot.vton.refunded, tc.expectRefunded, `${tc.name} refunded`);
    }
  });

  test('3: bad or forbidden preview requests do not use up the daily preview count', async () => {
    const user = await seedConsentedMember('preview');
    const baseUrl = await startRouterServer({
      maxDailyPreviewsPerUser: 2,
      meanflowPreviewConfig: { configured: false, canaryPct: 0, nfe: 4 },
      geminiFastPreviewImpl: async () => ({
        ok: true,
        imageUrl: TINY_PNG_DATA_URL,
        provider: 'gemini-fast-preview',
        model: 'mock-preview',
        latencyMs: 1,
      }),
    });

    const invalidCases: Array<{ name: string; rawBody: string; expectedStatus: number }> = [
      { name: 'malformed JSON', rawBody: '{not-json', expectedStatus: 400 },
      { name: 'array body', rawBody: '[]', expectedStatus: 400 },
      { name: 'primitive string body', rawBody: '"hello"', expectedStatus: 400 },
      {
        name: 'forbidden closet',
        rawBody: JSON.stringify({ closet: 'someone_elses_closet', slots: {} }),
        expectedStatus: 403,
      },
    ];

    for (const tc of invalidCases) {
      const res = await postJson(baseUrl, '/api/vton/preview', user.token, tc.rawBody);
      assert.equal(res.status, tc.expectedStatus, tc.name);
    }

    const ok1 = await postJson(
      baseUrl,
      '/api/vton/preview',
      user.token,
      JSON.stringify({ closet: user.closet, slots: {} })
    );
    const ok2 = await postJson(
      baseUrl,
      '/api/vton/preview',
      user.token,
      JSON.stringify({ closet: user.closet, slots: {} })
    );
    const limited = await postJson(
      baseUrl,
      '/api/vton/preview',
      user.token,
      JSON.stringify({ closet: user.closet, slots: {} })
    );

    assert.equal(ok1.status, 200, 'first valid preview allowed');
    assert.equal(ok2.status, 200, 'second valid preview allowed');
    assert.equal(limited.status, 429, 'third valid preview hits daily cap');
    assert.equal(limited.body.code, 'DAILY_PREVIEW_QUOTA_EXCEEDED');
  });

  test('4: POST /api/vton/jobs refunds the daily try once on flatlay-fallback or no-picture completion', async () => {
    const cases: Array<{
      name: string;
      result?: Record<string, unknown>;
      throwMessage?: string;
      expectStatus: 'completed' | 'failed';
      expectQuotaRefunded: boolean;
      expectUsed: number;
      expectRefunded: number;
    }> = [
      {
        name: 'immediate flatlay-fallback',
        result: {
          ok: true,
          provider: 'flatlay-fallback',
          geminiUsed: false,
          compositeImageUrl: null,
          fallbackReason: 'gemini_empty_image_part',
        },
        expectStatus: 'completed',
        expectQuotaRefunded: true,
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'provider flatlay-fallback even with url field',
        result: {
          ok: true,
          provider: 'flatlay-fallback',
          geminiUsed: true,
          compositeImageUrl: TINY_PNG_DATA_URL,
          fallbackReason: 'qc_validation_failed',
        },
        expectStatus: 'completed',
        expectQuotaRefunded: true,
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'missing compositeImageUrl even with geminiUsed true',
        result: {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          compositeImageUrl: null,
          fallbackReason: 'empty_image',
        },
        expectStatus: 'completed',
        expectQuotaRefunded: true,
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'blank compositeImageUrl string',
        result: {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          compositeImageUrl: '   ',
          fallbackReason: 'empty_image',
        },
        expectStatus: 'completed',
        expectQuotaRefunded: true,
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'geminiUsed false even with url field',
        result: {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: false,
          compositeImageUrl: TINY_PNG_DATA_URL,
          fallbackReason: 'fallback_used',
        },
        expectStatus: 'completed',
        expectQuotaRefunded: true,
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'thrown executor failure',
        throwMessage: 'upstream timeout',
        expectStatus: 'failed',
        expectQuotaRefunded: true,
        expectUsed: 0,
        expectRefunded: 1,
      },
      {
        name: 'successful picture consumes 1 try',
        result: {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          layout: 'turnaround_4x2',
          compositeImageUrl: TINY_PNG_DATA_URL,
          equippedSlots: ['top'],
        },
        expectStatus: 'completed',
        expectQuotaRefunded: false,
        expectUsed: 1,
        expectRefunded: 0,
      },
    ];

    for (const [idx, tc] of cases.entries()) {
      const user = await seedConsentedMember(`job_${idx}`);
      const baseUrl = await startRouterServer({
        synthesizeVtonLookImpl: async () => {
          if (tc.throwMessage) throw new Error(tc.throwMessage);
          return tc.result ?? {};
        },
      });

      const finalJob = await submitJobAndWait(
        baseUrl,
        user.token,
        { turnaroundSheet: true, turnaroundLayout: 'turnaround_4x2' },
        tc.name
      );
      assert.equal(finalJob.status, tc.expectStatus, `${tc.name} status`);
      assert.equal(finalJob.quotaRefunded, tc.expectQuotaRefunded, `${tc.name} quotaRefunded`);

      const vtonQuota = await getVtonQuota(user.userId);
      assert.equal(vtonQuota.used, tc.expectUsed, `${tc.name} used`);
      assert.equal(vtonQuota.refunded, tc.expectRefunded, `${tc.name} refunded`);
    }
  });

  test('5: no-picture and post-call error refunds stop after 3 per member per day, reset next day, and report truthfully', async () => {
    assert.equal(MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY, 3);

    const directFallbackUrl = await startRouterServer({
      maxQcAttempts: 1,
      synthesizeVtonLookImpl: async () => NO_PICTURE_FALLBACK_RESULT,
    });
    const directThrowUrl = await startRouterServer({
      maxQcAttempts: 1,
      synthesizeVtonLookImpl: async () => {
        throw new Error('upstream exploded after provider call');
      },
    });
    const jobsFallbackUrl = await startRouterServer({
      synthesizeVtonLookImpl: async () => NO_PICTURE_FALLBACK_RESULT,
    });
    const jobsThrowUrl = await startRouterServer({
      synthesizeVtonLookImpl: async () => {
        throw new Error('upstream timeout after provider call');
      },
    });

    type AttemptKind = 'direct-fallback' | 'direct-throw' | 'job-fallback' | 'job-throw';
    const cases: Array<{ name: string; sequence: AttemptKind[]; verifyExhaustsDailyLimit?: boolean }> = [
      {
        name: 'direct route no-picture fallback',
        sequence: ['direct-fallback', 'direct-fallback', 'direct-fallback', 'direct-fallback'],
        verifyExhaustsDailyLimit: true,
      },
      {
        name: 'direct route thrown error after provider call',
        sequence: ['direct-throw', 'direct-throw', 'direct-throw', 'direct-throw'],
      },
      {
        name: 'jobs route no-picture fallback',
        sequence: ['job-fallback', 'job-fallback', 'job-fallback', 'job-fallback'],
      },
      {
        name: 'jobs route thrown error after provider call',
        sequence: ['job-throw', 'job-throw', 'job-throw', 'job-throw'],
      },
      {
        name: 'shared DB count across direct and jobs routes',
        sequence: ['direct-fallback', 'direct-throw', 'job-fallback', 'job-throw', 'direct-fallback'],
      },
    ];

    const pickUrl = (kind: AttemptKind) => {
      if (kind === 'direct-fallback') return { direct: directFallbackUrl, jobs: jobsFallbackUrl };
      if (kind === 'direct-throw') return { direct: directThrowUrl, jobs: jobsThrowUrl };
      if (kind === 'job-fallback') return { direct: directFallbackUrl, jobs: jobsFallbackUrl };
      return { direct: directThrowUrl, jobs: jobsThrowUrl };
    };

    for (const [idx, tc] of cases.entries()) {
      const user = await seedConsentedMember(`refund_cap_${idx}`);
      for (const [stepIdx, kind] of tc.sequence.entries()) {
        const runNo = stepIdx + 1;
        const urls = pickUrl(kind);
        const outcome = await runNoPictureAttempt(
          urls.direct,
          urls.jobs,
          user.token,
          kind,
          `${tc.name} #${runNo}`
        );
        const expectRefund = runNo <= MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY;
        assert.equal(outcome.quotaRefunded, expectRefund, `${tc.name} #${runNo} quotaRefunded`);
        assert.equal(
          outcome.message.includes('환불'),
          expectRefund,
          `${tc.name} #${runNo} message must match refund outcome (${outcome.message})`
        );

        const q = await getVtonQuota(user.userId);
        const expectedUsed = expectRefund ? 0 : runNo - MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY;
        const expectedRefunded = Math.min(runNo, MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY);
        assert.equal(q.used, expectedUsed, `${tc.name} #${runNo} used`);
        assert.equal(q.refunded, expectedRefunded, `${tc.name} #${runNo} refunded`);
      }

      if (tc.verifyExhaustsDailyLimit) {
        // After the 4th run stayed used (1/3), 5th and 6th also stay used, and 7th is refused with 429.
        for (const extraRun of [5, 6]) {
          const urls = pickUrl('direct-fallback');
          const outcome = await runNoPictureAttempt(
            urls.direct,
            urls.jobs,
            user.token,
            'direct-fallback',
            `${tc.name} #${extraRun}`
          );
          assert.equal(outcome.quotaRefunded, false, `${tc.name} #${extraRun} stays used`);
          assert.equal(outcome.message.includes('환불'), false);
        }
        const blocked = await postJson(
          directFallbackUrl,
          '/api/vton/synthesize',
          user.token,
          JSON.stringify(STANDARD_SYNTH_PAYLOAD)
        );
        assert.equal(blocked.status, 429, `${tc.name} #7 hits daily quota`);
        assert.equal(blocked.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');
      }

      // Next day (past rolling 24h window): refund cap resets and a new no-picture run is refunded.
      await backdateUserVtonLogs(user.userId);
      const nextKind = tc.sequence[0];
      const nextUrls = pickUrl(nextKind);
      const nextDay = await runNoPictureAttempt(
        nextUrls.direct,
        nextUrls.jobs,
        user.token,
        nextKind,
        `${tc.name} next day`
      );
      assert.equal(nextDay.quotaRefunded, true, `${tc.name} next day refunded`);
      assert.equal(nextDay.message.includes('환불'), true, `${tc.name} next day message`);
      const qNext = await getVtonQuota(user.userId);
      assert.equal(qNext.used, 0, `${tc.name} next day used`);
      assert.equal(qNext.refunded, 1, `${tc.name} next day refunded count`);
    }
  });

  test('6: refusals before any provider call always refund and never count toward the daily cap', async () => {
    const emptyOutfitUrl = await startRouterServer({
      maxQcAttempts: 1,
      synthesizeVtonLookImpl: async () => ({
        ok: true,
        provider: 'flatlay-fallback',
        geminiUsed: false,
        compositeImageUrl: null,
        fallbackReason: 'empty_outfit',
      }),
    });

    const noPictureDirectUrl = await startRouterServer({
      maxQcAttempts: 1,
      synthesizeVtonLookImpl: async () => NO_PICTURE_FALLBACK_RESULT,
    });

    let preCallWithdrawAttempts = 0;
    let preCallWithdrawUserId = 0;
    const preCallCachedWithdrawUrl = await startRouterServer({
      maxQcAttempts: 3,
      synthesizeVtonLookImpl: async () => {
        preCallWithdrawAttempts += 1;
        if (preCallWithdrawAttempts === 1 && preCallWithdrawUserId > 0) {
          await db
            .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
            .run(preCallWithdrawUserId);
        }
        return {
          ok: true,
          cached: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          layout: 'single',
          viewAngleDeg: 0,
          compositeImageUrl: 'data:image/png;base64,invalid',
        };
      },
    });

    let holdJobPromise = Promise.resolve();
    let releaseHeldJob: (() => void) | null = null;
    const armHoldJob = () => {
      holdJobPromise = new Promise<void>((resolve) => {
        releaseHeldJob = resolve;
      });
    };
    const dupJobsUrl = await startRouterServer({
      synthesizeVtonLookImpl: async () => {
        await holdJobPromise;
        return SUCCESS_VTON_RESULT;
      },
    });

    const gated = createGatedJobsDb();
    const consentJobsUrl = await startRouterServer({
      db: gated.gatedDb,
      synthesizeVtonLookImpl: async () => SUCCESS_VTON_RESULT,
    });

    const regrantConsent = async (userId: number) => {
      await db
        .prepare('UPDATE users SET ai_processing_consent_at = ? WHERE id = ?')
        .run(new Date().toISOString(), userId);
    };

    const runAllPreCallRefusals = async (user: { userId: number; token: string }, label: string) => {
      const before = await getVtonQuota(user.userId);
      let expectedUsed = before.used;
      let expectedRefunded = before.refunded;

      // 1) Wrong input (empty_outfit before provider call)
      const emptyRes = await postJson(
        emptyOutfitUrl,
        '/api/vton/synthesize',
        user.token,
        JSON.stringify({ turnaroundSheet: true })
      );
      assert.equal(emptyRes.status, 200, `${label} empty_outfit status`);
      assert.equal(emptyRes.body.quotaRefunded, true, `${label} empty_outfit refunded`);
      assert.equal(String(emptyRes.body.stageLabel || '').includes('환불'), true);
      expectedRefunded += 1;

      // 2) Already running (409 duplicate job lock)
      armHoldJob();
      const heldCreated = await postJson(
        dupJobsUrl,
        '/api/vton/jobs',
        user.token,
        JSON.stringify(STANDARD_SYNTH_PAYLOAD)
      );
      assert.equal(heldCreated.status, 202, `${label} held job accepted`);
      const heldJob = heldCreated.body.job as { id: string };
      const dupRes = await postJson(
        dupJobsUrl,
        '/api/vton/jobs',
        user.token,
        JSON.stringify(STANDARD_SYNTH_PAYLOAD)
      );
      assert.equal(dupRes.status, 409, `${label} duplicate status`);
      assert.equal(dupRes.body.code, 'VTON_JOB_ALREADY_RUNNING');
      assert.equal(dupRes.body.quotaRefunded, true, `${label} duplicate refunded`);
      releaseHeldJob?.();
      releaseHeldJob = null;
      await waitForTerminalJob(dupJobsUrl, heldJob.id, user.token, `${label} held job finish`);
      expectedUsed += 1; // held job itself succeeded
      expectedRefunded += 1;

      // 3) Consent withdrawn before any provider call on direct route (cache hit only, 428)
      preCallWithdrawAttempts = 0;
      preCallWithdrawUserId = user.userId;
      const preCallConsentRes = await postJson(
        preCallCachedWithdrawUrl,
        '/api/vton/synthesize',
        user.token,
        JSON.stringify({ turnaroundSheet: false, viewAngleDeg: 0, angleRepair: true })
      );
      assert.equal(preCallConsentRes.status, 428, `${label} pre-call consent 428`);
      assert.equal(preCallConsentRes.body.code, 'AI_CONSENT_REQUIRED');
      assert.equal(preCallWithdrawAttempts, 1, `${label} pre-call consent stops at once`);
      expectedRefunded += 1;
      await regrantConsent(user.userId);

      // 4) Consent withdrawn after 202 before job executor runs
      gated.armGate();
      const queuedRes = await postJson(
        consentJobsUrl,
        '/api/vton/jobs',
        user.token,
        JSON.stringify(STANDARD_SYNTH_PAYLOAD)
      );
      assert.equal(queuedRes.status, 202, `${label} consent job queued`);
      const queuedJob = queuedRes.body.job as { id: string };
      await db
        .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
        .run(user.userId);
      gated.releaseGate();
      const cancelledJob = await waitForTerminalJob(
        consentJobsUrl,
        queuedJob.id,
        user.token,
        `${label} consent job cancelled`
      );
      assert.equal(cancelledJob.status, 'failed');
      assert.equal(cancelledJob.errorMessage, 'AI_CONSENT_REQUIRED');
      assert.equal(cancelledJob.quotaRefunded, true, `${label} consent job refunded`);
      assert.equal(String(cancelledJob.stageLabel || '').includes('환불'), true);
      expectedRefunded += 1;
      await regrantConsent(user.userId);

      const after = await getVtonQuota(user.userId);
      assert.equal(after.used, expectedUsed, `${label} net used after pre-call refusals`);
      assert.equal(after.refunded, expectedRefunded, `${label} refunded count after pre-call refusals`);
    };

    // Case A: pre-call refusals before the 3 no-picture refunds do not consume refund slots.
    const userBefore = await seedConsentedMember('precall_before');
    await runAllPreCallRefusals(userBefore, 'before cap');
    for (let i = 1; i <= MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY; i += 1) {
      const res = await runNoPictureAttempt(
        noPictureDirectUrl,
        dupJobsUrl,
        userBefore.token,
        'direct-fallback',
        `before cap no-pic #${i}`
      );
      assert.equal(res.quotaRefunded, true, `before cap no-pic #${i} still refunded`);
    }
    const fourthBefore = await runNoPictureAttempt(
      noPictureDirectUrl,
      dupJobsUrl,
      userBefore.token,
      'direct-fallback',
      'before cap no-pic #4'
    );
    assert.equal(fourthBefore.quotaRefunded, false, 'before cap no-pic #4 stays used');
    assert.equal((await getVtonQuota(userBefore.userId)).used, 2, 'held success (1) + 4th no-pic (1)');

    // Case B: after 3 no-picture refunds already hit the cap, every pre-call refusal is still refunded.
    const userAfter = await seedConsentedMember('precall_after');
    for (let i = 1; i <= MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY; i += 1) {
      const res = await runNoPictureAttempt(
        noPictureDirectUrl,
        dupJobsUrl,
        userAfter.token,
        'direct-fallback',
        `after cap warmup #${i}`
      );
      assert.equal(res.quotaRefunded, true);
    }
    await runAllPreCallRefusals(userAfter, 'after cap');
    const fourthAfter = await runNoPictureAttempt(
      noPictureDirectUrl,
      dupJobsUrl,
      userAfter.token,
      'direct-fallback',
      'after cap no-pic #4'
    );
    assert.equal(fourthAfter.quotaRefunded, false, 'after cap no-pic #4 still stays used');
  });

  test('7: consent withdrawal after a provider call stops at once and counts toward the daily refund cap of 3', async () => {
    const noPictureDirectUrl = await startRouterServer({
      maxQcAttempts: 1,
      synthesizeVtonLookImpl: async () => NO_PICTURE_FALLBACK_RESULT,
    });

    let midQcAttempts = 0;
    let midQcTargetUserId = 0;
    const midQcWithdrawUrl = await startRouterServer({
      maxQcAttempts: 3,
      synthesizeVtonLookImpl: async () => {
        midQcAttempts += 1;
        if (midQcAttempts === 1 && midQcTargetUserId > 0) {
          await db
            .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
            .run(midQcTargetUserId);
        }
        return {
          ok: true,
          cached: false,
          provider: 'gemini-vton',
          geminiUsed: true,
          layout: 'single',
          viewAngleDeg: 0,
          compositeImageUrl: 'data:image/png;base64,invalid',
        };
      },
    });

    let jobWithdrawAttempts = 0;
    let jobWithdrawUserId = 0;
    const jobAfterCallWithdrawUrl = await startRouterServer({
      synthesizeVtonLookImpl: async (params: Record<string, unknown>) => {
        jobWithdrawAttempts += 1;
        if (typeof params.onProviderCall === 'function') {
          (params.onProviderCall as () => void)();
        }
        if (jobWithdrawUserId > 0) {
          await db
            .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
            .run(jobWithdrawUserId);
        }
        throw createAiConsentRequiredError();
      },
    });

    const regrantConsent = async (userId: number) => {
      await db
        .prepare('UPDATE users SET ai_processing_consent_at = ? WHERE id = ?')
        .run(new Date().toISOString(), userId);
    };

    const exhaustRefundCap = async (token: string, label: string) => {
      for (let i = 1; i <= MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY; i += 1) {
        const res = await runNoPictureAttempt(
          noPictureDirectUrl,
          jobAfterCallWithdrawUrl,
          token,
          'direct-fallback',
          `${label} warmup #${i}`
        );
        assert.equal(res.quotaRefunded, true, `${label} warmup #${i} refunded`);
      }
    };

    // Direct route before cap: stops at once, refunds, and consumes 1 of the 3 daily refund slots.
    const directBefore = await seedConsentedMember('consent_after_direct_before');
    midQcAttempts = 0;
    midQcTargetUserId = directBefore.userId;
    const directBeforeRes = await postJson(
      midQcWithdrawUrl,
      '/api/vton/synthesize',
      directBefore.token,
      JSON.stringify({ turnaroundSheet: false, viewAngleDeg: 0, angleRepair: true })
    );
    assert.equal(directBeforeRes.status, 428);
    assert.equal(directBeforeRes.body.code, 'AI_CONSENT_REQUIRED');
    assert.equal(midQcAttempts, 1, 'direct after-call withdrawal stops before retry');
    assert.deepEqual(
      {
        used: (await getVtonQuota(directBefore.userId)).used,
        refunded: (await getVtonQuota(directBefore.userId)).refunded,
      },
      { used: 0, refunded: 1 }
    );
    await regrantConsent(directBefore.userId);
    for (let i = 1; i <= MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY - 1; i += 1) {
      const res = await runNoPictureAttempt(
        noPictureDirectUrl,
        jobAfterCallWithdrawUrl,
        directBefore.token,
        'direct-fallback',
        `direct after-call remaining refund #${i}`
      );
      assert.equal(res.quotaRefunded, true);
    }
    const directOverflow = await runNoPictureAttempt(
      noPictureDirectUrl,
      jobAfterCallWithdrawUrl,
      directBefore.token,
      'direct-fallback',
      'direct after-call overflow'
    );
    assert.equal(directOverflow.quotaRefunded, false, 'after-call consent withdrawal used a cap slot');
    assert.equal((await getVtonQuota(directBefore.userId)).used, 1);

    // Direct route at the limit of 3: stops at once, does NOT refund, counts as used.
    const directAtCap = await seedConsentedMember('consent_after_direct_cap');
    await exhaustRefundCap(directAtCap.token, 'direct at cap');
    midQcAttempts = 0;
    midQcTargetUserId = directAtCap.userId;
    const directCapRes = await postJson(
      midQcWithdrawUrl,
      '/api/vton/synthesize',
      directAtCap.token,
      JSON.stringify({ turnaroundSheet: false, viewAngleDeg: 0, angleRepair: true })
    );
    assert.equal(directCapRes.status, 428);
    assert.equal(directCapRes.body.code, 'AI_CONSENT_REQUIRED');
    assert.equal(midQcAttempts, 1, 'direct at-cap withdrawal stops before retry');
    const directCapQuota = await getVtonQuota(directAtCap.userId);
    assert.equal(directCapQuota.used, 1, 'direct at-cap withdrawal counts as used');
    assert.equal(directCapQuota.refunded, MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY);

    // Jobs route before cap: fails immediately, refunds, and consumes 1 of the 3 daily refund slots.
    const jobsBefore = await seedConsentedMember('consent_after_jobs_before');
    jobWithdrawAttempts = 0;
    jobWithdrawUserId = jobsBefore.userId;
    const jobsBeforeDone = await submitJobAndWait(
      jobAfterCallWithdrawUrl,
      jobsBefore.token,
      STANDARD_SYNTH_PAYLOAD,
      'jobs after-call before cap'
    );
    assert.equal(jobsBeforeDone.status, 'failed');
    assert.equal(jobsBeforeDone.errorMessage, 'AI_CONSENT_REQUIRED');
    assert.equal(jobsBeforeDone.quotaRefunded, true);
    assert.equal(jobWithdrawAttempts, 1);
    await regrantConsent(jobsBefore.userId);
    for (let i = 1; i <= MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY - 1; i += 1) {
      const res = await runNoPictureAttempt(
        noPictureDirectUrl,
        jobAfterCallWithdrawUrl,
        jobsBefore.token,
        'direct-fallback',
        `jobs after-call remaining refund #${i}`
      );
      assert.equal(res.quotaRefunded, true);
    }
    const jobsOverflow = await runNoPictureAttempt(
      noPictureDirectUrl,
      jobAfterCallWithdrawUrl,
      jobsBefore.token,
      'direct-fallback',
      'jobs after-call overflow'
    );
    assert.equal(jobsOverflow.quotaRefunded, false, 'jobs after-call withdrawal used a cap slot');
    assert.equal((await getVtonQuota(jobsBefore.userId)).used, 1);

    // Jobs route at the limit of 3: fails immediately, does NOT refund, counts as used.
    const jobsAtCap = await seedConsentedMember('consent_after_jobs_cap');
    await exhaustRefundCap(jobsAtCap.token, 'jobs at cap');
    jobWithdrawAttempts = 0;
    jobWithdrawUserId = jobsAtCap.userId;
    const jobsCapDone = await submitJobAndWait(
      jobAfterCallWithdrawUrl,
      jobsAtCap.token,
      STANDARD_SYNTH_PAYLOAD,
      'jobs after-call at cap'
    );
    assert.equal(jobsCapDone.status, 'failed');
    assert.equal(jobsCapDone.errorMessage, 'AI_CONSENT_REQUIRED');
    assert.equal(jobsCapDone.quotaRefunded, false);
    assert.equal(String(jobsCapDone.stageLabel || '').includes('환불'), false);
    assert.equal(jobWithdrawAttempts, 1);
    const jobsCapQuota = await getVtonQuota(jobsAtCap.userId);
    assert.equal(jobsCapQuota.used, 1, 'jobs at-cap withdrawal counts as used');
    assert.equal(jobsCapQuota.refunded, MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY);

    // gemini.js marks provider call only after assertLiveConsent passes, before the HTTP call.
    let consentChecks = 0;
    let mockStatus = 400;
    const mockServer = http.createServer((_req, res) => {
      res.writeHead(mockStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { status: 'INVALID_ARGUMENT', message: 'bad imageConfig' } }));
    });
    servers.push(mockServer);
    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockServer.address();
    assert.ok(addr && typeof addr === 'object');
    const vertexCfg = {
      enabled: true,
      customEndpoint: `http://127.0.0.1:${addr.port}/{model}`,
      project: 'test-proj',
      location: 'us-central1',
      accessToken: 'mock-token',
      apiKey: '',
    };

    const preCallTracker = createVtonProviderCallTracker();
    await assert.rejects(
      () =>
        generateWithGeminiModelChain(
          [{ text: 'prompt' }],
          '',
          ['gemini-3-pro-image'],
          vertexCfg,
          {
            assertLiveConsent: async () => {
              throw createAiConsentRequiredError();
            },
            onProviderCall: preCallTracker.markCalled,
          }
        ),
      (err: unknown) => err instanceof Error && 'code' in err && err.code === 'AI_CONSENT_REQUIRED'
    );
    assert.equal(preCallTracker.wasCalled(), false, 'withdrawal before first fetch leaves flag false');

    mockStatus = 400;
    const postCallTracker = createVtonProviderCallTracker();
    await assert.rejects(
      () =>
        generateWithGeminiModelChain(
          [{ text: 'prompt' }],
          '',
          ['gemini-3-pro-image'],
          vertexCfg,
          {
            assertLiveConsent: async () => {
              consentChecks += 1;
              if (consentChecks >= 2) throw createAiConsentRequiredError();
            },
            onProviderCall: postCallTracker.markCalled,
          }
        ),
      (err: unknown) => err instanceof Error && 'code' in err && err.code === 'AI_CONSENT_REQUIRED'
    );
    assert.equal(postCallTracker.wasCalled(), true, 'withdrawal after first fetch keeps flag true');
  });

  test('8: a closed connection gives the daily try back within the same refund cap', async () => {
    const user = await seedConsentedMember('disconnect');
    let markStarted = () => {};
    let release = () => {};
    let calls = 0;
    const baseUrl = await startRouterServer({
      maxQcAttempts: 1,
      synthesizeVtonLookImpl: async () => {
        calls += 1;
        markStarted();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { ok: true, provider: 'gemini-vton', geminiUsed: true, compositeImageUrl: TINY_PNG_DATA_URL };
      },
    });

    const abortOnce = async () => {
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const controller = new AbortController();
      const pending = fetch(`${baseUrl}/api/vton/synthesize`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnaroundSheet: true, turnaroundLayout: 'turnaround_4x2' }),
        signal: controller.signal,
      });
      await started;
      controller.abort();
      await assert.rejects(pending);
      await new Promise((resolve) => setTimeout(resolve, 100));
      release();
      await new Promise((resolve) => setTimeout(resolve, 150));
    };

    for (let i = 1; i <= MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY; i += 1) {
      await abortOnce();
      const quota = await getVtonQuota(user.userId);
      assert.equal(quota.used, 0, `disconnect ${i} used`);
      assert.equal(quota.refunded, i, `disconnect ${i} refunded`);
    }
    await abortOnce();
    const capped = await getVtonQuota(user.userId);
    assert.equal(calls, MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY + 1);
    assert.equal(capped.used, 1, 'past the cap the try stays used');
    assert.equal(capped.refunded, MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY);
  });
});
