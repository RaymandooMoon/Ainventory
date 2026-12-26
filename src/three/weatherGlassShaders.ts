import * as THREE from 'three';
import {
  resolveWeatherGlassSurface,
  type WeatherSurfaceState,
} from '../utils/weatherSurfaceTheme.ts';

/**
 * Option B Global Single-Context Three.js Scissor Multi-Window Glass Weather Shader (v2.0)
 * (100% Self-Authored MIT Procedural GLSL — zero third-party non-commercial shader code)
 *
 * Modes (20 Live Weather + Disaster States):
 * - Mode 1: Rain family (Rain, Drizzle, Vivid Sunshower God-Rays + Rainbow Prism,
 *           Irregular-Bolt Thunderstorm, Compound Silk-Dust Mud Rain, Mixed Snow+Rain
 *           Melting Sleet, 45° Wind-Whipped Typhoon)
 * - Mode 2: Antigravity-Grade Creeping Hexagonal Dendritic Frost + Milky Ice Crust +
 *           Depth-of-Field Falling Snowflakes (Snow, Blizzard/Coldwave, Morning Frost)
 * - Mode 3: Yellow Dust — Main-Hero Silk-Wave Fluid Khaki Smog + Ultra-Fine Silt Shimmer
 *           (strictly color-separated from Golden Hour; zero oversized dot artifacts)
 * - Mode 4: Fog / Mist — Velvety Cool Silver-Ivory Silk Vapor Waves + Damp Edge Steam
 * - Mode 5: Radiant Golden Hour / Sunset — Bold 3-Stop Coral-Amber-Gold Rim + Volumetric
 *           God-Rays + Soft Optical Lens-Flare Bokeh
 * - Mode 6: Dry Lightning — Non-Periodic Forked Lightning Bolts & Electric Sheet Flashes
 *           on a Dry Charged Sky (zero raindrops)
 * - Mode 7: Earthquake — Irregular P-Wave/S-Wave Tremor Bursts + Corner Tempered-Glass
 *           Hairline Stress Cracks + Falling Dust Grit
 *
 * Strict Apple Silicon Metal / WebGL1-2 Guardrails:
 * - Zero negative-base exponent calls (multiplies only, never calls GLSL power built-in)
 * - Zero inverted smoothstep calls (always lo < hi)
 * - Zero ES3-only built-ins and zero unguarded atan(0,0)
 * - Strict premultiplied alpha output (0 <= RGB <= A)
 */

export interface WeatherGlassShaderUniforms {
  uTime: { value: number };
  uSize: { value: THREE.Vector2 };
  uRadii: { value: THREE.Vector4 }; // topRight, bottomRight, topLeft, bottomLeft (px)
  uSeedOffset: { value: number };
  uMode: { value: number }; // 0=off, 1=rain-family, 2=snow/frost, 3=dust, 4=fog, 5=golden/heat, 6=dry_lightning, 7=earthquake
  uIntensity: { value: number };
  uRainSpeed: { value: number };
  uIsLight: { value: number };
  uGlassAlpha: { value: number };
  uSunshower: { value: number };
  uDustOverlay: { value: number };
  uLightning: { value: number };
  uSleetFrost: { value: number };
  uTyphoon: { value: number };
  uSnowfall: { value: number };
  uFreezeDepth: { value: number };
  uCutoutRect: { value: THREE.Vector4 }; // left, top, right, bottom (px) — zeroed when disabled
  uCutoutRadii: { value: THREE.Vector4 }; // topRight, bottomRight, topLeft, bottomLeft (px)
  uMaskCount: { value: number };
  uMaskRects: { value: THREE.Vector4[] };
}

const WEATHER_GLASS_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const WEATHER_GLASS_FRAG = `
  precision highp float;

  varying vec2 vUv;

  uniform float uTime;
  uniform vec2 uSize;
  uniform vec4 uRadii;      // x: topRight, y: bottomRight, z: topLeft, w: bottomLeft
  uniform float uSeedOffset;
  uniform float uMode;
  uniform float uIntensity;
  uniform float uRainSpeed;
  uniform float uIsLight;
  uniform float uGlassAlpha;
  uniform float uSunshower;
  uniform float uDustOverlay;
  uniform float uLightning;
  uniform float uSleetFrost;
  uniform float uTyphoon;
  uniform float uSnowfall;
  uniform float uFreezeDepth;
  uniform vec4 uCutoutRect;
  uniform vec4 uCutoutRadii;
  uniform float uMaskCount;
  uniform vec4 uMaskRects[16];

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 hash32(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yzz) * p3.zyx);
  }

  // Smooth value noise for organic frost & silk fluid waves
  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float amp = 0.52;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.03 + vec2(17.1, 31.7);
      amp *= 0.5;
    }
    return v;
  }

  // Exact analytical 4-corner rounded rectangle SDF (Inigo Quilez)
  float sdRoundedBox4(vec2 p, vec2 b, vec4 r) {
    vec2 rr = (p.x > 0.0) ? r.xy : r.zw;
    float cornerR = (p.y > 0.0) ? rr.x : rr.y;
    vec2 q = abs(p) - b + vec2(cornerR);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - cornerR;
  }

  // =========================================================================
  // 1. IRREGULAR NON-PERIODIC LIGHTNING + FORKED BOLT REFLECTION ON GLASS
  // Works on BOTH dry sky (dry_lightning) and wet sky (thunderstorm / typhoon)
  // =========================================================================
  vec3 evalIrregularLightning(float t, vec2 vUvIn, float seedShift) {
    // Non-harmonic twin buckets prevent rhythmic repetition (random 1.5s..11s spacing)
    float totalFlash = 0.0;
    float boltGlow = 0.0;

    for (int b = 0; b < 2; b++) {
      float period = b == 0 ? 4.37 : 6.91;
      float phaseShift = b == 0 ? 0.0 : 2.13;
      float bucket = floor((t + phaseShift) / period);
      vec3 rnd = hash32(vec2(bucket * 1.37 + float(b) * 19.1, 73.9));

      // Gate: ~58% of buckets stay completely quiet for natural unpredictability
      if (rnd.x > 0.42) {
        float localT = fract((t + phaseShift) / period);
        float strikeCenter = 0.14 + rnd.y * 0.68;
        float dt = localT - strikeCenter;

        // Random single, double, or triple stuttering restrike flicker
        float s1 = exp(-(dt * dt) * 6800.0);
        float dt2 = dt - (0.022 + rnd.z * 0.018);
        float s2 = exp(-(dt2 * dt2) * 9200.0) * step(0.32, rnd.z) * 0.85;
        float dt3 = dt - (0.048 + rnd.x * 0.024);
        float s3 = exp(-(dt3 * dt3) * 11500.0) * step(0.68, rnd.y) * 0.58;
        float strikeAmp = clamp(s1 + s2 + s3, 0.0, 1.0);

        totalFlash = max(totalFlash, strikeAmp * (0.65 + 0.35 * rnd.z));

        // Reflected jagged forked lightning bolt cutting across glass during peak strike
        if (strikeAmp > 0.06) {
          float boltAnchorX = 0.14 + fract(rnd.y * 5.73 + seedShift * 0.013) * 0.72;
          float yDown = 1.0 - vUvIn.y;
          float zig =
            sin(yDown * 18.0 + rnd.x * 24.0) * 0.042 +
            sin(yDown * 41.0 + rnd.z * 31.0) * 0.018 +
            (yDown - 0.5) * (rnd.z - 0.5) * 0.34;
          float dMain = abs(vUvIn.x - (boltAnchorX + zig));
          float mainCore = exp(-dMain * dMain * 3400.0);
          float mainHalo = exp(-dMain * dMain * 140.0) * 0.42;

          // Secondary fork splitting downward below y = 0.32
          float forkStart = 0.25 + rnd.x * 0.25;
          float forkMask = smoothstep(forkStart, forkStart + 0.08, yDown);
          float forkDir = rnd.y > 0.5 ? 1.0 : -1.0;
          float forkX = boltAnchorX + zig + forkDir * max(0.0, yDown - forkStart) * 0.44 + sin(yDown * 33.0) * 0.014;
          float dFork = abs(vUvIn.x - forkX);
          float forkLine = (exp(-dFork * dFork * 4800.0) + exp(-dFork * dFork * 220.0) * 0.3) * forkMask * 0.75;

          boltGlow = max(boltGlow, (mainCore + mainHalo + forkLine) * strikeAmp);
        }
      }
    }

    // Subtle restless cloud-charge pulse between strikes
    float distantRumble = (0.5 + 0.5 * sin(t * 2.1 + sin(t * 0.73) * 2.0));
    float rumbleGlow = distantRumble * distantRumble * 0.06;
    return vec3(totalFlash, boltGlow, rumbleGlow);
  }

  // =========================================================================
  // 2. MAIN-HERO DRAPED SILK FLUID WAVE (For Yellow Dust, Mud Rain & Fog/Mist)
  // Mirrors loginThreeScenes.ts 4-vector draped silk folds with normal-lit crest sheen
  // =========================================================================
  float evalSilkField(vec2 p, float t) {
    vec2 d1 = vec2(0.82, 0.57);
    vec2 d2 = vec2(-0.48, 0.88);
    vec2 d3 = vec2(0.94, -0.34);
    vec2 d4 = vec2(0.35, 0.94);

    float curve = sin(p.y * 0.42 - t * 0.28) * 0.95 + cos(p.x * 0.34 + t * 0.22) * 0.55;
    float ph1 = dot(p, d1) * 0.84 + curve * 0.82 + t * 0.52;
    float ph2 = dot(p, d2) * 1.12 - curve * 0.52 - t * 0.42 + 1.2;
    float ph3 = dot(p, d3) * 1.56 + curve * 0.38 + t * 0.58 + 2.4;
    float ph4 = dot(p, d4) * 2.15 - t * 0.44 + 0.7;

    return sin(ph1) * 0.54 + sin(ph2) * 0.31 + sin(ph3) * 0.16 + sin(ph4) * 0.08;
  }

  vec2 silkFluidWave(vec2 px, float t, float speedX, float scale) {
    vec2 p = px * scale - vec2(t * speedX, t * 0.12);
    float eps = 0.09;
    float h0 = evalSilkField(p, t);
    float hx = evalSilkField(p + vec2(eps, 0.0), t);
    float hy = evalSilkField(p + vec2(0.0, eps), t);

    // Analytical finite-difference draped-silk surface normal for soft velvety fold sheen
    vec3 n = normalize(vec3((h0 - hx) * 4.8, (h0 - hy) * 4.8, 1.0));
    vec3 lDir = normalize(vec3(-0.46, -0.52, 0.72));
    vec3 hDir = normalize(lDir + vec3(0.0, 0.0, 1.0));
    float ndl = max(0.0, dot(n, lDir));
    float ndh = max(0.0, dot(n, hDir));
    float ndh2 = ndh * ndh;
    float silkSpec = ndh2 * ndh2 * ndh2;

    float foldHeight = clamp(h0 * 0.48 + 0.52, 0.0, 1.0);
    float ribbonSheen = clamp(ndl * 0.55 + silkSpec * 0.85, 0.0, 1.0);
    return vec2(foldHeight, ribbonSheen);
  }

  // =========================================================================
  // 3. ANTIGRAVITY-GRADE FREEZING FROST & RADIATING ICE CRYSTALS (Mode 2)
  // Thick organic corner ice crust + inward-growing frost ferns + crystalline rime
  // =========================================================================
  vec3 antigravityIceFrost(vec2 px, float sdf, vec2 uSizeIn, float t, float freezeDepth) {
    float minDim = min(uSizeIn.x, uSizeIn.y);
    float inwardPx = max(0.0, -sdf);
    // Hug the outer glass bevel proportionally (4.5px on compact 32px pills, up to 24px on tall modals)
    float bandPx = clamp(minDim * 0.14, 4.5, 24.0);
    float normInward = inwardPx / bandPx;

    // 4-corner crystal cluster boost + delicate top rim icicle fringe (never invades content body)
    vec2 normPos = (px / max(vec2(1.0), uSizeIn)) * 2.0 - 1.0;
    float cornerFactor = smoothstep(0.58, 1.32, length(normPos));
    float topIceBoost = (1.0 - smoothstep(0.0, min(18.0, minDim * 0.28), px.y)) * 0.22;

    // Multi-octave domain-warped FBM creates an authentic jagged frozen shoreline
    vec2 wp = px * 0.045;
    float warpA = fbm3(wp + vec2(uSeedOffset * 0.17, 3.4));
    float warpB = fbm3(wp * 2.35 + vec2(warpA * 2.4, -warpA * 1.9));
    float rimeGrain = valueNoise(px * 0.36 + vec2(warpB * 3.0, -warpA * 2.5));

    float reach = (0.36 + cornerFactor * 0.56 + topIceBoost) * clamp(freezeDepth, 0.5, 1.15);
    float edgeDelta = normInward - (reach * (0.58 + warpA * 0.52 + warpB * 0.20));
    float frostMask = 1.0 - smoothstep(-0.16, 0.26, edgeDelta);

    // Radiating dendritic frost fern fronds sprouting inward from the nearest cold glass corner
    vec2 cornerVec = min(px, max(vec2(0.0), uSizeIn - px));
    float cDist = length(cornerVec);
    float cAngle = cDist > 0.001 ? atan(cornerVec.y, cornerVec.x) : 0.0;
    float frondWave = abs(sin(cAngle * 9.0 + warpA * 3.8 + cDist * 0.055));
    float frondSpine = 1.0 - smoothstep(0.0, 0.24, frondWave);
    // 60-degree crystalline side barbs branching off each frost frond
    float barbCoord = cDist * 0.38 - abs(sin(cAngle * 9.0 + warpA * 3.8)) * 4.2 + warpB * 3.6;
    float frondBarbs = (1.0 - smoothstep(0.0, 0.32, abs(sin(barbCoord)))) * (1.0 - smoothstep(0.18, 0.66, frondWave));
    float dendrite = clamp(frondSpine * 0.72 + frondBarbs * 0.64, 0.0, 1.0) * (1.0 - smoothstep(6.0, min(48.0, minDim * 0.36), cDist));

    // Fine crystalline frost veins along edges + delicate outer frosted bevel rim
    float microVeins = 1.0 - smoothstep(0.0, 0.18, abs(warpB - 0.52));
    float rimCrust = 1.0 - smoothstep(0.0, min(7.0, minDim * 0.14), inwardPx);
    float topIcicleRim = (1.0 - smoothstep(0.0, min(5.5, minDim * 0.12) + sin(px.x * 0.26 + warpA * 4.0) * min(2.2, minDim * 0.05), px.y)) * 0.40;

    float milkySheet =
      frostMask * (0.42 + 0.24 * warpA + 0.18 * rimeGrain) +
      rimCrust * 0.46 +
      topIcicleRim;
    float crystalRidge =
      (dendrite * 0.85 + microVeins * 0.42) * frostMask +
      rimCrust * 0.52 +
      topIcicleRim * 0.48;

    // Fine twinkling diamond ice micro-glints embedded along the frozen bezel
    vec2 gId = floor(px / 10.0);
    vec2 gUv = fract(px / 10.0) - 0.5;
    vec3 gRnd = hash32(gId + vec2(uSeedOffset, 19.4));
    float tw = 0.5 + 0.5 * sin(t * (1.4 + gRnd.x * 2.1) + gRnd.y * 6.28318);
    float sparkle = exp(-dot(gUv, gUv) * 64.0) * step(0.66, gRnd.z) * tw * tw * clamp(frostMask + rimCrust, 0.0, 1.0);

    return vec3(clamp(milkySheet, 0.0, 1.0), clamp(crystalRidge, 0.0, 1.0), sparkle);
  }

  // Soft depth-of-field falling snowflakes drifting inside glass pane (Snow & Blizzard)
  float inGlassSnowLayer(vec2 px, float t, float blizzardMix, float seedShift) {
    float snow = 0.0;
    for (int layer = 0; layer < 2; layer++) {
      float cell = layer == 0 ? 34.0 : 22.0;
      float speedY = (layer == 0 ? 28.0 : 18.0) * (1.0 + blizzardMix * 1.4);
      float driftX = blizzardMix * (layer == 0 ? 52.0 : 34.0);
      vec2 p = vec2(
        px.x - t * driftX + sin(px.y * 0.04 + t * 1.3 + float(layer) * 2.1) * (layer == 0 ? 7.0 : 4.5),
        px.y - t * speedY
      );
      vec2 id = floor(p / cell);
      vec2 gv = fract(p / cell) - 0.5;
      vec3 rnd = hash32(id + vec2(seedShift + float(layer) * 29.0, 47.3));
      if (rnd.z > 0.52) {
        vec2 d = gv - (rnd.xy - 0.5) * 0.54;
        float r = length(d);
        float rad = (layer == 0 ? 0.16 : 0.12) * (0.75 + 0.45 * rnd.x);
        float flake = exp(-(r * r) / max(0.001, rad * rad * 0.42)) * (1.0 - smoothstep(rad * 0.65, rad * 1.45, r));
        snow = max(snow, flake * (layer == 0 ? 0.88 : 0.58));
      }
    }
    return clamp(snow, 0.0, 1.0);
  }

  // =========================================================================
  // 4. RAIN DROPS, MELTING SLEET SLUSH & WIND-SHEARED STREAKS (Mode 1)
  // =========================================================================
  float stickSlip(float t) {
    float hold = smoothstep(0.0, 0.18, t) * 0.12;
    float glide = smoothstep(0.24, 0.96, t);
    float glideEase = glide * glide * (3.0 - 2.0 * glide);
    return clamp(hold + glideEase * 0.88, 0.0, 1.0);
  }

  vec4 rainDropLayer(vec2 pxPos, float cellW, float cellH, float t, float windShear, float seedShift) {
    // Wind shear pushes rain drops diagonally across the pane during typhoons
    vec2 sheared = vec2(pxPos.x - pxPos.y * windShear, pxPos.y);
    vec2 uv = vec2(sheared.x / cellW, sheared.y / cellH);
    float colId = floor(uv.x);
    float colRand = hash12(vec2(colId + seedShift, 17.3));

    float scrollY = uv.y - t * (0.55 + colRand * 0.42) + colRand * 19.7;
    vec2 id = vec2(colId, floor(scrollY));
    vec3 rnd = hash32(id + vec2(seedShift, 5.1));
    vec2 gv = vec2(fract(uv.x) - 0.5, fract(scrollY));

    if (rnd.z < 0.30) return vec4(0.0);

    float wiggleFreq = pxPos.y * 0.045 + rnd.x * 6.28318;
    float wiggle = (sin(wiggleFreq) + 0.5 * sin(wiggleFreq * 2.13 + rnd.y * 5.0)) * 0.13;
    float dropX = (rnd.x - 0.5) * 0.52 + wiggle * (0.55 - abs(rnd.x - 0.5));

    float cycle = fract(t * (0.28 + rnd.y * 0.24) + rnd.z);
    float cycleFade = smoothstep(0.0, 0.10, cycle) * (1.0 - smoothstep(0.86, 1.0, cycle));
    float dropY = 0.14 + stickSlip(cycle) * 0.72;

    float aspect = cellW / cellH;
    vec2 diff = vec2((gv.x - dropX) * aspect, (gv.y - dropY));
    float tearStretch = 1.0 + clamp(-diff.y * 1.4, 0.0, 0.45);
    vec2 dScaled = vec2(diff.x * tearStretch, diff.y * 0.78);
    float dLen = length(dScaled);

    float dropRadius = mix(0.11, 0.175, rnd.y);
    float dropProfile = (1.0 - smoothstep(0.0, dropRadius, dLen)) * cycleFade;
    float rNorm = min(1.0, dLen / max(0.001, dropRadius));
    float dropHeight = sqrt(max(0.0, 1.0 - rNorm * rNorm)) * step(dLen, dropRadius) * cycleFade;

    float aboveMask = 1.0 - smoothstep(dropY - 0.03, dropY + 0.02, gv.y);
    float trailFade = clamp(1.0 - (dropY - gv.y) * 1.45, 0.0, 1.0) * cycleFade;
    float trailDistX = abs(gv.x - dropX) * aspect;
    float wetWidth = max(0.002, dropRadius * 0.46 * (0.4 + 0.6 * trailFade));
    float wetLine = (1.0 - smoothstep(0.0, wetWidth, trailDistX)) * aboveMask * trailFade;

    float beadCellY = fract(gv.y * 7.5 + rnd.x * 3.0) - 0.5;
    float beadD = length(vec2((gv.x - dropX) * aspect, beadCellY * 0.13));
    float trailBead = (1.0 - smoothstep(0.0, dropRadius * 0.38, beadD)) * aboveMask * trailFade * trailFade;

    vec2 nxy = (dLen > 0.0005 && dLen < dropRadius) ? (dScaled / dropRadius) * cycleFade : vec2(0.0);
    return vec4(
      max(dropHeight, trailBead * 0.65),
      clamp(max(dropProfile, max(trailBead * 0.82, wetLine * 0.34)), 0.0, 1.0),
      nxy.x,
      nxy.y
    );
  }

  vec4 staticBeads(vec2 pxPos, float cellPx, float t, float seedShift) {
    vec2 grid = pxPos / cellPx;
    vec2 id = floor(grid);
    vec2 gv = fract(grid) - 0.5;
    vec3 rnd = hash32(id + vec2(seedShift, 71.9));
    if (rnd.z < 0.54) return vec4(0.0);

    vec2 d = gv - (rnd.xy - 0.5) * 0.58;
    float r = length(d);
    float rad = mix(0.08, 0.19, fract(rnd.z * 7.3));
    float lc = fract(t * 0.055 + rnd.z);
    float life = smoothstep(0.0, 0.12, lc) * (1.0 - smoothstep(0.86, 1.0, lc));
    float rn = min(1.0, r / max(0.001, rad));
    float h = sqrt(max(0.0, 1.0 - rn * rn)) * step(r, rad) * life;
    vec2 nxy = (r > 0.0005 && r < rad) ? (d / rad) * life : vec2(0.0);
    float beadMask = step(r, rad) * life * (1.0 - smoothstep(rad * 0.25, rad, r));
    return vec4(h, beadMask, nxy.x, nxy.y);
  }

  // Melting wet snowflakes / slushy ice pellets hitting glass & sagging as they melt (Sleet)
  vec2 meltingSlushLayer(vec2 px, float t, float seedShift) {
    vec2 p = vec2(px.x - t * 14.0, px.y - t * 44.0);
    vec2 id = floor(p / 30.0);
    vec2 gv = fract(p / 30.0) - 0.5;
    vec3 rnd = hash32(id + vec2(seedShift, 83.2));
    if (rnd.z < 0.44) return vec2(0.0);

    float meltProg = fract(t * (0.34 + rnd.x * 0.22) + rnd.y);
    float env = smoothstep(0.0, 0.12, meltProg) * (1.0 - smoothstep(0.76, 1.0, meltProg));
    // As slush melts, it sags downward & elongates from icy snow blob into wet slush streak
    vec2 center = (rnd.xy - 0.5) * 0.46 + vec2(0.0, meltProg * 0.22);
    vec2 d = gv - center;
    float irregular = 1.0 + 0.22 * sin(d.x * 22.0 + rnd.z * 9.0) * cos(d.y * 18.0);
    vec2 shaped = vec2(d.x * (1.0 + meltProg * 0.55), d.y * (1.0 - meltProg * 0.35)) * irregular;
    float r = length(shaped);
    float rad = mix(0.15, 0.24, rnd.y);
    float slushBody = (1.0 - smoothstep(rad * 0.2, rad, r)) * env;
    float icyCore = (1.0 - smoothstep(0.0, rad * 0.55, r)) * env * (1.0 - meltProg * 0.72);
    return vec2(slushBody, icyCore);
  }

  float glassRainStreaks(vec2 pxPos, float t, float angleRad, float speedMul, float seedShift) {
    float cA = cos(angleRad);
    float sA = sin(angleRad);
    vec2 rot = vec2(pxPos.x * cA + pxPos.y * sA, -pxPos.x * sA + pxPos.y * cA);
    vec2 cell = vec2(24.0, 72.0);
    float col = floor(rot.x / cell.x);
    float colR = hash12(vec2(col + seedShift, 41.7));
    float yScroll = rot.y - t * (195.0 + colR * 125.0) * speedMul + colR * 300.0;
    vec2 id = vec2(col, floor(yScroll / cell.y));
    vec3 rnd = hash32(id + vec2(seedShift, 11.4));
    if (rnd.z < 0.38) return 0.0;

    vec2 gv = vec2(fract(rot.x / cell.x) - 0.5, fract(yScroll / cell.y));
    float dx = abs(gv.x - (rnd.x - 0.5) * 0.65) * cell.x;
    float xCore = exp(-dx * dx * 1.35);
    float yHead = smoothstep(0.0, 0.12, 1.0 - gv.y);
    float yTail = gv.y * gv.y;
    return xCore * yHead * yTail * (0.45 + 0.55 * rnd.y);
  }

  // =========================================================================
  // 5. EARTHQUAKE CORNER GLASS STRESS CRACKS & SEISMIC BURSTS (Mode 7)
  // =========================================================================
  vec3 evalSeismicBurst(float t) {
    float bucket = floor(t / 3.4);
    vec3 rnd = hash32(vec2(bucket * 1.71, 61.3));
    float localT = fract(t / 3.4);
    // P-wave quick vertical rattle followed by larger damped S-wave lateral burst
    float pEnv = exp(-((localT - 0.18) * (localT - 0.18)) * 95.0) * 0.45;
    float sEnv = exp(-((localT - 0.44) * (localT - 0.44)) * 32.0) * (0.65 + 0.35 * rnd.z);
    float amp = clamp((pEnv + sEnv) * step(0.18, rnd.x), 0.0, 1.0);
    float sx = sin(t * 58.0 + rnd.y * 6.0) * amp * 4.5;
    float sy = cos(t * 74.0 + rnd.z * 6.0) * amp * 2.6;
    return vec3(sx, sy, amp);
  }

  float glassFractureCracks(vec2 px, float edgeFactor, float seedShift) {
    // 2-point Voronoi cell border distance produces authentic spiderweb tempered glass cracks
    vec2 p = px * 0.042;
    vec2 ip = floor(p);
    vec2 fp = fract(p);
    float d1 = 8.0;
    float d2 = 8.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 neighbor = vec2(float(x), float(y));
        vec3 rnd = hash32(ip + neighbor + vec2(seedShift * 0.13, 27.1));
        vec2 diff = neighbor + (0.18 + 0.64 * rnd.xy) - fp;
        float dist = length(diff);
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
        } else if (dist < d2) {
          d2 = dist;
        }
      }
    }
    float crackLine = 1.0 - smoothstep(0.0, 0.048, d2 - d1);
    float hairCrack = 1.0 - smoothstep(0.0, 0.095, d2 - d1);
    return (crackLine * 0.85 + hairCrack * 0.25) * edgeFactor;
  }

  void main() {
    vec2 halfSize = uSize * 0.5;
    vec2 centered = vec2(vUv.x - 0.5, vUv.y - 0.5) * uSize;

    // Subtle UV tremor offset during earthquake or typhoon wind-gust buffeting
    vec3 seismic = vec3(0.0);
    vec2 pxShake = vec2(0.0);
    if (uMode > 6.5) {
      seismic = evalSeismicBurst(uTime);
      pxShake = seismic.xy;
    } else if (uTyphoon > 0.5) {
      float gust = 0.5 + 0.5 * sin(uTime * 1.4 + sin(uTime * 3.1));
      pxShake = vec2(sin(uTime * 34.0) * gust * 1.35, cos(uTime * 27.0) * gust * 0.65);
    }

    vec2 px = vec2(vUv.x * uSize.x, (1.0 - vUv.y) * uSize.y) + pxShake;

    float maxR = min(halfSize.x, halfSize.y);
    vec4 clampedRadii = min(uRadii, vec4(maxR));
    float sdf = sdRoundedBox4(centered, halfSize, clampedRadii);
    float clipMask = 1.0 - smoothstep(-0.75, 0.75, sdf);
    vec2 rawPx = vec2(vUv.x * uSize.x, (1.0 - vUv.y) * uSize.y);
    if (uCutoutRect.z > uCutoutRect.x + 1.0 && uCutoutRect.w > uCutoutRect.y + 1.0) {
      vec2 cutCenter = (uCutoutRect.xy + uCutoutRect.zw) * 0.5;
      vec2 cutHalf = (uCutoutRect.zw - uCutoutRect.xy) * 0.5;
      vec2 cutRel = vec2(rawPx.x - cutCenter.x, cutCenter.y - rawPx.y);
      float cutMaxR = min(cutHalf.x, cutHalf.y);
      float cutSdf = sdRoundedBox4(cutRel, cutHalf, min(uCutoutRadii, vec4(cutMaxR)));
      clipMask *= smoothstep(-0.75, 1.25, cutSdf);
    }
    if (uMaskCount > 0.5) {
      for (int i = 0; i < 16; i++) {
        if (float(i) >= uMaskCount - 0.5) break;
        vec4 mr = uMaskRects[i];
        vec2 mCenter = (mr.xy + mr.zw) * 0.5;
        vec2 mHalf = (mr.zw - mr.xy) * 0.5;
        if (mHalf.x > 0.0 && mHalf.y > 0.0) {
          float mSdf = sdRoundedBox4(rawPx - mCenter, mHalf, vec4(min(4.0, min(mHalf.x, mHalf.y))));
          clipMask *= smoothstep(-0.5, 1.0, mSdf);
        }
      }
    }
    if (clipMask < 0.005) discard;

    // Soft center attenuation for WCAG AA text legibility
    vec2 normC = (vUv - 0.5) * 2.0;
    float radialEllip = length(vec2(normC.x * 0.92, normC.y * 0.88));
    float centerSoft = mix(0.30, 0.90, smoothstep(0.34, 0.98, radialEllip));
    float topNormY = px.y / max(32.0, min(uSize.y, 120.0));
    float topRimBoost = (1.0 - smoothstep(0.0, 0.35, topNormY)) * 0.32;
    float legibilityMask = clamp(centerSoft + topRimBoost, 0.30, 0.94);

    float edgeProximity = 1.0 - smoothstep(0.0, min(46.0, min(uSize.x, uSize.y) * 0.46), -sdf);
    float opacityScale = clamp(0.80 - uGlassAlpha * 0.30, 0.42, 0.70) * uIntensity;

    vec3 outColor = vec3(0.0);
    float outAlpha = 0.0;

    if (uMode > 0.5 && uMode < 1.5) {
      // === MODE 1: RAIN / DRIZZLE / SUNSHOWER / THUNDERSTORM / MUD RAIN / SLEET / TYPHOON ===
      float t = uTime * uRainSpeed;
      float gustSurge = uTyphoon > 0.5 ? (0.55 + 0.45 * sin(uTime * 1.55 + sin(uTime * 3.3))) : 0.0;
      float windShear = uTyphoon > 0.5 ? (0.68 + gustSurge * 0.32) : (uSleetFrost > 0.5 ? 0.14 : 0.0);
      float streakAngle = uTyphoon > 0.5 ? (0.74 + gustSurge * 0.14) : (uSunshower > 0.5 ? 0.15 : 0.19);
      float streakSpeed = uTyphoon > 0.5 ? 1.85 : (uSunshower > 0.5 ? 1.12 : 1.0);

      vec4 dLarge = rainDropLayer(px, 46.0, 92.0, t, windShear, uSeedOffset + 1.3);
      vec4 dMed   = rainDropLayer(px + vec2(21.0, 33.0), 30.0, 64.0, t * 1.18, windShear, uSeedOffset + 19.7);
      vec4 dStatic = staticBeads(px, 16.0, t, uSeedOffset + 53.1);

      float dropH = max(dLarge.x, max(dMed.x * 0.86, dStatic.x * 0.62));
      float dropMask = clamp(max(dLarge.y, max(dMed.y * 0.9, dStatic.y * 0.72)), 0.0, 1.0);
      vec2 nxy = dLarge.x >= dMed.x
        ? (dLarge.x >= dStatic.x * 0.62 ? dLarge.zw : dStatic.zw)
        : (dMed.x >= dStatic.x * 0.62 ? dMed.zw : dStatic.zw);
      float nz = sqrt(max(0.04, 1.0 - min(0.96, dot(nxy, nxy))));
      vec3 normal = normalize(vec3(nxy, nz));

      vec3 lightDir = normalize(vec3(uSunshower > 0.5 ? -0.58 : -0.42, -0.58, 0.70));
      vec3 halfDir = normalize(lightDir + vec3(0.0, 0.0, 1.0));
      float ndl = max(0.0, dot(normal, lightDir));
      float ndh = max(0.0, dot(normal, halfDir));
      float s2 = ndh * ndh;
      float s8 = s2 * s2 * s2 * s2;
      float spec = s8 * s8;
      float fresnel = (1.0 - nz) * (1.0 - nz);
      float underShadow = smoothstep(0.15, 0.85, nxy.y) * dropH;

      // Irregular non-periodic forked lightning + sheet flash (Thunderstorm & Typhoon)
      vec3 boltInfo = uLightning > 0.5
        ? evalIrregularLightning(uTime, vUv, uSeedOffset)
        : vec3(0.0);
      float lightningFlash = boltInfo.x;
      float boltGlare = boltInfo.y;

      // Base water droplet color (cool moody slate-blue for rain vs jewel gold-prism for sunshower vs muddy ochre for mud rain)
      vec3 dropCol = mix(vec3(0.68, 0.84, 1.0), vec3(0.24, 0.34, 0.46), uIsLight);
      if (uSunshower > 0.5) {
        // Iridescent diamond-gold & spectral dispersion per drop
        vec3 prism = vec3(
          0.98 + 0.02 * sin(nxy.x * 8.0 + 0.2),
          0.88 + 0.12 * sin(nxy.x * 8.0 + 2.2),
          0.72 + 0.28 * sin(nxy.x * 8.0 + 4.3)
        );
        dropCol = mix(vec3(1.0, 0.94, 0.78), prism, 0.62);
      } else if (uDustOverlay > 0.5) {
        // Turbid muddy olive-khaki droplets (clearly distinct from golden hour)
        dropCol = mix(vec3(0.66, 0.59, 0.42), vec3(0.42, 0.36, 0.24), uIsLight);
      }

      float sunSparkBoost = uSunshower > 0.5 ? 1.75 : 1.0;
      vec3 shadedDrop = clamp(
        dropCol * (0.48 + 0.52 * ndl)
          + vec3(1.0, uSunshower > 0.5 ? 0.97 : 1.0, uSunshower > 0.5 ? 0.86 : 1.0)
            * (spec * 1.18 * sunSparkBoost + fresnel * mix(0.58, 0.26, uIsLight) + lightningFlash * 0.72)
          - vec3(0.24, 0.28, 0.34) * underShadow * mix(0.42, 0.62, uIsLight),
        0.0,
        1.0
      );
      float dropWeight = dropMask * (0.30 + 0.54 * fresnel + 0.58 * spec * sunSparkBoost + 0.24 * underShadow)
        * opacityScale * legibilityMask;

      // Falling rain streaks inside glass
      float streak = glassRainStreaks(px, t, streakAngle, streakSpeed, uSeedOffset + 7.4) * legibilityMask;
      vec3 streakCol = mix(vec3(0.84, 0.93, 1.0), vec3(0.24, 0.34, 0.46), uIsLight);
      if (uSunshower > 0.5) {
        streakCol = vec3(1.0, 0.95, 0.80);
      } else if (uDustOverlay > 0.5) {
        streakCol = mix(vec3(0.72, 0.65, 0.48), vec3(0.45, 0.39, 0.26), uIsLight);
      }
      float streakWeight = streak * mix(uTyphoon > 0.5 ? 0.56 : 0.38, 0.26, uIsLight) * opacityScale;

      vec3 accumCol = shadedDrop * dropWeight + streakCol * streakWeight;
      float rawAlpha = dropWeight + streakWeight;

      // 1B. SUNSHOWER EXCLUSIVE: Vivid Diagonal Golden God-Rays + Rainbow Prism Caustic Arc
      if (uSunshower > 0.5) {
        float sunDiag = vUv.x * 0.78 + (1.0 - vUv.y) * 0.48;
        float ray1 = exp(-((sunDiag - 0.42 - sin(uTime * 0.35) * 0.08) * (sunDiag - 0.42 - sin(uTime * 0.35) * 0.08)) * 34.0);
        float ray2 = exp(-((sunDiag - 0.86 + cos(uTime * 0.28) * 0.06) * (sunDiag - 0.86 + cos(uTime * 0.28) * 0.06)) * 46.0);
        float godRayW = (ray1 * 0.34 + ray2 * 0.26) * (0.45 + 0.55 * edgeProximity) * opacityScale;
        accumCol += vec3(1.0, 0.90, 0.62) * godRayW;
        rawAlpha += godRayW;

        // Luminous 5-band rainbow prismatic arc refracting along upper glass & edge
        float arcPos = vUv.x * 1.15 - (1.0 - vUv.y) * 0.35 + sin(uTime * 0.45) * 0.04;
        vec3 rainbowCol = vec3(
          0.56 + 0.44 * sin(arcPos * 8.5 + 0.0),
          0.56 + 0.44 * sin(arcPos * 8.5 + 2.09),
          0.56 + 0.44 * sin(arcPos * 8.5 + 4.18)
        );
        float arcBand = exp(-((vUv.y - (0.86 - 0.14 * (vUv.x - 0.5) * (vUv.x - 0.5))) * (vUv.y - (0.86 - 0.14 * (vUv.x - 0.5) * (vUv.x - 0.5)))) * 38.0);
        float rainbowW = arcBand * (0.34 + 0.22 * edgeProximity) * opacityScale;
        accumCol += rainbowCol * rainbowW;
        rawAlpha += rainbowW;
      }

      // 1C. MUD RAIN COMPOUND: Flowing Silk-Wave Khaki Dust Smog + Wet Bottom Silt Rim
      if (uDustOverlay > 0.5) {
        vec2 dustSilk = silkFluidWave(px, uTime, 0.38, 0.014);
        float bottomSilt = (1.0 - smoothstep(0.0, 26.0, px.y)) * 0.22 + (1.0 - smoothstep(0.0, 28.0, max(0.0, uSize.y - px.y))) * 0.36;
        float smogW = (dustSilk.x * 0.26 * legibilityMask + dustSilk.y * 0.22 + bottomSilt + edgeProximity * 0.22) * opacityScale;
        vec3 mudSmogCol = mix(vec3(0.64, 0.57, 0.40), vec3(0.46, 0.40, 0.27), uIsLight);
        accumCol += mudSmogCol * smogW;
        rawAlpha += smogW;
      }

      // 1D. SLEET TRUE MIX: Melting Wet Snowflakes/Slush Blobs + Freezing Corner Ice Crust
      if (uSleetFrost > 0.5) {
        vec2 slush = meltingSlushLayer(px, uTime, uSeedOffset + 12.6);
        float slushW = slush.x * 0.72 * legibilityMask * opacityScale;
        vec3 slushCol = mix(vec3(0.84, 0.92, 0.99), vec3(1.0, 1.0, 1.0), slush.y);
        accumCol += slushCol * slushW;
        rawAlpha += slushW;

        vec3 iceInfo = antigravityIceFrost(px, sdf, uSize, uTime, 0.55);
        float sleetIceW = (iceInfo.x * 0.36 + iceInfo.y * 0.32 + iceInfo.z * 0.65) * opacityScale;
        vec3 sleetIceCol = mix(vec3(0.82, 0.92, 1.0), vec3(0.45, 0.56, 0.68), uIsLight * 0.55);
        accumCol += sleetIceCol * sleetIceW;
        rawAlpha += sleetIceW;
      }

      // 1E. TYPHOON HORIZONTAL WIND-SPRAY MIST SHEETS
      if (uTyphoon > 0.5) {
        vec2 spraySilk = silkFluidWave(vec2(px.x, px.y * 2.2), uTime * 2.4, 1.85, 0.018);
        float sprayW = spraySilk.y * (0.28 + 0.24 * gustSurge) * edgeProximity * opacityScale;
        accumCol += mix(vec3(0.82, 0.90, 0.98), vec3(0.42, 0.50, 0.60), uIsLight) * sprayW;
        rawAlpha += sprayW;
      }

      // 1F. IRREGULAR FORKED LIGHTNING BOLT GLARE + WET BEZEL FLASH
      float bezelW = exp(-max(0.0, px.y) * 0.26) * (0.14 + lightningFlash * 0.42) * opacityScale;
      float boltW = (boltGlare * 0.78 + lightningFlash * 0.24 * edgeProximity) * opacityScale;
      accumCol += vec3(0.90, 0.95, 1.0) * bezelW + vec3(0.84, 0.88, 1.0) * boltW;
      rawAlpha += bezelW + boltW;

      outColor = clamp(accumCol / max(0.001, rawAlpha), 0.0, 1.0);
      outAlpha = clamp(rawAlpha, 0.0, 0.50);
    } else if (uMode > 1.5 && uMode < 2.5) {
      // === MODE 2: ANTIGRAVITY-GRADE FREEZING FROST + HEXAGONAL ICE + FALLING SNOW ===
      vec3 ice = antigravityIceFrost(px, sdf, uSize, uTime, uFreezeDepth);
      float blizzardMix = uFreezeDepth > 1.05 ? 1.0 : 0.0;
      float snowFlakes = uSnowfall > 0.5 ? inGlassSnowLayer(px, uTime, blizzardMix, uSeedOffset + 5.1) * legibilityMask : 0.0;

      // Rich Arctic Ice palette: cool glacial blue core -> bright frosted white crystalline ridges
      vec3 iceBodyCol = mix(vec3(0.74, 0.88, 0.99), vec3(0.50, 0.62, 0.76), uIsLight);
      vec3 ridgeCol = mix(vec3(0.95, 0.99, 1.0), vec3(0.92, 0.96, 1.0), uIsLight);
      vec3 snowCol = mix(vec3(0.98, 0.99, 1.0), vec3(0.32, 0.42, 0.54), uIsLight * 0.55);

      // Translucent crystalline glaze so text, headers & buttons remain 100% legible underneath
      float bodyW = ice.x * mix(0.34, 0.28, uIsLight) * opacityScale;
      float ridgeW = (ice.y * 0.30 + ice.z * 0.64) * opacityScale;
      float snowW = snowFlakes * 0.46 * opacityScale;

      float rawA = bodyW + ridgeW + snowW;
      vec3 wCol = iceBodyCol * bodyW + ridgeCol * ridgeW + snowCol * snowW;
      outColor = clamp(wCol / max(0.001, rawA), 0.0, 1.0);
      outAlpha = clamp(rawA, 0.0, 0.40);
    } else if (uMode > 2.5 && uMode < 3.5) {
      // === MODE 3: YELLOW DUST — SMOOTH MAIN-HERO SILK-WAVE KHAKI SMOG (Zero Big Circles) ===
      vec2 silkA = silkFluidWave(px, uTime, 0.46, 0.013);
      vec2 silkB = silkFluidWave(px + vec2(37.0, 19.0), uTime * 0.82, 0.30, 0.022);
      float silkDensity = silkA.x * 0.62 + silkB.x * 0.38;
      float silkCrest = silkA.y * 0.65 + silkB.y * 0.35;

      // Ultra-fine microscopic mineral powder shimmer (sub-pixel grit, never giant polka-dots)
      float microGrit = hash12(floor(px * 0.65 - vec2(uTime * 16.0, 0.0))) * 0.14 * silkCrest;

      // Distinct muted desert olive-khaki / loess haze (100% separated from Golden Hour orange)
      vec3 dustDeep = mix(vec3(0.56, 0.51, 0.36), vec3(0.45, 0.40, 0.27), uIsLight);
      vec3 dustSheen = mix(vec3(0.76, 0.70, 0.52), vec3(0.62, 0.55, 0.39), uIsLight);
      outColor = mix(dustDeep, dustSheen, clamp(silkCrest + microGrit, 0.0, 1.0));

      float smogMask = (0.24 + 0.76 * edgeProximity) * legibilityMask;
      outAlpha = clamp((silkDensity * 0.30 + silkCrest * 0.28 + microGrit) * smogMask * opacityScale, 0.0, 0.33);
    } else if (uMode > 3.5 && uMode < 4.5) {
      // === MODE 4: FOG & HUMID MIST — VELVETY COOL SILK VAPOR WAVES ===
      vec2 mistA = silkFluidWave(px, uTime * 0.62, 0.18, 0.011);
      vec2 mistB = silkFluidWave(px + vec2(51.0, 29.0), uTime * 0.48, -0.11, 0.018);
      float vaporDensity = mistA.x * 0.58 + mistB.x * 0.42;
      float vaporSheen = mistA.y * 0.60 + mistB.y * 0.40;
      float dampEdge = edgeProximity * edgeProximity * 0.26;

      vec3 fogBase = mix(vec3(0.80, 0.86, 0.92), vec3(0.52, 0.60, 0.68), uIsLight);
      vec3 fogHighlight = mix(vec3(0.95, 0.98, 1.0), vec3(0.76, 0.82, 0.88), uIsLight);
      outColor = mix(fogBase, fogHighlight, clamp(vaporSheen, 0.0, 1.0));

      float fogMask = (0.22 + 0.78 * edgeProximity) * legibilityMask;
      outAlpha = clamp((vaporDensity * 0.28 + vaporSheen * 0.24 + dampEdge) * fogMask * opacityScale, 0.0, 0.31);
    } else if (uMode > 4.5 && uMode < 5.5) {
      // === MODE 5: RADIANT GOLDEN HOUR & SUNSET — VIVID 3-STOP CORAL-AMBER-GOLD ===
      // Warm luminous 3-stop sunset spectrum across glass width & top bevel
      vec3 sunsetCoral = vec3(1.0, 0.40, 0.26);
      vec3 sunsetAmber = vec3(1.0, 0.70, 0.25);
      vec3 sunsetGold  = vec3(1.0, 0.91, 0.62);
      vec3 sunsetGrad = vUv.x < 0.5
        ? mix(sunsetCoral, sunsetAmber, vUv.x * 2.0)
        : mix(sunsetAmber, sunsetGold, (vUv.x - 0.5) * 2.0);

      // Sweeping diagonal golden god-ray + secondary gentle shimmer ray
      float sweep1 = fract(uTime * 0.095 + uSeedOffset * 0.07) * 2.2 - 0.6;
      float diag = vUv.x * 0.82 + (1.0 - vUv.y) * 0.38;
      float ray1 = exp(-((diag - sweep1) * (diag - sweep1)) * 18.0) * 0.40;
      float ray2 = exp(-((diag - (sweep1 - 0.36)) * (diag - (sweep1 - 0.36))) * 34.0) * 0.24;

      // Soft warm optical lens-flare bokeh rings gliding across upper corner
      vec2 flareCenter = vec2(0.18 + fract(uTime * 0.04) * 0.64, 0.78);
      float flareD = length((vUv - flareCenter) * vec2(uSize.x / max(1.0, uSize.y), 1.0));
      float flareCore = exp(-flareD * flareD * 22.0) * 0.26;
      float flareRing = exp(-((flareD - 0.32) * (flareD - 0.32)) * 95.0) * 0.20;

      // Liquid-gold sunset rim wash hugging upper & side glass edges without washing out header text
      float topWash = exp(-max(0.0, px.y) * 0.085) * 0.34;
      float rimGlow = edgeProximity * 0.34 * (0.86 + 0.14 * sin(uTime * 1.2));

      float rawA = (ray1 + ray2 + flareCore + flareRing) * legibilityMask + topWash + rimGlow;
      vec3 wCol =
        sunsetGrad * (topWash + rimGlow) +
        mix(sunsetAmber, sunsetGold, 0.65) * (ray1 + ray2 + flareCore + flareRing) * legibilityMask;

      outColor = clamp(wCol / max(0.001, rawA), 0.0, 1.0);
      outAlpha = clamp(rawA * 0.62 * opacityScale, 0.0, 0.40);
    } else if (uMode > 5.5 && uMode < 6.5) {
      // === MODE 6: DRY LIGHTNING — IRREGULAR FORKED BOLTS ON DRY CHARGED SKY ===
      vec3 boltInfo = evalIrregularLightning(uTime, vUv, uSeedOffset);
      float flash = boltInfo.x;
      float boltGlare = boltInfo.y;
      float rumble = boltInfo.z;

      // Electric indigo-violet atmospheric edge charge + blinding white-violet bolt core
      vec3 chargeCol = mix(vec3(0.58, 0.66, 0.98), vec3(0.32, 0.38, 0.68), uIsLight);
      vec3 boltCol = vec3(0.93, 0.95, 1.0);

      float ambientChargeW = (edgeProximity * (0.22 + rumble * 2.2) + flash * 0.38) * opacityScale;
      float boltW = boltGlare * 0.96 * opacityScale;
      float rawA = ambientChargeW + boltW;

      outColor = clamp((chargeCol * ambientChargeW + boltCol * boltW) / max(0.001, rawA), 0.0, 1.0);
      outAlpha = clamp(rawA, 0.0, 0.66);
    } else if (uMode > 6.5) {
      // === MODE 7: EARTHQUAKE — CORNER GLASS FRACTURES + TREMOR SHOCKWAVES + FALLING GRIT ===
      float tremorAmp = seismic.z;
      float cornerMask = edgeProximity * (0.45 + 0.55 * smoothstep(0.28, 1.18, length(normC)));
      float cracks = glassFractureCracks(px, cornerMask, uSeedOffset);

      // Expanding concentric seismic vibration shimmer inside glass during S-wave burst
      float waveR = length(normC);
      float sWave = exp(-((waveR - fract(uTime * 1.45)) * (waveR - fract(uTime * 1.45))) * 42.0) * tremorAmp * 0.34;

      // Falling fine plaster/dust grit shaken loose from upper bezel
      vec2 gritUv = vec2(px.x / 18.0, (px.y - uTime * 95.0) / 28.0);
      vec2 gId = floor(gritUv);
      vec2 gGv = fract(gritUv) - 0.5;
      vec3 gRnd = hash32(gId + vec2(uSeedOffset, 91.2));
      float gritDot = (1.0 - smoothstep(0.04, 0.14, length(gGv - (gRnd.xy - 0.5) * 0.5)))
        * step(0.62, gRnd.z) * (0.35 + 0.65 * tremorAmp) * legibilityMask;

      vec3 crackCol = mix(vec3(0.86, 0.94, 1.0), vec3(0.26, 0.32, 0.40), uIsLight);
      vec3 gritCol = mix(vec3(0.74, 0.68, 0.58), vec3(0.48, 0.42, 0.34), uIsLight);
      vec3 warnCol = vec3(0.96, 0.56, 0.36);

      float crackW = cracks * (0.58 + tremorAmp * 0.42) * opacityScale;
      float waveW = sWave * opacityScale;
      float gritW = gritDot * 0.52 * opacityScale;
      float rawA = crackW + waveW + gritW;

      outColor = clamp((crackCol * crackW + warnCol * waveW + gritCol * gritW) / max(0.001, rawA), 0.0, 1.0);
      outAlpha = clamp(rawA, 0.0, 0.60);
    }

    float finalAlpha = clamp(outAlpha * clipMask, 0.0, 1.0);
    if (finalAlpha < 0.004) discard;
    vec3 safeColor = clamp(outColor, 0.0, 1.0);
    gl_FragColor = vec4(safeColor * finalAlpha, finalAlpha);
  }
`;

export function createWeatherGlassShaderMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: WeatherGlassShaderUniforms;
} {
  const uniforms: WeatherGlassShaderUniforms = {
    uTime: { value: 0 },
    uSize: { value: new THREE.Vector2(320, 64) },
    uRadii: { value: new THREE.Vector4(28, 28, 28, 28) },
    uSeedOffset: { value: 0 },
    uMode: { value: 1 },
    uIntensity: { value: 1 },
    uRainSpeed: { value: 1 },
    uIsLight: { value: 0 },
    uGlassAlpha: { value: 0.5 },
    uSunshower: { value: 0 },
    uDustOverlay: { value: 0 },
    uLightning: { value: 0 },
    uSleetFrost: { value: 0 },
    uTyphoon: { value: 0 },
    uSnowfall: { value: 0 },
    uFreezeDepth: { value: 0.85 },
    uCutoutRect: { value: new THREE.Vector4(0, 0, 0, 0) },
    uCutoutRadii: { value: new THREE.Vector4(0, 0, 0, 0) },
    uMaskCount: { value: 0 },
    uMaskRects: {
      value: Array.from({ length: 16 }, () => new THREE.Vector4(0, 0, 0, 0)),
    },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: WEATHER_GLASS_VERT,
    fragmentShader: WEATHER_GLASS_FRAG,
    transparent: true,
    premultipliedAlpha: true,
    depthTest: false,
    depthWrite: false,
  });

  return { material, uniforms };
}

export interface WeatherGlassShaderProfile {
  mode: number;
  intensity: number;
  rainSpeed: number;
  sunshower: number;
  dustOverlay: number;
  lightning: number;
  sleetFrost: number;
  typhoon: number;
  snowfall: number;
  freezeDepth: number;
  animate: boolean;
}

/**
 * Maps all 20 live weather & disaster states into GPU shader uniforms.
 */
export function resolveWeatherGlassShaderProfile(
  state: WeatherSurfaceState
): WeatherGlassShaderProfile {
  const glassState = resolveWeatherGlassSurface(state);
  const sevScale =
    glassState.severity === 'heavy' ? 1.22 : glassState.severity === 'light' ? 0.78 : 1.0;
  const hasDust =
    glassState.dustOverlay !== 'none' && glassState.surface !== 'yellow_dust' ? 1 : 0;

  const base: WeatherGlassShaderProfile = {
    mode: 0,
    intensity: 0,
    rainSpeed: 0,
    sunshower: 0,
    dustOverlay: 0,
    lightning: 0,
    sleetFrost: 0,
    typhoon: 0,
    snowfall: 0,
    freezeDepth: 0.85,
    animate: false,
  };

  if (glassState.disabled) return base;

  switch (glassState.surface) {
    case 'earthquake':
      return {
        ...base,
        mode: 7,
        intensity: 1.15 * sevScale,
        animate: true,
      };
    case 'typhoon':
      return {
        ...base,
        mode: 1,
        intensity: 1.32,
        rainSpeed: 1.65,
        dustOverlay: hasDust,
        lightning: 1,
        typhoon: 1,
        animate: true,
      };
    case 'dry_lightning':
      return {
        ...base,
        mode: 6,
        intensity: 1.15 * sevScale,
        lightning: 1,
        animate: true,
      };
    case 'thunderstorm':
      return {
        ...base,
        mode: 1,
        intensity: 1.24,
        rainSpeed: 1.38,
        dustOverlay: hasDust,
        lightning: 1,
        animate: true,
      };
    case 'sunshower':
      return {
        ...base,
        mode: 1,
        intensity: 1.14 * sevScale,
        rainSpeed: 1.05,
        sunshower: 1,
        dustOverlay: hasDust,
        animate: true,
      };
    case 'rain':
      return {
        ...base,
        mode: 1,
        intensity: 1.05 * sevScale,
        rainSpeed: glassState.severity === 'heavy' ? 1.32 : 1.0,
        dustOverlay: hasDust,
        animate: true,
      };
    case 'drizzle':
      return {
        ...base,
        mode: 1,
        intensity: 0.74,
        rainSpeed: 0.62,
        dustOverlay: hasDust,
        animate: true,
      };
    case 'sleet_freezing':
      return {
        ...base,
        mode: 1,
        intensity: 1.04 * sevScale,
        rainSpeed: 0.88,
        dustOverlay: hasDust,
        sleetFrost: 1,
        animate: true,
      };
    case 'blizzard_coldwave':
      return {
        ...base,
        mode: 2,
        intensity: 1.24,
        snowfall: 1,
        freezeDepth: 1.28,
        animate: true,
      };
    case 'snow':
      return {
        ...base,
        mode: 2,
        intensity: 1.12 * sevScale,
        snowfall: 1,
        freezeDepth: 1.02,
        animate: true,
      };
    case 'frost_morning':
      return {
        ...base,
        mode: 2,
        intensity: 1.06 * sevScale,
        snowfall: 0,
        freezeDepth: 1.12,
        animate: true,
      };
    case 'yellow_dust':
      return {
        ...base,
        mode: 3,
        intensity: 1.12 * sevScale,
        dustOverlay: 1,
        animate: true,
      };
    case 'fog_mist':
      return {
        ...base,
        mode: 4,
        intensity: 1.08 * sevScale,
        animate: true,
      };
    case 'golden_hour':
    case 'heatwave':
    case 'sunbreak':
      return {
        ...base,
        mode: 5,
        intensity: glassState.surface === 'golden_hour' ? 1.22 : 0.96,
        animate: true,
      };
    default:
      return base;
  }
}
