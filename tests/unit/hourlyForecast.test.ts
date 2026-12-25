import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fetchTomorrowWeather } from '../../server/engine.js';
import { formatDateKeyInTimeZone } from '../../server/googleWeatherService.js';
import {
  HOURLY_FORECAST_PARAM,
  hasSameClockTimeZonesForDate,
  pickHourlyForecastSlots,
  readHourlyForecastSlots,
} from '../../src/shared/hourlyForecast.js';
import {
  buildOpenMeteoForecastUrl,
  parseOpenMeteoForecastPayload,
} from '../../src/utils/liveWeatherClient.ts';
import { googleWeatherBudget } from '../../server/googleWeatherService.js';

// The daily cap has its own test (tests/api/googleWeatherCap.test.ts); here every call may go out.
googleWeatherBudget.take = async () => true;

const pad2 = (n: number) => String(n).padStart(2, '0');
const makeDayHours = (date: string, skipHour?: number, dupHour?: number) => {
  const out: string[] = [];
  for (let h = 0; h < 24; h += 1) {
    if (h === skipHour) continue;
    out.push(`${date}T${pad2(h)}:00`);
    if (h === dupHour) out.push(`${date}T${pad2(h)}:00`);
  }
  return out;
};

describe('hourlyForecast (08:00, 14:00, 19:00)', () => {
  it('requests hourly fields in the same Open-Meteo URL and keeps timezone=auto', () => {
    const url = buildOpenMeteoForecastUrl(37.5665, 126.978);
    assert.ok(url.includes(`hourly=${HOURLY_FORECAST_PARAM}`));
    assert.ok(url.includes('timezone=auto'));
  });

  it('returns three real slots including genuine 0 values', () => {
    const time = makeDayHours('2026-12-25');
    const slots = pickHourlyForecastSlots(
      {
        time,
        temperature_2m: time.map((_, i) => (i === 8 ? 0 : i === 14 ? 5.4 : i === 19 ? -1.6 : 9)),
        apparent_temperature: time.map((_, i) => (i === 8 ? 0 : i === 14 ? 2.2 : i === 19 ? -4.1 : 8)),
        precipitation_probability: time.map((_, i) => (i === 8 ? 0 : i === 14 ? 10 : i === 19 ? 35 : 5)),
      },
      { date: '2026-12-25', timezone: 'Asia/Seoul' }
    );
    assert.deepEqual(slots, [
      { hour: 8, tempC: 0, feelsLikeC: 0, precipProb: 0 },
      { hour: 14, tempC: 5, feelsLikeC: 2, precipProb: 10 },
      { hour: 19, tempC: -2, feelsLikeC: -4, precipProb: 35 },
    ]);
  });

  it('omits missing hours and never fills gaps', () => {
    const slots = pickHourlyForecastSlots(
      { time: ['2026-12-25T08:00', '2026-12-25T19:00'], temperature_2m: [4, 1] },
      { date: '2026-12-25', timezone: 'Asia/Seoul' }
    );
    assert.deepEqual(slots, [{ hour: 8, tempC: 4 }, { hour: 19, tempC: 1 }]);
  });

  it('drops slots with null/non-finite temp and leaves null feels-like or rain omitted', () => {
    const slots = pickHourlyForecastSlots(
      {
        time: ['2026-12-25T08:00', '2026-12-25T14:00', '2026-12-25T19:00'],
        temperature_2m: [null, 7, false],
        apparent_temperature: [1, null, 2],
        precipitation_probability: [20, '', 15],
      },
      { date: '2026-12-25', timezone: 'Asia/Seoul' }
    );
    assert.deepEqual(slots, [{ hour: 14, tempC: 7 }]);
  });

  it('picks slots by the place local date even when it differs from server date', () => {
    const nyTime = [...makeDayHours('2026-12-24'), ...makeDayHours('2026-12-25')];
    const naiveSlots = pickHourlyForecastSlots(
      { time: nyTime, temperature_2m: nyTime.map((t) => (t.startsWith('2026-12-24') ? -3 : 12)) },
      { date: '2026-12-24', timezone: 'America/New_York' }
    );
    assert.deepEqual(naiveSlots.map((s) => [s.hour, s.tempC]), [[8, -3], [14, -3], [19, -3]]);

    const utcSlots = pickHourlyForecastSlots(
      {
        time: ['2026-12-24T13:00:00Z', '2026-12-24T19:00:00Z', '2026-12-25T00:00:00Z'],
        temperature_2m: [-2, 3, 0],
      },
      { date: '2026-12-24', timezone: 'America/New_York' }
    );
    assert.deepEqual(utcSlots.map((s) => [s.hour, s.tempC]), [[8, -2], [14, 3], [19, 0]]);
  });

  it('supports old cached payloads without hourlySlots', () => {
    assert.deepEqual(readHourlyForecastSlots({ date: '2026-12-25', tempMin: 0, tempMax: 5 }), []);
    const parsed = parseOpenMeteoForecastPayload(
      {
        timezone: 'Asia/Seoul',
        daily: {
          time: ['2026-12-25'],
          weather_code: [0],
          temperature_2m_min: [0],
          temperature_2m_max: [6],
        },
      },
      { cityKey: 'seoul', cityName: '서울', lat: 37.5665, lon: 126.978, dayTarget: 'today' }
    );
    assert.ok(parsed);
    assert.equal(parsed.hourlySlots, undefined);
    assert.deepEqual(readHourlyForecastSlots(parsed), []);
  });

  it('picks wall-clock 08/14/19 correctly on DST spring-forward (23h) and fall-back (25h) days', () => {
    const springTime = makeDayHours('2026-03-08', 2);
    const springSlots = pickHourlyForecastSlots(
      { time: springTime, temperature_2m: springTime.map((t) => Number(t.slice(11, 13))) },
      { date: '2026-03-08', timezone: 'America/New_York' }
    );
    assert.deepEqual(springSlots.map((s) => [s.hour, s.tempC]), [[8, 8], [14, 14], [19, 19]]);

    const fallTime = makeDayHours('2026-11-01', undefined, 1);
    const fallSlots = pickHourlyForecastSlots(
      { time: fallTime, temperature_2m: fallTime.map((t) => Number(t.slice(11, 13))) },
      { date: '2026-11-01', timezone: 'America/New_York' }
    );
    assert.deepEqual(fallSlots.map((s) => [s.hour, s.tempC]), [[8, 8], [14, 14], [19, 19]]);
  });

  it('checks precipitation probability range 0..100 before rounding', () => {
    const slots = pickHourlyForecastSlots(
      {
        time: ['2026-12-25T08:00', '2026-12-25T14:00', '2026-12-25T19:00'],
        temperature_2m: [5, 6, 4],
        precipitation_probability: [-0.4, 100.4, 0.4],
      },
      { date: '2026-12-25', timezone: 'Asia/Seoul' }
    );
    assert.deepEqual(slots, [
      { hour: 8, tempC: 5 },
      { hour: 14, tempC: 6 },
      { hour: 19, tempC: 4, precipProb: 0 },
    ]);
    assert.deepEqual(
      readHourlyForecastSlots({
        hourlySlots: [
          { hour: 8, tempC: 5, precipProb: -0.4 },
          { hour: 14, tempC: 6, precipProb: 100.4 },
          { hour: 19, tempC: 4, precipProb: 99.6 },
        ],
      }),
      [
        { hour: 8, tempC: 5 },
        { hour: 14, tempC: 6 },
        { hour: 19, tempC: 4, precipProb: 100 },
      ]
    );
  });

  it('compares source and shown time zone clocks before reading naive hours', () => {
    assert.equal(hasSameClockTimeZonesForDate('America/Denver', 'America/Phoenix', '2026-07-15'), false);
    assert.equal(hasSameClockTimeZonesForDate('America/Denver', 'America/Phoenix', '2026-03-08'), false);
    assert.equal(hasSameClockTimeZonesForDate('America/Denver', 'America/Phoenix', '2026-12-25'), true);
    assert.equal(hasSameClockTimeZonesForDate('America/Denver', 'america/denver', '2026-07-15'), true);
    assert.equal(hasSameClockTimeZonesForDate('America/Denver', '', '2026-07-15'), false);

    const naiveSummer = {
      time: ['2026-07-15T08:00', '2026-07-15T14:00', '2026-07-15T19:00'],
      temperature_2m: [18, 29, 24],
    };
    assert.deepEqual(
      pickHourlyForecastSlots(naiveSummer, {
        date: '2026-07-15',
        timezone: 'America/Denver',
        sourceTimezone: 'America/Phoenix',
      }),
      []
    );
    assert.deepEqual(
      pickHourlyForecastSlots(naiveSummer, {
        date: '2026-07-15',
        timezone: 'America/Denver',
        sourceTimezone: '',
      }),
      []
    );
    const naiveWinter = {
      time: ['2026-12-25T08:00', '2026-12-25T14:00', '2026-12-25T19:00'],
      temperature_2m: [-3, 6, 1],
    };
    assert.deepEqual(
      pickHourlyForecastSlots(naiveWinter, {
        date: '2026-12-25',
        timezone: 'America/Denver',
        sourceTimezone: 'America/Phoenix',
      }),
      [
        { hour: 8, tempC: -3 },
        { hour: 14, tempC: 6 },
        { hour: 19, tempC: 1 },
      ]
    );
  });
});

function toUrlString(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeGoogleDailyBody(dateKey: string, timeZone: string) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return {
    timeZone: { id: timeZone },
    forecastDays: [
      {
        displayDate: { year, month, day },
        minTemperature: { degrees: -2 },
        maxTemperature: { degrees: 6 },
        feelsLikeMinTemperature: { degrees: -5 },
        feelsLikeMaxTemperature: { degrees: 4 },
        daytimeForecast: {
          weatherCondition: { type: 'CLEAR', description: { text: '맑음' } },
          precipitation: { probability: { percent: 10, type: 'NONE' } },
          wind: { speed: { value: 10, unit: 'KILOMETERS_PER_HOUR' } },
          relativeHumidity: 45,
          uvIndex: 3,
        },
        nighttimeForecast: {
          weatherCondition: { type: 'CLEAR', description: { text: '맑음' } },
          precipitation: { probability: { percent: 5, type: 'NONE' } },
        },
      },
    ],
  };
}

function makeGoogleCurrentBody(timeZone: string) {
  return {
    timeZone: { id: timeZone },
    temperature: { degrees: 3 },
    feelsLikeTemperature: { degrees: 0 },
    weatherCondition: { type: 'CLEAR', description: { text: '맑음' } },
    precipitation: { probability: { percent: 10, type: 'NONE' } },
    wind: { speed: { value: 8, unit: 'KILOMETERS_PER_HOUR' } },
    relativeHumidity: 45,
    uvIndex: 2,
    isDaytime: true,
  };
}

function makeHourlyBody(dateKey: string, timeZone: string) {
  const time = makeDayHours(dateKey);
  return {
    timezone: timeZone,
    hourly: {
      time,
      temperature_2m: time.map((_, i) => (i === 8 ? -1 : i === 14 ? 5 : i === 19 ? 1 : 2)),
      apparent_temperature: time.map((_, i) => (i === 8 ? -4 : i === 14 ? 2 : i === 19 ? -2 : 0)),
      precipitation_probability: time.map((_, i) => (i === 8 ? 0 : i === 14 ? 10 : i === 19 ? 20 : 5)),
    },
  };
}

async function withWeatherEnv(
  opts: { apiKey: string | null; nowMs?: number },
  handler: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  run: () => Promise<void>
) {
  const prevFetch = globalThis.fetch;
  const prevGoogleKey = process.env.GOOGLE_MAPS_API_KEY;
  const prevViteGoogleKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
  const prevNow = Date.now;
  globalThis.fetch = handler as typeof fetch;
  if (opts.apiKey) {
    process.env.GOOGLE_MAPS_API_KEY = opts.apiKey;
  } else {
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.VITE_GOOGLE_MAPS_API_KEY;
  }
  if (typeof opts.nowMs === 'number') {
    const fixedNow = opts.nowMs;
    Date.now = () => fixedNow;
  }
  try {
    await run();
  } finally {
    globalThis.fetch = prevFetch;
    if (prevGoogleKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
    else process.env.GOOGLE_MAPS_API_KEY = prevGoogleKey;
    if (prevViteGoogleKey === undefined) delete process.env.VITE_GOOGLE_MAPS_API_KEY;
    else process.env.VITE_GOOGLE_MAPS_API_KEY = prevViteGoogleKey;
    Date.now = prevNow;
  }
}

describe('fetchTomorrowWeather Google path with Open-Meteo hourly-only', () => {
  it('fetches Open-Meteo hours concurrently with Google, caches them, and never calls Google hourly', async () => {
    const dateKey = formatDateKeyInTimeZone(Date.now(), 'Asia/Seoul', 'today');
    assert.ok(dateKey);
    const urls: string[] = [];
    let openMeteoStartedBeforeGoogleResolved = false;
    let googleHourlyCalls = 0;
    let openMeteoCalls = 0;
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    try {
      await withWeatherEnv(
        { apiKey: 'test-key' },
        async (input) => {
          const url = toUrlString(input);
          urls.push(url);
          if (url.includes('weather.googleapis.com/v1/forecast/hours:lookup')) {
            googleHourlyCalls += 1;
            return jsonResponse({}, 404);
          }
          if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
            await new Promise<void>((resolve) => {
              timers.push(setTimeout(resolve, 60));
            });
            openMeteoStartedBeforeGoogleResolved = openMeteoCalls > 0;
            return jsonResponse(makeGoogleCurrentBody('Asia/Seoul'));
          }
          if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
            return jsonResponse(makeGoogleDailyBody(dateKey, 'Asia/Seoul'));
          }
          if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
            return jsonResponse({ weatherAlerts: [] });
          }
          if (url.includes('api.open-meteo.com/v1/forecast')) {
            openMeteoCalls += 1;
            return jsonResponse(makeHourlyBody(dateKey, 'Asia/Seoul'));
          }
          return jsonResponse({}, 404);
        },
        async () => {
          const coords = { lat: 37.11, lon: 127.11, label: 'Google+Hours' };
          const first = (await fetchTomorrowWeather('gps', 'live', coords, 'today')) as Record<string, unknown>;
          assert.equal(first.source, 'google');
          assert.equal(first.tempMin, -2);
          assert.equal(first.tempMax, 6);
          assert.equal(first.hourlySource, 'open-meteo');
          assert.deepEqual(first.hourlySlots, [
            { hour: 8, tempC: -1, feelsLikeC: -4, precipProb: 0 },
            { hour: 14, tempC: 5, feelsLikeC: 2, precipProb: 10 },
            { hour: 19, tempC: 1, feelsLikeC: -2, precipProb: 20 },
          ]);
          assert.equal(openMeteoStartedBeforeGoogleResolved, true);
          assert.equal(googleHourlyCalls, 0);
          assert.equal(openMeteoCalls, 1);

          const omUrl = urls.find((u) => u.includes('api.open-meteo.com/v1/forecast')) || '';
          assert.ok(omUrl.includes(`hourly=${HOURLY_FORECAST_PARAM}`));
          assert.ok(omUrl.includes('timezone=auto'));
          assert.ok(omUrl.includes('forecast_days=3'));
          assert.ok(!omUrl.includes('daily='));
          assert.ok(!omUrl.includes('current='));

          const callsBeforeCacheRead = urls.length;
          const cached = (await fetchTomorrowWeather('gps', 'live', coords, 'today')) as Record<string, unknown>;
          assert.equal(urls.length, callsBeforeCacheRead);
          assert.equal(cached.hourlySource, 'open-meteo');
          assert.deepEqual(cached.hourlySlots, first.hourlySlots);
        }
      );
    } finally {
      for (const t of timers) clearTimeout(t);
    }
  });

  it('leaves the Google answer unchanged without row data when Open-Meteo fails', async () => {
    const dateKey = formatDateKeyInTimeZone(Date.now(), 'Asia/Seoul', 'today');
    assert.ok(dateKey);
    await withWeatherEnv(
      { apiKey: 'test-key' },
      async (input) => {
        const url = toUrlString(input);
        if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
          return jsonResponse(makeGoogleCurrentBody('Asia/Seoul'));
        }
        if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
          return jsonResponse(makeGoogleDailyBody(dateKey, 'Asia/Seoul'));
        }
        if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
          return jsonResponse({ weatherAlerts: [] });
        }
        if (url.includes('api.open-meteo.com/v1/forecast')) {
          return jsonResponse({ error: true }, 500);
        }
        return jsonResponse({}, 404);
      },
      async () => {
        const weather = (await fetchTomorrowWeather(
          'gps',
          'live',
          { lat: 37.22, lon: 127.22, label: 'OM-Fail' },
          'today'
        )) as Record<string, unknown>;
        assert.equal(weather.source, 'google');
        assert.equal(weather.tempMin, -2);
        assert.equal(weather.tempMax, 6);
        assert.equal(weather.hourlySlots, undefined);
        assert.equal(weather.hourlySource, undefined);
      }
    );
  });

  it('cuts off a slow Open-Meteo request near 1.5s without delaying Google beyond the limit', async () => {
    const dateKey = formatDateKeyInTimeZone(Date.now(), 'Asia/Seoul', 'today');
    assert.ok(dateKey);
    let slowTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await withWeatherEnv(
        { apiKey: 'test-key' },
        async (input) => {
          const url = toUrlString(input);
          if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
            return jsonResponse(makeGoogleCurrentBody('Asia/Seoul'));
          }
          if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
            return jsonResponse(makeGoogleDailyBody(dateKey, 'Asia/Seoul'));
          }
          if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
            return jsonResponse({ weatherAlerts: [] });
          }
          if (url.includes('api.open-meteo.com/v1/forecast')) {
            // Intentionally ignores AbortSignal to verify the hard timeout race.
            await new Promise<void>((resolve) => {
              slowTimer = setTimeout(resolve, 10_000);
            });
            return jsonResponse(makeHourlyBody(dateKey, 'Asia/Seoul'));
          }
          return jsonResponse({}, 404);
        },
        async () => {
          const startedAt = Date.now();
          const weather = (await fetchTomorrowWeather(
            'gps',
            'live',
            { lat: 37.33, lon: 127.33, label: 'OM-Slow' },
            'today'
          )) as Record<string, unknown>;
          const elapsed = Date.now() - startedAt;
          assert.equal(weather.source, 'google');
          assert.equal(weather.hourlySlots, undefined);
          assert.equal(weather.hourlySource, undefined);
          assert.ok(elapsed < 2800, `Expected <= 2800ms cutoff, got ${elapsed}ms`);
        }
      );
    } finally {
      if (slowTimer !== null) clearTimeout(slowTimer);
    }
  });

  it('omits row data when Open-Meteo returns null temperatures or odd shapes', async () => {
    const dateKey = formatDateKeyInTimeZone(Date.now(), 'Asia/Seoul', 'today');
    assert.ok(dateKey);
    await withWeatherEnv(
      { apiKey: 'test-key' },
      async (input) => {
        const url = toUrlString(input);
        if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
          return jsonResponse(makeGoogleCurrentBody('Asia/Seoul'));
        }
        if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
          return jsonResponse(makeGoogleDailyBody(dateKey, 'Asia/Seoul'));
        }
        if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
          return jsonResponse({ weatherAlerts: [] });
        }
        if (url.includes('api.open-meteo.com/v1/forecast')) {
          return jsonResponse({
            timezone: 'Asia/Seoul',
            hourly: {
              time: makeDayHours(dateKey),
              temperature_2m: makeDayHours(dateKey).map(() => null),
              apparent_temperature: 'bad',
              precipitation_probability: null,
            },
          });
        }
        return jsonResponse({}, 404);
      },
      async () => {
        const weather = (await fetchTomorrowWeather(
          'gps',
          'live',
          { lat: 37.44, lon: 127.44, label: 'OM-Nulls' },
          'today'
        )) as Record<string, unknown>;
        assert.equal(weather.source, 'google');
        assert.equal(weather.hourlySlots, undefined);
        assert.equal(weather.hourlySource, undefined);
      }
    );
  });

  it('keeps all three hours when the shown day is already past 19:00 and uses place timezone date', async () => {
    // 2026-12-25T02:00:00Z = 2026-12-25 11:00 Asia/Seoul, 2026-12-24 21:00 America/New_York
    const fixedNowMs = Date.parse('2026-12-25T02:00:00Z');
    const nyDate = '2026-12-24';
    await withWeatherEnv(
      { apiKey: 'test-key', nowMs: fixedNowMs },
      async (input) => {
        const url = toUrlString(input);
        if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
          return jsonResponse(makeGoogleCurrentBody('America/New_York'));
        }
        if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
          return jsonResponse(makeGoogleDailyBody(nyDate, 'America/New_York'));
        }
        if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
          return jsonResponse({ weatherAlerts: [] });
        }
        if (url.includes('api.open-meteo.com/v1/forecast')) {
          return jsonResponse(makeHourlyBody(nyDate, 'America/New_York'));
        }
        return jsonResponse({}, 404);
      },
      async () => {
        const weather = (await fetchTomorrowWeather(
          'gps',
          'live',
          { lat: 40.71, lon: -74.01, label: 'NYC-Past' },
          'today'
        )) as Record<string, unknown>;
        assert.equal(weather.source, 'google');
        assert.equal(weather.date, nyDate);
        assert.equal(weather.timezone, 'America/New_York');
        assert.equal(weather.hourlySource, 'open-meteo');
        assert.deepEqual(weather.hourlySlots, [
          { hour: 8, tempC: -1, feelsLikeC: -4, precipProb: 0 },
          { hour: 14, tempC: 5, feelsLikeC: 2, precipProb: 10 },
          { hour: 19, tempC: 1, feelsLikeC: -2, precipProb: 20 },
        ]);
      }
    );
  });

  it('makes only one Open-Meteo request on the path that already uses Open-Meteo', async () => {
    const dateKey = formatDateKeyInTimeZone(Date.now(), 'Asia/Seoul', 'today');
    assert.ok(dateKey);
    let googleCalls = 0;
    let openMeteoForecastCalls = 0;
    await withWeatherEnv(
      { apiKey: null },
      async (input) => {
        const url = toUrlString(input);
        if (url.includes('weather.googleapis.com')) {
          googleCalls += 1;
          return jsonResponse({}, 500);
        }
        if (url.includes('api.open-meteo.com/v1/forecast')) {
          openMeteoForecastCalls += 1;
          return jsonResponse({
            current: {
              temperature_2m: 3,
              relative_humidity_2m: 45,
              weather_code: 0,
              wind_speed_10m: 8,
            },
            daily: {
              time: [dateKey],
              weather_code: [0],
              temperature_2m_min: [-2],
              temperature_2m_max: [6],
              precipitation_probability_max: [10],
              wind_speed_10m_max: [10],
            },
            ...makeHourlyBody(dateKey, 'Asia/Seoul'),
          });
        }
        return jsonResponse({}, 404);
      },
      async () => {
        const weather = (await fetchTomorrowWeather(
          'gps',
          'live',
          { lat: 37.66, lon: 127.66, label: 'OM-Only' },
          'today'
        )) as Record<string, unknown>;
        assert.equal(googleCalls, 0);
        assert.equal(openMeteoForecastCalls, 1);
        assert.equal(weather.source, 'open-meteo');
        assert.equal(weather.hourlySource, undefined);
        assert.deepEqual(weather.hourlySlots, [
          { hour: 8, tempC: -1, feelsLikeC: -4, precipProb: 0 },
          { hour: 14, tempC: 5, feelsLikeC: 2, precipProb: 10 },
          { hour: 19, tempC: 1, feelsLikeC: -2, precipProb: 20 },
        ]);
      }
    );
  });

  it('attaches Open-Meteo hours only when its timezone matches Google clock for the shown date', async () => {
    const summerNowMs = Date.parse('2026-07-15T18:00:00Z');
    await withWeatherEnv(
      { apiKey: 'test-key', nowMs: summerNowMs },
      async (input) => {
        const url = toUrlString(input);
        if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
          return jsonResponse(makeGoogleCurrentBody('America/Denver'));
        }
        if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
          return jsonResponse(makeGoogleDailyBody('2026-07-15', 'America/Denver'));
        }
        if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
          return jsonResponse({ weatherAlerts: [] });
        }
        if (url.includes('api.open-meteo.com/v1/forecast')) {
          if (url.includes('latitude=39.84')) {
            return jsonResponse({ hourly: makeHourlyBody('2026-07-15', 'America/Denver').hourly });
          }
          return jsonResponse(makeHourlyBody('2026-07-15', 'America/Phoenix'));
        }
        return jsonResponse({}, 404);
      },
      async () => {
        const diffClock = (await fetchTomorrowWeather(
          'gps',
          'live',
          { lat: 39.74, lon: -104.99, label: 'Denver-vs-Phoenix-Summer' },
          'today'
        )) as Record<string, unknown>;
        assert.equal(diffClock.source, 'google');
        assert.equal(diffClock.tempMin, -2);
        assert.equal(diffClock.tempMax, 6);
        assert.equal(diffClock.hourlySlots, undefined);
        assert.equal(diffClock.hourlySource, undefined);

        const missingTz = (await fetchTomorrowWeather(
          'gps',
          'live',
          { lat: 39.84, lon: -104.89, label: 'Denver-OM-NoTz' },
          'today'
        )) as Record<string, unknown>;
        assert.equal(missingTz.source, 'google');
        assert.equal(missingTz.hourlySlots, undefined);
        assert.equal(missingTz.hourlySource, undefined);
      }
    );

    const winterNowMs = Date.parse('2026-12-25T18:00:00Z');
    await withWeatherEnv(
      { apiKey: 'test-key', nowMs: winterNowMs },
      async (input) => {
        const url = toUrlString(input);
        if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
          return jsonResponse(makeGoogleCurrentBody('America/Denver'));
        }
        if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
          return jsonResponse(makeGoogleDailyBody('2026-12-25', 'America/Denver'));
        }
        if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
          return jsonResponse({ weatherAlerts: [] });
        }
        if (url.includes('api.open-meteo.com/v1/forecast')) {
          return jsonResponse(makeHourlyBody('2026-12-25', 'America/Phoenix'));
        }
        return jsonResponse({}, 404);
      },
      async () => {
        const sameWinterClock = (await fetchTomorrowWeather(
          'gps',
          'live',
          { lat: 39.94, lon: -104.79, label: 'Denver-vs-Phoenix-Winter' },
          'today'
        )) as Record<string, unknown>;
        assert.equal(sameWinterClock.source, 'google');
        assert.equal(sameWinterClock.hourlySource, 'open-meteo');
        assert.deepEqual(sameWinterClock.hourlySlots, [
          { hour: 8, tempC: -1, feelsLikeC: -4, precipProb: 0 },
          { hour: 14, tempC: 5, feelsLikeC: 2, precipProb: 10 },
          { hour: 19, tempC: 1, feelsLikeC: -2, precipProb: 20 },
        ]);
      }
    );
  });

  it('asks Google again once the cached answer is old', async () => {
    const prevNow = Date.now;
    let nowMs = Date.parse('2026-12-25T03:00:00Z');
    Date.now = () => nowMs;
    let dailyCalls = 0;
    try {
      await withWeatherEnv(
        { apiKey: 'test-key' },
        async (input) => {
          const url = toUrlString(input);
          if (url.includes('currentConditions:lookup')) return jsonResponse(makeGoogleCurrentBody('Asia/Seoul'));
          if (url.includes('forecast/days:lookup')) {
            dailyCalls += 1;
            return jsonResponse(makeGoogleDailyBody('2026-12-25', 'Asia/Seoul'));
          }
          if (url.includes('publicAlerts:lookup')) return jsonResponse({ weatherAlerts: [] });
          return jsonResponse({}, 404);
        },
        async () => {
          const coords = { lat: 37.61, lon: 126.71, label: 'Refresh' };
          await fetchTomorrowWeather('gps', 'live', coords, 'today');
          await fetchTomorrowWeather('gps', 'live', coords, 'today');
          assert.equal(dailyCalls, 1);
          nowMs += 3 * 60 * 60 * 1000;
          await fetchTomorrowWeather('gps', 'live', coords, 'today');
          assert.equal(dailyCalls, 2);
        }
      );
    } finally {
      Date.now = prevNow;
    }
  });

  it('re-checks place date after awaiting hours and retries once for an in-flight caller without looping', async () => {
    const prevNow = Date.now;
    let currentNowMs = Date.parse('2026-12-25T04:59:59Z');
    Date.now = () => currentNowMs;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const waitMs = (ms: number) =>
      new Promise<void>((resolve) => {
        timers.push(setTimeout(resolve, ms));
      });

    try {
      let hourlyStarted = () => {};
      const hourlyStartedPromise = new Promise<void>((resolve) => {
        hourlyStarted = () => resolve();
      });
      let releaseHourly = () => {};
      const hourlyGate = new Promise<void>((resolve) => {
        releaseHourly = () => resolve();
      });
      let googleDailyCalls = 0;
      let omCalls = 0;

      await withWeatherEnv(
        { apiKey: 'test-key' },
        async (input) => {
          const url = toUrlString(input);
          if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
            return jsonResponse(makeGoogleCurrentBody('America/New_York'));
          }
          if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
            googleDailyCalls += 1;
            const servedDate = formatDateKeyInTimeZone(currentNowMs, 'America/New_York', 'today');
            if (!servedDate) return jsonResponse({}, 500);
            return jsonResponse(makeGoogleDailyBody(servedDate, 'America/New_York'));
          }
          if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
            return jsonResponse({ weatherAlerts: [] });
          }
          if (url.includes('api.open-meteo.com/v1/forecast')) {
            omCalls += 1;
            if (omCalls === 1) {
              hourlyStarted();
              await hourlyGate;
              return jsonResponse(makeHourlyBody('2026-12-24', 'America/New_York'));
            }
            return jsonResponse(makeHourlyBody('2026-12-25', 'America/New_York'));
          }
          return jsonResponse({}, 404);
        },
        async () => {
          const coords = { lat: 40.81, lon: -73.91, label: 'NYC-Midnight' };
          const firstPromise = fetchTomorrowWeather('gps', 'live', coords, 'today');
          await hourlyStartedPromise;
          const secondPromise = fetchTomorrowWeather('gps', 'live', coords, 'today');
          // Let Google's fast mock calls settle so the request is waiting only on the hours.
          while (googleDailyCalls === 0) await waitMs(5);
          await waitMs(20);
          // Cross New York midnight while Seoul date stays 2026-12-25 (shared cacheKey).
          currentNowMs = Date.parse('2026-12-25T05:00:01Z');
          releaseHourly();

          const [first, second] = (await Promise.all([firstPromise, secondPromise])) as Array<
            Record<string, unknown>
          >;
          assert.equal(googleDailyCalls, 2);
          assert.equal(first.source, 'google');
          assert.equal(second.source, 'google');
          assert.equal(first.date, '2026-12-25');
          assert.equal(second.date, '2026-12-25');
          assert.equal(first.hourlySource, 'open-meteo');
          assert.equal(second.hourlySource, 'open-meteo');
        }
      );

      currentNowMs = Date.parse('2026-12-24T04:59:59Z');
      let loopGoogleDailyCalls = 0;
      let loopHourlyCalls = 0;

      await withWeatherEnv(
        { apiKey: 'test-key' },
        async (input) => {
          const url = toUrlString(input);
          if (url.includes('weather.googleapis.com/v1/currentConditions:lookup')) {
            return jsonResponse(makeGoogleCurrentBody('America/New_York'));
          }
          if (url.includes('weather.googleapis.com/v1/forecast/days:lookup')) {
            loopGoogleDailyCalls += 1;
            const servedDate = formatDateKeyInTimeZone(currentNowMs, 'America/New_York', 'today');
            if (!servedDate) return jsonResponse({}, 500);
            return jsonResponse(makeGoogleDailyBody(servedDate, 'America/New_York'));
          }
          if (url.includes('weather.googleapis.com/v1/publicAlerts:lookup')) {
            return jsonResponse({ weatherAlerts: [] });
          }
          if (url.includes('api.open-meteo.com/v1/forecast')) {
            loopHourlyCalls += 1;
            while (loopGoogleDailyCalls < loopHourlyCalls) await waitMs(5);
            await waitMs(20);
            currentNowMs += 24 * 60 * 60 * 1000;
            return jsonResponse(makeHourlyBody('2026-12-23', 'America/New_York'));
          }
          return jsonResponse({}, 404);
        },
        async () => {
          const degraded = (await fetchTomorrowWeather(
            'gps',
            'live',
            { lat: 40.91, lon: -73.81, label: 'NYC-Double-Midnight' },
            'today'
          )) as Record<string, unknown>;
          assert.equal(loopGoogleDailyCalls, 2);
          assert.equal(degraded.fallbackUsed, true);
          assert.equal(degraded.weatherUnavailable, true);
          assert.equal(degraded.date, '2026-12-26');
        }
      );
    } finally {
      for (const timer of timers) clearTimeout(timer);
      Date.now = prevNow;
    }
  });
});
