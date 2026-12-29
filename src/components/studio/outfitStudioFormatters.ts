import type { GarmentRecord } from '../../contracts/carbonDesignContract.ts';
import { getDayMeanTemp, getKnownStudioTemps, type StudioKnownTemps } from '../../utils/studioKnownTemps.ts';
import {
  mapGarmentToFittingSlot,
  resolveParentFittingTab,
} from '../../services/fittingRenderer.ts';
import { CITY_COORDS, inferBagCarrySpec, isBagGarmentItem } from '../../shared/garmentTaxonomy.js';
import {
  localizeBrandName,
  localizeColorName,
  localizeGarmentName,
  localizeMaterialLabel,
  localizeOutfitTitle,
  tx,
} from '../../utils/i18n.ts';
import {
  BAG_CARRY_LABELS,
  CITY_EN_NAMES,
  DAILY_KEYWORDS_RE,
  FORMAL_KEYWORDS_RE,
  HANGUL_CHAR_RE,
  INSPECTOR_MATERIAL_RULES,
  OFFICE_KEYWORDS_RE,
  PARENT_CATEGORY_HEADER_LABELS,
  SCENARIO_WEATHER_PRESETS,
  SEASON_DISPLAY_MAP,
  SEASON_TOKEN_ALIAS,
  STUDIO_DRAWER_BATCH_CONFIG,
  SUBCATEGORY_DISPLAY_MAP,
  type BagCarryStyleKey,
  type ScenarioWeatherPresetKey,
  type StudioCityOption,
  LIVE_WEATHER_FALLBACK_DEFAULTS,
} from './outfitStudioConstants.ts';

export { getDayMeanTemp, getKnownStudioTemps, type StudioKnownTemps };

export interface GarmentDetailsLike {
  readonly belt_compatible?: boolean;
  readonly waist_type?: string | null;
}

export interface StudioGarmentLike extends Partial<GarmentRecord> {
  occasion?: string | null;
  garment_details?: GarmentDetailsLike | null;
  garment_details_json?: string | null;
  has_strap?: boolean | number | string | null;
  bag_carry_style?: string | null;
  gender?: string | null;
  target_gender?: string | null;
  is_wishlist?: boolean | number;
  __pairingItems?: readonly StudioGarmentLike[];
}

export interface GarmentInspectorSpecs {
  readonly displayName: string;
  readonly brandLabel: string;
  readonly subcategoryLabel: string;
  readonly colorHex: string;
  readonly colorLabel: string;
  readonly materialLabel: string;
  readonly seasonLabel: string;
}

export interface BagCarryBadge {
  readonly strapBadge: 'strap' | 'no-strap';
  readonly carryStyle: BagCarryStyleKey;
  readonly label: string;
}

export type StudioWeatherReading = 'live' | 'scenario' | 'pending' | 'unavailable';

export interface StudioWeatherRequestKeyInput {
  readonly scenarioKey: string;
  readonly dayTarget: string;
  readonly localDateKey: string;
  readonly cityKey?: string | null;
  readonly selectedPlace?: {
    readonly lat?: number | null;
    readonly lng?: number | null;
    readonly name?: string;
    readonly timezone?: string;
  } | null;
  readonly gpsCoords?: {
    readonly lat?: number | null;
    readonly lon?: number | null;
    readonly label?: string;
    readonly timezone?: string;
  } | null;
}

export interface StudioWeatherData {
  readonly reading?: StudioWeatherReading;
  readonly requestKey?: string;
  readonly source?: 'google' | 'open-meteo' | string;
  readonly hourlySource?: 'google' | 'open-meteo' | string;
  readonly cityKey?: string;
  readonly cityName?: string;
  readonly condition?: string;
  readonly date?: string;
  readonly dayTarget?: string;
  readonly scenarioKey?: string;
  readonly currentTemp?: number;
  readonly tempC?: number;
  readonly tempMin?: number;
  readonly tempMax?: number;
  readonly avgTemp?: number;
  readonly precipProb?: number | null;
  readonly windSpeed?: number | null;
  readonly humidity?: number | null;
  readonly uvIndex?: number;
  readonly weatherTip?: string;
  readonly weatherTipEn?: string;
  readonly sunrise?: string | null;
  readonly sunset?: string | null;
  readonly isSimulated?: boolean;
  readonly fallbackUsed?: boolean;
  readonly weatherUnavailable?: boolean;
  readonly isRainy?: boolean;
  readonly isRaining?: boolean;
  readonly isSnowy?: boolean;
  readonly isWindy?: boolean;
  readonly hasSnowIceAlert?: boolean;
  readonly hasExtremeHeatAlert?: boolean;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly timezone?: string;
  readonly [key: string]: unknown;
}

function hasFiniteTempValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function buildStudioWeatherRequestKey(input: StudioWeatherRequestKeyInput): string {
  let placePart = input.cityKey || 'seoul';
  if (
    input.selectedPlace &&
    typeof input.selectedPlace.lat === 'number' &&
    Number.isFinite(input.selectedPlace.lat) &&
    typeof input.selectedPlace.lng === 'number' &&
    Number.isFinite(input.selectedPlace.lng)
  ) {
    placePart = `place:${input.selectedPlace.lat.toFixed(2)},${input.selectedPlace.lng.toFixed(2)}`;
  } else if (
    input.cityKey === 'gps' &&
    input.gpsCoords &&
    typeof input.gpsCoords.lat === 'number' &&
    Number.isFinite(input.gpsCoords.lat) &&
    typeof input.gpsCoords.lon === 'number' &&
    Number.isFinite(input.gpsCoords.lon)
  ) {
    placePart = `gps:${input.gpsCoords.lat.toFixed(2)},${input.gpsCoords.lon.toFixed(2)}`;
  }
  return `${input.scenarioKey}|${input.dayTarget}|${input.localDateKey}|${placePart}`;
}

export interface CalendarWeatherRecordOptions {
  readonly recordDateKey: string;
  readonly todayKey: string;
}

export function resolveCalendarWeatherRecord(
  weather: StudioWeatherData | null | undefined,
  options: CalendarWeatherRecordOptions
): { readonly weather_summary: string; readonly temp_c: number | null } {
  const recordDateKey =
    typeof options?.recordDateKey === 'string' ? options.recordDateKey.trim() : '';
  const weatherDate = typeof weather?.date === 'string' ? weather.date.trim() : '';
  if (
    weather?.reading !== 'live' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(recordDateKey) ||
    !weatherDate ||
    weatherDate !== recordDateKey ||
    // 오늘 기록에는 오늘 날씨만 붙여요. 자정을 넘긴 '내일 예보'는 날짜가 같아도 쓰지 않아요.
    (recordDateKey === options.todayKey && weather.dayTarget === 'tomorrow')
  ) {
    return { weather_summary: '', temp_c: null };
  }
  return {
    weather_summary: typeof weather.condition === 'string' ? weather.condition : '',
    temp_c: getDayMeanTemp(weather),
  };
}

export interface StudioCityDisplayInput {
  readonly selectedPlace?: {
    readonly name?: string | null;
    readonly tpoLabelKo?: string | null;
    readonly tpoLabelEn?: string | null;
  } | null;
  readonly cityKey: string;
  readonly gpsCoords?: { readonly label?: string | null } | null;
  readonly cities: readonly StudioCityOption[];
  readonly weather?: StudioWeatherData | null;
  readonly lang: string;
}

function matchesDailyOccasion(formality: string, occasionRaw: string, blob: string): boolean {
  if (formality === 'casual' || formality === 'sport') return true;
  if (
    occasionRaw.includes('daily') ||
    occasionRaw.includes('데일리') ||
    occasionRaw.includes('casual')
  ) {
    return true;
  }
  if (DAILY_KEYWORDS_RE.test(blob)) return true;
  return !formality && !FORMAL_KEYWORDS_RE.test(blob);
}

function matchesOfficeOccasion(formality: string, occasionRaw: string, blob: string): boolean {
  if (formality === 'smart') return true;
  if (
    occasionRaw.includes('office') ||
    occasionRaw.includes('오피스') ||
    occasionRaw.includes('business') ||
    occasionRaw.includes('출근')
  ) {
    return true;
  }
  return OFFICE_KEYWORDS_RE.test(blob);
}

function matchesFormalOccasion(formality: string, occasionRaw: string, blob: string): boolean {
  if (formality === 'formal') return true;
  if (
    occasionRaw.includes('formal') ||
    occasionRaw.includes('포멀') ||
    occasionRaw.includes('하객') ||
    occasionRaw.includes('정장')
  ) {
    return true;
  }
  return FORMAL_KEYWORDS_RE.test(blob);
}

export function doesGarmentMatchOccasion(
  garment: StudioGarmentLike | null | undefined,
  occasionFilter?: string | null
): boolean {
  if (!occasionFilter || occasionFilter === 'all') return true;
  if (!garment) return false;

  const formality = String(garment.formality || '')
    .trim()
    .toLowerCase();
  const occasionRaw = String(garment.occasion || '')
    .trim()
    .toLowerCase();
  const blob = [
    garment.occasion,
    garment.subcategory,
    garment.name,
    garment.name_en,
    garment.fabric,
    garment.brand,
  ]
    .filter(Boolean)
    .join(' ');

  if (occasionFilter === 'daily') return matchesDailyOccasion(formality, occasionRaw, blob);
  if (occasionFilter === 'office') return matchesOfficeOccasion(formality, occasionRaw, blob);
  if (occasionFilter === 'formal') return matchesFormalOccasion(formality, occasionRaw, blob);
  return true;
}

export function normalizeSeasonToken(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return SEASON_TOKEN_ALIAS[s.toLowerCase()] || s;
}

export function parseSeasons(rawSeasons: unknown): string[] {
  if (Array.isArray(rawSeasons)) {
    return rawSeasons.map(normalizeSeasonToken).filter(Boolean);
  }
  if (typeof rawSeasons === 'string') {
    const trimmed = rawSeasons.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map(normalizeSeasonToken).filter(Boolean);
        }
      } catch {
        // fall through to delimiter split
      }
    }
    return trimmed
      .split(/[,/|]+/)
      .map(normalizeSeasonToken)
      .filter(Boolean);
  }
  return [];
}

export function sanitizeZeroHangulEn(value: unknown, lang: string, fallbackEn = ''): string {
  const str = String(value ?? '').trim();
  if (!str) return fallbackEn;
  if (lang !== 'en') return str;
  if (!HANGUL_CHAR_RE.test(str)) return str;
  const localized = localizeGarmentName(str, 'en');
  if (localized && !HANGUL_CHAR_RE.test(localized)) return localized;
  const stripped = str
    .replace(/[\uAC00-\uD7A3\u3131-\u318E]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped || fallbackEn;
}

export function resolveGarmentDisplayName(
  item: StudioGarmentLike | null | undefined,
  lang: string
): string {
  if (!item) return '';
  if (lang === 'en' && typeof item.name_en === 'string' && item.name_en.trim()) {
    const candidate = item.name_en.trim();
    if (!HANGUL_CHAR_RE.test(candidate)) return candidate;
  }
  const localized = localizeGarmentName(item.name, lang);
  return sanitizeZeroHangulEn(localized, lang, 'Wardrobe Item');
}

export function resolveInspectorSubcategoryLabel(
  item: StudioGarmentLike | null | undefined,
  lang: string
): string {
  const rawSub = String(item?.subcategory ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (rawSub && SUBCATEGORY_DISPLAY_MAP[rawSub]) {
    const pair = SUBCATEGORY_DISPLAY_MAP[rawSub];
    return lang === 'en' ? pair.en : pair.ko;
  }
  const rawOriginal = String(item?.subcategory ?? '').trim();
  if (rawOriginal) {
    if (lang === 'en') {
      if (!HANGUL_CHAR_RE.test(rawOriginal)) {
        return rawOriginal.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
      }
      return sanitizeZeroHangulEn(localizeGarmentName(rawOriginal, 'en'), 'en', 'Apparel');
    }
    return rawOriginal.replace(/_/g, ' ');
  }
  const slotKey = item ? mapGarmentToFittingSlot(item) : 'top';
  const parentKey = resolveParentFittingTab(slotKey);
  const parentPair = PARENT_CATEGORY_HEADER_LABELS[parentKey] || PARENT_CATEGORY_HEADER_LABELS.top;
  return lang === 'en' ? parentPair.en : parentPair.ko;
}

export function resolveInspectorMaterialLabel(rawFabric: unknown, lang: string): string {
  const s = String(rawFabric ?? '')
    .trim()
    .toLowerCase();
  const isEn = lang === 'en';
  if (!s) return isEn ? 'Cotton Blend' : '코튼 혼방';
  for (const rule of INSPECTOR_MATERIAL_RULES) {
    if (rule.pattern.test(s)) {
      return isEn ? rule.en : rule.ko;
    }
  }
  const fallback = localizeMaterialLabel(String(rawFabric ?? ''), lang);
  return sanitizeZeroHangulEn(fallback, lang, 'Fabric');
}

export function resolveInspectorSeasonLabel(rawSeasons: unknown, lang: string): string {
  const tokens = parseSeasons(rawSeasons);
  const unique: string[] = [];
  for (const tk of tokens) {
    if (SEASON_DISPLAY_MAP[tk] && !unique.includes(tk)) {
      unique.push(tk);
    }
  }
  if (unique.length === 0 || unique.length >= 4) {
    return tx(lang, '사계절', 'All Seasons');
  }
  const labels = unique.map((tk) =>
    lang === 'en' ? SEASON_DISPLAY_MAP[tk].en : SEASON_DISPLAY_MAP[tk].ko
  );
  return lang === 'en' ? labels.join('/') : labels.join('·');
}

export function resolveGarmentInspectorSpecs(
  item: StudioGarmentLike | null | undefined,
  lang: string
): GarmentInspectorSpecs {
  const displayName = resolveGarmentDisplayName(item, lang);
  const rawBrand = String(item?.brand ?? '').trim();
  const brandLabel = rawBrand
    ? sanitizeZeroHangulEn(localizeBrandName(rawBrand, lang), lang, 'Ainventory Closet')
    : tx(lang, '개인 옷장', 'Ainventory Closet');
  const subcategoryLabel = resolveInspectorSubcategoryLabel(item, lang);
  const colorHex =
    typeof item?.color_hex === 'string' && item.color_hex.trim()
      ? item.color_hex.trim()
      : '#8E8E93';
  const rawColor = String(item?.color_name ?? '').trim();
  const colorLabel = rawColor
    ? sanitizeZeroHangulEn(localizeColorName(rawColor, lang), lang, 'Neutral')
    : tx(lang, '뉴트럴', 'Neutral');
  const materialLabel = resolveInspectorMaterialLabel(item?.fabric, lang);
  const seasonLabel = resolveInspectorSeasonLabel(item?.seasons, lang);

  return {
    displayName,
    brandLabel,
    subcategoryLabel,
    colorHex,
    colorLabel,
    materialLabel,
    seasonLabel,
  };
}

export function resolveBagCarryBadge(
  item: StudioGarmentLike | null | undefined,
  lang: string
): BagCarryBadge | null {
  if (!item || !isBagGarmentItem(item)) return null;
  const carrySpec = inferBagCarrySpec(item);
  const rawStyle = carrySpec.bag_carry_style;
  const carryStyle: BagCarryStyleKey =
    rawStyle && Object.prototype.hasOwnProperty.call(BAG_CARRY_LABELS, rawStyle)
      ? (rawStyle as BagCarryStyleKey)
      : 'hand_only';
  const labelPair = BAG_CARRY_LABELS[carryStyle] || BAG_CARRY_LABELS.hand_only;
  return {
    strapBadge: carrySpec.has_strap ? 'strap' : 'no-strap',
    carryStyle,
    label: tx(lang, labelPair.ko, labelPair.en),
  };
}

function isScenarioWeatherPresetKey(key: string): key is ScenarioWeatherPresetKey {
  return Object.prototype.hasOwnProperty.call(SCENARIO_WEATHER_PRESETS, key);
}

/** Weather used to pick clothes. With no reading, every place that dresses the stage uses the same stand-in average. */
export function weatherForDressing<T extends { readonly reading?: string; readonly avgTemp?: number | null }>(
  weather: T
): T {
  return weather?.reading === 'unavailable'
    ? { ...weather, avgTemp: LIVE_WEATHER_FALLBACK_DEFAULTS.avgTemp }
    : weather;
}

const CITY_ZONES: Record<string, string> = {
  paris: 'Europe/Paris',
  newyork: 'America/New_York',
  tokyo: 'Asia/Tokyo',
};

export function resolveStudioWeatherPlace({
  cityKey, selectedPlace, gpsCoords,
}: Pick<StudioWeatherRequestKeyInput, 'cityKey' | 'selectedPlace' | 'gpsCoords'>) {
  const city = CITY_COORDS.find((entry) => entry.key === cityKey) ?? CITY_COORDS[0];
  const selected = selectedPlace && Number.isFinite(selectedPlace.lat) && Number.isFinite(selectedPlace.lng)
    ? selectedPlace : null;
  const gps = cityKey === 'gps' && gpsCoords && Number.isFinite(gpsCoords.lat) && Number.isFinite(gpsCoords.lon)
    ? gpsCoords : null;
  const latitude = selected?.lat ?? gps?.lat ?? city.lat;
  const longitude = selected?.lng ?? gps?.lon ?? city.lon;
  const knownCity = CITY_COORDS.find((entry) => entry.lat === latitude && entry.lon === longitude);
  return {
    latitude,
    longitude,
    cityName: (selected ? selected.name : gps?.label) || knownCity?.name || 'GPS',
    timezone: (selected ?? gps)?.timezone || (knownCity ? CITY_ZONES[knownCity.key] ?? 'Asia/Seoul' : undefined),
  };
}

type StudioWeatherPlace = ReturnType<typeof resolveStudioWeatherPlace>;

export function withStudioPlaceTimezone(
  place: StudioWeatherPlace,
  known?: StudioWeatherData | null
): StudioWeatherPlace {
  if (place.timezone || !known?.timezone) return place;
  // A shared weather answer can come from a request a few hundred metres away.
  if (known.latitude != null && Math.abs(known.latitude - place.latitude) >= 0.02) return place;
  if (known.longitude != null && Math.abs(known.longitude - place.longitude) >= 0.02) return place;
  return { ...place, timezone: known.timezone };
}

// Simulated weather has no place of its own: the clock and the sun follow the chosen one.
function scenarioPlace(
  known: StudioWeatherData | null,
  place?: StudioWeatherPlace
): Pick<StudioWeatherData, 'latitude' | 'longitude' | 'timezone'> {
  if (!place || known?.timezone) return {};
  return {
    latitude: place.latitude,
    longitude: place.longitude,
    ...(place.timezone ? { timezone: place.timezone } : {}),
  };
}

export function resolveEffectiveStudioWeather(
  rawWeather: StudioWeatherData | null | undefined,
  scenarioKey: string,
  dayTarget: string,
  expectedRequestKey?: string,
  place?: StudioWeatherPlace
): StudioWeatherData {
  const raw = rawWeather || null;
  const rawMatchesRequest =
    !expectedRequestKey || Boolean(raw && raw.requestKey === expectedRequestKey);
  const rawMatchesScenario = Boolean(
    raw &&
      raw.scenarioKey === scenarioKey &&
      (!raw.dayTarget || raw.dayTarget === dayTarget) &&
      rawMatchesRequest
  );

  if (isScenarioWeatherPresetKey(scenarioKey)) {
    const preset = SCENARIO_WEATHER_PRESETS[scenarioKey];
    const base: StudioWeatherData =
      rawMatchesScenario && raw
        ? raw
        : {
            ...preset.defaults,
            cityName: raw?.cityName || '서울',
          };
    return {
      ...base,
      ...scenarioPlace(base, place),
      scenarioKey,
      ...(preset.includeDayTarget ? { dayTarget } : {}),
      ...preset.forcedFlags,
      reading: 'scenario',
    };
  }

  if (scenarioKey !== 'live') {
    if (rawMatchesScenario && raw) {
      return {
        ...raw,
        ...scenarioPlace(raw, place),
        scenarioKey,
        dayTarget: raw.dayTarget || dayTarget,
        reading: 'scenario',
      };
    }
    return {
      cityName: raw?.cityName || '서울',
      ...scenarioPlace(null, place),
      dayTarget,
      scenarioKey,
      reading: 'pending',
      isRainy: false,
      isRaining: false,
      isSnowy: false,
      isWindy: false,
    };
  }

  if (!rawMatchesScenario || !raw) {
    return {
      cityName: raw?.cityName || '서울',
      ...place,
      dayTarget,
      scenarioKey: 'live',
      reading: 'pending',
      isRainy: false,
      isRaining: false,
      isSnowy: false,
      isWindy: false,
    };
  }

  const hasUsableObservationTemp =
    hasFiniteTempValue(raw.currentTemp) ||
    (hasFiniteTempValue(raw.tempMin) && hasFiniteTempValue(raw.tempMax));

  if (
    raw.weatherUnavailable === true ||
    raw.fallbackUsed === true ||
    raw.isSimulated === true ||
    !hasUsableObservationTemp
  ) {
    return {
      ...(raw.cityKey ? { cityKey: raw.cityKey } : {}),
      cityName: raw.cityName || '서울',
      ...(raw.date ? { date: raw.date } : {}),
      ...(raw.latitude !== undefined ? { latitude: raw.latitude } : {}),
      ...(raw.longitude !== undefined ? { longitude: raw.longitude } : {}),
      ...(raw.timezone ? { timezone: raw.timezone } : {}),
      ...(place && withStudioPlaceTimezone(place, raw)),
      ...(raw.requestKey ? { requestKey: raw.requestKey } : {}),
      dayTarget: raw.dayTarget || dayTarget,
      scenarioKey: 'live',
      reading: 'unavailable',
      weatherUnavailable: Boolean(raw.weatherUnavailable),
      fallbackUsed: Boolean(raw.fallbackUsed),
      isRainy: false,
      isRaining: false,
      isSnowy: false,
      isWindy: false,
    };
  }

  return {
    ...place,
    ...raw,
    scenarioKey: 'live',
    dayTarget: raw.dayTarget || dayTarget,
    reading: 'live',
  };
}

export function resolveStudioCityDisplayLabel({
  selectedPlace,
  cityKey,
  gpsCoords,
  cities,
  weather,
  lang,
}: StudioCityDisplayInput): string {
  if (selectedPlace?.name) {
    const tpoShort = lang === 'en' ? selectedPlace.tpoLabelEn : selectedPlace.tpoLabelKo;
    return `${selectedPlace.name} · ${tpoShort}`;
  }
  if (cityKey === 'gps') {
    return gpsCoords?.label || tx(lang, '내 위치', 'My Location');
  }
  const matched = cities.find((c) => c.key === cityKey);
  if (matched?.name) {
    const koName = String(matched.name).replace(/\s*·\s*/g, ' ').trim();
    return lang === 'en'
      ? CITY_EN_NAMES[matched.key] || localizeOutfitTitle(koName, 'en')
      : koName;
  }
  if (weather?.cityName) {
    const koName = String(weather.cityName).replace(/\s*·\s*/g, ' ').trim();
    return lang === 'en' ? localizeOutfitTitle(koName, 'en') : koName;
  }
  return tx(lang, '서울 중구 명동', 'Seoul · Myeongdong, Jung-gu');
}

export function resolveWeatherTipText(
  weather: StudioWeatherData | null,
  isRainyWeatherActive: boolean,
  dayTarget: string,
  lang: string
): string {
  if (weather?.reading === 'pending') {
    return tx(lang, '날씨를 확인하고 있어요.', 'Checking the weather.');
  }
  if (weather?.reading === 'unavailable') {
    return tx(
      lang,
      '날씨 정보를 가져오지 못해 현재 기온과 예보 상태를 표시하지 않고 있어요.',
      'Weather could not be read, so no temperature or forecast is shown.'
    );
  }
  if (lang === 'en') {
    if (weather?.weatherTipEn && !HANGUL_CHAR_RE.test(String(weather.weatherTipEn))) {
      return String(weather.weatherTipEn).trim();
    }
    if (weather?.weatherTip && !HANGUL_CHAR_RE.test(String(weather.weatherTip))) {
      return String(weather.weatherTip).trim();
    }
  } else if (weather?.weatherTip) {
    return String(weather.weatherTip).trim();
  }
  return tx(
    lang,
    isRainyWeatherActive
      ? '비 예보에 맞춰 생활 방수 아우터와 우산 코디를 우선 추천합니다.'
      : dayTarget === 'tomorrow'
        ? '일교차와 체감 온도를 고려해 레이어링 밸런스를 맞춘 내일 코디입니다.'
        : '일교차와 체감 온도를 고려해 레이어링 밸런스를 맞춘 오늘 코디입니다.',
    isRainyWeatherActive
      ? 'Water-resistant outerwear and umbrella styling prioritized for rain.'
      : dayTarget === 'tomorrow'
        ? "Balanced layering curated for tomorrow's temperature range."
        : "Balanced layering curated for today's temperature range."
  );
}

export function formatSampleOutfitTitle(sampleNumber: number, lang: string): string {
  return tx(lang, `샘플 코디 ${sampleNumber}`, `Sample outfit ${sampleNumber}`);
}

export function resolveDisplayedOutfitTitle({
  outfitTitle,
  hasCustomOutfitTitle,
  sampleOutfitNumber,
  lang,
}: {
  readonly outfitTitle: string;
  readonly hasCustomOutfitTitle: boolean;
  readonly sampleOutfitNumber: number | null;
  readonly lang: string;
}): string {
  if (hasCustomOutfitTitle) return outfitTitle;
  if (sampleOutfitNumber !== null && Number.isFinite(sampleOutfitNumber)) {
    return formatSampleOutfitTitle(sampleOutfitNumber, lang);
  }
  return outfitTitle;
}

export function deduplicateSavedOutfits<T extends { readonly title?: string | null }>(
  savedOutfits: readonly T[],
  limit = STUDIO_DRAWER_BATCH_CONFIG.maxUniqueSavedOutfits
): T[] {
  const seen = new Set<string>();
  const list: T[] = [];
  for (const outfit of savedOutfits) {
    const key = String(outfit.title || '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    list.push(outfit);
    if (list.length >= limit) break;
  }
  return list;
}
