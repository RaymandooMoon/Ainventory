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

export function clipChipText(text: string, max = STATUS_CHIP_MAX_CHARS): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

export function drawActorStatusChip(
  ctx: CanvasRenderingContext2D,
  o: { chip: ActorStatusChip; x: number; y: number; uiScale: number; isNoir: boolean; now: number }
): void {
  const tone = TONE[o.chip.tone];
  const text = `${tone.icon} ${clipChipText(o.chip.text)}`;
  ctx.save();
  ctx.font = `600 ${Math.round(11 * o.uiScale * 10) / 10}px Inter, -apple-system, sans-serif`;
  const w = ctx.measureText(text).width + 18 * o.uiScale;
  const h = 20 * o.uiScale;
  const pulse = o.chip.tone === 'blocked' || o.chip.tone === 'approval' ? 0.55 + Math.sin(o.now * 0.006) * 0.45 : 1;
  ctx.fillStyle = o.isNoir ? 'rgba(15, 17, 21, 0.92)' : 'rgba(255, 255, 255, 0.95)';
  ctx.strokeStyle = tone.color;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1.5 * o.uiScale;
  ctx.beginPath();
  ctx.roundRect(o.x - w * 0.5, o.y - h * 0.5, w, h, h * 0.5);
  ctx.fill();
  ctx.globalAlpha = pulse;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = o.isNoir ? '#F4F4F5' : '#18181B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, o.x, o.y + 0.5);
  ctx.restore();
}

interface Box { x: number; y: number; w: number; h: number }

// Keep the status text within the viewport and lift it above faces and earlier chips.
export function speechPosition(
  center: number, bottom: number, w: number, h: number, viewport: number, obstacles: readonly Box[],
): Box {
  const x = Math.max(4, Math.min(viewport - w - 4, center - w / 2));
  let y = Math.max(4, bottom - h);
  for (let i = 0; i < obstacles.length; i++) {
    const hit = obstacles.find(b => x < b.x + b.w + 4 && x + w + 4 > b.x && y < b.y + b.h + 4 && y + h + 4 > b.y);
    if (!hit) break;
    y = Math.max(4, hit.y - h - 4);
    if (y === 4) break;
  }
  return { x, y, w, h };
}

// Text measurement is independent of the camera. Reuse it between frames.
const layouts = new WeakMap<ActorSpeech, { width: number; rows: string[]; more: boolean }>();

export function drawSpeechChip(
  ctx: CanvasRenderingContext2D, speech: ActorSpeech, more: string,
  x: number, bottom: number, viewport: number, isNoir: boolean, obstacles: readonly Box[],
) {
  ctx.save();
  ctx.font = '600 12px Inter, -apple-system, sans-serif';
  const width = Math.max(64, Math.min(180, Math.floor(viewport / 2) - 8));
  let layout = layouts.get(speech);
  if (!layout || layout.width !== width) {
    layout = { width, ...wrapSpeech(speech.bubble ?? '', width - 16, row => ctx.measureText(row).width) };
    layouts.set(speech, layout);
  }
  const rows = layout.more && more ? [...layout.rows, more] : layout.rows;
  const w = Math.max(44, Math.min(width, Math.ceil(Math.max(0, ...rows.map(row => ctx.measureText(row).width))) + 16));
  const h = Math.max(44, rows.length * 16 + 16);
  const box = speechPosition(x, bottom, w, h, viewport, obstacles);
  ctx.fillStyle = isNoir ? 'rgba(15, 17, 21, 0.92)' : 'rgba(255, 255, 255, 0.95)';
  ctx.strokeStyle = isNoir ? 'rgba(255,255,255,0.16)' : 'rgba(24,24,27,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, w, h, 12);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = isNoir ? '#F4F4F5' : '#18181B';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  rows.forEach((row, index) => {
    if (index === 2) ctx.fillStyle = isNoir ? '#A1A1AA' : '#52525B';
    ctx.fillText(row, box.x + 8, box.y + h / 2 + (index - (rows.length - 1) / 2) * 16, w - 16);
  });
  ctx.restore();
  return box;
}
