import {
  ALL_EQUIPPABLE_SLOT_KEYS,
  doesGarmentMatchSubSlot,
  getOppositeSideSubSlot,
  isSwimwearGarment,
  isUmbrellaGarment,
  isWearableStudioGarment,
  mapGarmentToDefaultSubSlot,
  mapGarmentToFittingSlot,
  type FittingSlotKey,
} from '../../services/fittingRenderer.ts';
import { doesGarmentMatchProfileGender } from '../../shared/underwearStylingEngine.js';
import {
  DEMO_SHOWCASE_SLOT_PATTERNS,
  EMPTY_STUDIO_SLOTS,
  INITIAL_LOOK_CACHE_KEY,
  type DemoShowcaseSlotKey,
} from './outfitStudioConstants.ts';
import type {
  GarmentDetailsLike,
  StudioGarmentLike,
  StudioWeatherData,
} from './outfitStudioFormatters.ts';

export type StudioSlotsMap = Record<FittingSlotKey, StudioGarmentLike | null>;

export interface WeatherRecommendationLike {
  readonly loadoutBySlot?: Readonly<Record<string, StudioGarmentLike | null | undefined>> | null;
  readonly items?: readonly (StudioGarmentLike | null | undefined)[] | null;
}

export interface MapWeatherRecOptions {
  readonly allowOutdoorUmbrella?: boolean;
}

export interface ToggledEquipResult {
  readonly nextSlots: StudioSlotsMap;
  readonly targetSlotKey: FittingSlotKey;
  readonly isUnequipping: boolean;
}

export interface RestoredHistorySlotsResult {
  readonly nextSlots: StudioSlotsMap;
  readonly matchedCount: number;
}

const EQUIPPABLE_SLOT_KEY_SET: ReadonlySet<string> = new Set(ALL_EQUIPPABLE_SLOT_KEYS);

const DEMO_SHOWCASE_IGNORED_SLOTS: ReadonlySet<FittingSlotKey> = new Set<FittingSlotKey>([
  'underwear',
  'underwear_top',
]);

// 데모 사진(/seed/demo-cyber-female-*.webp)에 실제로 찍힌 옷의 이미지 이름.
const DEMO_SHOWCASE_ASSETS: ReadonlyArray<readonly [FittingSlotKey, string]> = [
  ['outer', 'cyber-black-moto-jacket'],
  ['top', 's4-winter-15-black-merino-mockneck'],
  ['bottom', 'cyber-black-belted-pleated-skirt'],
  ['socks', 'cyber-black-sheer-stockings'],
  ['shoes', 'cyber-black-combat-boots'],
  ['acc_belt', 's5-31-black-leather-belt'],
  ['jwl_neck', 'cyber-silver-chain-choker'],
];

function normalizeSlotGarmentId(item: StudioGarmentLike | null | undefined): string | null {
  if (!item || item.id == null) return null;
  const raw = String(item.id).trim();
  if (!raw) return null;
  const num = Number(raw);
  return Number.isFinite(num) ? String(num) : raw;
}

/**
 * 현재 착용 중인 노출 의류가 샘플 쇼케이스 코디(buildInitialStudioSlots(garments, null, true))와
 * 정확히 일치하는지 판별한다. underwear / underwear_top은 무시하고,
 * 스타킹·신발·목걸이·벨트 등 나머지 모든 가시 슬롯의 garment id를 슬롯별로 비교한다.
 */
export function doesSlotsMatchDemoShowcase(
  slots: Partial<StudioSlotsMap> | null | undefined,
  garments: readonly StudioGarmentLike[] | null | undefined
): boolean {
  if (!slots || typeof slots !== 'object') return false;
  if (!Array.isArray(garments) || garments.length === 0) return false;
  const expected = buildInitialStudioSlots(garments, null, true);
  // 원래 옷이 없어 비슷한 옷으로 채워진 코디는 사진과 다르므로 일치로 보지 않는다.
  for (const [slotKey, asset] of DEMO_SHOWCASE_ASSETS) {
    if (!String(expected[slotKey]?.image_url || '').includes(`/seed/${asset}.webp`)) return false;
  }
  for (const slotKey of ALL_EQUIPPABLE_SLOT_KEYS) {
    if (DEMO_SHOWCASE_IGNORED_SLOTS.has(slotKey)) continue;
    const expectedId = normalizeSlotGarmentId(expected[slotKey]);
    const actualId = normalizeSlotGarmentId(slots[slotKey]);
    if (expectedId !== actualId) return false;
  }
  return true;
}

function isEquippableSlotKey(key: string): key is FittingSlotKey {
  return EQUIPPABLE_SLOT_KEY_SET.has(key);
}

function createGarmentLookupMap(
  garments: readonly StudioGarmentLike[] | null | undefined
): Map<number, StudioGarmentLike> {
  return new Map((garments || []).map((g) => [Number(g.id), g]));
}

export function isBottomBeltAllowed(bottomItem: StudioGarmentLike | null | undefined): boolean {
  if (!bottomItem || typeof bottomItem !== 'object') return false;
  const rawDet = bottomItem.garment_details;
  let det: GarmentDetailsLike | null = rawDet && typeof rawDet === 'object' ? rawDet : null;
  if (
    !det &&
    typeof bottomItem.garment_details_json === 'string' &&
    bottomItem.garment_details_json.trim()
  ) {
    try {
      const parsed: unknown = JSON.parse(bottomItem.garment_details_json);
      det = parsed && typeof parsed === 'object' ? (parsed as GarmentDetailsLike) : null;
    } catch {
      det = null;
    }
  }
  if (det?.belt_compatible === false) return false;
  if (det?.belt_compatible === true) return true;
  const waistType = String(det?.waist_type || '').toLowerCase();
  if (waistType === 'elastic' || waistType === 'drawstring') return false;
  return true;
}

function resolveWearableGarment(
  byId: ReadonlyMap<number, StudioGarmentLike>,
  raw: StudioGarmentLike | null | undefined
): StudioGarmentLike | null {
  if (!raw) return null;
  const candidate = byId.get(Number(raw.id));
  if (!candidate) return null;
  return isWearableStudioGarment(candidate) ? candidate : null;
}

function buildBaseGarmentsSlots(
  slotMap: Readonly<Record<string, StudioGarmentLike | null | undefined>>,
  resolveItem: (raw: StudioGarmentLike | null | undefined) => StudioGarmentLike | null
): StudioSlotsMap {
  const rawTop = resolveItem(slotMap.top);
  const initialOnepiece = resolveItem(slotMap.onepiece) || resolveItem(slotMap.dress);
  const onepiece =
    !initialOnepiece && rawTop && mapGarmentToFittingSlot(rawTop) === 'onepiece'
      ? rawTop
      : initialOnepiece;
  const hasNonSwimOnepiece = Boolean(onepiece && !isSwimwearGarment(onepiece));

  const rawUnderwearTop = resolveItem(slotMap.underwear_top);
  const rawUnderwear = resolveItem(slotMap.underwear);
  let underwearTop = rawUnderwearTop;
  let underwear: StudioGarmentLike | null = null;
  if (rawUnderwear) {
    const mappedUwSlot = mapGarmentToDefaultSubSlot(rawUnderwear);
    if (mappedUwSlot === 'underwear_top' && !underwearTop) {
      underwearTop = rawUnderwear;
    } else if (!underwearTop || Number(underwearTop.id) !== Number(rawUnderwear.id)) {
      underwear = rawUnderwear;
    }
  }

  return {
    ...EMPTY_STUDIO_SLOTS,
    outer: resolveItem(slotMap.outer),
    outer_mid: resolveItem(slotMap.outer_mid),
    onepiece,
    top:
      hasNonSwimOnepiece || (rawTop && mapGarmentToFittingSlot(rawTop) === 'onepiece')
        ? null
        : rawTop,
    top_mid: hasNonSwimOnepiece ? null : resolveItem(slotMap.top_mid),
    bottom: hasNonSwimOnepiece ? null : resolveItem(slotMap.bottom),
    underwear_top: underwearTop,
    underwear,
    shoes: resolveItem(slotMap.shoes),
  };
}

function withAccessoriesFromSlotMap(
  baseSlots: Readonly<StudioSlotsMap>,
  slotMap: Readonly<Record<string, StudioGarmentLike | null | undefined>>,
  allGarments: readonly StudioGarmentLike[],
  resolveItem: (raw: StudioGarmentLike | null | undefined) => StudioGarmentLike | null,
  flags: { allowOutdoorUmbrella: boolean; isChillyOrWindy: boolean; isRainyWeather: boolean }
): StudioSlotsMap {
  const next: StudioSlotsMap = { ...baseSlots };
  const candidateAcc = resolveItem(slotMap.accessory);
  const candidateNeck = resolveItem(slotMap.neckwear) || resolveItem(slotMap.acc_neck);
  const candidateHead = resolveItem(slotMap.headwear) || resolveItem(slotMap.acc_head);
  const candidateBelt = resolveItem(slotMap.acc_belt) || resolveItem(slotMap.belt);
  const candidateUmbrella = flags.allowOutdoorUmbrella
    ? resolveItem(slotMap.acc_umbrella) ||
      resolveItem(slotMap.umbrella) ||
      (flags.isRainyWeather
        ? allGarments.find((g) => isWearableStudioGarment(g) && isUmbrellaGarment(g)) || null
        : null)
    : null;

  if (candidateAcc) {
    const mappedAccSlot = mapGarmentToDefaultSubSlot(candidateAcc);
    if (mappedAccSlot !== 'acc_belt' || isBottomBeltAllowed(next.bottom)) {
      next[mappedAccSlot] = candidateAcc;
    }
  }
  if (candidateBelt && isBottomBeltAllowed(next.bottom) && !next.acc_belt) {
    next.acc_belt = candidateBelt;
  }
  if (candidateNeck && !next.acc_neck) next.acc_neck = candidateNeck;
  if (flags.isChillyOrWindy && candidateHead && !next.acc_head) next.acc_head = candidateHead;
  if (candidateUmbrella) next.acc_umbrella = candidateUmbrella;
  return next;
}

function withRemainingRecItems(
  baseSlots: Readonly<StudioSlotsMap>,
  items: readonly (StudioGarmentLike | null | undefined)[] | null | undefined,
  resolveItem: (raw: StudioGarmentLike | null | undefined) => StudioGarmentLike | null,
  allowOutdoorUmbrella: boolean
): StudioSlotsMap {
  const next: StudioSlotsMap = { ...baseSlots };
  if (!Array.isArray(items)) return next;

  const assignedGarmentIds = new Set(
    Object.values(next)
      .filter((g): g is StudioGarmentLike => Boolean(g && g.id != null))
      .map((g) => Number(g.id))
  );

  for (const raw of items) {
    const item = resolveItem(raw);
    if (!item) continue;
    const itemId = Number(item.id);
    if (Number.isFinite(itemId) && assignedGarmentIds.has(itemId)) continue;

    const defaultKey = mapGarmentToDefaultSubSlot(item);
    if (defaultKey === 'acc_umbrella' && !allowOutdoorUmbrella) continue;
    if (defaultKey === 'acc_belt' && !isBottomBeltAllowed(next.bottom)) continue;

    if (defaultKey === 'onepiece' && !next.onepiece) {
      next.onepiece = item;
      assignedGarmentIds.add(itemId);
      if (!isSwimwearGarment(item)) {
        next.top = null;
        next.top_mid = null;
        next.bottom = null;
        next.acc_belt = null;
      }
    } else if (defaultKey === 'top' || defaultKey === 'top_mid' || defaultKey === 'bottom') {
      if (!next[defaultKey] && !(next.onepiece && !isSwimwearGarment(next.onepiece))) {
        next[defaultKey] = item;
        assignedGarmentIds.add(itemId);
      }
    } else if (defaultKey !== 'onepiece' && !next[defaultKey]) {
      next[defaultKey] = item;
      assignedGarmentIds.add(itemId);
    }
  }
  return next;
}

export function mapWeatherRecToSlots(
  rec: WeatherRecommendationLike | null | undefined,
  allGarments: readonly StudioGarmentLike[] | null | undefined,
  weather: StudioWeatherData | null | undefined,
  options: MapWeatherRecOptions = {}
): StudioSlotsMap {
  const allowOutdoorUmbrella = options?.allowOutdoorUmbrella !== false;
  const safeGarments = Array.isArray(allGarments) ? allGarments : [];
  const byId = createGarmentLookupMap(safeGarments);
  const resolveItem = (raw: StudioGarmentLike | null | undefined) =>
    resolveWearableGarment(byId, raw);

  const slotMap = rec?.loadoutBySlot || {};
  const isChillyOrWindy = Boolean(
    weather?.isWindy || (typeof weather?.avgTemp === 'number' && weather.avgTemp <= 11)
  );
  const isRainyWeather = Boolean(
    weather?.isRainy || weather?.isRaining || weather?.scenarioKey === 'rainy_cool'
  );

  const baseSlots = buildBaseGarmentsSlots(slotMap, resolveItem);
  const withAcc = withAccessoriesFromSlotMap(baseSlots, slotMap, safeGarments, resolveItem, {
    allowOutdoorUmbrella,
    isChillyOrWindy,
    isRainyWeather,
  });
  const populated = withRemainingRecItems(withAcc, rec?.items, resolveItem, allowOutdoorUmbrella);

  return populated.acc_belt && !isBottomBeltAllowed(populated.bottom)
    ? { ...populated, acc_belt: null }
    : populated;
}

function findFirstForSlot(
  wearableList: readonly StudioGarmentLike[],
  slotKey: FittingSlotKey
): StudioGarmentLike | null {
  return wearableList.find((g) => doesGarmentMatchSubSlot(g, slotKey)) || null;
}

function findFirstMatchingPattern(
  wearableList: readonly StudioGarmentLike[],
  slotKey: DemoShowcaseSlotKey
): StudioGarmentLike | null {
  const patterns = DEMO_SHOWCASE_SLOT_PATTERNS[slotKey];
  for (const pattern of patterns) {
    const matched = wearableList.find(
      (g) =>
        doesGarmentMatchSubSlot(g, slotKey) &&
        pattern.test(
          `${g.name || ''} ${g.name_en || ''} ${g.subcategory || ''} ${g.color_name || ''} ${g.image_url || ''}`
        )
    );
    if (matched) return matched;
  }
  return null;
}

function buildPreEquippedStudioSlots(
  wearableList: readonly StudioGarmentLike[],
  preEquippedGarment: StudioGarmentLike
): StudioSlotsMap {
  const targetSlot = mapGarmentToDefaultSubSlot(preEquippedGarment);
  const preIsNonSwimOnepiece = targetSlot === 'onepiece' && !isSwimwearGarment(preEquippedGarment);
  const next: StudioSlotsMap = {
    ...EMPTY_STUDIO_SLOTS,
    top: preIsNonSwimOnepiece ? null : findFirstForSlot(wearableList, 'top'),
    bottom: preIsNonSwimOnepiece ? null : findFirstForSlot(wearableList, 'bottom'),
    shoes: findFirstForSlot(wearableList, 'shoes'),
  };
  const pairingItems = Array.isArray(preEquippedGarment.__pairingItems)
    ? preEquippedGarment.__pairingItems
    : [];
  for (const pairItem of pairingItems) {
    if (!pairItem) continue;
    const resolvedPair =
      wearableList.find((g) => Number(g.id) === Number(pairItem.id)) || pairItem;
    if (resolvedPair && isWearableStudioGarment(resolvedPair)) {
      const pairSlot = mapGarmentToDefaultSubSlot(resolvedPair);
      if (pairSlot && pairSlot !== targetSlot) {
        next[pairSlot] = resolvedPair;
      }
    }
  }
  next[targetSlot] = preEquippedGarment;
  return next;
}

function buildDemoShowcaseSlots(wearableList: readonly StudioGarmentLike[]): StudioSlotsMap {
  return {
    ...EMPTY_STUDIO_SLOTS,
    outer: findFirstMatchingPattern(wearableList, 'outer'),
    top: findFirstMatchingPattern(wearableList, 'top') || findFirstForSlot(wearableList, 'top'),
    bottom:
      findFirstMatchingPattern(wearableList, 'bottom') || findFirstForSlot(wearableList, 'bottom'),
    socks:
      findFirstMatchingPattern(wearableList, 'socks') || findFirstForSlot(wearableList, 'socks'),
    shoes:
      findFirstMatchingPattern(wearableList, 'shoes') || findFirstForSlot(wearableList, 'shoes'),
    acc_belt: findFirstMatchingPattern(wearableList, 'acc_belt'),
    jwl_neck: findFirstMatchingPattern(wearableList, 'jwl_neck'),
  };
}

export function buildInitialStudioSlots(
  garments: readonly StudioGarmentLike[] | null | undefined,
  preEquippedGarment: StudioGarmentLike | null | undefined,
  preferDemoShowcaseLook = false,
  profileGender: string | null = null
): StudioSlotsMap {
  const rawWearableList = (Array.isArray(garments) ? garments : []).filter((g) =>
    isWearableStudioGarment(g)
  );
  const normalizedGender =
    profileGender === 'female' ? 'female' : profileGender === 'male' ? 'male' : null;
  const genderMatchedList =
    !preEquippedGarment && !preferDemoShowcaseLook && normalizedGender
      ? rawWearableList.filter((g) => doesGarmentMatchProfileGender(g, normalizedGender))
      : rawWearableList;
  const wearableList = genderMatchedList.length > 0 ? genderMatchedList : rawWearableList;

  if (preEquippedGarment && isWearableStudioGarment(preEquippedGarment)) {
    return buildPreEquippedStudioSlots(wearableList, preEquippedGarment);
  }

  if (preferDemoShowcaseLook && wearableList.length > 0) {
    return buildDemoShowcaseSlots(wearableList);
  }

  if (wearableList.length > 0) {
    const initialTop = findFirstForSlot(wearableList, 'top');
    const initialBottom = findFirstForSlot(wearableList, 'bottom');
    const initialOnepiece =
      !initialTop && !initialBottom ? findFirstForSlot(wearableList, 'onepiece') : null;
    return {
      ...EMPTY_STUDIO_SLOTS,
      top: initialTop,
      bottom: initialBottom,
      onepiece: initialOnepiece,
      shoes: findFirstForSlot(wearableList, 'shoes'),
    };
  }

  return { ...EMPTY_STUDIO_SLOTS };
}

export function readCachedInitialStudioSlots(
  scopeKey: string | null | undefined,
  garments: readonly StudioGarmentLike[] | null | undefined,
  excludeGarmentIds: ReadonlySet<number> | readonly number[] | null = null
): StudioSlotsMap | null {
  if (typeof window === 'undefined' || !window.localStorage || !scopeKey) return null;
  if (!Array.isArray(garments) || garments.length === 0) return null;
  try {
    const raw = window.localStorage.getItem(INITIAL_LOOK_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const payload = parsed as { scopeKey?: unknown; slotIds?: Record<string, unknown> };
    if (payload.scopeKey !== scopeKey || !payload.slotIds || typeof payload.slotIds !== 'object') {
      return null;
    }
    const excludeSet = new Set<number>();
    if (excludeGarmentIds instanceof Set || Array.isArray(excludeGarmentIds)) {
      for (const rawId of excludeGarmentIds) {
        const id = Number(rawId);
        if (Number.isSafeInteger(id) && id > 0) excludeSet.add(id);
      }
    }
    const byId = createGarmentLookupMap(garments);
    const hydrated: StudioSlotsMap = { ...EMPTY_STUDIO_SLOTS };
    let matchedCount = 0;
    for (const slotKey of ALL_EQUIPPABLE_SLOT_KEYS) {
      const idNum = Number(payload.slotIds[slotKey]);
      if (!Number.isFinite(idNum) || idNum <= 0) continue;
      if (excludeSet.has(idNum)) return null;
      const found = byId.get(idNum);
      if (!found || !isWearableStudioGarment(found)) return null;
      hydrated[slotKey] = found;
      matchedCount += 1;
    }
    if (matchedCount === 0 || (!hydrated.top && !hydrated.onepiece && !hydrated.bottom)) {
      return null;
    }
    return hydrated;
  } catch {
    return null;
  }
}

export function writeCachedInitialStudioSlots(
  scopeKey: string | null | undefined,
  slotsMap: Partial<StudioSlotsMap> | null | undefined
): void {
  if (typeof window === 'undefined' || !window.localStorage || !scopeKey || !slotsMap) return;
  try {
    const slotIds: Partial<Record<FittingSlotKey, number>> = {};
    let count = 0;
    for (const slotKey of ALL_EQUIPPABLE_SLOT_KEYS) {
      const idNum = Number(slotsMap[slotKey]?.id);
      if (Number.isFinite(idNum) && idNum > 0) {
        slotIds[slotKey] = idNum;
        count += 1;
      }
    }
    if (count === 0) return;
    window.localStorage.setItem(
      INITIAL_LOOK_CACHE_KEY,
      JSON.stringify({ scopeKey, slotIds, savedAt: Date.now() })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function computeToggledEquipSlots(
  slots: StudioSlotsMap,
  item: StudioGarmentLike,
  activeSlotKey: FittingSlotKey
): ToggledEquipResult {
  const defaultSubSlot = mapGarmentToDefaultSubSlot(item);
  const isUnderwearItem = defaultSubSlot === 'underwear' || defaultSubSlot === 'underwear_top';
  const targetSlotKey: FittingSlotKey = isUnderwearItem
    ? defaultSubSlot
    : doesGarmentMatchSubSlot(item, activeSlotKey)
      ? activeSlotKey
      : defaultSubSlot;
  const isUnequipping = slots[targetSlotKey]?.id === item.id;

  const nextSlots: StudioSlotsMap = {
    ...slots,
    [targetSlotKey]: isUnequipping ? null : item,
  };

  if (!isUnequipping) {
    if (targetSlotKey === 'onepiece' && !isSwimwearGarment(item)) {
      nextSlots.top = null;
      nextSlots.top_mid = null;
      nextSlots.bottom = null;
    } else if (
      (targetSlotKey === 'top' || targetSlotKey === 'top_mid' || targetSlotKey === 'bottom') &&
      nextSlots.onepiece &&
      !isSwimwearGarment(nextSlots.onepiece)
    ) {
      nextSlots.onepiece = null;
    }
  }

  return { nextSlots, targetSlotKey, isUnequipping };
}

export function buildSlotsFromSavedOutfit(
  outfit: { readonly item_ids?: readonly (number | string)[] | null } | null | undefined,
  garments: readonly StudioGarmentLike[]
): StudioSlotsMap {
  const byId = createGarmentLookupMap(garments);
  const next: StudioSlotsMap = { ...EMPTY_STUDIO_SLOTS };
  for (const rawId of outfit?.item_ids || []) {
    const g = byId.get(Number(rawId));
    if (!g || !isWearableStudioGarment(g)) continue;
    const defaultKey = mapGarmentToDefaultSubSlot(g);
    if (!next[defaultKey]) {
      next[defaultKey] = g;
    } else {
      const oppKey = getOppositeSideSubSlot(defaultKey);
      if (oppKey && !next[oppKey]) {
        next[oppKey] = g;
      }
    }
  }
  if (next.onepiece && !isSwimwearGarment(next.onepiece)) {
    next.top = null;
    next.bottom = null;
  }
  return next;
}

export function buildSlotsFromHistoryIds(
  slotGarmentIds: Readonly<Record<string, number | string | null | undefined>> | null | undefined,
  garments: readonly StudioGarmentLike[]
): RestoredHistorySlotsResult | null {
  if (!slotGarmentIds || typeof slotGarmentIds !== 'object') return null;
  const entries = Object.entries(slotGarmentIds);
  if (entries.length === 0) return null;

  const byId = createGarmentLookupMap(garments);
  const next: StudioSlotsMap = { ...EMPTY_STUDIO_SLOTS };
  let matchedCount = 0;
  for (const [slotKey, rawId] of entries) {
    const g = byId.get(Number(rawId));
    if (!g || !isWearableStudioGarment(g)) continue;
    if (isEquippableSlotKey(slotKey)) {
      next[slotKey] = g;
      matchedCount += 1;
    }
  }
  if (matchedCount === 0) return null;
  return { nextSlots: next, matchedCount };
}

function parsePositiveSafeId(rawId: unknown): number | null {
  if (rawId == null || String(rawId).trim() === '') return null;
  const id = Number(rawId);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// Collect positive safe garment ids belonging to the present closet or wishlist.
export function collectSeenClosetIds(
  closetKey: string,
  garments: readonly StudioGarmentLike[] | null | undefined,
  wishlistGarments: readonly StudioGarmentLike[] | null | undefined = []
): Set<number> {
  const ids = new Set<number>();
  if (!closetKey) return ids;
  for (const g of garments || []) {
    if (g?.closet_owner !== closetKey) continue;
    const id = parsePositiveSafeId(g.id);
    if (id !== null) ids.add(id);
  }
  for (const g of wishlistGarments || []) {
    const id = parsePositiveSafeId(g?.id);
    if (id !== null) ids.add(id);
  }
  return ids;
}

// Return slot keys whose garment was seen before and is missing now.
export function findGarmentsThatLeft(
  seenIds: ReadonlySet<number>,
  currentIds: ReadonlySet<number>,
  slots: Partial<StudioSlotsMap> | null | undefined
): FittingSlotKey[] {
  if (!slots || seenIds.size === 0) return [];
  const left: FittingSlotKey[] = [];
  for (const slotKey of ALL_EQUIPPABLE_SLOT_KEYS) {
    const id = parsePositiveSafeId(slots[slotKey]?.id);
    if (id !== null && seenIds.has(id) && !currentIds.has(id)) {
      left.push(slotKey);
    }
  }
  return left;
}
