/**
 * server/userStateService.js
 * ---------------------------------------------------------------------------
 * Cloud-synced user economy state (i balance, attendance streak, unlocked
 * backgrounds) and per-closet laundry basket persistence (including Shared
 * Closet live synchronization across co-members).
 */

import { isWishlistClosetKey, withClosetWrite } from './closetService.js';
import {
  applyEconomyLedgerTransaction as applyEconomyLedgerTxImpl,
  ensureEconomyLedgerTables,
  readUserEconomyState,
  syncUserEconomyStateCas,
} from './economyLedgerService.js';
import {
  MAX_LIFE_EVENTS_PER_GARMENT,
  addDaysIso,
  ensureGarmentLifeEventTable,
  getSeoulTodayIso,
  isRealIsoCalendarDate,
} from './garmentLifeEventService.js';
import { ensureIdempotencyTable } from './idempotencyStore.js';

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
    } catch {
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

const MAX_PG_INT4 = 2_147_483_647;
const GARMENT_LOOKUP_CHUNK_SIZE = 200;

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

  const candidateIds = [];
  for (const row of rows) {
    const gid = Number(row.garment_id);
    if (Number.isFinite(gid) && gid > 0) candidateIds.push(gid);
  }
  // Pieces that moved to another closet stay stored but are no longer sent to this one.
  const movedAwayIds = new Set();
  for (let i = 0; i < candidateIds.length; i += GARMENT_LOOKUP_CHUNK_SIZE) {
    const chunk = candidateIds.slice(i, i + GARMENT_LOOKUP_CHUNK_SIZE);
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => '?').join(', ');
    const found = await db
      .prepare(`SELECT id FROM garments WHERE closet_owner <> ? AND id IN (${placeholders})`)
      .all(cleanCloset, ...chunk);
    for (const row of found) {
      movedAwayIds.add(Number(row.id));
    }
  }

  const garmentIds = [];
  const lastWashedByGarmentId = {};
  let latestUpdated = metaRow?.updated_at ? String(metaRow.updated_at) : null;

  for (const row of rows) {
    const gid = Number(row.garment_id);
    if (!Number.isFinite(gid) || gid <= 0) continue;
    if (!movedAwayIds.has(gid)) {
      if (Number(row.in_basket) === 1) garmentIds.push(gid);
      if (row.last_washed_date) lastWashedByGarmentId[String(gid)] = String(row.last_washed_date);
    }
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

const COMPLETION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_LAUNDRY_BASKET_IDS = 1000;
export const MAX_LAUNDRY_WASH_HISTORY_ENTRIES = 2000;
export const MAX_LAUNDRY_COMPLETION_IDS = 200;
const MAX_LAUNDRY_COMPLETIONS_PER_REQUEST = 50;

function isValidGarmentIntId(value) {
  const num = Number(value);
  return Number.isInteger(num) && num >= 1 && num <= MAX_PG_INT4;
}

function parseStrictGarmentIntId(raw) {
  if (typeof raw === 'number') return isValidGarmentIntId(raw) ? raw : null;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const num = Number(raw.trim());
    return isValidGarmentIntId(num) ? num : null;
  }
  return null;
}

function createLaundryServiceError(status, code, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function parseValidatedLaundryCompletions(completion, completions, today) {
  const rawList = [];
  if (completion !== undefined && completion !== null) {
    if (typeof completion !== 'object' || Array.isArray(completion)) {
      throw createLaundryServiceError(400, 'INVALID_COMPLETION', '세탁 완료 정보가 올바르지 않습니다.');
    }
    rawList.push(completion);
  }
  if (completions !== undefined && completions !== null) {
    if (!Array.isArray(completions)) {
      throw createLaundryServiceError(400, 'INVALID_COMPLETION', '세탁 완료 목록이 올바르지 않습니다.');
    }
    rawList.push(...completions);
  }
  if (rawList.length === 0) return [];
  if (rawList.length > MAX_LAUNDRY_COMPLETIONS_PER_REQUEST) {
    throw createLaundryServiceError(
      400,
      'INVALID_COMPLETION',
      `한 번에 최대 ${MAX_LAUNDRY_COMPLETIONS_PER_REQUEST}건의 세탁 완료 기록을 보낼 수 있습니다.`
    );
  }

  const trimmedToday = typeof today === 'string' ? today.trim() : '';
  const baselineToday = isRealIsoCalendarDate(trimmedToday) ? trimmedToday : getSeoulTodayIso();
  const maxAllowedDate = addDaysIso(baselineToday, 1);

  const byId = new Map();
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw createLaundryServiceError(400, 'INVALID_COMPLETION', '세탁 완료 정보가 올바르지 않습니다.');
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!COMPLETION_ID_RE.test(id)) {
      throw createLaundryServiceError(
        400,
        'INVALID_COMPLETION_ID',
        '세탁 완료 식별자가 올바르지 않습니다.'
      );
    }
    const washDate = typeof item.washDate === 'string' ? item.washDate.trim() : '';
    if (!isRealIsoCalendarDate(washDate)) {
      throw createLaundryServiceError(
        400,
        'INVALID_COMPLETION_DATE',
        '세탁 날짜는 YYYY-MM-DD 형식의 실제 날짜여야 합니다.'
      );
    }
    if (washDate > maxAllowedDate) {
      throw createLaundryServiceError(
        400,
        'INVALID_COMPLETION_DATE',
        '미래 날짜는 기록할 수 없습니다.'
      );
    }
    if (!Array.isArray(item.garmentIds)) {
      throw createLaundryServiceError(
        400,
        'INVALID_COMPLETION_GARMENTS',
        '세탁 완료 의류 목록이 올바르지 않습니다.'
      );
    }
    if (item.garmentIds.length > MAX_LAUNDRY_COMPLETION_IDS) {
      throw createLaundryServiceError(
        400,
        'INVALID_COMPLETION_GARMENTS',
        `한 번에 최대 ${MAX_LAUNDRY_COMPLETION_IDS}벌까지 세탁 완료 기록을 남길 수 있습니다.`
      );
    }
    const garmentIds = [];
    const seen = new Set();
    for (const rawGid of item.garmentIds) {
      const gid = parseStrictGarmentIntId(rawGid);
      if (gid === null) {
        throw createLaundryServiceError(
          400,
          'INVALID_COMPLETION_GARMENTS',
          '유효하지 않은 의류 ID가 포함되어 있습니다.'
        );
      }
      if (!seen.has(gid)) {
        seen.add(gid);
        garmentIds.push(gid);
      }
    }
    if (!byId.has(id)) {
      byId.set(id, { id, washDate, garmentIds });
    }
  }
  return Array.from(byId.values());
}

async function resolveWritableOwnedGarmentIds(conn, cleanCloset, garmentIds, canWriteCloset) {
  if (!garmentIds.length || isWishlistClosetKey(cleanCloset)) return new Set();
  if (typeof canWriteCloset === 'function') {
    const verdict = await canWriteCloset(cleanCloset);
    if (verdict !== true && !(verdict && verdict.ok)) return new Set();
  }
  const lockClause = conn.dialect === 'postgres' ? ' FOR SHARE' : '';
  const ownedIds = new Set();
  for (let i = 0; i < garmentIds.length; i += GARMENT_LOOKUP_CHUNK_SIZE) {
    const chunk = garmentIds.slice(i, i + GARMENT_LOOKUP_CHUNK_SIZE);
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await conn
      .prepare(`SELECT id, closet_owner FROM garments WHERE id IN (${placeholders})${lockClause}`)
      .all(...chunk);
    for (const row of rows) {
      if (String(row.closet_owner || '') === cleanCloset) {
        ownedIds.add(Number(row.id));
      }
    }
  }
  return ownedIds;
}

async function insertLaundryCompletionEventsInTx(
  conn,
  { cleanCloset, completionList, uid, nowIso, canWriteCloset }
) {
  if (!completionList.length) return [];
  const allCompletionGids = Array.from(new Set(completionList.flatMap((c) => c.garmentIds)));
  const ownedIds = await resolveWritableOwnedGarmentIds(
    conn,
    cleanCloset,
    allCompletionGids,
    canWriteCloset
  );

  const results = [];
  for (const comp of completionList) {
    let savedCount = 0;
    const historyFullIds = [];
    const noAccessIds = [];

    for (const gid of comp.garmentIds) {
      if (!ownedIds.has(gid)) {
        noAccessIds.push(gid);
        continue;
      }
      const idempKey = `wash:${gid}:${comp.washDate}:${comp.id}`;
      // 이미 처리된 완료 건은 같은 이벤트가 다시 생기지 않도록 건너뛴다.
      const existingEvent = await conn
        .prepare('SELECT id FROM garment_life_events WHERE id = ?')
        .get(idempKey);
      if (existingEvent) {
        savedCount += 1;
        continue;
      }

      // 기록 한도를 먼저 확인해 가득 찬 경우 멱등 키 예약을 남기지 않는다.
      const countRow = await conn
        .prepare('SELECT COUNT(*) AS cnt FROM garment_life_events WHERE garment_id = ?')
        .get(gid);
      if (Number(countRow?.cnt || 0) >= MAX_LIFE_EVENTS_PER_GARMENT) {
        historyFullIds.push(gid);
        continue;
      }

      if (uid !== null && Number.isInteger(uid) && uid > 0) {
        const reserved = await conn
          .prepare(
            `INSERT INTO api_idempotency_keys (
               user_id, mutation_id, route_key, status_code, response_json, created_at
             ) VALUES (?, ?, 'PUT /laundry-basket', 200, '{"ok":true}', ?)
             ON CONFLICT (user_id, mutation_id) DO NOTHING`
          )
          .run(uid, idempKey, nowIso);
        if (!Number(reserved?.changes)) {
          savedCount += 1;
          continue;
        }
      }

      await conn
        .prepare(
          `INSERT INTO garment_life_events (
             id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id, created_at
           ) VALUES (?, ?, ?, 'wash', ?, '', '', NULL, ?, ?)
           ON CONFLICT (id) DO NOTHING`
        )
        .run(idempKey, gid, cleanCloset, comp.washDate, uid, nowIso);
      savedCount += 1;
    }

    const skippedGarmentIds = [...historyFullIds, ...noAccessIds];
    if (comp.garmentIds.length === 0) {
      results.push({ id: comp.id, status: 'saved' });
      continue;
    }
    if (savedCount === 0) {
      const reason = historyFullIds.length > 0 ? 'HISTORY_FULL' : 'NO_ACCESS';
      results.push({
        id: comp.id,
        status: 'rejected',
        reason,
        skippedGarmentIds,
        ...(historyFullIds.length > 0 ? { historyFullGarmentIds: historyFullIds } : {}),
        ...(noAccessIds.length > 0 ? { noAccessGarmentIds: noAccessIds } : {}),
      });
      continue;
    }
    if (skippedGarmentIds.length > 0) {
      const reason = historyFullIds.length > 0 ? 'HISTORY_FULL' : 'NO_ACCESS';
      results.push({
        id: comp.id,
        status: 'saved',
        reason,
        skippedGarmentIds,
        ...(historyFullIds.length > 0 ? { historyFullGarmentIds: historyFullIds } : {}),
        ...(noAccessIds.length > 0 ? { noAccessGarmentIds: noAccessIds } : {}),
      });
      continue;
    }
    results.push({ id: comp.id, status: 'saved' });
  }
  return results;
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
  {
    garmentIds = [],
    lastWashedByGarmentId = {},
    updatedByUserId = null,
    baseVersion = undefined,
    completion = undefined,
    completions = undefined,
    today = undefined,
    canWriteCloset = undefined,
    closetWriteOptions = undefined,
  } = {}
) {
  await ensureLazy(db);
  const cleanCloset = String(closetOwner || '').trim();
  if (!cleanCloset) throw new Error('closetOwner required');

  const { cleanIds, cleanWashed } = parseValidatedLaundryPayload(garmentIds, lastWashedByGarmentId);
  const completionList = parseValidatedLaundryCompletions(completion, completions, today);
  if (completionList.length > 0) {
    await ensureGarmentLifeEventTable(db);
    await ensureIdempotencyTable(db);
  }
  const candidateIds = Array.from(new Set([...cleanIds, ...Object.keys(cleanWashed).map(Number)]));
  const nowIso = new Date().toISOString();
  const uid = Number.isFinite(Number(updatedByUserId)) ? Number(updatedByUserId) : null;
  const parsedBase = baseVersion !== undefined && baseVersion !== null ? Number(baseVersion) : null;
  const expectedBaseVersion = parsedBase !== null && Number.isInteger(parsedBase) && parsedBase >= 0 ? parsedBase : null;

  let staleConflict = false;
  let completionResults = [];
  const runLaundryTx = async (tx) => {
    staleConflict = false;
    completionResults = [];
    const conn = tx || db;
    await conn
      .prepare(
        `INSERT INTO closet_laundry_meta (closet_owner, version, updated_by_user_id, updated_at)
         VALUES (?, 0, ?, ?)
         ON CONFLICT(closet_owner) DO NOTHING`
      )
      .run(cleanCloset, uid, nowIso);
    const cas = await conn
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
    const foreignIds = await resolveForeignGarmentIds(conn, cleanCloset, candidateIds);
    const allTrackedIds = candidateIds.filter((gid) => !foreignIds.has(gid));
    const inBasketSet = new Set(cleanIds.filter((gid) => !foreignIds.has(gid)));
    await upsertClosetLaundryItemsInTx(conn, { cleanCloset, allTrackedIds, inBasketSet, cleanWashed, uid, nowIso });
    completionResults = await insertLaundryCompletionEventsInTx(conn, {
      cleanCloset,
      completionList,
      uid,
      nowIso,
      canWriteCloset,
    });
  };
  if (closetWriteOptions) {
    await withClosetWrite(db, closetWriteOptions, runLaundryTx);
  } else {
    await db.transaction(runLaundryTx);
  }

  const latest = await getClosetLaundryBasket(db, cleanCloset);
  if (staleConflict) {
    throw createLaundryServiceError(
      409,
      'LAUNDRY_BASKET_STALE_VERSION',
      '다른 기기에서 세탁 바구니가 이미 업데이트되었습니다. 최신 상태로 동기화해 주세요.',
      { basket: latest }
    );
  }
  return completionList.length > 0 ? { ...latest, completions: completionResults } : latest;
}
