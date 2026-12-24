/**
 * server/billingAndAccountRouter.js
 * ---------------------------------------------------------------------------
 * Modular route registration for authenticated user AI quota snapshots,
 * Toss/PortOne subscription lifecycle, Web Push notification preferences,
 * and privacy-stripped portable wardrobe backup export (GET /api/account/export).
 * Extracted from server/api.js in Wave 7 with zero API behavior change.
 */

import {
  BILLING_PLANS,
  cancelUserSubscription,
  confirmCheckoutPayment,
  createCheckoutOrder,
  getBillingProviderConfig,
  getUserSubscriptionStatus,
  resolveEffectiveSubscription,
} from './billingService.js';
import {
  deletePushSubscription,
  getNotificationPrefs,
  getVapidConfig,
  upsertNotificationPrefs,
  upsertPushSubscription,
} from './pushNotificationService.js';
import { getUserAiQuotaSnapshot } from './aiQuotaService.js';
import { isChildProfilesEnabled, listChildProfiles } from './childProfileService.js';
import { listGarmentLifeEventsForClosets } from './garmentLifeEventService.js';
import { getPickupDataForAccountExport, isPickupRequestsEnabled } from './pickupService.js';
import {
  isOnboardingDemoAccount,
  resolveQuotaTierForUser,
  resolveQuotaUserIdForUser,
} from './onboardingDemoAccount.js';

/**
 * Registers user billing, quota, notification prefs, and account backup routes
 * onto an existing authenticated Express router.
 *
 * @param {import('express').Router} router
 * @param {{
 *   db: any,
 *   requireStrictUserAuth: import('express').RequestHandler,
 *   formatUserPayload: (userRow: any) => Promise<any>,
 *   buildWishlistClosetKey: (userId: number) => string | null,
 *   buildClosetInClause: (closets: string[], col: string) => { clause: string, params: string[] },
 *   safeParseJsonArray: (raw: unknown, fallback?: any[]) => any[],
 * }} deps
 */
export function registerBillingAndAccountRoutes(
  router,
  {
    db,
    requireStrictUserAuth,
    formatUserPayload,
    buildWishlistClosetKey,
    buildClosetInClause,
    safeParseJsonArray,
  }
) {
  // Wave 3: Live AI Quota Usage & Refund Snapshot (Stitch UI-5 A)
  router.get('/auth/quota', requireStrictUserAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const userRow = await db
      .prepare(
        'SELECT id, username, auth_provider, role, subscription_tier, subscription_source, premium_upgraded_at, subscription_expires_at FROM users WHERE id = ?'
      )
      .get(req.user.id);
    const effectiveSub = await resolveEffectiveSubscription(db, userRow || req.user.id);
    const snapshot = await getUserAiQuotaSnapshot(db, {
      userId: resolveQuotaUserIdForUser(userRow, req.user.id),
      role: userRow?.role || req.user.role || 'member',
      subscriptionTier: resolveQuotaTierForUser(userRow, effectiveSub.tier),
    });
    res.json({ ok: true, ...snapshot });
  });

  // Wave 3: User Subscription & Toss/PortOne Checkout Lifecycle
  router.get('/billing/status', requireStrictUserAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const subscription = await getUserSubscriptionStatus(db, req.user.id);
    res.json({
      ok: true,
      subscription,
      plans: Object.values(BILLING_PLANS),
      providerConfig: getBillingProviderConfig(),
    });
  });

  const rejectSiteDemoBilling = (req, res, next) => {
    if (req.user?.isSiteDemo || String(req.user?.role || '').toLowerCase() === 'site_demo') {
      return res.status(403).json({
        ok: false,
        code: 'PERMISSION_DENIED',
        error: '사이트 데모 계정에서는 결제를 진행할 수 없습니다.',
      });
    }
    // Onboarding demo accounts are temporary (deleted after 24 hours): never take a payment there.
    if (isOnboardingDemoAccount(req.user)) {
      return res.status(403).json({
        ok: false,
        code: 'PERMISSION_DENIED',
        error: '체험용 데모 계정에서는 결제를 진행할 수 없습니다.',
      });
    }
    return next();
  };

  router.post('/billing/checkout', requireStrictUserAuth, rejectSiteDemoBilling, async (req, res) => {
    const planKey = String(req.body?.planKey || req.body?.plan_key || 'pro_monthly').trim();
    const provider = String(req.body?.provider || 'toss_portone').trim();
    const result = await createCheckoutOrder(db, {
      userId: req.user.id,
      planKey,
      provider,
    });
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }
    return res.status(201).json(result);
  });

  router.post('/billing/confirm', requireStrictUserAuth, rejectSiteDemoBilling, async (req, res) => {
    const orderId = String(req.body?.orderId || req.body?.order_id || '').trim();
    const paymentKey = String(req.body?.paymentKey || req.body?.payment_key || '').trim();
    const result = await confirmCheckoutPayment(db, {
      userId: req.user.id,
      orderId,
      paymentKey,
    });
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }
    const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({
      ...result,
      user: updatedUser ? await formatUserPayload(updatedUser) : null,
    });
  });

  router.post('/billing/cancel', requireStrictUserAuth, rejectSiteDemoBilling, async (req, res) => {
    const subscription = await cancelUserSubscription(db, req.user.id);
    const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({
      ok: true,
      subscription,
      user: updatedUser ? await formatUserPayload(updatedUser) : null,
    });
  });

  // Wave 4: Push & Daily Weather / Weekly Sleeper Notification Preferences
  router.get('/notifications/prefs', requireStrictUserAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const prefs = await getNotificationPrefs(db, req.user.id);
    const vapid = getVapidConfig();
    return res.json({
      ok: true,
      prefs,
      vapidPublicKey: vapid.publicKey,
      webPushConfigured: vapid.configured,
    });
  });

  router.put('/notifications/prefs', requireStrictUserAuth, async (req, res) => {
    const prefs = await upsertNotificationPrefs(db, req.user.id, req.body || {});
    return res.json({ ok: true, prefs });
  });

  router.post('/notifications/push/subscribe', requireStrictUserAuth, async (req, res) => {
    const result = await upsertPushSubscription(db, req.user.id, req.body || {});
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }
    return res.status(201).json(result);
  });

  router.delete('/notifications/push/subscribe', requireStrictUserAuth, async (req, res) => {
    const endpoint = String(req.body?.endpoint || req.query?.endpoint || '').trim();
    const result = await deletePushSubscription(db, req.user.id, endpoint);
    return res.json(result);
  });

  // Wave 6: Portable Wardrobe Data Backup Export (JSON, privacy-stripped)
  router.get('/account/export', requireStrictUserAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const userId = req.user.id;
    const userRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!userRow) {
      return res.status(404).json({ ok: false, error: '사용자를 찾을 수 없습니다.' });
    }
    const wishlistKey = buildWishlistClosetKey(userId);
    const ownedClosets = Array.from(
      new Set([userRow.default_closet, wishlistKey].filter(Boolean))
    );
    let garments = [];
    let outfits = [];
    let wearLogs = [];
    let packingLists = [];
    let garmentLifeEvents = [];
    if (ownedClosets.length > 0) {
      const inSpec = buildClosetInClause(ownedClosets, 'closet_owner');
      const [gRows, oRows, wRows, pRows, lifeEvents] = await Promise.all([
        db
          .prepare(`SELECT * FROM garments WHERE ${inSpec.clause} ORDER BY id DESC`)
          .all(...inSpec.params),
        db
          .prepare(`SELECT * FROM outfits WHERE ${inSpec.clause} ORDER BY id DESC`)
          .all(...inSpec.params),
        db
          .prepare(`SELECT * FROM wear_logs WHERE ${inSpec.clause} ORDER BY worn_date DESC, id DESC`)
          .all(...inSpec.params),
        db
          .prepare(`SELECT * FROM packing_lists WHERE ${inSpec.clause} ORDER BY id DESC`)
          .all(...inSpec.params),
        listGarmentLifeEventsForClosets(db, ownedClosets),
      ]);
      garments = gRows.map((g) => ({
        ...g,
        seasons: safeParseJsonArray(g.seasons, []),
      }));
      outfits = oRows.map((o) => ({
        ...o,
        item_ids: safeParseJsonArray(o.item_ids, []),
      }));
      wearLogs = wRows.map((w) => ({
        ...w,
        item_ids: safeParseJsonArray(w.item_ids, []),
      }));
      packingLists = pRows.map((p) => ({
        ...p,
        items: safeParseJsonArray(p.items_json, []),
      }));
      garmentLifeEvents = lifeEvents;
    }
    const [notificationPrefs, effectiveSub, childProfiles, pickupData] = await Promise.all([
      getNotificationPrefs(db, userId),
      resolveEffectiveSubscription(db, userRow),
      isChildProfilesEnabled() ? listChildProfiles(db, userId) : Promise.resolve(null),
      getPickupDataForAccountExport(db, userId),
    ]);
    const includePickup =
      isPickupRequestsEnabled() ||
      pickupData.pickupRequests.length > 0 ||
      Boolean(pickupData.pickupConsent);
    const safeUser = {
      id: userRow.id,
      username: userRow.username || null,
      displayName: userRow.display_name || null,
      email: userRow.email || null,
      defaultCloset: userRow.default_closet || null,
      wishlistClosetKey: wishlistKey || null,
      heightCm: userRow.height_cm ?? null,
      weightKg: userRow.weight_kg ?? null,
      personalColor: userRow.personal_color || null,
      subscriptionTier: effectiveSub.tier,
      createdAt: userRow.created_at || null,
    };

    return res.json({
      ok: true,
      backup: {
        schema: 'invtry.wardrobe.backup.v1',
        exportedAt: new Date().toISOString(),
        user: safeUser,
        summary: {
          garmentCount: garments.length,
          outfitCount: outfits.length,
          wearLogCount: wearLogs.length,
          packingListCount: packingLists.length,
        },
        garments,
        outfits,
        wearLogs,
        packingLists,
        garmentLifeEvents,
        notificationPrefs,
        ...(childProfiles ? { childProfiles } : {}),
        ...(includePickup
          ? {
              pickupConsent: pickupData.pickupConsent,
              pickupRequests: pickupData.pickupRequests,
            }
          : {}),
      },
    });
  });
}
