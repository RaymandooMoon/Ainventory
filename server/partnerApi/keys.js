/**
 * server/partnerApi/keys.js
 * ---------------------------------------------------------------------------
 * Sandbox-only B2B Virtual Try-On (VTON) partner API key store & verifier.
 *
 * Security invariants:
 *   - Full keys (`invtry_sbx_<32 random url-safe chars>`) are NEVER stored in
 *     the database and NEVER logged; only `key_prefix` (first 8 chars) and
 *     `key_hash` (SHA-256 hex of the full key) are persisted.
 *   - Mode is strictly `'sandbox'` — `'live'` is rejected at validation, DB
 *     CHECK constraint, and authentication time.
 *   - Verification always uses constant-time SHA-256 digest comparison.
 *   - Zero imports from member, wardrobe, garment, or user services.
 */

import crypto from 'node:crypto';

export const PARTNER_KEY_MODE_SANDBOX = 'sandbox';
export const PARTNER_KEY_PREFIX_SANDBOX = 'invtry_sbx_';
export const PARTNER_KEY_RANDOM_CHARS = 32;
export const PARTNER_KEY_LOOKUP_PREFIX_LEN = 8;

export const DEFAULT_PER_MINUTE_LIMIT = 10;
export const DEFAULT_MONTHLY_CALL_LIMIT = 500;
export const DEFAULT_MONTHLY_COST_CAP_KRW = 100_000;

const MAX_PARTNER_NAME_LEN = 120;
const MAX_PER_MINUTE_LIMIT = 10_000;
const MAX_MONTHLY_CALL_LIMIT = 10_000_000;
const MAX_MONTHLY_COST_CAP_KRW = 1_000_000_000;

const SANDBOX_KEY_RE = /^invtry_sbx_[A-Za-z0-9_-]{32}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

/** @type {WeakSet<object>} */
const initializedDbs = new WeakSet();

function stripControlChars(input) {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    out += code > 0x1f && code !== 0x7f ? ch : ' ';
  }
  return out;
}

/**
 * Ensures the `partner_api_keys` table and `key_prefix` lookup index exist.
 * Compatible with SQLite (`node:sqlite` / `sql.js`) and PostgreSQL 16 via `dbAdapter.js`.
 * @param {any} db
 */
export async function ensurePartnerKeyTables(db) {
  if (!db || typeof db.exec !== 'function') {
    throw new TypeError('ensurePartnerKeyTables requires a valid database adapter');
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS partner_api_keys (
      id TEXT PRIMARY KEY,
      partner_name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL DEFAULT 'sandbox' CHECK (mode = 'sandbox'),
      per_minute_limit INTEGER NOT NULL,
      monthly_call_limit INTEGER NOT NULL,
      monthly_cost_cap_krw INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_partner_api_keys_prefix
      ON partner_api_keys (key_prefix)
  `);

  initializedDbs.add(db);
}

async function ensureTablesLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensurePartnerKeyTables(db);
}

/**
 * Generates a fresh sandbox key: `invtry_sbx_<32 random url-safe chars>` (192 bits of entropy).
 * @returns {string}
 */
export function generateSandboxApiKey() {
  const secretPart = crypto.randomBytes(24).toString('base64url');
  return `${PARTNER_KEY_PREFIX_SANDBOX}${secretPart}`;
}

/**
 * Returns the first 8 characters of a key for indexed lookup and safe logging.
 * @param {string} rawKey
 * @returns {string}
 */
export function extractKeyPrefix(rawKey) {
  return String(rawKey || '').slice(0, PARTNER_KEY_LOOKUP_PREFIX_LEN);
}

/**
 * Computes lowercase SHA-256 hex digest of a full partner API key.
 * @param {string} rawKey
 * @returns {string}
 */
export function hashPartnerApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey ?? ''), 'utf8').digest('hex');
}

/**
 * Validates that a key matches `invtry_sbx_<32 url-safe chars>` (rejects `invtry_live_*`).
 * @param {unknown} rawKey
 * @returns {boolean}
 */
export function isValidSandboxKeyFormat(rawKey) {
  return typeof rawKey === 'string' && SANDBOX_KEY_RE.test(rawKey);
}

/**
 * Constant-time equality check between two lowercase 64-char SHA-256 hex hashes.
 * @param {unknown} expectedHex
 * @param {unknown} providedHex
 * @returns {boolean}
 */
export function constantTimeHashEquals(expectedHex, providedHex) {
  if (typeof expectedHex !== 'string' || typeof providedHex !== 'string') return false;
  const a = expectedHex.trim().toLowerCase();
  const b = providedHex.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(a) || !SHA256_HEX_RE.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function normalizePartnerName(rawName) {
  if (typeof rawName !== 'string') {
    throw new TypeError('partnerName must be a non-empty string');
  }
  const cleaned = stripControlChars(rawName).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > MAX_PARTNER_NAME_LEN) {
    throw new RangeError(`partnerName must be 1..${MAX_PARTNER_NAME_LEN} characters`);
  }
  return cleaned;
}

function normalizePositiveInt(value, fieldName, fallback, maxVal) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > maxVal) {
    throw new RangeError(`${fieldName} must be an integer between 1 and ${maxVal}`);
  }
  return n;
}

function assertSandboxMode(mode) {
  const normalized = String(mode ?? PARTNER_KEY_MODE_SANDBOX).trim().toLowerCase();
  if (normalized !== PARTNER_KEY_MODE_SANDBOX) {
    throw Object.assign(
      new Error('Only sandbox mode partner keys are supported; live mode is rejected.'),
      { code: 'LIVE_MODE_FORBIDDEN' }
    );
  }
  return PARTNER_KEY_MODE_SANDBOX;
}

/**
 * Maps a raw DB row into a public-safe key record (NEVER includes `key_hash`).
 * @param {any} row
 */
export function toPartnerKeyRecord(row) {
  return {
    id: String(row.id),
    partnerName: String(row.partner_name),
    keyPrefix: String(row.key_prefix),
    mode: String(row.mode),
    perMinuteLimit: Number(row.per_minute_limit),
    monthlyCallLimit: Number(row.monthly_call_limit),
    monthlyCostCapKrw: Number(row.monthly_cost_cap_krw),
    status: String(row.status),
    createdAt: String(row.created_at),
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
  };
}

/**
 * Issues a new sandbox partner API key. Returns plaintext `key` once for CLI output
 * and persists ONLY `key_prefix` and SHA-256 `key_hash`.
 *
 * @param {any} db
 * @param {{
 *   partnerName: string;
 *   mode?: string;
 *   perMinuteLimit?: number;
 *   monthlyCallLimit?: number;
 *   monthlyCostCapKrw?: number;
 *   nowIso?: string;
 * }} params
 */
export async function issuePartnerKey(
  db,
  {
    partnerName,
    mode = PARTNER_KEY_MODE_SANDBOX,
    perMinuteLimit = DEFAULT_PER_MINUTE_LIMIT,
    monthlyCallLimit = DEFAULT_MONTHLY_CALL_LIMIT,
    monthlyCostCapKrw = DEFAULT_MONTHLY_COST_CAP_KRW,
    nowIso = new Date().toISOString(),
  }
) {
  await ensureTablesLazy(db);

  const safeMode = assertSandboxMode(mode);
  const safeName = normalizePartnerName(partnerName);
  const safePerMinute = normalizePositiveInt(
    perMinuteLimit,
    'perMinuteLimit',
    DEFAULT_PER_MINUTE_LIMIT,
    MAX_PER_MINUTE_LIMIT
  );
  const safeMonthlyCalls = normalizePositiveInt(
    monthlyCallLimit,
    'monthlyCallLimit',
    DEFAULT_MONTHLY_CALL_LIMIT,
    MAX_MONTHLY_CALL_LIMIT
  );
  const safeMonthlyCostCap = normalizePositiveInt(
    monthlyCostCapKrw,
    'monthlyCostCapKrw',
    DEFAULT_MONTHLY_COST_CAP_KRW,
    MAX_MONTHLY_COST_CAP_KRW
  );

  const id = `pak_${crypto.randomUUID()}`;
  const fullKey = generateSandboxApiKey();
  const keyPrefix = extractKeyPrefix(fullKey);
  const keyHash = hashPartnerApiKey(fullKey);

  await db
    .prepare(
      `INSERT INTO partner_api_keys (
         id, partner_name, key_prefix, key_hash, mode,
         per_minute_limit, monthly_call_limit, monthly_cost_cap_krw,
         status, created_at, revoked_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL)`
    )
    .run(
      id,
      safeName,
      keyPrefix,
      keyHash,
      safeMode,
      safePerMinute,
      safeMonthlyCalls,
      safeMonthlyCostCap,
      nowIso
    );

  return {
    key: fullKey,
    record: {
      id,
      partnerName: safeName,
      keyPrefix,
      mode: safeMode,
      perMinuteLimit: safePerMinute,
      monthlyCallLimit: safeMonthlyCalls,
      monthlyCostCapKrw: safeMonthlyCostCap,
      status: 'active',
      createdAt: nowIso,
      revokedAt: null,
    },
  };
}

/**
 * Lists all partner API key metadata records (never returns hashes or raw keys).
 * @param {any} db
 */
export async function listPartnerKeys(db) {
  await ensureTablesLazy(db);
  const rows = await db
    .prepare(
      `SELECT id, partner_name, key_prefix, mode,
              per_minute_limit, monthly_call_limit, monthly_cost_cap_krw,
              status, created_at, revoked_at
       FROM partner_api_keys
       ORDER BY created_at DESC, id ASC`
    )
    .all();
  return (rows || []).map(toPartnerKeyRecord);
}

/**
 * Revokes a partner API key by ID. Idempotent if already revoked.
 * @param {any} db
 * @param {string} id
 * @param {{ nowIso?: string }} [options]
 */
export async function revokePartnerKey(db, id, { nowIso = new Date().toISOString() } = {}) {
  await ensureTablesLazy(db);
  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return { ok: false, notFound: true, alreadyRevoked: false, record: null };
  }

  const selectSql = `SELECT id, partner_name, key_prefix, mode,
                            per_minute_limit, monthly_call_limit, monthly_cost_cap_krw,
                            status, created_at, revoked_at
                     FROM partner_api_keys
                     WHERE id = ?`;
  const existing = await db.prepare(selectSql).get(cleanId);
  if (!existing) {
    return { ok: false, notFound: true, alreadyRevoked: false, record: null };
  }
  if (existing.status === 'revoked') {
    return { ok: true, notFound: false, alreadyRevoked: true, record: toPartnerKeyRecord(existing) };
  }

  await db
    .prepare(
      `UPDATE partner_api_keys
       SET status = 'revoked', revoked_at = ?
       WHERE id = ? AND status = 'active'`
    )
    .run(nowIso, cleanId);

  const updated = await db.prepare(selectSql).get(cleanId);
  return { ok: true, notFound: false, alreadyRevoked: false, record: updated ? toPartnerKeyRecord(updated) : null };
}

/**
 * Authenticates a bearer API key via prefix lookup + constant-time SHA-256 hash comparison.
 * Rejects non-sandbox formats, non-sandbox rows (`mode !== 'sandbox'`), and revoked keys.
 * Returns sanitized key record or `null` (never reveals failure reason).
 *
 * @param {any} db
 * @param {unknown} rawKey
 */
export async function authenticatePartnerKey(db, rawKey) {
  if (!isValidSandboxKeyFormat(rawKey)) return null;
  await ensureTablesLazy(db);

  const keyStr = /** @type {string} */ (rawKey);
  const prefix = extractKeyPrefix(keyStr);
  const providedHash = hashPartnerApiKey(keyStr);

  const candidates = await db
    .prepare(
      `SELECT id, partner_name, key_prefix, key_hash, mode,
              per_minute_limit, monthly_call_limit, monthly_cost_cap_krw,
              status, created_at, revoked_at
       FROM partner_api_keys
       WHERE key_prefix = ?`
    )
    .all(prefix);

  // Scan every prefix candidate without early exit to preserve constant-time comparison.
  let matchedRow = null;
  for (const row of candidates || []) {
    if (constantTimeHashEquals(row?.key_hash, providedHash)) {
      matchedRow = row;
    }
  }

  if (!matchedRow) return null;
  if (matchedRow.mode !== PARTNER_KEY_MODE_SANDBOX) return null;
  if (matchedRow.status !== 'active') return null;

  return toPartnerKeyRecord(matchedRow);
}
