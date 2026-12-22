/**
 * Dynamic Light-Aware Silhouette Cast Shadows & Character Relighting Engine
 *
 * Computes physically motivated isometric shadows and atmospheric character lighting
 * driven by:
 * - 24h solar clock (`solarHour` + day / golden / noir weights)
 * - Live weather attenuation (clear, rain, thunderstorm, snow, fog, yellow dust)
 * - Panoramic curtain openness (`curtainAlpha`)
 * - Architectural cove lights, desk lamps, and Boardroom OLED war-room wall bounce
 */

import { drawSpriteFrame } from './staffGait.ts';
import type { RoomId } from './boardroomSceneData.ts';
import type { SliceWeatherKind, SliceWeatherLevel } from './execAutonomousLife.ts';
import type { UVPoint, UVRect } from './execSuiteSceneData.ts';
import type { StageRect } from './stageCameraMath.ts';

export interface SolarWeights {
  readonly day: number;
  readonly golden: number;
  readonly noir: number;
}

export interface SceneLightingState {
  readonly sunElevation: number;
  readonly sunDirectStrength: number;
  /** Skew X applied to projected character silhouette on the isometric floor (positive = right/away from NW windows) */
  readonly castSkewX: number;
  /** Vertical compression of projected silhouette on the isometric floor (0.18..0.44) */
  readonly castScaleY: number;
  /** Slight isometric Y-skew along floor diagonal */
  readonly castSkewY: number;
  /** Opacity of the projected silhouette cast shadow */
  readonly castOpacity: number;
  /** Opacity of the tight ambient-occlusion contact shadow directly under shoes */
  readonly contactOpacity: number;
  /** Shadow color RGB triplet (cool slate in day, warm plum in golden hour, OLED charcoal at night) */
  readonly shadowRgb: readonly [number, number, number];
  /** Tabletop laptop offset shadow vector in normalized scale pixels */
  readonly laptopShadowDx: number;
  readonly laptopShadowDy: number;
  readonly laptopShadowOpacity: number;
  /** Character relighting controls */
  readonly windowRimRgba: string;
  readonly windowRimAlpha: number;
  readonly ambientDarkenRgba: string;
  readonly ambientDarkenAlpha: number;
  readonly warmLampRimAlpha: number;
  readonly oledBounceAlpha: number;
  readonly logoRim?: { alpha: number; rgb: string; fromRight: boolean };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function computeSceneLighting(params: {
  solarHour: number;
  solar: SolarWeights;
  weather: SliceWeatherKind;
  weatherLevel?: SliceWeatherLevel;
  curtainAlpha: number;
  lightsAlpha: number;
  isBoardroom: boolean;
  boardroomOledActive: boolean;
}): SceneLightingState {
  const { solarHour, solar, weather, weatherLevel = 2, curtainAlpha, lightsAlpha, isBoardroom, boardroomOledActive } = params;

  const baseAtten =
    weather === 'thunderstorm'
      ? 0.22
      : weather === 'rain'
        ? 0.34
        : weather === 'fog'
          ? 0.38
          : weather === 'snow'
            ? 0.56
            : weather === 'yellow_dust'
              ? 0.58
              : weather === 'haze'
                ? 0.74
                : 1.0;
  const levelFactor = weatherLevel === 1 ? 0.65 : weatherLevel === 3 ? 1.35 : 1.0;
  const weatherAtten = weather === 'clear' ? 1.0 : clamp01(1 - (1 - baseAtten) * levelFactor);

  // Panoramic glass windows sit on the NW (upper-left) wall in both rooms.
  const dayProgress = clamp01((solarHour - 6.5) / 12.5);
  const sunElevation = Math.sin(dayProgress * Math.PI);
  const sunDirectStrength = clamp01((solar.day * 0.88 + solar.golden * 1.0) * (1 - curtainAlpha * 0.78) * weatherAtten);

  // Low sun (morning / golden hour) projects longer diagonal shadows down-right away from the windows;
  // Midday sun casts shorter, crisper shadows; night relies on overhead architectural cove + desk lamps.
  const lowSunFactor = 1 - sunElevation * 0.68;
  const sunSkewX = 0.52 + lowSunFactor * 0.72 + (dayProgress - 0.5) * 0.24;
  const sunScaleY = 0.22 + lowSunFactor * 0.20;
  const sunSkewY = 0.14 + (dayProgress - 0.5) * 0.08;

  const nightSkewX = isBoardroom ? -0.22 : 0.18;
  const nightScaleY = 0.18;
  const nightSkewY = 0.06;

  const sunMix = clamp01(sunDirectStrength * 1.15);
  const castSkewX = nightSkewX * (1 - sunMix) + sunSkewX * sunMix;
  const castScaleY = nightScaleY * (1 - sunMix) + sunScaleY * sunMix;
  const castSkewY = nightSkewY * (1 - sunMix) + sunSkewY * sunMix;

  const nightCastOp = 0.16 + lightsAlpha * 0.10;
  const dayCastOp = 0.22 + (1 - sunElevation) * 0.10;
  const castOpacity = clamp01(
    nightCastOp * (1 - sunMix) + dayCastOp * sunMix * (0.55 + weatherAtten * 0.45)
  );

  const contactOpacity = clamp01(
    0.34 + solar.noir * 0.16 + sunDirectStrength * 0.06 - curtainAlpha * 0.04
  );

  const r = Math.round(14 * solar.day + 28 * solar.golden + 6 * solar.noir);
  const g = Math.round(20 * solar.day + 16 * solar.golden + 8 * solar.noir);
  const b = Math.round(34 * solar.day + 24 * solar.golden + 14 * solar.noir);

  const laptopShadowDx = castSkewX * 2.6;
  const laptopShadowDy = 1.6 + castScaleY * 2.4;
  const laptopShadowOpacity = clamp01(0.26 + solar.noir * 0.14 + sunDirectStrength * 0.08);

  const isDiffuse = weather === 'yellow_dust' || weather === 'haze' || weather === 'fog';
  const isWarmSun = solar.golden > 0.22 && !isDiffuse;
  // Dust, haze and fog scatter the sun into a soft, muted rim instead of a saturated glow.
  const windowRimRgba =
    weather === 'yellow_dust'
      ? '214, 194, 158'
      : weather === 'haze' || weather === 'fog'
        ? '222, 224, 226'
        : isWarmSun
          ? '255, 174, 84'
          : '245, 250, 255';
  const windowRimAlpha = clamp01(sunDirectStrength * (isWarmSun ? 0.26 : 0.11));

  const ambientDarkenRgba = solar.golden > 0.28 ? '28, 16, 30' : '8, 12, 22';
  const ambientDarkenAlpha = clamp01(
    solar.noir * 0.17 + solar.golden * 0.06 +
      (weather === 'thunderstorm' ? 0.05 + (weatherLevel - 1) * 0.03 : weather === 'rain' && weatherLevel === 3 ? 0.04 : 0)
  );

  const warmLampRimAlpha = clamp01(lightsAlpha * (solar.noir * 0.85 + solar.golden * 0.45) * 0.22);
  const oledBounceAlpha = isBoardroom && boardroomOledActive ? clamp01(0.11 + solar.noir * 0.09) : 0;

  return {
    sunElevation,
    sunDirectStrength,
    castSkewX,
    castScaleY,
    castSkewY,
    castOpacity,
    contactOpacity,
    shadowRgb: [r, g, b],
    laptopShadowDx,
    laptopShadowDy,
    laptopShadowOpacity,
    windowRimRgba,
    windowRimAlpha,
    ambientDarkenRgba,
    ambientDarkenAlpha,
    warmLampRimAlpha,
    oledBounceAlpha,
  };
}

const silhouetteCache = new Map<string, HTMLCanvasElement>();
let scratchSpriteCanvas: HTMLCanvasElement | null = null;

function getSilhouetteCanvas(spriteKey: string, img: HTMLImageElement): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || !img.complete || img.naturalWidth <= 0) return null;
  const cached = silhouetteCache.get(spriteKey);
  if (cached) return cached;

  const w = Math.min(180, img.naturalWidth);
  const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const sctx = c.getContext('2d');
  if (!sctx) return null;

  sctx.clearRect(0, 0, w, h);
  drawSpriteFrame(sctx, img, spriteKey, 0, 0, w, h);
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = '#07090F';
  sctx.fillRect(0, 0, w, h);

  silhouetteCache.set(spriteKey, c);
  return c;
}

function getScratchCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const rw = Math.max(16, Math.ceil(w));
  const rh = Math.max(16, Math.ceil(h));
  if (!scratchSpriteCanvas) {
    scratchSpriteCanvas = document.createElement('canvas');
  }
  if (scratchSpriteCanvas.width < rw || scratchSpriteCanvas.height < rh) {
    scratchSpriteCanvas.width = Math.max(scratchSpriteCanvas.width, rw);
    scratchSpriteCanvas.height = Math.max(scratchSpriteCanvas.height, rh);
  }
  return scratchSpriteCanvas;
}

function clipToFloorPolys(
  ctx: CanvasRenderingContext2D,
  rect: StageRect,
  floorPolys: readonly (readonly UVPoint[])[]
) {
  ctx.beginPath();
  for (const poly of floorPolys) {
    poly.forEach((p, idx) => {
      const px = rect.ox + p.u * rect.drawW;
      const py = rect.oy + p.v * rect.drawH;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
  }
  ctx.clip();
}

export function renderDynamicCharacterShadow(params: {
  ctx: CanvasRenderingContext2D;
  spriteKey: string;
  spriteImg: HTMLImageElement | undefined;
  sx: number;
  sy: number;
  drawW: number;
  targetH: number;
  flipX: boolean;
  isSeatedPose: boolean;
  roomId: RoomId;
  actorSpriteGroup: 'anchor' | 'mirror' | 'forge';
  lighting: SceneLightingState;
  rect: StageRect;
  floorClipPolys: readonly (readonly UVPoint[])[];
}) {
  const {
    ctx,
    spriteKey,
    spriteImg,
    sx,
    sy,
    drawW,
    targetH,
    flipX,
    isSeatedPose,
    roomId,
    actorSpriteGroup,
    lighting,
    rect,
    floorClipPolys,
  } = params;
  const [sr, sg, sb] = lighting.shadowRgb;

  if (!isSeatedPose) {
    if (spriteImg && lighting.castOpacity > 0.03) {
      const sil = getSilhouetteCanvas(spriteKey, spriteImg);
      if (sil) {
        ctx.save();
        clipToFloorPolys(ctx, rect, floorClipPolys);
        ctx.translate(sx, sy - 1 * rect.scale);
        // Sprite occupies negative Y (-targetH..0) above feet; negating skewX & scaleY projects
        // the head/torso silhouette physically down-right (+X, +Y) across the floor away from NW windows!
        ctx.transform(1, lighting.castSkewY, -lighting.castSkewX, -lighting.castScaleY, 0, 0);
        if (flipX) ctx.scale(-1, 1);
        ctx.globalAlpha = lighting.castOpacity;
        ctx.drawImage(sil, -drawW * 0.5, -targetH, drawW, targetH);
        ctx.restore();
      }
    }

    ctx.save();
    const rx = targetH * 0.24;
    const ry = targetH * 0.088;
    const shiftX = lighting.castSkewX * 2.2 * rect.scale;
    const grad = ctx.createRadialGradient(
      sx + shiftX * 0.35,
      sy - 1,
      rx * 0.14,
      sx + shiftX * 0.35,
      sy - 1,
      rx
    );
    grad.addColorStop(0, `rgba(${sr}, ${sg}, ${sb}, ${lighting.contactOpacity})`);
    grad.addColorStop(0.62, `rgba(${sr}, ${sg}, ${sb}, ${lighting.contactOpacity * 0.46})`);
    grad.addColorStop(1, `rgba(${sr}, ${sg}, ${sb}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(sx + shiftX * 0.35, sy - 1, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (actorSpriteGroup !== 'anchor') {
    const footOffsetX =
      actorSpriteGroup === 'mirror'
        ? targetH * (roomId === 'boardroom-suite' ? 0.075 : 0.095)
        : -targetH * (roomId === 'boardroom-suite' ? 0.125 : 0.105);
    const footOffsetY = roomId === 'boardroom-suite' ? -1.4 * rect.scale : -1.2 * rect.scale;
    const rx = targetH * 0.19;
    const ry = targetH * 0.056;
    const cx = sx + footOffsetX;
    const cy = sy + footOffsetY;

    ctx.save();
    const grad = ctx.createRadialGradient(cx, cy, rx * 0.15, cx, cy, rx);
    grad.addColorStop(0, `rgba(${sr}, ${sg}, ${sb}, ${Math.min(0.54, lighting.contactOpacity * 1.15)})`);
    grad.addColorStop(0.6, `rgba(${sr}, ${sg}, ${sb}, ${Math.min(0.32, lighting.contactOpacity * 0.55)})`);
    grad.addColorStop(1, `rgba(${sr}, ${sg}, ${sb}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

export function renderTabletopLaptopShadow(
  ctx: CanvasRenderingContext2D,
  uv: UVRect,
  lighting: SceneLightingState,
  rect: StageRect
) {
  const [sr, sg, sb] = lighting.shadowRgb;
  const cx = rect.ox + ((uv.u1 + uv.u2) * 0.5) * rect.drawW + lighting.laptopShadowDx * rect.scale * 0.45;
  const cy = rect.oy + (uv.v1 + (uv.v2 - uv.v1) * 0.72) * rect.drawH + lighting.laptopShadowDy * rect.scale * 0.25;
  const rx = ((uv.u2 - uv.u1) * rect.drawW) * 0.42;
  const ry = ((uv.v2 - uv.v1) * rect.drawH) * 0.24;

  ctx.save();
  const grad = ctx.createRadialGradient(cx, cy, rx * 0.18, cx, cy, rx);
  grad.addColorStop(0, `rgba(${sr}, ${sg}, ${sb}, ${lighting.laptopShadowOpacity * 0.72})`);
  grad.addColorStop(0.68, `rgba(${sr}, ${sg}, ${sb}, ${lighting.laptopShadowOpacity * 0.24})`);
  grad.addColorStop(1, `rgba(${sr}, ${sg}, ${sb}, 0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawRelitExecutiveSprite(params: {
  ctx: CanvasRenderingContext2D;
  spriteImg: HTMLImageElement;
  leftX: number;
  topY: number;
  drawW: number;
  targetH: number;
  flipX: boolean;
  lighting: SceneLightingState;
  deskLampLit: boolean;
  boardroomOledLit: boolean;
  spriteKey?: string;
}) {
  const { ctx, spriteImg, leftX, topY, drawW, targetH, flipX, lighting, deskLampLit, boardroomOledLit } = params;
  const needsRelight =
    !!lighting.logoRim ||
    lighting.ambientDarkenAlpha > 0.015 ||
    lighting.windowRimAlpha > 0.015 ||
    (deskLampLit && lighting.warmLampRimAlpha > 0.015) ||
    (boardroomOledLit && lighting.oledBounceAlpha > 0.015);

  const pxW = Math.max(16, Math.ceil(drawW * 2));
  const pxH = Math.max(16, Math.ceil(targetH * 2));
  const scratch = needsRelight ? getScratchCanvas(pxW, pxH) : null;

  if (!scratch) {
    ctx.save();
    ctx.translate(leftX + drawW * 0.5, topY + targetH);
    if (flipX) ctx.scale(-1, 1);
    drawSpriteFrame(ctx, spriteImg, params.spriteKey ?? '', -drawW * 0.5, -targetH, drawW, targetH);
    ctx.restore();
    return;
  }

  const sctx = scratch.getContext('2d');
  if (!sctx) return;

  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, pxW, pxH);
  sctx.translate(pxW * 0.5, pxH);
  if (flipX) sctx.scale(-1, 1);
  drawSpriteFrame(sctx, spriteImg, params.spriteKey ?? '', -pxW * 0.5, -pxH, pxW, pxH);
  sctx.restore();

  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.globalCompositeOperation = 'source-atop';

  if (lighting.ambientDarkenAlpha > 0.015) {
    const shadeGrad = sctx.createLinearGradient(0, 0, pxW, pxH * 0.55);
    shadeGrad.addColorStop(0, `rgba(${lighting.ambientDarkenRgba}, ${lighting.ambientDarkenAlpha * 0.42})`);
    shadeGrad.addColorStop(1, `rgba(${lighting.ambientDarkenRgba}, ${lighting.ambientDarkenAlpha})`);
    sctx.fillStyle = shadeGrad;
    sctx.fillRect(0, 0, pxW, pxH);
  }

  if (lighting.windowRimAlpha > 0.015) {
    const rimGrad = sctx.createLinearGradient(0, 0, pxW * 0.62, pxH * 0.25);
    rimGrad.addColorStop(0, `rgba(${lighting.windowRimRgba}, ${lighting.windowRimAlpha})`);
    rimGrad.addColorStop(0.55, `rgba(${lighting.windowRimRgba}, ${lighting.windowRimAlpha * 0.22})`);
    rimGrad.addColorStop(1, `rgba(${lighting.windowRimRgba}, 0)`);
    sctx.fillStyle = rimGrad;
    sctx.fillRect(0, 0, pxW, pxH);
  }

  if (lighting.logoRim) {
    const { rgb, alpha, fromRight } = lighting.logoRim;
    // Apply after mirroring, on the illuminated edge of the actual sprite only.
    const edge = sctx.createLinearGradient(fromRight ? pxW : 0, 0, pxW * 0.5, pxH * 0.36);
    edge.addColorStop(0, `rgba(${rgb}, ${alpha})`);
    edge.addColorStop(0.6, `rgba(${rgb}, ${alpha * 0.28})`);
    edge.addColorStop(1, `rgba(${rgb}, 0)`);
    sctx.fillStyle = edge;
    sctx.fillRect(0, 0, pxW, pxH);
  }

  if (deskLampLit && lighting.warmLampRimAlpha > 0.015) {
    const lampGrad = sctx.createRadialGradient(
      pxW * 0.5,
      pxH * 0.44,
      pxW * 0.06,
      pxW * 0.5,
      pxH * 0.44,
      pxW * 0.55
    );
    lampGrad.addColorStop(0, `rgba(255, 206, 138, ${lighting.warmLampRimAlpha})`);
    lampGrad.addColorStop(1, 'rgba(255, 206, 138, 0)');
    sctx.fillStyle = lampGrad;
    sctx.fillRect(0, 0, pxW, pxH);
  }

  if (boardroomOledLit && lighting.oledBounceAlpha > 0.015) {
    const oledGrad = sctx.createLinearGradient(pxW, 0, pxW * 0.35, pxH * 0.45);
    oledGrad.addColorStop(0, `rgba(96, 204, 255, ${lighting.oledBounceAlpha})`);
    oledGrad.addColorStop(1, 'rgba(96, 204, 255, 0)');
    sctx.fillStyle = oledGrad;
    sctx.fillRect(0, 0, pxW, pxH);
  }

  sctx.restore();

  ctx.drawImage(scratch, 0, 0, pxW, pxH, leftX, topY, drawW, targetH);
}
