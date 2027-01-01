import * as THREE from 'three';

/**
 * Lens-bokeh motes of the indoor stages. Outdoor weather is drawn by `src/stageWeather`.
 */

export interface StudioBokehMoteUniforms {
  uTime: { value: number };
  uOpacity: { value: number };
  uColor: { value: THREE.Color };
  uScaleBoost: { value: number };
}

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
