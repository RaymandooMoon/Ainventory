import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import express from 'express';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-vton-cached-'));
const tempDbPath = path.join(tempDir, 'test.db');
const tempCacheDir = path.join(tempDir, 'vton-cache');

const savedEnv = {
  AINVENTORY_DB_PATH: process.env.AINVENTORY_DB_PATH,
  VTON_CACHE_DIR: process.env.VTON_CACHE_DIR,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  GOOGLE_GENAI_API_KEY: process.env.GOOGLE_GENAI_API_KEY,
  VERTEX_AI_ENDPOINT: process.env.VERTEX_AI_ENDPOINT,
  VERTEX_AI_PROJECT: process.env.VERTEX_AI_PROJECT,
  VERTEX_AI_ACCESS_TOKEN: process.env.VERTEX_AI_ACCESS_TOKEN,
};

const sampleJpegBytes = fs.readFileSync(path.resolve('public/seed/white-shirt.jpg'));
const sampleJpegBase64 = sampleJpegBytes.toString('base64');
const sampleJpegDataUrl = `data:image/jpeg;base64,${sampleJpegBase64}`;
const corruptPngDataUrl = `data:image/png;base64,${Buffer.alloc(32, 0x41).toString('base64')}`;

const servers: http.Server[] = [];
let providerCalls = 0;

const mockProviderServer = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    providerCalls += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    mimeType: 'image/jpeg',
                    data: sampleJpegBase64,
                  },
                },
              ],
            },
          },
        ],
      })
    );
  });
});
servers.push(mockProviderServer);
await new Promise<void>((resolve) => mockProviderServer.listen(0, '127.0.0.1', () => resolve()));
const mockAddr = mockProviderServer.address();
assert.ok(mockAddr && typeof mockAddr === 'object');

process.env.AINVENTORY_DB_PATH = tempDbPath;
process.env.VTON_CACHE_DIR = tempCacheDir;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.GOOGLE_GENAI_API_KEY;
process.env.VERTEX_AI_ENDPOINT = `http://127.0.0.1:${mockAddr.port}/{model}`;
process.env.VERTEX_AI_PROJECT = 'test-proj';
process.env.VERTEX_AI_ACCESS_TOKEN = 'mock-token';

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
  REPEATED_REQUEST_WINDOW_MS, claimRepeatedAiRequest, checkAndConsumeAiQuota,
  ensureAiQuotaTable,
  getUserAiQuotaSnapshot,
} = quotaMod;
await ensureAiQuotaTable(db);

const tokenMod = await import('../../server/sessionTokenStore.js');
const { hashSessionToken } = tokenMod;

const routerMod = await import('../../server/vtonRouter.js');
const { createVtonRouter } = routerMod;

const cacheMod = await import('../../server/vton/cache.js');
const { setCacheEntry } = cacheMod;

const { evaluateCachedVtonQc } = await import('../../server/vtonQcMiddleware.js');
const synthMod = await import('../../server/vton/synthesize.js');
const { resolveVtonCacheKeys } = synthMod;

async function seedConsentedMember(
  tag: string,
  options: { heightCm?: number | null } = {}
) {
  const username = `cn_${tag}_${crypto.randomBytes(3).toString('hex')}`;
  const closet = `closet_${username}`;
  const nowIso = new Date().toISOString();
  const inserted = await db
    .prepare(
      `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, height_cm, ai_processing_consent_at, verified_at)
       VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?)`
    )
    .run(
      username,
      `${username}@example.test`,
      hashPassword('pw-test-12345'),
      username,
      closet,
      options.heightCm ?? null,
      nowIso,
      nowIso
    );
  const userId = Number(inserted.lastInsertRowid);
  await assignUserRole(db, userId, 'member');
  const rawToken = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await db
    .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashSessionToken(rawToken), userId, expiresAt);
  return { userId, token: rawToken, closet };
}

async function startRouterServer(options: Record<string, unknown> = {}) {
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
  payload: Record<string, unknown>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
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

async function exhaustFreeQuota(userId: number) {
  const initial = await getVtonQuota(userId);
  for (let i = 0; i < initial.remaining; i += 1) {
    const consumed = await checkAndConsumeAiQuota(db, {
      userId,
      role: 'member',
      subscriptionTier: 'free',
      feature: 'vton_synthesize',
      units: 1,
      requestId: crypto.randomUUID(),
    });
    assert.equal(consumed.allowed, true);
  }
  const afterExhaust = await getVtonQuota(userId);
  assert.equal(afterExhaust.remaining, 0);
  return afterExhaust;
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
  assert.fail(`${label} did not reach terminal state`);
}

async function submitJobAndWait(
  baseUrl: string,
  token: string,
  payload: Record<string, unknown>,
  label: string
): Promise<{ acceptedBody: Record<string, unknown>; job: Record<string, unknown> }> {
  const created = await postJson(baseUrl, '/api/vton/jobs', token, payload);
  assert.equal(created.status, 202, label);
  const initialJob = created.body.job;
  if (
    typeof initialJob !== 'object' ||
    initialJob === null ||
    !('id' in initialJob) ||
    typeof initialJob.id !== 'string'
  ) {
    assert.fail(`${label} missing job id`);
  }
  const job = await waitForTerminalJob(baseUrl, initialJob.id, token, label);
  return { acceptedBody: created.body, job };
}

function makeLookPayload(name: string, extra: Record<string, unknown> = {}) {
  return {
    turnaroundSheet: true,
    turnaroundLayout: 'turnaround_4x2',
    slots: {
      top: { name, category: 'top' },
    },
    ...extra,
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
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('vtonCachedNoCharge api', () => {
  test('0: a request sent again after a broken connection costs one try, once, and only for the same picture', async () => {
    const baseUrl = await startRouterServer();
    const user = await seedConsentedMember('ask_twice', { heightCm: 171 });
    const askId = crypto.randomUUID();
    const look = { askId, ...makeLookPayload('Asked Tee', { forceRefresh: true }) };
    const used = async () => (await getVtonQuota(user.userId)).used;

    assert.equal((await postJson(baseUrl, '/api/vton/synthesize', user.token, look)).status, 200);
    assert.equal(await used(), 1);
    assert.equal((await postJson(baseUrl, '/api/vton/synthesize', user.token, look)).status, 200);
    assert.equal(await used(), 1);
    const third = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(third.status === 429 ? 2 : await used(), 2);

    const other = await seedConsentedMember('ask_other', { heightCm: 172 });
    await postJson(baseUrl, '/api/vton/synthesize', other.token, look);
    await postJson(baseUrl, '/api/vton/synthesize', other.token, { askId, ...makeLookPayload('Another Tee') });
    assert.equal((await getVtonQuota(other.userId)).used, 2);
  });

  test('0b: the free repeat ends after five minutes', async () => {
    const user = await seedConsentedMember('ask_late', { heightCm: 173 });
    const requestId = `ask.${crypto.randomUUID()}.x`;
    const base = { userId: user.userId, feature: 'vton_synthesize', requestId };
    const start = Date.now();
    await checkAndConsumeAiQuota(db, { ...base, role: 'member', subscriptionTier: 'free', units: 1, nowMs: start });
    assert.equal(await claimRepeatedAiRequest(db, { ...base, nowMs: start + REPEATED_REQUEST_WINDOW_MS + 1 }), false);
    assert.equal(await claimRepeatedAiRequest(db, { ...base, nowMs: start + 1000 }), true);
    assert.equal(await claimRepeatedAiRequest(db, { ...base, nowMs: start + 2000 }), false);
  });

  test('1: direct route serves real cache hit without touching quota, even at zero tries left', async () => {
    const baseUrl = await startRouterServer();
    const user = await seedConsentedMember('direct_real', { heightCm: 175 });
    const look = makeLookPayload('Direct Cached Tee');
    const callsBefore = providerCalls;

    const first = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(first.status, 200);
    assert.equal(first.body.cached, false);
    assert.equal(providerCalls, callsBefore + 1);
    let quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);

    const second = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(second.status, 200);
    assert.equal(second.body.cached, true);
    assert.equal(second.body.quotaCharged, false);
    assert.equal(typeof second.body.compositeImageUrl, 'string');
    assert.equal(providerCalls, callsBefore + 1);
    quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);

    const exhausted = await exhaustFreeQuota(user.userId);
    const replayAtZero = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(replayAtZero.status, 200);
    assert.equal(replayAtZero.body.cached, true);
    assert.equal(replayAtZero.body.quotaCharged, false);
    assert.equal(providerCalls, callsBefore + 1);
    quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, exhausted.used);
    assert.equal(quota.refunded, 0);

    const newLookRefused = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      user.token,
      makeLookPayload('Direct Brand New Tee')
    );
    assert.equal(newLookRefused.status, 429);
    assert.equal(newLookRefused.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');
    assert.equal(providerCalls, callsBefore + 1);
  });

  test('2: jobs route serves real cache hit without touching quota, even at zero tries left', async () => {
    const baseUrl = await startRouterServer();
    const user = await seedConsentedMember('jobs_real', { heightCm: 176 });
    const look = makeLookPayload('Jobs Cached Knit');
    const callsBefore = providerCalls;

    const first = await submitJobAndWait(baseUrl, user.token, look, 'jobs first call');
    assert.equal(first.job.status, 'completed');
    assert.equal(first.job.quotaCharged, true);
    assert.equal((first.job.result as Record<string, unknown>).cached, false);
    assert.equal(providerCalls, callsBefore + 1);
    let quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);

    const second = await submitJobAndWait(baseUrl, user.token, look, 'jobs cached replay');
    assert.equal(second.acceptedBody.quotaCharged, false);
    assert.equal(second.acceptedBody.cached, true);
    assert.equal(second.job.status, 'completed');
    assert.equal(second.job.quotaUnits, 0);
    assert.equal(second.job.quotaCharged, false);
    assert.equal(second.job.quotaRefunded, false);
    assert.equal((second.job.result as Record<string, unknown>).cached, true);
    assert.equal((second.job.result as Record<string, unknown>).quotaCharged, false);
    assert.equal(providerCalls, callsBefore + 1);
    quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);

    const exhausted = await exhaustFreeQuota(user.userId);
    const replayAtZero = await submitJobAndWait(
      baseUrl,
      user.token,
      look,
      'jobs cached replay at zero tries'
    );
    assert.equal(replayAtZero.acceptedBody.quotaCharged, false);
    assert.equal(replayAtZero.job.status, 'completed');
    assert.equal(replayAtZero.job.quotaUnits, 0);
    assert.equal(replayAtZero.job.quotaCharged, false);
    assert.equal(replayAtZero.job.quotaRefunded, false);
    assert.equal((replayAtZero.job.result as Record<string, unknown>).cached, true);
    assert.equal((replayAtZero.job.result as Record<string, unknown>).quotaCharged, false);
    assert.equal(providerCalls, callsBefore + 1);
    quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, exhausted.used);
    assert.equal(quota.refunded, 0);

    const newLookRefused = await postJson(
      baseUrl,
      '/api/vton/jobs',
      user.token,
      makeLookPayload('Jobs Brand New Knit')
    );
    assert.equal(newLookRefused.status, 429);
    assert.equal(newLookRefused.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');
    assert.equal(providerCalls, callsBefore + 1);
  });

  test('3: owner-scoped cache stays isolated across members while shared sample cache behaves as before', async () => {
    const baseUrl = await startRouterServer();
    const ownerA = await seedConsentedMember('owner_a', { heightCm: 175 });
    const ownerB = await seedConsentedMember('owner_b', { heightCm: 175 });
    const privateLook = makeLookPayload('Member Shared Name Tee');
    const callsBefore = providerCalls;

    const firstA = await postJson(baseUrl, '/api/vton/synthesize', ownerA.token, privateLook);
    assert.equal(firstA.status, 200);
    assert.equal(firstA.body.cached, false);
    assert.equal(providerCalls, callsBefore + 1);

    const firstB = await postJson(baseUrl, '/api/vton/synthesize', ownerB.token, privateLook);
    assert.equal(firstB.status, 200);
    assert.equal(firstB.body.cached, false);
    assert.equal(providerCalls, callsBefore + 2);
    assert.equal((await getVtonQuota(ownerB.userId)).used, 1);

    await exhaustFreeQuota(ownerB.userId);
    const lookC = makeLookPayload('Owner A Only Tee');
    const resA = await postJson(baseUrl, '/api/vton/synthesize', ownerA.token, lookC);
    assert.equal(resA.status, 200);
    const resBRefused = await postJson(baseUrl, '/api/vton/synthesize', ownerB.token, lookC);
    assert.equal(resBRefused.status, 429);
    assert.equal(resBRefused.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');

    // Shared sample look (no user body values, only /seed/* image) still uses shared cache.
    const sampleA = await seedConsentedMember('sample_a');
    const sampleB = await seedConsentedMember('sample_b');
    const sampleLook = {
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      slots: {
        top: { name: 'Seed Shirt', category: 'top', imageUrl: '/seed/white-shirt.jpg' },
      },
    };
    const callsBeforeSample = providerCalls;
    const sampleResA = await postJson(baseUrl, '/api/vton/synthesize', sampleA.token, sampleLook);
    assert.equal(sampleResA.status, 200);
    assert.equal(sampleResA.body.cached, false);
    assert.equal(providerCalls, callsBeforeSample + 1);
    assert.equal((await getVtonQuota(sampleA.userId)).used, 1);

    const sampleResB = await postJson(baseUrl, '/api/vton/synthesize', sampleB.token, sampleLook);
    assert.equal(sampleResB.status, 200);
    assert.equal(sampleResB.body.cached, true);
    assert.equal(sampleResB.body.quotaCharged, false);
    assert.equal(providerCalls, callsBeforeSample + 1);
    assert.equal((await getVtonQuota(sampleB.userId)).used, 0);
  });

  test('4: forceRefresh and bypassCache still bypass the cache and cost a try', async () => {
    const baseUrl = await startRouterServer();
    const user = await seedConsentedMember('force_regen', { heightCm: 174 });
    const look = makeLookPayload('Force Regen Tee');
    const callsBefore = providerCalls;

    const first = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(first.status, 200);
    assert.equal((await getVtonQuota(user.userId)).used, 1);
    assert.equal(providerCalls, callsBefore + 1);

    const forced = await postJson(baseUrl, '/api/vton/synthesize', user.token, {
      ...look,
      forceRefresh: true,
    });
    assert.equal(forced.status, 200);
    assert.equal(forced.body.cached, false);
    assert.equal((await getVtonQuota(user.userId)).used, 2);
    assert.equal(providerCalls, callsBefore + 2);

    const bypassed = await postJson(baseUrl, '/api/vton/synthesize', user.token, {
      ...look,
      bypassCache: true,
    });
    assert.equal(bypassed.status, 200);
    assert.equal(bypassed.body.cached, false);
    assert.equal((await getVtonQuota(user.userId)).used, 3);
    assert.equal(providerCalls, callsBefore + 3);

    const forcedAtZero = await postJson(baseUrl, '/api/vton/synthesize', user.token, {
      ...look,
      forceRefresh: true,
    });
    assert.equal(forcedAtZero.status, 429);
    assert.equal(forcedAtZero.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');
    assert.equal(providerCalls, callsBefore + 3);
  });

  test('5: QC-rejected cached hit still consumes a try and regenerates', async () => {
    const baseUrl = await startRouterServer({ maxQcAttempts: 2 });
    const user = await seedConsentedMember('qc_reject_cache', { heightCm: 175 });
    const look = makeLookPayload('Corrupt Cached Tee');
    const callsBefore = providerCalls;

    const seeded = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(seeded.status, 200);
    assert.equal(providerCalls, callsBefore + 1);
    const cacheKey = String(seeded.body.cacheKey || '');
    assert.ok(cacheKey.startsWith(`u-${user.userId}/`));
    assert.equal((await getVtonQuota(user.userId)).used, 1);

    const wroteCorrupt = await setCacheEntry(cacheKey, {
      kind: 'combo',
      model: 'mock-model',
      dataUrl: corruptPngDataUrl,
      nativeAlpha: false,
    });
    assert.equal(wroteCorrupt, true);

    const retried = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(retried.status, 200);
    assert.equal(retried.body.cached, false);
    assert.equal(retried.body.qcPassed, true);
    assert.equal(retried.body.qcAttempts, 2);
    assert.equal(providerCalls, callsBefore + 2);
    assert.equal((await getVtonQuota(user.userId)).used, 2);

    // Put a corrupt image back with zero tries left: must refuse instead of giving a free pass.
    await setCacheEntry(cacheKey, {
      kind: 'combo',
      model: 'mock-model',
      dataUrl: corruptPngDataUrl,
      nativeAlpha: false,
    });
    await exhaustFreeQuota(user.userId);
    const refusedAtZero = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(refusedAtZero.status, 429);
    assert.equal(refusedAtZero.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');
    assert.equal(providerCalls, callsBefore + 2);
    // The job lane looks the same picture up before the quota: it may not hand the broken one out either.
    const refusedJob = await postJson(baseUrl, '/api/vton/jobs', user.token, look);
    assert.equal(refusedJob.status, 429);
    assert.equal(refusedJob.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');
  });

  test('5b: a stored picture that nobody looked at takes the full check, and a warning stays with its picture', async () => {
    const stored = (extra: Record<string, unknown>) => ({
      ok: true,
      provider: 'gemini-vton',
      geminiUsed: true,
      cached: true,
      layout: 'single',
      compositeImageUrl: sampleJpegDataUrl,
      equippedSlots: ['top', 'outer', 'accessory'],
      hasEquippedBag: true,
      ...extra,
    });
    // A job stores without looking; a bag, a side view or a bare top can only be judged by looking.
    assert.equal(evaluateCachedVtonQc(stored({ cacheCheckLevel: 'raster' }), {}).accepted, false);
    assert.equal(evaluateCachedVtonQc(stored({}), {}).accepted, false);
    assert.equal(evaluateCachedVtonQc(stored({ cacheCheckLevel: 'vision' }), {}).accepted, true);
    const plain = { hasEquippedBag: false, equippedSlots: ['top', 'outer'], cacheCheckLevel: 'raster' };
    assert.equal(evaluateCachedVtonQc(stored(plain), {}).accepted, true);
    assert.equal(evaluateCachedVtonQc(stored(plain), { viewAngleDeg: 90 }).accepted, false);
    assert.equal(evaluateCachedVtonQc(stored({ ...plain, equippedSlots: ['top'] }), {}).accepted, false);
    const warned = evaluateCachedVtonQc(
      stored({ cacheCheckLevel: 'vision', qcStatus: 'passed_soft_bag_tolerance', softQcFailure: true }),
      {}
    );
    assert.equal(warned.accepted, true);
    assert.equal('qcStatus' in (warned.qcFields as object), false, 'the warning is not written over');

    const baseUrl = await startRouterServer();
    const user = await seedConsentedMember('stored_level', { heightCm: 171 });
    const look = {
      turnaroundSheet: false,
      singleAngleRepair: true,
      viewAngleDeg: 90,
      slots: {
        top: { name: 'Level Tee', category: 'top' },
        outer: { name: 'Level Coat', category: 'outer' },
        accessory: { name: 'Level Bag', category: 'accessory' },
      },
    };
    const first = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(first.status, 200);
    const cacheKey = String(first.body.cacheKey || '');
    const put = (extra: Record<string, unknown>) =>
      setCacheEntry(cacheKey, {
        kind: 'combo',
        model: 'mock-model',
        dataUrl: sampleJpegDataUrl,
        nativeAlpha: false,
        ...extra,
      });
    await put({
      checkLevel: 'vision',
      qcWarning: { qcStatus: 'passed_soft_bag_tolerance', qcPassed: true, softQcFailure: true },
    });
    const before = await getVtonQuota(user.userId);
    const looked = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(looked.body.cached, true);
    assert.equal(looked.body.softQcFailure, true);
    assert.equal(looked.body.qcStatus, 'passed_soft_bag_tolerance');
    assert.deepEqual(await getVtonQuota(user.userId), before, 'handed out before the quota');

    await put({ checkLevel: 'raster' });
    await exhaustFreeQuota(user.userId);
    const unseen = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(unseen.status, 429, 'not handed out before somebody looked at it');
  });

  test('6: injected synthesizer cache-hit refunds exempt from daily cap while QC rejects and forceRefresh still charge', async () => {
    const cache = new Map<string, string>();
    const baseUrl = await startRouterServer({
      maxQcAttempts: 2,
      synthesizeVtonLookImpl: async (params: Record<string, unknown>) => {
        if (params.slots && (params.slots as Record<string, { name?: string }>).top?.name === 'Fallback') {
          return {
            ok: true,
            provider: 'flatlay-fallback',
            geminiUsed: false,
            compositeImageUrl: null,
            fallbackReason: 'empty_image',
          };
        }
        const topName =
          (params.slots as Record<string, { name?: string }>)?.top?.name || 'default';
        const key = `${String(params.userId)}:${topName}`;
        if (topName === 'CorruptOnce' && !params.forceRefresh) {
          return {
            ok: true,
            provider: 'gemini-vton',
            geminiUsed: true,
            cached: true,
            layout: 'turnaround_4x2',
            compositeImageUrl: corruptPngDataUrl,
            equippedSlots: ['top'],
          };
        }
        if (!params.forceRefresh && cache.has(key)) {
          return {
            ok: true,
            provider: 'gemini-vton',
            geminiUsed: true,
            cached: true,
            layout: 'turnaround_4x2',
            compositeImageUrl: cache.get(key),
            equippedSlots: ['top'],
          };
        }
        cache.set(key, sampleJpegDataUrl);
        return {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          cached: false,
          layout: 'turnaround_4x2',
          compositeImageUrl: sampleJpegDataUrl,
          equippedSlots: ['top'],
        };
      },
    });

    const user = await seedConsentedMember('injected_refund', { heightCm: 173 });

    // Exhaust the 3 capped daily no-picture refunds first.
    for (let i = 0; i < MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY; i += 1) {
      const fb = await postJson(
        baseUrl,
        '/api/vton/synthesize',
        user.token,
        makeLookPayload('Fallback')
      );
      assert.equal(fb.status, 200);
      assert.equal(fb.body.quotaRefunded, true);
    }

    const firstDirect = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      user.token,
      makeLookPayload('InjectedTee')
    );
    assert.equal(firstDirect.status, 200);
    assert.equal((await getVtonQuota(user.userId)).used, 1);

    const cachedDirect = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      user.token,
      makeLookPayload('InjectedTee')
    );
    assert.equal(cachedDirect.status, 200);
    assert.equal(cachedDirect.body.cached, true);
    assert.equal(cachedDirect.body.quotaCharged, false);
    assert.equal((await getVtonQuota(user.userId)).used, 1);
    assert.equal((await getVtonQuota(user.userId)).refunded, MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY + 1);

    const cachedJob = await submitJobAndWait(
      baseUrl,
      user.token,
      makeLookPayload('InjectedTee'),
      'injected cached job'
    );
    assert.equal(cachedJob.job.status, 'completed');
    assert.equal((cachedJob.job.result as Record<string, unknown>).cached, true);
    assert.equal((cachedJob.job.result as Record<string, unknown>).quotaCharged, false);
    assert.equal((await getVtonQuota(user.userId)).used, 1);
    assert.equal((await getVtonQuota(user.userId)).refunded, MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY + 2);

    const qcRetried = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      user.token,
      makeLookPayload('CorruptOnce')
    );
    assert.equal(qcRetried.status, 200);
    assert.equal(qcRetried.body.cached, false);
    assert.equal(qcRetried.body.qcAttempts, 2);
    assert.equal((await getVtonQuota(user.userId)).used, 2);
  });

  test('7: pre-quota cache lookup key equals the key synthesize writes for sample, body values, and portrait', async () => {
    const baseUrl = await startRouterServer();
    const seedSlots = {
      top: { name: 'Seed Shirt Key Check', category: 'top', imageUrl: '/seed/white-shirt.jpg' },
    };

    const cases = [
      {
        tag: 'key_sample',
        heightCm: null as number | null,
        expectOwnerScoped: false,
        payload: {
          turnaroundSheet: true,
          turnaroundLayout: 'turnaround_4x2',
          slots: seedSlots,
        },
        profileForKeys: {},
        portraitDataUrl: null as string | null,
      },
      {
        tag: 'key_body',
        heightCm: 181,
        expectOwnerScoped: true,
        payload: {
          turnaroundSheet: true,
          turnaroundLayout: 'turnaround_4x2',
          profile: { weightKg: 74, waistScale: 1.08 },
          slots: seedSlots,
        },
        profileForKeys: { heightCm: 181, weightKg: 74, waistScale: 1.08 },
        portraitDataUrl: null as string | null,
      },
      {
        tag: 'key_portrait',
        heightCm: null as number | null,
        expectOwnerScoped: true,
        payload: {
          turnaroundSheet: true,
          turnaroundLayout: 'turnaround_4x2',
          portraitDataUrl: sampleJpegDataUrl,
          slots: seedSlots,
        },
        profileForKeys: {},
        portraitDataUrl: sampleJpegDataUrl,
      },
    ];

    for (const tc of cases) {
      const member = await seedConsentedMember(tc.tag, { heightCm: tc.heightCm });
      const resolved = await resolveVtonCacheKeys({
        userId: member.userId,
        turnaroundSheet: true,
        turnaroundLayout: 'turnaround_4x2',
        profile: tc.profileForKeys,
        portraitDataUrl: tc.portraitDataUrl,
        slots: seedSlots,
        authorizedClosets: [member.closet],
        isSampleGuest: false,
        isAuthenticated: true,
      });
      assert.equal(resolved.isOwnerScoped, tc.expectOwnerScoped, `${tc.tag} owner scoping`);
      assert.equal(typeof resolved.comboCacheKey, 'string', `${tc.tag} resolved key type`);
      const expectedKey = String(resolved.comboCacheKey);
      if (tc.expectOwnerScoped) {
        assert.ok(expectedKey.startsWith(`u-${member.userId}/`), `${tc.tag} owner prefix`);
      } else {
        assert.equal(expectedKey.startsWith('u-'), false, `${tc.tag} shared key prefix`);
      }

      const callsBefore = providerCalls;
      const first = await postJson(baseUrl, '/api/vton/synthesize', member.token, tc.payload);
      assert.equal(first.status, 200, `${tc.tag} first status`);
      assert.equal(first.body.cached, false, `${tc.tag} first cached`);
      assert.equal(first.body.cacheKey, expectedKey, `${tc.tag} written key matches resolved key`);
      assert.equal(
        fs.existsSync(path.join(tempCacheDir, `${expectedKey}.json`)),
        true,
        `${tc.tag} cache file written under resolved key`
      );
      assert.equal(providerCalls, callsBefore + 1, `${tc.tag} first provider call`);
      assert.equal((await getVtonQuota(member.userId)).used, 1, `${tc.tag} first quota`);

      const second = await postJson(baseUrl, '/api/vton/synthesize', member.token, tc.payload);
      assert.equal(second.status, 200, `${tc.tag} second status`);
      assert.equal(second.body.cached, true, `${tc.tag} second cached`);
      assert.equal(second.body.quotaCharged, false, `${tc.tag} second quotaCharged`);
      assert.equal(second.body.cacheKey, expectedKey, `${tc.tag} lookup key matches written key`);
      assert.equal(providerCalls, callsBefore + 1, `${tc.tag} no extra provider call`);
      assert.equal((await getVtonQuota(member.userId)).used, 1, `${tc.tag} no extra quota charge`);

      if (tc.tag === 'key_portrait') {
        const plainMember = await seedConsentedMember('key_portrait_other');
        const otherResolved = await resolveVtonCacheKeys({
          userId: plainMember.userId,
          turnaroundSheet: true,
          turnaroundLayout: 'turnaround_4x2',
          profile: {},
          portraitDataUrl: null,
          slots: seedSlots,
          authorizedClosets: [plainMember.closet],
          isSampleGuest: false,
          isAuthenticated: true,
        });
        assert.notEqual(
          otherResolved.comboCacheKey,
          expectedKey,
          'member without portrait must not share portrait member cache key'
        );
      }
    }
  });
});
