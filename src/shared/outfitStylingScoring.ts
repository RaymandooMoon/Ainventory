/**
 * Shared Thermal Survival Gate, All-Slot Non-Consecutive Filter & Ensemble Scoring
 * ---------------------------------------------------------------------------
 * Enforces Law #1 (Weather Survival First) and Law #2 (All-Slot Non-Consecutive
 * Hard Gate) plus holistic palette, silhouette, and fabric contrast scoring.
 */

import { hexToRgb } from './colorMath.ts';
import {
  computePersonalColorBonus,
  computeStylePresetAffinityBonus,
  computeTpoAffinityBonus,
  deterministicUnitFloat,
} from './outfitStylingPresets.ts';
import type { GarmentRecord, LooseRecord } from '../types/records.ts';

export const SWIMWEAR_SUBS = new Set(['swimsuit', 'bikini', 'rashguard', 'swim_trunks']);
const OPEN_SUMMER_SHOES = new Set(['flip_flops', 'slides', 'sandals']);
const HEAVY_WINTER_OUTER_SUBS = new Set(['short_padding', 'long_padding', 'padding', 'mustang']);
const WINTER_OUTER_SUBS = new Set([
  'short_padding',
  'long_padding',
  'padding',
  'mustang',
  'fleece',
  'coat',
]);
const WINTER_BOOTS_SUBS = new Set(['long_boots', 'snow_boots', 'boots']);
const SUMMER_TOP_SUBS = new Set(['tank_top', 'sleeveless']);
const HEAVY_COLD_OUTER_TEXT_RE =
  /패딩|다운|푸퍼|파카|무스탕|시어링|헤비\s*울|padding|puffer|down|parka|shearling|mustang/i;

const NEUTRAL_COLOR_NAMES = new Set([
  '블랙',
  '차콜',
  '그레이',
  '화이트',
  '크림',
  '아이보리',
  '베이지',
  '네이비',
  '인디고',
  '오트밀',
  '토프',
  '스톤',
]);

/**
 * Resolves finite `[minTemp, maxTemp]` for any garment (even legacy/test records missing min_temp).
 * @param {Record<string, any>} item
 */
export function resolveGarmentTempRange(item: Record<string,any>) {
  const hasExplicitMin =
    item?.min_temp !== null &&
    item?.min_temp !== undefined &&
    item?.min_temp !== '' &&
    Number.isFinite(Number(item.min_temp));
  const hasExplicitMax =
    item?.max_temp !== null &&
    item?.max_temp !== undefined &&
    item?.max_temp !== '' &&
    Number.isFinite(Number(item.max_temp));

  if (hasExplicitMin && hasExplicitMax) {
    return {
      minTemp: Number(item.min_temp),
      maxTemp: Number(item.max_temp),
      hasExplicitMin: true,
      hasExplicitMax: true,
    };
  }

  const sub = String(item?.subcategory || '').toLowerCase();
  const warmth = Number(item?.warmth_level);
  let fallbackMin = 4;
  let fallbackMax = 24;

  if (Number.isFinite(warmth) && warmth >= 1 && warmth <= 5) {
    const byWarmth: Record<number, { min: number; max: number }> = {
      1: { min: 18, max: 35 },
      2: { min: 12, max: 28 },
      3: { min: 5, max: 21 },
      4: { min: -4, max: 14 },
      5: { min: -20, max: 6 },
    };
    const range = byWarmth[Math.round(warmth)] || { min: 4, max: 24 };
    fallbackMin = range.min;
    fallbackMax = range.max;
  } else if (HEAVY_WINTER_OUTER_SUBS.has(sub)) {
    fallbackMin = -18;
    fallbackMax = 8;
  } else if (sub === 'coat' || sub === 'fleece') {
    fallbackMin = -6;
    fallbackMax = 14;
  } else if (sub === 'trench' || sub === 'blazer' || sub === 'jacket' || sub === 'windbreaker') {
    fallbackMin = 5;
    fallbackMax = 21;
  } else if (sub === 'shorts' || sub === 'tank_top' || sub === 'sleeveless') {
    fallbackMin = 20;
    fallbackMax = 38;
  } else if (sub === 'tshirt' || sub === 'short_shirt') {
    fallbackMin = 13;
    fallbackMax = 34;
  } else if (WINTER_BOOTS_SUBS.has(sub)) {
    fallbackMin = -15;
    fallbackMax = 16;
  } else if (OPEN_SUMMER_SHOES.has(sub)) {
    fallbackMin = 22;
    fallbackMax = 38;
  }

  return {
    minTemp: hasExplicitMin ? Number(item.min_temp) : fallbackMin,
    maxTemp: hasExplicitMax ? Number(item.max_temp) : fallbackMax,
    hasExplicitMin,
    hasExplicitMax,
  };
}

/**
 * Stage 1 — Classifies an item into thermal suitability tiers:
 *   1 = Optimal climate fit
 *   2 = Buffer acceptable (used only when Tier 1 is empty)
 *   3 = Last-resort fallback (used only when Tier 1 & 2 are empty)
 *   4 = Climate-disqualified (swimwear in cold, sandals in rain, etc.)
 *
 * @param {Record<string, any>} item
 * @param {Record<string, any>} weatherCtx
 * @returns {1 | 2 | 3 | 4}
 */
export function classifyItemThermalTier(item: Record<string,any>, weatherCtx: Record<string,any>): 1|2|3|4 {
  const avgTemp = Number(weatherCtx?.avgTemp ?? 14);
  const isRainy = Boolean(weatherCtx?.isRainy);
  const isSnowy = Boolean(weatherCtx?.isSnowy);
  const hasExtremeHeatAlert = Boolean(weatherCtx?.hasExtremeHeatAlert);
  const sub = String(item?.subcategory || '').toLowerCase();
  const cat = String(item?.category || '').toLowerCase();
  const thickness = String(item?.thickness || '').trim().toLowerCase();
  const fabric = String(item?.fabric || '').toLowerCase();
  const text = `${sub} ${fabric} ${item?.name || ''} ${item?.name_en || ''} ${item?.notes || ''}`.toLowerCase();

  if (SWIMWEAR_SUBS.has(sub) && avgTemp < 29) return 4;
  if (OPEN_SUMMER_SHOES.has(sub) && (avgTemp < 23 || isRainy || isSnowy)) return 4;
  if (cat === 'bottom' && sub === 'shorts' && avgTemp < 21) return 4;
  if (cat === 'top' && SUMMER_TOP_SUBS.has(sub) && avgTemp < 22) return 4;

  const { minTemp, maxTemp, hasExplicitMin } = resolveGarmentTempRange(item);

  // Severe Coldwave Survival Gate (avgTemp <= -8°C, e.g., -20°C coldwave)
  if (avgTemp <= -8 && cat === 'outer') {
    const exactColdMatch = hasExplicitMin
      ? minTemp <= avgTemp + 6
      : HEAVY_WINTER_OUTER_SUBS.has(sub) && minTemp <= -5;
    if (exactColdMatch) return 1;
    if (
      HEAVY_WINTER_OUTER_SUBS.has(sub) ||
      WINTER_OUTER_SUBS.has(sub) ||
      minTemp <= -4 ||
      HEAVY_COLD_OUTER_TEXT_RE.test(text)
    ) {
      return 2;
    }
    return 3;
  }

  if ((avgTemp <= -8 || (isSnowy && weatherCtx?.hasSnowIceAlert)) && cat === 'shoes') {
    if (WINTER_BOOTS_SUBS.has(sub) || minTemp <= avgTemp + 6) return 1;
    if (minTemp <= 0) return 2;
    return 3;
  }

  if (avgTemp >= 28 || hasExtremeHeatAlert) {
    if (thickness === 'thick' || maxTemp < avgTemp - 3) return 3;
    if (avgTemp >= minTemp - 3 && avgTemp <= maxTemp + 4) return 1;
    return 2;
  }

  const isSuedeWetRisk =
    (isRainy || isSnowy) &&
    (cat === 'shoes' || cat === 'bottom') &&
    (fabric.includes('suede') || text.includes('스웨이드'));

  if (avgTemp >= minTemp - 3 && avgTemp <= maxTemp + 3) {
    if (thickness === 'thin' && avgTemp <= 7) return 2;
    if (thickness === 'thick' && avgTemp >= 21) return 2;
    if (isSuedeWetRisk) return 2;
    return 1;
  }

  if (avgTemp >= minTemp - 8 && avgTemp <= maxTemp + 7) {
    return 2;
  }

  return 3;
}

/**
 * Stage 1 + Stage 2 Slot Pool Resolver:
 *   - Law 1 (Weather Survival First): Lock to optimal climate Tier pool first
 *   - Law 2 (All-Slot Non-Consecutive Hard Gate): Drop D-1 item if >= 1 qualified alternative remains
 * @param {Array<Record<string, any>>} rawPool
 * @param {Record<string, any>} weatherCtx
 * @param {Record<string, any>} cooldownCtx
 * @param {string} presetKey
 * @param {{ allowTier3Fallback?: boolean }} [opts]
 */
export function selectSlotCandidatePool(rawPool: Array<Record<string,any>>, weatherCtx: Record<string,any>, cooldownCtx: Record<string,any>, presetKey: string, opts: { allowTier3Fallback?: boolean; } = {}) {
  const list = Array.isArray(rawPool) ? rawPool : [];
  if (list.length === 0) {
    return { pool: [], thermalQualifiedPool: [], forcedRepeatDueToWeather: false };
  }
  const allowTier3Fallback = opts?.allowTier3Fallback !== false;

  const tier1 = [];
  const tier2 = [];
  const tier3 = [];
  for (const item of list) {
    const tier = classifyItemThermalTier(item, weatherCtx);
    if (tier === 1) tier1.push(item);
    else if (tier === 2) tier2.push(item);
    else if (tier === 3) tier3.push(item);
  }

  let thermalQualifiedPool =
    tier1.length > 0 ? tier1 : tier2.length > 0 ? tier2 : allowTier3Fallback ? tier3 : [];
  if (thermalQualifiedPool.length === 0) {
    return { pool: [], thermalQualifiedPool: [], forcedRepeatDueToWeather: false };
  }

  if (weatherCtx?.hasRainStormAlert && thermalQualifiedPool[0]?.category === 'outer') {
    const waterproof = thermalQualifiedPool.filter((g) => Boolean(g.water_resistant));
    if (waterproof.length > 0) {
      thermalQualifiedPool = waterproof;
    }
  }

  const hardPrev = cooldownCtx?.hardPreviousDayIds || new Set();
  if (hardPrev.size > 0) {
    const nonConsecutive = thermalQualifiedPool.filter((item) => !hardPrev.has(Number(item.id)));
    if (nonConsecutive.length > 0) {
      return { pool: nonConsecutive, thermalQualifiedPool, forcedRepeatDueToWeather: false };
    }
    return { pool: thermalQualifiedPool, thermalQualifiedPool, forcedRepeatDueToWeather: true };
  }

  const virtualPrev = cooldownCtx?.virtualPreviousDayIds || new Set();
  if (virtualPrev.size > 0) {
    const nonConsecutive = thermalQualifiedPool.filter((item) => !virtualPrev.has(Number(item.id)));
    const styleSafeAlternatives = nonConsecutive.filter(
      (item) => computeStylePresetAffinityBonus(item, presetKey) >= 0
    );
    if (styleSafeAlternatives.length > 0) {
      return { pool: nonConsecutive, thermalQualifiedPool, forcedRepeatDueToWeather: false };
    }
  }

  return { pool: thermalQualifiedPool, thermalQualifiedPool, forcedRepeatDueToWeather: false };
}

/**
 * Individual item score within its climate-qualified slot pool.
 */
export function scoreItemForPreset(
  item: GarmentRecord,
  presetSpec: LooseRecord,
  weatherCtx: LooseRecord,
  cooldownCtx: LooseRecord,
  personalColorKey: string | null | undefined,
  tpoCategory: string | null = 'daily',
  dailySeedPrefix = ''
) {
  const avgTemp = Number(weatherCtx?.avgTemp ?? 14);
  const isRainy = Boolean(weatherCtx?.isRainy);
  const isSnowy = Boolean(weatherCtx?.isSnowy);
  const isWindy = Boolean(weatherCtx?.isWindy);
  const hasColdWindAlert = Boolean(weatherCtx?.hasColdWindAlert);
  const hasRainStormAlert = Boolean(weatherCtx?.hasRainStormAlert);
  const hasSnowIceAlert = Boolean(weatherCtx?.hasSnowIceAlert);
  const hasExtremeHeatAlert = Boolean(weatherCtx?.hasExtremeHeatAlert);

  const preferredFormality = presetSpec?.formality || 'smart';
  const sub = String(item?.subcategory || '').toLowerCase();
  const { minTemp, maxTemp } = resolveGarmentTempRange(item);

  let score = 50;
  if (avgTemp >= minTemp && avgTemp <= maxTemp) {
    score += 28;
  } else {
    const dist = avgTemp < minTemp ? minTemp - avgTemp : avgTemp - maxTemp;
    score -= Math.min(35, dist * 3.5);
  }

  if (OPEN_SUMMER_SHOES.has(sub) && avgTemp >= 26 && preferredFormality === 'casual') score += 12;

  if (avgTemp <= 4) {
    if (item.category === 'outer' && WINTER_OUTER_SUBS.has(sub)) score += 18;
    if (item.category === 'shoes' && WINTER_BOOTS_SUBS.has(sub)) score += 16;
  }

  if (isRainy) {
    if (item.water_resistant) score += hasRainStormAlert ? 30 : 22;
    if (item.color_name === '화이트' && (item.category === 'bottom' || item.category === 'shoes')) score -= 18;
    if ((item.notes || '').includes('스웨이드') || String(item.fabric || '').toLowerCase().includes('suede')) score -= 20;
  }

  if (isSnowy && hasSnowIceAlert) {
    if (item.category === 'shoes' && WINTER_BOOTS_SUBS.has(sub)) score += 18;
    if (item.category === 'outer' && WINTER_OUTER_SUBS.has(sub)) score += 14;
  }

  if (isWindy) {
    if (item.category === 'outer' && /coat|trench|jacket|windbreaker|field_jacket|leather_jacket|padding|mustang/.test(sub)) {
      score += hasColdWindAlert ? 20 : 14;
    }
    if (item.category === 'neckwear') score += hasColdWindAlert ? 16 : 12;
    if (item.water_resistant) score += 8;
  }

  if (hasExtremeHeatAlert) {
    if (item.category === 'outer') score -= 22;
    if (/linen|린넨|시어서커|mesh|코튼/i.test(String(item.fabric || ''))) score += 10;
  }

  const thickness = String(item.thickness || '').trim().toLowerCase();
  if (thickness === 'thick') {
    if (avgTemp <= 12) score += 12;
    else if (avgTemp >= 21) score -= 18;
  } else if (thickness === 'thin') {
    if (avgTemp >= 20) score += 12;
    else if (avgTemp <= 7) score -= 16;
  } else if (thickness === 'medium' && avgTemp >= 10 && avgTemp <= 22) {
    score += 6;
  }

  if (preferredFormality && item.formality === preferredFormality) score += 10;
  if (presetSpec?.key) score += computeStylePresetAffinityBonus(item, presetSpec.key);
  score += computePersonalColorBonus(item.color_hex, personalColorKey);
  score += computeTpoAffinityBonus(item, tpoCategory);

  const itemId = Number(item.id);
  if (cooldownCtx?.cooldown2To3Ids?.has(itemId)) score -= 24;
  else if (cooldownCtx?.cooldown4To7Ids?.has(itemId)) score -= 12;

  const wearCount = Number(item.wear_count || 0);
  if (wearCount <= 2) score += 10;
  else if (wearCount <= 4) score += 4;

  if (dailySeedPrefix) {
    score += deterministicUnitFloat(`${dailySeedPrefix}:${itemId}`) * 2.5;
  }
  return score;
}

function classifyColorBucket(item: GarmentRecord) {
  const name = String(item?.color_name || '').trim();
  const rgb = hexToRgb(item?.color_hex);
  const maxC = Math.max(rgb.r, rgb.g, rgb.b);
  const minC = Math.min(rgb.r, rgb.g, rgb.b);
  const chroma = maxC - minC;
  const luma = 0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b;

  if (name === '블랙' || (chroma <= 18 && luma <= 48)) return 'dark_black';
  if (name === '차콜' || (chroma <= 22 && luma <= 88)) return 'dark_charcoal';
  if (name === '네이비' || name === '인디고') return 'navy';
  if (NEUTRAL_COLOR_NAMES.has(name) || chroma <= 28) return 'light_neutral';
  return `accent:${name || `${Math.round(rgb.r / 64)}-${Math.round(rgb.g / 64)}-${Math.round(rgb.b / 64)}`}`;
}

/**
 * Ensemble Color Palette Balance Score.
 */
export function computePaletteBalanceScore(coreItems: GarmentRecord[], presetKey: string) {
  const valid = (coreItems || []).filter(Boolean);
  if (valid.length < 3) return 0;

  let score = 0;
  const buckets = valid.map(classifyColorBucket);
  const blackCount = buckets.filter((b) => b === 'dark_black').length;
  const darkMonoCount = buckets.filter((b) => b === 'dark_black' || b === 'dark_charcoal').length;
  const accentSet = new Set(buckets.filter((b) => b.startsWith('accent:')));
  const neutralCount = buckets.length - buckets.filter((b) => b.startsWith('accent:')).length;
  const uniqueFabrics = new Set(
    valid.map((g: GarmentRecord) => String(g.fabric || '').trim().toLowerCase()).filter(Boolean)
  ).size;

  if (blackCount >= 4 || (valid.length >= 4 && darkMonoCount === valid.length && blackCount >= 3)) {
    score -= presetKey === 'minimal_daily' || uniqueFabrics >= 3 ? 6 : 16;
  } else if (valid.length === 3 && blackCount === 3) {
    score -= presetKey === 'minimal_daily' || uniqueFabrics >= 3 ? 4 : 10;
  }

  const hasLightNeutral = buckets.includes('light_neutral');
  if (neutralCount >= 2 && accentSet.size === 1) score += 14;
  else if (neutralCount >= 2 && accentSet.size === 2) score += 6;
  else if (darkMonoCount >= 1 && hasLightNeutral && accentSet.size === 0) score += 8;
  else if (accentSet.size >= 3) score -= 10;

  return score;
}

/**
 * Ensemble Silhouette Proportion Score.
 */
export function computeSilhouetteHarmonyScore(combo: LooseRecord, presetKey: string) {
  let score = 0;
  const outerText = `${combo.outer?.subcategory || ''} ${combo.outer?.name || ''} ${combo.outer?.hemLength || ''}`.toLowerCase();
  const topText = `${combo.top?.subcategory || ''} ${combo.top?.name || ''}`.toLowerCase();
  const bottomText = `${combo.bottom?.subcategory || ''} ${combo.bottom?.name || ''}`.toLowerCase();
  const shoesText = `${combo.shoes?.subcategory || ''} ${combo.shoes?.name || ''}`.toLowerCase();

  if (presetKey === 'street') {
    if (
      /waist|cropped|bomber|trucker|track|windbreaker|보머|트러커|트랙|윈드브레이커/.test(outerText) &&
      /cargo|parachute|wide|baggy|카고|파라슈트|와이드|배기/.test(bottomText)
    ) {
      score += 12;
    } else if (/parka|fishtail|knee|파카|피쉬테일/.test(outerText) && /jogger|ripstop|cargo|조거|립스톱|카고/.test(bottomText)) {
      score += 10;
    }
  } else if (presetKey === 'hiphop') {
    if (/varsity|puffer|short_padding|padding|mustang|바시티|푸퍼|패딩|무스탕/.test(outerText) && /hoodie|후드/.test(topText)) {
      score += 14;
    }
    if (
      /baggy|wide|bauhaus|cargo|jogger|배기|와이드|바우하우스|카고|조거/.test(bottomText) &&
      /geobasket|hightop|high-top|boots|melting|하이탑|지오바스켓|부츠|멜팅/.test(shoesText)
    ) {
      score += 12;
    }
  } else if (presetKey === 'formal_office' || presetKey === 'business_casual') {
    if (/blazer|coat|trench|블레이저|코트|트렌치/.test(outerText) && /slacks|trousers|슬랙스/.test(bottomText)) {
      score += 10;
    }
  }

  return score;
}

/**
 * Ensemble Fabric Texture Contrast Score.
 */
export function computeFabricContrastScore(combo: LooseRecord) {
  const fabrics = [combo.outer?.fabric, combo.top?.fabric, combo.bottom?.fabric]
    .map((f) => String(f || '').trim().toLowerCase())
    .filter(Boolean);
  if (fabrics.length < 2) return 0;
  const unique = new Set(fabrics).size;
  if (fabrics.length >= 3 && unique === 1) return -8;
  if (unique >= 3) return 10;
  if (fabrics.length === 2 && unique === 2) return 6;
  return 0;
}
