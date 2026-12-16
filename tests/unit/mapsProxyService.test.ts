// Google Places proxy: input validation, upstream mapping, error/timeout translation
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  autocompletePlaces,
  getPlaceDetails,
  getServerGoogleMapsApiKey,
  searchNearbyCareShops,
  searchPlacesWithLocation,
} from '../../server/mapsProxyService.js';

const realFetch = globalThis.fetch;
const savedKey = process.env.GOOGLE_MAPS_API_KEY;
const savedViteKey = process.env.VITE_GOOGLE_MAPS_API_KEY;
let calls: Array<{ url: string; init: RequestInit }> = [];

function respond(status: number, body: unknown) {
  globalThis.fetch = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

beforeEach(() => {
  calls = [];
  process.env.GOOGLE_MAPS_API_KEY = 'test-maps-key';
  delete process.env.VITE_GOOGLE_MAPS_API_KEY;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (savedKey === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
  else process.env.GOOGLE_MAPS_API_KEY = savedKey;
  if (savedViteKey !== undefined) process.env.VITE_GOOGLE_MAPS_API_KEY = savedViteKey;
});

const PLACE_ID = 'ChIJabcdefgh1234';

test('every endpoint returns 503 MAPS_NOT_CONFIGURED without a key', async () => {
  delete process.env.GOOGLE_MAPS_API_KEY;
  assert.equal(getServerGoogleMapsApiKey(), null);
  for (const run of [
    () => autocompletePlaces({ input: 'seoul' }),
    () => getPlaceDetails({ placeId: PLACE_ID }),
    () => searchNearbyCareShops({ lat: 37.5, lng: 127 }),
    () => searchPlacesWithLocation({ input: 'seoul' }),
  ]) {
    await assert.rejects(run, (err: { status: number; code: string }) => err.status === 503 && err.code === 'MAPS_NOT_CONFIGURED');
  }
});

test('autocomplete skips short input, sends bias + session token, and filters unsafe ids', async () => {
  assert.deepEqual(await autocompletePlaces({ input: 'a' }), { suggestions: [] });
  assert.equal(calls.length, 0);

  respond(200, {
    suggestions: [
      { placePrediction: { placeId: PLACE_ID, text: { text: '강남역' }, structuredFormat: { secondaryText: { text: '서울' } }, types: ['station'] } },
      { placePrediction: { placeId: 'bad id!', text: { text: 'x' } } },
      {},
    ],
  });
  const out = await autocompletePlaces({ input: '  강남  ', sessionToken: 'session-123456', lat: 37.5, lng: 127, regionCode: 'zz9', languageCode: 'en' });
  assert.equal(out.suggestions.length, 1);
  assert.equal(out.suggestions[0].mainText, '강남역');
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.input, '강남');
  assert.equal(body.regionCode, 'KR');
  assert.equal(body.languageCode, 'en');
  assert.equal(body.sessionToken, 'session-123456');
  assert.equal(body.locationBias.circle.center.latitude, 37.5);
  assert.equal((calls[0].init.headers as Record<string, string>)['X-Goog-Api-Key'], 'test-maps-key');
});

test('place details validates the id and requires coordinates', async () => {
  await assert.rejects(() => getPlaceDetails({ placeId: '../etc' }), { code: 'INVALID_PLACE_ID' });

  respond(200, { id: PLACE_ID, displayName: { text: 'Shop' }, location: { latitude: 37.5, longitude: 127 }, googleMapsUri: 'http://insecure' });
  const ok = await getPlaceDetails({ placeId: PLACE_ID, sessionToken: 'session-123456' });
  assert.equal(ok.place.name, 'Shop');
  assert.equal(ok.place.googleMapsUri, null);
  assert.match(calls[0].url, /sessionToken=session-123456/);

  respond(200, { id: PLACE_ID, location: { latitude: 999, longitude: 0 } });
  await assert.rejects(() => getPlaceDetails({ placeId: PLACE_ID }), { code: 'PLACE_LOCATION_MISSING' });
});

test('care shop search validates coords, clamps radius, and sorts by distance', async () => {
  await assert.rejects(() => searchNearbyCareShops({ lat: 'x', lng: 127 }), { code: 'INVALID_COORDS' });

  respond(200, {
    places: [
      { id: 'far', displayName: { text: 'Far' }, location: { latitude: 37.6, longitude: 127 }, rating: 4.56, userRatingCount: 10.4, currentOpeningHours: { openNow: true }, googleMapsUri: 'https://maps/far' },
      { id: 'near', displayName: { text: 'Near' }, location: { latitude: 37.501, longitude: 127 } },
      { id: 'nameless', displayName: { text: '' }, location: { latitude: 37.5, longitude: 127 } },
      { id: 'nowhere', displayName: { text: 'Nowhere' } },
    ],
  });
  const out = await searchNearbyCareShops({ lat: 37.5, lng: 127, serviceType: 'unknown', radiusMeters: 99_999, languageCode: 'en' });
  assert.equal(out.serviceType, 'dry_clean');
  assert.deepEqual(out.shops.map((s: { name: string }) => s.name), ['Near', 'Far']);
  assert.equal(out.shops[1].rating, 4.6);
  assert.equal(out.shops[1].openNow, true);
  assert.equal(out.shops[0].rating, null);
  const body = JSON.parse(String(calls[0].init.body));
  assert.equal(body.locationBias.circle.radius, 15000);
  assert.equal(body.textQuery, 'dry cleaner');
});

test('location search returns only complete candidates', async () => {
  assert.deepEqual(await searchPlacesWithLocation({ input: '' }), { places: [] });
  respond(200, {
    places: [
      { id: PLACE_ID, displayName: { text: 'Main' }, formattedAddress: 'Addr', location: { latitude: 37.5, longitude: 127 } },
      { id: PLACE_ID, displayName: { text: 'NoAddr' }, location: { latitude: 37.5, longitude: 127 } },
      { id: 'bad', displayName: { text: 'Bad' }, location: { latitude: 37.5, longitude: 127 } },
    ],
  });
  const out = await searchPlacesWithLocation({ input: 'cafe', lat: 37.5, lng: 127, regionCode: 'kr' });
  assert.deepEqual(out.places.map((p: { fullText: string }) => p.fullText), ['Main · Addr', 'NoAddr']);
  assert.equal(JSON.parse(String(calls[0].init.body)).regionCode, 'KR');
});

test('upstream errors map to quota 429, passthrough status, or timeout 504', async () => {
  respond(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } });
  await assert.rejects(() => autocompletePlaces({ input: 'seoul' }), { status: 429, code: 'RESOURCE_EXHAUSTED' });

  respond(403, { error: { status: 'PERMISSION_DENIED', message: 'key restricted' } });
  await assert.rejects(() => autocompletePlaces({ input: 'seoul' }), { status: 403, code: 'PERMISSION_DENIED' });

  globalThis.fetch = (async () => {
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  }) as typeof fetch;
  await assert.rejects(() => autocompletePlaces({ input: 'seoul' }), { status: 504, code: 'MAPS_TIMEOUT' });
});
