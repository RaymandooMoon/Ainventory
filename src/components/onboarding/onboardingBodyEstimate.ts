import { BODY_LIMITS } from '../../shared/bodyLimits.js';
import type {
  OnboardingBodyMeasurementEstimate,
  OnboardingPhotoEstimate,
} from '../../services/onboardingService.ts';

export const ONBOARDING_MANUAL_HEIGHT_MIN_CM = BODY_LIMITS.heightCm.min;
export const ONBOARDING_MANUAL_HEIGHT_MAX_CM = BODY_LIMITS.heightCm.max;
export const ONBOARDING_MANUAL_WEIGHT_MIN_KG = BODY_LIMITS.weightKg.min;
export const ONBOARDING_MANUAL_WEIGHT_MAX_KG = BODY_LIMITS.weightKg.max;
export const ONBOARDING_BODY_ESTIMATE_MIN_CONFIDENCE = 0.6;

export const BODY_ESTIMATE_FIELD_COPY = {
  prefilled: {
    ko: '사진으로 추정한 값이에요. 다르면 고쳐 주세요.',
    en: 'Estimated from your photo. Edit if needed.',
  },
  unavailable: {
    ko: '이 사진만으로는 키와 몸무게를 추정하기 어려워요. 직접 입력해 주세요.',
    en: "Couldn't estimate height and weight from this photo. Please type them in.",
  },
  unavailableNextStep: {
    ko: '이 사진만으로는 키와 몸무게를 추정하기 어려워요. 다음 단계에서 직접 입력해 주세요.',
    en: "Couldn't estimate height and weight from this photo. Please type them in on the next step.",
  },
  declined: {
    ko: '사진은 기기에서 피부톤만 확인했어요. 키와 몸무게를 직접 입력해 주세요.',
    en: 'We only checked skin tone on your device. Please type in your height and weight.',
  },
  withdrawn: {
    ko: 'AI 처리 동의가 철회되어 키와 몸무게는 추정하지 않았어요. 직접 입력해 주세요.',
    en: 'AI processing consent was withdrawn, so height and weight were not estimated. Please type them in.',
  },
  unverified: {
    ko: '동의 상태를 확인하지 못해 사진은 보내지 않았어요. 키와 몸무게를 직접 입력해 주세요.',
    en: "Couldn't verify consent, so your photo wasn't sent. Please type in your height and weight.",
  },
  failed: {
    ko: '사진 분석을 끝내지 못했어요. 다시 시도하거나 키와 몸무게를 직접 입력해 주세요.',
    en: "The photo analysis didn't finish. Try again, or type in your height and weight.",
  },
} as const;

export const ONBOARDING_GENDER_REQUIRED_COPY = {
  ko: '성별을 골라 주세요',
  en: 'Please choose your gender.',
} as const;

export const ONBOARDING_ACCOUNT_CHANGED_COPY = {
  ko: '다른 계정으로 바뀌었어요. 새로고침해 주세요.',
  en: 'The signed-in account changed. Please refresh.',
} as const;

export function getInitialOnboardingGender(
  userGender?: string | null
): 'male' | 'female' | null {
  return userGender === 'female' ? 'female' : userGender === 'male' ? 'male' : null;
}

export function buildOnboardingPhotoHintGender(
  gender: 'male' | 'female' | null
): { hintGender?: 'male' | 'female' } {
  return gender ? { hintGender: gender } : {};
}

export function resolveOnboardingGenderPatch(
  gender: 'male' | 'female' | null,
  genderConfirmed: boolean
): { gender: 'male' | 'female'; lockGender: true } | null {
  if (!gender || !genderConfirmed) return null;
  return { gender, lockGender: true };
}

export function resolveOnboardingSeasonPatch(
  seasonChosen: boolean,
  personalColor: string,
  skinToneHex: string
): { personalColor?: string; skinToneHex?: string } {
  return seasonChosen ? { personalColor, skinToneHex } : {};
}

export type BodyFieldsSource =
  | 'default'
  | 'saved'
  | 'photo_estimate'
  | 'photo_unavailable'
  | 'consent_declined'
  | 'consent_withdrawn'
  | 'consent_unverified'
  | 'analysis_failed'
  | 'manual';

export interface OnboardingBodyFieldsState {
  heightInput: string;
  weightInput: string;
  source: BodyFieldsSource;
}

export function createInitialBodyFieldsState(
  savedHeightCm: number | null | undefined,
  savedWeightKg: number | null | undefined,
  defaults?: { heightCm: number; weightKg: number }
): OnboardingBodyFieldsState {
  void defaults;
  // Keep any positive saved measurement as-is even when outside BODY_LIMITS.
  const validSavedHeight =
    typeof savedHeightCm === 'number' && Number.isFinite(savedHeightCm) && savedHeightCm > 0
      ? Math.round(savedHeightCm)
      : null;
  const validSavedWeight =
    typeof savedWeightKg === 'number' && Number.isFinite(savedWeightKg) && savedWeightKg > 0
      ? Math.round(savedWeightKg)
      : null;

  if (validSavedHeight !== null || validSavedWeight !== null) {
    return {
      heightInput: validSavedHeight !== null ? String(validSavedHeight) : '',
      weightInput: validSavedWeight !== null ? String(validSavedWeight) : '',
      source: 'saved',
    };
  }

  return {
    heightInput: '',
    weightInput: '',
    source: 'default',
  };
}

export function isAcceptedPhotoBodyEstimate(
  estimate: OnboardingBodyMeasurementEstimate | null | undefined,
  photoScope?: OnboardingPhotoEstimate['photoScope'] | string | null
): estimate is OnboardingBodyMeasurementEstimate {
  if (!estimate) return false;
  if (photoScope !== undefined && String(photoScope ?? '').trim().toLowerCase() !== 'full_body') {
    return false;
  }
  if (
    !Number.isFinite(estimate.heightCm) ||
    !Number.isFinite(estimate.weightKg) ||
    !Number.isFinite(estimate.confidence)
  ) {
    return false;
  }
  return (
    estimate.confidence >= ONBOARDING_BODY_ESTIMATE_MIN_CONFIDENCE &&
    estimate.confidence <= 1 &&
    estimate.heightCm >= BODY_LIMITS.heightCm.min &&
    estimate.heightCm <= BODY_LIMITS.heightCm.max &&
    estimate.weightKg >= BODY_LIMITS.weightKg.min &&
    estimate.weightKg <= BODY_LIMITS.weightKg.max
  );
}

export function applyPhotoBodyEstimate(
  estimate: OnboardingBodyMeasurementEstimate | null | undefined,
  prev?: OnboardingBodyFieldsState,
  photoScope?: OnboardingPhotoEstimate['photoScope'] | string | null
): OnboardingBodyFieldsState {
  const isUserOwned = prev?.source === 'saved' || prev?.source === 'manual';
  const hasPrevHeight = Boolean(prev?.heightInput.trim());
  const hasPrevWeight = Boolean(prev?.weightInput.trim());

  if (isAcceptedPhotoBodyEstimate(estimate, photoScope)) {
    const nextHeight = String(Math.round(estimate.heightCm));
    const nextWeight = String(Math.round(estimate.weightKg));
    if (isUserOwned && prev) {
      if (hasPrevHeight && hasPrevWeight) {
        return { ...prev };
      }
      if (hasPrevHeight || hasPrevWeight) {
        return {
          heightInput: hasPrevHeight ? prev.heightInput : nextHeight,
          weightInput: hasPrevWeight ? prev.weightInput : nextWeight,
          source: prev.source,
        };
      }
    }
    return {
      heightInput: nextHeight,
      weightInput: nextWeight,
      source: 'photo_estimate',
    };
  }
  if (isUserOwned && prev && (hasPrevHeight || hasPrevWeight)) {
    return { ...prev };
  }
  return {
    heightInput: '',
    weightInput: '',
    source: 'photo_unavailable',
  };
}

export interface OnboardingPhotoEstimateLike {
  gender?: 'male' | 'female' | string | null;
  ageGroup?: string | null;
  bodyFatPct?: number | null;
  photoScope?: OnboardingPhotoEstimate['photoScope'] | string | null;
  estimated?: {
    gender?: boolean;
    ageGroup?: boolean;
    heightCm?: boolean;
    weightKg?: boolean;
    bodyFatPct?: boolean;
  } | null;
}

export interface OnboardingPhotoProfileApplyResult<T extends OnboardingPhotoEstimateLike> {
  accepted: boolean;
  aiEstimate: T | null;
  gender: 'male' | 'female' | null;
  ageGroup: string;
  bodyFields: OnboardingBodyFieldsState;
  bodyFatPct: number;
  estimatedFields: {
    ageGroup: boolean;
    heightCm: boolean;
    weightKg: boolean;
    bodyFatPct: boolean;
  };
}

export function applyOnboardingPhotoEstimate<T extends OnboardingPhotoEstimateLike>(params: {
  estimate: T | null | undefined;
  bodyEstimate: OnboardingBodyMeasurementEstimate | null | undefined;
  prevGender: 'male' | 'female' | null;
  prevAgeGroup: string;
  prevBodyFields: OnboardingBodyFieldsState;
  prevBodyFatPct: number;
  genderLocked: boolean;
  ageGroupLocked?: boolean;
}): OnboardingPhotoProfileApplyResult<T> {
  const {
    estimate,
    bodyEstimate,
    prevGender,
    prevAgeGroup,
    prevBodyFields,
    prevBodyFatPct,
    genderLocked,
    ageGroupLocked = false,
  } = params;

  const accepted = Boolean(
    estimate && isAcceptedPhotoBodyEstimate(bodyEstimate, estimate.photoScope ?? null)
  );
  if (!accepted || !estimate) {
    return {
      accepted: false,
      aiEstimate: null,
      gender: prevGender,
      ageGroup: prevAgeGroup,
      bodyFields: applyPhotoBodyEstimate(null, prevBodyFields),
      bodyFatPct: prevBodyFatPct,
      estimatedFields: {
        ageGroup: false,
        heightCm: false,
        weightKg: false,
        bodyFatPct: false,
      },
    };
  }

  const estimated = estimate.estimated ?? null;
  const isUserOwnedBody = prevBodyFields.source === 'saved' || prevBodyFields.source === 'manual';
  const prevHasHeight = isUserOwnedBody && Boolean(prevBodyFields.heightInput.trim());
  const prevHasWeight = isUserOwnedBody && Boolean(prevBodyFields.weightInput.trim());
  const preserveUserBody = prevHasHeight || prevHasWeight;
  const genderEstimated =
    !genderLocked &&
    estimated?.gender === true &&
    (estimate.gender === 'male' || estimate.gender === 'female');
  const nextGender = genderEstimated ? (estimate.gender as 'male' | 'female') : prevGender;
  const ageGroupEstimated =
    !ageGroupLocked &&
    estimated?.ageGroup === true &&
    typeof estimate.ageGroup === 'string' &&
    estimate.ageGroup.trim().length > 0;
  const nextAgeGroup = ageGroupEstimated ? estimate.ageGroup!.trim() : prevAgeGroup;
  const heightEstimated = !prevHasHeight && estimated?.heightCm === true;
  const weightEstimated = !prevHasWeight && estimated?.weightKg === true;
  const hasAnyBodyFieldEstimated = heightEstimated || weightEstimated;
  const nextBodyFields: OnboardingBodyFieldsState = hasAnyBodyFieldEstimated
    ? (() => {
        const appliedFields = applyPhotoBodyEstimate(bodyEstimate, prevBodyFields, estimate.photoScope);
        return {
          heightInput: heightEstimated ? appliedFields.heightInput : prevBodyFields.heightInput,
          weightInput: weightEstimated ? appliedFields.weightInput : prevBodyFields.weightInput,
          source: appliedFields.source,
        };
      })()
    : prevBodyFields;
  const finalHeightEstimated =
    heightEstimated && nextBodyFields.heightInput.trim().length > 0;
  const finalWeightEstimated =
    weightEstimated && nextBodyFields.weightInput.trim().length > 0;
  const bodyFatEstimated =
    !preserveUserBody &&
    estimated?.bodyFatPct === true &&
    typeof estimate.bodyFatPct === 'number' &&
    Number.isFinite(estimate.bodyFatPct) &&
    estimate.bodyFatPct >= 5;
  const nextBodyFatPct = bodyFatEstimated
    ? Number(estimate.bodyFatPct!.toFixed(1))
    : prevBodyFatPct;
  const hasAnyEstimated =
    genderEstimated ||
    ageGroupEstimated ||
    finalHeightEstimated ||
    finalWeightEstimated ||
    bodyFatEstimated;

  return {
    accepted: hasAnyEstimated,
    aiEstimate: hasAnyEstimated ? estimate : null,
    gender: nextGender,
    ageGroup: nextAgeGroup,
    bodyFields: nextBodyFields,
    bodyFatPct: nextBodyFatPct,
    estimatedFields: {
      ageGroup: ageGroupEstimated,
      heightCm: finalHeightEstimated,
      weightKg: finalWeightEstimated,
      bodyFatPct: bodyFatEstimated,
    },
  };
}

export function applyDeclinedConsentBodyState(
  prev: OnboardingBodyFieldsState
): OnboardingBodyFieldsState {
  if (
    (prev.source === 'saved' || prev.source === 'manual') &&
    (prev.heightInput.trim() || prev.weightInput.trim())
  ) {
    return { ...prev };
  }
  return {
    heightInput: '',
    weightInput: '',
    source: 'consent_declined',
  };
}

function preserveUserBodyOrSource(
  prev: OnboardingBodyFieldsState,
  source: BodyFieldsSource
): OnboardingBodyFieldsState {
  if (
    (prev.source === 'saved' || prev.source === 'manual') &&
    (prev.heightInput.trim() || prev.weightInput.trim())
  ) {
    return { ...prev };
  }
  return {
    heightInput: '',
    weightInput: '',
    source,
  };
}

export function applyWithdrawnConsentBodyState(
  prev: OnboardingBodyFieldsState
): OnboardingBodyFieldsState {
  return preserveUserBodyOrSource(prev, 'consent_withdrawn');
}

export function applyUnverifiedConsentBodyState(
  prev: OnboardingBodyFieldsState
): OnboardingBodyFieldsState {
  return preserveUserBodyOrSource(prev, 'consent_unverified');
}

export function applyFailedAnalysisBodyState(
  prev: OnboardingBodyFieldsState
): OnboardingBodyFieldsState {
  return preserveUserBodyOrSource(prev, 'analysis_failed');
}

export function getOnboardingBodyStepSubtitle(
  source: BodyFieldsSource
): { readonly ko: string; readonly en: string } {
  switch (source) {
    case 'photo_estimate':
      return {
        ko: '사진으로 추정한 값을 미리 채워 두었어요. 인바디 차트를 탭하거나 숫자를 직접 고쳐 주세요.',
        en: 'Prefilled from your photo. Tap any InBody cell or edit the numbers below.',
      };
    case 'photo_unavailable':
      return {
        ko: '이 사진만으로는 키와 몸무게를 추정하기 어려워요. 아래에 직접 입력해 주세요.',
        en: "Couldn't estimate height and weight from this photo. Please type them in below.",
      };
    case 'consent_declined':
      return {
        ko: '사진은 기기에서 피부톤만 확인했어요. 키와 몸무게를 아래에 직접 입력해 주세요.',
        en: 'We only checked skin tone on your device. Please type in your height and weight below.',
      };
    case 'consent_withdrawn':
      return {
        ko: 'AI 처리 동의가 철회되어 키와 몸무게는 추정하지 않았어요. 아래에 직접 입력해 주세요.',
        en: 'AI processing consent was withdrawn, so height and weight were not estimated. Please type them in below.',
      };
    case 'consent_unverified':
      return BODY_ESTIMATE_FIELD_COPY.unverified;
    case 'analysis_failed':
      return BODY_ESTIMATE_FIELD_COPY.failed;
    case 'saved':
      return {
        ko: '저장해 둔 키와 몸무게를 불러왔어요. 인바디 차트를 탭하거나 숫자를 직접 고쳐 주세요.',
        en: 'Loaded from your saved measurements. Tap any InBody cell or edit the numbers below.',
      };
    case 'manual':
      return {
        ko: '직접 입력한 키와 몸무게가 반영되어 있어요. 인바디 차트를 탭하거나 숫자를 더 고칠 수 있어요.',
        en: 'Using the height and weight you entered. Tap any InBody cell or adjust the numbers below.',
      };
    case 'default':
      return {
        ko: '키와 몸무게를 비워 두면 평균으로 추정해 그려요. 직접 적으면 내 몸에 맞춰요.',
        en: 'Leave height and weight blank to preview with an estimated average. Enter yours to match your body.',
      };
  }
}

export function applyDemographicDefaultBodyFields(
  prev: OnboardingBodyFieldsState,
  defaults?: { heightCm: number; weightKg: number }
): OnboardingBodyFieldsState {
  // Keep untouched inputs empty so averages are shown only as placeholders.
  void defaults;
  return prev;
}

export interface OnboardingIdentityPatchInput {
  genderPatch: { gender: 'male' | 'female'; lockGender: true };
  ageGroup: string | null;
  ageGroupTouched: boolean;
  bodyFields: OnboardingBodyFieldsState;
  bodyFatPct: number | null;
  bodyFatTouched: boolean;
  heightTouched: boolean;
  weightTouched: boolean;
  canonicalBodyShape?: string;
  inbodyKey?: string;
}

export function buildOnboardingIdentityPatch(input: OnboardingIdentityPatchInput): {
  gender: 'male' | 'female';
  lockGender: true;
  ageGroup?: string;
  heightCm?: number;
  weightKg?: number;
  bodyFatPct?: number;
  inbodyType?: string;
  bodyShape?: string;
} {
  const parsed = parseOnboardingBodyFields(input.bodyFields);
  const sendAgeGroup = Boolean(input.ageGroup && input.ageGroupTouched);
  const sendHeight = parsed.heightCm !== null && input.heightTouched;
  const sendWeight = parsed.weightKg !== null && input.weightTouched;
  const sendBodyFat =
    typeof input.bodyFatPct === 'number' &&
    Number.isFinite(input.bodyFatPct) &&
    input.bodyFatTouched;
  const sendDerivedShape = sendHeight || sendWeight || sendBodyFat;

  return {
    ...input.genderPatch,
    ...(sendAgeGroup && input.ageGroup ? { ageGroup: input.ageGroup } : {}),
    ...(sendHeight && parsed.heightCm !== null ? { heightCm: parsed.heightCm } : {}),
    ...(sendWeight && parsed.weightKg !== null ? { weightKg: parsed.weightKg } : {}),
    ...(sendBodyFat && typeof input.bodyFatPct === 'number'
      ? { bodyFatPct: input.bodyFatPct }
      : {}),
    ...(sendDerivedShape && input.inbodyKey ? { inbodyType: input.inbodyKey } : {}),
    ...(sendDerivedShape && input.canonicalBodyShape
      ? { bodyShape: input.canonicalBodyShape }
      : {}),
  };
}

export function sanitizeNumericTextInput(raw: string): string {
  return String(raw || '').replace(/[^\d]/g, '').slice(0, 3);
}

export function editHeightInput(
  prev: OnboardingBodyFieldsState,
  rawValue: string
): OnboardingBodyFieldsState {
  return {
    ...prev,
    heightInput: sanitizeNumericTextInput(rawValue),
    source: 'manual',
  };
}

export function editWeightInput(
  prev: OnboardingBodyFieldsState,
  rawValue: string
): OnboardingBodyFieldsState {
  return {
    ...prev,
    weightInput: sanitizeNumericTextInput(rawValue),
    source: 'manual',
  };
}

export function parseMetricField(raw: string, min: number, max: number): number | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n);
}

export function nudgeHeightInput(
  prev: OnboardingBodyFieldsState,
  delta: number,
  fallbackCm: number
): OnboardingBodyFieldsState {
  const parsed = parseMetricField(
    prev.heightInput,
    ONBOARDING_MANUAL_HEIGHT_MIN_CM,
    ONBOARDING_MANUAL_HEIGHT_MAX_CM
  );
  const base = parsed ?? Math.round(fallbackCm);
  const next = Math.max(
    ONBOARDING_MANUAL_HEIGHT_MIN_CM,
    Math.min(ONBOARDING_MANUAL_HEIGHT_MAX_CM, base + delta)
  );
  return {
    ...prev,
    heightInput: String(next),
    source: 'manual',
  };
}

export function nudgeWeightInput(
  prev: OnboardingBodyFieldsState,
  delta: number,
  fallbackKg: number
): OnboardingBodyFieldsState {
  const parsed = parseMetricField(
    prev.weightInput,
    ONBOARDING_MANUAL_WEIGHT_MIN_KG,
    ONBOARDING_MANUAL_WEIGHT_MAX_KG
  );
  const base = parsed ?? Math.round(fallbackKg);
  const next = Math.max(
    ONBOARDING_MANUAL_WEIGHT_MIN_KG,
    Math.min(ONBOARDING_MANUAL_WEIGHT_MAX_KG, base + delta)
  );
  return {
    ...prev,
    weightInput: String(next),
    source: 'manual',
  };
}

export function parseOnboardingBodyFields(state: OnboardingBodyFieldsState): {
  heightCm: number | null;
  weightKg: number | null;
} {
  return {
    heightCm: parseMetricField(
      state.heightInput,
      ONBOARDING_MANUAL_HEIGHT_MIN_CM,
      ONBOARDING_MANUAL_HEIGHT_MAX_CM
    ),
    weightKg: parseMetricField(
      state.weightInput,
      ONBOARDING_MANUAL_WEIGHT_MIN_KG,
      ONBOARDING_MANUAL_WEIGHT_MAX_KG
    ),
  };
}
