/**
 * Interactive Isometric Workstation Monitors & Environmental Prop Renderer for `ainvtry.com/dev`.
 * Draws live role-specific computer screens on every workstation (IDE code, 3D wireframe mesh,
 * Stitch UI canvas, USCPA finance chart, growth funnel, ARO audit matrix, security radar,
 * executive dashboard), plus Espresso machine steam and Grand Boardroom holographic projection.
 */

import type { DevHqSkinMode, OfficeSimCamera, OfficeSimState, SimActor } from './devHqTypes';
import { getAssignedDeskProfile } from './deskDecorCatalog';
import {
  BOARDROOM_CENTER_UV,
  ESPRESSO_MACHINE_UV,
  getActorDeskAnchor,
  stageUVToScreen,
  type DeskSeatAnchor,
  type MonitorScreenTheme,
} from './officeStageAssets';

const THEME_GLOW_RGBA: Record<MonitorScreenTheme, string> = {
  CODE: '56, 189, 248',
  '3D_MESH': '129, 140, 248',
  DESIGN_UI: '251, 191, 36',
  FINANCE_CHART: '34, 197, 94',
  GROWTH_FUNNEL: '249, 115, 22',
  AUDIT_MATRIX: '52, 211, 153',
  SECURITY_RADAR: '16, 185, 129',
  EXEC_DASHBOARD: '96, 165, 250',
};

function isActorSeatedAtDesk(actor: SimActor): boolean {
  return (
    actor.state === 'IDLE_AT_DESK' ||
    actor.state === 'WORKING_TASK' ||
    actor.state === 'TYPING_AT_DESK'
  );
}

function isActorActivelyWorking(actor: SimActor): boolean {
  return actor.state === 'WORKING_TASK' || actor.state === 'TYPING_AT_DESK';
}

function drawRoleScreenContent(
  ctx: CanvasRenderingContext2D,
  theme: MonitorScreenTheme,
  w: number,
  h: number,
  elapsedSec: number,
  seed: number,
  active: boolean
): void {
  const speed = active ? 2.4 : 0.7;
  const t = elapsedSec * speed + seed * 1.7;
  const hw = w * 0.5;
  const hh = h * 0.5;

  if (theme === 'DESIGN_UI') {
    // Bright Stitch UI design canvas with layout frames & moving selection box
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(-hw, -hh, w, h);
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(-hw + 1, -hh + 1, w - 2, h * 0.22);
    // Color swatch cards
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(-hw + 1.5, -hh + h * 0.32, w * 0.36, h * 0.52);
    ctx.fillStyle = '#F59E0B';
    ctx.fillRect(-hw + w * 0.45, -hh + h * 0.32, w * 0.24, h * 0.24);
    ctx.fillStyle = '#10B981';
    ctx.fillRect(-hw + w * 0.45, -hh + h * 0.60, w * 0.44, h * 0.24);
    // Animated Stitch selection marquee
    const pulseX = -hw + 1.5 + ((Math.sin(t * 1.3) + 1) * 0.5) * (w * 0.42);
    ctx.strokeStyle = active ? '#2563EB' : 'rgba(37, 99, 235, 0.55)';
    ctx.lineWidth = Math.max(0.7, w * 0.04);
    ctx.strokeRect(pulseX, -hh + h * 0.30, w * 0.38, h * 0.54);
    return;
  }

  if (theme === '3D_MESH') {
    // Deep indigo 3D Vision AI viewport with rotating wireframe avatar diamond + cyan scanline
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(-hw, -hh, w, h);
    const spin = Math.cos(t * 1.4);
    const rx = Math.max(1.5, Math.abs(spin) * w * 0.28);
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = Math.max(0.7, w * 0.045);
    ctx.beginPath();
    ctx.moveTo(0, -hh * 0.72);
    ctx.lineTo(rx, 0);
    ctx.lineTo(0, hh * 0.72);
    ctx.lineTo(-rx, 0);
    ctx.closePath();
    ctx.stroke();
    // Horizontal holographic scanline
    const scanY = -hh + ((t * 0.35) % 1) * h;
    ctx.fillStyle = 'rgba(129, 140, 248, 0.75)';
    ctx.fillRect(-hw + 1, scanY, w - 2, Math.max(0.8, h * 0.09));
    return;
  }

  if (theme === 'FINANCE_CHART') {
    // USCPA Margin-Guard live financial chart + 65% target line
    ctx.fillStyle = '#0B131E';
    ctx.fillRect(-hw, -hh, w, h);
    // Target 65% gold reference line
    ctx.fillStyle = 'rgba(250, 204, 21, 0.55)';
    ctx.fillRect(-hw + 1, -hh + h * 0.34, w - 2, Math.max(0.6, h * 0.06));
    // Rising emerald bars
    const bars = 5;
    const bw = (w - 3) / bars;
    for (let i = 0; i < bars; i += 1) {
      const ratio = 0.25 + 0.55 * ((Math.sin(t + i * 0.9) + 1) * 0.5);
      const bh = h * 0.72 * ratio;
      ctx.fillStyle = i === bars - 1 ? '#4ADE80' : '#22C55E';
      ctx.fillRect(-hw + 1.5 + i * bw, hh - 1 - bh, Math.max(1, bw - 0.8), bh);
    }
    return;
  }

  if (theme === 'GROWTH_FUNNEL') {
    // Marketing & Sales conversion funnel bars
    ctx.fillStyle = '#111827';
    ctx.fillRect(-hw, -hh, w, h);
    const colors = ['#F97316', '#38BDF8', '#22C55E'];
    for (let i = 0; i < 3; i += 1) {
      const frac = 0.88 - i * 0.22 + Math.sin(t + i) * 0.08;
      const barW = Math.max(2, (w - 3) * frac);
      ctx.fillStyle = colors[i];
      ctx.fillRect(-hw + 1.5, -hh + 1.5 + i * (h * 0.28), barW, Math.max(1.2, h * 0.2));
    }
    return;
  }

  if (theme === 'SECURITY_RADAR') {
    // Cybersecurity shield radar sweep
    ctx.fillStyle = '#071318';
    ctx.fillRect(-hw, -hh, w, h);
    const rad = Math.min(hw, hh) * 0.74;
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
    ctx.lineWidth = Math.max(0.6, w * 0.035);
    ctx.beginPath();
    ctx.arc(0, 0, rad, 0, Math.PI * 2);
    ctx.stroke();
    // Sweeping radar hand
    const angle = (t * 1.8) % (Math.PI * 2);
    ctx.strokeStyle = '#34D399';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle) * rad, Math.sin(angle) * rad);
    ctx.stroke();
    return;
  }

  if (theme === 'AUDIT_MATRIX') {
    // ARO Audit & QC verification checklist rows
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(-hw, -hh, w, h);
    const activeRow = Math.floor(t * 1.1) % 3;
    for (let r = 0; r < 3; r += 1) {
      const ry = -hh + 1.6 + r * (h * 0.29);
      ctx.fillStyle = r === activeRow ? '#4ADE80' : '#10B981';
      ctx.fillRect(-hw + 1.5, ry, Math.max(1.4, w * 0.14), Math.max(1.2, h * 0.18));
      ctx.fillStyle = r === activeRow ? '#E2E8F0' : '#64748B';
      ctx.fillRect(-hw + w * 0.26, ry, w * 0.62, Math.max(1.1, h * 0.16));
    }
    return;
  }

  if (theme === 'EXEC_DASHBOARD') {
    // CEO Executive Command KPI Board
    ctx.fillStyle = '#141417';
    ctx.fillRect(-hw, -hh, w, h);
    ctx.fillStyle = '#60A5FA';
    ctx.fillRect(-hw + 1.5, -hh + 1.5, w * 0.55, Math.max(1.3, h * 0.2));
    ctx.fillStyle = '#4ADE80';
    ctx.fillRect(-hw + 1.5, -hh + h * 0.42, w * (0.45 + 0.35 * ((Math.sin(t) + 1) * 0.5)), Math.max(1.2, h * 0.18));
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(-hw + 1.5, -hh + h * 0.68, w * 0.72, Math.max(1.1, h * 0.16));
    return;
  }

  // Default: 'CODE' — Dark IDE terminal with scrolling syntax-highlighted code lines
  ctx.fillStyle = '#0B1220';
  ctx.fillRect(-hw, -hh, w, h);
  const lineColors = ['#38BDF8', '#4ADE80', '#FBBF24', '#A78BFA'];
  const scrollOffset = Math.floor(t * 2.2) % 4;
  for (let i = 0; i < 4; i += 1) {
    const idx = (i + scrollOffset) % 4;
    const indent = (idx % 2) * (w * 0.12);
    const len = w * (0.36 + ((idx * 17 + seed * 7) % 5) * 0.1);
    ctx.fillStyle = lineColors[idx];
    ctx.fillRect(
      -hw + 1.4 + indent,
      -hh + 1.3 + i * (h * 0.22),
      Math.min(w - 2.6 - indent, len),
      Math.max(1, h * 0.13)
    );
  }
  // Blinking terminal cursor
  if (Math.floor(t * 3) % 2 === 0) {
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(hw - 3.2, hh - 3.0, Math.max(1.2, w * 0.11), Math.max(1.2, h * 0.16));
  }
}

export function drawAtelierHoloWorkstation(
  ctx: CanvasRenderingContext2D,
  anchor: DeskSeatAnchor,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  elapsedSec: number,
  active: boolean
): void {
  const pos = stageUVToScreen({ u: anchor.monitorU, v: anchor.monitorV }, camera, vpW, vpH);
  const s = Math.max(0.75, scale * 1.15);

  ctx.save();
  // Sleek isometric dark workstation pedestal base
  ctx.fillStyle = '#1E293B';
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = Math.max(1, 1.1 * s);
  ctx.beginPath();
  ctx.moveTo(pos.sx, pos.sy + 10 * s);
  ctx.lineTo(pos.sx + 16 * s, pos.sy + 18 * s);
  ctx.lineTo(pos.sx, pos.sy + 26 * s);
  ctx.lineTo(pos.sx - 16 * s, pos.sy + 18 * s);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Pedestal stem
  ctx.fillStyle = '#334155';
  ctx.fillRect(pos.sx - 2.2 * s, pos.sy + 4 * s, 4.4 * s, 14 * s);

  // Soft holographic projection cone upward
  const glowAlpha = active ? 0.32 : 0.18;
  const grad = ctx.createRadialGradient(pos.sx, pos.sy - 2 * s, 1, pos.sx, pos.sy - 2 * s, 22 * s);
  grad.addColorStop(0, `rgba(129, 140, 248, ${glowAlpha})`);
  grad.addColorStop(1, 'rgba(129, 140, 248, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(pos.sx, pos.sy - 2 * s, 22 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawWorkstationMonitorScreen(
  ctx: CanvasRenderingContext2D,
  actor: SimActor,
  anchor: DeskSeatAnchor,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  elapsedSec: number,
  skin: DevHqSkinMode
): void {
  const seated = isActorSeatedAtDesk(actor);
  const active = isActorActivelyWorking(actor);
  const pos = stageUVToScreen({ u: anchor.monitorU, v: anchor.monitorV }, camera, vpW, vpH);
  const s = Math.max(0.72, scale * 1.15);

  if (anchor.customWorkstation === 'ATELIER_HOLO') {
    drawAtelierHoloWorkstation(ctx, anchor, camera, vpW, vpH, scale, elapsedSec, active);
  }

  const monW = (anchor.customWorkstation === 'ATELIER_HOLO' ? 24 : skin === 'pixel-tycoon' ? 19 : 17) * s;
  const monH = (anchor.customWorkstation === 'ATELIER_HOLO' ? 15 : skin === 'pixel-tycoon' ? 12 : 11) * s;

  // Isometric screen tilt matching desk orientation
  const skewY = anchor.monitorFacing === 'SE' || anchor.monitorFacing === 'NW' ? -0.42 : 0.42;
  const rgb = THEME_GLOW_RGBA[anchor.screenTheme];

  ctx.save();
  ctx.translate(pos.sx, pos.sy);

  // Ambient screen illumination glow onto desk & face when powered on
  if (seated) {
    const glowR = (active ? 22 : 15) * s;
    const pulse = (active ? 0.28 : 0.15) + Math.sin(elapsedSec * (active ? 6 : 2) + actor.leader.draftOrder) * 0.04;
    const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, glowR);
    grad.addColorStop(0, `rgba(${rgb}, ${pulse.toFixed(2)})`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, glowR, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.transform(1, skewY, 0, 1, 0, 0);

  // Monitor bezel frame
  ctx.fillStyle = '#18181B';
  ctx.strokeStyle = seated ? `rgba(${rgb}, ${active ? 0.92 : 0.55})` : 'rgba(63, 63, 70, 0.7)';
  ctx.lineWidth = Math.max(1, 1.15 * s);
  ctx.beginPath();
  ctx.roundRect(-monW * 0.5 - 1.3 * s, -monH * 0.5 - 1.3 * s, monW + 2.6 * s, monH + 2.6 * s, 2 * s);
  ctx.fill();
  ctx.stroke();

  if (seated) {
    // Live role-specific screen UI
    ctx.save();
    ctx.beginPath();
    ctx.rect(-monW * 0.5, -monH * 0.5, monW, monH);
    ctx.clip();
    drawRoleScreenContent(ctx, anchor.screenTheme, monW, monH, elapsedSec, actor.leader.draftOrder, active);
    ctx.restore();
  } else {
    // Powered-off / sleep mode screen with subtle blinking amber standby LED
    ctx.fillStyle = '#111827';
    ctx.fillRect(-monW * 0.5, -monH * 0.5, monW, monH);
    if (Math.floor(elapsedSec * 1.4 + actor.leader.draftOrder) % 2 === 0) {
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(monW * 0.34, monH * 0.32, Math.max(1.2, 1.6 * s), Math.max(1.2, 1.6 * s));
    }
  }
  ctx.restore();

  // Active work subtle telemetry sparks rising above the monitor
  if (seated && active) {
    ctx.save();
    for (let i = 0; i < 2; i += 1) {
      const phase = ((elapsedSec * 0.9 + actor.leader.draftOrder * 0.37 + i * 0.5) % 1);
      const px = pos.sx + Math.sin(elapsedSec * 3 + i * 2.4 + actor.leader.draftOrder) * 6 * s;
      const py = pos.sy - 8 * s - phase * 14 * s;
      const alpha = (1 - phase) * 0.85;
      ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(2)})`;
      ctx.fillRect(px, py, Math.max(1.6, 2.2 * s), Math.max(1.6, 2.2 * s));
    }
    ctx.restore();
  }
}

export function drawEspressoMachineSteam(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  skin: DevHqSkinMode
): void {
  const someoneBrewing = state.actors.some((a) => a.state === 'ESPRESSO_BREAK');
  const pos = stageUVToScreen(ESPRESSO_MACHINE_UV[skin], camera, vpW, vpH);
  const s = Math.max(0.75, scale * 1.1);
  const wispCount = someoneBrewing ? 4 : 2;

  ctx.save();
  // Warm amber espresso machine power LED
  ctx.fillStyle = someoneBrewing ? '#22C55E' : '#F59E0B';
  ctx.beginPath();
  ctx.arc(pos.sx + 2 * s, pos.sy + 4 * s, 1.8 * s, 0, Math.PI * 2);
  ctx.fill();

  // Rising steam wisps
  for (let i = 0; i < wispCount; i += 1) {
    const phase = (state.elapsedSec * (someoneBrewing ? 0.75 : 0.42) + i * (1 / wispCount)) % 1;
    const wx = pos.sx + Math.sin(state.elapsedSec * 2.5 + i * 1.9) * 3.5 * s + (i - 1) * 2.2 * s;
    const wy = pos.sy - 2 * s - phase * 18 * s;
    const r = (2.2 + phase * 3.6) * s;
    const alpha = Math.sin(phase * Math.PI) * (someoneBrewing ? 0.42 : 0.22);
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(wx, wy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawBoardroomHoloProjection(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  skin: DevHqSkinMode
): void {
  if (!state.boardVote.active) return;
  const center = stageUVToScreen(BOARDROOM_CENTER_UV[skin], camera, vpW, vpH);
  const s = Math.max(0.75, scale * 1.25);
  const progress = Math.min(1, state.boardVote.talliedWeight / Math.max(1, state.boardVote.totalEligibleWeight));

  ctx.save();
  const rx = 34 * s;
  const ry = 17 * s;
  // Soft holographic glow
  const grad = ctx.createRadialGradient(center.sx, center.sy, 2, center.sx, center.sy, rx * 1.35);
  grad.addColorStop(0, 'rgba(34, 197, 94, 0.22)');
  grad.addColorStop(1, 'rgba(34, 197, 94, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(center.sx, center.sy, rx * 1.35, ry * 1.35, 0, 0, Math.PI * 2);
  ctx.fill();

  // Isometric quorum progress arc
  ctx.strokeStyle = '#16A34A';
  ctx.lineWidth = 2.2 * s;
  ctx.beginPath();
  ctx.ellipse(center.sx, center.sy, rx, ry, 0, -Math.PI * 0.5, -Math.PI * 0.5 + progress * Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawPersonalDeskProp(
  ctx: CanvasRenderingContext2D,
  propKind: string,
  accentHex: string,
  x: number,
  y: number,
  s: number,
  elapsedSec: number
): void {
  const ps = s * 1.9;
  ctx.save();
  ctx.translate(x, y);

  // Soft warm highlight halo + contact shadow so placed desk items stand out clearly
  ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.beginPath();
  ctx.arc(0, -3.2 * ps, 6.2 * ps, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.beginPath();
  ctx.ellipse(0, 1.8 * ps, 4.4 * ps, 1.9 * ps, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = Math.max(1.1, 0.95 * s);

  if (propKind === 'plant') {
    ctx.fillStyle = '#B45309';
    ctx.fillRect(-3.0 * ps, -3.2 * ps, 6.0 * ps, 4.2 * ps);
    ctx.strokeRect(-3.0 * ps, -3.2 * ps, 6.0 * ps, 4.2 * ps);
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.arc(0, -5.8 * ps, 3.8 * ps, 0, Math.PI * 2);
    ctx.arc(-2.6 * ps, -4.4 * ps, 2.5 * ps, 0, Math.PI * 2);
    ctx.arc(2.6 * ps, -4.4 * ps, 2.5 * ps, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (propKind === 'mug') {
    ctx.fillStyle = accentHex;
    ctx.fillRect(-2.8 * ps, -5.0 * ps, 5.6 * ps, 5.8 * ps);
    ctx.strokeRect(-2.8 * ps, -5.0 * ps, 5.6 * ps, 5.8 * ps);
    const steamY = -6.8 * ps - ((elapsedSec * 2.2) % 3.5) * ps;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(0, steamY, 1.4 * ps, 0, Math.PI * 2);
    ctx.fill();
  } else if (propKind === 'duck') {
    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.ellipse(0, -2.2 * ps, 3.6 * ps, 2.5 * ps, 0, 0, Math.PI * 2);
    ctx.arc(1.9 * ps, -4.8 * ps, 2.2 * ps, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#F97316';
    ctx.fillRect(3.4 * ps, -5.2 * ps, 1.9 * ps, 1.2 * ps);
  } else if (propKind === 'lamp') {
    ctx.fillStyle = '#18181B';
    ctx.fillRect(-2.6 * ps, -1.0 * ps, 5.2 * ps, 1.8 * ps);
    ctx.fillRect(-0.7 * ps, -7.8 * ps, 1.4 * ps, 6.8 * ps);
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.arc(1.5 * ps, -7.8 * ps, 2.9 * ps, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (propKind === 'trophy') {
    ctx.fillStyle = '#78350F';
    ctx.fillRect(-2.8 * ps, -1.6 * ps, 5.6 * ps, 2.2 * ps);
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.moveTo(-3.2 * ps, -7.4 * ps);
    ctx.lineTo(3.2 * ps, -7.4 * ps);
    ctx.lineTo(1.6 * ps, -1.6 * ps);
    ctx.lineTo(-1.6 * ps, -1.6 * ps);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (propKind === 'server-mini' || propKind === 'shield-key') {
    ctx.fillStyle = '#18181B';
    ctx.fillRect(-3.0 * ps, -7.6 * ps, 6.0 * ps, 8.4 * ps);
    ctx.strokeRect(-3.0 * ps, -7.6 * ps, 6.0 * ps, 8.4 * ps);
    const blink = Math.sin(elapsedSec * 5) > 0 ? accentHex : '#38BDF8';
    ctx.fillStyle = blink;
    ctx.fillRect(-1.8 * ps, -5.8 * ps, 3.6 * ps, 1.4 * ps);
    ctx.fillRect(-1.8 * ps, -3.4 * ps, 3.6 * ps, 1.4 * ps);
  } else {
    ctx.fillStyle = accentHex;
    ctx.fillRect(-3.2 * ps, -5.8 * ps, 6.4 * ps, 6.4 * ps);
    ctx.strokeRect(-3.2 * ps, -5.8 * ps, 6.4 * ps, 6.4 * ps);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fillRect(-2.2 * ps, -4.4 * ps, 4.4 * ps, 1.6 * ps);
  }
  ctx.restore();
}

export function drawWorkstationMonitorsForLayer(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  skin: DevHqSkinMode,
  layer: 'behind-actors' | 'in-front-of-actors'
): void {
  const propScale = Math.max(0.85, Math.min(1.6, scale * 1.2));
  for (const actor of state.actors) {
    const anchor = getActorDeskAnchor(actor.id, skin);
    const isBehindActor = Boolean(anchor.backView);
    if (layer === 'behind-actors' && !isBehindActor) continue;
    if (layer === 'in-front-of-actors' && isBehindActor) continue;
    drawWorkstationMonitorScreen(ctx, actor, anchor, camera, vpW, vpH, scale, state.elapsedSec, skin);

    // Draw employee's placed personal desk items clearly beside their monitor
    const placedIds = state.deskDecorByActor?.[actor.id] || [];
    if (placedIds.length > 0) {
      const profile = getAssignedDeskProfile(actor.id);
      const monPos = stageUVToScreen({ u: anchor.monitorU, v: anchor.monitorV }, camera, vpW, vpH);
      placedIds.forEach((itemId, idx) => {
        const item = profile.items.find((i) => i.id === itemId);
        if (!item) return;
        const sideDir = anchor.facingLeft ? 1 : -1;
        const px = monPos.sx + sideDir * (16 + idx * 13.5) * propScale;
        const py = monPos.sy + (9 + idx * 3.2) * propScale;
        drawPersonalDeskProp(ctx, item.propKind, item.accentHex, px, py, propScale, state.elapsedSec + idx);
      });
    }
  }
}
