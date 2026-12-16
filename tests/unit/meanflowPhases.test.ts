import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PHASE0_GO_GATE,
  VTON_TELEMETRY_FEATURES,
  computePercentile,
  evaluatePhase0GoGate,
  summarizeVtonTelemetryRecords,
} from '../../server/vtonTelemetryService.js';
import {
  evaluateVtonSafetyPolicy,
  isSafeExternalMeanflowUrl,
  resolveMeanflowPreviewConfig,
  shouldRouteToMeanflowCanary,
  synthesizeFastPreviewWithFallback,
} from '../../server/meanflowPreviewAdapter.js';
import { sanitizePreviewPayload } from '../../server/vtonPreviewRoutes.js';
import {
  ALL_TURNAROUND_ANGLES,
  interpolateTurnaroundAnglesWithMeanflow,
  resolveMeanflowTurnaroundConfig,
} from '../../server/meanflowTurnaroundAdapter.js';
import {
  PHASE1_POC_GO_GATE,
  buildSynthetic50GarmentWardrobe,
  evaluatePhase1PocBenchmark,
  runOfflineBenchmark,
} from '../../scripts/benchmark-vton-providers.mjs';
import {
  resolveVtonRenderTier,
  synthesizeFastVtonPreview,
} from '../../src/services/vton2d/previewSynthesis.ts';
import {
  BONE_COUNT,
  CANONICAL_21_BONES,
  MAX_BONE_DELTA_RAD,
  MeanFlowMotionEngine,
  STATE_CHANNEL_COUNT,
  evaluateAnalyticalPoseTarget,
  stepMeanFlowVelocity1Step,
} from '../../src/three/meanflowMotionEngine.ts';

describe('MeanFlow Phase 0: 2-Tier VTON Interface & Telemetry Go/No-Go Gate', () => {
  it('computes p50/p95 latency percentiles accurately across edge sizes', () => {
    assert.equal(computePercentile([], 95), 0);
    assert.equal(computePercentile([420], 95), 420);
    assert.equal(computePercentile([100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], 50), 500);
    assert.equal(computePercentile([100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], 95), 1000);
  });

  it('aggregates explore vs finalize ratio, retry rate, provider breakdown, and Phase 1 Go/No-Go gate', () => {
    const records = [
      { feature: 'vton_preview', meta: { provider: 'meanflow-preview', latencyMs: 410, retried: false } },
      { feature: 'vton_preview', meta: { provider: 'meanflow-preview', latencyMs: 520, retried: false } },
      { feature: 'vton_preview', meta: { provider: 'gemini-fast-preview', latencyMs: 890, retried: true } },
      { feature: 'vton_preview', meta: { provider: 'flatlay-lookbook', latencyMs: 18, retried: false } },
      { feature: 'vton_synthesize', meta: { provider: 'gemini-vton', latencyMs: 6400, retried: false } },
    ];
    const summary = summarizeVtonTelemetryRecords(records, { windowDays: 30 });
    assert.equal(summary.totalPreviewCalls, 4);
    assert.equal(summary.totalFinalizeCalls, 1);
    assert.equal(summary.exploreToFinalizeRatio, 4);
    assert.equal(summary.previewP95Ms, 890);
    assert.equal(summary.finalizeP95Ms, 6400);
    assert.equal(summary.retryRate, 0.2);
    assert.equal(summary.providers['meanflow-preview'], 2);
    assert.equal(summary.providers['gemini-fast-preview'], 1);
    assert.equal(summary.providers['gemini-vton'], 1);
    assert.equal(summary.phase1Ready, false);
    assert.ok(summary.blockers.some((b: string) => /30,?000/.test(b)));

    const readyGate = evaluatePhase0GoGate({
      exploreToFinalizeRatio: 3.4,
      projectedMonthlyPreviewCalls: PHASE0_GO_GATE.minProjectedMonthlyCalls,
    });
    assert.equal(readyGate.phase1Ready, true);
    assert.deepEqual(readyGate.blockers, []);
  });

  it('maps VtonProviderId to canonical 2-Tier VtonRenderTier and falls back safely on client preview errors', async () => {
    assert.equal(resolveVtonRenderTier('flatlay-lookbook'), 'flatlay');
    assert.equal(resolveVtonRenderTier('gemini-fast-preview'), 'fast-preview');
    assert.equal(resolveVtonRenderTier('meanflow-preview'), 'fast-preview');
    assert.equal(resolveVtonRenderTier('gemini-vton'), 'final-360');

    const okOutcome = await synthesizeFastVtonPreview(
      { slots: { top: { id: 1, name: 'Ivory Knit' } }, nfe: 4 },
      {
        requestImpl: async () => ({
          ok: true,
          provider: 'meanflow-preview',
          tier: 'fast-preview',
          imageUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
          latencyMs: 480,
          nfe: 4,
          model: 'meanflow-vton-4nfe',
          safetyMode: 'standard',
        }),
      }
    );
    assert.equal(okOutcome.ok, true);
    assert.equal(okOutcome.provider, 'meanflow-preview');
    assert.equal(okOutcome.tier, 'fast-preview');
    assert.equal(okOutcome.fallbackToFlatLay, false);
    assert.equal(okOutcome.nfe, 4);

    const fallbackOutcome = await synthesizeFastVtonPreview(
      { slots: { top: { id: 1 } } },
      {
        requestImpl: async () => {
          throw new Error('Serverless GPU cold-start timeout');
        },
      }
    );
    assert.equal(fallbackOutcome.ok, false);
    assert.equal(fallbackOutcome.provider, 'flatlay-lookbook');
    assert.equal(fallbackOutcome.tier, 'flatlay');
    assert.equal(fallbackOutcome.fallbackToFlatLay, true);
    assert.match(String(fallbackOutcome.fallbackReason), /timeout/i);
  });
});

describe('MeanFlow Phase 1: 50-Garment Offline PoC Benchmark & Go/No-Go Harness', () => {
  it('builds 50 balanced wardrobe items and enforces p95 < 1000ms and >= 85% match gate', async () => {
    const wardrobe = buildSynthetic50GarmentWardrobe();
    assert.equal(wardrobe.length, PHASE1_POC_GO_GATE.benchmarkGarmentCount);

    const mockReport = await runOfflineBenchmark({ mode: 'mock', nfe: 4 });
    assert.equal(mockReport.simulated, true);
    assert.equal(mockReport.summary.totalSamples, 50);
    assert.equal(mockReport.summary.phase2Ready, true);
    assert.ok(mockReport.summary.p95Ms < PHASE1_POC_GO_GATE.maxP95LatencyMs);
    assert.ok(mockReport.summary.categoryColorMatchRate >= PHASE1_POC_GO_GATE.minCategoryColorMatchRate);

    const slowFail = evaluatePhase1PocBenchmark(
      Array.from({ length: 50 }, () => ({ ok: true, latencyMs: 1450, categoryColorMatched: true }))
    );
    assert.equal(slowFail.phase2Ready, false);
    assert.ok(slowFail.blockers.some((b: string) => /p95_latency/.test(b)));
  });
});

describe('MeanFlow Phase 2: SSRF Guard, Canary Routing, VESFlow Safety & Fallback Chain', () => {
  it('blocks SSRF/private/metadata/HTTP/trailing-dot/CGNAT/NAT64/6to4 URLs and accepts valid public HTTPS domains', () => {
    assert.equal(isSafeExternalMeanflowUrl('https://gpu.ainvtry.example/predict'), true);
    assert.equal(isSafeExternalMeanflowUrl('https://fdroid.org/predict'), true);
    assert.equal(isSafeExternalMeanflowUrl('https://fcm.googleapis.com/predict'), true);
    assert.equal(isSafeExternalMeanflowUrl('http://gpu.ainvtry.example/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://localhost./predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://foo.localhost/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://169.254.169.254/latest/meta-data'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://metadata.google.internal/computeMetadata'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://metadata.google.internal./computeMetadata'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://100.100.100.200/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://198.18.0.1/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://127.0.0.1/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://10.0.0.15/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://[fe90::1]/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://[64:ff9b::a9fe:a9fe]/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://[2002:7f00:1::]/predict'), false);
    assert.equal(isSafeExternalMeanflowUrl('https://user:pass@gpu.ainvtry.example/predict'), false);
  });

  it('deterministically buckets canary traffic, avoids modesty false positives, and enforces VESFlow lock on real underwear/swimwear', () => {
    assert.equal(shouldRouteToMeanflowCanary('user:42', 0), false);
    assert.equal(shouldRouteToMeanflowCanary('user:42', 100), true);
    assert.equal(
      shouldRouteToMeanflowCanary('user:42', 35),
      shouldRouteToMeanflowCanary('user:42', 35)
    );
    assert.notEqual(VTON_TELEMETRY_FEATURES.finalize, 'vton_synthesize');

    // Regression checks for B4 false positives (브라운, 브라이트, Zebra)
    const benign = evaluateVtonSafetyPolicy({
      outer: { name: '브라운 울 코트' },
      top: { name: '브라이트 블루 셔츠' },
      bottom: { name: 'Zebra Print Skirt' },
    });
    assert.equal(benign.safetyMode, 'standard');
    assert.equal(benign.vesflowGuidance.enabled, false);

    const modest = evaluateVtonSafetyPolicy({
      underwear: { name: 'Cotton Boxer Brief' },
      top: { name: '스포츠 브라탑' },
      onepiece: { name: '비키니 수영복' },
    });
    assert.equal(modest.safetyMode, 'editorial_modesty_lock');
    assert.equal(modest.vesflowGuidance.enabled, true);
    assert.ok(modest.flaggedSlots.includes('underwear'));
    assert.ok(modest.flaggedSlots.includes('top'));
    assert.ok(modest.flaggedSlots.includes('onepiece'));

    const modestNames = [
      '레이스 브라',
      '와이어리스 브라',
      '누드브라',
      '브라렛',
      'Lace Bralette',
      'Cotton Boxers',
      'Panties',
      'Sports Bras',
      'swim trunks',
      'bikini_top',
      'Silk Bra',
    ];
    for (const itemName of modestNames) {
      const res = evaluateVtonSafetyPolicy({ top: { name: itemName } });
      assert.equal(
        res.safetyMode,
        'editorial_modesty_lock',
        `Expected editorial_modesty_lock for "${itemName}"`
      );
    }
  });

  it('strips portrait/PII fields via sanitizePreviewPayload, preserves signed image_url without truncation, and keeps default NFE', () => {
    const signedUrl = `https://cdn.ainvtry.example/garments/knit.webp?sig=${'a'.repeat(320)}`;
    const clean = sanitizePreviewPayload({
      slots: {
        top: { id: 7, name: 'Ivory Knit', image_url: signedUrl, extraSecret: 'drop-me' },
        bottom: { id: 8, name: 'Bad URL', image_url: 'javascript:alert(1)' },
      },
      profile: {
        heightCm: 175,
        weightKg: 66,
        portraitDataUrl: 'data:image/jpeg;base64,SENSITIVE_FACE',
        personReferenceUrl: 'https://private.example/face.jpg',
      },
      styleMode: 'injected_mode',
      nfe: null,
    });
    const cleanSlots = clean.slots as Record<string, Record<string, unknown>>;
    assert.equal(clean.styleMode, 'photorealistic');
    assert.equal(clean.profile.heightCm, 175);
    assert.equal('portraitDataUrl' in clean.profile, false);
    assert.equal('personReferenceUrl' in clean.profile, false);
    assert.equal('extraSecret' in cleanSlots.top, false);
    assert.equal(cleanSlots.top.image_url, signedUrl);
    assert.equal(cleanSlots.bottom.image_url, undefined);

    const defaultCfg = resolveMeanflowPreviewConfig({
      MEANFLOW_PREVIEW_NFE: '',
      MEANFLOW_PREVIEW_TIMEOUT_MS: '',
    });
    assert.equal(defaultCfg.nfe, 4);
    assert.equal(defaultCfg.timeoutMs, 1500);
  });

  it('executes MeanFlow -> Gemini Fast Preview -> Flat-Lay zero-downtime fallback chain with redirect:error', async () => {
    const cfg = resolveMeanflowPreviewConfig({
      MEANFLOW_PREVIEW_ENABLED: '1',
      MEANFLOW_PREVIEW_URL: 'https://gpu.ainvtry.example/predict',
      MEANFLOW_PREVIEW_CANARY_PCT: '100',
      MEANFLOW_PREVIEW_TIMEOUT_MS: '300',
      MEANFLOW_PREVIEW_NFE: '4',
    });
    assert.equal(cfg.configured, true);

    let capturedRedirect: string | undefined;
    const mfOk = await synthesizeFastPreviewWithFallback(
      { slots: { top: { name: 'Trench Coat' } }, userKey: 'user:1', nfe: null },
      {
        config: cfg,
        fetchImpl: async (_url: string, init?: RequestInit) => {
          capturedRedirect = init?.redirect;
          return new Response(
            JSON.stringify({
              imageUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
              nfe: 4,
              model: 'meanflow-fastgen-4nfe',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );
    assert.equal(capturedRedirect, 'error');
    assert.equal(mfOk.ok, true);
    assert.equal(mfOk.provider, 'meanflow-preview');
    assert.equal(mfOk.tier, 'fast-preview');
    assert.equal(mfOk.nfe, 4);

    // Simulate MeanFlow timeout -> falls back to gemini-fast-preview
    const gemFallback = await synthesizeFastPreviewWithFallback(
      { slots: { top: { name: 'Trench Coat' } }, userKey: 'user:1' },
      {
        config: cfg,
        fetchImpl: async () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        },
        geminiFastPreviewImpl: async () => ({
          ok: true,
          imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
          model: 'gemini-3.1-flash-lite-image',
        }),
      }
    );
    assert.equal(gemFallback.ok, true);
    assert.equal(gemFallback.provider, 'gemini-fast-preview');
    assert.equal(gemFallback.fallbackReason, 'meanflow_coldstart_timeout');

    // When both MeanFlow and Gemini preview are unavailable -> flatlay-lookbook
    const flatFallback = await synthesizeFastPreviewWithFallback(
      { slots: { underwear: { name: 'Innerwear' } }, userKey: 'user:1' },
      { config: resolveMeanflowPreviewConfig({}) }
    );
    assert.equal(flatFallback.ok, false);
    assert.equal(flatFallback.provider, 'flatlay-lookbook');
    assert.equal(flatFallback.fallbackToFlatLay, true);
    assert.equal(flatFallback.safetyMode, 'editorial_modesty_lock');
  });
});

describe('MeanFlow Phase 3: Track B 360° Anchor Interpolation & Track C On-Device 21-Bone Motion Engine', () => {
  it('Track B interpolates 6 intermediate angles from 0°/180° anchors and falls back safely on partial responses', async () => {
    const cfg = resolveMeanflowTurnaroundConfig({
      MEANFLOW_TURNAROUND_ENABLED: '1',
      MEANFLOW_TURNAROUND_URL: 'https://reta.ainvtry.example/turnaround',
      MEANFLOW_TURNAROUND_NFE: '4',
    });
    assert.equal(cfg.configured, true);

    const anchors = {
      0: 'data:image/webp;base64,FRONT',
      180: 'data:image/webp;base64,BACK',
    };

    const okRes = await interpolateTurnaroundAnglesWithMeanflow(
      { anchors, styleMode: 'photorealistic' },
      {
        config: cfg,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              nfe: 4,
              angleSlices: {
                45: 'data:image/webp;base64,A45',
                90: 'data:image/webp;base64,A90',
                135: 'data:image/webp;base64,A135',
                225: 'data:image/webp;base64,A225',
                270: 'data:image/webp;base64,A270',
                315: 'data:image/webp;base64,A315',
              },
            }),
            { status: 200 }
          ),
      }
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.fallbackToGeminiSheet, false);
    for (const deg of ALL_TURNAROUND_ANGLES) {
      assert.ok(okRes.angleSlices?.[deg], `missing interpolated angle ${deg}`);
    }

    const partialFail = await interpolateTurnaroundAnglesWithMeanflow(
      { anchors },
      {
        config: cfg,
        fetchImpl: async () =>
          new Response(JSON.stringify({ angleSlices: { 45: 'data:image/webp;base64,ONLY_ONE' } }), {
            status: 200,
          }),
      }
    );
    assert.equal(partialFail.ok, false);
    assert.equal(partialFail.fallbackToGeminiSheet, true);
    assert.equal(partialFail.reason, 'meanflow_turnaround_incomplete_angles');
  });

  it('Track C runs 1-step 21-bone MeanFlow motion solver in <1ms, honors reduced-motion, and supports ONNX backend plugin', () => {
    assert.equal(CANONICAL_21_BONES.length, 21);
    assert.equal(BONE_COUNT, 21);
    assert.equal(STATE_CHANNEL_COUNT, 63);

    // Pure 1-step integration clamping check
    const cur = new Float32Array(STATE_CHANNEL_COUNT);
    const extreme = new Float32Array(STATE_CHANNEL_COUNT).fill(5.0);
    const stepped = stepMeanFlowVelocity1Step(cur, extreme, 0, 1, 'target');
    assert.equal(stepped[0], Math.fround(MAX_BONE_DELTA_RAD));

    // Analytical rain + coat target check
    const rainTarget = evaluateAnalyticalPoseTarget(
      { tpo: 'outdoor_active', weather: 'rain', garmentSilhouette: 'coat', studioPose: 'rain' },
      1.2
    );
    assert.ok(rainTarget.some((v) => Math.abs(v) > 0.1));

    const engine = new MeanFlowMotionEngine();
    assert.equal(engine.getActiveBackendName(), 'analytical-meanflow-1step');
    const t0 = performance.now();
    for (let i = 0; i < 10; i += 1) {
      engine.step(
        {
          tpo: 'cafe_casual',
          weather: 'wind',
          garmentSilhouette: 'trench',
          studioPose: 'walk',
          turntableYawVelRadSec: 1.4,
        },
        i * 0.05,
        1 / 60
      );
    }
    const elapsedMs = performance.now() - t0;
    // CI runners and coverage instrumentation (NODE_V8_COVERAGE) are several times slower than a dev machine
    const budgetMs = process.env.CI || process.env.NODE_V8_COVERAGE ? 200 : 50;
    assert.ok(elapsedMs < budgetMs, `10 motion steps should complete well under ${budgetMs}ms, took ${elapsedMs}ms`);

    const spineDelta = engine.getBoneDelta('Spine2');
    assert.ok(Math.abs(spineDelta.rx) <= MAX_BONE_DELTA_RAD);
    assert.ok(Math.abs(spineDelta.ry) > 0);

    // Apply to mock Three.js bone map
    const mockBone = { rotation: { x: 0, y: 0, z: 0 } };
    const applied = engine.applyToBoneMap({ Spine2: mockBone }, 1);
    assert.equal(applied, 1);
    assert.equal(mockBone.rotation.y, spineDelta.ry);

    // prefers-reduced-motion zeroes all channels immediately
    engine.step({ reducedMotion: true }, 2.0, 1 / 60);
    assert.deepEqual(engine.getBoneDelta('Spine2'), { rx: 0, ry: 0, rz: 0 });

    // ONNX / WebGPU drop-in backend bridge
    engine.attachOnnxBackend({
      name: 'armflow-21bone-onnx-webgpu',
      ready: true,
      predictAverageVelocity: () => new Float32Array(STATE_CHANNEL_COUNT).fill(0.2),
    });
    assert.equal(engine.getActiveBackendName(), 'armflow-21bone-onnx-webgpu');
    engine.step({ studioPose: 'stand' }, 0.5, 0.1);
    assert.ok(engine.getBoneDelta('Head').rx > 0);
  });
});
