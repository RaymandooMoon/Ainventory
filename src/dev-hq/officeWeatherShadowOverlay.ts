/**
 * Live Weather & Dynamic Architectural Sun/Shadow Engine for `ainvtry.com/dev`.
 *
 * Mirrors the main Ainventory app's live weather atmosphere (`CLEAR`, `CLOUDY`, `RAIN`, `SNOW`, `NIGHT`):
 * - Computes a live directional sun vector from local time (or selected weather preset) so every
 *   desk, chair, and employee casts a realistic angled shadow across the floor.
 * - Renders diagonal sunlit window light shafts (morning/day/golden-hour), cool diffused overcast
 *   shading, animated diagonal rain streaks, gentle snow flurries, and warm night-time desk glow.
 */

import type { StageDrawTransform } from './officeStageAssets.ts';

export type DevHqWeatherCondition = 'CLEAR' | 'CLOUDY' | 'RAIN' | 'SNOW' | 'NIGHT';

export interface DevHqWeatherState {
  readonly condition: DevHqWeatherCondition;
  readonly tempC: number | null;
  readonly labelKo: string;
  readonly labelEn: string;
  /** Hour in 0..24 local time for dynamic sun angle */
  readonly localHour: number;
  readonly isManualOverride: boolean;
}

export interface SunShadowVector {
  /** Shadow X offset in logical pixels per unit height */
  readonly dx: number;
  /** Shadow Y offset in logical pixels per unit height */
  readonly dy: number;
  /** Shadow opacity 0..1 */
  readonly opacity: number;
  /** Ambient sunlight shaft color */
  readonly shaftRgba: string;
  /** Full-scene atmospheric tint */
  readonly tintRgba: string;
}

export function mapWeatherCodeToCondition(
  weatherCode: number | null | undefined,
  localHour: number
): DevHqWeatherCondition {
  if (localHour >= 20 || localHour < 6) {
    if (typeof weatherCode === 'number') {
      if ((weatherCode >= 71 && weatherCode <= 77) || weatherCode === 85 || weatherCode === 86) return 'SNOW';
      if ((weatherCode >= 51 && weatherCode <= 67) || (weatherCode >= 80 && weatherCode <= 82) || weatherCode >= 95) {
        return 'RAIN';
      }
    }
    return 'NIGHT';
  }
  if (typeof weatherCode !== 'number') return 'CLEAR';
  if ((weatherCode >= 71 && weatherCode <= 77) || weatherCode === 85 || weatherCode === 86) return 'SNOW';
  if ((weatherCode >= 51 && weatherCode <= 67) || (weatherCode >= 80 && weatherCode <= 82) || weatherCode >= 95) {
    return 'RAIN';
  }
  if (weatherCode >= 2 && weatherCode <= 48) return 'CLOUDY';
  return 'CLEAR';
}

export function createDefaultWeatherState(condition?: DevHqWeatherCondition): DevHqWeatherState {
  const nowHour = new Date().getHours() + new Date().getMinutes() / 60;
  const resolved = condition ?? (nowHour >= 20 || nowHour < 6 ? 'NIGHT' : 'CLEAR');
  const labels: Record<DevHqWeatherCondition, { ko: string; en: string }> = {
    CLEAR: { ko: '맑음', en: 'Clear' },
    CLOUDY: { ko: '흐림', en: 'Cloudy' },
    RAIN: { ko: '비', en: 'Rain' },
    SNOW: { ko: '눈', en: 'Snow' },
    NIGHT: { ko: '야간', en: 'Night' },
  };
  return {
    condition: resolved,
    tempC: null,
    labelKo: labels[resolved].ko,
    labelEn: labels[resolved].en,
    localHour: nowHour,
    isManualOverride: Boolean(condition),
  };
}

export function computeSunShadowVector(weather: DevHqWeatherState): SunShadowVector {
  const h = weather.localHour;
  // Normalize daylight 6..19 -> -1..+1 (east morning -> west golden hour)
  const dayNorm = Math.max(-1, Math.min(1, (h - 12.5) / 6.5));

  if (weather.condition === 'NIGHT') {
    return {
      dx: 3.5,
      dy: 2.5,
      opacity: 0.28,
      shaftRgba: 'rgba(148, 163, 184, 0.06)',
      tintRgba: 'rgba(15, 23, 42, 0.30)',
    };
  }
  if (weather.condition === 'RAIN') {
    return {
      dx: 4.0,
      dy: 3.0,
      opacity: 0.22,
      shaftRgba: 'rgba(148, 163, 184, 0.08)',
      tintRgba: 'rgba(30, 41, 59, 0.16)',
    };
  }
  if (weather.condition === 'SNOW') {
    return {
      dx: 3.0,
      dy: 2.8,
      opacity: 0.16,
      shaftRgba: 'rgba(241, 245, 249, 0.14)',
      tintRgba: 'rgba(226, 232, 240, 0.12)',
    };
  }
  if (weather.condition === 'CLOUDY') {
    return {
      dx: dayNorm * 5.0 + 2.0,
      dy: 3.2,
      opacity: 0.18,
      shaftRgba: 'rgba(226, 232, 240, 0.09)',
      tintRgba: 'rgba(71, 85, 105, 0.07)',
    };
  }

  // CLEAR daylight / golden hour
  const isGolden = h >= 16.5 || h <= 8.5;
  return {
    dx: dayNorm * 9.5 + 3.5,
    dy: 4.2 + Math.abs(dayNorm) * 2.2,
    opacity: isGolden ? 0.30 : 0.24,
    shaftRgba: isGolden ? 'rgba(253, 224, 171, 0.16)' : 'rgba(255, 251, 235, 0.14)',
    tintRgba: isGolden ? 'rgba(251, 191, 36, 0.05)' : 'rgba(255, 255, 255, 0)',
  };
}

/**
 * Draws a soft directional contact + cast shadow beneath any furniture or character entity,
 * dynamically angled by the live sun vector.
 */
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

/**
 * Renders full-stage atmospheric lighting, sunlit window shafts, and live weather particles
 * (rain streaks, snow flurries, night ambient mood) over the office canvas.
 */
export function drawOfficeWeatherAndLightingOverlay(
  ctx: CanvasRenderingContext2D,
  weather: DevHqWeatherState,
  tf: StageDrawTransform,
  vpW: number,
  vpH: number,
  elapsedSec: number
): void {
  const sun = computeSunShadowVector(weather);
  ctx.save();

  // 1. Atmospheric color grading veil
  if (sun.tintRgba !== 'rgba(255, 255, 255, 0)') {
    ctx.fillStyle = sun.tintRgba;
    ctx.fillRect(0, 0, vpW, vpH);
  }

  // 2. Diagonal architectural sunlight shafts streaming from upper panoramic windows
  if (weather.condition === 'CLEAR' || weather.condition === 'CLOUDY') {
    const beamCount = 4;
    for (let i = 0; i < beamCount; i += 1) {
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

  // 3. Night-time warm architectural pool lights in the Grand Boardroom & Espresso Bar
  if (weather.condition === 'NIGHT') {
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

  // 4. Live Rain Streaks
  if (weather.condition === 'RAIN') {
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.36)';
    ctx.lineWidth = 1.15;
    const dropCount = 68;
    for (let i = 0; i < dropCount; i += 1) {
      const seed = (i * 197.3) % 1;
      const speed = 340 + (i % 5) * 45;
      const rx = ((seed * vpW * 1.3 + elapsedSec * 95 + i * 37) % (vpW + 120)) - 60;
      const ry = ((i * 53 + elapsedSec * speed) % (vpH + 80)) - 40;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 7, ry + 18);
      ctx.stroke();
    }
  }

  // 5. Live Snow Flurries
  if (weather.condition === 'SNOW') {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    const flakeCount = 56;
    for (let i = 0; i < flakeCount; i += 1) {
      const seed = (i * 131.7) % 1;
      const speed = 42 + (i % 4) * 14;
      const sway = Math.sin(elapsedSec * 1.4 + i) * 16;
      const sx = ((seed * vpW + sway + elapsedSec * 12) % (vpW + 40) + (vpW + 40)) % (vpW + 40) - 20;
      const sy = ((i * 41 + elapsedSec * speed) % (vpH + 30)) - 15;
      const radius = 1.5 + (i % 3) * 0.85;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}
