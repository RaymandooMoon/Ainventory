export interface ShouldRepickAutoLookInput {
  readonly isDemoShowcase: boolean;
  readonly scenarioKey: string;
  readonly dateChanged: boolean;
  readonly pendingDateRepick: boolean;
  readonly basketHitEquipped: boolean;
  readonly userModified: boolean;
  readonly memberPicked: boolean;
  readonly weatherReading: string | null | undefined;
}

export interface ShouldRepickAutoLookResult {
  readonly shouldRepick: boolean;
  readonly nextPendingDateRepick: boolean;
  readonly promoteMemberPicked: boolean;
  readonly reason: 'date' | 'basket' | null;
}

export interface ShouldRetryPendingDateWeatherInput {
  readonly pendingDateRepick: boolean;
  /** The server could not read the basket, so suggestions wait under any weather, not only the live one. */
  readonly basketUnavailable?: boolean;
  readonly scenarioKey: string;
  readonly isPageVisible: boolean;
  readonly lastRetryAtMs: number;
  readonly nowMs: number;
  readonly retryIntervalMs?: number;
}

export interface ScenarioSnapshotLike {
  readonly memberPicked?: boolean;
  readonly userModified?: boolean;
  readonly [key: string]: unknown;
}

export const DATE_REPICK_RETRY_INTERVAL_MS = 5 * 60_000;
export const MAX_EXCLUDE_IDS = 200;

export function normalizeBasketIdsKey(rawIds: unknown): string {
  if (!Array.isArray(rawIds) && !(rawIds instanceof Set)) return '';
  const unique = new Set<number>();
  for (const raw of rawIds) {
    const num = Number(raw);
    if (Number.isSafeInteger(num) && num > 0) {
      unique.add(num);
    }
  }
  if (unique.size === 0) return '';
  return Array.from(unique)
    .sort((a, b) => a - b)
    .join(',');
}

export function parseBasketIdsKey(key: string): Set<number> {
  const ids = new Set<number>();
  if (!key) return ids;
  for (const part of key.split(',')) {
    const num = Number(part);
    if (Number.isSafeInteger(num) && num > 0) {
      ids.add(num);
    }
  }
  return ids;
}

export function buildExcludeIdsKey(
  basketIdSet: ReadonlySet<number>,
  garments: readonly { readonly id?: unknown }[] | null | undefined,
  limit = MAX_EXCLUDE_IDS
): string {
  if (!basketIdSet || basketIdSet.size === 0 || !Array.isArray(garments) || garments.length === 0) {
    return '';
  }
  const present = new Set<number>();
  for (const g of garments) {
    const num = Number(g?.id);
    if (Number.isSafeInteger(num) && num > 0 && basketIdSet.has(num)) {
      present.add(num);
    }
  }
  if (present.size === 0) return '';
  return Array.from(present)
    .sort((a, b) => a - b)
    .slice(0, Math.max(0, limit))
    .join(',');
}

export function hasBasketGarmentInSlots(
  slots: Readonly<Record<string, { readonly id?: unknown } | null | undefined>> | null | undefined,
  basketIdSet: ReadonlySet<number> | null | undefined
): boolean {
  if (!slots || !basketIdSet || basketIdSet.size === 0) return false;
  for (const item of Object.values(slots)) {
    const num = Number(item?.id);
    if (Number.isSafeInteger(num) && num > 0 && basketIdSet.has(num)) {
      return true;
    }
  }
  return false;
}

/** True for a basket the server sent just now, not the copy the app keeps for offline use. */
export function isFreshBasketAnswer(answer: unknown): boolean {
  if (!answer || typeof answer !== 'object') return false;
  const { basket, _fromOfflineCache } = answer as { basket?: unknown; _fromOfflineCache?: unknown };
  return !_fromOfflineCache && Boolean(basket) && typeof basket === 'object';
}

/** True when the basket saved on the server differs from the one on this device, for clothes in this closet. */
export function isBasketOutOfDate(
  serverIds: unknown,
  localIdSet: ReadonlySet<number>,
  garments: readonly { readonly id?: unknown }[] | null | undefined
): boolean {
  if (!Array.isArray(serverIds)) return false;
  const inCloset = new Set((garments || []).map((g) => Number(g?.id)));
  const known = (ids: Iterable<unknown>) =>
    normalizeBasketIdsKey([...ids].filter((id) => inCloset.has(Number(id))));
  return known(serverIds) !== known(localIdSet);
}

/**
 * Keeps the clothes that only the server is known to hold when the basket on this device changes.
 * One is let go when this device now holds it too, or the member just took it out here.
 */
export function keepServerBasketExtras(
  extraKey: string,
  localBefore: ReadonlySet<number>,
  localAfter: ReadonlySet<number>
): string {
  return normalizeBasketIdsKey(
    [...parseBasketIdsKey(extraKey)].filter((id) => !localAfter.has(id) && !localBefore.has(id))
  );
}

export function dropAutoLiveSnapshots<T extends ScenarioSnapshotLike>(
  snapshots: Readonly<Record<string, T | undefined>> | null | undefined
): Record<string, T> {
  const next: Record<string, T> = {};
  if (!snapshots || typeof snapshots !== 'object') return next;
  for (const [key, snap] of Object.entries(snapshots)) {
    if (!snap) continue;
    if (key === 'live:today' || key === 'live:tomorrow') {
      if (snap.memberPicked !== true && snap.userModified !== true) continue;
      // Kept over the date change: from now on it is the member's own outfit, not today's recommendation.
      next[key] = { ...snap, userModified: true };
      continue;
    }
    next[key] = snap;
  }
  return next;
}

export function shouldRepickAutoLook(
  input: ShouldRepickAutoLookInput
): ShouldRepickAutoLookResult {
  if (input.isDemoShowcase) {
    return {
      shouldRepick: false,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: null,
    };
  }

  const isAutoLook = !input.userModified && !input.memberPicked;
  const isLiveScenario = input.scenarioKey === 'live';
  const isUsableLiveWeather = input.weatherReading === 'live';
  const isBasketRepickReady =
    input.basketHitEquipped && isAutoLook && input.weatherReading !== 'pending';

  if (isLiveScenario && (input.dateChanged || input.pendingDateRepick)) {
    if (input.memberPicked && !input.userModified) {
      return {
        shouldRepick: false,
        nextPendingDateRepick: false,
        promoteMemberPicked: input.dateChanged,
        reason: null,
      };
    }
    if (input.userModified) {
      return {
        shouldRepick: false,
        nextPendingDateRepick: false,
        promoteMemberPicked: false,
        reason: null,
      };
    }
    if (isUsableLiveWeather) {
      return {
        shouldRepick: true,
        nextPendingDateRepick: false,
        promoteMemberPicked: false,
        reason: 'date',
      };
    }
    if (isBasketRepickReady) {
      return {
        shouldRepick: true,
        nextPendingDateRepick: true,
        promoteMemberPicked: false,
        reason: 'basket',
      };
    }
    return {
      shouldRepick: false,
      nextPendingDateRepick: true,
      promoteMemberPicked: false,
      reason: null,
    };
  }

  if (isBasketRepickReady) {
    return {
      shouldRepick: true,
      nextPendingDateRepick: false,
      promoteMemberPicked: false,
      reason: 'basket',
    };
  }

  return {
    shouldRepick: false,
    nextPendingDateRepick: isLiveScenario && isAutoLook && input.pendingDateRepick,
    promoteMemberPicked: false,
    reason: null,
  };
}

export function shouldRetryPendingDateWeather(
  input: ShouldRetryPendingDateWeatherInput
): boolean {
  const waitsForNewDay = input.pendingDateRepick && input.scenarioKey === 'live';
  if (!(waitsForNewDay || input.basketUnavailable) || !input.isPageVisible) {
    return false;
  }
  const interval = input.retryIntervalMs ?? DATE_REPICK_RETRY_INTERVAL_MS;
  if (!Number.isFinite(input.lastRetryAtMs) || input.lastRetryAtMs <= 0) {
    return true;
  }
  return input.nowMs - input.lastRetryAtMs >= interval;
}
