/**
 * server/aiQuotaService.js
 * ---------------------------------------------------------------------------
 * DB-backed rolling quota, tier-aware Free/Pro limits, automatic failure
 * refund, and usage telemetry service for paid AI endpoints (VTON synthesis,
 * garment vision analysis, onboarding photo vision).
 * Compatible with both SQLite (`node:sqlite` / `sql.js`) and PostgreSQL 16 via
 * `server/dbAdapter.js`.
 *
 * Concurrency & credit lifecycle guarantees:
 *   - Reserve (check + deduct) runs inside a single DB transaction. SQLite
 *     serializes via `BEGIN IMMEDIATE`; PostgreSQL additionally takes a
 *     per-(user, feature) `pg_advisory_xact_lock` so READ COMMITTED sessions
 *     cannot both read the same balance and double-deduct.
 *   - Optional `requestId` idempotency key: a retried request with the same key
 *     never deducts twice, and a refund for that key is applied exactly once.
 *   - Refunds are capped to the currently consumed units, so repeated or forged
 *     refunds can never mint negative usage (free credits).
 *   - `runWithAiQuota()` wraps reserve -> task -> refund-on-failure with a
 *     settle-once guard (no refund omission, no double refund).
 */

import crypto from 'node:crypto';
import { ensureVisionStartSchema, readStartAllowance } from './visionStartAllowance.js';
import { formatKstClock } from '../src/shared/kstDateTime.js';

export const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MONTHLY_QUOTA_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const PENDING_QUOTA_TTL_MS = 5 * 60 * 1000;
export const IDEMPOTENCY_REPLAY_WINDOW_MS = 10 * 60 * 1000;
export const MAX_IDEMPOTENCY_FREE_REPEATS = 2;
export const MAX_AI_QUOTA_REQUEST_ID_LEN = 128;
export const AI_USAGE_RETENTION_DAYS = 40;
export const AI_USAGE_RETENTION_MS = AI_USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const DEFAULT_FEATURE_LIMITS = Object.freeze({
  vton_synthesize: 25,
  garment_vision: 40,
  onboarding_vision: 10,
});

export const FREE_TIER_DAILY_LIMITS = Object.freeze({
  vton_synthesize: 3,
  garment_vision: 15,
  onboarding_vision: 10,
});

export const PRO_TIER_MONTHLY_LIMITS = Object.freeze({
  vton_synthesize: 60,
  garment_vision: 300,
  onboarding_vision: 30,
});

// Shared demo accounts (e.g. onboarding_demo): a fixed daily allowance so visitors can
// try AI fitting a few times without exhausting it for everyone at the free-tier cap.
export const DEMO_TIER_DAILY_LIMITS = Object.freeze({
  vton_synthesize: 20,
  garment_vision: 15,
  onboarding_vision: 10,
});

// Maximum no-picture or post-call-failure VTON runs refunded per member per day (rolling 24h).
export const MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY = 3;

const PRE_CALL_VTON_REFUSAL_REASONS = new Set([
  'ai_consent_withdrawn',
  'AI_CONSENT_REQUIRED',
  'empty_outfit',
  'vton_job_duplicate',
  'vton_job_not_queued',
  'auth_required_for_vton',
  'gemini_api_key_not_configured',
  'gemini_model_not_configured',
]);

/**
 * Returns true for VTON refusal reasons produced before any provider call is made.
 * Such refusals are always refunded and never count toward the daily refund cap.
 * @param {string | null | undefined} reason
 * @returns {boolean}
 */
export function isPreCallVtonRefusalReason(reason) {
  return PRE_CALL_VTON_REFUSAL_REASONS.has(String(reason || '').trim());
}

const FEATURE_ENV_KEYS = Object.freeze({
  vton_synthesize: 'CBT_DAILY_VTON_LIMIT',
  garment_vision: 'CBT_DAILY_VISION_LIMIT',
  onboarding_vision: 'CBT_DAILY_ONBOARDING_LIMIT',
});

const FREE_FEATURE_ENV_KEYS = Object.freeze({
  vton_synthesize: 'FREE_DAILY_VTON_LIMIT',
  garment_vision: 'FREE_DAILY_VISION_LIMIT',
  onboarding_vision: 'FREE_DAILY_ONBOARDING_LIMIT',
});

const PRO_FEATURE_ENV_KEYS = Object.freeze({
  vton_synthesize: 'PRO_MONTHLY_VTON_LIMIT',
  garment_vision: 'PRO_MONTHLY_VISION_LIMIT',
  onboarding_vision: 'PRO_MONTHLY_ONBOARDING_LIMIT',
});

/** @type {WeakSet<object>} */
const initializedDbs = new WeakSet();

function readPositiveIntEnv(envName) {
  if (!envName) return null;
  const raw = process.env[envName];
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return Math.floor(parsed);
  }
  return null;
}

export function resolveStartAllowanceTotal() {
  const total = readPositiveIntEnv('FREE_VISION_START_ALLOWANCE');
  return total !== null && total <= 2147483647 ? total : 40;
}

export function normalizeQuotaTier(rawTier) {
  const clean = String(rawTier || '').trim().toLowerCase();
  if (clean === 'pro' || clean === 'premium') return 'pro';
  if (clean === 'free') return 'free';
  if (clean === 'demo') return 'demo';
  return 'legacy';
}

/**
 * Resolves the configured 24-hour unit cap for a feature from environment variables.
 * Evaluates dynamically so runtime/test env overrides take effect immediately.
 * @param {string} feature
 * @returns {number}
 */
export function resolveDailyQuotaLimit(feature) {
  const key = String(feature || '').trim();
  const cbtOverride = readPositiveIntEnv(FEATURE_ENV_KEYS[key]);
  if (cbtOverride !== null) return cbtOverride;
  return DEFAULT_FEATURE_LIMITS[key] ?? 25;
}

/**
 * Resolves tier-aware quota window & unit cap.
 * Explicit `CBT_DAILY_*` env vars always take precedence for backwards compatibility.
 * @param {string} feature
 * @param {string | null | undefined} [subscriptionTier]
 * @returns {{ limit: number; windowMs: number; period: 'daily' | 'monthly'; tier: 'free' | 'pro' }}
 */
export function resolveTierQuotaPolicy(feature, subscriptionTier) {
  const key = String(feature || '').trim();
  const cbtOverride = readPositiveIntEnv(FEATURE_ENV_KEYS[key]);
  const normalizedTier = normalizeQuotaTier(subscriptionTier);

  if (normalizedTier === 'demo') {
    return {
      limit: DEMO_TIER_DAILY_LIMITS[key] ?? FREE_TIER_DAILY_LIMITS[key] ?? 3,
      windowMs: QUOTA_WINDOW_MS,
      period: 'daily',
      tier: 'free',
    };
  }

  if (cbtOverride !== null) {
    return {
      limit: cbtOverride,
      windowMs: QUOTA_WINDOW_MS,
      period: 'daily',
      tier: normalizedTier === 'pro' ? 'pro' : 'free',
    };
  }

  if (normalizedTier === 'pro') {
    const proEnv = readPositiveIntEnv(PRO_FEATURE_ENV_KEYS[key]);
    return {
      limit: proEnv ?? PRO_TIER_MONTHLY_LIMITS[key] ?? 60,
      windowMs: MONTHLY_QUOTA_WINDOW_MS,
      period: 'monthly',
      tier: 'pro',
    };
  }

  if (normalizedTier === 'free') {
    const freeEnv = readPositiveIntEnv(FREE_FEATURE_ENV_KEYS[key]);
    return {
      limit: freeEnv ?? FREE_TIER_DAILY_LIMITS[key] ?? 3,
      windowMs: QUOTA_WINDOW_MS,
      period: 'daily',
      tier: 'free',
    };
  }

  // Legacy callers without subscriptionTier preserve DEFAULT_FEATURE_LIMITS
  return {
    limit: DEFAULT_FEATURE_LIMITS[key] ?? 25,
    windowMs: QUOTA_WINDOW_MS,
    period: 'daily',
    tier: 'free',
  };
}

/**
 * Ensures the `ai_usage_logs` table and lookup indexes exist on the given DB adapter.
 * Uses SQLite-canonical DDL automatically translated to PostgreSQL by `dbAdapter.js`.
 * @param {any} db
 */
export async function ensureAiQuotaTable(db) {
  if (!db || typeof db.exec !== 'function') {
    throw new TypeError('ensureAiQuotaTable requires a valid database adapter');
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      feature TEXT NOT NULL,
      units INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'ok',
      meta_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_feature_created
      ON ai_usage_logs (user_id, feature, created_at)
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created_at
      ON ai_usage_logs (created_at)
  `);

  // Idempotency ledger: one row per (user, feature, requestId) reservation.
  // `id` SERIAL keeps PostgreSQL `RETURNING id` auto-append in dbAdapter valid.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS ai_quota_reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_key TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      feature TEXT NOT NULL,
      units INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'consumed',
      replay_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  try {
    await db.exec(
      'ALTER TABLE ai_quota_reservations ADD COLUMN replay_count INTEGER NOT NULL DEFAULT 0'
    );
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (code !== '42701' && !/duplicate column/i.test(msg)) {
      throw err;
    }
  }

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ai_quota_reservations_created_at
      ON ai_quota_reservations (created_at)
  `);

  await ensureVisionStartSchema(db);
  initializedDbs.add(db);
}

async function ensureAiQuotaTableLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) {
    return;
  }
  await ensureAiQuotaTable(db);
}

function serializeMeta(meta) {
  if (meta === null || meta === undefined) return null;
  if (typeof meta === 'string') return meta.slice(0, 2000);
  try {
    return JSON.stringify(meta).slice(0, 2000);
  } catch (err) {
    // Never drop telemetry silently: persist an explicit marker instead of NULL.
    return JSON.stringify({
      meta_serialization_error: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
    });
  }
}

const MAX_REQUEST_ID_LEN = MAX_AI_QUOTA_REQUEST_ID_LEN;

function normalizeRequestId(requestId) {
  if (requestId === undefined || requestId === null) return null;
  const clean = String(requestId).trim();
  if (!clean) return null;
  if (clean.length > MAX_REQUEST_ID_LEN || !/^[A-Za-z0-9._:-]+$/.test(clean)) {
    throw new TypeError('AI quota requestId must be 1-128 chars of [A-Za-z0-9._:-]');
  }
  return clean;
}

export function normalizeAiQuotaRequestId(requestId) {
  return normalizeRequestId(requestId);
}

function buildRequestKey(userId, feature, requestId) {
  return `${userId}|${feature}|${requestId}`;
}

/**
 * Serializes concurrent quota mutations for the same (user, feature) pair.
 * SQLite transactions are already globally serialized (`BEGIN IMMEDIATE` + queue);
 * PostgreSQL READ COMMITTED needs an explicit transaction-scoped advisory lock.
 */
async function lockUserFeature(txDb, userId, feature) {
  if (txDb?.dialect !== 'postgres') return;
  await txDb
    .prepare('SELECT pg_advisory_xact_lock(hashtext(CAST(? AS TEXT)))')
    .get(`ai_quota|${userId}|${feature}`);
}

// Called only inside a new member's signup transaction, before onboarding
// can import starter garments. Existing members seed on first registration.
export async function initializeVisionStartForSignup(txDb, userId) {
  if (!resolveStartAllowanceTotal()) return;
  await lockUserFeature(txDb, String(userId), 'garment_vision');
  const now = new Date().toISOString();
  await txDb.prepare(`INSERT INTO vision_start_allowances (user_id, used, created_at, updated_at)
    VALUES (?, 0, ?, ?)`).run(userId, now, now);
}

async function runInTransaction(db, work) {
  if (typeof db.transaction === 'function') {
    return db.transaction(work);
  }
  return work(db);
}

async function readNetUsage(txDb, userId, feature, sinceIso) {
  return txDb
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS used_units,
         MIN(CASE WHEN status = 'ok' THEN created_at ELSE NULL END) AS oldest_created_at
       FROM ai_usage_logs
       WHERE user_id = ?
         AND feature = ?
         AND COALESCE(quota_bucket, 'window') <> 'start'
         AND status IN ('ok', 'refunded')
         AND created_at >= ?`
    )
    .get(userId, feature, sinceIso);
}

async function readActiveUsage(txDb, userId, feature, sinceIso, pendingCutoffIso) {
  return txDb
    .prepare(
      `SELECT
         COALESCE(SUM(
           CASE
             WHEN status = 'ok' THEN units
             WHEN status = 'pending' AND created_at >= ? THEN units
             WHEN status = 'refunded' THEN -ABS(units)
             ELSE 0
           END
         ), 0) AS used_units,
         COALESCE(SUM(
           CASE
             WHEN status = 'ok' THEN units
             WHEN status = 'refunded' THEN -ABS(units)
             ELSE 0
           END
         ), 0) AS settled_units,
         COALESCE(SUM(CASE WHEN status = 'refunded' THEN ABS(units) ELSE 0 END), 0) AS refunded_units,
         MIN(
           CASE
             WHEN status = 'ok' THEN created_at
             WHEN status = 'pending' AND created_at >= ? THEN created_at
             ELSE NULL
           END
         ) AS oldest_created_at,
         MIN(
           CASE
             WHEN status = 'pending' AND created_at >= ? THEN created_at
             ELSE NULL
           END
         ) AS oldest_pending_at
       FROM ai_usage_logs
       WHERE user_id = ?
         AND feature = ?
         AND COALESCE(quota_bucket, 'window') <> 'start'
         AND status IN ('ok', 'pending', 'refunded')
         AND created_at >= ?`
    )
    .get(pendingCutoffIso, pendingCutoffIso, pendingCutoffIso, userId, feature, sinceIso);
}

function computeQuotaResetAtIso({
  settledUnits,
  usedUnits,
  limit,
  oldestCreatedAt,
  oldestPendingAt,
  nowMs,
  windowMs,
}) {
  if (usedUnits >= limit && settledUnits < limit && oldestPendingAt) {
    return computeResetAtIso(oldestPendingAt, nowMs, PENDING_QUOTA_TTL_MS);
  }
  return computeResetAtIso(oldestCreatedAt, nowMs, windowMs);
}

export function formatVisionQuotaExceededPayload(quota, lang = 'ko') {
  const limit = Number(quota?.limit ?? 0);
  const isMonthly = quota?.period === 'monthly';
  const windowKo = isMonthly ? '최근 30일' : '최근 24시간';
  const windowEn = isMonthly ? 'last 30 days' : 'last 24 hours';
  const resetKo = formatKstClock(quota?.resetAtIso, 'ko');
  const resetEn = formatKstClock(quota?.resetAtIso, 'en');
  const message = resetKo
    ? `${windowKo}에 옷 사진 자동 분석 ${limit}회를 모두 썼어요. ${resetKo} 이후에 다시 할 수 있고, 지금은 직접 적어서 등록할 수 있어요.`
    : `${windowKo}에 옷 사진 자동 분석 ${limit}회를 모두 썼어요. 지금은 직접 적어서 등록할 수 있어요.`;
  const messageEn = resetEn
    ? `You used all ${limit} automatic garment photo analyses in the ${windowEn}. You can try again after ${resetEn}, or enter the details by hand now.`
    : `You used all ${limit} automatic garment photo analyses in the ${windowEn}. You can enter the details by hand now.`;
  return {
    error: lang === 'en' ? messageEn : message,
    message,
    messageEn,
    code: 'VISION_QUOTA_EXCEEDED',
    used: Number(quota?.used ?? 0),
    limit,
    remaining: Number(quota?.remaining ?? 0),
    period: isMonthly ? 'monthly' : 'daily',
    tier: quota?.tier === 'pro' ? 'pro' : 'free',
    resetAtIso: quota?.resetAtIso || null,
  };
}

function computeResetAtIso(oldestCreatedAt, nowMs, windowMs = QUOTA_WINDOW_MS) {
  if (typeof oldestCreatedAt === 'string' && oldestCreatedAt.trim()) {
    const parsed = Date.parse(oldestCreatedAt);
    if (Number.isFinite(parsed)) {
      return new Date(parsed + windowMs).toISOString();
    }
  }
  return new Date(nowMs + windowMs).toISOString();
}

/**
 * Atomically checks a user's rolling AI usage for `feature` and records
 * consumption if allowed. Admins (`role === 'admin'`) bypass quota caps while
 * still logging usage for observability and cost tracking.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   role?: string | null;
 *   subscriptionTier?: string | null;
 *   feature: string;
 *   units?: number;
 *   meta?: Record<string, unknown> | string | null;
 *   requestId?: string | null;
 *   nowMs?: number;
 * }} params
 * @returns {Promise<{
 *   allowed: boolean;
 *   used: number;
 *   limit: number;
 *   remaining: number;
 *   period: 'daily' | 'monthly';
 *   tier: 'free' | 'pro';
 *   resetAtIso: string;
 *   requestId?: string | null;
 *   idempotentReplay?: boolean;
 * }>}
 */
export async function checkAndConsumeAiQuota(
  db,
  {
    userId,
    role = 'member',
    subscriptionTier = null,
    feature,
    units = 1,
    meta = null,
    requestId = null,
    nowMs = Date.now(),
  }
) {
  await ensureAiQuotaTableLazy(db);

  const normalizedUserId = String(userId ?? '').trim();
  const normalizedFeature = String(feature || '').trim();
  const normalizedRequestId = normalizeRequestId(requestId);
  if (!normalizedUserId) {
    throw new Error('checkAndConsumeAiQuota requires a non-empty userId');
  }
  if (!normalizedFeature) {
    throw new Error('checkAndConsumeAiQuota requires a non-empty feature');
  }

  const normalizedUnits = Math.max(1, Math.floor(Number(units) || 1));
  const isAdmin = String(role || '').trim().toLowerCase() === 'admin';
  const policy = resolveTierQuotaPolicy(normalizedFeature, subscriptionTier);
  const { limit, windowMs, period, tier } = policy;
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(currentMs).toISOString();
  const sinceIso = new Date(currentMs - windowMs).toISOString();
  const metaJson = serializeMeta(meta);

  const requestKey = normalizedRequestId
    ? buildRequestKey(normalizedUserId, normalizedFeature, normalizedRequestId)
    : null;

  const runWork = async (txDb) => {
    await lockUserFeature(txDb, normalizedUserId, normalizedFeature);
    const usageRow = await readNetUsage(txDb, normalizedUserId, normalizedFeature, sinceIso);

    const usedBefore = Math.max(0, Number(usageRow?.used_units ?? 0));
    const resetAtIso = computeResetAtIso(usageRow?.oldest_created_at, currentMs, windowMs);

    const existingReservation = requestKey
      ? await txDb
          .prepare('SELECT status, units FROM ai_quota_reservations WHERE request_key = ?')
          .get(requestKey)
      : null;
    if (existingReservation && existingReservation.status === 'consumed') {
      // Idempotent replay: the same request already holds a reservation.
      return {
        allowed: true,
        used: usedBefore,
        limit,
        remaining: Math.max(0, limit - usedBefore),
        period,
        tier,
        resetAtIso,
        requestId: normalizedRequestId,
        idempotentReplay: true,
      };
    }

    if (!isAdmin && usedBefore + normalizedUnits > limit) {
      return {
        allowed: false,
        used: usedBefore,
        limit,
        remaining: Math.max(0, limit - usedBefore),
        period,
        tier,
        resetAtIso,
        requestId: normalizedRequestId,
        idempotentReplay: false,
      };
    }

    await txDb
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
         VALUES (?, ?, ?, 'ok', ?, ?)`
      )
      .run(normalizedUserId, normalizedFeature, normalizedUnits, metaJson, nowIso);

    if (requestKey && existingReservation) {
      // Re-arm a previously refunded key (client retry after a failed attempt).
      await txDb
        .prepare(
          `UPDATE ai_quota_reservations SET status = 'consumed', units = ?, updated_at = ?
           WHERE request_key = ? AND status = 'refunded'`
        )
        .run(normalizedUnits, nowIso, requestKey);
    } else if (requestKey) {
      await txDb
        .prepare(
          `INSERT INTO ai_quota_reservations (request_key, user_id, feature, units, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'consumed', ?, ?)`
        )
        .run(requestKey, normalizedUserId, normalizedFeature, normalizedUnits, nowIso, nowIso);
    }

    const usedAfter = usedBefore + normalizedUnits;
    const effectiveResetAtIso = usageRow?.oldest_created_at
      ? resetAtIso
      : new Date(currentMs + windowMs).toISOString();

    return {
      allowed: true,
      used: usedAfter,
      limit,
      remaining: Math.max(0, limit - usedAfter),
      period,
      tier,
      resetAtIso: effectiveResetAtIso,
      requestId: normalizedRequestId,
      idempotentReplay: false,
    };
  };

  return runInTransaction(db, runWork);
}

function doesRefundRowCountTowardCap(rawMetaJson) {
  if (typeof rawMetaJson !== 'string' || !rawMetaJson.trim()) return true;
  try {
    const parsed = JSON.parse(rawMetaJson);
    if (parsed && typeof parsed === 'object') {
      if (parsed.countsTowardRefundCap === false) return false;
      if (parsed.countsTowardRefundCap === true) return true;
      if (isPreCallVtonRefusalReason(parsed.reason)) return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function countDailyCappedRefunds(txDb, userId, feature, currentMs) {
  const refundSinceIso = new Date(currentMs - QUOTA_WINDOW_MS).toISOString();
  const rows = await txDb
    .prepare(
      `SELECT meta_json
       FROM ai_usage_logs
       WHERE user_id = ?
         AND feature = ?
         AND status = 'refunded'
         AND created_at >= ?`
    )
    .all(userId, feature, refundSinceIso);
  let counted = 0;
  for (const row of rows || []) {
    if (doesRefundRowCountTowardCap(row?.meta_json)) {
      counted += 1;
    }
  }
  return counted;
}

/**
 * Refunds consumed AI quota units when an upstream AI generation job fails,
 * ensuring failed syntheses never permanently consume the user's quota.
 *
 * - With `requestId`: refunds exactly the reserved units, exactly once
 *   (conditional `UPDATE ... WHERE status = 'consumed'`); repeats are no-ops.
 * - Without `requestId` (legacy): refund is capped to the net units currently
 *   consumed in the window so refunds can never drive usage negative.
 * - When `maxRefundsPerDay` is set and `countsTowardRefundCap` is not `false`,
 *   counts refunded `ai_usage_logs` rows for this user and feature within the
 *   rolling 24h window (`QUOTA_WINDOW_MS`) inside the same DB transaction so
 *   multiple server instances share the cap.
 * - Invalid input throws instead of silently reporting `{ refunded: false }`.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   feature: string;
 *   units?: number;
 *   reason?: string;
 *   meta?: Record<string, unknown> | null;
 *   requestId?: string | null;
 *   subscriptionTier?: string | null;
 *   countsTowardRefundCap?: boolean;
 *   maxRefundsPerDay?: number | null;
 *   nowMs?: number;
 * }} params
 * @returns {Promise<{ refunded: boolean; units: number; refundedAtIso?: string; skippedReason?: string }>}
 */
export async function refundAiQuotaUnit(
  db,
  {
    userId,
    feature,
    units = 1,
    reason = 'generation_failed',
    meta = null,
    requestId = null,
    subscriptionTier = null,
    countsTowardRefundCap,
    maxRefundsPerDay = null,
    nowMs = Date.now(),
  }
) {
  await ensureAiQuotaTableLazy(db);
  const normalizedUserId = String(userId ?? '').trim();
  const normalizedFeature = String(feature || '').trim();
  const normalizedRequestId = normalizeRequestId(requestId);
  const requestedUnits = Math.max(1, Math.floor(Number(units) || 1));
  if (!normalizedUserId || !normalizedFeature) {
    throw new TypeError('refundAiQuotaUnit requires a non-empty userId and feature');
  }
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(currentMs).toISOString();
  const { windowMs } = resolveTierQuotaPolicy(normalizedFeature, subscriptionTier);
  // Use the widest window so a monthly (Pro) reservation is never under-counted.
  const sinceIso = new Date(currentMs - Math.max(windowMs, MONTHLY_QUOTA_WINDOW_MS)).toISOString();
  const hasRefundCapFlag = typeof countsTowardRefundCap === 'boolean';
  const normalizedCap =
    maxRefundsPerDay !== undefined &&
    maxRefundsPerDay !== null &&
    Number.isFinite(Number(maxRefundsPerDay))
      ? Math.max(0, Math.floor(Number(maxRefundsPerDay)))
      : null;
  const shouldCountTowardCap = hasRefundCapFlag
    ? countsTowardRefundCap
    : normalizedCap !== null;
  const metaJson = serializeMeta({
    ...(meta && typeof meta === 'object' ? meta : {}),
    reason,
    ...(normalizedRequestId ? { requestId: normalizedRequestId } : {}),
    ...(shouldCountTowardCap || hasRefundCapFlag
      ? { countsTowardRefundCap: shouldCountTowardCap }
      : {}),
  });

  return runInTransaction(db, async (txDb) => {
    await lockUserFeature(txDb, normalizedUserId, normalizedFeature);

    let refundUnits = requestedUnits;
    let requestKey = null;
    if (normalizedRequestId) {
      requestKey = buildRequestKey(normalizedUserId, normalizedFeature, normalizedRequestId);
      const reservation = await txDb
        .prepare('SELECT units, status FROM ai_quota_reservations WHERE request_key = ?')
        .get(requestKey);
      if (!reservation) {
        return { refunded: false, units: 0, skippedReason: 'unknown_request' };
      }
      if (reservation.status !== 'consumed') {
        return { refunded: false, units: 0, skippedReason: 'already_refunded' };
      }
      refundUnits = Math.max(1, Math.floor(Number(reservation.units) || 1));
    } else {
      const usageRow = await readNetUsage(txDb, normalizedUserId, normalizedFeature, sinceIso);
      const netUsed = Math.max(0, Number(usageRow?.used_units ?? 0));
      refundUnits = Math.min(requestedUnits, netUsed);
      if (refundUnits <= 0) {
        return { refunded: false, units: 0, skippedReason: 'nothing_to_refund' };
      }
    }

    if (shouldCountTowardCap && normalizedCap !== null) {
      const countedRefunds = await countDailyCappedRefunds(
        txDb,
        normalizedUserId,
        normalizedFeature,
        currentMs
      );
      if (countedRefunds >= normalizedCap) {
        return { refunded: false, units: 0, skippedReason: 'daily_refund_limit_exceeded' };
      }
    }

    if (requestKey) {
      const flip = await txDb
        .prepare(
          `UPDATE ai_quota_reservations SET status = 'refunded', updated_at = ?
           WHERE request_key = ? AND status = 'consumed'`
        )
        .run(nowIso, requestKey);
      if (Number(flip?.changes ?? 0) === 0) {
        return { refunded: false, units: 0, skippedReason: 'already_refunded' };
      }
    }

    await txDb
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
         VALUES (?, ?, ?, 'refunded', ?, ?)`
      )
      .run(normalizedUserId, normalizedFeature, refundUnits, metaJson, nowIso);

    return { refunded: true, units: refundUnits, refundedAtIso: nowIso };
  });
}

/**
 * Reserve -> run task -> refund on failure, exactly once.
 * The task is considered failed if it throws/rejects (incl. timeouts/aborts)
 * or returns a value for which `isFailure(result)` is true (default: `ok === false`).
 * Refund errors are never swallowed: they are attached to the original task
 * error (`err.quotaRefundError`) or rethrown when the task itself did not throw.
 *
 * @template T
 * @param {any} db
 * @param {Parameters<typeof checkAndConsumeAiQuota>[1]} params
 * @param {(quota: Awaited<ReturnType<typeof checkAndConsumeAiQuota>>) => Promise<T>} task
 * @param {{ isFailure?: (result: T) => boolean; refundReason?: string }} [options]
 * @returns {Promise<{ allowed: false; quota: any } | { allowed: true; quota: any; result: T; refunded: boolean }>}
 */
export async function runWithAiQuota(db, params, task, options = {}) {
  if (typeof task !== 'function') {
    throw new TypeError('runWithAiQuota requires a task function');
  }
  const isFailure =
    typeof options.isFailure === 'function'
      ? options.isFailure
      : (result) => Boolean(result && typeof result === 'object' && result.ok === false);
  const requestId = normalizeRequestId(params?.requestId) || crypto.randomUUID();
  const quota = await checkAndConsumeAiQuota(db, { ...params, requestId });
  if (!quota.allowed) {
    return { allowed: false, quota };
  }

  let settled = false;
  const refundOnce = async (reasonSuffix) => {
    if (settled) return { refunded: false, units: 0, skippedReason: 'already_settled' };
    settled = true;
    return refundAiQuotaUnit(db, {
      userId: params.userId,
      feature: params.feature,
      units: params.units,
      subscriptionTier: params.subscriptionTier,
      requestId,
      reason: `${options.refundReason || 'ai_task_failed'}:${reasonSuffix}`,
    });
  };

  let result;
  try {
    result = await task(quota);
  } catch (taskErr) {
    try {
      await refundOnce('thrown');
    } catch (refundErr) {
      if (taskErr && typeof taskErr === 'object') {
        /** @type {any} */ (taskErr).quotaRefundError = refundErr;
      }
      console.error('[aiQuota] refund after task failure failed', {
        feature: params.feature,
        requestId,
        error: refundErr instanceof Error ? refundErr.message : String(refundErr),
      });
    }
    throw taskErr;
  }

  if (isFailure(result)) {
    const refundRes = await refundOnce('failed_result');
    return { allowed: true, quota, result, refunded: Boolean(refundRes.refunded) };
  }
  settled = true;
  return { allowed: true, quota, result, refunded: false };
}

/**
 * Returns a read-only snapshot of a user's current AI quota balances across
 * VTON synthesis and garment vision analysis for Stitch UI-5 A.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   role?: string | null;
 *   subscriptionTier?: string | null;
 *   nowMs?: number;
 * }} params
 */
export async function getUserAiQuotaSnapshot(
  db,
  { userId, role = 'member', subscriptionTier = 'free', nowMs = Date.now() }
) {
  await ensureAiQuotaTableLazy(db);
  const normalizedUserId = String(userId ?? '').trim();
  const isAdmin = String(role || '').trim().toLowerCase() === 'admin';
  const requestedTier = normalizeQuotaTier(subscriptionTier);
  const effectiveTier = isAdmin
    ? 'pro'
    : requestedTier === 'pro' || requestedTier === 'demo'
      ? requestedTier
      : 'free';
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const pendingCutoffIso = new Date(currentMs - PENDING_QUOTA_TTL_MS).toISOString();

  const readFeature = async (feature) => {
    const policy = resolveTierQuotaPolicy(feature, effectiveTier);
    const sinceIso = new Date(currentMs - policy.windowMs).toISOString();
    const row = await readActiveUsage(db, normalizedUserId, feature, sinceIso, pendingCutoffIso);

    const used = Math.max(0, Number(row?.used_units ?? 0));
    const settledUnits = Math.max(0, Number(row?.settled_units ?? 0));
    const refunded = Math.max(0, Number(row?.refunded_units ?? 0));
    const remaining = isAdmin ? policy.limit : Math.max(0, policy.limit - used);
    const resetAtIso = computeQuotaResetAtIso({
      settledUnits,
      usedUnits: used,
      limit: policy.limit,
      oldestCreatedAt: row?.oldest_created_at,
      oldestPendingAt: row?.oldest_pending_at,
      nowMs: currentMs,
      windowMs: policy.windowMs,
    });

    return {
      feature,
      used,
      limit: policy.limit,
      remaining,
      refunded,
      period: policy.period,
      resetAtIso,
    };
  };

  const [vton, vision, startAllowance] = await Promise.all([
    readFeature('vton_synthesize'),
    readFeature('garment_vision'),
    readStartAllowance(db, {
      userId: normalizedUserId, feature: 'garment_vision', tier: effectiveTier,
      role, total: resolveStartAllowanceTotal(), pendingCutoffIso,
    }),
  ]);

  return {
    // Demo accounts present as free-tier users; only their allowance differs.
    tier: effectiveTier === 'demo' ? 'free' : effectiveTier,
    isAdmin,
    vton,
    vision,
    startAllowance,
    totalRefunded: vton.refunded + vision.refunded,
    generatedAtIso: new Date(currentMs).toISOString(),
  };
}

/**
 * Aggregates daily AI usage across all users and features since `sinceIso`
 * (defaults to the last 24 hours) for operations digests and cost monitoring.
 *
 * @param {any} db
 * @param {{ sinceIso?: string }} [options]
 * @returns {Promise<{
 *   sinceIso: string;
 *   totalCalls: number;
 *   totalUnits: number;
 *   byFeature: Record<string, { calls: number; units: number }>;
 *   uniqueUsers: number;
 * }>}
 */
export async function getAiUsageDailySummary(db, { sinceIso } = {}) {
  await ensureAiQuotaTableLazy(db);

  const cutoffIso =
    typeof sinceIso === 'string' && sinceIso.trim()
      ? sinceIso.trim()
      : new Date(Date.now() - QUOTA_WINDOW_MS).toISOString();

  const featureRows = await db
    .prepare(
      `SELECT
         feature,
         COUNT(*) AS call_count,
         COALESCE(SUM(units), 0) AS total_units
       FROM ai_usage_logs
       WHERE status = 'ok'
         AND created_at >= ?
       GROUP BY feature`
    )
    .all(cutoffIso);

  const uniqueRow = await db
    .prepare(
      `SELECT COUNT(DISTINCT user_id) AS unique_users
       FROM ai_usage_logs
       WHERE status = 'ok'
         AND created_at >= ?`
    )
    .get(cutoffIso);

  /** @type {Record<string, { calls: number; units: number }>} */
  const byFeature = {};
  let totalCalls = 0;
  let totalUnits = 0;

  for (const row of featureRows || []) {
    const key = String(row?.feature || 'unknown');
    const calls = Math.max(0, Number(row?.call_count ?? 0));
    const units = Math.max(0, Number(row?.total_units ?? 0));
    byFeature[key] = { calls, units };
    totalCalls += calls;
    totalUnits += units;
  }

  return {
    sinceIso: cutoffIso,
    totalCalls,
    totalUnits,
    byFeature,
    uniqueUsers: Math.max(0, Number(uniqueRow?.unique_users ?? 0)),
  };
}

function isWithinMsWindow(createdAtIso, currentMs, windowMs) {
  if (typeof createdAtIso !== 'string' || !createdAtIso.trim()) return false;
  const parsed = Date.parse(createdAtIso);
  return Number.isFinite(parsed) && parsed >= currentMs - windowMs;
}

function parseRealMemberUserId(normalizedUserId) {
  if (!/^[1-9]\d*$/.test(normalizedUserId)) return null;
  const numericId = Number(normalizedUserId);
  return Number.isSafeInteger(numericId) && numericId > 0 ? numericId : null;
}

async function checkMemberExistsForQuota(txDb, normalizedUserId) {
  const memberId = parseRealMemberUserId(normalizedUserId);
  if (memberId === null) return true;
  // Lock order with account purge: quota locks advisory -> users FOR KEY SHARE; purge locks closets -> users FOR UPDATE.
  const lockClause = txDb?.dialect === 'postgres' ? ' FOR KEY SHARE' : '';
  const row = await txDb
    .prepare(`SELECT id FROM users WHERE id = ?${lockClause}`)
    .get(memberId);
  return Boolean(row);
}

/**
 * Reserves one pending AI quota slot inside a transaction with the member/feature lock.
 * Unsettled pending rows expire after `PENDING_QUOTA_TTL_MS` (5 minutes).
 * Repeated request keys within `IDEMPOTENCY_REPLAY_WINDOW_MS` (10 minutes) skip counting
 * at most `maxFreeReplays` times (default 2); from the next repeat on, each call counts.
 * No image or garment payload is stored in quota rows.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   role?: string | null;
 *   subscriptionTier?: string | null;
 *   feature: string;
 *   units?: number;
 *   purpose?: string;
 *   requestId?: string | null;
 *   maxFreeReplays?: number;
 *   nowMs?: number;
 * }} params
 * @returns {Promise<{
 *   allowed: boolean;
 *   startAllowance?: { total: number; used: number; remaining: number } | null;
 *   usesStartAllowance?: boolean;
 *   inProgress?: boolean;
 *   userDeleted?: boolean;
 *   idempotentReplay: boolean;
 *   replayCount: number;
 *   usageLogId: number | null;
 *   reservedAtIso: string | null;
 *   used: number;
 *   limit: number;
 *   remaining: number;
 *   period: 'daily' | 'monthly';
 *   tier: 'free' | 'pro';
 *   resetAtIso: string;
 *   requestId: string | null;
 * }>}
 */
export async function reserveAiQuotaSlot(
  db,
  {
    userId,
    role = 'member',
    subscriptionTier = null,
    feature,
    units = 1,
    purpose = null,
    requestId = null,
    maxFreeReplays = MAX_IDEMPOTENCY_FREE_REPEATS,
    nowMs = Date.now(),
  }
) {
  await ensureAiQuotaTableLazy(db);

  const normalizedUserId = String(userId ?? '').trim();
  const normalizedFeature = String(feature || '').trim();
  const normalizedRequestId = normalizeRequestId(requestId);
  if (!normalizedUserId) {
    throw new Error('reserveAiQuotaSlot requires a non-empty userId');
  }
  if (!normalizedFeature) {
    throw new Error('reserveAiQuotaSlot requires a non-empty feature');
  }

  const normalizedUnits = Math.max(1, Math.floor(Number(units) || 1));
  const allowedFreeReplays = Math.max(0, Math.floor(Number(maxFreeReplays) || 0));
  const isAdmin = String(role || '').trim().toLowerCase() === 'admin';
  const policy = resolveTierQuotaPolicy(normalizedFeature, subscriptionTier);
  const { limit, windowMs, period, tier } = policy;
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(currentMs).toISOString();
  const sinceIso = new Date(currentMs - windowMs).toISOString();
  const pendingCutoffIso = new Date(currentMs - PENDING_QUOTA_TTL_MS).toISOString();
  const requestKey = normalizedRequestId
    ? buildRequestKey(normalizedUserId, normalizedFeature, normalizedRequestId)
    : null;

  return runInTransaction(db, async (txDb) => {
    await lockUserFeature(txDb, normalizedUserId, normalizedFeature);
    const memberExists = await checkMemberExistsForQuota(txDb, normalizedUserId);
    if (!memberExists) {
      return {
        allowed: false,
        userDeleted: true,
        idempotentReplay: false,
        replayCount: 0,
        usageLogId: null,
        reservedAtIso: null,
        used: 0,
        limit,
        remaining: 0,
        period,
        tier,
        resetAtIso: nowIso,
        requestId: normalizedRequestId,
      };
    }
    const usageRow = await readActiveUsage(
      txDb,
      normalizedUserId,
      normalizedFeature,
      sinceIso,
      pendingCutoffIso
    );
    const usedBefore = Math.max(0, Number(usageRow?.used_units ?? 0));
    const settledBefore = Math.max(0, Number(usageRow?.settled_units ?? 0));
    const resetAtIso = computeQuotaResetAtIso({
      settledUnits: settledBefore,
      usedUnits: usedBefore,
      limit,
      oldestCreatedAt: usageRow?.oldest_created_at,
      oldestPendingAt: usageRow?.oldest_pending_at,
      nowMs: currentMs,
      windowMs,
    });

    const existingReservation = requestKey
      ? await txDb
          .prepare(
            'SELECT status, units, replay_count, created_at, start_log_id FROM ai_quota_reservations WHERE request_key = ?'
          )
          .get(requestKey)
      : null;

    const isWithinReplayWindow = Boolean(
      existingReservation &&
        isWithinMsWindow(existingReservation.created_at, currentMs, IDEMPOTENCY_REPLAY_WINDOW_MS)
    );
    const isActiveConsumedWindow = Boolean(
      existingReservation && existingReservation.status === 'consumed' && isWithinReplayWindow
    );
    const isActivePendingWindow = Boolean(
      existingReservation &&
        existingReservation.status === 'pending' &&
        isWithinMsWindow(existingReservation.created_at, currentMs, PENDING_QUOTA_TTL_MS)
    );
    // Repeat count survives releases/re-reservations inside the same 10-minute window.
    const priorReplayCount = isWithinReplayWindow
      ? Math.max(0, Number(existingReservation?.replay_count ?? 0))
      : 0;

    if (isActivePendingWindow) {
      return {
        allowed: false,
        inProgress: true,
        idempotentReplay: false,
        replayCount: priorReplayCount,
        usageLogId: null,
        reservedAtIso: existingReservation.created_at,
        used: usedBefore,
        limit,
        remaining: isAdmin ? limit : Math.max(0, limit - usedBefore),
        period,
        tier,
        resetAtIso,
        requestId: normalizedRequestId,
      };
    }

    const register = purpose === 'register' && normalizedUnits === 1;
    const replay = isActiveConsumedWindow && priorReplayCount < allowedFreeReplays;
    const startAllowance = await readStartAllowance(txDb, {
      userId: normalizedUserId, feature: normalizedFeature, tier: normalizeQuotaTier(subscriptionTier),
      role: isAdmin ? 'admin' : role, total: resolveStartAllowanceTotal(), pendingCutoffIso,
      seedAt: register && !replay ? nowIso : null,
    });

    if (replay) {
      const nextReplayCount = priorReplayCount + 1;
      await txDb
        .prepare(
          `UPDATE ai_quota_reservations
           SET replay_count = ?, answers_open = answers_open + 1, updated_at = ?
           WHERE request_key = ?`
        )
        .run(nextReplayCount, nowIso, requestKey);
      return {
        allowed: true,
        idempotentReplay: true,
        usesStartAllowance: Boolean(existingReservation.start_log_id),
        startAllowance,
        replayCount: nextReplayCount,
        usageLogId: null,
        reservedAtIso: existingReservation.created_at,
        used: usedBefore,
        limit,
        remaining: isAdmin ? limit : Math.max(0, limit - usedBefore),
        period,
        tier,
        resetAtIso,
        requestId: normalizedRequestId,
      };
    }

    const usesStartAllowance = register && Boolean(startAllowance?.remaining);
    if (!usesStartAllowance && !isAdmin && usedBefore + normalizedUnits > limit) {
      return {
        allowed: false,
        idempotentReplay: false,
        replayCount: priorReplayCount,
        usageLogId: null,
        reservedAtIso: null,
        used: usedBefore,
        limit,
        remaining: Math.max(0, limit - usedBefore),
        period,
        tier,
        resetAtIso,
        requestId: normalizedRequestId,
      };
    }

    const insertRes = await txDb
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at, quota_bucket)
         VALUES (?, ?, ?, 'pending', NULL, ?, ?)`
      )
      .run(normalizedUserId, normalizedFeature, normalizedUnits, nowIso, usesStartAllowance ? 'start' : 'window');
    const usageLogId = Number(insertRes?.lastInsertRowid ?? 0);

    const nextStoredReplayCount = priorReplayCount;

    if (requestKey && existingReservation) {
      await txDb
        .prepare(
          `UPDATE ai_quota_reservations
           SET status = 'pending', units = ?, replay_count = ?, created_at = ?, updated_at = ?,
               start_log_id = ?, answers_open = 1, answered = 0
           WHERE request_key = ?`
        )
        .run(normalizedUnits, nextStoredReplayCount, nowIso, nowIso, usesStartAllowance ? usageLogId : null, requestKey);
    } else if (requestKey) {
      await txDb
        .prepare(
          `INSERT INTO ai_quota_reservations (request_key, user_id, feature, units, status, replay_count, created_at, updated_at, start_log_id, answers_open)
           VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?, 1)`
        )
        .run(requestKey, normalizedUserId, normalizedFeature, normalizedUnits, nowIso, nowIso, usesStartAllowance ? usageLogId : null);
    }

    const usedAfter = usesStartAllowance ? usedBefore : usedBefore + normalizedUnits;
    const effectiveResetAtIso = computeQuotaResetAtIso({
      settledUnits: settledBefore,
      usedUnits: usedAfter,
      limit,
      oldestCreatedAt: usageRow?.oldest_created_at || nowIso,
      oldestPendingAt: usageRow?.oldest_pending_at || nowIso,
      nowMs: currentMs,
      windowMs,
    });

    return {
      allowed: true,
      idempotentReplay: false,
      replayCount: nextStoredReplayCount,
      usageLogId,
      reservedAtIso: nowIso,
      used: usedAfter,
      limit,
      remaining: isAdmin ? limit : Math.max(0, limit - usedAfter),
      period,
      tier,
      resetAtIso: usesStartAllowance ? resetAtIso : effectiveResetAtIso,
      usesStartAllowance,
      startAllowance: usesStartAllowance
        ? { ...startAllowance, used: startAllowance.used + 1, remaining: startAllowance.remaining - 1 }
        : startAllowance,
      requestId: normalizedRequestId,
    };
  });
}

/**
 * Transitions a pending reservation to completed (`status = 'ok'` / `'consumed'`).
 * Window usage counts late deliveries as before. An expired registration allowance
 * hold cannot be settled, since its place may have been reserved again.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   role?: string | null;
 *   subscriptionTier?: string | null;
 *   feature: string;
 *   usageLogId: number | null | undefined;
 *   requestId?: string | null;
 *   reservedAtIso?: string | null;
 *   nowMs?: number;
 * }} params
 */
export async function settleAiQuotaSlot(
  db,
  {
    userId,
    role = 'member',
    subscriptionTier = null,
    feature,
    usageLogId,
    requestId = null,
    reservedAtIso = null,
    nowMs = null,
  }
) {
  await ensureAiQuotaTableLazy(db);
  const normalizedUserId = String(userId ?? '').trim();
  const normalizedFeature = String(feature || '').trim();
  const normalizedRequestId = normalizeRequestId(requestId);
  const logId = Number(usageLogId || 0);
  if (!normalizedUserId || !normalizedFeature || !(logId > 0)) {
    return { settled: false };
  }

  const isAdmin = String(role || '').trim().toLowerCase() === 'admin';
  const policy = resolveTierQuotaPolicy(normalizedFeature, subscriptionTier);
  const requestKey = normalizedRequestId
    ? buildRequestKey(normalizedUserId, normalizedFeature, normalizedRequestId)
    : null;

  return runInTransaction(db, async (txDb) => {
    await lockUserFeature(txDb, normalizedUserId, normalizedFeature);
    // Read the clock only once the member's lock is held. A settle that waited for the lock
    // must see its own hold as expired when a newer one has already taken its place.
    const currentMs = nowMs !== null && Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const nowIso = new Date(currentMs).toISOString();
    const sinceIso = new Date(currentMs - policy.windowMs).toISOString();
    const pendingCutoffIso = new Date(currentMs - PENDING_QUOTA_TTL_MS).toISOString();
    const memberExists = await checkMemberExistsForQuota(txDb, normalizedUserId);
    if (!memberExists) {
      return { settled: false, userDeleted: true };
    }
    const log = await txDb.prepare(
      'SELECT status, quota_bucket, created_at FROM ai_usage_logs WHERE id = ? AND user_id = ? AND feature = ?'
    ).get(logId, normalizedUserId, normalizedFeature);
    const fromStart = log?.quota_bucket === 'start';
    // A stale hold may have already been replaced. Never debit the window
    // or mint an extra successful registration when it arrives late.
    if (fromStart && (log.status !== 'pending' || log.created_at < pendingCutoffIso)) {
      return { settled: false, expired: log.status === 'pending' };
    }
    if (!log && normalizedFeature === 'garment_vision' && reservedAtIso &&
        !isWithinMsWindow(reservedAtIso, currentMs, AI_USAGE_RETENTION_MS)) {
      return { settled: false, expired: true };
    }
    let settled = false;
    if (log?.status === 'pending') {
      if (fromStart) {
        // The stored counter itself never passes the total, whatever the clocks of two servers say.
        const debit = await txDb.prepare(`UPDATE vision_start_allowances SET used = used + 1, updated_at = ?
          WHERE user_id = ? AND used < ?`).run(nowIso, Number(normalizedUserId), resolveStartAllowanceTotal());
        if (!debit.changes) return { settled: false, expired: true };
      }
      await txDb.prepare("UPDATE ai_usage_logs SET status = 'ok' WHERE id = ?").run(logId);
      settled = true;
    } else if (log?.status !== 'ok') {
      await txDb.prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at, quota_bucket)
         VALUES (?, ?, 1, 'ok', NULL, ?, 'window')`
      ).run(normalizedUserId, normalizedFeature, nowIso);
      settled = true;
    }

    if (settled && requestKey) {
      if (reservedAtIso) {
        await txDb
          .prepare(
            `UPDATE ai_quota_reservations
             SET status = 'consumed', updated_at = ?
             WHERE request_key = ? AND status IN ('pending', 'released') AND created_at = ?`
          )
          .run(nowIso, requestKey, reservedAtIso);
      } else {
        await txDb
          .prepare(
            `UPDATE ai_quota_reservations
             SET status = 'consumed', updated_at = ?
             WHERE request_key = ? AND status = 'pending'`
          )
          .run(nowIso, requestKey);
      }
    }

    const usageRow = await readActiveUsage(
      txDb,
      normalizedUserId,
      normalizedFeature,
      sinceIso,
      pendingCutoffIso
    );
    const used = Math.max(0, Number(usageRow?.used_units ?? 0));
    const settledUnits = Math.max(0, Number(usageRow?.settled_units ?? 0));
    return {
      settled,
      startAllowance: await readStartAllowance(txDb, {
        userId: normalizedUserId, feature: normalizedFeature, tier: normalizeQuotaTier(subscriptionTier),
        role: isAdmin ? 'admin' : role, total: resolveStartAllowanceTotal(), pendingCutoffIso,
      }),
      used,
      limit: policy.limit,
      remaining: isAdmin ? policy.limit : Math.max(0, policy.limit - used),
      period: policy.period,
      tier: policy.tier,
      resetAtIso: computeQuotaResetAtIso({
        settledUnits,
        usedUnits: used,
        limit: policy.limit,
        oldestCreatedAt: usageRow?.oldest_created_at,
        oldestPendingAt: usageRow?.oldest_pending_at,
        nowMs: currentMs,
        windowMs: policy.windowMs,
      }),
    };
  });
}

/**
 * Ends one answer of a settled registration analysis: the first one or a free retry of it.
 * The debit is taken back once no answer is on its way any more and none has arrived, so a
 * member never pays for an analysis they did not get, and keeps paying for one they did.
 * Limit: when the server stops before this runs, or this write itself fails, the debit stays.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   delivered: boolean;
 *   usageLogId?: number | null;
 *   requestId?: string | null;
 *   reservedAtIso?: string | null;
 * }} params
 */
export async function finishVisionStartAnswer(
  db,
  { userId, delivered, usageLogId = null, requestId = null, reservedAtIso = null }
) {
  await ensureAiQuotaTableLazy(db);
  const normalizedUserId = String(userId ?? '').trim();
  const normalizedRequestId = normalizeRequestId(requestId);
  const requestKey = normalizedRequestId
    ? buildRequestKey(normalizedUserId, 'garment_vision', normalizedRequestId)
    : null;
  return runInTransaction(db, async (txDb) => {
    await lockUserFeature(txDb, normalizedUserId, 'garment_vision');
    if (!(await checkMemberExistsForQuota(txDb, normalizedUserId))) return { returned: false };
    const nowIso = new Date().toISOString();
    let logId = Number(usageLogId || 0);
    if (requestKey) {
      const row = await txDb.prepare(`SELECT start_log_id, answers_open, answered FROM ai_quota_reservations
        WHERE request_key = ? AND created_at = ? AND status = 'consumed'`).get(requestKey, reservedAtIso);
      if (!row?.start_log_id) return { returned: false };
      logId = Number(row.start_log_id);
      const open = Math.max(0, Number(row.answers_open) - 1);
      const answered = delivered || Number(row.answered) === 1;
      const unpaid = open === 0 && !answered;
      await txDb.prepare(`UPDATE ai_quota_reservations
        SET answers_open = ?, answered = ?, status = ?, updated_at = ? WHERE request_key = ?`)
        .run(open, answered ? 1 : 0, unpaid ? 'released' : 'consumed', nowIso, requestKey);
      if (!unpaid) return { returned: false };
    } else if (delivered) {
      return { returned: false };
    }
    const undone = await txDb.prepare(`UPDATE ai_usage_logs SET status = 'released'
      WHERE id = ? AND user_id = ? AND feature = 'garment_vision'
        AND quota_bucket = 'start' AND status = 'ok'`).run(logId, normalizedUserId);
    if (!undone.changes) return { returned: false };
    await txDb.prepare(`UPDATE vision_start_allowances SET used = used - 1, updated_at = ?
      WHERE user_id = ? AND used > 0`).run(nowIso, Number(normalizedUserId));
    return { returned: true };
  });
}

/**
 * Releases a pending slot after failure, refusal, or timeout so it counts as 0.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   feature: string;
 *   usageLogId: number | null | undefined;
 *   requestId?: string | null;
 *   reservedAtIso?: string | null;
 *   nowMs?: number;
 * }} params
 */
export async function releaseAiQuotaSlot(
  db,
  {
    userId,
    feature,
    usageLogId,
    requestId = null,
    reservedAtIso = null,
    nowMs = Date.now(),
  }
) {
  await ensureAiQuotaTableLazy(db);
  const normalizedUserId = String(userId ?? '').trim();
  const normalizedFeature = String(feature || '').trim();
  const normalizedRequestId = normalizeRequestId(requestId);
  const logId = Number(usageLogId || 0);
  if (!normalizedUserId || !normalizedFeature || !(logId > 0)) {
    return { released: false };
  }

  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(currentMs).toISOString();
  const requestKey = normalizedRequestId
    ? buildRequestKey(normalizedUserId, normalizedFeature, normalizedRequestId)
    : null;

  return runInTransaction(db, async (txDb) => {
    await lockUserFeature(txDb, normalizedUserId, normalizedFeature);
    const memberExists = await checkMemberExistsForQuota(txDb, normalizedUserId);
    if (!memberExists) {
      return { released: false, userDeleted: true };
    }
    const flip = await txDb
      .prepare(
        `UPDATE ai_usage_logs
         SET status = 'released'
         WHERE id = ? AND user_id = ? AND feature = ? AND status = 'pending'`
      )
      .run(logId, normalizedUserId, normalizedFeature);

    if (requestKey) {
      if (reservedAtIso) {
        await txDb
          .prepare(
            `UPDATE ai_quota_reservations
             SET status = 'released', updated_at = ?
             WHERE request_key = ? AND status = 'pending' AND created_at = ?`
          )
          .run(nowIso, requestKey, reservedAtIso);
      } else {
        await txDb
          .prepare(
            `UPDATE ai_quota_reservations
             SET status = 'released', updated_at = ?
             WHERE request_key = ? AND status = 'pending'`
          )
          .run(nowIso, requestKey);
      }
    }

    return { released: Number(flip?.changes ?? 0) > 0 };
  });
}

/**
 * Deletes `garment_vision` usage and reservation rows older than `retentionDays` (default 40 days).
 * Leaves other features (e.g. `vton_synthesize`, telemetry rows) untouched.
 *
 * @param {any} db
 * @param {number} [nowMs]
 * @param {number} [retentionDays]
 */
export async function sweepExpiredAiUsageRows(
  db,
  nowMs = Date.now(),
  retentionDays = AI_USAGE_RETENTION_DAYS
) {
  await ensureAiQuotaTableLazy(db);
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const days = Math.max(1, Math.floor(Number(retentionDays) || AI_USAGE_RETENTION_DAYS));
  const cutoffIso = new Date(currentMs - days * 24 * 60 * 60 * 1000).toISOString();
  const usageRes = await db
    .prepare("DELETE FROM ai_usage_logs WHERE feature = 'garment_vision' AND created_at < ?")
    .run(cutoffIso);
  const reservationRes = await db
    .prepare("DELETE FROM ai_quota_reservations WHERE feature = 'garment_vision' AND created_at < ?")
    .run(cutoffIso);
  return {
    deletedUsageRows: Number(usageRes?.changes ?? 0),
    deletedReservations: Number(reservationRes?.changes ?? 0),
    cutoffIso,
  };
}
