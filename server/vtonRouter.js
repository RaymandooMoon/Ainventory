import crypto from 'node:crypto';
import express from 'express';
import db from './db.js';
import {
  DEFAULT_ISO_VIEW_ANGLE,
  VTON_MODE,
  getVtonServiceStatus,
  normalizeIsoViewAngleDeg,
  synthesizeVtonLook,
} from './vtonService.js';
import {
  commitPendingVtonCache,
  discardPendingVtonCache,
  getCacheEntryAsync,
  invalidateVtonCacheEntryAsync,
} from './vton/cache.js';
import { applyCachedQcWarningFields, resolveVtonCacheKeys } from './vton/synthesize.js';
import {
  appendVtonQcFailureLog,
  buildUnusablePictureFallback,
  createVtonQcMiddleware,
  evaluateCachedVtonQc,
  inspectUsablePicture,
  sanitizeQcLogString,
  stripUnusableBasePicture,
} from './vtonQcMiddleware.js';
import { selectOptimalStudioKeyHex } from '../src/services/weatherPromptBuilder.ts';
import {
  getUserRbacContext,
  hasPermission,
} from './rbac.js';
import { getAuthorizedClosetsForUser } from './closetService.js';
import {
  MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY,
  checkAndConsumeAiQuota,
  isPreCallVtonRefusalReason,
  refundAiQuotaUnit,
} from './aiQuotaService.js';
import { resolveEffectiveSubscription } from './billingService.js';
import {
  buildExpiredResultJson,
  claimVtonAsk,
  createVtonProviderCallTracker,
  enqueueVtonJob,
  ensureVtonJobsTable,
  finishVtonAsk,
  getVtonJobById,
  getVtonJobGarmentIds,
  isNoPictureVtonResult,
  releaseVtonAsk,
  resolveConsentWithdrawalRefund,
  subscribeVtonJobUpdates,
  vtonAskJobId,
} from './vtonJobService.js';
import {
  acquireDistributedLock,
  consumeDistributedRateLimit,
  releaseDistributedLock,
} from './rateLimitStore.js';
import {
  VTON_TELEMETRY_FEATURES,
  recordVtonTelemetryEvent,
} from './vtonTelemetryService.js';
import {
  buildMeanflowCapabilityStatus,
  createVtonPreviewRouteHandlers,
} from './vtonPreviewRoutes.js';
import { normalizeTopTuckMode } from '../src/shared/topTuckMode.js';
import { resolveQuotaTierForUser, resolveQuotaUserIdForUser } from './onboardingDemoAccount.js';
import {
  AI_CONSENT_REQUIRED_CODE,
  AI_CONSENT_REQUIRED_STATUS,
  buildAiConsentRequiredBody,
  createAiConsentRequiredError,
  hasAiProcessingConsent,
  hasLiveAiProcessingConsent,
  isAiConsentRequiredError,
} from './aiProcessingConsent.js';
import { sessionTokenLookupKeys } from './sessionTokenStore.js';

const RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_SYNTHESES_PER_WINDOW = 360;
const MAX_STATUS_PER_WINDOW = 480;
const MAX_QC_LOG_PER_WINDOW = 240;
const MAX_RATE_BUCKETS = 2048;

const ACCEPTED_MODES = new Set([
  '',
  '2d-vton',
  '2d_vton',
  '2d',
  '2.5d',
  '3d',
  'hig-2.5d',
  'vton',
  'editorial',
  'illustration',
  'isometric',
  'iso-2d',
  'iso_2d',
]);

const VTON_ASK_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeVtonAskId(rawAskId) {
  if (typeof rawAskId !== 'string') return null;
  return VTON_ASK_ID_RE.test(rawAskId) ? rawAskId.toLowerCase() : null;
}

/** @type {Map<string, { windowStart: number, count: number, lastAt: number }>} */
const vtonRateBuckets = new Map();

function sweepRateBuckets() {
  const now = Date.now();
  if (vtonRateBuckets.size > 256) {
    for (const [key, entry] of vtonRateBuckets.entries()) {
      if (now - entry.windowStart > RATE_WINDOW_MS) {
        vtonRateBuckets.delete(key);
      }
    }
  }
  while (vtonRateBuckets.size >= MAX_RATE_BUCKETS) {
    const oldestKey = vtonRateBuckets.keys().next().value;
    if (oldestKey === undefined) break;
    vtonRateBuckets.delete(oldestKey);
  }
}

function checkIpRateLimit(bucketKey, maxCount) {
  sweepRateBuckets();
  const now = Date.now();
  const entry = vtonRateBuckets.get(bucketKey);

  if (!entry || now - entry.windowStart > RATE_WINDOW_MS) {
    vtonRateBuckets.set(bucketKey, { windowStart: now, count: 1, lastAt: now });
    return { allowed: true, remaining: maxCount - 1, retryAfterSec: 0 };
  }

  if (entry.count >= maxCount) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((entry.windowStart + RATE_WINDOW_MS - now) / 1000)
    );
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  entry.count += 1;
  entry.lastAt = now;
  return { allowed: true, remaining: maxCount - entry.count, retryAfterSec: 0 };
}

function resolveClientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || 'local')
    .trim()
    .slice(0, 96);
}

function extractAuthToken(req) {
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  const cookieHeader = String(req.headers?.cookie || '');
  const match = cookieHeader.match(/(?:^|;\s*)ainventory_token=([^;]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Read-only session resolution middleware factory for `/api/vton/*`.
 * Allows authenticated users OR unauthenticated Sample Demo guests (`X-Demo-Mode: sample`).
 */
function createRequireVtonSessionOrSample(targetDb = db) {
  return async function requireVtonSessionOrSample(req, res, next) {
    const token = extractAuthToken(req);
    if (token) {
      try {
        const session = await targetDb
          .prepare(
            `SELECT
               s.token,
               s.expires_at,
               u.id,
               u.username,
               u.auth_provider,
               u.role,
               u.default_closet,
               u.height_cm,
               u.weight_kg,
               u.gender,
               u.body_fat_pct,
               u.personal_color,
               u.skin_tone_hex,
               u.body_shape,
               u.handedness,
               u.subscription_tier,
               u.subscription_source,
               u.subscription_expires_at,
               u.ai_processing_consent_at
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token IN (?, ?)`
          )
          .get(...sessionTokenLookupKeys(token));

        if (session && session.expires_at && new Date(session.expires_at) >= new Date()) {
          const rbac = await getUserRbacContext(targetDb, session);
          const closetAuth = await getAuthorizedClosetsForUser(
            targetDb, { ...session, permissions: rbac.permissions }, rbac.roleCode
          );
          req.vtonAuth = {
            isAuthenticated: true,
            isSampleGuest: false,
            userRow: session,
            roleCode: rbac.roleCode,
            permissions: rbac.permissions,
            authorizedClosets: closetAuth.allReadable,
          };
          return next();
        }
      } catch {
        // Fall through to sample-header check if session lookup fails
      }
    }

    const demoHeader = String(req.headers?.['x-demo-mode'] || '')
      .trim()
      .toLowerCase();
    const allowedRoute =
      (req.method === 'GET' && req.path === '/status') ||
      (req.method === 'POST' && req.path === '/preview') ||
      (req.method === 'POST' && req.path === '/synthesize') ||
      (req.method === 'POST' && req.path === '/qc-failure-log');

    if (demoHeader === 'sample' && allowedRoute) {
      req.vtonAuth = {
        isAuthenticated: false,
        isSampleGuest: true,
        userRow: null,
        authorizedClosets: ['sample'],
      };
      return next();
    }

    return res.status(401).json({ error: '로그인이 필요합니다.' });
  };
}

function validateRequestedClosetScope(vtonAuth, rawRequestedCloset) {
  if (rawRequestedCloset === undefined || rawRequestedCloset === null) {
    return { ok: true };
  }
  const requested = String(rawRequestedCloset).trim();
  if (!requested) return { ok: true };

  if (vtonAuth.isSampleGuest) {
    if (requested !== 'sample') {
      return {
        ok: false,
        status: 403,
        error: '샘플 체험 모드에서는 샘플 옷장(sample)만 조회할 수 있습니다.',
      };
    }
    return { ok: true };
  }

  if (requested === 'all') {
    const defaultCloset = String(vtonAuth.userRow?.default_closet || '').trim();
    const isAdminOrCouple =
      vtonAuth.userRow?.role === 'admin' ||
      defaultCloset === 'husband' ||
      defaultCloset === 'wife';
    if (!isAdminOrCouple || !hasPermission(vtonAuth.permissions, 'closet:read_own')) {
      return {
        ok: false,
        status: 403,
        error: '허용되지 않은 옷장 접근 요청입니다.',
      };
    }
    return { ok: true };
  }

  if (!vtonAuth.authorizedClosets.includes(requested)) {
    return {
      ok: false,
      status: 403,
      error: '허용되지 않은 옷장 접근 요청입니다.',
    };
  }

  return { ok: true };
}

function normalizeSynthesisMode(rawMode) {
  if (rawMode === undefined || rawMode === null) {
    return { ok: true, mode: VTON_MODE };
  }
  if (typeof rawMode !== 'string') {
    return { ok: false, error: '유효하지 않은 VTON 모드 형식입니다.' };
  }
  const cleaned = rawMode.trim().toLowerCase();
  if (!ACCEPTED_MODES.has(cleaned)) {
    return { ok: false, error: '지원하지 않는 VTON 모드입니다.' };
  }
  return { ok: true, mode: VTON_MODE };
}

/**
 * @param {Record<string, any>} [params]
 * @param {{ db?: any }} [deps]
 */
async function lookupCachedVtonSynthesis(params = {}, { db: targetDb = db } = {}) {
  if (!params || params.forceRefresh) return null;

  const {
    normalizedProfile,
    resolvedSlots,
    equippedSlots,
    isBaseOnlyLook,
    baseHash,
    comboHash,
    comboCacheKey,
    baseCacheKey,
  } = await resolveVtonCacheKeys(params);
  const includeBaseModel = Boolean(params.includeBaseModel);
  if ((isBaseOnlyLook && !includeBaseModel) || !comboCacheKey) return null;

  const cachedCombo = await getCacheEntryAsync(comboCacheKey, { db: targetDb });
  const cachedBase =
    includeBaseModel && baseCacheKey ? await getCacheEntryAsync(baseCacheKey, { db: targetDb }) : null;
  if (!cachedCombo || (includeBaseModel && !cachedBase)) return null;

  const equippedBagSlot =
    Object.values(resolvedSlots).find((item) => Boolean(item && 'isBag' in item && item.isBag)) ||
    null;
  const hasEquippedBag = Boolean(equippedBagSlot);
  const hasEquippedOuter = Boolean(resolvedSlots.outer || resolvedSlots.outer_mid);
  const hasEquippedTopMid = Boolean(resolvedSlots.top_mid);
  const bagHasStrap =
    equippedBagSlot && 'hasStrap' in equippedBagSlot && equippedBagSlot.hasStrap !== undefined
      ? equippedBagSlot.hasStrap
      : null;
  const bagCarryStyle =
    equippedBagSlot &&
    'bagCarryStyle' in equippedBagSlot &&
    equippedBagSlot.bagCarryStyle !== undefined
      ? equippedBagSlot.bagCarryStyle
      : null;
  const bagAssetMirrored = Boolean(
    hasEquippedBag && normalizedProfile.dominantHand === 'left' && bagCarryStyle !== 'backpack'
  );
  const layout = normalizedProfile.turnaroundSheet
    ? normalizedProfile.turnaroundLayout
    : 'single';
  const studioBackdropHex = selectOptimalStudioKeyHex(
    equippedSlots.map((slot) => {
      const item = resolvedSlots[slot];
      return {
        slot,
        category:
          item && 'category' in item && typeof item.category === 'string' ? item.category : null,
        colorHex:
          item && 'colorHex' in item && typeof item.colorHex === 'string' ? item.colorHex : null,
        colorName:
          item && 'colorName' in item && typeof item.colorName === 'string'
            ? item.colorName
            : null,
        name: item && 'name' in item && typeof item.name === 'string' ? item.name : null,
      };
    })
  );
  const cachedNativeAlpha = 'nativeAlpha' in cachedCombo && Boolean(cachedCombo.nativeAlpha);

  return {
    ok: true,
    mode: VTON_MODE,
    stylePreset: normalizedProfile.styleMode,
    styleMode: normalizedProfile.styleMode,
    weatherMood: normalizedProfile.weatherMood.key,
    layout,
    provider: 'gemini-vton',
    model: cachedCombo.model,
    geminiUsed: true,
    nativeAlpha: cachedNativeAlpha,
    cached: true,
    cacheCheckLevel: cachedCombo.checkLevel || 'raster',
    comboHash,
    baseHash,
    cacheKey: comboCacheKey,
    studioBackdropHex: cachedNativeAlpha ? null : studioBackdropHex,
    viewAngleDeg: normalizedProfile.viewAngleDeg,
    avatarConfigHash: normalizedProfile.avatarConfigHash,
    handedness: normalizedProfile.dominantHand,
    bagAssetMirrored,
    compositeImageUrl: cachedCombo.dataUrl,
    baseModelImageUrl: includeBaseModel
      ? cachedBase?.dataUrl || null
      : isBaseOnlyLook
        ? cachedCombo.dataUrl
        : null,
    fallbackReason: null,
    equippedSlots,
    hasEquippedBag,
    hasEquippedOuter,
    hasEquippedTopMid,
    bagHasStrap,
    bagCarryStyle,
    ...applyCachedQcWarningFields(cachedCombo.qcWarning),
  };
}

/**
 * Reads garment ids referenced by a signed-in fitting request across every input shape
 * `resolveEquippedVtonSlots` accepts, keeping only ids present now in `params.authorizedClosets`.
 * @param {any} targetDb
 * @param {Record<string, any>} [params]
 * @returns {Promise<number[]>}
 */
export async function findJobGarmentIds(targetDb, params = {}) {
  if (!params || !params.isAuthenticated) return [];
  const validClosets = Array.isArray(params.authorizedClosets)
    ? [...new Set(params.authorizedClosets.map((c) => String(c || '').trim()).filter(Boolean))]
    : [];
  if (validClosets.length === 0) return [];

  /** @type {Set<number>} */
  const candidateIds = new Set();
  /** @type {Set<string>} */
  const candidateUrls = new Set();

  const collectEntry = (entry) => {
    if (entry === null || entry === undefined || entry === false) return;
    if (typeof entry === 'number') {
      if (Number.isSafeInteger(entry) && entry > 0) candidateIds.add(entry);
      return;
    }
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (/^\d+$/.test(trimmed)) {
        const num = Number(trimmed);
        if (Number.isSafeInteger(num) && num > 0) candidateIds.add(num);
      }
      return;
    }
    if (typeof entry === 'object' && !Array.isArray(entry)) {
      if (entry.id !== null && entry.id !== undefined) {
        const idNum =
          typeof entry.id === 'number'
            ? entry.id
            : typeof entry.id === 'string' && /^\d+$/.test(entry.id.trim())
              ? Number(entry.id.trim())
              : Number.NaN;
        if (Number.isSafeInteger(idNum) && idNum > 0) candidateIds.add(idNum);
      }
      for (const rawUrl of [entry.image_url, entry.imageUrl]) {
        if (typeof rawUrl === 'string') {
          const trimmed = rawUrl.trim();
          if (trimmed.startsWith('/uploads/')) candidateUrls.add(trimmed);
        }
      }
    }
  };

  const rawIds = params.itemIds ?? params.item_ids;
  if (Array.isArray(rawIds)) {
    for (const id of rawIds.slice(0, 28)) collectEntry(id);
  }
  for (const rawArray of [params.garments, params.items]) {
    if (Array.isArray(rawArray)) {
      for (const item of rawArray.slice(0, 28)) collectEntry(item);
    }
  }
  for (const container of [params.outfit, params.equippedSlots, params.equipped, params.slots]) {
    if (container && typeof container === 'object' && !Array.isArray(container)) {
      for (const val of Object.values(container)) {
        collectEntry(val);
      }
    }
  }

  const ids = [...candidateIds];
  const urls = [...candidateUrls];
  if (ids.length === 0 && urls.length === 0) return [];

  /** @type {string[]} */
  const conditions = [];
  /** @type {Array<string | number>} */
  const bindings = [...validClosets];
  if (ids.length > 0) {
    conditions.push(`id IN (${ids.map(() => '?').join(', ')})`);
    bindings.push(...ids);
  }
  if (urls.length > 0) {
    conditions.push(`image_url IN (${urls.map(() => '?').join(', ')})`);
    bindings.push(...urls);
  }
  const closetPlaceholders = validClosets.map(() => '?').join(', ');
  const rows = await targetDb
    .prepare(
      `SELECT id FROM garments WHERE closet_owner IN (${closetPlaceholders}) AND (${conditions.join(' OR ')})`
    )
    .all(...bindings);
  return [
    ...new Set(
      (rows || [])
        .map((row) => Number(row?.id))
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    ),
  ];
}

export function createVtonRouter(options = {}) {
  const router = express.Router();
  const targetDb = options.db || db;
  const vtonAskLookupRetryDelaysMs = Array.isArray(options.vtonAskLookupRetryDelaysMs)
    ? options.vtonAskLookupRetryDelaysMs.map((ms) => Math.max(0, Number(ms) || 0))
    : [200, 600];
  const requireVtonSessionOrSample = createRequireVtonSessionOrSample(targetDb);
  const vtonJsonParser = express.json({ limit: '15mb' });
  const hasInjectedSynthesizer = typeof options.synthesizeVtonLookImpl === 'function';
  const rawSynthesizeLook = options.synthesizeVtonLookImpl || synthesizeVtonLook;
  const synthesizeLook = async (params) => {
    const result = await rawSynthesizeLook({
      ...params,
      deferCacheWrite: true,
      cacheCommitOwner: params?.cacheCommitOwner === 'direct' ? 'direct' : 'job',
    });
    if (
      typeof params?.onProviderCall === 'function' &&
      result &&
      typeof result === 'object' &&
      !result.cached &&
      result.geminiUsed === true &&
      result.provider !== 'flatlay-fallback'
    ) {
      params.onProviderCall();
    }
    return result;
  };
  const invalidateCache = options.invalidateVtonCacheImpl || invalidateVtonCacheEntryAsync;
  const vtonQualityControlMiddleware = createVtonQcMiddleware({
    synthesizeLook,
    invalidateCache,
    logFilePath: options.qcLogFilePath,
    maxAttempts: options.maxQcAttempts,
  });

  router.get('/status', requireVtonSessionOrSample, (req, res) => {
    const ipRate = checkIpRateLimit(`vton:status:${resolveClientIp(req)}`, MAX_STATUS_PER_WINDOW);
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      return res.status(429).json({
        error: `요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const scopeCheck = validateRequestedClosetScope(req.vtonAuth, req.query?.closet);
    if (!scopeCheck.ok) {
      return res.status(scopeCheck.status).json({ error: scopeCheck.error });
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      ...getVtonServiceStatus(),
      meanflow: buildMeanflowCapabilityStatus(options),
    });
  });

  let lastVtonRateLimitFallbackWarnAt = 0;

  async function checkVtonRateLimit(bucketKey, maxCount) {
    const useDistributed =
      targetDb?.dialect === 'postgres' || process.env.USE_DISTRIBUTED_RATE_LIMIT === '1';
    if (useDistributed) {
      try {
        return await consumeDistributedRateLimit(targetDb, bucketKey, {
          maxCount,
          windowMs: RATE_WINDOW_MS,
        });
      } catch (err) {
        const now = Date.now();
        if (now - lastVtonRateLimitFallbackWarnAt >= 60_000) {
          lastVtonRateLimitFallbackWarnAt = now;
          console.warn(
            '[VTON] Distributed rate limit unavailable; falling back to in-memory limiter:',
            err?.message || 'unknown_error'
          );
        }
      }
    }
    return checkIpRateLimit(bucketKey, maxCount);
  }

  async function prepareVtonSynthesisParams(req, res, next) {
    const ipRate = await checkVtonRateLimit(
      `vton:synth:${resolveClientIp(req)}`,
      MAX_SYNTHESES_PER_WINDOW
    );
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      return res.status(429).json({
        error: `가상 피팅 합성 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const body = req.body;
    if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
      return res.status(400).json({ error: '유효한 JSON 요청 본문이 필요합니다.' });
    }
    const payload = body || {};

    const requestedCloset =
      payload.closet ?? payload.closetOwner ?? payload.closet_owner ?? req.query?.closet;
    const scopeCheck = validateRequestedClosetScope(req.vtonAuth, requestedCloset);
    if (!scopeCheck.ok) {
      return res.status(scopeCheck.status).json({ error: scopeCheck.error });
    }

    const modeResult = normalizeSynthesisMode(payload.mode);
    if (!modeResult.ok) {
      return res.status(400).json({ error: modeResult.error });
    }

    // Merge authenticated user's DB anthropometrics underneath explicit client profile
    const userDefaults = req.vtonAuth.userRow
      ? {
          skinToneHex: req.vtonAuth.userRow.skin_tone_hex ?? undefined,
          personalColor: req.vtonAuth.userRow.personal_color ?? undefined,
          heightCm: req.vtonAuth.userRow.height_cm ?? undefined,
          weightKg: req.vtonAuth.userRow.weight_kg ?? undefined,
          gender: req.vtonAuth.userRow.gender ?? undefined,
          bodyFatPct:
            req.vtonAuth.userRow.body_fat_pct !== null &&
            req.vtonAuth.userRow.body_fat_pct !== undefined
              ? Number(req.vtonAuth.userRow.body_fat_pct)
              : undefined,
          bodyShape: req.vtonAuth.userRow.body_shape ?? undefined,
          handedness: req.vtonAuth.userRow.handedness ?? undefined,
        }
      : {};

    const rawClientProfile =
      payload.profile && typeof payload.profile === 'object' && !Array.isArray(payload.profile)
        ? payload.profile
        : payload.bodyProfile &&
            typeof payload.bodyProfile === 'object' &&
            !Array.isArray(payload.bodyProfile)
          ? payload.bodyProfile
          : {};

    const rawViewAngle =
      payload.viewAngleDeg ?? payload.view_angle_deg ?? rawClientProfile.viewAngleDeg;
    if (
      rawViewAngle !== undefined &&
      rawViewAngle !== null &&
      rawViewAngle !== '' &&
      (typeof rawViewAngle === 'object' ||
        typeof rawViewAngle === 'boolean' ||
        !Number.isFinite(Number(rawViewAngle)))
    ) {
      return res
        .status(400)
        .json({ error: '유효하지 않은 시점 각도(viewAngleDeg) 형식입니다.' });
    }
    const viewAngleDeg = normalizeIsoViewAngleDeg(rawViewAngle, DEFAULT_ISO_VIEW_ANGLE);

    const rawAvatarSpec =
      payload.avatarSpec &&
      typeof payload.avatarSpec === 'object' &&
      !Array.isArray(payload.avatarSpec)
        ? payload.avatarSpec
        : rawClientProfile.avatarSpec &&
            typeof rawClientProfile.avatarSpec === 'object' &&
            !Array.isArray(rawClientProfile.avatarSpec)
          ? rawClientProfile.avatarSpec
          : null;

    const rawHashCandidate =
      payload.avatarConfigHash ??
      payload.avatar_config_hash ??
      rawClientProfile.avatarConfigHash;
    const avatarConfigHash =
      typeof rawHashCandidate === 'string' && rawHashCandidate.trim()
        ? rawHashCandidate.trim().slice(0, 64)
        : null;

    const mergedProfile = {
      ...userDefaults,
      ...(payload.skinToneHex !== undefined ? { skinToneHex: payload.skinToneHex } : {}),
      ...(payload.personalColor !== undefined ? { personalColor: payload.personalColor } : {}),
      ...(payload.heightCm !== undefined ? { heightCm: payload.heightCm } : {}),
      ...(payload.weightKg !== undefined ? { weightKg: payload.weightKg } : {}),
      ...(payload.bodyShape !== undefined ? { bodyShape: payload.bodyShape } : {}),
      ...(payload.shoulderScale !== undefined ? { shoulderScale: payload.shoulderScale } : {}),
      ...(payload.waistScale !== undefined ? { waistScale: payload.waistScale } : {}),
      ...(payload.hipScale !== undefined ? { hipScale: payload.hipScale } : {}),
      ...rawClientProfile,
      qcCorrectionHint: undefined,
      viewAngleDeg,
      ...(avatarConfigHash ? { avatarConfigHash } : {}),
      ...(rawAvatarSpec ? { avatarSpec: rawAvatarSpec } : {}),
    };

    const sanitizedCorrectionHint =
      typeof payload.correctionHint === 'string'
        ? payload.correctionHint.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 360)
        : '';
    const requestedSkipVisionQc = Boolean(payload.skipVisionQc ?? false);
    const signedInUserId = req.vtonAuth.isAuthenticated
      ? (req.vtonAuth.userRow?.id ?? null)
      : null;
    // 로그인 회원은 합성 전마다 DB에서 최신 AI 처리 동의를 다시 확인한다.
    const assertLiveConsent = req.vtonAuth.isAuthenticated
      ? async () => {
          const consented = await hasLiveAiProcessingConsent(targetDb, signedInUserId);
          if (!consented) {
            throw createAiConsentRequiredError();
          }
        }
      : undefined;
    const providerCallTracker = createVtonProviderCallTracker();
    req.vtonProviderCallTracker = providerCallTracker;

    req.vtonSynthesisParams = {
      mode: modeResult.mode,
      profile: mergedProfile,
      avatarSpec: rawAvatarSpec,
      avatarConfigHash,
      viewAngleDeg,
      styleMode:
        payload.styleMode ??
        payload.vtonStyle ??
        payload.stylePreset ??
        rawClientProfile.styleMode ??
        null,
      weather:
        payload.weather ??
        payload.weatherMood ??
        rawClientProfile.weather ??
        rawClientProfile.weatherMood ??
        null,
      ...(() => {
        const explicitTurnaround =
          payload.turnaroundSheet ??
          payload.turnaround_sheet ??
          rawClientProfile.turnaroundSheet;
        const resolvedAngleDeg = Number(
          payload.viewAngleDeg ?? payload.angleDeg ?? rawClientProfile.viewAngleDeg ?? 0
        );
        const hasMasterAnchor = Boolean(
          payload.masterAnchorDataUrl ??
            payload.master_anchor_data_url ??
            rawClientProfile.masterAnchorDataUrl
        );
        const explicitSingleAngleRepair =
          payload.angleRepair === true ||
          payload.singleAngleRepair === true ||
          payload.repairSingleAngle === true;
        const isTargetedAngleRepair =
          explicitTurnaround === false &&
          (resolvedAngleDeg !== 0 ||
            hasMasterAnchor ||
            explicitSingleAngleRepair ||
            Boolean(sanitizedCorrectionHint) ||
            requestedSkipVisionQc);
        // Single-front 0° fitting mode is retired: all standard VTON syntheses generate the full
        // 8-angle 4x2 turnaround sheet in one shot, keeping single-angle strictly for targeted repairs.
        const turnaroundSheet = !isTargetedAngleRepair;
        const upgradedFromLegacyFrontOnly = explicitTurnaround !== true && turnaroundSheet;
        return {
          turnaroundSheet,
          turnaroundLayout: isTargetedAngleRepair
            ? null
            : (payload.turnaroundLayout ??
              payload.turnaround_layout ??
              rawClientProfile.turnaroundLayout ??
              (upgradedFromLegacyFrontOnly ? 'turnaround_4x2' : null)),
        };
      })(),
      portraitDataUrl:
        rawClientProfile.portraitDataUrl ??
        payload.portraitDataUrl ??
        rawClientProfile.faceDataUrl ??
        payload.faceDataUrl ??
        null,
      masterAnchorDataUrl:
        payload.masterAnchorDataUrl ??
        payload.master_anchor_data_url ??
        rawClientProfile.masterAnchorDataUrl ??
        null,
      secondaryAnchorDataUrl:
        payload.secondaryAnchorDataUrl ??
        payload.secondary_anchor_data_url ??
        rawClientProfile.secondaryAnchorDataUrl ??
        null,
      secondaryAnchorAngleDeg:
        payload.secondaryAnchorAngleDeg ??
        payload.secondary_anchor_angle_deg ??
        rawClientProfile.secondaryAnchorAngleDeg ??
        null,
      skipVisionQc: requestedSkipVisionQc,
      skipCacheWrite: Boolean(sanitizedCorrectionHint || requestedSkipVisionQc),
      slots: payload.slots,
      equipped: payload.equipped,
      equippedSlots: payload.equippedSlots,
      outfit: payload.outfit,
      garments: payload.garments,
      items: payload.items,
      itemIds: payload.itemIds ?? payload.item_ids,
      includeBaseModel: Boolean(
        payload.includeBaseModel ?? payload.synthesizeBaseModel ?? false
      ),
      forceRefresh: Boolean(payload.forceRefresh ?? payload.bypassCache ?? false),
      userId: req.vtonAuth.userRow?.id ?? null,
      profileKey:
        String(
          req.headers?.['x-profile-key'] ||
            payload.profileKey ||
            payload.profile_key ||
            rawClientProfile.profileKey ||
            ''
        ).trim() || null,
      handedness: payload.handedness ?? payload.dominant_hand ?? undefined,
      saggingFit: Boolean(
        payload.saggingFit ??
          payload.sagging_fit ??
          rawClientProfile.saggingFit ??
          false
      ),
      topTuckMode: normalizeTopTuckMode(
        payload.topTuckMode ??
          payload.top_tuck_mode ??
          rawClientProfile.topTuckMode ??
          'auto'
      ),
      correctionHint: sanitizedCorrectionHint,
      authorizedClosets: req.vtonAuth.authorizedClosets,
      isSampleGuest: req.vtonAuth.isSampleGuest,
      isAuthenticated: req.vtonAuth.isAuthenticated,
      onProviderCall: providerCallTracker.markCalled,
      ...(assertLiveConsent ? { assertLiveConsent } : {}),
    };

    return next();
  }

  function requireVtonSynthesizePermission(req, res, next) {
    if (!req.vtonAuth?.isAuthenticated) {
      const hasInjectedMockSynthesizer =
        typeof options.synthesizeVtonLookImpl === 'function' && !options.enforceSampleAuthGate;
      const allowLocalMockSample =
        process.env.VTON_ALLOW_MOCK_SAMPLE === 'true' && process.env.NODE_ENV !== 'production';
      const hasLivePaidProvider = Boolean(getVtonServiceStatus().geminiConfigured);
      const mustBlockSampleGuest =
        !allowLocalMockSample &&
        !hasInjectedMockSynthesizer &&
        (process.env.NODE_ENV === 'production' ||
          hasLivePaidProvider ||
          Boolean(options.enforceSampleAuthGate));

      if (mustBlockSampleGuest) {
        return res.status(401).json({
          error: 'AUTH_REQUIRED_FOR_VTON',
          code: 'AUTH_REQUIRED_FOR_VTON',
          message: '로그인 후 AI 피팅을 이용할 수 있습니다.',
        });
      }
      return next();
    }

    if (!hasPermission(req.vtonAuth.permissions, 'vton:synthesize')) {
      return res.status(403).json({
        error:
          '사이트 데모 권한에서는 AI 가상 피팅 합성을 실행할 수 없습니다. 로컬 3D/2.5D 피팅 미리보기를 이용해 주세요.',
        code: 'PERMISSION_DENIED',
        requiredPermission: 'vton:synthesize',
        role: req.vtonAuth.roleCode || 'site_demo',
      });
    }
    return next();
  }

  /**
   * Realistic try-on sends the user's face photo, body measurements/profile and garment
   * photos to Google Gemini. Signed-in accounts must have given AI-processing consent
   * (POST /api/auth/ai-consent) first. Runs before quota so a refusal costs nothing.
   * Sample guests have no account and no photo of their own here; in production they are
   * already refused by requireVtonSynthesizePermission (AUTH_REQUIRED_FOR_VTON), so they
   * pass through (keeps the local/mock sample demo working).
   */
  function requireAiProcessingConsent(req, res, next) {
    if (!req.vtonAuth?.isAuthenticated) return next();
    if (hasAiProcessingConsent(req.vtonAuth.userRow)) return next();
    res.setHeader('Cache-Control', 'no-store');
    return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
  }

  async function settleVtonAsk(req, patch = {}) {
    if (!req?.vtonAskId || req.vtonAskSettled) return false;
    req.vtonAskSettled = true;
    const askId = req.vtonAskId;
    const jobId = vtonAskJobId(askId);
    const userId = req.vtonAskUserId ?? req.vtonAuth?.userRow?.id;
    if (patch.release) {
      try {
        return await releaseVtonAsk(targetDb, askId, userId);
      } catch {
        return false;
      }
    }
    const writeArgs = {
      askId,
      userId,
      status: patch.status,
      progressPct: patch.progressPct ?? 100,
      stageLabel: patch.stageLabel,
      result: patch.result ?? null,
      errorMessage: patch.errorMessage ?? null,
      quotaRefunded: Boolean(patch.quotaRefunded),
    };
    try {
      return await finishVtonAsk(targetDb, writeArgs);
    } catch {
      // The first write may have gone through although its answer was lost, so a second write that
      // changes nothing is not the last word: the row itself is.
      const again = await finishVtonAsk(targetDb, writeArgs).catch(() => false);
      if (again) return true;
      if (patch.status !== 'completed') {
        const row = await getVtonJobById(targetDb, jobId).catch(() => null);
        return Boolean(
          row && Number(row.userId) === Number(userId) && row.status === patch.status
        );
      }
      let row = null;
      const maxAttempts = vtonAskLookupRetryDelaysMs.length + 1;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          row = await getVtonJobById(targetDb, jobId);
          break;
        } catch {
          if (attempt < vtonAskLookupRetryDelaysMs.length) {
            const delayMs = vtonAskLookupRetryDelaysMs[attempt];
            if (delayMs > 0) {
              await new Promise((resolve) => setTimeout(resolve, delayMs));
            }
          }
        }
      }
      if (row && Number(row.userId) === Number(userId) && row.status === 'completed') return true;
      // Don't leave the ask running for ever when only the picture could not be stored.
      let failedThrew = false;
      let failedWritten = false;
      try {
        failedWritten = await finishVtonAsk(targetDb, {
          ...writeArgs,
          status: 'failed',
          stageLabel: '가상 피팅 결과를 저장하지 못했어요',
          result: null,
          errorMessage: '가상 피팅 결과를 저장하지 못했어요.',
        });
      } catch {
        failedThrew = true;
      }
      if (!failedThrew && !failedWritten) {
        const recheckRow = await getVtonJobById(targetDb, jobId).catch(() => null);
        if (
          recheckRow &&
          Number(recheckRow.userId) === Number(userId) &&
          recheckRow.status === 'completed'
        ) {
          return true;
        }
      }
      return false;
    }
  }

  async function attachJobGarmentIds(req, _res, next) {
    try {
      req.vtonJobGarmentIds = await findJobGarmentIds(targetDb, req.vtonSynthesisParams);
      return next();
    } catch (err) {
      return next(err);
    }
  }

  async function hideDepartedPicture(req, job, { refreshClosets = false } = {}) {
    if (!job || job.result === null || job.result === undefined) return job;
    const expiredJson = buildExpiredResultJson(
      JSON.stringify(job.result),
      new Date().toISOString()
    );
    if (!expiredJson) return job;
    const garmentIds = await getVtonJobGarmentIds(targetDb, job.id);
    if (garmentIds.length === 0) return job;
    let closets = req.vtonAuth?.authorizedClosets;
    if (refreshClosets && req.vtonAuth?.isAuthenticated && req.vtonAuth.userRow) {
      const closetAuth = await getAuthorizedClosetsForUser(
        targetDb,
        { ...req.vtonAuth.userRow, permissions: req.vtonAuth.permissions },
        req.vtonAuth.roleCode
      );
      closets = closetAuth?.allReadable;
    }
    const validClosets = Array.isArray(closets)
      ? [...new Set(closets.map((c) => String(c || '').trim()).filter(Boolean))]
      : [];
    if (validClosets.length === 0) {
      return { ...job, result: JSON.parse(expiredJson) };
    }
    const idPlaceholders = garmentIds.map(() => '?').join(', ');
    const closetPlaceholders = validClosets.map(() => '?').join(', ');
    const rows = await targetDb
      .prepare(
        `SELECT id FROM garments WHERE id IN (${idPlaceholders}) AND closet_owner IN (${closetPlaceholders})`
      )
      .all(...garmentIds, ...validClosets);
    const foundIds = new Set((rows || []).map((row) => Number(row?.id)));
    if (!garmentIds.every((id) => foundIds.has(id))) {
      return { ...job, result: JSON.parse(expiredJson) };
    }
    return job;
  }

  async function claimVtonAskMiddleware(req, res, next) {
    if (!req.vtonAuth?.isAuthenticated || !req.vtonAuth.userRow?.id) {
      return next();
    }
    const askId = normalizeVtonAskId(req.body?.askId);
    if (!askId) {
      return next();
    }
    try {
      const claimed = await claimVtonAsk(targetDb, {
        askId,
        userId: req.vtonAuth.userRow.id,
        params: req.vtonSynthesisParams,
        garmentIds: req.vtonJobGarmentIds,
      });
      if (!claimed) {
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(409).json({
          error: '같은 코디를 이미 생성하고 있어요. 잠시만 기다려 주세요.',
          code: 'VTON_ASK_RUNNING',
        });
      }
      req.vtonAskId = askId;
      req.vtonAskUserId = req.vtonAuth.userRow.id;
      req.vtonAskSettled = false;
      return next();
    } catch (err) {
      return next(err);
    }
  }

  async function enforceVtonDailyQuota(req, res, next) {
    if (!req.vtonAuth?.isAuthenticated || !req.vtonAuth.userRow?.id) {
      return next();
    }
    try {
      const is360 = Boolean(req.vtonSynthesisParams?.turnaroundSheet);
      // Unified single-shot 4x2 VTON consumes 1 quota unit per fitting across all tiers.
      const units = 1;
      const effectiveSub = await resolveEffectiveSubscription(targetDb, {
        ...req.vtonAuth.userRow,
        role: req.vtonAuth.roleCode || req.vtonAuth.userRow.role || 'member',
      });
      const quotaUserId = resolveQuotaUserIdForUser(
        req.vtonAuth.userRow,
        req.vtonAuth.userRow.id
      );
      const quotaTier = resolveQuotaTierForUser(req.vtonAuth.userRow, effectiveSub.tier);
      const quotaRequestId = crypto.randomUUID();
      const quota = await checkAndConsumeAiQuota(targetDb, {
        userId: quotaUserId,
        role: req.vtonAuth.roleCode || req.vtonAuth.userRow.role || 'member',
        subscriptionTier: quotaTier,
        feature: 'vton_synthesize',
        units,
        requestId: quotaRequestId,
        meta: {
          turnaroundSheet: is360,
          turnaroundLayout: req.vtonSynthesisParams?.turnaroundLayout || null,
          viewAngleDeg: req.vtonSynthesisParams?.viewAngleDeg ?? 0,
        },
      });
      if (!quota.allowed) {
        await settleVtonAsk(req, { release: true });
        const resetMs = quota.resetAtIso ? Date.parse(quota.resetAtIso) : Number.NaN;
        const resetText = Number.isFinite(resetMs)
          ? new Intl.DateTimeFormat('ko-KR', {
              timeZone: 'Asia/Seoul',
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            }).format(new Date(resetMs))
          : '';
        return res.status(429).json({
          error: 'DAILY_VTON_QUOTA_EXCEEDED',
          code: 'DAILY_VTON_QUOTA_EXCEEDED',
          used: quota.used,
          limit: quota.limit,
          remaining: quota.remaining,
          period: quota.period,
          tier: quota.tier,
          resetAtIso: quota.resetAtIso,
          message:
            quota.period === 'monthly'
              ? resetText
                ? `최근 30일 AI 피팅 이용 한도에 도달했어요. ${resetText}부터 다시 이용할 수 있어요.`
                : '최근 30일 AI 피팅 이용 한도에 도달했어요.'
              : resetText
                ? `최근 24시간 AI 피팅 이용 한도에 도달했어요. ${resetText}부터 다시 이용할 수 있어요.`
                : '최근 24시간 AI 피팅 이용 한도에 도달했어요.',
        });
      }
      req.vtonQuota = quota;
      req.vtonQuotaUnitsConsumed = units;
      req.vtonQuotaUserId = quotaUserId;
      req.vtonQuotaTier = quotaTier;
      req.vtonQuotaRequestId = quotaRequestId;
      req.vtonQuotaRefundAttempted = false;
      req.vtonQuotaRefunded = false;
      req.vtonQuotaRefundSkippedReason = null;
      return next();
    } catch (err) {
      await settleVtonAsk(req, { release: true });
      return next(err);
    }
  }

  // 이 요청에서 차감한 VTON 할당량을 최대 한 번만 환불한다.
  async function refundConsumedVtonQuota(req, reason, { exemptFromRefundCap = false } = {}) {
    if (!req || req.vtonQuotaRefundAttempted) {
      return {
        refunded: Boolean(req?.vtonQuotaRefunded),
        skippedReason: req?.vtonQuotaRefundSkippedReason || null,
      };
    }
    const quotaUserId = req.vtonQuotaUserId;
    const consumedUnits = Number(req.vtonQuotaUnitsConsumed || 0);
    if (!quotaUserId || !(consumedUnits > 0)) {
      return { refunded: false, skippedReason: null };
    }
    req.vtonQuotaRefundAttempted = true;
    try {
      const isExempt = exemptFromRefundCap || isPreCallVtonRefusalReason(reason);
      const refundRes = await refundAiQuotaUnit(targetDb, {
        userId: quotaUserId,
        feature: 'vton_synthesize',
        units: consumedUnits,
        subscriptionTier: req.vtonQuotaTier || null,
        requestId: req.vtonQuotaRequestId || null,
        reason,
        countsTowardRefundCap: !isExempt,
        ...(isExempt ? {} : { maxRefundsPerDay: MAX_VTON_NO_PICTURE_REFUNDS_PER_DAY }),
      });
      req.vtonQuotaRefunded = Boolean(refundRes?.refunded);
      req.vtonQuotaRefundSkippedReason = refundRes?.skippedReason || null;
      return {
        refunded: req.vtonQuotaRefunded,
        skippedReason: req.vtonQuotaRefundSkippedReason,
      };
    } catch {
      req.vtonQuotaRefunded = false;
      req.vtonQuotaRefundSkippedReason = 'refund_error';
      return { refunded: false, skippedReason: 'refund_error' };
    }
  }

  async function lookupPreQuotaCachedResult(req) {
    if (
      hasInjectedSynthesizer ||
      !req.vtonAuth?.isAuthenticated ||
      !req.vtonAuth.userRow?.id ||
      req.vtonSynthesisParams?.forceRefresh
    ) {
      return null;
    }
    try {
      const cached = await lookupCachedVtonSynthesis(req.vtonSynthesisParams, { db: targetDb });
      if (!cached || isNoPictureVtonResult(cached)) return null;
      // A stored picture that can't be shown takes the full path, which drops it and makes a new one.
      if (!inspectUsablePicture(cached).ok) return null;
      return stripUnusableBasePicture(cached).result;
    } catch {
      return null;
    }
  }

  async function tryServeCachedVtonDirect(req, res, next) {
    const cached = await lookupPreQuotaCachedResult(req);
    if (!cached) return next();
    const qcCheck = evaluateCachedVtonQc(cached, req.vtonSynthesisParams, options.maxQcAttempts);
    if (!qcCheck.accepted) return next();
    if (res.destroyed || res.writableEnded || req.aborted) {
      return undefined;
    }
    const assertLiveConsent = req.vtonSynthesisParams?.assertLiveConsent;
    if (typeof assertLiveConsent === 'function') {
      try {
        await assertLiveConsent();
      } catch (err) {
        return next(err);
      }
      if (res.destroyed || res.writableEnded || req.aborted) {
        return undefined;
      }
    }
    void recordVtonTelemetryEvent(targetDb, {
      userId: req.vtonAuth?.userRow?.id ?? 0,
      feature: VTON_TELEMETRY_FEATURES.finalize,
      provider: cached.provider || 'gemini-vton',
      tier: 'final-360',
      latencyMs: 0,
      retried: false,
      fallbackReason: null,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({
      ...cached,
      ...qcCheck.qcFields,
      cached: true,
      quotaCharged: false,
    });
  }

  async function tryServeCachedVtonJob(req, res, next) {
    const cached = await lookupPreQuotaCachedResult(req);
    if (!cached) return next();
    if (res.destroyed || res.writableEnded || req.aborted) {
      return undefined;
    }
    const userId = req.vtonAuth?.userRow?.id ?? null;
    const synthParams = req.vtonSynthesisParams;
    try {
      const job = await enqueueVtonJob(targetDb, {
        userId,
        params: synthParams,
        garmentIds: req.vtonJobGarmentIds,
        quotaUnits: 0,
        quotaUserId: null,
        quotaTier: null,
        quotaRequestId: null,
        providerCallTracker: /** @type {any} */ (req).vtonProviderCallTracker || null,
        executor: async (reportProgress) => {
          if (typeof synthParams?.assertLiveConsent === 'function') {
            await synthParams.assertLiveConsent();
          }
          await reportProgress(92, '저장된 피팅 결과를 불러오고 있어요');
          await recordVtonTelemetryEvent(targetDb, {
            userId: userId ?? 0,
            feature: VTON_TELEMETRY_FEATURES.finalize,
            provider: cached.provider || 'gemini-vton',
            tier: 'final-360',
            latencyMs: 0,
            retried: false,
            fallbackReason: null,
          }).catch(() => {});
          return { ...cached, cached: true, quotaCharged: false };
        },
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(202).json({
        ok: true,
        job,
        quota: null,
        quotaCharged: false,
        cached: true,
      });
    } catch (err) {
      return next(err);
    }
  }

  void ensureVtonJobsTable(targetDb).catch(() => {});

  router.post(
    '/synthesize',
    requireVtonSessionOrSample,
    requireVtonSynthesizePermission,
    requireAiProcessingConsent,
    vtonJsonParser,
    prepareVtonSynthesisParams,
    tryServeCachedVtonDirect,
    attachJobGarmentIds,
    claimVtonAskMiddleware,
    enforceVtonDailyQuota,
    // 클라이언트 연결 종료 등으로 QC 미들웨어가 next() 없이 반환되면 차감한 횟수를 한도 안에서 환불한다.
    async (req, res, next) => {
      const settleDisconnectedAsk = async () => {
        const refundOutcome = await refundConsumedVtonQuota(req, 'vton_client_disconnected');
        await settleVtonAsk(req, {
          status: 'failed',
          progressPct: 100,
          stageLabel: refundOutcome.refunded
            ? '연결이 끊겨 AI 횟수를 자동 환불했어요'
            : '연결이 끊겨 가상 피팅을 완료하지 못했어요',
          errorMessage: 'vton_client_disconnected',
          quotaRefunded: refundOutcome.refunded,
        });
      };
      let handedOver = false;
      try {
        await vtonQualityControlMiddleware(req, res, (err) => {
          handedOver = true;
          return next(err);
        });
      } catch (err) {
        return next(err);
      }
      if (!handedOver && !res.writableEnded) {
        await settleDisconnectedAsk();
      }
    },
    async (req, res) => {
      const result = res.locals.vtonResult || {};
      if (res.writableEnded) {
        return undefined;
      }
      // 이미지가 없는 flatlay-fallback 응답이면 일일 환불 한도 안에서 한 번만 돌려준다.
      const isNoPictureFallback = isNoPictureVtonResult(result);
      const isCachedNoCharge =
        !isNoPictureFallback &&
        !req.vtonSynthesisParams?.forceRefresh &&
        Boolean(result.cached) &&
        Number(result.qcAttempts || 1) === 1 &&
        result.qcPassed !== false &&
        !result.frontOnlyDegraded;
      const hasConsumedQuota = Number(req.vtonQuotaUnitsConsumed || 0) > 0;
      const refundOutcome = isNoPictureFallback
        ? await refundConsumedVtonQuota(
            req,
            String(result.fallbackReason || result.qcStatus || 'vton_flatlay_fallback').slice(0, 120)
          )
        : isCachedNoCharge && hasConsumedQuota
          ? await refundConsumedVtonQuota(req, 'vton_cache_hit', { exemptFromRefundCap: true })
          : null;
      const responsePayload = isNoPictureFallback
        ? {
            ...result,
            quotaCharged: hasConsumedQuota,
            quotaRefunded: refundOutcome.refunded,
            ...(refundOutcome.skippedReason
              ? { quotaRefundSkippedReason: refundOutcome.skippedReason }
              : {}),
            stageLabel: refundOutcome.refunded
              ? '피팅 이미지를 만들지 못해 AI 횟수를 자동 환불했어요'
              : '피팅 이미지를 만들지 못해 기본 착장으로 전환했어요',
          }
        : isCachedNoCharge
          ? {
              ...result,
              quotaCharged: refundOutcome ? !refundOutcome.refunded : false,
            }
          : result.frontOnlyDegraded
            ? { ...result, quotaCharged: hasConsumedQuota, quotaRefunded: false }
            : result;
      const askSaved = await settleVtonAsk(req, {
        status: 'completed',
        progressPct: 100,
        stageLabel: isNoPictureFallback
          ? responsePayload.stageLabel
          : '가상 피팅이 완료되었어요',
        result: responsePayload,
        errorMessage: null,
        quotaRefunded: Boolean(responsePayload.quotaRefunded),
      });
      // 최종 응답 직전에 연결이 끊어졌으면 보내지 않고, 결과를 저장해 둔 askId 요청이 아닌 경우에만 환불한다.
      if (res.destroyed || res.writableEnded || req.aborted) {
        if (!res.writableEnded && !(askSaved && !isNoPictureFallback)) {
          await refundConsumedVtonQuota(req, 'vton_client_disconnected');
        }
        return undefined;
      }
      void recordVtonTelemetryEvent(targetDb, {
        userId: req.vtonAuth?.userRow?.id ?? 0,
        feature: VTON_TELEMETRY_FEATURES.finalize,
        provider: result.provider || 'gemini-vton',
        tier: 'final-360',
        latencyMs: result.latencyMs || 0,
        retried: Number(result.qcAttempts || 1) > 1,
        fallbackReason: result.fallbackReason || null,
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(responsePayload);
    }
  );

  const previewHandlers = createVtonPreviewRouteHandlers({
    targetDb,
    options,
    requireVtonSessionOrSample,
    requireVtonSynthesizePermission,
    requireAiProcessingConsent,
    checkVtonRateLimit,
    checkIpRateLimit,
    resolveClientIp,
    validateRequestedClosetScope,
    maxSynthesesPerWindow: MAX_SYNTHESES_PER_WINDOW,
    maxStatusPerWindow: MAX_STATUS_PER_WINDOW,
  });
  router.post('/preview', ...previewHandlers.previewMiddleware);
  router.get('/metrics', requireVtonSessionOrSample, previewHandlers.handleMetricsGet);

  // Wave 3 + Wave 5: Asynchronous VTON Job Queue (202 Accepted + Distributed Duplicate Lock + Auto Quota Refund)
  router.post(
    '/jobs',
    requireVtonSessionOrSample,
    requireVtonSynthesizePermission,
    requireAiProcessingConsent,
    vtonJsonParser,
    prepareVtonSynthesisParams,
    attachJobGarmentIds,
    tryServeCachedVtonJob,
    enforceVtonDailyQuota,
    async (req, res, next) => {
      const userId = req.vtonAuth?.userRow?.id ?? null;
      const synthParams = req.vtonSynthesisParams;
      const lockOwner = `vton-job-${crypto.randomBytes(6).toString('hex')}`;
      const slotSignature = Object.keys(synthParams?.slots || {})
        .sort()
        .map((k) => `${k}:${synthParams.slots[k]?.id ?? synthParams.slots[k]?.name ?? ''}`)
        .join('|');
      const lockHash = crypto
        .createHash('sha1')
        .update(`${userId ?? 'guest'}|${synthParams?.viewAngleDeg ?? 0}|${synthParams?.turnaroundSheet ? 'sheet' : 'single'}|${slotSignature}`)
        .digest('hex')
        .slice(0, 20);
      const lockKey = `vton:joblock:${userId ?? 'guest'}:${lockHash}`;
      const quotaUserId = req.vtonAuth?.userRow
        ? resolveQuotaUserIdForUser(req.vtonAuth.userRow, req.vtonAuth.userRow.id)
        : null;
      const consumedUnits = Number(req.vtonQuotaUnitsConsumed || 0);
      // The fitting was charged before the job was accepted: give it back when no job starts
      // (duplicate rejected, or queueing failed). Matters more now that demo visitors share one pool.
      const refundUnqueued = async (reason) => {
        return refundConsumedVtonQuota(req, reason, { exemptFromRefundCap: true });
      };

      let lockAcquired = false;
      let jobQueued = false;
      try {
        const lockResult = await acquireDistributedLock(targetDb, lockKey, {
          ownerId: lockOwner,
          ttlMs: 90_000,
        });
        if (!lockResult?.acquired) {
          const refundOutcome = await refundUnqueued('vton_job_duplicate');
          return res.status(409).json({
            ok: false,
            code: 'VTON_JOB_ALREADY_RUNNING',
            quotaRefunded: refundOutcome.refunded,
            error: '같은 코디를 이미 생성하고 있어요. 잠시만 기다려 주세요.',
          });
        }
        lockAcquired = true;

        const job = await enqueueVtonJob(targetDb, {
          userId,
          params: synthParams,
          garmentIds: /** @type {any} */ (req).vtonJobGarmentIds,
          quotaUnits: consumedUnits,
          quotaUserId,
          quotaTier: /** @type {any} */ (req).vtonQuotaTier || null,
          quotaRequestId: /** @type {any} */ (req).vtonQuotaRequestId || null,
          providerCallTracker: /** @type {any} */ (req).vtonProviderCallTracker || null,
          executor: async (reportProgress) => {
            const startedAt = Date.now();
            let pendingResult = null;
            try {
              // 작업 실행 직전에 회원의 최신 AI 처리 동의를 다시 확인한다.
              if (typeof synthParams?.assertLiveConsent === 'function') {
                await synthParams.assertLiveConsent();
              }
              await reportProgress(60, 'AI 피팅 모델이 착장을 렌더링하고 있어요');
              const synthesized = await synthesizeLook({
                ...synthParams,
                deferCacheWrite: true,
                cacheCommitOwner: 'job',
              });
              pendingResult = synthesized;
              let finalResult = synthesized;
              if (!isNoPictureVtonResult(synthesized)) {
                const pictureCheck = inspectUsablePicture(synthesized);
                if (pictureCheck.ok) {
                  const { result: checkedResult, droppedBase } =
                    stripUnusableBasePicture(synthesized);
                  await commitPendingVtonCache(synthesized, {
                    owner: 'job',
                    level: 'raster',
                    excludeKinds: droppedBase ? ['base'] : [],
                  });
                  pendingResult = null;
                  finalResult = checkedResult;
                } else {
                  discardPendingVtonCache(synthesized, { owner: 'job' });
                  pendingResult = null;
                  if (typeof invalidateCache === 'function' && finalResult.cacheKey) {
                    try {
                      await invalidateCache(finalResult.cacheKey);
                    } catch (err) {
                      console.warn(
                        '[VTON Job] Failed to invalidate cache entry:',
                        err?.message || err
                      );
                    }
                  }
                  finalResult = buildUnusablePictureFallback(finalResult, pictureCheck.reason);
                }
              } else {
                discardPendingVtonCache(synthesized, { owner: 'job' });
                pendingResult = null;
              }
              const isCachedNoCharge =
                !synthParams?.forceRefresh &&
                Boolean(finalResult?.cached) &&
                !isNoPictureVtonResult(finalResult);
              if (isCachedNoCharge) {
                if (consumedUnits > 0) {
                  const refundOutcome = await refundConsumedVtonQuota(req, 'vton_cache_hit', {
                    exemptFromRefundCap: true,
                  });
                  finalResult = {
                    ...finalResult,
                    quotaCharged: !refundOutcome.refunded,
                    quotaRefunded: refundOutcome.refunded,
                    ...(refundOutcome.skippedReason
                      ? { quotaRefundSkippedReason: refundOutcome.skippedReason }
                      : {}),
                  };
                } else {
                  finalResult = { ...finalResult, quotaCharged: false };
                }
              }
              await reportProgress(92, '배경과 조명을 자연스럽게 마무리하고 있어요');
              await recordVtonTelemetryEvent(targetDb, {
                userId: userId ?? 0,
                feature: VTON_TELEMETRY_FEATURES.finalize,
                provider: finalResult?.provider || 'gemini-vton',
                tier: 'final-360',
                latencyMs: Number(finalResult?.latencyMs) || Math.max(0, Date.now() - startedAt),
                retried: Number(finalResult?.qcAttempts || 1) > 1,
                fallbackReason: finalResult?.fallbackReason || null,
              }).catch(() => {});
              return finalResult;
            } catch (err) {
              // 동의 철회 오류는 동의 코드 사유로 실패시켜 기존 환불 경로를 탄다.
              if (isAiConsentRequiredError(err)) {
                throw createAiConsentRequiredError(AI_CONSENT_REQUIRED_CODE);
              }
              throw err;
            } finally {
              if (pendingResult) {
                discardPendingVtonCache(pendingResult, { owner: 'job' });
                pendingResult = null;
              }
              await releaseDistributedLock(targetDb, lockKey, lockOwner).catch(() => {});
            }
          },
        });
        jobQueued = true;
        res.setHeader('Cache-Control', 'private, no-store');
        return res.status(202).json({
          ok: true,
          job,
          quota: req.vtonQuota || null,
        });
      } catch (err) {
        if (!jobQueued) await refundUnqueued('vton_job_not_queued');
        if (lockAcquired) {
          await releaseDistributedLock(targetDb, lockKey, lockOwner).catch(() => {});
        }
        return next(err);
      }
    }
  );

  function canAccessVtonJob(req, job) {
    if (!job) return false;
    if (job.userId === null) return true;
    const isAdmin = req.vtonAuth?.roleCode === 'admin' || req.vtonAuth?.userRow?.role === 'admin';
    if (isAdmin) return true;
    return Number(req.vtonAuth?.userRow?.id || 0) === Number(job.userId);
  }

  router.get('/jobs/:id', requireVtonSessionOrSample, async (req, res, next) => {
    try {
      const job = await getVtonJobById(targetDb, req.params.id);
      if (!job) {
        return res.status(404).json({ ok: false, error: '피팅 작업을 찾을 수 없습니다.' });
      }
      if (!canAccessVtonJob(req, job)) {
        return res.status(403).json({ ok: false, error: '해당 피팅 작업에 접근할 수 없습니다.' });
      }
      const checkedJob = await hideDepartedPicture(req, job);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({ ok: true, job: checkedJob });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/jobs/:id/stream', requireVtonSessionOrSample, async (req, res, next) => {
    try {
      const job = await getVtonJobById(targetDb, req.params.id);
      if (!job) {
        return res.status(404).json({ ok: false, error: '피팅 작업을 찾을 수 없습니다.' });
      }
      if (!canAccessVtonJob(req, job)) {
        return res.status(403).json({ ok: false, error: '해당 피팅 작업에 접근할 수 없습니다.' });
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const writeEvent = (snapshot) => {
        res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
      };

      const jobStreamIdleTimeoutMs =
        Number(options.jobStreamIdleTimeoutMs) > 0
          ? Number(options.jobStreamIdleTimeoutMs)
          : 95_000;
      let closed = false;
      let lastSentKey = '';
      /** @type {ReturnType<typeof setInterval> | null} */
      let keepAliveTimer = null;
      /** @type {ReturnType<typeof setTimeout> | null} */
      let idleTimer = null;
      /** @type {() => void} */
      let unsubscribe = () => {};

      const isTerminalStatus = (status) => status === 'completed' || status === 'failed';

      const closeStream = () => {
        if (closed) return;
        closed = true;
        if (keepAliveTimer) {
          clearInterval(keepAliveTimer);
          keepAliveTimer = null;
        }
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        unsubscribe();
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      };

      const resetIdleTimer = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
        }
        idleTimer = setTimeout(() => {
          closeStream();
        }, jobStreamIdleTimeoutMs);
        idleTimer.unref?.();
      };

      let sendQueue = Promise.resolve();

      const enqueueSnapshot = (
        snapshot,
        { refreshClosets = true, skipIfUnchanged = false } = {}
      ) => {
        if (closed || !snapshot || res.writableEnded || res.destroyed) {
          return sendQueue;
        }
        sendQueue = sendQueue
          .then(async () => {
            if (closed || !snapshot || res.writableEnded || res.destroyed) return;
            const snapshotKey = `${snapshot.status}|${snapshot.progressPct}|${snapshot.updatedAt || ''}|${snapshot.stageLabel || ''}`;
            if (skipIfUnchanged && !isTerminalStatus(snapshot.status) && snapshotKey === lastSentKey) {
              return;
            }
            let checked;
            try {
              checked = await hideDepartedPicture(req, snapshot, { refreshClosets });
            } catch {
              closeStream();
              return;
            }
            if (closed || !checked || res.writableEnded || res.destroyed) return;
            lastSentKey = `${checked.status}|${checked.progressPct}|${checked.updatedAt || ''}|${checked.stageLabel || ''}`;
            writeEvent(checked);
            if (isTerminalStatus(checked.status)) {
              closeStream();
              return;
            }
            resetIdleTimer();
          })
          .catch(() => {
            closeStream();
          });
        return sendQueue;
      };

      req.on('close', closeStream);
      res.on('close', closeStream);

      await enqueueSnapshot(job, { refreshClosets: false });
      if (closed) return;

      unsubscribe = subscribeVtonJobUpdates(job.id, (updated) => {
        void enqueueSnapshot(updated, { refreshClosets: true });
      });

      keepAliveTimer = setInterval(() => {
        if (closed || res.writableEnded || res.destroyed) {
          closeStream();
          return;
        }
        res.write(': ping\n\n');
      }, 15000);
      keepAliveTimer.unref?.();

      // 구독 직전에 끝난 작업 이벤트를 놓치지 않도록 구독 후 한 번 더 조회해요.
      let reReadSucceeded = false;
      let latest = null;
      try {
        latest = await getVtonJobById(targetDb, job.id);
        reReadSucceeded = true;
      } catch {
        reReadSucceeded = false;
      }
      if (closed) return;
      if (reReadSucceeded && !latest) {
        closeStream();
        return;
      }
      if (latest) {
        await enqueueSnapshot(latest, { refreshClosets: true, skipIfUnchanged: true });
      }
    } catch (err) {
      return next(err);
    }
  });

  const qcLogJsonParser = express.json({ limit: '64kb' });

  router.post('/qc-failure-log', requireVtonSessionOrSample, qcLogJsonParser, (req, res) => {
    const ipRate = checkIpRateLimit(`vton:qclog:${resolveClientIp(req)}`, MAX_QC_LOG_PER_WINDOW);
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      return res.status(429).json({
        error: `QC 로그 기록 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: '유효한 JSON 로그 본문이 필요합니다.' });
    }

    const cleanText = (val, maxLen) =>
      typeof val === 'string' ? sanitizeQcLogString(val, maxLen) : '';
    const rawCombo = cleanText(body.comboHash ?? body.outfitComboId, 128);
    const rawHash = cleanText(body.avatarConfigHash, 64);
    const rawProvider = cleanText(body.provider, 64);
    const rawModel = cleanText(body.model, 96);
    const record = {
      comboHash: rawCombo || 'unknown',
      avatarConfigHash: rawHash || null,
      attempts: Math.max(1, Math.min(10, Math.round(Number(body.attempts) || 3))),
      reasons: Array.isArray(body.reasons)
        ? body.reasons
            .map((r) => cleanText(r, 160))
            .filter(Boolean)
            .slice(0, 24)
        : ['qc_front_only_fallback'],
      failedAngles: Array.isArray(body.failedAngles)
        ? body.failedAngles
            .map((a) => Number(a))
            .filter((a) => Number.isFinite(a))
            .slice(0, 8)
        : [0],
      equippedSlots: Array.isArray(body.equippedSlots)
        ? body.equippedSlots
            .map((s) => cleanText(s, 48))
            .filter(Boolean)
            .slice(0, 24)
        : [],
      handedness: cleanText(body.handedness, 16).toLowerCase() === 'left' ? 'left' : 'right',
      frontOnlyFallback: body.frontOnlyFallback !== false,
      provider: rawProvider || 'client-vton-qc',
      model: rawModel || null,
    };

    const logged = appendVtonQcFailureLog(record, options.qcLogFilePath);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({ ok: Boolean(logged), logged: Boolean(logged) });
  });

  router.use((_req, res) => {
    res.status(404).json({ error: 'VTON API endpoint not found' });
  });

  router.use(async (err, req, res, _next) => {
    // 동기 합성 중 동의가 철회되면 즉시 멈추고 428로 응답한다. 첫 호출 전 철회만 한도 밖에서 환불한다.
    if (isAiConsentRequiredError(err)) {
      const tracker = /** @type {{ wasCalled?: () => boolean } | null} */ (
        req?.vtonProviderCallTracker
      );
      const refundSpec = resolveConsentWithdrawalRefund(
        Boolean(typeof tracker?.wasCalled === 'function' && tracker.wasCalled())
      );
      const refundOutcome = await refundConsumedVtonQuota(req, refundSpec.reason, {
        exemptFromRefundCap: refundSpec.exemptFromRefundCap,
      });
      await settleVtonAsk(req, {
        status: 'failed',
        progressPct: 100,
        stageLabel: refundOutcome.refunded
          ? '생성에 실패해 AI 횟수를 자동 환불했어요'
          : '가상 피팅 생성에 실패했어요',
        errorMessage: err instanceof Error ? err.message : String(err || AI_CONSENT_REQUIRED_CODE),
        quotaRefunded: refundOutcome.refunded,
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
    }
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      return res.status(413).json({
        error: '요청 데이터 크기가 허용 한도(15MB)를 초과했습니다.',
      });
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({
        error: '유효하지 않은 JSON 형식입니다.',
      });
    }
    const refundOutcome = await refundConsumedVtonQuota(req, 'vton_direct_failed');
    const errorText = refundOutcome.refunded
      ? 'VTON 요청 처리 중 오류가 발생해 AI 횟수를 자동 환불했어요.'
      : 'VTON 요청 처리 중 오류가 발생했습니다.';
    await settleVtonAsk(req, {
      status: 'failed',
      progressPct: 100,
      stageLabel: refundOutcome.refunded
        ? '생성에 실패해 AI 횟수를 자동 환불했어요'
        : '가상 피팅 생성에 실패했어요',
      errorMessage: errorText,
      quotaRefunded: refundOutcome.refunded,
    });
    return res.status(500).json({
      error: errorText,
      quotaRefunded: refundOutcome.refunded,
      ...(refundOutcome.skippedReason
        ? { quotaRefundSkippedReason: refundOutcome.skippedReason }
        : {}),
    });
  });

  return router;
}
