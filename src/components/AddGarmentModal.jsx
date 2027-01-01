import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronLeft,
  Globe,
  Images,
  Loader2,
  Lock,
  RotateCcw,
  ScanLine,
  Search,
  ShieldCheck,
  Shirt,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import NewAcquisitionWizard from './NewAcquisitionWizard.jsx';
import LivePossessionCamera from './camera/LivePossessionCamera.tsx';
import '../styles/garmentAcquisition.css';
import {
  CARBON_DOM_CONTRACT,
  WARDROBE_CATEGORY_OPTIONS,
} from '../contracts/carbonDesignContract.ts';
import {
  keyStudioWhiteCutout,
  prepareUploadPreview,
  runOnDeviceMlCutout,
} from '../services/backgroundRemovalService.ts';
import {
  buildDraftSummaryTitle,
  clearGarmentDraft,
  getGarmentDraftSync,
  hasMeaningfulGarmentDraft,
  loadGarmentDraft,
  normalizeDraftScopeKey,
  saveGarmentDraft,
} from '../services/garmentDraftStore.ts';
import { isDefiniteClientRefusal } from '../services/batchUploadRows.ts';
import { COLOR_PALETTE } from '../shared/colorMath.js';
import {
  clearAiConsentDeclineCooldown,
  isAiConsentRequiredError,
} from '../services/aiConsentGate.ts';
import { apiFetch } from '../utils/api.ts';
import {
  buildVisionRequestId,
  emitAiQuotaUpdated,
  getVisionQuotaExceededMessage,
  isVisionQuotaExceededError,
  runVisionAnalyzeWithInProgressRetry,
} from '../utils/visionQuotaNotice.ts';
import { generateClientMutationId } from '../utils/offlineSync.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import {
  BAG_CARRY_STYLES,
  BAG_SUBCATEGORY_SET,
  inferBagCarrySpec,
} from '../shared/garmentTaxonomy.js';
import {
  BOTTOM_LENGTH_OPTIONS,
  FIT_OPTIONS,
  GARMENT_COLOR_SWATCHES,
  GARMENT_MATERIAL_OPTIONS,
  OUTER_CLOSURE_OPTIONS,
  OUTER_LENGTH_OPTIONS,
  QUICK_FIT_NOTES_BY_CATEGORY,
  RISE_OPTIONS,
  SEASON_OPTIONS,
  SHOE_HEEL_OPTIONS,
  SLEEVE_LENGTH_OPTIONS,
  STYLE_MOOD_OPTIONS,
  SUBCATEGORY_OPTIONS_BY_CATEGORY,
  TEXTURE_FEEL_OPTIONS,
  THICKNESS_OPTIONS,
  TOP_NECKLINE_OPTIONS,
  WAIST_TYPE_OPTIONS,
  computeTemperatureRange,
} from '../shared/garmentMetadata.js';
import {
  CompactPreviewBar,
  OfficialProductProposalCard,
} from './GarmentRegistrationBanner.jsx';
import OfficialInfoSyncModal from './OfficialInfoSyncModal.jsx';
import { ResponsiveSheetModal } from './common/AppUI.jsx';
import { VisionStartAllowanceNotice } from './common/VisionStartAllowanceNotice.tsx';
import { AI_CONSENT_REFUSED_COPY } from './common/aiConsentCopy.ts';
import { sanitizeCareLabelText } from '../shared/careLabelText.js';
import { buildGarmentRegistrationStepperState } from '../utils/garmentRegistrationStepper.ts';
import {
  CARE_PROFILE_VALUE_KEYS,
  deriveCareProfileSource,
  formatCareSummaryTokens,
  getCareFieldLabel,
  getCareFieldState,
  getNextTumbleDryPolicy,
  selectCareWashMethod,
} from '../utils/garmentCareEngine.ts';
import {
  buildGarmentFitSummaryTokens,
  sanitizeAnalysisErrorMessage,
  syncGarmentNameWithWaistType,
} from '../utils/garmentFitSummary.ts';
import GarmentSizePicker from './garment/GarmentSizePicker.tsx';

const ACCESSORY_SUBTYPE_OPTIONS = [
  { key: 'bag', ko: '크로스·숄더백', en: 'Crossbody / Shoulder' },
  { key: 'tote', ko: '토트백', en: 'Tote' },
  { key: 'briefcase', ko: '브리프케이스', en: 'Briefcase' },
  { key: 'backpack', ko: '백팩', en: 'Backpack' },
  { key: 'messenger', ko: '메신저백', en: 'Messenger' },
  { key: 'clutch', ko: '클러치', en: 'Clutch' },
  { key: 'duffel', ko: '더플백', en: 'Duffel' },
  { key: 'hobo', ko: '호보백', en: 'Hobo' },
  { key: 'umbrella', ko: '우산 · 양산', en: 'Umbrella' },
  { key: 'watch', ko: '손목시계', en: 'Watch' },
  { key: 'gloves', ko: '장갑', en: 'Gloves' },
  { key: 'eyewear', ko: '아이웨어', en: 'Eyewear' },
  { key: 'headwear', ko: '머리 · 모자', en: 'Headwear' },
  { key: 'neckwear', ko: '목 · 머플러', en: 'Neckwear' },
  { key: 'belt', ko: '허리 · 벨트', en: 'Belt' },
];

const MAX_CARE_LABEL_URL_CHARS = 120000;
const CARE_LABEL_COMPRESSION_STEPS = [
  { maxSide: 960, quality: 0.78 },
  { maxSide: 800, quality: 0.7 },
  { maxSide: 640, quality: 0.62 },
  { maxSide: 480, quality: 0.54 },
  { maxSide: 360, quality: 0.45 },
];
const CARE_LABEL_UPLOAD_PATH_RE = /^\/uploads\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/i;
const CARE_LABEL_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

function normalizeRestoredCutoutStatus(rawStatus, hasCutout) {
  const status = typeof rawStatus === 'string' ? rawStatus : '';
  if (!status) return 'idle';
  if (status.startsWith('processing')) {
    return status === 'processing_studio' && hasCutout ? 'ready_local' : 'idle';
  }
  return status;
}

function resolveOfficialColorHex(rawColorName) {
  const key = String(rawColorName ?? '').trim().toLowerCase();
  if (!key) return '';
  const swatch = GARMENT_COLOR_SWATCHES.find(
    (entry) => entry.nameKo.toLowerCase() === key || entry.nameEn.toLowerCase() === key
  );
  if (swatch) return swatch.hex;
  const paletteEntry = COLOR_PALETTE.find(
    (entry) => entry.name.toLowerCase() === key
  );
  return paletteEntry ? paletteEntry.hex : '';
}

function isValidCareLabelForServer(url) {
  return (
    typeof url === 'string' &&
    url.length > 0 &&
    url.length <= MAX_CARE_LABEL_URL_CHARS &&
    (CARE_LABEL_DATA_URL_RE.test(url) || CARE_LABEL_UPLOAD_PATH_RE.test(url))
  );
}

// 서버가 보관하는 care_profile.careLabelImageUrl 120,000자 제한에 맞춰 단계별로 줄입니다.
async function fitCareLabelImageForServer(rawUrl, compress = prepareUploadPreview) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  const trimmed = rawUrl.trim();
  if (isValidCareLabelForServer(trimmed)) return trimmed;
  if (!CARE_LABEL_DATA_URL_RE.test(trimmed)) return '';

  for (const step of CARE_LABEL_COMPRESSION_STEPS) {
    try {
      const candidate = await compress(trimmed, step.maxSide, step.quality);
      if (isValidCareLabelForServer(candidate)) {
        return candidate;
      }
    } catch {
      // 다음 단계 크기로 다시 시도합니다.
    }
  }
  return '';
}

const JEWELRY_SUBTYPE_OPTIONS = [
  { key: 'necklace', ko: '목걸이 · 펜던트', en: 'Necklace' },
  { key: 'earring', ko: '귀걸이 · 이어커프', en: 'Earring' },
  { key: 'bracelet', ko: '팔찌 · 뱅글', en: 'Bracelet' },
  { key: 'ring', ko: '반지 · 링', en: 'Ring' },
  { key: 'brooch', ko: '브로치 · 코사지', en: 'Brooch' },
];

/**
 * @param {Record<string, any> | null | undefined} profile
 * @param {Set<string> | null | undefined} dirtySet
 * @param {Record<string, any> | null | undefined} [existingOrigins]
 * @returns {Record<string, 'label' | 'photo' | 'hand'>}
 */
function seedCareOriginsFromProfile(profile, dirtySet, existingOrigins = {}) {
  /** @type {Record<string, 'label' | 'photo' | 'hand'>} */
  const seeded = {};
  if (existingOrigins && typeof existingOrigins === 'object') {
    for (const key of CARE_PROFILE_VALUE_KEYS) {
      const origin = existingOrigins[key];
      if (origin === 'label' || origin === 'photo' || origin === 'hand') {
        seeded[key] = origin;
      }
    }
  }
  if (!profile || typeof profile !== 'object') return seeded;
  const isLegacyWholeDirty = Boolean(dirtySet?.has('careProfile'));
  for (const key of CARE_PROFILE_VALUE_KEYS) {
    const val = profile[key];
    if (seeded[key] || val === undefined || val === null || val === '') continue;
    if (isLegacyWholeDirty || dirtySet?.has(`careProfile.${key}`)) {
      seeded[key] = 'hand';
    } else if (
      profile.source === 'care_label_scan' ||
      (profile.source === 'mixed' && profile.analysisSource === 'care_label_scan')
    ) {
      seeded[key] = 'label';
    } else if (profile.source === 'user_edited') {
      seeded[key] = 'hand';
    } else if (
      profile.source === 'inferred' ||
      (profile.source === 'mixed' && profile.analysisSource === 'inferred')
    ) {
      seeded[key] = 'photo';
    }
  }
  return seeded;
}

function deriveFormCareSource(careProfileOverride, origins) {
  const derived = deriveCareProfileSource(careProfileOverride, origins);
  const words = careProfileOverride.rawLabelText;
  if (!words) return derived;
  // The server keeps a choice alongside the same field's label words only for user edits.
  if (Object.keys(words).some((key) => origins[key] === 'hand')) return { source: 'user_edited' };
  if (derived?.source === 'inferred') return { source: 'mixed' };
  return derived ?? { source: 'care_label_scan' };
}

function formatFormCareTokens(profile, origins, lang) {
  if (!profile.rawLabelText) return formatCareSummaryTokens(profile, lang);
  const choices = {};
  const rest = { ...profile };
  for (const key of Object.keys(profile.rawLabelText)) {
    if (origins[key] !== 'hand') continue;
    choices[key] = profile[key];
    delete rest[key];
  }
  return [...formatCareSummaryTokens(choices, lang), ...formatCareSummaryTokens(rest, lang)];
}

function AddGarmentForm({
  activeCloset,
  isWishlistMode = false,
  isSharedCloset = false,
  lang = 'ko',
  initialDraft = null,
  onDraftChange,
  onSavingChange,
  onClose,
  onRegistered,
  showToast,
}) {
  const isWishlistTarget = Boolean(
    isWishlistMode || String(activeCloset || '').includes('__wishlist')
  );
  const frontCameraRef = useRef(null);
  const backCameraRef = useRef(null);
  const tagCameraRef = useRef(null);
  const careLabelCameraRef = useRef(null);

  const mountedRef = useRef(true);
  const onSavingChangeRef = useRef(onSavingChange);
  useEffect(() => {
    onSavingChangeRef.current = onSavingChange;
  }, [onSavingChange]);
  const dirtyFieldsRef = useRef(
    new Set(Array.isArray(initialDraft?.dirtyFields) ? initialDraft.dirtyFields : [])
  );
  const officialFieldsRef = useRef(
    new Set(Array.isArray(initialDraft?.officialFields) ? initialDraft.officialFields : [])
  );
  const cutoutRunIdRef = useRef(0);
  const cutoutAbortRef = useRef(null);
  const webLookupSeqRef = useRef(0);
  const photoSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      onSavingChangeRef.current?.(false);
      cutoutRunIdRef.current += 1;
      cutoutAbortRef.current?.abort('closed');
    };
  }, []);

  // Step state: 0 = Live Capture, 1 = Core, 2 = Wearing Details & Fit, 3 = Purchase & Care
  const [step, setStep] = useState(() =>
    typeof initialDraft?.step === 'number' && initialDraft.step >= 0 && initialDraft.step <= 3
      ? initialDraft.step
      : 0
  );
  const formRef = useRef(null);
  // Each step starts at its top, so the sticky preview never covers the step tabs or the AI status line.
  useEffect(() => {
    formRef.current?.closest('.ui-sheet-content')?.scrollTo?.({ top: 0 });
  }, [step]);
  const [liveCameraOpen, setLiveCameraOpen] = useState(false);
  const [captureProofToken, setCaptureProofToken] = useState(
    () => initialDraft?.captureProofToken ?? ''
  );

  // Captured raw compressed previews
  const [frontPreview, setFrontPreview] = useState(() => initialDraft?.frontPreview ?? null);
  const [backPreview, setBackPreview] = useState(() => initialDraft?.backPreview ?? null);
  const [neckTagPreview, setNeckTagPreview] = useState(() => initialDraft?.neckTagPreview ?? null);
  const [careLabelPreview, setCareLabelPreview] = useState(
    () => initialDraft?.careLabelPreview ?? null
  );
  const [loadingSlot, setLoadingSlot] = useState('');

  // Background cutout pipeline state
  const [activePreviewSide, setActivePreviewSide] = useState(() =>
    initialDraft?.activePreviewSide === 'back' ? 'back' : 'front'
  );
  const [showOriginal, setShowOriginal] = useState(() => Boolean(initialDraft?.showOriginal));
  const [frontCutout, setFrontCutout] = useState(() => initialDraft?.frontCutout ?? null);
  const [backCutout, setBackCutout] = useState(() => initialDraft?.backCutout ?? null);
  const [cutoutStatusFront, setCutoutStatusFront] = useState(() =>
    normalizeRestoredCutoutStatus(
      initialDraft?.cutoutStatusFront,
      Boolean(initialDraft?.frontCutout)
    )
  );
  const [cutoutStatusBack, setCutoutStatusBack] = useState(() =>
    normalizeRestoredCutoutStatus(
      initialDraft?.cutoutStatusBack,
      Boolean(initialDraft?.backCutout)
    )
  );
  const [needsStudioFront, setNeedsStudioFront] = useState(() =>
    Boolean(initialDraft?.needsStudioFront)
  );
  const [needsStudioBack, setNeedsStudioBack] = useState(() =>
    Boolean(initialDraft?.needsStudioBack)
  );
  const [studioBusySide, setStudioBusySide] = useState('');
  const [cutoutSource, setCutoutSource] = useState(
    () => initialDraft?.cutoutSource ?? 'local_ml'
  );

  // AI analysis + Official Brand DB Lookup & Sync Modal state
  const [analysisStatus, setAnalysisStatus] = useState(() =>
    initialDraft?.analysisStatus === 'analyzing' ||
    (typeof initialDraft?.analysisStatus === 'string' &&
      initialDraft.analysisStatus.startsWith('processing'))
      ? 'idle'
      : initialDraft?.analysisStatus ?? 'idle'
  ); // idle | analyzing | ready | fallback
  const [analysisNote, setAnalysisNote] = useState(() => initialDraft?.analysisNote ?? '');
  const [webLookupStatus, setWebLookupStatus] = useState(() =>
    initialDraft?.webLookupStatus === 'searching' ||
    (typeof initialDraft?.webLookupStatus === 'string' &&
      initialDraft.webLookupStatus.startsWith('processing'))
      ? 'idle'
      : initialDraft?.webLookupStatus ?? 'idle'
  ); // idle | searching | found | not_found | applied_all | applied_info_only | dismissed
  const [webMatch, setWebMatch] = useState(() => initialDraft?.webMatch ?? null);
  const [officialImageCutout, setOfficialImageCutout] = useState(
    () => initialDraft?.officialImageCutout ?? null
  );
  const [usingOfficialPhoto, setUsingOfficialPhoto] = useState(() =>
    Boolean(initialDraft?.usingOfficialPhoto)
  );
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [labelSearchBusy, setLabelSearchBusy] = useState(false);

  const tagPreviews = useMemo(
    () => [neckTagPreview, careLabelPreview].filter(Boolean),
    [neckTagPreview, careLabelPreview]
  );

  // Step 1: Core attributes
  const [category, setCategory] = useState(() => initialDraft?.category ?? '');
  const [subcategory, setSubcategory] = useState(() => initialDraft?.subcategory ?? '');
  const [name, setName] = useState(() => initialDraft?.name ?? '');
  const [colorName, setColorName] = useState(() => initialDraft?.colorName ?? '');
  const [colorHex, setColorHex] = useState(() => initialDraft?.colorHex ?? '');
  const [material, setMaterial] = useState(() => initialDraft?.material ?? '');
  const [textureFeel, setTextureFeel] = useState(() => initialDraft?.textureFeel ?? 'soft');
  const [fit, setFit] = useState(() => initialDraft?.fit ?? 'relaxed');
  const [hasStrap, setHasStrap] = useState(() =>
    typeof initialDraft?.hasStrap === 'boolean' ? initialDraft.hasStrap : true
  );
  const [bagCarryStyle, setBagCarryStyle] = useState(
    () => initialDraft?.bagCarryStyle ?? 'shoulder'
  );

  // Step 2: Wearing details, seasons, mood, fit note
  const [garmentDetails, setGarmentDetails] = useState(() => initialDraft?.garmentDetails ?? {});
  const [seasons, setSeasons] = useState(() =>
    Array.isArray(initialDraft?.seasons) ? [...initialDraft.seasons] : []
  );
  const [thickness, setThickness] = useState(() => initialDraft?.thickness ?? 'medium');
  const [waterResistant, setWaterResistant] = useState(() =>
    Boolean(initialDraft?.waterResistant)
  );
  const [styleMood, setStyleMood] = useState(() => initialDraft?.styleMood ?? 'minimal');
  const [formality, setFormality] = useState(() => initialDraft?.formality ?? 'smart');
  const [fitNote, setFitNote] = useState(() => initialDraft?.fitNote ?? '');

  // Step 3: Optional purchase & care metadata
  const [brand, setBrand] = useState(() => initialDraft?.brand ?? '');
  const [productCode, setProductCode] = useState(() => initialDraft?.productCode ?? '');
  const [price, setPrice] = useState(() => initialDraft?.price ?? '');
  const [purchaseDate, setPurchaseDate] = useState(() => initialDraft?.purchaseDate ?? '');
  const [purchaseStore, setPurchaseStore] = useState(() => initialDraft?.purchaseStore ?? '');
  const [ownershipScope, setOwnershipScope] = useState(
    () => initialDraft?.ownershipScope ?? 'personal'
  );
  const [wishlistUrl, setWishlistUrl] = useState(() => initialDraft?.wishlistUrl ?? '');
  const [wishlistPriority, setWishlistPriority] = useState(
    () => initialDraft?.wishlistPriority ?? 'medium'
  );
  const [size, setSize] = useState(() => initialDraft?.size ?? '');
  const [materialComposition, setMaterialComposition] = useState(
    () => initialDraft?.materialComposition ?? ''
  );
  const [careTip, setCareTip] = useState(() => initialDraft?.careTip ?? '');
  const [careProfileOverride, setCareProfileOverride] = useState(
    () => initialDraft?.careProfileOverride ?? null
  );
  const [careFieldOrigins, setCareFieldOrigins] = useState(() =>
    seedCareOriginsFromProfile(
      initialDraft?.careProfileOverride,
      new Set(Array.isArray(initialDraft?.dirtyFields) ? initialDraft.dirtyFields : []),
      initialDraft?.careFieldOrigins
    )
  );
  const careProfileOverrideRef = useRef(careProfileOverride);
  const careFieldOriginsRef = useRef(careFieldOrigins);
  useEffect(() => {
    careProfileOverrideRef.current = careProfileOverride;
  }, [careProfileOverride]);
  useEffect(() => {
    careFieldOriginsRef.current = careFieldOrigins;
  }, [careFieldOrigins]);
  const [legacyCareRetakeWarning, setLegacyCareRetakeWarning] = useState(() =>
    Boolean(initialDraft?.legacyCareRetakeWarning)
  );
  const [officialSourceUrl, setOfficialSourceUrl] = useState(
    () => initialDraft?.officialSourceUrl ?? ''
  );
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [submitIdempotencyKey, setSubmitIdempotencyKey] = useState(
    () => initialDraft?.submitIdempotencyKey ?? ''
  );
  const submitIdempotencyKeyRef = useRef(initialDraft?.submitIdempotencyKey ?? '');

  const onDraftChangeRef = useRef(onDraftChange);
  useEffect(() => {
    onDraftChangeRef.current = onDraftChange;
  }, [onDraftChange]);

  useEffect(() => {
    if (submitting) return;
    onDraftChangeRef.current?.({
      step,
      captureProofToken,
      frontPreview,
      backPreview,
      neckTagPreview,
      careLabelPreview,
      activePreviewSide,
      showOriginal,
      frontCutout,
      backCutout,
      cutoutStatusFront,
      cutoutStatusBack,
      needsStudioFront,
      needsStudioBack,
      cutoutSource,
      analysisStatus,
      analysisNote,
      webLookupStatus,
      webMatch,
      officialImageCutout,
      usingOfficialPhoto,
      dirtyFields: Array.from(dirtyFieldsRef.current),
      officialFields: Array.from(officialFieldsRef.current),
      category,
      subcategory,
      name,
      colorName,
      colorHex,
      material,
      textureFeel,
      fit,
      hasStrap,
      bagCarryStyle,
      garmentDetails,
      seasons,
      thickness,
      waterResistant,
      styleMood,
      formality,
      fitNote,
      brand,
      productCode,
      price,
      purchaseDate,
      purchaseStore,
      ownershipScope,
      wishlistUrl,
      wishlistPriority,
      size,
      materialComposition,
      careTip,
      careProfileOverride,
      careFieldOrigins,
      legacyCareRetakeWarning,
      officialSourceUrl,
      submitIdempotencyKey,
    });
  }, [
    submitting,
    step,
    captureProofToken,
    frontPreview,
    backPreview,
    neckTagPreview,
    careLabelPreview,
    activePreviewSide,
    showOriginal,
    frontCutout,
    backCutout,
    cutoutStatusFront,
    cutoutStatusBack,
    needsStudioFront,
    needsStudioBack,
    cutoutSource,
    analysisStatus,
    analysisNote,
    webLookupStatus,
    webMatch,
    officialImageCutout,
    usingOfficialPhoto,
    category,
    subcategory,
    name,
    colorName,
    colorHex,
    material,
    textureFeel,
    fit,
    hasStrap,
    bagCarryStyle,
    garmentDetails,
    seasons,
    thickness,
    waterResistant,
    styleMood,
    formality,
    fitNote,
    brand,
    productCode,
    price,
    purchaseDate,
    purchaseStore,
    ownershipScope,
    wishlistUrl,
    wishlistPriority,
    size,
    materialComposition,
    careTip,
    careProfileOverride,
    careFieldOrigins,
    legacyCareRetakeWarning,
    officialSourceUrl,
    submitIdempotencyKey,
  ]);

  const markDirty = (field) => {
    dirtyFieldsRef.current.add(field);
    officialFieldsRef.current.delete(field);
  };

  // Official values stay protected from photo AI, yet clear when the photo is replaced.
  const markOfficial = (field) => {
    dirtyFieldsRef.current.add(field);
    officialFieldsRef.current.add(field);
  };

  const applyMemberCareEdit = (buildPatch) => {
    const prev = careProfileOverrideRef.current;
    /** @type {Record<string, any>} */
    const base = prev && typeof prev === 'object' ? { ...prev } : {};
    const patch = buildPatch(base);
    const nextOrigins = seedCareOriginsFromProfile(
      base,
      dirtyFieldsRef.current,
      careFieldOriginsRef.current
    );
    for (const key of CARE_PROFILE_VALUE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) {
        if (patch[key] === undefined || patch[key] === null || patch[key] === '') {
          delete nextOrigins[key];
        } else {
          nextOrigins[key] = 'hand';
        }
      }
    }
    careFieldOriginsRef.current = nextOrigins;
    setCareFieldOrigins(nextOrigins);
    delete base.analysisSource;
    /** @type {Record<string, any>} */
    const next = { ...base, ...patch };
    const derived = deriveFormCareSource(next, nextOrigins);
    const nextCare = derived
      ? {
          ...next,
          source: derived.source,
          ...(derived.analysisSource ? { analysisSource: derived.analysisSource } : {}),
        }
      : { ...next, source: 'user_edited' };
    careProfileOverrideRef.current = nextCare;
    setCareProfileOverride(nextCare);
  };

  const categoryOptions = [
    ...WARDROBE_CATEGORY_OPTIONS,
    {
      key: 'jewelry',
      label: tx(lang, '주얼리', 'Jewelry'),
      defaultSubcategory: 'necklace',
    },
  ];

  const isBagSelection =
    category === 'bag' || (category === 'accessory' && BAG_SUBCATEGORY_SET.has(subcategory));

  const subtypeOptions =
    category === 'accessory'
      ? ACCESSORY_SUBTYPE_OPTIONS
      : category === 'jewelry'
        ? JEWELRY_SUBTYPE_OPTIONS
        : SUBCATEGORY_OPTIONS_BY_CATEGORY[category] || null;

  const handleSelectCategory = (nextCat, userTriggered = true) => {
    if (userTriggered) markDirty('category');
    setCategory(nextCat);
    if (!userTriggered) return;
    if (nextCat === 'accessory') {
      setSubcategory('bag');
      const inferred = inferBagCarrySpec({ category: 'accessory', subcategory: 'bag' });
      setHasStrap(Boolean(inferred.has_strap));
      setBagCarryStyle(inferred.bag_carry_style || 'shoulder');
    } else if (nextCat === 'jewelry') {
      setSubcategory('necklace');
    } else {
      const defaults = SUBCATEGORY_OPTIONS_BY_CATEGORY[nextCat];
      if (defaults?.[0]) setSubcategory(defaults[0].key);
    }
  };

  const handleSelectSubpart = (nextSub) => {
    markDirty('subcategory');
    setSubcategory(nextSub);
    if (BAG_SUBCATEGORY_SET.has(nextSub)) {
      const inferred = inferBagCarrySpec({ category: 'accessory', subcategory: nextSub });
      setHasStrap(Boolean(inferred.has_strap));
      setBagCarryStyle(inferred.bag_carry_style || 'hand_only');
    }
  };

  const clearOfficialInfo = () => {
    setWebMatch(null);
    setOfficialImageCutout(null);
    setUsingOfficialPhoto(false);
    setWebLookupStatus('idle');
    setSyncModalOpen(false);
    setOfficialSourceUrl('');
    setCutoutSource((s) => (s === 'official_web' ? 'local_ml' : s));
    const official = officialFieldsRef.current;
    const dirty = dirtyFieldsRef.current;
    for (const field of official) dirty.delete(field);
    if (official.has('name')) setName('');
    if (official.has('color')) {
      setColorName('');
      setColorHex('');
    }
    if (official.has('material')) setMaterial('');
    if (official.has('fit')) setFit('relaxed');
    if (official.has('price')) setPrice('');
    if (official.has('purchaseStore')) setPurchaseStore('');
    if (official.has('fitNote')) setFitNote('');
    official.clear();
    if (!dirty.has('brand')) setBrand('');
    if (!dirty.has('productCode')) setProductCode('');
    if (!dirty.has('size')) setSize('');
    if (!dirty.has('materialComposition')) setMaterialComposition('');
    if (!dirty.has('careTip')) setCareTip('');
    if (!dirty.has('careProfile')) {
      const prevCare = careProfileOverrideRef.current;
      if (!prevCare || typeof prevCare !== 'object') {
        careProfileOverrideRef.current = null;
        careFieldOriginsRef.current = {};
        setCareProfileOverride(null);
        setCareFieldOrigins({});
      } else {
        /** @type {Record<string, any>} */
        const kept = Object.fromEntries(
          Object.entries(prevCare).filter(([key]) => dirty.has(`careProfile.${key}`))
        );
        /** @type {Record<string, 'label' | 'photo' | 'hand'>} */
        const keptOrigins = {};
        for (const key of CARE_PROFILE_VALUE_KEYS) {
          if (
            dirty.has(`careProfile.${key}`) &&
            kept[key] !== undefined &&
            kept[key] !== null &&
            kept[key] !== ''
          ) {
            keptOrigins[key] = 'hand';
          }
        }
        careFieldOriginsRef.current = keptOrigins;
        setCareFieldOrigins(keptOrigins);
        const hasKeptValue = Object.keys(keptOrigins).length > 0;
        if (!hasKeptValue && Object.keys(kept).length === 0) {
          careProfileOverrideRef.current = null;
          setCareProfileOverride(null);
        } else {
          const nextCare =
            hasKeptValue && !dirty.has('careProfile.source')
              ? { ...kept, source: 'user_edited' }
              : kept;
          careProfileOverrideRef.current = nextCare;
          setCareProfileOverride(nextCare);
        }
      }
    }
  };

  const invalidatePhotoAnalysis = ({ replaced = false } = {}) => {
    if (replaced) {
      clearOfficialInfo();
      const dirty = dirtyFieldsRef.current;
      if (dirty.has('careProfile') || dirty.has('garmentDetails')) {
        setLegacyCareRetakeWarning(true);
      }
      if (!dirty.has('category')) setCategory('');
      if (!dirty.has('subcategory')) setSubcategory('');
      if (!dirty.has('name')) setName('');
      if (!dirty.has('color')) {
        setColorName('');
        setColorHex('');
      }
      if (!dirty.has('material')) setMaterial('');
      if (!dirty.has('textureFeel')) setTextureFeel('soft');
      if (!dirty.has('fit')) setFit('relaxed');
      if (!dirty.has('seasons')) setSeasons([]);
      if (!dirty.has('thickness')) setThickness('medium');
      if (!dirty.has('waterResistant')) setWaterResistant(false);
      if (!dirty.has('styleMood')) setStyleMood('minimal');
      if (!dirty.has('formality') && !dirty.has('styleMood')) setFormality('smart');
      if (!dirty.has('garmentDetails')) {
        setGarmentDetails((prev) => {
          if (!prev || typeof prev !== 'object') return {};
          const keepSizeKeys = dirty.has('size');
          return Object.fromEntries(
            Object.entries(prev).filter(
              ([key]) =>
                dirty.has(`garmentDetails.${key}`) ||
                (keepSizeKeys && (key === 'size_system' || key === 'waist_inch'))
            )
          );
        });
      }
      if (!dirty.has('fitNote')) setFitNote('');
    }
    photoSeqRef.current += 1;
    cutoutAbortRef.current?.abort('photo-changed');
    setAnalysisStatus('idle');
    setAnalysisNote('');
    setLabelSearchBusy(false);
    setStudioBusySide('');
    setCutoutStatusFront((s) =>
      s === 'processing_studio' && frontCutout ? 'ready_local' : s.startsWith('processing') ? 'idle' : s
    );
    setCutoutStatusBack((s) =>
      s === 'processing_studio' && backCutout ? 'ready_local' : s.startsWith('processing') ? 'idle' : s
    );
    setWebLookupStatus((s) => (s === 'searching' ? 'idle' : s));
  };

  const handlePickPhoto = async (slot, event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setLoadingSlot(slot);
    try {
      const maxSide = slot === 'tag' || slot === 'care_label' ? 1280 : 1200;
      const compressed = await prepareUploadPreview(file, maxSide, 0.86);
      if (!mountedRef.current) return;

      if (slot === 'front') {
        invalidatePhotoAnalysis({ replaced: Boolean(frontPreview) });
        setFrontPreview(compressed);
        setFrontCutout(null);
        setCutoutStatusFront('idle');
        setNeedsStudioFront(false);
        setUsingOfficialPhoto(false);
      } else if (slot === 'back') {
        invalidatePhotoAnalysis({ replaced: Boolean(backPreview) });
        setBackPreview(compressed);
        setBackCutout(null);
        setCutoutStatusBack('idle');
        setNeedsStudioBack(false);
      } else if (slot === 'tag') {
        invalidatePhotoAnalysis({ replaced: Boolean(neckTagPreview) });
        setNeckTagPreview(compressed);
      } else if (slot === 'care_label') {
        invalidatePhotoAnalysis({ replaced: Boolean(careLabelPreview) });
        setCareLabelPreview(compressed);
      }
      triggerHaptic('selection');
    } catch (err) {
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '사진을 불러오지 못했습니다.', 'Failed to read photo.')
      );
    } finally {
      if (mountedRef.current) setLoadingSlot('');
    }
  };

  const triggerWebLookup = async (params, { openModalOnMatch = false } = {}) => {
    const seq = ++webLookupSeqRef.current;
    const photoSeq = photoSeqRef.current;
    const isStale = () =>
      !mountedRef.current || photoSeqRef.current !== photoSeq || seq !== webLookupSeqRef.current;
    setWebMatch(null);
    setOfficialImageCutout(null);
    setUsingOfficialPhoto(false);
    setWebLookupStatus('searching');
    try {
      const res = await apiFetch('/garments/web-lookup', {
        method: 'POST',
        body: JSON.stringify({ ...params, lang }),
      });
      if (isStale()) return null;
      const match = res?.match;
      if (match?.found) {
        setWebMatch(match);
        setWebLookupStatus('found');
        if (match.official_image_data) {
          keyStudioWhiteCutout(match.official_image_data, { targetSizePx: 640 })
            .then((keyed) => {
              if (isStale()) return null;
              setOfficialImageCutout(keyed.cutoutDataUrl);
            })
            .catch(() => {
              if (isStale()) return null;
              setOfficialImageCutout(match.official_image_data);
            });
        }
        if (openModalOnMatch) {
          setSyncModalOpen(true);
        }
        return match;
      } else {
        setWebMatch(null);
        setWebLookupStatus('not_found');
        if (openModalOnMatch) {
          showToast?.(
            tx(
              lang,
              '공식 브랜드 DB에서 일치하는 품번/제품을 찾지 못했습니다. 라벨을 더 선명하게 찍어 보세요.',
              'No exact official product found in brand DB. Try a clearer close-up of the label.'
            )
          );
        }
        return null;
      }
    } catch (err) {
      if (isStale()) return null;
      if (isAiConsentRequiredError(err)) {
        if (mountedRef.current) {
          setWebLookupStatus('idle');
          if (openModalOnMatch) {
            setAnalysisNote(
              tx(
                lang,
                AI_CONSENT_REFUSED_COPY.garmentManual.ko,
                AI_CONSENT_REFUSED_COPY.garmentManual.en
              )
            );
          }
        }
        return null;
      }
      setWebLookupStatus('idle');
      if (openModalOnMatch) {
        showToast?.(
          tx(
            lang,
            '공식 브랜드 DB 검색 중 오류가 발생했습니다.',
            'Official brand DB search failed.'
          )
        );
      }
      return null;
    }
  };

  const handleLabelBrandDbSearch = async () => {
    if (labelSearchBusy || webLookupStatus === 'searching') return;
    if (tagPreviews.length === 0 && !brand.trim() && !productCode.trim()) {
      showToast?.(
        tx(
          lang,
          '목탭이나 내부 세탁 케어 라벨 사진을 먼저 촬영·선택해 주세요.',
          'Please capture or select a neck tag or care label photo first.'
        )
      );
      return;
    }

    const photoSeq = photoSeqRef.current;
    setLabelSearchBusy(true);
    clearAiConsentDeclineCooldown();
    triggerHaptic('selection');
    try {
      let lookupPayload = {
        brand: brand.trim(),
        product_code: productCode.trim(),
        query: '',
        name: name.trim(),
        category,
        color_name: colorName,
        material,
      };

      if (tagPreviews.length > 0) {
        const labelFrontImage = frontCutout?.cutoutDataUrl || frontPreview || null;
        const labelBackImage = backCutout?.cutoutDataUrl || backPreview || null;
        const labelRequestId = buildVisionRequestId({
          frontImage: labelFrontImage,
          backImage: labelBackImage,
          tagImages: tagPreviews,
        });
        const visionRes = await runVisionAnalyzeWithInProgressRetry(
          () =>
            apiFetch('/garments/vision-analyze', {
              method: 'POST',
              headers: { 'X-Idempotency-Key': labelRequestId },
              body: JSON.stringify({
                purpose: 'register',
                front_image: labelFrontImage,
                back_image: labelBackImage,
                tag_images: tagPreviews,
                lang,
              }),
            }),
          {
            shouldStop: () => !mountedRef.current || photoSeqRef.current !== photoSeq,
          }
        );
        if (!mountedRef.current || photoSeqRef.current !== photoSeq) return;
        emitAiQuotaUpdated(visionRes?.quota);
        const a = visionRes?.analysis;
        if (a) {
          if (a.brand && !dirtyFieldsRef.current.has('brand')) setBrand(a.brand);
          if (a.product_code && !dirtyFieldsRef.current.has('productCode')) {
            setProductCode(a.product_code);
          }
          if (a.material_composition && !dirtyFieldsRef.current.has('materialComposition')) {
            setMaterialComposition(a.material_composition);
          }
          if (a.size && !dirtyFieldsRef.current.has('size')) setSize(a.size);
          if (a.care_tip && !dirtyFieldsRef.current.has('careTip')) setCareTip(a.care_tip);

          lookupPayload = {
            brand: a.brand || brand.trim(),
            product_code: a.product_code || productCode.trim(),
            query: a.web_search_query || '',
            name: (lang === 'en' ? a.name_en : a.name_ko) || name.trim(),
            category: a.category || category,
            color_name: a.color_name || colorName,
            material: a.material || material,
          };
        }
      }

      await triggerWebLookup(lookupPayload, { openModalOnMatch: true });
    } catch (err) {
      if (isAiConsentRequiredError(err)) {
        if (mountedRef.current && photoSeqRef.current === photoSeq) {
          if (frontPreview) {
            setAnalysisStatus((prev) => (prev === 'ready' ? prev : 'fallback'));
            setAnalysisNote(
              tx(
                lang,
                AI_CONSENT_REFUSED_COPY.garmentManual.ko,
                AI_CONSENT_REFUSED_COPY.garmentManual.en
              )
            );
            setStep(1);
          } else {
            showToast?.(
              tx(
                lang,
                AI_CONSENT_REFUSED_COPY.garmentLabelNoFront.ko,
                AI_CONSENT_REFUSED_COPY.garmentLabelNoFront.en
              )
            );
          }
        }
        return;
      }
      if (isVisionQuotaExceededError(err)) {
        emitAiQuotaUpdated();
        if (mountedRef.current && photoSeqRef.current === photoSeq) {
          const quotaMsg = getVisionQuotaExceededMessage(err, lang);
          if (frontPreview) {
            setAnalysisStatus((prev) => (prev === 'ready' ? prev : 'fallback'));
            setAnalysisNote(quotaMsg);
            setStep(1);
          } else {
            showToast?.(quotaMsg);
          }
        }
        return;
      }
      if (mountedRef.current && photoSeqRef.current === photoSeq) {
        showToast?.(
          localizeApiMessage(err?.message, lang) ||
            tx(lang, '라벨 분석 및 공식 DB 검색에 실패했습니다.', 'Label scan & brand DB search failed.')
        );
      }
    } finally {
      if (mountedRef.current && photoSeqRef.current === photoSeq) setLabelSearchBusy(false);
    }
  };

  // Start Privacy-First On-Device Cutout Queue (Front -> optional Back) -> AI Vision Analysis -> Web Lookup
  const startAnalysisAndGuidedFlow = () => {
    const requiresBackPhoto = false;
    if (!frontPreview || (requiresBackPhoto && !backPreview)) {
      showToast?.(
        isWishlistTarget
          ? tx(
              lang,
              '위시리스트는 앞면 사진 1장만 있어도 바로 담을 수 있어요.',
              'Wishlist items only need 1 front photo.'
            )
          : tx(
              lang,
              '앞면 사진 1장을 먼저 촬영하거나 선택해 주세요.',
              'Please capture or select 1 front photo first.'
            )
      );
      return;
    }

    clearAiConsentDeclineCooldown();
    triggerHaptic('medium');
    setStep(1);
    setActivePreviewSide('front');
    setShowOriginal(false);
    const runId = ++cutoutRunIdRef.current;
    cutoutAbortRef.current?.abort('new-run');
    const cutoutController = new AbortController();
    cutoutAbortRef.current = cutoutController;
    const photoSeq = photoSeqRef.current;
    const isStale = () =>
      !mountedRef.current || photoSeqRef.current !== photoSeq || cutoutRunIdRef.current !== runId;

    (async () => {
      setAnalysisStatus('analyzing');
      setAnalysisNote('');

      let frontCutoutPreview = frontCutout?.cutoutDataUrl || null;
      let backCutoutPreview = backCutout?.cutoutDataUrl || null;

      // Track B (Privacy-First): Strip room backgrounds on-device BEFORE Vision API upload
      if (!frontCutoutPreview) {
        setCutoutStatusFront('processing_local');
        try {
          const frontRes = await runOnDeviceMlCutout(frontPreview, {
            targetSizePx: 640,
            paddingRatio: 0.1,
            signal: cutoutController.signal,
          });
          if (isStale()) return;
          setFrontCutout(frontRes);
          frontCutoutPreview = frontRes?.cutoutDataUrl || null;
          setCutoutStatusFront('ready_local');
          setCutoutSource(frontRes.providerId === 'ondevice-ml-cutout-v1' ? 'local_ml' : 'client_fast');
          if (frontRes.quality?.needsStudioRefinement) {
            setNeedsStudioFront(true);
          }
        } catch {
          if (isStale()) return;
          setCutoutStatusFront('needs_studio');
          setNeedsStudioFront(true);
        }
      }

      if (isStale()) return;

      if (backPreview && !backCutoutPreview) {
        setCutoutStatusBack('processing_local');
        try {
          const backRes = await runOnDeviceMlCutout(backPreview, {
            targetSizePx: 640,
            paddingRatio: 0.1,
            signal: cutoutController.signal,
          });
          if (isStale()) return;
          setBackCutout(backRes);
          backCutoutPreview = backRes?.cutoutDataUrl || null;
          setCutoutStatusBack('ready_local');
          if (backRes.quality?.needsStudioRefinement) {
            setNeedsStudioBack(true);
          }
        } catch {
          if (isStale()) return;
          setCutoutStatusBack('needs_studio');
          setNeedsStudioBack(true);
        }
      }

      if (isStale()) return;

      // Track A: Server-side Vision analysis prefers on-device cutout WebP to avoid uploading room backgrounds
      const visionFrontImage = frontCutoutPreview || frontPreview;
      const visionBackImage = backCutoutPreview || backPreview;
      const visionRequestId = buildVisionRequestId({
        frontImage: visionFrontImage,
        backImage: visionBackImage,
        tagImages: tagPreviews,
      });
      try {
        const res = await runVisionAnalyzeWithInProgressRetry(
          () =>
            apiFetch('/garments/vision-analyze', {
              method: 'POST',
              headers: { 'X-Idempotency-Key': visionRequestId },
              signal: cutoutController.signal,
              body: JSON.stringify({
                purpose: 'register',
                front_image: visionFrontImage,
                back_image: visionBackImage,
                tag_images: tagPreviews,
                lang,
              }),
            }),
          { signal: cutoutController.signal, shouldStop: isStale }
        );
        if (isStale()) return;
        emitAiQuotaUpdated(res?.quota);
        const a = /** @type {Record<string, any> | null | undefined} */ (res?.analysis);
        if (!a) {
          setAnalysisStatus('fallback');
          setAnalysisNote(sanitizeAnalysisErrorMessage('', '', lang));
          return;
        }

        const dirty = dirtyFieldsRef.current;
        if (!dirty.has('category')) {
          if (a.category) handleSelectCategory(a.category, false);
          else if ('category' in a) setCategory('');
        }
        if (!dirty.has('subcategory')) {
          if (typeof a.subcategory === 'string' && a.subcategory.trim()) {
            setSubcategory(a.subcategory.trim());
          } else if ('subcategory' in a) {
            setSubcategory('');
          }
        }
        if (!dirty.has('name')) {
          const suggested = lang === 'en' ? a.name_en || a.name_ko : a.name_ko || a.name_en;
          if (suggested) setName(suggested);
        }
        if (!dirty.has('color')) {
          if ('color_name' in a) {
            setColorName(typeof a.color_name === 'string' ? a.color_name.trim() : '');
          } else if (a.color_name) {
            setColorName(a.color_name);
          }
          if ('color_hex' in a) {
            setColorHex(typeof a.color_hex === 'string' ? a.color_hex.trim() : '');
          } else if (a.color_hex) {
            setColorHex(a.color_hex);
          }
        }
        if (!dirty.has('material')) {
          if ('material' in a) {
            setMaterial(typeof a.material === 'string' ? a.material.trim() : '');
          } else if (a.material) {
            setMaterial(a.material);
          }
        }
        if (!dirty.has('textureFeel') && a.texture_feel) setTextureFeel(a.texture_feel);
        if (!dirty.has('fit') && a.fit) setFit(a.fit);
        if (!dirty.has('seasons') && Array.isArray(a.seasons)) {
          setSeasons(a.seasons);
        }
        if (!dirty.has('thickness') && a.thickness) setThickness(a.thickness);
        if (!dirty.has('waterResistant')) setWaterResistant(Boolean(a.water_resistant));
        if (!dirty.has('styleMood') && a.style_mood) setStyleMood(a.style_mood);
        if (!dirty.has('formality') && a.formality) setFormality(a.formality);
        if (!dirty.has('garmentDetails') && a.garment_details && typeof a.garment_details === 'object' && !Array.isArray(a.garment_details)) {
          const keepSizeKeys = dirty.has('size');
          const nextDetails = Object.fromEntries(
            Object.entries(a.garment_details).filter(
              ([key]) =>
                !dirty.has(`garmentDetails.${key}`) &&
                !(keepSizeKeys && (key === 'size_system' || key === 'waist_inch'))
            )
          );
          if (Object.keys(nextDetails).length > 0) {
            setGarmentDetails((prev) => ({
              ...(prev && typeof prev === 'object' ? prev : {}),
              ...nextDetails,
            }));
          }
        }
        if (!dirty.has('fitNote') && a.suggested_fit_note) {
          setFitNote(a.suggested_fit_note);
        }
        if (!dirty.has('brand') && a.brand) setBrand(a.brand);
        if (!dirty.has('productCode') && a.product_code) setProductCode(a.product_code);
        if (!dirty.has('size') && a.size) setSize(a.size);
        if (!dirty.has('materialComposition') && a.material_composition) {
          setMaterialComposition(a.material_composition);
        }
        if (!dirty.has('careTip') && a.care_tip) setCareTip(a.care_tip);
        if (!dirty.has('careProfile') && a.care_profile && typeof a.care_profile === 'object') {
          const rawCp = a.care_profile;
          const rawLabelText = sanitizeCareLabelText(rawCp.rawLabelText);
          const nextCare = {
            ...(rawLabelText ? { rawLabelText } : {}),
            ...(['dry_clean_only', 'hand_wash', 'wool_delicate', 'machine_normal', 'spot_clean'].includes(
              rawCp.washMethod
            )
              ? { washMethod: rawCp.washMethod }
              : {}),
            ...(rawCp.waterTempC !== null &&
            rawCp.waterTempC !== undefined &&
            rawCp.waterTempC !== '' &&
            typeof rawCp.waterTempC !== 'boolean' &&
            [0, 30, 40, 60].includes(Number(rawCp.waterTempC))
              ? { waterTempC: Number(rawCp.waterTempC) }
              : {}),
            ...(['allowed', 'low_heat', 'no_tumble_flat', 'no_tumble_hang'].includes(rawCp.tumbleDry)
              ? { tumbleDry: rawCp.tumbleDry }
              : {}),
            ...(['allowed', 'oxygen_only', 'no_bleach'].includes(rawCp.bleach)
              ? { bleach: rawCp.bleach }
              : {}),
            ...(['allowed', 'low_cloth', 'no_iron'].includes(rawCp.iron)
              ? { iron: rawCp.iron }
              : {}),
            ...(['high', 'medium', 'low'].includes(rawCp.colorBleedRisk)
              ? { colorBleedRisk: rawCp.colorBleedRisk }
              : {}),
            ...(['white_light', 'dark_vivid', 'denim_indigo'].includes(rawCp.colorGroup)
              ? { colorGroup: rawCp.colorGroup }
              : {}),
            ...(typeof rawCp.needsLaundryNet === 'boolean'
              ? { needsLaundryNet: rawCp.needsLaundryNet }
              : {}),
          };
          if (Object.keys(nextCare).length > 0) {
            const incomingCare = Object.fromEntries(
              Object.entries(nextCare).filter(([key]) => !dirty.has(`careProfile.${key}`))
            );
            if (Object.keys(incomingCare).length > 0) {
              /** @type {Record<string, any>} */
              const prevObj =
                careProfileOverrideRef.current && typeof careProfileOverrideRef.current === 'object'
                  ? careProfileOverrideRef.current
                  : {};
              const rawFieldSources =
                rawCp.fieldSources &&
                typeof rawCp.fieldSources === 'object' &&
                !Array.isArray(rawCp.fieldSources)
                  ? rawCp.fieldSources
                  : null;
              const nextOrigins = seedCareOriginsFromProfile(
                prevObj,
                dirty,
                careFieldOriginsRef.current
              );
              for (const key of Object.keys(incomingCare)) {
                if (key === 'rawLabelText') continue;
                const fieldSource = rawFieldSources ? rawFieldSources[key] : undefined;
                /* An answer without per-field evidence (an older server) counts as an estimate. */
                nextOrigins[key] = fieldSource === 'label' ? 'label' : 'photo';
              }
              const merged = { ...prevObj, ...incomingCare };
              for (const key of Object.keys(merged.rawLabelText || {})) {
                if (nextOrigins[key] === 'hand') continue;
                delete merged[key];
                delete nextOrigins[key];
              }
              careFieldOriginsRef.current = nextOrigins;
              setCareFieldOrigins(nextOrigins);
              if (dirty.has('careProfile.source')) {
                careProfileOverrideRef.current = merged;
                setCareProfileOverride(merged);
              } else {
                delete merged.analysisSource;
                const derived = deriveFormCareSource(merged, nextOrigins);
                const nextCare = derived
                  ? {
                      ...merged,
                      source: derived.source,
                      ...(derived.analysisSource ? { analysisSource: derived.analysisSource } : {}),
                    }
                  : merged;
                careProfileOverrideRef.current = nextCare;
                setCareProfileOverride(nextCare);
              }
            }
          }
        }

        if (a.background_quality?.hasClutterOrBodyPart) {
          setNeedsStudioFront(true);
          setNeedsStudioBack(true);
        }

        const missingFields = Array.isArray(a.missing_fields)
          ? a.missing_fields
          : Array.isArray(res?.missing_fields)
            ? res.missing_fields
            : [];
        setAnalysisStatus('ready');
        setAnalysisNote(
          missingFields.length > 0
            ? tx(
                lang,
                '일부 항목을 사진에서 읽지 못했어요. 빈 칸을 직접 선택해 주세요.',
                "Couldn't read some details from the photo. Please pick the blank fields."
              )
            : a.has_tag_images
              ? tx(
                  lang,
                  '앞·뒤 사진과 탭 정보를 바탕으로 기본값을 채웠어요.',
                  'Pre-filled defaults from front, back, and tag photos.'
                )
              : tx(
                  lang,
                  '앞·뒤 사진을 분석해 기본값을 채웠어요. 수정이 필요한 항목만 눌러 변경해 주세요.',
                  'Pre-filled defaults from front & back photos. Tap any field to adjust.'
                )
        );

        // Track C: Trigger Official Web Product Lookup when tags or identifiable brand/code exist
        if (a.has_identifiable_product || tagPreviews.length > 0) {
          triggerWebLookup({
            brand: a.brand || '',
            product_code: a.product_code || '',
            query: a.web_search_query || '',
            name: lang === 'en' ? a.name_en : a.name_ko,
            category: a.category,
            color_name: a.color_name,
            material: a.material,
          });
        }
      } catch (err) {
        if (isStale()) return;
        setAnalysisStatus('fallback');
        if (isAiConsentRequiredError(err)) {
          setAnalysisNote(
            tx(
              lang,
              AI_CONSENT_REFUSED_COPY.garmentManual.ko,
              AI_CONSENT_REFUSED_COPY.garmentManual.en
            )
          );
          return;
        }
        if (isVisionQuotaExceededError(err)) {
          emitAiQuotaUpdated();
          setAnalysisNote(getVisionQuotaExceededMessage(err, lang));
          return;
        }
        setAnalysisNote(
          sanitizeAnalysisErrorMessage(
            err?.message,
            localizeApiMessage(err?.message, lang),
            lang
          )
        );
      }
    })();
  };

  const handleRunStudioRefinement = async (side = activePreviewSide) => {
    const sourceImg = side === 'back' ? backPreview : frontPreview;
    if (!sourceImg || studioBusySide) return;

    const photoSeq = photoSeqRef.current;
    clearAiConsentDeclineCooldown();
    setStudioBusySide(side);
    if (side === 'front') setCutoutStatusFront('processing_studio');
    else setCutoutStatusBack('processing_studio');

    try {
      const res = await apiFetch('/garments/studio-cutout', {
        method: 'POST',
        body: JSON.stringify({
          image_data: sourceImg,
          category,
          side,
          color_name: colorName,
          material,
        }),
      });
      if (!mountedRef.current || photoSeqRef.current !== photoSeq) return;
      if (!res?.studioImageDataUrl) {
        throw new Error(tx(lang, '보정 이미지를 받지 못했습니다.', 'Missing refined image.'));
      }
      const keyed = await keyStudioWhiteCutout(res.studioImageDataUrl, {
        targetSizePx: 640,
        paddingRatio: 0.09,
      });
      if (!mountedRef.current || photoSeqRef.current !== photoSeq) return;

      if (side === 'front') {
        setFrontCutout(keyed);
        setCutoutStatusFront('ready_studio');
        setNeedsStudioFront(false);
        setUsingOfficialPhoto(false);
        setCutoutSource('ai_studio');
      } else {
        setBackCutout(keyed);
        setCutoutStatusBack('ready_studio');
        setNeedsStudioBack(false);
      }
      setShowOriginal(false);
      triggerHaptic('medium');
      showToast?.(
        tx(lang, 'AI 스튜디오 배경 제거 보정이 완료되었어요.', 'AI Studio cutout complete.')
      );
    } catch (err) {
      if (isAiConsentRequiredError(err)) {
        if (mountedRef.current && photoSeqRef.current === photoSeq) {
          if (side === 'front') setCutoutStatusFront(frontCutout ? 'ready_local' : 'idle');
          else setCutoutStatusBack(backCutout ? 'ready_local' : 'idle');
          setAnalysisNote(
            tx(
              lang,
              AI_CONSENT_REFUSED_COPY.studioCutout.ko,
              AI_CONSENT_REFUSED_COPY.studioCutout.en
            )
          );
        }
        return;
      }
      if (mountedRef.current && photoSeqRef.current === photoSeq) {
        if (side === 'front') setCutoutStatusFront(frontCutout ? 'ready_local' : 'needs_studio');
        else setCutoutStatusBack(backCutout ? 'ready_local' : 'needs_studio');
        showToast?.(
          sanitizeAnalysisErrorMessage(
            err?.message,
            localizeApiMessage(err?.message, lang),
            lang,
            {
              ko: 'AI 스튜디오 보정을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.',
              en: 'Could not finish AI Studio cutout. Please try again shortly.',
            }
          )
        );
      }
    } finally {
      if (mountedRef.current && photoSeqRef.current === photoSeq) setStudioBusySide('');
    }
  };

  const applyOfficialMatchFields = (includePhoto) => {
    if (!webMatch) return;
    if (webMatch.official_name) {
      markOfficial('name');
      setName(webMatch.official_name);
    }
    if (webMatch.brand) {
      markOfficial('brand');
      setBrand(webMatch.brand);
    }
    if (webMatch.product_code) {
      markOfficial('productCode');
      setProductCode(webMatch.product_code);
    }
    if (webMatch.color_name) {
      markOfficial('color');
      setColorName(webMatch.color_name);
      setColorHex(resolveOfficialColorHex(webMatch.color_name));
    }
    if (webMatch.material) {
      markOfficial('material');
      setMaterial(webMatch.material);
    }
    if (webMatch.material_composition) {
      markOfficial('materialComposition');
      setMaterialComposition(webMatch.material_composition);
    }
    if (webMatch.fit) {
      markOfficial('fit');
      setFit(webMatch.fit);
    }
    if (webMatch.retail_price_krw > 0 && !price) {
      markOfficial('price');
      setPrice(String(webMatch.retail_price_krw));
    }
    if (webMatch.purchase_store && !purchaseStore) {
      markOfficial('purchaseStore');
      setPurchaseStore(webMatch.purchase_store);
    }
    if (webMatch.care_tip) {
      markOfficial('careTip');
      setCareTip(webMatch.care_tip);
    }
    if (webMatch.fit_summary && !fitNote) {
      markOfficial('fitNote');
      setFitNote(webMatch.fit_summary);
    }
    if (webMatch.official_source_url) setOfficialSourceUrl(webMatch.official_source_url);

    if (includePhoto && (officialImageCutout || webMatch.official_image_data)) {
      setUsingOfficialPhoto(true);
      setActivePreviewSide('front');
      setShowOriginal(false);
      setCutoutSource('official_web');
      setWebLookupStatus('applied_all');
      showToast?.(
        tx(
          lang,
          '공식 상품 사진과 정보를 모두 반영했어요. 내 앞·뒤 실사도 함께 보관됩니다.',
          'Applied official photo & specs. Your original photos are kept safely too.'
        )
      );
    } else {
      setWebLookupStatus('applied_info_only');
      showToast?.(
        tx(lang, '공식 상품 정보를 반영했어요.', 'Applied official product specs.')
      );
    }
    triggerHaptic('medium');
  };

  const handleConfirmSyncModal = ({ patch, applyOfficialPhoto, appliedCount }) => {
    if (patch.name) {
      markOfficial('name');
      setName(patch.name);
    }
    if (patch.brand) {
      markOfficial('brand');
      setBrand(patch.brand);
    }
    if (patch.productCode) {
      markOfficial('productCode');
      setProductCode(patch.productCode);
    }
    if (patch.colorName) {
      markOfficial('color');
      setColorName(patch.colorName);
      setColorHex(resolveOfficialColorHex(patch.colorName));
    }
    if (patch.material) {
      markOfficial('material');
      setMaterial(patch.material);
    }
    if (patch.materialComposition) {
      markOfficial('materialComposition');
      setMaterialComposition(patch.materialComposition);
    }
    if (patch.fit) {
      markOfficial('fit');
      setFit(patch.fit);
    }
    if (patch.price) {
      markOfficial('price');
      setPrice(patch.price);
    }
    if (patch.purchaseStore) {
      markOfficial('purchaseStore');
      setPurchaseStore(patch.purchaseStore);
    }
    if (patch.careTip) {
      markOfficial('careTip');
      setCareTip(patch.careTip);
    }
    if (patch.fitNote) {
      markOfficial('fitNote');
      setFitNote(patch.fitNote);
    }
    if (patch.officialSourceUrl) {
      setOfficialSourceUrl(patch.officialSourceUrl);
    }

    if (applyOfficialPhoto && (officialImageCutout || webMatch?.official_image_data)) {
      setUsingOfficialPhoto(true);
      setActivePreviewSide('front');
      setShowOriginal(false);
      setCutoutSource('official_web');
      setWebLookupStatus('applied_all');
    } else if (appliedCount > 0) {
      setWebLookupStatus('applied_info_only');
    }

    triggerHaptic('medium');
    showToast?.(
      tx(
        lang,
        `공식 브랜드 DB 정보 ${appliedCount}개 항목을 자동 업데이트했어요.`,
        `Synced ${appliedCount} official brand specifications.`
      )
    );
  };

  const handleToggleSeason = (seasonKey) => {
    markDirty('seasons');
    setSeasons((prev) => {
      if (prev.includes(seasonKey)) {
        return prev.length > 1 ? prev.filter((s) => s !== seasonKey) : prev;
      }
      return [...prev, seasonKey];
    });
  };

  const updateDetailField = (key, value) => {
    markDirty(`garmentDetails.${key}`);
    const waistOpt =
      key === 'waist_type' ? WAIST_TYPE_OPTIONS.find((o) => o.key === value) : null;
    if (waistOpt) {
      markDirty('garmentDetails.belt_compatible');
    }
    if (analysisStatus === 'fallback') {
      setAnalysisNote('');
    }
    setGarmentDetails((prev) => {
      const next = { ...prev, [key]: value };
      if (waistOpt) next.belt_compatible = waistOpt.defaultBelt;
      return next;
    });
    if (key === 'waist_type' && !dirtyFieldsRef.current.has('name')) {
      setName((prevName) => syncGarmentNameWithWaistType(prevName, value, lang));
    }
  };

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    const requiresBackPhoto = false;
    if (!frontPreview || (requiresBackPhoto && !backPreview)) {
      showToast?.(
        isWishlistTarget
          ? tx(
              lang,
              '위시리스트는 앞면 사진 1장만 있어도 바로 담을 수 있어요.',
              'Wishlist items only need 1 front photo.'
            )
          : tx(
              lang,
              '앞면 사진 1장만 있으면 바로 등록할 수 있어요.',
              'Only 1 front photo is required to register.'
            )
      );
      setStep(0);
      return;
    }

    const catOption = categoryOptions.find((opt) => opt.key === category);
    if (!catOption) {
      showToast?.(tx(lang, '카테고리를 선택해 주세요.', 'Please pick a category.'));
      setStep(1);
      return;
    }

    const fallbackLabel = `${colorName} ${material}`.trim() || tx(lang, '새 아이템', 'New Garment');
    const trimmedName = name.trim() || fallbackLabel;

    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    onSavingChangeRef.current?.(true);
    const idempotencyKey = submitIdempotencyKeyRef.current || generateClientMutationId();
    submitIdempotencyKeyRef.current = idempotencyKey;
    setSubmitIdempotencyKey(idempotencyKey);
    try {
      const resolvedSubcategory = subcategory.trim();
      const targetOwner = !activeCloset || activeCloset === 'all' ? 'sample' : activeCloset;
      const tempRange = computeTemperatureRange(seasons, thickness);

      const primaryFrontImage =
        usingOfficialPhoto && (officialImageCutout || webMatch?.official_image_data)
          ? officialImageCutout || webMatch.official_image_data
          : frontCutout?.cutoutDataUrl || frontPreview;

      const resolvedBackImage = backCutout?.cutoutDataUrl || backPreview || null;
      const preservedOriginalFront = usingOfficialPhoto
        ? frontCutout?.cutoutDataUrl || frontPreview
        : null;

      const fittedCareLabelUrl = careLabelPreview
        ? await fitCareLabelImageForServer(careLabelPreview)
        : '';
      const careLabelDropped = Boolean(careLabelPreview && !fittedCareLabelUrl);

      /** @type {Record<string, any> | null} */
      const resolvedCareProfileForSave = (() => {
        if (!careProfileOverride || typeof careProfileOverride !== 'object') {
          return fittedCareLabelUrl ? { careLabelImageUrl: fittedCareLabelUrl } : null;
        }
        const origins = seedCareOriginsFromProfile(
          careProfileOverride,
          dirtyFieldsRef.current,
          careFieldOriginsRef.current
        );
        const derived = deriveFormCareSource(careProfileOverride, origins);
        /** @type {Record<string, any>} */
        const rest = { ...careProfileOverride };
        delete rest.analysisSource;
        delete rest.careLabelImageUrl;
        return {
          ...rest,
          ...(derived
            ? {
                source: derived.source,
                ...(derived.analysisSource ? { analysisSource: derived.analysisSource } : {}),
              }
            : {}),
          ...(fittedCareLabelUrl ? { careLabelImageUrl: fittedCareLabelUrl } : {}),
        };
      })();

      const res = await apiFetch('/garments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          closet_owner: targetOwner,
          name: trimmedName,
          brand: brand.trim(),
          category: catOption.key,
          subcategory: resolvedSubcategory,
          fabric: material.trim(),
          fit,
          texture_feel: textureFeel,
          material_composition: materialComposition.trim(),
          color_hex: colorHex.trim(),
          color_name: colorName.trim(),
          seasons,
          thickness,
          min_temp: tempRange.min_temp,
          max_temp: tempRange.max_temp,
          water_resistant: waterResistant,
          formality,
          style_mood: styleMood,
          size: size.trim(),
          price: Math.max(0, Number(String(price).replace(/[^0-9]/g, '')) || 0),
          purchase_date: purchaseDate.trim(),
          purchase_store: purchaseStore.trim(),
          product_code: productCode.trim(),
          care_tip: careTip.trim(),
          fit_note: fitNote.trim(),
          notes: fitNote.trim(),
          garment_details: {
            ...(garmentDetails && typeof garmentDetails === 'object' ? garmentDetails : {}),
            ...(resolvedCareProfileForSave ? { care_profile: resolvedCareProfileForSave } : {}),
          },
          official_source_url: officialSourceUrl.trim(),
          ownership_scope: isSharedCloset && !isWishlistTarget ? ownershipScope : 'personal',
          wishlist_url: isWishlistTarget ? wishlistUrl.trim() : '',
          wishlist_priority: isWishlistTarget ? wishlistPriority : 'medium',
          cutout_source: usingOfficialPhoto ? 'official_web' : cutoutSource,
          image_data: primaryFrontImage,
          ...(captureProofToken
            ? {
                captureProofToken,
                uploadSource: 'live_camera',
                original_front_data: frontPreview,
              }
            : {}),
          ...(resolvedBackImage ? { back_image_data: resolvedBackImage } : {}),
          ...(!captureProofToken && preservedOriginalFront
            ? { original_front_data: preservedOriginalFront }
            : {}),
          custom_texture: true,
          ...(isBagSelection
            ? {
                has_strap: hasStrap,
                bag_carry_style: hasStrap ? bagCarryStyle : 'hand_only',
              }
            : {}),
        }),
      });

      submitIdempotencyKeyRef.current = '';
      setSubmitIdempotencyKey('');
      if (careLabelDropped) {
        showToast?.(
          tx(
            lang,
            '세탁 라벨 사진 용량이 커서 저장하지 못했어요. 나머지 정보는 저장했어요.',
            'The care label photo was too large and was not saved. Your other details were saved.'
          )
        );
      }
      triggerHaptic('medium');
      trackProductEvent('garment_added', {
        category,
        target: 'closet',
      });
      setLegacyCareRetakeWarning(false);
      onRegistered?.(res?.garment, false, res?.xpAwards || null);
      onClose?.();
    } catch (err) {
      if (isDefiniteClientRefusal(err)) {
        submitIdempotencyKeyRef.current = '';
      }
      if (!submitIdempotencyKeyRef.current) {
        setSubmitIdempotencyKey('');
      }
      showToast?.(
        localizeApiMessage(err?.message, lang) ||
          tx(lang, '등록 중 오류가 발생했습니다.', 'Failed to save item.')
      );
    } finally {
      submittingRef.current = false;
      onSavingChangeRef.current?.(false);
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const quickFitNotes = QUICK_FIT_NOTES_BY_CATEGORY[category] || QUICK_FIT_NOTES_BY_CATEGORY.top;

  const hasOfficialSync =
    webLookupStatus === 'applied_all' || webLookupStatus === 'applied_info_only';

  const stepperState = useMemo(() => {
    const base = buildGarmentRegistrationStepperState({
      hasFront: Boolean(frontPreview),
      hasBack: Boolean(backPreview),
      hasNeckTag: Boolean(neckTagPreview),
      hasCareLabel: Boolean(careLabelPreview),
      hasOfficialSync,
      currentFormStep: step,
      lang,
    });
    if (!isWishlistTarget) return base;

    const hasFront = Boolean(frontPreview);
    const hasBack = Boolean(backPreview);
    const hasLabel = Boolean(neckTagPreview || careLabelPreview || hasOfficialSync);
    let progressPct = hasFront ? 70 : 0;
    if (hasBack) progressPct = Math.min(100, progressPct + 10);
    if (hasLabel) progressPct = Math.min(100, progressPct + 10);
    if (hasFront && step >= 1) progressPct = Math.min(100, progressPct + (step >= 3 ? 20 : 10));

    return {
      ...base,
      canSave: hasFront,
      requiredCapturedCount: hasFront ? 1 : 0,
      requiredTotalCount: 1,
      progressPct,
      missingRequirementText: hasFront
        ? tx(
            lang,
            '앞면 사진 1장 준비 완료 · 바로 위시리스트에 담을 수 있어요.',
            'Front photo ready · Ready to save to wishlist.'
          )
        : tx(
            lang,
            '위시리스트는 앞면 사진 1장만 있어도 바로 담을 수 있어요.',
            'Wishlist items only need 1 front photo.'
          ),
      stages: base.stages.map((stage) => {
        if (stage.id === 'back') {
          return {
            ...stage,
            required: false,
            status: hasBack ? 'done' : hasFront ? 'optional_ready' : 'pending',
          };
        }
        if (stage.id === 'save') {
          return {
            ...stage,
            status: hasFront && step >= 1 ? 'active' : hasFront ? 'optional_ready' : 'pending',
          };
        }
        return stage;
      }),
    };
  }, [
    frontPreview,
    backPreview,
    neckTagPreview,
    careLabelPreview,
    hasOfficialSync,
    step,
    lang,
    isWishlistTarget,
  ]);

  const currentSyncValues = useMemo(
    () => ({
      name,
      brand,
      productCode,
      colorName,
      material,
      materialComposition,
      fit,
      price,
      purchaseStore,
      careTip,
      fitNote,
    }),
    [
      name,
      brand,
      productCode,
      colorName,
      material,
      materialComposition,
      fit,
      price,
      purchaseStore,
      careTip,
      fitNote,
    ]
  );

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="hig-add-garment-form hig-guided-reg-form"
    >
      {/* Live Camera-Only Inputs (Zero Gallery Upload Policy) */}
      <input
        id={CARBON_DOM_CONTRACT.wardrobeCameraInputId}
        ref={frontCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handlePickPhoto('front', e)}
        className="sr-only-input"
      />
      <input
        ref={backCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handlePickPhoto('back', e)}
        className="sr-only-input"
      />
      <input
        ref={tagCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handlePickPhoto('tag', e)}
        className="sr-only-input"
      />
      <input
        ref={careLabelCameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handlePickPhoto('care_label', e)}
        className="sr-only-input"
      />

      <LivePossessionCamera
        open={liveCameraOpen}
        purpose="closet_register"
        lang={lang}
        title={tx(lang, '실물 앞면 라이브 촬영', 'Live Front Capture')}
        onCaptured={(result) => {
          invalidatePhotoAnalysis({ replaced: Boolean(frontPreview) });
          setFrontPreview(result.frameADataUrl);
          setCaptureProofToken(result.captureProofToken);
          setFrontCutout(null);
          setCutoutStatusFront('idle');
          setNeedsStudioFront(false);
          setUsingOfficialPhoto(false);
          setLiveCameraOpen(false);
          triggerHaptic('medium');
          showToast?.(
            tx(
              lang,
              '실물 촬영 확인이 완료되었어요. 등록하면 바로 실물 인증(매직) 등급이 적용됩니다.',
              'Live physical capture verified. Saving will grant Magic (Verified) grade.'
            )
          );
        }}
        onClose={() => setLiveCameraOpen(false)}
      />

      {/* ==================== TOP VISUAL CAPTURE & REGISTRATION STEPPER ==================== */}
      <nav
        className="hig-reg-top-stepper"
        data-garment-capture-stepper="true"
        aria-label={tx(lang, '의류 촬영 및 등록 진행 단계', 'Garment capture and registration progress')}
      >
        <div className="hig-reg-stepper-head">
          <span className="hig-reg-stepper-title">
            {tx(lang, '촬영 · 등록 진행 현황', 'Capture Progress')}
          </span>
          <span className="hig-reg-stepper-counter tabular-nums">
            {tx(
              lang,
              `필수 사진 ${stepperState.requiredCapturedCount}/${stepperState.requiredTotalCount}`,
              `Required ${stepperState.requiredCapturedCount}/${stepperState.requiredTotalCount}`
            )}
          </span>
        </div>

        <div className="hig-reg-stepper-track" aria-hidden="true">
          <div
            className="hig-reg-stepper-track-fill"
            style={{ width: `${stepperState.progressPct}%` }}
          />
        </div>

        <ol className="hig-reg-stepper-list">
          {stepperState.stages.map((stage) => {
            const isDone = stage.status === 'done';
            const isActive = stage.status === 'active';
            const clickable =
              (stage.id === 'front' || stage.id === 'back' || stage.id === 'label') && step > 0;
            return (
              <li
                key={stage.id}
                className={`hig-reg-stepper-node is-${stage.status}`}
                data-stepper-stage={stage.id}
                data-stepper-status={stage.status}
              >
                <button
                  type="button"
                  className="hig-reg-stepper-node-btn"
                  disabled={!clickable && !(stage.id === 'save' && stepperState.canSave && step === 0)}
                  onClick={() => {
                    if (clickable) setStep(0);
                    else if (stage.id === 'save' && stepperState.canSave && step === 0) {
                      startAnalysisAndGuidedFlow();
                    }
                  }}
                >
                  <span className="hig-reg-stepper-dot tabular-nums">
                    {isDone ? <Check size={11} strokeWidth={2.8} /> : stage.index}
                  </span>
                  <span className="hig-reg-stepper-label">
                    {stage.shortLabel}
                    {stage.required && !isDone && (
                      <span className="hig-reg-stepper-req" aria-hidden="true">*</span>
                    )}
                  </span>
                  {isActive && <span className="sr-only">{tx(lang, '현재 단계', 'Current step')}</span>}
                </button>
              </li>
            );
          })}
        </ol>
        <VisionStartAllowanceNotice lang={lang} className="hig-ai-status-line tabular-nums" />
      </nav>

      {/* ==================== STEP 0: MANDATORY FRONT + BACK + OPTIONAL TAG CAPTURE ==================== */}
      {step === 0 && (
        <div className="hig-capture-step" id={CARBON_DOM_CONTRACT.addGarmentPreviewId}>
          {/* Mandatory Front 1 + Back 1 Capture Guide Banner (or 1-Photo Front-Only Guide for Wishlist) */}
          <div
            className={`hig-mandatory-guide-banner ${stepperState.canSave ? 'is-complete' : ''}`}
            data-front-back-guide="true"
            data-wishlist-single-photo={isWishlistTarget ? 'true' : 'false'}
            role="status"
            aria-live="polite"
          >
            <div className="hig-mandatory-guide-top">
              <div className="hig-mandatory-guide-title">
                {stepperState.canSave ? <ShieldCheck size={15} /> : <Lock size={14} />}
                <span>
                  {isWishlistTarget
                    ? tx(
                        lang,
                        '위시리스트 빠른 촬영 · 앞면 사진 1장 필수',
                        'Wishlist Quick Capture · 1 Front Photo Required'
                      )
                    : tx(
                        lang,
                        '빠른 촬영 가이드 · 앞면 1장 필수 · 뒷면 선택',
                        'Quick Capture · 1 Front Required · Back Optional'
                      )}
                </span>
              </div>
              <div className="hig-mandatory-guide-chips tabular-nums">
                <span className={`hig-guide-chip ${frontPreview ? 'is-done' : ''}`}>
                  {frontPreview ? <Check size={11} /> : null}
                  {tx(lang, '앞면 1장', 'Front 1')}
                </span>
                <span className={`hig-guide-chip ${backPreview ? 'is-done' : ''}`}>
                  {backPreview ? <Check size={11} /> : null}
                  {tx(lang, '뒷면 (선택 · 360°)', 'Back (Optional · 360°)')}
                </span>
              </div>
            </div>
            <p className="hig-capture-lead">
              {isWishlistTarget
                ? stepperState.canSave
                  ? tx(
                      lang,
                      '앞면 사진 1장이 준비되었어요. 위시리스트는 앞면 사진 1장만 있어도 바로 담을 수 있어요.',
                      'Your front photo is ready. Wishlist items only need 1 front photo.'
                    )
                  : tx(
                      lang,
                      '위시리스트는 앞면 사진 1장만 있어도 바로 담을 수 있어요. 뒷면 사진은 원할 때만 추가해 주세요.',
                      'Wishlist items only need 1 front photo. Add a back photo only if you want.'
                    )
                : stepperState.canSave
                  ? backPreview
                    ? tx(
                        lang,
                        '앞·뒷면 사진 2장이 모두 준비되었어요. AI 자동 분석으로 상세 정보를 채워 보세요.',
                        'Front and back photos are ready. Launch AI Guided Registration to auto-fill specs.'
                      )
                    : tx(
                        lang,
                        '앞면 사진 1장이 준비되었어요. 360° 정밀 피팅이 필요하면 뒷면 사진도 추가해 보세요.',
                        'Your front photo is ready. Add an optional back photo for sharper 360° fit.'
                      )
                  : tx(
                      lang,
                      '앞면 사진 1장만 평평하게 펼쳐 올리면 바로 등록할 수 있어요. 뒷면 사진은 360° 정밀 피팅이 필요할 때 선택해 주세요.',
                      'Lay the garment flat and add 1 front photo to save right away. Back photo is optional for 360° accuracy.'
                    )}
            </p>
          </div>

          <div className="hig-capture-dual-grid">
            {/* Slot 1: Front (Required) */}
            <div className={`hig-capture-slot-card ${frontPreview ? 'is-filled' : 'is-next'}`}>
              <div className="hig-capture-slot-header">
                <span className="hig-capture-slot-title">
                  {tx(lang, '1. 앞면 사진', '1. Front View')}
                </span>
                <span className={`hig-capture-required-dot ${frontPreview ? 'is-done' : ''}`}>
                  {frontPreview ? tx(lang, '필수 · 완료', 'Required · Done') : tx(lang, '필수 1장', 'Required')}
                </span>
              </div>

              <div className="hig-capture-slot-stage">
                {loadingSlot === 'front' ? (
                  <Loader2 size={24} className="hig-spin" />
                ) : frontPreview ? (
                  <>
                    <img src={frontPreview} alt={tx(lang, '앞면 미리보기', 'Front preview')} />
                    <button
                      type="button"
                      className="hig-capture-retake-btn"
                      onClick={() => setLiveCameraOpen(true)}
                    >
                      {tx(lang, '다시 촬영', 'Retake')}
                    </button>
                  </>
                ) : (
                  <div className="hig-capture-slot-actions">
                    <button
                      type="button"
                      className="hig-capture-mini-cta"
                      data-live-front-camera-btn="true"
                      onClick={() => setLiveCameraOpen(true)}
                    >
                      <Camera size={16} />
                      <span>{tx(lang, '라이브 촬영', 'Live Camera')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Slot 2: Back (Optional for 360° accuracy) */}
            <div
              className={`hig-capture-slot-card ${backPreview ? 'is-filled' : ''}`}
            >
              <div className="hig-capture-slot-header">
                <span className="hig-capture-slot-title">
                  {tx(lang, '2. 뒷면 사진', '2. Back View')}
                </span>
                <span className={`hig-capture-required-dot ${backPreview ? 'is-done' : ''}`}>
                  {backPreview
                    ? tx(lang, '선택 · 완료', 'Optional · Done')
                    : tx(lang, '선택 · 360°', 'Optional · 360°')}
                </span>
              </div>

              <div className="hig-capture-slot-stage">
                {loadingSlot === 'back' ? (
                  <Loader2 size={24} className="hig-spin" />
                ) : backPreview ? (
                  <>
                    <img src={backPreview} alt={tx(lang, '뒷면 미리보기', 'Back preview')} />
                    <button
                      type="button"
                      className="hig-capture-retake-btn"
                      onClick={() => backCameraRef.current?.click()}
                    >
                      {tx(lang, '다시 촬영', 'Retake')}
                    </button>
                  </>
                ) : (
                  <div className="hig-capture-slot-actions">
                    <button
                      type="button"
                      className="hig-capture-mini-cta"
                      onClick={() => backCameraRef.current?.click()}
                    >
                      <Camera size={16} />
                      <span>{tx(lang, '카메라 촬영', 'Camera')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Slot 3: Optional Neck Tag & Internal Wash Care Label -> Official Brand DB Lookup */}
          <div className="hig-tag-capture-card" data-label-capture-section="true">
            <div className="hig-tag-capture-head">
              <div className="hig-tag-capture-title-group">
                <Tag size={15} />
                <div>
                  <span className="hig-tag-capture-title">
                    {tx(
                      lang,
                      '목탭 · 내부 세탁 케어 라벨 촬영 (선택 · 공식 브랜드 DB 매칭)',
                      'Neck Tag & Internal Care Label (Optional · Official Brand DB)'
                    )}
                  </span>
                  <p className="hig-tag-capture-desc">
                    {tx(
                      lang,
                      '목탭이나 내부 세탁 케어 라벨을 찍으면 공식 브랜드 DB에서 브랜드·품번·혼용률과 깔끔한 제품 사진을 찾아 정보 확인 및 동기화 창으로 제안해 드려요.',
                      'Capture the neck tag or internal wash care label to match brand, SKU, fiber composition & clean official photos.'
                    )}
                  </p>
                </div>
              </div>
            </div>

            <div className="hig-label-dual-slots">
              {/* Sub-slot A: Neck Tag */}
              <div className={`hig-label-slot-box ${neckTagPreview ? 'is-filled' : ''}`}>
                <div className="hig-label-slot-head">
                  <span>{tx(lang, '목탭 (브랜드·라인)', 'Neck Tag')}</span>
                  {neckTagPreview && <Check size={12} />}
                </div>
                {neckTagPreview ? (
                  <div className="hig-tag-thumb-item">
                    <img src={neckTagPreview} alt={tx(lang, '목탭 사진', 'Neck tag photo')} />
                    <button
                      type="button"
                      className="hig-tag-remove-btn"
                      aria-label={tx(lang, '목탭 사진 삭제', 'Remove neck tag photo')}
                      onClick={() => {
                        invalidatePhotoAnalysis({ replaced: true });
                        setNeckTagPreview(null);
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div className="hig-tag-add-buttons">
                    <button
                      type="button"
                      className="hig-reg-mini-btn"
                      disabled={loadingSlot === 'tag'}
                      onClick={() => tagCameraRef.current?.click()}
                    >
                      {loadingSlot === 'tag' ? (
                        <Loader2 size={13} className="hig-spin" />
                      ) : (
                        <Camera size={13} />
                      )}
                      <span>{tx(lang, '카메라 촬영', 'Camera')}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Sub-slot B: Internal Wash Care Label */}
              <div className={`hig-label-slot-box ${careLabelPreview ? 'is-filled' : ''}`}>
                <div className="hig-label-slot-head">
                  <span>{tx(lang, '내부 세탁 케어 라벨 (품번·혼용률)', 'Care Label (SKU & Fiber)')}</span>
                  {careLabelPreview && <Check size={12} />}
                </div>
                {careLabelPreview ? (
                  <div className="hig-tag-thumb-item">
                    <img
                      src={careLabelPreview}
                      alt={tx(lang, '내부 세탁 케어 라벨 사진', 'Care label photo')}
                    />
                    <button
                      type="button"
                      className="hig-tag-remove-btn"
                      aria-label={tx(lang, '세탁 라벨 사진 삭제', 'Remove care label photo')}
                      onClick={() => {
                        invalidatePhotoAnalysis({ replaced: true });
                        setCareLabelPreview(null);
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div className="hig-tag-add-buttons">
                    <button
                      type="button"
                      className="hig-reg-mini-btn"
                      disabled={loadingSlot === 'care_label'}
                      onClick={() => careLabelCameraRef.current?.click()}
                    >
                      {loadingSlot === 'care_label' ? (
                        <Loader2 size={13} className="hig-spin" />
                      ) : (
                        <Camera size={13} />
                      )}
                      <span>{tx(lang, '카메라 촬영', 'Camera')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Direct Official Brand DB Lookup Trigger on Step 0 */}
            <div className="hig-label-db-action-row">
              <button
                type="button"
                className="hig-web-manual-search-btn"
                data-label-brand-db-search-btn="true"
                disabled={tagPreviews.length === 0 || labelSearchBusy || webLookupStatus === 'searching'}
                onClick={handleLabelBrandDbSearch}
              >
                {labelSearchBusy || webLookupStatus === 'searching' ? (
                  <Loader2 size={14} className="hig-spin" />
                ) : (
                  <Search size={14} />
                )}
                <span>
                  {labelSearchBusy || webLookupStatus === 'searching'
                    ? tx(lang, '라벨 판독 및 공식 브랜드 DB 검색 중...', 'Scanning label & searching brand DB...')
                    : tx(lang, '촬영한 라벨로 공식 브랜드 DB 검색', 'Search Official Brand DB from Label')}
                </span>
              </button>

              {webMatch?.found && (
                <button
                  type="button"
                  className="hig-reg-mini-btn active"
                  onClick={() => setSyncModalOpen(true)}
                >
                  <Sparkles size={13} />
                  <span>{tx(lang, '정보 동기화 창 열기', 'Open Sync Modal')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Step 0 Action Row: AI Guided Next CTA + Explicitly Locked Save Button */}
          <div className="hig-capture-submit-stack">
            <button
              type="button"
              className="hig-primary-cta-btn"
              disabled={!stepperState.canSave || Boolean(loadingSlot)}
              onClick={startAnalysisAndGuidedFlow}
            >
              <Sparkles size={17} />
              <span>
                {!frontPreview
                  ? tx(lang, '1. 앞면 사진을 먼저 선택해 주세요', '1. Select front photo first')
                  : tx(lang, 'AI 자동 분석 & 등록 가이드 시작', 'Start AI Guided Registration')}
              </span>
              {stepperState.canSave && <ArrowRight size={16} />}
            </button>

            {category && (
              <button
                type="submit"
                className="hig-capture-save-btn"
                data-step0-save-btn="true"
                disabled={!stepperState.canSave || submitting || Boolean(loadingSlot)}
              >
                {stepperState.canSave ? <Check size={15} /> : <Lock size={14} />}
                <span>
                  {submitting
                    ? tx(lang, '옷장에 저장 중...', 'Saving...')
                    : stepperState.canSave
                      ? isWishlistTarget && !backPreview
                        ? tx(lang, '앞면 사진 1장으로 위시에 담기', 'Save to Wishlist with 1 Photo')
                        : backPreview
                          ? tx(lang, '앞·뒷면 사진으로 바로 저장', 'Save Now with Front & Back')
                          : tx(lang, '앞면 사진 1장으로 바로 저장', 'Save Now with 1 Front Photo')
                      : tx(lang, '저장 (앞면 사진 1장 필수)', 'Save Locked (1 Front Photo Required)')}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ==================== STEPS 1-3: STICKY PREVIEW + WEB PROPOSAL + GUIDED FORM ==================== */}
      {step > 0 && (
        <>
          <CompactPreviewBar
            lang={lang}
            activeSide={activePreviewSide}
            onChangeSide={setActivePreviewSide}
            showOriginal={showOriginal}
            onToggleOriginal={() => setShowOriginal((v) => !v)}
            frontOriginal={frontPreview}
            backOriginal={backPreview}
            frontCutout={frontCutout}
            backCutout={backCutout}
            officialImageCutout={officialImageCutout}
            usingOfficialPhoto={usingOfficialPhoto}
            onToggleOfficialPhoto={() => setUsingOfficialPhoto((v) => !v)}
            cutoutStatusFront={cutoutStatusFront}
            cutoutStatusBack={cutoutStatusBack}
            needsStudioFront={needsStudioFront}
            needsStudioBack={needsStudioBack}
            studioBusySide={studioBusySide}
            onRunStudioRefinement={handleRunStudioRefinement}
            category={category}
            colorHex={colorHex}
            colorName={colorName}
            name={name}
            analysisStatus={analysisStatus}
          />

          <OfficialProductProposalCard
            lang={lang}
            webLookupStatus={webLookupStatus}
            webMatch={webMatch}
            onApplyAll={() => applyOfficialMatchFields(true)}
            onApplyInfoOnly={() => applyOfficialMatchFields(false)}
            onOpenSyncModal={() => setSyncModalOpen(true)}
            onDismiss={() => setWebLookupStatus('dismissed')}
            onRunStudioInstead={() => handleRunStudioRefinement('front')}
          />

          {/* Step Indicator Bar */}
          <div className="hig-step-bar" role="tablist" aria-label={tx(lang, '등록 단계', 'Registration steps')}>
            {[
              { id: 1, ko: '1. 핵심 확인', en: '1. Core' },
              { id: 2, ko: '2. 착용·피팅', en: '2. Fit & Style' },
              { id: 3, ko: '3. 구매·관리', en: '3. Purchase' },
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={step === s.id}
                className={`hig-step-tab ${step === s.id ? 'active' : step > s.id ? 'done' : ''}`}
                onClick={() => setStep(s.id)}
              >
                {tx(lang, s.ko, s.en)}
              </button>
            ))}
          </div>

          {/* Subtle single-line AI status readout */}
          {analysisStatus === 'analyzing' ? (
            <div className="hig-ai-status-line" role="status" aria-live="polite">
              <Loader2 size={14} className="hig-spin" />
              <span>
                {tx(
                  lang,
                  'AI가 앞·뒤 사진을 분석해 기본값을 채우고 있어요 (먼저 수정하셔도 유지됩니다)',
                  'AI is pre-filling defaults from your photos (your edits are preserved)'
                )}
              </span>
            </div>
          ) : analysisNote ? (
            <div className="hig-ai-status-line is-ready">
              {analysisStatus === 'ready' && <Sparkles size={13} />}
              <span>{analysisNote}</span>
            </div>
          ) : null}

          {/* -------------------- STEP 1: CORE ATTRIBUTES -------------------- */}
          {step === 1 && (
            <div className="hig-step-panel">
              {/* Category */}
              <div className="hig-field-group">
                <label className="hig-field-label">{tx(lang, '카테고리', 'Category')}</label>
                <div className="hig-pill-row" role="radiogroup" aria-label={tx(lang, '카테고리', 'Category')}>
                  {categoryOptions.map((opt) => {
                    const selected = category === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className={`hig-filter-pill ${selected ? 'active' : ''}`}
                        onClick={() => handleSelectCategory(opt.key, true)}
                      >
                        {tx(lang, opt.labelKo || opt.label, opt.label)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Subcategory */}
              {subtypeOptions && (
                <div className="hig-field-group">
                  <label className="hig-field-label">
                    {tx(lang, '세부 분류', 'Subcategory')}
                  </label>
                  <div className="hig-pill-row" data-add-subpart-group={category}>
                    {subtypeOptions.map((opt) => {
                      const selected = subcategory === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          data-add-subpart-btn={opt.key}
                          aria-pressed={selected}
                          className={`hig-filter-pill ${selected ? 'active' : ''}`}
                          onClick={() => handleSelectSubpart(opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Bag strap & carry style */}
              {isBagSelection && (
                <div className="hig-field-group" data-add-bag-strap-group="true">
                  <label className="hig-field-label">
                    {tx(lang, '가방끈 유무 · 착용 방식', 'Bag Strap & Carry Style')}
                  </label>
                  <div className="hig-grid-2" style={{ marginBottom: 8 }}>
                    <button
                      type="button"
                      className={`hig-filter-pill ${hasStrap ? 'active' : ''}`}
                      aria-pressed={hasStrap}
                      onClick={() => {
                        setHasStrap(true);
                        if (bagCarryStyle === 'hand_only') setBagCarryStyle('shoulder');
                      }}
                    >
                      {tx(lang, '가방끈 있음', 'Has Strap')}
                    </button>
                    <button
                      type="button"
                      className={`hig-filter-pill ${!hasStrap ? 'active' : ''}`}
                      aria-pressed={!hasStrap}
                      onClick={() => {
                        setHasStrap(false);
                        setBagCarryStyle('hand_only');
                      }}
                    >
                      {tx(lang, '가방끈 없음 (핸드캐리)', 'No Strap (Hand-carry)')}
                    </button>
                  </div>
                  {hasStrap && (
                    <div className="hig-pill-row">
                      {Object.values(BAG_CARRY_STYLES)
                        .filter((s) => s.hasStrap)
                        .map((styleOpt) => (
                          <button
                            key={styleOpt.key}
                            type="button"
                            className={`hig-filter-pill ${bagCarryStyle === styleOpt.key ? 'active' : ''}`}
                            onClick={() => setBagCarryStyle(styleOpt.key)}
                          >
                            {lang === 'en' ? styleOpt.labelEn : styleOpt.labelKo}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {/* Item Name */}
              <div className="hig-field-group">
                <label htmlFor="add-garment-name-input" className="hig-field-label">
                  {tx(lang, '아이템명', 'Item Name')}
                </label>
                <input
                  id="add-garment-name-input"
                  type="text"
                  className="hig-native-input"
                  placeholder={tx(
                    lang,
                    '예: 차콜 와이드 코듀로이 밴딩 팬츠',
                    'e.g. Charcoal Wide Corduroy Elastic Pants'
                  )}
                  value={name}
                  onChange={(e) => {
                    markDirty('name');
                    setName(e.target.value);
                  }}
                  maxLength={120}
                />
              </div>

              {/* Color Swatches + Custom Color */}
              <div className="hig-field-group">
                <div className="hig-field-label-row">
                  <label className="hig-field-label">{tx(lang, '색상', 'Color')}</label>
                  <label className="hig-color-picker-trigger">
                    {colorHex && (
                      <span
                        className="hig-detail-color-dot"
                        style={{ backgroundColor: colorHex }}
                      />
                    )}
                    <span className="tabular-nums">
                      {colorName || colorHex || tx(lang, '선택 안 함', 'Not set')}
                    </span>
                    <input
                      type="color"
                      value={/^#[0-9a-fA-F]{6}$/.test(colorHex) ? colorHex : '#000000'}
                      aria-label={tx(lang, '직접 색상 선택', 'Pick custom color')}
                      onChange={(e) => {
                        markDirty('color');
                        setColorHex(e.target.value.toUpperCase());
                      }}
                    />
                  </label>
                </div>
                <div className="hig-color-swatch-grid">
                  {GARMENT_COLOR_SWATCHES.map((sw) => {
                    const active = colorName === sw.nameKo || colorHex.toUpperCase() === sw.hex;
                    return (
                      <button
                        key={sw.nameKo}
                        type="button"
                        className={`hig-color-swatch-btn ${active ? 'active' : ''}`}
                        onClick={() => {
                          markDirty('color');
                          setColorName(sw.nameKo);
                          setColorHex(sw.hex);
                        }}
                      >
                        <span
                          className="hig-swatch-circle"
                          style={{ backgroundColor: sw.hex }}
                        />
                        <span>{tx(lang, sw.nameKo, sw.nameEn)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Material */}
              <div className="hig-field-group">
                <label className="hig-field-label">{tx(lang, '재질 · 소재', 'Material')}</label>
                <div className="hig-pill-row" data-add-material-group="true">
                  {GARMENT_MATERIAL_OPTIONS.filter((m) =>
                    category === 'jewelry'
                      ? true
                      : !['18K Yellow Gold', '925 Sterling Silver', 'Sculptural Bronze', 'Platinum & Pearl'].includes(m.key)
                  ).map((mat) => {
                    const selected = material === mat.key;
                    return (
                      <button
                        key={mat.key}
                        type="button"
                        data-add-material-btn={mat.key}
                        aria-pressed={selected}
                        className={`hig-filter-pill ${selected ? 'active' : ''}`}
                        onClick={() => {
                          markDirty('material');
                          setMaterial(mat.key);
                        }}
                      >
                        {tx(lang, mat.ko, mat.en)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Texture Feel */}
              <div className="hig-field-group">
                <label className="hig-field-label">{tx(lang, '촉감 · 질감', 'Texture Feel')}</label>
                <div className="hig-pill-row">
                  {TEXTURE_FEEL_OPTIONS.map((tOpt) => (
                    <button
                      key={tOpt.key}
                      type="button"
                      aria-pressed={textureFeel === tOpt.key}
                      className={`hig-filter-pill ${textureFeel === tOpt.key ? 'active' : ''}`}
                      onClick={() => {
                        markDirty('textureFeel');
                        setTextureFeel(tOpt.key);
                      }}
                    >
                      {tx(lang, tOpt.ko, tOpt.en)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Fit */}
              <div className="hig-field-group">
                <label className="hig-field-label">{tx(lang, '핏 실루엣', 'Fit')}</label>
                <div className="hig-pill-row">
                  {FIT_OPTIONS.map((fOpt) => (
                    <button
                      key={fOpt.key}
                      type="button"
                      aria-pressed={fit === fOpt.key}
                      className={`hig-filter-pill ${fit === fOpt.key ? 'active' : ''}`}
                      onClick={() => {
                        markDirty('fit');
                        setFit(fOpt.key);
                      }}
                    >
                      {tx(lang, fOpt.ko, fOpt.en)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* -------------------- STEP 2: WEARING DETAILS, SEASONS, MOOD, FIT NOTE -------------------- */}
          {step === 2 && (
            <div className="hig-step-panel">
              {/* Category-specific Wearing Details */}
              {category === 'bottom' && (
                <>
                  <div className="hig-field-group">
                    <label className="hig-field-label">
                      {tx(lang, '허리 방식 · 벨트 착용 가능 여부', 'Waistband & Belt Compatibility')}
                    </label>
                    <div className="hig-pill-row">
                      {WAIST_TYPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          className={`hig-filter-pill ${garmentDetails.waist_type === opt.key ? 'active' : ''}`}
                          onClick={() => updateDetailField('waist_type', opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      ))}
                    </div>
                    <div className="hig-grid-2" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        aria-pressed={garmentDetails.belt_compatible === false}
                        className={`hig-filter-pill ${garmentDetails.belt_compatible === false ? 'active' : ''}`}
                        onClick={() => updateDetailField('belt_compatible', false)}
                      >
                        {tx(lang, '벨트 불가', 'No Belt')}
                      </button>
                      <button
                        type="button"
                        aria-pressed={garmentDetails.belt_compatible === true}
                        className={`hig-filter-pill ${garmentDetails.belt_compatible === true ? 'active' : ''}`}
                        onClick={() => updateDetailField('belt_compatible', true)}
                      >
                        {tx(lang, '벨트 착용 가능', 'Belt Compatible')}
                      </button>
                    </div>
                  </div>

                  <div className="hig-field-group">
                    <label className="hig-field-label">{tx(lang, '밑위', 'Rise')}</label>
                    <div className="hig-pill-row">
                      {RISE_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={garmentDetails.rise === opt.key}
                          className={`hig-filter-pill ${garmentDetails.rise === opt.key ? 'active' : ''}`}
                          onClick={() => updateDetailField('rise', opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="hig-field-group">
                    <label className="hig-field-label">{tx(lang, '기장감', 'Hem Length')}</label>
                    <div className="hig-pill-row">
                      {BOTTOM_LENGTH_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={garmentDetails.length_profile === opt.key}
                          className={`hig-filter-pill ${garmentDetails.length_profile === opt.key ? 'active' : ''}`}
                          onClick={() => updateDetailField('length_profile', opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {category === 'top' && (
                <>
                  <div className="hig-field-group">
                    <label className="hig-field-label">{tx(lang, '네크라인', 'Neckline')}</label>
                    <div className="hig-pill-row">
                      {TOP_NECKLINE_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={garmentDetails.neckline === opt.key}
                          className={`hig-filter-pill ${garmentDetails.neckline === opt.key ? 'active' : ''}`}
                          onClick={() => updateDetailField('neckline', opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="hig-field-group">
                    <label className="hig-field-label">{tx(lang, '소매 기장', 'Sleeve Length')}</label>
                    <div className="hig-pill-row">
                      {SLEEVE_LENGTH_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={garmentDetails.sleeve_length === opt.key}
                          className={`hig-filter-pill ${garmentDetails.sleeve_length === opt.key ? 'active' : ''}`}
                          onClick={() => updateDetailField('sleeve_length', opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {category === 'outer' && (
                <>
                  <div className="hig-field-group">
                    <label className="hig-field-label">{tx(lang, '아우터 총장', 'Coat Length')}</label>
                    <div className="hig-pill-row">
                      {OUTER_LENGTH_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={garmentDetails.coat_length === opt.key}
                          className={`hig-filter-pill ${garmentDetails.coat_length === opt.key ? 'active' : ''}`}
                          onClick={() => updateDetailField('coat_length', opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="hig-field-group">
                    <label className="hig-field-label">{tx(lang, '여밈 · 발수', 'Closure & Weather')}</label>
                    <div className="hig-pill-row">
                      {OUTER_CLOSURE_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={garmentDetails.closure_type === opt.key}
                          className={`hig-filter-pill ${garmentDetails.closure_type === opt.key ? 'active' : ''}`}
                          onClick={() => updateDetailField('closure_type', opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      ))}
                      <button
                        type="button"
                        aria-pressed={waterResistant}
                        className={`hig-filter-pill ${waterResistant ? 'active' : ''}`}
                        onClick={() => {
                          markDirty('waterResistant');
                          setWaterResistant((v) => !v);
                        }}
                      >
                        {tx(lang, '생활 방수 · 발수', 'Water Resistant')}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {category === 'shoes' && (
                <div className="hig-field-group">
                  <label className="hig-field-label">{tx(lang, '굽 높이', 'Heel Height')}</label>
                  <div className="hig-pill-row">
                    {SHOE_HEEL_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={garmentDetails.heel_height === opt.key}
                        className={`hig-filter-pill ${garmentDetails.heel_height === opt.key ? 'active' : ''}`}
                        onClick={() => updateDetailField('heel_height', opt.key)}
                      >
                        {tx(lang, opt.ko, opt.en)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Live Reactive Wearing / Fit Summary Strip */}
              {(() => {
                const summaryTokens = buildGarmentFitSummaryTokens({
                  category,
                  garmentDetails,
                  waterResistant,
                  lang,
                });
                return (
                  <div
                    className={summaryTokens.length > 0 ? 'hig-fit-summary-strip' : 'sr-only-input'}
                    data-garment-fit-summary="true"
                    role="status"
                    aria-live="polite"
                  >
                    {summaryTokens.length > 0 && (
                      <>
                        <span className="hig-fit-summary-label">
                          {tx(lang, '현재 적용된 착용 설정', 'Active Fit Settings')}
                        </span>
                        <div className="hig-fit-summary-tokens">
                          {summaryTokens.map((token) => (
                            <span key={token} className="hig-fit-summary-chip">
                              {token}
                            </span>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}

              {/* Seasons & Thickness */}
              <div className="hig-field-group">
                <label className="hig-field-label">
                  {tx(lang, '계절감 (날씨 코디 추천 연동)', 'Seasons (Weather Sync)')}
                </label>
                <div className="hig-pill-row">
                  {SEASON_OPTIONS.map((sOpt) => (
                    <button
                      key={sOpt.key}
                      type="button"
                      aria-pressed={seasons.includes(sOpt.key)}
                      className={`hig-filter-pill ${seasons.includes(sOpt.key) ? 'active' : ''}`}
                      onClick={() => handleToggleSeason(sOpt.key)}
                    >
                      {tx(lang, sOpt.ko, sOpt.en)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="hig-field-group">
                <label className="hig-field-label">{tx(lang, '두께감', 'Thickness')}</label>
                <div className="hig-pill-row">
                  {THICKNESS_OPTIONS.map((thOpt) => (
                    <button
                      key={thOpt.key}
                      type="button"
                      aria-pressed={thickness === thOpt.key}
                      className={`hig-filter-pill ${thickness === thOpt.key ? 'active' : ''}`}
                      onClick={() => {
                        markDirty('thickness');
                        setThickness(thOpt.key);
                      }}
                    >
                      {tx(lang, thOpt.ko, thOpt.en)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Style Mood & Formality */}
              <div className="hig-field-group">
                <label className="hig-field-label">{tx(lang, '스타일 무드 · 격식도', 'Style Mood')}</label>
                <div className="hig-pill-row">
                  {STYLE_MOOD_OPTIONS.map((mOpt) => (
                    <button
                      key={mOpt.key}
                      type="button"
                      aria-pressed={styleMood === mOpt.key}
                      className={`hig-filter-pill ${styleMood === mOpt.key ? 'active' : ''}`}
                      onClick={() => {
                        markDirty('styleMood');
                        setStyleMood(mOpt.key);
                        setFormality(mOpt.formality);
                      }}
                    >
                      {tx(lang, mOpt.ko, mOpt.en)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Personal Fit Note (injected into VTON & styling) */}
              <div className="hig-field-group">
                <label htmlFor="add-garment-fit-note" className="hig-field-label">
                  {tx(
                    lang,
                    '개인 피팅 메모 (가상 피팅 · 코디에 반영)',
                    'Personal Fit Note (Used in Virtual Try-On)'
                  )}
                </label>
                <textarea
                  id="add-garment-fit-note"
                  className="hig-native-textarea"
                  rows={2}
                  placeholder={tx(
                    lang,
                    '예: 올려 입으면 복사뼈에 오고 내려 입으면 끌려요',
                    'e.g. Hits ankle bone when worn high, drags if worn low'
                  )}
                  value={fitNote}
                  onChange={(e) => {
                    markDirty('fitNote');
                    setFitNote(e.target.value);
                  }}
                  maxLength={300}
                />
                <div className="hig-quick-note-chips">
                  {quickFitNotes.map((chip) => {
                    const text = tx(lang, chip.ko, chip.en);
                    return (
                      <button
                        key={chip.ko}
                        type="button"
                        className="hig-mini-chip"
                        onClick={() => {
                          markDirty('fitNote');
                          setFitNote((prev) => (prev.trim() ? `${prev.trim()} · ${text}` : text));
                        }}
                      >
                        + {text}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* -------------------- STEP 3: OPTIONAL PURCHASE & CARE INFO -------------------- */}
          {step === 3 && (
            <div className="hig-step-panel">
              <div className="hig-field-grid-2">
                <div className="hig-field-group">
                  <label htmlFor="add-garment-brand-input" className="hig-field-label">
                    {tx(lang, '브랜드 (선택)', 'Brand (Optional)')}
                  </label>
                  <input
                    id="add-garment-brand-input"
                    type="text"
                    className="hig-native-input"
                    placeholder="Lemaire / COS / Uniqlo"
                    value={brand}
                    onChange={(e) => {
                      markDirty('brand');
                      setBrand(e.target.value);
                    }}
                    maxLength={80}
                  />
                </div>

                <div className="hig-field-group">
                  <label htmlFor="add-garment-code-input" className="hig-field-label">
                    {tx(lang, '품번 · 스타일 코드', 'Product Code')}
                  </label>
                  <input
                    id="add-garment-code-input"
                    type="text"
                    className="hig-native-input tabular-nums"
                    placeholder={tx(lang, '세탁탭 품번', 'Tag SKU / Code')}
                    value={productCode}
                    onChange={(e) => {
                      markDirty('productCode');
                      setProductCode(e.target.value);
                    }}
                    maxLength={64}
                  />
                </div>
              </div>

              {(brand.trim() || productCode.trim() || tagPreviews.length > 0) &&
                webLookupStatus !== 'searching' && (
                  <button
                    type="button"
                    className="hig-web-manual-search-btn"
                    onClick={() => {
                      clearAiConsentDeclineCooldown();
                      triggerWebLookup(
                        {
                          brand: brand.trim(),
                          product_code: productCode.trim(),
                          name: name.trim(),
                          category,
                          color_name: colorName,
                          material,
                        },
                        { openModalOnMatch: true }
                      );
                    }}
                  >
                    <Globe size={14} />
                    <span>
                      {tx(
                        lang,
                        '공식 브랜드 DB에서 제품 정보 찾아 동기화하기',
                        'Search Official Brand DB & Open Sync Modal'
                      )}
                    </span>
                  </button>
                )}

              <div className="hig-field-grid-2">
                <div className="hig-field-group">
                  <label htmlFor="add-garment-price-input" className="hig-field-label">
                    {tx(lang, '가격 (원 · 선택)', 'Price (KRW · Optional)')}
                  </label>
                  <input
                    id="add-garment-price-input"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    className="hig-native-input tabular-nums"
                    placeholder="89000"
                    value={price}
                    onChange={(e) => {
                      markDirty('price');
                      setPrice(e.target.value);
                    }}
                  />
                </div>

                <div className="hig-field-group">
                  <label htmlFor="add-garment-date-input" className="hig-field-label">
                    {tx(lang, '구매시기 (선택)', 'Purchase Month')}
                  </label>
                  <input
                    id="add-garment-date-input"
                    type="month"
                    className="hig-native-input tabular-nums"
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="hig-field-group">
                <label htmlFor="add-garment-store-input" className="hig-field-label">
                  {tx(lang, '구매처 (선택)', 'Store / Platform')}
                </label>
                <input
                  id="add-garment-store-input"
                  type="text"
                  className="hig-native-input"
                  placeholder={tx(lang, '예: 29CM, 성수 매장', 'e.g. SSENSE, Flagship')}
                  value={purchaseStore}
                  onChange={(e) => {
                    markDirty('purchaseStore');
                    setPurchaseStore(e.target.value);
                  }}
                  maxLength={80}
                />
              </div>

              <div className="hig-field-group">
                <GarmentSizePicker
                  category={category}
                  value={size}
                  lang={lang}
                  onChange={(nextSize, meta) => {
                    markDirty('size');
                    setSize(nextSize);
                    if (meta?.sizeSystem) {
                      setGarmentDetails((prev) => {
                        const { waist_inch: _prevWaist, ...rest } = prev || {};
                        return {
                          ...rest,
                          size_system: meta.sizeSystem,
                          ...(meta.sizeSystem === 'inch' && typeof meta.waistInch === 'number'
                            ? { waist_inch: meta.waistInch }
                            : {}),
                        };
                      });
                    }
                  }}
                />
              </div>

              {isWishlistTarget && (
                <div className="hig-field-grid-2">
                  <div className="hig-field-group">
                    <label htmlFor="add-garment-wishlist-url" className="hig-field-label">
                      {tx(lang, '상품 링크 (선택)', 'Product Link (Optional)')}
                    </label>
                    <input
                      id="add-garment-wishlist-url"
                      type="url"
                      className="hig-native-input"
                      placeholder="https://..."
                      value={wishlistUrl}
                      onChange={(e) => setWishlistUrl(e.target.value)}
                      maxLength={500}
                    />
                  </div>
                  <div className="hig-field-group">
                    <span className="hig-field-label">
                      {tx(lang, '구매 관심도', 'Priority')}
                    </span>
                    <div className="hig-quick-size-chips">
                      {[
                        { key: 'high', ko: '꼭 사고 싶어요', en: 'Must Have' },
                        { key: 'medium', ko: '고민 중', en: 'Considering' },
                        { key: 'low', ko: '참고용', en: 'Later' },
                      ].map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          className={`hig-mini-chip ${wishlistPriority === opt.key ? 'active' : ''}`}
                          onClick={() => setWishlistPriority(opt.key)}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {isSharedCloset && !isWishlistTarget && (
                <div className="hig-field-group">
                  <span className="hig-field-label">
                    {tx(lang, '공유 옷장 소유 구분', 'Ownership in Shared Closet')}
                  </span>
                  <div className="hig-quick-size-chips">
                    <button
                      type="button"
                      className={`hig-mini-chip ${ownershipScope === 'personal' ? 'active' : ''}`}
                      onClick={() => setOwnershipScope('personal')}
                    >
                      {tx(lang, '내 옷', 'Mine')}
                    </button>
                    <button
                      type="button"
                      className={`hig-mini-chip ${ownershipScope === 'shared' ? 'active' : ''}`}
                      onClick={() => setOwnershipScope('shared')}
                    >
                      {tx(lang, '함께 입는 옷', 'Shared')}
                    </button>
                  </div>
                </div>
              )}

              <div className="hig-field-group">
                <label htmlFor="add-garment-comp-input" className="hig-field-label">
                  {tx(lang, '소재 혼용률 (세탁탭)', 'Fiber Composition')}
                </label>
                <input
                  id="add-garment-comp-input"
                  type="text"
                  className="hig-native-input"
                  placeholder={tx(lang, '예: 면 98%, 폴리우레탄 2%', 'e.g. 98% Cotton, 2% Elastane')}
                  value={materialComposition}
                  onChange={(e) => {
                    markDirty('materialComposition');
                    setMaterialComposition(e.target.value);
                  }}
                  maxLength={140}
                />
              </div>

              <div className="hig-field-group">
                <label htmlFor="add-garment-care-input" className="hig-field-label">
                  {tx(lang, '세탁 · 관리 팁', 'Care & Washing Tip')}
                </label>
                <input
                  id="add-garment-care-input"
                  type="text"
                  className="hig-native-input"
                  placeholder={tx(
                    lang,
                    '예: 뒤집어 찬물 단독 세탁, 건조기 사용 금지',
                    'e.g. Cold gentle wash inside out, line dry'
                  )}
                  value={careTip}
                  onChange={(e) => {
                    markDirty('careTip');
                    setCareTip(e.target.value);
                  }}
                  maxLength={240}
                />
              </div>

              {legacyCareRetakeWarning && (
                <div
                  className="acq-notice-box"
                  role="status"
                  aria-live="polite"
                  data-legacy-care-retake-warning="true"
                >
                  <span>
                    {tx(
                      lang,
                      '이전 사진의 세탁 정보가 남아 있을 수 있어요. 확인해 주세요.',
                      'Care info from the earlier photo may remain. Please check it.'
                    )}
                  </span>
                  <button
                    type="button"
                    className="acq-secondary-btn"
                    style={{ marginTop: 4 }}
                    data-legacy-care-retake-confirm="true"
                    onClick={() => {
                      triggerHaptic('selection');
                      setLegacyCareRetakeWarning(false);
                    }}
                  >
                    {tx(lang, '확인했어요', 'Checked')}
                  </button>
                </div>
              )}

              {/* Structured Smart Laundry Care Profile */}
              <div
                className="rounded-xl border border-black/10 dark:border-white/12 bg-black/[0.02] dark:bg-white/[0.03] p-3.5 space-y-3"
                data-add-garment-care-profile="true"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12px] font-semibold text-neutral-900 dark:text-white">
                      {tx(lang, '세탁 기준 자동 구조화', 'Structured Laundry Care')}
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 leading-snug">
                      {careProfileOverride
                        ? formatFormCareTokens(careProfileOverride, careFieldOrigins, lang).join(' · ') ||
                          tx(lang, '세탁 정보 확인 전', 'Care info not set')
                        : tx(lang, '세탁 정보 확인 전', 'Care info not set')}
                    </p>
                  </div>
                  {careLabelPreview && (
                    <img
                      src={careLabelPreview}
                      alt={tx(lang, '세탁탭 보관 이미지', 'Archived care label')}
                      className="w-10 h-10 rounded-lg object-cover border border-black/10 dark:border-white/15 shrink-0"
                    />
                  )}
                </div>

                <div>
                  <span className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400 mb-1.5">
                    {tx(lang, '세탁 방식', 'Wash Method')}
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {[
                      { key: 'dry_clean_only', ko: '드라이 전용', en: 'Dry Clean' },
                      { key: 'wool_delicate', ko: '울·니트 코스', en: 'Wool / Delicate' },
                      { key: 'hand_wash', ko: '손세탁', en: 'Hand Wash' },
                      { key: 'machine_normal', ko: '일반 세탁', en: 'Normal Wash' },
                      { key: 'spot_clean', ko: '부분 케어', en: 'Spot Clean' },
                    ].map((opt) => {
                      const active = careProfileOverride?.washMethod === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            markDirty('careProfile.washMethod');
                            triggerHaptic('selection');
                            // Picking a method is not a judgement on the other fields: only "no water" follows from it.
                            applyMemberCareEdit((prev) => {
                              const { waterTempC } = selectCareWashMethod(prev, opt.key);
                              if (waterTempC === prev.waterTempC) return { washMethod: opt.key };
                              markDirty('careProfile.waterTempC');
                              return { washMethod: opt.key, waterTempC };
                            });
                          }}
                          className={`min-h-[38px] px-2.5 rounded-lg text-[11px] font-medium border transition-colors ${
                            active
                              ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-950 dark:border-white'
                              : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-black/10 dark:border-white/12'
                          }`}
                        >
                          {tx(lang, opt.ko, opt.en)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-care-toggle="tumbleDry"
                    data-care-state={getCareFieldState(careProfileOverride, 'tumbleDry')}
                    onClick={() => {
                      markDirty('careProfile.tumbleDry');
                      triggerHaptic('selection');
                      applyMemberCareEdit((base) => ({
                        tumbleDry: getNextTumbleDryPolicy(base.tumbleDry),
                      }));
                    }}
                    className={`min-h-[36px] px-3 rounded-lg text-[11px] font-medium border transition-colors ${
                      getCareFieldState(careProfileOverride, 'tumbleDry') === 'no_tumble'
                        ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-950 dark:border-white'
                        : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-black/10 dark:border-white/12'
                    }`}
                  >
                    {getCareFieldLabel(careProfileOverride, 'tumbleDry', lang)}
                  </button>

                  <button
                    type="button"
                    data-care-toggle="needsLaundryNet"
                    data-care-state={getCareFieldState(careProfileOverride, 'needsLaundryNet')}
                    onClick={() => {
                      markDirty('careProfile.needsLaundryNet');
                      triggerHaptic('selection');
                      applyMemberCareEdit((base) => ({
                        needsLaundryNet: base.needsLaundryNet !== true,
                      }));
                    }}
                    className={`min-h-[36px] px-3 rounded-lg text-[11px] font-medium border transition-colors ${
                      getCareFieldState(careProfileOverride, 'needsLaundryNet') === 'needed'
                        ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-950 dark:border-white'
                        : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-black/10 dark:border-white/12'
                    }`}
                  >
                    {getCareFieldLabel(careProfileOverride, 'needsLaundryNet', lang)}
                  </button>

                  <button
                    type="button"
                    data-care-toggle="colorBleedRisk"
                    data-care-state={getCareFieldState(careProfileOverride, 'colorBleedRisk')}
                    onClick={() => {
                      markDirty('careProfile.colorBleedRisk');
                      triggerHaptic('selection');
                      applyMemberCareEdit((base) => ({
                        colorBleedRisk: base.colorBleedRisk === 'high' ? 'low' : 'high',
                      }));
                    }}
                    className={`min-h-[36px] px-3 rounded-lg text-[11px] font-medium border transition-colors ${
                      getCareFieldState(careProfileOverride, 'colorBleedRisk') === 'high'
                        ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-950 dark:border-white'
                        : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-black/10 dark:border-white/12'
                    }`}
                  >
                    {getCareFieldLabel(careProfileOverride, 'colorBleedRisk', lang)}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Sticky Thumb-Zone Footer */}
          <div className="hig-guided-footer">
            <button
              type="button"
              className="hig-guided-back-btn"
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              disabled={submitting}
            >
              <ArrowLeft size={16} />
              <span>{step === 1 ? tx(lang, '사진', 'Photos') : tx(lang, '이전', 'Back')}</span>
            </button>

            {step < 3 ? (
              <div className="hig-guided-footer-right">
                <button
                  type="submit"
                  className="hig-guided-quicksave-btn"
                  disabled={submitting || !stepperState.canSave}
                >
                  {submitting
                    ? tx(lang, '저장 중...', 'Saving...')
                    : tx(lang, '바로 저장', 'Quick Save')}
                </button>
                <button
                  type="button"
                  className="hig-primary-cta-btn hig-guided-next-btn"
                  onClick={() => {
                    triggerHaptic('selection');
                    setStep((s) => Math.min(3, s + 1));
                  }}
                >
                  <span>{tx(lang, '다음 단계', 'Next')}</span>
                  <ArrowRight size={16} />
                </button>
              </div>
            ) : (
              <button
                id={CARBON_DOM_CONTRACT.wardrobeSubmitAddBtnId}
                type="submit"
                className="hig-primary-cta-btn hig-guided-next-btn"
                disabled={submitting || !stepperState.canSave}
              >
                <Check size={17} />
                <span>
                  {submitting
                    ? tx(lang, '옷장에 저장 중...', 'Saving...')
                    : tx(lang, '옷장에 추가', 'Add to Wardrobe')}
                </span>
              </button>
            )}
          </div>
        </>
      )}

      {/* Official Brand DB Info Sync Modal */}
      <OfficialInfoSyncModal
        open={syncModalOpen}
        lang={lang}
        webMatch={webMatch}
        currentValues={currentSyncValues}
        currentFrontImage={frontCutout?.cutoutDataUrl || frontPreview}
        officialImageCutout={officialImageCutout}
        onClose={() => setSyncModalOpen(false)}
        onConfirmSync={handleConfirmSyncModal}
        onRunStudioInstead={frontPreview ? () => handleRunStudioRefinement('front') : null}
      />
    </form>
  );
}

function AddGarmentModalContent({
  activeCloset,
  realClosetKey,
  wishlistClosetKey,
  isWishlistMode = false,
  isSharedCloset = false,
  lang = 'ko',
  onClose,
  onRegistered,
  onOpenBatchUpload,
  showToast,
}) {
  const effectiveRealCloset = realClosetKey || activeCloset;
  const effectiveWishlistCloset = wishlistClosetKey || '';
  const draftScopeKey = normalizeDraftScopeKey(effectiveRealCloset || activeCloset);

  const [savedDraft, setSavedDraft] = useState(() => getGarmentDraftSync(draftScopeKey));
  const [entryMode, setEntryMode] = useState(() => {
    const syncDraft = getGarmentDraftSync(draftScopeKey);
    return syncDraft ? syncDraft.entryMode : 'choose';
  }); // 'choose' | 'new_acquisition' | 'existing'
  const [resumedBannerVisible, setResumedBannerVisible] = useState(() =>
    Boolean(getGarmentDraftSync(draftScopeKey))
  );
  const [formResetNonce, setFormResetNonce] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const userTouchedModeRef = useRef(Boolean(getGarmentDraftSync(draftScopeKey)));
  const registeredJustNowRef = useRef(false);

  const handleSavingChange = useCallback((next) => {
    const flag = Boolean(next);
    isSavingRef.current = flag;
    setIsSaving(flag);
  }, []);

  // Hydrate persisted IndexedDB draft after a mobile browser tab reload if memory was empty
  useEffect(() => {
    let active = true;
    if (getGarmentDraftSync(draftScopeKey)) return undefined;
    loadGarmentDraft(draftScopeKey).then((hydrated) => {
      if (!active || !hydrated || userTouchedModeRef.current) return;
      setSavedDraft(hydrated);
      setEntryMode(hydrated.entryMode);
      setResumedBannerVisible(true);
      setFormResetNonce((n) => n + 1);
    });
    return () => {
      active = false;
    };
  }, [draftScopeKey]);

  const handleExistingDraftChange = useCallback(
    (existingPayload) => {
      if (registeredJustNowRef.current) return;
      const nextDraft = {
        version: 1,
        scopeKey: draftScopeKey,
        entryMode: 'existing',
        updatedAt: Date.now(),
        existing: existingPayload,
      };
      if (!hasMeaningfulGarmentDraft(nextDraft)) {
        const current = getGarmentDraftSync(draftScopeKey);
        if (current?.entryMode === 'existing') {
          clearGarmentDraft(draftScopeKey);
          setSavedDraft(null);
        }
        return;
      }
      saveGarmentDraft(nextDraft);
      setSavedDraft(nextDraft);
    },
    [draftScopeKey]
  );

  const handleNewAcquisitionDraftChange = useCallback(
    (newAcqPayload) => {
      if (registeredJustNowRef.current) return;
      const nextDraft = {
        version: 1,
        scopeKey: draftScopeKey,
        entryMode: 'new_acquisition',
        updatedAt: Date.now(),
        newAcquisition: newAcqPayload,
      };
      if (!hasMeaningfulGarmentDraft(nextDraft)) {
        const current = getGarmentDraftSync(draftScopeKey);
        if (current?.entryMode === 'new_acquisition') {
          clearGarmentDraft(draftScopeKey);
          setSavedDraft(null);
        }
        return;
      }
      saveGarmentDraft(nextDraft);
      setSavedDraft(nextDraft);
    },
    [draftScopeKey]
  );

  const handleDiscardDraft = useCallback(() => {
    triggerHaptic('selection');
    userTouchedModeRef.current = true;
    clearGarmentDraft(draftScopeKey);
    setSavedDraft(null);
    setResumedBannerVisible(false);
    setEntryMode('choose');
    setFormResetNonce((n) => n + 1);
    showToast?.(tx(lang, '임시 저장한 등록 정보를 비웠어요.', 'Cleared your saved draft.'));
  }, [draftScopeKey, lang, showToast]);

  const handleCompletedRegistration = useCallback(
    (created, savedToWish, xpAwards) => {
      registeredJustNowRef.current = true;
      isSavingRef.current = false;
      setIsSaving(false);
      clearGarmentDraft(draftScopeKey);
      setSavedDraft(null);
      setResumedBannerVisible(false);
      onRegistered?.(created, Boolean(savedToWish), xpAwards);
    },
    [draftScopeKey, onRegistered]
  );

  const handleSafeClose = useCallback(() => {
    if (isSavingRef.current && !registeredJustNowRef.current) return;
    if (!registeredJustNowRef.current && hasMeaningfulGarmentDraft(getGarmentDraftSync(draftScopeKey))) {
      showToast?.(
        tx(
          lang,
          '작성 중인 옷 정보를 임시 저장했어요. + 버튼으로 이어서 등록할 수 있어요.',
          'Draft saved. Tap + anytime to resume.'
        )
      );
    }
    onClose?.();
  }, [draftScopeKey, lang, onClose, showToast]);

  const draftSummaryTitle = useMemo(
    () => buildDraftSummaryTitle(savedDraft, lang === 'en' ? 'en' : 'ko'),
    [savedDraft, lang]
  );

  const modalTitle =
    entryMode === 'new_acquisition'
      ? tx(lang, '공식 상품 정보로 등록', 'Add with Official Specs')
      : entryMode === 'existing'
        ? tx(lang, '라이브 카메라로 실물 등록', 'Add via Live Camera')
        : tx(lang, '옷 등록 방식 선택', 'Choose how to add');

  return (
    <ResponsiveSheetModal
      open
      onClose={handleSafeClose}
      closeDisabled={isSaving}
      lang={lang}
      title={modalTitle}
      maxWidth={540}
      dragDismissFromHandleOnly={entryMode !== 'choose'}
    >
      {entryMode === 'choose' ? (
        <div className="acq-chooser-wrap" data-acq-entry-chooser="true">
          {savedDraft && hasMeaningfulGarmentDraft(savedDraft) && (
            <div className="acq-draft-resume-card" data-garment-draft-resume-card="true">
              <div className="acq-draft-banner-copy">
                <span className="acq-draft-banner-title">
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>{tx(lang, '등록 중이던 옷 이어서 하기', 'Resume in-progress item')}</span>
                </span>
                {draftSummaryTitle && (
                  <span className="acq-draft-banner-sub">{draftSummaryTitle}</span>
                )}
              </div>
              <div className="acq-draft-banner-actions">
                <button
                  type="button"
                  className="acq-draft-action-btn is-primary"
                  data-garment-draft-resume-btn="true"
                  onClick={() => {
                    triggerHaptic('selection');
                    userTouchedModeRef.current = true;
                    setEntryMode(savedDraft.entryMode);
                    setResumedBannerVisible(true);
                  }}
                >
                  {tx(lang, '이어서 등록', 'Resume')}
                </button>
                <button
                  type="button"
                  className="acq-draft-action-btn"
                  data-garment-draft-discard="true"
                  disabled={isSaving}
                  onClick={handleDiscardDraft}
                >
                  {tx(lang, '삭제', 'Discard')}
                </button>
              </div>
            </div>
          )}

          <div className="acq-chooser-head">
            <h3 className="acq-chooser-title">
              {tx(lang, '어떤 방식으로 등록할까요?', 'How would you like to add this item?')}
            </h3>
            <p className="acq-chooser-desc">
              {tx(
                lang,
                '새로 구매한 옷은 공식 상품 링크나 바코드로 선명한 이미지를 불러오고, 이미 가진 옷은 라이브 카메라로 실물 촬영해 바로 인증받을 수 있어요.',
                'Pull official product images and measurements for newly bought pieces, or use the live camera to verify items you already own.'
              )}
            </p>
          </div>

          <div className="acq-mode-grid">
            {onOpenBatchUpload && !isWishlistMode ? (
              <button
                type="button"
                className="acq-mode-card"
                data-acq-entry="batch"
                onClick={() => {
                  triggerHaptic('selection');
                  onOpenBatchUpload();
                }}
              >
                <span className="acq-mode-icon" aria-hidden="true">
                  <Images size={21} />
                </span>
                <span className="acq-mode-body">
                  <span className="acq-mode-row">
                    <span className="acq-mode-name">
                      {tx(lang, '사진 여러 장 한꺼번에', 'Add Several Photos at Once')}
                    </span>
                    <span className="acq-mode-pill">
                      {tx(lang, '최대 10장', 'Up to 10')}
                    </span>
                  </span>
                  <p className="acq-mode-copy">
                    {tx(
                      lang,
                      '갤러리에 있는 옷 사진을 골라 여러 벌을 한 번에 등록해요. 옷이 많으면 이 방법이 가장 빨라요.',
                      'Pick clothing photos from your gallery and add several items together. Fastest when you have a lot to add.'
                    )}
                  </p>
                </span>
              </button>
            ) : null}

            <button
              type="button"
              className="acq-mode-card is-primary"
              data-acq-entry="new_acquisition"
              onClick={() => {
                triggerHaptic('selection');
                userTouchedModeRef.current = true;
                setResumedBannerVisible(savedDraft?.entryMode === 'new_acquisition');
                setEntryMode('new_acquisition');
              }}
            >
              <span className="acq-mode-icon" aria-hidden="true">
                <ScanLine size={21} />
              </span>
              <span className="acq-mode-body">
                <span className="acq-mode-row">
                  <span className="acq-mode-name">
                    {tx(lang, '공식 상품 정보로 등록', 'Official Product Lookup')}
                  </span>
                  <span className="acq-mode-pill">
                    {tx(lang, '내 옷장 · 공식 조회', 'My Closet / Official')}
                  </span>
                </span>
                <p className="acq-mode-copy">
                  {effectiveWishlistCloset
                    ? tx(
                        lang,
                        '상품 링크나 매장 택 바코드로 공식 사진과 실측을 불러와 기본으로 내 옷장에 저장해요. 라이브 1회 촬영이나 구매 영수증이 필요하고, 구매 전이면 위시리스트로 바꿀 수 있어요.',
                        'Import official photos, measurements, and care info via link or barcode, saved to your closet by default with a quick live shot or receipt. You can switch to your wishlist before buying.'
                      )
                    : tx(
                        lang,
                        '상품 링크나 매장 택 바코드로 공식 사진과 실측을 불러와 내 옷장에 저장해요. 저장하려면 라이브 1회 촬영이나 구매 영수증이 필요해요.',
                        'Import official photos, measurements, and care info via link or barcode and save to your closet with a quick live shot or receipt.'
                      )}
                </p>
              </span>
            </button>

            <button
              type="button"
              className="acq-mode-card"
              data-acq-entry="existing"
              onClick={() => {
                triggerHaptic('selection');
                userTouchedModeRef.current = true;
                setResumedBannerVisible(savedDraft?.entryMode === 'existing');
                setEntryMode('existing');
              }}
            >
              <span className="acq-mode-icon" aria-hidden="true">
                <Shirt size={21} />
              </span>
              <span className="acq-mode-body">
                <span className="acq-mode-row">
                  <span className="acq-mode-name">
                    {tx(lang, '라이브 카메라로 실물 등록', 'Live Camera Registration')}
                  </span>
                  <span className="acq-mode-pill">
                    {tx(lang, '실물 인증', 'Verified Own')}
                  </span>
                </span>
                <p className="acq-mode-copy">
                  {tx(
                    lang,
                    '갤러리 업로드 대신 라이브 카메라로 직접 촬영해 등록해요. 촬영 즉시 실물 인증(매직) 등급과 경험치를 받습니다.',
                    'Capture directly with your live camera instead of gallery uploads. Instantly grants Magic (Verified) grade and Atelier XP.'
                  )}
                </p>
              </span>
            </button>
          </div>
        </div>
      ) : entryMode === 'new_acquisition' ? (
        <>
          {resumedBannerVisible && savedDraft?.entryMode === 'new_acquisition' && (
            <div className="acq-draft-banner" data-garment-draft-resume-banner="true">
              <div className="acq-draft-banner-copy">
                <span className="acq-draft-banner-title">
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>{tx(lang, '작성하던 옷 정보를 불러왔어요', 'Resumed your in-progress item')}</span>
                </span>
                {draftSummaryTitle && (
                  <span className="acq-draft-banner-sub">{draftSummaryTitle}</span>
                )}
              </div>
              <div className="acq-draft-banner-actions">
                <button
                  type="button"
                  className="acq-draft-action-btn"
                  data-garment-draft-discard="true"
                  disabled={isSaving}
                  onClick={handleDiscardDraft}
                >
                  {tx(lang, '새로 등록', 'Start fresh')}
                </button>
              </div>
            </div>
          )}
          <NewAcquisitionWizard
            key={`new-acq-${formResetNonce}`}
            wishlistClosetKey={effectiveWishlistCloset}
            realClosetKey={effectiveRealCloset}
            fallbackClosetKey={activeCloset}
            defaultSaveTarget="closet"
            lang={lang}
            initialDraft={
              savedDraft?.entryMode === 'new_acquisition' ? savedDraft.newAcquisition || null : null
            }
            onDraftChange={handleNewAcquisitionDraftChange}
            onSavingChange={handleSavingChange}
            onBackToChoice={() => {
              if (isSavingRef.current) return;
              triggerHaptic('selection');
              setEntryMode('choose');
            }}
            onSwitchToExisting={() => {
              if (isSavingRef.current) return;
              triggerHaptic('selection');
              setResumedBannerVisible(savedDraft?.entryMode === 'existing');
              setEntryMode('existing');
            }}
            onRegistered={handleCompletedRegistration}
            onClose={handleSafeClose}
            showToast={showToast}
          />
        </>
      ) : (
        <div className="acq-wizard" data-acq-existing-flow="true">
          {resumedBannerVisible && savedDraft?.entryMode === 'existing' && (
            <div className="acq-draft-banner" data-garment-draft-resume-banner="true">
              <div className="acq-draft-banner-copy">
                <span className="acq-draft-banner-title">
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>{tx(lang, '작성하던 옷 정보를 불러왔어요', 'Resumed your in-progress item')}</span>
                </span>
                {draftSummaryTitle && (
                  <span className="acq-draft-banner-sub">{draftSummaryTitle}</span>
                )}
              </div>
              <div className="acq-draft-banner-actions">
                <button
                  type="button"
                  className="acq-draft-action-btn"
                  data-garment-draft-discard="true"
                  disabled={isSaving}
                  onClick={handleDiscardDraft}
                >
                  {tx(lang, '새로 등록', 'Start fresh')}
                </button>
              </div>
            </div>
          )}
          <div className="acq-top-nav">
            <button
              type="button"
              className="acq-back-link"
              onClick={() => {
                if (isSavingRef.current) return;
                triggerHaptic('selection');
                setEntryMode('choose');
              }}
              disabled={isSaving}
            >
              <ChevronLeft size={15} aria-hidden="true" />
              <span>{tx(lang, '등록 방식 선택', 'Registration type')}</span>
            </button>
            <span className="acq-locked-badge">
              <span>{tx(lang, '내 옷장 저장', 'Saves to Closet')}</span>
            </span>
          </div>
          <AddGarmentForm
            key={`existing-${formResetNonce}`}
            activeCloset={effectiveRealCloset}
            isWishlistMode={isWishlistMode && !realClosetKey}
            isSharedCloset={isSharedCloset}
            lang={lang}
            initialDraft={
              savedDraft?.entryMode === 'existing' ? savedDraft.existing || null : null
            }
            onDraftChange={handleExistingDraftChange}
            onSavingChange={handleSavingChange}
            onClose={handleSafeClose}
            onRegistered={(created, _savedToWish, xpAwards) =>
              handleCompletedRegistration(created, false, xpAwards)
            }
            showToast={showToast}
          />
        </div>
      )}
    </ResponsiveSheetModal>
  );
}

export default function AddGarmentModal({
  open,
  activeCloset,
  realClosetKey = '',
  wishlistClosetKey = '',
  isWishlistMode = false,
  isSharedCloset = false,
  lang = 'ko',
  onClose,
  onRegistered,
  onOpenBatchUpload = null,
  showToast,
}) {
  if (!open) return null;

  return (
    <AddGarmentModalContent
      activeCloset={activeCloset}
      realClosetKey={realClosetKey}
      wishlistClosetKey={wishlistClosetKey}
      isWishlistMode={isWishlistMode}
      isSharedCloset={isSharedCloset}
      lang={lang}
      onClose={onClose}
      onRegistered={onRegistered}
      onOpenBatchUpload={onOpenBatchUpload}
      showToast={showToast}
    />
  );
}
