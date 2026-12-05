import * as THREE from 'three';

/**
 * Photorealistic GPU-Driven 3D Studio Weather Shaders (v2.0 — 100% Original MIT GLSL)
 *
 * Modes (`uMode`):
 * - 0: Hair-thin 3-depth-tier rain filaments (supports normal rain, vivid golden sunshower,
 *      khaki compound mud rain, and 45-deg wind-whipped typhoon)
 * - 1: Soft glowing bokeh crystalline snowflakes
 * - 2: Silky flowing atmospheric wind / khaki dust haze ribbons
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
  attribute vec3 aOrigin;
  attribute vec4 aParams; // x: speed, y: phase, z: depthTier (0 far, 1 mid, 2 near), w: sizeJitter

  uniform float uTime;
  uniform float uMode;
  uniform float uWindTilt;
  uniform float uTyphoon;

  varying vec2 vUv;
  varying float vDepthTier;
  varying float vSparkle;
  varying float vEdgeFade;
  varying float vParticleKind; // 0 = streak, 1 = snowflake/slush, 2 = wind ribbon

  void main() {
    vUv = uv;
    vDepthTier = aParams.z;

    float speed = aParams.x;
    float phase = aParams.y;
    float tier = aParams.z;
    float jitter = aParams.w;

    vec3 center = aOrigin;
    float width = 0.0028;
    float height = 0.28;
    float tilt = uWindTilt;

    // Determine effective per-particle kind (Mode 3 splits 52% rain streaks / 48% wet snow slush)
    bool isSleetSnow = (uMode > 2.5) && (fract(phase * 11.73) > 0.52);

    if (uMode < 0.5 || (uMode > 2.5 && !isSleetSnow)) {
      vParticleKind = 0.0;
      float fallSpan = 4.9;
      float gust = uTyphoon > 0.5 ? (1.0 + 0.45 * sin(uTime * 1.5 + phase * 3.0)) : 1.0;
      float fallSpeed = mix(4.2, 7.6, tier * 0.5) * speed * (uTyphoon > 0.5 ? 1.65 * gust : 1.0);
      float prog = fract((aOrigin.y + uTime * fallSpeed) / fallSpan);
      float y = 4.35 - prog * fallSpan;
      float activeTilt = tilt * (uTyphoon > 0.5 ? (0.85 + 0.35 * gust) : 1.0);
      float x = aOrigin.x - (4.35 - y) * activeTilt;
      center = vec3(x, y, aOrigin.z);

      width = mix(0.0019, 0.0046, tier * 0.5) * jitter;
      height = mix(0.20, 0.46, tier * 0.5) * jitter * (uTyphoon > 0.5 ? 1.38 : 1.0);
      tilt = activeTilt;
      vEdgeFade = smoothstep(0.0, 0.12, prog) * (1.0 - smoothstep(0.86, 1.0, prog));
      vSparkle = 0.65 + 0.35 * sin(phase * 17.0 + uTime * 9.0);
    } else if (uMode < 1.5 || isSleetSnow) {
      vParticleKind = 1.0;
      float fallSpan = 4.7;
      float speedScale = isSleetSnow ? 1.65 : 1.0;
      float fallSpeed = mix(0.45, 0.95, tier * 0.5) * speed * speedScale;
      float prog = fract((aOrigin.y + uTime * fallSpeed) / fallSpan);
      float y = 4.25 - prog * fallSpan;
      float swayAmp = isSleetSnow ? 0.14 : 0.24;
      float swayX = sin(uTime * (0.9 + 0.35 * speed) + phase * 6.28318) * swayAmp - (isSleetSnow ? (4.25 - y) * tilt * 0.6 : 0.0);
      float swayZ = cos(uTime * (0.7 + 0.25 * speed) + phase * 4.1) * 0.14;
      center = vec3(aOrigin.x + swayX, y, aOrigin.z + swayZ);

      float flakeSize = mix(0.011, 0.026, tier * 0.5) * jitter * (isSleetSnow ? 0.88 : 1.0);
      width = flakeSize;
      height = flakeSize * (isSleetSnow ? 1.22 : 1.0);
      tilt = isSleetSnow ? tilt * 0.45 : 0.0;
      vEdgeFade = smoothstep(0.0, 0.14, prog) * (1.0 - smoothstep(0.84, 1.0, prog));
      vSparkle = 0.72 + 0.28 * sin(phase * 13.0 + uTime * 3.2);
    } else {
      vParticleKind = 2.0;
      float spanX = 6.2;
      float prog = fract((aOrigin.x + 3.1 + uTime * 3.0 * speed) / spanX);
      float x = -3.1 + prog * spanX;
      float y = 0.38 + mod(aOrigin.y, 3.3) + sin(uTime * 1.15 + phase * 6.28318) * 0.22;
      center = vec3(x, y, aOrigin.z);

      width = mix(0.22, 0.48, tier * 0.5) * jitter;
      height = mix(0.0032, 0.0068, tier * 0.5);
      tilt = 0.0;
      vEdgeFade = smoothstep(0.0, 0.22, prog) * (1.0 - smoothstep(0.76, 1.0, prog));
      vSparkle = 0.75 + 0.25 * sin(phase * 9.0 + uTime * 2.1);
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

  varying vec2 vUv;
  varying float vDepthTier;
  varying float vSparkle;
  varying float vEdgeFade;
  varying float vParticleKind;

  void main() {
    if (vParticleKind < 0.5) {
      float xDist = abs(vUv.x - 0.5) * 2.0;
      float coreProfile = exp(-xDist * xDist * 5.2);

      float headMask = smoothstep(0.0, 0.10, vUv.y);
      float tailInv = clamp(1.0 - vUv.y, 0.0, 1.0);
      float tailProfile = tailInv * tailInv * 0.82 + tailInv * 0.18;
      float headGlint = exp(-((vUv.y - 0.11) * (vUv.y - 0.11)) * 68.0) * (uSunshower > 0.5 ? 1.15 : 0.62);

      float depthOpacity = vDepthTier < 0.5 ? 0.34 : (vDepthTier < 1.5 ? 0.68 : 0.42);
      float alpha = coreProfile * headMask * (tailProfile + headGlint) * depthOpacity * vEdgeFade * uOpacity * vSparkle;
      if (alpha < 0.004) discard;

      vec3 baseCol = mix(uTintColor, uKeyColor, 0.34);
      vec3 sunCol = vec3(1.0, 0.93, 0.70);
      vec3 dustCol = vec3(0.68, 0.61, 0.44);
      vec3 finalCol = mix(baseCol, sunCol, uSunshower * (0.62 + headGlint * 0.38));
      finalCol = mix(finalCol, dustCol, uDustMix * 0.58);
      finalCol += vec3(0.22, 0.24, 0.28) * headGlint;

      gl_FragColor = vec4(clamp(finalCol, 0.0, 1.0), clamp(alpha, 0.0, 0.82));
    } else if (vParticleKind < 1.5) {
      vec2 p = (vUv - 0.5) * 2.0;
      float r = length(p);
      if (r > 1.0) discard;

      float softDisc = 1.0 - smoothstep(0.12, 1.0, r);
      float bokehBlur = mix(0.85, 0.58, vDepthTier * 0.5);
      float core = exp(-r * r * (3.6 * bokehBlur));
      float angle = r > 0.0001 ? atan(p.y, p.x) : 0.0;
      float hexStar = 0.86 + 0.14 * cos(angle * 6.0);

      float depthOpacity = vDepthTier < 0.5 ? 0.42 : (vDepthTier < 1.5 ? 0.78 : 0.52);
      float alpha = (core * 0.72 + softDisc * 0.28) * hexStar * depthOpacity * vEdgeFade * uOpacity * vSparkle;
      if (alpha < 0.005) discard;

      vec3 snowCol = mix(vec3(0.88, 0.94, 1.0), vec3(1.0, 1.0, 1.0), core);
      gl_FragColor = vec4(snowCol, clamp(alpha, 0.0, 0.86));
    } else {
      float xFade = smoothstep(0.0, 0.34, vUv.x) * (1.0 - smoothstep(0.66, 1.0, vUv.x));
      float yDist = abs(vUv.y - 0.5) * 2.0;
      float yCore = exp(-yDist * yDist * 4.2);
      float alpha = xFade * yCore * vEdgeFade * uOpacity * 0.38 * vSparkle;
      if (alpha < 0.004) discard;

      // Muted khaki silk mist for dust vs cool silver mist for wind
      vec3 windCol = mix(uTintColor, vec3(0.66, 0.60, 0.43), uDustMix * 0.78);
      gl_FragColor = vec4(windCol, clamp(alpha, 0.0, 0.42));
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

    float d1 = abs(dist - 0.92);
    float ring1 = exp(-d1 * d1 * 920.0);

    float d2 = abs(dist - 0.66);
    float ring2 = exp(-d2 * d2 * 640.0) * 0.48 * smoothstep(0.14, 0.34, vProg);

    float impactFade = 1.0 - smoothstep(0.02, 0.16, vProg);
    float impactDot = exp(-dist * dist * 58.0) * impactFade * 0.72;

    float sheen = 0.72 + 0.28 * clamp(-p.y, -1.0, 1.0);
    float alpha = (ring1 + ring2 + impactDot) * lifeEnv * sheen * uOpacity;
    if (alpha < 0.004) discard;

    vec3 col = mix(uColor, uHighlightColor, clamp(ring1 * 0.65 + impactDot, 0.0, 1.0));
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.52));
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
  const activeCount = isSoftwareGl ? Math.min(64, count) : count;
  const baseQuad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseQuad.index;
  geo.attributes.position = baseQuad.attributes.position;
  geo.attributes.uv = baseQuad.attributes.uv;
  geo.instanceCount = activeCount;
  baseQuad.dispose();

  const origins = new Float32Array(activeCount * 3);
  const params = new Float32Array(activeCount * 4);

  for (let i = 0; i < activeCount; i += 1) {
    const f1 = seededHash((i + 1) * 12.9898);
    const f2 = seededHash((i + 7) * 78.233);
    const f3 = seededHash((i + 19) * 37.719);
    const f4 = seededHash((i + 31) * 53.173);

    const tierRoll = i / activeCount;
    const depthTier = tierRoll < 0.46 ? 0 : tierRoll < 0.88 ? 1 : 2;
    const z =
      depthTier === 0
        ? -2.7 + f3 * 1.35
        : depthTier === 1
          ? -1.15 + f3 * 2.05
          : 1.1 + f3 * 0.9;
    const xSpan = depthTier === 0 ? 6.4 : depthTier === 1 ? 5.2 : 4.2;

    origins[i * 3] = (f1 - 0.5) * xSpan;
    origins[i * 3 + 1] = f2 * 4.9;
    origins[i * 3 + 2] = z;

    params[i * 4] = 0.78 + f4 * 0.46;
    params[i * 4 + 1] = f1;
    params[i * 4 + 2] = depthTier;
    params[i * 4 + 3] = 0.78 + (i % 5) * 0.11;
  }

  geo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origins, 3));
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));

  const uniforms: StudioPrecipUniforms = {
    uTime: { value: 0 },
    uMode: { value: 0 },
    uOpacity: { value: 0.55 },
    uTintColor: { value: new THREE.Color(0xc8dcf8) },
    uKeyColor: { value: new THREE.Color(0xe2eeff) },
    uWindTilt: { value: 0.11 },
    uSunshower: { value: 0 },
    uDustMix: { value: 0 },
    uTyphoon: { value: 0 },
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
    uOpacity: { value: 0.44 },
    uColor: { value: new THREE.Color(0xc4dbf8) },
    uHighlightColor: { value: new THREE.Color(0xf0f7ff) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: STUDIO_RIPPLE_VERT,
    fragmentShader: STUDIO_RIPPLE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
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
