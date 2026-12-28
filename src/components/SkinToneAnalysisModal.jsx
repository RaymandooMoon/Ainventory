import { ACCOUNT_CHANGED } from '../shared/memberConfirmation.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  getStoredToken,
  isSiteDemoUser,
  isStaticStandaloneWithoutApi,
} from '../utils/api.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import {
  AlertCircle,
  AlertTriangle,
  BookmarkCheck,
  Camera,
  Check,
  ChevronLeft,
  Crosshair,
  Loader2,
  Palette,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Upload,
  User,
  UserRound,
} from 'lucide-react';
import { CARBON_DOM_CONTRACT } from '../contracts/carbonDesignContract.ts';
import { isReturningAccountWithoutLocalFace } from '../utils/deviceFacePrivacyNotice.ts';
import '../styles/deviceFaceNotice.css';
import {
  AVATAR_ARCHETYPE_OPTIONS,
  AVATAR_FRAME_OPTIONS,
  CHEST_FORM_OPTIONS,
  DEFAULT_ISO_VIEW_ANGLE,
  EYE_SHAPE_OPTIONS,
  FACIAL_HAIR_OPTIONS,
  HAIR_COLOR_SWATCHES,
  HAIR_STYLE_OPTIONS,
  HEAD_SHAPE_OPTIONS,
  ISO_VIEW_ANGLE_OPTIONS,
  avatarSpecToLegacyBodySpec,
  bridgeLegacyPropsToAvatarSpec,
  getAvatarSpecSnapshot,
  normalizeArchetypePreset,
  normalizeFramePreset,
  resolveCoupledBodyMetrics,
  sanitizeAvatarSpec,
  setAvatarSpec,
  validateHeightCmInput,
} from '../services/avatarSpecStore.ts';
import { findClosestMstFromHex, getMstSwatch } from '../services/monkSkinTone.ts';
import {
  getConfirmedBodyGender,
  normalizeBodyShape,
} from '../services/parametricAvatar3D.ts';
import { getConfirmedSkinGender } from '../services/skinProfileStore.ts';
import {
  runProfileStudioSave,
  saveServerHandednessConfig,
} from '../services/profileConfigService.ts';
import {
  LIGHTING_CALIBRATION_MODES,
  SEASON_BEST_SWATCHES,
  SKIN_TONE_MANNEQUIN_PRESETS,
  analyzePortraitSkinTone,
  createSyntheticSamplePortrait,
  disposeMediaPipeLandmarker,
  findClosestSkinPreset,
  normalizeSeasonKey,
  translateSubTypeLabel,
} from '../services/skinToneAnalyzer.ts';
import {
  VTON_STYLE_PREF_EVENT,
  getStoredVtonStylePreference,
  resolveEffectiveVtonStyleMode,
  setStoredVtonStylePreference,
} from '../services/vton2DService.ts';
import {
  clearMemorizedFaceIdentity,
  loadMemorizedFaceIdentity,
  saveMemorizedFaceIdentity,
} from '../services/faceMemoryStore.ts';
import { getCurrentDeviceMemberId } from '../services/deviceOwner.ts';
import { evaluateFacePhotoQuality } from '../utils/faceAnalysisDiagnostics.ts';
import {
  STYLING_DENSITY_OPTIONS,
  STYLING_PREF_EVENT,
  getStoredStylingPreference,
  saveStoredStylingPreference,
} from '../services/stylingPreferenceStore.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import {
  HairAndFacialFeaturesControls,
  InclusiveBodyMorphControls,
  MstSkinToneControls,
  PrimaryBodyAtelierSliders,
} from './AvatarStudioControls.jsx';
import Character25DMannequin from './Character25DMannequin.jsx';
import FaceCorrectionModal from './FaceCorrectionModal.jsx';
import FaceLandmarkMeshOverlay from './FaceLandmarkMeshOverlay.tsx';
import { ResponsiveSheetModal } from './common/AppUI.jsx';
import '../styles/atelierTokens.css';
import './AvatarStudioModal.css';

const SAMPLE_PORTRAIT_BUTTONS = [
  { key: 'spring_warm', ko: '봄 웜', en: 'Spring' },
  { key: 'summer_cool', ko: '여름 쿨', en: 'Summer' },
  { key: 'autumn_warm', ko: '가을 웜', en: 'Autumn' },
  { key: 'winter_cool', ko: '겨울 쿨', en: 'Winter' },
];

const LIGHTING_SEGMENT_LABELS = {
  auto_d65: { ko: '자연광(기본)', en: 'Daylight' },
  studio_cool_fix: { ko: '형광등', en: 'Cool LED' },
  indoor_warm_fix: { ko: '노란 조명', en: 'Warm Lamp' },
  raw_original: { ko: '원본', en: 'Original' },
};

const HUMAN_TONE_TIERS = {
  1: { ko: '페어', en: 'Fair' },
  2: { ko: '아이보리', en: 'Ivory' },
  3: { ko: '라이트', en: 'Light' },
  4: { ko: '내추럴', en: 'Natural' },
  5: { ko: '미디엄', en: 'Medium' },
  6: { ko: '골든 탠', en: 'Golden' },
  7: { ko: '탠', en: 'Tan' },
  8: { ko: '브론즈', en: 'Bronze' },
  9: { ko: '딥', en: 'Deep' },
  10: { ko: '딥 리치', en: 'Rich Deep' },
};

const HUMAN_UNDERTONE_WORDS = {
  cool: { ko: '쿨', en: 'Cool' },
  neutral: { ko: '뉴트럴', en: 'Neutral' },
  warm: { ko: '웜', en: 'Warm' },
  olive: { ko: '올리브', en: 'Olive' },
};

function formatHumanToneLabel(mstLevel, mstUndertone, lang = 'ko') {
  const safeLevel = Math.max(1, Math.min(10, Math.round(Number(mstLevel) || 4)));
  const tier = HUMAN_TONE_TIERS[safeLevel] || HUMAN_TONE_TIERS[4];
  const ut = HUMAN_UNDERTONE_WORDS[mstUndertone] || HUMAN_UNDERTONE_WORDS.neutral;
  if (lang === 'en') {
    return `${tier.en} ${ut.en}`;
  }
  return `${tier.ko} ${ut.ko}`;
}

function isDarkSwatch(hex = '#DFBA9B') {
  const clean = String(hex).replace('#', '');
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 145;
}

function findOptionLabel(options, key, lang, useShort = true) {
  const found = options.find((item) => item.key === key);
  if (!found) return '';
  if (useShort) return lang === 'en' ? found.shortEn : found.shortKo;
  return lang === 'en' ? found.labelEn : found.labelKo;
}

function readDocumentTheme() {
  if (typeof document === 'undefined') return null;
  const raw = document.documentElement.getAttribute('data-theme');
  return raw === 'dark' || raw === 'light' ? raw : null;
}

function resolveProfileTheme(themeProp) {
  if (themeProp === 'dark' || themeProp === 'light') {
    return themeProp;
  }
  return readDocumentTheme() || 'light';
}

function useResolvedProfileTheme(themeProp) {
  const [domMutation, setDomMutation] = useState({
    forProp: themeProp,
    mutated: false,
    domTheme: null,
  });

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return undefined;
    }
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setDomMutation({
        forProp: themeProp,
        mutated: true,
        domTheme: readDocumentTheme(),
      });
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, [themeProp]);

  if (domMutation.mutated && domMutation.forProp === themeProp) {
    return domMutation.domTheme || resolveProfileTheme(themeProp);
  }
  return resolveProfileTheme(themeProp);
}

let nextProfileSaveId = 0;

function ProfileModalContent({
  open,
  initialTab = 'skin',
  lang = 'ko',
  onClose,
  user,
  skinProfile,
  bodySpec,
  theme,
  onApplySkinProfile,
  onApplyBodySpec,
}) {
  const resolvedTheme = useResolvedProfileTheme(theme);
  const modalBodyRef = useRef(null);
  const galleryInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const faceHeroSectionRef = useRef(null);
  const manualToneSectionRef = useRef(null);
  const heightInputRef = useRef(null);
  const errorConfirmBtnRef = useRef(null);
  const photoGuideRegisterBtnRef = useRef(null);
  const analysisSeqRef = useRef(0);
  const faceHydrationSeqRef = useRef(0);
  const activeSaveIdRef = useRef(0);
  const sheetMountedRef = useRef(true);
  const sheetOpenRef = useRef(Boolean(open));
  const sheetSessionRef = useRef(0);
  const fileReaderRef = useRef(null);

  useLayoutEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const sheetEl =
      modalBodyRef.current?.closest('#profile-studio-sheet') ||
      document.getElementById('profile-studio-sheet');
    if (sheetEl) {
      sheetEl.setAttribute('data-profile-theme', resolvedTheme);
    }
  }, [open, resolvedTheme]);

  useEffect(() => {
    sheetOpenRef.current = Boolean(open);
    if (!open) {
      sheetSessionRef.current += 1;
      activeSaveIdRef.current = 0;
    }
  }, [open]);

  useEffect(() => {
    sheetMountedRef.current = true;
    return () => {
      sheetMountedRef.current = false;
      sheetSessionRef.current += 1;
      activeSaveIdRef.current = 0;
      fileReaderRef.current?.abort?.();
      fileReaderRef.current = null;
      void disposeMediaPipeLandmarker();
    };
  }, []);
  const isSignedAccount = Boolean(user && !user.isSampleDemo);
  const accountGender =
    user?.gender === 'female' || user?.gender === 'male' ? user.gender : null;
  const confirmedSkinGender = getConfirmedSkinGender(skinProfile);
  const confirmedBodyGender = getConfirmedBodyGender(bodySpec);

  const accountFallbackGender = isSignedAccount
    ? accountGender ?? confirmedSkinGender ?? confirmedBodyGender ?? null
    : (bodySpec?.gender || skinProfile?.gender) === 'female'
      ? 'female'
      : 'male';

  const [activeTab, setActiveTab] = useState(() => {
    if (initialTab === 'body') return 'body';
    if (initialTab === 'hair') return 'hair';
    return 'skin';
  });

  // Unified V2 AvatarSpec draft initialized from legacy props + persisted store
  const [draftSpec, setDraftSpec] = useState(
    () => bridgeLegacyPropsToAvatarSpec({ skinProfile, bodySpec, user }).spec
  );
  const editedFieldsRef = useRef(new Set());
  const markFieldsEdited = useCallback((fields) => {
    for (const field of fields) {
      editedFieldsRef.current.add(field);
    }
  }, []);

  // VTON Model Style preference ('stylized_isometric' default when no photo; 'photorealistic' gated on user photo)
  const [draftStylePref, setDraftStylePref] = useState(() => getStoredVtonStylePreference());
  const [draftStylingPref, setDraftStylingPref] = useState(() => getStoredStylingPreference());
  const [photoGuideModalOpen, setPhotoGuideModalOpen] = useState(false);
  const [pendingPhotoForRealism, setPendingPhotoForRealism] = useState(false);

  useEffect(() => {
    const onStyleSync = () => {
      setDraftStylePref(getStoredVtonStylePreference());
    };
    const onDensitySync = () => {
      setDraftStylingPref(getStoredStylingPreference());
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(VTON_STYLE_PREF_EVENT, onStyleSync);
      window.addEventListener(STYLING_PREF_EVENT, onDensitySync);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener(VTON_STYLE_PREF_EVENT, onStyleSync);
        window.removeEventListener(STYLING_PREF_EVENT, onDensitySync);
      }
    };
  }, []);

  const updateDraftStylingPref = useCallback((patch) => {
    triggerHaptic('selection');
    setDraftStylingPref((prev) => {
      const next = { ...prev, ...patch };
      saveStoredStylingPreference(next);
      return next;
    });
  }, []);

  const [heightInputText, setHeightInputText] = useState(() =>
    String(
      bridgeLegacyPropsToAvatarSpec({ skinProfile, bodySpec, user }).spec.anthropometrics
        .heightCm
    )
  );
  const [profileErrorModal, setProfileErrorModal] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const handleHeightValidationError = useCallback((check) => {
    if (!check || check.valid) return;
    setProfileErrorModal({
      title: check.title,
      message: check.message,
      code: check.reason || 'validation_error',
    });
  }, []);

  const handleDismissProfileErrorModal = useCallback(() => {
    triggerHaptic('selection');
    setProfileErrorModal(null);
    const check = validateHeightCmInput(heightInputText, lang);
    if (!check.valid) {
      setHeightInputText(String(draftSpec.anthropometrics.heightCm));
    }
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        if (heightInputRef.current && typeof heightInputRef.current.focus === 'function') {
          heightInputRef.current.focus();
          if (typeof heightInputRef.current.select === 'function') {
            heightInputRef.current.select();
          }
        }
      });
    }
  }, [draftSpec.anthropometrics.heightCm, heightInputText, lang]);

  useEffect(() => {
    if (!profileErrorModal) return undefined;
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        errorConfirmBtnRef.current?.focus?.();
      });
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        handleDismissProfileErrorModal();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [profileErrorModal, handleDismissProfileErrorModal]);

  const handleDismissPhotoGuideModal = useCallback(() => {
    triggerHaptic('selection');
    setPhotoGuideModalOpen(false);
  }, []);

  useEffect(() => {
    if (!photoGuideModalOpen) return undefined;
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        photoGuideRegisterBtnRef.current?.focus?.();
      });
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        handleDismissPhotoGuideModal();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [photoGuideModalOpen, handleDismissPhotoGuideModal]);

  const [previewAngleDeg, setPreviewAngleDeg] = useState(DEFAULT_ISO_VIEW_ANGLE);

  const [draftSubType, setDraftSubType] = useState(() => {
    const initial = bridgeLegacyPropsToAvatarSpec({ skinProfile, bodySpec, user }).spec;
    if (
      skinProfile?.subTypeLabelKo &&
      normalizeSeasonKey(skinProfile?.personalColor) === initial.appearance.personalColor
    ) {
      return skinProfile.subTypeLabelKo;
    }
    return findClosestSkinPreset(
      initial.appearance.skinToneHex,
      initial.appearance.personalColor
    ).subTypeLabelKo;
  });

  const [draftPresetKey, setDraftPresetKey] = useState(() => {
    const initial = bridgeLegacyPropsToAvatarSpec({ skinProfile, bodySpec, user }).spec;
    if (
      skinProfile?.presetKey &&
      String(skinProfile?.skinToneHex || '').toUpperCase() ===
        initial.appearance.skinToneHex.toUpperCase()
    ) {
      return skinProfile.presetKey;
    }
    return findClosestSkinPreset(
      initial.appearance.skinToneHex,
      initial.appearance.personalColor
    ).key;
  });

  const [lightingMode, setLightingMode] = useState('auto_d65');
  const [sourceImageUrl, setSourceImageUrl] = useState('');
  const [candidateFaceUrl, setCandidateFaceUrl] = useState(
    () =>
      bridgeLegacyPropsToAvatarSpec({ skinProfile, bodySpec, user }).spec.appearance
        .facePhotoUrl || ''
  );
  const [analysisResult, setAnalysisResult] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSampleSource, setIsSampleSource] = useState(false);
  const [faceCorrectionOpen, setFaceCorrectionOpen] = useState(false);
  const [manualFaceBox, setManualFaceBox] = useState(null);
  const [selectedFaceIndex, setSelectedFaceIndex] = useState(null);
  const [memorizedAt, setMemorizedAt] = useState(null);
  const [memorizedFaceUrl, setMemorizedFaceUrl] = useState(null);
  const [faceSaveFailed, setFaceSaveFailed] = useState(false);

  // Hydrate memorized face identity from IndexedDB so refreshing the page restores my face & analysis
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const hydrationSeq = faceHydrationSeqRef.current;
    const expectedOwnerId = getCurrentDeviceMemberId();
    loadMemorizedFaceIdentity()
      .then((memory) => {
        if (
          cancelled ||
          !memory ||
          faceHydrationSeqRef.current !== hydrationSeq ||
          getCurrentDeviceMemberId() !== expectedOwnerId
        ) {
          return;
        }
        setSourceImageUrl((prev) => prev || memory.sourceImageDataUrl);
        setCandidateFaceUrl((prev) => prev || memory.singleFacePortraitDataUrl);
        setLightingMode(memory.lightingMode || 'auto_d65');
        setManualFaceBox(memory.manualFaceBox ?? null);
        setSelectedFaceIndex(
          typeof memory.selectedFaceIndex === 'number' ? memory.selectedFaceIndex : null
        );
        setMemorizedAt(memory.memorizedAt);
        setMemorizedFaceUrl(memory.singleFacePortraitDataUrl);
        if (memory.analysisSnapshot) {
          setAnalysisResult((prev) => prev || memory.analysisSnapshot);
          setDraftSubType(memory.analysisSnapshot.subTypeLabelKo);
          setDraftPresetKey(memory.analysisSnapshot.matchedPresetKey);
        }
        setDraftSpec((prev) => {
          if (prev.appearance.facePhotoUrl) return prev;
          const snap = memory.analysisSnapshot;
          const autoMst = snap ? findClosestMstFromHex(snap.skinToneHex) : null;
          return sanitizeAvatarSpec({
            ...prev,
            appearance: {
              ...prev.appearance,
              ...(snap
                ? {
                    mstLevel: snap.mstLevel ?? autoMst?.level ?? prev.appearance.mstLevel,
                    mstUndertone:
                      snap.mstUndertone ?? autoMst?.undertone ?? prev.appearance.mstUndertone,
                    skinToneHex: snap.skinToneHex || prev.appearance.skinToneHex,
                    personalColor: snap.personalColor || prev.appearance.personalColor,
                  }
                : {}),
              facePhotoUrl: memory.singleFacePortraitDataUrl,
            },
          });
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Progressive disclosure states for detailed L*a*b* metrics & sample preset rail
  const [metricsOpen, setMetricsOpen] = useState(false);
  const [sampleRailOpen, setSampleRailOpen] = useState(false);

  const fallbackGender =
    draftSpec.framePreset === 'feminine'
      ? 'female'
      : draftSpec.framePreset === 'masculine'
        ? 'male'
        : accountFallbackGender;

  const liveBodyMetrics = useMemo(() => resolveCoupledBodyMetrics(draftSpec), [draftSpec]);
  const liveLegacyBodySpec = useMemo(
    () => avatarSpecToLegacyBodySpec(draftSpec, fallbackGender),
    [draftSpec, fallbackGender]
  );

  const draftMstLevel = draftSpec.appearance.mstLevel;
  const draftMstUndertone = draftSpec.appearance.mstUndertone;
  const draftHex = draftSpec.appearance.skinToneHex;
  const draftSeason = normalizeSeasonKey(draftSpec.appearance.personalColor);
  const draftFacePhotoUrl = draftSpec.appearance.facePhotoUrl;

  const resolvedMstSwatch = useMemo(
    () => getMstSwatch(draftMstLevel, draftMstUndertone),
    [draftMstLevel, draftMstUndertone]
  );

  const isFacePhotoActive = Boolean(draftFacePhotoUrl);
  const isSamplePreviewOnly = isSampleSource && !candidateFaceUrl;
  const hasOwnFacePhoto = isFacePhotoActive && !isSamplePreviewOnly;
  // 지금 보이는 사진이 기기에 기억된 사진과 같을 때만 '기억됨'으로 알린다.
  const isShownFaceMemorized =
    hasOwnFacePhoto && Boolean(memorizedAt) && draftFacePhotoUrl === memorizedFaceUrl;
  const isShownFaceNotKept =
    hasOwnFacePhoto && !isShownFaceMemorized && (faceSaveFailed || Boolean(memorizedAt));
  const effectiveFaceThumb =
    draftFacePhotoUrl ||
    candidateFaceUrl ||
    analysisResult?.previewDataUrl ||
    sourceImageUrl ||
    '';
  const hasCandidatePortrait = Boolean(effectiveFaceThumb);
  const hasPhotoForLighting = Boolean(sourceImageUrl || draftFacePhotoUrl);
  const hasPhotoForEmptyCheck = Boolean(
    sourceImageUrl || draftFacePhotoUrl || candidateFaceUrl || analysisResult?.previewDataUrl
  );
  const hasHeroStagePhoto = Boolean(analysisResult?.previewDataUrl || draftFacePhotoUrl);
  const showFaceNotDetectedWarning =
    !analyzing &&
    !errorMsg &&
    !isSampleSource &&
    Boolean(analysisResult) &&
    !analysisResult.faceDetected;

  const faceQualityReport = useMemo(() => {
    if (analyzing || errorMsg || isSampleSource || !analysisResult) return null;
    return evaluateFacePhotoQuality({
      faceDetected: Boolean(analysisResult.faceDetected),
      detectedFaceCount: analysisResult.detectedFaceCount ?? 0,
      faceAreaRatio: analysisResult.faceAreaRatio ?? 0.15,
      confidence: analysisResult.confidence ?? 80,
      labL: analysisResult.lab?.L ?? 65,
      labChroma: analysisResult.lab?.chroma ?? 15,
      gainSkew: analysisResult.lightingSkew ?? 0,
      manualOverride: Boolean(manualFaceBox || analysisResult.manualFaceBoxUsed),
      lang,
    });
  }, [analyzing, errorMsg, isSampleSource, analysisResult, manualFaceBox, lang]);

  const showFaceQualityGuide = Boolean(faceQualityReport && faceQualityReport.level !== 'good');
  const canOpenFaceCorrection = Boolean(
    !isSampleSource && (sourceImageUrl || draftFacePhotoUrl || candidateFaceUrl)
  );

  const effectiveDraftVtonStyle = useMemo(
    () =>
      resolveEffectiveVtonStyleMode({
        preferredStyle: draftStylePref,
        hasFacePhoto: hasOwnFacePhoto,
      }),
    [draftStylePref, hasOwnFacePhoto]
  );

  const committedFacePhotoUrl = useMemo(
    () =>
      bridgeLegacyPropsToAvatarSpec({
        skinProfile,
        bodySpec,
        user,
        personReferenceUrl: skinProfile?.portraitDataUrl || null,
      }).spec.appearance.facePhotoUrl || null,
    [skinProfile, bodySpec, user]
  );

  const hasUnsavedPortraitChange =
    (isSamplePreviewOnly ? null : draftFacePhotoUrl || null) !== committedFacePhotoUrl;

  const handleSelectVtonStyle = (nextStyle) => {
    triggerHaptic('selection');
    if (nextStyle === 'stylized_isometric') {
      setPendingPhotoForRealism(false);
      setDraftStylePref('stylized_isometric');
      if (!hasUnsavedPortraitChange) {
        setStoredVtonStylePreference('stylized_isometric');
      }
      return;
    }
    // User selected 'photorealistic' (실사 모델)
    if (hasOwnFacePhoto) {
      setPendingPhotoForRealism(false);
      setDraftStylePref('photorealistic');
      if (!hasUnsavedPortraitChange) {
        setStoredVtonStylePreference('photorealistic');
      }
      return;
    }
    if (hasCandidatePortrait && !isSampleSource) {
      // Re-attach previously uploaded portrait in this session and stage Photorealistic Model
      setDraftSpec((prev) =>
        sanitizeAvatarSpec({
          ...prev,
          appearance: {
            ...prev.appearance,
            facePhotoUrl: effectiveFaceThumb,
          },
        })
      );
      setPendingPhotoForRealism(false);
      setDraftStylePref('photorealistic');
      return;
    }
    // No registered photo -> open guidance popup leading naturally to photo registration
    setPhotoGuideModalOpen(true);
  };

  const handleConfirmPhotoGuideRegister = () => {
    triggerHaptic('medium');
    setErrorMsg('');
    setPhotoGuideModalOpen(false);
    setPendingPhotoForRealism(true);
    setActiveTab('skin');
    galleryInputRef.current?.click?.();
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        faceHeroSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
    }
  };

  const handleConfirmPhotoGuideCamera = () => {
    triggerHaptic('medium');
    setErrorMsg('');
    setPhotoGuideModalOpen(false);
    setPendingPhotoForRealism(true);
    setActiveTab('skin');
    cameraInputRef.current?.click?.();
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'camera' })
        .then((status) => {
          if (status.state === 'denied') {
            setErrorMsg(
              tx(
                lang,
                '카메라 접근 권한이 거부되어 촬영할 수 없습니다. 다른 사진 파일을 선택하거나 수동 피부톤 선택으로 이동해 주세요.',
                'Camera permission is denied. Please choose another photo from your device or select your skin tone manually.'
              )
            );
          }
        })
        .catch(() => {});
    }
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        faceHeroSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      });
    }
  };

  const handleStepPreviewAngle = (direction) => {
    triggerHaptic('selection');
    const turnaroundAngles = [0, 45, 90, 180];
    setPreviewAngleDeg((prev) => {
      const idx = turnaroundAngles.indexOf(prev);
      const safeIdx = idx >= 0 ? idx : 1;
      const step = direction === 'cw' ? 1 : -1;
      const nextIdx =
        (safeIdx + step + turnaroundAngles.length) % turnaroundAngles.length;
      return turnaroundAngles[nextIdx];
    });
  };

  const downscaleUserPortrait = (rawDataUrl, maxDim = 512, quality = 0.88) =>
    new Promise((resolve) => {
      if (typeof document === 'undefined' || typeof Image === 'undefined') {
        resolve(rawDataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const srcW = Math.max(1, img.naturalWidth || img.width || 1);
          const srcH = Math.max(1, img.naturalHeight || img.height || 1);
          const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
          const dstW = Math.max(1, Math.round(srcW * scale));
          const dstH = Math.max(1, Math.round(srcH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = dstW;
          canvas.height = dstH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.fillStyle = '#F5F5F7';
          ctx.fillRect(0, 0, dstW, dstH);
          ctx.drawImage(img, 0, 0, dstW, dstH);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    });

  const runAnalysis = async (
    imgSrc,
    nextLighting = lightingMode,
    focusPoint = undefined,
    options = {}
  ) => {
    if (!imgSrc) return;
    // 분석 시작 시점의 회원 ID를 고정해 로그아웃·계정 전환 후 오염을 막는다.
    const expectedOwnerId = getCurrentDeviceMemberId();
    const isUserUpload = Boolean(options.isUserUpload);
    const updateFacePhoto = options.updateFacePhoto ?? isUserUpload;
    const skipNeuralDetector = Boolean(options.skipNeuralDetector);
    const nextManualBox =
      options.manualFaceBox !== undefined ? options.manualFaceBox : undefined;
    const nextSelectedIdx =
      typeof options.selectedFaceIndex === 'number' ? options.selectedFaceIndex : undefined;
    const requestSeq = ++analysisSeqRef.current;
    setAnalyzing(true);
    setErrorMsg('');
    try {
      const [res, compactSourceUrl] = await Promise.all([
        analyzePortraitSkinTone(imgSrc, {
          lightingMode: nextLighting,
          focusPoint,
          manualFaceBox: nextManualBox,
          selectedFaceIndex: nextSelectedIdx,
          previousCropRect: options.previousCropRect,
          skipNeuralDetector,
        }),
        updateFacePhoto ? downscaleUserPortrait(imgSrc, 720, 0.85) : Promise.resolve(null),
      ]);
      if (
        analysisSeqRef.current !== requestSeq ||
        getCurrentDeviceMemberId() !== expectedOwnerId
      ) {
        return;
      }

      const autoMst = findClosestMstFromHex(res.skinToneHex);
      const syncedMstLevel = res.mstLevel ?? autoMst.level;
      const syncedMstUndertone = res.mstUndertone ?? autoMst.undertone;
      // CRITICAL: Prefer the isolated cropped single-face portrait so group photos NEVER feed bystanders to AI VTON
      const resolvedFaceUrl = updateFacePhoto
        ? res.singleFacePortraitDataUrl || res.previewDataUrl || compactSourceUrl || imgSrc
        : undefined;

      let memorizedRecord = null;
      if (resolvedFaceUrl) {
        // Memorize selected face identity in IndexedDB so refreshing the page restores it immediately
        memorizedRecord = await saveMemorizedFaceIdentity(
          {
            sourceImageDataUrl: compactSourceUrl || sourceImageUrl || imgSrc,
            singleFacePortraitDataUrl: resolvedFaceUrl,
            lightingMode: nextLighting,
            manualFaceBox: nextManualBox ?? null,
            selectedFaceIndex:
              typeof nextSelectedIdx === 'number'
                ? nextSelectedIdx
                : typeof res.selectedFaceIndex === 'number'
                  ? res.selectedFaceIndex
                  : null,
            analysisSnapshot: res,
          },
          { expectedOwnerId }
        );
        if (
          !memorizedRecord ||
          analysisSeqRef.current !== requestSeq ||
          getCurrentDeviceMemberId() !== expectedOwnerId
        ) {
          return;
        }
      }

      setAnalysisResult(res);
      setDraftSubType(res.subTypeLabelKo);
      setDraftPresetKey(res.matchedPresetKey);
      markFieldsEdited(['skin_tone_hex', 'personal_color']);

      if (resolvedFaceUrl) {
        setCandidateFaceUrl(resolvedFaceUrl);
        if (pendingPhotoForRealism || draftStylePref !== 'stylized_isometric') {
          setPendingPhotoForRealism(false);
          setDraftStylePref('photorealistic');
        }
        if (memorizedRecord?.persisted) {
          setMemorizedAt(memorizedRecord.memorizedAt);
          setMemorizedFaceUrl(resolvedFaceUrl);
        }
        setFaceSaveFailed(Boolean(memorizedRecord && !memorizedRecord.persisted));
      }

      setDraftSpec((prev) =>
        sanitizeAvatarSpec({
          ...prev,
          appearance: {
            ...prev.appearance,
            mstLevel: syncedMstLevel,
            mstUndertone: syncedMstUndertone,
            skinToneHex: res.skinToneHex,
            personalColor: res.personalColor,
            facePhotoUrl:
              resolvedFaceUrl !== undefined
                ? resolvedFaceUrl
                : prev.appearance.facePhotoUrl,
          },
        })
      );
      triggerHaptic('light');
    } catch (err) {
      if (
        analysisSeqRef.current !== requestSeq ||
        getCurrentDeviceMemberId() !== expectedOwnerId
      ) {
        return;
      }
      setAnalysisResult(null);
      if (isUserUpload) {
        setSourceImageUrl('');
      }
      const fallbackErr = tx(
        lang,
        '사진을 불러오지 못했거나 얼굴 피부톤을 추출할 수 없습니다. 밝은 조명의 정면 사진으로 다시 시도하거나 아래 수동 피부톤을 선택해 주세요.',
        'Could not decode the photo or extract skin tone. Please choose another front-lit portrait or select a tone manually below.'
      );
      const localized = localizeApiMessage(err?.message, lang);
      setErrorMsg(localized || fallbackErr);
    } finally {
      if (analysisSeqRef.current === requestSeq) {
        setAnalyzing(false);
      }
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    faceHydrationSeqRef.current += 1;
    setErrorMsg('');

    if (file.type && !file.type.startsWith('image/')) {
      analysisSeqRef.current += 1;
      setAnalyzing(false);
      setAnalysisResult(null);
      setSourceImageUrl('');
      setErrorMsg(
        tx(
          lang,
          '이미지 파일(JPG, PNG, WebP)만 분석할 수 있습니다. 다른 사진 파일을 선택하거나 수동 피부톤 선택을 이용해 주세요.',
          'Only image files (JPG, PNG, WebP) can be analyzed. Please choose another photo or pick your skin tone manually.'
        )
      );
      return;
    }

    const expectedOwnerId = getCurrentDeviceMemberId();
    fileReaderRef.current?.abort?.();
    const reader = new FileReader();
    fileReaderRef.current = reader;
    reader.onerror = () => {
      if (fileReaderRef.current !== reader || getCurrentDeviceMemberId() !== expectedOwnerId) {
        return;
      }
      analysisSeqRef.current += 1;
      setAnalyzing(false);
      setAnalysisResult(null);
      setSourceImageUrl('');
      setErrorMsg(
        tx(
          lang,
          '선택한 사진 파일을 읽지 못했습니다. 다른 사진을 선택하거나 수동 피부톤 선택으로 이동해 주세요.',
          'Unable to read the selected file. Please choose another photo or switch to manual skin tone selection.'
        )
      );
    };
    reader.onload = () => {
      if (fileReaderRef.current !== reader || getCurrentDeviceMemberId() !== expectedOwnerId) {
        return;
      }
      const dataUrl = String(reader.result || '');
      if (!dataUrl) {
        analysisSeqRef.current += 1;
        setAnalyzing(false);
        setAnalysisResult(null);
        setSourceImageUrl('');
        setErrorMsg(
          tx(
            lang,
            '비어 있는 이미지 파일입니다. 다른 사진으로 다시 시도해 주세요.',
            'The selected image appears to be empty. Please choose another photo.'
          )
        );
        return;
      }
      setIsSampleSource(false);
      setManualFaceBox(null);
      setSelectedFaceIndex(null);
      setSourceImageUrl(dataUrl);
      void runAnalysis(dataUrl, lightingMode, undefined, {
        isUserUpload: true,
        updateFacePhoto: true,
        skipNeuralDetector: false,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleOpenGallery = () => {
    triggerHaptic('selection');
    galleryInputRef.current?.click();
  };

  const handleOpenCamera = () => {
    triggerHaptic('selection');
    setErrorMsg('');
    cameraInputRef.current?.click();
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'camera' })
        .then((status) => {
          if (status.state === 'denied') {
            setErrorMsg(
              tx(
                lang,
                '카메라 접근 권한이 거부되어 촬영할 수 없습니다. 다른 사진 파일을 선택하거나 수동 피부톤 선택으로 이동해 주세요.',
                'Camera permission is denied. Please choose another photo from your device or select your skin tone manually.'
              )
            );
          }
        })
        .catch(() => {});
    }
  };

  const handleSelectSamplePortrait = (seasonKey) => {
    triggerHaptic('selection');
    const sampleUrl = createSyntheticSamplePortrait(seasonKey);
    if (!sampleUrl) return;
    setErrorMsg('');
    setIsSampleSource(true);
    setSourceImageUrl(sampleUrl);
    void runAnalysis(sampleUrl, lightingMode, undefined, {
      isUserUpload: false,
      updateFacePhoto: false,
      skipNeuralDetector: true,
    });
  };

  const handleToggleFacePhoto = () => {
    if (!hasCandidatePortrait && !isFacePhotoActive) return;
    triggerHaptic('selection');
    const nextHasPhoto = !isFacePhotoActive;
    setDraftSpec((prev) =>
      sanitizeAvatarSpec({
        ...prev,
        appearance: {
          ...prev.appearance,
          facePhotoUrl: nextHasPhoto ? effectiveFaceThumb : null,
        },
      })
    );
    if (!nextHasPhoto) {
      setDraftStylePref('stylized_isometric');
    }
  };

  const handleResetFacePhoto = () => {
    triggerHaptic('selection');
    faceHydrationSeqRef.current += 1;
    analysisSeqRef.current += 1;
    setAnalyzing(false);
    setErrorMsg('');
    setIsSampleSource(false);
    setSourceImageUrl('');
    setCandidateFaceUrl('');
    setAnalysisResult(null);
    setManualFaceBox(null);
    setSelectedFaceIndex(null);
    setMemorizedAt(null);
    setMemorizedFaceUrl(null);
    setFaceSaveFailed(false);
    setFaceCorrectionOpen(false);
    setMetricsOpen(false);
    setPendingPhotoForRealism(false);
    setDraftStylePref('stylized_isometric');
    void clearMemorizedFaceIdentity();
    setDraftSpec((prev) =>
      sanitizeAvatarSpec({
        ...prev,
        appearance: {
          ...prev.appearance,
          facePhotoUrl: null,
        },
      })
    );
  };

  const handleOpenFaceCorrection = () => {
    if (!canOpenFaceCorrection) return;
    triggerHaptic('selection');
    setFaceCorrectionOpen(true);
  };

  const handleConfirmFaceCorrection = ({
    manualFaceBox: nextBox,
    selectedFaceIndex: nextIdx,
  }) => {
    setFaceCorrectionOpen(false);
    const targetSrc = sourceImageUrl || draftFacePhotoUrl || candidateFaceUrl;
    if (!targetSrc) return;
    setManualFaceBox(nextBox || null);
    setSelectedFaceIndex(typeof nextIdx === 'number' ? nextIdx : null);
    void runAnalysis(targetSrc, lightingMode, undefined, {
      isUserUpload: true,
      updateFacePhoto: true,
      skipNeuralDetector: false,
      manualFaceBox: nextBox || undefined,
      selectedFaceIndex: typeof nextIdx === 'number' ? nextIdx : undefined,
    });
  };

  const handleJumpToManualSkinTone = () => {
    triggerHaptic('selection');
    const target = manualToneSectionRef.current;
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const firstFocusable = target.querySelector('[data-mst-level], button, input');
      if (firstFocusable instanceof HTMLElement) {
        firstFocusable.focus({ preventScroll: true });
      }
    }
  };

  const handleChangeLighting = (nextMode) => {
    triggerHaptic('selection');
    setLightingMode(nextMode);
    const lightingTargetUrl = sourceImageUrl || draftFacePhotoUrl || candidateFaceUrl;
    if (lightingTargetUrl) {
      if (!sourceImageUrl) {
        setSourceImageUrl(lightingTargetUrl);
      }
      void runAnalysis(lightingTargetUrl, nextMode, undefined, {
        isUserUpload: !isSampleSource && Boolean(draftFacePhotoUrl),
        updateFacePhoto: false,
        skipNeuralDetector: isSampleSource,
        manualFaceBox: manualFaceBox || undefined,
        selectedFaceIndex:
          typeof selectedFaceIndex === 'number' ? selectedFaceIndex : undefined,
      });
    }
  };

  const handlePreviewTapFocus = (e) => {
    const cropRect = analysisResult?.cropSourceRect || analysisResult?.cropRect;
    if (!sourceImageUrl || !cropRect || analyzing) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const relX = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
    const relY = Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / rect.height));
    const { sx, sy, side, srcW, srcH } = cropRect;
    const fullX = Math.max(0.04, Math.min(0.96, (sx + relX * side) / Math.max(1, srcW)));
    const fullY = Math.max(0.04, Math.min(0.96, (sy + relY * side) / Math.max(1, srcH)));
    void runAnalysis(
      sourceImageUrl,
      lightingMode,
      { x: fullX, y: fullY },
      {
        isUserUpload: !isSampleSource && Boolean(draftFacePhotoUrl),
        updateFacePhoto: !isSampleSource && Boolean(draftFacePhotoUrl),
        skipNeuralDetector: isSampleSource,
        previousCropRect: cropRect,
      }
    );
  };

  const handlePickPreset = (preset) => {
    triggerHaptic('selection');
    markFieldsEdited(['skin_tone_hex', 'personal_color']);
    const mst = findClosestMstFromHex(preset.skinToneHex);
    setDraftPresetKey(preset.key);
    setDraftSubType(preset.subTypeLabelKo);
    setDraftSpec((prev) =>
      sanitizeAvatarSpec({
        ...prev,
        appearance: {
          ...prev.appearance,
          mstLevel: mst.level,
          mstUndertone: mst.undertone,
          skinToneHex: preset.skinToneHex,
          personalColor: preset.personalColor,
        },
      })
    );
  };

  const handleCustomHexChange = (e) => {
    const hex = String(e.target.value || '').toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(hex)) return;
    markFieldsEdited(['skin_tone_hex']);
    const closest = findClosestSkinPreset(hex, draftSeason);
    const mst = findClosestMstFromHex(hex);
    setDraftPresetKey(closest.key);
    setDraftSubType(closest.subTypeLabelKo);
    setDraftSpec((prev) =>
      sanitizeAvatarSpec({
        ...prev,
        appearance: {
          ...prev.appearance,
          mstLevel: mst.level,
          mstUndertone: mst.undertone,
          skinToneHex: hex,
        },
      })
    );
  };

  const handleSelectMstSwatch = (swatch) => {
    markFieldsEdited(['skin_tone_hex', 'personal_color']);
    const closest = findClosestSkinPreset(swatch.hex, swatch.personalColor);
    setDraftPresetKey(closest.key);
    setDraftSubType(closest.subTypeLabelKo);
  };

  const commitAvatarStudioChanges = async (primarySource) => {
    if (
      isSignedAccount && !isSiteDemoUser(user) &&
      (!guardUserPermission(user, 'btn:profile:edit') || !guardUserPermission(user, 'profile:write'))
    ) return;
    if (savingProfile || activeSaveIdRef.current !== 0) return;

    const storedHeightNum = Number(user?.heightCm);
    const hasStoredHeight = Number.isFinite(storedHeightNum) && storedHeightNum > 0;
    const isUntouchedStoredHeight =
      !draftSpec.anthropometrics.heightEdited &&
      hasStoredHeight &&
      heightInputText.trim() !== '' &&
      Number(heightInputText.trim()) === Math.round(storedHeightNum);
    const heightCheck = isUntouchedStoredHeight
      ? { valid: true, heightCm: Math.round(storedHeightNum) }
      : validateHeightCmInput(heightInputText, lang);
    if (!heightCheck.valid) {
      triggerHaptic('warning');
      handleHeightValidationError(heightCheck);
      return;
    }

    const isSiteDemo = isSiteDemoUser(user);
    const persistedFacePhotoUrl = isSamplePreviewOnly ? null : draftSpec.appearance.facePhotoUrl;
    const cleanedSpec = sanitizeAvatarSpec({
      ...draftSpec,
      anthropometrics: {
        ...draftSpec.anthropometrics,
        heightCm: heightCheck.heightCm,
      },
      appearance: {
        ...draftSpec.appearance,
        facePhotoUrl: persistedFacePhotoUrl,
      },
    });
    const app = cleanedSpec.appearance;
    const seasonKey = normalizeSeasonKey(app.personalColor);
    const seasonInfo = SEASON_BEST_SWATCHES[seasonKey] || SEASON_BEST_SWATCHES.autumn_warm;
    const mstSwatch = getMstSwatch(app.mstLevel, app.mstUndertone);
    const legacyBody = avatarSpecToLegacyBodySpec(cleanedSpec, fallbackGender);
    const editedFieldsSet = new Set(editedFieldsRef.current);
    if (cleanedSpec.anthropometrics.heightEdited) editedFieldsSet.add('height_cm');
    if (cleanedSpec.anthropometrics.weightEdited) editedFieldsSet.add('weight_kg');
    const editedFields = Array.from(editedFieldsSet);
    const explicitFrameGender =
      editedFieldsSet.has('gender') && cleanedSpec.framePreset === 'feminine'
        ? 'female'
        : editedFieldsSet.has('gender') && cleanedSpec.framePreset === 'masculine'
          ? 'male'
          : null;
    const resolvedCommitGender = isSignedAccount
      ? explicitFrameGender ?? accountGender ?? confirmedSkinGender ?? confirmedBodyGender ?? null
      : fallbackGender;
    const bodyPayload = resolvedCommitGender
      ? {
          ...legacyBody,
          gender: resolvedCommitGender,
          ...(explicitFrameGender ? { genderConfirmed: true } : {}),
        }
      : (() => {
          const { gender: _ignoredGender, ...restBody } = legacyBody;
          return restBody;
        })();

    const skinPayload = {
      skinToneHex: app.skinToneHex,
      personalColor: seasonKey,
      personalColorLabelKo: seasonInfo.labelKo,
      subTypeLabelKo: draftSubType,
      ...(resolvedCommitGender ? { gender: resolvedCommitGender } : {}),
      ...(explicitFrameGender ? { genderConfirmed: true } : {}),
      presetKey: draftPresetKey,
      mstLevel: app.mstLevel,
      mstUndertone: app.mstUndertone,
      mstCode: mstSwatch.code,
      portraitDataUrl: app.facePhotoUrl || null,
    };

    const skinChanged =
      editedFieldsSet.has('skin_tone_hex') ||
      editedFieldsSet.has('personal_color') ||
      editedFieldsSet.has('gender') ||
      (resolvedCommitGender
        ? skinProfile?.gender !== resolvedCommitGender ||
          (explicitFrameGender && !skinProfile?.genderConfirmed)
        : false) ||
      skinProfile?.skinToneHex !== skinPayload.skinToneHex ||
      skinProfile?.personalColor !== skinPayload.personalColor ||
      skinProfile?.mstLevel !== skinPayload.mstLevel ||
      skinProfile?.mstUndertone !== skinPayload.mstUndertone ||
      (skinProfile?.portraitDataUrl || null) !== (skinPayload.portraitDataUrl || null);

    const bodyChanged =
      editedFieldsSet.has('height_cm') ||
      editedFieldsSet.has('weight_kg') ||
      editedFieldsSet.has('body_shape') ||
      editedFieldsSet.has('gender') ||
      editedFieldsSet.has('handedness') ||
      (resolvedCommitGender
        ? bodySpec?.gender !== resolvedCommitGender ||
          (explicitFrameGender && !bodySpec?.genderConfirmed)
        : false) ||
      bodySpec?.heightCm !== legacyBody.heightCm ||
      bodySpec?.weightKg !== legacyBody.weightKg ||
      bodySpec?.bodyShape !== legacyBody.bodyShape ||
      bodySpec?.shoulderScale !== legacyBody.shoulderScale ||
      bodySpec?.waistScale !== legacyBody.waistScale ||
      bodySpec?.hipScale !== legacyBody.hipScale;

    const expectedOwnerId = getCurrentDeviceMemberId();
    if (isSignedAccount && !isSiteDemo && String(user.id) !== expectedOwnerId) {
      setProfileErrorModal({
        title: tx(lang, '프로필 설정 저장 실패', 'Failed to Save Profile Settings'),
        message: localizeApiMessage(ACCOUNT_CHANGED.error, lang),
        code: 'save_error',
      });
      return;
    }
    const saveId = ++nextProfileSaveId;
    activeSaveIdRef.current = saveId;
    const capturedSession = sheetSessionRef.current;
    const isUiActive = () =>
      sheetMountedRef.current &&
      sheetOpenRef.current &&
      sheetSessionRef.current === capturedSession;
    const resolvedStyleToSave = resolveEffectiveVtonStyleMode({
      preferredStyle: draftStylePref,
      hasFacePhoto: Boolean(app.facePhotoUrl),
    });

    const isStandaloneOrDemo =
      isSiteDemo ||
      !isSignedAccount ||
      isStaticStandaloneWithoutApi() ||
      getStoredToken().startsWith('standalone');
    /** @type {any} */
    let latestConfirmedServerUser = null;
    /** @param {any} res */
    const captureConfirmedServerUser = (res) => {
      if (!res || typeof res !== 'object') return res;
      const candidate =
        res.user && typeof res.user === 'object'
          ? res.user
          : res.id !== undefined
            ? res
            : null;
      if (candidate) {
        latestConfirmedServerUser = candidate;
      }
      return res;
    };

    /** @type {import('../services/profileConfigService.ts').ProfileStudioSaveStep[]} */
    const saveSteps = [];
    if (!isSiteDemo && editedFieldsSet.has('handedness')) {
      saveSteps.push({
        key: 'handedness',
        run: () => saveServerHandednessConfig(cleanedSpec.dominantHand, { skipQueue: true }),
      });
    }
    if (primarySource === 'body') {
      if (skinChanged && onApplySkinProfile) {
        saveSteps.push({
          key: 'skin',
          run: ({ confirmedHandedness }) =>
            Promise.resolve(
              onApplySkinProfile(skinPayload, {
                throwOnError: true,
                skipQueue: true,
                expectedOwnerId,
                handedness: confirmedHandedness ?? cleanedSpec.dominantHand,
                editedFields,
              })
            ).then(captureConfirmedServerUser),
        });
      }
      if (onApplyBodySpec) {
        saveSteps.push({
          key: 'body',
          run: ({ confirmedHandedness }) =>
            Promise.resolve(
              onApplyBodySpec(bodyPayload, {
                throwOnError: true,
                skipQueue: true,
                expectedOwnerId,
                handedness: confirmedHandedness ?? cleanedSpec.dominantHand,
                editedFields,
              })
            ).then(captureConfirmedServerUser),
        });
      }
    } else {
      if (bodyChanged && onApplyBodySpec) {
        saveSteps.push({
          key: 'body',
          run: ({ confirmedHandedness }) =>
            Promise.resolve(
              onApplyBodySpec(bodyPayload, {
                throwOnError: true,
                skipQueue: true,
                expectedOwnerId,
                handedness: confirmedHandedness ?? cleanedSpec.dominantHand,
                editedFields,
              })
            ).then(captureConfirmedServerUser),
        });
      }
      if (onApplySkinProfile) {
        saveSteps.push({
          key: 'skin',
          run: ({ confirmedHandedness }) =>
            Promise.resolve(
              onApplySkinProfile(skinPayload, {
                throwOnError: true,
                skipQueue: true,
                expectedOwnerId,
                handedness: confirmedHandedness ?? cleanedSpec.dominantHand,
                editedFields,
              })
            ).then(captureConfirmedServerUser),
        });
      }
    }

    /**
     * @param {Set<string>} savedSet
     * @param {'right' | 'left' | null} confirmedHandedness
     * @param {boolean} allSucceeded
     */
    const buildSpecFromSnapshotAndEdited = (savedSet, confirmedHandedness, allSucceeded) => {
      const baseAvatarSpec = getAvatarSpecSnapshot().spec;
      // Hair, face, body volume and the other sliders live on this device only:
      // the draft is their one source. The fields the server knows start from the
      // snapshot, which holds the server's answer by now.
      const localSource = allSucceeded ? cleanedSpec : baseAvatarSpec;
      let framePreset = baseAvatarSpec.framePreset;
      let archetypePreset = baseAvatarSpec.archetypePreset;
      let dominantHand = baseAvatarSpec.dominantHand;
      const baseAnthro = baseAvatarSpec.anthropometrics;
      const nextAnthro = {
        ...localSource.anthropometrics,
        heightCm: baseAnthro.heightCm,
        weightKg: baseAnthro.weightKg,
        heightEstimated: baseAnthro.heightEstimated,
        weightEstimated: baseAnthro.weightEstimated,
        heightEdited: baseAnthro.heightEdited,
        weightEdited: baseAnthro.weightEdited,
      };
      if (!allSucceeded && savedSet.has('body')) {
        nextAnthro.shoulderScale = cleanedSpec.anthropometrics.shoulderScale;
        nextAnthro.waistScale = cleanedSpec.anthropometrics.waistScale;
        nextAnthro.hipScale = cleanedSpec.anthropometrics.hipScale;
      }
      const nextAppearance = {
        ...localSource.appearance,
        mstLevel: baseAvatarSpec.appearance.mstLevel,
        mstUndertone: baseAvatarSpec.appearance.mstUndertone,
        skinToneHex: baseAvatarSpec.appearance.skinToneHex,
        personalColor: baseAvatarSpec.appearance.personalColor,
      };

      // Apply confirmed server values when App did not update avatarSpecStore before commitConfirmed.
      if (latestConfirmedServerUser) {
        const srv = latestConfirmedServerUser;
        if (
          (srv.gender === 'female' || srv.gender === 'male') &&
          (srv.gender !== user?.gender || (framePreset !== 'custom' && framePreset !== 'androgynous'))
        ) {
          framePreset = normalizeFramePreset(srv.gender, framePreset);
        }
        const srvHeight = Number(srv.heightCm);
        if (Number.isFinite(srvHeight) && srvHeight > 0) {
          nextAnthro.heightCm = Math.round(srvHeight);
          nextAnthro.heightEstimated = false;
        }
        const srvWeight = Number(srv.weightKg);
        if (Number.isFinite(srvWeight) && srvWeight > 0) {
          nextAnthro.weightKg = Math.round(srvWeight);
          nextAnthro.weightEstimated = false;
        }
        if (
          typeof srv.bodyShape === 'string' &&
          srv.bodyShape.trim() &&
          srv.bodyShapeCustom !== false
        ) {
          const srvShape = normalizeBodyShape(srv.bodyShape);
          const currentArchMeta = AVATAR_ARCHETYPE_OPTIONS.find(
            (o) => o.key === archetypePreset
          );
          if (!currentArchMeta || srvShape !== currentArchMeta.legacyBodyShape) {
            archetypePreset = normalizeArchetypePreset(srvShape, archetypePreset);
          }
        }
        if (typeof srv.skinToneHex === 'string' && srv.skinToneHex.trim()) {
          const srvHex = srv.skinToneHex.trim().toUpperCase();
          if (srvHex !== String(nextAppearance.skinToneHex || '').toUpperCase()) {
            const closest = findClosestMstFromHex(srvHex);
            nextAppearance.mstLevel = closest.level;
            nextAppearance.mstUndertone = closest.undertone;
          }
          nextAppearance.skinToneHex = srvHex;
        }
        if (typeof srv.personalColor === 'string' && srv.personalColor.trim()) {
          nextAppearance.personalColor = normalizeSeasonKey(srv.personalColor);
        }
        if (srv.handedness === 'left' || srv.handedness === 'right') {
          dominantHand = srv.handedness;
        }
      }

      if (savedSet.has('handedness') && confirmedHandedness) {
        dominantHand = confirmedHandedness;
      }
      // An edited value is taken from the draft only where the server's last answer has none or
      // the same one; when the two differ, the server's stays.
      const srv = latestConfirmedServerUser;
      const srvShapeRaw =
        typeof srv?.bodyShape === 'string' && srv.bodyShapeCustom !== false ? srv.bodyShape.trim() : '';
      const draftShape = AVATAR_ARCHETYPE_OPTIONS.find(
        (o) => o.key === cleanedSpec.archetypePreset
      )?.legacyBodyShape;
      const draftHex = String(cleanedSpec.appearance.skinToneHex || '').toUpperCase();
      const srvHexRaw = typeof srv?.skinToneHex === 'string' ? srv.skinToneHex.trim().toUpperCase() : '';
      const srvSeason = typeof srv?.personalColor === 'string' ? srv.personalColor.trim() : '';
      if (
        (savedSet.has('body') || savedSet.has('skin')) &&
        editedFieldsSet.has('gender') &&
        (!srv?.gender || !resolvedCommitGender || srv.gender === resolvedCommitGender)
      ) {
        framePreset = cleanedSpec.framePreset;
      }
      if (savedSet.has('body')) {
        if (
          editedFieldsSet.has('body_shape') &&
          (!srvShapeRaw || !draftShape || normalizeBodyShape(srvShapeRaw) === draftShape)
        ) {
          archetypePreset = cleanedSpec.archetypePreset;
        }
        if (editedFieldsSet.has('height_cm') && !(Number(srv?.heightCm) > 0)) {
          nextAnthro.heightCm = cleanedSpec.anthropometrics.heightCm;
          nextAnthro.heightEstimated = false;
        }
        if (editedFieldsSet.has('height_cm')) nextAnthro.heightEdited = false;
        if (editedFieldsSet.has('weight_kg') && !(Number(srv?.weightKg) > 0)) {
          nextAnthro.weightKg = cleanedSpec.anthropometrics.weightKg;
          nextAnthro.weightEstimated = false;
        }
        if (editedFieldsSet.has('weight_kg')) nextAnthro.weightEdited = false;
      }
      if (savedSet.has('skin')) {
        if (editedFieldsSet.has('skin_tone_hex') && (!srvHexRaw || srvHexRaw === draftHex)) {
          nextAppearance.mstLevel = cleanedSpec.appearance.mstLevel;
          nextAppearance.mstUndertone = cleanedSpec.appearance.mstUndertone;
          nextAppearance.skinToneHex = cleanedSpec.appearance.skinToneHex;
        }
        if (editedFieldsSet.has('personal_color') && !srvSeason) {
          nextAppearance.personalColor = cleanedSpec.appearance.personalColor;
        }
        if (hasUnsavedPortraitChange) {
          nextAppearance.facePhotoUrl = cleanedSpec.appearance.facePhotoUrl;
        }
      }

      return sanitizeAvatarSpec({
        ...localSource,
        framePreset,
        archetypePreset,
        dominantHand,
        anthropometrics: nextAnthro,
        appearance: nextAppearance,
      });
    };

    setSavingProfile(true);
    await runProfileStudioSave({
      memberId: expectedOwnerId,
      steps: saveSteps,
      isUiActive,
      commitConfirmed: ({ savedStepKeys, confirmedHandedness, allSucceeded }) => {
        const savedSet = new Set(savedStepKeys);
        if (allSucceeded) {
          const finalSpec = isStandaloneOrDemo
            ? sanitizeAvatarSpec({
                ...cleanedSpec,
                dominantHand: confirmedHandedness ?? cleanedSpec.dominantHand,
              })
            : buildSpecFromSnapshotAndEdited(savedSet, confirmedHandedness, allSucceeded);
          try {
            setAvatarSpec(finalSpec, { throwOnStorageError: !isSiteDemo, persist: !isSiteDemo });
          } catch (storageErr) {
            setAvatarSpec(finalSpec, { persist: false });
            setStoredVtonStylePreference(resolvedStyleToSave);
            throw storageErr;
          }
          setStoredVtonStylePreference(resolvedStyleToSave);
          return;
        }
        const reconciledSpec = isStandaloneOrDemo
          ? (() => {
              const baseAvatarSpec = getAvatarSpecSnapshot().spec;
              return sanitizeAvatarSpec({
                ...baseAvatarSpec,
                framePreset:
                  savedSet.has('body') || savedSet.has('skin')
                    ? cleanedSpec.framePreset
                    : baseAvatarSpec.framePreset,
                archetypePreset: savedSet.has('body')
                  ? cleanedSpec.archetypePreset
                  : baseAvatarSpec.archetypePreset,
                dominantHand:
                  savedSet.has('handedness') && confirmedHandedness
                    ? confirmedHandedness
                    : baseAvatarSpec.dominantHand,
                anthropometrics: savedSet.has('body')
                  ? {
                      ...baseAvatarSpec.anthropometrics,
                      heightCm: cleanedSpec.anthropometrics.heightCm,
                      weightKg: cleanedSpec.anthropometrics.weightKg,
                      shoulderScale: cleanedSpec.anthropometrics.shoulderScale,
                      waistScale: cleanedSpec.anthropometrics.waistScale,
                      hipScale: cleanedSpec.anthropometrics.hipScale,
                    }
                  : baseAvatarSpec.anthropometrics,
                appearance: savedSet.has('skin')
                  ? {
                      ...baseAvatarSpec.appearance,
                      mstLevel: cleanedSpec.appearance.mstLevel,
                      mstUndertone: cleanedSpec.appearance.mstUndertone,
                      skinToneHex: cleanedSpec.appearance.skinToneHex,
                      personalColor: cleanedSpec.appearance.personalColor,
                      facePhotoUrl: cleanedSpec.appearance.facePhotoUrl,
                    }
                  : baseAvatarSpec.appearance,
              });
            })()
          : buildSpecFromSnapshotAndEdited(savedSet, confirmedHandedness, allSucceeded);
        try {
          setAvatarSpec(reconciledSpec, { persist: !isSiteDemo });
          if (savedSet.has('skin')) {
            setStoredVtonStylePreference(resolvedStyleToSave);
          }
        } catch {
          // Ignore local mirror write errors after partial server save
        }
      },
      onUiSuccess: () => {
        triggerHaptic('medium');
        onClose?.();
      },
      onUiError: (err, { savedStepKeys }) => {
        triggerHaptic('warning');
        const getSaveStepLabel = (key) => {
          if (key === 'handedness') return tx(lang, '손잡이 설정', 'handedness');
          if (key === 'skin') return tx(lang, '피부톤', 'skin tone');
          if (key === 'body') return tx(lang, '체형', 'body profile');
          return '';
        };
        const rawMessage = err instanceof Error ? err.message : '';
        const localized = rawMessage
          ? err && typeof err === 'object' && 'isBackendUnavailable' in err && err.isBackendUnavailable
            ? tx(
                lang,
                '인터넷에 연결된 뒤에 계정에 저장할 수 있어요.',
                'You need to be online to save to your account.'
              )
            : localizeApiMessage(rawMessage, lang)
          : '';
        if (savedStepKeys.length > 0) {
          const savedLabels = savedStepKeys.map(getSaveStepLabel).filter(Boolean).join(', ');
          const unsavedLabels = saveSteps
            .filter((step) => !savedStepKeys.includes(step.key))
            .map((step) => getSaveStepLabel(step.key))
            .filter(Boolean)
            .join(', ');
          const partialSummary = unsavedLabels
            ? tx(
                lang,
                `${savedLabels}은 저장됐지만 ${unsavedLabels}은 계정에 저장하지 못했어요. 다시 시도해 주세요.`,
                `Saved: ${savedLabels}. Not saved to your account: ${unsavedLabels}. Please try again.`
              )
            : tx(
                lang,
                `${savedLabels}은 저장됐지만 나머지 설정은 계정에 저장하지 못했어요. 다시 시도해 주세요.`,
                `Saved: ${savedLabels}. The remaining settings could not be saved to your account. Please try again.`
              );
          setProfileErrorModal({
            title: tx(lang, '일부 설정만 저장됐어요', 'Only Part of Your Settings Was Saved'),
            message: localized ? `${partialSummary} (${localized})` : partialSummary,
            code: 'save_error',
          });
        } else {
          setProfileErrorModal({
            title: tx(lang, '프로필 설정 저장 실패', 'Failed to Save Profile Settings'),
            message:
              localized ||
              tx(
                lang,
                '프로필 설정을 저장하는 중 오류가 발생했습니다. 네트워크 또는 저장소 상태를 확인한 뒤 다시 시도해 주세요.',
                'An error occurred while saving your profile settings. Please check your connection or storage and try again.'
              ),
            code: 'save_error',
          });
        }
      },
      onUiFinally: () => {
        activeSaveIdRef.current = 0;
        setSavingProfile(false);
      },
    });
  };

  const activeSeasonMeta = SEASON_BEST_SWATCHES[draftSeason] || SEASON_BEST_SWATCHES.autumn_warm;
  const localizedSeasonLabel =
    lang === 'en' ? activeSeasonMeta.labelEn : activeSeasonMeta.labelKo;
  const humanToneLabel = formatHumanToneLabel(draftMstLevel, draftMstUndertone, lang);
  const unifiedToneBadgeText = `${humanToneLabel} · ${localizedSeasonLabel}`;
  const bestPaletteSwatches = useMemo(
    () => (SEASON_BEST_SWATCHES[draftSeason]?.colors || activeSeasonMeta.colors).slice(0, 5),
    [draftSeason, activeSeasonMeta.colors]
  );
  const localizedSubType =
    lang === 'en'
      ? translateSubTypeLabel(draftSubType, draftSeason)
      : draftSubType;

  const activeAngleMeta =
    ISO_VIEW_ANGLE_OPTIONS.find((item) => item.angleDeg === previewAngleDeg) ||
    ISO_VIEW_ANGLE_OPTIONS[0];
  const localizedAngleLabel =
    lang === 'en' ? activeAngleMeta.labelEn : activeAngleMeta.labelKo;

  const previewSkinProfile = useMemo(
    () => ({
      skinToneHex: draftHex,
      personalColor: draftSeason,
      mstLevel: draftMstLevel,
      mstUndertone: draftMstUndertone,
      mstCode: resolvedMstSwatch.code,
      portraitDataUrl: draftFacePhotoUrl,
    }),
    [
      draftHex,
      draftSeason,
      draftMstLevel,
      draftMstUndertone,
      draftFacePhotoUrl,
      resolvedMstSwatch.code,
    ]
  );

  // Derived labels for Tab 2 & Tab 3 compact summaries
  const activeHairLabel = findOptionLabel(
    HAIR_STYLE_OPTIONS,
    draftSpec.appearance.hairStyle,
    lang,
    false
  );
  const activeFacialHairLabel = findOptionLabel(
    FACIAL_HAIR_OPTIONS,
    draftSpec.appearance.facialHair,
    lang,
    true
  );
  const activeHeadShapeLabel = findOptionLabel(
    HEAD_SHAPE_OPTIONS,
    draftSpec.appearance.headShape,
    lang,
    true
  );
  const activeEyeShapeLabel = findOptionLabel(
    EYE_SHAPE_OPTIONS,
    draftSpec.appearance.eyeShape,
    lang,
    true
  );
  const activeHairColorSwatch = HAIR_COLOR_SWATCHES.find(
    (sw) => sw.hex.toUpperCase() === draftSpec.appearance.hairColorHex.toUpperCase()
  );
  const activeHairColorLabel = activeHairColorSwatch
    ? lang === 'en'
      ? activeHairColorSwatch.labelEn
      : activeHairColorSwatch.labelKo
    : draftSpec.appearance.hairColorHex;

  const activeFrameMeta =
    AVATAR_FRAME_OPTIONS.find((item) => item.key === draftSpec.framePreset) ||
    AVATAR_FRAME_OPTIONS[2];
  const activeArchetypeMeta =
    AVATAR_ARCHETYPE_OPTIONS.find((item) => item.key === draftSpec.archetypePreset) ||
    AVATAR_ARCHETYPE_OPTIONS[4];
  const activeChestFormLabel = findOptionLabel(
    CHEST_FORM_OPTIONS,
    draftSpec.anthropometrics.chestForm,
    lang,
    true
  );

  const primaryCtaConfig =
    activeTab === 'body'
      ? {
          id: 'apply-body-spec-btn',
          label: tx(lang, '체형 적용', 'Apply Body Profile'),
          source: 'body',
        }
      : activeTab === 'hair'
        ? {
            id: CARBON_DOM_CONTRACT.skinToneApplyBtnId,
            label: tx(lang, '헤어 · 얼굴형 적용', 'Apply Hair & Face'),
            source: 'skin',
          }
        : {
            id: CARBON_DOM_CONTRACT.skinToneApplyBtnId,
            label: tx(lang, '피부톤 적용', 'Apply Skin Tone'),
            source: 'skin',
          };

  const handleSheetClose = () => {
    if (profileErrorModal) {
      handleDismissProfileErrorModal();
      return;
    }
    if (photoGuideModalOpen) {
      handleDismissPhotoGuideModal();
      return;
    }
    onClose?.();
  };

  const headerBackAction = (
    <button
      type="button"
      className="atelier-header-back-btn"
      onClick={() => {
        triggerHaptic('selection');
        handleSheetClose();
      }}
      aria-label={tx(lang, '닫기', 'Close')}
      title={tx(lang, '닫기', 'Close')}
    >
      <ChevronLeft size={22} strokeWidth={2} aria-hidden="true" />
    </button>
  );

  const applyFooter = (
    <button
      id={primaryCtaConfig.id}
      type="button"
      className="hig-primary-cta-btn"
      disabled={savingProfile}
      onClick={() => commitAvatarStudioChanges(primaryCtaConfig.source)}
    >
      {savingProfile ? (
        <Loader2 size={17} className="skin-spin-icon" aria-hidden="true" />
      ) : (
        <Check size={17} aria-hidden="true" />
      )}
      <span>{primaryCtaConfig.label}</span>
    </button>
  );

  return (
    <ResponsiveSheetModal
      id="profile-studio-sheet"
      open={open}
      onClose={handleSheetClose}
      lang={lang}
      title={tx(lang, '프로필 · 피부톤 & 체형', 'Profile · Skin Tone & Body')}
      actions={headerBackAction}
      maxWidth={580}
      footer={applyFooter}
    >
      <div
        ref={modalBodyRef}
        className="skin-modal-body"
        data-active-tab={activeTab}
        data-profile-theme={resolvedTheme}
      >
        {/* Apple HIG 3-Way Profile Settings Tabs */}
        <div className="profile-modal-tabs-sticky">
          <div
            className="profile-modal-tabs"
            role="tablist"
            aria-label={tx(lang, '프로필 설정 탭', 'Profile Settings Tabs')}
          >
            <button
              id="profile-tab-skin"
              type="button"
              role="tab"
              aria-selected={activeTab === 'skin'}
              className={`profile-modal-tab-btn ${activeTab === 'skin' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setActiveTab('skin');
              }}
            >
              <Palette size={14} aria-hidden="true" />
              <span>{tx(lang, '사진 · 피부톤', 'Photo & Skin')}</span>
            </button>
            <button
              id="profile-tab-hair"
              type="button"
              role="tab"
              aria-selected={activeTab === 'hair'}
              className={`profile-modal-tab-btn ${activeTab === 'hair' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setMetricsOpen(false);
                setActiveTab('hair');
              }}
            >
              <UserRound size={14} aria-hidden="true" />
              <span>{tx(lang, '헤어 · 얼굴형', 'Hair & Face')}</span>
            </button>
            <button
              id="profile-tab-body"
              type="button"
              role="tab"
              aria-selected={activeTab === 'body'}
              className={`profile-modal-tab-btn ${activeTab === 'body' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setMetricsOpen(false);
                setActiveTab('body');
              }}
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>{tx(lang, '체형 설정', 'Body Profile')}</span>
            </button>
          </div>
        </div>

        {/* Unified AI Fitting Model Style & Gemini API Key Settings Card */}
        <section
          className="profile-ai-settings-card"
          data-profile-vton-style-section="true"
          aria-label={tx(lang, 'AI 모델 피팅 설정', 'AI Model Fitting Settings')}
        >
          <div className="profile-ai-style-block">
            <div className="profile-ai-row-head">
              <span className="profile-ai-row-title">
                {tx(lang, 'AI 피팅 모델', 'AI Fitting Model')}
              </span>
              <div className="profile-ai-head-actions">
                <span className="profile-ai-status-chip">
                  {hasOwnFacePhoto
                    ? tx(lang, '사진 등록됨', 'Photo Registered')
                    : isSamplePreviewOnly && isFacePhotoActive
                      ? tx(lang, '샘플 미리보기 · 저장 안 됨', 'Sample Preview · Not Stored')
                      : tx(lang, '사진 미등록 · 기본', 'No Photo · Default')}
                </span>
                <button
                  type="button"
                  data-profile-change-photo-btn="true"
                  className="profile-ai-photo-action-btn"
                  onClick={() => {
                    setErrorMsg('');
                    setActiveTab('skin');
                    handleOpenGallery();
                    if (typeof window !== 'undefined') {
                      window.requestAnimationFrame(() => {
                        faceHeroSectionRef.current?.scrollIntoView?.({
                          behavior: 'smooth',
                          block: 'start',
                        });
                      });
                    }
                  }}
                >
                  <Camera size={12} strokeWidth={2.2} aria-hidden="true" />
                  <span>
                    {hasOwnFacePhoto
                      ? tx(lang, '사진 변경', 'Change Photo')
                      : tx(lang, '사진 등록', 'Add Photo')}
                  </span>
                </button>
              </div>
            </div>

            <div
              className="profile-vton-style-segmented"
              data-profile-style-segmented="true"
              role="group"
              aria-label={tx(lang, 'AI 피팅 모델 방식 선택', 'Select AI Fitting Model Style')}
            >
              <button
                type="button"
                data-vton-style-toggle="stylized_isometric"
                aria-pressed={effectiveDraftVtonStyle === 'stylized_isometric'}
                className={`profile-vton-style-btn ${
                  effectiveDraftVtonStyle === 'stylized_isometric' ? 'is-active' : ''
                }`}
                onClick={() => handleSelectVtonStyle('stylized_isometric')}
              >
                {effectiveDraftVtonStyle === 'stylized_isometric' && (
                  <Check size={13} strokeWidth={2.8} aria-hidden="true" />
                )}
                <span>{tx(lang, '캐릭터 시뮬레이션', 'Character Simulation')}</span>
              </button>
              <button
                type="button"
                data-vton-style-toggle="photorealistic"
                aria-pressed={effectiveDraftVtonStyle === 'photorealistic'}
                className={`profile-vton-style-btn ${
                  effectiveDraftVtonStyle === 'photorealistic' ? 'is-active' : ''
                }`}
                onClick={() => handleSelectVtonStyle('photorealistic')}
              >
                {effectiveDraftVtonStyle === 'photorealistic' && (
                  <Check size={13} strokeWidth={2.8} aria-hidden="true" />
                )}
                <span>{tx(lang, '실사 모델', 'Photorealistic Model')}</span>
              </button>
            </div>

            <p className="profile-ai-style-hint">
              {effectiveDraftVtonStyle === 'photorealistic'
                ? tx(
                    lang,
                    '등록된 사진의 이목구비와 헤어를 반영한 실사 피팅을 생성합니다.',
                    'Generates photorealistic try-ons reflecting the registered portrait photo.'
                  )
                : tx(
                    lang,
                    '체형과 피부톤 스펙을 반영한 캐릭터 시뮬레이션으로 자연스럽게 피팅합니다.',
                    'Fits outfits on a character simulation tailored to your body & skin tone.'
                  )}
            </p>
          </div>

          <div
            className="profile-ai-style-block"
            data-profile-gender-section="true"
            style={{
              marginTop: 12,
              paddingTop: 12,
              borderTop: '1px solid var(--border-subtle, rgba(140, 140, 148, 0.22))',
            }}
          >
            <div className="profile-ai-row-head">
              <span className="profile-ai-row-title">
                {tx(lang, '모델 성별 (피팅 테스트)', 'Model Gender (Fitting Test)')}
              </span>
              <span className="profile-ai-status-chip">
                {fallbackGender === 'female'
                  ? tx(lang, '여성 체형 · 원피스/언더웨어 시뮬레이션', 'Female · Dress & Innerwear Sim')
                  : fallbackGender === 'male'
                    ? tx(lang, '남성 체형 · 새깅 핏/언더웨어 시뮬레이션', 'Male · Sagging Fit & Innerwear Sim')
                    : tx(lang, '성별 미선택 · 중성 프레임', 'Not Set · Neutral Frame')}
              </span>
            </div>

            <div
              className="profile-vton-style-segmented"
              data-profile-gender-segmented="true"
              role="group"
              aria-label={tx(lang, '모델 성별 선택', 'Select Model Gender')}
            >
              <button
                type="button"
                data-profile-gender-toggle="male"
                aria-pressed={fallbackGender === 'male'}
                disabled={Boolean(user?.genderLocked)}
                className={`profile-vton-style-btn ${
                  fallbackGender === 'male' ? 'is-active' : ''
                }`}
                onClick={() => {
                  if (user?.genderLocked) return;
                  triggerHaptic('selection');
                  if (fallbackGender !== 'male' || draftSpec.framePreset !== 'masculine') {
                    markFieldsEdited(['gender']);
                  }
                  setDraftSpec((prev) =>
                    sanitizeAvatarSpec({
                      ...prev,
                      framePreset: 'masculine',
                      anthropometrics: {
                        ...prev.anthropometrics,
                        chestForm: 'pectoral',
                      },
                    })
                  );
                }}
              >
                {fallbackGender === 'male' && (
                  <Check size={13} strokeWidth={2.8} aria-hidden="true" />
                )}
                <span>{tx(lang, '남성', 'Male')}</span>
              </button>
              <button
                type="button"
                data-profile-gender-toggle="female"
                aria-pressed={fallbackGender === 'female'}
                disabled={Boolean(user?.genderLocked)}
                className={`profile-vton-style-btn ${
                  fallbackGender === 'female' ? 'is-active' : ''
                }`}
                onClick={() => {
                  if (user?.genderLocked) return;
                  triggerHaptic('selection');
                  if (fallbackGender !== 'female' || draftSpec.framePreset !== 'feminine') {
                    markFieldsEdited(['gender']);
                  }
                  setDraftSpec((prev) =>
                    sanitizeAvatarSpec({
                      ...prev,
                      framePreset: 'feminine',
                      anthropometrics: {
                        ...prev.anthropometrics,
                        chestForm: 'contoured',
                      },
                    })
                  );
                }}
              >
                {fallbackGender === 'female' && (
                  <Check size={13} strokeWidth={2.8} aria-hidden="true" />
                )}
                <span>{tx(lang, '여성', 'Female')}</span>
              </button>
            </div>

            <p className="profile-ai-style-hint">
              {user?.genderLocked
                ? tx(
                    lang,
                    '초기 온보딩에서 확정한 성별은 변경할 수 없습니다. 체형 세부 비율과 피부톤은 언제든 수정할 수 있습니다.',
                    'Gender is locked once confirmed during onboarding. Body proportions and skin tone remain editable anytime.'
                  )
                : tx(
                    lang,
                    '남성·여성 모델을 전환해 새깅 팬츠 핏과 얇은 원피스 속옷 비침·라인(VPL) 시뮬레이션을 모두 테스트할 수 있습니다.',
                    'Switch between Male & Female models to test sagging pants fit and sheer dress underwear show-through / VPL simulation.'
                  )}
            </p>
          </div>

          <div
            className="profile-ai-style-block profile-density-block"
            data-profile-styling-density="true"
          >
            <div className="profile-ai-row-head">
              <span className="profile-ai-row-title">
                {tx(lang, '기본 착장 밀도 성향', 'Default Styling Density')}
              </span>
              <span className="profile-ai-status-chip">
                {tx(lang, '스튜디오 코디 자동 반영', 'Synced with Studio')}
              </span>
            </div>

            <div
              className="profile-vton-style-segmented profile-vton-style-segmented--3"
              role="group"
              aria-label={tx(lang, '착장 밀도 선택', 'Select styling density')}
            >
              {STYLING_DENSITY_OPTIONS.map((opt) => {
                const active = draftStylingPref.density === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateDraftStylingPref({ density: opt.key })}
                    className={`profile-vton-style-btn ${active ? 'is-active' : ''}`}
                  >
                    {active && <Check size={13} strokeWidth={2.8} aria-hidden="true" />}
                    <span>{tx(lang, opt.labelKo, opt.labelEn)}</span>
                  </button>
                );
              })}
            </div>

            <div className="profile-density-toggle-row">
              <button
                type="button"
                aria-pressed={draftStylingPref.includeBag}
                onClick={() =>
                  updateDraftStylingPref({ includeBag: !draftStylingPref.includeBag })
                }
                className={`profile-density-toggle-btn ${
                  draftStylingPref.includeBag ? 'is-active' : ''
                }`}
              >
                {draftStylingPref.includeBag && (
                  <Check size={13} strokeWidth={2.8} aria-hidden="true" />
                )}
                <span>{tx(lang, '가방 포함', 'Include Bag')}</span>
              </button>
              <button
                type="button"
                aria-pressed={draftStylingPref.includeAccessory}
                onClick={() =>
                  updateDraftStylingPref({
                    includeAccessory: !draftStylingPref.includeAccessory,
                  })
                }
                className={`profile-density-toggle-btn ${
                  draftStylingPref.includeAccessory ? 'is-active' : ''
                }`}
              >
                {draftStylingPref.includeAccessory && (
                  <Check size={13} strokeWidth={2.8} aria-hidden="true" />
                )}
                <span>{tx(lang, '액세서리 포함', 'Include Accessories')}</span>
              </button>
            </div>
          </div>
        </section>

        <input
          ref={galleryInputRef}
          id="skin-portrait-file-input"
          type="file"
          accept="image/*"
          className="sr-only-input"
          onChange={handleFileChange}
        />
        <input
          ref={cameraInputRef}
          id="skin-portrait-camera-input"
          type="file"
          accept="image/*"
          capture="user"
          className="sr-only-input"
          onChange={handleFileChange}
        />

        {/* TAB 1: Unified Editorial Photo Analysis Hero + 3 White-Track Sliders + Monk 1-10 Spectrum */}
        {activeTab === 'skin' && (
          <>
            <section
              ref={faceHeroSectionRef}
              className={`atelier-face-hero-section ${
                pendingPhotoForRealism ? 'is-photo-guide-highlighted' : ''
              }`}
              data-face-analysis-state={
                !analyzing && !errorMsg && !hasPhotoForEmptyCheck ? 'empty' : undefined
              }
            >
              {pendingPhotoForRealism && !hasOwnFacePhoto && (
                <div
                  className="profile-photo-guide-inline-banner"
                  data-photo-guide-inline-banner="true"
                  role="status"
                >
                  <Camera size={14} aria-hidden="true" />
                  <span>
                    {tx(
                      lang,
                      '아래 업로드 또는 촬영 버튼으로 사진을 등록하면 실사 모델로 자동 연결됩니다.',
                      'Upload or take a photo below to automatically enable Photorealistic Model.'
                    )}
                  </span>
                </div>
              )}
              {!pendingPhotoForRealism &&
                !analyzing &&
                !errorMsg &&
                isReturningAccountWithoutLocalFace({
                  user,
                  hasLocalFacePhoto: Boolean(hasPhotoForEmptyCheck),
                  hasMemorizedFaceMeta: Boolean(memorizedAt),
                }) && (
                  <div
                    className="dfp-inline-card"
                    data-device-face-privacy-notice="true"
                    role="status"
                  >
                    <ShieldCheck size={16} className="dfp-inline-icon" aria-hidden="true" />
                    <div className="dfp-inline-copy">
                      <strong>
                        {tx(
                          lang,
                          '새 기기에서는 얼굴 사진을 한 번만 다시 등록해 주세요',
                          'Add your face photo once on this device'
                        )}
                      </strong>
                      <p>
                        {tx(
                          lang,
                          '개인정보 보호를 위해 얼굴 사진은 서버에 저장하지 않고 기기 안에만 보관해요. 등록하신 옷장과 피부톤, 체형 정보는 그대로 유지됩니다.',
                          'For your privacy, face photos stay only on your device and are never saved on our servers. Your wardrobe, skin tone, and body profile remain synced.'
                        )}
                      </p>
                    </div>
                  </div>
                )}
              <div className="atelier-section-head">
                <div className="atelier-section-title-group">
                  <span className="atelier-section-title">
                    {tx(lang, '얼굴 사진 분석', 'Face Photo Analysis')}
                  </span>
                  <button
                    type="button"
                    data-skin-metrics-toggle="true"
                    aria-expanded={metricsOpen}
                    aria-label={tx(lang, '피부톤 상세 수치', 'Color Metrics')}
                    title={tx(lang, '상세 수치 보기', 'View Color Metrics')}
                    className={`atelier-info-qmark skin-metrics-info-btn ${
                      metricsOpen ? 'is-active' : ''
                    }`}
                    onClick={() => {
                      triggerHaptic('selection');
                      setMetricsOpen((prev) => !prev);
                    }}
                  >
                    ?
                  </button>
                </div>

                <div className="skin-head-right-actions">
                  {analyzing && (
                    <span className="skin-analyzing-tag">
                      {tx(lang, '얼굴 인식 중...', 'Detecting face...')}
                    </span>
                  )}
                  <button
                    type="button"
                    data-sample-toggle="true"
                    aria-expanded={sampleRailOpen}
                    className="skin-sample-toggle-link"
                    onClick={() => {
                      triggerHaptic('selection');
                      setSampleRailOpen((prev) => !prev);
                    }}
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    <span>{tx(lang, '샘플 체험', 'Try Sample')}</span>
                  </button>
                </div>

                {metricsOpen && (
                  <div
                    className="skin-lab-metrics skin-metrics-popover tabular-nums"
                    data-skin-metrics-popover="true"
                    role="region"
                    aria-label={tx(lang, '피부톤 상세 측정 수치', 'Detailed Skin Tone Metrics')}
                  >
                    <span>
                      {tx(lang, '추출 색상', 'Color')}{' '}
                      <strong>{draftHex.toUpperCase()}</strong>
                    </span>
                    <span>{resolvedMstSwatch.code}</span>
                    {analysisResult ? (
                      <>
                        <span>
                          L* {analysisResult.lab.L.toFixed(1)} · a*{' '}
                          {analysisResult.lab.a.toFixed(1)} · b*{' '}
                          {analysisResult.lab.b.toFixed(1)}
                        </span>
                        <span>
                          ITA° {analysisResult.lab.itaDeg.toFixed(1)}° ·{' '}
                          {tx(lang, '신뢰도', 'Confidence')} {analysisResult.confidence}%
                        </span>
                      </>
                    ) : (
                      <span>
                        {tx(
                          lang,
                          'D65 자연광 보정 기반 피부톤 수치',
                          'D65-calibrated skin tone metrics'
                        )}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="atelier-face-hero-grid">
                {/* Left Column: Square Rounded Portrait Container + AvatarSpec Card + Pin Frame + SVG Landmark Mesh */}
                <div className="atelier-face-hero-left">
                  <div
                    className={`skin-modal-character-stage is-hero-portrait-stage ${
                      hasHeroStagePhoto ? 'has-portrait-photo' : 'is-idle-portrait'
                    }`}
                  >
                    <Character25DMannequin
                      avatarSpec={draftSpec}
                      viewAngleDeg={previewAngleDeg}
                      skinToneHex={draftHex}
                      personalColor={draftSeason}
                      skinProfile={previewSkinProfile}
                      bodySpec={liveLegacyBodySpec}
                      personReferenceUrl={draftFacePhotoUrl}
                      theme={resolvedTheme}
                      lang={lang}
                      compact
                    />

                    {analysisResult?.previewDataUrl && !errorMsg && (
                      <div
                        className="skin-portrait-pin-frame is-clickable"
                        data-detector-engine={analysisResult.detectorEngine || ''}
                        onClick={handlePreviewTapFocus}
                        title={tx(
                          lang,
                          '얼굴 영역을 탭하여 피부톤을 다시 추출할 수 있습니다',
                          'Tap the face area to resample skin tone'
                        )}
                      >
                        <img
                          src={analysisResult.previewDataUrl}
                          alt={tx(lang, '얼굴 피부톤 샘플링 프리뷰', 'Face skin sampling preview')}
                          className="skin-portrait-pin-img"
                        />
                        {analysisResult.faceBoxPreview && (
                          <div
                            className="skin-face-box-guide"
                            aria-hidden="true"
                            style={{
                              left: `${analysisResult.faceBoxPreview.x * 100}%`,
                              top: `${analysisResult.faceBoxPreview.y * 100}%`,
                              width: `${(analysisResult.faceBoxPreview.w ?? analysisResult.faceBoxPreview.width ?? 0) * 100}%`,
                              height: `${(analysisResult.faceBoxPreview.h ?? analysisResult.faceBoxPreview.height ?? 0) * 100}%`,
                            }}
                          />
                        )}
                        {analysisResult.pins.map((pin) => (
                          <span
                            key={pin.id}
                            data-skin-pin-id={pin.id}
                            className="skin-sample-pin"
                            title={`${lang === 'en' ? pin.labelEn : pin.labelKo}: ${pin.hex}`}
                            style={{
                              left: `${pin.x * 100}%`,
                              top: `${pin.y * 100}%`,
                              backgroundColor: pin.hex,
                            }}
                          />
                        ))}
                        <span
                          className={`skin-face-detected-badge ${
                            analysisResult.faceDetected ? '' : 'is-fallback'
                          }`}
                        >
                          {analysisResult.faceDetected
                            ? tx(lang, '얼굴 인식됨', 'Face Detected')
                            : tx(lang, '직접 지정 가능', 'Tap Face')}
                        </span>
                      </div>
                    )}

                    <FaceLandmarkMeshOverlay
                      faceBox={analysisResult?.faceBoxPreview ?? null}
                      hasPhoto={hasHeroStagePhoto}
                    />
                  </div>

                  <div className="atelier-portrait-quick-actions">
                    <button
                      type="button"
                      className="atelier-compact-action-btn"
                      onClick={handleOpenGallery}
                      disabled={analyzing}
                    >
                      <Upload size={14} aria-hidden="true" />
                      <span>{tx(lang, '업로드', 'Upload')}</span>
                    </button>
                    <button
                      type="button"
                      className="atelier-compact-action-btn"
                      onClick={handleOpenCamera}
                      disabled={analyzing}
                    >
                      <Camera size={14} aria-hidden="true" />
                      <span>{tx(lang, '촬영', 'Camera')}</span>
                    </button>
                  </div>
                </div>

                {/* Right Column: Separate Monospace MST Code, Human-Friendly Unified Badge, Subtype & 5-Chip Palette */}
                <div className="atelier-face-hero-right">
                  <span
                    className="atelier-mst-code-mono tabular-nums"
                    data-mst-code-badge={resolvedMstSwatch.code}
                  >
                    {resolvedMstSwatch.code}
                  </span>

                  <div className="skin-unified-result-row">
                    <span
                      className="skin-tone-result-swatch"
                      style={{ backgroundColor: draftHex }}
                      aria-hidden="true"
                    />
                    <strong
                      className="atelier-diagnosis-headline skin-unified-tone-pill"
                      data-unified-tone-badge="true"
                      data-mst-code={resolvedMstSwatch.code}
                    >
                      {unifiedToneBadgeText}
                    </strong>
                  </div>

                  <span className="atelier-subtype-hex-sub tabular-nums">
                    {localizedSubType} ({draftHex.toUpperCase()})
                  </span>

                  <div className="atelier-palette-block">
                    <span className="atelier-palette-heading">
                      {tx(lang, '베스트 매칭 팔레트', 'Best Matching Palette')}
                    </span>
                    <div
                      className="atelier-best-palette-strip"
                      role="group"
                      aria-label={tx(lang, '베스트 매칭 팔레트', 'Best Matching Palette')}
                    >
                      {bestPaletteSwatches.map((sw, idx) => (
                        <span
                          key={sw.hex}
                          className={`atelier-palette-chip ${idx === 0 ? 'is-primary' : ''}`}
                          style={{ backgroundColor: sw.hex }}
                          title={lang === 'en' ? sw.nameEn : sw.name}
                          aria-label={lang === 'en' ? sw.nameEn : sw.name}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div
                className="dfp-inline-card"
                data-face-privacy-disclosure="true"
                role="note"
                aria-label={tx(lang, '얼굴 사진 개인정보 안내', 'Face photo privacy notice')}
              >
                <ShieldCheck size={15} className="dfp-inline-icon" aria-hidden="true" />
                <div className="dfp-inline-copy">
                  <p>
                    {tx(
                      lang,
                      '피부톤 분석은 기기 안에서만 처리돼요. 온보딩 성별·연령대·키·몸무게·체지방률·체형 추정이나 실사 가상 피팅에 동의한 경우에만 일시적으로 전송되고 서버에는 저장되지 않으며, 언제든 바로 지울 수 있어요.',
                      'Skin-tone analysis stays on your device. Your photo is sent transiently only when you agree to onboarding height, weight and body estimation or realistic try-on, is never stored on our servers, and can be cleared anytime.'
                    )}
                  </p>
                </div>
              </div>

              {/* Collapsible Sample Portrait Rail (Zero WASM pure_ts_integral presets) */}
              {sampleRailOpen && (
                <div className="skin-sample-test-rail">
                  {SAMPLE_PORTRAIT_BUTTONS.map((btn) => (
                    <button
                      key={btn.key}
                      type="button"
                      data-sample-portrait={btn.key}
                      className="skin-sample-chip"
                      onClick={() => handleSelectSamplePortrait(btn.key)}
                    >
                      <Sparkles size={12} aria-hidden="true" />
                      <span>{lang === 'en' ? btn.en : btn.ko}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Exception State 1: Loading */}
              {analyzing && (
                <div
                  className="skin-analysis-state-card is-loading"
                  data-face-analysis-state="loading"
                  role="status"
                  aria-live="polite"
                >
                  <div className="skin-loading-row">
                    <Loader2 size={18} className="skin-spin-icon" aria-hidden="true" />
                    <div className="skin-state-copy">
                      <strong>
                        {tx(
                          lang,
                          '얼굴 인식 및 피부톤을 추출하고 있습니다...',
                          'Detecting face and extracting skin tone...'
                        )}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              {/* Exception State 2: Hard Error & Recovery */}
              {!analyzing && errorMsg && (
                <div
                  className="skin-analysis-state-card is-error"
                  data-face-analysis-state="error"
                  role="alert"
                >
                  <div className="skin-state-header">
                    <AlertTriangle size={18} className="skin-state-icon-danger" aria-hidden="true" />
                    <div className="skin-state-copy">
                      <strong>
                        {tx(
                          lang,
                          '사진에서 피부톤을 분석하지 못했어요',
                          'Unable to complete face skin analysis'
                        )}
                      </strong>
                      <p className="skin-error-desc">{errorMsg}</p>
                    </div>
                  </div>
                  <div className="skin-recovery-actions">
                    <button
                      type="button"
                      className="hig-secondary-btn skin-recovery-btn"
                      onClick={handleOpenGallery}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      <span>{tx(lang, '다른 사진 다시 선택', 'Choose Another Photo')}</span>
                    </button>
                    <button
                      type="button"
                      className="hig-secondary-btn skin-recovery-btn"
                      onClick={handleJumpToManualSkinTone}
                    >
                      <Palette size={14} aria-hidden="true" />
                      <span>{tx(lang, '수동 피부톤 선택으로 이동', 'Select Skin Tone Manually')}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Soft Face-Not-Detected / Multi-Face / Poor Quality Guidance Card */}
              {(showFaceNotDetectedWarning || showFaceQualityGuide) && faceQualityReport && (
                <div
                  className={`skin-analysis-state-card ${
                    faceQualityReport.level === 'poor' ? 'is-warning' : 'is-caution'
                  } face-quality-guide-card`}
                  data-face-quality-guide="true"
                  data-face-quality-issue={faceQualityReport.primaryIssue}
                  data-face-analysis-state={showFaceNotDetectedWarning ? 'error' : 'warning'}
                  role="status"
                >
                  <div className="skin-state-header">
                    <AlertCircle size={18} className="skin-state-icon-warning" aria-hidden="true" />
                    <div className="skin-state-copy">
                      <strong>{faceQualityReport.headline}</strong>
                      <p className="skin-error-desc">{faceQualityReport.description}</p>
                    </div>
                  </div>
                  <ul className="face-quality-checklist">
                    {faceQualityReport.checklist.map((tip) => (
                      <li key={tip}>{tip}</li>
                    ))}
                  </ul>
                  <div className="face-quality-actions">
                    {canOpenFaceCorrection && (
                      <button
                        type="button"
                        data-open-face-correction-guide-btn="true"
                        className="face-quality-primary-btn"
                        onClick={handleOpenFaceCorrection}
                      >
                        <Crosshair size={14} aria-hidden="true" />
                        <span>{tx(lang, '내 얼굴 선택·교정', 'Select My Face')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="face-quality-secondary-btn"
                      onClick={handleOpenGallery}
                    >
                      <Upload size={14} aria-hidden="true" />
                      <span>{tx(lang, '다른 사진 업로드', 'Upload Another')}</span>
                    </button>
                    <button
                      type="button"
                      className="face-quality-secondary-btn"
                      onClick={handleOpenCamera}
                    >
                      <Camera size={14} aria-hidden="true" />
                      <span>{tx(lang, '정면 다시 촬영', 'Retake Photo')}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Loaded Portrait Banner (Active Toggle, Face Correction Tool & Memorized Badge) */}
              {!errorMsg && hasPhotoForEmptyCheck && (
                <div
                  className="avatar-face-photo-row"
                  data-user-face-active={hasOwnFacePhoto ? 'true' : 'false'}
                >
                  <div className="avatar-face-photo-info">
                    {effectiveFaceThumb ? (
                      <img
                        src={effectiveFaceThumb}
                        alt={
                          isSamplePreviewOnly
                            ? tx(lang, '샘플 얼굴 미리보기', 'Sample face preview')
                            : tx(lang, '내 얼굴 레퍼런스', 'My face reference')
                        }
                        className="avatar-face-photo-thumb"
                      />
                    ) : (
                      <span className="avatar-face-photo-placeholder" aria-hidden="true">
                        <User size={15} />
                      </span>
                    )}
                    <div className="avatar-face-photo-text">
                      <div className="avatar-face-photo-title-line">
                        <strong>
                          {isSamplePreviewOnly
                            ? isFacePhotoActive
                              ? tx(lang, '샘플 사진으로 미리 보는 중', 'Previewing With Sample Photo')
                              : tx(
                                  lang,
                                  '샘플 사진 분석 완료 (일러스트 모드)',
                                  'Sample Analyzed (Stylized Mode)'
                                )
                            : isFacePhotoActive
                              ? tx(lang, '내 얼굴 사진 반영 중', 'My Face Photo Active')
                              : tx(
                                  lang,
                                  '얼굴 사진 분석 완료 (일러스트 모드)',
                                  'Portrait Analyzed (Stylized Mode)'
                                )}
                        </strong>
                        {isShownFaceMemorized && (
                          <span
                            className="face-memorized-pill"
                            data-face-memorized-badge="true"
                          >
                            <BookmarkCheck size={11} aria-hidden="true" />
                            <span>{tx(lang, '얼굴 기억됨', 'Memorized')}</span>
                          </span>
                        )}
                      </div>
                      <small>
                        {isSamplePreviewOnly
                          ? isFacePhotoActive
                            ? tx(
                                lang,
                                '샘플 이미지를 사용 중이며 아무것도 저장되지 않아요',
                                'Using a sample picture and nothing is stored'
                              )
                            : tx(
                                lang,
                                '피부톤만 추출됐으며 샘플 사진은 저장되지 않아요',
                                'Extracted tone only; the sample picture is not stored'
                              )
                          : isShownFaceNotKept
                          ? tx(
                              lang,
                              '이 사진은 기기에 기억되지 않았어요. 새로고침하면 사라지거나 다른 사진으로 바뀔 수 있어요',
                              'This photo is not memorized on this device. A refresh may remove it or show another photo'
                            )
                          : isFacePhotoActive
                          ? manualFaceBox || analysisResult?.manualFaceBoxUsed
                            ? tx(
                                lang,
                                '교정한 내 얼굴만 이 기기에 보관돼요 (서버 DB 미저장)',
                                'Your isolated face stays on this device only (never saved in server DB)'
                              )
                            : tx(
                                lang,
                                '이 기기에만 보관되며 새로고침 후에도 유지돼요 (서버 DB 미저장)',
                                'Saved on this device only and kept after refresh (never saved in server DB)'
                              )
                          : tx(
                              lang,
                              '피부톤만 추출되었으며 아바타는 일러스트로 표시됩니다',
                              'Extracted tone applied; avatar uses stylized features'
                            )}
                      </small>
                    </div>
                  </div>
                  <div className="avatar-face-photo-actions">
                    {canOpenFaceCorrection && (
                      <button
                        type="button"
                        data-open-face-correction-btn="true"
                        className="avatar-switch-btn is-subtle"
                        onClick={handleOpenFaceCorrection}
                      >
                        {tx(lang, '얼굴 교정', 'Fix Face')}
                      </button>
                    )}
                    <button
                      type="button"
                      data-reset-face-photo-btn="true"
                      className="avatar-switch-btn is-subtle"
                      aria-label={tx(lang, '등록한 얼굴 사진 바로 지우기', 'Clear saved face photo')}
                      title={tx(lang, '등록한 얼굴 사진 바로 지우기', 'Clear saved face photo')}
                      onClick={handleResetFacePhoto}
                    >
                      {tx(lang, '사진 삭제', 'Clear')}
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isFacePhotoActive}
                      aria-label={
                        isSamplePreviewOnly
                          ? tx(lang, '샘플 사진 미리보기 켜기/끄기', 'Toggle sample photo preview')
                          : tx(
                              lang,
                              '업로드한 얼굴 사진의 아바타 적용 켜기/끄기',
                              'Toggle portrait photo attachment on avatar'
                            )
                      }
                      data-face-photo-toggle="true"
                      disabled={!hasCandidatePortrait && !isFacePhotoActive}
                      className={`avatar-switch-btn ${isFacePhotoActive ? 'is-on' : ''}`}
                      onClick={handleToggleFacePhoto}
                    >
                      {isFacePhotoActive ? tx(lang, '연결됨', 'ON') : tx(lang, '해제', 'OFF')}
                    </button>
                  </div>
                </div>
              )}

              {/* Conditional Lighting Calibration Chips: ONLY rendered when a photo/sample has been loaded */}
              {hasPhotoForLighting && !errorMsg && (
                <div className="skin-lighting-bar-wrap">
                  <span className="skin-sample-rail-label">
                    {tx(lang, '촬영 조명 보정', 'Lighting Calibration')}
                  </span>
                  <div
                    className="skin-lighting-segment"
                    role="group"
                    aria-label={tx(lang, '촬영 조명 보정', 'Lighting Calibration')}
                  >
                    {LIGHTING_CALIBRATION_MODES.map((m) => {
                      const labels = LIGHTING_SEGMENT_LABELS[m.key];
                      const active = lightingMode === m.key;
                      return (
                        <button
                          key={m.key}
                          type="button"
                          data-lighting-mode={m.key}
                          aria-pressed={active}
                          className={`skin-lighting-seg-btn ${active ? 'is-active' : ''}`}
                          onClick={() => handleChangeLighting(m.key)}
                        >
                          {lang === 'en' ? labels?.en || m.shortEn : labels?.ko || m.shortKo}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* 3 Minimalist White-Track / Circular-Handle Sliders */}
            <section
              className="atelier-overview-sliders-section"
              aria-label={tx(lang, '기본 신체 및 체형 슬라이더', 'Primary Body Sliders')}
            >
              <PrimaryBodyAtelierSliders
                lang={lang}
                draftSpec={draftSpec}
                onChangeDraftSpec={setDraftSpec}
                heightInputText={heightInputText}
                onHeightInputChange={setHeightInputText}
                onHeightValidationError={handleHeightValidationError}
                heightInputRef={heightInputRef}
              />
            </section>

            {/* Monk Skin Tone Spectrum (MST 1-10) + Double-Border Highlight + 4 Undertone Chips */}
            <div ref={manualToneSectionRef} tabIndex={-1} className="skin-modal-section">
              <MstSkinToneControls
                lang={lang}
                draftSpec={draftSpec}
                onChangeDraftSpec={setDraftSpec}
                onSelectMstSwatch={handleSelectMstSwatch}
                showMstCodeBadge={false}
              />
            </div>

            {/* Season & Tone Presets + Custom Picker */}
            <div
              className="skin-modal-section"
              aria-label={tx(lang, '수동 피부톤 프리셋 선택', 'Manual Skin Tone Preset Selection')}
            >
              <div className="skin-modal-section-head">
                <span>{tx(lang, '피부톤 프리셋', 'Skin Tone Presets')}</span>
                <label className="skin-custom-color-label">
                  <span>{tx(lang, '직접 선택', 'Custom')}</span>
                  <input
                    type="color"
                    value={draftHex}
                    onChange={handleCustomHexChange}
                    aria-label={tx(lang, '피부톤 색상 미세조정', 'Custom skin tone color')}
                  />
                </label>
              </div>

              <div className="skin-preset-grid">
                {SKIN_TONE_MANNEQUIN_PRESETS.map((preset) => {
                  const selected =
                    draftPresetKey === preset.key && draftHex === preset.skinToneHex;
                  const checkStroke = isDarkSwatch(preset.skinToneHex) ? '#FFFFFF' : '#1D1D1F';
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      data-skin-preset={preset.key}
                      aria-pressed={selected}
                      className={`skin-preset-card ${selected ? 'is-selected' : ''}`}
                      onClick={() => handlePickPreset(preset)}
                    >
                      <span
                        className="skin-preset-swatch"
                        style={{ backgroundColor: preset.skinToneHex }}
                      >
                        {selected && (
                          <Check size={14} strokeWidth={3} color={checkStroke} aria-hidden="true" />
                        )}
                      </span>
                      <div className="skin-preset-meta">
                        <strong>{lang === 'en' ? preset.shortEn : preset.shortKo}</strong>
                        <small>
                          {lang === 'en' ? preset.subTypeLabelEn : preset.subTypeLabelKo}
                        </small>
                      </div>
                      {selected && (
                        <span className="skin-preset-selected-check" aria-hidden="true">
                          <Check size={15} strokeWidth={2.8} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* Compact Preview Header for Hair & Body Tabs (preserves [data-avatar-spec-card="true"] & angle controls) */}
        {activeTab !== 'skin' && (
          <div className="skin-modal-preview-grid">
            <div className="skin-modal-character-box">
              <div className="skin-modal-character-stage">
                <Character25DMannequin
                  avatarSpec={draftSpec}
                  viewAngleDeg={previewAngleDeg}
                  skinToneHex={draftHex}
                  personalColor={draftSeason}
                  skinProfile={previewSkinProfile}
                  bodySpec={liveLegacyBodySpec}
                  personReferenceUrl={draftFacePhotoUrl}
                  theme={resolvedTheme}
                  lang={lang}
                  compact
                />
                <FaceLandmarkMeshOverlay
                  faceBox={analysisResult?.faceBoxPreview ?? null}
                  hasPhoto={Boolean(draftFacePhotoUrl)}
                />
              </div>

              <div
                className="avatar-iso-rotate-bar"
                role="group"
                aria-label={tx(lang, '아바타 프리뷰 회전', 'Avatar Preview Rotation')}
              >
                <button
                  type="button"
                  data-iso-rotate-btn="ccw"
                  className="avatar-iso-rotate-btn"
                  aria-label={tx(
                    lang,
                    '반시계 방향 45° 회전',
                    'Rotate 45 degrees counter-clockwise'
                  )}
                  title={tx(lang, '반시계 방향 45° 회전', 'Rotate 45 degrees counter-clockwise')}
                  onClick={() => handleStepPreviewAngle('ccw')}
                >
                  ↺
                </button>
                <button
                  type="button"
                  data-iso-angle-badge={previewAngleDeg}
                  className="avatar-iso-angle-pill tabular-nums"
                  title={tx(
                    lang,
                    '클릭하여 45° 기본 각도로 복귀',
                    'Click to reset to 45 degree quarter view'
                  )}
                  onClick={() => {
                    triggerHaptic('selection');
                    setPreviewAngleDeg(DEFAULT_ISO_VIEW_ANGLE);
                  }}
                >
                  {localizedAngleLabel}
                </button>
                <button
                  type="button"
                  data-iso-rotate-btn="cw"
                  className="avatar-iso-rotate-btn"
                  aria-label={tx(lang, '시계 방향 45° 회전', 'Rotate 45 degrees clockwise')}
                  title={tx(lang, '시계 방향 45° 회전', 'Rotate 45 degrees clockwise')}
                  onClick={() => handleStepPreviewAngle('cw')}
                >
                  ↻
                </button>
              </div>

              {activeTab === 'body' && (
                <span className="atelier-body-metrics-pill tabular-nums">
                  {draftSpec.anthropometrics.heightCm}cm
                  {draftSpec.anthropometrics.heightEstimated ? ` ${tx(lang, '추정', 'estimated')}` : ''} ·{' '}
                  {draftSpec.anthropometrics.weightKg}kg
                  {draftSpec.anthropometrics.weightEstimated ? ` ${tx(lang, '추정', 'estimated')}` : ''} ·
                  BMI {liveBodyMetrics.bmi.toFixed(1)}
                </span>
              )}
            </div>

            <div className="skin-modal-summary-box">
              {activeTab === 'hair' && (
                <div className="studio-tab-summary-card">
                  <div className="skin-tone-hero-badge">
                    <span
                      className="skin-tone-large-swatch"
                      style={{ backgroundColor: draftSpec.appearance.hairColorHex }}
                      aria-hidden="true"
                    />
                    <div className="skin-tone-hero-text">
                      <strong className="skin-tone-diagnosis-title">{activeHairLabel}</strong>
                      <span className="skin-tone-hex-code">
                        {activeHairColorLabel} · {tx(lang, '수염', 'Beard')} {activeFacialHairLabel}
                      </span>
                    </div>
                  </div>
                  <div className="studio-summary-metrics-strip">
                    <span className="studio-summary-metric-pill">
                      {tx(lang, '얼굴형', 'Face')} · {activeHeadShapeLabel}
                    </span>
                    <span className="studio-summary-metric-pill">
                      {tx(lang, '눈매', 'Eyes')} · {activeEyeShapeLabel}
                    </span>
                  </div>
                  <p className="avatar-studio-hint">
                    {tx(
                      lang,
                      '헤어스타일, 컬러 및 이목구비 비율은 AI 피팅 아바타의 외형 생성에 즉시 반영됩니다.',
                      'Hairstyle, color, and facial proportions sync directly with your AI Try-On avatar.'
                    )}
                  </p>
                </div>
              )}

              {activeTab === 'body' && (
                <div className="studio-tab-summary-card">
                  <div className="studio-summary-headline-group">
                    <strong className="skin-tone-diagnosis-title">
                      {lang === 'en' ? activeFrameMeta.labelEn : activeFrameMeta.labelKo} ·{' '}
                      {lang === 'en' ? activeArchetypeMeta.shortEn : activeArchetypeMeta.shortKo}
                    </strong>
                    <span className="skin-tone-hex-code">
                      {tx(lang, '가슴 윤곽', 'Chest')} · {activeChestFormLabel}
                    </span>
                  </div>
                  <div className="studio-summary-metrics-strip tabular-nums">
                    <span className="studio-summary-metric-pill">
                      {tx(lang, '어깨', 'Shoulder')}{' '}
                      {Math.round(draftSpec.anthropometrics.shoulderScale * 100)}%
                    </span>
                    <span className="studio-summary-metric-pill">
                      {tx(lang, '허리', 'Waist')}{' '}
                      {Math.round(draftSpec.anthropometrics.waistScale * 100)}%
                    </span>
                    <span className="studio-summary-metric-pill">
                      {tx(lang, '힙', 'Hip')}{' '}
                      {Math.round(draftSpec.anthropometrics.hipScale * 100)}%
                    </span>
                    <span className="studio-summary-metric-pill">
                      {draftSpec.dominantHand === 'left'
                        ? tx(lang, '왼손잡이', 'Left-Handed')
                        : tx(lang, '오른손잡이', 'Right-Handed')}
                    </span>
                  </div>
                  <p className="avatar-studio-hint">
                    {lang === 'en' ? activeArchetypeMeta.descEn : activeArchetypeMeta.descKo}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Dedicated Hair & Facial Features */}
        {activeTab === 'hair' && (
          <div className="hair-face-sheet">
            {isFacePhotoActive && (
              <div
                className="avatar-face-photo-row"
                data-user-face-active={hasOwnFacePhoto ? 'true' : 'false'}
              >
                <div className="avatar-face-photo-info">
                  <img
                    src={draftFacePhotoUrl}
                    alt={
                      isSamplePreviewOnly
                        ? tx(lang, '샘플 얼굴 미리보기', 'Sample face preview')
                        : tx(lang, '내 얼굴 레퍼런스', 'My face reference')
                    }
                    className="avatar-face-photo-thumb"
                  />
                  <div className="avatar-face-photo-text">
                    <strong>
                      {isSamplePreviewOnly
                        ? tx(lang, '샘플 사진으로 미리 보는 중', 'Previewing With Sample Photo')
                        : tx(lang, '내 얼굴 사진 연결 중', 'Face Photo Reference Active')}
                    </strong>
                    <small>
                      {isSamplePreviewOnly
                        ? tx(
                            lang,
                            '샘플 이미지를 사용 중이며 아무것도 저장되지 않아요',
                            'Using a sample picture and nothing is stored'
                          )
                        : tx(
                            lang,
                            '일러스트로 헤어·이목구비를 미리 보려면 일시 해제할 수 있습니다',
                            'Pause photo overlay temporarily to preview stylized hair & facial proportions'
                          )}
                    </small>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isFacePhotoActive}
                  aria-label={
                    isSamplePreviewOnly
                      ? tx(lang, '샘플 사진 미리보기 켜기/끄기', 'Toggle sample photo preview')
                      : tx(
                          lang,
                          '업로드한 얼굴 사진의 아바타 적용 켜기/끄기',
                          'Toggle portrait photo attachment on avatar'
                        )
                  }
                  data-face-photo-toggle="true"
                  className="avatar-switch-btn is-on"
                  onClick={handleToggleFacePhoto}
                >
                  {tx(lang, '연결됨', 'ON')}
                </button>
              </div>
            )}

            <HairAndFacialFeaturesControls
              lang={lang}
              draftSpec={draftSpec}
              onChangeDraftSpec={setDraftSpec}
            />
          </div>
        )}

        {/* TAB 3: Dedicated Body Profile */}
        {activeTab === 'body' && (
          <div className="body-spec-sheet">
            <InclusiveBodyMorphControls
              lang={lang}
              draftSpec={draftSpec}
              onChangeDraftSpec={setDraftSpec}
              onMarkEdited={markFieldsEdited}
              heightInputText={heightInputText}
              onHeightInputChange={setHeightInputText}
              onHeightValidationError={handleHeightValidationError}
              heightInputRef={heightInputRef}
              genderLocked={Boolean(user?.genderLocked)}
            />
          </div>
        )}
      </div>

      {profileErrorModal && (
        <div
          className="profile-error-modal-backdrop"
          data-profile-error-backdrop="true"
          data-profile-theme={resolvedTheme}
          onClick={handleDismissProfileErrorModal}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="profile-error-modal-title"
            aria-describedby="profile-error-modal-desc"
            data-profile-error-modal="true"
            data-profile-error-code={profileErrorModal.code || 'validation_error'}
            data-profile-theme={resolvedTheme}
            className="profile-error-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="profile-error-modal-header">
              <span className="profile-error-modal-icon" aria-hidden="true">
                <AlertTriangle size={18} strokeWidth={2.2} />
              </span>
              <h3 id="profile-error-modal-title" className="profile-error-modal-title">
                {profileErrorModal.title}
              </h3>
            </div>
            <p
              id="profile-error-modal-desc"
              data-profile-error-message="true"
              className="profile-error-modal-desc"
            >
              {profileErrorModal.message}
            </p>
            <div className="profile-error-modal-actions">
              <button
                ref={errorConfirmBtnRef}
                type="button"
                data-profile-error-confirm="true"
                className="profile-error-confirm-btn"
                onClick={handleDismissProfileErrorModal}
              >
                {tx(lang, '확인', 'Confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
      {photoGuideModalOpen && (
        <div
          className="profile-error-modal-backdrop"
          data-photo-guide-backdrop="true"
          data-profile-theme={resolvedTheme}
          onClick={handleDismissPhotoGuideModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-photo-guide-title"
            aria-describedby="profile-photo-guide-desc"
            data-photo-guide-modal="true"
            data-profile-theme={resolvedTheme}
            className="profile-error-modal-card profile-photo-guide-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="profile-error-modal-header">
              <span className="profile-photo-guide-icon" aria-hidden="true">
                <Camera size={18} strokeWidth={2.2} />
              </span>
              <h3 id="profile-photo-guide-title" className="profile-error-modal-title">
                {tx(lang, '사진 등록 안내', 'Register a Photo')}
              </h3>
            </div>
            <p id="profile-photo-guide-desc" className="profile-error-modal-desc">
              {tx(
                lang,
                '실사 모델 피팅은 등록된 사진을 기반으로 얼굴과 헤어스타일을 자연스럽게 구현합니다. 사진을 촬영하거나 업로드해 실사 모델을 사용하시겠어요?',
                'Photorealistic Model fitting renders facial features and hairstyle naturally from a registered portrait photo. Would you like to take or upload a photo now?'
              )}
            </p>
            <div className="profile-photo-guide-actions">
              <button
                type="button"
                data-photo-guide-camera-btn="true"
                className="profile-error-confirm-btn profile-photo-guide-primary-btn"
                onClick={handleConfirmPhotoGuideCamera}
              >
                <Camera size={14} aria-hidden="true" />
                <span>{tx(lang, '즉석 촬영', 'Take Photo')}</span>
              </button>
              <button
                ref={photoGuideRegisterBtnRef}
                type="button"
                data-photo-guide-register-btn="true"
                className="profile-error-confirm-btn profile-photo-guide-primary-btn profile-photo-guide-upload-btn"
                onClick={handleConfirmPhotoGuideRegister}
              >
                <Upload size={14} aria-hidden="true" />
                <span>{tx(lang, '사진 업로드', 'Upload Photo')}</span>
              </button>
              <button
                type="button"
                data-photo-guide-cancel-btn="true"
                className="profile-photo-guide-secondary-btn profile-photo-guide-cancel-btn"
                onClick={handleDismissPhotoGuideModal}
              >
                {tx(lang, '캐릭터 시뮬레이션 유지', 'Keep Simulation')}
              </button>
            </div>
          </div>
        </div>
      )}
      <FaceCorrectionModal
        open={faceCorrectionOpen}
        lang={lang}
        sourceImageUrl={sourceImageUrl || draftFacePhotoUrl || candidateFaceUrl}
        detectedFaces={analysisResult?.detectedFaces || []}
        initialFaceBox={manualFaceBox || analysisResult?.selectedFaceNormBox || null}
        selectedFaceIndex={
          typeof selectedFaceIndex === 'number'
            ? selectedFaceIndex
            : analysisResult?.selectedFaceIndex
        }
        onClose={() => setFaceCorrectionOpen(false)}
        onConfirmFace={handleConfirmFaceCorrection}
        onRequestUpload={handleOpenGallery}
        onRequestCamera={handleOpenCamera}
      />
    </ResponsiveSheetModal>
  );
}

export default function SkinToneAnalysisModal({
  open,
  initialTab = 'skin',
  lang = 'ko',
  onClose,
  user,
  skinProfile,
  bodySpec,
  theme,
  onApplySkinProfile,
  onApplyBodySpec,
}) {
  if (!open) {
    return (
      <ResponsiveSheetModal
        id="profile-studio-sheet"
        open={false}
        onClose={onClose}
        lang={lang}
        title={tx(lang, '프로필 · 피부톤 & 체형', 'Profile · Skin Tone & Body')}
        maxWidth={580}
      />
    );
  }

  return (
    <ProfileModalContent
      key={initialTab}
      open={open}
      initialTab={initialTab}
      lang={lang}
      onClose={onClose}
      user={user}
      skinProfile={skinProfile}
      bodySpec={bodySpec}
      theme={theme}
      onApplySkinProfile={onApplySkinProfile}
      onApplyBodySpec={onApplyBodySpec}
    />
  );
}
