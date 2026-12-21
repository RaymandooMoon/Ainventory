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
import type { SliceWeatherKind } from './execAutonomousLife.ts';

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

/** Tone table. Kept restrained and close to achromatic; only 황사 carries a faint mineral warmth. */
export const WINDOW_ATMOSPHERE_TONES: Readonly<Record<SliceWeatherKind, AtmosphereTone | null>> = {
  clear: null,
  yellow_dust: {
    day: [184, 168, 140],
    dusk: [176, 150, 120],
    night: [74, 66, 56],
    topAlpha: 0.2,
    horizonAlpha: 0.5,
    desaturate: 0.5,
    bankAlpha: 0.09,
  },
  haze: {
    day: [160, 164, 170],
    dusk: [160, 152, 148],
    night: [52, 56, 62],
    topAlpha: 0.12,
    horizonAlpha: 0.36,
    desaturate: 0.32,
    bankAlpha: 0.06,
  },
  fog: {
    day: [214, 218, 222],
    dusk: [196, 190, 188],
    night: [64, 68, 74],
    topAlpha: 0.3,
    horizonAlpha: 0.66,
    desaturate: 0.38,
    bankAlpha: 0.12,
  },
  rain: {
    day: [92, 100, 110],
    dusk: [84, 82, 90],
    night: [18, 22, 30],
    topAlpha: 0.2,
    horizonAlpha: 0.34,
    desaturate: 0.28,
    bankAlpha: 0.05,
  },
  thunderstorm: {
    day: [52, 58, 70],
    dusk: [48, 46, 56],
    night: [10, 12, 18],
    topAlpha: 0.32,
    horizonAlpha: 0.46,
    desaturate: 0.36,
    bankAlpha: 0.06,
  },
  snow: {
    day: [226, 230, 236],
    dusk: [210, 204, 206],
    night: [78, 84, 94],
    topAlpha: 0.1,
    horizonAlpha: 0.3,
    desaturate: 0.3,
    bankAlpha: 0.07,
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

let softSprite: HTMLCanvasElement | OffscreenCanvas | null = null;

function getSoftSprite(): HTMLCanvasElement | OffscreenCanvas | null {
  if (softSprite) return softSprite;
  const size = 32;
  let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(size, size);
  else if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    canvas = c;
  }
  if (!canvas) return null;
  const sctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!sctx) return null;
  const g = sctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  sctx.fillStyle = g;
  sctx.fillRect(0, 0, size, size);
  softSprite = canvas;
  return canvas;
}

function drawVeil(ctx: CanvasRenderingContext2D, b: WindowAtmosphereBounds, rgb: Rgb, top: number, horizon: number) {
  const [r, g, bl] = rgb;
  const grad = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
  grad.addColorStop(0, `rgba(${r},${g},${bl},${top})`);
  grad.addColorStop(0.55, `rgba(${r},${g},${bl},${(top + horizon) / 2})`);
  grad.addColorStop(0.82, `rgba(${r},${g},${bl},${horizon})`);
  grad.addColorStop(1, `rgba(${r},${g},${bl},${horizon * 0.92})`);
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
  t: number
) {
  if (alpha <= 0) return;
  const [r, g, bl] = rgb;
  const banks = 3;
  for (let i = 0; i < banks; i += 1) {
    const phase = i * 2.1;
    const cx = b.x + b.w * (((0.2 + i * 0.33 + t * (0.006 + i * 0.002)) % 1.3) - 0.15);
    const cy = b.y + b.h * (0.45 + i * 0.16 + Math.sin(t * 0.05 + phase) * 0.04);
    const radius = Math.max(b.w, b.h) * (0.55 + i * 0.12);
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, `rgba(${r},${g},${bl},${alpha})`);
    grad.addColorStop(0.6, `rgba(${r},${g},${bl},${alpha * 0.4})`);
    grad.addColorStop(1, `rgba(${r},${g},${bl},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(b.x, b.y, b.w, b.h);
  }
}

function drawRainStreaks(ctx: CanvasRenderingContext2D, input: WindowAtmosphereInput, heavy: boolean) {
  const { stage, particles, solar } = input;
  const lightLevel = clamp01(solar.day + solar.golden * 0.7 + solar.noir * 0.35);
  ctx.save();
  ctx.lineCap = 'round';
  for (const p of particles) {
    const depth = clamp01((p.size - 1.2) / 2.1); // 0 far .. 1 near
    const sx = stage.ox + p.u * stage.drawW;
    const sy = stage.oy + p.v * stage.drawH;
    const len = (7 + depth * 15) * stage.scale * (heavy ? 1.2 : 1);
    const a = (0.07 + depth * 0.2) * (0.55 + lightLevel * 0.45) * (heavy ? 1.15 : 1);
    const dx = -len * 0.18;
    const grad = ctx.createLinearGradient(sx, sy, sx + dx, sy + len);
    grad.addColorStop(0, 'rgba(226,232,240,0)');
    grad.addColorStop(1, `rgba(226,232,240,${a.toFixed(3)})`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(0.5, (0.45 + depth * 0.7) * stage.scale);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + dx, sy + len);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSnowflakes(ctx: CanvasRenderingContext2D, input: WindowAtmosphereInput) {
  const sprite = getSoftSprite();
  if (!sprite) return;
  const { stage, particles, nowMs, reducedMotion, solar } = input;
  const lightLevel = clamp01(solar.day + solar.golden * 0.8 + solar.noir * 0.45);
  ctx.save();
  for (const p of particles) {
    const depth = clamp01((p.size - 1.2) / 2.1);
    const sway = reducedMotion ? 0 : Math.sin(nowMs * 0.0012 + p.size * 7) * 0.004;
    const sx = stage.ox + (p.u + sway) * stage.drawW;
    const sy = stage.oy + p.v * stage.drawH;
    const d = (1.6 + depth * 3.4) * stage.scale;
    ctx.globalAlpha = (0.22 + depth * 0.5) * (0.5 + lightLevel * 0.5);
    ctx.drawImage(sprite as CanvasImageSource, sx - d / 2, sy - d / 2, d, d);
  }
  ctx.restore();
}

function drawLightning(ctx: CanvasRenderingContext2D, b: WindowAtmosphereBounds, flash: number, nowMs: number) {
  if (flash <= 0.04) return;
  // Diffuse sheet lightning behind the clouds: a wide soft glow, never a flat white box.
  const cx = b.x + b.w * (0.3 + ((Math.floor(nowMs / 900) * 37) % 40) / 100);
  const cy = b.y + b.h * 0.15;
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(b.w, b.h) * 0.9);
  grad.addColorStop(0, `rgba(232,238,246,${(flash * 0.55).toFixed(3)})`);
  grad.addColorStop(1, 'rgba(232,238,246,0)');
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = grad;
  ctx.fillRect(b.x, b.y, b.w, b.h);
  ctx.restore();
}

/** Night glow: city light scattering in dust, haze and fog near the skyline. */
function drawSkylineScatter(ctx: CanvasRenderingContext2D, b: WindowAtmosphereBounds, solar: WindowAtmosphereSolar, weather: SliceWeatherKind) {
  const night = clamp01(solar.noir);
  if (night < 0.15) return;
  const strength =
    weather === 'fog' ? 0.16 : weather === 'yellow_dust' ? 0.14 : weather === 'haze' ? 0.1 : weather === 'snow' ? 0.08 : 0.05;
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
  const t = input.reducedMotion ? 0 : input.nowMs / 1000;
  const veil = resolveVeilColor(tone, input.solar);

  ctx.save();
  drawDesaturation(ctx, b, tone.desaturate);
  drawVeil(ctx, b, veil, tone.topAlpha, tone.horizonAlpha);
  drawDensityBanks(ctx, b, veil, tone.bankAlpha, t);
  drawSkylineScatter(ctx, b, input.solar, input.weather);
  if (input.weather === 'rain' || input.weather === 'thunderstorm') {
    drawRainStreaks(ctx, input, input.weather === 'thunderstorm');
    if (input.weather === 'thunderstorm' && !input.reducedMotion) drawLightning(ctx, b, input.lightningFlash, input.nowMs);
  } else if (input.weather === 'snow') {
    drawSnowflakes(ctx, input);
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
export function weatherSunTransmission(weather: SliceWeatherKind): number {
  switch (weather) {
    case 'rain':
    case 'thunderstorm':
      return 0.15;
    case 'fog':
      return 0.35;
    case 'yellow_dust':
      return 0.5;
    case 'haze':
      return 0.65;
    case 'snow':
      return 0.6;
    default:
      return 1;
  }
}
