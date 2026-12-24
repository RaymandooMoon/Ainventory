import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-nearby-oauth-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'nearby-oauth.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.GOOGLE_CLIENT_ID = 'unit-google-client.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = ['unit', 'google', 'secret', '1234'].join('_');
process.env.OAUTH_STATE_SECRET = ['unit', 'oauth', 'state', 'secret', '123456'].join('_');
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.GOOGLE_OAUTH_ENABLE_PEOPLE_SCOPES;
delete process.env.GCS_PRIVATE_BUCKET;
delete process.env.GCS_SCRATCH_BUCKET;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

interface CapturedGoogleCall {
  url: string;
  body: Record<string, unknown>;
}

const db = dbMod.default;

describe('API: nearby search approximate location and Google People scope gate', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let peopleFetchCalls = 0;
  let mockGoogleSub = 'google_sub_people_off';
  let mockGoogleEmail = 'people_off@example.com';

  async function registerMember(email: string, displayName: string): Promise<{ token: string }> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const code = String(((await otpRes.json()) as { devOtpCode?: string }).devOtpCode || '');
    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, password: 'Password123!', displayName, gender: 'female' }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as { token: string };
    return { token: body.token };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(
      '/api',
      createApiRouter({
        outboxDir: path.join(tmpDir, 'outbox'),
        exchangeGoogleAuthCode: async () => ({
          idToken: 'fake.id.token',
          accessToken: ['fake', 'google', 'access', 'tok'].join('_'),
        }),
        verifyGoogleIdToken: async () => ({
          sub: mockGoogleSub,
          email: mockGoogleEmail,
          email_verified: true,
          name: 'OAuth Scope Tester',
        }),
        fetchGooglePeopleProfile: async () => {
          peopleFetchCalls += 1;
          return { gender: 'female', age: 29, ageGroup: '20s' };
        },
      })
    );
    await new Promise<void>((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
        resolve();
      });
      server = listener;
    });
  });

  after(async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.GOOGLE_OAUTH_ENABLE_PEOPLE_SCOPES;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof dbMod.closeAndFlushDatabase === 'function') dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rounds coordinates to 2 decimals for nearby care search only, keeping chosen places and shop directions exact', async () => {
    const member = await registerMember('maps_approx_member@example.com', 'Maps Member');
    process.env.GOOGLE_MAPS_API_KEY = ['unit', 'maps', 'key', 'fixture'].join('_');

    const capturedGoogleCalls: CapturedGoogleCall[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://places.googleapis.com/v1/')) {
        const parsedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        capturedGoogleCalls.push({ url, body: parsedBody });
        if (url.endsWith('/places:autocomplete')) {
          return new Response(
            JSON.stringify({
              suggestions: [
                {
                  placePrediction: {
                    placeId: 'ChIJ_place_exact_001',
                    text: { text: '강남역' },
                    structuredFormat: { mainText: { text: '강남역' }, secondaryText: { text: '서울' } },
                    types: ['transit_station'],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            places: [
              {
                id: 'ChIJ_shop_exact_001',
                displayName: { text: '아틀리에 세탁소' },
                formattedAddress: '서울시 강남구 테헤란로 123',
                location: { latitude: 37.518912, longitude: 127.049123 },
                rating: 4.8,
                userRatingCount: 42,
                currentOpeningHours: { openNow: true },
                primaryType: 'laundry',
                primaryTypeDisplayName: { text: '세탁소' },
                googleMapsUri: 'https://maps.google.com/?cid=987654321',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(input, init);
    }) as typeof globalThis.fetch;

    try {
      // 1) 주변 세탁소 검색은 서버에서도 소수 둘째 자리로 반올림해 Google에 보낸다.
      const nearbyRes = await fetch(`${baseUrl}/api/maps/nearby-care`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify({
          lat: 37.517284,
          lng: 127.047319,
          serviceType: 'dry_clean',
          languageCode: 'ko',
          radiusMeters: 3000,
        }),
      });
      assert.equal(nearbyRes.status, 200);
      const nearbyBody = (await nearbyRes.json()) as {
        center: { lat: number; lng: number };
        shops: Array<{ lat: number; lng: number; googleMapsUri: string | null }>;
      };

      assert.equal(capturedGoogleCalls.length, 1);
      const nearbyBias = capturedGoogleCalls[0].body.locationBias as {
        circle: { center: { latitude: number; longitude: number } };
      };
      assert.equal(nearbyBias.circle.center.latitude, 37.52);
      assert.equal(nearbyBias.circle.center.longitude, 127.05);
      assert.deepEqual(nearbyBody.center, { lat: 37.52, lng: 127.05 });

      // 매장 자체 좌표와 길찾기 링크는 정확하게 유지한다.
      assert.equal(nearbyBody.shops.length, 1);
      assert.equal(nearbyBody.shops[0].lat, 37.518912);
      assert.equal(nearbyBody.shops[0].lng, 127.049123);
      assert.equal(nearbyBody.shops[0].googleMapsUri, 'https://maps.google.com/?cid=987654321');

      // 2) 회원이 직접 고른 장소 검색과 자동완성은 원래 좌표를 그대로 전달한다.
      const searchRes = await fetch(`${baseUrl}/api/maps/search-places`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify({
          input: '성수 카페',
          languageCode: 'ko',
          lat: 37.544512,
          lng: 127.056789,
        }),
      });
      assert.equal(searchRes.status, 200);
      const searchBias = capturedGoogleCalls[1].body.locationBias as {
        circle: { center: { latitude: number; longitude: number } };
      };
      assert.equal(searchBias.circle.center.latitude, 37.544512);
      assert.equal(searchBias.circle.center.longitude, 127.056789);

      const acRes = await fetch(`${baseUrl}/api/maps/autocomplete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${member.token}`,
        },
        body: JSON.stringify({
          input: '강남역',
          languageCode: 'ko',
          lat: 37.497912,
          lng: 127.027634,
        }),
      });
      assert.equal(acRes.status, 200);
      const acBias = capturedGoogleCalls[2].body.locationBias as {
        circle: { center: { latitude: number; longitude: number } };
      };
      assert.equal(acBias.circle.center.latitude, 37.497912);
      assert.equal(acBias.circle.center.longitude, 127.027634);
    } finally {
      globalThis.fetch = origFetch;
      delete process.env.GOOGLE_MAPS_API_KEY;
    }

    // 3) 브라우저 컴포넌트도 주변 검색 요청 전에 소수 둘째 자리로 반올림한다.
    const modalSource = fs.readFileSync(path.resolve('src/components/NearbyCareMapModal.jsx'), 'utf8');
    assert.equal(modalSource.includes('.toFixed(5)'), false, 'NearbyCareMapModal must not send 5-decimal coords');
    assert.match(modalSource, /\.toFixed\(2\)/);
    const clientSource = fs.readFileSync(path.resolve('src/services/mapsClientService.ts'), 'utf8');
    assert.match(clientSource, /lat: Number\(Number\(lat\)\.toFixed\(2\)\)/);
    assert.match(clientSource, /lng: Number\(Number\(lng\)\.toFixed\(2\)\)/);
    assert.match(modalSource, /roundApproxCoord\(pos\.coords\.latitude\)/);
    assert.match(modalSource, /roundApproxCoord\(pos\.coords\.longitude\)/);
    assert.match(modalSource, /href=\{shop\.googleMapsUri\}/);
  });

  it('calls fetchGooglePeopleProfile in Google OAuth callback only when People scopes flag is enabled', async () => {
    async function runGoogleCallbackFlow(): Promise<string> {
      const startRes = await fetch(`${baseUrl}/api/auth/google/start`, {
        method: 'GET',
        redirect: 'manual',
      });
      assert.equal(startRes.status, 302);
      const authLocation = String(startRes.headers.get('location') || '');
      const state = new URL(authLocation).searchParams.get('state') || '';
      assert.ok(state.length > 0, 'start endpoint must issue an OAuth state');

      const rawSetCookie = String(startRes.headers.get('set-cookie') || '');
      const cookieMatch = rawSetCookie.match(/ainv_google_oauth=[^;]+/);
      assert.ok(cookieMatch, 'start endpoint must set OAuth state cookie');

      const cbRes = await fetch(
        `${baseUrl}/api/auth/google/callback?code=unit_code&state=${encodeURIComponent(state)}`,
        {
          method: 'GET',
          headers: { Cookie: cookieMatch[0] },
          redirect: 'manual',
        }
      );
      assert.equal(cbRes.status, 302);
      return String(cbRes.headers.get('location') || '');
    }

    // 플래그가 꺼져 있으면 People API를 호출하지 않아야 한다.
    delete process.env.GOOGLE_OAUTH_ENABLE_PEOPLE_SCOPES;
    peopleFetchCalls = 0;
    mockGoogleSub = 'google_sub_people_off';
    mockGoogleEmail = 'people_off@example.com';

    const locOff = await runGoogleCallbackFlow();
    assert.match(locOff, /auth_result=google_new/);
    assert.equal(peopleFetchCalls, 0, 'fetchGooglePeopleProfile must not run when People scopes are off');

    // 플래그가 켜져 있으면 People API를 호출하고 성별·연령대 초기값을 채운다.
    process.env.GOOGLE_OAUTH_ENABLE_PEOPLE_SCOPES = '1';
    mockGoogleSub = 'google_sub_people_on';
    mockGoogleEmail = 'people_on@example.com';

    const locOn = await runGoogleCallbackFlow();
    assert.match(locOn, /auth_result=google_new/);
    assert.equal(peopleFetchCalls, 1, 'fetchGooglePeopleProfile must run when People scopes are enabled');

    const createdUser = (await db
      .prepare('SELECT gender, age_group FROM users WHERE lower(email) = ?')
      .get('people_on@example.com')) as { gender: string | null; age_group: string | null } | undefined;
    assert.equal(createdUser?.gender, 'female');
    assert.equal(createdUser?.age_group, '20s');
  });
});
