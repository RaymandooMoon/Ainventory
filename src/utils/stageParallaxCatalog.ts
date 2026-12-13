/**
 * src/utils/stageParallaxCatalog.ts
 * ---------------------------------------------------------------------------
 * Patch M1 — Nano Banana 3 Parallax asset catalog, fixture-depth mapping,
 * and pure transform math helpers for Ainventory's Grade A through S+
 * curated stage backgrounds (9 scenes).
 *
 * Grade B+/B/C stages intentionally remain classic 2D stages so obtaining
 * Grade A+ / S / S+ delivers an unmistakable spatial-depth upgrade.
 */

import { buildOutdoorPhotoFilterCss } from './outdoorCelestialSky.ts';
import type { TimeOfDayPhase } from './tomorrowPromptPolicy.ts';

export type StageParallaxTier = 'S+' | 'S' | 'A+' | 'A';
export type StageParallaxTierLevel = '3-plane-relight' | '4-plane-cinema';
export type StageParallaxPlaneRole = 'backdrop' | 'midground' | 'foreground';

export interface StageParallaxPlaneSpec {
  readonly role: StageParallaxPlaneRole;
  readonly src: string;
  readonly speedX: number;
  readonly speedY: number;
  readonly edgeBleedScale: number;
  readonly transparent: boolean;
}

export interface StageParallaxSpec {
  readonly backgroundId: string;
  readonly tier: StageParallaxTier;
  readonly tierLevel: StageParallaxTierLevel;
  readonly basePath: string;
  readonly planes: readonly StageParallaxPlaneSpec[];
  readonly depthMapUrl: string;
}

export const PARALLAX_PLANE_SPEEDS = Object.freeze({
  backdrop: { speedX: 0.24, speedY: 0.16, edgeBleedScale: 1.05 },
  midground: { speedX: 0.62, speedY: 0.42, edgeBleedScale: 1.05 },
  foreground: { speedX: 1.15, speedY: 0.82, edgeBleedScale: 1.05 },
});

const ELIGIBLE_PARALLAX_TIERS = new Set<string>(['S+', 'S', 'A+', 'A']);

/** Physical fixtures baked onto L0 (far back wall / ceiling) rather than L1 midground walls */
const L0_FIXTURE_EMITTER_IDS = new Set<string>([
  'cyber_s_arch_back',
  'cyber_a_center_sign',
  'hannam_f1',
  'hannam_f2',
  'hannam_f3',
  'hannam_m1',
  'hannam_m2',
  'hannam_m3',
  'hannam_r1',
  'hannam_r2',
  'hannam_r3',
]);

function buildStageParallaxSpec(
  backgroundId: string,
  tier: StageParallaxTier
): StageParallaxSpec {
  const basePath = `/assets/backgrounds/parallax/${backgroundId}`;
  const isCinema4Plane = tier === 'S+' || tier === 'S';
  const planes: StageParallaxPlaneSpec[] = [
    {
      role: 'backdrop',
      src: `${basePath}/l0-backdrop.webp`,
      ...PARALLAX_PLANE_SPEEDS.backdrop,
      transparent: false,
    },
    {
      role: 'midground',
      src: `${basePath}/l1-midground.webp`,
      ...PARALLAX_PLANE_SPEEDS.midground,
      transparent: true,
    },
  ];
  if (isCinema4Plane) {
    planes.push({
      role: 'foreground',
      src: `${basePath}/l2-foreground.webp`,
      ...PARALLAX_PLANE_SPEEDS.foreground,
      transparent: true,
    });
  }
  return Object.freeze({
    backgroundId,
    tier,
    tierLevel: isCinema4Plane ? '4-plane-cinema' : '3-plane-relight',
    basePath,
    planes: Object.freeze(planes),
    depthMapUrl: `${basePath}/depth.webp`,
  });
}

export const STAGE_PARALLAX_IDS: readonly string[] = Object.freeze([
  's_palais_royal_outdoor',
  's_cyber_megacity_plaza',
  's_grand_paris_atelier',
  's_cyber_neon_atelier',
  'a_sunset_rooftop',
  'a_hannam_terrace_outdoor',
  'a_cyber_neon_alley',
  'a_hannam_flagship',
  'a_cyber_arcade_lounge',
]);

export const STAGE_PARALLAX_SPECS: Readonly<Record<string, StageParallaxSpec>> = Object.freeze({
  s_palais_royal_outdoor: buildStageParallaxSpec('s_palais_royal_outdoor', 'S+'),
  s_cyber_megacity_plaza: buildStageParallaxSpec('s_cyber_megacity_plaza', 'S+'),
  s_grand_paris_atelier: buildStageParallaxSpec('s_grand_paris_atelier', 'S'),
  s_cyber_neon_atelier: buildStageParallaxSpec('s_cyber_neon_atelier', 'S'),
  a_sunset_rooftop: buildStageParallaxSpec('a_sunset_rooftop', 'A+'),
  a_hannam_terrace_outdoor: buildStageParallaxSpec('a_hannam_terrace_outdoor', 'A+'),
  a_cyber_neon_alley: buildStageParallaxSpec('a_cyber_neon_alley', 'A+'),
  a_hannam_flagship: buildStageParallaxSpec('a_hannam_flagship', 'A'),
  a_cyber_arcade_lounge: buildStageParallaxSpec('a_cyber_arcade_lounge', 'A'),
});

export function isStageParallaxEnabledTier(tier?: string | null): boolean {
  return Boolean(tier && ELIGIBLE_PARALLAX_TIERS.has(tier));
}

export function getStageParallaxSpec(backgroundId?: string | null): StageParallaxSpec | null {
  if (!backgroundId) return null;
  return STAGE_PARALLAX_SPECS[backgroundId] ?? null;
}

export function getStageParallaxPlane(
  spec: StageParallaxSpec | null,
  role: StageParallaxPlaneRole
): StageParallaxPlaneSpec | null {
  if (!spec) return null;
  return spec.planes.find((plane) => plane.role === role) ?? null;
}

export function resolveFixtureParallaxPlane(emitterId?: string | null): StageParallaxPlaneRole {
  if (!emitterId) return 'midground';
  if (L0_FIXTURE_EMITTER_IDS.has(emitterId)) return 'backdrop';
  return 'midground';
}

export function buildForegroundLightingVarsStyle(params: {
  isOutdoor: boolean;
  isDark: boolean;
  isNeonScene: boolean;
  timeOfDay: TimeOfDayPhase;
  backdropBrightness: number;
  backdropSaturate: number;
  backdropTintRgba: string;
}): Record<string, string> {
  const safeBright = Number.isFinite(params.backdropBrightness) ? params.backdropBrightness : 1;
  const safeSat = Number.isFinite(params.backdropSaturate) ? params.backdropSaturate : 1;
  const vars: Record<string, string> = {
    '--stage-backdrop-brightness': safeBright.toFixed(3),
    '--stage-backdrop-saturate': safeSat.toFixed(3),
    '--stage-light-tint': params.backdropTintRgba || 'transparent',
  };
  if (params.isOutdoor) {
    vars['--stage-outdoor-photo-filter'] = buildOutdoorPhotoFilterCss({
      phase: params.timeOfDay,
      baseBrightness: safeBright,
      isDark: params.isDark,
      isCyberNeon: params.isNeonScene,
      baseSaturate: safeSat,
    });
  }
  return vars;
}

export function computeParallaxPlaneTransform(
  px: number,
  py: number,
  plane: Pick<StageParallaxPlaneSpec, 'speedX' | 'speedY' | 'edgeBleedScale'>
): string {
  const dx = Number.isFinite(px) ? px * plane.speedX : 0;
  const dy = Number.isFinite(py) ? py * plane.speedY : 0;
  return `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${plane.edgeBleedScale.toFixed(3)})`;
}
