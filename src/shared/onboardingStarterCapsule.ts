/**
 * Shared Onboarding 2.0 constants, demographic body defaults, and personalized
 * 6-piece starter capsule curator (consumed by both Node Express and React UI).
 */
import {
  STARTER_HD_GARMENTS,
  STARTER_STYLE_PRESETS,
  getStarterStyleMeta,
  normalizeStarterStyleKey,
  selectStarterCapsuleByStyle,
} from './starterStyleCatalog.ts';

export {
  STARTER_HD_GARMENTS,
  STARTER_STYLE_PRESETS,
  getStarterStyleMeta,
  normalizeStarterStyleKey,
  selectStarterCapsuleByStyle,
};

export const ONBOARDING_STEP_KEYS = Object.freeze([
  'photo_capture',
  'identity_body',
  'closet_seed',
  'first_tryon',
]);

export const ONBOARDING_STATUS_VALUES = Object.freeze([
  'not_started',
  'in_progress',
  'deferred',
  'completed',
]);

export const STARTER_CAPSULE_NOTE_TAG = '[starter_capsule]';

export const ONBOARDING_AGE_GROUP_OPTIONS = Object.freeze([
  { key: '10s', ko: '10대', en: 'Teens', midAge: 17, styleBias: 'casual' },
  { key: '20s', ko: '20대', en: '20s', midAge: 25, styleBias: 'smart' },
  { key: '30s', ko: '30대', en: '30s', midAge: 34, styleBias: 'smart' },
  { key: '40s', ko: '40대', en: '40s', midAge: 44, styleBias: 'formal' },
  { key: '50s', ko: '50대', en: '50s', midAge: 54, styleBias: 'formal' },
  { key: '60s', ko: '60대+', en: '60s+', midAge: 64, styleBias: 'formal' },
]);

export const ONBOARDING_SILHOUETTE_OPTIONS = Object.freeze([
  { key: 'ectomorph_thin', ko: '슬림', en: 'Slim', archetype: 'petite' },
  { key: 'standard_balanced', ko: '스탠다드', en: 'Standard', archetype: 'rectangle' },
  { key: 'muscular_athletic', ko: '애슬레틱', en: 'Athletic', archetype: 'athletic' },
  { key: 'plus_curvy', ko: '소프트', en: 'Soft', archetype: 'plus_size' },
]);

// Size Korea demographic averages (cm / kg) for instant frictionless defaults
const DEMOGRAPHIC_BODY_AVERAGES = Object.freeze({
  male: {
    '10s': { heightCm: 173, weightKg: 66 },
    '20s': { heightCm: 174, weightKg: 72 },
    '30s': { heightCm: 174, weightKg: 75 },
    '40s': { heightCm: 173, weightKg: 75 },
    '50s': { heightCm: 170, weightKg: 72 },
    '60s': { heightCm: 168, weightKg: 69 },
  },
  female: {
    '10s': { heightCm: 161, weightKg: 52 },
    '20s': { heightCm: 162, weightKg: 54 },
    '30s': { heightCm: 161, weightKg: 56 },
    '40s': { heightCm: 160, weightKg: 57 },
    '50s': { heightCm: 158, weightKg: 57 },
    '60s': { heightCm: 156, weightKg: 56 },
  },
});

/**
 * @param {string | null | undefined} rawAgeGroup
 * @param {number | string | null} [rawAge=null]
 * @returns {'10s' | '20s' | '30s' | '40s' | '50s' | '60s' | null}
 */
export function normalizeOnboardingAgeGroup(rawAgeGroup: string|null|undefined, rawAge: number|string|null = null): '10s'|'20s'|'30s'|'40s'|'50s'|'60s'|null {
  const token = String(rawAgeGroup || '').trim().toLowerCase();
  if (token === 'under_10' || token === '10s') return '10s';
  if (token === '20s') return '20s';
  if (token === '30s') return '30s';
  if (token === '40s') return '40s';
  if (token === '50s') return '50s';
  if (token === '60s' || token === '70s' || token === '80s' || token === '90s_plus') return '60s';

  const ageNum = Number(rawAge);
  if (Number.isFinite(ageNum) && ageNum > 0) {
    if (ageNum < 20) return '10s';
    if (ageNum < 30) return '20s';
    if (ageNum < 40) return '30s';
    if (ageNum < 50) return '40s';
    if (ageNum < 60) return '50s';
    return '60s';
  }
  return null;
}

/**
 * @param {string | null | undefined} [gender='male']
 * @param {string | null | undefined} [ageGroup='30s']
 * @returns {{ heightCm: number; weightKg: number }}
 */
export function getDefaultBodyStatsForDemographic(gender: string|null|undefined = 'male', ageGroup: string|null|undefined = '30s'): { heightCm: number; weightKg: number; } {
  const g = gender === 'female' ? 'female' : 'male';
  const ag = normalizeOnboardingAgeGroup(ageGroup) || '30s';
  return { ...(DEMOGRAPHIC_BODY_AVERAGES[g][ag] || DEMOGRAPHIC_BODY_AVERAGES[g]['30s']) };
}

/**
 * @param {string | null | undefined} rawStep
 * @returns {'photo_capture' | 'identity_body' | 'closet_seed' | 'first_tryon'}
 */
export function normalizeOnboardingStepKey(rawStep: string|null|undefined): 'photo_capture'|'identity_body'|'closet_seed'|'first_tryon' {
  const s = String(rawStep || '').trim();
  if (s === 'photo_capture' || s === 'skin_face') return 'photo_capture';
  if (s === 'identity_body' || s === 'closet_seed' || s === 'first_tryon') {
    return s;
  }
  return 'photo_capture';
}

/**
 * @param {string | null | undefined} rawStatus
 * @returns {'not_started' | 'in_progress' | 'deferred' | 'completed'}
 */
export function normalizeOnboardingStatus(rawStatus: string|null|undefined): 'not_started'|'in_progress'|'deferred'|'completed' {
  const s = String(rawStatus || '').trim();
  if (s === 'not_started' || s === 'in_progress' || s === 'deferred' || s === 'completed') {
    return s;
  }
  return 'not_started';
}

/**
 * @param {unknown} rawJson
 * @returns {Record<string, boolean | string>}
 */
export function parseOnboardingStepsJson(rawJson: unknown): Record<string,boolean|string> {
  if (!rawJson) return {};
  if (typeof rawJson === 'object' && !Array.isArray(rawJson)) return { ...rawJson };
  try {
    const parsed = JSON.parse(String(rawJson));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * @param {Record<string, any> | null | undefined} userRow
 * @returns {{
 *   status: 'not_started' | 'in_progress' | 'deferred' | 'completed';
 *   currentStep: 'photo_capture' | 'identity_body' | 'closet_seed' | 'first_tryon';
 *   steps: Record<string, boolean | string>;
 *   completedCount: number;
 *   totalSteps: number;
 *   completedAt: string | null;
 * }}
 */
export function computeOnboardingSummary(userRow: Record<string,any>|null|undefined): {
status: 'not_started'|'in_progress'|'deferred'|'completed';
currentStep: 'photo_capture'|'identity_body'|'closet_seed'|'first_tryon';
steps: Record<string,boolean|string>;
completedCount: number;
totalSteps: number;
completedAt: string|null;
} {
  const status = normalizeOnboardingStatus(userRow?.onboarding_status ?? userRow?.onboardingStatus);
  const currentStep = normalizeOnboardingStepKey(userRow?.onboarding_step ?? userRow?.onboardingStep);
  const steps = parseOnboardingStepsJson(
    userRow?.onboarding_steps_json ?? userRow?.onboardingStepsJson ?? userRow?.steps
  );

  // Backfill inferred completion ticks for partial legacy data
  const effectiveSteps = { ...steps };
  if (!effectiveSteps.photo_capture && effectiveSteps.skin_face) {
    effectiveSteps.photo_capture = effectiveSteps.skin_face;
  }
  if (
    !effectiveSteps.photo_capture &&
    Boolean(userRow?.personal_color ?? userRow?.personalColor) &&
    Boolean(userRow?.skin_tone_hex ?? userRow?.skinToneHex)
  ) {
    effectiveSteps.photo_capture = 'season';
  }
  if (
    !effectiveSteps.identity_body &&
    (userRow?.gender === 'male' || userRow?.gender === 'female') &&
    Number(userRow?.height_cm ?? userRow?.heightCm ?? 0) >= 100
  ) {
    effectiveSteps.identity_body = true;
  }

  let completedCount = 0;
  for (const key of ONBOARDING_STEP_KEYS) {
    if (effectiveSteps[key]) completedCount += 1;
  }
  if (status === 'completed') {
    completedCount = ONBOARDING_STEP_KEYS.length;
  }

  return {
    status,
    currentStep,
    steps: effectiveSteps,
    completedCount,
    totalSteps: ONBOARDING_STEP_KEYS.length,
    completedAt: userRow?.onboarding_completed_at ?? userRow?.onboardingCompletedAt ?? null,
  };
}

/**
 * Curates a balanced 6-piece editorial starter capsule
 * (1 outer, 2 tops, 2 bottoms, 1 shoes) matched to style preset, gender,
 * and personal color using crisp 640x800 studio `.webp` packshots.
 */
export function selectStarterCapsule6({
  style = 'business_casual',
  personalColor = 'autumn_warm',
  gender = 'male',
  ageGroup = '30s',
} = {}) {
  return selectStarterCapsuleByStyle({
    style,
    personalColor,
    gender,
    ageGroup,
  });
}
