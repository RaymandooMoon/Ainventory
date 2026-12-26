import { getLocalDateKey } from '../utils/tomorrowPromptPolicy.ts';
import { tx } from '../utils/i18n.ts';
import {
  GUEST_DEVICE_OWNER_ID,
  getCurrentDeviceMemberId,
  normalizeDeviceMemberId,
} from './deviceOwner.ts';
export const LAUNDRY_BASKET_EVENT = 'ainventory:laundry-basket-changed';
const STORAGE_KEY = 'ainventory_laundry_basket_v1';

export type LaundryCompletionSkipReason = 'HISTORY_FULL' | 'NO_ACCESS';

export interface LaundryCompletionReceipt {
  id: string;
  status: 'saved' | 'rejected';
  reason?: LaundryCompletionSkipReason;
  skippedGarmentIds?: number[];
  historyFullGarmentIds?: number[];
  noAccessGarmentIds?: number[];
}

export interface LaundryCompletion {
  id: string;
  washDate: string;
  garmentIds: number[];
}

export interface LaundryCompletionNotice {
  historyFullCount: number;
  noAccessCount: number;
}

export interface LaundryBasketState {
  garmentIds: number[];
  lastWashedByGarmentId: Record<string, string>;
  version?: number;
  initialized?: boolean;
  updatedAt?: string | null;
  completions?: LaundryCompletion[];
  completionNotice?: LaundryCompletionNotice;
}

export interface LaundryPushOptions {
  previous?: LaundryBasketState;
  recordCompletionNotice?: boolean;
  dropCompletionIdsOnConflict?: readonly string[];
  handledCompletionIds?: readonly string[];
  isCallerContextActive?: () => boolean;
}

interface LaundryChange {
  added: number[];
  removed: number[];
  washed: Record<string, string | null>;
  completions: LaundryCompletion[];
}

interface LaundryPushQueue {
  tail: Promise<LaundryPushResult>;
  confirmed: LaundryBasketState;
  waiting: LaundryChange[];
}

export interface LaundryPushResult {
  ok: boolean;
  state: LaundryBasketState;
  conflict?: boolean;
  offlineQueued?: boolean;
  error?: string;
  completions?: LaundryCompletionReceipt[];
}

const COMPLETION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const COMPLETION_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MAX_COMPLETION_IDS = 200;

const DEFAULT_STATE: LaundryBasketState = {
  garmentIds: [],
  lastWashedByGarmentId: {},
};

function sanitizeCompletions(raw: unknown): LaundryCompletion[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, LaundryCompletion>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const washDate = typeof obj.washDate === 'string' ? obj.washDate.trim() : '';
    if (!COMPLETION_ID_RE.test(id) || !COMPLETION_DATE_RE.test(washDate)) continue;
    if (!Array.isArray(obj.garmentIds)) continue;
    const garmentIds = Array.from(
      new Set(
        obj.garmentIds
          .map((v) => Number(v))
          .filter((n) => Number.isSafeInteger(n) && n > 0)
      )
    ).slice(0, MAX_COMPLETION_IDS);
    if (!byId.has(id)) {
      byId.set(id, { id, washDate, garmentIds });
    }
  }
  return Array.from(byId.values());
}

function mergeLaundryCompletions(
  first?: LaundryCompletion[],
  second?: LaundryCompletion[]
): LaundryCompletion[] {
  return sanitizeCompletions([...(first || []), ...(second || [])]);
}

function sanitizeCompletionNotice(raw: unknown): LaundryCompletionNotice | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const rawFull = Number(obj.historyFullCount);
  const rawNoAccess = Number(obj.noAccessCount);
  const historyFullCount = Number.isSafeInteger(rawFull) && rawFull > 0 ? rawFull : 0;
  const noAccessCount = Number.isSafeInteger(rawNoAccess) && rawNoAccess > 0 ? rawNoAccess : 0;
  if (historyFullCount === 0 && noAccessCount === 0) return undefined;
  return { historyFullCount, noAccessCount };
}

function mergeLaundryCompletionNotices(
  first?: LaundryCompletionNotice,
  second?: LaundryCompletionNotice
): LaundryCompletionNotice | undefined {
  const historyFullCount = (first?.historyFullCount || 0) + (second?.historyFullCount || 0);
  const noAccessCount = (first?.noAccessCount || 0) + (second?.noAccessCount || 0);
  if (historyFullCount <= 0 && noAccessCount <= 0) return undefined;
  return { historyFullCount, noAccessCount };
}

export function buildLaundryCompletionNotice(
  receipts: readonly LaundryCompletionReceipt[] | undefined,
  sentCompletions: ReadonlyArray<{ id: string; garmentIds?: readonly number[] }> = [],
  filterIds?: ReadonlySet<string>
): LaundryCompletionNotice | undefined {
  if (!receipts || receipts.length === 0) return undefined;
  const fullIds = new Set<number>();
  const noAccessIds = new Set<number>();
  for (const receipt of receipts) {
    if (filterIds && !filterIds.has(receipt.id)) continue;
    const explicitFull = Array.isArray(receipt.historyFullGarmentIds)
      ? receipt.historyFullGarmentIds
      : [];
    const explicitNoAccess = Array.isArray(receipt.noAccessGarmentIds)
      ? receipt.noAccessGarmentIds
      : [];
    if (explicitFull.length > 0 || explicitNoAccess.length > 0) {
      for (const gid of explicitFull) fullIds.add(gid);
      for (const gid of explicitNoAccess) noAccessIds.add(gid);
      continue;
    }
    const skipped = Array.isArray(receipt.skippedGarmentIds) ? receipt.skippedGarmentIds : [];
    const fallbackIds =
      skipped.length > 0
        ? skipped
        : receipt.status === 'rejected'
          ? sentCompletions.find((c) => c.id === receipt.id)?.garmentIds || []
          : [];
    if (receipt.reason === 'HISTORY_FULL') {
      for (const gid of fallbackIds) fullIds.add(gid);
    } else if (receipt.reason === 'NO_ACCESS') {
      for (const gid of fallbackIds) noAccessIds.add(gid);
    }
  }
  if (fullIds.size === 0 && noAccessIds.size === 0) return undefined;
  return { historyFullCount: fullIds.size, noAccessCount: noAccessIds.size };
}

export function formatLaundryCompletionSkipNotice(
  notice: LaundryCompletionNotice | null | undefined,
  lang: string = 'ko'
): string | null {
  const fullSkippedCount = notice?.historyFullCount || 0;
  const noAccessSkippedCount = notice?.noAccessCount || 0;
  if (fullSkippedCount <= 0 && noAccessSkippedCount <= 0) return null;
  if (fullSkippedCount > 0 && noAccessSkippedCount > 0) {
    return tx(
      lang,
      `세탁 바구니는 저장했어요. 기록이 가득 찬 옷 ${fullSkippedCount}벌, 이 옷장에 없는 옷 ${noAccessSkippedCount}벌은 세탁 기록에 남기지 못했어요.`,
      `Basket saved. ${fullSkippedCount} ${fullSkippedCount === 1 ? 'garment has' : 'garments have'} a full history and ${noAccessSkippedCount} ${noAccessSkippedCount === 1 ? 'garment is' : 'garments are'} no longer in this closet, so their wash was not recorded.`
    );
  }
  if (fullSkippedCount > 0) {
    return tx(
      lang,
      `세탁 바구니는 저장했어요. 기록이 가득 찬 옷 ${fullSkippedCount}벌은 세탁 기록에 남기지 못했어요.`,
      `Basket saved. ${fullSkippedCount} ${fullSkippedCount === 1 ? 'garment has' : 'garments have'} a full history, so ${fullSkippedCount === 1 ? 'its' : 'their'} wash was not recorded.`
    );
  }
  return tx(
    lang,
    `세탁 바구니는 저장했어요. 이 옷장에 없는 옷 ${noAccessSkippedCount}벌은 세탁 기록에 남기지 못했어요.`,
    `Basket saved. ${noAccessSkippedCount} ${noAccessSkippedCount === 1 ? 'garment is' : 'garments are'} no longer in this closet, so ${noAccessSkippedCount === 1 ? 'its' : 'their'} wash was not recorded.`
  );
}

function mergeRemoteWithPendingCompletions(
  remote: LaundryBasketState,
  pending: LaundryCompletion[]
): LaundryBasketState {
  if (pending.length === 0) return remote;
  const removeSet = new Set<number>();
  const lastWashedByGarmentId = { ...remote.lastWashedByGarmentId };
  for (const comp of pending) {
    for (const gid of comp.garmentIds) {
      removeSet.add(gid);
      const key = String(gid);
      const existing = lastWashedByGarmentId[key];
      if (!existing || comp.washDate > existing) {
        lastWashedByGarmentId[key] = comp.washDate;
      }
    }
  }
  return {
    ...remote,
    garmentIds: remote.garmentIds.filter((id) => !removeSet.has(id)),
    lastWashedByGarmentId,
    completions: pending,
  };
}

function sanitizeState(raw: unknown): LaundryBasketState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STATE };
  const obj = raw as Record<string, unknown>;
  const ids = Array.isArray(obj.garmentIds)
    ? Array.from(
        new Set(
          obj.garmentIds
            .map((v) => Number(v))
            .filter((n) => Number.isFinite(n) && n !== 0)
        )
      )
    : [];
  const lastWashed: Record<string, string> = {};
  if (obj.lastWashedByGarmentId && typeof obj.lastWashedByGarmentId === 'object') {
    for (const [k, v] of Object.entries(obj.lastWashedByGarmentId as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length >= 8) {
        lastWashed[k] = v;
      }
    }
  }
  const parsedVersion =
    obj.version !== undefined && obj.version !== null && Number.isInteger(Number(obj.version))
      ? Math.max(0, Number(obj.version))
      : undefined;
  const updatedAt = typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : null;
  const initialized =
    typeof obj.initialized === 'boolean'
      ? obj.initialized
      : parsedVersion !== undefined
        ? parsedVersion > 0
        : undefined;
  const completions = sanitizeCompletions(obj.completions);
  const completionNotice = sanitizeCompletionNotice(obj.completionNotice);
  return {
    garmentIds: ids,
    lastWashedByGarmentId: lastWashed,
    ...(parsedVersion !== undefined ? { version: parsedVersion } : {}),
    ...(initialized !== undefined ? { initialized } : {}),
    ...(updatedAt !== null ? { updatedAt } : {}),
    ...(completions.length > 0 ? { completions } : {}),
    ...(completionNotice ? { completionNotice } : {}),
  };
}

function sanitizePositiveGarmentIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((v) => Number(v))
        .filter((n) => Number.isSafeInteger(n) && n > 0)
    )
  ).slice(0, MAX_COMPLETION_IDS);
}

export function sanitizeLaundryCompletionReceipts(raw: unknown): LaundryCompletionReceipt[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, LaundryCompletionReceipt>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const status = obj.status;
    if (!COMPLETION_ID_RE.test(id) || (status !== 'saved' && status !== 'rejected')) continue;
    const reason =
      obj.reason === 'HISTORY_FULL' || obj.reason === 'NO_ACCESS' ? obj.reason : undefined;
    const skippedGarmentIds = sanitizePositiveGarmentIds(obj.skippedGarmentIds);
    const historyFullGarmentIds = sanitizePositiveGarmentIds(obj.historyFullGarmentIds);
    const noAccessGarmentIds = sanitizePositiveGarmentIds(obj.noAccessGarmentIds);
    if (!byId.has(id)) {
      byId.set(id, {
        id,
        status,
        ...(reason ? { reason } : {}),
        ...(skippedGarmentIds.length > 0 ? { skippedGarmentIds } : {}),
        ...(historyFullGarmentIds.length > 0 ? { historyFullGarmentIds } : {}),
        ...(noAccessGarmentIds.length > 0 ? { noAccessGarmentIds } : {}),
      });
    }
  }
  return Array.from(byId.values());
}

function resolveMemberStorageId(memberId?: string | number | null): string {
  return (
    normalizeDeviceMemberId(memberId !== undefined ? memberId : getCurrentDeviceMemberId()) ||
    GUEST_DEVICE_OWNER_ID
  );
}

export function buildLaundryBasketStorageKey(
  closetKey: string,
  memberId?: string | number | null
): string | null {
  const cleanCloset = String(closetKey || '').trim();
  if (!cleanCloset) return null;
  const resolvedMember = resolveMemberStorageId(memberId);
  return `${STORAGE_KEY}:${encodeURIComponent(resolvedMember)}:${encodeURIComponent(cleanCloset)}`;
}

export function loadLaundryBasket(
  closetKey?: string,
  memberId?: string | number | null
): LaundryBasketState {
  if (typeof window === 'undefined') return { ...DEFAULT_STATE };
  try {
    const cleanCloset = String(closetKey || '').trim();
    const scopedKey = cleanCloset ? buildLaundryBasketStorageKey(cleanCloset, memberId) : null;
    if (scopedKey) {
      const scopedRaw = window.localStorage.getItem(scopedKey);
      if (scopedRaw !== null && scopedRaw !== undefined) {
        return sanitizeState(JSON.parse(scopedRaw));
      }
      // Data saved under the old key has no known closet or member:
      // load basket items/dates as today, but drop completions and version.
      const legacyRaw = window.localStorage.getItem(STORAGE_KEY);
      if (!legacyRaw) return { ...DEFAULT_STATE };
      const legacy = sanitizeState(JSON.parse(legacyRaw));
      return {
        garmentIds: legacy.garmentIds,
        lastWashedByGarmentId: legacy.lastWashedByGarmentId,
      };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const legacy = sanitizeState(JSON.parse(raw));
    delete legacy.completions;
    delete legacy.completionNotice;
    return legacy;
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function restoreLaundryBasketState(
  next: LaundryBasketState,
  closetKey?: string,
  memberId?: string | number | null
): LaundryBasketState {
  return persistLaundryBasket(next, closetKey, memberId);
}

function persistLaundryBasket(
  next: LaundryBasketState,
  closetKey?: string,
  memberId?: string | number | null
): LaundryBasketState {
  const cleanCloset = String(closetKey || '').trim();
  const resolvedMember = resolveMemberStorageId(memberId);
  const clean = sanitizeState(next);
  // Never store completions without a known closet under the legacy key.
  const toStore: LaundryBasketState = cleanCloset
    ? clean
    : {
        garmentIds: clean.garmentIds,
        lastWashedByGarmentId: clean.lastWashedByGarmentId,
        ...(clean.version !== undefined ? { version: clean.version } : {}),
        ...(clean.initialized !== undefined ? { initialized: clean.initialized } : {}),
        ...(clean.updatedAt !== undefined ? { updatedAt: clean.updatedAt } : {}),
      };
  if (typeof window !== 'undefined') {
    const targetKey = buildLaundryBasketStorageKey(cleanCloset, resolvedMember) || STORAGE_KEY;
    try {
      window.localStorage.setItem(targetKey, JSON.stringify(toStore));
      if (cleanCloset && cleanCloset !== 'sample') {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // ignore storage quota
    }
    if (resolvedMember === getCurrentDeviceMemberId()) {
      window.dispatchEvent(
        new CustomEvent(LAUNDRY_BASKET_EVENT, {
          detail: {
            ...toStore,
            ...(cleanCloset ? { closetKey: cleanCloset } : {}),
            memberId: resolvedMember,
          },
        })
      );
    }
  }
  return toStore;
}

export function toggleLaundryBasketItem(
  garmentId: number,
  closetKey?: string
): {
  state: LaundryBasketState;
  added: boolean;
} {
  const id = Number(garmentId);
  const current = loadLaundryBasket(closetKey);
  if (!Number.isFinite(id)) return { state: current, added: false };
  const exists = current.garmentIds.includes(id);
  const nextIds = exists
    ? current.garmentIds.filter((x) => x !== id)
    : [...current.garmentIds, id];
  const state = persistLaundryBasket(
    {
      ...current,
      garmentIds: nextIds,
    },
    closetKey
  );
  return { state, added: !exists };
}

export function addManyToLaundryBasket(
  garmentIds: number[],
  closetKey?: string
): {
  state: LaundryBasketState;
  addedCount: number;
} {
  const current = loadLaundryBasket(closetKey);
  const existing = new Set(current.garmentIds);
  let addedCount = 0;
  const nextIds = [...current.garmentIds];
  for (const rawId of garmentIds) {
    const id = Number(rawId);
    if (!Number.isFinite(id) || existing.has(id)) continue;
    existing.add(id);
    nextIds.push(id);
    addedCount += 1;
  }
  const state = persistLaundryBasket(
    {
      ...current,
      garmentIds: nextIds,
    },
    closetKey
  );
  return { state, addedCount };
}

export function removeFromLaundryBasket(
  garmentId: number,
  closetKey?: string
): LaundryBasketState {
  const id = Number(garmentId);
  const current = loadLaundryBasket(closetKey);
  return persistLaundryBasket(
    {
      ...current,
      garmentIds: current.garmentIds.filter((x) => x !== id),
    },
    closetKey
  );
}

export function markLaundryItemsWashed(
  garmentIds: number[],
  completion?: LaundryCompletion | LaundryCompletion[],
  closetKey?: string
): LaundryBasketState {
  const current = loadLaundryBasket(closetKey);
  const removeSet = new Set(garmentIds.map((v) => Number(v)).filter((n) => Number.isFinite(n)));
  // 한국 시간 자정부터 오전 9시 사이에 전날로 적히지 않게 기기의 날짜를 씁니다.
  const nowIso = getLocalDateKey();
  const nextWashed = { ...current.lastWashedByGarmentId };
  for (const id of removeSet) {
    nextWashed[String(id)] = nowIso;
  }
  const incoming = Array.isArray(completion) ? completion : completion ? [completion] : [];
  const nextCompletions = mergeLaundryCompletions(current.completions, incoming);
  return persistLaundryBasket(
    {
      ...current,
      garmentIds: current.garmentIds.filter((id) => !removeSet.has(id)),
      lastWashedByGarmentId: nextWashed,
      completions: nextCompletions.length > 0 ? nextCompletions : undefined,
    },
    closetKey
  );
}

export function removePendingLaundryCompletion(
  ids: string | string[],
  closetKey?: string,
  memberId?: string | number | null
): LaundryBasketState {
  const current = loadLaundryBasket(closetKey, memberId);
  const dropSet = new Set(Array.isArray(ids) ? ids : [ids]);
  const remaining = (current.completions || []).filter((c) => !dropSet.has(c.id));
  return persistLaundryBasket(
    {
      ...current,
      completions: remaining.length > 0 ? remaining : undefined,
    },
    closetKey,
    memberId
  );
}

export function buildWashIdempotencyKey(
  garmentId: number,
  washDate: string,
  completionId: string
): string {
  return `wash:${garmentId}:${washDate}:${completionId}`;
}

export function clearLaundryBasket(closetKey?: string): LaundryBasketState {
  const current = loadLaundryBasket(closetKey);
  return persistLaundryBasket(
    {
      ...current,
      garmentIds: [],
    },
    closetKey
  );
}

export function consumeLaundryCompletionNotice(
  closetKey?: string,
  memberId?: string | number | null
): LaundryCompletionNotice | null {
  const cleanCloset = String(closetKey || '').trim();
  if (!cleanCloset || typeof window === 'undefined') return null;
  const resolvedMember = resolveMemberStorageId(memberId);
  const current = loadLaundryBasket(cleanCloset, resolvedMember);
  const notice = current.completionNotice;
  if (!notice) return null;
  const next: LaundryBasketState = { ...current };
  delete next.completionNotice;
  const targetKey = buildLaundryBasketStorageKey(cleanCloset, resolvedMember);
  if (targetKey) {
    try {
      window.localStorage.setItem(targetKey, JSON.stringify(next));
    } catch {
      // ignore storage quota
    }
  }
  return notice;
}

function buildQueueKey(cleanKey: string, memberId?: string | number | null): string {
  return buildLaundryBasketStorageKey(cleanKey, memberId) || cleanKey;
}

function diffLaundryBasket(
  previous: LaundryBasketState,
  next: LaundryBasketState
): LaundryChange {
  const cleanPrev = sanitizeState(previous);
  const cleanNext = sanitizeState(next);
  const prevSet = new Set(cleanPrev.garmentIds);
  const nextSet = new Set(cleanNext.garmentIds);
  const added = cleanNext.garmentIds.filter((id) => !prevSet.has(id));
  const removed = cleanPrev.garmentIds.filter((id) => !nextSet.has(id));
  const washed: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(cleanNext.lastWashedByGarmentId)) {
    if (cleanPrev.lastWashedByGarmentId[k] !== v) {
      washed[k] = v;
    }
  }
  for (const k of Object.keys(cleanPrev.lastWashedByGarmentId)) {
    if (!Object.prototype.hasOwnProperty.call(cleanNext.lastWashedByGarmentId, k)) {
      washed[k] = null;
    }
  }
  const prevCompIds = new Set((cleanPrev.completions || []).map((c) => c.id));
  const completions = (cleanNext.completions || []).filter((c) => !prevCompIds.has(c.id));
  return { added, removed, washed, completions };
}

function applyLaundryChange(
  base: LaundryBasketState,
  change: LaundryChange
): LaundryBasketState {
  const removeSet = new Set(change.removed);
  const nextIds = base.garmentIds.filter((id) => !removeSet.has(id));
  const seen = new Set(nextIds);
  for (const id of change.added) {
    if (!seen.has(id)) {
      seen.add(id);
      nextIds.push(id);
    }
  }
  const nextWashed: Record<string, string> = { ...base.lastWashedByGarmentId };
  for (const [k, v] of Object.entries(change.washed)) {
    if (v === null) {
      delete nextWashed[k];
    } else {
      nextWashed[k] = v;
    }
  }
  return {
    ...base,
    garmentIds: nextIds,
    lastWashedByGarmentId: nextWashed,
  };
}

function applyWaitingChanges(
  base: LaundryBasketState,
  waiting: readonly LaundryChange[]
): LaundryBasketState {
  let next = base;
  for (const item of waiting) {
    next = applyLaundryChange(next, item);
  }
  return next;
}

function collectWaitingCompletionIds(
  queue: LaundryPushQueue | undefined,
  exclude?: LaundryChange
): Set<string> {
  const ids = new Set<string>();
  if (!queue) return ids;
  for (const item of queue.waiting) {
    if (item === exclude) continue;
    for (const c of item.completions) {
      ids.add(c.id);
    }
  }
  return ids;
}

function removeChangeFromQueue(
  queue: LaundryPushQueue | undefined,
  change: LaundryChange | undefined
): void {
  if (!queue || !change) return;
  const idx = queue.waiting.indexOf(change);
  if (idx !== -1) {
    queue.waiting.splice(idx, 1);
  }
}

function settleConfirmed(
  queueKey: string,
  remote: LaundryBasketState,
  pendingCompletions: LaundryCompletion[]
): LaundryBasketState {
  const queue = pendingPushByCloset.get(queueKey);
  if (!queue) {
    return mergeRemoteWithPendingCompletions(remote, pendingCompletions);
  }
  const waitingCompIds = collectWaitingCompletionIds(queue);
  const nonWaitingPending = pendingCompletions.filter((c) => !waitingCompIds.has(c.id));
  const merged = mergeRemoteWithPendingCompletions(remote, nonWaitingPending);
  if (
    remote.version === undefined ||
    queue.confirmed.version === undefined ||
    remote.version >= queue.confirmed.version
  ) {
    queue.confirmed = merged;
  }
  return applyWaitingChanges(queue.confirmed, queue.waiting);
}

function rollbackLaundryChange(
  cleanKey: string,
  memberId: string,
  queue: LaundryPushQueue | undefined,
  change: LaundryChange
): LaundryBasketState {
  removeChangeFromQueue(queue, change);
  const afterLocal = loadLaundryBasket(cleanKey, memberId);
  const ownCompIds = new Set(change.completions.map((c) => c.id));
  const remainingCompletions = (afterLocal.completions || []).filter(
    (c) => !ownCompIds.has(c.id)
  );
  const rebuilt = queue ? applyWaitingChanges(queue.confirmed, queue.waiting) : afterLocal;
  return persistLaundryBasket(
    {
      ...afterLocal,
      garmentIds: rebuilt.garmentIds,
      lastWashedByGarmentId: rebuilt.lastWashedByGarmentId,
      completions: remainingCompletions.length > 0 ? remainingCompletions : undefined,
    },
    cleanKey,
    memberId
  );
}

export function reconcileLaundryBasketAfterFlush(
  closetKey: string,
  memberId: string | undefined,
  confirmedIds: Set<string>,
  remoteBasket: unknown,
  rawReceipts?: unknown,
  rawSentCompletions?: unknown
): void {
  const cleanKey = String(closetKey || '').trim();
  const resolvedMember = normalizeDeviceMemberId(memberId);
  if (!cleanKey || !resolvedMember || resolvedMember !== getCurrentDeviceMemberId()) return;
  const current = loadLaundryBasket(cleanKey, resolvedMember);
  const remaining = (current.completions || []).filter((c) => !confirmedIds.has(c.id));
  const receipts = sanitizeLaundryCompletionReceipts(rawReceipts);
  const sentCompletions = sanitizeCompletions(rawSentCompletions);
  const newNotice = buildLaundryCompletionNotice(receipts, sentCompletions, confirmedIds);
  const completionNotice = mergeLaundryCompletionNotices(current.completionNotice, newNotice);
  const remote =
    remoteBasket && typeof remoteBasket === 'object' ? sanitizeState(remoteBasket) : null;
  const useRemote =
    remote !== null &&
    (remote.version === undefined ||
      current.version === undefined ||
      remote.version >= current.version);
  const queueKey = buildQueueKey(cleanKey, resolvedMember);
  const base =
    useRemote && remote ? settleConfirmed(queueKey, remote, remaining) : current;
  persistLaundryBasket(
    {
      ...base,
      completions: remaining.length > 0 ? remaining : undefined,
      completionNotice,
    },
    cleanKey,
    resolvedMember
  );
}

function isRemoteAuthoritative(remote: LaundryBasketState | null): boolean {
  if (!remote) return false;
  if (remote.initialized === true) return true;
  if ((remote.version ?? 0) > 0) return true;
  if (remote.updatedAt) return true;
  return remote.garmentIds.length > 0 || Object.keys(remote.lastWashedByGarmentId).length > 0;
}

export async function syncLaundryBasketWithServer(
  closetKey: string,
  fetcher: (path: string, init?: RequestInit) => Promise<unknown>
): Promise<LaundryBasketState> {
  const cleanKey = String(closetKey || '').trim();
  const memberId = getCurrentDeviceMemberId();
  const local = loadLaundryBasket(cleanKey, memberId);
  if (!cleanKey) return local;
  try {
    const res = (await fetcher(
      `/laundry-basket?closet=${encodeURIComponent(cleanKey)}`
    )) as { basket?: Partial<LaundryBasketState> };
    if (getCurrentDeviceMemberId() !== memberId) {
      return local;
    }
    const latestLocal = loadLaundryBasket(cleanKey, memberId);
    const pending = latestLocal.completions || [];
    const remote = res?.basket ? sanitizeState(res.basket) : null;
    const queueKey = buildQueueKey(cleanKey, memberId);
    const hasQueue = pendingPushByCloset.has(queueKey);
    if (isRemoteAuthoritative(remote) && remote) {
      const merged = settleConfirmed(queueKey, remote, pending);
      const toPersist: LaundryBasketState = {
        ...merged,
        completions: pending.length > 0 ? pending : undefined,
        completionNotice: latestLocal.completionNotice,
      };
      if (pending.length > 0 && !hasQueue) {
        const persisted = persistLaundryBasket(toPersist, cleanKey, memberId);
        const pushed = await pushLaundryBasketToServer(cleanKey, persisted, fetcher, {
          recordCompletionNotice: true,
        });
        return pushed.state;
      }
      return persistLaundryBasket(toPersist, cleanKey, memberId);
    }
    if (
      !hasQueue &&
      (latestLocal.garmentIds.length > 0 ||
        Object.keys(latestLocal.lastWashedByGarmentId).length > 0 ||
        pending.length > 0)
    ) {
      const pushed = await pushLaundryBasketToServer(
        cleanKey,
        {
          ...latestLocal,
          version: 0,
          ...(pending.length > 0 ? { completions: pending } : {}),
        },
        fetcher,
        { recordCompletionNotice: true }
      );
      return pushed.state;
    }
  } catch {
    // Offline fallback: retain localStorage state
  }
  return loadLaundryBasket(cleanKey, memberId);
}

const pendingPushByCloset = new Map<string, LaundryPushQueue>();

async function executeLaundryBasketPush(
  cleanKey: string,
  memberId: string,
  state: LaundryBasketState,
  fetcher: (path: string, init?: RequestInit) => Promise<unknown>,
  options?: LaundryPushOptions,
  queue?: LaundryPushQueue,
  change?: LaundryChange
): Promise<LaundryPushResult> {
  if (getCurrentDeviceMemberId() !== memberId) {
    const failedState = change
      ? rollbackLaundryChange(cleanKey, memberId, queue, change)
      : state;
    return {
      ok: false,
      state: failedState,
      error: '계정이 변경되어 세탁 바구니 저장을 취소했습니다.',
    };
  }
  const queueKey = buildQueueKey(cleanKey, memberId);
  const latestLocal = loadLaundryBasket(cleanKey, memberId);
  const effectiveVersion =
    latestLocal.version !== undefined &&
    (state.version === undefined || latestLocal.version > state.version)
      ? latestLocal.version
      : state.version;
  const bodyBasket = change && queue ? applyLaundryChange(queue.confirmed, change) : state;
  const bodyVersion =
    change && queue && queue.confirmed.version !== undefined
      ? queue.confirmed.version
      : effectiveVersion;
  const otherWaitingCompIds = collectWaitingCompletionIds(queue, change);
  const completionsToSend = change
    ? mergeLaundryCompletions(latestLocal.completions, change.completions).filter(
        (c) => !otherWaitingCompIds.has(c.id)
      )
    : mergeLaundryCompletions(latestLocal.completions, state.completions);
  try {
    const res = (await fetcher('/laundry-basket', {
      method: 'PUT',
      body: JSON.stringify({
        closet_owner: cleanKey,
        garmentIds: bodyBasket.garmentIds,
        lastWashedByGarmentId: bodyBasket.lastWashedByGarmentId,
        ...(bodyVersion !== undefined ? { baseVersion: bodyVersion } : {}),
        ...(completionsToSend.length > 0 ? { completions: completionsToSend } : {}),
      }),
    })) as {
      ok?: boolean;
      offlineQueued?: boolean;
      basket?: Partial<LaundryBasketState>;
      completions?: unknown;
    };
    removeChangeFromQueue(queue, change);
    if (res?.offlineQueued || !res?.basket) {
      if (change && queue) {
        queue.confirmed = {
          ...queue.confirmed,
          garmentIds: bodyBasket.garmentIds,
          lastWashedByGarmentId: bodyBasket.lastWashedByGarmentId,
        };
      }
      const afterLocal = loadLaundryBasket(cleanKey, memberId);
      const kept = mergeLaundryCompletions(afterLocal.completions, completionsToSend);
      if (kept.length > 0) {
        persistLaundryBasket({ ...afterLocal, completions: kept }, cleanKey, memberId);
      }
      if (change) {
        return {
          ok: true,
          offlineQueued: true,
          state: kept.length > 0 ? { ...afterLocal, completions: kept } : afterLocal,
        };
      }
      return {
        ok: true,
        offlineQueued: true,
        state: kept.length > 0 ? { ...state, completions: kept } : state,
      };
    }
    const receipts = sanitizeLaundryCompletionReceipts(res.completions);
    const confirmedIds = new Set(receipts.map((r) => r.id));
    const afterLocal = loadLaundryBasket(cleanKey, memberId);
    const combinedPending = mergeLaundryCompletions(afterLocal.completions, completionsToSend);
    const remaining = combinedPending.filter((c) => !confirmedIds.has(c.id));
    const isCallerContextActive = options?.isCallerContextActive;
    const callerStillActive =
      getCurrentDeviceMemberId() === memberId &&
      (isCallerContextActive ? isCallerContextActive() : true);
    const rawHandledIds = options?.handledCompletionIds;
    const handledIds =
      callerStillActive && rawHandledIds && rawHandledIds.length > 0
        ? new Set(rawHandledIds)
        : undefined;
    const noticeIds = handledIds
      ? new Set(Array.from(confirmedIds).filter((id) => !handledIds.has(id)))
      : confirmedIds;
    const newNotice =
      options?.recordCompletionNotice !== false && noticeIds.size > 0
        ? buildLaundryCompletionNotice(receipts, completionsToSend, noticeIds)
        : undefined;
    const completionNotice = mergeLaundryCompletionNotices(afterLocal.completionNotice, newNotice);
    const mergedRemote = settleConfirmed(queueKey, sanitizeState(res.basket), remaining);
    const persisted = persistLaundryBasket(
      {
        ...mergedRemote,
        completions: remaining.length > 0 ? remaining : undefined,
        completionNotice,
      },
      cleanKey,
      memberId
    );
    return {
      ok: true,
      state: persisted,
      ...(receipts.length > 0 ? { completions: receipts } : {}),
    };
  } catch (err) {
    removeChangeFromQueue(queue, change);
    const apiErr = err as { status?: number; message?: string; data?: { basket?: Partial<LaundryBasketState> } };
    if (apiErr?.status === 409 && apiErr?.data?.basket) {
      const afterLocal = loadLaundryBasket(cleanKey, memberId);
      const dropIds = new Set(options?.dropCompletionIdsOnConflict || []);
      const kept = mergeLaundryCompletions(afterLocal.completions, completionsToSend).filter(
        (c) => !dropIds.has(c.id)
      );
      const mergedConflict = settleConfirmed(queueKey, sanitizeState(apiErr.data.basket), kept);
      const serverBasket = persistLaundryBasket(
        {
          ...mergedConflict,
          completions: kept.length > 0 ? kept : undefined,
          completionNotice: afterLocal.completionNotice,
        },
        cleanKey,
        memberId
      );
      return {
        ok: false,
        conflict: true,
        state: serverBasket,
        error: apiErr.message || '세탁 바구니가 다른 기기에서 이미 업데이트되었습니다.',
      };
    }
    const failedState = change
      ? rollbackLaundryChange(cleanKey, memberId, queue, change)
      : state;
    return {
      ok: false,
      state: failedState,
      error: apiErr?.message || '세탁 바구니 저장에 실패했습니다.',
    };
  }
}

export function pushLaundryBasketToServer(
  closetKey: string,
  state: LaundryBasketState,
  fetcher: (path: string, init?: RequestInit) => Promise<unknown>,
  options?: LaundryPushOptions
): Promise<LaundryPushResult> {
  const cleanKey = String(closetKey || '').trim();
  if (!cleanKey) return Promise.resolve({ ok: true, state });
  const memberId = getCurrentDeviceMemberId();
  const queueKey = buildQueueKey(cleanKey, memberId);
  let queue = pendingPushByCloset.get(queueKey);
  if (!queue) {
    queue = {
      tail: Promise.resolve({ ok: true, state }),
      confirmed: sanitizeState(options?.previous ?? state),
      waiting: [],
    };
    pendingPushByCloset.set(queueKey, queue);
  }
  const change = options?.previous ? diffLaundryBasket(options.previous, state) : undefined;
  if (change) {
    queue.waiting.push(change);
  }
  const activeQueue = queue;
  const prior = activeQueue.tail;
  const nextJob = prior
    .catch(() => null)
    .then(() =>
      executeLaundryBasketPush(cleanKey, memberId, state, fetcher, options, activeQueue, change)
    )
    .finally(() => {
      if (activeQueue.tail === nextJob && pendingPushByCloset.get(queueKey) === activeQueue) {
        pendingPushByCloset.delete(queueKey);
      }
    });
  activeQueue.tail = nextJob;
  return nextJob;
}
