import {
  DEFAULT_STAGE_BACKGROUND_ID,
  GUARANTEED_PRISM_TIERS,
  type GuaranteedPrismTier,
  type StageEconomyState,
  normalizeEconomyState,
} from '../utils/stageBackgroundCatalog.ts';

export interface CloudEconomyRemoteState {
  iBalance?: number;
  attendanceStreak?: number;
  lastAttendanceDate?: string | null;
  attendanceDates?: string[];
  ownedBackgroundIds?: string[];
  ownedCounts?: Record<string, number>;
  guaranteedPrisms?: Partial<Record<GuaranteedPrismTier, number>>;
  freeDrawDate?: string | null;
  version?: number;
  synced?: boolean;
  _fromOfflineCache?: boolean;
  offlineQueued?: boolean;
}

export interface CloudEconomyResponseLike {
  readonly state?: CloudEconomyRemoteState | null;
  readonly economy?: CloudEconomyRemoteState | null;
  readonly _fromOfflineCache?: boolean;
  readonly offlineQueued?: boolean;
}

export function isOfflineEconomyResponse(
  res: CloudEconomyResponseLike | null | undefined
): boolean {
  if (!res || typeof res !== 'object') return false;
  const nested = res.state || res.economy;
  return (
    res._fromOfflineCache === true ||
    res.offlineQueued === true ||
    nested?._fromOfflineCache === true ||
    nested?.offlineQueued === true
  );
}

export interface CloudEconomySyncPayload {
  iBalance: number;
  attendanceStreak: number;
  attendanceDates: string[];
  ownedBackgroundIds: string[];
  ownedCounts: Record<string, number>;
  guaranteedPrisms: Record<GuaranteedPrismTier, number>;
  freeDrawDate: string | null;
  baseVersion?: number;
  merge: boolean;
}

export function createEconomyTxId(prefix: string): string {
  const cleanPrefix = String(prefix || 'tx').replace(/[^a-zA-Z0-9_-]/g, '') || 'tx';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${cleanPrefix}:${crypto.randomUUID()}`;
  }
  return `${cleanPrefix}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
}

export function buildEconomyCloudPayload(
  state: StageEconomyState,
  merge = false
): CloudEconomySyncPayload {
  const normalized = normalizeEconomyState(state);
  return {
    iBalance: normalized.iBalance,
    attendanceStreak: normalized.attendanceStreak,
    attendanceDates: [...normalized.attendanceDates],
    ownedBackgroundIds: [...normalized.unlockedIds],
    ownedCounts: { ...normalized.ownedCounts },
    guaranteedPrisms: { ...normalized.guaranteedPrisms },
    freeDrawDate: normalized.lastFreeDrawDate,
    ...(typeof normalized.version === 'number' && normalized.version >= 0
      ? { baseVersion: normalized.version }
      : {}),
    merge: Boolean(merge),
  };
}

function buildAuthoritativeCountMap(
  remoteCounts: Record<string, number> | undefined,
  unlockedIds: string[]
): Record<string, number> {
  const hasRemoteObj = Boolean(
    remoteCounts && typeof remoteCounts === 'object' && !Array.isArray(remoteCounts)
  );
  const remoteEntries = hasRemoteObj && remoteCounts ? Object.entries(remoteCounts) : [];
  const result: Record<string, number> = {};
  for (const [id, rawVal] of remoteEntries) {
    result[id] = Math.max(0, Math.floor(Number(rawVal) || 0));
  }
  // Backfill legacy pre-V2 server rows where ownedCounts is empty `{}` for unlocked backgrounds
  for (const id of unlockedIds) {
    const hasExplicitKey = Boolean(
      hasRemoteObj && remoteCounts && Object.prototype.hasOwnProperty.call(remoteCounts, id)
    );
    if (!hasExplicitKey && !Object.prototype.hasOwnProperty.call(result, id)) {
      result[id] = 1;
    }
  }
  return result;
}

function buildAuthoritativePrismMap(
  remotePrisms: Partial<Record<GuaranteedPrismTier, number>> | undefined
): Record<GuaranteedPrismTier, number> {
  const next: Record<GuaranteedPrismTier, number> = { B: 0, A: 0, S: 0 };
  for (const tier of GUARANTEED_PRISM_TIERS) {
    next[tier] = Math.max(0, Math.floor(Number(remotePrisms?.[tier]) || 0));
  }
  return next;
}

/**
 * Reconciles local UI economy state with cloud state.
 * - When `remote.synced === true`, the server ledger is strictly authoritative
 *   (no `Math.max` balance/prism resurrection); local UI-only preferences
 *   (`equippedBackgroundId`, lighting) are preserved.
 * - When `remote.synced === false`, local state is preserved as the one-time
 *   lossless migration seed.
 * - `lastAttendanceDate` and `attendanceStreak` are always derived from `attendanceDates`.
 */
export function mergeRemoteEconomyState(
  local: StageEconomyState,
  remote: CloudEconomyRemoteState | null | undefined
): StageEconomyState {
  const normLocal = normalizeEconomyState(local);
  if (!remote || remote._fromOfflineCache || remote.offlineQueued || !remote.synced) {
    return normLocal;
  }

  const authoritativeUnlocked = Array.from(
    new Set([DEFAULT_STAGE_BACKGROUND_ID, ...(remote.ownedBackgroundIds || [])])
  );
  const authoritativeCounts = buildAuthoritativeCountMap(remote.ownedCounts, authoritativeUnlocked);
  const authoritativePrisms = buildAuthoritativePrismMap(remote.guaranteedPrisms);
  const authoritativeDates = Array.isArray(remote.attendanceDates)
    ? [...remote.attendanceDates]
    : [];
  const authoritativeVersion =
    typeof remote.version === 'number' && Number.isFinite(remote.version) && remote.version >= 0
      ? Math.floor(remote.version)
      : normLocal.version ?? 0;

  return normalizeEconomyState({
    ...normLocal,
    iBalance: Math.max(0, Math.floor(Number(remote.iBalance) || 0)),
    attendanceDates: authoritativeDates,
    unlockedIds: authoritativeUnlocked,
    ownedCounts: authoritativeCounts,
    guaranteedPrisms: authoritativePrisms,
    lastFreeDrawDate: remote.freeDrawDate || null,
    version: authoritativeVersion,
  });
}

/**
 * Only returns `true` for one-time lossless migration when the server account
 * has never been initialized (`!remote || !remote.synced`) and the response
 * came from the live server (never from offline IDB cache).
 */
export function shouldPushMergedEconomyToCloud(
  _merged: StageEconomyState,
  remote: CloudEconomyRemoteState | null | undefined
): boolean {
  if (remote?._fromOfflineCache || remote?.offlineQueued) return false;
  return !remote || !remote.synced;
}
