import {
  isSwimwearGarment,
  isUmbrellaGarment,
  isWearableStudioGarment,
} from '../../services/fittingRenderer.ts';
import { buildOutfitExplanation } from '../../shared/outfitExplanationBuilder.js';
import {
  VALID_LOOK_STYLE_KEYS,
  VARIANT_SLOT_META,
  applyPaywallToRecommendations,
  buildLookRecommendationPayload,
  extractCooldownContext,
  generateStyledLookCandidates,
  normalizeRecommendationPresetKey,
  selectDistinctVariantsFromCandidates,
} from '../../shared/outfitStylingEngine.js';
import { doesGarmentMatchProfileGender } from '../../shared/underwearStylingEngine.js';
import { localizeOutfitTitle } from '../../utils/i18n.ts';
import { getLocalDateKey } from '../../utils/tomorrowPromptPolicy.ts';
import {
  DEFAULT_LOOK_STYLE_CONFIG,
  LOOK_STYLE_PRESETS,
  LOOK_STYLE_STORAGE_KEY,
  type LookStyleConfig,
} from './outfitStudioConstants.ts';
import type { StudioGarmentLike, StudioWeatherData } from './outfitStudioFormatters.ts';
import type { StudioSlotsMap, WeatherRecommendationLike } from './outfitStudioSlots.ts';

export interface LookPresetMeta {
  readonly key: string;
  readonly ko: string;
  readonly en: string;
}

export interface StudioRecommendationVariant extends WeatherRecommendationLike {
  readonly id?: string;
  readonly variantIndex?: number;
  readonly slotNumber?: number;
  readonly available?: boolean;
  readonly locked?: boolean;
  readonly tagKo?: string;
  readonly tagEn?: string;
  readonly title?: string | null;
  readonly titleEn?: string | null;
  readonly directorTitleKo?: string | null;
  readonly directorTitleEn?: string | null;
  readonly itemIds?: readonly number[];
  readonly rationale?: string;
  readonly [key: string]: unknown;
}

export interface StudioRecommendationLike extends WeatherRecommendationLike {
  readonly id?: string;
  readonly title?: string | null;
  readonly titleEn?: string | null;
  readonly directorTitleKo?: string | null;
  readonly directorTitleEn?: string | null;
  readonly rationale?: string;
  readonly stylePreset?: string;
  readonly presetKey?: string;
  readonly styleKey?: string;
  readonly presetLabelKo?: string;
  readonly presetLabelEn?: string;
  readonly itemIds?: readonly number[];
  readonly variants?: readonly StudioRecommendationVariant[];
  readonly [key: string]: unknown;
}

export interface CuratedStudioRecommendation extends StudioRecommendationLike {
  readonly id: string;
  readonly stylePreset: string;
  readonly presetKey: string;
  readonly styleKey: string;
  readonly presetLabelKo: string;
  readonly presetLabelEn: string;
  readonly variants: readonly StudioRecommendationVariant[];
}

export interface CurateStyledRecommendationsInput {
  readonly rawRecs?: readonly StudioRecommendationLike[] | null;
  readonly garments?: readonly StudioGarmentLike[] | null;
  readonly weather?: StudioWeatherData | null;
  readonly fallbackAvgTemp?: number;
  readonly lookStyleConfig?: Partial<LookStyleConfig> | null;
  readonly allowOutdoorUmbrella?: boolean;
  readonly isPremium?: boolean;
  readonly closetOwner?: string;
  readonly personalColorKey?: string;
  readonly tpoCategory?: string;
  readonly gender?: string | null;
}

export interface ActiveVariantCustomEditedInput {
  readonly userEditedFromRec: boolean;
  readonly effectiveActiveRec: StudioRecommendationLike | null | undefined;
  readonly originalVariantItemIds: ReadonlySet<number>;
  readonly slots: Partial<StudioSlotsMap> | null | undefined;
}

export interface StudioOutfitExplanationInput {
  readonly explanationPopupOpen: boolean;
  readonly effectiveActiveRec: StudioRecommendationLike | null | undefined;
  readonly activeVariantObj: StudioRecommendationVariant | StudioRecommendationLike | null | undefined;
  readonly slots: Partial<StudioSlotsMap>;
  readonly weather: StudioWeatherData | null | undefined;
  readonly activeLookIdx: number;
  readonly activeVariantIdx: number;
  readonly lookStyleConfig: LookStyleConfig;
  readonly outfitTitle: string;
  readonly lang: string;
  readonly isActiveVariantCustomEdited: boolean;
  readonly isDemoShowcaseOutfitEquipped?: boolean;
  readonly originalVariantItemIds: ReadonlySet<number>;
}

interface StylingWeatherContext {
  readonly avgTemp: number;
  readonly tempMin: number;
  readonly tempMax: number;
  readonly diurnalSwing: number;
  readonly precipProb: number;
  readonly windSpeed: number;
  readonly cityKey: string;
  readonly cityName: string;
  readonly condition: string;
  readonly isRainy: boolean;
  readonly isSnowy: boolean;
  readonly isWindy: boolean;
  readonly needOuter: boolean;
  readonly needWarmAcc: boolean;
  readonly hasColdWindAlert: boolean;
  readonly hasRainStormAlert: boolean;
  readonly hasSnowIceAlert: boolean;
  readonly hasExtremeHeatAlert: boolean;
  readonly targetDateStr: string;
}

export function readStoredLookStyleConfig(): LookStyleConfig {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_LOOK_STYLE_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(LOOK_STYLE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOOK_STYLE_CONFIG };
    const parsed: unknown = JSON.parse(raw);
    const record = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    const look1Style =
      typeof record.look1Style === 'string' && VALID_LOOK_STYLE_KEYS.has(record.look1Style)
        ? record.look1Style
        : DEFAULT_LOOK_STYLE_CONFIG.look1Style;
    const look2Style =
      typeof record.look2Style === 'string' && VALID_LOOK_STYLE_KEYS.has(record.look2Style)
        ? record.look2Style
        : DEFAULT_LOOK_STYLE_CONFIG.look2Style;
    return { look1Style, look2Style };
  } catch {
    return { ...DEFAULT_LOOK_STYLE_CONFIG };
  }
}

export function writeStoredLookStyleConfig(nextConfig: LookStyleConfig): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(LOOK_STYLE_STORAGE_KEY, JSON.stringify(nextConfig));
  } catch {
    // ignore storage quota errors
  }
}

export function normalizeServerVariants(
  rawRec: StudioRecommendationLike | null | undefined,
  preset: LookPresetMeta,
  isPremium: boolean
): StudioRecommendationVariant[] {
  const rawVariants = Array.isArray(rawRec?.variants) ? rawRec.variants : [];
  if (rawVariants.length >= 3) {
    const paywalled = applyPaywallToRecommendations(
      [{ ...rawRec, variants: rawVariants }],
      isPremium
    ) as Array<{ variants: StudioRecommendationVariant[] }>;
    return paywalled[0].variants;
  }

  const rawItems = Array.isArray(rawRec?.items) ? rawRec.items : [];
  const primary: StudioRecommendationVariant = {
    id: `${rawRec?.id || 'look'}_v1`,
    variantIndex: 0,
    slotNumber: 1,
    available: rawItems.length > 0,
    locked: false,
    tagKo: VARIANT_SLOT_META[0].tagKo,
    tagEn: VARIANT_SLOT_META[0].tagEn,
    title: rawRec?.title || preset.ko,
    titleEn: rawRec?.titleEn || preset.en,
    directorTitleKo: rawRec?.directorTitleKo || null,
    directorTitleEn: rawRec?.directorTitleEn || null,
    items: rawItems,
    itemIds: rawItems.map((it) => Number(it?.id)),
    loadoutBySlot: rawRec?.loadoutBySlot || {},
    rationale: rawRec?.rationale || '',
  };

  return VARIANT_SLOT_META.map((meta, idx): StudioRecommendationVariant =>
    idx === 0
      ? primary
      : rawVariants[idx]
        ? { ...rawVariants[idx], locked: !isPremium }
        : {
            id: `${rawRec?.id || 'look'}_v${meta.slotNumber}`,
            variantIndex: idx,
            slotNumber: meta.slotNumber,
            available: false,
            locked: !isPremium,
            tagKo: meta.tagKo,
            tagEn: meta.tagEn,
          }
  );
}

function buildStylingWeatherContext(
  weather: StudioWeatherData | null | undefined,
  fallbackAvgTemp = 13
): StylingWeatherContext {
  const isUnknown = weather?.reading === 'pending' || weather?.reading === 'unavailable';
  const avgTemp =
    !isUnknown && typeof weather?.avgTemp === 'number' && Number.isFinite(weather.avgTemp)
      ? weather.avgTemp
      : !isUnknown &&
          typeof weather?.tempMin === 'number' &&
          typeof weather?.tempMax === 'number'
        ? Math.round(weather.tempMin * 0.45 + weather.tempMax * 0.55)
        : fallbackAvgTemp;
  const tempMin =
    !isUnknown && typeof weather?.tempMin === 'number' ? weather.tempMin : avgTemp - 4;
  const tempMax =
    !isUnknown && typeof weather?.tempMax === 'number' ? weather.tempMax : avgTemp + 4;
  const diurnalSwing = tempMax - tempMin;
  const isRainy =
    !isUnknown &&
    Boolean(weather?.isRainy || weather?.isRaining || weather?.scenarioKey === 'rainy_cool');
  const isSnowy = !isUnknown && Boolean(weather?.isSnowy || weather?.scenarioKey === 'snowy_winter');
  const isWindy = !isUnknown && Boolean(weather?.isWindy || weather?.scenarioKey === 'windy_gale');
  const needOuter =
    (tempMax < 23 && (avgTemp <= 19 || diurnalSwing >= 8)) || isRainy || isWindy || isSnowy;
  const needWarmAcc = avgTemp <= 9 || (isWindy && avgTemp <= 15);
  const targetDateStr = weather?.date || getLocalDateKey();

  return {
    avgTemp,
    tempMin,
    tempMax,
    diurnalSwing,
    precipProb: !isUnknown ? Number(weather?.precipProb ?? (isRainy ? 70 : 10)) : 0,
    windSpeed: !isUnknown ? Number(weather?.windSpeed ?? (isWindy ? 25 : 8)) : 0,
    cityKey: weather?.cityKey || 'seoul',
    cityName: weather?.cityName || '서울',
    condition: !isUnknown ? weather?.condition || '' : '',
    isRainy,
    isSnowy,
    isWindy,
    needOuter,
    needWarmAcc,
    hasColdWindAlert:
      !isUnknown &&
      (weather?.scenarioKey === 'windy_gale' || weather?.scenarioKey === 'winter_cold'),
    hasRainStormAlert: !isUnknown && weather?.scenarioKey === 'rainy_cool',
    hasSnowIceAlert: !isUnknown && weather?.scenarioKey === 'snowy_winter',
    hasExtremeHeatAlert: !isUnknown && weather?.scenarioKey === 'summer_heatwave',
    targetDateStr,
  };
}

function isRawRecGenderSafe(
  rawRec: StudioRecommendationLike | null,
  normalizedGender: 'female' | 'male' | null,
  genderWearableCount: number
): boolean {
  if (!normalizedGender || genderWearableCount === 0) return true;
  const itemsSafe = Array.isArray(rawRec?.items)
    ? rawRec.items.every((it) => !it || doesGarmentMatchProfileGender(it, normalizedGender))
    : true;
  const variantsSafe = Array.isArray(rawRec?.variants)
    ? rawRec.variants.every(
        (v) =>
          !Array.isArray(v?.items) ||
          v.items.every(
            (it: StudioGarmentLike | null | undefined) =>
              !it || doesGarmentMatchProfileGender(it, normalizedGender)
          )
      )
    : true;
  return itemsSafe && variantsSafe;
}

interface LocalFallbackLookParams {
  readonly rawRec: StudioRecommendationLike | null;
  readonly idx: number;
  readonly styleKey: string;
  readonly preset: LookPresetMeta;
  readonly weatherCtx: StylingWeatherContext;
  readonly wearable: readonly StudioGarmentLike[];
  readonly clientCooldownCtx: ReturnType<typeof extractCooldownContext>;
  readonly crossLookExcludeIds: ReadonlySet<number>;
  readonly personalColorKey: string;
  readonly closetOwner: string;
  readonly tpoCategory: string;
  readonly allowOutdoorUmbrella: boolean;
  readonly isPremium: boolean;
}

function extractGarmentIdSet(
  items: readonly (StudioGarmentLike | null | undefined)[] | null | undefined
): ReadonlySet<number> {
  const ids = (items || [])
    .filter((it): it is StudioGarmentLike => Boolean(it && it.id != null))
    .map((it) => Number(it.id));
  return new Set(ids);
}

function stripOutdoorUmbrella(
  cand: StudioRecommendationVariant,
  allowOutdoorUmbrella: boolean
): StudioRecommendationVariant {
  if (allowOutdoorUmbrella) return cand;
  const nextSlotMap = { ...(cand.loadoutBySlot || {}), umbrella: null, acc_umbrella: null };
  const nextItems = (cand.items || []).filter((g) => !isUmbrellaGarment(g));
  return { ...cand, loadoutBySlot: nextSlotMap, items: nextItems };
}

function buildEmptyLookFallback(
  rawRec: StudioRecommendationLike | null,
  idx: number,
  styleKey: string,
  preset: LookPresetMeta,
  isPremium: boolean
): CuratedStudioRecommendation {
  return {
    ...(rawRec || {}),
    id: rawRec?.id || `look_${idx + 1}`,
    title: preset.ko,
    stylePreset: styleKey,
    presetKey: styleKey,
    styleKey,
    presetLabelKo: preset.ko,
    presetLabelEn: preset.en,
    items: [],
    itemIds: [],
    loadoutBySlot: {},
    variants: normalizeServerVariants(rawRec, preset, isPremium),
  };
}

function buildEmptyClosetRecommendations(
  safeRaw: readonly StudioRecommendationLike[],
  lookStyles: readonly string[],
  isPremium: boolean
): CuratedStudioRecommendation[] {
  return safeRaw.slice(0, 2).map((rec, idx) => {
    const styleKey = lookStyles[idx] || DEFAULT_LOOK_STYLE_CONFIG.look1Style;
    const preset = LOOK_STYLE_PRESETS.find((p) => p.key === styleKey) || LOOK_STYLE_PRESETS[0];
    return {
      ...rec,
      id: rec?.id || `look_${idx + 1}`,
      stylePreset: styleKey,
      presetKey: styleKey,
      styleKey,
      presetLabelKo: preset.ko,
      presetLabelEn: preset.en,
      variants: normalizeServerVariants(rec, preset, isPremium),
    };
  });
}

function tryPreserveServerDirectorRec(
  rawRec: StudioRecommendationLike | null,
  idx: number,
  styleKey: string,
  preset: LookPresetMeta,
  normalizedGender: 'female' | 'male' | null,
  genderWearableCount: number,
  isPremium: boolean
): CuratedStudioRecommendation | null {
  if (!rawRec || !Array.isArray(rawRec.items) || rawRec.items.length === 0) return null;
  if (normalizeRecommendationPresetKey(rawRec, '') !== styleKey) return null;
  if (!isRawRecGenderSafe(rawRec, normalizedGender, genderWearableCount)) return null;

  const normalizedVariants = normalizeServerVariants(rawRec, preset, isPremium);
  const hasHydratedPremiumVariants =
    !isPremium ||
    normalizedVariants.every((v, vIdx) => vIdx === 0 || !v.available || Array.isArray(v.items));
  if (!hasHydratedPremiumVariants) return null;

  return {
    ...rawRec,
    id: rawRec.id || (idx === 0 ? 'commute' : 'daily'),
    stylePreset: styleKey,
    presetKey: styleKey,
    styleKey,
    presetLabelKo: preset.ko,
    presetLabelEn: preset.en,
    variants: normalizedVariants,
  };
}

function buildLocalFallbackLook(params: LocalFallbackLookParams): CuratedStudioRecommendation {
  const { rawRec, idx, styleKey, preset, weatherCtx, wearable, isPremium } = params;
  const lookId = rawRec?.id || (idx === 0 ? 'commute' : 'daily');

  const { candidates } = generateStyledLookCandidates({
    weatherCtx,
    garments: [...wearable],
    presetKey: styleKey,
    lookId,
    lookIdx: idx,
    cooldownCtx: params.clientCooldownCtx,
    crossLookExcludeIds: new Set(params.crossLookExcludeIds),
    personalColorKey: params.personalColorKey,
    targetDateStr: weatherCtx.targetDateStr,
    closetOwner: params.closetOwner,
    tpoCategory: params.tpoCategory,
    maxCandidates: 8,
  });

  const selectedVariants = (
    selectDistinctVariantsFromCandidates(candidates, {
      targetDateStr: weatherCtx.targetDateStr,
      closetOwner: params.closetOwner,
      presetKey: styleKey,
      cityKey: weatherCtx.cityKey,
      count: 3,
    }) as StudioRecommendationVariant[]
  ).map((cand) => stripOutdoorUmbrella(cand, params.allowOutdoorUmbrella));

  const built = buildLookRecommendationPayload({
    lookId,
    lookIdx: idx,
    presetKey: styleKey,
    selectedVariants,
    weatherCtx,
    personalColorKey: params.personalColorKey,
    pcDisplayLabel: params.personalColorKey,
    bodyMetrics: null,
    isPremium,
  }) as CuratedStudioRecommendation | null;

  return built || buildEmptyLookFallback(rawRec, idx, styleKey, preset, isPremium);
}

function resolveCuratedLook(params: {
  rawRec: StudioRecommendationLike | null;
  idx: number;
  styleKey: string;
  normalizedGender: 'female' | 'male' | null;
  genderWearableCount: number;
  weatherCtx: StylingWeatherContext;
  wearable: readonly StudioGarmentLike[];
  clientCooldownCtx: ReturnType<typeof extractCooldownContext>;
  crossLookExcludeIds: ReadonlySet<number>;
  personalColorKey: string;
  closetOwner: string;
  tpoCategory: string;
  allowOutdoorUmbrella: boolean;
  isPremium: boolean;
}): CuratedStudioRecommendation {
  const preset = LOOK_STYLE_PRESETS.find((p) => p.key === params.styleKey) || LOOK_STYLE_PRESETS[0];
  const preserved = tryPreserveServerDirectorRec(
    params.rawRec,
    params.idx,
    params.styleKey,
    preset,
    params.normalizedGender,
    params.genderWearableCount,
    params.isPremium
  );
  return preserved || buildLocalFallbackLook({ ...params, preset });
}

function resolveWearableGarmentPool(
  garments: readonly StudioGarmentLike[] | null | undefined,
  gender: string | null | undefined
): {
  readonly normalizedGender: 'female' | 'male' | null;
  readonly wearable: readonly StudioGarmentLike[];
  readonly genderWearableCount: number;
} {
  const normalizedGender =
    gender === 'female' ? 'female' : gender === 'male' ? 'male' : null;
  const rawWearable = (Array.isArray(garments) ? garments : []).filter(
    (g) => isWearableStudioGarment(g) && !isSwimwearGarment(g)
  );
  const genderWearable = normalizedGender
    ? rawWearable.filter((g) => doesGarmentMatchProfileGender(g, normalizedGender))
    : rawWearable;
  return {
    normalizedGender,
    wearable: genderWearable.length > 0 ? genderWearable : rawWearable,
    genderWearableCount: genderWearable.length,
  };
}

export function curateStyledRecommendations(
  input: CurateStyledRecommendationsInput
): CuratedStudioRecommendation[] {
  const safeRaw = Array.isArray(input.rawRecs) ? input.rawRecs : [];
  const isPremium = input.isPremium ?? true;
  const lookStyles = [
    input.lookStyleConfig?.look1Style || DEFAULT_LOOK_STYLE_CONFIG.look1Style,
    input.lookStyleConfig?.look2Style || DEFAULT_LOOK_STYLE_CONFIG.look2Style,
  ];
  const { normalizedGender, wearable, genderWearableCount } = resolveWearableGarmentPool(
    input.garments,
    input.gender
  );
  if (wearable.length === 0) {
    return buildEmptyClosetRecommendations(safeRaw, lookStyles, isPremium);
  }

  const weatherCtx = buildStylingWeatherContext(input.weather, input.fallbackAvgTemp);
  const shared = {
    normalizedGender,
    genderWearableCount,
    weatherCtx,
    wearable,
    clientCooldownCtx: extractCooldownContext([], weatherCtx.targetDateStr),
    personalColorKey: input.personalColorKey ?? 'autumn_warm',
    closetOwner: input.closetOwner ?? 'sample',
    tpoCategory: input.tpoCategory ?? 'daily',
    allowOutdoorUmbrella: input.allowOutdoorUmbrella ?? true,
    isPremium,
  };
  const look1 = resolveCuratedLook({
    ...shared,
    rawRec: safeRaw[0] || null,
    idx: 0,
    styleKey: lookStyles[0],
    crossLookExcludeIds: new Set(),
  });
  const look2 = resolveCuratedLook({
    ...shared,
    rawRec: safeRaw[1] || null,
    idx: 1,
    styleKey: lookStyles[1],
    crossLookExcludeIds: extractGarmentIdSet(look1.items),
  });
  return [look1, look2];
}

export function computeIsActiveVariantCustomEdited({
  userEditedFromRec,
  effectiveActiveRec,
  originalVariantItemIds,
  slots,
}: ActiveVariantCustomEditedInput): boolean {
  if (!userEditedFromRec || !effectiveActiveRec || originalVariantItemIds.size === 0) {
    return false;
  }
  const currentIds = new Set(
    Object.values(slots || {})
      .filter((g): g is StudioGarmentLike => Boolean(g))
      .map((g) => Number(g.id))
      .filter((n) => Number.isFinite(n) && n > 0)
  );
  if (currentIds.size !== originalVariantItemIds.size) return true;
  for (const id of currentIds) {
    if (!originalVariantItemIds.has(id)) return true;
  }
  return false;
}

export function buildStudioOutfitExplanation({
  explanationPopupOpen,
  effectiveActiveRec,
  activeVariantObj,
  slots,
  weather,
  activeLookIdx,
  activeVariantIdx,
  lookStyleConfig,
  outfitTitle,
  lang,
  isActiveVariantCustomEdited,
  isDemoShowcaseOutfitEquipped = false,
  originalVariantItemIds,
}: StudioOutfitExplanationInput): ReturnType<typeof buildOutfitExplanation> | null {
  if (!explanationPopupOpen) return null;
  const resolvedStyleKey =
    effectiveActiveRec?.styleKey ||
    effectiveActiveRec?.presetKey ||
    effectiveActiveRec?.stylePreset ||
    (activeLookIdx === 1 ? lookStyleConfig.look2Style : lookStyleConfig.look1Style);
  return buildOutfitExplanation({
    // 샘플 첫 코디는 날씨 추천 문구 대신 실제 착용한 옷으로 해설을 만든다.
    rec: isDemoShowcaseOutfitEquipped ? null : effectiveActiveRec,
    variant: isDemoShowcaseOutfitEquipped ? null : activeVariantObj,
    isShowcase: isDemoShowcaseOutfitEquipped,
    equippedSlots: slots,
    weather,
    lookIdx: activeLookIdx,
    variantIdx: activeVariantIdx,
    styleKey: resolvedStyleKey,
    outfitTitle:
      outfitTitle.trim() ||
      (!isDemoShowcaseOutfitEquipped && localizeOutfitTitle(activeVariantObj?.title || effectiveActiveRec?.title, lang)) ||
      '',
    isCustomEdited: !isDemoShowcaseOutfitEquipped && isActiveVariantCustomEdited,
    originalVariantItemIds,
  });
}
