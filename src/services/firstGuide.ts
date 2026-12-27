import {
  GUEST_DEVICE_OWNER_ID,
  getCurrentDeviceMemberId,
  normalizeDeviceMemberId,
} from './deviceOwner.ts';
import {
  type GarmentWearLike,
  computeWardrobeUtilization,
  isGarmentWorn,
  sumGarmentWearCounts,
} from '../utils/wardrobeUtilization.ts';

export type FirstGuideStep = 'look' | 'record' | 'result' | 'done' | 'dismissed';

export type FirstGuideSaveStatus = 'worn' | 'planned';

export interface FirstGuideScope {
  memberId?: string | number | null;
  closet?: string | null;
  isSample?: boolean;
}

export interface FirstGuideStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

export interface FirstGuideStorageOptions {
  localStorage?: FirstGuideStorageLike | null;
  sessionStorage?: FirstGuideStorageLike | null;
}

export interface FirstGuideResultMeta {
  beforePct: number;
  afterPct: number;
  beforeWornCount: number;
  afterWornCount: number;
  totalCount: number;
  status: FirstGuideSaveStatus;
  utilizationChanged: boolean;
  alreadyWornOnly: boolean;
  computedFromSample: boolean;
  confirmed: boolean;
  differentCloset?: boolean;
  savedItemIds: number[];
}

export interface FirstGuideState {
  version: 1;
  step: FirstGuideStep;
  selectedItemIds: number[];
  lookConfirmedAt: string | null;
  result: FirstGuideResultMeta | null;
  updatedAt: string | null;
}

export type FirstGuideEvent =
  | { type: 'LOOK_CHANGED'; itemIds: readonly (number | string)[] }
  | { type: 'LOOK_CONFIRMED'; itemIds: readonly (number | string)[] }
  | {
      type: 'ENTRY_SAVED';
      result: FirstGuideResultMeta;
      isEdit?: boolean;
      wornDate?: string;
      todayDate?: string;
    }
  | { type: 'STATS_VIEWED' }
  | { type: 'DISMISS' };

export interface BilingualText {
  ko: string;
  en: string;
}

export interface CalendarEntryWearLike {
  status?: string | null;
  item_ids?: readonly (number | string)[] | null;
  hidden_item_count?: number | null;
  outfit_id?: number | string | null;
}

export type FirstGuideActionKind =
  | 'add_clothes'
  | 'go_outfits'
  | 'confirm_look'
  | 'open_today_record'
  | 'complete_stats'
  | 'go_stats'
  | 'noop';

export interface FirstGuidePresentation {
  step: 'look' | 'record' | 'result';
  progress: { current: number; total: number };
  progressLabel: string;
  sampleLabel: BilingualText | null;
  message: BilingualText;
  cta: BilingualText;
  ctaDisabled: boolean;
  ctaAction?: FirstGuideActionKind;
  skipLabel: BilingualText;
  regionLabel: BilingualText;
}

// Member progress and skip choices are kept in localStorage on this browser/device
// until site data is cleared or another member signs in on this device.
export const FIRST_GUIDE_STORAGE_PREFIX = 'ainventory_first_guide_v1';
// Sample visitor progress and skip choices are kept in sessionStorage for the current browser tab session only.
export const FIRST_GUIDE_SAMPLE_SESSION_KEY = 'ainventory_first_guide_sample_v1';
export const FIRST_GUIDE_TOTAL_STEPS = 3;

const VALID_STEPS: ReadonlySet<string> = new Set([
  'look',
  'record',
  'result',
  'done',
  'dismissed',
]);

function normalizeClosetKey(closet: string | null | undefined): string {
  const trimmed = typeof closet === 'string' ? closet.trim() : '';
  return trimmed || 'sample';
}

function resolveMemberKey(scope: FirstGuideScope): string {
  if (scope.isSample) return '';
  const explicit =
    scope.memberId !== undefined ? normalizeDeviceMemberId(scope.memberId) : getCurrentDeviceMemberId();
  if (!explicit || explicit === GUEST_DEVICE_OWNER_ID || explicit === '0') {
    return '';
  }
  return explicit;
}

function isSampleScope(scope: FirstGuideScope): boolean {
  return Boolean(scope.isSample) || !resolveMemberKey(scope);
}

export function sanitizeGuideItemIds(
  itemIds: readonly (number | string)[] | null | undefined
): number[] {
  if (!Array.isArray(itemIds)) return [];
  const seen = new Set<number>();
  const cleaned: number[] = [];
  for (const raw of itemIds) {
    if (typeof raw !== 'number' && typeof raw !== 'string') continue;
    if (typeof raw === 'string' && raw.trim() === '') continue;
    const id = Number(raw);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
  }
  return cleaned;
}

export function buildFirstGuideMemberStorageKey(scope: FirstGuideScope): string | null {
  if (isSampleScope(scope)) return null;
  const memberKey = resolveMemberKey(scope);
  if (!memberKey) return null;
  const closetKey = normalizeClosetKey(scope.closet);
  return `${FIRST_GUIDE_STORAGE_PREFIX}:${encodeURIComponent(memberKey)}:${encodeURIComponent(closetKey)}`;
}

function getDefaultLocalStorage(): FirstGuideStorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function getDefaultSessionStorage(): FirstGuideStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function isEmptyClosetCount(garmentCount?: number | null): boolean {
  return typeof garmentCount === 'number' && Number.isFinite(garmentCount) && garmentCount <= 0;
}

export function isWornCalendarEntryWithActivity(
  entry: CalendarEntryWearLike | null | undefined
): boolean {
  if (!entry || typeof entry !== 'object') return false;
  if (String(entry.status ?? '').trim().toLowerCase() !== 'worn') return false;
  const hasGarment =
    sanitizeGuideItemIds(entry.item_ids).length > 0 || Number(entry.hidden_item_count ?? 0) > 0;
  const rawOutfitId = entry.outfit_id;
  const outfitId =
    rawOutfitId === null ||
    rawOutfitId === undefined ||
    (typeof rawOutfitId === 'string' && rawOutfitId.trim() === '')
      ? NaN
      : Number(rawOutfitId);
  const hasOutfit = Number.isFinite(outfitId) && outfitId > 0;
  return hasGarment || hasOutfit;
}

export function countWornCalendarEntriesWithActivity(
  entries: readonly (CalendarEntryWearLike | null | undefined)[] | null | undefined
): number {
  if (!Array.isArray(entries)) return 0;
  let count = 0;
  for (const entry of entries) {
    if (isWornCalendarEntryWithActivity(entry)) {
      count += 1;
    }
  }
  return count;
}

export function hasExistingWearActivity(input: {
  garments?: readonly (GarmentWearLike | null | undefined)[] | null;
  calendarEntries?: readonly (CalendarEntryWearLike | null | undefined)[] | null;
  calendarEntryCount?: number | null;
}): boolean {
  if (Array.isArray(input.calendarEntries)) {
    if (countWornCalendarEntriesWithActivity(input.calendarEntries) > 0) return true;
  } else {
    const entryCount = Number(input.calendarEntryCount ?? 0);
    if (Number.isFinite(entryCount) && entryCount > 0) return true;
  }
  const list = Array.isArray(input.garments) ? input.garments : [];
  return list.some((g) => isGarmentWorn(g));
}

export function createInitialFirstGuideState(options: {
  isSample?: boolean;
  hasExistingWearRecord?: boolean;
  hasExistingCalendarEntry?: boolean;
  garments?: readonly (GarmentWearLike | null | undefined)[] | null;
  calendarEntries?: readonly (CalendarEntryWearLike | null | undefined)[] | null;
  calendarEntryCount?: number | null;
  now?: string;
} = {}): FirstGuideState {
  const alreadyActiveMember =
    !options.isSample &&
    Boolean(
      options.hasExistingWearRecord ||
        options.hasExistingCalendarEntry ||
        hasExistingWearActivity({
          garments: options.garments,
          calendarEntries: options.calendarEntries,
          calendarEntryCount: options.calendarEntryCount,
        })
    );
  return {
    version: 1,
    step: alreadyActiveMember ? 'done' : 'look',
    selectedItemIds: [],
    lookConfirmedAt: null,
    result: null,
    updatedAt: options.now ?? null,
  };
}

function parseResultMeta(raw: unknown): FirstGuideResultMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const status: FirstGuideSaveStatus = obj.status === 'planned' ? 'planned' : 'worn';
  const beforePct = Number(obj.beforePct);
  const afterPct = Number(obj.afterPct);
  const beforeWornCount = Number(obj.beforeWornCount);
  const afterWornCount = Number(obj.afterWornCount);
  const totalCount = Number(obj.totalCount);
  if (
    !Number.isFinite(beforePct) ||
    !Number.isFinite(afterPct) ||
    !Number.isFinite(beforeWornCount) ||
    !Number.isFinite(afterWornCount) ||
    !Number.isFinite(totalCount)
  ) {
    return null;
  }
  const utilizationChanged = Boolean(obj.utilizationChanged);
  const computedFromSample = Boolean(obj.computedFromSample);
  const differentCloset = Boolean(obj.differentCloset);
  const confirmed = differentCloset
    ? false
    : typeof obj.confirmed === 'boolean'
      ? obj.confirmed
      : status === 'planned' || utilizationChanged || computedFromSample;
  return {
    beforePct,
    afterPct,
    beforeWornCount,
    afterWornCount,
    totalCount,
    status,
    utilizationChanged,
    alreadyWornOnly:
      !differentCloset && confirmed && !utilizationChanged && Boolean(obj.alreadyWornOnly),
    computedFromSample,
    confirmed,
    differentCloset,
    savedItemIds: sanitizeGuideItemIds(obj.savedItemIds as readonly (number | string)[]),
  };
}

function parseFirstGuideState(raw: unknown): FirstGuideState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const step = typeof obj.step === 'string' && VALID_STEPS.has(obj.step)
    ? (obj.step as FirstGuideStep)
    : null;
  if (!step) return null;
  return {
    version: 1,
    step,
    selectedItemIds: sanitizeGuideItemIds(obj.selectedItemIds as readonly (number | string)[]),
    lookConfirmedAt: typeof obj.lookConfirmedAt === 'string' ? obj.lookConfirmedAt : null,
    result: parseResultMeta(obj.result),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : null,
  };
}

export function doesSaveEventMatchScope(input: {
  eventMemberId?: string | number | null;
  eventIsSample?: boolean | null;
  eventClosetOwner?: string | null;
  currentScope: FirstGuideScope;
  currentCalendarCloset?: string | null;
}): boolean {
  const currentIsSample = isSampleScope(input.currentScope);
  const eventIsSample = Boolean(input.eventIsSample);
  if (currentIsSample !== eventIsSample) return false;
  if (!currentIsSample) {
    const currentMemberId = resolveMemberKey(input.currentScope);
    const eventMemberId = normalizeDeviceMemberId(input.eventMemberId);
    if (!currentMemberId || !eventMemberId || currentMemberId !== eventMemberId) {
      return false;
    }
  }
  const expectedCloset = normalizeClosetKey(
    input.currentCalendarCloset !== undefined
      ? input.currentCalendarCloset
      : input.currentScope.closet
  );
  const eventCloset = typeof input.eventClosetOwner === 'string'
    ? input.eventClosetOwner.trim()
    : '';
  return Boolean(eventCloset) && eventCloset === expectedCloset;
}

export function canCompleteRecordStep(input: {
  status?: FirstGuideSaveStatus | string | null;
  isEdit?: boolean | null;
  wornDate?: string | null;
  todayDate?: string | null;
}): boolean {
  if (input.status !== 'worn') return false;
  if (Boolean(input.isEdit)) return false;
  const wornDate = String(input.wornDate || '').slice(0, 10);
  const todayDate = String(input.todayDate || '').slice(0, 10);
  return Boolean(wornDate && todayDate && wornDate === todayDate);
}

export function createDifferentClosetSaveResult(
  savedItemIds: readonly (number | string)[] | null | undefined = []
): FirstGuideResultMeta {
  return {
    beforePct: 0,
    afterPct: 0,
    beforeWornCount: 0,
    afterWornCount: 0,
    totalCount: 0,
    status: 'worn',
    utilizationChanged: false,
    alreadyWornOnly: false,
    computedFromSample: false,
    confirmed: false,
    differentCloset: true,
    savedItemIds: sanitizeGuideItemIds(savedItemIds),
  };
}

/**
 * Pure state machine reducer. Steps advance only on real user/save events, never on timers.
 */
export function transitionFirstGuideState(
  state: FirstGuideState,
  event: FirstGuideEvent,
  nowIso: string = new Date().toISOString()
): FirstGuideState {
  if (state.step === 'done' || state.step === 'dismissed') {
    return state;
  }

  if (event.type === 'DISMISS') {
    return {
      ...state,
      step: 'dismissed',
      updatedAt: nowIso,
    };
  }

  if (state.step === 'look') {
    if (event.type === 'LOOK_CHANGED' || event.type === 'LOOK_CONFIRMED') {
      const cleanedIds = sanitizeGuideItemIds(event.itemIds);
      if (cleanedIds.length === 0) {
        return state;
      }
      return {
        ...state,
        step: 'record',
        selectedItemIds: cleanedIds,
        lookConfirmedAt: nowIso,
        updatedAt: nowIso,
      };
    }
    return state;
  }

  if (state.step === 'record') {
    if (event.type === 'ENTRY_SAVED') {
      if (
        !canCompleteRecordStep({
          status: event.result.status,
          isEdit: event.isEdit,
          wornDate: event.wornDate,
          todayDate: event.todayDate,
        })
      ) {
        return state;
      }
      return {
        ...state,
        step: 'result',
        result: {
          ...event.result,
          savedItemIds: sanitizeGuideItemIds(event.result.savedItemIds),
        },
        updatedAt: nowIso,
      };
    }
    if (event.type === 'LOOK_CHANGED' || event.type === 'LOOK_CONFIRMED') {
      const cleanedIds = sanitizeGuideItemIds(event.itemIds);
      if (cleanedIds.length > 0) {
        return {
          ...state,
          selectedItemIds: cleanedIds,
          updatedAt: nowIso,
        };
      }
    }
    return state;
  }

  if (state.step === 'result') {
    if (event.type === 'STATS_VIEWED') {
      return {
        ...state,
        step: 'done',
        updatedAt: nowIso,
      };
    }
    return state;
  }

  return state;
}

function extractComparableGarmentIdSet(
  garments: readonly GarmentWearLike[]
): Set<string> | null {
  const ids = new Set<string>();
  for (const garment of garments) {
    const rawId = garment.id;
    let key: string | null = null;
    if (typeof rawId === 'number') {
      if (Number.isFinite(rawId) && rawId > 0) key = String(rawId);
    } else if (typeof rawId === 'string') {
      const trimmed = rawId.trim();
      if (trimmed) {
        const numeric = Number(trimmed);
        if (Number.isFinite(numeric)) {
          if (numeric > 0) key = String(numeric);
        } else {
          key = trimmed;
        }
      }
    }
    if (!key || ids.has(key)) return null;
    ids.add(key);
  }
  return ids;
}

function haveSameGarmentIds(
  beforeList: readonly GarmentWearLike[],
  afterList: readonly GarmentWearLike[]
): boolean {
  if (beforeList.length !== afterList.length) return false;
  const beforeIds = extractComparableGarmentIdSet(beforeList);
  const afterIds = extractComparableGarmentIdSet(afterList);
  if (!beforeIds || !afterIds || beforeIds.size !== afterIds.size) return false;
  for (const id of beforeIds) {
    if (!afterIds.has(id)) return false;
  }
  return true;
}

/**
 * Computes before/after utilization numbers from real garment snapshots
 * (server garments for members, or withDemoWearLogs snapshots for sample visitors).
 * Compares before and after only when both lists hold the same garment ids;
 * when they differ, returns the numberless different-closet result.
 * When wear counts did not increase or afterGarments is unavailable, marks confirmed = false
 * instead of estimating.
 */
export function computeGuideSaveResult(input: {
  beforeGarments: readonly (GarmentWearLike | null | undefined)[] | null | undefined;
  afterGarments?: readonly (GarmentWearLike | null | undefined)[] | null;
  savedItemIds: readonly (number | string)[] | null | undefined;
  status: FirstGuideSaveStatus;
  isSample?: boolean;
}): FirstGuideResultMeta {
  const beforeList = Array.isArray(input.beforeGarments)
    ? input.beforeGarments.filter((g): g is GarmentWearLike => Boolean(g && typeof g === 'object'))
    : [];
  const savedItemIds = sanitizeGuideItemIds(input.savedItemIds);
  const beforeMetrics = computeWardrobeUtilization(beforeList);
  const status: FirstGuideSaveStatus = input.status === 'planned' ? 'planned' : 'worn';

  if (status === 'planned') {
    return {
      beforePct: beforeMetrics.utilizationPct,
      afterPct: beforeMetrics.utilizationPct,
      beforeWornCount: beforeMetrics.wornCount,
      afterWornCount: beforeMetrics.wornCount,
      totalCount: beforeMetrics.totalCount,
      status: 'planned',
      utilizationChanged: false,
      alreadyWornOnly: false,
      computedFromSample: false,
      confirmed: true,
      differentCloset: false,
      savedItemIds,
    };
  }

  const afterList = Array.isArray(input.afterGarments)
    ? input.afterGarments.filter((g): g is GarmentWearLike => Boolean(g && typeof g === 'object'))
    : null;
  if (afterList) {
    if (!haveSameGarmentIds(beforeList, afterList)) {
      return createDifferentClosetSaveResult(savedItemIds);
    }
    const beforeTotalWears = sumGarmentWearCounts(beforeList);
    const afterTotalWears = sumGarmentWearCounts(afterList);
    if (afterTotalWears > beforeTotalWears) {
      const afterMetrics = computeWardrobeUtilization(afterList);
      const utilizationChanged =
        afterMetrics.utilizationPct !== beforeMetrics.utilizationPct ||
        afterMetrics.wornCount !== beforeMetrics.wornCount;
      return {
        beforePct: beforeMetrics.utilizationPct,
        afterPct: afterMetrics.utilizationPct,
        beforeWornCount: beforeMetrics.wornCount,
        afterWornCount: afterMetrics.wornCount,
        totalCount: afterMetrics.totalCount,
        status: 'worn',
        utilizationChanged,
        alreadyWornOnly: beforeMetrics.totalCount > 0 && !utilizationChanged,
        computedFromSample: false,
        confirmed: true,
        differentCloset: false,
        savedItemIds,
      };
    }
  }

  return {
    beforePct: beforeMetrics.utilizationPct,
    afterPct: beforeMetrics.utilizationPct,
    beforeWornCount: beforeMetrics.wornCount,
    afterWornCount: beforeMetrics.wornCount,
    totalCount: beforeMetrics.totalCount,
    status: 'worn',
    utilizationChanged: false,
    alreadyWornOnly: false,
    computedFromSample: false,
    confirmed: false,
    differentCloset: false,
    savedItemIds,
  };
}

function readSampleMap(storage: FirstGuideStorageLike): Record<string, FirstGuideState> {
  try {
    const raw = storage.getItem(FIRST_GUIDE_SAMPLE_SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, FirstGuideState> = {};
    for (const [closetKey, value] of Object.entries(parsed as Record<string, unknown>)) {
      const valid = parseFirstGuideState(value);
      if (valid) out[closetKey] = valid;
    }
    return out;
  } catch {
    return {};
  }
}

export function loadStoredFirstGuideState(
  scope: FirstGuideScope,
  storageOptions: FirstGuideStorageOptions = {}
): FirstGuideState | null {
  const closetKey = normalizeClosetKey(scope.closet);
  if (isSampleScope(scope)) {
    const sessionStore =
      storageOptions.sessionStorage !== undefined
        ? storageOptions.sessionStorage
        : getDefaultSessionStorage();
    if (!sessionStore) return null;
    const sampleMap = readSampleMap(sessionStore);
    return sampleMap[closetKey] ?? null;
  }

  const key = buildFirstGuideMemberStorageKey(scope);
  if (!key) return null;
  const localStore =
    storageOptions.localStorage !== undefined
      ? storageOptions.localStorage
      : getDefaultLocalStorage();
  if (!localStore) return null;
  try {
    const raw = localStore.getItem(key);
    if (!raw) return null;
    return parseFirstGuideState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveFirstGuideState(
  scope: FirstGuideScope,
  state: FirstGuideState,
  storageOptions: FirstGuideStorageOptions = {}
): void {
  const closetKey = normalizeClosetKey(scope.closet);
  if (isSampleScope(scope)) {
    const sessionStore =
      storageOptions.sessionStorage !== undefined
        ? storageOptions.sessionStorage
        : getDefaultSessionStorage();
    if (!sessionStore) return;
    try {
      const sampleMap = readSampleMap(sessionStore);
      sampleMap[closetKey] = state;
      sessionStore.setItem(FIRST_GUIDE_SAMPLE_SESSION_KEY, JSON.stringify(sampleMap));
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
    return;
  }

  const key = buildFirstGuideMemberStorageKey(scope);
  if (!key) return;
  const localStore =
    storageOptions.localStorage !== undefined
      ? storageOptions.localStorage
      : getDefaultLocalStorage();
  if (!localStore) return;
  try {
    localStore.setItem(key, JSON.stringify(state));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

/**
 * Clears all per-member first-guide states stored in this browser's localStorage.
 * Member choices stay only until site data is cleared or purgeDeviceMemberMedia() runs
 * when switching device owners. Does not touch the separate sample-mode sessionStorage key
 * (which lasts for the current browser tab session only).
 */
export function clearAllFirstGuideStates(
  storageOptions: FirstGuideStorageOptions = {}
): void {
  const localStore =
    storageOptions.localStorage !== undefined
      ? storageOptions.localStorage
      : getDefaultLocalStorage();
  if (!localStore || typeof localStore.length !== 'number' || typeof localStore.key !== 'function') {
    return;
  }
  const prefix = `${FIRST_GUIDE_STORAGE_PREFIX}:`;
  const keysToRemove: string[] = [];
  try {
    for (let i = 0; i < localStore.length; i += 1) {
      const key = localStore.key(i);
      if (key && key.startsWith(prefix)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStore.removeItem(key);
    }
  } catch {
    // Ignore storage access errors.
  }
}

export function resolveFirstGuideProgress(
  step: FirstGuideStep
): { current: number; total: number } | null {
  if (step === 'look') return { current: 1, total: FIRST_GUIDE_TOTAL_STEPS };
  if (step === 'record') return { current: 2, total: FIRST_GUIDE_TOTAL_STEPS };
  if (step === 'result') return { current: 3, total: FIRST_GUIDE_TOTAL_STEPS };
  return null;
}

export function buildFirstGuideResultMessage(
  result: FirstGuideResultMeta | null,
  isSample: boolean
): BilingualText {
  if (result?.differentCloset) {
    return {
      ko: '기록했어요. 활용률은 이 옷장의 통계에서 볼 수 있어요.',
      en: "Logged. You can view utilization in this closet's stats.",
    };
  }

  if (!result || result.status === 'planned') {
    return {
      ko: isSample
        ? '예정으로 저장했어요. 착용으로 바꾸면 활용률이 움직여요. 계정에는 저장되지 않아요.'
        : '예정으로 저장했어요. 착용으로 바꾸면 활용률이 움직여요.',
      en: isSample
        ? 'Saved as a plan. Mark it as worn to move your utilization. Not saved to an account.'
        : 'Saved as a plan. Mark it as worn to move your utilization.',
    };
  }

  if (!result.confirmed) {
    return {
      ko: '기록은 저장했어요. 활용률은 아직 다시 확인하지 못했어요.',
      en: 'Your record is saved. We could not re-check your usage rate yet.',
    };
  }

  const countSuffix =
    result.afterWornCount !== result.beforeWornCount && result.beforePct === result.afterPct
      ? ` (${result.beforeWornCount}→${result.afterWornCount})`
      : '';
  const ratioKo = `옷장 활용률 ${result.beforePct}% → ${result.afterPct}%${countSuffix}`;
  const ratioEn = `Utilization ${result.beforePct}% → ${result.afterPct}%${countSuffix}`;

  if (result.alreadyWornOnly) {
    if (result.computedFromSample) {
      return {
        ko: `${ratioKo} · 이미 입은 적 있는 옷이라 활용률은 그대로예요. 샘플에서 계산한 값이라 계정에는 저장되지 않아요.`,
        en: `${ratioEn} · Already worn before, so utilization stayed the same. Calculated from the sample and not saved to an account.`,
      };
    }
    return {
      ko: isSample
        ? `${ratioKo} · 이미 입은 적 있는 옷이라 활용률은 그대로예요. 입은 횟수가 늘었어요. 계정에는 저장되지 않아요.`
        : `${ratioKo} · 이미 입은 적 있는 옷이라 활용률은 그대로예요. 입은 횟수가 늘었어요.`,
      en: isSample
        ? `${ratioEn} · Already worn before, so utilization stayed the same. Wear count went up. Not saved to an account.`
        : `${ratioEn} · Already worn before, so utilization stayed the same. Wear count went up.`,
    };
  }

  if (result.computedFromSample) {
    return {
      ko: `${ratioKo} · 샘플에서 계산한 값이며 계정에는 저장되지 않아요.`,
      en: `${ratioEn} · Calculated from the sample and not saved to an account.`,
    };
  }

  return {
    ko: isSample ? `${ratioKo} · 계정에는 저장되지 않아요.` : ratioKo,
    en: isSample ? `${ratioEn} · Not saved to an account.` : ratioEn,
  };
}

export function resolveFirstGuideAction(input: {
  step: FirstGuideStep | null | undefined;
  activeTab: string;
  hasCurrentLook: boolean;
  garmentCount?: number | null;
  isStatsScreenShown?: boolean;
}): FirstGuideActionKind {
  const { step, activeTab, hasCurrentLook, garmentCount, isStatsScreenShown } = input;
  if (step === 'look') {
    if (isEmptyClosetCount(garmentCount)) return 'add_clothes';
    if (activeTab !== 'outfits') return 'go_outfits';
    return hasCurrentLook ? 'confirm_look' : 'noop';
  }
  if (step === 'record') return 'open_today_record';
  if (step === 'result') return isStatsScreenShown ? 'complete_stats' : 'go_stats';
  return 'noop';
}

export function getFirstGuidePresentation(input: {
  state: FirstGuideState;
  isSample: boolean;
  activeTab: string;
  hasCurrentLook: boolean;
  garmentCount?: number;
}): FirstGuidePresentation | null {
  const { state, isSample, activeTab, hasCurrentLook, garmentCount } = input;
  const progress = resolveFirstGuideProgress(state.step);
  if (!progress || state.step === 'done' || state.step === 'dismissed') {
    return null;
  }

  const sampleLabel: BilingualText | null = isSample
    ? { ko: '샘플 옷장', en: 'Sample closet' }
    : null;
  const skipLabel: BilingualText = { ko: '건너뛰기', en: 'Skip' };
  const regionLabel: BilingualText = { ko: '첫 사용 안내', en: 'Quick start guide' };
  const progressLabel = `${progress.current}/${progress.total}`;

  if (state.step === 'look') {
    if (isEmptyClosetCount(garmentCount)) {
      return {
        step: 'look',
        progress,
        progressLabel,
        sampleLabel,
        message: {
          ko: '코디를 입혀 보세요',
          en: 'Try a look you like',
        },
        cta: { ko: '옷 추가하기', en: 'Add clothes' },
        ctaDisabled: false,
        ctaAction: 'add_clothes',
        skipLabel,
        regionLabel,
      };
    }

    const isOnOutfits = activeTab === 'outfits';
    const cta: BilingualText = !isOnOutfits
      ? { ko: '코디 화면 보기', en: 'Go to Outfits' }
      : hasCurrentLook
        ? { ko: '이 코디로 할게요', en: 'Use this look' }
        : { ko: '옷을 골라 주세요', en: 'Pick a look' };

    return {
      step: 'look',
      progress,
      progressLabel,
      sampleLabel,
      message: {
        ko: '코디를 입혀 보세요',
        en: 'Try a look you like',
      },
      cta,
      ctaDisabled: isOnOutfits && !hasCurrentLook,
      ctaAction: !isOnOutfits ? 'go_outfits' : hasCurrentLook ? 'confirm_look' : 'noop',
      skipLabel,
      regionLabel,
    };
  }

  if (state.step === 'record') {
    return {
      step: 'record',
      progress,
      progressLabel,
      sampleLabel,
      message: {
        ko: '오늘 입었다고 기록해요',
        en: 'Mark it worn today',
      },
      cta: { ko: '오늘 기록하기', en: 'Log today' },
      ctaDisabled: false,
      ctaAction: 'open_today_record',
      skipLabel,
      regionLabel,
    };
  }

  return {
    step: 'result',
    progress,
    progressLabel,
    sampleLabel,
    message: buildFirstGuideResultMessage(state.result, isSample),
    cta: { ko: '내 통계 보기', en: 'View stats' },
    ctaDisabled: false,
    ctaAction: 'go_stats',
    skipLabel,
    regionLabel,
  };
}
