import { useModalA11y } from '../hooks/useModalA11y.ts';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, Loader2, Plus, X } from 'lucide-react';
import type { GarmentRecord, WardrobeCategoryKey } from '../contracts/carbonDesignContract.ts';
import { normalizeWardrobeCategoryKey } from '../contracts/carbonDesignContract.ts';
import {
  prepareUploadPreview,
  runOnDeviceMlCutout,
} from '../services/backgroundRemovalService.ts';
import { apiFetch } from '../utils/api.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import { pushBackHandler, triggerHaptic } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import './BatchGarmentUploadSheet.css';

export const MAX_BATCH_UPLOAD_ITEMS = 10;
const PROCESSING_CONCURRENCY = 2;

const CATEGORY_CYCLE: ReadonlyArray<{
  key: WardrobeCategoryKey;
  ko: string;
  en: string;
  defaultSubcategory: string;
}> = [
  { key: 'outer', ko: '아우터', en: 'Outer', defaultSubcategory: 'jacket' },
  { key: 'top', ko: '상의', en: 'Top', defaultSubcategory: 'knit' },
  { key: 'bottom', ko: '하의', en: 'Bottom', defaultSubcategory: 'slacks' },
  { key: 'shoes', ko: '신발', en: 'Shoes', defaultSubcategory: 'sneakers' },
  { key: 'accessory', ko: '액세서리', en: 'Accessory', defaultSubcategory: 'bag' },
];

export interface BatchUploadQueueItem {
  id: string;
  fileName: string;
  previewUrl: string;
  cutoutUrl: string;
  status: 'processing' | 'ready' | 'saving' | 'saved' | 'error';
  stageText: string;
  name: string;
  brand: string;
  category: WardrobeCategoryKey;
  subcategory: string;
  colorName: string;
  colorHex: string;
  fabric: string;
  seasons: string[];
  errorMessage?: string;
}

export interface BatchGarmentUploadSheetProps {
  open: boolean;
  onClose: () => void;
  activeCloset?: string | null;
  wishlistClosetKey?: string | null;
  defaultTarget?: 'closet' | 'wishlist';
  lang?: 'ko' | 'en' | string;
  onBatchRegistered?: (created: GarmentRecord[], savedToWishlist: boolean) => void;
  showToast?: (message: string) => void;
}

interface VisionGarmentAnalysis {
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

function getCategoryMeta(key: WardrobeCategoryKey) {
  return CATEGORY_CYCLE.find((c) => c.key === key) || CATEGORY_CYCLE[1];
}

function nextCategoryInCycle(current: WardrobeCategoryKey): WardrobeCategoryKey {
  const idx = CATEGORY_CYCLE.findIndex((c) => c.key === current);
  return CATEGORY_CYCLE[(idx + 1) % CATEGORY_CYCLE.length].key;
}

async function runCutoutWithTimeout(previewUrl: string, timeoutMs = 9500): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const cutout = await Promise.race([
      runOnDeviceMlCutout(previewUrl),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    return cutout?.cutoutDataUrl || previewUrl;
  } catch {
    return previewUrl;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export default function BatchGarmentUploadSheet({
  open,
  onClose,
  activeCloset = 'sample',
  wishlistClosetKey = null,
  defaultTarget = 'closet',
  lang = 'ko',
  onBatchRegistered,
  showToast,
}: BatchGarmentUploadSheetProps) {
  const titleId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const analysisControllers = useRef(new Map<string, AbortController>());
  const queueEpochRef = useRef(0);

  const [saveTarget, setSaveTarget] = useState<'closet' | 'wishlist'>(
    defaultTarget === 'wishlist' && wishlistClosetKey ? 'wishlist' : 'closet'
  );
  const [items, setItems] = useState<BatchUploadQueueItem[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const controllers = analysisControllers.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    };
  }, []);

  // 창을 닫으면 진행 중인 사진 분석을 멈추고 대기열을 비워요 (닫힌 뒤에도 AI 요청이 계속 나가지 않도록).
  useEffect(() => {
    if (open) return;
    if (analysisControllers.current.size === 0) return;
    queueEpochRef.current += 1;
    for (const controller of analysisControllers.current.values()) controller.abort();
    analysisControllers.current.clear();
    setItems([]);
  }, [open]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open, containerRef: dialogRef, onClose, closeDisabled: submitting });

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      if (!submitting) onClose();
      return true;
    });
  }, [open, onClose, submitting]);

  const processBatchEntries = useCallback(
    async (
      entries: Array<{ id: string; file: File }>,
      epoch: number
    ) => {
      let cursor = 0;

      const worker = async () => {
        while (cursor < entries.length) {
          const entry = entries[cursor++];
          if (!entry || !mountedRef.current || queueEpochRef.current !== epoch) return;

          const controller = analysisControllers.current.get(entry.id);
          if (!controller) continue;
          const { signal } = controller;
          try {
            const previewUrl = await prepareUploadPreview(entry.file, 1200, 0.86);
            if (signal.aborted) continue;
            if (!previewUrl) throw new Error('empty_preview');

            if (!mountedRef.current || queueEpochRef.current !== epoch) return;
            setItems((prev) =>
              prev.map((it) =>
                it.id === entry.id
                  ? {
                      ...it,
                      previewUrl,
                      stageText: tx(lang, '배경 정리 중', 'Cleaning bg'),
                    }
                  : it
              )
            );

            const cutoutUrl = await runCutoutWithTimeout(previewUrl);
            if (!mountedRef.current || queueEpochRef.current !== epoch) return;

            setItems((prev) =>
              prev.map((it) =>
                it.id === entry.id
                  ? {
                      ...it,
                      cutoutUrl,
                      stageText: tx(lang, '자동 분류 중', 'Tagging'),
                    }
                  : it
              )
            );

            if (!analysisControllers.current.has(entry.id)) continue;
            let analysis: VisionGarmentAnalysis | null = null;
            try {
              const visionRes = await apiFetch<{
                analysis?: VisionGarmentAnalysis;
              }>('/garments/vision-analyze', {
                method: 'POST',
                headers: { 'X-Silent-Permission-Check': '1' },
                signal,
                body: JSON.stringify({
                  front_image: cutoutUrl,
                  back_image: null,
                  tag_images: [],
                  lang,
                }),
              });
              analysis = visionRes?.analysis || null;
            } catch {
              analysis = null;
            }

            if (!mountedRef.current || queueEpochRef.current !== epoch) return;
            if (signal.aborted) continue;
            const resolvedCat = normalizeWardrobeCategoryKey(analysis?.category || 'top');
            const catMeta = getCategoryMeta(resolvedCat);
            const resolvedColorName = String(analysis?.color_name || '').trim() || tx(lang, '차콜', 'Charcoal');
            const resolvedFabric = String(analysis?.material || '').trim() || 'Cotton';
            const resolvedName = lang === 'en'
              ? analysis?.name_en || analysis?.name_ko
              : analysis?.name_ko || analysis?.name_en;
            const fallbackName = `${resolvedColorName} ${lang === 'en' ? catMeta.en : catMeta.ko}`;

            setItems((prev) =>
              prev.map((it) =>
                it.id === entry.id
                  ? {
                      ...it,
                      cutoutUrl,
                      status: 'ready',
                      stageText: tx(lang, '준비 완료', 'Ready'),
                      name: String(resolvedName || '').trim() || fallbackName,
                      brand: String(analysis?.brand || '').trim(),
                      category: resolvedCat,
                      subcategory: String(analysis?.subcategory || '').trim() || catMeta.defaultSubcategory,
                      colorName: resolvedColorName,
                      colorHex: String(analysis?.color_hex || '').trim() || '#3A3B3E',
                      fabric: resolvedFabric,
                      seasons:
                        Array.isArray(analysis?.seasons) && analysis.seasons.length > 0
                          ? analysis.seasons
                          : ['봄', '가을'],
                    }
                  : it
              )
            );
          } catch {
            if (!mountedRef.current || queueEpochRef.current !== epoch) return;
            setItems((prev) =>
              prev.map((it) =>
                it.id === entry.id
                  ? {
                      ...it,
                      status: 'error',
                      stageText: tx(lang, '불러오기 실패', 'Failed'),
                      errorMessage: tx(lang, '사진을 읽지 못했어요.', 'Could not read image.'),
                    }
                  : it
              )
            );
          } finally {
            analysisControllers.current.delete(entry.id);
          }
        }
      };

      const workerCount = Math.min(PROCESSING_CONCURRENCY, entries.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    },
    [lang]
  );

  const handleSelectFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []).filter((f) => f.type.startsWith('image/'));
    e.target.value = '';
    if (picked.length === 0) return;

    const remainingSlots = Math.max(0, MAX_BATCH_UPLOAD_ITEMS - items.length);
    if (remainingSlots === 0) {
      showToast?.(
        tx(
          lang,
          `한 번에 최대 ${MAX_BATCH_UPLOAD_ITEMS}장까지 올릴 수 있어요.`,
          `You can upload up to ${MAX_BATCH_UPLOAD_ITEMS} items at once.`
        )
      );
      return;
    }

    const accepted = picked.slice(0, remainingSlots);
    if (picked.length > remainingSlots) {
      showToast?.(
        tx(
          lang,
          `최대 ${MAX_BATCH_UPLOAD_ITEMS}장까지만 담았어요.`,
          `Added up to the ${MAX_BATCH_UPLOAD_ITEMS}-item batch limit.`
        )
      );
    }

    triggerHaptic('selection');
    const epoch = queueEpochRef.current;
    const newEntries: Array<{ id: string; file: File }> = [];
    const placeholders: BatchUploadQueueItem[] = accepted.map((file, idx) => {
      const id = `batch-${Date.now()}-${idx}-${Math.random().toString(16).slice(2, 7)}`;
      analysisControllers.current.set(id, new AbortController());
      newEntries.push({ id, file });
      return {
        id,
        fileName: file.name,
        previewUrl: '',
        cutoutUrl: '',
        status: 'processing',
        stageText: tx(lang, '사진 준비 중', 'Preparing'),
        name: tx(lang, '새 아이템', 'New item'),
        brand: '',
        category: 'top',
        subcategory: 'knit',
        colorName: tx(lang, '차콜', 'Charcoal'),
        colorHex: '#3A3B3E',
        fabric: 'Cotton',
        seasons: ['봄', '가을'],
      };
    });

    setItems((prev) => [...prev, ...placeholders]);
    void processBatchEntries(newEntries, epoch);
  };

  const handleRemoveItem = (id: string) => {
    if (submitting) return;
    triggerHaptic('selection');
    analysisControllers.current.get(id)?.abort();
    analysisControllers.current.delete(id);
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleCycleCategory = (id: string) => {
    if (submitting) return;
    triggerHaptic('selection');
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const nextCat = nextCategoryInCycle(it.category);
        const meta = getCategoryMeta(nextCat);
        return {
          ...it,
          category: nextCat,
          subcategory: meta.defaultSubcategory,
        };
      })
    );
  };

  const handleRenameItem = (id: string, nextName: string) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, name: nextName } : it)));
  };

  const readyItems = useMemo(
    () => items.filter((it) => it.status === 'ready' && Boolean(it.cutoutUrl || it.previewUrl)),
    [items]
  );
  const processingCount = useMemo(
    () => items.filter((it) => it.status === 'processing').length,
    [items]
  );

  const handleSubmitBatch = async () => {
    if (submitting || readyItems.length === 0) return;
    setSubmitting(true);
    const isWish = saveTarget === 'wishlist' && Boolean(wishlistClosetKey);
    const targetOwner = isWish
      ? String(wishlistClosetKey)
      : !activeCloset || activeCloset === 'all'
        ? 'sample'
        : String(activeCloset);

    const created: GarmentRecord[] = [];
    let failedCount = 0;

    try {
      for (const item of readyItems) {
        if (!mountedRef.current) break;
        setItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, status: 'saving' } : it))
        );
        try {
          const catMeta = getCategoryMeta(item.category);
          const res = await apiFetch<{ garment?: GarmentRecord }>('/garments', {
            method: 'POST',
            body: JSON.stringify({
              closet_owner: targetOwner,
              name: item.name.trim() || `${item.colorName} ${lang === 'en' ? catMeta.en : catMeta.ko}`,
              brand: item.brand.trim(),
              category: item.category,
              subcategory: item.subcategory || catMeta.defaultSubcategory,
              fabric: item.fabric || 'Cotton',
              color_name: item.colorName || '차콜',
              color_hex: item.colorHex || '#3A3B3E',
              seasons: item.seasons.length > 0 ? item.seasons : ['봄', '가을'],
              image_data: item.cutoutUrl || item.previewUrl,
              custom_texture: true,
              uploadSource: 'batch_existing_photo',
              ...(isWish ? { wishlist_priority: 'medium' } : {}),
            }),
          });
          if (res?.garment) {
            created.push(res.garment);
          }
          if (mountedRef.current) {
            setItems((prev) =>
              prev.map((it) => (it.id === item.id ? { ...it, status: 'saved' } : it))
            );
          }
        } catch (err) {
          failedCount += 1;
          if (mountedRef.current) {
            setItems((prev) =>
              prev.map((it) =>
                it.id === item.id
                  ? {
                      ...it,
                      status: 'error',
                      errorMessage:
                        localizeApiMessage((err as Error)?.message, lang) ||
                        tx(lang, '저장 실패', 'Save failed'),
                    }
                  : it
              )
            );
          }
        }
      }

      if (created.length > 0) {
        triggerHaptic('medium');
        trackProductEvent('batch_upload_completed', {
          count: created.length,
          target: isWish ? 'wishlist' : 'closet',
        });
        onBatchRegistered?.(created, isWish);
        showToast?.(
          isWish
            ? tx(lang, `${created.length}벌을 위시리스트에 담았어요.`, `Saved ${created.length} items to wishlist.`)
            : tx(lang, `${created.length}벌을 옷장에 한 번에 등록했어요.`, `Added ${created.length} items to your closet.`)
        );
        if (failedCount === 0 && mountedRef.current) {
          queueEpochRef.current += 1;
          setItems([]);
          onClose();
        }
      } else if (failedCount > 0) {
        showToast?.(tx(lang, '등록에 실패했어요. 다시 시도해 주세요.', 'Could not save batch items.'));
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  if (!open) return null;

  const canAddMore = items.length < MAX_BATCH_UPLOAD_ITEMS && !submitting;

  const modalNode = (
    <div
      className="batch-upload-backdrop"
      data-batch-upload-sheet="true"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="batch-upload-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="batch-upload-handle" aria-hidden="true" />

        <header className="batch-upload-header">
          <div>
            <h2 id={titleId} className="batch-upload-title">
              {tx(lang, '빠른 일괄 등록', 'Quick Batch Upload')}
            </h2>
            <p className="batch-upload-sub">
              {tx(
                lang,
                '찍어둔 사진으로 여러 벌을 한 번에 정리해요',
                'Add up to 10 items from photos you already have'
              )}
            </p>
          </div>
          <button
            type="button"
            className="batch-upload-close-btn"
            aria-label={tx(lang, '닫기', 'Close')}
            disabled={submitting}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="batch-upload-controls">
          <div className="batch-upload-segment" role="tablist" aria-label={tx(lang, '저장 위치', 'Destination')}>
            <button
              type="button"
              role="tab"
              aria-selected={saveTarget === 'closet'}
              data-batch-target="closet"
              className={`batch-upload-seg-btn ${saveTarget === 'closet' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setSaveTarget('closet');
              }}
            >
              {tx(lang, '내 옷장', 'My Closet')}
            </button>
            {wishlistClosetKey ? (
              <button
                type="button"
                role="tab"
                aria-selected={saveTarget === 'wishlist'}
                data-batch-target="wishlist"
                className={`batch-upload-seg-btn ${saveTarget === 'wishlist' ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setSaveTarget('wishlist');
                }}
              >
                {tx(lang, '위시리스트', 'Wishlist')}
              </button>
            ) : null}
          </div>

          <span className="batch-upload-status-pill" data-batch-ready-count="true">
            <span className="batch-upload-status-dot" aria-hidden="true" />
            <span>
              {tx(
                lang,
                `준비 완료 ${readyItems.length} / ${items.length}`,
                `Ready ${readyItems.length} / ${items.length}`
              )}
            </span>
          </span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          data-batch-file-input="true"
          onChange={handleSelectFiles}
        />

        <div className="batch-upload-body">
          <div className="batch-upload-grid">
            {items.map((item, idx) => {
              const catMeta = getCategoryMeta(item.category);
              const thumb = item.cutoutUrl || item.previewUrl;
              return (
                <article
                  key={item.id}
                  className={`batch-upload-card ${item.status === 'error' ? 'is-error' : ''}`}
                  data-batch-item-card={idx}
                >
                  <div className="batch-upload-card-top">
                    <button
                      type="button"
                      className="batch-upload-cat-chip"
                      onClick={() => handleCycleCategory(item.id)}
                      title={tx(lang, '탭해서 카테고리 변경', 'Tap to switch category')}
                    >
                      {lang === 'en' ? catMeta.en : catMeta.ko}
                    </button>
                    <button
                      type="button"
                      className="batch-upload-remove-btn"
                      aria-label={tx(lang, '항목 제거', 'Remove item')}
                      disabled={submitting}
                      onClick={() => handleRemoveItem(item.id)}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>

                  <div className="batch-upload-media">
                    {thumb ? (
                      <img src={thumb} alt={item.name} />
                    ) : (
                      <Loader2 size={22} className="animate-spin" aria-hidden="true" />
                    )}
                    {item.status === 'processing' || item.status === 'saving' ? (
                      <span className="batch-upload-processing-badge">
                        <Loader2 size={10} className="animate-spin" aria-hidden="true" />
                        <span>{item.stageText}</span>
                      </span>
                    ) : item.status === 'saved' ? (
                      <span className="batch-upload-processing-badge">
                        <Check size={10} aria-hidden="true" />
                        <span>{tx(lang, '등록됨', 'Saved')}</span>
                      </span>
                    ) : null}
                    <span className="batch-upload-index">{String(idx + 1).padStart(2, '0')}</span>
                  </div>

                  <input
                    type="text"
                    className="batch-upload-name-input"
                    value={item.name}
                    maxLength={60}
                    aria-label={tx(lang, '아이템 이름', 'Item name')}
                    disabled={submitting}
                    onChange={(e) => handleRenameItem(item.id, e.target.value)}
                  />
                  <div className="batch-upload-meta-line">
                    {item.status === 'error'
                      ? item.errorMessage || tx(lang, '다시 시도해 주세요', 'Please retry')
                      : [item.colorName, item.brand || item.fabric].filter(Boolean).join(' · ')}
                  </div>
                </article>
              );
            })}

            {canAddMore ? (
              <button
                type="button"
                className={`batch-upload-add-tile ${items.length === 0 ? 'is-full-span' : ''}`}
                data-batch-pick-btn="true"
                onClick={() => fileInputRef.current?.click()}
              >
                <Plus size={24} strokeWidth={2} aria-hidden="true" />
                <span className="batch-upload-add-label">
                  {items.length === 0
                    ? tx(lang, '찍어둔 옷 사진 고르기', 'Choose Garment Photos')
                    : tx(lang, '사진 추가', 'Add Photos')}
                </span>
                <span className="batch-upload-add-hint tabular-nums">
                  {tx(
                    lang,
                    `최대 ${MAX_BATCH_UPLOAD_ITEMS}장 · 배경 자동 정리`,
                    `Up to ${MAX_BATCH_UPLOAD_ITEMS} photos · Auto background cleanup`
                  )}
                </span>
              </button>
            ) : null}
          </div>
        </div>

        <footer className="batch-upload-footer">
          <span className="batch-upload-footer-hint">
            {saveTarget === 'wishlist'
              ? tx(
                  lang,
                  '• 위시리스트에 먼저 담아둘 수 있어요',
                  '• Save items to your wishlist first'
                )
              : tx(
                  lang,
                  '• 기존 사진은 기본 등급 저장 · 정품 검사는 라이브 촬영 필요',
                  '• Existing photos save as basic · Live camera required for Authenticity Guard'
                )}
          </span>
          <button
            type="button"
            className="batch-upload-submit-btn tabular-nums"
            data-batch-submit-btn="true"
            disabled={submitting || readyItems.length === 0 || processingCount > 0}
            onClick={() => void handleSubmitBatch()}
          >
            {submitting ? (
              <>
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                <span>{tx(lang, '등록 중...', 'Saving...')}</span>
              </>
            ) : processingCount > 0 ? (
              <>
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                <span>{tx(lang, `정리 중 (${processingCount})`, `Processing (${processingCount})`)}</span>
              </>
            ) : (
              <>
                <span>
                  {tx(
                    lang,
                    `${readyItems.length}벌 등록`,
                    `Add ${readyItems.length} ${readyItems.length === 1 ? 'Item' : 'Items'}`
                  )}
                </span>
                <ArrowRight size={15} aria-hidden="true" />
              </>
            )}
          </button>
        </footer>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalNode;
  return createPortal(modalNode, document.body);
}
