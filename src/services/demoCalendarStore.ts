/**
 * Wear-calendar entries for the shared site demo account, kept only in this browser.
 *
 * Everyone who taps "try without signing in" on the homepage lands in the same server account,
 * so its calendar must never be written on the server: one visitor's entries would show up for
 * the next. The server keeps refusing calendar writes for that account (no `calendar:write`);
 * the calendar screen reads and writes this local list instead.
 */

import {
  isFutureCalendarDate,
  isFutureWornDisallowed,
  isValidIsoCalendarDate,
} from '../shared/calendarDateRules.js';
import { costPerWear } from '../shared/costPerWear.js';
import { getSeoulTodayIso } from '../shared/garmentLifePolicy.js';
import { isActiveClosetGarment } from '../shared/garmentStatus.js';

export type DemoCalendarLog = {
  id: number;
  closet_owner: string;
  worn_date: string;
  outfit_id: number | null;
  status: string;
  item_ids: number[];
  weather_summary: string;
  temp_c: number | null;
  note: string;
};

export const DEMO_CALENDAR_STORAGE_KEY = 'ainventory_demo_calendar_v1';
const MAX_ENTRIES = 200;
const DEMO_ID_RAND_SPAN = 1000;
let lastDemoIdMag = 0;

function randomInt(maxExclusive: number): number {
  try {
    const cryptoObj = globalThis.crypto;
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      cryptoObj.getRandomValues(buf);
      return buf[0] % maxExclusive;
    }
  } catch {
    // Fallback below
  }
  return Math.floor(Math.random() * maxExclusive);
}

function nextDemoCalendarLogId(rows: readonly DemoCalendarLog[]): number {
  const usedIds = new Set(rows.map((row) => Number(row.id)));
  const timeBase = Date.now() * DEMO_ID_RAND_SPAN;
  let mag = timeBase > lastDemoIdMag ? timeBase + randomInt(DEMO_ID_RAND_SPAN) : lastDemoIdMag + 1;
  if (!Number.isSafeInteger(-mag) || mag <= 0) {
    const minExisting = Math.min(0, ...rows.map((row) => Number(row.id) || 0));
    mag = Math.max(Math.abs(minExisting), lastDemoIdMag) + 1;
  }
  while (usedIds.has(-mag)) {
    mag += 1;
  }
  lastDemoIdMag = mag;
  return -mag;
}

function readAll(): DemoCalendarLog[] {
  try {
    const raw = globalThis.localStorage?.getItem(DEMO_CALENDAR_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as DemoCalendarLog[]) : [];
  } catch {
    return [];
  }
}

function writeAll(rows: DemoCalendarLog[]): boolean {
  try {
    const storage = globalThis.localStorage;
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    storage.setItem(
      DEMO_CALENDAR_STORAGE_KEY,
      JSON.stringify(rows.slice(0, MAX_ENTRIES))
    );
    return true;
  } catch {
    // Storage full or blocked: the entry is not kept in this browser.
    return false;
  }
}

export function listDemoCalendarLogs(closet: string): DemoCalendarLog[] {
  return readAll()
    .filter((row) => row.closet_owner === closet)
    .sort((a, b) => String(b.worn_date).localeCompare(String(a.worn_date)));
}

export type DemoCalendarGarmentStatusLike = {
  is_wishlist?: boolean | null;
  status?: string | null;
};

export type DemoCalendarSaveOptions = {
  garmentMap?: ReadonlyMap<number, DemoCalendarGarmentStatusLike | null | undefined> | null;
  outfitItemsById?: DemoOutfitItemIdsLookup | null;
};

export type DemoCalendarSaveOutcome =
  | { ok: true; row: DemoCalendarLog; skipped_inactive_ids: number[] }
  | {
      ok: false;
      code: 'INVALID_DATE' | 'FUTURE_WORN' | 'GARMENT_INACTIVE' | 'WISHLIST' | 'STORAGE_ERROR';
      skipped_inactive_ids: number[];
    };

function classifyDemoGarmentIds(
  ids: readonly number[],
  garmentMap: ReadonlyMap<number, DemoCalendarGarmentStatusLike | null | undefined>
): { ownedIds: number[]; wishlistIds: number[]; inactiveIds: number[] } {
  const ownedIds: number[] = [];
  const wishlistIds: number[] = [];
  const inactiveIds: number[] = [];
  const seen = new Set<number>();
  for (const rawId of ids) {
    const id = Number(rawId);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    const resolved = garmentMap.get(id) ?? null;
    if (resolved?.is_wishlist) {
      wishlistIds.push(id);
    } else if (resolved && !isActiveClosetGarment(resolved)) {
      inactiveIds.push(id);
    } else {
      ownedIds.push(id);
    }
  }
  return { ownedIds, wishlistIds, inactiveIds };
}

export function saveDemoCalendarLogWithResult(
  input: Omit<DemoCalendarLog, 'id'> & { id?: number | null },
  options?: DemoCalendarSaveOptions
): DemoCalendarSaveOutcome {
  const rows = readAll();
  const existingIndex =
    input.id != null ? rows.findIndex((row) => Number(row.id) === Number(input.id)) : -1;
  const existing = existingIndex >= 0 ? rows[existingIndex] : null;
  const todayKst = getSeoulTodayIso();
  const wornDate = String(input.worn_date || '').trim();
  if (!isValidIsoCalendarDate(wornDate)) {
    return { ok: false, code: 'INVALID_DATE', skipped_inactive_ids: [] };
  }
  const status =
    input.status === 'planned' || input.status === 'worn'
      ? input.status
      : isFutureCalendarDate(wornDate, todayKst)
        ? 'planned'
        : String(input.status || 'worn');
  const dateChanged = !existing || wornDate !== String(existing.worn_date || '').slice(0, 10);
  const statusChanged = !existing || status !== String(existing.status || 'worn');
  if ((dateChanged || statusChanged) && isFutureWornDisallowed(wornDate, status, todayKst)) {
    return { ok: false, code: 'FUTURE_WORN', skipped_inactive_ids: [] };
  }
  const outfitId =
    input.outfit_id != null && Number(input.outfit_id) > 0 ? Number(input.outfit_id) : null;
  let itemIds = Array.isArray(input.item_ids)
    ? input.item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  let skippedInactiveIds: number[] = [];

  if (!existing && options?.garmentMap) {
    const itemSplit = classifyDemoGarmentIds(itemIds, options.garmentMap);
    const rawOutfitIds = outfitId ? lookupOutfitItemIds(outfitId, options.outfitItemsById) : null;
    const outfitSplit = rawOutfitIds
      ? classifyDemoGarmentIds(getPositiveNumericIds(rawOutfitIds), options.garmentMap)
      : { ownedIds: [], wishlistIds: [], inactiveIds: [] };
    const outfitIdSet = new Set([
      ...outfitSplit.ownedIds,
      ...outfitSplit.wishlistIds,
      ...outfitSplit.inactiveIds,
    ]);
    const outfitContributed =
      outfitId !== null && (itemIds.length === 0 || itemIds.some((id) => outfitIdSet.has(id)));
    skippedInactiveIds = Array.from(
      new Set([
        ...itemSplit.inactiveIds,
        ...(outfitContributed ? outfitSplit.inactiveIds : []),
      ])
    );

    if (itemIds.length > 0) {
      itemIds = itemSplit.ownedIds;
      if (itemIds.length === 0 && itemSplit.wishlistIds.length > 0) {
        return { ok: false, code: 'WISHLIST', skipped_inactive_ids: skippedInactiveIds };
      }
      if (itemIds.length === 0 && itemSplit.inactiveIds.length > 0) {
        return { ok: false, code: 'GARMENT_INACTIVE', skipped_inactive_ids: skippedInactiveIds };
      }
    } else if (outfitContributed) {
      if (outfitSplit.ownedIds.length === 0 && outfitSplit.wishlistIds.length > 0) {
        return { ok: false, code: 'WISHLIST', skipped_inactive_ids: skippedInactiveIds };
      }
      if (outfitSplit.ownedIds.length === 0 && outfitSplit.inactiveIds.length > 0) {
        return { ok: false, code: 'GARMENT_INACTIVE', skipped_inactive_ids: skippedInactiveIds };
      }
      if (outfitSplit.inactiveIds.length > 0 || outfitSplit.wishlistIds.length > 0) {
        itemIds = outfitSplit.ownedIds;
      }
    }
  }

  const id = existingIndex >= 0 ? Number(rows[existingIndex].id) : nextDemoCalendarLogId(rows);
  const row: DemoCalendarLog = {
    id,
    closet_owner: String(input.closet_owner || 'sample'),
    worn_date: wornDate,
    outfit_id: outfitId,
    status,
    item_ids: itemIds,
    weather_summary: String(input.weather_summary || ''),
    temp_c: input.temp_c == null || input.temp_c === ('' as unknown) ? null : Number(input.temp_c),
    note: String(input.note || ''),
  };
  if (existingIndex >= 0) rows[existingIndex] = row;
  else rows.unshift(row);
  if (!writeAll(rows)) {
    return { ok: false, code: 'STORAGE_ERROR', skipped_inactive_ids: [] };
  }
  return { ok: true, row, skipped_inactive_ids: skippedInactiveIds };
}

export function saveDemoCalendarLog(
  input: Omit<DemoCalendarLog, 'id'> & { id?: number | null },
  options?: DemoCalendarSaveOptions
): DemoCalendarLog | null {
  const result = saveDemoCalendarLogWithResult(input, options);
  return result.ok ? result.row : null;
}

export type DemoCalendarLogExpect = {
  worn_date: string;
  status: string;
  item_ids: number[];
  outfit_id: number | null;
  hidden_item_count?: number;
  change_mark?: string;
  note: string;
  weather_summary: string;
  temp_c: number | null;
};

export type DeleteDemoCalendarLogResult = 'deleted' | 'not_found' | 'changed' | 'error';

function normalizeDemoItemIds(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  return Array.from(
    new Set(raw.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))
  ).sort((a, b) => a - b);
}

function normalizeDemoOutfitId(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isSafeInteger(n) && n > 0 ? n : Number.NaN;
}

function normalizeDemoTemp(val: unknown): number | null {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? (n === 0 ? 0 : n) : Number.NaN;
}

export function matchesDemoCalendarLog(
  stored: DemoCalendarLog,
  expect: DemoCalendarLogExpect
): boolean {
  if (!expect || typeof expect !== 'object' || Array.isArray(expect)) return false;
  if (String(stored.worn_date ?? '').slice(0, 10) !== String(expect.worn_date ?? '').slice(0, 10)) {
    return false;
  }
  const storedStatus = String(stored.status || 'worn').trim() || 'worn';
  const expectStatus = String(expect.status || 'worn').trim() || 'worn';
  if (storedStatus !== expectStatus) return false;

  const storedIds = normalizeDemoItemIds(stored.item_ids);
  const expectIds = normalizeDemoItemIds(expect.item_ids);
  if (
    !storedIds ||
    !expectIds ||
    storedIds.length !== expectIds.length ||
    storedIds.some((gid, idx) => gid !== expectIds[idx])
  ) {
    return false;
  }

  if (normalizeDemoOutfitId(stored.outfit_id) !== normalizeDemoOutfitId(expect.outfit_id)) {
    return false;
  }
  if (
    String(stored.note ?? '').trim().slice(0, 500) !==
    String(expect.note ?? '').trim().slice(0, 500)
  ) {
    return false;
  }
  if (
    String(stored.weather_summary ?? '').trim().slice(0, 120) !==
    String(expect.weather_summary ?? '').trim().slice(0, 120)
  ) {
    return false;
  }
  if (normalizeDemoTemp(stored.temp_c) !== normalizeDemoTemp(expect.temp_c)) {
    return false;
  }
  return true;
}

export function deleteDemoCalendarLogIfMatch(
  id: number,
  expect: DemoCalendarLogExpect
): DeleteDemoCalendarLogResult {
  const rows = readAll();
  const targetIdx = rows.findIndex((row) => Number(row.id) === Number(id));
  if (targetIdx < 0) return 'not_found';
  if (!matchesDemoCalendarLog(rows[targetIdx], expect)) return 'changed';
  const nextRows = rows.filter((_, idx) => idx !== targetIdx);
  return writeAll(nextRows) ? 'deleted' : 'error';
}

export function deleteDemoCalendarLog(id: number): boolean {
  return writeAll(readAll().filter((row) => Number(row.id) !== Number(id)));
}

// 샘플 계정에서는 브라우저에 저장된 캘린더 기록까지 반영해 캘린더 화면과 건수를 맞춥니다.
export function countEffectiveCalendarLogs({
  isSiteDemo,
  closetOwner,
  serverLogCount,
}: {
  isSiteDemo: boolean;
  closetOwner: string;
  serverLogCount: number;
}): number {
  const safeServerCount = Math.max(0, Number(serverLogCount) || 0);
  if (isSiteDemo) {
    return listDemoCalendarLogs(closetOwner).length;
  }
  return safeServerCount;
}

/** How many calendar records an answer stands for: null when it cannot tell (a list cut off without a total). */
export function calendarCountFromAnswer(
  answer: { logs?: unknown; totalCount?: unknown; truncated?: unknown } | null | undefined
): number | null {
  const total = answer?.totalCount;
  if (typeof total === 'number' && Number.isInteger(total) && total >= 0) return total;
  if (!Array.isArray(answer?.logs) || answer.truncated === true) return null;
  return answer.logs.length;
}

export type DemoOutfitItemIdsLookup =
  | ReadonlyMap<number, readonly (number | string)[] | null | undefined>
  | ReadonlyMap<string, readonly (number | string)[] | null | undefined>
  | Readonly<Record<string | number, readonly (number | string)[] | null | undefined>>;

export function buildDemoOutfitItemsMap(
  outfits:
    | readonly ({
        id?: number | string | null;
        item_ids?: readonly (number | string)[] | null;
      } | null | undefined)[]
    | null
    | undefined
): Map<number, number[]> {
  const map = new Map<number, number[]>();
  if (!Array.isArray(outfits)) return map;
  for (const outfit of outfits) {
    if (!outfit || typeof outfit !== 'object') continue;
    const id = Number(outfit.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    const itemIds = Array.isArray(outfit.item_ids)
      ? Array.from(
          new Set<number>(
            (outfit.item_ids as (number | string)[])
              .map(Number)
              .filter((n: number) => Number.isFinite(n) && n > 0)
          )
        )
      : [];
    map.set(id, itemIds);
  }
  return map;
}

function lookupOutfitItemIds(
  outfitId: number | null | undefined,
  outfitItemsById?: DemoOutfitItemIdsLookup | null
): readonly (number | string)[] | null {
  if (!outfitItemsById || outfitId == null) return null;
  const numId = Number(outfitId);
  if (!Number.isFinite(numId) || numId <= 0) return null;
  if (outfitItemsById instanceof Map) {
    const map = outfitItemsById as ReadonlyMap<
      number | string,
      readonly (number | string)[] | null | undefined
    >;
    const found = map.get(numId) ?? map.get(String(numId));
    return Array.isArray(found) ? found : null;
  }
  const record = outfitItemsById as Readonly<
    Record<string | number, readonly (number | string)[] | null | undefined>
  >;
  const found = Object.prototype.hasOwnProperty.call(record, numId)
    ? record[numId]
    : Object.prototype.hasOwnProperty.call(record, String(numId))
      ? record[String(numId)]
      : undefined;
  return Array.isArray(found) ? found : null;
}

function getPositiveNumericIds(ids: unknown): number[] {
  if (!Array.isArray(ids)) return [];
  return ids.map(Number).filter((id) => Number.isFinite(id) && id > 0);
}

export function hasDemoOutfitOnlyWearLogs(closetOwner: string): boolean {
  return listDemoCalendarLogs(closetOwner).some((log) => {
    if (log.status !== 'worn') return false;
    if (getPositiveNumericIds(log.item_ids).length > 0) return false;
    const outfitId = Number(log.outfit_id);
    return Number.isFinite(outfitId) && outfitId > 0;
  });
}

export function isGarmentWearCountUnresolved(
  garment: { wearCountUnresolved?: boolean } | null | undefined
): boolean {
  return Boolean(garment?.wearCountUnresolved);
}

export function hasUnresolvedWearCounts(
  garments: readonly ({ wearCountUnresolved?: boolean } | null | undefined)[] | null | undefined
): boolean {
  return Array.isArray(garments) && garments.some((g) => Boolean(g?.wearCountUnresolved));
}

const ISO_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 샘플 계정에서 "착용"으로 기록한 옷은 서버가 아니라 이 브라우저에만 남습니다.
 * 통계 화면도 같은 기록을 세어, 안내가 말한 활용률과 화면의 숫자가 같게 합니다.
 * item_ids가 비어 있고 outfit_id만 있는 예전 기록은 outfitItemsById가 주어졌을 때 함께 셉니다.
 * outfitItemsById가 없거나 기록의 outfit_id가 목록에 없어(삭제됨) 옷을 알 수 없으면 wearCountUnresolved를 표시합니다.
 */
export function withDemoWearLogs<
  T extends {
    id?: number | string | null;
    wear_count?: number | string | null;
    price?: number | string | null;
    purchase_price?: number | string | null;
    cpw?: number | null;
    last_worn_date?: string | null;
    wearCountUnresolved?: boolean;
  },
>(
  garments: readonly T[],
  closetOwner: string,
  outfitItemsById?: DemoOutfitItemIdsLookup | null
): (T & { wearCountUnresolved?: boolean })[] {
  const wornTimes = new Map<number, number>();
  const newestWornDate = new Map<number, string>();
  let unresolvedOutfitOnly = false;
  for (const log of listDemoCalendarLogs(closetOwner)) {
    if (log.status !== 'worn') continue;
    const directIds = getPositiveNumericIds(log.item_ids);
    let resolvedIds: number[];
    if (directIds.length > 0) {
      resolvedIds = directIds;
    } else {
      const outfitId = Number(log.outfit_id);
      const hasOutfitId = Number.isFinite(outfitId) && outfitId > 0;
      const outfitItemIds = hasOutfitId
        ? lookupOutfitItemIds(log.outfit_id, outfitItemsById)
        : [];
      if (outfitItemIds === null) {
        unresolvedOutfitOnly = true;
        resolvedIds = [];
      } else {
        resolvedIds = getPositiveNumericIds(outfitItemIds);
      }
    }
    const rawDate = String(log.worn_date ?? '').trim().slice(0, 10);
    const validDate = ISO_DATE_KEY_RE.test(rawDate) ? rawDate : '';
    for (const id of new Set(resolvedIds)) {
      wornTimes.set(id, (wornTimes.get(id) || 0) + 1);
      if (validDate) {
        const prevDate = newestWornDate.get(id);
        if (!prevDate || validDate > prevDate) {
          newestWornDate.set(id, validDate);
        }
      }
    }
  }
  return garments.map((garment) => {
    const gid = Number(garment.id);
    const extra = wornTimes.get(gid) || 0;
    if (extra <= 0 && !unresolvedOutfitOnly) return garment;
    if (extra <= 0) {
      return {
        ...garment,
        wearCountUnresolved: true,
      };
    }
    const baseWear = Math.max(0, Number(garment.wear_count) || 0);
    const nextWearCount = baseWear + extra;
    const price =
      garment.price !== undefined && garment.price !== null && Number(garment.price) > 0
        ? garment.price
        : garment.purchase_price;
    const nextCpw = costPerWear(price, nextWearCount);
    const baseLastRaw =
      typeof garment.last_worn_date === 'string'
        ? garment.last_worn_date.trim().slice(0, 10)
        : '';
    const logLastDate = newestWornDate.get(gid) || '';
    const nextLastWornDate =
      logLastDate && (!baseLastRaw || logLastDate > baseLastRaw)
        ? logLastDate
        : (garment.last_worn_date ?? null);
    return {
      ...garment,
      wear_count: nextWearCount,
      cpw: nextCpw,
      last_worn_date: nextLastWornDate,
      ...(unresolvedOutfitOnly ? { wearCountUnresolved: true } : {}),
    };
  });
}
