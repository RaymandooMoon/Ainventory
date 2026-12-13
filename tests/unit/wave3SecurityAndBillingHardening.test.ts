// UPM-AUTH-02 UPM-ACCT-01 UPM-ACCT-04 — Unit TDD regression tests for Wave 3 security hardening (B1, B2, B4, Storage prefix, Apple JWKS cooldown, Media prefix)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import {
  getBillingProviderAdapter,
  verifyPortoneWebhookSignature,
} from '../../server/billingService.js';
import { createStorageAdapter } from '../../server/storageAdapter.js';

const SAVED_ENV = {
  NODE_ENV: process.env.NODE_ENV,
  AINVENTORY_DB_PATH: process.env.AINVENTORY_DB_PATH,
  PORTONE_API_SECRET: process.env.PORTONE_API_SECRET,
  PORTONE_WEBHOOK_SECRET: process.env.PORTONE_WEBHOOK_SECRET,
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
  TOSS_SECRET_KEY: process.env.TOSS_SECRET_KEY,
  ALLOW_BILLING_SANDBOX: process.env.ALLOW_BILLING_SANDBOX,
};

function restoreEnv() {
  for (const [key, value] of Object.entries(SAVED_ENV)) {
    if (key === 'AINVENTORY_DB_PATH') continue;
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function createSignedAppleJwt(privateKey: crypto.KeyObject, kid: string, aud: string) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: 'https://appleid.apple.com',
      aud,
      sub: 'apple_cooldown_sub_01',
      email: 'cooldown@example.com',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
    })
  ).toString('base64url');
  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(`${header}.${payload}`, 'utf8'), privateKey)
    .toString('base64url');
  return `${header}.${payload}.${sig}`;
}

describe('Unit: Wave 3 Security & Billing Hardening (B1, B2, B4, Storage, Apple JWKS)', () => {
  const origFetch = globalThis.fetch;
  let isolatedDataDir = '';
  let resetAppleJwksCacheForTest: () => void;
  let verifyAppleIdentityToken: (
    idToken: string,
    expectedClientId: string,
    options?: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;

  before(async () => {
    isolatedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-w3-unit-'));
    process.env.AINVENTORY_DB_PATH = path.join(isolatedDataDir, 'w3-unit.sqlite');
    const apiMod = await import('../../server/api.js');
    resetAppleJwksCacheForTest = apiMod.resetAppleJwksCacheForTest;
    verifyAppleIdentityToken = apiMod.verifyAppleIdentityToken;
  });

  after(() => {
    if (SAVED_ENV.AINVENTORY_DB_PATH === undefined) delete process.env.AINVENTORY_DB_PATH;
    else process.env.AINVENTORY_DB_PATH = SAVED_ENV.AINVENTORY_DB_PATH;
    if (isolatedDataDir) fs.rmSync(isolatedDataDir, { recursive: true, force: true });
  });

  afterEach(() => {
    restoreEnv();
    globalThis.fetch = origFetch;
    if (typeof resetAppleJwksCacheForTest === 'function') resetAppleJwksCacheForTest();
  });

  it('rejects unpaid, non-KRW, and mismatched-order PortOne V2 payments (B1)', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.TOSS_SECRET_KEY;
    process.env.PORTONE_API_SECRET = 'portone_live_secret_test';

    let mockResponseBody: Record<string, unknown> = {
      id: 'invtry_order_1',
      status: 'READY',
      currency: 'KRW',
      amount: { total: 6900 },
    };
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(mockResponseBody), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const adapter = getBillingProviderAdapter('toss_portone');

    // Unpaid status READY must fail
    const readyRes = await adapter.verifyPayment({
      paymentKey: 'invtry_order_1',
      orderId: 'invtry_order_1',
      amountKrw: 6900,
    });
    assert.equal(readyRes.ok, false);

    // Non-KRW currency must fail
    mockResponseBody = {
      id: 'invtry_order_1',
      status: 'PAID',
      currency: 'USD',
      amount: { total: 6900 },
    };
    const usdRes = await adapter.verifyPayment({
      paymentKey: 'invtry_order_1',
      orderId: 'invtry_order_1',
      amountKrw: 6900,
    });
    assert.equal(usdRes.ok, false);

    // Reusing another order's paymentKey must fail
    mockResponseBody = {
      id: 'invtry_other_order',
      status: 'PAID',
      currency: 'KRW',
      amount: { total: 6900 },
    };
    const reuseRes = await adapter.verifyPayment({
      paymentKey: 'invtry_other_order',
      orderId: 'invtry_order_1',
      amountKrw: 6900,
    });
    assert.equal(reuseRes.ok, false);

    // Exact PAID + KRW + matching orderId succeeds
    mockResponseBody = {
      id: 'invtry_order_1',
      status: 'PAID',
      currency: 'KRW',
      amount: { total: 6900 },
    };
    const paidRes = await adapter.verifyPayment({
      paymentKey: 'invtry_order_1',
      orderId: 'invtry_order_1',
      amountKrw: 6900,
    });
    assert.equal(paidRes.ok, true);
    assert.equal(paidRes.sandbox, false);
  });

  it('rejects Toss WAITING_FOR_DEPOSIT, empty paymentKey, and Stripe fallback while live PG is configured (H1, M2)', async () => {
    process.env.NODE_ENV = 'test';
    process.env.TOSS_SECRET_KEY = 'toss_live_secret_test';
    delete process.env.PORTONE_API_SECRET;
    delete process.env.STRIPE_SECRET_KEY;

    let tossMockBody: Record<string, unknown> = {
      paymentKey: 'toss_pk_1',
      orderId: 'invtry_order_toss_1',
      status: 'WAITING_FOR_DEPOSIT',
      currency: 'KRW',
      totalAmount: 6900,
    };
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(tossMockBody), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const tossAdapter = getBillingProviderAdapter('toss_portone');

    // Empty paymentKey must fail closed even in non-prod when live PG secret is configured (M2)
    const emptyKeyRes = await tossAdapter.verifyPayment({
      paymentKey: '',
      orderId: 'invtry_order_toss_1',
      amountKrw: 6900,
    });
    assert.equal(emptyKeyRes.ok, false);

    // Toss virtual-account WAITING_FOR_DEPOSIT must be rejected (H1)
    const waitingRes = await tossAdapter.verifyPayment({
      paymentKey: 'toss_pk_1',
      orderId: 'invtry_order_toss_1',
      amountKrw: 6900,
    });
    assert.equal(waitingRes.ok, false);

    // Stripe sandbox fallback must be rejected while another live PG secret is configured (M2)
    const stripeAdapter = getBillingProviderAdapter('stripe');
    const stripeBypassRes = await stripeAdapter.verifyPayment({
      paymentKey: '',
      orderId: 'invtry_order_toss_1',
      amountKrw: 6900,
    });
    assert.equal(stripeBypassRes.ok, false);

    // Exact Toss DONE + KRW + matching orderId & totalAmount succeeds (H1)
    tossMockBody = {
      paymentKey: 'toss_pk_1',
      orderId: 'invtry_order_toss_1',
      status: 'DONE',
      currency: 'KRW',
      totalAmount: 6900,
    };
    const doneRes = await tossAdapter.verifyPayment({
      paymentKey: 'toss_pk_1',
      orderId: 'invtry_order_toss_1',
      amountKrw: 6900,
    });
    assert.equal(doneRes.ok, true);
    assert.equal(doneRes.sandbox, false);
  });

  it('fails closed on Stripe verifyPayment even when STRIPE_SECRET_KEY is configured (B2)', async () => {
    process.env.NODE_ENV = 'production';
    process.env.STRIPE_SECRET_KEY = 'sk_live_placeholder_not_verified';

    const stripeAdapter = getBillingProviderAdapter('stripe');
    const result = await stripeAdapter.verifyPayment({
      paymentKey: 'arbitrary_forged_key',
      orderId: 'invtry_stripe_1',
      amountKrw: 6900,
    });
    assert.equal(result.ok, false);
  });

  it('returns false without throwing on non-ASCII PortOne webhook signatures of equal JS length (B4)', () => {
    process.env.NODE_ENV = 'production';
    process.env.PORTONE_WEBHOOK_SECRET = 'whsec_test_12345';
    const nonAsciiSig = '가'.repeat(64);
    assert.equal(verifyPortoneWebhookSignature({ eventId: 'evt_unicode' }, nonAsciiSig), false);
  });

  it('scopes deleteVtonCacheByOwnerPrefix strictly to exact prefix boundaries on local disk and GCS', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-w3-storage-'));
    try {
      const localStorage = createStorageAdapter({
        uploadsDir: path.join(tmpDir, 'uploads'),
        vtonCacheDir: path.join(tmpDir, 'vton-cache'),
      });
      await localStorage.putVtonCache('closet_bob-sheet.png', Buffer.from('bob'));
      await localStorage.putVtonCache('closet_bobby-sheet.png', Buffer.from('bobby'));
      await localStorage.putVtonCache('alice-closet_bob-sheet.png', Buffer.from('alice'));

      const deletedLocal = await localStorage.deleteVtonCacheByOwnerPrefix('closet_bob');
      assert.equal(deletedLocal, 1);
      assert.equal(await localStorage.getVtonCache('closet_bob-sheet.png'), null);
      assert.ok(await localStorage.getVtonCache('closet_bobby-sheet.png'));
      assert.ok(await localStorage.getVtonCache('alice-closet_bob-sheet.png'));

      const savedObjects = new Map<string, Buffer>([
        ['scratch/vton-cache/closet_bob/frame1.png', Buffer.from('1')],
        ['scratch/vton-cache/closet_bob-legacy.png', Buffer.from('2')],
        ['scratch/vton-cache/closet_bobby-legacy.png', Buffer.from('3')],
      ]);
      const mockClient = {
        bucket(bucketName: string) {
          return {
            async getFiles({ prefix }: { prefix: string }) {
              const files = [];
              for (const key of savedObjects.keys()) {
                if (key.startsWith(`${bucketName}/${prefix}`)) {
                  files.push({
                    name: key.slice(bucketName.length + 1),
                    async delete() {
                      savedObjects.delete(key);
                    },
                  });
                }
              }
              return [files];
            },
          };
        },
      };
      const gcsStorage = createStorageAdapter({
        privateBucket: 'priv',
        scratchBucket: 'scratch',
        storageClient: mockClient,
      });
      const deletedGcs = await gcsStorage.deleteVtonCacheByOwnerPrefix('closet_bob');
      assert.equal(deletedGcs, 2);
      assert.equal(savedObjects.has('scratch/vton-cache/closet_bobby-legacy.png'), true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces 60s cooldown on repeated unknown Apple kid JWKS refreshes while allowing rotation', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const knownJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'known-kid-1', use: 'sig', alg: 'RS256' };
    const knownToken = createSignedAppleJwt(privateKey, 'known-kid-1', 'com.ainventory.test');
    const unknownToken1 = createSignedAppleJwt(privateKey, 'unknown-kid-a', 'com.ainventory.test');
    const unknownToken2 = createSignedAppleJwt(privateKey, 'unknown-kid-b', 'com.ainventory.test');

    let fetchCount = 0;
    const mockFetch = async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ keys: [knownJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const origNow = Date.now;
    let fakeNow = origNow();
    Date.now = () => fakeNow;
    try {
      // Initial fetch populates cache (fetchCount = 1)
      const okPayload = await verifyAppleIdentityToken(knownToken, 'com.ainventory.test', {
        fetchImpl: mockFetch,
        ignoreEnvPem: true,
      });
      assert.equal(okPayload.sub, 'apple_cooldown_sub_01');
      assert.equal(fetchCount, 1);

      // 1st unknown kid triggers 1 rotation refresh (fetchCount = 2)
      await assert.rejects(() =>
        verifyAppleIdentityToken(unknownToken1, 'com.ainventory.test', {
          fetchImpl: mockFetch,
          ignoreEnvPem: true,
        })
      );
      assert.equal(fetchCount, 2);

      // 2nd unknown kid within 60s must NOT trigger outbound fetch (stays 2)
      fakeNow += 15_000;
      await assert.rejects(() =>
        verifyAppleIdentityToken(unknownToken2, 'com.ainventory.test', {
          fetchImpl: mockFetch,
          ignoreEnvPem: true,
        })
      );
      assert.equal(fetchCount, 2);

      // After 60s cooldown elapses, another refresh is allowed (fetchCount = 3)
      fakeNow += 50_000;
      await assert.rejects(() =>
        verifyAppleIdentityToken(unknownToken2, 'com.ainventory.test', {
          fetchImpl: mockFetch,
          ignoreEnvPem: true,
        })
      );
      assert.equal(fetchCount, 3);
    } finally {
      Date.now = origNow;
    }
  });
});
