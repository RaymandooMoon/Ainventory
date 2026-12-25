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

import {
  FUTURE_WORN_ERROR_EN,
  FUTURE_WORN_ERROR_KO,
  INVALID_DATE_ERROR_EN,
  INVALID_DATE_ERROR_KO,
  evaluateCalendarEntrySelection,
  getLatestLocalToday,
  isFutureWornDisallowed,
  isValidIsoCalendarDate,
} from '../../src/shared/calendarDateRules.js';
import {
  dedupePositiveIntIds,
  reconcileCalendarMutationStatsInTx,
} from '../calendarStatsService.js';
import { isWishlistClosetKey } from '../closetService.js';
import db from '../db.js';
import { createIdempotencyMiddleware } from '../idempotencyStore.js';
import { awardProgressionXp } from '../progressionService.js';
import { SITE_DEMO_ROLE_CODE } from '../rbac.js';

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

  async function loadCalendarGarmentMap(closets) {
    const garmentInSpec = buildClosetInClause(closets, 'closet_owner');
    const garmentRows = await db
      .prepare(`SELECT * FROM garments WHERE ${garmentInSpec.clause}`)
      .all(...garmentInSpec.params);
    return new Map(garmentRows.map((g) => [g.id, parseGarmentRow(g)]));
  }

  async function loadAuthorizedGarmentMap(req, authz) {
    const realGarmentClosets = Array.from(
      new Set([
        ...authz.closets.filter((c) => !isWishlistClosetKey(c)),
        ...(req.userClosetAuth?.realClosets || []),
      ])
    );
    return loadCalendarGarmentMap(realGarmentClosets);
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

  function formatCalendarLogRow(log, garmentMap) {
    const ids = safeParseJsonArray(log.item_ids, []).map(Number).filter(Boolean);
    return {
      ...log,
      status: log.status || 'worn',
      item_ids: ids,
      items: ids.map((id) => garmentMap.get(id)).filter(Boolean),
    };
  }

  // Calendar / OOTD Wear Logs + Future Outfit Reservations (Requirement 7.a)
  router.get('/calendar', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(
        `SELECT * FROM wear_logs WHERE ${inSpec.clause} ORDER BY worn_date DESC, id DESC LIMIT 120`
      )
      .all(...inSpec.params);

    const garmentMap = await loadAuthorizedGarmentMap(req, authz);
    const logs = rows.map((log) => formatCalendarLogRow(log, garmentMap));

    res.json({ logs });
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

  router.post(
    '/calendar',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    createIdempotencyMiddleware(db, 'POST /calendar'),
    async (req, res) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const {
      closet_owner = req.body?.owner || req.user.defaultCloset,
      worn_date = todayStr,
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
      return res.status(400).json({ error: '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.' });
    }
    const targetCloset = authz.primaryCloset;

    const sentItemIds = dedupePositiveIntIds(
      Array.isArray(item_ids)
        ? item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
        : []
    );
    let validOutfitId = null;
    let resolvedIds = [...sentItemIds];

    if (outfit_id) {
      const outfitRow = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(Number(outfit_id));
      if (!outfitRow) {
        return res.status(404).json({ error: '선택한 코디를 찾을 수 없습니다.' });
      }
      if (!canWriteClosetOwner(req, outfitRow.closet_owner)) {
        return res.status(403).json({ error: '다른 사용자의 코디는 연결할 수 없습니다.' });
      }
      validOutfitId = Number(outfit_id);
      if (resolvedIds.length === 0) {
        resolvedIds = safeParseJsonArray(outfitRow.item_ids, [])
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0);
      }
    }

    // Filter item_ids to caller's authorized REAL garments (personal + shared, excluding wishlist)
    resolvedIds = dedupePositiveIntIds(resolvedIds);
    if (resolvedIds.length > 0) {
      const allowedRealClosets = Array.from(
        new Set([targetCloset, ...(req.userClosetAuth?.realClosets || [])])
      ).filter((c) => !isWishlistClosetKey(c));
      const realInSpec = buildClosetInClause(allowedRealClosets, 'closet_owner');
      const ownedRows = await db
        .prepare(`SELECT id FROM garments WHERE ${realInSpec.clause}`)
        .all(...realInSpec.params);
      const ownedGarments = new Set(ownedRows.map((r) => Number(r.id)));
      resolvedIds = resolvedIds.filter((gid) => ownedGarments.has(gid));
    }

    const hasExplicitWornDate =
      worn_date !== undefined && worn_date !== null && String(worn_date).trim() !== '';
    const cleanDate = hasExplicitWornDate ? String(worn_date).trim() : todayStr;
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

    const selectionCheck = evaluateCalendarEntrySelection({
      callerSentSelection: sentItemIds.length > 0 || Boolean(outfit_id),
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

    const txOutcome = await db.transaction(async (txDb) => {
      const conn = txDb || db;
      if (conn?.dialect === 'postgres') {
        await conn
          .prepare('SELECT pg_advisory_xact_lock(hashtext(CAST(? AS TEXT)))')
          .get(`calendar_worn_once|${targetCloset}|${cleanDate}`);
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
          JSON.stringify(resolvedIds),
          String(weather_summary || '').slice(0, 120),
          temp_c !== null && temp_c !== undefined && temp_c !== '' ? Number(temp_c) : null,
          String(note || '').trim().slice(0, 500),
          resolvedStatus
        );

      await reconcileCalendarMutationStatsInTx(conn, {
        prevLog: null,
        nextLog: {
          closet_owner: targetCloset,
          worn_date: cleanDate,
          outfit_id: validOutfitId,
          item_ids: resolvedIds,
          status: resolvedStatus,
        },
      });

      const insertedRow = onlyIfNoWornLog
        ? await conn.prepare('SELECT * FROM wear_logs WHERE id = ?').get(insert.lastInsertRowid)
        : null;

      return { alreadyLogged: false, insertedId: insert.lastInsertRowid, insertedRow };
    });

    if (txOutcome.alreadyLogged) {
      const garmentMap = await loadAuthorizedGarmentMap(req, authz);
      return res.status(409).json({
        ok: false,
        error: 'ALREADY_LOGGED',
        log: formatCalendarLogRow(txOutcome.existingRow, garmentMap),
      });
    }
    const insertedId = txOutcome.insertedId;
    const createdLog =
      onlyIfNoWornLog && txOutcome.insertedRow
        ? formatCalendarLogRow(txOutcome.insertedRow, await loadAuthorizedGarmentMap(req, authz))
        : null;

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
      ...(createdLog ? { log: createdLog } : {}),
      xpAward,
    });
  });

  router.patch(
    '/calendar/:id',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const preCheck = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
    if (!preCheck) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, preCheck.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 수정할 수 없습니다.' });
    }

    const body = req.body || {};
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
    if (body.outfit_id !== undefined) {
      if (body.outfit_id === null || body.outfit_id === '') {
        validatedOutfitId = null;
      } else {
        const outfitRow = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(Number(body.outfit_id));
        if (!outfitRow) return res.status(404).json({ error: '선택한 코디를 찾을 수 없습니다.' });
        if (!canWriteClosetOwner(req, outfitRow.closet_owner)) {
          return res.status(403).json({ error: '다른 사용자의 코디는 연결할 수 없습니다.' });
        }
        validatedOutfitId = Number(body.outfit_id);
        validatedOutfitRow = outfitRow;
      }
    }

    let validatedItemIds = undefined;
    if (Array.isArray(body.item_ids)) {
      const candidateIds = dedupePositiveIntIds(body.item_ids);
      if (candidateIds.length > 0) {
        const allowedRealClosets = Array.from(
          new Set([preCheck.closet_owner, ...(req.userClosetAuth?.realClosets || [])])
        ).filter((c) => !isWishlistClosetKey(c));
        const realInSpec = buildClosetInClause(allowedRealClosets, 'closet_owner');
        const ownedRows = await db
          .prepare(`SELECT id FROM garments WHERE ${realInSpec.clause}`)
          .all(...realInSpec.params);
        const ownedGarments = new Set(ownedRows.map((r) => Number(r.id)));
        validatedItemIds = candidateIds.filter((gid) => ownedGarments.has(gid));
      } else {
        validatedItemIds = [];
      }
    }

    const touchedItems = Array.isArray(body.item_ids);
    const touchedOutfit = body.outfit_id !== undefined;
    const touchedStatus = body.status === 'planned' || body.status === 'worn';
    const sentNonEmptyItemIds = touchedItems && dedupePositiveIntIds(body.item_ids).length > 0;
    const sentNonEmptyOutfitId =
      body.outfit_id !== undefined && body.outfit_id !== null && body.outfit_id !== '';

    const updateLockedLog = (seenDate) => db.transaction(async () => {
      if (db.dialect === 'postgres') {
        // 저장(POST)과 같은 잠금을 같은 순서로 잡아, 한 날짜의 '입음' 전환이 서로 엇갈리지 않게 해요.
        for (const date of Array.from(new Set([seenDate, requestedDate || seenDate])).sort()) {
          await db
            .prepare('SELECT pg_advisory_xact_lock(hashtext(CAST(? AS TEXT)))')
            .get(`calendar_worn_once|${preCheck.closet_owner}|${date}`);
        }
      }
      await db.prepare('UPDATE wear_logs SET status = status WHERE id = ?').run(id);
      const existing = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
      if (!existing) return null;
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
          ? body.temp_c !== null && body.temp_c !== ''
            ? Number(body.temp_c)
            : null
          : existing.temp_c;
      const nextNote =
        body.note !== undefined ? String(body.note || '').trim().slice(0, 500) : existing.note || '';
      const nextOutfitId =
        validatedOutfitId !== undefined
          ? validatedOutfitId
          : existing.outfit_id
            ? Number(existing.outfit_id)
            : null;
      const rawNextItemIds =
        validatedItemIds !== undefined
          ? validatedItemIds
          : dedupePositiveIntIds(safeParseJsonArray(existing.item_ids, []));

      // 고른 옷이나 코디가 지워졌으면 남은 옷이 없는 것으로 봐요.
      let nextItemIds = rawNextItemIds;
      let hasUsableItems = rawNextItemIds.length > 0 || Boolean(nextOutfitId);
      if (nextStatus === 'worn' && (touchedItems || touchedOutfit || touchedStatus)) {
        const canUseOutfitItems =
          Boolean(nextOutfitId) && !sentNonEmptyItemIds && !(touchedItems && !touchedOutfit);
        const outfitRow = !canUseOutfitItems
          ? null
          : validatedOutfitRow && Number(validatedOutfitRow.id) === Number(nextOutfitId)
            ? validatedOutfitRow
            : await db
                .prepare('SELECT id, closet_owner, item_ids FROM outfits WHERE id = ?')
                .get(Number(nextOutfitId));
        const candidateIds = dedupePositiveIntIds([
          ...rawNextItemIds,
          ...(outfitRow && canWriteClosetOwner(req, outfitRow.closet_owner)
            ? dedupePositiveIntIds(safeParseJsonArray(outfitRow.item_ids, []))
            : []),
        ]);
        const allowedRealClosets = Array.from(
          new Set([existing.closet_owner, ...(req.userClosetAuth?.realClosets || [])])
        ).filter((c) => !isWishlistClosetKey(c));
        const realInSpec = buildClosetInClause(allowedRealClosets, 'closet_owner');
        const ownedRows = candidateIds.length
          ? await db
              .prepare(`SELECT id FROM garments WHERE ${realInSpec.clause}`)
              .all(...realInSpec.params)
          : [];
        const ownedSet = new Set(ownedRows.map((r) => Number(r.id)));
        nextItemIds = candidateIds.filter((gid) => ownedSet.has(Number(gid)));
        hasUsableItems = nextItemIds.length > 0;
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

      await db
        .prepare(`
          UPDATE wear_logs
          SET worn_date = ?,
              outfit_id = ?,
              item_ids = ?,
              weather_summary = ?,
              temp_c = ?,
              note = ?,
              status = ?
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
          id
        );

      await reconcileCalendarMutationStatsInTx(db, {
        prevLog: existing,
        nextLog: {
          closet_owner: existing.closet_owner,
          worn_date: nextDate,
          outfit_id: nextOutfitId,
          item_ids: nextItemIds,
          status: nextStatus,
        },
      });

      const rawUpdated = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
      if (!rawUpdated) return null;
      const parsedItemIds = dedupePositiveIntIds(safeParseJsonArray(rawUpdated.item_ids, []));
      return { status: nextStatus, log: { ...rawUpdated, item_ids: parsedItemIds } };
    });

    let txResult = await updateLockedLog(preCheck.worn_date);
    for (let retry = 0; retry < 3 && txResult?.movedTo; retry += 1) {
      txResult = await updateLockedLog(txResult.movedTo);
    }
    if (txResult?.movedTo) {
      return res.status(409).json({ ok: false, error: '다른 곳에서 같은 기록을 바꾸고 있어요. 다시 시도해 주세요.' });
    }
    if (txResult?.validationError) {
      return res.status(txResult.validationError.status).json({
        error: txResult.validationError.error,
        errorEn: txResult.validationError.errorEn,
      });
    }

    if (!txResult) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    res.json({ ok: true, id, status: txResult.status, log: txResult.log });
  });

  router.delete(
    '/calendar/:id',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const hasExpect =
      req.body !== undefined &&
      req.body !== null &&
      typeof req.body === 'object' &&
      Object.prototype.hasOwnProperty.call(req.body, 'expect') &&
      req.body.expect !== undefined &&
      req.body.expect !== null;
    const expectedLog = hasExpect ? req.body.expect : null;

    const preCheck = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
    if (!preCheck) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, preCheck.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 삭제할 수 없습니다.' });
    }

    const txOutcome = await db.transaction(async (txDb) => {
      const conn = txDb || db;
      const selectSql =
        conn?.dialect === 'postgres'
          ? 'SELECT * FROM wear_logs WHERE id = ? FOR UPDATE'
          : 'SELECT * FROM wear_logs WHERE id = ?';
      const existing = await conn.prepare(selectSql).get(id);
      if (!existing) return { status: 'not_found' };
      if (!canWriteClosetOwner(req, existing.closet_owner)) {
        return { status: 'forbidden' };
      }
      if (hasExpect && !matchesExpectedCalendarLog(existing, expectedLog)) {
        return { status: 'changed' };
      }
      const del = await conn.prepare('DELETE FROM wear_logs WHERE id = ?').run(id);
      if (!Number(del?.changes)) return { status: 'not_found' };
      await reconcileCalendarMutationStatsInTx(conn, { prevLog: existing, nextLog: null });
      return { status: 'deleted' };
    });

    if (txOutcome.status === 'not_found') {
      return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    }
    if (txOutcome.status === 'forbidden') {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 삭제할 수 없습니다.' });
    }
    if (txOutcome.status === 'changed') {
      return res.status(409).json({ ok: false, error: 'LOG_CHANGED' });
    }
    res.json({ ok: true });
  });
}
