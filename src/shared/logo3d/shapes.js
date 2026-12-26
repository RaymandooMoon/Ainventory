/* Shapes and numbers for the cloth logo. Nothing is redrawn: outlines and gold lines come from the original drawing (1120 x 394),
   kept as distance fields in img/lines.webp, the paint itself in img/paint-*.webp (tools/bake7.py). At rest every garment lies exactly where the drawing has it.
   A garment has local axes in drawing px: u to the right of its hook, v down from y = 88. The i uses the drawing's own axes. */
import { ATLAS, SIL, SIZE, EDGE, GOLD, GOLD_AREA } from './atlas.js';

const HOOKS = [336, 515, 694, 833, 988], CX = 575, CY = 197, ROD_Y = 62, TOP_Y = 88;
export const DIST = 2400, SHIFT = 18;                                           /* camera distance; the logo stands a little to the right */
export const DROP = TOP_Y - ROD_Y, RODY = CY - ROD_Y, HALF_W = 570, GH = 260;
export const SLOT = HOOKS.map(x => x - CX);                                   /* hook x at the start, as drawn */
export const ROD = [240 - CX, 1055 - CX], ROD_R = 2, HOOK_MIN = SLOT[0] - 40, HOOK_MAX = SLOT[4] + 30;
export const ORDER = ['N', 'V', 'T', 'R', 'Y'];
export const REST = [0, 1, 2, 3].map(q => SLOT[q + 1] - SLOT[q]);             /* hook to hook, as drawn: closer than this, cloth meets cloth */

/* fabric: how it moves.
   stretch, shear, bend: softness (0 = rigid); drag: air, per second; visc: how fast neighbours share speed;
   mass: against the hanger and the finger; grip: how well a finger holds it; pleat: [depth, spacing] of the resting folds */
export const FAB = {
  N: { name: 'scarf', stretch: 0.3, shear: 2.2, bend: 5, drag: 0.32, visc: 0.17, mass: 1.15, grip: 1.15, pleat: [8, 74] },
  V: { name: 'knit', stretch: 0.5, shear: 3.0, bend: 1.2, drag: 1.9, visc: 0.38, mass: 1.7, grip: 1.05, pleat: [6, 84] },
  T: { name: 'jersey', stretch: 0.4, shear: 5, bend: 14, drag: 1.1, visc: 0.18, mass: 0.9, grip: 0.95, pleat: [9, 58] },
  R: { name: 'poplin', stretch: 0.05, shear: 0.7, bend: 1.4, drag: 2.4, visc: 0.22, mass: 0.6, grip: 0.85, pleat: [5.5, 48] },
  Y: { name: 'jacket', stretch: 0.05, shear: 0.3, bend: 0.22, drag: 0.7, visc: 0.34, mass: 2.0, grip: 1.1, pleat: [3.5, 110] },
  i: { name: 'satin', stretch: 8, shear: 8, bend: 4, drag: 3, visc: 0.25, mass: 1, grip: 0.8, pleat: [1.2, 60] }
};

export const I_ORIGIN = [-CX, CY];                                             /* scene x of X = 0, scene y of Y = 0 */
export const I_HEAD = { u: 155.5, v: 80.5, r: 28.5 }, I_NECK = [141, 128], I_FOOT = [160, 343];

/* the distance fields, decoded once. The file holds three grey pictures one under the other: gold lines at rest, gold lines when free, where the two differ */
export async function loadAtlas(url) {
  const im = new Image(); im.decoding = 'async'; im.src = url; await im.decode();
  const [W, H] = SIZE, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true }), out = new Uint8Array(W * H * 4), h3 = im.naturalHeight / 3; g.imageSmoothingQuality = 'high'; let seen = 0;
  for (let k = 0; k < 3; k++) {
    g.drawImage(im, 0, h3 * k, im.naturalWidth, h3, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data;
    for (let i = 0, n = W * H * 4; i < n; i += 4) { out[i + k] = d[i]; if (!k && d[i] > 127) seen++; }
  }
  /* a browser that hands back made-up pixels (fingerprint protection) gets the still picture */
  if (Math.abs(seen / GOLD_AREA - 1) > 0.1) throw new Error('pixels not readable');
  return out;
}
/* a part's place: for the shader, [left, top, 2 / W, 2 / H] and its corner and far corner in the picture */
export function place(name) { const [x, y, w, h, l, t] = ATLAS[name], [W, H] = SIZE; return { rect: [l, t, 2 / W, 2 / H], clip: [(x + 0.5) / W, (y + 0.5) / H, (x + w - 0.5) / W, (y + h - 0.5) / H], box: [l, t, ATLAS[name][6], ATLAS[name][7]] }; }
export { ATLAS, SIZE, GOLD };

/* piece definitions: line(u, v) and glyph(u, v) are signed distances (+ inside), sil(u, v) > 0 where the piece has a lattice */
export function pieces(px) {
  const out = {};
  for (const k of [...ORDER, 'i']) {
    const [x, y, w, h, l, t, bw, bh] = ATLAS[k], [cols, rows, runs] = SIL[k], cell = new Uint8Array(cols * rows); let a = 0, on = 0;
    for (const n of runs) { if (on) cell.fill(1, a, a + n); a += n; on ^= 1; }
    const at = (u, v, c) => { const i = Math.round((u - l) * 2 - 0.5), j = Math.round((v - t) * 2 - 0.5); return i < 0 || j < 0 || i >= w || j >= h ? 0 : px[((y + j) * SIZE[0] + x + i) * 4 + c]; };
    const cl = (i, j) => i < 0 || j < 0 || i >= cols || j >= rows ? 0 : cell[j * cols + i];
    const sil = (u, v) => { const fx = (u - l) / 3 - 0.5, fy = (v - t) / 3 - 0.5, i = Math.floor(fx), j = Math.floor(fy), p = fx - i, q = fy - j; return (((cl(i, j) * (1 - p) + cl(i + 1, j) * p) * (1 - q) + (cl(i, j + 1) * (1 - p) + cl(i + 1, j + 1) * p) * q) - 0.45) * 8; };
    const [eu, es, et, eb] = EDGE[k], ei = u => Math.min(et.length - 1, Math.max(0, Math.round((u - eu) / es - 0.5)));
    const glyph = (u, v) => { const c = ei(u); return Math.min(v - et[c], eb[c] - v); }, line = (u, v) => (at(u, v, 0) / 255 - 0.5) * 8;
    out[k] = { key: k, fab: FAB[k], sil, glyph, line, box: [l + 5, t + 5, l + bw - 7, t + bh - 7], top: t + 5 };
    if (k !== 'i') out[k].crest = crest(out[k]);
  }
  /* the top of the rod: the drawn line is not quite straight */
  const [x, y, w, h, l, t] = ATLAS.rod, half = ATLAS.rodHalf, tops = [];
  for (let s = ROD[0] + 3; s <= ROD[1] - 3; s += 8) { const i = Math.round((s + CX - l) * 2), r = i < half ? 0 : 1, ii = x + (r ? i - half + 4 : i); let j = 0; while (j < h && px[((y + r * h + j) * SIZE[0] + ii) * 4] < 128) j++; tops.push(-(t + j / 2)); }
  out.rodTop = s => { const f = Math.min(tops.length - 1.001, Math.max(0, (s - ROD[0] - 3) / 8)), i = Math.floor(f); return RODY + tops[i] + (tops[i + 1] - tops[i]) * (f - i); };
  return out;
}
/* where snow can lie on a garment: the upper edge of its letter, in 27 columns */
function crest(d) {
  let u0 = 1e9, u1 = -1e9; const top = u => { for (let v = d.box[1]; v < 42; v += 0.5) if (d.glyph(u, v) > 0) return v; return null; };
  for (let u = d.box[0]; u <= d.box[2]; u++) if (top(u) !== null) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); }
  u0 += 2; u1 -= 2; const n = 27, v = new Float32Array(n), ok = new Uint8Array(n);
  for (let c = 0; c < n; c++) { const t = top(u0 + (u1 - u0) * c / (n - 1)); if (t !== null) { v[c] = t; ok[c] = 1; } }
  for (let c = 0; c < n; c++) if (!ok[c]) { let a = c, b = c; while (a >= 0 && !ok[a]) a--; while (b < n && !ok[b]) b++; v[c] = a < 0 ? v[b] : b >= n ? v[a] : v[a] + (v[b] - v[a]) * (c - a) / (b - a); }
  return { u0, u1, v, ok, at(u) { const f = Math.min(n - 1.001, Math.max(0, (u - u0) / (u1 - u0) * (n - 1))), i = Math.floor(f); return v[i] + (v[i + 1] - v[i]) * (f - i); } };
}
