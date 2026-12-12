import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ACCESSORY_JEWELRY_CATALOG,
  getPersonalColorLabels,
  getStudioSeedImageForGarment,
  inferBagCarrySpec,
  resolveManifestSlotAndGlb,
} from '../src/shared/garmentTaxonomy.js';
import {
  SEASONAL_120_BY_IMAGE_URL,
  SEASONAL_120_CATALOG,
} from '../src/shared/seasonal120Catalog.js';
import db, {
  DATA_DIR,
  DB_DIALECT,
  DB_PATH,
  OUTBOX_DIR,
  SQLITE_DRIVER,
  computeVerificationHash,
  ensureCyberDemoLookSeeds,
  ensureLuxuryStreetSeeds,
  ensureNewSubcategoryMaterialSeeds,
  ensureSiteDemoAccount,
  ensureUnderwearAndSocksSeeds,
  getServerProfileConfig,
  hashPassword,
  initDb,
  isValidHandednessInput,
  normalizeHandednessConfig,
  saveServerProfileConfig,
  seedIfEmpty,
  storage,
  verifyPassword,
} from './db.js';
import {
  buildGoogleAuthorizationUrl,
  createPkceChallenge,
  exchangeGoogleAuthCode,
  fetchGooglePeopleProfile,
  resolveOAuthStateSecret,
  resolveOrCreateGoogleUser,
  resolvePublicOrigin,
  sanitizeAppReturnTo,
  signOAuthStateCookie,
  verifyGoogleIdTokenJwks,
  verifyOAuthStateCookie,
} from './googleOAuthService.js';
import { classifyInBodyType } from '../src/shared/inbodyBodyType.js';
import {
  STARTER_CAPSULE_NOTE_TAG,
  computeOnboardingSummary,
  parseOnboardingStepsJson,
} from '../src/shared/onboardingStarterCapsule.js';
import { mountOnboardingRoutes } from './onboardingRoutes.js';
import { mountClosetRoutes } from './closetRoutes.js';
import {
  buildWishlistClosetKey,
  ensureUserPersonalAndWishlistClosets,
  getAuthorizedClosetsForUser,
  isWishlistClosetKey,
  normalizeOwnershipScope,
  normalizeWishlistPriority,
} from './closetService.js';
import {
  SITE_DEMO_ROLE_CODE,
  assignUserRole,
  getAdminContactEmail,
  getUserRbacContext,
  hasPermission,
  listRbacOverview,
  resetUserPermissionOverrides,
  setUserPermissionOverrides,
  updateRolePermissions,
} from './rbac.js';
import {
  analyzeShoppingCandidate,
  assembleWeatherRecommendationsResponse,
  buildTripPackingList,
  buildWeatherRecommendations,
  fetchTomorrowWeather,
  prepareWeatherRecommendationPlan,
} from './engine.js';
import {
  curateDailyOutfitsWithDirector,
  getPreviousDayCachedItemIds,
  normalizeTpoCategory,
} from './dailyOutfitDirectorService.js';
import { shiftIsoDate } from '../src/shared/outfitStylingEngine.js';
import { hasPremiumFeatureAccess } from '../src/shared/premiumFeatures.js';
import {
  analyzeGarmentPhotos,
  generateStudioCutoutImage,
  lookupOfficialGarmentOnWeb,
} from './garmentVisionService.js';
import {
  buildAuthoritativeOfficialGarmentData,
  ingestOnlineProductUrl,
  ingestOnlineScreenshots,
  inspectGarmentTagAndLookup,
  resolveOfficialSnapshotForUser,
} from './officialAcquisitionService.js';
import {
  detectOfficialLockedPatchViolations,
  normalizeAcquisitionType,
  normalizeOfficialMeasurementsPayload,
} from '../src/shared/garmentAcquisition.js';
import {
  autocompletePlaces,
  getPlaceDetails,
  getServerGoogleMapsApiKey,
  searchNearbyCareShops,
  searchPlacesWithLocation,
} from './mapsProxyService.js';
import {
  dispatchNewsletterNotifications,
  resolveSafeWebhookUrl,
  sendNewsletterVerificationEmail,
} from './newsletterNotifications.js';
import {
  fetchPlaceBackdropBundle,
  proxyPlacePhotoMedia,
  proxyStreetViewImage,
} from './mapsBackdropService.js';
import {
  AGE_GROUPS,
  BODY_SHAPE_OPTIONS,
  WEAR_SLOTS,
  computeBodyMetrics,
  generateStatisticalWardrobeForUser,
  normalizeAgeGroupKey,
  normalizeBodyShapeKey,
} from './wardrobeStatsAndGenerator.js';
import { sendPasswordResetEmail, sendVerificationOtpEmail } from './mailer.js';
import {
  EMAIL_OTP_COOLDOWN_MS,
  PASSWORD_RESET_COOLDOWN_MS,
  PASSWORD_RESET_TTL_MS,
  addCbtAllowlistEmail,
  consumeEmailOtp,
  createCbtInviteCode,
  createEmailOtp,
  createPasswordResetToken,
  deleteCbtInviteCode,
  ensureCbtGateTables,
  getEmailOtpRecord,
  getPasswordResetRecord,
  isCbtGateEnabled,
  listCbtAllowlistEmails,
  listCbtInviteCodes,
  normalizeGateEmail,
  redeemCbtInviteCode,
  removeCbtAllowlistEmail,
  validateCbtAccess,
  verifyAndConsumePasswordResetToken,
  verifyEmailOtp,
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
  recordProductEvents,
} from './productAnalyticsService.js';
import {
  ensureUserStateTables,
  getClosetLaundryBasket,
  getUserEconomyState,
  replaceClosetLaundryBasket,
  upsertUserEconomyState,
} from './userStateService.js';
import { ensureAiQuotaTable } from './aiQuotaService.js';
import { ensureVtonJobsTable } from './vtonJobService.js';
import {
  BILLING_PLANS,
  ensureBillingTables,
  getBillingProviderConfig,
  processPortoneWebhookEvent,
  verifyPortoneWebhookSignature,
} from './billingService.js';
import {
  ensurePushTables,
  getVapidConfig,
  listDispatchCandidates,
  pruneExpiredPushSubscription,
} from './pushNotificationService.js';
import { registerBillingAndAccountRoutes } from './billingAndAccountRouter.js';
import { ensureDevHqTables, registerDevHqRoutes } from './devHqRouter.js';
import { createOfficePlatformRouter } from './officePlatformRouter.js';
import { createHqRouter } from './hq/hqRouter.js';
import { getServerGeminiClient } from './geminiClient.js';
import { registerOpsBriefingRoutes } from './opsBriefingRouter.js';
import { registerPhase1Routes } from './phase1Router.js';
import { registerPhase2Routes } from './phase2Router.js';
import { registerPhase3PublicWebhooks, registerPhase3Routes } from './phase3Router.js';
import { registerNewsletterRoutes } from './routes/newsletterRoutes.js';
import {
  ensureMinigameLeaderboardTable,
  registerMinigameRoutes,
} from './routes/minigameRoutes.js';
import { registerMapsRoutes } from './routes/mapsRoutes.js';
import { registerGarmentIngestRoutes } from './routes/garmentIngestRoutes.js';
import { registerGarmentCrudRoutes } from './routes/garmentCrudRoutes.js';
import { registerGarmentItemRoutes } from './routes/garmentItemRoutes.js';
import { registerShoppingRoutes } from './routes/shoppingRoutes.js';
import { registerOutfitRoutes } from './routes/outfitRoutes.js';
import { registerCalendarRoutes } from './routes/calendarRoutes.js';
import { registerPackingListRoutes } from './routes/packingListRoutes.js';
import { ensureAiCredentialTables } from './aiCredentialService.js';
import { ensureAuthenticityTables } from './authenticity/authenticityService.js';
import { ensureMcpOAuthTables } from './mcpRemoteServer.js';
import { createGeminiAntiSpoofChecker } from './possessionAntiSpoofService.js';
import {
  computeBufferSha256,
  decodeImageDataUrl,
  ensurePossessionProofTable,
  getCategoryPriceBenchmarks,
  verifyAndConsumePossessionProof,
} from './possessionProofService.js';
import {
  awardProgressionXp,
  ensureProgressionTables,
  getProgressionSnapshot,
} from './progressionService.js';
import { computeGarmentInventoryGrade } from '../src/shared/inventoryRarityEngine.js';
import {
  consumeDistributedRateLimit,
  ensureScaleGuardTables,
} from './rateLimitStore.js';
import { ensureClosetAiHistoryTables } from './closetAiHistoryRepository.js';

await initDb();
await ensureCbtGateTables(db);
await ensureCbtFeedbackTable(db);
await ensureProductAnalyticsTables(db);
await ensureUserStateTables(db);
await ensureAiQuotaTable(db);
await ensureVtonJobsTable(db);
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
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MIN_PASSWORD_LEN = 6;
const MAX_PASSWORD_LEN = 128;

let appleJwksCache = { fetchedAt: 0, keys: [] };

function isDevOtpPreviewAllowed() {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_OTP_PREVIEW === 'true';
}

function isMockAppleAuthAllowed() {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_MOCK_APPLE_AUTH === 'true';
}

function sweepBoundedMap(map, ttlMs = WINDOW_MS) {
  const now = Date.now();
  if (map.size > 256) {
    for (const [k, v] of map.entries()) {
      const refTime = v?.windowStart ?? v?.createdAt ?? v?.lastSentAt ?? 0;
      if (now - refTime > ttlMs) {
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

function checkRateLimit(bucketKey, maxCount) {
  sweepBoundedMap(rateBuckets, WINDOW_MS);
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  if (!entry || now - entry.windowStart > WINDOW_MS) {
    rateBuckets.set(bucketKey, { windowStart: now, count: 1, lastAt: now });
    return { allowed: true, remaining: maxCount - 1, retryAfterSec: 0 };
  }
  if (entry.count >= maxCount) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.windowStart + WINDOW_MS - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  entry.count += 1;
  entry.lastAt = now;
  return { allowed: true, remaining: maxCount - entry.count, retryAfterSec: 0 };
}

export async function checkDistributedRateLimit(bucketKey, maxCount, windowMs = WINDOW_MS) {
  const useDistributed =
    DB_DIALECT === 'postgres' || process.env.USE_DISTRIBUTED_RATE_LIMIT === '1';
  if (useDistributed) {
    try {
      return await consumeDistributedRateLimit(db, bucketKey, { maxCount, windowMs });
    } catch {
      // Safe fallback to in-memory limiter if DB bucket query fails
    }
  }
  return checkRateLimit(bucketKey, maxCount);
}

function peekRateLimitBlocked(bucketKey, maxCount) {
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  if (!entry || now - entry.windowStart > WINDOW_MS) {
    return { blocked: false, retryAfterSec: 0 };
  }
  if (entry.count >= maxCount) {
    return {
      blocked: true,
      retryAfterSec: Math.max(1, Math.ceil((entry.windowStart + WINDOW_MS - now) / 1000)),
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

function escapeIcsText(raw) {
  return String(raw ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

export function safeParseJsonArray(raw, fallback = []) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [...fallback];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...fallback];
  } catch {
    return [...fallback];
  }
}

function detectImageMagicExt(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }
  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function sanitizeOwnerPrefix(ownerPrefix) {
  return (
    String(ownerPrefix || 'closet')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 40) || 'closet'
  );
}

function validateAndDecodeDataUrl(dataUrl) {
  const match = String(dataUrl).match(
    /^data:image\/(webp|png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i
  );
  if (!match) {
    return { ok: false, status: 400, error: '지원하지 않는 이미지 데이터 형식입니다.' };
  }
  const b64 = match[2].replace(/\s+/g, '');
  // Fast pre-check before allocating buffer (> 5MB decoded ~= 6.99M base64 chars)
  if (!b64 || b64.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 16) {
    return { ok: false, status: 413, error: '업로드 이미지는 최대 5MB 이하만 허용됩니다.' };
  }
  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, status: 413, error: '업로드 이미지는 최대 5MB 이하만 허용됩니다.' };
  }
  const magicExt = detectImageMagicExt(buffer);
  if (!magicExt) {
    return {
      ok: false,
      status: 400,
      error: '유효하지 않은 이미지 파일 헤더입니다. (PNG/JPEG/WEBP만 허용)',
    };
  }
  return { ok: true, buffer, ext: magicExt };
}

async function saveDataUrlImage(
  dataUrl,
  ownerPrefix,
  fallbackUrl = '/seed/cream-knit.jpg',
  options = {}
) {
  const { persistToDisk = true } = options;
  if (!dataUrl || typeof dataUrl !== 'string') {
    return { ok: true, url: fallbackUrl };
  }

  const trimmed = dataUrl.trim();
  if (trimmed.startsWith('/seed/')) {
    const base = path.basename(trimmed);
    if (
      trimmed !== `/seed/${base}` ||
      base === 'store-terracotta-cardigan.jpg' ||
      !/^[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp)$/.test(base)
    ) {
      return { ok: true, url: fallbackUrl };
    }
    return { ok: true, url: trimmed };
  }

  const safeOwner = sanitizeOwnerPrefix(ownerPrefix);

  if (trimmed.startsWith('/uploads/')) {
    const base = path.basename(trimmed);
    if (trimmed !== `/uploads/${base}` || !/^[a-zA-Z0-9_.-]+\.(jpg|png|webp)$/.test(base)) {
      return { ok: false, status: 400, error: '유효하지 않은 업로드 경로입니다.' };
    }
    const normalizedPath = `/uploads/${base}`;
    const hasOwnerPrefix = base.toLowerCase().startsWith(`${safeOwner}-`);
    const referencedByOwner =
      hasOwnerPrefix ||
      Boolean(
        await db
          .prepare('SELECT 1 FROM garments WHERE closet_owner = ? AND image_url = ? LIMIT 1')
          .get(String(ownerPrefix || ''), normalizedPath)
      ) ||
      Boolean(
        await db
          .prepare('SELECT 1 FROM shopping_checks WHERE closet_owner = ? AND image_url = ? LIMIT 1')
          .get(String(ownerPrefix || ''), normalizedPath)
      );

    if (!referencedByOwner) {
      return {
        ok: false,
        status: 403,
        error: '다른 사용자의 업로드 이미지를 참조할 수 없습니다.',
      };
    }
    return { ok: true, url: normalizedPath };
  }

  if (trimmed.startsWith('data:')) {
    const decoded = validateAndDecodeDataUrl(trimmed);
    if (!decoded.ok) return decoded;
    if (!persistToDisk) {
      return { ok: true, url: fallbackUrl };
    }
    const filename = `${safeOwner}-${crypto.randomUUID()}.${decoded.ext}`;
    const contentType =
      decoded.ext === 'webp' ? 'image/webp' : decoded.ext === 'png' ? 'image/png' : 'image/jpeg';
    try {
      const stored = await storage.putUpload(filename, decoded.buffer, contentType);
      return { ok: true, url: stored.url };
    } catch {
      return { ok: false, status: 400, error: '유효하지 않은 업로드 파일명입니다.' };
    }
  }

  return { ok: true, url: fallbackUrl };
}

async function unlinkUploadIfUnreferenced(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string' || !imageUrl.startsWith('/uploads/')) return;
  const safeBase = path.basename(imageUrl);
  if (imageUrl !== `/uploads/${safeBase}`) return;

  // Never delete if another garment or shopping_check row still references this upload
  const stillReferencedByGarment = await db
    .prepare(
      'SELECT 1 FROM garments WHERE image_url = ? OR back_image_url = ? OR original_front_url = ? OR receipt_image_url = ? LIMIT 1'
    )
    .get(imageUrl, imageUrl, imageUrl, imageUrl);
  if (stillReferencedByGarment) return;

  const stillReferencedByCheck = await db
    .prepare('SELECT 1 FROM shopping_checks WHERE image_url = ? LIMIT 1')
    .get(imageUrl);
  if (stillReferencedByCheck) return;

  try {
    await storage.deleteUpload(safeBase);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code !== 'ENOENT') {
      console.warn('[Uploads] Failed to unlink orphaned upload:', safeBase, err.code);
    }
  }
}

function safeParseJsonObject(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sanitizeGarmentDetailsInput(raw) {
  const obj = safeParseJsonObject(raw);
  const clean = {};
  const allowedStringKeys = [
    'waist_type',
    'rise',
    'length_profile',
    'neckline',
    'sleeve_length',
    'tuck_in',
    'coat_length',
    'closure_type',
    'heel_height',
    'shaft_height',
    'back_detail',
  ];
  for (const key of allowedStringKeys) {
    if (obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim()) {
      clean[key] = String(obj[key]).trim().slice(0, 120);
    }
  }
  if (typeof obj.belt_compatible === 'boolean') {
    clean.belt_compatible = obj.belt_compatible;
  }
  const allowedSizeSystems = new Set(['inch', 'kr_women', 'alpha', 'kr_numeric', 'shoe_mm', 'custom']);
  if (typeof obj.size_system === 'string' && allowedSizeSystems.has(obj.size_system.trim())) {
    clean.size_system = obj.size_system.trim();
  }
  const parsedWaistInch = Number(obj.waist_inch);
  if (
    clean.size_system === 'inch' &&
    Number.isInteger(parsedWaistInch) &&
    parsedWaistInch >= 23 &&
    parsedWaistInch <= 42
  ) {
    clean.waist_inch = parsedWaistInch;
  }
  if (obj.care_profile && typeof obj.care_profile === 'object' && !Array.isArray(obj.care_profile)) {
    const cp = obj.care_profile;
    const safeCareLabelUrl =
      typeof cp.careLabelImageUrl === 'string' &&
      cp.careLabelImageUrl.length <= 120000 &&
      (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(cp.careLabelImageUrl) ||
        /^\/uploads\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/i.test(cp.careLabelImageUrl))
        ? cp.careLabelImageUrl
        : null;
    clean.care_profile = {
      ...(cp.washMethod ? { washMethod: String(cp.washMethod).trim().slice(0, 32) } : {}),
      ...(Number.isFinite(Number(cp.waterTempC)) ? { waterTempC: Number(cp.waterTempC) } : {}),
      ...(cp.tumbleDry ? { tumbleDry: String(cp.tumbleDry).trim().slice(0, 32) } : {}),
      ...(cp.bleach ? { bleach: String(cp.bleach).trim().slice(0, 32) } : {}),
      ...(cp.iron ? { iron: String(cp.iron).trim().slice(0, 32) } : {}),
      ...(cp.colorBleedRisk ? { colorBleedRisk: String(cp.colorBleedRisk).trim().slice(0, 24) } : {}),
      ...(cp.colorGroup ? { colorGroup: String(cp.colorGroup).trim().slice(0, 24) } : {}),
      ...(typeof cp.needsLaundryNet === 'boolean' ? { needsLaundryNet: cp.needsLaundryNet } : {}),
      ...(cp.source ? { source: String(cp.source).trim().slice(0, 32) } : {}),
      ...(safeCareLabelUrl ? { careLabelImageUrl: safeCareLabelUrl } : {}),
    };
  }
  return clean;
}

function sanitizeSafeHttpsUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return '';
    return u.toString().slice(0, 500);
  } catch {
    return '';
  }
}

function parseGarmentRow(row) {
  if (!row) return null;
  const seasons = safeParseJsonArray(row.seasons, ['봄', '가을']);
  const cpw = row.wear_count > 0 ? Math.round(row.price / row.wear_count) : row.price;
  let imageUrl = row.image_url;
  if (
    !imageUrl ||
    imageUrl.startsWith('data:image/svg+xml') ||
    imageUrl === '/seed/store-terracotta-cardigan.jpg'
  ) {
    imageUrl = getStudioSeedImageForGarment(row.category, row.subcategory);
  }
  const manifestSpec = resolveManifestSlotAndGlb(row.category, row.subcategory);
  const bagSpec = inferBagCarrySpec(row);
  const resolvedNotes = row.notes || '';
  const garmentDetails = safeParseJsonObject(row.garment_details_json);
  const officialMeasurements = normalizeOfficialMeasurementsPayload(row.official_measurements_json);
  const seasonalMeta = SEASONAL_120_BY_IMAGE_URL[imageUrl] || null;
  return {
    ...row,
    ...(seasonalMeta
      ? {
          name_en: seasonalMeta.name_en,
          primary_season: seasonalMeta.primary_season,
          sleeveLength: seasonalMeta.sleeveLength,
          hemLength: seasonalMeta.hemLength,
          shoeExposure: seasonalMeta.shoeExposure,
          layerOrder: seasonalMeta.layerOrder,
        }
      : {}),
    image_url: imageUrl,
    back_image_url: row.back_image_url || null,
    original_front_url: row.original_front_url || null,
    seasons,
    size: row.size || '',
    price: Number(row.price || 0),
    purchase_price: Number(row.price || 0),
    notes: resolvedNotes,
    memo: resolvedNotes,
    fabric: row.fabric || 'cotton',
    fit: row.fit || '',
    texture_feel: row.texture_feel || '',
    material_composition: row.material_composition || '',
    thickness: row.thickness || 'medium',
    style_mood: row.style_mood || 'minimal',
    purchase_date: row.purchase_date || '',
    purchase_store: row.purchase_store || '',
    product_code: row.product_code || '',
    care_tip: row.care_tip || '',
    fit_note: row.fit_note || '',
    garment_details: garmentDetails,
    official_source_url: row.official_source_url || '',
    cutout_source: row.cutout_source || 'local',
    acquisition_type: normalizeAcquisitionType(row.acquisition_type),
    official_locked: Boolean(Number(row.official_locked || 0) === 1),
    barcode: row.barcode || '',
    official_measurements: officialMeasurements,
    owner_user_id:
      row.owner_user_id !== null && row.owner_user_id !== undefined
        ? Number(row.owner_user_id)
        : null,
    owner_display_name: row.owner_display_name || null,
    ownership_scope: normalizeOwnershipScope(row.ownership_scope, 'personal'),
    source_closet_key: row.source_closet_key || null,
    wishlist_url: row.wishlist_url || '',
    wishlist_priority: normalizeWishlistPriority(row.wishlist_priority, 'medium'),
    is_wishlist: isWishlistClosetKey(row.closet_owner),
    slot_key: row.slot_key || manifestSpec.slotKey,
    base_glb: row.base_glb || manifestSpec.baseGlb,
    physics_preset: row.physics_preset || manifestSpec.physicsPreset,
    custom_texture: Boolean(row.custom_texture || String(imageUrl).startsWith('/uploads/')),
    water_resistant: Boolean(row.water_resistant),
    is_favorite: Boolean(row.is_favorite),
    has_strap: bagSpec.isBag ? bagSpec.has_strap : null,
    bag_carry_style: bagSpec.isBag ? bagSpec.bag_carry_style : null,
    possession_verified: Boolean(Number(row.possession_verified || 0) === 1),
    possession_proof_id: row.possession_proof_id || null,
    possession_verified_at: row.possession_verified_at || null,
    ownership_proof_method: String(
      row.ownership_proof_method ||
        (Number(row.possession_verified || 0) === 1 ? 'live_camera' : 'none')
    ),
    receipt_image_url: row.receipt_image_url || null,
    receipt_verified_at: row.receipt_verified_at || null,
    receipt_meta: safeParseJsonObject(row.receipt_meta_json),
    authenticity_status: String(row.authenticity_status || 'none'),
    authenticity_partner: row.authenticity_partner || null,
    authenticity_submission_id: row.authenticity_submission_id || null,
    authenticity_verified_at: row.authenticity_verified_at || null,
    inventory_grade: String(row.inventory_grade || 'normal'),
    custom_rune_note: row.custom_rune_note || '',
    cpw,
  };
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
                    SUM(CASE WHEN notes LIKE ? THEN 1 ELSE 0 END) AS starter
             FROM garments
             WHERE closet_owner = ?`
          )
          .get(`${STARTER_CAPSULE_NOTE_TAG}%`, u.default_closet);
        garmentCount = Number(counts?.total || 0);
        starterCapsuleCount = Number(counts?.starter || 0);
      } catch {
        garmentCount = 0;
        starterCapsuleCount = 0;
      }
    }
  }
  const onboarding = computeOnboardingSummary(u);
  const rawSubTier = String(u.subscription_tier || 'free').trim().toLowerCase();
  const isPremium = rbac.roleCode === 'admin' || rawSubTier === 'premium' || rawSubTier === 'pro';
  const subscriptionTier = isPremium ? 'premium' : 'free';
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
    subscriptionSource: u.subscription_source || (rbac.roleCode === 'admin' ? 'admin' : null),
    premiumUpgradedAt: u.premium_upgraded_at || null,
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
        SELECT s.token, s.expires_at, u.*
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ?
      `)
      .get(token);

    if (session && new Date(session.expires_at) >= new Date()) {
      // If caller explicitly sent X-Demo-Mode: sample while logged in, keep user auth but mark sample header if needed
      req.userRow = session;
      req.user = await formatUserPayload(session);
      req.userClosetAuth = await getAuthorizedClosetsForUser(db, session, req.user.role);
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

function blockIfSessionLacksPermission(permissionCode, customMessage) {
  return async (req, res, next) => {
    const token = getAuthToken(req);
    if (!token) return next();
    try {
      const session = await db
        .prepare(`
          SELECT s.expires_at, u.*
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token = ?
        `)
        .get(token);
      if (session && new Date(session.expires_at) >= new Date()) {
        const rbac = await getUserRbacContext(db, session);
        if (!hasPermission(rbac.permissions, permissionCode)) {
          return res.status(403).json({
            error:
              customMessage ||
              '사이트 데모 권한에서는 외부 유료 API 프록시를 사용할 수 없습니다.',
            code: 'PERMISSION_DENIED',
            requiredPermission: permissionCode,
            role: rbac.roleCode,
            adminContactEmail: getAdminContactEmail(),
          });
        }
      }
    } catch {
      // Ignore lookup failure on public proxy check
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
  await ensureUserPersonalAndWishlistClosets(db, userRow);
  const { ttlMs = 30 * 24 * 60 * 60 * 1000, setCookie = true } = options;
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + ttlMs).toISOString();
  await db
    .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(token, userRow.id, expires);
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
      const res = await fetchImpl('https://appleid.apple.com/auth/keys', {
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) throw new Error(`Failed to fetch Apple JWKS (${res.status})`);
      const body = await res.json();
      appleJwksCache = {
        fetchedAt: Date.now(),
        keys: Array.isArray(body?.keys) ? body.keys : [],
      };
    };

    let refreshedInCall = false;
    if (Date.now() - appleJwksCache.fetchedAt > 60 * 60 * 1000 || appleJwksCache.keys.length === 0) {
      await refreshAppleJwks();
      refreshedInCall = true;
    }

    let jwk = appleJwksCache.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
    // Auto-refresh Apple JWKS once on unknown kid cache miss (handles Apple key rotation gracefully)
    if (!jwk && !refreshedInCall) {
      await refreshAppleJwks();
      jwk = appleJwksCache.keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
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
  const AUTH_WEBHOOK_PATH_RE =
    /^\/(?:api\/)?authenticity\/webhooks\/(?:legitgrails|kr_atelier_partner)(?:\?.*)?$/i;
  const MAX_AUTH_WEBHOOK_BYTES = 128 * 1024;
  const HQ_PATH_RE = /^\/(?:api\/)?hq\/v1(?:\/|$)/i;
  const MAX_HQ_BODY_BYTES = 32 * 1024;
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
        if (AUTH_WEBHOOK_PATH_RE.test(reqPath)) {
          if (buf.length > MAX_AUTH_WEBHOOK_BYTES) {
            const err = new Error('Webhook payload too large');
            err.status = 413;
            throw err;
          }
          req.rawBody = buf;
        }
      },
    })
  );
  const googleVerifier = options.verifyGoogleIdToken || verifyGoogleIdToken;
  const googleCodeExchanger = options.exchangeGoogleAuthCode || exchangeGoogleAuthCode;
  const googlePeopleFetcher = options.fetchGooglePeopleProfile || fetchGooglePeopleProfile;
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

  registerNewsletterRoutes(router, {
    checkRateLimit,
    MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW,
    peekRateLimitBlocked,
    timingSafeStringEquals,
    rateBuckets,
    options,
    isDevOtpPreviewAllowed,
  });

  registerMinigameRoutes(router, {
    checkRateLimit,
  });

  // Pre-registration Email OTP Step 1: Send 6-digit OTP persisted in email_otp_codes via Resend
  router.post('/auth/send-verification', async (req, res) => {
    const cleanEmail = normalizeGateEmail(req.body?.email || '');
    if (!cleanEmail) {
      return res.status(400).json({ error: '유효한 이메일 주소를 입력해 주세요.' });
    }

    const ipRate = await checkDistributedRateLimit(
      `preotpip:${req.ip || 'local'}`,
      MAX_DISPATCH_PER_WINDOW * 3
    );
    if (!ipRate.allowed) {
      return res.status(429).json({
        error: `인증 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const existingVerified = await db
      .prepare('SELECT id FROM users WHERE lower(email) = ? AND verified_at IS NOT NULL')
      .get(cleanEmail);
    if (existingVerified) {
      return res.status(409).json({ error: '이미 가입된 이메일 주소입니다.' });
    }

    const prevOtp = await getEmailOtpRecord(db, cleanEmail);
    if (prevOtp?.created_at) {
      const elapsedMs = Date.now() - Date.parse(prevOtp.created_at);
      if (Number.isFinite(elapsedMs) && elapsedMs < RESEND_COOLDOWN_MS) {
        const retryAfterSec = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - elapsedMs) / 1000));
        return res.status(429).json({
          error: `재발송 쿨타임 중입니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
          code: 'RESEND_COOLDOWN',
          retryAfterSec,
        });
      }
    }

    const rate = await checkDistributedRateLimit(`preotp:${cleanEmail}`, MAX_DISPATCH_PER_WINDOW);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `인증 메일 발송 한도(10분당 ${MAX_DISPATCH_PER_WINDOW}회)를 초과했습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const verifyToken = crypto.randomBytes(24).toString('hex');
    const created = await createEmailOtp(db, {
      email: cleanEmail,
      purpose: 'register',
      payload: { token: verifyToken },
      ttlMs: OTP_TTL_MS,
    });
    rateBuckets.delete(`preotpfail:${cleanEmail}`);

    const lang = String(req.body?.lang || 'ko').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const mailResult = await sendVerificationOtpEmail(
      {
        to: cleanEmail,
        code: created.code,
        lang,
        expiresMinutes: Math.round(OTP_TTL_MS / 60_000),
      },
      mailerOptions
    );
    if (mailResult.provider === 'missing_key') {
      console.error('[Auth Mailer] RESEND_API_KEY is missing in production (send-verification)');
      return res.status(503).json({
        ok: false,
        error: '이메일 발송 서비스가 아직 구성되지 않았습니다.',
        code: 'RESEND_API_KEY_NOT_CONFIGURED',
      });
    }

    const payload = {
      ok: true,
      resendCooldownSec: 60,
      cooldownSec: 60,
      expiresInSec: Math.floor(OTP_TTL_MS / 1000),
      remainingResends: rate.remaining,
      delivered: mailResult.delivered,
      mailProvider: mailResult.provider,
    };
    if (isDevOtpPreviewAllowed()) {
      payload.devPreviewCode = created.code;
      payload.devOtpCode = created.code;
    }
    res.json(payload);
  });

  // Pre-registration Email OTP Step 2: Verify 6-digit OTP persisted in email_otp_codes
  router.post('/auth/verify-email-code', async (req, res) => {
    const cleanEmail = normalizeGateEmail(req.body?.email || '');
    const code = String(req.body?.code || '').trim();
    if (!cleanEmail || !code) {
      return res.status(400).json({ error: '이메일과 6자리 인증코드를 입력해 주세요.' });
    }

    const blockCheck = peekRateLimitBlocked(`preotpfail:${cleanEmail}`, MAX_VERIFY_FAILS_PER_WINDOW);
    if (blockCheck.blocked) {
      return res.status(429).json({
        error: `인증번호 입력 실패 횟수(${MAX_VERIFY_FAILS_PER_WINDOW}회)를 초과했습니다. ${blockCheck.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'OTP_ATTEMPTS_EXCEEDED',
        retryAfterSec: blockCheck.retryAfterSec,
      });
    }

    const verified = await verifyEmailOtp(db, {
      email: cleanEmail,
      code,
      purpose: 'register',
      markVerified: true,
      maxAttempts: MAX_VERIFY_FAILS_PER_WINDOW,
    });
    if (!verified.ok) {
      if (verified.code === 'OTP_MISMATCH') {
        checkRateLimit(`preotpfail:${cleanEmail}`, MAX_VERIFY_FAILS_PER_WINDOW);
      }
      return res.status(verified.status || 400).json({
        error: verified.error,
        code: verified.code,
        ...(verified.remainingAttempts !== undefined
          ? { remainingAttempts: verified.remainingAttempts }
          : {}),
      });
    }

    res.json({ ok: true, verified: true });
  });

  // Pre-registration Email OTP Step 3: Complete sign-up with EMPTY personal closet + CBT gate enforcement
  router.post('/auth/register-email', async (req, res) => {
    const ipRate = checkRateLimit(`regemail:${req.ip || 'local'}`, 12);
    if (!ipRate.allowed) {
      return res.status(429).json({
        error: `가입 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후에 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const {
      email = '',
      code = '',
      password = '',
      displayName = '',
      closetName = '',
      gender = 'male',
      heightCm: rawHeightCm,
      height_cm: rawHeightSnake,
      weightKg: rawWeightKg,
      weight_kg: rawWeightSnake,
      bodyShape: rawBodyShape,
      body_shape: rawBodyShapeSnake,
    } = req.body || {};

    const cleanEmail = normalizeGateEmail(email);
    const codeStr = String(code || '').trim();
    const otpCheck = await verifyEmailOtp(db, {
      email: cleanEmail,
      code: codeStr,
      purpose: 'register',
      consume: false,
      acceptAlreadyVerified: true,
      maxAttempts: MAX_VERIFY_FAILS_PER_WINDOW,
    });
    if (!otpCheck.ok) {
      if (otpCheck.code === 'OTP_MISMATCH') {
        checkRateLimit(`preotpfail:${cleanEmail}`, MAX_VERIFY_FAILS_PER_WINDOW);
      }
      return res.status(otpCheck.status || 400).json({
        error:
          otpCheck.code === 'OTP_NOT_FOUND' || otpCheck.code === 'OTP_EXPIRED'
            ? '이메일 인증코드가 만료되었거나 확인되지 않았습니다.'
            : otpCheck.error,
        code: otpCheck.code,
      });
    }

    const pwStr = typeof password === 'string' ? password : String(password ?? '');
    if (pwStr.length < MIN_PASSWORD_LEN || pwStr.length > MAX_PASSWORD_LEN) {
      return res.status(400).json({
        error: `비밀번호는 ${MIN_PASSWORD_LEN}자 이상 ${MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
      });
    }

    const existingEmail = await db
      .prepare('SELECT id FROM users WHERE lower(email) = ?')
      .get(cleanEmail);
    if (existingEmail) {
      return res.status(409).json({ error: '이미 가입된 이메일 주소입니다.' });
    }

    const inviteCode = extractInviteCode(req);
    const gateCheck = await validateCbtAccess(db, { email: cleanEmail, inviteCode });
    if (!gateCheck.allowed) {
      return res.status(gateCheck.status || 403).json({
        error: gateCheck.error,
        code: gateCheck.code,
      });
    }

    let baseUsername = sanitizeSafeSlug(cleanEmail.split('@')[0], 'member').slice(0, 20);
    if (baseUsername.length < 2) baseUsername = `user_${baseUsername}`;
    let cleanUsername = baseUsername;
    while (await db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUsername)) {
      cleanUsername = `${baseUsername}_${crypto.randomInt(100, 9999)}`;
    }

    const parseSignupNum = (v, min, max) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (Number.isNaN(n) || n <= 0) return null;
      return Number(Math.max(min, Math.min(max, n)).toFixed(1));
    };

    const cleanGender = gender === 'female' ? 'female' : 'male';
    const cleanHeightCm = parseSignupNum(rawHeightCm ?? rawHeightSnake, 120, 220);
    const cleanWeightKg = parseSignupNum(rawWeightKg ?? rawWeightSnake, 30, 180);
    const cleanBodyShape = normalizeBodyShapeKey(rawBodyShape ?? rawBodyShapeSnake);

    const cleanDisplayName = String(displayName || cleanUsername).trim().slice(0, 60);
    const cleanClosetName = String(closetName || `${cleanDisplayName}의 옷장`).trim().slice(0, 80);
    const closetKey = `closet_${cleanUsername}`;
    const nowIso = new Date().toISOString();
    const vHash = computeVerificationHash(cleanUsername, cleanEmail, nowIso);

    let createdUser;
    try {
      createdUser = await db.transaction(async () => {
        if (gateCheck.matchedBy === 'invite_code') {
          const redeemed = await redeemCbtInviteCode(db, gateCheck.inviteCode);
          if (!redeemed.ok) {
            const gateErr = new Error(redeemed.error);
            gateErr.status = redeemed.status || 403;
            gateErr.code = redeemed.code;
            throw gateErr;
          }
        }
        const inserted = await db
          .prepare(`
            INSERT INTO users (
              username, email, password_hash, display_name, role, default_closet,
              closet_name, verification_token, verification_code, verified_at, verification_hash,
              gender, height_cm, weight_kg, body_shape, profile_completed, auth_provider, verify_last_sent_at, verify_send_count, verify_fail_count
            ) VALUES (?, ?, ?, ?, 'member', ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, 1, 'email', ?, 1, 0)
          `)
          .run(
            cleanUsername,
            cleanEmail,
            hashPassword(pwStr),
            cleanDisplayName,
            closetKey,
            cleanClosetName,
            nowIso,
            vHash,
            cleanGender,
            cleanHeightCm,
            cleanWeightKg,
            cleanBodyShape,
            nowIso
          );
        const createdId = Number(inserted?.lastInsertRowid || 0);
        if (createdId > 0) {
          await assignUserRole(db, createdId, 'member');
        }
        return db.prepare('SELECT * FROM users WHERE username = ?').get(cleanUsername);
      });
    } catch (err) {
      if (err?.status === 403 && err?.code) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    await consumeEmailOtp(db, cleanEmail);
    const sessionToken = await issueUserSession(req, res, createdUser);

    res.status(201).json({
      ok: true,
      token: sessionToken,
      user: await formatUserPayload(createdUser),
    });
  });

  // 1. Email-verified registration (creates EMPTY personal closet_<username>, persists OTP in DB + sends Resend mail)
  router.post('/auth/register', async (req, res) => {
    const {
      username = '',
      email = '',
      password = '',
      display_name = '',
      displayName = '',
      closet_name = '',
      closetName = '',
      lang = 'ko',
    } = req.body || {};

    const ipKey = `reg:${req.ip || 'local'}`;
    const rate = checkRateLimit(ipKey, 12);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후에 다시 시도해 주세요.`,
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const cleanUsername = sanitizeSafeSlug(username, '');
    const cleanEmail = normalizeGateEmail(email);
    const cleanDisplayName = String(display_name || displayName || cleanUsername)
      .trim()
      .slice(0, 60);
    const cleanClosetName =
      String(closet_name || closetName || '').trim().slice(0, 80) || null;
    const pwStr = typeof password === 'string' ? password : String(password ?? '');

    if (!cleanUsername || cleanUsername.length < 2) {
      return res.status(400).json({ error: '아이디는 영문/숫자 2자 이상으로 입력해 주세요.' });
    }
    if (!cleanEmail) {
      return res.status(400).json({ error: '유효한 이메일 주소를 입력해 주세요.' });
    }
    if (pwStr.length < MIN_PASSWORD_LEN || pwStr.length > MAX_PASSWORD_LEN) {
      return res.status(400).json({
        error: `비밀번호는 ${MIN_PASSWORD_LEN}자 이상 ${MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
      });
    }

    const exists = await db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUsername);
    if (exists) {
      return res.status(409).json({ error: '이미 사용 중인 아이디입니다.' });
    }
    const emailExists = await db
      .prepare('SELECT id FROM users WHERE lower(email) = ?')
      .get(cleanEmail);
    if (emailExists) {
      return res.status(409).json({ error: '이미 가입된 이메일 주소입니다.' });
    }

    const inviteCode = extractInviteCode(req);
    const gateCheck = await validateCbtAccess(db, { email: cleanEmail, inviteCode });
    if (!gateCheck.allowed) {
      return res.status(gateCheck.status || 403).json({
        error: gateCheck.error,
        code: gateCheck.code,
      });
    }

    const closetKey = `closet_${cleanUsername}`;
    const verifyToken = crypto.randomBytes(24).toString('hex');
    const verificationCode = String(crypto.randomInt(100000, 1000000));
    const nowIso = new Date().toISOString();

    try {
      await db.transaction(async () => {
        if (gateCheck.matchedBy === 'invite_code') {
          const redeemed = await redeemCbtInviteCode(db, gateCheck.inviteCode);
          if (!redeemed.ok) {
            const gateErr = new Error(redeemed.error);
            gateErr.status = redeemed.status || 403;
            gateErr.code = redeemed.code;
            throw gateErr;
          }
        }
        const inserted = await db
          .prepare(`
            INSERT INTO users (
              username, email, password_hash, display_name, role, default_closet,
              closet_name, verification_token, verification_code, verified_at, verification_hash,
              profile_completed, auth_provider, verify_last_sent_at, verify_send_count, verify_fail_count
            ) VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?, NULL, NULL, 0, 'email', ?, 1, 0)
          `)
          .run(
            cleanUsername,
            cleanEmail,
            hashPassword(pwStr),
            cleanDisplayName,
            closetKey,
            cleanClosetName,
            verifyToken,
            verificationCode,
            nowIso
          );
        const createdId = Number(inserted?.lastInsertRowid || 0);
        if (createdId > 0) {
          await assignUserRole(db, createdId, 'member');
        }
      });
    } catch (err) {
      if (err?.status === 403 && err?.code) {
        return res.status(403).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    await createEmailOtp(db, {
      email: cleanEmail,
      code: verificationCode,
      purpose: 'verify_account',
      payload: { username: cleanUsername, token: verifyToken },
      ttlMs: OTP_TTL_MS,
    });

    const verifyUrl = `/?verify_token=${verifyToken}`;
    const fullVerifyUrl = `${resolvePublicOrigin(req)}${verifyUrl}`;
    const mailResult = await sendVerificationOtpEmail(
      {
        to: cleanEmail,
        code: verificationCode,
        lang: String(lang || 'ko').trim().toLowerCase() === 'en' ? 'en' : 'ko',
        expiresMinutes: Math.round(OTP_TTL_MS / 60_000),
        verifyUrl: fullVerifyUrl,
      },
      mailerOptions
    );
    if (mailResult.provider === 'missing_key') {
      console.error('[Auth Mailer] RESEND_API_KEY is missing in production (register)');
    }

    const allowPreview = isDevOtpPreviewAllowed();
    const responsePayload = {
      ok: true,
      username: cleanUsername,
      email: cleanEmail,
      displayName: cleanDisplayName,
      defaultCloset: closetKey,
      cooldownSec: 60,
      delivered: mailResult.delivered,
      mailProvider: mailResult.provider,
      user: {
        username: cleanUsername,
        email: cleanEmail,
        displayName: cleanDisplayName,
        defaultCloset: closetKey,
      },
      verification: {
        cooldownSec: 60,
        expiresInSec: Math.floor(OTP_TTL_MS / 1000),
        remainingResends: MAX_DISPATCH_PER_WINDOW - 1,
        ...(allowPreview
          ? {
              token: verifyToken,
              code: verificationCode,
              verifyUrl,
            }
          : {}),
      },
      message: '인증 메일이 발송되었습니다.',
    };
    if (allowPreview) {
      responsePayload.verificationToken = verifyToken;
      responsePayload.verificationCode = verificationCode;
      responsePayload.verifyUrl = verifyUrl;
      responsePayload.devPreviewCode = verificationCode;
      responsePayload.devOtpCode = verificationCode;
    }

    res.status(201).json(responsePayload);
  });

  // 1b. Resend email verification with 60s cooldown, DB OTP persistence & Resend delivery
  router.post('/auth/resend-verification', async (req, res) => {
    const ipRate = checkRateLimit(`resendip:${req.ip || 'local'}`, MAX_DISPATCH_PER_WINDOW * 3);
    if (!ipRate.allowed) {
      return res.status(429).json({
        error: `재발송 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const identifier = String(req.body?.identifier || req.body?.email || req.body?.username || '')
      .trim()
      .toLowerCase();
    if (!identifier) {
      return res.status(400).json({ error: '아이디 또는 이메일을 입력해 주세요.' });
    }
    const user = await db
      .prepare('SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ?')
      .get(identifier, identifier);
    if (!user) {
      return res.status(404).json({ error: '해당 계정을 찾을 수 없습니다.' });
    }
    if (user.verified_at && user.verification_hash) {
      return res.status(400).json({ error: '이미 이메일 인증이 완료된 계정입니다.' });
    }

    if (user.verify_last_sent_at) {
      const elapsedMs = Date.now() - new Date(user.verify_last_sent_at).getTime();
      if (elapsedMs < RESEND_COOLDOWN_MS) {
        const retryAfterSec = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - elapsedMs) / 1000));
        return res.status(429).json({
          error: `재발송 쿨타임 중입니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
          code: 'RESEND_COOLDOWN',
          retryAfterSec,
        });
      }
    }

    const rate = checkRateLimit(`resend:${user.id}`, MAX_DISPATCH_PER_WINDOW);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `인증 메일 발송 한도(10분당 ${MAX_DISPATCH_PER_WINDOW}회)를 초과했습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const verifyToken = crypto.randomBytes(24).toString('hex');
    const verificationCode = String(crypto.randomInt(100000, 1000000));
    const nowIso = new Date().toISOString();
    await db
      .prepare(`
        UPDATE users
        SET verification_token = ?,
            verification_code = ?,
            verify_last_sent_at = ?,
            verify_send_count = COALESCE(verify_send_count, 0) + 1,
            verify_fail_count = 0
        WHERE id = ?
      `)
      .run(verifyToken, verificationCode, nowIso, user.id);
    rateBuckets.delete(`otpfail:${user.id}`);

    if (user.email) {
      await createEmailOtp(db, {
        email: user.email,
        code: verificationCode,
        purpose: 'verify_account',
        payload: { username: user.username, token: verifyToken },
        ttlMs: OTP_TTL_MS,
      });
    }

    const verifyUrl = `/?verify_token=${verifyToken}`;
    const fullVerifyUrl = `${resolvePublicOrigin(req)}${verifyUrl}`;
    const lang = String(req.body?.lang || 'ko').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const mailResult = await sendVerificationOtpEmail(
      {
        to: user.email,
        code: verificationCode,
        lang,
        expiresMinutes: Math.round(OTP_TTL_MS / 60_000),
        verifyUrl: fullVerifyUrl,
      },
      mailerOptions
    );
    if (mailResult.provider === 'missing_key') {
      console.error('[Auth Mailer] RESEND_API_KEY is missing in production (resend-verification)');
      return res.status(503).json({
        ok: false,
        error: '이메일 발송 서비스가 아직 구성되지 않았습니다.',
        code: 'RESEND_API_KEY_NOT_CONFIGURED',
      });
    }

    const allowPreview = isDevOtpPreviewAllowed();
    const payload = {
      ok: true,
      cooldownSec: 60,
      remainingResends: rate.remaining,
      delivered: mailResult.delivered,
      mailProvider: mailResult.provider,
      user: {
        username: user.username,
        email: user.email,
        displayName: user.display_name,
      },
      verification: {
        cooldownSec: 60,
        expiresInSec: Math.floor(OTP_TTL_MS / 1000),
        remainingResends: rate.remaining,
        ...(allowPreview
          ? {
              token: verifyToken,
              code: verificationCode,
              verifyUrl,
            }
          : {}),
      },
    };
    if (allowPreview) {
      payload.devPreviewCode = verificationCode;
      payload.devOtpCode = verificationCode;
    }

    res.json(payload);
  });

  // 2. Verify landing info
  router.get('/auth/verify-info', async (req, res) => {
    const token = String(req.query.token || '').trim();
    if (!token) {
      return res.status(400).json({ error: '인증 토큰이 누락되었습니다.' });
    }
    const user = await db.prepare('SELECT * FROM users WHERE verification_token = ?').get(token);
    if (!user || !timingSafeStringEquals(user.verification_token || '', token)) {
      return res.status(404).json({ error: '유효하지 않거나 만료된 이메일 인증 링크입니다.' });
    }
    const alreadyVerified = Boolean(user.verified_at && user.verification_hash);
    if (
      !alreadyVerified &&
      user.verify_last_sent_at &&
      Date.now() - new Date(user.verify_last_sent_at).getTime() > OTP_TTL_MS
    ) {
      return res.status(400).json({
        error: '이메일 인증 링크 유효시간(10분)이 만료되었습니다. 재발송 후 다시 시도해 주세요.',
        code: 'OTP_EXPIRED',
      });
    }

    res.json({
      ok: true,
      username: user.username,
      email: user.email,
      displayName: user.display_name,
      alreadyVerified,
      verifiedAt: user.verified_at,
      verificationHash: user.verification_hash,
      account: {
        username: user.username,
        email: user.email,
        display_name: user.display_name,
        alreadyVerified,
      },
    });
  });

  // 3. Complete email verification with DB OTP check, TTL & attempt rate limiting
  router.post('/auth/verify-email', async (req, res) => {
    const token = String(req.body?.token || '').trim();
    const code = String(req.body?.code || '').trim();
    const identifier = String(req.body?.identifier || req.body?.email || req.body?.username || '')
      .trim()
      .toLowerCase();
    const issueSession = Boolean(req.body?.issueSession);

    let user = null;
    if (code && identifier) {
      const candidate = await db
        .prepare('SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ?')
        .get(identifier, identifier);
      if (!candidate) {
        return res.status(404).json({ error: '해당 계정을 찾을 수 없습니다.' });
      }

      const blockCheck = peekRateLimitBlocked(`otpfail:${candidate.id}`, MAX_VERIFY_FAILS_PER_WINDOW);
      if (blockCheck.blocked || Number(candidate.verify_fail_count || 0) >= MAX_VERIFY_FAILS_PER_WINDOW) {
        return res.status(429).json({
          error: `인증번호 입력 실패 횟수(${MAX_VERIFY_FAILS_PER_WINDOW}회)를 초과했습니다. 인증 메일을 재발송해 주세요.`,
          code: 'OTP_ATTEMPTS_EXCEEDED',
          retryAfterSec: blockCheck.retryAfterSec || 60,
        });
      }

      const dbOtpRow = candidate.email ? await getEmailOtpRecord(db, candidate.email) : null;
      if (dbOtpRow && dbOtpRow.purpose === 'verify_account') {
        const otpRes = await verifyEmailOtp(db, {
          email: candidate.email,
          code,
          purpose: 'verify_account',
          consume: false,
          maxAttempts: MAX_VERIFY_FAILS_PER_WINDOW,
        });
        if (!otpRes.ok) {
          if (otpRes.code === 'OTP_MISMATCH') {
            checkRateLimit(`otpfail:${candidate.id}`, MAX_VERIFY_FAILS_PER_WINDOW);
            await db
              .prepare('UPDATE users SET verify_fail_count = COALESCE(verify_fail_count, 0) + 1 WHERE id = ?')
              .run(candidate.id);
          }
          return res.status(otpRes.status || 400).json({
            error: otpRes.error,
            code: otpRes.code,
            ...(otpRes.remainingAttempts !== undefined
              ? { remainingAttempts: otpRes.remainingAttempts }
              : {}),
          });
        }
      } else {
        if (
          !candidate.verified_at &&
          candidate.verify_last_sent_at &&
          Date.now() - new Date(candidate.verify_last_sent_at).getTime() > OTP_TTL_MS
        ) {
          return res.status(400).json({
            error: '인증코드 유효시간(10분)이 만료되었습니다. 재발송 후 다시 시도해 주세요.',
            code: 'OTP_EXPIRED',
          });
        }

        if (!timingSafeStringEquals(candidate.verification_code || '', code)) {
          const failRes = checkRateLimit(`otpfail:${candidate.id}`, MAX_VERIFY_FAILS_PER_WINDOW);
          await db
            .prepare('UPDATE users SET verify_fail_count = COALESCE(verify_fail_count, 0) + 1 WHERE id = ?')
            .run(candidate.id);
          return res.status(400).json({
            error: `인증코드 6자리가 일치하지 않습니다. (남은 시도 ${failRes.remaining}회)`,
            remainingAttempts: failRes.remaining,
          });
        }
      }
      user = candidate;
    } else if (token) {
      const candidate = await db
        .prepare('SELECT * FROM users WHERE verification_token = ?')
        .get(token);
      if (!candidate || !timingSafeStringEquals(candidate.verification_token || '', token)) {
        return res.status(404).json({ error: '유효하지 않은 이메일 인증 토큰입니다.' });
      }
      if (
        !candidate.verified_at &&
        candidate.verify_last_sent_at &&
        Date.now() - new Date(candidate.verify_last_sent_at).getTime() > OTP_TTL_MS
      ) {
        return res.status(400).json({
          error: '이메일 인증 토큰 유효시간(10분)이 만료되었습니다. 재발송 후 다시 시도해 주세요.',
          code: 'OTP_EXPIRED',
        });
      }
      user = candidate;
    } else {
      return res.status(400).json({ error: '6자리 인증코드 또는 인증 토큰이 필요합니다.' });
    }

    const verifiedAt = user.verified_at || new Date().toISOString();
    const verificationHash =
      user.verification_hash || computeVerificationHash(user.username, user.email, verifiedAt);

    await db
      .prepare(`
        UPDATE users
        SET verified_at = ?,
            verification_hash = ?,
            verification_code = NULL,
            verification_token = NULL,
            verify_fail_count = 0
        WHERE id = ?
      `)
      .run(verifiedAt, verificationHash, user.id);

    if (user.email) {
      await consumeEmailOtp(db, user.email);
    }

    const updatedUser = await db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    const sessionToken =
      issueSession && updatedUser ? await issueUserSession(req, res, updatedUser) : null;

    res.json({
      ok: true,
      username: updatedUser.username,
      email: updatedUser.email,
      displayName: updatedUser.display_name,
      verifiedAt,
      verificationHash,
      sessionToken,
      user: sessionToken ? await formatUserPayload(updatedUser) : undefined,
    });
  });

  // 3b. Password Reset Step 1: Request 6-digit code via Resend (never leaks account existence in production)
  router.post('/auth/password-reset/request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cleanEmail = normalizeGateEmail(req.body?.email || '');
    if (!cleanEmail) {
      return res.status(400).json({ error: '유효한 이메일 주소를 입력해 주세요.', code: 'INVALID_EMAIL' });
    }

    const ipRate = checkRateLimit(`pwresetip:${req.ip || 'local'}`, MAX_DISPATCH_PER_WINDOW * 3);
    if (!ipRate.allowed) {
      return res.status(429).json({
        error: `비밀번호 재설정 요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const emailRate = checkRateLimit(`pwreset:${cleanEmail}`, MAX_DISPATCH_PER_WINDOW);
    if (!emailRate.allowed) {
      return res.status(429).json({
        error: `요청 한도를 초과했습니다. ${emailRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: emailRate.retryAfterSec,
      });
    }

    if (
      String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production' &&
      !String(process.env.RESEND_API_KEY || '').trim()
    ) {
      return res.status(503).json({
        ok: false,
        error: '이메일 발송 서비스가 아직 구성되지 않았습니다.',
        code: 'RESEND_API_KEY_NOT_CONFIGURED',
      });
    }

    const prevToken = await getPasswordResetRecord(db, cleanEmail);
    if (prevToken?.created_at) {
      const elapsedMs = Date.now() - Date.parse(prevToken.created_at);
      if (Number.isFinite(elapsedMs) && elapsedMs < PASSWORD_RESET_COOLDOWN_MS) {
        const retryAfterSec = Math.max(1, Math.ceil((PASSWORD_RESET_COOLDOWN_MS - elapsedMs) / 1000));
        return res.status(429).json({
          error: `재발송 쿨타임 중입니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
          code: 'RESEND_COOLDOWN',
          retryAfterSec,
        });
      }
    }

    const user = await db
      .prepare('SELECT id, username, email, role FROM users WHERE lower(email) = ?')
      .get(cleanEmail);

    let devCode = null;
    if (user && user.role !== SITE_DEMO_ROLE_CODE && user.username !== 'site_demo') {
      const created = await createPasswordResetToken(db, {
        email: cleanEmail,
        ttlMs: PASSWORD_RESET_TTL_MS,
      });
      const lang = String(req.body?.lang || 'ko').trim().toLowerCase() === 'en' ? 'en' : 'ko';
      await sendPasswordResetEmail(
        {
          to: cleanEmail,
          code: created.code,
          lang,
          expiresMinutes: Math.round(PASSWORD_RESET_TTL_MS / 60_000),
        },
        mailerOptions
      );
      if (isDevOtpPreviewAllowed()) {
        devCode = created.code;
      }
    }

    const payload = {
      ok: true,
      cooldownSec: 60,
      expiresInSec: Math.floor(PASSWORD_RESET_TTL_MS / 1000),
      message: '비밀번호 재설정 안내를 발송했습니다. 이메일 받은편지함을 확인해 주세요.',
    };
    if (devCode && isDevOtpPreviewAllowed()) {
      payload.devOtpCode = devCode;
      payload.devPreviewCode = devCode;
    }
    return res.json(payload);
  });

  // 3c. Password Reset Step 2: Verify 6-digit code, update password hash, revoke all active sessions
  router.post('/auth/password-reset/confirm', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ipRate = checkRateLimit(`pwresetconfirm:${req.ip || 'local'}`, MAX_AUTH_ATTEMPTS_PER_WINDOW);
    if (!ipRate.allowed) {
      return res.status(429).json({
        error: `요청이 너무 많습니다. ${ipRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const cleanEmail = normalizeGateEmail(req.body?.email || '');
    const code = String(req.body?.code || '').trim();
    const rawNewPassword = req.body?.newPassword ?? req.body?.password ?? '';
    const nextPassword = typeof rawNewPassword === 'string' ? rawNewPassword : String(rawNewPassword);

    if (!cleanEmail || !code) {
      return res.status(400).json({
        error: '이메일과 6자리 재설정 코드를 입력해 주세요.',
        code: 'RESET_CODE_REQUIRED',
      });
    }
    if (nextPassword.length < MIN_PASSWORD_LEN || nextPassword.length > MAX_PASSWORD_LEN) {
      return res.status(400).json({
        error: `새 비밀번호는 ${MIN_PASSWORD_LEN}자 이상 ${MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
        code: 'INVALID_NEW_PASSWORD',
      });
    }

    const tokenResult = await verifyAndConsumePasswordResetToken(db, {
      email: cleanEmail,
      code,
    });
    if (!tokenResult.ok) {
      return res.status(tokenResult.status || 400).json({
        error: tokenResult.error,
        code: tokenResult.code,
        ...(tokenResult.remainingAttempts !== undefined
          ? { remainingAttempts: tokenResult.remainingAttempts }
          : {}),
      });
    }

    const user = await db
      .prepare('SELECT id, username, email, role FROM users WHERE lower(email) = ?')
      .get(cleanEmail);
    if (!user || user.role === SITE_DEMO_ROLE_CODE || user.username === 'site_demo') {
      return res.status(400).json({
        error: '비밀번호를 재설정할 수 없는 계정입니다.',
        code: 'RESET_NOT_ALLOWED',
      });
    }

    const nextHash = hashPassword(nextPassword);
    await db.transaction(async () => {
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, user.id);
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    });

    rateBuckets.delete(`login:${req.ip || 'local'}:${cleanEmail}`);
    rateBuckets.delete(`login:${req.ip || 'local'}:${String(user.username || '').toLowerCase()}`);

    return res.json({
      ok: true,
      sessionsRevoked: true,
      message: '비밀번호가 재설정되었습니다. 새 비밀번호로 다시 로그인해 주세요.',
    });
  });

  // 4. Login by username OR email with brute-force rate limiting
  router.post('/auth/login', async (req, res) => {
    const { username = '', password = '' } = req.body || {};
    const idClean = String(username).trim();
    const pwStr = typeof password === 'string' ? password : '';
    const loginBucketKey = `login:${req.ip || 'local'}:${idClean.toLowerCase()}`;

    const blockCheck = peekRateLimitBlocked(loginBucketKey, MAX_AUTH_ATTEMPTS_PER_WINDOW);
    if (blockCheck.blocked) {
      return res.status(429).json({
        error: `로그인 시도가 너무 많습니다. ${blockCheck.retryAfterSec}초 후에 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: blockCheck.retryAfterSec,
      });
    }

    const user = idClean
      ? await db
          .prepare('SELECT * FROM users WHERE username = ? OR lower(email) = lower(?)')
          .get(idClean, idClean)
      : null;

    if (!user || !verifyPassword(pwStr, user.password_hash)) {
      checkRateLimit(loginBucketKey, MAX_AUTH_ATTEMPTS_PER_WINDOW);
      return res.status(401).json({ error: '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.' });
    }

    if (!user.verified_at || !user.verification_hash) {
      const allowPreview = isDevOtpPreviewAllowed();
      return res.status(403).json({
        error: '이메일 인증이 완료되지 않은 계정입니다. 먼저 이메일 인증을 완료해 주세요.',
        code: 'EMAIL_NOT_VERIFIED',
        username: user.username,
        email: user.email,
        ...(allowPreview
          ? {
              verificationToken: user.verification_token,
              verifyUrl: user.verification_token
                ? `/?verify_token=${user.verification_token}`
                : null,
            }
          : {}),
      });
    }

    rateBuckets.delete(loginBucketKey);
    const token = await issueUserSession(req, res, user);
    res.json({
      token,
      user: await formatUserPayload(user),
    });
  });

  // 4a. One-Tap Site Demo Session (RBAC-scoped read-only 'site_demo' user; never exposes secret password)
  router.post('/auth/site-demo', async (req, res) => {
    const rate = checkRateLimit(`site-demo:${req.ip || 'local'}`, 60);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `데모 체험 요청이 너무 많습니다. ${rate.retryAfterSec}초 후에 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const demoUser = await ensureSiteDemoAccount();
    if (!demoUser) {
      return res.status(503).json({ error: '사이트 데모 계정을 초기화할 수 없습니다.' });
    }

    const isEmbedRequest = Boolean(req.body?.embed);
    // Keep site_demo sessions short-lived (2 hours) and avoid overwriting standalone cookies when embedded
    const token = await issueUserSession(req, res, demoUser, {
      ttlMs: 2 * 60 * 60 * 1000,
      setCookie: !isEmbedRequest,
    });

    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      token,
      user: await formatUserPayload(demoUser),
    });
  });

  // 4b. Sign in with Apple (Hardened against raw body / email auto-linking ATO)
  router.post('/auth/apple', async (req, res) => {
    const rate = checkRateLimit(`apple:${req.ip || 'local'}`, MAX_AUTH_ATTEMPTS_PER_WINDOW);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const {
      id_token = '',
      idToken = '',
      apple_sub = '',
      appleSub = '',
      email = '',
      full_name = '',
      fullName = '',
    } = req.body || {};

    const rawIdToken = String(id_token || idToken || '').trim();
    const allowMockApple = isMockAppleAuthAllowed();
    const appleClientId = String(process.env.APPLE_CLIENT_ID || '').trim();

    let resolvedSub = '';
    let resolvedEmail = '';

    if (!allowMockApple) {
      if (!appleClientId) {
        return res.status(503).json({
          error: 'Apple 로그인 서버 설정(APPLE_CLIENT_ID)이 구성되지 않았습니다.',
          code: 'APPLE_AUTH_NOT_CONFIGURED',
        });
      }
      if (!rawIdToken) {
        return res.status(401).json({
          error: '유효한 Apple Identity Token(id_token)이 필요합니다.',
          code: 'APPLE_ID_TOKEN_REQUIRED',
        });
      }
      try {
        const claims = await verifyAppleIdentityToken(rawIdToken, appleClientId);
        resolvedSub = String(claims.sub).trim();
        resolvedEmail = claims.email ? String(claims.email).trim().toLowerCase() : '';
      } catch {
        return res.status(401).json({
          error: '유효하지 않거나 만료된 Apple 인증 토큰입니다.',
          code: 'INVALID_APPLE_TOKEN',
        });
      }
    } else {
      // Explicit non-production mock sandbox: isolate strictly to apple_sub, NEVER trust unverified email to link accounts!
      if (rawIdToken && appleClientId) {
        try {
          const claims = await verifyAppleIdentityToken(rawIdToken, appleClientId);
          resolvedSub = String(claims.sub).trim();
          resolvedEmail = claims.email ? String(claims.email).trim().toLowerCase() : '';
        } catch {
          return res.status(401).json({
            error: '유효하지 않은 Apple 인증 토큰입니다.',
            code: 'INVALID_APPLE_TOKEN',
          });
        }
      } else {
        resolvedSub = String(apple_sub || appleSub || '').trim();
        resolvedEmail = String(email || '').trim().toLowerCase();
        if (!resolvedSub) {
          return res.status(400).json({
            error: 'Apple 고유 식별자(appleSub) 또는 인증 토큰이 필요합니다.',
          });
        }
      }
    }

    if (!resolvedSub || resolvedSub.length > 128) {
      return res.status(400).json({ error: '유효하지 않은 Apple 계정 식별자입니다.' });
    }
    if (!resolvedEmail) {
      const subHash = crypto.createHash('sha256').update(resolvedSub).digest('hex').slice(0, 12);
      resolvedEmail = `apple_${subHash}@privaterelay.appleid.com`;
    }

    // Strictly match ONLY Apple-authenticated accounts via user_identities or legacy apple_sub — NEVER auto-link by email!
    const appleIdentity = await db
      .prepare("SELECT user_id FROM user_identities WHERE provider = 'apple' AND provider_sub = ?")
      .get(resolvedSub);
    let user = appleIdentity
      ? await db.prepare('SELECT * FROM users WHERE id = ?').get(appleIdentity.user_id)
      : await db
          .prepare("SELECT * FROM users WHERE apple_sub = ? AND auth_provider = 'apple'")
          .get(resolvedSub);

    if (user && !appleIdentity) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO user_identities (user_id, provider, provider_sub, provider_email, email_verified)
           VALUES (?, 'apple', ?, ?, 1)`
        )
        .run(user.id, resolvedSub, resolvedEmail || user.email || null);
    }

    if (user && user.role === 'admin') {
      return res.status(403).json({ error: '관리자 계정은 소셜 로그인 연동이 허용되지 않습니다.' });
    }

    if (!user) {
      // Prevent claiming or colliding with an existing email-registered or admin user's email
      const emailOwner = await db
        .prepare('SELECT id, role, auth_provider FROM users WHERE lower(email) = ?')
        .get(resolvedEmail);
      if (emailOwner) {
        return res.status(409).json({
          error: '이미 다른 방식으로 가입된 이메일 계정입니다. 기존 로그인 방식을 이용해 주세요.',
          code: 'ACCOUNT_EMAIL_CONFLICT',
        });
      }

      const shortHash = crypto.createHash('sha256').update(resolvedSub).digest('hex').slice(0, 10);
      let username = `apple_${shortHash}`;
      while (await db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
        username = `apple_${shortHash}_${crypto.randomInt(100, 999)}`;
      }
      const displayName =
        String(full_name || fullName || '').trim().slice(0, 60) || 'Apple 사용자';
      const closetKey = `closet_${username}`;
      const nowIso = new Date().toISOString();
      const vHash = computeVerificationHash(username, resolvedEmail, nowIso);

      user = await db.transaction(async () => {
        const inserted = await db
          .prepare(`
            INSERT INTO users (
              username, email, password_hash, display_name, role, default_closet,
              closet_name, verified_at, verification_hash, profile_completed,
              apple_sub, auth_provider
            ) VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?, 1, ?, 'apple')
          `)
          .run(
            username,
            resolvedEmail,
            hashPassword(crypto.randomBytes(24).toString('hex')),
            displayName,
            closetKey,
            '내 옷장',
            nowIso,
            vHash,
            resolvedSub
          );
        const createdId = Number(inserted?.lastInsertRowid || 0);
        if (createdId > 0) {
          await db
            .prepare(
              `INSERT OR IGNORE INTO user_identities (user_id, provider, provider_sub, provider_email, email_verified)
               VALUES (?, 'apple', ?, ?, 1)`
            )
            .run(createdId, resolvedSub, resolvedEmail);
          await assignUserRole(db, createdId, 'member');
        }
        return db
          .prepare("SELECT * FROM users WHERE apple_sub = ? AND auth_provider = 'apple'")
          .get(resolvedSub);
      });
    }

    const token = await issueUserSession(req, res, user);
    res.json({
      ok: true,
      token,
      user: await formatUserPayload(user),
    });
  });

  // 4c-0. Public Auth Provider Capabilities Discovery (never exposes secrets)
  router.get('/auth/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const googleClientId = String(
      process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || ''
    ).trim();
    const googleClientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
    const appleClientId = String(process.env.APPLE_CLIENT_ID || '').trim();
    const vapid = getVapidConfig();
    res.json({
      ok: true,
      googleEnabled: Boolean(googleClientId),
      googleClientId: googleClientId || null,
      googleOAuthCodeFlowEnabled: Boolean(
        googleClientId && (googleClientSecret || options.exchangeGoogleAuthCode)
      ),
      appleEnabled: Boolean(appleClientId || isMockAppleAuthAllowed()),
      appleSignInConfigured: Boolean(appleClientId),
      appleClientId: appleClientId || null,
      webPushConfigured: vapid.configured,
      vapidPublicKey: vapid.publicKey,
      dbDialect: DB_DIALECT,
      storageMode: storage.mode,
    });
  });

  const OAUTH_STATE_COOKIE_NAME = 'ainv_google_oauth';

  function getNamedCookie(req, name) {
    const cookieHeader = String(req?.headers?.cookie || '');
    if (!cookieHeader) return null;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]+)`));
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  }

  function clearGoogleOAuthStateCookie(req, res) {
    const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
    appendSetCookieHeader(
      res,
      `${OAUTH_STATE_COOKIE_NAME}=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`
    );
  }

  function buildAuthRedirectUrl(basePath, paramName, paramValue) {
    const safePath = sanitizeAppReturnTo(basePath, '/app');
    const sep = safePath.includes('?') ? '&' : '?';
    return `${safePath}${sep}${encodeURIComponent(paramName)}=${encodeURIComponent(paramValue)}`;
  }

  // 4c-1. Google OAuth 2.0 Authorization Code + PKCE (S256) Start
  router.get('/auth/google/start', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rate = checkRateLimit(`google-start:${req.ip || 'local'}`, 30);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const googleClientId = String(
      process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || ''
    ).trim();
    const googleClientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
    const stateSecret = resolveOAuthStateSecret();

    if (
      !googleClientId ||
      (!googleClientSecret && !options.exchangeGoogleAuthCode) ||
      !stateSecret
    ) {
      return res.status(503).json({
        ok: false,
        error: 'google_sign_in_not_configured',
        code: 'GOOGLE_AUTH_NOT_CONFIGURED',
      });
    }

    const returnTo = sanitizeAppReturnTo(
      typeof req.query?.returnTo === 'string' ? req.query.returnTo : '/app',
      '/app'
    );
    const mode = String(req.query?.mode || '').trim().toLowerCase();
    let linkUserId = null;

    if (mode === 'link') {
      const token = getAuthToken(req);
      if (!token) {
        return res.status(401).json({
          ok: false,
          error: '계정 연결을 위해 먼저 로그인해 주세요.',
          code: 'AUTH_REQUIRED',
        });
      }
      const session = await db
        .prepare(`
          SELECT s.expires_at, u.id, u.role, u.username
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token = ?
        `)
        .get(token);
      if (!session || new Date(session.expires_at) < new Date()) {
        return res.status(401).json({
          ok: false,
          error: '로그인 세션이 만료되었습니다. 다시 로그인해 주세요.',
          code: 'AUTH_REQUIRED',
        });
      }
      if (session.role === 'admin') {
        return res.status(403).json({
          ok: false,
          error: '관리자 계정은 소셜 로그인 연동이 허용되지 않습니다.',
          code: 'ADMIN_SOCIAL_FORBIDDEN',
        });
      }
      if (session.role === SITE_DEMO_ROLE_CODE || session.username === 'sample_guest') {
        return res.status(403).json({
          ok: false,
          error: '데모 계정에는 Google 계정을 연결할 수 없습니다.',
          code: 'DEMO_LINK_FORBIDDEN',
        });
      }
      linkUserId = Number(session.id);
    }

    const state = crypto.randomBytes(24).toString('base64url');
    const nonce = crypto.randomBytes(24).toString('base64url');
    const { codeVerifier, codeChallenge } = createPkceChallenge();
    const redirectUri = `${resolvePublicOrigin(req)}/api/auth/google/callback`;
    const inviteCode = String(req.query?.inviteCode || req.query?.cbtInviteCode || '').trim().slice(0, 64);

    const signedCookie = signOAuthStateCookie(
      {
        state,
        nonce,
        codeVerifier,
        returnTo,
        linkUserId,
        redirectUri,
        ...(inviteCode ? { inviteCode } : {}),
      },
      stateSecret
    );
    const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
    appendSetCookieHeader(
      res,
      `${OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(signedCookie)}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secureAttr}`
    );

    const authorizationUrl = buildGoogleAuthorizationUrl({
      clientId: googleClientId,
      redirectUri,
      state,
      nonce,
      codeChallenge,
    });
    return res.redirect(302, authorizationUrl);
  });

  async function resolveGoogleUserWithCbtGate(claims, { linkUserId = null, peopleProfile = null, inviteCode = '' } = {}) {
    if (linkUserId || !isCbtGateEnabled()) {
      return resolveOrCreateGoogleUser(db, claims, {
        hashPassword,
        computeVerificationHash,
        assignUserRole,
        linkUserId,
        peopleProfile,
      });
    }

    const resolvedSub = String(claims?.sub || '').trim();
    const resolvedEmail = String(claims?.email || '').trim().toLowerCase();
    const emailVerified = claims?.email_verified === true || claims?.email_verified === 'true';
    const configuredChairmanEmail = String(
      process.env.CHAIRMAN_EMAIL || 'raymond@ainvtry.com'
    )
      .trim()
      .toLowerCase();
    const isVerifiedChairmanClaim =
      emailVerified && Boolean(resolvedEmail) && resolvedEmail === configuredChairmanEmail;

    const existingIdentity = resolvedSub
      ? await db
          .prepare("SELECT user_id FROM user_identities WHERE provider = 'google' AND provider_sub = ?")
          .get(resolvedSub)
      : null;
    const existingGoogleUser = existingIdentity
      ? await db.prepare('SELECT id FROM users WHERE id = ?').get(existingIdentity.user_id)
      : resolvedSub
        ? await db
            .prepare("SELECT id FROM users WHERE apple_sub = ? AND auth_provider = 'google'")
            .get(resolvedSub)
        : null;
    const existingEmailUser = resolvedEmail
      ? await db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(resolvedEmail)
      : null;

    if (existingGoogleUser || existingEmailUser || isVerifiedChairmanClaim) {
      return resolveOrCreateGoogleUser(db, claims, {
        hashPassword,
        computeVerificationHash,
        assignUserRole,
        linkUserId: null,
        peopleProfile,
      });
    }

    const gateCheck = await validateCbtAccess(db, { email: resolvedEmail, inviteCode });
    if (!gateCheck.allowed) {
      return {
        ok: false,
        status: gateCheck.status || 403,
        code: gateCheck.code,
        error: gateCheck.error,
      };
    }

    try {
      return await db.transaction(async () => {
        if (gateCheck.matchedBy === 'invite_code') {
          const redeemed = await redeemCbtInviteCode(db, gateCheck.inviteCode);
          if (!redeemed.ok) {
            const abortErr = new Error(redeemed.error);
            abortErr.resolvedFailure = {
              ok: false,
              status: redeemed.status || 403,
              code: redeemed.code,
              error: redeemed.error,
            };
            throw abortErr;
          }
        }
        const resolved = await resolveOrCreateGoogleUser(db, claims, {
          hashPassword,
          computeVerificationHash,
          assignUserRole,
          linkUserId: null,
          peopleProfile,
        });
        if (!resolved.ok) {
          const abortErr = new Error(resolved.error || 'google_auth_failed');
          abortErr.resolvedFailure = resolved;
          throw abortErr;
        }
        return resolved;
      });
    } catch (err) {
      if (err?.resolvedFailure) {
        return err.resolvedFailure;
      }
      throw err;
    }
  }

  // 4c-2. Google OAuth 2.0 Authorization Code + PKCE Callback
  router.get('/auth/google/callback', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    clearGoogleOAuthStateCookie(req, res);

    const rate = checkRateLimit(`google-cb:${req.ip || 'local'}`, 30);
    if (!rate.allowed) {
      return res.redirect(302, buildAuthRedirectUrl('/app/login', 'auth_error', 'rate_limited'));
    }

    const oauthError = String(req.query?.error || '').trim();
    if (oauthError) {
      const normalizedErr = oauthError === 'access_denied' ? 'access_denied' : 'google_oauth_error';
      return res.redirect(302, buildAuthRedirectUrl('/app/login', 'auth_error', normalizedErr));
    }

    const googleClientId = String(
      process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || ''
    ).trim();
    const googleClientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
    const stateSecret = resolveOAuthStateSecret();

    if (
      !googleClientId ||
      (!googleClientSecret && !options.exchangeGoogleAuthCode) ||
      !stateSecret
    ) {
      return res.redirect(
        302,
        buildAuthRedirectUrl('/app/login', 'auth_error', 'google_not_configured')
      );
    }

    const rawStateCookie = getNamedCookie(req, OAUTH_STATE_COOKIE_NAME);
    const oauthState = verifyOAuthStateCookie(rawStateCookie, stateSecret);
    if (!oauthState || !oauthState.state || !oauthState.nonce || !oauthState.codeVerifier) {
      return res.redirect(
        302,
        buildAuthRedirectUrl('/app/login', 'auth_error', 'oauth_state_invalid')
      );
    }

    const returnTo = sanitizeAppReturnTo(oauthState.returnTo, '/app');
    const errorBasePath = oauthState.linkUserId ? returnTo : '/app/login';
    const returnedState = String(req.query?.state || '').trim();
    if (!timingSafeStringEquals(oauthState.state, returnedState)) {
      return res.redirect(
        302,
        buildAuthRedirectUrl(errorBasePath, 'auth_error', 'oauth_state_mismatch')
      );
    }

    const authCode = String(req.query?.code || '').trim();
    if (!authCode || authCode.length > 2048) {
      return res.redirect(
        302,
        buildAuthRedirectUrl(errorBasePath, 'auth_error', 'missing_auth_code')
      );
    }

    let idToken;
    let accessToken = '';
    try {
      const exchanged = await googleCodeExchanger({
        code: authCode,
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        redirectUri: oauthState.redirectUri || `${resolvePublicOrigin(req)}/api/auth/google/callback`,
        codeVerifier: oauthState.codeVerifier,
      });
      idToken = exchanged?.idToken;
      accessToken = String(exchanged?.accessToken || '').trim();
    } catch {
      return res.redirect(
        302,
        buildAuthRedirectUrl(errorBasePath, 'auth_error', 'token_exchange_failed')
      );
    }

    let claims;
    try {
      claims = await googleVerifier(idToken, googleClientId, {
        expectedNonce: oauthState.nonce,
      });
    } catch {
      return res.redirect(
        302,
        buildAuthRedirectUrl(errorBasePath, 'auth_error', 'invalid_google_token')
      );
    }

    // Best-effort Google People API lookup (transient accessToken in memory only; never blocks sign-in)
    const peopleProfile =
      accessToken && !oauthState.linkUserId
        ? await Promise.resolve(googlePeopleFetcher(accessToken)).catch(() => ({
            gender: null,
            age: null,
            ageGroup: null,
          }))
        : null;

    const resolved = await resolveGoogleUserWithCbtGate(claims, {
      linkUserId: oauthState.linkUserId || null,
      peopleProfile,
      inviteCode: String(oauthState.inviteCode || ''),
    });
    if (!resolved.ok) {
      return res.redirect(
        302,
        buildAuthRedirectUrl(
          errorBasePath,
          'auth_error',
          String(resolved.code || 'google_auth_failed').toLowerCase()
        )
      );
    }

    await issueUserSession(req, res, resolved.user);
    const resultTag = resolved.linked
      ? 'google_linked'
      : resolved.isNewUser
        ? 'google_new'
        : 'google_ok';
    return res.redirect(302, buildAuthRedirectUrl(returnTo, 'auth_result', resultTag));
  });

  // 4c-3. Sign in with Google (GIS One Tap / Direct ID Token JWKS verification)
  router.post('/auth/google', async (req, res) => {
    const rate = checkRateLimit(`google:${req.ip || 'local'}`, MAX_AUTH_ATTEMPTS_PER_WINDOW);
    if (!rate.allowed) {
      return res.status(429).json({
        success: false,
        error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const { credential = '' } = req.body || {};
    const rawCredential = String(credential || '').trim();

    if (!rawCredential || typeof rawCredential !== 'string') {
      return res.status(400).json({
        success: false,
        error: '유효한 Google Credential(ID 토큰)이 필요합니다.',
        code: 'INVALID_CREDENTIAL',
      });
    }

    if (rawCredential.length > 4096 || rawCredential.split('.').length !== 3) {
      return res.status(400).json({
        success: false,
        error: '잘못된 형식의 Google 인증 토큰입니다.',
        code: 'MALFORMED_CREDENTIAL',
      });
    }

    const googleClientId = String(
      process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || ''
    ).trim();

    if (!googleClientId) {
      return res.status(503).json({
        success: false,
        error: 'google_sign_in_not_configured',
        code: 'GOOGLE_AUTH_NOT_CONFIGURED',
      });
    }

    let claims;
    try {
      claims = await googleVerifier(rawCredential, googleClientId);
    } catch {
      return res.status(401).json({
        success: false,
        error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
        code: 'INVALID_GOOGLE_TOKEN',
      });
    }

    const resolved = await resolveGoogleUserWithCbtGate(claims, {
      inviteCode: extractInviteCode(req),
    });
    if (!resolved.ok) {
      return res.status(resolved.status || 400).json({
        success: false,
        error: resolved.error,
        code: resolved.code,
      });
    }

    const token = await issueUserSession(req, res, resolved.user);
    res.json({
      ok: true,
      token,
      isNewUser: resolved.isNewUser,
      user: await formatUserPayload(resolved.user),
    });
  });

  router.post('/auth/logout', async (req, res) => {
    const token = getAuthToken(req);
    if (token) {
      await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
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
          WHERE s.token = ?
        `)
        .get(token);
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

    // Non-blocking instant trigger: sends improvement plan + 1-click approval email within ~30s
    // while keeping the 08:00 KST daily health/retention summary duplicate-free via digest_sent_at.
    if (result.id > 0) {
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

    return res.status(201).json({
      ok: true,
      id: result.id,
      notifiedImmediately: result.notifiedImmediately,
      attachmentCount: result.attachmentCount ?? 0,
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

    const reports = pendingReports.map((report) => {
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

  // Autonomous AI Headquarters Simulation & Dual-Tier CISA Governance Endpoints (/api/dev-hq/*)
  registerDevHqRoutes(router, {
    db,
    resolveOptionalSessionUser,
  });

  // Spatial AI HQ product API (/api/hq/v1/*) — 404 unless HQ_ENABLED=1 (masterplan workstream A)
  router.use('/hq/v1', createHqRouter({ db, env: process.env }));

  // White-Label Spatial AI HQ Platform — Universal Webhook, SSE Stream, Pull Command Bus & Native MCP Bridge (/api/office-platform/v1/*)
  router.use(
    '/office-platform/v1',
    createOfficePlatformRouter({
      db,
      dbDialect: DB_DIALECT,
      dataDir: path.join(DATA_DIR, 'office-platform'),
      getGeminiClient: () => getServerGeminiClient(),
      cbtTriageUpdater: updateFeedbackTriage,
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
    if (!verifyPortoneWebhookSignature(req.body, sig)) {
      return res.status(401).json({ ok: false, error: 'Invalid webhook signature' });
    }
    const outcome = await processPortoneWebhookEvent(db, req.body || {});
    if (!outcome.ok) {
      return res.status(outcome.status || 400).json(outcome);
    }
    return res.status(200).json(outcome);
  });

  // Premium Main Update Phase 3: Public HMAC-Signed Authenticity Partner Webhooks
  registerPhase3PublicWebhooks(router, {
    db,
    checkRateLimit: checkDistributedRateLimit,
  });

  // Wave 4: Daily Weather & Weekly Sleeper Push Dispatch Candidates (Admin OR Batch Token)
  router.get('/admin/notifications/candidates', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const kind = req.query?.kind === 'sleeper_weekly' ? 'sleeper_weekly' : 'daily_weather';
    const candidates = await listDispatchCandidates(db, { kind });
    const vapid = getVapidConfig();
    return res.json({
      ok: true,
      kind,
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

  // Protected or Guest Sample Demo routes below
  router.use(requireAuth);

  router.get('/auth/me', requireStrictUserAuth, (req, res) => {
    res.json({ user: req.user });
  });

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

  // CBT Free Premium Upgrade (idempotent, strict user auth — excludes site_demo)
  router.post('/auth/cbt-upgrade-premium', requireStrictUserAuth, async (req, res) => {
    const cbtEnabled = process.env.CBT_FREE_PREMIUM_UPGRADE !== '0';
    if (!cbtEnabled) {
      return res.status(403).json({
        ok: false,
        code: 'CBT_UPGRADE_ENDED',
        error: 'CBT 무료 프리미엄 업그레이드 기간이 종료되었습니다.',
      });
    }
    const existing = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!existing) {
      return res.status(404).json({ ok: false, error: '사용자를 찾을 수 없습니다.' });
    }
    if (
      req.user?.isSiteDemo ||
      String(existing.role || '').trim().toLowerCase() === 'site_demo'
    ) {
      return res.status(403).json({
        ok: false,
        code: 'SITE_DEMO_FORBIDDEN',
        error: '체험 계정에서는 프리미엄 업그레이드를 진행할 수 없어요. 로그인 후 이용해 주세요.',
      });
    }
    const alreadyPremium =
      existing.role === 'admin' ||
      String(existing.subscription_tier || 'free').trim().toLowerCase() === 'premium';
    if (!alreadyPremium) {
      const nowIso = new Date().toISOString();
      await db
        .prepare(
          `UPDATE users
           SET subscription_tier = 'premium',
               subscription_source = 'cbt_free',
               premium_upgraded_at = COALESCE(premium_upgraded_at, ?)
           WHERE id = ?`
        )
        .run(nowIso, req.user.id);
    }
    const updated = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({
      ok: true,
      upgraded: !alreadyPremium,
      alreadyPremium,
      user: await formatUserPayload(updated),
    });
  });

  router.get('/auth/permissions', (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      role: req.user?.role || 'guest',
      roleMeta: req.user?.roleMeta || null,
      permissions: Array.isArray(req.user?.permissions) ? req.user.permissions : [],
      isSiteDemo: Boolean(req.user?.isSiteDemo),
    });
  });

  // Linked OAuth identity providers for the authenticated user
  router.get('/auth/providers', requireStrictUserAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const userRow = await db
      .prepare('SELECT id, auth_provider, email FROM users WHERE id = ?')
      .get(req.user.id);
    if (!userRow) {
      return res.status(404).json({ ok: false, error: '계정 정보를 찾을 수 없습니다.', code: 'USER_NOT_FOUND' });
    }
    const identities = await db
      .prepare(
        `SELECT provider, provider_email, email_verified, linked_at
         FROM user_identities
         WHERE user_id = ?
         ORDER BY linked_at ASC`
      )
      .all(req.user.id);

    const hasPassword = userRow.auth_provider === 'email' || !userRow.auth_provider;
    const hasGoogle = identities.some((row) => row.provider === 'google');
    const otherIdentityCount = identities.filter((row) => row.provider !== 'google').length;
    const canUnlinkGoogle = hasGoogle && (hasPassword || otherIdentityCount > 0);

    return res.json({
      ok: true,
      authProvider: userRow.auth_provider || 'email',
      hasPassword,
      canUnlinkGoogle,
      providers: identities.map((row) => ({
        provider: row.provider,
        email: row.provider_email || null,
        emailVerified: Boolean(row.email_verified),
        linkedAt: row.linked_at || null,
      })),
    });
  });

  router.delete(
    '/auth/providers/google',
    requireStrictUserAuth,
    requirePermission('profile:write', '사이트 데모 계정은 로그인 연동 설정을 변경할 수 없습니다.'),
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const userRow = await db
        .prepare('SELECT id, auth_provider FROM users WHERE id = ?')
        .get(req.user.id);
      if (!userRow) {
        return res.status(404).json({ ok: false, error: '계정 정보를 찾을 수 없습니다.', code: 'USER_NOT_FOUND' });
      }
      const identities = await db
        .prepare('SELECT id, provider FROM user_identities WHERE user_id = ?')
        .all(req.user.id);
      const googleRow = identities.find((row) => row.provider === 'google');
      if (!googleRow) {
        return res.status(404).json({
          ok: false,
          error: '연결된 Google 계정이 없습니다.',
          code: 'PROVIDER_NOT_LINKED',
        });
      }
      const hasPassword = userRow.auth_provider === 'email' || !userRow.auth_provider;
      const otherProviders = identities.filter((row) => row.provider !== 'google');
      if (!hasPassword && otherProviders.length === 0) {
        return res.status(400).json({
          ok: false,
          error: '유일한 로그인 수단인 Google 계정은 연결을 해제할 수 없습니다.',
          code: 'LAST_AUTH_METHOD',
        });
      }

      await db.transaction(async () => {
        if (userRow.auth_provider === 'google') {
          const fallbackProvider = otherProviders[0]?.provider || 'email';
          await db
            .prepare('UPDATE users SET auth_provider = ?, apple_sub = NULL WHERE id = ?')
            .run(fallbackProvider, req.user.id);
        }
        await db
          .prepare("DELETE FROM user_identities WHERE user_id = ? AND provider = 'google'")
          .run(req.user.id);
      });

      return res.json({ ok: true, unlinked: 'google' });
    }
  );

  // Zone B Private Storage Signed URL issuer with strict closet ownership verification (<= 15m TTL)
  router.get('/uploads/signed-url/:filename', requireStrictUserAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const filename = String(req.params.filename || '').trim();
    if (!/^[a-zA-Z0-9._-]{4,160}$/.test(filename) || filename.includes('..')) {
      return res.status(400).json({ ok: false, error: '유효하지 않은 파일 이름입니다.', code: 'INVALID_FILENAME' });
    }

    const authz = resolveAuthorizedClosets(req, undefined, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ ok: false, error: authz.error });
    }
    const uploadUrl = `/uploads/${filename}`;
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const garmentOwner = await db
      .prepare(
        `SELECT id FROM garments
         WHERE ${inSpec.clause}
           AND (image_url = ? OR back_image_url = ? OR original_front_url = ?)
         LIMIT 1`
      )
      .get(...inSpec.params, uploadUrl, uploadUrl, uploadUrl);
    const checkOwner = garmentOwner
      ? garmentOwner
      : await db
          .prepare(
            `SELECT id FROM shopping_checks
             WHERE ${inSpec.clause} AND image_url = ?
             LIMIT 1`
          )
          .get(...inSpec.params, uploadUrl);

    if (!checkOwner) {
      return res.status(404).json({ ok: false, error: '요청한 이미지를 찾을 수 없습니다.', code: 'NOT_FOUND' });
    }

    const signed = await storage.getSignedUploadUrl(filename, 900);
    const expiresInSec = Number(signed.expiresInSec || 900);
    const expiresAt =
      typeof signed.expiresAt === 'string' && signed.expiresAt
        ? signed.expiresAt
        : new Date(Date.now() + expiresInSec * 1000).toISOString();
    return res.json({
      ok: true,
      url: signed.url,
      expiresInSec,
      expiresAt,
      mode: storage.mode,
    });
  });

  const handleChangePassword = async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');

    if (req.user?.isSiteDemo || String(req.user?.username || '').toLowerCase() === 'site_demo') {
      return res.status(403).json({
        error: '사이트 데모 계정은 비밀번호를 변경할 수 없습니다.',
        code: 'PERMISSION_DENIED',
        requiredPermission: 'profile:write',
      });
    }

    const rateKey = `pwchange:${req.ip || 'local'}:${req.user.id}`;
    const blocked = peekRateLimitBlocked(rateKey, MAX_AUTH_ATTEMPTS_PER_WINDOW);
    if (blocked.blocked) {
      return res.status(429).json({
        error: `비밀번호 변경 시도가 너무 많습니다. ${blocked.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: blocked.retryAfterSec,
      });
    }

    const { currentPassword, newPassword } = req.body || {};
    if (
      typeof currentPassword !== 'string' ||
      currentPassword.length === 0 ||
      currentPassword.length > MAX_PASSWORD_LEN
    ) {
      return res.status(400).json({
        error: '현재 비밀번호를 입력해 주세요.',
        code: 'INVALID_CURRENT_PASSWORD',
      });
    }

    if (
      typeof newPassword !== 'string' ||
      newPassword.length < MIN_PASSWORD_LEN ||
      newPassword.length > MAX_PASSWORD_LEN
    ) {
      return res.status(400).json({
        error: `새 비밀번호는 ${MIN_PASSWORD_LEN}자 이상 ${MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
        code: 'INVALID_NEW_PASSWORD',
      });
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({
        error: '새 비밀번호는 현재 비밀번호와 다르게 설정해 주세요.',
        code: 'SAME_PASSWORD',
      });
    }

    const userRow = await db
      .prepare('SELECT id, username, password_hash, role FROM users WHERE id = ?')
      .get(req.user.id);
    if (!userRow) {
      return res.status(404).json({
        error: '계정 정보를 찾을 수 없습니다.',
        code: 'USER_NOT_FOUND',
      });
    }

    if (!verifyPassword(currentPassword, userRow.password_hash)) {
      const failRate = checkRateLimit(rateKey, MAX_AUTH_ATTEMPTS_PER_WINDOW);
      if (!failRate.allowed) {
        return res.status(429).json({
          error: `비밀번호 변경 시도가 너무 많습니다. ${failRate.retryAfterSec}초 후 다시 시도해 주세요.`,
          code: 'RATE_LIMITED',
          retryAfterSec: failRate.retryAfterSec,
        });
      }
      return res.status(401).json({
        error: '현재 비밀번호가 일치하지 않습니다.',
        code: 'INVALID_CURRENT_PASSWORD',
      });
    }

    const nextHash = hashPassword(newPassword);
    await db.transaction(async () => {
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userRow.id);
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userRow.id);
    });

    rateBuckets.delete(rateKey);

    const token = await issueUserSession(req, res, userRow);
    return res.json({ ok: true, token });
  };

  router.post(
    '/auth/password',
    requireStrictUserAuth,
    requirePermission('profile:write', '사이트 데모 계정은 비밀번호를 변경할 수 없습니다.'),
    handleChangePassword
  );
  router.put(
    '/auth/password',
    requireStrictUserAuth,
    requirePermission('profile:write', '사이트 데모 계정은 비밀번호를 변경할 수 없습니다.'),
    handleChangePassword
  );

  // Server-side Profile Configuration (stores handedness, default: 'right')
  router.get('/profile/config', async (req, res) => {
    const readRate = checkRateLimit(
      `profilecfg:read:${req.user?.id || req.ip || 'local'}`,
      MAX_ANALYTICS_READS_PER_WINDOW
    );
    if (!readRate.allowed) {
      return res.status(429).json({
        error: `프로필 설정 조회 요청이 너무 많습니다. ${readRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: readRate.retryAfterSec,
      });
    }

    const userId =
      req.user && !req.isSampleGuest && !req.isSampleDemo && req.user.id > 0 ? req.user.id : null;
    const rawProfileKey = req.headers['x-profile-key'] || req.query?.profileKey || null;
    const config = await getServerProfileConfig({ userId, profileKey: rawProfileKey });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ ok: true, config });
  });

  const handleSaveProfileConfig = async (req, res) => {
    const writeRate = checkRateLimit(
      `profilecfg:write:${req.user?.id || req.ip || 'local'}`,
      MAX_GARMENT_WRITES_PER_WINDOW
    );
    if (!writeRate.allowed) {
      return res.status(429).json({
        error: `프로필 설정 저장 요청이 너무 많습니다. ${writeRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: writeRate.retryAfterSec,
      });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: '유효한 JSON 요청 본문이 필요합니다.' });
    }

    const rawHandedness =
      body.handedness ?? body.dominantHand ?? body.dominant_hand;
    if (rawHandedness === undefined || rawHandedness === null || rawHandedness === '') {
      return res.status(400).json({
        error: "손잡이 설정(handedness: 'right' | 'left') 값이 필요합니다.",
      });
    }
    if (!isValidHandednessInput(rawHandedness)) {
      return res.status(400).json({
        error: "유효하지 않은 손잡이(handedness) 설정입니다. ('right' 또는 'left'만 허용)",
      });
    }

    const userId =
      req.user && !req.isSampleGuest && !req.isSampleDemo && req.user.id > 0 ? req.user.id : null;
    const rawProfileKey =
      req.headers['x-profile-key'] || body.profileKey || body.profile_key || null;
    const config = await saveServerProfileConfig({
      userId,
      profileKey: rawProfileKey,
      handedness: rawHandedness,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ ok: true, config });
  };

  const guardProfileConfigWrite = (req, res, next) => {
    if (req.user?.role === SITE_DEMO_ROLE_CODE && !hasPermission(req.user, 'profile:write')) {
      return res.status(403).json({
        error: '사이트 데모 권한에서는 서버 프로필 설정을 변경할 수 없습니다.',
        code: 'PERMISSION_DENIED',
        requiredPermission: 'profile:write',
        role: req.user.role,
      });
    }
    return next();
  };

  router.put('/profile/config', guardProfileConfigWrite, handleSaveProfileConfig);
  router.post('/profile/config', guardProfileConfigWrite, handleSaveProfileConfig);
  router.patch('/profile/config', guardProfileConfigWrite, handleSaveProfileConfig);

  // 4c. Immediate Account & Personal Data Permanent Purge (Requirement 10.a: App Store & Play Store compliance)
  router.delete(
    '/auth/account',
    requireStrictUserAuth,
    requirePermission('account:delete', '사이트 데모 계정은 삭제할 수 없습니다.'),
    async (req, res) => {
    if (req.body?.confirmPermanentDelete !== true) {
      return res.status(400).json({
        error: '계정 영구 삭제를 위해 확인 플래그(confirmPermanentDelete: true)가 필요합니다.',
        code: 'CONFIRMATION_REQUIRED',
      });
    }

    const userId = req.user.id;
    const userRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!userRow) {
      return res.status(404).json({ error: '계정을 찾을 수 없습니다.' });
    }
    if (
      userRow.username === 'admin' ||
      userRow.username === 'husband' ||
      userRow.username === 'wife'
    ) {
      return res.status(400).json({ error: '기본 시스템 데모 계정은 삭제할 수 없습니다.' });
    }

    const closetKey = userRow.default_closet;
    const wishlistKey = buildWishlistClosetKey(userId);
    const isDedicatedCloset =
      Boolean(closetKey) &&
      closetKey !== 'husband' &&
      closetKey !== 'wife' &&
      closetKey !== 'sample';

    const uploadUrlsToCleanup = new Set();
    const closestsToPurge = [
      ...(isDedicatedCloset ? [closetKey] : []),
      ...(wishlistKey ? [wishlistKey] : []),
    ];
    for (const purgeKey of closestsToPurge) {
      const userGarments = await db
        .prepare('SELECT image_url, back_image_url, original_front_url, receipt_image_url FROM garments WHERE closet_owner = ?')
        .all(purgeKey);
      const userChecks = await db
        .prepare('SELECT image_url FROM shopping_checks WHERE closet_owner = ?')
        .all(purgeKey);
      for (const g of userGarments) {
        for (const u of [g.image_url, g.back_image_url, g.original_front_url, g.receipt_image_url]) {
          if (u && String(u).startsWith('/uploads/')) {
            uploadUrlsToCleanup.add(u);
          }
        }
      }
      for (const c of userChecks) {
        if (c.image_url && String(c.image_url).startsWith('/uploads/')) {
          uploadUrlsToCleanup.add(c.image_url);
        }
      }
    }

    const deleteUserRowsSafe = async (sql, ...params) => {
      try {
        await db.prepare(sql).run(...params);
      } catch (err) {
        if (!/no such table|does not exist/i.test(String(err?.message || ''))) {
          throw err;
        }
      }
    };

    await db.transaction(async () => {
      for (const purgeKey of closestsToPurge) {
        await db.prepare('DELETE FROM garments WHERE closet_owner = ?').run(purgeKey);
        await db.prepare('DELETE FROM outfits WHERE closet_owner = ?').run(purgeKey);
        await db.prepare('DELETE FROM wear_logs WHERE closet_owner = ?').run(purgeKey);
        await db.prepare('DELETE FROM shopping_checks WHERE closet_owner = ?').run(purgeKey);
        await db.prepare('DELETE FROM packing_lists WHERE closet_owner = ?').run(purgeKey);
      }
      await db.prepare('DELETE FROM closet_invitations WHERE inviter_user_id = ?').run(userId);
      await db.prepare('DELETE FROM closet_members WHERE user_id = ?').run(userId);
      if (wishlistKey) {
        await db.prepare('DELETE FROM closets WHERE closet_key = ?').run(wishlistKey);
      }
      if (isDedicatedCloset) {
        await db
          .prepare("DELETE FROM closets WHERE closet_key = ? AND closet_type = 'personal'")
          .run(closetKey);
      }
      // PIPA Atomic Erasure: purge Phase 1-3 possession, progression, AI credential, MCP & authenticity records
      await deleteUserRowsSafe('DELETE FROM capture_proof_challenges WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM user_skill_allocations WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM user_progression_events WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM user_progression WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM user_ai_credentials WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM openrouter_pkce_states WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM ai_credit_ledger WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM closet_ai_messages WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM closet_ai_sessions WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM mcp_oauth_codes WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM mcp_oauth_tokens WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM authenticity_credit_ledger WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM authenticity_submissions WHERE user_id = ?', userId);
      await deleteUserRowsSafe('DELETE FROM authenticity_payment_orders WHERE user_id = ?', userId);
      await db.prepare('DELETE FROM user_identities WHERE user_id = ?').run(userId);
      await db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(userId);
      await db.prepare('DELETE FROM user_permission_overrides WHERE user_id = ?').run(userId);
      await db.prepare('DELETE FROM profile_configs WHERE user_id = ?').run(userId);
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      await db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    });

    // Unlink physical uploaded photos on disk / GCS Zone B after DB commit (only if unreferenced)
    for (const url of uploadUrlsToCleanup) {
      await unlinkUploadIfUnreferenced(url);
    }

    // Purge user-scoped VTON cache artifacts (local disk + GCS Zone C scratch bucket)
    if (isDedicatedCloset) {
      const safeOwnerPrefix = sanitizeOwnerPrefix(closetKey);
      try {
        await storage.deleteVtonCacheByOwnerPrefix(safeOwnerPrefix);
      } catch (err) {
        console.warn('[AccountPurge] Failed to sweep storage vton-cache:', err?.message || err);
      }
      const vtonCacheDir = path.resolve(DATA_DIR, 'vton-cache');
      try {
        if (fs.existsSync(vtonCacheDir)) {
          for (const entry of fs.readdirSync(vtonCacheDir)) {
            if (entry.toLowerCase().startsWith(`${safeOwnerPrefix}-`)) {
              const target = path.resolve(vtonCacheDir, entry);
              if (target.startsWith(`${vtonCacheDir}${path.sep}`)) {
                fs.rmSync(target, { force: true });
              }
            }
          }
        }
      } catch (err) {
        console.warn('[AccountPurge] Failed to sweep vton-cache:', err?.message || err);
      }
    }

    // Remove verification outbox files matching both username and email local-part
    const candidateSlugs = new Set([sanitizeSafeSlug(userRow.username, '')]);
    if (userRow.email && String(userRow.email).includes('@')) {
      candidateSlugs.add(sanitizeSafeSlug(String(userRow.email).split('@')[0], ''));
    }
    const outboxRoot = path.resolve(OUTBOX_DIR);
    for (const slug of candidateSlugs) {
      if (!slug) continue;
      try {
        const outboxFile = path.resolve(outboxRoot, `${slug}-verify.html`);
        if (outboxFile.startsWith(`${outboxRoot}${path.sep}`) && fs.existsSync(outboxFile)) {
          fs.unlinkSync(outboxFile);
        }
      } catch {
        // ignore outbox unlink error
      }
    }

    // Clear DB-backed OTP/reset tokens & rate limit state for email/user
    if (userRow.email) {
      const cleanEmail = String(userRow.email).trim().toLowerCase();
      await db.prepare('DELETE FROM email_otp_codes WHERE email = ?').run(cleanEmail);
      await db.prepare('DELETE FROM password_reset_tokens WHERE email = ?').run(cleanEmail);
      rateBuckets.delete(`preotp:${cleanEmail}`);
      rateBuckets.delete(`preotpfail:${cleanEmail}`);
      rateBuckets.delete(`pwreset:${cleanEmail}`);
    }
    rateBuckets.delete(`resend:${userId}`);
    rateBuckets.delete(`otpfail:${userId}`);

    clearSessionCookie(req, res);
    res.json({
      ok: true,
      purged: true,
      deletedCloset: isDedicatedCloset ? closetKey : null,
      timestamp: new Date().toISOString(),
    });
  });

  // 5. First-login closet name setup (Requirement 8.a: keeps real user closet EMPTY unless starter explicitly imported!)
  router.post(
    '/auth/closet-setup',
    requireStrictUserAuth,
    requirePermission('profile:write'),
    async (req, res) => {
    const closetName = String(req.body?.closet_name || req.body?.closetName || '')
      .trim()
      .slice(0, 80);
    const importStarter = Boolean(req.body?.import_starter);
    if (!closetName) {
      return res.status(400).json({ error: '옷장 이름을 입력해 주세요.' });
    }

    const updated = await db.transaction(async () => {
      await db.prepare('UPDATE users SET closet_name = ? WHERE id = ?').run(closetName, req.user.id);
      const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      if (importStarter && u) {
        await generateStatisticalWardrobeForUser(db, u.default_closet, u);
      }
      return u;
    });

    res.json({
      ok: true,
      user: await formatUserPayload(updated),
    });
  });

  // 6. Styling Basic Info + Body Shapes + Personal Color setup (transactional + unlinks old uploads on regenerate)
  const handleProfileSetup = async (req, res) => {
    const body = req.body || {};
    if (body.regenerate_wardrobe || body.regenerateWardrobe) {
      const regenRate = checkRateLimit(
        `regen:${req.user?.id || req.ip || 'local'}`,
        MAX_WARDROBE_REGEN_PER_WINDOW
      );
      if (!regenRate.allowed) {
        return res.status(429).json({
          error: `옷장 재생성 요청이 너무 많습니다. ${regenRate.retryAfterSec}초 후 다시 시도해 주세요.`,
          code: 'RATE_LIMITED',
          retryAfterSec: regenRate.retryAfterSec,
        });
      }
    }

    const parseOptNum = (v, min, max) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (Number.isNaN(n) || n <= 0) return null;
      return Number(Math.max(min, Math.min(max, n)).toFixed(1));
    };

    const age = parseOptNum(body.age, 1, 110);
    const ageGroup =
      body.age_group || body.ageGroup
        ? normalizeAgeGroupKey(body.age_group || body.ageGroup, age)
        : age
          ? normalizeAgeGroupKey(null, age)
          : 'unspecified';

    const rawHeightInput = body.height_cm ?? body.heightCm;
    if (
      req.path === '/auth/profile' &&
      rawHeightInput !== undefined &&
      rawHeightInput !== null
    ) {
      const trimmedHeight = String(rawHeightInput).trim();
      const numericHeight = Number(trimmedHeight);
      if (!trimmedHeight || !Number.isFinite(numericHeight)) {
        return res.status(400).json({
          error: '숫자 형식의 올바른 신장(cm)을 입력해 주세요. (100cm ~ 230cm)',
        });
      }
      if (numericHeight < 100 || numericHeight > 230) {
        return res.status(400).json({
          error: '입력 가능한 신장 범위(100cm ~ 230cm)를 벗어났습니다.',
        });
      }
    }

    const heightCm = parseOptNum(rawHeightInput, 100, 230);
    const weightKg = parseOptNum(body.weight_kg ?? body.weightKg, 30, 180);
    const gender = String(body.gender || 'unspecified').trim().slice(0, 24);
    const personalColor = String(body.personal_color || body.personalColor || 'autumn_warm')
      .trim()
      .slice(0, 40);
    const skinToneHex = String(body.skin_tone_hex || body.skinToneHex || '#E2C6AE')
      .trim()
      .slice(0, 16);
    const skinUndertoneLab =
      body.skin_undertone_lab || body.skinUndertoneLab
        ? JSON.stringify(body.skin_undertone_lab || body.skinUndertoneLab)
        : null;

    const rawBodyShape = body.body_shape ?? body.bodyShape;
    const bodyShape = normalizeBodyShapeKey(rawBodyShape);
    const bodyFatPct = parseOptNum(body.body_fat_pct ?? body.bodyFatPct, 4, 55);
    const chestCm = parseOptNum(body.chest_cm ?? body.chestCm, 60, 150);
    const waistCm = parseOptNum(body.waist_cm ?? body.waistCm, 48, 145);
    const hipCm = parseOptNum(body.hip_cm ?? body.hipCm, 65, 150);
    const headCm = parseOptNum(body.head_cm ?? body.headCm, 48, 66);
    const regenerateWardrobe = Boolean(body.regenerate_wardrobe || body.regenerateWardrobe);

    const rawHandednessInput =
      body.handedness ?? body.dominantHand ?? body.dominant_hand;
    if (
      rawHandednessInput !== undefined &&
      rawHandednessInput !== null &&
      rawHandednessInput !== '' &&
      !isValidHandednessInput(rawHandednessInput)
    ) {
      return res.status(400).json({
        error: "유효하지 않은 손잡이(handedness) 설정입니다. ('right' 또는 'left'만 허용)",
      });
    }

    const ownedUploadsToRemove = [];
    const profileTxResult = await db.transaction(async () => {
      const prevRow = (await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) || {};
      const requestedBinaryGender =
        body.gender === 'male' || body.gender === 'female' ? body.gender : null;
      const isMemberGenderLocked =
        Boolean(prevRow.gender_locked) &&
        prevRow.role !== 'admin' &&
        prevRow.role !== 'site_demo' &&
        prevRow.username !== 'husband' &&
        prevRow.username !== 'wife';
      if (
        isMemberGenderLocked &&
        requestedBinaryGender &&
        prevRow.gender &&
        requestedBinaryGender !== String(prevRow.gender).toLowerCase()
      ) {
        return {
          errorStatus: 403,
          error: '성별은 최초 확정 이후 변경할 수 없습니다.',
          code: 'GENDER_LOCKED',
        };
      }

      const nextAge = age !== null ? Math.round(age) : (prevRow.age ?? null);
      const nextAgeGroup =
        body.age_group || body.ageGroup || age !== null
          ? ageGroup
          : (prevRow.age_group || 'unspecified');
      const nextHeightCm = heightCm !== null ? heightCm : (prevRow.height_cm ?? null);
      const nextWeightKg = weightKg !== null ? weightKg : (prevRow.weight_kg ?? null);
      const nextGender = isMemberGenderLocked
        ? prevRow.gender
        : body.gender !== undefined && body.gender !== null && String(body.gender).trim() !== ''
          ? gender
          : (prevRow.gender || 'male');
      const nextPersonalColor =
        body.personal_color || body.personalColor
          ? personalColor
          : (prevRow.personal_color || 'autumn_warm');
      const nextSkinToneHex =
        body.skin_tone_hex || body.skinToneHex
          ? skinToneHex
          : (prevRow.skin_tone_hex || '#DFBA9B');
      const nextSkinLab = skinUndertoneLab !== null ? skinUndertoneLab : (prevRow.skin_undertone_lab ?? null);
      const nextBodyShape = rawBodyShape !== undefined ? bodyShape : (prevRow.body_shape ?? null);
      const nextBodyFat = bodyFatPct !== null ? bodyFatPct : (prevRow.body_fat_pct ?? null);
      const nextChest = chestCm !== null ? chestCm : (prevRow.chest_cm ?? null);
      const nextWaist = waistCm !== null ? waistCm : (prevRow.waist_cm ?? null);
      const nextHip = hipCm !== null ? hipCm : (prevRow.hip_cm ?? null);
      const nextHead = headCm !== null ? headCm : (prevRow.head_cm ?? null);
      const nextHandedness =
        rawHandednessInput !== undefined &&
        rawHandednessInput !== null &&
        rawHandednessInput !== ''
          ? normalizeHandednessConfig(rawHandednessInput, 'right')
          : normalizeHandednessConfig(prevRow.handedness, 'right');

      const nextSteps = { ...parseOnboardingStepsJson(prevRow.onboarding_steps_json) };
      if (body.personal_color || body.personalColor || body.skin_tone_hex || body.skinToneHex) {
        nextSteps.photo_capture = nextSteps.photo_capture || 'season';
      }
      if (heightCm !== null || weightKg !== null || rawBodyShape !== undefined) {
        nextSteps.identity_body = true;
      }

      await db
        .prepare(`
          UPDATE users
          SET age_group = ?,
              age = ?,
              height_cm = ?,
              weight_kg = ?,
              gender = ?,
              personal_color = ?,
              skin_tone_hex = ?,
              skin_undertone_lab = ?,
              body_shape = ?,
              body_fat_pct = ?,
              chest_cm = ?,
              waist_cm = ?,
              hip_cm = ?,
              head_cm = ?,
              handedness = ?,
              onboarding_steps_json = ?,
              profile_completed = 1
          WHERE id = ?
        `)
        .run(
          nextAgeGroup,
          nextAge,
          nextHeightCm,
          nextWeightKg,
          nextGender,
          nextPersonalColor,
          nextSkinToneHex,
          nextSkinLab,
          nextBodyShape,
          nextBodyFat,
          nextChest,
          nextWaist,
          nextHip,
          nextHead,
          nextHandedness,
          JSON.stringify(nextSteps),
          req.user.id
        );

      await saveServerProfileConfig({
        userId: req.user.id,
        profileKey: req.headers['x-profile-key'] || body.profileKey || null,
        handedness: nextHandedness,
        skipUsersUpdate: true,
      });

      const userAfter = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      const closetKey = userAfter.default_closet;

      let generated = null;
      if (regenerateWardrobe && closetKey && closetKey !== 'sample') {
        const priorGarments = await db
          .prepare("SELECT image_url FROM garments WHERE closet_owner = ? AND image_url LIKE '/uploads/%'")
          .all(closetKey);
        for (const g of priorGarments) {
          if (g.image_url) ownedUploadsToRemove.push(g.image_url);
        }
        await db.prepare('DELETE FROM garments WHERE closet_owner = ?').run(closetKey);
        generated = await generateStatisticalWardrobeForUser(db, closetKey, userAfter);
      }

      return { updated: userAfter, generatedWardrobe: generated };
    });

    if (profileTxResult.errorStatus) {
      return res.status(profileTxResult.errorStatus).json({
        ok: false,
        error: profileTxResult.error,
        code: profileTxResult.code,
      });
    }

    const { updated, generatedWardrobe } = profileTxResult;

    for (const url of ownedUploadsToRemove) {
      await unlinkUploadIfUnreferenced(url);
    }

    res.json({
      ok: true,
      user: await formatUserPayload(updated),
      generatedWardrobe,
    });
  };
  router.post(
    '/auth/profile-setup',
    requireStrictUserAuth,
    requirePermission('profile:write'),
    handleProfileSetup
  );
  router.post(
    '/auth/profile',
    requireStrictUserAuth,
    requirePermission('profile:write'),
    handleProfileSetup
  );

  mountOnboardingRoutes(router, {
    db,
    saveServerProfileConfig,
    formatUserPayload,
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    resolveManifestSlotAndGlb,
    parseGarmentRow,
    onboardingPhotoAnalyzer: options.onboardingPhotoAnalyzer,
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

  // Statistical wardrobe benchmarks endpoint
  router.get('/wardrobe/benchmarks', async (req, res) => {
    const ageGroup = normalizeAgeGroupKey(
      req.query.age_group || req.user.ageGroup,
      req.user.age
    );
    const rows = await db
      .prepare('SELECT * FROM wardrobe_statistics_benchmarks WHERE age_group = ?')
      .all(ageGroup);
    res.json({
      ageGroup,
      ageGroups: AGE_GROUPS,
      wearSlots: WEAR_SLOTS,
      benchmarks: rows,
    });
  });

  router.get('/body-shapes', (req, res) => {
    res.json({
      bodyShapes: BODY_SHAPE_OPTIONS.map(({ key, labelKo, labelEn, shortKo, badge, summaryKo }) => ({
        key,
        labelKo,
        labelEn,
        shortKo,
        badge,
        summaryKo,
      })),
      current: req.user.bodyShape || null,
    });
  });

  registerGarmentIngestRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    SAMPLE_CAPSULE_CATALOG,
    LEGACY_SAMPLE_KEY_ALIASES,
    parseGarmentRow,
    checkRateLimit,
    MAX_GARMENT_WRITES_PER_WINDOW,
  });
  registerGarmentCrudRoutes(router, {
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
  });
  registerGarmentItemRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    canWriteClosetOwner,
    sanitizeGarmentDetailsInput,
    sanitizeSafeHttpsUrl,
    parseGarmentRow,
    saveDataUrlImage,
    unlinkUploadIfUnreferenced,
  });

  registerShoppingRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    MAX_SHOPPING_ANALYSES_PER_WINDOW,
    resolveAuthorizedClosets,
    saveDataUrlImage,
    parseGarmentRow,
    buildClosetInClause,
    canWriteClosetOwner,
  });

  // Weather & AI Styling Recommendations (Requirement 7.b & 8.a)
  router.get('/weather/recommendations', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    const {
      city = 'seoul',
      scenario = 'live',
      day_target = 'today',
      lat,
      lon,
      location_label,
      personal_color,
      skin_tone_hex,
      gender,
      look1_style,
      look2_style,
      tpo_category,
      weather_only,
    } = req.query;
    const resolvedDayTarget = String(day_target) === 'tomorrow' ? 'tomorrow' : 'today';
    const isWeatherOnly = String(weather_only || '').trim() === '1' || String(weather_only || '').toLowerCase() === 'true';
    const closetOwner = authz.primaryCloset;
    const isSampleCloset = Boolean(req.isSampleDemo || closetOwner === 'sample');
    const isPremiumAccess = Boolean(
      req.isSampleDemo || hasPremiumFeatureAccess(req.user)
    );
    const tpoCategory = normalizeTpoCategory(tpo_category);
    const isUnauthOrDemoSession = Boolean(req.isSampleDemo || req.user?.isSiteDemo || !req.user);

    const customCoords =
      lat !== undefined && lon !== undefined
        ? { lat: Number(lat), lon: Number(lon), label: location_label || '현재 위치' }
        : null;

    if (isWeatherOnly) {
      const weatherOnlyData = await fetchTomorrowWeather(
        String(city),
        String(scenario),
        customCoords,
        resolvedDayTarget
      );
      return res.json({
        weather: weatherOnlyData,
        weatherOnly: true,
        isSampleDemo: isSampleCloset,
        isPremiumAccess,
        recommendations: [],
      });
    }

    if (closetOwner === 'sample' || closetOwner === 'husband' || closetOwner === 'wife') {
      await ensureNewSubcategoryMaterialSeeds(closetOwner);
      await ensureLuxuryStreetSeeds(closetOwner);
      await ensureUnderwearAndSocksSeeds(closetOwner);
    }

    const garments = (
      await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(closetOwner)
    ).map(parseGarmentRow);

    const baseOwnerUser =
      closetOwner === 'sample'
        ? req.userRow
        : (await db.prepare('SELECT * FROM users WHERE default_closet = ?').get(closetOwner)) ||
          req.userRow;

    const ownerUser = {
      ...(baseOwnerUser || {}),
      ...(personal_color ? { personal_color: String(personal_color) } : {}),
      ...(skin_tone_hex ? { skin_tone_hex: String(skin_tone_hex) } : {}),
      ...(gender ? { gender: String(gender) } : {}),
    };

    const weather = await fetchTomorrowWeather(
      String(city),
      String(scenario),
      customCoords,
      resolvedDayTarget
    );

    const baseStyleOptions = {
      look1Style: look1_style ? String(look1_style) : undefined,
      look2Style: look2_style ? String(look2_style) : undefined,
      closetOwner,
      tpoCategory,
      isPremium: isPremiumAccess,
      gender: ownerUser?.gender ? String(ownerUser.gender) : undefined,
    };

    // Requirement 8.a: If a real user's personal closet is empty, do NOT silently inject seed items!
    if (garments.length === 0) {
      const emptyResult = buildWeatherRecommendations(weather, [], [], ownerUser, baseStyleOptions);
      return res.json({
        ...emptyResult,
        isClosetEmpty: true,
        isSampleDemo: isSampleCloset,
        isPremiumAccess,
        recommendations: [],
      });
    }

    // Rolling 7-day wear & planned log window for all-slot D-1 hard gate + 7-day cooldown
    const targetDateStr = weather?.date || null;
    const cutoffDateStr = targetDateStr ? shiftIsoDate(targetDateStr, -7) : null;
    const recentLogs = cutoffDateStr
      ? await db
          .prepare(
            "SELECT * FROM wear_logs WHERE closet_owner = ? AND status IN ('worn', 'planned') AND worn_date >= ? ORDER BY worn_date DESC, id DESC LIMIT 20"
          )
          .all(closetOwner, cutoffDateStr)
      : await db
          .prepare(
            "SELECT * FROM wear_logs WHERE closet_owner = ? AND status IN ('worn', 'planned') ORDER BY worn_date DESC, id DESC LIMIT 10"
          )
          .all(closetOwner);

    // If no wear_log exists for D-1, check yesterday's cached daily director outfits so repeat visits stay fresh
    const prevDateStr = targetDateStr ? shiftIsoDate(targetDateStr, -1) : null;
    const hasD1WearLog = Boolean(
      prevDateStr && recentLogs.some((log) => String(log?.worn_date || '').slice(0, 10) === prevDateStr)
    );
    const previousDayCachedIds =
      !hasD1WearLog && prevDateStr
        ? await getPreviousDayCachedItemIds(db, closetOwner, prevDateStr)
        : [];

    const plan = prepareWeatherRecommendationPlan(weather, garments, recentLogs, ownerUser, {
      ...baseStyleOptions,
      previousDayItemIds: previousDayCachedIds,
    });

    const directorRateBucket = req.user?.id
      ? `director_live:u:${req.user.id}`
      : `director_live:ip:${req.ip || 'local'}`;
    const directorRate = await checkDistributedRateLimit(directorRateBucket, 20, 60_000);

    const directorOut = await curateDailyOutfitsWithDirector({
      db,
      userId: req.user?.id ?? null,
      closetOwner,
      targetDate: plan.targetDateStr,
      dayTarget: resolvedDayTarget,
      look1Style: plan.look1StyleKey,
      look2Style: plan.look2StyleKey,
      look1Candidates: plan.look1Candidates,
      look2Candidates: plan.look2Candidates,
      weatherCtx: plan.weatherCtx,
      tpoCategory: plan.tpoCategory,
      locationLabel: location_label ? String(location_label) : weather.cityName,
      personalColorKey: plan.personalColorKey,
      personalColorLabel: plan.pcDisplayLabel,
      bodyShapeShort: plan.bodyMetrics?.shapeShortKo || '',
      garments,
      previousDayIds: Array.from(plan.cooldownCtx.hardPreviousDayIds),
      isSampleDemo: isUnauthOrDemoSession,
      allowLiveLlm: Boolean(directorRate?.allowed),
    });

    const result = assembleWeatherRecommendationsResponse(plan, weather, ownerUser, directorOut);
    res.json({
      ...result,
      isClosetEmpty: false,
      isSampleDemo: isSampleCloset,
      isPremiumAccess,
    });
  });

  registerOutfitRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
    buildClosetInClause,
    parseGarmentRow,
    safeParseJsonArray,
    canWriteClosetOwner,
  });

  registerCalendarRoutes(router, {
    requireStrictUserAuth,
    requirePermission,
    resolveAuthorizedClosets,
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
    resolveAuthorizedClosets,
    buildClosetInClause,
    safeParseJsonArray,
    parseGarmentRow,
    canWriteClosetOwner,
  });

  // Wardrobe Insights & CPW Dashboard (Requirement 7.c & 12.d)
  router.get('/analytics', async (req, res) => {
    const analyticsRate = checkRateLimit(
      `analytics:${req.user?.id || req.ip || 'local'}`,
      MAX_ANALYTICS_READS_PER_WINDOW
    );
    if (!analyticsRate.allowed) {
      return res.status(429).json({
        error: `통계 조회 요청이 너무 많습니다. ${analyticsRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: analyticsRate.retryAfterSec,
      });
    }
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const realOnlyClosets = authz.closets.filter((c) => !isWishlistClosetKey(c));
    if (realOnlyClosets.length === 0) {
      return res.status(400).json({ error: '통계는 보유 중인 옷장 기준으로만 집계됩니다.' });
    }
    const inSpec = buildClosetInClause(realOnlyClosets, 'closet_owner');
    const garments = (
      await db.prepare(`SELECT * FROM garments WHERE ${inSpec.clause}`).all(...inSpec.params)
    ).map(parseGarmentRow);

    const totalItems = garments.length;
    const totalValue = garments.reduce((acc, g) => acc + (g.price || 0), 0);
    const totalWears = garments.reduce((acc, g) => acc + (g.wear_count || 0), 0);
    const avgCpw = totalWears > 0 ? Math.round(totalValue / totalWears) : 0;

    const nowMs = Date.now();
    const withDaysSinceWorn = garments.map((g) => {
      const daysUnworn = g.last_worn_date
        ? Math.max(0, Math.floor((nowMs - new Date(g.last_worn_date).getTime()) / 86400000))
        : 999;
      return { ...g, daysUnworn };
    });

    const cpwRanking = [...withDaysSinceWorn]
      .filter((g) => g.price > 0)
      .sort((a, b) => a.cpw - b.cpw);

    const bestValueItems = cpwRanking.filter((g) => g.wear_count > 0).slice(0, 6);

    const sleepingItems = [...withDaysSinceWorn]
      .filter((g) => g.wear_count <= 2 || g.daysUnworn >= 45)
      .sort((a, b) => a.wear_count - b.wear_count || b.daysUnworn - a.daysUnworn)
      .slice(0, 12);

    const categoryDist = {};
    const colorDist = {};
    for (const g of garments) {
      categoryDist[g.category] = (categoryDist[g.category] || 0) + 1;
      if (!colorDist[g.color_name]) {
        colorDist[g.color_name] = { count: 0, hex: g.color_hex };
      }
      colorDist[g.color_name].count += 1;
    }

    const sortedColors = Object.entries(colorDist)
      .map(([name, info]) => ({
        name,
        count: info.count,
        hex: info.hex,
        sharePct: totalItems > 0 ? Math.round((info.count / totalItems) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const sortedCategories = Object.entries(categoryDist)
      .map(([category, count]) => ({
        category,
        count,
        sharePct: totalItems > 0 ? Math.round((count / totalItems) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const passedChecks = await db
      .prepare(
        `SELECT * FROM shopping_checks WHERE ${inSpec.clause} AND LOWER(TRIM(COALESCE(decision, ''))) IN ('passed', 'skip')`
      )
      .all(...inSpec.params);
    const savedMoney = passedChecks.reduce((acc, c) => acc + (c.price || 0), 0);

    const wornItemsCount = garments.filter((g) => (Number(g.wear_count) || 0) > 0).length;
    const repeatWornItemsCount = garments.filter((g) => (Number(g.wear_count) || 0) >= 3).length;

    res.json({
      totalItems,
      totalValue,
      totalWears,
      avgCpw,
      wornItemsCount,
      utilizationRate: totalItems > 0 ? Math.round((wornItemsCount / totalItems) * 100) : 0,
      repeatUtilizationRate:
        totalItems > 0 ? Math.round((repeatWornItemsCount / totalItems) * 100) : 0,
      cpwRanking: cpwRanking.slice(0, 20),
      bestValueItems,
      sleepingItems,
      sleepingGarments: sleepingItems,
      categoryDist,
      sortedCategories,
      categoryDistribution: sortedCategories,
      colorDist: sortedColors,
      colorDistribution: sortedColors,
      topColorSharePct: sortedColors[0]?.sharePct || 0,
      topColorName: sortedColors[0]?.name || '-',
      savedMoney,
      passedCount: passedChecks.length,
    });
  });

  // Wave 2: Product Telemetry Event Ingestion
  router.post('/telemetry/events', async (req, res) => {
    const rawEvents = Array.isArray(req.body?.events)
      ? req.body.events
      : req.body?.event_name || req.body?.eventName
        ? [req.body]
        : [];
    const uid =
      req.user && Number(req.user.id) > 0 && !req.isSampleDemo ? Number(req.user.id) : null;
    const result = await recordProductEvents(db, {
      userId: uid,
      sessionId: req.body?.session_id || null,
      platform: req.body?.platform || 'web',
      events: rawEvents,
    });
    res.status(202).json({ ok: true, ...result });
  });

  // Wave 2: Cloud-Synced User Economy State (i Coin Balance, Attendance Streak, Unlocked Backgrounds)
  router.get('/user/economy', requireStrictUserAuth, async (req, res) => {
    const state = await getUserEconomyState(db, req.user.id);
    res.json({ ok: true, state, economy: state });
  });

  router.put('/user/economy', requireStrictUserAuth, async (req, res) => {
    const merge = Boolean(req.body?.merge);
    const state = await upsertUserEconomyState(db, req.user.id, req.body || {}, { merge });
    res.json({ ok: true, state, economy: state });
  });

  // Wave 2: Cloud-Synced Personal & Shared Closet Laundry Basket
  router.get('/laundry-basket', requireStrictUserAuth, async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query?.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const basket = await getClosetLaundryBasket(db, authz.primaryCloset);
    res.json({ ok: true, basket });
  });

  router.put('/laundry-basket', requireStrictUserAuth, async (req, res) => {
    const closetTarget = req.body?.closet_owner || req.body?.closet || req.user.defaultCloset;
    const authz = resolveAuthorizedClosets(req, closetTarget, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const basket = await replaceClosetLaundryBasket(db, authz.primaryCloset, {
      garmentIds: req.body?.garmentIds || [],
      lastWashedByGarmentId: req.body?.lastWashedByGarmentId || {},
      updatedByUserId: req.user.id,
    });
    res.json({ ok: true, basket });
  });

  // Admin routes
  router.get('/admin/overview', requireStrictUserAuth, requireAdmin, async (_req, res) => {
    const users = await db
      .prepare(
        'SELECT id, username, email, display_name, role, default_closet, closet_name, verified_at, personal_color, body_shape, created_at FROM users ORDER BY id ASC'
      )
      .all();
    const [husbandRow, wifeRow, outfitsRow, wearLogsRow, checksRow] = await Promise.all([
      db.prepare("SELECT COUNT(*) as c FROM garments WHERE closet_owner = 'husband'").get(),
      db.prepare("SELECT COUNT(*) as c FROM garments WHERE closet_owner = 'wife'").get(),
      db.prepare('SELECT COUNT(*) as c FROM outfits').get(),
      db.prepare('SELECT COUNT(*) as c FROM wear_logs').get(),
      db.prepare('SELECT COUNT(*) as c FROM shopping_checks').get(),
    ]);
    const counts = {
      husbandGarments: Number(husbandRow?.c || 0),
      wifeGarments: Number(wifeRow?.c || 0),
      outfits: Number(outfitsRow?.c || 0),
      wearLogs: Number(wearLogsRow?.c || 0),
      shoppingChecks: Number(checksRow?.c || 0),
    };

    let dbSizeBytes = 0;
    try {
      if (DB_DIALECT !== 'postgres') {
        dbSizeBytes = fs.statSync(DB_PATH).size;
      }
    } catch {
      dbSizeBytes = 0;
    }

    // Omit hostname and server filesystem dbPath; expose sqliteDriver / dbDialect instead
    res.json({
      users,
      counts,
      system: {
        nodeVersion: process.version,
        platform: `${process.platform} (${process.arch})`,
        sqliteDriver: SQLITE_DRIVER,
        dbDialect: DB_DIALECT,
        storageMode: storage.mode,
        dbSizeKb: Math.round(dbSizeBytes / 1024),
        uptimeSec: Math.round(process.uptime()),
      },
    });
  });

  router.post('/admin/users', requireStrictUserAuth, requireAdmin, async (req, res) => {
    const {
      username,
      password,
      display_name,
      displayName,
      email,
      role = 'member',
      default_closet,
      defaultCloset,
    } = req.body || {};
    const resolvedDisplayName = String(display_name || displayName || '').trim();
    if (!username || !password || !resolvedDisplayName) {
      return res.status(400).json({ error: '아이디, 비밀번호, 이름을 모두 입력해 주세요.' });
    }
    const cleanU = sanitizeSafeSlug(username, '');
    const pwStr = typeof password === 'string' ? password : String(password ?? '');
    if (!cleanU || cleanU.length < 2) {
      return res.status(400).json({ error: '유효한 아이디를 입력해 주세요.' });
    }
    if (pwStr.length < MIN_PASSWORD_LEN || pwStr.length > MAX_PASSWORD_LEN) {
      return res.status(400).json({
        error: `비밀번호는 ${MIN_PASSWORD_LEN}자 이상 ${MAX_PASSWORD_LEN}자 이하로 입력해 주세요.`,
      });
    }

    const cleanDisplayName = resolvedDisplayName.slice(0, 60);
    const assignedRole =
      role === 'admin' ? 'admin' : role === 'site_demo' ? 'site_demo' : 'member';
    const rawCloset = default_closet || defaultCloset;
    const assignedCloset =
      assignedRole === 'site_demo'
        ? 'sample'
        : rawCloset && String(rawCloset).trim()
          ? String(rawCloset).trim()
          : `closet_${cleanU}`;
    const userEmail = normalizeGateEmail(email) || `${cleanU}@ainventory.kr`;
    const nowIso = new Date().toISOString();
    const vHash = computeVerificationHash(cleanU, userEmail, nowIso);
    try {
      const inserted = await db
        .prepare(`
          INSERT INTO users (
            username, email, password_hash, display_name, role, default_closet,
            closet_name, verified_at, verification_hash
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          cleanU,
          userEmail,
          hashPassword(pwStr),
          cleanDisplayName,
          assignedRole,
          assignedCloset,
          `${cleanDisplayName}의 옷장`,
          nowIso,
          vHash
        );
      const insertedId = Number(inserted?.lastInsertRowid || 0);
      if (insertedId > 0) {
        await assignUserRole(db, insertedId, assignedRole);
      }
      res.status(201).json({
        ok: true,
        id: insertedId,
        role: assignedRole,
        user: {
          id: insertedId,
          username: cleanU,
          email: userEmail,
          display_name: cleanDisplayName,
          displayName: cleanDisplayName,
          role: assignedRole,
          default_closet: assignedCloset,
        },
      });
    } catch (err) {
      const msg = String(err?.message || '');
      if (err?.code === '23505' || /UNIQUE constraint failed|duplicate key value/i.test(msg)) {
        res.status(409).json({ error: '이미 존재하는 아이디입니다.' });
        return;
      }
      console.error('[Admin] Failed to create user:', msg);
      res.status(500).json({ error: '사용자 생성 중 서버 오류가 발생했습니다.' });
    }
  });

  // Admin RBAC Management Endpoints
  router.get(
    '/admin/roles',
    requireStrictUserAuth,
    requirePermission('admin:manage_roles', '권한 관리 접근 권한이 필요합니다.'),
    async (_req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      res.json(await listRbacOverview(db));
    }
  );

  router.put(
    '/admin/roles/:roleCode/permissions',
    requireStrictUserAuth,
    requirePermission('admin:manage_roles', '권한 관리 접근 권한이 필요합니다.'),
    async (req, res) => {
      const result = await updateRolePermissions(db, req.params.roleCode, req.body?.permissions);
      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }
      return res.json({
        ok: true,
        roleCode: result.roleCode,
        permissions: result.permissions,
      });
    }
  );

  router.put(
    '/admin/users/:userId/role',
    requireStrictUserAuth,
    requirePermission('admin:manage_roles', '권한 관리 접근 권한이 필요합니다.'),
    async (req, res) => {
      const targetRole = req.body?.roleCode ?? req.body?.role;
      const result = await assignUserRole(db, req.params.userId, targetRole);
      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }
      return res.json({
        ok: true,
        userId: result.userId,
        username: result.username,
        role: result.roleCode,
        permissions: result.permissions,
      });
    }
  );

  router.put(
    '/admin/users/:userId/permissions',
    requireStrictUserAuth,
    requirePermission('admin:manage_roles', '권한 관리 접근 권한이 필요합니다.'),
    async (req, res) => {
      const result = await setUserPermissionOverrides(db, req.params.userId, req.body?.overrides);
      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }
      return res.json({
        ok: true,
        userId: result.userId,
        username: result.username,
        role: result.role,
        rolePermissions: result.rolePermissions,
        overrides: result.overrides,
        permissions: result.permissions,
      });
    }
  );

  router.delete(
    '/admin/users/:userId/permissions',
    requireStrictUserAuth,
    requirePermission('admin:manage_roles', '권한 관리 접근 권한이 필요합니다.'),
    async (req, res) => {
      const result = await resetUserPermissionOverrides(db, req.params.userId);
      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }
      return res.json({
        ok: true,
        userId: result.userId,
        username: result.username,
        role: result.role,
        rolePermissions: result.rolePermissions,
        overrides: result.overrides,
        permissions: result.permissions,
      });
    }
  );

  router.post('/admin/reset-demo', requireStrictUserAuth, requireAdmin, async (_req, res) => {
    await seedIfEmpty(true);
    res.json({ ok: true });
  });

  router.get(
    '/admin/newsletter/subscribers',
    requireStrictUserAuth,
    requireAdmin,
    async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const rows = await db
      .prepare(
        `SELECT id, email, lang, source, status, consent_at, verified_at, created_at, updated_at, unsubscribed_at
         FROM newsletter_subscribers
         ORDER BY created_at DESC, id DESC
         LIMIT 500`
      )
      .all();
    const activeCount = rows.filter((r) => r.status === 'subscribed').length;
    const pendingCount = rows.filter((r) => r.status === 'pending').length;
    const unsubscribedCount = rows.filter((r) => r.status === 'unsubscribed').length;
    return res.json({
      total: rows.length,
      activeCount,
      pendingCount,
      unsubscribedCount,
      emailConfigured: Boolean(String(process.env.RESEND_API_KEY || '').trim()),
      webhookConfigured: Boolean(resolveSafeWebhookUrl(process.env.NEWSLETTER_WEBHOOK_URL)),
      subscribers: rows,
    });
  });

  router.patch(
    '/admin/newsletter/subscribers/:id',
    requireStrictUserAuth,
    requireAdmin,
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: '유효하지 않은 구독자 ID입니다.', code: 'INVALID_ID' });
      }
      const nextStatus = req.body?.status === 'unsubscribed' ? 'unsubscribed' : req.body?.status === 'subscribed' ? 'subscribed' : null;
      if (!nextStatus) {
        return res.status(400).json({
          error: '상태 값은 subscribed 또는 unsubscribed여야 합니다.',
          code: 'INVALID_STATUS',
        });
      }
      const existing = await db
        .prepare('SELECT id, email, status FROM newsletter_subscribers WHERE id = ?')
        .get(id);
      if (!existing) {
        return res.status(404).json({ error: '구독자를 찾을 수 없습니다.', code: 'NOT_FOUND' });
      }
      if (nextStatus === 'unsubscribed') {
        await db
          .prepare(
            `UPDATE newsletter_subscribers
             SET status = 'unsubscribed', unsubscribed_at = datetime('now'),
                 verification_code_hash = NULL, verification_token_hash = NULL, updated_at = datetime('now')
             WHERE id = ?`
          )
          .run(id);
      } else {
        await db
          .prepare(
            `UPDATE newsletter_subscribers
             SET status = 'subscribed', consent_at = datetime('now'),
                 verified_at = COALESCE(verified_at, datetime('now')),
                 unsubscribed_at = NULL, verification_code_hash = NULL, verification_token_hash = NULL,
                 updated_at = datetime('now')
             WHERE id = ?`
          )
          .run(id);
      }
      const updated = await db
        .prepare(
          `SELECT id, email, lang, source, status, consent_at, verified_at, created_at, updated_at, unsubscribed_at
           FROM newsletter_subscribers WHERE id = ?`
        )
        .get(id);
      return res.json({ ok: true, subscriber: updated });
    }
  );

  router.delete(
    '/admin/newsletter/subscribers/:id',
    requireStrictUserAuth,
    requireAdmin,
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: '유효하지 않은 구독자 ID입니다.', code: 'INVALID_ID' });
      }
      const info = await db.prepare('DELETE FROM newsletter_subscribers WHERE id = ?').run(id);
      if (Number(info?.changes || 0) === 0) {
        return res.status(404).json({ error: '구독자를 찾을 수 없습니다.', code: 'NOT_FOUND' });
      }
      return res.json({ ok: true, deletedId: id });
    }
  );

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
    const status = Number(err?.status || err?.statusCode) || 500;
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
      console.error(
        `[API] Unhandled route error (${req.method} ${req.originalUrl || req.path}${errCode}):`,
        err?.message || err
      );
    }
    res.status(status).json({
      error:
        status >= 500
          ? '서버 내부 오류가 발생했습니다.'
          : String(err?.message || '요청을 처리할 수 없습니다.'),
    });
  });

  return router;
}
