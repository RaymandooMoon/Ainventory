import { getLocalDateKey } from '../utils/tomorrowPromptPolicy.ts';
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

export interface LaundryBasketState {
  garmentIds: number[];
  lastWashedByGarmentId: Record<string, string>;
  version?: number;
  initialized?: boolean;
  updatedAt?: string | null;
  completions?: LaundryCompletion[];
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
  return {
    garmentIds: ids,
    lastWashedByGarmentId: lastWashed,
    ...(parsedVersion !== undefined ? { version: parsedVersion } : {}),
    ...(initialized !== undefined ? { initialized } : {}),
    ...(updatedAt !== null ? { updatedAt } : {}),
    ...(completions.length > 0 ? { completions } : {}),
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

export function reconcileLaundryBasketAfterFlush(
  closetKey: string,
  memberId: string | undefined,
  confirmedIds: Set<string>,
  remoteBasket: unknown
): void {
  const cleanKey = String(closetKey || '').trim();
  const resolvedMember = normalizeDeviceMemberId(memberId);
  if (!cleanKey || !resolvedMember || resolvedMember !== getCurrentDeviceMemberId()) return;
  const current = loadLaundryBasket(cleanKey, resolvedMember);
  const remaining = (current.completions || []).filter((c) => !confirmedIds.has(c.id));
  const remote =
    remoteBasket && typeof remoteBasket === 'object' ? sanitizeState(remoteBasket) : null;
  const useRemote =
    remote !== null &&
    (remote.version === undefined ||
      current.version === undefined ||
      remote.version >= current.version);
  const base = useRemote && remote ? remote : current;
  persistLaundryBasket(
    {
      ...base,
      completions: remaining.length > 0 ? remaining : undefined,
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
    if (isRemoteAuthoritative(remote) && remote) {
      if (pending.length > 0) {
        const merged = persistLaundryBasket({ ...remote, completions: pending }, cleanKey, memberId);
        const pushed = await pushLaundryBasketToServer(cleanKey, merged, fetcher);
        return pushed.state;
      }
      return persistLaundryBasket(remote, cleanKey, memberId);
    }
    if (
      latestLocal.garmentIds.length > 0 ||
      Object.keys(latestLocal.lastWashedByGarmentId).length > 0 ||
      pending.length > 0
    ) {
      const pushed = await pushLaundryBasketToServer(
        cleanKey,
        {
          ...latestLocal,
          version: 0,
          ...(pending.length > 0 ? { completions: pending } : {}),
        },
        fetcher
      );
      return pushed.state;
    }
  } catch {
    // Offline fallback: retain localStorage state
  }
  return loadLaundryBasket(cleanKey, memberId);
}

const pendingPushByCloset = new Map<string, Promise<LaundryPushResult>>();

async function executeLaundryBasketPush(
  cleanKey: string,
  memberId: string,
  state: LaundryBasketState,
  fetcher: (path: string, init?: RequestInit) => Promise<unknown>
): Promise<LaundryPushResult> {
  if (getCurrentDeviceMemberId() !== memberId) {
    return {
      ok: false,
      state,
      error: '계정이 변경되어 세탁 바구니 저장을 취소했습니다.',
    };
  }
  const latestLocal = loadLaundryBasket(cleanKey, memberId);
  const effectiveVersion =
    latestLocal.version !== undefined &&
    (state.version === undefined || latestLocal.version > state.version)
      ? latestLocal.version
      : state.version;
  const completionsToSend = mergeLaundryCompletions(latestLocal.completions, state.completions);
  try {
    const res = (await fetcher('/laundry-basket', {
      method: 'PUT',
      body: JSON.stringify({
        closet_owner: cleanKey,
        garmentIds: state.garmentIds,
        lastWashedByGarmentId: state.lastWashedByGarmentId,
        ...(effectiveVersion !== undefined ? { baseVersion: effectiveVersion } : {}),
        ...(completionsToSend.length > 0 ? { completions: completionsToSend } : {}),
      }),
    })) as {
      ok?: boolean;
      offlineQueued?: boolean;
      basket?: Partial<LaundryBasketState>;
      completions?: unknown;
    };
    if (res?.offlineQueued || !res?.basket) {
      const afterLocal = loadLaundryBasket(cleanKey, memberId);
      const kept = mergeLaundryCompletions(afterLocal.completions, completionsToSend);
      if (kept.length > 0) {
        persistLaundryBasket({ ...afterLocal, completions: kept }, cleanKey, memberId);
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
    const persisted = persistLaundryBasket(
      {
        ...sanitizeState(res.basket),
        ...(remaining.length > 0 ? { completions: remaining } : {}),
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
    const apiErr = err as { status?: number; message?: string; data?: { basket?: Partial<LaundryBasketState> } };
    if (apiErr?.status === 409 && apiErr?.data?.basket) {
      const afterLocal = loadLaundryBasket(cleanKey, memberId);
      const kept = mergeLaundryCompletions(afterLocal.completions, completionsToSend);
      const serverBasket = persistLaundryBasket(
        {
          ...sanitizeState(apiErr.data.basket),
          ...(kept.length > 0 ? { completions: kept } : {}),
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
    return {
      ok: false,
      state,
      error: apiErr?.message || '세탁 바구니 저장에 실패했습니다.',
    };
  }
}

export function pushLaundryBasketToServer(
  closetKey: string,
  state: LaundryBasketState,
  fetcher: (path: string, init?: RequestInit) => Promise<unknown>
): Promise<LaundryPushResult> {
  const cleanKey = String(closetKey || '').trim();
  if (!cleanKey) return Promise.resolve({ ok: true, state });
  const memberId = getCurrentDeviceMemberId();
  const queueKey = buildLaundryBasketStorageKey(cleanKey, memberId) || cleanKey;
  const prior = pendingPushByCloset.get(queueKey) || Promise.resolve(null);
  const nextJob = prior
    .catch(() => null)
    .then(() => executeLaundryBasketPush(cleanKey, memberId, state, fetcher))
    .finally(() => {
      if (pendingPushByCloset.get(queueKey) === nextJob) {
        pendingPushByCloset.delete(queueKey);
      }
    });
  pendingPushByCloset.set(queueKey, nextJob);
  return nextJob;
}
