import type { SyncStateSnapshot } from '../utils/offlineSync.ts';
import {
  isDefiniteClientRefusal,
  isOfflineQueuedGarmentResponse,
  isSavedGarmentResponse,
} from './batchUploadRows.ts';
import { getCurrentDeviceMemberId } from './deviceOwner.ts';

export type GapWishlistSaveStatus = 'saved' | 'queued' | 'failed';

export type GapQueueSyncOutcome = 'none' | 'pending' | 'verify';

export interface GapWishlistAttempt {
  mutationId: string;
  scopeKey: string;
  payloadJson: string;
  status: 'in_flight' | 'unknown' | 'queued';
}

export interface GapWishlistAccountState {
  scopeKey: string;
  memberId: string;
  epoch: number;
  attempts: Map<string, GapWishlistAttempt>;
  queuedKeys: Record<string, boolean>;
  savedKeys: Record<string, boolean>;
  probingKeys: Set<string>;
}

export function createGapWishlistAttemptStore(): Map<string, GapWishlistAttempt> {
  return new Map<string, GapWishlistAttempt>();
}

function createGapWishlistAccountState(
  scopeKey: string,
  epoch: number,
  memberId: string = getCurrentDeviceMemberId()
): GapWishlistAccountState {
  return {
    scopeKey,
    memberId,
    epoch,
    attempts: createGapWishlistAttemptStore(),
    queuedKeys: {},
    savedKeys: {},
    probingKeys: new Set<string>(),
  };
}

export interface GapWishlistStateUpdate {
  scopeKey: string;
  memberId: string;
  epoch: number;
  key: string;
  outcome: GapWishlistSaveStatus;
  error?: unknown;
  savedKeys: Record<string, boolean>;
  queuedKeys: Record<string, boolean>;
}

export type GapWishlistStateListener = (update: GapWishlistStateUpdate) => void;

const stateListeners = new Set<GapWishlistStateListener>();

export function subscribeGapWishlistState(
  listener: GapWishlistStateListener
): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

function notifyGapWishlistStateListeners(update: GapWishlistStateUpdate): void {
  for (const listener of stateListeners) {
    try {
      listener(update);
    } catch {
      // Keep notifying other mounted views even if one listener fails.
    }
  }
}

let currentAccountState: GapWishlistAccountState = createGapWishlistAccountState('', 0);

/**
 * Returns the active in-memory state for the given account scope without clearing it.
 */
export function getGapWishlistAccountState(
  scopeKey: string,
  memberId: string = getCurrentDeviceMemberId()
): GapWishlistAccountState {
  if (
    currentAccountState.scopeKey === scopeKey &&
    currentAccountState.memberId === memberId
  ) {
    return currentAccountState;
  }
  return createGapWishlistAccountState(scopeKey, -1, memberId);
}

/**
 * Keeps attempts, queued keys, and saved keys in memory across Stats tab remounts
 * for the same account, and clears them immediately when the account changes.
 */
export function syncGapWishlistAccountScope(
  scopeKey: string,
  memberId: string = getCurrentDeviceMemberId()
): GapWishlistAccountState {
  if (
    currentAccountState.scopeKey !== scopeKey ||
    currentAccountState.memberId !== memberId
  ) {
    currentAccountState = createGapWishlistAccountState(
      scopeKey,
      currentAccountState.epoch + 1,
      memberId
    );
  }
  return currentAccountState;
}

export function clearGapWishlistAccountState(): void {
  currentAccountState = createGapWishlistAccountState('', currentAccountState.epoch + 1);
}

/**
 * Classifies a POST /garments response for gap wishlist picks.
 * Only a garment with a positive integer id counts as saved.
 */
export function classifyGapWishlistSaveResponse(res: unknown): GapWishlistSaveStatus {
  if (isOfflineQueuedGarmentResponse(res)) return 'queued';
  if (isSavedGarmentResponse(res)) return 'saved';
  return 'failed';
}

/**
 * Reuses the frozen mutation id and payload for retries within the same account
 * scope so a lost server response or offline replay cannot create duplicates.
 */
export function getOrCreateGapWishlistAttempt(input: {
  store: Map<string, GapWishlistAttempt>;
  gapKey: string;
  scopeKey: string;
  payloadJson: string;
  createMutationId: () => string;
}): GapWishlistAttempt {
  const { store, gapKey, scopeKey, payloadJson, createMutationId } = input;
  const existing = store.get(gapKey);
  if (existing && existing.scopeKey === scopeKey) {
    return existing;
  }
  const next: GapWishlistAttempt = {
    mutationId: createMutationId(),
    scopeKey,
    payloadJson,
    status: 'in_flight',
  };
  store.set(gapKey, next);
  return next;
}

export function markGapWishlistAttemptStatus(
  store: Map<string, GapWishlistAttempt>,
  gapKey: string,
  status: 'queued' | 'unknown'
): void {
  const existing = store.get(gapKey);
  if (existing) {
    existing.status = status;
  }
}

/**
 * Decides only whether queued gap wishlist saves should be probed individually
 * after an online sync round finishes. Never concludes saved or rejected from
 * queue-wide counts because unrelated queue entries can succeed or fail.
 */
export function resolveGapQueueSyncOutcome(
  state: SyncStateSnapshot | null | undefined,
  queuedKeys: readonly string[]
): GapQueueSyncOutcome {
  if (!state || !state.isOnline || queuedKeys.length === 0) return 'none';
  if (Number(state.queuedCount) > 0) return 'pending';
  return 'verify';
}

/**
 * Probes each waiting gap wishlist key with its saved idempotency key and payload.
 * Runs only while online, never probes the same key concurrently, checks the active
 * device member before every probe, and stops cleanly if the account changes mid-loop.
 */
export async function probeQueuedGapWishlistKeys(input: {
  scopeKey: string;
  isOnline: () => boolean;
  send: (attempt: GapWishlistAttempt) => Promise<unknown>;
  onUpdate?: (snapshot: {
    key: string;
    outcome: GapWishlistSaveStatus;
    error?: unknown;
    savedKeys: Record<string, boolean>;
    queuedKeys: Record<string, boolean>;
  }) => void;
}): Promise<Array<{ key: string; outcome: GapWishlistSaveStatus }>> {
  const { scopeKey, isOnline, send, onUpdate } = input;
  const activeMemberId = getCurrentDeviceMemberId();
  if (
    currentAccountState.scopeKey !== scopeKey ||
    currentAccountState.memberId !== activeMemberId
  ) {
    return [];
  }
  const state = currentAccountState;
  const keys = Object.keys(state.queuedKeys).filter((k) => state.queuedKeys[k]);
  const results: Array<{ key: string; outcome: GapWishlistSaveStatus }> = [];

  for (const key of keys) {
    if (
      !isOnline() ||
      currentAccountState !== state ||
      getCurrentDeviceMemberId() !== state.memberId
    ) {
      break;
    }
    if (!state.queuedKeys[key] || state.savedKeys[key] || state.probingKeys.has(key)) {
      continue;
    }
    const attempt = state.attempts.get(key);
    if (!attempt || attempt.scopeKey !== scopeKey) continue;

    state.probingKeys.add(key);
    try {
      const res = await send(attempt);
      if (
        currentAccountState !== state ||
        getCurrentDeviceMemberId() !== state.memberId
      ) {
        break;
      }
      const outcome = classifyGapWishlistSaveResponse(res);
      if (outcome === 'saved') {
        state.attempts.delete(key);
        const nextQueued = { ...state.queuedKeys };
        delete nextQueued[key];
        state.queuedKeys = nextQueued;
        state.savedKeys = { ...state.savedKeys, [key]: true };
      } else if (outcome === 'queued') {
        markGapWishlistAttemptStatus(state.attempts, key, 'queued');
      } else {
        markGapWishlistAttemptStatus(state.attempts, key, 'unknown');
        const nextQueued = { ...state.queuedKeys };
        delete nextQueued[key];
        state.queuedKeys = nextQueued;
      }
      results.push({ key, outcome });
      const snapshot = {
        key,
        outcome,
        savedKeys: { ...state.savedKeys },
        queuedKeys: { ...state.queuedKeys },
      };
      onUpdate?.(snapshot);
      notifyGapWishlistStateListeners({
        scopeKey: state.scopeKey,
        memberId: state.memberId,
        epoch: state.epoch,
        ...snapshot,
      });
    } catch (err) {
      if (
        currentAccountState !== state ||
        getCurrentDeviceMemberId() !== state.memberId
      ) {
        break;
      }
      if (isDefiniteClientRefusal(err)) {
        state.attempts.delete(key);
      } else {
        markGapWishlistAttemptStatus(state.attempts, key, 'unknown');
      }
      const nextQueued = { ...state.queuedKeys };
      delete nextQueued[key];
      state.queuedKeys = nextQueued;
      results.push({ key, outcome: 'failed' });
      const snapshot = {
        key,
        outcome: 'failed' as const,
        error: err,
        savedKeys: { ...state.savedKeys },
        queuedKeys: { ...state.queuedKeys },
      };
      onUpdate?.(snapshot);
      notifyGapWishlistStateListeners({
        scopeKey: state.scopeKey,
        memberId: state.memberId,
        epoch: state.epoch,
        ...snapshot,
      });
    } finally {
      state.probingKeys.delete(key);
    }
  }

  return results;
}

export function shouldNavigateAfterGapSave(input: {
  result: GapWishlistSaveStatus | undefined;
  mounted: boolean;
  startEpoch: number;
  currentEpoch: number;
  openedKey: string | null;
  currentKey: string | null;
  startSheetSession: number;
  currentSheetSession: number;
}): boolean {
  return (
    input.result === 'saved' &&
    input.mounted &&
    input.startEpoch === input.currentEpoch &&
    input.openedKey !== null &&
    input.currentKey === input.openedKey &&
    input.startSheetSession === input.currentSheetSession
  );
}
