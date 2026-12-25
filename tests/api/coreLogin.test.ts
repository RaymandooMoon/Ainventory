import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { signOAuthStateCookie, verifyOAuthStateCookie } from '../../server/googleOAuthService.js';
import {
  type CoreApiContext,
  extractCookiePair,
  startCoreApiServer,
} from '../helpers/coreApi.ts';

const SAVED_KEYS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'OAUTH_STATE_SECRET',
  'ALLOW_DEV_OTP_PREVIEW',
  'CBT_INVITE_GATE_ENABLED',
  'RESEND_API_KEY',
] as const;
const savedEnv = new Map<string, string | undefined>();
const CLIENT_ID = 'core-login-client.apps.googleusercontent.com';
const STATE_SECRET = 'core-login-state-secret-32-chars!!';
const FOREIGN_SECRET = 'foreign-oauth-state-secret-32-chr!';
const OTP_TTL_MS = 10 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;

describe('core login: email OTP, rate limits, Google OAuth state, and logout session', () => {
  let ctx: CoreApiContext;

  const ipHeader = (ip: string) => ({ 'X-Forwarded-For': ip });
  const sendOtp = async (email: string, ip: string) => {
    const res = await ctx.request('POST', '/api/auth/send-verification', { headers: ipHeader(ip), body: { email } });
    return { status: res.status, body: res.body, code: String(res.body.devOtpCode || '') };
  };
  const verifyOtp = (email: string, code: unknown) =>
    ctx.request('POST', '/api/auth/verify-email-code', { body: { email, code } });
  const registerEmail = (body: Record<string, unknown>, ip = '198.51.100.1') =>
    ctx.request('POST', '/api/auth/register-email', { headers: ipHeader(ip), body });

  before(async () => {
    for (const key of SAVED_KEYS) savedEnv.set(key, process.env[key]);
    process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
    process.env.GOOGLE_CLIENT_SECRET = 'core-login-google-secret';
    process.env.OAUTH_STATE_SECRET = STATE_SECRET;
    process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
    delete process.env.CBT_INVITE_GATE_ENABLED;
    delete process.env.RESEND_API_KEY;

    ctx = await startCoreApiServer({
      trustProxy: true,
      apiRouterOptions: {
        verifyGoogleIdToken: async (cred: string, aud: string, opts?: { expectedNonce?: string }) => {
          if (cred === 'bad.tok.en') throw new Error('invalid');
          return { sub: 'g_sub_core', email: 'gcore@example.com', email_verified: true, name: 'GCore', aud, iss: 'https://accounts.google.com', nonce: opts?.expectedNonce, exp: Math.floor(Date.now() / 1000) + 3600 };
        },
        exchangeGoogleAuthCode: async () => ({ idToken: 'h.p.s', accessToken: '' }),
        fetchGooglePeopleProfile: async () => ({ gender: null, age: null, ageGroup: null }),
      },
    });
  });

  after(async () => {
    for (const [key, val] of savedEnv.entries()) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    await ctx.close();
  });

  it('rejects missing/bad email or code and enforces password length limits', async () => {
    const missingCases: Array<[string, string, Record<string, unknown>, string?]> = [
      ['send empty', '/api/auth/send-verification', {}],
      ['send blank email', '/api/auth/send-verification', { email: '   ' }],
      ['send bad email', '/api/auth/send-verification', { email: 'not-an-email' }],
      ['send null email', '/api/auth/send-verification', { email: null }],
      ['send control char', '/api/auth/send-verification', { email: 'a\nb@example.com' }],
      ['verify no email', '/api/auth/verify-email-code', { code: '123456' }],
      ['verify no code', '/api/auth/verify-email-code', { email: 'miss@example.com' }],
      ['verify blank code', '/api/auth/verify-email-code', { email: 'miss@example.com', code: '   ' }],
      ['verify unrequested', '/api/auth/verify-email-code', { email: 'none@example.com', code: '123456' }, 'OTP_NOT_FOUND'],
      ['register no email', '/api/auth/register-email', { code: '123456', password: 'Password1!' }, 'INVALID_EMAIL'],
      ['register no code', '/api/auth/register-email', { email: 'noc@example.com', password: 'Password1!' }, 'OTP_NOT_FOUND'],
    ];
    for (const [name, route, body, code] of missingCases) {
      const res = await ctx.request('POST', route, { headers: ipHeader('198.51.100.2'), body });
      assert.equal(res.status, 400, name);
      if (code) assert.equal(res.body.code, code, name);
    }

    const email = 'pw-edge@example.com';
    const otp = await sendOtp(email, '198.51.100.3');
    assert.equal((await verifyOtp(email, otp.code)).status, 200);
    assert.equal((await registerEmail({ email, password: 'Password1!' })).body.code, 'OTP_REQUIRED');
    assert.equal((await registerEmail({ email, code: otp.code, password: '12345' })).status, 400);
    assert.equal((await registerEmail({ email, code: otp.code, password: 'a'.repeat(129) })).status, 400);
    assert.equal((await registerEmail({ email, code: otp.code, password: 'a'.repeat(6) })).status, 201);

    const maxOtp = await sendOtp('pw-max@example.com', '198.51.100.4');
    assert.equal((await registerEmail({ email: 'pw-max@example.com', code: maxOtp.code, password: 'a'.repeat(128) })).status, 201);
  });

  it('rejects wrong, over-tried, expired, and reused OTP codes', async () => {
    const email = 'otp-tries@example.com';
    const sent = await sendOtp(email, '198.51.100.5');
    const wrong = sent.code === '000000' ? '111111' : '000000';
    for (let left = 4; left >= 0; left -= 1) {
      const res = await verifyOtp(email, wrong);
      assert.equal(res.status, 400);
      assert.equal(res.body.code, 'OTP_MISMATCH');
      assert.equal(res.body.remainingAttempts, left);
    }
    const lockedVerify = await verifyOtp(email, sent.code);
    assert.equal(lockedVerify.status, 429);
    assert.equal(lockedVerify.body.code, 'OTP_ATTEMPTS_EXCEEDED');
    assert.equal((await registerEmail({ email, code: sent.code, password: 'Password1!' })).status, 429);

    // Expiry exact boundary (10m valid, 10m + 1ms expired)
    const t0 = Date.now();
    const expOk = await ctx.withFixedNow(t0, () => sendOtp('exp-ok@example.com', '198.51.100.6'));
    await ctx.withFixedNow(t0 + OTP_TTL_MS, async () => {
      assert.equal((await verifyOtp('exp-ok@example.com', expOk.code)).status, 200);
    });
    const expPast = await ctx.withFixedNow(t0, () => sendOtp('exp-past@example.com', '198.51.100.7'));
    await ctx.withFixedNow(t0 + OTP_TTL_MS + 1, async () => {
      const r1 = await verifyOtp('exp-past@example.com', expPast.code);
      assert.equal(r1.status, 400);
      assert.equal(r1.body.code, 'OTP_EXPIRED');
      assert.equal((await registerEmail({ email: 'exp-past@example.com', code: expPast.code, password: 'Password1!' })).body.code, 'OTP_NOT_FOUND');
    });

    // Reused and concurrent registration with the same code
    const reuse = await sendOtp('reuse@example.com', '198.51.100.8');
    const race = await Promise.all([
      registerEmail({ email: 'reuse@example.com', code: reuse.code, password: 'Password1!' }),
      registerEmail({ email: 'reuse@example.com', code: reuse.code, password: 'Password1!' }),
    ]);
    assert.equal(race.filter((r) => r.status === 201).length, 1);
    assert.equal((await registerEmail({ email: 'reuse@example.com', code: reuse.code, password: 'Password1!' })).status, 400);
    assert.equal((await verifyOtp('reuse@example.com', reuse.code)).body.code, 'OTP_NOT_FOUND');
  });

  it('enforces cooldown, per-address, and per-IP rate limits at exact edges', async () => {
    const t0 = Date.now();
    const addr = 'limit-addr@example.com';
    await ctx.withFixedNow(t0, async () => assert.equal((await sendOtp(addr, '198.51.100.10')).status, 200));
    await ctx.withFixedNow(t0 + COOLDOWN_MS - 1, async () => {
      const cool = await sendOtp(addr, '198.51.100.11');
      assert.equal(cool.status, 429);
      assert.equal(cool.body.code, 'RESEND_COOLDOWN');
    });
    for (let i = 1; i <= 4; i += 1) {
      await ctx.withFixedNow(t0 + i * COOLDOWN_MS, async () => {
        const res = await sendOtp(i === 4 ? addr.toUpperCase() : addr, `198.51.100.${11 + i}`);
        assert.equal(res.status, 200, `send ${i + 1}`);
        assert.equal(res.body.remainingResends, 4 - i);
      });
    }
    await ctx.withFixedNow(t0 + 5 * COOLDOWN_MS, async () => {
      const hit = await sendOtp(addr, '198.51.100.16');
      assert.equal(hit.status, 429);
      assert.equal(hit.body.code, 'RATE_LIMITED');
    });
    await ctx.withFixedNow(t0 + OTP_TTL_MS + 1, async () => {
      assert.equal((await sendOtp(addr, '198.51.100.17')).status, 200);
    });

    // IP dispatch limit: 15 allowed, 16th rejected, different IP allowed
    for (let i = 0; i < 15; i += 1) {
      assert.equal((await sendOtp(`ip-${i}@example.com`, '198.51.100.20')).status, 200, `ip send ${i + 1}`);
    }
    assert.equal((await sendOtp('ip-15@example.com', '198.51.100.20')).status, 429);
    assert.equal((await sendOtp('ip-other@example.com', '198.51.100.21')).status, 200);

    // register-email IP limit: 12 allowed, 13th rejected
    for (let i = 0; i < 12; i += 1) {
      assert.equal((await registerEmail({}, '198.51.100.30')).status, 400, `reg ${i + 1}`);
    }
    assert.equal((await registerEmail({}, '198.51.100.30')).status, 429);
    assert.equal((await registerEmail({}, '198.51.100.31')).status, 400);

    // Google start (30), callback (30), One Tap (15) IP limits
    for (let i = 0; i < 30; i += 1) {
      assert.equal((await ctx.requestFull('GET', '/api/auth/google/start', { headers: ipHeader('198.51.100.40'), redirect: 'manual' })).status, 302);
    }
    assert.equal((await ctx.requestFull('GET', '/api/auth/google/start', { headers: ipHeader('198.51.100.40'), redirect: 'manual' })).status, 429);
    for (let i = 0; i < 30; i += 1) {
      const cb = await ctx.requestFull('GET', '/api/auth/google/callback', { headers: ipHeader('198.51.100.41'), redirect: 'manual' });
      assert.equal(cb.headers.get('location'), '/app/login?auth_error=oauth_state_invalid');
    }
    assert.equal((await ctx.requestFull('GET', '/api/auth/google/callback', { headers: ipHeader('198.51.100.41'), redirect: 'manual' })).headers.get('location'), '/app/login?auth_error=rate_limited');
    for (let i = 0; i < 15; i += 1) {
      assert.equal((await ctx.request('POST', '/api/auth/google', { headers: ipHeader('198.51.100.42'), body: {} })).status, 400);
    }
    assert.equal((await ctx.request('POST', '/api/auth/google', { headers: ipHeader('198.51.100.42'), body: {} })).status, 429);
  });

  it('rejects broken, expired, and foreign Google OAuth state values and invalid One Tap credentials', async () => {
    const now = Date.now();
    const baseState = { state: 'st_ok', nonce: 'nc_ok', codeVerifier: 'ver_ok_123', returnTo: '/app/closet' };
    const validCookie = signOAuthStateCookie({ ...baseState, exp: now }, STATE_SECRET);
    await ctx.withFixedNow(now, () => {
      assert.equal(verifyOAuthStateCookie(validCookie, STATE_SECRET)?.state, 'st_ok');
      assert.equal(verifyOAuthStateCookie(validCookie, FOREIGN_SECRET), null);
      assert.equal(verifyOAuthStateCookie(signOAuthStateCookie({ ...baseState, exp: now - 1 }, STATE_SECRET), STATE_SECRET), null);
      assert.equal(verifyOAuthStateCookie('goa2.abc.' + '0'.repeat(64), STATE_SECRET), null);
      assert.equal(verifyOAuthStateCookie('not-a-cookie', STATE_SECRET), null);
      return Promise.resolve();
    });

    const foreignCookie = signOAuthStateCookie(baseState, FOREIGN_SECRET);
    const expiredCookie = signOAuthStateCookie({ ...baseState, exp: now - 1 }, STATE_SECRET);
    const linkCookie = signOAuthStateCookie({ ...baseState, linkUserId: 99 }, STATE_SECRET);
    const cbCases: Array<[string, string, string | undefined, string]> = [
      ['missing cookie', '?code=c&state=st_ok', undefined, '/app/login?auth_error=oauth_state_invalid'],
      ['broken cookie', '?code=c&state=st_ok', 'ainv_google_oauth=broken', '/app/login?auth_error=oauth_state_invalid'],
      ['foreign cookie', '?code=c&state=st_ok', `ainv_google_oauth=${encodeURIComponent(foreignCookie)}`, '/app/login?auth_error=oauth_state_invalid'],
      ['expired cookie', '?code=c&state=st_ok', `ainv_google_oauth=${encodeURIComponent(expiredCookie)}`, '/app/login?auth_error=oauth_state_invalid'],
      ['missing state', '?code=c', `ainv_google_oauth=${encodeURIComponent(signOAuthStateCookie(baseState, STATE_SECRET))}`, '/app/login?auth_error=oauth_state_mismatch'],
      ['foreign state', '?code=c&state=other', `ainv_google_oauth=${encodeURIComponent(signOAuthStateCookie(baseState, STATE_SECRET))}`, '/app/login?auth_error=oauth_state_mismatch'],
      ['link wrong state', '?code=c&state=other', `ainv_google_oauth=${encodeURIComponent(linkCookie)}`, '/app/closet?auth_error=oauth_state_mismatch'],
      ['missing code', '?state=st_ok', `ainv_google_oauth=${encodeURIComponent(signOAuthStateCookie(baseState, STATE_SECRET))}`, '/app/login?auth_error=missing_auth_code'],
      ['oversized code', `?state=st_ok&code=${'a'.repeat(2049)}`, `ainv_google_oauth=${encodeURIComponent(signOAuthStateCookie(baseState, STATE_SECRET))}`, '/app/login?auth_error=missing_auth_code'],
      ['access_denied', '?error=access_denied', undefined, '/app/login?auth_error=access_denied'],
      ['oauth error', '?error=server_error', undefined, '/app/login?auth_error=google_oauth_error'],
    ];
    for (let i = 0; i < cbCases.length; i += 1) {
      const [name, query, cookie, location] = cbCases[i];
      const headers: Record<string, string> = { ...ipHeader(`198.51.100.${60 + i}`), ...(cookie ? { Cookie: cookie } : {}) };
      const res = await ctx.requestFull('GET', `/api/auth/google/callback${query}`, { headers, redirect: 'manual' });
      assert.equal(res.status, 302, name);
      assert.equal(res.headers.get('location'), location, name);
      assert.equal(extractCookiePair(res.headers, 'ainventory_token'), '', name);
    }

    for (const [name, credential, status] of [
      ['empty', '', 400],
      ['not jwt', 'abc', 400],
      ['oversized jwt', `a.b.${'c'.repeat(4094)}`, 400],
      ['rejected signature', 'bad.tok.en', 401],
    ] as Array<[string, string, number]>) {
      assert.equal((await ctx.request('POST', '/api/auth/google', { headers: ipHeader('198.51.100.80'), body: { credential } })).status, status, name);
    }
  });

  it('invalidates only the logged-out session token and clears the session cookie', async () => {
    const member = await ctx.registerUser('logout-core@example.com', 'LogoutCore');
    const login2 = await ctx.request('POST', '/api/auth/login', {
      body: { username: member.email, password: 'Password123!' },
    });
    assert.equal(login2.status, 200);
    const tokenA = member.token;
    const tokenB = String(login2.body.token);

    assert.equal((await ctx.request('GET', '/api/auth/me', { token: tokenA })).status, 200);
    assert.equal((await ctx.request('GET', '/api/auth/me', { token: tokenB })).status, 200);

    const outA = await ctx.requestFull('POST', '/api/auth/logout', { token: tokenA });
    assert.equal(outA.status, 200);
    assert.match(outA.headers.get('set-cookie') || '', /ainventory_token=;.*Max-Age=0/);
    assert.equal((await ctx.request('GET', '/api/auth/me', { token: tokenA })).status, 401);
    assert.equal((await ctx.request('GET', '/api/auth/me', { headers: { Cookie: `ainventory_token=${tokenA}` } })).status, 401);
    assert.equal((await ctx.request('POST', '/api/calendar', { token: tokenA, body: { item_ids: [] } })).status, 401);
    assert.equal((await ctx.request('GET', '/api/auth/me', { token: tokenB })).status, 200);

    const outB = await ctx.request('POST', '/api/auth/logout', { headers: { Cookie: `ainventory_token=${tokenB}` } });
    assert.equal(outB.status, 200);
    assert.equal((await ctx.request('GET', '/api/auth/me', { token: tokenB })).status, 401);
    assert.equal((await ctx.request('POST', '/api/auth/logout', { token: tokenA })).status, 200);
    assert.equal((await ctx.request('POST', '/api/auth/logout')).status, 200);
  });
});
