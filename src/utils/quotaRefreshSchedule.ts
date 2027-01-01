export const MAX_TIMEOUT_MS = 2_147_483_647;
export const SNAPSHOT_REFRESH_MIN_INTERVAL_MS = 10_000;
export const SNAPSHOT_REFRESH_BUFFER_MS = 50;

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
