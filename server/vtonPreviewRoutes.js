/**
 * server/vtonPreviewRoutes.js
 * ---------------------------------------------------------------------------
 * Modular route registrar for Phase 0/2 MeanFlow endpoints:
 *   - POST /api/vton/preview  (auth/RBAC + IP & daily rate-limit BEFORE 512kb JSON parse,
 *     PII-stripped allowlisted GPU payload, VESFlow modesty lock & fallback chain)
 *   - GET  /api/vton/metrics  (strictly admin-only Phase 0 Go/No-Go telemetry)
 */

import express from 'express';
import {
  VTON_TELEMETRY_FEATURES,
  recordVtonTelemetryEvent,
  summarizeVtonPhase0Metrics,
} from './vtonTelemetryService.js';
import {
  resolveMeanflowPreviewConfig,
  synthesizeFastPreviewWithFallback,
} from './meanflowPreviewAdapter.js';
import { resolveMeanflowTurnaroundConfig } from './meanflowTurnaroundAdapter.js';
import {
  AI_CONSENT_REQUIRED_STATUS,
  buildAiConsentRequiredBody,
  createAiConsentRequiredError,
  hasLiveAiProcessingConsent,
} from './aiProcessingConsent.js';

const DAILY_PREVIEW_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_USER_DAILY_PREVIEW_CAP = 60;
const MAX_PREVIEW_SLOTS = 32;
const VALID_STYLE_MODES = new Set(['photorealistic', 'stylized_isometric']);

const MAX_IMAGE_URL_LEN = 2048;

function sanitizeSlotImageUrl(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_IMAGE_URL_LEN) return undefined;
  if (trimmed.startsWith('https://') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return trimmed;
  }
  return undefined;
}

function sanitizeSlotEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cleanStr = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
  return {
    id: raw.id !== undefined && raw.id !== null ? String(raw.id).slice(0, 40) : undefined,
    name: cleanStr(raw.name, 120),
    category: cleanStr(raw.category, 60),
    sub_category: cleanStr(raw.sub_category, 60),
    color: cleanStr(raw.color, 60),
    tags: cleanStr(raw.tags, 160),
    image_url: sanitizeSlotImageUrl(raw.image_url),
  };
}

export function sanitizePreviewPayload(rawBody) {
  const slotsOut = {};
  if (rawBody?.slots && typeof rawBody.slots === 'object' && !Array.isArray(rawBody.slots)) {
    for (const [k, v] of Object.entries(rawBody.slots).slice(0, MAX_PREVIEW_SLOTS)) {
      const cleanKey = String(k).trim().slice(0, 40);
      const entry = sanitizeSlotEntry(v);
      if (cleanKey && entry) slotsOut[cleanKey] = entry;
    }
  }
  const rawProf =
    rawBody?.profile && typeof rawBody.profile === 'object' && !Array.isArray(rawBody.profile)
      ? rawBody.profile
      : {};
  // Allowlist anthropometrics only — never forward portraitDataUrl/personReferenceUrl PII
  const profileOut = {
    heightCm: Number.isFinite(Number(rawProf.heightCm)) ? Number(rawProf.heightCm) : undefined,
    weightKg: Number.isFinite(Number(rawProf.weightKg)) ? Number(rawProf.weightKg) : undefined,
    bodyShape: typeof rawProf.bodyShape === 'string' ? rawProf.bodyShape.slice(0, 40) : undefined,
    gender: typeof rawProf.gender === 'string' ? rawProf.gender.slice(0, 20) : undefined,
    skinToneHex:
      typeof rawProf.skinToneHex === 'string' ? rawProf.skinToneHex.slice(0, 16) : undefined,
    personalColor:
      typeof rawProf.personalColor === 'string' ? rawProf.personalColor.slice(0, 40) : undefined,
  };
  const rawStyle = String(rawBody?.styleMode || '').trim();
  return {
    slots: slotsOut,
    profile: profileOut,
    styleMode: VALID_STYLE_MODES.has(rawStyle) ? rawStyle : 'photorealistic',
    nfe: rawBody?.nfe,
  };
}

function createDailyPreviewLimiter(maxPerDay = DEFAULT_USER_DAILY_PREVIEW_CAP) {
  /** @type {Map<string, { windowStart: number; count: number }>} */
  const buckets = new Map();
  return function checkDailyPreviewCap(userKey) {
    const now = Date.now();
    const limit = Math.max(
      1,
      Math.round(Number(process.env.MEANFLOW_PREVIEW_DAILY_LIMIT) || maxPerDay)
    );
    const entry = buckets.get(userKey);
    if (!entry || now - entry.windowStart > DAILY_PREVIEW_WINDOW_MS) {
      if (buckets.size >= 2048) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      buckets.set(userKey, { windowStart: now, count: 1 });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (entry.count >= limit) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((entry.windowStart + DAILY_PREVIEW_WINDOW_MS - now) / 1000)
      );
      return { allowed: false, retryAfterSec };
    }
    entry.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}

function isAdminAuth(vtonAuth) {
  return Boolean(
    vtonAuth?.isAuthenticated &&
      (vtonAuth.roleCode === 'admin' || vtonAuth.userRow?.role === 'admin')
  );
}

export function buildMeanflowCapabilityStatus(options = {}) {
  const previewCfg = options.meanflowPreviewConfig || resolveMeanflowPreviewConfig();
  const turnaroundCfg = options.meanflowTurnaroundConfig || resolveMeanflowTurnaroundConfig();
  return {
    previewConfigured: Boolean(previewCfg.configured),
    previewCanaryPct: previewCfg.canaryPct,
    previewNfe: previewCfg.nfe,
    turnaroundConfigured: Boolean(turnaroundCfg.configured),
  };
}

function createPreviewAuthGuard(options, requireVtonSynthesizePermission) {
  return function enforcePreviewAuth(req, res, next) {
    if (!req.vtonAuth?.isAuthenticated) {
      const allowLocalMockSample =
        process.env.VTON_ALLOW_MOCK_SAMPLE === 'true' && process.env.NODE_ENV !== 'production';
      const cap = buildMeanflowCapabilityStatus(options);
      const mustBlockGuest =
        !allowLocalMockSample &&
        (process.env.NODE_ENV === 'production' ||
          cap.previewConfigured ||
          Boolean(options.enforceSampleAuthGate));
      if (mustBlockGuest) {
        return res.status(401).json({
          error: 'AUTH_REQUIRED_FOR_VTON',
          code: 'AUTH_REQUIRED_FOR_VTON',
          message: '로그인 후 AI 빠른 프리뷰를 이용할 수 있습니다.',
        });
      }
    }
    return requireVtonSynthesizePermission(req, res, next);
  };
}

function createPreviewRateLimiter(deps, checkDailyCap) {
  const { checkVtonRateLimit, resolveClientIp, maxSynthesesPerWindow } = deps;
  return async function enforcePreviewRateLimit(req, res, next) {
    const ipRate = await checkVtonRateLimit(
      `vton:preview:${resolveClientIp(req)}`,
      maxSynthesesPerWindow
    );
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      return res.status(429).json({
        error: `프리뷰 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }
    const userKey = req.vtonAuth?.userRow?.id
      ? `user:${req.vtonAuth.userRow.id}`
      : `guest:${resolveClientIp(req)}`;
    const daily = checkDailyCap(userKey);
    if (!daily.allowed) {
      res.setHeader('Retry-After', String(daily.retryAfterSec));
      return res.status(429).json({
        error: '오늘 빠른 프리뷰 이용 한도에 도달했습니다.',
        code: 'DAILY_PREVIEW_QUOTA_EXCEEDED',
        retryAfterSec: daily.retryAfterSec,
      });
    }
    return next();
  };
}

function createPreviewPostHandler(deps) {
  const { targetDb, options, resolveClientIp, validateRequestedClosetScope } = deps;
  return async function handlePreviewPost(req, res) {
    const body = req.body;
    if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
      return res.status(400).json({ error: '유효한 JSON 요청 본문이 필요합니다.' });
    }
    const payload = body || {};
    const requestedCloset = payload.closet ?? payload.closetOwner ?? req.query?.closet;
    const scopeCheck = validateRequestedClosetScope(req.vtonAuth, requestedCloset);
    if (!scopeCheck.ok) return res.status(scopeCheck.status).json({ error: scopeCheck.error });

    const userKey = req.vtonAuth?.userRow?.id
      ? `user:${req.vtonAuth.userRow.id}`
      : `guest:${resolveClientIp(req)}`;
    const safeInput = sanitizePreviewPayload(payload);

    // 로그인 회원은 외부 프리뷰 제공자를 호출하기 직전에 최신 AI 처리 동의를 다시 확인한다.
    const signedInUserId = req.vtonAuth?.isAuthenticated
      ? (req.vtonAuth.userRow?.id ?? null)
      : null;
    const checkLiveConsent = async () => {
      if (!req.vtonAuth?.isAuthenticated) return true;
      return hasLiveAiProcessingConsent(targetDb, signedInUserId);
    };
    if (!(await checkLiveConsent())) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
    }

    let consentWithdrawn = false;
    let meanflowAttempted = false;
    const baseMeanflowFetch =
      typeof options.meanflowFetchImpl === 'function'
        ? options.meanflowFetchImpl
        : globalThis.fetch;
    const guardedMeanflowFetchImpl =
      req.vtonAuth?.isAuthenticated && typeof baseMeanflowFetch === 'function'
        ? async (url, init) => {
            meanflowAttempted = true;
            return baseMeanflowFetch(url, init);
          }
        : options.meanflowFetchImpl;
    const guardedGeminiFastPreviewImpl =
      typeof options.geminiFastPreviewImpl === 'function'
        ? async (gemParams) => {
            // MeanFlow 시도 후 Gemini 폴백으로 넘어갈 때 최신 동의를 다시 확인한다.
            if (meanflowAttempted && !(await checkLiveConsent())) {
              consentWithdrawn = true;
              throw createAiConsentRequiredError();
            }
            return options.geminiFastPreviewImpl(gemParams);
          }
        : undefined;

    const outcome = await synthesizeFastPreviewWithFallback(
      { ...safeInput, userKey },
      {
        config: options.meanflowPreviewConfig,
        fetchImpl: guardedMeanflowFetchImpl,
        geminiFastPreviewImpl: guardedGeminiFastPreviewImpl,
      }
    );
    if (consentWithdrawn) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
    }
    await recordVtonTelemetryEvent(targetDb, {
      userId: req.vtonAuth?.userRow?.id ?? 0,
      feature: VTON_TELEMETRY_FEATURES.preview,
      provider: outcome.provider,
      tier: outcome.tier,
      latencyMs: outcome.latencyMs,
      nfe: outcome.nfe,
      retried: false,
      fallbackReason: outcome.fallbackReason,
      safetyMode: outcome.safetyMode,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(outcome);
  };
}

function createMetricsGetHandler(deps) {
  const { targetDb, options, checkIpRateLimit, resolveClientIp, maxStatusPerWindow } = deps;
  return async function handleMetricsGet(req, res, next) {
    if (!req.vtonAuth?.isAuthenticated) {
      return res.status(401).json({ error: '로그인이 필요합니다.' });
    }
    if (!isAdminAuth(req.vtonAuth)) {
      return res.status(403).json({
        error: '관리자만 VTON 계측 지표를 조회할 수 있습니다.',
        code: 'ADMIN_REQUIRED',
      });
    }
    const ipRate = checkIpRateLimit(`vton:metrics:${resolveClientIp(req)}`, maxStatusPerWindow);
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      return res.status(429).json({
        error: `요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }
    try {
      const windowDays = Number(req.query?.windowDays) || 30;
      const metrics = await summarizeVtonPhase0Metrics(targetDb, { windowDays });
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        ok: true,
        metrics,
        meanflow: buildMeanflowCapabilityStatus(options),
      });
    } catch (err) {
      return next(err);
    }
  };
}

export function createVtonPreviewRouteHandlers(deps) {
  const {
    options,
    requireVtonSessionOrSample,
    requireVtonSynthesizePermission,
    requireAiProcessingConsent,
  } = deps;
  const previewJsonParser = express.json({ limit: '512kb' });
  const checkDailyCap = createDailyPreviewLimiter(options.maxDailyPreviewsPerUser);
  const enforcePreviewAuth = createPreviewAuthGuard(options, requireVtonSynthesizePermission);
  const enforcePreviewRateLimit = createPreviewRateLimiter(deps, checkDailyCap);
  const handlePreviewPost = createPreviewPostHandler(deps);
  const handleMetricsGet = createMetricsGetHandler(deps);

  return {
    previewMiddleware: [
      requireVtonSessionOrSample,
      enforcePreviewAuth,
      // Fast preview sends body measurements/profile to MeanFlow or Gemini: same consent.
      ...(typeof requireAiProcessingConsent === 'function' ? [requireAiProcessingConsent] : []),
      enforcePreviewRateLimit,
      previewJsonParser,
      handlePreviewPost,
    ],
    handleMetricsGet,
  };
}
