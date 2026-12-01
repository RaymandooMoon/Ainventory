/**
 * server/aiQuotaService.js
 * ---------------------------------------------------------------------------
 * DB-backed rolling quota, tier-aware Free/Pro limits, automatic failure
 * refund, and usage telemetry service for paid AI endpoints (VTON synthesis,
 * garment vision analysis, onboarding photo vision).
 * Compatible with both SQLite (`node:sqlite` / `sql.js`) and PostgreSQL 16 via
 * `server/dbAdapter.js`.
 */

export const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MONTHLY_QUOTA_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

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

export function normalizeQuotaTier(rawTier) {
  const clean = String(rawTier || '').trim().toLowerCase();
  if (clean === 'pro' || clean === 'premium') return 'pro';
  if (clean === 'free') return 'free';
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
  } catch {
    return null;
  }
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
    nowMs = Date.now(),
  }
) {
  await ensureAiQuotaTableLazy(db);

  const normalizedUserId = String(userId ?? '').trim();
  const normalizedFeature = String(feature || '').trim();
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

  const runWork = async (txDb) => {
    const usageRow = await txDb
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS used_units,
           MIN(CASE WHEN status = 'ok' THEN created_at ELSE NULL END) AS oldest_created_at
         FROM ai_usage_logs
         WHERE user_id = ?
           AND feature = ?
           AND status IN ('ok', 'refunded')
           AND created_at >= ?`
      )
      .get(normalizedUserId, normalizedFeature, sinceIso);

    const usedBefore = Math.max(0, Number(usageRow?.used_units ?? 0));
    const resetAtIso = computeResetAtIso(usageRow?.oldest_created_at, currentMs, windowMs);

    if (!isAdmin && usedBefore + normalizedUnits > limit) {
      return {
        allowed: false,
        used: usedBefore,
        limit,
        remaining: Math.max(0, limit - usedBefore),
        period,
        tier,
        resetAtIso,
      };
    }

    await txDb
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
         VALUES (?, ?, ?, 'ok', ?, ?)`
      )
      .run(normalizedUserId, normalizedFeature, normalizedUnits, metaJson, nowIso);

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
    };
  };

  if (typeof db.transaction === 'function') {
    return db.transaction(runWork);
  }
  return runWork(db);
}

/**
 * Refunds consumed AI quota units when an upstream AI generation job fails,
 * ensuring failed syntheses never permanently consume the user's quota.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   feature: string;
 *   units?: number;
 *   reason?: string;
 *   meta?: Record<string, unknown> | null;
 *   nowMs?: number;
 * }} params
 */
export async function refundAiQuotaUnit(
  db,
  { userId, feature, units = 1, reason = 'generation_failed', meta = null, nowMs = Date.now() }
) {
  await ensureAiQuotaTableLazy(db);
  const normalizedUserId = String(userId ?? '').trim();
  const normalizedFeature = String(feature || '').trim();
  const refundUnits = Math.max(1, Math.floor(Number(units) || 1));
  if (!normalizedUserId || !normalizedFeature) {
    return { refunded: false, units: 0 };
  }
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(currentMs).toISOString();
  const metaJson = serializeMeta({
    ...(meta && typeof meta === 'object' ? meta : {}),
    reason,
  });

  await db
    .prepare(
      `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
       VALUES (?, ?, ?, 'refunded', ?, ?)`
    )
    .run(normalizedUserId, normalizedFeature, refundUnits, metaJson, nowIso);

  return { refunded: true, units: refundUnits, refundedAtIso: nowIso };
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
  const effectiveTier = isAdmin ? 'pro' : normalizeQuotaTier(subscriptionTier) === 'pro' ? 'pro' : 'free';
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();

  const readFeature = async (feature) => {
    const policy = resolveTierQuotaPolicy(feature, effectiveTier);
    const sinceIso = new Date(currentMs - policy.windowMs).toISOString();
    const row = await db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'ok' THEN units WHEN status = 'refunded' THEN -ABS(units) ELSE 0 END), 0) AS used_units,
           COALESCE(SUM(CASE WHEN status = 'refunded' THEN ABS(units) ELSE 0 END), 0) AS refunded_units,
           MIN(CASE WHEN status = 'ok' THEN created_at ELSE NULL END) AS oldest_created_at
         FROM ai_usage_logs
         WHERE user_id = ?
           AND feature = ?
           AND status IN ('ok', 'refunded')
           AND created_at >= ?`
      )
      .get(normalizedUserId, feature, sinceIso);

    const used = Math.max(0, Number(row?.used_units ?? 0));
    const refunded = Math.max(0, Number(row?.refunded_units ?? 0));
    const remaining = isAdmin ? policy.limit : Math.max(0, policy.limit - used);
    const resetAtIso = computeResetAtIso(row?.oldest_created_at, currentMs, policy.windowMs);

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

  const [vton, vision] = await Promise.all([
    readFeature('vton_synthesize'),
    readFeature('garment_vision'),
  ]);

  return {
    tier: effectiveTier,
    isAdmin,
    vton,
    vision,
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
