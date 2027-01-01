import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { PREMIUM_FEATURE_CATALOG, PREMIUM_FEATURE_KEYS } from '../../src/shared/premiumFeatures.js';
import {
  buildOpenMeteoAirQualityUrl,
  parseOpenMeteoAirQualityPayload,
} from '../../src/utils/liveWeatherClient.ts';
import { selectWeatherParticleLayout } from '../../src/utils/weatherParticleLayout.ts';
import { bootstrapSiteLiveWeatherSurface } from '../../src/site/useLiveLocalContext.ts';
import {
  SITE_WEATHER_SESSION_KEY,
  WEATHER_SURFACE_CACHE_KEY,
  applyWeatherSurfaceDom,
  bootstrapLiveWeatherSurface,
  canDisableWeatherGlass,
  classifyWeatherSurface,
  describeWeatherSurfaceReason,
  enforceWeatherGlassEntitlement,
  formatWeatherSurfaceBadge,
  getCurrentWeatherSurfaceState,
  getWeatherGlassScope,
  previewScenarioWeatherSurface,
  resolveStudioWeatherSurface,
  resolveWeatherGlassSurface,
  setWeatherGlassDisabled,
  setWeatherGlassScope,
  simulateDisasterWeatherSurface,
  syncLiveWeatherSurface,
  weatherSurfaceUsesWebGlOverlay,
} from '../../src/utils/weatherSurfaceTheme.ts';
import { resolveAppGlassPreset } from '../../src/utils/weatherSimulationEngine.ts';

const ROOT = process.cwd();

describe('High-Precision 20-State Live Weather, Air Quality & Disaster Glass Surface Engine', () => {
  it('uses the current sun for live weather even when the saved day flag disagrees', () => {
    const paris = { latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris' };
    const nowMs = Date.parse('2026-03-29T12:00:00Z');
    const rain = classifyWeatherSurface({ ...paris, nowMs, weatherCode: 63, isDay: false });
    assert.equal(rain.timePhase, 'day');
    assert.equal(rain.surface, 'rain');
    assert.equal(rain.particles, 'rain-streaks');
    const night = classifyWeatherSurface({ ...paris, nowMs: Date.parse('2026-03-29T21:00Z'), isDay: true });
    assert.equal(night.surface, 'clear_night');
    assert.equal(night.timePhase, 'night');
    const preview = classifyWeatherSurface({ ...paris, nowMs, scenarioKey: 'clear_night', isDay: false });
    assert.equal(preview.surface, 'clear_night');
  });

  it('rechecks the clock when restoring cached weather across sunrise', async (t) => {
    const now = Date.parse('2026-03-29T05:40Z');
    const fetchedAt = now - 10 * 60_000;
    const input = {
      latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris',
      sunrise: '2026-03-29T07:36', nowMs: fetchedAt, isDay: false, weatherCode: 0,
    };
    t.mock.method(Date, 'now', () => now);
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: { getItem: (key: string) =>
          key === WEATHER_SURFACE_CACHE_KEY ? JSON.stringify({ fetchedAt, input }) : null },
        dispatchEvent: () => true,
      },
    });
    try {
      const restored = await bootstrapLiveWeatherSurface();
      assert.equal(restored.surface, 'clear_day');
      assert.equal(restored.updatedAt, now);
      assert.equal(previewScenarioWeatherSurface('live').timePhase, 'day');
    } finally {
      if (previous) Object.defineProperty(globalThis, 'window', previous);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('detects Sunshower (rain + daylight direct sunlight / partial clouds) with rainbow caustic accent', () => {
    const state = classifyWeatherSurface({
      weatherCode: 80,
      currentPrecipitation: 1.2,
      tempC: 16,
      isDay: true,
      directRadiation: 240,
      cloudCover: 45,
      cityName: '서울',
    });
    assert.equal(state.surface, 'sunshower');
    assert.equal(state.rim, 'rain-meniscus');
    assert.equal(state.veil, 'condensation-beads');
    assert.equal(state.particles, 'rain-streaks');
    assert.equal(state.accent, 'rainbow-caustic');
    assert.equal(state.labelKo, '여우비');
  });

  it('detects Yellow Dust / High Fine Dust from Open-Meteo Air Quality readings', () => {
    const aqUrl = buildOpenMeteoAirQualityUrl(37.5665, 126.978);
    assert.match(aqUrl, /^https:\/\/air-quality-api\.open-meteo\.com\/v1\/air-quality\?/);
    assert.match(aqUrl, /pm10,pm2_5,dust/);

    const aq = parseOpenMeteoAirQualityPayload({
      current: { pm10: 142, pm2_5: 54, dust: 118 },
    });
    assert.ok(aq);
    assert.equal(aq.grade, 'bad');

    const state = classifyWeatherSurface({
      weatherCode: 1,
      tempC: 14,
      isDay: true,
      cloudCover: 25,
      airQuality: aq,
    });
    assert.equal(state.surface, 'yellow_dust');
    assert.equal(state.rim, 'sand-dust');
    assert.equal(state.veil, 'mineral-grain');
    assert.equal(state.particles, 'sand-motes');
    assert.equal(state.dustOverlay, 'advisory');
    assert.match(formatWeatherSurfaceBadge(state, 'ko'), /PM10 142/);
  });

  it('composes Mud Rain compound state when Rain overlaps with Yellow Dust advisory', () => {
    const state = classifyWeatherSurface({
      weatherCode: 63,
      currentPrecipitation: 2.4,
      tempC: 13,
      isDay: true,
      cloudCover: 92,
      directRadiation: 15,
      airQuality: { pm10: 110, pm25: 42, dust: 95, grade: 'bad' },
    });
    assert.equal(state.surface, 'rain');
    assert.equal(state.dustOverlay, 'advisory');
    assert.equal(state.labelKo, '황사비 · 비');
    assert.equal(state.labelEn, 'Dust Rain');
  });

  it('distinguishes Drizzle, Rain (moderate/heavy), Thunderstorm, and Sleet accurately', () => {
    const drizzle = classifyWeatherSurface({
      weatherCode: 51,
      currentPrecipitation: 0.2,
      tempC: 12,
      isDay: true,
      cloudCover: 90,
      directRadiation: 10,
    });
    assert.equal(drizzle.surface, 'drizzle');
    assert.equal(drizzle.rim, 'dew-beads');
    assert.equal(drizzle.particles, 'drizzle-mist');

    const rain = classifyWeatherSurface({
      weatherCode: 63,
      currentPrecipitation: 1.8,
      tempC: 11,
      isDay: true,
      cloudCover: 95,
      directRadiation: 12,
    });
    assert.equal(rain.surface, 'rain');
    assert.equal(rain.severity, 'moderate');

    const heavyRain = classifyWeatherSurface({
      weatherCode: 65,
      currentPrecipitation: 4.2,
      tempC: 11,
      isDay: true,
      cloudCover: 100,
      directRadiation: 5,
    });
    assert.equal(heavyRain.surface, 'rain');
    assert.equal(heavyRain.severity, 'heavy');

    const thunder = classifyWeatherSurface({
      weatherCode: 95,
      currentPrecipitation: 6.5,
      windSpeed: 28,
      tempC: 19,
      isDay: false,
    });
    assert.equal(thunder.surface, 'thunderstorm');
    assert.equal(thunder.accent, 'lightning-glint');
    assert.equal(thunder.severity, 'heavy');

    const sleet = classifyWeatherSurface({
      weatherCode: 61,
      currentPrecipitation: 1.1,
      tempC: 1,
      isDay: true,
      cloudCover: 95,
    });
    assert.equal(sleet.surface, 'sleet_freezing');
    assert.equal(sleet.rim, 'sleet-mix');
    assert.equal(sleet.particles, 'sleet-mix');
  });

  it('distinguishes Snow, Blizzard/Coldwave, Morning Frost, Fog, Wind, Heatwave, Golden Hour, Sunbreak, Overcast, Clear Day, and Clear Night', () => {
    const snow = classifyWeatherSurface({ weatherCode: 73, tempC: -2, windSpeed: 8 });
    assert.equal(snow.surface, 'snow');
    assert.equal(snow.rim, 'snow-drift');
    assert.equal(snow.veil, 'frost-veins');
    assert.equal(snow.particles, 'snowflakes');

    const blizzard = classifyWeatherSurface({ weatherCode: 75, tempC: -8, windSpeed: 30 });
    assert.equal(blizzard.surface, 'blizzard_coldwave');
    assert.equal(blizzard.rim, 'ice-glaze');
    assert.equal(blizzard.particles, 'ice-diamonds');

    const frost = classifyWeatherSurface({ weatherCode: 0, tempC: 1, humidity: 84, isDay: true });
    assert.equal(frost.surface, 'frost_morning');
    assert.equal(frost.rim, 'frost-rime');

    const fog = classifyWeatherSurface({ weatherCode: 45, tempC: 9, visibilityM: 700, isDay: true });
    assert.equal(fog.surface, 'fog_mist');
    assert.equal(fog.severity, 'heavy');

    const wind = classifyWeatherSurface({ weatherCode: 1, tempC: 15, windSpeed: 27, isDay: true });
    assert.equal(wind.surface, 'wind_gale');
    assert.equal(wind.particles, 'wind-ribbons');

    const heat = classifyWeatherSurface({ weatherCode: 0, tempC: 34, isDay: true });
    assert.equal(heat.surface, 'heatwave');
    assert.equal(heat.accent, 'heat-shimmer');

    const sunsetMs = Date.parse('2026-12-05T17:15:00+09:00');
    const golden = classifyWeatherSurface({
      weatherCode: 0,
      tempC: 14,
      isDay: true,
      sunrise: '2026-12-05T07:30:00+09:00',
      sunset: '2026-12-05T17:15:00+09:00',
      nowMs: sunsetMs - 20 * 60 * 1000,
    });
    assert.equal(golden.surface, 'golden_hour');
    assert.equal(golden.rim, 'golden-horizon');
    assert.equal(golden.accent, 'sunbeam-sweep');

    const sunbreak = classifyWeatherSurface({
      weatherCode: 2,
      tempC: 18,
      cloudCover: 50,
      isDay: true,
      nowMs: Date.parse('2026-12-05T13:00:00+09:00'),
    });
    assert.equal(sunbreak.surface, 'sunbreak');

    const overcast = classifyWeatherSurface({
      weatherCode: 3,
      tempC: 15,
      cloudCover: 92,
      isDay: true,
      nowMs: Date.parse('2026-12-05T13:00:00+09:00'),
    });
    assert.equal(overcast.surface, 'cloudy_overcast');

    const clearDay = classifyWeatherSurface({
      weatherCode: 0,
      tempC: 20,
      cloudCover: 5,
      directRadiation: 620,
      isDay: true,
      nowMs: Date.parse('2026-12-05T13:00:00+09:00'),
    });
    assert.equal(clearDay.surface, 'clear_day');
    assert.equal(clearDay.severity, 'heavy');

    const clearNight = classifyWeatherSurface({
      weatherCode: 0,
      tempC: 8,
      cloudCover: 10,
      isDay: false,
      nowMs: Date.parse('2026-12-05T22:00:00+09:00'),
    });
    assert.equal(clearNight.surface, 'clear_night');
    assert.equal(clearNight.particles, 'night-stars');
  });

  it('strictly gates Clean Glass Mode (turning off weather glass) to Pro and Admin users', () => {
    assert.equal(canDisableWeatherGlass(null), false);
    assert.equal(canDisableWeatherGlass({ role: 'member', isPremium: false }), false);
    assert.equal(canDisableWeatherGlass({ role: 'guest', isSampleDemo: true }), false);
    assert.equal(canDisableWeatherGlass({ role: 'guest', isSampleDemo: true, isPremium: true }), false);
    assert.equal(canDisableWeatherGlass({ role: 'site_demo', isSiteDemo: true, isPremium: true }), false);
    assert.equal(canDisableWeatherGlass({ role: 'site_demo', isPremium: true }), false);
    assert.equal(canDisableWeatherGlass({ role: 'member', isPremium: true }), true);
    assert.equal(canDisableWeatherGlass({ role: 'member', subscriptionTier: 'premium' }), true);
    assert.equal(canDisableWeatherGlass({ role: 'member', subscriptionTier: 'pro' }), true);
    assert.equal(canDisableWeatherGlass({ role: 'admin', isPremium: false }), true);

    const freeUser = { role: 'member', isPremium: false };
    const proUser = { role: 'member', isPremium: true };

    // Free user cannot disable live weather glass
    const rejected = setWeatherGlassDisabled(true, freeUser);
    assert.equal(rejected.allowed, false);
    assert.equal(rejected.state.disabled, false);

    // Pro user can disable and re-enable
    const disabled = setWeatherGlassDisabled(true, proUser);
    assert.equal(disabled.allowed, true);
    assert.equal(disabled.state.disabled, true);

    // Downgrading / logging out automatically restores live weather glass ON
    const reverted = enforceWeatherGlassEntitlement(freeUser);
    assert.equal(reverted.disabled, false);

    // Clean up toggle back to ON
    setWeatherGlassDisabled(false, proUser);
    enforceWeatherGlassEntitlement(null);
  });

  it('does not misclassify dry clear daylight with later-night daily precipProb as sunshower or rain, and ignores null AQ values', () => {
    // Open-Meteo Air Quality null values must return null (not coerced to 0)
    assert.equal(
      parseOpenMeteoAirQualityPayload({ current: { pm10: null, pm2_5: null, dust: null } }),
      null
    );

    // Clear dry afternoon (code 0, precip 0) with 60% rain forecast later tonight must stay clear_day
    const drySunnyWithNightRainForecast = classifyWeatherSurface({
      weatherCode: 0,
      currentWeatherCode: 0,
      currentPrecipitation: 0,
      precipProb: 60,
      isRainy: true,
      isRaining: false,
      tempC: 18,
      cloudCover: 10,
      directRadiation: 480,
      isDay: true,
      nowMs: Date.parse('2026-12-05T13:00:00+09:00'),
    });
    assert.equal(drySunnyWithNightRainForecast.surface, 'clear_day');

    // Clear dry afternoon with dust alert + 60% rain forecast tonight must classify as yellow_dust, not rain
    const dryDustWithNightRain = classifyWeatherSurface({
      weatherCode: 1,
      currentPrecipitation: 0,
      precipProb: 60,
      isRainy: true,
      isRaining: false,
      tempC: 15,
      cloudCover: 20,
      isDay: true,
      airQuality: { pm10: 120, pm25: 48, dust: 105, grade: 'bad' },
    });
    assert.equal(dryDustWithNightRain.surface, 'yellow_dust');
  });

  it('ignores simulated studio scenarios so global glass strictly mirrors live weather', () => {
    const live = syncLiveWeatherSurface({
      scenarioKey: 'live',
      isSimulated: false,
      weatherCode: 63,
      currentPrecipitation: 1.9,
      tempC: 11,
      isDay: true,
      cloudCover: 95,
      directRadiation: 10,
      cityName: '서울',
    });
    assert.equal(live.surface, 'rain');

    // Simulated snow preview must NOT overwrite live global glass
    syncLiveWeatherSurface({
      scenarioKey: 'snowy_winter',
      isSimulated: true,
      weatherCode: 75,
      tempC: -4,
    });
    assert.equal(getCurrentWeatherSurfaceState().surface, 'rain');
  });

  it('routes all 5 rain states strictly inside glass panes and keeps app sleet quiet', () => {
    const rainStates = [
      classifyWeatherSurface({ weatherCode: 51, currentPrecipitation: 0.2, tempC: 12, isDay: true, cloudCover: 90, directRadiation: 10 }), // drizzle
      classifyWeatherSurface({ weatherCode: 63, currentPrecipitation: 1.8, tempC: 11, isDay: true, cloudCover: 95, directRadiation: 12 }), // rain
      classifyWeatherSurface({ weatherCode: 80, currentPrecipitation: 1.2, tempC: 16, isDay: true, cloudCover: 45, directRadiation: 240 }), // sunshower
      classifyWeatherSurface({ weatherCode: 95, currentPrecipitation: 6.5, windSpeed: 28, tempC: 19, isDay: false }), // thunderstorm
      classifyWeatherSurface({ weatherCode: 63, currentPrecipitation: 2.0, tempC: 13, isDay: true, cloudCover: 92, directRadiation: 10, airQuality: { pm10: 120, pm25: 45, dust: 100, grade: 'bad' } }), // mud rain
    ];
    const sleetState = classifyWeatherSurface({ weatherCode: 61, currentPrecipitation: 1.1, tempC: 1, isDay: true, cloudCover: 95 });

    for (const st of rainStates) {
      for (const compact of [false, true]) {
        const layout = selectWeatherParticleLayout(st, compact, false);
        assert.ok(layout.inGlassRainSeeds.length >= 5, `${st.surface} compact=${compact} needs >=5 streaks`);
        assert.ok(layout.windowDrops.length >= 4, `${st.surface} compact=${compact} needs >=4 drops`);

        const streakXs = layout.inGlassRainSeeds.map((s) => s.x);
        const dropXs = layout.windowDrops.map((d) => d.x);
        assert.ok(Math.min(...streakXs) <= 15 && Math.max(...streakXs) >= 85, `${st.surface} compact=${compact} streaks must span left-to-right`);
        assert.ok(Math.min(...dropXs) <= 15 && Math.max(...dropXs) >= 85, `${st.surface} compact=${compact} drops must span left-to-right`);
        assert.equal(layout.aboveSeeds.length, 0, `${st.surface} must have zero above-bar rain strip`);
      }
    }

    for (const compact of [false, true]) {
      const appSleetLayout = selectWeatherParticleLayout(sleetState, compact, false);
      assert.equal(appSleetLayout.aboveSeeds.length, 0, 'app sleet has no above-bar particles');
      assert.equal(appSleetLayout.inGlassRainSeeds.length, 0, 'app sleet has no rain streaks');
      assert.equal(appSleetLayout.windowDrops.length, 0, 'app sleet has no glass droplets');
    }

    setWeatherGlassScope('site');
    try {
      const siteSleet = selectWeatherParticleLayout(sleetState, false, false);
      assert.ok(siteSleet.aboveSeeds.length > 0, 'site sleet keeps above-bar snowflakes');
    } finally {
      setWeatherGlassScope('app');
    }

    // Pro Clean Glass OFF yields zero particles everywhere
    const disabledLayout = selectWeatherParticleLayout({ ...rainStates[1], disabled: true }, false, false);
    assert.equal(disabledLayout.aboveSeeds.length, 0);
    assert.equal(disabledLayout.inGlassRainSeeds.length, 0);
    assert.equal(disabledLayout.windowDrops.length, 0);
  });

  it('registers weather_glass_control in PREMIUM_FEATURE_CATALOG and keeps opacity CSS + Worker CSP synced', () => {
    assert.ok(PREMIUM_FEATURE_KEYS.includes('weather_glass_control'));
    const entry = PREMIUM_FEATURE_CATALOG.weather_glass_control;
    assert.ok(entry.titleKo.length > 0 && entry.titleEn.length > 0);
    assert.ok(entry.descKo.length > 0 && entry.descEn.length > 0);

    const css = fs.readFileSync(
      path.join(ROOT, 'src/styles/weatherGlassSurface.css'),
      'utf8'
    );
    assert.match(css, /--hig-nav-bg-opacity/);
    assert.match(css, /--site-ui-alpha/);
    assert.match(css, /prefers-reduced-motion:\s*reduce/);
    assert.match(css, /data-weather-disabled='true'/);
    assert.match(css, /data-weather-paused='true'/);
    assert.match(css, /\.ui-sheet-box/);
    assert.doesNotMatch(css, /\.hig-sheet-panel/);
    assert.match(css, /\.site-bottombar-tray/);
    assert.match(css, /\.store-check-entry-btn/);
    assert.match(css, /\.dfp-banner/);
    assert.match(css, /@keyframes wgInGlassRainFall/);
    assert.match(css, /@keyframes wgWindowDropSlide/);
    assert.match(css, /@keyframes wgTier2RainFlow/);
    assert.match(css, /@keyframes wgEarthquakeTremor/);
    assert.match(css, /seismic-crack/);
    assert.match(css, /fracture-rim/);
    assert.match(css, /\.wg-in-glass-rain/);
    assert.match(css, /\[data-theme='light'\] \.wg-ig-streak\.wg-ig-tone--dust/);
    assert.match(css, /\[data-theme='light'\] \.wg-ig-drop\.wg-ig-tone--sun/);
    assert.match(css, /\[data-theme='light'\] \.wg-ig-drop\.wg-ig-tone--dust/);
    assert.doesNotMatch(css, /\.wg-p-rain\b/);

    const decoratorSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ui/WeatherGlassDecorator.tsx'),
      'utf8'
    );
    assert.match(decoratorSrc, /data-wg-in-glass-rain="true"/);
    assert.match(decoratorSrc, /selectWeatherParticleLayout/);
    assert.doesNotMatch(decoratorSrc, /wg-rim-cap|wg-rim-svg|renderTopRimSvg/);

    const workerSrc = fs.readFileSync(path.join(ROOT, 'worker/index.js'), 'utf8');
    assert.match(workerSrc, /https:\/\/air-quality-api\.open-meteo\.com/);
  });

  it('classifies Dry Lightning, Typhoon, and Earthquake and supports disaster simulation + live restore', () => {
    // 1) Dry lightning (no rain, thunder/lightning on dry sky)
    const dryBolt = classifyWeatherSurface({
      weatherCode: 95,
      currentPrecipitation: 0,
      isRaining: false,
      hasLightning: true,
      tempC: 23,
      isDay: false,
      condition: '마른 번개',
    });
    assert.equal(dryBolt.surface, 'dry_lightning');
    assert.equal(dryBolt.particles, 'none');
    assert.equal(dryBolt.accent, 'lightning-glint');
    assert.equal(dryBolt.labelKo, '마른 번개');

    // 2) Typhoon (extreme wind or storm-force rain)
    const typhoon = classifyWeatherSurface({
      weatherCode: 65,
      currentPrecipitation: 9.2,
      windSpeed: 72,
      tempC: 21,
      isDay: false,
      condition: '태풍',
    });
    assert.equal(typhoon.surface, 'typhoon');
    assert.equal(typhoon.severity, 'heavy');
    assert.equal(typhoon.accent, 'lightning-glint');
    assert.equal(typhoon.labelKo, '태풍');

    // 3) Earthquake (seismic magnitude >= 3.5 or condition)
    const quake = classifyWeatherSurface({
      weatherCode: 1,
      tempC: 15,
      seismicMagnitude: 5.4,
      condition: '지진',
    });
    assert.equal(quake.surface, 'earthquake');
    assert.equal(quake.severity, 'heavy');
    assert.equal(quake.rim, 'fracture-rim');
    assert.equal(quake.veil, 'seismic-crack');
    assert.equal(quake.accent, 'seismic-tremor');

    // 4) Live weather sync -> disaster simulation -> clean restore to live weather
    const liveBaseline = syncLiveWeatherSurface({
      scenarioKey: 'live',
      isSimulated: false,
      weatherCode: 63,
      currentPrecipitation: 1.8,
      tempC: 12,
      isDay: true,
      cloudCover: 95,
      directRadiation: 10,
      cityName: '서울',
    });
    assert.equal(liveBaseline.surface, 'rain');

    assert.equal(simulateDisasterWeatherSurface('typhoon').surface, 'typhoon');
    assert.equal(simulateDisasterWeatherSurface('earthquake').surface, 'earthquake');
    assert.equal(simulateDisasterWeatherSurface('dry_lightning').surface, 'dry_lightning');
    assert.equal(simulateDisasterWeatherSurface(null).surface, 'rain');
  });

  it('maps all 20 weather & disaster states to Option B Three.js Scissor v2.0 uniforms and enforces Metal/WebGL GLSL safety + Studio 3D upgrade', async () => {
    const { resolveWeatherGlassShaderProfile } = await import(
      '../../src/three/weatherGlassShaders.ts'
    );

    const rain = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 63, currentPrecipitation: 2.0, tempC: 11, isDay: true, cloudCover: 95, directRadiation: 10 })
    );
    assert.equal(rain.mode, 1);
    assert.equal(rain.animate, true);
    assert.equal(rain.sunshower, 0);
    assert.equal(rain.typhoon, 0);

    const sunshower = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 80, currentPrecipitation: 1.2, tempC: 16, isDay: true, cloudCover: 45, directRadiation: 240 })
    );
    assert.equal(sunshower.mode, 1);
    assert.equal(sunshower.sunshower, 1);

    const thunder = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 95, currentPrecipitation: 6.5, windSpeed: 28, tempC: 19, isDay: false })
    );
    assert.equal(thunder.mode, 1);
    assert.equal(thunder.lightning, 1);

    const dryLightning = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 95, currentPrecipitation: 0, hasLightning: true, tempC: 22, isDay: false })
    );
    assert.equal(dryLightning.mode, 6);
    assert.equal(dryLightning.lightning, 1);
    assert.equal(dryLightning.animate, true);

    const typhoon = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 65, currentPrecipitation: 11.5, windSpeed: 76, tempC: 21, isDay: false })
    );
    assert.equal(typhoon.mode, 1);
    assert.equal(typhoon.typhoon, 1);
    assert.equal(typhoon.lightning, 1);

    const earthquake = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 1, tempC: 14, seismicMagnitude: 5.6 })
    );
    assert.equal(earthquake.mode, 7);
    assert.equal(earthquake.animate, true);

    // In default app scope, sleet, snow, coldwave, and frost all stay quiet overcast glass
    const appSleet = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 61, currentPrecipitation: 1.1, tempC: 1, isDay: true, cloudCover: 95 })
    );
    assert.equal(appSleet.mode, 0);
    assert.equal(appSleet.sleetFrost, 0);
    assert.equal(appSleet.animate, false);

    const appSnow = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 73, tempC: -2, windSpeed: 8 })
    );
    assert.equal(appSnow.mode, 0);
    assert.equal(appSnow.snowfall, 0);
    assert.equal(appSnow.animate, false);

    const appColdwave = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 75, tempC: -10, windSpeed: 30 })
    );
    assert.equal(appColdwave.mode, 0);
    assert.equal(appColdwave.snowfall, 0);
    assert.equal(appColdwave.animate, false);

    // In site scope (marketing homepage), icy weather keeps full frost/snow/sleet shader profiles
    setWeatherGlassScope('site');
    try {
      const sleet = resolveWeatherGlassShaderProfile(
        classifyWeatherSurface({ weatherCode: 61, currentPrecipitation: 1.1, tempC: 1, isDay: true, cloudCover: 95 })
      );
      assert.equal(sleet.mode, 1);
      assert.equal(sleet.sleetFrost, 1);

      const snow = resolveWeatherGlassShaderProfile(
        classifyWeatherSurface({ weatherCode: 73, tempC: -2, windSpeed: 8 })
      );
      assert.equal(snow.mode, 2);
      assert.equal(snow.snowfall, 1);
      assert.ok(snow.freezeDepth >= 1.0);

      const coldwave = resolveWeatherGlassShaderProfile(
        classifyWeatherSurface({ weatherCode: 75, tempC: -10, windSpeed: 30 })
      );
      assert.equal(coldwave.mode, 2);
      assert.equal(coldwave.snowfall, 1);
      assert.ok(coldwave.freezeDepth > 1.2);
    } finally {
      setWeatherGlassScope('app');
    }

    const dust = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 1, tempC: 14, isDay: true, cloudCover: 25, airQuality: { pm10: 142, pm25: 54, dust: 118, grade: 'bad' } })
    );
    assert.equal(dust.mode, 3);
    assert.equal(dust.dustOverlay, 1);

    const fog = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({ weatherCode: 45, tempC: 8, visibilityM: 600, isDay: true })
    );
    assert.equal(fog.mode, 4);

    const golden = resolveWeatherGlassShaderProfile(
      classifyWeatherSurface({
        weatherCode: 0,
        tempC: 14,
        isDay: true,
        sunrise: '2026-12-05T07:30:00+09:00',
        sunset: '2026-12-05T17:15:00+09:00',
        nowMs: Date.parse('2026-12-05T16:55:00+09:00'),
      })
    );
    assert.equal(golden.mode, 5);
    assert.ok(golden.intensity >= 1.2);

    const disabled = resolveWeatherGlassShaderProfile({
      ...classifyWeatherSurface({ weatherCode: 63, currentPrecipitation: 2.0, tempC: 11 }),
      disabled: true,
    });
    assert.equal(disabled.mode, 0);
    assert.equal(disabled.animate, false);

    // GLSL Metal / WebGL1-2 compatibility checks on stripped code (zero pow(), round(), inverted smoothstep, or unguarded atan)
    const stripComments = (code: string) =>
      code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    const glassShaderSrc = fs.readFileSync(
      path.join(ROOT, 'src/three/weatherGlassShaders.ts'),
      'utf8'
    );
    const studioShaderSrc = fs.readFileSync(
      path.join(ROOT, 'src/three/studioWeatherShaders.ts'),
      'utf8'
    );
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
    assert.match(glassShaderSrc, /sdRoundedBox4/);
    assert.match(glassShaderSrc, /stickSlip/);
    assert.match(glassShaderSrc, /evalIrregularLightning/);
    assert.match(glassShaderSrc, /evalSilkField/);
    assert.match(glassShaderSrc, /silkFluidWave/);
    assert.match(glassShaderSrc, /antigravityIceFrost/);
    assert.match(glassShaderSrc, /inGlassSnowLayer/);
    assert.match(glassShaderSrc, /meltingSlushLayer/);
    assert.match(glassShaderSrc, /evalSeismicBurst/);
    assert.match(glassShaderSrc, /glassFractureCracks/);
    assert.match(glassShaderSrc, /cDist > 0\.001 \? atan\(cornerVec\.y, cornerVec\.x\) : 0\.0/);
    // The stage weather shaders keep the same Metal rule: no undefined smoothstep or negative pow base.
    const stageWeatherSrc = fs.readFileSync(path.join(ROOT, 'src/stageWeather/stageWeatherGl.ts'), 'utf8');
    assert.doesNotMatch(stripComments(stageWeatherSrc), /smoothstep\(|pow\(\(/);

    // Verify Option B Scissor overlay safety guardrails, v2.0 uniforms & real modal backdrop occlusion
    const overlaySrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ui/WeatherGlassThreeOverlay.tsx'),
      'utf8'
    );
    assert.match(overlaySrc, /setScissorTest\(true\)/);
    assert.match(overlaySrc, /setScissor\(/);
    assert.match(overlaySrc, /webglcontextlost/);
    assert.match(overlaySrc, /isSoftwareWebGlContext/);
    assert.match(overlaySrc, /resolveTopmostVisibleBackdrop/);
    assert.match(overlaySrc, /uniforms\.uTyphoon\.value/);
    assert.match(overlaySrc, /uniforms\.uSnowfall\.value/);
    assert.match(overlaySrc, /uniforms\.uFreezeDepth\.value/);
    assert.match(overlaySrc, /\.weather-island-portal-root/);
    assert.match(overlaySrc, /\.ob-overlay/);
    assert.match(overlaySrc, /aria-modal="true"/);
    assert.doesNotMatch(overlaySrc, /\.weather-island-backdrop/);
    assert.doesNotMatch(overlaySrc, /\.ob-backdrop/);
    assert.doesNotMatch(overlaySrc, /height:\s*'100vh'/, 'WebGL scissor canvas must use inset:0 100% height, not 100vh, to prevent mobile Chrome vertical offset');
    assert.match(overlaySrc, /canvasOriginY/);
    assert.match(overlaySrc, /drawingBufferHeight/);

    const weatherCssSrc = fs.readFileSync(
      path.join(ROOT, 'src/styles/weatherGlassSurface.css'),
      'utf8'
    );
    assert.match(
      weatherCssSrc,
      /html\[data-weather-webgl='active'\]\s*:is\([\s\S]*?\.site-bottombar-tray[\s\S]*?\)::after/,
      'WebGL-rendered panes like .site-bottombar-tray must suppress duplicate Tier 2 CSS ::after when WebGL is active'
    );

    // Verify zero-three deferred host prevents eager Three.js download before First Paint
    const hostSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ui/WeatherGlassThreeHost.tsx'),
      'utf8'
    );
    assert.match(hostSrc, /scheduleIdleTask/);
    assert.match(hostSrc, /weatherSurfaceUsesWebGlOverlay/);
    assert.match(hostSrc, /SilentWeatherGlassBoundary/);

    // Verify StudioThreeStageLayer upgraded away from low-quality primitive rain rods & supports v2.0 weather/disaster modes
    const studioSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/three/StudioThreeStageLayer.tsx'),
      'utf8'
    );
    // Outdoor weather left the three.js scene for src/stageWeather; the room, its motes and the quake stay.
    assert.doesNotMatch(studioSrc, /Precip|Ripple|LightningFlash/);
    assert.match(studioSrc, /createStudioBokehMoteSystem/);
    assert.match(studioSrc, /evalStudioSeismicJitter/);
    assert.match(studioSrc, /subscribeWeatherSurface/);
    assert.doesNotMatch(studioSrc, /new THREE\.CylinderGeometry\(/);
    assert.doesNotMatch(studioSrc, /new THREE\.RingGeometry\(/);
    assert.doesNotMatch(studioSrc, /new THREE\.OctahedronGeometry\(/);
  });

  it('previews Weather Dynamic Island forecast dropdown scenarios on global glass and restores live weather on live', () => {
    const baseline = syncLiveWeatherSurface({
      scenarioKey: 'live',
      isSimulated: false,
      weatherCode: 3,
      tempC: 9,
      cloudCover: 90,
      isDay: true,
      cityName: '서울',
    });
    assert.equal(baseline.surface, 'cloudy_overcast');

    assert.equal(previewScenarioWeatherSurface('winter_cold').surface, 'blizzard_coldwave');
    assert.equal(previewScenarioWeatherSurface('rainy_cool').surface, 'rain');
    assert.equal(previewScenarioWeatherSurface('sunshower').surface, 'sunshower');
    assert.equal(previewScenarioWeatherSurface('thunderstorm').surface, 'thunderstorm');
    assert.equal(previewScenarioWeatherSurface('dry_lightning').surface, 'dry_lightning');
    assert.equal(previewScenarioWeatherSurface('typhoon').surface, 'typhoon');
    assert.equal(previewScenarioWeatherSurface('earthquake').surface, 'earthquake');
    assert.equal(previewScenarioWeatherSurface('mud_rain').surface, 'rain');
    assert.equal(previewScenarioWeatherSurface('mud_rain').dustOverlay, 'advisory');
    assert.equal(previewScenarioWeatherSurface('sleet_freezing').surface, 'sleet_freezing');
    assert.equal(previewScenarioWeatherSurface('snowy_winter').surface, 'snow');
    assert.equal(previewScenarioWeatherSurface('yellow_dust').surface, 'yellow_dust');
    assert.equal(previewScenarioWeatherSurface('fog_mist').surface, 'fog_mist');
    assert.equal(previewScenarioWeatherSurface('golden_hour').surface, 'golden_hour');
    assert.equal(previewScenarioWeatherSurface('windy_gale').surface, 'wind_gale');
    assert.equal(previewScenarioWeatherSurface('summer_heatwave').surface, 'heatwave');
    assert.equal(previewScenarioWeatherSurface('crisp_autumn').surface, 'clear_day');
    assert.equal(previewScenarioWeatherSurface('live').surface, 'cloudy_overcast');

    // Regression guard: production /app and /app.html entrypoints MUST load weatherGlassSurface.css
    const appMainSrc = fs.readFileSync(path.join(ROOT, 'src/app/main.tsx'), 'utf8');
    const embedMainSrc = fs.readFileSync(path.join(ROOT, 'src/site/liveAppEmbed.tsx'), 'utf8');
    assert.match(appMainSrc, /weatherGlassSurface\.css/);
    assert.match(embedMainSrc, /weatherGlassSurface\.css/);
  });

  it('does not trigger evening golden_hour (노을빛) at 07:00 AM sunrise and explains active weather animation reasons', async () => {
    const { describeWeatherSurfaceReason } = await import('../../src/utils/weatherSurfaceTheme.ts');
    const morning7am = classifyWeatherSurface({
      weatherCode: 1,
      isDay: true,
      tempC: 11,
      cloudCover: 20,
      sunrise: '2026-12-06T07:30:00+09:00',
      sunset: '2026-12-06T17:15:00+09:00',
      nowMs: Date.parse('2026-12-06T07:04:00+09:00'),
    });
    assert.notEqual(morning7am.surface, 'golden_hour');

    const eveningGolden = classifyWeatherSurface({
      weatherCode: 0,
      isDay: true,
      tempC: 11,
      cloudCover: 10,
      sunrise: '2026-12-06T07:30:00+09:00',
      sunset: '2026-12-06T17:15:00+09:00',
      nowMs: Date.parse('2026-12-06T17:00:00+09:00'),
    });
    assert.equal(eveningGolden.surface, 'golden_hour');

    const koReason = describeWeatherSurfaceReason(eveningGolden, 'ko', 'live');
    assert.equal(koReason.label, '노을빛');
    assert.match(koReason.reason, /일몰/);

    const simReason = describeWeatherSurfaceReason(eveningGolden, 'ko', 'rainy_cool');
    assert.match(simReason.reason, /시뮬레이션/);
  });

  it('keeps the observation time on site restore until fresh weather arrives', async () => {
    const fetchedAt = Date.now() - 10 * 60 * 1000;
    const weather = { currentWeatherCode: 75, dayTarget: 'today' };
    const stored = new Map<string, string>();
    const readTime = () =>
      (JSON.parse(stored.get(WEATHER_SURFACE_CACHE_KEY) ?? '{}') as { fetchedAt: number }).fetchedAt;
    const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        sessionStorage: {
          getItem: (key: string) =>
            key === SITE_WEATHER_SESSION_KEY ? JSON.stringify({ fetchedAt, weather }) : null,
        },
        localStorage: {
          getItem: (key: string) => stored.get(key) ?? null,
          setItem: (key: string, value: string) => stored.set(key, value),
        },
        dispatchEvent: () => true,
      },
    });
    try {
      await bootstrapSiteLiveWeatherSurface();
      assert.equal(readTime(), fetchedAt);
      const beforeFetch = Date.now();
      syncLiveWeatherSurface(weather, { force: true });
      assert.ok(readTime() >= beforeFetch);
    } finally {
      setWeatherGlassScope('app');
      if (prevWindowDescriptor) {
        Object.defineProperty(globalThis, 'window', prevWindowDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
    }
  });

  it('applies a faraway gps place immediately without carrying airQuality or directRadiation', () => {
    const placeA = syncLiveWeatherSurface(
      {
        scenarioKey: 'live',
        isSimulated: false,
        cityKey: 'gps',
        cityName: '서울',
        latitude: 37.5665,
        longitude: 126.978,
        weatherCode: 1,
        tempC: 14,
        isDay: true,
        cloudCover: 25,
        directRadiation: 320,
        airQuality: { pm10: 142, pm25: 54, dust: 118, grade: 'bad' },
      },
      { force: true }
    );
    assert.equal(placeA.surface, 'yellow_dust');
    assert.equal(placeA.pm10, 142);

    const placeB = syncLiveWeatherSurface({
      scenarioKey: 'live',
      isSimulated: false,
      cityKey: 'gps',
      cityName: '부산',
      latitude: 35.1796,
      longitude: 129.0756,
      weatherCode: 63,
      currentPrecipitation: 1.8,
      tempC: 12,
      isDay: true,
      cloudCover: 95,
    });
    assert.equal(placeB.surface, 'rain');
    assert.equal(placeB.cityName, '부산');
    assert.equal(placeB.dustOverlay, 'none');
    assert.equal(placeB.pm10, null);
    assert.equal(placeB.dustUgM3, null);
  });

  it('shares weather effects only for the current place and time, never for unread weather', (t) => {
    const now = Date.parse('2026-03-29T12:00Z');
    t.mock.method(Date, 'now', () => now);
    const paris = {
      latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris',
      cityKey: 'gps', scenarioKey: 'live', reading: 'live', weatherCode: 0, date: '2026-03-29',
    };
    const rain = syncLiveWeatherSurface({ ...paris, weatherCode: 63 }, { force: true, fetchedAt: now });
    assert.equal(resolveStudioWeatherSurface(paris, rain, now)?.particles, 'rain-streaks');
    const other = { ...paris, latitude: 37.5665, longitude: 126.978, timezone: 'Asia/Seoul' };
    assert.equal(resolveStudioWeatherSurface(other, rain, now)?.surface, 'clear_night');
    assert.equal(resolveStudioWeatherSurface(paris, rain, now + 16 * 60_000)?.surface, 'clear_day');
    assert.equal(resolveStudioWeatherSurface({ ...paris, dayTarget: 'tomorrow' }, rain, now)?.surface, 'clear_day');
    assert.equal(resolveStudioWeatherSurface({ ...paris, date: '2026-03-30' }, rain, now)?.surface, 'clear_day');
    for (const reading of ['pending', 'unavailable']) {
      assert.equal(resolveStudioWeatherSurface({ ...paris, reading }, rain, now), null);
    }
    assert.equal(resolveStudioWeatherSurface({ scenarioKey: 'rainy_cool' }, rain, now), rain);
    assert.equal(syncLiveWeatherSurface(paris).surface, 'rain');
    assert.equal(syncLiveWeatherSurface({ ...paris, longitude: 2.41 }).surface, 'clear_day');
  });

  it('keeps app scope quiet for icy weather while site scope keeps snow, frost, and sleet glass', () => {
    setWeatherGlassScope('app');
    assert.equal(getWeatherGlassScope(), 'app');

    const coldwave = classifyWeatherSurface({ weatherCode: 75, tempC: -8, windSpeed: 28 });
    const snow = classifyWeatherSurface({ weatherCode: 73, tempC: -2, windSpeed: 8 });
    const frost = classifyWeatherSurface({ weatherCode: 0, tempC: 1, humidity: 86, isDay: true });
    const sleet = classifyWeatherSurface({ weatherCode: 61, currentPrecipitation: 1.1, tempC: 1, isDay: true, cloudCover: 95 });

    // True weather metadata and text stay intact in app scope
    assert.equal(coldwave.surface, 'blizzard_coldwave');
    assert.equal(coldwave.tempC, -8);
    assert.equal(snow.surface, 'snow');
    assert.equal(frost.surface, 'frost_morning');
    assert.equal(sleet.surface, 'sleet_freezing');

    for (const icy of [coldwave, snow, frost]) {
      const glass = resolveWeatherGlassSurface(icy);
      assert.equal(glass.surface, 'cloudy_overcast');
      assert.equal(glass.rim, 'soft-matte');
      assert.equal(glass.veil, 'mist-halo');
      assert.equal(glass.particles, 'none');
      assert.equal(glass.accent, 'none');
      assert.equal(glass.tempC, icy.tempC);
      assert.equal(glass.labelKo, icy.labelKo);
      assert.equal(weatherSurfaceUsesWebGlOverlay(icy), false);

      const ko = describeWeatherSurfaceReason(icy, 'ko', 'live');
      assert.doesNotMatch(ko.reason, /한파 효과가 적용|눈송이 효과가 켜|서리 효과가 적용|빙결 효과가 켜/);
    }

    const appSleetGlass = resolveWeatherGlassSurface(sleet);
    assert.equal(appSleetGlass.surface, 'cloudy_overcast');
    assert.equal(appSleetGlass.rim, 'soft-matte');
    assert.equal(appSleetGlass.veil, 'mist-halo');
    assert.equal(appSleetGlass.particles, 'none');
    assert.equal(appSleetGlass.accent, 'none');
    assert.equal(weatherSurfaceUsesWebGlOverlay(sleet), false);
    assert.doesNotMatch(describeWeatherSurfaceReason(sleet, 'ko', 'live').reason, /빗방울|빙결 효과가 켜|서리 효과가 적용/);

    assert.equal(resolveAppGlassPreset('snow'), 'cloudy');
    assert.equal(resolveAppGlassPreset('coldwave'), 'cloudy');
    assert.equal(resolveAppGlassPreset('sleet'), 'cloudy');
    assert.equal(resolveAppGlassPreset('rain'), 'rain');

    setWeatherGlassScope('site');
    try {
      assert.equal(resolveWeatherGlassSurface(snow).surface, 'snow');
      assert.equal(resolveWeatherGlassSurface(coldwave).surface, 'blizzard_coldwave');
      assert.equal(resolveWeatherGlassSurface(sleet).surface, 'sleet_freezing');
      assert.equal(weatherSurfaceUsesWebGlOverlay(snow), true);
      assert.equal(weatherSurfaceUsesWebGlOverlay(coldwave), true);
      assert.equal(weatherSurfaceUsesWebGlOverlay(frost), true);
      assert.equal(resolveAppGlassPreset('snow'), 'snow');
      assert.equal(resolveAppGlassPreset('coldwave'), 'coldwave');
      assert.equal(resolveAppGlassPreset('sleet'), 'sleet');
    } finally {
      setWeatherGlassScope('app');
    }

    const css = fs.readFileSync(path.join(ROOT, 'src/styles/weatherGlassSurface.css'), 'utf8');
    assert.match(css, /html:not\(\[data-weather-glass-scope='site'\]\) :is\(\.wg-p-snow, \.wg-p-diamond\)/);
    assert.match(css, /html\[data-weather-glass-scope='site'\]\[data-weather-veil='frost-veins'\]/);
  });

  it('sets site scope before mount in site/main.tsx so snow keeps an icy surface on the homepage', () => {
    const siteEntry = fs.readFileSync(path.join(ROOT, 'src/site/main.tsx'), 'utf8');
    const scopeIdx = siteEntry.indexOf("setWeatherGlassScope('site')");
    const mountIdx = siteEntry.indexOf('mountReactRoot(');
    assert.ok(scopeIdx >= 0, "src/site/main.tsx must call setWeatherGlassScope('site')");
    assert.ok(mountIdx > scopeIdx, "setWeatherGlassScope('site') must run before mountReactRoot");

    const prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const dataset: Record<string, string> = {};
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        hidden: false,
        documentElement: { dataset },
        addEventListener: () => {},
      },
    });
    try {
      setWeatherGlassScope('site');
      applyWeatherSurfaceDom(
        classifyWeatherSurface({ weatherCode: 73, tempC: -2, windSpeed: 8 })
      );
      assert.equal(dataset.weatherGlassScope, 'site');
      assert.equal(dataset.weatherSurface, 'snow');
      assert.equal(dataset.weatherVeil, 'frost-veins');
      assert.equal(dataset.weatherParticles, 'snowflakes');
    } finally {
      setWeatherGlassScope('app');
      if (prevDocumentDescriptor) {
        Object.defineProperty(globalThis, 'document', prevDocumentDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'document');
      }
    }
  });
});
