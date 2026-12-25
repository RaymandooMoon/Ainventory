import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PREMIUM_FEATURE_KEYS } from '../../src/shared/premiumFeatures.js';
import * as air from '../../src/utils/airParticleKind.ts';
import * as canvas from '../../src/utils/weatherCanvasPolicy.ts';
import * as island from '../../src/components/weather/weatherIslandLayout.ts';
import * as lighting from '../../src/utils/stageLightingEngine.ts';
import * as live from '../../src/utils/liveWeatherClient.ts';
import * as particles from '../../src/utils/weatherParticleLayout.ts';
import * as shaders from '../../src/three/weatherGlassShaders.ts';
import * as sim from '../../src/utils/weatherSimulationEngine.ts';
import * as site from '../../src/site/useLiveLocalContext.ts';
import * as slice from '../../src/dev-hq/exec-slice/sliceWeatherMapping.ts';
import * as surface from '../../src/utils/weatherSurfaceTheme.ts';
import * as tod from '../../src/utils/tomorrowPromptPolicy.ts';
import * as winAtm from '../../src/dev-hq/exec-slice/windowAtmosphere.ts';

const dustAq = { pm10: 142, pm25: 54, dust: 118, grade: 'bad' as const };
const fineAq = { pm10: 91, pm25: 48, dust: 6, grade: 'bad' as const };
const sun = { sunrise: '2026-12-05T07:30:00+09:00', sunset: '2026-12-05T17:15:00+09:00' };
const dayMs = Date.parse('2026-12-05T13:00:00+09:00');
const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const recCtx = () => {
  const calls: [string, unknown[]][] = [];
  const g = { addColorStop: (...a: unknown[]) => calls.push(['stop', a]) };
  const ctx = new Proxy({}, { get: (_: object, k: string | symbol) => (...a: unknown[]) => (calls.push([String(k), a]), /Gradient$/.test(String(k)) ? g : undefined), set: (_: object, k: string | symbol, v: unknown) => (calls.push([`set:${String(k)}`, [v]]), true) });
  return { ctx: ctx as CanvasRenderingContext2D, calls };
};
const SURFACE_ROWS: [surface.LiveWeatherSurfaceInput, string, string, string, number][] = [
  [{ weatherCode: 80, currentPrecipitation: 1.2, isDay: true, directRadiation: 240, cloudCover: 45 }, 'sunshower', 'light', '여우비', 1],
  [{ weatherCode: 1, tempC: 14, isDay: true, cloudCover: 25, airQuality: dustAq }, 'yellow_dust', 'moderate', '황사', 3],
  [{ weatherCode: 63, currentPrecipitation: 2.4, isDay: true, cloudCover: 92, airQuality: dustAq }, 'rain', 'moderate', '황사비 · 비', 1],
  [{ weatherCode: 61, currentPrecipitation: 1.1, tempC: 1, isDay: true }, 'sleet_freezing', 'moderate', '진눈깨비', 1],
  [{ weatherCode: 73, tempC: -2, windSpeed: 8 }, 'snow', 'moderate', '눈', 2],
  [{ weatherCode: 45, tempC: 9, visibilityM: 700, isDay: true }, 'fog_mist', 'heavy', '안개', 4],
  [{ weatherCode: 95, currentPrecipitation: 0, hasLightning: true, isDay: false }, 'dry_lightning', 'heavy', '마른 번개', 6],
  [{ weatherCode: 65, currentPrecipitation: 9.2, windSpeed: 72, isDay: false }, 'typhoon', 'heavy', '태풍', 1],
  [{ weatherCode: 1, seismicMagnitude: 5.4 }, 'earthquake', 'heavy', '지진', 7],
];
test('table-driven weather, lighting, AQ, and shader classification', () => {
  for (const [input, expS, expSev, expKo, expMode] of SURFACE_ROWS) {
    const st = surface.classifyWeatherSurface(input);
    assert.deepEqual([st.surface, st.severity, st.labelKo], [expS, expSev, expKo]);
    assert.equal(shaders.resolveWeatherGlassShaderProfile(st).mode, expMode, expS);
  }
  assert.equal(surface.formatWeatherSurfaceBadge(surface.classifyWeatherSurface(SURFACE_ROWS[1][0]), 'ko'), '황사 · 14°C · PM10 142');
  assert.deepEqual(
    [SURFACE_ROWS[5][0], SURFACE_ROWS[4][0]].map(
      (input) => particles.selectWeatherParticleLayout(surface.classifyWeatherSurface(input)).aboveSeeds.length
    ),
    [0, 14]
  );
  const solar = lighting.computeSolarEphemeris({ timestampMs: new Date(2026, 4, 15, 13).getTime(), sunriseIso: '2026-05-15T05:20', sunsetIso: '2026-05-15T19:36' });
  const sunOpt = lighting.classifyOutdoorWeatherOptics({ scenarioKey: 'sunshower', weatherCode: 80, precipProb: 62 }, solar);
  const mudOpt = lighting.classifyOutdoorWeatherOptics({ scenarioKey: 'mud_rain', weatherCode: 61, precipProb: 75 }, solar);
  assert.deepEqual([sunOpt.regime, sunOpt.godRayStrength, sunOpt.rainSunGlint, mudOpt.mieScattering], ['sunshower', 0.92, 1, 0.86]);
  assert.deepEqual([sim.WEATHER_SIMULATION_PRESETS.length, sim.isRainLikeWeather('dry_lightning'), sim.hasLightningWeather('dry_lightning'), sim.isDisasterWeather('typhoon')], [13, false, true, true]);
});
test('triggers after-8PM tomorrow outfit prompt ONLY when generated today, hour >= 20, dayTarget === today, and shownCount < 3', () => {
  const base: tod.TomorrowOutfitPromptCheckInput = { hour: 20, todayDateStr: '2026-11-17', lastGeneratedDateStr: '2026-11-17', shownCount: 0, dayTarget: 'today' };
  const cases: [Partial<tod.TomorrowOutfitPromptCheckInput>, boolean][] = [[{}, true], [{ hour: 23, shownCount: 2 }, true], [{ shownCount: 3 }, false], [{ hour: 19.99 }, false], [{ lastGeneratedDateStr: '2026-11-16' }, false], [{ lastGeneratedDateStr: null }, false], [{ dayTarget: 'tomorrow' }, false]];
  for (const [patch, exp] of cases) assert.equal(tod.shouldShowTomorrowOutfitPrompt({ ...base, ...patch }), exp);
  const tue = new Date(2026, 10, 17, 20, 15, 0);
  assert.deepEqual([tod.resolveTimeOfDayPhase(tue, 5.49), tod.resolveTimeOfDayPhase(tue, 5.5), tod.resolveTimeOfDayPhase(tue, 17), tod.formatWeatherCapsuleDateTime(tue, 'today', 'ko')], ['night', 'sunrise', 'sunset', '오늘 11.17(화) 20:15']);
});
test('[UPM-STUDIO-02] clear/indoor weather and reduced motion keep canvas/motion off', () => {
  assert.equal(canvas.shouldMountWeatherCanvas('clear'), false);
  assert.equal(canvas.shouldMountWeatherCanvas(canvas.resolveOverlayWeather('snow', true)), false);
  assert.equal(canvas.resolveOverlayWeather('rain', true), 'clear');
  assert.equal(canvas.shouldMountWeatherCanvas(canvas.resolveOverlayWeather('rain', false)), true);
  assert.deepEqual([[false, true], [false, false], [true, false]].map(([r, t]) => canvas.shouldRenderWeatherOverlay({ canReturnToCharacter: r, threeStageAvailable: t })), [false, true, false]);
  assert.deepEqual(new sim.SeismicTremorController().step(0.03, true), { offsetX: 0, offsetY: 0, rotationDeg: 0, intensity: 0 });
  const drawBase = { solar: { day: 1, golden: 0, noir: 0 }, bounds: { x: 0, y: 0, w: 400, h: 300 }, stage: { ox: 0, oy: 0, drawW: 1000, drawH: 800, scale: 1 }, particles: [{ u: 0.3, v: 0.2, size: 1.5 }], nowMs: 1000, reducedMotion: false, lightningFlash: 1 };
  const [clear, storm, red] = [recCtx(), recCtx(), recCtx()];
  assert.deepEqual([winAtm.drawWindowAtmosphere(clear.ctx, { ...drawBase, weather: 'clear' }), clear.calls.length], [false, 0]);
  winAtm.drawWindowAtmosphere(storm.ctx, { ...drawBase, weather: 'thunderstorm', level: 3 });
  winAtm.drawWindowAtmosphere(red.ctx, { ...drawBase, weather: 'thunderstorm', level: 3, reducedMotion: true });
  const scr = (c: [string, unknown[]][]) => c.filter(([n, a]) => n === 'set:globalCompositeOperation' && a[0] === 'screen').length;
  assert.deepEqual([scr(storm.calls), scr(red.calls)], [1, 0]);
});
test('dynamic island geometry clamps and hint persistence', () => {
  assert.deepEqual(island.computeWeatherIslandGeometry({ top: 68, left: 74, width: 242, height: 36 }, 390, 844), { top: 68, left: 10, width: 370, maxHeight: 764, originXPct: 50, scaleX: 0.654, scaleY: 0.086 });
  assert.deepEqual(island.computeWeatherIslandGeometry({ top: 240, left: 200, width: 260, height: 36 }, 667, 375), { top: 195, left: 102, width: 456, maxHeight: 168, originXPct: 50, scaleX: 0.57, scaleY: 0.214 });
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.equal(island.hasSeenWeatherIslandHint(store), false);
  island.markWeatherIslandHintSeen(store);
  assert.equal(island.hasSeenWeatherIslandHint(store), true);

  const throwingStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(island.hasSeenWeatherIslandHint(throwingStorage), false);
  assert.doesNotThrow(() => island.markWeatherIslandHintSeen(throwingStorage));

  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const mockWin = {};
  Object.defineProperty(mockWin, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('SecurityError');
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: mockWin,
  });
  try {
    assert.equal(island.hasSeenWeatherIslandHint(), true);
    assert.doesNotThrow(() => island.markWeatherIslandHintSeen());
  } finally {
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
test('strictly gates Clean Glass Mode (turning off weather glass) to Pro and Admin users', () => {
  const [free, pro] = [{ role: 'member', isPremium: false }, { role: 'member', isPremium: true }];
  const gates: [surface.WeatherSurfaceEntitlementUser | null, boolean][] = [
    [null, false],
    [free, false],
    [{ role: 'guest', isSampleDemo: true }, false],
    [{ role: 'guest', isSampleDemo: true, isPremium: true }, false],
    [{ role: 'site_demo', isSiteDemo: true, isPremium: true }, false],
    [{ role: 'site_demo', isPremium: true }, false],
    [pro, true],
    [{ role: 'member', subscriptionTier: 'premium' }, true],
    [{ role: 'member', subscriptionTier: 'pro' }, true],
    [{ role: 'admin', isPremium: false }, true],
  ];
  for (const [u, exp] of gates) assert.equal(surface.canDisableWeatherGlass(u), exp);
  const rejected = surface.setWeatherGlassDisabled(true, free);
  assert.deepEqual([rejected.allowed, rejected.state.disabled], [false, false]);
  const disabled = surface.setWeatherGlassDisabled(true, pro);
  assert.deepEqual([disabled.allowed, disabled.state.disabled], [true, true]);
  assert.equal(surface.enforceWeatherGlassEntitlement(free).disabled, false);
  surface.setWeatherGlassDisabled(false, pro);
  surface.enforceWeatherGlassEntitlement(null);
});
test('ignores simulated studio scenarios so global glass strictly mirrors live weather', () => {
  const liveRain = surface.syncLiveWeatherSurface(
    {
      scenarioKey: 'live',
      isSimulated: false,
      weatherCode: 63,
      currentPrecipitation: 1.9,
      tempC: 11,
      isDay: true,
      cloudCover: 95,
      directRadiation: 10,
      cityName: '서울',
    },
    { force: true }
  );
  assert.equal(liveRain.surface, 'rain');

  surface.syncLiveWeatherSurface({
    scenarioKey: 'snowy_winter',
    isSimulated: true,
    weatherCode: 75,
    tempC: -4,
  });
  assert.equal(surface.getCurrentWeatherSurfaceState().surface, 'rain');
});
test('does not misclassify dry clear daylight with later-night daily precipProb as sunshower or rain, and ignores null AQ values', () => {
  assert.equal(live.parseOpenMeteoAirQualityPayload({ current: { pm10: null, pm2_5: null, dust: null } }), null);
  const dry = { weatherCode: 0, currentWeatherCode: 0, currentPrecipitation: 0, precipProb: 60, isRainy: true, isRaining: false, isDay: true, nowMs: dayMs };
  const clear = surface.classifyWeatherSurface({ ...dry, cloudCover: 10, directRadiation: 480 });
  assert.deepEqual([clear.surface, shaders.resolveWeatherGlassShaderProfile(clear).mode], ['clear_day', 0]);
  assert.equal(surface.classifyWeatherSurface({ ...dry, weatherCode: 1, currentWeatherCode: undefined, airQuality: dustAq }).surface, 'yellow_dust');
});
test('does not trigger evening golden_hour (노을빛) at 07:00 AM sunrise and explains active weather animation reasons', () => {
  const morning = surface.classifyWeatherSurface({ weatherCode: 1, isDay: true, ...sun, nowMs: Date.parse('2026-12-05T07:04:00+09:00') });
  const evening = surface.classifyWeatherSurface({ weatherCode: 0, isDay: true, ...sun, nowMs: Date.parse('2026-12-05T17:00:00+09:00') });
  assert.deepEqual([morning.surface, evening.surface, shaders.resolveWeatherGlassShaderProfile(evening).mode, surface.describeWeatherSurfaceReason(evening, 'ko', 'live').label], ['sunbreak', 'golden_hour', 5, '노을빛']);
  assert.match(surface.describeWeatherSurfaceReason(evening, 'ko', 'live').reason, /일몰/);
  assert.match(surface.describeWeatherSurfaceReason(evening, 'ko', 'rainy_cool').reason, /시뮬레이션/);
});
test('keeps the observation time on site restore until fresh weather arrives', async () => {
  const [fetchedAt, weather, stored] = [Date.now() - 10 * 60 * 1000, { currentWeatherCode: 75, dayTarget: 'today' }, new Map<string, string>()];
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    sessionStorage: { getItem: (k: string) => k === surface.SITE_WEATHER_SESSION_KEY ? JSON.stringify({ fetchedAt, weather }) : null },
    localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v) },
    dispatchEvent: () => true,
  } });
  try {
    await site.bootstrapSiteLiveWeatherSurface();
    assert.equal(JSON.parse(stored.get(surface.WEATHER_SURFACE_CACHE_KEY) ?? '{}').fetchedAt, fetchedAt);
    const before = Date.now();
    surface.syncLiveWeatherSurface(weather, { force: true });
    assert.ok(JSON.parse(stored.get(surface.WEATHER_SURFACE_CACHE_KEY) ?? '{}').fetchedAt >= before);
  } finally {
    if (prev) Object.defineProperty(globalThis, 'window', prev);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
test('calls ordinary bad air 미세먼지, not 황사', () => {
  assert.deepEqual([air.classifyAirParticles(fineAq), air.airParticleLabel('fine_dust'), slice.mapOpenMeteoToSliceWeather(0, fineAq)], ['fine_dust', '미세먼지', 'haze']);
  assert.deepEqual([slice.mapOpenMeteoToSliceWeather(1, dustAq), slice.mapOpenMeteoToSliceWeather(63, dustAq)], ['yellow_dust', 'rain']);
  const fine = surface.classifyWeatherSurface({ currentWeatherCode: 0, currentTemp: 0, airQuality: fineAq, nowMs: dayMs });
  assert.deepEqual([fine.labelKo, fine.airKind, surface.classifyWeatherSurface({ currentWeatherCode: 0, currentTemp: 12, condition: '황사', nowMs: dayMs }).airKind], ['미세먼지', 'fine_dust', 'yellow_dust']);
  assert.doesNotMatch(surface.formatWeatherSurfaceBadge(fine), /황사/);
});
test('a low modelled dust value is not overridden by a coarse PM ratio', () => {
  assert.deepEqual([air.classifyAirParticles({ dust: 12, pm10: 180, pm25: 40 }), air.classifyAirParticles({ pm10: 180, pm25: 40 })], ['fine_dust', 'yellow_dust']);
});
test('slice weather intensity edges and small-screen rain cap', () => {
  const edges: [number, slice.SliceWeatherMetrics, slice.SliceWeatherState][] = [
    [65, { precipitationMm: 2.9 }, { weather: 'rain', level: 1 }], [61, { precipitationMm: 3 }, { weather: 'rain', level: 2 }], [61, { precipitationMm: 15 }, { weather: 'rain', level: 3 }],
    [75, { snowfallCm: 0.9 }, { weather: 'snow', level: 1 }], [71, { snowfallCm: 1 }, { weather: 'snow', level: 2 }], [45, { visibilityM: 499 }, { weather: 'fog', level: 2 }],
    [45, { visibilityM: 1001 }, { weather: 'clear', level: null }], [0, { air: { pm10: 30, pm25: 15, dust: 2 } }, { weather: 'clear', level: null }], [0, { air: { pm10: 81, pm25: 10, dust: 2 } }, { weather: 'haze', level: 2 }],
    [0, { air: { dust: 100, pm10: 150 } }, { weather: 'yellow_dust', level: 1 }], [0, { air: { dust: 100, pm10: 800 } }, { weather: 'yellow_dust', level: 3 }], [61, { precipitationMm: 0.75, intervalSec: 900 }, { weather: 'rain', level: 2 }],
  ];
  for (const [c, m, exp] of edges) assert.deepEqual(slice.resolveSliceWeather(c, m), exp);
  assert.equal(winAtm.resolveRainStrokeCount(180, 3, { w: 150 }, { drawW: 590 }), 90);
  const invalidInterval = live.parseOpenMeteoForecastPayload(
    {
      current: { interval: 0, temperature_2m: 4, weather_code: 61, precipitation: 1 },
      daily: { time: ['2026-12-22'], temperature_2m_min: [1], temperature_2m_max: [6], weather_code: [61] },
    },
    { cityKey: 'seoul', cityName: '서울', lat: 37.56, lon: 126.97, dayTarget: 'today' }
  );
  assert.equal(invalidInterval?.currentIntervalSec, undefined);
});
test('keeps weather_glass_control, Worker CSP, entrypoint CSS, GLSL safety, and WebGL overlay bounds guarded', () => {
  assert.ok(PREMIUM_FEATURE_KEYS.includes('weather_glass_control'));
  const workerSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker/index.js'), 'utf8');
  assert.match(workerSrc, /https:\/\/air-quality-api\.open-meteo\.com/);

  // Regression guard: production /app and /app.html entrypoints must load weatherGlassSurface.css
  const appMainSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/app/main.tsx'), 'utf8');
  const embedMainSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/site/liveAppEmbed.tsx'), 'utf8');
  assert.match(appMainSrc, /weatherGlassSurface\.css/);
  assert.match(embedMainSrc, /weatherGlassSurface\.css/);

  const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const glassShaderSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/three/weatherGlassShaders.ts'), 'utf8');
  const studioShaderSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/three/studioWeatherShaders.ts'), 'utf8');
  for (const [name, rawSrc] of [
    ['weatherGlassShaders.ts', glassShaderSrc],
    ['studioWeatherShaders.ts', studioShaderSrc],
  ] as const) {
    const codeOnly = stripComments(rawSrc);
    assert.doesNotMatch(codeOnly, /\bpow\s*\(/, `${name} avoids pow() Metal NaN hazards`);
    assert.doesNotMatch(codeOnly, /\bround\s*\(/, `${name} avoids WebGL1-unsupported round()`);
    assert.doesNotMatch(
      codeOnly,
      /smoothstep\(\s*(?:1\.0|dropRadius[^,]*|rad|0\.35|dropY\s*\+)\s*,\s*(?:0\.0|0\.12|rad\s*\*\s*0\.25|dropY\s*-)/,
      `${name} avoids inverted smoothstep(hi, lo, x) GLSL ES / Metal UB`
    );
  }
  assert.match(glassShaderSrc, /cDist > 0\.001 \? atan\(cornerVec\.y, cornerVec\.x\) : 0\.0/);
  assert.match(studioShaderSrc, /r > 0\.0001 \? atan\(p\.y, p\.x\) : 0\.0/);

  const overlaySrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/ui/WeatherGlassThreeOverlay.tsx'), 'utf8');
  assert.match(overlaySrc, /setScissorTest\(true\)/);
  assert.match(overlaySrc, /webglcontextlost/);
  assert.match(overlaySrc, /isSoftwareWebGlContext/);
  assert.doesNotMatch(overlaySrc, /height:\s*'100vh'/);
  assert.match(overlaySrc, /canvasOriginY/);
  assert.match(overlaySrc, /drawingBufferHeight/);

  const hostSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/ui/WeatherGlassThreeHost.tsx'), 'utf8');
  assert.match(hostSrc, /SilentWeatherGlassBoundary/);
});
