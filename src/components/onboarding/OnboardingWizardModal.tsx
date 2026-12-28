import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronRight,
  Plus,
  Loader2,
  Lock,
  Moon,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { UserProfile } from '../../contracts/carbonDesignContract.ts';
import { formatBodyLimitMessage } from '../../shared/bodyLimits.js';
import {
  classifyInBodyType,
  getDefaultBodyFatPctForDemographic,
  getRepresentativeMetricsForInBodyCell,
} from '../../shared/inbodyBodyType.js';
import {
  ONBOARDING_AGE_GROUP_OPTIONS,
  ONBOARDING_STEP_KEYS,
  getDefaultBodyStatsForDemographic,
  getStarterStyleMeta,
  normalizeOnboardingAgeGroup,
  normalizeStarterStyleKey,
  selectStarterCapsule6,
} from '../../shared/onboardingStarterCapsule.js';
import { type AvatarArchetypePreset, patchAvatarSpec } from '../../services/avatarSpecStore.ts';
import {
  clearAiConsentDeclineCooldown,
  ensureAiProcessingConsent,
  syncAiConsentFromUser,
} from '../../services/aiConsentGate.ts';
import { refreshAiProcessingConsent } from '../../services/aiConsentService.ts';
import {
  getCurrentDeviceMemberId,
  matchesExpectedDeviceOwner,
} from '../../services/deviceOwner.ts';
import { saveMemorizedFaceIdentity } from '../../services/faceMemoryStore.ts';
import { findClosestMstFromHex, getMstSwatch } from '../../services/monkSkinTone.ts';
import {
  type OnboardingPhotoEstimate,
  type OnboardingStepKey,
  type StarterStyleKey,
  analyzeOnboardingPhoto,
  completeOnboardingFlow,
  formatStarterSlotLabel,
  getOnboardingStepIndex,
  importOnboardingStarterCapsule,
  saveOnboardingProgress,
} from '../../services/onboardingService.ts';
import { type BodyShapeKey, saveStoredBodySpec } from '../../services/parametricAvatar3D.ts';
import { trackProductEvent } from '../../utils/productTelemetry.ts';
import {
  SEASON_BEST_SWATCHES,
  analyzePortraitSkinTone,
  normalizeSeasonKey,
  saveStoredSkinProfile,
  type PersonalColorSeasonKey,
} from '../../services/skinToneAnalyzer.ts';
import {
  ApiError,
  ONBOARDING_DRAFT_WRITE_DELAY_MS,
  ONBOARDING_SAVE_UNCONFIRMED_COPY,
  clearOnboardingDraft,
  isConfirmedOnboardingSaveResponse,
  readOnboardingDraft,
  writeOnboardingDraft,
  type OnboardingDraftData,
} from '../../utils/api.ts';
import { localizeApiMessage, tx } from '../../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import {
  MAX_NAV_OPACITY,
  MIN_NAV_OPACITY,
  NAV_OPACITY_EVENT,
  getStoredNavOpacity,
  saveStoredNavOpacity,
} from '../../utils/stageBackgroundCatalog.ts';
import BrandLogo from '../auth/BrandLogo.tsx';
import type { LoginThreeVariantId } from '../auth/loginThreeVariants.ts';
import '../auth/loginAtelier.css';
import InBodyMatrixChart from './InBodyMatrixChart.tsx';
import OnboardingLiveStage from './OnboardingLiveStage.tsx';
import {
  BODY_ESTIMATE_FIELD_COPY,
  ONBOARDING_ACCOUNT_CHANGED_COPY,
  ONBOARDING_GENDER_REQUIRED_COPY,
  type OnboardingBodyFieldsState,
  applyDeclinedConsentBodyState,
  applyDemographicDefaultBodyFields,
  applyFailedAnalysisBodyState,
  applyOnboardingPhotoEstimate,
  applyPhotoBodyEstimate,
  applyUnverifiedConsentBodyState,
  applyWithdrawnConsentBodyState,
  buildOnboardingIdentityPatch,
  buildOnboardingPhotoHintGender,
  createInitialBodyFieldsState,
  editHeightInput,
  editWeightInput,
  getInitialOnboardingGender,
  getOnboardingBodyStepSubtitle,
  nudgeHeightInput,
  nudgeWeightInput,
  parseOnboardingBodyFields,
  resolveOnboardingGenderPatch,
  resolveOnboardingSeasonPatch,
  sanitizeNumericTextInput,
} from './onboardingBodyEstimate.ts';
import StarterStylePickerModal from './StarterStylePickerModal.tsx';
import './onboardingAtelier.css';

const LoginBackdropCanvas = lazy(() => import('../auth/LoginBackdropCanvas.tsx'));

interface OnboardingWizardModalProps {
  open: boolean;
  initialStep: OnboardingStepKey;
  backdropMode?: 'login_gate' | 'overlay';
  user: UserProfile;
  theme?: 'light' | 'dark' | string;
  lang?: string;
  onToggleTheme?: () => void;
  onUserUpdated: (nextUser: UserProfile) => void;
  onClosetSeeded?: () => void;
  onDeferred: (nextUser?: UserProfile) => void;
  onCompleted: (result: { user?: UserProfile; nextAction: 'open_outfits' | 'open_add_garment' }) => void;
}

const SEASON_QUICK_CARDS: ReadonlyArray<{
  key: PersonalColorSeasonKey;
  ko: string;
  en: string;
  hex: string;
}> = [
  { key: 'spring_warm', ko: '봄 웜', en: 'Spring', hex: '#E9C6A8' },
  { key: 'summer_cool', ko: '여름 쿨', en: 'Summer', hex: '#E6C7BE' },
  { key: 'autumn_warm', ko: '가을 웜', en: 'Autumn', hex: '#DFBA9B' },
  { key: 'winter_cool', ko: '겨울 쿨', en: 'Winter', hex: '#DFC1BA' },
];

async function readImageFileResized(file: File, maxEdge = 960): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        reject(new Error('Empty image data'));
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(dataUrl);
      img.onload = () => {
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if (!w || !h || (w <= maxEdge && h <= maxEdge)) {
          resolve(dataUrl);
          return;
        }
        const scale = maxEdge / Math.max(w, h);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export default function OnboardingWizardModal({
  open,
  initialStep,
  backdropMode = 'login_gate',
  user,
  theme = 'dark',
  lang = 'ko',
  onToggleTheme,
  onUserUpdated,
  onClosetSeeded,
  onDeferred,
  onCompleted,
}: OnboardingWizardModalProps) {
  const genderLocked = Boolean(user.genderLocked);
  const prefilledGender = getInitialOnboardingGender(user.gender);
  const initialAgeGroup = normalizeOnboardingAgeGroup(user.ageGroup, user.age);
  const demographicDefaults = getDefaultBodyStatsForDemographic(
    prefilledGender ?? 'male',
    initialAgeGroup ?? '30s'
  );
  const defaultBodyFat = getDefaultBodyFatPctForDemographic(
    prefilledGender ?? 'male',
    initialAgeGroup ?? '30s'
  );
  const hasInitialBodyFat =
    Number(user.bodyFatPct) >= 4 && Number(user.bodyFatPct) <= 55;

  const [step, setStep] = useState<OnboardingStepKey>(initialStep);
  const [gender, setGender] = useState<'male' | 'female' | null>(prefilledGender);
  const [genderConfirmed, setGenderConfirmed] = useState<boolean>(Boolean(prefilledGender));
  const displayGender: 'male' | 'female' = gender ?? 'male';
  const [ageGroup, setAgeGroup] = useState<string | null>(initialAgeGroup);
  const [ageGroupTouched, setAgeGroupTouched] = useState<boolean>(false);
  const [ageGroupManuallySet, setAgeGroupManuallySet] = useState<boolean>(Boolean(initialAgeGroup));
  const ageGroupLocked = Boolean(initialAgeGroup) || ageGroupManuallySet;
  const displayAgeGroup: string = ageGroup ?? '30s';
  const [bodyFields, setBodyFields] = useState<OnboardingBodyFieldsState>(() =>
    createInitialBodyFieldsState(user.heightCm, user.weightKg, demographicDefaults)
  );
  const [heightTouched, setHeightTouched] = useState<boolean>(false);
  const [weightTouched, setWeightTouched] = useState<boolean>(false);
  const [bodyFatPct, setBodyFatPct] = useState<number>(
    hasInitialBodyFat
      ? Number(Number(user.bodyFatPct).toFixed(1))
      : defaultBodyFat
  );
  const [bodyFatTouched, setBodyFatTouched] = useState<boolean>(false);
  const { heightCm: parsedHeightCm, weightKg: parsedWeightKg } = useMemo(
    () => parseOnboardingBodyFields(bodyFields),
    [bodyFields]
  );
  const currentDemographicDefaults = useMemo(
    () => getDefaultBodyStatsForDemographic(displayGender, displayAgeGroup),
    [displayGender, displayAgeGroup]
  );
  const effectiveHeightCm = parsedHeightCm ?? currentDemographicDefaults.heightCm;
  const effectiveWeightKg = parsedWeightKg ?? currentDemographicDefaults.weightKg;

  const hasInitialSeason = Boolean(
    (typeof user.personalColor === 'string' && user.personalColor.trim()) ||
      (typeof user.skinToneHex === 'string' && user.skinToneHex.trim())
  );
  const initialSeason = normalizeSeasonKey(user.personalColor || 'autumn_warm');
  const [personalColor, setPersonalColor] = useState<PersonalColorSeasonKey>(initialSeason);
  const [skinToneHex, setSkinToneHex] = useState<string>(
    user.skinToneHex || SEASON_QUICK_CARDS.find((c) => c.key === initialSeason)?.hex || '#DFBA9B'
  );
  const [seasonChosen, setSeasonChosen] = useState<boolean>(false);
  const hasSeasonSelection = seasonChosen || hasInitialSeason;
  const [facePhotoUrl, setFacePhotoUrl] = useState<string | null>(null);
  const [photoAnalyzed, setPhotoAnalyzed] = useState<boolean>(
    user.onboarding?.steps?.photo_capture === 'photo' || user.onboarding?.steps?.skin_face === 'photo'
  );
  const [aiEstimate, setAiEstimate] = useState<OnboardingPhotoEstimate | null>(null);
  // Tracks why AI body pre-analysis was skipped so the UI never overstates on-device-only handling.
  const [aiSkipReason, setAiSkipReason] = useState<'none' | 'declined' | 'withdrawn' | 'unverified'>(
    'none'
  );
  const [analyzingPhoto, setAnalyzingPhoto] = useState<boolean>(false);

  const savedStarterStyle = user.onboarding?.steps?.starter_style;
  const [starterStyle, setStarterStyle] = useState<StarterStyleKey>(() =>
    normalizeStarterStyleKey(typeof savedStarterStyle === 'string' ? savedStarterStyle : 'business_casual')
  );
  const [stylePickerConfirmed, setStylePickerConfirmed] = useState<boolean>(
    typeof savedStarterStyle === 'string' && savedStarterStyle.length > 0
  );
  const [stylePickerMode, setStylePickerMode] = useState<'closed' | 'select' | 'continue'>('closed');

  const [closetChoice, setClosetChoice] = useState<'capsule' | 'upload' | 'empty'>('capsule');
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [deferFailed, setDeferFailed] = useState<boolean>(false);
  const [genderError, setGenderError] = useState<string>('');
  const [draftRevision, setDraftRevision] = useState<number>(0);
  const [motionVariant, setMotionVariant] = useState<LoginThreeVariantId>('luxury');
  const [navOpacity, setNavOpacity] = useState<number>(() => getStoredNavOpacity());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const genderMaleBtnRef = useRef<HTMLButtonElement | null>(null);
  const heightInputRef = useRef<HTMLInputElement | null>(null);
  const weightInputRef = useRef<HTMLInputElement | null>(null);
  const hydratedDraftKeyRef = useRef<string>('');
  const dirtyDraftStepsRef = useRef<Set<OnboardingStepKey>>(new Set());
  const draftTimerRef = useRef<number | null>(null);
  const currentUserIdKey = String(user.id ?? '').trim();

  const cancelDraftWriteTimer = () => {
    if (draftTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
  };

  const buildCurrentDraftPayload = (
    dirtySteps: ReadonlySet<OnboardingStepKey>
  ): OnboardingDraftData => {
    const payload: OnboardingDraftData = {};
    if (dirtySteps.has('photo_capture') && seasonChosen) {
      payload.personalColor = personalColor;
      payload.skinToneHex = skinToneHex;
      payload.seasonChosen = true;
    }
    if (dirtySteps.has('identity_body')) {
      if (!genderLocked) {
        payload.gender = gender;
        payload.genderConfirmed = genderConfirmed;
      }
      payload.ageGroup = ageGroup;
      payload.ageGroupTouched = ageGroupTouched;
      payload.ageGroupManuallySet = ageGroupManuallySet;
      payload.heightInput = bodyFields.heightInput;
      payload.weightInput = bodyFields.weightInput;
      payload.bodyFieldsSource = bodyFields.source;
      payload.heightTouched = heightTouched;
      payload.weightTouched = weightTouched;
      payload.bodyFatPct = bodyFatPct;
      payload.bodyFatTouched = bodyFatTouched;
    }
    if (dirtySteps.has('closet_seed')) {
      payload.starterStyle = starterStyle;
      payload.stylePickerConfirmed = stylePickerConfirmed;
      payload.closetChoice = closetChoice;
    }
    return payload;
  };

  const isBodyFieldsSource = (raw: string): raw is OnboardingBodyFieldsState['source'] =>
    raw === 'default' ||
    raw === 'saved' ||
    raw === 'photo_estimate' ||
    raw === 'photo_unavailable' ||
    raw === 'consent_declined' ||
    raw === 'consent_withdrawn' ||
    raw === 'consent_unverified' ||
    raw === 'analysis_failed' ||
    raw === 'manual';

  // Restore unsaved typed values from this tab when the guide opens again for the same member.
  useEffect(() => {
    if (!open) {
      hydratedDraftKeyRef.current = '';
      cancelDraftWriteTimer();
      return;
    }
    if (hydratedDraftKeyRef.current === currentUserIdKey) return;
    hydratedDraftKeyRef.current = currentUserIdKey;
    dirtyDraftStepsRef.current = new Set();
    setDeferFailed(false);
    const draft = readOnboardingDraft(user.id);
    if (!draft) return;

    if (draft.seasonChosen && draft.personalColor && draft.skinToneHex) {
      setPersonalColor(normalizeSeasonKey(draft.personalColor));
      setSkinToneHex(draft.skinToneHex);
      setSeasonChosen(true);
      dirtyDraftStepsRef.current.add('photo_capture');
    }

    let restoredIdentity = false;
    if (!genderLocked && (draft.gender === 'male' || draft.gender === 'female')) {
      setGender(draft.gender);
      setGenderConfirmed(Boolean(draft.genderConfirmed));
      restoredIdentity = true;
    }
    if (!initialAgeGroup && typeof draft.ageGroup === 'string' && draft.ageGroup.trim()) {
      setAgeGroup(draft.ageGroup);
      setAgeGroupTouched(Boolean(draft.ageGroupTouched));
      setAgeGroupManuallySet(Boolean(draft.ageGroupManuallySet));
      restoredIdentity = true;
    }
    if (typeof draft.heightInput === 'string' || typeof draft.weightInput === 'string') {
      const nextSource =
        typeof draft.bodyFieldsSource === 'string' && isBodyFieldsSource(draft.bodyFieldsSource)
          ? draft.bodyFieldsSource
          : 'manual';
      setBodyFields((prev) => ({
        heightInput: typeof draft.heightInput === 'string' ? draft.heightInput : prev.heightInput,
        weightInput: typeof draft.weightInput === 'string' ? draft.weightInput : prev.weightInput,
        source: nextSource,
      }));
      if (typeof draft.heightTouched === 'boolean') setHeightTouched(draft.heightTouched);
      if (typeof draft.weightTouched === 'boolean') setWeightTouched(draft.weightTouched);
      restoredIdentity = true;
    }
    if (draft.bodyFatTouched && typeof draft.bodyFatPct === 'number') {
      setBodyFatPct(Number(draft.bodyFatPct.toFixed(1)));
      setBodyFatTouched(true);
      restoredIdentity = true;
    }
    if (restoredIdentity) {
      dirtyDraftStepsRef.current.add('identity_body');
    }

    let restoredCloset = false;
    if (typeof draft.starterStyle === 'string' && draft.starterStyle.trim()) {
      setStarterStyle(normalizeStarterStyleKey(draft.starterStyle));
      setStylePickerConfirmed(Boolean(draft.stylePickerConfirmed));
      restoredCloset = true;
    }
    if (
      draft.closetChoice === 'capsule' ||
      draft.closetChoice === 'upload' ||
      draft.closetChoice === 'empty'
    ) {
      setClosetChoice(draft.closetChoice);
      restoredCloset = true;
    }
    if (restoredCloset) {
      dirtyDraftStepsRef.current.add('closet_seed');
    }
  }, [open, currentUserIdKey, user.id, genderLocked, initialAgeGroup]);

  // Write unsaved typed values (never photos) after a short delay while this tab is open.
  useEffect(() => {
    if (!open || typeof window === 'undefined') return undefined;
    if (hydratedDraftKeyRef.current !== currentUserIdKey) return undefined;
    if (draftRevision === 0 || dirtyDraftStepsRef.current.size === 0) return undefined;

    const expectedOwnerId = getCurrentDeviceMemberId();
    const targetMemberId = user.id;
    const payload = buildCurrentDraftPayload(dirtyDraftStepsRef.current);

    cancelDraftWriteTimer();
    draftTimerRef.current = window.setTimeout(() => {
      draftTimerRef.current = null;
      if (!matchesExpectedDeviceOwner(expectedOwnerId)) return;
      writeOnboardingDraft(targetMemberId, payload);
    }, ONBOARDING_DRAFT_WRITE_DELAY_MS);

    return () => {
      cancelDraftWriteTimer();
    };
  }, [
    open,
    currentUserIdKey,
    user.id,
    draftRevision,
    seasonChosen,
    personalColor,
    skinToneHex,
    genderLocked,
    gender,
    genderConfirmed,
    ageGroup,
    ageGroupTouched,
    ageGroupManuallySet,
    bodyFields,
    heightTouched,
    weightTouched,
    bodyFatPct,
    bodyFatTouched,
    starterStyle,
    stylePickerConfirmed,
    closetChoice,
  ]);

  // Sync live transparency slider changes triggered from anywhere (Settings or Onboarding topbar)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOpacityEvent = (event: Event) => {
      const custom = event as CustomEvent<number>;
      if (typeof custom.detail === 'number' && Number.isFinite(custom.detail)) {
        setNavOpacity(custom.detail);
      } else {
        setNavOpacity(getStoredNavOpacity());
      }
    };
    window.addEventListener(NAV_OPACITY_EVENT, handleOpacityEvent);
    return () => window.removeEventListener(NAV_OPACITY_EVENT, handleOpacityEvent);
  }, []);

  const inbody = useMemo(
    () =>
      classifyInBodyType({
        gender: displayGender,
        heightCm: effectiveHeightCm,
        weightKg: effectiveWeightKg,
        bodyFatPct,
        ageGroup: displayAgeGroup,
      }),
    [displayGender, effectiveHeightCm, effectiveWeightKg, bodyFatPct, displayAgeGroup]
  );

  const starterStyleMeta = useMemo(() => getStarterStyleMeta(starterStyle), [starterStyle]);

  const starterProfile = useMemo(
    () => ({
      personalColor,
      gender: displayGender,
      ...(ageGroup ? { ageGroup } : {}),
      ...(parsedHeightCm !== null ? { heightCm: parsedHeightCm } : {}),
      ...(parsedWeightKg !== null ? { weightKg: parsedWeightKg } : {}),
      bodyShape: inbody.canonicalBodyShape,
    }),
    [personalColor, displayGender, ageGroup, parsedHeightCm, parsedWeightKg, inbody.canonicalBodyShape]
  );

  const starterCapsulePreview = useMemo(
    () => selectStarterCapsule6({ style: starterStyle, ...starterProfile }),
    [starterStyle, starterProfile]
  );

  const stepIndex = getOnboardingStepIndex(step);
  const seasonMeta = SEASON_BEST_SWATCHES[personalColor] || SEASON_BEST_SWATCHES.autumn_warm;
  const ageGroupLabel = useMemo(() => {
    if (!ageGroup) return tx(lang, '연령대 미선택', 'Age not set');
    const found = ONBOARDING_AGE_GROUP_OPTIONS.find((a) => a.key === ageGroup);
    return found ? tx(lang, found.ko, found.en) : ageGroup;
  }, [ageGroup, lang]);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // Each step opens at its own heading, not at the previous step's scroll offset.
    for (let el: HTMLElement | null = bodyRef.current; el; el = el.parentElement) {
      if (el.scrollTop > 0) el.scrollTop = 0;
    }
  }, [step]);

  if (!open) return null;

  const isEn = lang === 'en';
  const effectiveTheme = theme === 'light' ? 'light' : 'dark';

  const markDraftStepDirty = (stepKey: OnboardingStepKey) => {
    dirtyDraftStepsRef.current.add(stepKey);
    setDraftRevision((rev) => rev + 1);
  };

  const clearDraftStep = (stepKey: OnboardingStepKey) => {
    cancelDraftWriteTimer();
    dirtyDraftStepsRef.current.delete(stepKey);
    if (dirtyDraftStepsRef.current.size === 0) {
      clearOnboardingDraft(user.id);
    } else {
      writeOnboardingDraft(user.id, buildCurrentDraftPayload(dirtyDraftStepsRef.current));
    }
  };

  const clearAllDraftState = () => {
    cancelDraftWriteTimer();
    dirtyDraftStepsRef.current.clear();
    clearOnboardingDraft(user.id);
  };

  const isUnconfirmedSaveError = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return true;
    if (err instanceof ApiError) {
      return Boolean(
        err.isUnreadableAnswer || err.isBackendUnavailable || err.isTimeout || !err.status
      );
    }
    const candidate = err as { status?: unknown; isUnreadableAnswer?: unknown };
    if (candidate.isUnreadableAnswer) return true;
    return typeof candidate.status !== 'number' || candidate.status === 0;
  };

  const showSaveUnconfirmed = () => {
    setErrorMsg(tx(lang, ONBOARDING_SAVE_UNCONFIRMED_COPY.ko, ONBOARDING_SAVE_UNCONFIRMED_COPY.en));
  };

  const showAccountChanged = () => {
    setErrorMsg(tx(lang, ONBOARDING_ACCOUNT_CHANGED_COPY.ko, ONBOARDING_ACCOUNT_CHANGED_COPY.en));
  };

  const checkMemberUnchanged = (expectedOwnerId: string): boolean => {
    if (matchesExpectedDeviceOwner(expectedOwnerId)) return true;
    showAccountChanged();
    return false;
  };

  const handleSelectGender = (nextGender: 'male' | 'female') => {
    if (genderLocked || (nextGender === gender && genderConfirmed)) return;
    triggerHaptic('selection');
    setGenderError('');
    setGender(nextGender);
    setGenderConfirmed(true);
    markDraftStepDirty('identity_body');
    const defaults = getDefaultBodyStatsForDemographic(nextGender, displayAgeGroup);
    setBodyFields((prev) => applyDemographicDefaultBodyFields(prev, defaults));
    if (!bodyFatTouched && !hasInitialBodyFat) {
      setBodyFatPct(getDefaultBodyFatPctForDemographic(nextGender, displayAgeGroup));
    }
  };

  const handleSelectAgeGroup = (nextAgeGroup: string) => {
    triggerHaptic('selection');
    setAgeGroup(nextAgeGroup);
    setAgeGroupTouched(true);
    setAgeGroupManuallySet(true);
    markDraftStepDirty('identity_body');
    const defaults = getDefaultBodyStatsForDemographic(displayGender, nextAgeGroup);
    setBodyFields((prev) => applyDemographicDefaultBodyFields(prev, defaults));
    if (!bodyFatTouched && !hasInitialBodyFat) {
      setBodyFatPct(getDefaultBodyFatPctForDemographic(displayGender, nextAgeGroup));
    }
  };

  const handleNudgeHeight = (delta: number) => {
    triggerHaptic('selection');
    setErrorMsg('');
    setHeightTouched(true);
    markDraftStepDirty('identity_body');
    setBodyFields((prev) => nudgeHeightInput(prev, delta, currentDemographicDefaults.heightCm));
  };

  const handleNudgeWeight = (delta: number) => {
    triggerHaptic('selection');
    setErrorMsg('');
    setWeightTouched(true);
    markDraftStepDirty('identity_body');
    setBodyFields((prev) => nudgeWeightInput(prev, delta, currentDemographicDefaults.weightKg));
  };

  const handleHeightTextChange = (rawValue: string) => {
    setErrorMsg('');
    setHeightTouched(sanitizeNumericTextInput(rawValue).length > 0);
    markDraftStepDirty('identity_body');
    setBodyFields((prev) => editHeightInput(prev, rawValue));
  };

  const handleWeightTextChange = (rawValue: string) => {
    setErrorMsg('');
    setWeightTouched(sanitizeNumericTextInput(rawValue).length > 0);
    markDraftStepDirty('identity_body');
    setBodyFields((prev) => editWeightInput(prev, rawValue));
  };

  const handleChangeBodyFat = (nextValue: number) => {
    setBodyFatTouched(true);
    markDraftStepDirty('identity_body');
    setBodyFatPct(Number(Math.max(5, Math.min(48, nextValue)).toFixed(1)));
  };

  const handleSelectInBodyCell = (cellId: string) => {
    const target = getRepresentativeMetricsForInBodyCell(cellId, displayGender, effectiveHeightCm);
    setErrorMsg('');
    setWeightTouched(true);
    setBodyFatTouched(true);
    markDraftStepDirty('identity_body');
    setBodyFields((prev) => ({
      ...prev,
      weightInput: String(target.weightKg),
      source: 'manual',
    }));
    setBodyFatPct(target.bodyFatPct);
  };

  const handlePhotoFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || analyzingPhoto) return;

    // 사진 분석 시작 시점의 회원 ID를 고정해 전환 후 저장·전송을 막는다.
    const expectedOwnerId = getCurrentDeviceMemberId();
    if (!checkMemberUnchanged(expectedOwnerId)) return;

    // Always check the live consent state before uploading any photo so consent
    // withdrawn on another tab or device stops the upload before bytes leave.
    const liveConsent = await refreshAiProcessingConsent(user);
    if (!checkMemberUnchanged(expectedOwnerId)) return;
    if (
      liveConsent.user &&
      (liveConsent.user.aiProcessingConsentAt ?? null) !== (user.aiProcessingConsentAt ?? null)
    ) {
      onUserUpdated(liveConsent.user);
    }

    // A new photo is a fresh tap: ask again even right after an earlier "not now".
    clearAiConsentDeclineCooldown();
    const aiAllowed = liveConsent.verified ? await ensureAiProcessingConsent() : false;
    if (!checkMemberUnchanged(expectedOwnerId)) return;
    if (!liveConsent.verified) {
      setAiSkipReason('unverified');
      setAiEstimate(null);
      setBodyFields((prev) => applyUnverifiedConsentBodyState(prev));
    } else if (!aiAllowed) {
      setAiSkipReason('declined');
      setAiEstimate(null);
      setBodyFields((prev) => applyDeclinedConsentBodyState(prev));
    } else {
      setAiSkipReason('none');
    }

    const analysisFallbackMsg = tx(
      lang,
      '사진 분석에 실패했습니다. 밝은 자연광 사진을 다시 선택하거나 아래에서 직접 입력으로 넘어갈 수 있어요.',
      'Could not analyze the photo. Try a well-lit photo or continue manually below.'
    );
    setAnalyzingPhoto(true);
    setErrorMsg('');
    try {
      const resizedUrl = await readImageFileResized(file, 920);
      if (!checkMemberUnchanged(expectedOwnerId)) return;

      // Run on-device MediaPipe skin-tone analysis & ephemeral server AI body pre-analysis in parallel.
      // Without AI-processing consent the photo never leaves the device.
      const [skinOutcome, aiOutcome] = await Promise.allSettled([
        analyzePortraitSkinTone(resizedUrl, { lightingMode: 'auto_d65' }),
        aiAllowed
          ? analyzeOnboardingPhoto({
              imageDataUrl: resizedUrl,
              ...buildOnboardingPhotoHintGender(gender),
              ...(ageGroup ? { hintAgeGroup: ageGroup } : {}),
            })
          : Promise.resolve(null),
      ]);
      if (!checkMemberUnchanged(expectedOwnerId)) return;

      const skinSucceeded = skinOutcome.status === 'fulfilled' && Boolean(skinOutcome.value);
      const aiSucceeded = aiOutcome.status === 'fulfilled' && Boolean(aiOutcome.value);
      let nextSeason = personalColor;
      let nextHex = skinToneHex;
      let portraitUrl = resizedUrl;
      let gotPhotoSkinResult = false;
      let analysisErrorMsg = '';

      if (skinOutcome.status === 'fulfilled' && skinOutcome.value) {
        const analysis = skinOutcome.value;
        nextSeason = normalizeSeasonKey(analysis.personalColor);
        nextHex = analysis.skinToneHex || skinToneHex;
        portraitUrl = analysis.singleFacePortraitDataUrl || resizedUrl;
        const mst = findClosestMstFromHex(nextHex);
        const swatch = getMstSwatch(mst.level, mst.undertone);

        await saveMemorizedFaceIdentity(
          {
            sourceImageDataUrl: resizedUrl,
            singleFacePortraitDataUrl: portraitUrl,
            lightingMode: 'auto_d65',
            manualFaceBox: null,
            selectedFaceIndex: null,
            analysisSnapshot: {
              ...analysis,
              skinToneHex: nextHex,
              personalColor: nextSeason,
              personalColorLabelKo: SEASON_BEST_SWATCHES[nextSeason].labelKo,
              mstLevel: mst.level,
              mstUndertone: mst.undertone,
              mstCode: swatch.code,
              detectedFaceCount: analysis.detectedFaceCount || 1,
            },
          },
          { expectedOwnerId }
        ).catch(() => {});
        if (!checkMemberUnchanged(expectedOwnerId)) return;

        setPersonalColor(nextSeason);
        setSkinToneHex(nextHex);
        setSeasonChosen(true);
        gotPhotoSkinResult = true;
      }

      let moveToManualStep = !aiAllowed;
      if (aiAllowed) {
        if (aiOutcome.status === 'fulfilled' && aiOutcome.value?.aiSkippedReason) {
          // Server-side consent check disagreed with ours (e.g. withdrawn in a race).
          // Sync local consent state and do not claim only on-device processing occurred.
          const revokedUser: UserProfile = { ...(liveConsent.user ?? user), aiProcessingConsentAt: null };
          syncAiConsentFromUser(revokedUser);
          onUserUpdated(revokedUser);
          moveToManualStep = true;
          setAiSkipReason('withdrawn');
          setAiEstimate(null);
          setBodyFields((prev) => applyWithdrawnConsentBodyState(prev));
        } else if (aiOutcome.status === 'fulfilled' && aiOutcome.value?.estimate) {
          const applied = applyOnboardingPhotoEstimate({
            estimate: aiOutcome.value.estimate,
            bodyEstimate: aiOutcome.value.bodyEstimate ?? null,
            prevGender: gender,
            prevAgeGroup: ageGroup ?? '',
            prevBodyFields: bodyFields,
            prevBodyFatPct: bodyFatPct,
            genderLocked,
            ageGroupLocked,
          });
          setAiEstimate(applied.aiEstimate);
          if (applied.gender !== gender) {
            setGender(applied.gender);
            // Photo guesses never lock gender until the member taps to confirm.
            setGenderConfirmed(false);
          }
          if (applied.accepted) {
            if (applied.estimatedFields.ageGroup) {
              setAgeGroup(applied.ageGroup);
              setAgeGroupTouched(true);
            }
            if (applied.estimatedFields.heightCm) {
              setHeightTouched(true);
            }
            if (applied.estimatedFields.weightKg) {
              setWeightTouched(true);
            }
            if (applied.estimatedFields.bodyFatPct && !hasInitialBodyFat) {
              setBodyFatTouched(true);
            }
          }
          setBodyFields(applied.bodyFields);
          if (
            applied.bodyFatPct !== bodyFatPct &&
            !(applied.accepted && hasInitialBodyFat && applied.estimatedFields.bodyFatPct)
          ) {
            setBodyFatPct(applied.bodyFatPct);
          }
        } else if (aiOutcome.status === 'rejected') {
          const raw = aiOutcome.reason instanceof Error ? aiOutcome.reason.message : '';
          analysisErrorMsg =
            localizeApiMessage(raw, lang) ||
            tx(lang, BODY_ESTIMATE_FIELD_COPY.failed.ko, BODY_ESTIMATE_FIELD_COPY.failed.en);
          setAiEstimate(null);
          setBodyFields((prev) => applyFailedAnalysisBodyState(prev));
          setErrorMsg(analysisErrorMsg);
        } else {
          setAiEstimate(null);
          setBodyFields((prev) => applyPhotoBodyEstimate(null, prev));
        }
      }

      setFacePhotoUrl(portraitUrl);
      if (skinSucceeded || aiSucceeded) {
        setPhotoAnalyzed(true);
        triggerHaptic('medium');
      } else {
        setPhotoAnalyzed(false);
        if (!analysisErrorMsg) {
          setErrorMsg(analysisFallbackMsg);
        }
      }

      if (moveToManualStep) {
        // AI body estimation did not run: keep on-device skin tone locally and move to manual entry.
        if (gotPhotoSkinResult) {
          const mst = findClosestMstFromHex(nextHex);
          const swatch = getMstSwatch(mst.level, mst.undertone);
          const nextSeasonMeta = SEASON_BEST_SWATCHES[nextSeason] || SEASON_BEST_SWATCHES.autumn_warm;
          const savedSkin = saveStoredSkinProfile(
            {
              skinToneHex: nextHex,
              personalColor: nextSeason,
              personalColorLabelKo: nextSeasonMeta.labelKo,
              mstLevel: mst.level,
              mstUndertone: mst.undertone,
              mstCode: swatch.code,
              ...(portraitUrl ? { portraitDataUrl: portraitUrl } : {}),
            },
            { expectedOwnerId }
          );
          if (!savedSkin) {
            showAccountChanged();
            return;
          }
          if (!checkMemberUnchanged(expectedOwnerId)) return;
          patchAvatarSpec({
            appearance: {
              skinToneHex: nextHex,
              personalColor: nextSeason,
              mstLevel: mst.level,
              mstUndertone: mst.undertone,
              ...(portraitUrl ? { facePhotoUrl: portraitUrl } : {}),
            },
          });
        }
        setStep('identity_body');
      }
    } catch (err) {
      if (!checkMemberUnchanged(expectedOwnerId)) return;
      const raw = err instanceof Error ? err.message : '';
      setErrorMsg(localizeApiMessage(raw, lang) || analysisFallbackMsg);
    } finally {
      setAnalyzingPhoto(false);
    }
  };

  const handleSelectQuickSeason = (card: (typeof SEASON_QUICK_CARDS)[number]) => {
    triggerHaptic('selection');
    setPersonalColor(card.key);
    setSkinToneHex(card.hex);
    setSeasonChosen(true);
    markDraftStepDirty('photo_capture');
  };

  const handleDefer = async () => {
    if (saving) return;
    const expectedOwnerId = getCurrentDeviceMemberId();
    if (!checkMemberUnchanged(expectedOwnerId)) return;
    triggerHaptic('selection');
    setErrorMsg('');
    setDeferFailed(false);
    setSaving(true);
    try {
      const res = await saveOnboardingProgress({
        status: 'deferred',
        currentStep: step,
      });
      if (!checkMemberUnchanged(expectedOwnerId)) return;
      if (!isConfirmedOnboardingSaveResponse(res, user.id)) {
        showSaveUnconfirmed();
        setDeferFailed(true);
        return;
      }
      clearAllDraftState();
      onUserUpdated(res.user as unknown as UserProfile);
      onDeferred(res.user as unknown as UserProfile);
    } catch {
      if (!checkMemberUnchanged(expectedOwnerId)) return;
      showSaveUnconfirmed();
      setDeferFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const handleCloseWithoutSaving = () => {
    if (saving) return;
    clearAllDraftState();
    setDeferFailed(false);
    setErrorMsg('');
    onDeferred();
  };

  const handleBack = () => {
    if (saving || stepIndex <= 0) return;
    triggerHaptic('selection');
    setErrorMsg('');
    setDeferFailed(false);
    setGenderError('');
    setStep(ONBOARDING_STEP_KEYS[stepIndex - 1] as OnboardingStepKey);
  };

  const handleContinue = async () => {
    if (saving || analyzingPhoto) return;
    const expectedOwnerId = getCurrentDeviceMemberId();
    if (!checkMemberUnchanged(expectedOwnerId)) return;
    setErrorMsg('');
    setDeferFailed(false);
    setGenderError('');
    setSaving(true);
    try {
      if (step === 'photo_capture') {
        const res = await saveOnboardingProgress({
          status: 'in_progress',
          currentStep: 'identity_body',
          ...resolveOnboardingSeasonPatch(seasonChosen, personalColor, skinToneHex),
          stepsPatch: { photo_capture: photoAnalyzed ? 'photo' : 'manual' },
        });
        if (!checkMemberUnchanged(expectedOwnerId)) return;
        if (!isConfirmedOnboardingSaveResponse(res, user.id)) {
          showSaveUnconfirmed();
          return;
        }
        if (seasonChosen) {
          const mst = findClosestMstFromHex(skinToneHex);
          const swatch = getMstSwatch(mst.level, mst.undertone);
          const savedSkin = saveStoredSkinProfile(
            {
              skinToneHex,
              personalColor,
              personalColorLabelKo: seasonMeta.labelKo,
              mstLevel: mst.level,
              mstUndertone: mst.undertone,
              mstCode: swatch.code,
              ...(facePhotoUrl ? { portraitDataUrl: facePhotoUrl } : {}),
            },
            { expectedOwnerId }
          );
          if (!savedSkin) {
            showAccountChanged();
            return;
          }
          if (!checkMemberUnchanged(expectedOwnerId)) return;
          patchAvatarSpec({
            appearance: {
              skinToneHex,
              personalColor,
              mstLevel: mst.level,
              mstUndertone: mst.undertone,
              ...(facePhotoUrl ? { facePhotoUrl: facePhotoUrl } : {}),
            },
          });
        } else if (facePhotoUrl) {
          patchAvatarSpec({
            appearance: {
              facePhotoUrl,
            },
          });
        }
        clearDraftStep('photo_capture');
        onUserUpdated(res.user as unknown as UserProfile);
        triggerHaptic('selection');
        setStep('identity_body');
        return;
      }

      if (step === 'identity_body') {
        const genderPatch = resolveOnboardingGenderPatch(gender, genderConfirmed);
        if (!genderPatch) {
          setGenderError(
            tx(lang, ONBOARDING_GENDER_REQUIRED_COPY.ko, ONBOARDING_GENDER_REQUIRED_COPY.en)
          );
          genderMaleBtnRef.current?.focus();
          genderMaleBtnRef.current?.scrollIntoView?.({ block: 'nearest' });
          return;
        }
        const parsed = parseOnboardingBodyFields(bodyFields);
        const hasHeightInput = bodyFields.heightInput.trim().length > 0;
        const hasWeightInput = bodyFields.weightInput.trim().length > 0;
        const invalidNewHeight = hasHeightInput && heightTouched && parsed.heightCm === null;
        const invalidNewWeight = hasWeightInput && weightTouched && parsed.weightKg === null;
        if (invalidNewHeight || invalidNewWeight) {
          setErrorMsg(
            invalidNewHeight
              ? formatBodyLimitMessage('heightCm', lang)
              : formatBodyLimitMessage('weightKg', lang)
          );
          if (invalidNewHeight) {
            heightInputRef.current?.focus();
          } else {
            weightInputRef.current?.focus();
          }
          return;
        }
        const confirmedGender = genderPatch.gender;
        const confirmedInbody = classifyInBodyType({
          gender: confirmedGender,
          heightCm: parsed.heightCm ?? currentDemographicDefaults.heightCm,
          weightKg: parsed.weightKg ?? currentDemographicDefaults.weightKg,
          bodyFatPct,
          ageGroup: displayAgeGroup,
        });
        const identityPayload = buildOnboardingIdentityPatch({
          genderPatch,
          ageGroup,
          ageGroupTouched,
          bodyFields,
          bodyFatPct,
          bodyFatTouched,
          heightTouched,
          weightTouched,
          canonicalBodyShape: confirmedInbody.canonicalBodyShape,
          inbodyKey: confirmedInbody.key,
        });
        const res = await saveOnboardingProgress({
          status: 'in_progress',
          currentStep: 'closet_seed',
          ...identityPayload,
          ...resolveOnboardingSeasonPatch(seasonChosen, personalColor, skinToneHex),
          stepsPatch: { photo_capture: photoAnalyzed ? 'photo' : 'manual', identity_body: true },
        });
        if (!checkMemberUnchanged(expectedOwnerId)) return;
        if (!isConfirmedOnboardingSaveResponse(res, user.id)) {
          showSaveUnconfirmed();
          return;
        }
        const savedConfirmedSkin = saveStoredSkinProfile(
          {
            gender: confirmedGender,
            genderConfirmed: true,
            ...resolveOnboardingSeasonPatch(seasonChosen, personalColor, skinToneHex),
            ...(seasonChosen ? { personalColorLabelKo: seasonMeta.labelKo } : {}),
          },
          { expectedOwnerId }
        );
        if (!savedConfirmedSkin) {
          showAccountChanged();
          return;
        }
        const sentHeight = typeof identityPayload.heightCm === 'number';
        const sentWeight = typeof identityPayload.weightKg === 'number';
        const sentBodyFat = typeof identityPayload.bodyFatPct === 'number';
        const hasExistingHeight =
          typeof user.heightCm === 'number' && Number.isFinite(user.heightCm) && user.heightCm > 0;
        const hasExistingWeight =
          typeof user.weightKg === 'number' && Number.isFinite(user.weightKg) && user.weightKg > 0;
        const hasAnyBodyChoice = sentHeight || sentWeight || sentBodyFat;
        const resolvedFitHeight = sentHeight
          ? identityPayload.heightCm!
          : hasExistingHeight
            ? Math.round(user.heightCm!)
            : currentDemographicDefaults.heightCm;
        const resolvedFitWeight = sentWeight
          ? identityPayload.weightKg!
          : hasExistingWeight
            ? Math.round(user.weightKg!)
            : currentDemographicDefaults.weightKg;
        saveStoredBodySpec({
          gender: confirmedGender,
          genderConfirmed: true,
          heightCm: resolvedFitHeight,
          weightKg: resolvedFitWeight,
          ...(sentBodyFat ? { bodyFatPct } : {}),
          ...(hasAnyBodyChoice
            ? {
                inbodyType: confirmedInbody.key,
                bodyShape: confirmedInbody.parametricBodyShape as BodyShapeKey,
                shoulderScale: confirmedInbody.morphScales.shoulderScale,
                waistScale: confirmedInbody.morphScales.waistScale,
                hipScale: confirmedInbody.morphScales.hipScale,
              }
            : {}),
        });
        patchAvatarSpec({
          framePreset: confirmedGender === 'female' ? 'feminine' : 'masculine',
          ...(hasAnyBodyChoice
            ? { archetypePreset: confirmedInbody.archetypePreset as AvatarArchetypePreset }
            : {}),
          anthropometrics: {
            heightCm: resolvedFitHeight,
            weightKg: resolvedFitWeight,
            heightEstimated: !sentHeight && !hasExistingHeight,
            weightEstimated: !sentWeight && !hasExistingWeight,
            ...(hasAnyBodyChoice
              ? {
                  shoulderScale: confirmedInbody.morphScales.shoulderScale,
                  chestScale: confirmedInbody.morphScales.chestScale,
                  waistScale: confirmedInbody.morphScales.waistScale,
                  abdomenScale: confirmedInbody.morphScales.abdomenScale,
                  hipScale: confirmedInbody.morphScales.hipScale,
                  armMassScale: confirmedInbody.morphScales.armMassScale,
                  legMassScale: confirmedInbody.morphScales.legMassScale,
                }
              : {}),
          },
        });
        clearDraftStep('identity_body');
        onUserUpdated(res.user as unknown as UserProfile);
        triggerHaptic('selection');
        setStep('closet_seed');
        return;
      }

      if (step === 'closet_seed') {
        if (closetChoice === 'capsule') {
          if (!stylePickerConfirmed) {
            setSaving(false);
            triggerHaptic('selection');
            setStylePickerMode('continue');
            return;
          }
          const res = await importOnboardingStarterCapsule({
            ...starterProfile,
            style: starterStyle,
          });
          if (!checkMemberUnchanged(expectedOwnerId)) return;
          if (!isConfirmedOnboardingSaveResponse(res, user.id)) {
            showSaveUnconfirmed();
            return;
          }
          clearDraftStep('closet_seed');
          onUserUpdated(res.user as unknown as UserProfile);
          onClosetSeeded?.();
        } else {
          const res = await saveOnboardingProgress({
            status: 'in_progress',
            currentStep: 'first_tryon',
            stepsPatch: { closet_seed: closetChoice },
          });
          if (!checkMemberUnchanged(expectedOwnerId)) return;
          if (!isConfirmedOnboardingSaveResponse(res, user.id)) {
            showSaveUnconfirmed();
            return;
          }
          clearDraftStep('closet_seed');
          onUserUpdated(res.user as unknown as UserProfile);
        }
        triggerHaptic('selection');
        setStep('first_tryon');
        return;
      }

      // Step 4: Final completion -> reveal Closet / Outfits workspace
      const res = await completeOnboardingFlow({
        photo_capture: photoAnalyzed ? 'photo' : 'manual',
        identity_body: true,
        closet_seed: closetChoice,
        ...(closetChoice === 'capsule' ? { starter_style: starterStyle } : {}),
        first_tryon: true,
      });
      if (!checkMemberUnchanged(expectedOwnerId)) return;
      if (!isConfirmedOnboardingSaveResponse(res, user.id)) {
        showSaveUnconfirmed();
        return;
      }
      clearAllDraftState();
      onUserUpdated(res.user as unknown as UserProfile);
      trackProductEvent('onboarding_complete', {
        closetChoice,
        photoMode: photoAnalyzed ? 'photo' : 'manual',
      });
      triggerHaptic('medium');
      onCompleted({
        user: res.user as unknown as UserProfile,
        nextAction: closetChoice === 'upload' ? 'open_add_garment' : 'open_outfits',
      });
    } catch (err) {
      if (!checkMemberUnchanged(expectedOwnerId)) return;
      if (isUnconfirmedSaveError(err)) {
        showSaveUnconfirmed();
        return;
      }
      const raw = err instanceof Error ? err.message : '';
      setErrorMsg(
        localizeApiMessage(raw, lang) ||
          tx(lang, ONBOARDING_SAVE_UNCONFIRMED_COPY.ko, ONBOARDING_SAVE_UNCONFIRMED_COPY.en)
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmStarterStyle = async (pickedStyle: StarterStyleKey) => {
    const mode = stylePickerMode;
    setStarterStyle(pickedStyle);
    setStylePickerConfirmed(true);
    setClosetChoice('capsule');
    markDraftStepDirty('closet_seed');

    if (mode !== 'continue') {
      setStylePickerMode('closed');
      return;
    }

    if (saving) return;
    const expectedOwnerId = getCurrentDeviceMemberId();
    if (!checkMemberUnchanged(expectedOwnerId)) {
      setStylePickerMode('closed');
      return;
    }
    setErrorMsg('');
    setDeferFailed(false);
    setSaving(true);
    try {
      const res = await importOnboardingStarterCapsule({
        ...starterProfile,
        style: pickedStyle,
      });
      if (!checkMemberUnchanged(expectedOwnerId)) {
        setStylePickerMode('closed');
        return;
      }
      if (!isConfirmedOnboardingSaveResponse(res, user.id)) {
        showSaveUnconfirmed();
        setStylePickerMode('closed');
        return;
      }
      clearDraftStep('closet_seed');
      onUserUpdated(res.user as unknown as UserProfile);
      onClosetSeeded?.();
      setStylePickerMode('closed');
      triggerHaptic('selection');
      setStep('first_tryon');
    } catch (err) {
      if (!checkMemberUnchanged(expectedOwnerId)) {
        setStylePickerMode('closed');
        return;
      }
      if (isUnconfirmedSaveError(err)) {
        showSaveUnconfirmed();
        setStylePickerMode('closed');
        return;
      }
      const raw = err instanceof Error ? err.message : '';
      setErrorMsg(
        localizeApiMessage(raw, lang) ||
          tx(lang, ONBOARDING_SAVE_UNCONFIRMED_COPY.ko, ONBOARDING_SAVE_UNCONFIRMED_COPY.en)
      );
      setStylePickerMode('closed');
    } finally {
      setSaving(false);
    }
  };

  const primaryCtaLabel = (() => {
    if (saving) return tx(lang, '저장 중...', 'Saving...');
    if (analyzingPhoto) return tx(lang, 'AI가 사진과 체형을 분석하는 중...', 'Analyzing photo & build...');
    if (step === 'photo_capture') {
      return photoAnalyzed
        ? tx(lang, '파악된 프로필 확인하고 계속', 'Review Detected Profile')
        : tx(lang, '사진 없이 직접 입력하기', 'Skip Photo & Enter Manually');
    }
    if (step === 'identity_body') {
      return genderLocked
        ? tx(lang, '체형 저장하고 계속', 'Save & Continue')
        : tx(lang, '프로필 확정하고 계속', 'Confirm & Continue');
    }
    if (step === 'closet_seed') {
      if (closetChoice === 'capsule') {
        return stylePickerConfirmed
          ? tx(lang, `${starterStyleMeta.ko} 6벌 담고 계속`, `Add ${starterStyleMeta.en} (6) & Continue`)
          : tx(lang, '기본 옷 스타일 고르기', 'Choose Starter Style');
      }
      if (closetChoice === 'upload') {
        return tx(lang, '내 옷 등록 준비하고 계속', 'Continue to Upload');
      }
      return tx(lang, '빈 옷장으로 계속', 'Continue with Empty Closet');
    }
    return closetChoice === 'upload'
      ? tx(lang, '옷장 열고 첫 옷 등록하기', 'Open Closet & Add Garment')
      : tx(lang, '내 옷장 열기', 'Open My Atelier');
  })();

  const closetSummaryLabel =
    closetChoice === 'capsule'
      ? tx(lang, `${starterStyleMeta.ko} 기본 옷 6벌`, `${starterStyleMeta.en} Starter Set (6)`)
      : closetChoice === 'upload'
        ? tx(lang, '내 옷 사진 1장 등록', 'Upload My Own Garment')
        : tx(lang, '빈 옷장으로 시작', 'Empty Closet');

  const bfMin = displayGender === 'female' ? 12 : 5;
  const bfMax = displayGender === 'female' ? 40 : 34;
  const bodyStepSubtitle = getOnboardingBodyStepSubtitle(bodyFields.source);
  const metricNote =
    bodyFields.source === 'photo_estimate'
      ? {
          kind: 'prefilled' as const,
          text: tx(lang, BODY_ESTIMATE_FIELD_COPY.prefilled.ko, BODY_ESTIMATE_FIELD_COPY.prefilled.en),
        }
      : bodyFields.source === 'photo_unavailable'
        ? {
            kind: 'unavailable' as const,
            text: tx(
              lang,
              BODY_ESTIMATE_FIELD_COPY.unavailable.ko,
              BODY_ESTIMATE_FIELD_COPY.unavailable.en
            ),
          }
        : bodyFields.source === 'consent_declined'
          ? {
              kind: 'declined' as const,
              text: tx(lang, BODY_ESTIMATE_FIELD_COPY.declined.ko, BODY_ESTIMATE_FIELD_COPY.declined.en),
            }
          : bodyFields.source === 'consent_withdrawn'
            ? {
                kind: 'withdrawn' as const,
                text: tx(
                  lang,
                  BODY_ESTIMATE_FIELD_COPY.withdrawn.ko,
                  BODY_ESTIMATE_FIELD_COPY.withdrawn.en
                ),
              }
            : bodyFields.source === 'consent_unverified'
              ? {
                  kind: 'unverified' as const,
                  text: tx(
                    lang,
                    BODY_ESTIMATE_FIELD_COPY.unverified.ko,
                    BODY_ESTIMATE_FIELD_COPY.unverified.en
                  ),
                }
              : bodyFields.source === 'analysis_failed'
                ? {
                    kind: 'failed' as const,
                    text: tx(
                      lang,
                      BODY_ESTIMATE_FIELD_COPY.failed.ko,
                      BODY_ESTIMATE_FIELD_COPY.failed.en
                    ),
                  }
                : null;

  const sheetNode = (
    <div className="ob-sheet" data-onboarding-step={step}>
      {/* Top Minimal Header */}
      <div className="ob-header">
        <div className="ob-header-left">
          {stepIndex > 0 ? (
            <button
              type="button"
              className="ob-icon-btn"
              onClick={handleBack}
              aria-label={tx(lang, '이전 단계', 'Previous step')}
              disabled={saving}
            >
              <ArrowLeft size={16} />
            </button>
          ) : (
            <BrandLogo effectiveTheme={effectiveTheme} className="ob-brand-logo" />
          )}
        </div>
        <button
          id="onboarding-defer-btn"
          type="button"
          className="ob-defer-btn"
          onClick={() => void handleDefer()}
          disabled={saving}
        >
          {tx(lang, '나중에 하기', 'Skip for Now')}
        </button>
      </div>

      {/* 4-Segment Hairline Progress */}
      <div className="ob-progress-track" aria-hidden="true">
        {ONBOARDING_STEP_KEYS.map((key, idx) => (
          <div
            key={key}
            className={`ob-progress-seg ${
              idx < stepIndex ? 'is-done' : idx === stepIndex ? 'is-active' : ''
            }`}
          />
        ))}
      </div>

      {/* Scrollable Step Body */}
      <div className="ob-body" ref={bodyRef}>
        {/* STEP 1: PHOTO FIRST (AI PRE-ANALYSIS FOR GENDER, AGE, INBODY & SKIN TONE) */}
        {step === 'photo_capture' && (
          <>
            <div className="ob-step-head">
              <span className="ob-kicker">STEP 01 / 04</span>
              <h2 id="ob-step-title" className="ob-title">
                {tx(lang, '먼저 사진 1장으로 시작할까요?', 'Start with One Photo')}
              </h2>
              <p className="ob-subtitle">
                {tx(
                  lang,
                  '사진 1장을 올리면 피부톤을 분석하고, AI 처리에 동의하면 사진에서 추정할 수 있을 때 성별·연령대·키·몸무게·체지방률과 체형을 미리 채워 드려요. 다음 단계에서 직접 입력하거나 바로 고칠 수 있어요.',
                  'Upload one photo to analyze skin tone and, with AI consent, prefill your gender, age group, height, weight, body fat, and build when the photo allows it. You can enter or edit every value next.'
                )}
              </p>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => void handlePhotoFileSelected(e)}
            />

            <button
              id="onboarding-photo-capture-btn"
              type="button"
              className={`ob-hero-card ${photoAnalyzed ? 'is-selected' : ''}`}
              disabled={analyzingPhoto}
              onClick={() => {
                triggerHaptic('selection');
                fileInputRef.current?.click();
              }}
            >
              <div className="ob-hero-card-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div className="ob-photo-preview-box">
                    {analyzingPhoto ? (
                      <Loader2 size={22} className="hig-spin" />
                    ) : facePhotoUrl ? (
                      <img src={facePhotoUrl} alt={tx(lang, '내 사진', 'Your photo')} />
                    ) : (
                      <Camera size={22} />
                    )}
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.9rem', fontWeight: 660 }}>
                        {analyzingPhoto
                          ? tx(lang, '피부톤 · 인바디 체형 분석 중...', 'Analyzing tone & build...')
                          : photoAnalyzed
                            ? tx(lang, '사진 분석 완료 · 다시 선택', 'Photo Analyzed · Change Photo')
                            : tx(lang, '내 사진 1장 선택하기', 'Choose 1 Photo')}
                      </span>
                      <span className="ob-badge-mono">{tx(lang, '추천', 'Recommended')}</span>
                    </div>
                    <p className="ob-subtitle" style={{ marginTop: 4, fontSize: '0.76rem' }}>
                      {tx(
                        lang,
                        '자연광 전신 사진 권장 (전신이 보여야 키·몸무게 추정)',
                        'Full-body photo in natural light recommended (full body needed to estimate height & weight)'
                      )}
                    </p>
                  </div>
                </div>
              </div>
              <span className="ob-micro-hint">
                <Lock size={11} />
                {tx(
                  lang,
                  '사진은 기기에만 보관되며 서버에 저장하지 않아요. 동의한 경우에만 프로필·체형 추정과 실사 피팅에 일시 전송돼요.',
                  'Your photo stays on your device and is never stored on our servers. It is sent transiently only with your consent for profile and body estimation and realistic try-on.'
                )}
              </span>
            </button>

            {photoAnalyzed && (
              <div className="ob-ai-result-card" data-onboarding-ai-preview="true">
                <div className="ob-label-row">
                  <span className="ob-label">
                    <Sparkles size={12} style={{ display: 'inline', marginRight: 5 }} />
                    {tx(lang, 'AI 사전 파악 결과', 'AI Pre-Analysis Preview')}
                  </span>
                  <span className="ob-micro-hint">
                    {tx(lang, '다음 단계에서 미세조정', 'Fine-tune next')}
                  </span>
                </div>
                <div className="ob-ai-chip-row">
                  <span className="ob-meta-chip">
                    {gender === 'female'
                      ? tx(lang, '여성', 'Female')
                      : gender === 'male'
                        ? tx(lang, '남성', 'Male')
                        : tx(lang, '성별 미선택', 'Gender not set')}
                  </span>
                  <span className="ob-meta-chip">{ageGroupLabel}</span>
                  {bodyFields.source === 'photo_estimate' &&
                    parsedHeightCm !== null &&
                    parsedWeightKg !== null && (
                      <>
                        <span className="ob-meta-chip">
                          {parsedHeightCm}cm · {parsedWeightKg}kg
                        </span>
                        <span className="ob-meta-chip">
                          {isEn ? inbody.labelEn : inbody.labelKo} · BMI {inbody.bmi.toFixed(1)}
                        </span>
                      </>
                    )}
                  <span className="ob-meta-chip">
                    <span className="ob-swatch-dot" style={{ width: 11, height: 11, background: skinToneHex }} />
                    {isEn ? seasonMeta.labelEn : seasonMeta.labelKo}
                  </span>
                </div>
                {bodyFields.source === 'photo_estimate' && (
                  <p className="ob-inbody-caption" data-onboarding-estimate-note="prefilled">
                    {tx(lang, BODY_ESTIMATE_FIELD_COPY.prefilled.ko, BODY_ESTIMATE_FIELD_COPY.prefilled.en)}
                  </p>
                )}
                {aiEstimate && bodyFields.source === 'photo_estimate' && (
                  <p className="ob-inbody-caption">
                    {isEn ? aiEstimate.summaryEn : aiEstimate.summaryKo}
                  </p>
                )}
                {bodyFields.source === 'photo_unavailable' && aiSkipReason === 'none' && (
                  <p className="ob-inbody-caption" data-onboarding-estimate-note="unavailable">
                    {tx(
                      lang,
                      BODY_ESTIMATE_FIELD_COPY.unavailableNextStep.ko,
                      BODY_ESTIMATE_FIELD_COPY.unavailableNextStep.en
                    )}
                  </p>
                )}
                {aiSkipReason === 'declined' && (
                  <p className="ob-inbody-caption" data-onboarding-ai-skipped="true">
                    {tx(lang, BODY_ESTIMATE_FIELD_COPY.declined.ko, BODY_ESTIMATE_FIELD_COPY.declined.en)}
                  </p>
                )}
                {aiSkipReason === 'withdrawn' && (
                  <p className="ob-inbody-caption" data-onboarding-ai-skipped="withdrawn">
                    {tx(lang, BODY_ESTIMATE_FIELD_COPY.withdrawn.ko, BODY_ESTIMATE_FIELD_COPY.withdrawn.en)}
                  </p>
                )}
                {aiSkipReason === 'unverified' && (
                  <p className="ob-inbody-caption" data-onboarding-ai-skipped="unverified">
                    {tx(lang, BODY_ESTIMATE_FIELD_COPY.unverified.ko, BODY_ESTIMATE_FIELD_COPY.unverified.en)}
                  </p>
                )}
              </div>
            )}

            {hasSeasonSelection && (
              <div className="ob-palette-bar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="ob-swatch-dot" style={{ background: skinToneHex }} />
                  <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                    {isEn ? seasonMeta.labelEn : seasonMeta.labelKo}
                  </span>
                </div>
                <div className="ob-swatch-row" aria-label={tx(lang, '추천 컬러 팔레트', 'Recommended palette')}>
                  {seasonMeta.colors.slice(0, 5).map((swatch) => (
                    <span
                      key={swatch.hex}
                      className="ob-swatch-dot"
                      style={{ background: swatch.hex }}
                      title={isEn ? swatch.nameEn : swatch.name}
                    />
                  ))}
                </div>
              </div>
            )}

            {!photoAnalyzed && (
              <div className="ob-section">
                <span className="ob-label">
                  {tx(lang, '지금 사진이 없다면 · 4계절 톤 빠른 선택', 'No photo handy? Pick a season')}
                </span>
                <div className="ob-season-grid">
                  {SEASON_QUICK_CARDS.map((card) => (
                    <button
                      key={card.key}
                      type="button"
                      data-onboarding-season={card.key}
                      aria-pressed={hasSeasonSelection && personalColor === card.key}
                      className={`ob-season-btn ${hasSeasonSelection && personalColor === card.key ? 'is-selected' : ''}`}
                      onClick={() => handleSelectQuickSeason(card)}
                    >
                      <span className="ob-swatch-dot" style={{ background: card.hex }} />
                      <span>{tx(lang, card.ko, card.en)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* STEP 2: FINE-TUNE GENDER, AGE GROUP & INBODY 2D MATRIX */}
        {step === 'identity_body' && (
          <>
            <div className="ob-step-head">
              <span className="ob-kicker">STEP 02 / 04</span>
              <h2 id="ob-step-title" className="ob-title">
                {tx(lang, '파악된 프로필과 인바디 체형을 맞춰주세요', 'Fine-Tune Profile & InBody')}
              </h2>
              <p className="ob-subtitle" data-onboarding-body-source={bodyFields.source}>
                {tx(lang, bodyStepSubtitle.ko, bodyStepSubtitle.en)}
              </p>
            </div>

            {/* Compact Photo + Skin Tone Identity Strip (Replaces old 2D SVG!) */}
            <div className="ob-identity-strip">
              <div className="ob-identity-strip-left">
                {facePhotoUrl ? (
                  <img
                    src={facePhotoUrl}
                    alt={tx(lang, '프로필 사진', 'Profile portrait')}
                    className="ob-avatar-thumb"
                  />
                ) : (
                  <div className="ob-avatar-monogram" style={{ background: skinToneHex }}>
                    {gender === 'female' ? 'F' : gender === 'male' ? 'M' : '–'}
                  </div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.82rem', fontWeight: 650 }}>
                    {hasSeasonSelection
                      ? isEn
                        ? seasonMeta.labelEn
                        : seasonMeta.labelKo
                      : tx(lang, '톤 미선택', 'Tone not set')}{' '}
                    · {isEn ? inbody.labelEn : inbody.labelKo}
                  </div>
                  <div className="ob-micro-hint">
                    {tx(
                      lang,
                      '캐릭터 생성 · 가상 피팅 체형 기준에 반영됩니다',
                      'Used directly for AI character & virtual try-on proportions'
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Gender (Prefilled & Permanently Locked Once Confirmed) */}
            <div className="ob-section">
              <div className="ob-label-row">
                <span className="ob-label">{tx(lang, '성별', 'Gender')}</span>
                {genderLocked ? (
                  <span className="ob-lock-pill">
                    <Lock size={11} />
                    {tx(lang, '확정됨 · 변경 불가', 'Locked')}
                  </span>
                ) : (
                  <span className="ob-micro-hint">
                    {aiEstimate && !genderConfirmed
                      ? tx(
                          lang,
                          '사진에서 자동 감지 · 탭해서 확정해 주세요',
                          'Detected from photo · Tap to confirm'
                        )
                      : aiEstimate
                        ? tx(lang, '사진에서 자동 감지 · 확정 후 변경 불가', 'Detected from photo · Permanent')
                        : tx(lang, '확정 후 변경 불가', 'Permanent once confirmed')}
                  </span>
                )}
              </div>
              <div className="ob-segmented" role="radiogroup" aria-label={tx(lang, '성별', 'Gender')}>
                <button
                  ref={genderMaleBtnRef}
                  type="button"
                  role="radio"
                  aria-checked={gender === 'male'}
                  data-onboarding-gender="male"
                  disabled={genderLocked && gender !== 'male'}
                  className={`ob-seg-btn ${gender === 'male' ? 'is-active' : ''}`}
                  onClick={() => handleSelectGender('male')}
                >
                  {tx(lang, '남성', 'Male')}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={gender === 'female'}
                  data-onboarding-gender="female"
                  disabled={genderLocked && gender !== 'female'}
                  className={`ob-seg-btn ${gender === 'female' ? 'is-active' : ''}`}
                  onClick={() => handleSelectGender('female')}
                >
                  {tx(lang, '여성', 'Female')}
                </button>
              </div>
              {genderError && (
                <p className="ob-error-note" role="alert" data-onboarding-gender-error="true">
                  {genderError}
                </p>
              )}
            </div>

            {/* Age Group */}
            <div className="ob-section">
              <div className="ob-label-row">
                <span className="ob-label">{tx(lang, '연령대', 'Age Group')}</span>
                <span className="ob-micro-hint">
                  {tx(lang, '스타일 · 소비 추천 기준', 'Personalizes style & curation')}
                </span>
              </div>
              <div className="ob-age-grid">
                {ONBOARDING_AGE_GROUP_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    data-onboarding-age={opt.key}
                    aria-pressed={ageGroup === opt.key}
                    className={`ob-pill-choice ${ageGroup === opt.key ? 'is-selected' : ''}`}
                    onClick={() => handleSelectAgeGroup(opt.key)}
                  >
                    {tx(lang, opt.ko, opt.en)}
                  </button>
                ))}
              </div>
            </div>

            {/* Interactive InBody 2D Matrix Chart */}
            <InBodyMatrixChart
              gender={displayGender}
              heightCm={effectiveHeightCm}
              weightKg={effectiveWeightKg}
              bodyFatPct={bodyFatPct}
              ageGroup={displayAgeGroup}
              lang={lang}
              onSelectCell={handleSelectInBodyCell}
            />

            {/* Height, Weight & Body Fat % Fine-Tune Steppers */}
            <div className="ob-metric-grid">
              {metricNote && (
                <p
                  id="onboarding-body-estimate-note"
                  className="ob-metric-note"
                  data-onboarding-estimate-note={metricNote.kind}
                >
                  {metricNote.text}
                </p>
              )}
              <div className="ob-metric-card">
                <label className="ob-label" htmlFor="onboarding-height-input">
                  {tx(lang, '신장', 'Height')}
                </label>
                <div className="ob-metric-control">
                  <button
                    type="button"
                    className="ob-stepper-btn"
                    aria-label={tx(lang, '신장 1cm 감소', 'Decrease height')}
                    onClick={() => handleNudgeHeight(-1)}
                  >
                    −
                  </button>
                  <div className="ob-metric-input-wrap">
                    <input
                      ref={heightInputRef}
                      id="onboarding-height-input"
                      data-onboarding-height-input="true"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={3}
                      placeholder={String(Math.round(currentDemographicDefaults.heightCm))}
                      className={`ob-metric-input ${bodyFields.heightInput ? '' : 'is-empty'}`}
                      value={bodyFields.heightInput}
                      aria-label={tx(lang, '신장 (cm)', 'Height (cm)')}
                      aria-describedby={metricNote ? 'onboarding-body-estimate-note' : undefined}
                      onChange={(e) => handleHeightTextChange(e.target.value)}
                    />
                    <span className="ob-metric-unit" aria-hidden="true">
                      cm
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ob-stepper-btn"
                    aria-label={tx(lang, '신장 1cm 증가', 'Increase height')}
                    onClick={() => handleNudgeHeight(1)}
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="ob-metric-card">
                <label className="ob-label" htmlFor="onboarding-weight-input">
                  {tx(lang, '체중', 'Weight')}
                </label>
                <div className="ob-metric-control">
                  <button
                    type="button"
                    className="ob-stepper-btn"
                    aria-label={tx(lang, '체중 1kg 감소', 'Decrease weight')}
                    onClick={() => handleNudgeWeight(-1)}
                  >
                    −
                  </button>
                  <div className="ob-metric-input-wrap">
                    <input
                      ref={weightInputRef}
                      id="onboarding-weight-input"
                      data-onboarding-weight-input="true"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={3}
                      placeholder={String(Math.round(currentDemographicDefaults.weightKg))}
                      className={`ob-metric-input ${bodyFields.weightInput ? '' : 'is-empty'}`}
                      value={bodyFields.weightInput}
                      aria-label={tx(lang, '체중 (kg)', 'Weight (kg)')}
                      aria-describedby={metricNote ? 'onboarding-body-estimate-note' : undefined}
                      onChange={(e) => handleWeightTextChange(e.target.value)}
                    />
                    <span className="ob-metric-unit" aria-hidden="true">
                      kg
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ob-stepper-btn"
                    aria-label={tx(lang, '체중 1kg 증가', 'Increase weight')}
                    onClick={() => handleNudgeWeight(1)}
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="ob-metric-card is-full">
                <div className="ob-label-row">
                  <span className="ob-label">{tx(lang, '체지방률 (인바디 기준)', 'Body Fat % (InBody)')}</span>
                  <span className="ob-metric-value" style={{ fontSize: '0.94rem' }}>
                    {bodyFatPct.toFixed(1)}
                    <span className="ob-metric-unit">
                      %{bodyFatTouched || hasInitialBodyFat ? '' : ` ${tx(lang, '추정', 'estimated')}`}
                    </span>
                  </span>
                </div>
                <input
                  id="onboarding-body-fat-slider"
                  type="range"
                  className="ob-bf-slider"
                  min={bfMin}
                  max={bfMax}
                  step={0.5}
                  value={Math.max(bfMin, Math.min(bfMax, bodyFatPct))}
                  aria-label={tx(lang, '체지방률 미세조정', 'Fine-tune body fat percentage')}
                  onChange={(e) => handleChangeBodyFat(Number(e.target.value))}
                />
              </div>
            </div>
          </>
        )}

        {/* STEP 3: FIRST CLOSET (STYLE-CURATED 6-PIECE HD STARTER WARDROBE) */}
        {step === 'closet_seed' && (
          <>
            <div className="ob-step-head">
              <span className="ob-kicker">STEP 03 / 04</span>
              <h2 id="ob-step-title" className="ob-title">
                {tx(lang, '첫 옷장을 어떻게 시작할까요?', 'How Would You Like to Start?')}
              </h2>
              <p className="ob-subtitle">
                {tx(
                  lang,
                  '원하는 스타일의 기본 옷 6벌을 고르면 바로 가상 피팅을 체험할 수 있어요.',
                  'Pick a starter style to fill 6 studio garments and try on right away.'
                )}
              </p>
            </div>

            <button
              type="button"
              data-onboarding-closet="capsule"
              className={`ob-hero-card ${closetChoice === 'capsule' ? 'is-selected' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setClosetChoice('capsule');
                markDraftStepDirty('closet_seed');
                setStylePickerMode('select');
              }}
            >
              <div className="ob-hero-card-row" style={{ alignItems: 'flex-start' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.88rem', fontWeight: 660 }}>
                      {tx(lang, '기본 옷 6벌로 시작하기', 'Start with 6 Starter Pieces')}
                    </span>
                    <span className="ob-badge-mono">{tx(lang, '스타일 선택', '6 Styles')}</span>
                  </div>
                  <p className="ob-subtitle" style={{ marginTop: 4, fontSize: '0.76rem' }}>
                    {tx(
                      lang,
                      '비즈니스 캐주얼부터 힙합까지 선택 가능 · 설정에서 한 번에 정리할 수 있어요',
                      'Choose from Business Casual to Hip-Hop · One-tap cleanup anytime in Settings'
                    )}
                  </p>
                </div>
                <span className={`ob-radio ${closetChoice === 'capsule' ? 'is-checked' : ''}`}>
                  {closetChoice === 'capsule' && <Check size={12} strokeWidth={2.8} />}
                </span>
              </div>

              <div className="ob-style-trigger-bar">
                <div className="ob-style-trigger-left">
                  <div className="ob-style-swatch-row" aria-hidden="true">
                    {starterStyleMeta.swatches.map((hex) => (
                      <span
                        key={`trigger-${starterStyleMeta.key}-${hex}`}
                        className="ob-style-swatch"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  <span className="ob-style-trigger-name">
                    {isEn ? starterStyleMeta.en : starterStyleMeta.ko}
                  </span>
                </div>
                <span className="ob-style-trigger-action">
                  <span>
                    {stylePickerConfirmed
                      ? tx(lang, '스타일 변경', 'Change Style')
                      : tx(lang, '스타일 고르기', 'Choose Style')}
                  </span>
                  <ChevronRight size={14} aria-hidden="true" />
                </span>
              </div>

              <div className="ob-capsule-grid">
                {starterCapsulePreview.map((item) => (
                  <div key={`${starterStyle}-${item.key}`} className="ob-capsule-tile">
                    <div className="ob-capsule-thumb">
                      <img
                        src={withPublicBaseUrl(item.image_url)}
                        alt={isEn ? item.name_en : item.name}
                        loading="eager"
                        decoding="async"
                      />
                    </div>
                    <span className="ob-capsule-slot">
                      {formatStarterSlotLabel(item.category, lang)}
                    </span>
                  </div>
                ))}
              </div>
            </button>

            <div className="ob-grouped-list">
              <button
                type="button"
                data-onboarding-closet="upload"
                className={`ob-list-row ${closetChoice === 'upload' ? 'is-selected' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setClosetChoice('upload');
                  markDraftStepDirty('closet_seed');
                }}
              >
                <Camera size={20} strokeWidth={1.6} className="ob-list-row-icon" aria-hidden="true" />
                <div className="ob-list-row-text">
                  <div style={{ fontSize: '0.84rem', fontWeight: 620 }}>
                    {tx(lang, '내 옷 사진 1장 바로 올리기', 'Upload 1 Photo of My Own Garment')}
                  </div>
                  <div className="ob-micro-hint" style={{ marginTop: 2 }}>
                    {tx(lang, 'AI 자동 배경 제거 · 카테고리 자동 분류', 'On-device cutout & automatic tagging')}
                  </div>
                </div>
                <span className={`ob-radio ${closetChoice === 'upload' ? 'is-checked' : ''}`}>
                  {closetChoice === 'upload' && <Check size={12} strokeWidth={2.8} />}
                </span>
              </button>

              <button
                type="button"
                data-onboarding-closet="empty"
                className={`ob-list-row ${closetChoice === 'empty' ? 'is-selected' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setClosetChoice('empty');
                  markDraftStepDirty('closet_seed');
                }}
              >
                <Plus size={20} strokeWidth={1.6} className="ob-list-row-icon" aria-hidden="true" />
                <div className="ob-list-row-text">
                  <div style={{ fontSize: '0.84rem', fontWeight: 620 }}>
                    {tx(lang, '빈 옷장으로 직접 시작하기', 'Start with an Empty Closet')}
                  </div>
                  <div className="ob-micro-hint" style={{ marginTop: 2 }}>
                    {tx(lang, '나중에 옷장 탭에서 직접 하나씩 등록', 'Add garments at your own pace later')}
                  </div>
                </div>
                <span className={`ob-radio ${closetChoice === 'empty' ? 'is-checked' : ''}`}>
                  {closetChoice === 'empty' && <Check size={12} strokeWidth={2.8} />}
                </span>
              </button>
            </div>
          </>
        )}

        {/* STEP 4: ATELIER READY SUMMARY (ZERO STICK-FIGURE!) */}
        {step === 'first_tryon' && (
          <>
            <div className="ob-step-head">
              <span className="ob-kicker">STEP 04 / 04 · READY</span>
              <h2 id="ob-step-title" className="ob-title">
                {tx(lang, '나만의 아틀리에가 준비되었습니다', 'Your Atelier Is Ready')}
              </h2>
              <p className="ob-subtitle">
                {tx(
                  lang,
                  '방금 맞춘 인바디 체형과 피부톤을 반영해 캐릭터와 가상 피팅을 바로 열어드립니다.',
                  'Your InBody composition and skin tone are synced for character & virtual try-on.'
                )}
              </p>
            </div>

            <div className="ob-identity-strip">
              <div className="ob-identity-strip-left">
                {facePhotoUrl ? (
                  <img
                    src={facePhotoUrl}
                    alt={tx(lang, '내 프로필 사진', 'Your portrait')}
                    className="ob-avatar-thumb"
                    style={{ width: 54, height: 54 }}
                  />
                ) : (
                  <div
                    className="ob-avatar-monogram"
                    style={{ width: 54, height: 54, background: skinToneHex }}
                  >
                    {gender === 'female' ? 'F' : gender === 'male' ? 'M' : '–'}
                  </div>
                )}
                <div>
                  <div style={{ fontSize: '0.92rem', fontWeight: 680 }}>
                    {isEn ? inbody.labelEn : inbody.labelKo} ·{' '}
                    {hasSeasonSelection
                      ? isEn
                        ? seasonMeta.labelEn
                        : seasonMeta.labelKo
                      : tx(lang, '톤 미선택', 'Tone not set')}
                  </div>
                  <div className="ob-micro-hint" style={{ marginTop: 3 }}>
                    {gender === 'female'
                      ? tx(lang, '여성', 'Female')
                      : gender === 'male'
                        ? tx(lang, '남성', 'Male')
                        : tx(lang, '성별 미선택', 'Gender not set')}{' '}
                    · {ageGroupLabel} · BMI {inbody.bmi.toFixed(1)} · {tx(lang, '체지방', 'BF')} {inbody.bodyFatPct.toFixed(1)}%
                  </div>
                </div>
              </div>
              <span className="ob-badge-mono">READY</span>
            </div>

            {/* Live Starter Capsule Look Preview Stage */}
            <div
              className="ob-summary-card"
              data-onboarding-live-preview="true"
              style={{ gap: 12 }}
            >
              <div className="ob-preview-head">
                <span className="ob-preview-title">
                  {tx(lang, '첫 스타터 코디 미리보기', 'LIVE STARTER LOOK PREVIEW')}
                </span>
                <span className="ob-badge-mono">
                  {isEn ? starterStyleMeta.en : starterStyleMeta.ko}
                </span>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                  gap: 8,
                }}
              >
                {starterCapsulePreview.slice(0, 4).map((piece, idx) => (
                  <div
                    key={`${starterStyle}-${piece.key || idx}`}
                    data-onboarding-preview-piece={idx}
                    style={{
                      borderRadius: 14,
                      background: 'rgba(128, 128, 128, 0.08)',
                      border: '1px solid rgba(128, 128, 128, 0.14)',
                      padding: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 5,
                      textAlign: 'center',
                    }}
                  >
                    <div
                      style={{
                        width: '100%',
                        aspectRatio: '1 / 1',
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.75)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                        padding: 4,
                      }}
                    >
                      <img
                        src={withPublicBaseUrl(piece.image_url)}
                        alt={isEn ? piece.name_en || piece.name : piece.name}
                        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                      />
                    </div>
                    <span
                      style={{
                        fontSize: '0.68rem',
                        fontWeight: 650,
                        lineHeight: 1.2,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        maxWidth: '100%',
                      }}
                    >
                      {formatStarterSlotLabel(piece.category, lang)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="ob-micro-hint" style={{ textAlign: 'center' }}>
                {hasSeasonSelection
                  ? tx(
                      lang,
                      `체형(${effectiveHeightCm}cm · ${effectiveWeightKg}kg)과 ${seasonMeta.labelKo}을 반영해 스튜디오에서 바로 피팅됩니다.`,
                      `Synced to your ${effectiveHeightCm}cm · ${effectiveWeightKg}kg build and ${seasonMeta.labelEn} palette in Studio.`
                    )
                  : tx(
                      lang,
                      `체형(${effectiveHeightCm}cm · ${effectiveWeightKg}kg)을 반영해 스튜디오에서 바로 피팅됩니다.`,
                      `Synced to your ${effectiveHeightCm}cm · ${effectiveWeightKg}kg build in Studio.`
                    )}
              </div>
            </div>

            <div className="ob-summary-card">
              <div className="ob-summary-row">
                <span className="ob-micro-hint">{tx(lang, '인바디 체형', 'InBody Type')}</span>
                <span style={{ fontWeight: 620, fontVariantNumeric: 'tabular-nums' }}>
                  {isEn ? inbody.labelEn : inbody.labelKo} ({effectiveHeightCm}cm
                  {parsedHeightCm !== null ? '' : ` ${tx(lang, '추정', 'estimated')}`} · {effectiveWeightKg}kg
                  {parsedWeightKg !== null ? '' : ` ${tx(lang, '추정', 'estimated')}`} · {bodyFatPct.toFixed(1)}%
                  {bodyFatTouched || hasInitialBodyFat ? '' : ` ${tx(lang, '추정', 'estimated')}`})
                </span>
              </div>
              <div className="ob-summary-row">
                <span className="ob-micro-hint">{tx(lang, '피부톤 · 퍼스널컬러', 'Skin & Personal Color')}</span>
                <span style={{ fontWeight: 620, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {hasSeasonSelection ? (
                    <>
                      <span className="ob-swatch-dot" style={{ width: 13, height: 13, background: skinToneHex }} />
                      <span>{isEn ? seasonMeta.labelEn : seasonMeta.labelKo}</span>
                    </>
                  ) : (
                    <span>{tx(lang, '미선택', 'Not set')}</span>
                  )}
                </span>
              </div>
              <div className="ob-summary-row">
                <span className="ob-micro-hint">{tx(lang, '첫 옷장 구성', 'First Wardrobe')}</span>
                <span style={{ fontWeight: 620 }}>{closetSummaryLabel}</span>
              </div>
            </div>
          </>
        )}

        {errorMsg && (
          <div className="ob-error-note" role="alert" data-onboarding-error="true">
            <span>{errorMsg}</span>
            {deferFailed && (
              <button
                id="onboarding-close-without-saving-btn"
                type="button"
                className="ob-defer-btn"
                data-onboarding-close-without-saving="true"
                onClick={handleCloseWithoutSaving}
                disabled={saving}
                style={{ marginLeft: 8, textDecoration: 'underline' }}
              >
                {tx(lang, '저장하지 않고 닫기', 'Close without saving')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Footer CTA */}
      <div className="ob-footer">
        <button
          id="onboarding-primary-cta-btn"
          type="button"
          className="ob-primary-cta"
          disabled={saving || analyzingPhoto}
          onClick={() => void handleContinue()}
        >
          {(saving || analyzingPhoto) && <Loader2 size={16} className="hig-spin" aria-hidden="true" />}
          <span>{primaryCtaLabel}</span>
        </button>
      </div>
    </div>
  );

  const splitNode = (
    <div className="ob-split" data-onboarding-layout="split">
      <OnboardingLiveStage
        lang={lang}
        effectiveTheme={effectiveTheme}
        pieces={starterCapsulePreview}
        showCapsule={stepIndex >= 2 && closetChoice === 'capsule'}
        skinToneHex={skinToneHex}
        seasonLabel={
          hasSeasonSelection
            ? isEn
              ? seasonMeta.labelEn
              : seasonMeta.labelKo
            : tx(lang, '톤 미선택', 'Tone not set')
        }
        bodyLabel={
          parsedHeightCm !== null && parsedWeightKg !== null
            ? `${parsedHeightCm}cm · ${parsedWeightKg}kg`
            : tx(lang, '키 · 몸무게 입력 대기', 'Enter height & weight')
        }
        gender={displayGender}
        bmi={inbody.bmi}
      />
      {sheetNode}
    </div>
  );

  const stylePickerModalNode =
    stylePickerMode !== 'closed' ? (
      <StarterStylePickerModal
        key={`style-picker-${stylePickerMode}-${starterStyle}`}
        selectedStyle={starterStyle}
        personalColor={personalColor}
        gender={displayGender}
        ageGroup={displayAgeGroup}
        heightCm={effectiveHeightCm}
        weightKg={effectiveWeightKg}
        bodyShape={inbody.canonicalBodyShape}
        theme={effectiveTheme}
        lang={lang}
        confirmLabelMode={stylePickerMode === 'continue' ? 'continue' : 'select'}
        submitting={saving}
        onConfirm={(pickedStyle) => void handleConfirmStarterStyle(pickedStyle)}
        onClose={() => setStylePickerMode('closed')}
      />
    ) : null;

  // Full-Screen Login-Backdrop Gate (same Three.js silk cloth + glass marble backdrop as LoginView!)
  if (backdropMode === 'login_gate') {
    return (
      <>
        <div
          className="atelier-auth-root ob-gate-root"
          data-auth-theme={effectiveTheme}
          data-theme={effectiveTheme}
          data-onboarding-gate="true"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ob-step-title"
        >
          <Suspense
            fallback={
              <div
                className="atelier-backdrop-stage is-webgl-fallback"
                data-motion-theme={effectiveTheme}
                data-motion-variant={motionVariant}
                aria-hidden="true"
              />
            }
          >
            <LoginBackdropCanvas
              effectiveTheme={effectiveTheme}
              lang={lang}
              stage="auth"
              motionVariant={motionVariant}
            />
          </Suspense>

          <header className="ob-gate-topbar">
            <div className="ob-gate-topbar-group">
              <button
                type="button"
                className="ob-topbar-pill"
                onClick={() => {
                  triggerHaptic('selection');
                  setMotionVariant((prev) => (prev === 'luxury' ? 'aurora' : 'luxury'));
                }}
              >
                <Sparkles size={13} />
                <span>
                  {motionVariant === 'luxury'
                    ? tx(lang, '럭셔리', 'Luxury')
                    : tx(lang, '오로라', 'Aurora')}
                </span>
              </button>
            </div>

            <div className="ob-gate-topbar-group">
              <label className="ob-topbar-pill ob-opacity-pill" data-onboarding-opacity-control="true">
                <span className="ob-opacity-label">{tx(lang, '투명도', 'Glass')}</span>
                <input
                  type="range"
                  className="ob-opacity-range"
                  min={MIN_NAV_OPACITY}
                  max={MAX_NAV_OPACITY}
                  step={0.05}
                  value={navOpacity}
                  aria-label={tx(lang, '메뉴 불투명도 조절', 'Adjust menu glass opacity')}
                  onChange={(e) => {
                    const nextVal = saveStoredNavOpacity(Number(e.target.value));
                    setNavOpacity(nextVal);
                  }}
                />
                <span className="ob-opacity-pct">{Math.round(navOpacity * 100)}%</span>
              </label>

              {onToggleTheme && (
                <button
                  type="button"
                  className="ob-topbar-pill"
                  aria-label={tx(lang, '테마 전환', 'Toggle theme')}
                  onClick={() => {
                    triggerHaptic('selection');
                    onToggleTheme();
                  }}
                >
                  {effectiveTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
                </button>
              )}
            </div>
          </header>

          <div className="ob-gate-stage-wrap">{splitNode}</div>
        </div>
        {stylePickerModalNode}
      </>
    );
  }

  return (
    <>
      <div
        className="ob-overlay"
        data-theme={effectiveTheme}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ob-step-title"
      >
        {splitNode}
      </div>
      {stylePickerModalNode}
    </>
  );
}
