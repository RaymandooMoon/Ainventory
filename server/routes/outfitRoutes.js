/**
 * server/routes/outfitRoutes.js
 * ---------------------------------------------------------------------------
 * Outfit list / create / delete endpoints.
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: EDITABLE domain router (scripts/cbt-approved-dev-runner.mjs).
 */

import {
  buildClosetWriteOptions,
  buildWishlistClosetKey,
  isClosetAccessRevokedError,
  isWishlistClosetKey,
  lockGarmentReferences,
  withClosetWrite,
} from '../closetService.js';
import db from '../db.js';
import { createIdempotencyMiddleware } from '../idempotencyStore.js';

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerOutfitRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    buildClosetInClause,
    parseGarmentRow,
    safeParseJsonArray,
    canWriteClosetOwner,
  } = deps;

  // Outfits
  router.get('/outfits', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const myWishlistKey = req.userClosetAuth?.wishlistCloset || null;
    const outfitClosets = [...authz.closets];
    if (
      myWishlistKey &&
      !authz.isWishlist &&
      authz.primaryCloset !== 'sample' &&
      !outfitClosets.includes(myWishlistKey)
    ) {
      outfitClosets.push(myWishlistKey);
    }

    const inSpec = buildClosetInClause(outfitClosets, 'closet_owner');
    const rows = await db
      .prepare(`SELECT * FROM outfits WHERE ${inSpec.clause} ORDER BY id DESC`)
      .all(...inSpec.params);

    const readableGarmentClosets = Array.from(
      new Set([...outfitClosets, ...(req.userClosetAuth?.realClosets || [])])
    );
    const garmentInSpec = buildClosetInClause(readableGarmentClosets, 'closet_owner');
    const garmentRows = await db
      .prepare(`SELECT * FROM garments WHERE ${garmentInSpec.clause}`)
      .all(...garmentInSpec.params);
    const garmentMap = new Map(garmentRows.map((g) => [Number(g.id), parseGarmentRow(g)]));

    const outfits = rows.map((o) => {
      const rawIds = safeParseJsonArray(o.item_ids, []).map(Number).filter(Boolean);
      const readableIds = rawIds.filter((id) => garmentMap.has(id));
      const items = readableIds.map((id) => garmentMap.get(id));
      return {
        ...o,
        includes_wishlist: Boolean(o.includes_wishlist || items.some((it) => it.is_wishlist)),
        item_ids: readableIds,
        items,
        missing_item_count: rawIds.length - readableIds.length,
      };
    });

    res.json({ outfits });
  });

  async function checkOutfitClosetRead(req, closetKey) {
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

  async function checkOutfitCreateReplayAccess({ req, body }) {
    const storedCloset =
      typeof body?.closet_owner === 'string' ? body.closet_owner.trim() : '';
    const outfitId = Number(body?.id);
    if (storedCloset) {
      const storedCheck = await checkOutfitClosetRead(req, storedCloset);
      if (!storedCheck.allowed) return storedCheck;
    }
    if (!Number.isSafeInteger(outfitId) || outfitId <= 0) {
      return {
        allowed: false,
        status: 403,
        body: { error: '다른 사용자의 코디에는 접근할 수 없습니다.' },
      };
    }
    const row = await db.prepare('SELECT id, closet_owner FROM outfits WHERE id = ?').get(outfitId);
    if (!row) {
      return {
        allowed: false,
        status: 404,
        body: { error: '코디를 찾을 수 없습니다.' },
      };
    }
    return checkOutfitClosetRead(req, String(row.closet_owner || ''));
  }

  router.post(
    '/outfits',
    requireStrictUserAuth,
    requirePermission('outfit:write'),
    createIdempotencyMiddleware(db, 'POST /outfits', {
      checkReplayAccess: checkOutfitCreateReplayAccess,
    }),
    async (req, res) => {
    const {
      closet_owner = req.user.defaultCloset,
      title,
      occasion = '데일리',
      season = '봄/가을',
      item_ids = [],
      memo = '',
    } = req.body || {};

    const authz = resolveAuthorizedClosets(req, closet_owner, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const targetCloset = authz.primaryCloset;

    if (!title || !Array.isArray(item_ids) || item_ids.length < 1) {
      return res.status(400).json({ error: '코디 이름을 입력하고 의류를 선택해 주세요.' });
    }

    const myWishlistKey = req.userClosetAuth?.wishlistCloset || buildWishlistClosetKey(req.user.id);
    const readAuthz = resolveAuthorizedClosets(req, targetCloset, { mode: 'read' });
    const candidateClosets = Array.from(
      new Set([
        ...readAuthz.closets,
        ...(myWishlistKey ? [myWishlistKey] : []),
      ])
    );
    const allowedInSpec = buildClosetInClause(candidateClosets, 'closet_owner');
    const allowedGarmentRows = await db
      .prepare(`SELECT id, closet_owner FROM garments WHERE ${allowedInSpec.clause}`)
      .all(...allowedInSpec.params);
    const allowedClosetById = new Map(
      allowedGarmentRows.map((r) => [Number(r.id), String(r.closet_owner || '')])
    );
    const cleanIds = item_ids
      .map(Number)
      .filter((id) => Number.isFinite(id) && allowedClosetById.has(id));
    if (cleanIds.length < 1) {
      return res.status(400).json({ error: '선택한 의류 권한을 확인할 수 없습니다.' });
    }

    const includesWishlist = cleanIds.some((id) => isWishlistClosetKey(allowedClosetById.get(id)));
    // Isolate any outfit containing wishlist pieces to the author's private wishlist closet
    // so shared-closet members never see another user's private wishlist items.
    const storageCloset =
      includesWishlist && myWishlistKey ? myWishlistKey : targetCloset;

    let result;
    try {
      result = await withClosetWrite(
        db,
        // Verify the source membership even when saving privately to the wishlist.
        buildClosetWriteOptions(req, targetCloset, 'editor'),
        async (conn) => {
          const locked = await lockGarmentReferences(conn, cleanIds, candidateClosets);
          if (cleanIds.some((id) => locked.get(id) !== allowedClosetById.get(id))) return null;
          return conn
            .prepare(`
              INSERT INTO outfits (closet_owner, title, occasion, season, item_ids, memo, includes_wishlist)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `)
            .run(
              storageCloset,
              String(title).trim().slice(0, 120),
              String(occasion || '데일리').trim().slice(0, 40),
              String(season || '봄/가을').trim().slice(0, 40),
              JSON.stringify(cleanIds),
              String(memo || '').trim().slice(0, 500),
              includesWishlist ? 1 : 0
            );
        }
      );
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    if (!result) {
      return res.status(409).json({ error: '선택한 옷이 변경됐어요. 다시 선택해 주세요.', code: 'GARMENT_CHANGED' });
    }
    res.status(201).json({
      id: result.lastInsertRowid,
      includes_wishlist: includesWishlist,
      closet_owner: storageCloset,
    });
  });

  router.delete(
    '/outfits/:id',
    requireStrictUserAuth,
    requirePermission('outfit:write'),
    async (req, res) => {
    const rawId = String(req.params.id ?? '');
    const id = /^\d+$/.test(rawId) ? Number(rawId) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ error: '올바른 코디 ID가 아니에요.' });
    }
    const existing = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '코디를 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 코디는 삭제할 수 없습니다.' });
    }
    let deleteOutcome;
    try {
      deleteOutcome = await withClosetWrite(
        db,
        buildClosetWriteOptions(req, existing.closet_owner, 'editor'),
        async (conn) => {
          const fresh = await conn.prepare('SELECT closet_owner FROM outfits WHERE id = ?').get(id);
          if (!fresh) return { notFound: true };
          if (fresh.closet_owner !== existing.closet_owner) {
            await withClosetWrite(
              db,
              buildClosetWriteOptions(req, fresh.closet_owner, 'editor', { tx: conn }),
              () => {}
            );
          }
          await conn.prepare('DELETE FROM outfits WHERE id = ?').run(id);
          return { notFound: false };
        }
      );
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }
    if (deleteOutcome.notFound) {
      return res.status(404).json({ error: '코디를 찾을 수 없습니다.' });
    }
    res.json({ ok: true });
  });
}
