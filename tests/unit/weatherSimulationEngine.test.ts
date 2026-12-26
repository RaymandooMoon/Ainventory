import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IrregularLightningController,
  SeismicTremorController,
  WEATHER_SIMULATION_PRESETS,
  generateLightningBoltSegments,
  getWeatherSimulationPreset,
  hasLightningWeather,
  isDisasterWeather,
  isRainLikeWeather,
  resolveAppGlassPreset,
  resolveWeatherGlassPreset,
} from '../../src/utils/weatherSimulationEngine.ts';
import {
  classifyOutdoorWeatherOptics,
  computeSolarEphemeris,
  resolveStageLightingFrame,
} from '../../src/utils/stageLightingEngine.ts';
import {
  getWeatherStageBadgeMeta,
  resolveEffectiveWeatherFromRaw,
} from '../../src/services/weatherPromptBuilder.ts';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('WEATHER_SIMULATION_PRESETS exposes all 13 canonical presets (11 weather + 2 disaster)', () => {
  assert.equal(WEATHER_SIMULATION_PRESETS.length, 13);
  const weatherPresets = WEATHER_SIMULATION_PRESETS.filter((p) => p.category === 'weather');
  const disasterPresets = WEATHER_SIMULATION_PRESETS.filter((p) => p.category === 'disaster');

  assert.equal(weatherPresets.length, 11);
  assert.equal(disasterPresets.length, 2);
  assert.deepEqual(
    disasterPresets.map((p) => p.glassPreset),
    ['typhoon', 'earthquake']
  );

  for (const preset of WEATHER_SIMULATION_PRESETS) {
    assert.equal(
      resolveWeatherGlassPreset(preset.effectiveWeather, preset.scenarioKey),
      preset.glassPreset
    );
    assert.equal(resolveWeatherGlassPreset(preset.effectiveWeather), preset.glassPreset);
    assert.equal(resolveWeatherGlassPreset(undefined, preset.scenarioKey), preset.glassPreset);
    assert.equal(getWeatherSimulationPreset(preset.scenarioKey)?.glassPreset, preset.glassPreset);

    const badgeKo = getWeatherStageBadgeMeta({ scenarioKey: preset.scenarioKey }, "ko");
    const badgeEn = getWeatherStageBadgeMeta({ scenarioKey: preset.scenarioKey }, "en");
    assert.equal(badgeKo.effectiveWeather, preset.effectiveWeather);
    assert.ok(badgeKo.weatherLabel.length > 0 && badgeEn.weatherLabel.length > 0);
  }
});

test('dry_lightning has zero rain while thunderstorm, sleet, sunshower, mud_rain, and typhoon are rain-like', () => {
  const dryLightning = getWeatherSimulationPreset('dry_lightning');
  const thunderstorm = getWeatherSimulationPreset('thunderstorm');
  const sleet = getWeatherSimulationPreset('sleet');

  assert.ok(dryLightning && thunderstorm && sleet);
  assert.equal(dryLightning.isRainy, false);
  assert.equal(thunderstorm.isRainy, true);
  assert.equal(sleet.isRainy, true);
  assert.equal(sleet.isSnowy, true);

  assert.equal(isRainLikeWeather('dry_lightning'), false);
  assert.equal(hasLightningWeather('dry_lightning'), true);
  assert.equal(isRainLikeWeather('thunderstorm'), true);
  assert.equal(hasLightningWeather('thunderstorm'), true);
  assert.equal(isRainLikeWeather('sunshower'), true);
  assert.equal(isRainLikeWeather('mud_rain'), true);
  assert.equal(isRainLikeWeather('sleet'), true);
  assert.equal(isRainLikeWeather('typhoon'), true);
  assert.equal(isRainLikeWeather('earthquake'), false);

  assert.equal(isDisasterWeather('typhoon'), true);
  assert.equal(isDisasterWeather('earthquake'), true);
  assert.equal(isDisasterWeather('thunderstorm'), false);

  assert.equal(
    resolveEffectiveWeatherFromRaw({
      scenarioKey: 'dry_lightning',
      condition: '마른 번개',
      isRainy: false,
      precipProb: 8,
    }),
    'dry_lightning'
  );
  assert.equal(
    resolveEffectiveWeatherFromRaw({
      scenarioKey: 'thunderstorm',
      condition: '천둥번개',
      isRainy: true,
      precipProb: 95,
    }),
    'thunderstorm'
  );
  assert.equal(resolveAppGlassPreset('sleet'), 'cloudy');
  assert.equal(resolveAppGlassPreset('snow'), 'cloudy');
  assert.equal(resolveAppGlassPreset('coldwave'), 'cloudy');
  assert.equal(resolveAppGlassPreset('rain'), 'rain');
  assert.match(sleet.descKo, /흐림/);
  assert.match(sleet.descEn, /overcast/i);
});

test('outdoor weather optics differentiate sunshower, mud_rain, sleet, dry_lightning, typhoon, and earthquake', () => {
  const middaySolar = computeSolarEphemeris({
    timestampMs: new Date(2026, 4, 15, 13, 0, 0).getTime(),
    sunriseIso: '2026-05-15T05:20',
    sunsetIso: '2026-05-15T19:36',
  });

  const sunshowerOptics = classifyOutdoorWeatherOptics(
    { scenarioKey: 'sunshower', weatherCode: 80, precipProb: 62 },
    middaySolar
  );
  const rainOptics = classifyOutdoorWeatherOptics(
    { scenarioKey: 'rainy_cool', weatherCode: 61, precipProb: 82 },
    middaySolar
  );
  assert.equal(sunshowerOptics.regime, 'sunshower');
  assert.ok(sunshowerOptics.godRayStrength >= 0.9);
  assert.equal(sunshowerOptics.rainSunGlint, 1);

  const sunshowerFrame = resolveStageLightingFrame({
    backgroundId: 's_palais_royal_outdoor',
    isOutdoor: true,
    weather: { scenarioKey: 'sunshower', weatherCode: 80, precipProb: 62 },
    timestampMs: middaySolar.timestampMs,
  });
  const rainFrame = resolveStageLightingFrame({
    backgroundId: 's_palais_royal_outdoor',
    isOutdoor: true,
    weather: { scenarioKey: 'rainy_cool', weatherCode: 61, precipProb: 82 },
    timestampMs: middaySolar.timestampMs,
  });
  assert.ok(
    sunshowerFrame.keyIntensity > rainFrame.keyIntensity,
    `Expected sunshower keyIntensity (${sunshowerFrame.keyIntensity}) > rain (${rainFrame.keyIntensity})`
  );
  assert.ok(sunshowerOptics.directRatio > rainOptics.directRatio);

  const mudRainOptics = classifyOutdoorWeatherOptics(
    { scenarioKey: 'mud_rain', weatherCode: 61, precipProb: 75 },
    middaySolar
  );
  assert.equal(mudRainOptics.regime, 'mud_rain');
  assert.ok(mudRainOptics.mieScattering >= 0.7);

  const sleetOptics = classifyOutdoorWeatherOptics(
    { scenarioKey: 'sleet', weatherCode: 68, precipProb: 85 },
    middaySolar
  );
  assert.equal(sleetOptics.regime, 'sleet');

  const dryBoltOptics = classifyOutdoorWeatherOptics(
    { scenarioKey: 'dry_lightning', weatherCode: 1, precipProb: 8 },
    middaySolar
  );
  assert.equal(dryBoltOptics.regime, 'dry_lightning');

  const typhoonOptics = classifyOutdoorWeatherOptics(
    { scenarioKey: 'typhoon', weatherCode: 99, windSpeed: 76, precipProb: 100 },
    middaySolar
  );
  assert.equal(typhoonOptics.regime, 'typhoon');

  const quakeOptics = classifyOutdoorWeatherOptics(
    { scenarioKey: 'earthquake', weatherCode: 2, precipProb: 5 },
    middaySolar
  );
  assert.equal(quakeOptics.regime, 'earthquake');
});

test('IrregularLightningController generates non-periodic strikes and valid branching bolt segments', () => {
  const rng = createSeededRng(42);
  const controller = new IrregularLightningController(rng, 0.2);

  const strikeTimes: number[] = [];
  let lastStrikeId = 0;
  let elapsed = 0;
  let maxFlash = 0;

  for (let i = 0; i < 600; i += 1) {
    const dt = 0.05;
    elapsed += dt;
    const frame = controller.step(dt, false);
    if (frame.flashIntensity > maxFlash) maxFlash = frame.flashIntensity;
    if (frame.strikeId > lastStrikeId) {
      lastStrikeId = frame.strikeId;
      strikeTimes.push(Number(elapsed.toFixed(2)));
      assert.ok(frame.segments.length >= 10, 'Expected multi-segment lightning bolt');
    }
  }

  assert.ok(strikeTimes.length >= 4, `Expected >=4 strikes in 30s, got ${strikeTimes.length}`);
  assert.ok(maxFlash > 0.8);

  const gaps = strikeTimes.slice(1).map((t, idx) => Number((t - strikeTimes[idx]).toFixed(2)));
  const uniqueGaps = new Set(gaps);
  assert.ok(uniqueGaps.size >= 2, `Expected non-periodic strike intervals, got ${gaps.join(', ')}`);

  const segments = generateLightningBoltSegments(0.5, 0.65, createSeededRng(7));
  assert.ok(segments.length >= 10);
  assert.ok(segments.some((s) => !s.isBranch));
  for (const seg of segments) {
    assert.ok(seg.x1 >= 0 && seg.x1 <= 1 && seg.x2 >= 0 && seg.x2 <= 1);
    assert.ok(seg.y1 >= 0 && seg.y1 <= 1 && seg.y2 >= 0 && seg.y2 <= 1);
    assert.ok(seg.width > 0);
  }
});

test('SeismicTremorController produces clamped offsets and zeroes out completely under reducedMotion', () => {
  const controller = new SeismicTremorController(createSeededRng(101));

  const reduced = controller.step(0.03, true);
  assert.deepEqual(reduced, { offsetX: 0, offsetY: 0, rotationDeg: 0, intensity: 0 });

  let sawMotion = false;
  for (let i = 0; i < 120; i += 1) {
    const frame = controller.step(0.03, false);
    assert.ok(Math.abs(frame.offsetX) <= 5.5);
    assert.ok(Math.abs(frame.offsetY) <= 4.0);
    assert.ok(Math.abs(frame.rotationDeg) <= 0.55);
    assert.ok(frame.intensity >= 0 && frame.intensity <= 1);
    if (Math.abs(frame.offsetX) > 0.2 || Math.abs(frame.offsetY) > 0.2) {
      sawMotion = true;
    }
  }
  assert.equal(sawMotion, true);
});
