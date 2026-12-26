import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import express from 'express';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-vton-ask-'));
const tempDbPath = path.join(tempDir, 'test.db');
const tempCacheDir = path.join(tempDir, 'vton-cache');

const savedEnv = {
  AINVENTORY_DB_PATH: process.env.AINVENTORY_DB_PATH,
  VTON_CACHE_DIR: process.env.VTON_CACHE_DIR,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  GOOGLE_GENAI_API_KEY: process.env.GOOGLE_GENAI_API_KEY,
  VERTEX_AI_ENDPOINT: process.env.VERTEX_AI_ENDPOINT,
};

process.env.AINVENTORY_DB_PATH = tempDbPath;
process.env.VTON_CACHE_DIR = tempCacheDir;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.GOOGLE_GENAI_API_KEY;
delete process.env.VERTEX_AI_ENDPOINT;

const sampleJpegBytes = fs.readFileSync(path.resolve('public/seed/white-shirt.jpg'));
const sampleJpegDataUrl = `data:image/jpeg;base64,${sampleJpegBytes.toString('base64')}`;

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
const { checkAndConsumeAiQuota, ensureAiQuotaTable, getUserAiQuotaSnapshot } = quotaMod;
await ensureAiQuotaTable(db);

const jobMod = await import('../../server/vtonJobService.js');
const { claimVtonAsk, ensureVtonJobsTable, finishVtonAsk, getVtonJobById, vtonAskJobId } = jobMod;
await ensureVtonJobsTable(db);

const tokenMod = await import('../../server/sessionTokenStore.js');
const { hashSessionToken } = tokenMod;

const routerMod = await import('../../server/vtonRouter.js');
const { createVtonRouter } = routerMod;

const servers: http.Server[] = [];

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
};

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSuccessResult(extra: Record<string, unknown> = {}) {
  return {
    ok: true,
    provider: 'mock-vton',
    geminiUsed: true,
    cached: false,
    layout: 'turnaround_4x2',
    compositeImageUrl: sampleJpegDataUrl,
    equippedSlots: ['top'],
    ...extra,
  };
}

function makeNoPictureResult(extra: Record<string, unknown> = {}) {
  return {
    ok: true,
    provider: 'flatlay-fallback',
    geminiUsed: false,
    compositeImageUrl: null,
    fallbackReason: 'empty_image',
    ...extra,
  };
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

async function seedConsentedMember(tag: string) {
  const username = `ask_${tag}_${crypto.randomBytes(3).toString('hex')}`;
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
      175,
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
  return { userId, token: rawToken };
}

async function startRouterServer(
  options: Record<string, unknown> = {},
  onResponseClose?: () => void
) {
  const app = express();
  if (onResponseClose) {
    app.use((req, res, next) => {
      if (req.path === '/api/vton/synthesize') {
        res.on('close', () => {
          if (!res.writableEnded) {
            onResponseClose();
          }
        });
      }
      next();
    });
  }
  app.use('/api/vton', createVtonRouter({ db, ...options }));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return { port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function postJson(
  baseUrl: string,
  routePath: string,
  token: string,
  payload: Record<string, unknown>
): Promise<{ status: number; body: Record<string, unknown>; cacheControl: string | null }> {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body, cacheControl: res.headers.get('cache-control') };
}

async function getJson(
  baseUrl: string,
  routePath: string,
  token: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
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
}

async function waitForTerminalJob(
  baseUrl: string,
  jobId: string,
  token: string
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const polled = await getJson(baseUrl, `/api/vton/jobs/${encodeURIComponent(jobId)}`, token);
    assert.equal(polled.status, 200);
    const job = polled.body.job;
    if (
      job &&
      typeof job === 'object' &&
      !Array.isArray(job) &&
      'status' in job &&
      (job.status === 'completed' || job.status === 'failed')
    ) {
      return job as Record<string, unknown>;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`job ${jobId} did not reach terminal state`);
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

describe('vtonOneTryPerAsk api', () => {
  test('(a) duplicate askId while running answers 409, keeps running snapshot, and finishes with picture', async () => {
    let synthCalls = 0;
    const seenAskIds: unknown[] = [];
    const started = createDeferred<void>();
    const gate = createDeferred<Record<string, unknown>>();
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async (params: Record<string, unknown>) => {
        synthCalls += 1;
        seenAskIds.push(params.askId);
        started.resolve();
        return gate.promise;
      },
    });
    const user = await seedConsentedMember('dup_running');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);
    const look = makeLookPayload('Running Tee', { askId });

    const firstPromise = postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    await started.promise;

    const dup = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(dup.status, 409);
    assert.equal(dup.cacheControl, 'private, no-store');
    assert.equal(dup.body.code, 'VTON_ASK_RUNNING');
    assert.equal(dup.body.error, '같은 코디를 이미 생성하고 있어요. 잠시만 기다려 주세요.');
    assert.equal(synthCalls, 1);
    assert.equal((await getVtonQuota(user.userId)).used, 1);

    const running = await getJson(baseUrl, `/api/vton/jobs/${encodeURIComponent(jobId)}`, user.token);
    assert.equal(running.status, 200);
    const runningJob = running.body.job as Record<string, unknown>;
    assert.equal(runningJob.status, 'running');
    assert.equal(runningJob.progressPct, 35);

    gate.resolve(makeSuccessResult());
    const first = await firstPromise;
    assert.equal(first.status, 200);
    assert.equal(first.body.compositeImageUrl, sampleJpegDataUrl);
    assert.deepEqual(seenAskIds, [undefined]);

    const completed = await getJson(baseUrl, `/api/vton/jobs/${encodeURIComponent(jobId)}`, user.token);
    assert.equal(completed.status, 200);
    const completedJob = completed.body.job as Record<string, unknown>;
    assert.equal(completedJob.status, 'completed');
    assert.equal(completedJob.progressPct, 100);
    assert.equal(completedJob.quotaRefunded, false);
    assert.equal(
      (completedJob.result as Record<string, unknown>).compositeImageUrl,
      sampleJpegDataUrl
    );
    const quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);
  });

  test('(b) two simultaneous POSTs with the same askId run exactly once', async () => {
    let synthCalls = 0;
    const started = createDeferred<void>();
    const gate = createDeferred<Record<string, unknown>>();
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async () => {
        synthCalls += 1;
        started.resolve();
        return gate.promise;
      },
    });
    const user = await seedConsentedMember('concurrent');
    const askId = crypto.randomUUID();
    const look = makeLookPayload('Concurrent Tee', { askId });

    const both = Promise.all([
      postJson(baseUrl, '/api/vton/synthesize', user.token, look),
      postJson(baseUrl, '/api/vton/synthesize', user.token, { ...look, askId: askId.toUpperCase() }),
    ]);
    await started.promise;
    gate.resolve(makeSuccessResult());

    const [res1, res2] = await both;
    assert.deepEqual([res1.status, res2.status].sort((a, b) => a - b), [200, 409]);
    const conflict = res1.status === 409 ? res1 : res2;
    assert.equal(conflict.body.code, 'VTON_ASK_RUNNING');
    assert.equal(synthCalls, 1);
    const quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);
  });

  test('(c) repeat POST with the same askId after success never reruns or charges twice', async () => {
    let synthCalls = 0;
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async () => {
        synthCalls += 1;
        return makeSuccessResult();
      },
    });
    const user = await seedConsentedMember('after_success');
    const askId = crypto.randomUUID();
    const look = makeLookPayload('Done Tee', { askId });

    const first = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(first.status, 200);
    assert.equal(synthCalls, 1);

    const repeat = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.notEqual(repeat.status, 200);
    assert.equal(repeat.status, 409);
    assert.equal(repeat.body.code, 'VTON_ASK_RUNNING');
    assert.equal(synthCalls, 1);
    const quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);
  });

  test('(d) client destroys socket while synthesizer runs: the try comes back, and a new ask costs one', async () => {
    let synthCalls = 0;
    const started = createDeferred<void>();
    const gate = createDeferred<Record<string, unknown>>();
    const serverSawClose = createDeferred<void>();
    const { port, baseUrl } = await startRouterServer(
      {
        synthesizeVtonLookImpl: async () => {
          synthCalls += 1;
          started.resolve();
          return gate.promise;
        },
      },
      () => serverSawClose.resolve()
    );
    const user = await seedConsentedMember('disconnect_mid');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);
    const bodyBuf = Buffer.from(
      JSON.stringify(makeLookPayload('Disconnect Tee', { askId })),
      'utf8'
    );

    const clientReq = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api/vton/synthesize',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
        'Content-Length': String(bodyBuf.length),
      },
    });
    clientReq.on('error', () => {});
    clientReq.end(bodyBuf);

    await started.promise;
    clientReq.destroy();
    await serverSawClose.promise;

    gate.resolve(makeSuccessResult());
    const stoppedJob = await waitForTerminalJob(baseUrl, jobId, user.token);
    assert.equal(stoppedJob.status, 'failed');
    assert.equal(stoppedJob.errorMessage, 'vton_client_disconnected');
    assert.equal(stoppedJob.quotaRefunded, true);
    assert.equal(synthCalls, 1);
    assert.equal((await getVtonQuota(user.userId)).used, 0);

    const again = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      user.token,
      makeLookPayload('Disconnect Tee', { askId: crypto.randomUUID() })
    );
    assert.equal(again.status, 200);
    assert.equal((await getVtonQuota(user.userId)).used, 1);
  });

  test('(e) synthesizer error or no-picture result uses zero tries and records refund on row', async () => {
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async (params: Record<string, unknown>) => {
        const slots = params.slots as Record<string, { name?: string }> | undefined;
        if (slots?.top?.name === 'Boom') {
          throw new Error('provider_boom');
        }
        return makeNoPictureResult();
      },
    });

    const userErr = await seedConsentedMember('err_refund');
    const errAskId = crypto.randomUUID();
    const errRes = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      userErr.token,
      makeLookPayload('Boom', { askId: errAskId })
    );
    assert.equal(errRes.status, 500);
    assert.equal(errRes.body.quotaRefunded, true);
    const errQuota = await getVtonQuota(userErr.userId);
    assert.equal(errQuota.used, 0);
    assert.equal(errQuota.refunded, 1);
    const errJobRes = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(vtonAskJobId(errAskId))}`,
      userErr.token
    );
    assert.equal(errJobRes.status, 200);
    const errJob = errJobRes.body.job as Record<string, unknown>;
    assert.equal(errJob.status, 'failed');
    assert.equal(errJob.quotaRefunded, true);
    assert.equal(errJob.errorMessage, errRes.body.error);
    assert.equal(
      errJob.errorMessage,
      'VTON 요청 처리 중 오류가 발생해 AI 횟수를 자동 환불했어요.'
    );

    const userEmpty = await seedConsentedMember('empty_refund');
    const emptyAskId = crypto.randomUUID();
    const emptyRes = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      userEmpty.token,
      makeLookPayload('Empty', { askId: emptyAskId })
    );
    assert.equal(emptyRes.status, 200);
    assert.equal(emptyRes.body.quotaRefunded, true);
    const emptyQuota = await getVtonQuota(userEmpty.userId);
    assert.equal(emptyQuota.used, 0);
    assert.equal(emptyQuota.refunded, 1);
    const emptyJobRes = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(vtonAskJobId(emptyAskId))}`,
      userEmpty.token
    );
    assert.equal(emptyJobRes.status, 200);
    const emptyJob = emptyJobRes.body.job as Record<string, unknown>;
    assert.equal(emptyJob.status, 'completed');
    assert.equal(emptyJob.quotaRefunded, true);
    assert.equal((emptyJob.result as Record<string, unknown>).quotaRefunded, true);
  });

  test('(f) another member receives 403 when reading an ask row', async () => {
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async () => makeSuccessResult(),
    });
    const owner = await seedConsentedMember('owner');
    const other = await seedConsentedMember('other');
    const askId = crypto.randomUUID();

    const created = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      owner.token,
      makeLookPayload('Private Tee', { askId })
    );
    assert.equal(created.status, 200);

    const otherGet = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(vtonAskJobId(askId))}`,
      other.token
    );
    assert.equal(otherGet.status, 403);
  });

  test('(g) quota exhausted returns 429, leaves no row behind, and allows retrying same askId', async () => {
    let synthCalls = 0;
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async () => {
        synthCalls += 1;
        return makeSuccessResult();
      },
    });
    const user = await seedConsentedMember('quota_429');
    await exhaustFreeQuota(user.userId);
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);
    const look = makeLookPayload('Quota Tee', { askId });

    const refused = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(refused.status, 429);
    assert.equal(refused.body.code, 'DAILY_VTON_QUOTA_EXCEEDED');
    assert.equal(synthCalls, 0);
    assert.equal(await getVtonJobById(db, jobId), null);
    const missing = await getJson(baseUrl, `/api/vton/jobs/${encodeURIComponent(jobId)}`, user.token);
    assert.equal(missing.status, 404);

    await db.prepare('DELETE FROM ai_usage_logs WHERE user_id = ?').run(String(user.userId));
    await db.prepare('DELETE FROM ai_quota_reservations WHERE user_id = ?').run(String(user.userId));

    const retried = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(retried.status, 200);
    assert.equal(synthCalls, 1);
    const completed = await getJson(baseUrl, `/api/vton/jobs/${encodeURIComponent(jobId)}`, user.token);
    assert.equal(completed.status, 200);
    assert.equal((completed.body.job as Record<string, unknown>).status, 'completed');
  });

  test('(h) without askId two POSTs still run twice and count two tries', async () => {
    let synthCalls = 0;
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async () => {
        synthCalls += 1;
        return makeSuccessResult();
      },
    });
    const user = await seedConsentedMember('no_ask_id');
    const look = makeLookPayload('Plain Tee');

    const first = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    const second = await postJson(baseUrl, '/api/vton/synthesize', user.token, look);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(synthCalls, 2);
    assert.equal((await getVtonQuota(user.userId)).used, 2);
  });

  test('(i) malformed askId values are ignored as if absent', async () => {
    let synthCalls = 0;
    const seenAskIds: unknown[] = [];
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async (params: Record<string, unknown>) => {
        synthCalls += 1;
        seenAskIds.push(params.askId);
        return makeSuccessResult();
      },
    });

    const userA = await seedConsentedMember('bad_ask_a');
    const first = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      userA.token,
      makeLookPayload('Bad Id 1', { askId: 'not-a-uuid' })
    );
    const second = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      userA.token,
      makeLookPayload('Bad Id 2', { askId: 'not-a-uuid' })
    );
    const third = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      userA.token,
      makeLookPayload('Bad Id 3', { askId: `${crypto.randomUUID()} ` })
    );
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 200);
    assert.equal((await getVtonQuota(userA.userId)).used, 3);
    assert.equal(await getVtonJobById(db, 'ask-not-a-uuid'), null);

    const userB = await seedConsentedMember('bad_ask_b');
    const prefixed = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      userB.token,
      makeLookPayload('Bad Id 4', { askId: `ask-${crypto.randomUUID()}` })
    );
    const numeric = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      userB.token,
      makeLookPayload('Bad Id 5', { askId: 12345 })
    );
    assert.equal(prefixed.status, 200);
    assert.equal(numeric.status, 200);
    assert.equal((await getVtonQuota(userB.userId)).used, 2);
    assert.equal(synthCalls, 5);
    assert.deepEqual(seenAskIds, [undefined, undefined, undefined, undefined, undefined]);
  });

  function wrapDbForUpdate(
    baseDb: typeof db,
    onUpdateRun: () => Promise<void> | void,
    afterUpdateRun?: () => Promise<void> | void
  ) {
    return {
      dialect: baseDb.dialect,
      driver: baseDb.driver,
      exec: (...args: unknown[]) => (baseDb.exec as (...a: unknown[]) => unknown)(...args),
      get: (...args: unknown[]) => (baseDb.get as (...a: unknown[]) => unknown)(...args),
      all: (...args: unknown[]) => (baseDb.all as (...a: unknown[]) => unknown)(...args),
      run: (...args: unknown[]) => (baseDb.run as (...a: unknown[]) => unknown)(...args),
      transaction: (...args: unknown[]) =>
        (baseDb.transaction as (...a: unknown[]) => unknown)(...args),
      prepare(sql: string) {
        const stmt = baseDb.prepare(sql);
        if (!/^\s*UPDATE\s+vton_jobs\b/i.test(sql)) {
          return stmt;
        }
        return {
          get: (...args: unknown[]) => stmt.get(...args),
          all: (...args: unknown[]) => stmt.all(...args),
          run: async (...args: unknown[]) => {
            await onUpdateRun();
            const outcome = await stmt.run(...args);
            await afterUpdateRun?.();
            return outcome;
          },
        };
      },
    };
  }

  test('(j) finishVtonAsk retries once after a write throw, keeping completed and unrefunded', async () => {
    let updateAttempts = 0;
    const wrappedDb = wrapDbForUpdate(db, () => {
      updateAttempts += 1;
      if (updateAttempts === 1) {
        throw new Error('transient_write_error');
      }
    });
    const { baseUrl } = await startRouterServer({
      db: wrappedDb,
      synthesizeVtonLookImpl: async () => makeSuccessResult(),
    });
    const user = await seedConsentedMember('write_retry_once');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);

    const res = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      user.token,
      makeLookPayload('Retry Once Tee', { askId })
    );
    assert.equal(res.status, 200);
    assert.equal(updateAttempts, 2);
    const job = await getVtonJobById(db, jobId);
    assert.ok(job);
    assert.equal(job.status, 'completed');
    assert.equal(job.quotaRefunded, false);
    assert.equal((job.result as Record<string, unknown>).compositeImageUrl, sampleJpegDataUrl);
    const quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);
  });

  test('(k) when finishVtonAsk always throws and the client is gone, refunds and leaves row not completed', async () => {
    let updateAttempts = 0;
    let destroyed = false;
    const serverSawClose = createDeferred<void>();
    let clientReq!: http.ClientRequest;
    const wrappedDb = wrapDbForUpdate(db, async () => {
      updateAttempts += 1;
      if (!destroyed) {
        destroyed = true;
        clientReq.destroy();
        await serverSawClose.promise;
      }
      throw new Error('persistent_write_error');
    });
    const { port } = await startRouterServer(
      {
        db: wrappedDb,
        synthesizeVtonLookImpl: async () => makeSuccessResult(),
      },
      () => serverSawClose.resolve()
    );
    const user = await seedConsentedMember('write_always_fails');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);
    const bodyBuf = Buffer.from(
      JSON.stringify(makeLookPayload('Always Fail Tee', { askId })),
      'utf8'
    );

    clientReq = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api/vton/synthesize',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
        'Content-Length': String(bodyBuf.length),
      },
    });
    clientReq.on('error', () => {});
    clientReq.end(bodyBuf);

    let refundedQuota = await getVtonQuota(user.userId);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      refundedQuota = await getVtonQuota(user.userId);
      if (refundedQuota.used === 0 && refundedQuota.refunded === 1 && updateAttempts >= 3) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(updateAttempts, 3);
    assert.equal(refundedQuota.used, 0);
    assert.equal(refundedQuota.refunded, 1);
    const row = await getVtonJobById(db, jobId);
    assert.ok(row);
    assert.notEqual(row.status, 'completed');
    const countRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM vton_jobs WHERE id = ?')
      .get(jobId);
    assert.equal(Number((countRow as { cnt?: number })?.cnt || 0), 1);
  });

  test('(m) when the picture was saved but the answer of the write was lost and the client is gone, one try stays used', async () => {
    let updateAttempts = 0;
    let destroyed = false;
    const serverSawClose = createDeferred<void>();
    let clientReq!: http.ClientRequest;
    const wrappedDb = wrapDbForUpdate(db, () => {}, async () => {
      updateAttempts += 1;
      if (!destroyed) {
        destroyed = true;
        clientReq.destroy();
        await serverSawClose.promise;
        throw new Error('answer_lost');
      }
    });
    const { port } = await startRouterServer(
      {
        db: wrappedDb,
        synthesizeVtonLookImpl: async () => makeSuccessResult(),
      },
      () => serverSawClose.resolve()
    );
    const user = await seedConsentedMember('write_answer_lost');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);
    const bodyBuf = Buffer.from(
      JSON.stringify(makeLookPayload('Answer Lost Tee', { askId })),
      'utf8'
    );

    clientReq = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api/vton/synthesize',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${user.token}`,
        'Content-Type': 'application/json',
        'Content-Length': String(bodyBuf.length),
      },
    });
    clientReq.on('error', () => {});
    clientReq.end(bodyBuf);

    for (let attempt = 0; attempt < 200 && updateAttempts < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(updateAttempts, 2);
    assert.equal((await getVtonJobById(db, jobId))?.status, 'completed');
    const quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);
  });

  test('(l) a row owned by another member stays untouched by finishVtonAsk and duplicate POST', async () => {
    const { baseUrl } = await startRouterServer({
      synthesizeVtonLookImpl: async () => makeSuccessResult(),
    });
    const owner = await seedConsentedMember('row_owner');
    const other = await seedConsentedMember('row_other');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);

    assert.equal(await claimVtonAsk(db, { askId, userId: owner.userId, params: {} }), true);
    assert.equal(
      await finishVtonAsk(db, {
        askId,
        userId: other.userId,
        status: 'completed',
        stageLabel: 'hijack',
        result: makeSuccessResult(),
        errorMessage: null,
        quotaRefunded: false,
      }),
      false
    );

    const dup = await postJson(
      baseUrl,
      '/api/vton/synthesize',
      other.token,
      makeLookPayload('Hijack Tee', { askId })
    );
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'VTON_ASK_RUNNING');

    const row = await getVtonJobById(db, jobId);
    assert.ok(row);
    assert.equal(row.userId, owner.userId);
    assert.equal(row.status, 'running');
    assert.equal(row.result, null);
    assert.equal(row.quotaRefunded, false);
  });
});
