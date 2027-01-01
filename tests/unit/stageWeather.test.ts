import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createFrameGovernor } from '../../src/stageWeather/frameGovernor.ts';
import { resolveStageWeatherScene } from '../../src/stageWeather/stageWeatherMapping.ts';
import { EFFECTIVE_WEATHER_MODES, resolveEffectiveWeatherFromRaw } from '../../src/services/weatherPromptBuilder.ts';
import { STAGE_BACKGROUNDS } from '../../src/utils/stageBackgroundCatalog.ts';
import {
  getStageBackgroundScene,
  projectSceneToStage,
  STAGE_BACKGROUND_SCENES,
  UNKNOWN_BACKGROUND_SCENE,
} from '../../src/utils/stageBackgroundScene.ts';
import { WEATHER_SIMULATION_PRESETS } from '../../src/utils/weatherSimulationEngine.ts';
import { classifyWeatherSurface, type LiveWeatherSurfaceInput } from '../../src/utils/weatherSurfaceTheme.ts';

const NOON = Date.parse('2027-01-01T03:00:00Z');

/** A live reading the way the app handles it: badge mode and detailed surface from the same numbers. */
function live(reading: LiveWeatherSurfaceInput) {
  const full = { scenarioKey: 'live', isDay: true, humidity: 50, ...reading };
  return resolveStageWeatherScene(
    resolveEffectiveWeatherFromRaw({ reading: 'live', ...full }),
    full,
    classifyWeatherSurface({ ...full, nowMs: NOON })
  );
}

describe('stage weather mapping', () => {
  it('gives every badge weather its own kind', () => {
    const expected: Record<string, string | null> = {
      clear: 'clear',
      cloudy: 'cloud',
      rain: 'rain',
      sunshower: 'rain',
      thunderstorm: 'thunder',
      dry_lightning: 'cloud',
      mud_rain: 'rain',
      sleet: 'sleet',
      snow: 'snow',
      wind: 'wind',
      heatwave: 'heat',
      coldwave: 'cold',
      typhoon: 'typhoon',
      earthquake: null,
    };
    for (const mode of EFFECTIVE_WEATHER_MODES) {
      assert.ok(mode in expected, `${mode} needs a decision`);
      assert.equal(resolveStageWeatherScene(mode)?.kind ?? null, expected[mode], mode);
    }
    assert.equal(resolveStageWeatherScene('yellow_dust')?.kind, 'dust');
    assert.equal(resolveStageWeatherScene('fog')?.kind, 'fog');
    assert.equal(resolveStageWeatherScene('dry_lightning')?.dryFlash, true);
    assert.equal(resolveStageWeatherScene('mud_rain')?.dusty, true);
  });

  it('maps every WMO code of a live reading', () => {
    const cases: readonly (readonly [number[], string, LiveWeatherSurfaceInput])[] = [
      [[0, 1, 2], 'clear', { cloudCover: 10 }],
      [[3], 'cloud', { cloudCover: 90 }],
      [[45, 48], 'fog', {}],
      [[51, 53, 55], 'rain', { currentPrecipitation: 0.3, cloudCover: 95 }],
      [[61, 63, 65, 80, 81, 82], 'rain', { currentPrecipitation: 1, cloudCover: 95 }],
      [[56, 57, 66, 67], 'sleet', { currentPrecipitation: 1, tempC: 0, cloudCover: 95 }],
      [[71, 73, 75, 77, 85, 86], 'snow', { currentPrecipitation: 1, tempC: -1, cloudCover: 95, isSnowy: true }],
      [[95, 96, 99], 'thunder', { currentPrecipitation: 5, cloudCover: 95 }],
    ];
    for (const [codes, kind, extra] of cases) {
      for (const weatherCode of codes) {
        const scene = live({ weatherCode, tempC: 12, windSpeed: 6, ...extra });
        assert.equal(scene?.kind, kind, `code ${weatherCode}`);
      }
    }
  });

  it('never turns bitter cold or dust into wind', () => {
    for (const windSpeed of [2, 14, 40]) {
      assert.equal(live({ weatherCode: 1, tempC: -11, feelsLike: -15, windSpeed })?.kind, 'cold');
    }
    assert.equal(live({ weatherCode: 75, tempC: -8, isSnowy: true, windSpeed: 5 })?.kind, 'snow');
    const dust = live({ weatherCode: 1, tempC: 14, windSpeed: 8, airQuality: { pm10: 400, pm25: 60, dust: 500 } });
    assert.equal(dust?.kind, 'dust');
  });

  it('keeps the strength in step with the words', () => {
    const of = (reading: LiveWeatherSurfaceInput) => {
      const scene = live(reading);
      return `${scene?.kind} ${scene?.level}`;
    };
    const rain = (currentPrecipitation: number, weatherCode = 61) =>
      of({ weatherCode, tempC: 12, windSpeed: 6, cloudCover: 95, currentPrecipitation });
    assert.deepEqual([rain(0.3), rain(1.5), rain(3.2), rain(1, 65)], ['rain 0', 'rain 1', 'rain 2', 'rain 2']);
    const wind = (windSpeed: number) => of({ weatherCode: 1, tempC: 12, windSpeed });
    assert.deepEqual([wind(26), wind(38)], ['wind 1', 'wind 2']);
    const cold = (tempC: number) => of({ weatherCode: 1, tempC, feelsLike: tempC - 1, windSpeed: 4 });
    assert.deepEqual([cold(-5), cold(-8), cold(-12)], ['cold 0', 'cold 1', 'cold 2']);
    const heat = (tempC: number) => of({ weatherCode: 1, tempC, windSpeed: 4 });
    assert.deepEqual([heat(32), heat(34), heat(36)], ['heat 0', 'heat 1', 'heat 2']);
    const fog = (visibilityM: number) => of({ weatherCode: 45, tempC: 8, visibilityM });
    assert.deepEqual([fog(5000), fog(1500), fog(400)], ['fog 0', 'fog 1', 'fog 2']);
    const snow = (weatherCode: number) =>
      of({ weatherCode, tempC: -1, isSnowy: true, currentPrecipitation: 0.5, windSpeed: 4 });
    assert.deepEqual([snow(71), snow(73), snow(75)], ['snow 0', 'snow 1', 'snow 2']);
  });

  it('follows the simulation menu, not the real sky', () => {
    const realSky = classifyWeatherSurface({ weatherCode: 75, tempC: -2, isSnowy: true, nowMs: NOON });
    for (const preset of WEATHER_SIMULATION_PRESETS) {
      const scene = resolveStageWeatherScene(preset.effectiveWeather, { ...preset }, realSky);
      assert.deepEqual(scene, resolveStageWeatherScene(preset.effectiveWeather, { ...preset }), preset.scenarioKey);
      if (preset.effectiveWeather === 'clear') assert.equal(scene?.kind, 'clear');
      if (preset.effectiveWeather === 'coldwave') assert.equal(scene?.kind, 'cold');
    }
  });
});

describe('stage background scenes', () => {
  it('measures every catalog picture', () => {
    assert.deepEqual(
      STAGE_BACKGROUNDS.map((b) => b.id).filter((id) => !STAGE_BACKGROUND_SCENES[id]),
      []
    );
    for (const [id, s] of Object.entries(STAGE_BACKGROUND_SCENES)) {
      assert.ok(s.horizonY < s.floorTop && s.floorTop < 0.75, id);
      assert.ok(s.vanishX > 0.3 && s.vanishX < 0.7 && Math.min(...s.floorHalf) > 0.2, id);
    }
    assert.equal(getStageBackgroundScene('my_own_photo'), UNKNOWN_BACKGROUND_SCENE);
  });

  it('carries the scene over to the stage', () => {
    const scene = getStageBackgroundScene('b_seoul_plaza_outdoor');
    const same = projectSceneToStage(scene, { x: 0, y: 0, w: 1, h: 1 }, 0.9);
    assert.ok(Math.abs(same.floorHalf[0] - scene.floorHalf[0]) < 1e-9);
    assert.equal(same.horizonY, scene.horizonY);
    const zoomed = projectSceneToStage(scene, { x: -0.25, y: -0.45, w: 1.5, h: 1.5 }, 0.9);
    assert.ok(Math.abs(zoomed.floorHalf[1] - scene.floorHalf[1] * 1.5) < 1e-9);
    assert.ok(Math.abs(zoomed.vanishX - (-0.25 + 1.5 * scene.vanishX)) < 1e-9);
    // A picture pushed up or down never puts the floor below the shoes.
    const odd = projectSceneToStage(scene, { x: 0, y: 0.6, w: 1, h: 1 }, 0.8);
    assert.ok(odd.floorTop < 0.8 && odd.horizonY < 0.8 && odd.floorHalf[0] > 0);
  });
});

describe('frame governor', () => {
  const feed = (g: ReturnType<typeof createFrameGovernor>, ms: number, seconds: number) => {
    const seen: string[] = [];
    for (let t = 0; t < seconds * 1000; t += ms) {
      const q = g.push(ms);
      if (q) seen.push(q);
    }
    return seen;
  };
  it('stays full at 60 fps and ignores pauses', () => {
    const g = createFrameGovernor();
    assert.deepEqual(feed(g, 16.7, 10), []);
    for (let i = 0; i < 50; i += 1) assert.equal(g.push(900), null);
    assert.equal(g.quality(), 'full');
  });
  it('steps down once per level and never back up', () => {
    const g = createFrameGovernor();
    assert.deepEqual(feed(g, 45, 12), ['lite', 'still']);
    assert.deepEqual(feed(g, 8, 10), []);
    assert.equal(g.quality(), 'still');
  });
  it('keeps a 30 fps screen moving on lite', () => {
    assert.deepEqual(feed(createFrameGovernor(), 33.4, 20), ['lite']);
  });
});
