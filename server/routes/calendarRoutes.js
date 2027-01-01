/**
 * server/routes/calendarRoutes.js
 * ---------------------------------------------------------------------------
 * Calendar OOTD wear logs, future reservations, and ICS export endpoints.
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: EDITABLE domain router (scripts/cbt-approved-dev-runner.mjs).
 */

import crypto from 'node:crypto';
import {
  FUTURE_WORN_ERROR_EN,
  FUTURE_WORN_ERROR_KO,
  INVALID_DATE_ERROR_EN,
  INVALID_DATE_ERROR_KO,
  evaluateCalendarEntrySelection,
  getLatestLocalToday,
  isFutureWornDisallowed,
  isValidIsoCalendarDate,
  resolveDefaultWornDate,
} from '../../src/shared/calendarDateRules.js';
import { isActiveClosetGarment } from '../../src/shared/garmentStatus.js';
import {
  dedupePositiveIntIds,
  parseCountedWears,
  reconcileCalendarMutationStatsInTx,
} from '../calendarStatsService.js';
import {
  buildClosetWriteOptions,
  isClosetAccessRevokedError,
  isWishlistClosetKey,
  withClosetWrite,
} from '../closetService.js';
import db from '../db.js';
import { createIdempotencyMiddleware } from '../idempotencyStore.js';
import { recordGarmentChanges } from '../garmentChangeHistoryService.js';
import { awardProgressionXp } from '../progressionService.js';
import { SITE_DEMO_ROLE_CODE } from '../rbac.js';

/** @param {any} conn @param {Array<{ id: number, from: string, to: string | null }>} moved */
async function recordMovedWears(conn, moved) {
  for (const { id, from, to } of moved) {
    await recordGarmentChanges(conn, id, [{ field: 'wear_record', from, to }]);
  }
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerCalendarRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    buildClosetInClause,
    parseGarmentRow,
    safeParseJsonArray,
    escapeIcsText,
    canWriteClosetOwner,
  } = deps;

  async function loadCalendarGarmentMap(closets, conn = db) {
    const garmentInSpec = buildClosetInClause(closets, 'closet_owner');
    const garmentRows = await conn
      .prepare(`SELECT * FROM garments WHERE ${garmentInSpec.clause}`)
      .all(...garmentInSpec.params);
    return new Map(garmentRows.map((g) => [g.id, parseGarmentRow(g)]));
  }

  async function loadAuthorizedGarmentMap(req, authz, conn = db) {
    const realGarmentClosets = Array.from(
      new Set([
        ...authz.closets.filter((c) => !isWishlistClosetKey(c)),
        ...(req.userClosetAuth?.realClosets || []),
      ])
    );
    return loadCalendarGarmentMap(realGarmentClosets, conn);
  }

  function normalizeStoredOutfitId(val) {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  function normalizeExpectedOutfitId(val) {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isSafeInteger(n) && n > 0 ? n : Number.NaN;
  }

  function normalizeExpectedTemp(val) {
    if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
    const n = Number(val);
    return Number.isFinite(n) ? (n === 0 ? 0 : n) : Number.NaN;
  }

  function matchesExpectedCalendarLog(existing, expect) {
    if (!expect || typeof expect !== 'object' || Array.isArray(expect)) return false;

    const existingDate = String(existing.worn_date ?? '').slice(0, 10);
    const expectedDate = String(expect.worn_date ?? '').slice(0, 10);
    if (existingDate !== expectedDate) return false;

    const existingStatus = String(existing.status || 'worn').trim() || 'worn';
    const expectedStatus = String(expect.status || 'worn').trim() || 'worn';
    if (existingStatus !== expectedStatus) return false;

    if (!Array.isArray(expect.item_ids)) return false;
    const existingIds = dedupePositiveIntIds(safeParseJsonArray(existing.item_ids, [])).sort(
      (a, b) => a - b
    );
    const expectedIds = dedupePositiveIntIds(expect.item_ids).sort((a, b) => a - b);
    if (
      existingIds.length !== expectedIds.length ||
      existingIds.some((gid, idx) => gid !== expectedIds[idx])
    ) {
      return false;
    }

    if (normalizeStoredOutfitId(existing.outfit_id) !== normalizeExpectedOutfitId(expect.outfit_id)) {
      return false;
    }

    if (Object.prototype.hasOwnProperty.call(expect, 'hidden_item_count')) {
      const actualHidden =
        Number.isSafeInteger(Number(existing.hidden_item_count)) &&
        Number(existing.hidden_item_count) > 0
          ? Number(existing.hidden_item_count)
          : 0;
      const rawExpectedHidden = expect.hidden_item_count;
      const expectedHidden =
        rawExpectedHidden === null || rawExpectedHidden === undefined || rawExpectedHidden === ''
          ? 0
          : typeof rawExpectedHidden === 'boolean' || Array.isArray(rawExpectedHidden)
            ? Number.NaN
            : Number(rawExpectedHidden);
      if (
        !Number.isSafeInteger(expectedHidden) ||
        expectedHidden < 0 ||
        expectedHidden !== actualHidden
      ) {
        return false;
      }
    }

    if (Object.prototype.hasOwnProperty.call(expect, 'change_mark')) {
      const rawExpectedMark = expect.change_mark;
      if (
        typeof rawExpectedMark === 'boolean' ||
        (rawExpectedMark !== null && typeof rawExpectedMark === 'object')
      ) {
        return false;
      }
      if (String(existing.change_mark ?? '') !== String(rawExpectedMark ?? '')) {
        return false;
      }
    }

    const existingNote = String(existing.note ?? '').trim().slice(0, 500);
    const expectedNote = String(expect.note ?? '').trim().slice(0, 500);
    if (existingNote !== expectedNote) return false;

    const existingWeather = String(existing.weather_summary ?? '').trim().slice(0, 120);
    const expectedWeather = String(expect.weather_summary ?? '').trim().slice(0, 120);
    if (existingWeather !== expectedWeather) return false;

    if (normalizeExpectedTemp(existing.temp_c) !== normalizeExpectedTemp(expect.temp_c)) {
      return false;
    }

    return true;
  }

  function normalizeOptionalTempC(val) {
    if (val === null || val === undefined || typeof val === 'boolean' || Array.isArray(val)) {
      return null;
    }
    if (typeof val === 'string' && val.trim() === '') return null;
    const n = Number(val);
    if (!Number.isFinite(n)) return null;
    return n === 0 ? 0 : n;
  }

  /**
   * @param {any} val
   * @returns {{ ok: true, id: number | null } | { ok: false, id: null }}
   */
  function parseOptionalPositiveIntId(val) {
    if (val === null || val === undefined || val === '') return { ok: true, id: null };
    if (typeof val === 'boolean' || Array.isArray(val) || typeof val === 'object') {
      return { ok: false, id: null };
    }
    if (typeof val === 'string' && val.trim() === '') return { ok: true, id: null };
    const n = Number(val);
    if (!Number.isSafeInteger(n) || n <= 0) return { ok: false, id: null };
    return { ok: true, id: n };
  }

  const GARMENT_INACTIVE_ERROR_KO =
    '기부하거나 정리한 옷은 새 착용으로 기록할 수 없어요. 지금 옷장에 있는 옷을 골라 주세요.';
  const GARMENT_INACTIVE_ERROR_EN =
    'Clothes you donated, sold or archived cannot be logged as a new wear. Choose pieces that are in your closet now.';

  // Earliest calendar day anywhere on Earth (UTC-12), so nobody's today is treated as past.
  function getEarliestLocalToday(nowMs = Date.now()) {
    return new Date(nowMs - 12 * 3600 * 1000).toISOString().slice(0, 10);
  }

  /**
   * @param {any} conn
   * @param {number[]} ids
   * @param {Map<number, any> | null} [statusById]
   * @param {{ forUpdate?: boolean }} [options]
   * @returns {Promise<Map<number, string>>}
   */
  async function loadGarmentOwnersByIds(conn, ids, statusById = null, options = {}) {
    const ownerById = new Map();
    const lockRows = Boolean(options?.forUpdate && conn?.dialect === 'postgres');
    const orderedIds = lockRows ? [...ids].sort((a, b) => a - b) : ids;
    const lockClause = lockRows ? ' ORDER BY id FOR UPDATE' : '';
    const chunkSize = 200;
    for (let i = 0; i < orderedIds.length; i += chunkSize) {
      const chunk = orderedIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await conn
        .prepare(
          `SELECT id, closet_owner, status FROM garments WHERE id IN (${placeholders})${lockClause}`
        )
        .all(...chunk);
      for (const row of rows) {
        const gid = Number(row.id);
        ownerById.set(gid, String(row.closet_owner || ''));
        if (statusById) statusById.set(gid, row.status);
      }
    }
    return ownerById;
  }

  /**
   * @param {number[]} ids
   * @param {Map<number, any>} statusById
   * @param {string} dateStr
   * @param {Set<number>} [allowedExistingIds]
   * @returns {{ ok: true, validIds: number[], skippedInactiveIds: number[] } | { ok: false, code: string, error: string, errorEn: string }}
   */
  function filterInactiveCalendarGarments(
    ids,
    statusById,
    dateStr,
    allowedExistingIds = new Set()
  ) {
    if (ids.length === 0 || dateStr < getEarliestLocalToday()) {
      return { ok: true, validIds: ids, skippedInactiveIds: [] };
    }
    const validIds = [];
    const skippedInactiveIds = [];
    for (const gid of ids) {
      if (allowedExistingIds.has(gid) || isActiveClosetGarment({ status: statusById.get(gid) })) {
        validIds.push(gid);
      } else {
        skippedInactiveIds.push(gid);
      }
    }
    if (skippedInactiveIds.length > 0 && validIds.length === 0) {
      return {
        ok: false,
        code: 'GARMENT_INACTIVE',
        error: GARMENT_INACTIVE_ERROR_KO,
        errorEn: GARMENT_INACTIVE_ERROR_EN,
      };
    }
    return { ok: true, validIds, skippedInactiveIds };
  }

  /**
   * @param {any} req
   * @param {Map<number, string>} ownerById
   * @param {string[]} allowedRealClosets
   * @param {number[]} candidateIds
   * @param {Set<number>} [preserveOutOfReachIds]
   * @returns {{ ok: true, validIds: number[] } | { ok: false, status: number, code: string | null, error: string }}
   */
  function validateAndFilterCalendarGarments(
    req,
    ownerById,
    allowedRealClosets,
    candidateIds,
    preserveOutOfReachIds = new Set()
  ) {
    const allowedSet = new Set(allowedRealClosets);
    let hasOwnWishlist = false;
    const validIds = [];
    for (const gid of candidateIds) {
      // Missing and inaccessible garment ids are dropped alike so the answer does not reveal whether an id exists.
      if (!ownerById.has(gid)) continue;
      const owner = ownerById.get(gid);
      if (allowedSet.has(owner)) {
        validIds.push(gid);
      } else if (preserveOutOfReachIds.has(gid) && owner && !isWishlistClosetKey(owner)) {
        // Keep existing garment references when the caller did not change item_ids after losing closet access.
        validIds.push(gid);
      } else if (isWishlistClosetKey(owner) && canWriteClosetOwner(req, owner)) {
        hasOwnWishlist = true;
      }
    }
    if (hasOwnWishlist) {
      return {
        ok: false,
        status: 400,
        code: 'WISHLIST',
        error: '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.',
      };
    }
    return { ok: true, validIds };
  }

  function listReadableOutfitClosets(req, authz) {
    const wishlistCloset = req.userClosetAuth?.wishlistCloset;
    return Array.from(
      new Set([
        ...authz.closets,
        ...(req.userClosetAuth?.realClosets || []),
        ...(wishlistCloset ? [wishlistCloset] : []),
      ])
    );
  }

  async function loadReadableOutfitIds(closets, rows, conn = db) {
    const outfitIds = dedupePositiveIntIds(
      rows.flatMap((row) => [
        row?.outfit_id,
        ...parseCountedWears(row?.counted_wears)
          .filter((entry) => entry.kind === 'o')
          .map((entry) => entry.id),
      ])
    );
    if (outfitIds.length === 0 || !Array.isArray(closets) || closets.length === 0) {
      return new Set();
    }
    const readable = new Set();
    const inSpec = buildClosetInClause(closets, 'closet_owner');
    const chunkSize = 200;
    for (let i = 0; i < outfitIds.length; i += chunkSize) {
      const chunk = outfitIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const found = await conn
        .prepare(`SELECT id FROM outfits WHERE id IN (${placeholders}) AND ${inSpec.clause}`)
        .all(...chunk, ...inSpec.params);
      for (const row of found) {
        readable.add(Number(row.id));
      }
    }
    return readable;
  }

  function sanitizeCountedWears(rawCountedWears, garmentMap, readableOutfitIds) {
    if (rawCountedWears === null || rawCountedWears === undefined) return rawCountedWears;
    const kept = parseCountedWears(rawCountedWears)
      .filter((entry) =>
        entry.kind === 'g' ? garmentMap.has(entry.id) : readableOutfitIds.has(entry.id)
      )
      .map((entry) =>
        entry.kind === 'g' ? { g: entry.id, d: entry.date } : { o: entry.id, d: entry.date }
      );
    return JSON.stringify(kept);
  }

  function formatCalendarLogRow(log, garmentMap, readableOutfitIds = new Set()) {
    const rawIds = dedupePositiveIntIds(safeParseJsonArray(log.item_ids, []));
    const visibleIds = rawIds.filter((id) => garmentMap.has(id));
    const hiddenItemCount = rawIds.length - visibleIds.length;
    const rawOutfitId = normalizeStoredOutfitId(log.outfit_id);
    const hideOutfit = rawOutfitId !== null && !readableOutfitIds.has(rawOutfitId);
    return {
      ...log,
      status: log.status || 'worn',
      ...(hideOutfit ? { outfit_id: null, hidden_outfit: true } : {}),
      item_ids: visibleIds,
      items: visibleIds.map((id) => garmentMap.get(id)).filter(Boolean),
      counted_wears: sanitizeCountedWears(log.counted_wears, garmentMap, readableOutfitIds),
      ...(hiddenItemCount > 0 ? { hidden_item_count: hiddenItemCount } : {}),
    };
  }

  const CALENDAR_DEFAULT_LIMIT = 120;
  const CALENDAR_RANGE_MAX_LIMIT = 500;
  const CALENDAR_RANGE_MAX_DAYS = 62;
  const CALENDAR_RANGE_PAIR_ERROR_KO = '조회 시작일과 종료일을 함께 입력해 주세요.';
  const CALENDAR_RANGE_PAIR_ERROR_EN = 'Please provide both start and end dates.';
  const CALENDAR_RANGE_ORDER_ERROR_KO = '시작일은 종료일보다 늦을 수 없어요.';
  const CALENDAR_RANGE_ORDER_ERROR_EN = 'The start date cannot be after the end date.';
  const CALENDAR_RANGE_SPAN_ERROR_KO = '한 번에 최대 62일까지 조회할 수 있어요.';
  const CALENDAR_RANGE_SPAN_ERROR_EN = 'You can load at most 62 days at a time.';

  function diffCalendarDaysInclusive(fromDate, toDate) {
    const [fy, fm, fd] = fromDate.split('-').map(Number);
    const [ty, tm, td] = toDate.split('-').map(Number);
    return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000) + 1;
  }

  // Calendar / OOTD Wear Logs + Future Outfit Reservations (Requirement 7.a)
  router.get('/calendar', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    const rawFrom = req.query.from;
    const rawTo = req.query.to;
    const hasFrom = rawFrom !== undefined;
    const hasTo = rawTo !== undefined;
    let isRangeQuery = false;
    let fromDate = '';
    let toDate = '';

    if (hasFrom || hasTo) {
      if (hasFrom !== hasTo) {
        return res.status(400).json({
          error: CALENDAR_RANGE_PAIR_ERROR_KO,
          errorEn: CALENDAR_RANGE_PAIR_ERROR_EN,
        });
      }
      if (typeof rawFrom !== 'string' || typeof rawTo !== 'string') {
        return res.status(400).json({
          error: INVALID_DATE_ERROR_KO,
          errorEn: INVALID_DATE_ERROR_EN,
        });
      }
      fromDate = rawFrom.trim();
      toDate = rawTo.trim();
      if (!isValidIsoCalendarDate(fromDate) || !isValidIsoCalendarDate(toDate)) {
        return res.status(400).json({
          error: INVALID_DATE_ERROR_KO,
          errorEn: INVALID_DATE_ERROR_EN,
        });
      }
      if (fromDate > toDate) {
        return res.status(400).json({
          error: CALENDAR_RANGE_ORDER_ERROR_KO,
          errorEn: CALENDAR_RANGE_ORDER_ERROR_EN,
        });
      }
      if (diffCalendarDaysInclusive(fromDate, toDate) > CALENDAR_RANGE_MAX_DAYS) {
        return res.status(400).json({
          error: CALENDAR_RANGE_SPAN_ERROR_KO,
          errorEn: CALENDAR_RANGE_SPAN_ERROR_EN,
        });
      }
      isRangeQuery = true;
    }

    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const limit = isRangeQuery ? CALENDAR_RANGE_MAX_LIMIT : CALENDAR_DEFAULT_LIMIT;
    const sql = isRangeQuery
      ? `SELECT * FROM wear_logs WHERE ${inSpec.clause} AND worn_date >= ? AND worn_date <= ? ORDER BY worn_date DESC, id DESC LIMIT ${CALENDAR_RANGE_MAX_LIMIT + 1}`
      : `SELECT * FROM wear_logs WHERE ${inSpec.clause} ORDER BY worn_date DESC, id DESC LIMIT ${CALENDAR_DEFAULT_LIMIT + 1}`;
    const params = isRangeQuery ? [...inSpec.params, fromDate, toDate] : inSpec.params;
    const rowsPlusOne = await db.prepare(sql).all(...params);
    const truncated = rowsPlusOne.length > limit;
    const rows = truncated ? rowsPlusOne.slice(0, limit) : rowsPlusOne;
    const oldestDate =
      rows.length > 0 ? String(rows[rows.length - 1].worn_date || '').slice(0, 10) || null : null;

    const totalRow = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM wear_logs WHERE ${inSpec.clause}`)
      .get(...inSpec.params);
    const totalCount = Number(totalRow?.cnt ?? 0);

    const garmentMap = await loadAuthorizedGarmentMap(req, authz);
    const readableOutfitClosets = listReadableOutfitClosets(req, authz);
    const readableOutfitIds = await loadReadableOutfitIds(readableOutfitClosets, rows);
    const logs = rows.map((log) => formatCalendarLogRow(log, garmentMap, readableOutfitIds));

    res.json({ logs, truncated, oldestDate, totalCount });
  });

  router.get('/calendar/ics', async (req, res) => {
    const requestedCloset = req.query.closet ?? req.query.owner;
    const authz = resolveAuthorizedClosets(req, requestedCloset, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(`SELECT * FROM wear_logs WHERE ${inSpec.clause} ORDER BY worn_date DESC LIMIT 90`)
      .all(...inSpec.params);

    const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//A inventory//OOTD Calendar//KO',
      'CALSCALE:GREGORIAN',
    ];
    for (const r of rows) {
      const dt = String(r.worn_date || '').replace(/-/g, '');
      if (!/^\d{8}$/.test(dt)) continue;
      const rawSummary =
        r.status === 'planned' ? `[예약 코디] ${r.note || 'OOTD'}` : `[OOTD] ${r.note || '착용 기록'}`;
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:ainventory-ootd-${Number(r.id)}@ainventory.app`);
      lines.push(`DTSTAMP:${dtStamp}`);
      lines.push(`DTSTART;VALUE=DATE:${dt}`);
      lines.push(`SUMMARY:${escapeIcsText(rawSummary)}`);
      if (r.weather_summary) {
        lines.push(`DESCRIPTION:${escapeIcsText(r.weather_summary)}`);
      }
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.send(lines.join('\r\n'));
  });

  async function checkCalendarClosetRead(req, closetKey) {
    const authz = resolveAuthorizedClosets(req, closetKey, { mode: 'read' });
    if (!authz.ok) {
      return { allowed: false, status: authz.status, body: { error: authz.error } };
    }
    try {
      await withClosetWrite(
        db,
        buildClosetWriteOptions(req, closetKey, 'viewer', { skipMembershipCheck: false }),
        () => true
      );
      return { allowed: true };
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return { allowed: false, status: 403, body: { error: err.message, code: err.code } };
      }
      throw err;
    }
  }

  async function checkCalendarCreateReplayAccess({ req, body }) {
    const storedCloset =
      typeof body?.log?.closet_owner === 'string' ? body.log.closet_owner.trim() : '';
    const logId = Number(body?.id);
    if (storedCloset) {
      const storedCheck = await checkCalendarClosetRead(req, storedCloset);
      if (!storedCheck.allowed) return storedCheck;
    }
    if (!Number.isSafeInteger(logId) || logId <= 0) {
      return {
        allowed: false,
        status: 403,
        body: { error: '다른 사용자의 일정 기록에는 접근할 수 없습니다.' },
      };
    }
    const row = await db.prepare('SELECT id, closet_owner FROM wear_logs WHERE id = ?').get(logId);
    if (!row) {
      return {
        allowed: false,
        status: 404,
        body: { error: '일정 기록을 찾을 수 없습니다.' },
      };
    }
    const logCloset = String(row.closet_owner || '');
    const liveCheck = await checkCalendarClosetRead(req, logCloset);
    if (!liveCheck.allowed) return liveCheck;

    const rawItems = Array.isArray(body?.log?.items) ? body.log.items : [];
    const garmentIds = dedupePositiveIntIds(rawItems.map((it) => it?.id));
    if (garmentIds.length > 0) {
      const ownerById = await loadGarmentOwnersByIds(db, garmentIds);
      if (garmentIds.some((gid) => !ownerById.has(gid))) {
        return {
          allowed: false,
          status: 404,
          body: { error: '아이템을 찾을 수 없습니다.' },
        };
      }
      const uniqueOwners = Array.from(new Set(ownerById.values()));
      for (const owner of uniqueOwners) {
        if (owner === logCloset || owner === storedCloset) continue;
        const gCheck = await checkCalendarClosetRead(req, owner);
        if (!gCheck.allowed) return gCheck;
      }
    }
    return { allowed: true };
  }

  /**
   * Verifies live editor-or-owner membership in sorted closet order inside `conn`
   * before garment rows are locked or wear stats are updated.
   * @param {any} conn
   * @param {any} req
   * @param {Array<{ item_ids?: any, outfit_id?: any, counted_wears?: any } | null | undefined>} logs
   * @returns {Promise<Set<string>>}
   */
  async function resolveWritableClosetsForStats(conn, req, logs) {
    const garmentIds = dedupePositiveIntIds(
      logs.flatMap((log) =>
        log
          ? [
              ...safeParseJsonArray(log.item_ids, []),
              ...parseCountedWears(log.counted_wears)
                .filter((c) => c.kind === 'g')
                .map((c) => c.id),
            ]
          : []
      )
    );
    const outfitIds = dedupePositiveIntIds(
      logs.flatMap((log) =>
        log
          ? [
              log.outfit_id ? Number(log.outfit_id) : 0,
              ...parseCountedWears(log.counted_wears)
                .filter((c) => c.kind === 'o')
                .map((c) => c.id),
            ]
          : []
      )
    );
    /** @type {Set<string>} */
    const candidateClosets = new Set();
    if (garmentIds.length > 0) {
      const ownerById = await loadGarmentOwnersByIds(conn, garmentIds);
      for (const owner of ownerById.values()) {
        if (owner && !isWishlistClosetKey(owner)) candidateClosets.add(owner);
      }
    }
    if (outfitIds.length > 0) {
      const chunkSize = 200;
      for (let i = 0; i < outfitIds.length; i += chunkSize) {
        const chunk = outfitIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = await conn
          .prepare(`SELECT closet_owner FROM outfits WHERE id IN (${placeholders})`)
          .all(...chunk);
        for (const row of rows) {
          const owner = String(row.closet_owner || '');
          if (owner && !isWishlistClosetKey(owner)) candidateClosets.add(owner);
        }
      }
    }
    /** @type {Set<string>} */
    const writableClosets = new Set();
    for (const closetKey of Array.from(candidateClosets).sort()) {
      try {
        await withClosetWrite(
          db,
          buildClosetWriteOptions(req, closetKey, 'editor', {
            tx: conn,
            skipMembershipCheck: false,
          }),
          () => true
        );
        writableClosets.add(closetKey);
      } catch (err) {
        if (!isClosetAccessRevokedError(err)) throw err;
      }
    }
    return writableClosets;
  }

  router.post(
    '/calendar',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    requirePermission('closet:read_own'),
    createIdempotencyMiddleware(db, 'POST /calendar', {
      checkReplayAccess: checkCalendarCreateReplayAccess,
    }),
    async (req, res) => {
    const {
      closet_owner = req.body?.owner || req.user.defaultCloset,
      worn_date,
      outfit_id = null,
      item_ids = [],
      weather_summary = '',
      temp_c = null,
      note = '',
      status,
      only_if_no_worn_log = false,
    } = req.body || {};
    const onlyIfNoWornLog = only_if_no_worn_log === true;

    const authz = resolveAuthorizedClosets(req, closet_owner, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    if (isWishlistClosetKey(authz.primaryCloset)) {
      return res.status(400).json({
        error: '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.',
        code: 'WISHLIST',
      });
    }
    const targetCloset = authz.primaryCloset;

    if (status !== undefined && status !== 'planned' && status !== 'worn') {
      return res.status(400).json({
        error: '올바른 상태 값을 입력해 주세요.',
        errorEn: 'Please enter a valid status (worn or planned).',
      });
    }

    const parsedOutfitId = parseOptionalPositiveIntId(outfit_id);
    if (!parsedOutfitId.ok) {
      return res.status(400).json({
        error: '올바른 코디 번호를 입력해 주세요.',
        errorEn: 'Please enter a valid outfit id.',
      });
    }

    const sentItemIds = dedupePositiveIntIds(
      Array.isArray(item_ids)
        ? item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
        : []
    );
    let validOutfitId = null;
    let validOutfitClosetOwner = null;
    let resolvedIds = [...sentItemIds];

    if (parsedOutfitId.id !== null) {
      const outfitRow = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(parsedOutfitId.id);
      if (!outfitRow) {
        return res.status(404).json({ error: '선택한 코디를 찾을 수 없습니다.' });
      }
      if (!canWriteClosetOwner(req, outfitRow.closet_owner)) {
        return res.status(403).json({ error: '다른 사용자의 코디는 연결할 수 없습니다.' });
      }
      validOutfitId = parsedOutfitId.id;
      validOutfitClosetOwner = String(outfitRow.closet_owner || '');
      if (resolvedIds.length === 0) {
        resolvedIds = safeParseJsonArray(outfitRow.item_ids, [])
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0);
      }
    }

    // Validate item_ids: refuse own wishlist (400 WISHLIST) garments; drop missing and foreign ids alike.
    resolvedIds = dedupePositiveIntIds(resolvedIds);
    const allowedRealClosets = Array.from(
      new Set([targetCloset, ...(req.userClosetAuth?.realClosets || [])])
    ).filter((c) => !isWishlistClosetKey(c));
    const statusById = new Map();
    if (resolvedIds.length > 0) {
      const ownerById = await loadGarmentOwnersByIds(db, resolvedIds, statusById);
      const garmentCheck = validateAndFilterCalendarGarments(
        req,
        ownerById,
        allowedRealClosets,
        resolvedIds
      );
      if (garmentCheck.ok === false) {
        return res.status(garmentCheck.status).json({
          error: garmentCheck.error,
          ...(garmentCheck.code ? { code: garmentCheck.code } : {}),
        });
      }
      resolvedIds = garmentCheck.validIds;
    }

    const cleanDate = resolveDefaultWornDate(worn_date);
    if (!isValidIsoCalendarDate(cleanDate)) {
      return res.status(400).json({
        error: INVALID_DATE_ERROR_KO,
        errorEn: INVALID_DATE_ERROR_EN,
      });
    }
    // 서버는 UTC 날짜를 써서, 한국 시간 새벽에는 오늘 기록이 '예정'으로 잘못 분류됐어요. 가장 빠른 시간대(UTC+14)의 오늘까지는 '입음'으로 봐요.
    const latestLocalToday = getLatestLocalToday();
    const resolvedStatus =
      status === 'planned' || status === 'worn'
        ? status
        : cleanDate > latestLocalToday
          ? 'planned'
          : 'worn';

    if (isFutureWornDisallowed(cleanDate, resolvedStatus, latestLocalToday)) {
      return res.status(400).json({
        error: FUTURE_WORN_ERROR_KO,
        errorEn: FUTURE_WORN_ERROR_EN,
      });
    }

    const inactiveCheck = filterInactiveCalendarGarments(resolvedIds, statusById, cleanDate);
    if (inactiveCheck.ok === false) {
      return res.status(400).json({
        code: inactiveCheck.code,
        error: inactiveCheck.error,
        errorEn: inactiveCheck.errorEn,
      });
    }
    resolvedIds = inactiveCheck.validIds;
    const skippedInactiveIds = inactiveCheck.skippedInactiveIds;

    const selectionCheck = evaluateCalendarEntrySelection({
      callerSentSelection: sentItemIds.length > 0 || parsedOutfitId.id !== null,
      hasRemainingSelection: resolvedIds.length > 0,
      nextStatus: resolvedStatus,
      checkEmptyWorn: true,
    });
    if (selectionCheck.ok === false) {
      return res.status(400).json({
        error: selectionCheck.error,
        errorEn: selectionCheck.errorEn,
      });
    }

    const closetsToLock = Array.from(
      new Set([targetCloset, validOutfitClosetOwner].filter(Boolean))
    ).sort();

    let txOutcome;
    try {
      txOutcome = await withClosetWrite(
        db,
        buildClosetWriteOptions(req, closetsToLock[0], 'editor'),
        async (txDb) => {
          const conn = txDb || db;
          if (closetsToLock[1]) {
            await withClosetWrite(
              db,
              buildClosetWriteOptions(req, closetsToLock[1], 'editor', { tx: conn }),
              () => {}
            );
          }
          if (conn?.dialect === 'postgres') {
            await conn
              .prepare('SELECT pg_advisory_xact_lock(hashtext(CAST(? AS TEXT)))')
              .get(`calendar_worn_once|${targetCloset}|${cleanDate}`);
          }
          // Re-read ownership and status under lock for every date so a concurrent delete, move, or donation cannot slip through.
          // Verify writable closets for wear stats before locking garment rows FOR UPDATE.
          let txResolvedIds = resolvedIds;
          let txSkippedInactiveIds = skippedInactiveIds;
          const writableClosets = await resolveWritableClosetsForStats(conn, req, [
            { item_ids: txResolvedIds, outfit_id: validOutfitId },
          ]);
          if (txResolvedIds.length > 0) {
            const txStatusById = new Map();
            const txOwnerById = await loadGarmentOwnersByIds(conn, txResolvedIds, txStatusById, {
              forUpdate: true,
            });
            const txGarmentCheck = validateAndFilterCalendarGarments(
              req,
              txOwnerById,
              allowedRealClosets,
              txResolvedIds
            );
            if (txGarmentCheck.ok === false) {
              return {
                validationError: {
                  status: txGarmentCheck.status,
                  code: txGarmentCheck.code,
                  error: txGarmentCheck.error,
                },
              };
            }
            txResolvedIds = txGarmentCheck.validIds;
            const txInactiveCheck = filterInactiveCalendarGarments(
              txResolvedIds,
              txStatusById,
              cleanDate
            );
            if (txInactiveCheck.ok === false) {
              return {
                validationError: {
                  status: 400,
                  code: txInactiveCheck.code,
                  error: txInactiveCheck.error,
                  errorEn: txInactiveCheck.errorEn,
                },
              };
            }
            txResolvedIds = txInactiveCheck.validIds;
            if (txInactiveCheck.skippedInactiveIds.length > 0) {
              txSkippedInactiveIds = dedupePositiveIntIds([
                ...txSkippedInactiveIds,
                ...txInactiveCheck.skippedInactiveIds,
              ]);
            }
            const txSelectionCheck = evaluateCalendarEntrySelection({
              callerSentSelection: sentItemIds.length > 0 || parsedOutfitId.id !== null,
              hasRemainingSelection: txResolvedIds.length > 0,
              nextStatus: resolvedStatus,
              checkEmptyWorn: true,
            });
            if (txSelectionCheck.ok === false) {
              return {
                validationError: {
                  status: 400,
                  error: txSelectionCheck.error,
                  errorEn: txSelectionCheck.errorEn,
                },
              };
            }
          }
          if (onlyIfNoWornLog && resolvedStatus === 'worn') {
            const existingRow = await conn
              .prepare(
                `SELECT * FROM wear_logs
                 WHERE closet_owner = ? AND worn_date = ? AND status = 'worn'
                 ORDER BY id DESC LIMIT 1`
              )
              .get(targetCloset, cleanDate);
            if (existingRow) {
              return { alreadyLogged: true, existingRow };
            }
          }

          const insert = await conn
            .prepare(`
              INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, weather_summary, temp_c, note, status)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `)
            .run(
              targetCloset,
              cleanDate,
              validOutfitId,
              JSON.stringify(txResolvedIds),
              String(weather_summary || '').slice(0, 120),
              normalizeOptionalTempC(temp_c),
              String(note || '').trim().slice(0, 500),
              resolvedStatus
            );

          const statsOutcome = await reconcileCalendarMutationStatsInTx(conn, {
            prevLog: null,
            nextLog: {
              closet_owner: targetCloset,
              worn_date: cleanDate,
              outfit_id: validOutfitId,
              item_ids: txResolvedIds,
              status: resolvedStatus,
            },
            allowedClosets: writableClosets,
            logId: insert.lastInsertRowid,
          });

          const insertedRow = onlyIfNoWornLog
            ? await conn.prepare('SELECT * FROM wear_logs WHERE id = ?').get(insert.lastInsertRowid)
            : null;

          return {
            alreadyLogged: false,
            insertedId: insert.lastInsertRowid,
            insertedRow,
            skippedInactiveIds: txSkippedInactiveIds,
            wearCountSkipped: Boolean(statsOutcome.wearCountSkipped),
          };
        }
      );
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    if (txOutcome.validationError) {
      /** @type {{ status: number, error: string, errorEn?: string, code?: string | null }} */
      const ve = txOutcome.validationError;
      return res.status(ve.status).json({
        error: ve.error,
        ...(ve.code ? { code: ve.code } : {}),
        ...(ve.errorEn ? { errorEn: ve.errorEn } : {}),
      });
    }
    if (txOutcome.alreadyLogged) {
      const garmentMap = await loadAuthorizedGarmentMap(req, authz);
      const readableOutfitClosets = listReadableOutfitClosets(req, authz);
      const readableOutfitIds = await loadReadableOutfitIds(readableOutfitClosets, [
        txOutcome.existingRow,
      ]);
      return res.status(409).json({
        ok: false,
        error: 'ALREADY_LOGGED',
        log: formatCalendarLogRow(txOutcome.existingRow, garmentMap, readableOutfitIds),
      });
    }
    const insertedId = txOutcome.insertedId;
    let createdLog = null;
    if (onlyIfNoWornLog && txOutcome.insertedRow) {
      const garmentMap = await loadAuthorizedGarmentMap(req, authz);
      const readableOutfitClosets = listReadableOutfitClosets(req, authz);
      const readableOutfitIds = await loadReadableOutfitIds(readableOutfitClosets, [
        txOutcome.insertedRow,
      ]);
      createdLog = formatCalendarLogRow(txOutcome.insertedRow, garmentMap, readableOutfitIds);
    }

    let xpAward = null;
    if (
      resolvedStatus === 'worn' &&
      Number(req.user?.id) > 0 &&
      req.user?.role !== SITE_DEMO_ROLE_CODE
    ) {
      try {
        xpAward = await awardProgressionXp(db, {
          userId: req.user.id,
          actionType: 'wear_log',
          eventKey: `wear_log:${req.user.id}:${cleanDate}:${insertedId}`,
          meta: { wearLogId: Number(insertedId), wornDate: cleanDate },
        });
      } catch {
        xpAward = null;
      }
    }

    res.status(201).json({
      ok: true,
      id: insertedId,
      status: resolvedStatus,
      ...(txOutcome.skippedInactiveIds.length > 0
        ? { skipped_inactive_ids: txOutcome.skippedInactiveIds }
        : {}),
      ...(txOutcome.wearCountSkipped ? { wearCountSkipped: true } : {}),
      ...(createdLog ? { log: createdLog } : {}),
      xpAward,
    });
  });

  router.patch(
    '/calendar/:id',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    requirePermission('closet:read_own'),
    async (req, res) => {
    const id = Number(req.params.id);
    const preCheck = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
    if (!preCheck) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, preCheck.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 수정할 수 없습니다.' });
    }

    const body = req.body || {};
    if (body.status !== undefined && body.status !== 'planned' && body.status !== 'worn') {
      return res.status(400).json({
        error: '올바른 상태 값을 입력해 주세요.',
        errorEn: 'Please enter a valid status (worn or planned).',
      });
    }
    if (body.item_ids !== undefined && !Array.isArray(body.item_ids)) {
      return res.status(400).json({
        error: '선택한 옷 목록은 배열이어야 합니다.',
        errorEn: 'item_ids must be an array.',
      });
    }
    let requestedDate = null;
    if (body.worn_date !== undefined) {
      const trimmedDate = String(body.worn_date ?? '').trim();
      if (!isValidIsoCalendarDate(trimmedDate)) {
        return res.status(400).json({
          error: INVALID_DATE_ERROR_KO,
          errorEn: INVALID_DATE_ERROR_EN,
        });
      }
      requestedDate = trimmedDate;
    }
    let validatedOutfitId = undefined;
    let validatedOutfitRow = null;
    const parsedOutfitId =
      body.outfit_id !== undefined ? parseOptionalPositiveIntId(body.outfit_id) : null;
    if (parsedOutfitId) {
      if (!parsedOutfitId.ok) {
        return res.status(400).json({
          error: '올바른 코디 번호를 입력해 주세요.',
          errorEn: 'Please enter a valid outfit id.',
        });
      }
      if (parsedOutfitId.id === null) {
        validatedOutfitId = null;
      } else if (parsedOutfitId.id === normalizeStoredOutfitId(preCheck.outfit_id)) {
        // Sending back the outfit id already stored in the entry stays unchanged even if unreadable now.
        validatedOutfitId = parsedOutfitId.id;
        const outfitRow = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(parsedOutfitId.id);
        if (outfitRow && canWriteClosetOwner(req, outfitRow.closet_owner)) {
          validatedOutfitRow = outfitRow;
        }
      } else {
        const outfitRow = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(parsedOutfitId.id);
        if (!outfitRow) return res.status(404).json({ error: '선택한 코디를 찾을 수 없습니다.' });
        if (!canWriteClosetOwner(req, outfitRow.closet_owner)) {
          return res.status(403).json({ error: '다른 사용자의 코디는 연결할 수 없습니다.' });
        }
        validatedOutfitId = parsedOutfitId.id;
        validatedOutfitRow = outfitRow;
      }
    }

    const touchedItems = Array.isArray(body.item_ids);
    const touchedOutfit = body.outfit_id !== undefined;
    const touchedStatus = body.status === 'planned' || body.status === 'worn';
    const requestedItemIds = touchedItems ? dedupePositiveIntIds(body.item_ids) : undefined;
    const sentNonEmptyItemIds = Boolean(requestedItemIds && requestedItemIds.length > 0);
    const sentNonEmptyOutfitId = Boolean(parsedOutfitId && parsedOutfitId.id !== null);

    const updateLockedLog = (seenDate) =>
      withClosetWrite(
        db,
        buildClosetWriteOptions(req, preCheck.closet_owner, 'editor'),
        async (txDb) => {
          const conn = txDb || db;
          if (conn.dialect === 'postgres') {
            // 저장(POST)과 같은 잠금을 같은 순서로 잡아, 한 날짜의 '입음' 전환이 서로 엇갈리지 않게 해요.
            for (const date of Array.from(new Set([seenDate, requestedDate || seenDate])).sort()) {
              await conn
                .prepare('SELECT pg_advisory_xact_lock(hashtext(CAST(? AS TEXT)))')
                .get(`calendar_worn_once|${preCheck.closet_owner}|${date}`);
            }
          }
          await conn.prepare('UPDATE wear_logs SET status = status WHERE id = ?').run(id);
          const existing = await conn.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
          if (!existing) return null;
          if (existing.closet_owner !== preCheck.closet_owner) {
            await withClosetWrite(
              db,
              buildClosetWriteOptions(req, existing.closet_owner, 'editor', { tx: conn }),
              () => {}
            );
          }
          // 잠그는 사이 다른 요청이 날짜를 옮겼으면, 옮겨 간 날짜로 다시 잠그고 시작해요.
          if (existing.worn_date !== seenDate) return { movedTo: existing.worn_date };

          const prevStatus = existing.status || 'worn';
          const prevDate = String(existing.worn_date || '').slice(0, 10);
          const nextStatus =
            body.status === 'planned' || body.status === 'worn' ? body.status : prevStatus;
          const nextDate = requestedDate !== null ? requestedDate : prevDate;
          const dateChanged = nextDate !== prevDate;
          const statusChanged = nextStatus !== prevStatus;
          const latestLocalToday = getLatestLocalToday();
          if (
            (dateChanged || statusChanged) &&
            isFutureWornDisallowed(nextDate, nextStatus, latestLocalToday)
          ) {
            return {
              validationError: {
                status: 400,
                error: FUTURE_WORN_ERROR_KO,
                errorEn: FUTURE_WORN_ERROR_EN,
              },
            };
          }
          const nextWeather =
            body.weather_summary !== undefined
              ? String(body.weather_summary || '').slice(0, 120)
              : existing.weather_summary || '';
          const nextTemp =
            body.temp_c !== undefined
              ? normalizeOptionalTempC(body.temp_c)
              : normalizeOptionalTempC(existing.temp_c);
          const nextNote =
            body.note !== undefined ? String(body.note || '').trim().slice(0, 500) : existing.note || '';
          let nextOutfitId =
            validatedOutfitId !== undefined
              ? validatedOutfitId
              : existing.outfit_id
                ? Number(existing.outfit_id)
                : null;
          const prevItemIds = dedupePositiveIntIds(safeParseJsonArray(existing.item_ids, []));
          const rawNextItemIds =
            requestedItemIds !== undefined ? requestedItemIds : prevItemIds;

          // 고른 옷이나 코디가 지워졌으면 남은 옷이 없는 것으로 봐요. 예정과 착용 모두 같은 검사를 해요.
          const earliestLocalToday = getEarliestLocalToday();
          const isNextTodayOrLater = nextDate >= earliestLocalToday;
          const becameWorn = prevStatus === 'planned' && nextStatus === 'worn';
          const movedToTodayOrLater = prevDate < earliestLocalToday && isNextTodayOrLater;
          const checkAllForInactive = isNextTodayOrLater && (becameWorn || movedToTodayOrLater);
          let nextItemIds = rawNextItemIds;
          let hasUsableItems = rawNextItemIds.length > 0 || Boolean(nextOutfitId);
          /** @type {number[]} */
          let skippedInactiveIds = [];
          /** @type {Set<string>} */
          let writableClosets;
          const prevOutfitId = normalizeStoredOutfitId(existing.outfit_id);
          let effectiveOutfitChanged = touchedOutfit && nextOutfitId !== prevOutfitId;
          if (effectiveOutfitChanged && nextOutfitId !== null && !validatedOutfitRow) {
            return {
              validationError: {
                status: 403,
                code: null,
                error: '다른 사용자의 코디는 연결할 수 없습니다.',
              },
            };
          }
          if (touchedItems || touchedOutfit || touchedStatus || checkAllForInactive) {
            const allowedOutfitClosets = new Set([
              existing.closet_owner,
              ...(req.userClosetAuth?.realClosets || []),
              ...(req.userClosetAuth?.wishlistCloset ? [req.userClosetAuth.wishlistCloset] : []),
            ]);
            let prevOutfitRow = null;
            let keptUnreadableOutfit = false;
            if (
              prevOutfitId !== null &&
              (validatedOutfitId === null || !touchedOutfit || validatedOutfitId === prevOutfitId)
            ) {
              prevOutfitRow = await conn
                .prepare('SELECT id, closet_owner, item_ids FROM outfits WHERE id = ?')
                .get(prevOutfitId);
              if (
                prevOutfitRow &&
                !allowedOutfitClosets.has(String(prevOutfitRow.closet_owner || ''))
              ) {
                nextOutfitId = prevOutfitId;
                keptUnreadableOutfit = true;
              }
            }
            effectiveOutfitChanged = touchedOutfit && nextOutfitId !== prevOutfitId;
            // The outfit's clothes are taken when another outfit is linked, or when the entry only
            // named an outfit so far. Clothes already stored in the entry stay as they are.
            const canUseOutfitItems =
              Boolean(nextOutfitId) &&
              !keptUnreadableOutfit &&
              !sentNonEmptyItemIds &&
              !(touchedItems && !touchedOutfit) &&
              (effectiveOutfitChanged || prevItemIds.length === 0);
            const outfitRow = !canUseOutfitItems
              ? null
              : validatedOutfitRow && Number(validatedOutfitRow.id) === Number(nextOutfitId)
                ? validatedOutfitRow
                : prevOutfitRow && Number(prevOutfitRow.id) === Number(nextOutfitId)
                  ? prevOutfitRow
                  : await conn
                      .prepare('SELECT id, closet_owner, item_ids FROM outfits WHERE id = ?')
                      .get(Number(nextOutfitId));
            const rawCandidateIds = dedupePositiveIntIds([
              ...rawNextItemIds,
              ...(outfitRow && canWriteClosetOwner(req, outfitRow.closet_owner)
                ? dedupePositiveIntIds(safeParseJsonArray(outfitRow.item_ids, []))
                : []),
            ]);
            // Lock closet memberships in sorted order before locking garment rows FOR UPDATE.
            writableClosets = await resolveWritableClosetsForStats(conn, req, [
              existing,
              { item_ids: rawCandidateIds, outfit_id: nextOutfitId },
            ]);
            const candidateIds = dedupePositiveIntIds([
              ...rawNextItemIds,
              ...(outfitRow && writableClosets.has(String(outfitRow.closet_owner || ''))
                ? dedupePositiveIntIds(safeParseJsonArray(outfitRow.item_ids, []))
                : []),
            ]);
            const allowedRealClosets = Array.from(
              new Set([existing.closet_owner, ...(req.userClosetAuth?.realClosets || [])])
            ).filter((c) => !isWishlistClosetKey(c));
            const prevItemIdSet = new Set(prevItemIds);
            const idsToLoad = touchedItems
              ? dedupePositiveIntIds([...candidateIds, ...prevItemIds])
              : candidateIds;
            const statusById = new Map();
            const ownerById = idsToLoad.length
              ? await loadGarmentOwnersByIds(conn, idsToLoad, statusById, {
                  forUpdate: true,
                })
              : new Map();
            // Keep stored out-of-reach ids even if a cached older client sends them back; new out-of-reach ids are dropped like missing ids.
            const preserveOutOfReachIds = prevItemIdSet;
            const garmentCheck = validateAndFilterCalendarGarments(
              req,
              ownerById,
              allowedRealClosets,
              candidateIds,
              preserveOutOfReachIds
            );
            if (garmentCheck.ok === false) {
              return {
                validationError: {
                  status: garmentCheck.status,
                  code: garmentCheck.code,
                  error: garmentCheck.error,
                },
              };
            }
            const allowedRealSet = new Set(allowedRealClosets);
            const keptUnreadablePrevIds = touchedItems
              ? prevItemIds.filter((gid) => {
                  const owner = ownerById.get(gid);
                  return Boolean(owner && !allowedRealSet.has(owner) && !isWishlistClosetKey(owner));
                })
              : [];
            const inactiveExemptIds = checkAllForInactive
              ? new Set(
                  (touchedItems ? keptUnreadablePrevIds : Array.from(preserveOutOfReachIds)).filter(
                    (gid) => {
                      const owner = ownerById.get(gid);
                      return Boolean(owner && !allowedRealSet.has(owner) && !isWishlistClosetKey(owner));
                    }
                  )
                )
              : prevItemIdSet;
            const inactiveCheck = filterInactiveCalendarGarments(
              garmentCheck.validIds,
              statusById,
              nextDate,
              inactiveExemptIds
            );
            if (inactiveCheck.ok === false && keptUnreadablePrevIds.length === 0) {
              return {
                validationError: {
                  status: 400,
                  code: inactiveCheck.code,
                  error: inactiveCheck.error,
                  errorEn: inactiveCheck.errorEn,
                },
              };
            }
            const activeValidIds = inactiveCheck.ok === false ? [] : inactiveCheck.validIds;
            nextItemIds = dedupePositiveIntIds([...activeValidIds, ...keptUnreadablePrevIds]);
            skippedInactiveIds = inactiveCheck.ok === false ? [] : inactiveCheck.skippedInactiveIds;
            const preservedOutOfReachOutfit =
              keptUnreadableOutfit ||
              (!touchedItems &&
                !touchedOutfit &&
                Boolean(outfitRow && !writableClosets.has(String(outfitRow.closet_owner || ''))));
            hasUsableItems = nextItemIds.length > 0 || preservedOutOfReachOutfit;
          } else {
            writableClosets = await resolveWritableClosetsForStats(conn, req, [
              existing,
              { item_ids: nextItemIds, outfit_id: nextOutfitId },
            ]);
          }

          const selectionCheck = evaluateCalendarEntrySelection({
            callerSentSelection: sentNonEmptyItemIds || sentNonEmptyOutfitId,
            hasRemainingSelection: hasUsableItems,
            nextStatus,
            checkEmptyWorn: touchedItems || touchedOutfit || touchedStatus,
          });
          if (selectionCheck.ok === false) {
            return {
              validationError: {
                status: 400,
                error: selectionCheck.error,
                errorEn: selectionCheck.errorEn,
              },
            };
          }

          await conn
            .prepare(`
              UPDATE wear_logs
              SET worn_date = ?,
                  outfit_id = ?,
                  item_ids = ?,
                  weather_summary = ?,
                  temp_c = ?,
                  note = ?,
                  status = ?,
                  change_mark = ?
              WHERE id = ?
            `)
            .run(
              nextDate,
              nextOutfitId,
              JSON.stringify(nextItemIds),
              nextWeather,
              Number.isFinite(nextTemp) ? nextTemp : null,
              nextNote,
              nextStatus,
              crypto.randomUUID(),
              id
            );

          const statFieldsChanged =
            touchedItems || touchedOutfit || dateChanged || statusChanged;
          const statsOutcome = statFieldsChanged
            ? await reconcileCalendarMutationStatsInTx(conn, {
                prevLog: existing,
                nextLog: {
                  closet_owner: existing.closet_owner,
                  worn_date: nextDate,
                  outfit_id: nextOutfitId,
                  item_ids: nextItemIds,
                  status: nextStatus,
                },
                allowedClosets: writableClosets,
                logId: id,
              })
            : { wearCountSkipped: false, movedWears: [] };
          await recordMovedWears(conn, statsOutcome.movedWears);

          const rawUpdated = await conn.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
          if (!rawUpdated) return null;
          return {
            status: nextStatus,
            log: rawUpdated,
            skippedInactiveIds,
            wearCountSkipped: Boolean(statsOutcome.wearCountSkipped),
          };
        }
      );

    let txResult;
    try {
      txResult = await updateLockedLog(preCheck.worn_date);
      for (let retry = 0; retry < 3 && txResult?.movedTo; retry += 1) {
        txResult = await updateLockedLog(txResult.movedTo);
      }
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }
    if (txResult?.movedTo) {
      return res.status(409).json({ ok: false, error: '다른 곳에서 같은 기록을 바꾸고 있어요. 다시 시도해 주세요.' });
    }
    if (txResult?.validationError) {
      /** @type {{ status: number, error: string, errorEn?: string, code?: string | null }} */
      const ve = txResult.validationError;
      return res.status(ve.status).json({
        error: ve.error,
        ...(ve.code ? { code: ve.code } : {}),
        ...(ve.errorEn ? { errorEn: ve.errorEn } : {}),
      });
    }

    if (!txResult) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    const readAuthz = resolveAuthorizedClosets(req, txResult.log.closet_owner, { mode: 'read' });
    const canReadCloset = Array.isArray(readAuthz.closets) && readAuthz.ok !== false;
    const responseGarmentMap = canReadCloset
      ? await loadAuthorizedGarmentMap(req, readAuthz)
      : new Map();
    const responseOutfitClosets = canReadCloset
      ? listReadableOutfitClosets(req, readAuthz)
      : [];
    const responseOutfitIds = await loadReadableOutfitIds(responseOutfitClosets, [txResult.log]);
    const formattedLog = formatCalendarLogRow(txResult.log, responseGarmentMap, responseOutfitIds);
    res.json({
      ok: true,
      id,
      status: txResult.status,
      log: formattedLog,
      ...(txResult.skippedInactiveIds.length > 0
        ? { skipped_inactive_ids: txResult.skippedInactiveIds }
        : {}),
      ...(txResult.wearCountSkipped ? { wearCountSkipped: true } : {}),
    });
  });

  router.delete(
    '/calendar/:id',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const hasExpectKey =
      req.body !== undefined &&
      req.body !== null &&
      typeof req.body === 'object' &&
      !Array.isArray(req.body) &&
      Object.prototype.hasOwnProperty.call(req.body, 'expect');
    if (
      hasExpectKey &&
      (req.body.expect === null ||
        req.body.expect === undefined ||
        typeof req.body.expect !== 'object' ||
        Array.isArray(req.body.expect))
    ) {
      return res.status(400).json({
        error: '올바른 비교 정보가 필요합니다.',
        errorEn: 'A valid expect object is required.',
      });
    }
    const hasExpect = hasExpectKey;
    const expectedLog = hasExpect ? req.body.expect : null;

    const preCheck = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
    if (!preCheck) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, preCheck.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 삭제할 수 없습니다.' });
    }

    let txOutcome;
    try {
      txOutcome = await withClosetWrite(
        db,
        buildClosetWriteOptions(req, preCheck.closet_owner, 'editor'),
        async (txDb) => {
          const conn = txDb || db;
          const selectSql =
            conn?.dialect === 'postgres'
              ? 'SELECT * FROM wear_logs WHERE id = ? FOR UPDATE'
              : 'SELECT * FROM wear_logs WHERE id = ?';
          const existing = await conn.prepare(selectSql).get(id);
          if (!existing) return { status: 'not_found' };
          if (existing.closet_owner !== preCheck.closet_owner) {
            await withClosetWrite(
              db,
              buildClosetWriteOptions(req, existing.closet_owner, 'editor', { tx: conn }),
              () => {}
            );
          }
          if (!canWriteClosetOwner(req, existing.closet_owner)) {
            return { status: 'forbidden' };
          }
          if (hasExpect) {
            const readAuthz = resolveAuthorizedClosets(req, existing.closet_owner, { mode: 'read' });
            const canReadCloset = Array.isArray(readAuthz.closets) && readAuthz.ok !== false;
            const expectGarmentMap = canReadCloset
              ? await loadAuthorizedGarmentMap(req, readAuthz, conn)
              : new Map();
            const expectOutfitClosets = canReadCloset
              ? listReadableOutfitClosets(req, readAuthz)
              : [];
            const expectOutfitIds = await loadReadableOutfitIds(
              expectOutfitClosets,
              [existing],
              conn
            );
            const shown = formatCalendarLogRow(existing, expectGarmentMap, expectOutfitIds);
            if (!matchesExpectedCalendarLog(shown, expectedLog)) {
              return { status: 'changed' };
            }
          }
          const writableClosets = await resolveWritableClosetsForStats(conn, req, [existing]);
          const del = await conn.prepare('DELETE FROM wear_logs WHERE id = ?').run(id);
          if (!Number(del?.changes)) return { status: 'not_found' };
          const statsOutcome = await reconcileCalendarMutationStatsInTx(conn, {
            prevLog: existing,
            nextLog: null,
            allowedClosets: writableClosets,
          });
          await recordMovedWears(conn, statsOutcome.movedWears);
          return {
            status: 'deleted',
            wearCountSkipped: Boolean(statsOutcome.wearCountSkipped),
          };
        }
      );
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    if (txOutcome.status === 'not_found') {
      return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    }
    if (txOutcome.status === 'forbidden') {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 삭제할 수 없습니다.' });
    }
    if (txOutcome.status === 'changed') {
      return res.status(409).json({ ok: false, error: 'LOG_CHANGED' });
    }
    res.json({
      ok: true,
      ...(txOutcome.wearCountSkipped ? { wearCountSkipped: true } : {}),
    });
  });
}
