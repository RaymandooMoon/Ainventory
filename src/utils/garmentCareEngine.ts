import { sanitizeCareLabelText } from '../shared/careLabelText.js';
import { getLocalTodayIso, isValidIsoCalendarDate } from '../shared/calendarDateRules.js';
import { localizeApiMessage, tx } from './i18n.ts';

export type WashMethod =
  | 'dry_clean_only'
  | 'hand_wash'
  | 'wool_delicate'
  | 'machine_normal'
  | 'spot_clean';

export type TumbleDryPolicy = 'allowed' | 'low_heat' | 'no_tumble_flat' | 'no_tumble_hang';
export type BleachPolicy = 'allowed' | 'oxygen_only' | 'no_bleach';
export type IronPolicy = 'allowed' | 'low_cloth' | 'no_iron';
export type ColorBleedRisk = 'high' | 'medium' | 'low';
export type ColorGroup = 'white_light' | 'dark_vivid' | 'denim_indigo';
export type CareProfileAnalysisSource = 'care_label_scan' | 'inferred';
export type CareProfileSource = CareProfileAnalysisSource | 'user_edited' | 'mixed';
export type CareFieldOrigin = 'label' | 'photo' | 'hand';
export type CareValueKey =
  | 'washMethod'
  | 'waterTempC'
  | 'tumbleDry'
  | 'bleach'
  | 'iron'
  | 'colorBleedRisk'
  | 'colorGroup'
  | 'needsLaundryNet';
export type CareFieldOriginMap = Partial<Record<CareValueKey, CareFieldOrigin>>;
export interface DerivedCareProfileSource {
  source: CareProfileSource;
  analysisSource?: CareProfileAnalysisSource;
}
export const CARE_PROFILE_VALUE_KEYS: readonly CareValueKey[] = [
  'washMethod',
  'waterTempC',
  'tumbleDry',
  'bleach',
  'iron',
  'colorBleedRisk',
  'colorGroup',
  'needsLaundryNet',
];
export type CareMapServiceType = 'dry_clean' | 'laundry' | 'alteration' | 'leather_care';

export interface GarmentCareProfile {
  washMethod?: WashMethod;
  waterTempC?: 0 | 30 | 40 | 60;
  tumbleDry?: TumbleDryPolicy;
  bleach?: BleachPolicy;
  iron?: IronPolicy;
  colorBleedRisk?: ColorBleedRisk;
  colorGroup?: ColorGroup;
  needsLaundryNet?: boolean;
  rawLabelText?: ReturnType<typeof sanitizeCareLabelText>;
  source: CareProfileSource;
  analysisSource?: CareProfileAnalysisSource;
  careLabelImageUrl?: string | null;
  note?: string;
}

export type CareToggleKey = 'tumbleDry' | 'needsLaundryNet' | 'colorBleedRisk';

export type CareFlagProfileInput =
  | {
      readonly washMethod?: unknown;
      readonly waterTempC?: unknown;
      readonly tumbleDry?: unknown;
      readonly bleach?: unknown;
      readonly iron?: unknown;
      readonly colorBleedRisk?: unknown;
      readonly colorGroup?: unknown;
      readonly needsLaundryNet?: unknown;
      readonly source?: unknown;
      readonly analysisSource?: unknown;
      readonly careLabelImageUrl?: unknown;
      readonly note?: unknown;
    }
  | null
  | undefined;

export type LaundryBucketKey =
  | 'check_label'
  | 'dry_clean'
  | 'wool_hand'
  | 'light_normal'
  | 'dark_normal'
  | 'spot_clean';

export interface LaundryBucketItem {
  garment: Record<string, any>;
  care: GarmentCareProfile;
}

export interface LaundryBucket {
  key: LaundryBucketKey;
  titleKo: string;
  titleEn: string;
  settingsKo: string;
  settingsEn: string;
  items: LaundryBucketItem[];
  recommendedMapService?: CareMapServiceType;
}

export interface LaundryConflictWarning {
  id: string;
  severity: 'critical' | 'warning';
  code:
    | 'dry_clean_mixed'
    | 'wool_shrink_risk'
    | 'color_bleed_risk'
    | 'no_tumble_dry'
    | 'spot_clean_only'
    | 'laundry_net_required';
  titleKo: string;
  titleEn: string;
  detailKo: string;
  detailEn: string;
  affectedGarmentIds: number[];
}

export interface LaundrySortingPlan {
  totalCount: number;
  buckets: LaundryBucket[];
  conflicts: LaundryConflictWarning[];
  canWashTogether: boolean;
  headlineKo: string;
  headlineEn: string;
}

const VALID_WASH_METHODS = new Set<WashMethod>([
  'dry_clean_only',
  'hand_wash',
  'wool_delicate',
  'machine_normal',
  'spot_clean',
]);
const VALID_TUMBLE = new Set<TumbleDryPolicy>([
  'allowed',
  'low_heat',
  'no_tumble_flat',
  'no_tumble_hang',
]);
const VALID_BLEACH = new Set<BleachPolicy>(['allowed', 'oxygen_only', 'no_bleach']);
const VALID_IRON = new Set<IronPolicy>(['allowed', 'low_cloth', 'no_iron']);
const VALID_BLEED = new Set<ColorBleedRisk>(['high', 'medium', 'low']);
const VALID_COLOR_GROUP = new Set<ColorGroup>(['white_light', 'dark_vivid', 'denim_indigo']);

function parseHexLuminance(hex?: string | null): number | null {
  const clean = String(hex || '').trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000;
}

const DENIM_OR_TROUSER_RE = /denim|jean|corduroy|slacks|trouser|데님|청바지|코듀로이|슬랙스/;

function inferColorGroupAndBleed(garment: Record<string, any>): {
  colorGroup: ColorGroup;
  colorBleedRisk: ColorBleedRisk;
  colorUnknown: boolean;
} {
  const blob = [
    garment?.fabric,
    garment?.material_composition,
    garment?.subcategory,
    garment?.name,
    garment?.name_en,
    garment?.color_name,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const colorName = String(garment?.color_name || '').toLowerCase();
  const isWhiteColor =
    /white|ivory|cream|ecru|beige|화이트|흰|아이보리|크림|베이지/.test(colorName) ||
    (!colorName && (parseHexLuminance(garment?.color_hex) ?? 0) >= 215);
  if (/denim|jean|indigo|데님|청바지|생지|인디고/.test(blob) && !isWhiteColor) {
    return { colorGroup: 'denim_indigo', colorBleedRisk: 'high', colorUnknown: false };
  }

  if (
    /white|ivory|cream|ecru|beige|oatmeal|pastel|sky|mint|화이트|아이보리|크림|베이지|오트밀|연회색|라이트/.test(
      blob
    ) ||
    (isWhiteColor && Boolean(colorName))
  ) {
    return { colorGroup: 'white_light', colorBleedRisk: 'low', colorUnknown: false };
  }

  if (/red|burgundy|wine|crimson|navy|black|charcoal|forest|레드|버건디|와인|네이비|블랙|차콜|다크/.test(blob)) {
    const isVividDye =
      /red|burgundy|wine|crimson|indigo|레드|버건디|와인|이염/.test(blob) ||
      /이염/.test(String(garment?.care_tip || ''));
    return {
      colorGroup: 'dark_vivid',
      colorBleedRisk: isVividDye ? 'high' : 'medium',
      colorUnknown: false,
    };
  }

  const lum = parseHexLuminance(garment?.color_hex);
  if (lum !== null) {
    if (lum >= 185) return { colorGroup: 'white_light', colorBleedRisk: 'low', colorUnknown: false };
    if (lum <= 95) return { colorGroup: 'dark_vivid', colorBleedRisk: 'medium', colorUnknown: false };
    return { colorGroup: 'dark_vivid', colorBleedRisk: 'medium', colorUnknown: false };
  }
  return { colorGroup: 'dark_vivid', colorBleedRisk: 'medium', colorUnknown: true };
}

const WASH_METHOD_TIP_RE =
  /세탁기|물세탁|손세탁|울\s*코스|표준\s*코스|드라이|machine\s*wash|hand\s*wash|dry\s*clean|\d+\s*(?:°|도)/;
const NEGATED_TIP_RE = /금지|불가|마세요|do\s*not|don['’]t|\bno\b/;
const WASH_ALONE_RE = /단독|따로|분리\s*세탁|separate|wash\s*alone/;

const careTipText = (garment: Record<string, any> | null | undefined): string =>
  typeof garment?.care_tip === 'string' ? garment.care_tip.toLowerCase() : '';

/** "라벨 확인" 같은 안내 글은 소재나 세탁 방법의 근거로 보지 않아요. */
function hasMaterialOrWashTip(garment: Record<string, any> | null | undefined): boolean {
  if (!garment) return false;
  if ([garment.fabric, garment.material_composition].some((v) => String(v ?? '').trim())) return true;
  const tip = careTipText(garment);
  return WASH_METHOD_TIP_RE.test(tip) && !NEGATED_TIP_RE.test(tip);
}

function isCareUnknown(garment: Record<string, any>, care: GarmentCareProfile): boolean {
  if (care.source !== 'inferred' || care.rawLabelText || care.washMethod !== 'machine_normal') {
    return false;
  }
  if (hasMaterialOrWashTip(garment)) return false;
  const text = [garment?.name, garment?.name_en, garment?.subcategory]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return !DENIM_OR_TROUSER_RE.test(text);
}

/** 직접 고르거나 라벨에서 읽은 색이 먼저예요. 없으면 옷 정보에서 찾고, 그래도 없으면 모르는 색이에요. */
function washColor({ garment, care }: LaundryBucketItem) {
  const found = inferColorGroupAndBleed(garment);
  if (care.source === 'inferred' || !care.colorGroup) return found;
  // 세탁 방법만 고쳐도 짐작한 기본 색이 함께 저장돼요. 그 값 그대로면 여전히 모르는 색이에요.
  const keptGuess =
    care.source !== 'care_label_scan' &&
    care.colorGroup === found.colorGroup &&
    care.colorBleedRisk === found.colorBleedRisk;
  if (found.colorUnknown && keptGuess) return found;
  return {
    colorGroup: care.colorGroup,
    colorBleedRisk: care.colorBleedRisk ?? found.colorBleedRisk,
    colorUnknown: false,
  };
}

function normalizeTemp(raw: unknown): GarmentCareProfile['waterTempC'] {
  if (typeof raw !== 'number' && typeof raw !== 'string') return undefined;
  if (String(raw).trim() === '') return undefined;
  const n = Number(raw);
  return n === 0 || n === 30 || n === 40 || n === 60 ? n : undefined;
}

const SAFE_CARE_LABEL_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_CARE_LABEL_UPLOAD_PATH_RE =
  /^\/uploads\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/i;
const MAX_CARE_LABEL_URL_CHARS = 120_000;

export function sanitizeCareLabelImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CARE_LABEL_URL_CHARS) return null;
  if (SAFE_CARE_LABEL_DATA_URL_RE.test(trimmed) || SAFE_CARE_LABEL_UPLOAD_PATH_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function sanitizeGarmentCareProfile(
  raw: Record<string, any> | null | undefined,
  fallback?: GarmentCareProfile | null
): GarmentCareProfile {
  const safeFallback: GarmentCareProfile =
    fallback && typeof fallback === 'object' ? fallback : inferGarmentCareProfile({});
  const safeFallbackLabelUrl = sanitizeCareLabelImageUrl(safeFallback.careLabelImageUrl);
  if (!raw || typeof raw !== 'object') {
    const { tumbleDry: fallbackTumble, ...restFallback } = safeFallback;
    return {
      ...restFallback,
      ...(fallbackTumble && fallbackTumble !== 'allowed' ? { tumbleDry: fallbackTumble } : {}),
      careLabelImageUrl: safeFallbackLabelUrl,
    };
  }
  const washMethodRaw = String(raw.washMethod || raw.wash_method || '').trim() as WashMethod;
  const tumbleRaw = String(raw.tumbleDry || raw.tumble_dry || '').trim() as TumbleDryPolicy;
  const bleachRaw = String(raw.bleach || '').trim() as BleachPolicy;
  const ironRaw = String(raw.iron || '').trim() as IronPolicy;
  const bleedRaw = String(raw.colorBleedRisk || raw.color_bleed_risk || '').trim() as ColorBleedRisk;
  const groupRaw = String(raw.colorGroup || raw.color_group || '').trim() as ColorGroup;
  const sourceRaw = String(raw.source || '').trim() as CareProfileSource;
  const analysisSourceRaw = String(raw.analysisSource || raw.analysis_source || '').trim();

  const sanitizedRawLabelUrl =
    typeof raw.careLabelImageUrl === 'string'
      ? sanitizeCareLabelImageUrl(raw.careLabelImageUrl)
      : typeof raw.care_label_image_url === 'string'
        ? sanitizeCareLabelImageUrl(raw.care_label_image_url)
        : null;

  const source: CareProfileSource =
    sourceRaw === 'care_label_scan' ||
    sourceRaw === 'user_edited' ||
    sourceRaw === 'inferred' ||
    sourceRaw === 'mixed'
      ? sourceRaw
      : safeFallback.source;
  const analysisSource: CareProfileAnalysisSource | undefined =
    source === 'mixed' &&
    (analysisSourceRaw === 'care_label_scan' || analysisSourceRaw === 'inferred')
      ? analysisSourceRaw
      : undefined;

  const words = raw.rawLabelText ?? raw.raw_label_text;
  const temp = raw.waterTempC ?? raw.water_temp_c;
  const rawLabelText = words || temp != null ? sanitizeCareLabelText(words, temp) : undefined;
  // A partial scan has no evidence for omitted fields. Keep estimates out of it,
  // including when the detail sheet saves the resolved profile again.
  const canInfer = !rawLabelText && !sanitizedRawLabelUrl && source === 'inferred';
  const defaults: Partial<GarmentCareProfile> = canInfer ? safeFallback : {};
  const washMethod = VALID_WASH_METHODS.has(washMethodRaw) ? washMethodRaw : defaults.washMethod;
  const waterTempC = temp != null || !canInfer
    ? normalizeTemp(temp)
    : washMethod === 'dry_clean_only' || washMethod === 'spot_clean'
      ? 0
      : washMethod === 'wool_delicate' || washMethod === 'hand_wash' ? 30 : defaults.waterTempC;
  const profile: GarmentCareProfile = {
    washMethod,
    waterTempC,
    tumbleDry: VALID_TUMBLE.has(tumbleRaw)
      ? tumbleRaw
      : defaults.tumbleDry === 'allowed' ? undefined : defaults.tumbleDry,
    bleach: VALID_BLEACH.has(bleachRaw) ? bleachRaw : defaults.bleach,
    iron: VALID_IRON.has(ironRaw) ? ironRaw : defaults.iron,
    colorBleedRisk: VALID_BLEED.has(bleedRaw) ? bleedRaw : defaults.colorBleedRisk,
    colorGroup: VALID_COLOR_GROUP.has(groupRaw) ? groupRaw : defaults.colorGroup,
    needsLaundryNet:
      typeof raw.needsLaundryNet === 'boolean'
        ? raw.needsLaundryNet
        : typeof raw.needs_laundry_net === 'boolean'
          ? raw.needs_laundry_net
          : defaults.needsLaundryNet,
    ...(rawLabelText ? { rawLabelText } : {}),
    source,
    ...(analysisSource ? { analysisSource } : {}),
    careLabelImageUrl: sanitizedRawLabelUrl ?? safeFallbackLabelUrl,
    note: typeof raw.note === 'string' ? raw.note.trim().slice(0, 180) : safeFallback.note,
  };
  if (rawLabelText && source !== 'user_edited') {
    for (const field of Object.keys(rawLabelText) as (keyof typeof rawLabelText)[]) delete profile[field];
  }
  return profile;
}

/**
 * Infers a conservative, safety-first washing & care profile from garment attributes
 * when an explicit care label scan has not been saved yet.
 */
export function inferGarmentCareProfile(garment: Record<string, any> | null | undefined): GarmentCareProfile {
  const g = garment || {};
  const { colorGroup, colorBleedRisk } = inferColorGroupAndBleed(g);
  const category = String(g.category || '').toLowerCase();
  const text = [
    g.care_tip,
    g.material_composition,
    g.fabric,
    g.subcategory,
    g.name,
    g.name_en,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  // 1. Shoes / Bags / Jewelry / Leather / Suede -> Spot clean / specialty care
  if (
    category === 'shoes' ||
    category === 'jewelry' ||
    /leather|suede|nubuck|가죽|스웨이드|누벅|시계|가방|bag|briefcase|clutch|loafer|sneaker|boots|로퍼|스니커즈|부츠/.test(
      text
    )
  ) {
    return {
      washMethod: 'spot_clean',
      waterTempC: 0,
      tumbleDry: 'no_tumble_flat',
      bleach: 'no_bleach',
      iron: 'no_iron',
      colorBleedRisk: 'low',
      colorGroup,
      needsLaundryNet: false,
      source: 'inferred',
    };
  }

  // 2. Explicit Dry Clean Only (care_tip, coat, blazer, suit, cashmere, silk, tailored wool)
  if (
    /드라이\s*클리닝|드라이\s*전용|dry\s*clean\s*only|dry\s*clean|수트|정장|블레이저|트렌치|코트|blazer|trench|suit|coat|silk|실크|캐시미어|cashmere|트위드|tweed/.test(
      text
    )
  ) {
    return {
      washMethod: 'dry_clean_only',
      waterTempC: 0,
      tumbleDry: 'no_tumble_flat',
      bleach: 'no_bleach',
      iron: 'low_cloth',
      colorBleedRisk,
      colorGroup,
      needsLaundryNet: false,
      source: 'inferred',
    };
  }

  // 3. Hand wash (lingerie, nubra, lace, swimwear, delicate silk blend)
  if (
    /손세탁|단독\s*손세탁|hand\s*wash|누브라|브라|란제리|레이스|수영복|비키니|스카프|머플러|nubra|lingerie|lace|swim|bikini|scarf/.test(
      text
    )
  ) {
    return {
      washMethod: 'hand_wash',
      waterTempC: 30,
      tumbleDry: 'no_tumble_flat',
      bleach: 'no_bleach',
      iron: 'no_iron',
      colorBleedRisk,
      colorGroup,
      needsLaundryNet: true,
      source: 'inferred',
    };
  }

  // 4. Wool / Knit / Cardigan / Sweater / Linen / Padding -> Wool & delicate cycle
  if (
    /울\s*코스|니트|울|모\s*\d|가디건|스웨터|린넨|마\s*\d|패딩|다운|푸퍼|wool|knit|cardigan|sweater|linen|puffer|down|merino|alpaca|mohair/.test(
      text
    )
  ) {
    return {
      washMethod: 'wool_delicate',
      waterTempC: 30,
      tumbleDry: 'no_tumble_flat',
      bleach: 'no_bleach',
      iron: 'low_cloth',
      colorBleedRisk,
      colorGroup,
      needsLaundryNet: true,
      source: 'inferred',
    };
  }

  // 5. Denim / Corduroy / Structured Trousers -> Cold machine wash, no tumble dry
  if (DENIM_OR_TROUSER_RE.test(text)) {
    return {
      washMethod: 'machine_normal',
      waterTempC: 30,
      tumbleDry: 'no_tumble_hang',
      bleach: 'no_bleach',
      iron: 'low_cloth',
      colorBleedRisk: colorGroup === 'denim_indigo' ? 'high' : colorBleedRisk,
      colorGroup,
      needsLaundryNet: false,
      source: 'inferred',
    };
  }

  // 6. Standard Cotton / Poly / Tee / Shirt / Socks / Underwear
  // Leave tumbleDry unset when care data was not read rather than assuming tumble-dry is allowed.
  const isDelicateUnderwear = /underwear|속옷|팬티|티팬티|t팬티|양말|socks/.test(text);
  const profile: GarmentCareProfile = {
    washMethod: 'machine_normal',
    waterTempC: 30,
    bleach: colorGroup === 'white_light' ? 'oxygen_only' : 'no_bleach',
    iron: 'allowed',
    colorBleedRisk,
    colorGroup,
    needsLaundryNet: isDelicateUnderwear,
    source: 'inferred',
  };
  if (isDelicateUnderwear) {
    profile.tumbleDry = 'low_heat';
  }
  return profile;
}

/**
 * Resolves the active GarmentCareProfile from stored garment_details or inferred defaults.
 */
export function resolveGarmentCareProfile(
  garment: Record<string, any> | null | undefined
): GarmentCareProfile {
  const inferred = inferGarmentCareProfile(garment);
  if (!garment) return inferred;

  let details = garment.garment_details;
  if (typeof details === 'string') {
    try {
      details = JSON.parse(details);
    } catch {
      details = null;
    }
  }

  const stored =
    (details && typeof details === 'object' ? details.care_profile || details.careProfile : null) ||
    garment.care_profile ||
    (details?.care_label_text && { source: 'care_label_scan' }) ||
    null;

  if (!stored || typeof stored !== 'object') {
    const labelUrl =
      (details && typeof details === 'object' && (details.care_label_image_url || details.careLabelImageUrl)) ||
      null;
    return labelUrl ? { ...inferred, careLabelImageUrl: labelUrl } : inferred;
  }

  return sanitizeGarmentCareProfile(
    details?.care_label_text && !stored.rawLabelText
      ? { ...stored, rawLabelText: details.care_label_text }
      : stored,
    inferred
  );
}

export function selectCareWashMethod(profile: GarmentCareProfile, washMethod: WashMethod): GarmentCareProfile {
  const noWater = washMethod === 'dry_clean_only' || washMethod === 'spot_clean';
  return {
    ...profile,
    washMethod,
    waterTempC: noWater ? 0 : profile.waterTempC || undefined,
    source: 'user_edited',
  };
}

export function getWashMethodLabel(method: WashMethod, lang = 'ko'): string {
  const map: Record<WashMethod, { ko: string; en: string }> = {
    dry_clean_only: { ko: '드라이클리닝 전용', en: 'Dry Clean Only' },
    hand_wash: { ko: '단독 손세탁', en: 'Hand Wash' },
    wool_delicate: { ko: '울·니트 코스', en: 'Wool / Delicate' },
    machine_normal: { ko: '일반 물세탁', en: 'Machine Wash' },
    spot_clean: { ko: '부분 닦기·전문 케어', en: 'Spot / Specialty Care' },
  };
  return lang === 'en' ? map[method].en : map[method].ko;
}

export function getTumbleDryLabel(policy: TumbleDryPolicy, lang = 'ko'): string {
  const map: Record<TumbleDryPolicy, { ko: string; en: string }> = {
    allowed: { ko: '건조기 가능', en: 'Tumble Dry OK' },
    low_heat: { ko: '저온 건조', en: 'Low Heat Dry' },
    no_tumble_flat: { ko: '건조기 불가 · 뉘어 건조', en: 'No Tumble · Flat Dry' },
    no_tumble_hang: { ko: '건조기 불가 · 그늘 건조', en: 'No Tumble · Line Dry' },
  };
  return lang === 'en' ? map[policy].en : map[policy].ko;
}

export function getCareFieldState(
  profile: CareFlagProfileInput,
  field: CareToggleKey
): 'no_tumble' | 'low_heat' | 'allowed' | 'needed' | 'not_needed' | 'high' | 'medium' | 'low' | 'unknown' {
  if (!profile || typeof profile !== 'object') return 'unknown';
  if (field === 'tumbleDry') {
    if (profile.tumbleDry === 'no_tumble_flat' || profile.tumbleDry === 'no_tumble_hang') {
      return 'no_tumble';
    }
    if (profile.tumbleDry === 'low_heat') return 'low_heat';
    if (profile.tumbleDry === 'allowed') return 'allowed';
    return 'unknown';
  }
  if (field === 'needsLaundryNet') {
    if (profile.needsLaundryNet === true) return 'needed';
    if (profile.needsLaundryNet === false) return 'not_needed';
    return 'unknown';
  }
  if (profile.colorBleedRisk === 'high') return 'high';
  if (profile.colorBleedRisk === 'medium') return 'medium';
  if (profile.colorBleedRisk === 'low') return 'low';
  return 'unknown';
}

export function getCareFieldLabel(
  profile: CareFlagProfileInput,
  field: CareToggleKey,
  lang = 'ko'
): string {
  const state = getCareFieldState(profile, field);
  if (field === 'tumbleDry') {
    if (state === 'no_tumble') return tx(lang, '건조기 금지', 'No Tumble Dry ON');
    if (state === 'low_heat') return tx(lang, '저온 건조', 'Low Heat Dry');
    if (state === 'allowed') return tx(lang, '건조기 가능', 'Tumble Dry OK');
    return tx(lang, '건조기: 확인 안 됨', 'Dryer: Not checked');
  }
  if (field === 'needsLaundryNet') {
    if (state === 'needed') return tx(lang, '세탁망 권장', 'Mesh Bag ON');
    if (state === 'not_needed') return tx(lang, '세탁망 불필요', 'No Mesh Bag');
    return tx(lang, '세탁망: 확인 안 됨', 'Mesh bag: Not checked');
  }
  if (state === 'high') return tx(lang, '이염 주의', 'Color Bleed Risk ON');
  if (state === 'medium') return tx(lang, '이염 위험 보통', 'Medium Bleed Risk');
  if (state === 'low') return tx(lang, '이염 위험 낮음', 'Low Bleed Risk');
  return tx(lang, '이염: 확인 안 됨', 'Color bleed: Not checked');
}

export function getNextTumbleDryPolicy(current: unknown): TumbleDryPolicy {
  if (current === 'no_tumble_flat' || current === 'no_tumble_hang') return 'low_heat';
  if (current === 'low_heat') return 'allowed';
  return 'no_tumble_flat';
}

/**
 * Derives the single stored care profile source (and optional analysisSource)
 * from per-field origins of all currently present care values.
 */
export function deriveCareProfileSource(
  careProfile: CareFlagProfileInput,
  fieldOrigins?: Readonly<Partial<Record<CareValueKey, unknown>>> | null
): DerivedCareProfileSource | null {
  if (!careProfile || typeof careProfile !== 'object') return null;
  const origins = new Set<CareFieldOrigin | 'unknown'>();
  for (const key of CARE_PROFILE_VALUE_KEYS) {
    const value = careProfile[key];
    if (value === undefined || value === null || value === '') continue;
    const origin = fieldOrigins?.[key];
    if (origin === 'label' || origin === 'photo' || origin === 'hand') {
      origins.add(origin);
    } else {
      origins.add('unknown');
    }
  }
  if (origins.size === 0) return null;
  if (origins.size === 1) {
    const [only] = origins;
    if (only === 'label') return { source: 'care_label_scan' };
    if (only === 'photo') return { source: 'inferred' };
    if (only === 'hand') return { source: 'user_edited' };
    if (careProfile.source === 'care_label_scan') return { source: 'care_label_scan' };
    if (careProfile.source === 'user_edited') return { source: 'user_edited' };
    if (careProfile.source === 'mixed') {
      return careProfile.analysisSource === 'care_label_scan' ||
        careProfile.analysisSource === 'inferred'
        ? { source: 'mixed', analysisSource: careProfile.analysisSource }
        : { source: 'mixed' };
    }
    return { source: 'inferred' };
  }
  const hasHand = origins.has('hand');
  const hasLabel = origins.has('label');
  const hasPhoto = origins.has('photo');
  const hasUnknown = origins.has('unknown');
  if (hasHand && hasLabel && !hasPhoto && !hasUnknown) {
    return { source: 'mixed', analysisSource: 'care_label_scan' };
  }
  if (hasHand && hasPhoto && !hasLabel && !hasUnknown) {
    return { source: 'mixed', analysisSource: 'inferred' };
  }
  return { source: 'mixed' };
}

export function formatCareSummaryTokens(profile: Partial<GarmentCareProfile>, lang = 'ko'): string[] {
  const tokens: string[] = [];
  if (profile.rawLabelText) {
    const fields = {
      washMethod: tx(lang, '세탁 방법', 'Washing'),
      waterTempC: tx(lang, '물 온도', 'Water temperature'),
      tumbleDry: tx(lang, '건조기', 'Tumble drying'),
      bleach: tx(lang, '표백', 'Bleaching'),
      iron: tx(lang, '다림질', 'Ironing'),
    };
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
      const text = profile.rawLabelText[key];
      if (text) tokens.push(tx(lang, `${fields[key]} 확인 못 함 (라벨 “${text}”)`, `${fields[key]} unknown (label “${text}”)`));
    }
  }
  if (profile.washMethod && VALID_WASH_METHODS.has(profile.washMethod)) {
    tokens.push(getWashMethodLabel(profile.washMethod, lang));
  }
  if (typeof profile.waterTempC === 'number' && profile.waterTempC > 0) {
    tokens.push(lang === 'en' ? `${profile.waterTempC}°C` : `물온도 ${profile.waterTempC}°C`);
  }
  if (profile.tumbleDry && VALID_TUMBLE.has(profile.tumbleDry)) {
    tokens.push(getTumbleDryLabel(profile.tumbleDry, lang));
  }
  if (profile.needsLaundryNet) {
    tokens.push(lang === 'en' ? 'Mesh Bag' : '세탁망 권장');
  }
  if (profile.colorBleedRisk === 'high') {
    tokens.push(lang === 'en' ? 'Color Bleed Risk' : '이염 주의');
  }
  return tokens;
}

export function inferDefaultCareServiceType(
  garment: Record<string, any> | null | undefined
): CareMapServiceType {
  if (!garment) return 'dry_clean';
  const profile = resolveGarmentCareProfile(garment);
  const text = [
    garment.fabric,
    garment.material_composition,
    garment.care_tip,
    garment.subcategory,
    garment.name,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (
    profile.washMethod === 'spot_clean' ||
    /leather|suede|nubuck|가죽|스웨이드|명품|가방|부츠|구두/.test(text)
  ) {
    return 'leather_care';
  }
  if (/수선|기장|밑단|줄임|alteration|hem|tailor/.test(text)) {
    return 'alteration';
  }
  if (profile.washMethod === 'dry_clean_only' || profile.washMethod === 'wool_delicate') {
    return 'dry_clean';
  }
  return 'laundry';
}

export function formatDistanceMeters(meters: number | null | undefined): string {
  const m = Number(meters);
  if (!Number.isFinite(m) || m < 0) return '';
  if (m < 1000) return `${Math.round(m)}m`;
  return `${(m / 1000).toFixed(1)}km`;
}

// 주변 세탁·수선소 검색 실패 시 계정 상태와 언어에 맞는 단일 안내 문구를 반환합니다.
export function resolveNearbyCareErrorMessage({
  rawMessage = '',
  isSampleAccount = false,
  lang = 'ko',
}: {
  rawMessage?: string | null;
  isSampleAccount?: boolean;
  lang?: string;
} = {}): string {
  const msg = String(rawMessage ?? '').trim();
  if (isSampleAccount || /사이트 데모|site_demo|site demo/i.test(msg)) {
    return tx(
      lang,
      '주변 세탁·수선소 검색은 회원가입 후 이용할 수 있습니다.',
      'Nearby care shop search works after sign-up.'
    );
  }
  if (msg === 'QUOTA_EXCEEDED') {
    return tx(
      lang,
      'Google 지도 일일 사용량에 도달했습니다. 잠시 후 다시 시도해 주세요.',
      'Google Maps daily quota reached. Please try again later.'
    );
  }
  if (lang === 'en') {
    const localized = localizeApiMessage(msg, 'en');
    if (
      localized &&
      localized !== 'Request could not be completed. Please try again.' &&
      !/^failed to fetch$/i.test(localized) &&
      !/[\uAC00-\uD7A3]/.test(localized)
    ) {
      return localized;
    }
    return 'Could not load nearby laundry and tailor shops. Please try again.';
  }
  if (msg && /[\uAC00-\uD7A3]/.test(msg)) {
    return msg;
  }
  return '주변 세탁·수선소 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.';
}

/**
 * Sorts selected garments into safe wash course buckets and generates
 * actionable mixed-load conflict warnings.
 */
export function sortLaundryBasket(
  garments: Record<string, any>[],
  _lang = 'ko'
): LaundrySortingPlan {
  const list = Array.isArray(garments) ? garments.filter(Boolean) : [];
  if (list.length === 0) {
    return {
      totalCount: 0,
      buckets: [],
      conflicts: [],
      canWashTogether: true,
      headlineKo: '세탁할 옷을 담으면 코스와 주의사항을 자동으로 분류합니다.',
      headlineEn: 'Add worn clothes to auto-sort wash courses and safety alerts.',
    };
  }

  const bucketMap: Record<LaundryBucketKey, LaundryBucketItem[]> = {
    check_label: [],
    dry_clean: [],
    wool_hand: [],
    light_normal: [],
    dark_normal: [],
    spot_clean: [],
  };

  const resolvedItems: LaundryBucketItem[] = list.map((garment) => ({
    garment,
    care: resolveGarmentCareProfile(garment),
  }));

  let unknownCareCount = 0;
  for (const entry of resolvedItems) {
    const { garment, care } = entry;
    const careUnknown = isCareUnknown(garment, care);
    const waterWash = care.washMethod !== 'dry_clean_only' && care.washMethod !== 'spot_clean';
    if (!care.washMethod || care.rawLabelText || (waterWash && !care.waterTempC) || careUnknown) {
      bucketMap.check_label.push(entry);
      if (careUnknown) unknownCareCount += 1;
    } else if (care.washMethod === 'dry_clean_only') {
      bucketMap.dry_clean.push(entry);
    } else if (care.washMethod === 'spot_clean') {
      bucketMap.spot_clean.push(entry);
    } else if (care.washMethod === 'wool_delicate' || care.washMethod === 'hand_wash') {
      bucketMap.wool_hand.push(entry);
    } else if (care.colorGroup === 'white_light' && care.colorBleedRisk !== 'high') {
      bucketMap.light_normal.push(entry);
    } else {
      bucketMap.dark_normal.push(entry);
    }
  }

  const buckets: LaundryBucket[] = [];
  const needsCheck = bucketMap.check_label.length > 0;
  if (needsCheck) {
    buckets.push({
      key: 'check_label',
      titleKo: '세탁 라벨 확인 필요',
      titleEn: 'Check the care label',
      settingsKo: '세탁 전에 옷에 붙은 라벨의 관리 방법을 확인하세요.',
      settingsEn: 'Check the care instructions on the label before washing.',
      items: bucketMap.check_label,
    });
  }
  if (bucketMap.dry_clean.length > 0) {
    buckets.push({
      key: 'dry_clean',
      titleKo: '드라이클리닝 전용',
      titleEn: 'Dry Clean Only',
      settingsKo: '물세탁 금지 · 전문 세탁소 맡기기 권장',
      settingsEn: 'No water wash · Take to professional dry cleaner',
      items: bucketMap.dry_clean,
      recommendedMapService: 'dry_clean',
    });
  }
  if (bucketMap.wool_hand.length > 0) {
    buckets.push({
      key: 'wool_hand',
      titleKo: '울·니트 / 손세탁 코스',
      titleEn: 'Wool & Delicate Hand Wash',
      settingsKo: '찬물 30°C 이하 · 중성세제 · 세탁망',
      settingsEn: 'Cold ≤30°C · Neutral detergent · Mesh bag',
      items: bucketMap.wool_hand,
      recommendedMapService: 'dry_clean',
    });
  }
  if (bucketMap.light_normal.length > 0) {
    buckets.push({
      key: 'light_normal',
      titleKo: '밝은색 · 화이트 일반 세탁',
      titleEn: 'Whites & Light Colors',
      settingsKo: '30°C 표준 코스',
      settingsEn: '30°C standard cycle',
      items: bucketMap.light_normal,
    });
  }
  if (bucketMap.dark_normal.length > 0) {
    buckets.push({
      key: 'dark_normal',
      titleKo: '어두운색 · 데님 일반 세탁',
      titleEn: 'Darks & Denim',
      settingsKo: '찬물 30°C · 뒤집어 세탁 · 밝은 옷과 분리',
      settingsEn: 'Cold 30°C · Wash inside-out · Keep separate from lights',
      items: bucketMap.dark_normal,
    });
  }
  if (bucketMap.spot_clean.length > 0) {
    buckets.push({
      key: 'spot_clean',
      titleKo: '가죽·슈즈 부분 케어',
      titleEn: 'Leather & Specialty Spot Care',
      settingsKo: '세탁기 사용 금지 · 전용 클리너 또는 전문 케어점 이용',
      settingsEn: 'Do not machine wash · Spot clean or leather specialist',
      items: bucketMap.spot_clean,
      recommendedMapService: 'leather_care',
    });
  }

  const conflicts: LaundryConflictWarning[] = [];
  const waterWashCount =
    bucketMap.wool_hand.length + bucketMap.light_normal.length + bucketMap.dark_normal.length;

  if (bucketMap.dry_clean.length > 0 && waterWashCount > 0) {
    const names = bucketMap.dry_clean
      .slice(0, 2)
      .map((e) => e.garment.name)
      .join(', ');
    conflicts.push({
      id: 'dry-clean-mixed',
      severity: 'critical',
      code: 'dry_clean_mixed',
      titleKo: `드라이클리닝 전용 ${bucketMap.dry_clean.length}벌 분리 필요`,
      titleEn: `Separate ${bucketMap.dry_clean.length} dry-clean-only item(s)`,
      detailKo: `${names} 등은 물세탁 시 수축·형태 변형 위험이 높아 세탁기에 넣지 마세요.`,
      detailEn: `${names} risk shrinkage or warping if water-washed.`,
      affectedGarmentIds: bucketMap.dry_clean.map((e) => Number(e.garment.id)),
    });
  }

  if (
    bucketMap.wool_hand.length > 0 &&
    (bucketMap.light_normal.length > 0 || bucketMap.dark_normal.length > 0)
  ) {
    conflicts.push({
      id: 'wool-shrink-risk',
      severity: 'critical',
      code: 'wool_shrink_risk',
      titleKo: `니트·울 섬세 의류 ${bucketMap.wool_hand.length}벌 수축 주의`,
      titleEn: `${bucketMap.wool_hand.length} wool/knit item(s) need separate cycle`,
      detailKo: '보풀이나 수축을 줄이려면 라벨에 따라 손세탁하거나 울 코스로 따로 세탁하세요.',
      detailEn: 'To reduce pilling and shrinkage, follow the label for hand washing or a separate wool cycle.',
      affectedGarmentIds: bucketMap.wool_hand.map((e) => Number(e.garment.id)),
    });
  }

  const bleedRiskItems = resolvedItems.filter(
    (e) =>
      e.care.washMethod !== 'dry_clean_only' &&
      e.care.washMethod !== 'spot_clean' &&
      (e.care.colorBleedRisk === 'high' || e.care.colorGroup === 'denim_indigo')
  );
  const lightDarkBleedFired = bleedRiskItems.length > 0 && bucketMap.light_normal.length > 0;
  if (lightDarkBleedFired) {
    conflicts.push({
      id: 'color-bleed-risk',
      severity: 'critical',
      code: 'color_bleed_risk',
      titleKo: '밝은 옷 + 데님/진한 색 이염 경고',
      titleEn: 'Color transfer warning between darks/denim and lights',
      detailKo: '이염 위험 의류와 화이트·밝은색 의류를 자동으로 분리했습니다. 함께 빨지 마세요.',
      detailEn: 'High bleed-risk items were split from whites and light colors.',
      affectedGarmentIds: [
        ...bleedRiskItems.map((e) => Number(e.garment.id)),
        ...bucketMap.light_normal.map((e) => Number(e.garment.id)),
      ],
    });
  }

  // 한 코스 안에서도 진한 색이 다른 색에, 어두운 색이 밝은 색에 물들 수 있어요. 데님끼리는 함께 빨아요.
  const bleeds = (e: LaundryBucketItem, other: LaundryBucketItem) => {
    const from = washColor(e);
    const to = washColor(other);
    if (from.colorGroup === 'denim_indigo' && to.colorGroup === 'denim_indigo') return false;
    return (
      from.colorBleedRisk === 'high' ||
      from.colorGroup === 'denim_indigo' ||
      (to.colorGroup === 'white_light' && from.colorGroup !== 'white_light')
    );
  };
  const bleedLoad = lightDarkBleedFired
    ? undefined
    : [bucketMap.dark_normal, bucketMap.wool_hand].find((load) =>
        load.some((e) =>
          load.some((other) => other !== e && bleeds(e, other))
        )
      );
  if (bleedLoad) {
    conflicts.push({
      id: 'color-bleed-risk-same-load',
      severity: 'critical',
      code: 'color_bleed_risk',
      titleKo: '함께 빨면 이염될 수 있어요',
      titleEn: 'These colors may bleed onto each other',
      detailKo: '진한 색은 밝은 색이나 다른 색과 따로 빨아 주세요.',
      detailEn: 'Wash deep colors apart from light or different colors.',
      affectedGarmentIds: bleedLoad.map((e) => Number(e.garment.id)),
    });
  }

  const noTumbleItems = resolvedItems.filter(
    (e) =>
      e.care.washMethod !== 'dry_clean_only' &&
      e.care.washMethod !== 'spot_clean' &&
      (e.care.tumbleDry === 'no_tumble_flat' || e.care.tumbleDry === 'no_tumble_hang')
  );
  if (noTumbleItems.length > 0) {
    conflicts.push({
      id: 'no-tumble-dry',
      severity: 'warning',
      code: 'no_tumble_dry',
      titleKo: `건조기 사용 불가 ${noTumbleItems.length}벌 포함`,
      titleEn: `${noTumbleItems.length} item(s) cannot go in the dryer`,
      detailKo: '건조기를 쓰지 말고 라벨에 적힌 방법대로 자연 건조하세요.',
      detailEn: 'Air-dry as directed on the label. Do not tumble dry.',
      affectedGarmentIds: noTumbleItems.map((e) => Number(e.garment.id)),
    });
  }

  const netItems = resolvedItems.filter(
    (e) =>
      e.care.washMethod !== 'dry_clean_only' &&
      e.care.washMethod !== 'spot_clean' &&
      e.care.needsLaundryNet
  );
  if (netItems.length > 0) {
    conflicts.push({
      id: 'laundry-net-tip',
      severity: 'warning',
      code: 'laundry_net_required',
      titleKo: `세탁망 권장 ${netItems.length}벌`,
      titleEn: `Use mesh laundry bag for ${netItems.length} item(s)`,
      detailKo: '니트·속옷·섬세 원단은 세탁망에 넣어 원단 늘어남과 걸림을 예방하세요.',
      detailEn: 'Place knits and delicates inside a mesh bag to protect fibers.',
      affectedGarmentIds: netItems.map((e) => Number(e.garment.id)),
    });
  }

  const singleBucket = buckets.length === 1 ? buckets[0] : null;
  const hasUnknownColor = [bucketMap.light_normal, bucketMap.dark_normal, bucketMap.wool_hand].some(
    (load) => load.length >= 2 && load.some((e) => washColor(e).colorUnknown)
  );
  // 따로 빨라고 적힌 옷과, 손세탁과 울 코스가 섞인 묶음은 한 번에 빨지 않아요.
  const needsSeparateLoads =
    [bucketMap.light_normal, bucketMap.dark_normal, bucketMap.wool_hand].some(
      (load) => load.length >= 2 && load.some((e) => WASH_ALONE_RE.test(careTipText(e.garment)))
    ) || new Set(bucketMap.wool_hand.map((e) => e.care.washMethod)).size > 1;
  const hasCriticalConflict = conflicts.some((c) => c.severity === 'critical');
  const isSingleWashableBucket =
    singleBucket !== null &&
    (singleBucket.key === 'light_normal' ||
      singleBucket.key === 'dark_normal' ||
      singleBucket.key === 'wool_hand');
  const canWashTogether = Boolean(
    !needsCheck && isSingleWashableBucket && !hasCriticalConflict && !hasUnknownColor && !needsSeparateLoads
  );

  let headlineKo: string;
  let headlineEn: string;
  if (canWashTogether) {
    if (list.length === 1) {
      headlineKo = '이 옷은 아래 코스로 세탁하면 돼요. 세탁 전에 라벨을 확인하세요.';
      headlineEn = 'Wash this item on the course below. Check the care label first.';
    } else {
      headlineKo = `${list.length}벌은 한 코스로 함께 세탁할 수 있어요. 세탁 전에 라벨을 확인하세요.`;
      headlineEn = `${list.length} items can go in one wash. Check the care labels first.`;
    }
  } else if (needsCheck) {
    if (unknownCareCount > 0) {
      headlineKo = `${unknownCareCount}벌은 소재를 몰라서 세탁 방법을 정하지 못했어요. 세탁 라벨을 확인하세요.`;
      headlineEn = `${unknownCareCount} ${unknownCareCount === 1 ? 'item has' : 'items have'} no fabric information. Check the care labels before washing.`;
    } else {
      headlineKo = '세탁 방법을 확인해야 하는 옷이 있어요.';
      headlineEn = 'Check the care labels before washing.';
    }
  } else if (singleBucket?.key === 'dry_clean') {
    headlineKo = '물세탁하지 말고 세탁소에 맡기세요. 세탁 라벨도 확인하세요.';
    headlineEn = 'Do not wash in water. Take to a dry cleaner and check the care label.';
  } else if (singleBucket?.key === 'spot_clean') {
    headlineKo = '세탁기에 넣지 말고 부분 세탁하세요. 세탁 라벨도 확인하세요.';
    headlineEn = 'Do not machine wash. Spot clean and check the care label.';
  } else if (singleBucket && needsSeparateLoads) {
    headlineKo = '따로 빨아야 하는 옷이 있어요. 세탁 라벨을 확인하세요.';
    headlineEn = 'Some items need their own wash. Check the care labels.';
  } else if (singleBucket && hasUnknownColor) {
    headlineKo = '이염될 색인지 알 수 없는 옷이 있어요. 세탁 라벨을 확인하고 따로 빨아 주세요.';
    headlineEn = 'Some items may or may not bleed color. Check the care labels and wash them separately.';
  } else if (singleBucket) {
    headlineKo = '이염될 수 있는 옷이 있어요. 따로 빨아 주세요.';
    headlineEn = 'Some items may bleed color. Wash them separately.';
  } else {
    headlineKo = `${list.length}벌 중 분리 세탁이 필요한 항목이 있어 ${buckets.length}개 코스로 자동 분류했습니다.`;
    headlineEn = `${list.length} item(s) auto-sorted into ${buckets.length} separate care courses.`;
  }

  return {
    totalCount: list.length,
    buckets,
    conflicts,
    canWashTogether,
    headlineKo,
    headlineEn,
  };
}

function parseJsonIdArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function addPositiveGarmentIds(values: unknown[], target: Set<number>): void {
  for (const raw of values) {
    const idVal = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).id : raw;
    if (typeof idVal === 'boolean' || idVal === null || idVal === undefined || idVal === '') {
      continue;
    }
    const n = Number(idVal);
    if (Number.isFinite(n) && n > 0) target.add(n);
  }
}

/**
 * Extracts unique garment IDs worn within the last `days` days from Calendar logs + outfits.
 */
export function extractRecentCalendarGarmentIds(
  calendarLogs: Record<string, any>[],
  outfits: Record<string, any>[],
  days = 7,
  todayIso?: string
): number[] {
  const safeLogs = Array.isArray(calendarLogs) ? calendarLogs : [];
  const safeOutfits = Array.isArray(outfits) ? outfits : [];
  if (safeLogs.length === 0) return [];

  const todayStr =
    todayIso && isValidIsoCalendarDate(todayIso) ? String(todayIso).trim() : getLocalTodayIso();
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const cutoffStr = new Date(Date.UTC(ty, tm - 1, td) - Math.max(1, days) * 86_400_000)
    .toISOString()
    .slice(0, 10);

  const outfitById = new Map<number, Record<string, any>>();
  for (const o of safeOutfits) {
    const id = Number(o?.id);
    if (Number.isFinite(id) && id > 0) outfitById.set(id, o);
  }

  const garmentIds = new Set<number>();
  for (const log of safeLogs) {
    if (!log || typeof log !== 'object') continue;
    // Match /calendar and demoCalendarStore: blank status defaults to worn.
    const status = String(log.status ?? '').trim().toLowerCase() || 'worn';
    if (status !== 'worn') continue;
    const wornDate = String(log.worn_date || '').trim();
    if (!isValidIsoCalendarDate(wornDate)) continue;
    if (wornDate < cutoffStr || wornDate > todayStr) continue;

    // What was worn that day comes first; the outfit is asked only when the day kept no garments,
    // because the outfit may have been changed since.
    const wornIds = new Set<number>();
    addPositiveGarmentIds(parseJsonIdArray(log.garment_ids), wornIds);
    addPositiveGarmentIds(parseJsonIdArray(log.item_ids), wornIds);
    if (wornIds.size === 0 && Array.isArray(log.items)) {
      addPositiveGarmentIds(log.items, wornIds);
    }
    if (wornIds.size === 0) {
      const outfitId = Number(log.outfit_id);
      const outfit = Number.isFinite(outfitId) && outfitId > 0 ? outfitById.get(outfitId) : null;
      if (outfit) {
        addPositiveGarmentIds(parseJsonIdArray(outfit.item_ids), wornIds);
        if (wornIds.size === 0 && Array.isArray(outfit.items)) {
          addPositiveGarmentIds(outfit.items, wornIds);
        }
      }
    }
    for (const id of wornIds) garmentIds.add(id);
  }

  return Array.from(garmentIds);
}
