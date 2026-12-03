import * as THREE from 'three';

const FULLSCREEN_QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Metallic haute-couture foil wrapper shader for the 3D booster pack body & tear strip.
 * Combines brushed satin metallic sheen, Fresnel tier rim glow, animated diagonal specular sweep,
 * embossed label texture, and a blazing HDR plasma glow along the active tear seam.
 */
export function createPackFoilShaderMaterial(
  labelTex: THREE.Texture | null,
  isTopStrip: boolean
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uTear: { value: 0 },
      uCharge: { value: 0 },
      uRainbow: { value: 0 },
      uTierColor: { value: new THREE.Color(0xd8b27a) },
      uSecondaryColor: { value: new THREE.Color(0xf5d06b) },
      uLabelTex: { value: labelTex },
      uHasLabel: { value: labelTex ? 1.0 : 0.0 },
      uIsTopStrip: { value: isTopStrip ? 1.0 : 0.0 },
      uOpacity: { value: 1.0 },
    },
    transparent: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uCharge;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float breath = sin(uTime * 2.6 + pos.y * 2.0) * 0.008 * (1.0 + uCharge * 1.4);
        pos.z += breath;
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uTear;
      uniform float uCharge;
      uniform float uRainbow;
      uniform vec3 uTierColor;
      uniform vec3 uSecondaryColor;
      uniform sampler2D uLabelTex;
      uniform float uHasLabel;
      uniform float uIsTopStrip;
      uniform float uOpacity;

      vec3 spectralColor(float t) {
        vec3 a = vec3(0.55, 0.52, 0.58);
        vec3 b = vec3(0.45, 0.45, 0.45);
        vec3 c = vec3(1.0, 1.0, 1.0);
        vec3 d = vec3(0.00, 0.33, 0.67);
        return a + b * cos(6.28318 * (c * t + d));
      }

      void main() {
        vec3 n = normalize(vNormalDir);
        vec3 v = normalize(vViewDir);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.4);

        // Satin obsidian-titanium metallic foil base with vertical brushed micro-sheen
        float grain = sin(vUv.x * 180.0) * 0.015 + sin(vUv.y * 90.0 + vUv.x * 24.0) * 0.01;
        vec3 baseMetal = mix(vec3(0.08, 0.085, 0.105), vec3(0.20, 0.21, 0.25), vUv.y * 0.65 + 0.2);
        baseMetal += vec3(grain);

        // Crimped metallic seal ridges near top & bottom edges
        float crimpZone = uIsTopStrip > 0.5
          ? smoothstep(0.55, 0.92, vUv.y)
          : smoothstep(0.12, 0.02, vUv.y);
        float crimpRibs = sin(vUv.x * 96.0) * 0.5 + 0.5;
        baseMetal += vec3(0.12, 0.13, 0.16) * crimpZone * crimpRibs;

        // Diagonal luxury foil specular sweep
        float sweepCoord = vUv.x * 0.85 + vUv.y * 0.55 - fract(uTime * 0.28) * 2.2 + 0.6;
        float sweepBand = exp(-pow(sweepCoord * 5.2, 2.0));
        vec3 sweepTint = mix(vec3(0.95, 0.96, 1.0), uSecondaryColor, 0.35 + uCharge * 0.45);
        if (uRainbow > 0.5) {
          sweepTint = mix(sweepTint, spectralColor(vUv.x * 1.4 + vUv.y * 0.8 - uTime * 0.55), 0.78);
        }

        vec3 activeGlow = uRainbow > 0.5
          ? spectralColor(vUv.y * 1.1 + uTime * 0.45)
          : mix(uTierColor, uSecondaryColor, vUv.y);

        vec3 col = baseMetal + sweepTint * sweepBand * (0.42 + uCharge * 0.65);

        // Embossed iNVTRY atelier front graphic
        if (uHasLabel > 0.5) {
          vec4 lbl = texture2D(uLabelTex, vUv);
          vec3 foilInk = mix(vec3(0.88, 0.90, 0.94), activeGlow * 1.45, 0.22 + uCharge * 0.6);
          col = mix(col, foilInk, lbl.a * 0.92);
        }

        // Fresnel rim glow intensifies dramatically with charge & tear
        col += activeGlow * fresnel * (0.48 + uCharge * 1.55);

        // Blazing HDR tear-edge glow right along the split boundary
        float seamDist = uIsTopStrip > 0.5 ? vUv.y : (1.0 - vUv.y);
        float tearMask = smoothstep(uTear + 0.04, uTear - 0.08, vUv.x) * step(0.01, uTear);
        float seamGlow = exp(-seamDist * 22.0) * tearMask;
        float tipHotspot = exp(-length(vec2((vUv.x - uTear) * 5.0, seamDist * 14.0))) * step(0.01, uTear) * (1.0 - step(0.99, uTear));
        col += activeGlow * seamGlow * 2.4;
        col += vec3(1.8, 1.9, 2.2) * tipHotspot * 1.8;

        // Inner energy swell pulsing from top slit before full burst
        col += activeGlow * exp(-seamDist * 5.0) * uCharge * 1.35;

        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
}

/**
 * Volumetric radial God-Ray + Voronoi plasma burst backdrop shader.
 * Produces smooth HDR luminance rays that bloom dramatically via UnrealBloomPass.
 */
export function createEnergyBurstShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uExpand: { value: 0.2 },
      uRainbow: { value: 0 },
      uPrimaryColor: { value: new THREE.Color(0x60a5fa) },
      uSecondaryColor: { value: new THREE.Color(0x38bdf8) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: FULLSCREEN_QUAD_VERT,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;
      uniform float uIntensity;
      uniform float uExpand;
      uniform float uRainbow;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;

      vec3 spectral(float t) {
        return 0.52 + 0.48 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
      }

      void main() {
        if (uIntensity <= 0.002) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float ang = atan(p.y, p.x);

        // Multi-frequency rotating volumetric god-rays
        float ray1 = sin(ang * 10.0 + uTime * 1.6) * 0.5 + 0.5;
        float ray2 = sin(ang * 18.0 - uTime * 2.4 + r * 3.0) * 0.5 + 0.5;
        float ray3 = sin(ang * 5.0 + uTime * 0.9) * 0.5 + 0.5;
        float rays = pow(ray1 * 0.5 + ray2 * 0.35 + ray3 * 0.15, 2.2);

        float radialFalloff = exp(-r * (2.6 - clamp(uExpand, 0.0, 1.0) * 1.35));
        float coreHalo = exp(-r * r * 9.5);
        float edgeMask = smoothstep(1.05, 0.35, r);

        vec3 tint = uRainbow > 0.5
          ? spectral(ang / 6.28318 + uTime * 0.22 + r * 0.25)
          : mix(uPrimaryColor, uSecondaryColor, ray2);

        vec3 col = tint * (rays * radialFalloff * 1.85 + coreHalo * 1.55);
        col += vec3(1.0, 0.98, 0.96) * coreHalo * 1.15;
        float alpha = clamp((rays * radialFalloff + coreHalo) * uIntensity * edgeMask, 0.0, 1.0);
        gl_FragColor = vec4(col * uIntensity * edgeMask, alpha);
      }
    `,
  });
}

/**
 * Custom GPU Points shader for silky circular bokeh orbs + diamond starlight glints.
 * Replaces flat geometric confetti with cinema-grade luminous embers.
 */
export function createBokehParticlesShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: 1 },
      uBurst: { value: 0 },
      uRainbow: { value: 0 },
      uPrimaryColor: { value: new THREE.Color(0xf5d06b) },
      uSecondaryColor: { value: new THREE.Color(0xffffff) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float aScale;
      attribute float aPhase;
      attribute float aKind;
      attribute vec3 aVelocity;
      varying float vPhase;
      varying float vKind;
      varying float vAlpha;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uBurst;

      void main() {
        vPhase = aPhase;
        vKind = aKind;
        vec3 pos = position;
        // Expand outward smoothly on burst + dreamy upward swirl drift
        pos += aVelocity * uBurst * (1.2 + sin(aPhase * 6.28) * 0.35);
        pos.x += sin(uTime * 1.3 + aPhase * 12.0) * 0.16;
        pos.y += mod(uTime * (0.28 + aScale * 0.06) + aPhase * 5.0, 5.4) - 2.7;
        pos.z += cos(uTime * 1.1 + aPhase * 9.0) * 0.14;

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        float dist = max(0.8, -mvPosition.z);
        float twinkle = 0.62 + 0.38 * sin(uTime * 4.2 + aPhase * 18.0);
        vAlpha = twinkle;
        gl_PointSize = clamp((aScale * (1.0 + uBurst * 0.45) * uPixelRatio * 95.0) / dist, 3.0, 44.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vPhase;
      varying float vKind;
      varying float vAlpha;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uRainbow;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;

      vec3 spectral(float t) {
        return 0.55 + 0.45 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
      }

      void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float shape;
        if (vKind > 0.65) {
          // 4-point starlight sparkle glint
          float crossGlow = exp(-abs(p.x) * 8.0) * exp(-abs(p.y) * 2.2)
                          + exp(-abs(p.y) * 8.0) * exp(-abs(p.x) * 2.2);
          float core = exp(-r * r * 10.0);
          shape = clamp(crossGlow * 0.72 + core, 0.0, 1.0);
        } else {
          // Silky circular lens bokeh orb with delicate luminous rim
          float disc = smoothstep(1.0, 0.25, r);
          float rim = exp(-pow((r - 0.68) * 5.2, 2.0)) * 0.45;
          shape = clamp(disc * 0.62 + rim + exp(-r * r * 5.0) * 0.45, 0.0, 1.0);
        }

        vec3 tint = uRainbow > 0.5
          ? spectral(vPhase + uTime * 0.25)
          : mix(uPrimaryColor, uSecondaryColor, fract(vPhase * 3.7));
        vec3 hdrCol = mix(tint, vec3(1.0), 0.32) * 1.55;
        float alpha = shape * vAlpha * uOpacity;
        gl_FragColor = vec4(hdrCol, alpha);
      }
    `,
  });
}

/**
 * Razor-sharp expanding chromatic shockwave ring shader.
 */
export function createShockwaveShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uOpacity: { value: 0 },
      uRainbow: { value: 0 },
      uColor: { value: new THREE.Color(0xf5d06b) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: FULLSCREEN_QUAD_VERT,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uProgress;
      uniform float uOpacity;
      uniform float uRainbow;
      uniform vec3 uColor;

      void main() {
        if (uOpacity <= 0.002) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float radius = mix(0.08, 0.96, uProgress);
        float width = mix(0.055, 0.018, uProgress);

        float ringR = exp(-pow((r - (radius + 0.012)) / width, 2.0));
        float ringG = exp(-pow((r - radius) / width, 2.0));
        float ringB = exp(-pow((r - (radius - 0.012)) / width, 2.0));

        vec3 col = uRainbow > 0.5
          ? vec3(ringR * 1.4, ringG * 1.35, ringB * 1.55)
          : uColor * (ringG * 1.45) + vec3(ringR, ringG, ringB) * 0.45;
        float alpha = max(max(ringR, ringG), ringB) * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Full-viewport additive whiteout / tier-tinted flash overlay plane.
 */
export function createFlashOverlayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
      uColor: { value: new THREE.Color(0xffffff) },
    },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    vertexShader: FULLSCREEN_QUAD_VERT,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uOpacity;
      uniform vec3 uColor;
      void main() {
        if (uOpacity <= 0.002) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float centerBoost = 1.0 - smoothstep(0.2, 1.35, length(p)) * 0.25;
        gl_FragColor = vec4(uColor * 1.45, uOpacity * centerBoost);
      }
    `,
  });
}
