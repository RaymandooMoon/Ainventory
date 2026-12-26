import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  STAGE_CLOTHES_WEATHER_OPACITY,
  STAGE_DEPTH_OPACITY,
  STAGE_FACE_WEATHER_OPACITY,
  STAGE_FIGURE_WEATHER_OPACITY,
  buildGlassMaskSvgUrl,
  computeStageFigureZones,
  generatePrecipSeeds,
  projectPrecipOriginToScreen,
  resolveStageWeatherProfile,
  resolveWeatherDeviceTier,
} from '../../src/utils/weatherParticleLayout.ts';

const ROOT = process.cwd();

test('resolveStageWeatherProfile classifies rain, snow, and wind levels from live values', () => {
  // Rain mm/h: <1 light, 1..4 medium, >4 heavy
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: 0.2 }).level, 'light');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: 0.99 }).level, 'light');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: 1.0 }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: 4.0 }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: 4.01 }).level, 'heavy');

  // Open-Meteo 15-minute interval scaling (900s -> x4 to mm/h)
  assert.equal(
    resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: 0.2, currentIntervalSec: 900 }).level,
    'light'
  );
  assert.equal(
    resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: 0.5, currentIntervalSec: 900 }).level,
    'medium'
  );
  assert.equal(
    resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: 1.2, currentIntervalSec: 900 }).level,
    'heavy'
  );

  // Snow cm/h: <0.5 light, 0.5..2 medium, >2 heavy
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'snow', currentSnowfall: 0.1 }).level, 'light');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'snow', currentSnowfall: 0.49 }).level, 'light');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'snow', currentSnowfall: 0.5 }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'snow', currentSnowfall: 2.0 }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'snow', currentSnowfall: 2.01 }).level, 'heavy');

  // Wind m/s: <6 light, 6..12 medium, >12 heavy
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind', windSpeedMs: 5.9 }).level, 'light');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind', windSpeedMs: 6.0 }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind', windSpeedMs: 12.0 }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind', windSpeedMs: 12.1 }).level, 'heavy');

  // Default windSpeed unit is km/h (matches liveWeatherClient & weatherSurfaceTheme)
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind', windSpeed: 18 }).level, 'light');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind', windSpeed: 36 }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind', windSpeed: 54 }).level, 'heavy');
});

test('resolveStageWeatherProfile falls back to picked scenario or medium when unknown', () => {
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain' }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'snow' }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind' }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', scenarioKey: 'drizzle' }).level, 'light');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', scenarioKey: 'sunshower' }).level, 'light');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', scenarioKey: 'thunderstorm' }).level, 'heavy');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', scenarioKey: 'typhoon' }).level, 'heavy');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'snow', scenarioKey: 'snowy_winter' }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'wind', scenarioKey: 'windy_gale' }).level, 'medium');
  assert.equal(resolveStageWeatherProfile({ weatherMode: 'rain', scenarioKey: 'rainy_cool', currentPrecipitation: 0 }).level, 'medium');

  const clear = resolveStageWeatherProfile({ weatherMode: 'clear' });
  assert.deepEqual(clear, {
    kind: 'none',
    level: 'light',
    count: 0,
    size: 0,
    sizeNear: 0,
    sizeMid: 0,
    sizeFar: 0,
    speed: 0,
    opacity: 0,
    tilt: 0,
  });
});

test('profile enforces WX3 sizes, opacities, monotonic progression, wind tilt, and tier scaling', () => {
  for (const mode of ['rain', 'snow', 'wind', 'sleet'] as const) {
    const light = resolveStageWeatherProfile({
      weatherMode: mode,
      scenarioKey: mode === 'rain' ? 'drizzle' : undefined,
      currentPrecipitation: mode === 'snow' ? 0.2 : 0.4,
      currentSnowfall: 0.2,
      windSpeedMs: 3,
      tier: 'mid',
    });
    const medium = resolveStageWeatherProfile({
      weatherMode: mode,
      currentPrecipitation: mode === 'snow' ? 1.0 : 2.0,
      currentSnowfall: 1.0,
      windSpeedMs: 9,
      tier: 'mid',
    });
    const heavy = resolveStageWeatherProfile({
      weatherMode: mode,
      currentPrecipitation: mode === 'snow' ? 3.5 : 6.0,
      currentSnowfall: 3.5,
      windSpeedMs: 16,
      tier: 'mid',
    });

    assert.ok(light.count < medium.count && medium.count < heavy.count, `${mode} count progression`);
    assert.ok(light.sizeNear < medium.sizeNear && medium.sizeNear < heavy.sizeNear, `${mode} near size progression`);
    assert.ok(light.sizeMid < medium.sizeMid && medium.sizeMid < heavy.sizeMid, `${mode} mid size progression`);
    assert.ok(light.sizeFar < medium.sizeFar && medium.sizeFar < heavy.sizeFar, `${mode} far size progression`);
    assert.ok(light.speed < medium.speed && medium.speed < heavy.speed, `${mode} speed progression`);
    assert.ok(light.opacity < medium.opacity && medium.opacity < heavy.opacity, `${mode} opacity progression`);
    assert.equal(light.opacity, 0.7);
    assert.equal(medium.opacity, 0.85);
    assert.equal(heavy.opacity, 0.95);

    for (const key of ['kind', 'level', 'count', 'size', 'sizeNear', 'sizeMid', 'sizeFar', 'speed', 'opacity', 'tilt'] as const) {
      assert.ok(key in medium, `${mode} missing field ${key}`);
    }

    if (mode === 'rain') {
      assert.deepEqual([light.sizeFar, light.sizeMid, light.sizeNear], [12, 18, 26]);
      assert.deepEqual([medium.sizeFar, medium.sizeMid, medium.sizeNear], [16, 25, 36]);
      assert.deepEqual([heavy.sizeFar, heavy.sizeMid, heavy.sizeNear], [21, 33, 48]);
    }
    if (mode === 'snow') {
      assert.deepEqual([light.sizeFar, light.sizeMid, light.sizeNear], [2.6, 4.5, 7]);
      assert.deepEqual([medium.sizeFar, medium.sizeMid, medium.sizeNear], [3.2, 6, 9]);
      assert.deepEqual([heavy.sizeFar, heavy.sizeMid, heavy.sizeNear], [4, 7, 11]);
      assert.ok(heavy.sizeNear <= 11);
    }
    if (mode === 'wind') {
      assert.equal(light.sizeMid, 110);
      assert.equal(medium.sizeMid, 150);
      assert.equal(heavy.sizeMid, 190);
    }

    const lowTier = resolveStageWeatherProfile({ weatherMode: mode, tier: 'low' });
    const midTier = resolveStageWeatherProfile({ weatherMode: mode, tier: 'mid' });
    const highTier = resolveStageWeatherProfile({ weatherMode: mode, tier: 'high' });
    assert.ok(lowTier.count < midTier.count && midTier.count < highTier.count, `${mode} tier count scaling`);
  }

  assert.deepEqual(STAGE_DEPTH_OPACITY, { far: 0.62, mid: 0.85, near: 1.0 });

  // Wind leans both rain and snow visibly
  const calmRain = resolveStageWeatherProfile({ weatherMode: 'rain', windSpeedMs: 0 });
  const windyRain = resolveStageWeatherProfile({ weatherMode: 'rain', windSpeedMs: 14 });
  assert.ok(windyRain.tilt > calmRain.tilt + 0.2);

  const calmSnow = resolveStageWeatherProfile({ weatherMode: 'snow', windSpeedMs: 0 });
  const windySnow = resolveStageWeatherProfile({ weatherMode: 'snow', windSpeedMs: 14 });
  assert.ok(windySnow.tilt > calmSnow.tilt + 0.2);
});

test('projectPrecipOriginToScreen keeps >= 85% inside frame across 360x640, 393x640, 900x700 and hits visible count targets', () => {
  const viewports = [
    { w: 360, h: 640 },
    { w: 393, h: 640 },
    { w: 900, h: 700 },
  ] as const;

  const measureVisible = (
    count: number,
    aspect: number,
    mode: 'fall' | 'wind',
    tilt: number,
    timeSec: number,
    speed: number,
    onlyEven = false
  ) => {
    const seeds = generatePrecipSeeds(count).filter((s) => (!onlyEven ? true : !s.isSpeckSlot));
    let inside = 0;
    for (const s of seeds) {
      const p = projectPrecipOriginToScreen({
        normX: s.normX,
        normY: s.normY,
        z: s.z,
        aspect,
        mode,
        tilt,
        timeSec,
        speed: s.speed * speed,
      });
      if (p.inFrame) inside += 1;
    }
    return { inside, total: seeds.length, share: seeds.length > 0 ? inside / seeds.length : 0 };
  };

  for (const vp of viewports) {
    const aspect = vp.w / vp.h;
    const sampleFall = measureVisible(260, aspect, 'fall', 0.18, 1.25, 1.1);
    assert.ok(
      sampleFall.share >= 0.85,
      `${vp.w}x${vp.h} fall inside share ${(sampleFall.share * 100).toFixed(1)}% < 85%`
    );
    const sampleWind = measureVisible(40, aspect, 'wind', 0.04, 1.25, 1.15);
    assert.ok(
      sampleWind.share >= 0.85,
      `${vp.w}x${vp.h} wind inside share ${(sampleWind.share * 100).toFixed(1)}% < 85%`
    );
  }

  const aspect393 = 393 / 640;
  const rainTargets = [
    { precip: 0.4, min: 38, max: 52, lowMin: 26, lowMax: 38 },
    { precip: 2.0, min: 70, max: 90, lowMin: 48, lowMax: 64 },
    { precip: 6.0, min: 118, max: 144, lowMin: 80, lowMax: 102 },
  ] as const;
  let prevRainVis = 0;
  for (const t of rainTargets) {
    const mid = resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: t.precip, tier: 'mid' });
    const low = resolveStageWeatherProfile({ weatherMode: 'rain', currentPrecipitation: t.precip, tier: 'low' });
    const midVis = measureVisible(mid.count, aspect393, 'fall', mid.tilt, 1.25, mid.speed);
    const lowVis = measureVisible(low.count, aspect393, 'fall', low.tilt, 1.25, low.speed);
    assert.ok(midVis.inside >= t.min && midVis.inside <= t.max, `rain mid ${mid.level} visible ${midVis.inside}`);
    assert.ok(lowVis.inside >= t.lowMin && lowVis.inside <= t.lowMax, `rain low ${low.level} visible ${lowVis.inside}`);
    assert.ok(midVis.inside > prevRainVis);
    prevRainVis = midVis.inside;
  }

  const snowTargets = [
    { snowfall: 0.2, min: 38, max: 52, lowMin: 26, lowMax: 38 },
    { snowfall: 1.0, min: 66, max: 84, lowMin: 46, lowMax: 60 },
    { snowfall: 3.5, min: 108, max: 134, lowMin: 74, lowMax: 94 },
  ] as const;
  let prevSnowVis = 0;
  for (const t of snowTargets) {
    const mid = resolveStageWeatherProfile({ weatherMode: 'snow', currentSnowfall: t.snowfall, tier: 'mid' });
    const low = resolveStageWeatherProfile({ weatherMode: 'snow', currentSnowfall: t.snowfall, tier: 'low' });
    const midVis = measureVisible(mid.count, aspect393, 'fall', mid.tilt, 1.25, mid.speed);
    const lowVis = measureVisible(low.count, aspect393, 'fall', low.tilt, 1.25, low.speed);
    assert.ok(midVis.inside >= t.min && midVis.inside <= t.max, `snow mid ${mid.level} visible ${midVis.inside}`);
    assert.ok(lowVis.inside >= t.lowMin && lowVis.inside <= t.lowMax, `snow low ${low.level} visible ${lowVis.inside}`);
    assert.ok(midVis.inside > prevSnowVis);
    prevSnowVis = midVis.inside;
  }

  const windTargets = [
    { windSpeedMs: 3, minWisps: 6 },
    { windSpeedMs: 9, minWisps: 10 },
    { windSpeedMs: 16, minWisps: 16 },
  ] as const;
  for (const t of windTargets) {
    const mid = resolveStageWeatherProfile({ weatherMode: 'wind', windSpeedMs: t.windSpeedMs, tier: 'mid' });
    const low = resolveStageWeatherProfile({ weatherMode: 'wind', windSpeedMs: t.windSpeedMs, tier: 'low' });
    const midWisps = measureVisible(mid.count, aspect393, 'wind', mid.tilt, 1.25, mid.speed, true);
    const lowWisps = measureVisible(low.count, aspect393, 'wind', low.tilt, 1.25, low.speed, true);
    assert.ok(midWisps.inside >= t.minWisps, `wind mid ${mid.level} wisps ${midWisps.inside} < ${t.minWisps}`);
    assert.ok(lowWisps.inside >= t.minWisps, `wind low ${low.level} wisps ${lowWisps.inside} < ${t.minWisps}`);
  }
});

test('resolveWeatherDeviceTier and figure readability zones enforce budget, face <= 0.3, clothes <= 0.45', () => {
  assert.equal(resolveWeatherDeviceTier({ isSoftwareGl: true, hardwareConcurrency: 16, deviceMemory: 16 }), 'low');
  assert.equal(resolveWeatherDeviceTier({ hardwareConcurrency: 4, deviceMemory: 8 }), 'low');
  assert.equal(resolveWeatherDeviceTier({ hardwareConcurrency: 8, deviceMemory: 3 }), 'low');
  assert.equal(resolveWeatherDeviceTier({ hardwareConcurrency: 6, deviceMemory: 6 }), 'mid');
  assert.equal(resolveWeatherDeviceTier({}), 'mid');
  assert.equal(resolveWeatherDeviceTier({ hardwareConcurrency: 8, deviceMemory: 8 }), 'high');

  assert.ok(STAGE_FIGURE_WEATHER_OPACITY <= 0.45 && STAGE_FIGURE_WEATHER_OPACITY > 0);
  assert.ok(STAGE_FACE_WEATHER_OPACITY <= 0.3 && STAGE_FACE_WEATHER_OPACITY > 0);
  assert.ok(STAGE_CLOTHES_WEATHER_OPACITY <= 0.45 && STAGE_CLOTHES_WEATHER_OPACITY > 0);
  const zones = computeStageFigureZones(85.5);
  assert.ok(zones.faceRect.top >= 0 && zones.faceRect.bottom > zones.faceRect.top);
  assert.ok(zones.torsoRect.top >= zones.faceRect.bottom - 0.001);
  assert.ok(zones.torsoRect.bottom < 0.855);
  const figH = 0.855 - zones.faceRect.top;
  const faceShare = (zones.faceRect.bottom - zones.faceRect.top) / figH;
  assert.ok(Math.abs(faceShare - 0.2) < 0.02, `expected upper fifth face share, got ${faceShare}`);
});

test('buildGlassMaskSvgUrl punches transparent holes for text/icon boxes and omits empty masks', () => {
  assert.equal(buildGlassMaskSvgUrl(200, 50, []), undefined);
  assert.equal(buildGlassMaskSvgUrl(0, 50, [{ left: 2, top: 2, right: 10, bottom: 10 }]), undefined);
  const url = buildGlassMaskSvgUrl(280, 62, [
    { left: 10, top: 8, right: 54, bottom: 28 },
    { left: 12, top: 32, right: 52, bottom: 48 },
  ]);
  assert.ok(url);
  assert.match(url, /^url\("data:image\/svg\+xml,/);
  assert.match(url, /<mask id='m'>/);
  assert.match(url, /fill='black'/);
});

test('stage weather, theme-independent light colors, neutral floor reflection, reduced-motion, and glass masks are wired', () => {
  const stageSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/three/StudioThreeStageLayer.tsx'),
    'utf8'
  );
  assert.match(stageSrc, /FLOOR_REFLECTION_FRAG/);
  assert.match(stageSrc, /smoothstep\(0\.0, 0\.72, r\)/);
  assert.doesNotMatch(stageSrc, /floorMat\.color\.copy\(\s*isSunshower \? _targetBeamColor : p\.isOutdoor \? _targetSkyColor/);
  assert.match(stageSrc, /resolveStageWeatherProfile/);
  assert.match(stageSrc, /if \(isSoftwareGl \|\| prefersReduced\)/);
  assert.doesNotMatch(stageSrc, /precipUniforms\.uLightMode/);
  assert.doesNotMatch(stageSrc, /rippleUniforms\.uLightMode/);
  assert.match(stageSrc, /0xe6f0fb/);
  assert.match(stageSrc, /0xeef4fa/);

  const shaderSrc = fs.readFileSync(
    path.join(ROOT, 'src/three/studioWeatherShaders.ts'),
    'utf8'
  );
  assert.doesNotMatch(shaderSrc, /uLightMode/);
  assert.match(shaderSrc, /generatePrecipSeeds/);
  assert.match(shaderSrc, /uFaceOpacityScale/);
  assert.match(shaderSrc, /uClothesOpacityScale/);

  const canvasSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/WeatherCanvasOverlay.tsx'),
    'utf8'
  );
  assert.match(canvasSrc, /resolveStageWeatherProfile/);
  assert.match(canvasSrc, /computeStageFigureZones/);
  assert.match(canvasSrc, /destination-out/);
  assert.match(canvasSrc, /subscribeReducedMotion/);
  assert.match(canvasSrc, /rgba\(230, 240, 251,/);
  assert.match(canvasSrc, /rgba\(238, 244, 250,/);
  assert.match(canvasSrc, /rgba\(28, 38, 54,/);

  const reducedSrc = fs.readFileSync(
    path.join(ROOT, 'src/utils/reducedMotion.ts'),
    'utf8'
  );
  assert.match(reducedSrc, /prefers-reduced-motion: reduce/);

  for (const rel of [
    'src/components/ui/WeatherGlassDecorator.tsx',
    'src/components/ui/WeatherGlassThreeOverlay.tsx',
    'src/components/weather/WeatherGlassScissorOverlay.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /collectPaneMaskRects/, `${rel} must measure text/icon mask rects`);
  }
});
