import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  ACCESSORY_JEWELRY_CATALOG,
  getPersonalColorLabels,
  resolveManifestSlotAndGlb,
} from '../src/shared/garmentTaxonomy.js';
import { SEASONAL_120_CATALOG } from '../src/shared/seasonal120Catalog.js';
import db, {
  DATA_DIR,
  DB_DIALECT,
  OUTBOX_DIR,
  initDb,
  normalizeHandednessConfig,
  saveServerProfileConfig,
  storage,
} from './db.js';
import { resolvePublicOrigin, verifyGoogleIdTokenJwks } from './googleOAuthService.js';
import { classifyInBodyType } from '../src/shared/inbodyBodyType.js';
import {
  STARTER_CAPSULE_NOTE_TAG,
  computeOnboardingSummary,
} from '../src/shared/onboardingStarterCapsule.js';
import { mountOnboardingRoutes } from './onboardingRoutes.js';
import {
  getConsentedUserIdSet,
  mountAiConsentRoutes,
  parseConsentUserId,
} from './aiProcessingConsent.js';
import { mountClosetRoutes } from './closetRoutes.js';
import {
  buildWishlistClosetKey,
  ensureUserPersonalAndWishlistClosets,
  getAuthorizedClosetsForUser,
  isWishlistClosetKey,
  OWN_STARTER_ROW_SQL,
} from './closetService.js';
import {
  SITE_DEMO_ROLE_CODE,
  getAdminContactEmail,
  getUserRbacContext,
  hasPermission,
} from './rbac.js';
import { computeBodyMetrics, normalizeBodyShapeKey } from './wardrobeStatsAndGenerator.js';
import {
  EMAIL_OTP_COOLDOWN_MS,
  addCbtAllowlistEmail,
  createCbtInviteCode,
  deleteCbtInviteCode,
  ensureCbtGateTables,
  isCbtGateEnabled,
  listCbtAllowlistEmails,
  listCbtInviteCodes,
  removeCbtAllowlistEmail,
} from './cbtGateService.js';
import {
  buildSignedFeedbackApprovalUrl,
  buildSignedFeedbackAttachmentUrls,
  buildSignedFeedbackScreenshotUrl,
  createFeedbackReport,
  ensureCbtFeedbackTable,
  getCbtDailyHealthStats,
  getFeedbackById,
  getPendingBatchForTriage,
  listFeedbackReports,
  updateFeedbackTriage,
  verifyFeedbackScreenshotToken,
} from './cbtFeedbackService.js';
import {
  dispatchCbtInstantTriageWorkflow,
  registerCbtApprovalRoutes,
} from './cbtApprovalService.js';
import {
  A2UI_OPS_CATALOG_ID,
  buildCbtAnalyticsDiagnosticA2uiMessages,
  buildCbtFeedbackTriageA2uiMessages,
} from './a2uiOpsBuilder.js';
import {
  computeCbtAnalyticsReport,
  ensureProductAnalyticsTables,
} from './productAnalyticsService.js';
import { ensureUserStateTables } from './userStateService.js';
import { ensureAiQuotaTable } from './aiQuotaService.js';
import { ensureVtonJobsTable } from './vtonJobService.js';
import { ensurePendingStorageDeletionsTable } from './pendingStorageDeletionService.js';
import {
  BILLING_PLANS,
  ensureBillingTables,
  getBillingProviderConfig,
  processPortoneWebhookEvent,
  resolveEffectiveSubscription,
  verifyPortoneWebhookSignature,
} from './billingService.js';
import {
  ensurePushTables,
  getVapidConfig,
  pruneExpiredPushSubscription,
} from './pushNotificationService.js';
import {
  queryAudienceCandidates,
  registerDailyReminderRoutes,
} from './dailyReminderRoutes.js';
import { registerBillingAndAccountRoutes } from './billingAndAccountRouter.js';
import { ensureDevHqTables, registerDevHqRoutes } from './devHqRouter.js';
import { registerHqRetentionPreviewRoute } from './devHqRetentionPreview.js';
import { resolveChairmanRecipient } from './devHqReportMailer.js';
import {
  createMemberReturnRecorder,
  ensureMemberReturnTable,
  registerMemberReturnRoute,
} from './memberReturnService.js';
import { createOfficePlatformRouter } from './officePlatformRouter.js';
import { resolveDevBoardReader } from './devBoardAccess.js';
import { createHqRouter } from './hq/hqRouter.js';
import { createPartnerApiRouter } from './partnerApi/routes.js';
import { getServerGeminiClient } from './geminiClient.js';
import { registerOpsBriefingRoutes } from './opsBriefingRouter.js';
import { configureGeminiCostLedger } from './geminiCostLedger.js';
import { registerPhase1Routes } from './phase1Router.js';
import { registerPhase2Routes } from './phase2Router.js';
import { registerPhase3PublicWebhooks, registerPhase3Routes } from './phase3Router.js';
import { registerNewsletterRoutes } from './routes/newsletterRoutes.js';
import { createNewsletterSupport } from './routes/newsletterSupport.js';
import {
  ensureMinigameLeaderboardTable,
  registerMinigameRoutes,
} from './routes/minigameRoutes.js';
import { registerMapsRoutes } from './routes/mapsRoutes.js';
import { requireMultiAdd } from './multiAdd.js';
import { registerGarmentIngestRoutes } from './routes/garmentIngestRoutes.js';
import { registerGarmentCrudRoutes } from './routes/garmentCrudRoutes.js';
import { registerGarmentItemRoutes } from './routes/garmentItemRoutes.js';
import { registerGarmentLifeRoutes } from './routes/garmentLifeRoutes.js';
import { registerShoppingRoutes } from './routes/shoppingRoutes.js';
import { registerOutfitRoutes } from './routes/outfitRoutes.js';
import { registerCalendarRoutes } from './routes/calendarRoutes.js';
import { registerPackingListRoutes } from './routes/packingListRoutes.js';
import { registerAuthEmailSignupRoutes } from './routes/authEmailSignupRoutes.js';
import { registerAuthLegacyAndLoginRoutes } from './routes/authLegacyAndLoginRoutes.js';
import { registerAuthPasswordResetRoutes } from './routes/authPasswordResetRoutes.js';
import { registerAuthOAuthRoutes } from './routes/authOAuthRoutes.js';
import {
  registerAuthSessionAndUploadsRoutes,
  registerUserStateAndTelemetryRoutes,
} from './routes/authSessionAndUserStateRoutes.js';
import {
  purgeExpiredOnboardingDemoVisitors,
  registerAuthAccountProfileRoutes,
} from './routes/authAccountProfileRoutes.js';
import { registerChildProfileRoutes } from './routes/childProfileRoutes.js';
import { registerPickupRoutes } from './routes/pickupRoutes.js';
import { registerAdminCoreRoutes } from './routes/adminCoreRoutes.js';
import {
  registerAnalyticsRoutes,
  registerWeatherRoutes,
} from './routes/wardrobeInsightsRoutes.js';
import {
  escapeIcsText,
  parseGarmentRow,
  safeParseJsonArray,
  sanitizeGarmentDetailsInput,
  sanitizeOwnerPrefix,
  sanitizeSafeHttpsUrl,
  saveDataUrlImage,
  unlinkUploadIfUnreferenced,
} from './garmentMediaHelpers.js';
import { ensureAiCredentialTables } from './aiCredentialService.js';
import { ensureAuthenticityTables } from './authenticity/authenticityService.js';
import { ensureMcpOAuthTables } from './mcpRemoteServer.js';
import { createGeminiAntiSpoofChecker } from './possessionAntiSpoofService.js';
import { ensurePossessionProofTable } from './possessionProofService.js';
import { ensureProgressionTables } from './progressionService.js';
import {
  consumeDistributedRateLimit,
  ensureScaleGuardTables,
} from './rateLimitStore.js';
import { ensureClosetAiHistoryTables } from './closetAiHistoryRepository.js';
import { ensureGarmentChangeTable } from './garmentChangeHistoryService.js';
import { ensureGarmentLifeEventTable } from './garmentLifeEventService.js';
import { ensureIdempotencyTable } from './idempotencyStore.js';
import { ensurePickupTables, isPickupRequestsEnabled } from './pickupService.js';
import { hashSessionToken, sessionTokenLookupKeys } from './sessionTokenStore.js';

/** Non-secret session reference used to bind a waiting sign-out to one session. */
export function sessionRef(token) {
  if (typeof token !== 'string' || !token) return null;
  return crypto
    .createHash('sha256')
    .update(`ainventory-session-ref-v1:${token}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
}

/**
 * Whole seconds since a session was made, rounded down by up to a second because the stored
 * time has no fractions. Null when the time can't be read.
 */
export function sessionAgeSec(createdAt, nowMs = Date.now()) {
  const raw = String(createdAt ?? '').trim();
  if (!raw) return null;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((nowMs - ms) / 1000) - 1);
}

export { safeParseJsonArray };

await initDb();
await ensureCbtGateTables(db);
await ensureCbtFeedbackTable(db);
await ensureProductAnalyticsTables(db);
await ensureUserStateTables(db);
await ensureIdempotencyTable(db);
await ensureAiQuotaTable(db);
await ensureVtonJobsTable(db);
await ensurePendingStorageDeletionsTable(db);
await ensureBillingTables(db);
await ensurePushTables(db);
await ensureScaleGuardTables(db);
await ensureDevHqTables(db);
await ensurePossessionProofTable(db);
await ensureProgressionTables(db);
await ensureAiCredentialTables(db);
await ensureClosetAiHistoryTables(db);
await ensureMcpOAuthTables(db);
await ensureAuthenticityTables(db);
await ensureMinigameLeaderboardTable(db);
await ensurePickupTables(db);
await ensureGarmentLifeEventTable(db);
await ensureMemberReturnTable(db);
await ensureGarmentChangeTable(db);

// Curated 4-Season + Multi-Part Accessories & Jewelry Capsule Catalog
export const SAMPLE_CAPSULE_CATALOG = [
  ...SEASONAL_120_CATALOG,
  ...ACCESSORY_JEWELRY_CATALOG,
].map((item) => ({
  key: item.key,
  name: item.name,
  name_en: item.name_en,
  category: item.category,
  subcategory: item.subcategory,
  fabric: item.fabric,
  material_key: item.material_key || null,
  color_name: item.color_name,
  color_hex: item.color_hex,
  primary_season: item.primary_season,
  seasons: item.seasons,
  min_temp: item.min_temp,
  max_temp: item.max_temp,
  water_resistant: item.water_resistant,
  formality: item.formality,
  brand: item.brand,
  price: item.price,
  image_url: item.image_url,
  sleeveLength: item.sleeveLength,
  hemLength: item.hemLength,
  shoeExposure: item.shoeExposure,
  layerOrder: item.layerOrder,
}));

const LEGACY_SAMPLE_KEY_ALIASES = {
  sample_trench: 's4_spring_01_beige_trench',
  sample_coat: 's4_winter_06_camel_cashmere_coat',
  sample_knit_navy: 's4_autumn_12_navy_merino_knit',
  sample_shirt_white: 's4_spring_09_white_poplin_shirt',
  sample_slacks_charcoal: 's4_autumn_18_charcoal_wide_slacks',
  sample_denim_indigo: 's4_autumn_17_raw_selvedge_denim',
  sample_sneakers_white: 's4_spring_26_white_court_sneakers',
  sample_muffler_camel: 's4_autumn_32_burgundy_wool_muffler',
  sample_briefcase_brown: 's4_autumn_30_brown_leather_briefcase',
  sample_gloves_leather: 's4_winter_31_black_nappa_gloves',
};

// Rate limiting memory store with bounded sweep (OTPs and reset tokens are DB-backed)
const rateBuckets = new Map();
const RESEND_COOLDOWN_MS = EMAIL_OTP_COOLDOWN_MS;
const WINDOW_MS = 10 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_DISPATCH_PER_WINDOW = 5;
const MAX_VERIFY_FAILS_PER_WINDOW = 5;
const MAX_AUTH_ATTEMPTS_PER_WINDOW = 15;
const MAX_GARMENT_WRITES_PER_WINDOW = 60;
const MAX_SHOPPING_ANALYSES_PER_WINDOW = 45;
const MAX_WARDROBE_REGEN_PER_WINDOW = 10;
const MAX_ANALYTICS_READS_PER_WINDOW = 120;
const MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW = 15;
const MAX_MAP_ENTRIES = 2000;
const MIN_PASSWORD_LEN = 6;
const MAX_PASSWORD_LEN = 128;

let appleJwksCache = { fetchedAt: 0, keys: [] };
let appleJwksInflight = null;
let lastAppleJwksMissRefreshAt = 0;
let lastDistributedRateLimitWarnAt = 0;

function isDevOtpPreviewAllowed() {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_OTP_PREVIEW === 'true';
}

function sweepBoundedMap(map, ttlMs = WINDOW_MS) {
  const now = Date.now();
  if (map.size > 256) {
    for (const [k, v] of map.entries()) {
      const refTime = v?.windowStart ?? v?.createdAt ?? v?.lastSentAt ?? 0;
      const entryTtlMs = v?.windowMs ?? ttlMs;
      if (now - refTime > entryTtlMs) {
        map.delete(k);
      }
    }
  }
  while (map.size >= MAX_MAP_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function checkRateLimit(bucketKey, maxCount, windowMs = WINDOW_MS) {
  const effectiveWindowMs = Math.max(1000, Number(windowMs) || WINDOW_MS);
  sweepBoundedMap(rateBuckets, effectiveWindowMs);
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  const activeWindowMs = entry?.windowMs ?? effectiveWindowMs;
  if (!entry || now - entry.windowStart > activeWindowMs) {
    rateBuckets.set(bucketKey, {
      windowStart: now,
      count: 1,
      lastAt: now,
      windowMs: effectiveWindowMs,
    });
    return { allowed: true, remaining: maxCount - 1, retryAfterSec: 0 };
  }
  if (entry.count >= maxCount) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.windowStart + activeWindowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  entry.count += 1;
  entry.lastAt = now;
  return { allowed: true, remaining: maxCount - entry.count, retryAfterSec: 0 };
}

/** Deletes temporary onboarding demo accounts older than 24 hours (server sweep timer and demo login). */
export function sweepExpiredOnboardingDemoVisitors(nowMs = Date.now()) {
  return purgeExpiredOnboardingDemoVisitors(
    { unlinkUploadIfUnreferenced, sanitizeOwnerPrefix, rateBuckets, sanitizeSafeSlug },
    nowMs
  );
}

export async function checkDistributedRateLimit(bucketKey, maxCount, windowMs = WINDOW_MS) {
  const useDistributed =
    DB_DIALECT === 'postgres' || process.env.USE_DISTRIBUTED_RATE_LIMIT === '1';
  if (useDistributed) {
    try {
      return await consumeDistributedRateLimit(db, bucketKey, { maxCount, windowMs });
    } catch (err) {
      const now = Date.now();
      if (now - lastDistributedRateLimitWarnAt >= 60_000) {
        lastDistributedRateLimitWarnAt = now;
        console.warn(
          '[API] Distributed rate limit unavailable; falling back to in-memory limiter:',
          err?.message || 'unknown_error'
        );
      }
    }
  }
  return checkRateLimit(bucketKey, maxCount, windowMs);
}

function peekRateLimitBlocked(bucketKey, maxCount) {
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  const activeWindowMs = entry?.windowMs ?? WINDOW_MS;
  if (!entry || now - entry.windowStart > activeWindowMs) {
    return { blocked: false, retryAfterSec: 0 };
  }
  if (entry.count >= maxCount) {
    return {
      blocked: true,
      retryAfterSec: Math.max(1, Math.ceil((entry.windowStart + activeWindowMs - now) / 1000)),
    };
  }
  return { blocked: false, retryAfterSec: 0 };
}

function timingSafeStringEquals(expected, provided) {
  if (typeof expected !== 'string' || typeof provided !== 'string') return false;
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(provided, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeSafeSlug(raw, fallback = 'member') {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export async function formatUserPayload(u) {
  if (!u) return null;
  const pcProfile = u.personal_color ? getPersonalColorLabels(u.personal_color) : null;
  let skinUndertoneLab = null;
  if (u.skin_undertone_lab) {
    try {
      skinUndertoneLab =
        typeof u.skin_undertone_lab === 'string'
          ? JSON.parse(u.skin_undertone_lab)
          : u.skin_undertone_lab;
    } catch {
      skinUndertoneLab = null;
    }
  }
  const resolvedBody = computeBodyMetrics(u);
  const rbac = await getUserRbacContext(db, u);
  let linkedProviders = [];
  let garmentCount = 0;
  let starterCapsuleCount = 0;
  if (Number.isInteger(Number(u.id)) && Number(u.id) > 0) {
    try {
      const identityRows = await db
        .prepare('SELECT provider, provider_email, linked_at FROM user_identities WHERE user_id = ? ORDER BY provider ASC')
        .all(Number(u.id));
      linkedProviders = identityRows.map((row) => ({
        provider: row.provider,
        email: row.provider_email || null,
        linkedAt: row.linked_at || null,
      }));
    } catch {
      linkedProviders = [];
    }
    if (u.default_closet && u.default_closet !== 'sample') {
      try {
        const counts = await db
          .prepare(
            `SELECT COUNT(*) AS total,
                    SUM(CASE WHEN notes LIKE ? AND ${OWN_STARTER_ROW_SQL} THEN 1 ELSE 0 END) AS starter
             FROM garments
             WHERE closet_owner = ?`
          )
          .get(`${STARTER_CAPSULE_NOTE_TAG}%`, Number(u.id), Number(u.id), u.default_closet);
        garmentCount = Number(counts?.total || 0);
        starterCapsuleCount = Number(counts?.starter || 0);
      } catch {
        garmentCount = 0;
        starterCapsuleCount = 0;
      }
    }
  }
  const onboarding = computeOnboardingSummary(u);
  const effectiveSub = await resolveEffectiveSubscription(db, {
    ...u,
    role: rbac.roleCode,
  });
  const isPremium = effectiveSub.isPremium;
  const subscriptionTier = effectiveSub.tier;
  const cbtFreeUpgradeAvailable = process.env.CBT_FREE_PREMIUM_UPGRADE !== '0';

  return {
    id: u.id,
    username: u.username,
    email: u.email || null,
    displayName: u.display_name,
    role: rbac.roleCode,
    roleMeta: rbac.roleMeta,
    permissions: rbac.permissions,
    permissionOverrides: rbac.overrides || {},
    adminContactEmail: rbac.adminContactEmail || getAdminContactEmail(),
    isSiteDemo: rbac.roleCode === SITE_DEMO_ROLE_CODE,
    subscriptionTier,
    isPremium,
    subscriptionSource: effectiveSub.subscriptionSource,
    subscriptionExpiresAt: effectiveSub.expiresAt || null,
    cancelAtPeriodEnd: Boolean(effectiveSub.cancelAtPeriodEnd),
    activePlanKey: effectiveSub.activePlanKey,
    premiumUpgradedAt: u.premium_upgraded_at || null,
    aiProcessingConsentAt: u.ai_processing_consent_at || null,
    cbtFreeUpgradeAvailable,
    authProvider: u.auth_provider || 'email',
    linkedProviders,
    defaultCloset: u.default_closet,
    closetName: u.closet_name || null,
    wishlistClosetKey:
      rbac.roleCode === SITE_DEMO_ROLE_CODE || u.default_closet === 'sample'
        ? null
        : buildWishlistClosetKey(u.id),
    verifiedAt: u.verified_at || null,
    verificationHash: u.verification_hash || null,
    ageGroup: u.age_group || null,
    age: u.age !== null && u.age !== undefined ? Number(u.age) : null,
    heightCm: u.height_cm !== null && u.height_cm !== undefined ? Number(u.height_cm) : null,
    weightKg: u.weight_kg !== null && u.weight_kg !== undefined ? Number(u.weight_kg) : null,
    gender: u.gender || null,
    genderLocked: Boolean(u.gender_locked),
    garmentCount,
    starterCapsuleCount,
    onboarding,
    personalColor: u.personal_color || null,
    skinToneHex: u.skin_tone_hex || null,
    skinUndertoneLab,
    profileCompleted: Boolean(u.profile_completed),
    bodyShape: resolvedBody.bodyShape,
    bodyShapeCustom: Boolean(normalizeBodyShapeKey(u.body_shape)),
    bodyShapeLabelKo: resolvedBody.bodyLabelKo,
    bodyShapeLabelEn: resolvedBody.bodyLabelEn,
    bodyShapeShortKo: resolvedBody.bodyShortKo,
    personalColorLabelKo: pcProfile ? pcProfile.ko : null,
    personalColorLabelEn: pcProfile ? pcProfile.en : null,
    bodyFatPct:
      u.body_fat_pct !== null && u.body_fat_pct !== undefined ? Number(u.body_fat_pct) : null,
    inbodyType:
      u.height_cm && u.weight_kg
        ? (() => {
            const classified = classifyInBodyType({
              gender: u.gender || 'male',
              heightCm: Number(u.height_cm),
              weightKg: Number(u.weight_kg),
              bodyFatPct:
                u.body_fat_pct !== null && u.body_fat_pct !== undefined
                  ? Number(u.body_fat_pct)
                  : null,
              ageGroup: u.age_group || '30s',
            });
            return {
              key: classified.key,
              cellId: classified.cellId,
              labelKo: classified.labelKo,
              labelEn: classified.labelEn,
              bmi: classified.bmi,
              bodyFatPct: classified.bodyFatPct,
            };
          })()
        : null,
    chestCm: u.chest_cm !== null && u.chest_cm !== undefined ? Number(u.chest_cm) : null,
    waistCm: u.waist_cm !== null && u.waist_cm !== undefined ? Number(u.waist_cm) : null,
    hipCm: u.hip_cm !== null && u.hip_cm !== undefined ? Number(u.hip_cm) : null,
    headCm: u.head_cm !== null && u.head_cm !== undefined ? Number(u.head_cm) : null,
    handedness: normalizeHandednessConfig(u.handedness, 'right'),
    dominantHand: normalizeHandednessConfig(u.handedness, 'right'),
    resolvedBody,
  };
}

function getAuthToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieHeader = req.headers.cookie || '';
  const match = cookieHeader.match(/(?:^|;\s*)ainventory_token=([^;]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

async function createGuestDemoUser() {
  const demoRow = {
    id: 0,
    username: 'sample_guest',
    email: null,
    display_name: '샘플 옷장 체험',
    role: 'guest',
    auth_provider: 'sample_demo',
    default_closet: 'sample',
    closet_name: '샘플 캡슐 옷장',
    personal_color: 'autumn_warm',
    skin_tone_hex: '#DFC1A6',
    profile_completed: 1,
    onboarding_status: 'completed',
    height_cm: 175,
    weight_kg: 68,
    body_shape: 'standard_balanced',
    handedness: 'right',
  };
  return { row: demoRow, payload: { ...(await formatUserPayload(demoRow)), isSampleDemo: true } };
}

/**
 * Enforces horizontal closet isolation across Sample Guest, Couple Demo ('husband'/'wife'),
 * Admin, and isolated Personal ('closet_*') accounts.
 */
export function resolveAuthorizedClosets(req, requestedCloset, options = {}) {
  const { mode = 'read' } = options;
  const rawReq =
    requestedCloset !== undefined && requestedCloset !== null
      ? String(requestedCloset).trim()
      : '';

  // 1. Sample Demo Guest: strictly confined to 'sample'
  if (req.isSampleGuest || req.isSampleDemo || !req.user || req.user.id === 0) {
    if (mode === 'write') {
      return {
        ok: false,
        status: 401,
        error: '정식 로그인 계정에서만 사용할 수 있는 기능입니다.',
      };
    }
    if (rawReq && rawReq !== 'sample') {
      return {
        ok: false,
        status: 403,
        error: '샘플 체험 모드에서는 샘플 옷장(sample)만 조회할 수 있습니다.',
      };
    }
    return {
      ok: true,
      primaryCloset: 'sample',
      closets: ['sample'],
      isAllCouple: false,
    };
  }

  // 1b. Site Demo RBAC Account: strictly confined to read-only 'sample' closet
  if (req.user.role === SITE_DEMO_ROLE_CODE) {
    if (mode === 'write') {
      return {
        ok: false,
        status: 403,
        error: '사이트 데모 권한에서는 조회·피팅 체험만 가능합니다.',
      };
    }
    if (rawReq && rawReq !== 'sample') {
      return {
        ok: false,
        status: 403,
        error: '사이트 데모 권한에서는 샘플 옷장(sample)만 조회할 수 있습니다.',
      };
    }
    return {
      ok: true,
      primaryCloset: 'sample',
      closets: ['sample'],
      isAllCouple: false,
    };
  }

  const userCloset = String(req.user.defaultCloset || '').trim();
  if (mode === 'read' && (rawReq || userCloset) !== 'sample' && !hasPermission(req.user, 'closet:read_own')) {
    return {
      ok: false,
      status: 403,
      code: 'PERMISSION_DENIED',
      requiredPermission: 'closet:read_own',
      error: '현재 계정의 권한으로는 이 작업을 수행할 수 없습니다.',
    };
  }
  const isAdmin = req.user.role === 'admin';
  const isCoupleMember = userCloset === 'husband' || userCloset === 'wife';
  const closetAuth = req.userClosetAuth || null;
  const myWishlistKey =
    closetAuth?.wishlistCloset ||
    (Number.isInteger(Number(req.user.id)) && Number(req.user.id) > 0
      ? buildWishlistClosetKey(req.user.id)
      : null);

  // Strict 1-per-user private wishlist check: NEVER allow reading/writing another user's wishlist
  if (rawReq && isWishlistClosetKey(rawReq)) {
    if (!myWishlistKey || rawReq !== myWishlistKey) {
      return {
        ok: false,
        status: 403,
        error: '다른 사용자의 사고 싶은 옷에는 접근할 수 없습니다.',
      };
    }
    return {
      ok: true,
      primaryCloset: myWishlistKey,
      closets: [myWishlistKey],
      isAllCouple: false,
      isWishlist: true,
    };
  }

  // Shared closet membership check (supports 2+ members across personal/shared closets)
  if (rawReq && closetAuth) {
    if (mode === 'write' && closetAuth.allWritable.includes(rawReq)) {
      return {
        ok: true,
        primaryCloset: rawReq,
        closets: [rawReq],
        isAllCouple: false,
        isShared: closetAuth.sharedClosets.includes(rawReq),
      };
    }
    if (mode === 'read' && closetAuth.allReadable.includes(rawReq)) {
      return {
        ok: true,
        primaryCloset: rawReq,
        closets: [rawReq],
        isAllCouple: false,
        isShared: closetAuth.sharedClosets.includes(rawReq),
      };
    }
  }

  // 2. Admin account
  if (isAdmin) {
    const target = rawReq || userCloset || 'husband';
    const adminAllowedRead = new Set([
      'husband',
      'wife',
      'sample',
      'all',
      userCloset,
      ...(closetAuth?.allReadable || []),
    ].filter(Boolean));
    const adminAllowedWrite = new Set([
      'husband',
      'wife',
      userCloset,
      ...(closetAuth?.allWritable || []),
    ].filter(Boolean));
    if (mode === 'write') {
      if (!adminAllowedWrite.has(target)) {
        return {
          ok: false,
          status: 403,
          error: '해당 옷장에는 쓰기 권한이 없습니다.',
        };
      }
      return { ok: true, primaryCloset: target, closets: [target], isAllCouple: false };
    }
    if (!adminAllowedRead.has(target)) {
      return {
        ok: false,
        status: 403,
        error: '허용되지 않은 옷장 접근 요청입니다.',
      };
    }
    if (target === 'all') {
      return {
        ok: true,
        primaryCloset: userCloset || 'husband',
        closets: ['husband', 'wife'],
        isAllCouple: true,
      };
    }
    return { ok: true, primaryCloset: target, closets: [target], isAllCouple: false };
  }

  // 3. Couple Demo members ('husband' / 'wife'): never leak personal 'closet_*' rows on 'all'!
  if (isCoupleMember) {
    const target = rawReq || userCloset;
    if (mode === 'write') {
      if (target !== 'husband' && target !== 'wife') {
        return {
          ok: false,
          status: 403,
          error: '해당 옷장에 수정 권한이 없습니다.',
        };
      }
      return { ok: true, primaryCloset: target, closets: [target], isAllCouple: false };
    }
    if (target === 'all') {
      return {
        ok: true,
        primaryCloset: userCloset,
        closets: ['husband', 'wife'],
        isAllCouple: true,
      };
    }
    if (target === 'husband' || target === 'wife' || target === 'sample') {
      return { ok: true, primaryCloset: target, closets: [target], isAllCouple: false };
    }
    return {
      ok: false,
      status: 403,
      error: '다른 사용자의 개인 옷장에는 접근할 수 없습니다.',
    };
  }

  // 4. Personal user ('closet_*'): own closet + joined shared closets + read-only 'sample' on GET
  const target = rawReq || userCloset;
  if (!userCloset) {
    return { ok: false, status: 403, error: '유효한 개인 옷장 정보가 없습니다.' };
  }
  if (mode === 'write') {
    if (target !== userCloset) {
      return {
        ok: false,
        status: 403,
        error: '본인의 옷장 데이터만 추가·수정·삭제할 수 있습니다.',
      };
    }
    return { ok: true, primaryCloset: userCloset, closets: [userCloset], isAllCouple: false };
  }

  if (target === userCloset || target === 'sample') {
    return { ok: true, primaryCloset: target, closets: [target], isAllCouple: false };
  }

  return {
    ok: false,
    status: 403,
    error: '다른 사용자의 옷장에는 접근할 수 없습니다.',
  };
}

// Route handlers otherwise reduce a failed closet check to just its message.
function resolveRouteClosets(req, requestedCloset, options) {
  const result = resolveAuthorizedClosets(req, requestedCloset, options);
  if (result.code === 'PERMISSION_DENIED') {
    throw Object.assign(new Error(result.error), result);
  }
  return result;
}

function canReadClosetOwner(req, rowClosetOwner) {
  if (!rowClosetOwner) return false;
  return resolveAuthorizedClosets(req, String(rowClosetOwner), { mode: 'read' }).ok;
}

function canWriteClosetOwner(req, rowClosetOwner) {
  if (!rowClosetOwner) return false;
  return resolveAuthorizedClosets(req, String(rowClosetOwner), { mode: 'write' }).ok;
}

function buildClosetInClause(closets, column = 'closet_owner') {
  const safeList = Array.isArray(closets) && closets.length > 0 ? closets : ['__none__'];
  const placeholders = safeList.map(() => '?').join(', ');
  return {
    clause: `${column} IN (${placeholders})`,
    params: [...safeList],
  };
}

async function requireAuth(req, res, next) {
  const token = getAuthToken(req);
  if (token) {
    const session = await db
      .prepare(`
        SELECT s.token, s.expires_at, s.created_at AS session_created_at, u.*
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token IN (?, ?)
      `)
      .get(...sessionTokenLookupKeys(token));

    if (session && new Date(session.expires_at) >= new Date()) {
      req.sessionAgeSec = sessionAgeSec(session.session_created_at);
      // If caller explicitly sent X-Demo-Mode: sample while logged in, keep user auth but mark sample header if needed
      req.userRow = session;
      req.user = await formatUserPayload(session);
      req.userClosetAuth = await getAuthorizedClosetsForUser(db, req.user, req.user.role);
      req.token = token;
      req.isSampleGuest = false;
      req.isSampleDemo = false;
      return next();
    }
  }

  // Public shared-closet invitation preview route (safe metadata only, works before login/signup)
  if (req.method === 'GET' && /^\/closets\/invitations\/[^/]+$/.test(req.path)) {
    req.userRow = null;
    req.user = null;
    req.userClosetAuth = null;
    req.isSampleGuest = false;
    req.isSampleDemo = false;
    return next();
  }

  // Unauthenticated Sample Closet Demo Mode: ONLY allow 'sample' (never 'husband'/'wife'!)
  const isDemoHeader = req.headers['x-demo-mode'] === 'sample';
  const hasProfileKeyHeader = Boolean(String(req.headers['x-profile-key'] || '').trim());
  const closetQuery = String(req.query?.closet || '').trim();
  const isReadOnlyAnalyze =
    req.method === 'POST' &&
    isDemoHeader &&
    (req.path === '/shopping/analyze' || req.path === '/garments/analyze');
  const isProfileConfigRoute =
    req.path === '/profile/config' &&
    (req.method === 'GET' ||
      req.method === 'PUT' ||
      req.method === 'POST' ||
      req.method === 'PATCH');

  if (
    (req.method === 'GET' && (isDemoHeader || closetQuery === 'sample')) ||
    isReadOnlyAnalyze ||
    (isProfileConfigRoute && (isDemoHeader || hasProfileKeyHeader || req.method === 'GET'))
  ) {
    const guest = await createGuestDemoUser();
    req.userRow = guest.row;
    req.user = guest.payload;
    req.isSampleGuest = true;
    req.isSampleDemo = true;
    return next();
  }

  return res.status(401).json({ error: '로그인이 필요합니다.' });
}

function requireStrictUserAuth(req, res, next) {
  if (!req.user || req.isSampleGuest || req.isSampleDemo || req.user.id === 0) {
    return res.status(401).json({ error: '정식 로그인 계정에서만 사용할 수 있는 기능입니다.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (
    !req.user ||
    (req.user.role !== 'admin' && !hasPermission(req.user, 'admin:manage_users'))
  ) {
    return res.status(403).json({
      error: '관리자 권한이 필요합니다.',
      code: 'PERMISSION_DENIED',
      requiredPermission: 'admin:manage_users',
      adminContactEmail: getAdminContactEmail(),
    });
  }
  next();
}

function requirePermission(permissionCode, customMessage) {
  return (req, res, next) => {
    if (!req.user || !hasPermission(req.user, permissionCode)) {
      const isSiteDemo = req.user?.role === SITE_DEMO_ROLE_CODE;
      return res.status(403).json({
        error:
          customMessage ||
          (isSiteDemo
            ? '사이트 데모 권한에서는 조회·피팅 체험만 가능합니다.'
            : '현재 계정의 권한으로는 이 작업을 수행할 수 없습니다.'),
        code: 'PERMISSION_DENIED',
        requiredPermission: permissionCode,
        role: req.user?.role || 'guest',
        adminContactEmail: getAdminContactEmail(),
      });
    }
    next();
  };
}

function blockIfSessionLacksPermission(permissionCode, customMessage, siteDemoCode = null) {
  return async (req, res, next) => {
    const token = getAuthToken(req);
    if (!token) return next();
    try {
      const session = await db
        .prepare(`
          SELECT s.expires_at, u.*
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token IN (?, ?)
        `)
        .get(...sessionTokenLookupKeys(token));
      if (session && new Date(session.expires_at) >= new Date()) {
        const rbac = await getUserRbacContext(db, session);
        if (!hasPermission(rbac.permissions, permissionCode)) {
          return res.status(403).json({
            error:
              customMessage ||
              '사이트 데모 권한에서는 외부 유료 API 프록시를 사용할 수 없습니다.',
            code:
              siteDemoCode && rbac.roleCode === SITE_DEMO_ROLE_CODE
                ? siteDemoCode
                : 'PERMISSION_DENIED',
            requiredPermission: permissionCode,
            role: rbac.roleCode,
            adminContactEmail: getAdminContactEmail(),
          });
        }
      }
    } catch (err) {
      console.error('[RBAC] Permission lookup failed in proxy guard:', err?.message || err);
      return res.status(503).json({
        error: '권한 확인 중 일시적인 오류가 발생했습니다.',
        code: 'RBAC_UNAVAILABLE',
      });
    }
    return next();
  };
}

function isHttpsRequest(req) {
  if (req?.secure) return true;
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

function appendSetCookieHeader(res, cookieStr) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

async function issueUserSession(req, res, userRow, options = {}) {
  const { ttlMs = 30 * 24 * 60 * 60 * 1000, setCookie = true, checkedPasswordHash } = options;
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + ttlMs).toISOString();
  // A password change or an account deletion that finishes first must win: the share lock waits
  // for it, and one that starts later removes the session written here.
  await db.transaction(async () => {
    const current = await db
      .prepare(`SELECT id, password_hash FROM users WHERE id = ?${db.dialect === 'postgres' ? ' FOR SHARE' : ''}`)
      .get(userRow.id);
    if (!current || (checkedPasswordHash !== undefined && current.password_hash !== checkedPasswordHash)) {
      throw Object.assign(new Error('계정 정보가 바뀌었어요. 다시 로그인해 주세요.'), {
        status: 401,
        code: 'SESSION_NOT_ISSUED',
      });
    }
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(hashSessionToken(token), userRow.id, expires);
  });
  await ensureUserPersonalAndWishlistClosets(db, userRow);
  if (setCookie) {
    const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
    const maxAgeSec = Math.max(60, Math.floor(ttlMs / 1000));
    appendSetCookieHeader(
      res,
      `ainventory_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secureAttr}`
    );
  }
  return token;
}

function clearSessionCookie(req, res) {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  appendSetCookieHeader(
    res,
    `ainventory_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`
  );
}

export function resetAppleJwksCacheForTest() {
  appleJwksCache = { fetchedAt: 0, keys: [] };
  appleJwksInflight = null;
  lastAppleJwksMissRefreshAt = 0;
}

export async function verifyAppleIdentityToken(idToken, expectedClientId, options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : fetch;
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing Apple identity token');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Apple identity token');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));

  if (header.alg !== 'RS256') {
    throw new Error('Unsupported Apple token algorithm');
  }
  if (payload.iss !== 'https://appleid.apple.com') {
    throw new Error('Invalid Apple token issuer');
  }
  const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!expectedClientId || !audList.includes(expectedClientId)) {
    throw new Error('Apple token audience mismatch');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || Number(payload.exp) <= nowSec) {
    throw new Error('Apple identity token has expired');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Apple token missing subject');
  }

  let publicKey = null;
  if (process.env.APPLE_PUBLIC_KEY_PEM && !options.ignoreEnvPem) {
    publicKey = crypto.createPublicKey(process.env.APPLE_PUBLIC_KEY_PEM);
  } else {
    if (!header.kid) throw new Error('Apple token missing key id');
    const refreshAppleJwks = async () => {
      if (!appleJwksInflight) {
        appleJwksInflight = (async () => {
          const res = await fetchImpl('https://appleid.apple.com/auth/keys', {
            signal: AbortSignal.timeout(4500),
          });
          if (!res.ok) throw new Error(`Failed to fetch Apple JWKS (${res.status})`);
          const body = await res.json();
          appleJwksCache = {
            fetchedAt: Date.now(),
            keys: Array.isArray(body?.keys) ? body.keys : [],
          };
          return appleJwksCache.keys;
        })().finally(() => {
          appleJwksInflight = null;
        });
      }
      return appleJwksInflight;
    };

    let refreshedInCall = false;
    if (Date.now() - appleJwksCache.fetchedAt > 60 * 60 * 1000 || appleJwksCache.keys.length === 0) {
      await refreshAppleJwks();
      refreshedInCall = true;
    }

    let jwk = appleJwksCache.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    // Auto-refresh Apple JWKS on unknown kid cache miss with 60s cooldown (prevents upstream JWKS flood)
    if (!jwk && !refreshedInCall) {
      if (appleJwksInflight) {
        await appleJwksInflight;
        jwk = appleJwksCache.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
      } else if (Date.now() - lastAppleJwksMissRefreshAt >= 60 * 1000) {
        lastAppleJwksMissRefreshAt = Date.now();
        await refreshAppleJwks();
        jwk = appleJwksCache.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
      }
    }
    if (!jwk) throw new Error('Matching Apple JWK not found');
    publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  }

  const verified = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    publicKey,
    Buffer.from(sigB64, 'base64url')
  );
  if (!verified) {
    throw new Error('Invalid Apple identity token signature');
  }
  return payload;
}

/**
 * Verifies a Google ID Token (credential JWT) locally via Google OIDC JWKS (RS256).
 * Validates algorithm, key id, cryptographic signature, audience, azp, issuer,
 * expiration, email_verified, subject, and optional nonce.
 */
export async function verifyGoogleIdToken(credential, expectedClientId, options = {}) {
  return verifyGoogleIdTokenJwks(credential, expectedClientId, options);
}

export function createApiRouter(options = {}) {
  const router = express.Router();
  const multiAddPaths = ['/garments/outfit-ingest', '/garments/order-ingest'];
  router.post(multiAddPaths, requireMultiAdd);
  const AUTH_WEBHOOK_PATH_RE =
    /^\/(?:api\/)?authenticity\/webhooks\/(?:legitgrails|kr_atelier_partner)(?:\?.*)?$/i;
  const PORTONE_WEBHOOK_PATH_RE = /^\/(?:api\/)?billing\/webhook\/portone\/?(?:\?.*)?$/i;
  const MAX_AUTH_WEBHOOK_BYTES = 128 * 1024;
  const HQ_PATH_RE = /^\/(?:api\/)?hq\/v1(?:\/|$)/i;
  const MAX_HQ_BODY_BYTES = 32 * 1024;
  const PARTNER_API_PATH_RE = /^\/(?:api\/)?partner\/v1(?:\/|$)/i;
  const MAX_PARTNER_API_BODY_BYTES = 7 * 1024 * 1024;
  const OFFICE_PLATFORM_PATH_RE = /^\/(?:api\/)?office-platform\/v1(?:[/?]|$)/i;
  router.use(
    express.json({
      limit: '24mb',
      verify: (req, _res, buf) => {
        const reqPath = String(req.originalUrl || req.url || '');
        if (HQ_PATH_RE.test(reqPath) && buf.length > MAX_HQ_BODY_BYTES) {
          const err = new Error('HQ payload too large');
          err.status = 413;
          throw err;
        }
        if (PARTNER_API_PATH_RE.test(reqPath) && buf.length > MAX_PARTNER_API_BODY_BYTES) {
          throw Object.assign(new Error('Partner API payload too large'), { status: 413 });
        }
        if (OFFICE_PLATFORM_PATH_RE.test(reqPath)) {
          (/** @type {{ rawBody?: Buffer }} */ (req)).rawBody = buf;
        }
        if (AUTH_WEBHOOK_PATH_RE.test(reqPath) || PORTONE_WEBHOOK_PATH_RE.test(reqPath)) {
          if (buf.length > MAX_AUTH_WEBHOOK_BYTES) {
            const err = new Error('Webhook payload too large');
            err.status = 413;
            throw err;
          }
          (/** @type {{ rawBody?: Buffer }} */ (req)).rawBody = buf;
        }
      },
    })
  );
  const mailerOptions = {
    ...(options.mailFetchImpl ? { fetchImpl: options.mailFetchImpl } : {}),
    outboxDir: options.outboxDir || OUTBOX_DIR,
  };
  const extractInviteCode = (req) =>
    String(
      req.body?.inviteCode ??
        req.body?.invite_code ??
        req.body?.cbtInviteCode ??
        req.headers?.['x-cbt-invite-code'] ??
        ''
    ).trim();

  // Health check
  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'A inventory API', timestamp: new Date().toISOString() });
  });

  // Public Sample Capsule Catalog (Requirement 8.a)
  const sendSampleCatalog = (_req, res) => {
    res.json({ samples: SAMPLE_CAPSULE_CATALOG });
  };
  router.get('/sample-catalog', sendSampleCatalog);
  router.get('/garments/samples', sendSampleCatalog);

  const newsletterSupport = createNewsletterSupport({
    options,
    checkRateLimit,
    isDevOtpPreviewAllowed,
    rateBuckets,
  });

  registerNewsletterRoutes(router, {
    checkRateLimit,
    MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW,
    peekRateLimitBlocked,
    timingSafeStringEquals,
    rateBuckets,
    options,
    isDevOtpPreviewAllowed,
    newsletterSupport,
  });

  registerMinigameRoutes(router, {
    checkRateLimit,
  });

  registerAuthEmailSignupRoutes(router, {
    checkRateLimit,
    checkDistributedRateLimit,
    peekRateLimitBlocked,
    rateBuckets,
    sanitizeSafeSlug,
    isDevOtpPreviewAllowed,
    extractInviteCode,
    mailerOptions,
    issueUserSession,
    sessionRef,
    formatUserPayload,
    limits: {
      MAX_DISPATCH_PER_WINDOW,
      MAX_VERIFY_FAILS_PER_WINDOW,
      MIN_PASSWORD_LEN,
      MAX_PASSWORD_LEN,
      OTP_TTL_MS,
      RESEND_COOLDOWN_MS,
    },
  });

  // Email-verified registration, verification resend/info/verify-email, login, and site_demo routes
  registerAuthLegacyAndLoginRoutes(router, {
    checkRateLimit,
    checkDistributedRateLimit,
    peekRateLimitBlocked,
    rateBuckets,
    timingSafeStringEquals,
    sanitizeSafeSlug,
    isDevOtpPreviewAllowed,
    extractInviteCode,
    mailerOptions,
    issueUserSession,
    sessionRef,
    formatUserPayload,
    purgeExpiredOnboardingDemoVisitors: sweepExpiredOnboardingDemoVisitors,
    limits: {
      MAX_DISPATCH_PER_WINDOW,
      MAX_VERIFY_FAILS_PER_WINDOW,
      MAX_AUTH_ATTEMPTS_PER_WINDOW,
      MIN_PASSWORD_LEN,
      MAX_PASSWORD_LEN,
      OTP_TTL_MS,
      RESEND_COOLDOWN_MS,
    },
  });

  registerAuthPasswordResetRoutes(router, {
    checkRateLimit,
    rateBuckets,
    isDevOtpPreviewAllowed,
    mailerOptions,
    limits: {
      MAX_DISPATCH_PER_WINDOW,
      MAX_AUTH_ATTEMPTS_PER_WINDOW,
      MIN_PASSWORD_LEN,
      MAX_PASSWORD_LEN,
    },
  });

  // Social OAuth (Apple Sign-In, Google OAuth 2.0 PKCE, One Tap), auth config & logout
  registerAuthOAuthRoutes(router, {
    checkRateLimit,
    verifyAppleIdentityToken,
    issueUserSession,
    sessionRef,
    formatUserPayload,
    isHttpsRequest,
    appendSetCookieHeader,
    getAuthToken,
    timingSafeStringEquals,
    extractInviteCode,
    clearSessionCookie,
    options,
    limits: {
      MAX_AUTH_ATTEMPTS_PER_WINDOW,
    },
  });

  registerMapsRoutes(router, {
    blockIfSessionLacksPermission,
    checkRateLimit,
  });

  // =========================================================================
  // CBT Invite Gate Status & CBT Feedback / Daily Batch Triage Endpoints
  // =========================================================================
  router.get('/cbt/gate-status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      gateEnabled: isCbtGateEnabled(),
    });
  });

  async function resolveOptionalSessionUser(req) {
    const token = getAuthToken(req);
    if (!token) return null;
    try {
      const session = await db
        .prepare(`
          SELECT s.expires_at, u.id, u.username, u.email, u.display_name, u.role, u.auth_provider
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token IN (?, ?)
        `)
        .get(...sessionTokenLookupKeys(token));
      if (session && new Date(session.expires_at) >= new Date()) {
        return session;
      }
    } catch {
      return null;
    }
    return null;
  }

  function matchesCbtBatchToken(req) {
    const configured = String(process.env.CBT_BATCH_API_TOKEN || '').trim();
    if (!configured) return false;
    const headerToken = String(req.headers?.['x-cbt-batch-token'] || '').trim();
    if (headerToken && timingSafeStringEquals(configured, headerToken)) return true;
    const authHeader = String(req.headers?.authorization || '').trim();
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) return false;
    return timingSafeStringEquals(configured, match[1].trim());
  }

  async function requireAdminOrBatchToken(req, res, next) {
    if (matchesCbtBatchToken(req)) {
      req.cbtBatchAuth = true;
      return next();
    }
    return requireAuth(req, res, () => {
      requireStrictUserAuth(req, res, () => {
        requireAdmin(req, res, next);
      });
    });
  }

  function parseFeedbackAttachmentQuery(query) {
    const raw = query?.att !== undefined ? query.att : query?.index;
    if (raw === undefined || raw === null || raw === '') {
      return { hasAttachmentParam: false, valid: true, index: null };
    }
    if (typeof raw !== 'string') {
      return { hasAttachmentParam: true, valid: false, index: null };
    }
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return { hasAttachmentParam: true, valid: false, index: null };
    }
    const idx = Number(trimmed);
    if (!Number.isInteger(idx) || idx < 0) {
      return { hasAttachmentParam: true, valid: false, index: null };
    }
    return { hasAttachmentParam: true, valid: true, index: idx };
  }

  async function requireAdminOrBatchOrSignedScreenshot(req, res, next) {
    const sig = typeof req.query?.sig === 'string' ? req.query.sig : '';
    const exp = typeof req.query?.exp === 'string' ? req.query.exp : '';
    const attQuery = parseFeedbackAttachmentQuery(req.query);
    if (
      sig &&
      exp &&
      attQuery.valid &&
      verifyFeedbackScreenshotToken(
        req.params.id,
        sig,
        exp,
        process.env,
        attQuery.hasAttachmentParam ? attQuery.index : null
      )
    ) {
      req.cbtSignedScreenshot = true;
      return next();
    }
    return requireAdminOrBatchToken(req, res, next);
  }

  // CBT Feedback submission (authenticated users AND guest/onboarding crash reports, rate-limited 10/10min)
  router.post('/cbt/feedback', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const sessionUser = await resolveOptionalSessionUser(req);
    const rateKey = sessionUser?.id
      ? `cbtfb:u:${sessionUser.id}`
      : `cbtfb:ip:${req.ip || 'local'}`;
    const rate = checkRateLimit(rateKey, 10);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        error: `피드백 제출 한도(10분당 10회)를 초과했습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const body = req.body || {};
    const headerIdempotencyKey =
      typeof req.headers?.['x-idempotency-key'] === 'string' &&
      req.headers['x-idempotency-key'].trim()
        ? req.headers['x-idempotency-key']
        : null;
    const result = await createFeedbackReport(
      db,
      storage,
      {
        user_id: sessionUser?.id ? String(sessionUser.id) : null,
        user_email: sessionUser?.email || body.userEmail || body.user_email || body.email || null,
        user_display_name:
          sessionUser?.display_name ||
          body.userDisplayName ||
          body.user_display_name ||
          body.displayName ||
          null,
        idempotency_key: headerIdempotencyKey ?? body.idempotencyKey ?? body.idempotency_key ?? null,
        category: body.category,
        severity: body.severity,
        message: body.message,
        screenshotDataUrl: body.screenshotDataUrl ?? body.screenshot ?? body.screenshotBase64 ?? null,
        attachments: body.attachments,
        route: body.route,
        viewport: body.viewport,
        device_info: body.deviceInfo ?? body.device_info,
        app_version: body.appVersion ?? body.app_version,
        diagnostics: body.diagnostics ?? body.diagnostics_json,
      },
      {
        publicOrigin: resolvePublicOrigin(req),
        mailOptions: mailerOptions,
      }
    );

    if (!result.ok) {
      return res.status(result.status || 400).json({
        ok: false,
        error: result.error,
        code: result.code,
      });
    }

    if (result.duplicate) {
      res.setHeader('X-Idempotent-Replay', 'true');
    }

    // Non-blocking instant trigger: sends improvement plan + 1-click approval email within ~30s
    // while keeping the 08:00 KST daily health/retention summary duplicate-free via digest_sent_at.
    if (result.id > 0 && !result.duplicate) {
      Promise.resolve()
        .then(() => dispatchCbtInstantTriageWorkflow({ reportId: result.id }))
        .then((outcome) => {
          if (
            !outcome.dispatched &&
            outcome.reason &&
            outcome.reason !== 'skipped_in_test_env' &&
            outcome.reason !== 'instant_triage_disabled' &&
            outcome.reason !== 'missing_github_dispatch_token'
          ) {
            console.error(
              `[CBT Feedback] Instant triage dispatch failed for #${result.id}:`,
              outcome.reason
            );
          }
        })
        .catch((err) => {
          console.error('[CBT Feedback] Instant triage dispatch error:', err?.message || err);
        });
    }

    return res.status(result.duplicate ? 200 : 201).json({
      ok: true,
      id: result.id,
      notifiedImmediately: result.notifiedImmediately,
      attachmentCount: result.attachmentCount ?? 0,
      ...(result.duplicate ? { duplicate: true } : {}),
    });
  });

  // Daily Batch Triage Feed (Admin RBAC OR CBT_BATCH_API_TOKEN Bearer token)
  router.get('/admin/cbt-feedback/batch', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const rawSince =
      typeof req.query?.sinceIso === 'string'
        ? req.query.sinceIso.trim()
        : typeof req.query?.since === 'string'
          ? req.query.since.trim()
          : '';
    const includeSent =
      String(req.query?.includeSent ?? req.query?.include_sent ?? '')
        .trim()
        .toLowerCase() === 'true';
    const publicOrigin = resolvePublicOrigin(req);

    const [pendingReports, healthStats] = await Promise.all([
      getPendingBatchForTriage(db, { sinceIso: rawSince || null, includeSent }),
      getCbtDailyHealthStats(db, { sinceIso: rawSince || null }),
    ]);
    const consentedReporterIds = await getConsentedUserIdSet(
      db,
      pendingReports.map((report) => report.user_id ?? report.userId)
    );

    const reports = pendingReports.map((report) => {
      const reporterId = parseConsentUserId(report.user_id ?? report.userId);
      const aiProcessingConsent = reporterId > 0 && consentedReporterIds.has(reporterId);
      const signedScreenshot = report.screenshot_key
        ? buildSignedFeedbackScreenshotUrl(publicOrigin, report.id)
        : null;
      const attachmentCount = Array.isArray(report.attachment_keys)
        ? report.attachment_keys.length
        : 0;
      const attachmentSignedUrls =
        attachmentCount > 0
          ? buildSignedFeedbackAttachmentUrls(publicOrigin, report.id, attachmentCount)
          : [];
      const approvalUrl = buildSignedFeedbackApprovalUrl(publicOrigin, report.id);
      return {
        ...report,
        userEmail: report.userEmail ?? report.user_email ?? null,
        userDisplayName: report.userDisplayName ?? report.user_display_name ?? null,
        aiProcessingConsent,
        deviceInfo: report.deviceInfo ?? report.device_info ?? '',
        appVersion: report.appVersion ?? report.app_version ?? '',
        createdAt: report.createdAt ?? report.created_at ?? null,
        triageBucket: report.triageBucket ?? report.triage_bucket ?? null,
        triageSummary: report.triageSummary ?? report.triage_summary ?? null,
        triageRecommendation: report.triageRecommendation ?? report.triage_recommendation ?? null,
        triagePlan: report.triagePlan ?? report.triage_plan ?? null,
        approvalStatus: report.approvalStatus ?? report.approval_status ?? null,
        approvalMode: report.approvalMode ?? report.approval_mode ?? null,
        approvalUrl,
        workflowRunUrl: report.workflowRunUrl ?? report.workflow_run_url ?? null,
        deployCommitSha: report.deployCommitSha ?? report.deploy_commit_sha ?? null,
        deployedAt: report.deployedAt ?? report.deployed_at ?? null,
        githubIssueUrl: report.githubIssueUrl ?? report.github_issue_url ?? null,
        githubPrUrl: report.githubPrUrl ?? report.github_pr_url ?? null,
        screenshotUrl: signedScreenshot,
        screenshotSignedUrl: signedScreenshot,
        attachmentCount,
        attachmentUrls: attachmentSignedUrls,
        attachmentSignedUrls,
      };
    });

    return res.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      sinceIso: healthStats.sinceIso,
      count: reports.length,
      reports,
      healthStats,
    });
  });

  // Lightweight CBT Daily Health Stats for Founder Briefing (Admin RBAC OR CBT_BATCH_API_TOKEN)
  router.get('/admin/cbt-feedback/daily-health', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const rawSince =
      typeof req.query?.sinceIso === 'string'
        ? req.query.sinceIso.trim()
        : typeof req.query?.since === 'string'
          ? req.query.since.trim()
          : '';
    const stats = await getCbtDailyHealthStats(db, { sinceIso: rawSince || null });
    return res.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      stats,
    });
  });

  // GCP Cloud Scheduler Exact-Time Ops Endpoints (08:00/18:00 KST Briefing & 15-min Health Watchdog)
  registerOpsBriefingRoutes(router, { db });
  registerDailyReminderRoutes(router, { db });

  // Month-to-date Gemini cost ledger + GEMINI_MONTHLY_CAP_USD watch (fed by recordGeminiUsage)
  configureGeminiCostLedger({ db });

  // Autonomous AI Headquarters Simulation & Dual-Tier CISA Governance Endpoints (/api/dev-hq/*)
  registerDevHqRoutes(router, {
    db,
    resolveOptionalSessionUser,
  });
  registerHqRetentionPreviewRoute(router, { db, resolveOptionalSessionUser });
  registerMemberReturnRoute(router, { db, resolveOptionalSessionUser });

  // Spatial AI HQ product API (/api/hq/v1/*) — 404 unless HQ_ENABLED=1 (masterplan workstream A)
  router.use('/hq/v1', createHqRouter({ db, env: process.env }));

  // Brand VTON Partner API (/api/partner/v1/*) — sandbox only, 404 unless PARTNER_API_ENABLED=true
  router.use('/partner/v1', createPartnerApiRouter({ db, env: process.env }));

  // White-Label Spatial AI HQ Platform — Universal Webhook, SSE Stream, Pull Command Bus & Native MCP Bridge (/api/office-platform/v1/*)
  router.use(
    '/office-platform/v1',
    createOfficePlatformRouter({
      db,
      dbDialect: DB_DIALECT,
      dataDir: path.join(DATA_DIR, 'office-platform'),
      getGeminiClient: () => getServerGeminiClient(),
      cbtTriageUpdater: updateFeedbackTriage,
      resolveBoardReader: (req) => resolveDevBoardReader(req, { db, resolveOptionalSessionUser }),
      resolveOperatorSession: async (req) => {
        const chairmanToken = String(process.env.DEV_HQ_CHAIRMAN_TOKEN || '').trim();
        const providedChairman = String(
          req.headers['x-chairman-token'] || req.headers['x-dev-hq-chairman-token'] || ''
        ).trim();
        if (chairmanToken.length >= 24 && providedChairman.length > 0) {
          const a = crypto.createHash('sha256').update(providedChairman, 'utf8').digest();
          const b = crypto.createHash('sha256').update(chairmanToken, 'utf8').digest();
          if (crypto.timingSafeEqual(a, b)) {
            return { ok: true, actor: 'chairman-token' };
          }
        }
        const sessionUser = await resolveOptionalSessionUser(req);
        if (!sessionUser) return { ok: false };
        if (sessionUser.role === 'admin') {
          return { ok: true, actor: sessionUser.email || sessionUser.username || 'admin' };
        }
        try {
          const rbac = await getUserRbacContext(db, sessionUser);
          if (hasPermission({ ...sessionUser, ...rbac }, 'admin:manage_users')) {
            return { ok: true, actor: sessionUser.email || sessionUser.username || 'admin' };
          }
        } catch {
          // ignore RBAC lookup error
        }
        return { ok: false };
      },
    })
  );

  // CBT Feedback Founder 1-Click Approval Gate & Single-Report Detail
  registerCbtApprovalRoutes(router, {
    db,
    resolvePublicOrigin,
    requireAdminOrBatchToken,
    authenticateAdminSession: async (req) => {
      const sessionUser = await resolveOptionalSessionUser(req);
      if (!sessionUser) return { ok: false };
      if (sessionUser.role === 'admin') {
        return { ok: true, email: sessionUser.email || sessionUser.username || 'admin' };
      }
      try {
        const rbac = await getUserRbacContext(db, sessionUser);
        if (hasPermission({ ...sessionUser, ...rbac }, 'admin:manage_users')) {
          return { ok: true, email: sessionUser.email || sessionUser.username || 'admin' };
        }
      } catch {
        // Ignore RBAC lookup error
      }
      return { ok: false };
    },
  });

  // Secure CBT Feedback Screenshot & Extra Attachment Retrieval (Admin RBAC OR CBT_BATCH_API_TOKEN OR 7-day HMAC signed query)
  router.get(
    '/admin/cbt-feedback/:id/screenshot',
    requireAdminOrBatchOrSignedScreenshot,
    async (req, res) => {
      const attQuery = parseFeedbackAttachmentQuery(req.query);
      if (attQuery.hasAttachmentParam && !attQuery.valid) {
        return res.status(400).json({
          ok: false,
          error: '유효하지 않은 첨부 이미지 인덱스입니다.',
          code: 'INVALID_ATTACHMENT_INDEX',
        });
      }

      const report = await getFeedbackById(db, req.params.id);
      if (!report) {
        return res.status(404).json({
          ok: false,
          error: '첨부된 스크린샷을 찾을 수 없습니다.',
          code: 'NOT_FOUND',
        });
      }

      let targetKey = report.screenshot_key;
      if (attQuery.hasAttachmentParam) {
        const attachmentKeys = Array.isArray(report.attachment_keys) ? report.attachment_keys : [];
        if (attQuery.index < 0 || attQuery.index >= attachmentKeys.length) {
          return res.status(404).json({
            ok: false,
            error: '첨부된 이미지를 찾을 수 없습니다.',
            code: 'NOT_FOUND',
          });
        }
        targetKey = attachmentKeys[attQuery.index];
      }

      if (!targetKey) {
        return res.status(404).json({
          ok: false,
          error: '첨부된 스크린샷을 찾을 수 없습니다.',
          code: 'NOT_FOUND',
        });
      }

      const fileData = await storage.readUploadBuffer(targetKey);
      if (!fileData?.buffer) {
        return res.status(404).json({
          ok: false,
          error: '스크린샷 파일을 찾을 수 없습니다.',
          code: 'NOT_FOUND',
        });
      }
      res.setHeader('Content-Type', fileData.contentType || 'image/webp');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline');
      return res.send(fileData.buffer);
    }
  );

  // CBT Feedback Triage Patch (Admin RBAC OR CBT_BATCH_API_TOKEN Bearer token)
  router.patch('/admin/cbt-feedback/:id/triage', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const result = await updateFeedbackTriage(db, req.params.id, req.body || {});
    if (!result.ok) {
      return res.status(result.status || 400).json({
        ok: false,
        error: result.error,
        code: result.code,
      });
    }
    return res.json({ ok: true, report: result.report });
  });

  // Wave 2 A2UI 1.0: Generate validated A2UI triage & approval surface for a CBT report (UPM-OPS-04)
  router.post('/admin/cbt-feedback/a2ui-triage', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-A2UI-Catalog', A2UI_OPS_CATALOG_ID);

    const rateKey = `cbt-a2ui-triage:${req.user?.id || 'batch'}`;
    const rate = await checkDistributedRateLimit(rateKey, 40, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      });
    }

    const reportId = Number(req.body?.reportId ?? req.body?.id ?? 0);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_REPORT_ID',
        error: '유효한 피드백 번호(reportId)를 입력해 주세요.',
      });
    }

    const report = await getFeedbackById(db, reportId);
    if (!report) {
      return res.status(404).json({
        ok: false,
        code: 'NOT_FOUND',
        error: '피드백 리포트를 찾을 수 없습니다.',
      });
    }

    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const { plan, a2uiMessages } = buildCbtFeedbackTriageA2uiMessages({ report, lang });

    return res.status(200).json({
      ok: true,
      reportId,
      a2uiCatalogId: A2UI_OPS_CATALOG_ID,
      plan,
      a2uiMessages,
    });
  });

  // Wave 2: Admin CBT Activation Funnel & Cohort Retention Analytics (Admin OR Batch Digest Token)
  router.get('/admin/cbt-analytics', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const rateKey = `cbt-analytics:${req.user?.id || 'batch'}`;
    const rate = await checkDistributedRateLimit(rateKey, 60, 10 * 60 * 1000);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      });
    }
    const lookbackDays = Number(req.query?.lookbackDays || req.query?.days) || 56;
    const report = await computeCbtAnalyticsReport(db, { lookbackDays });

    let pendingApprovalCount = 0;
    try {
      await ensureCbtFeedbackTable(db);
      const pendingRow = await db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM cbt_feedback_reports
           WHERE COALESCE(approval_status, 'pending') = 'pending'
             AND LOWER(COALESCE(status, 'new')) NOT IN ('resolved', 'dismissed', 'deployed')`
        )
        .get();
      pendingApprovalCount = Number(pendingRow?.cnt || 0);
    } catch {
      pendingApprovalCount = 0;
    }

    const a2uiDiagnosticBrief = {
      ko: buildCbtAnalyticsDiagnosticA2uiMessages({ report, pendingApprovalCount, lang: 'ko' }),
      en: buildCbtAnalyticsDiagnosticA2uiMessages({ report, pendingApprovalCount, lang: 'en' }),
    };

    res.json({
      ok: true,
      ...report,
      pendingApprovalCount,
      a2uiCatalogId: A2UI_OPS_CATALOG_ID,
      a2uiDiagnosticBrief,
    });
  });

  // Wave 3: Public Billing Plans & Toss Payments / PortOne Idempotent Webhook
  router.get('/billing/plans', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      ok: true,
      plans: Object.values(BILLING_PLANS),
      providerConfig: getBillingProviderConfig(),
    });
  });

  router.post('/billing/webhook/portone', async (req, res) => {
    const sig = String(
      req.headers['webhook-signature'] ||
        req.headers['x-portone-signature'] ||
        req.headers['x-toss-signature'] ||
        ''
    );
    if (!verifyPortoneWebhookSignature((/** @type {{ rawBody?: Buffer }} */ (req)).rawBody, sig)) {
      return res.status(401).json({ ok: false, error: 'Invalid webhook signature' });
    }
    const outcome = await processPortoneWebhookEvent(db, req.body || {});
    if (!outcome.ok) {
      const status =
        'status' in outcome && typeof outcome.status === 'number' && outcome.status > 0
          ? outcome.status
          : 400;
      return res.status(status).json(outcome);
    }
    return res.status(200).json(outcome);
  });

  // Premium Main Update Phase 3: Public HMAC-Signed Authenticity Partner Webhooks
  registerPhase3PublicWebhooks(router, {
    db,
    checkRateLimit: checkDistributedRateLimit,
  });

  // Legacy route retired so older jobs cannot fetch un-scoped candidate lists.
  router.get('/admin/notifications/candidates', requireAdminOrBatchToken, (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(410).json({
      ok: false,
      code: 'USE_AUDIENCE_ROUTE',
      error: 'Use /api/admin/notifications/audience-candidates with an explicit audience parameter.',
    });
  });

  // Wave 4 (hardened): Daily Weather & Weekly Sleeper Push Dispatch Candidates (Admin OR Batch Token)
  router.get('/admin/notifications/audience-candidates', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const rawAudience = req.query?.audience;
    if (rawAudience !== 'owner' && rawAudience !== 'all') {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_AUDIENCE',
        error: "Query parameter 'audience' must be 'owner' or 'all'.",
      });
    }
    const kind = req.query?.kind === 'sleeper_weekly' ? 'sleeper_weekly' : 'daily_weather';
    const vapid = getVapidConfig();
    if (rawAudience === 'owner') {
      const rawRecipientHeader = req.headers['x-push-test-recipient'];
      const recipientEmail =
        typeof rawRecipientHeader === 'string' ? rawRecipientHeader.trim().toLowerCase() : '';
      if (!recipientEmail || !recipientEmail.includes('@')) {
        return res.status(400).json({
          ok: false,
          code: 'TEST_RECIPIENT_REQUIRED',
          error: "Header 'X-Push-Test-Recipient' is required for audience 'owner'.",
        });
      }
      const { matched, candidates } = await queryAudienceCandidates(db, {
        kind,
        audience: 'owner',
        recipientEmail,
      });
      return res.json({
        ok: true,
        kind,
        audience: 'owner',
        recipientMatched: matched,
        vapidConfigured: vapid.configured,
        candidates,
      });
    }
    if (req.headers['x-push-broadcast'] !== 'enabled') {
      return res.status(403).json({
        ok: false,
        code: 'BROADCAST_NOT_ENABLED',
        error: "Header 'X-Push-Broadcast: enabled' is required for audience 'all'.",
      });
    }
    const { candidates } = await queryAudienceCandidates(db, { kind, audience: 'all' });
    return res.json({
      ok: true,
      kind,
      audience: 'all',
      vapidConfigured: vapid.configured,
      candidates,
    });
  });

  // Wave 5: Prune expired/revoked push subscriptions (HTTP 404/410 from Web Push service)
  router.delete('/admin/notifications/subscriptions', requireAdminOrBatchToken, async (req, res) => {
    const endpoint = String(req.body?.endpoint || req.query?.endpoint || '').trim();
    if (!endpoint) {
      return res.status(400).json({ ok: false, error: 'endpoint is required' });
    }
    const outcome = await pruneExpiredPushSubscription(db, endpoint);
    return res.json(outcome);
  });

  // Doorstep pickup requests (docs/PICKUP_REQUEST_DESIGN.md) — 404 before auth when flag is off,
  // except GET /api/pickup/config which remains reachable for authenticated and demo callers.
  router.use('/pickup', (req, res, next) => {
    if (req.method === 'GET' && (req.path === '/config' || req.path === '/config/')) {
      return next();
    }
    if (!isPickupRequestsEnabled()) {
      return res.status(404).json({ error: 'Not found' });
    }
    return next();
  });

  // Protected or Guest Sample Demo routes below
  router.use(requireAuth);

  const noteMemberReturn = options.noteMemberReturn ??
    createMemberReturnRecorder(db, { ownerEmail: resolveChairmanRecipient(process.env) });
  router.get('/auth/me', (req, _res, next) => {
    if (req.method === 'GET' && req.headers.accept === 'application/json;app-open=1' &&
        !req.isSampleGuest && !req.isSampleDemo) {
      void noteMemberReturn(req.user.id);
    }
    next();
  });

  // These operations read personal garments directly, without a closet selector.
  const requireClosetRead = requirePermission('closet:read_own');
  // The account export stays open: a member keeps the right to a copy of their own data.
  router.post(
    ['/garments/tag-inspect', '/garments/url-ingest', '/garments/screenshot-ingest'],
    requireClosetRead
  );
  router.post(['/ai/closet-chat', '/ai/closet-chat/stream'], (req, res, next) =>
    String(req.body?.closetKey || '').trim() === 'sample' ? next() : requireClosetRead(req, res, next)
  );

  // Wave 3-6 Modular Billing, Quota, Notification Prefs & Account Export Routes
  registerBillingAndAccountRoutes(router, {
    db,
    requireStrictUserAuth,
    formatUserPayload,
    buildWishlistClosetKey,
    buildClosetInClause,
    safeParseJsonArray,
  });

  // Premium Main Update Phase 1: Proof of Physical Possession + Inflation-Proof Rarity + Atelier Progression
  registerPhase1Routes(router, {
    db,
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    antiSpoofChecker: options.antiSpoofChecker || createGeminiAntiSpoofChecker(),
    parseGarmentRow,
  });

  // Premium Main Update Phase 2: Always-On Closet AI (OpenRouter PKCE + Managed Credits + Remote MCP Consent)
  registerPhase2Routes(router, {
    db,
    requireStrictUserAuth,
    checkRateLimit: checkDistributedRateLimit,
    resolvePublicOrigin,
  });

  // Premium Main Update Phase 3: Authenticity Guard (LegitGrails + Domestic Partner + Live Multi-Angle Proof)
  registerPhase3Routes(router, {
    db,
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit: checkDistributedRateLimit,
    resolvePublicOrigin,
  });

  // Authenticated session, permissions, linked OAuth providers, CBT upgrade, and signed upload URLs
  registerAuthSessionAndUploadsRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    formatUserPayload,
    sessionRef,
    resolveAuthorizedClosets: resolveRouteClosets,
    buildClosetInClause,
  });

  // Password change, server profile config, permanent account erasure, closet/profile setup
  registerAuthAccountProfileRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    peekRateLimitBlocked,
    checkRateLimit,
    rateBuckets,
    issueUserSession,
    sessionRef,
    clearSessionCookie,
    unlinkUploadIfUnreferenced,
    sanitizeOwnerPrefix,
    sanitizeSafeSlug,
    canWriteClosetOwner,
    formatUserPayload,
    limits: {
      MAX_AUTH_ATTEMPTS_PER_WINDOW,
      MIN_PASSWORD_LEN,
      MAX_PASSWORD_LEN,
      MAX_ANALYTICS_READS_PER_WINDOW,
      MAX_GARMENT_WRITES_PER_WINDOW,
      MAX_WARDROBE_REGEN_PER_WINDOW,
    },
  });

  // Parent-managed child profiles (docs/CHILD_PROFILE_DESIGN.md) — 404 unless CHILD_PROFILES_ENABLED=1
  registerChildProfileRoutes(router, {
    db,
    requireStrictUserAuth,
    checkRateLimit: checkDistributedRateLimit,
  });

  // In-app doorstep pickup requests (docs/PICKUP_REQUEST_DESIGN.md) — 404 unless PICKUP_REQUESTS_ENABLED=1
  registerPickupRoutes(router, {
    db,
    requireStrictUserAuth,
    checkRateLimit: checkDistributedRateLimit,
  });

  mountOnboardingRoutes(router, {
    db,
    saveServerProfileConfig,
    formatUserPayload,
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets: resolveRouteClosets,
    resolveManifestSlotAndGlb,
    parseGarmentRow,
    onboardingPhotoAnalyzer: options.onboardingPhotoAnalyzer,
  });

  mountAiConsentRoutes(router, {
    db,
    requireStrictUserAuth,
    requirePermission,
    formatUserPayload,
  });

  mountClosetRoutes(router, {
    db,
    outboxDir: OUTBOX_DIR,
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    parseGarmentRow,
    saveDataUrlImage,
    inviteEmailSender: options.inviteEmailSender,
  });

  registerGarmentIngestRoutes(router, {
    visionTimeoutMs: options.visionTimeoutMs,
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets: resolveRouteClosets,
    SAMPLE_CAPSULE_CATALOG,
    LEGACY_SAMPLE_KEY_ALIASES,
    parseGarmentRow,
    checkRateLimit,
    MAX_GARMENT_WRITES_PER_WINDOW,
  });
  registerGarmentCrudRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets: resolveRouteClosets,
    buildClosetInClause,
    parseGarmentRow,
    checkRateLimit,
    MAX_GARMENT_WRITES_PER_WINDOW,
    sanitizeSafeHttpsUrl,
    saveDataUrlImage,
    sanitizeGarmentDetailsInput,
  });
  registerGarmentItemRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    canReadClosetOwner,
    canWriteClosetOwner,
    sanitizeGarmentDetailsInput,
    sanitizeSafeHttpsUrl,
    parseGarmentRow,
    saveDataUrlImage,
    unlinkUploadIfUnreferenced,
  });
  registerGarmentLifeRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets: resolveRouteClosets,
    canReadClosetOwner,
    canWriteClosetOwner,
    ...(typeof options.getGarmentLifeToday === 'function'
      ? { getTodayIso: options.getGarmentLifeToday }
      : {}),
  });

  registerShoppingRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    MAX_SHOPPING_ANALYSES_PER_WINDOW,
    resolveAuthorizedClosets: resolveRouteClosets,
    saveDataUrlImage,
    parseGarmentRow,
    buildClosetInClause,
    canWriteClosetOwner,
  });

  registerWeatherRoutes(router, {
    resolveAuthorizedClosets: resolveRouteClosets,
    parseGarmentRow,
    checkDistributedRateLimit,
    requirePermission,
  });

  registerOutfitRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets: resolveRouteClosets,
    buildClosetInClause,
    parseGarmentRow,
    safeParseJsonArray,
    canWriteClosetOwner,
  });

  registerCalendarRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets: resolveRouteClosets,
    buildClosetInClause,
    parseGarmentRow,
    safeParseJsonArray,
    escapeIcsText,
    canWriteClosetOwner,
  });
  registerPackingListRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    resolveAuthorizedClosets: resolveRouteClosets,
    buildClosetInClause,
    safeParseJsonArray,
    parseGarmentRow,
    canWriteClosetOwner,
  });

  registerAnalyticsRoutes(router, {
    resolveAuthorizedClosets: resolveRouteClosets,
    buildClosetInClause,
    parseGarmentRow,
    checkRateLimit,
    requirePermission,
    limits: {
      MAX_ANALYTICS_READS_PER_WINDOW,
    },
  });

  // Wardrobe benchmarks, body shapes, product telemetry, user economy, and laundry basket routes
  registerUserStateAndTelemetryRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets: resolveRouteClosets,
    checkDistributedRateLimit,
    ...(typeof options.getGarmentLifeToday === 'function'
      ? { getTodayIso: options.getGarmentLifeToday }
      : {}),
  });

  // Admin core routes (overview, users, RBAC, demo reset, newsletter subscribers)
  registerAdminCoreRoutes(router, {
    requireStrictUserAuth,
    requireAdmin,
    requirePermission,
    sanitizeSafeSlug,
    newsletterSupport,
    limits: {
      MIN_PASSWORD_LEN,
      MAX_PASSWORD_LEN,
    },
  });

  // Admin CBT Invite Code Gate CRUD
  router.get('/admin/cbt/invites', requireStrictUserAuth, requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const invites = await listCbtInviteCodes(db);
    return res.json({
      ok: true,
      gateEnabled: isCbtGateEnabled(),
      invites,
    });
  });

  router.post('/admin/cbt/invites', requireStrictUserAuth, requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const body = req.body || {};
    const result = await createCbtInviteCode(db, {
      code: body.code || '',
      label: body.label || '',
      maxUses: body.maxUses ?? body.max_uses ?? 1,
      expiresAt: body.expiresAt ?? body.expires_at ?? null,
      createdBy: req.user?.username || 'admin',
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({
        ok: false,
        error: result.error,
        code: result.code,
      });
    }
    return res.status(201).json({ ok: true, invite: result.invite });
  });

  router.delete(
    '/admin/cbt/invites/:code',
    requireStrictUserAuth,
    requireAdmin,
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const result = await deleteCbtInviteCode(db, req.params.code);
      if (!result.ok) {
        return res.status(result.status || 400).json({
          ok: false,
          error: result.error,
          code: result.code,
        });
      }
      return res.json({ ok: true, deletedCode: result.deletedCode });
    }
  );

  // Admin CBT Allowlist Email CRUD
  router.get('/admin/cbt/allowlist', requireStrictUserAuth, requireAdmin, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const allowlist = await listCbtAllowlistEmails(db);
    return res.json({
      ok: true,
      gateEnabled: isCbtGateEnabled(),
      allowlist,
    });
  });

  router.post('/admin/cbt/allowlist', requireStrictUserAuth, requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const body = req.body || {};
    const result = await addCbtAllowlistEmail(db, {
      email: body.email || '',
      note: body.note || '',
      createdBy: req.user?.username || 'admin',
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({
        ok: false,
        error: result.error,
        code: result.code,
      });
    }
    return res.status(201).json({ ok: true, entry: result.entry });
  });

  router.delete(
    '/admin/cbt/allowlist/:email',
    requireStrictUserAuth,
    requireAdmin,
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const result = await removeCbtAllowlistEmail(db, req.params.email);
      if (!result.ok) {
        return res.status(result.status || 400).json({
          ok: false,
          error: result.error,
          code: result.code,
        });
      }
      return res.json({ ok: true, deletedEmail: result.deletedEmail });
    }
  );

  // Admin CBT Feedback Inbox listing
  router.get('/admin/cbt-feedback', requireStrictUserAuth, requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const publicOrigin = resolvePublicOrigin(req);
    const listed = await listFeedbackReports(db, {
      status: typeof req.query?.status === 'string' ? req.query.status : undefined,
      category: typeof req.query?.category === 'string' ? req.query.category : undefined,
      severity: typeof req.query?.severity === 'string' ? req.query.severity : undefined,
      triageBucket:
        typeof req.query?.triageBucket === 'string'
          ? req.query.triageBucket
          : typeof req.query?.triage_bucket === 'string'
            ? req.query.triage_bucket
            : undefined,
      limit: req.query?.limit,
      offset: req.query?.offset,
    });
    const reports = listed.reports.map((report) => {
      const signedScreenshot = report.screenshot_key
        ? buildSignedFeedbackScreenshotUrl(publicOrigin, report.id)
        : null;
      const attachmentCount = Array.isArray(report.attachment_keys)
        ? report.attachment_keys.length
        : 0;
      const attachmentSignedUrls =
        attachmentCount > 0
          ? buildSignedFeedbackAttachmentUrls(publicOrigin, report.id, attachmentCount)
          : [];
      const approvalUrl = buildSignedFeedbackApprovalUrl(publicOrigin, report.id);
      return {
        ...report,
        screenshotUrl: signedScreenshot,
        screenshotSignedUrl: signedScreenshot,
        attachmentCount,
        attachmentUrls: attachmentSignedUrls,
        attachmentSignedUrls,
        approvalUrl,
      };
    });
    return res.json({
      ok: true,
      total: listed.total,
      limit: listed.limit,
      offset: listed.offset,
      reports,
    });
  });

  router.use((err, req, res, _next) => {
    if (res.headersSent) {
      return _next(err);
    }
    const status = Number(err?.status || err?.statusCode) || 500;
    if (status === 403 && err.code === 'PERMISSION_DENIED') {
      return res.status(403).json({
        error: err.message,
        code: err.code,
        requiredPermission: err.requiredPermission,
        role: req.user.role,
        adminContactEmail: getAdminContactEmail(),
      });
    }
    if (status === 400 && (err?.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
      res.status(400).json({ error: '잘못된 JSON 요청 본문입니다.', code: 'INVALID_JSON' });
      return;
    }
    if (status === 413) {
      res.status(413).json({
        error: '요청 본문 크기가 허용 한도를 초과했습니다.',
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }
    if (status >= 500) {
      const errCode = err?.code ? ` code=${err.code}` : '';
      const safePath = String(req.originalUrl || req.path || '').split('?')[0];
      console.error(
        `[API] Unhandled route error (${req.method} ${safePath}${errCode}):`,
        err?.message || err
      );
    }
    res.status(status).json({
      error:
        status >= 500
          ? '서버 내부 오류가 발생했습니다.'
          : String(err?.message || '요청을 처리할 수 없습니다.'),
      ...(status === 403 && err?.code === 'CLOSET_ACCESS_REVOKED'
        ? { code: 'CLOSET_ACCESS_REVOKED' }
        : {}),
    });
  });

  return router;
}
