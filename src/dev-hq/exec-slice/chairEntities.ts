/**
 * Independent 2-Layer Photorealistic ChairEntity System (`exec-suite` + `boardroom-suite`)
 *
 * Replaces baked-in static chairs with independent depth-sorted furniture entities:
 * - Layer 1 (`base`, depthV < seatedAgent.v): grounded shadow, 5-star brushed chrome swivel
 *   caster base, hydraulic column, and photorealistic leather seat shell + far armrest.
 * - Layer 2 (`backrest`, depthV > seatedAgent.v for camera-facing-back chairs ARO & CTO):
 *   photorealistic sculpted leather backrest drawn IN FRONT of the seated executive's hips
 *   and lower back so characters sit physically nestled INSIDE their chairs instead of floating!
 * - Stand-Up / Sit-Down Kinematics: chairs smoothly roll back along each desk's axis and
 *   swivel slightly when their executive stands up, and glide smoothly inward when sitting down.
 */

import { EXEC_SUITE_H, EXEC_SUITE_W, type FixedDeskId, type UVPoint, type UVRect } from './execSuiteSceneData.ts';
import type { SimExecutiveAgent } from './execAutonomousLife.ts';
import type { StageRect } from './stageCameraMath.ts';

export interface ChairEntitySpec {
  readonly deskId: FixedDeskId;
  readonly bboxUV: UVRect;
  readonly casterCenterUV: UVPoint | null;
  readonly baseDepthV: number;
  readonly backrestDepthV: number | null;
  readonly pushVectorUV: { readonly du: number; readonly dv: number };
  readonly awaySwivelRad: number;
  readonly isLightLeather: boolean;
}

export interface ChairEntityState {
  readonly spec: ChairEntitySpec;
  occupied: boolean;
  /** 0 = tucked neatly into desk (seated), 1 = rolled out & slightly turned (standing/away) */
  pushOut: number;
  /** Current subtle swivel angle in radians */
  swivelRad: number;
}

export interface ChairSpriteBank {
  readonly ceo: { readonly fullNoir: HTMLImageElement; readonly fullDay: HTMLImageElement };
  readonly aro: {
    readonly baseNoir: HTMLImageElement;
    readonly baseDay: HTMLImageElement;
    readonly backrestNoir: HTMLImageElement;
    readonly backrestDay: HTMLImageElement;
  };
  readonly cto: {
    readonly baseNoir: HTMLImageElement;
    readonly baseDay: HTMLImageElement;
    readonly backrestNoir: HTMLImageElement;
    readonly backrestDay: HTMLImageElement;
  };
}

function pxBoxToUV(left: number, top: number, width: number, height: number): UVRect {
  return {
    u1: left / EXEC_SUITE_W,
    v1: top / EXEC_SUITE_H,
    u2: (left + width) / EXEC_SUITE_W,
    v2: (top + height) / EXEC_SUITE_H,
  };
}

export const EXEC_CHAIR_SPECS: Record<FixedDeskId, ChairEntitySpec> = {
  ceo: {
    deskId: 'ceo',
    bboxUV: pxBoxToUV(721, 255, 70, 82),
    casterCenterUV: null,
    baseDepthV: 0.472,
    backrestDepthV: null, // CEO faces forward toward camera -> chair stays strictly behind Anchor!
    pushVectorUV: { du: 0.0085, dv: -0.006 },
    awaySwivelRad: 0.05,
    isLightLeather: false,
  },
  aro: {
    deskId: 'aro',
    bboxUV: pxBoxToUV(504, 376, 66, 94),
    casterCenterUV: { u: 530 / EXEC_SUITE_W, v: 448 / EXEC_SUITE_H },
    baseDepthV: 0.585,
    backrestDepthV: 0.612, // Strictly in front of seated Mirror (v = 0.592)!
    pushVectorUV: { du: -0.0085, dv: 0.009 },
    awaySwivelRad: -0.06,
    isLightLeather: true,
  },
  cto: {
    deskId: 'cto',
    bboxUV: pxBoxToUV(765, 462, 72, 98),
    casterCenterUV: { u: 806 / EXEC_SUITE_W, v: 542 / EXEC_SUITE_H },
    baseDepthV: 0.696,
    backrestDepthV: 0.728, // Strictly in front of seated Forge (v = 0.713)!
    pushVectorUV: { du: 0.009, dv: 0.0085 },
    awaySwivelRad: 0.065,
    isLightLeather: false,
  },
};

export function createInitialChairEntities(): Record<FixedDeskId, ChairEntityState> {
  return {
    ceo: { spec: EXEC_CHAIR_SPECS.ceo, occupied: true, pushOut: 0, swivelRad: 0 },
    aro: { spec: EXEC_CHAIR_SPECS.aro, occupied: true, pushOut: 0, swivelRad: 0 },
    cto: { spec: EXEC_CHAIR_SPECS.cto, occupied: true, pushOut: 0, swivelRad: 0 },
  };
}

export function loadChairSpriteBank(loadImg: (src: string) => HTMLImageElement, root = '/assets/dev-hq/exec-slice/chairs'): ChairSpriteBank {
  return {
    ceo: {
      fullNoir: loadImg(`${root}/chair-ceo-full-noir.webp`),
      fullDay: loadImg(`${root}/chair-ceo-full-day.webp`),
    },
    aro: {
      baseNoir: loadImg(`${root}/chair-aro-base-noir.webp`),
      baseDay: loadImg(`${root}/chair-aro-base-day.webp`),
      backrestNoir: loadImg(`${root}/chair-aro-backrest-noir.webp`),
      backrestDay: loadImg(`${root}/chair-aro-backrest-day.webp`),
    },
    cto: {
      baseNoir: loadImg(`${root}/chair-cto-base-noir.webp`),
      baseDay: loadImg(`${root}/chair-cto-base-day.webp`),
      backrestNoir: loadImg(`${root}/chair-cto-backrest-noir.webp`),
      backrestDay: loadImg(`${root}/chair-cto-backrest-day.webp`),
    },
  };
}

/**
 * Smoothly steps each chair's physical roll-out / roll-in & subtle swivel kinematics
 * based on whether its owner is currently seated in `exec-suite`.
 */
export function updateChairEntities(
  chairs: Record<FixedDeskId, ChairEntityState>,
  agents: readonly SimExecutiveAgent[],
  dt: number
): void {
  const rate = Math.min(1, dt * 4.8);
  for (const deskId of ['ceo', 'aro', 'cto'] as const) {
    const ch = chairs[deskId];
    const owner = agents.find((a) => a.bp.deskId === deskId);
    const isSeatedHere = Boolean(owner && owner.roomId === 'exec-suite' && owner.activity === 'SEATED');
    ch.occupied = isSeatedHere;

    const targetPush = isSeatedHere ? 0 : 1;
    const targetSwivel = isSeatedHere ? 0 : ch.spec.awaySwivelRad;
    ch.pushOut += (targetPush - ch.pushOut) * rate;
    ch.swivelRad += (targetSwivel - ch.swivelRad) * rate;
    if (Math.abs(ch.pushOut - targetPush) < 0.002) ch.pushOut = targetPush;
    if (Math.abs(ch.swivelRad - targetSwivel) < 0.0005) ch.swivelRad = targetSwivel;
  }
}

function getChairOffsetUV(ch: ChairEntityState): { du: number; dv: number } {
  return {
    du: ch.spec.pushVectorUV.du * ch.pushOut,
    dv: ch.spec.pushVectorUV.dv * ch.pushOut,
  };
}

/**
 * Draws a crisp isometric 5-star brushed-chrome swivel caster base, hydraulic column,
 * and grounded floor contact shadow directly beneath ARO & CTO chair shells.
 */
function drawIsometricCasterBase(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  scale: number,
  swivelRad: number,
  isNoir: boolean
): void {
  ctx.save();
  ctx.translate(centerX, centerY);

  // Soft grounded floor contact shadow under the 5-star wheel base
  const shadowGrad = ctx.createRadialGradient(0, 1.5 * scale, 2 * scale, 0, 1.5 * scale, 24 * scale);
  shadowGrad.addColorStop(0, isNoir ? 'rgba(0, 0, 0, 0.56)' : 'rgba(18, 16, 14, 0.34)');
  shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shadowGrad;
  ctx.beginPath();
  ctx.ellipse(0, 1.5 * scale, 24 * scale, 11.5 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  // 5 isometric spider arms + dual-wheel casters
  const armAngles = [0.22, 1.45, 2.72, 3.92, 5.18];
  const radiusX = 16.5 * scale;
  const radiusY = 8.2 * scale;
  const spokeColor = isNoir ? '#484D57' : '#8E96A3';
  const spokeHighlight = isNoir ? '#767D8B' : '#D5D9E0';

  for (const baseAng of armAngles) {
    const ang = baseAng + swivelRad;
    const wx = Math.cos(ang) * radiusX;
    const wy = Math.sin(ang) * radiusY;

    // Wheel caster cylinder
    ctx.fillStyle = isNoir ? '#141519' : '#26272B';
    ctx.beginPath();
    ctx.ellipse(wx, wy + 2.3 * scale, 2.6 * scale, 2.0 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Brushed gunmetal/chrome spoke arm
    ctx.strokeStyle = spokeColor;
    ctx.lineWidth = Math.max(1.2, 2.0 * scale);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -2.0 * scale);
    ctx.lineTo(wx, wy);
    ctx.stroke();

    // Subtle specular highlight along top of spoke
    ctx.strokeStyle = spokeHighlight;
    ctx.lineWidth = Math.max(0.55, 0.75 * scale);
    ctx.beginPath();
    ctx.moveTo(0, -2.5 * scale);
    ctx.lineTo(wx * 0.85, wy - 0.45 * scale);
    ctx.stroke();
  }

  // Hydraulic gas-lift cylinder connecting caster hub up into the seat pan
  const colW = 3.8 * scale;
  const colH = 16.5 * scale;
  const colGrad = ctx.createLinearGradient(-colW * 0.5, 0, colW * 0.5, 0);
  colGrad.addColorStop(0, '#141518');
  colGrad.addColorStop(0.45, isNoir ? '#525761' : '#949AA6');
  colGrad.addColorStop(1, '#101114');
  ctx.fillStyle = colGrad;
  ctx.fillRect(-colW * 0.5, -colH, colW, colH - 1.5 * scale);

  // Center brushed hub cap (muted dark gunmetal in Noir so it never glares behind dark shoes)
  ctx.fillStyle = isNoir ? '#636A75' : '#C8CDD6';
  ctx.beginPath();
  ctx.ellipse(0, -2.0 * scale, 3.6 * scale, 1.9 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawChairSpriteWithTransform(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  ch: ChairEntityState,
  rect: StageRect
): void {
  if (!img.complete || img.naturalWidth === 0) return;
  const { du, dv } = getChairOffsetUV(ch);
  const uv = ch.spec.bboxUV;
  const x = rect.ox + (uv.u1 + du) * rect.drawW;
  const y = rect.oy + (uv.v1 + dv) * rect.drawH;
  const w = (uv.u2 - uv.u1) * rect.drawW;
  const h = (uv.v2 - uv.v1) * rect.drawH;

  ctx.save();
  const cx = x + w * 0.5;
  const cy = y + h * 0.58;
  ctx.translate(cx, cy);
  if (Math.abs(ch.swivelRad) > 0.001) {
    ctx.rotate(ch.swivelRad * 0.65);
  }
  ctx.drawImage(img, -w * 0.5, -h * 0.58, w, h);
  ctx.restore();
}

/**
 * Layer 1 (drawn BEHIND the seated executive):
 * Renders 5-star chrome casters + photorealistic leather seat shell & far armrest.
 */
export function renderChairBaseLayer(
  ctx: CanvasRenderingContext2D,
  ch: ChairEntityState,
  sprites: ChairSpriteBank,
  rect: StageRect,
  isNoir: boolean
): void {
  const { du, dv } = getChairOffsetUV(ch);

  if (ch.spec.casterCenterUV) {
    const cx = rect.ox + (ch.spec.casterCenterUV.u + du) * rect.drawW;
    const cy = rect.oy + (ch.spec.casterCenterUV.v + dv) * rect.drawH;
    drawIsometricCasterBase(ctx, cx, cy, rect.scale, ch.swivelRad, isNoir);
  }

  const img =
    ch.spec.deskId === 'ceo'
      ? isNoir
        ? sprites.ceo.fullNoir
        : sprites.ceo.fullDay
      : ch.spec.deskId === 'aro'
        ? isNoir
          ? sprites.aro.baseNoir
          : sprites.aro.baseDay
        : isNoir
          ? sprites.cto.baseNoir
          : sprites.cto.baseDay;

  drawChairSpriteWithTransform(ctx, img, ch, rect);
}

/**
 * Layer 2 (drawn STRICTLY IN FRONT OF seated ARO & CTO executives):
 * Renders the sculpted photorealistic leather backrest so the character sits physically inside the chair!
 */
export function renderChairBackrestLayer(
  ctx: CanvasRenderingContext2D,
  ch: ChairEntityState,
  sprites: ChairSpriteBank,
  rect: StageRect,
  isNoir: boolean
): void {
  if (ch.spec.deskId === 'ceo' || ch.spec.backrestDepthV === null) return;
  const img =
    ch.spec.deskId === 'aro'
      ? isNoir
        ? sprites.aro.backrestNoir
        : sprites.aro.backrestDay
      : isNoir
        ? sprites.cto.backrestNoir
        : sprites.cto.backrestDay;

  drawChairSpriteWithTransform(ctx, img, ch, rect);
}

/**
 * Boardroom front-row backrest occlusion cradle (for `exec-aro`, `exec-cto`, and extra front-row seats
 * sitting on the near side of the monolithic travertine table).
 */
export function renderBoardroomFrontSeatBackrest(
  ctx: CanvasRenderingContext2D,
  agent: SimExecutiveAgent,
  rect: StageRect,
  isNoir: boolean
): void {
  // Only front-row boardroom seats (v > 0.62) have camera-facing chair backs
  if (!agent.seatedInBoardroom || agent.roomId !== 'boardroom-suite' || agent.v < 0.61) return;

  const sx = rect.ox + agent.u * rect.drawW;
  const sy = rect.oy + agent.v * rect.drawH;
  const s = rect.scale;

  ctx.save();
  ctx.translate(sx, sy - 26 * s);

  const bw = 30 * s;
  const bh = 36 * s;
  const skew = agent.u < 0.52 ? -0.14 : 0.14;
  ctx.transform(1, skew, 0, 1, 0, 0);

  const grad = ctx.createLinearGradient(-bw * 0.5, -bh * 0.5, bw * 0.5, bh * 0.5);
  if (isNoir) {
    grad.addColorStop(0, '#2B2D34');
    grad.addColorStop(0.5, '#1B1D22');
    grad.addColorStop(1, '#111216');
  } else {
    grad.addColorStop(0, '#3F424A');
    grad.addColorStop(0.5, '#2A2C33');
    grad.addColorStop(1, '#1C1E24');
  }

  ctx.fillStyle = grad;
  ctx.strokeStyle = isNoir ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = Math.max(0.8, 1.1 * s);
  ctx.beginPath();
  ctx.roundRect(-bw * 0.5, -bh * 0.5, bw, bh, 6 * s);
  ctx.fill();
  ctx.stroke();

  // Subtle horizontal executive lumbar stitch
  ctx.strokeStyle = isNoir ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(-bw * 0.38, 2 * s);
  ctx.lineTo(bw * 0.38, 2 * s);
  ctx.stroke();

  ctx.restore();
}
