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

    const realGarmentClosets = Array.from(
      new Set([
        ...authz.closets.filter((c) => !isWishlistClosetKey(c)),
        ...(req.userClosetAuth?.realClosets || []),
      ])
    );
    const garmentInSpec = buildClosetInClause(realGarmentClosets, 'closet_owner');
    const garmentRows = await db
      .prepare(`SELECT * FROM garments WHERE ${garmentInSpec.clause}`)
      .all(...garmentInSpec.params);
    const garmentMap = new Map(garmentRows.map((g) => [g.id, parseGarmentRow(g)]));

    const logs = rows.map((log) => {
      const ids = safeParseJsonArray(log.item_ids, []).map(Number).filter(Boolean);
      return {
        ...log,
        status: log.status || 'worn',
        item_ids: ids,
        items: ids.map((id) => garmentMap.get(id)).filter(Boolean),
      };
    });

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
    } = req.body || {};

    const authz = resolveAuthorizedClosets(req, closet_owner, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    if (isWishlistClosetKey(authz.primaryCloset)) {
      return res.status(400).json({ error: '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.' });
    }
    const targetCloset = authz.primaryCloset;

    let validOutfitId = null;
    let resolvedIds = Array.isArray(item_ids)
      ? item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [];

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

    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(worn_date)) ? String(worn_date) : todayStr;
    const resolvedStatus =
      status === 'planned' || status === 'worn'
        ? status
        : cleanDate > todayStr
          ? 'planned'
          : 'worn';

    const insertedId = await db.transaction(async () => {
      const insert = await db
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

      if (resolvedStatus === 'worn') {
        if (resolvedIds.length > 0) {
          const updateGarment = db.prepare(`
            UPDATE garments
            SET wear_count = wear_count + 1,
                last_worn_date = CASE
                  WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
                  ELSE last_worn_date
                END
            WHERE id = ? AND closet_owner = ?
          `);
          for (const gid of resolvedIds) {
            await updateGarment.run(cleanDate, cleanDate, gid, targetCloset);
          }
        }

        if (validOutfitId) {
          await db
            .prepare(`
              UPDATE outfits
              SET wear_count = wear_count + 1,
                  last_worn_date = CASE
                    WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
                    ELSE last_worn_date
                  END
              WHERE id = ? AND closet_owner = ?
            `)
            .run(cleanDate, cleanDate, validOutfitId, targetCloset);
        }
      }

      return insert.lastInsertRowid;
    });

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

    res.status(201).json({ ok: true, id: insertedId, status: resolvedStatus, xpAward });
  });

  router.patch(
    '/calendar/:id',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 수정할 수 없습니다.' });
    }

    const body = req.body || {};
    const nextStatus =
      body.status === 'planned' || body.status === 'worn' ? body.status : existing.status || 'worn';
    const nextDate =
      body.worn_date !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(String(body.worn_date))
        ? String(body.worn_date)
        : existing.worn_date;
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

    let nextOutfitId = existing.outfit_id ? Number(existing.outfit_id) : null;
    if (body.outfit_id !== undefined) {
      if (body.outfit_id === null || body.outfit_id === '') {
        nextOutfitId = null;
      } else {
        const outfitRow = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(Number(body.outfit_id));
        if (!outfitRow) return res.status(404).json({ error: '선택한 코디를 찾을 수 없습니다.' });
        if (!canWriteClosetOwner(req, outfitRow.closet_owner)) {
          return res.status(403).json({ error: '다른 사용자의 코디는 연결할 수 없습니다.' });
        }
        nextOutfitId = Number(body.outfit_id);
      }
    }

    const prevItemIds = safeParseJsonArray(existing.item_ids, [])
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);
    let nextItemIds = prevItemIds;
    if (Array.isArray(body.item_ids)) {
      const candidateIds = body.item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0);
      if (candidateIds.length > 0) {
        const allowedRealClosets = Array.from(
          new Set([existing.closet_owner, ...(req.userClosetAuth?.realClosets || [])])
        ).filter((c) => !isWishlistClosetKey(c));
        const realInSpec = buildClosetInClause(allowedRealClosets, 'closet_owner');
        const ownedRows = await db
          .prepare(`SELECT id FROM garments WHERE ${realInSpec.clause}`)
          .all(...realInSpec.params);
        const ownedGarments = new Set(ownedRows.map((r) => Number(r.id)));
        nextItemIds = candidateIds.filter((gid) => ownedGarments.has(gid));
      } else {
        nextItemIds = [];
      }
    }

    const updatedLog = await db.transaction(async () => {
      const incGarment = db.prepare(`
        UPDATE garments
        SET wear_count = wear_count + 1,
            last_worn_date = CASE
              WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
              ELSE last_worn_date
            END
        WHERE id = ? AND closet_owner = ?
      `);
      const decGarment = db.prepare(`
        UPDATE garments
        SET wear_count = CASE WHEN wear_count > 0 THEN wear_count - 1 ELSE 0 END
        WHERE id = ? AND closet_owner = ?
      `);

      const wasWorn = existing.status === 'worn';
      const willBeWorn = nextStatus === 'worn';

      if (!wasWorn && willBeWorn) {
        for (const gid of nextItemIds) {
          await incGarment.run(nextDate, nextDate, gid, existing.closet_owner);
        }
        if (nextOutfitId) {
          await db
            .prepare(`
              UPDATE outfits
              SET wear_count = wear_count + 1,
                  last_worn_date = CASE
                    WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
                    ELSE last_worn_date
                  END
              WHERE id = ? AND closet_owner = ?
            `)
            .run(nextDate, nextDate, nextOutfitId, existing.closet_owner);
        }
      } else if (wasWorn && !willBeWorn) {
        for (const gid of prevItemIds) {
          await decGarment.run(gid, existing.closet_owner);
        }
        if (existing.outfit_id) {
          await db
            .prepare(`
              UPDATE outfits
              SET wear_count = CASE WHEN wear_count > 0 THEN wear_count - 1 ELSE 0 END
              WHERE id = ? AND closet_owner = ?
            `)
            .run(Number(existing.outfit_id), existing.closet_owner);
        }
      } else if (wasWorn && willBeWorn) {
        const prevSet = new Set(prevItemIds);
        const nextSet = new Set(nextItemIds);
        for (const gid of nextSet) {
          if (!prevSet.has(gid)) {
            await incGarment.run(nextDate, nextDate, gid, existing.closet_owner);
          }
        }
        for (const gid of prevSet) {
          if (!nextSet.has(gid)) {
            await decGarment.run(gid, existing.closet_owner);
          }
        }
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

      const rawUpdated = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
      if (!rawUpdated) return null;
      let parsedItemIds = [];
      try {
        const parsed = JSON.parse(rawUpdated.item_ids || '[]');
        if (Array.isArray(parsed)) parsedItemIds = parsed;
      } catch {
        parsedItemIds = [];
      }
      return { ...rawUpdated, item_ids: parsedItemIds };
    });

    res.json({ ok: true, id, status: nextStatus, log: updatedLog });
  });

  router.delete(
    '/calendar/:id',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 삭제할 수 없습니다.' });
    }
    await db.prepare('DELETE FROM wear_logs WHERE id = ?').run(id);
    res.json({ ok: true });
  });
}
