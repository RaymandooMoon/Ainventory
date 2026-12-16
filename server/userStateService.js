/**
 * server/userStateService.js
 * ---------------------------------------------------------------------------
 * Cloud-synced user economy state (i balance, attendance streak, unlocked
 * backgrounds) and per-closet laundry basket persistence (including Shared
 * Closet live synchronization across co-members).
 */

import {
  applyEconomyLedgerTransaction as applyEconomyLedgerTxImpl,
  ensureEconomyLedgerTables,
  readUserEconomyState,
  syncUserEconomyStateCas,
} from './economyLedgerService.js';
import { createServerLogger, isBenignDdlError } from './serverLogger.js';

const serverLog = createServerLogger('userStateService');

const initializedDbs = new WeakSet();

export async function ensureUserStateTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_economy_state (
      user_id INTEGER PRIMARY KEY,
      i_balance INTEGER NOT NULL DEFAULT 0,
      attendance_streak INTEGER NOT NULL DEFAULT 0,
      attendance_dates_json TEXT NOT NULL DEFAULT '[]',
      owned_backgrounds_json TEXT NOT NULL DEFAULT '[]',
      owned_background_counts_json TEXT NOT NULL DEFAULT '{}',
      guaranteed_prisms_json TEXT NOT NULL DEFAULT '{}',
      free_draw_date TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  for (const alterSql of [
    "ALTER TABLE user_economy_state ADD COLUMN owned_background_counts_json TEXT NOT NULL DEFAULT '{}'",
    "ALTER TABLE user_economy_state ADD COLUMN guaranteed_prisms_json TEXT NOT NULL DEFAULT '{}'",
  ]) {
    try {
      await db.exec(alterSql);
    } catch (err) {
      if (!isBenignDdlError(err)) serverLog.warn('ddl_failed', err);
      // Column already exists on SQLite (PostgreSQL rewrites to ADD COLUMN IF NOT EXISTS)
    }
  }

  await ensureEconomyLedgerTables(db);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS laundry_basket_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_owner TEXT NOT NULL,
      garment_id INTEGER NOT NULL,
      in_basket INTEGER NOT NULL DEFAULT 1,
      last_washed_date TEXT,
      updated_by_user_id INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (closet_owner, garment_id)
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_laundry_basket_closet
      ON laundry_basket_items (closet_owner, in_basket)
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS closet_laundry_meta (
      closet_owner TEXT PRIMARY KEY,
      version INTEGER NOT NULL DEFAULT 0,
      updated_by_user_id INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureUserStateTables(db);
}

export async function getUserEconomyState(db, userId) {
  await ensureLazy(db);
  return readUserEconomyState(db, userId);
}

export async function upsertUserEconomyState(db, userId, payload = {}, options = {}) {
  await ensureLazy(db);
  return syncUserEconomyStateCas(db, userId, payload, options);
}

export async function applyEconomyLedgerTransaction(db, userId, txInput = {}) {
  await ensureLazy(db);
  return applyEconomyLedgerTxImpl(db, userId, txInput);
}

export async function getClosetLaundryBasket(db, closetOwner) {
  await ensureLazy(db);
  const cleanCloset = String(closetOwner || '').trim();
  if (!cleanCloset) {
    return {
      closetOwner: '',
      garmentIds: [],
      lastWashedByGarmentId: {},
      version: 0,
      initialized: false,
      updatedAt: null,
    };
  }

  const [rows, metaRow] = await Promise.all([
    db
      .prepare(
        `SELECT garment_id, in_basket, last_washed_date, updated_at
         FROM laundry_basket_items
         WHERE closet_owner = ?
         ORDER BY id ASC`
      )
      .all(cleanCloset),
    db
      .prepare('SELECT version, updated_at FROM closet_laundry_meta WHERE closet_owner = ?')
      .get(cleanCloset),
  ]);

  const garmentIds = [];
  const lastWashedByGarmentId = {};
  let latestUpdated = metaRow?.updated_at ? String(metaRow.updated_at) : null;

  for (const row of rows) {
    const gid = Number(row.garment_id);
    if (!Number.isFinite(gid) || gid <= 0) continue;
    if (Number(row.in_basket) === 1) garmentIds.push(gid);
    if (row.last_washed_date) lastWashedByGarmentId[String(gid)] = String(row.last_washed_date);
    if (row.updated_at && (!latestUpdated || String(row.updated_at) > latestUpdated)) {
      latestUpdated = String(row.updated_at);
    }
  }

  const version = Number(metaRow?.version || 0);
  return {
    closetOwner: cleanCloset,
    garmentIds,
    lastWashedByGarmentId,
    version,
    initialized: version > 0 || rows.length > 0,
    updatedAt: latestUpdated,
  };
}

const MAX_PG_INT4 = 2_147_483_647;
const GARMENT_LOOKUP_CHUNK_SIZE = 200;
export const MAX_LAUNDRY_BASKET_IDS = 1000;
export const MAX_LAUNDRY_WASH_HISTORY_ENTRIES = 2000;

function isValidGarmentIntId(value) {
  const num = Number(value);
  return Number.isInteger(num) && num >= 1 && num <= MAX_PG_INT4;
}

function createLaundryServiceError(status, code, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

async function resolveForeignGarmentIds(db, cleanCloset, candidateIds) {
  const foreignIds = new Set();
  for (let i = 0; i < candidateIds.length; i += GARMENT_LOOKUP_CHUNK_SIZE) {
    const chunk = candidateIds.slice(i, i + GARMENT_LOOKUP_CHUNK_SIZE);
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db
      .prepare(`SELECT id, closet_owner FROM garments WHERE id IN (${placeholders})`)
      .all(...chunk);
    for (const row of rows) {
      if (String(row.closet_owner || '') !== cleanCloset) {
        foreignIds.add(Number(row.id));
      }
    }
  }
  return foreignIds;
}

function parseValidatedLaundryPayload(garmentIds, lastWashedByGarmentId) {
  const cleanIds = Array.from(
    new Set((Array.isArray(garmentIds) ? garmentIds : []).map(Number).filter(isValidGarmentIntId))
  );
  if (cleanIds.length > MAX_LAUNDRY_BASKET_IDS) {
    throw createLaundryServiceError(
      400,
      'LAUNDRY_LIMIT_EXCEEDED',
      `세탁 바구니에는 최대 ${MAX_LAUNDRY_BASKET_IDS}벌까지 담을 수 있습니다.`
    );
  }
  const cleanWashed = {};
  if (lastWashedByGarmentId && typeof lastWashedByGarmentId === 'object') {
    for (const [k, v] of Object.entries(lastWashedByGarmentId)) {
      const gid = Number(k);
      if (isValidGarmentIntId(gid) && typeof v === 'string' && v.length >= 8) {
        cleanWashed[String(gid)] = v.slice(0, 20);
      }
    }
  }
  if (Object.keys(cleanWashed).length > MAX_LAUNDRY_WASH_HISTORY_ENTRIES) {
    throw createLaundryServiceError(
      400,
      'LAUNDRY_LIMIT_EXCEEDED',
      `세탁 이력은 최대 ${MAX_LAUNDRY_WASH_HISTORY_ENTRIES}건까지 저장할 수 있습니다.`
    );
  }
  return { cleanIds, cleanWashed };
}

async function upsertClosetLaundryItemsInTx(db, { cleanCloset, allTrackedIds, inBasketSet, cleanWashed, uid, nowIso }) {
  await db
    .prepare('UPDATE laundry_basket_items SET in_basket = 0, updated_at = ? WHERE closet_owner = ?')
    .run(nowIso, cleanCloset);
  const upsert = db.prepare(
    `INSERT INTO laundry_basket_items (closet_owner, garment_id, in_basket, last_washed_date, updated_by_user_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(closet_owner, garment_id) DO UPDATE SET
       in_basket = excluded.in_basket,
       last_washed_date = COALESCE(excluded.last_washed_date, laundry_basket_items.last_washed_date),
       updated_by_user_id = excluded.updated_by_user_id,
       updated_at = excluded.updated_at`
  );
  for (const gid of allTrackedIds) {
    await upsert.run(
      cleanCloset,
      gid,
      inBasketSet.has(gid) ? 1 : 0,
      cleanWashed[String(gid)] || null,
      uid,
      nowIso
    );
  }
}

export async function replaceClosetLaundryBasket(
  db,
  closetOwner,
  { garmentIds = [], lastWashedByGarmentId = {}, updatedByUserId = null, baseVersion = undefined } = {}
) {
  await ensureLazy(db);
  const cleanCloset = String(closetOwner || '').trim();
  if (!cleanCloset) throw new Error('closetOwner required');

  const { cleanIds, cleanWashed } = parseValidatedLaundryPayload(garmentIds, lastWashedByGarmentId);
  const candidateIds = Array.from(new Set([...cleanIds, ...Object.keys(cleanWashed).map(Number)]));
  const nowIso = new Date().toISOString();
  const uid = Number.isFinite(Number(updatedByUserId)) ? Number(updatedByUserId) : null;
  const parsedBase = baseVersion !== undefined && baseVersion !== null ? Number(baseVersion) : null;
  const expectedBaseVersion = parsedBase !== null && Number.isInteger(parsedBase) && parsedBase >= 0 ? parsedBase : null;

  let staleConflict = false;
  await db.transaction(async () => {
    await db
      .prepare(
        `INSERT INTO closet_laundry_meta (closet_owner, version, updated_by_user_id, updated_at)
         VALUES (?, 0, ?, ?)
         ON CONFLICT(closet_owner) DO NOTHING`
      )
      .run(cleanCloset, uid, nowIso);
    const cas = await db
      .prepare(
        `UPDATE closet_laundry_meta
         SET version = version + 1, updated_by_user_id = ?, updated_at = ?
         WHERE closet_owner = ? AND (? = 1 OR version = ?)`
      )
      .run(uid, nowIso, cleanCloset, expectedBaseVersion === null ? 1 : 0, expectedBaseVersion ?? 0);
    if (!Number(cas?.changes)) {
      staleConflict = true;
      return;
    }
    const foreignIds = await resolveForeignGarmentIds(db, cleanCloset, candidateIds);
    const allTrackedIds = candidateIds.filter((gid) => !foreignIds.has(gid));
    const inBasketSet = new Set(cleanIds.filter((gid) => !foreignIds.has(gid)));
    await upsertClosetLaundryItemsInTx(db, { cleanCloset, allTrackedIds, inBasketSet, cleanWashed, uid, nowIso });
  });

  const latest = await getClosetLaundryBasket(db, cleanCloset);
  if (staleConflict) {
    throw createLaundryServiceError(
      409,
      'LAUNDRY_BASKET_STALE_VERSION',
      '다른 기기에서 세탁 바구니가 이미 업데이트되었습니다. 최신 상태로 동기화해 주세요.',
      { basket: latest }
    );
  }
  return latest;
}
