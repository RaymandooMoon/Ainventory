/* Weather on the logo. One small input: set({ rain, snow, wind }) with levels 0 to 3; everything else follows from it.
   - wind  -> a push on every cloth point (sim.js reads world.wx), garments and thread lean and flap in gusts
   - rain  -> cloth gets wet from the top down: darker, glossier, heavier; drops fall from the hems; it dries slowly afterwards
   - snow  -> settles on shoulders, hangers, rod and the i's head; slides off when a garment moves; melts when it stops */
import * as THREE from 'three';
import { DROP, RODY, ROD, ORDER, I_HEAD } from './shapes.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const COLS = 27, RING = 7, RODC = 96, CLUMPS = 90, DRIPS = 64, FALL = 420;
const WIND = [0, 260, 540, 940], WET = [0, 0.55, 0.8, 1], DEEP = [0, 6, 11, 17], AMT = [0, 0.3, 0.6, 1];
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

export class Weather {
  constructor(logo) {
    this.logo = logo; this.level = { rain: 0, snow: 0, wind: 0 }; this.t = 0; this.amt = 0; this.kind = 0;
    this.wet = 0; this.front = -40; this.windNow = 0;
    this.hs = ORDER.map(() => new Float32Array(COLS)); this.hr = new Float32Array(RODC); this.hh = 0; this.spawn = 0; this.drip = 0;
    this.yaw = new Float32Array(5);
    const w = logo.world;
    this.hem = w.pieces.flatMap(p => p.hem || []); this.crest = ORDER.map((_, q) => w.pieces[q].def.crest);
    /* lying snow: one mesh of rounded ridges, rewritten when it changes */
    const rows = 5 * COLS + RODC, g = this.geo = new THREE.BufferGeometry(), idx = [];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rows * RING * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(rows * RING * 3), 3));
    const col = new Float32Array(rows * RING * 3); for (let i = 0; i < rows * RING; i++) { const s = Math.sin(Math.PI * (i % RING) / (RING - 1)), v = 0.5 + 0.5 * Math.sqrt(s); col[i * 3] = v * (0.96 + 0.04 * s); col[i * 3 + 1] = v * (0.98 + 0.02 * s); col[i * 3 + 2] = Math.min(1, v * 1.05); } g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const strip = (a, n) => { for (let c = 0; c < n - 1; c++) for (let k = 0; k < RING - 1; k++) { const i = (a + c) * RING + k, j = i + RING; idx.push(i, j, i + 1, i + 1, j, j + 1); } };
    for (let q = 0; q < 5; q++) strip(q * COLS, COLS); strip(5 * COLS, RODC); g.setIndex(idx);
    this.mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, side: THREE.DoubleSide, emissive: 0xffffff, emissiveIntensity: 0.08 });
    this.ridge = this.mat.clone(); this.ridge.vertexColors = true; this.mesh = new THREE.Mesh(g, this.ridge); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.visible = false; logo.pivot.add(this.mesh);
    this.cap = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), this.mat); this.cap.visible = false; logo.pivot.add(this.cap);
    /* loose clumps and drops: two small pools */
    const pool = (n, geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.count = 0; logo.pivot.add(m); return { m, n, a: [] }; };
    this.clumps = pool(CLUMPS, new THREE.IcosahedronGeometry(1, 1), this.mat);
    this.dropMat = new THREE.MeshStandardMaterial({ color: 0xcfd8e2, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85 });
    this.drops = pool(DRIPS, new THREE.SphereGeometry(1, 8, 6), this.dropMat);
    /* falling rain and snow: positions come from a seed and the time, nothing is stored */
    const q = new THREE.InstancedBufferGeometry(); q.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); q.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(FALL * 4); for (let i = 0; i < FALL * 4; i++) seed[i] = hash(i + 1); q.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4)); q.instanceCount = FALL;
    this.fallU = { uT: { value: 0 }, uShift: { value: 0 }, uSlant: { value: 0 }, uSnow: { value: 0 }, uAmt: { value: 0 }, uPx: { value: 1 }, uCol: { value: new THREE.Vector4(1, 1, 1, 1) } };
    this.fall = new THREE.Mesh(q, new THREE.ShaderMaterial({ uniforms: this.fallU, transparent: true, side: THREE.DoubleSide, depthWrite: false,
      vertexShader: `attribute vec4 seed; uniform float uT, uShift, uSlant, uSnow, uAmt, uPx; varying vec2 vQ; varying float vA;
void main() { vQ = position.xy; float near = seed.z; float sp = mix(820.0 + 420.0 * near, 42.0 + 46.0 * near, uSnow), H = 640.0;
 float y = 320.0 - mod(seed.x * H + uT * sp, H), x = mod(seed.y * 1400.0 + uShift * mix(0.35, 1.0, uSnow) + (320.0 - y) * uSlant + uSnow * 16.0 * sin(uT * (0.6 + seed.w) + seed.x * 40.0), 1400.0) - 700.0;
 vec2 dir = normalize(vec2(uSlant, -1.0)), side = vec2(-dir.y, dir.x);
 float px = 1.0 / uPx; vec2 half2 = mix(vec2(max(0.42, 0.55 * px), 9.0 + 12.0 * near), vec2(max(1.3 + 2.3 * near * near, px)), uSnow);
 vec2 o = side * position.x * half2.x + dir * position.y * half2.y;
 vA = step(seed.w, uAmt) * mix(0.35 + 0.4 * near, 0.55 + 0.4 * near, uSnow);
 gl_Position = projectionMatrix * modelViewMatrix * vec4(x + o.x, y + o.y, mix(-14.0, 130.0, near), 1.0);
 vec2 e = abs(gl_Position.xy / gl_Position.w); vA *= (1.0 - smoothstep(0.78, 1.0, e.x)) * (1.0 - smoothstep(0.7, 1.0, e.y)); }`,
      fragmentShader: `uniform float uSnow; uniform vec4 uCol; varying vec2 vQ; varying float vA;
void main() { float r = length(vQ), a = mix((1.0 - abs(vQ.x)) * (1.0 - vQ.y * vQ.y), 1.0 - smoothstep(0.45, 1.0, r), uSnow) * vA * uCol.a; if (a < 0.01) discard; gl_FragColor = vec4(uCol.rgb, a); }` }));
    this.fall.frustumCulled = false; this.fall.renderOrder = 30; this.fall.visible = false; logo.scene.add(this.fall);
    this.mtx = new THREE.Matrix4(); this.quat = new THREE.Quaternion(); this.v1 = new THREE.Vector3(); this.v2 = new THREE.Vector3(); this.eul = new THREE.Euler();
    this.shift = 0;
  }
  set(o) { for (const k of ['rain', 'snow', 'wind']) if (o[k] !== undefined) this.level[k] = clamp(Math.round(o[k]), 0, 3); this.logo.world.wake(); }
  get depth() { let m = this.hh; for (const a of this.hs) for (const v of a) if (v > m) m = v; for (const v of this.hr) if (v > m) m = v; return m; }
  get active() { const L = this.level; return !!(L.rain || L.snow || L.wind) || this.amt > 0.01 || this.wet > 0.01 || this.windNow > 8 || this.clumps.a.length > 0 || this.drops.a.length > 0 || this.lying; }

  /* before the simulation's step */
  before(dt) {
    const w = this.logo.world, L = this.level; this.t += dt;
    this.windNow += (WIND[L.wind] - this.windNow) * Math.min(1, dt * 1.3);
    if (this.windNow < 4 && !L.wind) this.windNow = 0;
    if (L.rain) { this.wet += clamp(WET[L.rain] - this.wet, -dt * 0.07, dt * 0.35); this.front = Math.min(380, this.front + dt * (26 + 26 * L.rain)); }
    else if (this.wet > 0) { this.wet = Math.max(0, this.wet - dt * 0.055); if (!this.wet) this.front = -40; }
    w.wx = (this.windNow || this.wet) ? { wind: this.windNow, wet: this.wet * clamp((this.front + 40) / 380, 0, 1) } : null;
  }
  /* after it: snow, drops, what falls */
  after(dt) {
    const L = this.level, w = this.logo.world, H = w.hangers, X = w.X;
    /* rain and snow in the air */
    const kind = L.snow ? 1 : L.rain ? 0 : this.kind, want = AMT[L.snow || L.rain]; if (kind !== this.kind && this.amt > 0.02) this.amt = Math.max(0, this.amt - dt * 2); else { if (kind !== this.kind) { this.kind = kind; this.ground(this.isDark); } this.amt += clamp(want - this.amt, -dt * 0.8, dt * 0.6); }
    const U = this.fallU; this.fall.visible = this.amt > 0.01 && !this.logo.noFall; this.shift += this.windNow * dt * (this.kind ? 0.11 : 0.3); U.uT.value = this.t % 3600; U.uShift.value = this.shift; U.uSnow.value = this.kind; U.uAmt.value = this.amt; U.uSlant.value = this.kind ? 0 : this.windNow / 940 * 0.42; U.uPx.value = this.logo.px;
    /* snow that lies */
    const top = DEEP[L.snow], rate = [0, 0.9, 1.7, 3][L.snow] * dt, melt = L.snow ? 0 : dt * (L.rain ? 4 : 1.3); let lying = 0;
    for (let q = 0; q < 5; q++) {
      const h = H[q], a = this.hs[q], shake = Math.abs(h.vx) * 0.0045 + Math.abs(h.vth) * 0.7 + Math.abs(h.vph) * 0.5 + Math.abs(h.yaw - this.yaw[q]) / Math.max(dt, 1e-3) * 0.4; this.yaw[q] = h.yaw;
      for (let c = 0; c < COLS; c++) {
        const ok = this.crest[q].ok, e = ok[c] && ok[Math.max(0, c - 1)] && ok[Math.min(COLS - 1, c + 1)] ? 1 - Math.pow(Math.abs(c / (COLS - 1) * 2 - 1), 8) : 0, cap = top * e * (0.72 + 0.5 * hash(q * 31 + (c >> 2) * 7));
        if (a[c] < cap) a[c] = Math.min(cap, a[c] + rate * (0.6 + 0.8 * hash(q * 17 + c * 3.3 + Math.floor(this.t * 2)))); else a[c] = Math.max(cap, a[c] - (melt || dt * 0.6));
        if (a[c] > 1 && shake > 0.55 && Math.random() < dt * 9 * shake) for (let k = Math.max(0, c - 2); k <= Math.min(COLS - 1, c + 2); k++) { if (a[k] > 1) this._clump(q, k, a[k], h); a[k] *= 0.06; }
        lying = Math.max(lying, a[c]);
      }
    }
    for (let c = 0; c < RODC; c++) {
      const x = ROD[0] + (ROD[1] - ROD[0]) * c / (RODC - 1); let gap = 1; for (const h of H) { const d = Math.abs(x - h.x); if (d < 9) gap = Math.min(gap, d / 9 * 0.5); if (d < 7 && Math.abs(h.vx) > 20) this.hr[c] *= 0.5; }
      const cap = top * 0.62 * gap * (0.7 + 0.5 * hash(c >> 2)); if (this.hr[c] < cap) this.hr[c] = Math.min(cap, this.hr[c] + rate * 0.7); else this.hr[c] = Math.max(cap, this.hr[c] - (melt || dt * 2)); lying = Math.max(lying, this.hr[c]);
    }
    const hc = top * 1.05, vh = Math.abs(w.fig.vhead); if (this.hh < hc) this.hh = Math.min(hc, this.hh + rate); else this.hh = Math.max(hc, this.hh - (melt || dt)); if (this.hh > 3 && vh > 1.1) { for (let k = 0; k < 4; k++) this._free(w.fig.hx + (k - 1.5) * 9, w.fig.hy + I_HEAD.r, 8, 2.5 + Math.random() * 2, w.fig.vhead * 40); this.hh *= 0.35; }
    lying = Math.max(lying, this.hh); const was = this.lying; this.lying = lying > 0.25; if (this.lying || was) this._ridges();
    /* drops from wet hems */
    this.drip += dt * this.wet * (L.rain ? 6 + 6 * L.rain : 4) * (this.front > 300 ? 1 : 0);
    const small = 1.1 / this.logo.px;                                    /* a drop is never thinner than about two pixels */
    while (this.drip > 1) { this.drip--; if (this.drops.a.length < DRIPS && this.hem.length) { const m = this.hem[(Math.random() * this.hem.length) | 0] * 4; this.drops.a.push({ x: X[m], y: X[m + 1] - 2, z: X[m + 2] + 2, vx: 0, vy: 0, vz: 0, s: 0, big: Math.max(small, 1.7 + Math.random() * 0.9), hang: 0.5 + Math.random() * 0.6, m, r: 0 }); } }
    for (const o of this.drops.a) if (o.hang > 0) { o.hang -= dt; o.s = Math.min(o.big, o.s + o.big * dt * 1.8); o.x = X[o.m]; o.y = X[o.m + 1] - o.s * 1.4; o.z = X[o.m + 2] + 2; o.vy = o.hang > 0 ? 0 : -20; }
    this._pool(this.clumps, dt, 1); this._pool(this.drops, dt, 0);
    /* wet cloth */
    for (const c of this.logo.cloth) c.U.uWet.value.set(this.wet, this.front, this.t % 1000, c.p.q * 2.3 + 1);
  }
  _pt(q, u, up, z, h, out) {
    const yl = -DROP - this.crest[q].at(u) + up, cy = Math.cos(h.yaw), sy = Math.sin(h.yaw), ct = Math.cos(h.th), st = Math.sin(h.th), cp = Math.cos(h.ph), sp = Math.sin(h.ph);
    const x1 = u * cy + z * sy, z1 = -u * sy + z * cy, x2 = x1 * ct - yl * st, y2 = x1 * st + yl * ct; out[0] = h.x + x2; out[1] = RODY + y2 * cp - z1 * sp; out[2] = y2 * sp + z1 * cp; return out;
  }
  _clump(q, c, h, hg) { if (Math.random() > 0.55) return; const o = this._pt(q, this.crest[q].u0 + (this.crest[q].u1 - this.crest[q].u0) * c / (COLS - 1), h * 0.5, 0, hg, [0, 0, 0]); this._free(o[0], o[1], o[2] + 5, 1.6 + Math.sqrt(h) * 0.85 * (0.6 + 0.6 * Math.random()), hg.vx * 0.3); }
  _free(x, y, z, s, vx) { if (this.clumps.a.length < CLUMPS) this.clumps.a.push({ x, y, z, vx: vx + (Math.random() - 0.5) * 60, vy: 10 + Math.random() * 30, vz: 20 + Math.random() * 50, s, r: Math.random() * 6 }); }
  _pool(P, dt, snow) {
    const A = P.a; for (let i = A.length - 1; i >= 0; i--) { const o = A[i]; if (o.hang > 0) continue; o.vy -= 900 * dt; if (snow) { o.vx += (this.windNow * 0.4 - o.vx * 1.4) * dt; o.vy *= 1 - 0.9 * dt; } o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt; if (o.y < -330) A.splice(i, 1); }
    P.m.count = A.length; P.m.visible = A.length > 0; if (!A.length) return;
    A.forEach((o, i) => { this.quat.setFromEuler(this.eul.set(o.r, o.r * 1.7, 0)); if (!snow) this.quat.identity(); this.mtx.compose(this.v1.set(o.x, o.y, o.z), this.quat, this.v2.set(o.s * (snow ? 1.25 : 0.75), o.s * (snow ? 0.8 : 1.9), o.s)); P.m.setMatrixAt(i, this.mtx); });
    P.m.instanceMatrix.needsUpdate = true;
  }
  _ridges() {
    const P = this.geo.attributes.position.array, N = this.geo.attributes.normal.array, H = this.logo.world.hangers, o = [0, 0, 0];
    const row = (i, h, slope, put) => { const b = i * RING, wz = h > 0.05 ? 3.4 + h * 0.42 : 0; for (let k = 0; k < RING; k++) { const t = Math.PI * k / (RING - 1), c = Math.cos(t), s = Math.sin(t), a = (b + k) * 3; put(s * h - 0.6, c * wz); P[a] = o[0]; P[a + 1] = o[1]; P[a + 2] = o[2]; const nx = -slope * s, ny = s, nz = c * 0.8, l = Math.hypot(nx, ny, nz) || 1; N[a] = nx / l; N[a + 1] = ny / l; N[a + 2] = nz / l; } };
    for (let q = 0; q < 5; q++) { const a = this.hs[q], s = c => (a[Math.max(0, c - 1)] + 2 * a[c] + a[Math.min(COLS - 1, c + 1)]) / 4; for (let c = 0; c < COLS; c++) { const K = this.crest[q], u = K.u0 + (K.u1 - K.u0) * c / (COLS - 1); row(q * COLS + c, s(c), (s(Math.min(COLS - 1, c + 1)) - s(Math.max(0, c - 1))) / 12, (up, z) => this._pt(q, u, up + 1.6, z, H[q], o)); } }
    const r = this.hr, s = c => (r[Math.max(0, c - 1)] + 2 * r[c] + r[Math.min(RODC - 1, c + 1)]) / 4;
    for (let c = 0; c < RODC; c++) { const x = ROD[0] + (ROD[1] - ROD[0]) * c / (RODC - 1); row(5 * COLS + c, s(c), (s(Math.min(RODC - 1, c + 1)) - s(Math.max(0, c - 1))) / 17, (up, z) => { o[0] = x; o[1] = this.logo.rodTop(x) - 0.6 + up; o[2] = z; }); }
    this.geo.attributes.position.needsUpdate = this.geo.attributes.normal.needsUpdate = true; this.mesh.visible = this.lying;
    const F = this.logo.world.fig, R = I_HEAD.r, k = clamp(this.hh / 17, 0, 1); this.cap.visible = this.hh > 0.4;
    if (this.cap.visible) { const wr = R * (0.55 + 0.4 * k), base = Math.sqrt(R * R - wr * wr * 0.96); this.cap.scale.set(wr, R - base + this.hh * 0.75, R * 0.6); this.cap.position.set(F.hx + Math.sin(F.head) * base, F.hy + Math.cos(F.head) * base - 0.5, F.hz + 1); this.cap.rotation.z = -F.head; }
  }
  ground(dark) {
    const c = this.fallU.uCol.value; this.isDark = dark;
    if (dark) c.set(0.86, 0.9, 0.96, 0.95); else if (this.kind) c.set(0.68, 0.74, 0.82, 0.85); else c.set(0.45, 0.52, 0.6, 0.95);
    for (const m of [this.mat, this.ridge]) { m.color.setRGB(dark ? 0.93 : 1, dark ? 0.95 : 1, 1); m.emissiveIntensity = dark ? 0.05 : 0.1; } this.dropMat.color.set(dark ? 0xdfe8f2 : 0x7d8894);
  }
}
