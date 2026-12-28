import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Barcode,
  Camera,
  Check,
  ChevronLeft,
  Clipboard,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  ReceiptText,
  RefreshCw,
  Ruler,
  ScanLine,
  ShieldCheck,
  Store,
  Tag,
  X,
} from 'lucide-react';
import {
  clearAiConsentDeclineCooldown,
  isAiConsentRequiredError,
} from '../services/aiConsentGate.ts';
import { isDefiniteClientRefusal } from '../services/batchUploadRows.ts';
import { apiFetch } from '../utils/api.ts';
import {
  getVisionQuotaExceededMessage,
  isVisionQuotaExceededError,
} from '../utils/visionQuotaNotice.ts';
import { generateClientMutationId } from '../utils/offlineSync.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import { detectBarcodeFromImageDataUrl } from '../utils/barcodeScanner.ts';
import {
  extractSizeMeasurements,
  formatMeasurementEntries,
  getAcquisitionBadgeLabel,
} from '../shared/garmentAcquisition.js';
import LivePossessionCamera from './camera/LivePossessionCamera.tsx';
import { AI_CONSENT_REFUSED_COPY } from './common/aiConsentCopy.ts';
import '../styles/garmentAcquisition.css';

const SCREENSHOT_SLOTS = [
  { key: 'main', required: true, ko: '대표 상품 화면', en: 'Main product page', hintKo: '상품 사진과 이름, 가격', hintEn: 'Photo, title & price' },
  { key: 'back', required: false, ko: '뒷면 사진 화면', en: 'Back view', hintKo: '뒷모습 이미지 (선택)', hintEn: 'Back photo (optional)' },
  { key: 'size', required: false, ko: '사이즈 실측표', en: 'Size chart', hintKo: '실측 cm 표 (선택)', hintEn: 'Measurements (optional)' },
  { key: 'care', required: false, ko: '소재와 세탁 정보', en: 'Fabric & care', hintKo: '소재 혼용률, 세탁법 (선택)', hintEn: 'Composition & care' },
];

function compressUploadedImage(file, maxEdge = 1440, quality = 0.86) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('이미지 파일을 읽지 못했어요.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('지원하지 않는 이미지 형식이에요.'));
      img.onload = () => {
        const scale = Math.min(1, maxEdge / Math.max(img.width, img.height, 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export default function NewAcquisitionWizard({
  wishlistClosetKey,
  realClosetKey,
  fallbackClosetKey,
  defaultSaveTarget = 'closet',
  lang = 'ko',
  initialDraft = null,
  onDraftChange,
  onSavingChange,
  onBackToChoice,
  onSwitchToExisting,
  onRegistered,
  onClose,
  showToast,
}) {
  const isEn = lang === 'en';
  const [channel, setChannel] = useState(() =>
    initialDraft?.channel === 'online' ? 'online' : 'offline'
  ); // 'offline' | 'online'
  const [onlineInputMode, setOnlineInputMode] = useState(() =>
    initialDraft?.onlineInputMode === 'capture' ? 'capture' : 'url'
  ); // 'url' | 'capture'

  // Offline tag/barcode state
  const [tagPrimaryImg, setTagPrimaryImg] = useState(() => initialDraft?.tagPrimaryImg ?? null);
  const [tagSecondaryImg, setTagSecondaryImg] = useState(() => initialDraft?.tagSecondaryImg ?? null);
  const [detectedBarcode, setDetectedBarcode] = useState(() => initialDraft?.detectedBarcode ?? '');
  const [manualQuery, setManualQuery] = useState(() => initialDraft?.manualQuery ?? '');

  // Online URL & capture state
  const [productUrl, setProductUrl] = useState(() => initialDraft?.productUrl ?? '');
  const [captureSourceUrl, setCaptureSourceUrl] = useState(
    () => initialDraft?.captureSourceUrl ?? ''
  );
  const [captureNotice, setCaptureNotice] = useState(() => initialDraft?.captureNotice ?? '');
  const [screenshots, setScreenshots] = useState(() => ({
    main: initialDraft?.screenshots?.main ?? null,
    back: initialDraft?.screenshots?.back ?? null,
    size: initialDraft?.screenshots?.size ?? null,
    care: initialDraft?.screenshots?.care ?? null,
  }));

  // Lookup & Review state
  const [busy, setBusy] = useState(false);
  const [preparingPhotoCount, setPreparingPhotoCount] = useState(0);
  const preparingPhoto = preparingPhotoCount > 0;
  const [errorMsg, setErrorMsg] = useState('');
  const [consentNotice, setConsentNotice] = useState(false);
  const [lookupToken, setLookupToken] = useState(() => initialDraft?.lookupToken ?? '');
  const [snapshot, setSnapshot] = useState(() => initialDraft?.snapshot ?? null);
  const [duplicateCheck, setDuplicateCheck] = useState(() => initialDraft?.duplicateCheck ?? null);
  const [unconfirmedReason, setUnconfirmedReason] = useState(
    () => initialDraft?.unconfirmedReason ?? ''
  );
  const [suggestionFields, setSuggestionFields] = useState(
    () => initialDraft?.suggestionFields ?? null
  );
  const [selectedSize, setSelectedSize] = useState(() => initialDraft?.selectedSize ?? '');
  const [sizeMode, setSizeMode] = useState(() => {
    if (
      initialDraft?.sizeMode === 'official' ||
      initialDraft?.sizeMode === 'custom' ||
      initialDraft?.sizeMode === 'none'
    ) {
      return initialDraft.sizeMode;
    }
    const draftSizes = Array.isArray(initialDraft?.snapshot?.available_sizes)
      ? initialDraft.snapshot.available_sizes
      : [];
    const draftSize = String(initialDraft?.selectedSize ?? '').trim();
    if (draftSizes.length === 0 && initialDraft?.snapshot) return 'custom';
    if (draftSize && draftSizes.length > 0) {
      const inOfficial = draftSizes.some(
        (s) => String(s).toUpperCase() === draftSize.toUpperCase()
      );
      return inOfficial ? 'official' : 'custom';
    }
    return 'official';
  });
  const [personalNote, setPersonalNote] = useState(() => initialDraft?.personalNote ?? '');
  const [saveTarget, setSaveTarget] = useState(() => {
    if (initialDraft?.saveTarget === 'closet' || initialDraft?.saveTarget === 'wishlist') {
      return initialDraft.saveTarget === 'wishlist' && !wishlistClosetKey
        ? 'closet'
        : initialDraft.saveTarget;
    }
    return defaultSaveTarget === 'wishlist' && Boolean(wishlistClosetKey) ? 'wishlist' : 'closet';
  });
  const savingToWishlist = saveTarget === 'wishlist' && Boolean(wishlistClosetKey);
  const [proofMode, setProofMode] = useState(() =>
    initialDraft?.proofMode === 'receipt' ? 'receipt' : 'live_camera'
  ); // 'live_camera' | 'receipt'
  const [liveCameraOpen, setLiveCameraOpen] = useState(false);
  const [liveCaptureProof, setLiveCaptureProof] = useState(
    () => initialDraft?.liveCaptureProof ?? null
  );
  const [receiptImageData, setReceiptImageData] = useState(
    () => initialDraft?.receiptImageData ?? ''
  );
  const [saving, setSaving] = useState(false);
  const [saveIdempotencyKey, setSaveIdempotencyKey] = useState(
    () => initialDraft?.saveIdempotencyKey ?? ''
  );
  const savingRef = useRef(false);
  const saveIdempotencyKeyRef = useRef(initialDraft?.saveIdempotencyKey ?? '');

  const onSavingChangeRef = useRef(onSavingChange);
  useEffect(() => {
    onSavingChangeRef.current = onSavingChange;
  }, [onSavingChange]);

  const onDraftChangeRef = useRef(onDraftChange);
  useEffect(() => {
    onDraftChangeRef.current = onDraftChange;
  }, [onDraftChange]);

  useEffect(() => {
    if (saving) return;
    onDraftChangeRef.current?.({
      channel,
      onlineInputMode,
      tagPrimaryImg,
      tagSecondaryImg,
      detectedBarcode,
      manualQuery,
      productUrl,
      captureSourceUrl,
      captureNotice,
      screenshots,
      lookupToken,
      snapshot,
      duplicateCheck,
      unconfirmedReason,
      suggestionFields,
      selectedSize,
      sizeMode,
      personalNote,
      saveTarget,
      proofMode,
      liveCaptureProof,
      receiptImageData,
      saveIdempotencyKey,
    });
  }, [
    saving,
    channel,
    onlineInputMode,
    tagPrimaryImg,
    tagSecondaryImg,
    detectedBarcode,
    manualQuery,
    productUrl,
    captureSourceUrl,
    captureNotice,
    screenshots,
    lookupToken,
    snapshot,
    duplicateCheck,
    unconfirmedReason,
    suggestionFields,
    selectedSize,
    sizeMode,
    personalNote,
    saveTarget,
    proofMode,
    liveCaptureProof,
    receiptImageData,
    saveIdempotencyKey,
  ]);

  const tagPrimaryRef = useRef(null);
  const tagSecondaryRef = useRef(null);
  const receiptInputRef = useRef(null);
  const shotInputRefs = useRef({});
  const mountedRef = useRef(true);
  const lookupSeqRef = useRef(0);
  const tagPhotoSeqRef = useRef({ primary: 0, secondary: 0 });
  const screenshotSeqRef = useRef({ main: 0, back: 0, size: 0, care: 0 });
  const tagBarcodeBySlotRef = useRef({ primary: '', secondary: '' });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      onSavingChangeRef.current?.(false);
      lookupSeqRef.current += 1;
      tagPhotoSeqRef.current.primary += 1;
      tagPhotoSeqRef.current.secondary += 1;
      screenshotSeqRef.current.main += 1;
      screenshotSeqRef.current.back += 1;
      screenshotSeqRef.current.size += 1;
      screenshotSeqRef.current.care += 1;
    };
  }, []);

  const invalidatePendingLookup = () => {
    lookupSeqRef.current += 1;
    setBusy(false);
  };

  const clearSlotBarcode = (slot) => {
    const slotKey = slot === 'primary' ? 'primary' : 'secondary';
    const otherKey = slotKey === 'primary' ? 'secondary' : 'primary';
    const prevSlotBarcode = tagBarcodeBySlotRef.current[slotKey];
    tagBarcodeBySlotRef.current[slotKey] = '';
    const otherBarcode = tagBarcodeBySlotRef.current[otherKey] || '';
    setDetectedBarcode((curr) => {
      if (otherBarcode && (curr === prevSlotBarcode || !curr)) return otherBarcode;
      if (prevSlotBarcode && curr === prevSlotBarcode) return '';
      if (!prevSlotBarcode && !otherBarcode) return '';
      return curr;
    });
  };

  const resetResult = () => {
    invalidatePendingLookup();
    saveIdempotencyKeyRef.current = '';
    setSaveIdempotencyKey('');
    setLookupToken('');
    setSnapshot(null);
    setDuplicateCheck(null);
    setUnconfirmedReason('');
    setSuggestionFields(null);
    setSelectedSize('');
    setSizeMode('official');
    setLiveCaptureProof(null);
    setReceiptImageData('');
    setLiveCameraOpen(false);
    setErrorMsg('');
  };

  const applyLookupSuccess = (token, snap, dup) => {
    saveIdempotencyKeyRef.current = '';
    setSaveIdempotencyKey('');
    setLookupToken(token);
    setSnapshot(snap);
    setDuplicateCheck(dup || null);
    setUnconfirmedReason('');
    setSuggestionFields(null);
    const sizes = Array.isArray(snap?.available_sizes) ? snap.available_sizes : [];
    const tagSize = String(snap?.detected_tag_size || '').trim();
    const matchedTagSize =
      tagSize && sizes.find((s) => s.toUpperCase() === tagSize.toUpperCase());
    if (sizes.length === 0) {
      setSizeMode('custom');
      setSelectedSize(tagSize.slice(0, 32));
    } else if (matchedTagSize) {
      setSizeMode('official');
      setSelectedSize(matchedTagSize);
    } else if (sizes.length === 1) {
      setSizeMode('official');
      setSelectedSize(sizes[0]);
    } else {
      setSizeMode('official');
      setSelectedSize('');
    }
    setErrorMsg('');
  };

  const applyUnconfirmedSuggestion = (snap, dup, reason = '') => {
    saveIdempotencyKeyRef.current = '';
    setSaveIdempotencyKey('');
    setLookupToken('');
    setSnapshot(snap);
    setDuplicateCheck(dup || null);
    setUnconfirmedReason(reason || '');
    const sizes = Array.isArray(snap?.available_sizes) ? snap.available_sizes : [];
    const tagSize = String(snap?.detected_tag_size || '').trim();
    setSizeMode('custom');
    setSelectedSize((tagSize || (sizes.length === 1 ? sizes[0] : '')).slice(0, 32));
    setSuggestionFields({
      official_name: String(snap?.official_name || ''),
      brand: String(snap?.brand || ''),
      category: String(snap?.category || ''),
      color_name: String(snap?.color_name || ''),
      fabric: String(snap?.fabric || ''),
      product_code: String(snap?.product_code || ''),
      barcode: String(snap?.barcode || ''),
      material_composition: String(snap?.material_composition || ''),
      care_tip: String(snap?.care_tip || ''),
      retail_price_krw:
        Number(snap?.retail_price_krw) > 0 ? String(Number(snap.retail_price_krw)) : '',
    });
    setErrorMsg('');
  };

  const handleTagPhotoFile = async (slot, file) => {
    if (!file) return;
    const slotKey = slot === 'primary' ? 'primary' : 'secondary';
    const slotSeq = tagPhotoSeqRef.current[slotKey] + 1;
    tagPhotoSeqRef.current[slotKey] = slotSeq;
    invalidatePendingLookup();
    clearSlotBarcode(slotKey);
    setErrorMsg('');
    setPreparingPhotoCount((c) => c + 1);
    try {
      const dataUrl = await compressUploadedImage(file, 1440, 0.88);
      if (!mountedRef.current || tagPhotoSeqRef.current[slotKey] !== slotSeq) return;
      invalidatePendingLookup();
      if (slotKey === 'primary') {
        setTagPrimaryImg(dataUrl);
      } else {
        setTagSecondaryImg(dataUrl);
      }
      const barcodeRes = await detectBarcodeFromImageDataUrl(dataUrl);
      if (!mountedRef.current || tagPhotoSeqRef.current[slotKey] !== slotSeq) return;
      if (barcodeRes?.rawValue) {
        invalidatePendingLookup();
        tagBarcodeBySlotRef.current[slotKey] = barcodeRes.rawValue;
        setDetectedBarcode(barcodeRes.rawValue);
        showToast?.(
          tx(
            lang,
            `바코드를 읽었어요 (${barcodeRes.rawValue})`,
            `Barcode scanned (${barcodeRes.rawValue})`
          )
        );
      }
    } catch (err) {
      if (!mountedRef.current || tagPhotoSeqRef.current[slotKey] !== slotSeq) return;
      setErrorMsg(err?.message || tx(lang, '사진을 불러오지 못했어요.', 'Failed to read photo.'));
    } finally {
      if (mountedRef.current) {
        setPreparingPhotoCount((c) => Math.max(0, c - 1));
      }
    }
  };

  const handleRunOfflineLookup = async () => {
    if (preparingPhoto) return;
    const tagImages = [tagPrimaryImg, tagSecondaryImg].filter(Boolean);
    if (tagImages.length === 0 && !detectedBarcode.trim() && !manualQuery.trim()) {
      setErrorMsg(
        tx(
          lang,
          '상품 택이나 바코드 사진을 올리거나 품번을 입력해 주세요.',
          'Upload a tag or barcode photo, or enter a style code.'
        )
      );
      return;
    }
    const seq = ++lookupSeqRef.current;
    clearAiConsentDeclineCooldown();
    triggerHaptic('selection');
    setBusy(true);
    setErrorMsg('');
    setConsentNotice(false);
    try {
      const res = await apiFetch('/garments/tag-inspect', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: realClosetKey || fallbackClosetKey || undefined,
          tag_images: tagImages,
          detected_barcode: detectedBarcode.trim(),
          manual_query: manualQuery.trim(),
          lang,
        }),
      });
      if (!mountedRef.current || lookupSeqRef.current !== seq) return;
      if (res?.found && res?.official_lookup_token && res?.snapshot && res?.confirmed !== false) {
        applyLookupSuccess(res.official_lookup_token, res.snapshot, res.duplicate_check);
        triggerHaptic('medium');
      } else if (res?.found && res?.snapshot && res?.confirmed === false) {
        applyUnconfirmedSuggestion(res.snapshot, res.duplicate_check, String(res.reason || ''));
        triggerHaptic('selection');
      } else {
        setErrorMsg(
          res?.reason ||
            tx(
              lang,
              '인터넷에서 일치하는 공식 상품을 찾지 못했어요. 품번을 직접 입력하거나 기존 옷 등록으로 전환해 보세요.',
              'No matching official product found. Enter the style code or switch to owned item registration.'
            )
        );
      }
    } catch (err) {
      if (!mountedRef.current || lookupSeqRef.current !== seq) return;
      if (isAiConsentRequiredError(err)) {
        setConsentNotice(true);
        setErrorMsg(
          tx(
            lang,
            AI_CONSENT_REFUSED_COPY.garmentManual.ko,
            AI_CONSENT_REFUSED_COPY.garmentManual.en
          )
        );
        return;
      }
      if (isVisionQuotaExceededError(err)) {
        setErrorMsg(getVisionQuotaExceededMessage(err, lang));
        return;
      }
      setErrorMsg(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '공식 정보를 조회하지 못했어요.', 'Official lookup failed.')
      );
    } finally {
      if (mountedRef.current && lookupSeqRef.current === seq) {
        setBusy(false);
      }
    }
  };

  const handlePasteUrl = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const text = (await navigator.clipboard.readText()).trim();
        if (text) {
          invalidatePendingLookup();
          setCaptureSourceUrl('');
          setProductUrl(text);
          triggerHaptic('selection');
          return;
        }
      }
    } catch {
      // clipboard permission denied
    }
    showToast?.(
      tx(lang, '입력창을 길게 눌러 링크를 붙여넣어 주세요.', 'Paste the product link into the field.')
    );
  };

  const handleRunOnlineUrlLookup = async () => {
    const trimmed = productUrl.trim();
    if (!trimmed.startsWith('https://')) {
      setErrorMsg(
        tx(lang, 'https://로 시작하는 쇼핑몰 상품 링크를 넣어주세요.', 'Enter a valid https:// product link.')
      );
      return;
    }
    const seq = ++lookupSeqRef.current;
    clearAiConsentDeclineCooldown();
    triggerHaptic('selection');
    setBusy(true);
    setErrorMsg('');
    setConsentNotice(false);
    setCaptureNotice('');
    try {
      const res = await apiFetch('/garments/url-ingest', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: realClosetKey || fallbackClosetKey || undefined,
          url: trimmed,
          lang,
        }),
      });
      if (!mountedRef.current || lookupSeqRef.current !== seq) return;
      if (res?.status === 'ready' && res?.official_lookup_token && res?.snapshot && res?.confirmed !== false) {
        setCaptureSourceUrl('');
        applyLookupSuccess(res.official_lookup_token, res.snapshot, res.duplicate_check);
        triggerHaptic('medium');
      } else if (res?.status === 'ready' && res?.snapshot && res?.confirmed === false) {
        setCaptureSourceUrl('');
        applyUnconfirmedSuggestion(res.snapshot, res.duplicate_check, String(res.reason || ''));
        triggerHaptic('selection');
      } else if (res?.status === 'requires_capture') {
        setCaptureSourceUrl(trimmed);
        setCaptureNotice(
          res.message ||
            tx(
              lang,
              '로그인이 필요하거나 접근이 제한된 사이트예요. 상품 화면을 캡처해 올려주세요.',
              'This store requires login or restricts direct access. Upload screenshots of the product page.'
            )
        );
        setOnlineInputMode('capture');
      } else {
        setCaptureSourceUrl('');
        setErrorMsg(
          tx(lang, '링크에서 정보를 읽지 못했어요. 화면 캡처로 올려주세요.', 'Could not read the link. Upload screenshots instead.')
        );
        setOnlineInputMode('capture');
      }
    } catch (err) {
      if (!mountedRef.current || lookupSeqRef.current !== seq) return;
      if (isAiConsentRequiredError(err)) {
        setConsentNotice(true);
        setErrorMsg(
          tx(
            lang,
            AI_CONSENT_REFUSED_COPY.garmentManual.ko,
            AI_CONSENT_REFUSED_COPY.garmentManual.en
          )
        );
        return;
      }
      if (isVisionQuotaExceededError(err)) {
        setErrorMsg(getVisionQuotaExceededMessage(err, lang));
        return;
      }
      setErrorMsg(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '링크를 분석하지 못했어요.', 'Could not analyze link.')
      );
    } finally {
      if (mountedRef.current && lookupSeqRef.current === seq) {
        setBusy(false);
      }
    }
  };

  const handleScreenshotFile = async (slotKey, file) => {
    if (!file) return;
    const key =
      slotKey === 'back' || slotKey === 'size' || slotKey === 'care' ? slotKey : 'main';
    const nextSeq = screenshotSeqRef.current[key] + 1;
    screenshotSeqRef.current[key] = nextSeq;
    invalidatePendingLookup();
    setErrorMsg('');
    setPreparingPhotoCount((c) => c + 1);
    try {
      const dataUrl = await compressUploadedImage(file, 1440, 0.86);
      if (!mountedRef.current || screenshotSeqRef.current[key] !== nextSeq) return;
      invalidatePendingLookup();
      setScreenshots((prev) => ({ ...prev, [key]: dataUrl }));
    } catch (err) {
      if (!mountedRef.current || screenshotSeqRef.current[key] !== nextSeq) return;
      setErrorMsg(err?.message || tx(lang, '캡처 이미지를 불러오지 못했어요.', 'Failed to load screenshot.'));
    } finally {
      if (mountedRef.current) {
        setPreparingPhotoCount((c) => Math.max(0, c - 1));
      }
    }
  };

  const handleRunScreenshotIngest = async () => {
    if (preparingPhoto) return;
    const orderedShots = [
      screenshots.main,
      screenshots.back,
      screenshots.size,
      screenshots.care,
    ].filter(Boolean);
    if (orderedShots.length === 0) {
      setErrorMsg(
        tx(lang, '대표 상품 화면 캡처를 1장 이상 올려주세요.', 'Upload at least one product screenshot.')
      );
      return;
    }
    const seq = ++lookupSeqRef.current;
    clearAiConsentDeclineCooldown();
    triggerHaptic('selection');
    setBusy(true);
    setErrorMsg('');
    setConsentNotice(false);
    try {
      const res = await apiFetch('/garments/screenshot-ingest', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: realClosetKey || fallbackClosetKey || undefined,
          screenshots: orderedShots,
          source_url: captureSourceUrl || '',
          lang,
        }),
      });
      if (!mountedRef.current || lookupSeqRef.current !== seq) return;
      if (res?.found && res?.official_lookup_token && res?.snapshot && res?.confirmed !== false) {
        applyLookupSuccess(res.official_lookup_token, res.snapshot, res.duplicate_check);
        triggerHaptic('medium');
      } else if (res?.found && res?.snapshot && res?.confirmed === false) {
        applyUnconfirmedSuggestion(res.snapshot, res.duplicate_check, String(res.reason || ''));
        triggerHaptic('selection');
      } else {
        setErrorMsg(
          res?.reason ||
            tx(
              lang,
              '캡처에서 상품 정보를 충분히 읽지 못했어요. 상품 사진과 이름이 보이게 다시 캡처해 주세요.',
              'Could not extract product details. Make sure the product photo and title are clearly visible.'
            )
        );
      }
    } catch (err) {
      if (!mountedRef.current || lookupSeqRef.current !== seq) return;
      if (isAiConsentRequiredError(err)) {
        setConsentNotice(true);
        setErrorMsg(
          tx(
            lang,
            AI_CONSENT_REFUSED_COPY.garmentManual.ko,
            AI_CONSENT_REFUSED_COPY.garmentManual.en
          )
        );
        return;
      }
      if (isVisionQuotaExceededError(err)) {
        setErrorMsg(getVisionQuotaExceededMessage(err, lang));
        return;
      }
      setErrorMsg(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '캡처 분석 중 오류가 발생했어요.', 'Screenshot analysis failed.')
      );
    } finally {
      if (mountedRef.current && lookupSeqRef.current === seq) {
        setBusy(false);
      }
    }
  };

  const isUnconfirmedSuggestion = Boolean(
    snapshot && (!lookupToken || snapshot.official_locked === false)
  );
  const availableSizes = Array.isArray(snapshot?.available_sizes)
    ? snapshot.available_sizes
    : [];
  const hasValidSize = sizeMode === 'none' || Boolean(selectedSize.trim());
  const suggestionName = String(
    suggestionFields?.official_name ?? snapshot?.official_name ?? ''
  );
  const suggestionCategory = String(suggestionFields?.category ?? snapshot?.category ?? '');
  const canSaveSuggestion = Boolean(
    suggestionName.trim() && suggestionCategory.trim() && hasValidSize
  );

  const selectedMeasurements = useMemo(() => {
    if (!snapshot || isUnconfirmedSuggestion || sizeMode !== 'official' || !selectedSize) return [];
    const metrics = extractSizeMeasurements(snapshot.size_chart || {}, selectedSize);
    return formatMeasurementEntries({ unit: 'cm', selected_size: selectedSize, metrics }, lang);
  }, [snapshot, isUnconfirmedSuggestion, sizeMode, selectedSize, lang]);

  const handleReceiptFile = async (file) => {
    if (!file) return;
    setErrorMsg('');
    try {
      const dataUrl = await compressUploadedImage(file, 1440, 0.86);
      setReceiptImageData(dataUrl);
      triggerHaptic('selection');
    } catch (err) {
      setErrorMsg(
        err?.message || tx(lang, '영수증 이미지를 불러오지 못했어요.', 'Could not read receipt photo.')
      );
    }
  };

  const hasClosetOwnershipProof =
    proofMode === 'live_camera'
      ? Boolean(liveCaptureProof?.captureProofToken)
      : Boolean(receiptImageData);

  const handleSaveOfficialItem = async () => {
    if (savingRef.current) return;
    if (!snapshot || (!lookupToken && !isUnconfirmedSuggestion)) return;
    if (isUnconfirmedSuggestion) {
      if (!suggestionName.trim()) {
        setErrorMsg(tx(lang, '상품명을 입력해 주세요.', 'Enter a product name.'));
        return;
      }
      if (!suggestionCategory.trim()) {
        setErrorMsg(tx(lang, '카테고리를 선택해 주세요.', 'Select a category.'));
        return;
      }
    }
    if (!hasValidSize) {
      setErrorMsg(
        availableSizes.length === 0 || sizeMode === 'custom'
          ? tx(
              lang,
              '사이즈를 입력하거나 없음을 선택해 주세요.',
              'Enter a size or choose No size.'
            )
          : tx(lang, '사이즈를 먼저 선택해 주세요.', 'Select a size first.')
      );
      return;
    }
    if (!isUnconfirmedSuggestion && !savingToWishlist && !hasClosetOwnershipProof) {
      setErrorMsg(
        proofMode === 'live_camera'
          ? tx(
              lang,
              '내 옷장에 저장하려면 라이브 카메라로 실물을 1회 촬영해 주세요.',
              'Take one quick live camera photo to save directly to your closet.'
            )
          : tx(
              lang,
              '내 옷장에 저장하려면 구매 영수증이나 주문내역 사진을 등록해 주세요.',
              'Attach a purchase receipt or order screenshot to save to your closet.'
            )
      );
      return;
    }

    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    onSavingChangeRef.current?.(true);
    setErrorMsg('');
    const idempotencyKey = saveIdempotencyKeyRef.current || generateClientMutationId();
    saveIdempotencyKeyRef.current = idempotencyKey;
    setSaveIdempotencyKey(idempotencyKey);
    try {
      const targetCloset = savingToWishlist
        ? wishlistClosetKey
        : realClosetKey || fallbackClosetKey;
      const resolvedSizeSource =
        sizeMode === 'none'
          ? 'none'
          : isUnconfirmedSuggestion || sizeMode === 'custom' || availableSizes.length === 0
            ? 'user'
            : 'official';
      const payload = isUnconfirmedSuggestion
        ? {
            closet_owner: targetCloset,
            save_target: savingToWishlist ? 'wishlist' : 'closet',
            unconfirmed_suggestion: true,
            name: suggestionName.trim().slice(0, 120),
            brand: String(suggestionFields?.brand ?? snapshot.brand ?? '').trim().slice(0, 80),
            category: suggestionCategory.trim(),
            subcategory: String(snapshot.subcategory || '').trim(),
            color_name: String(suggestionFields?.color_name ?? snapshot.color_name ?? '')
              .trim()
              .slice(0, 32),
            color_hex: String(snapshot.color_hex || '').trim(),
            fabric: String(suggestionFields?.fabric ?? snapshot.fabric ?? '').trim().slice(0, 48),
            product_code: String(suggestionFields?.product_code ?? snapshot.product_code ?? '')
              .trim()
              .slice(0, 64),
            barcode: String(suggestionFields?.barcode ?? snapshot.barcode ?? '').trim().slice(0, 64),
            material_composition: String(
              suggestionFields?.material_composition ?? snapshot.material_composition ?? ''
            )
              .trim()
              .slice(0, 140),
            care_tip: String(suggestionFields?.care_tip ?? snapshot.care_tip ?? '')
              .trim()
              .slice(0, 240),
            price: Math.max(
              0,
              Number(
                String(suggestionFields?.retail_price_krw ?? snapshot.retail_price_krw ?? '').replace(
                  /[^0-9]/g,
                  ''
                )
              ) || 0
            ),
            size: resolvedSizeSource === 'none' ? '' : selectedSize.trim().slice(0, 32),
            size_source: resolvedSizeSource,
            official_source_url: String(snapshot.official_source_url || '').trim(),
            fit_note: personalNote.trim(),
            memo: personalNote.trim(),
            notes: personalNote.trim(),
            ...(savingToWishlist ? { wishlist_priority: 'medium' } : {}),
          }
        : {
            closet_owner: targetCloset,
            save_target: savingToWishlist ? 'wishlist' : 'closet',
            official_lookup_token: lookupToken,
            size: resolvedSizeSource === 'none' ? '' : selectedSize.trim().slice(0, 32),
            size_source: resolvedSizeSource,
            fit_note: personalNote.trim(),
            memo: personalNote.trim(),
            notes: personalNote.trim(),
            ...(savingToWishlist ? { wishlist_priority: 'medium' } : {}),
          };
      if (!isUnconfirmedSuggestion && !savingToWishlist && proofMode === 'live_camera' && liveCaptureProof) {
        payload.uploadSource = 'live_camera';
        payload.captureProofToken = liveCaptureProof.captureProofToken;
        payload.original_front_data = liveCaptureProof.frameADataUrl;
      } else if (!isUnconfirmedSuggestion && !savingToWishlist && proofMode === 'receipt' && receiptImageData) {
        payload.receipt_image_data = receiptImageData;
      }

      const res = await apiFetch('/garments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify(payload),
      });
      saveIdempotencyKeyRef.current = '';
      setSaveIdempotencyKey('');
      triggerHaptic('medium');
      if (savingToWishlist) {
        showToast?.(
          tx(
            lang,
            '위시리스트에 저장했어요. 구매 후 실물 촬영이나 영수증으로 내 옷장에 옮길 수 있어요.',
            'Saved to your wishlist. Move it to your closet anytime with a live shot or receipt.'
          )
        );
      } else if (isUnconfirmedSuggestion) {
        showToast?.(
          tx(
            lang,
            '내 옷장에 저장했어요. 직접 수정할 수 있는 항목으로 등록되었어요.',
            'Saved to your closet as an editable item.'
          )
        );
      } else if (proofMode === 'live_camera') {
        showToast?.(
          tx(
            lang,
            '공식 정보와 실물 촬영이 함께 저장되었어요. 사파이어 실물 인증 등급이 적용됩니다.',
            'Saved to your closet with live ownership proof. Magic verified grade unlocked.'
          )
        );
      } else if (res?.inspectionMode === 'consent_missing') {
        showToast?.(
          tx(
            lang,
            '옷을 저장했어요. AI 처리에 동의하지 않아 영수증은 확인하지 않았어요.',
            'Item saved. The receipt was not checked because AI processing consent is not granted.'
          )
        );
      } else {
        showToast?.(
          tx(
            lang,
            '구매 영수증으로 내 옷장에 저장했어요. 환불 자동 연동 전까지는 라이브 실물 인증을 권장해요.',
            'Saved with your receipt. Live verification is still recommended since refunds are not tracked yet.'
          )
        );
      }
      onRegistered?.(res?.garment || null, savingToWishlist, res?.xpAwards || null);
      onClose?.();
    } catch (err) {
      if (isDefiniteClientRefusal(err)) {
        saveIdempotencyKeyRef.current = '';
        setSaveIdempotencyKey('');
      }
      setErrorMsg(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '저장에 실패했어요. 다시 시도해 주세요.', 'Failed to save item.')
      );
    } finally {
      savingRef.current = false;
      onSavingChangeRef.current?.(false);
      if (mountedRef.current) setSaving(false);
    }
  };

  // STEP B: Size Selection + Official Spec Review (or editable unconfirmed suggestion) + Duplicate Comparison
  if (snapshot && (lookupToken || isUnconfirmedSuggestion)) {
    const sourceBadge = isUnconfirmedSuggestion
      ? tx(lang, '확인되지 않음', 'Not confirmed')
      : getAcquisitionBadgeLabel(snapshot.acquisition_type, lang);
    const hasDuplicates = Boolean(duplicateCheck && duplicateCheck.similar_count > 0);
    const updateSuggestionField = (fieldKey, val) => {
      setSuggestionFields((prev) => ({ ...(prev || {}), [fieldKey]: val }));
      setErrorMsg('');
    };

    return (
      <div
        className="acq-wizard"
        data-official-review-step="true"
        data-official-unconfirmed={isUnconfirmedSuggestion ? 'true' : 'false'}
      >
        <div className="acq-top-nav">
          <button
            type="button"
            className="acq-back-link"
            onClick={resetResult}
            disabled={saving}
          >
            <ChevronLeft size={15} aria-hidden="true" />
            <span>{isEn ? 'Re-scan / Retry' : '다시 조회'}</span>
          </button>
          {isUnconfirmedSuggestion ? (
            <span className="acq-locked-badge" data-official-unconfirmed-badge="true">
              <AlertCircle size={11} aria-hidden="true" />
              <span>{tx(lang, '확인되지 않음', 'Not confirmed')}</span>
            </span>
          ) : (
            <span className="acq-locked-badge" data-official-locked-badge="true">
              <Lock size={11} aria-hidden="true" />
              <span>{isEn ? 'Official info locked' : '공식 정보 잠금'}</span>
            </span>
          )}
        </div>

        {isUnconfirmedSuggestion && (
          <div className="acq-notice-box" role="status" data-official-unconfirmed-notice="true">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <AlertCircle size={14} aria-hidden="true" />
              {tx(lang, '확인되지 않은 제안이에요', 'Not confirmed suggestion')}
            </span>
            <span>
              {unconfirmedReason ||
                tx(
                  lang,
                  '공식 출처와 일치 확인이 되지 않아 잠그지 않았어요. 내용을 확인하고 수정한 뒤 저장해 주세요.',
                  'This result could not be confirmed against an official source and is not locked. Review and edit the fields before saving.'
                )}
            </span>
          </div>
        )}

        {/* Front & Back Official Photos */}
        <div className="acq-photo-pair">
          <div className="acq-photo-card">
            {snapshot.front_image_data ? (
              <img src={snapshot.front_image_data} alt={snapshot.official_name || 'Front'} />
            ) : (
              <div className="acq-photo-empty">
                <ImageIcon size={20} aria-hidden="true" />
                <span>{isEn ? 'No official front image' : '공식 앞면 사진 없음'}</span>
              </div>
            )}
            <div className="acq-photo-cap">
              <span>{isEn ? 'Front' : '앞면'}</span>
              <Lock size={11} aria-hidden="true" />
            </div>
          </div>

          <div className="acq-photo-card">
            {snapshot.back_image_data ? (
              <img src={snapshot.back_image_data} alt={`${snapshot.official_name || 'Back'} back`} />
            ) : (
              <div className="acq-photo-empty">
                <ImageIcon size={20} aria-hidden="true" />
                <span>{isEn ? 'No official back photo' : '공식 뒷면 사진 없음'}</span>
              </div>
            )}
            <div className="acq-photo-cap">
              <span>{isEn ? 'Back' : '뒷면'}</span>
              <Lock size={11} aria-hidden="true" />
            </div>
          </div>
        </div>

        {!snapshot.front_image_data && (
          <div className="acq-notice-box" role="status" data-official-no-photo-notice="true">
            <span>
              {tx(
                lang,
                '등록된 사진이 없어요. 저장한 뒤 상세 화면에서 사진을 추가할 수 있어요.',
                'There is no photo yet. You can add one later from the item detail view.'
              )}
            </span>
          </div>
        )}

        {/* Size Selection (Required before saving) */}
        <div className="acq-panel" data-official-size-picker="true">
          <h4 className="acq-panel-title">
            <Ruler size={15} aria-hidden="true" />
            <span>{isEn ? 'Select your size' : '사이즈를 선택해 주세요'}</span>
          </h4>
          <p className="acq-panel-sub">
            {availableSizes.length === 0
              ? tx(
                  lang,
                  '공식 페이지에 사이즈 목록이 없어요. 직접 입력하거나 없음을 선택해 주세요.',
                  'No size list was found on the official source. Type your size or choose No size.'
                )
              : isEn
                ? 'Selecting a size fills in its official measurements automatically. Official details cannot be edited after lookup.'
                : '사이즈를 고르면 해당 사이즈의 공식 실측이 자동으로 채워져요. 불러온 공식 정보는 수정할 수 없어요.'}
          </p>
          <div className="acq-size-chips" role="radiogroup" aria-label={isEn ? 'Official size' : '공식 사이즈 선택'}>
            {availableSizes.map((sz) => {
              const active = sizeMode === 'official' && selectedSize === sz;
              return (
                <button
                  key={sz}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-official-size-option={sz}
                  className={`acq-size-chip ${active ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerHaptic('selection');
                    setSizeMode('official');
                    setSelectedSize(sz);
                    setErrorMsg('');
                  }}
                >
                  {sz}
                </button>
              );
            })}
            <button
              type="button"
              role="radio"
              aria-checked={sizeMode === 'none'}
              data-official-size-none="true"
              className={`acq-size-chip ${sizeMode === 'none' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setSizeMode('none');
                setSelectedSize('');
                setErrorMsg('');
              }}
            >
              {tx(lang, '없음', 'No size')}
            </button>
            {availableSizes.length > 0 && (
              <button
                type="button"
                role="radio"
                aria-checked={sizeMode === 'custom'}
                data-official-size-custom="true"
                className={`acq-size-chip ${sizeMode === 'custom' ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  if (sizeMode !== 'custom') {
                    setSelectedSize('');
                  }
                  setSizeMode('custom');
                  setErrorMsg('');
                }}
              >
                {tx(lang, '직접 입력', 'Other')}
              </button>
            )}
          </div>

          {(availableSizes.length === 0 || sizeMode === 'custom') && (
            <input
              type="text"
              className="acq-url-input"
              data-official-size-input="true"
              maxLength={32}
              value={sizeMode === 'none' ? '' : selectedSize}
              style={{
                flex: 'none',
                width: '100%',
                minHeight: 44,
                height: 44,
                boxSizing: 'border-box',
              }}
              aria-label={tx(
                lang,
                '사이즈를 직접 입력해 주세요 (예: M, 95, 28)',
                'Type your size (e.g. M, 95, 28)'
              )}
              placeholder={tx(
                lang,
                '사이즈를 직접 입력해 주세요 (예: M, 95, 28)',
                'Type your size (e.g. M, 95, 28)'
              )}
              onChange={(e) => {
                setSizeMode('custom');
                setSelectedSize(e.target.value.slice(0, 32));
                setErrorMsg('');
              }}
            />
          )}

          {sizeMode === 'official' && selectedSize && (
            <div data-official-measurements-preview="true">
              {selectedMeasurements.length > 0 ? (
                <div className="acq-measure-grid">
                  {selectedMeasurements.map((entry) => (
                    <div key={entry.key} className="acq-measure-item">
                      <span className="acq-spec-label">{entry.label}</span>
                      <span className="acq-spec-val tabular-nums">
                        {entry.value} {entry.unit}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="acq-panel-sub">
                  {isEn
                    ? `Selected size ${selectedSize} (No official cm measurement table published by this store).`
                    : `선택 사이즈 ${selectedSize} (공식 페이지에 상세 실측표가 없는 상품이에요)`}
                </p>
              )}
            </div>
          )}
          {sizeMode === 'custom' && selectedSize.trim() && (
            <p className="acq-panel-sub" data-official-size-note="user">
              {tx(
                lang,
                '직접 입력한 사이즈는 내 입력값으로 저장돼요.',
                'A typed size is saved as your own entry.'
              )}
            </p>
          )}
          {sizeMode === 'none' && (
            <p className="acq-panel-sub" data-official-size-note="none">
              {tx(lang, '사이즈 없이 저장돼요.', 'Saved without a size.')}
            </p>
          )}
        </div>

        {/* Owned Closet Duplicate Comparison Banner */}
        {duplicateCheck && (
          <div className="acq-dup-banner" data-official-duplicate-banner="true">
            <div className="acq-mode-row">
              <strong style={{ fontSize: 13 }}>
                {hasDuplicates
                  ? isEn
                    ? `${duplicateCheck.similar_count} similar item(s) already in your closet`
                    : `내 옷장에 비슷한 옷이 ${duplicateCheck.similar_count}벌 있어요`
                  : isEn
                    ? 'No overlapping item found in your closet'
                    : '내 옷장에 겹치는 비슷한 옷이 없어요'}
              </strong>
              <span className="acq-mode-pill">
                {hasDuplicates
                  ? isEn
                    ? `Match ${duplicateCheck.max_similarity}%`
                    : `유사도 ${duplicateCheck.max_similarity}%`
                  : isEn
                    ? 'Fresh pick'
                    : '신규 조합'}
              </span>
            </div>
            {hasDuplicates && Array.isArray(duplicateCheck.similar_items) && (
              <div className="acq-dup-items">
                {duplicateCheck.similar_items.map((item) => (
                  <span key={item.id} className="acq-dup-chip">
                    <span
                      className="acq-color-swatch"
                      style={{ background: item.color_hex || '#3B3D42', marginRight: 0 }}
                    />
                    <span>{item.name}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Official Specifications (locked) or Editable Unconfirmed Suggestion */}
        <div className="acq-panel" data-official-locked-specs={isUnconfirmedSuggestion ? 'false' : 'true'}>
          <div className="acq-mode-row">
            <h4 className="acq-panel-title">
              <ShieldCheck size={15} aria-hidden="true" />
              <span>
                {isUnconfirmedSuggestion
                  ? tx(lang, '제안 정보 (수정 가능)', 'Suggested details (editable)')
                  : isEn
                    ? 'Auto-filled official specs'
                    : '자동 기입된 공식 정보'}
              </span>
            </h4>
            <span className="acq-mode-pill">{sourceBadge}</span>
          </div>

          {isUnconfirmedSuggestion ? (
            <div className="acq-spec-grid">
              <label className="acq-spec-cell is-full">
                <span className="acq-spec-label">{isEn ? 'Product name' : '상품명'}</span>
                <input
                  type="text"
                  className="acq-url-input"
                  data-suggestion-field="official_name"
                  maxLength={120}
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={suggestionName}
                  onChange={(e) => updateSuggestionField('official_name', e.target.value)}
                />
              </label>
              <label className="acq-spec-cell">
                <span className="acq-spec-label">{isEn ? 'Brand' : '브랜드'}</span>
                <input
                  type="text"
                  className="acq-url-input"
                  data-suggestion-field="brand"
                  maxLength={80}
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={String(suggestionFields?.brand ?? snapshot.brand ?? '')}
                  onChange={(e) => updateSuggestionField('brand', e.target.value)}
                />
              </label>
              <label className="acq-spec-cell">
                <span className="acq-spec-label">{isEn ? 'Category' : '카테고리'}</span>
                <select
                  className="acq-url-input"
                  data-suggestion-field="category"
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={suggestionCategory}
                  onChange={(e) => updateSuggestionField('category', e.target.value)}
                >
                  <option value="">{tx(lang, '선택해 주세요', 'Select')}</option>
                  <option value="top">{tx(lang, '상의', 'Top')}</option>
                  <option value="bottom">{tx(lang, '하의', 'Bottom')}</option>
                  <option value="outer">{tx(lang, '아우터', 'Outer')}</option>
                  <option value="shoes">{tx(lang, '신발', 'Shoes')}</option>
                  <option value="accessory">{tx(lang, '액세서리', 'Accessory')}</option>
                  <option value="jewelry">{tx(lang, '주얼리', 'Jewelry')}</option>
                </select>
              </label>
              <label className="acq-spec-cell">
                <span className="acq-spec-label">{isEn ? 'Color' : '색상'}</span>
                <input
                  type="text"
                  className="acq-url-input"
                  data-suggestion-field="color_name"
                  maxLength={32}
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={String(suggestionFields?.color_name ?? snapshot.color_name ?? '')}
                  onChange={(e) => updateSuggestionField('color_name', e.target.value)}
                />
              </label>
              <label className="acq-spec-cell">
                <span className="acq-spec-label">{isEn ? 'Price (KRW)' : '가격 (원)'}</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  className="acq-url-input tabular-nums"
                  data-suggestion-field="retail_price_krw"
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={String(suggestionFields?.retail_price_krw ?? '')}
                  onChange={(e) => updateSuggestionField('retail_price_krw', e.target.value)}
                />
              </label>
              <label className="acq-spec-cell">
                <span className="acq-spec-label">{isEn ? 'Style code' : '품번'}</span>
                <input
                  type="text"
                  className="acq-url-input tabular-nums"
                  data-suggestion-field="product_code"
                  maxLength={64}
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={String(suggestionFields?.product_code ?? snapshot.product_code ?? '')}
                  onChange={(e) => updateSuggestionField('product_code', e.target.value)}
                />
              </label>
              <label className="acq-spec-cell">
                <span className="acq-spec-label">{isEn ? 'Barcode' : '바코드'}</span>
                <input
                  type="text"
                  className="acq-url-input tabular-nums"
                  data-suggestion-field="barcode"
                  maxLength={64}
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={String(suggestionFields?.barcode ?? snapshot.barcode ?? '')}
                  onChange={(e) => updateSuggestionField('barcode', e.target.value)}
                />
              </label>
              <label className="acq-spec-cell is-full">
                <span className="acq-spec-label">{isEn ? 'Material' : '소재'}</span>
                <input
                  type="text"
                  className="acq-url-input"
                  data-suggestion-field="fabric"
                  maxLength={48}
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={String(suggestionFields?.fabric ?? snapshot.fabric ?? '')}
                  onChange={(e) => updateSuggestionField('fabric', e.target.value)}
                />
              </label>
              <label className="acq-spec-cell is-full">
                <span className="acq-spec-label">{isEn ? 'Composition' : '혼용률'}</span>
                <input
                  type="text"
                  className="acq-url-input"
                  data-suggestion-field="material_composition"
                  maxLength={140}
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={String(suggestionFields?.material_composition ?? snapshot.material_composition ?? '')}
                  onChange={(e) => updateSuggestionField('material_composition', e.target.value)}
                />
              </label>
              <label className="acq-spec-cell is-full">
                <span className="acq-spec-label">{isEn ? 'Washing & care' : '세탁과 관리'}</span>
                <input
                  type="text"
                  className="acq-url-input"
                  data-suggestion-field="care_tip"
                  maxLength={240}
                  style={{ flex: 'none', width: '100%', minHeight: 44, height: 44, boxSizing: 'border-box' }}
                  value={String(suggestionFields?.care_tip ?? snapshot.care_tip ?? '')}
                  onChange={(e) => updateSuggestionField('care_tip', e.target.value)}
                />
              </label>
            </div>
          ) : (
            <div className="acq-spec-grid">
            <div className="acq-spec-cell is-full">
              <span className="acq-spec-label">{isEn ? 'Product name' : '상품명'}</span>
              <span className="acq-spec-val">{snapshot.official_name || '-'}</span>
            </div>
            <div className="acq-spec-cell">
              <span className="acq-spec-label">{isEn ? 'Brand' : '브랜드'}</span>
              <span className="acq-spec-val">{snapshot.brand || '-'}</span>
            </div>
            <div className="acq-spec-cell">
              <span className="acq-spec-label">{isEn ? 'Color' : '색상'}</span>
              <span className="acq-spec-val">
                <span
                  className="acq-color-swatch"
                  style={{ background: snapshot.color_hex || '#3B3D42' }}
                />
                {snapshot.color_name || '-'}
              </span>
            </div>
            <div className="acq-spec-cell">
              <span className="acq-spec-label">{isEn ? 'Style code / Barcode' : '품번 / 바코드'}</span>
              <span className="acq-spec-val tabular-nums">
                {[snapshot.product_code, snapshot.barcode].filter(Boolean).join(' / ') || '-'}
              </span>
            </div>
            <div className="acq-spec-cell">
              <span className="acq-spec-label">{isEn ? 'Retail price' : '공식 정가'}</span>
              <span className="acq-spec-val tabular-nums">
                {snapshot.retail_price_krw > 0
                  ? `₩${Number(snapshot.retail_price_krw).toLocaleString('ko-KR')}`
                  : '-'}
              </span>
            </div>
            <div className="acq-spec-cell is-full">
              <span className="acq-spec-label">{isEn ? 'Material & composition' : '소재와 혼용률'}</span>
              <span className="acq-spec-val">
                {[snapshot.fabric, snapshot.material_composition].filter(Boolean).join(' · ') || '-'}
              </span>
            </div>
            <div className="acq-spec-cell is-full">
              <span className="acq-spec-label">{isEn ? 'Washing & care' : '세탁과 관리'}</span>
              <span className="acq-spec-val">
                {snapshot.care_tip || (isEn ? 'Follow official care label' : '공식 세탁 기준 반영')}
              </span>
            </div>
          </div>
          )}

          {snapshot.official_source_url && (
            <a
              href={snapshot.official_source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="acq-back-link"
              style={{ alignSelf: 'flex-start', textDecoration: 'none' }}
            >
              <ExternalLink size={13} aria-hidden="true" />
              <span>{isEn ? 'View official source page' : '공식 출처 페이지 보기'}</span>
            </a>
          )}
        </div>

        {/* Save Destination + Ownership Proof Gate for Owned Closet */}
        <div className="acq-panel" data-official-save-target-panel="true">
          <div className="acq-mode-row">
            <span className="acq-spec-label">{isEn ? 'Save to' : '저장할 위치'}</span>
          </div>
          <div className="acq-size-chips" role="tablist" aria-label={isEn ? 'Save destination' : '저장할 위치'}>
            {wishlistClosetKey && (
              <button
                type="button"
                role="tab"
                aria-selected={savingToWishlist}
                data-official-save-target="wishlist"
                className={`acq-size-chip ${savingToWishlist ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setSaveTarget('wishlist');
                  setErrorMsg('');
                }}
              >
                {isEn ? 'Wishlist (Unowned)' : '위시리스트 (미보유)'}
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={!savingToWishlist}
              data-official-save-target="closet"
              className={`acq-size-chip ${!savingToWishlist ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setSaveTarget('closet');
                setErrorMsg('');
              }}
            >
              {isEn ? 'My Closet (Owned)' : '내 옷장에 바로 저장'}
            </button>
          </div>

          {!isUnconfirmedSuggestion && !savingToWishlist && (
            <div
              data-official-ownership-proof-panel="true"
              style={{
                display: 'grid',
                gap: 10,
                padding: '12px',
                borderRadius: 14,
                border: '1px solid var(--atelier-border-subtle, rgba(128,128,128,0.22))',
                background: 'var(--atelier-surface-2, rgba(128,128,128,0.06))',
              }}
            >
              <div className="acq-mode-row">
                <span className="acq-spec-label" style={{ fontWeight: 650 }}>
                  {isEn ? 'Ownership check required' : '보유 확인 (택 1 필수)'}
                </span>
              </div>
              <div className="acq-size-chips" role="tablist" aria-label={isEn ? 'Proof method' : '보유 확인 방식'}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={proofMode === 'live_camera'}
                  data-official-proof-mode="live_camera"
                  className={`acq-size-chip ${proofMode === 'live_camera' ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerHaptic('selection');
                    setProofMode('live_camera');
                    setErrorMsg('');
                  }}
                >
                  <Camera size={13} aria-hidden="true" style={{ marginRight: 4 }} />
                  {isEn ? 'Live 1-shot (Recommended)' : '라이브 1회 촬영 (권장)'}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={proofMode === 'receipt'}
                  data-official-proof-mode="receipt"
                  className={`acq-size-chip ${proofMode === 'receipt' ? 'is-active' : ''}`}
                  onClick={() => {
                    triggerHaptic('selection');
                    setProofMode('receipt');
                    setErrorMsg('');
                  }}
                >
                  <ReceiptText size={13} aria-hidden="true" style={{ marginRight: 4 }} />
                  {isEn ? 'Purchase receipt' : '구매 영수증 등록'}
                </button>
              </div>

              {proofMode === 'live_camera' ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  {liveCaptureProof ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <img
                        src={liveCaptureProof.frameADataUrl}
                        alt={isEn ? 'Live proof' : '라이브 실물 촬영본'}
                        style={{ width: 48, height: 48, borderRadius: 10, objectFit: 'cover' }}
                      />
                      <div style={{ flex: 1, fontSize: 12, lineHeight: 1.4 }}>
                        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Check size={13} aria-hidden="true" />
                          {isEn ? 'Live photo verified' : '실물 라이브 촬영 완료'}
                        </strong>
                        <div style={{ opacity: 0.72 }}>
                          {isEn
                            ? 'Official product photos stay on top · Magic grade included'
                            : '공식 사진은 그대로 유지 · 실물 인증(매직) 등급 적용'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="acq-back-link"
                        onClick={() => setLiveCameraOpen(true)}
                      >
                        {isEn ? 'Retake' : '다시 찍기'}
                      </button>
                    </div>
                  ) : (
                    <>
                      <p className="acq-panel-sub" style={{ margin: 0 }}>
                        {isEn
                          ? 'Keep the clean official catalog image while confirming you own the item in 1 quick camera shot.'
                          : '공식 상품 사진은 그대로 유지하고, 실물 보유만 1회 촬영으로 확인해요. 매직 등급과 경험치를 함께 받습니다.'}
                      </p>
                      <button
                        type="button"
                        className="acq-size-chip is-active"
                        data-official-open-live-cam="true"
                        style={{ justifyContent: 'center', height: 38 }}
                        onClick={() => {
                          triggerHaptic('selection');
                          setLiveCameraOpen(true);
                        }}
                      >
                        <Camera size={14} aria-hidden="true" style={{ marginRight: 6 }} />
                        <span>{isEn ? 'Take 1 Live Verification Photo' : '라이브 카메라로 1회 실물 촬영'}</span>
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  <input
                    ref={receiptInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    data-official-receipt-input="true"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleReceiptFile(f);
                    }}
                  />
                  {receiptImageData ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <img
                        src={receiptImageData}
                        alt={isEn ? 'Receipt' : '영수증 이미지'}
                        style={{ width: 48, height: 48, borderRadius: 10, objectFit: 'cover' }}
                      />
                      <div style={{ flex: 1, fontSize: 12, lineHeight: 1.4 }}>
                        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Check size={13} aria-hidden="true" />
                          {isEn ? 'Receipt attached' : '구매 영수증 첨부 완료'}
                        </strong>
                      </div>
                      <button
                        type="button"
                        className="acq-back-link"
                        onClick={() => setReceiptImageData('')}
                      >
                        <X size={13} aria-hidden="true" />
                        <span>{isEn ? 'Remove' : '제거'}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="acq-size-chip is-active"
                      data-official-pick-receipt="true"
                      style={{ justifyContent: 'center', height: 38 }}
                      onClick={() => receiptInputRef.current?.click()}
                    >
                      <ReceiptText size={14} aria-hidden="true" style={{ marginRight: 6 }} />
                      <span>{isEn ? 'Attach Receipt or Order Screenshot' : '영수증 · 주문내역 사진 올리기'}</span>
                    </button>
                  )}
                  <p className="acq-panel-sub" style={{ margin: 0, fontSize: 11.5 }}>
                    {isEn
                      ? 'Note: Post-purchase refunds cannot be tracked from a receipt yet (store order sync is planned later). Take a live shot later for Magic verified grade.'
                      : '참고: 영수증만으로는 구매 후 환불 여부를 자동 확인할 수 없어요(쇼핑몰 주문 연동은 추후 지원 예정). 실물 인증 등급은 라이브 촬영 시 적용됩니다.'}
                  </p>
                </div>
              )}
            </div>
          )}

          <input
            type="text"
            className="acq-url-input"
            maxLength={240}
            value={personalNote}
            onChange={(e) => setPersonalNote(e.target.value)}
            placeholder={
              isEn
                ? 'Optional personal memo (e.g., Tried on in store, sleeves fit well)'
                : '개인 메모 (선택, 예: 매장에서 입어보니 소매가 딱 맞았어요)'
            }
          />
        </div>

        {errorMsg && (
          <div className="acq-notice-box" role="alert">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <AlertCircle size={14} aria-hidden="true" />
              {errorMsg}
            </span>
          </div>
        )}

        <button
          type="button"
          className="acq-primary-btn"
          data-official-save-btn="true"
          disabled={
            saving ||
            (isUnconfirmedSuggestion
              ? !canSaveSuggestion
              : !hasValidSize || (!savingToWishlist && !hasClosetOwnershipProof))
          }
          onClick={handleSaveOfficialItem}
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
          <span>
            {saving
              ? savingToWishlist
                ? isEn
                  ? 'Saving to wishlist...'
                  : '위시리스트에 저장 중...'
                : isEn
                  ? 'Saving to your closet...'
                  : '내 옷장에 저장 중...'
              : savingToWishlist
                ? isEn
                  ? 'Save to Wishlist'
                  : '위시리스트에 저장'
                : isEn
                  ? 'Save to My Closet'
                  : '내 옷장에 저장'}
          </span>
        </button>

        <LivePossessionCamera
          open={liveCameraOpen}
          purpose="closet_register"
          lang={isEn ? 'en' : 'ko'}
          title={isEn ? 'Quick Live Ownership Check' : '내 옷장 실물 1회 촬영'}
          onCaptured={(capture) => {
            setLiveCameraOpen(false);
            setLiveCaptureProof({
              captureProofToken: capture.captureProofToken,
              frameADataUrl: capture.frameADataUrl,
            });
            setErrorMsg('');
            triggerHaptic('medium');
          }}
          onClose={() => setLiveCameraOpen(false)}
        />
      </div>
    );
  }

  // STEP A: Offline (Tag/Barcode) vs Online (URL / Storefront Capture)
  return (
    <div className="acq-wizard" data-new-acquisition-wizard="true">
      <div className="acq-top-nav">
        <button
          type="button"
          className="acq-back-link"
          onClick={onBackToChoice}
          disabled={busy}
        >
          <ChevronLeft size={15} aria-hidden="true" />
          <span>{isEn ? 'Registration type' : '등록 방식 선택'}</span>
        </button>
        <span className="acq-locked-badge">
          <Tag size={11} aria-hidden="true" />
          <span>
            {savingToWishlist
              ? tx(lang, '위시리스트 저장', 'Saves to Wishlist')
              : tx(lang, '내 옷장 저장', 'Saves to Closet')}
          </span>
        </span>
      </div>

      {/* Offline vs Online Channel Switch */}
      <div
        className="acq-channel-seg"
        role="tablist"
        aria-label={isEn ? 'Purchase channel' : '취득 경로 선택'}
      >
        <button
          type="button"
          role="tab"
          aria-selected={channel === 'offline'}
          data-acq-channel="offline"
          className={`acq-channel-btn ${channel === 'offline' ? 'is-active' : ''}`}
          disabled={busy}
          onClick={() => {
            triggerHaptic('selection');
            invalidatePendingLookup();
            setChannel('offline');
            setErrorMsg('');
            setConsentNotice(false);
          }}
        >
          <Store size={15} aria-hidden="true" />
          <span>{isEn ? 'Offline store' : '오프라인 매장'}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={channel === 'online'}
          data-acq-channel="online"
          className={`acq-channel-btn ${channel === 'online' ? 'is-active' : ''}`}
          disabled={busy}
          onClick={() => {
            triggerHaptic('selection');
            invalidatePendingLookup();
            setChannel('online');
            setErrorMsg('');
            setConsentNotice(false);
          }}
        >
          <Globe size={15} aria-hidden="true" />
          <span>{isEn ? 'Online store' : '온라인 쇼핑몰'}</span>
        </button>
      </div>

      {channel === 'offline' ? (
        <div className="acq-panel" data-acq-offline-panel="true">
          <h4 className="acq-panel-title">
            <Barcode size={16} aria-hidden="true" />
            <span>{isEn ? 'Scan or upload hang tag / barcode' : '택이나 바코드 사진을 올려주세요'}</span>
          </h4>
          <p className="acq-panel-sub">
            {isEn
              ? 'Take a close-up of the price tag, barcode, or style code. We look up the official photos, measurements, color, and care info automatically.'
              : '가격택, 바코드, 품번이 잘 보이게 가까이 찍어 주세요. 공식 앞뒷면 사진과 실측, 색상, 세탁 정보를 자동으로 불러와요.'}
          </p>

          <input
            ref={tagPrimaryRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleTagPhotoFile('primary', f);
            }}
          />
          <input
            ref={tagSecondaryRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleTagPhotoFile('secondary', f);
            }}
          />

          <div className="acq-capture-grid">
            <div
              role="button"
              tabIndex={0}
              className={`acq-upload-box ${tagPrimaryImg ? 'has-image' : ''}`}
              data-acq-tag-upload="primary"
              onClick={() => tagPrimaryRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  tagPrimaryRef.current?.click();
                }
              }}
            >
              {tagPrimaryImg ? (
                <>
                  <img src={tagPrimaryImg} alt="Tag primary" className="acq-upload-preview" />
                  <button
                    type="button"
                    className="acq-upload-remove"
                    aria-label={isEn ? 'Remove tag photo' : '택 사진 삭제'}
                    onClick={(e) => {
                      e.stopPropagation();
                      tagPhotoSeqRef.current.primary += 1;
                      invalidatePendingLookup();
                      clearSlotBarcode('primary');
                      setTagPrimaryImg(null);
                    }}
                  >
                    <X size={13} />
                  </button>
                </>
              ) : (
                <>
                  <Camera size={20} aria-hidden="true" />
                  <span className="acq-upload-label">{isEn ? 'Price tag / Barcode' : '가격택 / 바코드'}</span>
                  <span className="acq-upload-hint">{isEn ? 'Required (or enter code)' : '품번과 바코드가 보이게'}</span>
                </>
              )}
            </div>

            <div
              role="button"
              tabIndex={0}
              className={`acq-upload-box ${tagSecondaryImg ? 'has-image' : ''}`}
              data-acq-tag-upload="secondary"
              onClick={() => tagSecondaryRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  tagSecondaryRef.current?.click();
                }
              }}
            >
              {tagSecondaryImg ? (
                <>
                  <img src={tagSecondaryImg} alt="Tag secondary" className="acq-upload-preview" />
                  <button
                    type="button"
                    className="acq-upload-remove"
                    aria-label={isEn ? 'Remove second tag photo' : '보조 택 사진 삭제'}
                    onClick={(e) => {
                      e.stopPropagation();
                      tagPhotoSeqRef.current.secondary += 1;
                      invalidatePendingLookup();
                      clearSlotBarcode('secondary');
                      setTagSecondaryImg(null);
                    }}
                  >
                    <X size={13} />
                  </button>
                </>
              ) : (
                <>
                  <ScanLine size={20} aria-hidden="true" />
                  <span className="acq-upload-label">{isEn ? 'Care / Inner tag' : '품번 / 세탁탭 (선택)'}</span>
                  <span className="acq-upload-hint">{isEn ? 'Improves accuracy' : '함께 올리면 더 정확해요'}</span>
                </>
              )}
            </div>
          </div>

          {detectedBarcode && (
            <div className="acq-barcode-chip" data-detected-barcode={detectedBarcode}>
              <Barcode size={14} aria-hidden="true" />
              <span className="tabular-nums">
                {isEn ? `Scanned barcode: ${detectedBarcode}` : `인식된 바코드: ${detectedBarcode}`}
              </span>
            </div>
          )}

          <input
            type="text"
            className="acq-url-input"
            data-acq-manual-query="true"
            value={manualQuery}
            onChange={(e) => {
              invalidatePendingLookup();
              setManualQuery(e.target.value);
            }}
            maxLength={140}
            placeholder={
              isEn
                ? 'Optional brand + style code (e.g., COS 1234567001)'
                : '선택: 브랜드와 품번 직접 입력 (예: 유니클로 465185)'
            }
          />

          <button
            type="button"
            className="acq-primary-btn"
            data-acq-offline-submit="true"
            disabled={busy || preparingPhoto || (!tagPrimaryImg && !tagSecondaryImg && !detectedBarcode.trim() && !manualQuery.trim())}
            onClick={handleRunOfflineLookup}
          >
            {busy || preparingPhoto ? <Loader2 size={16} className="animate-spin" /> : <ScanLine size={16} />}
            <span>
              {preparingPhoto
                ? tx(lang, '사진을 준비하고 있어요...', 'Preparing photo...')
                : busy
                  ? isEn
                    ? 'Looking up official product info...'
                    : '인터넷에서 공식 정보를 찾는 중...'
                  : isEn
                    ? 'Fetch official product info'
                    : '공식 상품 정보 불러오기'}
            </span>
          </button>
        </div>
      ) : onlineInputMode === 'url' ? (
        <div className="acq-panel" data-acq-online-url-panel="true">
          <h4 className="acq-panel-title">
            <Globe size={16} aria-hidden="true" />
            <span>{isEn ? 'Paste the product page link' : '쇼핑몰 상품 링크를 붙여넣어 주세요'}</span>
          </h4>
          <p className="acq-panel-sub">
            {isEn
              ? 'We fetch the official photos, colors, size chart, and care guide directly from the link. If the site requires login, we guide you to upload screenshots instead.'
              : '링크에서 공식 앞뒷면 사진과 사이즈 실측표, 색상, 세탁 정보를 자동으로 정리해요. 로그인이 필요한 사이트면 화면 캡처로 바로 이어집니다.'}
          </p>

          <div className="acq-url-row">
            <input
              type="url"
              className="acq-url-input"
              data-acq-online-url-input="true"
              value={productUrl}
              onChange={(e) => {
                invalidatePendingLookup();
                setCaptureSourceUrl('');
                setProductUrl(e.target.value);
              }}
              placeholder="https://..."
              maxLength={500}
            />
            <button
              type="button"
              className="acq-paste-btn"
              onClick={handlePasteUrl}
              disabled={busy}
            >
              <Clipboard size={14} style={{ display: 'inline', marginRight: 4 }} aria-hidden="true" />
              {isEn ? 'Paste' : '붙여넣기'}
            </button>
          </div>

          <button
            type="button"
            className="acq-primary-btn"
            data-acq-online-url-submit="true"
            disabled={busy || preparingPhoto || !productUrl.trim()}
            onClick={handleRunOnlineUrlLookup}
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Globe size={16} />}
            <span>
              {busy
                ? isEn
                  ? 'Reading product page...'
                  : '쇼핑몰 상품 정보를 불러오는 중...'
                : isEn
                  ? 'Import from link'
                  : '링크에서 공식 정보 불러오기'}
            </span>
          </button>

          <button
            type="button"
            className="acq-secondary-btn"
            data-acq-switch-capture="true"
            disabled={busy}
            onClick={() => {
              triggerHaptic('selection');
              invalidatePendingLookup();
              setCaptureSourceUrl('');
              setCaptureNotice('');
              setErrorMsg('');
              setConsentNotice(false);
              setOnlineInputMode('capture');
            }}
          >
            <ImageIcon size={15} aria-hidden="true" />
            <span>
              {isEn
                ? 'Login-only or app store? Upload screenshots instead'
                : '로그인이 필요하거나 앱 전용인가요? 화면 캡처로 올리기'}
            </span>
          </button>
        </div>
      ) : (
        <div className="acq-panel" data-acq-online-capture-panel="true">
          <div className="acq-mode-row">
            <h4 className="acq-panel-title">
              <ImageIcon size={16} aria-hidden="true" />
              <span>{isEn ? 'Upload store screenshots' : '쇼핑몰 화면 캡처를 올려주세요'}</span>
            </h4>
            <button
              type="button"
              className="acq-back-link"
              style={{ minHeight: 30, fontSize: 11.5 }}
              onClick={() => {
                invalidatePendingLookup();
                setCaptureSourceUrl('');
                setOnlineInputMode('url');
                setErrorMsg('');
                setConsentNotice(false);
              }}
              disabled={busy}
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>{isEn ? 'Try link' : '링크 입력'}</span>
            </button>
          </div>

          {captureNotice && (
            <div className="acq-notice-box" data-acq-capture-notice="true">
              <span>{captureNotice}</span>
            </div>
          )}

          {captureSourceUrl && (
            <div
              className="acq-notice-box"
              data-acq-capture-source-url="true"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span
                style={{
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontSize: 12,
                }}
                title={captureSourceUrl}
              >
                {tx(lang, `함께 보낼 링크: ${captureSourceUrl}`, `Link to include: ${captureSourceUrl}`)}
              </span>
              <button
                type="button"
                className="acq-back-link"
                data-acq-capture-source-remove="true"
                disabled={busy}
                aria-label={tx(lang, '함께 보낼 링크 제거', 'Remove link')}
                onClick={() => {
                  invalidatePendingLookup();
                  setCaptureSourceUrl('');
                }}
                style={{ minHeight: 28, flexShrink: 0 }}
              >
                <X size={13} aria-hidden="true" />
                <span>{tx(lang, '제거', 'Remove')}</span>
              </button>
            </div>
          )}

          <p className="acq-panel-sub">
            {isEn
              ? 'Upload 1 to 4 screenshots (product photo, back view, size chart, and care info). We remove app menus and organize the official details automatically.'
              : '상품 대표 화면(필수)과 뒷면 사진, 실측표, 세탁 정보 화면을 최대 4장까지 올려 주세요. 앱 메뉴나 버튼은 빼고 공식 정보만 정리해 드려요.'}
          </p>

          <div className="acq-capture-grid">
            {SCREENSHOT_SLOTS.map((slot) => {
              const preview = screenshots[slot.key];
              return (
                <div key={slot.key}>
                  <input
                    ref={(el) => {
                      shotInputRefs.current[slot.key] = el;
                    }}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleScreenshotFile(slot.key, f);
                    }}
                  />
                  <div
                    role="button"
                    tabIndex={0}
                    className={`acq-upload-box ${preview ? 'has-image' : ''}`}
                    data-acq-screenshot-slot={slot.key}
                    onClick={() => shotInputRefs.current[slot.key]?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        shotInputRefs.current[slot.key]?.click();
                      }
                    }}
                  >
                    {preview ? (
                      <>
                        <img src={preview} alt={isEn ? slot.en : slot.ko} className="acq-upload-preview" />
                        <button
                          type="button"
                          className="acq-upload-remove"
                          aria-label={isEn ? `Remove ${slot.en}` : `${slot.ko} 삭제`}
                          onClick={(e) => {
                            e.stopPropagation();
                            const key =
                              slot.key === 'back' || slot.key === 'size' || slot.key === 'care'
                                ? slot.key
                                : 'main';
                            screenshotSeqRef.current[key] += 1;
                            invalidatePendingLookup();
                            setScreenshots((prev) => ({ ...prev, [key]: null }));
                          }}
                        >
                          <X size={13} />
                        </button>
                      </>
                    ) : (
                      <>
                        <ImageIcon size={18} aria-hidden="true" />
                        <span className="acq-upload-label">
                          {isEn ? slot.en : slot.ko}
                          {slot.required ? ' *' : ''}
                        </span>
                        <span className="acq-upload-hint">{isEn ? slot.hintEn : slot.hintKo}</span>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="acq-primary-btn"
            data-acq-capture-submit="true"
            disabled={busy || preparingPhoto || !screenshots.main}
            onClick={handleRunScreenshotIngest}
          >
            {busy || preparingPhoto ? <Loader2 size={16} className="animate-spin" /> : <ScanLine size={16} />}
            <span>
              {preparingPhoto
                ? tx(lang, '사진을 준비하고 있어요...', 'Preparing photo...')
                : busy
                  ? isEn
                    ? 'Reading official details...'
                    : '캡처에서 공식 정보 읽어오는 중...'
                  : isEn
                    ? 'Import official details from screenshots'
                    : '캡처로 공식 정보 불러오기'}
            </span>
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          className="acq-notice-box"
          role={consentNotice ? 'status' : 'alert'}
          data-acq-error-box="true"
          data-acq-consent-notice={consentNotice ? 'true' : undefined}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            {consentNotice ? (
              <ShieldCheck size={14} aria-hidden="true" />
            ) : (
              <AlertCircle size={14} aria-hidden="true" />
            )}
            {errorMsg}
          </span>
          {onSwitchToExisting && (
            <button
              type="button"
              className="acq-secondary-btn"
              style={{ marginTop: 4 }}
              onClick={onSwitchToExisting}
            >
              <span>
                {isEn
                  ? 'Switch to Owned Item Registration'
                  : '기존에 있던 옷으로 직접 등록하기'}
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
