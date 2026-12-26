import { useEffect, useRef, useState } from 'react';
import {
  type ActiveWeatherGlassState,
  IrregularLightningController,
  SeismicTremorController,
  WEATHER_GLASS_EVENT,
  WEATHER_GLASS_STATE_EVENT,
  type WeatherGlassPresetId,
  getActiveWeatherGlassState,
  getStoredWeatherGlassEnabled,
  hasLightningWeather,
  resolveAppGlassPreset,
} from '../../utils/weatherSimulationEngine.ts';
import { detectSoftwareWebGlFromContext } from '../../utils/webglCapabilities.ts';
import {
  MAX_GLASS_MASK_RECTS,
  collectPaneMaskRects,
  createPaneMaskWatcher,
} from '../../utils/weatherParticleLayout.ts';
import {
  createMotionLoopGate,
  prefersReducedMotion,
  subscribeReducedMotion,
} from '../../utils/reducedMotion.ts';

const PRESET_TO_SHADER_ID: Record<WeatherGlassPresetId, number> = {
  clear: 0,
  cloudy: 1,
  rain: 2,
  sunshower: 3,
  thunderstorm: 4,
  dry_lightning: 5,
  mud_rain: 6,
  sleet: 7,
  snow: 8,
  coldwave: 9,
  heatwave: 10,
  typhoon: 11,
  earthquake: 12,
};

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;

varying vec2 vUv;

uniform float uTime;
uniform vec2 uRectSize;
uniform float uRadius;
uniform float uPreset;
uniform float uDark;
uniform float uLightning;
uniform float uTremor;
uniform float uMaskCount;
uniform vec4 uMaskRects[16];

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  float n = sin(dot(p, vec2(41.0, 289.0)));
  return fract(vec2(262144.0, 32768.0) * n);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise2(p);
    p *= 2.03;
    a *= 0.5;
  }
  return v;
}

// Signed distance to rounded rectangle in pixel space
float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

// Procedural glass rain droplets & downward sliding rivulets
vec2 rainDropletLayer(vec2 px, float scale, float speed, float t) {
  vec2 aspect = vec2(2.1, 1.0);
  vec2 uv = px / scale;
  uv.y -= t * speed * 0.28;
  vec2 gv = fract(uv * aspect) - 0.5;
  vec2 id = floor(uv * aspect);

  float n = hash21(id);
  float dropT = t * speed + n * 6.2831;
  float w = (px.y / max(40.0, uRectSize.y)) * 8.0;
  float x = (n - 0.5) * 0.52;
  x += (0.35 - abs(x)) * sin(3.0 * w) * pow(sin(w), 6.0) * 0.35;
  float y = -sin(dropT + sin(dropT + sin(dropT) * 0.45)) * 0.36;
  vec2 dropPos = (gv - vec2(x, y)) / aspect;
  float drop = smoothstep(0.13, 0.025, length(dropPos));

  // Trailing micro-beads behind the sliding droplet
  vec2 trailPos = (gv - vec2(x, t * speed * 0.25)) / aspect;
  trailPos.y = (fract(trailPos.y * 7.0) - 0.5) / 7.0;
  float trail = smoothstep(0.055, 0.012, length(trailPos)) * smoothstep(y - 0.02, y + 0.35, gv.y);
  float spec = smoothstep(0.07, 0.01, length(dropPos - vec2(-0.028, 0.032)));
  return vec2(clamp(drop + trail * 0.55, 0.0, 1.0), spec);
}

// Radiating 6-fold dendritic frost lattice from glass perimeter inward
float dendriticFrost(vec2 uv, vec2 px, float edgeDist, float intensity, float t) {
  float borderSpan = min(uRectSize.x, uRectSize.y) * (0.28 + intensity * 0.26);
  float edgeMask = 1.0 - smoothstep(0.0, max(12.0, borderSpan), edgeDist);
  if (edgeMask <= 0.002) return 0.0;

  // Polar-like 6-fold angular crystalline branches
  vec2 centered = (uv - 0.5) * vec2(uRectSize.x / max(1.0, uRectSize.y), 1.0);
  float ang = atan(centered.y, centered.x);
  float spokes = abs(cos(ang * 3.0 + fbm(px * 0.022) * 2.4));
  float fineBranch = abs(sin((px.x * 0.09 + px.y * 0.09) + fbm(px * 0.055) * 5.0));
  float crystalTex = fbm(px * 0.045 + vec2(spokes * 1.4, fineBranch * 1.2));
  float dendrite = smoothstep(0.42, 0.86, crystalTex * 0.68 + spokes * 0.22 + fineBranch * 0.18);
  float sparkle = pow(hash21(floor(px * 0.35) + floor(t * 1.4)), 14.0);
  return clamp(edgeMask * (0.45 + dendrite * 0.72) + edgeMask * sparkle * 0.6, 0.0, 1.0);
}

// Hairline stress crack lines near glass corners (earthquake)
float stressCracks(vec2 px) {
  vec2 c1 = px - vec2(uRectSize.x * 0.08, uRectSize.y * 0.14);
  vec2 c2 = px - vec2(uRectSize.x * 0.92, uRectSize.y * 0.86);
  float a1 = atan(c1.y, c1.x);
  float a2 = atan(c2.y, c2.x);
  float r1 = length(c1);
  float r2 = length(c2);
  float n1 = noise2(vec2(a1 * 3.2, r1 * 0.035));
  float n2 = noise2(vec2(a2 * 3.2, r2 * 0.035));
  float ray1 = smoothstep(0.95, 0.995, abs(sin(a1 * 4.5 + n1 * 2.1))) * smoothstep(95.0, 4.0, r1);
  float ray2 = smoothstep(0.955, 0.995, abs(sin(a2 * 5.0 + n2 * 2.3))) * smoothstep(82.0, 4.0, r2);
  return clamp(ray1 + ray2, 0.0, 1.0);
}

void main() {
  vec2 px = vUv * uRectSize;
  vec2 halfSize = uRectSize * 0.5;
  float r = min(uRadius, min(halfSize.x, halfSize.y));
  float dist = sdRoundedBox(px - halfSize, halfSize, r);
  if (dist > 0.5) discard;

  float aaMask = 1.0 - smoothstep(-1.0, 0.5, dist);
  if (uMaskCount > 0.5) {
    vec2 topDownPx = vec2(px.x, uRectSize.y - px.y);
    float wordDist = 1e4;
    for (int i = 0; i < 16; i++) {
      if (float(i) >= uMaskCount - 0.5) break;
      vec4 mr = uMaskRects[i];
      vec2 mCenter = (mr.xy + mr.zw) * 0.5;
      vec2 mHalf = (mr.zw - mr.xy) * 0.5;
      if (mHalf.x > 0.0 && mHalf.y > 0.0) {
        float mSdf = sdRoundedBox(topDownPx - mCenter, mHalf, min(4.0, min(mHalf.x, mHalf.y)));
        wordDist = min(wordDist, mSdf);
      }
    }
    // Clear over the words, then a wide fade: a hard border shows as a box on frosted dark panes.
    float fadePx = clamp(min(uRectSize.x, uRectSize.y) * 0.25, 4.0, 14.0);
    aaMask *= smoothstep(0.0, fadePx, wordDist);
  }
  float edgeDist = max(0.0, -dist);
  float rimMask = 1.0 - smoothstep(0.0, 2.2, edgeDist);
  float topBevel = (1.0 - smoothstep(0.0, 10.0, uRectSize.y - px.y)) * 0.35;

  int mode = int(uPreset + 0.5);
  vec3 col = vec3(1.0);
  float alpha = 0.0;

  // Base ultra-clean Apple HIG glass rim sheen
  vec3 baseRim = mix(vec3(1.0), vec3(0.84, 0.9, 1.0), uDark);
  col = baseRim;
  alpha = rimMask * mix(0.24, 0.18, uDark) + topBevel * mix(0.14, 0.09, uDark);

  if (mode == 1) {
    // Cloudy: soft diffused cool overcast mist
    float mist = fbm(px * 0.014 + vec2(uTime * 0.06, 0.0));
    col = mix(col, vec3(0.88, 0.92, 0.97), 0.7);
    alpha += mist * 0.12;
  } else if (mode == 2) {
    // Rain: cool refractive beads + sliding rivulets
    vec2 d1 = rainDropletLayer(px, 52.0, 1.05, uTime);
    vec2 d2 = rainDropletLayer(px + vec2(17.0, 9.0), 34.0, 0.72, uTime * 0.85);
    float dropMask = clamp(d1.x + d2.x * 0.65, 0.0, 1.0);
    float spec = clamp(d1.y + d2.y * 0.7, 0.0, 1.0);
    col = mix(vec3(0.76, 0.88, 1.0), vec3(1.0), spec);
    alpha = max(alpha, dropMask * mix(0.32, 0.42, uDark) + spec * 0.45);
  } else if (mode == 3) {
    // Sunshower: vivid golden god-ray sweep + rainbow bevel dispersion + sunlit beads
    vec2 d1 = rainDropletLayer(px, 58.0, 0.88, uTime);
    float ray = pow(max(0.0, sin((vUv.x * 1.6 - vUv.y * 0.9) * 3.2 + uTime * 0.25)), 4.0);
    float rainbowT = clamp(vUv.x * 1.15 - vUv.y * 0.35 + 0.1, 0.0, 1.0);
    vec3 prism = 0.5 + 0.5 * cos(6.28318 * (rainbowT + vec3(0.0, 0.33, 0.67)));
    vec3 sunCol = mix(vec3(1.0, 0.91, 0.66), prism, 0.38);
    col = mix(sunCol, vec3(1.0, 0.98, 0.88), d1.y);
    alpha = max(alpha, ray * 0.20 + rimMask * 0.34 + d1.x * 0.28 + d1.y * 0.52);
  } else if (mode == 4) {
    // Thunderstorm: heavy slanted rain droplets + irregular lightning flash illumination
    vec2 windPx = vec2(px.x + px.y * 0.22, px.y);
    vec2 d1 = rainDropletLayer(windPx, 44.0, 1.55, uTime);
    vec2 d2 = rainDropletLayer(windPx + vec2(11.0, 23.0), 28.0, 1.1, uTime);
    float dropMask = clamp(d1.x + d2.x * 0.7, 0.0, 1.0);
    float spec = clamp(d1.y + d2.y, 0.0, 1.0);
    vec3 stormCol = mix(vec3(0.68, 0.78, 0.96), vec3(0.94, 0.96, 1.0), clamp(spec + uLightning, 0.0, 1.0));
    col = stormCol;
    alpha = max(alpha, dropMask * 0.38 + spec * 0.44 + uLightning * (0.28 + rimMask * 0.45));
  } else if (mode == 5) {
    // Dry Lightning: crystal-dry glass (ZERO droplets) catching irregular electric rim flashes
    vec3 boltCol = vec3(0.84, 0.88, 1.0);
    float electricSweep = uLightning * (0.16 + rimMask * 0.68 + topBevel * 0.42);
    col = mix(col, boltCol, clamp(uLightning * 0.9, 0.0, 1.0));
    alpha = max(alpha, electricSweep);
  } else if (mode == 6) {
    // Mud Rain (황사비): compound silk-dust amber film + swirling dust + muddy ochre droplets
    float dustVeil = fbm(px * 0.018 + vec2(-uTime * 0.34, uTime * 0.08));
    vec2 d1 = rainDropletLayer(vec2(px.x + px.y * 0.14, px.y), 48.0, 1.0, uTime);
    vec3 ochreFilm = vec3(0.79, 0.62, 0.34);
    vec3 muddyRim = vec3(0.62, 0.45, 0.22);
    col = mix(ochreFilm, muddyRim, d1.x * 0.75);
    col = mix(col, vec3(0.98, 0.90, 0.72), d1.y * 0.65);
    alpha = max(alpha, dustVeil * 0.24 + d1.x * 0.36 + d1.y * 0.28);
  } else if (mode == 7) {
    // Sleet (진눈깨비): mixed sliding cold rain streaks + frosty slush beads
    vec2 d1 = rainDropletLayer(vec2(px.x + px.y * 0.18, px.y), 46.0, 1.25, uTime);
    float frostRim = dendriticFrost(vUv, px, edgeDist, 0.28, uTime);
    float slushSpecks = smoothstep(0.76, 0.93, noise2(px * 0.14 + vec2(0.0, -uTime * 1.4)));
    col = mix(vec3(0.82, 0.92, 1.0), vec3(0.97, 0.99, 1.0), clamp(frostRim + slushSpecks + d1.y, 0.0, 1.0));
    alpha = max(alpha, d1.x * 0.32 + slushSpecks * 0.26 + frostRim * 0.34 + d1.y * 0.32);
  } else if (mode == 8) {
    // Snow: Antigravity-grade radiating dendritic perimeter frost + soft snowflakes
    float frost = dendriticFrost(vUv, px, edgeDist, 0.56, uTime);
    float flake = smoothstep(0.84, 0.97, noise2(px * 0.075 + vec2(sin(uTime * 0.5), -uTime * 0.85)));
    col = mix(vec3(0.88, 0.95, 1.0), vec3(1.0), clamp(frost * 0.7 + flake, 0.0, 1.0));
    alpha = max(alpha, frost * 0.46 + flake * 0.24);
  } else if (mode == 9) {
    // Coldwave: intense arctic radiating dendritic frost lattice
    float frost = dendriticFrost(vUv, px, edgeDist, 0.95, uTime);
    col = mix(vec3(0.72, 0.89, 1.0), vec3(0.96, 0.99, 1.0), frost);
    alpha = max(alpha, frost * 0.62);
  } else if (mode == 10) {
    // Heatwave: warm solar mirage shimmer + golden top glare
    float shimmer = sin(px.y * 0.08 - uTime * 3.8 + fbm(px * 0.03) * 4.0) * 0.5 + 0.5;
    col = vec3(1.0, 0.82, 0.44);
    alpha = max(alpha, topBevel * 0.42 + shimmer * 0.10);
  } else if (mode == 11) {
    // Typhoon: high-velocity wind-sheared rain sheets & storm mist
    vec2 galePx = vec2(px.x * 0.55 + px.y * 0.82, px.y * 0.85 - px.x * 0.35);
    vec2 d1 = rainDropletLayer(galePx, 36.0, 2.35, uTime);
    float streak = smoothstep(0.68, 0.94, noise2(vec2(galePx.x * 0.016 - uTime * 4.2, galePx.y * 0.11)));
    col = mix(vec3(0.70, 0.82, 0.96), vec3(0.95, 0.98, 1.0), clamp(d1.y + streak * 0.5, 0.0, 1.0));
    alpha = max(alpha, d1.x * 0.38 + streak * 0.34 + rimMask * 0.26);
  } else if (mode == 12) {
    // Earthquake: corner stress fractures + fine airborne dust sheen
    float cracks = stressCracks(px);
    float dust = fbm(px * 0.025 + vec2(uTime * 0.14, uTime * 0.26));
    col = mix(vec3(0.88, 0.82, 0.74), vec3(1.0, 0.96, 0.92), cracks);
    alpha = max(alpha, cracks * (0.48 + uTremor * 0.32) + dust * 0.14);
  }

  gl_FragColor = vec4(col, clamp(alpha * aaMask, 0.0, 0.78));
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function initGlResources(gl: WebGLRenderingContext) {
  const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return undefined;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return undefined;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return undefined;
  }

  const quadBuffer = gl.createBuffer();
  if (!quadBuffer) {
    gl.deleteProgram(program);
    return undefined;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW
  );

  const aPos = gl.getAttribLocation(program, 'aPos');
  const uTime = gl.getUniformLocation(program, 'uTime');
  const uRectSize = gl.getUniformLocation(program, 'uRectSize');
  const uRadius = gl.getUniformLocation(program, 'uRadius');
  const uPreset = gl.getUniformLocation(program, 'uPreset');
  const uDark = gl.getUniformLocation(program, 'uDark');
  const uLightning = gl.getUniformLocation(program, 'uLightning');
  const uTremor = gl.getUniformLocation(program, 'uTremor');
  const uMaskCount = gl.getUniformLocation(program, 'uMaskCount');
  const uMaskRects = gl.getUniformLocation(program, 'uMaskRects[0]');
  return {
    program,
    quadBuffer,
    aPos,
    uTime,
    uRectSize,
    uRadius,
    uPreset,
    uDark,
    uLightning,
    uTremor,
    uMaskCount,
    uMaskRects,
  };
}

/**
 * v2.0 Interactive WebGL Scissor Glass Overlay.
 * Uses ONE single viewport-wide WebGL canvas with `gl.SCISSOR_TEST` to render
 * weather-reactive optical glass shaders strictly clipped to DOM surfaces marked
 * with `[data-weather-glass="true"]` (Bottom Tab Bar, Weather Dynamic Island,
 * Weather Capsule, and Weather Glass Live Preview swatch).
 */
export default function WeatherGlassScissorOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [glassState, setGlassState] = useState<ActiveWeatherGlassState>(() => ({
    ...getActiveWeatherGlassState(),
    enabled: getStoredWeatherGlassEnabled(),
  }));

  useEffect(() => {
    const onState = (ev: Event) => {
      const detail = (ev as CustomEvent<ActiveWeatherGlassState>).detail;
      if (detail) {
        setGlassState({ ...detail });
      }
    };
    const onToggle = (ev: Event) => {
      const enabled = Boolean((ev as CustomEvent<boolean>).detail);
      setGlassState((prev) => ({ ...prev, enabled }));
    };
    window.addEventListener(WEATHER_GLASS_STATE_EVENT, onState);
    window.addEventListener(WEATHER_GLASS_EVENT, onToggle);
    return () => {
      window.removeEventListener(WEATHER_GLASS_STATE_EVENT, onState);
      window.removeEventListener(WEATHER_GLASS_EVENT, onToggle);
    };
  }, []);

  const stateRef = useRef<ActiveWeatherGlassState>(glassState);
  const wakeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    stateRef.current = glassState;
    wakeRef.current?.();
  }, [glassState]);
  const resolvedPreset = resolveAppGlassPreset(glassState.glassPreset);
  const clearWeather = resolvedPreset === 'clear';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;
    if (!glassState.enabled || clearWeather) return undefined;

    if (document.documentElement.getAttribute('data-vibrancy-fallback') === 'solid') {
      return undefined;
    }

    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: 'default',
    });
    if (!gl) return undefined;

    const isSoftwareGl = detectSoftwareWebGlFromContext(gl);
    let resources = initGlResources(gl);
    if (!resources) return undefined;

    const lightningCtrl = new IrregularLightningController();
    const seismicCtrl = new SeismicTremorController();

    let disposed = false;
    let rafId = 0;
    let stillRafId = 0;
    let lastTs = performance.now();
    let elapsedSec = prefersReducedMotion() ? 1.25 : 0;
    let lastDrawTs = 0;
    const targets = new Map<
      HTMLElement,
      {
        radius: number;
        style: CSSStyleDeclaration;
        occluded: boolean;
        maskCount: number;
        maskData: Float32Array;
      } | null
    >();
    let targetsDirty = true;
    let occlusionDirty = true;
    let lastOcclusionCheckTs = -Infinity;

    const scheduleStillFrame = () => {
      if (disposed || !resources || stillRafId) return;
      stillRafId = window.requestAnimationFrame((now) => {
        stillRafId = 0;
        if (disposed || !resources) return;
        drawFrame(now, true);
      });
    };

    const maskWatcher = createPaneMaskWatcher({
      onDirty: (pane) => {
        occlusionDirty = true;
        if (motionGateRef.current?.isReduced() && targets.has(pane)) {
          scheduleStillFrame();
        }
      },
    });

    const discoveryObserver = new MutationObserver((entries) => {
      let sawDiscovery = false;
      for (const entry of entries) {
        if (entry.type === 'childList' || entry.attributeName === 'data-weather-glass') {
          targetsDirty = true;
          occlusionDirty = true;
          sawDiscovery = true;
        } else if (entry.attributeName === 'data-weather-glass-radius') {
          const el = entry.target as HTMLElement;
          const prev = targets.get(el);
          if (prev) {
            targets.set(el, { ...prev, radius: -1 });
            maskWatcher.markDirty(el);
            occlusionDirty = true;
            sawDiscovery = true;
          }
        }
      }
      if (sawDiscovery && motionGateRef.current?.isReduced()) {
        scheduleStillFrame();
      }
    });
    discoveryObserver.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-weather-glass', 'data-weather-glass-radius'],
    });
    document.fonts?.ready?.then(() => {
      if (!disposed) {
        maskWatcher.markAllDirty();
        occlusionDirty = true;
      }
    }).catch(() => {});

    const syncTargets = () => {
      const nodes = document.querySelectorAll<HTMLElement>('[data-weather-glass="true"]');
      for (const el of targets.keys()) {
        if (!el.isConnected || el.dataset.weatherGlass !== 'true') {
          maskWatcher.unregister(el);
          targets.delete(el);
        }
      }
      for (const el of nodes) {
        if (targets.has(el)) continue;
        targets.set(el, null);
        maskWatcher.register(el);
      }
      targetsDirty = false;
      occlusionDirty = true;
    };
    let dpr = Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2);
    let viewW = Math.max(1, canvas.clientWidth || window.innerWidth);
    let viewH = Math.max(1, canvas.clientHeight || window.innerHeight);
    let originX = 0;
    let originY = 0;

    const syncSize = () => {
      const canvasRect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2);
      viewW = Math.max(1, canvasRect.width || canvas.clientWidth || window.innerWidth);
      viewH = Math.max(1, canvasRect.height || canvas.clientHeight || window.innerHeight);
      originX = canvasRect.left;
      originY = canvasRect.top;
      const targetW = Math.min(2560, Math.round(viewW * dpr));
      const targetH = Math.min(2560, Math.round(viewH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      occlusionDirty = true;
      if (motionGateRef.current?.isReduced()) {
        scheduleStillFrame();
      }
    };
    const motionGateRef: { current: ReturnType<typeof createMotionLoopGate> | null } = {
      current: null,
    };
    syncSize();

    const drawFrame = (now: number, stillFrame: boolean) => {
      if (disposed || !resources) return;
      const {
        program,
        quadBuffer,
        aPos,
        uTime,
        uRectSize,
        uRadius,
        uPreset,
        uDark,
        uLightning,
        uTremor,
        uMaskCount,
        uMaskRects,
      } = resources;

      if (!stillFrame && isSoftwareGl && now - lastDrawTs < 85) return;
      lastDrawTs = now;

      const dt = stillFrame ? 0 : Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
      lastTs = now;
      if (!stillFrame) elapsedSec += dt;

      const cur = stateRef.current;
      const activePreset = resolveAppGlassPreset(cur.glassPreset);
      const presetId = PRESET_TO_SHADER_ID[activePreset] ?? 0;

      const lightningVal =
        !stillFrame && hasLightningWeather(activePreset)
          ? lightningCtrl.step(dt, activePreset === 'dry_lightning').flashIntensity
          : 0;
      const tremorState =
        !stillFrame && activePreset === 'earthquake' ? seismicCtrl.step(dt, false) : null;

      // Measure the canvas box each frame so Chrome address bar motion stays pixel-locked.
      const liveCanvasRect = canvas.getBoundingClientRect();
      if (
        Math.abs(liveCanvasRect.width - viewW) > 0.5 ||
        Math.abs(liveCanvasRect.height - viewH) > 0.5 ||
        Math.abs(liveCanvasRect.left - originX) > 0.5 ||
        Math.abs(liveCanvasRect.top - originY) > 0.5
      ) {
        syncSize();
      }

      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      if (targetsDirty) syncTargets();
      if (!targets.size) return;

      const checkOcclusion = occlusionDirty || now - lastOcclusionCheckTs >= 500;
      if (checkOcclusion) {
        occlusionDirty = false;
        lastOcclusionCheckTs = now;
      }

      gl.useProgram(program);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.SCISSOR_TEST);

      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      gl.uniform1f(uTime, elapsedSec);
      gl.uniform1f(uPreset, presetId);
      gl.uniform1f(uDark, cur.isDark ? 1.0 : 0.0);
      gl.uniform1f(uLightning, lightningVal);
      gl.uniform1f(uTremor, tremorState ? tremorState.intensity : 0.0);

      const scaleX = canvas.width / Math.max(1, viewW);
      const scaleY = canvas.height / Math.max(1, viewH);

      for (const [el, cached] of targets) {
        // Scroll and CSS transforms can move surfaces without a resize.
        const rect = el.getBoundingClientRect();
        if (
          rect.width < 12 ||
          rect.height < 12 ||
          rect.bottom <= originY ||
          rect.top >= originY + viewH ||
          rect.right <= originX ||
          rect.left >= originX + viewW
        ) {
          continue;
        }
        // The computed style object stays live during opacity transitions.
        const style = cached?.style ?? window.getComputedStyle(el);
        let radiusPx = cached?.radius ?? -1;
        let occluded = cached?.occluded ?? false;
        let maskCount = cached?.maskCount ?? 0;
        let maskData = cached?.maskData;
        if (checkOcclusion && typeof document.elementFromPoint === 'function') {
          const cx = rect.left + rect.width * 0.5;
          const cy = rect.top + rect.height * 0.5;
          if (cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight) {
            const hit = document.elementFromPoint(cx, cy);
            occluded = Boolean(hit && hit !== el && !el.contains(hit));
          } else {
            occluded = false;
          }
        }
        const wasDirty = maskWatcher.consumeDirty(el);
        const needsMaskMeasure = !maskData || wasDirty;
        if (radiusPx < 0 || needsMaskMeasure) {
          if (radiusPx < 0) {
            const attrRadius = Number(el.getAttribute('data-weather-glass-radius'));
            const cssRadius = Number.parseFloat(style.borderTopLeftRadius || '20');
            radiusPx = Number.isFinite(attrRadius) && attrRadius > 0
              ? attrRadius
              : Number.isFinite(cssRadius)
                ? cssRadius
                : 20;
          }
          if (needsMaskMeasure) {
            const measured = collectPaneMaskRects(el);
            maskCount = Math.min(MAX_GLASS_MASK_RECTS, measured.length);
            maskData = new Float32Array(MAX_GLASS_MASK_RECTS * 4);
            for (let m = 0; m < maskCount; m += 1) {
              const mr = measured[m];
              maskData[m * 4] = mr.left;
              maskData[m * 4 + 1] = mr.top;
              maskData[m * 4 + 2] = mr.right;
              maskData[m * 4 + 3] = mr.bottom;
            }
          }
          targets.set(el, { radius: radiusPx, style, occluded, maskCount, maskData: maskData! });
        } else if (checkOcclusion && cached && cached.occluded !== occluded) {
          targets.set(el, { radius: radiusPx, style, occluded, maskCount, maskData: maskData! });
        }
        if (
          occluded ||
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          Number(style.opacity) < 0.05
        ) {
          continue;
        }

        const jx = tremorState ? tremorState.offsetX * 0.45 : 0;
        const jy = tremorState ? tremorState.offsetY * 0.45 : 0;
        const localLeft = rect.left - originX;
        const localBottom = rect.bottom - originY;
        const sx = Math.round((localLeft + jx) * scaleX);
        const sy = Math.round((viewH - (localBottom + jy)) * scaleY);
        const sw = Math.max(1, Math.round(rect.width * scaleX));
        const sh = Math.max(1, Math.round(rect.height * scaleY));

        gl.viewport(sx, sy, sw, sh);
        gl.scissor(sx, sy, sw, sh);
        gl.uniform2f(uRectSize, rect.width, rect.height);
        gl.uniform1f(uRadius, radiusPx);
        gl.uniform1f(uMaskCount, maskCount);
        if (uMaskRects && maskData) {
          gl.uniform4fv(uMaskRects, maskData);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      gl.disable(gl.SCISSOR_TEST);
    };

    const render = (now: number) => {
      rafId = 0;
      if (disposed || !resources || document.hidden || motionGate.isReduced()) {
        motionGate.notifyLoopStopped();
        return;
      }
      drawFrame(now, false);
      if (!disposed && resources && !document.hidden && !motionGate.isReduced() && !rafId) {
        rafId = window.requestAnimationFrame(render);
      } else {
        motionGate.notifyLoopStopped();
      }
    };

    const motionGate = createMotionLoopGate({
      isReduced: prefersReducedMotion(),
      canAnimate: () => !disposed && Boolean(resources) && !document.hidden,
      drawStill: () => {
        if (stillRafId) {
          window.cancelAnimationFrame(stillRafId);
          stillRafId = 0;
        }
        if (elapsedSec <= 0) elapsedSec = 1.25;
        drawFrame(performance.now(), true);
      },
      startLoop: () => {
        if (rafId || disposed || !resources) return;
        lastTs = performance.now();
        rafId = window.requestAnimationFrame(render);
      },
      stopLoop: () => {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
    });
    motionGateRef.current = motionGate;

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      resources = undefined;
      if (stillRafId) {
        window.cancelAnimationFrame(stillRafId);
        stillRafId = 0;
      }
      motionGate.notifyLoopStopped();
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
    const syncVisibility = () => {
      motionGate.sync();
    };
    const onContextRestored = () => {
      resources = initGlResources(gl);
      syncSize();
      motionGate.sync({ drawIfReduced: true });
    };
    const unsubscribeReducedMotion = subscribeReducedMotion((nextReduced) => {
      motionGate.setReduced(nextReduced);
    });
    wakeRef.current = () => {
      if (motionGate.isReduced()) {
        scheduleStillFrame();
      }
    };

    // A page or sheet that scrolls moves whole panes; the still frame has to follow.
    const onAnyScroll = () => {
      if (!motionGate.isReduced()) return;
      // No later frame corrects a stale cover check, so this one has to run it.
      occlusionDirty = true;
      scheduleStillFrame();
    };
    document.addEventListener('scroll', onAnyScroll, { capture: true, passive: true });
    window.addEventListener('resize', syncSize);
    window.visualViewport?.addEventListener('resize', syncSize);
    window.visualViewport?.addEventListener('scroll', syncSize);
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    document.addEventListener('visibilitychange', syncVisibility);
    motionGate.sync({ drawIfReduced: true });

    return () => {
      wakeRef.current = null;
      unsubscribeReducedMotion();
      document.removeEventListener('visibilitychange', syncVisibility);
      document.removeEventListener('scroll', onAnyScroll, { capture: true });
      discoveryObserver.disconnect();
      maskWatcher.disconnect();
      disposed = true;
      motionGate.dispose();
      if (stillRafId) window.cancelAnimationFrame(stillRafId);
      window.removeEventListener('resize', syncSize);
      window.visualViewport?.removeEventListener('resize', syncSize);
      window.visualViewport?.removeEventListener('scroll', syncSize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      if (resources) {
        gl.deleteBuffer(resources.quadBuffer);
        gl.deleteProgram(resources.program);
      }
    };
  }, [glassState.enabled, clearWeather]);

  if (!glassState.enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-weather-scissor-glass-canvas="true"
      data-weather-glass-preset={resolvedPreset}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        zIndex: 10025,
        pointerEvents: 'none',
        display: clearWeather ? 'none' : 'block',
      }}
    />
  );
}
