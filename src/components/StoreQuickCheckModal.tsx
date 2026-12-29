import { useModalA11y } from '../hooks/useModalA11y.ts';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Check,
  Clock,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { A2uiAgentToRendererMessage } from '../a2ui/a2uiTypes.ts';
import type { GarmentRecord, WardrobeCategoryKey } from '../contracts/carbonDesignContract.ts';
import {
  prepareUploadPreview,
  runOnDeviceMlCutoutWithDeadline,
} from '../services/backgroundRemovalService.ts';
import {
  isOfflineQueuedGarmentResponse,
  isSavedGarmentResponse,
} from '../services/batchUploadRows.ts';
import { resolveStudioSeedUrl } from '../shared/garmentTaxonomy.js';
import { guardUserPermission } from '../utils/accessControl.ts';
import { apiFetch, isSiteDemoUser } from '../utils/api.ts';
import { buildVisionRequestId } from '../utils/visionQuotaNotice.ts';
import { localizeApiMessage, localizeGarmentName, tx } from '../utils/i18n.ts';
import { pushBackHandler, triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { generateClientMutationId } from '../utils/offlineSync.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import StoreQuickCheckA2uiAccordion from './shopping/StoreQuickCheckA2uiAccordion.tsx';
import './StoreQuickCheckModal.css';

export interface StoreQuickCheckUser {
  id?: number | string;
  username?: string | null;
  role?: string | null;
  isSiteDemo?: boolean;
  isSampleDemo?: boolean;
  defaultCloset?: string | null;
  permissions?: string[] | null;
}

export interface SimilarGarmentMatch extends Partial<GarmentRecord> {
  id: number;
  name: string;
  category?: string;
  subcategory?: string;
  image_url?: string;
  wear_count?: number;
  similarity: number;
  cpw?: number | null;
}

export interface PairingOutfitRecommendation {
  key: string;
  label: string;
  existingItems: Array<Partial<GarmentRecord>>;
}

export interface ShoppingAnalysisPayload {
  verdict: 'skip' | 'consider' | 'buy' | string;
  confidenceLabel?: string;
  headline?: string;
  summary?: string;
  recommendation?: string;
  similarCount: number;
  maxSimilarity: number;
  uncomparedCount?: number;
  comparedCount?: number;
  similarItems: SimilarGarmentMatch[];
  closestOtherItems?: SimilarGarmentMatch[];
  compatibleCount?: number;
  pairingOutfits: PairingOutfitRecommendation[];
  partnerInsight?: string | null;
  estimatedCpw10Wears?: number | null;
}

export interface ShoppingAnalyzeResponse {
  checkId: number | null;
  isSampleDemo?: boolean;
  candidate?: {
    closet_owner?: string;
    candidate_name?: string;
    category?: string;
    subcategory?: string;
    color_name?: string;
    color_hex?: string;
    price?: number;
    image_url?: string;
  };
  analysis?: ShoppingAnalysisPayload;
  a2uiMessages?: A2uiAgentToRendererMessage[];
}

export interface ShoppingHistoryItem {
  id: number;
  closet_owner?: string;
  image_url?: string;
  candidate_name?: string;
  category?: string;
  subcategory?: string;
  color_name?: string;
  color_hex?: string;
  price?: number;
  verdict?: string;
  similar_count?: number;
  max_similarity?: number;
  decision?: string;
  created_at?: string;
}

export interface StoreQuickCheckStudioPayload {
  candidate: {
    name: string;
    category: WardrobeCategoryKey;
    subcategory: string;
    color_name: string;
    color_hex: string;
    price: number;
    image_url: string;
  };
  pairingOutfit: PairingOutfitRecommendation | null;
  similarItems: SimilarGarmentMatch[];
}

export interface StoreQuickCheckModalProps {
  open: boolean;
  onClose: () => void;
  user?: StoreQuickCheckUser | null;
  lang?: 'ko' | 'en' | string;
  theme?: 'light' | 'dark' | string;
  garments?: GarmentRecord[];
  activeCloset?: string | null;
  wishlistClosetKey?: string | null;
  onClosetUpdated?: (createdWishlistGarment?: GarmentRecord | null) => void;
  onTryInStudio?: (payload: StoreQuickCheckStudioPayload) => void;
  showToast?: (message: string) => void;
}

interface QuickCategoryOption {
  key: WardrobeCategoryKey;
  ko: string;
  en: string;
  defaultSubcategory: string;
}

const QUICK_CATEGORY_OPTIONS: readonly QuickCategoryOption[] = [
  { key: 'outer', ko: '아우터', en: 'Outer', defaultSubcategory: 'jacket' },
  { key: 'top', ko: '상의', en: 'Top', defaultSubcategory: 'knit' },
  { key: 'bottom', ko: '하의', en: 'Bottom', defaultSubcategory: 'slacks' },
  { key: 'shoes', ko: '신발', en: 'Shoes', defaultSubcategory: 'sneakers' },
  { key: 'accessory', ko: '가방', en: 'Bag', defaultSubcategory: 'bag' },
];

interface VisionAnalyzeResponse {
  ok?: boolean;
  missing_fields?: string[];
  analysis?: {
    category?: string | null;
    subcategory?: string | null;
    name_ko?: string | null;
    name_en?: string | null;
    color_name?: string | null;
    color_hex?: string | null;
    material?: string | null;
    fit?: string | null;
    missing_fields?: string[];
  };
}

function resolveAssetUrl(
  rawUrl: string | null | undefined,
  category = 'top',
  subcategory = 'knit'
): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return withPublicBaseUrl(resolveStudioSeedUrl('', category, subcategory));
  }
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  return withPublicBaseUrl(trimmed);
}

function hasKoreanBatchim(word: string): boolean {
  const clean = word.trim();
  if (!clean) return false;
  const code = clean.charCodeAt(clean.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

function normalizeQuickCategory(raw?: string | null): WardrobeCategoryKey | null {
  const val = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!val) return null;
  if (val === 'top' || val === 'tops' || val === 'onepiece' || val === 'dress') return 'top';
  if (val === 'outer' || val === 'outerwear') return 'outer';
  if (val === 'bottom' || val === 'bottoms') return 'bottom';
  if (val === 'shoes' || val === 'footwear') return 'shoes';
  if (val === 'accessory' || val === 'bag' || val === 'accessories') return 'accessory';
  return null;
}

function defaultSubcategoryFor(category: WardrobeCategoryKey): string {
  const match = QUICK_CATEGORY_OPTIONS.find((opt) => opt.key === category);
  return match ? match.defaultSubcategory : 'knit';
}

function categoryLabel(category: WardrobeCategoryKey | null, lang: string): string {
  if (!category) return lang === 'en' ? 'Item' : '아이템';
  const match = QUICK_CATEGORY_OPTIONS.find((opt) => opt.key === category);
  if (!match) return lang === 'en' ? 'Item' : '아이템';
  return lang === 'en' ? match.en : match.ko;
}

function localizePairingLabel(rawLabel: string | undefined, idx: number, lang: string): string {
  const clean = String(rawLabel || '').trim();
  if (lang === 'en') {
    if (/출근|스마트/.test(clean)) return 'Work Smart Look';
    if (/주말|캐주얼/.test(clean)) return 'Weekend Casual';
    if (/데일리/.test(clean)) return 'Daily Ready Look';
    if (idx === 0) return 'Work Smart Look';
    if (idx === 1) return 'Weekend Casual';
    return 'Daily Pairing';
  }
  if (/출근|스마트/.test(clean)) return '출근 단정 코디';
  if (/주말|캐주얼/.test(clean)) return '주말 캐주얼 코디';
  if (/데일리/.test(clean)) return '데일리 추천 코디';
  return clean || (idx === 0 ? '출근 단정 코디' : '주말 캐주얼 코디');
}

function formatDecisionBadge(
  decision: string | undefined,
  lang: string
): { label: string; isStrong: boolean } {
  const val = String(decision || '').toLowerCase();
  if (val === 'skip' || val === 'passed') {
    return { label: tx(lang, '안 삼', 'Skipped'), isStrong: false };
  }
  if (val === 'wishlist') {
    return { label: tx(lang, '위시 저장', 'Wishlisted'), isStrong: true };
  }
  if (val === 'bought' || val === 'buy') {
    return { label: tx(lang, '구매', 'Bought'), isStrong: true };
  }
  return { label: tx(lang, '보류', 'Pending'), isStrong: false };
}

function formatHistoryDate(rawDate: string | undefined, lang: string): string {
  if (!rawDate) return '';
  const trimmed = rawDate.trim();
  if (!trimmed) return '';
  const isoDate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString(lang === 'en' ? 'en-US' : 'ko-KR', {
    month: 'short',
    day: 'numeric',
  });
}

function buildVerdictPresentation(
  analysis: ShoppingAnalysisPayload,
  lang: string
): { pillText: string; guidance: string; isClear: boolean } {
  if (String(analysis.verdict).toLowerCase() === 'unknown') {
    const comparedCount = Number(analysis.comparedCount) || 0;
    const uncomparedCount = Number(analysis.uncomparedCount) || 0;
    if (comparedCount > 0 && uncomparedCount > 0) {
      return {
        isClear: false,
        pillText: tx(lang, `${uncomparedCount}벌은 비교하지 못했어요`, `${uncomparedCount} not compared`),
        guidance:
          lang === 'en'
            ? `No close match among the ${comparedCount} compared. ${uncomparedCount} could not be compared because the type and color are missing.`
            : `비교한 ${comparedCount}벌 가운데 비슷한 옷은 없었어요. ${uncomparedCount}벌은 종류와 색이 없어 비교하지 못했어요.`,
      };
    }
    return {
      isClear: false,
      pillText: tx(lang, '비교하지 못했어요', 'Could not compare'),
      guidance:
        lang === 'en'
          ? 'Your closet or the item type could not be read, so nothing was compared.'
          : analysis.summary || '옷 종류나 옷장을 읽지 못해 비교하지 못했어요.',
    };
  }

  const similarCount = Number(analysis.similarCount) || 0;
  const maxSim = Math.max(0, Math.min(100, Math.round(Number(analysis.maxSimilarity) || 0)));
  const topMatch = Array.isArray(analysis.similarItems) ? analysis.similarItems[0] : undefined;

  if (maxSim < 40 && similarCount === 0) {
    return {
      isClear: true,
      pillText: tx(lang, '겹치는 옷이 없어요 · 새로운 스타일', 'No overlap · New style'),
      guidance:
        lang === 'en'
          ? 'No close match in your closet yet. This adds a fresh piece to your wardrobe.'
          : analysis.recommendation ||
            '옷장에 겹치는 스타일이 없어요. 새 포인트로 활용하기 좋아요.',
    };
  }

  const pillText =
    similarCount > 0
      ? tx(
          lang,
          `비슷한 옷 ${similarCount}벌 있어요 · 중복도 ${maxSim}%`,
          `${similarCount} similar in closet · ${maxSim}% match`
        )
      : tx(
          lang,
          `비슷한 분위기예요 · 중복도 ${maxSim}%`,
          `Close vibe · ${maxSim}% match`
        );

  if (topMatch?.name) {
    const localizedName = localizeGarmentName(topMatch.name, lang);
    const guidance =
      lang === 'en'
        ? `You already own a similar ${localizedName}. Check the fit before deciding.`
        : `집에 비슷한 ${localizedName}${hasKoreanBatchim(localizedName) ? '이' : '가'} 있어요. 핏이 겹칠 수 있으니 한 번 더 확인해 보세요.`;
    return { isClear: false, pillText, guidance };
  }

  return {
    isClear: false,
    pillText,
    guidance:
      lang === 'en'
        ? 'Compare the color and silhouette with your closet before buying.'
        : analysis.recommendation ||
          analysis.summary ||
          '비슷한 분위기의 옷이 있는지 한 번 더 비교해 보세요.',
  };
}

async function compressPhotoToWebp(file: File, maxSide = 960, quality = 0.84): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = rawUrl;
    });

    const srcW = img.naturalWidth || img.width || 640;
    const srcH = img.naturalHeight || img.height || 640;
    const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
    const width = Math.max(16, Math.round(srcW * scale));
    const height = Math.max(16, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return await prepareUploadPreview(file, maxSide, quality);
    }

    ctx.fillStyle = '#F6F5F3';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const webp = canvas.toDataURL('image/webp', quality);
    const encoded = webp.startsWith('data:image/webp')
      ? webp
      : canvas.toDataURL('image/jpeg', quality);
    canvas.width = 0;
    canvas.height = 0;
    return encoded;
  } catch {
    return await prepareUploadPreview(file, maxSide, quality);
  }
}

export default function StoreQuickCheckModal({
  open,
  onClose,
  user = null,
  lang = 'ko',
  theme = 'light',
  garments = [],
  activeCloset = null,
  wishlistClosetKey: _wishlistClosetKey = null,
  onClosetUpdated,
  onTryInStudio,
  showToast,
}: StoreQuickCheckModalProps) {
  const titleId = useId();
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const cutoutAbortRef = useRef<AbortController | null>(null);
  const categoryTouchedRef = useRef(false);
  const nameTouchedRef = useRef(false);
  const boughtCreateKeyRef = useRef<{ scope: string; key: string } | null>(null);
  const boughtPendingDecisionRef = useRef<{
    scope: string;
    checkId: number;
    garment: GarmentRecord;
  } | null>(null);

  const [viewTab, setViewTab] = useState<'check' | 'history'>('check');
  const [selectedCategory, setSelectedCategory] = useState<WardrobeCategoryKey | null>(null);
  const [subcategory, setSubcategory] = useState<string>('');
  const [candidateName, setCandidateName] = useState<string>('');
  const [priceInput, setPriceInput] = useState<string>('');
  const [colorName, setColorName] = useState<string>('');
  const [colorHex, setColorHex] = useState<string>('');
  const [photoPreview, setPhotoPreview] = useState<string>('');
  const [processedImage, setProcessedImage] = useState<string>('');
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [analyzeStatusText, setAnalyzeStatusText] = useState<string>('');
  const [errorText, setErrorText] = useState<string>('');
  const [result, setResult] = useState<ShoppingAnalyzeResponse | null>(null);
  const [comparedInputs, setComparedInputs] = useState<{
    category: WardrobeCategoryKey;
    subcategory: string;
    colorName: string;
    colorHex: string;
  } | null>(null);
  const [selectedPairingIdx, setSelectedPairingIdx] = useState<number>(0);
  const [adjustOpen, setAdjustOpen] = useState<boolean>(false);
  const [decisionBusy, setDecisionBusy] = useState<'skip' | 'bought' | null>(null);
  const [decisionStatus, setDecisionStatus] = useState<{
    type: 'skip' | 'bought' | 'queued' | 'local_only' | 'decision_error' | 'error';
    message: string;
  } | null>(null);
  const [awardedSkipXp, setAwardedSkipXp] = useState<{
    checkId: number;
    xp: number;
  } | null>(null);

  const [historyItems, setHistoryItems] = useState<ShoppingHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<boolean>(false);

  const isMemberAccount = Boolean(
    user && Number(user.id) > 0 && !user.isSampleDemo && !isSiteDemoUser(user)
  );

  const rawCloset = String(activeCloset || user?.defaultCloset || 'sample').trim();
  const targetRealCloset =
    !rawCloset || rawCloset === 'all' || rawCloset.includes('__wishlist')
      ? String(user?.defaultCloset || 'sample').trim() || 'sample'
      : rawCloset;

  const abortActiveCutout = useCallback((reason: string) => {
    cutoutAbortRef.current?.abort(reason);
    cutoutAbortRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      cutoutAbortRef.current?.abort('unmount');
      cutoutAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      runIdRef.current += 1;
      abortActiveCutout('modal_closed');
      setAnalyzing(false);
      setAnalyzeStatusText('');
    }
  }, [open, abortActiveCutout]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open, containerRef: dialogRef, onClose });

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      onClose();
      return true;
    });
  }, [open, onClose]);

  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(false);
    try {
      const data = await apiFetch<{ history?: ShoppingHistoryItem[] }>(
        `/shopping/history?closet=${encodeURIComponent(targetRealCloset)}`
      );
      if (mountedRef.current) {
        setHistoryItems(Array.isArray(data?.history) ? data.history : []);
      }
    } catch {
      if (mountedRef.current) {
        setHistoryItems([]);
        setHistoryError(true);
      }
    } finally {
      if (mountedRef.current) {
        setHistoryLoading(false);
      }
    }
  }, [targetRealCloset]);

  const resetForNewCheck = useCallback(() => {
    runIdRef.current += 1;
    abortActiveCutout('reset');
    categoryTouchedRef.current = false;
    nameTouchedRef.current = false;
    setViewTab('check');
    setPhotoPreview('');
    setProcessedImage('');
    setResult(null);
    setComparedInputs(null);
    setSelectedPairingIdx(0);
    setErrorText('');
    setAdjustOpen(false);
    setDecisionStatus(null);
    setAwardedSkipXp(null);
    boughtCreateKeyRef.current = null;
    boughtPendingDecisionRef.current = null;
    setAnalyzing(false);
    setSelectedCategory(null);
    setSubcategory('');
    setColorName('');
    setColorHex('');
    setCandidateName('');
    setPriceInput('');
  }, [abortActiveCutout]);

  const runShoppingAnalyze = useCallback(
    async (params: {
      imageData: string;
      category: WardrobeCategoryKey;
      subcategory: string;
      name: string;
      colorName: string;
      colorHex: string;
      price: number;
      runId: number;
    }) => {
      const res = await apiFetch<ShoppingAnalyzeResponse>('/shopping/analyze', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: targetRealCloset,
          save_history: isMemberAccount,
          candidate_name: params.name,
          category: params.category,
          subcategory: params.subcategory,
          color_name: params.colorName,
          color_hex: params.colorHex,
          price: params.price,
          image_data: params.imageData,
          lang: lang === 'en' ? 'en' : 'ko',
        }),
      });
      if (!mountedRef.current || runIdRef.current !== params.runId) return;
      setResult(res);
      setComparedInputs({
        category: params.category,
        subcategory: params.subcategory.trim(),
        colorName: params.colorName.trim(),
        colorHex: params.colorHex.trim(),
      });
      setSelectedPairingIdx(0);
      setDecisionStatus(null);
      setAwardedSkipXp(null);
      boughtCreateKeyRef.current = null;
      boughtPendingDecisionRef.current = null;
      setAdjustOpen(false);
      triggerHaptic('medium');
    },
    [isMemberAccount, lang, targetRealCloset]
  );

  const handlePhotoSelected = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;

    const runId = ++runIdRef.current;
    abortActiveCutout('superseded');
    const cutoutController = new AbortController();
    cutoutAbortRef.current = cutoutController;
    setErrorText('');
    setResult(null);
    setComparedInputs(null);
    setDecisionStatus(null);
    setAwardedSkipXp(null);
    boughtCreateKeyRef.current = null;
    boughtPendingDecisionRef.current = null;
    setViewTab('check');
    setAnalyzing(true);
    setAnalyzeStatusText(tx(lang, '사진을 정리하고 있어요...', 'Preparing your photo...'));
    triggerHaptic('selection');

    try {
      const compressedWebp = await compressPhotoToWebp(file, 960, 0.84);
      if (!mountedRef.current || runIdRef.current !== runId) return;
      setPhotoPreview(compressedWebp);

      let nextImage = compressedWebp;
      let nextCategory: WardrobeCategoryKey | null = categoryTouchedRef.current
        ? selectedCategory
        : null;
      let nextSubcategory = categoryTouchedRef.current ? subcategory : '';
      let nextColorName = '';
      let nextColorHex = '';
      let nextName = candidateName.trim();

      setAnalyzeStatusText(
        tx(lang, '색감과 형태를 읽고 있어요...', 'Reading color and silhouette...')
      );
      const cutoutRes = await runOnDeviceMlCutoutWithDeadline(
        compressedWebp,
        { targetSizePx: 640, paddingRatio: 0.1, fileNameHint: file.name },
        3500,
        cutoutController.signal
      );
      if (cutoutAbortRef.current === cutoutController) {
        cutoutAbortRef.current = null;
      }
      if (!mountedRef.current || runIdRef.current !== runId) return;

      if (cutoutRes?.cutoutDataUrl) {
        nextImage = cutoutRes.cutoutDataUrl;
        if (cutoutRes.dominantColorName) nextColorName = cutoutRes.dominantColorName;
        if (cutoutRes.dominantColorHex) nextColorHex = cutoutRes.dominantColorHex;
        if (!categoryTouchedRef.current && cutoutRes.suggestedCategory) {
          nextCategory = normalizeQuickCategory(cutoutRes.suggestedCategory);
          nextSubcategory = nextCategory ? defaultSubcategoryFor(nextCategory) : '';
        }
        if (!nameTouchedRef.current && !nextName && cutoutRes.suggestedName) {
          nextName = cutoutRes.suggestedName;
        }
      }

      setProcessedImage(nextImage);

      if (isMemberAccount) {
        try {
          const visionRes = await apiFetch<VisionAnalyzeResponse>('/garments/vision-analyze', {
            method: 'POST',
            timeoutMs: 12000,
            headers: {
              'X-Silent-Permission-Check': '1',
              'X-Idempotency-Key': buildVisionRequestId({ frontImage: nextImage }),
            },
            body: JSON.stringify({
              front_image: nextImage,
              back_image: null,
              tag_images: [],
              lang: lang === 'en' ? 'en' : 'ko',
            }),
          });
          if (!mountedRef.current || runIdRef.current !== runId) return;
          const v = visionRes?.analysis;
          if (v) {
            const visionCategory = normalizeQuickCategory(v.category);
            const visionSubcategory =
              typeof v.subcategory === 'string' ? v.subcategory.trim() : '';
            if (!categoryTouchedRef.current) {
              nextCategory = visionCategory;
              nextSubcategory = visionCategory ? visionSubcategory : '';
            } else if (visionCategory === nextCategory) {
              // 고른 종류와 다른 종류의 세부 분류는 쓰지 않아요.
              nextSubcategory = visionSubcategory;
            }
            nextColorName = typeof v.color_name === 'string' ? v.color_name.trim() : '';
            nextColorHex = typeof v.color_hex === 'string' ? v.color_hex.trim() : '';
            if (!nameTouchedRef.current && !nextName) {
              const autoName = lang === 'en' ? v.name_en || v.name_ko : v.name_ko || v.name_en;
              if (autoName) nextName = String(autoName).trim();
            }
          }
        } catch {
          // Graceful fallback: proceed with detected fields or ask the member to pick a category
        }
      }

      if (!nextName && nextCategory) {
        nextName = [nextColorName, categoryLabel(nextCategory, lang === 'en' ? 'en' : 'ko')]
          .filter(Boolean)
          .join(' ');
      }

      setSelectedCategory(nextCategory);
      setSubcategory(nextSubcategory);
      setColorName(nextColorName);
      setColorHex(nextColorHex);
      if (!nameTouchedRef.current) {
        setCandidateName(nextName);
      }

      if (!nextCategory) {
        setErrorText(
          tx(
            lang,
            '사진에서 종류를 확인하지 못했어요. 아래에서 카테고리를 선택해 주세요.',
            "We couldn't detect the category from this photo. Pick a category below."
          )
        );
        return;
      }

      setAnalyzeStatusText(
        tx(lang, '내 옷장과 비교하고 있어요...', 'Comparing with your closet...')
      );
      const parsedPrice = Math.max(0, Number(String(priceInput).replace(/[^0-9]/g, '')) || 0);
      await runShoppingAnalyze({
        imageData: nextImage,
        category: nextCategory,
        subcategory: nextSubcategory,
        name: nextName,
        colorName: nextColorName,
        colorHex: nextColorHex,
        price: parsedPrice,
        runId,
      });
    } catch (err) {
      if (!mountedRef.current || runIdRef.current !== runId) return;
      const msg =
        localizeApiMessage((err as Error)?.message, lang) ||
        tx(lang, '사진을 비교하지 못했어요. 다시 시도해 주세요.', 'Could not compare this photo. Please try again.');
      setErrorText(msg);
      showToast?.(msg);
    } finally {
      if (cutoutAbortRef.current === cutoutController) {
        cutoutAbortRef.current = null;
      }
      if (mountedRef.current && runIdRef.current === runId) {
        setAnalyzing(false);
      }
    }
  };

  const handleRecompare = async () => {
    const imgSource = processedImage || photoPreview || result?.candidate?.image_url || '';
    if (!imgSource || analyzing) return;
    if (!selectedCategory) {
      setErrorText(
        tx(
          lang,
          '카테고리를 선택해 주세요.',
          'Please pick a category.'
        )
      );
      return;
    }
    const runId = ++runIdRef.current;
    setAnalyzing(true);
    setErrorText('');
    setDecisionStatus((prev) => (prev?.type === 'skip' ? null : prev));
    setAnalyzeStatusText(tx(lang, '다시 비교하고 있어요...', 'Re-comparing with your closet...'));
    try {
      const parsedPrice = Math.max(0, Number(String(priceInput).replace(/[^0-9]/g, '')) || 0);
      const resolvedName =
        candidateName.trim() ||
        [colorName.trim(), categoryLabel(selectedCategory, lang)].filter(Boolean).join(' ');
      await runShoppingAnalyze({
        imageData: imgSource,
        category: selectedCategory,
        subcategory: subcategory.trim(),
        name: resolvedName,
        colorName: colorName.trim(),
        colorHex: colorHex.trim(),
        price: parsedPrice,
        runId,
      });
    } catch (err) {
      if (!mountedRef.current || runIdRef.current !== runId) return;
      // Keep the image before clearing the stale result and checkId.
      if (!photoPreview && imgSource) {
        setPhotoPreview(imgSource);
      }
      setResult(null);
      setComparedInputs(null);
      setDecisionStatus(null);
      setAwardedSkipXp(null);
      boughtCreateKeyRef.current = null;
      boughtPendingDecisionRef.current = null;
      const msg =
        localizeApiMessage((err as Error)?.message, lang) ||
        tx(lang, '다시 비교하지 못했어요.', 'Could not re-run comparison.');
      setErrorText(msg);
      showToast?.(msg);
    } finally {
      if (mountedRef.current && runIdRef.current === runId) {
        setAnalyzing(false);
      }
    }
  };

  const handleSkipDecision = async (): Promise<boolean> => {
    if (decisionBusy || (decisionStatus !== null && decisionStatus.type !== 'error')) return false;
    const sentCheckId = result?.checkId ?? null;
    const hasServerCheckId =
      typeof sentCheckId === 'number' &&
      Number.isSafeInteger(sentCheckId) &&
      sentCheckId > 0;
    const startRunId = runIdRef.current;
    setDecisionBusy('skip');
    try {
      let nextAwardedXp: number | null = null;
      if (isMemberAccount && !hasServerCheckId) {
        setAwardedSkipXp(null);
        const msg = tx(
          lang,
          '이번 결과는 기록에 남지 않아요.',
          'This result will not be saved to your history.'
        );
        setDecisionStatus({ type: 'local_only', message: msg });
        showToast?.(msg);
        return false;
      }
      if (hasServerCheckId && isMemberAccount) {
        const decisionRes = (await apiFetch('/shopping/decision', {
          method: 'POST',
          body: JSON.stringify({
            checkId: sentCheckId,
            decision: 'skip',
          }),
        })) as {
          ok?: boolean;
          offlineQueued?: boolean;
          xpAward?: { awarded?: boolean; xpDelta?: number } | null;
        } | null;
        if (!mountedRef.current || runIdRef.current !== startRunId) return false;
        if (isOfflineQueuedGarmentResponse(decisionRes)) {
          const msg = tx(
            lang,
            '연결을 기다리고 있어요. 인터넷에 연결되면 패스로 기록돼요.',
            'Waiting for a connection. This will be marked as skipped once you are back online.'
          );
          setDecisionStatus({ type: 'queued', message: msg });
          showToast?.(msg);
          return false;
        }
        if (decisionRes?.ok !== true) {
          const errMsg = tx(
            lang,
            '결정을 저장하지 못했어요. 다시 시도해 주세요.',
            'Could not record decision. Please try again.'
          );
          setDecisionStatus({ type: 'error', message: errMsg });
          showToast?.(errMsg);
          return false;
        }
        const xpDelta = Number(decisionRes?.xpAward?.xpDelta);
        if (
          decisionRes?.xpAward?.awarded === true &&
          Number.isFinite(xpDelta) &&
          xpDelta > 0
        ) {
          nextAwardedXp = Math.round(xpDelta);
        }
      }
      if (!mountedRef.current || runIdRef.current !== startRunId) return false;
      const isUnknownCheck = String(result?.analysis?.verdict || '').toLowerCase() === 'unknown';
      if (isUnknownCheck) {
        setAwardedSkipXp(null);
      } else if (hasServerCheckId && nextAwardedXp !== null) {
        setAwardedSkipXp({ checkId: sentCheckId, xp: nextAwardedXp });
      } else {
        setAwardedSkipXp((prev) =>
          prev && hasServerCheckId && prev.checkId === sentCheckId ? prev : null
        );
      }
      triggerHaptic('medium');
      trackProductEvent('store_check_completed', {
        decision: 'skip',
        ...(selectedCategory ? { category: selectedCategory } : {}),
      });
      const msg = isUnknownCheck
        ? tx(lang, '안 사기로 기록했어요.', 'Marked as skipped.')
        : tx(
            lang,
            '패스로 기록했어요. 중복 구매를 막았네요!',
            'Marked as skipped. Good call avoiding a duplicate!'
          );
      setDecisionStatus({ type: 'skip', message: msg });
      showToast?.(msg);
      return true;
    } catch (err) {
      if (!mountedRef.current || runIdRef.current !== startRunId) return false;
      const rawErr = localizeApiMessage((err as Error)?.message, lang);
      const errMsg = rawErr
        ? /다시\s*시도|try\s*again/i.test(rawErr)
          ? rawErr
          : tx(lang, `${rawErr} 다시 시도해 주세요.`, `${rawErr} Please try again.`)
        : tx(
            lang,
            '결정을 저장하지 못했어요. 다시 시도해 주세요.',
            'Could not record decision. Please try again.'
          );
      setDecisionStatus({ type: 'error', message: errMsg });
      showToast?.(errMsg);
      return false;
    } finally {
      if (mountedRef.current) setDecisionBusy(null);
    }
  };

  const handleRegisterBought = async () => {
    if (decisionBusy || decisionStatus?.type === 'bought' || decisionStatus?.type === 'queued') return;
    if (!selectedCategory) {
      showToast?.(tx(lang, '카테고리를 선택해 주세요.', 'Please pick a category.'));
      return;
    }
    if (!guardUserPermission(user, 'btn:closet:add')) return;

    const sentCheckId = result?.checkId ?? null;
    const hasServerCheckId =
      typeof sentCheckId === 'number' &&
      Number.isSafeInteger(sentCheckId) &&
      sentCheckId > 0;
    const startRunId = runIdRef.current;
    const checkScope = hasServerCheckId ? `check:${sentCheckId}` : `run:${startRunId}`;
    const pendingDecision = boughtPendingDecisionRef.current;
    setDecisionBusy('bought');
    try {
      if (pendingDecision && pendingDecision.scope === checkScope && isMemberAccount) {
        try {
          const decisionRes = (await apiFetch('/shopping/decision', {
            method: 'POST',
            body: JSON.stringify({
              checkId: pendingDecision.checkId,
              decision: 'bought',
            }),
          })) as { ok?: boolean; offlineQueued?: boolean } | null;
          if (!mountedRef.current || runIdRef.current !== startRunId) return;
          if (isOfflineQueuedGarmentResponse(decisionRes)) {
            boughtPendingDecisionRef.current = null;
            boughtCreateKeyRef.current = null;
            const msg = tx(
              lang,
              '확인 기록은 연결되면 저장돼요.',
              'The check record will save when you are back online.'
            );
            setDecisionStatus({ type: 'queued', message: msg });
            showToast?.(msg);
            return;
          }
          if (decisionRes?.ok !== true) {
            const msg = tx(
              lang,
              '확인 기록을 저장하지 못했어요. 다시 시도해 주세요.',
              'Could not save the check record. Please try again.'
            );
            setDecisionStatus({ type: 'decision_error', message: msg });
            showToast?.(msg);
            return;
          }
          boughtPendingDecisionRef.current = null;
          boughtCreateKeyRef.current = null;
          trackProductEvent('store_check_completed', { decision: 'bought', category: selectedCategory });
          triggerHaptic('medium');
          const msg = tx(lang, '확인 기록을 저장했어요.', 'Saved your check record.');
          setDecisionStatus({ type: 'bought', message: msg });
          showToast?.(msg);
          return;
        } catch {
          if (!mountedRef.current || runIdRef.current !== startRunId) return;
          const msg = tx(
            lang,
            '확인 기록을 저장하지 못했어요. 다시 시도해 주세요.',
            'Could not save the check record. Please try again.'
          );
          setDecisionStatus({ type: 'decision_error', message: msg });
          showToast?.(msg);
          return;
        }
      }

      const parsedPrice = Math.max(0, Number(String(priceInput).replace(/[^0-9]/g, '')) || 0);
      const resolvedName =
        candidateName.trim() ||
        result?.candidate?.candidate_name ||
        [colorName.trim(), categoryLabel(selectedCategory, lang)].filter(Boolean).join(' ');
      const frontImageData = processedImage || photoPreview || result?.candidate?.image_url || '';

      if (boughtCreateKeyRef.current?.scope !== checkScope) {
        boughtCreateKeyRef.current = {
          scope: checkScope,
          key: generateClientMutationId(),
        };
      }
      const createRes = await apiFetch<{
        ok?: boolean;
        garment?: GarmentRecord;
        offlineQueued?: boolean;
      }>('/garments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': boughtCreateKeyRef.current.key },
        body: JSON.stringify({
          closet_owner: targetRealCloset,
          save_target: 'closet',
          name: resolvedName,
          category: selectedCategory,
          subcategory: subcategory.trim(),
          color_name: colorName.trim(),
          color_hex: colorHex.trim(),
          price: parsedPrice,
          seasons: [],
          notes: tx(lang, '매장 확인 후 구매 등록', 'Registered after Store Quick Check'),
          image_data: frontImageData,
          custom_texture: true,
        }),
      });

      if (!mountedRef.current || runIdRef.current !== startRunId) return;
      if (isOfflineQueuedGarmentResponse(createRes)) {
        // The garment waits in the offline queue, so the check record is put behind it.
        let recordFailed = false;
        if (hasServerCheckId && isMemberAccount) {
          try {
            const decisionRes = (await apiFetch('/shopping/decision', {
              method: 'POST',
              body: JSON.stringify({ checkId: sentCheckId, decision: 'bought' }),
            })) as { ok?: boolean; offlineQueued?: boolean } | null;
            recordFailed =
              !isOfflineQueuedGarmentResponse(decisionRes) && decisionRes?.ok !== true;
          } catch {
            recordFailed = true;
          }
          if (!mountedRef.current || runIdRef.current !== startRunId) return;
        }
        if (recordFailed) {
          boughtPendingDecisionRef.current = {
            scope: checkScope,
            checkId: sentCheckId as number,
            garment: createRes?.garment as GarmentRecord,
          };
          const failMsg = tx(
            lang,
            '옷은 인터넷에 연결되면 등록돼요. 확인 기록은 저장하지 못했어요. 다시 시도해 주세요.',
            'The item will be added once you are back online, but the check record was not saved. Please try again.'
          );
          setDecisionStatus({ type: 'decision_error', message: failMsg });
          showToast?.(failMsg);
          return;
        }
        const msg = tx(
          lang,
          '연결을 기다리고 있어요. 인터넷에 연결되면 옷장에 등록돼요.',
          'Waiting for a connection. This item will be added to your closet once you are back online.'
        );
        setDecisionStatus({ type: 'queued', message: msg });
        showToast?.(msg);
        return;
      }
      if (
        createRes?.ok === false ||
        !isSavedGarmentResponse(createRes) ||
        !createRes.garment
      ) {
        const errMsg = tx(
          lang,
          '옷장에 등록하지 못했어요. 다시 시도해 주세요.',
          'Could not save to your closet. Please try again.'
        );
        setDecisionStatus({ type: 'error', message: errMsg });
        showToast?.(errMsg);
        return;
      }

      const savedGarment = createRes.garment;
      onClosetUpdated?.(savedGarment);

      if (hasServerCheckId && isMemberAccount) {
        let decisionFailed = false;
        let decisionQueued = false;
        try {
          const decisionRes = (await apiFetch('/shopping/decision', {
            method: 'POST',
            body: JSON.stringify({
              checkId: sentCheckId,
              decision: 'bought',
            }),
          })) as { ok?: boolean; offlineQueued?: boolean } | null;
          if (!mountedRef.current || runIdRef.current !== startRunId) return;
          if (isOfflineQueuedGarmentResponse(decisionRes)) {
            decisionQueued = true;
          } else if (decisionRes?.ok !== true) {
            decisionFailed = true;
          }
        } catch {
          if (!mountedRef.current || runIdRef.current !== startRunId) return;
          decisionFailed = true;
        }
        if (decisionFailed) {
          boughtPendingDecisionRef.current = {
            scope: checkScope,
            checkId: sentCheckId,
            garment: savedGarment,
          };
          const msg = tx(
            lang,
            '옷장에는 넣었어요. 확인 기록은 저장하지 못했어요. 다시 시도해 주세요.',
            'Added to your closet, but could not save the check record. Please try again.'
          );
          setDecisionStatus({ type: 'decision_error', message: msg });
          showToast?.(msg);
          return;
        }
        if (decisionQueued) {
          boughtPendingDecisionRef.current = null;
          boughtCreateKeyRef.current = null;
          const msg = tx(
            lang,
            '옷장에는 넣었어요. 확인 기록은 연결되면 저장돼요.',
            'Added to your closet. The check record will save when you are back online.'
          );
          setDecisionStatus({ type: 'queued', message: msg });
          showToast?.(msg);
          return;
        }
      }

      boughtPendingDecisionRef.current = null;
      boughtCreateKeyRef.current = null;
      trackProductEvent('store_check_completed', { decision: 'bought', category: selectedCategory });
      if (!mountedRef.current || runIdRef.current !== startRunId) return;
      triggerHaptic('medium');
      const msg = tx(lang, '내 옷장에 등록했어요.', 'Added to your closet.');
      setDecisionStatus({ type: 'bought', message: msg });
      showToast?.(msg);
    } catch (err) {
      if (!mountedRef.current || runIdRef.current !== startRunId) return;
      const rawErr = localizeApiMessage((err as Error)?.message, lang);
      const errMsg = rawErr
        ? /다시\s*시도|try\s*again/i.test(rawErr)
          ? rawErr
          : tx(lang, `${rawErr} 다시 시도해 주세요.`, `${rawErr} Please try again.`)
        : tx(
            lang,
            '옷장에 등록하지 못했어요. 다시 시도해 주세요.',
            'Could not save to your closet. Please try again.'
          );
      setDecisionStatus({ type: 'error', message: errMsg });
      showToast?.(errMsg);
    } finally {
      if (mountedRef.current) setDecisionBusy(null);
    }
  };

  if (!open) return null;

  const analysis = result?.analysis || null;
  const isUnknownVerdict = Boolean(
    analysis && String(analysis.verdict).toLowerCase() === 'unknown'
  );
  const isPartialUncompared = Boolean(
    isUnknownVerdict &&
      (Number(analysis?.comparedCount) || 0) > 0 &&
      (Number(analysis?.uncomparedCount) || 0) > 0
  );
  // Disable decisions when comparable inputs differ from the last check.
  const comparedInputsChanged = Boolean(
    analysis &&
      comparedInputs &&
      ((selectedCategory || '') !== comparedInputs.category ||
        subcategory.trim() !== comparedInputs.subcategory ||
        colorName.trim() !== comparedInputs.colorName ||
        colorHex.trim() !== comparedInputs.colorHex)
  );
  const verdictUi = analysis ? buildVerdictPresentation(analysis, lang) : null;
  const similarItems = Array.isArray(analysis?.similarItems) ? analysis.similarItems : [];
  const pairingOutfits = Array.isArray(analysis?.pairingOutfits) ? analysis.pairingOutfits : [];
  const activePairing = pairingOutfits[selectedPairingIdx] || pairingOutfits[0] || null;
  const parsedPriceForUi = Math.max(0, Number(String(priceInput).replace(/[^0-9]/g, '')) || 0);
  const resolvedCandidateNameForUi =
    candidateName.trim() ||
    result?.candidate?.candidate_name ||
    [colorName.trim(), categoryLabel(selectedCategory, lang)].filter(Boolean).join(' ');
  const scannedThumbSrc = resolveAssetUrl(
    processedImage || photoPreview || result?.candidate?.image_url,
    selectedCategory || 'top',
    subcategory
  );
  const ownedCountHint = garments.length;
  const visibleAwardedSkipXp =
    awardedSkipXp &&
    result?.checkId != null &&
    awardedSkipXp.checkId === result.checkId
      ? awardedSkipXp.xp
      : null;

  const triggerStudioTryWithSelectedPairing = () => {
    if (!onTryInStudio || !selectedCategory) return;
    triggerHaptic('selection');
    const imageUrl = processedImage || photoPreview || result?.candidate?.image_url || '';
    onTryInStudio({
      candidate: {
        name: resolvedCandidateNameForUi,
        category: selectedCategory,
        subcategory: subcategory.trim(),
        color_name: colorName.trim(),
        color_hex: colorHex.trim(),
        price: parsedPriceForUi,
        image_url: imageUrl,
      },
      pairingOutfit: activePairing,
      similarItems,
    });
  };

  const modalContent = (
    <div
      className="store-check-backdrop"
      data-theme={theme === 'dark' ? 'dark' : 'light'}
      data-store-quick-check-modal="true"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div
        className="store-check-sheet"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="store-check-grabber" aria-hidden="true" />

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only-input"
          data-store-check-camera-input="true"
          onChange={(ev) => void handlePhotoSelected(ev)}
        />

        {/* Header */}
        <header className="store-check-header">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
            <span className="editorial-kicker">
              {tx(lang, '사기 전 확인', 'ATELIER DECISION BRIEF')}
            </span>
            <h2 id={titleId} className="store-check-title editorial-headline">
              {viewTab === 'history'
                ? tx(lang, '최근 확인 기록', 'Recent Checks')
                : tx(lang, '매장 빠른 확인', 'Store Quick Check')}
            </h2>
          </div>

          <div className="store-check-header-actions">
            <button
              type="button"
              className={`store-check-floating-pill ${viewTab === 'history' ? 'is-active' : ''}`}
              data-store-check-history-toggle="true"
              aria-pressed={viewTab === 'history'}
              aria-label={tx(lang, '최근 확인 기록', 'Recent Checks')}
              onClick={() => {
                triggerHaptic('selection');
                const nextTab = viewTab === 'history' ? 'check' : 'history';
                setViewTab(nextTab);
                if (nextTab === 'history') {
                  void fetchHistory();
                }
              }}
            >
              <Clock size={16} aria-hidden="true" />
              <span>{tx(lang, '최근 기록', 'History')}</span>
            </button>
            <button
              type="button"
              className="store-check-floating-pill is-icon-only"
              data-store-check-close-btn="true"
              aria-label={tx(lang, '닫기', 'Close')}
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="store-check-body">
          {viewTab === 'history' ? (
            <section className="store-check-section" data-store-check-history-panel="true">
              {historyLoading ? (
                <div className="store-check-empty-box">
                  <Loader2 size={18} className="animate-spin inline-block mr-2" />
                  <span>{tx(lang, '최근 확인 기록을 불러오고 있어요...', 'Loading recent checks...')}</span>
                </div>
              ) : historyError ? (
                <div className="store-check-empty-box" role="alert">
                  <p className="m-0">
                    {tx(
                      lang,
                      '확인 기록을 불러오지 못했어요.',
                      'Could not load recent checks.'
                    )}
                  </p>
                  <button
                    type="button"
                    className="store-check-btn-secondary"
                    style={{ marginTop: 12 }}
                    onClick={() => void fetchHistory()}
                  >
                    <span>{tx(lang, '다시 불러오기', 'Try again')}</span>
                  </button>
                </div>
              ) : historyItems.length === 0 ? (
                <div className="store-check-empty-box">
                  <p className="m-0">
                    {tx(
                      lang,
                      '아직 매장에서 확인한 기록이 없어요. 사진 1장으로 바로 비교해 보세요.',
                      'No checks yet. Snap one photo in store to compare with your closet.'
                    )}
                  </p>
                </div>
              ) : (
                <div className="store-check-history-list">
                  {historyItems.map((row) => {
                    const badge = formatDecisionBadge(row.decision, lang);
                    const dateLabel = formatHistoryDate(row.created_at, lang);
                    const simPct = Math.round(Number(row.max_similarity) || 0);
                    const simCount = Number(row.similar_count) || 0;
                    const isUnknownRow = String(row.verdict || '').toLowerCase() === 'unknown';
                    return (
                      <div
                        key={row.id}
                        className="store-check-history-card"
                        data-store-check-history-row={row.id}
                      >
                        <img
                          src={resolveAssetUrl(row.image_url, row.category, row.subcategory)}
                          alt={row.candidate_name || tx(lang, '확인한 옷', 'Checked item')}
                          className="store-check-history-thumb"
                        />
                        <div className="store-check-history-info">
                          <span className="store-check-history-name">
                            {localizeGarmentName(row.candidate_name || '', lang) ||
                              tx(lang, '매장 확인 아이템', 'Checked Item')}
                          </span>
                          <span className="store-check-history-sub tabular-nums">
                            {isUnknownRow
                              ? `${tx(lang, '비교하지 못함', 'Not compared')}${dateLabel ? ` · ${dateLabel}` : ''}`
                              : tx(
                                  lang,
                                  `비슷한 옷 ${simCount}벌 · 중복도 ${simPct}%${dateLabel ? ` · ${dateLabel}` : ''}`,
                                  `${simCount} similar · ${simPct}% match${dateLabel ? ` · ${dateLabel}` : ''}`
                                )}
                          </span>
                        </div>
                        <span
                          className={`store-check-decision-badge ${badge.isStrong ? 'is-strong' : ''}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                className="store-check-btn-primary"
                onClick={() => {
                  triggerHaptic('selection');
                  setViewTab('check');
                }}
              >
                <Camera size={17} aria-hidden="true" />
                <span>{tx(lang, '새 옷 확인하기', 'Check an Item')}</span>
              </button>
            </section>
          ) : analyzing ? (
            /* Analyzing State */
            <div className="store-check-loading-card" role="status" aria-live="polite">
              {photoPreview ? (
                <img
                  src={photoPreview}
                  alt={tx(lang, '촬영한 옷 미리보기', 'Captured photo preview')}
                  className="store-check-loading-thumb"
                />
              ) : null}
              <Loader2 size={24} className="animate-spin" aria-hidden="true" />
              <p className="store-check-loading-text">{analyzeStatusText}</p>
              <p className="store-check-loading-sub tabular-nums">
                {ownedCountHint > 0
                  ? tx(
                      lang,
                      `보유한 옷 ${ownedCountHint}벌과 색감·카테고리를 대조하고 있어요.`,
                      `Comparing against ${ownedCountHint} items in your closet.`
                    )
                  : tx(lang, '내 옷장 기준으로 중복도를 계산하고 있어요.', 'Checking overlap against your closet.')}
              </p>
            </div>
          ) : !analysis ? (
            /* Step 1: 1-Photo Quick Capture */
            <div className="store-check-capture-card" data-store-check-step="capture">
              <p className="store-check-capture-lead">
                {tx(
                  lang,
                  '앞면 사진 1장만 찍으면 내 옷장과 바로 비교해 드려요. 뒷면 사진은 필요 없어요.',
                  'Take one front photo to compare with your closet right away. No back photo needed.'
                )}
              </p>

              <div className="store-check-capture-cta-grid" style={{ gridTemplateColumns: '1fr' }}>
                <button
                  type="button"
                  className="store-check-capture-btn is-primary"
                  data-store-check-camera-btn="true"
                  onClick={() => {
                    triggerHaptic('selection');
                    cameraInputRef.current?.click();
                  }}
                >
                  <Camera size={22} aria-hidden="true" />
                  <span>{tx(lang, '라이브 카메라로 찍기', 'Take Live Photo')}</span>
                </button>
              </div>

              <div className="store-check-field-group">
                <span className="store-check-field-label">
                  {tx(lang, '카테고리 (선택)', 'Category (Optional)')}
                </span>
                <div className="store-check-chip-row" role="group" aria-label={tx(lang, '카테고리 선택', 'Select category')}>
                  {QUICK_CATEGORY_OPTIONS.map((opt) => {
                    const active = selectedCategory === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        data-store-check-cat={opt.key}
                        className={`store-check-chip ${active ? 'is-active' : ''}`}
                        onClick={() => {
                          triggerHaptic('selection');
                          categoryTouchedRef.current = true;
                          setSelectedCategory(opt.key);
                          setSubcategory(opt.defaultSubcategory);
                        }}
                      >
                        {tx(lang, opt.ko, opt.en)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="store-check-input-row">
                <input
                  type="text"
                  maxLength={120}
                  className="store-check-input"
                  value={candidateName}
                  onChange={(ev) => {
                    nameTouchedRef.current = true;
                    setCandidateName(ev.target.value);
                  }}
                  placeholder={tx(lang, '옷 이름 (선택)', 'Item name (optional)')}
                  aria-label={tx(lang, '옷 이름', 'Item name')}
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={12}
                  className="store-check-input tabular-nums"
                  value={priceInput}
                  onChange={(ev) => setPriceInput(ev.target.value.replace(/[^0-9]/g, ''))}
                  placeholder={tx(lang, '가격 원 (선택)', 'Price KRW')}
                  aria-label={tx(lang, '가격', 'Price')}
                />
              </div>

              {errorText ? (
                <div className="store-check-empty-box" role="alert">
                  {errorText}
                </div>
              ) : null}

              {photoPreview ? (
                <button
                  type="button"
                  className="store-check-btn-primary"
                  data-store-check-compare-selected-btn="true"
                  disabled={!selectedCategory || analyzing}
                  onClick={() => void handleRecompare()}
                >
                  <span>{tx(lang, '선택한 종류로 비교하기', 'Compare Selected Category')}</span>
                </button>
              ) : null}
            </div>
          ) : (
            /* Step 2: Variant B Editorial Maison Story Report */
            <>
              {/* Top Editorial Verdict Showcase Card */}
              <section
                className="store-check-verdict-card"
                data-store-check-step="result"
                role="status"
                aria-live="polite"
                style={
                  comparedInputsChanged
                    ? { flexDirection: 'column', alignItems: 'stretch', gap: 10 }
                    : undefined
                }
              >
                {comparedInputsChanged ? (
                  <p className="store-check-stale-note">
                    {tx(lang, '바꾸기 전 내용의 결과예요.', 'Result for the previous details.')}
                  </p>
                ) : null}
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%' }}>
                  <div className="store-check-scanned-thumb-wrap">
                    <img
                      src={scannedThumbSrc}
                      alt={candidateName || tx(lang, '방금 찍은 옷', 'Scanned garment')}
                      className="store-check-scanned-thumb"
                    />
                    <span className="store-check-scanned-badge">
                      {tx(lang, '방금 찍은 옷', 'Scanned')}
                    </span>
                  </div>

                  <div className="store-check-verdict-content">
                    <span
                      className={`store-check-verdict-pill tabular-nums ${verdictUi?.isClear ? 'is-clear' : ''}`}
                      data-store-check-verdict-pill="true"
                    >
                      <span className="store-check-verdict-dot" aria-hidden="true" />
                      <span>{verdictUi?.pillText}</span>
                    </span>
                    <p className="store-check-verdict-copy">{verdictUi?.guidance}</p>
                  </div>
                </div>
              </section>

              {/* Variant B KPI Strip, Partner Synergy & Interactive A2UI 1.0 Checklist Drawer */}
              {selectedCategory ? (
                <StoreQuickCheckA2uiAccordion
                  checkId={result?.checkId ?? null}
                  serverMessages={result?.a2uiMessages}
                  candidateName={resolvedCandidateNameForUi}
                  category={selectedCategory}
                  subcategory={subcategory.trim()}
                  colorName={colorName.trim()}
                  colorHex={colorHex.trim()}
                  price={parsedPriceForUi || Number(result?.candidate?.price || 0)}
                  verdict={analysis.verdict}
                  similarCount={analysis.similarCount}
                  maxSimilarity={analysis.maxSimilarity}
                  compatibleCount={analysis.compatibleCount || 0}
                  estimatedCpw10Wears={analysis.estimatedCpw10Wears ?? null}
                  partnerInsight={analysis.partnerInsight ?? null}
                  similarItems={similarItems}
                  selectedPairingIdx={selectedPairingIdx}
                  selectedPairingLabel={
                    activePairing
                      ? localizePairingLabel(activePairing.label, selectedPairingIdx, lang)
                      : undefined
                  }
                  selectedPairingGarmentIds={
                    Array.isArray(activePairing?.existingItems)
                      ? activePairing.existingItems
                          .map((g) => Number(g.id))
                          .filter((id) => Number.isSafeInteger(id) && id > 0)
                      : []
                  }
                  decisionPassed={decisionStatus?.type === 'skip'}
                  awardedXp={visibleAwardedSkipXp}
                  garments={garments}
                  lang={lang === 'en' ? 'en' : 'ko'}
                  busy={decisionBusy !== null || comparedInputsChanged}
                  onSkipDecision={handleSkipDecision}
                  onTrySelectedPairing={onTryInStudio ? triggerStudioTryWithSelectedPairing : undefined}
                  onHighlightSimilarGarment={(gid) => {
                    const target =
                      document.querySelector(`[data-store-check-similar-card="${gid}"]`) ||
                      document.querySelector('[data-store-check-pairing-section="true"]');
                    target?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                  }}
                />
              ) : null}

              {decisionStatus ? (
                <div
                  className="store-check-confirm-banner"
                  role={
                    decisionStatus.type === 'error' || decisionStatus.type === 'decision_error'
                      ? 'alert'
                      : 'status'
                  }
                  data-store-check-decision-confirm={decisionStatus.type}
                >
                  {decisionStatus.type === 'queued' || decisionStatus.type === 'local_only' ? (
                    <Clock size={16} aria-hidden="true" />
                  ) : decisionStatus.type === 'error' || decisionStatus.type === 'decision_error' ? (
                    <RotateCcw size={16} aria-hidden="true" />
                  ) : (
                    <Check size={16} aria-hidden="true" />
                  )}
                  <span>{decisionStatus.message}</span>
                </div>
              ) : null}

              {/* Quick Utility Row: Retake / Edit Details */}
              <div className="store-check-utility-row">
                <button
                  type="button"
                  className="store-check-floating-pill"
                  onClick={() => {
                    triggerHaptic('selection');
                    resetForNewCheck();
                  }}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>{tx(lang, '다른 옷 찍기', 'Check Another')}</span>
                </button>
                <button
                  type="button"
                  className={`store-check-floating-pill ${adjustOpen ? 'is-active' : ''}`}
                  aria-expanded={adjustOpen}
                  onClick={() => {
                    triggerHaptic('selection');
                    setAdjustOpen((prev) => !prev);
                  }}
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  <span>{tx(lang, '분류·가격 수정', 'Edit Details')}</span>
                </button>
              </div>

              {adjustOpen ? (
                <div className="store-check-adjust-box">
                  <div className="store-check-chip-row" role="group" aria-label={tx(lang, '카테고리 선택', 'Select category')}>
                    {QUICK_CATEGORY_OPTIONS.map((opt) => {
                      const active = selectedCategory === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={active}
                          className={`store-check-chip ${active ? 'is-active' : ''}`}
                          onClick={() => {
                            categoryTouchedRef.current = true;
                            setSelectedCategory(opt.key);
                            setSubcategory(opt.defaultSubcategory);
                          }}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      );
                    })}
                  </div>
                  <div className="store-check-input-row">
                    <input
                      type="text"
                      maxLength={120}
                      className="store-check-input"
                      value={candidateName}
                      onChange={(ev) => {
                        nameTouchedRef.current = true;
                        setCandidateName(ev.target.value);
                      }}
                      placeholder={tx(lang, '옷 이름', 'Item name')}
                      aria-label={tx(lang, '옷 이름', 'Item name')}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={12}
                      className="store-check-input tabular-nums"
                      value={priceInput}
                      onChange={(ev) => setPriceInput(ev.target.value.replace(/[^0-9]/g, ''))}
                      placeholder={tx(lang, '가격 (원)', 'Price KRW')}
                      aria-label={tx(lang, '가격 (원)', 'Price KRW')}
                    />
                  </div>
                  <button
                    type="button"
                    className="store-check-btn-secondary"
                    onClick={() => void handleRecompare()}
                  >
                    <span>{tx(lang, '이 조건으로 다시 비교', 'Compare Again')}</span>
                  </button>
                </div>
              ) : null}

              {/* Middle Section: Similar Owned Garments Story Rail */}
              <section className="store-check-section" data-store-check-similar-section="true">
                <div className="store-check-section-head">
                  <h3 className="store-check-section-title">
                    {tx(lang, '내 옷장 비슷한 옷', 'Similar in Your Closet')}
                  </h3>
                  <span className="store-check-section-count tabular-nums">
                    {tx(lang, `${similarItems.length}벌`, `${similarItems.length} items`)}
                  </span>
                </div>

                {similarItems.length > 0 ? (
                  <div className="store-check-similar-rail">
                    {similarItems.map((item) => {
                      const simPct = Math.round(Number(item.similarity) || 0);
                      const wearCount = Math.max(0, Number(item.wear_count) || 0);
                      const itemTitle = localizeGarmentName(item.name, lang);
                      const sleeperSuffix =
                        wearCount === 0 ? tx(lang, ' · 잠자는 옷', ' · Unworn') : '';
                      return (
                        <article
                          key={item.id}
                          className="store-check-item-card"
                          data-store-check-similar-card={item.id}
                        >
                          <div className="store-check-item-media">
                            <img
                              src={resolveAssetUrl(item.image_url, item.category, item.subcategory)}
                              alt={itemTitle}
                              className="store-check-item-img"
                              loading="lazy"
                            />
                            <span
                              className={`store-check-sim-badge tabular-nums ${simPct >= 80 ? 'is-high' : ''}`}
                            >
                              {simPct}%
                            </span>
                          </div>
                          <div className="store-check-item-meta">
                            <span className="store-check-item-name">{itemTitle}</span>
                            <span className="store-check-item-wear tabular-nums">
                              {tx(lang, `${wearCount}회 착용`, `Worn ${wearCount}×`)}
                              {sleeperSuffix}
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ) : isUnknownVerdict ? (
                  <div className="store-check-empty-box">
                    {isPartialUncompared
                      ? tx(
                          lang,
                          '비교한 옷 가운데 비슷한 옷은 없었어요.',
                          'No close match among the compared clothes.'
                        )
                      : tx(
                          lang,
                          '비교하지 못했어요. 옷장이나 옷 종류를 확인한 뒤 다시 비교해 주세요.',
                          'Could not compare. Check your closet or item type and try again.'
                        )}
                  </div>
                ) : (
                  <div className="store-check-empty-box">
                    {tx(
                      lang,
                      '비슷한 옷이 없어요. 지금 옷장과 겹치지 않는 스타일이에요.',
                      'No closely matching items found in your closet.'
                    )}
                  </div>
                )}
              </section>

              {/* Lower Section: Selectable Pairing Outfits Story Rail */}
              <section className="store-check-section" data-store-check-pairing-section="true">
                <div className="store-check-section-head">
                  <h3 className="store-check-section-title">
                    {tx(lang, '내 옷과 어울리는 코디', 'Outfits with Your Closet')}
                  </h3>
                  {onTryInStudio ? (
                    <button
                      type="button"
                      className="store-check-btn-secondary"
                      data-store-check-try-studio-btn="true"
                      style={{
                        minHeight: 36,
                        padding: '0 12px',
                        fontSize: 12,
                        fontWeight: 600,
                        flex: '0 0 auto',
                      }}
                      onClick={triggerStudioTryWithSelectedPairing}
                    >
                      <span>{tx(lang, '내 옷과 바로 입어보기', 'Try with My Closet')}</span>
                    </button>
                  ) : null}
                </div>

                {pairingOutfits.length > 0 ? (
                  <div className="store-check-pairing-rail">
                    {pairingOutfits.map((outfit, idx) => {
                      const items = Array.isArray(outfit.existingItems)
                        ? outfit.existingItems
                        : [];
                      const outfitTitle = localizePairingLabel(outfit.label, idx, lang);
                      const isSelected = idx === selectedPairingIdx;
                      return (
                        <button
                          key={outfit.key || `pair-${idx}`}
                          type="button"
                          aria-pressed={isSelected}
                          className={`store-check-pairing-card editorial-story-card is-selectable ${isSelected ? 'is-selected' : ''}`}
                          data-store-check-pairing-card={outfit.key || idx}
                          onClick={() => {
                            triggerHaptic('selection');
                            setSelectedPairingIdx(idx);
                          }}
                        >
                          <div className="store-check-pairing-thumbs">
                            {items.slice(0, 3).map((g, gIdx) => (
                              <div
                                key={`${outfit.key}-${g.id ?? gIdx}`}
                                className="store-check-pairing-thumb"
                              >
                                <img
                                  src={resolveAssetUrl(g.image_url, g.category, g.subcategory)}
                                  alt={localizeGarmentName(g.name || '', lang)}
                                  loading="lazy"
                                />
                              </div>
                            ))}
                          </div>
                          <div className="store-check-pairing-meta">
                            <span className="store-check-pairing-title">{outfitTitle}</span>
                            <span className="store-check-pairing-owned tabular-nums">
                              {tx(lang, `보유 ${items.length}벌`, `${items.length} owned`)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="store-check-empty-box">
                    {tx(
                      lang,
                      '옷장에 다른 카테고리 옷을 추가하면 어울리는 코디 조합을 바로 보여드려요.',
                      'Add items in other categories to preview outfit pairings.'
                    )}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Sticky Bottom 2-Button Decision Bar (Visible on Result Step) */}
        {viewTab === 'check' && analysis && !analyzing ? (
          <footer className="store-check-sticky-bar" data-store-check-decision-bar="true">
            {comparedInputsChanged ? (
              <p className="store-check-stale-note" role="status">
                {tx(lang, '바꾼 내용으로 다시 비교해 주세요.', 'Compare again with your changes.')}
              </p>
            ) : null}
            <button
              type="button"
              className="store-check-btn-secondary"
              data-store-check-skip-btn="true"
              disabled={comparedInputsChanged || decisionBusy !== null || (decisionStatus !== null && decisionStatus.type !== 'error')}
              onClick={() => void handleSkipDecision()}
            >
              {decisionBusy === 'skip' ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : null}
              <span>{tx(lang, '안 살게요', 'Skip it')}</span>
            </button>
            <button
              type="button"
              className="store-check-btn-primary"
              data-store-check-bought-btn="true"
              disabled={
                comparedInputsChanged ||
                decisionBusy !== null ||
                decisionStatus?.type === 'bought' ||
                decisionStatus?.type === 'queued'
              }
              onClick={() => void handleRegisterBought()}
            >
              {decisionBusy === 'bought' ? (
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              ) : null}
              <span>
                {decisionStatus?.type === 'decision_error'
                  ? tx(lang, '확인 기록 다시 저장', 'Retry Check Record')
                  : tx(lang, '구매 완료 · 옷장 등록', 'Bought · Add to Closet')}
              </span>
            </button>
          </footer>
        ) : null}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
}
