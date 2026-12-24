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
  getGarmentLifeSnapshot,
  getSeoulTodayIso,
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
    getTodayIso = getSeoulTodayIso,
  } = deps;

  router.get('/garments/:id/life', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const garmentId = parseGarmentId(req.params.id);
    if (!garmentId) {
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }

    const viewerUserId =
      req.user && !req.isSampleGuest && !req.isSampleDemo && Number(req.user.id) > 0
        ? Number(req.user.id)
        : null;
    const snapshot = await getGarmentLifeSnapshot(db, {
      garmentId,
      viewerUserId,
      checkAccess: (closetOwner) => resolveAuthorizedClosets(req, closetOwner, { mode: 'read' }),
      getWearSummary: getGarmentWearSummary,
      getLastWashedDate: getGarmentLastWashedDate,
    });
    if (snapshot.ok === false) {
      return res.status(snapshot.status).json({ error: snapshot.error });
    }

    return res.json({
      garmentId: snapshot.garmentId,
      events: snapshot.events,
      wear: snapshot.wear,
      lastWashedDate: snapshot.lastWashedDate,
    });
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

      const today = typeof getTodayIso === 'function' ? getTodayIso() : getSeoulTodayIso();
      const normalized = normalizeLifeEvent(req.body, { today });
      if (normalized.ok === false) {
        return res.status(normalized.status || 400).json({
          ok: false,
          ...(normalized.code ? { code: normalized.code } : {}),
          error: normalized.error,
        });
      }

      const created = await createGarmentLifeEvent(db, {
        garmentId,
        event: normalized.value,
        createdByUserId: req.user?.id ?? null,
        today,
        checkAccess: (closetOwner) => {
          if (!canWriteClosetOwner(req, closetOwner)) {
            return {
              ok: false,
              status: 403,
              error: '다른 사용자의 옷장 아이템은 기록할 수 없습니다.',
            };
          }
          if (isWishlistClosetKey(closetOwner)) {
            return {
              ok: false,
              status: 400,
              error: '사고 싶은 옷에는 세탁·수선 기록을 남길 수 없습니다.',
            };
          }
          return { ok: true };
        },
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

      const removed = await removeGarmentLifeEvent(db, garmentId, String(req.params.eventId || ''), {
        checkAccess: (closetOwner) =>
          canWriteClosetOwner(req, closetOwner)
            ? { ok: true }
            : {
                ok: false,
                status: 403,
                error: '다른 사용자의 옷장 아이템 기록은 삭제할 수 없습니다.',
              },
      });
      if (removed.ok === false) {
        return res.status(removed.status).json({ error: removed.error });
      }

      return res.json({ ok: true });
    }
  );
}
