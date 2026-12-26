// UPM-AUTH-02 UPM-ACCT-01 UPM-ACCT-04 — Unit TDD regression tests for Wave 3 security hardening (B1, B2, B4, Storage prefix, Apple JWKS cooldown, Media prefix)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import {
  confirmCheckoutPayment,
  createCheckoutOrder,
  ensureBillingTables,
  getBillingProviderAdapter,
  getUserSubscriptionStatus,
  processPortoneWebhookEvent,
  verifyPortoneWebhookSignature,
} from '../../server/billingService.js';
import { createDatabaseAdapter } from '../../server/dbAdapter.js';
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

  it('verifies PortOne webhook signatures over exact raw bytes and fails closed on missing raw body or production objects', () => {
    const secret = 'whsec_raw_bytes_test';
    const sign = (input: string | Buffer) =>
      crypto.createHmac('sha256', secret).update(input).digest('hex');

    process.env.NODE_ENV = 'production';
    process.env.PORTONE_WEBHOOK_SECRET = secret;
    const rawWithSpaces = '  {  "type" : "Transaction.Logged",  "eventId" : "evt_raw_unit_1"  }  ';
    const rawBuf = Buffer.from(rawWithSpaces, 'utf8');
    const reserialized = JSON.stringify(JSON.parse(rawWithSpaces));

    assert.equal(verifyPortoneWebhookSignature(rawBuf, sign(rawBuf)), true);
    assert.equal(verifyPortoneWebhookSignature(rawWithSpaces, `sha256=${sign(rawWithSpaces)}`), true);
    assert.equal(verifyPortoneWebhookSignature(rawBuf, sign(reserialized)), false);
    assert.equal(
      verifyPortoneWebhookSignature(Buffer.from(rawWithSpaces.replace('1', '2'), 'utf8'), sign(rawBuf)),
      false
    );
    assert.equal(verifyPortoneWebhookSignature(undefined, sign('')), false);
    assert.equal(verifyPortoneWebhookSignature(null, sign('{}')), false);
    assert.equal(verifyPortoneWebhookSignature('', sign('')), false);
    assert.equal(verifyPortoneWebhookSignature(Buffer.alloc(0), sign('')), false);
    assert.equal(verifyPortoneWebhookSignature(JSON.parse(rawWithSpaces), sign(reserialized)), false);

    // Non-production object callers remain usable for unit fixtures.
    process.env.NODE_ENV = 'test';
    assert.equal(verifyPortoneWebhookSignature(JSON.parse(rawWithSpaces), sign(reserialized)), true);
    assert.equal(verifyPortoneWebhookSignature(undefined, sign('{}')), false);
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

  async function createIsolatedBillingDb() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-w3-billing-'));
    const { db, closeAndFlush } = await createDatabaseAdapter({
      dbPath: path.join(dir, 'billing.sqlite'),
      forceSqlJs: true,
    });
    await db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT NOT NULL DEFAULT 'member',
        subscription_tier TEXT NOT NULL DEFAULT 'free',
        subscription_source TEXT,
        premium_upgraded_at TEXT,
        subscription_expires_at TEXT
      )
    `);
    await ensureBillingTables(db);
    return {
      db,
      cleanup() {
        closeAndFlush();
        fs.rmSync(dir, { recursive: true, force: true });
      },
    };
  }

  function enableSandboxBillingEnv() {
    process.env.NODE_ENV = 'test';
    delete process.env.TOSS_SECRET_KEY;
    delete process.env.PORTONE_API_SECRET;
    delete process.env.STRIPE_SECRET_KEY;
  }

  interface BillingSubSummary {
    tier?: string;
    isPremium?: boolean;
    status?: string;
    activePlanKey?: string;
    entitlementSource?: string;
    expiresAt?: string | null;
  }

  interface CheckoutResult {
    ok: boolean;
    checkout?: { orderId: string };
  }

  interface WebhookResult {
    ok: boolean;
    refunded?: boolean;
    canceled?: boolean;
    subscription?: BillingSubSummary;
  }

  it('restores the superseded first order with its own end when the second order is refunded, and becomes free when none remains', async () => {
    enableSandboxBillingEnv();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const { db, cleanup } = await createIsolatedBillingDb();
    try {
      const u1 = await db
        .prepare("INSERT INTO users (role, subscription_tier) VALUES ('member', 'free')")
        .run();
      const userId = Number(u1.lastInsertRowid);

      const o1 = (await createCheckoutOrder(db, { userId, planKey: 'pro_monthly', provider: 'toss_portone' })) as CheckoutResult;
      const o2 = (await createCheckoutOrder(db, { userId, planKey: 'pro_yearly', provider: 'toss_portone' })) as CheckoutResult;
      assert.equal(o1.ok, true);
      assert.equal(o2.ok, true);
      const order1Id = String(o1.checkout?.orderId);
      const order2Id = String(o2.checkout?.orderId);

      await confirmCheckoutPayment(db, { userId, orderId: order1Id, paymentKey: 'pk_ext_1' });
      const sub1Before = (await db
        .prepare('SELECT current_period_end, status FROM subscriptions WHERE order_id = ?')
        .get(order1Id)) as { current_period_end: string; status: string };
      assert.equal(sub1Before.status, 'active');

      await confirmCheckoutPayment(db, { userId, orderId: order2Id, paymentKey: 'pk_ext_2' });
      const sub1AfterStack = (await db
        .prepare('SELECT current_period_end, status FROM subscriptions WHERE order_id = ?')
        .get(order1Id)) as { current_period_end: string; status: string };
      const sub2BeforeRefund = (await db
        .prepare('SELECT current_period_end, status FROM subscriptions WHERE order_id = ?')
        .get(order2Id)) as { current_period_end: string; status: string };
      assert.equal(sub1AfterStack.status, 'superseded');
      assert.equal(sub2BeforeRefund.status, 'active');
      assert.equal(
        Date.parse(sub2BeforeRefund.current_period_end) - Date.parse(sub1AfterStack.current_period_end),
        365 * DAY_MS
      );

      // Refund only the second order -> first order returns to active with its own end.
      const refund2 = (await processPortoneWebhookEvent(db, {
        eventId: 'evt_refund_second_only',
        type: 'Transaction.Refunded',
        orderId: order2Id,
      })) as WebhookResult;
      assert.equal(refund2.ok, true);
      assert.equal(refund2.refunded, true);
      assert.equal(refund2.subscription?.tier, 'premium');
      assert.equal(refund2.subscription?.isPremium, true);
      assert.equal(refund2.subscription?.status, 'active');
      assert.equal(refund2.subscription?.activePlanKey, 'pro_monthly');
      assert.equal(refund2.subscription?.expiresAt, sub1Before.current_period_end);

      const sub1Restored = (await db
        .prepare('SELECT status, current_period_end FROM subscriptions WHERE order_id = ?')
        .get(order1Id)) as { status: string; current_period_end: string };
      const sub2Refunded = (await db
        .prepare('SELECT status FROM subscriptions WHERE order_id = ?')
        .get(order2Id)) as { status: string };
      const userAfterRefund2 = (await db
        .prepare('SELECT subscription_tier, subscription_expires_at FROM users WHERE id = ?')
        .get(userId)) as { subscription_tier: string; subscription_expires_at: string | null };
      assert.equal(sub1Restored.status, 'active');
      assert.equal(sub1Restored.current_period_end, sub1Before.current_period_end);
      assert.equal(sub2Refunded.status, 'refunded');
      assert.equal(userAfterRefund2.subscription_tier, 'premium');
      assert.equal(userAfterRefund2.subscription_expires_at, sub1Before.current_period_end);

      // Refund the remaining first order -> no unexpired paid order left, user becomes free.
      const refund1 = (await processPortoneWebhookEvent(db, {
        eventId: 'evt_refund_last_remaining',
        type: 'Transaction.Refunded',
        orderId: order1Id,
      })) as WebhookResult;
      assert.equal(refund1.ok, true);
      assert.equal(refund1.refunded, true);
      assert.equal(refund1.subscription?.tier, 'free');
      assert.equal(refund1.subscription?.isPremium, false);
      const userAfterRefund1 = (await db
        .prepare('SELECT subscription_tier, subscription_source, subscription_expires_at FROM users WHERE id = ?')
        .get(userId)) as { subscription_tier: string; subscription_source: string; subscription_expires_at: string | null };
      assert.equal(userAfterRefund1.subscription_tier, 'free');
      assert.equal(userAfterRefund1.subscription_source, 'refunded');
      assert.equal(userAfterRefund1.subscription_expires_at, null);

      // Expired superseded row must not be revived when the active order is refunded.
      const u2 = await db
        .prepare("INSERT INTO users (role, subscription_tier) VALUES ('member', 'free')")
        .run();
      const expiredUserId = Number(u2.lastInsertRowid);
      const oldSub = (await createCheckoutOrder(db, { userId: expiredUserId, planKey: 'pro_monthly', provider: 'toss_portone' })) as CheckoutResult;
      const curSub = (await createCheckoutOrder(db, { userId: expiredUserId, planKey: 'pro_monthly', provider: 'toss_portone' })) as CheckoutResult;
      const oldOrderId = String(oldSub.checkout?.orderId);
      const curOrderId = String(curSub.checkout?.orderId);
      await confirmCheckoutPayment(db, { userId: expiredUserId, orderId: oldOrderId, paymentKey: 'pk_old_exp' });
      await confirmCheckoutPayment(db, { userId: expiredUserId, orderId: curOrderId, paymentKey: 'pk_cur_act' });
      await db
        .prepare("UPDATE subscriptions SET current_period_end = '2020-01-01T00:00:00.000Z' WHERE order_id = ?")
        .run(oldOrderId);
      const refundCur = (await processPortoneWebhookEvent(db, {
        eventId: 'evt_refund_with_expired_prev',
        type: 'Transaction.Refunded',
        orderId: curOrderId,
      })) as WebhookResult;
      assert.equal(refundCur.subscription?.isPremium, false);
      assert.equal(refundCur.subscription?.tier, 'free');
      const oldRow = (await db
        .prepare('SELECT status FROM subscriptions WHERE order_id = ?')
        .get(oldOrderId)) as { status: string };
      assert.equal(oldRow.status, 'superseded');
    } finally {
      cleanup();
    }
  });

  it('keeps the second order active for its own length when only the first order is refunded', async () => {
    enableSandboxBillingEnv();
    const { db, cleanup } = await createIsolatedBillingDb();
    try {
      const u = await db
        .prepare("INSERT INTO users (role, subscription_tier) VALUES ('member', 'free')")
        .run();
      const userId = Number(u.lastInsertRowid);

      const o1 = (await createCheckoutOrder(db, { userId, planKey: 'pro_monthly', provider: 'toss_portone' })) as CheckoutResult;
      const o2 = (await createCheckoutOrder(db, { userId, planKey: 'pro_yearly', provider: 'toss_portone' })) as CheckoutResult;
      const order1Id = String(o1.checkout?.orderId);
      const order2Id = String(o2.checkout?.orderId);

      await confirmCheckoutPayment(db, { userId, orderId: order1Id, paymentKey: 'pk_first_1' });
      await confirmCheckoutPayment(db, { userId, orderId: order2Id, paymentKey: 'pk_first_2' });
      const sub2Before = (await db
        .prepare('SELECT current_period_end FROM subscriptions WHERE order_id = ?')
        .get(order2Id)) as { current_period_end: string };

      const refund1 = (await processPortoneWebhookEvent(db, {
        eventId: 'evt_refund_first_while_second_runs',
        type: 'Transaction.Refunded',
        orderId: order1Id,
      })) as WebhookResult;
      assert.equal(refund1.ok, true);
      assert.equal(refund1.refunded, true);
      assert.equal(refund1.subscription?.tier, 'premium');
      assert.equal(refund1.subscription?.isPremium, true);
      assert.equal(refund1.subscription?.status, 'active');
      assert.equal(refund1.subscription?.activePlanKey, 'pro_yearly');
      // The first month was not used yet, so the year now runs from today and not from next month.
      const dayMs = 24 * 60 * 60 * 1000;
      const shiftedDays =
        (Date.parse(sub2Before.current_period_end) - Date.parse(String(refund1.subscription?.expiresAt))) / dayMs;
      assert.ok(Math.abs(shiftedDays - 30) < 0.01, `shifted by ${shiftedDays} days`);
      const leftDays = (Date.parse(String(refund1.subscription?.expiresAt)) - Date.now()) / dayMs;
      assert.ok(Math.abs(leftDays - 365) < 0.01, `${leftDays} days left`);

      const sub1After = (await db
        .prepare('SELECT status FROM subscriptions WHERE order_id = ?')
        .get(order1Id)) as { status: string };
      const sub2After = (await db
        .prepare('SELECT status, current_period_end FROM subscriptions WHERE order_id = ?')
        .get(order2Id)) as { status: string; current_period_end: string };
      assert.equal(sub1After.status, 'refunded');
      assert.equal(sub2After.status, 'active');
      assert.equal(sub2After.current_period_end, refund1.subscription?.expiresAt);

      // A second message about the same refund, with its own number, takes no more time back.
      await processPortoneWebhookEvent(db, {
        eventId: 'evt_refund_first_again',
        type: 'Transaction.Refunded',
        orderId: order1Id,
      });
      const sub2Again = (await db
        .prepare('SELECT status, current_period_end FROM subscriptions WHERE order_id = ?')
        .get(order2Id)) as { status: string; current_period_end: string };
      assert.deepEqual({ ...sub2Again }, { ...sub2After });
    } finally {
      cleanup();
    }
  });

  it('changes only the order on cancel or refund webhooks for unpaid pending orders without altering member plans', async () => {
    enableSandboxBillingEnv();
    const { db, cleanup } = await createIsolatedBillingDb();
    try {
      const cbtUser = await db
        .prepare("INSERT INTO users (role, subscription_tier, subscription_source, subscription_expires_at) VALUES ('member', 'premium', 'cbt_free', NULL)")
        .run();
      const promoUser = await db
        .prepare("INSERT INTO users (role, subscription_tier, subscription_source, subscription_expires_at) VALUES ('member', 'premium', 'promo', '2099-01-01T00:00:00.000Z')")
        .run();
      const freeUser = await db
        .prepare("INSERT INTO users (role, subscription_tier, subscription_source, subscription_expires_at) VALUES ('member', 'free', NULL, NULL)")
        .run();
      const manualUser = await db
        .prepare("INSERT INTO users (role, subscription_tier, subscription_source, subscription_expires_at) VALUES ('member', 'premium', 'manual_partner', NULL)")
        .run();

      const cbtOrder = (await createCheckoutOrder(db, { userId: Number(cbtUser.lastInsertRowid), planKey: 'pro_monthly', provider: 'toss_portone' })) as CheckoutResult;
      const promoOrder = (await createCheckoutOrder(db, { userId: Number(promoUser.lastInsertRowid), planKey: 'pro_yearly', provider: 'toss_portone' })) as CheckoutResult;
      const freeOrder = (await createCheckoutOrder(db, { userId: Number(freeUser.lastInsertRowid), planKey: 'pro_monthly', provider: 'toss_portone' })) as CheckoutResult;
      const manualOrder = (await createCheckoutOrder(db, { userId: Number(manualUser.lastInsertRowid), planKey: 'pro_monthly', provider: 'toss_portone' })) as CheckoutResult;

      const cbtCancel = (await processPortoneWebhookEvent(db, {
        eventId: 'evt_cancel_pending_cbt',
        type: 'Transaction.Cancelled',
        orderId: String(cbtOrder.checkout?.orderId),
      })) as WebhookResult;
      assert.equal(cbtCancel.ok, true);
      assert.equal(cbtCancel.refunded, false);
      assert.equal(cbtCancel.canceled, true);
      assert.equal(cbtCancel.subscription?.isPremium, true);
      assert.equal(cbtCancel.subscription?.entitlementSource, 'cbt_free');

      // A subsequent refund webhook with a new eventId on that same unpaid order must still leave the plan intact.
      const cbtRefundAgain = (await processPortoneWebhookEvent(db, {
        eventId: 'evt_refund_pending_cbt_2',
        type: 'Transaction.Refunded',
        orderId: String(cbtOrder.checkout?.orderId),
      })) as WebhookResult;
      assert.equal(cbtRefundAgain.ok, true);
      assert.equal(cbtRefundAgain.refunded, false);
      assert.equal(cbtRefundAgain.subscription?.isPremium, true);
      assert.equal(cbtRefundAgain.subscription?.entitlementSource, 'cbt_free');

      const cbtRow = (await db
        .prepare('SELECT subscription_tier, subscription_source, subscription_expires_at FROM users WHERE id = ?')
        .get(Number(cbtUser.lastInsertRowid))) as { subscription_tier: string; subscription_source: string; subscription_expires_at: string | null };
      assert.deepEqual(cbtRow, {
        subscription_tier: 'premium',
        subscription_source: 'cbt_free',
        subscription_expires_at: null,
      });

      const promoRefund = (await processPortoneWebhookEvent(db, {
        eventId: 'evt_refund_pending_promo',
        type: 'Transaction.Refunded',
        orderId: String(promoOrder.checkout?.orderId),
      })) as WebhookResult;
      assert.equal(promoRefund.ok, true);
      assert.equal(promoRefund.refunded, false);
      assert.equal(promoRefund.subscription?.isPremium, true);
      assert.equal(promoRefund.subscription?.entitlementSource, 'special');
      const promoRow = (await db
        .prepare('SELECT subscription_tier, subscription_source, subscription_expires_at FROM users WHERE id = ?')
        .get(Number(promoUser.lastInsertRowid))) as { subscription_tier: string; subscription_source: string; subscription_expires_at: string | null };
      assert.deepEqual(promoRow, {
        subscription_tier: 'premium',
        subscription_source: 'promo',
        subscription_expires_at: '2099-01-01T00:00:00.000Z',
      });

      await processPortoneWebhookEvent(db, {
        eventId: 'evt_cancel_pending_free',
        type: 'Transaction.Cancelled',
        orderId: String(freeOrder.checkout?.orderId),
      });
      const freeRow = (await db
        .prepare('SELECT subscription_tier, subscription_source FROM users WHERE id = ?')
        .get(Number(freeUser.lastInsertRowid))) as { subscription_tier: string; subscription_source: string | null };
      assert.equal(freeRow.subscription_tier, 'free');
      assert.equal(freeRow.subscription_source, null);
      assert.equal((await getUserSubscriptionStatus(db, Number(freeUser.lastInsertRowid))).status, 'free');

      await processPortoneWebhookEvent(db, {
        eventId: 'evt_cancel_pending_manual',
        type: 'Transaction.Cancelled',
        orderId: String(manualOrder.checkout?.orderId),
      });
      assert.equal((await getUserSubscriptionStatus(db, Number(manualUser.lastInsertRowid))).isPremium, true);

      const orderStatuses = (await db
        .prepare('SELECT status FROM subscriptions ORDER BY id ASC')
        .all()) as Array<{ status: string }>;
      assert.deepEqual(orderStatuses.map((r) => r.status), ['canceled', 'canceled', 'canceled', 'canceled']);
    } finally {
      cleanup();
    }
  });

  it('stacks parallel confirms without losing a period and locks the users row FOR UPDATE on Postgres before reading periods', async () => {
    enableSandboxBillingEnv();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const { db, cleanup } = await createIsolatedBillingDb();
    try {
      const u = await db
        .prepare("INSERT INTO users (role, subscription_tier) VALUES ('member', 'free')")
        .run();
      const userId = Number(u.lastInsertRowid);
      const o1 = (await createCheckoutOrder(db, { userId, planKey: 'pro_monthly', provider: 'toss_portone' })) as CheckoutResult;
      const o2 = (await createCheckoutOrder(db, { userId, planKey: 'pro_yearly', provider: 'toss_portone' })) as CheckoutResult;
      const order1Id = String(o1.checkout?.orderId);
      const order2Id = String(o2.checkout?.orderId);

      await Promise.all([
        confirmCheckoutPayment(db, { userId, orderId: order1Id, paymentKey: 'pk_par_sql_1' }),
        confirmCheckoutPayment(db, { userId, orderId: order2Id, paymentKey: 'pk_par_sql_2' }),
      ]);
      const sqlSubs = (await db
        .prepare('SELECT order_id, plan_key, status, current_period_end FROM subscriptions WHERE user_id = ?')
        .all(userId)) as Array<{ order_id: string; plan_key: string; status: string; current_period_end: string }>;
      const sqlActive = sqlSubs.find((r) => r.status === 'active');
      const sqlSuperseded = sqlSubs.find((r) => r.status === 'superseded');
      assert.ok(sqlActive && sqlSuperseded);
      const sqlExpectedGap = (sqlActive.plan_key === 'pro_yearly' ? 365 : 30) * DAY_MS;
      assert.equal(
        Date.parse(sqlActive.current_period_end) - Date.parse(sqlSuperseded.current_period_end),
        sqlExpectedGap
      );
    } finally {
      cleanup();
    }

    // Mock Postgres adapter enforcing row lock serialization on `SELECT id FROM users WHERE id = ? FOR UPDATE`.
    interface MockSubRow {
      id: number;
      user_id: number;
      plan_key: string;
      billing_cycle: string;
      provider: string;
      provider_subscription_id: string | null;
      order_id: string;
      status: string;
      amount_krw: number;
      current_period_start: string | null;
      current_period_end: string | null;
      canceled_at: string | null;
      updated_at: string;
    }
    const pgUser = {
      id: 7,
      role: 'member',
      subscription_tier: 'free',
      subscription_source: null as string | null,
      premium_upgraded_at: null as string | null,
      subscription_expires_at: null as string | null,
    };
    const pgSubs: MockSubRow[] = [
      {
        id: 1,
        user_id: 7,
        plan_key: 'pro_monthly',
        billing_cycle: 'monthly',
        provider: 'toss_portone',
        provider_subscription_id: null,
        order_id: 'pg_ord_1',
        status: 'pending',
        amount_krw: 6900,
        current_period_start: null,
        current_period_end: null,
        canceled_at: null,
        updated_at: '',
      },
      {
        id: 2,
        user_id: 7,
        plan_key: 'pro_yearly',
        billing_cycle: 'yearly',
        provider: 'toss_portone',
        provider_subscription_id: null,
        order_id: 'pg_ord_2',
        status: 'pending',
        amount_krw: 59000,
        current_period_start: null,
        current_period_end: null,
        canceled_at: null,
        updated_at: '',
      },
    ];
    const pgEvents = new Set<string>();
    const txLogs: string[][] = [];
    let lockChain: Promise<void> = Promise.resolve();

    const makeExecutor = (log: string[] | null) => ({
      dialect: 'postgres',
      prepare(sql: string) {
        return {
          async get(...params: unknown[]) {
            log?.push(sql);
            if (sql.includes('FROM users') && sql.includes('FOR UPDATE')) {
              return { id: pgUser.id };
            }
            if (sql.includes('FROM users WHERE id = ?')) {
              return { ...pgUser };
            }
            if (sql.includes('FROM subscriptions WHERE order_id = ?')) {
              return pgSubs.find((r) => r.order_id === params[0]);
            }
            if (sql.includes('FROM payment_events WHERE event_id = ?')) {
              return pgEvents.has(String(params[0])) ? { id: 1 } : undefined;
            }
            if (sql.includes('provider_subscription_id = ?')) {
              return pgSubs.find(
                (r) => r.provider_subscription_id === params[0] && r.order_id !== params[1]
              );
            }
            if (sql.includes('SELECT MAX(current_period_end)')) {
              await Promise.resolve();
              const ends = pgSubs
                .filter(
                  (r) =>
                    r.user_id === Number(params[0]) &&
                    (r.status === 'active' || r.status === 'canceled') &&
                    Boolean(r.current_period_end)
                )
                .map((r) => String(r.current_period_end))
                .sort();
              return { max_end: ends.at(-1) || null };
            }
            if (sql.includes("status = 'pending'")) {
              return pgSubs.find((r) => r.user_id === Number(params[0]) && r.status === 'pending');
            }
            return undefined;
          },
          async all(...params: unknown[]) {
            log?.push(sql);
            if (sql.includes('FROM subscriptions')) {
              return pgSubs
                .filter((r) => r.user_id === Number(params[0]) && r.status !== 'pending')
                .sort((a, b) => b.id - a.id);
            }
            return [];
          },
          async run(...params: unknown[]) {
            log?.push(sql);
            if (sql.includes("SET status = 'active'")) {
              const row = pgSubs.find((r) => r.id === Number(params[4]) && r.status === 'pending');
              if (!row) return { changes: 0 };
              row.status = 'active';
              row.provider_subscription_id = params[0] ? String(params[0]) : null;
              row.current_period_start = String(params[1]);
              row.current_period_end = String(params[2]);
              row.updated_at = String(params[3]);
              return { changes: 1 };
            }
            if (sql.includes("SET status = 'superseded'")) {
              let changes = 0;
              for (const row of pgSubs) {
                if (row.user_id === Number(params[1]) && row.status === 'active' && row.id !== Number(params[2])) {
                  row.status = 'superseded';
                  row.updated_at = String(params[0]);
                  changes += 1;
                }
              }
              return { changes };
            }
            if (sql.includes('INSERT INTO payment_events')) {
              pgEvents.add(String(params[0]));
              return { changes: 1 };
            }
            if (sql.includes('UPDATE users')) {
              pgUser.subscription_tier = 'premium';
              pgUser.subscription_source = String(params[0]);
              pgUser.premium_upgraded_at = pgUser.premium_upgraded_at || String(params[1]);
              pgUser.subscription_expires_at = String(params[2]);
              return { changes: 1 };
            }
            return { changes: 0 };
          },
        };
      },
    });

    const pgMockDb = {
      dialect: 'postgres',
      async exec() {},
      prepare: makeExecutor(null).prepare,
      async transaction(fn: (txDb: unknown) => Promise<unknown>) {
        const log: string[] = [];
        txLogs.push(log);
        let releaseLock: () => void = () => {};
        const txBase = makeExecutor(log);
        const txDb = {
          dialect: 'postgres',
          prepare(sql: string) {
            const baseStmt = txBase.prepare(sql);
            if (sql.includes('FROM users') && sql.includes('FOR UPDATE')) {
              return {
                ...baseStmt,
                async get(...params: unknown[]) {
                  const prev = lockChain;
                  let unlocked = () => {};
                  lockChain = new Promise<void>((resolve) => {
                    unlocked = resolve;
                  });
                  await prev;
                  releaseLock = unlocked;
                  return baseStmt.get(...params);
                },
              };
            }
            return baseStmt;
          },
        };
        try {
          return await fn(txDb);
        } finally {
          releaseLock();
        }
      },
    };

    await Promise.all([
      confirmCheckoutPayment(pgMockDb, { userId: 7, orderId: 'pg_ord_1', paymentKey: 'pk_pg_1' }),
      confirmCheckoutPayment(pgMockDb, { userId: 7, orderId: 'pg_ord_2', paymentKey: 'pk_pg_2' }),
    ]);

    assert.equal(txLogs.length, 2);
    for (const log of txLogs) {
      const lockIdx = log.findIndex((s) => s.includes('FROM users') && s.includes('FOR UPDATE'));
      const maxIdx = log.findIndex((s) => s.includes('SELECT MAX(current_period_end)'));
      assert.ok(lockIdx >= 0, 'Expected FOR UPDATE lock on users row');
      assert.ok(maxIdx > lockIdx, 'Expected FOR UPDATE lock before reading MAX(current_period_end)');
    }
    const pgActive = pgSubs.find((r) => r.status === 'active');
    const pgSuperseded = pgSubs.find((r) => r.status === 'superseded');
    assert.ok(pgActive && pgSuperseded && pgActive.current_period_end && pgSuperseded.current_period_end);
    const pgExpectedGap = (pgActive.plan_key === 'pro_yearly' ? 365 : 30) * DAY_MS;
    assert.equal(
      Date.parse(pgActive.current_period_end) - Date.parse(pgSuperseded.current_period_end),
      pgExpectedGap
    );
  });

  it('scopes fallback webhook ids by event type, reads payload.data ids, and treats legacy same-type fallback ids as repeats', async () => {
    enableSandboxBillingEnv();
    const { db, cleanup } = await createIsolatedBillingDb();
    try {
      const u1 = await db
        .prepare("INSERT INTO users (role, subscription_tier) VALUES ('member', 'free')")
        .run();
      const userId1 = Number(u1.lastInsertRowid);
      const o1 = (await createCheckoutOrder(db, {
        userId: userId1,
        planKey: 'pro_monthly',
        provider: 'toss_portone',
      })) as CheckoutResult;
      const order1Id = String(o1.checkout?.orderId);

      // Paid webhook with no eventId and ids nested under payload.data.
      const paidRes = (await processPortoneWebhookEvent(db, {
        type: 'Transaction.Paid',
        data: { orderId: order1Id, paymentId: 'pay_data_1' },
      })) as WebhookResult & { idempotent?: boolean };
      assert.equal(paidRes.ok, true);
      assert.equal(paidRes.idempotent, false);
      assert.equal(paidRes.subscription?.isPremium, true);

      const paidEvt = (await db
        .prepare('SELECT event_id, event_type FROM payment_events WHERE order_id = ?')
        .get(order1Id)) as { event_id: string; event_type: string };
      assert.equal(paidEvt.event_id, 'transaction.paid:pay_data_1');

      // Refund webhook for the same order/payment with no eventId must not be dropped as a repeat.
      const refundRes = (await processPortoneWebhookEvent(db, {
        type: 'Transaction.Refunded',
        data: { orderId: order1Id, paymentId: 'pay_data_1' },
      })) as WebhookResult & { idempotent?: boolean };
      assert.equal(refundRes.ok, true);
      assert.equal(refundRes.idempotent, false);
      assert.equal(refundRes.refunded, true);
      assert.equal(refundRes.subscription?.isPremium, false);

      const refundEvt = (await db
        .prepare("SELECT event_id FROM payment_events WHERE order_id = ? AND event_type = 'Transaction.Refunded'")
        .get(order1Id)) as { event_id: string } | undefined;
      assert.equal(refundEvt?.event_id, 'transaction.refunded:pay_data_1');

      // Legacy fallback id (without event type) blocks a repeat of the same event type
      // (both 'payment.confirmed' and exact 'Transaction.Paid'), while still allowing a refund.
      const u2 = await db
        .prepare("INSERT INTO users (role, subscription_tier) VALUES ('member', 'free')")
        .run();
      const userId2 = Number(u2.lastInsertRowid);
      const o2 = (await createCheckoutOrder(db, {
        userId: userId2,
        planKey: 'pro_monthly',
        provider: 'toss_portone',
      })) as CheckoutResult;
      const order2Id = String(o2.checkout?.orderId);
      await confirmCheckoutPayment(db, {
        userId: userId2,
        orderId: order2Id,
        paymentKey: 'pay_legacy_1',
        eventId: 'pay_legacy_1' as any,
      });

      const repeatPaid = (await processPortoneWebhookEvent(db, {
        type: 'Transaction.Paid',
        paymentId: 'pay_legacy_1',
        orderId: order2Id,
      })) as WebhookResult & { idempotent?: boolean };
      assert.equal(repeatPaid.ok, true);
      assert.equal(repeatPaid.idempotent, true);

      await db
        .prepare(
          `INSERT INTO payment_events (event_id, provider, event_type, order_id, amount_krw, status, payload_json, processed_at)
           VALUES ('pay_legacy_exact', 'toss_portone', 'Transaction.Paid', NULL, 0, 'logged', '{}', '2026-01-01T00:00:00.000Z')`
        )
        .run();
      const repeatExact = (await processPortoneWebhookEvent(db, {
        type: 'Transaction.Paid',
        paymentId: 'pay_legacy_exact',
      })) as WebhookResult & { idempotent?: boolean };
      assert.equal(repeatExact.ok, true);
      assert.equal(repeatExact.idempotent, true);

      const refundAfterLegacyPaid = (await processPortoneWebhookEvent(db, {
        type: 'Transaction.Refunded',
        paymentId: 'pay_legacy_1',
        orderId: order2Id,
      })) as WebhookResult & { idempotent?: boolean };
      assert.equal(refundAfterLegacyPaid.ok, true);
      assert.equal(refundAfterLegacyPaid.idempotent, false);
      assert.equal(refundAfterLegacyPaid.refunded, true);
      assert.equal(refundAfterLegacyPaid.subscription?.isPremium, false);
    } finally {
      cleanup();
    }
  });

  it('handles concurrent duplicate refund and logged webhooks as repeats without unique violations', async () => {
    enableSandboxBillingEnv();
    const { db, cleanup } = await createIsolatedBillingDb();
    try {
      const u = await db
        .prepare("INSERT INTO users (role, subscription_tier) VALUES ('member', 'free')")
        .run();
      const userId = Number(u.lastInsertRowid);
      const o = (await createCheckoutOrder(db, {
        userId,
        planKey: 'pro_monthly',
        provider: 'toss_portone',
      })) as CheckoutResult;
      const orderId = String(o.checkout?.orderId);
      await confirmCheckoutPayment(db, { userId, orderId, paymentKey: 'pk_dup_ref_1' });

      const [r1, r2] = (await Promise.all([
        processPortoneWebhookEvent(db, { eventId: 'evt_dup_refund_sql', type: 'Transaction.Refunded', orderId }),
        processPortoneWebhookEvent(db, { eventId: 'evt_dup_refund_sql', type: 'Transaction.Refunded', orderId }),
      ])) as Array<WebhookResult & { idempotent?: boolean }>;
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);
      assert.equal([r1, r2].filter((r) => !r.idempotent).length, 1);
      assert.equal([r1, r2].filter((r) => r.idempotent).length, 1);
      const refundRows = (await db
        .prepare("SELECT id FROM payment_events WHERE event_id = 'evt_dup_refund_sql'")
        .all()) as Array<{ id: number }>;
      assert.equal(refundRows.length, 1);

      const [l1, l2] = (await Promise.all([
        processPortoneWebhookEvent(db, { eventId: 'evt_dup_log_sql', type: 'Transaction.Logged' }),
        processPortoneWebhookEvent(db, { eventId: 'evt_dup_log_sql', type: 'Transaction.Logged' }),
      ])) as Array<{ ok: boolean; idempotent?: boolean }>;
      assert.equal(l1.ok, true);
      assert.equal(l2.ok, true);
      assert.equal([l1, l2].filter((r) => !r.idempotent).length, 1);
      assert.equal([l1, l2].filter((r) => r.idempotent).length, 1);
      const logRows = (await db
        .prepare("SELECT id FROM payment_events WHERE event_id = 'evt_dup_log_sql'")
        .all()) as Array<{ id: number }>;
      assert.equal(logRows.length, 1);
    } finally {
      cleanup();
    }

    // Postgres-dialect mock where both calls pass the pre-lock check and inserting a duplicate
    // without ON CONFLICT DO NOTHING throws a 23505 unique violation.
    const pgUser = {
      id: 9,
      role: 'member',
      subscription_tier: 'premium',
      subscription_source: 'toss_portone_sandbox',
      premium_upgraded_at: '2026-01-01T00:00:00.000Z',
      subscription_expires_at: '2099-01-01T00:00:00.000Z',
    };
    const pgSub = {
      id: 11,
      user_id: 9,
      plan_key: 'pro_monthly',
      billing_cycle: 'monthly',
      provider: 'toss_portone',
      order_id: 'pg_ref_ord_1',
      status: 'active',
      amount_krw: 6900,
      current_period_start: '2026-01-01T00:00:00.000Z',
      current_period_end: '2099-01-01T00:00:00.000Z',
      canceled_at: null as string | null,
      updated_at: '2026-01-01T00:00:00.000Z',
    };
    const pgEvents = new Map<string, { id: number; event_type: string }>();
    const txLogs: string[][] = [];
    const insertSqlSeen: string[] = [];
    let lockChain: Promise<void> = Promise.resolve();

    const makeExec = (log: string[] | null) => ({
      dialect: 'postgres',
      prepare(sql: string) {
        return {
          async get(...params: unknown[]) {
            log?.push(sql);
            if (sql.includes('FROM users') && sql.includes('FOR UPDATE')) {
              return { id: pgUser.id };
            }
            if (sql.includes('FROM users WHERE id = ?')) {
              return { ...pgUser };
            }
            if (sql.includes('FROM payment_events WHERE event_id = ?')) {
              if (!log) await Promise.resolve();
              return pgEvents.get(String(params[0]));
            }
            if (sql.includes('FROM subscriptions WHERE order_id = ?')) {
              return params[0] === pgSub.order_id ? { ...pgSub } : undefined;
            }
            if (sql.includes('FROM subscriptions WHERE id = ?')) {
              return Number(params[0]) === pgSub.id ? { ...pgSub } : undefined;
            }
            if (sql.includes("status IN ('active', 'canceled', 'superseded')")) {
              return undefined;
            }
            if (sql.includes("status = 'pending'")) {
              return undefined;
            }
            return undefined;
          },
          async all() {
            log?.push(sql);
            if (sql.includes('FROM subscriptions')) return [{ ...pgSub }];
            return [];
          },
          async run(...params: unknown[]) {
            log?.push(sql);
            if (sql.includes('INSERT INTO payment_events')) {
              insertSqlSeen.push(sql);
              if (!log) await Promise.resolve();
              const evtId = String(params[0]);
              const isLogged = sql.includes("'logged'");
              const evtType = String(isLogged ? params[1] : params[2]);
              if (pgEvents.has(evtId)) {
                if (/ON\s+CONFLICT[\s\S]*DO\s+NOTHING/i.test(sql)) {
                  return { changes: 0 };
                }
                const err = new Error('duplicate key value violates unique constraint') as Error & {
                  code?: string;
                };
                err.code = '23505';
                throw err;
              }
              pgEvents.set(evtId, { id: pgEvents.size + 1, event_type: evtType });
              return { changes: 1 };
            }
            if (sql.includes('UPDATE subscriptions')) {
              pgSub.status = String(params[0]);
              pgSub.canceled_at = pgSub.canceled_at || String(params[1]);
              pgSub.updated_at = String(params[2]);
              return { changes: 1 };
            }
            if (sql.includes('UPDATE users')) {
              pgUser.subscription_tier = 'free';
              pgUser.subscription_source = 'refunded';
              pgUser.subscription_expires_at = '';
              return { changes: 1 };
            }
            return { changes: 0 };
          },
        };
      },
    });

    const pgMockDb = {
      dialect: 'postgres',
      async exec() {},
      prepare: makeExec(null).prepare,
      async transaction(fn: (txDb: unknown) => Promise<unknown>) {
        const log: string[] = [];
        txLogs.push(log);
        let releaseLock: () => void = () => {};
        const txBase = makeExec(log);
        const txDb = {
          dialect: 'postgres',
          prepare(sql: string) {
            const baseStmt = txBase.prepare(sql);
            if (sql.includes('FROM users') && sql.includes('FOR UPDATE')) {
              return {
                ...baseStmt,
                async get(...params: unknown[]) {
                  const prev = lockChain;
                  let unlocked = () => {};
                  lockChain = new Promise<void>((resolve) => {
                    unlocked = resolve;
                  });
                  await prev;
                  releaseLock = unlocked;
                  return baseStmt.get(...params);
                },
              };
            }
            return baseStmt;
          },
        };
        try {
          return await fn(txDb);
        } finally {
          releaseLock();
        }
      },
    };

    const [pgR1, pgR2] = (await Promise.all([
      processPortoneWebhookEvent(pgMockDb, {
        eventId: 'evt_dup_refund_pg',
        type: 'Transaction.Refunded',
        orderId: pgSub.order_id,
      }),
      processPortoneWebhookEvent(pgMockDb, {
        eventId: 'evt_dup_refund_pg',
        type: 'Transaction.Refunded',
        orderId: pgSub.order_id,
      }),
    ])) as Array<WebhookResult & { idempotent?: boolean }>;
    assert.equal(pgR1.ok, true);
    assert.equal(pgR2.ok, true);
    assert.equal([pgR1, pgR2].filter((r) => !r.idempotent).length, 1);
    assert.equal([pgR1, pgR2].filter((r) => r.idempotent).length, 1);
    assert.equal(txLogs.length, 2);
    for (const log of txLogs) {
      const lockIdx = log.findIndex((s) => s.includes('FROM users') && s.includes('FOR UPDATE'));
      const evtIdx = log.findIndex((s) => s.includes('FROM payment_events WHERE event_id = ?'));
      assert.ok(lockIdx >= 0 && evtIdx > lockIdx, 'Expected event re-check after users FOR UPDATE lock');
    }

    const [pgL1, pgL2] = (await Promise.all([
      processPortoneWebhookEvent(pgMockDb, { eventId: 'evt_dup_log_pg', type: 'Transaction.Logged' }),
      processPortoneWebhookEvent(pgMockDb, { eventId: 'evt_dup_log_pg', type: 'Transaction.Logged' }),
    ])) as Array<{ ok: boolean; idempotent?: boolean }>;
    assert.equal(pgL1.ok, true);
    assert.equal(pgL2.ok, true);
    assert.equal([pgL1, pgL2].filter((r) => !r.idempotent).length, 1);
    assert.equal([pgL1, pgL2].filter((r) => r.idempotent).length, 1);
    assert.ok(insertSqlSeen.every((sql) => /ON\s+CONFLICT[\s\S]*DO\s+NOTHING/i.test(sql)));
  });
});
