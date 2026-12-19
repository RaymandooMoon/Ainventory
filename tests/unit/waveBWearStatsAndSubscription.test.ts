import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { dedupePositiveIntIds, reconcileLastWornDate } from '../../server/calendarStatsService.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave-b-unit-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'wave-b-unit.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';

const [dbMod, billingMod] = await Promise.all([
  import('../../server/db.js'),
  import('../../server/billingService.js'),
]);

describe('Wave B Unit: Wear-Date Reconciliation, CalendarView Guard & Subscription Expiry Boundaries', () => {
  let db: any;

  before(async () => {
    await dbMod.initDb();
    db = dbMod.default;
    await billingMod.ensureBillingTables(db);
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reconciles last_worn_date accurately across zero wears, rollback, forward move, and preserved manual wear', () => {
    assert.deepEqual(dedupePositiveIntIds([1, 2, 1, -3, 0, '2', 3]), [1, 2, 3]);

    // Case A: zero wears always clears last_worn_date
    assert.equal(
      reconcileLastWornDate({
        currentLastWorn: '2026-12-14',
        newWearCount: 0,
        maxLogDate: null,
        prevContributedDate: '2026-12-14',
      }),
      null
    );

    // Case B: newer worn log advances last_worn_date
    assert.equal(
      reconcileLastWornDate({
        currentLastWorn: '2026-12-10',
        newWearCount: 2,
        maxLogDate: '2026-12-14',
        prevContributedDate: '2026-12-10',
      }),
      '2026-12-14'
    );

    // Case C: removing/changing log that owned last_worn_date rolls back to next latest worn log
    assert.equal(
      reconcileLastWornDate({
        currentLastWorn: '2026-12-14',
        newWearCount: 1,
        maxLogDate: '2026-12-10',
        remainingLogCount: 1,
        prevContributedDate: '2026-12-14',
      }),
      '2026-12-10'
    );

    // Case D: deleting an older log preserves a newer manual direct-wear date
    assert.equal(
      reconcileLastWornDate({
        currentLastWorn: '2026-12-15',
        newWearCount: 1,
        maxLogDate: null,
        prevContributedDate: '2026-12-10',
      }),
      '2026-12-15'
    );
  });

  it('removes silent garments.slice(0, 2) auto-fallback from CalendarView.tsx', () => {
    const calendarSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/CalendarView.tsx'),
      'utf8'
    );
    assert.ok(
      !calendarSource.includes('garments.slice(0, 2)'),
      'CalendarView.tsx must not silently fall back to first 2 wardrobe items on empty selection'
    );
    assert.match(calendarSource, /착용한 옷이나 코디를 1개 이상 선택해 주세요/);
  });

  it('enforces exact millisecond expiry boundary, pending-order isolation, cancel grace period, admin immunity, and cbt_free separation', async () => {
    const insertUser = db.prepare(
      `INSERT INTO users (username, email, password_hash, display_name, role, default_closet, subscription_tier, subscription_source, subscription_expires_at)
       VALUES (?, ?, 'hash', ?, ?, ?, ?, ?, ?)`
    );
    const expiryIso = '2026-12-31T00:00:00.000Z';
    const expiryMs = Date.parse(expiryIso);

    // 1. Paid monthly user + newer unconfirmed yearly pending order
    const uPaidRes = await insertUser.run(
      'paid_u',
      'paid@example.com',
      'Paid',
      'member',
      'user:paid',
      'premium',
      'toss_portone',
      expiryIso
    );
    const paidUid = Number(uPaidRes.lastInsertRowid);
    await db
      .prepare(
        `INSERT INTO subscriptions (user_id, plan_key, billing_cycle, provider, order_id, status, amount_krw, current_period_start, current_period_end)
         VALUES (?, 'pro_monthly', 'monthly', 'toss_portone', 'ord_paid_1', 'active', 6900, '2026-12-01T00:00:00.000Z', ?)`
      )
      .run(paidUid, expiryIso);
    await db
      .prepare(
        `INSERT INTO subscriptions (user_id, plan_key, billing_cycle, provider, order_id, status, amount_krw)
         VALUES (?, 'pro_yearly', 'yearly', 'toss_portone', 'ord_pending_2', 'pending', 59000)`
      )
      .run(paidUid);

    // 1ms BEFORE expiry: Pro active, activePlanKey stays pro_monthly (NOT pro_yearly pending!)
    const beforeExp = await billingMod.resolveEffectiveSubscription(db, paidUid, {
      nowMs: expiryMs - 1,
      syncExpired: false,
    });
    assert.equal(beforeExp.isPremium, true);
    assert.equal(beforeExp.tier, 'premium');
    assert.equal(beforeExp.activePlanKey, 'pro_monthly');
    assert.equal(beforeExp.pendingOrder?.planKey, 'pro_yearly');
    assert.equal(beforeExp.cancelAtPeriodEnd, false);

    // Cancel during active period: keeps Pro through expiryMs with cancelAtPeriodEnd: true
    const afterCancel = await billingMod.cancelUserSubscription(db, paidUid, {
      nowMs: expiryMs - 10_000,
    });
    assert.equal(afterCancel.isPremium, true);
    assert.equal(afterCancel.status, 'canceled');
    assert.equal(afterCancel.cancelAtPeriodEnd, true);
    assert.equal(afterCancel.activePlanKey, 'pro_monthly');

    // EXACT expiry millisecond (nowMs === expiryMs): strictly downgraded to free!
    const atExp = await billingMod.resolveEffectiveSubscription(db, paidUid, {
      nowMs: expiryMs,
      syncExpired: true,
    });
    assert.equal(atExp.isPremium, false);
    assert.equal(atExp.tier, 'free');
    assert.equal(atExp.activePlanKey, 'free');
    assert.equal(atExp.isExpired, true);
    assert.equal(atExp.cancelAtPeriodEnd, false);
    const dbUserAfterExp = await db.prepare('SELECT subscription_tier FROM users WHERE id = ?').get(paidUid);
    assert.equal(dbUserAfterExp.subscription_tier, 'free');

    // 2. Admin user remains Pro even with an expired subscription row
    const uAdminRes = await insertUser.run(
      'admin_u',
      'admin@example.com',
      'Admin',
      'admin',
      'user:admin',
      'premium',
      'toss_portone',
      '2025-01-01T00:00:00.000Z'
    );
    const adminUid = Number(uAdminRes.lastInsertRowid);
    const adminSub = await billingMod.resolveEffectiveSubscription(db, adminUid, { nowMs: expiryMs });
    assert.equal(adminSub.isPremium, true);
    assert.equal(adminSub.entitlementSource, 'admin');

    // 3. CBT free user stays Pro cleanly and immediately reverts to free if canceled
    const uCbtRes = await insertUser.run(
      'cbt_u',
      'cbt@example.com',
      'CBT',
      'member',
      'user:cbt',
      'premium',
      'cbt_free',
      null
    );
    const cbtUid = Number(uCbtRes.lastInsertRowid);
    const cbtSub = await billingMod.resolveEffectiveSubscription(db, cbtUid, { nowMs: expiryMs });
    assert.equal(cbtSub.isPremium, true);
    assert.equal(cbtSub.entitlementSource, 'cbt_free');
    assert.equal(cbtSub.activePlanKey, 'cbt_free');
    const cbtCanceled = await billingMod.cancelUserSubscription(db, cbtUid, { nowMs: expiryMs });
    assert.equal(cbtCanceled.isPremium, false);
    assert.equal(cbtCanceled.tier, 'free');

    // 4. Trial user with subscription_expires_at expires cleanly at exact boundary
    const uTrialRes = await insertUser.run(
      'trial_u',
      'trial@example.com',
      'Trial',
      'member',
      'user:trial',
      'premium',
      'trial',
      expiryIso
    );
    const trialUid = Number(uTrialRes.lastInsertRowid);
    const trialBefore = await billingMod.resolveEffectiveSubscription(db, trialUid, {
      nowMs: expiryMs - 1,
      syncExpired: false,
    });
    assert.equal(trialBefore.isPremium, true);
    const trialAt = await billingMod.resolveEffectiveSubscription(db, trialUid, {
      nowMs: expiryMs,
      syncExpired: true,
    });
    assert.equal(trialAt.isPremium, false);

    // M3: Same-day manual direct wear + calendar log -> deleting calendar log preserves same-day date
    assert.equal(
      reconcileLastWornDate({
        currentLastWorn: '2026-12-14',
        newWearCount: 1,
        maxLogDate: null,
        remainingLogCount: 0,
        prevContributedDate: '2026-12-14',
      }),
      '2026-12-14'
    );

    // M5: RBAC role override ('admin') is preserved even when caller passes partial user object without subscription_expires_at
    const uMemberRes = await insertUser.run(
      'rbac_admin_u',
      'rbac.admin@example.com',
      'RbacAdmin',
      'member',
      'user:rbac_admin',
      'free',
      null,
      '2025-01-01T00:00:00.000Z'
    );
    const rbacAdminId = Number(uMemberRes.lastInsertRowid);
    const rbacAdminSub = await billingMod.resolveEffectiveSubscription(
      db,
      { id: rbacAdminId, role: 'admin' },
      { nowMs: expiryMs }
    );
    assert.equal(rbacAdminSub.isPremium, true);
    assert.equal(rbacAdminSub.entitlementSource, 'admin');

    // H2 + M6 + H1: Active yearly -> cancel -> 25 abandoned pending orders -> confirm monthly (preserves remaining time, active wins over canceled) -> refund webhook revokes immediately
    const uSwitchRes = await insertUser.run(
      'switch_u',
      'switch@example.com',
      'Switch',
      'member',
      'user:switch',
      'free',
      null,
      null
    );
    const switchUid = Number(uSwitchRes.lastInsertRowid);
    const coYearly = await billingMod.createCheckoutOrder(db, { userId: switchUid, planKey: 'pro_yearly' });
    assert.equal(coYearly.ok, true);
    const cfYearly = await billingMod.confirmCheckoutPayment(db, {
      userId: switchUid,
      orderId: coYearly.checkout!.orderId,
      paymentKey: `pay_yr_${switchUid}`,
    });
    assert.equal(cfYearly.ok, true);
    const yearlyEndMs = Date.parse(String(cfYearly.subscription!.expiresAt));

    // Cancel yearly (grace active)
    const canceledYearly = await billingMod.cancelUserSubscription(db, switchUid);
    assert.equal(canceledYearly.cancelAtPeriodEnd, true);

    // Create 25 abandoned pending orders (M6): active/canceled paid row must still resolve!
    for (let i = 0; i < 25; i += 1) {
      await billingMod.createCheckoutOrder(db, { userId: switchUid, planKey: 'pro_monthly' });
    }
    const stillVisibleAfter25Pending = await billingMod.resolveEffectiveSubscription(db, switchUid);
    assert.equal(stillVisibleAfter25Pending.isPremium, true);
    assert.equal(stillVisibleAfter25Pending.activePlanKey, 'pro_yearly');

    // Re-subscribe monthly: stacks duration on top of unexpired yearly end AND active wins over canceled (H2)
    const coMonthly = await billingMod.createCheckoutOrder(db, { userId: switchUid, planKey: 'pro_monthly' });
    const cfMonthly = await billingMod.confirmCheckoutPayment(db, {
      userId: switchUid,
      orderId: coMonthly.checkout!.orderId,
      paymentKey: `pay_mo_${switchUid}`,
    });
    assert.equal(cfMonthly.ok, true);
    assert.equal(cfMonthly.subscription!.status, 'active');
    assert.equal(cfMonthly.subscription!.cancelAtPeriodEnd, false);
    assert.equal(cfMonthly.subscription!.activePlanKey, 'pro_monthly');
    assert.ok(Date.parse(String(cfMonthly.subscription!.expiresAt)) > yearlyEndMs);

    // H1: Refund webhook on a standalone paid order revokes Pro immediately (no grace period on refund)
    const uRefundRes = await insertUser.run(
      'refund_u',
      'refund@example.com',
      'Refund',
      'member',
      'user:refund',
      'free',
      null,
      null
    );
    const refundUid = Number(uRefundRes.lastInsertRowid);
    const coRef = await billingMod.createCheckoutOrder(db, { userId: refundUid, planKey: 'pro_monthly' });
    await billingMod.confirmCheckoutPayment(db, {
      userId: refundUid,
      orderId: coRef.checkout!.orderId,
      paymentKey: `pay_ref_${refundUid}`,
    });
    const refWh = await billingMod.processPortoneWebhookEvent(db, {
      eventId: `wh_refund_${refundUid}`,
      type: 'Transaction.Cancelled',
      orderId: coRef.checkout!.orderId,
    });
    assert.equal(refWh.ok, true);
    const afterRef = await billingMod.resolveEffectiveSubscription(db, refundUid);
    assert.equal(afterRef.isPremium, false);
    assert.equal(afterRef.tier, 'free');
    assert.equal(afterRef.status, 'refunded');
  });
});
