/**
 * server/rateLimitStore.js
 * ---------------------------------------------------------------------------
 * Multi-instance Cloud Run scale hardening: DB-backed shared rate limiting and
 * distributed TTL locks (compatible with both SQLite and Cloud SQL PostgreSQL 16).
 */

const initializedDbs = new WeakSet();

export async function ensureScaleGuardTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS rate_limit_buckets (
      bucket_key TEXT PRIMARY KEY,
      window_start_ms BIGINT NOT NULL,
      count INTEGER NOT NULL DEFAULT 1,
      expires_at_ms BIGINT NOT NULL
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_rate_limit_expires
      ON rate_limit_buckets (expires_at_ms)
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS distributed_locks (
      lock_key TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      expires_at_ms BIGINT NOT NULL
    )
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureScaleGuardTables(db);
}

const RATE_LIMIT_ATOMIC_UPSERT_SQL = `INSERT INTO rate_limit_buckets (bucket_key, window_start_ms, count, expires_at_ms)
  VALUES (?, ?, 1, ?)
  ON CONFLICT(bucket_key) DO UPDATE SET
    window_start_ms = CASE
      WHEN rate_limit_buckets.expires_at_ms <= excluded.window_start_ms
      THEN excluded.window_start_ms
      ELSE rate_limit_buckets.window_start_ms
    END,
    count = CASE
      WHEN rate_limit_buckets.expires_at_ms <= excluded.window_start_ms THEN 1
      WHEN rate_limit_buckets.count > ? THEN rate_limit_buckets.count
      ELSE rate_limit_buckets.count + 1
    END,
    expires_at_ms = CASE
      WHEN rate_limit_buckets.expires_at_ms <= excluded.window_start_ms
      THEN excluded.expires_at_ms
      ELSE rate_limit_buckets.expires_at_ms
    END`;

/**
 * Atomically checks and increments a shared DB-backed fixed-window rate bucket.
 *
 * @param {any} db
 * @param {string} bucketKey
 * @param {{ maxCount: number; windowMs: number; nowMs?: number; onlyIf?: ((txDb: any) => Promise<boolean>) | null }} options
 *   `onlyIf` runs in the same transaction, before the write; false leaves no bucket behind and answers null.
 */
export async function consumeDistributedRateLimit(
  db,
  bucketKey,
  { maxCount = 60, windowMs = 60_000, nowMs = Date.now(), onlyIf = null } = {}
) {
  await ensureLazy(db);
  const key = String(bucketKey || '').trim().slice(0, 160);
  if (!key) {
    return { allowed: true, count: 0, remaining: maxCount, retryAfterSec: 0 };
  }
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const safeMax = Math.max(1, Math.floor(Number(maxCount) || 60));
  const safeWindow = Math.max(1000, Math.floor(Number(windowMs) || 60_000));
  const expiresAt = currentMs + safeWindow;

  const work = async (txDb) => {
    if (onlyIf && !(await onlyIf(txDb))) return null;
    await txDb.prepare(RATE_LIMIT_ATOMIC_UPSERT_SQL).run(key, currentMs, expiresAt, safeMax);
    const row = await txDb
      .prepare('SELECT window_start_ms, count, expires_at_ms FROM rate_limit_buckets WHERE bucket_key = ?')
      .get(key);

    const rawCount = Number(row?.count || 1);
    const rowExpiresAt = Number(row?.expires_at_ms || expiresAt);
    if (rawCount > safeMax) {
      const retryAfterSec = Math.max(1, Math.ceil((rowExpiresAt - currentMs) / 1000));
      return { allowed: false, count: safeMax, remaining: 0, retryAfterSec };
    }
    return {
      allowed: true,
      count: rawCount,
      remaining: Math.max(0, safeMax - rawCount),
      retryAfterSec: 0,
    };
  };

  return typeof db.transaction === 'function' ? db.transaction(work) : work(db);
}

/**
 * Acquires a shared TTL-bounded distributed lock across Cloud Run instances
 * (e.g. preventing duplicate concurrent VTON runs for identical outfit hashes).
 */
export async function acquireDistributedLock(
  db,
  lockKey,
  { ownerId = 'worker', ttlMs = 90_000, nowMs = Date.now() } = {}
) {
  await ensureLazy(db);
  const key = String(lockKey || '').trim().slice(0, 160);
  const owner = String(ownerId || 'worker').trim().slice(0, 80);
  const currentMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const expiresAt = currentMs + Math.max(1000, Math.floor(Number(ttlMs) || 90_000));

  const work = async (txDb) => {
    const existing = await txDb
      .prepare('SELECT owner_id, expires_at_ms FROM distributed_locks WHERE lock_key = ?')
      .get(key);

    if (existing && currentMs < Number(existing.expires_at_ms || 0) && existing.owner_id !== owner) {
      return {
        acquired: false,
        ownerId: String(existing.owner_id),
        expiresAtMs: Number(existing.expires_at_ms),
      };
    }

    await txDb
      .prepare(
        `INSERT INTO distributed_locks (lock_key, owner_id, expires_at_ms)
         VALUES (?, ?, ?)
         ON CONFLICT(lock_key) DO UPDATE SET
           owner_id = excluded.owner_id,
           expires_at_ms = excluded.expires_at_ms`
      )
      .run(key, owner, expiresAt);

    return { acquired: true, ownerId: owner, expiresAtMs: expiresAt };
  };

  return typeof db.transaction === 'function' ? db.transaction(work) : work(db);
}

/**
 * Releases a distributed lock, optionally scoped to the current ownerId.
 *
 * @param {any} db
 * @param {string} lockKey
 * @param {string | null} [ownerId]
 */
export async function releaseDistributedLock(db, lockKey, ownerId = null) {
  await ensureLazy(db);
  const key = String(lockKey || '').trim().slice(0, 160);
  if (!key) return false;
  if (ownerId) {
    await db
      .prepare('DELETE FROM distributed_locks WHERE lock_key = ? AND owner_id = ?')
      .run(key, String(ownerId));
  } else {
    await db.prepare('DELETE FROM distributed_locks WHERE lock_key = ?').run(key);
  }
  return true;
}
