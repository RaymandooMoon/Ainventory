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
  | 'skipped_throttled'
  | 'cancelled';

export interface QuotaRefreshSources {
  expiresAt?: string | null;
  vtonResetAtIso?: string | null;
  vtonUsed?: number;
  visionResetAtIso?: string | null;
  visionUsed?: number;
}

export interface QuotaRefreshFetchContext {
  isCurrent: () => boolean;
  startedAtMs: number;
}

export interface QuotaRefreshCoordinatorOptions<TTimer = ReturnType<typeof setTimeout>> {
  now?: () => number;
  setTimeoutFn?: (fn: () => void, delayMs: number) => TTimer;
  clearTimeoutFn?: (id: TTimer) => void;
  fetchSnapshot: (ctx: QuotaRefreshFetchContext) => Promise<SnapshotLoadStatus>;
  onLoadingChange?: (loading: boolean) => void;
  minIntervalMs?: number;
  bufferMs?: number;
  maxRetries?: number;
  retryIntervalMs?: number;
}

export interface QuotaRefreshCoordinator {
  open: (options?: { fetchNow?: boolean }) => Promise<SnapshotLoadStatus>;
  close: () => void;
  setSources: (sources: QuotaRefreshSources) => void;
  setBusy: (busy: boolean) => void;
  requestRefresh: (options?: {
    force?: boolean;
    allowWhileBusy?: boolean;
  }) => Promise<SnapshotLoadStatus>;
  requestReturnRefresh: () => Promise<SnapshotLoadStatus>;
  hasPendingTimer: () => boolean;
  isInFlight: () => boolean;
  getLastFullSuccessStartedAtMs: () => number;
  getPendingDueBoundaryMs: () => number | null;
  getRetriesUsed: () => number;
}

export function parseIsoTimestampMs(raw: unknown): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function extractBoundaryTimestamps(sources: QuotaRefreshSources): number[] {
  const rawCandidates: Array<number | null> = [
    parseIsoTimestampMs(sources.expiresAt),
    Number(sources.vtonUsed) > 0 ? parseIsoTimestampMs(sources.vtonResetAtIso) : null,
    Number(sources.visionUsed) > 0 ? parseIsoTimestampMs(sources.visionResetAtIso) : null,
  ];
  const unique = new Set<number>();
  for (const ms of rawCandidates) {
    if (ms !== null) unique.add(ms);
  }
  return Array.from(unique).sort((a, b) => a - b);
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
 * Returns true when an automatic refresh should be skipped because another
 * fetch started within `minIntervalMs`.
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
 * Single state coordinator for Pro quota and billing status refreshes.
 * Core rule: if any passed boundary is newer than the start timestamp of the
 * last fetch where both endpoints succeeded, a refresh is needed.
 */
export function createQuotaRefreshCoordinator<TTimer = ReturnType<typeof setTimeout>>(
  options: QuotaRefreshCoordinatorOptions<TTimer>
): QuotaRefreshCoordinator {
  const now = options.now ?? (() => Date.now());
  const setTimeoutFn =
    options.setTimeoutFn ??
    ((fn: () => void, delayMs: number) => setTimeout(fn, delayMs) as unknown as TTimer);
  const clearTimeoutFn =
    options.clearTimeoutFn ??
    ((id: TTimer) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>));
  const minIntervalMs = options.minIntervalMs ?? SNAPSHOT_REFRESH_MIN_INTERVAL_MS;
  const bufferMs = options.bufferMs ?? SNAPSHOT_REFRESH_BUFFER_MS;
  const maxRetries = Math.max(0, options.maxRetries ?? SNAPSHOT_REFRESH_MAX_RETRIES);
  const retryIntervalMs = Math.max(
    SNAPSHOT_REFRESH_RETRY_INTERVAL_MS,
    options.retryIntervalMs ?? SNAPSHOT_REFRESH_RETRY_INTERVAL_MS
  );

  let isOpen = false;
  let busy = false;
  let inFlight = false;
  let activeSeq = 0;
  let sources: QuotaRefreshSources = {};
  let lastFullSuccessStartedAtMs = 0;
  let lastFetchStartedAtMs = 0;
  let pendingDueBoundaryMs: number | null = null;
  let retryBoundaryMs: number | null = null;
  let retriesUsed = 0;
  let nextRetryAtMs: number | null = null;
  let retryExhausted = false;
  let timerId: TTimer | null = null;

  const clearTimer = () => {
    if (timerId !== null) {
      clearTimeoutFn(timerId);
      timerId = null;
    }
  };

  const resetRetryState = () => {
    retryBoundaryMs = null;
    retriesUsed = 0;
    nextRetryAtMs = null;
    retryExhausted = false;
  };

  const syncBoundaries = (nowMs: number) => {
    if (!Number.isFinite(nowMs)) return;
    const boundaries = extractBoundaryTimestamps(sources);
    let latestDueFromSources: number | null = null;
    for (const ms of boundaries) {
      if (ms <= nowMs) {
        latestDueFromSources = ms;
      } else {
        break;
      }
    }

    if (pendingDueBoundaryMs !== null && pendingDueBoundaryMs <= lastFullSuccessStartedAtMs) {
      pendingDueBoundaryMs = null;
    }
    if (latestDueFromSources !== null && latestDueFromSources > lastFullSuccessStartedAtMs) {
      pendingDueBoundaryMs =
        pendingDueBoundaryMs === null
          ? latestDueFromSources
          : Math.max(pendingDueBoundaryMs, latestDueFromSources);
    }

    if (pendingDueBoundaryMs === null) {
      resetRetryState();
      return;
    }
    if (retryBoundaryMs !== pendingDueBoundaryMs) {
      retryBoundaryMs = pendingDueBoundaryMs;
      retriesUsed = 0;
      nextRetryAtMs = null;
      retryExhausted = false;
    }
  };

  const findNextFutureBoundaryMs = (nowMs: number): number | null => {
    if (!Number.isFinite(nowMs)) return null;
    const boundaries = extractBoundaryTimestamps(sources);
    for (const ms of boundaries) {
      if (ms > nowMs && ms > lastFullSuccessStartedAtMs) {
        return ms;
      }
    }
    return null;
  };

  const scheduleWakeAt = (targetAtMs: number, nowMs: number) => {
    const delayMs = computeSafeTimeoutDelayMs(targetAtMs - nowMs);
    timerId = setTimeoutFn(() => {
      timerId = null;
      plan();
    }, delayMs);
  };

  const recordNonSuccess = (nowMs: number) => {
    syncBoundaries(nowMs);
    if (pendingDueBoundaryMs === null) return;
    if (retriesUsed < maxRetries) {
      retriesUsed += 1;
      nextRetryAtMs = nowMs + retryIntervalMs;
      retryExhausted = false;
      return;
    }
    nextRetryAtMs = null;
    retryExhausted = true;
  };

  const startFetch = (): Promise<SnapshotLoadStatus> => {
    const startedAtMs = now();
    syncBoundaries(startedAtMs);
    const reqSeq = ++activeSeq;
    lastFetchStartedAtMs = startedAtMs;
    inFlight = true;
    clearTimer();
    options.onLoadingChange?.(true);

    const run = async (): Promise<SnapshotLoadStatus> => {
      let status: SnapshotLoadStatus = 'failed';
      try {
        status = await options.fetchSnapshot({
          isCurrent: () => isOpen && reqSeq === activeSeq,
          startedAtMs,
        });
      } catch {
        status = 'failed';
      }
      if (!isOpen || reqSeq !== activeSeq) {
        return 'cancelled';
      }
      inFlight = false;
      options.onLoadingChange?.(false);
      if (status === 'ok') {
        lastFullSuccessStartedAtMs = Math.max(lastFullSuccessStartedAtMs, startedAtMs);
        syncBoundaries(now());
      } else {
        recordNonSuccess(now());
      }
      plan();
      return status;
    };

    return run();
  };

  const plan = () => {
    clearTimer();
    if (!isOpen || busy || inFlight) return;
    const nowMs = now();
    syncBoundaries(nowMs);
    const nextFutureMs = findNextFutureBoundaryMs(nowMs);
    const nextFutureFireAtMs = nextFutureMs !== null ? nextFutureMs + bufferMs : null;

    if (pendingDueBoundaryMs !== null && !retryExhausted) {
      const cooldownUntilMs =
        lastFetchStartedAtMs > 0 ? lastFetchStartedAtMs + minIntervalMs : 0;
      const waitUntilMs = Math.max(nextRetryAtMs ?? 0, cooldownUntilMs);
      if (waitUntilMs > nowMs) {
        const wakeAtMs =
          nextFutureFireAtMs !== null
            ? Math.min(waitUntilMs, nextFutureFireAtMs)
            : waitUntilMs;
        scheduleWakeAt(wakeAtMs, nowMs);
        return;
      }
      void startFetch();
      return;
    }

    if (nextFutureFireAtMs !== null) {
      scheduleWakeAt(nextFutureFireAtMs, nowMs);
    }
  };

  const requestRefresh = (
    reqOptions: { force?: boolean; allowWhileBusy?: boolean } = {}
  ): Promise<SnapshotLoadStatus> => {
    const { force = true, allowWhileBusy = false } = reqOptions;
    if (!isOpen) return Promise.resolve('cancelled');
    if (busy && !allowWhileBusy) return Promise.resolve('skipped_busy');
    if (inFlight && !force) return Promise.resolve('skipped_in_flight');
    if (!force && shouldThrottleSnapshotRefresh(now(), lastFetchStartedAtMs, minIntervalMs)) {
      return Promise.resolve('skipped_throttled');
    }
    return startFetch();
  };

  return {
    open(openOptions: { fetchNow?: boolean } = {}) {
      const { fetchNow = true } = openOptions;
      if (isOpen) {
        plan();
        return Promise.resolve('skipped_in_flight');
      }
      isOpen = true;
      busy = false;
      inFlight = false;
      activeSeq += 1;
      lastFullSuccessStartedAtMs = 0;
      lastFetchStartedAtMs = 0;
      pendingDueBoundaryMs = null;
      resetRetryState();
      clearTimer();
      if (fetchNow) {
        return startFetch();
      }
      plan();
      return Promise.resolve('ok');
    },
    close() {
      const wasInFlight = inFlight;
      isOpen = false;
      inFlight = false;
      activeSeq += 1;
      clearTimer();
      if (wasInFlight) {
        options.onLoadingChange?.(false);
      }
    },
    setSources(nextSources: QuotaRefreshSources) {
      sources = { ...nextSources };
      plan();
    },
    setBusy(nextBusy: boolean) {
      const flag = Boolean(nextBusy);
      if (busy === flag) return;
      busy = flag;
      plan();
    },
    requestRefresh,
    requestReturnRefresh() {
      return requestRefresh({ force: false, allowWhileBusy: false });
    },
    hasPendingTimer: () => timerId !== null,
    isInFlight: () => inFlight,
    getLastFullSuccessStartedAtMs: () => lastFullSuccessStartedAtMs,
    getPendingDueBoundaryMs: () => pendingDueBoundaryMs,
    getRetriesUsed: () => retriesUsed,
  };
}
