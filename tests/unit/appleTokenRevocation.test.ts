// Sign in with Apple token revocation helpers (App Store 5.1.1(v)).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';

import {
  buildAppleClientSecret,
  exchangeAppleAuthorizationCode,
  resolveAppleRevocationConfig,
  revokeAppleRefreshToken,
} from '../../server/appleTokenRevocation.js';
import {
  hashSessionToken,
  sessionTokenLookupKeys,
  storedSessionTokenDigest,
} from '../../server/sessionTokenStore.js';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const env = {
  APPLE_TEAM_ID: 'TEAM123456',
  APPLE_KEY_ID: 'KEY1234567',
  APPLE_PRIVATE_KEY: pem.replace(/\n/g, '\\n'),
  APPLE_CLIENT_ID: 'com.ainventory.web',
} as unknown as NodeJS.ProcessEnv;

type FakeCall = { url: string; form: URLSearchParams };
function fakeFetch(status: number, body: unknown, calls: FakeCall[]) {
  return (async (url: string, init: { body: string }) => {
    calls.push({ url, form: new URLSearchParams(init.body) });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}

describe('Apple token revocation', () => {
  it('builds an ES256 client secret Apple can verify', () => {
    const config = resolveAppleRevocationConfig(env);
    assert.equal(config.configured, true);
    const jwt = buildAppleClientSecret(config, 1_700_000_000);
    const [h, p, sig] = jwt.split('.');
    const header = JSON.parse(Buffer.from(h, 'base64url').toString());
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    assert.deepEqual(header, { alg: 'ES256', kid: 'KEY1234567', typ: 'JWT' });
    assert.equal(payload.iss, 'TEAM123456');
    assert.equal(payload.sub, 'com.ainventory.web');
    assert.equal(payload.aud, 'https://appleid.apple.com');
    assert.ok(payload.exp > payload.iat && payload.exp - payload.iat <= 15_777_000);
    const ok = crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'));
    assert.equal(ok, true);
  });

  it('exchanges the authorization code and revokes the refresh token', async () => {
    const calls: FakeCall[] = [];
    const refresh = await exchangeAppleAuthorizationCode('code-abc', { env, fetchImpl: fakeFetch(200, { refresh_token: 'rt-1' }, calls) });
    assert.equal(refresh, 'rt-1');
    assert.equal(calls[0].url, 'https://appleid.apple.com/auth/token');
    assert.equal(calls[0].form.get('grant_type'), 'authorization_code');
    assert.equal(calls[0].form.get('code'), 'code-abc');

    const revoked = await revokeAppleRefreshToken('rt-1', { env, fetchImpl: fakeFetch(200, {}, calls) });
    assert.equal(revoked, true);
    assert.equal(calls[1].url, 'https://appleid.apple.com/auth/revoke');
    assert.equal(calls[1].form.get('token'), 'rt-1');
    assert.equal(calls[1].form.get('token_type_hint'), 'refresh_token');
  });

  it('does nothing without the Apple key settings', async () => {
    const calls: FakeCall[] = [];
    const bare = { APPLE_CLIENT_ID: 'com.ainventory.web' } as unknown as NodeJS.ProcessEnv;
    assert.equal(await exchangeAppleAuthorizationCode('code', { env: bare, fetchImpl: fakeFetch(200, {}, calls) }), null);
    assert.equal(await revokeAppleRefreshToken('rt', { env: bare, fetchImpl: fakeFetch(200, {}, calls) }), false);
    assert.equal(calls.length, 0);
  });
});

describe('Session token storage', () => {
  it('stores a prefixed SHA-256 and looks up hashed or legacy rows', () => {
    const raw = 'a'.repeat(64);
    const digest = crypto.createHash('sha256').update(raw).digest('hex');
    assert.equal(hashSessionToken(raw), `h1:${digest}`);
    assert.deepEqual(sessionTokenLookupKeys(raw), [`h1:${digest}`, raw]);
    assert.equal(storedSessionTokenDigest(`h1:${digest}`), digest);
    assert.equal(storedSessionTokenDigest(raw), digest);
  });
});

it('missingAppleRevocationSettings names only what is missing once sign-in is on', async () => {
  const { missingAppleRevocationSettings } = await import('../../server/appleTokenRevocation.js');
  assert.deepEqual(missingAppleRevocationSettings({}), []);
  assert.deepEqual(missingAppleRevocationSettings({ APPLE_CLIENT_ID: 'com.example.web' }), [
    'APPLE_TEAM_ID',
    'APPLE_KEY_ID',
    'APPLE_PRIVATE_KEY',
  ]);
  assert.deepEqual(
    missingAppleRevocationSettings({
      APPLE_CLIENT_ID: 'com.example.web',
      APPLE_TEAM_ID: 'TEAM',
      APPLE_KEY_ID: 'KEY',
      APPLE_PRIVATE_KEY: 'pem',
    }),
    []
  );
});
