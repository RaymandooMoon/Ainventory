import {
  GUARANTEED_PRISM_TIERS,
  type GuaranteedPrismTier,
  type StageEconomyState,
  normalizeEconomyState,
} from '../utils/stageBackgroundCatalog.ts';

export interface CloudEconomyRemoteState {
  iBalance?: number;
  attendanceStreak?: number;
  attendanceDates?: string[];
  ownedBackgroundIds?: string[];
  ownedCounts?: Record<string, number>;
  guaranteedPrisms?: Partial<Record<GuaranteedPrismTier, number>>;
  freeDrawDate?: string | null;
  synced?: boolean;
}

export interface CloudEconomySyncPayload {
  iBalance: number;
  attendanceStreak: number;
  attendanceDates: string[];
  ownedBackgroundIds: string[];
  ownedCounts: Record<string, number>;
  guaranteedPrisms: Record<GuaranteedPrismTier, number>;
  freeDrawDate: string | null;
  merge: boolean;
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
    merge: Boolean(merge),
  };
}

function mergeCountMaps(
  localCounts: Record<string, number>,
  remoteCounts: Record<string, number> | undefined,
  mergedUnlockedIds: string[]
): Record<string, number> {
  const result: Record<string, number> = { ...localCounts };
  const hasRemoteObj = Boolean(
    remoteCounts && typeof remoteCounts === 'object' && !Array.isArray(remoteCounts)
  );
  if (hasRemoteObj && remoteCounts) {
    for (const [id, rawVal] of Object.entries(remoteCounts)) {
      const remoteCount = Math.max(0, Math.floor(Number(rawVal) || 0));
      const localCount = Object.prototype.hasOwnProperty.call(result, id)
        ? Math.max(0, Math.floor(Number(result[id]) || 0))
        : 0;
      result[id] = Math.max(localCount, remoteCount);
    }
  }
  for (const id of mergedUnlockedIds) {
    const hasLocal = Object.prototype.hasOwnProperty.call(result, id);
    const hasRemote = Boolean(
      hasRemoteObj && remoteCounts && Object.prototype.hasOwnProperty.call(remoteCounts, id)
    );
    if (!hasLocal && !hasRemote) {
      result[id] = 1;
    }
  }
  return result;
}

function mergePrismMaps(
  localPrisms: Record<GuaranteedPrismTier, number>,
  remotePrisms: Partial<Record<GuaranteedPrismTier, number>> | undefined
): Record<GuaranteedPrismTier, number> {
  const next: Record<GuaranteedPrismTier, number> = { B: 0, A: 0, S: 0 };
  for (const tier of GUARANTEED_PRISM_TIERS) {
    const localVal = Math.max(0, Math.floor(Number(localPrisms?.[tier]) || 0));
    const remoteVal = Math.max(0, Math.floor(Number(remotePrisms?.[tier]) || 0));
    next[tier] = Math.max(localVal, remoteVal);
  }
  return next;
}

export function mergeRemoteEconomyState(
  local: StageEconomyState,
  remote: CloudEconomyRemoteState | null | undefined
): StageEconomyState {
  const normLocal = normalizeEconomyState(local);
  if (!remote) return normLocal;

  const mergedDates = Array.from(
    new Set([...(normLocal.attendanceDates || []), ...(remote.attendanceDates || [])])
  ).sort();
  const mergedUnlocked = Array.from(
    new Set([...(normLocal.unlockedIds || []), ...(remote.ownedBackgroundIds || [])])
  );
  const mergedCounts = mergeCountMaps(
    normLocal.ownedCounts,
    remote.ownedCounts,
    mergedUnlocked
  );
  const mergedPrisms = mergePrismMaps(normLocal.guaranteedPrisms, remote.guaranteedPrisms);
  const remoteFreeDraw = remote.freeDrawDate || null;
  const localFreeDraw = normLocal.lastFreeDrawDate || null;
  const mergedFreeDraw =
    localFreeDraw && remoteFreeDraw
      ? localFreeDraw >= remoteFreeDraw
        ? localFreeDraw
        : remoteFreeDraw
      : localFreeDraw || remoteFreeDraw || null;

  return normalizeEconomyState({
    ...normLocal,
    iBalance: Math.max(normLocal.iBalance, Math.max(0, Math.floor(Number(remote.iBalance) || 0))),
    attendanceStreak: Math.max(
      normLocal.attendanceStreak,
      Math.max(0, Math.floor(Number(remote.attendanceStreak) || 0))
    ),
    attendanceDates: mergedDates,
    unlockedIds: mergedUnlocked,
    ownedCounts: mergedCounts,
    guaranteedPrisms: mergedPrisms,
    lastFreeDrawDate: mergedFreeDraw,
  });
}

export function shouldPushMergedEconomyToCloud(
  merged: StageEconomyState,
  remote: CloudEconomyRemoteState | null | undefined
): boolean {
  if (!remote || !remote.synced) return true;
  if (merged.iBalance > (Number(remote.iBalance) || 0)) return true;
  if (merged.attendanceDates.length > (remote.attendanceDates?.length || 0)) return true;
  if (merged.unlockedIds.length > (remote.ownedBackgroundIds?.length || 0)) return true;
  const remoteCounts = remote.ownedCounts || {};
  for (const [id, count] of Object.entries(merged.ownedCounts)) {
    if (count > (Number(remoteCounts[id]) || 0)) return true;
  }
  const remotePrisms = remote.guaranteedPrisms || {};
  for (const tier of GUARANTEED_PRISM_TIERS) {
    if ((merged.guaranteedPrisms[tier] || 0) > (Number(remotePrisms[tier]) || 0)) return true;
  }
  return false;
}
