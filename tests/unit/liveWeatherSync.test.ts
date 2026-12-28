import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DirectOpenMeteoWeather } from '../../src/utils/liveWeatherClient.ts';
import {
  formatWeatherUnavailableBadge,
  startLiveWeatherSync,
} from '../../src/dev-hq/exec-slice/liveWeatherSync.ts';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const sampleRainWeather: DirectOpenMeteoWeather = {
  cityKey: 'tokyo',
  cityName: '도쿄',
  latitude: 35.6762,
  longitude: 139.6503,
  date: '2026-12-26',
  dayTarget: 'today',
  scenarioKey: 'live',
  source: 'open-meteo',
  condition: '비 예보',
  weatherCode: 63,
  tempMin: 8,
  tempMax: 14,
  avgTemp: 11,
  tempC: 12,
  currentTemp: 12,
  currentWeatherCode: 63,
  diurnalSwing: 6,
  precipProb: 80,
  windSpeed: 10,
  humidity: 80,
  sunrise: null,
  sunset: null,
  isRainy: true,
  isRaining: true,
  isSnowy: false,
  isWindy: false,
  isSimulated: false,
  fallbackUsed: false,
  weatherUnavailable: false,
  recommendedMotion: 'umbrella',
  summary: '비',
  weatherTip: '우산',
  weatherTipEn: 'Umbrella',
};

describe('startLiveWeatherSync', () => {
  it('resets weather on start, says when it could not be read, and stops after bounded retries', async () => {
    const badges: string[] = [];
    const weathers: Array<[string, number | null]> = [];
    const scheduled: Array<{ fn: () => void; ms: number }> = [];
    let calls = 0;

    const stop = startLiveWeatherSync({
      cityKey: 'tokyo',
      cityName: '도쿄',
      lat: 35.6762,
      lon: 139.6503,
      retryMs: [100, 200],
      onBadge: (text) => badges.push(text),
      onWeather: (weather, level) => weathers.push([weather, level]),
      fetchWeather: async () => {
        calls += 1;
        if (calls === 2) throw new Error('offline');
        return null;
      },
      setTimer: (fn, ms) => {
        scheduled.push({ fn, ms });
        return scheduled.length as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: () => {},
    });

    await flush();
    assert.deepEqual(weathers, [['clear', 2]], 'cleared once at the start, not again on each failed read');
    assert.deepEqual(badges, ['도쿄 날씨 확인 중', formatWeatherUnavailableBadge('도쿄')]);
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].ms, 100);

    scheduled[0].fn();
    await flush();
    assert.equal(calls, 2);
    assert.equal(scheduled.length, 2);
    assert.equal(scheduled[1].ms, 200);

    scheduled[1].fn();
    await flush();
    assert.equal(calls, 3);
    assert.equal(scheduled.length, 2);
    assert.equal(badges.at(-1), '도쿄 날씨 확인 안 됨');
    assert.equal(weathers.length, 1);
    stop();
  });

  it('recovers on retry and cancels pending retry timers on cleanup', async () => {
    const badges: string[] = [];
    const weathers: Array<[string, number | null]> = [];
    const scheduled: Array<{ id: number; fn: () => void }> = [];
    const cleared: number[] = [];
    let calls = 0;

    const stop = startLiveWeatherSync({
      cityKey: 'tokyo',
      cityName: '도쿄',
      lat: 35.6762,
      lon: 139.6503,
      retryMs: [100, 200],
      onBadge: (text) => badges.push(text),
      onWeather: (weather, level) => weathers.push([weather, level]),
      fetchWeather: async () => {
        calls += 1;
        return calls === 1 ? null : sampleRainWeather;
      },
      setTimer: (fn) => {
        const id = scheduled.length + 1;
        scheduled.push({ id, fn });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: (id) => cleared.push(id as unknown as number),
    });

    await flush();
    assert.equal(scheduled.length, 1);
    scheduled[0].fn();
    await flush();
    assert.equal(badges.at(-1), '도쿄 12° · 보통 비');
    assert.deepEqual(weathers.at(-1), ['rain', 2]);
    assert.equal(scheduled.length, 1);

    let pendingId = 0;
    const stopEarly = startLiveWeatherSync({
      cityKey: 'seoul',
      cityName: '서울',
      lat: 37.5665,
      lon: 126.978,
      retryMs: [100],
      onBadge: () => {},
      onWeather: () => {},
      fetchWeather: async () => null,
      setTimer: () => {
        pendingId = 99;
        return pendingId as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: (id) => cleared.push(id as unknown as number),
    });
    await flush();
    stopEarly();
    assert.deepEqual(cleared, [99]);
    stop();
  });
});
