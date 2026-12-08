/**
 * server/routes/packingListRoutes.js
 * ---------------------------------------------------------------------------
 * Trip packing list CRUD endpoints.
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: EDITABLE domain router (scripts/cbt-approved-dev-runner.mjs).
 */

import db from '../db.js';
import { buildTripPackingList } from '../engine.js';

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerPackingListRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    buildClosetInClause,
    safeParseJsonArray,
    parseGarmentRow,
    canWriteClosetOwner,
  } = deps;


  function normalizePackingItems(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList.map((it) => {
      if (!it || typeof it !== 'object') return it;
      const isPacked = Boolean(
        it.packed !== undefined ? it.packed : it.checked !== undefined ? it.checked : false
      );
      return { ...it, checked: isPacked, packed: isPacked };
    });
  }

  // Trip Packing Lists CRUD (Requirement 7.a)
  router.get('/packing-lists', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(`SELECT * FROM packing_lists WHERE ${inSpec.clause} ORDER BY id DESC LIMIT 30`)
      .all(...inSpec.params);

    const lists = rows.map((r) => ({
      ...r,
      items: normalizePackingItems(safeParseJsonArray(r.items_json, [])),
    }));
    res.json({ lists });
  });

  router.post(
    '/packing-lists',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    async (req, res) => {
    const {
      closet_owner = req.user.defaultCloset,
      title = '',
      destination = '도쿄',
      start_date = new Date().toISOString().slice(0, 10),
      end_date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
      climate = 'mild',
      items,
    } = req.body || {};

    const authz = resolveAuthorizedClosets(req, closet_owner, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const targetCloset = authz.primaryCloset;

    let finalItems = Array.isArray(items) ? normalizePackingItems(items) : null;
    if (!finalItems) {
      const garments = (
        await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(targetCloset)
      ).map(parseGarmentRow);
      finalItems = normalizePackingItems(
        buildTripPackingList({
          destination,
          startDate: start_date,
          endDate: end_date,
          climate,
          garments,
        }).items
      );
    }

    const cleanTitle = String(title || `${destination} 패킹 리스트`).trim().slice(0, 120);
    const r = await db
      .prepare(`
        INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        targetCloset,
        cleanTitle,
        String(destination).trim().slice(0, 80),
        String(start_date).slice(0, 10),
        String(end_date).slice(0, 10),
        String(climate || 'mild').slice(0, 24),
        JSON.stringify(finalItems)
      );

    const created = await db.prepare('SELECT * FROM packing_lists WHERE id = ?').get(r.lastInsertRowid);
    res.status(201).json({
      list: {
        ...created,
        items: finalItems,
      },
    });
  });

  router.patch(
    '/packing-lists/:id',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM packing_lists WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '패킹 리스트를 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 패킹 리스트는 수정할 수 없습니다.' });
    }

    let items = normalizePackingItems(safeParseJsonArray(existing.items_json, []));

    if (Array.isArray(req.body?.items)) {
      items = normalizePackingItems(req.body.items);
    } else if (req.body?.toggleKey) {
      items = items.map((it) => {
        if (it.key !== req.body.toggleKey) return it;
        const nextChecked = !Boolean(it.checked ?? it.packed);
        return { ...it, checked: nextChecked, packed: nextChecked };
      });
    }

    await db
      .prepare('UPDATE packing_lists SET items_json = ? WHERE id = ?')
      .run(JSON.stringify(items), id);
    res.json({ ok: true, items });
  });

  router.delete(
    '/packing-lists/:id',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM packing_lists WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '패킹 리스트를 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 패킹 리스트는 삭제할 수 없습니다.' });
    }
    await db.prepare('DELETE FROM packing_lists WHERE id = ?').run(id);
    res.json({ ok: true });
  });
}
