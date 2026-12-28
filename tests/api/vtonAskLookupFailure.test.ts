import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import express from 'express';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-vton-ask-lookup-'));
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
const { ensureAiQuotaTable, getUserAiQuotaSnapshot } = quotaMod;
await ensureAiQuotaTable(db);

const jobMod = await import('../../server/vtonJobService.js');
const { ensureVtonJobsTable, getVtonJobById, vtonAskJobId } = jobMod;
await ensureVtonJobsTable(db);

const tokenMod = await import('../../server/sessionTokenStore.js');
const { hashSessionToken } = tokenMod;

const routerMod = await import('../../server/vtonRouter.js');
const { createVtonRouter } = routerMod;

const servers: http.Server[] = [];

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeSuccessResult() {
  return {
    ok: true,
    provider: 'mock-vton',
    geminiUsed: true,
    cached: false,
    layout: 'turnaround_4x2',
    compositeImageUrl: sampleJpegDataUrl,
    equippedSlots: ['top'],
  };
}

function makeLookPayload(name: string, askId: string) {
  return {
    askId,
    turnaroundSheet: true,
    turnaroundLayout: 'turnaround_4x2',
    slots: {
      top: { name, category: 'top' },
    },
  };
}

async function seedConsentedMember(tag: string) {
  const username = `lookup_${tag}_${crypto.randomBytes(3).toString('hex')}`;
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

function wrapDb(
  baseDb: typeof db,
  hooks: {
    onUpdateRun: (runReal: () => Promise<unknown>) => Promise<unknown>;
    onJobSelectGet: (getReal: () => Promise<unknown>) => Promise<unknown>;
  }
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
      if (/^\s*UPDATE\s+vton_jobs\b/i.test(sql)) {
        return {
          get: (...args: unknown[]) => stmt.get(...args),
          all: (...args: unknown[]) => stmt.all(...args),
          run: (...args: unknown[]) => hooks.onUpdateRun(() => Promise.resolve(stmt.run(...args))),
        };
      }
      if (/^\s*SELECT\s+\*\s+FROM\s+vton_jobs\b/i.test(sql)) {
        return {
          get: (...args: unknown[]) =>
            hooks.onJobSelectGet(() => Promise.resolve(stmt.get(...args))),
          all: (...args: unknown[]) => stmt.all(...args),
          run: (...args: unknown[]) => stmt.run(...args),
        };
      }
      return stmt;
    },
  };
}

async function startRouterServer(
  options: Record<string, unknown>,
  onResponseClose: () => void
) {
  const app = express();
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
  app.use(
    '/api/vton',
    createVtonRouter({
      db,
      vtonAskLookupRetryDelaysMs: [0, 0],
      synthesizeVtonLookImpl: async () => makeSuccessResult(),
      ...options,
    })
  );
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return { port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` };
}

function sendSynthesizeRequest(port: number, token: string, payload: Record<string, unknown>) {
  const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  const req = http.request({
    hostname: '127.0.0.1',
    port,
    path: '/api/vton/synthesize',
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Content-Length': String(bodyBuf.length),
    },
  });
  req.on('error', () => {});
  req.end(bodyBuf);
  return req;
}

async function getVtonQuota(userId: number) {
  const snapshot = await getUserAiQuotaSnapshot(db, {
    userId,
    role: 'member',
    subscriptionTier: 'free',
  });
  return snapshot.vton;
}

async function getJson(baseUrl: string, routePath: string, token: string) {
  const res = await fetch(`${baseUrl}${routePath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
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

describe('vtonAskLookupFailure api', () => {
  test('(a) both writes throw after first wrote and first lookup throws: keeps try used and picture fetchable', async () => {
    let updateAttempts = 0;
    let selectAttempts = 0;
    let clientReq!: http.ClientRequest;
    const serverSawClose = createDeferred<void>();

    const wrappedDb = wrapDb(db, {
      onUpdateRun: async (runReal) => {
        updateAttempts += 1;
        if (updateAttempts === 1) {
          await runReal();
          clientReq.destroy();
          await serverSawClose.promise;
          throw new Error('first_write_answer_lost');
        }
        throw new Error('second_write_failed');
      },
      onJobSelectGet: async (getReal) => {
        selectAttempts += 1;
        if (selectAttempts === 1) {
          throw new Error('first_lookup_failed');
        }
        return getReal();
      },
    });

    const { port, baseUrl } = await startRouterServer(
      { db: wrappedDb },
      () => serverSawClose.resolve()
    );
    const user = await seedConsentedMember('retry_hit');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);

    clientReq = sendSynthesizeRequest(port, user.token, makeLookPayload('Retry Hit Tee', askId));

    for (let attempt = 0; attempt < 200 && selectAttempts < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));

    assert.equal(updateAttempts, 2);
    assert.equal(selectAttempts, 2);
    const quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);

    const fetched = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(jobId)}`,
      user.token
    );
    assert.equal(fetched.status, 200);
    const job = fetched.body.job as Record<string, unknown>;
    assert.equal(job.status, 'completed');
    assert.equal(job.quotaRefunded, false);
    assert.equal((job.result as Record<string, unknown>).compositeImageUrl, sampleJpegDataUrl);
  });

  test('(b) nothing written and lookup answers running: row becomes failed and try is refunded once', async () => {
    let updateAttempts = 0;
    let selectAttempts = 0;
    let clientReq!: http.ClientRequest;
    const serverSawClose = createDeferred<void>();

    const wrappedDb = wrapDb(db, {
      onUpdateRun: async (runReal) => {
        updateAttempts += 1;
        if (updateAttempts === 1) {
          clientReq.destroy();
          await serverSawClose.promise;
          throw new Error('first_write_failed');
        }
        if (updateAttempts === 2) {
          throw new Error('second_write_failed');
        }
        return runReal();
      },
      onJobSelectGet: async (getReal) => {
        selectAttempts += 1;
        return getReal();
      },
    });

    const { port } = await startRouterServer(
      { db: wrappedDb },
      () => serverSawClose.resolve()
    );
    const user = await seedConsentedMember('still_running');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);

    clientReq = sendSynthesizeRequest(port, user.token, makeLookPayload('Running Tee', askId));

    let quota = await getVtonQuota(user.userId);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      quota = await getVtonQuota(user.userId);
      if (quota.used === 0 && quota.refunded === 1 && updateAttempts >= 3) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.equal(updateAttempts, 3);
    assert.equal(selectAttempts, 1);
    assert.equal(quota.used, 0);
    assert.equal(quota.refunded, 1);
    const row = await getVtonJobById(db, jobId);
    assert.ok(row);
    assert.equal(row.status, 'failed');
  });

  test('(c) all lookups fail: retries 3 times then returns false and refunds as today', async () => {
    let updateAttempts = 0;
    let selectAttempts = 0;
    let clientReq!: http.ClientRequest;
    const serverSawClose = createDeferred<void>();

    const wrappedDb = wrapDb(db, {
      onUpdateRun: async () => {
        updateAttempts += 1;
        if (updateAttempts === 1) {
          clientReq.destroy();
          await serverSawClose.promise;
        }
        throw new Error('write_failed');
      },
      onJobSelectGet: async () => {
        selectAttempts += 1;
        throw new Error('lookup_failed');
      },
    });

    const { port } = await startRouterServer(
      { db: wrappedDb },
      () => serverSawClose.resolve()
    );
    const user = await seedConsentedMember('all_fail');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);

    clientReq = sendSynthesizeRequest(port, user.token, makeLookPayload('All Fail Tee', askId));

    let quota = await getVtonQuota(user.userId);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      quota = await getVtonQuota(user.userId);
      if (quota.used === 0 && quota.refunded === 1 && selectAttempts >= 3 && updateAttempts >= 3) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.equal(updateAttempts, 3);
    assert.equal(selectAttempts, 3);
    assert.equal(quota.used, 0);
    assert.equal(quota.refunded, 1);
    const row = await getVtonJobById(db, jobId);
    assert.ok(row);
    assert.equal(row.status, 'running');
  });

  test('(d) when failed write changes nothing without throwing, rechecks row once and keeps saved picture', async () => {
    let updateAttempts = 0;
    let selectAttempts = 0;
    let clientReq!: http.ClientRequest;
    const serverSawClose = createDeferred<void>();

    const wrappedDb = wrapDb(db, {
      onUpdateRun: async (runReal) => {
        updateAttempts += 1;
        if (updateAttempts === 1) {
          await runReal();
          clientReq.destroy();
          await serverSawClose.promise;
          throw new Error('first_write_answer_lost');
        }
        if (updateAttempts === 2) {
          throw new Error('second_write_failed');
        }
        return runReal();
      },
      onJobSelectGet: async (getReal) => {
        selectAttempts += 1;
        if (selectAttempts <= 3) {
          throw new Error('lookup_failed');
        }
        return getReal();
      },
    });

    const { port, baseUrl } = await startRouterServer(
      { db: wrappedDb },
      () => serverSawClose.resolve()
    );
    const user = await seedConsentedMember('recheck_after_noop');
    const askId = crypto.randomUUID();
    const jobId = vtonAskJobId(askId);

    clientReq = sendSynthesizeRequest(port, user.token, makeLookPayload('Recheck Tee', askId));

    for (let attempt = 0; attempt < 200 && selectAttempts < 4; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));

    assert.equal(updateAttempts, 3);
    assert.equal(selectAttempts, 4);
    const quota = await getVtonQuota(user.userId);
    assert.equal(quota.used, 1);
    assert.equal(quota.refunded, 0);

    const fetched = await getJson(
      baseUrl,
      `/api/vton/jobs/${encodeURIComponent(jobId)}`,
      user.token
    );
    assert.equal(fetched.status, 200);
    const job = fetched.body.job as Record<string, unknown>;
    assert.equal(job.status, 'completed');
    assert.equal((job.result as Record<string, unknown>).compositeImageUrl, sampleJpegDataUrl);
  });
});
