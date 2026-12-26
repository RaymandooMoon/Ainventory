import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import sharp from 'sharp';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv4-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'fv4-api.db');
process.env.VTON_CACHE_DIR = path.join(tmpDir, 'vton-cache');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = 'fv4-fake-test-key';
delete process.env.GOOGLE_API_KEY;
delete process.env.GOOGLE_GENAI_API_KEY;

const dbMod = await import('../../server/db.js');
const rbacMod = await import('../../server/rbac.js');
const closetMod = await import('../../server/closetService.js');
const sessionMod = await import('../../server/sessionTokenStore.js');
const quotaMod = await import('../../server/aiQuotaService.js');
const vtonJobMod = await import('../../server/vtonJobService.js');
const vtonRouterMod = await import('../../server/vtonRouter.js');
const vtonQcMod = await import('../../server/vtonQcMiddleware.js');
const vtonSynthesizeMod = await import('../../server/vton/synthesize.js');
const vtonCacheMod = await import('../../server/vton/cache.js');

const { default: db, initDb, closeAndFlushDatabase } = dbMod;
const { ensureRbacSchemaAndSeeds, assignUserRole } = rbacMod;
const { ensureUserPersonalAndWishlistClosets } = closetMod;
const { hashSessionToken } = sessionMod;
const { ensureAiQuotaTable, checkAndConsumeAiQuota } = quotaMod;
const { ensureVtonJobsTable, enqueueVtonJob, getVtonJobById } = vtonJobMod;
const { createVtonRouter } = vtonRouterMod;
const { createVtonQcMiddleware, encodeRgbaToPngDataUrl, inspectUsablePicture } = vtonQcMod;
const { synthesizeVtonLook } = vtonSynthesizeMod;
const {
  getCacheEntryAsync,
  invalidateVtonCacheByOwnerPrefix,
  invalidateVtonCacheEntryAsync,
} = vtonCacheMod;

await initDb();
await ensureRbacSchemaAndSeeds(db);
await ensureAiQuotaTable(db);
await ensureVtonJobsTable(db);

test.after(() => {
  closeAndFlushDatabase();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeStudioPersonPngDataUrl(width = 128, height = 128): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const x0 = Math.floor(width * 0.36);
  const x1 = Math.floor(width * 0.64);
  const y0 = Math.floor(height * 0.12);
  const y1 = Math.floor(height * 0.89);
  const cx = Math.floor((x0 + x1) / 2);
  const headHalf = Math.max(2, Math.round((x1 - x0) * 0.22));
  const headEndY = y0 + Math.round((y1 - y0 + 1) * 0.16);
  for (let y = 0; y < height; y += 1) {
    const inHead = y >= y0 && y < headEndY;
    const rowX0 = inHead ? cx - headHalf : x0;
    const rowX1 = inHead ? cx + headHalf : x1;
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inBody = x >= rowX0 && x <= rowX1 && y >= y0 && y <= y1;
      if (inBody) {
        rgba[idx] = 36;
        rgba[idx + 1] = 40;
        rgba[idx + 2] = 48;
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = 255;
        rgba[idx + 1] = 255;
        rgba[idx + 2] = 255;
        rgba[idx + 3] = 255;
      }
    }
  }
  return encodeRgbaToPngDataUrl(width, height, rgba);
}

function makeCorruptIdatPngDataUrl(width = 128, height = 128): string {
  const valid = makeStudioPersonPngDataUrl(width, height);
  const b64 = valid.slice('data:image/png;base64,'.length);
  const buf = Buffer.from(b64, 'base64');
  const start = Math.min(buf.length - 16, 48);
  for (let i = start; i < buf.length - 12; i += 1) {
    buf[i] = (buf[i] ^ 0xff) & 0xff;
  }
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function createMemberWithSession(username: string): Promise<{
  userId: number;
  closetKey: string;
  token: string;
}> {
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const closetKey = `personal_${username}`;
  const inserted = await db
    .prepare(
      `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, verified_at, ai_processing_consent_at)
       VALUES (?, ?, 'not-used-in-test', ?, 'member', ?, ?, ?)`
    )
    .run(username, `${username}@example.test`, username, closetKey, nowIso, nowIso);
  const userId = Number(inserted.lastInsertRowid);
  const userRow = {
    id: userId,
    username,
    display_name: username,
    role: 'member',
    default_closet: closetKey,
    closet_name: `${username} closet`,
  };
  await ensureUserPersonalAndWishlistClosets(db, userRow);
  await assignUserRole(db, userId, 'member');
  const rawToken = crypto.randomBytes(24).toString('hex');
  await db
    .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashSessionToken(rawToken), userId, expiresIso);
  return { userId, closetKey, token: rawToken };
}

async function startServer(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function readUsedQuotaUnits(userId: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS used
       FROM ai_usage_logs
       WHERE user_id = ? AND feature = 'vton_synthesize'`
    )
    .get(String(userId));
  return Number(row?.used || 0);
}

async function pollJobUntilDone(
  baseUrl: string,
  token: string,
  jobId: string
): Promise<Record<string, any>> {
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 20));
    const resp = await fetch(`${baseUrl}/api/vton/jobs/${jobId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as { job: Record<string, any> };
    if (body.job.status === 'completed' || body.job.status === 'failed') {
      return body.job;
    }
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}

async function runQcMiddleware(
  middleware: (req: any, res: any, next: (err?: unknown) => void) => Promise<unknown>,
  params: Record<string, any>
): Promise<{ result: Record<string, any>; err: unknown }> {
  const req = { aborted: false, vtonSynthesisParams: params };
  const res = {
    destroyed: false,
    writableEnded: false,
    locals: {} as Record<string, any>,
    on: () => {},
    off: () => {},
  };
  let capturedErr: unknown = null;
  await middleware(req, res, (err?: unknown) => {
    capturedErr = err ?? null;
  });
  return { result: res.locals.vtonResult || {}, err: capturedErr };
}

test('a JPEG or WebP that stops early is no usable picture, whole ones and ones with trailing bytes are', async () => {
  const noise = Buffer.alloc(96 * 96 * 3);
  for (let i = 0; i < noise.length; i += 1) noise[i] = (i * 7919) % 251;
  const picture = () => sharp(noise, { raw: { width: 96, height: 96, channels: 3 } });
  const samples: Array<[string, Buffer]> = [
    ['image/jpeg', await picture().jpeg().toBuffer()],
    ['image/jpeg', await picture().jpeg({ progressive: true }).toBuffer()],
    ['image/webp', await picture().webp().toBuffer()],
    ['image/webp', await picture().webp({ lossless: true }).toBuffer()],
    ['image/webp', await picture().ensureAlpha(0.5).webp().toBuffer()],
  ];
  const inspect = (mime: string, bytes: Buffer) =>
    inspectUsablePicture({ compositeImageUrl: `data:${mime};base64,${bytes.toString('base64')}` });
  for (const [mime, bytes] of samples) {
    assert.equal(inspect(mime, bytes).ok, true);
    assert.equal(inspect(mime, Buffer.concat([bytes, Buffer.alloc(64)])).ok, true);
    assert.deepEqual(inspect(mime, bytes.subarray(0, Math.floor(bytes.length / 2))), {
      ok: false,
      reason: 'invalid_image_payload',
    });
  }
});

test('FV4 #1: /jobs and enqueueVtonJob treat 32x32 and corrupt PNG as no picture, refund once, and invalidate cache', async () => {
  const validPng = makeStudioPersonPngDataUrl(128, 128);
  const smallPng = makeStudioPersonPngDataUrl(32, 32);
  const corruptPng = makeCorruptIdatPngDataUrl(128, 128);

  assert.equal(inspectUsablePicture({ compositeImageUrl: validPng }).ok, true);
  assert.deepEqual(inspectUsablePicture({ compositeImageUrl: smallPng }), {
    ok: false,
    reason: 'image_too_small',
  });
  assert.deepEqual(inspectUsablePicture({ compositeImageUrl: corruptPng }), {
    ok: false,
    reason: 'corrupt_png_image',
  });

  const invalidated: string[] = [];
  let nextImage = smallPng;
  let nextCacheKey = 'u-900/combo-0000000000000000000000000000000000000000000000000000000000000011';

  const app = express();
  app.use(
    '/api/vton',
    createVtonRouter({
      db,
      qcLogFilePath: path.join(tmpDir, 'fv4-job-qc.log'),
      invalidateVtonCacheImpl: async (key: string) => {
        invalidated.push(key);
      },
      synthesizeVtonLookImpl: async () => ({
        ok: true,
        provider: 'gemini-vton',
        geminiUsed: true,
        layout: 'turnaround_4x2',
        cacheKey: nextCacheKey,
        compositeImageUrl: nextImage,
        handedness: 'right',
      }),
    })
  );

  const srv = await startServer(app);
  try {
    const badCases = [
      {
        user: 'fv4_job_small',
        img: smallPng,
        cacheKey: 'u-901/combo-0000000000000000000000000000000000000000000000000000000000000001',
        reason: 'image_too_small',
      },
      {
        user: 'fv4_job_corrupt',
        img: corruptPng,
        cacheKey: 'u-902/combo-0000000000000000000000000000000000000000000000000000000000000002',
        reason: 'corrupt_png_image',
      },
    ];

    for (const tc of badCases) {
      const member = await createMemberWithSession(tc.user);
      nextImage = tc.img;
      nextCacheKey = tc.cacheKey;
      const beforeInvalidated = invalidated.length;

      const post = await fetch(`${srv.baseUrl}/api/vton/jobs`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${member.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          slots: { top: { id: 1, name: 'White Tee', category: 'top' } },
          turnaroundSheet: true,
          turnaroundLayout: 'turnaround_4x2',
        }),
      });
      assert.equal(post.status, 202, tc.user);
      const init = (await post.json()) as { job: { id: string } };
      const done = await pollJobUntilDone(srv.baseUrl, member.token, init.job.id);

      assert.equal(done.status, 'completed', tc.user);
      assert.equal(done.quotaRefunded, true, tc.user);
      assert.equal(done.result.provider, 'flatlay-fallback', tc.user);
      assert.equal(done.result.geminiUsed, false, tc.user);
      assert.equal(done.result.compositeImageUrl, null, tc.user);
      assert.equal(done.result.qcStatus, 'sheet_unreadable', tc.user);
      assert.equal(done.result.fallbackReason, 'sheet_unreadable', tc.user);
      assert.deepEqual(done.result.qcReasons, [tc.reason], tc.user);
      assert.equal(invalidated.length, beforeInvalidated + 1, tc.user);
      assert.equal(invalidated[invalidated.length - 1], tc.cacheKey, tc.user);
      assert.equal(await readUsedQuotaUnits(member.userId), 0, tc.user);
    }

    // Valid 128x128 job still completes as charged with picture intact
    const okMember = await createMemberWithSession('fv4_job_ok');
    nextImage = validPng;
    nextCacheKey = 'u-903/combo-0000000000000000000000000000000000000000000000000000000000000003';
    const okPost = await fetch(`${srv.baseUrl}/api/vton/jobs`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${okMember.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        slots: { top: { id: 1, name: 'White Tee', category: 'top' } },
        turnaroundSheet: true,
        turnaroundLayout: 'turnaround_4x2',
      }),
    });
    assert.equal(okPost.status, 202);
    const okInit = (await okPost.json()) as { job: { id: string } };
    const okDone = await pollJobUntilDone(srv.baseUrl, okMember.token, okInit.job.id);
    assert.equal(okDone.status, 'completed');
    assert.equal(okDone.quotaRefunded, false);
    assert.equal(okDone.result.geminiUsed, true);
    assert.equal(okDone.result.compositeImageUrl, validPng);
    assert.equal(await readUsedQuotaUnits(okMember.userId), 1);

    // Direct enqueueVtonJob call also enforces inspectUsablePicture and refunds once
    const directMember = await createMemberWithSession('fv4_job_direct');
    const directReqId = crypto.randomUUID();
    const consumed = await checkAndConsumeAiQuota(db, {
      userId: directMember.userId,
      role: 'member',
      subscriptionTier: 'free',
      feature: 'vton_synthesize',
      units: 1,
      requestId: directReqId,
    });
    assert.equal(consumed.allowed, true);
    const directJob: any = await enqueueVtonJob(db, {
      userId: directMember.userId,
      quotaUnits: 1,
      quotaUserId: directMember.userId,
      quotaTier: 'free',
      quotaRequestId: directReqId,
      executor: async () => ({
        ok: true,
        provider: 'gemini-vton',
        geminiUsed: true,
        compositeImageUrl: smallPng,
      }),
    } as any);
    let finishedDirect: Record<string, any> | null = null;
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      const row = await getVtonJobById(db, directJob.id);
      if (row && (row.status === 'completed' || row.status === 'failed')) {
        finishedDirect = row;
        break;
      }
    }
    assert.ok(finishedDirect);
    assert.equal(finishedDirect.status, 'completed');
    assert.equal(finishedDirect.quotaRefunded, true);
    assert.equal(finishedDirect.result.provider, 'flatlay-fallback');
    assert.equal(finishedDirect.result.compositeImageUrl, null);
    assert.deepEqual(finishedDirect.result.qcReasons, ['image_too_small']);
    assert.equal(await readUsedQuotaUnits(directMember.userId), 0);
  } finally {
    await srv.close();
  }
});

test('FV4 #2: concurrent requests wait on pending check; hard fail leaves cache empty and neither shows picture', async () => {
  const memberHard = await createMemberWithSession('fv4_cache_hard');
  const memberOk = await createMemberWithSession('fv4_cache_ok');
  const validPng = makeStudioPersonPngDataUrl(128, 128);
  const validPngB64 = validPng.slice('data:image/png;base64,'.length);

  const origFetch = globalThis.fetch;
  let geminiCalls = 0;
  let createdKeys: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('generativelanguage.googleapis.com')) {
      geminiCalls += 1;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: validPngB64,
                    },
                  },
                ],
              },
            },
          ],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    // Part A: first request ends in hard failure while second request arrives during QC
    let capturedHardKey = '';
    let qc1StartedResolve: () => void = () => {};
    const qc1Started = new Promise<void>((resolve) => {
      qc1StartedResolve = resolve;
    });
    let releaseQc1: () => void = () => {};
    const qc1Gate = new Promise<void>((resolve) => {
      releaseQc1 = resolve;
    });
    let hardQcCalls = 0;

    const hardMw = createVtonQcMiddleware({
      maxAttempts: 1,
      logFilePath: path.join(tmpDir, 'fv4-concurrent-hard.log'),
      invalidateCache: async (key: string) => {
        await invalidateVtonCacheEntryAsync(key);
      },
      synthesizeLook: async (params: Record<string, any>) => {
        const out: any = await synthesizeVtonLook(params);
        if (!capturedHardKey && out?.cacheKey) capturedHardKey = String(out.cacheKey);
        return out;
      },
      visionQcImpl: async () => {
        hardQcCalls += 1;
        if (hardQcCalls === 1) {
          qc1StartedResolve();
          await qc1Gate;
        }
        return {
          ok: false,
          skipped: false,
          reasons: ['0:outfit_mismatch'],
        };
      },
    });

    const hardParams = {
      userId: memberHard.userId,
      isAuthenticated: true,
      turnaroundSheet: false,
      viewAngleDeg: 0,
      slots: {
        top: { id: 10, name: 'White Tee', category: 'top', subcategory: 'tshirt', color_hex: '#FFFFFF' },
        accessory: { id: 20, name: 'Leather Bag', category: 'accessory', subcategory: 'briefcase', color_hex: '#6B4423' },
      },
    };

    const req1Promise = runQcMiddleware(hardMw, hardParams);
    await qc1Started;
    assert.ok(capturedHardKey, 'expected synthesized cache key before QC finished');
    createdKeys.push(capturedHardKey);

    let cacheReadSettled = false;
    const cacheReadPromise = getCacheEntryAsync(capturedHardKey).then((val) => {
      cacheReadSettled = true;
      return val;
    });

    let req2Settled = false;
    const req2Promise = runQcMiddleware(hardMw, hardParams).then((val) => {
      req2Settled = true;
      return val;
    });

    await new Promise((r) => setTimeout(r, 35));
    assert.equal(cacheReadSettled, false, 'pending cache entry must not be readable before QC finishes');
    assert.equal(req2Settled, false, 'second request must not bypass QC via unchecked cache');
    assert.equal(hardQcCalls, 1);
    assert.equal(geminiCalls, 1);

    releaseQc1();
    const [out1, out2, midCache] = await Promise.all([req1Promise, req2Promise, cacheReadPromise]);

    assert.equal(midCache, null, 'rejected pending entry must resolve cache waiters to null');
    assert.equal(out1.err, null);
    assert.equal(out2.err, null);
    assert.equal(out1.result.provider, 'flatlay-fallback');
    assert.equal(out1.result.compositeImageUrl, null);
    assert.equal(out2.result.provider, 'flatlay-fallback');
    assert.equal(out2.result.compositeImageUrl, null);
    assert.equal(await getCacheEntryAsync(capturedHardKey), null);

    // Part B: happy path commits after QC passes and second waiter reuses verified entry with 1 paid call
    geminiCalls = 0;
    let capturedOkKey = '';
    let okQc1StartedResolve: () => void = () => {};
    const okQc1Started = new Promise<void>((resolve) => {
      okQc1StartedResolve = resolve;
    });
    let releaseOkQc1: () => void = () => {};
    const okQc1Gate = new Promise<void>((resolve) => {
      releaseOkQc1 = resolve;
    });
    let okQcCalls = 0;

    const okMw = createVtonQcMiddleware({
      maxAttempts: 1,
      logFilePath: path.join(tmpDir, 'fv4-concurrent-ok.log'),
      invalidateCache: async (key: string) => {
        await invalidateVtonCacheEntryAsync(key);
      },
      synthesizeLook: async (params: Record<string, any>) => {
        const out: any = await synthesizeVtonLook(params);
        if (!capturedOkKey && out?.cacheKey) capturedOkKey = String(out.cacheKey);
        return out;
      },
      visionQcImpl: async () => {
        okQcCalls += 1;
        if (okQcCalls === 1) {
          okQc1StartedResolve();
          await okQc1Gate;
        }
        return {
          ok: true,
          skipped: false,
          reasons: [],
        };
      },
    });

    const okParams = {
      userId: memberOk.userId,
      isAuthenticated: true,
      turnaroundSheet: false,
      viewAngleDeg: 0,
      slots: {
        top: { id: 30, name: 'Navy Knit', category: 'top', subcategory: 'knit', color_hex: '#1E293B' },
        accessory: { id: 40, name: 'Brown Tote', category: 'accessory', subcategory: 'tote', color_hex: '#6B4423' },
      },
    };

    const okReq1Promise = runQcMiddleware(okMw, okParams);
    await okQc1Started;
    assert.ok(capturedOkKey);
    createdKeys.push(capturedOkKey);

    let okReq2Settled = false;
    const okReq2Promise = runQcMiddleware(okMw, okParams).then((val) => {
      okReq2Settled = true;
      return val;
    });

    await new Promise((r) => setTimeout(r, 35));
    assert.equal(okReq2Settled, false);
    assert.equal(geminiCalls, 1);

    releaseOkQc1();
    const [okOut1, okOut2] = await Promise.all([okReq1Promise, okReq2Promise]);
    assert.equal(okOut1.result.qcStatus, 'passed');
    assert.equal(okOut2.result.qcStatus, 'passed');
    assert.equal(okOut2.result.cached, true);
    assert.equal(okOut1.result.compositeImageUrl, okOut2.result.compositeImageUrl);
    assert.equal(geminiCalls, 1, 'second waiter must reuse verified picture with zero extra paid call');
    assert.equal(okQcCalls, 1);
  } finally {
    globalThis.fetch = origFetch;
    for (const key of createdKeys) {
      await invalidateVtonCacheEntryAsync(key);
    }
    invalidateVtonCacheByOwnerPrefix(`u-${memberHard.userId}`);
    invalidateVtonCacheByOwnerPrefix(`u-${memberOk.userId}`);
  }
});
