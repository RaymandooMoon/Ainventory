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
