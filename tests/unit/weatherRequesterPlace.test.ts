import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { fetchTomorrowWeather as fetchWeatherUntyped } from '../../server/engine.js';

type Place = { lat: number; lon: number; label: string };
type Answer = { cityName: string; latitude: number; longitude: number };
const fetchTomorrowWeather = fetchWeatherUntyped as unknown as (
  cityKey: string,
  scenario: string,
  place: Place
) => Promise<Answer>;

const realFetch = globalThis.fetch;

describe('shared weather cache keeps each requester’s own place', () => {
  before(() => {
    globalThis.fetch = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      throw new Error('offline');
    }) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
  });

  it('never hands one member’s place name or coordinates to another member nearby', async () => {
    const first = { lat: 37.51234, lon: 127.04321, label: 'First member home' };
    const second = { lat: 37.51111, lon: 127.04444, label: 'Second member office' };
    const [a, b] = await Promise.all([
      fetchTomorrowWeather('seoul', 'live', first),
      fetchTomorrowWeather('seoul', 'live', second),
    ]);
    const c = await fetchTomorrowWeather('seoul', 'live', { ...second, label: 'Third member cafe' });

    assert.equal(a.cityName, first.label);
    assert.equal(b.cityName, second.label);
    assert.equal(c.cityName, 'Third member cafe');
    for (const answer of [b, c]) {
      assert.equal(answer.latitude, second.lat);
      assert.equal(answer.longitude, second.lon);
      assert.ok(!JSON.stringify(answer).includes(first.label));
      assert.ok(!JSON.stringify(answer).includes(String(first.lat)));
    }
  });
});
