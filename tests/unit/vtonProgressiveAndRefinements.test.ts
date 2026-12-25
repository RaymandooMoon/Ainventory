import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildGeminiTryOnPrompt, normalizeVtonProfile } from '../../server/vtonService.js';
import {
  buildQcCorrectionHint,
  canApplySoftBagTolerance,
  createVtonQcMiddleware,
  evaluateVisionQcVerdict,
  isAbortOrTimeoutError,
  resolveEffectiveHandednessFromFrontVerdict,
  runGeminiVisionAngleQc,
} from '../../server/vtonQcMiddleware.js';
import { cutoutStudioBackdropToRgba } from '../../src/services/cutoutService.ts';
import {
  computeOutfitComboId,
  detectLateralFacingDirectionInBuffer,
  getShowcaseDemoSheetUrl,
  resolveEffectiveVtonStyleMode,
  resolveShowcaseCacheKey,
} from '../../src/services/vton2DService.ts';
import { buildMultimodalSlotsPayload } from '../../src/services/vton2d/imagePayload.ts';
import { mapVtonRequestErrorReason } from '../../src/services/vton2d/progressiveSynthesisServer.ts';
import { computeScrollbarLightingState, resolveInitialVtonSynthesisStrategy, selectSecondaryAnchorAngle, shouldResumeIncompleteTurnaround } from '../../src/services/vtonProgressiveState.ts';
import { resolveBagCarryAnatomy } from '../../src/services/vtonQualityControl.ts';
import { FAKE_JPEG_URL, makeGarment, makeRgba, paintRect } from '../helpers/vtonTestFixtures.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('VTON Progressive State & UI Refinements', () => {
  it('computeScrollbarLightingState advances contiguously and NEVER falsely lights missing left angles when 180° is ready', () => {
    const cases: Array<[number[], number, number, boolean, boolean, boolean, boolean, number]> = [
      [[], 0, 0, false, false, false, false, 0],
      [[0], 5, 5, true, false, false, false, 1],
      [[0, 45, 90, 135, 180], 5, 50, true, true, false, false, 5],
      [[0, 45, 90, 135, 180, 270, 225], 5, 50, true, true, false, true, 7],
      [[0, 45, 90, 135, 180, 225, 270, 315], 50, 50, true, true, true, true, 8],
    ];
    for (const [angles, lPct, rPct, front, back, neg45, neg90, count] of cases) {
      const s = computeScrollbarLightingState(angles);
      assert.deepEqual(
        { lPct: s.leftReachPct, rPct: s.rightReachPct, front: s.frontReady, back: s.backReady, neg45: s.readyTicks[-45], neg90: s.readyTicks[-90], neg180: s.readyTicks[-180], pos180: s.readyTicks[180], count: s.readyCount, all: s.allReady },
        { lPct, rPct, front, back, neg45, neg90, neg180: back, pos180: back, count, all: count === 8 }
      );
    }
  });

  it('Deterministic Vision QC catches 45° swapped-hand bag even if LLM wrongly returns bagSideValid=true', () => {
    const hand = resolveBagCarryAnatomy('right', { hasStrap: false, bagCarryStyle: 'hand_only' });
    const strap = resolveBagCarryAnatomy('right', { hasStrap: true, bagCarryStyle: 'shoulder' });
    const verdicts: Array<[number, Record<string, unknown>, typeof hand, string[]]> = [
      [45, { facingDirection: 'front_right', orientationValid: true, isRearNotFront: true, bagObservedImageSide: 'image_left', bagSideValid: true }, hand, ['45:wrong_bag_side']],
      [45, { facingDirection: 'front_right', orientationValid: true, isRearNotFront: true, bagObservedImageSide: 'image_right', bagSideValid: true }, hand, []],
      [45, { noseAndToesImageDirection: 'toward_left_edge', facingDirection: 'front_right', orientationValid: true, isRearNotFront: true, torsoBodyRotated: true, bagObservedImageSide: 'image_right', bagSideValid: true }, hand, ['45:reversed_horizontal_facing']],
      [45, { noseAndToesImageDirection: 'toward_right_edge', facingDirection: 'front_right', orientationValid: true, isRearNotFront: true, torsoBodyRotated: false, bagObservedImageSide: 'image_right', bagSideValid: true }, hand, ['45:head_only_turn']],
      [90, { noseAndToesImageDirection: 'toward_right_edge', facingDirection: 'right_profile', orientationValid: true, isRearNotFront: true, torsoBodyRotated: true, bagObservedImageSide: 'image_left', bagSideValid: true }, strap, []],
      [90, { noseAndToesImageDirection: 'toward_right_edge', facingDirection: 'right_profile', orientationValid: true, isRearNotFront: true, torsoBodyRotated: true, bagObservedImageSide: 'image_left', bagSideValid: false }, strap, ['90:wrong_bag_side']],
    ];
    for (const [angle, verdict, anatomy, expReasons] of verdicts) {
      const res = evaluateVisionQcVerdict({ verdict, canonicalAngle: angle, hasEquippedBag: true, anatomy });
      assert.deepEqual({ ok: res.ok, reasons: res.reasons }, { ok: expReasons.length === 0, reasons: expReasons });
    }
    assert.match(buildQcCorrectionHint(['45:reversed_horizontal_facing']), /HORIZONTAL REVERSAL FIX/i);
    assert.match(buildQcCorrectionHint(['45:head_only_turn']), /FULL-BODY 45° TORSO ROTATION/i);
    assert.doesNotMatch(buildQcCorrectionHint(['45:wrong_orientation']), /ZERO front face/i);
  });

  it('Vision QC retries candidate-only on AbortError, skips oversized anchors, and degrades silently on persistent timeout', async () => {
    assert.deepEqual(
      [isAbortOrTimeoutError(new DOMException('a', 'AbortError')), isAbortOrTimeoutError(new DOMException('t', 'TimeoutError')), isAbortOrTimeoutError(new Error('HTTP 500'))],
      [true, true, false]
    );
    const counts: number[] = [];
    const baseVerdict = { bagObservedImageSide: 'occluded_or_none', bagSideValid: true, armpitTuckDetected: false, strapMatchesSpec: true, outfitConsistent: true, hasTextOrLabels: false };
    const retry = await runGeminiVisionAngleQc({
      compositeImageUrl: FAKE_JPEG_URL,
      masterAnchorDataUrl: FAKE_JPEG_URL,
      viewAngleDeg: 180,
      hasEquippedBag: false,
      generateContentImpl: async (p: { contents?: Array<{ parts?: Array<{ inlineData?: unknown }> }> }) => {
        counts.push((p.contents?.[0]?.parts || []).filter((x) => Boolean(x.inlineData)).length);
        if (counts.length === 1) throw new DOMException('aborted', 'AbortError');
        return { text: JSON.stringify({ ...baseVerdict, noseAndToesImageDirection: 'straight_at_viewer', facingDirection: 'front', orientationValid: false, isRearNotFront: false, torsoBodyRotated: true, defectCode: 'front_face_in_rear_view' }) };
      },
    });
    assert.deepEqual({ counts, ok: retry.ok, reasons: retry.reasons }, { counts: [2, 1], ok: false, reasons: ['180:front_face_in_rear_view'] });
    let hugeCount = 0;
    const hugeAnchor = `data:image/png;base64,${Buffer.alloc(800 * 1024, 0x11).toString('base64')}`;
    await runGeminiVisionAngleQc({
      compositeImageUrl: FAKE_JPEG_URL,
      masterAnchorDataUrl: hugeAnchor,
      viewAngleDeg: 45,
      hasEquippedBag: false,
      generateContentImpl: async (p: { contents?: Array<{ parts?: Array<{ inlineData?: unknown }> }> }) => {
        hugeCount = (p.contents?.[0]?.parts || []).filter((x) => Boolean(x.inlineData)).length;
        return { text: JSON.stringify({ ...baseVerdict, noseAndToesImageDirection: 'toward_right_edge', facingDirection: 'front_right', orientationValid: true, isRearNotFront: true, torsoBodyRotated: true, defectCode: 'none' }) };
      },
    });
    assert.equal(hugeCount, 1);
    const warnings: unknown[] = [];
    const origWarn = console.warn;
    console.warn = (...a: unknown[]) => warnings.push(a);
    try {
      const timed = await runGeminiVisionAngleQc({
        compositeImageUrl: FAKE_JPEG_URL,
        masterAnchorDataUrl: FAKE_JPEG_URL,
        viewAngleDeg: 90,
        hasEquippedBag: false,
        generateContentImpl: async () => {
          throw new DOMException('aborted', 'AbortError');
        },
      });
      assert.deepEqual({ ok: timed.ok, skipped: timed.skipped, timedOut: timed.timedOut, warnings: warnings.length }, { ok: true, skipped: true, timedOut: true, warnings: 0 });
    } finally {
      console.warn = origWarn;
    }
  });

  it('All accounts synthesize full 8-angle 360° in a single 4x2 call (single-front 0° mode retired)', () => {
    const callers = [
      { user: { subscriptionTier: 'premium', isPremium: true } }, { user: { subscriptionTier: 'pro' } },
      { user: { role: 'admin', subscriptionTier: 'free' } }, { user: { subscriptionTier: 'free' } },
      { user: null }, { user: { role: 'site_demo', isSiteDemo: true }, isDemoAccount: true },
      { user: { subscriptionTier: 'premium' }, demoShowcaseEnabled: true },
    ];
    for (const p of callers) {
      assert.deepEqual(resolveInitialVtonSynthesisStrategy(p), { turnaroundSheet: true, turnaroundLayout: 'turnaround_4x2', singleShot360: true });
    }
    assert.equal(shouldResumeIncompleteTurnaround({ cachedSlices: { 0: 'u0' }, allowBackgroundResume: false }), false);
    assert.equal(shouldResumeIncompleteTurnaround({ cachedSlices: { 0: 'u0', 45: 'u45' }, alreadyExhaustedRun: true }), false);
    assert.equal(shouldResumeIncompleteTurnaround({ cachedSlices: { 0: 'u0', 45: 'u45' }, frontOnlyDegraded: true }), false);
    assert.equal(shouldResumeIncompleteTurnaround({ cachedSlices: { 0: 'u0', 45: 'u45' } }), true);

    const serverCallSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/services/vton2d/progressiveSynthesisServer.ts'), 'utf8');
    assert.doesNotMatch(serverCallSrc, /^\s*skipVisionQc:\s*true\s*,/m);
    assert.match(serverCallSrc, /request\.skipVisionQc\s*\?\s*\{\s*skipVisionQc:\s*true\s*\}\s*:\s*\{\}/);
    const studioSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/Studio2DFittingViewer.jsx'), 'utf8');
    assert.match(studioSrc, /allowBackgroundResume:\s*false/);
  });

  it('caps Vision QC retries at 3, stops on client disconnect, and limits soft bag tolerance to far-occluded profiles', async () => {
    const qcLogPath = path.join(os.tmpdir(), 'ainventory-test-vton-qc-cap.log');
    let synthCalls = 0;
    const preferFallbackFlags: boolean[] = [];
    const failMw = createVtonQcMiddleware({
      maxAttempts: 3,
      logFilePath: qcLogPath,
      synthesizeLook: async (params: { preferFallbackModel?: boolean }) => {
        synthCalls += 1;
        preferFallbackFlags.push(Boolean(params.preferFallbackModel));
        return {
          ok: true,
          fallbackToFlatLay: false,
          geminiUsed: true,
          cached: false,
          cacheKey: `test-180-${synthCalls}`,
          compositeImageUrl: FAKE_JPEG_URL,
          viewAngleDeg: 180,
          hasEquippedBag: true,
          handedness: 'right',
          profile: { dominantHand: 'right', viewAngleDeg: 180 },
        };
      },
      invalidateCache: () => {},
      visionQcImpl: async () => ({ ok: false, reasons: ['180:front_face_in_rear_view'] }),
    });
    const failRes = { locals: {} as Record<string, any> };
    await failMw(
      { vtonSynthesisParams: { viewAngleDeg: 180, turnaroundSheet: false, masterAnchorDataUrl: FAKE_JPEG_URL } },
      failRes,
      () => {}
    );
    assert.equal(synthCalls, 3);
    assert.deepEqual(preferFallbackFlags, [false, false, true]);
    assert.equal(failRes.locals.vtonResult.angleQcFailed, true);
    assert.equal(failRes.locals.vtonResult.compositeImageUrl, null);

    let disconnectedCalls = 0;
    let nextCalled = false;
    const mockRes = Object.assign(new EventEmitter(), { locals: {}, writableEnded: false });
    const disconnectMw = createVtonQcMiddleware({
      maxAttempts: 3,
      synthesizeLook: async () => {
        disconnectedCalls += 1;
        mockRes.emit('close');
        return {
          ok: true,
          fallbackToFlatLay: false,
          geminiUsed: true,
          cached: false,
          cacheKey: 'disconnect-test',
          compositeImageUrl: FAKE_JPEG_URL,
          viewAngleDeg: 135,
        };
      },
      visionQcImpl: async () => {
        throw new Error('should not run after client disconnect');
      },
    });
    await disconnectMw(
      { vtonSynthesisParams: { viewAngleDeg: 135, turnaroundSheet: false } },
      mockRes,
      () => { nextCalled = true; }
    );
    assert.deepEqual({ disconnectedCalls, nextCalled }, { disconnectedCalls: 1, nextCalled: false });

    assert.equal(canApplySoftBagTolerance({ reasons: ['90:wrong_bag_side'], viewAngleDeg: 90, dominantHand: 'right', bagHasStrap: true, bagCarryStyle: 'shoulder' }), true);
    assert.equal(canApplySoftBagTolerance({ reasons: ['270:wrong_bag_side'], viewAngleDeg: 270, dominantHand: 'left', bagHasStrap: true, bagCarryStyle: 'shoulder' }), true);
    for (const angle of [0, 45, 135, 180, 225, 270, 315]) {
      assert.equal(canApplySoftBagTolerance({ reasons: [`${angle}:wrong_bag_side`], viewAngleDeg: angle, dominantHand: 'right', bagHasStrap: true, bagCarryStyle: 'shoulder' }), false, String(angle));
    }
    assert.equal(resolveEffectiveHandednessFromFrontVerdict({ requestedHandedness: 'right', verdict: { bagObservedImageSide: 'image_left' }, bagCarryStyle: 'shoulder' }), 'left');
    assert.equal(resolveEffectiveHandednessFromFrontVerdict({ requestedHandedness: 'right', verdict: { bagObservedImageSide: 'image_left' }, bagCarryStyle: 'backpack' }), 'right');

    const frontFallbackFlags: boolean[] = [];
    const frontSyncMw = createVtonQcMiddleware({
      maxAttempts: 3,
      logFilePath: qcLogPath,
      synthesizeLook: async (params: { preferFallbackModel?: boolean }) => {
        frontFallbackFlags.push(Boolean(params.preferFallbackModel));
        return {
          ok: true,
          fallbackToFlatLay: false,
          geminiUsed: true,
          cached: false,
          cacheKey: `test-0-sync-${frontFallbackFlags.length}`,
          compositeImageUrl: FAKE_JPEG_URL,
          viewAngleDeg: 0,
          hasEquippedBag: true,
          bagHasStrap: true,
          bagCarryStyle: 'shoulder',
          handedness: 'right',
          profile: { dominantHand: 'right', viewAngleDeg: 0 },
        };
      },
      invalidateCache: () => {},
      visionQcImpl: async () => {
        const res = {
          ok: false,
          reasons: ['0:wrong_bag_side'],
          verdict: { bagObservedImageSide: 'image_left', bagSideValid: false },
        };
        return res;
      },
    });
    const frontSyncRes = { locals: {} as Record<string, any> };
    await frontSyncMw(
      { vtonSynthesisParams: { viewAngleDeg: 0, turnaroundSheet: false } },
      frontSyncRes,
      () => {}
    );
    assert.deepEqual(frontFallbackFlags.slice(0, 3), [false, true, true]);
    assert.equal(frontFallbackFlags.length, 4);
    assert.equal(frontSyncRes.locals.vtonResult.qcStatus, 'fallback_positive_only');
    assert.equal(frontSyncRes.locals.vtonResult.effectiveBagHandedness, 'left');
  });

  it('maps 403 premium, 429 quota, abort, timeout, and backend_unavailable consistently', () => {
    assert.equal(mapVtonRequestErrorReason(new Error('boom'), true, false), 'aborted');
    assert.equal(mapVtonRequestErrorReason({ status: 403, data: { code: 'PREMIUM_REQUIRED_360' } }, false, false), 'premium_required_360');
    assert.equal(mapVtonRequestErrorReason({ status: 429, data: { code: 'DAILY_VTON_QUOTA_EXCEEDED' } }, false, false), 'daily_vton_quota_exceeded');
    assert.equal(mapVtonRequestErrorReason({ status: 408, isTimeout: true }, false, false), 'vton_timeout');
    assert.equal(mapVtonRequestErrorReason(new Error('local'), false, true), 'vton_timeout');
    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    assert.equal(mapVtonRequestErrorReason(abortErr, false, false), 'vton_timeout');
    assert.equal(mapVtonRequestErrorReason({ status: 503, isBackendUnavailable: true }, false, false), 'backend_unavailable');
    assert.equal(mapVtonRequestErrorReason(new Error('generic'), false, false), 'network_or_runtime_error');
  });

  it('forces Character Simulation whenever no user portrait photo is registered', () => {
    assert.equal(resolveEffectiveVtonStyleMode({ preferredStyle: null, hasFacePhoto: false }), 'stylized_isometric');
    assert.equal(resolveEffectiveVtonStyleMode({ preferredStyle: 'photorealistic', hasFacePhoto: false }), 'stylized_isometric');
    assert.equal(resolveEffectiveVtonStyleMode({ preferredStyle: 'photorealistic', hasFacePhoto: true }), 'photorealistic');
    assert.equal(resolveEffectiveVtonStyleMode({ preferredStyle: 'stylized_isometric', hasFacePhoto: true }), 'stylized_isometric');
    assert.match(getShowcaseDemoSheetUrl('stylized_isometric'), /stylized/i);
    assert.doesNotMatch(getShowcaseDemoSheetUrl(null), /photoreal/i);
    assert.match(getShowcaseDemoSheetUrl('photorealistic'), /photoreal/i);
  });

  it('(d) purges shaded #5E9C7E green triangles trapped between calves/ankles down to the floor (both opaque & alreadyTransparent PNGs)', () => {
    const cases: Array<[number, readonly [number, number, number]]> = [
      [255, [76, 136, 108]],
      [0, [76, 136, 108]],
      [255, [65, 110, 87]],
    ];
    for (const [outerAlpha, gap] of cases) {
      const buf = makeRgba(140, 200, [94, 156, 126, outerAlpha]);
      paintRect(buf, 140, 44, 96, 30, 125, [176, 138, 90, 255]);
      paintRect(buf, 140, 44, 96, 126, 176, [210, 204, 192, 255]);
      paintRect(buf, 140, 66, 74, 132, 174, [gap[0], gap[1], gap[2], 255]);
      paintRect(buf, 140, 48, 92, 175, 184, [28, 28, 32, 255]);
      const res = cutoutStudioBackdropToRgba(buf, 140, 200);
      assert.ok(res.purgedHolePixels > 100);
      assert.deepEqual([buf[(165 * 140 + 70) * 4 + 3], buf[(150 * 140 + 55) * 4 + 3]], [0, 255]);
    }
  });

  it('(h) simultaneously serializes 2-stage Top (top + top_mid) and 2-stage Outer (outer_mid + outer) slots into client & server VTON prompts', async () => {
    const slots = {
      top: makeGarment({ id: 302, name: '스카이블루 셔츠', category: 'top', subcategory: 'shirt', color_name: '스카이블루', color_hex: '#A7C4DC', fabric: 'cotton' }),
      top_mid: makeGarment({ id: 305, name: '차콜 조끼', category: 'top', subcategory: 'vest', color_name: '차콜', color_hex: '#33353A', fabric: 'wool' }),
      outer_mid: makeGarment({ id: 307, name: '슬레이트 블레이저', category: 'outer', subcategory: 'blazer', color_name: '그레이', color_hex: '#595E66', fabric: 'wool' }),
      outer: makeGarment({ id: 309, name: '카멜 오버코트', category: 'outer', subcategory: 'coat', color_name: '카멜', color_hex: '#B3895D', fabric: 'wool' }),
    };
    const clientPayload = await buildMultimodalSlotsPayload(Object.entries(slots).map(([slotKey, garment]) => ({ slotKey, garment })), 'right');
    assert.deepEqual(Object.keys(clientPayload).sort(), ['outer', 'outer_mid', 'top', 'top_mid']);
    const serverSlots = Object.fromEntries(
      Object.entries(clientPayload).map(([k, v]) => [k, { name: v.name, category: v.category, subcategory: v.subcategory, colorName: v.color_name, fabric: v.fabric }])
    );
    const prompt = buildGeminiTryOnPrompt(normalizeVtonProfile({ gender: 'male', heightCm: 176, weightKg: 70, skinToneHex: '#DFBA9B', styleMode: 'stylized_isometric', turnaroundSheet: true, weather: 'clear' }), serverSlots);
    for (const re of [/2nd mid-layer cardigan or tailored vest\/knit cleanly OVER \[TOP\]/, /3rd mid-outerwear blazer\/blouson\/jacket cleanly OVER \[TOP\]\/\[TOP_MID\]/, /Layer the 그레이 mid-layer blazer cleanly OVER/, /outermost 카멜 wool coat/]) {
      assert.match(prompt, re);
    }
  });

  it('(l) isolates outfitComboId and showcase cache keys by handedness and equipped bag asset', () => {
    const bagA = makeGarment({ id: 901, name: '레더 토트백', category: 'accessory', subcategory: 'tote', color_hex: '#2F241D', image_url: '/seed/bag-tote-brown.png' });
    const bagB = makeGarment({ id: 902, name: '캔버스 크로스백', category: 'accessory', subcategory: 'crossbody', color_hex: '#C4B69F', image_url: '/seed/bag-canvas-sand.png' });
    const coat = makeGarment({ id: 101, name: '카멜 코트', category: 'outer', subcategory: 'coat', color_hex: '#B08048' });
    assert.notEqual(computeOutfitComboId({ outer: coat, accessory: bagA }, 'right').outfitComboId, computeOutfitComboId({ outer: coat, accessory: bagA }, 'left').outfitComboId);
    const kR = resolveShowcaseCacheKey('stylized_isometric', { handedness: 'right', hasEquippedBag: true, bagGarment: bagA });
    const kLA = resolveShowcaseCacheKey('stylized_isometric', { handedness: 'left', hasEquippedBag: true, bagGarment: bagA });
    const kLB = resolveShowcaseCacheKey('stylized_isometric', { handedness: 'left', hasEquippedBag: true, bagGarment: bagB });
    const kL0 = resolveShowcaseCacheKey('stylized_isometric', { handedness: 'left', hasEquippedBag: false, bagGarment: null });
    assert.deepEqual({ mr: kR.mirrorForLeftHanded, ml: kLA.mirrorForLeftHanded, m0: kL0.mirrorForLeftHanded, same0: kL0.cacheKey === kR.cacheKey }, { mr: false, ml: true, m0: false, same0: true });
    assert.ok(kR.cacheKey !== kLA.cacheKey && kLA.cacheKey !== kLB.cacheKey);
  });

  it('selectSecondaryAnchorAngle prefers 315° over 180° for 270°', () => {
    assert.equal(selectSecondaryAnchorAngle(270, new Set([315, 180])), 315);
  });

  it('detectLateralFacingDirectionInBuffer falls back to head skin offset when feet are symmetric', () => {
    const buf = makeRgba(120, 200);
    paintRect(buf, 120, 40, 79, 20, 179, [30, 25, 22, 255]);
    paintRect(buf, 120, 64, 79, 26, 42, [220, 180, 150, 255]);
    assert.equal(detectLateralFacingDirectionInBuffer(buf, 120, 200), 'right');
  });
});
