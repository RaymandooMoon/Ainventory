// Reusable Three.js snow overlay (caps, snowman, particles) with 2D canvas fallback.
// Coordinates are relative to the stage root; the caller owns DOM, theme and marble.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const noise1 = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lerp(hash(i), hash(i + 1), u); };
const fbm = x => noise1(x) * .62 + noise1(x * 2.4 + 11.3) * .26 + noise1(x * 5.2 + 27.1) * .12;

const CAP_DEPTH = [0, 5, 9, 14];
const MAX_CHUNKS = 300;
const MAX_POWDER = 380;
const MAX_FLAKES_WIDE = 120;
const MAX_FLAKES_COMPACT = 40;

// Adult model bounds in scene units, including the hook and both mittens.
const MAN_HEIGHT = 100;
const MAN_WIDTH = 74;
const PANEL_REST = 12;

export function footerPlacement({ top, bottom, right, lastRight }) {
  const height = Math.min(bottom - top - 4, 60);
  const width = height * MAN_WIDTH / MAN_HEIGHT;
  const left = right - width;
  if (height <= 0 || left < lastRight + 12) return null;
  return { left, bottom: bottom - 3, width, height };
}

export function capLimits(top, contentTop, topbar) {
  const rim = topbar && top - 2 < 4;
  const front = Math.min(contentTop - top - 3, rim ? 4 : Infinity);
  const peak = rim ? Math.max(0, front) : topbar ? top - 2 : Infinity;
  return { peak, front, rim };
}

// Normalized alpha columns let both themes reuse their silhouette across resizes.
export function logoPlacement({ left, top, width, height }, outline) {
  const tops = outline?.tops ?? [];
  const first = Math.min(1, ...tops);
  const span = (outline?.bottom ?? 0) - first;
  if (span <= 0) return { x: left, y: top, w: width, front: height * .15, offsets: [0] };

  // Keep the high strokes and hanger. Ignore the long low swash on the left.
  const high = y => y <= first + span * .22;
  const start = tops.findIndex(high), end = tops.findLastIndex(high);
  const front = height * span * .15;
  const offsets = tops.slice(start, end + 1).map(y => Math.min(front, (y - first) * height));
  return {
    x: left + width * start / tops.length, y: top + first * height,
    w: width * offsets.length / tops.length, front, offsets
  };
}

const logoCache = new WeakMap();
function logoOutline(img) {
  if (!img.complete || !img.naturalWidth) return null;
  if (logoCache.has(img)) return logoCache.get(img);
  let outline = null;
  try {
    if (new URL(img.src).origin === location.origin) {
      const c = document.createElement('canvas');
      const w = c.width = 160, h = c.height = Math.round(w * img.naturalHeight / img.naturalWidth);
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const { data } = ctx.getImageData(0, 0, w, h);
      const tops = Array(w).fill(1);
      let bottom = 0;
      for (let i = 0; i < w * h; i++) {
        if (data[i * 4 + 3] < 64) continue;
        const row = Math.floor(i / w);
        if (tops[i % w] === 1) tops[i % w] = row / h;
        bottom = (row + 1) / h;
      }
      outline = { tops, bottom };
    }
  } catch {
    // Image readback may be disabled. Cache the image-box fallback too.
  }
  logoCache.set(img, outline);
  return outline;
}

export function tailDip(offset) {
  return .45 + .55 * smoothstep(0, 13, Math.abs(offset));
}

export function flakeAlpha(x, y, radius, boxes) {
  let distance = 10 + radius;
  for (const box of boxes) {
    const dx = Math.max(box.left - x, x - box.right, 0);
    const dy = Math.max(box.top - y, y - box.bottom, 0);
    if (dx >= distance || dy >= distance) continue;
    distance = Math.min(distance, Math.hypot(dx, dy));
    if (distance <= radius) return 0;
  }
  return smoothstep(0, 10, distance - radius);
}

// --- Pure Gaze & Gesture Maths (shared by 2D and 3D renderers) ---
export const GAZE_SCALE_PX = 220;
export const GAZE_SMOOTH_TIME = 0.18;
export const LOOK_AROUND_DURATION = 2.2;
export const WAVE_DURATION = 1.5;

const GAZE_YAW_MAX = 0.26;
const GAZE_PITCH_MAX = 0.16;
const GAZE_EYE_X_MAX = 1.3;
const GAZE_EYE_Y_MAX = 1.2;
const GAZE_GLINT_X_MAX = 0.5;
const GAZE_GLINT_Y_MAX = 0.45;
const MOUSE_REST_SEC = 5;
const GAZE_POLL_INTERVAL = 0.05;
const MARBLE_REST_SEC = 3;
const MARBLE_REST_PX = 8;
const LOOK_AROUND_MIN = 9;
const LOOK_AROUND_MAX = 16;
const IDLE_WAVE_MIN = 40;
const IDLE_WAVE_MAX = 70;
const WAVE_COOLDOWN = 4;
const POST_HIT_WAVE_DELAY = 0.9;

export function nextSeed(seed) {
  return (Math.imul(seed | 0, 1664525) + 1013904223) >>> 0;
}

export function seedUnit(seed) {
  return (seed >>> 0) / 4294967296;
}

/**
 * Smoothly saturating unit-circle gaze direction from head centre to target.
 * @param {number} dx
 * @param {number} dy
 * @param {number} [scalePx]
 * @param {{ x: number, y: number } | null} [out]
 */
export function gazeDirection(dx, dy, scalePx = GAZE_SCALE_PX, out = null) {
  const res = out || { x: 0, y: 0 };
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(scalePx) || scalePx <= 0) {
    res.x = 0;
    res.y = 0;
    return res;
  }
  const dist = Math.hypot(dx, dy);
  if (dist <= 1e-6) {
    res.x = 0;
    res.y = 0;
    return res;
  }
  const mag = Math.tanh(dist / scalePx);
  res.x = (dx / dist) * mag;
  res.y = (dy / dist) * mag;
  return res;
}

/**
 * Critically damped spring step with exact exponential decay and zero overshoot.
 * @param {number} value
 * @param {number} velocity
 * @param {number} target
 * @param {number} smoothTime
 * @param {number} dt
 * @param {{ value: number, velocity: number } | null} [out]
 */
export function stepDamped(value, velocity, target, smoothTime, dt, out = null) {
  const res = out || { value: 0, velocity: 0 };
  const v = Number.isFinite(value) ? value : 0;
  const vel = Number.isFinite(velocity) ? velocity : 0;
  const tgt = Number.isFinite(target) ? target : 0;
  if (!Number.isFinite(dt) || dt <= 0) {
    res.value = v;
    res.velocity = vel;
    return res;
  }
  if (!Number.isFinite(smoothTime) || smoothTime <= 1e-5) {
    res.value = tgt;
    res.velocity = 0;
    return res;
  }
  const omega = 2 / smoothTime;
  const exp = Math.exp(-omega * dt);
  const diff = v - tgt;
  const temp = (vel + omega * diff) * dt;
  let nextVel = (vel - omega * temp) * exp;
  let nextVal = tgt + (diff + temp) * exp;
  const toTarget = tgt - v;
  const pastTarget = nextVal - tgt;
  if (toTarget * pastTarget > 0 || (toTarget === 0 && pastTarget !== 0)) {
    nextVal = tgt;
    nextVel = 0;
  }
  res.value = nextVal;
  res.velocity = nextVel;
  return res;
}

/**
 * Maps normalized gaze ([-1, 1], +x right, +y down) into head, eye and glint offsets.
 * @param {number} gazeX
 * @param {number} gazeY
 * @param {{ yaw: number, pitch: number, eyeX: number, eyeY: number, glintX: number, glintY: number } | null} [out]
 */
export function gazePose(gazeX, gazeY, out = null) {
  const res = out || { yaw: 0, pitch: 0, eyeX: 0, eyeY: 0, glintX: 0, glintY: 0 };
  const gx = Number.isFinite(gazeX) ? clamp(gazeX, -1, 1) : 0;
  const gy = Number.isFinite(gazeY) ? clamp(gazeY, -1, 1) : 0;
  res.yaw = gx * GAZE_YAW_MAX;
  res.pitch = gy * GAZE_PITCH_MAX;
  res.eyeX = gx * GAZE_EYE_X_MAX;
  res.eyeY = gy * GAZE_EYE_Y_MAX;
  res.glintX = gx * GAZE_GLINT_X_MAX;
  res.glintY = gy * GAZE_GLINT_Y_MAX;
  return res;
}

/**
 * Orthographically projects a face-local point (x right, y down) on a sphere of
 * given radius rotated by yaw (+right) and pitch (+down), matching Three.js XYZ order.
 * @param {number} x
 * @param {number} y
 * @param {number} radius
 * @param {number} yaw
 * @param {number} pitch
 * @param {{ x: number, y: number, z: number, scaleX: number, scaleY: number } | null} [out]
 */
export function projectFacePoint(x, y, radius, yaw, pitch, out = null) {
  const res = out || { x: 0, y: 0, z: 0, scaleX: 1, scaleY: 1 };
  const R = Number.isFinite(radius) && radius > 1e-4 ? radius : 1;
  const yawC = Number.isFinite(yaw) ? clamp(yaw, -1.2, 1.2) : 0;
  const pitchC = Number.isFinite(pitch) ? clamp(pitch, -1.2, 1.2) : 0;
  let px = Number.isFinite(x) ? x : 0;
  let py = Number.isFinite(y) ? y : 0;
  const maxR = R * 0.985;
  const r2 = px * px + py * py;
  if (r2 > maxR * maxR) {
    const k = maxR / Math.sqrt(r2);
    px *= k;
    py *= k;
  }
  const z0 = Math.sqrt(Math.max(0, R * R - px * px - py * py));
  const cy = Math.cos(yawC), sy = Math.sin(yawC);
  const cp = Math.cos(pitchC), sp = Math.sin(pitchC);
  const x1 = px * cy + z0 * sy;
  const z1 = -px * sy + z0 * cy;
  const y2 = py * cp + z1 * sp;
  const z2 = -py * sp + z1 * cp;
  const ax = Math.asin(clamp(px / R, -0.985, 0.985));
  const ay = Math.asin(clamp(py / R, -0.985, 0.985));
  const cosX0 = Math.max(0.2, Math.cos(ax));
  const cosY0 = Math.max(0.2, Math.cos(ay));
  res.x = x1;
  res.y = y2;
  res.z = z2;
  res.scaleX = clamp(Math.cos(clamp(ax + yawC, -1.4, 1.4)) / cosX0, 0.35, 1.15);
  res.scaleY = clamp(Math.cos(clamp(ay + pitchC, -1.4, 1.4)) / cosY0, 0.35, 1.15);
  return res;
}

/**
 * Idle look-around glance: left hold, right hold, return to centre, with slight head tilt.
 * @param {number} elapsed
 * @param {number} [duration]
 * @param {{ gazeX: number, gazeY: number, tilt: number } | null} [out]
 */
export function lookAroundPose(elapsed, duration = LOOK_AROUND_DURATION, out = null) {
  const res = out || { gazeX: 0, gazeY: 0, tilt: 0 };
  if (!Number.isFinite(elapsed) || !Number.isFinite(duration) || duration <= 0 || elapsed <= 0 || elapsed >= duration) {
    res.gazeX = 0;
    res.gazeY = 0;
    res.tilt = 0;
    return res;
  }
  const u = elapsed / duration;
  let gx = 0;
  let gy = 0;
  let tilt = 0;
  if (u < 0.16) {
    const t = smoothstep(0, 0.16, u);
    gx = -0.78 * t;
    gy = -0.06 * t;
    tilt = 0.05 * t;
  } else if (u < 0.39) {
    gx = -0.78;
    gy = -0.06;
    tilt = 0.05;
  } else if (u < 0.57) {
    const t = smoothstep(0.39, 0.57, u);
    gx = lerp(-0.78, 0.78, t);
    gy = lerp(-0.06, -0.04, t);
    tilt = lerp(0.05, -0.05, t);
  } else if (u < 0.8) {
    gx = 0.78;
    gy = -0.04;
    tilt = -0.05;
  } else {
    const t = smoothstep(0.8, 1, u);
    gx = lerp(0.78, 0, t);
    gy = lerp(-0.04, 0, t);
    tilt = lerp(-0.05, 0, t);
  }
  res.gazeX = gx;
  res.gazeY = gy;
  res.tilt = tilt;
  return res;
}

/**
 * Smooth left-arm wave envelope: ease up, 3 swings, ease down.
 * @param {number} elapsed
 * @param {number} [duration]
 */
export function waveEnvelope(elapsed, duration = WAVE_DURATION) {
  if (!Number.isFinite(elapsed) || !Number.isFinite(duration) || duration <= 0 || elapsed <= 0 || elapsed >= duration) {
    return 0;
  }
  const u = elapsed / duration;
  const up = smoothstep(0, 0.22, u);
  const down = 1 - smoothstep(0.78, 1, u);
  const env = up * down;
  const swingPhase = clamp((u - 0.16) / 0.68, 0, 1) * Math.PI * 6;
  return env * (1.18 + 0.28 * Math.sin(swingPhase));
}

const KEEP_CLEAR = [
  '.site-landing-title', '.site-hero-title', '.site-hero-eyebrow', '.site-hero-subtitle', '.site-hero-tech', '.site-hero-inception',
  '.site-bottombar', '.site-hero-motion-strip',
].join(', ');

/**
 * @typedef {'pill' | 'circle' | 'logo' | 'dock'} SnowCapKind
 * @typedef {'light' | 'dark'} SnowTheme
 * @typedef {{ el: HTMLElement, kind: SnowCapKind }} SnowCapElement
 * @typedef {{
 *   onFailure: (reason: string) => void,
 *   canvas: HTMLCanvasElement,
 *   stage: HTMLElement,
 *   dock?: HTMLElement | null,
 *   getCapElements: () => SnowCapElement[],
 *   getDockButtons: () => HTMLElement[],
 *   getGazePoint?: () => ({ x: number, y: number } | null),
 *   manButton?: HTMLButtonElement | null,
 *   reducedMotion?: boolean,
 *   theme?: SnowTheme,
 *   level?: number | string,
 *   showFlakes?: boolean,
 *   onFirstFrame?: () => void
 * }} SnowSceneOptions
 * @typedef {{
 *   prepare3d: (three: typeof import('./snowThree.ts'), context: WebGL2RenderingContext, signal: AbortSignal) => Promise<void>,
 *   swap: () => void,
 *   fallback: () => void,
 *   busy: () => boolean,
 *   hitDock: (idx: number, impactX?: number, speed?: number) => void,
 *   expectHit: (idx: number) => void,
 *   shake: (el: HTMLElement) => void,
 *   setTheme: (theme: SnowTheme) => void,
 *   setLevel: (level: number | string) => void,
 *   setManVisible: (visible: boolean) => void,
 *   setShowFlakes: (show: boolean) => void,
 *   setReducedMotion: (on: boolean) => void,
 *   playIntro: () => void,
 *   showAdult: () => void,
 *   start: () => void,
 *   stop: () => void,
 *   measure: () => void,
 *   dispose: () => void,
 *   info: () => { triangles: number, calls: number },
 *   debug: { man: any, state: any, caps: any[], advance: (sec: number, dt?: number) => void }
 * }} SnowSceneController
 */

/**
 * @param {SnowSceneOptions} options
 * @returns {SnowSceneController | null}
 */
export function createSnowScene({
  onFailure,
  canvas,
  stage,
  dock = null,
  getCapElements,
  getDockButtons,
  getGazePoint = null,
  manButton = null,
  reducedMotion = false,
  theme = 'dark',
  level = 3,
  showFlakes = false,
  onFirstFrame
}) {
  let isReducedMotion = Boolean(reducedMotion);
  let disposed = false;
  let started = false;
  let running = false;
  let rafId = 0;
  let last = 0;
  let firstFrameFired = false;
  let snowmanShown = false;
  let firstAdultWaved = false;
  let wantsDock = true;
  let manOpacity = 1;
  let atDock = true;
  let dockAnchor = null;
  let footCap = null;
  let footerAnchor = null;
  let reactionTimer = 0;
  let expectTimer = 0;
  let expectingHighFive = false;
  let capsMoving = true;
  let hasActiveParticles = false;
  let shadowDirty = true;
  let nextCapIdx = 0;

  // Cached stage viewport offset (updated only by measureLayout / init).
  let stageLeft = 0;
  let stageTop = 0;

  // Living gaze & gesture state (zero allocations per frame).
  let rngSeed = 0x51a7c3d1;
  const randomRange = (min, max) => {
    rngSeed = nextSeed(rngSeed);
    return lerp(min, max, seedUnit(rngSeed));
  };
  let mouseSeen = false;
  let mouseInside = false;
  let mouseClientX = 0;
  let mouseClientY = 0;
  let mouseIdleTime = 0;
  let gazePollCooldown = 0;
  let marbleHasPoint = false;
  let marbleClientX = 0;
  let marbleClientY = 0;
  let marbleRestX = 0;
  let marbleRestY = 0;
  let marbleRestTime = 0;
  let targetGazeX = 0;
  let targetGazeY = 0;
  let targetHeadTilt = 0;
  let lookAroundTimer = 0;
  let nextLookAroundIn = randomRange(LOOK_AROUND_MIN, LOOK_AROUND_MAX);
  let nextIdleWaveIn = randomRange(IDLE_WAVE_MIN, IDLE_WAVE_MAX);
  let waveCooldown = 0;
  let waveSource = '';
  let postHitWaveArmed = false;
  let postHitWaveTimer = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let wakeTimer = null;

  const tmpGaze = { x: 0, y: 0 };
  const tmpDamp = { value: 0, velocity: 0 };
  const tmpLook = { gazeX: 0, gazeY: 0, tilt: 0 };
  const tmpPose = { yaw: 0, pitch: 0, eyeX: 0, eyeY: 0, glintX: 0, glintY: 0 };

  const parseLevel = lv => {
    const map = { stop: 0, light: 1, medium: 2, strong: 3 };
    const n = typeof lv === 'string' ? (map[lv.toLowerCase()] ?? +lv) : +lv;
    return clamp(Math.round(n) || 0, 0, 3);
  };

  // --- Scene State ---
  const state = {
    level: parseLevel(level),
    theme: theme === 'light' ? 'light' : 'dark',
    showFlakes: Boolean(showFlakes),
    W: 0, H: 0, dockRect: { x: 0, y: 0, w: 0, h: 0 },
    el: 0,
    intro: { active: false, t: 0, dur: 4.35 }
  };

  const getDpr = (w = state.W) => Math.min(devicePixelRatio || 1, (w || innerWidth) < 520 ? 1.75 : 2);
  const maxFlakes = () => (state.W < 620 ? MAX_FLAKES_COMPACT : MAX_FLAKES_WIDE);

  // --- Snow Caps Data ---
  const caps = [];
  const keepClear = [];

  // Share the sprite and its CSS-pixel footprint across the renderer fade.
  const flakeSprite = document.createElement('canvas');
  flakeSprite.width = flakeSprite.height = 32;
  function paintFlake() {
    const ctx = flakeSprite.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 32, 32);
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    const light = state.theme === 'light';
    // Light mode: a solid white flake whose edge melts into one faint warm shade, never a ring.
    g.addColorStop(0, '#fff');
    g.addColorStop(light ? .62 : .72, '#fff');
    g.addColorStop(light ? .82 : .86, light ? 'rgba(214,209,202,.34)' : 'rgba(255,255,255,.5)');
    g.addColorStop(1, light ? 'rgba(200,194,186,0)' : 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
  }
  paintFlake();

  const spriteScale = () => state.theme === 'light' ? 2.2 : 1;
  const flakePaint = { x: 0, y: 0, diameter: 0, alpha: 0 };
  function flakeStyle(f) {
    const x = f.x * state.W, y = f.y * state.H;
    const diameter = (state.W < 620 ? 1.5 : 2) * (1 + f.sz) * spriteScale();
    flakePaint.x = x;
    flakePaint.y = y;
    flakePaint.diameter = diameter;
    flakePaint.alpha = flakeAlpha(x, y, diameter / 2, keepClear);
    return flakePaint;
  }

  // Cosine spacing gives the rounded tips extra samples without increasing
  // the burst particle count or flattening the arc of the underlying pill.
  function capProfile({ w, h, r, kind, front, offsets = null }, fraction) {
    const u = .5 - .5 * Math.cos(Math.PI * fraction);
    const radius = kind === 'logo' ? 0 : Math.min(r, h / 2, w / 2);
    const inset = radius * .24;
    const dx = inset + u * (w - 2 * inset);
    const side = Math.min(dx, w - dx);
    const t = clamp((side - inset) / Math.max(4, radius * .68), 0, 1);
    const edge = Math.sqrt(t * (2 - t));
    let dropY = radius - Math.sqrt(Math.max(0, radius ** 2 - Math.max(0, radius - side) ** 2));
    if (offsets) {
      const j = Math.round(u * (offsets.length - 1));
      // Smooth isolated corners and gaps between strokes.
      const at = d => offsets[clamp(j + d, 0, offsets.length - 1)];
      dropY = (at(-2) + 2 * at(-1) + 3 * at(0) + 2 * at(1) + at(2)) / 9;
    }
    // Roll the underside up to meet the crown halfway around each tip.
    const tip = 1 - Math.sqrt(1 - clamp(1 - (side - inset) / 5, 0, 1) ** 2);
    return { dx, dropY: Math.min(dropY, front), edge, tip };
  }

  function capSection(cap, i) {
    const { front, rim, peak } = cap.rect;
    const { dx, dropY, edge, tip } = cap.profile[i];
    const height = Math.min(peak, cap.h[i]);
    const logo = cap.kind === 'logo';
    const lip = logo ? 1 + 2 * noise1(dx / 4 + cap.seed) : 1 + height * (.22 + .3 * noise1(dx / 17 + cap.seed));
    const base = rim ? front : dropY;
    const roll = tip * Math.min(4, .32 * cap.h[cap.segs / 2], Math.max(0, peak - height));
    const top = base - height - roll - (logo ? .65 * base * edge * Math.min(1, height / 3) : 0);
    const bottom = Math.min(front, base + lip * edge * Math.min(1, height)) - roll;
    return { dx, top, bottom };
  }

  function sampleCap(cap) {
    cap.height = Math.max(...cap.h);
    cap.sections = cap.profile.map((_, i) => capSection(cap, i));
    cap.dirty = false;
  }

  function capTargetHeight(cap, i) {
    if (state.level === 0) return 0;
    const { dx, edge } = cap.profile[i];
    const { rim, peak, tail, w } = cap.rect;
    const u = dx / w;
    const scale = cap.kind === 'logo' ? .38 + .32 * Math.sin(Math.PI * u)
      : cap.kind === 'circle' ? .76 : cap.kind === 'dock' ? 1 : .84;
    const compact = state.W < 620 && cap.kind !== 'dock';
    const base = CAP_DEPTH[state.level] * scale * (compact ? .65 : 1);
    const organic = .72 + .56 * fbm(dx / 23 + cap.seed);
    const dip = tail == null ? 1 : tailDip(dx - tail);
    return (rim ? peak : Math.min(peak, base * organic)) * edge * dip;
  }

  // --- Particles: Irregular Chunks + Fine Powder + Falling Flakes ---
  const chunks = Array.from({ length: MAX_CHUNKS }, () => ({
    a: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, sx: 1, sy: 1, sz: 1, rx: 0, ry: 0, rz: 0, vr: 0, landed: 0
  }));
  const powder = Array.from({ length: MAX_POWDER }, () => ({
    a: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, size: 3
  }));
  const flakes = Array.from({ length: MAX_FLAKES_WIDE }, () => ({
    x: Math.random(), y: Math.random(), s: 24 + Math.random() * 44,
    w: Math.random() * 6.28, amp: 10 + Math.random() * 18, sz: Math.random()
  }));
  let chunkIdx = 0, powderIdx = 0;

  function spawnBurst(x, y, vx, vy, countChunks, countPowder, spreadX = 14) {
    if (isReducedMotion) return;
    if (countChunks > 0 || countPowder > 0) hasActiveParticles = true;
    for (let n = 0; n < countChunks; n++) {
      const p = chunks[chunkIdx++ % MAX_CHUNKS];
      p.a = .9 + Math.random() * .45;
      p.x = x + (Math.random() - .5) * spreadX;
      p.y = y + Math.random() * 4;
      p.z = (Math.random() - .3) * 18;
      p.vx = vx + (Math.random() - .5) * 145;
      p.vy = vy + 65 + Math.random() * 175;
      p.vz = (Math.random() - .3) * 70;
      const base = 1.6 + Math.random() ** 1.7 * 3.8;
      p.sx = base * (.7 + Math.random() * .85);
      p.sy = base * (.45 + Math.random() * .65);
      p.sz = base * (.65 + Math.random() * .75);
      p.rx = Math.random() * 6.28; p.ry = Math.random() * 6.28; p.rz = Math.random() * 6.28;
      p.vr = (Math.random() - .5) * 11;
      p.landed = 0;
    }
    for (let n = 0; n < countPowder; n++) {
      const q = powder[powderIdx++ % MAX_POWDER];
      q.a = .7 + Math.random() * .5;
      q.x = x + (Math.random() - .5) * (spreadX + 8);
      q.y = y + Math.random() * 5;
      q.z = (Math.random() - .3) * 20;
      q.vx = vx * .65 + (Math.random() - .5) * 130;
      q.vy = vy * .55 + 30 + Math.random() * 110;
      q.size = 2.0 + Math.random() * 3.6;
    }
  }

  function shakeCap(cap, impactX = null) {
    const { x, y, w } = cap.rect;
    const cx = impactX ?? (x + w * .5);
    for (let i = 0; i <= cap.segs; i++) {
      const { dx } = cap.profile[i];
      const u = dx / w;
      const px = x + dx;
      const oldH = cap.h[i];
      if (oldH > .35) {
        const dist = (px - cx) / Math.max(24, w * .5);
        const keep = impactX === null ? .06 : clamp(Math.abs(dist) * .18, 0, .22);
        const lost = oldH * (1 - keep);
        cap.h[i] = oldH * keep;
        cap.cool[i] = 1.1 + Math.random() * .9;
        if (lost > .7 && i % 2 === 0 && !isReducedMotion) {
          const dir = impactX === null ? (u - .5) * 2 : Math.sign(px - cx || (Math.random() - .5));
          const speed = impactX === null ? 65 : 150 * (1.25 - clamp(Math.abs(dist) * .55, 0, .85));
          spawnBurst(px, -y + 2, dir * speed, impactX === null ? 55 : 95, Math.min(3, Math.ceil(lost / 2.2)), Math.min(4, Math.ceil(lost / 1.4)), 8);
        }
      } else {
        cap.cool[i] = .9;
      }
    }
    cap.dirty = true;
    capsMoving = true;
  }

  // --- Snowman Simulation ---
  const man = {
    growth: 0, targetGrowth: 0,
    x: 0, y: 0, scale: 1,
    angle: 0, angVel: 0,
    scarfAngle: 0, scarfVel: 0,
    nodAngle: 0, nodVel: 0, lookY: 0, targetLookY: 0,
    armLift: 0, armLiftVel: 0,
    waveTimer: 0, waveDuration: WAVE_DURATION, waveAngle: 0,
    recoilX: 0, recoilVel: 0, squash: 0, squashVel: 0,
    gazeX: 0, gazeY: 0,
    gazeVelX: 0, gazeVelY: 0,
    headYaw: 0, headPitch: 0, headRoll: 0, blink: 1, leftLift: 0, rightLift: 0,
    headTilt: 0, headTiltVel: 0,
    eyeX: 0, eyeY: 0,
    glintX: 0, glintY: 0
  };

  function snowmanAnchor() {
    const btns = getDockButtons ? getDockButtons() : [];
    const b3 = btns[3];
    footCap = b3 ? caps.find(c => c.el === b3) : null;
    let r = footCap?.rect;
    if ((!r || !r.w) && b3 && b3.isConnected) {
      const sr = stage.getBoundingClientRect();
      const br = b3.getBoundingClientRect();
      if (br.width > 0 && br.height > 0) r = { x: br.left - sr.left, y: br.top - sr.top, w: br.width, h: br.height };
    }
    if (!r || !r.w) return { x: state.W * .82, y: -state.H + 60, scale: 1 };
    const compact = state.W < 520;
    const scale = compact ? .98 : 1.6;
    const x = r.x + r.w * (compact ? .55 : .72);
    const y = -r.y + 1;
    return { x, y, scale };
  }

  // The actual 04 cap occludes the feet. Track its moving edge as snow
  // shakes off and regrows, without adding a second surface or outline.
  const feetContact = { y: 0, width: 0, height: 0 };
  function contact(g, k) {
    const radius = lerp(17.8, 25.8, smoothstep(1, 3, g));
    if (!atDock || !footCap) {
      feetContact.y = 0;
      feetContact.width = radius * 1.65;
      feetContact.height = 6;
      return feetContact;
    }
    const x = man.x + man.recoilX - footCap.rect.x;
    let i = 0;
    while (i < footCap.segs && footCap.profile[i].dx < x) i++;
    const y = -(footCap.rect.y + man.y + footCap.sections[i].top) / k;
    feetContact.y = clamp(y, 0, 16);
    feetContact.width = radius * 2.24;
    feetContact.height = 10;
    return feetContact;
  }

  function measureFooter(sr) {
    const tray = stage.querySelector?.('.site-bottombar-tray');
    const bar = tray?.querySelector('.site-bottombar');
    if (!bar) return null;
    const rect = tray.getBoundingClientRect();
    const style = getComputedStyle(tray);
    if (!rect.width || !rect.height || style.visibility !== 'visible' || +style.opacity === 0) return null;
    let lastRight = rect.left + parseFloat(style.paddingLeft);
    for (const el of bar.querySelectorAll('.site-bottombar-rights, a, button')) {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'visible' && +cs.opacity > 0) lastRight = Math.max(lastRight, box.right);
    }
    const pose = footerPlacement({
      top: rect.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop),
      bottom: rect.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom),
      right: rect.right - parseFloat(style.paddingRight),
      lastRight,
    });
    const dockBottom = sr.top + state.dockRect.y + state.dockRect.h;
    if (!pose || pose.bottom > sr.bottom || pose.bottom - pose.height < dockBottom) return null;
    return { x: pose.left + pose.width / 2 - sr.left, y: sr.top - pose.bottom, scale: pose.height / MAN_HEIGHT };
  }

  function renderedGrowth() {
    if (atDock) return man.growth;
    return footerAnchor && snowmanShown && state.level ? 3 : 0;
  }

  function placeMan() {
    const anchor = atDock ? dockAnchor : footerAnchor;
    if (anchor) Object.assign(man, anchor);
    shadowDirty = true;
  }

  function finishMove() {
    atDock = wantsDock;
    manOpacity = 1;
    placeMan();
    updateManButton();
  }

  const manBtnCache = { hidden: null, left: NaN, top: NaN, width: NaN, height: NaN };

  function updateManButton() {
    if (!manButton) return;
    const hidden = !wantsDock || !atDock || !(man.growth > .3);
    if (manBtnCache.hidden !== hidden) {
      manBtnCache.hidden = hidden;
      manButton.hidden = hidden;
    }
    if (!hidden) {
      const bw = 56 * man.scale, bh = lerp(62, 98, smoothstep(1, 3, man.growth)) * man.scale;
      const left = Math.round(man.x - bw * .5);
      const top = Math.round(-man.y - bh);
      const width = Math.round(bw);
      const height = Math.round(bh);
      if (manBtnCache.left !== left) { manBtnCache.left = left; manButton.style.left = `${left}px`; }
      if (manBtnCache.top !== top) { manBtnCache.top = top; manButton.style.top = `${top}px`; }
      if (manBtnCache.width !== width) { manBtnCache.width = width; manButton.style.width = `${width}px`; }
      if (manBtnCache.height !== height) { manBtnCache.height = height; manButton.style.height = `${height}px`; }
    }
  }

  function cancelGestures() {
    if (lookAroundTimer > 0) {
      lookAroundTimer = 0;
      nextLookAroundIn = randomRange(LOOK_AROUND_MIN, LOOK_AROUND_MAX);
    }
    man.waveTimer = 0;
    man.waveAngle = 0;
    man.leftLift = man.armLift;
    man.headRoll -= man.headTilt;
    man.headTilt = man.headTiltVel = 0;
    waveSource = '';
    postHitWaveTimer = 0;
  }

  function startWave(duration = WAVE_DURATION, source = 'click', applyCooldown = true) {
    if (disposed || isReducedMotion || renderedGrowth() < 2.5) return false;
    if (lookAroundTimer > 0) {
      lookAroundTimer = 0;
      nextLookAroundIn = randomRange(LOOK_AROUND_MIN, LOOK_AROUND_MAX);
    }
    man.waveDuration = duration;
    man.waveTimer = duration;
    man.waveAngle = 0;
    man.leftLift = man.armLift;
    man.headRoll -= man.headTilt;
    man.headTilt = man.headTiltVel = 0;
    waveSource = source;
    if (applyCooldown) waveCooldown = WAVE_COOLDOWN;
    resumeLoop();
    return true;
  }

  function hitSnowman(contactSpeed, contactHeightRatio = .65, fromLeft = true) {
    if (isReducedMotion || man.growth < .25) return;
    cancelGestures();
    const dir = fromLeft ? 1 : -1;
    const g = man.growth;
    if (g < 1.5) {
      // Baby: wide roly-poly pendulum rock around base
      const impulse = dir * clamp(contactSpeed * .0135, 3.8, 7.6) * (.75 + .4 * contactHeightRatio);
      man.angVel = clamp(man.angVel - impulse, -10.5, 10.5);
      man.squashVel += 3.2;
    } else if (g < 2.5) {
      // Child: smaller rock + scarf lag
      const impulse = dir * clamp(contactSpeed * .0075, 2.1, 4.4);
      man.angVel = clamp(man.angVel - impulse, -7.2, 7.2);
      man.scarfVel += impulse * 1.15;
      man.squashVel += 2.0;
    } else {
      // Adult: high-five recoil + scarf lag
      const impulse = dir * clamp(contactSpeed * .0042, 1.1, 2.6);
      man.angVel = clamp(man.angVel - impulse, -4.5, 4.5);
      man.recoilVel += dir * 32;
      man.scarfVel += impulse * 1.5;
      man.armLiftVel += 4.5;
      man.squashVel += 1.2;
    }
  }

  function nodSnowman(targetX) {
    if (isReducedMotion || man.growth < .35) return;
    man.nodVel += 4.2;
    man.targetLookY = targetX < man.x ? -.28 : .22;
  }

  // --- External Marble / Button Triggers ---
  function expectHit(idx) {
    if (disposed || isReducedMotion || !started || document.hidden || !wantsDock || !atDock) return;
    resumeLoop();
    cancelGestures();
    expectTimer = 1.4;
    expectingHighFive = idx === 3 && man.growth >= 2.5;
    if (idx === 3) return;
    postHitWaveArmed = false;
    const btns = getDockButtons ? getDockButtons() : [];
    const btn = btns[idx];
    if (!btn) return;
    const cap = caps.find(c => c.el === btn);
    let tx;
    if (cap && cap.rect.w > 0) {
      tx = cap.rect.x + cap.rect.w * .5;
    } else if (btn.isConnected) {
      const sr = stage.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      tx = br.left - sr.left + br.width * .5;
    } else {
      return;
    }
    nodSnowman(tx);
  }

  function hitDock(idx, impactX, speed = 600) {
    if (disposed || isReducedMotion || !started || document.hidden) return;
    resumeLoop();
    expectTimer = 0;
    const btns = getDockButtons ? getDockButtons() : [];
    const btn = btns[idx];
    const cap = btn ? caps.find(c => c.el === btn) : null;
    if (cap) shakeCap(cap, impactX ?? null);
    if (idx === 3 && wantsDock && atDock && man.growth >= .4) {
      const shouldQueueWave = postHitWaveArmed && man.growth >= 2.5;
      postHitWaveArmed = false;
      reactionTimer = .6;
      const highFive = man.growth >= 2.5;
      const fromLeft = impactX == null ? true : impactX <= man.x;
      hitSnowman(speed, highFive ? .9 : .65, fromLeft);
      if (shouldQueueWave) postHitWaveTimer = POST_HIT_WAVE_DELAY;
      const cx = highFive ? man.x - 36.4 * man.scale : man.x - (man.growth < 1.5 ? 25 : 27) * man.scale;
      const cy = highFive ? man.y + 53.5 * man.scale : man.y + (man.growth < 1.5 ? 35 : 46) * man.scale;
      spawnBurst(cx, cy, highFive ? -95 : -45, 75, 10, 14, 10);
    }
  }

  function shake(el) {
    if (disposed || isReducedMotion || !started || document.hidden || !el) return;
    resumeLoop();
    const cap = caps.find(c => c.el === el);
    if (!cap) return;
    shakeCap(cap);
  }

  // --- Controls ---
  function setLevel(lv) {
    if (disposed) return;
    state.level = parseLevel(lv);
    measureLayout();
    state.intro.active = false;
    capsMoving = true;
    resumeLoop();
    if (snowmanShown) {
      man.targetGrowth = state.level;
      if (isReducedMotion || !wantsDock) man.growth = state.level;
    }
    if (isReducedMotion) {
      for (const c of caps) {
        c.cool.fill(0);
        for (let i = 0; i <= c.segs; i++) c.h[i] = capTargetHeight(c, i);
        c.dirty = true;
      }
      capsMoving = false;
      updateManButton();
      shadowDirty = true;
      drawFrame();
    }
  }

  function setTheme(th) {
    if (disposed) return;
    resumeLoop();
    state.theme = th === 'light' ? 'light' : 'dark';
    paintFlake();
    rendererApi?.applyTheme?.();
    if (isReducedMotion) { shadowDirty = true; drawFrame(); }
  }

  function resetPose() {
    expectTimer = 0;
    reactionTimer = 0;
    postHitWaveArmed = false;
    postHitWaveTimer = 0;
    lookAroundTimer = 0;
    waveSource = '';
    targetGazeX = 0;
    targetGazeY = 0;
    targetHeadTilt = 0;
    man.angle = 0; man.angVel = 0;
    man.scarfAngle = 0; man.scarfVel = 0;
    man.nodAngle = 0; man.nodVel = 0;
    man.lookY = 0; man.targetLookY = 0;
    man.armLift = 0; man.armLiftVel = 0;
    man.waveTimer = 0; man.waveDuration = WAVE_DURATION; man.waveAngle = 0;
    man.recoilX = 0; man.recoilVel = 0;
    man.squash = 0; man.squashVel = 0;
    man.gazeX = 0; man.gazeY = 0;
    man.gazeVelX = 0; man.gazeVelY = 0;
    man.headRoll = 0; man.blink = 1; man.leftLift = 0; man.rightLift = 0;
    man.headYaw = 0; man.headPitch = 0;
    man.headTilt = 0; man.headTiltVel = 0;
    man.eyeX = 0; man.eyeY = 0;
    man.glintX = 0; man.glintY = 0;
  }

  function setManVisible(visible) {
    if (disposed || wantsDock === visible) return;
    wantsDock = visible;
    reactionTimer = 0;
    if (!visible) {
      resetPose();
      if (state.intro.active) showAdult();
      if (snowmanShown) man.growth = man.targetGrowth = state.level;
    }
    if (isReducedMotion || !started) finishMove();
    else updateManButton();
    if (isReducedMotion) drawFrame();
    else resumeLoop();
  }

  function setShowFlakes(show) {
    if (disposed) return;
    resumeLoop();
    state.showFlakes = Boolean(show);
  }

  function setReducedMotion(on) {
    if (disposed) return;
    const next = Boolean(on);
    if (next === isReducedMotion) return;
    isReducedMotion = next;
    if (isReducedMotion) {
      waveCooldown = 0;
      pauseLoop(false);
      finishMove();
      mouseInside = false;
      marbleHasPoint = false;
      state.intro.active = false;
      state.intro.t = 0;
      resetPose();
      for (const p of chunks) { p.a = 0; p.landed = 0; }
      for (const q of powder) q.a = 0;
      hasActiveParticles = false;
      if (snowmanShown) man.growth = man.targetGrowth = state.level;
      for (const c of caps) {
        c.cool.fill(0);
        for (let i = 0; i <= c.segs; i++) c.h[i] = capTargetHeight(c, i);
        c.dirty = true;
      }
      capsMoving = false;
      updateManButton();
      shadowDirty = true;
      drawFrame();
    } else if (started) {
      gazePollCooldown = 0;
      nextLookAroundIn = randomRange(LOOK_AROUND_MIN, LOOK_AROUND_MAX);
      nextIdleWaveIn = randomRange(IDLE_WAVE_MIN, IDLE_WAVE_MAX);
      resumeLoop();
    }
  }

  function showAdult() {
    if (disposed) return;
    resumeLoop();
    snowmanShown = true;
    state.intro.active = false;
    man.growth = man.targetGrowth = state.level;
    for (const c of caps) {
      c.cool.fill(0);
      for (let i = 0; i <= c.segs; i++) c.h[i] = capTargetHeight(c, i);
      c.dirty = true;
    }
    capsMoving = !isReducedMotion;
    if (!firstAdultWaved && !isReducedMotion && renderedGrowth() >= 2.5) {
      firstAdultWaved = true;
      startWave(WAVE_DURATION, 'first', false);
    }
    updateManButton();
    shadowDirty = true;
    if (isReducedMotion) drawFrame();
  }

  function playIntro() {
    if (disposed) return;
    resumeLoop();
    snowmanShown = true;
    if (isReducedMotion) { showAdult(); return; }
    if (state.level === 0) {
      state.intro.active = false;
      state.intro.t = 0;
      man.targetGrowth = 0;
      capsMoving = true;
      shadowDirty = true;
      return;
    }
    firstAdultWaved = state.level === 3;
    state.intro.active = true;
    state.intro.t = 0;
    man.growth = .05;
    man.targetGrowth = .1;
    man.waveTimer = 0;
    man.waveAngle = 0;
    capsMoving = true;
    shadowDirty = true;
  }

  // --- Layout Measurement (Dynamic React Caps) ---
  function measureLayout() {
    if (disposed) return;
    try {
      updateLayout();
    } catch {
      onFailure('layout error');
    }
  }

  function protectBubble(cap, bubble, sr) {
    const r = bubble.getBoundingClientRect();
    const arrow = parseFloat(getComputedStyle(bubble, '::after').left);
    cap.rect.tail = r.left - sr.left - cap.rect.x + arrow;
    let peak = 0;
    for (let i = 0; i <= cap.segs; i++) {
      peak = Math.max(peak, capTargetHeight(cap, i));
    }
    // Six pixels of arrow, two pixels of clearance, plus the containing border.
    const border = parseFloat(getComputedStyle(cap.el).borderTopWidth);
    stage.style.setProperty('--snow-gap', (peak + 8 + border) + 'px');
    stage.style.setProperty('--snow-entry', '0px');
    const box = bubble.getBoundingClientRect();
    const left = box.left - sr.left - 1, right = box.right - sr.left + 1;
    const top = box.top - sr.top - 1, bottom = box.bottom - sr.top + 7;
    keepClear.push({ left, right, top, bottom });
    clipBox(left, top, right, bottom);
  }

  function clipBox(left, top, right, bottom) {
    // Cut the same hole in both canvases, including during the GPU crossfade.
    const point = (x, y) => x + 'px ' + y + 'px';
    const start = point(left, top);
    const hole = [start, point(right, top), point(right, bottom), point(left, bottom), start];
    stage.style.setProperty('--snow-clip', 'polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ' + hole.join(', ') + ')');
  }

  // The HUD and live app mount asynchronously. Cover the full travel of
  // siteFadeUp so a burst cannot cross the panel during its entrance.
  function clipPanel() {
    if (disposed || state.showFlakes) return;
    stage.style.removeProperty?.('--snow-clip');
    const sr = stage.getBoundingClientRect();
    const panel = stage.querySelector?.('.site-hud-panel, .site-live-app-stage[data-hidden="false"] .site-live-app-phone');
    if (panel !== observedPanel) {
      panelObserver?.disconnect();
      observedPanel = panel;
      if (panel) panelObserver?.observe(panel);
    }
    if (!panel) return;
    const r = panel.getBoundingClientRect();
    if (!r.width || !r.height) return;
    // The lowest strip of a panel is empty: let the dock's snow rest against it
    // instead of being cut flat at the edge.
    clipBox(r.left - sr.left - 1, r.top - sr.top - 13, r.right - sr.left + 1, r.bottom - sr.top - PANEL_REST);
  }

  function resetBubble() {
    for (const key of ['--snow-gap', '--snow-entry', '--snow-clip']) stage.style.removeProperty?.(key);
  }

  function updateLayout() {
    capsMoving = false;
    const sr = stage.getBoundingClientRect();
    stageLeft = sr.left; stageTop = sr.top;
    state.W = sr.width; state.H = sr.height;
    if (dock) {
      const dr = dock.getBoundingClientRect();
      state.dockRect = { x: dr.left - sr.left, y: dr.top - sr.top, w: dr.width, h: dr.height };
    }

    const raw = getCapElements ? (getCapElements() || []) : [];
    const byEl = new Map();
    for (const cap of caps) byEl.set(cap.el, cap);
    const seen = new Set();
    const nextCaps = [];
    keepClear.length = 0;
    // siteRise and siteFadeUp only translate vertically. Measure the final
    // positions even when fonts or the renderer finish during the entrance.
    const home = stage.querySelector?.('.site-view--home');
    const transform = home && getComputedStyle(home).transform;
    const slide = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0;
    const record = (r, dy = 0) => {
      if (!r.width || !r.height) return Infinity;
      keepClear.push({ left: r.left - sr.left, right: r.right - sr.left,
        top: r.top - sr.top - dy, bottom: r.bottom - sr.top - dy });
      return r.top - sr.top - dy;
    };
    for (const el of stage.querySelectorAll?.(KEEP_CLEAR) ?? []) record(el.getBoundingClientRect(), home?.contains(el) ? slide : 0);
    const bubble = stage.querySelector?.('.site-dock-pill-bubble');
    if (!bubble || !state.level) resetBubble();
    if (!state.showFlakes) clipPanel();

    for (const item of raw) {
      if (!item || !item.el || seen.has(item.el) || !item.el.isConnected) continue;
      const el = item.el, kind = item.kind;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || el.hidden) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) continue;

      seen.add(el);
      const rad = parseFloat(cs.borderTopLeftRadius) || 0;
      const dy = home?.contains(el) ? slide : 0;
      let contentTop = Infinity;
      for (const child of el.childNodes ?? []) {
        if (child === bubble) continue;
        if (child instanceof Element) {
          // A press ripple or glow is not a label.
          if (!child.textContent.trim() && !child.matches('svg, img') && !child.querySelector('svg, img')) continue;
          contentTop = Math.min(contentTop, record(child.getBoundingClientRect(), dy));
        } else if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) {
          const range = document.createRange();
          range.selectNodeContents(child);
          contentTop = Math.min(contentTop, record(range.getBoundingClientRect(), dy));
        }
      }
      const y = r.top - sr.top - dy;
      const limits = capLimits(y, contentTop, Boolean(el.closest?.('.site-topbar')));
      const rect = { x: r.left - sr.left, y, w: r.width, h: r.height, r: rad, kind, ...limits };
      if (kind === 'logo') {
        // Keep the button as the shake target, but anchor snow to the active mark.
        const img = el.querySelector('.site-logo-img.is-visible');
        if (!img) continue;
        const box = img.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        const logo = logoPlacement(box, logoOutline(img));
        Object.assign(rect, logo, { x: logo.x - sr.left, y: logo.y - sr.top,
          peak: Math.max(0, logo.y - sr.top - 2), rim: false });
      }
      let cap = byEl.get(el);
      if (cap && cap.kind === kind) {
        cap.rect = rect;
        cap.dirty = true;
        byEl.delete(el);
      } else {
        const idx = nextCapIdx++;
        const segs = kind === 'logo' ? 60 : kind === 'circle' ? 24 : 44;
        cap = {
          el, idx, kind, segs, rect,
          h: new Float32Array(segs + 1),
          cool: new Float32Array(segs + 1),
          seed: idx * 7.31 + 1.7,
          dirty: true, mesh: null
        };
        rendererApi?.createCapMesh?.(cap);
      }
      cap.profile = Array.from({ length: cap.segs + 1 }, (_, i) => capProfile(rect, i / cap.segs));
      if (state.level && bubble?.parentElement === el) protectBubble(cap, bubble, sr);
      for (let i = 0; i <= cap.segs; i++) {
        const target = capTargetHeight(cap, i);
        cap.h[i] = isReducedMotion ? target : Math.min(target, cap.h[i]);
        if (cap.cool[i] > 0 || target - cap.h[i] > .02) capsMoving = true;
      }
      nextCaps.push(cap);
    }

    for (const oldCap of byEl.values()) rendererApi?.disposeCapMesh?.(oldCap);
    caps.length = 0;
    caps.push(...nextCaps);

    dockAnchor = snowmanAnchor();
    footerAnchor = measureFooter(sr);
    placeMan();
    updateManButton();
    if (state.W > 0 && state.H > 0) {
      rendererApi?.resize?.(state.W, state.H);
      fading?.resize(state.W, state.H);
    }
    if (firstFrameFired && (isReducedMotion || !state.showFlakes)) drawFrame();
    if (firstFrameFired && !state.showFlakes && isIdle() && !mouseInside && !marbleHasPoint) pauseLoop(true);
    else resumeLoop();
  }

  // =========================================================================
  // RENDERER 1: THREE.JS WEBGL (ONE CANVAS OVERLAY)
  // =========================================================================
  function initWebGL(THREE, targetCanvas, context) {
    let renderer = null;
    let scene = null;
    let warmup = null;
    let key = null;
    let bumpTex = null;
    let blobTex = null;
    let labelTex = null;
    let snowMat = null;
    let capMat = null;
    let manSnow = null;
    let goldMat = null;
    let eyeMat = null;
    let glintMat = null;
    let blushMat = null;
    let flkMat = null;
    const knitMats = [];

    function disposeWebGL() {
      const geos = new Set(), mats = new Set(), texs = new Set();
      const freeGeo = g => { if (g && !geos.has(g)) { geos.add(g); g.dispose(); } };
      const freeTex = t => { if (t && !texs.has(t)) { texs.add(t); t.dispose(); } };
      const freeMat = m => {
        if (!m || mats.has(m)) return;
        mats.add(m);
        for (const k of ['map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'envMap']) {
          if (m[k]) freeTex(m[k]);
        }
        m.dispose();
      };
      warmup?.dispose();
      freeTex(scene?.environment);
      if (scene) {
        scene.traverse(obj => {
          if (obj.geometry) freeGeo(obj.geometry);
          if (Array.isArray(obj.material)) obj.material.forEach(freeMat);
          else if (obj.material) freeMat(obj.material);
        });
      }
      for (const m of [snowMat, capMat, manSnow, goldMat, eyeMat, glintMat, blushMat, flkMat, ...knitMats]) freeMat(m);
      for (const t of [bumpTex, blobTex, labelTex]) freeTex(t);
      if (scene) scene.environment = null;
      if (key?.shadow?.map) { key.shadow.map.dispose(); key.shadow.map = null; }
      if (key?.shadow?.mapPass) { key.shadow.mapPass.dispose(); key.shadow.mapPass = null; }
      if (scene) scene.clear();
      if (renderer) {
        renderer.dispose();
        renderer = null;
      }
    }

    try {
    renderer = new THREE.WebGLRenderer({ canvas: targetCanvas, context, alpha: true, antialias: true });
    renderer.debug.onShaderError = () => { throw new Error('shader link failed'); };
    renderer.setPixelRatio(getDpr(state.W || innerWidth));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;

    scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -500, 500);

    // A prefiltered cube avoids PMREMGenerator's synchronous private passes.
    scene.environment = THREE.createLightweightStudioCubeEnvMap();

    const hemi = new THREE.HemisphereLight(0xf6f9ff, 0x6f86b4, .5);
    key = new THREE.DirectionalLight(0xfff6e8, 2.6);
    const KEY_DIR = new THREE.Vector3(-330, 330, 250).multiplyScalar(.78);
    key.position.copy(KEY_DIR);
    // Real soft shadows, only around the snowman
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.VSMShadowMap;
    key.castShadow = true;
    let shadowCompact = (state.W || innerWidth) < 520;
    const applyShadowSize = compact => {
      key.shadow.mapSize.setScalar(compact ? 512 : 1024);
      key.shadow.radius = compact ? 4.5 : 9;
      key.shadow.blurSamples = compact ? 8 : 14;
      if (key.shadow.map) { key.shadow.map.dispose(); key.shadow.map = null; }
      if (key.shadow.mapPass) { key.shadow.mapPass.dispose(); key.shadow.mapPass = null; }
      shadowDirty = true;
    };
    applyShadowSize(shadowCompact);
    key.shadow.bias = -.0006; key.shadow.normalBias = 1.2; key.shadow.intensity = .72;
    Object.assign(key.shadow.camera, { left: -110, right: 110, top: 120, bottom: -120, near: 120, far: 720 });
    scene.add(key.target);
    const rim = new THREE.DirectionalLight(0xc2d5f5, .85);
    rim.position.set(240, 160, 180);
    scene.add(hemi, key, rim);

    // Micro-grain bump texture
    bumpTex = (() => {
      const n = 64, d = new Uint8Array(n * n * 4);
      for (let i = 0; i < n * n; i++) { const v = 165 + Math.random() * 90; d.set([v, v, v, 255], i * 4); }
      const t = new THREE.DataTexture(d, n, n);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; return t;
    })();

    snowMat = new THREE.MeshPhysicalMaterial({
      color: 0xf6f8fc, roughness: .86, metalness: 0, bumpMap: bumpTex, bumpScale: .65,
      sheen: .45, sheenColor: new THREE.Color(0xffffff), sheenRoughness: .65,
      emissive: new THREE.Color(0x4a5d82), emissiveIntensity: .07
    });
    // Orthographic colour bands keep the whites independent of the studio
    // environment and tone mapping. The lower rows follow the lip, including
    // its soft shadow, instead of projecting a rectangular strip.
    capMat = new THREE.MeshBasicMaterial({
      vertexColors: true, toneMapped: false, transparent: true, depthWrite: false
    });
    const CROSS = 8;
    function createCapMesh(cap) {
      const count = (cap.segs + 1) * CROSS;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 4), 4));
      const idx = [];
      for (let i = 0; i < cap.segs; i++) {
        for (let j = 0; j < CROSS - 1; j++) {
          const k = i * CROSS + j;
          idx.push(k, k + CROSS, k + 1, k + 1, k + CROSS, k + CROSS + 1);
        }
      }
      geo.setIndex(idx);
      cap.mesh = new THREE.Mesh(geo, capMat);
      cap.mesh.frustumCulled = false;
      scene.add(cap.mesh);
      cap.dirty = true;
    }

    function disposeCapMesh(cap) {
      if (!cap.mesh) return;
      scene.remove(cap.mesh);
      cap.mesh.geometry.dispose();
      cap.mesh = null;
    }

    const white = new THREE.Color(0xffffff), cool = new THREE.Color(0xdce4f2);
    const pearl = new THREE.Color(0xe9ebee), shadow = new THREE.Color(0x665c54);
    function rebuildCapMesh(cap) {
      const { x, y } = cap.rect;
      const light = state.theme === 'light';
      const { position, color } = cap.mesh.geometry.attributes;
      const foreground = cap === footCap;
      cap.mesh.position.z = foreground ? 74 : 8;
      cap.mesh.renderOrder = foreground ? 1 : 0;
      sampleCap(cap);
      for (let i = 0; i <= cap.segs; i++) {
        const { dx, top, bottom } = cap.sections[i];
        const depth = bottom - top;
        const blur = light ? Math.min(1, depth / 4) : 0;
        const edge = Math.min(.75, depth / 4);
        const row = (j, dy, col, alpha = 1) => {
          const k = i * CROSS + j;
          position.setXYZ(k, x + dx, -y - dy, 0);
          color.setXYZW(k, col.r, col.g, col.b, alpha);
        };
        row(0, bottom + 4 * blur, shadow, 0);
        row(1, bottom + 1.5 * blur, shadow, .07 * blur);
        row(2, bottom, shadow, .18 * blur);
        row(3, bottom, light ? pearl : cool);
        row(4, bottom - edge, light ? pearl : cool);
        row(5, bottom - depth * (light ? .34 : .75), white);
        row(6, top + edge, white);
        row(7, top, light && !foreground ? pearl : white);
      }
      cap.mesh.visible = cap.height >= .12;
      position.needsUpdate = color.needsUpdate = true;
    }

    // --- iNVTRY Snowman v4: two round snowballs, one knitted wrap, gold hanger arms ---
    const manRoot = new THREE.Group(); scene.add(manRoot);
    const manPivot = new THREE.Group(); manRoot.add(manPivot);

    const STAGES = [
      { lo: [13.4, 17.8], hd: [36.6, 18.6], neck: 24.5 },
      { lo: [16.4, 21.6], hd: [48.0, 20.2], neck: 33 },
      { lo: [19.4, 25.8], hd: [60.0, 21.6], neck: 41.6 }
    ];
    const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
    const bodySdf = (S, r, y) => {
      const ball = (c, rad) => Math.hypot(r, y - c) - rad;
      return smin(ball(S.lo[0], S.lo[1]), ball(S.hd[0], S.hd[1] - 1.8), 3.4);
    };
    const NV = 40, NU = 64;
    const profiles = STAGES.map(S => {
      const top = S.neck + 3.5, rows = [];
      for (let i = 0; i <= NV; i++) {
        const y = top * i / NV;
        let a = 0, b = 40;
        for (let n = 0; n < 26; n++) { const m = (a + b) / 2; if (bodySdf(S, m, y) < 0) a = m; else b = m; }
        rows.push({ y, r: (a + b) / 2 });
      }
      for (const p of rows) {
        const e = .05;
        let nr = bodySdf(S, p.r + e, p.y) - bodySdf(S, p.r - e, p.y), ny = bodySdf(S, p.r, p.y + e) - bodySdf(S, p.r, p.y - e);
        const l = Math.hypot(nr, ny) || 1; nr /= l; ny /= l;
        let ao = 0;
        for (const h of [3, 7, 12]) {
          const qr = p.r + nr * h, qy = p.y + ny * h;
          ao += clamp(Math.min(bodySdf(S, qr, qy), qy + 1.5) / h, 0, 1) / 3;
        }
        p.ao = ao;
      }
      return rows;
    });

    const n3 = (x, y, z) => {
      const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), u = f => f * f * (3 - 2 * f);
      const fx = u(x - xi), fy = u(y - yi), fz = u(z - zi), h = (a, b, c) => hash(a * 1.7 + b * 57.3 + c * 113.9);
      return lerp(
        lerp(lerp(h(xi, yi, zi), h(xi + 1, yi, zi), fx), lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), fx), fy),
        lerp(lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), fx), lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), fx), fy), fz) - .5;
    };

    const snowUniforms = {
      uShade: { value: new THREE.Color(0x8fa6cf) }, uShadeAmt: { value: .3 },
      uRim: { value: new THREE.Color(0xffdca4) }, uRimAmt: { value: .8 },
      uCool: { value: new THREE.Color(0x9fbcf0) }, uCoolAmt: { value: .25 },
      uLight: { value: false }, uSpark: { value: 1 }, uTime: { value: 0 }
    };
    const makeSnow = (freq = 1) => {
      const m = new THREE.MeshPhysicalMaterial({
        color: 0xf7f9fd, roughness: .78, metalness: 0, vertexColors: true,
        sheen: .5, sheenRoughness: .5, sheenColor: new THREE.Color(0xe8f0ff), envMapIntensity: .55
      });
      m.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, snowUniforms);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vObj;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position * ' + freq.toFixed(3) + ';');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
          varying vec3 vObj;
          uniform bool uLight; uniform vec3 uShade, uRim, uCool; uniform float uShadeAmt, uRimAmt, uCoolAmt, uSpark, uTime;
          float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
          float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
            return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
                       mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
          float snowH(vec3 p){ return vn(p * .30) * 1.25 + vn(p * .85 + 7.) * .34 + vn(p * 2.3 + 19.) * .07; }`)
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { float e = .25; float h0 = snowH(vObj);
            vec3 g = vec3(snowH(vObj + vec3(e,0,0)) - h0, snowH(vObj + vec3(0,e,0)) - h0, snowH(vObj + vec3(0,0,e)) - h0) / e;
            normal = normalize(normal - (normalMatrixF * g) * .42); }`)
          .replace('#include <opaque_fragment>', `
          { vec3 V = normalize(vViewPosition);
            #ifdef IS_ORTHO_SNOW
            V = vec3(0., 0., 1.);
            #endif
            float fr = pow(1. - clamp(dot(normal, V), 0., 1.), 1.7);
            float lum = dot(outgoingLight, vec3(.3, .59, .11));
            outgoingLight += uShade * uShadeAmt * (1. - smoothstep(.12, .85, lum)) * vColor.g;
            outgoingLight += uRim * uRimAmt * fr * smoothstep(-.1, .8, dot(normal, normalize(vec3(.86, .34, -.2))));
            outgoingLight += uCool * uCoolAmt * fr * smoothstep(-.2, .9, dot(normal, normalize(vec3(-.9, .1, -.1))));
            vec3 c = floor(vObj * 1.55); float r = h31(c + 3.);
            vec3 q = fract(vObj * 1.55) - .5;
            float tw = .55 + .45 * sin(uTime * 1.6 + r * 900.);
            outgoingLight += uSpark * vec3(1., .98, .94) * step(.965, r) * smoothstep(.42, .05, length(q)) * tw * smoothstep(.2, .7, lum) * .8; }
          #include <opaque_fragment>`)
          .replace('#include <tonemapping_fragment>', `if (uLight) {
            // Preserve the modelling and grain but keep the shaded side warm.
            float lightness = dot(gl_FragColor.rgb, vec3(.3, .59, .11));
            vec3 mid = vec3(.896, .880, .855);
            gl_FragColor.rgb = mix(uShade, mid, smoothstep(.06, .62, lightness));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.), smoothstep(.62, 1.25, lightness));
          } else {
            #include <tonemapping_fragment>
          }`)
          .replace('varying vec3 vObj;', '#define IS_ORTHO_SNOW\nuniform mat3 normalMatrix;\n#define normalMatrixF normalMatrix\nvarying vec3 vObj;');
      };
      return m;
    };
    manSnow = makeSnow();

    goldMat = new THREE.MeshPhysicalMaterial({ color: 0xe9bf69, metalness: 1, roughness: .34, clearcoat: .35, clearcoatRoughness: .25, envMapIntensity: 2.9 });

    // Knit: stitch columns drawn once, used as both colour and bump
    const knitCanvas = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g = c.getContext('2d');
      g.fillStyle = '#4a4a4a'; g.fillRect(0, 0, 128, 128);
      for (let col = 0; col < 2; col++) for (let row = -1; row < 5; row++) for (let s = -1; s <= 1; s += 2) {
        const cx = 32 + col * 64 + s * 14, cy = row * 32 + 16;
        g.save(); g.translate(cx, cy); g.rotate(s * -.5);
        const gr = g.createRadialGradient(-3, -4, 1, 0, 0, 22);
        gr.addColorStop(0, '#ffffff'); gr.addColorStop(.6, '#cfcfcf'); gr.addColorStop(1, '#6a6a6a');
        g.fillStyle = gr; g.beginPath(); g.ellipse(0, 0, 11, 21, 0, 0, 6.29); g.fill(); g.restore();
      }
      return c;
    })();
    const knitTex = (ru, rv, srgb) => {
      const t = new THREE.CanvasTexture(knitCanvas);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(ru, rv); t.anisotropy = 4;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const makeKnit = (ru, rv) => new THREE.MeshPhysicalMaterial({
      color: 0x66676c, map: knitTex(ru, rv, true), bumpMap: knitTex(ru, rv), bumpScale: 2.2, vertexColors: true,
      roughness: .95, sheen: 1, sheenRoughness: .45, sheenColor: new THREE.Color(0x8f9096), envMapIntensity: .6
    });
    const knit = (ru, rv) => { const m = makeKnit(ru, rv); knitMats.push(m); return m; };
    const cast = (m, r = true) => { m.castShadow = true; m.receiveShadow = r; return m; };

    const gridGeo = (nu, nv, fn, colFn, ring) => {
      const pos = [], uv = [], col = [], idx = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const u = i / nu, v = j / nv; pos.push(...fn(u, v)); uv.push(u, v); col.push(...(colFn ? colFn(u, v) : [1, 1, 1]));
        if (i < nu && j < nv) { const k = j * (nu + 1) + i; idx.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx); if (!ring) faceOut(g, pos, idx, nu, nv); g.computeVertexNormals(); weldSeam(g, nu, nv);
      return g;
    };
    function faceOut(g, pos, idx, nu, nv) {
      const row = Math.floor(nv * .5) * (nu + 1), c = [0, 0, 0], at = k => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]];
      for (let i = 0; i < nu; i++) at(row + i).forEach((q, n) => c[n] += q / nu);
      g.computeVertexNormals(); const n = g.attributes.normal; let s = 0;
      for (let i = 1; i < nu; i++) { const q = at(row + i); s += n.getX(row + i) * (q[0] - c[0]) + n.getY(row + i) * (q[1] - c[1]) + n.getZ(row + i) * (q[2] - c[2]); }
      if (s < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = t; } g.setIndex(idx); }
    }
    function weldSeam(g, nu, nv) {
      const p = g.attributes.position, n = g.attributes.normal;
      for (let j = 0; j <= nv; j++) {
        const a = j * (nu + 1), b = a + nu;
        if (Math.abs(p.getX(a) - p.getX(b)) + Math.abs(p.getY(a) - p.getY(b)) + Math.abs(p.getZ(a) - p.getZ(b)) > 1e-3) return;
        const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1;
        n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
      }
    }
    const aoCol = ao => [lerp(.52, 1, ao), lerp(.59, 1, ao), lerp(.76, 1, ao)];

    // Body
    const bodyDent = [];
    const bodyGeo = gridGeo(NU, NV, (u, v) => {
      const a = u * Math.PI * 2; bodyDent.push(n3(Math.cos(a) * 1.2 + 9, v * 3, Math.sin(a) * 1.2 + 5) * 1.5);
      return [Math.sin(a), v, Math.cos(a)];
    });
    const torso = cast(new THREE.Mesh(bodyGeo, manSnow)); manPivot.add(torso);
    const curRow = Array.from({ length: NV + 1 }, () => ({ y: 0, r: 0 }));
    const cur = { hdY: 0, hdR: 0, neck: 0 };
    let builtG = -1;
    function shapeBody(g) {
      if (Math.abs(g - builtG) < .0015) return;
      builtG = g;
      const f = clamp(g, 1, 3) - 1, i0 = Math.min(1, Math.floor(f)), t = smoothstep(0, 1, f - i0);
      const A = profiles[i0], B = profiles[i0 + 1], SA = STAGES[i0], SB = STAGES[i0 + 1];
      cur.hdY = lerp(SA.hd[0], SB.hd[0], t); cur.hdR = lerp(SA.hd[1], SB.hd[1], t); cur.neck = lerp(SA.neck, SB.neck, t);
      const p = bodyGeo.attributes.position, c = bodyGeo.attributes.color;
      for (let j = 0; j <= NV; j++) {
        const y = lerp(A[j].y, B[j].y, t), r = lerp(A[j].r, B[j].r, t), col = aoCol(Math.pow(lerp(A[j].ao, B[j].ao, t), 1.1));
        curRow[j].y = y; curRow[j].r = r;
        for (let i = 0; i <= NU; i++) {
          const k = j * (NU + 1) + i, a = i / NU * Math.PI * 2, rr = r + bodyDent[k === j * (NU + 1) + NU ? j * (NU + 1) : k];
          p.setXYZ(k, Math.sin(a) * rr, y, Math.cos(a) * rr); c.setXYZ(k, ...col);
        }
      }
      p.needsUpdate = c.needsUpdate = true; bodyGeo.computeVertexNormals(); weldSeam(bodyGeo, NU, NV); bodyGeo.attributes.normal.needsUpdate = true;
      bodyGeo.computeBoundingSphere();
    }
    function bodyR(y) {
      const h = curRow[NV].y; const f = clamp(y / h, 0, 1) * NV, i = Math.min(NV - 1, Math.floor(f));
      return lerp(curRow[i].r, curRow[i + 1].r, f - i);
    }

    // Radial falloff only, with no separate mound at the feet.
    blobTex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 2, 32, 32, 32);
      r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.5, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
    })();
    const manShadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blobTex, color: 0x293143, toneMapped: false, transparent: true, opacity: .12, depthWrite: false }));
    manShadow.renderOrder = 2; manRoot.add(manShadow);

    // Head
    const headG = new THREE.Group(); manPivot.add(headG);
    const HR = 15, HX = 1.03, HY = .975;
    const headPoint = (x, y) => Math.sqrt(Math.max(0, 1 - (x / (HR * HX)) ** 2 - (y / (HR * HY)) ** 2)) * HR;
    const headGeo = gridGeo(60, 38, (u, v) => {
      const a = u * Math.PI * 2, b = (v - .5) * Math.PI, cb = Math.cos(b), x = Math.sin(a) * cb, y = Math.sin(b), z = Math.cos(a) * cb;
      const face = smoothstep(.45, .9, z);
      const r = HR + n3(x * 1.6 + 5, y * 1.6 + 3, z * 1.6 + 9) * .95 * (1 - face);
      return [x * r * HX, y * r * HY, z * r];
    }, (u, v) => aoCol(smoothstep(.06, .34, v)));
    headG.add(cast(new THREE.Mesh(headGeo, manSnow)));

    eyeMat = new THREE.MeshPhysicalMaterial({ color: 0x0b0c10, roughness: .12, clearcoat: 1, clearcoatRoughness: .02, envMapIntensity: 1.3 });
    glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const eyes = [];
    for (let s = -1; s <= 1; s += 2) {
      const ex = s * 6.9, ey = -.3, e = new THREE.Group();
      e.position.set(ex, ey, headPoint(ex, ey) - .3);
      e.rotation.set(.02, s * .42, 0);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), eyeMat); ball.scale.set(2.4, 2.5, 1.5); e.add(ball);
      const g1 = new THREE.Mesh(new THREE.SphereGeometry(.66, 14, 10), glintMat); g1.position.set(-.72 - s * .25, .95, 1.22); g1.scale.z = .5;
      const g2 = new THREE.Mesh(new THREE.SphereGeometry(.34, 10, 8), glintMat); g2.position.set(.8 - s * .25, -.95, 1.22); g2.scale.z = .5;
      e.add(g1, g2); headG.add(e); eyes.push({ group: e, side: s, g1, g2 });
    }
    const smilePts = Array.from({ length: 9 }, (_, i) => { const x = lerp(-1.75, 1.75, i / 8), y = -4.75 + .8 * (x / 1.75) ** 2; return new THREE.Vector3(x, y, headPoint(x, y) + .1); });
    headG.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(smilePts), 24, .3, 10, false), eyeMat));
    for (const p of [smilePts[0], smilePts[8]]) { const b = new THREE.Mesh(new THREE.SphereGeometry(.3, 10, 8), eyeMat); b.position.copy(p); headG.add(b); }
    blushMat = new THREE.MeshBasicMaterial({ map: blobTex, color: 0xe8956e, transparent: true, opacity: .2, depthWrite: false });
    for (let s = -1; s <= 1; s += 2) {
      const bx = s * 9.6, by = -4.4, b = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 4.4), blushMat);
      b.position.set(bx, by, headPoint(bx, by) + .9); b.rotation.y = s * .62; b.rotation.x = .28; headG.add(b);
    }

    // Hanger hook
    const hookG = new THREE.Group(); hookG.position.set(0, HR * HY - .6, 0); headG.add(hookG);
    const hookPts = [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(0, 3.6, 0)];
    for (let i = 0; i <= 12; i++) { const a = lerp(-1.25, 3.35, i / 12); hookPts.push(new THREE.Vector3(Math.cos(a) * 3.9, 8.6 + Math.sin(a) * 3.9, 0)); }
    const hookCurve = new THREE.CatmullRomCurve3(hookPts, false, 'centripetal');
    hookG.add(cast(new THREE.Mesh(new THREE.TubeGeometry(hookCurve, 72, .98, 16, false), goldMat)));
    const hookTip = new THREE.Mesh(new THREE.SphereGeometry(1.35, 18, 14), goldMat); hookTip.position.copy(hookPts[hookPts.length - 1]); hookG.add(hookTip);
    const ferrule = cast(new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.1, 1.7, 28), goldMat)); ferrule.position.y = .7; hookG.add(ferrule);

    // Gold button
    const button = cast(new THREE.Mesh(new THREE.LatheGeometry([[3.5, -1.4], [3.5, .5], [3.3, .95], [2.7, 1.3], [1.5, 1.6], [0, 1.7]].map(q => new THREE.Vector2(q[0], q[1])), 40), goldMat));
    button.geometry.rotateX(Math.PI / 2); manPivot.add(button);

    // Scarf
    const scarfG = new THREE.Group(); manPivot.add(scarfG);
    const WR = 16.6, WT = 4.7, WH = 6.7;
    const spow = (x, p) => Math.sign(x) * Math.pow(Math.abs(x), p);
    const wrapGeo = gridGeo(112, 30, (u, v) => {
      const a = u * Math.PI * 2, b = v * Math.PI * 2, c = Math.cos(b), s = Math.sin(b);
      const wob = n3(Math.cos(a) * 1.7 + 2.1, 3, Math.sin(a) * 1.7), front = Math.max(0, c);
      const crease = (Math.exp(-Math.pow((s - .28 - wob * .35) / .13, 2)) + Math.exp(-Math.pow((s + .36 + wob * .4) / .13, 2))) * .85 * front;
      const r = WR + spow(c, .72) * WT - crease + wob * .7;
      return [Math.sin(a) * r, spow(s, .8) * WH * (1 + wob * .1) + Math.sin(a + 2.4) * .5 + wob * .6, Math.cos(a) * r];
    }, (u, v) => { const c = Math.cos(v * Math.PI * 2), s = Math.sin(v * Math.PI * 2), k = lerp(.5, 1, smoothstep(-.6, .4, c)) * lerp(.72, 1, smoothstep(-1, -.35, s)); return [k, k, k]; }, true);
    { const q = wrapGeo.attributes.uv; for (let i = 0; i < q.count; i++) q.setXY(i, q.getY(i), q.getX(i)); }
    const wrap = cast(new THREE.Mesh(wrapGeo, knit(6, 15))); scarfG.add(wrap);

    const KN = [1, 1, 1];
    function makeTail(width, thick, fr, mat) {
      const P = [], uv = [], col = [], idx = [];
      const add = (nu, nv, f, c) => {
        const base = P.length / 3;
        for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
          const q = f(i / nu, j / nv); P.push(q[0], q[1], q[2]); uv.push(q[1] / width + .5, q[0] * 1.0); col.push(...c(q));
          if (i < nu && j < nv) { const k = base + j * (nu + 1) + i; idx.push(k, k + nu + 1, k + 1, k + 1, k + nu + 1, k + nu + 2); }
        }
      };
      add(24, 40, (u, v) => {
        const b = u * Math.PI * 2, c = Math.cos(b), s = Math.sin(b);
        const w = Math.sign(c) * Math.pow(Math.abs(c), .55) * width * .5, t = Math.sign(s) * Math.pow(Math.abs(s), .75) * thick * .5;
        const end = smoothstep(1, .965, v);
        return [v, w, t * lerp(.35, 1, end)];
      }, () => KN);
      const n = 9;
      for (let k = 0; k < n; k++) {
        const wc = lerp(-.44, .44, k / (n - 1)) * width, len = .86 + .28 * hash(k * 3.7 + width);
        add(8, 7, (u, v) => {
          const b = u * Math.PI * 2, rr = .7 * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, v - .72) / .28, 2))) * (.8 + .35 * v);
          return [.985 + 1 * v * len, wc + Math.cos(b) * rr + (hash(k + 9) - .5) * v * 1.1, Math.sin(b) * rr];
        }, () => KN);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(P.slice(), 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      // Match the geometry layout used by writeTail before compiling.
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(P.length), 3));
      const mesh = cast(new THREE.Mesh(geo, mat)); mesh.frustumCulled = false; scarfG.add(mesh);
      return { mesh, geo, P, width, thick, fr };
    }
    const tailMain = makeTail(13.2, 3.1, 6.2, knit(2.5, 5.2));

    // Woven label
    labelTex = (() => {
      const c = document.createElement('canvas'); c.width = 512; c.height = 208; const g = c.getContext('2d');
      g.fillStyle = '#f6f3ec'; g.fillRect(0, 0, 512, 208);
      g.fillStyle = 'rgba(120,110,90,.10)'; for (let y = 0; y < 208; y += 6) g.fillRect(0, y, 512, 2);
      g.strokeStyle = '#b98f3e'; g.lineWidth = 7; g.setLineDash([20, 12]); g.strokeRect(15, 15, 482, 178); g.setLineDash([]);
      g.fillStyle = '#15161a'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 118px "Helvetica Neue",Arial,"Segoe UI",sans-serif';
      g.fillText('iNVTRY', 256, 110, 440);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
    })();
    const labelGeo = new THREE.PlaneGeometry(1, 1, 10, 4);
    const labelUV = labelGeo.attributes.position.array.slice();
    const label = new THREE.Mesh(labelGeo, new THREE.MeshStandardMaterial({ map: labelTex, roughness: .7, envMapIntensity: .5, side: THREE.DoubleSide }));
    label.receiveShadow = true; label.frustumCulled = false; scarfG.add(label);

    const NS = 24, zc = new Float32Array(NS + 1), xc = new Float32Array(NS + 1), yc = new Float32Array(NS + 1);
    let tailNeck = 0;
    const tailHalf = tailMain.thick * .5;
    function bendTail(T, x0, y0, len, ang, curl, lift, neck) {
      const total = len + T.fr;
      tailNeck = neck;
      const by = button.position.y - neck, bx = button.position.x, bs = button.scale.x;
      for (let i = 0; i <= NS; i++) {
        const f = i / NS, a = ang * smoothstep(0, .3, f) + curl * f * f;
        if (i === 0) { xc[0] = x0; yc[0] = y0; } else { const st = total / NS; xc[i] = xc[i - 1] + Math.sin(a) * st; yc[i] = yc[i - 1] - Math.cos(a) * st; }
        const x = xc[i], y = yc[i], R = bodyR(neck + y), q = clamp(Math.abs(y) / WH, 0, 1), W = WR + WT * Math.pow(1 - Math.pow(q, 2.4), .42);
        let z = Math.sqrt(Math.max(9, R * R - x * x));
        if (q < 1) z = Math.max(z, Math.sqrt(Math.max(9, W * W - x * x)) + .1);
        const near = smoothstep(12.5, 9, Math.abs(x - bx)) * smoothstep(9, 5, Math.abs(y - by)) * bs;
        zc[i] = z + T.thick * .5 + lift + near * 2.2 + f * f * Math.abs(curl) * 2;
      }
      for (let n = 0; n < 24; n++) for (let i = 2; i < NS; i++) zc[i] = Math.max(zc[i], (zc[i - 1] + zc[i + 1]) * .5 - .03);
      for (let n = 0; n < 3; n++) for (let i = 2; i < NS; i++) zc[i] = Math.max(zc[i], zc[i] * .5 + (zc[i - 1] + zc[i + 1]) * .25);
      zc[0] = zc[2] - 5; zc[1] = zc[2] - .9;
      return total;
    }
    function tailAt(d, total, w, t, out) {
      const f = clamp(d / total, 0, .9999) * NS, i = Math.min(NS - 1, Math.floor(f)), q = f - i;
      const tx = xc[i + 1] - xc[i], ty = yc[i + 1] - yc[i], tl = Math.hypot(tx, ty) || 1, nx = -ty / tl, ny = tx / tl;
      const x = lerp(xc[i], xc[i + 1], q), z = lerp(zc[i], zc[i + 1], q), slope = clamp(-x / Math.max(9, z), -.62, .62);
      out[0] = x + nx * w * .97 - slope * t; out[1] = lerp(yc[i], yc[i + 1], q) + ny * w; out[2] = z + slope * w - w * w * .018 + t;
      const R = bodyR(tailNeck + out[1]); out[2] = Math.max(out[2], Math.sqrt(Math.max(0, R * R - out[0] * out[0])) + .9 + tailHalf + t);
      const bd = Math.hypot(out[0] - button.position.x, tailNeck + out[1] - button.position.y), bk = smoothstep(7.5, 4.2, bd) * button.scale.x;
      if (bk > 0) out[2] = Math.max(out[2], lerp(out[2], button.position.z + 2.3 + tailHalf + t, bk));
      return out;
    }
    const tmpP = [0, 0, 0];
    function writeTail(T, len, total) {
      const a = T.geo.attributes.position.array, P = T.P;
      for (let i = 0; i < P.length; i += 3) {
        const s = P[i], d = s <= 1 ? s * len : len + (s - 1) * T.fr;
        tailAt(d, total, P[i + 1], P[i + 2], tmpP); a[i] = tmpP[0]; a[i + 1] = tmpP[1]; a[i + 2] = tmpP[2];
      }
      T.geo.attributes.position.needsUpdate = true; T.geo.computeVertexNormals();
    }

    // Arms
    const ARM = [15.5, -4.6];
    const makeArm = side => {
      const g = new THREE.Group();
      const c = new THREE.CatmullRomCurve3([[-3, 1], [3, .4], [9, -1.8], [14.2, -6], [17.6, -11.6]].map(q => new THREE.Vector3(side * q[0], q[1], 0)), false, 'centripetal');
      g.add(cast(new THREE.Mesh(new THREE.TubeGeometry(c, 30, 1.12, 12, false), goldMat)));
      const cap = cast(new THREE.Mesh(new THREE.CapsuleGeometry(1.72, 3, 8, 18), goldMat)), end = c.getPoint(1), t = c.getTangent(1);
      cap.position.copy(end).addScaledVector(t, .8); cap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), t); g.add(cap);
      manPivot.add(g); return g;
    };
    const leftArm = makeArm(-1), rightArm = makeArm(1);

    // --- Irregular Snow Chunks ---
    const chunkGeo = new THREE.IcosahedronGeometry(1, 0);
    {
      const p = chunkGeo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
        const n = .78 + .44 * hash(vx * 13.1 + vy * 29.7 + vz * 47.3);
        p.setXYZ(i, vx * n, vy * n, vz * n);
      }
      chunkGeo.computeVertexNormals();
    }
    const chunkMesh = new THREE.InstancedMesh(chunkGeo, snowMat, MAX_CHUNKS);
    chunkMesh.frustumCulled = false;
    scene.add(chunkMesh);
    const dummy = new THREE.Object3D();

    // Keep the facet detail in the shade, with the same white ceiling as
    // the caps. Use a uniform so toggling theme needs no extra shader link.
    snowMat.onBeforeCompile = shader => {
      shader.uniforms.uLight = snowUniforms.uLight;
      shader.fragmentShader = 'uniform bool uLight;\n' + shader.fragmentShader.replace(
        '#include <tonemapping_fragment>', `if (uLight) {
          gl_FragColor.rgb = mix(diffuse, emissive, smoothstep(.3, 1., -normal.y));
        } else {
          #include <tonemapping_fragment>
        }`);
    };
    const shadeGeo = new THREE.BufferGeometry();
    const shadePos = new THREE.BufferAttribute(new Float32Array(MAX_CHUNKS * 3), 3);
    shadeGeo.setAttribute('position', shadePos);
    const chunkShade = new THREE.Points(shadeGeo, new THREE.PointsMaterial({
      map: blobTex, color: 0x665c54, size: 13, sizeAttenuation: false,
      transparent: true, opacity: .18, toneMapped: false, depthWrite: false
    }));
    chunkShade.frustumCulled = false;
    scene.add(chunkShade);

    // Powder and falling flakes use the same soft sprite and per-point opacity.
    const capacity = MAX_FLAKES_WIDE + MAX_POWDER;
    const flkGeo = new THREE.BufferGeometry();
    const flkPos = new Float32Array(capacity * 3);
    flkGeo.setAttribute('position', new THREE.BufferAttribute(flkPos, 3));
    const sizes = new THREE.BufferAttribute(new Float32Array(capacity), 1);
    const colors = new THREE.BufferAttribute(new Float32Array(capacity * 4).fill(1), 4);
    flkGeo.setAttribute('diameter', sizes);
    flkGeo.setAttribute('color', colors);
    // PointsMaterial already multiplies its size uniform by the renderer pixel ratio.
    const flakeMap = new THREE.CanvasTexture(flakeSprite);
    flakeMap.colorSpace = THREE.SRGBColorSpace;
    flkMat = new THREE.PointsMaterial({ map: flakeMap, size: 1, vertexColors: true, sizeAttenuation: false,
      transparent: true, toneMapped: false, depthWrite: false });
    flkMat.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute float diameter;\n' + shader.vertexShader.replace(
        'gl_PointSize = size;', 'gl_PointSize = size * diameter;');
    };
    const flkPts = new THREE.Points(flkGeo, flkMat);
    flkPts.frustumCulled = false;
    scene.add(flkPts);

    function themeSnowman(isLight) {
      snowUniforms.uLight.value = isLight;
      manSnow.color.setHex(isLight ? 0xf3f0ec : 0xe6ebf5);
      manSnow.envMapIntensity = isLight ? .34 : .26;
      snowUniforms.uShade.value.setHex(isLight ? 0xb9b3ac : 0x7f9ad0);
      snowUniforms.uShadeAmt.value = .2;
      snowUniforms.uRimAmt.value = isLight ? .16 : 1.5;
      snowUniforms.uCoolAmt.value = isLight ? 0 : .3;
      for (const m of knitMats) m.color.setHex(isLight ? 0x6f7075 : 0x86878d);
    }

    function applyTheme() {
      const isLight = state.theme === 'light';
      snowMat.color.setHex(isLight ? 0xffffff : 0xf6f8fc);
      snowMat.emissive.setHex(isLight ? 0xe9ebee : 0x455678);
      snowMat.emissiveIntensity = isLight ? 1 : .07;
      chunkShade.visible = isLight;
      themeSnowman(isLight);
      manShadow.material.color.setHex(isLight ? 0x665c54 : 0x20293c);
      flakeMap.needsUpdate = true;
      flkMat.opacity = isLight ? .98 : .85;
      hemi.color.setHex(isLight ? 0xffffff : 0xf4f7ff);
      hemi.groundColor.setHex(isLight ? 0xd9d6d3 : 0x7b89a8);
      rim.color.setHex(isLight ? 0xfffaf5 : 0xc2d5f5);
      rim.intensity = isLight ? .65 : .57;
      for (const c of caps) c.dirty = true;
    }

    function resize(w, h) {
      const pr = getDpr(w);
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);
      const compact = w < 520;
      if (compact !== shadowCompact) { shadowCompact = compact; applyShadowSize(compact); }
      camera.left = 0; camera.right = w; camera.top = 0; camera.bottom = -h;
      camera.updateProjectionMatrix();
    }

    const manMaterials = new Map();
    manRoot.traverse(({ material }) => {
      if (material) manMaterials.set(material, { opacity: material.opacity, transparent: material.transparent });
    });
    let lastOpacity = 1;
    let tick = 0; renderer.shadowMap.autoUpdate = false;
    function render() {
      for (const cap of caps) if (cap.dirty && cap.mesh) rebuildCapMesh(cap);

      // Snowman: g is 0 melted, 1 baby, 2 child, 3 adult
      const g = renderedGrowth();
      manRoot.visible = g > .02 && manOpacity > 0;
      if (lastOpacity !== manOpacity) {
        lastOpacity = manOpacity;
        manRoot.scale.setScalar(lerp(.8, 1, manOpacity));
        key.shadow.intensity = .72 * manOpacity;
        for (const [material, base] of manMaterials) {
          const transparent = base.transparent || manOpacity < 1;
          if (material.transparent !== transparent) {
            material.transparent = transparent;
            material.needsUpdate = true;
          }
          material.opacity = base.opacity * manOpacity;
        }
        shadowDirty = true;
      }
      if (manRoot.visible) {
        snowUniforms.uTime.value = state.el;
        shapeBody(g);
        const melt = smoothstep(0, .9, g), k = man.scale * lerp(.16, 1, melt), meltY = lerp(.7, 1, melt), spread = lerp(1.25, 1, melt);
        const sq = 1 - clamp(man.squash, -.18, .22);
        manRoot.position.set(man.x + man.recoilX, man.y, 18);
        const lean = .66 * Math.tanh(man.angle / .66);
        manPivot.position.y = (-.6 + lerp(13, 19, smoothstep(1, 3, g)) * (1 - Math.cos(lean))) * k;
        manPivot.scale.set(k * spread * (1 + (1 - sq) * .5), k * meltY * sq, k);
        manPivot.rotation.set(.09, -.1 + Math.sin(state.el * .8) * .035, lean);
        const feet = contact(g, k * manRoot.scale.x);
        manShadow.scale.set(feet.width * k, feet.height * k, 1);
        manShadow.position.set(0, feet.y * k, atDock ? 60 : -40);
        key.target.position.set(man.x, man.y + 45 * man.scale, 18);
        key.position.copy(key.target.position).add(KEY_DIR);

        const hs = cur.hdR / HR;
        headG.position.set(-man.angVel * .12, cur.hdY + Math.sin(state.el * 1.6) * .18, 0);
        headG.scale.setScalar(hs);
        headG.rotation.set(
          man.headPitch - .02,
          man.headYaw,
          man.headRoll
        );
        const blink = man.blink;
        const eyeScaleBase = lerp(1.16, 1, smoothstep(1, 3, g));
        for (const eye of eyes) {
          const s = eye.side;
          const ex = s * 6.9 + man.eyeX;
          const ey = -.3 - man.eyeY;
          eye.group.position.set(ex, ey, headPoint(ex, ey) - .3);
          eye.group.rotation.set(.02 + man.eyeY / HR, s * .42 + man.eyeX / HR, 0);
          eye.group.scale.set(eyeScaleBase, Math.max(.08, blink) * eyeScaleBase, 1);

          let g1x = -.72 - s * .25 + man.glintX;
          let g1y = .95 - man.glintY;
          const g1r = Math.hypot(g1x / 1.72, g1y / 1.8);
          if (g1r > 1) { g1x /= g1r; g1y /= g1r; }
          eye.g1.position.set(g1x, g1y, Math.sqrt(Math.max(.2, 1 - (g1x / 2.4) ** 2 - (g1y / 2.5) ** 2)) * 1.38);

          let g2x = .8 - s * .25 + man.glintX * .8;
          let g2y = -.95 - man.glintY * .8;
          const g2r = Math.hypot(g2x / 1.92, g2y / 2.02);
          if (g2r > 1) { g2x /= g2r; g2y /= g2r; }
          eye.g2.position.set(g2x, g2y, Math.sqrt(Math.max(.2, 1 - (g2x / 2.4) ** 2 - (g2y / 2.5) ** 2)) * 1.38);
        }
        hookG.scale.setScalar(lerp(.6, .78, smoothstep(1, 2, g)) * lerp(1, 1.18, smoothstep(2, 3, g)));

        const ad = smoothstep(2, 3, g), bs = smoothstep(1.2, 1.9, g);
        button.visible = bs > .02;
        const by = lerp(19.5, 25.8, ad), bx = lerp(-1.6, -1.2, ad), bR = bodyR(by), bz = Math.sqrt(Math.max(1, bR * bR - bx * bx));
        button.scale.setScalar(Math.max(.001, bs * lerp(.86, 1, ad))); button.position.set(bx, by, bz - .1);
        button.rotation.set(-Math.atan2(bodyR(by - 1) - bodyR(by + 1), 2), bx / bz, 0);

        const sc = smoothstep(1.12, 1.9, g);
        scarfG.visible = sc > .02;
        if (scarfG.visible) {
          const w = lerp(.91, 1, ad);
          scarfG.position.set(0, cur.neck, 0); scarfG.scale.set(lerp(.78, 1, sc), sc, lerp(.78, 1, sc));
          wrap.scale.set(w, lerp(.84, 1, ad), w);
          const flut = Math.sin(state.el * 2.1) * .03, len = lerp(17.5, 29.5, ad), curl = clamp(-man.scarfVel * .14, -.7, .7);
          const tot = bendTail(tailMain, lerp(8.6, 10.4, ad), lerp(4.8, 5.9, ad), len, .1 + man.scarfAngle * .8 + flut, curl, .15, cur.neck); writeTail(tailMain, len, tot);
          label.visible = ad > .25;
          if (label.visible) {
            const lp = labelGeo.attributes.position.array, ls = smoothstep(.25, .9, ad);
            for (let i = 0; i < lp.length; i += 3) { tailAt(len * .83 - labelUV[i + 1] * 4.0 * ls, tot, labelUV[i] * 9.8 * ls, tailMain.thick * .5 + .35, tmpP); lp[i] = tmpP[0]; lp[i + 1] = tmpP[1]; lp[i + 2] = tmpP[2]; }
            labelGeo.attributes.position.needsUpdate = true; labelGeo.computeVertexNormals();
          }
        }

        const armS = smoothstep(2.1, 2.95, g);
        leftArm.visible = rightArm.visible = armS > .02;
        for (const [arm, s] of [[leftArm, -1], [rightArm, 1]]) { arm.position.set(s * (ARM[0] - 9 * (1 - armS)), cur.neck + ARM[1], 0); arm.scale.setScalar(lerp(.3, 1, armS)); }
        leftArm.rotation.z = -man.leftLift;
        rightArm.rotation.z = man.rightLift;
      }

      // Update Chunks
      let shaded = 0;
      for (let i = 0; i < MAX_CHUNKS; i++) {
        const p = chunks[i];
        if (p.a > .01) {
          const f = Math.min(1, p.a * 2.2);
          dummy.position.set(p.x, p.y, p.z + 14);
          if (chunkShade.visible && f > .3) shadePos.setXYZ(shaded++, p.x, p.y - 1, p.z + 8);
          dummy.rotation.set(p.rx, p.ry, p.rz);
          dummy.scale.set(p.sx * f, p.sy * f, p.sz * f);
        } else {
          dummy.scale.set(0, 0, 0);
        }
        dummy.updateMatrix();
        chunkMesh.setMatrixAt(i, dummy.matrix);
      }
      chunkMesh.instanceMatrix.needsUpdate = true;

      shadeGeo.setDrawRange(0, shaded);
      shadePos.needsUpdate = shaded > 0;

      // Update Falling Flakes
      const nf = (isReducedMotion || !state.showFlakes) ? 0 : Math.round(maxFlakes() * [0, .28, .62, 1][state.level]);
      for (let i = 0; i < nf; i++) {
        const { x, y, diameter, alpha } = flakeStyle(flakes[i]);
        colors.setW(i, alpha);
        sizes.setX(i, diameter);
        flkPos[i * 3] = x;
        flkPos[i * 3 + 1] = -y;
        flkPos[i * 3 + 2] = 52;
      }
      let count = nf;
      for (const q of powder) {
        if (q.a <= .02) continue;
        colors.setW(count, Math.min(1, q.a));
        sizes.setX(count, q.size * spriteScale());
        flkGeo.attributes.position.setXYZ(count++, q.x, q.y, q.z + 22);
      }
      colors.needsUpdate = sizes.needsUpdate = true;
      flkGeo.setDrawRange(0, count);
      flkGeo.attributes.position.needsUpdate = true;

      renderer.shadowMap.needsUpdate = shadowDirty || (manRoot.visible && (expectTimer > 0 || state.intro.active || !isIdle() || (tick++ & 1) === 0));
      shadowDirty = false;
      renderer.render(scene, camera);
    }

    warmup = THREE.snowWarmup(renderer, scene, camera, manMaterials,
      new THREE.Mesh(flkGeo, capMat), wrap.material, label);
    return {
      isWebGL: true,
      compile: warmup.compile,
      resize, applyTheme, render, createCapMesh, disposeCapMesh,
      dispose: disposeWebGL,
      info: () => renderer ? { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls } : { triangles: 0, calls: 0 }
    };
    } catch (err) {
      disposeWebGL();
      throw err;
    }
  }

  // =========================================================================
  // RENDERER 2: 2D CANVAS FALLBACK (IF WEBGL / THREE.JS UNAVAILABLE)
  // =========================================================================
  function init2DFallback() {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let dpr = getDpr(state.W || innerWidth);
    const tmpProj = { x: 0, y: 0, z: 0, scaleX: 1, scaleY: 1 };
    const tmpSmileL = { x: 0, y: 0, z: 0, scaleX: 1, scaleY: 1 };
    const tmpSmileM = { x: 0, y: 0, z: 0, scaleX: 1, scaleY: 1 };
    const tmpSmileR = { x: 0, y: 0, z: 0, scaleX: 1, scaleY: 1 };
    const roundRectPath = (x, y, w, h, r) => {
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
    };

    function resize(w, h) {
      dpr = getDpr(w);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
    }

    function snowShadow() {
      ctx.shadowColor = 'rgba(102,92,84,.18)';
      ctx.shadowBlur = 3 * dpr;
      ctx.shadowOffsetY = dpr;
    }

    function snowGradient(top, bottom, light) {
      const grad = ctx.createLinearGradient(0, top, 0, bottom);
      grad.addColorStop(0, '#fff');
      if (light) grad.addColorStop(.66, '#fff');
      grad.addColorStop(1, light ? '#e9ebee' : '#dce4f2');
      return grad;
    }

    function drawCap(cap, light) {
      const { x, y } = cap.rect;
      if (cap.dirty) sampleCap(cap);
      if (cap.height < .12) return;
      ctx.save();
      ctx.beginPath();
      let lip = 0;
      for (let i = 0; i <= cap.segs; i++) {
        const { dx, top } = cap.sections[i];
        if (!i) ctx.moveTo(x + dx, y + top);
        else ctx.lineTo(x + dx, y + top);
      }
      for (let i = cap.segs; i >= 0; i--) {
        const { dx, bottom } = cap.sections[i];
        ctx.lineTo(x + dx, y + bottom);
        lip = Math.max(lip, bottom);
      }
      ctx.closePath();
      if (light) snowShadow();
      ctx.fillStyle = snowGradient(y - cap.height, y + lip, light);
      ctx.fill();
      if (light && cap !== footCap) {
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgba(102,92,84,.09)';
        ctx.lineWidth = .75;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
      ctx.restore();
    }

    function render() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, state.W, state.H);
      const isLight = state.theme === 'light';

      // Snowman (2D fallback, same character as the 3D one)
      const g = renderedGrowth();
      const k = man.scale * lerp(.8, 1, manOpacity) * lerp(.16, 1, smoothstep(0, .9, g));
      if (g > .05 && manOpacity > 0) {
        const tBC = smoothstep(1, 2, g), tCA = smoothstep(2, 3, g), L3 = (a, b, c) => lerp(lerp(a, b, tBC), c, tCA);
        const loY = L3(12.8, 15.8, 18.8), loR = L3(17.8, 21.6, 25.8), hY = L3(36, 47.4, 59.4), hR = L3(18.6, 20.2, 21.6), nk = L3(24, 32.4, 41);
        const snowFill = (cx, cy, r) => { const gr = ctx.createRadialGradient(cx - r * .4, cy - r * .5, r * .1, cx, cy, r * 1.15); gr.addColorStop(0, '#ffffff'); gr.addColorStop(.55, isLight ? '#f3f1ee' : '#edf2fa'); gr.addColorStop(1, isLight ? '#d9d6d3' : '#b8c7e2'); return gr; };
        const disc = (cx, cy, r, fill) => { ctx.fillStyle = fill || snowFill(cx, cy, r); ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.29); ctx.fill(); };
        const yarn = isLight ? '#4a4b50' : '#5d5e64', yarnD = isLight ? '#38393d' : '#47484d', gold = '#cfa34e';
        ctx.save(); ctx.globalAlpha = manOpacity; ctx.translate(man.x + man.recoilX, -man.y); ctx.scale(k, k);
        ctx.save(); ctx.beginPath(); ctx.rect(-60, -120, 120, 120); ctx.clip(); ctx.rotate(-.66 * Math.tanh(man.angle / .66));
        const arm = smoothstep(2.1, 2.95, g);
        if (arm > .05) for (let s = -1; s <= 1; s += 2) {
          const lift = s < 0 ? man.leftLift : man.rightLift;
          ctx.save(); ctx.translate(s * 15.5, -nk + 4.6); ctx.scale(arm, arm); ctx.rotate(-s * lift); ctx.strokeStyle = gold; ctx.lineCap = 'round';
          ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(-s * 3, -1); ctx.quadraticCurveTo(s * 12, .5, s * 17.6, 11.6); ctx.stroke();
          ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(s * 17.2, 10.8); ctx.lineTo(s * 18.6, 13.6); ctx.stroke(); ctx.restore();
        }
        disc(0, -loY, loR); disc(0, -hY, hR);
        const headUnit = hR / 15;
        const blink = man.blink;
        ctx.save();
        ctx.translate(0, -hY);
        if (man.headRoll) ctx.rotate(-man.headRoll);
        const hs = L3(.8, 1.05, 1.32), top = -hR + .5;
        ctx.strokeStyle = gold; ctx.lineWidth = 2 * hs; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(0, top - 4 * hs); ctx.arc(0, top - 8.6 * hs, 3.9 * hs, 1.3, 2.95, true); ctx.stroke();
        for (let s = -1; s <= 1; s += 2) {
          const baseEx = (s * 6.9 + man.eyeX) * headUnit;
          const baseEy = .4 + man.eyeY * headUnit;
          projectFacePoint(baseEx, baseEy, hR, man.headYaw, man.headPitch, tmpProj);
          if (tmpProj.z > 0) {
            ctx.fillStyle = '#0d0e12';
            ctx.beginPath();
            ctx.ellipse(tmpProj.x, tmpProj.y, 3.2 * tmpProj.scaleX, 3.4 * tmpProj.scaleY * Math.max(.08, blink), 0, 0, 6.29);
            ctx.fill();
            if (blink > .25) {
              let gx = -1.1 + man.glintX * headUnit;
              let gy = -1.2 + man.glintY * headUnit;
              const gr = Math.hypot(gx / 2.1, gy / 2.25);
              if (gr > 1) { gx /= gr; gy /= gr; }
              disc(tmpProj.x + gx * tmpProj.scaleX, tmpProj.y + gy * tmpProj.scaleY * blink, .95 * Math.min(blink, tmpProj.scaleX), '#fff');
            }
          }
          projectFacePoint(s * 13.4, 6.4, hR, man.headYaw, man.headPitch, tmpProj);
          if (tmpProj.z > 0) {
            ctx.fillStyle = 'rgba(232,149,110,.22)';
            ctx.beginPath();
            ctx.ellipse(tmpProj.x, tmpProj.y, 2.7 * tmpProj.scaleX, 1.8 * tmpProj.scaleY, 0, 0, 6.29);
            ctx.fill();
          }
        }
        projectFacePoint(-2.34, 5.33, hR, man.headYaw, man.headPitch, tmpSmileL);
        projectFacePoint(0, 6.8, hR, man.headYaw, man.headPitch, tmpSmileM);
        projectFacePoint(2.34, 5.33, hR, man.headYaw, man.headPitch, tmpSmileR);
        if (tmpSmileM.z > 0) {
          const ctrlX = 2 * tmpSmileM.x - .5 * (tmpSmileL.x + tmpSmileR.x);
          const ctrlY = 2 * tmpSmileM.y - .5 * (tmpSmileL.y + tmpSmileR.y);
          ctx.strokeStyle = '#0d0e12'; ctx.lineWidth = 1; ctx.beginPath();
          ctx.moveTo(tmpSmileL.x, tmpSmileL.y);
          ctx.quadraticCurveTo(ctrlX, ctrlY, tmpSmileR.x, tmpSmileR.y);
          ctx.stroke();
        }
        ctx.restore();
        const sc = smoothstep(1.15, 1.95, g);
        if (sc > .05) {
          disc(-1.4, -lerp(19, 25.2, tCA), 3.4 * sc, gold);
          const tail = (x, w, len, a, c) => {
            ctx.save(); ctx.translate(x, -nk + 2); ctx.rotate(-a - man.scarfAngle); ctx.fillStyle = c; ctx.beginPath(); roundRectPath(-w / 2, 0, w, len, 1.5); ctx.fill();
            ctx.strokeStyle = c; ctx.lineWidth = 1.1; ctx.beginPath(); for (let i = 0; i < 8; i++) { const fx = lerp(-w * .43, w * .43, i / 7); ctx.moveTo(fx, len - .5); ctx.lineTo(fx, len + 5.4); } ctx.stroke();
            if (w > 11 && tCA > .5) { ctx.fillStyle = '#f6f3ec'; ctx.fillRect(-w * .38, len * .78, w * .76, 4); ctx.fillStyle = '#15161a'; ctx.font = '800 2.5px Arial,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('iNVTRY', 0, len * .78 + 2.1); } ctx.restore();
          };
          const wr = lerp(19.4, 21.3, tCA) * sc;
          ctx.fillStyle = yarnD; ctx.beginPath(); roundRectPath(-wr, -nk - 6.4, wr * 2, 12.8, 5.5); ctx.fill(); ctx.strokeStyle = yarn; ctx.lineWidth = 1; for (const o of [-2.2, 2.2]) { ctx.beginPath(); ctx.moveTo(-wr + 1, -nk + o); ctx.lineTo(wr - 1, -nk + o); ctx.stroke(); }
          ctx.save(); ctx.translate(0, -8); tail(lerp(8.6, 10.4, tCA), 13.2, lerp(17.5, 29.5, tCA) * sc, .1, yarn); ctx.restore();
        }
        ctx.restore();
        ctx.restore();
      }

      // Use the same cap edge in front of 04 as on the GPU. The footer
      // snowman is outside the dock and gets only the small contact shadow.
      for (const cap of caps) drawCap(cap, isLight);
      if (g > .05 && manOpacity > 0) {
        const feet = contact(g, k);
        ctx.save();
        ctx.translate(man.x + man.recoilX, -man.y - feet.y * k);
        ctx.scale(feet.width * k / 2, feet.height * k / 2);
        ctx.globalAlpha = manOpacity * .12;
        const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        shade.addColorStop(0, isLight ? '#665c54' : '#20293c');
        shade.addColorStop(1, isLight ? 'rgba(102,92,84,0)' : 'rgba(32,41,60,0)');
        ctx.fillStyle = shade;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }

      // Chunks & Powder
      ctx.save();
      if (isLight) snowShadow();
      for (const p of chunks) {
        if (p.a <= .02) continue;
        ctx.save(); ctx.globalAlpha = Math.min(1, p.a);
        ctx.translate(p.x, -p.y); ctx.rotate(p.rz);
        ctx.fillStyle = snowGradient(-p.sy, p.sy, isLight);
        ctx.beginPath();
        roundRectPath(-p.sx, -p.sy, p.sx * 2, p.sy * 2, Math.min(p.sx, p.sy) * .65);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      for (const q of powder) {
        if (q.a <= .02) continue;
        const size = q.size * spriteScale();
        ctx.globalAlpha = Math.min(1, q.a) * (isLight ? .98 : .85);
        ctx.drawImage(flakeSprite, q.x - size / 2, -q.y - size / 2, size, size);
      }

      // Falling Flakes
      const nf = (isReducedMotion || !state.showFlakes) ? 0 : Math.round(maxFlakes() * [0, .28, .62, 1][state.level]);
      for (let i = 0; i < nf; i++) {
        const { x, y, diameter, alpha } = flakeStyle(flakes[i]);
        if (!alpha) continue;
        ctx.globalAlpha = alpha * (isLight ? .98 : .85);
        ctx.drawImage(flakeSprite, x - diameter / 2, y - diameter / 2, diameter, diameter);
      }
      ctx.globalAlpha = 1;
    }

    return {
      isWebGL: false,
      resize, applyTheme() {}, render, createCapMesh(_cap) {}, disposeCapMesh(_cap) {},
      dispose() { canvas.width = canvas.height = 0; },
      info: () => ({ triangles: 0, calls: 0 })
    };
  }

  // =========================================================================
  // SIMULATION STEP (TIME-BASED DELTA TIME)
  // =========================================================================
  function isIdle() {
    if (atDock !== wantsDock || manOpacity < 1) return false;
    if (state.showFlakes && state.level > 0) return false;
    if (state.intro.active || expectTimer > 0 || reactionTimer > 0 || man.waveTimer > 0) return false;
    if (postHitWaveTimer > 0 || lookAroundTimer > 0 || man.blink < 1) return false;
    if (!mouseSeen && marbleHasPoint && atDock && renderedGrowth() > .05) return false;
    if (capsMoving || hasActiveParticles) return false;
    if (Math.abs(man.targetGrowth - man.growth) > .005) return false;
    if (Math.abs(man.angle) > .004 || Math.abs(man.angVel) > .01) return false;
    if (Math.abs(man.scarfAngle) > .004 || Math.abs(man.scarfVel) > .01) return false;
    if (Math.abs(man.nodAngle) > .004 || Math.abs(man.nodVel) > .01) return false;
    if (Math.abs(man.lookY) > .004 || Math.abs(man.targetLookY) > .004) return false;
    if (Math.abs(man.armLift) > .004 || Math.abs(man.armLiftVel) > .01) return false;
    if (Math.abs(man.recoilX) > .05 || Math.abs(man.recoilVel) > .1) return false;
    if (Math.abs(man.squash) > .004 || Math.abs(man.squashVel) > .01) return false;
    if (Math.abs(man.gazeX - targetGazeX) > .004 || Math.abs(man.gazeVelX) > .01) return false;
    if (Math.abs(man.gazeY - targetGazeY) > .004 || Math.abs(man.gazeVelY) > .01) return false;
    if (Math.abs(man.headTilt - targetHeadTilt) > .003 || Math.abs(man.headTiltVel) > .01) return false;
    return true;
  }

  function liveTarget(dt) {
    if (mouseSeen) {
      if (mouseInside) mouseIdleTime += dt;
      return mouseInside && mouseIdleTime <= MOUSE_REST_SEC;
    }
    if (!getGazePoint || !atDock || !wantsDock) {
      marbleHasPoint = false;
      return false;
    }
    gazePollCooldown -= dt;
    marbleRestTime += dt;
    if (gazePollCooldown <= 1e-9) {
      gazePollCooldown = GAZE_POLL_INTERVAL;
      const pt = getGazePoint();
      marbleHasPoint = Boolean(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y));
      if (marbleHasPoint) {
        marbleClientX = pt.x;
        marbleClientY = pt.y;
        if (Math.hypot(pt.x - marbleRestX, pt.y - marbleRestY) > MARBLE_REST_PX) {
          marbleRestX = pt.x;
          marbleRestY = pt.y;
          marbleRestTime = 0;
        }
      }
    }
    return marbleHasPoint;
  }

  function aimAtTarget(g) {
    const hY = lerp(lerp(36, 47.4, smoothstep(1, 2, g)), 59.4, smoothstep(2, 3, g));
    const k = man.scale * lerp(.16, 1, smoothstep(0, .9, g));
    const lean = .66 * Math.tanh(man.angle / .66);
    const headX = stageLeft + man.x + man.recoilX - Math.sin(lean) * hY * k;
    const headY = stageTop - man.y - Math.cos(lean) * hY * k;
    const dx = (mouseSeen ? mouseClientX : marbleClientX) - headX;
    const dy = (mouseSeen ? mouseClientY : marbleClientY) - headY;
    gazeDirection(dx, dy, GAZE_SCALE_PX, tmpGaze);
    targetGazeX = tmpGaze.x;
    targetGazeY = tmpGaze.y;
  }

  function stepIdleGesture(dt, adult) {
    nextLookAroundIn -= dt;
    if (adult) nextIdleWaveIn -= dt;
    if (adult && nextIdleWaveIn <= 0) {
      nextIdleWaveIn = randomRange(IDLE_WAVE_MIN, IDLE_WAVE_MAX);
      nextLookAroundIn = Math.max(nextLookAroundIn, 3);
      startWave(WAVE_DURATION, 'idle', false);
      return;
    }
    if (nextLookAroundIn <= 0) {
      nextLookAroundIn = randomRange(LOOK_AROUND_MIN, LOOK_AROUND_MAX);
      lookAroundTimer = 1e-6;
    }
    if (lookAroundTimer <= 0) return;
    lookAroundTimer += dt;
    lookAroundPose(lookAroundTimer, LOOK_AROUND_DURATION, tmpLook);
    targetGazeX = tmpLook.gazeX;
    targetGazeY = tmpLook.gazeY;
    targetHeadTilt = tmpLook.tilt;
    if (lookAroundTimer >= LOOK_AROUND_DURATION) lookAroundTimer = 0;
  }

  function stepExpression(dt) {
    const g = renderedGrowth();
    const live = g > .05 && liveTarget(dt);
    targetGazeX = targetGazeY = targetHeadTilt = 0;
    // A phone's marble is always there: once it rests, he keeps an eye on it between gestures.
    const resting = live && !mouseSeen && marbleRestTime > MARBLE_REST_SEC;
    const idle = g >= 1.5 && (!live || resting) && !state.intro.active && expectTimer <= 0 &&
      reactionTimer <= 0 && postHitWaveTimer <= 0 && man.waveTimer <= 0 &&
      atDock === wantsDock && manOpacity >= 1;
    if (idle) stepIdleGesture(dt, g >= 2.5);
    else lookAroundTimer = 0;
    if (live && lookAroundTimer <= 0 && man.waveTimer <= 0) aimAtTarget(g);

    stepDamped(man.gazeX, man.gazeVelX, targetGazeX, GAZE_SMOOTH_TIME, dt, tmpDamp);
    man.gazeX = tmpDamp.value;
    man.gazeVelX = tmpDamp.velocity;
    stepDamped(man.gazeY, man.gazeVelY, targetGazeY, GAZE_SMOOTH_TIME, dt, tmpDamp);
    man.gazeY = tmpDamp.value;
    man.gazeVelY = tmpDamp.velocity;
    stepDamped(man.headTilt, man.headTiltVel, targetHeadTilt, GAZE_SMOOTH_TIME, dt, tmpDamp);
    man.headTilt = tmpDamp.value;
    man.headTiltVel = tmpDamp.velocity;
    gazePose(man.gazeX, man.gazeY, tmpPose);
    man.headYaw = clamp(man.lookY + tmpPose.yaw, -.38, .38);
    man.headPitch = clamp(man.nodAngle + tmpPose.pitch, -.22, .16 + .08 * smoothstep(2, 3, g));
    man.eyeX = tmpPose.eyeX;
    man.eyeY = man.headPitch > .16
      ? Math.min(tmpPose.eyeY, Math.max(0, GAZE_EYE_Y_MAX - (man.headPitch - .16) * 15))
      : tmpPose.eyeY;
    man.glintX = tmpPose.glintX;
    man.glintY = tmpPose.glintY;
    man.headRoll = Math.sin(state.el * 1.1) * .022 - man.angVel * .012 + man.headTilt;
    const bl = state.el % 4.3;
    man.blink = bl < .16 ? Math.abs(bl / .08 - 1) : 1;
    const sway = Math.sin(state.el * 1.4) * .03 - man.angVel * .02;
    man.leftLift = man.armLift + man.waveAngle - sway;
    man.rightLift = man.armLift * .12 + sway;
  }

  function step(dt) {
    state.el += dt;
    if (atDock !== wantsDock) {
      manOpacity = Math.max(0, manOpacity - dt / .18);
      if (!manOpacity) {
        atDock = wantsDock;
        placeMan();
      }
    } else {
      manOpacity = Math.min(1, manOpacity + dt / .18);
    }

    // 1. Intro choreography (~4.35s: baby -> child -> adult -> wave)
    if (state.intro.active) {
      state.intro.t += dt;
      const t = state.intro.t;
      const goal = state.level;
      if (goal <= 0) {
        state.intro.active = false;
        man.targetGrowth = 0;
      } else if (t < .75) {
        man.targetGrowth = lerp(.1, 1.0, smoothstep(0, .75, t));
      } else if (goal <= 1) {
        man.targetGrowth = 1.0;
        state.intro.active = false;
      } else if (t < 2.05) {
        man.targetGrowth = lerp(1.0, 2.0, smoothstep(.85, 2.05, t));
      } else if (goal <= 2) {
        man.targetGrowth = 2.0;
        state.intro.active = false;
      } else if (t < 3.35) {
        man.targetGrowth = lerp(2.0, 3.0, smoothstep(2.15, 3.35, t));
      } else {
        man.targetGrowth = 3.0;
        if (man.waveTimer <= 0 && t < 3.55 && expectTimer <= 0 && reactionTimer <= 0) {
          man.waveDuration = 1.05;
          man.waveTimer = 1.05;
          waveSource = 'intro';
          man.nodVel += 3.2;
        }
        if (t >= state.intro.dur) { state.intro.active = false; man.targetGrowth = state.level; }
      }
    }

    // 2. Snow caps smooth growth / melting
    let anyCapMoving = false;
    for (const cap of caps) {
      let changed = false;
      for (let i = 0; i <= cap.segs; i++) {
        if (cap.cool[i] > 0) { cap.cool[i] -= dt; anyCapMoving = true; continue; }
        const want = capTargetHeight(cap, i);
        const diff = want - cap.h[i];
        if (Math.abs(diff) > .02) {
          const rate = diff > 0 ? (state.intro.active ? 1.4 : .34) : .95;
          cap.h[i] += diff * Math.min(1, dt * rate);
          changed = true;
          anyCapMoving = true;
        }
      }
      if (changed) cap.dirty = true;
    }
    capsMoving = anyCapMoving;

    // 3. Snowman morphing & damped physics
    const gRate = state.intro.active ? 4.2 : 2.1;
    man.growth += (man.targetGrowth - man.growth) * Math.min(1, dt * gRate);

    if (!firstAdultWaved && renderedGrowth() >= 2.5 && !state.intro.active) {
      firstAdultWaved = true;
      if (expectTimer <= 0 && reactionTimer <= 0) startWave(WAVE_DURATION, 'first', false);
    }
    const g = man.growth;
    const kSpring = g < 1.5 ? 26 : g < 2.5 ? 52 : 80;
    const cDamp = g < 1.5 ? 2.4 : g < 2.5 ? 4.3 : 6.4;
    man.angVel += (-kSpring * man.angle - cDamp * man.angVel) * dt;
    man.angle += man.angVel * dt;

    const scarfAcc = -38 * (man.scarfAngle + man.angle * .85) - 3.6 * man.scarfVel - man.angVel * 5.2;
    man.scarfVel += scarfAcc * dt;
    man.scarfAngle = clamp(man.scarfAngle + man.scarfVel * dt, -1.15, 1.15);

    man.nodVel += (-55 * man.nodAngle - 7.5 * man.nodVel) * dt;
    man.nodAngle += man.nodVel * dt;
    man.targetLookY *= Math.max(0, 1 - dt * 1.4);
    man.lookY += (man.targetLookY - man.lookY) * Math.min(1, dt * 6);

    // The native button click runs before React launches the strike in the same event.
    if (dt > 0 && expectTimer <= 0) postHitWaveArmed = false;
    if (reactionTimer > 0) reactionTimer = Math.max(0, reactionTimer - dt);
    if (waveCooldown > 0) waveCooldown = Math.max(0, waveCooldown - dt);
    if (expectTimer > 0) {
      expectTimer = Math.max(0, expectTimer - dt);
      if (expectTimer === 0) postHitWaveArmed = false;
    }
    const wantLift = expectingHighFive && expectTimer > 0 ? 1.2 : 0;
    man.armLiftVel += (68 * (wantLift - man.armLift) - 9.5 * man.armLiftVel) * dt;
    man.armLift = clamp(man.armLift + man.armLiftVel * dt, -.15, 1.5);

    man.recoilVel += (-90 * man.recoilX - 11 * man.recoilVel) * dt;
    man.recoilX += man.recoilVel * dt;
    man.squashVel += (-110 * man.squash - 12 * man.squashVel) * dt;
    man.squash += man.squashVel * dt;

    if (postHitWaveTimer > 0) {
      postHitWaveTimer = Math.max(0, postHitWaveTimer - dt);
      if (postHitWaveTimer === 0 && expectTimer <= 0 && atDock === wantsDock) {
        startWave(WAVE_DURATION, 'click', true);
      }
    }
    if (man.waveTimer > 0) {
      man.waveTimer = Math.max(0, man.waveTimer - dt);
      man.waveAngle = man.waveTimer > 0
        ? waveEnvelope(man.waveDuration - man.waveTimer, man.waveDuration)
        : 0;
      if (man.waveTimer === 0) waveSource = '';
    } else {
      man.waveAngle = 0;
    }

    stepExpression(dt);
    updateManButton();

    // 4. Chunks (gravity, air drag, dock landing, fade)
    let activeP = false;
    const dockFloorY = -state.dockRect.y;
    const dragC = Math.exp(-1.2 * dt);
    for (let i = 0; i < MAX_CHUNKS; i++) {
      const p = chunks[i];
      if (p.a <= 0) continue;
      if (!p.landed) {
        p.vy -= 580 * dt;
        p.vx *= dragC;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        p.rx += p.vr * dt; p.ry += p.vr * .7 * dt; p.rz += p.vr * .5 * dt;
        const overDock = p.x >= state.dockRect.x + 8 && p.x <= state.dockRect.x + state.dockRect.w - 8;
        if (overDock && p.vy < 0 && p.y <= dockFloorY + 2 && p.y >= dockFloorY - 18) {
          p.y = dockFloorY + 2;
          if (Math.abs(p.vy) > 95) { p.vy = -p.vy * .22; p.vx *= .5; }
          else { p.vy = 0; p.vx = 0; p.landed = 1; }
        } else if (p.y < -state.H + 4) {
          p.y = -state.H + 4; p.vy = 0; p.vx *= .3; p.landed = 1;
        }
      }
      p.a -= dt * (p.landed ? .75 : .38);
      if (p.a > .01) activeP = true;
    }

    // 5. Fine Powder (high drag, soft drift & fade)
    const dragP = Math.exp(-3.4 * dt);
    for (let i = 0; i < MAX_POWDER; i++) {
      const q = powder[i];
      if (q.a <= 0) continue;
      q.vy -= 130 * dt;
      q.vx *= dragP; q.vy *= Math.exp(-1.5 * dt);
      q.x += (q.vx + Math.sin(state.el * 2 + i) * 8) * dt;
      q.y += q.vy * dt;
      q.a -= dt * .72;
      if (q.a > .02) activeP = true;
    }
    hasActiveParticles = activeP;

    // 6. Falling Flakes
    if (!isReducedMotion && state.showFlakes && state.level > 0 && state.H > 0) {
      const speedMul = [0, .75, 1.0, 1.25][state.level];
      const nf = maxFlakes();
      for (let i = 0; i < nf; i++) {
        const f = flakes[i];
        f.x += (Math.sin(state.el * .9 + f.w) * f.amp * dt) / Math.max(1, state.W);
        f.y += (f.s * speedMul * dt) / Math.max(1, state.H);
        if (f.y > 1.03) { f.y = -.03; f.x = Math.random(); }
        if (f.x < -.02) f.x = 1.02; else if (f.x > 1.02) f.x = -.02;
      }
    }
  }

  // =========================================================================
  // BOOTSTRAP, LOOP & LIFECYCLE
  // =========================================================================
  function drawFrame() {
    if (!started || document.hidden || !rendererApi || disposed) return;
    try {
      rendererApi.render();
      fading?.render();
    } catch {
      onFailure('render error');
      return;
    }
    if (!firstFrameFired) {
      firstFrameFired = true;
      onFirstFrame?.();
    }
  }

  function clearWakeTimer() {
    if (wakeTimer !== null) {
      clearTimeout(wakeTimer);
      wakeTimer = null;
    }
  }

  function scheduleWakeTimer() {
    clearWakeTimer();
    if (disposed || isReducedMotion || !started || document.hidden || state.showFlakes) return;
    const rg = renderedGrowth();
    if (rg <= .05) return;
    const isMouseHold = mouseSeen && mouseInside && mouseIdleTime <= MOUSE_REST_SEC;
    if (!isMouseHold && (rg < 1.5 || (!mouseSeen && marbleHasPoint))) return;
    const delaySec = isMouseHold
      ? Math.max(.05, MOUSE_REST_SEC - mouseIdleTime + .02)
      : Math.min(Math.max(.1, nextLookAroundIn), rg >= 2.5 ? Math.max(.1, nextIdleWaveIn) : Infinity);
    if (!Number.isFinite(delaySec)) return;
    wakeTimer = setTimeout(() => {
      wakeTimer = null;
      if (disposed || isReducedMotion || !started || document.hidden || state.showFlakes) return;
      if (isMouseHold) {
        if (mouseSeen && mouseInside) mouseIdleTime = MOUSE_REST_SEC + .02;
      } else {
        nextLookAroundIn = Math.max(0, nextLookAroundIn - delaySec);
        if (renderedGrowth() >= 2.5) nextIdleWaveIn = Math.max(0, nextIdleWaveIn - delaySec);
      }
      resumeLoop();
    }, Math.round(delaySec * 1000));
  }

  function loop(now) {
    if (!running || disposed) return;
    rafId = requestAnimationFrame(loop);
    if (document.hidden) { pauseLoop(false); return; }
    const minInterval = isIdle() ? 31.5 : 15.5;
    if (last && now - last < minInterval) return;
    const dt = last ? Math.min(.045, Math.max(0, (now - last) / 1000)) : 0;
    last = now;
    step(dt);
    drawFrame();
    if (!state.showFlakes && isIdle()) pauseLoop(true);
  }

  function pauseLoop(scheduleNext = false) {
    // A measurement while asleep must not push the pending wake-up back.
    if (scheduleNext && !running && wakeTimer !== null) return;
    running = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (scheduleNext) scheduleWakeTimer();
    else clearWakeTimer();
  }

  function resumeLoop() {
    if (disposed || isReducedMotion || !started || document.hidden) return;
    clearWakeTimer();
    if (running) return;
    running = true;
    last = 0;
    rafId = requestAnimationFrame(loop);
  }

  function start() {
    if (disposed) return;
    started = true;
    if (isReducedMotion) {
      drawFrame();
      return;
    }
    resumeLoop();
  }

  function stop() {
    started = false;
    clearTimeout(fadeTimer);
    fading?.dispose();
    fading = null;
    // No frames run while stopped, so finish any snowman fade now.
    finishMove();
    reactionTimer = 0;
    expectTimer = 0;
    postHitWaveArmed = false;
    postHitWaveTimer = 0;
    lookAroundTimer = 0;
    mouseInside = false;
    pauseLoop(false);
  }

  // Initial dimensions for renderer pixel ratio & shadow map sizing
  const initRect = stage.getBoundingClientRect();
  stageLeft = initRect.left; stageTop = initRect.top;
  state.W = initRect.width; state.H = initRect.height;

  // The simulation, listeners and button have one owner throughout. Only
  // the renderer changes, so even a strike during warmup transfers exactly.
  let rendererApi = init2DFallback();
  if (!rendererApi) return null;
  let candidate = null;
  let fading = null;
  let fadeTimer = 0;

  async function prepare3d(THREE, context, signal) {
    const startTime = performance.now();
    candidate = initWebGL(THREE, context.canvas, context);
    await candidate.compile(signal, startTime);
  }

  function swap() {
    if (disposed || !candidate) return;
    candidate.resize(state.W, state.H);
    for (const cap of caps) candidate.createCapMesh(cap);
    candidate.applyTheme();
    shadowDirty = true;
    candidate.render();
    fading = rendererApi;
    rendererApi = candidate;
    candidate = null;
    fadeTimer = window.setTimeout(() => {
      fading?.dispose();
      fading = null;
    }, 300);
  }

  function fallback() {
    clearTimeout(fadeTimer);
    const gpu = candidate || (rendererApi.isWebGL ? rendererApi : null);
    candidate = null;
    try {
      if (rendererApi.isWebGL) {
        rendererApi = fading || init2DFallback();
        fading = null;
        rendererApi.resize(state.W, state.H);
        rendererApi.render();
      }
    } finally {
      for (const cap of caps) cap.mesh = null;
      gpu?.dispose();
    }
  }

  const main = stage.querySelector?.('.site-stage');
  let observedPanel = null;
  const panelObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(clipPanel);
  const mounts = typeof MutationObserver === 'undefined' ? null : new MutationObserver(clipPanel);
  function onEntrance(event) {
    if (event.target.matches('.site-view--home') &&
        (event.animationName === 'siteRise' || event.animationName === 'siteFadeUp')) measureLayout();
  }
  function onLogoLoad(event) {
    if (event.target.matches?.('.site-brand-pill .site-logo-img.is-visible')) measureLayout();
  }
  stage.addEventListener('load', onLogoLoad, true);
  if (main) {
    main.addEventListener('animationend', onEntrance);
    main.addEventListener('animationcancel', onEntrance);
    mounts?.observe(main, { childList: true });
    main.addEventListener('animationend', clipPanel);
  }

  updateLayout();
  // Initial cap fill (snowman stays hidden until playIntro or showAdult)
  for (const c of caps) {
    const mul = isReducedMotion ? 1 : .85;
    for (let i = 0; i <= c.segs; i++) c.h[i] = capTargetHeight(c, i) * mul;
    c.dirty = true;
  }
  updateManButton();

  /** @param {PointerEvent} event */
  function onPointerMove(event) {
    if (disposed || isReducedMotion || !started || document.hidden) return;
    if (event.pointerType !== 'mouse') return;
    const x = event.clientX;
    const y = event.clientY;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (!mouseSeen || !mouseInside || x !== mouseClientX || y !== mouseClientY) {
      mouseSeen = true;
      mouseInside = true;
      mouseClientX = x;
      mouseClientY = y;
      mouseIdleTime = 0;
      resumeLoop();
    }
  }

  /** @param {PointerEvent} event */
  function onPointerOut(event) {
    if (disposed || event.pointerType !== 'mouse') return;
    if (event.relatedTarget === null && mouseInside) {
      mouseInside = false;
      if (started && !isReducedMotion && !document.hidden) resumeLoop();
    }
  }

  /** @param {PointerEvent} event */
  function onPointerLeave(event) {
    if (disposed || event.pointerType !== 'mouse') return;
    if (mouseInside) {
      mouseInside = false;
      if (started && !isReducedMotion && !document.hidden) resumeLoop();
    }
  }

  function onWindowBlur() {
    if (disposed || !mouseInside) return;
    mouseInside = false;
    if (started && !isReducedMotion && !document.hidden) resumeLoop();
  }

  /** @param {PointerEvent} event */
  function onStagePointerDown(event) {
    if (disposed || isReducedMotion || !started || document.hidden) return;
    if (event.pointerType === 'touch') {
      mouseSeen = false;
      mouseInside = false;
      gazePollCooldown = 0;
    }
    resumeLoop();
  }

  /** @param {PointerEvent} event */
  function onManPointerEnter(event) {
    if (disposed || isReducedMotion || !started || document.hidden) return;
    if (event.pointerType !== 'mouse') return;
    if (!wantsDock || !atDock || renderedGrowth() < 2.5) return;
    if (state.intro.active || expectTimer > 0 || reactionTimer > 0 || postHitWaveTimer > 0) return;
    if (man.waveTimer > 0 || waveCooldown > 0) return;
    startWave(WAVE_DURATION, 'hover', true);
  }

  function onManClick() {
    if (disposed || isReducedMotion || !started || document.hidden) return;
    if (!wantsDock || !atDock || renderedGrowth() < 2.5) return;
    if (expectTimer > 0 || postHitWaveTimer > 0) return;
    const canInterruptHover = man.waveTimer > 0 && waveSource === 'hover';
    if (waveCooldown > 0 && !canInterruptHover) return;
    postHitWaveArmed = true;
    if (!state.intro.active && man.waveTimer <= 0) {
      startWave(WAVE_DURATION, 'click', true);
    }
  }

  stage.addEventListener('pointerdown', onStagePointerDown, true);
  addEventListener('resize', measureLayout);
  addEventListener('pointermove', onPointerMove, { passive: true });
  addEventListener('pointerout', onPointerOut, { passive: true });
  addEventListener('blur', onWindowBlur, { passive: true });
  document.documentElement?.addEventListener('pointerleave', onPointerLeave, { passive: true });
  manButton?.addEventListener('pointerenter', onManPointerEnter, { passive: true });
  manButton?.addEventListener('click', onManClick);
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureLayout) : null;
  if (ro) {
    if (stage) ro.observe(stage);
    if (dock && dock !== stage) ro.observe(dock);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    resetBubble();
    stop();
    stage.removeEventListener('pointerdown', onStagePointerDown, true);
    removeEventListener('resize', measureLayout);
    removeEventListener('pointermove', onPointerMove);
    removeEventListener('pointerout', onPointerOut);
    removeEventListener('blur', onWindowBlur);
    document.documentElement?.removeEventListener('pointerleave', onPointerLeave);
    manButton?.removeEventListener('pointerenter', onManPointerEnter);
    manButton?.removeEventListener('click', onManClick);
    ro?.disconnect();
    mounts?.disconnect();
    panelObserver?.disconnect();
    stage.removeEventListener('load', onLogoLoad, true);
    main?.removeEventListener('animationend', onEntrance);
    main?.removeEventListener('animationcancel', onEntrance);
    main?.removeEventListener('animationend', clipPanel);
    clearTimeout(fadeTimer);
    clearWakeTimer();
    fading?.dispose();
    candidate?.dispose();
    rendererApi?.dispose?.();
    rendererApi = null;
    caps.length = 0;
    if (manButton && manBtnCache.hidden !== true) {
      manBtnCache.hidden = true;
      manButton.hidden = true;
    }
  }

  // These run inside the marble's input/render callbacks. A snow error
  // must never escape into the base scene's first-frame checks.
  function guard(action) {
    return (...args) => {
      try {
        action(...args);
      } catch {
        onFailure('interaction error');
      }
    };
  }

  return {
    prepare3d, swap, fallback,
    busy: () => !firstFrameFired || state.intro.active || expectTimer > 0 || reactionTimer > 0 ||
      postHitWaveTimer > 0 || waveSource === 'hover' || waveSource === 'click',
    hitDock: guard(hitDock),
    expectHit: guard(expectHit),
    shake: guard(shake),
    setTheme,
    setLevel,
    setManVisible,
    setShowFlakes,
    setReducedMotion,
    playIntro,
    showAdult,
    start,
    stop,
    measure: measureLayout,
    dispose,
    info: () => rendererApi?.info?.() ?? { triangles: 0, calls: 0 },
    debug: {
      man,
      state,
      caps,
      advance(sec, dt = 1 / 60) {
        if (!started || disposed || document.hidden || isReducedMotion || !(dt > 0) || !Number.isFinite(sec)) return;
        for (let i = 0; i * dt < sec; i++) step(Math.min(dt, sec - i * dt));
        shadowDirty = true;
        drawFrame();
      }
    }
  };
}
