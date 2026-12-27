/**
 * server/pendingStorageDeletionService.js
 * ---------------------------------------------------------------------------
 * Durable outbox for post-erasure storage file deletions.
 * Compatible with both SQLite (`node:sqlite` / `sql.js`) and PostgreSQL via `dbAdapter.js`.
 */
import path from 'node:path';
import { storage as defaultStorage } from './db.js';
import {
  invalidateVtonCacheByOwnerPrefix,
  invalidateVtonCacheEntry,
} from './vtonService.js';

const SAFE_VTON_OWNER_PREFIX_RE = /^[a-zA-Z0-9_-]{1,80}$/;
// Exact owner-scoped VTON cache file shape produced by buildOwnerVtonCacheKey().
const SAFE_VTON_SCOPED_CACHE_FILE_RE = /^u-[a-zA-Z0-9_-]{1,64}\/(?:combo|base)-[0-9a-f]{64}\.json$/;

export const PENDING_STORAGE_DELETION_BATCH_LIMIT = 20;
export const STORAGE_DELETION_BASE_BACKOFF_MS = 15 * 60 * 1000;
export const STORAGE_DELETION_MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;

const initializedDbs = new WeakSet();

/**
 * @typedef {{
 *   deleteUpload?: (filename: string) => Promise<unknown>;
 *   deleteVtonCacheKey?: (key: string) => Promise<unknown>;
 *   deleteVtonCacheByOwnerPrefix?: (prefix: string) => Promise<unknown>;
 * }} StorageCleanupTarget
 */

// 삭제 대기 저장소 키 테이블을 만든다. 회원 식별자는 저장하지 않는다.
export async function ensurePendingStorageDeletionsTable(db) {
  if (!db || typeof db.exec !== 'function') return;
  if (initializedDbs.has(db)) return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS pending_storage_deletions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      storage_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_retry_at TEXT NOT NULL
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_pending_storage_deletions_next_retry
      ON pending_storage_deletions (next_retry_at, id)
  `);

  initializedDbs.add(db);
}

// 실패 횟수가 늘수록 다음 재시도 대기 시간을 두 배씩 늘린다.
export function computeStorageDeletionBackoffMs(attempts) {
  const safeAttempts = Math.max(1, Number(attempts) || 1);
  const exp = Math.min(10, safeAttempts - 1);
  return Math.min(STORAGE_DELETION_MAX_BACKOFF_MS, STORAGE_DELETION_BASE_BACKOFF_MS * 2 ** exp);
}

function normalizeUploadStorageKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const base = path.basename(trimmed);
  if (!base || base === '.' || base === '..') return null;
  if (trimmed === base || trimmed === `/uploads/${base}` || trimmed === `uploads/${base}`) {
    return `uploads/${base}`;
  }
  return null;
}

function normalizeVtonCacheStorageKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.startsWith('/') ||
    path.isAbsolute(trimmed)
  ) {
    return null;
  }
  const fileName = trimmed.endsWith('.json') ? trimmed : `${trimmed}.json`;
  if (fileName.includes('/') && !SAFE_VTON_SCOPED_CACHE_FILE_RE.test(fileName)) {
    return null;
  }
  return `vton-cache/${fileName}`;
}

function normalizeVtonPrefixStorageKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_VTON_OWNER_PREFIX_RE.test(trimmed)) return null;
  return `vton-cache-prefix/${trimmed}`;
}

// 계정 삭제 대상 파일 경로들을 중복 없는 저장소 키 목록으로 정리한다.
/**
 * @param {{
 *   uploadUrls?: string[];
 *   feedbackFileKeys?: string[];
 *   vtonCacheKeys?: string[];
 *   vtonOwnerPrefix?: string | null;
 *   vtonOwnerPrefixes?: Array<string | null | undefined>;
 * }} [input]
 */
export function buildPendingStorageKeys({
  uploadUrls = [],
  feedbackFileKeys = [],
  vtonCacheKeys = [],
  vtonOwnerPrefix = null,
  vtonOwnerPrefixes = [],
} = {}) {
  const keys = new Set();
  for (const url of uploadUrls || []) {
    const normalized = normalizeUploadStorageKey(url);
    if (normalized) keys.add(normalized);
  }
  for (const fbKey of feedbackFileKeys || []) {
    const normalized = normalizeUploadStorageKey(fbKey);
    if (normalized) keys.add(normalized);
  }
  for (const cacheKey of vtonCacheKeys || []) {
    const normalized = normalizeVtonCacheStorageKey(cacheKey);
    if (normalized) keys.add(normalized);
  }
  for (const prefix of [vtonOwnerPrefix, ...(vtonOwnerPrefixes || [])]) {
    if (!prefix) continue;
    const normalized = normalizeVtonPrefixStorageKey(prefix);
    if (normalized) keys.add(normalized);
  }
  return Array.from(keys);
}

// 같은 DB 트랜잭션 안에서 삭제할 저장소 키와 시각만 기록한다.
export async function enqueuePendingStorageDeletions(db, storageKeys, nowIso = new Date().toISOString()) {
  if (!db || !Array.isArray(storageKeys) || storageKeys.length === 0) return 0;
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO pending_storage_deletions (storage_key, created_at, attempts, next_retry_at)
     VALUES (?, ?, 0, ?)`
  );
  let queued = 0;
  for (const rawKey of storageKeys) {
    const key = String(rawKey || '').trim();
    if (!key) continue;
    await stmt.run(key, nowIso, nowIso);
    queued += 1;
  }
  return queued;
}

// 실패한 저장 요청에서 미리 올라간 업로드 파일을 삭제 대기 목록에 남긴다.
/**
 * @param {any} db
 * @param {Array<string | null | undefined>} uploadUrls
 * @returns {Promise<number>}
 */
export async function enqueuePendingUploadUrls(db, uploadUrls) {
  /** @type {string[]} */
  const cleanUrls = [];
  for (const raw of Array.isArray(uploadUrls) ? uploadUrls : []) {
    if (typeof raw === 'string' && raw.startsWith('/uploads/')) {
      cleanUrls.push(raw);
    }
  }
  if (!db || cleanUrls.length === 0) return 0;
  try {
    await ensurePendingStorageDeletionsTable(db);
    const keys = buildPendingStorageKeys({ uploadUrls: cleanUrls });
    return await enqueuePendingStorageDeletions(db, keys, new Date().toISOString());
  } catch (err) {
    console.warn('[StorageCleanup] Failed to enqueue rejected upload:', err?.message || err);
    return 0;
  }
}

function isAlreadyMissingError(err) {
  const code = err?.code;
  return code === 'ENOENT' || code === 404 || String(code || '') === '404';
}

async function isUploadStillReferenced(db, filename) {
  const imageUrl = `/uploads/${filename}`;
  const garmentRef = await db
    .prepare(
      'SELECT 1 FROM garments WHERE image_url = ? OR back_image_url = ? OR original_front_url = ? OR receipt_image_url = ? LIMIT 1'
    )
    .get(imageUrl, imageUrl, imageUrl, imageUrl);
  if (garmentRef) return true;

  const checkRef = await db
    .prepare('SELECT 1 FROM shopping_checks WHERE image_url = ? AND picture_released = 0 LIMIT 1')
    .get(imageUrl);
  return Boolean(checkRef);
}

// The immediate cleanup and hourly worker can see the same upload. Claim it
// with an expiring retry time, then do storage I/O outside the transaction.
// A referenced key is retired under the same row lock so a last-reference
// deletion racing this check can enqueue the file again.
async function claimUpload(db, key, nowMs) {
  if (!key.startsWith('uploads/')) return true;
  return db.transaction(async () => {
    const result = await db.prepare(
      `UPDATE pending_storage_deletions SET next_retry_at = ?
       WHERE storage_key = ? AND next_retry_at <= ?`
    ).run(new Date(nowMs + STORAGE_DELETION_BASE_BACKOFF_MS).toISOString(), key, new Date(nowMs).toISOString());
    if (!result.changes) return false;
    if (!(await isUploadStillReferenced(db, path.basename(key)))) return true;
    await db.prepare('DELETE FROM pending_storage_deletions WHERE storage_key = ?').run(key);
    return false;
  });
}

async function deleteStorageKeyOnce(db, targetStorage, storageKey) {
  const key = String(storageKey || '').trim();
  if (!key) return;

  if (key.startsWith('uploads/')) {
    const filename = path.basename(key.slice('uploads/'.length));
    if (!filename || key !== `uploads/${filename}`) return;
    if (await isUploadStillReferenced(db, filename)) return;
    try {
      await targetStorage.deleteUpload?.(filename);
    } catch (err) {
      if (!isAlreadyMissingError(err)) throw err;
    }
    return;
  }

  if (key.startsWith('vton-cache/')) {
    const cacheFile = key.slice('vton-cache/'.length);
    if (
      !cacheFile ||
      cacheFile.includes('..') ||
      cacheFile.includes('\\') ||
      cacheFile.startsWith('/') ||
      path.isAbsolute(cacheFile)
    ) {
      return;
    }
    if (cacheFile.includes('/') && !SAFE_VTON_SCOPED_CACHE_FILE_RE.test(cacheFile)) {
      return;
    }
    invalidateVtonCacheEntry(cacheFile.replace(/\.json$/i, ''));
    try {
      await targetStorage.deleteVtonCacheKey?.(cacheFile);
    } catch (err) {
      if (!isAlreadyMissingError(err)) throw err;
    }
    return;
  }

  if (key.startsWith('vton-cache-prefix/')) {
    const prefix = key.slice('vton-cache-prefix/'.length);
    if (!prefix || !SAFE_VTON_OWNER_PREFIX_RE.test(prefix)) return;
    invalidateVtonCacheByOwnerPrefix(prefix);
    try {
      await targetStorage.deleteVtonCacheByOwnerPrefix?.(prefix);
    } catch (err) {
      if (!isAlreadyMissingError(err)) throw err;
    }
  }
}

// 방금 기록한 저장소 키들을 바로 삭제하고, 실패한 키는 대기 시간을 늘려 남긴다.
/**
 * @param {any} db
 * @param {string[]} storageKeys
 * @param {{ nowMs?: number; storage?: StorageCleanupTarget }} [options]
 */
export async function processPendingStorageDeletionKeys(db, storageKeys, options = {}) {
  const { nowMs = Date.now(), storage: targetStorage = defaultStorage } = options;
  if (!db || !Array.isArray(storageKeys) || storageKeys.length === 0) {
    return { attempted: 0, deleted: 0, failed: 0 };
  }
  await ensurePendingStorageDeletionsTable(db);

  let deleted = 0;
  let failed = 0;
  for (const key of storageKeys) {
    try {
      if (!(await claimUpload(db, key, nowMs))) continue;
      await deleteStorageKeyOnce(db, targetStorage, key);
      await db.prepare('DELETE FROM pending_storage_deletions WHERE storage_key = ?').run(key);
      deleted += 1;
    } catch (err) {
      const nextRetryIso = new Date(nowMs + computeStorageDeletionBackoffMs(1)).toISOString();
      await db
        .prepare(
          `UPDATE pending_storage_deletions
           SET attempts = attempts + 1, next_retry_at = ?
           WHERE storage_key = ?`
        )
        .run(nextRetryIso, key);
      failed += 1;
      console.warn('[StorageCleanup] Failed to delete storage key, will retry:', key, err?.message || err);
    }
  }
  return { attempted: storageKeys.length, deleted, failed };
}

// 매시간 실행 시 남은 저장소 키를 최대 20건까지 다시 삭제한다.
/**
 * @param {any} db
 * @param {{ nowMs?: number; limit?: number; storage?: StorageCleanupTarget }} [options]
 */
export async function sweepPendingStorageDeletions(db, options = {}) {
  const {
    nowMs = Date.now(),
    limit = PENDING_STORAGE_DELETION_BATCH_LIMIT,
    storage: targetStorage = defaultStorage,
  } = options;
  if (!db || typeof db.prepare !== 'function') {
    return { scanned: 0, deleted: 0, failed: 0 };
  }
  await ensurePendingStorageDeletionsTable(db);

  const batchLimit = Math.max(
    1,
    Math.min(PENDING_STORAGE_DELETION_BATCH_LIMIT, Number(limit) || PENDING_STORAGE_DELETION_BATCH_LIMIT)
  );
  const nowIso = new Date(nowMs).toISOString();
  const rows = await db
    .prepare(
      `SELECT id, storage_key, attempts, next_retry_at, created_at
       FROM pending_storage_deletions
       WHERE next_retry_at <= ?
       ORDER BY next_retry_at ASC, id ASC
       LIMIT ?`
    )
    .all(nowIso, batchLimit);

  let deleted = 0;
  let failed = 0;
  for (const row of rows || []) {
    try {
      if (!(await claimUpload(db, row.storage_key, nowMs))) continue;
      await deleteStorageKeyOnce(db, targetStorage, row.storage_key);
      await db.prepare('DELETE FROM pending_storage_deletions WHERE id = ?').run(row.id);
      deleted += 1;
    } catch (err) {
      const nextAttempts = Math.max(0, Number(row.attempts) || 0) + 1;
      const nextRetryIso = new Date(
        nowMs + computeStorageDeletionBackoffMs(nextAttempts)
      ).toISOString();
      await db
        .prepare('UPDATE pending_storage_deletions SET attempts = ?, next_retry_at = ? WHERE id = ?')
        .run(nextAttempts, nextRetryIso, row.id);
      failed += 1;
      console.warn(
        '[StorageCleanup] Retry failed for storage key:',
        row.storage_key,
        err?.message || err
      );
    }
  }

  return { scanned: (rows || []).length, deleted, failed };
}
