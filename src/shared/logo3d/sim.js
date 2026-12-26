/* The moving part of the cloth logo, on the CPU in typed arrays. No drawing code here.
   - every piece (five garments, the i) is a lattice of particles cut to its outline, solved position based (XPBD) in
     fixed substeps: stretch, shear and bend links, air drag, shared speed between neighbours (kills jelly);
   - a garment's top row is held by its hanger; a hanger slides on the rod, swings from its hook, bumps its neighbours;
     what the cloth pulls on the held row is what moves the hanger, so cloth and hanger are one thing;
   - a finger is a ball pressed into the cloth along the view ray, with stick-slip friction on what it touches;
   - the i is the same cloth held softly to a posed shape (lean, breathing), with a head and a thread (a rope with memory).
   Scene axes: x right, y up, z toward the viewer. */
import { DIST, SHIFT, GH, DROP, RODY, SLOT, REST, HOOK_MIN, HOOK_MAX, ORDER, I_ORIGIN, I_HEAD, I_NECK, I_FOOT } from './shapes.js';

export const TW = 64;                         /* particles per row of the data texture */
const DT0 = 1 / 360, GRAV = 2300, VMAX = 2600, CELL = 9.2;
const YAW = 0.6, BENDMAX = 0.4, LEVEL = [0, 4, 8, 12, 16];                  /* hooks closer than drawn: cloth touches; NEAR: hangers never come closer than this, so clothes lie over each other a little turned and never edge-on;
   BENDMAX: how far a small patch may turn away from where it hangs; LEVEL: what lies in front */
const NEAR = REST.map(d => d * 0.56), SUM = [0]; for (const d of NEAR) SUM.push(SUM[SUM.length - 1] + d);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

function pleat(fab, seed) {
  const [amp, lam] = fab.pleat, k = 2 * Math.PI / lam;
  return (u, v) => {
    const r = smooth(4, 150, v) * (0.7 + 0.3 * v / GH), ph = seed + 0.5 * Math.sin(v / 80 + seed);
    return amp * r * (Math.cos(k * u + ph) + 0.2 * Math.cos(k * 1.6 * u + 2.1 * ph + 1)) + 1.6 * smooth(40, 260, v) * Math.sin(u / 61 + v / 97 + seed * 3);
  };
}

export class World {
  constructor(P, opts = {}) {
    this.dt = DT0; this.sub = 6; this.acc = 0; this.time = 0; this.maxSub = 80; this.cost = 0; this.budget = 0.3;          /* the step length never changes; a slow device gets as many steps as fit in `budget` of the frame */
    const keys = [...ORDER, 'i'], built = keys.map((k, q) => this._lattice(P[k], q));
    let N = 0; for (const b of built) { b.start = N; N += b.n; }
    this.N = N; this.rows = Math.ceil(N / TW);
    const cap = this.rows * TW;
    this.X = new Float32Array(cap * 4); this.Nn = new Float32Array(cap * 4);
    this.V = new Float32Array(N * 3); this.O = new Float32Array(N * 3); this.owner = new Uint8Array(N);
    this.pieces = built; this.hangers = [];
    for (let q = 0; q < 5; q++) this.hangers.push({ x: SLOT[q], x0: SLOT[q], vx: 0, th: 0, vth: 0, ph: 0, vph: 0, yaw: 0, grab: null, piece: built[q], mass: 0, rx: 0, ry: 0, rz: 0, tz: 0, tx: 0, ax: 0, push: 0 });
    for (const p of built) this._finish(p);
    this.fingers = [];
    this.returning = false; this.look = null; this.stageAspect = 2.5; this.viewW = 1140; this.way = 1; this.wx = null;                    /* wx: { wind, wet } from weather.js, or null */
    /* the i: pose, head, thread */
    const ip = this.i = built[5];
    this.fig = { lean: 0, vlean: 0, head: 0, vhead: 0, arm: 0, varm: 0, nod: 0, vnod: 0, breath: 0, tl: 0, th: 0, tn: 0, shy: 0, hx: 0, hy: 0, hz: 0 };
    this._head0();
    this._settle();
  }

  /* ---------- building ---------- */
  _lattice(def, q) {
    const [u0, v0, u1, v1] = def.box, isI = def.key === 'i';
    const cx = Math.round((u1 - u0) / CELL), cy = Math.round((v1 - v0) / CELL), hx = (u1 - u0) / cx, hy = (v1 - v0) / cy;
    const pad = 2, padTop = Math.max(pad, Math.ceil((v0 - def.top) / hy) + 1);
    const nx = cx + 1 + pad * 2, ny = cy + 1 + pad + padTop, gu = u0 - pad * hx, gv = v0 - padTop * hy;
    const sd = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sd[j * nx + i] = def.sil(gu + i * hx, gv + j * hy);
    const used = new Uint8Array(nx * ny), cells = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, m = Math.max(sd[a], sd[a + 1], sd[a + nx], sd[a + nx + 1]);
      if (m > 0.2 || def.sil(gu + (i + 0.5) * hx, gv + (j + 0.5) * hy) > 0) { cells.push(a); used[a] = used[a + 1] = used[a + nx] = used[a + nx + 1] = 1; }
    }
    const map = new Int32Array(nx * ny).fill(-1); let n = 0;
    for (let a = 0; a < nx * ny; a++) if (used[a]) map[a] = n++;
    return { def, key: def.key, fab: def.fab, isI, q, nx, ny, hx, hy, gu, gv, map, cells, n, sd, start: 0, awake: true, quiet: 0, z0: isI ? -8 : LEVEL[q] };
  }
  _finish(p) {
    const { nx, ny, hx, hy, gu, gv, map, n, start } = p, zf = pleat(p.fab, p.q * 1.7 + 0.4);
    const rest = p.rest = new Float32Array(n * 3), mat = p.mat = new Float32Array(n * 2), pins = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const m = map[j * nx + i]; if (m < 0) continue;
      const u = gu + i * hx, v = gv + j * hy;
      const z = p.isI ? zf(u, v) * 0.6 : zf(u, v);
      mat[m * 2] = u; mat[m * 2 + 1] = v; rest[m * 3] = u; rest[m * 3 + 1] = v; rest[m * 3 + 2] = 1.2 + z;
      if (!p.isI && v < 46 && (j === 0 || map[(j - 1) * nx + i] < 0)) { pins.push(m); rest[m * 3 + 2] = 1.2; }        /* the upper edge is held by the hanger */
    }
    p.pins = Int32Array.from(pins);
    /* tethers: no point of a garment can be further from the bar than its cloth is long (plus the fabric's give).
       This is what makes the cloth pull back on a finger, and pull its hanger along. */
    const tp = p.tp = new Int32Array(n).fill(-1), tl = p.tl = new Float32Array(n), isPin = new Uint8Array(n); for (const m of pins) isPin[m] = 1;
    if (pins.length) for (let m = 0; m < n; m++) {
      if (isPin[m]) continue; let bd = 1e9, bk = -1;
      for (const k of pins) { const d = Math.hypot(rest[m * 3] - rest[k * 3], rest[m * 3 + 1] - rest[k * 3 + 1], rest[m * 3 + 2] - rest[k * 3 + 2]); if (d < bd) { bd = d; bk = k; } }
      tp[m] = bk + start; tl[m] = bd * (1.012 + 0.035 * Math.min(4, p.fab.stretch)) + 1.5;
    }
    /* links: 0 stretch, 1 shear, 2 bend. rest lengths from the resting, pleated shape */
    /* they are sorted into groups in which no two links share a point: the processor can then work on several at once */
    const L = [];
    const link = (a, b, c, g) => { if (a < 0 || b < 0) return; const dx = rest[a * 3] - rest[b * 3], dy = rest[a * 3 + 1] - rest[b * 3 + 1], dz = rest[a * 3 + 2] - rest[b * 3 + 2]; L.push([a + start, b + start, Math.hypot(dx, dy, dz), c, g]); };
    const at = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny) ? -1 : map[j * nx + i];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = at(i, j); if (a < 0) continue;
      link(a, at(i + 1, j), 0, i & 1); link(a, at(i, j + 1), 0, 2 + (j & 1));
      link(a, at(i + 1, j + 1), 1, 4 + (i & 1)); link(at(i + 1, j), at(i, j + 1), 1, 6 + (i & 1));
      if (at(i + 1, j) >= 0) link(a, at(i + 2, j), 2, 8 + ((i >> 1) & 1)); if (at(i, j + 1) >= 0) link(a, at(i, j + 2), 2, 10 + ((j >> 1) & 1));
    }
    L.sort((x, y) => x[4] - y[4]);
    p.ca = Int32Array.from(L, l => l[0]); p.cb = Int32Array.from(L, l => l[1]); p.cl = Float32Array.from(L, l => l[2]); p.cc = Uint8Array.from(L, l => l[3]);
    p.ns = L.filter(l => l[3] === 0).length;                 /* the stretch links come first */
    p.kt = new Float32Array(3); p.kc = new Float32Array(3);
    /* neighbours for normals: left, right, up, down (itself where there is none) */
    const nb = p.nb = new Int32Array(n * 4);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = at(i, j); if (a < 0) continue;
      const l = at(i - 1, j), r = at(i + 1, j), u = at(i, j - 1), d = at(i, j + 1);
      nb[a * 4] = (l < 0 ? a : l) + start; nb[a * 4 + 1] = (r < 0 ? a : r) + start; nb[a * 4 + 2] = (u < 0 ? a : u) + start; nb[a * 4 + 3] = (d < 0 ? a : d) + start;
    }
    /* triangles (for drawing and picking), diagonals alternate */
    const tri = [];
    for (const c of p.cells) { const i = c % nx, j = (c - i) / nx, a = map[c] + start, b = map[c + 1] + start, d = map[c + nx] + start, e = map[c + nx + 1] + start; if ((i + j) & 1) tri.push(a, d, b, b, d, e); else tri.push(a, d, e, a, e, b); }
    p.tri = Uint32Array.from(tri);
    if (!p.isI) { const h = this.hangers[p.q]; p.hanger = h; h.mass = n * p.fab.mass * 0.6 + 50; }
    else { p.pose = new Float32Array(n * 4); for (let m = 0; m < n; m++) { const u = rest[m * 3], v = rest[m * 3 + 1]; p.pose[m * 4] = smooth(330, 125, v); p.pose[m * 4 + 1] = smooth(122, 78, u) * smooth(285, 225, v) * smooth(140, 170, v); p.pose[m * 4 + 2] = smooth(138, 106, v); p.pose[m * 4 + 3] = smooth(92, 45, u) * smooth(292, 322, v); } }
    /* the lower edge of the letter: where drops gather */
    p.hem = []; if (!p.isI) for (let i = 0; i < nx; i++) for (let j = ny - 1; j >= 0; j--) { const m = map[j * nx + i]; if (m < 0) continue; const u = gu + i * hx, v = gv + j * hy; if (p.def.glyph(u, v) > 0 || p.def.line(u, v) > 0) { if (v > 150) p.hem.push(start + m); break; } }
    this._place(p); this._stiff(p);
  }
  _stiff(p) {
    const f = p.fab, s = (DT0 / this.dt) * (DT0 / this.dt), al = [f.stretch, f.shear, f.bend];
    for (let c = 0; c < 3; c++) { p.kt[c] = 1 / (2 + al[c] * s); p.kc[c] = 1 / (2 + (c === 0 && !p.isI ? al[c] * 6 + 5 : al[c]) * s); }   /* cloth gives way when pushed together; the i does not buckle */
  }
  /* put a piece in its resting shape under its hanger (or at its place, for the i) */
  _place(p) {
    const X = this.X, r = p.rest, ox = p.isI ? I_ORIGIN[0] : p.hanger.x, oy = p.isI ? I_ORIGIN[1] : RODY - DROP;
    for (let m = 0; m < p.n; m++) { const a = (p.start + m) * 4; X[a] = ox + r[m * 3]; X[a + 1] = oy - r[m * 3 + 1]; X[a + 2] = p.z0 + r[m * 3 + 2]; X[a + 3] = 0; }
    this.V.fill(0, p.start * 3, (p.start + p.n) * 3);
  }
  _head0() { this.fig.hx = I_ORIGIN[0] + I_HEAD.u; this.fig.hy = I_ORIGIN[1] - I_HEAD.v; this.fig.hz = this.i.z0 + 2; }
  _settle() {
    /* a first press, thrown away: the browser compiles the finger code now and not at the first touch */
    for (const q of [0, 5]) { const p = this.pieces[q], m = p.start + (p.n >> 1), o = [this.X[m * 4], this.X[m * 4 + 1], 2400]; if (this.down(-9, o, [0, 0, -1], 'press')) { for (let k = 0; k < 90; k++) { this.move(-9, [o[0] + 40 * Math.sin(k * 0.4), o[1] + 30 * Math.cos(k * 0.3), 2400], [0, 0, -1]); this._substep(this.dt); } this.up(-9); } this.normals(true); }
    if (this.down(-8, [this.hangers[3].x, RODY - 20, 2400], [0, 0, -1], 'press')) { for (let k = 0; k < 70; k++) { this.move(-8, [this.hangers[3].x + 30, RODY - 20, 2400], [0, 0, -1]); this._substep(this.dt); } this.up(-8); this.home(); for (let k = 0; k < 70; k++) this._substep(this.dt); }
    for (const h of this.hangers) { h.x = h.x0; h.vx = h.th = h.vth = h.ph = h.vph = h.yaw = 0; }
    for (const p of this.pieces) this._place(p);
    this.returning = false;
    for (let k = 0; k < 300; k++) { this._substep(this.dt); if (k % 3 === 0) for (let a = 0; a < this.V.length; a++) this.V[a] *= 0.9; }
    for (let k = 0; k < 4; k++) { this.step(1 / 60); this.normals(true); }      /* the per-frame calls, once, so the first real frame is not the slow one */
    this.V.fill(0);
    for (const h of this.hangers) { h.x = h.x0; h.vx = h.th = h.vth = h.ph = h.vph = h.yaw = 0; }
    this.time = 0; this.acc = 0; Object.assign(this.fig, { lean: 0, vlean: 0, head: 0, vhead: 0, arm: 0, varm: 0, nod: 0, vnod: 0, breath: 0, shy: 0 }); this._place(this.i); this._head0();
    this.C = new Float32Array(this.N * 2);
    for (const p of this.pieces) { p.quiet = 0; p.awake = true; for (let m = 0; m < p.n; m++) { const a = p.start + m, tx = (p.isI ? I_ORIGIN[0] : p.hanger.x) + p.rest[m * 3], ty = (p.isI ? I_ORIGIN[1] : RODY - DROP) - p.rest[m * 3 + 1], f = 1 - this.X[a * 4 + 2] / DIST;      /* seen from the front it must lie where it is drawn, also when it hangs nearer */
      this.C[a * 2] = (tx + SHIFT) * f - SHIFT - (p.isI ? tx : this.X[a * 4]); this.C[a * 2 + 1] = ty * f - (p.isI ? ty : this.X[a * 4 + 1]); } }
    this.normals(true);
  }

  /* ---------- fingers ---------- */
  /* which piece, or hanger, a ray meets. o: origin, d: unit direction (both in scene axes). */
  pick(o, d) {
    const X = this.X; let best = null, bt = 1e9;
    for (const p of this.pieces) {
      let hit = false, t = 0;
      const lim = 0.62 * Math.max(p.hx, p.hy), l2 = lim * lim;
      for (let m = p.start, e = p.start + p.n; m < e; m++) {
        const a = m * 4, x = X[a] - o[0], y = X[a + 1] - o[1], z = X[a + 2] - o[2], s = x * d[0] + y * d[1] + z * d[2], qx = x - d[0] * s, qy = y - d[1] * s, qz = z - d[2] * s;
        if (qx * qx + qy * qy + qz * qz < l2 && (!hit || s < t)) {
          const r = p.mat, k = m - p.start; if (p.def.sil(r[k * 2], r[k * 2 + 1]) > -5) { hit = true; t = s; }
        }
      }
      if (hit && t < bt) { bt = t; best = { piece: p, t }; }
    }
    /* the hanger above a garment: its triangle and hook */
    for (const h of this.hangers) {
      const t = (0 - o[2]) / d[2], x = o[0] + d[0] * t - h.x, y = o[1] + d[1] * t - RODY;
      if (y < 20 && y > -DROP - 2 && Math.abs(x) < 16 + Math.max(0, -y - 16) * 2.4 && (!best || best.piece.hanger !== h || y > -DROP + 5)) { if (!best || y > -DROP + 5 || best.piece.hanger !== h) return { hanger: h, t, x: o[0] + d[0] * t }; }
    }
    return best;
  }
  _plane(f, o, d) {                               /* where the ray meets the piece's own plane */
    const p = f.piece, h = p.hanger, yaw = h ? h.yaw : 0, nx = Math.sin(yaw), nz = Math.cos(yaw), px = h ? h.x : 0, pz = p.z0 + 1.2;
    const den = d[0] * nx + d[2] * nz; let t = ((px - o[0]) * nx + (pz - o[2]) * nz) / (Math.abs(den) < 1e-4 ? 1e-4 : den);
    /* a turned garment slopes away to the right. A finger that runs ahead of the garment it pulls must not climb that slope off the cloth:
       it goes as deep to the left as it does to the right, counted from where on the garment it took hold */
    if (h && f.kind === 'press' && Math.abs(d[2]) > 0.2) { const u = o[0] + d[0] * t - h.x; if (f.u === undefined) f.u = u; else if (u < f.u) { f.u = Math.min(f.u, u + 35); t = (pz - (2 * f.u - u) * nx / nz - o[2]) / d[2]; } }
    f.T[0] = o[0] + d[0] * t; f.T[1] = o[1] + d[1] * t; f.T[2] = o[2] + d[2] * t; f.d[0] = d[0]; f.d[1] = d[1]; f.d[2] = d[2];
  }
  /* kind: 'press' (a finger or a held mouse button) or 'hover' (a mouse passing over). Returns what was met, or null. */
  down(id, o, d, kind) {
    const hit = this.pick(o, d); if (!hit) return null;
    this.up(id);
    if (hit.hanger) {
      if (kind !== 'press') return null;
      const h = hit.hanger; h.grab = { id, off: h.x - hit.x, target: h.x }; this.fingers.push({ id, hanger: h }); this.wake(); this.returning = false; return hit;
    }
    const f = { id, piece: hit.piece, kind, T: new Float32Array(3), P: new Float32Array(3), d: new Float32Array(3), depth: 0, R: 36, n: 0, idx: new Int32Array(160), q: new Float32Array(480), slot: 0, age: 0, sx: 0, sy: 0 };
    this._plane(f, o, d); f.P.set(f.T);
    let s = 1; const usedSlots = new Set(this.fingers.map(g => g.slot)); while (usedSlots.has(s)) s++; f.slot = s;
    this.fingers.push(f); hit.piece.awake = true; hit.piece.quiet = 0;
    if (kind === 'press') this.returning = false;
    return hit;
  }
  move(id, o, d) {
    const f = this.fingers.find(g => g.id === id); if (!f) return false;
    if (f.hanger) { const t = (0 - o[2]) / d[2]; f.hanger.grab.target = o[0] + d[0] * t + f.hanger.grab.off; this.wake(); return true; }
    this._plane(f, o, d); f.piece.awake = true; f.piece.quiet = 0; return true;
  }
  up(id) {
    const k = this.fingers.findIndex(g => g.id === id); if (k < 0) return;
    const f = this.fingers[k]; this.fingers.splice(k, 1);
    if (f.hanger) { f.hanger.grab = null; return; }
    for (let a = 0; a < f.n; a++) this.owner[f.idx[a]] = 0;
  }
  has(id) { return this.fingers.some(g => g.id === id); }
  wake() { for (const p of this.pieces) { p.awake = true; p.quiet = 0; } }
  /* a push on a hanger, in scene units per second (keyboard, scroll, the stage turning) */
  nudge(q, vx, vph = 0) { const h = this.hangers[q]; h.vx += vx; h.vph += vph; h.piece.awake = true; h.piece.quiet = 0; if (vx) this.returning = false; }
  home() { this.returning = true; this.wake(); }
  atHome() { return this.hangers.every(h => Math.abs(h.x - h.x0) < 0.5); }

  _finger(f, dt) {
    const X = this.X, p = f.piece, fab = p.fab, press = f.kind === 'press';
    /* the finger moves toward where the pointer is, at a bounded speed; it sinks in over a tenth of a second */
    let mx = f.T[0] - f.P[0], my = f.T[1] - f.P[1], mz = f.T[2] - f.P[2]; const ml = Math.hypot(mx, my, mz), cap = 3200 * dt;
    if (ml > cap) { mx *= cap / ml; my *= cap / ml; mz *= cap / ml; }
    f.P[0] += mx; f.P[1] += my; f.P[2] += mz; f.age += dt;
    const want = press ? 21 : 3.2; f.depth += (want - f.depth) * Math.min(1, dt * 14);
    const R = f.R, dep = f.depth, dx = f.d[0], dy = f.d[1], dz = f.d[2];
    const cx = f.P[0] - dx * (R - dep), cy = f.P[1] - dy * (R - dep), cz = f.P[2] - dz * (R - dep);
    const rc2 = (R * R - (R - dep) * (R - dep)) * 1.15, R2 = R * R, slot = f.slot, owner = this.owner;
    const grip = (press ? 0.6 : 0.16) * Math.min(1.2, fab.grip), slip = (press ? 15 : 2.5) * fab.grip;
    /* 1. what is held: pull it sideways to where it sat under the finger; past the slip length it slides */
    let n = 0;
    for (let a = 0; a < f.n; a++) {
      const m = f.idx[a], b = m * 4, x = X[b] - cx, y = X[b + 1] - cy, z = X[b + 2] - cz, s = x * dx + y * dy + z * dz;
      let ex = f.q[a * 3] - (x - dx * s), ey = f.q[a * 3 + 1] - (y - dy * s), ez = f.q[a * 3 + 2] - (z - dz * s);
      const el = Math.hypot(ex, ey, ez);
      if (el > slip) { const k = 1 - slip / el; f.q[a * 3] -= ex * k; f.q[a * 3 + 1] -= ey * k; f.q[a * 3 + 2] -= ez * k; ex *= 1 - k; ey *= 1 - k; ez *= 1 - k; }
      const qx = f.q[a * 3], qy = f.q[a * 3 + 1], qz = f.q[a * 3 + 2];
      if (qx * qx + qy * qy + qz * qz > rc2 * 1.5 || s > Math.sqrt(Math.max(0, R2 - (qx * qx + qy * qy + qz * qz))) + 6) { owner[m] = 0; continue; }
      X[b] += ex * grip; X[b + 1] += ey * grip; X[b + 2] += ez * grip;
      f.idx[n] = m; f.q[n * 3] = qx; f.q[n * 3 + 1] = qy; f.q[n * 3 + 2] = qz; n++;
    }
    f.n = n;
    /* 2. the ball pushes the cloth away from the viewer; what it touches becomes held */
    for (let m = p.start, e = p.start + p.n; m < e; m++) {
      const b = m * 4, x = X[b] - cx, y = X[b + 1] - cy, z = X[b + 2] - cz, s = x * dx + y * dy + z * dz, qx = x - dx * s, qy = y - dy * s, qz = z - dz * s, r2 = qx * qx + qy * qy + qz * qz;
      if (r2 >= R2) continue;
      const need = Math.sqrt(R2 - r2);
      if (s < need) { const k = need - s; X[b] += dx * k; X[b + 1] += dy * k; X[b + 2] += dz * k; }
      if (s < need + 1.5 && r2 < rc2 && !owner[m] && f.n < 160) { owner[m] = slot; f.idx[f.n] = m; f.q[f.n * 3] = qx; f.q[f.n * 3 + 1] = qy; f.q[f.n * 3 + 2] = qz; f.n++; }
    }
  }

  /* which way things are pushed along the rod: the held garment's way, else that of the fastest one; it changes only with real movement */
  _way() {
    let v = 0, held = 0;
    for (const h of this.hangers) if (h.grab || this.fingers.some(f => f.piece === h.piece && f.kind === 'press')) { held++; v = h.vx; }
    if (held > 1) return this.way;                          /* two hands: no change of mind between them */
    if (!held) for (const h of this.hangers) if (Math.abs(h.vx) > Math.abs(v)) v = h.vx;
    if (Math.abs(v) > 20) this.way = v < 0 ? -1 : 1;
    return this.way;
  }

  /* ---------- one fixed step ---------- */
  _substep(dt) {
    const X = this.X, V = this.V, O = this.O, H = this.hangers, idt = 1 / dt;
    this.time += dt;
    /* hangers: slide, swing, touch */
    for (let q = 0; q < 5; q++) {
      const h = H[q], p = h.piece, m = p.fab.mass;
      if (!p.awake) { h.rx = h.rz = h.tz = h.tx = 0; continue; }
      /* what the cloth did to the held row in the last step is the force on the hanger */
      let ax = clamp(m * h.rx * idt * idt / h.mass, -60000, 60000);
      const I = h.mass * 150 * 150;
      let ath = clamp(0.35 * m * h.tz * idt * idt / I, -60, 60) - 70 * Math.sin(h.th) * (1 + 60 * h.th * h.th) - 12 * h.vth;
      let aph = clamp(0.5 * m * h.tx * idt * idt / I, -200, 200) - 30 * Math.sin(h.ph) - 5 * h.vph;
      ax += h.push; h.push = 0;
      if (h.grab) { const tg = clamp(h.grab.target, HOOK_MIN + SUM[q], HOOK_MAX - (SUM[4] - SUM[q])), vd = clamp((tg - h.x) * 24, -2200, 2200); ax = clamp((vd - h.vx) * 60, -45000, 45000); }
      else if (this.returning) ax += 26 * (h.x0 - h.x) - 10.2 * h.vx;
      else if (this.wx && this.wx.wind) { const o = h.x - h.x0; ax += -26 * o - 0.02 * o * Math.abs(o) - 5.5 * h.vx; }          /* in wind a hanger is shoved about its place: it knocks its neighbour and comes back */
      else {
        /* friction on the rod: it holds until pulled hard enough, then it slows what slides */
        const fr = 200;
        if (Math.abs(h.vx) < 6 && Math.abs(ax) < fr * 1.15) { ax = 0; h.vx = 0; }
        else ax -= Math.sign(h.vx || ax) * fr + 0.9 * h.vx;
      }
      h.ax = ax;
      ath -= ax * 0.0011 * Math.cos(h.th);            /* the hook is pulled along: the hanger tips back */
      h.vx += ax * dt; h.vth += ath * dt; h.vph += aph * dt;
    }
    /* contact along the rod is worked out from the garment that pushes toward the garments it pushes, so a push to the left is the mirror
       image of a push to the right. s: the way it goes; k counts hangers from the pusher's side; places and speeds are read in that direction */
    const s = this._way(), at = k => H[s > 0 ? k : 4 - k], gap = (d, k) => d[s > 0 ? k : 3 - k], LO = s > 0 ? HOOK_MIN : -HOOK_MAX, HI = s > 0 ? HOOK_MAX : -HOOK_MIN;
    for (let k = 0; k < 4; k++) {                          /* neighbours */
      const a = at(k), b = at(k + 1), d = s * (b.x - a.x);
      const DC = gap(REST, k) - 1;
      if (d < DC) {
        /* cloth against cloth: gives a little at first, then stiffens; it also drags the neighbour along while it moves */
        const DMIN = gap(NEAR, k), o = (DC - d) / (DC - DMIN), rel = s * (b.vx - a.vx), f = s * (o * 450 + o * o * o * 1200 - Math.min(0, rel) * 5) * 500;
        if (!a.grab) a.vx -= f * dt / a.mass; if (!b.grab) b.vx += f * dt / b.mass;
        a.piece.awake = b.piece.awake = true; a.piece.quiet = b.piece.quiet = 0;
      }
    }
    for (let q = 0; q < 5; q++) { const h = H[q]; h.vx = clamp(h.vx, -2400, 2400); h.x += h.vx * dt; h.th = clamp(h.th + h.vth * dt, -0.2, 0.2); h.ph = clamp(h.ph + h.vph * dt, -0.5, 0.5); }
    const first = at(0), end = at(4);
    for (let it = 0; it < 2; it++) {
      for (let k = 0; k < 4; k++) {
        const a = at(k), b = at(k + 1), d = s * (b.x - a.x), DMIN = gap(NEAR, k);
        if (d < DMIN) {
          const ma = a.grab ? 1e9 : a.mass, mb = b.grab ? 1e9 : b.mass, c = s * (DMIN - d) / (ma + mb);
          a.x -= c * mb; b.x += c * ma;
          const rel = b.vx - a.vx; if (s * rel < 0) { const j = -1.15 * rel / (1 / ma + 1 / mb); a.vx -= j / ma; b.vx += j / mb; }
        }
      }
      /* the rod's ends, and the order along it, hold whatever pushes */
      if (s * first.x < LO) { first.x = s * LO; if (s * first.vx < 0) first.vx *= -0.12; } if (s * end.x > HI) { end.x = s * HI; if (s * end.vx > 0) end.vx *= -0.12; }
      for (let k = 1; k < 5; k++) { const a = at(k - 1), b = at(k), lo = s * a.x + gap(NEAR, k - 1); if (s * b.x < lo) { b.x = s * lo; if (s * b.vx < s * a.vx) b.vx = a.vx; } }
      if (s * end.x > HI) { end.x = s * HI; if (s * end.vx > 0) end.vx = 0; }
      for (let k = 3; k >= 0; k--) { const a = at(k), b = at(k + 1), hi = s * b.x - gap(NEAR, k); if (s * a.x > hi) { a.x = s * hi; if (s * a.vx > s * b.vx) a.vx = b.vx; } }
    }
    /* crowded hangers turn on the rod, all the same way, and lie over each other like clothes on a rail */
    for (let q = 0; q < 5; q++) {
      const h = H[q], dl = q ? (h.x - H[q - 1].x) / REST[q - 1] : 9, dr = q < 4 ? (H[q + 1].x - h.x) / REST[q] : 9, d = Math.min(dl, dr), want = d < 0.985 ? Math.min(YAW, Math.acos(clamp(d + 0.015, 0.2, 1))) : 0;
      h.yaw += clamp((want - h.yaw) * Math.min(1, dt * 12), -5 * dt, 5 * dt);
    }

    const FN = this.fingers, nf = FN.length, PS = this.pieces;
    for (let k = 0; k < nf; k++) if (!FN[k].hanger) { FN[k].piece.awake = true; FN[k].piece.quiet = 0; }
    for (let pi = 0; pi < 6; pi++) {
      const p = PS[pi]; if (!p.awake) continue;
      const s = p.start, e = s + p.n, fab = p.fab, h = p.hanger;
      /* move */
      const wx = this.wx, wet = wx ? wx.wet : 0, blow = wx ? wx.wind : 0;
      const g = p.isI ? 0 : GRAV * (1 + 0.35 * wet) * dt, drag = Math.max(0, 1 - (fab.drag + 1.4 * wet) * dt);
      for (let m = s; m < e; m++) {
        const a = m * 4, b = m * 3;
        O[b] = X[a]; O[b + 1] = X[a + 1]; O[b + 2] = X[a + 2];
        V[b] *= drag; V[b + 1] = V[b + 1] * drag - g; V[b + 2] *= drag;
        X[a] += V[b] * dt; X[a + 1] += V[b + 1] * dt; X[a + 2] += V[b + 2] * dt;
      }
      let cy = 0, sy = 0, cth = 0, sth = 0, cph = 0, sph = 0;
      if (h) { cy = Math.cos(h.yaw); sy = Math.sin(h.yaw); cth = Math.cos(h.th); sth = Math.sin(h.th); cph = Math.cos(h.ph); sph = Math.sin(h.ph); this._pin(p, h, cy, sy, cth, sth, cph, sph, false); }
      else this._pose(p, dt);
      let held = false; for (let k = 0; k < nf; k++) if (FN[k].piece === p) held = true;
      for (let k = 0; k < nf; k++) if (FN[k].piece === p) this._finger(FN[k], dt);
      /* links, once */
      const ca = p.ca, cb = p.cb, cl = p.cl, cc = p.cc, kt = p.kt, kc = p.kc, nc = ca.length;
      for (let c = 0; c < nc; c++) {
        const a = ca[c] * 4, b = cb[c] * 4;
        const dx = X[b] - X[a], dy = X[b + 1] - X[a + 1], dz = X[b + 2] - X[a + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < 1e-6) continue;
        const C = d - cl[c], k = (C > 0 ? kt[cc[c]] : kc[cc[c]]) * C / d;
        X[a] += dx * k; X[a + 1] += dy * k; X[a + 2] += dz * k; X[b] -= dx * k; X[b + 1] -= dy * k; X[b + 2] -= dz * k;
      }
      if (h) {
        this._pin(p, h, cy, sy, cth, sth, cph, sph, true);
        const tp = p.tp, tl = p.tl; let rx = 0, rz = 0, tz = 0, tx = 0;
        for (let m = 0, n = p.n; m < n; m++) {
          const b = tp[m]; if (b < 0) continue;
          const a = (s + m) * 4, b4 = b * 4, dx = X[a] - X[b4], dy = X[a + 1] - X[b4 + 1], dz = X[a + 2] - X[b4 + 2], d2 = dx * dx + dy * dy + dz * dz, L = tl[m];
          if (d2 <= L * L) continue;
          const k = 1 - L / Math.sqrt(d2), ex = dx * k, ey = dy * k, ez = dz * k;
          X[a] -= ex; X[a + 1] -= ey; X[a + 2] -= ez;
          const px = X[b4] - h.x, py = X[b4 + 1] - RODY, pz = X[b4 + 2];
          rx += ex; rz += ez; tz += px * ey - py * ex; tx += py * ez - pz * ey;
        }
        h.rx += rx; h.rz += rz; h.tz += tz; h.tx += tx;
        this._layer(p, h); this._keep(p, h, cy, sy, cth, sth, cph, sph);
      }
      /* speed from where things ended up; neighbours share speed (cloth does not ring) */
      let big = 0;
      for (let m = s; m < e; m++) {
        const a = m * 4, b = m * 3;
        let vx = (X[a] - O[b]) * idt, vy = (X[a + 1] - O[b + 1]) * idt, vz = (X[a + 2] - O[b + 2]) * idt;
        const v2 = vx * vx + vy * vy + vz * vz;
        if (!(v2 < VMAX * VMAX)) { if (v2 !== v2 || X[a] !== X[a]) { X[a] = O[b]; X[a + 1] = O[b + 1]; X[a + 2] = O[b + 2]; vx = vy = vz = 0; } else { const k = VMAX / Math.sqrt(v2); vx *= k; vy *= k; vz *= k; X[a] = O[b] + vx * dt; X[a + 1] = O[b + 1] + vy * dt; X[a + 2] = O[b + 2] + vz * dt; } }
        V[b] = vx; V[b + 1] = vy; V[b + 2] = vz; if (v2 > big) big = v2;
      }
      if (h) this._shape(p, h, cy, sy, cth, sth, cph, sph, (held || blow ? 0.4 : 1.6) * dt);          /* after the speeds are taken: a drift, not a spring */
      const vs = fab.visc;
      for (let c = 0, ns = p.ns; c < ns; c++) {
        const a = ca[c] * 3, b = cb[c] * 3, dx = (V[b] - V[a]) * vs, dy = (V[b + 1] - V[a + 1]) * vs, dz = (V[b + 2] - V[a + 2]) * vs;
        V[a] += dx; V[a + 1] += dy; V[a + 2] += dz; V[b] -= dx; V[b + 1] -= dy; V[b + 2] -= dz;
      }
      /* rest: a piece nothing touches, that has been slow for a while, stops being computed */
      const busy = held || blow > 0 || (h && (Math.abs(h.vx) > 2 || Math.abs(h.vth) + Math.abs(h.vph) > 0.02 || h.grab || this.returning));
      if (big < 20 * 20 && !busy) { p.quiet += dt; if (p.quiet > 0.7 && !p.isI) { p.awake = false; this.V.fill(0, s * 3, e * 3); if (h) h.vx = h.vth = h.vph = 0; } } else p.quiet = 0;
    }
    if (this.returning && this._homeDone()) { this.returning = false; for (const h of this.hangers) { h.x = h.x0; h.vx = 0; } }
  }
  /* wind, once per frame: what faces it is pushed most; gusts travel along the rod, small ripples run down the cloth */
  _wind(dt) {
    const X = this.X, V = this.V, Nn = this.Nn, t = this.time, wet = this.wx.wet;
    for (const p of this.pieces) {
      if (p.isI) continue; p.awake = true;
      const W = this.wx.wind * this.gust(p.hanger.x) * dt / ((0.55 + 0.5 * p.fab.mass) * (1 + 0.9 * wet));
      for (let m = p.start, e = p.start + p.n; m < e; m++) {
        const a = m * 4, b = m * 3, f = W * (0.8 + 0.55 * Math.sin(t * 8.5 - X[a + 1] * 0.022 - X[a] * 0.03)), n = Math.abs(Nn[a] + Nn[a + 2] * 0.75) * 0.8 + 0.22;
        V[b] += f * n * 0.85; V[b + 1] += f * n * 0.12; V[b + 2] += f * n * 0.75 * Math.sin(t * 5.3 + X[a] * 0.017);
      }
    }
  }
  /* a passing ring of the ripple: one push per frame, from its slope (sideways) and height (toward the viewer) */
  ripple(rp, dt) {
    const X = this.X, V = this.V, f = rp.frame, W = this.viewW, L = W / 2 + SHIFT, su = (f.u1 - f.u0) / W, sv = (f.v1 - f.v0) / (W / this.stageAspect), o = [0, 0, 0]; let any = false;
    for (const p of this.pieces) {
      let sum = 0; const s = p.start, e = s + p.n, k = dt * (p.isI ? 0.6 : 1) / (0.6 + 0.4 * p.fab.mass);
      for (let m = s; m < e; m++) { const a = m * 4, b = m * 3; rp.at(f.u0 + (X[a] + L) * su, (f.v0 + f.v1) / 2 + X[a + 1] * sv, o); if (!o[0] && !o[1]) continue; sum += Math.abs(o[0]); { const g = 0.11 / (0.03 + Math.hypot(o[1], o[2])); o[0] *= 0.2 / (0.05 + Math.abs(o[0])); o[1] *= g; o[2] *= g; }          /* far rings are faint: they are still felt */ V[b] -= o[1] * 80000 * k; V[b + 1] -= o[2] * 24000 * k; V[b + 2] += o[0] * 34000 * k; }
      if (sum > 0.15) { p.awake = true; p.quiet = 0; any = true; if (p.hanger) { rp.at(f.u0 + (p.hanger.x + L) * su, (f.v0 + f.v1) / 2 + 90 * sv, o); p.hanger.vph -= o[0] * 34 * dt; p.hanger.vth += o[1] * 120 * dt; } }
    }
    return any;
  }
  /* the wind's strength at a place along the rod, 0 to about 1.6 */
  gust(x) { const t = this.time, a = t * 0.9 - x * 0.0035; return Math.max(0.12, 0.72 + 0.42 * Math.sin(a) + 0.3 * Math.sin(a * 2.3 + 1.3) + 0.16 * Math.sin(a * 5.1)); }
  _homeDone() { for (let q = 0; q < 5; q++) { const h = this.hangers[q]; if (Math.abs(h.x - h.x0) >= 0.4 || Math.abs(h.vx) >= 3) return false; } return true; }
  /* hold the top row on the hanger. after the links: measure how far the cloth dragged it (that is the pull on the hanger), then put it back */
  _pin(p, h, cy, sy, cth, sth, cph, sph, measure) {
    const X = this.X, r = p.rest, pins = p.pins, s = p.start; let rx = 0, ry = 0, rz = 0, tz = 0, tx = 0;
    for (let k = 0; k < pins.length; k++) {
      const m = pins[k], a = (s + m) * 4, u = r[m * 3], z = r[m * 3 + 2], yl = -DROP - r[m * 3 + 1];
      const x1 = u * cy + z * sy, z1 = -u * sy + z * cy, x2 = x1 * cth - yl * sth, y2 = x1 * sth + yl * cth, y3 = y2 * cph - z1 * sph, z3 = y2 * sph + z1 * cph;
      const wx = h.x + x2, wy = RODY + y3, wz = p.z0 + z3;
      if (measure) { const ex = X[a] - wx, ey = X[a + 1] - wy, ez = X[a + 2] - wz; rx += ex; ry += ey; rz += ez; tz += x2 * ey - y3 * ex; tx += y3 * ez - z3 * ey; }
      X[a] = wx; X[a + 1] = wy; X[a + 2] = wz;
    }
    if (measure) { h.rx = rx; h.ry = ry; h.rz = rz; h.tz = tz; h.tx = tx; }
  }
  /* a garment remembers its hanging shape, faintly: every point drifts toward where it hangs under its hanger.
     Without this a fold that has flipped through itself can stay flipped for good (the cloth does not collide with itself). */
  _shape(p, h, cy, sy, cth, sth, cph, sph, k) {
    const X = this.X, r = p.rest, s = p.start, tp = p.tp;
    for (let m = 0, n = p.n; m < n; m++) {
      if (tp[m] < 0) continue;
      const a = (s + m) * 4, u = r[m * 3], z = r[m * 3 + 2], yl = -DROP - r[m * 3 + 1];
      const x1 = u * cy + z * sy, z1 = -u * sy + z * cy, x2 = x1 * cth - yl * sth, y2 = x1 * sth + yl * cth;
      X[a] += (h.x + x2 - X[a]) * k; X[a + 1] += (RODY + y2 * cph - z1 * sph - X[a + 1]) * k; X[a + 2] += (p.z0 + y2 * sph + z1 * cph - X[a + 2]) * k;
    }
  }
  /* a garment keeps its outline: seen from its hanger, no two neighbouring points may turn away from how they hang by more than
     a set angle, nor be pulled apart. Folds, dents and swings stay below that; what would crumple it is taken back. */
  _keep(p, h, cy, sy, cth, sth, cph, sph) {
    const X = this.X, ca = p.ca, cb = p.cb, r = p.rest, s = p.start, L = p.cl, pin = p.tp;
    const m0 = cth * cy, m1 = sth, m2 = cth * sy, m3 = sth * cy, m5 = sth * sy;                       /* the hanger's turn: yaw, then tilt, then swing */
    for (let i = 0, n = p.ns, tot = n * 2; i < tot; i++) {                    /* once each way through, so a pull reaches the hanger */
      const c = i < n ? i : tot - 1 - i, ia = ca[c] - s, ib = cb[c] - s, a = ca[c] * 4, b = cb[c] * 4, du = r[ib * 3] - r[ia * 3], dv = r[ia * 3 + 1] - r[ib * 3 + 1], dz = r[ib * 3 + 2] - r[ia * 3 + 2];
      const x = m0 * du - m1 * dv + m2 * dz, y0 = m3 * du + cth * dv + m5 * dz, z0 = -sy * du + cy * dz, y = y0 * cph - z0 * sph, z = y0 * sph + z0 * cph;
      const ex = X[b] - X[a] - x, ey = X[b + 1] - X[a + 1] - y, ez = X[b + 2] - X[a + 2] - z, e2 = ex * ex + ey * ey + ez * ez, lim = BENDMAX * L[c];
      if (e2 <= lim * lim) continue;
      const wa = pin[ia] < 0 ? 0 : 1, wb = pin[ib] < 0 ? 0 : 1; if (!(wa + wb)) continue;
      const k = (1 - lim / Math.sqrt(e2)) / (wa + wb), ka = k * wa, kb = k * wb;
      X[a] += ex * ka; X[a + 1] += ey * ka; X[a + 2] += ez * ka; X[b] -= ex * kb; X[b + 1] -= ey * kb; X[b + 2] -= ez * kb;
    }
  }
  /* where two garments overlap along the rod, the left one stays behind the right one (both are turned the same way) */
  _layer(p, h) {
    const H = this.hangers, q = p.q, X = this.X, s = p.start, e = s + p.n;
    for (let side = -1; side <= 1; side += 2) {
      const o = H[q + side], g0 = REST[side > 0 ? q : q - 1]; if (!o || Math.abs(o.x - h.x) > g0 - 3) continue;
      const t = Math.tan(Math.max(o.yaw, 0.02)), edge = o.x - side * (g0 / 2 + 6) * Math.cos(o.yaw), gap = 5;
      for (let m = s; m < e; m++) {
        const a = m * 4, x = X[a]; if (side > 0 ? x < edge : x > edge) continue;
        const zo = o.piece.z0 - (x - o.x) * t;
        if (side > 0) { if (X[a + 2] > zo - gap) X[a + 2] += Math.max(-1.5, (zo - gap - X[a + 2]) * 0.2); } else if (X[a + 2] < zo + gap) X[a + 2] += Math.min(1.5, (zo + gap - X[a + 2]) * 0.2);
      }
    }
  }
  /* the i: every point is drawn softly toward its place in the posed figure */
  _pose(p, dt) {
    const F = this.fig, X = this.X, r = p.rest, w = p.pose, s = p.start, H = this.hangers;
    /* what it looks at: a finger, else a garment that moves; N pressed against it makes it lean away */
    let tx = 0, ty = 0, has = 0;
    if (this.look) { tx = this.look[0]; ty = this.look[1]; has = 1; }
    else { let bv = 60; for (const h of H) if (Math.abs(h.vx) > bv) { bv = Math.abs(h.vx); tx = h.x; ty = 0; has = 0.8; } }
    const near = smooth(SLOT[0] - 3, SLOT[0] - 30, H[0].x) + smooth(-40, -500, H[0].vx) * 0.6 + Math.min(0.5, Math.abs(H[0].th) * 2);
    F.shy += (Math.min(1, near) - F.shy) * Math.min(1, dt * 14);
    F.breath += dt;
    const ox = I_ORIGIN[0], oy = I_ORIGIN[1], hx0 = ox + I_HEAD.u, hy0 = oy - I_HEAD.v;
    const dxh = tx - hx0, dyh = ty - hy0, dl = Math.hypot(dxh, dyh) || 1;
    const sway = 0.013 * Math.sin(F.breath * 0.9) + 0.006 * Math.sin(F.breath * 0.37);
    F.th = has * clamp(dxh / (Math.abs(dyh) * 0.7 + 260), -1, 1) * 0.36 + sway * 2.0 + F.shy * 0.3;      /* head: toward it; turns to N when N comes close */
    F.tl = has * clamp(dxh / 700, -1, 1) * 0.1 + sway - F.shy * 0.17;                                 /* body: a little, and away from N */
    F.tn = has * clamp(-dyh / 500, -0.6, 1) * 0.5;
    if (this.wx && this.wx.wind) { const b = this.wx.wind / 940 * this.gust(ox); F.tl += 0.1 * b; F.th += 0.16 * b; }
    const sp = (x, v, t, k, c) => v + ((t - x) * k - v * c) * dt;
    F.vhead = sp(F.head, F.vhead, F.th, 70, 11); F.head += F.vhead * dt;
    F.vlean = sp(F.lean, F.vlean, F.tl, 55, 10.5); F.lean += F.vlean * dt;
    F.varm = sp(F.arm, F.varm, F.lean, 14, 3.2); F.arm += F.varm * dt;
    F.vnod = sp(F.nod, F.vnod, F.tn, 50, 10); F.nod += F.vnod * dt;
    const br = 1 + 0.018 * Math.sin(F.breath * 1.55), k = Math.min(1, dt * 40), hd = F.head - F.lean, ch = Math.cos(hd), sh = Math.sin(hd), blow = this.wx ? this.wx.wind / 940 * this.gust(ox) : 0;
    const [fx, fy] = I_FOOT, [kx, ky] = I_NECK;
    const pose = (u, v, wl, wa, wh, wt, out) => {
      if (wt > 0) { const s = Math.sin(F.breath * 1.3 + v * 0.03); u += wt * (4 * s + (F.arm - F.lean) * 160 + blow * (26 + 10 * Math.sin(this.time * 7 + u * 0.05))); v -= wt * (2.5 * Math.cos(F.breath * 1.1 + u * 0.04) + blow * 8); }      /* the loose end of the thread */
      if (wh > 0) { const du = u - kx, dv = ky - v; u += wh * (du * ch + dv * sh - du); v -= wh * (dv * ch - du * sh - dv); }                          /* the head turns on the neck */
      if (wa > 0) { const an = clamp(F.arm - F.lean, -0.12, 0.12) * wa * 0.6, du = u - 125, dv = 150 - v, c = Math.cos(an), s = Math.sin(an); u = 125 + du * c + dv * s; v = 150 - dv * c + du * s; }   /* the arm swings from the shoulder, a little late */
      const bw = smooth(128, 160, v) * smooth(300, 250, v), ang = F.lean * wl * (0.5 + 0.5 * wl), c = Math.cos(ang), sn = Math.sin(ang), ub = (u - 118) * (1 + (br - 1) * bw) + 118 - fx, vb = fy - v + (br - 1) * 60 * wl;
      out[0] = ox + fx + ub * c + vb * sn; out[1] = oy - fy + vb * c - ub * sn;
    };
    const o = this._o || (this._o = [0, 0]);
    for (let m = 0; m < p.n; m++) {
      const a = (s + m) * 4, wl = w[m * 4]; pose(r[m * 3], r[m * 3 + 1], wl, w[m * 4 + 1], w[m * 4 + 2], w[m * 4 + 3], o);
      X[a] += (o[0] - X[a]) * k; X[a + 1] += (o[1] - X[a + 1]) * k; X[a + 2] += (p.z0 + r[m * 3 + 2] + F.nod * 5 * wl * wl - X[a + 2]) * k;
    }
    pose(I_HEAD.u, I_HEAD.v, 1, 0, 1, 0, o); const hx = o[0], hy = o[1], hz = p.z0 + 2 + F.nod * 9;
    const kh = Math.min(1, dt * 40); F.hx += (hx - F.hx) * kh; F.hy += (hy - F.hy) * kh; F.hz += (hz - F.hz) * kh;
  }
  /* ---------- per frame ---------- */
  /* advance by `sec` of real time in fixed steps. Returns the number of steps taken. */
  step(sec) {
    this.acc += Math.min(sec, 0.25);
    let n = Math.floor(this.acc / this.dt + 1e-6);
    const fit = Math.max(6, Math.min(this.maxSub, this.cost ? Math.floor(Math.max(9, sec * 1000 * this.budget) / this.cost) : 12));
    if (n > fit) { n = fit; this.acc = 0; } else this.acc -= n * this.dt;      /* after a long gap: a few steps, the rest of the time is dropped */
    if (n && this.wx && this.wx.wind) this._wind(n * this.dt);
    /* what was touched moves evenly through the frame, not in one jump: the same drag looks the same at any frame rate */
    const G = this.fingers, from = G.map(f => f.hanger ? [f.hanger.grab.at === undefined ? f.hanger.grab.target : f.hanger.grab.at] : f.at || Array.from(f.T)), to = G.map(f => f.hanger ? [f.hanger.grab.target] : Array.from(f.T));
    const t0 = performance.now();
    for (let k = 0; k < n; k++) {
      const s = (k + 1) / n; G.forEach((f, i) => { if (f.hanger) { if (f.hanger.grab) f.hanger.grab.target = from[i][0] + (to[i][0] - from[i][0]) * s; } else for (let j = 0; j < 3; j++) f.T[j] = from[i][j] + (to[i][j] - from[i][j]) * s; });
      this._substep(this.dt);
    }
    if (n) { G.forEach((f, i) => { if (f.hanger) { if (f.hanger.grab) f.hanger.grab.at = to[i][0]; } else f.at = to[i]; }); this.cost += ((performance.now() - t0) / n - this.cost) * 0.1; }
    return n;
  }
  /* true while a garment, a hanger or a finger is at work (the i's breathing does not count) */
  get active() { return this.returning || this.fingers.length > 0 || this.pieces.some(p => p.awake && !p.isI) || !this._figQuiet(); }
  _figQuiet() { const F = this.fig; return Math.abs(F.vhead) + Math.abs(F.vlean) < 0.16 && Math.abs(F.th - F.head) + Math.abs(F.tl - F.lean) < 0.05; }
  /* normals and fold shading for the pieces that moved; shade goes into the 4th number of each position */
  normals(all) {
    const X = this.X, Nn = this.Nn;
    for (const p of this.pieces) {
      if (!p.awake && !all) continue;
      const nb = p.nb, s = p.start;
      for (let m = 0; m < p.n; m++) {
        const a = (s + m) * 4, l = nb[m * 4] * 4, r = nb[m * 4 + 1] * 4, u = nb[m * 4 + 2] * 4, d = nb[m * 4 + 3] * 4;
        const ax = X[r] - X[l], ay = X[r + 1] - X[l + 1], az = X[r + 2] - X[l + 2], bx = X[u] - X[d], by = X[u + 1] - X[d + 1], bz = X[u + 2] - X[d + 2];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const il = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
        nx *= il; ny *= il; nz *= il; Nn[a] = nx; Nn[a + 1] = ny; Nn[a + 2] = nz;
        /* a point that lies behind its neighbours sits in a fold: darker */
        const cx = (X[l] + X[r] + X[u] + X[d]) * 0.25 - X[a], cy = (X[l + 1] + X[r + 1] + X[u + 1] + X[d + 1]) * 0.25 - X[a + 1], cz = (X[l + 2] + X[r + 2] + X[u + 2] + X[d + 2]) * 0.25 - X[a + 2];
        X[a + 3] = clamp((cx * nx + cy * ny + cz * nz) * 0.42, -0.5, 1);
      }
    }
    /* under a finger: a soft dark spot */
    for (const f of this.fingers) {
      if (f.hanger) continue; const p = f.piece, R = f.R * 0.95, k = f.depth / 21;
      for (let m = p.start, e = p.start + p.n; m < e; m++) { const a = m * 4, x = X[a] - f.P[0], y = X[a + 1] - f.P[1], d2 = x * x + y * y; if (d2 < R * R) { const t = 1 - d2 / (R * R); X[a + 3] += 0.9 * k * t * t; } }
    }
  }
  /* numbers for checks */
  stats() { let bad = 0, far = 0; const X = this.X; for (let m = 0; m < this.N; m++) { const a = m * 4; if (!(Math.abs(X[a]) < 1e4 && Math.abs(X[a + 1]) < 1e4 && Math.abs(X[a + 2]) < 1e4)) bad++; far = Math.max(far, Math.abs(X[a + 2])); } let links = 0; for (const p of this.pieces) links += p.ca.length; return { particles: this.N, links, bad, far: Math.round(far), awake: this.pieces.filter(p => p.awake).map(p => p.key).join('') }; }
}
