/**
 * server/billingAndAccountRouter.js
 * ---------------------------------------------------------------------------
 * Modular route registration for authenticated user AI quota snapshots,
 * Toss/PortOne subscription lifecycle, Web Push notification preferences,
 * and privacy-stripped portable wardrobe backup export (GET /api/account/export).
 * Extracted from server/api.js in Wave 7 with zero API behavior change.
 */

import { evaluateAuthenticityEditState } from '../src/shared/authenticityEditStatus.js';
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
import { isMultiAddEnabled } from './multiAdd.js';
import { getUserAiQuotaSnapshot } from './aiQuotaService.js';
import { dedupePositiveIntIds, parseCountedWears } from './calendarStatsService.js';
import { isChildProfilesEnabled, listChildProfiles } from './childProfileService.js';
import { isWishlistClosetKey } from './closetService.js';
import { listGarmentChanges } from './garmentChangeHistoryService.js';
import { listGarmentLifeEventsForClosets } from './garmentLifeEventService.js';
import { getMemberReturnWeeks } from './memberReturnService.js';
import { getPickupDataForAccountExport, isPickupRequestsEnabled } from './pickupService.js';
import {
  isOnboardingDemoAccount,
  resolveQuotaTierForUser,
  resolveQuotaUserIdForUser,
} from './onboardingDemoAccount.js';
import {
  canReadPackingUpload,
  classifyStoredPackingItems,
  extractPackingKeyGarmentId,
} from './routes/packingListRoutes.js';

function parsePositiveIntId(raw) {
  if (
    raw === null ||
    raw === undefined ||
    raw === '' ||
    typeof raw === 'boolean' ||
    Array.isArray(raw)
  ) {
    return null;
  }
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

async function loadExportVisibility(
  db,
  {
    userId,
    defaultCloset,
    wishlistKey = null,
    isDefaultClosetShared,
    ownedClosets,
    garmentIds,
    outfitIds,
    buildClosetInClause,
  }
) {
  const readableGarmentIds = new Set();
  const realOwnedCloset =
    defaultCloset && !isWishlistClosetKey(defaultCloset) ? defaultCloset : '';
  const ownWishlistCloset =
    wishlistKey && isWishlistClosetKey(wishlistKey) ? wishlistKey : '';
  const chunkSize = 200;
  for (let i = 0; i < garmentIds.length; i += chunkSize) {
    const chunk = garmentIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const params = [...chunk];
    const clauses = [];
    if (realOwnedCloset) {
      if (isDefaultClosetShared) {
        clauses.push('(g.closet_owner = ? AND (g.owner_user_id IS NULL OR g.owner_user_id = ?))');
        params.push(realOwnedCloset, userId);
      } else {
        clauses.push('g.closet_owner = ?');
        params.push(realOwnedCloset);
      }
    }
    if (ownWishlistCloset) {
      clauses.push('g.closet_owner = ?');
      params.push(ownWishlistCloset);
    }
    // Check live shared membership inside the query so a member who left cannot keep seeing ids.
    clauses.push(
      `(g.closet_owner != 'sample'${realOwnedCloset ? ' AND g.closet_owner != ?' : ''} AND EXISTS (
         SELECT 1
         FROM closets c
         JOIN closet_members cm ON cm.closet_id = c.id
         WHERE c.closet_key = g.closet_owner
           AND c.closet_type = 'shared'
           AND cm.user_id = ?
       ))`
    );
    if (realOwnedCloset) params.push(realOwnedCloset);
    params.push(userId);
    const rows = await db
      .prepare(
        `SELECT g.id, g.closet_owner FROM garments g WHERE g.id IN (${placeholders}) AND (${clauses.join(' OR ')})`
      )
      .all(...params);
    for (const row of rows) {
      const owner = String(row.closet_owner || '').trim();
      if (!isWishlistClosetKey(owner) || (ownWishlistCloset && owner === ownWishlistCloset)) {
        readableGarmentIds.add(Number(row.id));
      }
    }
  }

  const readableOutfitIds = new Set();
  const nonSampleOwned = ownedClosets.filter((key) => key && key !== 'sample');
  for (let i = 0; i < outfitIds.length; i += chunkSize) {
    const chunk = outfitIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const params = [...chunk];
    const clauses = [];
    if (nonSampleOwned.length > 0) {
      const ownedSpec = buildClosetInClause(nonSampleOwned, 'o.closet_owner');
      clauses.push(ownedSpec.clause);
      params.push(...ownedSpec.params);
    }
    clauses.push(
      `(o.closet_owner != 'sample' AND EXISTS (
         SELECT 1
         FROM closets c
         JOIN closet_members cm ON cm.closet_id = c.id
         WHERE c.closet_key = o.closet_owner
           AND c.closet_type = 'shared'
           AND cm.user_id = ?
       ))`
    );
    params.push(userId);
    const rows = await db
      .prepare(
        `SELECT o.id FROM outfits o WHERE o.id IN (${placeholders}) AND (${clauses.join(' OR ')})`
      )
      .all(...params);
    for (const row of rows) {
      readableOutfitIds.add(Number(row.id));
    }
  }

  return { readableGarmentIds, readableOutfitIds };
}

function sanitizeExportWearLogs(wRows, { readableGarmentIds, readableOutfitIds, safeParseJsonArray }) {
  return wRows.map((w) => {
    const rawIds = dedupePositiveIntIds(safeParseJsonArray(w.item_ids, []));
    const visibleIds = rawIds.filter((id) => readableGarmentIds.has(id));
    const hiddenItemCount = rawIds.length - visibleIds.length;
    const rawOutfitId = parsePositiveIntId(w.outfit_id);
    const hideOutfit = rawOutfitId !== null && !readableOutfitIds.has(rawOutfitId);
    const rawCounted = w.counted_wears;
    const countedWears =
      rawCounted === null || rawCounted === undefined
        ? rawCounted
        : JSON.stringify(
            parseCountedWears(rawCounted)
              .filter((entry) =>
                entry.kind === 'g'
                  ? readableGarmentIds.has(entry.id)
                  : readableOutfitIds.has(entry.id)
              )
              .map((entry) =>
                entry.kind === 'g' ? { g: entry.id, d: entry.date } : { o: entry.id, d: entry.date }
              )
          );
    return {
      ...w,
      ...(hideOutfit ? { outfit_id: null, hidden_outfit: true } : {}),
      item_ids: visibleIds,
      counted_wears: countedWears,
      ...(hiddenItemCount > 0 ? { hidden_item_count: hiddenItemCount } : {}),
    };
  });
}

async function sanitizeExportPackingLists(
  db,
  pRows,
  readableUploadClosets,
  readableGarmentIds,
  safeParseJsonArray
) {
  const readabilityCache = new Map();
  return Promise.all(
    pRows.map(async (p) => {
      const rawItems = safeParseJsonArray(p.items_json, []);
      const { visibleRaw, hiddenRaw } = await classifyStoredPackingItems(
        rawItems,
        readableGarmentIds,
        readableUploadClosets,
        readabilityCache,
        db
      );
      // A row of the member's own piece may still hold an older picture of another closet.
      let pictureRemoved = false;
      const items = await Promise.all(
        visibleRaw.map(async (item) => {
          if (
            typeof item.image_url !== 'string' ||
            !/^\/uploads\//i.test(item.image_url.trim()) ||
            (await canReadPackingUpload(item.image_url, readableUploadClosets, readabilityCache, db))
          ) {
            return item;
          }
          pictureRemoved = true;
          return { ...item, image_url: null };
        })
      );
      if (hiddenRaw.length === 0 && !pictureRemoved) {
        return { ...p, items };
      }
      return {
        ...p,
        items_json: JSON.stringify(items),
        items,
        ...(hiddenRaw.length > 0 ? { missing_item_count: hiddenRaw.length } : {}),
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
    const effectiveSub = await resolveEffectiveSubscription(db, userRow || req.user.id, { syncExpired: false });
    const snapshot = await getUserAiQuotaSnapshot(db, {
      userId: resolveQuotaUserIdForUser(userRow, req.user.id),
      role: userRow?.role || req.user.role || 'member',
      subscriptionTier: resolveQuotaTierForUser(userRow, effectiveSub.tier),
    });
    res.json({ ok: true, ...snapshot, multiAdd: isMultiAddEnabled() });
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
      ownedGarmentRows = gRows;
      const exportGarmentIds = dedupePositiveIntIds([
        ...oRows.flatMap((o) => safeParseJsonArray(o.item_ids, [])),
        ...wRows.flatMap((w) => [
          ...safeParseJsonArray(w.item_ids, []),
          ...parseCountedWears(w.counted_wears)
            .filter((entry) => entry.kind === 'g')
            .map((entry) => entry.id),
        ]),
        ...pRows.flatMap((p) =>
          safeParseJsonArray(p.items_json, []).flatMap((item) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
            return [item.garment_id, extractPackingKeyGarmentId(item.key)];
          })
        ),
      ]);
      const exportOutfitIds = dedupePositiveIntIds(
        wRows.flatMap((w) => [
          w.outfit_id,
          ...parseCountedWears(w.counted_wears)
            .filter((entry) => entry.kind === 'o')
            .map((entry) => entry.id),
        ])
      );
      const { readableGarmentIds, readableOutfitIds } = await loadExportVisibility(db, {
        userId,
        defaultCloset,
        wishlistKey,
        isDefaultClosetShared,
        ownedClosets,
        garmentIds: exportGarmentIds,
        outfitIds: exportOutfitIds,
        buildClosetInClause,
      });
      outfits = oRows.map((o) => {
        const rawIds = dedupePositiveIntIds(safeParseJsonArray(o.item_ids, []));
        const visibleIds = rawIds.filter((id) => readableGarmentIds.has(id));
        const hiddenItemCount = rawIds.length - visibleIds.length;
        return {
          ...o,
          item_ids: visibleIds,
          ...(hiddenItemCount > 0 ? { hidden_item_count: hiddenItemCount } : {}),
        };
      });
      wearLogs = sanitizeExportWearLogs(wRows, {
        readableGarmentIds,
        readableOutfitIds,
        safeParseJsonArray,
      });
      packingLists = await sanitizeExportPackingLists(
        db,
        pRows,
        readableUploadClosets,
        readableGarmentIds,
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
      .map((g) => {
        const editState = evaluateAuthenticityEditState(g);
        const { authenticity_certified_json: _omitCertifiedBaseline, ...publicGarment } = g;
        return {
          ...publicGarment,
          authenticity_edited: Boolean(editState.edited),
          authenticity_edited_at: editState.editedAt,
          seasons: safeParseJsonArray(g.seasons, []),
        };
      });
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
    const [garmentLifeEvents, notificationPrefs, effectiveSub, childProfiles, pickupData, returnedWeeks, garmentChanges] =
      await Promise.all([
        listGarmentLifeEventsForClosets(db, ownedClosets, { authorUserId: userId }),
        getNotificationPrefs(db, userId),
        resolveEffectiveSubscription(db, userRow),
        isChildProfilesEnabled() ? listChildProfiles(db, userId) : Promise.resolve(null),
        getPickupDataForAccountExport(db, userId),
        getMemberReturnWeeks(db, userId),
        // Of the member's own clothes only, not of what others keep in a shared closet.
        listGarmentChanges(db, [...ownedGarmentRows, ...sharedGarmentRows]
          .filter((g) => (g.owner_user_id ? Number(g.owner_user_id) === Number(userId) : !isDefaultClosetShared))
          .map((g) => Number(g.id))),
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
        garmentChanges,
        notificationPrefs,
        returnedWeeks,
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
