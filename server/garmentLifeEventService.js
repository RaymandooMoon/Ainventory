/**
 * server/garmentLifeEventService.js
 * ---------------------------------------------------------------------------
 * Garment care history ("이 옷의 시작과 끝"): washes and repairs besides wearing.
 * Compatible with SQLite (`node:sqlite` / `sql.js`) and PostgreSQL (`pg`).
 */
import crypto from 'node:crypto';
import {
  GARMENT_REPAIR_OPENS_ON,
  getSeoulTodayIso,
  isGarmentRepairOpen,
} from '../src/shared/garmentLifePolicy.js';
import { recordGarmentChanges } from './garmentChangeHistoryService.js';

export { GARMENT_REPAIR_OPENS_ON, getSeoulTodayIso, isGarmentRepairOpen };

export const GARMENT_LIFE_EVENT_KINDS = Object.freeze(['wash', 'repair']);
export const GARMENT_WASH_METHODS = Object.freeze(['home', 'dry_clean', 'hand', 'other', '']);
export const MAX_LIFE_EVENTS_PER_GARMENT = 500;
export const MAX_LIFE_EVENT_NOTE_LENGTH = 200;
export const MAX_LIFE_EVENT_COST = 100_000_000;

const GARMENT_MOVED_CONFLICT_CODE = 'GARMENT_MOVED_CONFLICT';
const GARMENT_MOVED_CONFLICT_MESSAGE =
  '옷이 다른 옷장으로 옮겨져 저장하지 못했습니다. 다시 시도해 주세요.';
const LIFE_EVENT_FORBIDDEN_CODE = 'LIFE_EVENT_FORBIDDEN';
const LIFE_EVENT_FORBIDDEN_MESSAGE = '이 기록은 적은 사람이나 옷장 주인만 지울 수 있어요.';

const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const VALID_KIND_SET = new Set(GARMENT_LIFE_EVENT_KINDS);
const VALID_METHODS_BY_KIND = Object.freeze({
  wash: new Set(GARMENT_WASH_METHODS),
  repair: new Set(['']),
});

/**
 * @typedef {'wash' | 'repair'} GarmentLifeEventKind
 * @typedef {{
 *   kind: GarmentLifeEventKind,
 *   eventDate: string,
 *   method: string,
 *   note: string,
 *   cost: number | null,
 * }} NormalizedLifeEvent
 * @typedef {{
 *   id: string,
 *   garmentId: number,
 *   kind: GarmentLifeEventKind,
 *   eventDate: string,
 *   method: string,
 *   note: string,
 *   cost: number | null,
 *   createdAt: string | null,
 * }} GarmentLifeEventPayload
 */

function isMissingTableError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === '42P01' || /no such table/i.test(msg);
}

function toPositiveUserId(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Checks whether `closetOwner` is a shared closet and whether `userId` owns it.
 * Uses a non-locking read so callers holding a garment lock never invert closet lock order.
 */
async function getClosetOwnershipContext(conn, closetOwner, userId) {
  if (!conn || !closetOwner) {
    return { isSharedCloset: false, isClosetOwner: false };
  }
  try {
    const read = async (tx) => {
      const c = tx || conn;
      const row = await c
        .prepare(
          `SELECT c.closet_type, cm.role AS member_role
           FROM closets c
           LEFT JOIN closet_members cm ON cm.closet_id = c.id AND cm.user_id = ?
           WHERE c.closet_key = ?`
        )
        .get(userId, closetOwner);
      const isSharedCloset = row?.closet_type === 'shared';
      const isClosetOwner =
        isSharedCloset &&
        userId !== null &&
        String(row?.member_role || '').trim().toLowerCase() === 'owner';
      return { isSharedCloset, isClosetOwner };
    };
    return typeof conn.transaction === 'function' ? await conn.transaction(read) : await read(conn);
  } catch (err) {
    if (isMissingTableError(err)) {
      return { isSharedCloset: false, isClosetOwner: false };
    }
    throw err;
  }
}

function stripControlChars(input) {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x1f && !(code >= 0x7f && code <= 0x9f) && !(code >= 0x200b && code <= 0x200f)) {
      out += ch;
    }
  }
  return out;
}

export function isRealIsoCalendarDate(raw) {
  if (typeof raw !== 'string') return false;
  const match = ISO_DATE_RE.exec(raw);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() + 1 === month &&
    parsed.getUTCDate() === day
  );
}

export function addDaysIso(isoDate, deltaDays) {
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) return isoDate;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + deltaDays * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Evaluates a caller-supplied closet access predicate inside a transaction.
 * Accepts either a boolean or `{ ok, status, error }`.
 * @param {((closetOwner: string) => any) | undefined} checkAccess
 * @param {string} closetOwner
 * @param {string} fallbackError
 * @returns {Promise<{ ok: true } | { ok: false, status: number, error: string }>}
 */
async function runAccessCheck(checkAccess, closetOwner, fallbackError) {
  if (typeof checkAccess !== 'function') return { ok: true };
  const verdict = await checkAccess(closetOwner);
  if (verdict === true) return { ok: true };
  if (verdict === false) return { ok: false, status: 403, error: fallbackError };
  if (verdict && verdict.ok) return { ok: true };
  return {
    ok: false,
    status: Number(verdict?.status) || 403,
    error: verdict?.error || fallbackError,
  };
}

const readyByDb = new WeakMap();

/**
 * Creates garment_life_events table and indexes (SQLite & PostgreSQL).
 * @param {any} db
 * @returns {Promise<void>}
 */
export function ensureGarmentLifeEventTable(db) {
  if (!db || typeof db.exec !== 'function') return Promise.resolve();
  if (!readyByDb.has(db)) {
    const ready = (async () => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS garment_life_events (
          id TEXT PRIMARY KEY,
          garment_id INTEGER NOT NULL,
          closet_owner TEXT NOT NULL,
          kind TEXT NOT NULL CHECK(kind IN ('wash', 'repair')),
          event_date TEXT NOT NULL,
          method TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          cost INTEGER DEFAULT NULL,
          created_by_user_id INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (garment_id) REFERENCES garments(id) ON DELETE CASCADE
        )
      `);
      await db.exec(
        'CREATE INDEX IF NOT EXISTS idx_garment_life_events_garment_date ON garment_life_events (garment_id, event_date)'
      );
      await db.exec(
        'CREATE INDEX IF NOT EXISTS idx_garment_life_events_closet ON garment_life_events (closet_owner)'
      );
    })();
    ready.catch(() => readyByDb.delete(db));
    readyByDb.set(db, ready);
  }
  return readyByDb.get(db);
}

/**
 * Formats a garment_life_events row into a privacy-stripped API/export payload.
 * When `viewerUserId` is provided (including `null` for guests), `note` and
 * `cost` are returned only when the viewer authored the row, along with `mine`
 * and `canDelete`.
 * @param {Record<string, any> | null | undefined} row
 * @param {{ viewerUserId?: number | null, isSharedCloset?: boolean, isClosetOwner?: boolean }} [options]
 * @returns {GarmentLifeEventPayload | null}
 */
export function toLifeEventPayload(
  row,
  { viewerUserId, isSharedCloset = false, isClosetOwner = false } = {}
) {
  if (!row) return null;
  const base = {
    id: String(row.id),
    garmentId: Number(row.garment_id),
    kind: /** @type {GarmentLifeEventKind} */ (String(row.kind)),
    eventDate: String(row.event_date),
    method: typeof row.method === 'string' ? row.method : '',
    createdAt: row.created_at ? String(row.created_at) : null,
  };
  if (viewerUserId === undefined) {
    return {
      ...base,
      note: typeof row.note === 'string' ? row.note : '',
      cost: row.cost === null || row.cost === undefined ? null : Number(row.cost),
    };
  }
  const viewerId = toPositiveUserId(viewerUserId);
  const authorId = toPositiveUserId(row.created_by_user_id);
  const mine = viewerId !== null && authorId !== null && authorId === viewerId;
  const canDelete = !isSharedCloset ? viewerId !== null : isClosetOwner || mine;
  if (!mine) {
    return /** @type {any} */ ({ ...base, mine: false, canDelete });
  }
  return /** @type {any} */ ({
    ...base,
    note: typeof row.note === 'string' ? row.note : '',
    cost: row.cost === null || row.cost === undefined ? null : Number(row.cost),
    mine: true,
    canDelete,
  });
}

/**
 * Pure validator/normalizer for wash and repair events.
 * Allows up to one day past `today` (default: Asia/Seoul) for other time zones.
 *
 * @param {any} input
 * @param {{ today?: string }} [options]
 * @returns {{ ok: true, value: NormalizedLifeEvent } | { ok: false, status?: number, code?: string, error: string }}
 */
export function normalizeLifeEvent(input, { today } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '요청 본문이 올바르지 않습니다.' };
  }

  const trimmedToday = typeof today === 'string' ? today.trim() : '';
  const baselineToday = isRealIsoCalendarDate(trimmedToday) ? trimmedToday : getSeoulTodayIso();
  const repairOpen = isGarmentRepairOpen(baselineToday);

  const kind = typeof input.kind === 'string' ? input.kind.trim() : '';
  if (!VALID_KIND_SET.has(kind)) {
    return { ok: false, error: '기록 종류는 wash 또는 repair여야 합니다.' };
  }
  if (kind === 'repair' && !repairOpen) {
    return {
      ok: false,
      status: 403,
      code: 'NOT_OPEN_YET',
      error: '수선 기록은 2027년 1월 25일부터 남길 수 있어요.',
    };
  }

  const rawDate = Object.prototype.hasOwnProperty.call(input, 'eventDate')
    ? input.eventDate
    : input.event_date;
  if (typeof rawDate !== 'string') {
    return { ok: false, error: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };
  }
  const eventDate = rawDate.trim();
  if (!isRealIsoCalendarDate(eventDate)) {
    return { ok: false, error: '존재하지 않는 날짜이거나 YYYY-MM-DD 형식이 아닙니다.' };
  }

  const maxAllowedDate = addDaysIso(baselineToday, 1);
  if (eventDate > maxAllowedDate) {
    return { ok: false, error: '미래 날짜는 기록할 수 없습니다.' };
  }

  const rawMethod = input.method === undefined || input.method === null ? '' : input.method;
  if (typeof rawMethod !== 'string') {
    return { ok: false, error: '세탁·수선 방법이 올바르지 않습니다.' };
  }
  const method = rawMethod.trim();
  if (!VALID_METHODS_BY_KIND[kind].has(method)) {
    return {
      ok: false,
      error:
        kind === 'wash'
          ? '세탁 방법은 home, dry_clean, hand, other 중 하나여야 합니다.'
          : '수선 기록에는 세탁 방법을 지정할 수 없습니다.',
    };
  }

  const rawNote = input.note === undefined || input.note === null ? '' : input.note;
  if (typeof rawNote !== 'string') {
    return { ok: false, error: '메모는 문자열이어야 합니다.' };
  }
  const note = stripControlChars(rawNote.replace(/[\r\n\t]+/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  if ([...note].length > MAX_LIFE_EVENT_NOTE_LENGTH) {
    return { ok: false, error: `메모는 ${MAX_LIFE_EVENT_NOTE_LENGTH}자 이하로 입력해 주세요.` };
  }

  /** @type {number | null} */
  let cost = null;
  if (input.cost !== undefined && input.cost !== null && input.cost !== '') {
    if (
      typeof input.cost !== 'number' ||
      !Number.isSafeInteger(input.cost) ||
      input.cost < 0 ||
      input.cost > MAX_LIFE_EVENT_COST
    ) {
      return { ok: false, error: '비용은 0 이상 100,000,000 이하의 정수여야 합니다.' };
    }
    cost = input.cost === 0 ? 0 : input.cost;
  }

  if (!repairOpen && (note.length > 0 || cost !== null)) {
    return {
      ok: false,
      status: 403,
      code: 'NOT_OPEN_YET',
      error: '메모와 비용은 2027년 1월 25일부터 남길 수 있어요.',
    };
  }

  return {
    ok: true,
    value: {
      kind: /** @type {GarmentLifeEventKind} */ (kind),
      eventDate,
      method,
      note,
      cost,
    },
  };
}

/**
 * Lists all life events for a single garment, newest date first.
 * @param {any} db
 * @param {number} garmentId
 * @returns {Promise<GarmentLifeEventPayload[]>}
 */
export async function listGarmentLifeEvents(db, garmentId) {
  const gid = Number(garmentId);
  if (!db || !Number.isSafeInteger(gid) || gid <= 0) return [];
  await ensureGarmentLifeEventTable(db);
  const rows = await db
    .prepare(
      `SELECT id, garment_id, kind, event_date, method, note, cost, created_at
       FROM garment_life_events
       WHERE garment_id = ?
       ORDER BY event_date DESC, created_at DESC, id DESC`
    )
    .all(gid);
  return (rows || []).map(toLifeEventPayload).filter(Boolean);
}

/**
 * Reads a garment's current closet, verifies access, and loads events, wear
 * summary, and last washed date inside the same transaction so a concurrent
 * closet move cannot leak another closet's records.
 *
 * @param {any} db
 * @param {{
 *   garmentId: number,
 *   viewerUserId?: number | null,
 *   checkAccess?: (closetOwner: string) => any,
 *   getWearSummary?: (conn: any, garmentId: number) => Promise<any>,
 *   getLastWashedDate?: (conn: any, closetOwner: string, garmentId: number) => Promise<string | null>,
 * }} params
 * @returns {Promise<
 *   | { ok: true, garmentId: number, closetOwner: string, events: GarmentLifeEventPayload[], wear: any, lastWashedDate: string | null }
 *   | { ok: false, status: number, error: string }
 * >}
 */
export async function getGarmentLifeSnapshot(
  db,
  { garmentId, viewerUserId = null, checkAccess, getWearSummary, getLastWashedDate }
) {
  const gid = Number(garmentId);
  if (!db || !Number.isSafeInteger(gid) || gid <= 0) {
    return { ok: false, status: 404, error: '아이템을 찾을 수 없습니다.' };
  }
  await ensureGarmentLifeEventTable(db);

  const run = async (tx) => {
    const conn = tx || db;
    // PostgreSQL에서는 동시 옷장 이동 중 다른 옷장 기록이 섞이지 않도록 읽기 잠금을 건다.
    const garmentRow =
      conn.dialect === 'postgres'
        ? await conn
            .prepare('SELECT id, closet_owner FROM garments WHERE id = ? FOR SHARE')
            .get(gid)
        : await conn.prepare('SELECT id, closet_owner FROM garments WHERE id = ?').get(gid);
    if (!garmentRow) {
      return { ok: false, status: 404, error: '아이템을 찾을 수 없습니다.' };
    }
    const currentClosetOwner = String(garmentRow.closet_owner || '').trim();
    const access = await runAccessCheck(
      checkAccess,
      currentClosetOwner,
      '다른 사용자의 옷장 아이템 기록은 볼 수 없습니다.'
    );
    if (!access.ok) return access;

    const ownership = await getClosetOwnershipContext(
      conn,
      currentClosetOwner,
      toPositiveUserId(viewerUserId)
    );
    const rows = await conn
      .prepare(
        `SELECT id, garment_id, kind, event_date, method, note, cost, created_by_user_id, created_at
         FROM garment_life_events
         WHERE garment_id = ?
         ORDER BY event_date DESC, created_at DESC, id DESC`
      )
      .all(gid);
    const events = (rows || [])
      .map((row) => toLifeEventPayload(row, { viewerUserId, ...ownership }))
      .filter(Boolean);
    const wear =
      typeof getWearSummary === 'function'
        ? await getWearSummary(conn, gid)
        : { days: 0, logs: 0, firstDate: null, lastDate: null };
    const lastWashedDate =
      typeof getLastWashedDate === 'function'
        ? await getLastWashedDate(conn, currentClosetOwner, gid)
        : await getGarmentLastWashedDate(conn, currentClosetOwner, gid);

    return {
      ok: true,
      garmentId: gid,
      closetOwner: currentClosetOwner,
      events,
      wear,
      lastWashedDate,
    };
  };

  return /** @type {any} */ (
    typeof db.transaction === 'function' ? await db.transaction(run) : await run(db)
  );
}

/**
 * Creates a life event, verifying current closet access (with FOR UPDATE on
 * PostgreSQL) and enforcing the opening date and 500-event limit inside the
 * same transaction.
 * @param {any} db
 * @param {{
 *   garmentId: number,
 *   closetOwner?: string,
 *   event: NormalizedLifeEvent,
 *   createdByUserId?: number | null,
 *   nowMs?: number,
 *   today?: string,
 *   checkAccess?: (closetOwner: string) => any,
 *   tx?: any,
 *   expectedClosetOwner?: string,
 * }} params
 * @returns {Promise<
 *   | { ok: true, event: GarmentLifeEventPayload }
 *   | { ok: false, status: number, code?: string, error: string }
 * >}
 */
export async function createGarmentLifeEvent(
  db,
  {
    garmentId,
    closetOwner = '',
    event,
    createdByUserId = null,
    nowMs = Date.now(),
    today,
    checkAccess,
    tx = undefined,
    expectedClosetOwner = '',
  }
) {
  await ensureGarmentLifeEventTable(db);
  const gid = Number(garmentId);
  const fallbackOwner = String(closetOwner || '').trim();
  const cleanExpected = String(expectedClosetOwner || '').trim();
  const uid =
    createdByUserId !== null &&
    createdByUserId !== undefined &&
    Number.isSafeInteger(Number(createdByUserId)) &&
    Number(createdByUserId) > 0
      ? Number(createdByUserId)
      : null;
  const trimmedToday = typeof today === 'string' ? today.trim() : '';
  const baselineToday = isRealIsoCalendarDate(trimmedToday)
    ? trimmedToday
    : getSeoulTodayIso(nowMs);
  const id = crypto.randomUUID();
  const createdAt = new Date(nowMs).toISOString();

  const run = async (tx) => {
    const conn = tx || db;
    // PostgreSQL에서는 동시 이동·등록 시 권한 검사와 500건 제한이 깨지지 않도록 옷 행을 먼저 잠근다.
    const garmentRow =
      conn.dialect === 'postgres'
        ? await conn
            .prepare('SELECT id, closet_owner FROM garments WHERE id = ? FOR UPDATE')
            .get(gid)
        : await conn.prepare('SELECT id, closet_owner FROM garments WHERE id = ?').get(gid);
    if (!garmentRow) {
      return { ok: false, status: 404, error: '아이템을 찾을 수 없습니다.' };
    }
    const currentClosetOwner = String(garmentRow.closet_owner || '').trim();
    if (cleanExpected && currentClosetOwner !== cleanExpected) {
      return {
        ok: false,
        status: 409,
        code: GARMENT_MOVED_CONFLICT_CODE,
        error: GARMENT_MOVED_CONFLICT_MESSAGE,
      };
    }
    const access = await runAccessCheck(
      checkAccess,
      currentClosetOwner,
      '다른 사용자의 옷장 아이템은 기록할 수 없습니다.'
    );
    if (!access.ok) return access;

    if (!isGarmentRepairOpen(baselineToday)) {
      if (event.kind === 'repair') {
        return {
          ok: false,
          status: 403,
          code: 'NOT_OPEN_YET',
          error: '수선 기록은 2027년 1월 25일부터 남길 수 있어요.',
        };
      }
      const hasNote = typeof event.note === 'string' && event.note.trim().length > 0;
      const hasCost = event.cost !== null && event.cost !== undefined;
      if (hasNote || hasCost) {
        return {
          ok: false,
          status: 403,
          code: 'NOT_OPEN_YET',
          error: '메모와 비용은 2027년 1월 25일부터 남길 수 있어요.',
        };
      }
    }

    const countRow = await conn
      .prepare('SELECT COUNT(*) AS cnt FROM garment_life_events WHERE garment_id = ?')
      .get(gid);
    if (Number(countRow?.cnt || 0) >= MAX_LIFE_EVENTS_PER_GARMENT) {
      return {
        ok: false,
        status: 409,
        code: 'LIFE_EVENT_LIMIT',
        error: `이 옷에는 세탁·수선 기록을 최대 ${MAX_LIFE_EVENTS_PER_GARMENT}건까지 남길 수 있습니다.`,
      };
    }

    const insertRes = cleanExpected
      ? await conn
          .prepare(
            `INSERT INTO garment_life_events (
               id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id, created_at
             )
             SELECT
               CAST(? AS TEXT), CAST(? AS INTEGER), CAST(? AS TEXT), CAST(? AS TEXT),
               CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS INTEGER),
               CAST(? AS INTEGER), CAST(? AS TEXT)
             FROM garments
             WHERE id = ? AND closet_owner = ?`
          )
          .run(
            id,
            gid,
            cleanExpected,
            event.kind,
            event.eventDate,
            event.method,
            event.note,
            event.cost,
            uid,
            createdAt,
            gid,
            cleanExpected
          )
      : await conn
          .prepare(
            `INSERT INTO garment_life_events (
               id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            gid,
            currentClosetOwner || fallbackOwner,
            event.kind,
            event.eventDate,
            event.method,
            event.note,
            event.cost,
            uid,
            createdAt
          );
    if (cleanExpected && Number(insertRes?.changes || 0) === 0) {
      return {
        ok: false,
        status: 409,
        code: GARMENT_MOVED_CONFLICT_CODE,
        error: GARMENT_MOVED_CONFLICT_MESSAGE,
      };
    }

    return {
      ok: true,
      event: /** @type {any} */ (
        uid !== null
          ? {
              id,
              garmentId: gid,
              kind: event.kind,
              eventDate: event.eventDate,
              method: event.method,
              note: event.note,
              cost: event.cost,
              mine: true,
              canDelete: true,
              createdAt,
            }
          : {
              id,
              garmentId: gid,
              kind: event.kind,
              eventDate: event.eventDate,
              method: event.method,
              mine: false,
              canDelete: false,
              createdAt,
            }
      ),
    };
  };

  return /** @type {any} */ (
    tx
      ? await run(tx)
      : typeof db.transaction === 'function'
        ? await db.transaction(run)
        : await run(db)
  );
}

/**
 * Deletes one life event scoped strictly to the given garment, verifying
 * current closet access (with FOR UPDATE on PostgreSQL) and shared-closet
 * author/owner rights in the same transaction.
 * @param {any} db
 * @param {number} garmentId
 * @param {string} eventId
 * @param {{ checkAccess?: (closetOwner: string) => any, actorUserId?: number | null, tx?: any, expectedClosetOwner?: string }} [options]
 * @returns {Promise<{ ok: true } | { ok: false, status: number, code?: string, error: string }>}
 */
export async function removeGarmentLifeEvent(
  db,
  garmentId,
  eventId,
  { checkAccess, actorUserId = null, tx = undefined, expectedClosetOwner = '' } = {}
) {
  const gid = Number(garmentId);
  const cleanEventId = typeof eventId === 'string' ? eventId.trim() : '';
  const cleanExpected = String(expectedClosetOwner || '').trim();
  if (!db || !Number.isSafeInteger(gid) || gid <= 0 || !cleanEventId) {
    return { ok: false, status: 404, error: '세탁·수선 기록을 찾을 수 없습니다.' };
  }
  await ensureGarmentLifeEventTable(db);

  const run = async (tx) => {
    const conn = tx || db;
    const garmentRow =
      conn.dialect === 'postgres'
        ? await conn
            .prepare('SELECT id, closet_owner FROM garments WHERE id = ? FOR UPDATE')
            .get(gid)
        : await conn.prepare('SELECT id, closet_owner FROM garments WHERE id = ?').get(gid);
    if (!garmentRow) {
      return { ok: false, status: 404, error: '아이템을 찾을 수 없습니다.' };
    }
    const currentClosetOwner = String(garmentRow.closet_owner || '').trim();
    if (cleanExpected && currentClosetOwner !== cleanExpected) {
      return {
        ok: false,
        status: 409,
        code: GARMENT_MOVED_CONFLICT_CODE,
        error: GARMENT_MOVED_CONFLICT_MESSAGE,
      };
    }
    const access = await runAccessCheck(
      checkAccess,
      currentClosetOwner,
      '다른 사용자의 옷장 아이템 기록은 삭제할 수 없습니다.'
    );
    if (!access.ok) return access;

    const actorId = toPositiveUserId(actorUserId);
    const { isSharedCloset, isClosetOwner } = await getClosetOwnershipContext(
      conn,
      currentClosetOwner,
      actorId
    );
    if (isSharedCloset) {
      const eventRow = await conn
        .prepare(
          'SELECT id, created_by_user_id FROM garment_life_events WHERE id = ? AND garment_id = ?'
        )
        .get(cleanEventId, gid);
      if (!eventRow) {
        return { ok: false, status: 404, error: '세탁·수선 기록을 찾을 수 없습니다.' };
      }
      const authorId = toPositiveUserId(eventRow.created_by_user_id);
      const allowed =
        isClosetOwner || (actorId !== null && authorId !== null && actorId === authorId);
      if (!allowed) {
        return {
          ok: false,
          status: 403,
          code: LIFE_EVENT_FORBIDDEN_CODE,
          error: LIFE_EVENT_FORBIDDEN_MESSAGE,
        };
      }
    }

    const removed = await conn
      .prepare('SELECT kind, event_date FROM garment_life_events WHERE id = ? AND garment_id = ?')
      .get(cleanEventId, gid);
    const result = cleanExpected
      ? await conn
          .prepare(
            `DELETE FROM garment_life_events
             WHERE id = ? AND garment_id = ?
               AND EXISTS (SELECT 1 FROM garments WHERE id = ? AND closet_owner = ?)`
          )
          .run(cleanEventId, gid, gid, cleanExpected)
      : await conn
          .prepare('DELETE FROM garment_life_events WHERE id = ? AND garment_id = ?')
          .run(cleanEventId, gid);
    if (Number(result?.changes || 0) === 0) {
      if (cleanExpected) {
        const stillHere = await conn
          .prepare('SELECT closet_owner FROM garments WHERE id = ?')
          .get(gid);
        if (!stillHere || String(stillHere.closet_owner || '').trim() !== cleanExpected) {
          return {
            ok: false,
            status: 409,
            code: GARMENT_MOVED_CONFLICT_CODE,
            error: GARMENT_MOVED_CONFLICT_MESSAGE,
          };
        }
      }
      return { ok: false, status: 404, error: '세탁·수선 기록을 찾을 수 없습니다.' };
    }
    if (removed) {
      await recordGarmentChanges(conn, gid, [
        { field: 'care_record', from: `${removed.kind} ${removed.event_date}`, to: null },
      ]);
    }
    return { ok: true };
  };

  return /** @type {any} */ (
    tx
      ? await run(tx)
      : typeof db.transaction === 'function'
        ? await db.transaction(run)
        : await run(db)
  );
}

/**
 * Clears note and cost on events belonging to the given garments when the
 * author is not allowed to carry details into `newClosetKey`. When
 * `allowedAuthorIds` is passed, only those authors keep note/cost (including
 * clearing NULL-authored rows and authors who happen to be in `newClosetKey`).
 * Date, kind, and method travel with the garment and are preserved.
 * Uses a nested transaction (PostgreSQL SAVEPOINT) so a missing table never aborts the caller.
 *
 * @param {any} db
 * @param {number[]} garmentIds
 * @param {string} newClosetKey
 * @param {{ fallbackMemberIds?: number[]; allowedAuthorIds?: number[] | null }} [options]
 * @returns {Promise<number>}
 */
export async function clearNonMemberLifeEventDetails(
  db,
  garmentIds,
  newClosetKey,
  { fallbackMemberIds = [], allowedAuthorIds = null } = {}
) {
  const ids = Array.from(
    new Set(
      (Array.isArray(garmentIds) ? garmentIds : [])
        .map((v) => Number(v))
        .filter((n) => Number.isSafeInteger(n) && n > 0)
    )
  );
  const hasAllowedAuthors = Array.isArray(allowedAuthorIds);
  const cleanKey = String(newClosetKey || '').trim();
  if (!db || ids.length === 0 || (!hasAllowedAuthors && !cleanKey)) return 0;

  try {
    const run = async (tx) => {
      const conn = tx || db;
      let sourceIds;
      if (hasAllowedAuthors) {
        sourceIds = allowedAuthorIds.map((v) => Number(v));
      } else {
        const memberRows = await conn
          .prepare(
            `SELECT cm.user_id
             FROM closet_members cm
             JOIN closets c ON c.id = cm.closet_id
             WHERE c.closet_key = ?`
          )
          .all(cleanKey);
        sourceIds =
          memberRows && memberRows.length > 0
            ? memberRows.map((r) => Number(r.user_id))
            : fallbackMemberIds.map((v) => Number(v));
      }
      const memberIds = Array.from(
        new Set(sourceIds.filter((n) => Number.isSafeInteger(n) && n > 0))
      );

      let changed = 0;
      const chunkSize = 200;
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const garmentPlaceholders = chunk.map(() => '?').join(', ');
        if (memberIds.length === 0) {
          const res = await conn
            .prepare(
              `UPDATE garment_life_events
               SET note = '', cost = NULL
               WHERE garment_id IN (${garmentPlaceholders})
                 AND (note != '' OR cost IS NOT NULL)`
            )
            .run(...chunk);
          changed += Number(res?.changes || 0);
        } else {
          const memberPlaceholders = memberIds.map(() => '?').join(', ');
          const authorMismatchClause = hasAllowedAuthors
            ? `(created_by_user_id IS NULL OR created_by_user_id NOT IN (${memberPlaceholders}))`
            : `created_by_user_id IS NOT NULL AND created_by_user_id NOT IN (${memberPlaceholders})`;
          const res = await conn
            .prepare(
              `UPDATE garment_life_events
               SET note = '', cost = NULL
               WHERE garment_id IN (${garmentPlaceholders})
                 AND ${authorMismatchClause}
                 AND (note != '' OR cost IS NOT NULL)`
            )
            .run(...chunk, ...memberIds);
          changed += Number(res?.changes || 0);
        }
      }
      return changed;
    };

    return typeof db.transaction === 'function' ? await db.transaction(run) : await run(db);
  } catch (err) {
    if (isMissingTableError(err)) return 0;
    throw err;
  }
}

/**
 * Returns privacy-stripped life events for account backup export:
 * garments now in `closetOwners`, plus every event written by `authorUserId`.
 * `note` and `cost` are included only on events written by `authorUserId`;
 * for other authors' events, `note` and `cost` are omitted.
 *
 * @param {any} db
 * @param {string[]} closetOwners
 * @param {{ authorUserId?: number | null }} [options]
 * @returns {Promise<Array<Record<string, any>>>}
 */
export async function listGarmentLifeEventsForClosets(
  db,
  closetOwners,
  { authorUserId = null } = {}
) {
  const cleanClosets = Array.from(
    new Set(
      (Array.isArray(closetOwners) ? closetOwners : [])
        .map((c) => String(c || '').trim())
        .filter(Boolean)
    )
  );
  const uid =
    authorUserId !== null &&
    authorUserId !== undefined &&
    Number.isSafeInteger(Number(authorUserId)) &&
    Number(authorUserId) > 0
      ? Number(authorUserId)
      : null;
  if (!db || (cleanClosets.length === 0 && uid === null)) return [];

  const conditions = [];
  const params = [];
  if (cleanClosets.length > 0) {
    const placeholders = cleanClosets.map(() => '?').join(', ');
    conditions.push(
      `garment_id IN (SELECT id FROM garments WHERE closet_owner IN (${placeholders}))`
    );
    params.push(...cleanClosets);
  }
  if (uid !== null) {
    conditions.push('created_by_user_id = ?');
    params.push(uid);
  }

  try {
    const rows = await db
      .prepare(
        `SELECT id, garment_id, kind, event_date, method, note, cost, created_by_user_id, created_at
         FROM garment_life_events
         WHERE ${conditions.join(' OR ')}
         ORDER BY event_date DESC, created_at DESC, id DESC`
      )
      .all(...params);
    return (rows || [])
      .map((row) => {
        const isAuthor = uid !== null && Number(row.created_by_user_id) === uid;
        if (isAuthor) return toLifeEventPayload(row);
        return {
          id: String(row.id),
          garmentId: Number(row.garment_id),
          kind: /** @type {GarmentLifeEventKind} */ (String(row.kind)),
          eventDate: String(row.event_date),
          method: typeof row.method === 'string' ? row.method : '',
          createdAt: row.created_at ? String(row.created_at) : null,
        };
      })
      .filter(Boolean);
  } catch (err) {
    if (isMissingTableError(err)) return [];
    throw err;
  }
}

/**
 * Deletes the life events of garments now in the given closets, plus leftovers whose garment is gone.
 * 다른 옷장으로 옮겨진 옷의 기록은 그 옷을 따라가므로 지우지 않습니다. 옷을 지우기 전에 부르세요.
 * Uses a nested transaction (PostgreSQL SAVEPOINT) so a missing table never aborts the caller.
 *
 * @param {any} db
 * @param {string[]} closetOwners
 * @returns {Promise<number>}
 */
export async function deleteGarmentLifeEventsForClosets(db, closetOwners) {
  const cleanClosets = Array.from(
    new Set(
      (Array.isArray(closetOwners) ? closetOwners : [])
        .map((c) => String(c || '').trim())
        .filter(Boolean)
    )
  );
  if (!db || cleanClosets.length === 0) return 0;
  const placeholders = cleanClosets.map(() => '?').join(', ');
  try {
    const run = () =>
      db
        .prepare(
          `DELETE FROM garment_life_events
           WHERE garment_id IN (SELECT id FROM garments WHERE closet_owner IN (${placeholders}))
              OR (closet_owner IN (${placeholders}) AND garment_id NOT IN (SELECT id FROM garments))`
        )
        .run(...cleanClosets, ...cleanClosets);
    const result = typeof db.transaction === 'function' ? await db.transaction(run) : await run();
    return Number(result?.changes || 0);
  } catch (err) {
    if (isMissingTableError(err)) return 0;
    throw err;
  }
}

/**
 * Explicitly removes all life events for one garment (covers SQLite connections with FK off).
 * @param {any} db
 * @param {number} garmentId
 * @returns {Promise<number>}
 */
export async function deleteGarmentLifeEventsForGarment(db, garmentId) {
  const gid = Number(garmentId);
  if (!db || !Number.isSafeInteger(gid) || gid <= 0) return 0;
  try {
    const run = () => db.prepare('DELETE FROM garment_life_events WHERE garment_id = ?').run(gid);
    const result = typeof db.transaction === 'function' ? await db.transaction(run) : await run();
    return Number(result?.changes || 0);
  } catch (err) {
    if (isMissingTableError(err)) return 0;
    throw err;
  }
}

/**
 * Reads `laundry_basket_items.last_washed_date` for one garment in its closet (or null).
 * @param {any} db
 * @param {string} closetOwner
 * @param {number} garmentId
 * @returns {Promise<string | null>}
 */
export async function getGarmentLastWashedDate(db, closetOwner, garmentId) {
  const gid = Number(garmentId);
  const cleanCloset = String(closetOwner || '').trim();
  if (!db || !cleanCloset || !Number.isSafeInteger(gid) || gid <= 0) return null;
  try {
    const row = await db
      .prepare(
        `SELECT last_washed_date
         FROM laundry_basket_items
         WHERE closet_owner = ? AND garment_id = ?
         LIMIT 1`
      )
      .get(cleanCloset, gid);
    return row?.last_washed_date ? String(row.last_washed_date) : null;
  } catch (err) {
    if (isMissingTableError(err)) return null;
    throw err;
  }
}
