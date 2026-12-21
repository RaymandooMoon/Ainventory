import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave3-billing-test-'));
const isolatedDbPath = path.join(tmpDir, 'wave3-billing.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_DAILY_VTON_LIMIT;
delete process.env.CBT_DAILY_VISION_LIMIT;

const [{ default: express }, { createApiRouter }, { createVtonRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/vtonRouter.js'),
  import('../../server/db.js'),
]);

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('Wave 3 Async VTON Queue, Auto Quota Refund, Tiered Quotas & Toss/PortOne Billing', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let shouldFailNextSynth = false;

  async function registerUser(email: string, displayName: string): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.code || '');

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
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    // Realistic try-on sends photos/body data to Gemini: test members have agreed.
    const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regBody.token}` },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(consentRes.status, 200);
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      defaultCloset: regBody.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use(
      '/api/vton',
      createVtonRouter({
        db: dbMod.default,
        synthesizeVtonLookImpl: async () => {
          await new Promise((r) => setTimeout(r, 40));
          if (shouldFailNextSynth) {
            throw new Error('Upstream Gemini timeout simulated');
          }
          return {
            ok: true,
            provider: 'mock-wave3-vton',
            imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
          };
        },
      })
    );
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enqueues async VTON jobs (202), streams completion via SSE, and auto-refunds AI quota on failure', async () => {
    const user = await registerUser('wave3-vton@example.com', 'VtonTester');

    // Free user starts with 3 daily VTON & 15 daily vision
    const q0Res = await fetch(`${baseUrl}/api/auth/quota`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(q0Res.status, 200);
    const q0 = (await q0Res.json()) as {
      tier: string;
      vton: { used: number; limit: number; remaining: number; period: string };
      vision: { used: number; limit: number; remaining: number };
    };
    assert.equal(q0.tier, 'free');
    assert.equal(q0.vton.limit, 3);
    assert.equal(q0.vton.remaining, 3);
    assert.equal(q0.vton.period, 'daily');
    assert.equal(q0.vision.limit, 15);

    // 1. Failing VTON job -> consumes 1 unit then automatically refunds it
    shouldFailNextSynth = true;
    const failPost = await fetch(`${baseUrl}/api/vton/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
      body: JSON.stringify({ viewAngleDeg: 0 }),
    });
    assert.equal(failPost.status, 202);
    const failInit = (await failPost.json()) as { ok: boolean; job: { id: string } };
    assert.equal(failInit.ok, true);

    let failedJob: { status: string; quotaRefunded: boolean; errorMessage: string | null } | null = null;
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 35));
      const poll = await fetch(`${baseUrl}/api/vton/jobs/${failInit.job.id}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      const body = (await poll.json()) as {
        job: { status: string; quotaRefunded: boolean; errorMessage: string | null };
      };
      if (body.job.status === 'failed' || body.job.status === 'completed') {
        failedJob = body.job;
        break;
      }
    }
    assert.ok(failedJob);
    assert.equal(failedJob.status, 'failed');
    assert.equal(failedJob.quotaRefunded, true);

    // Quota must be back to 0 used / 3 remaining!
    const qAfterFail = (await (
      await fetch(`${baseUrl}/api/auth/quota`, {
        headers: { Authorization: `Bearer ${user.token}` },
      })
    ).json()) as { vton: { used: number; remaining: number; refunded: number } };
    assert.equal(qAfterFail.vton.used, 0);
    assert.equal(qAfterFail.vton.remaining, 3);
    assert.equal(qAfterFail.vton.refunded, 1);

    // 2. Successful VTON job + SSE stream completes cleanly
    shouldFailNextSynth = false;
    const okPost = await fetch(`${baseUrl}/api/vton/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
      body: JSON.stringify({ viewAngleDeg: 0 }),
    });
    assert.equal(okPost.status, 202);
    const okInit = (await okPost.json()) as { job: { id: string } };

    const sseRes = await fetch(`${baseUrl}/api/vton/jobs/${okInit.job.id}/stream`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(sseRes.status, 200);
    assert.ok(String(sseRes.headers.get('content-type') || '').includes('text/event-stream'));
    const sseText = await sseRes.text();
    assert.ok(sseText.includes('"status":"completed"'));
    assert.ok(sseText.includes('mock-wave3-vton'));
  });

  it('completes Toss/PortOne Pro checkout idempotently, upgrades monthly AI quotas (60/300), handles duplicate webhooks, and cancels cleanly', async () => {
    const buyer = await registerUser('wave3-buyer@example.com', 'ProBuyer');

    // Public plans catalog
    const plansRes = await fetch(`${baseUrl}/api/billing/plans`);
    assert.equal(plansRes.status, 200);
    const plansBody = (await plansRes.json()) as { plans: Array<{ key: string; amountKrw: number }> };
    assert.ok(plansBody.plans.some((p) => p.key === 'pro_monthly' && p.amountKrw === 6900));
    assert.ok(plansBody.plans.some((p) => p.key === 'pro_yearly' && p.amountKrw === 59000));

    // Start checkout order
    const checkoutRes = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${buyer.token}` },
      body: JSON.stringify({ planKey: 'pro_monthly', provider: 'toss_portone' }),
    });
    assert.equal(checkoutRes.status, 201);
    const { checkout } = (await checkoutRes.json()) as {
      checkout: { orderId: string; amountKrw: number };
    };
    assert.ok(checkout.orderId.startsWith('invtry_'));
    assert.equal(checkout.amountKrw, 6900);

    // Confirm checkout
    const confirm1 = await fetch(`${baseUrl}/api/billing/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${buyer.token}` },
      body: JSON.stringify({ orderId: checkout.orderId, paymentKey: `toss_${checkout.orderId}` }),
    });
    assert.equal(confirm1.status, 200);
    const c1Body = (await confirm1.json()) as {
      ok: boolean;
      idempotent: boolean;
      user: { isPremium: boolean; subscriptionTier: string };
    };
    assert.equal(c1Body.ok, true);
    assert.equal(c1Body.idempotent, false);
    assert.equal(c1Body.user.isPremium, true);

    // Duplicate confirm must be idempotent
    const confirm2 = await fetch(`${baseUrl}/api/billing/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${buyer.token}` },
      body: JSON.stringify({ orderId: checkout.orderId, paymentKey: `toss_${checkout.orderId}` }),
    });
    assert.equal(confirm2.status, 200);
    const c2Body = (await confirm2.json()) as { ok: boolean; idempotent: boolean };
    assert.equal(c2Body.idempotent, true);

    // Webhook replay with same eventId must also be idempotent
    const whPayload = { eventId: `evt_${checkout.orderId}`, type: 'Transaction.Paid', orderId: checkout.orderId };
    const wh1 = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(whPayload),
    });
    assert.equal(wh1.status, 200);
    const wh2 = await fetch(`${baseUrl}/api/billing/webhook/portone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(whPayload),
    });
    assert.equal(wh2.status, 200);
    const wh2Body = (await wh2.json()) as { idempotent: boolean };
    assert.equal(wh2Body.idempotent, true);

    // Pro user now gets monthly quota (60 VTON / 300 Vision)
    const proQuota = (await (
      await fetch(`${baseUrl}/api/auth/quota`, {
        headers: { Authorization: `Bearer ${buyer.token}` },
      })
    ).json()) as {
      tier: string;
      vton: { limit: number; period: string };
      vision: { limit: number; period: string };
    };
    assert.equal(proQuota.tier, 'pro');
    assert.equal(proQuota.vton.limit, 60);
    assert.equal(proQuota.vton.period, 'monthly');
    assert.equal(proQuota.vision.limit, 300);

    // Cancel subscription schedules cancelAtPeriodEnd while preserving paid Pro until current_period_end
    const cancelRes = await fetch(`${baseUrl}/api/billing/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${buyer.token}` },
      body: JSON.stringify({}),
    });
    assert.equal(cancelRes.status, 200);
    const cancelBody = (await cancelRes.json()) as {
      ok: boolean;
      subscription: { status: string; cancelAtPeriodEnd: boolean; isPremium: boolean; expiresAt: string | null };
      user: { isPremium: boolean; cancelAtPeriodEnd?: boolean };
    };
    assert.equal(cancelBody.ok, true);
    assert.equal(cancelBody.subscription.status, 'canceled');
    assert.equal(cancelBody.subscription.cancelAtPeriodEnd, true);
    assert.equal(cancelBody.subscription.isPremium, true);
    assert.equal(cancelBody.user.isPremium, true);
    assert.equal(cancelBody.user.cancelAtPeriodEnd, true);
  });
});
