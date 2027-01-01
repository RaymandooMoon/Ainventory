/**
 * Keeps unsaved batch upload cards on this device, one record per card, in the same IndexedDB store
 * as the single-add draft. Sign-out and account deletion empty that store through clearAllGarmentDrafts.
 * Nothing here leaves the device.
 */

import type { BatchRowFrozenAttempt, BatchUploadQueueItem } from './batchUploadRows.ts';
import { getCurrentDeviceMemberId, GUEST_DEVICE_OWNER_ID } from './deviceOwner.ts';
import { GARMENT_DRAFT_STORE, openGarmentDraftDb } from './garmentDraftStore.ts';

/** Longer than the single-add draft: cards left by the 24 hour analysis limit must outlive that limit. */
export const BATCH_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface BatchUploadDraftRow {
  item: BatchUploadQueueItem;
  /** The picked photo, only until a preview has been made from it. */
  file?: File;
  /** Save request with an unknown answer. The same key and body must be sent again after a reload. */
  frozenAttempt?: BatchRowFrozenAttempt;
  nextAttempt?: number;
}

interface StoredBatchDraftRow extends BatchUploadDraftRow {
  scopeKey: string;
  ownerId: string;
  updatedAt: number;
}

function keyPrefix(ownerId: string): string {
  return `batch:${ownerId}:`;
}

// One after another, so a remove can never be overtaken by an earlier save of the same card.
let lastTask: Promise<unknown> = Promise.resolve();

function runInOrder<T>(
  ownerId: string,
  mode: IDBTransactionMode,
  fallback: T,
  work: (store: IDBObjectStore, finish: (value: T) => void) => void
): Promise<T> {
  const task = lastTask.then(async () => {
    const isOwnerActive = () =>
      ownerId !== GUEST_DEVICE_OWNER_ID && getCurrentDeviceMemberId() === ownerId;
    if (!isOwnerActive()) return fallback;
    const db = await openGarmentDraftDb();
    if (!db) return fallback;
    return new Promise<T>((resolve) => {
      let result = fallback;
      const done = () => {
        db.close();
        resolve(result);
      };
      try {
        // The member may have signed out while the database was opening.
        if (!isOwnerActive()) {
          done();
          return;
        }
        const transaction = db.transaction(GARMENT_DRAFT_STORE, mode);
        transaction.oncomplete = done;
        transaction.onerror = done;
        transaction.onabort = done;
        work(transaction.objectStore(GARMENT_DRAFT_STORE), (value) => {
          result = value;
        });
      } catch {
        done();
      }
    });
  });
  lastTask = task.catch(() => undefined);
  return task;
}

export function saveBatchDraftRow(ownerId: string, row: BatchUploadDraftRow): Promise<void> {
  const record: StoredBatchDraftRow = {
    ...row,
    scopeKey: `${keyPrefix(ownerId)}${row.item.id}`,
    ownerId,
    updatedAt: Date.now(),
  };
  return runInOrder<void>(ownerId, 'readwrite', undefined, (store) => {
    store.put(record);
  });
}

export function removeBatchDraftRow(ownerId: string, itemId: string): Promise<void> {
  return runInOrder<void>(ownerId, 'readwrite', undefined, (store) => {
    store.delete(`${keyPrefix(ownerId)}${itemId}`);
  });
}

/** Cards of this member in the order they were picked. Expired ones are removed. */
export function loadBatchDraftRows(
  ownerId: string,
  nowMs: number = Date.now()
): Promise<BatchUploadDraftRow[]> {
  return runInOrder<BatchUploadDraftRow[]>(ownerId, 'readwrite', [], (store, finish) => {
    const request = store.getAll();
    request.onsuccess = () => {
      const kept: BatchUploadDraftRow[] = [];
      for (const row of request.result as StoredBatchDraftRow[]) {
        if (!row.scopeKey.startsWith(keyPrefix(ownerId)) || row.ownerId !== ownerId) continue;
        if (!row.item || nowMs - row.updatedAt > BATCH_DRAFT_TTL_MS) {
          store.delete(row.scopeKey);
        } else {
          kept.push(row);
        }
      }
      finish(kept);
    };
  });
}
