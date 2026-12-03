import * as THREE from 'three';
import type {
  StageBackgroundItem,
  StageFixtureEmitter,
} from '../../utils/stageBackgroundCatalog.ts';
import { withPublicBaseUrl } from '../../utils/nativeBridge.ts';

export const BIOME_FLOOR_Y = -1.65;
export const BIOME_BACKDROP_Z = -11.6;
export const BIOME_BACKDROP_Y = 0.35;
export const BIOME_BACKDROP_W = 7.4;
export const BIOME_BACKDROP_H = 9.8;

export interface FixtureIgnitionNode {
  readonly haloMat: THREE.MeshBasicMaterial;
  readonly coreMat: THREE.MeshBasicMaterial;
  readonly haloMesh: THREE.Mesh;
  readonly startT: number;
  readonly duration: number;
  readonly peakOpacity: number;
  readonly isNeon: boolean;
  readonly phase: number;
}

export function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

export function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(0.0001, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function createGlowPlane(
  glowTex: THREE.Texture,
  colorHex: number,
  width: number,
  height: number,
  opacity: number
): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    map: glowTex,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
}

function createFixtureNode(
  parent: THREE.Group,
  em: StageFixtureEmitter,
  idx: number,
  total: number,
  defaultHex: number,
  isNeonScene: boolean,
  glowTex: THREE.Texture
): FixtureIgnitionNode {
  const colorHex = em.kelvinHex ?? defaultHex;
  const x1 = (em.xPct / 100 - 0.5) * BIOME_BACKDROP_W;
  const y1 = BIOME_BACKDROP_Y + (0.5 - em.yPct / 100) * BIOME_BACKDROP_H;
  const isLinear = em.x2Pct !== undefined && em.y2Pct !== undefined;
  const x2 = isLinear ? ((em.x2Pct ?? em.xPct) / 100 - 0.5) * BIOME_BACKDROP_W : x1;
  const y2 = isLinear
    ? BIOME_BACKDROP_Y + (0.5 - (em.y2Pct ?? em.yPct) / 100) * BIOME_BACKDROP_H
    : y1;

  const coreGeo = isLinear
    ? new THREE.PlaneGeometry(Math.max(0.24, Math.hypot(x2 - x1, y2 - y1)), 0.06)
    : new THREE.CircleGeometry(Math.max(0.08, (em.radiusPct / 100) * 1.15), 14);
  const coreMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5, BIOME_BACKDROP_Z + 0.14);
  coreMesh.rotation.z = isLinear ? Math.atan2(y2 - y1, x2 - x1) : 0;
  parent.add(coreMesh);

  const haloRadius = Math.max(0.62, (em.radiusPct / 100) * BIOME_BACKDROP_W * 0.22);
  const haloMesh = createGlowPlane(glowTex, colorHex, haloRadius, haloRadius, 0);
  haloMesh.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5, BIOME_BACKDROP_Z + 0.16);
  parent.add(haloMesh);

  return {
    haloMat: haloMesh.material,
    coreMat,
    haloMesh,
    startT: 0.12 + (idx / Math.max(1, total)) * 0.62,
    duration: 0.24,
    peakOpacity: Math.min(0.95, 0.54 * (em.intensity || 1)),
    isNeon: isNeonScene || em.kind === 'neon-sign' || em.kind === 'neon-tube',
    phase: idx * 1.37,
  };
}

export function buildSequentialFixtureEmitters(
  parent: THREE.Group,
  bg: StageBackgroundItem,
  glowTex: THREE.Texture
): FixtureIgnitionNode[] {
  const emitters = bg.lightingRig?.fixtureEmitters ?? [];
  const defaultHex = bg.lightingRig?.nightKelvinHex ?? 0xffd89e;
  const isNeonScene = Boolean(bg.lightingRig?.isNeonScene);
  return emitters.map((em, idx) =>
    createFixtureNode(parent, em, idx, emitters.length, defaultHex, isNeonScene, glowTex)
  );
}

export function updateSequentialFixtureEmitters(
  nodes: readonly FixtureIgnitionNode[],
  act3Progress: number,
  timeSec: number
): void {
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    const ignite = smoothstep01(node.startT, node.startT + node.duration, act3Progress);
    const pulse = node.isNeon
      ? 0.9 + 0.1 * Math.sin(timeSec * 6.4 + node.phase)
      : 0.94 + 0.06 * Math.sin(timeSec * 1.9 + node.phase);
    node.haloMat.opacity = ignite * node.peakOpacity * pulse;
    node.coreMat.opacity = ignite * Math.min(1, node.peakOpacity * 1.25) * pulse;
    node.haloMesh.scale.setScalar(0.65 + ignite * 0.35);
  }
}

export function disposeBiomeSubtree(root: THREE.Object3D, sharedGlowTex: THREE.Texture): void {
  const seenGeos = new Set<THREE.BufferGeometry>();
  const seenMats = new Set<THREE.Material>();

  root.traverse((obj) => {
    if ((obj as THREE.InstancedMesh).isInstancedMesh) {
      (obj as THREE.InstancedMesh).dispose();
    }
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !seenGeos.has(mesh.geometry)) {
      seenGeos.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (mat && !seenMats.has(mat)) {
          seenMats.add(mat);
          const mapVal = (mat as unknown as Record<string, unknown>).map;
          if (mapVal && mapVal !== sharedGlowTex && (mapVal as THREE.Texture).isTexture) {
            (mapVal as THREE.Texture).dispose();
          }
          mat.dispose();
        }
      }
    }
  });
}

export function loadBackdropTextureLazily(
  imageUrl: string,
  isDisposed: () => boolean,
  onReady: (tex: THREE.Texture) => void
): void {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return;
  const resolvedUrl = withPublicBaseUrl(imageUrl);
  if (!resolvedUrl) return;
  try {
    const loader = new THREE.TextureLoader();
    loader.load(
      resolvedUrl,
      (loadedTex) => {
        if (isDisposed()) {
          loadedTex.dispose();
          return;
        }
        loadedTex.colorSpace = THREE.SRGBColorSpace;
        loadedTex.needsUpdate = true;
        onReady(loadedTex);
      },
      undefined,
      () => {
        // Non-fatal fallback: procedural tier-tinted backdrop plane remains visible
      }
    );
  } catch {
    // Non-fatal in headless environments without image decoders
  }
}
