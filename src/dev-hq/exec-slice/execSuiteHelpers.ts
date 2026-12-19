/** Pure helpers and constants for the exec-suite renderer modules. */
/**
 * Multi-Room Pre-Rendered 2D Canvas Engine (`exec-suite` <-> `boardroom-suite`)
 *
 * Features:
 * 1. Seamless Multi-Room Switching with 350ms Apple HIG cross-fade, interactive doorway portal pill,
 *    and Follow-Agent camera mode that rides across rooms when an executive walks through the auto-door.
 * 2. Continuous 24h Solar Clock cross-fading Daylight White <-> Golden Hour Sunset <-> OLED Noir across BOTH rooms.
 * 3. Window-clipped Live `/app` Weather (Clear, Rain, Snow, Yellow Dust, Thunderstorm, Fog) + progressive curtains.
 * 4. Sunset Auto-Lighting: Glowing `iNVTRY` wall logo halo backlight (both rooms) + individual desk lamps (`exec-suite`)
 *    + Auto-Activated Ultra-Wide OLED Presentation Wall (`boardroom-suite`) when executives hold meetings!
 * 5. Per-Executive Bespoke Table Laptops: carried through automatic doors (`nolaptop` desk patch -> carry sprite ->
 *    placed on the Boardroom travertine conference table while seated!).
 * 6. 24 Hollywood Chroma-Key Despilled Sprites + 2.5D depth-sorted foreground occlusion layers.
 */

import { type UVPoint } from './execSuiteSceneData.ts';

export const EXEC_SLICE_ASSET_VER = 'suite7';

/**
 * Seated sprites compress leg length into ~82-94% of standing height; scaling them by
 * per-character posture ratios preserves 1:1 head & shoulder proportions between standing and seated.
 */
export const SEATED_HEIGHT_SCALE: Record<'anchor' | 'mirror' | 'forge', number> = {
  anchor: 0.94,
  mirror: 0.86,
  forge: 0.83,
};

/** Upright back face of CEO Anchor's silver laptop screen lid only (never clips the keyboard deck). */
export const CEO_LAPTOP_LID_POLY: readonly UVPoint[] = [
  { u: 0.528, v: 0.399 },
  { u: 0.5475, v: 0.417 },
  { u: 0.5465, v: 0.444 },
  { u: 0.529, v: 0.431 },
];

export function withExecAssetVer(src: string): string {
  if (!src.includes('/assets/dev-hq/exec-slice/') || src.includes('?v=')) return src;
  return `${src}?v=${EXEC_SLICE_ASSET_VER}`;
}

export function loadImg(src: string): HTMLImageElement {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = withExecAssetVer(src);
  return img;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / Math.max(1e-6, b - a));
  return t * t * (3 - 2 * t);
}

export function computeSolarWeights(hour: number): { day: number; golden: number; noir: number } {
  const h = ((hour % 24) + 24) % 24;
  let golden = 0;
  let noir = 0;
  if (h >= 19.5 || h < 5.2) {
    noir = 1;
  } else if (h >= 16.0 && h < 19.5) {
    const t = (h - 16.0) / 3.5;
    golden = Math.sin(t * Math.PI);
    noir = smoothstep(17.2, 19.5, h);
  } else if (h >= 5.2 && h < 8.5) {
    const t = (h - 5.2) / 3.3;
    golden = Math.sin(t * Math.PI) * 0.85;
    noir = 1 - smoothstep(5.2, 7.3, h);
  }
  const day = clamp01(1 - Math.max(noir, golden * 0.85));
  return { day, golden, noir };
}

export function blendHex(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

export function solarBlendWeights(noir: number) {
  const w = Math.min(1, Math.max(0, noir));
  return { day: 1 - w, noir: w };
}

// Source-over attenuates the day pass by (1 - noir). Compensate so opaque
// pixels retain the requested day/noir contributions even on a fading patch.
export function solarSourceOverAlpha(weights: ReturnType<typeof solarBlendWeights>, opacity: number) {
  const noir = opacity * weights.noir;
  const day = weights.day === 0 ? 0 : opacity * weights.day / (1 - noir);
  return { day, noir };
}
