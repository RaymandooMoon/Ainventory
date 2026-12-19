// Conductor-held reference solution for the dup-matcher benchmark. Never shown to engines.
import { deltaE76, rgbToCieLab } from '../shared/colorMath.js';

export type GarmentCategory = 'top' | 'bottom' | 'outer' | 'dress' | 'shoes' | 'bag' | 'accessory';
export type GarmentPattern = 'solid' | 'stripe' | 'check' | 'print' | 'other';
export type DuplicateReason =
  | 'same-category' | 'color-identical' | 'color-near' | 'same-pattern' | 'same-brand' | 'name-overlap';

export interface ShoppingCandidate {
  category: GarmentCategory;
  colorHex: string;
  pattern?: GarmentPattern;
  brand?: string;
  name?: string;
}
export interface ClosetItem extends ShoppingCandidate {
  id: string;
  archived?: boolean;
}
export interface DuplicateMatch {
  itemId: string;
  score: number;
  level: 'exact' | 'similar';
  reasons: DuplicateReason[];
}
export interface DuplicateMatchOptions {
  limit?: number;
  minScore?: number;
}

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function toLab(hex: string) {
  if (typeof hex !== 'string' || !HEX_RE.test(hex)) return null;
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = Number.parseInt(h, 16);
  return rgbToCieLab((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

function tokens(name?: string): Set<string> {
  if (!name) return new Set();
  return new Set(name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2));
}

export function findDuplicateCandidates(
  candidate: ShoppingCandidate,
  closet: readonly ClosetItem[],
  options: DuplicateMatchOptions = {},
): DuplicateMatch[] {
  const limit = options.limit ?? 3;
  const minScore = options.minScore ?? 50;
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit');
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) throw new RangeError('minScore');
  const lab = toLab(candidate.colorHex);
  if (!lab) throw new TypeError('colorHex');
  const ct = tokens(candidate.name);
  const out: DuplicateMatch[] = [];
  for (const item of closet) {
    if (item.archived || item.category !== candidate.category) continue;
    const il = toLab(item.colorHex);
    if (!il) continue;
    const reasons = new Set<DuplicateReason>(['same-category']);
    let sum = 0;
    const dE = deltaE76(lab, il);
    if (dE <= 2) { sum += 50; reasons.add('color-identical'); }
    else if (dE <= 10) { sum += 50 - ((dE - 2) * 30) / 8; reasons.add('color-near'); }
    else if (dE <= 25) sum += (20 * (25 - dE)) / 15;
    const p1 = candidate.pattern; const p2 = item.pattern;
    if (p1 && p2) { if (p1 === p2) { sum += 20; reasons.add('same-pattern'); } }
    else if (!p1 && !p2) sum += 10;
    else sum += 5;
    const b1 = candidate.brand?.trim().toLowerCase(); const b2 = item.brand?.trim().toLowerCase();
    if (b1 && b2 && b1 === b2) { sum += 15; reasons.add('same-brand'); }
    const it = tokens(item.name);
    if (ct.size && it.size) {
      let inter = 0;
      for (const t of ct) if (it.has(t)) inter += 1;
      const j = inter / (ct.size + it.size - inter);
      sum += 15 * j;
      if (j >= 0.5) reasons.add('name-overlap');
    }
    const score = Math.min(100, Math.round(sum));
    if (score < minScore) continue;
    const order: DuplicateReason[] = ['same-category', 'color-identical', 'color-near', 'same-pattern', 'same-brand', 'name-overlap'];
    out.push({ itemId: item.id, score, level: score >= 85 ? 'exact' : 'similar', reasons: order.filter((r) => reasons.has(r)) });
  }
  out.sort((a, b) => b.score - a.score || (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0));
  return out.slice(0, limit);
}
