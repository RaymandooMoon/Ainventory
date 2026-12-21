import type { OnboardingBodyMeasurementEstimate } from '../../services/onboardingService.ts';

export const ONBOARDING_MANUAL_HEIGHT_MIN_CM = 100;
export const ONBOARDING_MANUAL_HEIGHT_MAX_CM = 230;
export const ONBOARDING_MANUAL_WEIGHT_MIN_KG = 30;
export const ONBOARDING_MANUAL_WEIGHT_MAX_KG = 200;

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
} as const;

export type BodyFieldsSource =
  | 'default'
  | 'saved'
  | 'photo_estimate'
  | 'photo_unavailable'
  | 'consent_declined'
  | 'manual';

export interface OnboardingBodyFieldsState {
  heightInput: string;
  weightInput: string;
  source: BodyFieldsSource;
}

export function createInitialBodyFieldsState(
  savedHeightCm: number | null | undefined,
  savedWeightKg: number | null | undefined,
  defaults: { heightCm: number; weightKg: number }
): OnboardingBodyFieldsState {
  const validSavedHeight =
    typeof savedHeightCm === 'number' &&
    Number.isFinite(savedHeightCm) &&
    savedHeightCm >= ONBOARDING_MANUAL_HEIGHT_MIN_CM &&
    savedHeightCm <= ONBOARDING_MANUAL_HEIGHT_MAX_CM
      ? Math.round(savedHeightCm)
      : null;
  const validSavedWeight =
    typeof savedWeightKg === 'number' &&
    Number.isFinite(savedWeightKg) &&
    savedWeightKg >= ONBOARDING_MANUAL_WEIGHT_MIN_KG &&
    savedWeightKg <= ONBOARDING_MANUAL_WEIGHT_MAX_KG
      ? Math.round(savedWeightKg)
      : null;

  if (validSavedHeight !== null && validSavedWeight !== null) {
    return {
      heightInput: String(validSavedHeight),
      weightInput: String(validSavedWeight),
      source: 'saved',
    };
  }

  return {
    heightInput: String(validSavedHeight ?? Math.round(defaults.heightCm)),
    weightInput: String(validSavedWeight ?? Math.round(defaults.weightKg)),
    source: 'default',
  };
}

export function applyPhotoBodyEstimate(
  estimate: OnboardingBodyMeasurementEstimate | null | undefined
): OnboardingBodyFieldsState {
  if (
    estimate &&
    Number.isFinite(estimate.heightCm) &&
    Number.isFinite(estimate.weightKg) &&
    estimate.heightCm >= 120 &&
    estimate.heightCm <= 220 &&
    estimate.weightKg >= 30 &&
    estimate.weightKg <= 200
  ) {
    return {
      heightInput: String(Math.round(estimate.heightCm)),
      weightInput: String(Math.round(estimate.weightKg)),
      source: 'photo_estimate',
    };
  }
  return {
    heightInput: '',
    weightInput: '',
    source: 'photo_unavailable',
  };
}

export function applyDeclinedConsentBodyState(
  prev: OnboardingBodyFieldsState
): OnboardingBodyFieldsState {
  if (prev.source === 'saved' || prev.source === 'manual') {
    return { ...prev };
  }
  return {
    heightInput: '',
    weightInput: '',
    source: 'consent_declined',
  };
}

export function applyDemographicDefaultBodyFields(
  prev: OnboardingBodyFieldsState,
  defaults: { heightCm: number; weightKg: number }
): OnboardingBodyFieldsState {
  if (prev.source !== 'default') {
    return prev;
  }
  return {
    heightInput: String(Math.round(defaults.heightCm)),
    weightInput: String(Math.round(defaults.weightKg)),
    source: 'default',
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
