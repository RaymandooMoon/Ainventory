import * as THREE from 'three';

const APPLE_PROFILE_PTS: readonly [number, number][] = [
  [0.001, -0.35],
  [0.14, -0.41],
  [0.29, -0.37],
  [0.41, -0.22],
  [0.47, -0.02],
  [0.46, 0.18],
  [0.37, 0.34],
  [0.22, 0.42],
  [0.09, 0.34],
  [0.001, 0.27],
];

/**
 * Creates a faceted Jewel-Cut Crystal Apple geometry via non-indexed LatheGeometry.
 * Crisp diamond-cut facets catch cyan, magenta, and gold envMap reflections cleanly so every
 * apple reads unmistakably as a sculpted neon glass / ruby crystal jewel.
 */
export function createSculptedAppleGeometry(radialSegments = 10): THREE.BufferGeometry {
  const pts = APPLE_PROFILE_PTS.map(([r, y]) => new THREE.Vector2(r, y));
  const indexed = new THREE.LatheGeometry(pts, radialSegments);
  const faceted = indexed.toNonIndexed();
  indexed.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

/**
 * Creates a genuine 3D Half-Apple crystal shell for dramatic slicing VFX on Sum = 10 clears.
 * `side = -1` builds the left half; `side = 1` builds the right half.
 */
export function createAppleHalfGeometry(side: -1 | 1, radialSegments = 6): THREE.BufferGeometry {
  const pts = APPLE_PROFILE_PTS.map(([r, y]) => new THREE.Vector2(r, y));
  const phiStart = side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
  const indexed = new THREE.LatheGeometry(pts, radialSegments, phiStart, Math.PI);
  const faceted = indexed.toNonIndexed();
  indexed.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

/**
 * Creates the creamy luminous inner flesh cut-plane disc paired with a sliced 3D apple half.
 */
export function createAppleFleshCapGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.34);
  shape.bezierCurveTo(0.28, -0.39, 0.46, -0.16, 0.44, 0.14);
  shape.bezierCurveTo(0.41, 0.34, 0.21, 0.42, 0, 0.27);
  shape.bezierCurveTo(-0.21, 0.42, -0.41, 0.34, -0.44, 0.14);
  shape.bezierCurveTo(-0.46, -0.16, -0.28, -0.39, 0, -0.34);
  const geo = new THREE.ShapeGeometry(shape, 8);
  geo.rotateY(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a sleek metallic curved stem rising from the crystal apple crown dimple.
 */
export function createAppleStemGeometry(): THREE.BufferGeometry {
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0.0, 0.26, 0.0),
    new THREE.Vector3(-0.025, 0.43, 0.02),
    new THREE.Vector3(-0.11, 0.55, 0.03)
  );
  const geo = new THREE.TubeGeometry(curve, 6, 0.034, 6, false);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a beveled crystal emerald leaf positioned at the crown of each 3D apple.
 */
export function createAppleLeafGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.18, 0.09, 0.27, 0.27);
  shape.quadraticCurveTo(0.09, 0.24, 0, 0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.016,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.translate(0.01, 0.35, -0.02);
  geo.rotateZ(-0.24);
  geo.rotateX(0.28);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates an octagonal luminous socket ring pad seated behind every cell on the 3D arcade tray.
 */
export function createCellSocketGeometry(): THREE.BufferGeometry {
  const geo = new THREE.RingGeometry(0.36, 0.44, 8);
  geo.rotateZ(Math.PI / 8);
  return geo;
}

/**
 * Generates a high-DPI 1152x128 sprite atlas containing digits 1..9 in 9 equal horizontal slots.
 * Compact dark crystal lens backing lets ruby/gold jewel facets sparkle around crisp numerals.
 */
export function createDigitAtlasTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const slots = 9;
  const cellSize = 128;
  const canvas = document.createElement('canvas');
  canvas.width = slots * cellSize;
  canvas.height = cellSize;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < slots; i += 1) {
    const digit = String(i + 1);
    const cx = i * cellSize + cellSize * 0.5;
    const cy = cellSize * 0.53;

    const bgGrad = ctx.createRadialGradient(cx, cy - 2, 4, cx, cy, 42);
    bgGrad.addColorStop(0, 'rgba(8, 4, 22, 0.52)');
    bgGrad.addColorStop(0.62, 'rgba(8, 4, 22, 0.16)');
    bgGrad.addColorStop(1, 'rgba(8, 4, 22, 0)');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 42, 0, Math.PI * 2);
    ctx.fill();

    ctx.font =
      "850 82px 'Pretendard Variable', 'SF Pro Rounded', 'Inter', system-ui, -apple-system, sans-serif";

    ctx.lineWidth = 11;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(10, 5, 26, 0.94)';
    ctx.strokeText(digit, cx, cy);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(digit, cx, cy);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Single-draw-call instanced digit material (renders all 170 apple numbers cleanly in 1 draw call).
 */
export function createInstancedDigitMaterial(atlas: THREE.CanvasTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: true,
    depthWrite: false,
    uniforms: {
      uAtlas: { value: atlas },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aDigit;
      attribute float aState;
      attribute float aAlpha;

      varying vec2 vUv;
      varying float vState;
      varying float vAlpha;

      void main() {
        float slot = clamp(aDigit - 1.0, 0.0, 8.0);
        vUv = vec2((slot + uv.x) / 9.0, uv.y);
        vState = aState;
        vAlpha = aAlpha;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAtlas;
      uniform float uTime;

      varying vec2 vUv;
      varying float vState;
      varying float vAlpha;

      void main() {
        vec4 tex = texture2D(uAtlas, vUv);
        float alpha = tex.a * vAlpha;
        if (alpha < 0.02) discard;

        vec3 tint = vec3(1.0);
        if (vState > 1.5 && vState < 2.5) {
          float pulse = 0.8 + 0.2 * sin(uTime * 18.0);
          tint = mix(vec3(1.0, 0.98, 0.78), vec3(0.45, 1.0, 0.72), 0.42 * pulse);
        } else if (vState > 2.5 && vState < 3.5) {
          tint = vec3(1.0, 0.7, 0.82);
        } else if (vState > 0.5 && vState < 1.5) {
          tint = vec3(0.84, 0.99, 1.0);
        } else if (vState > 3.5) {
          float hPulse = 0.5 + 0.5 * sin(uTime * 10.0);
          tint = mix(vec3(1.0), vec3(0.42, 0.96, 1.0), 0.6 * hPulse);
        }

        gl_FragColor = vec4(tex.rgb * tint, alpha);
      }
    `,
  });
}

/**
 * Custom GLSL Hybrid Neon Crystal Arena backdrop shader.
 * Showcases Nano Banana 3 cyan crystal pillars, magenta prism arches & neon grid floor
 * with refractive shockwaves, living crystal shimmer, and Fever overdrive aurora.
 */
export function createNeonBackdropMaterial(): THREE.ShaderMaterial {
  const placeholderTex = new THREE.DataTexture(new Uint8Array([10, 6, 26, 255]), 1, 1);
  placeholderTex.needsUpdate = true;

  return new THREE.ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uTime: { value: 0 },
      uFever: { value: 0 },
      uSoft: { value: 0 },
      uPulseCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uPulseAge: { value: 10.0 },
      uPulseStrength: { value: 0.0 },
      uAspect: { value: 16 / 9 },
      uBackdropTex: { value: placeholderTex },
      uTexBlend: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.999, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFever;
      uniform float uSoft;
      uniform vec2 uPulseCenter;
      uniform float uPulseAge;
      uniform float uPulseStrength;
      uniform float uAspect;
      uniform sampler2D uBackdropTex;
      uniform float uTexBlend;

      varying vec2 vUv;

      void main() {
        vec2 uv = vUv;
        vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
        float t = uTime;

        vec2 refractOffset = vec2(0.0);
        float pulseRing = 0.0;
        if (uPulseStrength > 0.001 && uPulseAge < 1.6) {
          vec2 delta = (uv - uPulseCenter) * vec2(uAspect, 1.0);
          float dist = max(0.0001, length(delta));
          float radius = uPulseAge * 1.24;
          pulseRing = exp(-pow((dist - radius) * 10.0, 2.0)) * exp(-uPulseAge * 2.1);
          refractOffset = (delta / dist) * pulseRing * uPulseStrength * 0.024 / vec2(uAspect, 1.0);
        }

        vec3 deepTop = vec3(0.04, 0.03, 0.11);
        vec3 deepMid = vec3(0.07, 0.035, 0.16);
        vec3 deepBot = vec3(0.025, 0.018, 0.075);
        vec3 procCol = mix(deepBot, mix(deepMid, deepTop, smoothstep(0.35, 0.95, uv.y)), smoothstep(0.0, 0.55, uv.y));

        float w1 = sin(p.x * 2.2 + t * 0.65) * cos(p.y * 2.5 - t * 0.45);
        float w2 = cos(p.x * 3.1 - t * 0.5 + p.y * 1.9);
        vec3 neonCyan = vec3(0.0, 0.92, 1.0);
        vec3 neonMagenta = vec3(1.0, 0.16, 0.64);
        vec3 neonGold = vec3(1.0, 0.82, 0.22);

        float aurora1 = smoothstep(-0.3, 0.9, w1) * exp(-length(p - vec2(-0.55, 0.15)) * 1.05);
        float aurora2 = smoothstep(-0.2, 0.95, w2) * exp(-length(p - vec2(0.55, -0.1)) * 1.05);
        procCol += neonCyan * aurora1 * (0.24 + 0.18 * uFever);
        procCol += neonMagenta * aurora2 * (0.26 + 0.18 * uFever);

        vec3 col = procCol;
        if (uTexBlend > 0.005) {
          float texAspect = 16.0 / 9.0;
          vec2 coverUv = uv + refractOffset;
          if (uAspect > texAspect) {
            float scaleY = texAspect / uAspect;
            coverUv.y = (coverUv.y - 0.5) * scaleY + 0.5;
          } else {
            float scaleX = uAspect / texAspect;
            coverUv.x = (coverUv.x - 0.5) * scaleX + 0.5;
          }
          coverUv += vec2(sin(t * 0.22) * 0.0035, cos(t * 0.17) * 0.0025);
          coverUv = clamp(coverUv, vec2(0.002), vec2(0.998));

          vec3 artCol;
          if (pulseRing > 0.015) {
            float rCh = texture2D(uBackdropTex, clamp(coverUv + refractOffset * 0.85, 0.002, 0.998)).r;
            float gCh = texture2D(uBackdropTex, coverUv).g;
            float bCh = texture2D(uBackdropTex, clamp(coverUv - refractOffset * 0.85, 0.002, 0.998)).b;
            artCol = vec3(rCh, gCh, bCh);
          } else {
            artCol = texture2D(uBackdropTex, coverUv).rgb;
          }
          // Vibrant crystal pillar breathing on left/right stage flanks
          float breatheGlow = 1.06 + 0.08 * sin(t * 1.6 + uv.x * 3.14);
          artCol *= breatheGlow;
          artCol += neonCyan * aurora1 * (0.12 + 0.16 * uFever);
          artCol += neonMagenta * aurora2 * (0.14 + 0.18 * uFever);
          col = mix(procCol, artCol, uTexBlend);
        }

        if (uFever > 0.01) {
          float angle = atan(p.y, p.x);
          vec3 rainbow = 0.5 + 0.5 * cos(angle * 2.5 + t * 4.2 + vec3(0.0, 2.094, 4.188));
          float edgeMask = smoothstep(0.24, 0.88, length(p));
          col += mix(rainbow, neonGold, 0.38) * edgeMask * uFever * 0.44;
        }

        if (pulseRing > 0.002) {
          vec3 pulseCol = mix(vec3(0.18, 1.0, 0.78), vec3(1.0, 0.86, 0.24), uFever);
          col += pulseCol * pulseRing * uPulseStrength * 0.78;
        }

        if (uSoft > 0.01) {
          float luma = dot(col, vec3(0.299, 0.587, 0.114));
          col = mix(col, vec3(luma * 0.92 + 0.04, luma * 0.94 + 0.045, luma * 1.02 + 0.06), uSoft * 0.52);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Custom GLSL Animated Foreground Laser Energy Selection Field.
 * Renders crisp aspect-corrected glowing laser edges, targeting corner brackets,
 * animated energy scanlines, and electric EXACT-10 overdrive pulse in front of apples.
 */
export function createSelectionFieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: new THREE.Vector2(1, 1) },
      uState: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uSize;
      uniform float uState;
      varying vec2 vUv;

      void main() {
        vec2 size = max(uSize, vec2(0.18));
        vec2 pos = vUv * size;
        vec2 distEdge = min(pos, size - pos);
        float minD = min(distEdge.x, distEdge.y);

        float borderCore = 1.0 - smoothstep(0.035, 0.085, minD);
        float borderGlow = exp(-minD * 4.8) * 0.72;

        float cornerLen = min(0.42, min(size.x, size.y) * 0.42);
        float nearCornerX = step(distEdge.x, cornerLen);
        float nearCornerY = step(distEdge.y, cornerLen);
        float cornerMask = nearCornerX * nearCornerY * (1.0 - smoothstep(0.065, 0.13, minD));

        float diag = sin((pos.x - pos.y) * 6.0 - uTime * 9.0);
        float scan = smoothstep(0.42, 1.0, diag) * 0.14;

        vec3 baseCol = vec3(0.0, 0.96, 1.0);
        float fillAlpha = 0.09;

        if (uState > 0.5 && uState < 1.5) {
          float pulse = 0.5 + 0.5 * sin(uTime * 20.0);
          float sweep = 0.5 + 0.5 * sin((vUv.x + vUv.y) * 6.2831 - uTime * 10.0);
          baseCol = mix(vec3(0.2, 1.0, 0.42), vec3(1.0, 0.9, 0.24), 0.36 + 0.38 * sweep);
          fillAlpha = 0.18 + 0.10 * pulse;
          borderGlow *= 1.55;
        } else if (uState >= 1.5) {
          float hazard = step(0.0, sin((pos.x + pos.y) * 10.0 - uTime * 18.0)) * 0.12;
          baseCol = vec3(1.0, 0.14, 0.48);
          fillAlpha = 0.12 + hazard;
        }

        float intensity = fillAlpha + scan + borderGlow + borderCore * 1.15 + cornerMask * 1.0;
        vec3 finalCol = mix(baseCol, vec3(1.0), clamp(borderCore * 0.7 + cornerMask * 0.6, 0.0, 1.0));
        gl_FragColor = vec4(finalCol, clamp(intensity, 0.0, 0.95));
      }
    `,
  });
}

/**
 * Custom GLSL Katana Energy Slash Arc Shader for dramatic apple-slicing clears.
 */
export function createSlashArcMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color('#39FF14') },
      uProgress: { value: 0.0 },
      uAlpha: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uProgress;
      uniform float uAlpha;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv - 0.5;
        // Curved blade crescent across X
        float curveY = p.y - (p.x * p.x) * 0.26;
        float thickness = mix(0.055, 0.008, clamp(abs(p.x) * 2.1, 0.0, 1.0));
        float bladeCore = exp(-pow(curveY / max(0.004, thickness), 2.0));
        float bladeHalo = exp(-abs(curveY) * 12.0) * smoothstep(0.5, 0.08, abs(p.x)) * 0.65;

        // Fast sweep reveal along X
        float head = mix(-0.6, 0.72, clamp(uProgress * 1.8, 0.0, 1.0));
        float tail = mix(-0.85, 0.52, clamp(uProgress * 1.15, 0.0, 1.0));
        float sweepMask = smoothstep(head + 0.14, head - 0.04, p.x) * smoothstep(tail - 0.18, tail + 0.18, p.x);

        float intensity = (bladeCore * 1.45 + bladeHalo) * sweepMask * uAlpha;
        if (intensity <= 0.008) discard;
        vec3 col = mix(uColor, vec3(1.0), clamp(bladeCore * 0.85, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(intensity, 0.0, 1.0));
      }
    `,
  });
}

/**
 * Custom GLSL dual-shape additive particle material:
 * - `aShape < 0.5`: Juicy glowing fruit-splash orb with bright specular core.
 * - `aShape >= 0.5`: Rotating 4-point arcade diamond star-flare.
 */
export function createJuiceParticleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute vec3 aColor;
      attribute float aAlpha;
      attribute float aShape;

      varying vec3 vColor;
      varying float vAlpha;
      varying float vShape;
      varying float vSpin;

      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        vShape = aShape;
        vSpin = position.x * 2.3 + position.y * 1.9;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * (340.0 / max(1.0, -mvPosition.z)), 2.5, 82.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vShape;
      varying float vSpin;

      void main() {
        if (vAlpha <= 0.01) discard;
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c);
        if (r > 0.5) discard;

        float intensity;
        float core;
        if (vShape >= 0.5) {
          float ang = uTime * 5.8 + vSpin;
          float cs = cos(ang);
          float sn = sin(ang);
          vec2 rc = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
          float rayH = exp(-abs(rc.y) * 24.0) * smoothstep(0.5, 0.0, abs(rc.x));
          float rayV = exp(-abs(rc.x) * 24.0) * smoothstep(0.5, 0.0, abs(rc.y));
          core = exp(-r * r * 32.0);
          intensity = clamp((rayH + rayV) * 1.05 + core, 0.0, 1.35);
        } else {
          core = exp(-r * r * 24.0);
          float halo = smoothstep(0.5, 0.0, r) * 0.7;
          intensity = core + halo;
        }

        vec3 finalCol = mix(vColor, vec3(1.0), clamp(core * 0.8, 0.0, 1.0));
        gl_FragColor = vec4(finalCol * intensity, clamp(intensity * vAlpha, 0.0, 1.0));
      }
    `,
  });
}

/**
 * Custom GLSL chromatic-dispersion expanding neon shockwave ring shader.
 */
export function createShockwaveRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color('#39FF14') },
      uAlpha: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uAlpha;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv - 0.5;
        float r = length(p) * 2.0;
        float ang = atan(p.y, p.x);

        float ringOuter = smoothstep(0.62, 0.91, r) * smoothstep(1.0, 0.92, r);
        float ringMain = smoothstep(0.54, 0.85, r) * smoothstep(0.98, 0.86, r);
        float ringInner = smoothstep(0.4, 0.62, r) * smoothstep(0.74, 0.62, r) * 0.42;
        float rays = 0.82 + 0.18 * sin(ang * 12.0);
        float glow = smoothstep(0.3, 0.84, r) * smoothstep(1.0, 0.78, r) * 0.5;

        float a = (ringMain + ringInner + glow) * rays * uAlpha;
        if (a <= 0.005) discard;

        vec3 outerEdgeCol = mix(uColor, vec3(0.0, 0.95, 1.0), 0.48);
        vec3 col = mix(outerEdgeCol, uColor, ringMain);
        col = mix(col, vec3(1.0), clamp(ringMain * 0.66 + ringOuter * 0.28, 0.0, 1.0));
        gl_FragColor = vec4(col, a);
      }
    `,
  });
}

/**
 * Custom GLSL 8-ray supernova starburst hit-flash shader for clear impact moments.
 */
export function createBurstFlareMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color('#FFD700') },
      uAlpha: { value: 0.0 },
      uSpin: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uAlpha;
      uniform float uSpin;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv - 0.5;
        float r = length(p) * 2.0;
        if (r > 1.0) discard;

        float ang = atan(p.y, p.x) + uSpin;
        float raysMain = pow(abs(cos(ang * 4.0)), 8.0);
        float raysSub = pow(abs(cos(ang * 4.0 + 0.7854)), 13.0) * 0.7;
        float radialFade = smoothstep(1.0, 0.0, r);
        float coreFlash = exp(-r * r * 12.0);

        float intensity = ((raysMain + raysSub) * radialFade * 0.92 + coreFlash) * uAlpha;
        if (intensity <= 0.005) discard;

        vec3 col = mix(uColor, vec3(1.0), clamp(coreFlash * 0.88, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(intensity, 0.0, 1.0));
      }
    `,
  });
}
