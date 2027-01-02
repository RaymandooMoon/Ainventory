/* Draws the cloth logo with three.js. The simulation (sim.js) owns every moving number; this file only shows them.
   - cloth: the lattice itself is the mesh. Positions and normals come from two small float textures that the
     simulation fills, so nothing is copied per vertex on the CPU. The picture on it is the original painting, cut into garments,
     one set for the dark and one for the light ground; what a neighbour hides at rest fades in when the garment hangs free.
   - hangers and rod: the same painting on flat sheets, placed from the simulation's hanger state. */
import * as THREE from 'three';
import { Weather } from './weather.js';
import { Ripple, RIPPLE_GLSL, RINGS } from './ripple.js';
import { DIST, SHIFT, RODY, HALF_W, REST, SIZE, ATLAS, GOLD, pieces, loadAtlas, place } from './shapes.js';
import { World, TW } from './sim.js';

const TAU = Math.PI * 2;
/* the page's own colour behind the logo: the pale bodies of T, R and Y take it, so they read as cloth lying on that page */
export const GROUND = { dark: '#0b0b0d', light: '#f3f3f5' };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/* hands the thread back every `ms` while building */
export function slicer(ms = 10) {
  let last = performance.now(), tick;
  if (typeof MessageChannel !== 'undefined') { const ch = new MessageChannel(), q = []; ch.port1.onmessage = () => { const f = q.shift(); if (f) f(); }; tick = () => new Promise(r => { q.push(r); ch.port2.postMessage(0); }); }
  else tick = () => new Promise(r => setTimeout(r, 0));
  return async () => { if (performance.now() - last < ms) return; await tick(); last = performance.now(); };
}

/* ---------- materials ----------
   The colour is the original drawing's own: every garment carries its piece of the painting (gold strokes, washes, soft bleeding edges).
   Light only adds to it: the difference between how the cloth faces the lamp now and how a flat sheet would. A flat, resting garment is the painting. */
const SKIN_PARS = `uniform highp sampler2D uPos;\nuniform highp sampler2D uNor;\nattribute float aIdx;\nattribute vec2 aFix;\nvarying vec2 vRest;\nvarying float vShade;\n`;
const SKIN = ` ivec2 simT = ivec2(int(aIdx) % ${TW}, int(aIdx) / ${TW});\n vec4 simP = texelFetch(uPos, simT, 0); simP.xy += aFix;\n vRest = uv;\n vShade = simP.w;\n`;
/* two pictures of every garment: uPaint as the drawing shows it, uFree as a whole garment of its own. uLines: r gold lines of the first, g of the second (+-4 px), b where the two differ.
   A side fades from the first to the second when its neighbour is not where the drawing has it. */
const PAINT = `uniform sampler2D uLines, uPaint, uFree, uWash;\nuniform vec4 uRect, uClip, uGold, uWet;\nuniform vec3 uOpen, uBack;\nuniform float uDark;\nvarying vec2 vRest;\nvarying float vShade;
vec2 atlasAt(vec2 q) { return clamp((q - uRect.xy) * uRect.zw + uClip.xy, uClip.xy, uClip.zw); }
float sideOpen(float u) { return mix(uOpen.x, uOpen.y, smoothstep(-14.0, 14.0, u)); }
float gust(vec2 p) { return fract(sin(dot(floor(p), vec2(12.98, 78.23))) * 43758.5); }
float soft(vec2 p) { vec2 f = fract(p), u = f * f * (3.0 - 2.0 * f); return mix(mix(gust(p), gust(p + vec2(1.0, 0.0)), u.x), mix(gust(p + vec2(0.0, 1.0)), gust(p + vec2(1.0, 1.0)), u.x), u.y); }
vec4 picture(vec2 t, float k) { vec4 a = texture2D(uPaint, t, -1.0), b = texture2D(uFree, t, -1.0); a.rgb *= a.a; b.rgb *= b.a; a = mix(a, b, k); return vec4(a.rgb / max(a.a, 1e-4), a.a); }
vec4 painted(vec2 q, float px, out float gold) {
 vec2 t = atlasAt(q); vec3 f = texture2D(uLines, t).rgb; float open = sideOpen(q.x), k = f.b * open, aa = px * 0.6, sL = (mix(f.r, f.g, k) - 0.5) * 8.0;
 vec4 c = picture(t, k);
 gold = smoothstep(0.09, 0.2, c.r - c.b) * c.a;
 /* close up, the pencil edge of a gold stroke is kept sharp by its distance field */
 float in1 = smoothstep(-aa, aa, sL) * uGold.a * (1.0 - smoothstep(0.7, 1.3, px)) * step(abs(k - 0.5), 0.5) * abs(2.0 * k - 1.0); c.rgb = mix(c.rgb, max(c.rgb, uGold.rgb * (0.82 + 0.3 * soft(q * vec2(0.5, 0.22)))), in1 * 0.55); gold = max(gold, in1 * 0.8);
 /* the body of T, R and Y: clear in the drawing, pale cloth once the garment hangs free, so what hangs behind does not show through */
 float w = texture2D(uWash, t).r, wa = smoothstep(0.03, 0.12, w) * open * 0.94, al = c.a + wa * (1.0 - c.a); vec3 pale = uDark > 0.5 ? mix(uBack, vec3(0.78), w * 0.2) : mix(uBack, vec3(0.1), w * 0.14);
 return vec4((c.rgb * c.a + pale * wa * (1.0 - c.a)) / max(al, 1e-4), al);
}
const vec3 LAMP = vec3(-0.5, 0.52, 0.693);
vec3 lampOn(vec3 c, vec3 N, float gold, float wet) {
 float d = dot(N, LAMP) - LAMP.z; vec3 H = normalize(LAMP + vec3(0.0, 0.0, 1.0)); float s = pow(max(dot(N, H), 0.0), 26.0) - pow(H.z, 26.0);
 c *= 1.0 + (uDark > 0.5 ? 0.42 : 0.42) * clamp(d, -0.6, 0.6) * (d > 0.0 ? 0.8 : 1.0);
 c += (uDark > 0.5 ? 0.05 : 0.17) * max(d, 0.0) * (1.0 - gold);                      /* black ink catches a little light where the cloth turns to the lamp */
 c += max(s, 0.0) * (gold * uGold.rgb * 0.75 + (1.0 - gold) * wet * 0.5);
 return c;
}\n`;
function clothMaterial(U) {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, transparent: true });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = SKIN_PARS + sh.vertexShader
      .replace('#include <beginnormal_vertex>', SKIN + ' vec3 objectNormal = texelFetch(uNor, simT, 0).xyz;')
      .replace('#include <begin_vertex>', ' vec3 transformed = simP.xyz;');
    sh.fragmentShader = PAINT + sh.fragmentShader
      .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>')
      .replace('#include <opaque_fragment>', `
 vec2 q = vec2(vRest.x, -vRest.y); float px = max(length(fwidth(vRest)) * 0.7071, 0.02), gold;
 vec4 c = painted(q, px, gold); if (c.a < 0.012) discard;
 /* wet: from the top down, darker, with thin runs of water */
 float vv = q.y, edge = uWet.y + 14.0 * sin(q.x * 0.09 + uWet.w) + 8.0 * sin(q.x * 0.23 + 2.0 * uWet.w), wet = uWet.x * (1.0 - smoothstep(edge - 26.0, edge + 26.0, vv));
 float col = floor(q.x / 9.0), rn = fract(sin(col * 12.98 + uWet.w * 7.1) * 43758.5), dd = fract(uWet.z * (0.1 + 0.12 * rn) + rn) * 380.0 - vv;
 float run = step(0.0, dd) * clamp(1.0 - dd / 80.0, 0.0, 1.0) * (1.0 - smoothstep(0.5, 1.3 + 0.6 * px, abs((fract(q.x / 9.0) - 0.5) * 9.0 + 1.2 * sin(vv * 0.07 + col)))) * wet * step(rn, 0.55);
 float soak = uWet.x * smoothstep(-30.0, -4.0, vv - edge) * (1.0 - smoothstep(4.0, 26.0, vv - edge));
 c.rgb *= mix(1.0, mix(uDark > 0.5 ? 0.5 : 0.7, 0.88, gold), wet) * (1.0 - 0.2 * soak); c.rgb += (uDark > 0.5 ? 0.3 : 0.26) * run * step(0.3, c.a);
 c.rgb = lampOn(c.rgb, normal, gold, wet) * (1.0 - 0.42 * clamp(vShade, 0.0, 1.0));
 c.rgb *= 1.0 - (uDark > 0.5 ? 0.16 : 0.13) * uOpen.z * (1.0 - getShadowMask()) * (1.0 - 0.6 * gold);
 gl_FragColor = c;`)
      .replace('#include <tonemapping_fragment>', '').replace('#include <colorspace_fragment>', '');
  };
  m.customProgramCacheKey = () => 'cloth7';
  return m;
}
function depthMaterial(U) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = SKIN_PARS + sh.vertexShader.replace('#include <begin_vertex>', SKIN + ' vec3 transformed = simP.xyz;');
    sh.fragmentShader = PAINT + sh.fragmentShader.replace('#include <alphatest_fragment>', ' vec2 dq = vec2(vRest.x, -vRest.y), dt = atlasAt(dq); if (picture(dt, texture2D(uLines, dt).b * sideOpen(dq.x)).a < 0.45) discard;');
  };
  m.customProgramCacheKey = () => 'cloth7d';
  return m;
}
/* hangers and rod: their piece of the painting on a flat sheet */
function wireMaterial(U) {
  return new THREE.ShaderMaterial({ uniforms: U, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    vertexShader: 'varying vec2 vRest; varying float vShade; varying vec3 vN; void main() { vRest = uv; vShade = 0.0; vN = normalMatrix * vec3(0.0, 0.0, 1.0); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: PAINT + 'varying vec3 vN; void main() { float px = max(length(fwidth(vRest)) * 0.7071, 0.02), gold; vec4 c = painted(vec2(vRest.x, -vRest.y), px, gold); if (c.a < 0.012) discard; vec3 N = normalize(vN); c.rgb = lampOn(c.rgb, N.z < 0.0 ? -N : N, gold, 0.0); gl_FragColor = c; }' });
}
function sheet(name, ox, oy, part) {
  const [x, y, w, h, l, t, bw, bh] = ATLAS[name], pl = place(name); let u0 = l, u1 = l + bw, rect = pl.rect.slice(), clip = pl.clip.slice();
  if (part !== undefined) {                                /* the rod is stored in two halves, one under the other */
    const half = ATLAS.rodHalf; if (part === 0) { u1 = l + half / 2; clip[2] = (half + 3.5) / SIZE[0]; } else { u0 = l + half / 2; rect[0] = u0 - 2; clip[1] = (y + h + 0.5) / SIZE[1]; clip[3] = (y + 2 * h - 0.5) / SIZE[1]; clip[2] = (half + 3.5) / SIZE[0]; }
  }
  const g = new THREE.PlaneGeometry(1, 1), P = g.attributes.position, U = g.attributes.uv;
  for (let i = 0; i < 4; i++) { const u = P.getX(i) < 0 ? u0 : u1, v = P.getY(i) > 0 ? t : t + bh; P.setXYZ(i, u - ox, oy - v, 0); U.setXY(i, u, -v); }
  return { g, rect: new THREE.Vector4(...rect), clip: new THREE.Vector4(...clip) };
}

/* ================= the scene ================= */
export class Logo {
  constructor(canvas, opts = {}) {
    this.atlas = opts.atlas || 'img/lines.webp'; this.paint = opts.paint || (g => `img/paint-${g}.webp`); this.free = opts.free || (g => `img/free-${g}.webp`); this.wash = opts.wash || 'img/wash.webp'; this.placed = !!this.placed; this.noWater = !!this.noWater; this.paints = {}; this.back = Object.assign({}, GROUND, opts.back); this.half = HALF_W + (opts.bleed || 0); this.gone = false;
    /** @type {any} */ const attrs = { antialias: true, alpha: true, premultipliedAlpha: true, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.capture };
    const gl = canvas.getContext('webgl2', attrs);
    if (!gl) throw new Error('no webgl2');
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, context: gl, ...attrs });
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.92; r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false;
    this.scene = new THREE.Scene(); r.setClearColor(0x000000, 0);
    this.camera = new THREE.PerspectiveCamera(20, 2, 600, 5000); this.camera.position.set(0, 0, DIST);
    this.pivot = new THREE.Group(); this.pivot.position.x = SHIFT; this.scene.add(this.pivot);
    const key = this.key = new THREE.DirectionalLight(0xffffff, 3.3); key.position.set(-1500, 900, 760); key.castShadow = true;
    const sc = key.shadow.camera; sc.left = -700; sc.right = 700; sc.top = 380; sc.bottom = -380; sc.near = 900; sc.far = 3200;
    key.shadow.mapSize.set(opts.small ? 1024 : 2048, opts.small ? 512 : 1024); key.shadow.radius = 5; key.shadow.bias = -0.002; key.shadow.normalBias = 2.5; key.shadow.intensity = 0.8;
    this.fill = new THREE.DirectionalLight(0xffffff, 0.4); this.fill.position.set(900, 200, 1200);
    this.rimL = new THREE.DirectionalLight(0xffffff, 0.6); this.rimL.position.set(600, 700, -900);
    this.scene.add(key, key.target, this.fill, this.rimL);
    this.wallMat = new THREE.ShadowMaterial({ opacity: 0.4, depthWrite: false });
    this.wall = new THREE.Mesh(new THREE.PlaneGeometry(4000, 2400), this.wallMat); this.wall.position.z = -16; this.wall.receiveShadow = true; this.wall.renderOrder = -5; this.scene.add(this.wall);
    /* the ripple: rings drawn on the ground behind the logo (the homepage draws its own), and felt by the clothes */
    this.ripple = new Ripple(); this.bob = 0; this.roll = 0;
    this.rippleU = { uRings: { value: Array.from({ length: RINGS }, () => new THREE.Vector4()) }, uAspect: { value: 2.5 }, uTint: { value: new THREE.Vector4(1, 1, 1, 0.5) }, uDark: { value: 1 } };
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.rippleU, transparent: true, depthWrite: false, depthTest: false,
      vertexShader: 'varying vec2 vU; void main() { vU = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.999, 1.0); }',
      fragmentShader: 'varying vec2 vU; uniform float uDark;' + RIPPLE_GLSL + 'void main() { vec3 r = rippleAt(vU); float l = r.y * -0.6 + r.z * 0.8; float hi = max(l, 0.0) * 5.2 + max(r.x, 0.0) * 0.5, lo = max(-l, 0.0) * 4.0; gl_FragColor = uDark > 0.5 ? vec4(vec3(0.72, 0.76, 0.86), clamp(hi * 0.75, 0.0, 0.55)) : vec4(vec3(0.42, 0.46, 0.54), clamp((lo + max(r.x, 0.0) * 0.4) * 0.8, 0.0, 0.42)); }' }));
    this.water.frustumCulled = false; this.water.renderOrder = -10; this.water.visible = false; this.scene.add(this.water);
    this.yaw = 0; this.pitch = 0; this.w = 0; this.h = 0; this.pr = 1; this.px = 1; this.dark = true; this.ready = false; this.drawn = -1;
    this.ray = new THREE.Raycaster(); this.inv = new THREE.Matrix4(); this.tmp = new THREE.Vector2();
  }
  async build() {
    const pause = slicer(), px = await loadAtlas(this.atlas), P = pieces(px), r = this.renderer; this.rodTop = P.rodTop;
    const field = { value: new THREE.DataTexture(px, SIZE[0], SIZE[1], THREE.RGBAFormat, THREE.UnsignedByteType) }; field.value.magFilter = field.value.minFilter = THREE.LinearFilter; field.value.needsUpdate = true; this.field = field.value;
    const world = this.world = new World(P, { later: true }); world.viewW = this.half * 2; await pause();
    for (const run = world.settling(); !run.next().done;) { await pause(); if (this.gone) return; }          /* a page that is scrolling meanwhile keeps its frames */
    const tex = a => { const t = new THREE.DataTexture(a, TW, world.rows, THREE.RGBAFormat, THREE.FloatType); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; };
    this.posTex = tex(world.X); this.norTex = tex(world.Nn);
    const wash = { value: this.washTex = await this._picture(this.wash) }; this.uPaint = { value: null }; this.uFree = { value: null }; this.uDark = { value: 1 }; this.uBack = { value: new THREE.Vector3() }; await this._load(this.dark);
    const common = n => { const f = place(n); return { uLines: field, uPaint: this.uPaint, uFree: this.uFree, uWash: wash, uDark: this.uDark, uBack: this.uBack, uRect: { value: new THREE.Vector4(...f.rect) }, uClip: { value: new THREE.Vector4(...f.clip) }, uGold: { value: new THREE.Vector4() }, uWet: { value: new THREE.Vector4(0, -40, 0, 0) }, uOpen: { value: new THREE.Vector3() } }; };
    this.cloth = [];
    for (const p of world.pieces) {
      const U = Object.assign({ uPos: { value: this.posTex }, uNor: { value: this.norTex } }, common(p.key));
      const g = new THREE.BufferGeometry(), n = p.n, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), idx = new Float32Array(n);
      for (let m = 0; m < n; m++) { pos[m * 3] = p.rest[m * 3]; pos[m * 3 + 1] = -p.rest[m * 3 + 1]; uv[m * 2] = p.mat[m * 2]; uv[m * 2 + 1] = -p.mat[m * 2 + 1]; idx[m] = p.start + m; }
      const fix = new Float32Array(n * 2); for (let m = 0; m < n * 2; m++) fix[m] = world.C[p.start * 2 + m]; g.setAttribute('aFix', new THREE.BufferAttribute(fix, 2));
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aIdx', new THREE.BufferAttribute(idx, 1));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const local = new Uint16Array(p.tri.length); for (let k = 0; k < local.length; k++) local[k] = p.tri[k] - p.start; g.setIndex(new THREE.BufferAttribute(local, 1));
      const mat = clothMaterial(U);
      const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.customDepthMaterial = depthMaterial(U); mesh.renderOrder = p.isI ? 0 : p.q * 2 + 3;
      this.pivot.add(mesh); this.cloth.push({ p, mesh, mat, U });
      await pause(); if (this.gone) return;
    }
    /* rod, hangers */
    this.wires = [];
    const wire = (name, ox, oy, part) => { const q = sheet(name, ox, oy, part), U = common(name), mat = wireMaterial(Object.assign(U, { uRect: { value: q.rect }, uClip: { value: q.clip } })), m = new THREE.Mesh(q.g, mat); m.frustumCulled = false; this.pivot.add(m); this.wires.push(U); return m; };
    for (const part of [0, 1]) { const m = wire('rod', 575, 0, part); m.position.set(0, RODY, 0); m.renderOrder = 1; }
    this.hangers = world.hangers.map((h, q) => { const m = wire('h' + q, 0, 0); m.rotation.order = 'XZY'; m.renderOrder = q * 2 + 2; return m; });
    this.triangles = this.cloth.reduce((s, c) => s + c.p.tri.length / 3, 0) + 14;
    this.weather = new Weather(this); this.rippleU.uAspect.value = this.camera.aspect;
    /* the clothes come to rest before anything is shown: the still picture was drawn from this very state, so the first live frame lies on it */
    const keep = world.budget; world.budget = 1e9; for (let k = 0; k < 60; k++) { world.wake(); world.step(1 / 60); await pause(); if (this.gone) return; } world.budget = keep;
    this.ready = true; this.setGround(this.dark).catch(() => { }); this.sync(true);
  }
  async _picture(url) { const im = new Image(); im.src = url; await im.decode(); const t = new THREE.Texture(im); t.flipY = false; t.premultiplyAlpha = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true; return t; }
  async _load(dark) {
    const g = dark ? 'dark' : 'light', p = this.paints[g] ||= Promise.all([this._picture(this.paint(g)), this._picture(this.free(g))]);
    try { return this.paints[g] = await p; } catch (e) { if (this.paints[g] === p) delete this.paints[g]; throw e; }          /* asked for again the next time */
  }
  /* the other ground's painting is fetched the first time it is asked for; resolves when it is set: true, or false when another ground was asked for meanwhile */
  async setGround(dark) {
    this.dark = dark; if (!this.ready) return false;
    const tex = await this._load(dark); if (this.gone || this.dark !== dark) return false;
    const g = dark ? 'dark' : 'light'; const b = new THREE.Color().setStyle(this.back[g], THREE.LinearSRGBColorSpace); this.uBack.value.set(b.r, b.g, b.b); this.uPaint.value = tex[0]; this.uFree.value = tex[1]; this.uDark.value = dark ? 1 : 0;
    for (const c of this.cloth) { const v = GOLD[g][c.p.key]; c.U.uGold.value.set(v[0], v[1], v[2], dark ? 1 : 0); }
    for (const U of this.wires) U.uGold.value.set(...GOLD[g].T, dark ? 1 : 0);
    this.key.intensity = dark ? 2.7 : 3.4; this.fill.intensity = dark ? 0.55 : 1.7; this.rimL.intensity = dark ? 0.7 : 0.2;
    this.wallMat.opacity = dark ? 0.45 : 0.07;
    this.weather.ground(dark); this.rippleU.uDark.value = dark ? 1 : 0; this.dirty = true;
    return true;
  }
  /* how far each side of a garment is from lying against its neighbour as drawn: 0 as drawn, 1 hanging free */
  _open(now) {
    const w = this.world, H = w.hangers, X = w.X, off = this.off || (this.off = new Float32Array(10)), k = now ? 1 : 0.16;
    for (let q = 0; q < 5; q++) { const p = w.pieces[q], hx = H[q].x; let a = 0, b = 0, n = 0, m = 0; for (let i = 0; i < p.n; i += 3) { const u = p.rest[i * 3]; if (p.rest[i * 3 + 1] < 30) continue; const d = X[(p.start + i) * 4] - hx - u; if (u < -20) { a += d; n++; } else if (u > 20) { b += d; m++; } } off[q * 2] = n ? a / n : 0; off[q * 2 + 1] = m ? b / m : 0; }
    for (let q = 0; q < 5; q++) {
      const gap = i => H[i + 1].x + off[i * 2 + 2] - H[i].x - off[i * 2 + 1] - REST[i], o = this.cloth[q].U.uOpen.value;
      const turn = i => smooth(0.02, 0.12, Math.abs(H[i].yaw)), side = i => Math.max(smooth(2, 9, Math.abs(gap(i))), turn(i), turn(i + 1)), l = q ? side(q - 1) : 0, r = q < 4 ? side(q) : 0;
      o.x += (l - o.x) * k; o.y += (r - o.y) * k; o.z += (Math.max(l, r) - o.z) * k;
    }
  }
  size(w, h, pr) {
    if (w === this.w && h === this.h && pr === this.pr) return;
    this.w = w; this.h = h; this.pr = pr; this.renderer.setPixelRatio(pr); this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.rippleU.uAspect.value = w / h; if (!this.placed) this.ripple.frame.aspect = w / h; this.camera.fov = 2 * Math.atan(this.half / DIST / this.camera.aspect) * 180 / Math.PI; this.camera.updateProjectionMatrix();
    this.px = w * pr / (2 * this.half); this.dirty = true;
  }
  /* a pointer position (0..1 across and down the stage) as a ray in the logo's own axes */
  rayAt(fx, fy) {
    this.pivot.position.y = this.bob; this.pivot.rotation.set(this.pitch, this.yaw, this.roll); this.pivot.updateMatrixWorld(true); this.camera.updateMatrixWorld(true);
    this.ray.setFromCamera(this.tmp.set(fx * 2 - 1, 1 - fy * 2), this.camera); this.inv.copy(this.pivot.matrixWorld).invert();
    const o = this.ray.ray.origin.clone().applyMatrix4(this.inv), d = this.ray.ray.direction.clone().transformDirection(this.inv);
    return { o: [o.x, o.y, o.z], d: [d.x, d.y, d.z] };
  }
  /* one frame of everything that moves by itself: weather, ripple, clothes */
  advance(dt) {
    const w = this.world, ds = Math.min(dt, 0.05), rp = this.ripple;
    this.weather.before(ds); rp.step(ds); w.stageAspect = this.camera.aspect;
    let h = 0, t = 0; const on = rp.alive;
    if (on) { w.ripple(rp, ds); const f = rp.frame, um = (f.u0 + f.u1) / 2, vm = (f.v0 + f.v1) / 2, o = [0, 0, 0]; for (let i = -2; i <= 2; i++) { rp.at(um + i * 0.17 * (f.u1 - f.u0), vm + 0.2 * (f.v1 - f.v0), o); h += o[0] / 5; t += o[0] * i / 10; } }
    this.bob += (h * 150 - this.bob) * Math.min(1, ds * 9); this.roll += (t * 0.3 - this.roll) * Math.min(1, ds * 7);          /* the rail floats on the same wave */
    this.rippleU.uRings.value.forEach((v, i) => v.set(rp.a[i * 4], rp.a[i * 4 + 1], rp.a[i * 4 + 2], rp.a[i * 4 + 3])); this.water.visible = on && !this.noWater;
    w.step(dt); this.weather.after(ds); this.sync();
  }
  get busy() { return this.weather.active || this.ripple.alive || Math.abs(this.bob) > 0.05; }
  /* a scene point as a place on the ripple's screen */
  spot(x, y) { const f = this.ripple.frame; return [f.u0 + (x + SHIFT + this.half) / (2 * this.half) * (f.u1 - f.u0), (f.v0 + f.v1) / 2 + y / (2 * this.half / this.camera.aspect) * (f.v1 - f.v0)]; }
  /* copy the simulation's state into what is drawn */
  sync(all) {
    const w = this.world; w.normals(all); this._open(all);
    this.posTex.needsUpdate = true; this.norTex.needsUpdate = true;
    w.hangers.forEach((h, q) => { const m = this.hangers[q]; const z = h.piece.z0 + 1, f = 1 - z / DIST; m.position.set((h.x + SHIFT) * f - SHIFT, RODY * f, z); m.scale.setScalar(f); m.rotation.set(h.ph, h.yaw, h.th); });
    this.dirty = true;
  }
  dispose() {
    this.gone = true; this.ready = false;
    this.scene.traverse((/** @type {any} */ o) => { if (o.geometry) o.geometry.dispose(); for (const m of [o.material, o.customDepthMaterial]) if (m) { for (const u of Object.values(m.uniforms || {})) if (u && u.value && u.value.isTexture) u.value.dispose(); m.dispose(); } if (o.isInstancedMesh) o.dispose(); });
    for (const p of Object.values(this.paints)) Promise.resolve(p).then(a => { for (const t of a) t.dispose(); }, () => { });
    for (const t of [this.posTex, this.norTex, this.field, this.washTex]) if (t) t.dispose();
    this.key.shadow.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss();
  }
  render() {
    this.pivot.position.y = this.bob; this.pivot.rotation.set(this.pitch, this.yaw, this.roll);
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
    this.dirty = false;
    return this.renderer.info.render;
  }
}
