/**
 * Shared Outfit Styling Presets, Cooldown Parsing & Style/TPO Affinity Rules
 * ---------------------------------------------------------------------------
 * Pure isomorphic module shared by server (`server/engine.js`,
 * `server/dailyOutfitDirectorService.js`) and client (`OutfitStudioView.tsx`,
 * `standaloneFallback.ts`).
 */

import {
  colorSimilarityScore,
  deltaE76,
  hexToRgb,
  rgbToCieLab,
} from './colorMath.ts';
import { resolveMacroPersonalColor } from './garmentTaxonomy.ts';

export const LOOK_STYLE_PRESETS = Object.freeze({
  business_casual: Object.freeze({
    key: 'business_casual',
    ko: '비즈니스 캐주얼',
    en: 'Business Casual',
    badge: '직장생활 · 비즈니스 캐주얼',
    badgeEn: 'Office · Business Casual',
    title: '직장생활을 위한 비즈니스 캐주얼 코디',
    titleEn: 'Business Casual Look for Work',
    formality: 'smart',
  }),
  comfortable_casual: Object.freeze({
    key: 'comfortable_casual',
    ko: '편한 캐주얼',
    en: 'Comfortable Casual',
    badge: '일상 · 편한 캐주얼',
    badgeEn: 'Daily · Comfortable Casual',
    title: '하루 종일 편안한 데일리 캐주얼 코디',
    titleEn: 'All-Day Comfortable Daily Casual Look',
    formality: 'casual',
  }),
  formal_office: Object.freeze({
    key: 'formal_office',
    ko: '포멀 · 오피스 정장',
    en: 'Formal Office',
    badge: '포멀 · 오피스 정장',
    badgeEn: 'Formal · Office Tailoring',
    title: '격식 있는 포멀 오피스 코디',
    titleEn: 'Tailored Formal Office Look',
    formality: 'formal',
  }),
  minimal_daily: Object.freeze({
    key: 'minimal_daily',
    ko: '미니멀 데일리',
    en: 'Minimal Daily',
    badge: '미니멀 · 클린 데일리',
    badgeEn: 'Minimal · Clean Daily',
    title: '단정한 미니멀 데일리 코디',
    titleEn: 'Clean Monochrome Minimal Daily Look',
    formality: 'smart',
  }),
  street: Object.freeze({
    key: 'street',
    ko: '스트릿',
    en: 'Street',
    badge: '스트릿 · 어반 룩',
    badgeEn: 'Street · Urban Edit',
    title: '감각적인 어반 스트릿 코디',
    titleEn: 'Curated Urban Streetwear Look',
    formality: 'casual',
  }),
  hiphop: Object.freeze({
    key: 'hiphop',
    ko: '힙합',
    en: 'Hip-Hop',
    badge: '힙합 · 오버사이즈',
    badgeEn: 'Hip-Hop · Oversized',
    title: '볼드한 오버사이즈 힙합 코디',
    titleEn: 'Bold Oversized Hip-Hop Look',
    formality: 'casual',
  }),
});

export const LOOK_STYLE_PRESET_LIST = Object.freeze(Object.values(LOOK_STYLE_PRESETS));
export const VALID_LOOK_STYLE_KEYS = new Set(Object.keys(LOOK_STYLE_PRESETS));

export const VARIANT_SLOT_META = Object.freeze([
  Object.freeze({ variantIndex: 0, slotNumber: 1, tagKo: '대표 코디', tagEn: 'Top Pick' }),
  Object.freeze({ variantIndex: 1, slotNumber: 2, tagKo: '배색 변주', tagEn: 'Color Shift' }),
  Object.freeze({ variantIndex: 2, slotNumber: 3, tagKo: '새로운 조합', tagEn: 'Fresh Mix' }),
]);

export const CLASSIC_FRINGE_SCARF_RE =
  /프린지|캐시미어.*머플러|캐시미어.*스카프|실크\s*스카프|fringe|cashmere.*muffler|cashmere.*scarf|silk\s*scarf/i;

const PERSONAL_COLOR_HEXES = Object.freeze({
  spring_warm: ['#EDE3D2', '#D4B895', '#E38C74', '#C18F59', '#889667', '#F6F0E4', '#DDD3C2'],
  summer_cool: ['#F3F4F6', '#94B8D7', '#ABA9BC', '#C695A0', '#283852', '#969CA6', '#F2F1EC'],
  autumn_warm: ['#C4B193', '#A64B2A', '#6F7759', '#684934', '#DDD3C2', '#C49A45', '#7D836D'],
  winter_cool: ['#1B1C1E', '#F4F5F7', '#34373D', '#1A2438', '#253D63', '#681F2B', '#1C2538'],
});

/**
 * Deterministic 32-bit FNV-1a hash usable identically on server and browser.
 * @param {string} input
 * @returns {number}
 */
export function hashStringDeterministic(input: string): number {
  const str = String(input || '');
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * @param {string} seed
 * @returns {number}
 */
export function deterministicUnitFloat(seed: string): number {
  return (hashStringDeterministic(seed) % 10000) / 10000;
}

/**
 * @param {string | null | undefined} rawKey
 * @param {string} [fallbackKey]
 */
export type LookStylePresetKey = keyof typeof LOOK_STYLE_PRESETS;

export function resolveLookStylePresetKey<F extends string = LookStylePresetKey>(
  rawKey: string | null | undefined,
  fallbackKey: F = 'business_casual' as F
): LookStylePresetKey | F {
  const normalized = String(rawKey || '').trim();
  return Object.hasOwn(LOOK_STYLE_PRESETS, normalized) ? (normalized as LookStylePresetKey) : fallbackKey;
}

/**
 * Normalizes preset key across server (`stylePreset`) and client (`presetKey`, `styleKey`).
 * @param {Record<string, any> | null | undefined} rec
 * @param {string} [fallbackKey]
 */
export function normalizeRecommendationPresetKey(
  rec: Record<string, unknown> | null | undefined,
  fallbackKey: LookStylePresetKey | '' = 'business_casual'
): LookStylePresetKey | '' {
  const raw = rec?.presetKey || rec?.stylePreset || rec?.styleKey;
  return resolveLookStylePresetKey(raw ? String(raw) : null, fallbackKey);
}

/**
 * @param {Record<string, any> | null | undefined} item
 * @returns {Record<string, any>}
 */
export function parseGarmentDetails(item: Record<string,any>|null|undefined): Record<string,any> {
  if (!item || typeof item !== 'object') return {};
  if (
    item.garment_details &&
    typeof item.garment_details === 'object' &&
    !Array.isArray(item.garment_details)
  ) {
    return item.garment_details;
  }
  const raw = item.garment_details_json;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * @param {Record<string, any> | null | undefined} bottomGarment
 * @returns {boolean}
 */
export function isBottomBeltCompatible(bottomGarment: Record<string,any>|null|undefined): boolean {
  if (!bottomGarment || typeof bottomGarment !== 'object') return false;
  const details = parseGarmentDetails(bottomGarment);
  if (details.belt_compatible === false) return false;
  if (details.belt_compatible === true) return true;

  const waistType = String(details.waist_type || '').trim().toLowerCase();
  if (waistType === 'elastic' || waistType === 'drawstring') return false;
  if (waistType === 'belt_loops' || waistType === 'semi_elastic') return true;

  const sub = String(bottomGarment.subcategory || '').trim().toLowerCase();
  if (sub === 'jogger' || sub === 'sweatpants' || sub === 'leggings' || sub === 'track_pants') {
    return false;
  }
  const text = `${bottomGarment.name || ''} ${bottomGarment.name_en || ''} ${bottomGarment.notes || ''} ${bottomGarment.fit_note || ''}`.toLowerCase();
  if (/고무줄|전체\s*밴딩|풀\s*밴딩|드로우스트링|벨트\s*불가|elastic\s*waist|drawstring|no\s*belt/i.test(text)) {
    return false;
  }
  return true;
}

function computeHexSimilarity(hexA: string, hexB: string) {
  const rgbA = hexToRgb(hexA);
  const rgbB = hexToRgb(hexB);
  const de = deltaE76(rgbToCieLab(rgbA.r, rgbA.g, rgbA.b), rgbToCieLab(rgbB.r, rgbB.g, rgbB.b));
  return Math.min(1, Math.max(colorSimilarityScore(hexA, hexB) / 100, Math.max(0, 1 - de / 48)));
}

/**
 * @param {string | null | undefined} itemHex
 * @param {string | null | undefined} personalColorKey
 */
export function computePersonalColorBonus(itemHex: string|null|undefined, personalColorKey: string|null|undefined) {
  const macroKey = resolveMacroPersonalColor(personalColorKey);
  const bestHexes = PERSONAL_COLOR_HEXES[macroKey];
  if (!bestHexes || !itemHex) return 0;
  let best = 0;
  for (const targetHex of bestHexes) {
    const sim = computeHexSimilarity(itemHex, targetHex);
    if (sim > best) best = sim;
  }
  return Math.round(best * 18);
}

/**
 * Shifts a `YYYY-MM-DD` date string by `deltaDays` without timezone drift.
 * @param {string} dateStr
 * @param {number} deltaDays
 * @returns {string | null}
 */
export function shiftIsoDate(dateStr: string, deltaDays: number): string|null {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

function diffIsoDays(targetDateStr: string, logDateStr: string) {
  const mt = String(targetDateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const ml = String(logDateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!mt || !ml) return null;
  const tMs = Date.UTC(Number(mt[1]), Number(mt[2]) - 1, Number(mt[3]));
  const lMs = Date.UTC(Number(ml[1]), Number(ml[2]) - 1, Number(ml[3]));
  return Math.round((tMs - lMs) / 86_400_000);
}

/**
 * Extracts 7-day rolling wear-log cooldown buckets + hard D-1 set.
 * @param {Array<Record<string, any>>} recentLogs
 * @param {string | null | undefined} targetDateStr
 * @param {{ extraHardPrevIds?: Iterable<number>, virtualPrevIds?: Iterable<number> }} [extras]
 */
export function extractCooldownContext(recentLogs: Array<Record<string,any>> = [], targetDateStr: string|null|undefined = null, extras: { extraHardPrevIds?: Iterable<number>; virtualPrevIds?: Iterable<number>; } = {}) {
  const hardPreviousDayIds = new Set<number>();
  const cooldown2To3Ids = new Set<number>();
  const cooldown4To7Ids = new Set<number>();
  const virtualPreviousDayIds = new Set<number>();

  const parseIds = (raw: unknown) => {
    try {
      const arr = Array.isArray(raw) ? raw : JSON.parse(String(raw || '[]'));
      return Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
    } catch {
      return [];
    }
  };

  const safeLogs = Array.isArray(recentLogs) ? recentLogs : [];
  for (let i = 0; i < safeLogs.length; i += 1) {
    const log = safeLogs[i];
    if (!log) continue;
    const ids = parseIds(log.item_ids);
    if (ids.length === 0) continue;

    const delta = targetDateStr && log.worn_date ? diffIsoDays(targetDateStr, log.worn_date) : null;
    if (delta === null) {
      if (i === 0) ids.forEach((id) => hardPreviousDayIds.add(id));
      else if (i <= 2) ids.forEach((id) => cooldown2To3Ids.add(id));
      else ids.forEach((id) => cooldown4To7Ids.add(id));
      continue;
    }

    if (delta === 1) ids.forEach((id) => hardPreviousDayIds.add(id));
    else if (delta >= 2 && delta <= 3) ids.forEach((id) => cooldown2To3Ids.add(id));
    else if (delta >= 4 && delta <= 7) ids.forEach((id) => cooldown4To7Ids.add(id));
  }

  if (extras?.extraHardPrevIds) {
    for (const id of extras.extraHardPrevIds) {
      const n = Number(id);
      if (Number.isFinite(n) && n > 0) hardPreviousDayIds.add(n);
    }
  }

  if (hardPreviousDayIds.size === 0 && extras?.virtualPrevIds) {
    for (const id of extras.virtualPrevIds) {
      const n = Number(id);
      if (Number.isFinite(n) && n > 0) virtualPreviousDayIds.add(n);
    }
  }

  return {
    hardPreviousDayIds,
    virtualPreviousDayIds,
    cooldown2To3Ids,
    cooldown4To7Ids,
  };
}

/**
 * Preset affinity scorer with clear Street vs Hip-Hop grammar separation.
 * @param {Record<string, any>} item
 * @param {string} presetKey
 * @returns {number}
 */
export function computeStylePresetAffinityBonus(item: Record<string,any>, presetKey: string): number {
  const sub = String(item?.subcategory || '').toLowerCase();
  const formality = String(item?.formality || '').toLowerCase();
  const styleMood = String(item?.style_mood || '').trim().toLowerCase();
  const fit = String(item?.fit || '').trim().toLowerCase();
  const colorName = String(item?.color_name || '');
  const brand = String(item?.brand || '').toLowerCase();
  const text = `${sub} ${item?.fabric || ''} ${item?.name || ''} ${item?.name_en || ''}`.toLowerCase();
  const richText = `${text} ${brand}`;

  let bonus = 0;

  if (presetKey === 'business_casual') {
    if (formality === 'smart') bonus += 18;
    else if (formality === 'formal') bonus += 12;
    else if (formality === 'casual') bonus -= 8;

    if (styleMood === 'smart') bonus += 14;
    else if (styleMood === 'minimal') bonus += 8;
    else if (styleMood === 'formal') bonus += 6;
    else if (styleMood === 'street' || styleMood === 'sporty') bonus -= 14;
    else if (styleMood === 'casual') bonus -= 4;

    if (fit === 'regular' || fit === 'straight' || fit === 'slim') bonus += 6;
    else if (fit === 'relaxed') bonus += 3;
    else if (fit === 'oversized') bonus -= 8;

    if (/blazer|trench|coat|shirt|oxford|blouse|merino|knit|turtleneck|slacks|trousers|chino|loafer|derby|chelsea|briefcase|블레이저|트렌치|코트|셔츠|블라우스|메리노|니트|슬랙스|로퍼|더비|서류가방/.test(text)) {
      bonus += 18;
    }
    if (/hoodie|sweatshirt|jogger|windbreaker|backpack|후드|맨투맨|스웨트|윈드브레이커|백팩/.test(text)) {
      bonus -= 18;
    }
  } else if (presetKey === 'comfortable_casual') {
    if (formality === 'casual') bonus += 20;
    else if (formality === 'smart') bonus += 4;
    else if (formality === 'formal') bonus -= 16;

    if (styleMood === 'casual') bonus += 14;
    else if (styleMood === 'minimal' || styleMood === 'sporty') bonus += 6;
    else if (styleMood === 'formal') bonus -= 14;

    if (fit === 'relaxed' || fit === 'wide' || fit === 'oversized') bonus += 8;
    else if (fit === 'regular' || fit === 'straight') bonus += 4;
    else if (fit === 'slim') bonus -= 4;

    if (/cardigan|windbreaker|denim|trucker|quilted|puffer|padding|fleece|jacket|sweatshirt|hoodie|tee|t-shirt|tshirt|sweater|jeans|cotton|cargo|sneaker|court|runner|crossbody|tote|backpack|가디건|카디건|윈드브레이커|데님|퀼팅|패딩|자켓|스웨트|후드|티셔츠|청바지|스니커즈|크로스|토트|백팩/.test(text)) {
      bonus += 20;
    }
    if (/briefcase|suit|oxford_shoes|derby|tie|서류가방|정장|더비|타이/.test(text)) {
      bonus -= 20;
    }
  } else if (presetKey === 'formal_office') {
    if (formality === 'formal') bonus += 24;
    else if (formality === 'smart') bonus += 10;
    else if (formality === 'casual') bonus -= 18;

    if (styleMood === 'formal') bonus += 18;
    else if (styleMood === 'smart') bonus += 10;
    else if (styleMood === 'minimal') bonus += 6;
    else if (styleMood === 'casual' || styleMood === 'street' || styleMood === 'sporty') bonus -= 16;

    if (fit === 'regular' || fit === 'straight' || fit === 'slim') bonus += 10;
    else if (fit === 'oversized' || fit === 'wide') bonus -= 10;

    if (/suit|blazer|coat|trench|oxford|silk|shirt|blouse|slacks|trousers|loafer|derby|briefcase|tie|정장|블레이저|코트|옥스포드|실크|셔츠|슬랙스|로퍼|더비|서류가방|타이/.test(text)) {
      bonus += 20;
    }
    if (/denim|jeans|hoodie|sweatshirt|sneaker|windbreaker|backpack|데님|후드|스니커즈|윈드브레이커|백팩/.test(text)) {
      bonus -= 22;
    }
  } else if (presetKey === 'minimal_daily') {
    if (formality === 'smart') bonus += 16;
    else if (formality === 'casual') bonus += 10;

    if (styleMood === 'minimal') bonus += 16;
    else if (styleMood === 'smart') bonus += 8;
    else if (styleMood === 'casual') bonus += 6;
    else if (styleMood === 'street') bonus -= 6;
    else if (styleMood === 'sporty') bonus -= 8;

    if (fit === 'straight' || fit === 'regular' || fit === 'relaxed' || fit === 'wide') bonus += 6;
    if (/블랙|화이트|아이보리|크림|오트밀|그레이|차콜|베이지|토프|네이비/.test(colorName)) bonus += 14;
    if (/coat|trench|blazer|cardigan|knit|turtleneck|shirt|tee|slacks|denim|sneaker|loafer|chelsea|tote|crossbody|코트|트렌치|가디건|니트|터틀넥|셔츠|슬랙스|스니커즈|로퍼|토트|크로스/.test(text)) {
      bonus += 12;
    }
  } else if (presetKey === 'street') {
    const isStreetAsset = String(item?.image_url || '').includes('/seed/st-');
    if (formality === 'casual') bonus += 16;
    else if (formality === 'formal') bonus -= 24;
    if (isStreetAsset) bonus += 4;

    if (styleMood === 'street') bonus += 16;
    else if (styleMood === 'casual' || styleMood === 'sporty') bonus += 8;
    else if (styleMood === 'formal') bonus -= 20;
    else if (styleMood === 'smart') bonus -= 10;

    if (fit === 'oversized' || fit === 'wide' || fit === 'relaxed' || fit === 'cropped') bonus += 10;
    else if (fit === 'slim') bonus -= 10;

    if (/windbreaker|ripstop|parka|fishtail|overshirt|blouson|trucker|bomber|track\s*jacket|utility|vest|sweatshirt|boxy|parachute|re-nylon|renylon|track\s*jogger|nylon\s*jogger|runner|trainer|court|chelsea|sling|tote|camp\s*cap|washed.*cap|윈드브레이커|립스톱|파카|피쉬테일|오버셔츠|블루종|트러커|보머|트랙|유틸리티|베스트|맨투맨|박시|파라슈트|리나일론|나일론.*조거|러너|트레이너|코트|첼시|슬링|토트|디스트레스드.*볼캡/.test(text)) {
      bonus += 26;
    } else if (/hoodie|denim|cargo|jogger|sneaker|combat|cap|후드|데님|카고|조거|스니커즈|컴뱃|볼캡/.test(text)) {
      bonus += 8;
    }

    if (/stone island|off-white|acne studios|prada|palm angels|stussy|supreme/.test(brand)) bonus += 6;
    if (/varsity|teddy|바시티|테디|geobasket|지오바스켓|melting|멜팅|hiphop|hip-hop|힙합|bauhaus|바우하우스|work\s*boots|워크\s*부츠|누벅|nubuck|duffel|키폴/.test(text)) {
      bonus -= 10;
    }
    if (/briefcase|suit|oxford_shoes|derby|loafer|blazer|tie|서류가방|정장|더비|로퍼|블레이저|타이/.test(text)) {
      bonus -= 28;
    }
  } else if (presetKey === 'hiphop') {
    const isStreetAsset = String(item?.image_url || '').includes('/seed/st-');
    if (formality === 'casual') bonus += 18;
    else if (formality === 'formal') bonus -= 28;
    if (isStreetAsset) bonus += 4;

    if (styleMood === 'street') bonus += 14;
    else if (styleMood === 'sporty' || styleMood === 'casual') bonus += 8;
    else if (styleMood === 'formal') bonus -= 22;
    else if (styleMood === 'smart') bonus -= 12;

    if (fit === 'oversized' || fit === 'wide') bonus += 16;
    else if (fit === 'relaxed') bonus += 10;
    else if (fit === 'regular') bonus -= 6;
    else if (fit === 'slim') bonus -= 20;

    if (/varsity|teddy|puffer|short_padding|long_padding|padding|mustang|shearling|fleece|heavy.*hoodie|oversized.*hoodie|wide.*hoodie|drop-shoulder|oversized\s*tee|mohair|bauhaus|baggy|loose.*denim|fleece.*jogger|heavy.*jogger|geobasket|hightop|high-top|melting|hiphop|hip-hop|work\s*boots|nubuck|combat|beanie|cross.*cap|duffel|keepall|chain|바시티|테디|푸퍼|패딩|무스탕|시어링|플리스|힙합|헤비웨이트.*후드|드롭숄더|오버사이즈.*후드|오버사이즈.*티셔츠|모헤어|바우하우스|배기|루즈핏.*데님|플리스.*조거|헤비\s*코튼.*조거|지오바스켓|하이탑|멜팅|워크\s*부츠|누벅|컴뱃|비니|크로스.*볼캡|더플|키폴|체인/.test(text)) {
      bonus += 28;
    } else if (/bomber|denim_jacket|hoodie|cargo|jogger|chunky|sling|보머|데님|후드|카고|조거|청키|슬링/.test(text)) {
      bonus += 8;
    }

    if (/rick owens|vetements|amiri|chrome hearts|mihara|timberland|moncler genius|saint laurent|dior|louis vuitton|fear of god|balenciaga/.test(richText)) {
      bonus += 6;
    }
    if (/windbreaker|윈드브레이커|track\s*jacket|트랙\s*집업|overshirt|오버셔츠|court|코트\s*스니커즈|ripstop|립스톱|sweatshirt|맨투맨|tote|토트/.test(text)) {
      bonus -= 8;
    }
    if (CLASSIC_FRINGE_SCARF_RE.test(text)) bonus -= 24;
    if (/briefcase|suit|oxford_shoes|derby|loafer|blazer|slacks|trench|tie|서류가방|정장|더비|로퍼|블레이저|슬랙스|트렌치|타이/.test(text)) {
      bonus -= 32;
    }
  }

  return bonus;
}

/**
 * TPO affinity bonus for destination-aware curation.
 * @param {Record<string, any>} item
 * @param {string | null | undefined} tpoCategory
 */
export function computeTpoAffinityBonus(item: Record<string,any>, tpoCategory: string|null|undefined) {
  if (!tpoCategory || tpoCategory === 'daily') return 0;
  const sub = String(item?.subcategory || '').toLowerCase();
  const formality = String(item?.formality || '').toLowerCase();
  const text = `${sub} ${item?.fabric || ''} ${item?.name || ''}`.toLowerCase();

  if (tpoCategory === 'office') {
    if (formality === 'smart' || formality === 'formal') return 8;
    if (/hoodie|jogger|후드|조거/.test(text)) return -8;
  } else if (tpoCategory === 'formal_dining') {
    if (formality === 'formal') return 10;
    if (/coat|blazer|silk|wool|loafer|derby|코트|블레이저|실크|울|로퍼|더비/.test(text)) return 6;
    if (/jogger|hoodie|조거|후드/.test(text)) return -10;
  } else if (tpoCategory === 'outdoor_active') {
    if (item?.water_resistant || /windbreaker|parka|puffer|sneaker|runner|cargo|jogger|cap|윈드브레이커|파카|패딩|스니커즈|러너|카고|조거|볼캡/.test(text)) {
      return 8;
    }
    if (/loafer|derby|heels|briefcase|로퍼|더비|힐|서류가방/.test(text)) return -8;
  } else if (tpoCategory === 'travel') {
    if (/knit|cardigan|sweatshirt|hoodie|sneaker|jogger|crossbody|sling|backpack|duffel|니트|가디건|맨투맨|후드|스니커즈|조거|크로스|슬링|백팩|더플/.test(text)) {
      return 6;
    }
  } else if (tpoCategory === 'cafe_casual') {
    if (formality === 'casual' || formality === 'smart') return 4;
  }
  return 0;
}
