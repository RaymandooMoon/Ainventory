import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { getSeoulTodayIso } from '../../src/shared/garmentLifePolicy.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave-b-api-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'wave-b-api.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, dbMod, { createApiRouter }] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/api.js'),
]);

async function registerUser(baseUrl: string, email: string, password: string, displayName: string) {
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
    body: JSON.stringify({ email, code, password, displayName, gender: 'female' }),
  });
  assert.equal(regRes.status, 201);
  return (await regRes.json()) as {
    token: string;
    user: { id: number; defaultCloset: string };
  };
}

describe('Wave B API: Calendar Wear-Stats Transactional Integrity & Subscription Lifecycle Consistency', () => {
  let db: any;
  let server: http.Server;
  let baseUrl = '';

  before(async () => {
    await dbMod.initDb();
    db = dbMod.default;
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', createApiRouter());
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('maintains exact garment & outfit wear_count and last_worn_date across create, edit, outfit swap, date change, status toggle, manual wear, and concurrent delete', async () => {
    const user = await registerUser(baseUrl, 'waveb.wear@example.com', 'WaveBPass123!', 'WearTester');
    const authHeaders = {
      Authorization: `Bearer ${user.token}`,
      'Content-Type': 'application/json',
    };

    const insGarment = db.prepare(
      `INSERT INTO garments (closet_owner, owner_user_id, name, category, subcategory, color_name, color_hex, price, wear_count, image_url)
       VALUES (?, ?, ?, 'top', 'knit', 'Black', '#111111', 50000, 0, '/seed/top.webp')`
    );
    const g1 = Number((await insGarment.run(user.user.defaultCloset, user.user.id, 'G1')).lastInsertRowid);
    const g2 = Number((await insGarment.run(user.user.defaultCloset, user.user.id, 'G2')).lastInsertRowid);
    const g3 = Number((await insGarment.run(user.user.defaultCloset, user.user.id, 'G3')).lastInsertRowid);

    const oARes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ closet_owner: user.user.defaultCloset, title: 'Outfit A', item_ids: [g1, g2] }),
    });
    assert.equal(oARes.status, 201);
    const outfitA = Number(((await oARes.json()) as { id: number }).id);

    const oBRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ closet_owner: user.user.defaultCloset, title: 'Outfit B', item_ids: [g1, g3] }),
    });
    assert.equal(oBRes.status, 201);
    const outfitB = Number(((await oBRes.json()) as { id: number }).id);

    // 1. Create two worn logs (2026-12-10 and 2026-12-14) for Outfit A + [g1, g2] (including duplicate g1 in input)
    const log1Res = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: user.user.defaultCloset,
        worn_date: '2026-12-10',
        outfit_id: outfitA,
        item_ids: [g1, g1, g2],
        status: 'worn',
      }),
    });
    assert.equal(log1Res.status, 201);
    const log1Id = Number(((await log1Res.json()) as { id: number }).id);

    const log2Res = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: user.user.defaultCloset,
        worn_date: '2026-12-14',
        outfit_id: outfitA,
        item_ids: [g1, g2],
        status: 'worn',
      }),
    });
    assert.equal(log2Res.status, 201);
    const log2Id = Number(((await log2Res.json()) as { id: number }).id);

    const readStats = async () => {
      const [rg1, rg2, rg3, roA, roB] = await Promise.all([
        db.prepare('SELECT wear_count, last_worn_date FROM garments WHERE id = ?').get(g1),
        db.prepare('SELECT wear_count, last_worn_date FROM garments WHERE id = ?').get(g2),
        db.prepare('SELECT wear_count, last_worn_date FROM garments WHERE id = ?').get(g3),
        db.prepare('SELECT wear_count, last_worn_date FROM outfits WHERE id = ?').get(outfitA),
        db.prepare('SELECT wear_count, last_worn_date FROM outfits WHERE id = ?').get(outfitB),
      ]);
      return { g1: rg1, g2: rg2, g3: rg3, oA: roA, oB: roB };
    };

    let stats = await readStats();
    assert.equal(Number(stats.g1.wear_count), 2);
    assert.equal(stats.g1.last_worn_date, '2026-12-14');
    assert.equal(Number(stats.oA.wear_count), 2);
    assert.equal(stats.oA.last_worn_date, '2026-12-14');

    // 2. Concurrent DELETE of log2 (2026-12-14): strictly ONE 200 and ONE 404; rolls back wear_count to 1 and last_worn_date to 2026-12-10
    const [del1, del2] = await Promise.all([
      fetch(`${baseUrl}/api/calendar/${log2Id}`, { method: 'DELETE', headers: authHeaders }),
      fetch(`${baseUrl}/api/calendar/${log2Id}`, { method: 'DELETE', headers: authHeaders }),
    ]);
    assert.deepEqual([del1.status, del2.status].sort((a, b) => a - b), [200, 404]);

    stats = await readStats();
    assert.equal(Number(stats.g1.wear_count), 1);
    assert.equal(stats.g1.last_worn_date, '2026-12-10');
    assert.equal(Number(stats.g2.wear_count), 1);
    assert.equal(stats.g2.last_worn_date, '2026-12-10');
    assert.equal(Number(stats.oA.wear_count), 1);
    assert.equal(stats.oA.last_worn_date, '2026-12-10');

    // 3. PATCH log1: swap Outfit A -> Outfit B, items [g1, g2] -> [g1, g3], move date 2026-12-10 -> 2026-12-12
    const patchRes = await fetch(`${baseUrl}/api/calendar/${log1Id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        worn_date: '2026-12-12',
        outfit_id: outfitB,
        item_ids: [g1, g3],
        status: 'worn',
      }),
    });
    assert.equal(patchRes.status, 200);

    stats = await readStats();
    assert.equal(Number(stats.oA.wear_count), 0);
    assert.equal(stats.oA.last_worn_date, null);
    assert.equal(Number(stats.oB.wear_count), 1);
    assert.equal(stats.oB.last_worn_date, '2026-12-12');
    assert.equal(Number(stats.g2.wear_count), 0);
    assert.equal(stats.g2.last_worn_date, null);
    assert.equal(Number(stats.g3.wear_count), 1);
    assert.equal(stats.g3.last_worn_date, '2026-12-12');
    assert.equal(Number(stats.g1.wear_count), 1);
    assert.equal(stats.g1.last_worn_date, '2026-12-12');

    // 4. Direct manual wear on g1 (today) -> flipping calendar log1 worn->planned preserves manual wear & today's date!
    const manualRes = await fetch(`${baseUrl}/api/garments/${g1}/wear`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(manualRes.status, 200);
    // The server counts days in Korea, which is ahead of the UTC date from midnight to 09:00.
    const todayStr = getSeoulTodayIso();

    const toPlanned = await fetch(`${baseUrl}/api/calendar/${log1Id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'planned' }),
    });
    assert.equal(toPlanned.status, 200);

    stats = await readStats();
    assert.equal(Number(stats.g1.wear_count), 1);
    assert.equal(stats.g1.last_worn_date, todayStr);
    assert.equal(Number(stats.g3.wear_count), 0);
    assert.equal(stats.g3.last_worn_date, null);
    assert.equal(Number(stats.oB.wear_count), 0);
    assert.equal(stats.oB.last_worn_date, null);

    // 5. Flip back planned->worn restores stats cleanly
    const backWorn = await fetch(`${baseUrl}/api/calendar/${log1Id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'worn' }),
    });
    assert.equal(backWorn.status, 200);
    stats = await readStats();
    assert.equal(Number(stats.g1.wear_count), 2);
    assert.equal(Number(stats.g3.wear_count), 1);
    assert.equal(stats.g3.last_worn_date, '2026-12-12');
    assert.equal(Number(stats.oB.wear_count), 1);
    assert.equal(stats.oB.last_worn_date, '2026-12-12');
  });

  it('keeps /billing/status, /auth/me, /auth/quota, and /account/export strictly consistent across pending checkout, cancel grace, and expiry', async () => {
    const buyer = await registerUser(baseUrl, 'waveb.billing@example.com', 'WaveBPass123!', 'BillingUser');
    const authHeaders = {
      Authorization: `Bearer ${buyer.token}`,
      'Content-Type': 'application/json',
    };

    // 1. Checkout & confirm pro_monthly
    const co1 = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ planKey: 'pro_monthly', provider: 'toss_portone' }),
    });
    assert.equal(co1.status, 201);
    const order1 = ((await co1.json()) as { checkout: { orderId: string } }).checkout.orderId;

    const cf1 = await fetch(`${baseUrl}/api/billing/confirm`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ orderId: order1, paymentKey: `pay_${order1}` }),
    });
    assert.equal(cf1.status, 200);

    // 2. Start a newer pro_yearly checkout and abandon it (status: pending) -> activePlanKey MUST remain pro_monthly!
    const coPending = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ planKey: 'pro_yearly', provider: 'toss_portone' }),
    });
    assert.equal(coPending.status, 201);

    const statusWithPending = (await (
      await fetch(`${baseUrl}/api/billing/status`, { headers: authHeaders })
    ).json()) as any;
    const meWithPending = (await (
      await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders })
    ).json()) as any;
    assert.equal(statusWithPending.subscription.activePlanKey, 'pro_monthly');
    assert.equal(statusWithPending.subscription.pendingOrder?.planKey, 'pro_yearly');
    assert.equal(meWithPending.user.activePlanKey, 'pro_monthly');
    assert.equal(meWithPending.user.isPremium, true);

    // 3. Cancel subscription -> Pro stays active through current_period_end with cancelAtPeriodEnd: true across ALL endpoints
    const cancelRes = await fetch(`${baseUrl}/api/billing/cancel`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(cancelRes.status, 200);
    const cancelBody = (await cancelRes.json()) as any;
    assert.equal(cancelBody.subscription.status, 'canceled');
    assert.equal(cancelBody.subscription.cancelAtPeriodEnd, true);
    assert.equal(cancelBody.subscription.isPremium, true);
    assert.equal(cancelBody.user.isPremium, true);
    assert.equal(cancelBody.user.cancelAtPeriodEnd, true);

    const quotaDuringGrace = (await (
      await fetch(`${baseUrl}/api/auth/quota`, { headers: authHeaders })
    ).json()) as any;
    assert.equal(quotaDuringGrace.tier, 'pro');
    assert.equal(quotaDuringGrace.vton.limit, 60);

    // 4. Advance past current_period_end -> ALL 4 endpoints immediately and consistently demote to free!
    const pastIso = new Date(Date.now() - 5000).toISOString();
    await db
      .prepare('UPDATE subscriptions SET current_period_end = ? WHERE user_id = ? AND order_id = ?')
      .run(pastIso, buyer.user.id, order1);
    await db
      .prepare('UPDATE users SET subscription_expires_at = ? WHERE id = ?')
      .run(pastIso, buyer.user.id);

    const [stAfter, meAfter, quotaAfter, exportAfter] = await Promise.all([
      fetch(`${baseUrl}/api/billing/status`, { headers: authHeaders }).then((r) => r.json()) as Promise<any>,
      fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders }).then((r) => r.json()) as Promise<any>,
      fetch(`${baseUrl}/api/auth/quota`, { headers: authHeaders }).then((r) => r.json()) as Promise<any>,
      fetch(`${baseUrl}/api/account/export`, { headers: authHeaders }).then((r) => r.json()) as Promise<any>,
    ]);

    assert.equal(stAfter.subscription.isPremium, false);
    assert.equal(stAfter.subscription.tier, 'free');
    assert.equal(stAfter.subscription.activePlanKey, 'free');
    assert.equal(stAfter.subscription.isExpired, true);
    assert.equal(meAfter.user.isPremium, false);
    assert.equal(meAfter.user.subscriptionTier, 'free');
    assert.equal(quotaAfter.tier, 'free');
    assert.equal(quotaAfter.vton.limit, 3);
    assert.equal(quotaAfter.vton.period, 'daily');
    assert.equal(exportAfter.backup.user.subscriptionTier, 'free');
  });
});
