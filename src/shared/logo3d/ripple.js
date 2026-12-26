/* The homepage's ripple, as one function that the picture and the clothes share.
   Same ring as evalAnalyticRipples() in the homepage's loginThreeScenes.ts: place in 0..1 across and up the screen, age 0..1
   over 2.1 s, radius 0.024 + 0.62 age, 58 waves. On the homepage: call emit() wherever it starts a burst, and set frame to
   where the logo sits on the screen; onEmit tells the homepage that a touched garment sent a ring back.
   A page whose wave runs at another speed sets slow (the ring lives and travels that much longer, with the same shape and the
   same strength on its way) and, where across and up differ, kx and ky. */
export const SPEED = 0.62 / 2.1;
export const RINGS = 20, LIFE = 2.1;
export class Ripple {
  constructor() { this.a = new Float32Array(RINGS * 4); this.next = 0; this.slow = 1; this.frame = { u0: 0, v0: 0, u1: 1, v1: 1, aspect: 2.5, kx: 1, ky: 1 }; this.onEmit = null; }
  emit(u, v, strength = 0.72, own = false) { const i = this.next * 4; this.a[i] = u; this.a[i + 1] = v; this.a[i + 2] = 0; this.a[i + 3] = strength; this.next = (this.next + 1) % RINGS; if (own && this.onEmit) this.onEmit(u, v, strength); }
  step(dt) { const a = this.a; for (let i = 0; i < RINGS; i++) if (a[i * 4 + 3] > 0) { a[i * 4 + 2] += dt / (LIFE * this.slow); if (a[i * 4 + 2] >= 1) a[i * 4 + 3] = 0; } }
  /* a page whose wave starts anew at another speed: rings of the old one are gone too */
  pace(slow, kx) { if (Math.abs(slow - this.slow) < 1e-4 && Math.abs(kx - this.frame.kx) < 1e-4) return; this.slow = slow; this.frame.kx = kx; this.a.fill(0); }
  get alive() { for (let i = 0; i < RINGS; i++) if (this.a[i * 4 + 3] > 0) return true; return false; }
  /* height and slope at a place; out = [h, du, dv] */
  at(u, v, out) {
    let h = 0, gx = 0, gy = 0; const a = this.a, as = this.frame.aspect * this.frame.kx, ky = this.frame.ky;
    for (let i = 0; i < RINGS * 4; i += 4) {
      const str = a[i + 3], age = a[i + 2]; if (str <= 0.001 || age >= 0.995) continue;
      const dx = (u - a[i]) * as, dy = (v - a[i + 1]) * ky, dist = Math.sqrt(dx * dx + dy * dy), bw = 0.036 + 0.059 * age, diff = dist - 0.024 - age * 0.62, iw = 1 / (bw * bw), q = diff * diff * iw;
      if (q > 14) continue;
      const t = Math.min(1, age / 0.04), amp = str * Math.pow(1 - age, 1.65) * t * t * (3 - 2 * t) * 0.24, env = Math.exp(-q), c = Math.cos(diff * 58), s = Math.sin(diff * 58);
      h += amp * env * c;
      if (dist > 0.0005) { const d = amp * env * (-58 * s - 2 * diff * iw * c) * 0.0115 / dist; gx += dx * d * this.frame.kx; gy += dy * d * ky; }
    }
    out[0] = h; out[1] = gx; out[2] = gy; return out;
  }
}
export const RIPPLE_GLSL = `
uniform vec4 uRings[${RINGS}]; uniform float uAspect;
vec3 rippleAt(vec2 suv) { float h = 0.0; vec2 g = vec2(0.0);
 for (int i = 0; i < ${RINGS}; i++) { vec4 w = uRings[i]; if (w.w <= 0.001 || w.z >= 0.995) continue;
  vec2 d = (suv - w.xy) * vec2(uAspect, 1.0); float dist = length(d), bw = mix(0.036, 0.095, w.z), diff = dist - 0.024 - w.z * 0.62, iw = 1.0 / (bw * bw); if (diff * diff * iw > 14.0) continue;
  float env = exp(-diff * diff * iw), amp = w.w * pow(max(0.0001, 1.0 - w.z), 1.65) * smoothstep(0.0, 0.04, w.z) * 0.24, c = cos(diff * 58.0), s = sin(diff * 58.0);
  h += amp * env * c; if (dist > 0.0005) g += d / dist * amp * env * (-58.0 * s - 2.0 * diff * iw * c) * 0.0115; }
 return vec3(h, g); }`;
