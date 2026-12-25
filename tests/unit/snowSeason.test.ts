import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeGoogleWeatherResponses } from '../../server/googleWeatherService.js';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';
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

function createMemoryStorage(): SnowIntroStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

describe('snowSeason', () => {
  it('holds level 3 until 2027-01-01 23:59:59 KST and switches to WMO at 2027-01-02T00:00:00+09:00', () => {
    const boundaryMs = Date.parse('2027-01-02T00:00:00+09:00');
    assert.equal(SNOW_SEASON_ALWAYS_UNTIL_MS, boundaryMs);

    const oneSecondBefore = boundaryMs - 1000;
    assert.equal(resolveSnowLevel({ nowMs: oneSecondBefore, weatherCode: 0 }), 3);
    assert.equal(resolveSnowLevel({ nowMs: oneSecondBefore, weatherCode: null }), 3);
    assert.equal(resolveSnowLevel({ nowMs: oneSecondBefore, weatherCode: undefined }), 3);
    assert.equal(resolveSnowLevel({ nowMs: oneSecondBefore, weatherCode: 71 }), 3);

    assert.equal(resolveSnowLevel({ nowMs: boundaryMs, weatherCode: 0 }), 0);
    assert.equal(resolveSnowLevel({ nowMs: boundaryMs, weatherCode: null }), 0);
    assert.equal(resolveSnowLevel({ nowMs: boundaryMs, weatherCode: undefined }), 0);
    assert.equal(resolveSnowLevel({ nowMs: boundaryMs, weatherCode: 71 }), 1);
    assert.equal(resolveSnowLevel({ nowMs: boundaryMs, weatherCode: 73 }), 2);
    assert.equal(resolveSnowLevel({ nowMs: boundaryMs, weatherCode: 75 }), 3);
  });

  it('maps every WMO snow code to its snow level', () => {
    assert.equal(snowLevelFromWmo(71), 1);
    assert.equal(snowLevelFromWmo(77), 1);
    assert.equal(snowLevelFromWmo(85), 1);
    assert.equal(snowLevelFromWmo(73), 2);
    assert.equal(snowLevelFromWmo(75), 3);
    assert.equal(snowLevelFromWmo(86), 3);
  });

  it('returns level 0 for non-snow and invalid WMO codes', () => {
    for (const code of [
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      -1,
      0,
      1,
      2,
      3,
      45,
      48,
      51,
      61,
      63,
      65,
      66,
      67,
      70,
      72,
      74,
      76,
      80,
      82,
      84,
      87,
      95,
      99,
    ]) {
      assert.equal(snowLevelFromWmo(code), 0, `expected 0 for code ${String(code)}`);
    }
  });

  it('plays the snow intro once per local calendar day', () => {
    const storage = createMemoryStorage();
    const morning = new Date(2026, 11, 24, 8, 30, 0).getTime();
    const lateSameDay = new Date(2026, 11, 24, 23, 59, 59).getTime();
    const nextDay = new Date(2026, 11, 25, 0, 0, 1).getTime();

    assert.equal(shouldPlaySnowIntro(storage, morning), true);
    markSnowIntroPlayed(storage, morning);
    assert.equal(storage.data.get(SNOW_INTRO_DAY_STORAGE_KEY), '2026-12-24');

    assert.equal(shouldPlaySnowIntro(storage, morning), false);
    assert.equal(shouldPlaySnowIntro(storage, lateSameDay), false);

    assert.equal(shouldPlaySnowIntro(storage, nextDay), true);
    markSnowIntroPlayed(storage, nextDay);
    assert.equal(storage.data.get(SNOW_INTRO_DAY_STORAGE_KEY), '2026-12-25');
    assert.equal(shouldPlaySnowIntro(storage, nextDay), false);
  });

  it('handles storage that throws without crashing and returns false', () => {
    const throwingStorage: SnowIntroStorage = {
      getItem() {
        throw new Error('storage disabled');
      },
      setItem() {
        throw new Error('storage quota exceeded');
      },
    };
    const nowMs = new Date(2026, 11, 24, 12, 0, 0).getTime();

    assert.equal(shouldPlaySnowIntro(throwingStorage, nowMs), false);
    assert.doesNotThrow(() => markSnowIntroPlayed(throwingStorage, nowMs));
    assert.equal(shouldPlaySnowIntro(null, nowMs), false);
    assert.doesNotThrow(() => markSnowIntroPlayed(null, nowMs));
  });

  it('requires a current code even when current measurements accompany a snowy forecast', () => {
    const fetchedAt = SNOW_SEASON_ALWAYS_UNTIL_MS;
    for (const weather_code of [undefined, null, 73]) {
      const weather = parseOpenMeteoForecastPayload(
        {
          daily: {
            time: ['2027-01-02'],
            temperature_2m_min: [-5],
            temperature_2m_max: [1],
            weather_code: [75],
          },
          current: { temperature_2m: -2, weather_code },
        },
        { cityKey: 'seoul', cityName: 'Seoul', lat: 37.5, lon: 127, dayTarget: 'today' }
      );
      assert.ok(weather);
      const observation = selectFreshCurrentWeatherObservation([{ fetchedAt, data: weather }], fetchedAt);
      assert.equal(observation?.weatherCode ?? null, weather_code ?? null);
    }
  });

  it('requires an explicit current code from Google Weather too', () => {
    const fetchedAt = SNOW_SEASON_ALWAYS_UNTIL_MS;
    const data = { weatherProvider: 'google_weather', weatherCode: 73, currentTemp: -2 };
    assert.equal(selectFreshCurrentWeatherObservation([{ fetchedAt, data }], fetchedAt), null);
    const current = normalizeGoogleWeatherResponses({
      currentPayload: { weatherCondition: { type: 'SNOW' }, temperature: { degrees: -2 } },
      dailyPayload: {
        forecastDays: [
          {
            displayDate: { year: 2027, month: 1, day: 2 },
            minTemperature: { degrees: -4 },
            maxTemperature: { degrees: 1 },
          },
        ],
      },
      alertsPayload: null,
      cityKey: 'seoul',
      cityName: 'Seoul',
      lat: 37.5,
      lon: 127,
      targetDateStr: '2027-01-02',
    });
    assert.equal(
      selectFreshCurrentWeatherObservation([{ fetchedAt, data: current }], fetchedAt)?.weatherCode,
      73
    );
  });

  it('accepts fresh current weather observations and prefers currentWeatherCode over weatherCode', () => {
    const nowMs = SNOW_SEASON_ALWAYS_UNTIL_MS + 60 * 60 * 1000;
    const fetchedAt = nowMs - 5 * 60 * 1000;

    // Prefers currentWeatherCode even if weatherCode holds a different code.
    const explicit = selectFreshCurrentWeatherObservation(
      [
        {
          fetchedAt,
          data: {
            dayTarget: 'today',
            scenarioKey: 'live',
            currentWeatherCode: 0,
            weatherCode: 75,
            currentTemp: 2,
          },
        },
      ],
      nowMs
    );
    assert.deepEqual(explicit, {
      weatherCode: 0,
      fetchedAt,
      expiresAt: fetchedAt + LIVE_WEATHER_OBSERVATION_TTL_MS,
    });
    assert.equal(resolveSnowLevel({ nowMs, weatherCode: explicit?.weatherCode }), 0);

    // Picks the freshest valid observation across multiple cached sources.
    const olderFetchedAt = nowMs - 10 * 60 * 1000;
    const newerFetchedAt = nowMs - 2 * 60 * 1000;
    const freshest = selectFreshCurrentWeatherObservation(
      [
        { fetchedAt: olderFetchedAt, data: { dayTarget: 'today', currentWeatherCode: 71 } },
        { fetchedAt: newerFetchedAt, data: { dayTarget: 'today', currentWeatherCode: 75 } },
      ],
      nowMs
    );
    assert.equal(freshest?.weatherCode, 75);
    assert.equal(freshest?.fetchedAt, newerFetchedAt);
    assert.equal(freshest?.expiresAt, newerFetchedAt + LIVE_WEATHER_OBSERVATION_TTL_MS);

    // Exactly at the 15-minute TTL boundary is still accepted; 1ms later is stale.
    const exactBoundaryFetchedAt = nowMs - LIVE_WEATHER_OBSERVATION_TTL_MS;
    assert.equal(
      selectFreshCurrentWeatherObservation(
        [{ fetchedAt: exactBoundaryFetchedAt, data: { dayTarget: 'today', currentWeatherCode: 71 } }],
        nowMs
      )?.weatherCode,
      71
    );
  });

  it('rejects stale, undated, simulated, and daily forecast weather records', () => {
    const nowMs = SNOW_SEASON_ALWAYS_UNTIL_MS + 60 * 60 * 1000;
    const freshFetchedAt = nowMs - 3 * 60 * 1000;
    const staleFetchedAt = nowMs - LIVE_WEATHER_OBSERVATION_TTL_MS - 1;

    // Stale (> 15 min)
    assert.equal(
      selectFreshCurrentWeatherObservation(
        [{ fetchedAt: staleFetchedAt, data: { dayTarget: 'today', currentWeatherCode: 75, weatherCode: 75 } }],
        nowMs
      ),
      null
    );

    // Undated (missing, null, NaN, zero, non-number)
    for (const badFetchedAt of [undefined, null, 0, Number.NaN, String(freshFetchedAt)]) {
      assert.equal(
        selectFreshCurrentWeatherObservation(
          [{ fetchedAt: badFetchedAt, data: { dayTarget: 'today', currentWeatherCode: 75 } }],
          nowMs
        ),
        null
      );
    }

    // Daily forecast for tomorrow
    assert.equal(
      selectFreshCurrentWeatherObservation(
        [
          {
            fetchedAt: freshFetchedAt,
            data: {
              dayTarget: 'tomorrow',
              scenarioKey: 'live',
              weatherCode: 75,
              tempMin: -6,
              tempMax: -1,
            },
          },
        ],
        nowMs
      ),
      null
    );

    // Daily-only forecast for today (no current observation fields)
    assert.equal(
      selectFreshCurrentWeatherObservation(
        [
          {
            fetchedAt: freshFetchedAt,
            data: {
              dayTarget: 'today',
              scenarioKey: 'live',
              weatherCode: 75,
              tempMin: -4,
              tempMax: 1,
              precipProb: 80,
            },
          },
        ],
        nowMs
      ),
      null
    );

    // Simulated or fallback records
    assert.equal(
      selectFreshCurrentWeatherObservation(
        [
          {
            fetchedAt: freshFetchedAt,
            data: {
              dayTarget: 'today',
              scenarioKey: 'snowy_winter',
              isSimulated: true,
              currentWeatherCode: 75,
            },
          },
          {
            fetchedAt: freshFetchedAt,
            data: {
              dayTarget: 'today',
              scenarioKey: 'live',
              fallbackUsed: true,
              currentWeatherCode: 75,
            },
          },
        ],
        nowMs
      ),
      null
    );
  });
});
