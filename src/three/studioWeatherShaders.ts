import * as THREE from 'three';
import {
  STAGE_CLOTHES_WEATHER_OPACITY,
  STAGE_DEPTH_OPACITY,
  STAGE_FACE_WEATHER_OPACITY,
  STAGE_PRECIP_CAMERA,
  generatePrecipSeeds,
} from '../utils/weatherParticleLayout.ts';

/**
 * Photorealistic GPU-Driven 3D Studio Weather Shaders (v2.0 — 100% Original MIT GLSL)
 *
 * Modes (`uMode`):
 * - 0: Hair-thin 3-depth-tier rain filaments (supports normal rain, vivid golden sunshower,
 *      khaki compound mud rain, and 45-deg wind-whipped typhoon)
 * - 1: Soft glowing bokeh crystalline snowflakes
 * - 2: Silky flowing atmospheric wind wisps + tumbling leaf/dust specks
 * - 3: True Mixed Sleet (alternating hair-thin icy rain streaks + wet slushy snowflakes)
 *
 * Metal / WebGL Compatibility:
 * - Zero negative-base exponent calls (uses multiplications only)
 * - Zero inverted smoothstep calls & guarded atan
 * - Zero ES3-only built-ins
 */

export interface StudioPrecipUniforms {
  uTime: { value: number };
  uMode: { value: number }; // 0=rain, 1=snow, 2=wind/dust, 3=sleet-mix
  uOpacity: { value: number };
  uTintColor: { value: THREE.Color };
  uKeyColor: { value: THREE.Color };
  uWindTilt: { value: number };
  uSunshower: { value: number };
  uDustMix: { value: number };
  uTyphoon: { value: number };
  uSizePx: { value: number };
  uSizeNear: { value: number };
  uSizeMid: { value: number };
  uSizeFar: { value: number };
  uSpeedScale: { value: number };
  uPxToWorld: { value: number };
  uCamAspect: { value: number };
  uLookAtY: { value: number };
  uViewport: { value: THREE.Vector2 };
  uHasFigureMask: { value: number };
  uFaceRect: { value: THREE.Vector4 };
  uTorsoRect: { value: THREE.Vector4 };
  uFaceOpacityScale: { value: number };
  uClothesOpacityScale: { value: number };
}

export interface StudioRippleUniforms {
  uTime: { value: number };
  uOpacity: { value: number };
  uColor: { value: THREE.Color };
  uHighlightColor: { value: THREE.Color };
}

export interface StudioBokehMoteUniforms {
  uTime: { value: number };
  uOpacity: { value: number };
  uColor: { value: THREE.Color };
  uScaleBoost: { value: number };
}

const STUDIO_PRECIP_VERT = `
  attribute vec3 aOrigin; // x: normX in [-0.5, 0.5], y: normY in [0, 1], z: world Z
  attribute vec4 aParams; // x: speed, y: phase, z: depthTier + (isSpeck ? 4.0 : 0.0), w: sizeJitter

  uniform float uTime;
  uniform float uMode;
  uniform float uWindTilt;
  uniform float uTyphoon;
  uniform float uSizeNear;
  uniform float uSizeMid;
  uniform float uSizeFar;
  uniform float uSpeedScale;
  uniform float uPxToWorld;
  uniform float uCamAspect;
  uniform float uLookAtY;

  varying vec2 vUv;
  varying float vDepthTier;
  varying float vSparkle;
  varying float vEdgeFade;
  varying float vParticleKind; // 0 = streak, 1 = snowflake/slush, 2 = wind wisp, 3 = wind speck
  varying float vPhase;
  varying vec2 vQuadSizePx;
  varying float vCoreWidthPx;

  void main() {
    vUv = uv;

    float speed = aParams.x;
    float phase = aParams.y;
    float isSpeckSlot = step(3.5, aParams.z);
    float tier = aParams.z - isSpeckSlot * 4.0;
    float jitter = aParams.w;
    vDepthTier = tier;
    vPhase = phase;

    // Match computePrecipDepthBounds() in weatherParticleLayout.ts (fov 38, camY 1.42, camZ 4.55, margin 1.12x1.02)
    float depthAtZ = max(${STAGE_PRECIP_CAMERA.minDepth.toFixed(1)}, ${STAGE_PRECIP_CAMERA.camPosZ.toFixed(2)} - aOrigin.z);
    float tanHalfFov = ${Math.tan((STAGE_PRECIP_CAMERA.fovDeg * 0.5 * Math.PI) / 180).toFixed(7)};
    float visH = 2.0 * depthAtZ * tanHalfFov;
    float visW = visH * max(0.1, uCamAspect);
    float centerY = ${STAGE_PRECIP_CAMERA.camPosY.toFixed(2)} + (depthAtZ / ${STAGE_PRECIP_CAMERA.camPosZ.toFixed(2)}) * (uLookAtY - ${STAGE_PRECIP_CAMERA.camPosY.toFixed(2)});
    float spanX = visW * ${STAGE_PRECIP_CAMERA.marginX.toFixed(2)};
    float spanY = visH * ${STAGE_PRECIP_CAMERA.marginY.toFixed(2)};
    float topY = centerY + spanY * 0.5;

    float tierSizePx = tier < 0.5 ? uSizeFar : (tier < 1.5 ? uSizeMid : uSizeNear);

    vec3 center = vec3(0.0, centerY, aOrigin.z);
    float width = 0.01;
    float height = 0.1;
    float tilt = uWindTilt;
    vQuadSizePx = vec2(8.0, 8.0);
    vCoreWidthPx = 2.0;

    // Determine effective per-particle kind (Mode 3 splits 52% rain streaks / 48% wet snow slush)
    bool isSleetSnow = (uMode > 2.5) && (fract(phase * 11.73) > 0.52);

    if (uMode < 0.5 || (uMode > 2.5 && !isSleetSnow)) {
      vParticleKind = 0.0;
      float gust = uTyphoon > 0.5 ? (1.0 + 0.42 * sin(uTime * 1.5 + phase * 3.0)) : 1.0;
      float fallSpeed = mix(3.2, 5.4, tier * 0.5) * speed * uSpeedScale * (uTyphoon > 0.5 ? 1.45 * gust : 1.0);
      float prog = fract(aOrigin.y + (uTime * fallSpeed) / spanY);
      float y = topY - prog * spanY;
      float activeTilt = tilt * (uTyphoon > 0.5 ? (0.88 + 0.25 * gust) : 1.0);
      float xShift = ((y - centerY) * activeTilt) / spanX;
      float x = (fract(aOrigin.x + 0.5 - xShift) - 0.5) * spanX;
      center = vec3(x, y, aOrigin.z);

      float depthDist = max(1.4, -(viewMatrix * vec4(center, 1.0)).z);
      float worldPerPx = uPxToWorld * (depthDist / ${STAGE_PRECIP_CAMERA.camPosZ.toFixed(2)});
      float lenPx = clamp(tierSizePx * (0.94 + (jitter - 0.78) * 0.24), 11.0, 52.0);
      float coreWPx = tier < 0.5 ? 1.4 : (tier < 1.5 ? 1.9 : 2.4);
      float wPx = coreWPx + 2.4;
      vQuadSizePx = vec2(wPx, lenPx);
      vCoreWidthPx = coreWPx;
      width = wPx * worldPerPx;
      height = lenPx * worldPerPx * (uTyphoon > 0.5 ? 1.08 : 1.0);
      tilt = activeTilt;
      vEdgeFade = smoothstep(0.0, 0.04, prog) * (1.0 - smoothstep(0.96, 1.0, prog));
      vSparkle = 0.86 + 0.14 * sin(phase * 17.0 + uTime * 9.0);
    } else if (uMode < 1.5 || isSleetSnow) {
      vParticleKind = 1.0;
      float speedScale = isSleetSnow ? 1.6 : 1.0;
      float fallSpeed = mix(0.36, 0.74, tier * 0.5) * speed * uSpeedScale * speedScale;
      float prog = fract(aOrigin.y + (uTime * fallSpeed) / spanY);
      float y = topY - prog * spanY;
      float swayAmp = isSleetSnow ? visW * 0.018 : visW * 0.028;
      float windShift = ((y - centerY) * tilt * 0.72) / spanX;
      float swayNorm = (sin(uTime * (0.7 + 0.26 * speed) + phase * 6.28318) * swayAmp) / spanX;
      float x = (fract(aOrigin.x + 0.5 - windShift + swayNorm) - 0.5) * spanX;
      float swayZ = cos(uTime * (0.55 + 0.2 * speed) + phase * 4.1) * 0.08;
      center = vec3(x, y, aOrigin.z + swayZ);

      float depthDist = max(1.4, -(viewMatrix * vec4(center, 1.0)).z);
      float worldPerPx = uPxToWorld * (depthDist / ${STAGE_PRECIP_CAMERA.camPosZ.toFixed(2)});
      float snowBase = isSleetSnow ? (tier < 0.5 ? 2.6 : (tier < 1.5 ? 4.8 : 7.2)) : tierSizePx;
      float flakePx = clamp(snowBase * (0.94 + (jitter - 0.78) * 0.14), 2.4, 11.0);
      float quadPx = flakePx + 2.6;
      vQuadSizePx = vec2(quadPx, quadPx * (isSleetSnow ? 1.15 : 1.0));
      vCoreWidthPx = flakePx;
      width = vQuadSizePx.x * worldPerPx;
      height = vQuadSizePx.y * worldPerPx;
      tilt = isSleetSnow ? tilt * 0.45 : tilt * 0.18;
      vEdgeFade = smoothstep(0.0, 0.04, prog) * (1.0 - smoothstep(0.96, 1.0, prog));
      vSparkle = 0.88 + 0.12 * sin(phase * 13.0 + uTime * 2.8);
    } else if (isSpeckSlot < 0.5) {
      vParticleKind = 2.0;
      float prog = fract(aOrigin.x + 0.5 + (uTime * 1.45 * speed * uSpeedScale) / spanX);
      float x = (prog - 0.5) * spanX;
      float y = centerY + (aOrigin.y - 0.5) * (visH * 0.86) + sin(uTime * 0.95 + phase * 6.28318) * 0.07;
      center = vec3(x, y, aOrigin.z);

      float depthDist = max(1.4, -(viewMatrix * vec4(center, 1.0)).z);
      float worldPerPx = uPxToWorld * (depthDist / ${STAGE_PRECIP_CAMERA.camPosZ.toFixed(2)});
      float wispLenPx = tierSizePx * (0.94 + (jitter - 0.78) * 0.18);
      float coreWPx = tier < 0.5 ? 1.5 : (tier < 1.5 ? 2.0 : 2.5);
      float wispHeightPx = mix(28.0, 44.0, tier * 0.5);
      vQuadSizePx = vec2(wispLenPx, wispHeightPx);
      vCoreWidthPx = coreWPx;
      width = wispLenPx * worldPerPx;
      height = wispHeightPx * worldPerPx;
      tilt = 0.05 * (phase - 0.5);
      vEdgeFade = smoothstep(0.0, 0.06, prog) * (1.0 - smoothstep(0.94, 1.0, prog));
      vSparkle = 0.86 + 0.14 * sin(phase * 9.0 + uTime * 2.0);
    } else {
      vParticleKind = 3.0;
      float prog = fract(aOrigin.x + 0.5 + (uTime * 1.15 * speed * uSpeedScale) / spanX);
      float x = (prog - 0.5) * spanX;
      float y = centerY + (aOrigin.y - 0.5) * (visH * 0.86) + sin(uTime * 1.7 + phase * 6.28318) * 0.12;
      center = vec3(x, y, aOrigin.z);

      float depthDist = max(1.4, -(viewMatrix * vec4(center, 1.0)).z);
      float worldPerPx = uPxToWorld * (depthDist / ${STAGE_PRECIP_CAMERA.camPosZ.toFixed(2)});
      float speckPx = tier < 0.5 ? 3.0 : (tier < 1.5 ? 4.0 : 5.0);
      float quadW = speckPx * 1.3 + 2.4;
      float quadH = speckPx * 0.85 + 2.4;
      vQuadSizePx = vec2(quadW, quadH);
      vCoreWidthPx = speckPx;
      width = quadW * worldPerPx;
      height = quadH * worldPerPx;
      tilt = phase * 6.28318 + uTime * (2.6 + speed * 2.2);
      vEdgeFade = smoothstep(0.0, 0.05, prog) * (1.0 - smoothstep(0.95, 1.0, prog));
      vSparkle = 1.0;
    }

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

    float cosT = cos(tilt);
    float sinT = sin(tilt);
    vec2 local = vec2(position.x * width, position.y * height);
    vec2 tilted = vec2(
      local.x * cosT + local.y * sinT,
      -local.x * sinT + local.y * cosT
    );

    vec3 worldPos = center + camRight * tilted.x + camUp * tilted.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const STUDIO_PRECIP_FRAG = `
  uniform float uOpacity;
  uniform vec3 uTintColor;
  uniform vec3 uKeyColor;
  uniform float uSunshower;
  uniform float uDustMix;
  uniform vec2 uViewport;
  uniform float uHasFigureMask;
  uniform vec4 uFaceRect;
  uniform vec4 uTorsoRect;
  uniform float uFaceOpacityScale;
  uniform float uClothesOpacityScale;

  varying vec2 vUv;
  varying float vDepthTier;
  varying float vSparkle;
  varying float vEdgeFade;
  varying float vParticleKind;
  varying float vPhase;
  varying vec2 vQuadSizePx;
  varying float vCoreWidthPx;

  float rectMaskWeight(vec2 p, vec4 r, float feather) {
    float dx = max(max(r.x - p.x, p.x - r.z), 0.0);
    float dy = max(max(r.y - p.y, p.y - r.w), 0.0);
    float d = length(vec2(dx, dy));
    return 1.0 - smoothstep(0.0, feather, d);
  }

  void main() {
    float figMask = 1.0;
    if (uHasFigureMask > 0.5) {
      vec2 screenUv = vec2(
        gl_FragCoord.x / max(1.0, uViewport.x),
        1.0 - gl_FragCoord.y / max(1.0, uViewport.y)
      );
      float hitFace = rectMaskWeight(screenUv, uFaceRect, 0.028);
      float hitTorso = rectMaskWeight(screenUv, uTorsoRect, 0.036);
      float faceCap = mix(1.0, uFaceOpacityScale, hitFace);
      float torsoCap = mix(1.0, uClothesOpacityScale, hitTorso);
      figMask = min(faceCap, torsoCap);
    }

    float depthOpacity = vDepthTier < 0.5
      ? ${STAGE_DEPTH_OPACITY.far.toFixed(2)}
      : (vDepthTier < 1.5 ? ${STAGE_DEPTH_OPACITY.mid.toFixed(2)} : ${STAGE_DEPTH_OPACITY.near.toFixed(2)});
    vec3 rimCol = vec3(0.11, 0.15, 0.21);

    if (vParticleKind < 0.5) {
      float pxX = abs(vUv.x - 0.5) * vQuadSizePx.x;
      float halfW = vCoreWidthPx * 0.5;
      float coreMask = 1.0 - smoothstep(halfW * 0.35, halfW + 0.3, pxX);
      float rimMask = smoothstep(halfW * 0.25, halfW + 0.2, pxX) * (1.0 - smoothstep(halfW + 0.35, halfW + 1.25, pxX));
      float shapeAlpha = clamp(coreMask + rimMask * 0.25 * (1.0 - coreMask), 0.0, 1.0);

      float headMask = smoothstep(0.0, 0.06, vUv.y);
      float tailInv = clamp(1.0 - vUv.y, 0.0, 1.0);
      float tailProfile = 0.34 + tailInv * 0.66;
      float alpha = shapeAlpha * headMask * tailProfile * depthOpacity * vEdgeFade * uOpacity * vSparkle * figMask;
      if (alpha < 0.004) discard;

      vec3 coreCol = mix(uTintColor, vec3(1.0, 0.94, 0.72), uSunshower * 0.52);
      coreCol = mix(coreCol, vec3(0.84, 0.76, 0.58), uDustMix * 0.42);
      vec3 finalCol = mix(rimCol, coreCol, clamp(coreMask / max(0.001, shapeAlpha), 0.0, 1.0));

      gl_FragColor = vec4(clamp(finalCol, 0.0, 1.0), clamp(alpha, 0.0, 0.96));
    } else if (vParticleKind < 1.5) {
      vec2 p = (vUv - 0.5) * 2.0;
      float r = length(p);
      if (r > 1.0) discard;

      float angle = r > 0.0001 ? atan(p.y, p.x) : 0.0;
      float roundShape = 0.96 + 0.04 * cos(angle * 6.0);
      float rPx = length((vUv - 0.5) * vQuadSizePx);
      float flakeR = max(0.8, vCoreWidthPx * 0.5);
      float nr = rPx / flakeR;
      float coreMask = clamp(
        (1.0 - smoothstep(flakeR * 0.42, flakeR + 0.15, rPx)) * (0.72 + 0.28 * exp(-nr * nr * 1.4)) * roundShape,
        0.0,
        1.0
      );
      float rimMask = smoothstep(flakeR * 0.72, flakeR + 0.1, rPx) * (1.0 - smoothstep(flakeR + 0.25, flakeR + 1.15, rPx));
      float shapeAlpha = clamp(coreMask + rimMask * 0.25 * (1.0 - coreMask), 0.0, 1.0);

      float alpha = shapeAlpha * depthOpacity * vEdgeFade * uOpacity * vSparkle * figMask;
      if (alpha < 0.004) discard;

      vec3 snowCol = mix(rimCol, vec3(1.0, 1.0, 1.0), clamp(coreMask / max(0.001, shapeAlpha), 0.0, 1.0));
      gl_FragColor = vec4(snowCol, clamp(alpha, 0.0, 0.96));
    } else if (vParticleKind < 2.5) {
      float xFade = smoothstep(0.0, 0.15, vUv.x) * (1.0 - smoothstep(0.85, 1.0, vUv.x));
      float halfW = vCoreWidthPx * 0.5;
      float waveA = 0.5 + 0.20 * sin(vUv.x * 6.28318 + vPhase * 6.28318);
      float dAPx = abs(vUv.y - waveA) * vQuadSizePx.y;
      float coreA = 1.0 - smoothstep(halfW * 0.3, halfW + 0.4, dAPx);
      float rimA = smoothstep(halfW * 0.25, halfW + 0.3, dAPx) * (1.0 - smoothstep(halfW + 0.45, halfW + 1.35, dAPx));
      float waveB = waveA + 0.18 * cos(vUv.x * 4.5 + vPhase * 4.1);
      float dBPx = abs(vUv.y - waveB) * vQuadSizePx.y;
      float coreB = (1.0 - smoothstep(halfW * 0.2, halfW + 0.25, dBPx)) * 0.58;
      float coreMask = clamp(max(coreA, coreB), 0.0, 1.0);
      float rimMask = clamp(rimA, 0.0, 1.0);
      float shapeAlpha = clamp(coreMask + rimMask * 0.25 * (1.0 - coreMask), 0.0, 1.0);

      float alpha = xFade * shapeAlpha * depthOpacity * vEdgeFade * uOpacity * vSparkle * figMask;
      if (alpha < 0.004) discard;

      vec3 windCore = mix(vec3(0.933, 0.957, 0.980), vec3(0.82, 0.74, 0.54), uDustMix * 0.65);
      vec3 windCol = mix(rimCol, windCore, clamp(coreMask / max(0.001, shapeAlpha), 0.0, 1.0));
      gl_FragColor = vec4(windCol, clamp(alpha, 0.0, 0.92));
    } else {
      vec2 ep = (vUv - 0.5) * vQuadSizePx;
      vec2 scaled = vec2(ep.x / max(0.8, vCoreWidthPx * 0.62), ep.y / max(0.8, vCoreWidthPx * 0.38));
      float er = length(scaled);
      if (er > 1.75) discard;

      float coreMask = 1.0 - smoothstep(0.68, 1.05, er);
      float rimMask = smoothstep(0.82, 1.05, er) * (1.0 - smoothstep(1.12, 1.55, er));
      float shapeAlpha = clamp(coreMask + rimMask * 0.25 * (1.0 - coreMask), 0.0, 1.0);

      float alpha = shapeAlpha * depthOpacity * vEdgeFade * uOpacity * figMask;
      if (alpha < 0.004) discard;

      vec3 leafCol = mix(vec3(0.62, 0.49, 0.31), vec3(0.79, 0.66, 0.42), fract(vPhase * 7.13));
      vec3 finalCol = mix(rimCol, leafCol, clamp(coreMask / max(0.001, shapeAlpha), 0.0, 1.0));
      gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.92));
    }
  }
`;

const STUDIO_RIPPLE_VERT = `
  attribute vec3 aCenter;
  attribute vec3 aRippleParams; // x: phase, y: speed, z: maxRadius

  uniform float uTime;

  varying vec2 vUv;
  varying float vProg;

  void main() {
    vUv = uv;
    float prog = fract(aRippleParams.x + uTime * aRippleParams.y);
    vProg = prog;

    float radius = aRippleParams.z * (0.28 + 0.72 * prog);
    vec3 worldPos = vec3(
      aCenter.x + position.x * radius * 2.0,
      aCenter.y,
      aCenter.z + position.z * radius * 2.0
    );
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const STUDIO_RIPPLE_FRAG = `
  uniform float uOpacity;
  uniform vec3 uColor;
  uniform vec3 uHighlightColor;

  varying vec2 vUv;
  varying float vProg;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float dist = length(p);
    if (dist > 1.0) discard;

    float lifeInv = clamp(1.0 - vProg, 0.0, 1.0);
    float lifeEnv = smoothstep(0.0, 0.07, vProg) * lifeInv * lifeInv;

    float d1 = abs(dist - 0.90);
    float ring1 = exp(-d1 * d1 * 640.0);
    float d1Rim = abs(dist - 0.935);
    float ring1Rim = exp(-d1Rim * d1Rim * 520.0) * 0.25;

    float d2 = abs(dist - 0.62);
    float ring2 = exp(-d2 * d2 * 480.0) * 0.56 * smoothstep(0.12, 0.32, vProg);

    float impactFade = 1.0 - smoothstep(0.02, 0.22, vProg);
    float impactDot = exp(-dist * dist * 40.0) * impactFade * 0.9;

    float sheen = 0.76 + 0.24 * clamp(-p.y, -1.0, 1.0);
    float lightRing = ring1 + ring2 + impactDot;
    float shapeAlpha = clamp(lightRing + ring1Rim * (1.0 - clamp(lightRing, 0.0, 1.0)), 0.0, 1.0);
    float alpha = shapeAlpha * lifeEnv * sheen * uOpacity;
    if (alpha < 0.004) discard;

    vec3 rimCol = vec3(0.11, 0.15, 0.21);
    vec3 lightCol = mix(uColor, uHighlightColor, clamp(ring1 * 0.58 + impactDot, 0.0, 1.0));
    vec3 col = mix(rimCol, lightCol, clamp(lightRing / max(0.001, shapeAlpha), 0.0, 1.0));
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
  }
`;

const STUDIO_BOKEH_MOTE_VERT = `
  attribute vec4 aOrbit; // x: radius, y: baseY, z: angle, w: speed
  attribute vec2 aMoteStyle; // x: bobSpeed, y: scale

  uniform float uTime;
  uniform float uScaleBoost;

  varying vec2 vUv;
  varying float vTwinkle;

  void main() {
    vUv = uv;
    float theta = aOrbit.z + uTime * aOrbit.w;
    float mx = cos(theta) * aOrbit.x;
    float mz = sin(theta) * aOrbit.x * 0.58 - 0.12;
    float my = aOrbit.y + sin(uTime * aMoteStyle.x + aOrbit.z) * 0.12;

    float radius = 0.017 * aMoteStyle.y * uScaleBoost;
    vTwinkle = 0.55 + 0.45 * sin(uTime * (1.35 + aMoteStyle.x * 0.4) + aOrbit.z * 3.0);

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = vec3(mx, my, mz) + (camRight * position.x + camUp * position.y) * radius * 2.0;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const STUDIO_BOKEH_MOTE_FRAG = `
  uniform float uOpacity;
  uniform vec3 uColor;

  varying vec2 vUv;
  varying float vTwinkle;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    float core = exp(-r * r * 5.2);
    float ring = exp(-((r - 0.62) * (r - 0.62)) * 26.0) * 0.24;
    float edgeSoft = 1.0 - smoothstep(0.75, 1.0, r);

    float alpha = (core * 0.85 + ring) * edgeSoft * vTwinkle * uOpacity;
    if (alpha < 0.004) discard;

    vec3 col = mix(uColor, vec3(1.0, 0.99, 0.95), core * 0.55);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
  }
`;

function seededHash(n: number): number {
  const s = Math.sin(n) * 43758.5453123;
  return s - Math.floor(s);
}

export function createStudioPrecipSystem(
  count: number,
  isSoftwareGl: boolean
): {
  mesh: THREE.Mesh;
  uniforms: StudioPrecipUniforms;
} {
  // Never truncate below low-tier weather counts on software GL.
  const activeCount = isSoftwareGl ? Math.min(180, count) : count;
  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseQuad.index;
  geo.attributes.position = baseQuad.attributes.position;
  geo.attributes.uv = baseQuad.attributes.uv;
  geo.instanceCount = activeCount;
  baseQuad.dispose();

  const seeds = generatePrecipSeeds(activeCount);
  const origins = new Float32Array(activeCount * 3);
  const params = new Float32Array(activeCount * 4);

  for (let i = 0; i < activeCount; i += 1) {
    const seed = seeds[i];
    origins[i * 3] = seed.normX;
    origins[i * 3 + 1] = seed.normY;
    origins[i * 3 + 2] = seed.z;

    params[i * 4] = seed.speed;
    params[i * 4 + 1] = seed.phase;
    params[i * 4 + 2] = seed.depthTier + (seed.isSpeckSlot ? 4 : 0);
    params[i * 4 + 3] = seed.sizeJitter;
  }

  geo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origins, 3));
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));

  const uniforms: StudioPrecipUniforms = {
    uTime: { value: 0 },
    uMode: { value: 0 },
    uOpacity: { value: 0.85 },
    uTintColor: { value: new THREE.Color(0xe6f0fb) },
    uKeyColor: { value: new THREE.Color(0xe6f0fb) },
    uWindTilt: { value: 0.18 },
    uSunshower: { value: 0 },
    uDustMix: { value: 0 },
    uTyphoon: { value: 0 },
    uSizePx: { value: 36 },
    uSizeNear: { value: 36 },
    uSizeMid: { value: 25 },
    uSizeFar: { value: 16 },
    uSpeedScale: { value: 1.0 },
    uPxToWorld: { value: 0.006 },
    uCamAspect: { value: 393 / 640 },
    uLookAtY: { value: STAGE_PRECIP_CAMERA.lookAtY },
    uViewport: { value: new THREE.Vector2(393, 640) },
    uHasFigureMask: { value: 0 },
    uFaceRect: { value: new THREE.Vector4(0.37, 0.16, 0.63, 0.3) },
    uTorsoRect: { value: new THREE.Vector4(0.32, 0.3, 0.68, 0.66) },
    uFaceOpacityScale: { value: STAGE_FACE_WEATHER_OPACITY },
    uClothesOpacityScale: { value: STAGE_CLOTHES_WEATHER_OPACITY },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: STUDIO_PRECIP_VERT,
    fragmentShader: STUDIO_PRECIP_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return { mesh, uniforms };
}

export function createStudioRippleSystem(count: number): {
  mesh: THREE.Mesh;
  uniforms: StudioRippleUniforms;
} {
  const basePlane = new THREE.PlaneGeometry(1, 1);
  basePlane.rotateX(-Math.PI / 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = basePlane.index;
  geo.attributes.position = basePlane.attributes.position;
  geo.attributes.uv = basePlane.attributes.uv;
  geo.instanceCount = count;
  basePlane.dispose();

  const centers = new Float32Array(count * 3);
  const rippleParams = new Float32Array(count * 3);

  for (let i = 0; i < count; i += 1) {
    const f1 = seededHash((i + 3) * 41.331);
    const f2 = seededHash((i + 11) * 93.173);
    const f3 = seededHash((i + 23) * 27.619);

    const angle = f1 * Math.PI * 2;
    const dist = 0.24 + Math.sqrt(f2) * 1.18;
    const rx = Math.cos(angle) * dist * 1.18;
    const rz = -0.22 + Math.sin(angle) * dist * 0.68;

    centers[i * 3] = rx;
    centers[i * 3 + 1] = 0.024;
    centers[i * 3 + 2] = Math.min(0.46, rz);

    rippleParams[i * 3] = (i / count + f3 * 0.13) % 1;
    rippleParams[i * 3 + 1] = 0.42 + (i % 5) * 0.085;
    rippleParams[i * 3 + 2] = 0.14 + f3 * 0.16;
  }

  geo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(centers, 3));
  geo.setAttribute('aRippleParams', new THREE.InstancedBufferAttribute(rippleParams, 3));

  const uniforms: StudioRippleUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0.52 },
    uColor: { value: new THREE.Color(0xe6f0fb) },
    uHighlightColor: { value: new THREE.Color(0xffffff) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: STUDIO_RIPPLE_VERT,
    fragmentShader: STUDIO_RIPPLE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return { mesh, uniforms };
}

export function createStudioBokehMoteSystem(count: number): {
  mesh: THREE.Mesh;
  uniforms: StudioBokehMoteUniforms;
} {
  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseQuad.index;
  geo.attributes.position = baseQuad.attributes.position;
  geo.attributes.uv = baseQuad.attributes.uv;
  geo.instanceCount = count;
  baseQuad.dispose();

  const orbits = new Float32Array(count * 4);
  const styles = new Float32Array(count * 2);

  for (let i = 0; i < count; i += 1) {
    const frac = i / count;
    orbits[i * 4] = 0.64 + (i % 6) * 0.17;
    orbits[i * 4 + 1] = 0.32 + frac * 2.25;
    orbits[i * 4 + 2] = frac * Math.PI * 6.0;
    orbits[i * 4 + 3] = 0.2 + (i % 5) * 0.045;

    styles[i * 2] = 0.85 + (i % 4) * 0.22;
    styles[i * 2 + 1] = 0.72 + (i % 4) * 0.18;
  }

  geo.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(orbits, 4));
  geo.setAttribute('aMoteStyle', new THREE.InstancedBufferAttribute(styles, 2));

  const uniforms: StudioBokehMoteUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0.45 },
    uColor: { value: new THREE.Color(0xf4d27a) },
    uScaleBoost: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: STUDIO_BOKEH_MOTE_VERT,
    fragmentShader: STUDIO_BOKEH_MOTE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  return { mesh, uniforms };
}
