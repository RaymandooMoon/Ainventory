import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchTomorrowWeather } from '../../server/engine.js';
import {
  fetchGoogleWeatherSnapshot,
  mapGoogleConditionToWmo,
  normalizeGoogleWeatherResponses,
} from '../../server/googleWeatherService.js';
import {
  fetchDirectOpenMeteoWeather,
  parseOpenMeteoForecastPayload,
} from '../../src/utils/liveWeatherClient.ts';

function makeJsonResponse(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => payload,
  } as unknown as Response;
}

describe('weather provider observation validation', () => {
  it('Open-Meteo client rejects null temperatures, missing weather codes, and missing tomorrow rows', () => {
    const opts = {
      cityKey: 'seoul',
      cityName: '서울',
      lat: 37.5665,
      lon: 126.978,
      dayTarget: 'today' as const,
    };

    // Null daily min/max must not become 0
    assert.equal(
      parseOpenMeteoForecastPayload(
        {
          current: { temperature_2m: 12, weather_code: 2 },
          daily: {
            time: ['2026-12-24'],
            weather_code: [2],
            temperature_2m_min: [null],
            temperature_2m_max: [15],
          },
        },
        opts
      ),
      null
    );
    assert.equal(
      parseOpenMeteoForecastPayload(
        {
          current: { temperature_2m: 12, weather_code: 2 },
          daily: {
            time: ['2026-12-24'],
            weather_code: [2],
            temperature_2m_min: [5],
            temperature_2m_max: [null],
          },
        },
        opts
      ),
      null
    );

    // Missing weather code (both current and daily) must not default to 1 (clear)
    assert.equal(
      parseOpenMeteoForecastPayload(
        {
          current: { temperature_2m: 12, weather_code: null },
          daily: {
            time: ['2026-12-24'],
            weather_code: [null],
            temperature_2m_min: [5],
            temperature_2m_max: [15],
          },
        },
        opts
      ),
      null
    );

    // Missing tomorrow row must not reuse today's row
    assert.equal(
      parseOpenMeteoForecastPayload(
        {
          daily: {
            time: ['2026-12-24'],
            weather_code: [2],
            temperature_2m_min: [5],
            temperature_2m_max: [15],
          },
        },
        { ...opts, dayTarget: 'tomorrow' }
      ),
      null
    );

    // Missing or empty today date must not fall back to new Date()
    for (const badTime of [[], [''], [null]]) {
      assert.equal(
        parseOpenMeteoForecastPayload(
          {
            daily: {
              time: badTime,
              weather_code: [2],
              temperature_2m_min: [5],
              temperature_2m_max: [15],
            },
          },
          opts
        ),
        null
      );
    }

    // Missing secondary fields stay null, zero code stays valid, and weatherTip omits null tokens
    const valid = parseOpenMeteoForecastPayload(
      {
        current: { temperature_2m: null, weather_code: null },
        daily: {
          time: ['2026-12-24'],
          weather_code: [0],
          temperature_2m_min: [2],
          temperature_2m_max: [9],
        },
      },
      opts
    );
    assert.ok(valid);
    assert.equal(valid.source, 'open-meteo');
    assert.equal(valid.weatherCode, 0);
    assert.equal(valid.currentTemp, undefined);
    assert.equal(valid.windSpeed, null);
    assert.equal(valid.humidity, null);
    assert.equal(valid.precipProb, null);
    assert.doesNotMatch(valid.weatherTip, /null/);

    // Rainy reading without precipProb must not print "(null%)"
    const rainyNoProb = parseOpenMeteoForecastPayload(
      {
        daily: {
          time: ['2026-12-24'],
          weather_code: [61],
          temperature_2m_min: [8],
          temperature_2m_max: [14],
        },
      },
      opts
    );
    assert.ok(rainyNoProb);
    assert.equal(rainyNoProb.isRainy, true);
    assert.equal(rainyNoProb.precipProb, null);
    assert.doesNotMatch(rainyNoProb.weatherTip, /null/);
  });

  it('Google normalizer rejects null temperatures, missing condition types, and missing tomorrow rows', () => {
    assert.equal(mapGoogleConditionToWmo(null), null);
    assert.equal(mapGoogleConditionToWmo(''), null);
    assert.equal(mapGoogleConditionToWmo('TYPE_UNSPECIFIED'), null);
    assert.deepEqual(mapGoogleConditionToWmo('CLEAR'), { code: 0, ko: '맑음' });

    const baseArgs = {
      cityKey: 'seoul',
      cityName: '서울',
      lat: 37.5665,
      lon: 126.978,
      targetDateStr: '2026-12-24',
    };

    // Null minTemperature must not become 0
    assert.equal(
      normalizeGoogleWeatherResponses({
        ...baseArgs,
        dayTarget: 'today',
        currentPayload: {
          temperature: { degrees: 12 },
          weatherCondition: { type: 'CLEAR' },
        },
        dailyPayload: {
          forecastDays: [
            {
              displayDate: { year: 2026, month: 12, day: 24 },
              minTemperature: { degrees: null },
              maxTemperature: { degrees: 15 },
              daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
            },
          ],
        },
        alertsPayload: { weatherAlerts: [] },
      }),
      null
    );

    // Missing condition type must not become clear (code 0)
    assert.equal(
      normalizeGoogleWeatherResponses({
        ...baseArgs,
        dayTarget: 'today',
        currentPayload: {
          temperature: { degrees: 12 },
          weatherCondition: {},
        },
        dailyPayload: {
          forecastDays: [
            {
              displayDate: { year: 2026, month: 12, day: 24 },
              minTemperature: { degrees: 5 },
              maxTemperature: { degrees: 15 },
            },
          ],
        },
        alertsPayload: { weatherAlerts: [] },
      }),
      null
    );

    // Missing tomorrow row must not reuse today's row
    assert.equal(
      normalizeGoogleWeatherResponses({
        ...baseArgs,
        dayTarget: 'tomorrow',
        targetDateStr: '2026-12-25',
        currentPayload: {
          temperature: { degrees: 12 },
          weatherCondition: { type: 'CLEAR' },
        },
        dailyPayload: {
          forecastDays: [
            {
              displayDate: { year: 2026, month: 12, day: 24 },
              minTemperature: { degrees: 5 },
              maxTemperature: { degrees: 15 },
              daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
            },
          ],
        },
        alertsPayload: { weatherAlerts: [] },
      }),
      null
    );

    // Tomorrow with missing min/max must not reuse currentConditionsHistory from today
    assert.equal(
      normalizeGoogleWeatherResponses({
        ...baseArgs,
        dayTarget: 'tomorrow',
        targetDateStr: '2026-12-25',
        currentPayload: {
          temperature: { degrees: 12 },
          currentConditionsHistory: {
            minTemperature: { degrees: 4 },
            maxTemperature: { degrees: 14 },
          },
          weatherCondition: { type: 'CLEAR' },
        },
        dailyPayload: {
          forecastDays: [
            {
              displayDate: { year: 2026, month: 12, day: 24 },
              minTemperature: { degrees: 4 },
              maxTemperature: { degrees: 14 },
              daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
            },
            {
              displayDate: { year: 2026, month: 12, day: 25 },
              minTemperature: { degrees: null },
              maxTemperature: { degrees: 16 },
              daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
            },
          ],
        },
        alertsPayload: { weatherAlerts: [] },
      }),
      null
    );

    // Missing displayDate must be treated as unavailable
    assert.equal(
      normalizeGoogleWeatherResponses({
        ...baseArgs,
        dayTarget: 'today',
        currentPayload: {
          temperature: { degrees: 12 },
          weatherCondition: { type: 'CLEAR' },
        },
        dailyPayload: {
          forecastDays: [
            {
              minTemperature: { degrees: 4 },
              maxTemperature: { degrees: 13 },
              daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
            },
          ],
        },
        alertsPayload: { weatherAlerts: [] },
      }),
      null
    );

    // Valid Google payload sets source 'google', keeps real date, and leaves missing secondary fields null
    const valid = normalizeGoogleWeatherResponses({
      ...baseArgs,
      dayTarget: 'today',
      currentPayload: {
        temperature: { degrees: null },
        weatherCondition: { type: 'PARTLY_CLOUDY' },
      },
      dailyPayload: {
        forecastDays: [
          {
            displayDate: { year: 2026, month: 12, day: 24 },
            minTemperature: { degrees: 4 },
            maxTemperature: { degrees: 13 },
            daytimeForecast: { weatherCondition: { type: 'PARTLY_CLOUDY' } },
          },
        ],
      },
      alertsPayload: { weatherAlerts: [] },
    });
    assert.ok(valid);
    assert.equal(valid.source, 'google');
    assert.equal(valid.date, '2026-12-24');
    assert.equal(valid.currentTemp, undefined);
    assert.equal(valid.windSpeed, null);
    assert.equal(valid.humidity, null);
    assert.equal(valid.precipProb, null);

    // Before 7 AM Google's first row is still yesterday's: the day is found by date, not by position
    const rows = [23, 24, 25].map((day) => ({
      displayDate: { year: 2026, month: 12, day },
      minTemperature: { degrees: day - 23 },
      maxTemperature: { degrees: day - 13 },
      daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
    }));
    for (const [dayTarget, date, tempMin] of [
      ['today', '2026-12-24', 1],
      ['tomorrow', '2026-12-25', 2],
    ] as const) {
      const early = normalizeGoogleWeatherResponses({
        ...baseArgs,
        dayTarget,
        targetDateStr: date,
        nowMs: Date.parse('2026-12-23T20:30:00Z'),
        currentPayload: {
          temperature: { degrees: 3 },
          weatherCondition: { type: 'CLEAR' },
          timeZone: { id: 'Asia/Seoul' },
        },
        dailyPayload: { forecastDays: rows, timeZone: { id: 'Asia/Seoul' } },
        alertsPayload: { weatherAlerts: [] },
      });
      assert.equal(early?.date, date);
      assert.equal(early?.tempMin, tempMin);
    }
  });

  it('server fetchTomorrowWeather treats bad Open-Meteo rows as unavailable and tags successful source', async () => {
    const origFetch = globalThis.fetch;
    const origDateNow = Date.now;
    const origGoogleKey = process.env.GOOGLE_MAPS_API_KEY;
    const origViteGoogleKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.VITE_GOOGLE_MAPS_API_KEY;
    Date.now = () => Date.parse('2026-12-24T12:00:00Z'); // 2026-12-24 21:00 KST

    try {
      // 1) null temperature -> unavailable
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        return makeJsonResponse({
          daily: {
            time: ['2026-12-24'],
            weather_code: [2],
            temperature_2m_min: [null],
            temperature_2m_max: [14],
          },
        });
      };
      const nullTempRes = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 35.11, lon: 129.01, label: 'Test1' },
        'today'
      );
      assert.equal(nullTempRes.weatherUnavailable, true);
      assert.equal(nullTempRes.fallbackUsed, true);
      assert.equal(nullTempRes.source, undefined);

      // 2) missing weather code -> unavailable
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        return makeJsonResponse({
          daily: {
            time: ['2026-12-24'],
            weather_code: [null],
            temperature_2m_min: [4],
            temperature_2m_max: [14],
          },
        });
      };
      const missingCodeRes = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 35.22, lon: 129.02, label: 'Test2' },
        'today'
      );
      assert.equal(missingCodeRes.weatherUnavailable, true);
      assert.equal(missingCodeRes.source, undefined);

      // 3) missing tomorrow row -> unavailable
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        return makeJsonResponse({
          daily: {
            time: ['2026-12-24'],
            weather_code: [2],
            temperature_2m_min: [4],
            temperature_2m_max: [14],
          },
        });
      };
      const missingTomorrowRes = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 35.33, lon: 129.03, label: 'Test3' },
        'tomorrow'
      );
      assert.equal(missingTomorrowRes.weatherUnavailable, true);
      assert.equal(missingTomorrowRes.source, undefined);

      // 4) valid reading with missing secondary fields -> open-meteo source with nulls
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        return makeJsonResponse({
          daily: {
            time: ['2026-12-24', '2026-12-25'],
            weather_code: [2, 3],
            temperature_2m_min: [4, 6],
            temperature_2m_max: [14, 15],
          },
        });
      };
      const validRes = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 35.44, lon: 129.04, label: 'Test4' },
        'tomorrow'
      );
      assert.equal(validRes.weatherUnavailable, false);
      assert.equal(validRes.source, 'open-meteo');
      assert.equal(validRes.tempMin, 6);
      assert.equal(validRes.tempMax, 15);
      assert.equal(validRes.windSpeed, null);
      assert.equal(validRes.humidity, null);
      assert.equal(validRes.precipProb, null);
    } finally {
      globalThis.fetch = origFetch;
      Date.now = origDateNow;
      if (origGoogleKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
      else process.env.GOOGLE_MAPS_API_KEY = origGoogleKey;
      if (origViteGoogleKey === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
      else process.env.VITE_GOOGLE_MAPS_API_KEY = origViteGoogleKey;
    }
  });

  it('invalidates direct and server weather caches across midnight and rejects wrong-date answers', async () => {
    const origFetch = globalThis.fetch;
    const origDateNow = Date.now;
    const origGoogleKey = process.env.GOOGLE_MAPS_API_KEY;
    const origViteGoogleKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.VITE_GOOGLE_MAPS_API_KEY;

    try {
      let nowMs = Date.parse('2026-12-24T14:55:00Z'); // 2026-12-24 23:55 KST
      Date.now = () => nowMs;

      // 1) Direct client cache across Seoul midnight (within 15 min TTL)
      let directCalls = 0;
      let directResponseDate = '2026-12-24';
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        directCalls += 1;
        return makeJsonResponse({
          timezone: 'Asia/Seoul',
          daily: {
            time: [directResponseDate],
            weather_code: [1],
            temperature_2m_min: [directResponseDate === '2026-12-24' ? 2 : 5],
            temperature_2m_max: [directResponseDate === '2026-12-24' ? 8 : 11],
          },
        });
      };

      const directOpts = {
        cityKey: 'gps',
        cityName: 'CacheTest',
        lat: 36.11,
        lon: 128.11,
        dayTarget: 'today' as const,
      };
      const directBefore = await fetchDirectOpenMeteoWeather(directOpts);
      assert.ok(directBefore);
      assert.equal(directBefore.date, '2026-12-24');
      assert.equal(directCalls, 1);

      nowMs = Date.parse('2026-12-24T14:59:00Z'); // 23:59 KST: still same day
      const directCached = await fetchDirectOpenMeteoWeather(directOpts);
      assert.ok(directCached);
      assert.equal(directCached.date, '2026-12-24');
      assert.equal(directCalls, 1);

      nowMs = Date.parse('2026-12-24T15:01:00Z'); // 2026-12-25 00:01 KST (6 min later)
      // Stale answer with yesterday's date must be rejected and not cached
      const directStaleAnswer = await fetchDirectOpenMeteoWeather(directOpts);
      assert.equal(directStaleAnswer, null);
      assert.equal(directCalls, 2);

      directResponseDate = '2026-12-25';
      const directAfter = await fetchDirectOpenMeteoWeather(directOpts);
      assert.ok(directAfter);
      assert.equal(directAfter.date, '2026-12-25');
      assert.equal(directAfter.tempMin, 5);
      assert.equal(directCalls, 3);

      // 2) Server cache across Seoul midnight (within 20 min TTL)
      nowMs = Date.parse('2026-12-24T14:55:00Z');
      let serverCalls = 0;
      let serverResponseDate = '2026-12-24';
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        serverCalls += 1;
        return makeJsonResponse({
          timezone: 'Asia/Seoul',
          daily: {
            time: [serverResponseDate],
            weather_code: [2],
            temperature_2m_min: [serverResponseDate === '2026-12-24' ? 3 : 6],
            temperature_2m_max: [serverResponseDate === '2026-12-24' ? 9 : 12],
          },
        });
      };

      const serverBefore = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 36.22, lon: 128.22, label: 'ServerCache' },
        'today'
      );
      assert.equal(serverBefore.weatherUnavailable, false);
      assert.equal(serverBefore.date, '2026-12-24');
      assert.equal(serverCalls, 1);

      nowMs = Date.parse('2026-12-24T14:59:00Z');
      const serverCached = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 36.22, lon: 128.22, label: 'ServerCache' },
        'today'
      );
      assert.equal(serverCached.date, '2026-12-24');
      assert.equal(serverCalls, 1);

      nowMs = Date.parse('2026-12-24T15:01:00Z'); // 2026-12-25 00:01 KST
      serverResponseDate = '2026-12-25';
      const serverAfter = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 36.22, lon: 128.22, label: 'ServerCache' },
        'today'
      );
      assert.equal(serverAfter.weatherUnavailable, false);
      assert.equal(serverAfter.date, '2026-12-25');
      assert.equal(serverAfter.tempMin, 6);
      assert.equal(serverCalls, 2);

      // 3) Server rejects wrong-date Open-Meteo answers (with and without timezone, and repeated tomorrow date)
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        return makeJsonResponse({
          timezone: 'Asia/Seoul',
          daily: {
            time: ['2026-12-24'],
            weather_code: [2],
            temperature_2m_min: [4],
            temperature_2m_max: [14],
          },
        });
      };
      const wrongDateTz = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 36.33, lon: 128.33, label: 'WrongDateTz' },
        'today'
      );
      assert.equal(wrongDateTz.weatherUnavailable, true);
      assert.equal(wrongDateTz.fallbackUsed, true);
      assert.equal(wrongDateTz.source, undefined);

      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        return makeJsonResponse({
          daily: {
            time: ['2026-12-23'],
            weather_code: [2],
            temperature_2m_min: [4],
            temperature_2m_max: [14],
          },
        });
      };
      const wrongDateNoTz = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 36.44, lon: 128.44, label: 'WrongDateNoTz' },
        'today'
      );
      assert.equal(wrongDateNoTz.weatherUnavailable, true);
      assert.equal(wrongDateNoTz.source, undefined);

      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        return makeJsonResponse({
          timezone: 'Asia/Seoul',
          daily: {
            time: ['2026-12-25', '2026-12-25'],
            weather_code: [2, 3],
            temperature_2m_min: [4, 5],
            temperature_2m_max: [14, 15],
          },
        });
      };
      const repeatedTomorrow = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 36.55, lon: 128.55, label: 'RepeatedTomorrow' },
        'tomorrow'
      );
      assert.equal(repeatedTomorrow.weatherUnavailable, true);
      assert.equal(repeatedTomorrow.source, undefined);

      // 4) Google wrong-date answer is rejected, not cached, and falls through to Open-Meteo
      process.env.GOOGLE_MAPS_API_KEY = 'test-key';
      let googleDay = 24;
      let googleDailyCalls = 0;
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        if (url.includes('weather.googleapis.com/v1/currentConditions')) {
          return makeJsonResponse({
            temperature: { degrees: 7 },
            weatherCondition: { type: 'CLEAR' },
          });
        }
        if (url.includes('weather.googleapis.com/v1/forecast/days')) {
          googleDailyCalls += 1;
          return makeJsonResponse({
            timeZone: { id: 'Asia/Seoul' },
            forecastDays: [
              {
                displayDate: { year: 2026, month: 12, day: googleDay },
                minTemperature: { degrees: 3 },
                maxTemperature: { degrees: 11 },
                daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
              },
            ],
          });
        }
        if (url.includes('weather.googleapis.com/v1/publicAlerts')) {
          return makeJsonResponse({ weatherAlerts: [] });
        }
        return makeJsonResponse({
          timezone: 'Asia/Seoul',
          daily: {
            time: ['2026-12-25'],
            weather_code: [3],
            temperature_2m_min: [4],
            temperature_2m_max: [10],
          },
        });
      };

      const fallthrough = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 36.66, lon: 128.66, label: 'GoogleFallthrough' },
        'today'
      );
      assert.equal(fallthrough.weatherUnavailable, false);
      assert.equal(fallthrough.source, 'open-meteo');
      assert.equal(fallthrough.date, '2026-12-25');
      assert.equal(googleDailyCalls, 1);

      // Google cache across midnight (within 20 min TTL) and no caching of stale date
      nowMs = Date.parse('2026-12-25T14:55:00Z'); // 2026-12-25 23:55 KST
      googleDay = 25;
      const gOk = await fetchGoogleWeatherSnapshot({
        lat: 36.66,
        lon: 128.66,
        cityKey: 'gps',
        cityName: 'GoogleCache',
        dayTarget: 'today',
        targetDateStr: '2026-12-25',
      });
      assert.ok(gOk.weather);
      assert.equal(gOk.weather.date, '2026-12-25');
      assert.equal(googleDailyCalls, 2);

      nowMs = Date.parse('2026-12-25T14:59:00Z'); // 23:59 KST: cache hit
      const gCached = await fetchGoogleWeatherSnapshot({
        lat: 36.66,
        lon: 128.66,
        cityKey: 'gps',
        cityName: 'GoogleCache',
        dayTarget: 'today',
        targetDateStr: '2026-12-25',
      });
      assert.ok(gCached.weather);
      assert.equal(gCached.weather.date, '2026-12-25');
      assert.equal(googleDailyCalls, 2);

      nowMs = Date.parse('2026-12-25T15:01:00Z'); // 2026-12-26 00:01 KST (6 min later)
      googleDay = 26;
      const gNextDay = await fetchGoogleWeatherSnapshot({
        lat: 36.66,
        lon: 128.66,
        cityKey: 'gps',
        cityName: 'GoogleCache',
        dayTarget: 'today',
        targetDateStr: '2026-12-26',
      });
      assert.ok(gNextDay.weather);
      assert.equal(gNextDay.weather.date, '2026-12-26');
      assert.equal(googleDailyCalls, 3);
    } finally {
      globalThis.fetch = origFetch;
      Date.now = origDateNow;
      if (origGoogleKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
      else process.env.GOOGLE_MAPS_API_KEY = origGoogleKey;
      if (origViteGoogleKey === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
      else process.env.VITE_GOOGLE_MAPS_API_KEY = origViteGoogleKey;
    }
  });

  it('keeps Los Angeles valid and preserves its real date while Seoul is a day ahead', async () => {
    const origFetch = globalThis.fetch;
    const origDateNow = Date.now;
    const origGoogleKey = process.env.GOOGLE_MAPS_API_KEY;
    const origViteGoogleKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.VITE_GOOGLE_MAPS_API_KEY;

    try {
      // 2026-12-25 00:30 KST in Seoul, 2026-12-24 07:30 PST in Los Angeles
      let nowMs = Date.parse('2026-12-24T15:30:00Z');
      Date.now = () => nowMs;

      // 1) Google normalizer accepts LA date 2026-12-24 even when Seoul targetDateStr is 2026-12-25
      const googleLa = normalizeGoogleWeatherResponses({
        cityKey: 'gps',
        cityName: 'Los Angeles',
        lat: 34.05,
        lon: -118.24,
        dayTarget: 'today',
        targetDateStr: '2026-12-25',
        nowMs,
        currentPayload: {
          temperature: { degrees: 17 },
          weatherCondition: { type: 'CLEAR' },
        },
        dailyPayload: {
          timeZone: { id: 'America/Los_Angeles' },
          forecastDays: [
            {
              displayDate: { year: 2026, month: 12, day: 24 },
              minTemperature: { degrees: 11 },
              maxTemperature: { degrees: 20 },
              daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
            },
          ],
        },
        alertsPayload: { weatherAlerts: [] },
      });
      assert.ok(googleLa);
      assert.equal(googleLa.date, '2026-12-24');
      assert.equal(googleLa.timezone, 'America/Los_Angeles');

      // 2) Wrong date in Seoul's own timezone is still rejected
      const googleSeoulWrong = normalizeGoogleWeatherResponses({
        cityKey: 'seoul',
        cityName: '서울',
        lat: 37.5665,
        lon: 126.978,
        dayTarget: 'today',
        targetDateStr: '2026-12-25',
        nowMs,
        currentPayload: {
          temperature: { degrees: 2 },
          weatherCondition: { type: 'CLEAR' },
        },
        dailyPayload: {
          timeZone: { id: 'Asia/Seoul' },
          forecastDays: [
            {
              displayDate: { year: 2026, month: 12, day: 24 },
              minTemperature: { degrees: -2 },
              maxTemperature: { degrees: 5 },
              daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
            },
          ],
        },
        alertsPayload: { weatherAlerts: [] },
      });
      assert.equal(googleSeoulWrong, null);

      // 3) Direct and server Open-Meteo accept LA today/tomorrow and refresh after LA midnight
      let laToday = '2026-12-24';
      let laTomorrow = '2026-12-25';
      let fetchCalls = 0;
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('air-quality-api.open-meteo.com')) return makeJsonResponse({}, false, 503);
        fetchCalls += 1;
        return makeJsonResponse({
          timezone: 'America/Los_Angeles',
          daily: {
            time: [laToday, laTomorrow],
            weather_code: [0, 1],
            temperature_2m_min: [11, 12],
            temperature_2m_max: [20, 21],
          },
        });
      };

      const directLa = await fetchDirectOpenMeteoWeather({
        cityKey: 'gps',
        cityName: 'Los Angeles',
        lat: 34.05,
        lon: -118.24,
        dayTarget: 'today',
      });
      assert.ok(directLa);
      assert.equal(directLa.date, '2026-12-24');
      assert.equal(directLa.source, 'open-meteo');

      const serverLaToday = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 34.05, lon: -118.24, label: 'Los Angeles' },
        'today'
      );
      assert.equal(serverLaToday.weatherUnavailable, false);
      assert.equal(serverLaToday.source, 'open-meteo');
      assert.equal(serverLaToday.date, '2026-12-24');

      const serverLaTomorrow = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 34.05, lon: -118.24, label: 'Los Angeles' },
        'tomorrow'
      );
      assert.equal(serverLaTomorrow.weatherUnavailable, false);
      assert.equal(serverLaTomorrow.date, '2026-12-25');

      // LA crosses midnight while Seoul stays on 2026-12-25 (within TTLs)
      nowMs = Date.parse('2026-12-25T07:55:00Z'); // 2026-12-24 23:55 PST, 2026-12-25 16:55 KST
      fetchCalls = 0;
      const directLaPreMidnight = await fetchDirectOpenMeteoWeather({
        cityKey: 'gps',
        cityName: 'Los Angeles',
        lat: 34.05,
        lon: -118.24,
        dayTarget: 'today',
      });
      const serverLaPreMidnight = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 34.05, lon: -118.24, label: 'Los Angeles' },
        'today'
      );
      assert.ok(directLaPreMidnight);
      assert.equal(directLaPreMidnight.date, '2026-12-24');
      assert.equal(serverLaPreMidnight.date, '2026-12-24');
      assert.equal(fetchCalls, 2);

      nowMs = Date.parse('2026-12-25T07:59:00Z'); // 2026-12-24 23:59 PST: cache hit
      await fetchDirectOpenMeteoWeather({
        cityKey: 'gps',
        cityName: 'Los Angeles',
        lat: 34.05,
        lon: -118.24,
        dayTarget: 'today',
      });
      await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 34.05, lon: -118.24, label: 'Los Angeles' },
        'today'
      );
      assert.equal(fetchCalls, 2);

      nowMs = Date.parse('2026-12-25T08:05:00Z'); // 2026-12-25 00:05 PST, 2026-12-25 17:05 KST
      laToday = '2026-12-25';
      laTomorrow = '2026-12-26';
      const directLaAfter = await fetchDirectOpenMeteoWeather({
        cityKey: 'gps',
        cityName: 'Los Angeles',
        lat: 34.05,
        lon: -118.24,
        dayTarget: 'today',
      });
      const serverLaAfter = await fetchTomorrowWeather(
        'gps',
        'live',
        { lat: 34.05, lon: -118.24, label: 'Los Angeles' },
        'today'
      );
      assert.ok(directLaAfter);
      assert.equal(directLaAfter.date, '2026-12-25');
      assert.equal(serverLaAfter.date, '2026-12-25');
      assert.equal(fetchCalls, 4);
    } finally {
      globalThis.fetch = origFetch;
      Date.now = origDateNow;
      if (origGoogleKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
      else process.env.GOOGLE_MAPS_API_KEY = origGoogleKey;
      if (origViteGoogleKey === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
      else process.env.VITE_GOOGLE_MAPS_API_KEY = origViteGoogleKey;
    }
  });
});
