/**
 * Shared garment acquisition mode, official measurement schema, and official-lock
 * immutability policy used across both client UI and Express API enforcement.
 */

export type AcquisitionType =
  | 'existing'
  | 'new_offline_tag'
  | 'new_online_url'
  | 'new_online_capture';

export interface MeasurementEntry {
  key: string;
  label: string;
  value: number;
  unit: string;
}

export interface OfficialMeasurementsPayload {
  unit: 'cm' | 'mm';
  selected_size: string;
  metrics: Record<string, number>;
  size_chart: Record<string, Record<string, number>>;
}


export const ACQUISITION_TYPES: readonly AcquisitionType[] = Object.freeze([
  'existing',
  'new_offline_tag',
  'new_online_url',
  'new_online_capture',
]);

export const OFFICIAL_LOCKED_FIELD_KEYS: readonly string[] = Object.freeze([
  'name',
  'brand',
  'category',
  'subcategory',
  'color_name',
  'color_hex',
  'fabric',
  'material_composition',
  'fit',
  'texture_feel',
  'thickness',
  'seasons',
  'min_temp',
  'max_temp',
  'water_resistant',
  'formality',
  'style_mood',
  'size',
  'product_code',
  'barcode',
  'care_tip',
  'official_source_url',
  'official_measurements',
  'official_measurements_json',
  'image_url',
  'image_data',
  'back_image_url',
  'back_image_data',
  'original_front_url',
  'original_front_data',
  'garment_details',
  'has_strap',
  'bag_carry_style',
]);

export const PERSONAL_EDITABLE_LOCKED_FIELDS: readonly string[] = Object.freeze([
  'fit_note',
  'memo',
  'notes',
  'price',
  'purchase_date',
  'purchase_store',
  'is_favorite',
  'wishlist_priority',
  'wishlist_url',
  'ownership_scope',
  'status',
  'wear_count',
]);

export const MEASUREMENT_KEY_META = Object.freeze([
  Object.freeze({ key: 'total_length', ko: '총장', en: 'Length', unit: 'cm' }),
  Object.freeze({ key: 'shoulder', ko: '어깨너비', en: 'Shoulder', unit: 'cm' }),
  Object.freeze({ key: 'chest', ko: '가슴단면', en: 'Chest', unit: 'cm' }),
  Object.freeze({ key: 'sleeve', ko: '소매길이', en: 'Sleeve', unit: 'cm' }),
  Object.freeze({ key: 'waist', ko: '허리단면', en: 'Waist', unit: 'cm' }),
  Object.freeze({ key: 'hip', ko: '엉덩이단면', en: 'Hip', unit: 'cm' }),
  Object.freeze({ key: 'rise', ko: '밑위', en: 'Rise', unit: 'cm' }),
  Object.freeze({ key: 'thigh', ko: '허벅지단면', en: 'Thigh', unit: 'cm' }),
  Object.freeze({ key: 'hem', ko: '밑단단면', en: 'Hem', unit: 'cm' }),
  Object.freeze({ key: 'inseam', ko: '인심', en: 'Inseam', unit: 'cm' }),
  Object.freeze({ key: 'foot_length', ko: '발길이', en: 'Foot Length', unit: 'mm' }),
  Object.freeze({ key: 'heel_height', ko: '굽높이', en: 'Heel Height', unit: 'cm' }),
  Object.freeze({ key: 'width', ko: '가로', en: 'Width', unit: 'cm' }),
  Object.freeze({ key: 'height', ko: '세로', en: 'Height', unit: 'cm' }),
  Object.freeze({ key: 'depth', ko: '폭', en: 'Depth', unit: 'cm' }),
  Object.freeze({ key: 'strap_length', ko: '끈길이', en: 'Strap', unit: 'cm' }),
]);

const MEASUREMENT_KEY_SET: ReadonlySet<string> = new Set(MEASUREMENT_KEY_META.map((m) => m.key));

const MEASUREMENT_KEY_ALIASES = Object.freeze({
  length: 'total_length',
  total: 'total_length',
  totallength: 'total_length',
  총장: 'total_length',
  기장: 'total_length',
  전체길이: 'total_length',
  shoulder_width: 'shoulder',
  shoulderwidth: 'shoulder',
  어깨: 'shoulder',
  어깨너비: 'shoulder',
  어깨단면: 'shoulder',
  chest_width: 'chest',
  chestwidth: 'chest',
  bust: 'chest',
  가슴: 'chest',
  가슴단면: 'chest',
  가슴둘레: 'chest',
  sleeve_length: 'sleeve',
  sleevelength: 'sleeve',
  소매: 'sleeve',
  소매길이: 'sleeve',
  waist_width: 'waist',
  waistwidth: 'waist',
  허리: 'waist',
  허리단면: 'waist',
  hip_width: 'hip',
  hipwidth: 'hip',
  엉덩이: 'hip',
  엉덩이단면: 'hip',
  front_rise: 'rise',
  crotch: 'rise',
  밑위: 'rise',
  thigh_width: 'thigh',
  허벅지: 'thigh',
  허벅지단면: 'thigh',
  hem_width: 'hem',
  leg_opening: 'hem',
  밑단: 'hem',
  밑단단면: 'hem',
  인심: 'inseam',
  안쪽기장: 'inseam',
  heel: 'heel_height',
  굽: 'heel_height',
  굽높이: 'heel_height',
  발길이: 'foot_length',
  가로: 'width',
  세로: 'height',
  폭: 'depth',
  깊이: 'depth',
  끈길이: 'strap_length',
  스트랩: 'strap_length',
});

export function normalizeAcquisitionType(raw?: unknown): AcquisitionType {
  const token = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (
    token === 'new_offline_tag' ||
    token === 'new_online_url' ||
    token === 'new_online_capture'
  ) {
    return token;
  }
  return 'existing';
}

export function isOfficialAcquisitionType(raw?: unknown): boolean {
  return normalizeAcquisitionType(raw) !== 'existing';
}

export function getAcquisitionBadgeLabel(type?: unknown, lang: string = 'ko'): string {
  const normalized = normalizeAcquisitionType(type);
  const isEn = lang === 'en';
  if (normalized === 'new_offline_tag') {
    return isEn ? 'Offline tag lookup' : '오프라인 택 조회';
  }
  if (normalized === 'new_online_url') {
    return isEn ? 'Online link lookup' : '온라인 링크 조회';
  }
  if (normalized === 'new_online_capture') {
    return isEn ? 'Store capture lookup' : '쇼핑몰 캡처 조회';
  }
  return isEn ? 'Owned item' : '기존 보유 의류';
}

export function normalizeBarcodeValue(raw?: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\s+/g, '');
  if (!cleaned) return '';
  return cleaned.slice(0, 64);
}

export function normalizeSizeLabel(raw?: unknown): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return cleaned.slice(0, 32);
}

function normalizeMeasurementKey(rawKey: unknown) {
  const raw = String(rawKey ?? '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (MEASUREMENT_KEY_SET.has(lower)) return lower;
  const compact = lower.replace(/_/g, '');
  const aliases: Readonly<Record<string, string>> = MEASUREMENT_KEY_ALIASES;
  if (aliases[lower]) return aliases[lower];
  if (aliases[compact]) return aliases[compact];
  if (aliases[raw]) return aliases[raw];
  return '';
}

function parseMeasurementNumber(rawVal: unknown) {
  if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0 && rawVal < 500) {
    return Math.round(rawVal * 10) / 10;
  }
  const str = String(rawVal ?? '').trim();
  if (!str) return null;
  const match = str.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0 || num >= 500) return null;
  return Math.round(num * 10) / 10;
}

export function sanitizeSingleSizeMeasurements(raw?: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const canonical = normalizeMeasurementKey(k);
    if (!canonical) continue;
    const parsed = parseMeasurementNumber(v);
    if (parsed !== null) {
      clean[canonical] = parsed;
    }
  }
  return clean;
}

export function sanitizeOfficialSizeChart(rawChart?: unknown): Record<string, Record<string, number>> {
  if (!rawChart || typeof rawChart !== 'object' || Array.isArray(rawChart)) return {};
  const result: Record<string, Record<string, number>> = {};
  for (const [rawSize, rawMetrics] of Object.entries(rawChart)) {
    const sizeKey = normalizeSizeLabel(rawSize);
    if (!sizeKey) continue;
    const cleanMetrics = sanitizeSingleSizeMeasurements(rawMetrics);
    if (Object.keys(cleanMetrics).length > 0) {
      result[sizeKey] = cleanMetrics;
    }
  }
  return result;
}

export function normalizeAvailableSizes(rawSizes?: unknown, sizeChart: Record<string, Record<string, number>> = {}): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (val: unknown) => {
    const s = normalizeSizeLabel(val);
    if (!s) return;
    const key = s.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };
  if (Array.isArray(rawSizes)) {
    for (const s of rawSizes) push(s);
  }
  if (sizeChart && typeof sizeChart === 'object') {
    for (const k of Object.keys(sizeChart)) push(k);
  }
  return out.slice(0, 18);
}

export function extractSizeMeasurements(sizeChart?: Record<string, Record<string, number>>, selectedSize?: unknown): Record<string, number> {
  const cleanChart = sanitizeOfficialSizeChart(sizeChart);
  const target = normalizeSizeLabel(selectedSize);
  if (!target) return {};
  if (cleanChart[target]) return cleanChart[target];
  const targetUpper = target.toUpperCase();
  for (const [k, metrics] of Object.entries(cleanChart)) {
    if (k.toUpperCase() === targetUpper) return metrics;
  }
  return {};
}

export function normalizeOfficialMeasurementsPayload(raw?: unknown): OfficialMeasurementsPayload {
  if (!raw) return { unit: 'cm', selected_size: '', metrics: {}, size_chart: {} };
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return { unit: 'cm', selected_size: '', metrics: {}, size_chart: {} };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { unit: 'cm', selected_size: '', metrics: {}, size_chart: {} };
  }
  const record = obj as Record<string, unknown>;
  const sizeChart = sanitizeOfficialSizeChart(record.size_chart || record.sizeChart || {});
  const selectedSize = normalizeSizeLabel(record.selected_size || record.selectedSize || '');
  const directMetrics = sanitizeSingleSizeMeasurements(record.metrics || record);
  const metrics =
    Object.keys(directMetrics).length > 0
      ? directMetrics
      : extractSizeMeasurements(sizeChart, selectedSize);

  return {
    unit: record.unit === 'mm' ? 'mm' : 'cm',
    selected_size: selectedSize,
    metrics,
    size_chart: sizeChart,
  };
}

export function formatMeasurementEntries(rawMeasurements?: unknown, lang: string = 'ko'): MeasurementEntry[] {
  const normalized = normalizeOfficialMeasurementsPayload(rawMeasurements);
  const metrics = normalized.metrics || {};
  const entries = [];
  for (const meta of MEASUREMENT_KEY_META) {
    if (metrics[meta.key] !== undefined && metrics[meta.key] !== null) {
      entries.push({
        key: meta.key,
        label: lang === 'en' ? meta.en : meta.ko,
        value: metrics[meta.key],
        unit: meta.unit || normalized.unit || 'cm',
      });
    }
  }
  return entries;
}

function stableNormalizeCompareValue(field: string, value: unknown) {
  if (value === undefined || value === null) return '';
  if (field === 'seasons') {
    const arr = Array.isArray(value)
      ? value
      : (() => {
          try {
            const parsed = JSON.parse(String(value));
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })();
    return JSON.stringify(arr.map((v) => String(v).trim()));
  }
  if (field === 'water_resistant' || field === 'has_strap') {
    return value === true || value === 1 || value === '1' ? '1' : '0';
  }
  if (field === 'min_temp' || field === 'max_temp') {
    return String(Number(value));
  }
  if (field === 'garment_details' || field === 'official_measurements' || field === 'official_measurements_json') {
    if (typeof value === 'string') {
      try {
        return JSON.stringify(JSON.parse(value));
      } catch {
        return value.trim();
      }
    }
    if (typeof value === 'object') {
      return JSON.stringify(value);
    }
  }
  return String(value).trim();
}

/**
 * Checks whether a PATCH request attempts to alter any official-locked field on an
 * `official_locked === 1` garment. Allows identical echo values (e.g. client echoing
 * current state while editing notes/price) and blocks any actual mutation.
 */
export function detectOfficialLockedPatchViolations(existingRow?: Record<string, any> | null, patchBody: Record<string, any> | null = {}): string[] {
  if (!existingRow || Number(existingRow.official_locked || 0) !== 1) {
    return [];
  }
  if (!patchBody || typeof patchBody !== 'object') return [];

  const violations = [];
  const fieldToExisting = {
    name: existingRow.name,
    brand: existingRow.brand,
    category: existingRow.category,
    subcategory: existingRow.subcategory,
    color_name: existingRow.color_name,
    color_hex: existingRow.color_hex,
    fabric: existingRow.fabric,
    material_composition: existingRow.material_composition,
    fit: existingRow.fit,
    texture_feel: existingRow.texture_feel,
    thickness: existingRow.thickness,
    seasons: existingRow.seasons,
    min_temp: existingRow.min_temp,
    max_temp: existingRow.max_temp,
    water_resistant: existingRow.water_resistant,
    formality: existingRow.formality,
    style_mood: existingRow.style_mood,
    size: existingRow.size,
    product_code: existingRow.product_code,
    barcode: existingRow.barcode,
    care_tip: existingRow.care_tip,
    official_source_url: existingRow.official_source_url,
    official_measurements: existingRow.official_measurements_json,
    official_measurements_json: existingRow.official_measurements_json,
    image_url: existingRow.image_url,
    back_image_url: existingRow.back_image_url,
    original_front_url: existingRow.original_front_url,
    garment_details: existingRow.garment_details_json,
    has_strap: existingRow.has_strap,
    bag_carry_style: existingRow.bag_carry_style,
  };

  for (const field of OFFICIAL_LOCKED_FIELD_KEYS) {
    if (patchBody[field] === undefined) continue;
    if (field === 'image_data' || field === 'back_image_data' || field === 'original_front_data') {
      if (patchBody[field]) violations.push(field);
      continue;
    }
    const prevNorm = stableNormalizeCompareValue(field, (fieldToExisting as Record<string, unknown>)[field]);
    const nextNorm = stableNormalizeCompareValue(field, patchBody[field]);
    if (prevNorm !== nextNorm) {
      violations.push(field);
    }
  }
  return violations;
}
