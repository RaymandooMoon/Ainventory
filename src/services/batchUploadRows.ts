import {
  WARDROBE_CATEGORY_OPTIONS,
  type WardrobeCategoryKey,
} from '../contracts/carbonDesignContract.ts';

export type BatchUploadRowStatus =
  | 'processing'
  | 'needs_review'
  | 'ready'
  | 'saving'
  | 'saved'
  | 'error';

export type BatchUploadFailureKind = 'read' | 'analysis' | 'save';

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

export interface BatchUploadQueueItem {
  id: string;
  fileName: string;
  previewUrl: string;
  cutoutUrl: string;
  status: BatchUploadRowStatus;
  stageText: string;
  name: string;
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
  name_ko?: string;
  name_en?: string;
  brand?: string;
  category?: string;
  subcategory?: string;
  color_name?: string;
  color_hex?: string;
  material?: string;
  seasons?: string[];
}

export interface BatchRowCounts {
  total: number;
  readyCount: number;
  failedSaveCount: number;
  submitCount: number;
  needsReviewCount: number;
  processingCount: number;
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
  const resolvedName = lang === 'en' ? nameEn || nameKo : nameKo || nameEn;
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

export function isBatchRowSubmittable(
  item: BatchUploadQueueItem,
  savedIds?: ReadonlySet<string>,
  inFlightIds?: ReadonlySet<string>
): boolean {
  if (savedIds?.has(item.id) || inFlightIds?.has(item.id)) return false;
  if (item.status !== 'ready' && item.status !== 'error') return false;
  if (item.status === 'error' && item.failureKind === 'read') return false;
  if (!item.category) return false;
  return Boolean(item.cutoutUrl || item.previewUrl);
}

export function getSubmittableBatchRows(
  items: readonly BatchUploadQueueItem[],
  savedIds?: ReadonlySet<string>,
  inFlightIds?: ReadonlySet<string>
): BatchUploadQueueItem[] {
  return items.filter((item) => isBatchRowSubmittable(item, savedIds, inFlightIds));
}

export function getBatchRowCounts(items: readonly BatchUploadQueueItem[]): BatchRowCounts {
  let readyCount = 0;
  let failedSaveCount = 0;
  let needsReviewCount = 0;
  let processingCount = 0;
  let savedCount = 0;
  let readFailedCount = 0;

  for (const item of items) {
    if (item.status === 'processing') {
      processingCount += 1;
    } else if (item.status === 'needs_review') {
      needsReviewCount += 1;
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
    savedCount,
    readFailedCount,
  };
}

export function shouldCloseBatchSheetAfterSubmit(
  items: readonly BatchUploadQueueItem[],
  failedCount: number
): boolean {
  if (failedCount > 0) return false;
  return items.every((item) => item.status === 'saved');
}

export function buildBatchRowMutationId(itemId: string): string {
  const safe = String(itemId || '')
    .replace(/[^A-Za-z0-9_.:-]/g, '_')
    .slice(0, 110);
  const candidate = `batch_save_${safe || 'item'}`;
  return candidate.length >= 8 ? candidate : `${candidate}_000000`.slice(0, 12);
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
