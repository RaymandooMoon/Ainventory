import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeStature } from '../../server/vtonBodyFitDirective.js';
import * as vtonSrv from '../../server/vtonService.js';
import { cutoutStudioBackdropToRgba } from '../../src/services/cutoutService.ts';
import * as vton2d from '../../src/services/vton2DService.ts';
import * as qc from '../../src/services/vtonQualityControl.ts';
import { selectOptimalStudioKeyHex } from '../../src/services/weatherPromptBuilder.ts';
import * as tuck from '../../src/shared/topTuckMode.js';
import {
  clearPostLoginReveal,
  consumePostLoginReveal,
  peekPostLoginReveal,
  triggerPostLoginReveal,
} from '../../src/utils/logoTransition.ts';
import * as physics from '../../src/utils/turnaroundPhysics.ts';
import * as fx from '../helpers/cutoutAndVtonFixtures.ts';

const ALL_8: readonly physics.TurnaroundAngle360[] = [0, 45, 90, 135, 180, 225, 270, 315];

describe('Turnaround orientation, recovery & physics', () => {
  it('evaluateSlicedTurnaroundOrientationQc flags duplicate left-facing 135° rear-quarter while passing valid 225°', () => {
    const dirs = {
      45: 'right', 90: 'right', 135: 'left', 180: 'neutral', 225: 'left', 270: 'left', 315: 'left',
    } as const;
    const v = vton2d.evaluateSlicedTurnaroundOrientationQc(dirs, [45, 90, 135, 180, 225, 270, 315]);
    assert.deepEqual(v.failedAngles, [135]);
    assert.equal(v.reasonsByAngle[135], 'rear_quarter_duplicate_facing_left');
    assert.deepEqual(v.passedAngles, [45, 90, 180, 225, 270, 315]);
    assert.equal(vton2d.shouldSwapMirroredAnglePair('left', 'left'), false);
    assert.equal(vton2d.shouldSwapMirroredAnglePair('left', 'right'), true);
  });

  it('evaluateSlicedTurnaroundOrientationQc flags duplicate right-facing 225° rear-quarter', () => {
    const dirs = {
      45: 'right', 90: 'right', 135: 'right', 180: 'neutral', 225: 'right', 270: 'left', 315: 'left',
    } as const;
    const v = vton2d.evaluateSlicedTurnaroundOrientationQc(dirs, [45, 90, 135, 180, 225, 270, 315]);
    assert.deepEqual(v.failedAngles, [225]);
    assert.equal(v.reasonsByAngle[225], 'rear_quarter_duplicate_facing_right');
    assert.equal(v.passedAngles.includes(135), true);
    const ok = {
      0: 'neutral', 45: 'right', 90: 'right', 135: 'right',
      180: 'neutral', 225: 'left', 270: 'left', 315: 'left',
    } as const;
    assert.deepEqual(vton2d.evaluateSlicedTurnaroundOrientationQc(ok).failedAngles, []);
  });

  it('True 8-angle turnaround removes mirrorX completely on 270° and 315°', () => {
    assert.deepEqual([...vton2d.TURNAROUND_ANGLES], [...ALL_8]);
    for (const a of vton2d.TURNAROUND_ANGLES) {
      const spec = vton2d.resolve360AngleRenderSpec(a);
      assert.deepEqual([spec.mirrorX, spec.canonicalSliceAngle], [false, a]);
    }
  });

  it('swaps transposed 135/225 and 45/315 even with a bag while protecting asymmetric 90/270 occlusion', () => {
    const t = { 45: 'left', 90: 'left', 135: 'left', 225: 'right', 270: 'right', 315: 'right' } as const;
    const withBag = vton2d.planLocalTurnaroundDirectionalRecovery(t, { hasEquippedBag: true });
    assert.deepEqual(withBag, { swaps: [[45, 315], [135, 225]], mirrorCopies: [], flipInPlace: [] });
    const noBag = vton2d.planLocalTurnaroundDirectionalRecovery(t, { hasEquippedBag: false });
    assert.deepEqual(noBag.swaps, [[45, 315], [90, 270], [135, 225]]);
    const mir = vton2d.planLocalTurnaroundDirectionalRecovery(
      { 45: 'right', 90: 'right', 135: 'right', 225: 'right', 270: 'neutral', 315: 'left' }, { hasEquippedBag: false }
    );
    assert.deepEqual(mir.mirrorCopies, [{ targetAngle: 270, sourceAngle: 90 }, { targetAngle: 225, sourceAngle: 135 }]);
    const flip = vton2d.planLocalTurnaroundDirectionalRecovery({ 45: 'left', 315: 'neutral' }, { hasEquippedBag: false });
    assert.deepEqual(flip.flipInPlace, [45]);
  });

  it('computes crossfade bridge state with reduced-motion short-circuit', () => {
    assert.deepEqual(physics.computeCrossfadeBridgeState({ progress: 0.5, directionSign: 1 }), {
      outgoingOpacity: 0.5, incomingOpacity: 0.5, outgoingYawDeg: 4.25, incomingYawDeg: -4.25, done: false,
    });
    const rm = physics.computeCrossfadeBridgeState({ progress: 0.25, directionSign: 1, reducedMotion: true });
    assert.equal(rm.done, true);
  });

  it('converges identically to 180° across 20Hz, 60Hz, and 120Hz frame intervals (FPS-invariant decay)', () => {
    for (const dtSec of [1 / 120, 1 / 60, 1 / 20]) {
      let st = { angleDeg: 0, velocityDegPerSec: 1080, targetDetentDeg: null as number | null };
      let finalAngle = -1;
      for (let f = 0; f < 600; f += 1) {
        const next = physics.stepTurnaroundInertia(st, { dtSec });
        st = { angleDeg: next.angleDeg, velocityDegPerSec: next.velocityDegPerSec, targetDetentDeg: next.targetDetentDeg };
        if (next.settled) {
          finalAngle = next.snappedAngle360;
          break;
        }
      }
      assert.equal(finalAngle, 180);
    }
  });
});

describe('Top tuck, body-fit & VTON QC', () => {
  it('keeps topTuckMode auto-hash backward compatible across client and server', () => {
    const norms = [
      ['untucked', 'tuck_out'], ['tucked', 'tuck_in'], ['auto', 'auto'], [undefined, 'auto'], ['bad', 'auto'],
    ] as const;
    for (const [raw, exp] of norms) assert.equal(tuck.normalizeTopTuckMode(raw), exp);
    const tb = { top: fx.SHIRT_ITEM, bottom: fx.SLACKS_ITEM };
    assert.equal(tuck.isTopTuckEligible(tb), true);
    assert.equal(tuck.isTopTuckEligible({ ...tb, onepiece: fx.DRESS_ITEM }), false);
    assert.equal(tuck.isTopTuckEligible(tb, { saggingFit: true }), false);
    assert.equal(tuck.resolveTopTuckHashToken('auto', tb), '');
    assert.equal(tuck.resolveTopTuckHashToken('tuck_out', tb), 'tuck_out');
    assert.equal(
      vton2d.computeOutfitComboId(tb, 'right', { topTuckMode: 'auto' }).outfitComboId,
      vton2d.computeOutfitComboId(tb, 'right', { saggingFit: false }).outfitComboId
    );
    assert.equal(
      vton2d.computeOutfitComboId({ top: fx.SHIRT_ITEM }, 'right', { topTuckMode: 'tuck_out' }).outfitComboId,
      vton2d.computeOutfitComboId({ top: fx.SHIRT_ITEM }, 'right', { topTuckMode: 'auto' }).outfitComboId
    );
    const h = (m?: 'auto' | 'tuck_out' | 'tuck_in', sag = false) => {
      const opts = { ...(m ? { topTuckMode: m } : {}), saggingFit: sag };
      const profile = vtonSrv.normalizeVtonProfile({ gender: 'male', heightCm: 176, weightKg: 70 }, null, opts);
      return vtonSrv.computeVtonHashes(profile, fx.SRV_TUCK_SLOTS).comboHash;
    };
    assert.equal(h('auto'), h());
    assert.notEqual(h('tuck_out'), h());
    assert.notEqual(h('tuck_in'), h());
    assert.notEqual(h('tuck_out'), h('tuck_in'));
    assert.equal(h('tuck_in', true), h('auto', true));
    assert.equal(tuck.buildTopTuckPromptDirectives('auto', { slots: fx.SRV_TUCK_SLOTS }), null);
  });

  it('different bodies in the same outfit never share a cache entry', () => {
    const slots = { outer: fx.TRENCH_ITEM, bottom: fx.FIT_SLACKS_ITEM };
    const pA = vtonSrv.normalizeVtonProfile({ gender: 'female', heightCm: 158, weightKg: 46 });
    const pB = vtonSrv.normalizeVtonProfile({ gender: 'female', heightCm: 166, weightKg: 84 });
    const [a, b] = [vtonSrv.computeVtonHashes(pA, slots), vtonSrv.computeVtonHashes(pB, slots)];
    assert.notEqual(a.baseHash, b.baseHash);
    assert.notEqual(a.comboHash, b.comboHash);
  });

  it('describes stature as tall when height is at least 6 cm above gender average', () => {
    assert.equal(describeStature(179, 'male'), 'tall');
  });

  it('rejects headless collar-cut and scale-invariant thigh-cut slices during QC', () => {
    const s0 = fx.makeSliceRgba({ topY: 12, bottomY: 168, leftX: 40, rightX: 80, headCrownNarrow: true });
    const sH = fx.makeSliceRgba({ topY: 16, bottomY: 168, leftX: 34, rightX: 86, headCrownNarrow: false });
    const sT = fx.makeSliceRgba({ topY: 16, bottomY: 158, leftX: 20, rightX: 100, headCrownNarrow: true });
    const [m0, mH, mT] = [s0, sH, sT].map((s) => qc.inspectPixelSliceQc(s.buf, 120, 180));
    assert.deepEqual([mH.clippedTop, mT.halfBody], [true, true]);
    assert.deepEqual(qc.evaluateTurnaroundConsistencyQc({ 0: m0, 225: mH }).failedAngles, [225]);
  });

  it('flags split_outerwear_color and cross-angle outerwear_palette_drift while passing consistent coats', () => {
    const clean = fx.makeSliceRgba({ topY: 12, bottomY: 168, leftX: 38, rightX: 82, headCrownNarrow: true, rgb: [176, 128, 72] });
    const m0 = qc.inspectPixelSliceQc(clean.buf, 120, 180);
    assert.equal(qc.evaluateTurnaroundConsistencyQc({ 0: m0, 45: m0 }).ok, true);
    const split = new Uint8ClampedArray(clean.buf);
    fx.fillRect(split, 120, 38, 59, 48, 92, [78, 84, 92]);
    const resS = qc.evaluateTurnaroundConsistencyQc({ 0: qc.inspectPixelSliceQc(split, 120, 180), 45: m0 });
    assert.equal(resS.reasons.includes('0:split_outerwear_color'), true);
    const swap = new Uint8ClampedArray(clean.buf);
    fx.fillRect(swap, 120, 38, 82, 44, 96, [72, 80, 92]);
    const resD = qc.evaluateTurnaroundConsistencyQc({ 0: m0, 45: qc.inspectPixelSliceQc(swap, 120, 180) });
    assert.equal(resD.reasons.includes('45:outerwear_palette_drift'), true);
  });

  it('protects shaded light-blue denim trousers from studio cutout holes/purple edge crush and flags garment_cutout_hole in QC', () => {
    const key = selectOptimalStudioKeyHex([{ name: '라이트 블루 워시드 데님 팬츠', color: '라이트 블루', color_hex: '#6FA4BD' }]);
    assert.equal(key.toUpperCase(), '#8E6F9E');
    const { buf, w, h } = fx.buildLightBlueDenimScene();
    cutoutStudioBackdropToRgba(buf, w, h);
    assert.deepEqual(fx.alphas(buf, w, [[10, 20], [59, 130], [50, 162], [70, 162]]), [0, 0, 255, 255]);
    for (const [x0, x1] of [[46, 54], [65, 73]] as const) {
      const bad = fx.countRegion(buf, w, x0, x1, 104, 152, (_r, g, b, a) => a < 245 || (g < 45 && b > 95));
      assert.equal(bad, 0);
    }
    const mClean = qc.inspectPixelSliceQc(buf, w, h, { studioBackdropHex: '#5E9C7E' });
    assert.equal(mClean.garmentCutoutHoleRatio, 0);
    assert.equal(qc.evaluateTurnaroundConsistencyQc({ 0: mClean, 135: mClean }).ok, true);
    const punched = new Uint8ClampedArray(buf);
    fx.fillRect(punched, w, 66, 73, 124, 148, [0, 0, 0], 0);
    const mHole = qc.inspectPixelSliceQc(punched, w, h, { studioBackdropHex: '#5E9C7E' });
    assert.equal(qc.evaluateTurnaroundConsistencyQc({ 0: mClean, 135: mHole }).reasons.includes('135:garment_cutout_hole'), true);
  });

  it('persists and clears VTON QC failure logs safely', () => {
    const prevStorage = (globalThis as Record<string, unknown>).localStorage;
    const map = new Map<string, string>();
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
      setItem: (key: string, value: string) => {
        map.set(key, String(value));
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
      clear: () => {
        map.clear();
      },
    };
    try {
      qc.clearVtonQcLogs();
      assert.deepEqual(qc.readVtonQcLogs(), []);
      qc.logVtonQcFailure({
        outfitComboId: 'combo-test-1',
        avatarConfigHash: 'cfg-abc',
        attempts: 3,
        reasons: ['135:height_mismatch'],
        failedAngles: [135],
        frontOnlyFallback: true,
        timestamp: 1700000000000,
      });
      const logs = qc.readVtonQcLogs();
      assert.equal(logs.length, 1);
      assert.equal(logs[0].outfitComboId, 'combo-test-1');
      assert.ok(map.get(qc.VTON_QC_LOG_STORAGE_KEY)?.includes('combo-test-1'));
      qc.clearVtonQcLogs();
      assert.deepEqual(qc.readVtonQcLogs(), []);
      assert.equal(map.has(qc.VTON_QC_LOG_STORAGE_KEY), false);
    } finally {
      (globalThis as Record<string, unknown>).localStorage = prevStorage;
    }
  });

  it('consumes post-login reveal flags once, clears them, and drops expired flags', () => {
    clearPostLoginReveal();
    assert.equal(peekPostLoginReveal(1000), false);
    triggerPostLoginReveal(1000);
    assert.equal(peekPostLoginReveal(1500), true);
    assert.equal(consumePostLoginReveal(2000), true);
    assert.equal(peekPostLoginReveal(2100), false);
    triggerPostLoginReveal(1000);
    assert.equal(consumePostLoginReveal(20000), false);
  });
});
