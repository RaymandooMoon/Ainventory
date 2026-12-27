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
import { filterCountedWearsByGarment } from './calendarStatsService.js';
import { isChildProfilesEnabled, listChildProfiles } from './childProfileService.js';
import { isWishlistClosetKey } from './closetService.js';
import { listGarmentLifeEventsForClosets } from './garmentLifeEventService.js';
import { getPickupDataForAccountExport, isPickupRequestsEnabled } from './pickupService.js';
import {
  isOnboardingDemoAccount,
  resolveQuotaTierForUser,
  resolveQuotaUserIdForUser,
} from './onboardingDemoAccount.js';
import { findReadableUploadRow } from './uploadAccess.js';


async function loadSharedClosetKeySet(db, closetKeys) {
  const uniqueKeys = Array.from(
    new Set((closetKeys || []).map((k) => String(k || '').trim()).filter(Boolean))
  );
  const sharedSet = new Set();
  for (let i = 0; i < uniqueKeys.length; i += 200) {
    const chunk = uniqueKeys.slice(i, i + 200);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db
      .prepare(
        `SELECT c.closet_key, COUNT(DISTINCT cm.user_id) AS cnt
         FROM closet_members cm
         JOIN closets c ON c.id = cm.closet_id
         JOIN users u ON u.id = cm.user_id
         WHERE c.closet_key IN (${placeholders})
         GROUP BY c.closet_key`
      )
      .all(...chunk);
    for (const row of rows) {
      if (Number(row?.cnt || 0) > 1) {
        sharedSet.add(String(row.closet_key || '').trim());
      }
    }
  }
  return sharedSet;
}

async function sanitizeExportPackingLists(db, pRows, readableUploadClosets, safeParseJsonArray) {
  const readabilityCache = new Map();
  const canReadUpload = (rawUrl) => {
    const uploadPath = rawUrl.trim().split(/[?#]/)[0];
    if (!readabilityCache.has(uploadPath)) {
      const check =
        readableUploadClosets.length > 0
          ? findReadableUploadRow(db, readableUploadClosets, uploadPath).then(Boolean)
          : Promise.resolve(false);
      readabilityCache.set(uploadPath, check);
    }
    return readabilityCache.get(uploadPath);
  };
  return Promise.all(
    pRows.map(async (p) => {
      const rawItems = safeParseJsonArray(p.items_json, []);
      let changed = false;
      const items = await Promise.all(
        rawItems.map(async (item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
          if (typeof item.image_url !== 'string' || !/^\/uploads\//i.test(item.image_url.trim())) {
            return item;
          }
          if (await canReadUpload(item.image_url)) return item;
          changed = true;
          return { ...item, image_url: null };
        })
      );
      if (!changed) {
        return { ...p, items };
      }
      return {
        ...p,
        items_json: JSON.stringify(items),
        items,
      };
    })
  );
}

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
    const defaultCloset = userRow.default_closet ? String(userRow.default_closet).trim() : '';
    const ownedClosets = Array.from(
      new Set([defaultCloset, wishlistKey].filter(Boolean))
    );
    const sharedClosetRows = await db
      .prepare(
        `SELECT c.closet_key
         FROM closet_members cm
         JOIN closets c ON c.id = cm.closet_id
         WHERE cm.user_id = ? AND c.closet_type = 'shared'`
      )
      .all(userId);
    const sharedClosets = Array.from(
      new Set(
        (sharedClosetRows || [])
          .map((r) => String(r.closet_key || '').trim())
          .filter((key) => key && key !== 'sample' && !isWishlistClosetKey(key))
      )
    );
    const isDefaultClosetShared = Boolean(defaultCloset && sharedClosets.includes(defaultCloset));
    const extraSharedClosets = sharedClosets.filter((key) => !ownedClosets.includes(key));
    const readableUploadClosets = Array.from(
      new Set([...ownedClosets, ...sharedClosets].filter((key) => key && key !== 'sample'))
    );

    let ownedGarmentRows = [];
    let outfits = [];
    let wearLogs = [];
    let packingLists = [];
    if (ownedClosets.length > 0) {
      const inSpec = buildClosetInClause(ownedClosets, 'closet_owner');
      // When default_closet itself is shared, keep existing rows there but drop other users' garments.
      const garmentQuery = isDefaultClosetShared
        ? db
            .prepare(
              `SELECT * FROM garments
               WHERE ${inSpec.clause}
                 AND (closet_owner != ? OR owner_user_id IS NULL OR owner_user_id = ?)
               ORDER BY id DESC`
            )
            .all(...inSpec.params, defaultCloset, userId)
        : db
            .prepare(`SELECT * FROM garments WHERE ${inSpec.clause} ORDER BY id DESC`)
            .all(...inSpec.params);
      const [gRows, oRows, wRows, pRows] = await Promise.all([
        garmentQuery,
        db
          .prepare(`SELECT * FROM outfits WHERE ${inSpec.clause} ORDER BY id DESC`)
          .all(...inSpec.params),
        db
          .prepare(`SELECT * FROM wear_logs WHERE ${inSpec.clause} ORDER BY worn_date DESC, id DESC`)
          .all(...inSpec.params),
        db
          .prepare(`SELECT * FROM packing_lists WHERE ${inSpec.clause} ORDER BY id DESC`)
          .all(...inSpec.params),
      ]);
      const sharedClosetSet = await loadSharedClosetKeySet(db, [
        ...oRows.map((o) => o.closet_owner),
        ...wRows.map((w) => w.closet_owner),
      ]);
      const readableGarmentIdSet =
        sharedClosetSet.size > 0 && readableUploadClosets.length > 0
          ? new Set(
              (
                await db
                  .prepare(
                    `SELECT id FROM garments WHERE ${buildClosetInClause(readableUploadClosets, 'closet_owner').clause}`
                  )
                  .all(...buildClosetInClause(readableUploadClosets, 'closet_owner').params)
              ).map((row) => Number(row.id))
            )
          : new Set();
      ownedGarmentRows = gRows;
      outfits = oRows.map((o) => {
        if (!sharedClosetSet.has(String(o.closet_owner || '').trim())) {
          return {
            ...o,
            item_ids: safeParseJsonArray(o.item_ids, []),
          };
        }
        const rawIds = safeParseJsonArray(o.item_ids, []).map(Number).filter(Boolean);
        const readableIds = rawIds.filter((id) => readableGarmentIdSet.has(id));
        return {
          ...o,
          item_ids: readableIds,
          missing_item_count: rawIds.length - readableIds.length,
        };
      });
      wearLogs = wRows.map((w) => {
        if (!sharedClosetSet.has(String(w.closet_owner || '').trim())) {
          return {
            ...w,
            item_ids: safeParseJsonArray(w.item_ids, []),
          };
        }
        const rawIds = safeParseJsonArray(w.item_ids, []).map(Number).filter(Boolean);
        const readableIds = rawIds.filter((id) => readableGarmentIdSet.has(id));
        return {
          ...w,
          item_ids: readableIds,
          missing_item_count: rawIds.length - readableIds.length,
          ...(w.counted_wears
            ? {
                counted_wears: filterCountedWearsByGarment(w.counted_wears, (gid) =>
                  readableGarmentIdSet.has(gid)
                ),
              }
            : {}),
        };
      });
      packingLists = await sanitizeExportPackingLists(
        db,
        pRows,
        readableUploadClosets,
        safeParseJsonArray
      );
    }
    let sharedGarmentRows = [];
    let unknownOwnerGarmentsNotIncluded = 0;
    if (extraSharedClosets.length > 0) {
      const excludeOwned =
        ownedClosets.length > 0
          ? `AND g.closet_owner NOT IN (${ownedClosets.map(() => '?').join(', ')})`
          : '';
      // Join closet_members inside each read so removal after the closet list query cannot leak.
      const [rawSharedGarmentRows, unknownOwnerRows] = await Promise.all([
        db
          .prepare(
            `SELECT g.*
             FROM garments g
             JOIN closets c ON c.closet_key = g.closet_owner
             JOIN closet_members cm ON cm.closet_id = c.id
             WHERE cm.user_id = ?
               AND c.closet_type = 'shared'
               AND g.closet_owner != 'sample'
               AND g.owner_user_id = ?
               ${excludeOwned}
             ORDER BY g.id DESC`
          )
          .all(userId, userId, ...ownedClosets),
        db
          .prepare(
            `SELECT g.closet_owner, COUNT(*) AS cnt
             FROM garments g
             JOIN closets c ON c.closet_key = g.closet_owner
             JOIN closet_members cm ON cm.closet_id = c.id
             WHERE cm.user_id = ?
               AND c.closet_type = 'shared'
               AND g.closet_owner != 'sample'
               AND g.owner_user_id IS NULL
               ${excludeOwned}
             GROUP BY g.closet_owner`
          )
          .all(userId, ...ownedClosets),
      ]);
      sharedGarmentRows = (rawSharedGarmentRows || []).filter(
        (g) => !isWishlistClosetKey(String(g.closet_owner || '').trim())
      );
      unknownOwnerGarmentsNotIncluded = (unknownOwnerRows || []).reduce(
        (sum, row) =>
          sum +
          (isWishlistClosetKey(String(row.closet_owner || '').trim()) ? 0 : Number(row.cnt || 0)),
        0
      );
    }
    const garments = [...ownedGarmentRows, ...sharedGarmentRows]
      .sort((a, b) => Number(b.id) - Number(a.id))
      .map((g) => ({
        ...g,
        seasons: safeParseJsonArray(g.seasons, []),
      }));
    const sharedClosetGarmentCount =
      sharedGarmentRows.length +
      (isDefaultClosetShared
        ? ownedGarmentRows.filter(
            (g) => String(g.closet_owner || '').trim() === defaultCloset
          ).length
        : 0);
    // outfits, wear_logs, and packing_lists lack an author column, so extra shared closets omit them.
    const notIncluded =
      extraSharedClosets.length > 0
        ? ['sharedClosetOutfits', 'sharedClosetWearLogs', 'sharedClosetPackingLists']
        : [];
    // Default shared closets keep unattributed tables so the member's own rows are not dropped.
    const mayIncludeOtherMembers = isDefaultClosetShared
      ? ['outfits', 'wearLogs', 'packingLists']
      : [];
    const [garmentLifeEvents, notificationPrefs, effectiveSub, childProfiles, pickupData] =
      await Promise.all([
        listGarmentLifeEventsForClosets(db, ownedClosets, { authorUserId: userId }),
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
          sharedClosetGarmentCount,
          outfitCount: outfits.length,
          wearLogCount: wearLogs.length,
          packingListCount: packingLists.length,
          ...(notIncluded.length > 0 ? { notIncluded } : {}),
          ...(unknownOwnerGarmentsNotIncluded > 0
            ? { unknownOwnerGarmentsNotIncluded }
            : {}),
          ...(mayIncludeOtherMembers.length > 0 ? { mayIncludeOtherMembers } : {}),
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
