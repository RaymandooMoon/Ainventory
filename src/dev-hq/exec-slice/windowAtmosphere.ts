/**
 * Photoreal outdoor weather seen through the executive suite's high window.
 *
 * Replaces the old flat fills and hard-edged dots (owner feedback 2026-12-22: 황사 read as
 * confetti). Everything here is soft: a depth haze that thickens toward the skyline, a light
 * desaturation of the city behind it, slow drifting density banks with no visible edges, and
 * weather tones that follow the time of day (bright veil by day, a dim veil that catches city
 * light at night). Rain streaks and snowflakes are faded by depth and drawn from a soft sprite,
 * so nothing reads as a dot or a shape.
 *
 * Pure drawing helpers: callers clip to the window glass first.
 */
import type { SliceWeatherKind, SliceWeatherLevel } from './execAutonomousLife.ts';

export interface WindowAtmosphereSolar {
  readonly day: number;
  readonly golden: number;
  readonly noir: number;
}

export interface WindowAtmosphereBounds {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface WindowAtmosphereParticle {
  readonly u: number;
  readonly v: number;
  readonly size: number;
}

export interface WindowAtmosphereInput {
  readonly weather: SliceWeatherKind;
  /** Intensity level 1 (light), 2 (medium), 3 (heavy). Defaults to 2 when omitted. */
  readonly level?: SliceWeatherLevel | null;
  readonly solar: WindowAtmosphereSolar;
  readonly bounds: WindowAtmosphereBounds;
  /** Stage rect used to place particles (u, v are stage-relative). */
  readonly stage: { readonly ox: number; readonly oy: number; readonly drawW: number; readonly drawH: number; readonly scale: number };
  readonly particles: readonly WindowAtmosphereParticle[];
  readonly nowMs: number;
  readonly reducedMotion: boolean;
  readonly lightningFlash: number;
}

type Rgb = readonly [number, number, number];

export interface AtmosphereTone {
  /** Veil color by day, at dusk and at night. */
  readonly day: Rgb;
  readonly dusk: Rgb;
  readonly night: Rgb;
  /** Veil opacity at the top of the window and down at the skyline. */
  readonly topAlpha: number;
  readonly horizonAlpha: number;
  /** How much the city behind the glass loses its color (0..1). */
  readonly desaturate: number;
  /** Opacity of the slow drifting density banks. */
  readonly bankAlpha: number;
}

export interface AtmosphereLevelScale {
  readonly veil: number;
  readonly desaturate: number;
  readonly bank: number;
  readonly bankCount: number;
  readonly particleFraction: number;
  readonly streakLength: number;
  readonly flakeSize: number;
  readonly particleAlpha: number;
  readonly scatter: number;
}

/** 3-step visual scaling (roughly 1x, 1.8x, 3x) tuned for clear separation down to 393 px phone width. */
export const ATMOSPHERE_LEVEL_SCALES: Readonly<Record<SliceWeatherLevel, AtmosphereLevelScale>> = {
  1: { veil: 1.0, desaturate: 1.0, bank: 1.0, bankCount: 2, particleFraction: 0.34, streakLength: 1.0, flakeSize: 1.0, particleAlpha: 0.78, scatter: 0.55 },
  2: { veil: 1.8, desaturate: 1.8, bank: 1.8, bankCount: 3, particleFraction: 0.62, streakLength: 1.75, flakeSize: 1.4, particleAlpha: 1.05, scatter: 1.0 },
  3: { veil: 3.0, desaturate: 2.9, bank: 3.0, bankCount: 5, particleFraction: 1.0, streakLength: 2.85, flakeSize: 1.9, particleAlpha: 1.38, scatter: 1.65 },
};

/** Level-1 base tone table. Restrained and near-achromatic; only 황사 carries a faint mineral warmth. */
export const WINDOW_ATMOSPHERE_TONES: Readonly<Record<SliceWeatherKind, AtmosphereTone | null>> = {
  clear: null,
  yellow_dust: {
    day: [184, 168, 138],
    dusk: [176, 150, 120],
    night: [74, 65, 54],
    topAlpha: 0.1,
    horizonAlpha: 0.25,
    desaturate: 0.26,
    bankAlpha: 0.05,
  },
  haze: {
    day: [162, 166, 172],
    dusk: [158, 152, 150],
    night: [52, 56, 62],
    topAlpha: 0.08,
    horizonAlpha: 0.22,
    desaturate: 0.2,
    bankAlpha: 0.04,
  },
  fog: {
    day: [216, 220, 224],
    dusk: [196, 190, 188],
    night: [66, 70, 76],
    topAlpha: 0.14,
    horizonAlpha: 0.3,
    desaturate: 0.2,
    bankAlpha: 0.06,
  },
  rain: {
    day: [78, 86, 96],
    dusk: [56, 58, 66],
    night: [14, 18, 26],
    topAlpha: 0.16,
    horizonAlpha: 0.24,
    desaturate: 0.18,
    bankAlpha: 0.035,
  },
  thunderstorm: {
    day: [48, 54, 66],
    dusk: [42, 42, 52],
    night: [10, 12, 18],
    topAlpha: 0.22,
    horizonAlpha: 0.3,
    desaturate: 0.24,
    bankAlpha: 0.045,
  },
  snow: {
    day: [224, 228, 236],
    dusk: [204, 200, 206],
    night: [78, 86, 98],
    topAlpha: 0.07,
    horizonAlpha: 0.18,
    desaturate: 0.16,
    bankAlpha: 0.04,
  },
};

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** Veil color for the current light: day, dusk and night tones blended by the solar weights. */
export function resolveVeilColor(tone: AtmosphereTone, solar: WindowAtmosphereSolar): Rgb {
  const wDay = Math.max(0, solar.day);
  const wDusk = Math.max(0, solar.golden);
  const wNight = Math.max(0, solar.noir);
  const sum = wDay + wDusk + wNight || 1;
  const mix = (i: 0 | 1 | 2) =>
    Math.round((tone.day[i] * wDay + tone.dusk[i] * wDusk + tone.night[i] * wNight) / sum);
  return [mix(0), mix(1), mix(2)];
}

/**
 * Bounds of the window polygon in screen space.
 */
export function polygonBounds(points: readonly { x: number; y: number }[]): WindowAtmosphereBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

type Draw2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface OffscreenSurface {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly ctx: Draw2DContext;
}

interface StaticPrecipitationCache {
  readonly surface: OffscreenSurface;
  readonly key: string;
  readonly particles: readonly WindowAtmosphereParticle[];
  readonly particleCount: number;
  readonly pxW: number;
  readonly pxH: number;
  readonly dpr: number;
}

/** Caps per-frame rain streak allocations on compact/mobile viewports while keeping L1 < L2 < L3. */
export const SMALL_SCREEN_MAX_RAIN_STROKES = 90;
const SMALL_SCREEN_BOUNDS_W = 220;
const SMALL_SCREEN_STAGE_W = 768;
const MAX_STATIC_PRECIP_DIM = 4096;

let softSprite: HTMLCanvasElement | OffscreenCanvas | null = null;
let staticPrecipCache: StaticPrecipitationCache | null = null;

/** Clears module-level offscreen caches (useful for tests or context disposal). */
export function resetWindowAtmosphereCache(): void {
  softSprite = null;
  staticPrecipCache = null;
}

function createOffscreenSurface(w: number, h: number): OffscreenSurface | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    return ctx ? { canvas, ctx } : null;
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    return ctx ? { canvas, ctx } : null;
  }
  return null;
}

function getSoftSprite(): HTMLCanvasElement | OffscreenCanvas | null {
  if (softSprite) return softSprite;
  const size = 32;
  const surface = createOffscreenSurface(size, size);
  if (!surface) return null;
  const sctx = surface.ctx;
  const g = sctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  sctx.fillStyle = g;
  sctx.fillRect(0, 0, size, size);
  softSprite = surface.canvas;
  return surface.canvas;
}

function drawVeil(ctx: CanvasRenderingContext2D, b: WindowAtmosphereBounds, rgb: Rgb, top: number, horizon: number) {
  const [r, g, bl] = rgb;
  const topA = Math.min(0.92, top);
  const horA = Math.min(0.94, horizon);
  const grad = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
  grad.addColorStop(0, `rgba(${r},${g},${bl},${topA.toFixed(3)})`);
  grad.addColorStop(0.52, `rgba(${r},${g},${bl},${((topA + horA) / 2).toFixed(3)})`);
  grad.addColorStop(0.82, `rgba(${r},${g},${bl},${horA.toFixed(3)})`);
  grad.addColorStop(1, `rgba(${r},${g},${bl},${(horA * 0.92).toFixed(3)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(b.x, b.y, b.w, b.h);
}

function drawDesaturation(ctx: CanvasRenderingContext2D, b: WindowAtmosphereBounds, amount: number) {
  if (amount <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'saturation';
  ctx.globalAlpha = clamp01(amount);
  ctx.fillStyle = 'rgb(128,128,128)';
  ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.restore();
}

/** Very wide, slow, edge-less density banks so the air looks like it moves. */
function drawDensityBanks(
  ctx: CanvasRenderingContext2D,
  b: WindowAtmosphereBounds,
  rgb: Rgb,
  alpha: number,
  t: number,
  banks: number
) {
  if (alpha <= 0 || banks <= 0) return;
  const [r, g, bl] = rgb;
  const bankA = Math.min(0.42, alpha);
  for (let i = 0; i < banks; i += 1) {
    const phase = i * 2.1;
    const cx = b.x + b.w * (((0.16 + (i / banks) * 0.92 + t * (0.006 + (i % 3) * 0.002)) % 1.3) - 0.15);
    const cy = b.y + b.h * (0.38 + ((i * 0.17) % 0.46) + Math.sin(t * 0.05 + phase) * 0.04);
    const radius = Math.max(b.w, b.h) * (0.52 + (i % 3) * 0.12);
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, `rgba(${r},${g},${bl},${bankA.toFixed(3)})`);
    grad.addColorStop(0.6, `rgba(${r},${g},${bl},${(bankA * 0.42).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r},${g},${bl},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(b.x, b.y, b.w, b.h);
  }
}

/** Computes the rain streak count, capping heavy-rain allocations on small screens. */
export function resolveRainStrokeCount(
  particleTotal: number,
  level: SliceWeatherLevel,
  bounds: Pick<WindowAtmosphereBounds, 'w'>,
  stage: Pick<WindowAtmosphereInput['stage'], 'drawW'>
): number {
  if (particleTotal <= 0) return 0;
  const isSmallScreen = bounds.w < SMALL_SCREEN_BOUNDS_W || stage.drawW < SMALL_SCREEN_STAGE_W;
  const effectiveTotal = isSmallScreen
    ? Math.min(particleTotal, SMALL_SCREEN_MAX_RAIN_STROKES)
    : particleTotal;
  const fraction = ATMOSPHERE_LEVEL_SCALES[level].particleFraction;
  return Math.max(1, Math.min(effectiveTotal, Math.round(effectiveTotal * fraction)));
}

function drawRainStreaks(
  ctx: Draw2DContext,
  input: WindowAtmosphereInput,
  level: SliceWeatherLevel,
  heavy: boolean
) {
  const { stage, particles, solar, bounds } = input;
  const count = resolveRainStrokeCount(particles.length, level, bounds, stage);
  if (count <= 0) return;
  const scale = ATMOSPHERE_LEVEL_SCALES[level];
  const slant = level === 3 ? 0.25 : level === 2 ? 0.2 : 0.16;
  const lightMult = 0.82 + clamp01(solar.day * 0.18 + solar.golden * 0.23);
  const brightSky = clamp01(solar.day * 0.75 + solar.golden);
  const minWidth = level === 3 ? 1.25 : level === 2 ? 0.95 : 0.75;
  const baseWidth = level === 3 ? 1.25 : level === 2 ? 0.95 : 0.75;
  const depthWidth = level === 3 ? 1.1 : level === 2 ? 0.8 : 0.6;

  ctx.save();
  ctx.lineCap = 'round';

  // Subtle cool-slate refraction shadow in bright sky (day/sunset) so even light rain reads at 18:00.
  if (brightSky > 0.08) {
    const shadowAlpha = Math.min(0.36, (0.14 + (level - 1) * 0.07) * brightSky * (heavy ? 1.15 : 1));
    ctx.strokeStyle = `rgba(26,32,42,${shadowAlpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(0.8, (0.9 + (level - 1) * 0.25) * stage.scale);
    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const p = particles[i];
      const depth = clamp01((p.size - 1.2) / 2.1);
      const sx = stage.ox + p.u * stage.drawW;
      const sy = stage.oy + p.v * stage.drawH;
      const len = (10 + depth * 12) * stage.scale * scale.streakLength * (heavy ? 1.15 : 1);
      const dx = -len * slant;
      ctx.moveTo(sx + dx * 0.22 + 0.85, sy + len * 0.22);
      ctx.lineTo(sx + dx + 0.85, sy + len);
    }
    ctx.stroke();
  }

  for (let i = 0; i < count; i += 1) {
    const p = particles[i];
    const depth = clamp01((p.size - 1.2) / 2.1); // 0 far .. 1 near
    const sx = stage.ox + p.u * stage.drawW;
    const sy = stage.oy + p.v * stage.drawH;
    const len = (10 + depth * 12) * stage.scale * scale.streakLength * (heavy ? 1.15 : 1);
    const a = Math.min(0.92, (0.22 + depth * 0.34) * lightMult * scale.particleAlpha * (heavy ? 1.12 : 1));
    const dx = -len * slant;
    const grad = ctx.createLinearGradient(sx, sy, sx + dx, sy + len);
    grad.addColorStop(0, 'rgba(238,242,248,0)');
    grad.addColorStop(0.5, `rgba(238,242,248,${(a * 0.62).toFixed(3)})`);
    grad.addColorStop(1, `rgba(238,242,248,${a.toFixed(3)})`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(minWidth, (baseWidth + depth * depthWidth) * stage.scale);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + dx, sy + len);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSnowflakes(ctx: Draw2DContext, input: WindowAtmosphereInput, level: SliceWeatherLevel) {
  const { stage, particles, nowMs, reducedMotion, solar } = input;
  if (particles.length === 0) return;
  const sprite = getSoftSprite();
  if (!sprite) return;
  const scale = ATMOSPHERE_LEVEL_SCALES[level];
  const count = Math.max(1, Math.min(particles.length, Math.round(particles.length * scale.particleFraction)));
  const lightMult = 0.78 + clamp01(solar.day * 0.22 + solar.golden * 0.16 + solar.noir * 0.08);
  const minDiameter = level === 3 ? 3.2 : level === 2 ? 2.4 : 1.8;
  const swayAmp = level === 3 ? 0.0064 : level === 1 ? 0.0028 : 0.004;
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const p = particles[i];
    const depth = clamp01((p.size - 1.2) / 2.1);
    const sway = reducedMotion ? 0 : Math.sin(nowMs * 0.0012 + p.size * 7) * swayAmp;
    const sx = stage.ox + (p.u + sway) * stage.drawW;
    const sy = stage.oy + p.v * stage.drawH;
    const d = Math.max(minDiameter, (2.6 + depth * 3.4) * stage.scale * scale.flakeSize);
    ctx.globalAlpha = Math.min(0.95, (0.28 + depth * 0.42) * lightMult * scale.particleAlpha);
    ctx.drawImage(sprite as CanvasImageSource, sx - d / 2, sy - d / 2, d, d);
  }
  ctx.restore();
}

function resolvePrecipitationDpr(): number {
  if (typeof window === 'undefined' || !Number.isFinite(window.devicePixelRatio)) return 1;
  return Math.min(Math.max(1, window.devicePixelRatio), 2);
}

function staticPrecipitationKey(
  input: WindowAtmosphereInput,
  level: SliceWeatherLevel,
  dpr: number
): string {
  const { weather, bounds: b, stage, solar, particles } = input;
  const first = particles[0];
  const last = particles[particles.length - 1];
  return [
    weather,
    level,
    dpr,
    b.x.toFixed(2),
    b.y.toFixed(2),
    b.w.toFixed(2),
    b.h.toFixed(2),
    stage.ox.toFixed(2),
    stage.oy.toFixed(2),
    stage.drawW.toFixed(2),
    stage.drawH.toFixed(2),
    stage.scale.toFixed(4),
    solar.day.toFixed(3),
    solar.golden.toFixed(3),
    solar.noir.toFixed(3),
    particles.length,
    first.u.toFixed(4),
    first.v.toFixed(4),
    first.size.toFixed(2),
    last.u.toFixed(4),
    last.v.toFixed(4),
    last.size.toFixed(2),
  ].join('|');
}

function drawPrecipitationDirect(
  ctx: Draw2DContext,
  input: WindowAtmosphereInput,
  level: SliceWeatherLevel
) {
  if (input.weather === 'snow') {
    drawSnowflakes(ctx, input, level);
  } else {
    drawRainStreaks(ctx, input, level, input.weather === 'thunderstorm');
  }
}

function drawStaticPrecipitation(
  ctx: CanvasRenderingContext2D,
  input: WindowAtmosphereInput,
  level: SliceWeatherLevel
) {
  if (input.particles.length === 0) return;
  const b = input.bounds;
  const dpr = resolvePrecipitationDpr();
  const pxW = Math.ceil(b.w * dpr);
  const pxH = Math.ceil(b.h * dpr);
  if (
    !Number.isFinite(pxW) ||
    !Number.isFinite(pxH) ||
    pxW <= 0 ||
    pxH <= 0 ||
    pxW > MAX_STATIC_PRECIP_DIM ||
    pxH > MAX_STATIC_PRECIP_DIM
  ) {
    drawPrecipitationDirect(ctx, input, level);
    return;
  }

  const key = staticPrecipitationKey(input, level, dpr);
  const cached = staticPrecipCache;
  const cacheHit =
    cached !== null &&
    cached.key === key &&
    cached.particles === input.particles &&
    cached.particleCount === input.particles.length;

  let activeCache = cached;
  if (!cacheHit) {
    let surface = cached?.surface ?? null;
    if (!surface) {
      surface = createOffscreenSurface(pxW, pxH);
      if (!surface) {
        drawPrecipitationDirect(ctx, input, level);
        return;
      }
    } else if (cached && (cached.pxW !== pxW || cached.pxH !== pxH)) {
      surface.canvas.width = pxW;
      surface.canvas.height = pxH;
    }

    const octx = surface.ctx;
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, pxW, pxH);
    octx.save();
    octx.setTransform(dpr, 0, 0, dpr, -b.x * dpr, -b.y * dpr);
    drawPrecipitationDirect(octx, input, level);
    octx.restore();

    activeCache = {
      surface,
      key,
      particles: input.particles,
      particleCount: input.particles.length,
      pxW,
      pxH,
      dpr,
    };
    staticPrecipCache = activeCache;
  }

  if (!activeCache) return;
  ctx.drawImage(
    activeCache.surface.canvas as CanvasImageSource,
    0,
    0,
    activeCache.pxW,
    activeCache.pxH,
    b.x,
    b.y,
    activeCache.pxW / activeCache.dpr,
    activeCache.pxH / activeCache.dpr
  );
}

function drawLightning(
  ctx: CanvasRenderingContext2D,
  b: WindowAtmosphereBounds,
  flash: number,
  nowMs: number,
  level: SliceWeatherLevel
) {
  if (flash <= 0.04) return;
  const peak = level === 3 ? 0.68 : level === 1 ? 0.4 : 0.55;
  const cx = b.x + b.w * (0.3 + ((Math.floor(nowMs / 900) * 37) % 40) / 100);
  const cy = b.y + b.h * 0.15;
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(b.w, b.h) * 0.9);
  grad.addColorStop(0, `rgba(232,238,246,${Math.min(0.75, flash * peak).toFixed(3)})`);
  grad.addColorStop(1, 'rgba(232,238,246,0)');
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = grad;
  ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.restore();
}

/** Night glow: city light scattering in dust, haze and fog near the skyline. */
function drawSkylineScatter(
  ctx: CanvasRenderingContext2D,
  b: WindowAtmosphereBounds,
  solar: WindowAtmosphereSolar,
  weather: SliceWeatherKind,
  level: SliceWeatherLevel
) {
  const night = clamp01(solar.noir);
  if (night < 0.15) return;
  const base =
    weather === 'fog' ? 0.16 : weather === 'yellow_dust' ? 0.14 : weather === 'haze' ? 0.11 : weather === 'snow' ? 0.11 : 0.06;
  const strength = Math.min(0.32, base * ATMOSPHERE_LEVEL_SCALES[level].scatter);
  const warm = weather === 'yellow_dust' ? [196, 164, 120] : [176, 176, 184];
  const grad = ctx.createLinearGradient(b.x, b.y + b.h * 0.45, b.x, b.y + b.h);
  grad.addColorStop(0, `rgba(${warm[0]},${warm[1]},${warm[2]},0)`);
  grad.addColorStop(1, `rgba(${warm[0]},${warm[1]},${warm[2]},${(strength * night).toFixed(3)})`);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = grad;
  ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.restore();
}

/**
 * Draws the outdoor atmosphere. The caller has already clipped to the window glass.
 * Returns true when anything was drawn.
 */
export function drawWindowAtmosphere(ctx: CanvasRenderingContext2D, input: WindowAtmosphereInput): boolean {
  const tone = WINDOW_ATMOSPHERE_TONES[input.weather];
  if (!tone) return false;
  const b = input.bounds;
  if (b.w <= 0 || b.h <= 0) return false;
  const level: SliceWeatherLevel = input.level ?? 2;
  const scale = ATMOSPHERE_LEVEL_SCALES[level];
  const t = input.reducedMotion ? 0 : input.nowMs / 1000;
  const veil = resolveVeilColor(tone, input.solar);

  ctx.save();
  drawDesaturation(ctx, b, Math.min(0.9, tone.desaturate * scale.desaturate));
  drawVeil(ctx, b, veil, tone.topAlpha * scale.veil, tone.horizonAlpha * scale.veil);
  drawDensityBanks(ctx, b, veil, tone.bankAlpha * scale.bank, t, scale.bankCount);
  drawSkylineScatter(ctx, b, input.solar, input.weather, level);
  if (input.weather === 'rain' || input.weather === 'thunderstorm') {
    if (input.reducedMotion) {
      drawStaticPrecipitation(ctx, input, level);
    } else {
      drawRainStreaks(ctx, input, level, input.weather === 'thunderstorm');
    }
    if (input.weather === 'thunderstorm' && !input.reducedMotion) {
      drawLightning(ctx, b, input.lightningFlash, input.nowMs, level);
    }
  } else if (input.weather === 'snow') {
    if (input.reducedMotion) {
      drawStaticPrecipitation(ctx, input, level);
    } else {
      drawSnowflakes(ctx, input, level);
    }
  }
  ctx.restore();
  return true;
}

/** Muted light color that dust, haze or fog leaves in the room (used by sun shafts and the window rim). */
export function weatherSunlightRgb(weather: SliceWeatherKind, warm: boolean): string {
  if (weather === 'yellow_dust') return '214, 194, 158';
  if (weather === 'haze') return '214, 214, 210';
  if (weather === 'fog') return '232, 234, 236';
  return warm ? '253, 186, 116' : '255, 250, 235';
}

/** How much direct sun survives the weather (diffuse in dust, haze and fog). */
export function weatherSunTransmission(weather: SliceWeatherKind, level: SliceWeatherLevel = 2): number {
  let base = 1;
  switch (weather) {
    case 'rain':
    case 'thunderstorm':
      base = 0.15;
      break;
    case 'fog':
      base = 0.35;
      break;
    case 'yellow_dust':
      base = 0.5;
      break;
    case 'haze':
      base = 0.65;
      break;
    case 'snow':
      base = 0.6;
      break;
  }
  if (base >= 1) return 1;
  if (level === 1) return clamp01(1 - (1 - base) * 0.6);
  if (level === 3) return clamp01(base * 0.45);
  return base;
}
