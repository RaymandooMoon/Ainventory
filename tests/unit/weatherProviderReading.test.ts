import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchTomorrowWeather } from '../../server/engine.js';
import {
  mapGoogleConditionToWmo,
  normalizeGoogleWeatherResponses,
} from '../../server/googleWeatherService.js';
import { parseOpenMeteoForecastPayload } from '../../src/utils/liveWeatherClient.ts';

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
        currentPayload: {
          temperature: { degrees: 12 },
          weatherCondition: { type: 'CLEAR' },
        },
        dailyPayload: {
          forecastDays: [
            {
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
              minTemperature: { degrees: 4 },
              maxTemperature: { degrees: 14 },
              daytimeForecast: { weatherCondition: { type: 'CLEAR' } },
            },
            {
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

    // Valid Google payload sets source 'google' and leaves missing secondary fields null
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
    assert.equal(valid.currentTemp, undefined);
    assert.equal(valid.windSpeed, null);
    assert.equal(valid.humidity, null);
    assert.equal(valid.precipProb, null);
  });

  it('server fetchTomorrowWeather treats bad Open-Meteo rows as unavailable and tags successful source', async () => {
    const origFetch = globalThis.fetch;
    const origGoogleKey = process.env.GOOGLE_MAPS_API_KEY;
    const origViteGoogleKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.VITE_GOOGLE_MAPS_API_KEY;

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
      if (origGoogleKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
      else process.env.GOOGLE_MAPS_API_KEY = origGoogleKey;
      if (origViteGoogleKey === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
      else process.env.VITE_GOOGLE_MAPS_API_KEY = origViteGoogleKey;
    }
  });
});
