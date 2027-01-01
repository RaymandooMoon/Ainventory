export const MAX_TIMEOUT_MS = 2_147_483_647;
export const SNAPSHOT_REFRESH_MIN_INTERVAL_MS = 10_000;
export const SNAPSHOT_REFRESH_BUFFER_MS = 50;
export const SNAPSHOT_REFRESH_MAX_RETRIES = 2;
export const SNAPSHOT_REFRESH_RETRY_INTERVAL_MS = 30_000;

export type SnapshotLoadStatus =
  | 'ok'
  | 'failed'
  | 'skipped_in_flight'
  | 'skipped_busy'
  | 'cancelled';

export interface QuotaRefreshSources {
  expiresAt?: string | null;
  vtonResetAtIso?: string | null;
  vtonUsed?: number;
  visionResetAtIso?: string | null;
  visionUsed?: number;
}

export function parseIsoTimestampMs(raw: unknown): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Returns the earliest upcoming boundary timestamp (ms) that has not yet been
 * refreshed. Expired timestamps (`<= nowMs`) are ignored so an unchanged server
 * response can never trigger an infinite refresh loop.
 */
export function resolveNextRefreshTargetMs(
  sources: QuotaRefreshSources,
  nowMs: number,
  attemptedTargets: ReadonlySet<number>
): number | null {
  if (!Number.isFinite(nowMs)) return null;
  const candidates: Array<number | null> = [
    parseIsoTimestampMs(sources.expiresAt),
    Number(sources.vtonUsed) > 0 ? parseIsoTimestampMs(sources.vtonResetAtIso) : null,
    Number(sources.visionUsed) > 0 ? parseIsoTimestampMs(sources.visionResetAtIso) : null,
  ];
  let earliest: number | null = null;
  for (const ms of candidates) {
    if (ms === null || ms <= nowMs || attemptedTargets.has(ms)) continue;
    if (earliest === null || ms < earliest) {
      earliest = ms;
    }
  }
  return earliest;
}

/**
 * Clamps a timer delay into [1, MAX_TIMEOUT_MS] so setTimeout never overflows
 * its 32-bit signed integer limit (~24.8 days).
 */
export function computeSafeTimeoutDelayMs(remainingMs: number): number {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 1;
  return Math.min(MAX_TIMEOUT_MS, Math.max(1, Math.ceil(remainingMs)));
}

/**
 * Computes the next setTimeout plan for refreshing a snapshot at `targetMs`.
 * Defers safely when more time remains (including delays past 24.8 days) or
 * when the minimum interval since the previous fetch has not yet passed.
 */
export function planSnapshotRefreshTimer(params: {
  targetMs: number;
  nowMs: number;
  lastFetchAtMs: number;
  minIntervalMs?: number;
  bufferMs?: number;
}): { action: 'wait'; delayMs: number } | { action: 'refresh'; delayMs: 0 } {
  const {
    targetMs,
    nowMs,
    lastFetchAtMs,
    minIntervalMs = SNAPSHOT_REFRESH_MIN_INTERVAL_MS,
    bufferMs = SNAPSHOT_REFRESH_BUFFER_MS,
  } = params;
  const fireAtMs = targetMs + bufferMs;
  const remainingUntilTarget = fireAtMs - nowMs;
  if (remainingUntilTarget > 0) {
    return { action: 'wait', delayMs: computeSafeTimeoutDelayMs(remainingUntilTarget) };
  }
  const remainingCooldown = lastFetchAtMs > 0 ? lastFetchAtMs + minIntervalMs - nowMs : 0;
  if (remainingCooldown > 0) {
    return { action: 'wait', delayMs: computeSafeTimeoutDelayMs(remainingCooldown) };
  }
  return { action: 'refresh', delayMs: 0 };
}

/**
 * Returns true when an automatic return-to-screen refresh should be skipped
 * because another fetch started within `minIntervalMs`.
 */
export function shouldThrottleSnapshotRefresh(
  nowMs: number,
  lastFetchAtMs: number,
  minIntervalMs: number = SNAPSHOT_REFRESH_MIN_INTERVAL_MS
): boolean {
  if (!Number.isFinite(nowMs) || !Number.isFinite(lastFetchAtMs) || lastFetchAtMs <= 0) {
    return false;
  }
  return nowMs - lastFetchAtMs < minIntervalMs;
}

/**
 * Returns the bounded retry delay (>= 30s) when fewer than `maxRetries` retries
 * have been used, or null once retries are exhausted.
 */
export function resolveSnapshotRefreshRetryDelayMs(
  retriesUsed: number,
  maxRetries: number = SNAPSHOT_REFRESH_MAX_RETRIES,
  retryIntervalMs: number = SNAPSHOT_REFRESH_RETRY_INTERVAL_MS
): number | null {
  if (!Number.isFinite(retriesUsed) || retriesUsed < 0) return null;
  if (retriesUsed >= maxRetries) return null;
  return Math.max(SNAPSHOT_REFRESH_RETRY_INTERVAL_MS, retryIntervalMs);
}

/**
 * Decides whether a boundary target should be marked attempted, retried after a
 * bounded backoff, or left untouched after cancellation.
 */
export function resolveBoundaryRefreshFollowUp(params: {
  status: SnapshotLoadStatus;
  retriesUsed: number;
  maxRetries?: number;
  retryIntervalMs?: number;
}): {
  markAttempted: boolean;
  nextRetriesUsed: number;
  retryDelayMs: number | null;
} {
  const {
    status,
    retriesUsed,
    maxRetries = SNAPSHOT_REFRESH_MAX_RETRIES,
    retryIntervalMs = SNAPSHOT_REFRESH_RETRY_INTERVAL_MS,
  } = params;
  if (status === 'ok') {
    return { markAttempted: true, nextRetriesUsed: 0, retryDelayMs: null };
  }
  if (status === 'cancelled') {
    return { markAttempted: false, nextRetriesUsed: retriesUsed, retryDelayMs: null };
  }
  const retryDelayMs = resolveSnapshotRefreshRetryDelayMs(
    retriesUsed,
    maxRetries,
    retryIntervalMs
  );
  if (retryDelayMs === null) {
    return { markAttempted: true, nextRetriesUsed: retriesUsed, retryDelayMs: null };
  }
  return {
    markAttempted: false,
    nextRetriesUsed: retriesUsed + 1,
    retryDelayMs,
  };
}
