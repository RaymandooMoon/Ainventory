import type { HqAgentSourceKind } from '../../shared/hqAgentEvent.ts';
import { wrapSpeech, type ActorSpeech } from './devLiveBoardModel.ts';
/** Status pill drawn above an actor's name tag: what the AI said it is doing, in one glance. */
import type { ActorStatusChip, ActorStatusTone } from './execSuiteTypes.ts';

const TONE: Record<ActorStatusTone, { readonly icon: string; readonly color: string }> = {
  working: { icon: '💻', color: '#4ADE80' },
  break: { icon: '☕', color: '#FBBF24' },
  blocked: { icon: '⚠️', color: '#F87171' },
  approval: { icon: '📝', color: '#60A5FA' },
  idle: { icon: '💤', color: '#A1A1AA' },
};
export const STATUS_CHIP_MAX_CHARS = 22;

/** Simulated or unspecified speech always defaults to `'staged'`. */
export function resolveSpeechSource(
  speech: Partial<ActorSpeech> | null | undefined,
): HqAgentSourceKind {
  return speech?.source ?? 'staged';
}

/** Simulated or unspecified chips always default to `'staged'`. */
export function resolveChipSource(
  chip: Partial<ActorStatusChip> | null | undefined,
): HqAgentSourceKind {
  return chip?.source ?? 'staged';
}

/** Draws the same 24x24 source symbol geometry as `SourceShapeSvg` onto canvas. */
export function drawSourceSymbol(
  ctx: CanvasRenderingContext2D,
  kind: HqAgentSourceKind,
  cx: number,
  cy: number,
  size: number,
  color: string,
  cutoutColor: string,
): void {
  const s = size / 24;
  ctx.save();
  ctx.translate(cx - size * 0.5, cy - size * 0.5);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);

  if (kind === 'measured') {
    ctx.beginPath();
    ctx.moveTo(12, 2.5);
    ctx.lineTo(21.5, 12);
    ctx.lineTo(12, 21.5);
    ctx.lineTo(2.5, 12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = cutoutColor;
    ctx.beginPath();
    ctx.arc(12, 12, 2.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'self_reported') {
    ctx.beginPath();
    ctx.moveTo(4, 5.5);
    ctx.lineTo(20, 5.5);
    ctx.lineTo(20, 15.5);
    ctx.lineTo(10, 15.5);
    ctx.lineTo(5.5, 19);
    ctx.lineTo(5.5, 15.5);
    ctx.lineTo(4, 15.5);
    ctx.closePath();
    ctx.stroke();
  } else if (kind === 'staged') {
    ctx.setLineDash([3.2, 2.4]);
    ctx.beginPath();
    ctx.moveTo(12, 3.5);
    ctx.lineTo(21, 19.5);
    ctx.lineTo(3, 19.5);
    ctx.closePath();
    ctx.stroke();
  } else if (kind === 'not_connected') {
    ctx.beginPath();
    ctx.arc(12, 12, 8.5, -Math.PI * 0.68, Math.PI * 0.82, true);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(12, 12, 8.5, Math.PI * 0.32, -Math.PI * 0.18, true);
    ctx.stroke();
  } else {
    ctx.setLineDash([3, 2.4]);
    ctx.beginPath();
    ctx.moveTo(12, 2.5);
    ctx.lineTo(21.5, 12);
    ctx.lineTo(12, 21.5);
    ctx.lineTo(2.5, 12);
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(10.2, 10);
    ctx.arc(12, 10, 1.9, Math.PI, 0.45, false);
    ctx.lineTo(12, 13.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(12, 16, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function clipChipText(text: string, max = STATUS_CHIP_MAX_CHARS): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

export function drawActorStatusChip(
  ctx: CanvasRenderingContext2D,
  o: {
    chip: ActorStatusChip;
    x: number;
    y: number;
    uiScale: number;
    isNoir: boolean;
    now: number;
    viewport?: number;
    viewportH?: number;
    obstacles?: readonly Box[];
  }
): Box | null {
  const tone = TONE[o.chip.tone];
  const source = resolveChipSource(o.chip);
  const text = source === 'staged' ? clipChipText(o.chip.text) : `${tone.icon} ${clipChipText(o.chip.text)}`;
  const symSize = 11 * o.uiScale;
  const symGap = 4 * o.uiScale;
  const padX = 16 * o.uiScale;
  const fg = o.isNoir ? '#F4F4F5' : '#18181B';
  const cutout = o.isNoir ? '#0E0F12' : '#FFFFFF';
  ctx.save();
  ctx.font = `600 ${Math.round(11 * o.uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
  const textW = ctx.measureText(text).width;
  let contentW = symSize + symGap + textW;
  let w = contentW + padX;
  const h = 20 * o.uiScale;
  let displayText = text;
  let box: Box;
  if (o.viewport !== undefined) {
    const maxW = Math.max(48, o.viewport - 8);
    if (w > maxW) {
      const maxTextW = Math.max(12, maxW - padX - symSize - symGap);
      displayText = singleLineSpeech(text, maxTextW, (row) => ctx.measureText(row).width);
      contentW = symSize + symGap + ctx.measureText(displayText).width;
      w = Math.min(maxW, contentW + padX);
    }
    const placed = speechPosition(o.x, o.y + h * 0.5, w, h, o.viewport, o.obstacles ?? [], o.viewportH);
    if (!placed) {
      ctx.restore();
      return null;
    }
    box = placed;
  } else {
    box = { x: o.x - w * 0.5, y: o.y - h * 0.5, w, h };
  }
  const centerY = box.y + box.h * 0.5;
  const pulse = o.chip.tone === 'blocked' || o.chip.tone === 'approval' ? 0.55 + Math.sin(o.now * 0.006) * 0.45 : 1;
  ctx.fillStyle = o.isNoir ? 'rgba(15, 17, 21, 0.92)' : 'rgba(255, 255, 255, 0.95)';
  ctx.strokeStyle = source === 'staged' ? (o.isNoir ? '#A1A1AA' : '#52525B') : tone.color;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1.5 * o.uiScale;
  if (source === 'staged') ctx.setLineDash([3 * o.uiScale, 2 * o.uiScale]);
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, box.h * 0.5);
  ctx.fill();
  ctx.globalAlpha = pulse;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  const startX = Math.max(box.x + 4 * o.uiScale, box.x + (box.w - contentW) * 0.5);
  drawSourceSymbol(ctx, source, startX + symSize * 0.5, centerY, symSize, fg, cutout);
  ctx.fillStyle = fg;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(displayText, startX + symSize + symGap, centerY + 0.5, Math.max(8, box.w - (startX - box.x) - symSize - symGap - 4 * o.uiScale));
  ctx.restore();
  return box;
}

interface Box { x: number; y: number; w: number; h: number }

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w + 4 && a.x + a.w + 4 > b.x && a.y < b.y + b.h + 4 && a.y + a.h + 4 > b.y;
}

// Keep the status text within the viewport and lift it above faces and earlier chips.
// Returns null when the bubble cannot be placed without covering an obstacle.
export function speechPosition(
  center: number, bottom: number, w: number, h: number, viewport: number, obstacles: readonly Box[], viewportH?: number,
): Box | null {
  const x = Math.max(4, Math.min(viewport - w - 4, center - w / 2));
  const clampedBottom = viewportH !== undefined ? Math.min(viewportH - 4, bottom) : bottom;
  let y = Math.max(4, clampedBottom - h);
  for (let i = 0; i < obstacles.length; i++) {
    const hit = obstacles.find(b => overlaps({ x, y, w, h }, b));
    if (!hit) return { x, y, w, h };
    const lifted = hit.y - h - 4;
    if (lifted < 4) return null;
    y = lifted;
  }
  const box = { x, y, w, h };
  return obstacles.some(b => overlaps(box, b)) ? null : box;
}

export function singleLineSpeech(text: string, width: number, measure: (row: string) => number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat || measure(flat) <= width) return flat;
  let out = '';
  for (const char of flat) {
    if (measure(`${out}${char}…`) > width) break;
    out += char;
  }
  return out ? `${out.trimEnd()}…` : '…';
}

// Text measurement is independent of the camera. Reuse it between frames.
const layouts = new WeakMap<ActorSpeech, { width: number; rows: string[]; more: boolean }>();

export function drawSpeechChip(
  ctx: CanvasRenderingContext2D, speech: ActorSpeech, more: string,
  x: number, bottom: number, viewport: number, isNoir: boolean, obstacles: readonly Box[],
): Box | null {
  const source = resolveSpeechSource(speech);
  const symSize = 12;
  const symSlot = symSize + 6;
  const fg = isNoir ? '#F4F4F5' : '#18181B';
  const cutout = isNoir ? '#0E0F12' : '#FFFFFF';
  ctx.save();
  ctx.font = '600 12px Inter, -apple-system, sans-serif';
  const width = Math.max(64, Math.min(180, Math.floor(viewport / 2) - 8));
  const textMaxW = Math.max(32, width - 16 - symSlot);
  const measure = (row: string) => ctx.measureText(row).width;
  let layout = layouts.get(speech);
  if (!layout || layout.width !== textMaxW) {
    layout = { width: textMaxW, ...wrapSpeech(speech.bubble ?? '', textMaxW, measure) };
    layouts.set(speech, layout);
  }
  let rows = layout.more && more ? [...layout.rows, more] : layout.rows;
  let w = Math.max(44, Math.min(width, Math.ceil(Math.max(0, ...rows.map(measure))) + 16 + symSlot));
  let h = Math.max(44, rows.length * 16 + 16);
  let box = speechPosition(x, bottom, w, h, viewport, obstacles);
  if (!box) {
    const compact = singleLineSpeech(speech.bubble ?? '', textMaxW, measure);
    if (compact) {
      rows = [compact];
      w = Math.max(44, Math.min(width, Math.ceil(measure(compact)) + 16 + symSlot));
      h = 32;
      box = speechPosition(x, bottom, w, h, viewport, obstacles);
    }
  }
  if (!box) {
    ctx.restore();
    return null;
  }
  ctx.fillStyle = isNoir ? 'rgba(15, 17, 21, 0.92)' : 'rgba(255, 255, 255, 0.95)';
  ctx.strokeStyle = isNoir ? 'rgba(255,255,255,0.16)' : 'rgba(24,24,27,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, w, h, 12);
  ctx.fill();
  ctx.stroke();
  drawSourceSymbol(ctx, source, box.x + 8 + symSize * 0.5, box.y + h / 2, symSize, fg, cutout);
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  rows.forEach((row, index) => {
    if (index === 2) ctx.fillStyle = isNoir ? '#A1A1AA' : '#52525B';
    ctx.fillText(row, box.x + 8 + symSlot, box.y + h / 2 + (index - (rows.length - 1) / 2) * 16, Math.max(16, w - 16 - symSlot));
  });
  ctx.restore();
  return box;
}
