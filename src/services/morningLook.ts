/**
 * Pure domain helpers for the "Today Morning" (오늘 아침) outfit sheet.
 * Kept free of React, DOM, and bundler-only imports so `node --test` can load it directly.
 */

import { hasPlaceDayPassed } from '../utils/liveWeatherClient.ts';

export interface MorningLookGarment {
  readonly id?: number | string | null;
  readonly name?: string | null;
  readonly name_en?: string | null;
  readonly brand?: string | null;
  readonly category?: string | null;
  readonly subcategory?: string | null;
  readonly slot_key?: string | null;
  readonly image_url?: string | null;
  readonly color_hex?: string | null;
}

export interface MorningLookVariantInput {
  readonly id?: string | null;
  readonly variantIndex?: number | null;
  readonly available?: boolean;
  readonly locked?: boolean;
  readonly title?: string | null;
  readonly titleEn?: string | null;
  readonly directorTitleKo?: string | null;
  readonly directorTitleEn?: string | null;
  readonly aiSkippedReason?: string | null;
  readonly presetLabelKo?: string | null;
  readonly presetLabelEn?: string | null;
  readonly badge?: string | null;
  readonly occasion?: string | null;
  readonly items?: readonly (MorningLookGarment | null | undefined)[] | null;
  readonly [key: string]: unknown;
}

export interface MorningLookRecInput extends MorningLookVariantInput {
  readonly variants?: readonly (MorningLookVariantInput | null | undefined)[] | null;
}

export interface MorningLook {
  readonly key: string;
  readonly recId: string;
  readonly variantIndex: number;
  readonly title: string;
  readonly titleEn: string;
  readonly occasionLabel: string;
  readonly occasionLabelEn: string;
  readonly items: MorningLookGarment[];
  readonly itemIds: number[];
}

export interface MorningHeadlineResult {
  readonly items: MorningLookGarment[];
  readonly moreCount: number;
}

export interface MorningWeatherInput {
  readonly cityName?: string | null;
  readonly condition?: string | null;
  readonly tempMin?: number | string | null;
  readonly tempMax?: number | string | null;
  readonly avgTemp?: number | string | null;
  readonly currentTemp?: number | string | null;
  readonly tempC?: number | string | null;
  readonly fallbackUsed?: boolean | null;
  readonly weatherUnavailable?: boolean | null;
  readonly isSimulated?: boolean | null;
  readonly fetchedAt?: number | null;
  readonly receivedAt?: number | null;
  readonly receivedDateKey?: string | null;
  /** The day the forecast itself is for, as the weather source gave it. */
  readonly date?: string | null;
  readonly timezone?: string | null;
  readonly dayTarget?: string | null;
  readonly [key: string]: unknown;
}

export interface MorningWeatherView {
  readonly known: boolean;
  readonly matchesRecordDay: boolean;
  readonly place: string;
  readonly temp: string;
  readonly condition: string;
  readonly range: string;
  readonly summary: string;
}

export interface ShouldAutoOpenMorningInput {
  readonly now: Date;
  readonly closetHasGarments: boolean;
  readonly isMember: boolean;
  readonly blocked: boolean;
  readonly todayLogged: boolean;
  readonly lastShownDate: string | null | undefined;
  readonly todayKey: string;
  /** 회원이 "아침마다 저절로 열기"를 껐으면 false */
  readonly autoOpenEnabled?: boolean;
}

const BAG_SUBCATEGORIES = new Set([
  'bag',
  'tote',
  'briefcase',
  'backpack',
  'messenger',
  'clutch',
  'duffel',
  'hobo',
  'crossbody',
  'shoulder',
  'shoulder_bag',
]);

const BAG_NAME_RE =
  /브리프백|브리프케이스|서류가방|토트백|크로스백|숄더백|백팩|클러치|더플백|호보백|메신저백|가방|briefcase|brief\s*bag|tote\s*bag|handbag|backpack/i;

const UNDERWEAR_SUBCATEGORIES = new Set([
  'underwear',
  'inner_top',
  'innerwear',
  'boxer_briefs',
  'woven_boxers',
  'seamless_underwear',
  'lace_underwear',
  'thong_underwear',
  'nubra',
  'adhesive_bra',
  'camisole',
]);

const SOCKS_SUBCATEGORIES = new Set([
  'socks',
  'crew_socks',
  'street_crew_socks',
  'sheer_socks',
  'ankle_socks',
  'no_show_socks',
  'dress_socks',
]);

const NON_UNDERWEAR_CATEGORIES = new Set([
  'accessory',
  'accessories',
  'bag',
  'bags',
  'jewelry',
  'shoes',
  'footwear',
  'outer',
  'outerwear',
  'bottom',
  'bottoms',
  'dress',
  'onepiece',
  'swimwear',
  'headwear',
  'neckwear',
  'gloves',
  'eyewear',
  'socks',
]);

const UNDERWEAR_NAME_RE =
  /언더웨어|드로즈|박서|트렁크|심리스\s*팬티|레이스\s*브리프|브리프(?!(?:백|케이스))|브라렛|누브라|실리콘\s*브라|접착\s*브라|티팬티|T팬티|T-?스트링|이너웨어|boxer|briefs?(?!\s*bag|case)|bralette|nubra|adhesive\s*bra|thong|t[\s-]*string|lingerie|underwear/i;

const SOCKS_NAME_RE = /양말|삭스|덧신|스타킹|타이츠|socks?|hosiery|stockings?|tights?/i;

const DRESS_SUBCATEGORIES = new Set(['dress', 'onepiece', 'jumpsuit']);

const ACCESSORY_FILLER_CATEGORIES = new Set([
  'accessory',
  'accessories',
  'bag',
  'bags',
  'headwear',
  'neckwear',
  'gloves',
  'eyewear',
  'jewelry',
]);

const ACCESSORY_FILLER_SUBCATEGORIES = new Set([
  ...BAG_SUBCATEGORIES,
  'scarf',
  'muffler',
  'necktie',
  'tie',
  'cap',
  'beanie',
  'beret',
  'hat',
  'bucket_hat',
  'gloves',
  'glove',
  'watch',
  'belt',
  'eyewear',
  'glasses',
  'sunglasses',
  'umbrella',
  'necklace',
  'earring',
  'earrings',
  'bracelet',
  'ring',
  'brooch',
]);

const WEATHER_COND_KO_TO_EN: Readonly<Record<string, string>> = Object.freeze({
  쾌청함: 'Clear',
  '대체로 맑음': 'Mostly Clear',
  맑음: 'Clear',
  '구름 조금': 'Partly Cloudy',
  '구름 많음': 'Mostly Cloudy',
  흐림: 'Cloudy',
  안개: 'Fog',
  '비 예보': 'Rain',
  비: 'Rain',
  '소나기 가능성': 'Showers',
  소나기: 'Showers',
  '뇌우 동반 비': 'Thunderstorm',
  '눈 예보': 'Snow',
  눈: 'Snow',
  강풍: 'Windy',
});

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function roundTempValue(value: number): number {
  const rounded = Math.round(value);
  return rounded === 0 ? 0 : rounded;
}

function extractValidItems(
  rawItems: readonly (MorningLookGarment | null | undefined)[] | null | undefined
): MorningLookGarment[] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.filter((item): item is MorningLookGarment => Boolean(item && typeof item === 'object'));
}

function extractNumericItemIds(items: readonly MorningLookGarment[]): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const item of items) {
    const id = Number(item.id);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function itemIdSignature(itemIds: readonly number[]): string {
  if (itemIds.length === 0) return '';
  return [...itemIds].sort((a, b) => a - b).join(',');
}

function resolveOccasionLabel(
  primary: MorningLookVariantInput,
  fallbackRec: MorningLookRecInput
): string {
  return String(
    primary.occasionLabel ??
      primary.presetLabelKo ??
      primary.badge ??
      primary.occasion ??
      fallbackRec.occasionLabel ??
      fallbackRec.presetLabelKo ??
      fallbackRec.badge ??
      fallbackRec.occasion ??
      ''
  ).trim();
}

function resolveLookTitle(
  primary: MorningLookVariantInput,
  fallbackRec: MorningLookRecInput
): string {
  const aiSkipped = Boolean(primary.aiSkippedReason || fallbackRec.aiSkippedReason);
  return String(
    primary.title ??
      (aiSkipped ? null : primary.directorTitleKo) ??
      fallbackRec.title ??
      (aiSkipped ? null : fallbackRec.directorTitleKo) ??
      primary.presetLabelKo ??
      fallbackRec.presetLabelKo ??
      ''
  ).trim();
}

/**
 * Builds up to `max` morning look cards from studio recommendations:
 * base looks first, then unlocked & available variants, deduplicated by item id set.
 * Drops looks that have no garment items and keeps the original garment objects.
 */
export function buildMorningLooks(
  recommendations: readonly (MorningLookRecInput | null | undefined)[] | null | undefined,
  max = 3
): MorningLook[] {
  const limit = Number.isFinite(Number(max)) ? Math.max(0, Math.floor(Number(max))) : 3;
  if (limit === 0 || !Array.isArray(recommendations) || recommendations.length === 0) {
    return [];
  }

  const looks: MorningLook[] = [];
  const seenSigs = new Set<string>();

  const tryPush = (
    recId: string,
    key: string,
    variantIndex: number,
    source: MorningLookVariantInput,
    parentRec: MorningLookRecInput
  ) => {
    if (looks.length >= limit) return;
    const items = extractValidItems(source.items);
    if (items.length === 0) return;

    const itemIds = extractNumericItemIds(items);
    const sig = itemIdSignature(itemIds);
    if (sig && seenSigs.has(sig)) return;
    if (sig) seenSigs.add(sig);

    const aiSkipped = Boolean(source.aiSkippedReason || parentRec.aiSkippedReason);
    looks.push({
      key,
      recId,
      variantIndex,
      title: resolveLookTitle(source, parentRec),
      titleEn: String(
        source.titleEn ||
          (aiSkipped ? '' : source.directorTitleEn) ||
          parentRec.titleEn ||
          (aiSkipped ? '' : parentRec.directorTitleEn) ||
          ''
      ).trim(),
      occasionLabel: resolveOccasionLabel(source, parentRec),
      occasionLabelEn: String(source.presetLabelEn || parentRec.presetLabelEn || '').trim(),
      items,
      itemIds,
    });
  };

  // Pass 1: base looks first
  for (let i = 0; i < recommendations.length && looks.length < limit; i += 1) {
    const rec = recommendations[i];
    if (!rec || typeof rec !== 'object') continue;
    const recId = String(rec.id || `look_${i + 1}`);
    tryPush(recId, `${recId}:base`, 0, rec, rec);
  }

  // Pass 2: unlocked and available variants
  for (let i = 0; i < recommendations.length && looks.length < limit; i += 1) {
    const rec = recommendations[i];
    if (!rec || typeof rec !== 'object' || !Array.isArray(rec.variants)) continue;
    const recId = String(rec.id || `look_${i + 1}`);
    for (let vIdx = 0; vIdx < rec.variants.length && looks.length < limit; vIdx += 1) {
      const variant = rec.variants[vIdx];
      if (!variant || typeof variant !== 'object') continue;
      if (variant.locked === true) continue;
      if (variant.available === false) continue;
      const resolvedVarIdx =
        typeof variant.variantIndex === 'number' && Number.isFinite(variant.variantIndex)
          ? variant.variantIndex
          : vIdx;
      tryPush(recId, `${recId}:v${resolvedVarIdx}`, resolvedVarIdx, variant, rec);
    }
  }

  return looks;
}

function isUnderwearOrSocks(item: MorningLookGarment): boolean {
  const cat = String(item.category || '').trim().toLowerCase();
  const sub = String(item.subcategory || '').trim().toLowerCase();
  const slotKey = String(item.slot_key || '').trim().toLowerCase();
  const name = String(item.name || '');

  if (
    cat === 'socks' ||
    cat === 'hosiery' ||
    slotKey === 'socks' ||
    SOCKS_SUBCATEGORIES.has(sub) ||
    SOCKS_NAME_RE.test(name)
  ) {
    return true;
  }

  if (
    cat === 'underwear' ||
    cat === 'innerwear' ||
    slotKey === 'underwear' ||
    slotKey === 'underwear_top' ||
    UNDERWEAR_SUBCATEGORIES.has(sub)
  ) {
    return true;
  }

  if (
    NON_UNDERWEAR_CATEGORIES.has(cat) ||
    BAG_SUBCATEGORIES.has(sub) ||
    BAG_NAME_RE.test(name)
  ) {
    return false;
  }

  return UNDERWEAR_NAME_RE.test(name);
}

type HeadlineSlot = 'outer' | 'top' | 'bottom' | 'shoes';

function classifyHeadlineSlot(item: MorningLookGarment): HeadlineSlot | null {
  const cat = String(item.category || '').trim().toLowerCase();
  const sub = String(item.subcategory || '').trim().toLowerCase();
  const slotKey = String(item.slot_key || '').trim().toLowerCase();

  if (cat === 'outer' || cat === 'outerwear' || slotKey === 'outer' || slotKey === 'outer_mid') {
    return 'outer';
  }
  if (
    cat === 'top' ||
    cat === 'tops' ||
    cat === 'dress' ||
    cat === 'onepiece' ||
    DRESS_SUBCATEGORIES.has(sub) ||
    slotKey === 'top' ||
    slotKey === 'top_mid' ||
    slotKey === 'onepiece' ||
    slotKey === 'dress'
  ) {
    return 'top';
  }
  if (cat === 'bottom' || cat === 'bottoms' || slotKey === 'bottom') {
    return 'bottom';
  }
  if (cat === 'shoes' || cat === 'footwear' || slotKey === 'shoes') {
    return 'shoes';
  }
  return null;
}

function isAccessoryOrBagFiller(item: MorningLookGarment): boolean {
  const cat = String(item.category || '').trim().toLowerCase();
  const sub = String(item.subcategory || '').trim().toLowerCase();
  const slotKey = String(item.slot_key || '').trim().toLowerCase();
  const name = String(item.name || '');

  if (ACCESSORY_FILLER_CATEGORIES.has(cat)) return true;
  if (ACCESSORY_FILLER_SUBCATEGORIES.has(sub)) return true;
  if (slotKey === 'accessory' || slotKey.startsWith('acc_') || slotKey.startsWith('jwl_')) {
    return true;
  }
  return BAG_NAME_RE.test(name);
}

/**
 * Picks up to 4 garments for the 2x2 morning card grid in order:
 * outer, top (dress counts as top), bottom, shoes (at most one each).
 * Fills remaining slots from accessories/bags only when fewer than 4.
 * Never picks underwear or socks. Returns `moreCount` for the rest.
 */
export function pickHeadlineItems(
  items: readonly (MorningLookGarment | null | undefined)[] | null | undefined
): MorningHeadlineResult {
  const safeItems = extractValidItems(items);
  if (safeItems.length === 0) {
    return { items: [], moreCount: 0 };
  }

  const slotIndex: Record<HeadlineSlot, number | null> = {
    outer: null,
    top: null,
    bottom: null,
    shoes: null,
  };

  for (let i = 0; i < safeItems.length; i += 1) {
    const item = safeItems[i];
    if (isUnderwearOrSocks(item)) continue;
    const slot = classifyHeadlineSlot(item);
    if (slot && slotIndex[slot] === null) {
      slotIndex[slot] = i;
    }
  }

  const pickedIndices = new Set<number>();
  const picked: MorningLookGarment[] = [];
  const order: readonly HeadlineSlot[] = ['outer', 'top', 'bottom', 'shoes'];

  for (const slot of order) {
    const idx = slotIndex[slot];
    if (idx !== null && !pickedIndices.has(idx)) {
      pickedIndices.add(idx);
      picked.push(safeItems[idx]);
    }
  }

  if (picked.length < 4) {
    for (let i = 0; i < safeItems.length && picked.length < 4; i += 1) {
      if (pickedIndices.has(i)) continue;
      const item = safeItems[i];
      if (isUnderwearOrSocks(item)) continue;
      if (!isAccessoryOrBagFiller(item)) continue;
      pickedIndices.add(i);
      picked.push(item);
    }
  }

  return {
    items: picked,
    moreCount: Math.max(0, safeItems.length - picked.length),
  };
}

function unknownWeatherView(lang: string): MorningWeatherView {
  return {
    known: false,
    matchesRecordDay: false,
    place: '',
    temp: '',
    condition: '',
    range: '',
    summary:
      lang === 'en'
        ? 'Weather could not be loaded. Picks use a default temperature.'
        : '날씨를 읽지 못했어요. 기본 기온으로 고른 코디예요.',
  };
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function localizeCondition(rawCondition: string, lang: string): string {
  const trimmed = rawCondition.trim();
  if (!trimmed) return '';
  if (lang === 'en' && Object.prototype.hasOwnProperty.call(WEATHER_COND_KO_TO_EN, trimmed)) {
    return WEATHER_COND_KO_TO_EN[trimmed];
  }
  return trimmed;
}

export const MORNING_WEATHER_MAX_AGE_MS = 3 * 60 * 60 * 1000;

function localDateKeyFromMs(ms: number): string {
  const dt = new Date(ms);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isWeatherReceiptFreshAndToday(
  weather: MorningWeatherInput,
  nowMs: number,
  todayKey: string
): boolean {
  if (!Number.isFinite(nowMs)) return false;
  const receivedAtMs = toFiniteNumber(weather.receivedAt);
  if (receivedAtMs === null) return false;
  const receivedDateKey =
    typeof weather.receivedDateKey === 'string' ? weather.receivedDateKey.trim() : '';
  if (!receivedDateKey || receivedDateKey !== todayKey) return false;

  let effectiveTimeMs = receivedAtMs;
  if (weather.fetchedAt !== undefined && weather.fetchedAt !== null) {
    const fetchedAtMs = toFiniteNumber(weather.fetchedAt);
    if (fetchedAtMs === null) return false;
    effectiveTimeMs = Math.min(effectiveTimeMs, fetchedAtMs);
  }

  return nowMs - effectiveTimeMs <= MORNING_WEATHER_MAX_AGE_MS;
}

/**
 * True only when the weather payload itself represents today's real (live, non-simulated)
 * forecast received today and within the 3-hour freshness window.
 */
export function isTodayLiveWeatherPayload(
  payload: { readonly weather?: MorningWeatherInput | null } | null | undefined,
  now: number = Date.now(),
  todayKey: string = localDateKeyFromMs(now)
): boolean {
  const weather = payload?.weather;
  if (!weather || typeof weather !== 'object') return false;
  if (weather.scenarioKey !== 'live') return false;
  if (
    weather.dayTarget !== undefined &&
    weather.dayTarget !== null &&
    weather.dayTarget !== '' &&
    weather.dayTarget !== 'today'
  ) {
    return false;
  }
  if (weather.isSimulated === true) return false;
  if (!isWeatherReceiptFreshAndToday(weather, now, todayKey)) return false;
  return true;
}

/**
 * Formats live weather for the morning sheet.
 * Reports `known: false` (and zero digits anywhere) when weather is missing,
 * simulated, missing `receivedAt` or `receivedDateKey`, not received today,
 * stale (older than 3 hours by the older of `receivedAt` and `fetchedAt`),
 * marked `weatherUnavailable`, or marked `fallbackUsed` without a rescued real reading.
 * Note: `fetchDirectOpenMeteoWeather` in `src/utils/liveWeatherClient.ts` sets
 * `fallbackUsed: false`, `weatherUnavailable: false`, `isSimulated: false`, and `fetchedAt`
 * when merged onto the backend payload inside `OutfitStudioView.jsx`.
 */
export function describeMorningWeather(
  weather: MorningWeatherInput | null | undefined,
  lang = 'ko',
  now: number = Date.now(),
  todayKey: string = localDateKeyFromMs(now)
): MorningWeatherView {
  if (!weather || typeof weather !== 'object') {
    return unknownWeatherView(lang);
  }
  if (weather.isSimulated === true) {
    return unknownWeatherView(lang);
  }
  if (weather.weatherUnavailable === true) {
    return unknownWeatherView(lang);
  }
  if (weather.fallbackUsed === true) {
    return unknownWeatherView(lang);
  }
  if (weather.dayTarget === 'tomorrow') {
    return unknownWeatherView(lang);
  }
  if (!isWeatherReceiptFreshAndToday(weather, now, todayKey)) {
    return unknownWeatherView(lang);
  }
  // 장소의 날이 이미 지난 예보는 기기 날짜와 같아도 오늘 날씨가 아니에요.
  const forecastDate = typeof weather.date === 'string' ? weather.date.trim().slice(0, 10) : '';
  const hasForecastDate = /^\d{4}-\d{2}-\d{2}$/.test(forecastDate);
  const matchesRecordDay = !hasForecastDate || forecastDate === todayKey;
  const rawTimeZone = typeof weather.timezone === 'string' ? weather.timezone.trim() : '';
  const timezone = rawTimeZone && isValidTimeZone(rawTimeZone) ? rawTimeZone : '';
  if (
    hasForecastDate &&
    (timezone
      ? hasPlaceDayPassed({ date: forecastDate, timezone, dayTarget: 'today' }, now)
      : !matchesRecordDay)
  ) {
    return unknownWeatherView(lang);
  }

  const currentTemp = toFiniteNumber(weather.currentTemp);
  const tempMin = toFiniteNumber(weather.tempMin);
  const tempMax = toFiniteNumber(weather.tempMax);
  // avgTemp와 tempC는 체감값이라 기온 자리에 쓰지 않아요.
  const headlineTemp =
    currentTemp !== null
      ? roundTempValue(currentTemp)
      : tempMin !== null && tempMax !== null
        ? roundTempValue((tempMin + tempMax) / 2)
        : null;

  if (headlineTemp === null) {
    return unknownWeatherView(lang);
  }

  const place = String(weather.cityName || '').trim();
  const temp = `${headlineTemp}°`;
  const condition = localizeCondition(String(weather.condition || ''), lang);
  const range =
    tempMin !== null && tempMax !== null
      ? `${roundTempValue(tempMin)}° / ${roundTempValue(tempMax)}°`
      : '';

  const lead = [place, temp].filter(Boolean).join(' ');
  const summary = [lead, condition, range].filter(Boolean).join(' · ');

  return {
    known: true,
    matchesRecordDay,
    place,
    temp,
    condition,
    range,
    summary,
  };
}

/**
 * Returns true only during 05:00 to 10:59 local time for signed-in real members
 * with garments, no blocking UI, nothing worn logged today, and not shown yet today.
 */
export function shouldAutoOpenMorning(input: ShouldAutoOpenMorningInput): boolean {
  if (!input || !input.now || !(input.now instanceof Date) || Number.isNaN(input.now.getTime())) {
    return false;
  }
  const hour = input.now.getHours();
  if (hour < 5 || hour > 10) return false;
  if (input.isMember !== true) return false;
  if (input.autoOpenEnabled === false) return false;
  if (input.closetHasGarments !== true) return false;
  if (input.blocked === true) return false;
  if (input.todayLogged === true) return false;
  const todayKey = typeof input.todayKey === 'string' ? input.todayKey.trim() : '';
  if (!todayKey) return false;
  if (input.lastShownDate === todayKey) return false;
  return true;
}

export function morningShownKey(memberId: string | number | null | undefined): string {
  return `ainventory_morning_shown_${String(memberId ?? '').trim()}`;
}

export function readMorningShownDate(memberId: string | number | null | undefined): string | null {
  try {
    const storage = globalThis.localStorage;
    if (!storage || typeof storage.getItem !== 'function') return null;
    const raw = storage.getItem(morningShownKey(memberId));
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function writeMorningShownDate(
  memberId: string | number | null | undefined,
  dateKey: string
): boolean {
  try {
    const storage = globalThis.localStorage;
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(morningShownKey(memberId), String(dateKey || '').trim());
    return true;
  } catch {
    return false;
  }
}

export const MORNING_AUTO_OPEN_KEY = 'ainventory_morning_auto_open';

/** 꺼 둔 경우에만 false. 저장소를 읽지 못하면 기본값(켬)입니다. */
export function readMorningAutoOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(MORNING_AUTO_OPEN_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeMorningAutoOpen(enabled: boolean): boolean {
  try {
    if (!globalThis.localStorage) return false;
    globalThis.localStorage.setItem(MORNING_AUTO_OPEN_KEY, enabled ? 'on' : 'off');
    return true;
  } catch {
    return false;
  }
}
