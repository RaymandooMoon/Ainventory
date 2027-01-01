/**
 * server/garmentMediaHelpers.js
 * ---------------------------------------------------------------------------
 * Pure media upload validation/persistence/cleanup helpers, ICS text escaping,
 * JSON parsers, garment detail sanitization, and garment row hydration.
 *
 * Autonomous runner policy: BLOCKED (^server/(...|garmentMediaHelpers).js$).
 */
import crypto from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import db, { storage } from './db.js';
import { findReadableUploadRow } from './uploadAccess.js';
import { sanitizeCareLabelText } from '../src/shared/careLabelText.js';
import { costPerWear } from '../src/shared/costPerWear.js';
import {
  getStudioSeedImageForGarment,
  inferBagCarrySpec,
  resolveManifestSlotAndGlb,
} from '../src/shared/garmentTaxonomy.js';
import { SEASONAL_120_BY_IMAGE_URL } from '../src/shared/seasonal120Catalog.js';
import {
  isWishlistClosetKey,
  normalizeOwnershipScope,
  normalizeWishlistPriority,
} from './closetService.js';
import {
  normalizeAcquisitionType,
  normalizeOfficialMeasurementsPayload,
} from '../src/shared/garmentAcquisition.js';
import {
  evaluateAuthenticityEditState,
  normalizeCertifiedImageUrl,
} from '../src/shared/authenticityEditStatus.js';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_DETAIL_STRING_KEYS = [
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
const ALLOWED_SIZE_SYSTEMS = new Set([
  'inch',
  'kr_women',
  'alpha',
  'kr_numeric',
  'shoe_mm',
  'custom',
]);

export function escapeIcsText(raw) {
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

export function safeParseJsonObject(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function detectImageMagicExt(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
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
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function sanitizeOwnerPrefix(ownerPrefix) {
  return (
    String(ownerPrefix || 'closet')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 40) || 'closet'
  );
}

export function validateAndDecodeDataUrl(dataUrl) {
  const match = String(dataUrl).match(
    /^data:image\/(webp|png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i
  );
  if (!match) {
    return { ok: false, status: 400, error: '지원하지 않는 이미지 데이터 형식입니다.' };
  }
  const rawDeclared = match[1].toLowerCase();
  const declaredExt = rawDeclared === 'jpeg' ? 'jpg' : rawDeclared;
  const b64 = match[2].replace(/\s+/g, '');
  if (!b64) {
    return { ok: false, status: 400, error: '지원하지 않는 이미지 데이터 형식입니다.' };
  }
  if (b64.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 16) {
    return { ok: false, status: 413, error: '업로드 이미지는 최대 5MB 이하만 허용됩니다.' };
  }
  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length === 0) {
    return { ok: false, status: 400, error: '지원하지 않는 이미지 데이터 형식입니다.' };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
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
  if (magicExt !== declaredExt) {
    return {
      ok: false,
      status: 400,
      error: '선언된 이미지 형식과 실제 파일 내용이 일치하지 않습니다.',
    };
  }
  return { ok: true, buffer, ext: magicExt };
}

function resolveSeedImageUrl(trimmed, fallbackUrl) {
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

async function resolveOwnedUploadUrl(trimmed, ownerPrefix) {
  const base = path.basename(trimmed);
  if (trimmed !== `/uploads/${base}` || !/^[a-zA-Z0-9_.-]+\.(jpg|png|webp)$/.test(base)) {
    return { ok: false, status: 400, error: '유효하지 않은 업로드 경로입니다.' };
  }
  if (!(await findReadableUploadRow(db, [String(ownerPrefix || '')], trimmed))) {
    return { ok: false, status: 403, error: '다른 사용자의 업로드 이미지를 참조할 수 없습니다.' };
  }
  return { ok: true, url: trimmed };
}

const MAX_IMAGE_PIXELS = 50_000_000;
const MAX_IMAGE_SIDE = 16_384;
const MAX_LABEL_CHARS = 120000;

async function encodeUpload(url, inlineLabel = false) {
  const input = validateAndDecodeDataUrl(url);
  if (!input.ok) return input;
  const tooLarge = { ok: false, status: 413, error: '이미지 크기가 허용 범위를 초과했습니다.' };
  const invalid = { ok: false, status: 400, error: '유효하지 않은 이미지입니다.' };
  try {
    const image = sharp(input.buffer, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' });
    const { format, width, height, pages } = await image.metadata();
    if (format !== (input.ext === 'jpg' ? 'jpeg' : input.ext) || pages > 1) return invalid;
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) return tooLarge;

    // Sharp strips metadata by default. Apply orientation before discarding EXIF.
    const prefix = `data:image/${format};base64,`;
    const attempts = [{ quality: 90, side: 0 }];
    if (inlineLabel) {
      if (format !== 'png') attempts.push({ quality: 78, side: 960 }, { quality: 62, side: 640 });
      attempts.push({ quality: 60, side: 360 }, { quality: 75, side: 144 });
    }
    for (const { quality, side } of attempts) {
      // Start from the validated source each time to avoid cumulative compression.
      const output = image.clone().autoOrient();
      if (side) output.resize(side, side, { fit: 'inside', withoutEnlargement: true });
      if (format === 'jpeg') output.jpeg({ quality });
      else if (format === 'webp') output.webp({ quality });
      else output.png();
      const buffer = await output.toBuffer();
      if (inlineLabel && prefix.length + 4 * Math.ceil(buffer.length / 3) > MAX_LABEL_CHARS) continue;
      if (buffer.length > MAX_UPLOAD_BYTES) return tooLarge;
      return { ok: true, buffer, ext: input.ext };
    }
    return tooLarge;
  } catch (err) {
    return /pixel limit/i.test(err.message) ? tooLarge : invalid;
  }
}

// Only process incoming fields, before merging a partial edit with stored details.
export async function prepareGarmentDetails(raw) {
  const details = safeParseJsonObject(raw);
  const profile = details.care_profile;
  const url = profile?.careLabelImageUrl;
  if (typeof url !== 'string' || !/^data:/i.test(url.trimStart())) return { ok: true, details };
  const tooLarge = { ok: false, status: 413, error: '세탁 라벨 이미지가 너무 큽니다.' };
  if (url.length > MAX_LABEL_CHARS) return tooLarge;
  const encoded = await encodeUpload(url.trim(), true);
  if (!encoded.ok) return encoded;
  const type = encoded.ext === 'jpg' ? 'jpeg' : encoded.ext;
  const careLabelImageUrl = `data:image/${type};base64,${encoded.buffer.toString('base64')}`;
  if (careLabelImageUrl.length > MAX_LABEL_CHARS) return tooLarge;
  return { ok: true, details: { ...details, care_profile: { ...profile, careLabelImageUrl } } };
}

async function persistDataUrlUpload(
  trimmed,
  safeOwner,
  fallbackUrl,
  persistToDisk,
  includeSha256 = false
) {
  const decoded = await encodeUpload(trimmed);
  if (!decoded.ok) return decoded;
  const sha256 = includeSha256
    ? crypto.createHash('sha256').update(decoded.buffer).digest('hex')
    : undefined;
  if (!persistToDisk) {
    return includeSha256 ? { ok: true, url: fallbackUrl, sha256 } : { ok: true, url: fallbackUrl };
  }

  const filename = `${safeOwner}-${crypto.randomUUID()}.${decoded.ext}`;
  const contentType =
    decoded.ext === 'webp' ? 'image/webp' : decoded.ext === 'png' ? 'image/png' : 'image/jpeg';
  try {
    const stored = await storage.putUpload(filename, decoded.buffer, contentType);
    return includeSha256 ? { ok: true, url: stored.url, sha256 } : { ok: true, url: stored.url };
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/invalid upload filename/i.test(msg)) {
      return { ok: false, status: 400, error: '유효하지 않은 업로드 파일명입니다.' };
    }
    console.error('[Uploads] Failed to persist upload:', msg);
    return { ok: false, status: 500, error: '이미지 저장 중 서버 오류가 발생했습니다.' };
  }
}

export async function saveDataUrlImage(
  dataUrl,
  ownerPrefix,
  fallbackUrl = '/seed/cream-knit.jpg',
  options = {}
) {
  const { persistToDisk = true, includeSha256 = false } = options;
  if (!dataUrl || typeof dataUrl !== 'string') return { ok: true, url: fallbackUrl };

  const trimmed = dataUrl.trim();
  if (!trimmed) return { ok: true, url: fallbackUrl };
  if (trimmed.startsWith('/seed/')) return resolveSeedImageUrl(trimmed, fallbackUrl);

  const safeOwner = sanitizeOwnerPrefix(ownerPrefix);
  if (trimmed.startsWith('/uploads/')) return resolveOwnedUploadUrl(trimmed, ownerPrefix);
  if (trimmed.startsWith('data:')) {
    return persistDataUrlUpload(trimmed, safeOwner, fallbackUrl, persistToDisk, includeSha256);
  }
  return { ok: false, status: 400, error: '지원하지 않는 이미지 주소 형식입니다.' };
}

/**
 * Computes lowercase SHA-256 hex digest of a stored `/uploads/<filename>` asset.
 * Returns null for non-upload URLs, invalid filenames, missing assets, or errors.
 *
 * @param {unknown} imageUrl
 * @returns {Promise<string | null>}
 */
export async function readUploadSha256(imageUrl) {
  const normalizedUrl = normalizeCertifiedImageUrl(imageUrl);
  if (!normalizedUrl || !normalizedUrl.startsWith('/uploads/')) return null;
  const safeBase = path.basename(normalizedUrl);
  if (normalizedUrl !== `/uploads/${safeBase}`) return null;
  try {
    const stored = await storage.readUploadBuffer(safeBase);
    if (!stored?.buffer || stored.buffer.length === 0) return null;
    return crypto.createHash('sha256').update(stored.buffer).digest('hex');
  } catch {
    return null;
  }
}

export async function unlinkUploadIfUnreferenced(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string' || !imageUrl.startsWith('/uploads/')) return;
  const safeBase = path.basename(imageUrl);
  if (imageUrl !== `/uploads/${safeBase}`) return;

  const stillReferencedByGarment = await db
    .prepare(
      'SELECT 1 FROM garments WHERE image_url = ? OR back_image_url = ? OR original_front_url = ? OR receipt_image_url = ? LIMIT 1'
    )
    .get(imageUrl, imageUrl, imageUrl, imageUrl);
  if (stillReferencedByGarment) return;

  const stillReferencedByCheck = await db
    .prepare('SELECT 1 FROM shopping_checks WHERE image_url = ? AND picture_released = 0 LIMIT 1')
    .get(imageUrl);
  if (stillReferencedByCheck) return;

  try {
    await storage.deleteUpload(safeBase);
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      console.warn(
        '[Uploads] Failed to unlink orphaned upload:',
        safeBase,
        err?.code || err?.message || err
      );
    }
  }
}

function sanitizeCareProfileInput(cp) {
  const safeCareLabelUrl =
    typeof cp.careLabelImageUrl === 'string' &&
    cp.careLabelImageUrl.length <= MAX_LABEL_CHARS &&
    (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(cp.careLabelImageUrl) ||
      /^\/uploads\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/i.test(cp.careLabelImageUrl))
      ? cp.careLabelImageUrl
      : null;
  const normalizedSource = cp.source ? String(cp.source).trim().slice(0, 32) : '';
  const normalizedAnalysisSource = String(cp.analysisSource || cp.analysis_source || '').trim();
  return {
    ...(cp.washMethod ? { washMethod: String(cp.washMethod).trim().slice(0, 32) } : {}),
    ...([0, 30, 40, 60, '0', '30', '40', '60'].includes(cp.waterTempC)
      ? { waterTempC: Number(cp.waterTempC) } : {}),
    ...(cp.tumbleDry ? { tumbleDry: String(cp.tumbleDry).trim().slice(0, 32) } : {}),
    ...(cp.bleach ? { bleach: String(cp.bleach).trim().slice(0, 32) } : {}),
    ...(cp.iron ? { iron: String(cp.iron).trim().slice(0, 32) } : {}),
    ...(cp.colorBleedRisk ? { colorBleedRisk: String(cp.colorBleedRisk).trim().slice(0, 24) } : {}),
    ...(cp.colorGroup ? { colorGroup: String(cp.colorGroup).trim().slice(0, 24) } : {}),
    ...(typeof cp.needsLaundryNet === 'boolean' ? { needsLaundryNet: cp.needsLaundryNet } : {}),
    ...(normalizedSource ? { source: normalizedSource } : {}),
    ...(normalizedSource === 'mixed' &&
    (normalizedAnalysisSource === 'care_label_scan' || normalizedAnalysisSource === 'inferred')
      ? { analysisSource: normalizedAnalysisSource }
      : {}),
    ...(safeCareLabelUrl ? { careLabelImageUrl: safeCareLabelUrl } : {}),
  };
}

export function sanitizeGarmentDetailsInput(raw) {
  const obj = safeParseJsonObject(raw);
  const clean = {};
  for (const key of ALLOWED_DETAIL_STRING_KEYS) {
    if (obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim()) {
      clean[key] = String(obj[key]).trim().slice(0, 120);
    }
  }
  if (typeof obj.belt_compatible === 'boolean') clean.belt_compatible = obj.belt_compatible;
  if (typeof obj.size_system === 'string' && ALLOWED_SIZE_SYSTEMS.has(obj.size_system.trim())) {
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
  const cp = obj.care_profile;
  const rawLabelText = sanitizeCareLabelText(cp?.rawLabelText ?? obj.care_label_text, cp?.waterTempC);
  if (cp && typeof cp === 'object' && !Array.isArray(cp)) {
    clean.care_profile = sanitizeCareProfileInput(cp);
  }
  if (rawLabelText) {
    const profile = clean.care_profile ?? { source: 'care_label_scan' };
    if (profile.source !== 'user_edited') {
      for (const field of Object.keys(rawLabelText)) delete profile[field];
    }
    if (profile.source === 'inferred') profile.source = 'mixed';
    clean.care_profile = { ...profile, rawLabelText };
  }
  return clean;
}

export function sanitizeSafeHttpsUrl(raw) {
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

function resolveGarmentImageUrl(row) {
  const imageUrl = row.image_url;
  if (
    !imageUrl ||
    imageUrl.startsWith('data:image/svg+xml') ||
    imageUrl === '/seed/store-terracotta-cardigan.jpg'
  ) {
    return getStudioSeedImageForGarment(row.category, row.subcategory);
  }
  return imageUrl;
}

function buildSeasonalOverlay(imageUrl) {
  const seasonalMeta = SEASONAL_120_BY_IMAGE_URL[imageUrl] || null;
  if (!seasonalMeta) return {};
  return {
    name_en: seasonalMeta.name_en,
    primary_season: seasonalMeta.primary_season,
    sleeveLength: seasonalMeta.sleeveLength,
    hemLength: seasonalMeta.hemLength,
    shoeExposure: seasonalMeta.shoeExposure,
    layerOrder: seasonalMeta.layerOrder,
  };
}

function buildGarmentProofAndOwnershipFields(row, imageUrl, manifestSpec, bagSpec) {
  return {
    owner_user_id:
      row.owner_user_id !== null && row.owner_user_id !== undefined ? Number(row.owner_user_id) : null,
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
  };
}

/**
 * Whether owner-only authenticity recheck fields may be attached to a garment DTO
 * for the current requester. Always returns false for shared closets, sample demo,
 * wishlists, and garments owned by another user.
 *
 * @param {any} req
 * @param {any} row
 * @returns {boolean}
 */
export function canIncludeOwnerRecheckFields(req, row) {
  if (!row || req?.isSampleGuest || req?.isSampleDemo) return false;
  const uid = Number(req?.user?.id);
  if (!Number.isInteger(uid) || uid <= 0 || req?.user?.role === 'site_demo') return false;
  const closet = String(row.closet_owner || '').trim();
  if (!closet || closet === 'sample' || closet.startsWith('shared_') || isWishlistClosetKey(closet)) {
    return false;
  }
  const sharedClosets = Array.isArray(req?.userClosetAuth?.sharedClosets)
    ? req.userClosetAuth.sharedClosets
    : [];
  if (sharedClosets.includes(closet)) return false;
  if (row.owner_user_id !== null && row.owner_user_id !== undefined) {
    return Number(row.owner_user_id) === uid;
  }
  return closet === String(req?.user?.defaultCloset || '').trim();
}

/**
 * @param {any} row
 * @param {{ includeRecheck?: boolean }} [options]
 */
export function parseGarmentRow(row, options = undefined) {
  if (!row) return null;
  const editState = evaluateAuthenticityEditState(row);
  const { authenticity_certified_json: _omitCertifiedBaseline, ...publicRow } = row;
  const imageUrl = resolveGarmentImageUrl(row);
  const manifestSpec = resolveManifestSlotAndGlb(row.category, row.subcategory);
  const bagSpec = inferBagCarrySpec(row);
  const resolvedNotes = row.notes || '';
  const cpw = costPerWear(row.price, row.wear_count);
  const opts = options && typeof options === 'object' ? options : null;
  const includeRecheck =
    opts?.includeRecheck === true ||
    Object.prototype.hasOwnProperty.call(row, 'authenticity_recheck_status') ||
    Object.prototype.hasOwnProperty.call(row, 'authenticity_recheck_notes');
  const recheckFields = includeRecheck
    ? {
        authenticity_recheck_status: row.authenticity_recheck_status ?? null,
        authenticity_recheck_notes: row.authenticity_recheck_notes ?? null,
      }
    : {};

  return {
    ...publicRow,
    ...buildSeasonalOverlay(imageUrl),
    image_url: imageUrl,
    back_image_url: row.back_image_url || null,
    original_front_url: row.original_front_url || null,
    seasons: safeParseJsonArray(row.seasons, []),
    size: row.size || '',
    price: Number(row.price || 0),
    purchase_price: Number(row.price || 0),
    notes: resolvedNotes,
    memo: resolvedNotes,
    fabric: row.fabric || '',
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
    garment_details: safeParseJsonObject(row.garment_details_json),
    official_source_url: row.official_source_url || '',
    cutout_source: row.cutout_source || 'local',
    acquisition_type: normalizeAcquisitionType(row.acquisition_type),
    official_locked: Boolean(Number(row.official_locked || 0) === 1),
    barcode: row.barcode || '',
    official_measurements: normalizeOfficialMeasurementsPayload(row.official_measurements_json),
    ...buildGarmentProofAndOwnershipFields(row, imageUrl, manifestSpec, bagSpec),
    authenticity_edited: Boolean(editState.edited),
    authenticity_edited_at: editState.editedAt,
    ...recheckFields,
    cpw,
  };
}
