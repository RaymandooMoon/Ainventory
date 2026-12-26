/**
 * server/pickupService.js
 * ---------------------------------------------------------------------------
 * In-app doorstep pickup requests ("방문수거 요청") — server + data rules.
 * Design: docs/PICKUP_REQUEST_DESIGN.md
 *
 * Invariants:
 *   - OFF unless PICKUP_REQUESTS_ENABLED is "1" / "true" / "on" (read per request).
 *   - Separate consent (`pickup_consent`: version, granted_at) distinct from AI consent.
 *     Withdrawing consent immediately wipes stored address_line, phone, and access_note.
 *   - address_line, phone, and access_note are AES-256-GCM encrypted at rest with
 *     row+column+owner AAD (server/fieldCrypto.js) and are NEVER logged.
 *   - Retention sweep deletes address/phone/access_note 30 days after completed/cancelled
 *     (`purge_after`), expires cancellable jobs >30 days past preferred_date with the partner
 *     and erases their PII, and deletes drafts older than 7 days.
 *   - Partner adapter interface (server/pickupPartners/): default `test` adapter only;
 *     any other PICKUP_PARTNER refuses with 503 (no fallback). Address/phone/accessNote
 *     are passed to the adapter in memory only and never logged.
 */
import crypto from 'node:crypto';
import { getAuthorizedClosetsForUser, isWishlistClosetKey } from './closetService.js';
import { decryptFieldValue, encryptFieldValue } from './fieldCrypto.js';
import { persistIdempotentResponseInTx } from './idempotencyStore.js';
import {
  CANCELLABLE_PARTNER_STATUSES,
  ensureTestPartnerTable,
  getPickupPartnerAdapter,
  isPickupPartnerSupported,
} from './pickupPartners/index.js';

export const PICKUP_SERVICES = Object.freeze(['laundry', 'care', 'resale', 'donation']);
export const PICKUP_STATUSES = Object.freeze(['draft', 'submitted', 'cancelled', 'completed']);
export const PICKUP_TIME_SLOTS = Object.freeze(['dawn', 'morning', 'afternoon', 'evening', 'night']);
export const PICKUP_CONSENT_VERSION = '2026-12-v2';
export const PICKUP_CONSENT_REQUIRED_CODE = 'PICKUP_CONSENT_REQUIRED';
export const PICKUP_CONSENT_REQUIRED_STATUS = 428;
export const PICKUP_PII_RETENTION_DAYS = 30;
export const PICKUP_SUBMITTED_EXPIRY_DAYS = 30;
export const PICKUP_DRAFT_RETENTION_DAYS = 7;
export const PICKUP_ADDRESS_MIN = 5;
export const PICKUP_ADDRESS_MAX = 200;
export const PICKUP_ACCESS_NOTE_MAX = 200;
export const PICKUP_MAX_GARMENTS = 30;

const DAY_MS = 86_400_000;
const ALLOWED_INPUT_KEYS = new Set([
  'garmentIds',
  'service',
  'preferredDate',
  'preferredTimeSlot',
  'addressLine',
  'phone',
  'accessNote',
  'status',
]);
const ISO_DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const PHONE_ALLOWED_CHARS_RE = /^[0-9+\s()-]+$/;
const KR_PHONE_RE =
  /^(?:010\d{8}|01[16789]\d{7,8}|02\d{7,8}|0(?:3[1-3]|4[1-4]|5[1-5]|6[1-4]|70)\d{7,8}|050\d{8,9})$/;

export function isPickupRequestsEnabled(env = process.env) {
  const raw = String(env.PICKUP_REQUESTS_ENABLED || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'on';
}

export function isPickupDemoPreviewEnabled(env = process.env) {
  return String(env.PICKUP_DEMO_PREVIEW ?? '').trim().toLowerCase() !== 'false';
}

function isMissingTableError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === '42P01' || /no such table/i.test(msg);
}

const readyByDb = new WeakMap();

/** Creates pickup_consent and pickup_requests tables + indexes (SQLite & PostgreSQL). */
export function ensurePickupTables(db) {
  if (!db || typeof db.exec !== 'function') return Promise.resolve();
  if (!readyByDb.has(db)) {
    const ready = (async () => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS pickup_consent (
          user_id INTEGER PRIMARY KEY,
          version TEXT NOT NULL,
          granted_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await db.exec(`
        CREATE TABLE IF NOT EXISTS pickup_requests (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          garment_ids TEXT NOT NULL DEFAULT '[]',
          service TEXT NOT NULL CHECK(service IN ('laundry', 'care', 'resale', 'donation')),
          preferred_date TEXT DEFAULT NULL,
          preferred_time_slot TEXT DEFAULT NULL,
          address_line TEXT DEFAULT NULL,
          phone TEXT DEFAULT NULL,
          access_note TEXT DEFAULT NULL,
          status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'submitted', 'cancelled', 'completed')),
          partner_id TEXT DEFAULT NULL,
          partner_ref TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          purge_after TEXT DEFAULT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      const partnerColumns = [
        'ALTER TABLE pickup_requests ADD COLUMN partner_id TEXT DEFAULT NULL',
        'ALTER TABLE pickup_requests ADD COLUMN partner_ref TEXT DEFAULT NULL',
      ];
      for (const sql of partnerColumns) {
        try {
          await db.exec(sql);
        } catch (err) {
          const code = String(err?.code || '');
          const msg = String(err?.message || '');
          if (code !== '42701' && !/duplicate column/i.test(msg)) {
            throw err;
          }
        }
      }
      await db.exec(
        'CREATE INDEX IF NOT EXISTS idx_pickup_requests_user ON pickup_requests (user_id, created_at)'
      );
      await db.exec(
        'CREATE INDEX IF NOT EXISTS idx_pickup_requests_purge ON pickup_requests (purge_after)'
      );
      await db.exec(
        'CREATE INDEX IF NOT EXISTS idx_pickup_requests_status_created ON pickup_requests (status, created_at)'
      );
      await ensureTestPartnerTable(db);
    })();
    ready.catch(() => readyByDb.delete(db));
    readyByDb.set(db, ready);
  }
  return readyByDb.get(db);
}

export function pickupFieldAad(column, requestId, userId) {
  return `pickup_requests.${String(column)}.${String(requestId)}.u${Number(userId)}`;
}

function encryptOptionalPii(value, column, requestId, userId, env) {
  if (value === null || value === undefined || value === '') return null;
  try {
    return encryptFieldValue(String(value), {
      aad: pickupFieldAad(column, requestId, userId),
      env,
    });
  } catch {
    /** @type {Error & { code?: string }} */
    const wrapped = new Error('Pickup field encryption unavailable');
    wrapped.code = 'PICKUP_ENCRYPTION_UNAVAILABLE';
    throw wrapped;
  }
}

function decryptOptionalPii(encoded, column, requestId, userId, env) {
  if (!encoded || typeof encoded !== 'string') return null;
  return decryptFieldValue(encoded, {
    aad: pickupFieldAad(column, requestId, userId),
    env,
  });
}

function stripControlChars(input) {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x1f && code !== 0x7f && !(code >= 0x200b && code <= 0x200f)) out += ch;
  }
  return out;
}

function formatKoreanPhone(digits) {
  if (digits.startsWith('02')) {
    if (digits.length === 9) return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}`;
    return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  if (digits.startsWith('050') && digits.length === 12) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
}

/** Validates and formats Korean mobile/landline/070/050x numbers without echoing raw input. */
export function normalizeKoreanPhone(raw) {
  if (typeof raw !== 'string') {
    return { code: 'INVALID_PHONE', error: '유효한 한국 전화번호를 입력해 주세요.' };
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 24 || !PHONE_ALLOWED_CHARS_RE.test(trimmed) || trimmed.indexOf('+', 1) !== -1) {
    return { code: 'INVALID_PHONE', error: '유효한 한국 전화번호 형식이 아닙니다.' };
  }
  let digits = trimmed.replace(/[\s()-]/g, '');
  if (digits.startsWith('+82')) {
    const rest = digits.slice(3);
    digits = rest.startsWith('0') ? rest : `0${rest}`;
  } else if (digits.startsWith('+')) {
    return { code: 'INVALID_PHONE', error: '한국 전화번호만 입력할 수 있습니다.' };
  }
  if (!KR_PHONE_RE.test(digits)) {
    return { code: 'INVALID_PHONE', error: '유효한 한국 전화번호 형식이 아닙니다.' };
  }
  return { value: formatKoreanPhone(digits) };
}

function normalizeGarmentIds(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > PICKUP_MAX_GARMENTS) {
    return {
      code: 'INVALID_GARMENT_IDS',
      error: `수거할 의류는 1벌 이상 ${PICKUP_MAX_GARMENTS}벌 이하로 선택해 주세요.`,
    };
  }
  const seen = new Set();
  const clean = [];
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item <= 0) {
      return { code: 'INVALID_GARMENT_IDS', error: '유효하지 않은 의류 ID가 포함되어 있습니다.' };
    }
    if (!seen.has(item)) {
      seen.add(item);
      clean.push(item);
    }
  }
  return { value: clean };
}

function normalizeService(raw) {
  if (typeof raw !== 'string' || !PICKUP_SERVICES.includes(raw)) {
    return {
      code: 'INVALID_SERVICE',
      error: `서비스 종류는 ${PICKUP_SERVICES.join(', ')} 중 하나여야 합니다.`,
    };
  }
  return { value: raw };
}

function normalizePreferredDate(raw, nowMs) {
  if (typeof raw !== 'string' || !ISO_DATE_RE.test(raw)) {
    return { code: 'INVALID_PREFERRED_DATE', error: '희망 수거일은 YYYY-MM-DD 형식이어야 합니다.' };
  }
  const match = ISO_DATE_RE.exec(raw);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    return { code: 'INVALID_PREFERRED_DATE', error: '존재하지 않는 날짜입니다.' };
  }
  const todayUtc = new Date(nowMs).toISOString().slice(0, 10);
  const maxDateUtc = new Date(nowMs + 365 * DAY_MS).toISOString().slice(0, 10);
  if (raw < todayUtc) {
    return { code: 'INVALID_PREFERRED_DATE', error: '희망 수거일은 과거 날짜일 수 없습니다.' };
  }
  if (raw > maxDateUtc) {
    return { code: 'INVALID_PREFERRED_DATE', error: '희망 수거일은 1년 이내로 선택해 주세요.' };
  }
  return { value: raw };
}

function normalizePreferredTimeSlot(raw) {
  if (typeof raw !== 'string' || !PICKUP_TIME_SLOTS.includes(raw)) {
    return {
      code: 'INVALID_TIME_SLOT',
      error: `희망 시간대는 ${PICKUP_TIME_SLOTS.join(', ')} 중 하나여야 합니다.`,
    };
  }
  return { value: raw };
}

function normalizeAddressLine(raw) {
  if (typeof raw !== 'string') {
    return { code: 'INVALID_ADDRESS', error: '수거 주소를 입력해 주세요.' };
  }
  const clean = stripControlChars(raw).replace(/\s+/g, ' ').trim();
  const len = [...clean].length;
  if (len < PICKUP_ADDRESS_MIN || len > PICKUP_ADDRESS_MAX) {
    return {
      code: 'INVALID_ADDRESS',
      error: `수거 주소는 ${PICKUP_ADDRESS_MIN}자 이상 ${PICKUP_ADDRESS_MAX}자 이하로 입력해 주세요.`,
    };
  }
  return { value: clean };
}

function normalizeAccessNote(raw) {
  if (raw === null || raw === undefined) return { value: null };
  if (typeof raw !== 'string') {
    return { code: 'INVALID_ACCESS_NOTE', error: '출입 안내는 문자열이어야 합니다.' };
  }
  const clean = stripControlChars(raw).replace(/\s+/g, ' ').trim();
  if (!clean) return { value: null };
  if ([...clean].length > PICKUP_ACCESS_NOTE_MAX) {
    return {
      code: 'INVALID_ACCESS_NOTE',
      error: `출입 안내는 ${PICKUP_ACCESS_NOTE_MAX}자 이하로 입력해 주세요.`,
    };
  }
  return { value: clean };
}

function normalizeStatus(raw, partial) {
  if (typeof raw !== 'string' || !PICKUP_STATUSES.includes(raw)) {
    return { code: 'INVALID_STATUS', error: '유효하지 않은 방문수거 상태입니다.' };
  }
  if (!partial && raw !== 'draft' && raw !== 'submitted') {
    return { code: 'INVALID_STATUS', error: '새 방문수거 요청은 draft 또는 submitted 상태만 가능합니다.' };
  }
  return { value: raw };
}

/**
 * Validates a create (partial=false) or patch (partial=true) payload.
 * Rejects unknown keys and never includes raw address, phone, or access note in error text.
 */
export function normalizePickupRequestInput(body, { partial = false, nowMs = Date.now() } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, code: 'INVALID_BODY', error: '요청 본문이 올바르지 않습니다.' };
  }
  const unknown = Object.keys(body).filter((k) => !ALLOWED_INPUT_KEYS.has(k));
  if (unknown.length > 0) {
    return {
      ok: false,
      code: 'PICKUP_UNKNOWN_FIELD',
      error: `허용되지 않는 항목입니다: ${unknown.slice(0, 5).join(', ')}`,
    };
  }
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  /** @type {Record<string, any>} */
  const fields = {};
  /** @type {Array<[string, (v: any) => { value?: any, code?: string, error?: string }]>} */
  const steps = [
    ['garmentIds', normalizeGarmentIds],
    ['service', normalizeService],
    ['preferredDate', (v) => normalizePreferredDate(v, nowMs)],
    ['preferredTimeSlot', normalizePreferredTimeSlot],
    ['addressLine', normalizeAddressLine],
    ['phone', normalizeKoreanPhone],
    ['accessNote', normalizeAccessNote],
    ['status', (v) => normalizeStatus(v, partial)],
  ];
  for (const [key, normalize] of steps) {
    if (!has(key)) continue;
    const res = normalize(body[key]);
    if (res.error) return { ok: false, code: res.code || 'INVALID_INPUT', error: res.error };
    fields[key] = res.value;
  }
  if (!partial) {
    const required = [
      ['garmentIds', 'INVALID_GARMENT_IDS', '수거할 의류를 선택해 주세요.'],
      ['service', 'INVALID_SERVICE', '서비스 종류를 선택해 주세요.'],
      ['preferredDate', 'INVALID_PREFERRED_DATE', '희망 수거일을 입력해 주세요.'],
      ['preferredTimeSlot', 'INVALID_TIME_SLOT', '희망 시간대를 선택해 주세요.'],
      ['addressLine', 'INVALID_ADDRESS', '수거 주소를 입력해 주세요.'],
      ['phone', 'INVALID_PHONE', '전화번호를 입력해 주세요.'],
    ];
    for (const [key, code, error] of required) {
      if (!has(key)) return { ok: false, code, error };
    }
    if (!has('accessNote')) fields.accessNote = null;
    if (!has('status')) fields.status = 'draft';
  }
  return { ok: true, fields };
}

/** Verifies every garment id exists and is owned by the requester (never shared-by-other/sample/wishlist). */
export async function verifyGarmentsBelongToUser(db, userRow, garmentIds) {
  const denied = {
    ok: false,
    status: 403,
    code: 'GARMENT_NOT_OWNED',
    error: '본인 소유 의류만 방문수거를 신청할 수 있습니다.',
  };
  if (!userRow || !Array.isArray(garmentIds) || garmentIds.length === 0) return denied;
  const userId = Number(userRow.id);
  if (!Number.isInteger(userId) || userId <= 0) return denied;
  const ownDefaultCloset = String(userRow.default_closet || userRow.defaultCloset || '').trim();
  const authz = await getAuthorizedClosetsForUser(db, userRow, userRow.role);
  const sharedClosets = new Set(authz.sharedClosets || []);
  const allowedClosets = new Set(
    (authz.realClosets || []).filter((c) => c && c !== 'sample' && !isWishlistClosetKey(c))
  );
  if (allowedClosets.size === 0) return denied;

  const uniqueIds = Array.from(new Set(garmentIds));
  const placeholders = uniqueIds.map(() => '?').join(', ');
  const rows = await db
    .prepare(
      `SELECT id, closet_owner, owner_user_id
       FROM garments
       WHERE id IN (${placeholders})`
    )
    .all(...uniqueIds);
  if (!Array.isArray(rows) || rows.length !== uniqueIds.length) return denied;

  for (const row of rows) {
    const closetOwner = String(row.closet_owner || '');
    if (!allowedClosets.has(closetOwner)) return denied;
    const rowOwnerId =
      row.owner_user_id !== null && row.owner_user_id !== undefined ? Number(row.owner_user_id) : null;
    if (rowOwnerId !== null && rowOwnerId > 0) {
      if (rowOwnerId !== userId) return denied;
    } else if (sharedClosets.has(closetOwner) || closetOwner !== ownDefaultCloset) {
      return denied;
    }
  }
  return { ok: true };
}

function parseGarmentIdsJson(raw) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

/** Formats a pickup_requests row, decrypting PII strictly for its verified owner. */
export function toPickupRequestPayload(row, ownerUserId, env = process.env, partnerStatusInfo = null) {
  if (!row || Number(row.user_id) !== Number(ownerUserId)) return null;
  const uid = Number(ownerUserId);
  return {
    id: String(row.id),
    garmentIds: parseGarmentIdsJson(row.garment_ids),
    service: String(row.service),
    preferredDate: row.preferred_date ?? null,
    preferredTimeSlot: row.preferred_time_slot ?? null,
    addressLine: decryptOptionalPii(row.address_line, 'address_line', row.id, uid, env),
    phone: decryptOptionalPii(row.phone, 'phone', row.id, uid, env),
    accessNote: decryptOptionalPii(row.access_note, 'access_note', row.id, uid, env),
    status: String(row.status),
    partnerId: row.partner_id ?? null,
    partnerRef: row.partner_ref ?? null,
    partnerStatus: partnerStatusInfo ? String(partnerStatusInfo.status) : null,
    partnerStatusUpdatedAt: partnerStatusInfo ? String(partnerStatusInfo.updatedAtIso) : null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
    purgeAfter: row.purge_after ?? null,
  };
}

async function lookupPartnerStatus(row, adapter) {
  if (!adapter || !row.partner_ref || (row.partner_id && row.partner_id !== adapter.id)) return null;
  try {
    return await adapter.getStatus(String(row.partner_ref));
  } catch (err) {
    if (err?.code === 'PICKUP_PARTNER_REF_NOT_FOUND') return null;
    throw err;
  }
}

// Only the first transition out of submitted sets the retention deadline.
async function recordPartnerOutcome(db, row, info, nowMs, expired = false) {
  if (row.status !== 'submitted' || (info?.status !== 'completed' && info?.status !== 'cancelled')) {
    return false;
  }
  const reportedMs = Date.parse(info.updatedAtIso);
  const endedMs = Number.isFinite(reportedMs) ? Math.min(reportedMs, nowMs) : nowMs;
  const purgeMs = expired ? nowMs : endedMs + PICKUP_PII_RETENTION_DAYS * DAY_MS;
  const result = await db
    .prepare(
      `UPDATE pickup_requests SET status = ?, purge_after = ?, updated_at = ?
       WHERE id = ? AND user_id = ? AND partner_ref = ? AND status = 'submitted'`
    )
    .run(
      info.status,
      new Date(purgeMs).toISOString(),
      new Date(nowMs).toISOString(),
      row.id,
      row.user_id,
      row.partner_ref
    );
  return Number(result.changes) > 0;
}

/** Hydrates a pickup_requests row with live status from adapter.getStatus(partnerRef). */
export async function resolvePickupRequestWithPartnerStatus(
  db,
  row,
  ownerUserId,
  adapter,
  { env = process.env } = {}
) {
  if (!row || Number(row.user_id) !== Number(ownerUserId)) return null;
  const info = await lookupPartnerStatus(row, adapter);
  const changed = await recordPartnerOutcome(db, row, info, Date.now());
  const current = changed ? await getOwnedPickupRequestRow(db, ownerUserId, row.id) : row;
  return toPickupRequestPayload(current, ownerUserId, env, info);
}

export async function getPickupConsent(db, userId) {
  await ensurePickupTables(db);
  const row = await db
    .prepare('SELECT version, granted_at FROM pickup_consent WHERE user_id = ?')
    .get(Number(userId));
  if (!row || !row.granted_at) return null;
  return {
    version: String(row.version),
    grantedAt: String(row.granted_at),
  };
}

export function isCurrentPickupConsent(consent) {
  return Boolean(consent && consent.version === PICKUP_CONSENT_VERSION && consent.grantedAt);
}

function consentRequiredResult() {
  return {
    ok: false,
    status: PICKUP_CONSENT_REQUIRED_STATUS,
    code: PICKUP_CONSENT_REQUIRED_CODE,
    error: '방문수거 개인정보 처리 동의가 필요합니다. 동의 후 다시 시도해 주세요.',
    currentVersion: PICKUP_CONSENT_VERSION,
  };
}

async function runUserPickupTx(db, userId, fn) {
  const uid = Number(userId);
  const run = async (tx) => {
    const conn = tx || db;
    if (conn.dialect === 'postgres') {
      await conn.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(uid);
    }
    return fn(conn);
  };
  return typeof db.transaction === 'function' ? db.transaction(run) : run(db);
}

async function hasCurrentConsentOnConn(conn, userId) {
  const row = await conn
    .prepare('SELECT version, granted_at FROM pickup_consent WHERE user_id = ?')
    .get(Number(userId));
  return Boolean(row && row.granted_at && String(row.version) === PICKUP_CONSENT_VERSION);
}

export async function hasPickupConsent(db, userId) {
  return isCurrentPickupConsent(await getPickupConsent(db, userId));
}

export async function grantPickupConsent(db, userId, { version = PICKUP_CONSENT_VERSION, nowMs = Date.now() } = {}) {
  await ensurePickupTables(db);
  const uid = Number(userId);
  const grantedAt = new Date(nowMs).toISOString();
  await runUserPickupTx(db, uid, async (conn) => {
    await conn
      .prepare(
        `INSERT INTO pickup_consent (user_id, version, granted_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           version = excluded.version,
           granted_at = excluded.granted_at`
      )
      .run(uid, version, grantedAt);
  });
  return { version, grantedAt };
}

/** Withdraws pickup consent and immediately purges stored address/phone/access_note for the user. */
export async function withdrawPickupConsent(db, userId, { nowMs = Date.now() } = {}) {
  await ensurePickupTables(db);
  const uid = Number(userId);
  const nowIso = new Date(nowMs).toISOString();
  return runUserPickupTx(db, uid, async (conn) => {
    await conn.prepare('DELETE FROM pickup_consent WHERE user_id = ?').run(uid);
    const purged = await conn
      .prepare(
        `UPDATE pickup_requests
         SET address_line = NULL, phone = NULL, access_note = NULL, purge_after = NULL, updated_at = ?
         WHERE user_id = ?
           AND (address_line IS NOT NULL OR phone IS NOT NULL OR access_note IS NOT NULL OR purge_after IS NOT NULL)`
      )
      .run(nowIso, uid);
    return { withdrawn: true, purgedRequests: Number(purged?.changes || 0) };
  });
}

export async function listPickupRequestsForOwner(
  db,
  userId,
  { env = process.env, adapter = null } = {}
) {
  const partnerAdapter = adapter || getPickupPartnerAdapter(db, { env });
  await ensurePickupTables(db);
  const uid = Number(userId);
  const rows = await db
    .prepare('SELECT * FROM pickup_requests WHERE user_id = ? ORDER BY created_at DESC, id DESC')
    .all(uid);
  const payloads = await Promise.all(
    (rows || []).map((row) =>
      resolvePickupRequestWithPartnerStatus(db, row, uid, partnerAdapter, { env })
    )
  );
  return payloads.filter(Boolean);
}

export async function getOwnedPickupRequestRow(db, userId, id) {
  await ensurePickupTables(db);
  const row = await db
    .prepare('SELECT * FROM pickup_requests WHERE id = ? AND user_id = ?')
    .get(String(id), Number(userId));
  return row || null;
}

/**
 * @param {any} db
 * @param {number} userId
 * @param {Record<string, any>} fields
 * @param {{ env?: Record<string, string | undefined>, nowMs?: number, adapter?: any, idempotency?: any }} [options]
 * @returns {Promise<{ ok: boolean, id?: string, status?: number, code?: string, error?: string, currentVersion?: string }>}
 */
export async function createPickupRequest(
  db,
  userId,
  fields,
  { env = process.env, nowMs = Date.now(), adapter = null, idempotency = null } = {}
) {
  const partnerAdapter = adapter || getPickupPartnerAdapter(db, { env });
  await ensurePickupTables(db);
  const uid = Number(userId);
  const id = crypto.randomUUID();
  const nowIso = new Date(nowMs).toISOString();
  const encAddress = encryptOptionalPii(fields.addressLine, 'address_line', id, uid, env);
  const encPhone = encryptOptionalPii(fields.phone, 'phone', id, uid, env);
  const encAccessNote = encryptOptionalPii(fields.accessNote ?? null, 'access_note', id, uid, env);
  const status = fields.status === 'submitted' ? 'submitted' : 'draft';
  return runUserPickupTx(db, uid, async (conn) => {
    if (!(await hasCurrentConsentOnConn(conn, uid))) {
      return consentRequiredResult();
    }
    let partnerId = null;
    let partnerRef = null;
    /** @type {string | null} */
    let partnerStatus = null;
    if (status === 'submitted') {
      const submitted = await partnerAdapter.submit({
        requestId: id,
        service: fields.service,
        garmentIds: fields.garmentIds,
        preferredDate: fields.preferredDate,
        preferredTimeSlot: fields.preferredTimeSlot,
        addressLine: fields.addressLine,
        phone: fields.phone,
        accessNote: fields.accessNote ?? null,
      });
      partnerId = partnerAdapter.id;
      partnerRef = String(submitted.partnerRef);
      partnerStatus = submitted.status ? String(submitted.status) : 'received';
    }
    await conn
      .prepare(
        `INSERT INTO pickup_requests (
           id, user_id, garment_ids, service, preferred_date, preferred_time_slot,
           address_line, phone, access_note, status, partner_id, partner_ref,
           created_at, updated_at, purge_after
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        id,
        uid,
        JSON.stringify(fields.garmentIds),
        fields.service,
        fields.preferredDate,
        fields.preferredTimeSlot,
        encAddress,
        encPhone,
        encAccessNote,
        status,
        partnerId,
        partnerRef,
        nowIso,
        nowIso
      );
    if (idempotency) {
      // Store a PII-free copy so plaintext address, phone, and entry note never persist in api_idempotency_keys.
      await persistIdempotentResponseInTx(conn, {
        userId: idempotency.userId,
        mutationId: idempotency.mutationId,
        reservationToken: idempotency.reservationToken,
        requestHash: idempotency.requestHash,
        statusCode: 201,
        body: {
          ok: true,
          request: {
            id,
            garmentIds: fields.garmentIds,
            service: fields.service,
            preferredDate: fields.preferredDate,
            preferredTimeSlot: fields.preferredTimeSlot,
            addressLine: null,
            phone: null,
            accessNote: null,
            status,
            partnerId,
            partnerRef,
            partnerStatus,
            partnerStatusUpdatedAt: partnerStatus ? nowIso : null,
            createdAt: nowIso,
            updatedAt: nowIso,
            purgeAfter: null,
          },
        },
      });
    }
    return { ok: true, id };
  });
}

/**
 * @param {any} db
 * @param {number} userId
 * @param {any} currentRow
 * @param {Record<string, any>} fields
 * @param {{ env?: Record<string, string | undefined>, nowMs?: number, userRow?: any, adapter?: any }} [options]
 * @returns {Promise<{ ok: boolean, status?: number, code?: string, error?: string, currentVersion?: string }>}
 */
export async function updatePickupRequest(
  db,
  userId,
  currentRow,
  fields,
  { env = process.env, nowMs = Date.now(), userRow = null, adapter = null } = {}
) {
  const partnerAdapter = adapter || getPickupPartnerAdapter(db, { env });
  await ensurePickupTables(db);
  const uid = Number(userId);
  const currentStatus = String(currentRow.status || 'draft');
  if (currentStatus === 'completed' || currentStatus === 'cancelled') {
    return {
      ok: false,
      status: 409,
      code: 'PICKUP_REQUEST_TERMINAL',
      error: '완료되거나 취소된 방문수거 요청은 변경할 수 없습니다.',
    };
  }
  const fieldKeys = Object.keys(fields);
  const has = (k) => Object.prototype.hasOwnProperty.call(fields, k);
  const isPureCancel = fieldKeys.length === 1 && fields.status === 'cancelled';
  if (currentStatus === 'submitted') {
    const nonStatus = fieldKeys.filter((k) => k !== 'status');
    if (nonStatus.length > 0) {
      return {
        ok: false,
        status: 409,
        code: 'PICKUP_REQUEST_ALREADY_SUBMITTED',
        error: '제출된 방문수거 요청은 취소만 가능합니다.',
      };
    }
    if (fields.status !== 'cancelled') {
      return {
        ok: false,
        status: 409,
        code: 'INVALID_STATUS_TRANSITION',
        error: '제출된 방문수거 요청은 취소만 가능합니다.',
      };
    }
  } else if (currentStatus === 'draft') {
    if (fields.status === 'completed') {
      return {
        ok: false,
        status: 409,
        code: 'INVALID_STATUS_TRANSITION',
        error: '임시저장 상태의 요청은 바로 완료로 변경할 수 없습니다.',
      };
    }
  } else {
    return {
      ok: false,
      status: 409,
      code: 'PICKUP_REQUEST_CONFLICT',
      error: '현재 상태에서는 방문수거 요청을 변경할 수 없습니다.',
    };
  }

  const encAddress = has('addressLine')
    ? encryptOptionalPii(fields.addressLine, 'address_line', currentRow.id, uid, env)
    : undefined;
  const encPhone = has('phone')
    ? encryptOptionalPii(fields.phone, 'phone', currentRow.id, uid, env)
    : undefined;
  const encAccessNote = has('accessNote')
    ? encryptOptionalPii(fields.accessNote, 'access_note', currentRow.id, uid, env)
    : undefined;

  return runUserPickupTx(db, uid, async (conn) => {
    const freshRow = await conn
      .prepare('SELECT * FROM pickup_requests WHERE id = ? AND user_id = ?')
      .get(String(currentRow.id), uid);
    if (!freshRow) {
      return {
        ok: false,
        status: 404,
        code: 'NOT_FOUND',
        error: '방문수거 요청을 찾을 수 없습니다.',
      };
    }
    const freshStatus = String(freshRow.status || '');
    if (freshStatus === 'completed' || freshStatus === 'cancelled') {
      return {
        ok: false,
        status: 409,
        code: 'PICKUP_REQUEST_TERMINAL',
        error: '완료되거나 취소된 방문수거 요청은 변경할 수 없습니다.',
      };
    }
    if (freshStatus !== currentStatus) {
      return {
        ok: false,
        status: 409,
        code: 'PICKUP_REQUEST_CONFLICT',
        error: '방문수거 요청 상태가 변경되어 수정할 수 없습니다.',
      };
    }
    if (!isPureCancel && !(await hasCurrentConsentOnConn(conn, uid))) {
      return consentRequiredResult();
    }

    /** @type {{ partnerId: string, partnerRef: string } | null} */
    let submittedPartner = null;
    if (currentStatus === 'draft') {
      let inMemoryAddress = has('addressLine') ? String(fields.addressLine) : null;
      let inMemoryPhone = has('phone') ? String(fields.phone) : null;
      let inMemoryAccessNote = has('accessNote') ? (fields.accessNote ?? null) : null;
      if (fields.status === 'submitted') {
        const effectivePreferredDate = has('preferredDate')
          ? fields.preferredDate
          : freshRow.preferred_date;
        const dateCheck = normalizePreferredDate(effectivePreferredDate, nowMs);
        if (dateCheck.error) {
          return {
            ok: false,
            status: 400,
            code: dateCheck.code || 'INVALID_PREFERRED_DATE',
            error: dateCheck.error,
          };
        }
        const effectiveTimeSlot = has('preferredTimeSlot')
          ? fields.preferredTimeSlot
          : freshRow.preferred_time_slot;
        const slotCheck = normalizePreferredTimeSlot(effectiveTimeSlot);
        if (slotCheck.error) {
          return {
            ok: false,
            status: 400,
            code: slotCheck.code || 'INVALID_TIME_SLOT',
            error: slotCheck.error,
          };
        }
        if (!has('addressLine')) {
          if (!freshRow.address_line) {
            return {
              ok: false,
              status: 400,
              code: 'PICKUP_CONTACT_REQUIRED',
              error: '방문수거를 제출하려면 수거 주소와 전화번호가 필요합니다.',
            };
          }
          inMemoryAddress = decryptOptionalPii(
            freshRow.address_line,
            'address_line',
            freshRow.id,
            uid,
            env
          );
          if (!inMemoryAddress) {
            return {
              ok: false,
              status: 400,
              code: 'PICKUP_CONTACT_UNREADABLE',
              error: '저장된 수거 주소 정보를 확인할 수 없습니다. 주소를 다시 입력해 주세요.',
            };
          }
        }
        if (!has('phone')) {
          if (!freshRow.phone) {
            return {
              ok: false,
              status: 400,
              code: 'PICKUP_CONTACT_REQUIRED',
              error: '방문수거를 제출하려면 수거 주소와 전화번호가 필요합니다.',
            };
          }
          inMemoryPhone = decryptOptionalPii(freshRow.phone, 'phone', freshRow.id, uid, env);
          if (!inMemoryPhone) {
            return {
              ok: false,
              status: 400,
              code: 'PICKUP_CONTACT_UNREADABLE',
              error: '저장된 전화번호 정보를 확인할 수 없습니다. 전화번호를 다시 입력해 주세요.',
            };
          }
        }
        if (!has('accessNote') && freshRow.access_note) {
          inMemoryAccessNote = decryptOptionalPii(
            freshRow.access_note,
            'access_note',
            freshRow.id,
            uid,
            env
          );
          if (inMemoryAccessNote === null) {
            return {
              ok: false,
              status: 400,
              code: 'PICKUP_CONTACT_UNREADABLE',
              error: '저장된 출입 안내 정보를 확인할 수 없습니다. 출입 안내를 다시 입력해 주세요.',
            };
          }
        }
      }

      if (has('garmentIds') || fields.status === 'submitted') {
        const effectiveGarmentIds = has('garmentIds')
          ? fields.garmentIds
          : parseGarmentIdsJson(freshRow.garment_ids);
        const effectiveUserRow =
          userRow || (await conn.prepare('SELECT * FROM users WHERE id = ?').get(uid));
        const ownerCheck = await verifyGarmentsBelongToUser(
          conn,
          effectiveUserRow,
          effectiveGarmentIds
        );
        if (!ownerCheck.ok) {
          return {
            ok: false,
            status: ownerCheck.status || 403,
            code: ownerCheck.code,
            error: ownerCheck.error,
          };
        }
      }

      if (fields.status === 'submitted') {
        const submitted = await partnerAdapter.submit({
          requestId: String(freshRow.id),
          service: has('service') ? fields.service : String(freshRow.service),
          garmentIds: has('garmentIds')
            ? fields.garmentIds
            : parseGarmentIdsJson(freshRow.garment_ids),
          preferredDate: has('preferredDate')
            ? fields.preferredDate
            : (freshRow.preferred_date ?? null),
          preferredTimeSlot: has('preferredTimeSlot')
            ? fields.preferredTimeSlot
            : (freshRow.preferred_time_slot ?? null),
          addressLine: String(inMemoryAddress || ''),
          phone: String(inMemoryPhone || ''),
          accessNote: inMemoryAccessNote,
        });
        submittedPartner = {
          partnerId: partnerAdapter.id,
          partnerRef: String(submitted.partnerRef),
        };
      }
    } else if (currentStatus === 'submitted' && fields.status === 'cancelled' && freshRow.partner_ref) {
      try {
        await partnerAdapter.cancel(String(freshRow.partner_ref));
      } catch (err) {
        if (err?.code === 'PICKUP_REQUEST_NOT_CANCELLABLE') {
          return {
            ok: false,
            status: 409,
            code: 'PICKUP_REQUEST_NOT_CANCELLABLE',
            error: err.message || '이미 수거가 진행 중이거나 완료된 신청은 취소할 수 없습니다.',
          };
        }
        throw err;
      }
    }

    const nowIso = new Date(nowMs).toISOString();
    const setClauses = [];
    const params = [];

    if (has('garmentIds')) {
      setClauses.push('garment_ids = ?');
      params.push(JSON.stringify(fields.garmentIds));
    }
    if (has('service')) {
      setClauses.push('service = ?');
      params.push(fields.service);
    }
    if (has('preferredDate')) {
      setClauses.push('preferred_date = ?');
      params.push(fields.preferredDate);
    }
    if (has('preferredTimeSlot')) {
      setClauses.push('preferred_time_slot = ?');
      params.push(fields.preferredTimeSlot);
    }
    if (has('addressLine')) {
      setClauses.push('address_line = ?');
      params.push(encAddress);
    }
    if (has('phone')) {
      setClauses.push('phone = ?');
      params.push(encPhone);
    }
    if (has('accessNote')) {
      setClauses.push('access_note = ?');
      params.push(encAccessNote);
    }
    if (has('status')) {
      setClauses.push('status = ?');
      params.push(fields.status);
      if (fields.status === 'cancelled') {
        setClauses.push('purge_after = ?');
        params.push(new Date(nowMs + PICKUP_PII_RETENTION_DAYS * DAY_MS).toISOString());
      }
    }
    if (submittedPartner) {
      setClauses.push('partner_id = ?');
      params.push(submittedPartner.partnerId);
      setClauses.push('partner_ref = ?');
      params.push(submittedPartner.partnerRef);
    }

    setClauses.push('updated_at = ?');
    params.push(nowIso, String(currentRow.id), uid, currentStatus);

    let whereSql = 'WHERE id = ? AND user_id = ? AND status = ?';
    if (!isPureCancel) {
      whereSql += ' AND EXISTS (SELECT 1 FROM pickup_consent WHERE user_id = ? AND version = ?)';
      params.push(uid, PICKUP_CONSENT_VERSION);
    }

    const res = await conn
      .prepare(`UPDATE pickup_requests SET ${setClauses.join(', ')} ${whereSql}`)
      .run(...params);
    if (Number(res?.changes || 0) === 0) {
      return {
        ok: false,
        status: 409,
        code: 'PICKUP_REQUEST_CONFLICT',
        error: '방문수거 요청 상태가 변경되어 수정할 수 없습니다.',
      };
    }
    return { ok: true };
  });
}

/** @returns {Promise<{ ok: boolean, deleted?: boolean, cancelled?: boolean, status?: number, code?: string, error?: string }>} */
export async function deletePickupRequest(
  db,
  userId,
  id,
  { env = process.env, nowMs = Date.now(), adapter = null } = {}
) {
  const partnerAdapter = adapter || getPickupPartnerAdapter(db, { env });
  await ensurePickupTables(db);
  const uid = Number(userId);
  const reqId = String(id);
  const nowIso = new Date(nowMs).toISOString();
  return runUserPickupTx(db, uid, async (conn) => {
    const current = await conn
      .prepare('SELECT status, partner_ref FROM pickup_requests WHERE id = ? AND user_id = ?')
      .get(reqId, uid);
    if (!current) {
      return {
        ok: false,
        status: 404,
        code: 'NOT_FOUND',
        error: '방문수거 요청을 찾을 수 없습니다.',
      };
    }
    const currentStatus = String(current.status || '');
    if (currentStatus === 'draft') {
      const deleted = await conn
        .prepare("DELETE FROM pickup_requests WHERE id = ? AND user_id = ? AND status = 'draft'")
        .run(reqId, uid);
      if (Number(deleted?.changes || 0) === 0) {
        return {
          ok: false,
          status: 409,
          code: 'PICKUP_REQUEST_CONFLICT',
          error: '방문수거 요청 상태가 변경되어 삭제할 수 없습니다.',
        };
      }
      return { ok: true, deleted: true, cancelled: false };
    }
    if (currentStatus === 'submitted') {
      if (current.partner_ref) {
        try {
          await partnerAdapter.cancel(String(current.partner_ref));
        } catch (err) {
          if (err?.code === 'PICKUP_REQUEST_NOT_CANCELLABLE') {
            return {
              ok: false,
              status: 409,
              code: 'PICKUP_REQUEST_NOT_CANCELLABLE',
              error: err.message || '이미 수거가 진행 중이거나 완료된 신청은 취소할 수 없습니다.',
            };
          }
          throw err;
        }
      }
      const purgeAfter = new Date(nowMs + PICKUP_PII_RETENTION_DAYS * DAY_MS).toISOString();
      const cancelled = await conn
        .prepare(
          `UPDATE pickup_requests
           SET status = 'cancelled', purge_after = ?, updated_at = ?
           WHERE id = ? AND user_id = ? AND status = 'submitted'`
        )
        .run(purgeAfter, nowIso, reqId, uid);
      if (Number(cancelled?.changes || 0) === 0) {
        return {
          ok: false,
          status: 409,
          code: 'PICKUP_REQUEST_CONFLICT',
          error: '방문수거 요청 상태가 변경되어 취소할 수 없습니다.',
        };
      }
      return { ok: true, deleted: false, cancelled: true };
    }
    return {
      ok: false,
      status: 409,
      code: 'PICKUP_REQUEST_TERMINAL',
      error: '완료되거나 취소된 방문수거 요청은 보관 기간 정리 전까지 삭제할 수 없습니다.',
    };
  });
}

async function reconcileSubmittedPickups(db, nowMs) {
  if (!isPickupPartnerSupported()) return 0;
  const adapter = getPickupPartnerAdapter(db, { nowFn: () => nowMs });
  const cutoff = new Date(nowMs - PICKUP_SUBMITTED_EXPIRY_DAYS * DAY_MS).toISOString();
  const submitted = await db
    .prepare(
      `SELECT id, user_id, status, partner_id, partner_ref, preferred_date, created_at
       FROM pickup_requests WHERE status = 'submitted' AND partner_ref IS NOT NULL`
    )
    .all();
  let expiredCount = 0;
  for (const row of submitted) {
    let info = await lookupPartnerStatus(row, adapter);
    const overdue = row.preferred_date ? row.preferred_date < cutoff.slice(0, 10) : row.created_at < cutoff;
    let expired = false;
    if (overdue && CANCELLABLE_PARTNER_STATUSES.includes(info?.status)) {
      try {
        info = await adapter.cancel(row.partner_ref);
        expired = info.status === 'cancelled';
      } catch (err) {
        // The job may have advanced between getStatus and cancel.
        if (err?.code !== 'PICKUP_REQUEST_NOT_CANCELLABLE') throw err;
        info = await lookupPartnerStatus(row, adapter);
      }
    }
    const changed = await recordPartnerOutcome(db, row, info, nowMs, expired);
    if (expired && changed) expiredCount++;
  }
  return expiredCount;
}

/**
 * Periodic retention sweep:
 *  1) Reconciles partner outcomes and cancels only overdue, cancellable jobs.
 *  2) Deletes encrypted address/phone/access_note for completed/cancelled rows past `purge_after`.
 *  3) Deletes draft requests older than 7 days.
 */
export async function sweepPickupRequestRetention(db, nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const draftCutoffIso = new Date(nowMs - PICKUP_DRAFT_RETENTION_DAYS * DAY_MS).toISOString();
  try {
    const run = async (tx) => {
      const conn = tx || db;
      const expiredSubmittedCount = await reconcileSubmittedPickups(conn, nowMs);
      const purged = await conn
        .prepare(
          `UPDATE pickup_requests
           SET address_line = NULL, phone = NULL, access_note = NULL, updated_at = ?
           WHERE status IN ('completed', 'cancelled')
             AND purge_after IS NOT NULL
             AND purge_after <= ?
             AND (address_line IS NOT NULL OR phone IS NOT NULL OR access_note IS NOT NULL)`
        )
        .run(nowIso, nowIso);
      const deletedDrafts = await conn
        .prepare("DELETE FROM pickup_requests WHERE status = 'draft' AND created_at <= ?")
        .run(draftCutoffIso);
      return {
        expiredSubmittedCount,
        purgedPiiCount: Number(purged?.changes || 0),
        deletedDraftCount: Number(deletedDrafts?.changes || 0),
      };
    };
    return typeof db.transaction === 'function' ? await db.transaction(run) : await run(db);
  } catch (err) {
    if (isMissingTableError(err)) {
      return { expiredSubmittedCount: 0, purgedPiiCount: 0, deletedDraftCount: 0 };
    }
    throw err;
  }
}

/** Returns decrypted pickup requests and consent for the owner's GET /api/account/export. */
export async function getPickupDataForAccountExport(db, userId, { env = process.env } = {}) {
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { pickupConsent: null, pickupRequests: [] };
  }
  try {
    const [consentRow, requestRows] = await Promise.all([
      db.prepare('SELECT version, granted_at FROM pickup_consent WHERE user_id = ?').get(uid),
      db
        .prepare('SELECT * FROM pickup_requests WHERE user_id = ? ORDER BY created_at DESC, id DESC')
        .all(uid),
    ]);
    const pickupConsent =
      consentRow && consentRow.granted_at
        ? { version: String(consentRow.version), grantedAt: String(consentRow.granted_at) }
        : null;
    const adapter = isPickupPartnerSupported(env) ? getPickupPartnerAdapter(db, { env }) : null;
    const pickupRequests = await Promise.all(
      (requestRows || []).map((row) =>
        resolvePickupRequestWithPartnerStatus(db, row, uid, adapter, { env })
      )
    );
    return { pickupConsent, pickupRequests: pickupRequests.filter(Boolean) };
  } catch (err) {
    if (isMissingTableError(err)) {
      return { pickupConsent: null, pickupRequests: [] };
    }
    throw err;
  }
}
