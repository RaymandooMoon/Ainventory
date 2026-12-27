/**
 * Shared height and weight limits for server validation, client forms,
 * body-spec storage, and onboarding photo estimates.
 *
 * Drawing limits live separately (`FIGURE_DRAWING_LIMITS` in
 * `src/services/parametricAvatar3D.ts`) so stored values outside the
 * drawing range stay intact when displayed.
 */

export const BODY_HEIGHT_MIN_CM = 100;
export const BODY_HEIGHT_MAX_CM = 230;
export const BODY_WEIGHT_MIN_KG = 30;
export const BODY_WEIGHT_MAX_KG = 200;

export const BODY_LIMITS = Object.freeze({
  heightCm: Object.freeze({ min: BODY_HEIGHT_MIN_CM, max: BODY_HEIGHT_MAX_CM }),
  weightKg: Object.freeze({ min: BODY_WEIGHT_MIN_KG, max: BODY_WEIGHT_MAX_KG }),
});

/**
 * @param {'heightCm' | 'weightKg'} field
 * @param {unknown} raw
 * @returns {number | null} Finite number within BODY_LIMITS, otherwise null.
 */
export function parseBodyMeasurement(field, raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'string' && !raw.trim()) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const limits = BODY_LIMITS[field];
  if (n < limits.min || n > limits.max) return null;
  return n;
}

/**
 * @param {'heightCm' | 'weightKg'} field
 * @param {string} [lang='ko']
 * @returns {string}
 */
export function formatBodyLimitMessage(field, lang = 'ko') {
  const isEn = lang === 'en';
  if (field === 'heightCm') {
    const { min, max } = BODY_LIMITS.heightCm;
    return isEn
      ? `Height must be between ${min} and ${max} cm.`
      : `키는 ${min}~${max}cm 사이로 입력해 주세요.`;
  }
  const { min, max } = BODY_LIMITS.weightKg;
  return isEn
    ? `Weight must be between ${min} and ${max} kg.`
    : `몸무게는 ${min}~${max}kg 사이로 입력해 주세요.`;
}

/**
 * Validates a newly submitted optional height or weight without clamping.
 * Omitted/empty inputs return `{ ok: true, provided: false, value: null }`.
 * Optional `never` fields keep property access valid when strictNullChecks is off
 * (`tsconfig.checkjs.json`) without weakening discriminated-union narrowing under strict TS.
 *
 * @param {'heightCm' | 'weightKg'} field
 * @param {unknown} raw
 * @param {{ round?: 'int' | 'tenth' }} [options]
 * @returns {{ ok: true; provided: boolean; value: number | null; code?: never; message?: never; messageEn?: never } | { ok: false; provided?: never; value?: never; code: string; message: string; messageEn: string }}
 */
export function validateBodyMeasurementInput(field, raw, options = {}) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, provided: false, value: null };
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return { ok: true, provided: false, value: null };
  }
  const parsed = parseBodyMeasurement(field, raw);
  if (parsed === null) {
    return {
      ok: false,
      code: field === 'heightCm' ? 'INVALID_HEIGHT_CM' : 'INVALID_WEIGHT_KG',
      message: formatBodyLimitMessage(field, 'ko'),
      messageEn: formatBodyLimitMessage(field, 'en'),
    };
  }
  const value = options.round === 'int' ? Math.round(parsed) : Number(parsed.toFixed(1));
  return { ok: true, provided: true, value };
}
