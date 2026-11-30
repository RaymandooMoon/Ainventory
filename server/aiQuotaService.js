/**
 * server/aiQuotaService.js
 * ---------------------------------------------------------------------------
 * DB-backed 24-hour rolling quota and usage telemetry service for paid AI
 * endpoints (VTON synthesis, garment vision analysis, onboarding photo vision).
 * Compatible with both SQLite (`node:sqlite` / `sql.js`) and PostgreSQL 16 via
 * `server/dbAdapter.js`.
 */

export const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_FEATURE_LIMITS = Object.freeze({
  vton_synthesize: 25,
  garment_vision: 40,
  onboarding_vision: 10,
});

const FEATURE_ENV_KEYS = Object.freeze({
  vton_synthesize: 'CBT_DAILY_VTON_LIMIT',
  garment_vision: 'CBT_DAILY_VISION_LIMIT',
  onboarding_vision: 'CBT_DAILY_ONBOARDING_LIMIT',
});

/** @type {WeakSet<object>} */
const initializedDbs = new WeakSet();

/**
 * Resolves the configured 24-hour unit cap for a feature from environment variables.
 * Evaluates dynamically so runtime/test env overrides take effect immediately.
 * @param {string} feature
 * @returns {number}
 */
export function resolveDailyQuotaLimit(feature) {
  const key = String(feature || '').trim();
  const envName = FEATURE_ENV_KEYS[key];
  const fallback = DEFAULT_FEATURE_LIMITS[key] ?? 25;
  if (envName) {
    const raw = process.env[envName];
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.floor(parsed);
      }
    }
  }
  return fallback;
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

function computeResetAtIso(oldestCreatedAt, nowMs) {
  if (typeof oldestCreatedAt === 'string' && oldestCreatedAt.trim()) {
    const parsed = Date.parse(oldestCreatedAt);
    if (Number.isFinite(parsed)) {
      return new Date(parsed + QUOTA_WINDOW_MS).toISOString();
    }
  }
  return new Date(nowMs + QUOTA_WINDOW_MS).toISOString();
}

/**
 * Atomically checks a user's rolling 24-hour AI usage for `feature` and records
 * consumption if allowed. Admins (`role === 'admin'`) bypass quota caps while
 * still logging usage for observability and cost tracking.
 *
 * @param {any} db
 * @param {{
 *   userId: string | number;
 *   role?: string | null;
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
 *   resetAtIso: string;
 * }>}
 */
export async function checkAndConsumeAiQuota(
  db,
  { userId, role = 'member', feature, units = 1, meta = null, nowMs = Date.now() }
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
  const limit = resolveDailyQuotaLimit(normalizedFeature);
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const nowIso = new Date(currentMs).toISOString();
  const sinceIso = new Date(currentMs - QUOTA_WINDOW_MS).toISOString();
  const metaJson = serializeMeta(meta);

  const runWork = async (txDb) => {
    const usageRow = await txDb
      .prepare(
        `SELECT
           COALESCE(SUM(units), 0) AS used_units,
           MIN(created_at) AS oldest_created_at
         FROM ai_usage_logs
         WHERE user_id = ?
           AND feature = ?
           AND status = 'ok'
           AND created_at >= ?`
      )
      .get(normalizedUserId, normalizedFeature, sinceIso);

    const usedBefore = Math.max(0, Number(usageRow?.used_units ?? 0));
    const resetAtIso = computeResetAtIso(usageRow?.oldest_created_at, currentMs);

    if (!isAdmin && usedBefore + normalizedUnits > limit) {
      return {
        allowed: false,
        used: usedBefore,
        limit,
        remaining: Math.max(0, limit - usedBefore),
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
    const effectiveResetAtIso =
      usageRow?.oldest_created_at ? resetAtIso : new Date(currentMs + QUOTA_WINDOW_MS).toISOString();

    return {
      allowed: true,
      used: usedAfter,
      limit,
      remaining: Math.max(0, limit - usedAfter),
      resetAtIso: effectiveResetAtIso,
    };
  };

  if (typeof db.transaction === 'function') {
    return db.transaction(runWork);
  }
  return runWork(db);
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

  const byFeature = {};
  let totalCalls = 0;
  let totalUnits = 0;

  for (const row of featureRows || []) {
    const featureKey = String(row.feature || 'unknown');
    const calls = Number(row.call_count || 0);
    const units = Number(row.total_units || 0);
    byFeature[featureKey] = { calls, units };
    totalCalls += calls;
    totalUnits += units;
  }

  return {
    sinceIso: cutoffIso,
    totalCalls,
    totalUnits,
    byFeature,
    uniqueUsers: Number(uniqueRow?.unique_users || 0),
  };
}
