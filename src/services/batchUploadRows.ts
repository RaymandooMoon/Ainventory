import {
  WARDROBE_CATEGORY_OPTIONS,
  type WardrobeCategoryKey,
} from '../contracts/carbonDesignContract.ts';

export type BatchUploadRowStatus =
  | 'processing'
  | 'needs_review'
  | 'ready'
  | 'saving'
  | 'queued'
  | 'saved'
  | 'error';

export type BatchUploadFailureKind = 'read' | 'analysis' | 'paused' | 'save';

export interface BatchCategoryOption {
  key: WardrobeCategoryKey;
  ko: string;
  en: string;
  defaultSubcategory: string;
}

const CATEGORY_LABELS: Record<WardrobeCategoryKey, { ko: string; en: string }> = {
  top: { ko: '상의', en: 'Top' },
  bottom: { ko: '하의', en: 'Bottom' },
  outer: { ko: '아우터', en: 'Outer' },
  shoes: { ko: '신발', en: 'Shoes' },
  accessory: { ko: '액세서리', en: 'Accessory' },
};

/** Reuses the app's canonical wardrobe categories with concise KO/EN labels. */
export const BATCH_CATEGORY_OPTIONS: ReadonlyArray<BatchCategoryOption> =
  WARDROBE_CATEGORY_OPTIONS.map((opt) => ({
    key: opt.key,
    ko: CATEGORY_LABELS[opt.key].ko,
    en: CATEGORY_LABELS[opt.key].en,
    defaultSubcategory: opt.defaultSubcategory,
  }));

export const BATCH_NEEDS_REVIEW_MESSAGE = {
  ko: '사진을 읽지 못했어요. 종류를 골라 주세요.',
  en: "We couldn't read this photo. Pick a type.",
} as const;

export const BATCH_PAUSED_MESSAGE = {
  ko: '분석이 멈췄어요. 이어서 분석하거나 종류를 골라 주세요.',
  en: 'Analysis stopped. Continue it or pick a type.',
} as const;

export const BATCH_PAUSED_NO_IMAGE_MESSAGE = {
  ko: '분석이 멈췄어요. 이어서 분석해 주세요.',
  en: 'Analysis stopped. Continue it to add this photo.',
} as const;

export const BATCH_SAVE_INTERRUPTED_MESSAGE = {
  ko: '저장이 끝나기 전에 멈췄어요. 다시 등록해 주세요.',
  en: 'Saving stopped before it finished. Add it again.',
} as const;

export interface BatchUploadQueueItem {
  id: string;
  fileName: string;
  previewUrl: string;
  cutoutUrl: string;
  status: BatchUploadRowStatus;
  stageText: string;
  name: string;
  nameEdited?: boolean;
  brand: string;
  category: WardrobeCategoryKey | null;
  subcategory: string;
  colorName: string;
  colorHex: string;
  fabric: string;
  seasons: string[];
  errorMessage?: string;
  failureKind?: BatchUploadFailureKind;
}

export interface VisionGarmentAnalysis {
  name_ko?: string | null;
  name_en?: string | null;
  brand?: string | null;
  category?: string | null;
  subcategory?: string | null;
  color_name?: string | null;
  color_hex?: string | null;
  material?: string | null;
  seasons?: string[] | null;
  missing_fields?: string[];
}

export interface BatchRowCounts {
  total: number;
  readyCount: number;
  failedSaveCount: number;
  submitCount: number;
  needsReviewCount: number;
  processingCount: number;
  queuedCount: number;
  savedCount: number;
  readFailedCount: number;
}

function localized(lang: string, ko: string, en: string): string {
  return lang === 'en' ? en : ko;
}

function cleanText(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function cleanSeasons(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter(Boolean);
}

/**
 * Strictly parses a category returned by photo analysis.
 * Returns null when missing or unrecognized instead of guessing a default.
 */
export function parseVisionCategory(rawCategory?: string | null): WardrobeCategoryKey | null {
  const key = String(rawCategory ?? '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  if (key === 'top' || key === 'tops' || key === 'onepiece' || key === 'dress') {
    return 'top';
  }
  if (key === 'bottom' || key === 'bottoms') {
    return 'bottom';
  }
  if (key === 'outer' || key === 'outerwear') {
    return 'outer';
  }
  if (key === 'shoes' || key === 'footwear') {
    return 'shoes';
  }
  if (key === 'accessory' || key === 'accessories' || key === 'jewelry') {
    return 'accessory';
  }
  return null;
}

export function getBatchCategoryMeta(key: WardrobeCategoryKey): BatchCategoryOption {
  return BATCH_CATEGORY_OPTIONS.find((c) => c.key === key) || BATCH_CATEGORY_OPTIONS[0];
}

export function nextBatchCategoryInCycle(
  current: WardrobeCategoryKey | null
): WardrobeCategoryKey {
  if (!current) return BATCH_CATEGORY_OPTIONS[0].key;
  const idx = BATCH_CATEGORY_OPTIONS.findIndex((c) => c.key === current);
  return BATCH_CATEGORY_OPTIONS[(idx + 1) % BATCH_CATEGORY_OPTIONS.length].key;
}

export function createEmptyBatchRow(input: {
  id: string;
  fileName: string;
  preparingLabel: string;
}): BatchUploadQueueItem {
  return {
    id: input.id,
    fileName: input.fileName,
    previewUrl: '',
    cutoutUrl: '',
    status: 'processing',
    stageText: input.preparingLabel,
    name: '',
    brand: '',
    category: null,
    subcategory: '',
    colorName: '',
    colorHex: '',
    fabric: '',
    seasons: [],
  };
}

/**
 * Maps a vision-analysis result onto a queue row without inventing missing fields.
 * Missing or unusable analysis puts the row in 'needs_review' until the member picks a category.
 */
export function applyVisionAnalysisResult(
  item: BatchUploadQueueItem,
  input: {
    cutoutUrl: string;
    analysis: VisionGarmentAnalysis | null | undefined;
    lang: string;
  }
): BatchUploadQueueItem {
  const { cutoutUrl, analysis, lang } = input;
  const isObject = Boolean(analysis && typeof analysis === 'object' && !Array.isArray(analysis));
  const category = isObject ? parseVisionCategory(analysis?.category) : null;
  const nameKo = isObject ? cleanText(analysis?.name_ko) : '';
  const nameEn = isObject ? cleanText(analysis?.name_en) : '';
  const resolvedName = item.nameEdited
    ? item.name
    : lang === 'en'
      ? nameEn || nameKo
      : nameKo || nameEn;
  const brand = isObject ? cleanText(analysis?.brand) : '';
  const subcategory = isObject ? cleanText(analysis?.subcategory) : '';
  const colorName = isObject ? cleanText(analysis?.color_name) : '';
  const colorHex = isObject ? cleanText(analysis?.color_hex) : '';
  const fabric = isObject ? cleanText(analysis?.material) : '';
  const seasons = isObject ? cleanSeasons(analysis?.seasons) : [];

  if (!category) {
    return {
      ...item,
      cutoutUrl,
      status: 'needs_review',
      stageText: localized(lang, '확인 필요', 'Needs review'),
      name: resolvedName,
      brand,
      category: null,
      subcategory,
      colorName,
      colorHex,
      fabric,
      seasons,
      errorMessage: localized(
        lang,
        BATCH_NEEDS_REVIEW_MESSAGE.ko,
        BATCH_NEEDS_REVIEW_MESSAGE.en
      ),
      failureKind: 'analysis',
    };
  }

  return {
    ...item,
    cutoutUrl,
    status: 'ready',
    stageText: localized(lang, '준비 완료', 'Ready'),
    name: resolvedName,
    brand,
    category,
    subcategory,
    colorName,
    colorHex,
    fabric,
    seasons,
    errorMessage: undefined,
    failureKind: undefined,
  };
}

export function applyBatchRowCategorySelection(
  item: BatchUploadQueueItem,
  category: WardrobeCategoryKey,
  lang: string
): BatchUploadQueueItem {
  const categoryChanged = item.category !== category;
  const nextSubcategory = categoryChanged ? '' : item.subcategory;
  if (item.status === 'needs_review') {
    return {
      ...item,
      category,
      subcategory: nextSubcategory,
      status: 'ready',
      stageText: localized(lang, '준비 완료', 'Ready'),
      errorMessage: undefined,
      failureKind: undefined,
    };
  }
  return {
    ...item,
    category,
    subcategory: nextSubcategory,
  };
}

export function markBatchRowReadFailed(
  item: BatchUploadQueueItem,
  errorMessage: string,
  lang: string
): BatchUploadQueueItem {
  return {
    ...item,
    status: 'error',
    stageText: localized(lang, '불러오기 실패', 'Failed'),
    errorMessage,
    failureKind: 'read',
  };
}

/** Stops a running analysis without dropping the card. The member decides when to start it again. */
export function pauseBatchRow(item: BatchUploadQueueItem, lang: string): BatchUploadQueueItem {
  if (item.status !== 'processing') return item;
  const message =
    item.cutoutUrl || item.previewUrl ? BATCH_PAUSED_MESSAGE : BATCH_PAUSED_NO_IMAGE_MESSAGE;
  return {
    ...item,
    status: 'needs_review',
    stageText: localized(lang, '멈춤', 'Paused'),
    errorMessage: localized(lang, message.ko, message.en),
    failureKind: 'paused',
  };
}

/** Brings a card kept on this device back to a state that waits for the member. */
export function restoreBatchRow(item: BatchUploadQueueItem, lang: string): BatchUploadQueueItem {
  if (item.status === 'saving') {
    return markBatchRowSaveFailed(
      item,
      localized(lang, BATCH_SAVE_INTERRUPTED_MESSAGE.ko, BATCH_SAVE_INTERRUPTED_MESSAGE.en),
      lang
    );
  }
  return pauseBatchRow(item, lang);
}

export function isBatchRowPaused(item: BatchUploadQueueItem): boolean {
  return item.status === 'needs_review' && item.failureKind === 'paused';
}

export function markBatchRowSaveFailed(
  item: BatchUploadQueueItem,
  errorMessage: string,
  lang: string
): BatchUploadQueueItem {
  return {
    ...item,
    status: 'error',
    stageText: localized(lang, '저장 실패', 'Save failed'),
    errorMessage,
    failureKind: 'save',
  };
}

export function markBatchRowQueued(
  item: BatchUploadQueueItem,
  lang: string
): BatchUploadQueueItem {
  return {
    ...item,
    status: 'queued',
    stageText: localized(lang, '저장 대기', 'Waiting to save'),
    errorMessage: undefined,
    failureKind: undefined,
  };
}

export function markBatchRowSaved(
  item: BatchUploadQueueItem,
  lang: string
): BatchUploadQueueItem {
  return {
    ...item,
    status: 'saved',
    stageText: localized(lang, '등록됨', 'Saved'),
    errorMessage: undefined,
    failureKind: undefined,
  };
}

export function isOfflineQueuedGarmentResponse(res: unknown): boolean {
  if (!res || typeof res !== 'object') return false;
  const r = res as { offlineQueued?: unknown; garment?: { offlinePending?: unknown } | null };
  return r.offlineQueued === true || r.garment?.offlinePending === true;
}

export function isSavedGarmentResponse(res: unknown): boolean {
  if (!res || typeof res !== 'object') return false;
  const garment = (res as { garment?: unknown }).garment;
  if (!garment || typeof garment !== 'object' || Array.isArray(garment)) return false;
  const id = (garment as { id?: unknown }).id;
  return typeof id === 'number' && Number.isInteger(id) && id > 0;
}

export function isBatchRowSubmittable(
  item: BatchUploadQueueItem,
  savedIds?: ReadonlySet<string>,
  inFlightIds?: ReadonlySet<string>,
  queuedIds?: ReadonlySet<string>
): boolean {
  if (savedIds?.has(item.id) || inFlightIds?.has(item.id) || queuedIds?.has(item.id)) return false;
  if (item.status !== 'ready' && item.status !== 'error') return false;
  if (item.status === 'error' && item.failureKind === 'read') return false;
  if (!item.category) return false;
  return Boolean(item.cutoutUrl || item.previewUrl);
}

export function getSubmittableBatchRows(
  items: readonly BatchUploadQueueItem[],
  savedIds?: ReadonlySet<string>,
  inFlightIds?: ReadonlySet<string>,
  queuedIds?: ReadonlySet<string>
): BatchUploadQueueItem[] {
  return items.filter((item) => isBatchRowSubmittable(item, savedIds, inFlightIds, queuedIds));
}

export function getBatchRowCounts(items: readonly BatchUploadQueueItem[]): BatchRowCounts {
  let readyCount = 0;
  let failedSaveCount = 0;
  let needsReviewCount = 0;
  let processingCount = 0;
  let queuedCount = 0;
  let savedCount = 0;
  let readFailedCount = 0;

  for (const item of items) {
    if (item.status === 'processing') {
      processingCount += 1;
    } else if (item.status === 'needs_review') {
      needsReviewCount += 1;
    } else if (item.status === 'queued') {
      queuedCount += 1;
    } else if (item.status === 'saved') {
      savedCount += 1;
    } else if (item.status === 'ready' && isBatchRowSubmittable(item)) {
      readyCount += 1;
    } else if (item.status === 'error') {
      if (item.failureKind === 'read') {
        readFailedCount += 1;
      } else if (isBatchRowSubmittable(item)) {
        failedSaveCount += 1;
      }
    }
  }

  return {
    total: items.length,
    readyCount,
    failedSaveCount,
    submitCount: readyCount + failedSaveCount,
    needsReviewCount,
    processingCount,
    queuedCount,
    savedCount,
    readFailedCount,
  };
}

export function formatBatchSubmitMessage(input: {
  savedCount: number;
  savedClosetCount: number;
  savedWishlistCount: number;
  queuedCount: number;
  failedCount: number;
  usedFrozenAfterEditCount: number;
  lang: string;
}): string | null {
  const {
    savedCount,
    savedClosetCount,
    savedWishlistCount,
    queuedCount,
    failedCount,
    usedFrozenAfterEditCount,
    lang,
  } = input;
  const parts: string[] = [];

  if (savedCount > 0) {
    if (usedFrozenAfterEditCount > 0) {
      parts.push(localized(lang, BATCH_FROZEN_SAVED_NOTICE.ko, BATCH_FROZEN_SAVED_NOTICE.en));
    } else if (queuedCount > 0 || failedCount > 0) {
      parts.push(
        localized(
          lang,
          `${savedCount}벌 등록했어요.`,
          `Added ${savedCount} ${savedCount === 1 ? 'item' : 'items'}.`
        )
      );
    } else if (savedClosetCount > 0 && savedWishlistCount > 0) {
      parts.push(
        localized(
          lang,
          `${savedCount}벌을 저장했어요 (옷장 ${savedClosetCount} · 위시리스트 ${savedWishlistCount}).`,
          `Saved ${savedCount} items (${savedClosetCount} closet · ${savedWishlistCount} wishlist).`
        )
      );
    } else if (savedWishlistCount > 0) {
      parts.push(
        localized(
          lang,
          `${savedCount}벌을 위시리스트에 담았어요.`,
          `Saved ${savedCount} ${savedCount === 1 ? 'item' : 'items'} to wishlist.`
        )
      );
    } else {
      parts.push(
        localized(
          lang,
          `${savedCount}벌을 옷장에 한 번에 등록했어요.`,
          `Added ${savedCount} ${savedCount === 1 ? 'item' : 'items'} to your closet.`
        )
      );
    }
  }

  if (queuedCount > 0) {
    parts.push(
      localized(
        lang,
        `${queuedCount}벌은 인터넷에 연결되면 저장돼요.`,
        `${queuedCount} will be saved when you're back online.`
      )
    );
  }

  if (failedCount > 0) {
    if (savedCount === 0 && queuedCount === 0) {
      parts.push(
        localized(
          lang,
          '등록에 실패했어요. 다시 시도해 주세요.',
          'Could not save batch items.'
        )
      );
    } else {
      parts.push(
        localized(
          lang,
          `${failedCount}벌은 저장하지 못했어요. 다시 시도해 주세요.`,
          `${failedCount} could not be saved. Try again.`
        )
      );
    }
  }

  return parts.length > 0 ? parts.join(' ') : null;
}

export function shouldCloseBatchSheetAfterSubmit(
  items: readonly BatchUploadQueueItem[],
  failedCount: number
): boolean {
  if (failedCount > 0) return false;
  return items.every((item) => item.status === 'saved');
}

export function isBatchRowHandedOver(
  item: BatchUploadQueueItem,
  savedIds?: ReadonlySet<string>,
  queuedIds?: ReadonlySet<string>
): boolean {
  return (
    item.status === 'saved' ||
    item.status === 'queued' ||
    Boolean(savedIds?.has(item.id)) ||
    Boolean(queuedIds?.has(item.id))
  );
}

export function getRemainingBatchSlots(
  items: readonly BatchUploadQueueItem[],
  maxItems: number,
  savedIds?: ReadonlySet<string>,
  queuedIds?: ReadonlySet<string>
): number {
  const limit = Math.max(0, Math.floor(maxItems));
  let pendingCount = 0;
  for (const item of items) {
    if (!isBatchRowHandedOver(item, savedIds, queuedIds)) {
      pendingCount += 1;
    }
  }
  return Math.max(0, limit - pendingCount);
}

export function clearHandedOverBatchRows(
  items: readonly BatchUploadQueueItem[],
  options?: {
    savedIds?: ReadonlySet<string>;
    queuedIds?: ReadonlySet<string>;
    abortProcessing?: boolean;
    lang?: string;
  }
): { kept: BatchUploadQueueItem[]; clearedIds: string[] } {
  const savedIds = options?.savedIds;
  const queuedIds = options?.queuedIds;
  const abortProcessing = options?.abortProcessing === true;
  const lang = options?.lang ?? 'ko';
  const kept: BatchUploadQueueItem[] = [];
  const clearedIds: string[] = [];

  for (const item of items) {
    if (isBatchRowHandedOver(item, savedIds, queuedIds)) {
      clearedIds.push(item.id);
      continue;
    }
    if (abortProcessing && item.status === 'processing') {
      if (item.category) {
        kept.push({
          ...item,
          status: 'ready',
          stageText: localized(lang, '준비 완료', 'Ready'),
          errorMessage: undefined,
          failureKind: undefined,
        });
      } else {
        kept.push(pauseBatchRow(item, lang));
      }
      continue;
    }
    kept.push(item);
  }

  return { kept, clearedIds };
}

export const BATCH_FROZEN_SAVED_NOTICE = {
  ko: '이전 요청이 먼저 저장되어 기존 내용과 옷장으로 등록되었어요.',
  en: 'Your earlier request had already saved using the previous details and closet.',
} as const;

export interface BatchRowFrozenAttempt {
  mutationId: string;
  targetOwner: string;
  isWishlist: boolean;
  payload: Record<string, unknown>;
  payloadJson: string;
  outcome: 'in_flight' | 'unknown';
  attemptNumber: number;
}

export interface BatchRowAttemptStore {
  frozen: Map<string, BatchRowFrozenAttempt>;
  nextAttempt: Map<string, number>;
}

export type BatchRowSaveAttemptResult<TRes> =
  | {
      status: 'saved';
      res: TRes;
      savedToWishlist: boolean;
      savedTargetOwner: string;
      usedFrozenAfterEdit: boolean;
    }
  | {
      status: 'queued';
      res: TRes;
      queuedToWishlist: boolean;
      queuedTargetOwner: string;
      usedFrozenAfterEdit: boolean;
    }
  | {
      status: 'error';
      err: unknown;
      definiteRefusal: boolean;
    };

export function createBatchRowAttemptStore(): BatchRowAttemptStore {
  return {
    frozen: new Map<string, BatchRowFrozenAttempt>(),
    nextAttempt: new Map<string, number>(),
  };
}

export function buildBatchRowMutationId(itemId: string, attemptNumber = 0): string {
  const safeBase = String(itemId || '').replace(/[^A-Za-z0-9_.:-]/g, '_');
  const attempt = Math.max(0, Math.floor(Number(attemptNumber) || 0));
  const candidate =
    attempt > 0
      ? `batch_save_${(safeBase || 'item').slice(0, 100)}_a${attempt}`
      : `batch_save_${(safeBase || 'item').slice(0, 110)}`;
  return candidate.length >= 8 ? candidate : `${candidate}_000000`.slice(0, 12);
}

/**
 * Distinguishes definite server refusals (4xx that resolved without timeout/in-progress)
 * from unknown outcomes (network errors, timeouts, 5xx, 409 IDEMPOTENCY_IN_PROGRESS).
 */
export function isDefiniteClientRefusal(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    status?: unknown;
    isTimeout?: unknown;
    isBackendUnavailable?: unknown;
    code?: unknown;
    data?: { code?: unknown } | null;
  };
  if (e.isTimeout === true || e.isBackendUnavailable === true) return false;
  const status = Number(e.status);
  if (!Number.isInteger(status) || status < 400 || status >= 500 || status === 408) {
    return false;
  }
  const code = String(e.data?.code ?? e.code ?? '');
  if (status === 409 && code === 'IDEMPOTENCY_IN_PROGRESS') {
    return false;
  }
  return true;
}

/**
 * Sends a batch row save while preserving the exact frozen payload & closet on retries
 * after an unknown outcome (network drop / 5xx). If the member edited the row or changed
 * the closet after an unknown outcome, the frozen payload is probed first; a new key with
 * the edited payload is only sent after a definite 4xx refusal.
 */
export async function executeBatchRowSaveAttempt<TRes>(input: {
  itemId: string;
  editedPayload: Record<string, unknown>;
  targetOwner: string;
  isWishlist: boolean;
  store: BatchRowAttemptStore;
  send: (args: { mutationId: string; payloadJson: string }) => Promise<TRes>;
}): Promise<BatchRowSaveAttemptResult<TRes>> {
  const { itemId, editedPayload, targetOwner, isWishlist, store, send } = input;
  const editedPayloadJson = JSON.stringify(editedPayload);
  const existing = store.frozen.get(itemId);

  if (existing && existing.outcome === 'in_flight') {
    return { status: 'error', err: new Error(''), definiteRefusal: false };
  }

  if (existing && existing.outcome === 'unknown') {
    const editedAfterUnknown =
      editedPayloadJson !== existing.payloadJson ||
      targetOwner !== existing.targetOwner ||
      isWishlist !== existing.isWishlist;
    existing.outcome = 'in_flight';
    try {
      const res = await send({
        mutationId: existing.mutationId,
        payloadJson: existing.payloadJson,
      });
      if (isOfflineQueuedGarmentResponse(res)) {
        if (store.frozen.get(itemId) === existing) {
          store.frozen.delete(itemId);
        }
        return {
          status: 'queued',
          res,
          queuedToWishlist: existing.isWishlist,
          queuedTargetOwner: existing.targetOwner,
          usedFrozenAfterEdit: editedAfterUnknown,
        };
      }
      if (!isSavedGarmentResponse(res)) {
        // Keep the frozen attempt as unknown so retries reuse the same idempotency key.
        existing.outcome = 'unknown';
        return { status: 'error', err: new Error(''), definiteRefusal: false };
      }
      if (store.frozen.get(itemId) === existing) {
        store.frozen.delete(itemId);
      }
      return {
        status: 'saved',
        res,
        savedToWishlist: existing.isWishlist,
        savedTargetOwner: existing.targetOwner,
        usedFrozenAfterEdit: editedAfterUnknown,
      };
    } catch (err) {
      if (!isDefiniteClientRefusal(err)) {
        existing.outcome = 'unknown';
        return { status: 'error', err, definiteRefusal: false };
      }
      if (store.frozen.get(itemId) === existing) {
        store.nextAttempt.set(itemId, existing.attemptNumber + 1);
        store.frozen.delete(itemId);
      }
      if (!editedAfterUnknown) {
        return { status: 'error', err, definiteRefusal: true };
      }
    }
  }

  const attemptNumber = store.nextAttempt.get(itemId) ?? 0;
  const mutationId = buildBatchRowMutationId(itemId, attemptNumber);
  const frozen: BatchRowFrozenAttempt = {
    mutationId,
    targetOwner,
    isWishlist,
    payload: editedPayload,
    payloadJson: editedPayloadJson,
    outcome: 'in_flight',
    attemptNumber,
  };
  store.frozen.set(itemId, frozen);

  try {
    const res = await send({ mutationId, payloadJson: editedPayloadJson });
    if (isOfflineQueuedGarmentResponse(res)) {
      if (store.frozen.get(itemId) === frozen) {
        store.frozen.delete(itemId);
      }
      return {
        status: 'queued',
        res,
        queuedToWishlist: isWishlist,
        queuedTargetOwner: targetOwner,
        usedFrozenAfterEdit: false,
      };
    }
    if (!isSavedGarmentResponse(res)) {
      frozen.outcome = 'unknown';
      return { status: 'error', err: new Error(''), definiteRefusal: false };
    }
    if (store.frozen.get(itemId) === frozen) {
      store.frozen.delete(itemId);
    }
    return {
      status: 'saved',
      res,
      savedToWishlist: isWishlist,
      savedTargetOwner: targetOwner,
      usedFrozenAfterEdit: false,
    };
  } catch (err) {
    if (isDefiniteClientRefusal(err)) {
      if (store.frozen.get(itemId) === frozen) {
        store.nextAttempt.set(itemId, attemptNumber + 1);
        store.frozen.delete(itemId);
      }
      return { status: 'error', err, definiteRefusal: true };
    }
    frozen.outcome = 'unknown';
    return { status: 'error', err, definiteRefusal: false };
  }
}

/**
 * Builds the POST /garments body for a submittable row.
 * Returns null if category or image is missing. Missing colour/material/season are sent empty
 * (empty string / empty array) so the server does not substitute defaults like '블랙' or ['봄', '가을'].
 */
export function buildBatchGarmentPayload(input: {
  item: BatchUploadQueueItem;
  targetOwner: string;
  isWishlist: boolean;
  lang: string;
}): Record<string, unknown> | null {
  const { item, targetOwner, isWishlist, lang } = input;
  const imageData = item.cutoutUrl || item.previewUrl;
  if (!item.category || !imageData) return null;

  const catMeta = getBatchCategoryMeta(item.category);
  const colorName = item.colorName.trim();
  const colorHex = item.colorHex.trim();
  const fabric = item.fabric.trim();
  const subcategory = item.subcategory.trim();
  const seasons = cleanSeasons(item.seasons);
  const fallbackName = [colorName, lang === 'en' ? catMeta.en : catMeta.ko]
    .filter(Boolean)
    .join(' ');
  const resolvedName = item.name.trim() || fallbackName;

  return {
    closet_owner: targetOwner,
    name: resolvedName,
    brand: item.brand.trim(),
    category: item.category,
    ...(subcategory ? { subcategory } : {}),
    fabric,
    color_name: colorName,
    color_hex: colorHex,
    seasons,
    image_data: imageData,
    custom_texture: true,
    uploadSource: 'batch_existing_photo',
    ...(isWishlist ? { wishlist_priority: 'medium' } : {}),
  };
}
