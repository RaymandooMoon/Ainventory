/**
 * server/routes/authAccountProfileRoutes.js
 * ---------------------------------------------------------------------------
 * Authenticated password change, server profile config, permanent account
 * erasure (PIPA/App Store), closet setup, and profile setup routes.
 *
 * Autonomous runner policy: BLOCKED (^server/routes/(?:auth|admin|maps|newsletter)[A-Za-z0-9_-]*\.js$).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNT_CHANGED, matchesMember } from '../../src/shared/memberConfirmation.js';
import db, {
  OUTBOX_DIR,
  getServerProfileConfig,
  hashPassword,
  isValidHandednessInput,
  normalizeHandednessConfig,
  saveServerProfileConfig,
  storage,
  verifyPassword,
} from '../db.js';
import {
  buildWishlistClosetKey,
  settleSharedClosetsForDeletedMember,
} from '../closetService.js';
import { SITE_DEMO_ROLE_CODE, getAdminContactEmail, hasPermission } from '../rbac.js';
import {
  generateStatisticalWardrobeForUser,
  normalizeAgeGroupKey,
  normalizeBodyShapeKey,
} from '../wardrobeStatsAndGenerator.js';
import { parseOnboardingStepsJson } from '../../src/shared/onboardingStarterCapsule.js';
import {
  formatBodyLimitMessage,
  validateBodyMeasurementInput,
} from '../../src/shared/bodyLimits.js';
import { forgetVtonTelemetryUser } from '../vtonTelemetryService.js';
import { revokeStoredAppleTokenForUser } from '../appleTokenRevocation.js';
import { retainPaymentOrdersOnAccountErasure } from '../authenticity/paymentOrderRetention.js';
import {
  ONBOARDING_DEMO_CLOSET,
  ONBOARDING_DEMO_USERNAME,
  ensureFreshOnboardingDemoAccount,
  ONBOARDING_DEMO_VISITOR_TTL_MS,
  isOnboardingDemoVisitor,
  listExpiredOnboardingDemoVisitors,
} from '../onboardingDemoAccount.js';
import { sessionTokenLookupKeys } from '../sessionTokenStore.js';
import { ensureChildProfilesTable } from '../childProfileService.js';
import { preserveWearCreditsBeforePurge } from '../calendarStatsService.js';
import { deleteGarmentLifeEventsForClosets } from '../garmentLifeEventService.js';
import {
  collectUserVtonCacheKeys,
  purgeInvitationsAddressedToUser,
} from '../accountErasureHelpers.js';
import {
  buildPendingStorageKeys,
  enqueuePendingStorageDeletions,
  ensurePendingStorageDeletionsTable,
  processPendingStorageDeletionKeys,
} from '../pendingStorageDeletionService.js';
import { resolveVtonCacheOwnerPrefix } from '../vtonService.js';
import { revokeAllMcpOAuthForUser } from '../mcpRemoteServer.js';

const CLOSET_PURGE_TABLES = ['garments', 'outfits', 'wear_logs', 'shopping_checks', 'packing_lists'];

const PIPA_OPTIONAL_USER_TABLES = [
  'capture_proof_challenges',
  'user_skill_allocations',
  'user_progression_events',
  'user_progression',
  'user_ai_credentials',
  'openrouter_pkce_states',
  'ai_credit_ledger',
  'closet_ai_messages',
  'closet_ai_sessions',
  'mcp_oauth_codes',
  'mcp_oauth_tokens',
  'mcp_oauth_revoked_families',
  'authenticity_credit_ledger',
  'authenticity_submissions',
  'user_economy_transactions',
  'user_economy_state',
  'api_idempotency_keys',
  'push_subscriptions',
  'notification_prefs',
  'pickup_requests',
  'pickup_consent',
];

/**
 * Runs an optional table DELETE/UPDATE inside a nested transaction (PostgreSQL SAVEPOINT)
 * so missing optional tables (42P01 / "no such table") never abort the outer transaction,
 * while genuine schema/column errors (e.g. 42703) propagate loudly.
 */
export async function deleteOptionalUserTableRow(dbConn, sql, ...params) {
  try {
    const execute = () => dbConn.prepare(sql).run(...params);
    if (typeof dbConn.transaction === 'function') {
      await dbConn.transaction(execute);
    } else {
      await execute();
    }
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code === '42P01' || /no such table/i.test(msg)) return;
    throw err;
  }
}

function validatePasswordChangeInput(body, limits) {
  const { currentPassword, newPassword } = body || {};
  if (typeof currentPassword !== 'string' || currentPassword.length === 0 || currentPassword.length > limits.MAX_PASSWORD_LEN) {
    return { ok: false, status: 400, body: { error: '현재 비밀번호를 입력해 주세요.', code: 'INVALID_CURRENT_PASSWORD' } };
  }
  if (typeof newPassword !== 'string' || newPassword.length < limits.MIN_PASSWORD_LEN || newPassword.length > limits.MAX_PASSWORD_LEN) {
    return {
      ok: false,
      status: 400,
      body: {
        error: `새 비밀번호는 ${limits.MIN_PASSWORD_LEN}자 이상 ${limits.MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
        code: 'INVALID_NEW_PASSWORD',
      },
    };
  }
  if (newPassword === currentPassword) {
    return { ok: false, status: 400, body: { error: '새 비밀번호는 현재 비밀번호와 다르게 설정해 주세요.', code: 'SAME_PASSWORD' } };
  }
  return { ok: true, currentPassword, newPassword };
}

async function handleChangePassword(req, res, deps) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.user?.isSiteDemo || String(req.user?.username || '').toLowerCase() === 'site_demo') {
    return res.status(403).json({
      error: '사이트 데모 계정은 비밀번호를 변경할 수 없습니다.',
      code: 'PERMISSION_DENIED',
      requiredPermission: 'profile:write',
    });
  }
  const rateKey = `pwchange:${req.ip || 'local'}:${req.user.id}`;
  const blocked = deps.peekRateLimitBlocked(rateKey, deps.limits.MAX_AUTH_ATTEMPTS_PER_WINDOW);
  if (blocked.blocked) {
    return res.status(429).json({
      error: `비밀번호 변경 시도가 너무 많습니다. ${blocked.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: blocked.retryAfterSec,
    });
  }
  const validated = validatePasswordChangeInput(req.body, deps.limits);
  if (!validated.ok) return res.status(validated.status).json(validated.body);

  const userRow = await db.prepare('SELECT id, username, password_hash, role FROM users WHERE id = ?').get(req.user.id);
  if (!userRow) return res.status(404).json({ error: '계정 정보를 찾을 수 없습니다.', code: 'USER_NOT_FOUND' });

  if (!verifyPassword(validated.currentPassword, userRow.password_hash)) {
    const failRate = deps.checkRateLimit(rateKey, deps.limits.MAX_AUTH_ATTEMPTS_PER_WINDOW);
    if (!failRate.allowed) {
      return res.status(429).json({
        error: `비밀번호 변경 시도가 너무 많습니다. ${failRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: failRate.retryAfterSec,
      });
    }
    return res.status(401).json({ error: '현재 비밀번호가 일치하지 않습니다.', code: 'INVALID_CURRENT_PASSWORD' });
  }

  const nextHash = hashPassword(validated.newPassword);
  const mcpRevoked = await db.transaction(async (tx) => {
    const conn = tx || db;
    const current = await conn
      .prepare(`SELECT password_hash FROM users WHERE id = ?${db.dialect === 'postgres' ? ' FOR UPDATE' : ''}`)
      .get(userRow.id);
    // Another change finished after the check above; the password typed here is no longer the current one.
    if (!current || current.password_hash !== userRow.password_hash) return null;
    await conn.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userRow.id);
    await conn.prepare('DELETE FROM sessions WHERE user_id = ?').run(userRow.id);
    return revokeAllMcpOAuthForUser(conn, userRow.id);
  });
  if (mcpRevoked === null) {
    return res.status(401).json({ error: '현재 비밀번호가 일치하지 않습니다.', code: 'INVALID_CURRENT_PASSWORD' });
  }
  deps.rateBuckets.delete(rateKey);
  const mcpAppsRevoked = Boolean(mcpRevoked?.hadConnectedApps);
  const nextToken = await deps.issueUserSession(req, res, userRow, { checkedPasswordHash: nextHash });
  const nextRef = typeof deps.sessionRef === 'function' ? deps.sessionRef(nextToken) : null;
  return res.json({
    ok: true,
    token: nextToken,
    ...(nextRef ? { sessionRef: nextRef } : {}),
    sessionsRevoked: true,
    mcpAppsRevoked,
    message: mcpAppsRevoked
      ? '비밀번호를 변경했어요. 다른 기기는 로그아웃되었고, 연결한 외부 AI 앱도 다시 연결해야 해요.'
      : '비밀번호를 변경했어요. 다른 기기는 로그아웃되었어요.',
  });
}

function resolveEffectiveProfileUserId(req) {
  return req.user && !req.isSampleGuest && !req.isSampleDemo && req.user.id > 0 ? req.user.id : null;
}

function guardProfileConfigWrite(req, res, next) {
  if (req.user?.role === SITE_DEMO_ROLE_CODE && !hasPermission(req.user, 'profile:write')) {
    return res.status(403).json({
      error: '사이트 데모 권한에서는 서버 프로필 설정을 변경할 수 없습니다.',
      code: 'PERMISSION_DENIED',
      requiredPermission: 'profile:write',
      role: req.user.role,
    });
  }
  return next();
}

async function handleGetProfileConfig(req, res, deps) {
  const readRate = deps.checkRateLimit(
    `profilecfg:read:${req.user?.id || req.ip || 'local'}`,
    deps.limits.MAX_ANALYTICS_READS_PER_WINDOW
  );
  if (!readRate.allowed) {
    return res.status(429).json({
      error: `프로필 설정 조회 요청이 너무 많습니다. ${readRate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: readRate.retryAfterSec,
    });
  }
  const userId = resolveEffectiveProfileUserId(req);
  const rawProfileKey = req.headers['x-profile-key'] || req.query?.profileKey || null;
  const config = await getServerProfileConfig({ userId, profileKey: rawProfileKey });
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json({ ok: true, config });
}

async function handleSaveProfileConfig(req, res, deps) {
  const writeRate = deps.checkRateLimit(
    `profilecfg:write:${req.user?.id || req.ip || 'local'}`,
    deps.limits.MAX_GARMENT_WRITES_PER_WINDOW
  );
  if (!writeRate.allowed) {
    return res.status(429).json({
      error: `프로필 설정 저장 요청이 너무 많습니다. ${writeRate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: writeRate.retryAfterSec,
    });
  }
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: '유효한 JSON 요청 본문이 필요합니다.' });
  }
  const rawHandedness = body.handedness ?? body.dominantHand ?? body.dominant_hand;
  if (rawHandedness === undefined || rawHandedness === null || rawHandedness === '') {
    return res.status(400).json({ error: "손잡이 설정(handedness: 'right' | 'left') 값이 필요합니다." });
  }
  if (!isValidHandednessInput(rawHandedness)) {
    return res.status(400).json({ error: "유효하지 않은 손잡이(handedness) 설정입니다. ('right' 또는 'left'만 허용)" });
  }
  const userId = resolveEffectiveProfileUserId(req);
  if (body.expectedMemberId !== undefined && !matchesMember(body.expectedMemberId, userId)) {
    return res.status(409).json(ACCOUNT_CHANGED);
  }
  const rawProfileKey = req.headers['x-profile-key'] || body.profileKey || body.profile_key || null;
  const config = await saveServerProfileConfig({ userId, profileKey: rawProfileKey, handedness: rawHandedness });
  if (!config) return res.status(401).json({ error: '로그인이 필요합니다.', code: 'AUTH_REQUIRED' });
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json({ ok: true, config });
}

async function checkIsDedicatedCloset(closetKey, userId) {
  const isCandidate = Boolean(closetKey) && closetKey !== 'husband' && closetKey !== 'wife' && closetKey !== 'sample';
  if (!isCandidate) return false;
  const [closetRow, otherDefaultUsers] = await Promise.all([
    db.prepare('SELECT id, closet_type, created_by_user_id FROM closets WHERE closet_key = ?').get(closetKey),
    db.prepare('SELECT COUNT(*) AS cnt FROM users WHERE default_closet = ? AND id != ?').get(closetKey, userId),
  ]);
  if (Number(otherDefaultUsers?.cnt || 0) > 0) return false;
  if (!closetRow) return true;

  const otherMembers = await db
    .prepare('SELECT COUNT(*) AS cnt FROM closet_members WHERE closet_id = ? AND user_id != ?')
    .get(closetRow.id, userId);
  const isPersonalOwned =
    closetRow.closet_type === 'personal' &&
    (!closetRow.created_by_user_id || Number(closetRow.created_by_user_id) === userId);
  return isPersonalOwned && Number(otherMembers?.cnt || 0) === 0;
}

async function collectClosetUploadUrls(closetsToPurge) {
  const txUploads = new Set();
  for (const purgeKey of closetsToPurge) {
    const userGarments = await db
      .prepare('SELECT image_url, back_image_url, original_front_url, receipt_image_url FROM garments WHERE closet_owner = ?')
      .all(purgeKey);
    const userChecks = await db.prepare('SELECT image_url FROM shopping_checks WHERE closet_owner = ?').all(purgeKey);
    for (const g of userGarments) {
      for (const u of [g.image_url, g.back_image_url, g.original_front_url, g.receipt_image_url]) {
        if (u && String(u).startsWith('/uploads/')) txUploads.add(u);
      }
    }
    for (const c of userChecks) {
      if (c.image_url && String(c.image_url).startsWith('/uploads/')) txUploads.add(c.image_url);
    }
  }
  return Array.from(txUploads);
}

const ACCOUNT_PURGE_RETRY_DELAYS_MS = [50, 150];
const ACCOUNT_BUSY_ERROR_MESSAGE = '계정 정보가 바뀌고 있어요. 잠시 후 다시 시도해 주세요.';

function createAccountBusyError() {
  return Object.assign(new Error(ACCOUNT_BUSY_ERROR_MESSAGE), {
    status: 409,
    code: 'ACCOUNT_BUSY',
  });
}

function isRetryableAccountPurgeError(err) {
  const code = String(err?.code || '');
  return code === '40P01' || code === '40001' || code === 'ACCOUNT_BUSY';
}

async function runAccountPurgeWithRetry(runAttempt) {
  for (let attempt = 0; attempt <= ACCOUNT_PURGE_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await runAttempt();
    } catch (err) {
      if (!isRetryableAccountPurgeError(err)) throw err;
      if (attempt < ACCOUNT_PURGE_RETRY_DELAYS_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, ACCOUNT_PURGE_RETRY_DELAYS_MS[attempt]));
        continue;
      }
      throw createAccountBusyError();
    }
  }
  throw createAccountBusyError();
}

function requireConfirmedMember(expectedMemberId, userId) {
  if (!matchesMember(expectedMemberId, userId)) {
    throw Object.assign(new Error(ACCOUNT_CHANGED.error), { code: ACCOUNT_CHANGED.code });
  }
}

async function purgeAccountTransactional(
  userId, closetKey, wishlistKey, userEmail, sanitizeOwnerPrefix, expectedMemberId
) {
  return db.transaction(async () => {
    // Lock order: closets -> users -> members -> garments.
    const isPostgres = db?.dialect === 'postgres';
    const cleanDefaultCloset = String(closetKey || '').trim();
    const lockClosetsSql = cleanDefaultCloset
      ? `SELECT id, closet_key, closet_type FROM closets
         WHERE closet_key = ?
            OR (closet_type = 'shared' AND id IN (SELECT closet_id FROM closet_members WHERE user_id = ?))
         ORDER BY id ASC${isPostgres ? ' FOR UPDATE' : ''}`
      : `SELECT id, closet_key, closet_type FROM closets
         WHERE closet_type = 'shared' AND id IN (SELECT closet_id FROM closet_members WHERE user_id = ?)
         ORDER BY id ASC${isPostgres ? ' FOR UPDATE' : ''}`;
    const lockedClosetRows = await db
      .prepare(lockClosetsSql)
      .all(...(cleanDefaultCloset ? [cleanDefaultCloset, userId] : [userId]));
    const lockedClosetIds = new Set(
      (lockedClosetRows || [])
        .map((r) => Number(r.id))
        .filter((id) => Number.isInteger(id) && id > 0)
    );

    const lockedUser = await db
      .prepare(`SELECT id FROM users WHERE id = ?${isPostgres ? ' FOR UPDATE' : ''}`)
      .get(userId);
    requireConfirmedMember(expectedMemberId, lockedUser?.id);

    const currentSharedClosets = await db
      .prepare(
        `SELECT c.id
         FROM closets c
         JOIN closet_members cm ON cm.closet_id = c.id
         WHERE cm.user_id = ? AND c.closet_type = 'shared'
         ORDER BY c.id ASC`
      )
      .all(userId);
    if ((currentSharedClosets || []).some((r) => !lockedClosetIds.has(Number(r.id)))) {
      throw createAccountBusyError();
    }

    const dedicated = await checkIsDedicatedCloset(closetKey, userId);
    const baseClosetsToPurge = [...(dedicated ? [closetKey] : []), ...(wishlistKey ? [wishlistKey] : [])];
    const { emptiedClosetKeys } = await settleSharedClosetsForDeletedMember(db, {
      userId,
      skipClosetKeys: baseClosetsToPurge,
      lockedClosetIds,
    });
    const closetsToPurge = Array.from(new Set([...baseClosetsToPurge, ...emptiedClosetKeys]));
    const uploadUrlsToCleanup = await collectClosetUploadUrls(closetsToPurge);

    await deleteGarmentLifeEventsForClosets(db, closetsToPurge);
    await preserveWearCreditsBeforePurge(db, closetsToPurge);
    for (const purgeKey of closetsToPurge) {
      for (const table of CLOSET_PURGE_TABLES) {
        await db.prepare(`DELETE FROM ${table} WHERE closet_owner = ?`).run(purgeKey);
      }
      await deleteOptionalUserTableRow(db, 'DELETE FROM laundry_basket_items WHERE closet_owner = ?', purgeKey);
      await deleteOptionalUserTableRow(db, 'DELETE FROM closet_laundry_meta WHERE closet_owner = ?', purgeKey);
      await deleteOptionalUserTableRow(db, 'DELETE FROM daily_outfit_director_cache WHERE closet_owner = ?', purgeKey);
    }
    await deleteOptionalUserTableRow(
      db,
      'DELETE FROM garment_life_events WHERE created_by_user_id = ?',
      userId
    );
    await deleteOptionalUserTableRow(db, 'UPDATE laundry_basket_items SET updated_by_user_id = NULL WHERE updated_by_user_id = ?', userId);
    await db.prepare('DELETE FROM closet_invitations WHERE inviter_user_id = ?').run(userId);
    await purgeInvitationsAddressedToUser(userId, userEmail);
    for (const emptiedKey of emptiedClosetKeys) {
      await db
        .prepare(
          "DELETE FROM closet_invitations WHERE closet_id IN (SELECT id FROM closets WHERE closet_key = ? AND closet_type = 'shared')"
        )
        .run(emptiedKey);
    }
    await db.prepare('DELETE FROM closet_members WHERE user_id = ?').run(userId);
    if (wishlistKey) await db.prepare('DELETE FROM closets WHERE closet_key = ?').run(wishlistKey);
    if (dedicated) {
      await db.prepare("DELETE FROM closets WHERE closet_key = ? AND closet_type = 'personal'").run(closetKey);
    }
    for (const emptiedKey of emptiedClosetKeys) {
      await db
        .prepare("DELETE FROM closets WHERE closet_key = ? AND closet_type = 'shared'")
        .run(emptiedKey);
    }
    await deleteOptionalUserTableRow(
      db,
      'DELETE FROM pickup_partner_test_jobs WHERE request_id IN (SELECT id FROM pickup_requests WHERE user_id = ?)',
      userId
    );
    // Retain paid authenticity orders and flag unfinished checks before deleting authenticity_submissions.
    await retainPaymentOrdersOnAccountErasure(
      (sql, ...params) => deleteOptionalUserTableRow(db, sql, ...params),
      userId,
      new Date().toISOString(),
      { isPostgres }
    );
    for (const table of PIPA_OPTIONAL_USER_TABLES) {
      await deleteOptionalUserTableRow(db, `DELETE FROM ${table} WHERE user_id = ?`, userId);
    }
    await deleteOptionalUserTableRow(db, 'DELETE FROM child_profiles WHERE parent_user_id = ?', userId);
    const vtonCacheKeysToCleanup = await collectUserVtonCacheKeys(userId);
    const feedbackFileKeysToCleanup = await purgeExtendedComplianceTables(userId, userEmail);
    const userVtonOwnerPrefix = resolveVtonCacheOwnerPrefix(userId);
    // DB 커밋과 같은 트랜잭션에 삭제할 저장소 키만 기록해 파일 정리가 유실되지 않게 한다.
    const storageKeysToDelete = buildPendingStorageKeys({
      uploadUrls: uploadUrlsToCleanup,
      feedbackFileKeys: feedbackFileKeysToCleanup,
      vtonCacheKeys: vtonCacheKeysToCleanup,
      vtonOwnerPrefix: dedicated ? sanitizeOwnerPrefix(closetKey) : null,
      vtonOwnerPrefixes: [
        ...(userVtonOwnerPrefix ? [userVtonOwnerPrefix] : []),
        ...emptiedClosetKeys.map((key) => sanitizeOwnerPrefix(key)),
      ],
    });
    await enqueuePendingStorageDeletions(db, storageKeysToDelete, new Date().toISOString());
    await db.prepare('DELETE FROM user_identities WHERE user_id = ?').run(userId);
    await db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(userId);
    await db.prepare('DELETE FROM user_permission_overrides WHERE user_id = ?').run(userId);
    await db.prepare('DELETE FROM profile_configs WHERE user_id = ?').run(userId);
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    // Codes belong to the email address: remove them before it can be used to join again.
    const cleanEmail = String(userEmail || '').trim().toLowerCase();
    if (cleanEmail) {
      await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run(cleanEmail);
      await db.prepare('DELETE FROM password_reset_tokens WHERE email = ?').run(cleanEmail);
    }
    await db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    return {
      isDedicatedCloset: dedicated,
      storageKeysToDelete,
    };
  });
}

async function collectFeedbackAttachmentKeys(userId, cleanEmail) {
  const keys = new Set();
  try {
    const rows = await db.transaction(() =>
      db
        .prepare(
          `SELECT screenshot_key, attachment_keys_json FROM cbt_feedback_reports
           WHERE user_id = ? OR (? != '' AND lower(user_email) = ?)`
        )
        .all(userId, cleanEmail, cleanEmail)
    );
    for (const row of rows || []) {
      if (row?.screenshot_key) keys.add(String(row.screenshot_key));
      if (row?.attachment_keys_json) {
        try {
          const parsed = JSON.parse(String(row.attachment_keys_json));
          if (Array.isArray(parsed)) {
            for (const k of parsed) if (k) keys.add(String(k));
          }
        } catch {
          // ignore malformed attachment JSON
        }
      }
    }
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code !== '42P01' && !/no such table/i.test(msg)) throw err;
  }
  return Array.from(keys);
}

async function purgeExtendedComplianceTables(userId, userEmail) {
  const nowIso = new Date().toISOString();
  const cleanEmail = String(userEmail || '').trim().toLowerCase();
  const strUserId = String(userId);
  await deleteOptionalUserTableRow(
    db,
    `UPDATE payment_events SET payload_json = NULL, user_id = NULL
     WHERE user_id = ? OR order_id IN (SELECT order_id FROM subscriptions WHERE user_id = ?)`,
    userId,
    userId
  );
  await deleteOptionalUserTableRow(
    db,
    `DELETE FROM subscriptions WHERE user_id = ? AND status = 'pending'
       AND NOT EXISTS (SELECT 1 FROM payment_events p WHERE p.order_id = subscriptions.order_id)`,
    userId
  );
  await deleteOptionalUserTableRow(
    db,
    `UPDATE subscriptions SET provider_customer_id = NULL,
       status = CASE WHEN status = 'active' THEN 'canceled' ELSE status END,
       canceled_at = COALESCE(canceled_at, ?), updated_at = ? WHERE user_id = ?`,
    nowIso,
    nowIso,
    userId
  );
  await deleteOptionalUserTableRow(db, 'DELETE FROM product_events WHERE user_id = ?', userId);
  await deleteOptionalUserTableRow(db, 'DELETE FROM member_return_weeks WHERE user_id = ?', userId);
  await deleteOptionalUserTableRow(db, 'DELETE FROM vton_jobs WHERE user_id = ?', userId);
  await deleteOptionalUserTableRow(db, 'DELETE FROM vision_start_allowances WHERE user_id = ?', userId);
  await deleteOptionalUserTableRow(db, 'DELETE FROM ai_usage_logs WHERE user_id = ?', strUserId);
  await deleteOptionalUserTableRow(db, 'DELETE FROM ai_quota_reservations WHERE user_id = ?', strUserId);
  const feedbackFileKeys = await collectFeedbackAttachmentKeys(strUserId, cleanEmail);
  // 피드백 트리아지 메모와 경로에도 회원 정보가 남지 않도록 함께 비운다.
  await deleteOptionalUserTableRow(
    db,
    `UPDATE cbt_feedback_reports
     SET user_id = NULL, user_email = NULL, user_display_name = NULL,
         screenshot_key = NULL, attachment_keys_json = NULL,
         device_info = NULL, diagnostics_json = NULL,
         triage_summary = NULL, triage_recommendation = NULL,
         triage_plan_json = NULL, founder_note = NULL, route = NULL,
         message = '[deleted]', updated_at = ?
     WHERE user_id = ? OR (? != '' AND lower(user_email) = ?)`,
    nowIso,
    strUserId,
    cleanEmail,
    cleanEmail
  );
  return feedbackFileKeys;
}

async function cleanupAccountOutboxAndTokens(userRow, userId, rateBuckets, sanitizeSafeSlug) {
  const candidateSlugs = new Set([sanitizeSafeSlug(userRow.username, '')]);
  if (userRow.email && String(userRow.email).includes('@')) {
    candidateSlugs.add(sanitizeSafeSlug(String(userRow.email).split('@')[0], ''));
  }
  const outboxRoot = path.resolve(OUTBOX_DIR);
  for (const slug of candidateSlugs) {
    if (!slug) continue;
    try {
      const outboxFile = path.resolve(outboxRoot, `${slug}-verify.html`);
      if (outboxFile.startsWith(`${outboxRoot}${path.sep}`) && fs.existsSync(outboxFile)) {
        fs.unlinkSync(outboxFile);
      }
    } catch {
      // ignore outbox unlink error
    }
  }
  if (userRow.email) {
    const cleanEmail = String(userRow.email).trim().toLowerCase();
    rateBuckets.delete(`preotp:${cleanEmail}`);
    rateBuckets.delete(`preotpfail:${cleanEmail}`);
    rateBuckets.delete(`pwreset:${cleanEmail}`);
  }
  rateBuckets.delete(`resend:${userId}`);
  rateBuckets.delete(`otpfail:${userId}`);
}

/**
 * Erases one account and everything it owns (the same steps as the user's own "delete my
 * account"). Shared by the delete endpoint and the onboarding demo visitor sweep.
 */
async function purgeUserAccountData(userRow, deps, expectedMemberId) {
  const userId = Number(userRow.id);
  // Child profiles may never have been created (feature flag off); make the purge's delete safe.
  await ensureChildProfilesTable(db);
  await ensurePendingStorageDeletionsTable(db);
  // Revoke Sign in with Apple before the identity row (and its stored token) is gone.
  const appleRevocation = await revokeStoredAppleTokenForUser(db, userId);

  const closetKey = userRow.default_closet;
  const { isDedicatedCloset, storageKeysToDelete } = await runAccountPurgeWithRetry(() =>
    purgeAccountTransactional(
      userId,
      closetKey,
      buildWishlistClosetKey(userId),
      userRow.email,
      deps.sanitizeOwnerPrefix,
      expectedMemberId
    )
  );
  // 커밋 직후 파일 삭제를 시도하고 실패한 키는 재시도 테이블에 남긴다.
  await processPendingStorageDeletionKeys(db, storageKeysToDelete, { storage });
  forgetVtonTelemetryUser(userId);
  await cleanupAccountOutboxAndTokens(userRow, userId, deps.rateBuckets, deps.sanitizeSafeSlug);
  return { isDedicatedCloset, closetKey, appleRevocation };
}

/**
 * Deletes per-visitor onboarding demo accounts older than 24 hours. Touches only rows that
 * listExpiredOnboardingDemoVisitors returns and isOnboardingDemoVisitor accepts again here,
 * so real members and the shared `onboarding_demo` account are never selected.
 * Returns how many accounts were deleted. Never throws.
 */
export async function purgeExpiredOnboardingDemoVisitors(deps, nowMs = Date.now()) {
  let deleted = 0;
  let rows = [];
  try {
    rows = await listExpiredOnboardingDemoVisitors(nowMs);
  } catch (err) {
    console.warn('[OnboardingDemo] Could not list expired visitor accounts:', err?.message || err);
    return 0;
  }
  const cutoffIso = new Date(nowMs - ONBOARDING_DEMO_VISITOR_TTL_MS).toISOString();
  for (const listed of rows) {
    try {
      // Read the row again right before deleting: it must still be an expired visitor with no
      // linked sign-in (something may have changed since the list was read).
      const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(listed.id);
      if (!row || !isOnboardingDemoVisitor(row) || row.username === ONBOARDING_DEMO_USERNAME) continue;
      if (!(String(row.created_at || '') < cutoffIso)) continue;
      const linked = await db.prepare('SELECT 1 AS x FROM user_identities WHERE user_id = ?').get(row.id);
      if (linked) continue;
      await purgeUserAccountData(row, deps, Number(listed.id));
      deleted += 1;
    } catch (err) {
      console.warn('[OnboardingDemo] Could not delete an expired visitor account:', err?.message || err);
    }
  }
  return deleted;
}

async function handleDeleteAccount(req, res, deps) {
  if (req.body?.confirmPermanentDelete !== true) {
    return res.status(400).json({
      error: '계정 영구 삭제를 위해 확인 플래그(confirmPermanentDelete: true)가 필요합니다.',
      code: 'CONFIRMATION_REQUIRED',
    });
  }
  const { expectedMemberId } = req.body;
  if (expectedMemberId === undefined) {
    const errorEn = 'To delete your account, update the app or visit https://ainvtry.com/account/delete.';
    return res.status(400).json({
      code: 'MEMBER_CONFIRMATION_REQUIRED',
      error: req.acceptsLanguages('en', 'ko') === 'ko'
        ? '계정을 삭제하려면 앱을 업데이트하거나 https://ainvtry.com/account/delete에서 로그인해 주세요.'
        : errorEn,
      errorEn,
    });
  }

  let purgeResult;
  try {
    // Check before demo reset or Apple revocation, then again under the transaction lock.
    const userId = req.user.id;
    requireConfirmedMember(expectedMemberId, userId);
    const userRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!userRow) return res.status(404).json({ error: '계정을 찾을 수 없습니다.' });
    if (userRow.username === 'admin' || userRow.username === 'husband' || userRow.username === 'wife') {
      return res.status(400).json({ error: '기본 시스템 데모 계정은 삭제할 수 없습니다.' });
    }
    if (userRow.username === ONBOARDING_DEMO_USERNAME) {
      return await resetSharedOnboardingDemoOnDelete(req, res, deps, userRow);
    }
    purgeResult = await purgeUserAccountData(userRow, deps, expectedMemberId);
  } catch (err) {
    if (err?.code === ACCOUNT_CHANGED.code) return res.status(409).json(ACCOUNT_CHANGED);
    if (err?.code === 'ACCOUNT_BUSY') {
      return res.status(409).json({
        ok: false,
        error: err.message,
        errorEn: 'Your account details are changing right now. Please try again in a moment.',
        code: 'ACCOUNT_BUSY',
      });
    }
    throw err;
  }
  const { isDedicatedCloset, closetKey, appleRevocation } = purgeResult;
  deps.clearSessionCookie(req, res);

  return res.json({
    ok: true,
    purged: true,
    deletedCloset: isDedicatedCloset ? closetKey : null,
    appleTokenRevoked: appleRevocation === 'revoked',
    timestamp: new Date().toISOString(),
  });
}

/**
 * The shared onboarding demo (owner decision 2026-12-21: block deleting it). Deleting it
 * would sign out every other visitor using it at the same moment. Instead the delete
 * button erases what this visitor added, resets the demo to step 1 and signs out only
 * this session — so an App Reviewer still sees the deletion flow complete.
 */
async function resetSharedOnboardingDemoOnDelete(req, res, deps, userRow) {
  const userId = Number(userRow.id);
  const closetKey = userRow.default_closet || ONBOARDING_DEMO_CLOSET;
  await ensureChildProfilesTable(db);
  await ensurePendingStorageDeletionsTable(db);
  const storageKeysToDelete = await db.transaction(async () => {
    requireConfirmedMember(req.body.expectedMemberId, userId);
    const uploadUrlsToCleanup = await collectClosetUploadUrls([closetKey]);
    const vtonCacheKeysToCleanup = await collectUserVtonCacheKeys(userId);
    await deleteGarmentLifeEventsForClosets(db, [closetKey]);
    for (const table of CLOSET_PURGE_TABLES) {
      await db.prepare(`DELETE FROM ${table} WHERE closet_owner = ?`).run(closetKey);
    }
    await deleteOptionalUserTableRow(db, 'DELETE FROM laundry_basket_items WHERE closet_owner = ?', closetKey);
    await deleteOptionalUserTableRow(db, 'DELETE FROM closet_laundry_meta WHERE closet_owner = ?', closetKey);
    await deleteOptionalUserTableRow(db, 'DELETE FROM daily_outfit_director_cache WHERE closet_owner = ?', closetKey);
    for (const table of PIPA_OPTIONAL_USER_TABLES) {
      await deleteOptionalUserTableRow(db, `DELETE FROM ${table} WHERE user_id = ?`, userId);
    }
    await deleteOptionalUserTableRow(db, 'DELETE FROM child_profiles WHERE parent_user_id = ?', userId);
    const userVtonOwnerPrefix = resolveVtonCacheOwnerPrefix(userId);
    const keys = buildPendingStorageKeys({
      uploadUrls: uploadUrlsToCleanup,
      vtonCacheKeys: vtonCacheKeysToCleanup,
      vtonOwnerPrefixes: userVtonOwnerPrefix ? [userVtonOwnerPrefix] : [],
    });
    await enqueuePendingStorageDeletions(db, keys, new Date().toISOString());
    return keys;
  });
  await ensureFreshOnboardingDemoAccount();
  if (req.token) {
    await db.prepare('DELETE FROM sessions WHERE token IN (?, ?)').run(...sessionTokenLookupKeys(req.token));
  }
  await processPendingStorageDeletionKeys(db, storageKeysToDelete, { storage });
  forgetVtonTelemetryUser(userId);
  deps.clearSessionCookie(req, res);
  return res.json({
    ok: true,
    purged: true,
    demoReset: true,
    deletedCloset: null,
    timestamp: new Date().toISOString(),
  });
}

async function handleClosetSetup(req, res, deps) {
  const closetName = String(req.body?.closet_name || req.body?.closetName || '').trim().slice(0, 80);
  const importStarter = req.body?.import_starter === true;
  if (!closetName) return res.status(400).json({ error: '옷장 이름을 입력해 주세요.' });
  if (importStarter && !hasPermission(req.user, 'closet:write')) {
    return res.status(403).json({
      error: '스타터 의류를 생성하려면 옷장 쓰기 권한이 필요합니다.',
      code: 'PERMISSION_DENIED',
      requiredPermission: 'closet:write',
      role: req.user?.role || 'guest',
      adminContactEmail: getAdminContactEmail(),
    });
  }

  const updated = await db.transaction(async () => {
    await db.prepare('UPDATE users SET closet_name = ? WHERE id = ?').run(closetName, req.user.id);
    const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (importStarter && u && deps.canWriteClosetOwner(req, u.default_closet)) {
      await generateStatisticalWardrobeForUser(db, u.default_closet, u);
    }
    return u;
  });
  return res.json({ ok: true, user: await deps.formatUserPayload(updated) });
}

function parseOptNum(v, min, max) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (Number.isNaN(n) || n <= 0) return null;
  return Number(Math.max(min, Math.min(max, n)).toFixed(1));
}

function validateStrictProfileInputs(req, body) {
  const rawHeightInput = body.height_cm ?? body.heightCm;
  if (req.path === '/auth/profile' && rawHeightInput === '') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_HEIGHT_CM',
      error: formatBodyLimitMessage('heightCm', 'ko'),
      errorEn: formatBodyLimitMessage('heightCm', 'en'),
    };
  }
  const heightCheck = validateBodyMeasurementInput('heightCm', rawHeightInput);
  if (!heightCheck.ok) {
    return {
      ok: false,
      status: 400,
      code: heightCheck.code,
      error: heightCheck.message,
      errorEn: heightCheck.messageEn,
    };
  }
  const weightCheck = validateBodyMeasurementInput('weightKg', body.weight_kg ?? body.weightKg);
  if (!weightCheck.ok) {
    return {
      ok: false,
      status: 400,
      code: weightCheck.code,
      error: weightCheck.message,
      errorEn: weightCheck.messageEn,
    };
  }
  const rawHandednessInput = body.handedness ?? body.dominantHand ?? body.dominant_hand;
  if (
    rawHandednessInput !== undefined &&
    rawHandednessInput !== null &&
    rawHandednessInput !== '' &&
    !isValidHandednessInput(rawHandednessInput)
  ) {
    return { ok: false, status: 400, error: "유효하지 않은 손잡이(handedness) 설정입니다. ('right' 또는 'left'만 허용)" };
  }
  return {
    ok: true,
    heightCm: heightCheck.value,
    weightKg: weightCheck.value,
    rawHandednessInput,
  };
}

function parseAndValidateProfileBody(req) {
  const body = req.body || {};
  const check = validateStrictProfileInputs(req, body);
  if (!check.ok) return check;

  const age = parseOptNum(body.age, 1, 110);
  const ageGroup =
    body.age_group || body.ageGroup
      ? normalizeAgeGroupKey(body.age_group || body.ageGroup, age)
      : age
        ? normalizeAgeGroupKey(null, age)
        : 'unspecified';
  const rawBodyShape = body.body_shape ?? body.bodyShape;
  return {
    ok: true,
    body,
    age,
    ageGroup,
    heightCm: check.heightCm,
    weightKg: check.weightKg,
    gender: String(body.gender || 'unspecified').trim().slice(0, 24),
    personalColor: String(body.personal_color || body.personalColor || 'autumn_warm').trim().slice(0, 40),
    skinToneHex: String(body.skin_tone_hex || body.skinToneHex || '#E2C6AE').trim().slice(0, 16),
    skinUndertoneLab:
      body.skin_undertone_lab || body.skinUndertoneLab
        ? JSON.stringify(body.skin_undertone_lab || body.skinUndertoneLab)
        : null,
    rawBodyShape,
    bodyShape: normalizeBodyShapeKey(rawBodyShape),
    bodyFatPct: parseOptNum(body.body_fat_pct ?? body.bodyFatPct, 4, 55),
    chestCm: parseOptNum(body.chest_cm ?? body.chestCm, 60, 150),
    waistCm: parseOptNum(body.waist_cm ?? body.waistCm, 48, 145),
    hipCm: parseOptNum(body.hip_cm ?? body.hipCm, 65, 150),
    headCm: parseOptNum(body.head_cm ?? body.headCm, 48, 66),
    rawHandednessInput: check.rawHandednessInput,
  };
}

function isMemberGenderLockedRow(prevRow) {
  return (
    Boolean(prevRow.gender_locked) &&
    prevRow.role !== 'admin' &&
    prevRow.role !== 'site_demo' &&
    prevRow.username !== 'husband' &&
    prevRow.username !== 'wife'
  );
}

function mergeNextProfileFields(prevRow, parsed) {
  const { body } = parsed;
  const requestedBinaryGender = body.gender === 'male' || body.gender === 'female' ? body.gender : null;
  const locked = isMemberGenderLockedRow(prevRow);
  if (locked && requestedBinaryGender && prevRow.gender && requestedBinaryGender !== String(prevRow.gender).toLowerCase()) {
    return { errorStatus: 403, error: '성별은 최초 확정 이후 변경할 수 없습니다.', code: 'GENDER_LOCKED' };
  }

  const nextSteps = { ...parseOnboardingStepsJson(prevRow.onboarding_steps_json) };
  if (body.personal_color || body.personalColor || body.skin_tone_hex || body.skinToneHex) {
    nextSteps.photo_capture = nextSteps.photo_capture || 'season';
  }
  if (parsed.heightCm !== null || parsed.weightKg !== null || parsed.rawBodyShape !== undefined) {
    nextSteps.identity_body = true;
  }
  const hasHand = parsed.rawHandednessInput !== undefined && parsed.rawHandednessInput !== null && parsed.rawHandednessInput !== '';

  return {
    nextAgeGroup:
      body.age_group || body.ageGroup || parsed.age !== null
        ? parsed.ageGroup
        : (prevRow.age_group ?? null),
    nextAge: parsed.age !== null ? Math.round(parsed.age) : (prevRow.age ?? null),
    nextHeightCm: parsed.heightCm ?? prevRow.height_cm ?? null,
    nextWeightKg: parsed.weightKg ?? prevRow.weight_kg ?? null,
    nextGender: locked
      ? prevRow.gender
      : body.gender !== undefined && body.gender !== null && String(body.gender).trim() !== ''
        ? parsed.gender
        : (prevRow.gender ?? null),
    nextPersonalColor:
      body.personal_color || body.personalColor
        ? parsed.personalColor
        : (prevRow.personal_color ?? null),
    nextSkinToneHex:
      body.skin_tone_hex || body.skinToneHex
        ? parsed.skinToneHex
        : (prevRow.skin_tone_hex ?? null),
    nextSkinLab: parsed.skinUndertoneLab ?? prevRow.skin_undertone_lab ?? null,
    nextBodyShape: parsed.rawBodyShape !== undefined ? parsed.bodyShape : (prevRow.body_shape ?? null),
    nextBodyFat: parsed.bodyFatPct ?? prevRow.body_fat_pct ?? null,
    nextChest: parsed.chestCm ?? prevRow.chest_cm ?? null,
    nextWaist: parsed.waistCm ?? prevRow.waist_cm ?? null,
    nextHip: parsed.hipCm ?? prevRow.hip_cm ?? null,
    nextHead: parsed.headCm ?? prevRow.head_cm ?? null,
    nextHandedness: hasHand
      ? normalizeHandednessConfig(parsed.rawHandednessInput, 'right')
      : normalizeHandednessConfig(prevRow.handedness, 'right'),
    nextStepsJson: JSON.stringify(nextSteps),
  };
}

async function updateProfileRow(userId, f) {
  await db
    .prepare(`
      UPDATE users
      SET age_group = ?, age = ?, height_cm = ?, weight_kg = ?, gender = ?,
          personal_color = ?, skin_tone_hex = ?, skin_undertone_lab = ?,
          body_shape = ?, body_fat_pct = ?, chest_cm = ?, waist_cm = ?,
          hip_cm = ?, head_cm = ?, handedness = ?, onboarding_steps_json = ?,
          profile_completed = 1
      WHERE id = ?
    `)
    .run(
      f.nextAgeGroup, f.nextAge, f.nextHeightCm, f.nextWeightKg, f.nextGender,
      f.nextPersonalColor, f.nextSkinToneHex, f.nextSkinLab, f.nextBodyShape,
      f.nextBodyFat, f.nextChest, f.nextWaist, f.nextHip, f.nextHead,
      f.nextHandedness, f.nextStepsJson, userId
    );
}

class WardrobeRegenConflictError extends Error {
  constructor() {
    super('정가품 검사가 진행 중인 옷이 있어 옷장을 다시 만들 수 없어요. 검사가 끝난 뒤 다시 시도해 주세요.');
    this.name = 'WardrobeRegenConflictError';
    this.status = 409;
    this.code = 'AUTHENTICITY_CHECK_IN_PROGRESS';
  }
}

async function hasActiveAuthenticityCheck(closetKey) {
  try {
    const active = await db
      .prepare(
        `SELECT 1 FROM authenticity_submissions
         WHERE garment_id IN (SELECT id FROM garments WHERE closet_owner = ?)
           AND status IN ('submitted', 'in_review', 'additional_photos_needed')
         LIMIT 1`
      )
      .get(closetKey);
    return Boolean(active);
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code !== '42P01' && !/no such table/i.test(msg)) throw err;
    return false;
  }
}

// Making the wardrobe again replaces everything in the closet, so it runs only in a closet
// that holds nothing of anyone else. The closet row stays locked until the transaction ends.
async function checkRegenClosetAllowed(closetKey, userId) {
  const lockClause = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
  const locked = await db
    .prepare(`SELECT id FROM closets WHERE closet_key = ?${lockClause}`)
    .get(closetKey);
  // Without a closet row there is nothing to lock, so the check could not be relied on.
  const dedicated = Boolean(locked) && (await checkIsDedicatedCloset(closetKey, userId));
  const othersGarments = dedicated
    ? await db
        .prepare(
          'SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ? AND owner_user_id IS NOT NULL AND owner_user_id != ?'
        )
        .get(closetKey, userId)
    : null;
  if (dedicated && Number(othersGarments?.cnt || 0) === 0) return null;
  return {
    errorStatus: 409,
    code: 'CLOSET_NOT_DEDICATED',
    error: '함께 쓰는 옷장은 새로 만들 수 없어요. 옷장과 프로필은 바꾸지 않았어요.',
  };
}

async function updateProfileTransactional(req, parsed, regenerateWardrobe, canWriteClosetOwner) {
  try {
    return await db.transaction(async () => {
      const isPostgres = db?.dialect === 'postgres';
      const ownedUploadsToRemove = [];
      // Same lock order as deleting an account: closets -> users -> garments.
      let lockedClosetKey = null;
      if (regenerateWardrobe && isPostgres) {
        const before = await db.prepare('SELECT default_closet FROM users WHERE id = ?').get(req.user.id);
        lockedClosetKey = before?.default_closet || null;
        if (lockedClosetKey) {
          await db.prepare('SELECT id FROM closets WHERE closet_key = ? FOR UPDATE').get(lockedClosetKey);
        }
      }
      // A save from another device has to finish first.
      const userLockSql = isPostgres
        ? 'SELECT * FROM users WHERE id = ? FOR UPDATE'
        : 'SELECT * FROM users WHERE id = ?';
      const prevRow = await db.prepare(userLockSql).get(req.user.id);
      if (!prevRow) return { errorStatus: 401, error: '로그인이 필요합니다.', code: 'AUTH_REQUIRED' };
      const { expectedMemberId } = parsed.body;
      if (expectedMemberId !== undefined && !matchesMember(expectedMemberId, prevRow.id)) {
        return { errorStatus: 409, ...ACCOUNT_CHANGED };
      }
      const merged = mergeNextProfileFields(prevRow, parsed);
      if (merged.errorStatus) return merged;

      const closetKey = prevRow.default_closet;
      const willRegenerate =
        regenerateWardrobe && closetKey && closetKey !== 'sample' && canWriteClosetOwner(req, closetKey);
      if (willRegenerate && isPostgres && closetKey !== lockedClosetKey) {
        return {
          errorStatus: 409,
          code: 'CLOSET_CHANGED',
          error: '그사이 옷장이 바뀌었어요. 다시 시도해 주세요.',
        };
      }
      if (willRegenerate) {
        const refused = await checkRegenClosetAllowed(closetKey, Number(req.user.id));
        if (refused) return refused;
        if (isPostgres) {
          await db
            .prepare('SELECT id FROM garments WHERE closet_owner = ? ORDER BY id ASC FOR UPDATE')
            .all(closetKey);
        }
        if (await hasActiveAuthenticityCheck(closetKey)) {
          throw new WardrobeRegenConflictError();
        }
      }

      await updateProfileRow(req.user.id, merged);
      await saveServerProfileConfig({
        userId: req.user.id,
        profileKey: req.headers['x-profile-key'] || parsed.body.profileKey || null,
        handedness: merged.nextHandedness,
        skipUsersUpdate: true,
      });

      const userAfter = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      const nextClosetKey = userAfter.default_closet;
      let generated = null;
      if (willRegenerate && nextClosetKey === closetKey) {
        const garmentLockSql = isPostgres
          ? 'SELECT image_url, back_image_url, original_front_url, receipt_image_url FROM garments WHERE closet_owner = ? ORDER BY id ASC FOR UPDATE'
          : 'SELECT image_url, back_image_url, original_front_url, receipt_image_url FROM garments WHERE closet_owner = ?';
        const priorGarments = await db.prepare(garmentLockSql).all(nextClosetKey);
        // Re-check under the same users -> garments locks right before deleting garments.
        if (await hasActiveAuthenticityCheck(nextClosetKey)) {
          throw new WardrobeRegenConflictError();
        }
        for (const g of priorGarments) {
          for (const u of [g.image_url, g.back_image_url, g.original_front_url, g.receipt_image_url]) {
            if (u && String(u).startsWith('/uploads/') && !ownedUploadsToRemove.includes(u)) {
              ownedUploadsToRemove.push(u);
            }
          }
        }
        await deleteGarmentLifeEventsForClosets(db, [nextClosetKey]);
        await db.prepare('DELETE FROM garments WHERE closet_owner = ?').run(nextClosetKey);
        generated = await generateStatisticalWardrobeForUser(db, nextClosetKey, userAfter);
      }
      return { updated: userAfter, generatedWardrobe: generated, ownedUploadsToRemove };
    });
  } catch (err) {
    if (err instanceof WardrobeRegenConflictError) {
      return {
        errorStatus: err.status,
        code: err.code,
        error: err.message,
      };
    }
    throw err;
  }
}

function checkWardrobeRegenGuard(req, deps) {
  if (!hasPermission(req.user, 'closet:write')) {
    return {
      ok: false,
      status: 403,
      body: {
        error: '옷장을 재생성하려면 옷장 쓰기 권한이 필요합니다.',
        code: 'PERMISSION_DENIED',
        requiredPermission: 'closet:write',
        role: req.user?.role || 'guest',
        adminContactEmail: getAdminContactEmail(),
      },
    };
  }
  const regenRate = deps.checkRateLimit(`regen:${req.user?.id || req.ip || 'local'}`, deps.limits.MAX_WARDROBE_REGEN_PER_WINDOW);
  if (!regenRate.allowed) {
    return {
      ok: false,
      status: 429,
      body: {
        error: `옷장 재생성 요청이 너무 많습니다. ${regenRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: regenRate.retryAfterSec,
      },
    };
  }
  return { ok: true };
}

async function handleProfileSetup(req, res, deps) {
  const body = req.body || {};
  const regenerateWardrobe = body.regenerate_wardrobe === true || body.regenerateWardrobe === true;
  if (regenerateWardrobe) {
    const guard = checkWardrobeRegenGuard(req, deps);
    if (!guard.ok) return res.status(guard.status).json(guard.body);
    if (body.expectedMemberId === undefined) {
      return res.status(400).json({
        code: 'MEMBER_CONFIRMATION_REQUIRED',
        error: req.acceptsLanguages('en', 'ko') === 'ko'
          ? '옷장을 다시 만들려면 앱을 업데이트해 주세요.'
          : 'Update the app to rebuild your wardrobe.',
      });
    }
  }

  const parsed = parseAndValidateProfileBody(req);
  if (!parsed.ok) {
    return res.status(parsed.status).json({
      error: parsed.error,
      ...(parsed.errorEn ? { errorEn: parsed.errorEn } : {}),
      ...(parsed.code ? { code: parsed.code } : {}),
    });
  }

  const txResult = await updateProfileTransactional(req, parsed, regenerateWardrobe, deps.canWriteClosetOwner);
  if (txResult.errorStatus) {
    const { errorStatus, error, errorEn, code } = txResult;
    return res.status(errorStatus).json({ ok: false, error, errorEn, code });
  }
  for (const url of txResult.ownedUploadsToRemove || []) {
    await deps.unlinkUploadIfUnreferenced(url);
  }
  return res.json({
    ok: true,
    user: await deps.formatUserPayload(txResult.updated),
    generatedWardrobe: txResult.generatedWardrobe,
  });
}

export function registerAuthAccountProfileRoutes(router, deps) {
  const pwMiddleware = [
    deps.requireStrictUserAuth,
    deps.requirePermission('profile:write', '사이트 데모 계정은 비밀번호를 변경할 수 없습니다.'),
  ];
  router.post('/auth/password', ...pwMiddleware, (req, res) => handleChangePassword(req, res, deps));
  router.put('/auth/password', ...pwMiddleware, (req, res) => handleChangePassword(req, res, deps));

  router.get('/profile/config', (req, res) => handleGetProfileConfig(req, res, deps));
  router.put('/profile/config', guardProfileConfigWrite, (req, res) => handleSaveProfileConfig(req, res, deps));
  router.post('/profile/config', guardProfileConfigWrite, (req, res) => handleSaveProfileConfig(req, res, deps));
  router.patch('/profile/config', guardProfileConfigWrite, (req, res) => handleSaveProfileConfig(req, res, deps));

  router.delete(
    '/auth/account',
    deps.requireStrictUserAuth,
    deps.requirePermission('account:delete', '사이트 데모 계정은 삭제할 수 없습니다.'),
    (req, res) => handleDeleteAccount(req, res, deps)
  );
  router.post(
    '/auth/closet-setup',
    deps.requireStrictUserAuth,
    deps.requirePermission('profile:write'),
    (req, res) => handleClosetSetup(req, res, deps)
  );

  const profileMiddleware = [deps.requireStrictUserAuth, deps.requirePermission('profile:write')];
  router.post('/auth/profile-setup', ...profileMiddleware, (req, res) => handleProfileSetup(req, res, deps));
  router.post('/auth/profile', ...profileMiddleware, (req, res) => handleProfileSetup(req, res, deps));
}
