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

function buildStylingWeatherContext(weather: StudioWeatherData | null | undefined): StylingWeatherContext {
  const avgTemp =
    typeof weather?.avgTemp === 'number' && Number.isFinite(weather.avgTemp)
      ? weather.avgTemp
      : typeof weather?.tempMin === 'number' && typeof weather?.tempMax === 'number'
        ? Math.round(weather.tempMin * 0.45 + weather.tempMax * 0.55)
        : 13;
  const tempMin = typeof weather?.tempMin === 'number' ? weather.tempMin : avgTemp - 4;
  const tempMax = typeof weather?.tempMax === 'number' ? weather.tempMax : avgTemp + 4;
  const diurnalSwing = tempMax - tempMin;
  const isRainy = Boolean(
    weather?.isRainy || weather?.isRaining || weather?.scenarioKey === 'rainy_cool'
  );
  const isSnowy = Boolean(weather?.isSnowy || weather?.scenarioKey === 'snowy_winter');
  const isWindy = Boolean(weather?.isWindy || weather?.scenarioKey === 'windy_gale');
  const needOuter =
    (tempMax < 23 && (avgTemp <= 19 || diurnalSwing >= 8)) || isRainy || isWindy || isSnowy;
  const needWarmAcc = avgTemp <= 9 || (isWindy && avgTemp <= 15);
  const targetDateStr = weather?.date || getLocalDateKey();

  return {
    avgTemp,
    tempMin,
    tempMax,
    diurnalSwing,
    precipProb: Number(weather?.precipProb ?? (isRainy ? 70 : 10)),
    windSpeed: Number(weather?.windSpeed ?? (isWindy ? 25 : 8)),
    cityKey: weather?.cityKey || 'seoul',
    cityName: weather?.cityName || '서울',
    condition: weather?.condition || '맑음',
    isRainy,
    isSnowy,
    isWindy,
    needOuter,
    needWarmAcc,
    hasColdWindAlert:
      weather?.scenarioKey === 'windy_gale' || weather?.scenarioKey === 'winter_cold',
    hasRainStormAlert: weather?.scenarioKey === 'rainy_cool',
    hasSnowIceAlert: weather?.scenarioKey === 'snowy_winter',
    hasExtremeHeatAlert: weather?.scenarioKey === 'summer_heatwave',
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

function recordLook1CoreIds(
  usedCoreIdsInLook1: Set<number>,
  items: readonly (StudioGarmentLike | null | undefined)[] | null | undefined
): void {
  for (const it of items || []) {
    if (it?.id != null) {
      usedCoreIdsInLook1.add(Number(it.id));
    }
  }
}

function buildLocalFallbackLook(params: {
  rawRec: StudioRecommendationLike | null;
  idx: number;
  styleKey: string;
  preset: LookPresetMeta;
  weatherCtx: StylingWeatherContext;
  wearable: readonly StudioGarmentLike[];
  clientCooldownCtx: ReturnType<typeof extractCooldownContext>;
  usedCoreIdsInLook1: Set<number>;
  personalColorKey: string;
  closetOwner: string;
  tpoCategory: string;
  allowOutdoorUmbrella: boolean;
  isPremium: boolean;
}): CuratedStudioRecommendation {
  const {
    rawRec,
    idx,
    styleKey,
    preset,
    weatherCtx,
    wearable,
    clientCooldownCtx,
    usedCoreIdsInLook1,
    personalColorKey,
    closetOwner,
    tpoCategory,
    allowOutdoorUmbrella,
    isPremium,
  } = params;

  const { candidates } = generateStyledLookCandidates({
    weatherCtx,
    garments: [...wearable],
    presetKey: styleKey,
    lookId: rawRec?.id || (idx === 0 ? 'commute' : 'daily'),
    lookIdx: idx,
    cooldownCtx: clientCooldownCtx,
    crossLookExcludeIds: idx === 1 ? usedCoreIdsInLook1 : new Set(),
    personalColorKey,
    targetDateStr: weatherCtx.targetDateStr,
    closetOwner,
    tpoCategory,
    maxCandidates: 8,
  });

  const selectedVariants = (
    selectDistinctVariantsFromCandidates(candidates, {
      targetDateStr: weatherCtx.targetDateStr,
      closetOwner,
      presetKey: styleKey,
      cityKey: weatherCtx.cityKey,
      count: 3,
    }) as StudioRecommendationVariant[]
  ).map((cand) => {
    if (allowOutdoorUmbrella) return cand;
    const nextSlotMap = { ...(cand.loadoutBySlot || {}), umbrella: null, acc_umbrella: null };
    const nextItems = (cand.items || []).filter((g) => !isUmbrellaGarment(g));
    return { ...cand, loadoutBySlot: nextSlotMap, items: nextItems };
  });

  const built = buildLookRecommendationPayload({
    lookId: rawRec?.id || (idx === 0 ? 'commute' : 'daily'),
    lookIdx: idx,
    presetKey: styleKey,
    selectedVariants,
    weatherCtx,
    personalColorKey,
    pcDisplayLabel: personalColorKey,
    bodyMetrics: null,
    isPremium,
  }) as CuratedStudioRecommendation | null;

  if (built && idx === 0) {
    recordLook1CoreIds(usedCoreIdsInLook1, built.items);
  }
  if (built) return built;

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

export function curateStyledRecommendations({
  rawRecs,
  garments,
  weather,
  lookStyleConfig,
  allowOutdoorUmbrella = true,
  isPremium = true,
  closetOwner = 'sample',
  personalColorKey = 'autumn_warm',
  tpoCategory = 'daily',
  gender = null,
}: CurateStyledRecommendationsInput): CuratedStudioRecommendation[] {
  const safeRaw = Array.isArray(rawRecs) ? rawRecs : [];
  const normalizedGender =
    gender === 'female' ? 'female' : gender === 'male' ? 'male' : null;
  const rawWearable = (Array.isArray(garments) ? garments : []).filter(
    (g) => isWearableStudioGarment(g) && !isSwimwearGarment(g)
  );
  const genderWearable = normalizedGender
    ? rawWearable.filter((g) => doesGarmentMatchProfileGender(g, normalizedGender))
    : rawWearable;
  const wearable = genderWearable.length > 0 ? genderWearable : rawWearable;
  const lookStyles = [
    lookStyleConfig?.look1Style || DEFAULT_LOOK_STYLE_CONFIG.look1Style,
    lookStyleConfig?.look2Style || DEFAULT_LOOK_STYLE_CONFIG.look2Style,
  ];

  if (wearable.length === 0) {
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

  const weatherCtx = buildStylingWeatherContext(weather);
  const usedCoreIdsInLook1 = new Set<number>();
  const clientCooldownCtx = extractCooldownContext([], weatherCtx.targetDateStr);

  return lookStyles.map((styleKey, idx) => {
    const preset = LOOK_STYLE_PRESETS.find((p) => p.key === styleKey) || LOOK_STYLE_PRESETS[0];
    const rawRec = safeRaw[idx] || null;
    const rawPreset = rawRec ? normalizeRecommendationPresetKey(rawRec, '') : '';
    const rawMatchedPreset = Boolean(
      rawRec &&
        rawPreset === styleKey &&
        Array.isArray(rawRec.items) &&
        rawRec.items.length > 0 &&
        isRawRecGenderSafe(rawRec, normalizedGender, genderWearable.length)
    );

    if (rawMatchedPreset && rawRec) {
      const normalizedVariants = normalizeServerVariants(rawRec, preset, isPremium);
      const hasHydratedPremiumVariants =
        !isPremium ||
        normalizedVariants.every(
          (v, vIdx) => vIdx === 0 || !v.available || Array.isArray(v.items)
        );
      if (hasHydratedPremiumVariants) {
        if (idx === 0) {
          recordLook1CoreIds(usedCoreIdsInLook1, rawRec.items);
        }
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
    }

    return buildLocalFallbackLook({
      rawRec,
      idx,
      styleKey,
      preset,
      weatherCtx,
      wearable,
      clientCooldownCtx,
      usedCoreIdsInLook1,
      personalColorKey,
      closetOwner,
      tpoCategory,
      allowOutdoorUmbrella,
      isPremium,
    });
  });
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
  originalVariantItemIds,
}: StudioOutfitExplanationInput): ReturnType<typeof buildOutfitExplanation> | null {
  if (!explanationPopupOpen) return null;
  const resolvedStyleKey =
    effectiveActiveRec?.styleKey ||
    effectiveActiveRec?.presetKey ||
    effectiveActiveRec?.stylePreset ||
    (activeLookIdx === 1 ? lookStyleConfig.look2Style : lookStyleConfig.look1Style);
  return buildOutfitExplanation({
    rec: effectiveActiveRec,
    variant: activeVariantObj,
    equippedSlots: slots,
    weather,
    lookIdx: activeLookIdx,
    variantIdx: activeVariantIdx,
    styleKey: resolvedStyleKey,
    outfitTitle:
      outfitTitle.trim() ||
      localizeOutfitTitle(activeVariantObj?.title || effectiveActiveRec?.title, lang) ||
      '',
    isCustomEdited: isActiveVariantCustomEdited,
    originalVariantItemIds,
  });
}
