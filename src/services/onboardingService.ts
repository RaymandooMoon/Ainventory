import type { GarmentRecord, UserProfile } from '../contracts/carbonDesignContract.ts';
import {
  ONBOARDING_STEP_KEYS,
  normalizeOnboardingStepKey,
  type selectStarterCapsule6,
} from '../shared/onboardingStarterCapsule.js';
import { apiFetch, isSiteDemoUser } from '../utils/api.ts';

export type OnboardingStepKey = 'photo_capture' | 'identity_body' | 'closet_seed' | 'first_tryon';
export type OnboardingStatus = 'not_started' | 'in_progress' | 'deferred' | 'completed';
export type OnboardingPresentation = 'none' | 'wizard' | 'banner';
export type StarterStyleKey =
  | 'business_casual'
  | 'formal_office'
  | 'minimal_daily'
  | 'relaxed_casual'
  | 'urban_street'
  | 'hiphop';

export type StarterCapsulePreviewItem = ReturnType<typeof selectStarterCapsule6>[number];

export interface OnboardingBodyMeasurementEstimate {
  heightCm: number;
  weightKg: number;
  confidence: number;
}

export interface OnboardingPhotoEstimate {
  gender: 'male' | 'female' | null;
  genderLocked: boolean;
  ageGroup: '10s' | '20s' | '30s' | '40s' | '50s' | '60s' | null;
  heightCm: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  bmi: number;
  inbodyType: string;
  inbodyCellId: string;
  inbodyLabelKo: string;
  inbodyLabelEn: string;
  bodyShape: string;
  photoScope: 'face_only' | 'upper_body' | 'full_body' | 'no_person';
  confidence: 'high' | 'medium' | 'low';
  confidenceScore?: number;
  estimatedFields?: {
    gender?: boolean;
    ageGroup?: boolean;
    heightCm?: boolean;
    weightKg?: boolean;
    bodyFatPct?: boolean;
  };
  summaryKo: string;
  summaryEn: string;
}

export interface OnboardingPhotoAnalysisResponse {
  ok: boolean;
  analyzedByAi: boolean;
  storedOnServer: boolean;
  /** Set when the server skipped Gemini (e.g. `AI_CONSENT_REQUIRED`); the estimate is non-AI. */
  aiSkippedReason?: string;
  /** Non-null only when a full-body photo supported a height/weight estimate within bounds & confidence. */
  bodyEstimate: OnboardingBodyMeasurementEstimate | null;
  estimate: OnboardingPhotoEstimate;
}

export interface OnboardingStepPatchPayload {
  status?: 'in_progress' | 'deferred';
  currentStep?: OnboardingStepKey;
  stepsPatch?: Record<string, boolean | string>;
  gender?: 'male' | 'female';
  lockGender?: boolean;
  ageGroup?: string;
  age?: number;
  heightCm?: number;
  weightKg?: number;
  bodyFatPct?: number;
  inbodyType?: string;
  bodyShape?: string;
  personalColor?: string;
  skinToneHex?: string;
  handedness?: 'right' | 'left';
}

export interface OnboardingUserResponse {
  ok?: boolean;
  user?: UserProfile;
}

export interface StarterCapsuleImportResponse {
  ok?: boolean;
  style?: StarterStyleKey;
  count?: number;
  insertedCount?: number;
  replacedCount?: number;
  garments?: GarmentRecord[];
  user?: UserProfile;
}

export interface StarterCapsuleClearResponse {
  ok?: boolean;
  removedCount?: number;
  user?: UserProfile;
}

export function isEligibleForOnboarding(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  if (user.isSampleDemo || isSiteDemoUser(user)) return false;
  if (user.role === 'guest' || user.role === 'site_demo') return false;
  const uname = String(user.username || '').toLowerCase();
  if (uname === 'husband' || uname === 'wife' || uname === 'admin' || uname === 'site_demo') {
    return false;
  }
  return true;
}

/**
 * Determines whether to show the Onboarding 2.1 wizard, the slim top Resume banner, or nothing.
 * - New signups (`google_new`, `not_started` + `!profileCompleted`, or `in_progress`) -> `'wizard'`
 * - Deferred users or legacy pre-v2 0-garment incomplete accounts -> `'banner'`
 * - Completed or demo accounts -> `'none'`
 */
export function resolveOnboardingPresentation(
  user: UserProfile | null | undefined,
  liveGarmentCount?: number | null,
  authResult?: string | null
): OnboardingPresentation {
  if (!isEligibleForOnboarding(user)) return 'none';

  const status = user?.onboarding?.status || 'not_started';
  if (status === 'completed') return 'none';

  if (authResult === 'google_new') return 'wizard';
  if (status === 'in_progress') return 'wizard';
  if (status === 'not_started' && user?.profileCompleted === false) return 'wizard';

  if (status === 'deferred') return 'banner';

  const resolvedGarments =
    typeof liveGarmentCount === 'number' && Number.isFinite(liveGarmentCount)
      ? liveGarmentCount
      : Number(user?.garmentCount ?? 0);

  // Rescue existing pre-v2 accounts that prematurely got profileCompleted=true while still having 0 garments
  if (status === 'not_started' && resolvedGarments === 0) {
    return 'banner';
  }

  return 'none';
}

export function resolveInitialOnboardingStep(
  user: UserProfile | null | undefined,
  liveGarmentCount?: number | null
): OnboardingStepKey {
  const ob = user?.onboarding;
  const rawStep = ob?.currentStep ? normalizeOnboardingStepKey(ob.currentStep) : null;
  if (
    (ob?.status === 'in_progress' || ob?.status === 'deferred') &&
    rawStep &&
    ONBOARDING_STEP_KEYS.includes(rawStep)
  ) {
    return rawStep;
  }

  const steps = ob?.steps || {};
  if (!steps.photo_capture && !steps.skin_face) return 'photo_capture';

  const hasLockedOrCompleteBody =
    Boolean(steps.identity_body) && Boolean(user?.genderLocked);
  if (!hasLockedOrCompleteBody) return 'identity_body';

  const count =
    typeof liveGarmentCount === 'number' ? liveGarmentCount : Number(user?.garmentCount ?? 0);
  if (!steps.closet_seed && count === 0) return 'closet_seed';

  return 'first_tryon';
}

export function getOnboardingStepIndex(step: OnboardingStepKey): number {
  const normalized = normalizeOnboardingStepKey(step);
  const idx = ONBOARDING_STEP_KEYS.indexOf(normalized);
  return idx >= 0 ? idx : 0;
}

export async function analyzeOnboardingPhoto(payload: {
  imageDataUrl: string;
  hintGender?: string | null;
  hintAgeGroup?: string | null;
}): Promise<OnboardingPhotoAnalysisResponse> {
  return apiFetch<OnboardingPhotoAnalysisResponse>('/auth/onboarding/analyze-photo', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function saveOnboardingProgress(
  payload: OnboardingStepPatchPayload
): Promise<OnboardingUserResponse> {
  return apiFetch<OnboardingUserResponse>('/auth/onboarding', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function importOnboardingStarterCapsule(params?: {
  personalColor?: string;
  gender?: string;
  ageGroup?: string;
  style?: StarterStyleKey;
  heightCm?: number;
  weightKg?: number;
  bodyShape?: string;
}): Promise<StarterCapsuleImportResponse> {
  return apiFetch<StarterCapsuleImportResponse>('/auth/onboarding/starter-capsule', {
    method: 'POST',
    body: JSON.stringify(params || {}),
  });
}

export async function clearOnboardingStarterCapsule(): Promise<StarterCapsuleClearResponse> {
  return apiFetch<StarterCapsuleClearResponse>('/auth/onboarding/starter-capsule', {
    method: 'DELETE',
  });
}

export async function completeOnboardingFlow(
  stepsPatch?: Record<string, boolean | string>
): Promise<OnboardingUserResponse> {
  return apiFetch<OnboardingUserResponse>('/auth/onboarding/complete', {
    method: 'POST',
    body: JSON.stringify(stepsPatch ? { stepsPatch } : {}),
  });
}

export async function resetOnboardingFlow(): Promise<OnboardingUserResponse> {
  return apiFetch<OnboardingUserResponse>('/auth/onboarding/reset', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function formatStarterSlotLabel(category: string, lang: string): string {
  const isEn = lang === 'en';
  switch (category) {
    case 'outer':
      return isEn ? 'Outer' : '아우터';
    case 'top':
      return isEn ? 'Top' : '상의';
    case 'bottom':
      return isEn ? 'Bottom' : '하의';
    case 'shoes':
      return isEn ? 'Shoes' : '신발';
    default:
      return category;
  }
}
