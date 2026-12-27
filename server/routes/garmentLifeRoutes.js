/**
 * server/routes/garmentLifeRoutes.js
 * ---------------------------------------------------------------------------
 * Per-garment life history ("이 옷의 시작과 끝"): washes, repairs, distinct
 * worn days summary, and last washed date from the laundry basket.
 */

import { getGarmentWearSummary } from '../calendarStatsService.js';
import {
  GARMENT_WRITE_CONFLICT_CODE,
  createGarmentMovedRetryError,
  isClosetAccessRevokedError,
  isGarmentWriteConflictError,
  isWishlistClosetKey,
  withGarmentWrite,
} from '../closetService.js';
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
    canReadClosetOwner,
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
      checkAccess: (closetOwner) =>
        resolveAuthorizedClosets(req, closetOwner, { mode: 'read' }).ok
          ? true
          : { ok: false, status: 404, error: '아이템을 찾을 수 없습니다.' },
      getWearSummary: getGarmentWearSummary,
      getLastWashedDate: getGarmentLastWashedDate,
    });
    if (snapshot.ok === false) {
      // A member whose right to read was taken away gets that answer for every number, also a missing one.
      resolveAuthorizedClosets(req, '', { mode: 'read' });
      return res.status(snapshot.status).json({ error: snapshot.error });
    }

    return res.json({
      garmentId: snapshot.garmentId,
      closet_owner: snapshot.closetOwner,
      events: snapshot.events,
      wear: snapshot.wear,
      lastWashedDate: snapshot.lastWashedDate,
    });
  });

  async function checkGarmentLifeReplayAccess({ req, body }) {
    const garmentId = parseGarmentId(req.params.id);
    if (!garmentId) {
      return { allowed: false, status: 404, body: { ok: false, error: '아이템을 찾을 수 없습니다.' } };
    }
    if (body?.event?.garmentId !== undefined && Number(body.event.garmentId) !== garmentId) {
      return {
        allowed: false,
        status: 403,
        body: { ok: false, error: '다른 사용자의 옷장 아이템은 기록할 수 없습니다.' },
      };
    }
    try {
      const outcome = await withGarmentWrite(db, req, garmentId, async () => true, { need: 'viewer' });
      if (outcome.notFound) {
        return { allowed: false, status: 404, body: { ok: false, error: '아이템을 찾을 수 없습니다.' } };
      }
      return { allowed: true };
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return { allowed: false, status: 403, body: { ok: false, code: err.code, error: err.message } };
      }
      if (isGarmentWriteConflictError(err)) {
        return { allowed: false, status: 409, body: { ok: false, code: err.code, error: err.message } };
      }
      throw err;
    }
  }

  router.post(
    '/garments/:id/life',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    createIdempotencyMiddleware(
      db,
      (req) => {
        const gid = parseGarmentId(req.params.id);
        return `POST /garments/${gid ?? String(req.params.id || '')}/life`;
      },
      { checkReplayAccess: checkGarmentLifeReplayAccess }
    ),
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

      const preCheck = await db
        .prepare('SELECT id, closet_owner FROM garments WHERE id = ?')
        .get(garmentId);
      if (!preCheck || !canReadClosetOwner(req, preCheck.closet_owner)) {
        return res.status(404).json({ ok: false, error: '아이템을 찾을 수 없습니다.' });
      }
      if (!canWriteClosetOwner(req, preCheck.closet_owner)) {
        return res.status(403).json({
          ok: false,
          error: '다른 사용자의 옷장 아이템은 기록할 수 없습니다.',
        });
      }
      if (isWishlistClosetKey(preCheck.closet_owner)) {
        return res.status(400).json({
          ok: false,
          error: '사고 싶은 옷에는 세탁·수선 기록을 남길 수 없습니다.',
        });
      }

      let created;
      try {
        created = await withGarmentWrite(
          db,
          req,
          garmentId,
          async (conn, _fresh, freshCloset) => {
            if (isWishlistClosetKey(freshCloset)) {
              return {
                ok: false,
                status: 400,
                error: '사고 싶은 옷에는 세탁·수선 기록을 남길 수 없습니다.',
              };
            }
            const res = await createGarmentLifeEvent(conn, {
              garmentId,
              event: normalized.value,
              createdByUserId: req.user?.id ?? null,
              today,
              tx: conn,
              expectedClosetOwner: freshCloset,
            });
            if (res.ok === false && res.code === GARMENT_WRITE_CONFLICT_CODE) {
              throw createGarmentMovedRetryError();
            }
            return res;
          },
          { need: 'editor' }
        );
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          return res.status(403).json({ ok: false, code: err.code, error: err.message });
        }
        if (isGarmentWriteConflictError(err)) {
          return res.status(409).json({ ok: false, code: err.code, error: err.message });
        }
        throw err;
      }
      if (created.notFound) {
        return res.status(404).json({ ok: false, error: '아이템을 찾을 수 없습니다.' });
      }
      if (created.value.ok === false) {
        return res.status(created.value.status).json({
          ok: false,
          ...(created.value.code ? { code: created.value.code } : {}),
          error: created.value.error,
        });
      }

      return res.status(201).json({ ok: true, event: created.value.event });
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

      const preCheck = await db
        .prepare('SELECT id, closet_owner FROM garments WHERE id = ?')
        .get(garmentId);
      if (!preCheck || !canReadClosetOwner(req, preCheck.closet_owner)) {
        return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
      }
      if (!canWriteClosetOwner(req, preCheck.closet_owner)) {
        return res.status(403).json({
          error: '다른 사용자의 옷장 아이템 기록은 삭제할 수 없습니다.',
        });
      }

      let removed;
      try {
        removed = await withGarmentWrite(
          db,
          req,
          garmentId,
          async (conn, _fresh, freshCloset) => {
            const res = await removeGarmentLifeEvent(
              conn,
              garmentId,
              String(req.params.eventId || ''),
              {
                actorUserId: req.user?.id ?? null,
                tx: conn,
                expectedClosetOwner: freshCloset,
              }
            );
            if (res.ok === false && res.code === GARMENT_WRITE_CONFLICT_CODE) {
              throw createGarmentMovedRetryError();
            }
            return res;
          },
          { need: 'editor' }
        );
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          return res.status(403).json({ error: err.message, code: err.code });
        }
        if (isGarmentWriteConflictError(err)) {
          return res.status(409).json({ error: err.message, code: err.code });
        }
        throw err;
      }
      if (removed.notFound) {
        return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
      }
      if (removed.value.ok === false) {
        return res.status(removed.value.status).json({
          error: removed.value.error,
          ...(removed.value.code ? { code: removed.value.code } : {}),
        });
      }

      return res.json({ ok: true });
    }
  );
}
