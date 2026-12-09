import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  NANO_BANANA_3_API_VERSION,
  NANO_BANANA_3_MODEL,
  buildNanoBanana3HttpOptions,
  isNanoBanana3Model,
} from '../../server/geminiClient.js';
import {
  inspectPngNativeTransparency,
  parsePngHeaderDimensions,
  parseWebpHeaderDimensions,
  transcodePngToAlphaWebp,
} from '../../server/pngAlphaUtils.js';
import {
  DEFAULT_GEMINI_STUDIO_CUTOUT_MODEL,
  generateStudioCutoutImage,
} from '../../server/garmentVisionService.js';
import {
  DEFAULT_GEMINI_VTON_MODEL,
  FALLBACK_GEMINI_VTON_MODEL,
  LEGACY_GEMINI_VTON_MODEL,
  buildCompositeLookParts,
  buildGeminiImageRequestConfigs,
  buildGeminiTryOnPrompt,
  normalizeVtonProfile,
  resolveEffectiveThinkingLevelForModel,
  resolveVtonNativeAlphaEnabled,
} from '../../server/vtonService.js';
import {
  encodeRgbaToPngDataUrl,
  validateSynthesizedVtonPayload,
} from '../../server/vtonQcMiddleware.js';
import { cutoutStudioBackdropToRgba } from '../../src/services/cutoutService.ts';
import {
  eraseSheetGridDividerLinesInBuffer,
  resolveTurnaroundRowSplitYInBuffer,
  resolveTurnaroundSheetGridDecisionInBuffer,
} from '../../src/services/vton2DService.ts';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function pngChunk(typeAscii: string, payload: Buffer): Buffer {
  const typeBuf = Buffer.from(typeAscii, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const body = Buffer.concat([typeBuf, payload]);
  let crc = 0xffffffff;
  for (let i = 0; i < body.length; i += 1) {
    crc = CRC_TABLE[(crc ^ body[i]) & 0xff] ^ (crc >>> 8);
  }
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function buildTestPngBuffer(
  width: number,
  height: number,
  colorType: 2 | 6,
  fillPixel: (x: number, y: number) => [number, number, number, number]
): Buffer {
  const bpp = colorType === 6 ? 4 : 3;
  const raw = Buffer.alloc((width * bpp + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * (width * bpp + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fillPixel(x, y);
      const px = rowOff + 1 + x * bpp;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      if (bpp === 4) raw[px + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

test('geminiClient Nano Banana 3 constants, matcher, and v1beta httpOptions', () => {
  assert.equal(NANO_BANANA_3_MODEL, 'gemini-nano-banana-3');
  assert.equal(NANO_BANANA_3_API_VERSION, 'v1beta');
  assert.equal(isNanoBanana3Model('gemini-nano-banana-3'), true);
  assert.equal(isNanoBanana3Model('gemini-nano-banana-3-preview'), true);
  assert.equal(isNanoBanana3Model('gemini-nano-banana-2.1'), false);
  assert.equal(isNanoBanana3Model('gemini-3.1-flash-lite-image'), false);

  const opts = buildNanoBanana3HttpOptions();
  assert.equal(opts.apiVersion, 'v1beta');
  assert.equal(opts.headers['User-Agent'], 'aistudio-build');
});

test('inspectPngNativeTransparency empirically distinguishes native RGBA cutouts from opaque/blank PNGs', () => {
  // 1. Opaque RGB PNG (colorType 2) -> false
  const opaqueRgb = buildTestPngBuffer(32, 32, 2, () => [255, 255, 255, 255]);
  const resRgb = inspectPngNativeTransparency(opaqueRgb);
  assert.equal(resRgb.isPng, true);
  assert.equal(resRgb.hasAlphaChannel, false);
  assert.equal(resRgb.isNativeAlphaCutout, false);

  // 2. RGBA PNG with opaque corners -> false
  const opaqueRgba = buildTestPngBuffer(32, 32, 6, () => [148, 163, 184, 255]);
  const resOpaqueRgba = inspectPngNativeTransparency(opaqueRgba);
  assert.equal(resOpaqueRgba.hasAlphaChannel, true);
  assert.equal(resOpaqueRgba.cornersTransparent, false);
  assert.equal(resOpaqueRgba.isNativeAlphaCutout, false);

  // 3. Completely blank transparent RGBA PNG -> false (no opaque foreground)
  const blankRgba = buildTestPngBuffer(32, 32, 6, () => [0, 0, 0, 0]);
  const resBlank = inspectPngNativeTransparency(blankRgba);
  assert.equal(resBlank.cornersTransparent, true);
  assert.equal(resBlank.hasOpaqueForeground, false);
  assert.equal(resBlank.isNativeAlphaCutout, false);

  // 4. Genuine native-alpha RGBA cutout (transparent corners + opaque center) -> true
  const cutoutRgba = buildTestPngBuffer(32, 32, 6, (x, y) =>
    x >= 8 && x < 24 && y >= 6 && y < 26 ? [24, 24, 28, 255] : [0, 0, 0, 0]
  );
  const resCutout = inspectPngNativeTransparency(cutoutRgba);
  assert.equal(resCutout.isPng, true);
  assert.equal(resCutout.width, 32);
  assert.equal(resCutout.height, 32);
  assert.equal(resCutout.colorType, 6);
  assert.equal(resCutout.cornersTransparent, true);
  assert.equal(resCutout.hasOpaqueForeground, true);
  assert.equal(resCutout.isNativeAlphaCutout, true);

  // 5. Non-PNG buffer -> safe false
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(0)]);
  assert.equal(inspectPngNativeTransparency(fakeJpeg).isNativeAlphaCutout, false);
});

test('vtonService resolves Nano Banana 3 thinkingLevel, 8K clamping, and nativeAlpha request configs', () => {
  assert.equal(DEFAULT_GEMINI_VTON_MODEL, 'gemini-nano-banana-3');
  assert.equal(LEGACY_GEMINI_VTON_MODEL, 'gemini-nano-banana-2.1');
  assert.equal(FALLBACK_GEMINI_VTON_MODEL, 'gemini-3.1-flash-lite-image');

  // ThinkingLevel compatibility per model generation
  assert.equal(resolveEffectiveThinkingLevelForModel('gemini-nano-banana-3', 'MINIMAL'), 'MINIMAL');
  assert.equal(resolveEffectiveThinkingLevelForModel('gemini-nano-banana-3', 'MEDIUM'), 'MEDIUM');
  assert.equal(resolveEffectiveThinkingLevelForModel('gemini-nano-banana-3', 'HIGH'), 'HIGH');
  assert.equal(resolveEffectiveThinkingLevelForModel('gemini-nano-banana-3', 'LOW'), 'MINIMAL');
  assert.equal(resolveEffectiveThinkingLevelForModel('gemini-nano-banana-2.1', 'MEDIUM'), null);
  assert.equal(resolveEffectiveThinkingLevelForModel('gemini-nano-banana-2.1', 'HIGH'), 'HIGH');

  type GeminiStrategyShape = {
    nativeAlpha?: boolean;
    imageConfig?: { aspectRatio?: string; imageSize?: string; background?: string };
    thinkingConfig?: { thinkingLevel?: string };
  };

  // NB3 4x2 sheet with 8K + nativeAlpha enabled
  const nb3SheetConfigs = buildGeminiImageRequestConfigs({
    model: 'gemini-nano-banana-3',
    isTurnaroundSheet: true,
    turnaroundLayout: 'turnaround_4x2',
    sheetImageSize: '8K',
    thinkingLevel: 'MEDIUM',
    nativeAlpha: true,
  }) as GeminiStrategyShape[];
  assert.equal(nb3SheetConfigs[0].nativeAlpha, true);
  assert.deepEqual(nb3SheetConfigs[0].imageConfig, {
    aspectRatio: '4:3',
    imageSize: '8K',
    background: 'TRANSPARENT',
  });
  assert.deepEqual(nb3SheetConfigs[0].thinkingConfig, { thinkingLevel: 'MEDIUM' });
  // Must also contain opaque fallback strategy without background: 'TRANSPARENT'
  const opaqueFallback = nb3SheetConfigs.find((cfg) => cfg.nativeAlpha === false);
  assert.ok(opaqueFallback, 'NB3 config chain should include opaque fallback strategy');
  assert.equal(opaqueFallback.imageConfig?.background, undefined);
  assert.equal(opaqueFallback.imageConfig?.imageSize, '8K');

  // NB3 single 3:4 portrait
  const nb3SingleConfigs = buildGeminiImageRequestConfigs({
    model: 'gemini-nano-banana-3',
    isTurnaroundSheet: false,
    thinkingLevel: 'MINIMAL',
    nativeAlpha: true,
  }) as GeminiStrategyShape[];
  assert.equal(nb3SingleConfigs[0].nativeAlpha, true);
  assert.deepEqual(nb3SingleConfigs[0].imageConfig, {
    aspectRatio: '3:4',
    imageSize: '1K',
    background: 'TRANSPARENT',
  });

  // Legacy NB 2.1 clamps 8K -> 4K and never sends background: 'TRANSPARENT'
  const legacyConfigs = buildGeminiImageRequestConfigs({
    model: 'gemini-nano-banana-2.1',
    isTurnaroundSheet: true,
    turnaroundLayout: 'turnaround_4x2',
    sheetImageSize: '8K',
    thinkingLevel: 'MEDIUM',
    nativeAlpha: true,
  }) as GeminiStrategyShape[];
  assert.equal(legacyConfigs[0].nativeAlpha, false);
  assert.equal(legacyConfigs[0].imageConfig?.imageSize, '4K');
  assert.equal(legacyConfigs[0].imageConfig?.background, undefined);
  assert.equal(legacyConfigs[0].thinkingConfig, undefined);

  // Flash-lite fallback omits imageSize & background
  const flashLiteConfigs = buildGeminiImageRequestConfigs({
    model: 'gemini-3.1-flash-lite-image',
    isTurnaroundSheet: false,
    nativeAlpha: true,
  }) as GeminiStrategyShape[];
  assert.equal(flashLiteConfigs[0].nativeAlpha, false);
  assert.deepEqual(flashLiteConfigs[0].imageConfig, { aspectRatio: '3:4' });

  // Env toggle for GEMINI_VTON_NATIVE_ALPHA
  const prevNativeAlpha = process.env.GEMINI_VTON_NATIVE_ALPHA;
  try {
    delete process.env.GEMINI_VTON_NATIVE_ALPHA;
    assert.equal(resolveVtonNativeAlphaEnabled(), true);
    process.env.GEMINI_VTON_NATIVE_ALPHA = 'false';
    assert.equal(resolveVtonNativeAlphaEnabled(), false);
    process.env.GEMINI_VTON_NATIVE_ALPHA = 'true';
    assert.equal(resolveVtonNativeAlphaEnabled(), true);
  } finally {
    if (prevNativeAlpha === undefined) delete process.env.GEMINI_VTON_NATIVE_ALPHA;
    else process.env.GEMINI_VTON_NATIVE_ALPHA = prevNativeAlpha;
  }

  // Native alpha prompt emits transparent backdrop instructions without studio #hex contradiction
  const alphaPrompt = buildGeminiTryOnPrompt(
    { turnaroundSheet: true, turnaroundLayout: 'turnaround_4x2', studioBackdropHex: '#94A3B8' },
    {},
    { nativeAlpha: true }
  );
  assert.match(alphaPrompt, /transparent alpha background/i);
  assert.doesNotMatch(alphaPrompt, /#94A3B8/i);
});

test('garmentVisionService generateStudioCutoutImage uses Nano Banana 3 native RGBA and falls back on HTTP 400', async () => {
  assert.equal(DEFAULT_GEMINI_STUDIO_CUTOUT_MODEL, 'gemini-nano-banana-3');

  const inputPng = buildTestPngBuffer(32, 32, 2, () => [220, 220, 220, 255]);
  const inputDataUrl = `data:image/png;base64,${inputPng.toString('base64')}`;
  const cutoutRgbaPng = buildTestPngBuffer(32, 32, 6, (x, y) =>
    x >= 8 && x < 24 && y >= 8 && y < 24 ? [30, 41, 59, 255] : [0, 0, 0, 0]
  );
  const opaqueWhitePng = buildTestPngBuffer(32, 32, 2, (x, y) =>
    x >= 8 && x < 24 && y >= 8 && y < 24 ? [30, 41, 59, 255] : [255, 255, 255, 255]
  );

  const prevModel = process.env.GEMINI_STUDIO_CUTOUT_MODEL;
  const prevBg = process.env.GEMINI_STUDIO_CUTOUT_BACKGROUND;
  delete process.env.GEMINI_STUDIO_CUTOUT_MODEL;
  delete process.env.GEMINI_STUDIO_CUTOUT_BACKGROUND;

  try {
    // 1. Happy path: Nano Banana 3 v1beta TRANSPARENT -> nativeAlpha: true
    const calls1: Array<Record<string, unknown>> = [];
    const mockClient1 = {
      models: {
        generateContent: async (req: Record<string, unknown>) => {
          calls1.push(req);
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'image/png',
                        data: cutoutRgbaPng.toString('base64'),
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
      },
    };
    const res1 = await generateStudioCutoutImage({
      imageData: inputDataUrl,
      category: 'top',
      colorName: 'navy',
      material: 'cotton',
      client: mockClient1,
    });
    assert.equal(res1.model, 'gemini-nano-banana-3');
    assert.equal(res1.nativeAlpha, true);
    assert.equal(calls1.length, 1);
    const cfg1 = calls1[0].config as {
      httpOptions?: { apiVersion?: string };
      imageConfig?: { aspectRatio?: string; imageSize?: string; background?: string };
      thinkingConfig?: { thinkingLevel?: string };
    };
    assert.equal(cfg1.httpOptions?.apiVersion, 'v1beta');
    assert.deepEqual(cfg1.imageConfig, {
      aspectRatio: '1:1',
      imageSize: '1K',
      background: 'TRANSPARENT',
    });
    assert.equal(cfg1.thinkingConfig?.thinkingLevel, 'MINIMAL');

    // 2. HTTP 400 on TRANSPARENT strategy retries opaque #FFFFFF config on NB3 seamlessly
    const calls2: Array<Record<string, unknown>> = [];
    const mockClient2 = {
      models: {
        generateContent: async (req: Record<string, unknown>) => {
          calls2.push(req);
          if (calls2.length === 1) {
            const err = new Error('background field unsupported') as Error & { status?: number };
            err.status = 400;
            throw err;
          }
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'image/png',
                        data: opaqueWhitePng.toString('base64'),
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
      },
    };
    const res2 = await generateStudioCutoutImage({
      imageData: inputDataUrl,
      category: 'outer',
      client: mockClient2,
    });
    assert.equal(res2.model, 'gemini-nano-banana-3');
    assert.equal(res2.nativeAlpha, false);
    assert.equal(calls2.length, 2);
    const cfg2Second = calls2[1].config as {
      imageConfig?: { background?: string };
    };
    assert.equal(cfg2Second.imageConfig?.background, undefined);

    // 3. Legacy env override skips v1beta & TRANSPARENT
    process.env.GEMINI_STUDIO_CUTOUT_MODEL = 'gemini-3.1-flash-lite-image';
    const calls3: Array<Record<string, unknown>> = [];
    const mockClient3 = {
      models: {
        generateContent: async (req: Record<string, unknown>) => {
          calls3.push(req);
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      inlineData: {
                        mimeType: 'image/png',
                        data: opaqueWhitePng.toString('base64'),
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
      },
    };
    const res3 = await generateStudioCutoutImage({
      imageData: inputDataUrl,
      category: 'shoes',
      client: mockClient3,
    });
    assert.equal(res3.model, 'gemini-3.1-flash-lite-image');
    assert.equal(res3.nativeAlpha, false);
    const cfg3 = calls3[0].config as {
      httpOptions?: { apiVersion?: string };
      imageConfig?: { background?: string };
    };
    assert.equal(cfg3.httpOptions, undefined);
    assert.equal(cfg3.imageConfig?.background, undefined);
  } finally {
    if (prevModel === undefined) delete process.env.GEMINI_STUDIO_CUTOUT_MODEL;
    else process.env.GEMINI_STUDIO_CUTOUT_MODEL = prevModel;
    if (prevBg === undefined) delete process.env.GEMINI_STUDIO_CUTOUT_BACKGROUND;
    else process.env.GEMINI_STUDIO_CUTOUT_BACKGROUND = prevBg;
  }
});

test('Alpha-aware 4x2 sheetGrid detects all-black garments on transparent RGBA without RGB collision', () => {
  const w = 480;
  const h = 360;
  const buf = new Uint8ClampedArray(w * h * 4); // All [0, 0, 0, 0] transparent

  // Draw 4x2 all-black [8, 8, 8, 255] human silhouettes with heads & torsos
  const colCenters = [60, 180, 300, 420];
  const rowRanges = [
    { headY0: 14, headY1: 38, bodyY0: 38, bodyY1: 162 },
    { headY0: 194, headY1: 218, bodyY0: 218, bodyY1: 342 },
  ];
  for (const row of rowRanges) {
    for (const cx of colCenters) {
      for (let y = row.headY0; y <= row.headY1; y += 1) {
        for (let x = cx - 12; x <= cx + 12; x += 1) {
          const i = (y * w + x) * 4;
          buf[i] = 8;
          buf[i + 1] = 8;
          buf[i + 2] = 8;
          buf[i + 3] = 255;
        }
      }
      for (let y = row.bodyY0; y <= row.bodyY1; y += 1) {
        for (let x = cx - 24; x <= cx + 24; x += 1) {
          const i = (y * w + x) * 4;
          buf[i] = 8;
          buf[i + 1] = 8;
          buf[i + 2] = 8;
          buf[i + 3] = 255;
        }
      }
    }
  }

  // Divider eraser must leave transparent RGBA sheet untouched
  const before = new Uint8ClampedArray(buf);
  eraseSheetGridDividerLinesInBuffer(buf, w, h, { layout: 'turnaround_4x2' });
  assert.deepEqual(buf, before);

  // Row split & 4x2 cluster detection must see all 4 top & 4 bottom black figures cleanly
  const splitY = resolveTurnaroundRowSplitYInBuffer(buf, w, h);
  assert.ok(splitY >= 163 && splitY <= 193, `Expected clean splitY near 180, got ${splitY}`);

  const decision = resolveTurnaroundSheetGridDecisionInBuffer(buf, w, h, {
    layout: 'turnaround_4x2',
  });
  assert.equal(decision.topClusters.length, 4);
  assert.equal(decision.botClusters.length, 4);
  assert.equal(decision.topHeadClusters.length, 4);
  assert.equal(decision.botHeadClusters.length, 4);
});

test('cutoutService and vtonQcMiddleware preserve nativeAlpha cobalt/slate garments verbatim', () => {
  const w = 180;
  const h = 240;
  const rgba = new Uint8ClampedArray(w * h * 4); // transparent [0, 0, 0, 0]

  // Render a centered full-body figure wearing slate-blue (#94A3B8) coat + cobalt trousers
  for (let y = 20; y < 220; y += 1) {
    const halfW = y < 48 ? 14 : y < 130 ? 32 : 24;
    for (let x = 90 - halfW; x <= 90 + halfW; x += 1) {
      const idx = (y * w + x) * 4;
      if (y < 48) {
        rgba[idx] = 224;
        rgba[idx + 1] = 182;
        rgba[idx + 2] = 152;
      } else if (y < 130) {
        // Exact legacy studio backdrop hex #94A3B8 — must NOT be eroded when nativeAlpha: true!
        rgba[idx] = 148;
        rgba[idx + 1] = 163;
        rgba[idx + 2] = 184;
      } else {
        rgba[idx] = 37;
        rgba[idx + 1] = 99;
        rgba[idx + 2] = 235;
      }
      rgba[idx + 3] = 255;
    }
  }

  const copy = new Uint8ClampedArray(rgba);
  cutoutStudioBackdropToRgba(copy, w, h, { nativeAlpha: true });
  // Center coat pixel must stay 100% opaque #94A3B8
  const coatIdx = (90 * w + 90) * 4;
  assert.equal(copy[coatIdx], 148);
  assert.equal(copy[coatIdx + 1], 163);
  assert.equal(copy[coatIdx + 2], 184);
  assert.equal(copy[coatIdx + 3], 255);

  const dataUrl = encodeRgbaToPngDataUrl(w, h, rgba);
  const qc = validateSynthesizedVtonPayload({
    geminiUsed: true,
    provider: 'gemini-vton',
    layout: 'single',
    nativeAlpha: true,
    studioBackdropHex: null,
    compositeImageUrl: dataUrl,
  });
  assert.equal(qc.ok, true, `Expected nativeAlpha QC pass, got reasons: ${qc.reasons.join(', ')}`);
  assert.equal(qc.frontValid, true);
  assert.ok(qc.frontCutoutDataUrl && qc.frontCutoutDataUrl.startsWith('data:image/png;base64,'));
});

test('vtonRouter unifies standard 0° requests onto 8-angle 4x2 sheet while preserving targeted non-0° angle repair', async () => {
  const { default: express } = await import('express');
  const { createVtonRouter } = await import('../../server/vtonRouter.js');
  const observed: Array<{ turnaroundSheet: boolean; turnaroundLayout: unknown; viewAngleDeg: unknown }> = [];

  const app = express();
  app.use(
    '/api/vton',
    createVtonRouter({
      synthesizeVtonLookImpl: async (params: Record<string, unknown>) => {
        observed.push({
          turnaroundSheet: Boolean(params.turnaroundSheet),
          turnaroundLayout: params.turnaroundLayout ?? null,
          viewAngleDeg: params.viewAngleDeg ?? 0,
        });
        return {
          ok: true,
          geminiUsed: false,
          provider: 'flatlay-fallback',
          compositeImageUrl: null,
        };
      },
    })
  );

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Legacy 0° single-front request is automatically upgraded to 8-angle 4x2 sheet
    const r1 = await fetch(`${baseUrl}/api/vton/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-Mode': 'sample' },
      body: JSON.stringify({
        viewAngleDeg: 0,
        turnaroundSheet: false,
        slots: { top: { name: 'White Tee', category: 'top' } },
      }),
    });
    assert.equal(r1.status, 200);
    assert.deepEqual(observed[0], {
      turnaroundSheet: true,
      turnaroundLayout: 'turnaround_4x2',
      viewAngleDeg: 0,
    });

    // 2. Targeted non-0° precision angle repair stays single-angle (turnaroundSheet: false)
    const r2 = await fetch(`${baseUrl}/api/vton/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-Mode': 'sample' },
      body: JSON.stringify({
        viewAngleDeg: 180,
        turnaroundSheet: false,
        masterAnchorDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        slots: { top: { name: 'White Tee', category: 'top' } },
      }),
    });
    assert.equal(r2.status, 200);
    assert.deepEqual(observed[1], {
      turnaroundSheet: false,
      turnaroundLayout: null,
      viewAngleDeg: 180,
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('2K lossless acceleration: alpha-preserving WebP transcode, header parsers, per-part MEDIA_RESOLUTION_LOW blueprint, and WebP QC fast-path', async () => {
  // 1. Build a rich noisy 512x512 RGBA PNG (>64KB) with transparent corners + opaque textured center
  const largePng = buildTestPngBuffer(512, 512, 6, (x, y) => {
    if (x < 96 || x >= 416 || y < 64 || y >= 448) return [0, 0, 0, 0];
    const r = (x * 7 + y * 13) & 0xff;
    const g = (x * 11 + y * 5) & 0xff;
    const b = (x * 3 + y * 17) & 0xff;
    return [r, g, b, 255];
  });
  assert.ok(largePng.length > 64 * 1024, `Expected noisy 512x512 PNG > 64KB, got ${largePng.length}`);
  assert.deepEqual(parsePngHeaderDimensions(largePng), { width: 512, height: 512 });

  const prevFlag = process.env.GEMINI_VTON_WEBP_TRANSCODE;
  delete process.env.GEMINI_VTON_WEBP_TRANSCODE;
  try {
    const webpRes = await transcodePngToAlphaWebp(largePng);
    assert.equal(webpRes.transcoded, true);
    assert.equal(webpRes.mimeType, 'image/webp');
    assert.ok(webpRes.buffer.length < largePng.length);
    const webpDims = parseWebpHeaderDimensions(webpRes.buffer);
    assert.ok(webpDims);
    assert.equal(webpDims.width, 512);
    assert.equal(webpDims.height, 512);
    assert.equal(webpDims.hasAlpha, true);

    // WebP validates cleanly via validateSynthesizedVtonPayload in <5ms
    const webpDataUrl = `data:image/webp;base64,${webpRes.buffer.toString('base64')}`;
    const qcWebp = validateSynthesizedVtonPayload({
      geminiUsed: true,
      provider: 'gemini-vton',
      layout: 'turnaround_4x2',
      nativeAlpha: true,
      studioBackdropHex: null,
      compositeImageUrl: webpDataUrl,
    });
    assert.equal(qcWebp.ok, true);
    assert.equal(qcWebp.frontValid, true);
    assert.equal(qcWebp.nonPngVerified, true);

    // Opt-out via GEMINI_VTON_WEBP_TRANSCODE=false keeps original PNG verbatim
    process.env.GEMINI_VTON_WEBP_TRANSCODE = 'false';
    const disabledRes = await transcodePngToAlphaWebp(largePng);
    assert.equal(disabledRes.transcoded, false);
    assert.equal(disabledRes.mimeType, 'image/png');
    assert.equal(disabledRes.buffer, largePng);
  } finally {
    if (prevFlag === undefined) delete process.env.GEMINI_VTON_WEBP_TRANSCODE;
    else process.env.GEMINI_VTON_WEBP_TRANSCODE = prevFlag;
  }

  // 2. Per-part MEDIA_RESOLUTION_LOW attaches ONLY to pose blueprint for Nano Banana 3 (never garment refs)
  const tinyPngB64 = buildTestPngBuffer(32, 32, 2, () => [200, 200, 200, 255]).toString('base64');
  const testProfile = normalizeVtonProfile({
    gender: 'male',
    turnaroundSheet: true,
    turnaroundLayout: 'turnaround_4x2',
    dominantHand: 'right',
    heightCm: 178,
    weightKg: 72,
    skinToneMst: 3,
    styleMode: 'photorealistic',
  });
  const testSlots = {
    top: {
      category: 'top',
      name: 'White Heavyweight Cotton T-Shirt',
      colorName: 'white',
      colorHex: '#F8FAFC',
      fabric: 'cotton',
      packshot: {
        mimeType: 'image/png',
        base64Data: tinyPngB64,
      },
    },
  };

  type PartShape = {
    text?: string;
    inlineData?: { mimeType?: string; data?: string };
    mediaResolution?: { level?: string };
  };
  const nb3Parts = buildCompositeLookParts(testProfile, testSlots, {
    nativeAlpha: true,
    lowResBlueprint: true,
  }) as PartShape[];
  const nb3InlineParts = nb3Parts.filter((p) => Boolean(p.inlineData));
  assert.ok(nb3InlineParts.length >= 2, 'Expected pose blueprint + garment reference inline parts');
  const lowResParts = nb3InlineParts.filter(
    (p) => p.mediaResolution?.level === 'MEDIA_RESOLUTION_LOW'
  );
  const fullResParts = nb3InlineParts.filter((p) => !p.mediaResolution);
  assert.equal(lowResParts.length, 1, 'Only the pose blueprint part should use MEDIA_RESOLUTION_LOW');
  assert.ok(fullResParts.length >= 1, 'Garment reference parts must remain full resolution');

  // Legacy fallback models omit mediaResolution completely
  const legacyParts = buildCompositeLookParts(testProfile, testSlots, {
    nativeAlpha: false,
    lowResBlueprint: false,
  }) as PartShape[];
  assert.equal(
    legacyParts.some((p) => Boolean(p.mediaResolution)),
    false
  );
});


