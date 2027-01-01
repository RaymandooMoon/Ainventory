/**
 * server/routes/garmentCrudRoutes.js — Garment list, material seed provisioning, and create endpoints.
 * Extracted verbatim from `server/api.js#createApiRouter` (zero API behavior change; EDITABLE domain router).
 */

import path from 'node:path';
import { loadAuthenticityRecheckMap } from '../authenticity/authenticityService.js';
import { canIncludeOwnerRecheckFields, prepareGarmentDetails, safeParseJsonObject } from '../garmentMediaHelpers.js';
import { isMultiAddEnabled } from '../multiAdd.js';
import { cleanOrderText, normalizeLinePrice, normalizePurchaseDate } from '../orderPrivacy.js';
import {
  getStudioSeedImageForGarment,
  inferBagCarrySpec,
  resolveManifestSlotAndGlb,
} from '../../src/shared/garmentTaxonomy.js';
import { INACTIVE_CLOSET_STATUSES, normalizeGarmentStatus } from '../../src/shared/garmentStatus.js';
import { computeGarmentInventoryGrade } from '../../src/shared/inventoryRarityEngine.js';
import {
  buildClosetWriteOptions,
  createClosetAccessRevokedError,
  isClosetAccessRevokedError,
  isWishlistClosetKey,
  normalizeOwnershipScope,
  normalizeWishlistPriority,
  withClosetWrite,
} from '../closetService.js';
import { enqueuePendingUploadUrls } from '../pendingStorageDeletionService.js';
import db, {
  ensureCyberDemoLookSeeds,
  ensureLuxuryStreetSeeds,
  ensureNewSubcategoryMaterialSeeds,
  ensureUnderwearAndSocksSeeds,
  storage,
} from '../db.js';
import {
  createIdempotencyMiddleware,
  persistIdempotentResponseInTx,
} from '../idempotencyStore.js';
import {
  buildAuthoritativeOfficialGarmentData,
  resolveOfficialSnapshotForUser,
} from '../officialAcquisitionService.js';
import { validateAndInspectReceipt } from '../possessionAntiSpoofService.js';
import { AI_CONSENT_REQUIRED_CODE } from '../aiProcessingConsent.js';
import { areUploadsUsableInCloset } from '../uploadAccess.js';
import {
  computeBufferSha256,
  decodeImageDataUrl,
  getCategoryPriceBenchmarks,
  verifyAndConsumePossessionProof,
} from '../possessionProofService.js';
import { awardProgressionXp, getProgressionSnapshot } from '../progressionService.js';
import { SITE_DEMO_ROLE_CODE, hasPermission } from '../rbac.js';

// Rebuild the selected line from permitted fields. No receipt inspection or totals.
function orderScreenshotMeta(body) {
  const meta = safeParseJsonObject(body.receipt_meta ?? body.receipt_meta_json);
  const price = body.price !== undefined ? body.price : meta.price;
  const structured = price && typeof price === 'object';
  const shop = cleanOrderText(body.purchase_store ?? body.shop ?? meta.shop);
  const source = body.price !== undefined ? body : meta;
  return {
    kind: 'order_screenshot',
    shop: shop && shop.length <= 80 && !/data:|base64/i.test(shop) ? shop : null,
    price: normalizeLinePrice({
      price_amount: structured ? price.amount : price,
      currency: structured ? price.currency : source.currency ?? 'KRW',
      price_basis: structured ? price.basis : source.price_basis,
      is_order_total: source.is_order_total || source.price_is_total || price?.is_order_total || price?.price_is_total,
      price_scope: price?.price_scope ?? source.price_scope,
    }),
    purchase_date: normalizePurchaseDate(body.purchase_date ?? meta.purchase_date),
  };
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerGarmentCrudRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    buildClosetInClause,
    parseGarmentRow,
    checkRateLimit,
    MAX_GARMENT_WRITES_PER_WINDOW,
    sanitizeSafeHttpsUrl,
    saveDataUrlImage,
    sanitizeGarmentDetailsInput,
  } = deps;

  async function cleanupNewUploads(uploadUrls) {
    /** @type {string[]} */
    const uniqueUrls = Array.from(
      new Set(
        (Array.isArray(uploadUrls) ? uploadUrls : []).filter(
          (u) => typeof u === 'string' && u.startsWith('/uploads/')
        )
      )
    );
    if (uniqueUrls.length === 0) return;
    /** @type {string[]} */
    const failedUrls = [];
    for (const url of uniqueUrls) {
      const safeBase = path.basename(url);
      if (url !== `/uploads/${safeBase}`) continue;
      let referenced = false;
      try {
        const garmentRef = await db
          .prepare(
            'SELECT 1 FROM garments WHERE image_url = ? OR back_image_url = ? OR original_front_url = ? OR receipt_image_url = ? LIMIT 1'
          )
          .get(url, url, url, url);
        const checkRef = garmentRef
          ? garmentRef
          : await db
              .prepare('SELECT 1 FROM shopping_checks WHERE image_url = ? AND picture_released = 0 LIMIT 1')
              .get(url);
        referenced = Boolean(checkRef);
      } catch {
        // Proceed to delete fresh upload from this failed request if reference lookup fails
      }
      if (referenced) continue;
      try {
        await storage.deleteUpload(safeBase);
      } catch (err) {
        const code = err?.code;
        if (code !== 'ENOENT' && code !== 404 && String(code || '') !== '404') {
          failedUrls.push(url);
        }
      }
    }
    if (failedUrls.length > 0) {
      await enqueuePendingUploadUrls(db, failedUrls);
    }
  }

  // Garments CRUD
  router.get('/garments', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    for (const c of authz.closets) {
      if (c === 'sample' || c === 'husband' || c === 'wife') {
        await ensureNewSubcategoryMaterialSeeds(c);
        await ensureLuxuryStreetSeeds(c);
        await ensureUnderwearAndSocksSeeds(c);
        await ensureCyberDemoLookSeeds(c);
      }
    }

    const { category = 'all', q = '', include_wishlist = '0', status } = req.query;
    if (status !== undefined && typeof status !== 'string') {
      return res.status(400).json({
        error: '유효하지 않은 의류 상태입니다.',
        code: 'INVALID_GARMENT_STATUS',
      });
    }
    const rawStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
    const includeInactive =
      rawStatus === 'all' || String(req.query.include_inactive || '').trim() === '1';
    let requestedStatus = null;
    if (rawStatus && rawStatus !== 'all') {
      requestedStatus = normalizeGarmentStatus(rawStatus);
      if (!requestedStatus) {
        return res.status(400).json({
          error: '유효하지 않은 의류 상태입니다.',
          code: 'INVALID_GARMENT_STATUS',
        });
      }
    }
    const inSpec = buildClosetInClause(authz.closets, 'g.closet_owner');
    const normalizedStatusExpr = "COALESCE(NULLIF(LOWER(TRIM(g.status)), ''), 'active')";
    let sql = `SELECT g.*, u.display_name AS owner_display_name
               FROM garments g
               LEFT JOIN users u ON u.id = g.owner_user_id
               WHERE ${inSpec.clause}`;
    const params = [...inSpec.params];

    if (requestedStatus) {
      sql += ` AND ${normalizedStatusExpr} = ?`;
      params.push(requestedStatus);
    } else if (!includeInactive) {
      const inactivePlaceholders = INACTIVE_CLOSET_STATUSES.map(() => '?').join(', ');
      sql += ` AND ${normalizedStatusExpr} NOT IN (${inactivePlaceholders})`;
      params.push(...INACTIVE_CLOSET_STATUSES);
    }
    if (category && category !== 'all') {
      sql += ' AND g.category = ?';
      params.push(String(category));
    }
    if (q && String(q).trim()) {
      sql +=
        " AND (LOWER(g.name) LIKE ? ESCAPE '\\' OR LOWER(g.brand) LIKE ? ESCAPE '\\' OR LOWER(g.color_name) LIKE ? ESCAPE '\\' OR LOWER(g.notes) LIKE ? ESCAPE '\\')";
      const like = `%${String(q).trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY g.is_favorite DESC, g.id DESC';

    const rawDbRows = await db.prepare(sql).all(...params);
    const allowRecheckRead =
      !authz.isShared &&
      !authz.isAllCouple &&
      !authz.isWishlist &&
      authz.primaryCloset !== 'sample';
    const authenticRecheckIds = allowRecheckRead
      ? rawDbRows
          .filter(
            (row) =>
              canIncludeOwnerRecheckFields(req, row) &&
              String(row.authenticity_status || '').trim().toLowerCase() === 'authentic'
          )
          .map((row) => row.id)
      : [];
    const recheckMap =
      authenticRecheckIds.length > 0
        ? await loadAuthenticityRecheckMap(db, {
            userId: req.user.id,
            garmentIds: authenticRecheckIds,
          })
        : new Map();
    const rawRows = rawDbRows.map((dbRow) => {
      if (allowRecheckRead && canIncludeOwnerRecheckFields(req, dbRow)) {
        const recheck =
          String(dbRow.authenticity_status || '').trim().toLowerCase() === 'authentic'
            ? recheckMap.get(Number(dbRow.id)) || { status: null, notes: null }
            : { status: null, notes: null };
        return parseGarmentRow(
          {
            ...dbRow,
            authenticity_recheck_status: recheck.status,
            authenticity_recheck_notes: recheck.notes,
          },
          { includeRecheck: true }
        );
      }
      return parseGarmentRow(dbRow);
    });
    const benchmarks = await getCategoryPriceBenchmarks(db);
    let activePerks = {};
    if (req.user?.id && Number(req.user.id) > 0 && req.user?.role !== SITE_DEMO_ROLE_CODE) {
      try {
        const snap = await getProgressionSnapshot(db, req.user.id);
        activePerks = snap.activePerks || {};
      } catch {
        activePerks = {};
      }
    }
    const rows = rawRows.map((item) => ({
      ...item,
      rarity: computeGarmentInventoryGrade(item, rawRows, { benchmarks, activePerks }),
    }));

    let wishlistGarments;
    if (
      String(include_wishlist) === '1' &&
      req.userClosetAuth?.wishlistCloset &&
      !authz.isWishlist
    ) {
      const wishKey = req.userClosetAuth.wishlistCloset;
      let wishSql = `SELECT g.*, u.display_name AS owner_display_name
             FROM garments g
             LEFT JOIN users u ON u.id = g.owner_user_id
             WHERE g.closet_owner = ?`;
      const wishParams = [wishKey];
      if (!includeInactive) {
        const inactivePlaceholders = INACTIVE_CLOSET_STATUSES.map(() => '?').join(', ');
        wishSql += ` AND ${normalizedStatusExpr} NOT IN (${inactivePlaceholders})`;
        wishParams.push(...INACTIVE_CLOSET_STATUSES);
      }
      wishSql += ' ORDER BY g.is_favorite DESC, g.id DESC';
      wishlistGarments = (await db.prepare(wishSql).all(...wishParams)).map(parseGarmentRow);
    }

    res.json({
      garments: rows,
      benchmarks,
      ...(wishlistGarments !== undefined ? { wishlistGarments } : {}),
      isWishlist: Boolean(authz.isWishlist),
      isSampleDemo: Boolean(req.isSampleDemo || authz.primaryCloset === 'sample'),
    });
  });

  router.post(
    '/garments/ensure-material-seeds',
    (req, res, next) => {
      if (req.user?.role === SITE_DEMO_ROLE_CODE && !hasPermission(req.user, 'closet:write')) {
        return res.status(403).json({
          error: '사이트 데모 권한에서는 옷장 아이템을 변경할 수 없습니다.',
          code: 'PERMISSION_DENIED',
          requiredPermission: 'closet:write',
          role: req.user.role,
        });
      }
      return next();
    },
    async (req, res) => {
    const requestedCloset = req.body?.closet_owner || req.query.closet;
    const authz = resolveAuthorizedClosets(req, requestedCloset, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const targetCloset = authz.primaryCloset;
    if (targetCloset !== 'sample') {
      const writeAuthz = resolveAuthorizedClosets(req, targetCloset, { mode: 'write' });
      if (!writeAuthz.ok) {
        return res.status(writeAuthz.status).json({ error: writeAuthz.error });
      }
    }
    const isBuiltInSeedCloset =
      targetCloset === 'sample' || targetCloset === 'husband' || targetCloset === 'wife';
    const explicitSeed = Boolean(req.body?.explicitSeed);

    const inactivePlaceholders = INACTIVE_CLOSET_STATUSES.map(() => '?').join(', ');
    const normalizedStatusExpr = "COALESCE(NULLIF(LOWER(TRIM(status)), ''), 'active')";
    if (!isBuiltInSeedCloset && !explicitSeed) {
      const rows = (
        await db
          .prepare(
            `SELECT * FROM garments WHERE closet_owner = ? AND ${normalizedStatusExpr} NOT IN (${inactivePlaceholders}) ORDER BY is_favorite DESC, id DESC`
          )
          .all(targetCloset, ...INACTIVE_CLOSET_STATUSES)
      ).map(parseGarmentRow);
      return res.json({
        ok: true,
        inserted: 0,
        insertedCount: 0,
        skippedPersonalCloset: true,
        garments: rows,
      });
    }

    let insertedCount = 0;
    const runSeedInserts = async () =>
      (await ensureNewSubcategoryMaterialSeeds(targetCloset)) +
      (await ensureLuxuryStreetSeeds(targetCloset)) +
      (await ensureUnderwearAndSocksSeeds(targetCloset)) +
      (isBuiltInSeedCloset ? await ensureCyberDemoLookSeeds(targetCloset) : 0);
    if (targetCloset === 'sample') {
      insertedCount = await runSeedInserts();
    } else {
      try {
        insertedCount = await withClosetWrite(
          db,
          buildClosetWriteOptions(req, targetCloset, 'editor'),
          runSeedInserts
        );
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          return res.status(403).json({ error: err.message, code: err.code });
        }
        throw err;
      }
    }
    const rows = (
      await db
        .prepare(
          `SELECT * FROM garments WHERE closet_owner = ? AND ${normalizedStatusExpr} NOT IN (${inactivePlaceholders}) ORDER BY is_favorite DESC, id DESC`
        )
        .all(targetCloset, ...INACTIVE_CLOSET_STATUSES)
    ).map(parseGarmentRow);
    res.json({ ok: true, inserted: insertedCount, insertedCount, garments: rows });
  });

  async function checkGarmentClosetRead(req, closetKey) {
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

  async function checkGarmentCreateReplayAccess({ req, body }) {
    const storedCloset =
      typeof body?.garment?.closet_owner === 'string' ? body.garment.closet_owner.trim() : '';
    const garmentId = Number(body?.garment?.id);
    if (storedCloset) {
      const storedCheck = await checkGarmentClosetRead(req, storedCloset);
      if (!storedCheck.allowed) return storedCheck;
    }
    if (!Number.isSafeInteger(garmentId) || garmentId <= 0) {
      return {
        allowed: false,
        status: 403,
        body: { error: '다른 사용자의 옷장에는 접근할 수 없습니다.' },
      };
    }
    const row = await db.prepare('SELECT id, closet_owner FROM garments WHERE id = ?').get(garmentId);
    if (!row) {
      return {
        allowed: false,
        status: 404,
        body: { error: '아이템을 찾을 수 없습니다.' },
      };
    }
    return checkGarmentClosetRead(req, String(row.closet_owner || ''));
  }

  router.post(
    '/garments',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    createIdempotencyMiddleware(db, 'POST /garments', {
      checkReplayAccess: checkGarmentCreateReplayAccess,
    }),
    async (req, res) => {
    const writeRate = checkRateLimit(
      `garmentwrite:${req.user?.id || req.ip || 'local'}`,
      MAX_GARMENT_WRITES_PER_WINDOW
    );
    if (!writeRate.allowed) {
      return res.status(429).json({
        error: `아이템 등록 요청이 너무 많습니다. ${writeRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: writeRate.retryAfterSec,
      });
    }
    const order = isMultiAddEnabled() && req.body?.ownership_proof_method === 'order_screenshot'
      ? orderScreenshotMeta(req.body)
      : null;
    const {
      closet_owner = req.user.defaultCloset,
      name,
      category = '',
      subcategory = '',
      color_name = '',
      color_hex = '',
      seasons = [],
      min_temp = 8,
      max_temp = 20,
      water_resistant = false,
      formality = 'smart',
      brand = '',
      size = '',
      price = 0,
      wear_count = 0,
      status = 'active',
      fabric = '',
      fit = '',
      texture_feel = '',
      material_composition = '',
      thickness = 'medium',
      style_mood = 'minimal',
      purchase_date = '',
      purchase_store = '',
      product_code = '',
      care_tip = '',
      fit_note = '',
      garment_details = {},
      official_source_url = '',
      cutout_source = 'local',
      ownership_scope = 'personal',
      wishlist_url = '',
      wishlist_priority = 'medium',
      slot_key,
      base_glb,
      physics_preset,
      custom_texture,
      image_data,
      image_url,
      back_image_data,
      back_image_url,
      original_front_data,
      original_front_url,
      official_lookup_token = '',
      captureProofToken = '',
      receipt_image_data = '',
      receiptImageData = '',
      uploadSource = '',
      notes = '',
      memo,
    } = order ? {
      ...req.body,
      name: cleanOrderText(req.body.name),
      brand: cleanOrderText(req.body.brand),
      size: cleanOrderText(req.body.size),
      color_name: cleanOrderText(req.body.color_name),
      subcategory: cleanOrderText(req.body.subcategory),
      price: order.price?.currency === 'KRW' ? order.price.amount : 0,
      purchase_store: order.shop || '',
      purchase_date: order.purchase_date || '',
    } : req.body || {};

    const normalizedUploadSource = String(uploadSource || '').trim().toLowerCase();
    if (normalizedUploadSource === 'gallery') {
      return res.status(403).json({
        ok: false,
        code: 'GALLERY_UPLOAD_FORBIDDEN',
        error: '단건 등록에서는 갤러리 업로드를 지원하지 않습니다. 라이브 카메라로 촬영하거나 일괄 등록(기존 사진)을 이용해 주세요.',
      });
    }

    let officialAuthData = null;
    if (official_lookup_token && String(official_lookup_token).trim()) {
      const resolvedSnap = resolveOfficialSnapshotForUser(
        String(official_lookup_token).trim(),
        req.user?.id
      );
      if (!resolvedSnap) {
        return res.status(400).json({
          error: '공식 조회 세션이 만료되었어요. 택이나 링크를 다시 조회해 주세요.',
          code: 'OFFICIAL_TOKEN_EXPIRED',
        });
      }
      try {
        officialAuthData = buildAuthoritativeOfficialGarmentData(resolvedSnap, size, {
          sizeSource: req.body?.size_source,
        });
      } catch (err) {
        return res.status(Number(err?.status) || 400).json({
          error: err?.message || '사이즈를 선택해 주세요.',
        });
      }
    }

    const explicitSaveTarget = String(req.body?.save_target || '').trim().toLowerCase();
    // Official acquisitions default to the user's private wishlist closet ('사고 싶은 옷').
    // Direct save into an owned closet (`save_target='closet'`) requires either live camera proof (`captureProofToken`)
    // or purchase receipt proof (`receipt_image_data`).
    const requestedClosetTarget =
      officialAuthData && explicitSaveTarget !== 'closet' && req.userClosetAuth?.wishlistCloset
        ? req.userClosetAuth.wishlistCloset
        : closet_owner || req.userClosetAuth?.personalCloset || 'sample';

    const authz = resolveAuthorizedClosets(req, requestedClosetTarget, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const targetCloset = authz.primaryCloset;
    const targetIsWishlist = isWishlistClosetKey(targetCloset);

    const trimmedProofToken = String(captureProofToken || '').trim();
    const rawReceiptData = String(receipt_image_data || receiptImageData || '').trim();
    if (order && (rawReceiptData || trimmedProofToken || normalizedUploadSource === 'live_camera')) {
      return res.status(400).json({ ok: false, code: 'CONFLICTING_OWNERSHIP_PROOF' });
    }
    let possessionVerified = 0;
    let possessionProofId = null;
    let possessionVerifiedAt = null;
    let ownershipProofMethod = order?.kind ??
      (!targetIsWishlist && normalizedUploadSource === 'batch_existing_photo' ? 'batch_existing_photo' : 'none');
    let savedReceiptUrl = null;
    let receiptVerifiedAt = null;
    let receiptCheck = null;
    let receiptConsentMissing = false;
    let receiptMeta = order || {};
    let receiptExtractedStore = '';
    let receiptExtractedDate = '';
    let pendingProof = null;
    /** @type {string[]} */
    const newlyUploadedUrls = [];

    // Enforce ownership proof when saving an official-lookup garment directly to an owned closet
    if (officialAuthData && !targetIsWishlist && !trimmedProofToken && !rawReceiptData) {
      return res.status(403).json({
        ok: false,
        code: 'OWNERSHIP_PROOF_REQUIRED',
        error:
          '공식 상품 정보로 내 옷장에 바로 저장하려면 라이브 카메라 실물 촬영 또는 구매 영수증 등록이 필요합니다. 아직 구매 전이라면 위시리스트에 담아 주세요.',
      });
    }

    if (trimmedProofToken || normalizedUploadSource === 'live_camera') {
      const proofSourceDataUrl =
        typeof original_front_data === 'string' && original_front_data.startsWith('data:image/')
          ? original_front_data
          : typeof image_data === 'string' && image_data.startsWith('data:image/')
            ? image_data
            : '';
      const decodedProofFrame = decodeImageDataUrl(proofSourceDataUrl);
      if (!decodedProofFrame) {
        return res.status(422).json({
          ok: false,
          code: 'POSSESSION_PROOF_IMAGE_REQUIRED',
          error: '실물 인증 등록에는 라이브 카메라로 촬영한 원본 이미지가 필요합니다.',
        });
      }
      const expectedImageSha256 = computeBufferSha256(decodedProofFrame.buffer);
      const proof = await verifyAndConsumePossessionProof(db, {
        token: trimmedProofToken,
        userId: req.user.id,
        expectedPurpose: 'closet_register',
        expectedImageSha256,
        consume: false,
      });
      if (!proof.ok) {
        return res.status(proof.status || 422).json(proof);
      }
      pendingProof = {
        token: trimmedProofToken,
        expectedImageSha256,
      };
      possessionVerified = 1;
      possessionProofId = proof.challengeId;
      possessionVerifiedAt = new Date().toISOString();
      ownershipProofMethod = 'live_camera';
    }

    const resolvedOwnerUserId = Number(req.user.id) > 0 ? Number(req.user.id) : null;
    const resolvedOwnershipScope = targetIsWishlist
      ? 'personal'
      : normalizeOwnershipScope(ownership_scope, 'personal');

    const finalName = officialAuthData ? officialAuthData.name : name;
    const finalBrand = officialAuthData ? officialAuthData.brand : brand;
    const finalSize = officialAuthData ? officialAuthData.size : size;
    const finalCategoryInput = officialAuthData ? officialAuthData.category : category;
    const finalSubcategoryInput = officialAuthData ? officialAuthData.subcategory : subcategory;
    const finalColorName = officialAuthData ? officialAuthData.color_name : color_name;
    const finalColorHex = officialAuthData ? officialAuthData.color_hex : color_hex;
    const finalSeasons = officialAuthData ? officialAuthData.seasons : seasons;
    const finalMinTemp = officialAuthData ? officialAuthData.min_temp : min_temp;
    const finalMaxTemp = officialAuthData ? officialAuthData.max_temp : max_temp;
    const finalWaterResistant = officialAuthData ? officialAuthData.water_resistant : water_resistant;
    const finalFormality = officialAuthData ? officialAuthData.formality : formality;
    const finalFabric = officialAuthData ? officialAuthData.fabric : fabric;
    const finalFit = officialAuthData ? officialAuthData.fit : fit;
    const finalTextureFeel = officialAuthData ? officialAuthData.texture_feel : texture_feel;
    const finalComposition = officialAuthData
      ? officialAuthData.material_composition
      : material_composition;
    const finalThickness = officialAuthData ? officialAuthData.thickness : thickness;
    const finalStyleMood = officialAuthData ? officialAuthData.style_mood : style_mood;
    const finalProductCode = officialAuthData ? officialAuthData.product_code : product_code;
    const finalCareTip = officialAuthData ? officialAuthData.care_tip : care_tip;
    const finalOfficialSourceUrl = officialAuthData
      ? officialAuthData.official_source_url
      : official_source_url;
    const finalCutoutSource = officialAuthData ? officialAuthData.cutout_source : cutout_source;
    const finalDetailsInput = officialAuthData ? officialAuthData.garment_details : garment_details;
    const finalAcquisitionType = officialAuthData ? officialAuthData.acquisition_type : 'existing';
    const finalOfficialLocked =
      officialAuthData && Number(officialAuthData.official_locked || 0) === 1 ? 1 : 0;
    const finalLockedFieldsJson =
      officialAuthData &&
      finalOfficialLocked === 1 &&
      Array.isArray(officialAuthData.locked_fields)
        ? JSON.stringify(officialAuthData.locked_fields)
        : null;
    const finalBarcode = officialAuthData ? officialAuthData.barcode : '';
    const finalOfficialMeasurementsJson = officialAuthData
      ? officialAuthData.official_measurements_json
      : '{}';
    const finalPrice =
      officialAuthData &&
      (price === undefined ||
        price === null ||
        price === '' ||
        (typeof price !== 'boolean' && !Array.isArray(price) && Number(price) <= 0))
        ? officialAuthData.price
        : price;

    const resolvedWishlistUrl = sanitizeSafeHttpsUrl(
      wishlist_url || (officialAuthData ? officialAuthData.official_source_url : '')
    );
    const resolvedWishlistPriority = normalizeWishlistPriority(wishlist_priority, 'medium');
    let resolvedStatus = 'active';
    if (targetIsWishlist) {
      resolvedStatus = 'wishlist';
    } else {
      const normalizedStatus = normalizeGarmentStatus(status);
      if (!normalizedStatus || normalizedStatus === 'wishlist') {
        return res.status(400).json({
          error: '유효하지 않은 의류 상태입니다.',
          code: 'INVALID_GARMENT_STATUS',
        });
      }
      resolvedStatus = normalizedStatus;
    }

    if (typeof finalName !== 'string' || !finalName.trim()) {
      return res.status(400).json({ error: '옷 이름을 입력해 주세요.' });
    }

    if (typeof finalCategoryInput !== 'string' || !finalCategoryInput.trim()) {
      return res.status(400).json({
        error: '카테고리를 선택해 주세요.',
        errorEn: 'Please select a category.',
        code: 'CATEGORY_REQUIRED',
      });
    }
    const resolvedCategory = finalCategoryInput.trim();
    const resolvedSubcategory = String(finalSubcategoryInput ?? '').trim();

    const rawNotesInput = memo !== undefined ? memo : notes;
    if (rawNotesInput !== null && rawNotesInput !== undefined && typeof rawNotesInput !== 'string') {
      return res.status(400).json({ error: '메모는 문자열이어야 합니다.' });
    }
    const resolvedNotes =
      typeof rawNotesInput === 'string' ? rawNotesInput.trim().slice(0, 500) : '';

    const isBlankValue = (v) => v === null || (typeof v === 'string' && !v.trim());
    // An empty answer from the photo analysis is not 0 degrees: keep the usual default.
    const tempOr = (v, fallback) =>
      v === null || typeof v === 'boolean' || Array.isArray(v) || !String(v ?? '').trim() || !Number.isFinite(Number(v))
        ? fallback
        : Number(v);
    const resolvedMinTemp = tempOr(finalMinTemp, 8);
    const resolvedMaxTemp = tempOr(finalMaxTemp, 20);
    const parsedPrice = isBlankValue(finalPrice) ? 0 : Number(finalPrice);
    if (
      typeof finalPrice === 'boolean' ||
      Array.isArray(finalPrice) ||
      !Number.isFinite(parsedPrice)
    ) {
      return res.status(400).json({ error: '가격은 유한한 숫자여야 합니다.' });
    }
    const normalizedPrice = Math.max(0, parsedPrice);

    const parsedWearCount = isBlankValue(wear_count) ? 0 : Number(wear_count);
    if (
      typeof wear_count === 'boolean' ||
      Array.isArray(wear_count) ||
      !Number.isFinite(parsedWearCount) ||
      !Number.isInteger(parsedWearCount)
    ) {
      return res.status(400).json({ error: '착용 횟수는 정수여야 합니다.' });
    }
    const prepared = await prepareGarmentDetails(finalDetailsInput);
    if (!prepared.ok) return res.status(prepared.status).json({ error: prepared.error });
    const normalizedWearCount = targetIsWishlist ? 0 : Math.max(0, parsedWearCount);

    let committed = false;
    let txResult;
    const idempotencyCtx = /** @type {any} */ (req).idempotency || null;
    try {
      if (!pendingProof && rawReceiptData && !targetIsWishlist) {
        const receiptOutcome = await validateAndInspectReceipt({
          receiptImageData: rawReceiptData,
          purchaseStore: purchase_store,
          purchaseDate: purchase_date,
          db,
          userId: req.user?.id,
        });
        if (!receiptOutcome.ok) {
          return res.status(receiptOutcome.status || 400).json(receiptOutcome);
        }
        const receiptUpload = await saveDataUrlImage(rawReceiptData, targetCloset, '');
        if (!receiptUpload.ok || !receiptUpload.url) {
          return res
            .status(receiptUpload.status || 400)
            .json({ error: receiptUpload.error || '영수증 이미지를 저장하지 못했습니다.' });
        }
        savedReceiptUrl = receiptUpload.url;
        if (rawReceiptData.startsWith('data:') && savedReceiptUrl.startsWith('/uploads/')) {
          newlyUploadedUrls.push(savedReceiptUrl);
        }
        const receiptVerified =
          receiptOutcome.meta?.inspectionMode === 'gemini_vision' &&
          receiptOutcome.meta?.receiptVerified === true;
        receiptCheck = receiptVerified ? 'checked' : 'not_checked';
        receiptVerifiedAt = receiptVerified ? new Date().toISOString() : null;
        receiptMeta = receiptOutcome.meta || {};
        receiptConsentMissing = receiptOutcome.meta?.inspectionMode === 'consent_missing';
        receiptExtractedStore = receiptOutcome.purchaseStore || '';
        receiptExtractedDate = receiptOutcome.purchaseDate || '';
        if (receiptVerified) {
          ownershipProofMethod = 'receipt';
        }
      }

      const finalPurchaseStore =
        String(purchase_store || '').trim() ||
        receiptExtractedStore ||
        (officialAuthData ? officialAuthData.purchase_store : '');
      const finalPurchaseDate = String(purchase_date || '').trim() || receiptExtractedDate;

      const isOfficialOrSuggestion = Boolean(
        officialAuthData ||
          req.body?.unconfirmed_suggestion === true ||
          ((explicitSaveTarget === 'wishlist' || Boolean(String(official_source_url || '').trim())) &&
            !image_data &&
            !image_url)
      );
      const fallbackSeed = isOfficialOrSuggestion
        ? ''
        : getStudioSeedImageForGarment(resolvedCategory, resolvedSubcategory);
      const frontSourceInput = officialAuthData
        ? officialAuthData.front_image_data || ''
        : image_data || image_url;
      const uploadRes = await saveDataUrlImage(frontSourceInput, targetCloset, fallbackSeed);
      if (!uploadRes.ok) {
        await cleanupNewUploads(newlyUploadedUrls);
        return res.status(uploadRes.status).json({ error: uploadRes.error });
      }
      const savedUrl = uploadRes.url;
      if (
        typeof frontSourceInput === 'string' &&
        frontSourceInput.trim().startsWith('data:') &&
        savedUrl.startsWith('/uploads/')
      ) {
        newlyUploadedUrls.push(savedUrl);
      }

      let savedBackUrl = null;
      const backSourceInput = officialAuthData
        ? officialAuthData.back_image_data || ''
        : back_image_data || back_image_url;
      if (backSourceInput) {
        const backUploadRes = await saveDataUrlImage(backSourceInput, targetCloset, '');
        if (!backUploadRes.ok) {
          await cleanupNewUploads(newlyUploadedUrls);
          return res.status(backUploadRes.status).json({ error: backUploadRes.error });
        }
        savedBackUrl = backUploadRes.url || null;
        if (
          typeof backSourceInput === 'string' &&
          backSourceInput.trim().startsWith('data:') &&
          savedBackUrl &&
          savedBackUrl.startsWith('/uploads/')
        ) {
          newlyUploadedUrls.push(savedBackUrl);
        }
      }

      let savedOriginalFrontUrl = null;
      const origSourceInput = original_front_data || original_front_url;
      if ((possessionVerified === 1 || !officialAuthData) && origSourceInput) {
        const origRes = await saveDataUrlImage(origSourceInput, targetCloset, '');
        if (!origRes.ok) {
          await cleanupNewUploads(newlyUploadedUrls);
          return res.status(origRes.status).json({ error: origRes.error });
        }
        savedOriginalFrontUrl = origRes.url || null;
        if (
          typeof origSourceInput === 'string' &&
          origSourceInput.trim().startsWith('data:') &&
          savedOriginalFrontUrl &&
          savedOriginalFrontUrl.startsWith('/uploads/')
        ) {
          newlyUploadedUrls.push(savedOriginalFrontUrl);
        }
      }

      const spec = resolveManifestSlotAndGlb(resolvedCategory, resolvedSubcategory);
      const isCustomTex =
        custom_texture !== undefined
          ? Boolean(custom_texture)
          : savedUrl.startsWith('/uploads/');

      const bagSpec = inferBagCarrySpec({
        name: finalName,
        category: resolvedCategory,
        subcategory: resolvedSubcategory,
        notes: resolvedNotes,
        has_strap: req.body?.has_strap,
        bag_carry_style: req.body?.bag_carry_style,
      });
      const cleanDetails = sanitizeGarmentDetailsInput(prepared.details);
      // custom_rune_note is server-gated via PATCH /api/authenticity/garments/:garmentId/inscription (Archivist T4)
      const cleanRuneNote = '';

      const benchmarks = await getCategoryPriceBenchmarks(db);
      const existingClosetRows = await db
        .prepare('SELECT id, brand, category, subcategory, price, wear_count, possession_verified, authenticity_status FROM garments WHERE closet_owner = ?')
        .all(targetCloset);
      const initialGrade = computeGarmentInventoryGrade(
        {
          brand: String(finalBrand || '').trim(),
          category: resolvedCategory,
          subcategory: resolvedSubcategory,
          price: normalizedPrice,
          wear_count: normalizedWearCount,
          possession_verified: possessionVerified,
          authenticity_status: 'none',
          custom_rune_note: cleanRuneNote,
        },
        existingClosetRows,
        { benchmarks }
      );

      txResult = await withClosetWrite(
        db,
        buildClosetWriteOptions(req, targetCloset, 'editor'),
        async (txDb) => {
          const conn = txDb || db;
          if (pendingProof) {
            const consumedProof = await verifyAndConsumePossessionProof(conn, {
              token: pendingProof.token,
              userId: req.user.id,
              expectedPurpose: 'closet_register',
              expectedImageSha256: pendingProof.expectedImageSha256,
            });
            if (!consumedProof.ok) {
              return { proofError: consumedProof };
            }
            possessionProofId = consumedProof.challengeId;
            possessionVerifiedAt = consumedProof.consumedAt || possessionVerifiedAt;
          }

          if (
            !(await areUploadsUsableInCloset(
              conn,
              targetCloset,
              [savedUrl, savedBackUrl, savedOriginalFrontUrl, savedReceiptUrl].filter(
                (url) => !newlyUploadedUrls.includes(url)
              )
            ))
          ) {
            throw createClosetAccessRevokedError('다른 사용자의 업로드 이미지를 참조할 수 없습니다.');
          }

          const result = await conn
            .prepare(`
              INSERT INTO garments (
                closet_owner, name, category, subcategory, color_name, color_hex,
                seasons, min_temp, max_temp, water_resistant, formality,
                brand, size, price, wear_count, status, image_url, notes,
                fabric, slot_key, base_glb, physics_preset, custom_texture,
                has_strap, bag_carry_style,
                back_image_url, original_front_url, fit, texture_feel, material_composition,
                thickness, style_mood, purchase_date, purchase_store, product_code,
                care_tip, fit_note, garment_details_json, official_source_url, cutout_source,
                owner_user_id, ownership_scope, source_closet_key, wishlist_url, wishlist_priority,
                acquisition_type, official_locked, barcode, official_measurements_json, locked_fields_json,
                possession_verified, possession_proof_id, possession_verified_at,
                ownership_proof_method, receipt_image_url, receipt_verified_at, receipt_meta_json,
                inventory_grade, custom_rune_note
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `)
            .run(
              targetCloset,
              finalName.trim().slice(0, 120),
              resolvedCategory,
              resolvedSubcategory,
              String(finalColorName ?? '').trim().slice(0, 32),
              String(finalColorHex ?? '').trim().slice(0, 16),
              JSON.stringify(Array.isArray(finalSeasons) ? finalSeasons : []),
              resolvedMinTemp,
              resolvedMaxTemp,
              finalWaterResistant ? 1 : 0,
              String(finalFormality || 'smart').trim().slice(0, 24),
              String(finalBrand || '').trim().slice(0, 80),
              String(finalSize || '').trim().slice(0, 32),
              normalizedPrice,
              normalizedWearCount,
              resolvedStatus,
              savedUrl,
              resolvedNotes,
              String(finalFabric ?? '').trim().slice(0, 48),
              slot_key || spec.slotKey,
              base_glb || spec.baseGlb,
              physics_preset || spec.physicsPreset,
              isCustomTex ? 1 : 0,
              bagSpec.isBag ? (bagSpec.has_strap ? 1 : 0) : null,
              bagSpec.isBag ? bagSpec.bag_carry_style : null,
              savedBackUrl,
              savedOriginalFrontUrl,
              String(finalFit || '').trim().slice(0, 32),
              String(finalTextureFeel || '').trim().slice(0, 32),
              String(finalComposition || '').trim().slice(0, 140),
              String(finalThickness || 'medium').trim().slice(0, 24),
              String(finalStyleMood || 'minimal').trim().slice(0, 32),
              String(finalPurchaseDate || '').trim().slice(0, 20),
              String(finalPurchaseStore || '').trim().slice(0, 80),
              String(finalProductCode || '').trim().slice(0, 64),
              String(finalCareTip || '').trim().slice(0, 240),
              String(fit_note || '').trim().slice(0, 300),
              JSON.stringify(cleanDetails),
              sanitizeSafeHttpsUrl(finalOfficialSourceUrl),
              String(finalCutoutSource || 'local').trim().slice(0, 32),
              resolvedOwnerUserId,
              resolvedOwnershipScope,
              req.user.defaultCloset || targetCloset,
              resolvedWishlistUrl,
              resolvedWishlistPriority,
              finalAcquisitionType,
              finalOfficialLocked,
              finalBarcode,
              finalOfficialMeasurementsJson,
              finalLockedFieldsJson,
              possessionVerified,
              possessionProofId,
              possessionVerifiedAt,
              ownershipProofMethod,
              savedReceiptUrl,
              receiptVerifiedAt,
              JSON.stringify(receiptMeta),
              initialGrade.tier,
              cleanRuneNote
            );

          const created = await conn
            .prepare(
              `SELECT g.*, u.display_name AS owner_display_name
               FROM garments g
               LEFT JOIN users u ON u.id = g.owner_user_id
               WHERE g.id = ?`
            )
            .get(result.lastInsertRowid);
          if (!created) {
            throw new Error('Failed to load newly inserted garment');
          }

          const parsedCreated = parseGarmentRow(created);
          const responseBody = {
            garment: { ...parsedCreated, rarity: initialGrade },
            rarity: initialGrade,
            xpAwards: [],
            ...(receiptCheck ? { receiptCheck } : {}),
            ...(receiptConsentMissing
              ? {
                  inspectionMode: 'consent_missing',
                  aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
                }
              : {}),
          };

          if (idempotencyCtx) {
            await persistIdempotentResponseInTx(conn, {
              userId: idempotencyCtx.userId,
              mutationId: idempotencyCtx.mutationId,
              reservationToken: idempotencyCtx.reservationToken,
              requestHash: idempotencyCtx.requestHash,
              statusCode: 201,
              body: responseBody,
            });
          }

          return {
            insertedId: Number(result.lastInsertRowid),
            responseBody,
          };
        }
      );

      if (txResult?.proofError) {
        await cleanupNewUploads(newlyUploadedUrls);
        return res.status(txResult.proofError.status || 422).json(txResult.proofError);
      }
      committed = true;
    } catch (err) {
      if (!committed) {
        await cleanupNewUploads(newlyUploadedUrls);
      }
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({
          error: err.message,
          code: err.code,
        });
      }
      if (err?.code === 'IDEMPOTENCY_COMMIT_FAILED') {
        if (idempotencyCtx) idempotencyCtx.preserveReservation = true;
        return res.status(409).json({
          ok: false,
          code: 'IDEMPOTENCY_IN_PROGRESS',
          error: '동일한 요청을 처리 중입니다. 잠시 후 다시 확인해 주세요.',
          errorEn: 'This request is already being processed. Please try again shortly.',
        });
      }
      throw err;
    }

    if (idempotencyCtx) {
      idempotencyCtx.persistedInTx = true;
    }

    const xpAwards = [];
    if (!targetIsWishlist && Number(req.user?.id) > 0 && req.user?.role !== SITE_DEMO_ROLE_CODE) {
      try {
        xpAwards.push(
          await awardProgressionXp(db, {
            userId: req.user.id,
            actionType: 'garment_register',
            eventKey: `garment_register:${req.user.id}:${txResult.insertedId}`,
            meta: { garmentId: txResult.insertedId },
          })
        );
        if (possessionVerified === 1) {
          xpAwards.push(
            await awardProgressionXp(db, {
              userId: req.user.id,
              actionType: 'possession_verify',
              eventKey: `possession_verify:${req.user.id}:${txResult.insertedId}`,
              meta: { garmentId: txResult.insertedId, source: 'live_camera_register' },
            })
          );
        }
      } catch {
        // Progression XP is non-blocking for garment persistence
      }
    }

    txResult.responseBody.xpAwards = xpAwards;
    res.status(201).json(txResult.responseBody);
  });
}
