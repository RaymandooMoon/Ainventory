/**
 * server/routes/authSessionAndUserStateRoutes.js
 * ---------------------------------------------------------------------------
 * Authenticated session/provider/signed-upload routes and wardrobe benchmark,
 * telemetry, user economy, and laundry basket sync routes (Post-requireAuth).
 *
 * Autonomous runner policy: BLOCKED (^server/routes/(?:auth|admin|maps|newsletter)[A-Za-z0-9_-]*\.js$).
 */
import { resolveEffectiveSubscription } from '../billingService.js';
import {
  buildClosetWriteOptions,
  isClosetAccessRevokedError,
  isWishlistClosetKey,
} from '../closetService.js';
import db, { storage } from '../db.js';
import { SITE_DEMO_ROLE_CODE } from '../rbac.js';
import {
  AGE_GROUPS,
  BODY_SHAPE_OPTIONS,
  WEAR_SLOTS,
  normalizeAgeGroupKey,
} from '../wardrobeStatsAndGenerator.js';
import { recordProductEvents } from '../productAnalyticsService.js';
import {
  applyEconomyLedgerTransaction,
  getClosetLaundryBasket,
  getUserEconomyState,
  replaceClosetLaundryBasket,
  upsertUserEconomyState,
} from '../userStateService.js';

const SIGNED_UPLOAD_URL_TTL_SEC = 900;
const MAX_TELEMETRY_WRITES_PER_WINDOW = 120;

async function handleCbtUpgradePremium(req, res, formatUserPayload) {
  if (process.env.CBT_FREE_PREMIUM_UPGRADE === '0') {
    return res.status(403).json({
      ok: false,
      code: 'CBT_UPGRADE_ENDED',
      error: 'CBT 무료 프리미엄 업그레이드 기간이 종료되었습니다.',
    });
  }
  const existing = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!existing) {
    return res.status(404).json({ ok: false, error: '사용자를 찾을 수 없습니다.' });
  }
  if (req.user?.isSiteDemo || String(existing.role || '').trim().toLowerCase() === SITE_DEMO_ROLE_CODE) {
    return res.status(403).json({
      ok: false,
      code: 'SITE_DEMO_FORBIDDEN',
      error: '체험 계정에서는 프리미엄 업그레이드를 진행할 수 없어요. 로그인 후 이용해 주세요.',
    });
  }
  const effectiveSub = await resolveEffectiveSubscription(db, existing);
  const alreadyPremium = effectiveSub.isPremium;
  if (!alreadyPremium) {
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `UPDATE users
         SET subscription_tier = 'premium', subscription_source = 'cbt_free',
             subscription_expires_at = NULL,
             premium_upgraded_at = COALESCE(premium_upgraded_at, ?)
         WHERE id = ?`
      )
      .run(nowIso, req.user.id);
  }
  const updated = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  return res.json({
    ok: true,
    upgraded: !alreadyPremium,
    alreadyPremium,
    user: await formatUserPayload(updated),
  });
}

async function handleGetAuthProviders(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const userRow = await db
    .prepare('SELECT id, auth_provider, email FROM users WHERE id = ?')
    .get(req.user.id);
  if (!userRow) {
    return res.status(404).json({ ok: false, error: '계정 정보를 찾을 수 없습니다.', code: 'USER_NOT_FOUND' });
  }
  const identities = await db
    .prepare(
      `SELECT provider, provider_email, email_verified, linked_at
       FROM user_identities WHERE user_id = ? ORDER BY linked_at ASC`
    )
    .all(req.user.id);
  const hasPassword = userRow.auth_provider === 'email' || !userRow.auth_provider;
  const hasGoogle = identities.some((row) => row.provider === 'google');
  const otherIdentityCount = identities.filter((row) => row.provider !== 'google').length;
  return res.json({
    ok: true,
    authProvider: userRow.auth_provider || 'email',
    hasPassword,
    canUnlinkGoogle: hasGoogle && (hasPassword || otherIdentityCount > 0),
    providers: identities.map((row) => ({
      provider: row.provider,
      email: row.provider_email || null,
      emailVerified: Boolean(row.email_verified),
      linkedAt: row.linked_at || null,
    })),
  });
}

async function handleUnlinkGoogleProvider(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const userRow = await db.prepare('SELECT id, auth_provider FROM users WHERE id = ?').get(req.user.id);
  if (!userRow) {
    return res.status(404).json({ ok: false, error: '계정 정보를 찾을 수 없습니다.', code: 'USER_NOT_FOUND' });
  }
  const identities = await db
    .prepare('SELECT id, provider FROM user_identities WHERE user_id = ?')
    .all(req.user.id);
  if (!identities.some((row) => row.provider === 'google')) {
    return res.status(404).json({
      ok: false,
      error: '연결된 Google 계정이 없습니다.',
      code: 'PROVIDER_NOT_LINKED',
    });
  }
  const hasPassword = userRow.auth_provider === 'email' || !userRow.auth_provider;
  const otherProviders = identities.filter((row) => row.provider !== 'google');
  if (!hasPassword && otherProviders.length === 0) {
    return res.status(400).json({
      ok: false,
      error: '유일한 로그인 수단인 Google 계정은 연결을 해제할 수 없습니다.',
      code: 'LAST_AUTH_METHOD',
    });
  }
  await db.transaction(async () => {
    if (userRow.auth_provider === 'google') {
      const fallbackProvider = otherProviders[0]?.provider || 'email';
      await db
        .prepare('UPDATE users SET auth_provider = ?, apple_sub = NULL WHERE id = ?')
        .run(fallbackProvider, req.user.id);
    }
    await db
      .prepare("DELETE FROM user_identities WHERE user_id = ? AND provider = 'google'")
      .run(req.user.id);
  });
  return res.json({ ok: true, unlinked: 'google' });
}

async function findAuthorizedUploadOwner(closets, uploadUrl, buildClosetInClause) {
  const inSpec = buildClosetInClause(closets, 'closet_owner');
  const garmentOwner = await db
    .prepare(
      `SELECT id FROM garments
       WHERE ${inSpec.clause}
         AND (image_url = ? OR back_image_url = ? OR original_front_url = ? OR receipt_image_url = ?)
       LIMIT 1`
    )
    .get(...inSpec.params, uploadUrl, uploadUrl, uploadUrl, uploadUrl);
  if (garmentOwner) return garmentOwner;
  return db
    .prepare(
      `SELECT id FROM shopping_checks
       WHERE ${inSpec.clause} AND image_url = ?
         AND NOT EXISTS (
           SELECT 1 FROM garments
           WHERE image_url = ? OR back_image_url = ? OR original_front_url = ?
         )
       LIMIT 1`
    )
    .get(...inSpec.params, uploadUrl, uploadUrl, uploadUrl, uploadUrl);
}

async function handleGetSignedUploadUrl(req, res, deps) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.user?.isSiteDemo || String(req.user?.role || '').toLowerCase() === SITE_DEMO_ROLE_CODE) {
    return res.status(403).json({
      ok: false,
      code: 'PERMISSION_DENIED',
      error: '사이트 데모 계정에서는 비공개 업로드 URL을 발급할 수 없습니다.',
    });
  }
  const filename = String(req.params.filename || '').trim();
  if (!/^[a-zA-Z0-9._-]{4,160}$/.test(filename) || filename.includes('..')) {
    return res.status(400).json({ ok: false, error: '유효하지 않은 파일 이름입니다.', code: 'INVALID_FILENAME' });
  }
  const authz = deps.resolveAuthorizedClosets(req, undefined, { mode: 'read' });
  if (!authz.ok) return res.status(authz.status).json({ ok: false, error: authz.error });
  const readableClosets = Array.from(
    new Set(
      [
        ...authz.closets,
        ...(Array.isArray(req.userClosetAuth?.allReadable) ? req.userClosetAuth.allReadable : []),
      ].filter((key) => Boolean(key) && key !== 'sample')
    )
  );
  const owner =
    readableClosets.length > 0
      ? await findAuthorizedUploadOwner(
          readableClosets,
          `/uploads/${filename}`,
          deps.buildClosetInClause
        )
      : null;
  if (!owner) {
    return res.status(404).json({ ok: false, error: '요청한 이미지를 찾을 수 없습니다.', code: 'NOT_FOUND' });
  }
  const signed = await storage.getSignedUploadUrl(filename, SIGNED_UPLOAD_URL_TTL_SEC);
  const expiresInSec = Number(signed.expiresInSec || SIGNED_UPLOAD_URL_TTL_SEC);
  const expiresAt =
    typeof signed.expiresAt === 'string' && signed.expiresAt
      ? signed.expiresAt
      : new Date(Date.now() + expiresInSec * 1000).toISOString();
  return res.json({ ok: true, url: signed.url, expiresInSec, expiresAt, mode: storage.mode });
}

export function registerAuthSessionAndUploadsRoutes(router, deps) {
  router.get('/auth/me', deps.requireStrictUserAuth, (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ user: req.user });
  });

  router.post('/auth/cbt-upgrade-premium', deps.requireStrictUserAuth, (req, res) =>
    handleCbtUpgradePremium(req, res, deps.formatUserPayload)
  );

  router.get('/auth/permissions', (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      role: req.user?.role || 'guest',
      roleMeta: req.user?.roleMeta || null,
      permissions: Array.isArray(req.user?.permissions) ? req.user.permissions : [],
      isSiteDemo: Boolean(req.user?.isSiteDemo),
    });
  });

  router.get('/auth/providers', deps.requireStrictUserAuth, handleGetAuthProviders);
  router.delete(
    '/auth/providers/google',
    deps.requireStrictUserAuth,
    deps.requirePermission('profile:write', '사이트 데모 계정은 로그인 연동 설정을 변경할 수 없습니다.'),
    handleUnlinkGoogleProvider
  );
  router.get('/uploads/signed-url/:filename', deps.requireStrictUserAuth, (req, res) =>
    handleGetSignedUploadUrl(req, res, deps)
  );
}

async function handleWardrobeBenchmarks(req, res) {
  const ageGroup = normalizeAgeGroupKey(req.query.age_group || req.user.ageGroup, req.user.age);
  const rows = await db
    .prepare('SELECT * FROM wardrobe_statistics_benchmarks WHERE age_group = ?')
    .all(ageGroup);
  return res.json({ ageGroup, ageGroups: AGE_GROUPS, wearSlots: WEAR_SLOTS, benchmarks: rows });
}

function handleBodyShapes(req, res) {
  return res.json({
    bodyShapes: BODY_SHAPE_OPTIONS.map(({ key, labelKo, labelEn, shortKo, badge, summaryKo }) => ({
      key,
      labelKo,
      labelEn,
      shortKo,
      badge,
      summaryKo,
    })),
    current: req.user.bodyShape || null,
  });
}

async function handleTelemetryEvents(req, res, checkDistributedRateLimit) {
  const rate = await checkDistributedRateLimit(
    `telemetry:${req.user?.id || req.ip || 'local'}`,
    MAX_TELEMETRY_WRITES_PER_WINDOW
  );
  if (!rate.allowed) {
    return res.status(429).json({
      ok: false,
      error: `텔레메트리 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
  }
  const rawEvents = Array.isArray(req.body?.events)
    ? req.body.events
    : req.body?.event_name || req.body?.eventName
      ? [req.body]
      : [];
  const uid =
    req.user && Number(req.user.id) > 0 && !req.isSampleDemo ? Number(req.user.id) : null;
  const result = await recordProductEvents(db, {
    userId: uid,
    sessionId: req.body?.session_id || null,
    platform: req.body?.platform || 'web',
    events: rawEvents,
  });
  return res.status(202).json({ ok: true, ...result });
}

function sendEconomyErrorResponse(res, err) {
  if (err?.status === 400 || err?.status === 409) {
    return res.status(err.status).json({
      ok: false,
      error: err.message,
      code: err.code,
      ...(err.state ? { state: err.state, economy: err.state } : {}),
    });
  }
  throw err;
}

async function handlePutUserEconomy(req, res) {
  if (req.user?.role === SITE_DEMO_ROLE_CODE) {
    return res.status(403).json({
      error: '사이트 데모 계정에서는 경제 상태를 변경할 수 없습니다.',
      code: 'PERMISSION_DENIED',
      requiredPermission: 'profile:write',
      role: req.user.role,
    });
  }
  try {
    const state = await upsertUserEconomyState(db, req.user.id, req.body || {}, {
      merge: Boolean(req.body?.merge),
    });
    return res.json({ ok: true, state, economy: state });
  } catch (err) {
    return sendEconomyErrorResponse(res, err);
  }
}

async function handlePostUserEconomyTx(req, res) {
  if (req.user?.role === SITE_DEMO_ROLE_CODE) {
    return res.status(403).json({
      ok: false,
      error: '사이트 데모 계정에서는 경제 거래를 기록할 수 없습니다.',
      code: 'PERMISSION_DENIED',
      requiredPermission: 'profile:write',
      role: req.user.role,
    });
  }
  try {
    const result = await applyEconomyLedgerTransaction(db, req.user.id, req.body || {});
    return res.json({
      ...result,
      ok: true,
      state: result.state,
      economy: result.state,
    });
  } catch (err) {
    return sendEconomyErrorResponse(res, err);
  }
}

async function handleGetLaundryBasket(req, res, resolveAuthorizedClosets) {
  const authz = resolveAuthorizedClosets(req, req.query?.closet, { mode: 'read' });
  if (!authz.ok) return res.status(authz.status).json({ error: authz.error });
  const basket = await getClosetLaundryBasket(db, authz.primaryCloset);
  return res.json({ ok: true, basket });
}

async function handlePutLaundryBasket(req, res, deps) {
  const closetTarget = req.body?.closet_owner || req.body?.closet || req.user.defaultCloset;
  const authz = deps.resolveAuthorizedClosets(req, closetTarget, { mode: 'write' });
  if (!authz.ok) return res.status(authz.status).json({ error: authz.error });
  const today = typeof deps.getTodayIso === 'function' ? deps.getTodayIso() : undefined;
  try {
    const result = await replaceClosetLaundryBasket(db, authz.primaryCloset, {
      garmentIds: req.body?.garmentIds || [],
      lastWashedByGarmentId: req.body?.lastWashedByGarmentId || {},
      updatedByUserId: req.user.id,
      baseVersion: req.body?.baseVersion,
      completion: req.body?.completion,
      completions: req.body?.completions,
      today,
      closetWriteOptions: buildClosetWriteOptions(req, authz.primaryCloset, 'editor'),
      canWriteCloset: (closetOwner) =>
        !isWishlistClosetKey(closetOwner) &&
        deps.resolveAuthorizedClosets(req, closetOwner, { mode: 'write' }).ok,
    });
    const { completions: completionResults = [], ...basket } = result;
    return res.json({ ok: true, basket, completions: completionResults });
  } catch (err) {
    if (err?.status === 400 || err?.status === 409 || isClosetAccessRevokedError(err)) {
      return res.status(err.status).json({
        ok: false,
        error: err.message,
        code: err.code,
        ...(err.basket ? { basket: err.basket } : {}),
      });
    }
    throw err;
  }
}

export function registerUserStateAndTelemetryRoutes(router, deps) {
  router.get('/wardrobe/benchmarks', handleWardrobeBenchmarks);
  router.get('/body-shapes', handleBodyShapes);
  router.post('/telemetry/events', (req, res) =>
    handleTelemetryEvents(req, res, deps.checkDistributedRateLimit)
  );
  router.get('/user/economy', deps.requireStrictUserAuth, async (req, res) => {
    const state = await getUserEconomyState(db, req.user.id);
    res.json({ ok: true, state, economy: state });
  });
  router.put('/user/economy', deps.requireStrictUserAuth, handlePutUserEconomy);
  router.post('/user/economy/tx', deps.requireStrictUserAuth, handlePostUserEconomyTx);
  router.get('/laundry-basket', deps.requireStrictUserAuth, (req, res) =>
    handleGetLaundryBasket(req, res, deps.resolveAuthorizedClosets)
  );
  router.put(
    '/laundry-basket',
    deps.requireStrictUserAuth,
    deps.requirePermission('closet:write', '세탁 바구니를 수정할 권한이 없습니다.'),
    (req, res) => handlePutLaundryBasket(req, res, deps)
  );
}
