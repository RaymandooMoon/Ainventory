import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv5-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'fv5-api.db');
process.env.VTON_CACHE_DIR = path.join(tmpDir, 'vton-cache');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = 'fv5-fake-test-key';
delete process.env.GOOGLE_API_KEY;
delete process.env.GOOGLE_GENAI_API_KEY;

const dbMod = await import('../../server/db.js');
const vtonQcMod = await import('../../server/vtonQcMiddleware.js');
const vtonSynthesizeMod = await import('../../server/vton/synthesize.js');
const vtonCacheMod = await import('../../server/vton/cache.js');

const { default: db, initDb, closeAndFlushDatabase } = dbMod;
const {
  createVtonQcMiddleware,
  encodeRgbaToPngDataUrl,
  inspectUsablePicture,
  stripUnusableBasePicture,
} = vtonQcMod;
const { synthesizeVtonLook } = vtonSynthesizeMod;
const {
  commitPendingVtonCache,
  getCacheEntryAsync,
  invalidateVtonCacheByOwnerPrefix,
  invalidateVtonCacheEntryAsync,
} = vtonCacheMod;

await initDb();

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

async function createMember(username: string): Promise<number> {
  const nowIso = new Date().toISOString();
  const inserted = await db
    .prepare(
      `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, verified_at, ai_processing_consent_at)
       VALUES (?, ?, 'not-used-in-test', ?, 'member', ?, ?, ?)`
    )
    .run(username, `${username}@example.test`, username, `personal_${username}`, nowIso, nowIso);
  return Number(inserted.lastInsertRowid);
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

function makeGeminiJsonResponse(dataUrl: string): Response {
  const b64 = dataUrl.slice('data:image/png;base64,'.length);
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ inlineData: { mimeType: 'image/png', data: b64 } }],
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

test('FV5 #1: job finishing first cannot commit over pending direct vision check; standalone raster entry is vision-checked and promoted without re-synthesis', async () => {
  const memberShared = await createMember('fv5_shared_job_direct');
  const memberRaster = await createMember('fv5_raster_promote');
  const validPng = makeStudioPersonPngDataUrl(128, 128);
  const origFetch = globalThis.fetch;
  let geminiCalls = 0;
  let releaseGemini: (() => void) | null = null;
  let geminiStartedResolve: (() => void) | null = null;
  const createdKeys: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('generativelanguage.googleapis.com')) {
      geminiCalls += 1;
      if (geminiStartedResolve) {
        const notify = geminiStartedResolve;
        geminiStartedResolve = null;
        notify();
      }
      if (releaseGemini) {
        const waitGate = releaseGemini;
        releaseGemini = null;
        await waitGate();
      }
      return makeGeminiJsonResponse(validPng);
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    // Part A: job and direct share one in-flight synthesis; job passes raster check first while direct vision check fails.
    const geminiStarted = new Promise<void>((resolve) => {
      geminiStartedResolve = resolve;
    });
    let resolveGeminiGate: () => void = () => {};
    const geminiGate = new Promise<void>((resolve) => {
      resolveGeminiGate = resolve;
    });
    releaseGemini = () => geminiGate;

    let qc1StartedResolve: () => void = () => {};
    const qc1Started = new Promise<void>((resolve) => {
      qc1StartedResolve = resolve;
    });
    let releaseQc1: () => void = () => {};
    const qc1Gate = new Promise<void>((resolve) => {
      releaseQc1 = resolve;
    });
    let capturedKey = '';
    let qcCalls = 0;

    const directMw = createVtonQcMiddleware({
      maxAttempts: 1,
      logFilePath: path.join(tmpDir, 'fv5-shared-hard.log'),
      invalidateCache: async (key: string) => {
        await invalidateVtonCacheEntryAsync(key);
      },
      synthesizeLook: async (params: Record<string, any>) => {
        const out: any = await synthesizeVtonLook(params);
        if (!capturedKey && out?.cacheKey) capturedKey = String(out.cacheKey);
        return out;
      },
      visionQcImpl: async () => {
        qcCalls += 1;
        if (qcCalls === 1) {
          qc1StartedResolve();
          await qc1Gate;
        }
        return { ok: false, skipped: false, reasons: ['0:outfit_mismatch'] };
      },
    });

    const sharedParams = {
      userId: memberShared,
      isAuthenticated: true,
      turnaroundSheet: false,
      viewAngleDeg: 0,
      slots: {
        top: { id: 101, name: 'FV5 Shared Tee', category: 'top', subcategory: 'tshirt', color_hex: '#FFFFFF' },
        accessory: { id: 202, name: 'FV5 Bag', category: 'accessory', subcategory: 'briefcase', color_hex: '#6B4423' },
      },
    };

    const jobSynthPromise = synthesizeVtonLook({
      ...sharedParams,
      deferCacheWrite: true,
      cacheCommitOwner: 'job',
    });
    await geminiStarted;

    // Direct request joins the same running synthesis (no second Gemini call)
    const direct1Promise = runQcMiddleware(directMw, sharedParams);
    await new Promise((r) => setTimeout(r, 15));
    resolveGeminiGate();

    const jobResult = await jobSynthPromise;
    assert.equal(geminiCalls, 1, 'job and direct must share one synthesis call');
    assert.equal(inspectUsablePicture(jobResult).ok, true);

    await qc1Started;
    assert.ok(capturedKey);
    createdKeys.push(capturedKey);

    // Job finishes raster check first and tries to commit while direct vision check is still running
    const jobCommitted = await commitPendingVtonCache(jobResult, {
      owner: 'job',
      level: 'raster',
    });
    assert.equal(jobCommitted, false, 'job must not commit while direct check of same result is pending');

    let laterCacheSettled = false;
    const laterCachePromise = getCacheEntryAsync(capturedKey).then((val) => {
      laterCacheSettled = true;
      return val;
    });
    let directLaterSettled = false;
    const directLaterPromise = runQcMiddleware(directMw, sharedParams).then((val) => {
      directLaterSettled = true;
      return val;
    });

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(laterCacheSettled, false, 'later cache reader must still wait for direct check');
    assert.equal(directLaterSettled, false, 'later direct request must not get unchecked picture');

    releaseQc1();
    const [d1, dLater, midCache] = await Promise.all([
      direct1Promise,
      directLaterPromise,
      laterCachePromise,
    ]);
    assert.equal(midCache, null);
    assert.equal(d1.result.compositeImageUrl, null);
    assert.equal(d1.result.provider, 'flatlay-fallback');
    assert.equal(dLater.result.compositeImageUrl, null);
    assert.equal(dLater.result.provider, 'flatlay-fallback');
    assert.equal(await getCacheEntryAsync(capturedKey), null);

    // Part B: standalone job commits at 'raster'; later direct request runs vision check without re-synthesis and raises level to 'vision'.
    geminiCalls = 0;
    const rasterParams = {
      userId: memberRaster,
      isAuthenticated: true,
      turnaroundSheet: false,
      viewAngleDeg: 0,
      slots: {
        top: { id: 303, name: 'FV5 Raster Tee', category: 'top', subcategory: 'tshirt', color_hex: '#1E293B' },
        accessory: { id: 404, name: 'FV5 Raster Bag', category: 'accessory', subcategory: 'tote', color_hex: '#6B4423' },
      },
    };
    const soloJobResult: any = await synthesizeVtonLook({
      ...rasterParams,
      deferCacheWrite: true,
      cacheCommitOwner: 'job',
    });
    assert.equal(geminiCalls, 1);
    createdKeys.push(String(soloJobResult.cacheKey));
    const soloCommitted = await commitPendingVtonCache(soloJobResult, {
      owner: 'job',
      level: 'raster',
    });
    assert.equal(soloCommitted, true);
    const rasterEntry = await getCacheEntryAsync(String(soloJobResult.cacheKey));
    assert.equal(rasterEntry?.checkLevel, 'raster');

    let promoteQcCalls = 0;
    let visionUnavailable = true;
    let duringCheck: (() => Promise<void>) | null = null;
    const promoteMw = createVtonQcMiddleware({
      maxAttempts: 1,
      logFilePath: path.join(tmpDir, 'fv5-promote.log'),
      invalidateCache: async (key: string) => {
        await invalidateVtonCacheEntryAsync(key);
      },
      synthesizeLook: (params: Record<string, any>) => synthesizeVtonLook(params),
      visionQcImpl: async () => {
        promoteQcCalls += 1;
        if (duringCheck) await duringCheck();
        return { ok: true, skipped: visionUnavailable, reasons: [] };
      },
    });

    // No verdict (no key, timeout): shown, but still to be checked next time.
    await runQcMiddleware(promoteMw, rasterParams);
    assert.equal(promoteQcCalls, 1);
    assert.equal((await getCacheEntryAsync(String(soloJobResult.cacheKey)))?.checkLevel, 'raster');
    visionUnavailable = false;

    // Replaced while the check ran: the new picture was not the one that was checked.
    const original = await getCacheEntryAsync(String(soloJobResult.cacheKey));
    duringCheck = async () => {
      await vtonCacheMod.setCacheEntry(String(soloJobResult.cacheKey), {
        ...(original as any),
        dataUrl: makeStudioPersonPngDataUrl(160, 160),
      });
    };
    await runQcMiddleware(promoteMw, rasterParams);
    assert.equal((await getCacheEntryAsync(String(soloJobResult.cacheKey)))?.checkLevel, 'raster');
    duringCheck = null;
    promoteQcCalls = 0;

    const firstDirect = await runQcMiddleware(promoteMw, rasterParams);
    assert.equal(firstDirect.result.qcStatus, 'passed');
    assert.equal(geminiCalls, 1, 'direct request must check raster entry without second synthesis');
    assert.equal(promoteQcCalls, 1);
    const promotedEntry = await getCacheEntryAsync(String(soloJobResult.cacheKey));
    assert.equal(promotedEntry?.checkLevel, 'vision');

    const secondDirect = await runQcMiddleware(promoteMw, rasterParams);
    assert.equal(secondDirect.result.qcStatus, 'passed');
    assert.equal(secondDirect.result.cached, true);
    assert.equal(geminiCalls, 1);
    assert.equal(promoteQcCalls, 1, 'vision-checked cache entry skips redundant vision check');
  } finally {
    globalThis.fetch = origFetch;
    for (const key of createdKeys) {
      await invalidateVtonCacheEntryAsync(key);
    }
    invalidateVtonCacheByOwnerPrefix(`u-${memberShared}`);
    invalidateVtonCacheByOwnerPrefix(`u-${memberRaster}`);
  }
});

test('FV5 #2: cached soft failure preserves warning code, message, and fields on subsequent cached response', async () => {
  const memberSoft = await createMember('fv5_soft_warning');
  const validPng = makeStudioPersonPngDataUrl(128, 128);
  const origFetch = globalThis.fetch;
  let geminiCalls = 0;
  let qcCalls = 0;
  let capturedKey = '';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('generativelanguage.googleapis.com')) {
      geminiCalls += 1;
      return makeGeminiJsonResponse(validPng);
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    const softMw = createVtonQcMiddleware({
      maxAttempts: 1,
      logFilePath: path.join(tmpDir, 'fv5-soft.log'),
      invalidateCache: async (key: string) => {
        await invalidateVtonCacheEntryAsync(key);
      },
      synthesizeLook: async (params: Record<string, any>) => {
        const out: any = await synthesizeVtonLook(params);
        if (!capturedKey && out?.cacheKey) capturedKey = String(out.cacheKey);
        return out;
      },
      visionQcImpl: async () => {
        qcCalls += 1;
        return { ok: false, skipped: false, reasons: ['0:wrong_bag_side'] };
      },
    });

    const softParams = {
      userId: memberSoft,
      isAuthenticated: true,
      turnaroundSheet: false,
      viewAngleDeg: 0,
      slots: {
        top: { id: 505, name: 'FV5 Soft Tee', category: 'top', subcategory: 'tshirt', color_hex: '#1E293B' },
        accessory: { id: 606, name: 'FV5 Soft Bag', category: 'accessory', subcategory: 'shoulder', color_hex: '#6B4423' },
      },
    };

    const first = await runQcMiddleware(softMw, softParams);
    assert.equal(first.result.softQcFailure, true);
    assert.equal(first.result.fallbackReason, 'qc_soft_failure_fallback');
    assert.equal(first.result.qcStatus, 'fallback_positive_only');
    assert.equal(first.result.qcPassed, false);
    assert.equal(first.result.frontOnlyDegraded, true);
    assert.equal(first.result.notificationPopup?.code, 'QC_SOFT_FAILURE_FALLBACK');
    assert.ok(first.result.notificationPopup?.messageKo);
    assert.ok(first.result.notificationPopup?.messageEn);

    const second = await runQcMiddleware(softMw, softParams);
    assert.equal(second.result.cached, true);
    assert.equal(geminiCalls, 1);
    assert.equal(qcCalls, 1);
    assert.equal(second.result.softQcFailure, true);
    assert.equal(second.result.fallbackReason, 'qc_soft_failure_fallback');
    assert.equal(second.result.qcStatus, 'fallback_positive_only');
    assert.equal(second.result.qcPassed, false);
    assert.equal(second.result.fallbackView, 'positive-only');
    assert.equal(second.result.frontOnlyDegraded, true);
    assert.deepEqual(second.result.qcReasons, first.result.qcReasons);
    assert.deepEqual(second.result.notificationPopup, first.result.notificationPopup);
  } finally {
    globalThis.fetch = origFetch;
    if (capturedKey) await invalidateVtonCacheEntryAsync(capturedKey);
    invalidateVtonCacheByOwnerPrefix(`u-${memberSoft}`);
  }
});

test('FV5 #3: good composite with broken or 32x32 base drops base without caching it and keeps composite', async () => {
  const memberDirect = await createMember('fv5_base_direct');
  const memberJob = await createMember('fv5_base_job');
  const validPng = makeStudioPersonPngDataUrl(128, 128);
  const corruptPng = makeCorruptIdatPngDataUrl(128, 128);
  const smallPng = makeStudioPersonPngDataUrl(32, 32);

  const origFetch = globalThis.fetch;
  let nextBadBase = corruptPng;
  const createdKeys: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('generativelanguage.googleapis.com')) {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const isComposite = bodyStr.includes('FV5 Base Test Garment');
      return makeGeminiJsonResponse(isComposite ? validPng : nextBadBase);
    }
    return origFetch(input, init);
  }) as typeof fetch;

  try {
    // Direct path: valid composite + corrupt base PNG
    nextBadBase = corruptPng;
    const directMw = createVtonQcMiddleware({
      maxAttempts: 1,
      logFilePath: path.join(tmpDir, 'fv5-base.log'),
      invalidateCache: async (key: string) => {
        await invalidateVtonCacheEntryAsync(key);
      },
      synthesizeLook: (params: Record<string, any>) => synthesizeVtonLook(params),
      visionQcImpl: async () => ({ ok: true, skipped: false, reasons: [] }),
    });

    const directOut = await runQcMiddleware(directMw, {
      userId: memberDirect,
      isAuthenticated: true,
      includeBaseModel: true,
      turnaroundSheet: false,
      viewAngleDeg: 0,
      slots: {
        top: { id: 707, name: 'FV5 Base Test Garment', category: 'top', subcategory: 'tshirt', color_hex: '#1E293B' },
      },
    });
    assert.equal(directOut.result.qcStatus, 'passed');
    assert.equal(directOut.result.compositeImageUrl, validPng);
    assert.equal(directOut.result.baseModelImageUrl, null);
    const directComboKey = String(directOut.result.cacheKey);
    const directBaseKey = `u-${memberDirect}/base-${String(directOut.result.baseHash)}`;
    createdKeys.push(directComboKey, directBaseKey);
    assert.ok(await getCacheEntryAsync(directComboKey), 'good composite must be cached');
    assert.equal(await getCacheEntryAsync(directBaseKey), null, 'corrupt base must not be cached');

    // Job path: valid composite + 32x32 base PNG
    nextBadBase = smallPng;
    const jobRaw: any = await synthesizeVtonLook({
      userId: memberJob,
      isAuthenticated: true,
      includeBaseModel: true,
      deferCacheWrite: true,
      cacheCommitOwner: 'job',
      turnaroundSheet: false,
      viewAngleDeg: 0,
      slots: {
        top: { id: 808, name: 'FV5 Base Test Garment', category: 'top', subcategory: 'tshirt', color_hex: '#334155' },
      },
    });
    assert.equal(inspectUsablePicture(jobRaw).ok, true);
    const { result: jobChecked, droppedBase } = stripUnusableBasePicture(jobRaw);
    assert.equal(droppedBase, true);
    assert.equal(jobChecked.compositeImageUrl, validPng);
    assert.equal(jobChecked.baseModelImageUrl, null);

    await commitPendingVtonCache(jobRaw, {
      owner: 'job',
      level: 'raster',
      excludeKinds: droppedBase ? ['base'] : [],
    });
    const jobComboKey = String(jobRaw.cacheKey);
    const jobBaseKey = `u-${memberJob}/base-${String(jobRaw.baseHash)}`;
    createdKeys.push(jobComboKey, jobBaseKey);
    assert.equal((await getCacheEntryAsync(jobComboKey))?.checkLevel, 'raster');
    assert.equal(await getCacheEntryAsync(jobBaseKey), null, '32x32 base must not be cached');
  } finally {
    globalThis.fetch = origFetch;
    for (const key of createdKeys) {
      await invalidateVtonCacheEntryAsync(key);
    }
    invalidateVtonCacheByOwnerPrefix(`u-${memberDirect}`);
    invalidateVtonCacheByOwnerPrefix(`u-${memberJob}`);
  }
});
