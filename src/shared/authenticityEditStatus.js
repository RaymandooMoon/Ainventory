/**
 * Shared helpers for detecting and formatting post-certification edits
 * to a garment's image, brand, or price.
 *
 * Used by both the Express server and the client app so comparison rules,
 * KST date formatting, and KO/EN labels stay strictly identical.
 */

/**
 * @typedef {{
 *   image_url: string;
 *   brand: string;
 *   price: number;
 *   image_sha256: string | null;
 * }} CertifiedSnapshot
 */

/**
 * @typedef {{
 *   image_url: string;
 *   brand: string;
 *   price: number;
 *   image_sha256?: string;
 * }} CertifiedSnapshotPayload
 */

/**
 * @typedef {{
 *   image: boolean;
 *   brand: boolean;
 *   price: boolean;
 * }} CertifiedFieldDiff
 */

/**
 * @typedef {{
 *   isAuthentic: boolean;
 *   hasBaseline: boolean;
 *   edited: boolean;
 *   editedAt: string | null;
 *   changedFields: CertifiedFieldDiff;
 * }} AuthenticityEditState
 */

/**
 * @typedef {{
 *   image_url?: string | null;
 *   brand?: string | null;
 *   price?: number | string | null;
 *   authenticity_status?: string | null;
 *   authenticity_certified_json?: string | Record<string, unknown> | null;
 *   authenticity_edited?: boolean | null;
 *   authenticity_edited_at?: string | null;
 * }} AuthenticityComparableGarment
 */

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DOTTED_DATE_ONLY_RE = /^\d{4}\.\d{2}\.\d{2}$/;
const SQLITE_UTC_DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

/**
 * Authenticity statuses for which a missing baseline snapshot must be captured
 * on the first mutation to image_url, brand, or price.
 */
export const AUTHENTICITY_BASELINE_TRACKED_STATUSES = Object.freeze([
  'authentic',
  'pending',
  'submitted',
  'in_review',
  'action_required',
  'additional_photos_needed',
]);

const BASELINE_TRACKED_STATUS_SET = new Set(AUTHENTICITY_BASELINE_TRACKED_STATUSES);

/**
 * @param {unknown} status
 * @returns {boolean}
 */
export function isAuthenticityBaselineTrackedStatus(status) {
  return BASELINE_TRACKED_STATUS_SET.has(String(status ?? '').trim().toLowerCase());
}

/**
 * Returns whether any certified field (image_url, brand, price) differs between
 * a saved garment and a candidate garment using the canonical normalizers.
 *
 * @param {AuthenticityComparableGarment | null | undefined} saved
 * @param {AuthenticityComparableGarment | null | undefined} candidate
 * @returns {boolean}
 */
export function hasCertifiedFieldDifference(saved, candidate) {
  return (
    normalizeCertifiedImageUrl(saved?.image_url) !==
      normalizeCertifiedImageUrl(candidate?.image_url) ||
    normalizeCertifiedBrand(saved?.brand) !== normalizeCertifiedBrand(candidate?.brand) ||
    normalizeCertifiedPrice(saved?.price) !== normalizeCertifiedPrice(candidate?.price)
  );
}

/**
 * Returns a copy of `candidate` flagged as edited when unsaved image_url, brand,
 * or price differs from a saved authentic garment. Preserves the saved edit date
 * when the garment was already edited; otherwise omits the date.
 *
 * @template {AuthenticityComparableGarment} T
 * @param {AuthenticityComparableGarment | null | undefined} saved
 * @param {T} candidate
 * @returns {T}
 */
export function withUnsavedCertifiedEditState(saved, candidate) {
  const isAuthentic = String(saved?.authenticity_status || '').trim().toLowerCase() === 'authentic';
  if (!isAuthentic || !hasCertifiedFieldDifference(saved, candidate)) {
    return candidate;
  }
  const alreadyEdited = saved?.authenticity_edited === true;
  return {
    ...candidate,
    authenticity_status: saved?.authenticity_status ?? candidate?.authenticity_status,
    authenticity_edited: true,
    authenticity_edited_at: alreadyEdited ? (saved?.authenticity_edited_at ?? null) : null,
  };
}

/**
 * Builds the garment object for the resale listing kit by overlaying only fields
 * the user edited relative to `editBase`. Untouched name and brand use the latest
 * saved garment's localized display values while unsaved edit comparison always
 * checks raw saved values (so localization never looks edited and remote refreshes
 * are never replaced by stale form inputs).
 *
 * @template {Record<string, any>} T
 * @param {T} savedGarment
 * @param {{
 *   name?: string | null;
 *   brand?: string | null;
 *   price?: number | string | null;
 *   image_url?: string | null;
 *   localizedName?: string | null;
 *   localizedBrand?: string | null;
 * }} draftValues
 * @param {{
 *   name?: string | null;
 *   brand?: string | null;
 *   price?: number | string | null;
 *   image_url?: string | null;
 * }} editBase
 * @returns {T}
 */
export function buildResaleKitGarmentWithUnsavedEdits(savedGarment, draftValues, editBase) {
  const nameChanged =
    String(draftValues?.name ?? '').trim() !== String(editBase?.name ?? '').trim();
  const brandChanged =
    String(draftValues?.brand ?? '').trim() !== String(editBase?.brand ?? '').trim();
  const priceChanged =
    draftValues?.price !== undefined &&
    editBase?.price !== undefined &&
    normalizeCertifiedPrice(draftValues.price) !== normalizeCertifiedPrice(editBase.price);
  const imageChanged =
    draftValues?.image_url !== undefined &&
    editBase?.image_url !== undefined &&
    normalizeCertifiedImageUrl(draftValues.image_url) !==
      normalizeCertifiedImageUrl(editBase.image_url);

  /** @type {Record<string, any>} */
  const next = {
    ...savedGarment,
    name: nameChanged
      ? String(draftValues?.name ?? '')
      : (draftValues?.localizedName ?? savedGarment?.name),
    brand: brandChanged
      ? String(draftValues?.brand ?? '')
      : (draftValues?.localizedBrand ?? savedGarment?.brand),
  };
  if (priceChanged) {
    next.price = draftValues.price;
  }
  if (imageChanged) {
    next.image_url = draftValues.image_url;
  }

  // Compare untouched localized display brand as clean; compare edited brand against raw saved value.
  const savedForDiff = brandChanged
    ? savedGarment
    : { ...savedGarment, brand: next.brand };
  return /** @type {T} */ (withUnsavedCertifiedEditState(savedForDiff, next));
}

/**
 * Computes the edited disclosure label shown on an authenticity certificate.
 * Before a reload completes for updated parent garment props (or when either side
 * reports an edit), treats the garment as edited if either source says so.
 *
 * @param {AuthenticityComparableGarment | null | undefined} garment
 * @param {{ status?: string | null; garmentEdited?: boolean; garmentEditedAt?: string | null } | null | undefined} submission
 * @param {string} [lang]
 * @param {{ isReloading?: boolean }} [options]
 * @returns {string}
 */
export function resolveCertificateEditedLabel(garment, submission, lang = 'ko', options = {}) {
  const subIsAuthentic = String(submission?.status || '').trim().toLowerCase() === 'authentic';
  const subEdited = subIsAuthentic && submission?.garmentEdited === true;
  const garmentIsAuthentic =
    String(garment?.authenticity_status || '').trim().toLowerCase() === 'authentic';
  const garmentEdited = garmentIsAuthentic && garment?.authenticity_edited === true;
  const isReloading = Boolean(options?.isReloading);

  if (!subEdited && !garmentEdited) return '';
  const editedAt = isReloading
    ? garmentEdited
      ? (garment?.authenticity_edited_at ?? submission?.garmentEditedAt ?? null)
      : (submission?.garmentEditedAt ?? null)
    : subEdited
      ? (submission?.garmentEditedAt ?? garment?.authenticity_edited_at ?? null)
      : (garment?.authenticity_edited_at ?? null);
  return formatAuthenticityEditedLabel(true, editedAt, lang);
}

const KST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeCertifiedBrand(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim().toLowerCase();
}

/**
 * Normalizes price to a non-negative finite number so empty values
 * (null, undefined, "", whitespace, 0) compare equal.
 *
 * @param {unknown} raw
 * @returns {number}
 */
export function normalizeCertifiedPrice(raw) {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }
  const cleaned = String(raw).replace(/[\s,]/g, '');
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Normalizes an image URL for comparison by trimming whitespace and stripping
 * query strings and URL fragments (e.g. signed URL tokens).
 * Data URLs are returned trimmed without stripping delimiters.
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeCertifiedImageUrl(raw) {
  if (raw === null || raw === undefined) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('data:')) return trimmed;
  const hashIdx = trimmed.indexOf('#');
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const queryIdx = withoutHash.indexOf('?');
  return queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
}

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeImageSha256(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return SHA256_HEX_RE.test(trimmed) ? trimmed : null;
}

/**
 * Builds the canonical JSON snapshot object stored in authenticity_certified_json.
 *
 * @param {AuthenticityComparableGarment | null | undefined} row
 * @param {string | null} [imageSha256]
 * @returns {CertifiedSnapshotPayload}
 */
export function buildCertifiedSnapshot(row, imageSha256 = null) {
  /** @type {CertifiedSnapshotPayload} */
  const snapshot = {
    image_url: normalizeCertifiedImageUrl(row?.image_url),
    brand: normalizeCertifiedBrand(row?.brand),
    price: normalizeCertifiedPrice(row?.price),
  };
  const validSha = normalizeImageSha256(imageSha256);
  if (validSha) {
    snapshot.image_sha256 = validSha;
  }
  return snapshot;
}

/**
 * Parses a stored certified baseline snapshot from JSON string or plain object.
 * Returns null if missing, malformed, or missing all baseline keys.
 *
 * @param {unknown} raw
 * @returns {CertifiedSnapshot | null}
 */
export function parseCertifiedSnapshot(raw) {
  if (raw === null || raw === undefined) return null;
  /** @type {unknown} */
  let parsed = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = /** @type {Record<string, unknown>} */ (parsed);
  const hasAnyKey =
    Object.prototype.hasOwnProperty.call(obj, 'image_url') ||
    Object.prototype.hasOwnProperty.call(obj, 'brand') ||
    Object.prototype.hasOwnProperty.call(obj, 'price');
  if (!hasAnyKey) return null;
  return {
    image_url: normalizeCertifiedImageUrl(obj.image_url),
    brand: normalizeCertifiedBrand(obj.brand),
    price: normalizeCertifiedPrice(obj.price),
    image_sha256: normalizeImageSha256(obj.image_sha256),
  };
}

/**
 * Compares the baseline snapshot with current garment values.
 *
 * @param {CertifiedSnapshot} baseline
 * @param {AuthenticityComparableGarment | null | undefined} current
 * @param {string | null} [currentImageSha256]
 * @returns {CertifiedFieldDiff}
 */
export function diffCertifiedFields(baseline, current, currentImageSha256 = null) {
  const baseUrl = normalizeCertifiedImageUrl(baseline.image_url);
  const currUrl = normalizeCertifiedImageUrl(current?.image_url);
  let imageChanged = baseUrl !== currUrl;
  if (imageChanged) {
    const baseSha = normalizeImageSha256(baseline.image_sha256);
    const currSha = normalizeImageSha256(currentImageSha256);
    if (baseSha && currSha && baseSha === currSha) {
      imageChanged = false;
    }
  }
  return {
    image: imageChanged,
    brand: normalizeCertifiedBrand(baseline.brand) !== normalizeCertifiedBrand(current?.brand),
    price: normalizeCertifiedPrice(baseline.price) !== normalizeCertifiedPrice(current?.price),
  };
}

/**
 * @param {CertifiedSnapshot} baseline
 * @param {AuthenticityComparableGarment | null | undefined} current
 * @param {string | null} [currentImageSha256]
 * @returns {boolean}
 */
export function areCertifiedValuesEqual(baseline, current, currentImageSha256 = null) {
  const diff = diffCertifiedFields(baseline, current, currentImageSha256);
  return !diff.image && !diff.brand && !diff.price;
}

/**
 * Evaluates whether an authentic garment has been edited after certification.
 * Legacy rows without a baseline snapshot never trigger a guessed warning.
 *
 * @param {AuthenticityComparableGarment | null | undefined} row
 * @param {string | null} [currentImageSha256]
 * @returns {AuthenticityEditState}
 */
export function evaluateAuthenticityEditState(row, currentImageSha256 = null) {
  const noDiff = { image: false, brand: false, price: false };
  const isAuthentic = String(row?.authenticity_status || '').trim().toLowerCase() === 'authentic';
  const baseline = parseCertifiedSnapshot(row?.authenticity_certified_json);
  const hasBaseline = baseline !== null;
  if (!isAuthentic || !baseline) {
    return {
      isAuthentic,
      hasBaseline,
      edited: false,
      editedAt: null,
      changedFields: noDiff,
    };
  }
  const changedFields = diffCertifiedFields(baseline, row, currentImageSha256);
  const edited = changedFields.image || changedFields.brand || changedFields.price;
  const rawEditedAt =
    typeof row?.authenticity_edited_at === 'string' && row.authenticity_edited_at.trim()
      ? row.authenticity_edited_at.trim()
      : null;
  return {
    isAuthentic: true,
    hasBaseline: true,
    edited,
    editedAt: edited ? rawEditedAt : null,
    changedFields,
  };
}

/**
 * Formats an edited timestamp in Korea Standard Time (Asia/Seoul) as YYYY.MM.DD.
 * Returns empty string when date is missing or invalid.
 *
 * @param {unknown} rawDate
 * @returns {string}
 */
export function formatAuthenticityEditedDateKst(rawDate) {
  if (typeof rawDate !== 'string') return '';
  const trimmed = rawDate.trim();
  if (!trimmed) return '';
  if (ISO_DATE_ONLY_RE.test(trimmed)) return trimmed.replace(/-/g, '.');
  if (DOTTED_DATE_ONLY_RE.test(trimmed)) return trimmed;
  const normalizedInput = SQLITE_UTC_DATETIME_RE.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const parsed = new Date(normalizedInput);
  if (Number.isNaN(parsed.getTime())) return '';
  const parts = KST_DATE_FORMATTER.formatToParts(parsed);
  const year = parts.find((p) => p.type === 'year')?.value || '';
  const month = parts.find((p) => p.type === 'month')?.value || '';
  const day = parts.find((p) => p.type === 'day')?.value || '';
  if (!year || !month || !day) return '';
  return `${year}.${month}.${day}`;
}

/**
 * Formats the localized post-certification edit disclosure string.
 * Omits the date when unknown.
 *
 * @param {boolean} edited
 * @param {string | null | undefined} [editedAt]
 * @param {string} [lang]
 * @returns {string}
 */
export function formatAuthenticityEditedLabel(edited, editedAt = null, lang = 'ko') {
  if (!edited) return '';
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  const base = isEn ? 'Edited after certification' : '확인 뒤 수정됨';
  const dateText = formatAuthenticityEditedDateKst(editedAt);
  return dateText ? `${base} ${dateText}` : base;
}

/**
 * Returns the localized edit disclosure string for a saved garment record.
 * Never infers edited state from unsaved local edits.
 *
 * @param {AuthenticityComparableGarment | null | undefined} garment
 * @param {string} [lang]
 * @returns {string}
 */
export function formatGarmentAuthenticityEditedLabel(garment, lang = 'ko') {
  if (!garment || typeof garment !== 'object') return '';
  const status = String(garment.authenticity_status || '').trim().toLowerCase();
  if (status !== 'authentic' || garment.authenticity_edited !== true) return '';
  return formatAuthenticityEditedLabel(true, garment.authenticity_edited_at ?? null, lang);
}
