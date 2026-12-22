/**
 * server/partnerApi/metering.js
 * ---------------------------------------------------------------------------
 * Partner API metering:
 *   1. In-process per-minute sliding-window rate limiter (`429` + `Retry-After`).
 *   2. Atomic monthly call count & KRW cost cap reservation in `partner_api_usage`
 *      (`402 { error: 'MONTHLY_CAP_REACHED' }`), safe under concurrency on both
 *      SQLite (`node:sqlite` / `sql.js`) and PostgreSQL 16 via `server/dbAdapter.js`.
 *
 * Zero imports from member, wardrobe, garment, or user services.
 */

export const DEFAULT_SANDBOX_COST_KRW = 150;
export const PER_MINUTE_WINDOW_MS = 60_000;
const MAX_RATE_BUCKETS = 4096;

/** @type {WeakSet<object>} */
const initializedDbs = new WeakSet();

/**
 * Ensures the `partner_api_usage` table exists on both SQLite and PostgreSQL.
 * @param {any} db
 */
export async function ensurePartnerUsageTables(db) {
  if (!db || typeof db.exec !== 'function') {
    throw new TypeError('ensurePartnerUsageTables requires a valid database adapter');
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS partner_api_usage (
      key_id TEXT NOT NULL,
      month TEXT NOT NULL,
      calls INTEGER NOT NULL DEFAULT 0,
      cost_krw INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (key_id, month)
    )
  `);

  initializedDbs.add(db);
}

async function ensureTablesLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensurePartnerUsageTables(db);
}

/**
 * Formats UTC month string `'YYYY-MM'`.
 * @param {number} [nowMs]
 * @returns {string}
 */
export function currentUtcMonth(nowMs = Date.now()) {
  const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  return new Date(ts).toISOString().slice(0, 7);
}

/**
 * Reads per-call estimated KRW cost from `SANDBOX_COST_KRW` (non-negative integer).
 * @param {Record<string, string | undefined>} [env]
 * @returns {number}
 */
export function resolveSandboxCostKrw(env = process.env) {
  const raw = env?.SANDBOX_COST_KRW;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_SANDBOX_COST_KRW;
  }
  const parsed = Number(String(raw).trim());
  if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
    return DEFAULT_SANDBOX_COST_KRW;
  }
  return parsed;
}

/**
 * Creates an in-process bounded sliding-window per-minute rate limiter.
 * @param {{ windowMs?: number; maxBuckets?: number }} [options]
 */
export function createPerMinuteLimiter({
  windowMs = PER_MINUTE_WINDOW_MS,
  maxBuckets = MAX_RATE_BUCKETS,
} = {}) {
  /** @type {Map<string, number[]>} */
  const buckets = new Map();
  const safeWindowMs = Math.max(1000, Math.floor(Number(windowMs) || PER_MINUTE_WINDOW_MS));
  const safeMaxBuckets = Math.max(16, Math.floor(Number(maxBuckets) || MAX_RATE_BUCKETS));

  function sweep(nowMs, key) {
    if (buckets.size > 256) {
      for (const [k, stamps] of buckets.entries()) {
        const active = stamps.filter((t) => nowMs - t < safeWindowMs);
        if (active.length === 0) buckets.delete(k);
        else buckets.set(k, active);
      }
    }
    while (!buckets.has(key) && buckets.size >= safeMaxBuckets) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  /**
   * @param {string} bucketKey
   * @param {number} limit
   * @param {number} [nowMs]
   */
  function consume(bucketKey, limit, nowMs = Date.now()) {
    const key = String(bucketKey || '').trim();
    const safeLimit = Math.max(1, Math.floor(Number(limit) || 1));
    const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    sweep(currentMs, key);

    const existing = buckets.get(key) || [];
    const active = existing.filter((t) => currentMs - t < safeWindowMs);

    if (active.length >= safeLimit) {
      buckets.set(key, active);
      const oldest = active[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + safeWindowMs - currentMs) / 1000));
      return {
        allowed: false,
        count: active.length,
        limit: safeLimit,
        remaining: 0,
        retryAfterSec,
      };
    }

    const updated = [...active, currentMs];
    buckets.set(key, updated);
    return {
      allowed: true,
      count: updated.length,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - updated.length),
      retryAfterSec: 0,
    };
  }

  function reset() {
    buckets.clear();
  }

  return { consume, reset };
}

/**
 * Pure helper evaluating whether adding `(callsDelta, costKrwDelta)` fits within
 * monthly call and KRW cost caps.
 *
 * @param {{
 *   currentCalls: number;
 *   currentCostKrw: number;
 *   callsDelta?: number;
 *   costKrwDelta: number;
 *   monthlyCallLimit: number;
 *   monthlyCostCapKrw: number;
 * }} params
 */
export function evaluateMonthlyCap({
  currentCalls,
  currentCostKrw,
  callsDelta = 1,
  costKrwDelta,
  monthlyCallLimit,
  monthlyCostCapKrw,
}) {
  const usedCalls = Math.max(0, Math.floor(Number(currentCalls) || 0));
  const usedCost = Math.max(0, Math.floor(Number(currentCostKrw) || 0));
  const addCalls = Math.max(1, Math.floor(Number(callsDelta) || 1));
  const addCost = Math.max(0, Math.floor(Number(costKrwDelta) || 0));
  const callLimit = Math.max(1, Math.floor(Number(monthlyCallLimit) || 1));
  const costCap = Math.max(0, Math.floor(Number(monthlyCostCapKrw) || 0));

  const nextCalls = usedCalls + addCalls;
  const nextCost = usedCost + addCost;
  if (nextCalls > callLimit || nextCost > costCap) {
    return {
      allowed: false,
      error: 'MONTHLY_CAP_REACHED',
      calls: usedCalls,
      costKrw: usedCost,
      remainingCalls: Math.max(0, callLimit - usedCalls),
      remainingCostKrw: Math.max(0, costCap - usedCost),
    };
  }

  return {
    allowed: true,
    error: null,
    calls: nextCalls,
    costKrw: nextCost,
    remainingCalls: Math.max(0, callLimit - nextCalls),
    remainingCostKrw: Math.max(0, costCap - nextCost),
  };
}

async function runInTransaction(db, work) {
  if (typeof db.transaction === 'function') {
    return db.transaction(work);
  }
  return work(db);
}

async function lockPartnerMonth(txDb, keyId, month) {
  if (txDb?.dialect !== 'postgres') return;
  await txDb
    .prepare('SELECT pg_advisory_xact_lock(hashtext(CAST(? AS TEXT)))')
    .get(`partner_usage|${keyId}|${month}`);
}

/**
 * Atomically reserves `callsDelta` (default 1) and `costKrwDelta` for `(keyId, month)`
 * BEFORE work begins. Refuses without mutating counters if either `monthlyCallLimit`
 * or `monthlyCostCapKrw` would be exceeded.
 *
 * @param {any} db
 * @param {{
 *   keyId: string;
 *   month?: string;
 *   callsDelta?: number;
 *   costKrwDelta: number;
 *   monthlyCallLimit: number;
 *   monthlyCostCapKrw: number;
 * }} params
 */
export async function reservePartnerUsage(
  db,
  {
    keyId,
    month = currentUtcMonth(),
    callsDelta = 1,
    costKrwDelta,
    monthlyCallLimit,
    monthlyCostCapKrw,
  }
) {
  await ensureTablesLazy(db);

  const cleanKeyId = String(keyId || '').trim();
  const cleanMonth = String(month || '').trim();
  if (!cleanKeyId) throw new TypeError('reservePartnerUsage requires keyId');
  if (!/^\d{4}-\d{2}$/.test(cleanMonth)) {
    throw new TypeError('reservePartnerUsage requires month in YYYY-MM format');
  }

  const addCalls = Math.max(1, Math.floor(Number(callsDelta) || 1));
  const addCost = Math.max(0, Math.floor(Number(costKrwDelta) || 0));
  const callLimit = Math.max(1, Math.floor(Number(monthlyCallLimit) || 1));
  const costCap = Math.max(0, Math.floor(Number(monthlyCostCapKrw) || 0));

  return runInTransaction(db, async (txDb) => {
    await lockPartnerMonth(txDb, cleanKeyId, cleanMonth);

    await txDb
      .prepare(
        `INSERT OR IGNORE INTO partner_api_usage (key_id, month, calls, cost_krw)
         VALUES (?, ?, 0, 0)`
      )
      .run(cleanKeyId, cleanMonth);

    const updated = await txDb
      .prepare(
        `UPDATE partner_api_usage
         SET calls = calls + ?,
             cost_krw = cost_krw + ?
         WHERE key_id = ?
           AND month = ?
           AND calls + ? <= ?
           AND cost_krw + ? <= ?`
      )
      .run(addCalls, addCost, cleanKeyId, cleanMonth, addCalls, callLimit, addCost, costCap);

    const row = await txDb
      .prepare(
        `SELECT calls, cost_krw
         FROM partner_api_usage
         WHERE key_id = ? AND month = ?`
      )
      .get(cleanKeyId, cleanMonth);

    const calls = Math.max(0, Number(row?.calls ?? 0));
    const costKrw = Math.max(0, Number(row?.cost_krw ?? 0));
    const reserved = Number(updated?.changes ?? 0) === 1;

    return {
      allowed: reserved,
      error: reserved ? null : 'MONTHLY_CAP_REACHED',
      month: cleanMonth,
      calls,
      costKrw,
      remainingCalls: Math.max(0, callLimit - calls),
      remainingCostKrw: Math.max(0, costCap - costKrw),
    };
  });
}

/**
 * Releases a previously reserved call/cost when live work could not start.
 * Clamped at 0 so counters can never become negative.
 *
 * @param {any} db
 * @param {{ keyId: string; month?: string; callsDelta?: number; costKrwDelta: number }} params
 */
export async function releasePartnerUsageReservation(
  db,
  { keyId, month = currentUtcMonth(), callsDelta = 1, costKrwDelta }
) {
  await ensureTablesLazy(db);

  const cleanKeyId = String(keyId || '').trim();
  const cleanMonth = String(month || '').trim();
  const subCalls = Math.max(1, Math.floor(Number(callsDelta) || 1));
  const subCost = Math.max(0, Math.floor(Number(costKrwDelta) || 0));

  return runInTransaction(db, async (txDb) => {
    await lockPartnerMonth(txDb, cleanKeyId, cleanMonth);
    await txDb
      .prepare(
        `UPDATE partner_api_usage
         SET calls = CASE WHEN calls >= ? THEN calls - ? ELSE 0 END,
             cost_krw = CASE WHEN cost_krw >= ? THEN cost_krw - ? ELSE 0 END
         WHERE key_id = ? AND month = ?`
      )
      .run(subCalls, subCalls, subCost, subCost, cleanKeyId, cleanMonth);
  });
}

/**
 * Reads a key's current month usage and remaining limits.
 *
 * @param {any} db
 * @param {{
 *   keyId: string;
 *   month?: string;
 *   monthlyCallLimit: number;
 *   monthlyCostCapKrw: number;
 * }} params
 */
export async function getPartnerMonthlyUsage(
  db,
  { keyId, month = currentUtcMonth(), monthlyCallLimit, monthlyCostCapKrw }
) {
  await ensureTablesLazy(db);

  const cleanKeyId = String(keyId || '').trim();
  const cleanMonth = String(month || '').trim();
  const callLimit = Math.max(1, Math.floor(Number(monthlyCallLimit) || 1));
  const costCap = Math.max(0, Math.floor(Number(monthlyCostCapKrw) || 0));

  const row = await db
    .prepare(
      `SELECT calls, cost_krw
       FROM partner_api_usage
       WHERE key_id = ? AND month = ?`
    )
    .get(cleanKeyId, cleanMonth);

  const calls = Math.max(0, Number(row?.calls ?? 0));
  const costKrw = Math.max(0, Number(row?.cost_krw ?? 0));

  return {
    month: cleanMonth,
    calls,
    costKrw,
    remainingCalls: Math.max(0, callLimit - calls),
    remainingCostKrw: Math.max(0, costCap - costKrw),
  };
}
