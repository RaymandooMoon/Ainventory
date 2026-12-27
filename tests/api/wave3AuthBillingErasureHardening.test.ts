// UPM-AUTH-01 UPM-AUTH-02 UPM-AUTH-03 UPM-CLOSET-05 UPM-ACCT-01 UPM-ACCT-04 — Wave 3 API TDD regression tests: B1/B3/B4 billing, A1 OTP concurrency, A2 resend masking, A3 login/CBT, Media/Telemetry/Laundry, PIPA erasure, Google race
import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave3-sec-api-'));
const isolatedDbPath = path.join(tmpDir, 'wave3-sec.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-w3.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret-w3';
process.env.OAUTH_STATE_SECRET = 'wave3-test-oauth-state-secret-32chars';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;
delete process.env.TOSS_SECRET_KEY;
delete process.env.PORTONE_API_SECRET;
delete process.env.STRIPE_SECRET_KEY;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

interface MemberCtx {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('API: Wave 3 Hardening (Billing B1-B4, Auth A1-A3, Signed URL, Telemetry, PIPA Erasure, Google Race)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let mockGoogleSub = 'w3_google_race_sub_01';
  let mockGoogleEmail = 'w3_google_race@gmail.com';

  async function registerMember(email: string, displayName: string): Promise<MemberCtx> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const otpBody = (await otpRes.json()) as { devOtpCode?: string };
    const code = String(otpBody.devOtpCode || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: body.user.id,
      token: body.token,
      email: body.user.email,
      defaultCloset: body.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(
      '/api',
      createApiRouter({
        outboxDir: isolatedOutboxDir,
        verifyGoogleIdToken: async (_idToken: string, expectedClientId: string) => ({
          sub: mockGoogleSub,
          email: mockGoogleEmail,
          email_verified: true,
          name: 'Wave3 Google Racer',
          aud: expectedClientId,
          iss: 'https://accounts.google.com',
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(loginRes.status, 200);
    adminToken = String(((await loginRes.json()) as { token?: string }).token || '');
  });

  after(async () => {
    delete process.env.CBT_INVITE_GATE_ENABLED;
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks site_demo billing, rejects unknown providers, prevents webhook revival after cancel, and blocks paymentKey reuse (B1/B2/B3/B4)', async () => {
    const demoRes = await fetch(`${baseUrl}/api/auth/site-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embed: true }),
    });
    assert.equal(demoRes.status, 200);
    const demoToken = String(((await demoRes.json()) as { token?: string }).token || '');

    const demoCheckout = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${demoToken}` },
      body: JSON.stringify({ planKey: 'pro_monthly', provider: 'toss_portone' }),
    });
    assert.equal(demoCheckout.status, 403);

    const member = await registerMember('w3_billing@example.com', 'BillingMember');
    const badProvider = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ planKey: 'pro_monthly', provider: 'fake_pg' }),
    });
    assert.equal(badProvider.status, 400);

    // Order 1: checkout -> confirm -> cancel -> late webhook with DIFFERENT eventId must NOT revive
    const co1 = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ planKey: 'pro_monthly', provider: 'toss_portone' }),
    });
    assert.equal(co1.status, 201);
    const order1 = ((await co1.json()) as { checkout: { orderId: string } }).checkout.orderId;

    const cf1 = await fetch(`${baseUrl}/api/billing/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ orderId: order1, paymentKey: `shared_pay_${order1}` }),
    });
    assert.equal(cf1.status, 200);

    const cancelRes = await fetch(`${baseUrl}/api/billing/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
    });
    assert.equal(cancelRes.status, 200);

    const lateWebhook = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: `late_wh_${order1}`,
        type: 'Transaction.Paid',
        orderId: order1,
        paymentId: `shared_pay_${order1}`,
      }),
    });
    assert.equal(lateWebhook.status, 200);
    const statusAfterWh = await fetch(`${baseUrl}/api/billing/status`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    const statusJson = (await statusAfterWh.json()) as {
      subscription?: { tier?: string; status?: string; cancelAtPeriodEnd?: boolean };
    };
    assert.equal(statusJson.subscription?.status, 'canceled');
    assert.equal(statusJson.subscription?.cancelAtPeriodEnd, true);
    assert.equal(statusJson.subscription?.tier, 'premium');

    // Order 2 reusing Order 1's provider paymentKey must be rejected
    const co2 = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ planKey: 'pro_monthly', provider: 'toss_portone' }),
    });
    const order2 = ((await co2.json()) as { checkout: { orderId: string } }).checkout.orderId;
    const reuseConfirm = await fetch(`${baseUrl}/api/billing/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ orderId: order2, paymentKey: `shared_pay_${order1}` }),
    });
    assert.equal(reuseConfirm.status, 400);
  });

  it('verifies PortOne webhook route HMAC over raw request bytes with spacing, rejects changed bytes, and fails closed without raw body', async () => {
    const prevSecret = process.env.PORTONE_WEBHOOK_SECRET;
    const secret = 'whsec_route_raw_test_secret';
    const sign = (body: string) => crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');
    process.env.PORTONE_WEBHOOK_SECRET = secret;
    try {
      const rawWithSpaces = '  {\n  "type" :  "Transaction.Logged" ,\n  "eventId" : "evt_raw_spaces_01"\n}  ';
      const okRes = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-signature': sign(rawWithSpaces),
        },
        body: rawWithSpaces,
      });
      assert.equal(okRes.status, 200);

      const rawReserializedTest = '  {  "type" : "Transaction.Logged", "eventId" : "evt_raw_reserialized_01"  }  ';
      const reserializedRes = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-signature': sign(JSON.stringify(JSON.parse(rawReserializedTest))),
        },
        body: rawReserializedTest,
      });
      assert.equal(reserializedRes.status, 401);

      const rawOriginal = '  {\n  "type" :  "Transaction.Logged" ,\n  "eventId" : "evt_raw_tampered_01"\n}  ';
      const rawChanged = rawOriginal.replace('01', '02');
      const changedRes = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-signature': sign(rawOriginal),
        },
        body: rawChanged,
      });
      assert.equal(changedRes.status, 401);

      // Non-JSON content type skips express.json verify so req.rawBody is missing.
      const missingRawRes = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
          'webhook-signature': sign('{}'),
        },
        body: '{}',
      });
      assert.equal(missingRawRes.status, 401);

      const emptyBodyRes = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-signature': sign(''),
        },
      });
      assert.equal(emptyBodyRes.status, 401);
    } finally {
      if (prevSecret === undefined) delete process.env.PORTONE_WEBHOOK_SECRET;
      else process.env.PORTONE_WEBHOOK_SECRET = prevSecret;
    }
  });

  it('bounds parallel OTP attempts atomically (A1) and masks email on username resend (A2)', async () => {
    const email = 'w3_otp_race@example.com';
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);

    // 12 concurrent wrong OTP submissions must yield at most 5 OTP_MISMATCH responses
    const burst = await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        fetch(`${baseUrl}/api/auth/verify-email-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, code: String(100000 + idx) }),
        }).then((r) => r.json() as Promise<{ code?: string }>)
      )
    );
    const mismatches = burst.filter((b) => b.code === 'OTP_MISMATCH').length;
    assert.ok(mismatches <= 5, `Expected <= 5 OTP_MISMATCH under concurrency, got ${mismatches}`);

    // A2: legacy register + resend by username must mask email instead of returning raw email
    const regLegacy = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'w3unverified01',
        email: 'secret_hidden_w3@example.com',
        password: 'Password123!',
        displayName: 'Hidden User',
      }),
    });
    assert.equal(regLegacy.status, 201);
    // Clear cooldown in DB so resend executes immediately
    await dbMod.default
      .prepare("UPDATE users SET verify_last_sent_at = '2020-01-01T00:00:00.000Z' WHERE username = ?")
      .run('w3unverified01');

    const resendByUsername = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'w3unverified01' }),
    });
    assert.equal(resendByUsername.status, 200);
    const resendJson = (await resendByUsername.json()) as { user?: { email?: string } };
    assert.notEqual(resendJson.user?.email, 'secret_hidden_w3@example.com');
    assert.match(String(resendJson.user?.email || ''), /\*+@example\.com$/);
  });

  it('supports receipt_image_url in signed-url, blocks site_demo signed-url, and enforces CBT gate before 409 on register', async () => {
    const member = await registerMember('w3_receipt@example.com', 'ReceiptOwner');
    const receiptFile = `${member.defaultCloset}-11111111-1111-4111-8111-111111111111.webp`;
    await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, receipt_image_url, status)
         VALUES (?, 'Receipt Bag', 'bag', 'tote', '블랙', '#111111', '/seed/st-01-black-oversized-bomber.webp', ?, 'active')`
      )
      .run(member.defaultCloset, `/uploads/${receiptFile}`);

    const signedReceipt = await fetch(
      `${baseUrl}/api/uploads/signed-url/${encodeURIComponent(receiptFile)}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(signedReceipt.status, 200);

    const demoRes = await fetch(`${baseUrl}/api/auth/site-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embed: true }),
    });
    const demoToken = String(((await demoRes.json()) as { token?: string }).token || '');
    const demoSigned = await fetch(
      `${baseUrl}/api/uploads/signed-url/${encodeURIComponent(receiptFile)}`,
      { headers: { Authorization: `Bearer ${demoToken}` } }
    );
    assert.equal(demoSigned.status, 403);

    // CBT gate checked BEFORE username/email 409 enumeration on /auth/register
    process.env.CBT_INVITE_GATE_ENABLED = 'true';
    try {
      const enumAttempt = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'admin',
          email: member.email,
          password: 'Password123!',
          displayName: 'Probe',
        }),
      });
      assert.equal(enumAttempt.status, 403);
      const enumJson = (await enumAttempt.json()) as { code?: string };
      assert.equal(enumJson.code, 'CBT_INVITE_REQUIRED');
    } finally {
      delete process.env.CBT_INVITE_GATE_ENABLED;
    }
  });

  it('erases or pseudonymizes all 7 remaining user-linked tables & feedback files on DELETE /auth/account (PIPA)', async () => {
    const member = await registerMember('w3_erasure@example.com', 'ErasureUser');
    const otherMember = await registerMember('w3_erasure_other@example.com', 'OtherErasureUser');
    const nowIso = new Date().toISOString();

    // Seed unpaid pending subscription + paid active subscription + logged, processed refund, orphan user, and authenticity payment_events
    await dbMod.default
      .prepare(
        `INSERT INTO subscriptions (user_id, plan_key, billing_cycle, provider, order_id, status, amount_krw, currency, created_at, updated_at)
         VALUES (?, 'pro_monthly', 'monthly', 'toss_portone', 'ord_unpaid_w3', 'pending', 6900, 'KRW', ?, ?)`
      )
      .run(member.id, nowIso, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO subscriptions (user_id, plan_key, billing_cycle, provider, provider_customer_id, order_id, status, amount_krw, currency, created_at, updated_at)
         VALUES (?, 'pro_monthly', 'monthly', 'toss_portone', 'cust_pii_123', 'ord_paid_w3', 'active', 6900, 'KRW', ?, ?)`
      )
      .run(member.id, nowIso, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
         VALUES ('evt_logged_w3', 'toss_portone', 'Transaction.Logged', ?, 'ord_paid_w3', 6900, 'logged', '{"buyerName":"PII"}', ?)`
      )
      .run(member.id, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
         VALUES ('evt_refund_w3', 'toss_portone', 'Transaction.Refunded', ?, 'ord_paid_w3', 6900, 'processed', '{"rawRefund":"SECRET"}', ?)`
      )
      .run(member.id, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
         VALUES ('evt_user_only_w3', 'toss_portone', 'payment.refund_pending', ?, 'ord_orphan_w3', 12000, 'refund_pending', '{"email":"pii@example.com"}', ?)`
      )
      .run(member.id, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO authenticity_payment_orders (order_id, user_id, garment_id, partner_id, turnaround_tier, amount_krw, provider, status, expires_at, paid_at, created_at)
         VALUES ('authpay_erased_w3', ?, 999, 'legitgrails', 'standard', 19000, 'toss_portone', 'refund_pending', ?, ?, ?)`
      )
      .run(member.id, nowIso, nowIso, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
         VALUES ('auth_refund_pending:authpay_erased_w3', 'toss_portone', 'authenticity.refund_pending', ?, 'authpay_erased_w3', 19000, 'refund_pending', '{"rawAuth":"SECRET"}', ?)`
      )
      .run(member.id, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO payment_events (event_id, provider, event_type, user_id, order_id, amount_krw, status, payload_json, processed_at)
         VALUES ('evt_other_member_w3', 'toss_portone', 'payment.confirmed', ?, 'ord_other_w3', 6900, 'processed', '{"keep":"yes"}', ?)`
      )
      .run(otherMember.id, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO product_events (user_id, session_id, event_name, props_json, platform)
         VALUES (?, 'sess_w3', 'app_opened', '{}', 'web')`
      )
      .run(member.id);
    await dbMod.default
      .prepare(
        `INSERT INTO vton_jobs (id, user_id, status, payload_hash, created_at, updated_at)
         VALUES ('vton_job_w3', ?, 'done', 'hash_w3', ?, ?)`
      )
      .run(member.id, nowIso, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, created_at)
         VALUES (?, 'vton_synthesize', 1, 'ok', ?)`
      )
      .run(String(member.id), nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO ai_quota_reservations (request_key, user_id, feature, units, status, created_at, updated_at)
         VALUES ('res_w3', ?, 'vton_synthesize', 1, 'consumed', ?, ?)`
      )
      .run(String(member.id), nowIso, nowIso);

    const fbScreenshot = `cbt-fb-w3-${member.id}.png`;
    const fbNoEmailShot = `cbt-fb-w3-noemail-${member.id}.png`;
    await dbMod.storage.putUpload(fbScreenshot, Buffer.from('png-mock'), 'image/png');
    await dbMod.storage.putUpload(fbNoEmailShot, Buffer.from('png-mock'), 'image/png');
    await dbMod.default
      .prepare(
        `INSERT INTO cbt_feedback_reports (user_id, user_email, user_display_name, category, message, screenshot_key, attachment_keys_json, device_info, diagnostics_json, created_at, updated_at)
         VALUES (?, ?, 'ErasureUser', 'bug', 'private bug report', ?, ?, '{"ua":"secret"}', '{"log":"secret"}', ?, ?)`
      )
      .run(String(member.id), member.email, fbScreenshot, JSON.stringify([fbScreenshot]), nowIso, nowIso);
    await dbMod.default
      .prepare(
        `INSERT INTO cbt_feedback_reports (user_id, user_email, user_display_name, category, message, screenshot_key, attachment_keys_json, device_info, diagnostics_json, created_at, updated_at)
         VALUES (?, NULL, 'NoEmailUser', 'bug', 'no-email bug report', ?, NULL, '{"ua":"secret"}', NULL, ?, ?)`
      )
      .run(String(member.id), fbNoEmailShot, nowIso, nowIso);

    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${member.token}` },
      body: JSON.stringify(await deletionBody(baseUrl, member.token)),
    });
    assert.equal(delRes.status, 200);

    const unpaidSub = await dbMod.default
      .prepare("SELECT id FROM subscriptions WHERE order_id = 'ord_unpaid_w3'")
      .get();
    assert.equal(unpaidSub, undefined);

    const paidSub = (await dbMod.default
      .prepare("SELECT status, provider_customer_id FROM subscriptions WHERE order_id = 'ord_paid_w3'")
      .get()) as { status?: string; provider_customer_id?: string | null };
    assert.equal(paidSub.status, 'canceled');
    assert.equal(paidSub.provider_customer_id, null);

    for (const expected of [
      { eventId: 'evt_logged_w3', orderId: 'ord_paid_w3', amountKrw: 6900, status: 'logged' },
      { eventId: 'evt_refund_w3', orderId: 'ord_paid_w3', amountKrw: 6900, status: 'processed' },
      { eventId: 'evt_user_only_w3', orderId: 'ord_orphan_w3', amountKrw: 12000, status: 'refund_pending' },
      {
        eventId: 'auth_refund_pending:authpay_erased_w3',
        orderId: 'authpay_erased_w3',
        amountKrw: 19000,
        status: 'refund_pending',
      },
    ]) {
      const evt = (await dbMod.default
        .prepare(
          'SELECT user_id, order_id, amount_krw, status, payload_json, processed_at FROM payment_events WHERE event_id = ?'
        )
        .get(expected.eventId)) as {
        user_id?: number | null;
        order_id?: string | null;
        amount_krw?: number;
        status?: string;
        payload_json?: string | null;
        processed_at?: string | null;
      };
      assert.equal(evt.payload_json, null, expected.eventId);
      assert.equal(evt.user_id, null, expected.eventId);
      assert.equal(evt.order_id, expected.orderId, expected.eventId);
      assert.equal(Number(evt.amount_krw), expected.amountKrw, expected.eventId);
      assert.equal(evt.status, expected.status, expected.eventId);
      assert.equal(evt.processed_at, nowIso, expected.eventId);
    }

    const erasedAuthOrder = (await dbMod.default
      .prepare(
        "SELECT user_id, garment_id, amount_krw, status, paid_at, account_erased_at FROM authenticity_payment_orders WHERE order_id = 'authpay_erased_w3'"
      )
      .get()) as {
      user_id?: number;
      garment_id?: number;
      amount_krw?: number;
      status?: string;
      paid_at?: string | null;
      account_erased_at?: string | null;
    };
    assert.equal(Number(erasedAuthOrder.user_id), 0);
    assert.equal(Number(erasedAuthOrder.garment_id), 0);
    assert.equal(Number(erasedAuthOrder.amount_krw), 19000);
    assert.equal(erasedAuthOrder.status, 'refund_pending');
    assert.equal(erasedAuthOrder.paid_at, nowIso);
    assert.ok(erasedAuthOrder.account_erased_at);

    const otherEvt = (await dbMod.default
      .prepare("SELECT user_id, payload_json FROM payment_events WHERE event_id = 'evt_other_member_w3'")
      .get()) as { user_id?: number | null; payload_json?: string | null };
    assert.equal(Number(otherEvt.user_id), otherMember.id);
    assert.equal(otherEvt.payload_json, '{"keep":"yes"}');

    const [pe, vj, aul, aqr, fbs] = await Promise.all([
      dbMod.default.prepare('SELECT id FROM product_events WHERE user_id = ?').get(member.id),
      dbMod.default.prepare('SELECT id FROM vton_jobs WHERE user_id = ?').get(member.id),
      dbMod.default.prepare('SELECT id FROM ai_usage_logs WHERE user_id = ?').get(String(member.id)),
      dbMod.default.prepare('SELECT id FROM ai_quota_reservations WHERE user_id = ?').get(String(member.id)),
      dbMod.default.prepare("SELECT user_id, user_email, message, screenshot_key FROM cbt_feedback_reports WHERE message = '[deleted]'").all(),
    ]);
    assert.equal(pe, undefined);
    assert.equal(vj, undefined);
    assert.equal(aul, undefined);
    assert.equal(aqr, undefined);
    assert.equal((fbs as unknown[]).length, 2, 'Expected both feedback rows (including user_email=NULL) anonymized');
    for (const row of fbs as Array<{ user_id?: unknown; user_email?: unknown; screenshot_key?: unknown }>) {
      assert.equal(row.user_id, null);
      assert.equal(row.user_email, null);
      assert.equal(row.screenshot_key, null);
    }
    assert.equal(await dbMod.storage.readUploadBuffer(fbScreenshot), null);
    assert.equal(await dbMod.storage.readUploadBuffer(fbNoEmailShot), null);

    // Late webhooks for erased subscription & authenticity orders must not write user_id or raw payload fields.
    const lateRefundWh = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'evt_late_refund_erased_w3',
        type: 'Transaction.Refunded',
        orderId: 'ord_paid_w3',
        amountKrw: 6900,
        buyerEmail: 'secret@example.com',
      }),
    });
    assert.equal(lateRefundWh.status, 200);
    const lateRefundRow = (await dbMod.default
      .prepare(
        "SELECT user_id, order_id, amount_krw, status, payload_json, processed_at FROM payment_events WHERE event_id = 'evt_late_refund_erased_w3'"
      )
      .get()) as {
      user_id?: number | null;
      order_id?: string | null;
      amount_krw?: number;
      status?: string;
      payload_json?: string | null;
      processed_at?: string | null;
    };
    assert.equal(lateRefundRow.user_id, null);
    assert.deepEqual(JSON.parse(String(lateRefundRow.payload_json || '{}')), {
      eventId: 'evt_late_refund_erased_w3',
      type: 'Transaction.Refunded',
      orderId: 'ord_paid_w3',
      status: 'processed',
      amount: 6900,
      currency: 'KRW',
      time: lateRefundRow.processed_at,
    });
    assert.equal(lateRefundRow.order_id, 'ord_paid_w3');
    assert.equal(Number(lateRefundRow.amount_krw), 6900);
    assert.equal(lateRefundRow.status, 'processed');
    assert.ok(lateRefundRow.processed_at);

    const lateLoggedSubWh = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'evt_late_logged_erased_w3',
        type: 'Transaction.Logged',
        orderId: 'ord_paid_w3',
        amountKrw: 6900,
        buyerName: 'ErasureUser',
      }),
    });
    assert.equal(lateLoggedSubWh.status, 200);
    const lateLoggedSubRow = (await dbMod.default
      .prepare(
        "SELECT user_id, order_id, amount_krw, status, payload_json, processed_at FROM payment_events WHERE event_id = 'evt_late_logged_erased_w3'"
      )
      .get()) as {
      user_id?: number | null;
      order_id?: string | null;
      amount_krw?: number;
      status?: string;
      payload_json?: string | null;
      processed_at?: string | null;
    };
    assert.equal(lateLoggedSubRow.user_id, null);
    assert.deepEqual(JSON.parse(String(lateLoggedSubRow.payload_json || '{}')), {
      eventId: 'evt_late_logged_erased_w3',
      type: 'Transaction.Logged',
      orderId: 'ord_paid_w3',
      status: 'logged',
      amount: 6900,
      currency: 'KRW',
      time: lateLoggedSubRow.processed_at,
    });
    assert.equal(lateLoggedSubRow.order_id, 'ord_paid_w3');
    assert.equal(Number(lateLoggedSubRow.amount_krw), 6900);
    assert.equal(lateLoggedSubRow.status, 'logged');
    assert.ok(lateLoggedSubRow.processed_at);

    const lateLoggedAuthWh = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'evt_late_logged_auth_erased_w3',
        type: 'Transaction.Logged',
        orderId: 'authpay_erased_w3',
        amountKrw: 19000,
        buyerName: 'ErasureUser',
      }),
    });
    assert.equal(lateLoggedAuthWh.status, 200);
    const lateLoggedAuthRow = (await dbMod.default
      .prepare(
        "SELECT user_id, order_id, amount_krw, status, payload_json, processed_at FROM payment_events WHERE event_id = 'evt_late_logged_auth_erased_w3'"
      )
      .get()) as {
      user_id?: number | null;
      order_id?: string | null;
      amount_krw?: number;
      status?: string;
      payload_json?: string | null;
      processed_at?: string | null;
    };
    assert.equal(lateLoggedAuthRow.user_id, null);
    assert.deepEqual(JSON.parse(String(lateLoggedAuthRow.payload_json || '{}')), {
      eventId: 'evt_late_logged_auth_erased_w3',
      type: 'Transaction.Logged',
      orderId: 'authpay_erased_w3',
      status: 'logged',
      amount: 19000,
      currency: 'KRW',
      time: lateLoggedAuthRow.processed_at,
    });
    assert.equal(lateLoggedAuthRow.order_id, 'authpay_erased_w3');
    assert.equal(Number(lateLoggedAuthRow.amount_krw), 19000);
    assert.equal(lateLoggedAuthRow.status, 'logged');
    assert.ok(lateLoggedAuthRow.processed_at);

    // New billing checkout order ids are opaque random and never contain the member id.
    const coOpaque = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherMember.token}` },
      body: JSON.stringify({ planKey: 'pro_monthly', provider: 'toss_portone' }),
    });
    assert.equal(coOpaque.status, 201);
    const opaqueOrderId = ((await coOpaque.json()) as { checkout: { orderId: string } }).checkout.orderId;
    assert.match(opaqueOrderId, /^invtry_[0-9a-f]{32}$/);
    assert.equal(opaqueOrderId.includes(`_${otherMember.id}_`), false);
  });

  it('handles concurrent first-time Google sign-ins cleanly with a single user, identity, and 1 invite redemption', async () => {
    process.env.CBT_INVITE_GATE_ENABLED = 'true';
    try {
      const createInv = await fetch(`${baseUrl}/api/admin/cbt/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ code: 'GOOGLE-RACE-1', maxUses: 1 }),
      });
      assert.equal(createInv.status, 201);

      mockGoogleSub = 'w3_google_race_sub_unique';
      mockGoogleEmail = 'w3_google_race_unique@gmail.com';

      const [r1, r2] = await Promise.all([
        fetch(`${baseUrl}/api/auth/google`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: 'hdr.pay.sig', inviteCode: 'GOOGLE-RACE-1' }),
        }),
        fetch(`${baseUrl}/api/auth/google`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: 'hdr.pay.sig', inviteCode: 'GOOGLE-RACE-1' }),
        }),
      ]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);

      const users = await dbMod.default
        .prepare("SELECT id FROM users WHERE lower(email) = 'w3_google_race_unique@gmail.com'")
        .all();
      assert.equal(users.length, 1);

      const inv = (await dbMod.default
        .prepare("SELECT used_count FROM cbt_invite_codes WHERE code = 'GOOGLE-RACE-1'")
        .get()) as { used_count?: number };
      assert.equal(Number(inv?.used_count || 0), 1);
    } finally {
      delete process.env.CBT_INVITE_GATE_ENABLED;
    }
  });
});
