/* The iNVTRY cloth logo as one part that a page mounts over its still picture. See README.md.
     const logo = mount(host, { base: '/logo3d/' });
   The host holds the still pictures (first paint, and what stays where 3D cannot or should not run); this file adds a canvas in the same place.
   Frames are drawn only while something moves, the logo is on screen and the tab is in front. */
import { Logo } from './render.js';
import { SPEED } from './ripple.js';
import { RODY } from './shapes.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/* time and frames go through here */
const clock = { now: () => performance.now(), raf: f => requestAnimationFrame(f), caf: id => cancelAnimationFrame(id) };
const SLOW = 'invtry-logo3d-slow', remembered = () => { try { return sessionStorage.getItem(SLOW) === '1'; } catch (e) { return false; } };

/* the host's own small line (.l3d-hint) that the clothes can be touched: from the first moving picture until somebody has touched them, once for this browser; one soft swing goes with it */
const TOUCHED = 'invtry-logo3d-touched'; let greeted = false, known = null;

export function mount(el, opt = {}) {
const mqStill = matchMedia('(prefers-reduced-motion: reduce)'), mqDark = matchMedia('(prefers-color-scheme: dark)'), root = document.documentElement;
const view = el.querySelector('.l3d-view') || el, ac = new AbortController(), sig = { signal: ac.signal }, on = (t, f, o) => el.addEventListener(t, f, Object.assign({}, sig, o));
const base = opt.base === undefined ? 'assets/' : opt.base, play = opt.interactive !== false, B = Object.assign({ x: 40, y: 66 }, opt.bleed);
const hint = play ? el.querySelector('.l3d-hint') : null;
if (hint && known === null) { try { known = localStorage.getItem(TOUCHED) === '1'; } catch (e) { known = false; } }
const learnt = () => { if (!hint || known) return; known = true; hint.classList.remove('on'); try { localStorage.setItem(TOUCHED, '1'); } catch (e) { } };
const say = (code, name) => { if (opt.onSay) opt.onSay(code, name); };
const want = Object.assign({ rain: 0, snow: 0, wind: 0 }, opt.weather);
/* the ground: opt.dark, or the page's own <html data-theme>, or the system's */
const themed = () => root.dataset.theme ? root.dataset.theme === 'dark' : mqDark.matches;
let dark = opt.dark === undefined ? themed() : !!opt.dark;
let logo = null, canvas = null, dead = false, building = false, shown = false, held = false, frozen = false, raf = 0, last = 0, onScreen = false, whole = false, gone = false;
let lastMove = 0, lastTouch = -1e9, sel = -1;
const S = { yaw: 0, pitch: 0, vy: 0, vp: 0, ty: 0, tp: 0, drag: false, keyT: 0 };
const F = { n: 0, t: 0, fps: 0, slow: 0, crawl: 0, top: Math.min(window.devicePixelRatio || 1, opt.maxPixelRatio || 2), pr: 1, trial: 0, capped: false, from: 0, sim: 0, leave: 0, calm: 0 }; F.pr = F.top;
const BREATHE = 20000, RETURN = 6000;
const status = m => { if (api.status !== m) { api.status = m; if (opt.onStatus) opt.onStatus(m); } };

/* ---------- ground ---------- */
function paint() {
  const g = dark ? 'dark' : 'light'; el.dataset.ground = g;
  if (!logo || !logo.ready) return;
  const has = Array.isArray(logo.paints[g]); if (!has) { shown = false; el.classList.remove('is-live'); }       /* the other ground's still shows until its painting is here */
  ground().catch(() => { });
}
/* painted names the ground that is really on the clothes: a request that a later one has overtaken sets nothing */
async function ground() {
  const l = logo, g = dark ? 'dark' : 'light';
  if (await l.setGround(g === 'dark') && logo === l) { l.painted = g; once(); wake(); request(); }
}

/* ---------- live or still ---------- */
const canLive = () => !dead && !gone && !held && !mqStill.matches;
function mode() {
  if (!canLive()) { stop(); el.classList.remove('is-live', 'dragging', 'on-cloth'); hint?.classList.remove('on'); if (canvas && canvas.parentNode) canvas.remove(); shown = false; status(gone ? 'gone' : 'still'); }
  else start();
}
function fail() { dead = true; if (logo) { const l = logo; logo = null; try { l.dispose(); } catch (e) { } } mode(); }
function stop() { if (raf) { clock.caf(raf); raf = 0; } }
const boxOf = () => { const r = el.getBoundingClientRect(), k = r.width / 1120; return { w: Math.round((1140 + 2 * B.x) * k), h: Math.round((394 + 2 * B.y) * k) }; };
async function start() {
  if (!canLive() || !onScreen || document.visibilityState !== 'visible') return;
  if (logo && logo.ready) { if (!canvas.parentNode) { view.append(canvas); wake(); } if (!logo.painted) ground().catch(() => { }); request(); return; }
  if (building) return;
  building = true; status('loading');
  let l = null;
  try {
    const z = opt.quality === 'small' || opt.quality === 'large' ? opt.quality[0] : boxOf().w * F.top / 1220 > 1.15 ? 'l' : 's', small = z === 's';
    canvas = document.createElement('canvas'); canvas.setAttribute('aria-hidden', 'true');
    l = new Logo(canvas, { small, bleed: B.x, back: opt.back, atlas: `${base}lines-${z}.webp`, paint: g => `${base}paint-${g}-${z}.webp`, free: g => `${base}free-${g}-${z}.webp`, wash: `${base}wash.webp` });
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); if (logo) fail(); });
    l.dark = dark; l.noWater = !opt.water; l.noFall = opt.fall === false; logo = l; view.append(canvas); fit();
    await l.build();                                   /* built in slices; the still picture stays up until the first frame */
    if (gone) { l.dispose(); return; }
    l.ripple.onEmit = opt.onRipple || null; l.weather.set(want);
    building = false;
    if (!canLive()) return;
    if (!canvas.parentNode) view.append(canvas);       /* taken out while it was being built (less motion switched on and off) */
    fit(); await ground();
  } catch (e) { building = false; if (!gone) { logo = l; fail(); } else if (l) l.dispose(); }
}
function fit() { if (!logo || gone) return; const b = boxOf(); if (b.w > 0 && b.h > 0) logo.size(b.w, b.h, F.pr); }
/* a new size empties the canvas: while frozen, the same pose is drawn once more */
function once() { if (!frozen || !shown || !logo || !logo.ready || !canLive()) return; try { logo.render(); } catch (e) { fail(); } }
const ro = new ResizeObserver(() => { fit(); once(); request(); }); ro.observe(el);
const io = new IntersectionObserver(es => { for (const e of es) { onScreen = e.isIntersecting; whole = e.intersectionRatio > 0.75; } if (onScreen) { wake(); start(); } else stop(); }, { threshold: [0, 0.1, 0.8] }); io.observe(el);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { wake(); start(); } else stop(); }, sig);
mqStill.addEventListener('change', mode, sig);
let mo = null;
if (opt.dark === undefined) { const t = () => { const d = themed(); if (d !== dark) { dark = d; paint(); } }; mo = new MutationObserver(t); mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] }); mqDark.addEventListener('change', t, sig); }

/* ---------- frames ---------- */
function wake() { lastMove = clock.now(); }
function request() { if (!raf && logo && logo.ready && !frozen && canLive() && onScreen && document.visibilityState === 'visible') { last = 0; raf = clock.raf(frame); } }
/* slow frames: first fewer pixels (taken back when that does not help: the device itself runs at 30), then, under 20 a second for 3 s, the still picture for the rest of the visit */
function pace(gap, t) {
  if (!(gap > 0 && gap < 1000) || t - F.from < 1200) return true;
  F.n++; F.t += gap; if (F.t < 500) return true;
  const was = F.fps; F.fps = Math.round(F.n * 1000 / F.t); F.n = 0; F.t = 0;
  if (F.trial) { if (--F.trial === 0) { if (F.fps < F.before * 1.12) { F.pr = Math.min(F.top, F.pr + 0.5); F.capped = true; fit(); } } }
  else if (!F.capped) { F.slow = F.fps < 45 && was ? F.slow + 1 : 0; if (F.slow >= 2 && F.pr > 1) { F.slow = 0; F.before = F.fps; F.trial = 2; F.pr = Math.max(1, F.pr - 0.5); fit(); } }
  F.crawl = F.fps < 20 ? F.crawl + 1 : 0;
  if (F.crawl >= 6 && opt.fallback !== false && !F.leave) { F.leave = t; logo.world.home(); }
  return true;
}
function frame(t) {
  raf = 0;
  if (!logo || !logo.ready) return;
  const w = logo.world, gap = last ? t - last : 0, dt = last ? Math.min(0.25, gap / 1000) : 0; last = t;
  /* the whole logo turns on a spring */
  if (!S.drag && S.keyT && t > S.keyT) { S.keyT = 0; S.ty = S.tp = 0; }
  const k = S.drag ? 190 : 42, c = S.drag ? 26 : 9.5, vy0 = S.vy, ds = Math.min(dt, 0.05);
  S.vy += ((S.ty - S.yaw) * k - S.vy * c) * ds; S.yaw += S.vy * ds;
  S.vp += ((S.tp - S.pitch) * k - S.vp * c) * ds; S.pitch += S.vp * ds;
  const turning = Math.abs(S.ty - S.yaw) + Math.abs(S.tp - S.pitch) + Math.abs(S.vy) + Math.abs(S.vp) > 0.002;
  if (Math.abs(S.vy - vy0) > 0.002) for (let q = 0; q < 5; q++) w.nudge(q, 0, (S.vy - vy0) * -0.5);          /* turning the rail swings what hangs on it */
  /* back to the start by itself, a while after the last touch */
  if (!w.fingers.length && !w.returning && t - lastTouch > RETURN && !w.atHome()) w.home();
  const t0 = performance.now();
  if (dt) logo.advance(dt);                              /* the first frame is the still picture's own pose */
  F.sim += (performance.now() - t0 - F.sim) * 0.1;
  logo.yaw = S.yaw; logo.pitch = S.pitch;
  try { logo.render(); } catch (e) { fail(); return; }
  if (!shown) { if (logo.painted !== (dark ? 'dark' : 'light')) return; shown = true; F.from = t; F.n = F.t = 0; el.classList.add('is-live'); status('live'); }
  if (hint && !known && whole) { hint.classList.add('on'); if (!greeted) { greeted = true; api.nudge(0.8); } }
  const pr = F.pr; pace(gap, t); if (F.pr !== pr) { try { logo.render(); } catch (e) { fail(); return; } }          /* a new picture size empties the canvas: drawn again before it is shown */
  if (F.leave && !w.fingers.length && (w.atHome() && !turning || t - F.leave > 4000)) { held = true; try { sessionStorage.setItem(SLOW, '1'); } catch (e) { } mode(); return; }
  if (w.active || turning || S.drag || logo.busy) lastMove = t;
  if (F.leave || t - lastMove < BREATHE) raf = clock.raf(frame);                   /* the i keeps breathing for a while; then nothing is drawn */
  else { F.n = 0; F.t = 0; }
}

/* ---------- pointers ---------- */
const ptr = new Map();                                   /* pointer id -> { kind: 'cloth' | 'hanger' | 'turn', touch, t0, x0, y0, moved, claimed } */
let tapT = -1e9, tapX = 0, tapY = 0, hover = false, hoverPiece = null;
const rayOf = e => { const r = canvas.getBoundingClientRect(); return logo.rayAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); };
const live = () => logo && logo.ready && shown && !frozen && canLive();
if (play) {
function dropHover() { if (hover) { logo.world.up('hover'); hover = false; hoverPiece = null; logo.world.look = null; el.classList.remove('on-cloth'); } }
on('pointerdown', e => {
  if (!live() || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const w = logo.world, r = rayOf(e), now = clock.now();
  if (opt.touchRipple) place();                          /* the ring starts where the logo stands now */
  dropHover();
  const hit = w.down(e.pointerId, r.o, r.d, 'press');
  const P = { kind: hit ? (hit.hanger ? 'hanger' : 'cloth') : 'turn', touch: e.pointerType === 'touch', t0: e.timeStamp, x0: e.clientX, y0: e.clientY, moved: false, claimed: false };
  if (opt.touchRipple && hit && !hit.hanger) { const p = logo.spot(r.o[0] + r.d[0] * hit.t, r.o[1] + r.d[1] * hit.t); logo.ripple.emit(p[0], p[1], 0.5, true); }
  if (hit) { lastTouch = now; w.look = [r.o[0] + r.d[0] * hit.t, r.o[1] + r.d[1] * hit.t]; }
  else {
    /* empty stage: a second tap close to the first sends everything back to the start; a drag turns the logo */
    if (now - tapT < 380 && Math.hypot(e.clientX - tapX, e.clientY - tapY) < 36) { w.home(); lastTouch = now - RETURN; tapT = -1e9; } else { tapT = now; tapX = e.clientX; tapY = e.clientY; }
    if (opt.touchRipple) { const t = -r.o[2] / r.d[2], p = logo.spot(r.o[0] + r.d[0] * t, r.o[1] + r.d[1] * t); logo.ripple.emit(p[0], p[1], 0.72, true); }
    if (opt.turn === false || [...ptr.values()].some(p => p.kind === 'turn')) P.kind = 'none';
    else { S.drag = true; S.keyT = 0; P.sy = S.ty = S.yaw; P.sp = S.tp = S.pitch; }
  }
  ptr.set(e.pointerId, P);
  el.classList.add('dragging'); try { el.setPointerCapture(e.pointerId); } catch (err) { }
  wake(); request();
});
on('pointermove', e => {
  if (!live()) return;
  const w = logo.world, P = ptr.get(e.pointerId), now = clock.now();
  if (P) {
    if (Math.hypot(e.clientX - P.x0, e.clientY - P.y0) > 8) P.moved = true;
    if (P.kind === 'turn') { const wd = el.clientWidth || 1; S.ty = clamp(P.sy + (e.clientX - P.x0) / wd * 1.9, -0.62, 0.62); S.tp = clamp(P.sp + (e.clientY - P.y0) / wd * 1.2, -0.28, 0.28); }
    else if (P.kind !== 'none') { const r = rayOf(e); w.move(e.pointerId, r.o, r.d); lastTouch = now; if (P.kind === 'cloth') { const f = w.fingers.find(g => g.id === e.pointerId); if (f) w.look = [f.T[0], f.T[1]]; } }
  } else if (e.pointerType === 'mouse' && !ptr.size) {
    /* a mouse passing over brushes the cloth lightly */
    const r = rayOf(e), hit = w.pick(r.o, r.d), piece = hit && hit.piece ? hit.piece : null;
    el.classList.toggle('on-cloth', !!hit);
    if (piece !== hoverPiece) { dropHover(); if (piece && w.down('hover', r.o, r.d, 'hover')) { hover = true; hoverPiece = piece; } el.classList.toggle('on-cloth', !!hit); }
    else if (hover) w.move('hover', r.o, r.d);
    if (hover) lastTouch = now;
    const tz = -r.o[2] / r.d[2]; w.look = [r.o[0] + r.d[0] * tz, r.o[1] + r.d[1] * tz];
  } else return;
  wake(); request();
});
function release(e) {
  const P = ptr.get(e.pointerId); if (!P) return;
  ptr.delete(e.pointerId);
  if (logo && logo.ready) { logo.world.up(e.pointerId); if (![...ptr.values()].some(p => p.kind === 'cloth')) logo.world.look = null; }
  if (P.kind === 'turn') { S.drag = false; S.ty = S.tp = 0; } else if (P.kind !== 'none') lastTouch = clock.now();
  if (!ptr.size) el.classList.remove('dragging');
  if (e.type === 'pointerup' && P.kind !== 'none') learnt();          /* a swipe that scrolls the page ends in pointercancel */
  wake(); request();
}
on('pointerup', release); on('pointercancel', release); on('lostpointercapture', release);
on('pointerleave', e => { if (e.pointerType === 'mouse' && logo && logo.ready) { dropHover(); logo.world.look = null; request(); } });
/* touch: the page scrolls on a vertical swipe (touch-action: pan-y). A finger that rests on cloth or a hanger for a moment
   before it moves has taken hold: from then on its moves are ours in every direction. */
on('touchmove', e => {
  let hold = false;
  for (const P of ptr.values()) {
    if (!P.touch || P.kind === 'turn' || P.kind === 'none') continue;
    if (!P.decided) { P.decided = true; P.claimed = e.timeStamp - P.t0 >= 200; /* the finger's own time: a slow frame must not turn a swipe into a hold */ }
    if (P.claimed) hold = true;
  }
  if (hold && e.cancelable) e.preventDefault();
}, { passive: false });
on('contextmenu', e => { if (ptr.size) e.preventDefault(); });
on('dblclick', e => e.preventDefault());

/* ---------- keys ---------- */
const NAMES = ['N', 'V', 'T', 'R', 'Y'];
on('keydown', e => {
  if (!live()) return;
  const w = logo.world, now = clock.now();
  if (e.key >= '1' && e.key <= '5') { sel = +e.key - 1; w.nudge(sel, 0, -0.9); say('pick', NAMES[sel]); }
  else if (e.key === '0' || e.key === 'Home') { w.home(); lastTouch = now - RETURN; say('home'); }
  else if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { if (sel < 0) sel = 0; w.nudge(sel, e.key === 'ArrowLeft' ? -620 : 620); lastTouch = now; say('push', NAMES[sel]); }
  else {
    const d = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key];
    if (!d) return;
    S.ty = clamp(S.ty + d[0], -0.62, 0.62); S.tp = clamp(S.tp + d[1], -0.28, 0.28); S.keyT = now + 1600;
  }
  e.preventDefault(); learnt(); wake(); request();
});
}
/* the page scrolling under the logo stirs the clothes a little */
let sTop = window.scrollY;
window.addEventListener('scroll', () => {
  const d = window.scrollY - sTop; sTop = window.scrollY;
  if (live() && onScreen && Math.abs(d) > 1) { const a = clamp(d * 0.012, -0.9, 0.9); for (let q = 0; q < 5; q++) logo.world.nudge(q, 0, -a * (0.7 + 0.3 * Math.sin(q * 2.1))); wake(); request(); }
}, { passive: true, signal: ac.signal });

/* where the logo stands on the ripple's screen (the whole window), 0..1 across and up */
function place() { const r = (canvas && canvas.isConnected ? canvas : view).getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight; Object.assign(logo.ripple.frame, { u0: r.left / W, u1: r.right / W, v0: 1 - r.bottom / H, v1: 1 - r.top / H, aspect: W / H }); logo.placed = true; }
const api = {
  status: '',
  get live() { return !!live(); },
  /* true = dark ground. Only needed when opt.dark was given; otherwise <html data-theme> or the system's choice is followed */
  setGround(d) { if (!!d !== dark) { dark = !!d; paint(); } },
  /* { rain, snow, wind }, each 0 to 3; a name that is left out keeps its value */
  setWeather(o) { Object.assign(want, o); if (logo && logo.ready) { logo.weather.set(want); wake(); request(); } },
  /* a ring starts at u across, v up of the window (0..1), as the homepage's own ripple has it; the clothes ride on it */
  emit(u, v, strength = 0.72) { if (live()) { place(); logo.ripple.emit(u, v, strength); wake(); request(); } },
  /* how fast the page's own wave runs, in heights of the window per second across and up; without this the homepage's ring counts */
  setWaveSpeed(across, up) { if (logo && across > 0 && up > 0) logo.ripple.pace(clamp(SPEED / up, 0.25, 6), clamp(up / across, 0.25, 6)); },
  /* a gust for a moment: swings every garment once */
  nudge(a = 1) { if (live()) { for (let q = 0; q < 5; q++) logo.world.nudge(q, 0, 0.9 * a * (0.7 + 0.3 * Math.sin(q * 2.1))); wake(); request(); } },
  /* something rolled along the rod from a to b (0..1 across the host): the i watches it, and the garments whose hooks it went over swing, one after the other. Without a and b it has gone. */
  roll(a, b) {
    if (!logo?.world) return;                             /* not built yet: a fast reader is already past it */
    if (b === undefined) { logo.world.look = null; return; }
    const d = Math.sign(b - a); if (!d || !live()) return;
    logo.world.look = [b * 1120 - 562, RODY]; request();
    let hit = false; for (let q = 0; q < 5; q++) { const u = (logo.world.hangers[q].x + 562) / 1120; if ((u - a) * d > 0 && (u - b) * d <= 0) { logo.world.nudge(q, 90 * d, -3.6); logo.world.hangers[q].vth += 2.8 * d; hit = true; } }
    if (hit) { lastTouch = clock.now(); wake(); request(); }
  },
  get stats() { return { fps: F.fps, pixelRatio: F.pr, simMs: Math.round(F.sim * 100) / 100 }; },
  /* true = keep the last picture and draw nothing, for a page where something else needs the graphics chip for a while */
  freeze(v) { if (frozen === !!v) return; frozen = !!v; if (frozen) { stop(); hint?.classList.remove('on'); /* it does not answer a touch now */ } else { wake(); request(); } },
  pause() { held = true; mode(); }, resume() { held = false; mode(); },
  destroy() { if (gone) return; gone = true; stop(); ac.abort(); ro.disconnect(); io.disconnect(); if (mo) mo.disconnect(); el.classList.remove('is-live', 'dragging', 'on-cloth'); hint?.classList.remove('on'); if (canvas) canvas.remove(); if (logo && !building) logo.dispose(); else if (logo) { logo.gone = true; logo.renderer.forceContextLoss(); /* its files may take a while yet: the graphics chip is given back now, the rest when they are here */ } logo = null; status('gone'); }
};
/*@test*/
if (opt.fallback !== false && (remembered() || /** @type {any} */ (navigator).connection?.saveData)) held = true;
paint(); mode();
return api;
}
