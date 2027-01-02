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

import {
  detectOfficialLockedPatchViolations,
  isGarmentFieldLocked,
} from '../../src/shared/garmentAcquisition.js';
import {
  areCertifiedValuesEqual,
  buildCertifiedSnapshot,
  isAuthenticityBaselineTrackedStatus,
  normalizeCertifiedBrand,
  normalizeCertifiedImageUrl,
  normalizeCertifiedPrice,
  parseCertifiedSnapshot,
} from '../../src/shared/authenticityEditStatus.js';
import { loadAuthenticityRecheckMap } from '../authenticity/authenticityService.js';
import {
  canIncludeOwnerRecheckFields,
  prepareGarmentDetails,
  readUploadSha256,
  safeParseJsonObject,
} from '../garmentMediaHelpers.js';
import { mergeGarmentDetails } from '../../src/shared/garmentEditPatch.js';
import { normalizeGarmentStatus } from '../../src/shared/garmentStatus.js';
import {
  SUBCATEGORIES_BY_CAT,
  inferBagCarrySpec,
  resolveManifestSlotAndGlb,
} from '../../src/shared/garmentTaxonomy.js';
import {
  buildClosetWriteOptions,
  createClosetAccessRevokedError,
  createGarmentMovedRetryError,
  isClosetAccessRevokedError,
  isGarmentWriteConflictError,
  isWishlistClosetKey,
  normalizeOwnershipScope,
  normalizeWishlistPriority,
  withClosetWrite,
  withGarmentWrite,
} from '../closetService.js';
import { enqueuePendingUploadUrls } from '../pendingStorageDeletionService.js';
import db from '../db.js';
import {
  deleteGarmentLifeEventsForGarment,
  getSeoulTodayIso,
} from '../garmentLifeEventService.js';
import { isGarmentChangeRecording, listGarmentEdits, recordGarmentChanges } from '../garmentChangeHistoryService.js';
import { createIdempotencyMiddleware } from '../idempotencyStore.js';
import {
  areUploadsUsableInCloset,
  releaseDeletedGarmentCheckPictures,
} from '../uploadAccess.js';

const DEFAULT_SUB_MAP = {
  top: 'knit',
  bottom: 'slacks',
  outer: 'coat',
  shoes: 'sneakers',
  accessory: 'bag',
  jewelry: 'necklace',
};

function parseGarmentId(rawId) {
  if (typeof rawId !== 'string' || !/^\d+$/.test(rawId)) return null;
  const id = Number(rawId);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function sendInvalidGarmentId(res) {
  return res.status(400).json({
    error: '올바른 아이템 번호가 아니에요.',
    code: 'INVALID_GARMENT_ID',
  });
}

function requireValidGarmentId(req, res, next) {
  if (!parseGarmentId(req.params.id)) {
    return sendInvalidGarmentId(res);
  }
  return next();
}

function isValidCategorySubcategoryPair(category, subcategory) {
  const cat = String(category || '').trim().toLowerCase();
  const sub = String(subcategory || '').trim().toLowerCase();
  if (!cat || !sub) return false;
  const list = SUBCATEGORIES_BY_CAT[cat];
  if (!Array.isArray(list)) return false;
  return list.some((entry) => String(entry.value || '').toLowerCase() === sub);
}

function changedOrSent(before, clean, sent) {
  const same = (key) => JSON.stringify(before?.[key]) === JSON.stringify(clean[key]);
  const keys = Object.keys({ ...before, ...clean }).filter((key) => !same(key));
  return Object.fromEntries([...new Set([...keys, ...Object.keys(sent || {})])].map((key) => [
    key, Object.hasOwn(clean, key) ? clean[key] : null,
  ]));
}

function mergedDetails(row, input, sanitize) {
  const current = safeParseJsonObject(row.garment_details_json);
  const patch = safeParseJsonObject(input);
  const merged = mergeGarmentDetails(current, patch);
  if (!sanitize) return merged;
  // Validate with the full size/care context, but keep untouched catalog fields verbatim.
  const before = sanitize(current);
  const clean = sanitize(merged);
  const changes = changedOrSent(before, clean, patch);
  // One field can change another: an unsupported temperature becomes label words, also when
  // the row still holds that old temperature and the words were never stored.
  if (clean.care_profile && changes.care_profile) {
    changes.care_profile = changedOrSent(before.care_profile, clean.care_profile, patch.care_profile);
    if (clean.care_profile.rawLabelText) changes.care_profile.rawLabelText = clean.care_profile.rawLabelText;
  }
  // A lock may have been added since the initial read.
  if (isGarmentFieldLocked(row, 'care_profile')) delete changes.care_profile;
  return mergeGarmentDetails(current, changes);
}

function getOfficialLockError(row, body) {
  if (Number(row?.official_locked || 0) !== 1) return null;
  const violations = detectOfficialLockedPatchViolations(row, body.garment_details === undefined
    ? body
    : { ...body, garment_details: mergedDetails(row, body.garment_details) });
  if (violations.length > 0) {
    return {
      error: '공식 정보로 등록된 항목은 수정할 수 없어요. 개인 메모와 구매 정보만 바꿀 수 있어요.',
      code: 'OFFICIAL_LOCKED_FIELD',
      lockedFields: violations,
    };
  }
  if (
    typeof body.image_data === 'string' &&
    body.image_data.trim() &&
    (isGarmentFieldLocked(row, 'image_data') || isGarmentFieldLocked(row, 'image_url'))
  ) {
    return {
      error: '공식 정보로 등록된 항목의 이미지는 변경할 수 없어요.',
      code: 'OFFICIAL_LOCKED_FIELD',
      lockedFields: ['image_url'],
    };
  }
  return null;
}

function resolvePatchedTemp(raw, fallback) {
  // Empty is not 0 degrees: keep the saved value.
  if (raw === undefined || raw === null || typeof raw === 'boolean' || Array.isArray(raw)) {
    return fallback;
  }
  if (typeof raw === 'string' && !raw.trim()) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerGarmentItemRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    canReadClosetOwner,
    canWriteClosetOwner,
    sanitizeGarmentDetailsInput,
    sanitizeSafeHttpsUrl,
    parseGarmentRow,
    saveDataUrlImage,
    unlinkUploadIfUnreferenced,
  } = deps;


  async function parseOwnerGarmentWithRecheck(req, row) {
    if (!canIncludeOwnerRecheckFields(req, row)) {
      return parseGarmentRow(row);
    }
    const isAuthentic = String(row?.authenticity_status || '').trim().toLowerCase() === 'authentic';
    const recheckMap = isAuthentic
      ? await loadAuthenticityRecheckMap(db, {
          userId: req.user.id,
          garmentIds: [row.id],
        })
      : new Map();
    const recheck = isAuthentic
      ? recheckMap.get(Number(row.id)) || { status: null, notes: null }
      : { status: null, notes: null };
    return parseGarmentRow(
      {
        ...row,
        authenticity_recheck_status: recheck.status,
        authenticity_recheck_notes: recheck.notes,
      },
      { includeRecheck: true }
    );
  }

  router.patch(
    '/garments/:id',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    requirePermission('closet:read_own'),
    async (req, res) => {
    const id = parseGarmentId(req.params.id);
    if (!id) return sendInvalidGarmentId(res);
    const existing = await db.prepare('SELECT * FROM garments WHERE id = ?').get(id);
    if (!existing || !canReadClosetOwner(req, existing.closet_owner)) {
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 옷장 아이템은 수정할 수 없습니다.' });
    }

    const body = req.body || {};
    const initialLockError = getOfficialLockError(existing, body);
    if (initialLockError) {
      return res.status(403).json(initialLockError);
    }

    let validatedStatus = null;
    if (body.status !== undefined) {
      const normalizedStatus = normalizeGarmentStatus(body.status);
      if (!normalizedStatus) {
        return res.status(400).json({
          error: '유효하지 않은 의류 상태입니다.',
          code: 'INVALID_GARMENT_STATUS',
        });
      }
      validatedStatus = normalizedStatus;
    }

    // The lock check already verified any echoed values. Skip processing their photos.
    const detailsPatch = { ...safeParseJsonObject(body.garment_details) };
    if (isGarmentFieldLocked(existing, 'care_profile') || isGarmentFieldLocked(existing, 'garment_details')) {
      delete detailsPatch.care_profile;
    }
    const prepared = await prepareGarmentDetails(detailsPatch);
    if (!prepared.ok) return res.status(prepared.status).json({ error: prepared.error });

    let uploadedImageUrl = null;
    let newlyUploadedUrl = null;
    /** @type {string | null} */
    let incomingImageSha256 = null;
    const trimmedCutoutSource =
      typeof body.cutout_source === 'string' && body.cutout_source.trim()
        ? String(body.cutout_source).trim().slice(0, 32)
        : '';

    if (typeof body.image_data === 'string' && body.image_data.trim()) {
      if (typeof saveDataUrlImage !== 'function') {
        return res.status(500).json({ error: '이미지 저장 모듈을 사용할 수 없습니다.' });
      }
      const uploadRes = await saveDataUrlImage(body.image_data, existing.closet_owner, '', {
        includeSha256: true,
      });
      if (!uploadRes.ok || !uploadRes.url) {
        return res.status(uploadRes.status || 400).json({
          error: uploadRes.error || '보정된 이미지를 저장하지 못했습니다.',
        });
      }
      if (body.image_data.trim().startsWith('data:') && uploadRes.url.startsWith('/uploads/')) {
        newlyUploadedUrl = uploadRes.url;
      }
      uploadedImageUrl = uploadRes.url;
      incomingImageSha256 =
        typeof uploadRes.sha256 === 'string' && uploadRes.sha256
          ? uploadRes.sha256
          : await readUploadSha256(uploadedImageUrl);
    }

    const existingAuthStatus = String(existing.authenticity_status || '').trim().toLowerCase();
    const trackCertificate = isAuthenticityBaselineTrackedStatus(existingAuthStatus);
    const previousImageSha256 =
      uploadedImageUrl &&
      incomingImageSha256 &&
      (trackCertificate || isGarmentChangeRecording())
        ? await readUploadSha256(existing.image_url)
        : null;
    const existingImageSha256 = trackCertificate ? previousImageSha256 : null;

    let patchOutcome;
    try {
      patchOutcome = await withGarmentWrite(
        db,
        req,
        id,
        async (conn, fresh, closetOwner) => {
          if (
            uploadedImageUrl &&
            !newlyUploadedUrl &&
            uploadedImageUrl !== fresh.image_url &&
            !(await areUploadsUsableInCloset(conn, closetOwner, [uploadedImageUrl]))
          ) {
            throw createClosetAccessRevokedError('다른 사용자의 업로드 이미지를 참조할 수 없습니다.');
          }
          // Re-check official lock and build every column from the locked row so concurrent edits/wears survive.
          const lockError = getOfficialLockError(fresh, body);
          if (lockError) {
            return { lockedError: lockError };
          }
          const nextCategory =
            body.category !== undefined ? String(body.category).trim() : fresh.category;
          const subcategoryLocked = isGarmentFieldLocked(fresh, 'subcategory');
          let nextSubcategory =
            body.subcategory !== undefined
              ? String(body.subcategory).trim()
              : nextCategory !== fresh.category
                ? DEFAULT_SUB_MAP[nextCategory] || fresh.subcategory
                : fresh.subcategory;
          if (
            subcategoryLocked &&
            (nextSubcategory !== fresh.subcategory || nextCategory !== fresh.category)
          ) {
            // Derived subcategory change must keep the locked value when valid, else refuse.
            if (isValidCategorySubcategoryPair(nextCategory, fresh.subcategory)) {
              nextSubcategory = fresh.subcategory;
            } else {
              return {
                lockedError: {
                  error: '잠긴 공식 세부 카테고리와 맞지 않는 카테고리로는 바꿀 수 없어요.',
                  code: 'OFFICIAL_LOCKED_FIELD',
                  lockedFields: ['subcategory'],
                },
              };
            }
          }
          const nextSpec = resolveManifestSlotAndGlb(nextCategory, nextSubcategory);
          const nextSlotKey =
            nextCategory !== fresh.category || nextSubcategory !== fresh.subcategory
              ? nextSpec.slotKey
              : fresh.slot_key;
          const nextStatus =
            validatedStatus !== null
              ? validatedStatus
              : normalizeGarmentStatus(fresh.status) || fresh.status || 'active';
          const nextFav =
            body.is_favorite !== undefined ? (body.is_favorite ? 1 : 0) : fresh.is_favorite;
          const nextName =
            body.name !== undefined && String(body.name).trim()
              ? String(body.name).trim().slice(0, 120)
              : fresh.name;
          const nextPrice =
            body.price !== undefined ? Math.max(0, Number(body.price) || 0) : fresh.price;
          const nextBrand =
            body.brand !== undefined ? String(body.brand).trim().slice(0, 80) : fresh.brand;
          const nextSize =
            body.size !== undefined ? String(body.size).trim().slice(0, 32) : fresh.size || '';
          const rawNotes = body.memo !== undefined ? body.memo : body.notes;
          const nextNotes =
            rawNotes !== undefined ? String(rawNotes).trim().slice(0, 500) : fresh.notes;
          const nextWearCount =
            body.wear_count !== undefined
              ? Math.max(0, Number(body.wear_count) || 0)
              : fresh.wear_count;
          const nextColorName =
            body.color_name !== undefined
              ? String(body.color_name).trim().slice(0, 32)
              : fresh.color_name;
          const nextColorHex =
            body.color_hex !== undefined
              ? String(body.color_hex).trim().slice(0, 16)
              : fresh.color_hex;
          const nextFabric =
            body.fabric !== undefined ? String(body.fabric).trim().slice(0, 48) : fresh.fabric;
          const nextSeasons =
            Array.isArray(body.seasons) && body.seasons.length > 0
              ? JSON.stringify(body.seasons)
              : fresh.seasons;
          const nextMinTemp = resolvePatchedTemp(body.min_temp, fresh.min_temp);
          const nextMaxTemp = resolvePatchedTemp(body.max_temp, fresh.max_temp);
          const nextFormality =
            body.formality !== undefined
              ? String(body.formality).trim().slice(0, 24)
              : fresh.formality;
          const nextFit =
            body.fit !== undefined ? String(body.fit).trim().slice(0, 32) : fresh.fit || '';
          const nextTextureFeel =
            body.texture_feel !== undefined
              ? String(body.texture_feel).trim().slice(0, 32)
              : fresh.texture_feel || '';
          const nextComposition =
            body.material_composition !== undefined
              ? String(body.material_composition).trim().slice(0, 140)
              : fresh.material_composition || '';
          const nextThickness =
            body.thickness !== undefined
              ? String(body.thickness).trim().slice(0, 24)
              : fresh.thickness || 'medium';
          const nextStyleMood =
            body.style_mood !== undefined
              ? String(body.style_mood).trim().slice(0, 32)
              : fresh.style_mood || 'minimal';
          const nextPurchaseDate =
            body.purchase_date !== undefined
              ? String(body.purchase_date).trim().slice(0, 20)
              : fresh.purchase_date || '';
          const nextPurchaseStore =
            body.purchase_store !== undefined
              ? String(body.purchase_store).trim().slice(0, 80)
              : fresh.purchase_store || '';
          const nextProductCode =
            body.product_code !== undefined
              ? String(body.product_code).trim().slice(0, 64)
              : fresh.product_code || '';
          const nextCareTip =
            body.care_tip !== undefined
              ? String(body.care_tip).trim().slice(0, 240)
              : fresh.care_tip || '';
          const nextFitNote =
            body.fit_note !== undefined
              ? String(body.fit_note).trim().slice(0, 300)
              : fresh.fit_note || '';
          const nextDetailsJson =
            body.garment_details !== undefined && !isGarmentFieldLocked(fresh, 'garment_details')
              ? JSON.stringify(mergedDetails(fresh, prepared.details, sanitizeGarmentDetailsInput))
              : fresh.garment_details_json || '{}';
          const nextOfficialUrl =
            body.official_source_url !== undefined
              ? sanitizeSafeHttpsUrl(body.official_source_url)
              : fresh.official_source_url || '';
          const nextOwnershipScope =
            body.ownership_scope !== undefined
              ? normalizeOwnershipScope(body.ownership_scope, fresh.ownership_scope || 'personal')
              : fresh.ownership_scope || 'personal';
          const nextWishlistUrl =
            body.wishlist_url !== undefined
              ? sanitizeSafeHttpsUrl(body.wishlist_url)
              : fresh.wishlist_url || '';
          const nextWishlistPriority =
            body.wishlist_priority !== undefined
              ? normalizeWishlistPriority(body.wishlist_priority, fresh.wishlist_priority || 'medium')
              : fresh.wishlist_priority || 'medium';
          // Preserve server-gated heirloom inscription (writable only via PATCH /api/authenticity/garments/:garmentId/inscription)
          const nextCustomRuneNote = fresh.custom_rune_note || '';

          const freshAuthStatus = String(fresh.authenticity_status || '').trim().toLowerCase();
          const freshBaseline = parseCertifiedSnapshot(fresh.authenticity_certified_json);
          const freshImgUrlNorm = normalizeCertifiedImageUrl(fresh.image_url);
          const origImgUrlNorm = normalizeCertifiedImageUrl(fresh.original_front_url);
          const baselineImgUrlNorm = freshBaseline
            ? normalizeCertifiedImageUrl(freshBaseline.image_url)
            : '';
          const freshMatchesExistingImg =
            normalizeCertifiedImageUrl(fresh.image_url) ===
            normalizeCertifiedImageUrl(existing.image_url);

          let nextImageUrl = fresh.image_url;
          let nextOriginalFrontUrl = fresh.original_front_url || null;
          let nextCutoutSource = fresh.cutout_source || 'local';
          let nextCustomTexture = fresh.custom_texture;
          let replacedOldImageUrl = null;
          /** @type {string | null} */
          let discardUploadedUrl = null;
          // 감정 때와 같은 파일을 새 주소로 다시 올렸으면 기준의 사진 주소만 새 주소로 바꾼다.
          let certifiedPhotoMoved = false;

          if (uploadedImageUrl) {
            const matchesBaselineBytes = Boolean(
              newlyUploadedUrl &&
                incomingImageSha256 &&
                freshBaseline &&
                ((freshBaseline.image_sha256 &&
                  incomingImageSha256 === freshBaseline.image_sha256) ||
                  (!freshBaseline.image_sha256 &&
                    freshImgUrlNorm === baselineImgUrlNorm &&
                    freshMatchesExistingImg &&
                    existingImageSha256 &&
                    incomingImageSha256 === existingImageSha256))
            );
            const matchesLegacyCurrentBytes = Boolean(
              newlyUploadedUrl &&
                incomingImageSha256 &&
                !freshBaseline &&
                isAuthenticityBaselineTrackedStatus(freshAuthStatus) &&
                freshMatchesExistingImg &&
                existingImageSha256 &&
                incomingImageSha256 === existingImageSha256
            );

            if (matchesLegacyCurrentBytes || (matchesBaselineBytes && freshImgUrlNorm === baselineImgUrlNorm)) {
              discardUploadedUrl = newlyUploadedUrl;
            } else if (matchesBaselineBytes && origImgUrlNorm && origImgUrlNorm === baselineImgUrlNorm) {
              discardUploadedUrl = newlyUploadedUrl;
              if (fresh.image_url && fresh.image_url !== fresh.original_front_url) {
                replacedOldImageUrl = fresh.image_url;
              }
              nextImageUrl = fresh.original_front_url;
            } else {
              if (
                !nextOriginalFrontUrl &&
                !isGarmentFieldLocked(fresh, 'original_front_url') &&
                fresh.image_url &&
                String(fresh.image_url).startsWith('/uploads/')
              ) {
                nextOriginalFrontUrl = fresh.image_url;
              } else if (
                fresh.image_url &&
                fresh.image_url !== uploadedImageUrl &&
                fresh.image_url !== nextOriginalFrontUrl
              ) {
                replacedOldImageUrl = fresh.image_url;
              }
              nextImageUrl = uploadedImageUrl;
              certifiedPhotoMoved = matchesBaselineBytes;
              if (!isGarmentFieldLocked(fresh, 'custom_texture')) {
                nextCustomTexture = nextImageUrl.startsWith('/uploads/') ? 1 : nextCustomTexture;
              }
            }
            if (trimmedCutoutSource && !isGarmentFieldLocked(fresh, 'cutout_source')) {
              nextCutoutSource = trimmedCutoutSource;
            }
          } else if (trimmedCutoutSource && !isGarmentFieldLocked(fresh, 'cutout_source')) {
            nextCutoutSource = trimmedCutoutSource;
          }

          const didChangeImage =
            normalizeCertifiedImageUrl(nextImageUrl) !== freshImgUrlNorm;
          const didChangeBrand =
            normalizeCertifiedBrand(nextBrand) !== normalizeCertifiedBrand(fresh.brand);
          const didChangePrice =
            normalizeCertifiedPrice(nextPrice) !== normalizeCertifiedPrice(fresh.price);
          const didChangeCertifiedField = didChangeImage || didChangeBrand || didChangePrice;

          let nextCertifiedJson = fresh.authenticity_certified_json ?? null;
          let nextEditedAt = fresh.authenticity_edited_at ?? null;
          if (didChangeCertifiedField) {
            const nowIso = new Date().toISOString();
            if (freshBaseline) {
              const baseline = certifiedPhotoMoved
                ? { ...freshBaseline, image_url: normalizeCertifiedImageUrl(nextImageUrl) }
                : freshBaseline;
              if (certifiedPhotoMoved) nextCertifiedJson = JSON.stringify(baseline);
              const nextComparable = {
                image_url: nextImageUrl,
                brand: nextBrand,
                price: nextPrice,
              };
              nextEditedAt = areCertifiedValuesEqual(baseline, nextComparable, null)
                ? null
                : nowIso;
            } else if (isAuthenticityBaselineTrackedStatus(freshAuthStatus)) {
              const priorSha = freshMatchesExistingImg ? existingImageSha256 : null;
              nextCertifiedJson = JSON.stringify(buildCertifiedSnapshot(fresh, priorSha));
              nextEditedAt = nowIso;
            }
          }

          const inferredBagSpec = inferBagCarrySpec({
            name: nextName,
            category: nextCategory,
            subcategory: nextSubcategory,
            notes: nextNotes,
            has_strap: body.has_strap !== undefined ? body.has_strap : fresh.has_strap,
            bag_carry_style:
              body.bag_carry_style !== undefined ? body.bag_carry_style : fresh.bag_carry_style,
          });
          const strapLocked = isGarmentFieldLocked(fresh, 'has_strap');
          const styleLocked = isGarmentFieldLocked(fresh, 'bag_carry_style');
          const freshHasStrap =
            fresh.has_strap === null || fresh.has_strap === undefined
              ? null
              : fresh.has_strap
                ? 1
                : 0;
          const freshCarryStyle = fresh.bag_carry_style ?? null;
          const derivedHasStrap = inferredBagSpec.isBag ? (inferredBagSpec.has_strap ? 1 : 0) : null;
          const derivedCarryStyle = inferredBagSpec.isBag ? inferredBagSpec.bag_carry_style : null;
          const finalHasStrap = strapLocked ? freshHasStrap : derivedHasStrap;
          const finalCarryStyle = styleLocked ? freshCarryStyle : derivedCarryStyle;
          if (
            (strapLocked && finalHasStrap === 0 && finalCarryStyle && finalCarryStyle !== 'hand_only') ||
            (styleLocked && finalCarryStyle === 'hand_only' && finalHasStrap === 1)
          ) {
            return {
              lockedError: {
                error: '잠긴 가방끈 설정과 맞지 않는 착용 방식으로 바꿀 수 없어요.',
                code: 'OFFICIAL_LOCKED_FIELD',
                lockedFields: strapLocked ? ['has_strap'] : ['bag_carry_style'],
              },
            };
          }
          const nextBagSpec = {
            isBag: finalHasStrap !== null || finalCarryStyle !== null,
            has_strap: Boolean(finalHasStrap),
            bag_carry_style: finalCarryStyle,
          };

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
                  image_url = ?, original_front_url = ?, cutout_source = ?, custom_texture = ?,
                  authenticity_certified_json = ?, authenticity_edited_at = ?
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
              nextCertifiedJson,
              nextEditedAt,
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
          if (!isWishlistClosetKey(closetOwner) && isGarmentChangeRecording()) {
            // A concurrent upload can change which file is current before we lock the row.
            const currentSha = didChangeImage && incomingImageSha256
              ? freshMatchesExistingImg ? previousImageSha256 : await readUploadSha256(fresh.image_url)
              : null;
            await recordGarmentChanges(conn, id, listGarmentEdits(
              fresh,
              currentSha && currentSha === incomingImageSha256 ? { ...updated, image_url: fresh.image_url } : updated
            ));
          }
          return { updated, replacedOldImageUrl, discardUploadedUrl };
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
    if (patchOutcome.value.lockedError) {
      await enqueuePendingUploadUrls(db, [newlyUploadedUrl]);
      return res.status(403).json(patchOutcome.value.lockedError);
    }

    if (patchOutcome.value.discardUploadedUrl) {
      await enqueuePendingUploadUrls(db, [patchOutcome.value.discardUploadedUrl]);
    }
    if (
      patchOutcome.value.replacedOldImageUrl &&
      typeof unlinkUploadIfUnreferenced === 'function'
    ) {
      await unlinkUploadIfUnreferenced(patchOutcome.value.replacedOldImageUrl).catch(() => {});
    }

    res.json({ garment: await parseOwnerGarmentWithRecheck(req, patchOutcome.value.updated) });
  });

  async function checkGarmentWearReplayAccess({ req, body }) {
    const id = parseGarmentId(req.params.id);
    if (!id) {
      return {
        allowed: false,
        status: 400,
        body: {
          error: '올바른 아이템 번호가 아니에요.',
          code: 'INVALID_GARMENT_ID',
        },
      };
    }
    if (body?.garment?.id !== undefined && Number(body.garment.id) !== id) {
      return {
        allowed: false,
        status: 403,
        body: { error: '다른 사용자의 옷장 아이템은 착용 기록할 수 없습니다.' },
      };
    }
    const storedCloset =
      typeof body?.garment?.closet_owner === 'string' ? body.garment.closet_owner.trim() : '';
    if (storedCloset) {
      try {
        await withClosetWrite(
          db,
          buildClosetWriteOptions(req, storedCloset, 'viewer', { skipMembershipCheck: false }),
          () => true
        );
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          return {
            allowed: false,
            status: 403,
            body: {
              error: '다른 사용자의 옷장 아이템은 착용 기록할 수 없습니다.',
              code: err.code,
            },
          };
        }
        throw err;
      }
    }
    try {
      const outcome = await withGarmentWrite(db, req, id, async () => true, { need: 'viewer' });
      if (outcome.notFound) {
        return {
          allowed: false,
          status: 404,
          body: { error: '아이템을 찾을 수 없습니다.' },
        };
      }
      return { allowed: true };
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return {
          allowed: false,
          status: 403,
          body: {
            error: '다른 사용자의 옷장 아이템은 착용 기록할 수 없습니다.',
            code: err.code,
          },
        };
      }
      if (isGarmentWriteConflictError(err)) {
        return { allowed: false, status: 409, body: { error: err.message, code: err.code } };
      }
      throw err;
    }
  }

  router.post(
    '/garments/:id/wear',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    requirePermission('closet:read_own'),
    requireValidGarmentId,
    createIdempotencyMiddleware(db, (req) => `POST /garments/${req.params.id}/wear`, {
      checkReplayAccess: checkGarmentWearReplayAccess,
    }),
    async (req, res) => {
    const id = parseGarmentId(req.params.id);
    if (!id) return sendInvalidGarmentId(res);
    const existing = await db.prepare('SELECT * FROM garments WHERE id = ?').get(id);
    if (!existing || !canReadClosetOwner(req, existing.closet_owner)) {
      return res.status(404).json({ error: '아이템을 찾을 수 없습니다.' });
    }
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 옷장 아이템은 착용 기록할 수 없습니다.' });
    }
    if (isWishlistClosetKey(existing.closet_owner)) {
      return res.status(400).json({ error: '사고 싶은 옷은 구매 완료 후 착용을 기록할 수 있습니다.' });
    }

    const todayStr = getSeoulTodayIso();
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
    res.json({ garment: await parseOwnerGarmentWithRecheck(req, wearOutcome.value.updated) });
  });

  router.delete(
    '/garments/:id',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
    const id = parseGarmentId(req.params.id);
    if (!id) return sendInvalidGarmentId(res);
    const existing = await db.prepare('SELECT * FROM garments WHERE id = ?').get(id);
    if (!existing || !canReadClosetOwner(req, existing.closet_owner)) {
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
          const releasedCheckUrls = await releaseDeletedGarmentCheckPictures(conn, id);
          return { ...fresh, releasedCheckUrls };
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
    // The garment's photo may have been replaced since it was added from the check.
    for (const url of deleteOutcome.value.releasedCheckUrls) await unlinkUploadIfUnreferenced(url);
    res.json({ ok: true });
  });
}
