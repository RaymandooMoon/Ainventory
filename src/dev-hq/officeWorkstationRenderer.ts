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
  const s = Math.max(0.35, scale * 1.15);
  const rgb = THEME_GLOW_RGBA[anchor.screenTheme];

  // When the monitor faces NW or NE, the camera sees the BACK of the monitor lid —
  // never draw a front-facing screen over the rear casing.
  if (anchor.monitorFacing === 'NW' || anchor.monitorFacing === 'NE') {
    if (seated && active) {
      ctx.save();
      const glowR = 16 * s;
      const pulse = 0.16 + Math.sin(elapsedSec * 5 + actor.leader.draftOrder) * 0.03;
      const grad = ctx.createRadialGradient(pos.sx, pos.sy, 1, pos.sx, pos.sy, glowR);
      grad.addColorStop(0, `rgba(${rgb}, ${pulse.toFixed(2)})`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pos.sx, pos.sy, glowR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    return;
  }

  if (anchor.customWorkstation === 'ATELIER_HOLO') {
    drawAtelierHoloWorkstation(ctx, anchor, camera, vpW, vpH, scale, elapsedSec, active);
  }

  const monW = (anchor.customWorkstation === 'ATELIER_HOLO' ? 22 : skin === 'pixel-tycoon' ? 15.5 : 14.5) * s;
  const monH = (anchor.customWorkstation === 'ATELIER_HOLO' ? 13.5 : skin === 'pixel-tycoon' ? 9.5 : 9.0) * s;

  // Isometric screen tilt matching desk orientation
  const skewY = anchor.monitorFacing === 'SE' ? -0.42 : 0.42;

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

const deskPropImageCache = new Map<string, HTMLImageElement | 'loading' | 'error'>();

function getCachedDeskPropImage(propKind: string, skin: DevHqSkinMode): HTMLImageElement | null {
  if (typeof window === 'undefined') return null;
  const folder = skin === 'pixel-tycoon' ? 'pixel' : 'clay';
  const key = `${folder}:${propKind}`;
  const existing = deskPropImageCache.get(key);
  if (existing && existing !== 'loading' && existing !== 'error') {
    return existing;
  }
  if (existing === 'loading' || existing === 'error') {
    return null;
  }
  deskPropImageCache.set(key, 'loading');
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    deskPropImageCache.set(key, img);
  };
  img.onerror = () => {
    deskPropImageCache.set(key, 'error');
  };
  img.src = `/assets/dev-hq/props/${folder}/${propKind}.webp`;
  return null;
}

function drawPersonalDeskProp(
  ctx: CanvasRenderingContext2D,
  propKind: string,
  accentHex: string,
  x: number,
  y: number,
  s: number,
  elapsedSec: number,
  skin: DevHqSkinMode
): void {
  ctx.save();
  ctx.translate(x, y);

  // Subtle grounded contact shadow matching isometric desk surface
  ctx.fillStyle = skin === 'pixel-tycoon' ? 'rgba(15, 23, 42, 0.30)' : 'rgba(15, 23, 42, 0.24)';
  ctx.beginPath();
  ctx.ellipse(0, 1.8 * s, 7.6 * s, 3.1 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  const sprite = getCachedDeskPropImage(propKind, skin);
  if (sprite && sprite.naturalWidth > 0 && sprite.naturalHeight > 0) {
    const targetSize = (skin === 'pixel-tycoon' ? 21 : 22) * s;
    const aspect = sprite.naturalWidth / sprite.naturalHeight;
    const drawW = aspect >= 1 ? targetSize : targetSize * aspect;
    const drawH = aspect >= 1 ? targetSize / aspect : targetSize;
    ctx.imageSmoothingEnabled = skin !== 'pixel-tycoon';
    ctx.drawImage(sprite, -drawW * 0.5, -drawH + 2.4 * s, drawW, drawH);

    // Subtle living micro-details over Stitch sprites
    if (propKind === 'mug') {
      const steamY = -drawH - ((elapsedSec * 3.0) % 5.0) * s;
      const alpha = Math.max(0, 0.55 - ((elapsedSec * 0.6) % 1) * 0.55);
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(Math.sin(elapsedSec * 2.2) * 1.1 * s, steamY, 1.35 * s, 0, Math.PI * 2);
      ctx.fill();
    } else if (propKind === 'server-mini' || propKind === 'shield-key') {
      const blink = Math.sin(elapsedSec * 5) > 0 ? accentHex : '#38BDF8';
      ctx.fillStyle = blink;
      ctx.beginPath();
      ctx.arc(0, -drawH * 0.52 + 2.4 * s, 1.2 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Minimal clean placeholder dot while Stitch sprite loads
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.arc(0, -4 * s, 3.4 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawActorPersonalDeskProps(
  ctx: CanvasRenderingContext2D,
  actor: SimActor,
  anchor: DeskSeatAnchor,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  scale: number,
  skin: DevHqSkinMode
): void {
  const placedIds = state.deskDecorByActor?.[actor.id] || [];
  if (placedIds.length === 0) return;
  const propScale = Math.max(0.35, scale * 1.18);
  const profile = getAssignedDeskProfile(actor.id);
  const monPos = stageUVToScreen({ u: anchor.monitorU, v: anchor.monitorV }, camera, vpW, vpH);
  placedIds.forEach((itemId, idx) => {
    const item = profile.items.find((i) => i.id === itemId);
    if (!item) return;
    const sideDir = anchor.facingLeft ? 1 : -1;
    const px = monPos.sx + sideDir * (16 + idx * 14.5) * propScale;
    const py = monPos.sy + (9 + idx * 3.4) * propScale;
    drawPersonalDeskProp(ctx, item.propKind, item.accentHex, px, py, propScale, state.elapsedSec + idx, skin);
  });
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
  for (const actor of state.actors) {
    const anchor = getActorDeskAnchor(actor.id, skin);
    const isBehindActor = Boolean(anchor.backView);
    if (layer === 'behind-actors' && !isBehindActor) continue;
    if (layer === 'in-front-of-actors' && isBehindActor) continue;
    drawWorkstationMonitorScreen(ctx, actor, anchor, camera, vpW, vpH, scale, state.elapsedSec, skin);
    drawActorPersonalDeskProps(ctx, actor, anchor, state, camera, vpW, vpH, scale, skin);
  }
}
