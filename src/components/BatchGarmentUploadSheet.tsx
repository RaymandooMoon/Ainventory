import { useModalA11y } from '../hooks/useModalA11y.ts';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, Loader2, Plus, RotateCcw, X } from 'lucide-react';
import type { GarmentRecord, WardrobeCategoryKey } from '../contracts/carbonDesignContract.ts';
import {
  BATCH_CATEGORY_OPTIONS,
  BATCH_NEEDS_REVIEW_MESSAGE,
  type BatchUploadQueueItem,
  type VisionGarmentAnalysis,
  applyBatchRowCategorySelection,
  applyVisionAnalysisResult,
  buildBatchGarmentPayload,
  clearHandedOverBatchRows,
  createBatchRowAttemptStore,
  createEmptyBatchRow,
  executeBatchRowSaveAttempt,
  formatBatchSubmitMessage,
  getBatchCategoryMeta,
  getBatchRowCounts,
  getRemainingBatchSlots,
  getSubmittableBatchRows,
  markBatchRowQueued,
  markBatchRowReadFailed,
  markBatchRowSaveFailed,
  markBatchRowSaved,
  nextBatchCategoryInCycle,
  shouldCloseBatchSheetAfterSubmit,
} from '../services/batchUploadRows.ts';
import {
  prepareUploadPreview,
  runOnDeviceMlCutoutWithDeadline,
} from '../services/backgroundRemovalService.ts';
import {
  clearAiConsentDeclineCooldown,
  isAiConsentRequiredError,
} from '../services/aiConsentGate.ts';
import { VisionStartAllowanceNotice } from './common/VisionStartAllowanceNotice.tsx';
import { AI_CONSENT_REFUSED_COPY } from './common/aiConsentCopy.ts';
import { getCurrentDeviceMemberId } from '../services/deviceOwner.ts';
import { apiFetch } from '../utils/api.ts';
import {
  type VisionAllowanceQuota,
  buildVisionRequestId,
  emitAiQuotaUpdated,
  getVisionQuotaExceededMessage,
  isVisionQuotaExceededError,
  runVisionAnalyzeWithInProgressRetry,
} from '../utils/visionQuotaNotice.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import { isSupportedBatchImageFile } from '../utils/batchImageFile.ts';
import { pushBackHandler, triggerHaptic } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import './BatchGarmentUploadSheet.css';

export type { BatchUploadQueueItem };
export const MAX_BATCH_UPLOAD_ITEMS = 10;
const PROCESSING_CONCURRENCY = 2;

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

const CUTOUT_DEADLINE_MS = 9500;
const BATCH_QUOTA_LEFTOVER_COPY = {
  ko: '자동 분석 횟수를 다 써서 남겨 두었어요. 종류를 직접 골라 주세요.',
  en: 'Left for manual review because the analysis limit was reached. Pick a type by hand.',
} as const;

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
  const memberEpochRef = useRef(0);
  // Closing the sheet stops the analysis but not a running save, so saves count by closet and account.
  const submitEpochRef = useRef(0);

  const [saveTarget, setSaveTarget] = useState<'closet' | 'wishlist'>(
    defaultTarget === 'wishlist' && wishlistClosetKey ? 'wishlist' : 'closet'
  );
  const [items, setItems] = useState<BatchUploadQueueItem[]>([]);
  const [bgKeptOriginalMap, setBgKeptOriginalMap] = useState<Record<string, boolean>>({});
  const [quotaSkippedMap, setQuotaSkippedMap] = useState<Record<string, boolean>>({});
  const [visionQuotaNotice, setVisionQuotaNotice] = useState<string>('');
  const visionQuotaExceededRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const savedIdsRef = useRef(new Set<string>());
  const queuedIdsRef = useRef(new Set<string>());
  const inFlightIdsRef = useRef(new Set<string>());
  const rowAttemptsRef = useRef(createBatchRowAttemptStore());
  const itemsRef = useRef(items);
  const langRef = useRef(lang);
  const memberId = getCurrentDeviceMemberId();
  const scopeRef = useRef({ memberId, activeCloset, wishlistClosetKey });

  useEffect(() => {
    itemsRef.current = items;
    langRef.current = lang;
  }, [items, lang]);

  useEffect(() => {
    const prev = scopeRef.current;
    const memberChanged = prev.memberId !== memberId;
    const closetChanged =
      prev.activeCloset !== activeCloset ||
      prev.wishlistClosetKey !== wishlistClosetKey;
    if (!memberChanged && !closetChanged) {
      return;
    }
    scopeRef.current = { memberId, activeCloset, wishlistClosetKey };
    queueEpochRef.current += 1;
    submitEpochRef.current += 1;
    for (const controller of analysisControllers.current.values()) controller.abort();
    analysisControllers.current.clear();
    submittingRef.current = false;
    setSubmitting(false);
    if (memberChanged) {
      memberEpochRef.current += 1;
      savedIdsRef.current.clear();
      queuedIdsRef.current.clear();
      inFlightIdsRef.current.clear();
      rowAttemptsRef.current.frozen.clear();
      rowAttemptsRef.current.nextAttempt.clear();
      // Give each member fresh store objects so late callbacks from the old member cannot touch the new store.
      savedIdsRef.current = new Set<string>();
      queuedIdsRef.current = new Set<string>();
      inFlightIdsRef.current = new Set<string>();
      rowAttemptsRef.current = createBatchRowAttemptStore();
      setItems([]);
      setBgKeptOriginalMap({});
      setQuotaSkippedMap({});
      setVisionQuotaNotice('');
      visionQuotaExceededRef.current = false;
    } else {
      // Aborted analysis rows must leave "processing" so the member can retry or pick a category.
      setItems((prev) => {
        let changed = false;
        const next: BatchUploadQueueItem[] = [];
        for (const it of prev) {
          if (it.status !== 'processing') {
            next.push(it);
            continue;
          }
          changed = true;
          const { kept } = clearHandedOverBatchRows([it], {
            abortProcessing: true,
            lang: langRef.current,
          });
          next.push(...kept);
        }
        return changed ? next : prev;
      });
    }
  }, [memberId, activeCloset, wishlistClosetKey]);

  useEffect(() => {
    const controllers = analysisControllers.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueEpochRef.current += 1;
      submitEpochRef.current += 1;
      memberEpochRef.current += 1;
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      savedIdsRef.current.clear();
      queuedIdsRef.current.clear();
      inFlightIdsRef.current.clear();
      rowAttemptsRef.current.frozen.clear();
      rowAttemptsRef.current.nextAttempt.clear();
    };
  }, []);

  // 창을 닫으면 진행 중인 분석은 멈추고, 이미 넘긴 항목(등록됨, 저장 대기)만 비워요.
  useEffect(() => {
    if (open) return;
    queueEpochRef.current += 1;
    if (analysisControllers.current.size > 0) {
      for (const controller of analysisControllers.current.values()) controller.abort();
      analysisControllers.current.clear();
    }
    const prev = itemsRef.current;
    const { kept, clearedIds } = clearHandedOverBatchRows(prev, {
      savedIds: savedIdsRef.current,
      queuedIds: queuedIdsRef.current,
      abortProcessing: true,
      lang: langRef.current,
    });
    for (const id of clearedIds) {
      savedIdsRef.current.delete(id);
      queuedIdsRef.current.delete(id);
      inFlightIdsRef.current.delete(id);
      rowAttemptsRef.current.frozen.delete(id);
      rowAttemptsRef.current.nextAttempt.delete(id);
    }
    if (kept.length !== prev.length || kept.some((item, idx) => item !== prev[idx])) {
      setItems(kept);
      if (clearedIds.length > 0) {
        setBgKeptOriginalMap((curr) => {
          const next = { ...curr };
          let changed = false;
          for (const id of clearedIds) {
            if (next[id]) {
              delete next[id];
              changed = true;
            }
          }
          return changed ? next : curr;
        });
      }
    }
  }, [open]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open, containerRef: dialogRef, onClose, closeDisabled: submitting });

  useEffect(() => {
    if (!open) return;
    visionQuotaExceededRef.current = false;
    setVisionQuotaNotice('');
    setQuotaSkippedMap({});
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      if (!submitting) onClose();
      return true;
    });
  }, [open, onClose, submitting]);

  const runVisionAnalysisForRow = useCallback(
    async (
      entryId: string,
      cutoutUrl: string,
      signal: AbortSignal,
      epoch: number
    ) => {
      if (!mountedRef.current || queueEpochRef.current !== epoch || signal.aborted) return;
      let analysis: VisionGarmentAnalysis | null = null;
      let consentRefused = false;
      let quotaSkipped = visionQuotaExceededRef.current;
      if (!quotaSkipped) {
        const requestId = buildVisionRequestId({
          frontImage: cutoutUrl,
          backImage: null,
          tagImages: [],
        });
        try {
          const visionRes = await runVisionAnalyzeWithInProgressRetry(
            () =>
              apiFetch<{
                analysis?: VisionGarmentAnalysis;
                quota?: VisionAllowanceQuota;
              }>('/garments/vision-analyze', {
                method: 'POST',
                headers: {
                  'X-Silent-Permission-Check': '1',
                  'X-Idempotency-Key': requestId,
                },
                signal,
                body: JSON.stringify({
                  purpose: 'register',
                  front_image: cutoutUrl,
                  back_image: null,
                  tag_images: [],
                  lang,
                }),
              }),
            { signal }
          );
          if (!mountedRef.current || queueEpochRef.current !== epoch || signal.aborted) return;
          emitAiQuotaUpdated(visionRes?.quota);
          analysis = visionRes?.analysis ?? null;
        } catch (err) {
          if (!mountedRef.current || queueEpochRef.current !== epoch || signal.aborted) return;
          if (isAiConsentRequiredError(err)) {
            consentRefused = true;
          } else if (isVisionQuotaExceededError(err)) {
            quotaSkipped = true;
            visionQuotaExceededRef.current = true;
            emitAiQuotaUpdated();
            setVisionQuotaNotice((prev) => prev || getVisionQuotaExceededMessage(err, lang));
          }
          analysis = null;
        }
      }

      if (!mountedRef.current || queueEpochRef.current !== epoch || signal.aborted) return;
      if (quotaSkipped) {
        setQuotaSkippedMap((curr) => (curr[entryId] ? curr : { ...curr, [entryId]: true }));
      }
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== entryId) return it;
          const next = applyVisionAnalysisResult(it, { cutoutUrl, analysis, lang });
          if (consentRefused && next.status === 'needs_review') {
            return {
              ...next,
              errorMessage: tx(
                lang,
                AI_CONSENT_REFUSED_COPY.garmentManual.ko,
                AI_CONSENT_REFUSED_COPY.garmentManual.en
              ),
            };
          }
          if (quotaSkipped && next.status === 'needs_review') {
            return {
              ...next,
              errorMessage: tx(
                lang,
                BATCH_QUOTA_LEFTOVER_COPY.ko,
                BATCH_QUOTA_LEFTOVER_COPY.en
              ),
            };
          }
          return next;
        })
      );
    },
    [lang]
  );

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

            const cutout = await runOnDeviceMlCutoutWithDeadline(
              previewUrl,
              {},
              CUTOUT_DEADLINE_MS,
              signal
            );
            const cutoutUrl = cutout?.cutoutDataUrl || previewUrl;
            const bgKeptOriginal = !cutout?.cutoutDataUrl;
            if (!mountedRef.current || queueEpochRef.current !== epoch) return;
            if (signal.aborted) continue;

            if (bgKeptOriginal) {
              setBgKeptOriginalMap((prev) => (prev[entry.id] ? prev : { ...prev, [entry.id]: true }));
            }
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

            if (analysisControllers.current.get(entry.id) !== controller) continue;
            await runVisionAnalysisForRow(entry.id, cutoutUrl, signal, epoch);
          } catch {
            if (!mountedRef.current || queueEpochRef.current !== epoch) return;
            if (signal.aborted) continue;
            const errMsg = tx(lang, '사진을 읽지 못했어요.', 'Could not read image.');
            setItems((prev) =>
              prev.map((it) =>
                it.id === entry.id ? markBatchRowReadFailed(it, errMsg, lang) : it
              )
            );
          } finally {
            if (analysisControllers.current.get(entry.id) === controller) {
              analysisControllers.current.delete(entry.id);
            }
          }
        }
      };

      const workerCount = Math.min(PROCESSING_CONCURRENCY, entries.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    },
    [lang, runVisionAnalysisForRow]
  );

  const handleRetryAnalysis = (id: string) => {
    if (submittingRef.current || visionQuotaExceededRef.current) return;
    const target = items.find((it) => it.id === id);
    const imageUrl = target?.cutoutUrl || target?.previewUrl || '';
    if (
      !target ||
      !imageUrl ||
      target.status === 'saved' ||
      target.status === 'saving' ||
      target.status === 'queued'
    ) {
      return;
    }

    triggerHaptic('selection');
    clearAiConsentDeclineCooldown();
    analysisControllers.current.get(id)?.abort();
    const controller = new AbortController();
    analysisControllers.current.set(id, controller);
    const epoch = queueEpochRef.current;

    setItems((prev) =>
      prev.map((it) =>
        it.id === id
          ? {
              ...it,
              status: 'processing',
              stageText: tx(lang, '자동 분류 중', 'Tagging'),
              errorMessage: undefined,
              failureKind: undefined,
            }
          : it
      )
    );

    void runVisionAnalysisForRow(id, imageUrl, controller.signal, epoch).finally(() => {
      if (analysisControllers.current.get(id) === controller) {
        analysisControllers.current.delete(id);
      }
    });
  };

  const handleSelectFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    const picked: File[] = [];
    const skippedNames: string[] = [];
    for (const f of selectedFiles) {
      if (isSupportedBatchImageFile(f)) {
        picked.push(f);
      } else {
        skippedNames.push(f.name || tx(lang, '이름 없는 파일', 'unnamed file'));
      }
    }
    if (skippedNames.length > 0) {
      const previewNames = skippedNames.slice(0, 3).join(', ');
      const suffixKo = skippedNames.length > 3 ? ` 외 ${skippedNames.length - 3}개` : '';
      const suffixEn = skippedNames.length > 3 ? ` and ${skippedNames.length - 3} more` : '';
      showToast?.(
        tx(
          lang,
          `사진이 아닌 파일은 제외했어요: ${previewNames}${suffixKo}`,
          `Left out non-image file(s): ${previewNames}${suffixEn}`
        )
      );
    }
    if (picked.length === 0) return;

    const remainingSlots = getRemainingBatchSlots(
      items,
      MAX_BATCH_UPLOAD_ITEMS,
      savedIdsRef.current,
      queuedIdsRef.current
    );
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
      return createEmptyBatchRow({
        id,
        fileName: file.name,
        preparingLabel: tx(lang, '사진 준비 중', 'Preparing'),
      });
    });

    setItems((prev) => [...prev, ...placeholders]);
    void processBatchEntries(newEntries, epoch);
  };

  const handleRemoveItem = (id: string) => {
    if (submittingRef.current || queuedIdsRef.current.has(id) || inFlightIdsRef.current.has(id)) return;
    triggerHaptic('selection');
    analysisControllers.current.get(id)?.abort();
    analysisControllers.current.delete(id);
    savedIdsRef.current.delete(id);
    queuedIdsRef.current.delete(id);
    inFlightIdsRef.current.delete(id);
    rowAttemptsRef.current.frozen.delete(id);
    rowAttemptsRef.current.nextAttempt.delete(id);
    setItems((prev) => prev.filter((it) => it.id !== id));
    setQuotaSkippedMap((curr) => {
      if (!curr[id]) return curr;
      const next = { ...curr };
      delete next[id];
      return next;
    });
  };

  const handleSelectCategory = (id: string, category: WardrobeCategoryKey) => {
    if (submittingRef.current) return;
    triggerHaptic('selection');
    setItems((prev) =>
      prev.map((it) => {
        if (
          it.id !== id ||
          it.status === 'saved' ||
          it.status === 'saving' ||
          it.status === 'queued'
        ) {
          return it;
        }
        return applyBatchRowCategorySelection(it, category, lang);
      })
    );
  };

  const handleCycleCategory = (id: string) => {
    if (submittingRef.current) return;
    triggerHaptic('selection');
    setItems((prev) =>
      prev.map((it) => {
        if (
          it.id !== id ||
          it.status === 'saved' ||
          it.status === 'saving' ||
          it.status === 'queued'
        ) {
          return it;
        }
        return applyBatchRowCategorySelection(it, nextBatchCategoryInCycle(it.category), lang);
      })
    );
  };

  const handleRenameItem = (id: string, nextName: string) => {
    if (submittingRef.current) return;
    setItems((prev) =>
      prev.map((it) =>
        it.id === id &&
        it.status !== 'saved' &&
        it.status !== 'saving' &&
        it.status !== 'queued'
          ? { ...it, name: nextName, nameEdited: true }
          : it
      )
    );
  };

  const counts = useMemo(() => getBatchRowCounts(items), [items]);
  const processingCount = counts.processingCount;

  const handleSubmitBatch = async () => {
    if (submittingRef.current || processingCount > 0) return;
    const savedIds = savedIdsRef.current;
    const queuedIds = queuedIdsRef.current;
    const inFlightIds = inFlightIdsRef.current;
    const attemptStore = rowAttemptsRef.current;
    const rowsToSubmit = getSubmittableBatchRows(items, savedIds, inFlightIds, queuedIds);
    if (rowsToSubmit.length === 0) return;

    submittingRef.current = true;
    setSubmitting(true);
    const epoch = submitEpochRef.current;
    const startMemberEpoch = memberEpochRef.current;
    const startMemberId = getCurrentDeviceMemberId();
    const isWish = saveTarget === 'wishlist' && Boolean(wishlistClosetKey);
    const targetOwner = isWish
      ? String(wishlistClosetKey)
      : !activeCloset || activeCloset === 'all'
        ? 'sample'
        : String(activeCloset);

    const createdCloset: GarmentRecord[] = [];
    const createdWishlist: GarmentRecord[] = [];
    const outcomes = new Map<string, 'saved' | 'queued' | 'error'>();
    let queuedCount = 0;
    let failedCount = 0;
    let usedFrozenAfterEditCount = 0;

    try {
      for (const item of rowsToSubmit) {
        if (
          !mountedRef.current ||
          memberEpochRef.current !== startMemberEpoch ||
          submitEpochRef.current !== epoch ||
          getCurrentDeviceMemberId() !== startMemberId
        ) {
          break;
        }
        if (
          savedIds.has(item.id) ||
          inFlightIds.has(item.id) ||
          queuedIds.has(item.id)
        ) {
          continue;
        }

        const payload = buildBatchGarmentPayload({
          item,
          targetOwner,
          isWishlist: isWish,
          lang,
        });
        if (!payload) continue;

        inFlightIds.add(item.id);
        setItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, status: 'saving' } : it))
        );
        try {
          const result = await executeBatchRowSaveAttempt({
            itemId: item.id,
            editedPayload: payload,
            targetOwner,
            isWishlist: isWish,
            store: attemptStore,
            send: ({ mutationId, payloadJson }) =>
              apiFetch<{ garment?: GarmentRecord; offlineQueued?: boolean }>('/garments', {
                method: 'POST',
                headers: { 'X-Idempotency-Key': mutationId },
                body: payloadJson,
              }),
          });
          const sameMember =
            mountedRef.current &&
            memberEpochRef.current === startMemberEpoch &&
            getCurrentDeviceMemberId() === startMemberId;
          if (!sameMember) {
            break;
          }
          const sameClosetSession = submitEpochRef.current === epoch;
          if (result.status === 'saved') {
            savedIds.add(item.id);
            if (sameClosetSession) {
              outcomes.set(item.id, 'saved');
              if (result.usedFrozenAfterEdit) {
                usedFrozenAfterEditCount += 1;
              }
              if (result.res?.garment) {
                if (result.savedToWishlist) {
                  createdWishlist.push(result.res.garment);
                } else {
                  createdCloset.push(result.res.garment);
                }
              }
            }
            setItems((prev) =>
              prev.map((it) => (it.id === item.id ? markBatchRowSaved(it, langRef.current) : it))
            );
          } else if (result.status === 'queued') {
            queuedIds.add(item.id);
            if (sameClosetSession) {
              outcomes.set(item.id, 'queued');
              queuedCount += 1;
            }
            setItems((prev) =>
              prev.map((it) => (it.id === item.id ? markBatchRowQueued(it, langRef.current) : it))
            );
          } else {
            if (sameClosetSession) {
              failedCount += 1;
              outcomes.set(item.id, 'error');
            }
            const errMsg =
              localizeApiMessage((result.err as Error)?.message, langRef.current) ||
              tx(langRef.current, '저장하지 못했어요.', 'Save failed.');
            setItems((prev) =>
              prev.map((it) =>
                it.id === item.id ? markBatchRowSaveFailed(it, errMsg, langRef.current) : it
              )
            );
          }
          if (!sameClosetSession) {
            break;
          }
        } finally {
          inFlightIds.delete(item.id);
        }
      }

      if (
        mountedRef.current &&
        memberEpochRef.current === startMemberEpoch &&
        submitEpochRef.current === epoch &&
        getCurrentDeviceMemberId() === startMemberId
      ) {
        const totalCreated = createdCloset.length + createdWishlist.length;
        if (totalCreated > 0) {
          triggerHaptic('medium');
          if (createdCloset.length > 0) {
            trackProductEvent('batch_upload_completed', {
              count: createdCloset.length,
              target: 'closet',
            });
            onBatchRegistered?.(createdCloset, false);
          }
          if (createdWishlist.length > 0) {
            trackProductEvent('batch_upload_completed', {
              count: createdWishlist.length,
              target: 'wishlist',
            });
            onBatchRegistered?.(createdWishlist, true);
          }
        }
        const submitMessage = formatBatchSubmitMessage({
          savedCount: totalCreated,
          savedClosetCount: createdCloset.length,
          savedWishlistCount: createdWishlist.length,
          queuedCount,
          failedCount,
          usedFrozenAfterEditCount,
          lang,
        });
        if (submitMessage) {
          showToast?.(submitMessage);
        }

        const nextItemsSnapshot = items.map((it) => {
          const outcome = outcomes.get(it.id);
          if (outcome === 'saved') return markBatchRowSaved(it, lang);
          if (outcome === 'queued') return markBatchRowQueued(it, lang);
          if (outcome === 'error') return markBatchRowSaveFailed(it, it.errorMessage || '', lang);
          return it;
        });
        if (shouldCloseBatchSheetAfterSubmit(nextItemsSnapshot, failedCount)) {
          queueEpochRef.current += 1;
          for (const controller of analysisControllers.current.values()) controller.abort();
          analysisControllers.current.clear();
          savedIds.clear();
          queuedIds.clear();
          inFlightIds.clear();
          attemptStore.frozen.clear();
          attemptStore.nextAttempt.clear();
          setItems([]);
          setBgKeptOriginalMap({});
          onClose();
        }
      }
    } finally {
      if (
        memberEpochRef.current === startMemberEpoch &&
        submitEpochRef.current === epoch
      ) {
        submittingRef.current = false;
        if (mountedRef.current) setSubmitting(false);
      }
    }
  };

  if (!open) return null;

  const canAddMore = getRemainingBatchSlots(items, MAX_BATCH_UPLOAD_ITEMS) > 0 && !submitting;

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
            <VisionStartAllowanceNotice
              lang={lang}
              className="batch-upload-sub tabular-nums"
              batchRunning={processingCount > 0}
            />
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
              {counts.queuedCount > 0 || counts.savedCount > 0
                ? tx(
                    lang,
                    [
                      counts.submitCount > 0 ? `준비 ${counts.submitCount}` : '',
                      counts.savedCount > 0 ? `등록됨 ${counts.savedCount}` : '',
                      counts.queuedCount > 0 ? `저장 대기 ${counts.queuedCount}` : '',
                      counts.failedSaveCount > 0 ? `실패 ${counts.failedSaveCount}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · '),
                    [
                      counts.submitCount > 0 ? `Ready ${counts.submitCount}` : '',
                      counts.savedCount > 0 ? `Saved ${counts.savedCount}` : '',
                      counts.queuedCount > 0 ? `Waiting ${counts.queuedCount}` : '',
                      counts.failedSaveCount > 0 ? `Failed ${counts.failedSaveCount}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  )
                : counts.failedSaveCount > 0
                  ? tx(
                      lang,
                      `대기 ${counts.submitCount} · 실패 ${counts.failedSaveCount}`,
                      `Ready ${counts.submitCount} · Failed ${counts.failedSaveCount}`
                    )
                  : tx(
                      lang,
                      `준비 완료 ${counts.readyCount} / ${items.length}`,
                      `Ready ${counts.readyCount} / ${items.length}`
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
          {visionQuotaNotice ? (
            <div
              className="batch-upload-quota-notice"
              role="status"
              data-batch-vision-quota-notice="true"
            >
              {visionQuotaNotice}
            </div>
          ) : null}
          <div className="batch-upload-grid">
            {items.map((item, idx) => {
              const catMeta = item.category ? getBatchCategoryMeta(item.category) : null;
              const thumb = item.cutoutUrl || item.previewUrl;
              const isLocked =
                submitting ||
                item.status === 'saved' ||
                item.status === 'saving' ||
                item.status === 'queued';
              const isNeedsReview = item.status === 'needs_review';
              const metaSummary = [item.colorName, item.brand || item.fabric].filter(Boolean).join(' · ');
              return (
                <article
                  key={item.id}
                  className={`batch-upload-card ${item.status === 'error' ? 'is-error' : ''} ${isNeedsReview ? 'is-needs-review' : ''}`}
                  data-batch-item-card={idx}
                  data-batch-item-status={item.status}
                >
                  <div className="batch-upload-card-top">
                    {catMeta ? (
                      <button
                        type="button"
                        className="batch-upload-cat-chip"
                        disabled={isLocked}
                        onClick={() => handleCycleCategory(item.id)}
                        title={tx(lang, '탭해서 카테고리 변경', 'Tap to switch category')}
                      >
                        {lang === 'en' ? catMeta.en : catMeta.ko}
                      </button>
                    ) : (
                      <span className="batch-upload-status-chip">
                        {item.status === 'processing'
                          ? item.stageText
                          : tx(lang, '확인 필요', 'Review')}
                      </span>
                    )}
                    <button
                      type="button"
                      className="batch-upload-remove-btn"
                      aria-label={tx(lang, '항목 제거', 'Remove item')}
                      disabled={isLocked}
                      onClick={() => handleRemoveItem(item.id)}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>

                  <div className="batch-upload-media">
                    {thumb ? (
                      <img src={thumb} alt={item.name || item.fileName} />
                    ) : (
                      <Loader2 size={22} className="animate-spin" aria-hidden="true" />
                    )}
                    {item.status === 'processing' || item.status === 'saving' ? (
                      <span className="batch-upload-processing-badge">
                        <Loader2 size={10} className="animate-spin" aria-hidden="true" />
                        <span>{item.stageText}</span>
                      </span>
                    ) : item.status === 'queued' ? (
                      <span className="batch-upload-processing-badge">
                        <span>{tx(lang, '저장 대기', 'Waiting to save')}</span>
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
                    placeholder={tx(lang, '이름 (선택)', 'Name (optional)')}
                    maxLength={60}
                    aria-label={tx(lang, '아이템 이름', 'Item name')}
                    disabled={isLocked}
                    onChange={(e) => handleRenameItem(item.id, e.target.value)}
                  />
                  {bgKeptOriginalMap[item.id] ? (
                    <div className="batch-upload-meta-line" data-batch-bg-kept="true">
                      {tx(lang, '배경은 그대로예요', 'Background kept as is')}
                    </div>
                  ) : null}
                  {isNeedsReview ? (
                    <div className="batch-upload-review-panel" data-batch-review-panel="true">
                      <p className="batch-upload-review-copy">
                        {item.errorMessage ||
                          tx(lang, BATCH_NEEDS_REVIEW_MESSAGE.ko, BATCH_NEEDS_REVIEW_MESSAGE.en)}
                      </p>
                      <div
                        className="batch-upload-review-cats"
                        role="group"
                        aria-label={tx(lang, '옷 종류 선택', 'Pick clothing type')}
                      >
                        {BATCH_CATEGORY_OPTIONS.map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            className="batch-upload-review-cat-btn"
                            data-batch-review-cat={opt.key}
                            aria-pressed={item.category === opt.key}
                            disabled={submitting}
                            onClick={() => handleSelectCategory(item.id, opt.key)}
                          >
                            {lang === 'en' ? opt.en : opt.ko}
                          </button>
                        ))}
                      </div>
                      {!visionQuotaNotice && !quotaSkippedMap[item.id] ? (
                        <button
                          type="button"
                          className="batch-upload-retry-btn"
                          data-batch-retry-analysis-btn="true"
                          disabled={submitting}
                          onClick={() => handleRetryAnalysis(item.id)}
                        >
                          <RotateCcw size={14} aria-hidden="true" />
                          <span>{tx(lang, '다시 시도', 'Try again')}</span>
                        </button>
                      ) : null}
                    </div>
                  ) : item.status === 'error' ? (
                    <div className="batch-upload-error-line">
                      {item.errorMessage || tx(lang, '다시 시도해 주세요.', 'Please try again.')}
                    </div>
                  ) : metaSummary ? (
                    <div className="batch-upload-meta-line">{metaSummary}</div>
                  ) : null}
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
            disabled={submitting || counts.submitCount === 0 || processingCount > 0}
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
                  {counts.readyCount === 0 && counts.failedSaveCount > 0
                    ? tx(
                        lang,
                        `${counts.failedSaveCount}벌 다시 등록`,
                        `Retry ${counts.failedSaveCount} ${counts.failedSaveCount === 1 ? 'Item' : 'Items'}`
                      )
                    : tx(
                        lang,
                        `${counts.submitCount}벌 등록`,
                        `Add ${counts.submitCount} ${counts.submitCount === 1 ? 'Item' : 'Items'}`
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
