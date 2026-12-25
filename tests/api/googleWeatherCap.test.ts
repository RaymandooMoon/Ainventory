import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'google-weather-cap-'));
process.env.AINVENTORY_DB_PATH = path.join(dir, 'test.db');
process.env.GOOGLE_MAPS_API_KEY = 'test-key';
const { default: db, closeAndFlushDatabase, initDb } = await import('../../server/db.js');
await initDb();
const { GOOGLE_WEATHER_REFRESHES_PER_DAY, fetchGoogleWeatherSnapshot, googleWeatherBudget, takeGoogleWeatherRefresh } =
  await import('../../server/googleWeatherService.js');
const { fetchTomorrowWeather } = await import('../../server/engine.js');

const prevFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = prevFetch;
  await closeAndFlushDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the most calls the cap can allow stay under the free 10,000 a month', () => {
  assert.equal(GOOGLE_WEATHER_REFRESHES_PER_DAY * 3 * 31, 8928);
});

test('counts all callers together, refuses past the cap, and starts again on the next Pacific day, as Google bills', async () => {
  const day = Date.parse('2030-01-05T10:00:00Z');
  const taken = await Promise.all(
    Array.from({ length: GOOGLE_WEATHER_REFRESHES_PER_DAY + 5 }, () => takeGoogleWeatherRefresh(db, day))
  );
  assert.equal(taken.filter(Boolean).length, GOOGLE_WEATHER_REFRESHES_PER_DAY);
  assert.equal(await takeGoogleWeatherRefresh(db, Date.parse('2030-01-06T07:59:59Z')), false);
  assert.equal(await takeGoogleWeatherRefresh(db, Date.parse('2030-01-06T08:00:00Z')), true);
});

test('makes no call when the count cannot be kept', async () => {
  const broken = { exec: async () => { throw new Error('database down'); } };
  assert.equal(await takeGoogleWeatherRefresh(broken), false);
});

test('past the cap Google is not asked and the free source answers under its own name', async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  const hosts: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    hosts.push(url.host);
    if (url.host !== 'api.open-meteo.com') return Response.json({}, { status: 404 });
    return Response.json({
      timezone: 'Asia/Seoul',
      daily: {
        time: [today], weather_code: [0], temperature_2m_max: [3], temperature_2m_min: [-5],
        precipitation_probability_max: [0], wind_speed_10m_max: [4],
      },
      current: { temperature_2m: 1, weather_code: 0, relative_humidity_2m: 40, wind_speed_10m: 4 },
    });
  }) as typeof fetch;
  const place = { lat: 37.11, lon: 127.22, label: 'Cap' };
  const take = googleWeatherBudget.take;
  googleWeatherBudget.take = async () => false;
  try {
    const direct = await fetchGoogleWeatherSnapshot({ ...place, cityKey: 'gps', cityName: 'Cap', targetDateStr: today });
    assert.deepEqual(direct, { weather: null, quotaExceeded: false, reason: 'daily_call_cap' });
    const weather = await fetchTomorrowWeather('gps', 'live', place, 'today');
    assert.equal(weather.source, 'open-meteo');
    assert.equal(weather.tempMin, -5);
    assert.equal(weather.quotaFallbackTriggered, false, 'no "Google quota reached" banner for our own cap');
  } finally {
    googleWeatherBudget.take = take;
  }
  assert.equal(hosts.includes('weather.googleapis.com'), false);
});
