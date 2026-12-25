import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  classifyUvLevel, classifyWeatherAlertDirective, estimateFeelsLikeTemp,
  mapGoogleConditionToWmo, normalizeGoogleWeatherResponses, sanitizeAuthorityUrl,
} from '../../server/googleWeatherService.js';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';
import { buildOutdoorPhotoFilterCss, resolveOutdoorCelestialFrame, resolveOutdoorSkyPhase } from '../../src/utils/outdoorCelestialSky.ts';
import {
  LIVE_WEATHER_OBSERVATION_TTL_MS,
  SNOW_INTRO_DAY_STORAGE_KEY,
  SNOW_SEASON_ALWAYS_UNTIL_MS,
  markSnowIntroPlayed,
  resolveSnowLevel,
  selectFreshCurrentWeatherObservation,
  shouldPlaySnowIntro,
  snowLevelFromWmo,
  type SnowIntroStorage,
} from '../../src/utils/snowSeason.ts';
import { normalizeEconomyState } from '../../src/utils/stageBackgroundCatalog.ts';
import { classifyOutdoorWeatherOptics, computeSolarEphemeris, resolveStageLightingFrame } from '../../src/utils/stageLightingEngine.ts';
import { classifyWeatherSurface } from '../../src/utils/weatherSurfaceTheme.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

const SEOUL = { latitude: 37.5665, longitude: 126.978 };
const NIGHT = new Date(2026, 10, 19, 22, 30, 0).getTime();
const SNOW_AT = SNOW_SEASON_ALWAYS_UNTIL_MS;
const r = (n: number, d = 3) => Number(n.toFixed(d));
const obs = (entries: Array<[unknown, unknown]>, now = SNOW_AT) =>
  selectFreshCurrentWeatherObservation(entries.map(([fetchedAt, data]) => ({ fetchedAt, data })), now);
const frame = (bg: string, ms: number, pct: number, isOutdoor = false, extra: Parameters<typeof resolveStageLightingFrame>[0] = {}) =>
  resolveStageLightingFrame({ backgroundId: bg, isOutdoor, timestampMs: ms, theme: 'dark', lightingPreset: 'auto', lightingIntensity: pct, weather: SEOUL, ...extra });

describe('Weather math, sky, lighting, and atmosphere', () => {
  it('sanitizeAuthorityUrl allows http/https and rejects javascript/data/invalid URLs', () => {
    const cases: Array<[string, string | null]> = [
      ['https://www.weather.go.kr/w/index.do', 'https://www.weather.go.kr/w/index.do'],
      ['http://example.com/alert', 'http://example.com/alert'], ['javascript:alert(1)', null],
      ['data:text/html,<script>alert(1)</script>', null], ['not-a-valid-url', null], ['', null],
    ];
    for (const [raw, exp] of cases) assert.equal(sanitizeAuthorityUrl(raw), exp);
    const withAlerts = normalizeGoogleWeatherResponses({
      currentPayload: { weatherCondition: { type: 'CLEAR' }, temperature: { degrees: 12 } },
      dailyPayload: {
        forecastDays: [
          {
            displayDate: { year: 2026, month: 4, day: 12 },
            minTemperature: { degrees: 7 },
            maxTemperature: { degrees: 15 },
          },
        ],
      },
      alertsPayload: {
        weatherAlerts: [
          {
            alertId: 'kma-wind-1',
            alertTitle: { text: '강풍주의보' },
            eventType: 'HIGH_WIND',
            severity: 'MODERATE',
            dataSource: { name: '기상청 (KMA)', authorityUri: 'https://www.weather.go.kr/' },
          },
          {
            alertId: 'unsafe-uri-alert',
            alertTitle: { text: '테스트 특보' },
            eventType: 'RAIN',
            severity: 'MINOR',
            dataSource: { name: 'Test Agency', authorityUri: 'javascript:alert(1)' },
          },
        ],
      },
      cityKey: 'seoul',
      cityName: '서울',
      lat: 37.5665,
      lon: 126.978,
      targetDateStr: '2026-04-12',
    });
    assert.equal(withAlerts?.alerts[0].dataSource?.authorityUri, 'https://www.weather.go.kr/');
    assert.equal(withAlerts?.alerts[1].dataSource?.authorityUri, null);
  });
  it('classifies UV, alerts, Google conditions, feels-like temp, and outdoor optics', () => {
    for (const [uv, exp] of [
      [-1, 'low'], [2, 'low'], [3, 'moderate'], [5, 'moderate'], [6, 'high'],
      [7, 'high'], [8, 'very_high'], [10, 'very_high'], [11, 'extreme'], [Number.NaN, 'low'],
    ] as const) assert.equal(classifyUvLevel(uv), exp);
    for (const [ev, title, exp] of [
      ['HEAVY_RAIN', '호우', 'rain_storm'], ['SNOWSTORM', '대설', 'snow_ice'],
      ['COLD_WAVE', '한파', 'cold_wind'], ['HEAT_ADVISORY', '폭염', 'extreme_heat'], ['FOG', '안개', 'advisory'],
    ] as const) assert.equal(classifyWeatherAlertDirective(ev, title), exp);
    for (const [cond, exp] of [
      ['HEAVY_RAIN', { code: 65, ko: '강한 비' }], ['SNOW', { code: 73, ko: '눈' }],
      ['PARTLY_CLOUDY', { code: 2, ko: '구름 많음' }], ['CLEAR', { code: 0, ko: '맑음' }], ['', null],
    ] as const) assert.deepEqual(mapGoogleConditionToWmo(cond), exp);
    for (const [inp, exp] of [
      [{ tempC: 5, windSpeedKmh: 30, humidity: 45 }, 0], [{ tempC: 5, windSpeedKmh: 4.8, humidity: 45 }, 5],
      [{ tempC: 15, windSpeedKmh: 26, humidity: 50 }, 13], [{ tempC: 32, windSpeedKmh: 6, humidity: 75 }, 35],
      [{ tempC: 20, windSpeedKmh: 8, humidity: 50 }, 20], [{ tempC: Number.NaN }, null],
    ] as const) assert.equal(estimateFeelsLikeTemp(inp), exp);
    const midday = computeSolarEphemeris({ timestampMs: new Date(2026, 4, 10, 13, 0).getTime(), sunriseIso: '2026-05-10T05:25', sunsetIso: '2026-05-10T19:32' });
    for (const [w, regime, diffuse] of [
      [{ weatherCode: 3, cloudCover: 88, directRadiation: 70, diffuseRadiation: 240 }, 'bright_overcast', 0.95],
      [{ weatherCode: 45, visibilityM: 1800, condition: '안개' }, 'bright_fog', 0.88],
      [{ weatherCode: 80, precipProb: 65, cloudCover: 48, directRadiation: 310, condition: '여우비' }, 'sunshower', 0.58],
    ] as const) {
      const got = classifyOutdoorWeatherOptics(w, midday);
      assert.deepEqual([got.regime, got.diffuseRatio], [regime, diffuse]);
    }
  });
  it('holds level 3 until 2027-01-01 23:59:59 KST and switches to WMO at 2027-01-02T00:00:00+09:00', () => {
    assert.equal(SNOW_AT, Date.parse('2027-01-02T00:00:00+09:00'));
    for (const c of [0, null, undefined, 71]) assert.equal(resolveSnowLevel({ nowMs: SNOW_AT - 1000, weatherCode: c }), 3);
    for (const [c, exp] of [
      [0, 0], [null, 0], [undefined, 0], [71, 1], [77, 1], [85, 1], [73, 2], [75, 3], [86, 3],
    ] as const) assert.equal(resolveSnowLevel({ nowMs: SNOW_AT, weatherCode: c }), exp);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 67, 70, 72, 74, 76, 84, 87, 99]) assert.equal(snowLevelFromWmo(bad), 0);
  });
  it('requires a current code even when current measurements accompany a snowy forecast', () => {
    for (const weather_code of [undefined, null, 73]) {
      const data = parseOpenMeteoForecastPayload(
        { daily: { time: ['2027-01-02'], temperature_2m_min: [-5], temperature_2m_max: [1], weather_code: [75] }, current: { temperature_2m: -2, weather_code } },
        { cityKey: 'seoul', cityName: 'Seoul', lat: 37.5, lon: 127, dayTarget: 'today' }
      );
      assert.equal(obs([[SNOW_AT, data]])?.weatherCode ?? null, weather_code ?? null);
    }
    assert.equal(obs([[SNOW_AT, { weatherProvider: 'google_weather', weatherCode: 73, currentTemp: -2 }]]), null);
    const gSnow = normalizeGoogleWeatherResponses({
      currentPayload: { weatherCondition: { type: 'SNOW' }, temperature: { degrees: -2 } },
      dailyPayload: { forecastDays: [{ displayDate: { year: 2027, month: 1, day: 2 }, minTemperature: { degrees: -4 }, maxTemperature: { degrees: 1 } }] },
      alertsPayload: null, cityKey: 'seoul', cityName: 'Seoul', lat: 37.5, lon: 127, targetDateStr: '2027-01-02',
    });
    assert.equal(obs([[SNOW_AT, gSnow]])?.weatherCode, 73);
  });
  it('rejects stale, undated, simulated, and daily forecast weather records', () => {
    const now = SNOW_AT + 3_600_000, fresh = now - 3 * 60_000, ttlAt = now - LIVE_WEATHER_OBSERVATION_TTL_MS;
    const rec = { dayTarget: 'today', currentWeatherCode: 75 };
    const picked = obs([[now - 600_000, { dayTarget: 'today', currentWeatherCode: 0, weatherCode: 75 }], [fresh, rec]], now);
    assert.deepEqual(picked, { weatherCode: 75, fetchedAt: fresh, expiresAt: fresh + LIVE_WEATHER_OBSERVATION_TTL_MS });
    assert.equal(obs([[ttlAt, { dayTarget: 'today', currentWeatherCode: 71 }]], now)?.weatherCode, 71);
    for (const t of [ttlAt - 1, undefined, null, 0, Number.NaN, String(fresh)]) assert.equal(obs([[t, rec]], now), null);
    for (const data of [
      { dayTarget: 'tomorrow', weatherCode: 75 }, { dayTarget: 'today', weatherCode: 75, precipProb: 80 },
      { dayTarget: 'today', scenarioKey: 'snowy_winter', isSimulated: true, currentWeatherCode: 75 },
      { dayTarget: 'today', fallbackUsed: true, currentWeatherCode: 75 },
    ]) assert.equal(obs([[fresh, data]], now), null);
  });
  it('syncs 16:50 Seoul winter golden hour to sunset sky + setting sun on Seoul Plaza (fixes day/sunset desync)', () => {
    const t = new Date(2026, 11, 6, 16, 50, 0).getTime();
    const sun = { sunrise: '2026-12-06T07:32', sunset: '2026-12-06T17:15' };
    const solar = computeSolarEphemeris({ timestampMs: t, ...SEOUL, sunriseIso: sun.sunrise, sunsetIso: sun.sunset });
    const gs = classifyWeatherSurface({
      weatherCode: 0, tempC: 12, isDay: true, sunrise: '2026-12-06T07:32:00+09:00',
      sunset: '2026-12-06T17:15:00+09:00', nowMs: Date.parse('2026-12-06T16:50:00+09:00'),
    });
    const phase = resolveOutdoorSkyPhase({ scenarioKey: 'live', weatherSurface: gs, solar, clockNowMs: t });
    const f = resolveOutdoorCelestialFrame({ backgroundId: 'b_seoul_plaza_outdoor', phase, solar, opticalRegime: 'clear', weatherSurface: gs, clockNowMs: t });
    assert.deepEqual(
      [gs.surface, phase, f.body, f.sunsetIntensity, f.bodyVisibility, f.starOpacity],
      ['golden_hour', 'sunset', 'sun', 1, 1, 0]
    );
    assert.deepEqual([r(f.xPct, 2), r(f.yPct, 2)], [69.55, 29.47]);
    assert.equal(
      buildOutdoorPhotoFilterCss({ phase: 'sunset', baseBrightness: 0.86, isDark: true, isCyberNeon: false }),
      'brightness(0.722) contrast(1.07) saturate(1.24) sepia(0.32) hue-rotate(-14deg)'
    );
    const lit = frame('b_seoul_plaza_outdoor', t, 100, true, { weather: { weatherCode: 0, ...sun }, todOverride: 'sunset' });
    assert.deepEqual([lit.fixtureOnFactor, r(lit.characterRelightStrength, 2)], [0, 0.36]);
  });
  it('zero-continuous dimming across 0%..5%..50%..100% eliminates low-end floor jump, keeps 100% refined, and scales cast shadow cleanly', () => {
    const frames = [0, 5, 25, 50, 75, 100].map((pct) => frame('b_seoul_cafe_terrace', NIGHT, pct));
    const [f0, f5, , f50, , f100] = frames;
    assert.deepEqual([f0.fixtureOnFactor, f0.floorPoolStrength, f0.nightFixtureGlowCss, f0.castShadowScale, f0.contactAoScale, f0.characterAmbientBrightness], [0, 0, 'none', 0, 0.42, 0.84]);
    assert.deepEqual([f100.fixtureOnFactor, r(f100.floorPoolStrength), f100.castShadowScale, r(f100.contactAoScale), r(f100.characterAmbientBrightness), f100.keyIntensity], [0.98, 0.752, 0.96, 1, 1.18, 3.6]);
    assert.ok(f5.fixtureOnFactor > 0 && f5.fixtureOnFactor < f100.fixtureOnFactor * 0.1);
    assert.ok(f50.fixtureOnFactor > f100.fixtureOnFactor * 0.4 && f50.fixtureOnFactor < f100.fixtureOnFactor * 0.6);
    assert.deepEqual([f50.beamVisible, f50.hazeVisible], [true, true]);
    for (let i = 1; i < frames.length; i += 1) {
      assert.ok(frames[i].fixtureOnFactor > frames[i - 1].fixtureOnFactor);
      assert.ok(frames[i].castShadowScale > frames[i - 1].castShadowScale && frames[i].keyIntensity > frames[i - 1].keyIntensity);
    }
    for (const f of frames) {
      assert.deepEqual([f.keyPosX, f.keyPosY, f.keyPosZ, f.shadowOffsetX, f.shadowStretchZ], [f100.keyPosX, f100.keyPosY, f100.keyPosZ, f100.shadowOffsetX, f100.shadowStretchZ]);
    }
  });
  it('plays snow intro once per day and fails closed on null or throwing storage', () => {
    const data = new Map<string, string>();
    const storage: SnowIntroStorage = {
      getItem: (key) => (data.has(key) ? (data.get(key) ?? null) : null),
      setItem: (key, value) => {
        data.set(key, value);
      },
    };
    const morning = new Date(2026, 11, 24, 8, 30, 0).getTime();
    const lateSameDay = new Date(2026, 11, 24, 23, 59, 59).getTime();
    const nextDay = new Date(2026, 11, 25, 0, 0, 1).getTime();

    assert.equal(shouldPlaySnowIntro(storage, morning), true);
    markSnowIntroPlayed(storage, morning);
    assert.equal(data.get(SNOW_INTRO_DAY_STORAGE_KEY), '2026-12-24');
    assert.equal(shouldPlaySnowIntro(storage, morning), false);
    assert.equal(shouldPlaySnowIntro(storage, lateSameDay), false);
    assert.equal(shouldPlaySnowIntro(storage, nextDay), true);

    const throwing: SnowIntroStorage = {
      getItem() {
        throw new Error('storage disabled');
      },
      setItem() {
        throw new Error('storage quota exceeded');
      },
    };
    assert.equal(shouldPlaySnowIntro(throwing, morning), false);
    assert.doesNotThrow(() => markSnowIntroPlayed(throwing, morning));
    assert.equal(shouldPlaySnowIntro(null, morning), false);
    assert.doesNotThrow(() => markSnowIntroPlayed(null, morning));
  });
  it('clamps legacy lighting intensity, keeps Open-Meteo timeout >= 5000ms, and bypasses stale weather cache', () => {
    assert.equal(normalizeEconomyState({}).lightingIntensity, 100);
    assert.equal(
      normalizeEconomyState({ lightingPreset: 'golden_amber', lightingIntensity: 260 }).lightingIntensity,
      100
    );

    const engineSrc = fs.readFileSync(path.join(REPO_ROOT, 'server/engine.js'), 'utf8');
    const timeoutMatch = engineSrc.match(/OPEN_METEO_TIMEOUT_MS\s*=\s*(\d+)/);
    assert.ok(timeoutMatch && Number(timeoutMatch[1]) >= 5000);
    assert.match(engineSrc, /current=[^`]*temperature_2m/);

    const apiSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/utils/api.ts'), 'utf8');
    assert.match(apiSrc, /\/weather\/recommendations/);
    assert.match(apiSrc, /isLiveWeatherEndpoint|isLiveStatusOrWeatherEndpoint/);
  });
});
