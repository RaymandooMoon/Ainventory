/**
 * server/routes/garmentItemRoutes.js
 * ---------------------------------------------------------------------------
 * Single-garment patch / wear log / delete endpoints.
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: EDITABLE domain router (scripts/cbt-approved-dev-runner.mjs).
 */

import { detectOfficialLockedPatchViolations } from '../../src/shared/garmentAcquisition.js';
import { normalizeGarmentStatus } from '../../src/shared/garmentStatus.js';
import { inferBagCarrySpec, resolveManifestSlotAndGlb } from '../../src/shared/garmentTaxonomy.js';
import {
  createClosetAccessRevokedError,
  createGarmentMovedRetryError,
  isClosetAccessRevokedError,
  isGarmentWriteConflictError,
  isWishlistClosetKey,
  normalizeOwnershipScope,
  normalizeWishlistPriority,
  withGarmentWrite,
} from '../closetService.js';
import { enqueuePendingUploadUrls } from '../pendingStorageDeletionService.js';
import db from '../db.js';
import { deleteGarmentLifeEventsForGarment } from '../garmentLifeEventService.js';
import { createIdempotencyMiddleware } from '../idempotencyStore.js';
import { areUploadsUsableInCloset } from '../uploadAccess.js';

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerGarmentItemRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    canWriteClosetOwner,
    sanitizeGarmentDetailsInput,
    sanitizeSafeHttpsUrl,
    parseGarmentRow,
    saveDataUrlImage,
    unlinkUploadIfUnreferenced,
  } = deps;


  router.patch(
    '/garments/:id',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM garments WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 옷장 아이템은 수정할 수 없습니다.' });
    }

    const body = req.body || {};
    const isOfficialLocked = Number(existing.official_locked || 0) === 1;
    if (isOfficialLocked) {
      const violations = detectOfficialLockedPatchViolations(existing, body);
      if (violations.length > 0) {
        return res.status(403).json({
          error: '공식 정보로 등록된 항목은 수정할 수 없어요. 개인 메모와 구매 정보만 바꿀 수 있어요.',
          code: 'OFFICIAL_LOCKED_FIELD',
          lockedFields: violations,
        });
      }
      if (typeof body.image_data === 'string' && body.image_data.trim()) {
        return res.status(403).json({
          error: '공식 정보로 등록된 항목의 이미지는 변경할 수 없어요.',
          code: 'OFFICIAL_LOCKED_FIELD',
          lockedFields: ['image_url'],
        });
      }
    }
    const defaultSubMap = {
      top: 'knit',
      bottom: 'slacks',
      outer: 'coat',
      shoes: 'sneakers',
      accessory: 'bag',
      jewelry: 'necklace',
    };
    const nextCategory =
      body.category !== undefined ? String(body.category).trim() : existing.category;
    const nextSubcategory =
      body.subcategory !== undefined
        ? String(body.subcategory).trim()
        : nextCategory !== existing.category
          ? defaultSubMap[nextCategory] || existing.subcategory
          : existing.subcategory;
    const nextSpec = resolveManifestSlotAndGlb(nextCategory, nextSubcategory);
    const nextSlotKey =
      nextCategory !== existing.category || body.subcategory !== undefined
        ? nextSpec.slotKey
        : existing.slot_key;
    let nextStatus = normalizeGarmentStatus(existing.status) || existing.status || 'active';
    if (body.status !== undefined) {
      const normalizedStatus = normalizeGarmentStatus(body.status);
      if (!normalizedStatus) {
        return res.status(400).json({
          error: '유효하지 않은 의류 상태입니다.',
          code: 'INVALID_GARMENT_STATUS',
        });
      }
      nextStatus = normalizedStatus;
    }
    const nextFav =
      body.is_favorite !== undefined ? (body.is_favorite ? 1 : 0) : existing.is_favorite;
    const nextName =
      body.name !== undefined && String(body.name).trim()
        ? String(body.name).trim().slice(0, 120)
        : existing.name;
    const nextPrice =
      body.price !== undefined ? Math.max(0, Number(body.price) || 0) : existing.price;
    const nextBrand =
      body.brand !== undefined ? String(body.brand).trim().slice(0, 80) : existing.brand;
    const nextSize =
      body.size !== undefined ? String(body.size).trim().slice(0, 32) : existing.size || '';
    const rawNotes = body.memo !== undefined ? body.memo : body.notes;
    const nextNotes =
      rawNotes !== undefined ? String(rawNotes).trim().slice(0, 500) : existing.notes;
    const nextWearCount =
      body.wear_count !== undefined
        ? Math.max(0, Number(body.wear_count) || 0)
        : existing.wear_count;
    const nextColorName =
      body.color_name !== undefined ? String(body.color_name).trim().slice(0, 32) : existing.color_name;
    const nextColorHex =
      body.color_hex !== undefined ? String(body.color_hex).trim().slice(0, 16) : existing.color_hex;
    const nextFabric =
      body.fabric !== undefined ? String(body.fabric).trim().slice(0, 48) : existing.fabric;
    const nextSeasons =
      Array.isArray(body.seasons) && body.seasons.length > 0
        ? JSON.stringify(body.seasons)
        : existing.seasons;
    const resolvePatchedTemp = (raw, fallback) => {
      // Empty is not 0 degrees: keep the saved value.
      if (raw === undefined || raw === null || typeof raw === 'boolean' || Array.isArray(raw)) return fallback;
      if (typeof raw === 'string' && !raw.trim()) return fallback;
      const n = Number(raw);
      return Number.isFinite(n) ? n : fallback;
    };
    const nextMinTemp = resolvePatchedTemp(body.min_temp, existing.min_temp);
    const nextMaxTemp = resolvePatchedTemp(body.max_temp, existing.max_temp);
    const nextFormality =
      body.formality !== undefined ? String(body.formality).trim().slice(0, 24) : existing.formality;
    const nextFit =
      body.fit !== undefined ? String(body.fit).trim().slice(0, 32) : existing.fit || '';
    const nextTextureFeel =
      body.texture_feel !== undefined
        ? String(body.texture_feel).trim().slice(0, 32)
        : existing.texture_feel || '';
    const nextComposition =
      body.material_composition !== undefined
        ? String(body.material_composition).trim().slice(0, 140)
        : existing.material_composition || '';
    const nextThickness =
      body.thickness !== undefined
        ? String(body.thickness).trim().slice(0, 24)
        : existing.thickness || 'medium';
    const nextStyleMood =
      body.style_mood !== undefined
        ? String(body.style_mood).trim().slice(0, 32)
        : existing.style_mood || 'minimal';
    const nextPurchaseDate =
      body.purchase_date !== undefined
        ? String(body.purchase_date).trim().slice(0, 20)
        : existing.purchase_date || '';
    const nextPurchaseStore =
      body.purchase_store !== undefined
        ? String(body.purchase_store).trim().slice(0, 80)
        : existing.purchase_store || '';
    const nextProductCode =
      body.product_code !== undefined
        ? String(body.product_code).trim().slice(0, 64)
        : existing.product_code || '';
    const nextCareTip =
      body.care_tip !== undefined
        ? String(body.care_tip).trim().slice(0, 240)
        : existing.care_tip || '';
    const nextFitNote =
      body.fit_note !== undefined
        ? String(body.fit_note).trim().slice(0, 300)
        : existing.fit_note || '';
    const nextDetailsJson =
      body.garment_details !== undefined
        ? JSON.stringify(sanitizeGarmentDetailsInput(body.garment_details))
        : existing.garment_details_json || '{}';
    const nextOfficialUrl =
      body.official_source_url !== undefined
        ? sanitizeSafeHttpsUrl(body.official_source_url)
        : existing.official_source_url || '';
    const nextOwnershipScope =
      body.ownership_scope !== undefined
        ? normalizeOwnershipScope(body.ownership_scope, existing.ownership_scope || 'personal')
        : existing.ownership_scope || 'personal';
    const nextWishlistUrl =
      body.wishlist_url !== undefined
        ? sanitizeSafeHttpsUrl(body.wishlist_url)
        : existing.wishlist_url || '';
    const nextWishlistPriority =
      body.wishlist_priority !== undefined
        ? normalizeWishlistPriority(body.wishlist_priority, existing.wishlist_priority || 'medium')
        : existing.wishlist_priority || 'medium';
    // Preserve server-gated heirloom inscription (writable only via PATCH /api/authenticity/garments/:garmentId/inscription)
    const nextCustomRuneNote = existing.custom_rune_note || '';

    let nextImageUrl = existing.image_url;
    let nextOriginalFrontUrl = existing.original_front_url || null;
    let nextCutoutSource = existing.cutout_source || 'local';
    let nextCustomTexture = existing.custom_texture;
    let replacedOldImageUrl = null;
    let newlyUploadedUrl = null;

    if (typeof body.image_data === 'string' && body.image_data.trim()) {
      if (typeof saveDataUrlImage !== 'function') {
        return res.status(500).json({ error: '이미지 저장 모듈을 사용할 수 없습니다.' });
      }
      const uploadRes = await saveDataUrlImage(body.image_data, existing.closet_owner, '');
      if (!uploadRes.ok || !uploadRes.url) {
        return res.status(uploadRes.status || 400).json({
          error: uploadRes.error || '보정된 이미지를 저장하지 못했습니다.',
        });
      }
      if (body.image_data.trim().startsWith('data:') && uploadRes.url.startsWith('/uploads/')) {
        newlyUploadedUrl = uploadRes.url;
      }
      if (!nextOriginalFrontUrl && existing.image_url && String(existing.image_url).startsWith('/uploads/')) {
        nextOriginalFrontUrl = existing.image_url;
      } else if (existing.image_url && existing.image_url !== uploadRes.url && existing.image_url !== nextOriginalFrontUrl) {
        replacedOldImageUrl = existing.image_url;
      }
      nextImageUrl = uploadRes.url;
      nextCustomTexture = nextImageUrl.startsWith('/uploads/') ? 1 : nextCustomTexture;
      if (typeof body.cutout_source === 'string' && body.cutout_source.trim()) {
        nextCutoutSource = String(body.cutout_source).trim().slice(0, 32);
      }
    } else if (typeof body.cutout_source === 'string' && body.cutout_source.trim()) {
      nextCutoutSource = String(body.cutout_source).trim().slice(0, 32);
    }

    let patchOutcome;
    try {
      const nextBagSpec = isOfficialLocked
        ? {
            isBag: existing.has_strap !== null || existing.bag_carry_style !== null,
            has_strap: Boolean(existing.has_strap),
            bag_carry_style: existing.bag_carry_style || null,
          }
        : inferBagCarrySpec({
            name: nextName,
            category: nextCategory,
            subcategory: nextSubcategory,
            notes: nextNotes,
            has_strap: body.has_strap !== undefined ? body.has_strap : existing.has_strap,
            bag_carry_style:
              body.bag_carry_style !== undefined ? body.bag_carry_style : existing.bag_carry_style,
          });

      patchOutcome = await withGarmentWrite(
        db,
        req,
        id,
        async (conn, _fresh, closetOwner) => {
          if (
            !newlyUploadedUrl &&
            nextImageUrl !== existing.image_url &&
            !(await areUploadsUsableInCloset(conn, closetOwner, [nextImageUrl]))
          ) {
            throw createClosetAccessRevokedError('다른 사용자의 업로드 이미지를 참조할 수 없습니다.');
          }
          const updateRes = await conn
            .prepare(`
              UPDATE garments
              SET name = ?, category = ?, subcategory = ?, slot_key = ?, status = ?, is_favorite = ?,
                  price = ?, brand = ?, size = ?, notes = ?, wear_count = ?,
                  has_strap = ?, bag_carry_style = ?,
                  color_name = ?, color_hex = ?, fabric = ?, seasons = ?, min_temp = ?, max_temp = ?,
                  formality = ?, fit = ?, texture_feel = ?, material_composition = ?, thickness = ?,
                  style_mood = ?, purchase_date = ?, purchase_store = ?, product_code = ?,
                  care_tip = ?, fit_note = ?, garment_details_json = ?, official_source_url = ?,
                  ownership_scope = ?, wishlist_url = ?, wishlist_priority = ?, custom_rune_note = ?,
                  image_url = ?, original_front_url = ?, cutout_source = ?, custom_texture = ?
              WHERE id = ? AND closet_owner = ?
            `)
            .run(
              nextName,
              nextCategory,
              nextSubcategory,
              nextSlotKey,
              nextStatus,
              nextFav,
              nextPrice,
              nextBrand,
              nextSize,
              nextNotes,
              nextWearCount,
              nextBagSpec.isBag ? (nextBagSpec.has_strap ? 1 : 0) : null,
              nextBagSpec.isBag ? nextBagSpec.bag_carry_style : null,
              nextColorName,
              nextColorHex,
              nextFabric,
              nextSeasons,
              nextMinTemp,
              nextMaxTemp,
              nextFormality,
              nextFit,
              nextTextureFeel,
              nextComposition,
              nextThickness,
              nextStyleMood,
              nextPurchaseDate,
              nextPurchaseStore,
              nextProductCode,
              nextCareTip,
              nextFitNote,
              nextDetailsJson,
              nextOfficialUrl,
              nextOwnershipScope,
              nextWishlistUrl,
              nextWishlistPriority,
              nextCustomRuneNote,
              nextImageUrl,
              nextOriginalFrontUrl,
              nextCutoutSource,
              nextCustomTexture,
              id,
              closetOwner
            );
          if (Number(updateRes?.changes || 0) === 0) {
            throw createGarmentMovedRetryError();
          }

          const updated = await conn
            .prepare(
              `SELECT g.*, u.display_name AS owner_display_name
               FROM garments g
               LEFT JOIN users u ON u.id = g.owner_user_id
               WHERE g.id = ? AND g.closet_owner = ?`
            )
            .get(id, closetOwner);
          return updated;
        },
        { need: 'editor' }
      );
    } catch (err) {
      await enqueuePendingUploadUrls(db, [newlyUploadedUrl]);
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      if (isGarmentWriteConflictError(err)) {
        return res.status(409).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    if (patchOutcome.notFound) {
      await enqueuePendingUploadUrls(db, [newlyUploadedUrl]);
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }

    if (replacedOldImageUrl && typeof unlinkUploadIfUnreferenced === 'function') {
      await unlinkUploadIfUnreferenced(replacedOldImageUrl).catch(() => {});
    }

    res.json({ garment: parseGarmentRow(patchOutcome.value) });
  });

  router.post(
    '/garments/:id/wear',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    createIdempotencyMiddleware(db, (req) => `POST /garments/${req.params.id}/wear`),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM garments WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 옷장 아이템은 착용 기록할 수 없습니다.' });
    }
    if (isWishlistClosetKey(existing.closet_owner)) {
      return res.status(400).json({ error: '사고 싶은 옷은 구매 완료 후 착용을 기록할 수 있습니다.' });
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    let wearOutcome;
    try {
      wearOutcome = await withGarmentWrite(
        db,
        req,
        id,
        async (conn, _fresh, closetOwner) => {
          if (isWishlistClosetKey(closetOwner)) {
            return { status: 'wishlist' };
          }
          const wearRes = await conn
            .prepare(`
              UPDATE garments
              SET wear_count = wear_count + 1,
                  last_worn_date = CASE
                    WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
                    ELSE last_worn_date
                  END
              WHERE id = ? AND closet_owner = ?
            `)
            .run(todayStr, todayStr, id, closetOwner);
          if (Number(wearRes?.changes || 0) === 0) {
            throw createGarmentMovedRetryError();
          }
          const updated = await conn
            .prepare('SELECT * FROM garments WHERE id = ? AND closet_owner = ?')
            .get(id, closetOwner);
          return { status: 'ok', updated };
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
    if (wearOutcome.notFound) {
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }
    if (wearOutcome.value.status === 'wishlist') {
      return res.status(400).json({ error: '사고 싶은 옷은 구매 완료 후 착용을 기록할 수 있습니다.' });
    }
    res.json({ garment: parseGarmentRow(wearOutcome.value.updated) });
  });

  router.delete(
    '/garments/:id',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM garments WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 옷장 아이템은 삭제할 수 없습니다.' });
    }

    let deleteOutcome;
    try {
      deleteOutcome = await withGarmentWrite(
        db,
        req,
        id,
        async (conn, fresh, closetOwner) => {
          // SQLite 외래키가 꺼져 있을 수 있어 옷을 지우기 전에 이력을 명시적으로 삭제한다.
          await deleteGarmentLifeEventsForGarment(conn, id);
          const delRes = await conn
            .prepare('DELETE FROM garments WHERE id = ? AND closet_owner = ?')
            .run(id, closetOwner);
          if (Number(delRes?.changes || 0) === 0) {
            throw createGarmentMovedRetryError();
          }
          return fresh;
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
    if (deleteOutcome.notFound) {
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }
    await unlinkUploadIfUnreferenced(deleteOutcome.value.image_url);
    await unlinkUploadIfUnreferenced(deleteOutcome.value.back_image_url);
    await unlinkUploadIfUnreferenced(deleteOutcome.value.original_front_url);
    await unlinkUploadIfUnreferenced(deleteOutcome.value.receipt_image_url);
    res.json({ ok: true });
  });
}
