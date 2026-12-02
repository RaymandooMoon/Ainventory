export type GarmentSizeSystemKey =
  | 'inch'
  | 'kr_women'
  | 'alpha'
  | 'kr_numeric'
  | 'shoe_mm'
  | 'custom';

export interface SizeSystemOption {
  readonly key: GarmentSizeSystemKey;
  readonly labelKo: string;
  readonly labelEn: string;
}

export interface SizePresetChip {
  readonly value: string;
  readonly label: string;
  readonly subKo?: string;
  readonly subEn?: string;
}

export interface ParsedGarmentSize {
  readonly system: GarmentSizeSystemKey;
  readonly value: string;
  readonly numericValue: number | null;
}

export const BOTTOM_INCH_MIN = 23;
export const BOTTOM_INCH_MAX = 42;
export const BOTTOM_INCH_DEFAULT = 30;

export const SHOE_MM_MIN = 220;
export const SHOE_MM_MAX = 300;
export const SHOE_MM_STEP = 5;
export const SHOE_MM_DEFAULT = 260;

export const KR_WOMEN_SIZE_OPTIONS: readonly SizePresetChip[] = Object.freeze([
  Object.freeze({ value: '44', label: '44', subKo: 'XS', subEn: 'XS' }),
  Object.freeze({ value: '55', label: '55', subKo: 'S', subEn: 'S' }),
  Object.freeze({ value: '66', label: '66', subKo: 'M', subEn: 'M' }),
  Object.freeze({ value: '77', label: '77', subKo: 'L', subEn: 'L' }),
  Object.freeze({ value: '88', label: '88', subKo: 'XL', subEn: 'XL' }),
]);

export const ALPHA_SIZE_OPTIONS: readonly SizePresetChip[] = Object.freeze([
  Object.freeze({ value: 'XS', label: 'XS' }),
  Object.freeze({ value: 'S', label: 'S' }),
  Object.freeze({ value: 'M', label: 'M' }),
  Object.freeze({ value: 'L', label: 'L' }),
  Object.freeze({ value: 'XL', label: 'XL' }),
  Object.freeze({ value: 'XXL', label: 'XXL' }),
  Object.freeze({ value: 'FREE', label: 'FREE' }),
]);

export const KR_NUMERIC_SIZE_OPTIONS: readonly SizePresetChip[] = Object.freeze([
  Object.freeze({ value: '85', label: '85', subKo: 'XS', subEn: 'XS' }),
  Object.freeze({ value: '90', label: '90', subKo: 'S', subEn: 'S' }),
  Object.freeze({ value: '95', label: '95', subKo: 'M', subEn: 'M' }),
  Object.freeze({ value: '100', label: '100', subKo: 'L', subEn: 'L' }),
  Object.freeze({ value: '105', label: '105', subKo: 'XL', subEn: 'XL' }),
  Object.freeze({ value: '110', label: '110', subKo: 'XXL', subEn: 'XXL' }),
  Object.freeze({ value: '115', label: '115', subKo: '3XL', subEn: '3XL' }),
]);

const SYSTEM_CATALOG: Record<GarmentSizeSystemKey, SizeSystemOption> = {
  inch: { key: 'inch', labelKo: '인치', labelEn: 'Inch' },
  kr_women: { key: 'kr_women', labelKo: '44–88', labelEn: 'KR 44–88' },
  alpha: { key: 'alpha', labelKo: 'S·M·L', labelEn: 'S / M / L' },
  kr_numeric: { key: 'kr_numeric', labelKo: '85–115', labelEn: 'KR 85–115' },
  shoe_mm: { key: 'shoe_mm', labelKo: 'mm', labelEn: 'mm' },
  custom: { key: 'custom', labelKo: '직접 입력', labelEn: 'Custom' },
};

const KR_WOMEN_SET = new Set(KR_WOMEN_SIZE_OPTIONS.map((o) => o.value));
const KR_NUMERIC_SET = new Set(KR_NUMERIC_SIZE_OPTIONS.map((o) => o.value));
const ALPHA_SET = new Set(['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', 'FREE', 'OS']);

export function getDefaultSizeSystemForCategory(category?: string): GarmentSizeSystemKey {
  const cat = String(category || '').toLowerCase();
  if (cat === 'bottom') return 'inch';
  if (cat === 'shoes') return 'shoe_mm';
  return 'alpha';
}

export function getSizeSystemsForCategory(category?: string): readonly SizeSystemOption[] {
  const cat = String(category || '').toLowerCase();
  if (cat === 'bottom') {
    return [SYSTEM_CATALOG.inch, SYSTEM_CATALOG.kr_women, SYSTEM_CATALOG.alpha, SYSTEM_CATALOG.custom];
  }
  if (cat === 'shoes') {
    return [SYSTEM_CATALOG.shoe_mm, SYSTEM_CATALOG.custom];
  }
  if (cat === 'top' || cat === 'outer' || cat === 'onepiece' || cat === 'dress') {
    return [SYSTEM_CATALOG.alpha, SYSTEM_CATALOG.kr_women, SYSTEM_CATALOG.kr_numeric, SYSTEM_CATALOG.custom];
  }
  return [SYSTEM_CATALOG.alpha, SYSTEM_CATALOG.kr_women, SYSTEM_CATALOG.custom];
}

export function clampBottomInch(value: number): number {
  if (!Number.isFinite(value)) return BOTTOM_INCH_DEFAULT;
  return Math.max(BOTTOM_INCH_MIN, Math.min(BOTTOM_INCH_MAX, Math.round(value)));
}

export function clampShoeMm(value: number): number {
  if (!Number.isFinite(value)) return SHOE_MM_DEFAULT;
  const snapped = Math.round(value / SHOE_MM_STEP) * SHOE_MM_STEP;
  return Math.max(SHOE_MM_MIN, Math.min(SHOE_MM_MAX, snapped));
}

export function inchToCm(inch: number): number {
  return Math.round(clampBottomInch(inch) * 2.54);
}

export function formatInchSizeTag(inch: number): string {
  return `${clampBottomInch(inch)}"`;
}

export function resolveApproxAlphaForInch(inch: number): string {
  const clamped = clampBottomInch(inch);
  if (clamped <= 25) return 'XXS';
  if (clamped <= 27) return 'XS–S';
  if (clamped <= 29) return 'S–M';
  if (clamped <= 31) return 'M';
  if (clamped <= 33) return 'L';
  if (clamped <= 36) return 'XL';
  return 'XXL+';
}

export function formatInchWaistHint(inch: number, lang: 'ko' | 'en' = 'ko'): string {
  const cm = inchToCm(inch);
  const alpha = resolveApproxAlphaForInch(inch);
  return lang === 'en' ? `~${cm} cm waist · approx. ${alpha}` : `허리 약 ${cm}cm · ${alpha} 기준`;
}

export function formatShoeSizeTag(mm: number): string {
  return `${clampShoeMm(mm)}mm`;
}

export function formatShoeSizeHint(mm: number, lang: 'ko' | 'en' = 'ko'): string {
  const clamped = clampShoeMm(mm);
  const eu = Math.round((clamped + 10) / 6.67);
  return lang === 'en' ? `Approx. EU ${eu}` : `약 EU ${eu}`;
}

const UNSAFE_SIZE_CONTROL_CHARS_RE = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

export function sanitizeSizeTagInput(raw: unknown): string {
  return String(raw ?? '')
    .replace(UNSAFE_SIZE_CONTROL_CHARS_RE, '')
    .slice(0, 32);
}

export function parseGarmentSizeValue(
  rawSize: string | null | undefined,
  category?: string
): ParsedGarmentSize {
  const defaultSystem = getDefaultSizeSystemForCategory(category);
  const trimmed = sanitizeSizeTagInput(rawSize).trim();
  if (!trimmed) {
    return { system: defaultSystem, value: '', numericValue: null };
  }

  const upper = trimmed.toUpperCase();
  if (ALPHA_SET.has(upper)) {
    const normalizedAlpha = upper === '2XL' ? 'XXL' : upper;
    return { system: 'alpha', value: normalizedAlpha, numericValue: null };
  }

  const shoeMatch = trimmed.match(/^(\d{3})\s*(?:mm)?$/i);
  if (shoeMatch) {
    const num = Number(shoeMatch[1]);
    if (num >= SHOE_MM_MIN && num <= SHOE_MM_MAX) {
      const clamped = clampShoeMm(num);
      return { system: 'shoe_mm', value: formatShoeSizeTag(clamped), numericValue: clamped };
    }
  }

  const inchMatch = trimmed.match(/^(\d{2})\s*(?:"|''|in(?:ch)?|인치)?$/i);
  if (inchMatch) {
    const num = Number(inchMatch[1]);
    if (KR_WOMEN_SET.has(String(num)) && !/"|in|인치/i.test(trimmed)) {
      return { system: 'kr_women', value: String(num), numericValue: num };
    }
    if (KR_NUMERIC_SET.has(String(num)) && !/"|in|인치/i.test(trimmed)) {
      return { system: 'kr_numeric', value: String(num), numericValue: num };
    }
    if (num >= BOTTOM_INCH_MIN && num <= BOTTOM_INCH_MAX) {
      const clamped = clampBottomInch(num);
      return { system: 'inch', value: formatInchSizeTag(clamped), numericValue: clamped };
    }
  }

  if (KR_NUMERIC_SET.has(trimmed)) {
    return { system: 'kr_numeric', value: trimmed, numericValue: Number(trimmed) };
  }

  return { system: 'custom', value: trimmed, numericValue: null };
}
