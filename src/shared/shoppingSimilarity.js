// @ts-check
/**
 * Shared shopping duplicate similarity scoring for server and offline fallback.
 */
import {
  colorSimilarityScore,
  deltaE76,
  parseHexToRgb,
  rgbToCieLab,
} from './colorMath.js';

/**
 * @typedef {{
 *   subcategory?: string | null,
 *   color_name?: string | null,
 *   color_hex?: string | null,
 * }} ShoppingComparableItem
 */

/**
 * @typedef {{
 *   similarity: number,
 *   colorCompared: boolean,
 *   subcategoryKnown: boolean,
 * }} OwnedItemScore
 */

/**
 * @typedef {'buy' | 'consider' | 'skip' | 'unknown'} ShoppingVerdict
 */

/**
 * @typedef {{
 *   verdict: ShoppingVerdict,
 *   similarCount: number,
 *   maxSimilarity: number,
 *   uncomparedCount: number,
 * }} ShoppingVerdictResult
 */

/** @type {Readonly<Record<string, readonly string[]>>} */
export const RELATED_SUBCATEGORIES = {
  knit: ['cardigan', 'sweatshirt', 'hoodie'],
  cardigan: ['knit', 'jacket', 'fleece'],
  shirt: ['blouse', 'short_shirt', 'tshirt'],
  short_shirt: ['shirt', 'tshirt', 'sleeveless'],
  tshirt: ['short_shirt', 'tank_top', 'sleeveless', 'sweatshirt'],
  tank_top: ['sleeveless', 'tshirt'],
  sleeveless: ['tank_top', 'tshirt', 'blouse'],
  sweatshirt: ['hoodie', 'knit', 'tshirt'],
  hoodie: ['sweatshirt', 'fleece', 'windbreaker'],
  trench: ['coat', 'field_jacket', 'windbreaker'],
  coat: ['trench', 'blazer', 'long_padding', 'mustang'],
  blazer: ['jacket', 'coat', 'leather_jacket'],
  jacket: ['windbreaker', 'denim_jacket', 'field_jacket', 'leather_jacket', 'blazer'],
  windbreaker: ['jacket', 'field_jacket', 'trench'],
  denim_jacket: ['jacket', 'field_jacket', 'leather_jacket'],
  leather_jacket: ['jacket', 'mustang', 'blazer'],
  field_jacket: ['jacket', 'windbreaker', 'trench'],
  padding: ['short_padding', 'long_padding', 'fleece'],
  short_padding: ['padding', 'long_padding', 'fleece', 'mustang'],
  long_padding: ['padding', 'short_padding', 'coat'],
  fleece: ['padding', 'short_padding', 'cardigan'],
  mustang: ['leather_jacket', 'coat', 'short_padding'],
  slacks: ['chinos', 'denim'],
  denim: ['chinos', 'cargo', 'slacks'],
  chinos: ['slacks', 'cargo', 'denim'],
  cargo: ['chinos', 'jogger', 'denim'],
  jogger: ['cargo', 'shorts'],
  shorts: ['skirt', 'jogger'],
  swimsuit: ['bikini', 'rashguard'],
  bikini: ['swimsuit', 'rashguard'],
  rashguard: ['swim_trunks', 'swimsuit'],
  swim_trunks: ['rashguard', 'shorts'],
  sneakers: ['loafers', 'derby', 'slides'],
  loafers: ['derby', 'sneakers', 'boots'],
  derby: ['loafers', 'boots'],
  boots: ['long_boots', 'snow_boots', 'derby', 'loafers'],
  long_boots: ['boots', 'snow_boots'],
  snow_boots: ['long_boots', 'boots'],
  sandals: ['slides', 'flip_flops'],
  slides: ['sandals', 'flip_flops'],
  flip_flops: ['slides', 'sandals'],
  sunglasses: ['glasses'],
  glasses: ['sunglasses'],
};

/**
 * Computes a 0-1 color similarity ratio, or null when neither hex nor name can compare.
 * @param {string | null | undefined} hexA
 * @param {string | null | undefined} hexB
 * @param {string | null | undefined} [nameA]
 * @param {string | null | undefined} [nameB]
 * @returns {number | null}
 */
export function computeColorSimilarityRatio(hexA, hexB, nameA = '', nameB = '') {
  const rgbA = parseHexToRgb(hexA);
  const rgbB = parseHexToRgb(hexB);
  /** @type {number | null} */
  let ratio = null;
  if (rgbA && rgbB) {
    const de = deltaE76(rgbToCieLab(rgbA.r, rgbA.g, rgbA.b), rgbToCieLab(rgbB.r, rgbB.g, rgbB.b));
    const score = colorSimilarityScore(hexA, hexB);
    ratio = Math.max((score ?? 0) / 100, Math.max(0, 1 - de / 48));
  }

  const normA = String(nameA || '').trim();
  const normB = String(nameB || '').trim();
  if (normA && normB && normA === normB) {
    ratio = Math.max(ratio ?? 0, 0.88);
  } else if (
    (normA.includes('네이비') && normB.includes('인디고')) ||
    (normA.includes('인디고') && normB.includes('네이비')) ||
    (normA.includes('화이트') && normB.includes('크림')) ||
    (normA.includes('크림') && normB.includes('화이트')) ||
    (normA.includes('차콜') && normB.includes('블랙')) ||
    (normA.includes('블랙') && normB.includes('차콜'))
  ) {
    ratio = Math.max(ratio ?? 0, 0.65);
  }
  return ratio === null ? null : Math.min(1, ratio);
}

/**
 * Scores one owned item against a candidate; unknown subcategory and color yields 0.
 * @param {ShoppingComparableItem | null | undefined} candidate
 * @param {ShoppingComparableItem | null | undefined} item
 * @returns {OwnedItemScore}
 */
export function scoreOwnedItem(candidate, item) {
  const cleanSubA = String(candidate?.subcategory ?? '').trim();
  const cleanSubB = String(item?.subcategory ?? '').trim();
  const subcategoryKnown = Boolean(cleanSubA && cleanSubB);
  const relatedSubs =
    subcategoryKnown && Object.hasOwn(RELATED_SUBCATEGORIES, cleanSubA)
      ? RELATED_SUBCATEGORIES[cleanSubA]
      : [];

  let subScore = 14;
  if (!subcategoryKnown) {
    subScore = 28;
  } else if (cleanSubA === cleanSubB) {
    subScore = 45;
  } else if (relatedSubs.includes(cleanSubB)) {
    subScore = 28;
  }

  const cRatio = computeColorSimilarityRatio(
    candidate?.color_hex,
    item?.color_hex,
    String(candidate?.color_name ?? '').trim(),
    String(item?.color_name ?? '').trim()
  );
  const colorCompared = cRatio !== null;
  let similarity = 0;
  if (!subcategoryKnown && !colorCompared) {
    similarity = 0;
  } else if (colorCompared) {
    similarity = Math.min(98, subScore + Math.round(cRatio * 53));
  } else {
    similarity = Math.round((subScore / 45) * 80);
  }

  return {
    similarity,
    colorCompared,
    subcategoryKnown,
  };
}

/**
 * Decides the shopping verdict from scored same-category items.
 * @param {readonly OwnedItemScore[]} scored
 * @returns {ShoppingVerdictResult}
 */
export function decideShoppingVerdict(scored) {
  const sorted = (Array.isArray(scored) ? [...scored] : []).sort(
    (a, b) => b.similarity - a.similarity
  );
  const similar = sorted.filter((i) => i.similarity >= 68);
  const near = sorted.filter((i) => i.colorCompared && i.subcategoryKnown && i.similarity >= 83);
  const uncomparedCount = sorted.filter((i) => !i.colorCompared && !i.subcategoryKnown).length;
  const allUncompared = sorted.length > 0 && uncomparedCount === sorted.length;
  const maxSimilarity = sorted.length > 0 && !allUncompared ? sorted[0].similarity : 0;
  const topSimilar = similar[0];
  const topIsStrongNear = Boolean(
    topSimilar &&
      topSimilar.colorCompared &&
      topSimilar.subcategoryKnown &&
      topSimilar.similarity >= 86
  );

  /** @type {ShoppingVerdict} */
  let verdict = 'buy';
  if ((near.length >= 1 && similar.length >= 2) || topIsStrongNear) {
    verdict = 'skip';
  } else if (similar.length >= 1) {
    verdict = 'consider';
  } else if (uncomparedCount >= 1) {
    verdict = 'unknown';
  }

  return {
    verdict,
    similarCount: similar.length,
    maxSimilarity,
    uncomparedCount,
  };
}
