import * as THREE from 'three';

/**
 * Creates a sculpted 3D apple silhouette via LatheGeometry (dimpled top crown,
 * plump rounded cheeks, tapered dimpled base) with clean cylindrical UVs for
 * seamless organic apple-skin texture wrapping.
 */
export function createSculptedAppleGeometry(radialSegments = 20): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -0.34),
    new THREE.Vector2(0.11, -0.39),
    new THREE.Vector2(0.24, -0.37),
    new THREE.Vector2(0.36, -0.25),
    new THREE.Vector2(0.43, -0.07),
    new THREE.Vector2(0.45, 0.11),
    new THREE.Vector2(0.41, 0.27),
    new THREE.Vector2(0.31, 0.38),
    new THREE.Vector2(0.18, 0.41),
    new THREE.Vector2(0.08, 0.35),
    new THREE.Vector2(0.001, 0.28),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegments);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a sculpted curved wooden stem rising from the apple crown dimple.
 */
export function createAppleStemGeometry(): THREE.BufferGeometry {
  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0.0, 0.27, 0.0),
    new THREE.Vector3(-0.02, 0.43, 0.02),
    new THREE.Vector3(-0.1, 0.54, 0.03)
  );
  const geo = new THREE.TubeGeometry(curve, 7, 0.032, 6, false);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a sculpted curved leaf geometry positioned at the top crown of each apple.
 */
export function createAppleLeafGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.17, 0.08, 0.25, 0.25);
  shape.quadraticCurveTo(0.08, 0.23, 0, 0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.035,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.translate(0.01, 0.35, -0.02);
  geo.rotateZ(-0.24);
  geo.rotateX(0.28);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a high-DPI 1152x128 sprite atlas containing digits 1..9 in 9 equal horizontal slots.
 * Rendered with bold high-contrast typography and crisp dark contour for instant scanability
 * during fast 120-second APPLE 10 play.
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
    const cy = cellSize * 0.54;

    const bgGrad = ctx.createRadialGradient(cx, cy - 2, 6, cx, cy, 46);
    bgGrad.addColorStop(0, 'rgba(10, 6, 22, 0.44)');
    bgGrad.addColorStop(0.68, 'rgba(10, 6, 22, 0.14)');
    bgGrad.addColorStop(1, 'rgba(10, 6, 22, 0)');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 46, 0, Math.PI * 2);
    ctx.fill();

    ctx.font =
      "800 84px 'Pretendard Variable', 'SF Pro Rounded', 'Inter', system-ui, -apple-system, sans-serif";

    ctx.lineWidth = 12;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(14, 7, 28, 0.9)';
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
 * Avoids heavy shader loops for instant compilation on Windows D3D11 FXC & iOS WebGL2.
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
          float pulse = 0.85 + 0.15 * sin(uTime * 16.0);
          tint = mix(vec3(1.0, 0.98, 0.82), vec3(0.55, 1.0, 0.72), 0.35 * pulse);
        } else if (vState > 2.5 && vState < 3.5) {
          tint = vec3(1.0, 0.72, 0.82);
        } else if (vState > 0.5 && vState < 1.5) {
          tint = vec3(0.86, 0.99, 1.0);
        } else if (vState > 3.5) {
          float hPulse = 0.5 + 0.5 * sin(uTime * 10.0);
          tint = mix(vec3(1.0), vec3(0.45, 0.96, 1.0), 0.55 * hPulse);
        }

        gl_FragColor = vec4(tex.rgb * tint, alpha);
      }
    `,
  });
}

/**
 * Custom GLSL Hybrid Neon Synthwave Arcade backdrop shader.
 * Seamlessly composites the Nano Banana 3 cosmic arcade artwork (cover-fit to any aspect ratio)
 * with live animated aurora breathing, Fever chromatic rim glow, and refractive plasma shockwaves.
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
          float radius = uPulseAge * 1.18;
          pulseRing = exp(-pow((dist - radius) * 11.0, 2.0)) * exp(-uPulseAge * 2.25);
          refractOffset = (delta / dist) * pulseRing * uPulseStrength * 0.018 / vec2(uAspect, 1.0);
        }

        vec3 deepTop = vec3(0.035, 0.025, 0.095);
        vec3 deepMid = vec3(0.065, 0.032, 0.145);
        vec3 deepBot = vec3(0.024, 0.015, 0.062);
        vec3 procCol = mix(deepBot, mix(deepMid, deepTop, smoothstep(0.35, 0.95, uv.y)), smoothstep(0.0, 0.55, uv.y));

        float w1 = sin(p.x * 2.2 + t * 0.55) * cos(p.y * 2.5 - t * 0.4);
        float w2 = cos(p.x * 3.1 - t * 0.45 + p.y * 1.9);
        vec3 neonCyan = vec3(0.0, 0.85, 0.98);
        vec3 neonMagenta = vec3(0.95, 0.14, 0.58);
        vec3 neonGold = vec3(1.0, 0.78, 0.18);

        float aurora1 = smoothstep(-0.3, 0.9, w1) * exp(-length(p - vec2(-0.35, 0.22)) * 1.15);
        float aurora2 = smoothstep(-0.2, 0.95, w2) * exp(-length(p - vec2(0.38, -0.18)) * 1.15);
        procCol += neonCyan * aurora1 * (0.20 + 0.14 * uFever);
        procCol += neonMagenta * aurora2 * (0.22 + 0.16 * uFever);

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
          coverUv += vec2(sin(t * 0.18) * 0.004, cos(t * 0.14) * 0.003);
          coverUv = clamp(coverUv, vec2(0.002), vec2(0.998));

          vec3 artCol;
          if (pulseRing > 0.02) {
            float rCh = texture2D(uBackdropTex, clamp(coverUv + refractOffset * 0.7, 0.002, 0.998)).r;
            float gCh = texture2D(uBackdropTex, coverUv).g;
            float bCh = texture2D(uBackdropTex, clamp(coverUv - refractOffset * 0.7, 0.002, 0.998)).b;
            artCol = vec3(rCh, gCh, bCh);
          } else {
            artCol = texture2D(uBackdropTex, coverUv).rgb;
          }
          artCol += neonCyan * aurora1 * (0.09 + 0.12 * uFever);
          artCol += neonMagenta * aurora2 * (0.10 + 0.14 * uFever);
          col = mix(procCol, artCol, uTexBlend);
        }

        if (uFever > 0.01) {
          float angle = atan(p.y, p.x);
          vec3 rainbow = 0.5 + 0.5 * cos(angle * 2.0 + t * 3.4 + vec3(0.0, 2.094, 4.188));
          float edgeMask = smoothstep(0.26, 0.92, length(p));
          col += mix(rainbow, neonGold, 0.35) * edgeMask * uFever * 0.32;
        }

        if (pulseRing > 0.002) {
          vec3 pulseCol = mix(vec3(0.18, 1.0, 0.75), vec3(1.0, 0.85, 0.25), uFever);
          col += pulseCol * pulseRing * uPulseStrength * 0.62;
        }

        if (uSoft > 0.01) {
          float luma = dot(col, vec3(0.299, 0.587, 0.114));
          col = mix(col, vec3(luma * 0.92 + 0.04, luma * 0.94 + 0.045, luma * 1.02 + 0.06), uSoft * 0.55);
        }

        float vig = smoothstep(1.42, 0.26, length(p));
        col *= (0.76 + 0.24 * vig);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Custom GLSL Animated Laser Energy Selection Field.
 * Renders crisp aspect-corrected glowing borders, illuminated corner targeting brackets,
 * animated diagonal scanlines, and state-reactive overdrive pulses in 1 draw call.
 */
export function createSelectionFieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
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

        float borderCore = 1.0 - smoothstep(0.03, 0.075, minD);
        float borderGlow = exp(-minD * 5.8) * 0.65;

        float cornerLen = min(0.36, min(size.x, size.y) * 0.38);
        float nearCornerX = step(distEdge.x, cornerLen);
        float nearCornerY = step(distEdge.y, cornerLen);
        float cornerMask = nearCornerX * nearCornerY * (1.0 - smoothstep(0.055, 0.11, minD));

        float diag = sin((pos.x - pos.y) * 5.5 - uTime * 7.5);
        float scan = smoothstep(0.35, 1.0, diag) * 0.16;

        vec2 g = abs(fract(pos * 1.8) - 0.5);
        float gridLine = (1.0 - smoothstep(0.0, 0.06, min(g.x, g.y))) * 0.08;

        vec3 baseCol = vec3(0.0, 0.94, 1.0);
        float fillAlpha = 0.14;

        if (uState > 0.5 && uState < 1.5) {
          float pulse = 0.5 + 0.5 * sin(uTime * 18.0);
          float sweep = 0.5 + 0.5 * sin((vUv.x + vUv.y) * 6.2831 - uTime * 8.0);
          baseCol = mix(vec3(0.22, 1.0, 0.34), vec3(1.0, 0.88, 0.22), 0.32 + 0.35 * sweep);
          fillAlpha = 0.22 + 0.10 * pulse;
          borderGlow *= 1.35;
        } else if (uState >= 1.5) {
          float hazard = step(0.0, sin((pos.x + pos.y) * 9.0 - uTime * 16.0)) * 0.14;
          baseCol = vec3(1.0, 0.12, 0.48);
          fillAlpha = 0.16 + hazard;
        }

        float intensity = fillAlpha + scan + gridLine + borderGlow + borderCore * 0.95 + cornerMask * 0.85;
        vec3 finalCol = mix(baseCol, vec3(1.0), clamp(borderCore * 0.65 + cornerMask * 0.55, 0.0, 1.0));
        gl_FragColor = vec4(finalCol, clamp(intensity, 0.0, 0.96));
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
        gl_PointSize = clamp(aSize * (310.0 / max(1.0, -mvPosition.z)), 2.5, 72.0);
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
          float ang = uTime * 5.2 + vSpin;
          float cs = cos(ang);
          float sn = sin(ang);
          vec2 rc = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
          float rayH = exp(-abs(rc.y) * 26.0) * smoothstep(0.5, 0.0, abs(rc.x));
          float rayV = exp(-abs(rc.x) * 26.0) * smoothstep(0.5, 0.0, abs(rc.y));
          core = exp(-r * r * 34.0);
          intensity = clamp((rayH + rayV) * 0.95 + core, 0.0, 1.3);
        } else {
          core = exp(-r * r * 26.0);
          float halo = smoothstep(0.5, 0.0, r) * 0.65;
          intensity = core + halo;
        }

        vec3 finalCol = mix(vColor, vec3(1.0), clamp(core * 0.78, 0.0, 1.0));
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

        float ringOuter = smoothstep(0.64, 0.91, r) * smoothstep(1.0, 0.92, r);
        float ringMain = smoothstep(0.56, 0.85, r) * smoothstep(0.98, 0.86, r);
        float ringInner = smoothstep(0.42, 0.62, r) * smoothstep(0.74, 0.62, r) * 0.35;
        float rays = 0.82 + 0.18 * sin(ang * 12.0);
        float glow = smoothstep(0.32, 0.84, r) * smoothstep(1.0, 0.78, r) * 0.44;

        float a = (ringMain + ringInner + glow) * rays * uAlpha;
        if (a <= 0.005) discard;

        vec3 outerEdgeCol = mix(uColor, vec3(0.0, 0.95, 1.0), 0.45);
        vec3 col = mix(outerEdgeCol, uColor, ringMain);
        col = mix(col, vec3(1.0), clamp(ringMain * 0.62 + ringOuter * 0.25, 0.0, 1.0));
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
        float raysMain = pow(abs(cos(ang * 4.0)), 9.0);
        float raysSub = pow(abs(cos(ang * 4.0 + 0.7854)), 14.0) * 0.65;
        float radialFade = smoothstep(1.0, 0.0, r);
        float coreFlash = exp(-r * r * 14.0);

        float intensity = ((raysMain + raysSub) * radialFade * 0.85 + coreFlash) * uAlpha;
        if (intensity <= 0.005) discard;

        vec3 col = mix(uColor, vec3(1.0), clamp(coreFlash * 0.85, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(intensity, 0.0, 1.0));
      }
    `,
  });
}
