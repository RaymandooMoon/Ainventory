import type { SyncStateSnapshot } from '../utils/offlineSync.ts';
import {
  isOfflineQueuedGarmentResponse,
  isSavedGarmentResponse,
} from './batchUploadRows.ts';

export type GapWishlistSaveStatus = 'saved' | 'queued' | 'failed';

export type GapQueueSyncOutcome = 'none' | 'pending' | 'saved' | 'rejected' | 'mixed';

export interface GapWishlistAttempt {
  mutationId: string;
  scopeKey: string;
  payloadJson: string;
  status: 'in_flight' | 'unknown' | 'queued';
}

export function createGapWishlistAttemptStore(): Map<string, GapWishlistAttempt> {
  return new Map<string, GapWishlistAttempt>();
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
 * Interprets a SyncStateSnapshot emitted by subscribeOfflineSync() for queued
 * gap wishlist saves. Mixed flushes return 'mixed' so callers can probe each
 * key with its saved idempotency key.
 */
export function resolveGapQueueSyncOutcome(
  state: SyncStateSnapshot | null | undefined,
  queuedKeys: readonly string[]
): GapQueueSyncOutcome {
  if (!state || queuedKeys.length === 0) return 'none';
  const flushed = Number(state.flushed) || 0;
  const deadLettered = Number(state.deadLettered) || 0;
  if (flushed <= 0 && deadLettered <= 0) return 'none';
  if (Number(state.queuedCount) > 0) return 'pending';
  if (flushed > 0 && deadLettered > 0) return 'mixed';
  return flushed > 0 ? 'saved' : 'rejected';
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
