/**
 * server/routes/garmentLifeRoutes.js
 * ---------------------------------------------------------------------------
 * Per-garment life history ("이 옷의 시작과 끝"): washes, repairs, distinct
 * worn days summary, and last washed date from the laundry basket.
 */

import { getGarmentWearSummary } from '../calendarStatsService.js';
import { isWishlistClosetKey } from '../closetService.js';
import db from '../db.js';
import {
  createGarmentLifeEvent,
  getGarmentLastWashedDate,
  listGarmentLifeEvents,
  normalizeLifeEvent,
  removeGarmentLifeEvent,
} from '../garmentLifeEventService.js';
import { createIdempotencyMiddleware } from '../idempotencyStore.js';

function parseGarmentId(rawId) {
  const id = Number(rawId);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerGarmentLifeRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    canWriteClosetOwner,
  } = deps;

  router.get('/garments/:id/life', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const garmentId = parseGarmentId(req.params.id);
    if (!garmentId) {
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }
    const existing = await db
      .prepare('SELECT id, closet_owner FROM garments WHERE id = ?')
      .get(garmentId);
    if (!existing) {
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }
    const authz = resolveAuthorizedClosets(req, existing.closet_owner, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    const [events, wear, lastWashedDate] = await Promise.all([
      listGarmentLifeEvents(db, garmentId),
      getGarmentWearSummary(db, garmentId),
      getGarmentLastWashedDate(db, existing.closet_owner, garmentId),
    ]);

    return res.json({ garmentId, events, wear, lastWashedDate });
  });

  router.post(
    '/garments/:id/life',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    createIdempotencyMiddleware(db, (req) => {
      const gid = parseGarmentId(req.params.id);
      return `POST /garments/${gid ?? String(req.params.id || '')}/life`;
    }),
    async (req, res) => {
      const garmentId = parseGarmentId(req.params.id);
      if (!garmentId) {
        return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
      }
      const existing = await db
        .prepare('SELECT id, closet_owner FROM garments WHERE id = ?')
        .get(garmentId);
      if (!existing) {
        return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
      }
      if (!canWriteClosetOwner(req, existing.closet_owner)) {
        return res.status(403).json({ error: '다른 사용자의 옷장 아이템은 기록할 수 없습니다.' });
      }
      if (isWishlistClosetKey(existing.closet_owner)) {
        return res.status(400).json({ error: '사고 싶은 옷에는 세탁·수선 기록을 남길 수 없습니다.' });
      }

      const normalized = normalizeLifeEvent(req.body);
      if (normalized.ok === false) {
        return res.status(400).json({ ok: false, error: normalized.error });
      }

      const created = await createGarmentLifeEvent(db, {
        garmentId,
        closetOwner: String(existing.closet_owner),
        event: normalized.value,
        createdByUserId: req.user?.id ?? null,
      });
      if (created.ok === false) {
        return res.status(created.status).json({
          ok: false,
          ...(created.code ? { code: created.code } : {}),
          error: created.error,
        });
      }

      return res.status(201).json({ ok: true, event: created.event });
    }
  );

  router.delete(
    '/garments/:id/life/:eventId',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const garmentId = parseGarmentId(req.params.id);
      if (!garmentId) {
        return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
      }
      const existing = await db
        .prepare('SELECT id, closet_owner FROM garments WHERE id = ?')
        .get(garmentId);
      if (!existing) {
        return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
      }
      if (!canWriteClosetOwner(req, existing.closet_owner)) {
        return res.status(403).json({ error: '다른 사용자의 옷장 아이템 기록은 삭제할 수 없습니다.' });
      }

      const deleted = await removeGarmentLifeEvent(db, garmentId, String(req.params.eventId || ''));
      if (!deleted) {
        return res.status(404).json({ error: '세탁·수선 기록을 찾을 수 없습니다.' });
      }

      return res.json({ ok: true });
    }
  );
}
