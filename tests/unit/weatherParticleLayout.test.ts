import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  STAGE_FIGURE_WEATHER_OPACITY,
  buildGlassMaskSvgUrl,
  computeStageFigureZones,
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
    speed: 0,
    opacity: 0,
    tilt: 0,
  });
});

test('profile enforces phone particle sizes, monotonic intensity, wind tilt, and tier scaling', () => {
  for (const mode of ['rain', 'snow', 'wind', 'sleet'] as const) {
    const light = resolveStageWeatherProfile({ weatherMode: mode, scenarioKey: mode === 'rain' ? 'drizzle' : undefined, currentPrecipitation: mode === 'snow' ? 0.2 : 0.4, currentSnowfall: 0.2, windSpeedMs: 3, tier: 'mid' });
    const medium = resolveStageWeatherProfile({ weatherMode: mode, currentPrecipitation: mode === 'snow' ? 1.0 : 2.0, currentSnowfall: 1.0, windSpeedMs: 9, tier: 'mid' });
    const heavy = resolveStageWeatherProfile({ weatherMode: mode, currentPrecipitation: mode === 'snow' ? 3.5 : 6.0, currentSnowfall: 3.5, windSpeedMs: 16, tier: 'mid' });

    assert.ok(light.count < medium.count && medium.count < heavy.count, `${mode} count progression`);
    assert.ok(light.speed < medium.speed && medium.speed < heavy.speed, `${mode} speed progression`);
    assert.ok(light.opacity < medium.opacity && medium.opacity < heavy.opacity, `${mode} opacity progression`);

    for (const key of ['kind', 'level', 'count', 'size', 'speed', 'opacity', 'tilt'] as const) {
      assert.ok(key in medium, `${mode} missing field ${key}`);
    }

    if (mode === 'rain') {
      assert.ok(light.size >= 14 && heavy.size <= 28, `rain size out of 14..28px: ${light.size}, ${heavy.size}`);
    }
    if (mode === 'snow') {
      assert.ok(light.size >= 5 && heavy.size <= 8, `snow near size out of 5..8px: ${light.size}, ${heavy.size}`);
    }

    const lowTier = resolveStageWeatherProfile({ weatherMode: mode, tier: 'low' });
    const midTier = resolveStageWeatherProfile({ weatherMode: mode, tier: 'mid' });
    const highTier = resolveStageWeatherProfile({ weatherMode: mode, tier: 'high' });
    assert.ok(lowTier.count < midTier.count && midTier.count < highTier.count, `${mode} tier count scaling`);
  }

  // Wind leans both rain and snow visibly
  const calmRain = resolveStageWeatherProfile({ weatherMode: 'rain', windSpeedMs: 0 });
  const windyRain = resolveStageWeatherProfile({ weatherMode: 'rain', windSpeedMs: 14 });
  assert.ok(windyRain.tilt > calmRain.tilt + 0.2);

  const calmSnow = resolveStageWeatherProfile({ weatherMode: 'snow', windSpeedMs: 0 });
  const windySnow = resolveStageWeatherProfile({ weatherMode: 'snow', windSpeedMs: 14 });
  assert.ok(windySnow.tilt > calmSnow.tilt + 0.2);
});

test('resolveWeatherDeviceTier and figure readability zones enforce budget and <= 45% opacity', () => {
  assert.equal(resolveWeatherDeviceTier({ isSoftwareGl: true, hardwareConcurrency: 16, deviceMemory: 16 }), 'low');
  assert.equal(resolveWeatherDeviceTier({ hardwareConcurrency: 4, deviceMemory: 8 }), 'low');
  assert.equal(resolveWeatherDeviceTier({ hardwareConcurrency: 8, deviceMemory: 3 }), 'low');
  assert.equal(resolveWeatherDeviceTier({ hardwareConcurrency: 6, deviceMemory: 6 }), 'mid');
  assert.equal(resolveWeatherDeviceTier({}), 'mid');
  assert.equal(resolveWeatherDeviceTier({ hardwareConcurrency: 8, deviceMemory: 8 }), 'high');

  assert.ok(STAGE_FIGURE_WEATHER_OPACITY <= 0.45 && STAGE_FIGURE_WEATHER_OPACITY > 0);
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

test('stage weather, neutral floor reflection, reduced-motion, and glass masks are wired', () => {
  const stageSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/three/StudioThreeStageLayer.tsx'),
    'utf8'
  );
  assert.match(stageSrc, /FLOOR_REFLECTION_FRAG/);
  assert.match(stageSrc, /smoothstep\(0\.0, 0\.72, r\)/);
  assert.doesNotMatch(stageSrc, /floorMat\.color\.copy\(\s*isSunshower \? _targetBeamColor : p\.isOutdoor \? _targetSkyColor/);
  assert.match(stageSrc, /resolveStageWeatherProfile/);
  assert.match(stageSrc, /if \(isSoftwareGl \|\| prefersReduced\)/);

  const canvasSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/WeatherCanvasOverlay.tsx'),
    'utf8'
  );
  assert.match(canvasSrc, /resolveStageWeatherProfile/);
  assert.match(canvasSrc, /computeStageFigureZones/);
  assert.match(canvasSrc, /destination-out/);
  assert.match(canvasSrc, /prefers-reduced-motion: reduce/);

  for (const rel of [
    'src/components/ui/WeatherGlassDecorator.tsx',
    'src/components/ui/WeatherGlassThreeOverlay.tsx',
    'src/components/weather/WeatherGlassScissorOverlay.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /collectPaneMaskRects/, `${rel} must measure text/icon mask rects`);
  }
});
