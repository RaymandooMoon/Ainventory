import {
  BufferGeometry, Mesh, MeshDepthMaterial, ShaderMaterial, WebGLRenderTarget,
} from 'three';
import * as vsm from 'three/src/renderers/shaders/ShaderLib/vsm.glsl.js';
import { programsReady } from '../../utils/programReadiness.ts';
import { runSnowGroups } from './snowStart.ts';

// r187's compileAsync traverses hidden objects, but skips WebGLShadowMap's
// private depth and blur draws. Keep their equivalent programs referenced.
export function snowWarmup(renderer, scene, camera, manMaterials, caps, scarf, label) {
  const target = new WebGLRenderTarget(1, 1);
  /** @type {Array<MeshDepthMaterial | ShaderMaterial>} */
  const shadowMaterials = [
    new MeshDepthMaterial(),
    new MeshDepthMaterial({ map: scarf.map }),
    new MeshDepthMaterial({ map: label.material.map, side: label.material.side }),
  ];
  // The published three.module.js removes blank lines from GLSL. Match its
  // cache key and the position-only fullscreen triangle used by VSM.
  const packed = source => source.trim().replace(/\n+/g, '\n');
  const triangle = new BufferGeometry();
  triangle.setAttribute('position', label.geometry.attributes.position);
  for (const samples of [8, 14]) {
    for (const horizontal of [false, true]) {
      const defines = { VSM_SAMPLES: samples };
      if (horizontal) defines.HORIZONTAL_PASS = 1;
      shadowMaterials.push(new ShaderMaterial({
        defines, vertexShader: packed(vsm.vertex), fragmentShader: packed(vsm.fragment),
      }));
    }
  }
  const groups = [];
  const add = (mesh, fade = false, shadow = false) => {
    groups.push(async signal => {
      const material = mesh.material;
      const original = material.transparent;
      if (fade) material.transparent = true;
      if (shadow) renderer.setRenderTarget(target);
      try {
        const from = renderer.info.programs.length;
        await renderer.compileAsync(mesh, camera, scene);
        while (!signal.aborted && !programsReady(renderer, from)) {
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      } finally {
        material.transparent = original;
        if (shadow && !signal.aborted) renderer.setRenderTarget(null);
      }
    });
  };
  // Cap elements may all be hidden while layout changes. Include both materials anyway.
  const seen = new Set();
  const include = mesh => {
    const m = mesh.material;
    if (!m || seen.has(m)) return;
    seen.add(m);
    add(mesh);
    if (manMaterials.has(m) && !m.transparent) add(mesh, true);
  };
  scene.traverse(include);
  for (const material of caps) include(new Mesh(label.geometry, material));
  for (const material of shadowMaterials) {
    const geometry = material instanceof ShaderMaterial ? triangle : label.geometry;
    add(new Mesh(geometry, material), false, true);
  }
  return {
    compile: (signal, start) => runSnowGroups(groups, signal, start),
    dispose() {
      for (const material of shadowMaterials) material.dispose();
      triangle.dispose();
      target.dispose();
    },
  };
}
