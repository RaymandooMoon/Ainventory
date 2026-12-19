import type { UVRect } from './execSuiteSceneData.ts';
import type { StageRect } from './stageCameraMath.ts';

type EmitterInput = {
  uv: UVRect;
  lights: number;
  noir: number;
  boardroom: boolean;
  accent?: string;
};

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** Keep the source in stage coordinates. The wall, desk, and actors share the same dimmer. */
export function logoEmitter({ uv, lights, noir, boardroom, accent }: EmitterInput) {
  const rgb = accent && /^#[0-9a-f]{6}$/i.test(accent)
    ? [1, 3, 5].map(i => parseInt(accent.slice(i, i + 2), 16)).join(', ')
    : '255, 189, 104';
  return {
    rgb,
    power: clamp(lights) * (0.31 + clamp(noir) * 0.69),
    u: (uv.u1 + uv.u2) / 2,
    v: (uv.v1 + uv.v2) * (accent ? (boardroom ? 0.495 : 0.535) : 0.5),
    width: Math.max(0, uv.u2 - uv.u1),
    boardroom,
  };
}

type Emitter = ReturnType<typeof logoEmitter>;

export function logoRimAt(light: Emitter, u: number, feetV: number) {
  // Sample near shoulder height. A compact falloff keeps the far side of each room dark.
  const dx = (light.u - u) * 16 / 9;
  const dy = light.v - (feetV - 0.09);
  const range = light.boardroom ? 0.48 : 0.4;
  const attenuation = clamp(1 - (dx * dx + dy * dy) / (range * range));
  const alpha = light.power * attenuation ** 2 * 0.32;
  return alpha > 0.01 ? { alpha, rgb: light.rgb, fromRight: dx > 0 } : undefined;
}

/** Bounded gradients avoid a fullscreen blur or a second canvas per frame. */
function pool(
  ctx: CanvasRenderingContext2D, rgb: string, intensity: number,
  x: number, y: number, rx: number, ry: number, slope: number
) {
  if (intensity < 0.001 || rx <= 0 || ry <= 0) return;
  ctx.save();
  ctx.transform(rx, slope * rx, 0, ry, x, y);
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha *= intensity;
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(${rgb}, 1)`);
  gradient.addColorStop(0.42, `rgba(${rgb}, 0.54)`);
  gradient.addColorStop(0.78, `rgba(${rgb}, 0.085)`);
  gradient.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

export function drawLogoSpill(ctx: CanvasRenderingContext2D, rect: StageRect, light: Emitter) {
  const { rgb, power, u, v, width, boardroom } = light;
  if (power < 0.002 || width <= 0) return;
  const { ox, oy, drawW: w, drawH: h } = rect;
  const x = ox + u * w;
  const y = oy + v * h;
  const span = width * w;
  ctx.save();
  // Both scenes use the same sloped marble wall. Stop the glow at the roof and window seams.
  ctx.beginPath();
  ctx.moveTo(ox + 0.5 * w, oy + 0.104 * h);
  ctx.lineTo(ox + 0.8 * w, oy + 0.362 * h);
  ctx.lineTo(ox + 0.8 * w, oy + 0.625 * h);
  ctx.lineTo(ox + 0.5 * w, oy + 0.355 * h);
  ctx.closePath();
  ctx.clip();
  pool(ctx, rgb, power * 0.18, x, y, span * 0.92, span * 0.44, 0.484);
  pool(ctx, rgb, power * 0.21, x, y, span * 0.6, span * 0.16, 0.484);
  ctx.restore();
  // Floor bounce is drawn before the depth queue so objects can occlude it.
  pool(ctx, rgb, power * (boardroom ? 0.095 : 0.14),
    x - 0.035 * w, y + 0.213 * h, span * 0.74, 0.089 * h, 0.484);
}

/** Place the reflection on the foreground tabletop before drawing laptops and hands. */
export function drawLogoReflection(ctx: CanvasRenderingContext2D, rect: StageRect, light: Emitter) {
  const { boardroom, power, rgb } = light;
  const u = boardroom ? 0.53 : 0.546;
  const v = boardroom ? 0.55 : 0.435;
  const strength = logoRimAt(light, u, v + 0.09)?.alpha ?? 0;
  if (!strength || power <= 0) return;
  const x = rect.ox + u * rect.drawW;
  const y = rect.oy + v * rect.drawH;
  const width = (boardroom ? 0.087 : 0.046) * rect.drawW;
  pool(ctx, rgb, strength * 0.8, x, y, width, width * 0.38, 0.484);
  pool(ctx, rgb, strength * 0.38, x, y, width * 0.68, width * 0.08, 0.484);
}
