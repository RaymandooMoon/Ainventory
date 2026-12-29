/**
 * Isomorphic AI Outfit Styling Engine (Single Source of Truth)
 * ---------------------------------------------------------------------------
 * Orchestrates Ensemble Candidate Generation (Top-8 per Look), 3 Distinct
 * Variants (`1 / 2 / 3`), and Free vs Premium Paywall Masking.
 */

import {
  CLASSIC_FRINGE_SCARF_RE,
  LOOK_STYLE_PRESETS,
  VARIANT_SLOT_META,
  computePersonalColorBonus,
  deterministicUnitFloat,
  hashStringDeterministic,
  isBottomBeltCompatible,
  resolveLookStylePresetKey,
} from './outfitStylingPresets.js';
import {
  SWIMWEAR_SUBS,
  computeFabricContrastScore,
  computePaletteBalanceScore,
  computeSilhouetteHarmonyScore,
  scoreItemForPreset,
  selectSlotCandidatePool,
} from './outfitStylingScoring.js';

export {
  LOOK_STYLE_PRESETS, LOOK_STYLE_PRESET_LIST, VALID_LOOK_STYLE_KEYS, VARIANT_SLOT_META,
  computePersonalColorBonus, computeStylePresetAffinityBonus, computeTpoAffinityBonus,
  deterministicUnitFloat, extractCooldownContext, hashStringDeterministic,
  isBottomBeltCompatible, normalizeRecommendationPresetKey, parseGarmentDetails,
  resolveLookStylePresetKey, shiftIsoDate,
} from './outfitStylingPresets.js';
export {
  classifyItemThermalTier, computeFabricContrastScore, computePaletteBalanceScore,
  computeSilhouetteHarmonyScore, resolveGarmentTempRange, scoreItemForPreset,
  selectSlotCandidatePool,
} from './outfitStylingScoring.js';

const BAG_SUBS = new Set(['bag', 'tote', 'crossbody', 'briefcase', 'backpack', 'messenger', 'clutch', 'duffel', 'hobo']);
const HEAD_SUBS = new Set(['headwear', 'cap', 'hat', 'beanie', 'beret', 'bucket_hat']);
const NECK_SUBS = new Set(['neckwear', 'scarf', 'muffler', 'tie', 'necktie']);
const GLOVE_SUBS = new Set(['gloves', 'leather_gloves', 'mittens']);
const MID_OUTER_SUBS = new Set(['blazer', 'jacket', 'denim_jacket', 'leather_jacket', 'field_jacket']);
export const MISSING_OUTER_RATIONALE_KO =
  '겉옷이 필요한 날씨지만 옷장에서 알맞은 겉옷을 찾지 못해 겉옷 없이 구성했습니다.';
export const MISSING_OUTER_RATIONALE_EN =
  'The weather calls for a coat, but no suitable one was found in your closet, so this outfit goes without one.';

function withMissingOuterNotice(text, notice) {
  const base = String(text || '').trim();
  if (!base) return notice;
  return base.includes(notice) ? base : `${base} ${notice}`;
}

function isUmbrellaItem(g) {
  return String(g?.subcategory || '') === 'umbrella' || /우산|양산|umbrella|parasol/i.test(`${g?.name || ''} ${g?.name_en || ''}`);
}

function isBeltItem(g) {
  return (
    String(g?.subcategory || '').toLowerCase() === 'belt' ||
    String(g?.slot_key || '').toLowerCase() === 'acc_belt' ||
    (g?.category === 'accessory' && /벨트|\bbelt\b/i.test(`${g?.name || ''} ${g?.name_en || ''}`))
  );
}

function isSheerLegwearTooCold(g, avgTemp) {
  if (String(g?.subcategory || '').trim().toLowerCase() !== 'sheer_socks') return false;
  const rawMin = g?.min_temp;
  if (rawMin === null || rawMin === undefined || rawMin === '' || typeof rawMin === 'boolean') {
    return false;
  }
  if (typeof rawMin === 'string' && rawMin.trim() === '') return false;
  const minTemp = Number(rawMin);
  return Number.isFinite(minTemp) && minTemp > avgTemp;
}

function isMidOuterSub(g) {
  const sk = String(g?.slot_key || '').toLowerCase();
  if (sk === 'outer_mid') return true;
  if (sk === 'outer') return false;
  return MID_OUTER_SUBS.has(String(g?.subcategory || '').toLowerCase());
}

function isMidTopSub(g) {
  const sk = String(g?.slot_key || '').toLowerCase();
  if (sk === 'top_mid') return true;
  if (sk === 'top') return false;
  const sub = String(g?.subcategory || '').toLowerCase();
  return sub === 'cardigan' || sub === 'vest';
}

function buildCategorizedRawPools(activeGarments, avgTemp) {
  const byCat = (cat) =>
    activeGarments.filter(
      (g) => g.category === cat && !(avgTemp < 29 && SWIMWEAR_SUBS.has(String(g.subcategory || '')))
    );

  const allOuterItems = byCat('outer');
  const outerCoatItems = allOuterItems.filter((g) => !isMidOuterSub(g));
  const outerMidItems = allOuterItems.filter(isMidOuterSub);

  const allTopItems = byCat('top');
  const baseTopItems = allTopItems.filter((g) => !isMidTopSub(g));
  const midTopItems = allTopItems.filter(isMidTopSub);

  const pools = {
    headwear: byCat('headwear').concat(
      activeGarments.filter((g) => g.category === 'accessory' && HEAD_SUBS.has(String(g.subcategory || '')))
    ),
    neckwear: byCat('neckwear').concat(
      activeGarments.filter((g) => g.category === 'accessory' && NECK_SUBS.has(String(g.subcategory || '')))
    ),
    outer: outerCoatItems.length > 0 ? outerCoatItems : allOuterItems,
    outer_mid: outerMidItems,
    top: baseTopItems.length > 0 ? baseTopItems : allTopItems,
    top_mid: midTopItems,
    bottom: byCat('bottom'),
    dress: byCat('dress'),
    gloves: byCat('gloves').concat(
      activeGarments.filter((g) => g.category === 'accessory' && GLOVE_SUBS.has(String(g.subcategory || '')))
    ),
    underwear: byCat('underwear'),
    socks: byCat('socks'),
    shoes: byCat('shoes'),
    umbrella: activeGarments.filter(isUmbrellaItem),
    belt: activeGarments.filter(isBeltItem),
    accessory: byCat('accessory')
      .filter((g) => !isUmbrellaItem(g) && !isBeltItem(g) && BAG_SUBS.has(String(g.subcategory || 'bag')))
      .concat(byCat('bag')),
  };

  if (pools.top.length === 0) pools.top = byCat('top');
  if (pools.bottom.length === 0) pools.bottom = byCat('bottom');
  if (pools.shoes.length === 0) pools.shoes = byCat('shoes');
  return pools;
}

function enumerateCoreCombos({
  rankedPools,
  needOuter,
  scoreById,
  preset,
  lookIdx,
  crossLookExcludeIds,
  dailySeedPrefix,
}) {
  const outerTopK = needOuter
    ? (rankedPools.outer.length > 0 ? rankedPools.outer : rankedPools.outer_mid).slice(0, 5)
    : [null];
  const outerOptions = outerTopK.length > 0 ? outerTopK : [null];
  const topOptions = rankedPools.top.length > 0 ? rankedPools.top.slice(0, 5) : [null];
  const bottomOptions = rankedPools.bottom.length > 0 ? rankedPools.bottom.slice(0, 5) : [null];
  const shoesOptions = rankedPools.shoes.length > 0 ? rankedPools.shoes.slice(0, 5) : [null];

  const dressOnlyMode =
    rankedPools.top.length === 0 &&
    rankedPools.bottom.length === 0 &&
    rankedPools.dress.length > 0;

  const enumerated = [];
  if (dressOnlyMode) {
    const dressOptions = rankedPools.dress.slice(0, 5);
    for (const outer of outerOptions) {
      for (const dress of dressOptions) {
        for (const shoes of shoesOptions) {
          const core = [outer, dress, shoes].filter(Boolean);
          if (core.length < 2) continue;
          const itemScoreSum = core.reduce((acc, g) => acc + (scoreById.get(Number(g.id)) ?? 50), 0);
          const coreSig = core.map((g) => Number(g.id)).sort((a, b) => a - b).join('-');
          const dayJitter = dailySeedPrefix
            ? deterministicUnitFloat(`${dailySeedPrefix}:combo:${coreSig}`) * 3.0
            : 0;
          enumerated.push({
            outer,
            top: null,
            bottom: null,
            dress,
            shoes,
            coreSig,
            baseScore: (itemScoreSum / core.length) * 4 + computePaletteBalanceScore(core, preset.key) + dayJitter,
          });
        }
      }
    }
  } else {
    for (const outer of outerOptions) {
      for (const top of topOptions) {
        for (const bottom of bottomOptions) {
          for (const shoes of shoesOptions) {
            const core = [outer, top, bottom, shoes].filter(Boolean);
            if (core.length < 2) continue;

            const itemScoreSum = core.reduce((acc, g) => acc + (scoreById.get(Number(g.id)) ?? 50), 0);
            const paletteScore = computePaletteBalanceScore(core, preset.key);
            const silhouetteScore = computeSilhouetteHarmonyScore({ outer, top, bottom, shoes }, preset.key);
            const fabricScore = computeFabricContrastScore({ outer, top, bottom });

            let crossPenalty = 0;
            if (lookIdx > 0 && crossLookExcludeIds && crossLookExcludeIds.size > 0) {
              for (const g of core) {
                if (crossLookExcludeIds.has(Number(g.id))) crossPenalty += 28;
              }
            }

            const coreSig = core.map((g) => Number(g.id)).sort((a, b) => a - b).join('-');
            const dayJitter = dailySeedPrefix
              ? deterministicUnitFloat(`${dailySeedPrefix}:combo:${coreSig}`) * 3.0
              : 0;

            enumerated.push({
              outer,
              top,
              bottom,
              dress: null,
              shoes,
              coreSig,
              baseScore:
                (itemScoreSum / core.length) * 4 +
                paletteScore +
                silhouetteScore +
                fabricScore -
                crossPenalty +
                dayJitter,
            });
          }
        }
      }
    }
  }

  enumerated.sort((a, b) => b.baseScore - a.baseScore);
  return { enumerated, outerOptions, topOptions, bottomOptions, shoesOptions };
}

function selectDiverseCoresViaMmr(enumerated, slotLengths, maxCandidates) {
  const selectedCores = [];
  const usedCoreSigs = new Set();

  while (selectedCores.length < maxCandidates && enumerated.length > 0) {
    let bestIdx = -1;
    let bestMmrScore = -Infinity;

    for (let i = 0; i < enumerated.length; i += 1) {
      const cand = enumerated[i];
      if (usedCoreSigs.has(cand.coreSig)) continue;

      let penalty = 0;
      for (const picked of selectedCores) {
        if (cand.outer && picked.outer && cand.outer.id === picked.outer.id && slotLengths.outer >= 2) penalty += 28;
        if (cand.top && picked.top && cand.top.id === picked.top.id && slotLengths.top >= 2) penalty += 26;
        if (cand.bottom && picked.bottom && cand.bottom.id === picked.bottom.id && slotLengths.bottom >= 2) penalty += 26;
        if (cand.shoes && picked.shoes && cand.shoes.id === picked.shoes.id && slotLengths.shoes >= 2) penalty += 18;
      }

      const mmrScore = cand.baseScore - penalty;
      if (mmrScore > bestMmrScore) {
        bestMmrScore = mmrScore;
        bestIdx = i;
      }
    }

    if (bestIdx < 0) break;
    const chosen = enumerated[bestIdx];
    usedCoreSigs.add(chosen.coreSig);
    selectedCores.push(chosen);
  }
  return selectedCores;
}

/**
 * Generates up to `maxCandidates` (default 8) diverse, climate-safe, non-consecutive
 * ensemble outfit candidates for a single Look preset.
 * @param {{
 *   weatherCtx: Record<string, any>,
 *   garments: Array<Record<string, any>>,
 *   presetKey: string,
 *   lookId?: string,
 *   lookIdx?: number,
 *   cooldownCtx?: { hardPreviousDayIds?: Set<number>, virtualPreviousDayIds?: Set<number>, cooldown2To3Ids?: Set<number>, cooldown4To7Ids?: Set<number> },
 *   crossLookExcludeIds?: Set<number>,
 *   personalColorKey?: string,
 *   targetDateStr?: string | null,
 *   closetOwner?: string,
 *   tpoCategory?: string | null,
 *   maxCandidates?: number,
 * }} params
 */
export function generateStyledLookCandidates({
  weatherCtx,
  garments,
  presetKey,
  lookId = 'commute',
  lookIdx = 0,
  cooldownCtx = {
    hardPreviousDayIds: new Set(),
    virtualPreviousDayIds: new Set(),
    cooldown2To3Ids: new Set(),
    cooldown4To7Ids: new Set(),
  },
  crossLookExcludeIds = new Set(),
  personalColorKey = 'autumn_warm',
  targetDateStr = null,
  closetOwner = 'sample',
  tpoCategory = 'daily',
  maxCandidates = 8,
}) {
  const active = (Array.isArray(garments) ? garments : []).filter(
    (g) => g && (!g.status || g.status === 'active')
  );
  if (active.length === 0) {
    return { candidates: [], forcedWeatherRepeatSlots: [] };
  }

  const preset = LOOK_STYLE_PRESETS[resolveLookStylePresetKey(presetKey)] || LOOK_STYLE_PRESETS.business_casual;
  const avgTemp = Number(weatherCtx?.avgTemp ?? 14);
  const diurnalSwing = Number(weatherCtx?.diurnalSwing ?? 6);
  const isRainy = Boolean(weatherCtx?.isRainy);
  const isSnowy = Boolean(weatherCtx?.isSnowy);
  const isWindy = Boolean(weatherCtx?.isWindy);
  const needOuter = Boolean(weatherCtx?.needOuter);
  const needWarmAcc = Boolean(weatherCtx?.needWarmAcc);
  const needMidTop = avgTemp <= 19 || diurnalSwing >= 7 || isWindy;
  const needMidOuter = needOuter && (avgTemp <= 15 || diurnalSwing >= 9);

  const rawPools = buildCategorizedRawPools(active, avgTemp);
  const forcedWeatherRepeatSlots = [];
  const dailySeedPrefix = targetDateStr ? `${targetDateStr}|${closetOwner}|${preset.key}|${lookIdx}` : '';
  const dateMatch = String(targetDateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dayIndex = dateMatch
    ? Math.floor(Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3])) / 86_400_000)
    : null;
  const hasRealPrevDay = Boolean(cooldownCtx?.hardPreviousDayIds && cooldownCtx.hardPreviousDayIds.size > 0);
  const CORE_SLOTS = new Set(['outer', 'top', 'bottom', 'shoes', 'dress']);
  const ESSENTIAL_SLOTS = new Set(['outer', 'top', 'bottom', 'shoes', 'dress', 'underwear', 'socks', 'umbrella']);

  const rankedPools = {};
  const scoreById = new Map();

  for (const [slotKey, rawList] of Object.entries(rawPools)) {
    const resolved = selectSlotCandidatePool(rawList, weatherCtx, cooldownCtx, preset.key, {
      allowTier3Fallback: ESSENTIAL_SLOTS.has(slotKey),
    });
    if (resolved.forcedRepeatDueToWeather) forcedWeatherRepeatSlots.push(slotKey);

    let workingPool = resolved.pool;
    let featuredId = null;
    let softDemotedPrevId = null;

    if (!hasRealPrevDay && dayIndex !== null && workingPool.length >= 2 && slotKey !== 'umbrella') {
      const staticRanked = workingPool
        .map((item) => ({
          item,
          sc: scoreItemForPreset(item, preset, weatherCtx, cooldownCtx, personalColorKey, tpoCategory, ''),
        }))
        .sort((a, b) => b.sc - a.sc || Number(a.item.id) - Number(b.item.id));
      const topStatic = staticRanked[0].sc;
      let band = staticRanked.filter((e) => topStatic - e.sc <= 22).slice(0, 6);
      if (band.length < 2) band = staticRanked.slice(0, 2);
      const slotSalt = hashStringDeterministic(`${closetOwner}|${preset.key}|${slotKey}`) % band.length;
      const featuredIdx = (((dayIndex + slotSalt) % band.length) + band.length) % band.length;
      const prevFeaturedIdx = (((dayIndex - 1 + slotSalt) % band.length) + band.length) % band.length;
      featuredId = Number(band[featuredIdx].item.id);
      const prevId = Number(band[prevFeaturedIdx].item.id);
      if (prevId !== featuredId) {
        if (workingPool.length >= 3) {
          const filtered = workingPool.filter((g) => Number(g.id) !== prevId);
          if (filtered.length > 0) workingPool = filtered;
        } else {
          // On 2-item slots keep both items so Variants 2 & 3 stay available, while Primary strictly rotates
          softDemotedPrevId = prevId;
        }
      }
    }

    const scored = workingPool
      .map((item) => {
        let sc = scoreItemForPreset(
          item,
          preset,
          weatherCtx,
          cooldownCtx,
          personalColorKey,
          tpoCategory,
          dailySeedPrefix
        );
        if (featuredId !== null && Number(item.id) === featuredId) sc += 35;
        if (softDemotedPrevId !== null && Number(item.id) === softDemotedPrevId) sc -= 45;
        if (
          lookIdx > 0 &&
          !CORE_SLOTS.has(slotKey) &&
          crossLookExcludeIds &&
          crossLookExcludeIds.has(Number(item.id))
        ) {
          sc -= 18;
        }
        scoreById.set(Number(item.id), sc);
        return { item, sc };
      })
      .sort((a, b) => b.sc - a.sc || Number(a.item.id) - Number(b.item.id));

    rankedPools[slotKey] = scored.map((entry) => entry.item);
  }

  const { enumerated, outerOptions, topOptions, bottomOptions, shoesOptions } = enumerateCoreCombos({
    rankedPools,
    needOuter,
    scoreById,
    preset,
    lookIdx,
    crossLookExcludeIds,
    dailySeedPrefix,
  });

  const selectedCores = selectDiverseCoresViaMmr(
    enumerated,
    {
      outer: outerOptions.length,
      top: topOptions.length,
      bottom: bottomOptions.length,
      shoes: shoesOptions.length,
    },
    maxCandidates
  );

  const pickSecondary = (slotKey, candIdx, excludeId = null, extraFilter = null) => {
    let pool = rankedPools[slotKey] || [];
    if (excludeId !== null) pool = pool.filter((g) => Number(g.id) !== Number(excludeId));
    if (typeof extraFilter === 'function') pool = pool.filter(extraFilter);
    if (pool.length === 0) return null;
    return pool[candIdx % pool.length] || pool[0];
  };

  const prefix = lookIdx === 0 ? 'C' : 'D';
  const candidates = selectedCores.map((core, cIdx) => {
    const chosenOuterMid =
      needMidOuter && rankedPools.outer_mid.length > 0
        ? pickSecondary('outer_mid', cIdx, core.outer?.id ?? null)
        : null;
    const chosenTopMid =
      !core.dress && (needMidTop || preset.key === 'formal_office') && rankedPools.top_mid.length > 0
        ? pickSecondary('top_mid', cIdx, core.top?.id ?? null)
        : null;

    const wantsHeadwear =
      needWarmAcc ||
      (Number(weatherCtx?.tempMax ?? 16) >= 26 && preset.formality === 'casual') ||
      (preset.key === 'hiphop' && avgTemp <= 14);
    const chosenHeadwear = wantsHeadwear ? pickSecondary('headwear', cIdx) : null;

    const wantsNeckwear = needWarmAcc || isWindy || preset.key === 'formal_office';
    let chosenNeckwear = null;
    if (wantsNeckwear) {
      if (preset.key === 'hiphop') {
        const nonClassicNeck = pickSecondary('neckwear', cIdx, null, (g) => {
          const t = `${g.name || ''} ${g.name_en || ''} ${g.fabric || ''}`;
          return !CLASSIC_FRINGE_SCARF_RE.test(t);
        });
        chosenNeckwear = nonClassicNeck || (!chosenHeadwear && avgTemp <= -8 ? pickSecondary('neckwear', cIdx) : null);
      } else {
        chosenNeckwear = pickSecondary('neckwear', cIdx);
      }
    }

    const chosenGloves = avgTemp <= 4 ? pickSecondary('gloves', cIdx) : null;
    const chosenUnderwear = pickSecondary('underwear', cIdx);
    const chosenSocks = pickSecondary('socks', cIdx, null, (g) => !isSheerLegwearTooCold(g, avgTemp));
    const chosenAccessory = pickSecondary('accessory', cIdx);
    const chosenUmbrella = isRainy || isSnowy ? pickSecondary('umbrella', cIdx) : null;

    const bottomSupportsBelt = Boolean(core.bottom && isBottomBeltCompatible(core.bottom));
    const wantsBeltForPreset =
      preset.key === 'formal_office' ||
      preset.key === 'business_casual' ||
      preset.key === 'minimal_daily';
    const chosenBelt =
      bottomSupportsBelt && wantsBeltForPreset && rankedPools.belt.length > 0
        ? pickSecondary('belt', cIdx)
        : null;

    const slotMap = {
      headwear: chosenHeadwear,
      neckwear: chosenNeckwear,
      outer: core.outer || null,
      outer_mid: chosenOuterMid && chosenOuterMid.id !== core.outer?.id ? chosenOuterMid : null,
      top: core.top || null,
      top_mid: chosenTopMid && chosenTopMid.id !== core.top?.id ? chosenTopMid : null,
      bottom: core.bottom || null,
      dress: core.dress || null,
      onepiece: core.dress || null,
      gloves: chosenGloves,
      underwear: chosenUnderwear,
      socks: chosenSocks,
      shoes: core.shoes || null,
      accessory: chosenAccessory,
      belt: chosenBelt,
      acc_belt: chosenBelt,
      umbrella: chosenUmbrella,
      acc_umbrella: chosenUmbrella,
    };

    const items = [
      slotMap.headwear,
      slotMap.neckwear,
      slotMap.outer,
      slotMap.outer_mid,
      slotMap.top,
      slotMap.top_mid,
      slotMap.bottom,
      slotMap.dress,
      slotMap.gloves,
      slotMap.underwear,
      slotMap.socks,
      slotMap.shoes,
      slotMap.accessory,
      slotMap.belt,
      slotMap.umbrella,
    ].filter(Boolean);

    const fullSig = items.map((g) => Number(g.id)).sort((a, b) => a - b).join('-');
    const avgWear =
      items.reduce((acc, g) => acc + Math.max(0, Number(g.wear_count || 0)), 0) /
      Math.max(1, items.length);

    return {
      candidateId: `${prefix}${cIdx + 1}`,
      lookId,
      presetKey: preset.key,
      coreSig: core.coreSig,
      fullSig,
      ensembleScore: Math.round(core.baseScore * 10) / 10,
      avgWear,
      items,
      loadoutBySlot: slotMap,
      beltExcludedReason:
        wantsBeltForPreset && core.bottom && !bottomSupportsBelt && rankedPools.belt.length > 0
          ? `하의 '${core.bottom.name}'은(는) 밴딩/벨트 불가 구조로 분류되어 벨트를 제외하고 깔끔한 허리 실루엣을 유지했습니다.`
          : null,
    };
  });

  const uniqueCandidates = [];
  const seenFullSigs = new Set();
  for (const cand of candidates) {
    if (seenFullSigs.has(cand.fullSig)) continue;
    seenFullSigs.add(cand.fullSig);
    uniqueCandidates.push(cand);
  }

  return { candidates: uniqueCandidates, forcedWeatherRepeatSlots };
}

/**
 * Deterministically picks up to 3 genuinely distinct variants (`1 / 2 / 3`) from the candidate pool.
 * @param {Array<Record<string, any>>} candidates
 * @param {{ count?: number, targetDateStr?: string | null, closetOwner?: string, presetKey?: string, cityKey?: string }} [opts]
 */
export function selectDistinctVariantsFromCandidates(candidates, opts = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length === 0) return [];
  const count = Math.max(1, Math.min(3, Number(opts.count) || 3));

  let primaryIdx = 0;
  if (opts.targetDateStr && list.length > 1) {
    const topScore = list[0].ensembleScore;
    const topBand = [];
    for (let i = 0; i < list.length; i += 1) {
      if (topScore - list[i].ensembleScore <= 4) topBand.push(i);
    }
    if (topBand.length > 1) {
      const seed = `${opts.targetDateStr}|${opts.closetOwner || 'sample'}|${opts.presetKey || 'daily'}|${opts.cityKey || 'seoul'}`;
      primaryIdx = topBand[hashStringDeterministic(seed) % topBand.length];
    }
  }

  const chosen = [list[primaryIdx]];
  const chosenFullSigs = new Set([list[primaryIdx].fullSig]);

  const sharedCoreCount = (candA, candB) => {
    const slots = ['outer', 'top', 'bottom', 'shoes'];
    let shared = 0;
    for (const s of slots) {
      const idA = candA.loadoutBySlot?.[s]?.id;
      const idB = candB.loadoutBySlot?.[s]?.id;
      if (idA && idB && Number(idA) === Number(idB)) shared += 1;
    }
    return shared;
  };

  while (chosen.length < count) {
    let bestCand = null;
    let bestRankScore = -Infinity;
    const isFreshMixSlot = chosen.length === 2;

    for (const cand of list) {
      if (chosenFullSigs.has(cand.fullSig)) continue;
      let overlapPenalty = 0;
      for (const prev of chosen) {
        overlapPenalty += sharedCoreCount(cand, prev) * 24;
      }
      const lowWearBoost = isFreshMixSlot ? Math.max(0, 12 - cand.avgWear * 2) : 0;
      const rankScore = cand.ensembleScore - overlapPenalty + lowWearBoost;
      if (rankScore > bestRankScore) {
        bestRankScore = rankScore;
        bestCand = cand;
      }
    }

    if (!bestCand) break;
    chosenFullSigs.add(bestCand.fullSig);
    chosen.push(bestCand);
  }

  return chosen;
}

/**
 * Formats a recommendation entry (Look 1 or Look 2) with top-level primary fields
 * plus its 3-slot `variants` array (applying paywall stripping if `!isPremium`).
 * @param {{ lookId: string, lookIdx: number, presetKey: string, selectedVariants: Array<Record<string, any>>, weatherCtx?: Record<string, any>, personalColorKey?: string, pcDisplayLabel?: string, bodyMetrics?: Record<string, any> | null, isPremium?: boolean, directorMeta?: Record<string, any> | null }} params
 */
export function buildLookRecommendationPayload({
  lookId,
  lookIdx,
  presetKey,
  selectedVariants,
  weatherCtx,
  personalColorKey,
  pcDisplayLabel,
  bodyMetrics,
  isPremium = true,
  directorMeta = null,
}) {
  const preset = LOOK_STYLE_PRESETS[resolveLookStylePresetKey(presetKey)] || LOOK_STYLE_PRESETS.business_casual;
  const safeSelected = Array.isArray(selectedVariants) ? selectedVariants : [];
  if (safeSelected.length === 0) return null;

  const isMissingOuter = (cand) => weatherCtx?.needOuter === true && !cand?.loadoutBySlot?.outer;

  const buildRationale = (cand, variantIdx) => {
    const missingOuter = isMissingOuter(cand);
    if (cand.directorRationaleKo) {
      return missingOuter
        ? withMissingOuterNotice(cand.directorRationaleKo, MISSING_OUTER_RATIONALE_KO)
        : cand.directorRationaleKo;
    }
    const reasons = [];
    const chosenOuter = cand.loadoutBySlot?.outer || null;
    if (weatherCtx?.needOuter && chosenOuter) {
      if (weatherCtx.isRainy && chosenOuter.water_resistant) {
        reasons.push(
          `강수 확률 ${weatherCtx.precipProb ?? 60}%에 대비해 발수 소재 '${chosenOuter.name}'을(를) 선택했습니다.`
        );
      } else if (weatherCtx.isWindy) {
        reasons.push(
          `풍속 ${weatherCtx.windSpeed ?? 20}km/h 강풍에 체감 온도를 지켜주는 '${chosenOuter.name}' 레이어드를 매치했습니다.`
        );
      } else if (Number(weatherCtx.diurnalSwing ?? 0) >= 8) {
        reasons.push(
          `아침 최저 ${weatherCtx.tempMin}°C · 낮 최고 ${weatherCtx.tempMax}°C(일교차 ${weatherCtx.diurnalSwing}°C)라 탈착하기 편한 '${chosenOuter.name}'을(를) 매치했습니다.`
        );
      } else {
        reasons.push(
          `체감 온도 약 ${weatherCtx.avgTemp}°C에 알맞은 보온감의 '${chosenOuter.name}' 중심 레이어드입니다.`
        );
      }
    } else if (missingOuter) {
      reasons.push(MISSING_OUTER_RATIONALE_KO);
    } else if (typeof weatherCtx?.tempMax === 'number' && Number.isFinite(weatherCtx.tempMax)) {
      reasons.push(
        `낮 기온이 ${weatherCtx.tempMax}°C까지 올라 아우터 없이 쾌적한 단품 실루엣을 구성했습니다.`
      );
    } else {
      reasons.push('겉옷 없이 구성했습니다.');
    }

    if (cand.beltExcludedReason) reasons.push(cand.beltExcludedReason);
    if (bodyMetrics?.shapeShortKo) {
      reasons.push(
        `[${preset.badge} · ${pcDisplayLabel || '퍼스널컬러'} · ${bodyMetrics.shapeShortKo}(${bodyMetrics.chestCm}-${bodyMetrics.waistCm}-${bodyMetrics.hipCm}cm)] ${bodyMetrics.stylingAdvice || ''}`.trim()
      );
    }
    if (variantIdx > 0) {
      const slotMeta = VARIANT_SLOT_META[variantIdx] || VARIANT_SLOT_META[1];
      reasons.push(`(${slotMeta.tagKo})`);
    }
    return reasons.join(' ');
  };

  const computePcSync = (items) =>
    Math.min(
      99,
      Math.round(
        78 +
          items.reduce((acc, it) => acc + computePersonalColorBonus(it.color_hex, personalColorKey), 0) /
            Math.max(1, items.length)
      )
    );

  const hydratedVariants = VARIANT_SLOT_META.map((slotMeta, vIdx) => {
    const cand = safeSelected[vIdx] || null;
    const available = Boolean(cand);
    const locked = vIdx > 0 && !isPremium;

    if (!available) {
      return {
        id: `${lookId}_v${slotMeta.slotNumber}`,
        variantIndex: vIdx,
        slotNumber: slotMeta.slotNumber,
        available: false,
        locked: false,
        tagKo: slotMeta.tagKo,
        tagEn: slotMeta.tagEn,
      };
    }

    if (locked) {
      return {
        id: `${lookId}_v${slotMeta.slotNumber}`,
        variantIndex: vIdx,
        slotNumber: slotMeta.slotNumber,
        available: true,
        locked: true,
        tagKo: slotMeta.tagKo,
        tagEn: slotMeta.tagEn,
      };
    }

    const missingOuter = isMissingOuter(cand);
    const directorRationaleKo = cand.directorRationaleKo || null;
    const directorRationaleEn = cand.directorRationaleEn || null;
    const rationaleEn =
      missingOuter && String(cand.directorRationaleEn || '').trim()
        ? withMissingOuterNotice(cand.directorRationaleEn, MISSING_OUTER_RATIONALE_EN)
        : directorRationaleEn;
    const pcSync = computePcSync(cand.items);
    const suitabilityScore = Math.min(99, Math.max(82, 97 - lookIdx * 2 - vIdx * 2));
    return {
      id: `${lookId}_v${slotMeta.slotNumber}`,
      variantIndex: vIdx,
      slotNumber: slotMeta.slotNumber,
      available: true,
      locked: false,
      candidateId: cand.candidateId,
      tagKo: slotMeta.tagKo,
      tagEn: slotMeta.tagEn,
      title: cand.directorTitleKo || preset.title,
      titleEn: cand.directorTitleEn || preset.titleEn,
      directorTitleKo: cand.directorTitleKo || null,
      directorTitleEn: cand.directorTitleEn || null,
      items: cand.items,
      itemIds: cand.items.map((it) => Number(it.id)),
      loadoutBySlot: cand.loadoutBySlot,
      rationale: buildRationale(cand, vIdx),
      rationaleEn,
      outerMissing: missingOuter,
      directorRationaleKo,
      directorRationaleEn,
      directorItemNotes: cand.directorItemNotes || null,
      suitabilityScore,
      personalColorSync: pcSync,
    };
  });

  const primary = hydratedVariants[0];
  return {
    id: lookId,
    stylePreset: preset.key,
    presetKey: preset.key,
    styleKey: preset.key,
    presetLabelKo: preset.ko,
    presetLabelEn: preset.en,
    badge: preset.badge,
    badgeEn: preset.badgeEn,
    title: primary.title || preset.title,
    titleEn: primary.titleEn || preset.titleEn,
    directorTitleKo: primary.directorTitleKo || null,
    directorTitleEn: primary.directorTitleEn || null,
    directorRationaleKo: primary.directorRationaleKo || null,
    directorRationaleEn: primary.directorRationaleEn || null,
    directorItemNotes: primary.directorItemNotes || null,
    items: primary.items || [],
    itemIds: primary.itemIds || [],
    loadoutBySlot: primary.loadoutBySlot || {},
    rationale: primary.rationale || '',
    rationaleEn: primary.rationaleEn || null,
    outerMissing: Boolean(primary.outerMissing),
    suitabilityScore: primary.suitabilityScore ?? 95,
    personalColorSync: primary.personalColorSync ?? 90,
    variants: hydratedVariants,
    directorUsed: Boolean(directorMeta?.directorUsed),
    directorProvider: directorMeta?.providerUsed || 'ensemble_rules',
    directorModel: directorMeta?.modelUsed || 'ensemble-v1',
  };
}

/**
 * Applies Free vs Premium paywall masking to a recommendation list safely without mutating inputs.
 */
export function applyPaywallToRecommendations(recommendations, isPremium) {
  if (!Array.isArray(recommendations)) return [];
  return recommendations.map((rec) => {
    if (!rec || !Array.isArray(rec.variants)) return rec;
    const nextVariants = rec.variants.map((variant, idx) => {
      if (idx === 0) return { ...variant, locked: false };
      if (isPremium) return { ...variant, locked: false };
      return {
        id: variant.id,
        variantIndex: variant.variantIndex ?? idx,
        slotNumber: variant.slotNumber ?? idx + 1,
        available: Boolean(variant.available),
        locked: true,
        tagKo: variant.tagKo || VARIANT_SLOT_META[idx]?.tagKo || '',
        tagEn: variant.tagEn || VARIANT_SLOT_META[idx]?.tagEn || '',
      };
    });
    return { ...rec, variants: nextVariants };
  });
}
