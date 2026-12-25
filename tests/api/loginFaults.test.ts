import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-login-faults-'));
const isolatedDbPath = path.join(tmpDir, 'login-faults.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
const savedEnv: Record<string, string | undefined> = { ...process.env };

process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.USE_DISTRIBUTED_RATE_LIMIT = '1';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.VITE_GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;
delete process.env.OAUTH_STATE_SECRET;

const [{ default: express }, { createApiRouter }, dbMod, googleOAuthMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/googleOAuthService.js'),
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

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function restoreEnvKeys(keys: string[]): void {
  for (const key of keys) {
    if (savedEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnv[key];
    }
  }
}

describe('API: Email signup and Google OAuth login faults', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let mailBehavior: 'http_500' | 'network_throw' = 'http_500';
  let mockSub = 'google_replay_sub_1';
  let mockEmail = 'google_replay_1@gmail.com';

  const mockClientId = 'fault-test-client.apps.googleusercontent.com';
  const mockClientSecret = 'fault-test-google-client-secret-value';
  const mockStateSecret = 'fault-test-explicit-oauth-state-secret-32chars';

  const fakeMailFetch = async (): Promise<Response> => {
    if (mailBehavior === 'network_throw') {
      throw new Error('socket hang up');
    }
    return new Response('upstream failure', { status: 500 });
  };

  const fakeGoogleVerifier = async (
    _credential: string,
    expectedClientId: string,
    opts?: { expectedNonce?: string }
  ) => ({
    sub: mockSub,
    email: mockEmail,
    email_verified: true,
    name: 'Replay Tester',
    aud: expectedClientId,
    iss: 'https://accounts.google.com',
    nonce: opts?.expectedNonce,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  const fakeGoogleCodeExchanger = async () => ({
    idToken: 'mock_header.mock_payload.mock_sig',
    accessToken: 'mock_access_token',
  });

  async function requestOutboxOtp(email: string, ip: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': ip,
      },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      mailProvider?: string;
      devOtpCode?: string;
      devPreviewCode?: string;
    };
    assert.equal(body.mailProvider, 'outbox');
    const code = String(body.devOtpCode || body.devPreviewCode || '');
    assert.match(code, /^\d{6}$/);
    return code;
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.set('trust proxy', true);
    app.use(
      '/api',
      createApiRouter({
        outboxDir: isolatedOutboxDir,
        mailFetchImpl: fakeMailFetch,
        verifyGoogleIdToken: fakeGoogleVerifier,
        exchangeGoogleAuthCode: fakeGoogleCodeExchanger,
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
    restoreEnvKeys([
      'AINVENTORY_DB_PATH',
      'FORCE_SQLJS',
      'NODE_ENV',
      'ALLOW_DEV_OTP_PREVIEW',
      'USE_DISTRIBUTED_RATE_LIMIT',
      'CBT_INVITE_GATE_ENABLED',
      'RESEND_API_KEY',
      'GOOGLE_CLIENT_ID',
      'VITE_GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'OAUTH_STATE_SECRET',
    ]);
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces shared DB-backed IP limits for verify-email-code (30) and register-email (12)', async () => {
    const cases: Array<{
      name: string;
      endpoint: string;
      ip: string;
      bucketKey: string;
      limit: number;
      makeBody: (i: number) => Record<string, unknown>;
    }> = [
      {
        name: 'verify-email-code',
        endpoint: '/api/auth/verify-email-code',
        ip: '198.51.100.10',
        bucketKey: 'preotpverifyip:198.51.100.10',
        limit: 30,
        makeBody: (i) => ({ email: `verify_limit_${i}@example.com`, code: '123456' }),
      },
      {
        name: 'register-email',
        endpoint: '/api/auth/register-email',
        ip: '198.51.100.11',
        bucketKey: 'regemail:198.51.100.11',
        limit: 12,
        makeBody: (i) => ({
          email: `reg_limit_${i}@example.com`,
          code: '123456',
          password: 'ValidPassword123!',
        }),
      },
    ];

    for (const tc of cases) {
      for (let i = 0; i < tc.limit; i += 1) {
        const res = await fetch(`${baseUrl}${tc.endpoint}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': tc.ip,
          },
          body: JSON.stringify(tc.makeBody(i)),
        });
        assert.equal(res.status, 400, `${tc.name} attempt ${i + 1}`);
      }

      const blockedRes = await fetch(`${baseUrl}${tc.endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': tc.ip,
        },
        body: JSON.stringify(tc.makeBody(tc.limit)),
      });
      assert.equal(blockedRes.status, 429, `${tc.name} should block after ${tc.limit}`);
      const blockedBody = (await blockedRes.json()) as {
        code?: string;
        retryAfterSec?: number;
      };
      assert.equal(blockedBody.code, 'RATE_LIMITED');
      assert.ok(Number(blockedBody.retryAfterSec) >= 1);

      const row = (await dbMod.default
        .prepare('SELECT count, expires_at_ms FROM rate_limit_buckets WHERE bucket_key = ?')
        .get(tc.bucketKey)) as { count?: number; expires_at_ms?: number } | undefined;
      assert.ok(row, `${tc.name} should store bucket ${tc.bucketKey} in rate_limit_buckets`);
      assert.ok(Number(row.count) > tc.limit);
    }
  });

  it('deletes the OTP and keeps the wrong-try count when verification mail fails to send', async () => {
    const cases: Array<{
      name: string;
      email: string;
      ip: string;
      nodeEnv: string;
      resendApiKey?: string;
      behavior?: 'http_500' | 'network_throw';
      expectedStatus: number;
      expectedCode: string;
      expectedError?: string;
    }> = [
      {
        name: 'Resend HTTP 500',
        email: 'mail_fail_http@example.com',
        ip: '198.51.100.20',
        nodeEnv: 'test',
        resendApiKey: 're_test_key',
        behavior: 'http_500',
        expectedStatus: 502,
        expectedCode: 'EMAIL_SEND_FAILED',
        expectedError: '인증 메일 발송에 실패했습니다. 잠시 후 다시 시도해 주세요.',
      },
      {
        name: 'Resend network error',
        email: 'mail_fail_net@example.com',
        ip: '198.51.100.21',
        nodeEnv: 'test',
        resendApiKey: 're_test_key',
        behavior: 'network_throw',
        expectedStatus: 502,
        expectedCode: 'EMAIL_SEND_FAILED',
        expectedError: '인증 메일 발송에 실패했습니다. 잠시 후 다시 시도해 주세요.',
      },
      {
        name: 'production missing RESEND_API_KEY',
        email: 'mail_fail_prod_key@example.com',
        ip: '198.51.100.22',
        nodeEnv: 'production',
        resendApiKey: undefined,
        expectedStatus: 503,
        expectedCode: 'RESEND_API_KEY_NOT_CONFIGURED',
      },
    ];

    for (const tc of cases) {
      delete process.env.RESEND_API_KEY;
      process.env.NODE_ENV = 'test';
      const initialCode = await requestOutboxOtp(tc.email, tc.ip);
      const wrongCode = initialCode === '000000' ? '111111' : '000000';

      for (let i = 0; i < 5; i += 1) {
        const failRes = await fetch(`${baseUrl}/api/auth/verify-email-code`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': tc.ip,
          },
          body: JSON.stringify({ email: tc.email, code: wrongCode }),
        });
        assert.equal(failRes.status, 400, `${tc.name}: wrong try ${i + 1}`);
      }

      const preBlockedRes = await fetch(`${baseUrl}/api/auth/verify-email-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': tc.ip,
        },
        body: JSON.stringify({ email: tc.email, code: wrongCode }),
      });
      assert.equal(preBlockedRes.status, 429, `${tc.name}: should be blocked before resend`);
      assert.equal(
        ((await preBlockedRes.json()) as { code?: string }).code,
        'OTP_ATTEMPTS_EXCEEDED'
      );

      const twoMinAgo = new Date(Date.now() - 120_000).toISOString();
      await dbMod.default
        .prepare('UPDATE email_otp_codes SET created_at = ? WHERE email = ?')
        .run(twoMinAgo, tc.email);

      try {
        process.env.NODE_ENV = tc.nodeEnv;
        if (tc.resendApiKey) {
          process.env.RESEND_API_KEY = tc.resendApiKey;
        } else {
          delete process.env.RESEND_API_KEY;
        }
        if (tc.behavior) mailBehavior = tc.behavior;

        const resendRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': tc.ip,
          },
          body: JSON.stringify({ email: tc.email, lang: 'ko' }),
        });
        assert.equal(resendRes.status, tc.expectedStatus, tc.name);
        const resendBody = (await resendRes.json()) as { code?: string; error?: string };
        assert.equal(resendBody.code, tc.expectedCode, tc.name);
        if (tc.expectedError) {
          assert.equal(resendBody.error, tc.expectedError, tc.name);
        }
      } finally {
        process.env.NODE_ENV = 'test';
        delete process.env.RESEND_API_KEY;
      }

      const otpRow = await dbMod.default
        .prepare('SELECT email FROM email_otp_codes WHERE email = ?')
        .get(tc.email);
      assert.equal(otpRow, undefined, `${tc.name}: failed OTP must be deleted`);

      const stillBlockedRes = await fetch(`${baseUrl}/api/auth/verify-email-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': tc.ip,
        },
        body: JSON.stringify({ email: tc.email, code: initialCode }),
      });
      assert.equal(stillBlockedRes.status, 429, `${tc.name}: fail count must remain`);
      assert.equal(
        ((await stillBlockedRes.json()) as { code?: string }).code,
        'OTP_ATTEMPTS_EXCEEDED'
      );
    }

    // Non-production outbox mode continues to succeed and clears the fail counter
    const outboxEmail = 'mail_outbox_ok@example.com';
    const outboxIp = '198.51.100.23';
    const outboxCode = await requestOutboxOtp(outboxEmail, outboxIp);
    const outboxOtpRow = await dbMod.default
      .prepare('SELECT email FROM email_otp_codes WHERE email = ?')
      .get(outboxEmail);
    assert.ok(outboxOtpRow);
    const verifyOutboxRes = await fetch(`${baseUrl}/api/auth/verify-email-code`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': outboxIp,
      },
      body: JSON.stringify({ email: outboxEmail, code: outboxCode }),
    });
    assert.equal(verifyOutboxRes.status, 200);
  });

  it('rejects non-string passwords on register-email with 400', async () => {
    const cases: Array<{ label: string; email: string; ip: string; password: unknown }> = [
      { label: 'number', email: 'pw_num@example.com', ip: '198.51.100.30', password: 123456 },
      { label: 'boolean', email: 'pw_bool@example.com', ip: '198.51.100.31', password: true },
      { label: 'null', email: 'pw_null@example.com', ip: '198.51.100.32', password: null },
      {
        label: 'object',
        email: 'pw_obj@example.com',
        ip: '198.51.100.33',
        password: { value: 'ValidPassword123!' },
      },
      {
        label: 'array',
        email: 'pw_arr@example.com',
        ip: '198.51.100.34',
        password: ['a', 'b', 'c', 'd', 'e', 'f'],
      },
    ];

    for (const tc of cases) {
      const code = await requestOutboxOtp(tc.email, tc.ip);
      const res = await fetch(`${baseUrl}/api/auth/register-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': tc.ip,
        },
        body: JSON.stringify({
          email: tc.email,
          code,
          password: tc.password,
          displayName: 'BadPwUser',
        }),
      });
      assert.equal(res.status, 400, tc.label);
      const body = (await res.json()) as { error?: string; code?: string };
      assert.equal(body.code, undefined, `${tc.label}: should fail password check, not OTP`);
      assert.equal(body.error, '비밀번호는 6자 이상 128자 이하로 입력해 주세요.', tc.label);
    }
  });

  it('refuses Google OAuth start when neither GOOGLE_CLIENT_SECRET nor OAUTH_STATE_SECRET is set', async () => {
    const cases: Array<{
      name: string;
      clientSecret?: string;
      stateSecret?: string;
      expectSecret: boolean;
      expectStatus: number;
      ip: string;
    }> = [
      {
        name: 'client id only without secret',
        expectSecret: false,
        expectStatus: 503,
        ip: '198.51.100.40',
      },
      {
        name: 'client id with GOOGLE_CLIENT_SECRET',
        clientSecret: mockClientSecret,
        expectSecret: true,
        expectStatus: 302,
        ip: '198.51.100.41',
      },
      {
        name: 'client id with OAUTH_STATE_SECRET only',
        stateSecret: mockStateSecret,
        expectSecret: true,
        expectStatus: 302,
        ip: '198.51.100.42',
      },
    ];

    try {
      for (const tc of cases) {
        process.env.GOOGLE_CLIENT_ID = mockClientId;
        if (tc.clientSecret) {
          process.env.GOOGLE_CLIENT_SECRET = tc.clientSecret;
        } else {
          delete process.env.GOOGLE_CLIENT_SECRET;
        }
        if (tc.stateSecret) {
          process.env.OAUTH_STATE_SECRET = tc.stateSecret;
        } else {
          delete process.env.OAUTH_STATE_SECRET;
        }

        const resolvedSecret = googleOAuthMod.resolveOAuthStateSecret();
        assert.equal(Boolean(resolvedSecret), tc.expectSecret, tc.name);

        const res = await fetch(`${baseUrl}/api/auth/google/start?returnTo=%2Fapp`, {
          redirect: 'manual',
          headers: { 'X-Forwarded-For': tc.ip },
        });
        assert.equal(res.status, tc.expectStatus, tc.name);
        if (tc.expectStatus === 503) {
          const body = (await res.json()) as { ok?: boolean; error?: string; code?: string };
          assert.equal(body.ok, false);
          assert.equal(body.error, 'google_sign_in_not_configured');
          assert.equal(body.code, 'GOOGLE_AUTH_NOT_CONFIGURED');
        } else {
          assert.match(res.headers.get('location') || '', /^https:\/\/accounts\.google\.com\//);
        }
      }
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
      delete process.env.OAUTH_STATE_SECRET;
    }
  });

  it('rejects replayed Google OAuth login states within 10 minutes across login and link flows', async () => {
    process.env.GOOGLE_CLIENT_ID = mockClientId;
    process.env.GOOGLE_CLIENT_SECRET = mockClientSecret;

    try {
      const linkEmail = 'link_replay_owner@example.com';
      const linkIp = '198.51.100.50';
      const linkOtp = await requestOutboxOtp(linkEmail, linkIp);
      const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': linkIp,
        },
        body: JSON.stringify({
          email: linkEmail,
          code: linkOtp,
          password: 'ValidPassword123!',
          displayName: 'Link Owner',
        }),
      });
      assert.equal(regRes.status, 201);
      const linkSessionCookie = getCookiePair(extractCookies(regRes), 'ainventory_token');
      assert.ok(linkSessionCookie.startsWith('ainventory_token='));

      const cases: Array<{
        name: string;
        startQuery: string;
        startCookie?: string;
        sub: string;
        email: string;
        errorBase: string;
        expectedOkLocation: string;
        ip: string;
      }> = [
        {
          name: 'normal login flow',
          startQuery: 'returnTo=%2Fapp',
          sub: 'google_replay_login_sub',
          email: 'google_replay_login@gmail.com',
          errorBase: '/app/login',
          expectedOkLocation: '/app?auth_result=google_new',
          ip: '198.51.100.51',
        },
        {
          name: 'account link flow',
          startQuery: 'mode=link&returnTo=%2Fapp%2Fcloset',
          startCookie: linkSessionCookie,
          sub: 'google_replay_link_sub',
          email: linkEmail,
          errorBase: '/app/closet',
          expectedOkLocation: '/app/closet?auth_result=google_linked',
          ip: '198.51.100.52',
        },
      ];

      for (const tc of cases) {
        mockSub = tc.sub;
        mockEmail = tc.email;

        const startRes = await fetch(`${baseUrl}/api/auth/google/start?${tc.startQuery}`, {
          redirect: 'manual',
          headers: {
            'X-Forwarded-For': tc.ip,
            ...(tc.startCookie ? { Cookie: tc.startCookie } : {}),
          },
        });
        assert.equal(startRes.status, 302, tc.name);
        const authUrl = new URL(startRes.headers.get('location') || '');
        const state = authUrl.searchParams.get('state') || '';
        const oauthCookie = getCookiePair(extractCookies(startRes), 'ainv_google_oauth');
        assert.ok(state.length >= 16, tc.name);
        assert.ok(oauthCookie.startsWith('ainv_google_oauth='), tc.name);

        // State mismatch must not burn the valid login state
        const mismatchRes = await fetch(
          `${baseUrl}/api/auth/google/callback?code=ok_code&state=wrong_state`,
          {
            redirect: 'manual',
            headers: { 'X-Forwarded-For': tc.ip, Cookie: oauthCookie },
          }
        );
        assert.equal(mismatchRes.status, 302, tc.name);
        assert.equal(
          mismatchRes.headers.get('location'),
          `${tc.errorBase}?auth_error=oauth_state_mismatch`,
          tc.name
        );

        // First valid callback succeeds
        const firstRes = await fetch(
          `${baseUrl}/api/auth/google/callback?code=ok_code&state=${encodeURIComponent(state)}`,
          {
            redirect: 'manual',
            headers: { 'X-Forwarded-For': tc.ip, Cookie: oauthCookie },
          }
        );
        assert.equal(firstRes.status, 302, tc.name);
        assert.equal(firstRes.headers.get('location'), tc.expectedOkLocation, tc.name);
        assert.ok(
          getCookiePair(extractCookies(firstRes), 'ainventory_token').startsWith(
            'ainventory_token='
          ),
          tc.name
        );

        // Replaying the same cookie + state is refused without issuing a session cookie
        const replayRes = await fetch(
          `${baseUrl}/api/auth/google/callback?code=ok_code&state=${encodeURIComponent(state)}`,
          {
            redirect: 'manual',
            headers: { 'X-Forwarded-For': tc.ip, Cookie: oauthCookie },
          }
        );
        assert.equal(replayRes.status, 302, tc.name);
        assert.equal(
          replayRes.headers.get('location'),
          `${tc.errorBase}?auth_error=oauth_state_invalid`,
          tc.name
        );
        assert.equal(getCookiePair(extractCookies(replayRes), 'ainventory_token'), '', tc.name);

        const stateRow = (await dbMod.default
          .prepare('SELECT count, expires_at_ms FROM rate_limit_buckets WHERE bucket_key = ?')
          .get(`oauth-state-used:${sha256Hex(state)}`)) as
          | { count?: number; expires_at_ms?: number }
          | undefined;
        assert.ok(stateRow, `${tc.name}: used state must be persisted in rate_limit_buckets`);
        assert.ok(Number(stateRow.count) >= 2, tc.name);
      }
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
      delete process.env.OAUTH_STATE_SECRET;
    }
  });
});
