/**
 * server/garmentLifeEventService.js
 * ---------------------------------------------------------------------------
 * Garment care history ("이 옷의 시작과 끝"): washes and repairs besides wearing.
 * Compatible with SQLite (`node:sqlite` / `sql.js`) and PostgreSQL (`pg`).
 */
import crypto from 'node:crypto';

export const GARMENT_LIFE_EVENT_KINDS = Object.freeze(['wash', 'repair']);
export const GARMENT_WASH_METHODS = Object.freeze(['home', 'dry_clean', 'hand', 'other', '']);
export const MAX_LIFE_EVENTS_PER_GARMENT = 500;
export const MAX_LIFE_EVENT_NOTE_LENGTH = 200;
export const MAX_LIFE_EVENT_COST = 100_000_000;

const DAY_MS = 86_400_000;
const SEOUL_OFFSET_MS = 9 * 3_600_000;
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

function isRealIsoCalendarDate(raw) {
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

function addDaysIso(isoDate, deltaDays) {
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) return isoDate;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) + deltaDays * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Returns today's YYYY-MM-DD in Asia/Seoul (fixed UTC+9, no DST).
 * @param {number} [nowMs]
 * @returns {string}
 */
export function getSeoulTodayIso(nowMs = Date.now()) {
  return new Date(nowMs + SEOUL_OFFSET_MS).toISOString().slice(0, 10);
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
 * @param {Record<string, any> | null | undefined} row
 * @returns {GarmentLifeEventPayload | null}
 */
export function toLifeEventPayload(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    garmentId: Number(row.garment_id),
    kind: /** @type {GarmentLifeEventKind} */ (String(row.kind)),
    eventDate: String(row.event_date),
    method: typeof row.method === 'string' ? row.method : '',
    note: typeof row.note === 'string' ? row.note : '',
    cost: row.cost === null || row.cost === undefined ? null : Number(row.cost),
    createdAt: row.created_at ? String(row.created_at) : null,
  };
}

/**
 * Pure validator/normalizer for wash and repair events.
 * Allows up to one day past `today` (default: Asia/Seoul) for other time zones.
 *
 * @param {any} input
 * @param {{ today?: string }} [options]
 * @returns {{ ok: true, value: NormalizedLifeEvent } | { ok: false, error: string }}
 */
export function normalizeLifeEvent(input, { today } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: '요청 본문이 올바르지 않습니다.' };
  }

  const kind = typeof input.kind === 'string' ? input.kind.trim() : '';
  if (!VALID_KIND_SET.has(kind)) {
    return { ok: false, error: '기록 종류는 wash 또는 repair여야 합니다.' };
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

  const trimmedToday = typeof today === 'string' ? today.trim() : '';
  const baselineToday = isRealIsoCalendarDate(trimmedToday) ? trimmedToday : getSeoulTodayIso();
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
 * Creates a life event, enforcing the 500-event-per-garment limit inside a transaction.
 * @param {any} db
 * @param {{
 *   garmentId: number,
 *   closetOwner: string,
 *   event: NormalizedLifeEvent,
 *   createdByUserId?: number | null,
 *   nowMs?: number,
 * }} params
 * @returns {Promise<
 *   | { ok: true, event: GarmentLifeEventPayload }
 *   | { ok: false, status: number, code?: string, error: string }
 * >}
 */
export async function createGarmentLifeEvent(
  db,
  { garmentId, closetOwner, event, createdByUserId = null, nowMs = Date.now() }
) {
  await ensureGarmentLifeEventTable(db);
  const gid = Number(garmentId);
  const owner = String(closetOwner || '').trim();
  const uid =
    createdByUserId !== null &&
    createdByUserId !== undefined &&
    Number.isSafeInteger(Number(createdByUserId)) &&
    Number(createdByUserId) > 0
      ? Number(createdByUserId)
      : null;
  const id = crypto.randomUUID();
  const createdAt = new Date(nowMs).toISOString();

  const run = async (tx) => {
    const conn = tx || db;
    // PostgreSQL에서는 동시 등록 시 500건 제한이 깨지지 않도록 옷 행을 먼저 잠근다.
    const garmentRow =
      conn.dialect === 'postgres'
        ? await conn.prepare('SELECT id FROM garments WHERE id = ? FOR UPDATE').get(gid)
        : await conn.prepare('SELECT id FROM garments WHERE id = ?').get(gid);
    if (!garmentRow) {
      return { ok: false, status: 404, error: '아이템을 찾을 수 없습니다.' };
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

    await conn
      .prepare(
        `INSERT INTO garment_life_events (
           id, garment_id, closet_owner, kind, event_date, method, note, cost, created_by_user_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        gid,
        owner,
        event.kind,
        event.eventDate,
        event.method,
        event.note,
        event.cost,
        uid,
        createdAt
      );

    return {
      ok: true,
      event: {
        id,
        garmentId: gid,
        kind: event.kind,
        eventDate: event.eventDate,
        method: event.method,
        note: event.note,
        cost: event.cost,
        createdAt,
      },
    };
  };

  return /** @type {any} */ (
    typeof db.transaction === 'function' ? await db.transaction(run) : await run(db)
  );
}

/**
 * Deletes one life event scoped strictly to the given garment.
 * @param {any} db
 * @param {number} garmentId
 * @param {string} eventId
 * @returns {Promise<boolean>}
 */
export async function removeGarmentLifeEvent(db, garmentId, eventId) {
  const gid = Number(garmentId);
  const cleanEventId = typeof eventId === 'string' ? eventId.trim() : '';
  if (!db || !Number.isSafeInteger(gid) || gid <= 0 || !cleanEventId) return false;
  await ensureGarmentLifeEventTable(db);
  const result = await db
    .prepare('DELETE FROM garment_life_events WHERE id = ? AND garment_id = ?')
    .run(cleanEventId, gid);
  return Number(result?.changes || 0) > 0;
}

/**
 * Returns privacy-stripped life events for account backup export.
 * @param {any} db
 * @param {string[]} closetOwners
 * @returns {Promise<GarmentLifeEventPayload[]>}
 */
export async function listGarmentLifeEventsForClosets(db, closetOwners) {
  const cleanClosets = Array.from(
    new Set(
      (Array.isArray(closetOwners) ? closetOwners : [])
        .map((c) => String(c || '').trim())
        .filter(Boolean)
    )
  );
  if (!db || cleanClosets.length === 0) return [];
  const placeholders = cleanClosets.map(() => '?').join(', ');
  try {
    const rows = await db
      .prepare(
        `SELECT id, garment_id, kind, event_date, method, note, cost, created_at
         FROM garment_life_events
         WHERE garment_id IN (SELECT id FROM garments WHERE closet_owner IN (${placeholders}))
         ORDER BY event_date DESC, created_at DESC, id DESC`
      )
      .all(...cleanClosets);
    return (rows || []).map(toLifeEventPayload).filter(Boolean);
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
