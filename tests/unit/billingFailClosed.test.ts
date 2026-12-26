// Unit tests for fail-closed production billing verification & PortOne webhook HMAC (C-02)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import {
  getBillingProviderAdapter,
  verifyPortoneWebhookSignature,
} from '../../server/billingService.js';

const SAVED_ENV = {
  NODE_ENV: process.env.NODE_ENV,
  PORTONE_WEBHOOK_SECRET: process.env.PORTONE_WEBHOOK_SECRET,
  TOSS_SECRET_KEY: process.env.TOSS_SECRET_KEY,
  PORTONE_API_SECRET: process.env.PORTONE_API_SECRET,
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
  ALLOW_BILLING_SANDBOX: process.env.ALLOW_BILLING_SANDBOX,
};

function restoreEnv() {
  for (const [key, value] of Object.entries(SAVED_ENV)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

describe('Unit: Billing Webhook & Payment Verification Fail-Closed Policy (C-02)', () => {
  afterEach(() => {
    restoreEnv();
  });

  it('rejects unsigned or unconfigured PortOne webhooks in production (fail-closed)', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.PORTONE_WEBHOOK_SECRET;
    process.env.ALLOW_BILLING_SANDBOX = 'true';

    const payload = { eventId: 'evt_prod_1', type: 'Transaction.Paid', orderId: 'invtry_1' };
    const rawPayload = Buffer.from(JSON.stringify(payload), 'utf8');
    assert.equal(verifyPortoneWebhookSignature(rawPayload, ''), false);
    assert.equal(verifyPortoneWebhookSignature(rawPayload, 'fake-sig'), false);

    // Valid secret + matching HMAC over raw bytes succeeds; mismatched HMAC or object input fails
    const secret = 'test-webhook-secret-value';
    process.env.PORTONE_WEBHOOK_SECRET = secret;
    const validHmac = crypto
      .createHmac('sha256', secret)
      .update(rawPayload)
      .digest('hex');
    assert.equal(verifyPortoneWebhookSignature(rawPayload, validHmac), true);
    assert.equal(verifyPortoneWebhookSignature(rawPayload, `sha256=${validHmac}`), true);
    assert.equal(verifyPortoneWebhookSignature(rawPayload, '0'.repeat(64)), false);
    assert.equal(verifyPortoneWebhookSignature(payload, validHmac), false);
  });

  it('blocks sandbox payment approval in production unless ALLOW_BILLING_SANDBOX=true is explicitly enabled', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.TOSS_SECRET_KEY;
    delete process.env.PORTONE_API_SECRET;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.ALLOW_BILLING_SANDBOX;

    const tossAdapter = getBillingProviderAdapter('toss_portone');
    const tossBlocked = await tossAdapter.verifyPayment({
      paymentKey: 'pay_fake',
      orderId: 'invtry_prod_1',
      amountKrw: 6900,
    });
    assert.equal(tossBlocked.ok, false);

    const stripeAdapter = getBillingProviderAdapter('stripe');
    const stripeBlocked = await stripeAdapter.verifyPayment({
      paymentKey: 'pi_fake',
      orderId: 'invtry_prod_2',
      amountKrw: 6900,
    });
    assert.equal(stripeBlocked.ok, false);

    // Explicit opt-in enables CBT sandbox verification in production
    process.env.ALLOW_BILLING_SANDBOX = 'true';
    const tossOptIn = await tossAdapter.verifyPayment({
      paymentKey: 'pay_sbx',
      orderId: 'invtry_prod_3',
      amountKrw: 6900,
    });
    assert.equal(tossOptIn.ok, true);
    assert.equal(tossOptIn.sandbox, true);
  });

  it('preserves sandbox verification and unconfigured webhook convenience in NODE_ENV=test', async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.PORTONE_WEBHOOK_SECRET;
    delete process.env.TOSS_SECRET_KEY;
    delete process.env.PORTONE_API_SECRET;
    delete process.env.ALLOW_BILLING_SANDBOX;

    assert.equal(verifyPortoneWebhookSignature({ eventId: 'evt_test' }, ''), true);
    const tossTest = await getBillingProviderAdapter('toss_portone').verifyPayment({
      paymentKey: 'pay_test',
      orderId: 'invtry_test_1',
      amountKrw: 6900,
    });
    assert.equal(tossTest.ok, true);
    assert.equal(tossTest.sandbox, true);
  });
});

it('binds PortOne lookups to the original store, reference, KRW and full amount even with both providers configured', async (t) => {
  const storeId = crypto.randomUUID();
  const orderId = crypto.randomUUID();
  const savedStore = process.env.PORTONE_STORE_ID;
  t.after(() => {
    restoreEnv();
    if (savedStore === undefined) delete process.env.PORTONE_STORE_ID;
    else process.env.PORTONE_STORE_ID = savedStore;
  });
  process.env.TOSS_SECRET_KEY = crypto.randomUUID();
  process.env.PORTONE_API_SECRET = crypto.randomUUID();
  process.env.PORTONE_STORE_ID = storeId;
  const paid = { id: orderId, status: 'PAID', amount: { total: 19000 }, currency: 'KRW', storeId };
  let body: Record<string, unknown> = paid;
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(body));
  const lookup = () => getBillingProviderAdapter('portone').lookupPayment({ paymentKey: orderId, orderId, amountKrw: 19000, storeId });
  assert.equal((await lookup()).state, 'paid');
  for (const patch of [
    { id: undefined }, { id: 'another' }, { storeId: undefined }, { storeId: 'other' },
    { currency: 'USD' }, { currency: undefined }, { amount: undefined }, { amount: { total: 1 } },
    { status: 'PARTIAL_CANCELLED' }, { status: 'FAILED', storeId: 'other' },
  ]) {
    body = { ...paid, ...patch };
    assert.equal((await lookup()).state, 'uncertain', JSON.stringify(patch));
  }
  body = { ...paid, status: 'FAILED' };
  assert.equal((await lookup()).state, 'failed');
  for (const call of mock.mock.calls) {
    assert.match(String(call.arguments[0]), /api\.portone\.io\/payments\//);
    assert.equal(call.arguments[1]?.method || 'GET', 'GET');
  }
});
