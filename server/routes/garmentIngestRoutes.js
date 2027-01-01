/**
 * server/routes/garmentIngestRoutes.js
 * ---------------------------------------------------------------------------
 * Garment ingest endpoints (sample import, vision/tag/web lookup, URL/screenshot ingest).
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: EDITABLE domain router (scripts/cbt-approved-dev-runner.mjs).
 */

import crypto from 'node:crypto';
import { resolveManifestSlotAndGlb } from '../../src/shared/garmentTaxonomy.js';
import {
  MAX_AI_QUOTA_REQUEST_ID_LEN,
  formatVisionQuotaExceededPayload,
  normalizeAiQuotaRequestId,
  finishVisionStartAnswer,
  releaseAiQuotaSlot,
  reserveAiQuotaSlot,
  settleAiQuotaSlot,
} from '../aiQuotaService.js';
import { resolveEffectiveSubscription } from '../billingService.js';
import {
  resolveQuotaTierForUser,
  resolveQuotaUserIdForUser,
} from '../onboardingDemoAccount.js';
import {
  buildClosetWriteOptions,
  createClosetAccessRevokedError,
  isClosetAccessRevokedError,
  isWishlistClosetKey,
  withClosetWrite,
} from '../closetService.js';
import { SITE_DEMO_ROLE_CODE, storedUserHasPermission } from '../rbac.js';
import {
  AI_CONSENT_REQUIRED_STATUS,
  buildAiConsentRequiredBody,
  hasLiveAiProcessingConsent,
} from '../aiProcessingConsent.js';
import db from '../db.js';
import { analyzeShoppingCandidate } from '../engine.js';
import {
  GARMENT_VISION_TIMEOUT_MS,
  analyzeGarmentPhotos,
  generateStudioCutoutImage,
  lookupOfficialGarmentOnWeb,
} from '../garmentVisionService.js';
import {
  ingestOnlineProductUrl,
  ingestOnlineScreenshots,
  inspectGarmentTagAndLookup,
} from '../officialAcquisitionService.js';

function buildVisionReservationRequestId(requestId, { frontImage, backImage, tagImages }) {
  if (!requestId) return null;
  const tags = Array.isArray(tagImages)
    ? tagImages.map((item) => (typeof item === 'string' ? item : ''))
    : [];
  const digest = crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        requestId,
        typeof frontImage === 'string' ? frontImage : '',
        typeof backImage === 'string' ? backImage : '',
        tags,
      ])
    )
    .digest('hex');
  return digest.slice(0, MAX_AI_QUOTA_REQUEST_ID_LEN);
}

function toSafeIngestErrorMessage(err, status, fallback) {
  return status >= 400 &&
    status < 500 &&
    err?.clientSafe === true &&
    typeof err?.message === 'string' &&
    err.message.trim()
    ? err.message
    : fallback;
}

export function buildSnapshotDuplicateCandidate(snapshot) {
  const category = String(snapshot?.category || '').trim();
  if (!category) return null;
  return {
    name: snapshot.official_name || '',
    category,
    subcategory: String(snapshot.subcategory || '').trim(),
    color_name: snapshot.color_name || '',
    color_hex: snapshot.color_hex || '',
    price: Number(snapshot.retail_price_krw || 0),
  };
}

/**
 * Re-checks the member's live closet access and read permission in the database right before
 * querying garments for duplicate comparison, so a member removed or stripped of closet:read_own
 * during the AI lookup never receives items from that closet and never silently falls back to
 * their personal closet.
 */
export async function evaluateSnapshotDuplicatesWithLiveAccess({
  dbConn,
  req,
  snapshot,
  targetClosetRaw = '',
  resolveAuthorizedClosets,
  parseGarmentRow,
}) {
  if (!snapshot) {
    return { duplicateCheck: null, compared: false, reason: 'no_snapshot' };
  }
  const candidate = buildSnapshotDuplicateCandidate(snapshot);
  if (!candidate) {
    return { duplicateCheck: null, compared: false, reason: 'missing_category' };
  }
  const explicitRequested = String(
    targetClosetRaw || req?.body?.closet_owner || req?.body?.target_closet || ''
  ).trim();
  const requestedRaw =
    explicitRequested ||
    req?.userClosetAuth?.personalCloset ||
    req?.user?.defaultCloset ||
    '';
  if (!requestedRaw) {
    return { duplicateCheck: null, compared: false, reason: 'no_target_closet' };
  }
  if (requestedRaw === 'all' || isWishlistClosetKey(requestedRaw)) {
    return { duplicateCheck: null, compared: false, reason: 'not_comparable' };
  }

  const requestedAuthz = resolveAuthorizedClosets(req, requestedRaw, { mode: 'read' });
  if (!requestedAuthz?.ok) {
    return { duplicateCheck: null, compared: false, reason: 'closet_access_revoked' };
  }
  const targetClosetKey = requestedAuthz.primaryCloset || requestedAuthz.closets?.[0] || '';
  if (!targetClosetKey || targetClosetKey === 'all' || isWishlistClosetKey(targetClosetKey)) {
    return { duplicateCheck: null, compared: false, reason: 'not_comparable' };
  }

  try {
    const ownedRows = await withClosetWrite(
      dbConn,
      buildClosetWriteOptions(req, targetClosetKey, 'viewer', { skipMembershipCheck: false }),
      async (conn) => {
        if (targetClosetKey !== 'sample') {
          const userId = Number(req?.userRow?.id ?? req?.user?.id);
          const freshUserRow =
            Number.isInteger(userId) && userId > 0
              ? await conn.prepare('SELECT id, role FROM users WHERE id = ?').get(userId)
              : null;
          if (
            !freshUserRow ||
            freshUserRow.role === SITE_DEMO_ROLE_CODE ||
            !(await storedUserHasPermission(conn, freshUserRow, 'closet:read_own'))
          ) {
            throw createClosetAccessRevokedError();
          }
        }
        return conn
          .prepare(
            "SELECT * FROM garments WHERE closet_owner = ? AND COALESCE(NULLIF(LOWER(TRIM(status)), ''), 'active') = 'active'"
          )
          .all(targetClosetKey);
      }
    );
    const ownedItems = (Array.isArray(ownedRows) ? ownedRows : []).map(parseGarmentRow);
    const analysis = analyzeShoppingCandidate(candidate, ownedItems, []);
    const similarItemsRaw = Array.isArray(analysis.similarItems)
      ? analysis.similarItems
      : Array.isArray(analysis.similar_items)
        ? analysis.similar_items
        : [];
    return {
      compared: true,
      duplicateCheck: {
        verdict: analysis.verdict,
        similar_count: Number(analysis.similarCount ?? analysis.similar_count ?? similarItemsRaw.length ?? 0),
        max_similarity: Number(analysis.maxSimilarity ?? analysis.max_similarity ?? 0),
        similar_items: similarItemsRaw.slice(0, 3).map((item) => ({
          id: item.id,
          name: item.name,
          brand: item.brand || '',
          color_name: item.color_name || '',
          color_hex: item.color_hex || '',
          similarity: item.similarity,
        })),
      },
    };
  } catch (err) {
    if (isClosetAccessRevokedError(err)) {
      return { duplicateCheck: null, compared: false, reason: 'closet_access_revoked' };
    }
    return { duplicateCheck: null, compared: false, reason: 'unavailable' };
  }
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerGarmentIngestRoutes(router, deps) {
  const {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    SAMPLE_CAPSULE_CATALOG,
    LEGACY_SAMPLE_KEY_ALIASES,
    parseGarmentRow,
    checkRateLimit,
    MAX_GARMENT_WRITES_PER_WINDOW,
    db: injectedDb,
    analyzeGarmentPhotosImpl = analyzeGarmentPhotos,
    visionTimeoutMs = GARMENT_VISION_TIMEOUT_MS,
  } = deps;
  const targetDb = injectedDb || db;

  const requireLiveAiConsent = async (req, res, next) => {
    if (!(await hasLiveAiProcessingConsent(targetDb, req.user?.id))) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
    }
    return next();
  };

  // Selective Sample Import into Authorized Closet (Requirement 8.a)
  router.post(
    '/garments/import-samples',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    requirePermission('btn:closet:sample_import'),
    async (req, res) => {
    const requestedCloset = req.body?.closet_owner || req.user.defaultCloset;
    const authz = resolveAuthorizedClosets(req, requestedCloset, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const closetOwner = authz.primaryCloset;

    const requestedKeys = Array.isArray(req.body?.sample_keys) ? req.body.sample_keys : [];
    const normalizedKeySet = new Set(
      requestedKeys.map((k) => LEGACY_SAMPLE_KEY_ALIASES[String(k)] || String(k))
    );
    const selected =
      normalizedKeySet.size > 0
        ? SAMPLE_CAPSULE_CATALOG.filter((s) => normalizedKeySet.has(s.key))
        : SAMPLE_CAPSULE_CATALOG;

    let imported;
    try {
      imported = await withClosetWrite(
        db,
        buildClosetWriteOptions(req, closetOwner, 'editor'),
        async (txDb) => {
          const conn = txDb || db;
          const insertStmt = conn.prepare(`
            INSERT INTO garments (
              closet_owner, name, category, subcategory, color_name, color_hex,
              seasons, min_temp, max_temp, water_resistant, formality,
              brand, price, wear_count, status, image_url, notes,
              fabric, slot_key, base_glb, physics_preset, custom_texture
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, '샘플 캡슐에서 가져온 아이템', ?, ?, ?, ?, 0)
          `);

          const rows = [];
          for (const item of selected) {
            const spec = resolveManifestSlotAndGlb(item.category, item.subcategory);
            const r = await insertStmt.run(
              closetOwner,
              item.name,
              item.category,
              item.subcategory,
              item.color_name,
              item.color_hex,
              JSON.stringify(item.seasons),
              item.min_temp,
              item.max_temp,
              item.water_resistant ? 1 : 0,
              item.formality,
              item.brand,
              item.price,
              item.image_url,
              item.fabric || 'cotton',
              spec.slotKey,
              spec.baseGlb,
              spec.physicsPreset
            );
            const row = await conn.prepare('SELECT * FROM garments WHERE id = ?').get(r.lastInsertRowid);
            if (row) rows.push(parseGarmentRow(row));
          }
          return rows;
        }
      );
    } catch (err) {
      if (isClosetAccessRevokedError(err)) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    res.status(201).json({ ok: true, count: imported.length, garments: imported });
  });

  // AI Garment Manifest Resolver Endpoint (Requirement 6.b — read-only computation, safe in sample demo too)
  router.post('/garments/analyze', (req, res) => {
    const {
      category = 'top',
      subcategory = 'knit',
      color_name = '블랙',
      color_hex = '#1D1D1F',
      fabric = 'cotton',
    } = req.body || {};
    const spec = resolveManifestSlotAndGlb(category, subcategory);
    res.json({
      ok: true,
      category,
      subcategory,
      color_name,
      color_hex,
      fabric,
      slot_key: spec.slotKey,
      base_glb: spec.baseGlb,
      physics_preset: spec.physicsPreset,
    });
  });

  // Multimodal Front + Back + Neck/Care Tag Vision Analysis (Server-side Gemini 4 Hydrogen)
  router.post(
    '/garments/vision-analyze',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 AI 의류 사진 분석을 사용할 수 없습니다.'),
    requireLiveAiConsent,
    async (req, res) => {
    // Onboarding demo visitors share one bucket, as the single shared demo account did.
    const rate = checkRateLimit(
      `garmentvision:${resolveQuotaUserIdForUser(req.user, req.user?.id) || req.ip || 'local'}`,
      MAX_GARMENT_WRITES_PER_WINDOW
    );
    if (!rate.allowed) {
      return res.status(429).json({
        error: `AI 의류 분석 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
      });
    }
    const { front_image, back_image = null, tag_images = [], lang = 'ko' } = req.body || {};
    const reqLang = lang === 'en' ? 'en' : 'ko';
    const rawRequestId =
      req.get?.('x-idempotency-key') ||
      req.headers?.['x-idempotency-key'] ||
      req.body?.request_id ||
      req.body?.requestId ||
      null;
    let requestId = null;
    try {
      requestId = normalizeAiQuotaRequestId(rawRequestId);
    } catch {
      return res.status(400).json({
        error:
          reqLang === 'en'
            ? 'Invalid request identifier format.'
            : '요청 식별자 형식이 올바르지 않아요.',
        code: 'INVALID_REQUEST_ID',
      });
    }

    const reservationRequestId = buildVisionReservationRequestId(requestId, {
      frontImage: front_image,
      backImage: back_image,
      tagImages: tag_images,
    });

    const userRow =
      req.user?.id !== undefined && req.user?.id !== null
        ? await targetDb
            .prepare(
              'SELECT id, username, auth_provider, role, subscription_tier, subscription_source, premium_upgraded_at, subscription_expires_at FROM users WHERE id = ?'
            )
            .get(req.user.id)
        : null;
    const quotaSubject = {
      ...(userRow || req.user || {}),
      role: req.user?.role || userRow?.role || 'member',
    };
    const effectiveSub = await resolveEffectiveSubscription(targetDb, quotaSubject);
    const quotaUserId = resolveQuotaUserIdForUser(quotaSubject, req.user?.id);
    const quotaTier = resolveQuotaTierForUser(quotaSubject, effectiveSub.tier);
    const quotaRole = quotaSubject.role;

    const reservation = await reserveAiQuotaSlot(targetDb, {
      userId: quotaUserId,
      role: quotaRole,
      subscriptionTier: quotaTier,
      feature: 'garment_vision',
      units: 1,
      purpose: req.body?.purpose,
      requestId: reservationRequestId,
    });
    if (reservation.userDeleted) {
      return res.status(401).json({ error: '정식 로그인 계정에서만 사용할 수 있는 기능입니다.' });
    }
    if (reservation.inProgress) {
      return res.status(409).json({
        ok: false,
        code: 'ANALYSIS_IN_PROGRESS',
        error:
          reqLang === 'en'
            ? 'This photo analysis is already running.'
            : '같은 사진 분석을 아직 진행하고 있어요.',
      });
    }
    if (!reservation.allowed) {
      return res.status(429).json(formatVisionQuotaExceededPayload(reservation, reqLang));
    }

    const abortController = new AbortController();
    let timeoutTimer = null;
    let clientDisconnected = false;
    let pendingReleased = false;
    /** @type {((err: Error) => void) | null} */
    let rejectDisconnect = null;

    // From here on a registration debit follows its answer: it is taken back when nothing arrives.
    let startAnswerOpen = reservation.usesStartAllowance && reservation.idempotentReplay;
    const finishStartAnswer = async (delivered) => {
      if (!startAnswerOpen) return;
      startAnswerOpen = false;
      try {
        await finishVisionStartAnswer(targetDb, {
          userId: quotaUserId,
          delivered,
          usageLogId: reservation.usageLogId,
          requestId: reservation.requestId,
          reservedAtIso: reservation.reservedAtIso,
        });
      } catch (finishErr) {
        console.warn(
          '[garmentVision] Failed to record the end of a registration answer:',
          finishErr instanceof Error ? finishErr.message : String(finishErr)
        );
      }
    };
    const releasePendingOnce = async () => {
      if (startAnswerOpen) return finishStartAnswer(false);
      if (pendingReleased || reservation.idempotentReplay || !reservation.usageLogId) return;
      pendingReleased = true;
      try {
        await releaseAiQuotaSlot(targetDb, {
          userId: quotaUserId,
          feature: 'garment_vision',
          usageLogId: reservation.usageLogId,
          requestId: reservation.requestId,
          reservedAtIso: reservation.reservedAtIso,
        });
      } catch (releaseErr) {
        console.warn(
          '[garmentVision] Failed to release pending quota slot:',
          releaseErr instanceof Error ? releaseErr.message : String(releaseErr)
        );
      }
    };

    const disconnectPromise = new Promise((_, reject) => {
      rejectDisconnect = reject;
    });
    // Prevent unhandled rejection when analysis finishes before disconnect.
    disconnectPromise.catch(() => {});

    const onResponseClose = () => {
      if (res.writableEnded) return;
      clientDisconnected = true;
      abortController.abort();
      rejectDisconnect?.(
        Object.assign(new Error('Client disconnected before analysis completed.'), {
          code: 'CLIENT_DISCONNECTED',
        })
      );
    };
    res.once('close', onResponseClose);

    try {
      if (res.destroyed && !res.writableEnded) {
        onResponseClose();
      }
      const timeoutPromise = new Promise((_, reject) => {
        timeoutTimer = setTimeout(() => {
          abortController.abort();
          reject(
            Object.assign(
              new Error(
                reqLang === 'en'
                  ? 'Photo analysis timed out. Please try again or enter the details by hand.'
                  : 'AI 의류 분석 시간이 초과되었어요. 잠시 후 다시 시도하거나 직접 입력해 주세요.'
              ),
              { status: 504, code: 'VISION_ANALYSIS_TIMEOUT', clientSafe: true }
            )
          );
        }, visionTimeoutMs);
        if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();
      });
      const analysis = await Promise.race([
        analyzeGarmentPhotosImpl({
          frontImage: front_image,
          backImage: back_image,
          tagImages: tag_images,
          lang: reqLang,
          signal: abortController.signal,
          timeoutMs: visionTimeoutMs,
        }),
        timeoutPromise,
        disconnectPromise,
      ]);
      if (clientDisconnected || (res.destroyed && !res.writableEnded)) {
        await releasePendingOnce();
        return;
      }
      const settled =
        !reservation.idempotentReplay && reservation.usageLogId
          ? await settleAiQuotaSlot(targetDb, {
              userId: quotaUserId,
              role: quotaRole,
              subscriptionTier: quotaTier,
              feature: 'garment_vision',
              usageLogId: reservation.usageLogId,
              requestId: reservation.requestId,
              reservedAtIso: reservation.reservedAtIso,
            })
          : null;
      if (settled && 'userDeleted' in settled && settled.userDeleted) {
        return res.status(401).json({ error: '정식 로그인 계정에서만 사용할 수 있는 기능입니다.' });
      }
      if (reservation.usesStartAllowance && !reservation.idempotentReplay) {
        if (!settled?.settled) {
          throw Object.assign(new Error('Photo analysis timed out.'), {
            status: 504, code: 'VISION_ANALYSIS_TIMEOUT',
          });
        }
        startAnswerOpen = true;
      }
      if (clientDisconnected || res.destroyed) {
        await releasePendingOnce();
        return;
      }
      if (startAnswerOpen) {
        res.once('finish', () => void finishStartAnswer(true));
        res.once('close', () => void finishStartAnswer(res.writableFinished));
      }
      const quotaSummary = {
        startAllowance: settled ? settled.startAllowance : reservation.startAllowance ?? null,
        used: settled?.used ?? reservation.used,
        limit: settled?.limit ?? reservation.limit,
        remaining: settled?.remaining ?? reservation.remaining,
        period: settled?.period ?? reservation.period,
        tier: settled?.tier ?? reservation.tier,
        resetAtIso: settled?.resetAtIso ?? reservation.resetAtIso,
      };
      res.json({
        ok: true,
        analysis,
        missing_fields: Array.isArray(analysis?.missing_fields) ? analysis.missing_fields : [],
        quota: quotaSummary,
      });
    } catch (err) {
      await releasePendingOnce();
      if (clientDisconnected || res.writableEnded || res.headersSent) {
        return;
      }
      const status = Number(err?.status) || 500;
      res.status(status).json({
        ...(err?.code ? { code: err.code } : {}),
        error: toSafeIngestErrorMessage(
          err,
          status,
          'AI 의류 분석 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.'
        ),
      });
    } finally {
      if (timeoutTimer !== null) clearTimeout(timeoutTimer);
      res.removeListener('close', onResponseClose);
    }
  });

  // Official Retail Product Web Search via Gemini Google Search Grounding + SSRF-Safe Image Fetch
  router.post(
    '/garments/web-lookup',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 외부 의류 웹 조회를 사용할 수 없습니다.'),
    requireLiveAiConsent,
    async (req, res) => {
    const rate = checkRateLimit(
      `garmentweblookup:${req.user?.id || req.ip || 'local'}`,
      MAX_GARMENT_WRITES_PER_WINDOW
    );
    if (!rate.allowed) {
      return res.status(429).json({
        error: `공식 상품 검색 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
      });
    }
    try {
      const {
        brand = '',
        product_code = '',
        query = '',
        name = '',
        category = '',
        color_name = '',
        material = '',
        lang = 'ko',
      } = req.body || {};
      const match = await lookupOfficialGarmentOnWeb({
        brand,
        productCode: product_code,
        query,
        name,
        category,
        colorName: color_name,
        material,
        lang: lang === 'en' ? 'en' : 'ko',
      });
      res.json({ ok: true, match });
    } catch (err) {
      const status = Number(err?.status) || 500;
      res.status(status).json({
        error: toSafeIngestErrorMessage(err, status, '공식 상품 검색 중 오류가 발생했습니다.'),
      });
    }
  });

  // AI Studio Cutout Refinement (Server-side gemini-nano-banana-3 with native RGBA transparency)
  router.post(
    '/garments/studio-cutout',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 AI 스튜디오 배경 제거를 사용할 수 없습니다.'),
    requireLiveAiConsent,
    async (req, res) => {
    const rate = checkRateLimit(
      `garmentcutout:${req.user?.id || req.ip || 'local'}`,
      MAX_GARMENT_WRITES_PER_WINDOW
    );
    if (!rate.allowed) {
      return res.status(429).json({
        error: `AI 스튜디오 보정 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
      });
    }
    try {
      const {
        image_data,
        category = 'garment',
        side = 'front',
        color_name = '',
        material = '',
      } = req.body || {};
      const result = await generateStudioCutoutImage({
        imageData: image_data,
        category,
        side: side === 'back' ? 'back' : 'front',
        colorName: color_name,
        material,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      const status = Number(err?.status) || 500;
      res.status(status).json({
        error: toSafeIngestErrorMessage(
          err,
          status,
          'AI 스튜디오 배경 제거 보정 중 일시적인 오류가 발생했습니다.'
        ),
      });
    }
  });

  function evaluateSnapshotDuplicatesForUser(req, snapshot, targetClosetRaw = '') {
    return evaluateSnapshotDuplicatesWithLiveAccess({
      dbConn: db,
      req,
      snapshot,
      targetClosetRaw,
      resolveAuthorizedClosets,
      parseGarmentRow,
    });
  }

  function formatDuplicateCheckFields(dupOutcome) {
    if (!dupOutcome) {
      return { duplicate_check: null, duplicate_check_compared: false };
    }
    return {
      duplicate_check: dupOutcome.duplicateCheck ?? null,
      duplicate_check_compared: Boolean(dupOutcome.compared),
      ...(dupOutcome.reason ? { duplicate_check_skipped_reason: dupOutcome.reason } : {}),
    };
  }

  // Offline New Acquisition: Hang Tag / Barcode OCR + Official Web Catalog Lookup
  router.post(
    '/garments/tag-inspect',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 택·바코드 공식 조회를 사용할 수 없습니다.'),
    requireLiveAiConsent,
    async (req, res) => {
      const rate = checkRateLimit(
        `garmenttaginspect:${req.user?.id || req.ip || 'local'}`,
        MAX_GARMENT_WRITES_PER_WINDOW
      );
      if (!rate.allowed) {
        return res.status(429).json({
          error: `공식 상품 조회 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
          code: 'RATE_LIMITED',
        });
      }
      try {
        const {
          tag_images = [],
          detected_barcode = '',
          manual_query = '',
          lang = 'ko',
        } = req.body || {};
        const result = await inspectGarmentTagAndLookup({
          userId: req.user?.id,
          tagImages: tag_images,
          detectedBarcode: detected_barcode,
          manualQuery: manual_query,
          lang: lang === 'en' ? 'en' : 'ko',
        });
        const dupOutcome = result?.found
          ? await evaluateSnapshotDuplicatesForUser(
              req,
              result.snapshot,
              req.body?.closet_owner || req.body?.target_closet || ''
            )
          : null;
        res.json({ ok: true, ...result, ...formatDuplicateCheckFields(dupOutcome) });
      } catch (err) {
        const status = Number(err?.status) || 500;
        res.status(status).json({
          error: toSafeIngestErrorMessage(err, status, '택·바코드 공식 정보 조회 중 오류가 발생했습니다.'),
        });
      }
    }
  );

  // Online New Acquisition (Path A): Direct Product Link Parsing with Login/Bot Detection
  router.post(
    '/garments/url-ingest',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 쇼핑몰 링크 조회를 사용할 수 없습니다.'),
    requireLiveAiConsent,
    async (req, res) => {
      const rate = checkRateLimit(
        `garmenturlingest:${req.user?.id || req.ip || 'local'}`,
        MAX_GARMENT_WRITES_PER_WINDOW
      );
      if (!rate.allowed) {
        return res.status(429).json({
          error: `쇼핑몰 링크 조회 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
          code: 'RATE_LIMITED',
        });
      }
      try {
        const { url = '', lang = 'ko' } = req.body || {};
        const result = await ingestOnlineProductUrl({
          userId: req.user?.id,
          url,
          lang: lang === 'en' ? 'en' : 'ko',
        });
        const dupOutcome =
          result?.status === 'ready' && result?.snapshot
            ? await evaluateSnapshotDuplicatesForUser(
                req,
                result.snapshot,
                req.body?.closet_owner || req.body?.target_closet || ''
              )
            : null;
        res.json({ ok: true, ...result, ...formatDuplicateCheckFields(dupOutcome) });
      } catch (err) {
        const status = Number(err?.status) || 500;
        res.status(status).json({
          error: toSafeIngestErrorMessage(err, status, '쇼핑몰 링크 분석 중 오류가 발생했습니다.'),
        });
      }
    }
  );

  // Online New Acquisition (Path B): Storefront Screenshot Multi-OCR + Studio Packshot Crop
  router.post(
    '/garments/screenshot-ingest',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 쇼핑몰 캡처 분석을 사용할 수 없습니다.'),
    requireLiveAiConsent,
    async (req, res) => {
      const rate = checkRateLimit(
        `garmentshot:${req.user?.id || req.ip || 'local'}`,
        MAX_GARMENT_WRITES_PER_WINDOW
      );
      if (!rate.allowed) {
        return res.status(429).json({
          error: `캡처 분석 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
          code: 'RATE_LIMITED',
        });
      }
      try {
        const { screenshots = [], source_url = '', lang = 'ko' } = req.body || {};
        const result = await ingestOnlineScreenshots({
          userId: req.user?.id,
          screenshots,
          sourceUrl: source_url,
          lang: lang === 'en' ? 'en' : 'ko',
        });
        const dupOutcome =
          result?.found && result?.snapshot
            ? await evaluateSnapshotDuplicatesForUser(
                req,
                result.snapshot,
                req.body?.closet_owner || req.body?.target_closet || ''
              )
            : null;
        res.json({ ok: true, ...result, ...formatDuplicateCheckFields(dupOutcome) });
      } catch (err) {
        const status = Number(err?.status) || 500;
        res.status(status).json({
          error: toSafeIngestErrorMessage(err, status, '쇼핑몰 캡처 분석 중 오류가 발생했습니다.'),
        });
      }
    }
  );

}
