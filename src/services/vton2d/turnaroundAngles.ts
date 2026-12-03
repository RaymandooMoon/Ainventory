/**
 * vton2d/turnaroundAngles.ts — Turnaround angle constants, 360° normalization, signed scroll state and per-angle render specs.
 * Extracted from the former monolithic src/services/vton2DService.ts, which now re-exports the public API.
 */
import { clamp } from './primitives.ts';
import type {
  Turnaround360AngleDeg,
  Turnaround360RenderSpec,
  TurnaroundAngleDeg,
} from './types.ts';

export const TURNAROUND_ANGLES: readonly TurnaroundAngleDeg[] = [
  0, 45, 90, 135, 180, 225, 270, 315,
] as const;

export const TURNAROUND_360_ANGLES: readonly Turnaround360AngleDeg[] = [
  0, 45, 90, 135, 180, 225, 270, 315,
] as const;

export const DEFAULT_TURNAROUND_ANGLE: TurnaroundAngleDeg = 0;

/**
 * Normalizes any numeric degree onto the 8-angle 360° studio ring:
 * `0°`, `45°`, `90°`, `135°`, `180°`, `225°`, `270°`, `315°`.
 */
export function normalizeTurnaround360Angle(
  rawAngle?: unknown,
  fallback: Turnaround360AngleDeg = DEFAULT_TURNAROUND_ANGLE
): Turnaround360AngleDeg {
  if (rawAngle === null || rawAngle === undefined || rawAngle === '') {
    return fallback;
  }
  const n = Number(rawAngle);
  if (!Number.isFinite(n)) return fallback;
  const wrapped = ((n % 360) + 360) % 360;
  const snapped = (Math.round(wrapped / 45) * 45) % 360;
  return (TURNAROUND_360_ANGLES.includes(snapped as Turnaround360AngleDeg)
    ? snapped
    : fallback) as Turnaround360AngleDeg;
}

/**
 * Maps a 360° studio angle (`0..315`) onto the bottom horizontal scroll range `[-180..+180]`
 * where `0` is center (Front) and both `-180` and `+180` are Back (`180°`).
 */
export function angle360ToSignedScrollDeg(
  rawAngle: unknown,
  prevScrollDeg = 0
): number {
  const angle360 = normalizeTurnaround360Angle(rawAngle, DEFAULT_TURNAROUND_ANGLE);
  if (angle360 === 180) {
    return prevScrollDeg < 0 ? -180 : 180;
  }
  if (angle360 > 180) {
    return angle360 - 360;
  }
  return angle360;
}

/**
 * Computes both the snapped 8-way 360° angle and continuous residual micro-yaw (`[-9.5°..+9.5°]`)
 * for smooth mannequin rotation as the user scrubs the `[-180..0..+180]` scrollbar.
 */
export function resolveSignedAngleScrollState(rawScrollDeg: unknown): {
  clampedScrollDeg: number;
  snappedScrollDeg: number;
  angle360: Turnaround360AngleDeg;
  residualYawDeg: number;
} {
  const n = Number(rawScrollDeg);
  const clampedScrollDeg = Number.isFinite(n) ? clamp(n, -180, 180) : 0;
  // Natural 157.5° boundary preserves full 45°-wide zones for ±135° (우후면/좌후면: [±113..±157])
  // while outer [±158..±180] snaps cleanly to 180° 뒷모습 at both ends
  const snappedScrollDeg =
    Math.abs(clampedScrollDeg) >= 158
      ? clampedScrollDeg < 0
        ? -180
        : 180
      : clamp(Math.round(clampedScrollDeg / 45) * 45, -180, 180);
  const angle360 = normalizeTurnaround360Angle(snappedScrollDeg, DEFAULT_TURNAROUND_ANGLE);
  const deltaDeg = clampedScrollDeg - snappedScrollDeg;
  const yawFactor = Math.abs(snappedScrollDeg) === 180 ? 0.16 : 0.42;
  const residualYawDeg = Math.round(clamp(deltaDeg * yawFactor, -9.5, 9.5) * 10) / 10;
  return {
    clampedScrollDeg,
    snappedScrollDeg,
    angle360,
    residualYawDeg,
  };
}

const TURNAROUND_360_SPEC_MAP: Record<Turnaround360AngleDeg, Turnaround360RenderSpec> = {
  0: {
    angleDeg: 0,
    canonicalSliceAngle: 0,
    mirrorX: false,
    perspectiveYawDeg: 0,
    shortKo: '정면',
    shortEn: 'Front',
    fullKo: '0° 정면',
    fullEn: '0° Front',
  },
  45: {
    angleDeg: 45,
    canonicalSliceAngle: 45,
    mirrorX: false,
    perspectiveYawDeg: 0,
    shortKo: '우측 45°',
    shortEn: '45° R',
    fullKo: '45° 우측 반측면',
    fullEn: '45° Front-Right',
  },
  90: {
    angleDeg: 90,
    canonicalSliceAngle: 90,
    mirrorX: false,
    perspectiveYawDeg: 0,
    shortKo: '우측면',
    shortEn: 'Right',
    fullKo: '90° 우측면',
    fullEn: '90° Right Side',
  },
  135: {
    angleDeg: 135,
    canonicalSliceAngle: 135,
    mirrorX: false,
    perspectiveYawDeg: 0,
    shortKo: '우후면',
    shortEn: '135° R',
    fullKo: '135° 우측 후면',
    fullEn: '135° Back-Right',
  },
  180: {
    angleDeg: 180,
    canonicalSliceAngle: 180,
    mirrorX: false,
    perspectiveYawDeg: 0,
    shortKo: '후면',
    shortEn: 'Back',
    fullKo: '180° 후면',
    fullEn: '180° Back',
  },
  225: {
    angleDeg: 225,
    canonicalSliceAngle: 225,
    mirrorX: false,
    perspectiveYawDeg: 0,
    shortKo: '좌후면',
    shortEn: '225° L',
    fullKo: '225° 좌측 후면',
    fullEn: '225° Back-Left',
  },
  270: {
    angleDeg: 270,
    canonicalSliceAngle: 270,
    mirrorX: false,
    perspectiveYawDeg: 0,
    shortKo: '좌측면',
    shortEn: 'Left',
    fullKo: '270° 좌측면',
    fullEn: '270° Left Side',
  },
  315: {
    angleDeg: 315,
    canonicalSliceAngle: 315,
    mirrorX: false,
    perspectiveYawDeg: 0,
    shortKo: '좌측 45°',
    shortEn: '315° L',
    fullKo: '315° 좌측 반측면',
    fullEn: '315° Front-Left',
  },
};

export function resolve360AngleRenderSpec(rawAngle?: unknown): Turnaround360RenderSpec {
  const angle360 = normalizeTurnaround360Angle(rawAngle, DEFAULT_TURNAROUND_ANGLE);
  return TURNAROUND_360_SPEC_MAP[angle360];
}

/**
 * Normalizes any numeric degree onto the 6 canonical turnaround slice angles:
 * `0°`, `45°`, `90°`, `135°` (Back-Right), `180°` (Back), `225°` (Back-Left).
 */
export function normalizeTurnaroundAngleDeg(
  rawAngle?: unknown,
  fallback: TurnaroundAngleDeg = DEFAULT_TURNAROUND_ANGLE
): TurnaroundAngleDeg {
  if (rawAngle === null || rawAngle === undefined || rawAngle === '') {
    return fallback;
  }
  const n = Number(rawAngle);
  if (!Number.isFinite(n)) return fallback;
  return resolve360AngleRenderSpec(n).canonicalSliceAngle;
}
