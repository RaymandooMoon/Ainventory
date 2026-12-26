import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv1-unit-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'fv1-unit.db');

const qcMod = await import('../../server/vtonQcMiddleware.js');
const jobMod = await import('../../server/vtonJobService.js');

const { createVtonQcMiddleware, encodeRgbaToPngDataUrl } = qcMod;
const { isNoPictureVtonResult } = jobMod;

test.after(() => {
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
  // Overwrite compressed image bytes while keeping the PNG signature and IHDR dimensions intact.
  const start = Math.min(buf.length - 16, 48);
  for (let i = start; i < buf.length - 12; i += 1) {
    buf[i] = (buf[i] ^ 0xff) & 0xff;
  }
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function makeMinimalJpegDataUrl(width: number, height: number): string {
  const buf = Buffer.from([
    0xff, 0xd8, // SOI
    0xff, 0xc0, // SOF0
    0x00, 0x11, // length 17
    0x08, // precision
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03, // components
    0x01, 0x22, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01,
    0xff, 0xd9, // EOI
  ]);
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

interface MockRes {
  destroyed: boolean;
  writableEnded: boolean;
  locals: Record<string, any>;
  on: () => void;
  off: () => void;
}

async function runQcMiddleware(
  middleware: (req: any, res: any, next: (err?: unknown) => void) => Promise<unknown>,
  params: Record<string, any>
): Promise<{ result: Record<string, any>; err: unknown }> {
  const req = { aborted: false, vtonSynthesisParams: params };
  const res: MockRes = {
    destroyed: false,
    writableEnded: false,
    locals: {},
    on: () => {},
    off: () => {},
  };
  let capturedErr: unknown = null;
  await middleware(req, res, (err?: unknown) => {
    capturedErr = err ?? null;
  });
  return { result: res.locals.vtonResult || {}, err: capturedErr };
}

test('FV1 #3: single-shot 4x2 rejects malformed, undecodable, and under-64x64 images and invalidates cache', async () => {
  const cases = [
    {
      name: 'malformed data URL',
      imageUrl: 'not-a-data-url',
      expectedReason: 'invalid_image_data_url',
    },
    {
      name: 'malformed base64 payload',
      imageUrl: 'data:image/png;base64,!!!invalid!!!',
      expectedReason: 'invalid_image_data_url',
    },
    {
      name: 'unreadable header bytes',
      imageUrl: `data:image/png;base64,${Buffer.alloc(48, 7).toString('base64')}`,
      expectedReason: 'invalid_image_payload',
    },
    {
      name: '32x32 PNG under 64x64',
      imageUrl: makeStudioPersonPngDataUrl(32, 32),
      expectedReason: 'image_too_small',
    },
    {
      name: '32x32 JPEG under 64x64',
      imageUrl: makeMinimalJpegDataUrl(32, 32),
      expectedReason: 'image_too_small',
    },
    {
      name: '128x128 PNG with corrupt IDAT',
      imageUrl: makeCorruptIdatPngDataUrl(128, 128),
      expectedReason: 'corrupt_png_image',
    },
  ];

  for (const tc of cases) {
    const invalidatedKeys: string[] = [];
    let calls = 0;
    const middleware = createVtonQcMiddleware({
      maxAttempts: 1,
      logFilePath: path.join(tmpDir, 'qc-f3.log'),
      invalidateCache: async (key: string) => {
        invalidatedKeys.push(key);
      },
      synthesizeLook: async () => {
        calls += 1;
        return {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          layout: 'turnaround_4x2',
          cacheKey: 'u-1/combo-0000000000000000000000000000000000000000000000000000000000000001',
          compositeImageUrl: tc.imageUrl,
          handedness: 'right',
        };
      },
    });

    const { result, err } = await runQcMiddleware(middleware, {
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      viewAngleDeg: 0,
    });

    assert.equal(err, null, tc.name);
    assert.equal(calls, 1, tc.name);
    assert.equal(invalidatedKeys.length, 1, `${tc.name} must invalidate cache`);
    assert.equal(result.provider, 'flatlay-fallback', tc.name);
    assert.equal(result.geminiUsed, false, tc.name);
    assert.equal(result.compositeImageUrl, null, tc.name);
    assert.equal(result.qcStatus, 'sheet_unreadable', tc.name);
    assert.equal(result.qcPassed, false, tc.name);
    assert.deepEqual(result.qcReasons, [tc.expectedReason], tc.name);
    assert.equal(isNoPictureVtonResult(result), true, `${tc.name} must trigger no-picture refund path`);
  }
});

test('FV1 #3: single-shot 4x2 accepts valid decodable 128x128 PNG without invalidating cache', async () => {
  const invalidatedKeys: string[] = [];
  const validPng = makeStudioPersonPngDataUrl(128, 128);
  const middleware = createVtonQcMiddleware({
    maxAttempts: 1,
    logFilePath: path.join(tmpDir, 'qc-f3-ok.log'),
    invalidateCache: async (key: string) => {
      invalidatedKeys.push(key);
    },
    synthesizeLook: async () => ({
      ok: true,
      provider: 'gemini-vton',
      geminiUsed: true,
      layout: 'turnaround_4x2',
      cacheKey: 'u-1/combo-0000000000000000000000000000000000000000000000000000000000000002',
      compositeImageUrl: validPng,
      handedness: 'right',
    }),
  });

  const { result, err } = await runQcMiddleware(middleware, {
    turnaroundSheet: true,
    turnaroundLayout: 'turnaround_4x2',
    viewAngleDeg: 0,
  });

  assert.equal(err, null);
  assert.equal(invalidatedKeys.length, 0);
  assert.equal(result.qcStatus, 'single_shot_budget_pass');
  assert.equal(result.qcPassed, true);
  assert.equal(result.compositeImageUrl, validPng);
  assert.equal(isNoPictureVtonResult(result), false);
});

test('FV1 #4: single-front hard fail returns no picture (no rescue call) and soft fail returns picture with warning', async () => {
  const validPng = makeStudioPersonPngDataUrl(128, 128);
  const corruptPng = makeCorruptIdatPngDataUrl(128, 128);

  const hardCases = [
    {
      name: 'hallucinated outerwear',
      imageUrl: validPng,
      visionReasons: ['0:hallucinated_outerwear'],
      expectedFallbackReason: 'qc_validation_failed',
    },
    {
      name: 'wrong garment (outfit mismatch)',
      imageUrl: validPng,
      visionReasons: ['0:outfit_mismatch'],
      expectedFallbackReason: 'qc_validation_failed',
    },
    {
      name: 'broken PNG image',
      imageUrl: corruptPng,
      visionReasons: [],
      expectedFallbackReason: 'sheet_unreadable',
    },
    {
      name: 'mixed soft and hard failure',
      imageUrl: validPng,
      visionReasons: ['0:wrong_bag_side', '0:outfit_mismatch'],
      expectedFallbackReason: 'qc_validation_failed',
    },
  ];

  for (const tc of hardCases) {
    let calls = 0;
    const middleware = createVtonQcMiddleware({
      maxAttempts: 2,
      logFilePath: path.join(tmpDir, 'qc-f4-hard.log'),
      invalidateCache: async () => {},
      visionQcImpl: async () => ({
        ok: false,
        skipped: false,
        reasons: tc.visionReasons,
      }),
      synthesizeLook: async () => {
        calls += 1;
        return {
          ok: true,
          provider: 'gemini-vton',
          geminiUsed: true,
          layout: 'single',
          viewAngleDeg: 0,
          equippedSlots: ['top', 'bottom', 'shoes'],
          hasEquippedBag: true,
          hasEquippedOuter: false,
          hasEquippedTopMid: false,
          studioBackdropHex: '#FFFFFF',
          compositeImageUrl: tc.imageUrl,
          handedness: 'right',
        };
      },
    });

    const { result, err } = await runQcMiddleware(middleware, {
      turnaroundSheet: false,
      viewAngleDeg: 0,
    });

    assert.equal(err, null, tc.name);
    assert.equal(calls, 2, `${tc.name} must not trigger extra rescue call`);
    assert.equal(result.provider, 'flatlay-fallback', tc.name);
    assert.equal(result.geminiUsed, false, tc.name);
    assert.equal(result.compositeImageUrl, null, tc.name);
    assert.equal(result.qcStatus, 'failed_fallback_flatlay', tc.name);
    assert.equal(result.fallbackReason, tc.expectedFallbackReason, tc.name);
    assert.equal(isNoPictureVtonResult(result), true, `${tc.name} must trigger refund path`);
  }

  let softCalls = 0;
  const softMiddleware = createVtonQcMiddleware({
    maxAttempts: 2,
    logFilePath: path.join(tmpDir, 'qc-f4-soft.log'),
    invalidateCache: async () => {},
    visionQcImpl: async () => ({
      ok: false,
      skipped: false,
      reasons: ['0:wrong_bag_side'],
    }),
    synthesizeLook: async () => {
      softCalls += 1;
      return {
        ok: true,
        provider: 'gemini-vton',
        geminiUsed: true,
        layout: 'single',
        viewAngleDeg: 0,
        equippedSlots: ['top', 'bottom', 'shoes', 'accessory'],
        hasEquippedBag: true,
        hasEquippedOuter: false,
        hasEquippedTopMid: false,
        studioBackdropHex: '#FFFFFF',
        compositeImageUrl: validPng,
        handedness: 'right',
      };
    },
  });

  const softOut = await runQcMiddleware(softMiddleware, {
    turnaroundSheet: false,
    viewAngleDeg: 0,
  });
  assert.equal(softOut.err, null);
  assert.equal(softCalls, 2, 'soft failure must not trigger extra un-QC rescue call');
  assert.equal(softOut.result.geminiUsed, true);
  assert.equal(softOut.result.compositeImageUrl, validPng);
  assert.equal(softOut.result.qcPassed, false);
  assert.equal(softOut.result.softQcFailure, true);
  assert.equal(softOut.result.fallbackReason, 'qc_soft_failure_fallback');
  assert.equal(softOut.result.notificationPopup?.code, 'QC_SOFT_FAILURE_FALLBACK');
  assert.equal(isNoPictureVtonResult(softOut.result), false);
});

test('FV1 #1, #2, #5: Studio2DFittingViewer keeps sample, scoped gen refs, and pinned fix guards wired', () => {
  const viewerSrc = fs.readFileSync(
    path.resolve('src/components/Studio2DFittingViewer.jsx'),
    'utf8'
  );

  // Finding 1: sample banner copy, end on outfit change / real run start, no storage/share as own result
  assert.match(viewerSrc, /data-vton-sample-banner="true"/);
  assert.match(viewerSrc, /샘플 모델 사진이에요\. 내 옷이 아니에요\./);
  assert.match(viewerSrc, /sampleModeComboRef\.current\s*=\s*null;/);
  assert.match(viewerSrc, /setDemoShowcaseOutfitId\(null\);/);
  assert.doesNotMatch(viewerSrc, /onAiLookGenerated\?\.\(\{\s*imageUrl:\s*targetUrl/);
  assert.match(viewerSrc, /data-vton-original-download="true"[\s\S]{0,120}disabled=\{isShowingSampleModel\}/);
  assert.match(viewerSrc, /!\s*aiState\.isSample\s*\|\|\s*demoShowcaseEnabled/);

  // Finding 2: refs scoped to scenarioVtonKey and cleared on abort/key change
  assert.match(viewerSrc, /const pendingCorrectionHintRef = useRef\(\s*\/\*\* @type \{\{ key: string, value: string \} \| null\} \*\/ \(null\)\s*\);/);
  assert.match(viewerSrc, /const userApprovedGenRef = useRef\(\/\*\* @type \{\{ key: string, value: boolean \} \| null\} \*\/ \(null\)\);/);
  assert.match(viewerSrc, /const forceBypassCacheRef = useRef\(\/\*\* @type \{\{ key: string, value: boolean \} \| null\} \*\/ \(null\)\);/);
  assert.match(viewerSrc, /userApprovedGenRef\.current\s*=\s*\{\s*key:\s*scenarioVtonKey,\s*value:\s*true\s*\};/);
  assert.match(viewerSrc, /forceBypassCacheRef\.current\s*=\s*\{\s*key:\s*scenarioVtonKey,\s*value:\s*true\s*\};/);
  assert.match(viewerSrc, /pendingCorrectionHintRef\.current\s*=\s*hint\s*\?\s*\{\s*key:\s*scenarioVtonKey,\s*value:\s*hint\s*\}\s*:\s*null;/);
  assert.match(viewerSrc, /correctionHint:\s*ownedHintRef\?\.value\s*\|\|\s*null/);
  assert.match(viewerSrc, /controller\.abort\(\);\s*clearIfOwned\(\);/);
  assert.match(viewerSrc, /prevScenarioVtonKeyRef\.current !== scenarioVtonKey[\s\S]{0,180}clearScopedGenFlags\(\);/);

  // Finding 5: fix buttons off with short reason while pinned history is open
  assert.match(viewerSrc, /지금 입은 옷에서만 고칠 수 있어요/);
  assert.match(viewerSrc, /data-vton-fix-disabled-reason="true"/);
  assert.match(viewerSrc, /data-vton-original-fix-disabled-reason="true"/);
  assert.match(viewerSrc, /disabled=\{aiLoading \|\| isRepairingAngle \|\| isShowingPinnedHistory\}/);
  assert.match(viewerSrc, /if \(isShowingPinnedHistoryRef\.current\) return;/);

  // Finding 7 default timeout check in source
  const routerSrc = fs.readFileSync(path.resolve('server/vtonRouter.js'), 'utf8');
  assert.match(routerSrc, /:\s*95_000;/);
});
