import {
  BOTTOM_LENGTH_OPTIONS,
  OUTER_CLOSURE_OPTIONS,
  OUTER_LENGTH_OPTIONS,
  RISE_OPTIONS,
  SHOE_HEEL_OPTIONS,
  SLEEVE_LENGTH_OPTIONS,
  TOP_NECKLINE_OPTIONS,
  WAIST_TYPE_OPTIONS,
} from '../shared/garmentMetadata.js';

export type SupportedLang = 'ko' | 'en';

interface LabelOption {
  readonly key: string;
  readonly ko: string;
  readonly en: string;
}

const RAW_RUNTIME_ERROR_PATTERN =
  /(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError|DOMException|AbortError|Cannot read propert|can't access property|Can't find variable|has no properties|is not a function|is not iterable|undefined is not|null is not|reading '[A-Za-z0-9_]+'|Unexpected token|Failed to fetch|Maximum call stack|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|googleapis\.com|https?:\/\/|[A-Z0-9_]{4,}_(?:KEY|TOKEN|SECRET)|\bat\s+\S+\s*\(|\{\s*"error"\s*:)/i;
const MAX_USER_ANALYSIS_ERROR_CHARS = 180;

function findOptionText(
  options: readonly LabelOption[],
  key: unknown,
  lang: SupportedLang
): string | null {
  if (!key || typeof key !== 'string') return null;
  const matched = options.find((opt) => opt.key === key);
  if (!matched) return null;
  return lang === 'en' ? matched.en : matched.ko;
}

/**
 * Removes contradictory AI-generated waist descriptors from a garment title
 * when the user changes `waist_type` before manually editing the title.
 */
export function syncGarmentNameWithWaistType(
  rawName: string,
  waistType: string,
  _lang: SupportedLang = 'ko'
): string {
  const base = String(rawName || '').trim();
  if (!base) return '';

  const collapseSpaces = (text: string): string => text.replace(/\s{2,}/g, ' ').trim();

  if (waistType === 'belt_loops' || waistType === 'structured') {
    const cleaned = base
      .replace(
        /(?:고무줄\s*밴딩|풀\s*밴딩|반\s*밴딩|허리\s*밴딩|뒤\s*밴딩|앞\s*밴딩|하프\s*밴딩|사이드\s*밴딩|밴딩|고무줄|드로우스트링|끈조절|스트링)/g,
        ''
      )
      .replace(/\b(?:full\s+elastic|semi[- ]elastic|back[- ]elastic|elasticated|elastic|drawstring|pull[- ]on)\b/gi, '');
    const normalized = collapseSpaces(cleaned);
    return normalized || base;
  }

  if (waistType === 'elastic' || waistType === 'drawstring') {
    const cleaned = base
      .replace(/(?:벨트\s*루프|벨티드)/g, '')
      .replace(/\b(?:belt[- ]loop(?:ed|s)?|belted)\b/gi, '');
    const normalized = collapseSpaces(cleaned);
    return normalized || base;
  }

  return base;
}

/**
 * Prevents raw JavaScript runtime errors, internal env var names, upstream provider dumps,
 * and stack frames from leaking into user-facing AI analysis banners/toasts.
 */
export function sanitizeAnalysisErrorMessage(
  rawErrorMessage: unknown,
  localizedMessage: string,
  lang: SupportedLang = 'ko',
  customFallback?: { readonly ko: string; readonly en: string }
): string {
  const fallbackCopy = customFallback
    ? lang === 'en'
      ? customFallback.en
      : customFallback.ko
    : lang === 'en'
      ? 'Could not finish AI analysis. Please review and adjust the fields manually.'
      : 'AI 분석을 완료하지 못해 직접 입력 모드로 전환했어요. 항목을 확인해 주세요.';

  const rawText = String(rawErrorMessage || '').trim();
  const locText = String(localizedMessage || '').trim();

  if (
    !locText ||
    locText.length > MAX_USER_ANALYSIS_ERROR_CHARS ||
    RAW_RUNTIME_ERROR_PATTERN.test(locText) ||
    RAW_RUNTIME_ERROR_PATTERN.test(rawText)
  ) {
    return fallbackCopy;
  }
  return locText;
}

export interface GarmentFitSummaryInput {
  readonly category?: string;
  readonly garmentDetails?: Record<string, unknown> | null;
  readonly waterResistant?: boolean;
  readonly lang?: SupportedLang;
}

/**
 * Builds reactive, human-readable summary tokens for the currently active
 * wearing & fitting details in Step 2 of garment registration.
 */
export function buildGarmentFitSummaryTokens(input: GarmentFitSummaryInput): string[] {
  const lang: SupportedLang = input.lang === 'en' ? 'en' : 'ko';
  const category = String(input.category || '').toLowerCase();
  const details = input.garmentDetails && typeof input.garmentDetails === 'object'
    ? input.garmentDetails
    : {};

  const tokens: string[] = [];

  if (category === 'bottom') {
    const waistLabel = findOptionText(WAIST_TYPE_OPTIONS, details.waist_type, lang);
    if (waistLabel) tokens.push(waistLabel);
    if (typeof details.belt_compatible === 'boolean') {
      tokens.push(
        details.belt_compatible
          ? lang === 'en'
            ? 'Belt Compatible'
            : '벨트 착용 가능'
          : lang === 'en'
            ? 'No Belt'
            : '벨트 불가'
      );
    }
    const riseLabel = findOptionText(RISE_OPTIONS, details.rise, lang);
    if (riseLabel) tokens.push(riseLabel);
    const lengthLabel = findOptionText(BOTTOM_LENGTH_OPTIONS, details.length_profile, lang);
    if (lengthLabel) tokens.push(lengthLabel);
  } else if (category === 'top') {
    const neckLabel = findOptionText(TOP_NECKLINE_OPTIONS, details.neckline, lang);
    if (neckLabel) tokens.push(neckLabel);
    const sleeveLabel = findOptionText(SLEEVE_LENGTH_OPTIONS, details.sleeve_length, lang);
    if (sleeveLabel) tokens.push(sleeveLabel);
  } else if (category === 'outer') {
    const coatLen = findOptionText(OUTER_LENGTH_OPTIONS, details.coat_length, lang);
    if (coatLen) tokens.push(coatLen);
    const closure = findOptionText(OUTER_CLOSURE_OPTIONS, details.closure_type, lang);
    if (closure) tokens.push(closure);
    if (input.waterResistant) {
      tokens.push(lang === 'en' ? 'Water Resistant' : '생활 방수 · 발수');
    }
  } else if (category === 'shoes') {
    const heelLabel = findOptionText(SHOE_HEEL_OPTIONS, details.heel_height, lang);
    if (heelLabel) tokens.push(heelLabel);
  }

  return tokens;
}
