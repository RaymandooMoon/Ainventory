import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateVtonSafetyPolicy, isSafeExternalMeanflowUrl, resolveMeanflowPreviewConfig, shouldRouteToMeanflowCanary, synthesizeFastPreviewWithFallback } from '../../server/meanflowPreviewAdapter.js';
import { inspectPngNativeTransparency, transcodePngToAlphaWebp } from '../../server/pngAlphaUtils.js';
import { sanitizePreviewPayload } from '../../server/vtonPreviewRoutes.js';
import { encodeRgbaToPngDataUrl, validateSynthesizedVtonPayload } from '../../server/vtonQcMiddleware.js';
import { buildGeminiImageRequestConfigs } from '../../server/vtonService.js';
import { VTON_TELEMETRY_FEATURES } from '../../server/vtonTelemetryService.js';
import { cutoutStudioBackdropToRgba } from '../../src/services/cutoutService.ts';
import { eraseSheetGridDividerLinesInBuffer, resolveTurnaroundRowSplitYInBuffer, resolveTurnaroundSheetGridDecisionInBuffer } from '../../src/services/vton2DService.ts';
import { buildTestPng, makeRgba, paintRect } from '../helpers/vtonTestFixtures.ts';

describe('MeanFlow & Nano Banana 3', () => {
  it('blocks SSRF/private/metadata/HTTP/trailing-dot/CGNAT/NAT64/6to4 URLs and accepts valid public HTTPS domains', () => {
    const valid = ['https://gpu.ainvtry.example/predict', 'https://fdroid.org/predict', 'https://fcm.googleapis.com/predict'];
    const blocked = [
      'http://gpu.ainvtry.example/predict', 'https://localhost./predict', 'https://foo.localhost/predict',
      'https://169.254.169.254/latest/meta-data', 'https://metadata.google.internal/computeMetadata', 'https://metadata.google.internal./computeMetadata',
      'https://100.100.100.200/predict', 'https://198.18.0.1/predict', 'https://127.0.0.1/predict', 'https://10.0.0.15/predict',
      'https://[fe90::1]/predict', 'https://[64:ff9b::a9fe:a9fe]/predict', 'https://[2002:7f00:1::]/predict', 'https://user:pass@gpu.ainvtry.example/predict',
    ];
    for (const url of valid) assert.equal(isSafeExternalMeanflowUrl(url), true, url);
    for (const url of blocked) assert.equal(isSafeExternalMeanflowUrl(url), false, url);
  });

  it('deterministically buckets canary traffic, avoids modesty false positives, and enforces VESFlow lock on real underwear/swimwear', () => {
    assert.equal(shouldRouteToMeanflowCanary('user:42', 0), false);
    assert.equal(shouldRouteToMeanflowCanary('user:42', 100), true);
    assert.equal(shouldRouteToMeanflowCanary('user:42', 35), shouldRouteToMeanflowCanary('user:42', 35));
    assert.equal(VTON_TELEMETRY_FEATURES.finalize, 'vton_finalize_telemetry');
    const benign = evaluateVtonSafetyPolicy({ outer: { name: '브라운 울 코트' }, top: { name: '브라이트 블루 셔츠' }, bottom: { name: 'Zebra Print Skirt' } });
    assert.equal(benign.safetyMode, 'standard');
    assert.equal(benign.vesflowGuidance.enabled, false);
    const multi = evaluateVtonSafetyPolicy({ underwear: { name: 'Cotton Boxer Brief' }, top: { name: '스포츠 브라탑' }, onepiece: { name: '비키니 수영복' } });
    assert.equal(multi.safetyMode, 'editorial_modesty_lock');
    assert.equal(multi.vesflowGuidance.enabled, true);
    assert.deepEqual(multi.flaggedSlots, ['underwear', 'top', 'onepiece']);
    const modest = ['레이스 브라', '와이어리스 브라', '누드브라', '브라렛', 'Lace Bralette', 'Cotton Boxers', 'Panties', 'Sports Bras', 'swim trunks', 'bikini_top', 'Silk Bra'];
    for (const name of modest) assert.equal(evaluateVtonSafetyPolicy({ top: { name } }).safetyMode, 'editorial_modesty_lock', name);
  });

  it('strips portrait/PII fields via sanitizePreviewPayload, preserves signed image_url without truncation', () => {
    const signedUrl = `https://cdn.ainvtry.example/garments/knit.webp?sig=${'a'.repeat(320)}`;
    const clean = sanitizePreviewPayload({
      slots: {
        top: { id: 7, name: 'Ivory Knit', image_url: signedUrl, extraSecret: 'drop-me' },
        bottom: { id: 8, name: 'Bad URL', image_url: 'javascript:alert(1)' },
      },
      profile: { heightCm: 175, weightKg: 66, portraitDataUrl: 'data:image/jpeg;base64,FACE', personReferenceUrl: 'https://private.example/face.jpg' },
      styleMode: 'injected_mode',
      nfe: null,
    });
    const slots = clean.slots as Record<string, Record<string, unknown>>;
    assert.equal(clean.styleMode, 'photorealistic');
    assert.equal(clean.profile.heightCm, 175);
    assert.equal('portraitDataUrl' in clean.profile, false);
    assert.equal('personReferenceUrl' in clean.profile, false);
    assert.equal('extraSecret' in slots.top, false);
    assert.equal(slots.top.image_url, signedUrl);
    assert.equal(slots.bottom.image_url, undefined);
    const cfg = resolveMeanflowPreviewConfig({ MEANFLOW_PREVIEW_NFE: '', MEANFLOW_PREVIEW_TIMEOUT_MS: '' });
    assert.deepEqual({ nfe: cfg.nfe, timeoutMs: cfg.timeoutMs }, { nfe: 4, timeoutMs: 1500 });
  });

  it('executes MeanFlow -> Gemini Fast Preview -> Flat-Lay zero-downtime fallback chain with redirect:error', async () => {
    const cfg = resolveMeanflowPreviewConfig({
      MEANFLOW_PREVIEW_ENABLED: '1',
      MEANFLOW_PREVIEW_URL: 'https://gpu.ainvtry.example/predict',
      MEANFLOW_PREVIEW_CANARY_PCT: '100',
      MEANFLOW_PREVIEW_TIMEOUT_MS: '300',
      MEANFLOW_PREVIEW_NFE: '4',
    });
    let capturedRedirect: string | undefined;
    const mfOk = await synthesizeFastPreviewWithFallback({ slots: { top: { name: 'Coat' } }, userKey: 'user:1', nfe: null }, {
      config: cfg,
      fetchImpl: async (_url: string, init?: RequestInit) => {
        capturedRedirect = init?.redirect;
        return new Response(JSON.stringify({ imageUrl: 'data:image/webp;base64,OK', nfe: 4, model: 'mf-4' }), { status: 200 });
      },
    });
    assert.deepEqual({ redirect: capturedRedirect, ok: mfOk.ok, provider: mfOk.provider, tier: mfOk.tier, nfe: mfOk.nfe }, { redirect: 'error', ok: true, provider: 'meanflow-preview', tier: 'fast-preview', nfe: 4 });
    const gemFb = await synthesizeFastPreviewWithFallback({ slots: { top: { name: 'Coat' } }, userKey: 'user:1' }, {
      config: cfg,
      fetchImpl: async () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      },
      geminiFastPreviewImpl: async () => ({ ok: true, imageUrl: 'data:image/png;base64,GEM', model: 'gemini-3.1-flash-lite-image' }),
    });
    assert.deepEqual({ ok: gemFb.ok, provider: gemFb.provider, reason: gemFb.fallbackReason }, { ok: true, provider: 'gemini-fast-preview', reason: 'meanflow_coldstart_timeout' });
    const flatFb = await synthesizeFastPreviewWithFallback({ slots: { underwear: { name: 'Innerwear' } }, userKey: 'user:1' }, {
      config: resolveMeanflowPreviewConfig({}),
    });
    assert.deepEqual({ ok: flatFb.ok, provider: flatFb.provider, fb: flatFb.fallbackToFlatLay, safety: flatFb.safetyMode }, { ok: false, provider: 'flatlay-lookbook', fb: true, safety: 'editorial_modesty_lock' });
  });

  it('distinguishes native RGBA PNG cutouts and clamps 8K to 4K on legacy models', () => {
    const pngs: Array<[Buffer, boolean]> = [
      [buildTestPng(32, 32, 2, () => [255, 255, 255, 255]), false],
      [buildTestPng(32, 32, 6, () => [148, 163, 184, 255]), false],
      [buildTestPng(32, 32, 6, () => [0, 0, 0, 0]), false],
      [buildTestPng(32, 32, 6, (x, y) => (x >= 8 && x < 24 && y >= 6 && y < 26 ? [24, 24, 28, 255] : [0, 0, 0, 0])), true],
      [Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array<number>(40).fill(0)]), false],
    ];
    for (const [buf, exp] of pngs) assert.equal(inspectPngNativeTransparency(buf).isNativeAlphaCutout, exp);
    const nb3 = buildGeminiImageRequestConfigs({ model: 'gemini-nano-banana-3', isTurnaroundSheet: true, turnaroundLayout: 'turnaround_4x2', sheetImageSize: '8K', thinkingLevel: 'MEDIUM', nativeAlpha: true })[0];
    const leg = buildGeminiImageRequestConfigs({ model: 'gemini-nano-banana-2.1', isTurnaroundSheet: true, turnaroundLayout: 'turnaround_4x2', sheetImageSize: '8K', thinkingLevel: 'MEDIUM', nativeAlpha: true })[0];
    assert.deepEqual(nb3.imageConfig, { aspectRatio: '4:3', imageSize: '8K', background: 'TRANSPARENT' });
    assert.deepEqual({ size: leg.imageConfig?.imageSize, bg: 'background' in (leg.imageConfig ?? {}), alpha: leg.nativeAlpha }, { size: '4K', bg: false, alpha: false });
  });

  it('Alpha-aware 4x2 sheetGrid detects all-black garments on transparent RGBA without RGB collision', () => {
    const buf = makeRgba(480, 360, [0, 0, 0, 0]);
    for (const [h0, h1, b1] of [[14, 38, 162], [194, 218, 342]] as const) {
      for (const cx of [60, 180, 300, 420]) {
        paintRect(buf, 480, cx - 12, cx + 12, h0, h1, [8, 8, 8, 255]);
        paintRect(buf, 480, cx - 24, cx + 24, h1, b1, [8, 8, 8, 255]);
      }
    }
    const before = new Uint8ClampedArray(buf);
    eraseSheetGridDividerLinesInBuffer(buf, 480, 360, { layout: 'turnaround_4x2' });
    assert.deepEqual(buf, before);
    const splitY = resolveTurnaroundRowSplitYInBuffer(buf, 480, 360);
    assert.ok(splitY >= 163 && splitY <= 193, `splitY=${splitY}`);
    const d = resolveTurnaroundSheetGridDecisionInBuffer(buf, 480, 360, { layout: 'turnaround_4x2' });
    assert.deepEqual([d.topClusters.length, d.botClusters.length, d.topHeadClusters.length, d.botHeadClusters.length], [4, 4, 4, 4]);

    const opaque = makeRgba(600, 448, [142, 111, 158, 255]);
    for (const [y0, y1] of [[14, 212], [236, 434]] as const) {
      for (const cx of [75, 225, 375, 525]) {
        paintRect(opaque, 600, cx - 32, cx + 32, y0, y1, [24, 24, 26, 255]);
      }
    }
    for (const opts of [{ layout: 'turnaround_4x2' }, undefined]) {
      const testBuf = new Uint8ClampedArray(opaque);
      eraseSheetGridDividerLinesInBuffer(testBuf, 600, 448, opts);
      assert.deepEqual(testBuf, opaque);
    }
  });

  it('cutoutService and vtonQcMiddleware preserve nativeAlpha cobalt/slate garments verbatim', () => {
    const rgba = makeRgba(180, 240, [0, 0, 0, 0]);
    paintRect(rgba, 180, 76, 104, 20, 47, [224, 182, 152, 255]);
    paintRect(rgba, 180, 58, 122, 48, 129, [148, 163, 184, 255]);
    paintRect(rgba, 180, 66, 114, 130, 219, [37, 99, 235, 255]);
    const copy = new Uint8ClampedArray(rgba);
    cutoutStudioBackdropToRgba(copy, 180, 240, { nativeAlpha: true });
    assert.deepEqual(Array.from(copy.subarray((90 * 180 + 90) * 4, (90 * 180 + 90) * 4 + 4)), [148, 163, 184, 255]);
    const qc = validateSynthesizedVtonPayload({
      geminiUsed: true,
      provider: 'gemini-vton',
      layout: 'single',
      nativeAlpha: true,
      studioBackdropHex: null,
      compositeImageUrl: encodeRgbaToPngDataUrl(180, 240, rgba),
    });
    assert.deepEqual({ ok: qc.ok, frontValid: qc.frontValid }, { ok: true, frontValid: true });
    assert.match(String(qc.frontCutoutDataUrl), /^data:image\/png;base64,/);
  });

  it('transcodePngToAlphaWebp returns non-Buffer input unchanged without throwing', async () => {
    const res = await transcodePngToAlphaWebp(null as unknown as Buffer);
    assert.deepEqual(res, { buffer: null, mimeType: 'image/png', transcoded: false });
  });
});
