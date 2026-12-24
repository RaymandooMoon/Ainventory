import { getLocalDateKey } from '../utils/tomorrowPromptPolicy.ts';
export const LAUNDRY_BASKET_EVENT = 'ainventory:laundry-basket-changed';
const STORAGE_KEY = 'ainventory_laundry_basket_v1';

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

export function loadLaundryBasket(): LaundryBasketState {
  if (typeof window === 'undefined') return { ...DEFAULT_STATE };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    return sanitizeState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function restoreLaundryBasketState(next: LaundryBasketState): LaundryBasketState {
  return persistLaundryBasket(next);
}

function persistLaundryBasket(next: LaundryBasketState): LaundryBasketState {
  const clean = sanitizeState(next);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore storage quota
    }
    window.dispatchEvent(new CustomEvent(LAUNDRY_BASKET_EVENT, { detail: clean }));
  }
  return clean;
}

export function toggleLaundryBasketItem(garmentId: number): {
  state: LaundryBasketState;
  added: boolean;
} {
  const id = Number(garmentId);
  const current = loadLaundryBasket();
  if (!Number.isFinite(id)) return { state: current, added: false };
  const exists = current.garmentIds.includes(id);
  const nextIds = exists
    ? current.garmentIds.filter((x) => x !== id)
    : [...current.garmentIds, id];
  const state = persistLaundryBasket({
    ...current,
    garmentIds: nextIds,
  });
  return { state, added: !exists };
}

export function addManyToLaundryBasket(garmentIds: number[]): {
  state: LaundryBasketState;
  addedCount: number;
} {
  const current = loadLaundryBasket();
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
  const state = persistLaundryBasket({
    ...current,
    garmentIds: nextIds,
  });
  return { state, addedCount };
}

export function removeFromLaundryBasket(garmentId: number): LaundryBasketState {
  const id = Number(garmentId);
  const current = loadLaundryBasket();
  return persistLaundryBasket({
    ...current,
    garmentIds: current.garmentIds.filter((x) => x !== id),
  });
}

export function markLaundryItemsWashed(
  garmentIds: number[],
  completion?: LaundryCompletion | LaundryCompletion[]
): LaundryBasketState {
  const current = loadLaundryBasket();
  const removeSet = new Set(garmentIds.map((v) => Number(v)).filter((n) => Number.isFinite(n)));
  // 한국 시간 자정부터 오전 9시 사이에 전날로 적히지 않게 기기의 날짜를 씁니다.
  const nowIso = getLocalDateKey();
  const nextWashed = { ...current.lastWashedByGarmentId };
  for (const id of removeSet) {
    nextWashed[String(id)] = nowIso;
  }
  const incoming = Array.isArray(completion) ? completion : completion ? [completion] : [];
  const nextCompletions = mergeLaundryCompletions(current.completions, incoming);
  return persistLaundryBasket({
    ...current,
    garmentIds: current.garmentIds.filter((id) => !removeSet.has(id)),
    lastWashedByGarmentId: nextWashed,
    completions: nextCompletions.length > 0 ? nextCompletions : undefined,
  });
}

export function removePendingLaundryCompletion(ids: string | string[]): LaundryBasketState {
  const current = loadLaundryBasket();
  const dropSet = new Set(Array.isArray(ids) ? ids : [ids]);
  const remaining = (current.completions || []).filter((c) => !dropSet.has(c.id));
  return persistLaundryBasket({
    ...current,
    completions: remaining.length > 0 ? remaining : undefined,
  });
}

export function buildWashIdempotencyKey(
  garmentId: number,
  washDate: string,
  completionId: string
): string {
  return `wash:${garmentId}:${washDate}:${completionId}`;
}

export function clearLaundryBasket(): LaundryBasketState {
  const current = loadLaundryBasket();
  return persistLaundryBasket({
    ...current,
    garmentIds: [],
  });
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
  const local = loadLaundryBasket();
  const cleanKey = String(closetKey || '').trim();
  if (!cleanKey) return local;
  try {
    const res = (await fetcher(
      `/laundry-basket?closet=${encodeURIComponent(cleanKey)}`
    )) as { basket?: Partial<LaundryBasketState> };
    const latestLocal = loadLaundryBasket();
    const pending = latestLocal.completions || [];
    const remote = res?.basket ? sanitizeState(res.basket) : null;
    if (isRemoteAuthoritative(remote) && remote) {
      if (pending.length > 0) {
        const merged = persistLaundryBasket({ ...remote, completions: pending });
        const pushed = await pushLaundryBasketToServer(cleanKey, merged, fetcher);
        return pushed.state;
      }
      return persistLaundryBasket(remote);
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
  return loadLaundryBasket();
}

const pendingPushByCloset = new Map<string, Promise<LaundryPushResult>>();

async function executeLaundryBasketPush(
  cleanKey: string,
  state: LaundryBasketState,
  fetcher: (path: string, init?: RequestInit) => Promise<unknown>
): Promise<LaundryPushResult> {
  const latestLocal = loadLaundryBasket();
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
    })) as { ok?: boolean; offlineQueued?: boolean; basket?: Partial<LaundryBasketState> };
    if (res?.offlineQueued || !res?.basket) {
      const afterLocal = loadLaundryBasket();
      const kept = mergeLaundryCompletions(afterLocal.completions, completionsToSend);
      if (kept.length > 0) {
        persistLaundryBasket({ ...afterLocal, completions: kept });
      }
      return {
        ok: true,
        offlineQueued: true,
        state: kept.length > 0 ? { ...state, completions: kept } : state,
      };
    }
    const sentIds = new Set(completionsToSend.map((c) => c.id));
    const afterLocal = loadLaundryBasket();
    const remaining = (afterLocal.completions || []).filter((c) => !sentIds.has(c.id));
    const persisted = persistLaundryBasket({
      ...sanitizeState(res.basket),
      ...(remaining.length > 0 ? { completions: remaining } : {}),
    });
    return { ok: true, state: persisted };
  } catch (err) {
    const apiErr = err as { status?: number; message?: string; data?: { basket?: Partial<LaundryBasketState> } };
    if (apiErr?.status === 409 && apiErr?.data?.basket) {
      const afterLocal = loadLaundryBasket();
      const kept = mergeLaundryCompletions(afterLocal.completions, completionsToSend);
      const serverBasket = persistLaundryBasket({
        ...sanitizeState(apiErr.data.basket),
        ...(kept.length > 0 ? { completions: kept } : {}),
      });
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
  const prior = pendingPushByCloset.get(cleanKey) || Promise.resolve(null);
  const nextJob = prior
    .catch(() => null)
    .then(() => executeLaundryBasketPush(cleanKey, state, fetcher))
    .finally(() => {
      if (pendingPushByCloset.get(cleanKey) === nextJob) {
        pendingPushByCloset.delete(cleanKey);
      }
    });
  pendingPushByCloset.set(cleanKey, nextJob);
  return nextJob;
}
