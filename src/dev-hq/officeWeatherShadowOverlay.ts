/**
 * 1:1 Live Weather, Air Quality (Yellow Dust / PM10), & Dynamic Sun/Shadow Engine for `ainvtry.com/dev`.
 *
 * Directly consumes `/app`'s 20-state `WeatherSurfaceState` (`src/utils/weatherSurfaceTheme.ts`):
 * - Supports all 20 `/app` weather & disaster states including `yellow_dust` (황사), `dustOverlay`
 *   compound Mud Rain (흙비), `sunshower` (여우비 rainbow caustic), `thunderstorm` / `dry_lightning`,
 *   `typhoon`, `wind_gale`, `sleet_freezing`, `blizzard_coldwave`, `snow`, `frost_morning`,
 *   `fog_mist`, `heatwave`, `golden_hour`, `sunbreak`, `cloudy_overcast`, `clear_day`, `clear_night`,
 *   and `earthquake`.
 * - Computes live directional sun shadow vectors for every desk, chair, and employee.
 */

import type { StageDrawTransform } from './officeStageAssets.ts';
import {
  getCurrentWeatherSurfaceState,
  resolveScenarioWeatherSurface,
  type WeatherScenarioKey,
  type WeatherSurfaceState,
} from '../utils/weatherSurfaceTheme.ts';

/** `previewHour` replaces the clock while a weather preview is shown. */
export type DevHqWeatherState = WeatherSurfaceState & { readonly previewHour?: number };

export interface SunShadowVector {
  readonly dx: number;
  readonly dy: number;
  readonly opacity: number;
  readonly shaftRgba: string;
  readonly tintRgba: string;
}

export function createDefaultWeatherState(): DevHqWeatherState {
  return getCurrentWeatherSurfaceState();
}

export const officeWeatherPresets = [
  'live', 'crisp_autumn', 'golden_hour', 'yellow_dust', 'rainy_cool',
  'sunshower', 'snowy_winter', 'fog_mist', 'thunderstorm', 'clear_night',
] as const satisfies readonly ('live' | WeatherScenarioKey)[];

/** A preview shows its scene at noon; night and golden scenes set their own light. */
const PREVIEW_HOUR = 12;

function clockHour(weather: DevHqWeatherState, nowDate: Date): number {
  return weather.previewHour ?? nowDate.getHours() + nowDate.getMinutes() / 60;
}

export function resolveOfficeWeather(
  key: typeof officeWeatherPresets[number],
  live: DevHqWeatherState
): DevHqWeatherState {
  return key === 'live' ? live : { ...resolveScenarioWeatherSurface(key), previewHour: PREVIEW_HOUR };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes the continuous architectural wall morph factor (`0.0` = bright Atelier Daylight White,
 * `1.0` = deep OLED Noir Black) synced 1:1 with `/app`'s live weather & solar phase.
 */
export function computeShellNoirAlpha(weather: DevHqWeatherState, nowDate: Date = new Date()): number {
  const s = weather.surface;
  if (s === 'clear_night' || weather.timePhase === 'night') return 1.0;
  if (s === 'golden_hour' || weather.timePhase === 'golden') return 0.56;
  if (s === 'thunderstorm' || s === 'typhoon' || s === 'dry_lightning') return 0.42;

  // Live solar clock: luminous white during day (07:30..16:30), slowly melts to OLED Noir across sunset (16:30..19:45),
  // and gradually brightens back to white across sunrise (05:15..07:30).
  const hour = clockHour(weather, nowDate);
  if (hour >= 19.75 || hour < 5.25) return 1.0;
  if (hour >= 16.5) return smoothstep(16.5, 19.75, hour);
  if (hour < 7.5) return 1.0 - smoothstep(5.25, 7.5, hour);
  return 0.0;
}

export function computeNightTintAlpha(noirShellActive: boolean): number {
  return noirShellActive ? 0.30 * 0.35 : 0.30;
}

export function computeSunShadowVector(weather: DevHqWeatherState, noirShellActive = false): SunShadowVector {
  const nowHour = clockHour(weather, new Date());
  const dayNorm = Math.max(-1, Math.min(1, (nowHour - 12.5) / 6.5));
  const s = weather.surface;

  if (s === 'clear_night' || weather.timePhase === 'night') {
    return {
      dx: 3.5,
      dy: 2.5,
      opacity: 0.28,
      shaftRgba: 'rgba(148, 163, 184, 0.06)',
      tintRgba: `rgba(15, 23, 42, ${computeNightTintAlpha(noirShellActive)})`,
    };
  }
  if (s === 'yellow_dust' || weather.dustOverlay === 'severe') {
    return {
      dx: dayNorm * 6.0 + 3.0,
      dy: 3.8,
      opacity: 0.22,
      shaftRgba: 'rgba(217, 159, 76, 0.16)',
      tintRgba: 'rgba(180, 130, 58, 0.20)',
    };
  }
  if (s === 'thunderstorm' || s === 'typhoon' || s === 'dry_lightning') {
    return {
      dx: 5.5,
      dy: 3.5,
      opacity: 0.24,
      shaftRgba: 'rgba(148, 163, 184, 0.08)',
      tintRgba: 'rgba(15, 23, 42, 0.24)',
    };
  }
  if (s === 'rain' || s === 'drizzle' || s === 'sleet_freezing') {
    const isMudRain = weather.dustOverlay !== 'none';
    return {
      dx: 4.0,
      dy: 3.0,
      opacity: 0.22,
      shaftRgba: isMudRain ? 'rgba(194, 147, 82, 0.12)' : 'rgba(148, 163, 184, 0.08)',
      tintRgba: isMudRain ? 'rgba(146, 108, 56, 0.18)' : 'rgba(30, 41, 59, 0.16)',
    };
  }
  if (s === 'snow' || s === 'blizzard_coldwave' || s === 'frost_morning') {
    return {
      dx: 3.0,
      dy: 2.8,
      opacity: 0.16,
      shaftRgba: 'rgba(241, 245, 249, 0.14)',
      tintRgba: 'rgba(226, 232, 240, 0.14)',
    };
  }
  if (s === 'fog_mist') {
    return {
      dx: 2.5,
      dy: 2.5,
      opacity: 0.14,
      shaftRgba: 'rgba(241, 245, 249, 0.12)',
      tintRgba: 'rgba(226, 232, 240, 0.22)',
    };
  }
  if (s === 'golden_hour' || weather.timePhase === 'golden') {
    return {
      dx: 11.5,
      dy: 5.4,
      opacity: 0.30,
      shaftRgba: 'rgba(251, 191, 36, 0.20)',
      tintRgba: 'rgba(245, 158, 11, 0.09)',
    };
  }
  if (s === 'heatwave') {
    return {
      dx: dayNorm * 7.5 + 2.5,
      dy: 4.5,
      opacity: 0.29,
      shaftRgba: 'rgba(254, 215, 170, 0.19)',
      tintRgba: 'rgba(251, 146, 60, 0.06)',
    };
  }
  if (s === 'cloudy_overcast' || s === 'wind_gale') {
    return {
      dx: dayNorm * 5.0 + 2.0,
      dy: 3.2,
      opacity: 0.18,
      shaftRgba: 'rgba(226, 232, 240, 0.09)',
      tintRgba: 'rgba(71, 85, 105, 0.08)',
    };
  }

  // clear_day / sunbreak / sunshower / earthquake
  const dustTint = weather.dustOverlay === 'advisory' ? 'rgba(180, 130, 58, 0.11)' : 'rgba(255, 255, 255, 0)';
  return {
    dx: dayNorm * 9.0 + 3.5,
    dy: 4.2 + Math.abs(dayNorm) * 2.0,
    opacity: 0.25,
    shaftRgba: 'rgba(255, 251, 235, 0.15)',
    tintRgba: dustTint,
  };
}

export function drawDirectionalEntityShadow(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  radiusX: number,
  radiusY: number,
  scale: number,
  sun: SunShadowVector
): void {
  ctx.save();
  ctx.fillStyle = `rgba(15, 23, 42, ${sun.opacity.toFixed(2)})`;
  ctx.beginPath();
  ctx.ellipse(
    sx + sun.dx * scale * 0.65,
    sy + sun.dy * scale * 0.55,
    radiusX * 1.18,
    radiusY * 1.08,
    Math.atan2(sun.dy, sun.dx) * 0.25,
    0,
    Math.PI * 2
  );
  ctx.fill();
  ctx.restore();
}

export function drawOfficeWeatherAndLightingOverlay(
  ctx: CanvasRenderingContext2D,
  weather: DevHqWeatherState,
  tf: StageDrawTransform,
  vpW: number,
  vpH: number,
  elapsedSec: number,
  noirShellActive = false
): void {
  const sun = computeSunShadowVector(weather, noirShellActive);
  const s = weather.surface;
  ctx.save();

  // 1. Atmospheric color grading veil (includes Yellow Dust ochre veil & Mud Rain)
  if (sun.tintRgba !== 'rgba(255, 255, 255, 0)') {
    ctx.fillStyle = sun.tintRgba;
    ctx.fillRect(0, 0, vpW, vpH);
  }

  // 2. Diagonal architectural sunlight shafts streaming from upper panoramic windows
  const hasSunShafts =
    s === 'clear_day' ||
    s === 'sunbreak' ||
    s === 'golden_hour' ||
    s === 'sunshower' ||
    s === 'heatwave' ||
    s === 'yellow_dust';
  if (hasSunShafts) {
    for (let i = 0; i < 4; i += 1) {
      const startX = tf.drawX + tf.drawW * (0.18 + i * 0.18);
      const startY = tf.drawY + tf.drawH * (0.14 + (i % 2) * 0.05);
      const beamW = tf.drawW * 0.085;
      const beamLen = tf.drawH * 0.34;
      const shiftX = sun.dx * tf.scale * 11;

      const grad = ctx.createLinearGradient(startX, startY, startX + shiftX, startY + beamLen);
      grad.addColorStop(0, sun.shaftRgba);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.lineTo(startX + beamW, startY + beamW * 0.22);
      ctx.lineTo(startX + beamW + shiftX, startY + beamLen + beamW * 0.22);
      ctx.lineTo(startX + shiftX, startY + beamLen);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 3. Sunshower Rainbow Caustic Prism
  if (weather.accent === 'rainbow-caustic' || s === 'sunshower') {
    const rx = tf.drawX + tf.drawW * 0.52;
    const ry = tf.drawY + tf.drawH * 0.36;
    const rGrad = ctx.createLinearGradient(rx - 90, ry - 40, rx + 90, ry + 40);
    rGrad.addColorStop(0, 'rgba(248, 113, 113, 0)');
    rGrad.addColorStop(0.25, 'rgba(251, 191, 36, 0.12)');
    rGrad.addColorStop(0.5, 'rgba(52, 211, 153, 0.12)');
    rGrad.addColorStop(0.75, 'rgba(96, 165, 250, 0.12)');
    rGrad.addColorStop(1, 'rgba(167, 139, 250, 0)');
    ctx.fillStyle = rGrad;
    ctx.fillRect(0, 0, vpW, vpH * 0.65);
  }

  // 4. Night-time warm architectural pool lights
  if (s === 'clear_night' || weather.timePhase === 'night') {
    const pools: Array<[number, number, number]> = [
      [0.52, 0.28, 160],
      [0.54, 0.72, 110],
      [0.19, 0.39, 105],
      [0.78, 0.46, 120],
    ];
    for (const [u, v, rad] of pools) {
      const lx = tf.drawX + tf.drawW * u;
      const ly = tf.drawY + tf.drawH * v;
      const r = rad * tf.scale;
      const grad = ctx.createRadialGradient(lx, ly, 4, lx, ly, r);
      grad.addColorStop(0, 'rgba(254, 240, 199, 0.18)');
      grad.addColorStop(1, 'rgba(254, 240, 199, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 5. Yellow Dust / Fine Dust (황사 · 미세먼지 · 흙비) drifting ochre sand motes
  if (s === 'yellow_dust' || weather.particles === 'sand-motes' || weather.dustOverlay !== 'none') {
    const isSevere = s === 'yellow_dust' || weather.dustOverlay === 'severe';
    const moteCount = isSevere ? 72 : 36;
    ctx.fillStyle = isSevere ? 'rgba(217, 159, 76, 0.46)' : 'rgba(217, 159, 76, 0.28)';
    for (let i = 0; i < moteCount; i += 1) {
      const seed = (i * 173.1) % 1;
      const speed = 55 + (i % 5) * 18;
      const mx = ((seed * vpW + elapsedSec * speed) % (vpW + 40)) - 20;
      const my = ((i * 37 + Math.sin(elapsedSec * 1.2 + i) * 14) % vpH + vpH) % vpH;
      const r = 1.4 + (i % 3) * 0.9;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 6. Rain / Drizzle / Sunshower / Thunderstorm / Typhoon / Sleet Streaks
  if (
    weather.particles === 'rain-streaks' ||
    weather.particles === 'drizzle-mist' ||
    weather.particles === 'sleet-mix' ||
    s === 'rain' ||
    s === 'drizzle' ||
    s === 'sunshower' ||
    s === 'thunderstorm' ||
    s === 'typhoon'
  ) {
    const isMud = weather.dustOverlay !== 'none';
    const isHeavy = s === 'thunderstorm' || s === 'typhoon' || weather.severity === 'heavy';
    ctx.strokeStyle = isMud ? 'rgba(217, 168, 98, 0.44)' : 'rgba(186, 230, 253, 0.38)';
    ctx.lineWidth = isHeavy ? 1.4 : 1.05;
    const dropCount = isHeavy ? 96 : s === 'drizzle' ? 42 : 68;
    const slant = s === 'typhoon' ? -15 : -7;
    for (let i = 0; i < dropCount; i += 1) {
      const seed = (i * 197.3) % 1;
      const speed = (isHeavy ? 460 : 330) + (i % 5) * 45;
      const rx = ((seed * vpW * 1.3 + elapsedSec * (isHeavy ? 160 : 95) + i * 37) % (vpW + 140)) - 70;
      const ry = ((i * 53 + elapsedSec * speed) % (vpH + 80)) - 40;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx + slant, ry + (isHeavy ? 22 : 16));
      ctx.stroke();
    }
  }

  // 7. Snow / Blizzard / Frost / Sleet Flurries
  if (
    weather.particles === 'snowflakes' ||
    weather.particles === 'sleet-mix' ||
    weather.particles === 'ice-diamonds' ||
    s === 'snow' ||
    s === 'blizzard_coldwave'
  ) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.80)';
    const flakeCount = s === 'blizzard_coldwave' ? 92 : 56;
    for (let i = 0; i < flakeCount; i += 1) {
      const seed = (i * 131.7) % 1;
      const speed = (s === 'blizzard_coldwave' ? 90 : 42) + (i % 4) * 14;
      const sway = Math.sin(elapsedSec * 1.4 + i) * (s === 'blizzard_coldwave' ? 28 : 16);
      const sx = (((seed * vpW + sway + elapsedSec * 14) % (vpW + 40)) + (vpW + 40)) % (vpW + 40) - 20;
      const sy = ((i * 41 + elapsedSec * speed) % (vpH + 30)) - 15;
      const radius = 1.5 + (i % 3) * 0.85;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 8. Wind Gale / Typhoon Ribbons
  if (weather.particles === 'wind-ribbons' || s === 'wind_gale' || s === 'typhoon') {
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.34)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 8; i += 1) {
      const wx = ((elapsedSec * 220 + i * 190) % (vpW + 220)) - 110;
      const wy = ((i * 97 + 60) % (vpH - 80)) + 40;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.quadraticCurveTo(wx + 45, wy - 10, wx + 90, wy + 2);
      ctx.stroke();
    }
  }

  // 9. Thunderstorm / Dry Lightning Periodic Glint
  if (weather.accent === 'lightning-glint' || s === 'thunderstorm' || s === 'dry_lightning') {
    const flashCycle = elapsedSec % 5.7;
    if (flashCycle < 0.14) {
      const alpha = (1 - flashCycle / 0.14) * 0.28;
      ctx.fillStyle = `rgba(224, 242, 254, ${alpha.toFixed(2)})`;
      ctx.fillRect(0, 0, vpW, vpH);
    }
  }

  ctx.restore();
}
