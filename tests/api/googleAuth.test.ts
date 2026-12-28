import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-google-auth-test-'));
const isolatedDbPath = path.join(tmpDir, 'test-ainventory-google.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.VITE_GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;
delete process.env.OAUTH_STATE_SECRET;

const [{ default: express }, { createApiRouter }, { createVtonRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/vtonRouter.js'),
  import('../../server/db.js'),
]);

function extractCookies(res: Response): string[] {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

function getCookiePair(cookies: string[], name: string): string {
  const found = cookies.find((c) => c.startsWith(`${name}=`));
  return found ? found.split(';')[0] : '';
}

describe('Google OAuth 2.0 / OIDC (PKCE + ID Token + Account Linking) API Integration Tests', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const mockClientId = 'test-mock-client-id.apps.googleusercontent.com';
  const mockClientSecret = 'test-mock-google-client-secret-value';

  // Configurable mock verifier & code exchanger
  let mockVerifierOutcome: 'success' | 'aud_mismatch' | 'invalid_token' = 'success';
  let mockSub = 'google_sub_test_001';
  let mockEmail = 'atelier_tester@gmail.com';
  let mockName = '아틀리에 테스트 회원';
  let lastExpectedNonce: string | undefined;
  let lastExchangedVerifier: string | undefined;

  const fakeGoogleVerifier = async (
    _credential: string,
    expectedClientId: string,
    opts?: { expectedNonce?: string }
  ) => {
    lastExpectedNonce = opts?.expectedNonce;
    if (mockVerifierOutcome === 'invalid_token') {
      throw new Error('Invalid token');
    }
    if (mockVerifierOutcome === 'aud_mismatch') {
      throw new Error('Google token audience mismatch');
    }
    return {
      sub: mockSub,
      email: mockEmail,
      email_verified: true,
      name: mockName,
      aud: expectedClientId,
      iss: 'https://accounts.google.com',
      nonce: opts?.expectedNonce,
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
  };

  let mockPeopleProfile: { gender: string | null; age: number | null; ageGroup: string | null } = {
    gender: null,
    age: null,
    ageGroup: null,
  };

  const fakeGoogleCodeExchanger = async ({
    code,
    codeVerifier,
  }: {
    code: string;
    codeVerifier: string;
  }) => {
    lastExchangedVerifier = codeVerifier;
    if (code === 'bad_code') {
      throw new Error('Google token exchange failed (400)');
    }
    return { idToken: 'mock_header.mock_payload.mock_sig', accessToken: `mock_access_${code}` };
  };

  const fakeGooglePeopleFetcher = async () => mockPeopleProfile;
  let onboardingAnalyzerCalls = 0;
  const fakeOnboardingPhotoAnalyzer = async () => {
    onboardingAnalyzerCalls += 1;
    return {
      gender: 'female',
      ageGroup: '20s',
      estimatedHeightCm: 164,
      estimatedWeightKg: 54,
      estimatedBodyFatPct: 21.0,
      inbodyType: 'slim',
      photoScope: 'full_body',
      confidence: 'high',
      summaryKo: '균형 잡힌 슬림 실루엣과 낮은 체지방 비율',
      summaryEn: 'Slender balanced silhouette with lean body composition',
    };
  };

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use('/api/vton', createVtonRouter());
    app.use(
      '/api',
      createApiRouter({
        verifyGoogleIdToken: fakeGoogleVerifier,
        exchangeGoogleAuthCode: fakeGoogleCodeExchanger,
        fetchGooglePeopleProfile: fakeGooglePeopleFetcher,
        onboardingPhotoAnalyzer: fakeOnboardingPhotoAnalyzer,
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.VITE_GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      await Promise.resolve(dbMod.closeAndFlushDatabase());
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns 400 MALFORMED_CREDENTIAL on empty or invalid credential format', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;

    const res1 = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: '' }),
    });
    assert.equal(res1.status, 400);
    const body1 = await res1.json();
    assert.equal(body1.success, false);

    const res2 = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'not-a-valid-jwt' }),
    });
    assert.equal(res2.status, 400);
    const body2 = await res2.json();
    assert.equal(body2.success, false);
    assert.equal(body2.code, 'MALFORMED_CREDENTIAL');
  });

  it('returns 503 google_sign_in_not_configured when GOOGLE_CLIENT_ID is missing', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.VITE_GOOGLE_CLIENT_ID;

    const cfgRes = await fetch(`${baseUrl}/api/auth/config`);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.googleEnabled, false);
    assert.equal(cfg.googleOAuthCodeFlowEnabled, false);

    const res = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'part1.part2.part3' }),
    });

    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.error, 'google_sign_in_not_configured');
    assert.equal(body.code, 'GOOGLE_AUTH_NOT_CONFIGURED');

    const startRes = await fetch(`${baseUrl}/api/auth/google/start`, { redirect: 'manual' });
    assert.equal(startRes.status, 503);
  });

  it('returns 401 on verifier failure (e.g. audience mismatch or invalid signature)', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;
    mockVerifierOutcome = 'aud_mismatch';

    const res = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'part1.part2.part3' }),
    });

    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'INVALID_GOOGLE_TOKEN');
  });

  it('successfully creates new user (with profileCompleted=false) and issues session on valid Google ID token', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;
    mockVerifierOutcome = 'success';
    mockSub = 'google_unique_sub_12345';
    mockEmail = 'atelier_user12345@gmail.com';
    mockName = '아틀리에 테스트 회원';

    const res = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'header.payload.signature' }),
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.isNewUser, true);
    assert.ok(body.token);
    assert.ok(body.user);
    assert.equal(body.user.email, mockEmail);
    assert.equal(body.user.displayName, '아틀리에 테스트 회원');
    assert.equal(body.user.profileCompleted, false);
    assert.ok(Array.isArray(body.user.linkedProviders));
    assert.ok(
      body.user.linkedProviders.some((p: { provider: string }) => p.provider === 'google')
    );

    // Google-only account cannot unlink its last auth method
    const unlinkRes = await fetch(`${baseUrl}/api/auth/providers/google`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${body.token}` },
    });
    assert.equal(unlinkRes.status, 400);
    const unlinkBody = await unlinkRes.json();
    assert.equal(unlinkBody.code, 'LAST_AUTH_METHOD');

    // Subsequent login returns existing user with same sub
    const res2 = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'header.payload.signature' }),
    });

    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.ok, true);
    assert.equal(body2.isNewUser, false);
    assert.equal(body2.user.username, body.user.username);
  });

  it('completes OAuth 2.0 PKCE start -> callback flow with HttpOnly session cookie, state CSRF check, and Open Redirect protection', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;
    process.env.GOOGLE_CLIENT_SECRET = mockClientSecret;
    mockVerifierOutcome = 'success';
    mockSub = 'google_pkce_sub_999';
    mockEmail = 'pkce_member@gmail.com';
    mockName = 'PKCE Member';

    // 1. Discovery reports PKCE flow enabled
    const cfgRes = await fetch(`${baseUrl}/api/auth/config`);
    const cfg = await cfgRes.json();
    assert.equal(cfg.googleEnabled, true);
    assert.equal(cfg.googleOAuthCodeFlowEnabled, true);

    // 2. Start with malicious returnTo -> sanitized back to /app
    const startRes = await fetch(
      `${baseUrl}/api/auth/google/start?returnTo=${encodeURIComponent('https://evil.com/phish')}`,
      { redirect: 'manual' }
    );
    assert.equal(startRes.status, 302);
    const authLocation = new URL(startRes.headers.get('location') || '');
    assert.equal(authLocation.origin, 'https://accounts.google.com');
    assert.equal(authLocation.searchParams.get('code_challenge_method'), 'S256');
    const state = authLocation.searchParams.get('state') || '';
    const nonce = authLocation.searchParams.get('nonce') || '';
    assert.ok(state.length >= 16);
    assert.ok(nonce.length >= 16);

    const startCookies = extractCookies(startRes);
    const oauthCookiePair = getCookiePair(startCookies, 'ainv_google_oauth');
    assert.ok(oauthCookiePair.startsWith('ainv_google_oauth='));
    assert.match(startCookies.join('\n'), /HttpOnly/i);
    assert.match(startCookies.join('\n'), /SameSite=Lax/i);

    // 3. State mismatch is rejected cleanly without setting session cookie
    const badStateRes = await fetch(
      `${baseUrl}/api/auth/google/callback?code=ok_code&state=wrong_state`,
      {
        redirect: 'manual',
        headers: { Cookie: oauthCookiePair },
      }
    );
    assert.equal(badStateRes.status, 302);
    assert.equal(
      badStateRes.headers.get('location'),
      '/app/login?auth_error=oauth_state_mismatch'
    );
    assert.equal(getCookiePair(extractCookies(badStateRes), 'ainventory_token'), '');

    // 4. Valid callback creates user with profileCompleted=false, issues HttpOnly session cookie, clears state cookie
    const cbRes = await fetch(
      `${baseUrl}/api/auth/google/callback?code=valid_code_123&state=${encodeURIComponent(state)}`,
      {
        redirect: 'manual',
        headers: { Cookie: oauthCookiePair },
      }
    );
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get('location'), '/app?auth_result=google_new');
    assert.equal(lastExpectedNonce, nonce);
    assert.ok(lastExchangedVerifier && lastExchangedVerifier.length >= 32);

    const cbCookies = extractCookies(cbRes);
    const sessionCookiePair = getCookiePair(cbCookies, 'ainventory_token');
    assert.ok(sessionCookiePair.startsWith('ainventory_token='));
    assert.ok(
      cbCookies.some((c) => c.startsWith('ainv_google_oauth=') && c.includes('Max-Age=0')),
      'must immediately expire one-time OAuth state cookie'
    );

    // 5. Session cookie authenticates GET /api/auth/me seamlessly
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: sessionCookiePair },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.user.email, 'pkce_member@gmail.com');
    assert.equal(meBody.user.profileCompleted, false);
  });

  it('[UPM-ACCT-04] returns browser deletion sign-in and cancellation to the web page', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;
    process.env.GOOGLE_CLIENT_SECRET = mockClientSecret;
    mockVerifierOutcome = 'success';
    mockSub = 'browser_deletion_fixture';
    mockEmail = 'browser-delete@example.com';
    const start = await fetch(baseUrl + '/api/auth/google/start?returnTo=%2Faccount%2Fdelete', { redirect: 'manual' });
    const state = new URL(start.headers.get('location') || '').searchParams.get('state');
    assert.ok(state);
    const callback = (params: string, cookie = '') =>
      fetch(baseUrl + '/api/auth/google/callback?state=' + encodeURIComponent(state) + '&' + params, {
        redirect: 'manual', headers: { Cookie: cookie },
      });
    const cancelled = await callback('error=access_denied');
    assert.equal(cancelled.headers.get('location'), '/account/delete?auth_error=access_denied');
    const expired = await callback('code=expired');
    assert.equal(expired.headers.get('location'), '/account/delete?auth_error=oauth_state_invalid');
    const cookie = getCookiePair(extractCookies(start), 'ainv_google_oauth');
    const withoutState = await fetch(baseUrl + '/api/auth/google/callback?error=access_denied', {
      redirect: 'manual', headers: { Cookie: cookie },
    });
    assert.equal(withoutState.headers.get('location'), '/account/delete?auth_error=access_denied');
    const signedIn = await callback('code=fixture', cookie);
    assert.equal(signedIn.headers.get('location'), '/account/delete?auth_result=google_new');
  });

  it('blocks email-collision ATO on Google login and allows explicit authenticated account linking & unlinking', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;
    process.env.GOOGLE_CLIENT_SECRET = mockClientSecret;
    process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

    const conflictEmail = 'existing_email_owner@example.com';

    // 1. Register verified email/password account first
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'emailowner',
        email: conflictEmail,
        password: 'StrongPassword123!',
        displayName: 'Email Owner',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: regBody.verificationToken,
        issueSession: true,
      }),
    });
    assert.equal(verifyRes.status, 200);
    const emailSessionCookie = getCookiePair(extractCookies(verifyRes), 'ainventory_token');
    assert.ok(emailSessionCookie);

    // 2. Unauthenticated Google login with colliding email -> 409 ACCOUNT_EMAIL_CONFLICT (ATO prevented)
    mockVerifierOutcome = 'success';
    mockSub = 'google_sub_for_existing_email';
    mockEmail = conflictEmail;
    const directRes = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'h.p.s' }),
    });
    assert.equal(directRes.status, 409);
    const directBody = await directRes.json();
    assert.equal(directBody.code, 'ACCOUNT_EMAIL_CONFLICT');

    // 3. Explicit authenticated link flow (mode=link) succeeds
    const linkStartRes = await fetch(
      `${baseUrl}/api/auth/google/start?mode=link&returnTo=${encodeURIComponent('/app/closet')}`,
      {
        redirect: 'manual',
        headers: { Cookie: emailSessionCookie },
      }
    );
    assert.equal(linkStartRes.status, 302);
    const linkUrl = new URL(linkStartRes.headers.get('location') || '');
    const linkState = linkUrl.searchParams.get('state') || '';
    const linkOAuthCookie = getCookiePair(extractCookies(linkStartRes), 'ainv_google_oauth');

    const linkCbRes = await fetch(
      `${baseUrl}/api/auth/google/callback?code=link_code&state=${encodeURIComponent(linkState)}`,
      {
        redirect: 'manual',
        headers: { Cookie: linkOAuthCookie },
      }
    );
    assert.equal(linkCbRes.status, 302);
    assert.equal(linkCbRes.headers.get('location'), '/app/closet?auth_result=google_linked');

    // 4. GET /api/auth/providers lists google with canUnlinkGoogle=true
    const providersRes = await fetch(`${baseUrl}/api/auth/providers`, {
      headers: { Cookie: emailSessionCookie },
    });
    assert.equal(providersRes.status, 200);
    const providersBody = await providersRes.json();
    assert.equal(providersBody.hasPassword, true);
    assert.equal(providersBody.canUnlinkGoogle, true);
    assert.equal(providersBody.providers.length, 1);
    assert.equal(providersBody.providers[0].provider, 'google');

    // 5. Subsequent Google login now signs into the linked email account cleanly
    const postLinkLogin = await fetch(`${baseUrl}/api/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'h.p.s' }),
    });
    assert.equal(postLinkLogin.status, 200);
    const postLinkBody = await postLinkLogin.json();
    assert.equal(postLinkBody.user.username, 'emailowner');

    // 6. Unlinking Google succeeds since account still has email/password login
    const unlinkRes = await fetch(`${baseUrl}/api/auth/providers/google`, {
      method: 'DELETE',
      headers: { Cookie: emailSessionCookie },
    });
    assert.equal(unlinkRes.status, 200);
    const afterUnlink = await (
      await fetch(`${baseUrl}/api/auth/providers`, { headers: { Cookie: emailSessionCookie } })
    ).json();
    assert.equal(afterUnlink.providers.length, 0);

    // 7. Signed upload URL endpoint blocks invalid names and unowned files
    const badFileRes = await fetch(`${baseUrl}/api/uploads/signed-url/..%2Fsecret.txt`, {
      headers: { Cookie: emailSessionCookie },
    });
    assert.equal(badFileRes.status, 400);
    const missingFileRes = await fetch(`${baseUrl}/api/uploads/signed-url/not_owned_1234.webp`, {
      headers: { Cookie: emailSessionCookie },
    });
    assert.equal(missingFileRes.status, 404);
  });

  it('persists profile config and skin/body profile cleanly for a brand-new Google PKCE user', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;
    process.env.GOOGLE_CLIENT_SECRET = mockClientSecret;
    mockVerifierOutcome = 'success';
    mockSub = 'google_onboard_profile_sub_777';
    mockEmail = 'onboard_profile_tester@gmail.com';
    mockName = 'Onboarding Tester';

    // 1. Complete PKCE start + callback to obtain HttpOnly session cookie
    const startRes = await fetch(`${baseUrl}/api/auth/google/start?returnTo=%2Fapp`, {
      redirect: 'manual',
    });
    assert.equal(startRes.status, 302);
    const state = new URL(startRes.headers.get('location') || '').searchParams.get('state') || '';
    const oauthCookie = getCookiePair(extractCookies(startRes), 'ainv_google_oauth');

    const cbRes = await fetch(
      `${baseUrl}/api/auth/google/callback?code=onboard_code&state=${encodeURIComponent(state)}`,
      { redirect: 'manual', headers: { Cookie: oauthCookie } }
    );
    assert.equal(cbRes.status, 302);
    const sessionCookie = getCookiePair(extractCookies(cbRes), 'ainventory_token');
    assert.ok(sessionCookie.startsWith('ainventory_token='));

    // 2. Execute profile config + skin + body saves (both sequential and concurrent bursts)
    const profileKey = 'client_onboard_test_key';
    const [cfgRes, skinRes, bodyRes] = await Promise.all([
      fetch(`${baseUrl}/api/profile/config`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sessionCookie,
          'X-Profile-Key': profileKey,
        },
        body: JSON.stringify({ profileKey, handedness: 'left' }),
      }),
      fetch(`${baseUrl}/api/auth/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sessionCookie,
        },
        body: JSON.stringify({
          personal_color: 'winter_cool',
          skin_tone_hex: '#DFC1A6',
          gender: 'male',
          handedness: 'left',
        }),
      }),
      fetch(`${baseUrl}/api/auth/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sessionCookie,
        },
        body: JSON.stringify({
          gender: 'male',
          height_cm: 178,
          weight_kg: 72,
          body_shape: 'inverted_triangle',
          handedness: 'left',
        }),
      }),
    ]);

    assert.equal(cfgRes.status, 200);
    assert.equal(skinRes.status, 200);
    assert.equal(bodyRes.status, 200);

    // 3. Follow up with canonical sequential save and verify persisted user payload
    const finalSkinRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: sessionCookie,
      },
      body: JSON.stringify({
        personal_color: 'winter_cool',
        skin_tone_hex: '#DFC1A6',
        gender: 'male',
        handedness: 'left',
      }),
    });
    assert.equal(finalSkinRes.status, 200);

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.user.profileCompleted, true);
    assert.equal(meBody.user.personalColor, 'winter_cool');
    assert.equal(meBody.user.skinToneHex, '#DFC1A6');
    assert.equal(meBody.user.heightCm, 178);
    assert.equal(meBody.user.handedness, 'left');
    // Partial /auth/profile calls must NOT prematurely complete Onboarding 2.0 status
    assert.notEqual(meBody.user.onboarding.status, 'completed');
  });

  it('prefills gender & ageGroup from Google People API, enforces permanent gender lock, and completes Onboarding 2.0 + starter capsule lifecycle', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;
    process.env.GOOGLE_CLIENT_SECRET = mockClientSecret;
    mockVerifierOutcome = 'success';
    mockSub = 'google_onboarding_v2_sub_888';
    mockEmail = 'onboarding_v2_member@gmail.com';
    mockName = 'Atelier V2 Member';
    mockPeopleProfile = { gender: 'female', age: 28, ageGroup: '20s' };

    // 1. OAuth start defaults to verification-free openid email profile scope (People scopes are opt-in via env)
    const startRes = await fetch(`${baseUrl}/api/auth/google/start?returnTo=%2Fapp`, {
      redirect: 'manual',
    });
    assert.equal(startRes.status, 302);
    const authUrl = new URL(startRes.headers.get('location') || '');
    const scopes = authUrl.searchParams.get('scope') || '';
    assert.equal(scopes, 'openid email profile');

    const state = authUrl.searchParams.get('state') || '';
    const oauthCookie = getCookiePair(extractCookies(startRes), 'ainv_google_oauth');
    // People API 는 GOOGLE_OAUTH_ENABLE_PEOPLE_SCOPES=1 일 때만 불러요.
    process.env.GOOGLE_OAUTH_ENABLE_PEOPLE_SCOPES = '1';
    const cbRes = await fetch(
      `${baseUrl}/api/auth/google/callback?code=v2_code&state=${encodeURIComponent(state)}`,
      { redirect: 'manual', headers: { Cookie: oauthCookie } }
    );
    delete process.env.GOOGLE_OAUTH_ENABLE_PEOPLE_SCOPES;
    assert.equal(cbRes.status, 302);
    const sessionCookie = getCookiePair(extractCookies(cbRes), 'ainventory_token');

    // 2. /auth/me reflects Google People API prefill (female, 20s) with genderLocked=false & onboarding at photo_capture
    const me1 = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: sessionCookie } })).json();
    assert.equal(me1.user.gender, 'female');
    assert.equal(me1.user.ageGroup, '20s');
    assert.equal(me1.user.age, 28);
    assert.equal(me1.user.genderLocked, false);
    assert.equal(me1.user.onboarding.status, 'not_started');
    assert.equal(me1.user.onboarding.currentStep, 'photo_capture');

    // 2b. Step 1 ephemeral photo AI pre-analysis rejects non-images and returns zero-storage InBody estimate
    const badPhotoRes = await fetch(`${baseUrl}/api/auth/onboarding/analyze-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ imageDataUrl: 'not-an-image' }),
    });
    assert.equal(badPhotoRes.status, 400);

    const tinyJpegDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';
    // 2a. No AI-processing consent yet: the photo never reaches the (fake) Gemini analyzer,
    //     the server answers with the non-AI estimate and says why.
    assert.equal(me1.user.aiProcessingConsentAt, null);
    const callsBefore = onboardingAnalyzerCalls;
    const noConsentRes = await fetch(`${baseUrl}/api/auth/onboarding/analyze-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ imageDataUrl: tinyJpegDataUrl }),
    });
    assert.equal(noConsentRes.status, 200);
    const noConsentBody = await noConsentRes.json();
    assert.equal(noConsentBody.analyzedByAi, false);
    assert.equal(noConsentBody.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(noConsentBody.storedOnServer, false);
    assert.equal(noConsentBody.bodyEstimate, null);
    assert.equal(noConsentBody.estimate.heightCm, null);
    assert.equal(noConsentBody.estimate.weightKg, null);
    assert.equal(onboardingAnalyzerCalls, callsBefore);

    const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(consentRes.status, 200);
    const consentBody = await consentRes.json();
    assert.ok(consentBody.user.aiProcessingConsentAt);

    const photoAnalyzeRes = await fetch(`${baseUrl}/api/auth/onboarding/analyze-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ imageDataUrl: tinyJpegDataUrl }),
    });
    assert.equal(photoAnalyzeRes.status, 200);
    const photoAnalyzeBody = await photoAnalyzeRes.json();
    assert.equal(photoAnalyzeBody.analyzedByAi, true);
    assert.equal(photoAnalyzeBody.aiSkippedReason, undefined);
    assert.equal(onboardingAnalyzerCalls, callsBefore + 1);
    assert.equal(photoAnalyzeBody.storedOnServer, false);
    assert.deepEqual(photoAnalyzeBody.bodyEstimate, { heightCm: 164, weightKg: 54, confidence: 0.85 });
    assert.equal(photoAnalyzeBody.estimate.heightCm, 164);
    assert.equal(photoAnalyzeBody.estimate.weightKg, 54);
    assert.equal(photoAnalyzeBody.estimate.gender, 'female');
    assert.equal(photoAnalyzeBody.estimate.inbodyType, 'slim');
    assert.equal(photoAnalyzeBody.estimate.inbodyLabelKo, '날씬');

    // 3. Step 2 confirms InBody body composition + locks gender permanently
    const step2Res = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        status: 'in_progress',
        currentStep: 'closet_seed',
        gender: 'female',
        lockGender: true,
        ageGroup: '20s',
        heightCm: 164,
        weightKg: 54,
        bodyFatPct: 21.0,
        inbodyType: 'slim',
        stepsPatch: { photo_capture: 'photo', identity_body: true },
      }),
    });
    assert.equal(step2Res.status, 200);
    const step2Body = await step2Res.json();
    assert.equal(step2Body.user.genderLocked, true);
    assert.equal(step2Body.user.bodyFatPct, 21);
    assert.equal(step2Body.user.inbodyType.key, 'slim');
    assert.equal(step2Body.user.inbodyType.labelKo, '날씬');
    assert.equal(step2Body.user.onboarding.status, 'in_progress');
    assert.equal(step2Body.user.onboarding.currentStep, 'closet_seed');

    // 4. Attempting to mutate gender after confirmation fails with 403 GENDER_LOCKED on BOTH onboarding and profile endpoints
    const badOnboardingGender = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ gender: 'male' }),
    });
    assert.equal(badOnboardingGender.status, 403);
    assert.equal((await badOnboardingGender.json()).code, 'GENDER_LOCKED');

    const badProfileGender = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ gender: 'male', personal_color: 'summer_cool' }),
    });
    assert.equal(badProfileGender.status, 403);
    assert.equal((await badProfileGender.json()).code, 'GENDER_LOCKED');

    // 5. Deferral & Step 3 starter capsule idempotent import (6 items)
    const deferRes = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ status: 'deferred', currentStep: 'closet_seed' }),
    });
    assert.equal((await deferRes.json()).user.onboarding.status, 'deferred');

    const capsuleRes1 = await fetch(`${baseUrl}/api/auth/onboarding/starter-capsule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ personalColor: 'summer_cool', gender: 'female', ageGroup: '20s' }),
    });
    assert.equal(capsuleRes1.status, 201);
    const capsuleBody1 = await capsuleRes1.json();
    assert.equal(capsuleBody1.style, 'business_casual');
    assert.equal(capsuleBody1.insertedCount, 6);
    assert.equal(capsuleBody1.user.starterCapsuleCount, 6);

    // Second call with same style is idempotent (0 duplicates, 0 replaced)
    const capsuleRes2 = await fetch(`${baseUrl}/api/auth/onboarding/starter-capsule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ personalColor: 'summer_cool', gender: 'female', ageGroup: '20s' }),
    });
    const capsuleBody2 = await capsuleRes2.json();
    assert.equal(capsuleBody2.insertedCount, 0);
    assert.equal(capsuleBody2.replacedCount, 0);

    // Previewing Hip-Hop style returns 6 Hip-Hop studio packshots
    const hiphopPreviewRes = await fetch(
      `${baseUrl}/api/auth/onboarding/starter-capsule?style=hiphop&gender=female&personalColor=summer_cool`,
      { headers: { Cookie: sessionCookie } }
    );
    assert.equal(hiphopPreviewRes.status, 200);
    const hiphopPreviewBody = await hiphopPreviewRes.json();
    assert.equal(hiphopPreviewBody.style, 'hiphop');
    assert.equal(hiphopPreviewBody.items.length, 6);

    // Switching style to Hip-Hop replaces prior starter items cleanly (still 6 starter items)
    const hiphopImportRes = await fetch(`${baseUrl}/api/auth/onboarding/starter-capsule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        style: 'hiphop',
        personalColor: 'summer_cool',
        gender: 'female',
        ageGroup: '20s',
      }),
    });
    assert.equal(hiphopImportRes.status, 201);
    const hiphopImportBody = await hiphopImportRes.json();
    assert.equal(hiphopImportBody.style, 'hiphop');
    assert.equal(hiphopImportBody.replacedCount, 6);
    assert.equal(hiphopImportBody.insertedCount, 6);
    assert.equal(hiphopImportBody.user.starterCapsuleCount, 6);
    assert.equal(hiphopImportBody.user.onboarding.steps.starter_style, 'hiphop');

    // Re-posting Hip-Hop style stays idempotent
    const hiphopRepeatRes = await fetch(`${baseUrl}/api/auth/onboarding/starter-capsule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        style: 'hiphop',
        personalColor: 'summer_cool',
        gender: 'female',
        ageGroup: '20s',
      }),
    });
    const hiphopRepeatBody = await hiphopRepeatRes.json();
    assert.equal(hiphopRepeatBody.insertedCount, 0);
    assert.equal(hiphopRepeatBody.replacedCount, 0);

    // 5b. Calling /garments/ensure-material-seeds, GET /garments, and GET /weather/recommendations
    // on a personal closet must NEVER inject unwanted accessories/jewelry/underwear
    const autoSeedRes = await fetch(`${baseUrl}/api/garments/ensure-material-seeds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({}),
    });
    assert.equal(autoSeedRes.status, 200);
    const autoSeedBody = await autoSeedRes.json();
    assert.equal(autoSeedBody.inserted, 0);
    assert.equal(autoSeedBody.skippedPersonalCloset, true);
    assert.equal(autoSeedBody.garments.length, 6);

    const listAfterSeedRes = await fetch(`${baseUrl}/api/garments`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(listAfterSeedRes.status, 200);
    const listAfterSeedBody = await listAfterSeedRes.json();
    assert.equal(listAfterSeedBody.garments.length, 6);
    assert.equal(
      listAfterSeedBody.garments.some(
        (g: { category?: string }) =>
          g.category === 'accessory' ||
          g.category === 'jewelry' ||
          g.category === 'underwear' ||
          g.category === 'socks'
      ),
      false
    );

    const weatherRecRes = await fetch(`${baseUrl}/api/weather/recommendations?scenario=mild`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(weatherRecRes.status, 200);

    const listAfterWeatherRes = await fetch(`${baseUrl}/api/garments`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(listAfterWeatherRes.status, 200);
    const listAfterWeatherBody = await listAfterWeatherRes.json();
    assert.equal(listAfterWeatherBody.garments.length, 6);

    // 6. Explicit completion & reset returns to photo_capture while preserving genderLocked=true
    const completeRes = await fetch(`${baseUrl}/api/auth/onboarding/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({}),
    });
    assert.equal(completeRes.status, 200);
    const completedBody = await completeRes.json();
    assert.equal(completedBody.user.onboarding.status, 'completed');
    assert.equal(completedBody.user.genderLocked, true);

    const resetRes = await fetch(`${baseUrl}/api/auth/onboarding/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({}),
    });
    const resetBody = await resetRes.json();
    assert.equal(resetBody.user.onboarding.status, 'in_progress');
    assert.equal(resetBody.user.onboarding.currentStep, 'photo_capture');
    assert.equal(resetBody.user.genderLocked, true);

    // 7. One-tap starter capsule cleanup removes all 6 starter garments
    const cleanupRes = await fetch(`${baseUrl}/api/auth/onboarding/starter-capsule`, {
      method: 'DELETE',
      headers: { Cookie: sessionCookie },
    });
    assert.equal(cleanupRes.status, 200);
    const cleanupBody = await cleanupRes.json();
    assert.equal(cleanupBody.removedCount, 6);
    assert.equal(cleanupBody.user.starterCapsuleCount, 0);

    // 8. 360° turnaround is now the default unified VTON mode (never blocked by 403 for free users),
    // and CBT free upgrade (POST /api/auth/cbt-upgrade-premium) upgrades to premium idempotently
    assert.equal(cleanupBody.user.subscriptionTier, 'free');
    assert.equal(cleanupBody.user.isPremium, false);
    assert.equal(cleanupBody.user.cbtFreeUpgradeAvailable, true);

    const free360Res = await fetch(`${baseUrl}/api/vton/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        turnaroundSheet: true,
        turnaroundLayout: 'turnaround_4x2',
        slots: { top: { name: '화이트 셔츠', category: 'top', color_name: '화이트' } },
      }),
    });
    assert.notEqual(free360Res.status, 403);

    const upgradeRes = await fetch(`${baseUrl}/api/auth/cbt-upgrade-premium`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({}),
    });
    assert.equal(upgradeRes.status, 200);
    const upgradeBody = await upgradeRes.json();
    assert.equal(upgradeBody.ok, true);
    assert.equal(upgradeBody.upgraded, true);
    assert.equal(upgradeBody.alreadyPremium, false);
    assert.equal(upgradeBody.user.subscriptionTier, 'premium');
    assert.equal(upgradeBody.user.isPremium, true);
    assert.equal(upgradeBody.user.subscriptionSource, 'cbt_free');

    // Second CBT upgrade call is idempotent
    const upgradeAgainRes = await fetch(`${baseUrl}/api/auth/cbt-upgrade-premium`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({}),
    });
    assert.equal(upgradeAgainRes.status, 200);
    const upgradeAgainBody = await upgradeAgainRes.json();
    assert.equal(upgradeAgainBody.upgraded, false);
    assert.equal(upgradeAgainBody.alreadyPremium, true);

    // After premium upgrade, 360° request continues working cleanly
    const unlocked360Res = await fetch(`${baseUrl}/api/vton/synthesize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        turnaroundSheet: true,
        turnaroundLayout: 'turnaround_4x2',
        slots: { top: { name: '화이트 셔츠', category: 'top', color_name: '화이트' } },
      }),
    });
    assert.notEqual(unlocked360Res.status, 403);

    mockPeopleProfile = { gender: null, age: null, ageGroup: null };
  });
});
