import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { STAGE_BACKGROUNDS } from '../../src/utils/stageBackgroundCatalog.ts';
import {
  PARALLAX_PLANE_SPEEDS,
  STAGE_PARALLAX_IDS,
  STAGE_PARALLAX_SPECS,
  buildForegroundLightingVarsStyle,
  computeParallaxPlaneTransform,
  getStageParallaxPlane,
  getStageParallaxSpec,
  isStageParallaxEnabledTier,
  resolveFixtureParallaxPlane,
} from '../../src/utils/stageParallaxCatalog.ts';
import { computeStageParallaxOffset } from '../../src/hooks/useStageParallaxRig.ts';

describe('[UPM-STUDIO-04] Patch M1: Nano Banana 3 Stage Parallax Catalog (Grade A through S+ 9 scenes)', () => {
  it('enables parallax strictly for Grade A, A+, S, S+ (exact 9 stages) and keeps B+/B/C as classic 2D', () => {
    const eligible = STAGE_BACKGROUNDS.filter((bg) => isStageParallaxEnabledTier(bg.tier));
    const classic = STAGE_BACKGROUNDS.filter((bg) => !isStageParallaxEnabledTier(bg.tier));

    assert.equal(eligible.length, 9);
    assert.equal(classic.length, 9);
    assert.equal(STAGE_PARALLAX_IDS.length, 9);

    for (const bg of eligible) {
      const spec = getStageParallaxSpec(bg.id);
      assert.ok(spec, `Missing parallaxSpec for Grade ${bg.tier} background ${bg.id}`);
      assert.equal(spec.tier, bg.tier);
      const isCinema = bg.tier === 'S' || bg.tier === 'S+';
      assert.equal(spec.tierLevel, isCinema ? '4-plane-cinema' : '3-plane-relight');
      assert.equal(spec.planes.length, isCinema ? 3 : 2);
      assert.ok(getStageParallaxPlane(spec, 'backdrop'));
      assert.ok(getStageParallaxPlane(spec, 'midground'));
      assert.equal(Boolean(getStageParallaxPlane(spec, 'foreground')), isCinema);
      assert.ok(spec.depthMapUrl.endsWith('/depth.webp'));
    }

    for (const bg of classic) {
      assert.equal(
        getStageParallaxSpec(bg.id),
        null,
        `Grade ${bg.tier} background ${bg.id} must remain classic 2D`
      );
    }
  });

  it('keeps speed multipliers strictly ordered L0 < L1 < L2, maps L0/L1 fixture planes, and builds L2 inline lighting vars for outdoor night & indoor modes', () => {
    assert.ok(PARALLAX_PLANE_SPEEDS.backdrop.speedX < PARALLAX_PLANE_SPEEDS.midground.speedX);
    assert.ok(PARALLAX_PLANE_SPEEDS.midground.speedX < PARALLAX_PLANE_SPEEDS.foreground.speedX);
    assert.ok(PARALLAX_PLANE_SPEEDS.backdrop.edgeBleedScale > 1);

    assert.equal(resolveFixtureParallaxPlane('hannam_f1'), 'backdrop');
    assert.equal(resolveFixtureParallaxPlane('cyber_s_arch_back'), 'backdrop');
    assert.equal(resolveFixtureParallaxPlane('cyber_a_center_sign'), 'backdrop');
    assert.equal(resolveFixtureParallaxPlane('paris_ch_fl'), 'midground');
    assert.equal(resolveFixtureParallaxPlane('paris_sc_fl'), 'midground');

    const outdoorNight = buildForegroundLightingVarsStyle({
      isOutdoor: true,
      isDark: true,
      isNeonScene: false,
      timeOfDay: 'night',
      backdropBrightness: 0.72,
      backdropSaturate: 0.9,
      backdropTintRgba: 'rgba(166, 194, 255, 0.14)',
    });
    assert.equal(outdoorNight['--stage-backdrop-brightness'], '0.720');
    assert.equal(outdoorNight['--stage-light-tint'], 'rgba(166, 194, 255, 0.14)');
    assert.match(String(outdoorNight['--stage-outdoor-photo-filter']), /brightness\(/);

    const indoorDay = buildForegroundLightingVarsStyle({
      isOutdoor: false,
      isDark: false,
      isNeonScene: false,
      timeOfDay: 'day',
      backdropBrightness: 1.02,
      backdropSaturate: 1.03,
      backdropTintRgba: 'rgba(255, 244, 224, 0.08)',
    });
    assert.equal('--stage-outdoor-photo-filter' in indoorDay, false);
    assert.equal(indoorDay['--stage-backdrop-brightness'], '1.020');

    const tf = computeParallaxPlaneTransform(10, -5, PARALLAX_PLANE_SPEEDS.midground);
    assert.equal(tf, 'translate3d(6.20px, -2.10px, 0) scale(1.050)');
  });

  it('computes counter-parallax turnaround offsets, clamps extremes, and zeroes under prefers-reduced-motion', () => {
    const reduced = computeStageParallaxOffset({
      angleScrollDeg: 90,
      pointerNormX: 0.8,
      pointerNormY: -0.6,
      gyroNormX: 0.5,
      gyroNormY: 0.5,
      elapsedSec: 4.2,
      pointerActive: true,
      gyroActive: false,
      reducedMotion: true,
      isCompact: false,
    });
    assert.deepEqual(reduced, { px: 0, py: 0 });

    const turnRight = computeStageParallaxOffset({
      angleScrollDeg: 90,
      pointerNormX: 0,
      pointerNormY: 0,
      gyroNormX: 0,
      gyroNormY: 0,
      elapsedSec: 0,
      pointerActive: true,
      gyroActive: false,
      reducedMotion: false,
      isCompact: false,
    });
    const turnLeft = computeStageParallaxOffset({
      angleScrollDeg: -90,
      pointerNormX: 0,
      pointerNormY: 0,
      gyroNormX: 0,
      gyroNormY: 0,
      elapsedSec: 0,
      pointerActive: true,
      gyroActive: false,
      reducedMotion: false,
      isCompact: false,
    });
    assert.ok(turnRight.px < 0, 'Rotating avatar right should counter-shift stage left');
    assert.ok(turnLeft.px > 0, 'Rotating avatar left should counter-shift stage right');
    assert.ok(Math.abs(turnRight.px) <= 18);

    const compact = computeStageParallaxOffset({
      angleScrollDeg: 180,
      pointerNormX: 1,
      pointerNormY: 1,
      gyroNormX: 0,
      gyroNormY: 0,
      elapsedSec: 0,
      pointerActive: true,
      gyroActive: false,
      reducedMotion: false,
      isCompact: true,
    });
    assert.ok(Math.abs(compact.px) <= 11);
    assert.ok(Math.abs(compact.py) <= 6.5);
  });

  it('verifies all 9 Grade A..S+ generated Nano Banana 3 WebP assets & QA metadata exist on disk', () => {
    const publicRoot = path.resolve(process.cwd(), 'public');
    for (const spec of Object.values(STAGE_PARALLAX_SPECS)) {
      for (const plane of spec.planes) {
        const abs = path.join(publicRoot, plane.src.replace(/^\//, ''));
        assert.ok(fs.existsSync(abs), `Missing generated plane asset: ${plane.src}`);
        assert.ok(fs.statSync(abs).size > 1024, `Plane asset unexpectedly small: ${plane.src}`);
      }
      const depthAbs = path.join(publicRoot, spec.depthMapUrl.replace(/^\//, ''));
      assert.ok(fs.existsSync(depthAbs), `Missing generated depth asset: ${spec.depthMapUrl}`);
    }
  });
});
