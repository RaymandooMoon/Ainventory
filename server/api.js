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
  buildTripPackingList,
  buildWeatherRecommendations,
  fetchTomorrowWeather,
} from './engine.js';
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
import { registerOpsBriefingRoutes } from './opsBriefingRouter.js';
import { registerPhase1Routes } from './phase1Router.js';
import { registerPhase2Routes } from './phase2Router.js';
import { registerPhase3PublicWebhooks, registerPhase3Routes } from './phase3Router.js';
import { ensureAiCredentialTables } from './aiCredentialService.js';
import { ensureAuthenticityTables } from './authenticity/authenticityService.js';
import { ensureMcpOAuthTables } from './mcpRemoteServer.js';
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
await ensurePossessionProofTable(db);
await ensureProgressionTables(db);
await ensureAiCredentialTables(db);
await ensureMcpOAuthTables(db);
await ensureAuthenticityTables(db);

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
      'SELECT 1 FROM garments WHERE image_url = ? OR back_image_url = ? OR original_front_url = ? LIMIT 1'
    )
    .get(imageUrl, imageUrl, imageUrl);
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
  router.use(
    express.json({
      limit: '24mb',
      verify: (req, _res, buf) => {
        const reqPath = String(req.originalUrl || req.url || '');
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

  // =========================================================================
  // Official Site Newsletter Subscription (Public Subscribe & Unsubscribe)
  // =========================================================================
  const NEWSLETTER_EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[a-z]{2,63}$/i;
  const NEWSLETTER_ALLOWED_SOURCES = new Set([
    'site_footer',
    'site_about',
    'site_hero',
    'site_modal',
  ]);

  function normalizeNewsletterEmail(raw) {
    if (typeof raw !== 'string') return null;
    if (/[\r\n\u0000-\u001f]/.test(raw)) return null;
    const normalized = raw.trim().toLowerCase();
    if (!normalized || normalized.length > 254) return null;
    if (normalized.includes('..')) return null;
    if (!NEWSLETTER_EMAIL_RE.test(normalized)) return null;
    const [localPart, domainPart] = normalized.split('@');
    if (!localPart || !domainPart || localPart.length > 64 || domainPart.length > 190) {
      return null;
    }
    return normalized;
  }

  const newsletterFetchImpl = options.newsletterFetchImpl || fetch;
  const NEWSLETTER_OTP_TTL_MS = 10 * 60 * 1000;
  const NEWSLETTER_RESEND_COOLDOWN_MS = 60 * 1000;
  const NEWSLETTER_MAX_VERIFY_FAILS = 5;

  function hashNewsletterSecret(email, rawSecret) {
    return crypto
      .createHash('sha256')
      .update(`ainvtry-nl-v1:${email}:${String(rawSecret || '').trim()}`)
      .digest('hex');
  }

  function resolveNewsletterVerifyBaseUrl(req) {
    const configured = String(process.env.SITE_PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
    if (configured && /^https:\/\//i.test(configured)) {
      return configured;
    }
    const originHeader = String(req.headers.origin || '').trim();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(originHeader)) {
      return originHeader;
    }
    return 'https://ainvtry.com';
  }

  function parseSqliteUtcMs(raw) {
    if (!raw) return 0;
    const str = String(raw).trim();
    const iso = str.includes('T') ? str : `${str.replace(' ', 'T')}Z`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  }

  async function issueNewsletterVerificationChallenge(req, res, { email, lang, source, isResend }) {
    const existing = await db
      .prepare(
        `SELECT id, status, lang, source, verification_sent_at
         FROM newsletter_subscribers WHERE email = ?`
      )
      .get(email);

    if (existing && existing.status === 'subscribed') {
      await db
        .prepare(
          "UPDATE newsletter_subscribers SET lang = ?, source = ?, updated_at = datetime('now') WHERE id = ?"
        )
        .run(lang, source, existing.id);
      return res.status(200).json({
        ok: true,
        status: 'already_subscribed',
        email,
      });
    }

    if (existing && existing.verification_sent_at) {
      const sentMs = parseSqliteUtcMs(existing.verification_sent_at);
      const elapsedMs = Date.now() - sentMs;
      if (sentMs > 0 && elapsedMs < NEWSLETTER_RESEND_COOLDOWN_MS) {
        const retryAfterSec = Math.max(
          1,
          Math.ceil((NEWSLETTER_RESEND_COOLDOWN_MS - elapsedMs) / 1000)
        );
        res.setHeader('Retry-After', String(retryAfterSec));
        return res.status(429).json({
          ok: false,
          error: `인증코드를 방금 발송했습니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
          code: 'RESEND_COOLDOWN',
          retryAfterSec,
        });
      }
    }

    const emailRate = checkRateLimit(`newsletter:otp:${email}`, 5);
    if (!emailRate.allowed) {
      res.setHeader('Retry-After', String(emailRate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: `인증 메일 발송 한도를 초과했습니다. ${emailRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: emailRate.retryAfterSec,
      });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const token = crypto.randomBytes(24).toString('hex');
    const codeHash = hashNewsletterSecret(email, code);
    const tokenHash = hashNewsletterSecret(email, token);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + NEWSLETTER_OTP_TTL_MS).toISOString();
    const verifyBase = resolveNewsletterVerifyBaseUrl(req);
    const verifyUrl = `${verifyBase}/?nl_verify=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;

    const emailResult = await sendNewsletterVerificationEmail(
      { email, lang, code, verifyUrl, expiresInMinutes: 10 },
      process.env,
      newsletterFetchImpl
    );

    const devPreviewAllowed = isDevOtpPreviewAllowed();
    if (!emailResult.sent) {
      if (emailResult.configured) {
        return res.status(502).json({
          ok: false,
          error: '인증 메일 발송에 실패했습니다. 잠시 후 다시 시도해 주세요.',
          code: 'EMAIL_SEND_FAILED',
        });
      }
      if (!devPreviewAllowed) {
        return res.status(503).json({
          ok: false,
          error:
            '이메일 인증 발송 서비스(RESEND_API_KEY)가 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.',
          code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
        });
      }
    }

    if (existing) {
      await db
        .prepare(
          `UPDATE newsletter_subscribers
           SET status = 'pending',
               lang = ?,
               source = ?,
               consent_at = datetime('now'),
               verification_code_hash = ?,
               verification_token_hash = ?,
               verification_expires_at = ?,
               verification_sent_at = ?,
               verification_fail_count = 0,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(lang, source, codeHash, tokenHash, expiresIso, nowIso, existing.id);
    } else {
      await db
        .prepare(
          `INSERT INTO newsletter_subscribers (
             email, lang, source, status,
             verification_code_hash, verification_token_hash,
             verification_expires_at, verification_sent_at, verification_fail_count
           ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, 0)`
        )
        .run(email, lang, source, codeHash, tokenHash, expiresIso, nowIso);
    }

    rateBuckets.delete(`newsletter:vfail:${email}`);

    const responsePayload = {
      ok: true,
      status: 'pending_verification',
      email,
      expiresInSec: Math.floor(NEWSLETTER_OTP_TTL_MS / 1000),
      cooldownSec: Math.floor(NEWSLETTER_RESEND_COOLDOWN_MS / 1000),
      delivery: emailResult.sent ? 'email' : 'dev_preview',
      resent: Boolean(isResend),
    };
    if (devPreviewAllowed && !emailResult.sent) {
      responsePayload.devPreviewCode = code;
      responsePayload.devVerifyToken = token;
    }
    return res.status(202).json(responsePayload);
  }

  router.get('/newsletter/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      service: 'ainventory-express-newsletter',
      storage: DB_DIALECT === 'postgres' ? 'postgres' : 'sqlite',
      verificationRequired: true,
      emailConfigured: Boolean(String(process.env.RESEND_API_KEY || '').trim()),
      webhookConfigured: Boolean(resolveSafeWebhookUrl(process.env.NEWSLETTER_WEBHOOK_URL)),
    });
  });

  router.post('/newsletter/subscribe', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const rate = checkRateLimit(`newsletter:sub:${clientIp}`, MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    // Honeypot check: silently acknowledge bot submissions without writing to DB
    if (typeof body.website === 'string' && body.website.trim().length > 0) {
      return res.status(200).json({ ok: true, status: 'subscribed' });
    }

    const email = normalizeNewsletterEmail(body.email);
    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    if (body.consent !== true) {
      return res.status(400).json({
        ok: false,
        error: '뉴스레터 수신 및 개인정보 수집 동의가 필요합니다.',
        code: 'CONSENT_REQUIRED',
      });
    }

    const lang = body.lang === 'en' ? 'en' : 'ko';
    const rawSource = typeof body.source === 'string' ? body.source.trim() : 'site_modal';
    const source = NEWSLETTER_ALLOWED_SOURCES.has(rawSource) ? rawSource : 'site_modal';

    try {
      return await issueNewsletterVerificationChallenge(req, res, {
        email,
        lang,
        source,
        isResend: false,
      });
    } catch (err) {
      console.error('[Newsletter] Subscribe challenge failed:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: '인증코드 발송 중 오류가 발생했습니다.',
        code: 'NEWSLETTER_SUBSCRIBE_FAILED',
      });
    }
  });

  router.post('/newsletter/resend', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const rate = checkRateLimit(`newsletter:sub:${clientIp}`, MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = normalizeNewsletterEmail(body.email);
    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    const existing = await db
      .prepare('SELECT lang, source FROM newsletter_subscribers WHERE email = ?')
      .get(email);
    const lang = body.lang === 'en' ? 'en' : existing?.lang === 'en' ? 'en' : 'ko';
    const rawSource =
      typeof body.source === 'string' ? body.source.trim() : existing?.source || 'site_modal';
    const source = NEWSLETTER_ALLOWED_SOURCES.has(rawSource) ? rawSource : 'site_modal';

    try {
      return await issueNewsletterVerificationChallenge(req, res, {
        email,
        lang,
        source,
        isResend: true,
      });
    } catch (err) {
      console.error('[Newsletter] Resend challenge failed:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: '인증코드 재발송 중 오류가 발생했습니다.',
        code: 'NEWSLETTER_RESEND_FAILED',
      });
    }
  });

  router.post('/newsletter/verify', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const ipRate = checkRateLimit(`newsletter:verifyip:${clientIp}`, MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW * 2);
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: '인증 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = normalizeNewsletterEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '').trim() : '';
    const token = typeof body.token === 'string' ? body.token.trim() : '';

    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    if (!/^\d{6}$/.test(code) && !/^[a-f0-9]{32,128}$/i.test(token)) {
      return res.status(400).json({
        ok: false,
        error: '6자리 숫자 인증코드 또는 유효한 인증 링크가 필요합니다.',
        code: 'INVALID_CODE',
      });
    }

    const failBlock = peekRateLimitBlocked(`newsletter:vfail:${email}`, NEWSLETTER_MAX_VERIFY_FAILS);
    if (failBlock.blocked) {
      res.setHeader('Retry-After', String(failBlock.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: `인증 시도 횟수(${NEWSLETTER_MAX_VERIFY_FAILS}회)를 초과했습니다. ${failBlock.retryAfterSec}초 후 인증코드를 다시 발송해 주세요.`,
        code: 'OTP_ATTEMPTS_EXCEEDED',
        retryAfterSec: failBlock.retryAfterSec,
      });
    }

    const notifyHandledAtEdge = String(req.headers['x-newsletter-notify-handled'] || '') === '1';

    try {
      const row = await db
        .prepare(
          `SELECT id, email, lang, source, status, unsubscribed_at,
                  verification_code_hash, verification_token_hash,
                  verification_expires_at, verification_fail_count
           FROM newsletter_subscribers WHERE email = ?`
        )
        .get(email);

      if (!row) {
        return res.status(400).json({
          ok: false,
          error: '진행 중인 이메일 인증 내역이 없습니다. 인증코드를 먼저 요청해 주세요.',
          code: 'NO_PENDING_VERIFICATION',
        });
      }

      if (row.status === 'subscribed') {
        return res.status(200).json({
          ok: true,
          status: 'already_subscribed',
          verified: true,
          email,
        });
      }

      if (row.status !== 'pending' || (!row.verification_code_hash && !row.verification_token_hash)) {
        return res.status(400).json({
          ok: false,
          error: '진행 중인 이메일 인증 내역이 없습니다. 인증코드를 먼저 요청해 주세요.',
          code: 'NO_PENDING_VERIFICATION',
        });
      }

      const expiresMs = parseSqliteUtcMs(row.verification_expires_at);
      if (!expiresMs || Date.now() > expiresMs) {
        await db
          .prepare(
            `UPDATE newsletter_subscribers
             SET verification_code_hash = NULL, verification_token_hash = NULL, updated_at = datetime('now')
             WHERE id = ?`
          )
          .run(row.id);
        return res.status(400).json({
          ok: false,
          error: '인증 유효시간(10분)이 만료되었습니다. 인증코드를 다시 요청해 주세요.',
          code: 'OTP_EXPIRED',
        });
      }

      const currentFails = Number(row.verification_fail_count || 0);
      if (currentFails >= NEWSLETTER_MAX_VERIFY_FAILS) {
        await db
          .prepare(
            `UPDATE newsletter_subscribers
             SET verification_code_hash = NULL, verification_token_hash = NULL, updated_at = datetime('now')
             WHERE id = ?`
          )
          .run(row.id);
        return res.status(429).json({
          ok: false,
          error: `인증 시도 횟수(${NEWSLETTER_MAX_VERIFY_FAILS}회)를 초과했습니다. 인증코드를 다시 발송해 주세요.`,
          code: 'OTP_ATTEMPTS_EXCEEDED',
        });
      }

      const codeMatched =
        Boolean(code) &&
        Boolean(row.verification_code_hash) &&
        timingSafeStringEquals(row.verification_code_hash, hashNewsletterSecret(email, code));
      const tokenMatched =
        Boolean(token) &&
        Boolean(row.verification_token_hash) &&
        timingSafeStringEquals(row.verification_token_hash, hashNewsletterSecret(email, token));

      if (!codeMatched && !tokenMatched) {
        const nextFails = currentFails + 1;
        const failRes = checkRateLimit(`newsletter:vfail:${email}`, NEWSLETTER_MAX_VERIFY_FAILS);
        if (nextFails >= NEWSLETTER_MAX_VERIFY_FAILS) {
          await db
            .prepare(
              `UPDATE newsletter_subscribers
               SET verification_fail_count = ?, verification_code_hash = NULL, verification_token_hash = NULL, updated_at = datetime('now')
               WHERE id = ?`
            )
            .run(nextFails, row.id);
          return res.status(429).json({
            ok: false,
            error: `인증 시도 횟수(${NEWSLETTER_MAX_VERIFY_FAILS}회)를 초과했습니다. 인증코드를 다시 발송해 주세요.`,
            code: 'OTP_ATTEMPTS_EXCEEDED',
            remainingAttempts: 0,
          });
        }
        await db
          .prepare(
            "UPDATE newsletter_subscribers SET verification_fail_count = ?, updated_at = datetime('now') WHERE id = ?"
          )
          .run(nextFails, row.id);
        const remainingAttempts = Math.max(0, NEWSLETTER_MAX_VERIFY_FAILS - nextFails);
        return res.status(400).json({
          ok: false,
          error: `인증코드가 일치하지 않습니다. (남은 시도 ${remainingAttempts}회)`,
          code: 'INVALID_CODE',
          remainingAttempts: Math.min(remainingAttempts, failRes.remaining),
        });
      }

      const wasResubscribed = Boolean(row.unsubscribed_at);
      await db
        .prepare(
          `UPDATE newsletter_subscribers
           SET status = 'subscribed',
               verified_at = datetime('now'),
               consent_at = datetime('now'),
               unsubscribed_at = NULL,
               verification_code_hash = NULL,
               verification_token_hash = NULL,
               verification_expires_at = NULL,
               verification_fail_count = 0,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(row.id);

      rateBuckets.delete(`newsletter:vfail:${email}`);

      if (!notifyHandledAtEdge) {
        void dispatchNewsletterNotifications(
          {
            type: 'subscribed',
            email,
            lang: row.lang || 'ko',
            source: row.source || 'site_modal',
            resubscribed: wasResubscribed,
            storage: 'express',
          },
          process.env,
          newsletterFetchImpl
        );
      }

      return res.status(200).json({
        ok: true,
        status: 'subscribed',
        verified: true,
        resubscribed: wasResubscribed || undefined,
        email,
      });
    } catch (err) {
      console.error('[Newsletter] Verify failed:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: '이메일 인증 확인 중 오류가 발생했습니다.',
        code: 'NEWSLETTER_VERIFY_FAILED',
      });
    }
  });

  // Optional HMAC-authenticated sync endpoint for Edge-verified Cloudflare Worker mirrors
  router.post('/newsletter/sync-verified', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const syncSecret = String(process.env.NEWSLETTER_SYNC_SECRET || '').trim();
    if (syncSecret.length < 16) {
      return res.status(404).json({ ok: false, code: 'NOT_ENABLED' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = normalizeNewsletterEmail(body.email);
    const ts = Number(req.headers['x-newsletter-sync-ts'] || 0);
    const sig = String(req.headers['x-newsletter-sync-signature'] || '').trim();
    if (!email || !Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000 || !sig) {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });
    }
    const expectedSig = crypto
      .createHmac('sha256', syncSecret)
      .update(`${ts}:${email}:subscribed`)
      .digest('hex');
    if (!timingSafeStringEquals(expectedSig, sig)) {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });
    }
    const lang = body.lang === 'en' ? 'en' : 'ko';
    const rawSource = typeof body.source === 'string' ? body.source.trim() : 'site_modal';
    const source = NEWSLETTER_ALLOWED_SOURCES.has(rawSource) ? rawSource : 'site_modal';
    const existing = await db
      .prepare('SELECT id FROM newsletter_subscribers WHERE email = ?')
      .get(email);
    if (existing) {
      await db
        .prepare(
          `UPDATE newsletter_subscribers
           SET status = 'subscribed', lang = ?, source = ?, verified_at = COALESCE(verified_at, datetime('now')),
               unsubscribed_at = NULL, verification_code_hash = NULL, verification_token_hash = NULL,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(lang, source, existing.id);
    } else {
      await db
        .prepare(
          `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at)
           VALUES (?, ?, ?, 'subscribed', datetime('now'))`
        )
        .run(email, lang, source);
    }
    return res.status(200).json({ ok: true, status: 'subscribed', verified: true, email });
  });

  router.post('/newsletter/unsubscribe', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const rate = checkRateLimit(
      `newsletter:unsub:${clientIp}`,
      MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW
    );
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = normalizeNewsletterEmail(body.email);
    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    const notifyHandledAtEdge = String(req.headers['x-newsletter-notify-handled'] || '') === '1';

    try {
      const updated = await db
        .prepare(
          `UPDATE newsletter_subscribers
           SET status = 'unsubscribed',
               unsubscribed_at = datetime('now'),
               verification_code_hash = NULL,
               verification_token_hash = NULL,
               updated_at = datetime('now')
           WHERE email = ?`
        )
        .run(email);
      if (!notifyHandledAtEdge && Number(updated?.changes || 0) > 0) {
        void dispatchNewsletterNotifications(
          {
            type: 'unsubscribed',
            email,
            storage: 'express',
          },
          process.env,
          newsletterFetchImpl
        );
      }
      // Uniform response to avoid subscriber email enumeration
      return res.status(200).json({
        ok: true,
        status: 'unsubscribed',
      });
    } catch (err) {
      console.error('[Newsletter] Unsubscribe failed:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: '수신 거부 처리 중 오류가 발생했습니다.',
        code: 'NEWSLETTER_UNSUBSCRIBE_FAILED',
      });
    }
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

    if (existingGoogleUser || existingEmailUser) {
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

  // Read-only Google Maps Platform Server Proxies (accessible in both authenticated & guest demo modes + browser <img> tags)
  router.get('/maps/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const apiKey = getServerGoogleMapsApiKey();
    res.json({
      configured: Boolean(apiKey),
      apiKey: apiKey || null,
    });
  });

  const guardMapsProxy = blockIfSessionLacksPermission(
    'maps:proxy',
    '사이트 데모 권한에서는 지도·장소 배경 API를 사용할 수 없습니다.'
  );

  router.post('/maps/autocomplete', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:ac:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { input, sessionToken, languageCode, regionCode, lat, lng } = req.body || {};
      const result = await autocompletePlaces({
        input,
        sessionToken,
        languageCode,
        regionCode,
        lat,
        lng,
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '장소 자동완성 요청에 실패했습니다.'),
        code: String(err?.code || 'MAPS_AUTOCOMPLETE_ERROR'),
      });
    }
  });

  router.post('/maps/search-places', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:search:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { input, languageCode, regionCode, lat, lng } = req.body || {};
      const result = await searchPlacesWithLocation({
        input,
        languageCode,
        regionCode,
        lat,
        lng,
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '거리뷰 지원 장소 검색에 실패했습니다.'),
        code: String(err?.code || 'MAPS_SEARCH_PLACES_ERROR'),
      });
    }
  });

  router.get('/maps/place/:placeId', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:place:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 조회 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const result = await getPlaceDetails({
        placeId: req.params.placeId,
        sessionToken: typeof req.query.sessionToken === 'string' ? req.query.sessionToken : '',
        languageCode: typeof req.query.languageCode === 'string' ? req.query.languageCode : 'ko',
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '장소 상세 정보를 불러오지 못했습니다.'),
        code: String(err?.code || 'MAPS_PLACE_DETAILS_ERROR'),
      });
    }
  });

  router.post('/maps/nearby-care', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:care:${req.ip || 'local'}`, 60);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '주변 검색 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { lat, lng, serviceType, languageCode, regionCode, radiusMeters } = req.body || {};
      const result = await searchNearbyCareShops({
        lat,
        lng,
        serviceType,
        languageCode,
        regionCode,
        radiusMeters,
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '주변 세탁·수선소 검색에 실패했습니다.'),
        code: String(err?.code || 'MAPS_NEARBY_CARE_ERROR'),
      });
    }
  });

  // Google Maps Platform Place Photos (New) + Street View Static API Backdrop Proxy
  router.get('/maps/place-backdrop', guardMapsProxy, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rate = checkRateLimit(`maps:backdrop:${req.ip || 'local'}`, 90);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 배경 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const result = await fetchPlaceBackdropBundle({
        placeId: typeof req.query.placeId === 'string' ? req.query.placeId : '',
        lat: req.query.lat !== undefined ? Number(req.query.lat) : null,
        lng: req.query.lng !== undefined ? Number(req.query.lng) : null,
        query: typeof req.query.query === 'string' ? req.query.query : '',
        languageCode: typeof req.query.languageCode === 'string' ? req.query.languageCode : 'ko',
      });
      res.json(result);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '장소 배경 정보를 불러오지 못했습니다.'),
        code: String(err?.code || 'MAPS_BACKDROP_ERROR'),
      });
    }
  });

  router.get('/maps/place-photo', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:photo:${req.ip || 'local'}`, 120);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '장소 사진 요청이 너무 많습니다.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { buffer, contentType } = await proxyPlacePhotoMedia({
        photoName: typeof req.query.name === 'string' ? req.query.name : '',
        maxWidthPx: req.query.maxWidthPx !== undefined ? Number(req.query.maxWidthPx) : 960,
        maxHeightPx: req.query.maxHeightPx !== undefined ? Number(req.query.maxHeightPx) : 1280,
      });
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '장소 사진을 불러오지 못했습니다.'),
        code: String(err?.code || 'MAPS_PLACE_PHOTO_ERROR'),
      });
    }
  });

  router.get('/maps/streetview', guardMapsProxy, async (req, res) => {
    const rate = checkRateLimit(`maps:sv:${req.ip || 'local'}`, 120);
    if (!rate.allowed) {
      return res.status(429).json({
        error: '거리뷰 요청이 너무 많습니다.',
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { buffer, contentType } = await proxyStreetViewImage({
        panoId: typeof req.query.panoId === 'string' ? req.query.panoId : '',
        heading: req.query.heading !== undefined ? Number(req.query.heading) : 0,
        pitch: req.query.pitch !== undefined ? Number(req.query.pitch) : -4,
        fov: req.query.fov !== undefined ? Number(req.query.fov) : 16,
        width: req.query.width !== undefined ? Number(req.query.width) : 480,
        height: req.query.height !== undefined ? Number(req.query.height) : 640,
      });
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (err) {
      const status = Number(err?.status) || 502;
      res.status(status).json({
        error: String(err?.message || '거리뷰 이미지를 불러오지 못했습니다.'),
        code: String(err?.code || 'MAPS_STREETVIEW_ERROR'),
      });
    }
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
          SELECT s.expires_at, u.id, u.username, u.email, u.display_name, u.role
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

  // Wave 2: Admin CBT Activation Funnel & Cohort Retention Analytics (Admin OR Batch Digest Token)
  router.get('/admin/cbt-analytics', requireAdminOrBatchToken, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const lookbackDays = Number(req.query?.lookbackDays || req.query?.days) || 56;
    const report = await computeCbtAnalyticsReport(db, { lookbackDays });
    res.json({ ok: true, ...report });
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
        .prepare('SELECT image_url, back_image_url, original_front_url FROM garments WHERE closet_owner = ?')
        .all(purgeKey);
      const userChecks = await db
        .prepare('SELECT image_url FROM shopping_checks WHERE closet_owner = ?')
        .all(purgeKey);
      for (const g of userGarments) {
        for (const u of [g.image_url, g.back_image_url, g.original_front_url]) {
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

  // Selective Sample Import into Authorized Closet (Requirement 8.a)
  router.post(
    '/garments/import-samples',
    requireStrictUserAuth,
    requirePermission('closet:write'),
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

    const imported = await db.transaction(async () => {
      const insertStmt = db.prepare(`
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
        const row = await db.prepare('SELECT * FROM garments WHERE id = ?').get(r.lastInsertRowid);
        if (row) rows.push(parseGarmentRow(row));
      }
      return rows;
    });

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
    async (req, res) => {
    const rate = checkRateLimit(
      `garmentvision:${req.user?.id || req.ip || 'local'}`,
      MAX_GARMENT_WRITES_PER_WINDOW
    );
    if (!rate.allowed) {
      return res.status(429).json({
        error: `AI 의류 분석 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
      });
    }
    try {
      const { front_image, back_image = null, tag_images = [], lang = 'ko' } = req.body || {};
      const analysis = await analyzeGarmentPhotos({
        frontImage: front_image,
        backImage: back_image,
        tagImages: tag_images,
        lang: lang === 'en' ? 'en' : 'ko',
      });
      res.json({ ok: true, analysis });
    } catch (err) {
      const status = Number(err?.status) || 500;
      const safeClientMsg =
        status >= 400 &&
        status < 500 &&
        typeof err?.message === 'string' &&
        !/[A-Z0-9_]{4,}_(?:KEY|TOKEN|SECRET)/.test(err.message)
          ? err.message
          : 'AI 의류 분석 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
      res.status(status).json({
        error: safeClientMsg,
      });
    }
  });

  // Official Retail Product Web Search via Gemini Google Search Grounding + SSRF-Safe Image Fetch
  router.post(
    '/garments/web-lookup',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 외부 의류 웹 조회를 사용할 수 없습니다.'),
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
        error: err?.message || '공식 상품 검색 중 오류가 발생했습니다.',
      });
    }
  });

  // AI Studio Cutout Refinement (Server-side gemini-3.1-flash-lite-image)
  router.post(
    '/garments/studio-cutout',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 AI 스튜디오 배경 제거를 사용할 수 없습니다.'),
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
      const safeClientMsg =
        status >= 400 &&
        status < 500 &&
        typeof err?.message === 'string' &&
        !/[A-Z0-9_]{4,}_(?:KEY|TOKEN|SECRET)/.test(err.message)
          ? err.message
          : 'AI 스튜디오 배경 제거 보정 중 일시적인 오류가 발생했습니다.';
      res.status(status).json({
        error: safeClientMsg,
      });
    }
  });

  async function evaluateSnapshotDuplicatesForUser(req, snapshot) {
    if (!snapshot) return null;
    try {
      const realClosetKey =
        req.userClosetAuth?.personalCloset ||
        req.user?.defaultCloset ||
        null;
      if (!realClosetKey || isWishlistClosetKey(realClosetKey)) return null;
      const ownedRows = await db
        .prepare('SELECT * FROM garments WHERE closet_owner = ?')
        .all(realClosetKey);
      const ownedItems = ownedRows.map(parseGarmentRow);
      const analysis = analyzeShoppingCandidate(
        {
          name: snapshot.official_name || '',
          category: snapshot.category || 'top',
          subcategory: snapshot.subcategory || 'shirt',
          color_name: snapshot.color_name || '',
          color_hex: snapshot.color_hex || '#3B3D42',
          price: Number(snapshot.retail_price_krw || 0),
        },
        ownedItems,
        []
      );
      return {
        verdict: analysis.verdict,
        similar_count: Number(analysis.similar_count || 0),
        max_similarity: Number(analysis.max_similarity || 0),
        similar_items: (analysis.similar_items || []).slice(0, 3).map((item) => ({
          id: item.id,
          name: item.name,
          brand: item.brand || '',
          color_name: item.color_name || '',
          color_hex: item.color_hex || '',
          similarity: item.similarity,
        })),
      };
    } catch {
      return null;
    }
  }

  // Offline New Acquisition: Hang Tag / Barcode OCR + Official Web Catalog Lookup
  router.post(
    '/garments/tag-inspect',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 택·바코드 공식 조회를 사용할 수 없습니다.'),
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
        const duplicateCheck = result?.found
          ? await evaluateSnapshotDuplicatesForUser(req, result.snapshot)
          : null;
        res.json({ ok: true, ...result, duplicate_check: duplicateCheck });
      } catch (err) {
        const status = Number(err?.status) || 500;
        res.status(status).json({
          error: err?.message || '택·바코드 공식 정보 조회 중 오류가 발생했습니다.',
        });
      }
    }
  );

  // Online New Acquisition (Path A): Direct Product Link Parsing with Login/Bot Detection
  router.post(
    '/garments/url-ingest',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 쇼핑몰 링크 조회를 사용할 수 없습니다.'),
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
        const duplicateCheck =
          result?.status === 'ready' && result?.snapshot
            ? await evaluateSnapshotDuplicatesForUser(req, result.snapshot)
            : null;
        res.json({ ok: true, ...result, duplicate_check: duplicateCheck });
      } catch (err) {
        const status = Number(err?.status) || 500;
        res.status(status).json({
          error: err?.message || '쇼핑몰 링크 분석 중 오류가 발생했습니다.',
        });
      }
    }
  );

  // Online New Acquisition (Path B): Storefront Screenshot Multi-OCR + Studio Packshot Crop
  router.post(
    '/garments/screenshot-ingest',
    requireStrictUserAuth,
    requirePermission('vision:analyze', '사이트 데모 권한에서는 쇼핑몰 캡처 분석을 사용할 수 없습니다.'),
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
        const duplicateCheck =
          result?.found && result?.snapshot
            ? await evaluateSnapshotDuplicatesForUser(req, result.snapshot)
            : null;
        res.json({ ok: true, ...result, duplicate_check: duplicateCheck });
      } catch (err) {
        const status = Number(err?.status) || 500;
        res.status(status).json({
          error: err?.message || '쇼핑몰 캡처 분석 중 오류가 발생했습니다.',
        });
      }
    }
  );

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

    const { category = 'all', q = '', include_wishlist = '0' } = req.query;
    const inSpec = buildClosetInClause(authz.closets, 'g.closet_owner');
    let sql = `SELECT g.*, u.display_name AS owner_display_name
               FROM garments g
               LEFT JOIN users u ON u.id = g.owner_user_id
               WHERE ${inSpec.clause}`;
    const params = [...inSpec.params];

    if (category && category !== 'all') {
      sql += ' AND g.category = ?';
      params.push(String(category));
    }
    if (q && String(q).trim()) {
      sql += ' AND (g.name LIKE ? OR g.brand LIKE ? OR g.color_name LIKE ? OR g.notes LIKE ?)';
      const like = `%${String(q).trim()}%`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY g.is_favorite DESC, g.id DESC';

    const rawRows = (await db.prepare(sql).all(...params)).map(parseGarmentRow);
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
      wishlistGarments = (
        await db
          .prepare(
            `SELECT g.*, u.display_name AS owner_display_name
             FROM garments g
             LEFT JOIN users u ON u.id = g.owner_user_id
             WHERE g.closet_owner = ?
             ORDER BY g.is_favorite DESC, g.id DESC`
          )
          .all(wishKey)
      ).map(parseGarmentRow);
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

    if (!isBuiltInSeedCloset && !explicitSeed) {
      const rows = (
        await db
          .prepare('SELECT * FROM garments WHERE closet_owner = ? ORDER BY is_favorite DESC, id DESC')
          .all(targetCloset)
      ).map(parseGarmentRow);
      return res.json({
        ok: true,
        inserted: 0,
        insertedCount: 0,
        skippedPersonalCloset: true,
        garments: rows,
      });
    }

    const insertedCount =
      (await ensureNewSubcategoryMaterialSeeds(targetCloset)) +
      (await ensureLuxuryStreetSeeds(targetCloset)) +
      (await ensureUnderwearAndSocksSeeds(targetCloset)) +
      (isBuiltInSeedCloset ? await ensureCyberDemoLookSeeds(targetCloset) : 0);
    const rows = (
      await db
        .prepare('SELECT * FROM garments WHERE closet_owner = ? ORDER BY is_favorite DESC, id DESC')
        .all(targetCloset)
    ).map(parseGarmentRow);
    res.json({ ok: true, inserted: insertedCount, insertedCount, garments: rows });
  });

  router.post(
    '/garments',
    requireStrictUserAuth,
    requirePermission('closet:write'),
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
    const {
      closet_owner = req.user.defaultCloset,
      name,
      category = 'top',
      subcategory,
      color_name = '블랙',
      color_hex = '#1D1D1F',
      seasons = ['봄', '가을'],
      min_temp = 8,
      max_temp = 20,
      water_resistant = false,
      formality = 'smart',
      brand = '',
      size = '',
      price = 0,
      wear_count = 0,
      status = 'active',
      fabric = 'cotton',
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
      uploadSource = '',
      custom_rune_note = '',
      notes = '',
      memo,
    } = req.body || {};

    const normalizedUploadSource = String(uploadSource || '').trim().toLowerCase();
    if (normalizedUploadSource === 'gallery') {
      return res.status(403).json({
        ok: false,
        code: 'GALLERY_UPLOAD_FORBIDDEN',
        error: '갤러리 업로드는 지원하지 않습니다. 라이브 카메라로 실물을 촬영하거나 공식 상품 링크로 등록해 주세요.',
      });
    }

    const trimmedProofToken = String(captureProofToken || '').trim();
    let possessionVerified = 0;
    let possessionProofId = null;
    let possessionVerifiedAt = null;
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
      });
      if (!proof.ok) {
        return res.status(proof.status || 422).json(proof);
      }
      possessionVerified = 1;
      possessionProofId = proof.challengeId;
      possessionVerifiedAt = new Date().toISOString();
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
        officialAuthData = buildAuthoritativeOfficialGarmentData(resolvedSnap, size);
      } catch (err) {
        return res.status(Number(err?.status) || 400).json({
          error: err?.message || '사이즈를 선택해 주세요.',
        });
      }
    }

    const explicitSaveTarget = String(req.body?.save_target || '').trim().toLowerCase();
    // New official acquisitions default to the user's private wishlist closet ('사고 싶은 옷'),
    // unless the user explicitly selects save_target='closet' to save directly to their owned closet.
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
    const finalOfficialLocked = officialAuthData ? 1 : 0;
    const finalBarcode = officialAuthData ? officialAuthData.barcode : '';
    const finalOfficialMeasurementsJson = officialAuthData
      ? officialAuthData.official_measurements_json
      : '{}';
    const finalPrice =
      officialAuthData && (!price || Number(price) <= 0) ? officialAuthData.price : price;
    const finalPurchaseStore =
      officialAuthData && !String(purchase_store || '').trim()
        ? officialAuthData.purchase_store
        : purchase_store;

    const resolvedWishlistUrl = sanitizeSafeHttpsUrl(
      wishlist_url || (officialAuthData ? officialAuthData.official_source_url : '')
    );
    const resolvedWishlistPriority = normalizeWishlistPriority(wishlist_priority, 'medium');
    const resolvedStatus = targetIsWishlist ? 'wishlist' : String(status || 'active').trim();

    if (!finalName || !String(finalName).trim()) {
      return res.status(400).json({ error: '옷 이름을 입력해 주세요.' });
    }

    const defaultSubMap = {
      top: 'knit',
      bottom: 'slacks',
      outer: 'coat',
      shoes: 'sneakers',
      accessory: 'bag',
      jewelry: 'necklace',
    };
    const resolvedCategory = String(finalCategoryInput || 'top').trim();
    const resolvedSubcategory = String(
      finalSubcategoryInput || defaultSubMap[resolvedCategory] || 'knit'
    ).trim();
    const resolvedNotes = String(memo !== undefined ? memo : notes || '')
      .trim()
      .slice(0, 500);

    const fallbackSeed = getStudioSeedImageForGarment(resolvedCategory, resolvedSubcategory);
    const frontSourceInput = officialAuthData
      ? officialAuthData.front_image_data || ''
      : image_data || image_url;
    const uploadRes = await saveDataUrlImage(frontSourceInput, targetCloset, fallbackSeed);
    if (!uploadRes.ok) {
      return res.status(uploadRes.status).json({ error: uploadRes.error });
    }
    const savedUrl = uploadRes.url;

    let savedBackUrl = null;
    const backSourceInput = officialAuthData
      ? officialAuthData.back_image_data || ''
      : back_image_data || back_image_url;
    if (backSourceInput) {
      const backUploadRes = await saveDataUrlImage(backSourceInput, targetCloset, '');
      if (!backUploadRes.ok) {
        return res.status(backUploadRes.status).json({ error: backUploadRes.error });
      }
      savedBackUrl = backUploadRes.url || null;
    }

    let savedOriginalFrontUrl = null;
    if (!officialAuthData && (original_front_data || original_front_url)) {
      const origRes = await saveDataUrlImage(
        original_front_data || original_front_url,
        targetCloset,
        ''
      );
      if (origRes.ok && origRes.url) {
        savedOriginalFrontUrl = origRes.url;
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
    const cleanDetails = sanitizeGarmentDetailsInput(finalDetailsInput);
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
        price: Math.max(0, Number(finalPrice) || 0),
        wear_count: targetIsWishlist ? 0 : Math.max(0, Number(wear_count) || 0),
        possession_verified: possessionVerified,
        authenticity_status: 'none',
        custom_rune_note: cleanRuneNote,
      },
      existingClosetRows,
      { benchmarks }
    );

    const result = await db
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
          acquisition_type, official_locked, barcode, official_measurements_json,
          possession_verified, possession_proof_id, possession_verified_at, inventory_grade, custom_rune_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        targetCloset,
        String(finalName).trim().slice(0, 120),
        resolvedCategory,
        resolvedSubcategory,
        String(finalColorName).trim().slice(0, 32),
        String(finalColorHex).trim().slice(0, 16),
        JSON.stringify(Array.isArray(finalSeasons) ? finalSeasons : ['봄', '가을']),
        Number.isFinite(Number(finalMinTemp)) ? Number(finalMinTemp) : 8,
        Number.isFinite(Number(finalMaxTemp)) ? Number(finalMaxTemp) : 20,
        finalWaterResistant ? 1 : 0,
        String(finalFormality || 'smart').trim().slice(0, 24),
        String(finalBrand || '').trim().slice(0, 80),
        String(finalSize || '').trim().slice(0, 32),
        Math.max(0, Number(finalPrice) || 0),
        targetIsWishlist ? 0 : Math.max(0, Number(wear_count) || 0),
        resolvedStatus,
        savedUrl,
        resolvedNotes,
        String(finalFabric || 'cotton').trim().slice(0, 48),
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
        String(purchase_date || '').trim().slice(0, 20),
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
        possessionVerified,
        possessionProofId,
        possessionVerifiedAt,
        initialGrade.tier,
        cleanRuneNote
      );

    const created = await db
      .prepare(
        `SELECT g.*, u.display_name AS owner_display_name
         FROM garments g
         LEFT JOIN users u ON u.id = g.owner_user_id
         WHERE g.id = ?`
      )
      .get(result.lastInsertRowid);

    const xpAwards = [];
    if (!targetIsWishlist && Number(req.user?.id) > 0 && req.user?.role !== SITE_DEMO_ROLE_CODE) {
      try {
        xpAwards.push(
          await awardProgressionXp(db, {
            userId: req.user.id,
            actionType: 'garment_register',
            eventKey: `garment_register:${req.user.id}:${result.lastInsertRowid}`,
            meta: { garmentId: Number(result.lastInsertRowid) },
          })
        );
        if (possessionVerified === 1) {
          xpAwards.push(
            await awardProgressionXp(db, {
              userId: req.user.id,
              actionType: 'possession_verify',
              eventKey: `possession_verify:${req.user.id}:${result.lastInsertRowid}`,
              meta: { garmentId: Number(result.lastInsertRowid), source: 'live_camera_register' },
            })
          );
        }
      } catch {
        // Progression XP is non-blocking for garment persistence
      }
    }

    const parsedCreated = parseGarmentRow(created);
    res.status(201).json({
      garment: { ...parsedCreated, rarity: initialGrade },
      rarity: initialGrade,
      xpAwards,
    });
  });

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
    const nextStatus = body.status !== undefined ? String(body.status).trim() : existing.status;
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
    const nextMinTemp =
      body.min_temp !== undefined && Number.isFinite(Number(body.min_temp))
        ? Number(body.min_temp)
        : existing.min_temp;
    const nextMaxTemp =
      body.max_temp !== undefined && Number.isFinite(Number(body.max_temp))
        ? Number(body.max_temp)
        : existing.max_temp;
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

    await db
      .prepare(`
        UPDATE garments
        SET name = ?, category = ?, subcategory = ?, slot_key = ?, status = ?, is_favorite = ?,
            price = ?, brand = ?, size = ?, notes = ?, wear_count = ?,
            has_strap = ?, bag_carry_style = ?,
            color_name = ?, color_hex = ?, fabric = ?, seasons = ?, min_temp = ?, max_temp = ?,
            formality = ?, fit = ?, texture_feel = ?, material_composition = ?, thickness = ?,
            style_mood = ?, purchase_date = ?, purchase_store = ?, product_code = ?,
            care_tip = ?, fit_note = ?, garment_details_json = ?, official_source_url = ?,
            ownership_scope = ?, wishlist_url = ?, wishlist_priority = ?, custom_rune_note = ?
        WHERE id = ?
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
        id
      );

    const updated = await db
      .prepare(
        `SELECT g.*, u.display_name AS owner_display_name
         FROM garments g
         LEFT JOIN users u ON u.id = g.owner_user_id
         WHERE g.id = ?`
      )
      .get(id);
    res.json({ garment: parseGarmentRow(updated) });
  });

  router.post(
    '/garments/:id/wear',
    requireStrictUserAuth,
    requirePermission('closet:write'),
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
    await db
      .prepare(`
        UPDATE garments
        SET wear_count = wear_count + 1,
            last_worn_date = CASE
              WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
              ELSE last_worn_date
            END
        WHERE id = ?
      `)
      .run(todayStr, todayStr, id);

    const updated = await db.prepare('SELECT * FROM garments WHERE id = ?').get(id);
    res.json({ garment: parseGarmentRow(updated) });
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

    const imageUrl = existing.image_url;
    const backImageUrl = existing.back_image_url;
    const originalFrontUrl = existing.original_front_url;
    await db.prepare('DELETE FROM garments WHERE id = ?').run(id);
    await unlinkUploadIfUnreferenced(imageUrl);
    await unlinkUploadIfUnreferenced(backImageUrl);
    await unlinkUploadIfUnreferenced(originalFrontUrl);
    res.json({ ok: true });
  });

  // Offline Shopping Assistant (Supports both authenticated users AND read-only X-Demo-Mode: sample!)
  router.post('/shopping/analyze', async (req, res) => {
    const shopRate = checkRateLimit(
      `shopanalyze:${req.user?.id || req.ip || 'local'}`,
      MAX_SHOPPING_ANALYSES_PER_WINDOW
    );
    if (!shopRate.allowed) {
      return res.status(429).json({
        error: `중복 판독 요청이 너무 많습니다. ${shopRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: shopRate.retryAfterSec,
      });
    }
    const isSampleGuestMode = Boolean(
      req.isSampleGuest || req.isSampleDemo || req.headers['x-demo-mode'] === 'sample'
    );

    const requestedClosetRaw = isSampleGuestMode
      ? req.body?.closet_owner || 'sample'
      : req.body?.closet_owner || req.user?.defaultCloset;
    const rawCloset =
      !isSampleGuestMode && isWishlistClosetKey(requestedClosetRaw)
        ? req.user?.defaultCloset
        : requestedClosetRaw;

    const shouldPersistHistory = !isSampleGuestMode && req.body?.save_history !== false;
    const authz = resolveAuthorizedClosets(req, rawCloset, {
      mode: shouldPersistHistory ? 'write' : 'read',
    });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }

    const closetOwner = isSampleGuestMode ? 'sample' : authz.primaryCloset;
    if (isSampleGuestMode && rawCloset && String(rawCloset) !== 'sample') {
      return res.status(403).json({ error: '샘플 체험 모드에서는 샘플 옷장만 비교할 수 있습니다.' });
    }

    const {
      candidate_name = '매장 촬영 새 옷',
      category = 'top',
      subcategory = 'knit',
      color_name = '네이비',
      color_hex = '#1E273B',
      price = 0,
      image_data,
      image_url,
    } = req.body || {};

    const uploadRes = await saveDataUrlImage(
      image_data || image_url,
      closetOwner,
      '/seed/store-navy-sweater.jpg',
      { persistToDisk: shouldPersistHistory }
    );
    if (!uploadRes.ok) {
      return res.status(uploadRes.status).json({ error: uploadRes.error });
    }
    const savedUrl = uploadRes.url;

    const closetItems = (
      await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(closetOwner)
    ).map(parseGarmentRow);

    // Compare partner closet: demo husband/wife fallback OR real shared-closet co-members
    let partnerItems = [];
    if (closetOwner === 'husband' || closetOwner === 'wife') {
      const partnerClosetKey = closetOwner === 'husband' ? 'wife' : 'husband';
      partnerItems = (
        await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(partnerClosetKey)
      ).map(parseGarmentRow);
    } else if (req.user?.id) {
      const callerUid = Number(req.user.id);
      const partnerGarmentMap = new Map();

      // 1) Inside a shared closet, items owned by co-members count as partner items
      for (const item of closetItems) {
        if (
          item.owner_user_id !== null &&
          item.owner_user_id !== undefined &&
          Number(item.owner_user_id) > 0 &&
          Number(item.owner_user_id) !== callerUid
        ) {
          partnerGarmentMap.set(Number(item.id), item);
        }
      }

      // 2) Also check co-members' personal/shared closets linked via shared closet_members
      try {
        const partnerUserRows = await db
          .prepare(`
            SELECT DISTINCT cm2.user_id, u.default_closet
            FROM closet_members cm1
            JOIN closets c ON c.id = cm1.closet_id AND c.closet_type = 'shared'
            JOIN closet_members cm2 ON cm2.closet_id = cm1.closet_id AND cm2.user_id != cm1.user_id
            JOIN users u ON u.id = cm2.user_id
            WHERE cm1.user_id = ?
          `)
          .all(callerUid);

        const partnerClosetKeys = Array.from(
          new Set(
            partnerUserRows
              .map((r) => String(r.default_closet || '').trim())
              .filter((k) => k && k !== closetOwner && !isWishlistClosetKey(k))
          )
        );
        if (partnerClosetKeys.length > 0) {
          const pIn = buildClosetInClause(partnerClosetKeys, 'closet_owner');
          const pRows = await db
            .prepare(`SELECT * FROM garments WHERE ${pIn.clause}`)
            .all(...pIn.params);
          for (const row of pRows) {
            const parsed = parseGarmentRow(row);
            if (!partnerGarmentMap.has(Number(parsed.id))) {
              partnerGarmentMap.set(Number(parsed.id), parsed);
            }
          }
        }
      } catch {
        // Non-fatal if shared closet tables are unavailable in minimal DB setups
      }

      partnerItems = Array.from(partnerGarmentMap.values());
    }

    const analysis = analyzeShoppingCandidate(
      {
        name: candidate_name,
        category,
        subcategory,
        color_name,
        color_hex,
        price: Number(price) || 0,
      },
      closetItems,
      partnerItems
    );

    let checkId = null;
    if (shouldPersistHistory) {
      const insert = await db
        .prepare(`
          INSERT INTO shopping_checks (
            closet_owner, image_url, candidate_name, category, subcategory,
            color_name, color_hex, price, verdict, similar_count, max_similarity, decision
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'undecided')
        `)
        .run(
          closetOwner,
          savedUrl,
          String(candidate_name).trim().slice(0, 120),
          String(category).trim(),
          String(subcategory).trim(),
          String(color_name).trim(),
          String(color_hex).trim(),
          Math.max(0, Number(price) || 0),
          analysis.verdict,
          analysis.similarCount,
          analysis.maxSimilarity
        );
      checkId = insert.lastInsertRowid;
    }

    res.json({
      checkId,
      isSampleDemo: isSampleGuestMode,
      candidate: {
        closet_owner: closetOwner,
        candidate_name,
        category,
        subcategory,
        color_name,
        color_hex,
        price: Math.max(0, Number(price) || 0),
        image_url: savedUrl,
      },
      analysis,
    });
  });

  router.get('/shopping/history', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(`SELECT * FROM shopping_checks WHERE ${inSpec.clause} ORDER BY id DESC LIMIT 20`)
      .all(...inSpec.params);
    res.json({ history: rows });
  });

  router.post(
    '/shopping/decision',
    requireStrictUserAuth,
    requirePermission('shopping:write'),
    async (req, res) => {
    const { checkId, decision, addToCloset = false, brand = '' } = req.body || {};
    const check = await db.prepare('SELECT * FROM shopping_checks WHERE id = ?').get(Number(checkId));
    if (!check) return res.status(404).json({ error: '판독 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, check.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 쇼핑 판독 기록은 변경할 수 없습니다.' });
    }

    const safeDecision = String(decision || 'undecided').trim().slice(0, 32);

    const createdGarment = await db.transaction(async () => {
      await db.prepare('UPDATE shopping_checks SET decision = ? WHERE id = ?').run(
        safeDecision,
        check.id
      );

      if (!addToCloset) return null;

      const closetImageUrl =
        check.image_url === '/seed/store-terracotta-cardigan.jpg' ||
        check.image_url === '/seed/store-navy-sweater.jpg'
          ? getStudioSeedImageForGarment(check.category, check.subcategory)
          : check.image_url;

      const spec = resolveManifestSlotAndGlb(check.category, check.subcategory);
      const insert = await db
        .prepare(`
          INSERT INTO garments (
            closet_owner, name, category, subcategory, color_name, color_hex,
            seasons, min_temp, max_temp, water_resistant, formality,
            brand, price, wear_count, status, image_url, notes,
            fabric, slot_key, base_glb, physics_preset, custom_texture
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'smart', ?, ?, 0, 'active', ?, '오프라인 쇼핑 판독 후 구매 등록', 'cotton', ?, ?, ?, ?)
        `)
        .run(
          check.closet_owner,
          check.candidate_name,
          check.category,
          check.subcategory,
          check.color_name,
          check.color_hex,
          JSON.stringify(['봄', '가을']),
          8,
          20,
          String(brand || '').trim().slice(0, 80),
          check.price,
          closetImageUrl,
          spec.slotKey,
          spec.baseGlb,
          spec.physicsPreset,
          closetImageUrl.startsWith('/uploads/') ? 1 : 0
        );
      return parseGarmentRow(
        await db.prepare('SELECT * FROM garments WHERE id = ?').get(insert.lastInsertRowid)
      );
    });

    let xpAward = null;
    const normalizedDecision = safeDecision.toLowerCase();
    if (
      (normalizedDecision === 'passed' || normalizedDecision === 'skip') &&
      Number(req.user?.id) > 0 &&
      req.user?.role !== SITE_DEMO_ROLE_CODE
    ) {
      try {
        xpAward = await awardProgressionXp(db, {
          userId: req.user.id,
          actionType: 'impulse_defend',
          eventKey: `impulse_defend:${req.user.id}:${check.id}`,
          meta: { checkId: check.id, decision: normalizedDecision },
        });
      } catch {
        xpAward = null;
      }
    }

    res.json({ ok: true, createdGarment, xpAward });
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
    } = req.query;
    const resolvedDayTarget = String(day_target) === 'tomorrow' ? 'tomorrow' : 'today';
    const styleOptions = {
      look1Style: look1_style ? String(look1_style) : undefined,
      look2Style: look2_style ? String(look2_style) : undefined,
    };
    const closetOwner = authz.primaryCloset;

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

    const customCoords =
      lat !== undefined && lon !== undefined
        ? { lat: Number(lat), lon: Number(lon), label: location_label || '현재 위치' }
        : null;

    const weather = await fetchTomorrowWeather(
      String(city),
      String(scenario),
      customCoords,
      resolvedDayTarget
    );

    // Requirement 8.a: If a real user's personal closet is empty, do NOT silently inject seed items!
    if (garments.length === 0) {
      const emptyResult = buildWeatherRecommendations(weather, [], [], ownerUser, styleOptions);
      return res.json({
        ...emptyResult,
        isClosetEmpty: true,
        isSampleDemo: Boolean(req.isSampleDemo || closetOwner === 'sample'),
        recommendations: [],
      });
    }

    const recentLogs = await db
      .prepare(
        "SELECT * FROM wear_logs WHERE closet_owner = ? AND status = 'worn' ORDER BY worn_date DESC LIMIT 3"
      )
      .all(closetOwner);

    const result = buildWeatherRecommendations(weather, garments, recentLogs, ownerUser, styleOptions);
    res.json({
      ...result,
      isClosetEmpty: false,
      isSampleDemo: Boolean(req.isSampleDemo || closetOwner === 'sample'),
    });
  });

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
    const garmentMap = new Map(garmentRows.map((g) => [g.id, parseGarmentRow(g)]));

    const outfits = rows.map((o) => {
      const ids = safeParseJsonArray(o.item_ids, []).map(Number).filter(Boolean);
      const items = ids.map((id) => garmentMap.get(id)).filter(Boolean);
      return {
        ...o,
        includes_wishlist: Boolean(o.includes_wishlist || items.some((it) => it.is_wishlist)),
        item_ids: ids,
        items,
      };
    });

    res.json({ outfits });
  });

  router.post(
    '/outfits',
    requireStrictUserAuth,
    requirePermission('outfit:write'),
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

    const result = await db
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
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '코디를 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 코디는 삭제할 수 없습니다.' });
    }
    await db.prepare('DELETE FROM outfits WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Calendar / OOTD Wear Logs + Future Outfit Reservations (Requirement 7.a)
  router.get('/calendar', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(
        `SELECT * FROM wear_logs WHERE ${inSpec.clause} ORDER BY worn_date DESC, id DESC LIMIT 120`
      )
      .all(...inSpec.params);

    const realGarmentClosets = Array.from(
      new Set([
        ...authz.closets.filter((c) => !isWishlistClosetKey(c)),
        ...(req.userClosetAuth?.realClosets || []),
      ])
    );
    const garmentInSpec = buildClosetInClause(realGarmentClosets, 'closet_owner');
    const garmentRows = await db
      .prepare(`SELECT * FROM garments WHERE ${garmentInSpec.clause}`)
      .all(...garmentInSpec.params);
    const garmentMap = new Map(garmentRows.map((g) => [g.id, parseGarmentRow(g)]));

    const logs = rows.map((log) => {
      const ids = safeParseJsonArray(log.item_ids, []).map(Number).filter(Boolean);
      return {
        ...log,
        status: log.status || 'worn',
        item_ids: ids,
        items: ids.map((id) => garmentMap.get(id)).filter(Boolean),
      };
    });

    res.json({ logs });
  });

  router.get('/calendar/ics', async (req, res) => {
    const requestedCloset = req.query.closet ?? req.query.owner;
    const authz = resolveAuthorizedClosets(req, requestedCloset, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(`SELECT * FROM wear_logs WHERE ${inSpec.clause} ORDER BY worn_date DESC LIMIT 90`)
      .all(...inSpec.params);

    const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//A inventory//OOTD Calendar//KO',
      'CALSCALE:GREGORIAN',
    ];
    for (const r of rows) {
      const dt = String(r.worn_date || '').replace(/-/g, '');
      if (!/^\d{8}$/.test(dt)) continue;
      const rawSummary =
        r.status === 'planned' ? `[예약 코디] ${r.note || 'OOTD'}` : `[OOTD] ${r.note || '착용 기록'}`;
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:ainventory-ootd-${Number(r.id)}@ainventory.app`);
      lines.push(`DTSTAMP:${dtStamp}`);
      lines.push(`DTSTART;VALUE=DATE:${dt}`);
      lines.push(`SUMMARY:${escapeIcsText(rawSummary)}`);
      if (r.weather_summary) {
        lines.push(`DESCRIPTION:${escapeIcsText(r.weather_summary)}`);
      }
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.send(lines.join('\r\n'));
  });

  router.post(
    '/calendar',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    async (req, res) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const {
      closet_owner = req.body?.owner || req.user.defaultCloset,
      worn_date = todayStr,
      outfit_id = null,
      item_ids = [],
      weather_summary = '',
      temp_c = null,
      note = '',
      status,
    } = req.body || {};

    const authz = resolveAuthorizedClosets(req, closet_owner, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    if (isWishlistClosetKey(authz.primaryCloset)) {
      return res.status(400).json({ error: '사고 싶은 옷은 착용 캘린더에 기록할 수 없습니다.' });
    }
    const targetCloset = authz.primaryCloset;

    let validOutfitId = null;
    let resolvedIds = Array.isArray(item_ids)
      ? item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
      : [];

    if (outfit_id) {
      const outfitRow = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(Number(outfit_id));
      if (!outfitRow) {
        return res.status(404).json({ error: '선택한 코디를 찾을 수 없습니다.' });
      }
      if (!canWriteClosetOwner(req, outfitRow.closet_owner)) {
        return res.status(403).json({ error: '다른 사용자의 코디는 연결할 수 없습니다.' });
      }
      validOutfitId = Number(outfit_id);
      if (resolvedIds.length === 0) {
        resolvedIds = safeParseJsonArray(outfitRow.item_ids, [])
          .map(Number)
          .filter((n) => Number.isFinite(n) && n > 0);
      }
    }

    // Filter item_ids to caller's authorized REAL garments (personal + shared, excluding wishlist)
    if (resolvedIds.length > 0) {
      const allowedRealClosets = Array.from(
        new Set([targetCloset, ...(req.userClosetAuth?.realClosets || [])])
      ).filter((c) => !isWishlistClosetKey(c));
      const realInSpec = buildClosetInClause(allowedRealClosets, 'closet_owner');
      const ownedRows = await db
        .prepare(`SELECT id FROM garments WHERE ${realInSpec.clause}`)
        .all(...realInSpec.params);
      const ownedGarments = new Set(ownedRows.map((r) => Number(r.id)));
      resolvedIds = resolvedIds.filter((gid) => ownedGarments.has(gid));
    }

    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(worn_date)) ? String(worn_date) : todayStr;
    const resolvedStatus =
      status === 'planned' || status === 'worn'
        ? status
        : cleanDate > todayStr
          ? 'planned'
          : 'worn';

    const insertedId = await db.transaction(async () => {
      const insert = await db
        .prepare(`
          INSERT INTO wear_logs (closet_owner, worn_date, outfit_id, item_ids, weather_summary, temp_c, note, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          targetCloset,
          cleanDate,
          validOutfitId,
          JSON.stringify(resolvedIds),
          String(weather_summary || '').slice(0, 120),
          temp_c !== null && temp_c !== undefined && temp_c !== '' ? Number(temp_c) : null,
          String(note || '').trim().slice(0, 500),
          resolvedStatus
        );

      if (resolvedStatus === 'worn') {
        if (resolvedIds.length > 0) {
          const updateGarment = db.prepare(`
            UPDATE garments
            SET wear_count = wear_count + 1,
                last_worn_date = CASE
                  WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
                  ELSE last_worn_date
                END
            WHERE id = ? AND closet_owner = ?
          `);
          for (const gid of resolvedIds) {
            await updateGarment.run(cleanDate, cleanDate, gid, targetCloset);
          }
        }

        if (validOutfitId) {
          await db
            .prepare(`
              UPDATE outfits
              SET wear_count = wear_count + 1,
                  last_worn_date = CASE
                    WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
                    ELSE last_worn_date
                  END
              WHERE id = ? AND closet_owner = ?
            `)
            .run(cleanDate, cleanDate, validOutfitId, targetCloset);
        }
      }

      return insert.lastInsertRowid;
    });

    let xpAward = null;
    if (
      resolvedStatus === 'worn' &&
      Number(req.user?.id) > 0 &&
      req.user?.role !== SITE_DEMO_ROLE_CODE
    ) {
      try {
        xpAward = await awardProgressionXp(db, {
          userId: req.user.id,
          actionType: 'wear_log',
          eventKey: `wear_log:${req.user.id}:${cleanDate}:${insertedId}`,
          meta: { wearLogId: Number(insertedId), wornDate: cleanDate },
        });
      } catch {
        xpAward = null;
      }
    }

    res.status(201).json({ ok: true, id: insertedId, status: resolvedStatus, xpAward });
  });

  router.patch(
    '/calendar/:id',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 수정할 수 없습니다.' });
    }

    const body = req.body || {};
    const nextStatus =
      body.status === 'planned' || body.status === 'worn' ? body.status : existing.status || 'worn';
    const nextDate =
      body.worn_date !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(String(body.worn_date))
        ? String(body.worn_date)
        : existing.worn_date;
    const nextWeather =
      body.weather_summary !== undefined
        ? String(body.weather_summary || '').slice(0, 120)
        : existing.weather_summary || '';
    const nextTemp =
      body.temp_c !== undefined
        ? body.temp_c !== null && body.temp_c !== ''
          ? Number(body.temp_c)
          : null
        : existing.temp_c;
    const nextNote =
      body.note !== undefined ? String(body.note || '').trim().slice(0, 500) : existing.note || '';

    let nextOutfitId = existing.outfit_id ? Number(existing.outfit_id) : null;
    if (body.outfit_id !== undefined) {
      if (body.outfit_id === null || body.outfit_id === '') {
        nextOutfitId = null;
      } else {
        const outfitRow = await db.prepare('SELECT * FROM outfits WHERE id = ?').get(Number(body.outfit_id));
        if (!outfitRow) return res.status(404).json({ error: '선택한 코디를 찾을 수 없습니다.' });
        if (!canWriteClosetOwner(req, outfitRow.closet_owner)) {
          return res.status(403).json({ error: '다른 사용자의 코디는 연결할 수 없습니다.' });
        }
        nextOutfitId = Number(body.outfit_id);
      }
    }

    const prevItemIds = safeParseJsonArray(existing.item_ids, [])
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);
    let nextItemIds = prevItemIds;
    if (Array.isArray(body.item_ids)) {
      const candidateIds = body.item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0);
      if (candidateIds.length > 0) {
        const allowedRealClosets = Array.from(
          new Set([existing.closet_owner, ...(req.userClosetAuth?.realClosets || [])])
        ).filter((c) => !isWishlistClosetKey(c));
        const realInSpec = buildClosetInClause(allowedRealClosets, 'closet_owner');
        const ownedRows = await db
          .prepare(`SELECT id FROM garments WHERE ${realInSpec.clause}`)
          .all(...realInSpec.params);
        const ownedGarments = new Set(ownedRows.map((r) => Number(r.id)));
        nextItemIds = candidateIds.filter((gid) => ownedGarments.has(gid));
      } else {
        nextItemIds = [];
      }
    }

    const updatedLog = await db.transaction(async () => {
      const incGarment = db.prepare(`
        UPDATE garments
        SET wear_count = wear_count + 1,
            last_worn_date = CASE
              WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
              ELSE last_worn_date
            END
        WHERE id = ? AND closet_owner = ?
      `);
      const decGarment = db.prepare(`
        UPDATE garments
        SET wear_count = CASE WHEN wear_count > 0 THEN wear_count - 1 ELSE 0 END
        WHERE id = ? AND closet_owner = ?
      `);

      const wasWorn = existing.status === 'worn';
      const willBeWorn = nextStatus === 'worn';

      if (!wasWorn && willBeWorn) {
        for (const gid of nextItemIds) {
          await incGarment.run(nextDate, nextDate, gid, existing.closet_owner);
        }
        if (nextOutfitId) {
          await db
            .prepare(`
              UPDATE outfits
              SET wear_count = wear_count + 1,
                  last_worn_date = CASE
                    WHEN last_worn_date IS NULL OR last_worn_date < ? THEN ?
                    ELSE last_worn_date
                  END
              WHERE id = ? AND closet_owner = ?
            `)
            .run(nextDate, nextDate, nextOutfitId, existing.closet_owner);
        }
      } else if (wasWorn && !willBeWorn) {
        for (const gid of prevItemIds) {
          await decGarment.run(gid, existing.closet_owner);
        }
        if (existing.outfit_id) {
          await db
            .prepare(`
              UPDATE outfits
              SET wear_count = CASE WHEN wear_count > 0 THEN wear_count - 1 ELSE 0 END
              WHERE id = ? AND closet_owner = ?
            `)
            .run(Number(existing.outfit_id), existing.closet_owner);
        }
      } else if (wasWorn && willBeWorn) {
        const prevSet = new Set(prevItemIds);
        const nextSet = new Set(nextItemIds);
        for (const gid of nextSet) {
          if (!prevSet.has(gid)) {
            await incGarment.run(nextDate, nextDate, gid, existing.closet_owner);
          }
        }
        for (const gid of prevSet) {
          if (!nextSet.has(gid)) {
            await decGarment.run(gid, existing.closet_owner);
          }
        }
      }

      await db
        .prepare(`
          UPDATE wear_logs
          SET worn_date = ?,
              outfit_id = ?,
              item_ids = ?,
              weather_summary = ?,
              temp_c = ?,
              note = ?,
              status = ?
          WHERE id = ?
        `)
        .run(
          nextDate,
          nextOutfitId,
          JSON.stringify(nextItemIds),
          nextWeather,
          Number.isFinite(nextTemp) ? nextTemp : null,
          nextNote,
          nextStatus,
          id
        );

      const rawUpdated = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
      if (!rawUpdated) return null;
      let parsedItemIds = [];
      try {
        const parsed = JSON.parse(rawUpdated.item_ids || '[]');
        if (Array.isArray(parsed)) parsedItemIds = parsed;
      } catch {
        parsedItemIds = [];
      }
      return { ...rawUpdated, item_ids: parsedItemIds };
    });

    res.json({ ok: true, id, status: nextStatus, log: updatedLog });
  });

  router.delete(
    '/calendar/:id',
    requireStrictUserAuth,
    requirePermission('calendar:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM wear_logs WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '일정 기록을 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 일정 기록은 삭제할 수 없습니다.' });
    }
    await db.prepare('DELETE FROM wear_logs WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // Trip Packing Lists CRUD (Requirement 7.a)
  router.get('/packing-lists', async (req, res) => {
    const authz = resolveAuthorizedClosets(req, req.query.closet, { mode: 'read' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const inSpec = buildClosetInClause(authz.closets, 'closet_owner');
    const rows = await db
      .prepare(`SELECT * FROM packing_lists WHERE ${inSpec.clause} ORDER BY id DESC LIMIT 30`)
      .all(...inSpec.params);

    const lists = rows.map((r) => ({
      ...r,
      items: safeParseJsonArray(r.items_json, []),
    }));
    res.json({ lists });
  });

  router.post(
    '/packing-lists',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    async (req, res) => {
    const {
      closet_owner = req.user.defaultCloset,
      title = '',
      destination = '도쿄',
      start_date = new Date().toISOString().slice(0, 10),
      end_date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
      climate = 'mild',
      items,
    } = req.body || {};

    const authz = resolveAuthorizedClosets(req, closet_owner, { mode: 'write' });
    if (!authz.ok) {
      return res.status(authz.status).json({ error: authz.error });
    }
    const targetCloset = authz.primaryCloset;

    let finalItems = Array.isArray(items) ? items : null;
    if (!finalItems) {
      const garments = (
        await db.prepare('SELECT * FROM garments WHERE closet_owner = ?').all(targetCloset)
      ).map(parseGarmentRow);
      finalItems = buildTripPackingList({
        destination,
        startDate: start_date,
        endDate: end_date,
        climate,
        garments,
      }).items;
    }

    const cleanTitle = String(title || `${destination} 패킹 리스트`).trim().slice(0, 120);
    const r = await db
      .prepare(`
        INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        targetCloset,
        cleanTitle,
        String(destination).trim().slice(0, 80),
        String(start_date).slice(0, 10),
        String(end_date).slice(0, 10),
        String(climate || 'mild').slice(0, 24),
        JSON.stringify(finalItems)
      );

    const created = await db.prepare('SELECT * FROM packing_lists WHERE id = ?').get(r.lastInsertRowid);
    res.status(201).json({
      list: {
        ...created,
        items: finalItems,
      },
    });
  });

  router.patch(
    '/packing-lists/:id',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM packing_lists WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '패킹 리스트를 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 패킹 리스트는 수정할 수 없습니다.' });
    }

    let items = safeParseJsonArray(existing.items_json, []);

    if (Array.isArray(req.body?.items)) {
      items = req.body.items;
    } else if (req.body?.toggleKey) {
      items = items.map((it) =>
        it.key === req.body.toggleKey ? { ...it, checked: !it.checked } : it
      );
    }

    await db
      .prepare('UPDATE packing_lists SET items_json = ? WHERE id = ?')
      .run(JSON.stringify(items), id);
    res.json({ ok: true, items });
  });

  router.delete(
    '/packing-lists/:id',
    requireStrictUserAuth,
    requirePermission('packing:write'),
    async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.prepare('SELECT * FROM packing_lists WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: '패킹 리스트를 찾을 수 없습니다.' });
    if (!canWriteClosetOwner(req, existing.closet_owner)) {
      return res.status(403).json({ error: '다른 사용자의 패킹 리스트는 삭제할 수 없습니다.' });
    }
    await db.prepare('DELETE FROM packing_lists WHERE id = ?').run(id);
    res.json({ ok: true });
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

    res.json({
      totalItems,
      totalValue,
      totalWears,
      avgCpw,
      utilizationRate:
        totalItems > 0
          ? Math.round((garments.filter((g) => g.wear_count >= 3).length / totalItems) * 100)
          : 0,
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
