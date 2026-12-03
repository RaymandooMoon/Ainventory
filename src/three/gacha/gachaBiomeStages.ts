import * as THREE from 'three';
import type { StageBackgroundItem } from '../../utils/stageBackgroundCatalog.ts';
import { resolveGachaTierPalette } from './gachaTierPalette.ts';
import {
  BIOME_BACKDROP_H,
  BIOME_BACKDROP_W,
  BIOME_BACKDROP_Y,
  BIOME_BACKDROP_Z,
  BIOME_FLOOR_Y,
  buildSequentialFixtureEmitters,
  clamp01,
  createGlowPlane,
  disposeBiomeSubtree,
  loadBackdropTextureLazily,
  smoothstep01,
  updateSequentialFixtureEmitters,
} from './gachaFixtureIgnition.ts';

export type GachaBiomeId =
  | 'cyberpunk'
  | 'seoul_flagship'
  | 'paris_atelier'
  | 'open_sky_courtyard'
  | 'private_atelier'
  | 'concrete_gallery';

export interface GachaBiomeStageOptions {
  readonly isSoftwareGl: boolean;
  readonly glowTex: THREE.Texture;
  readonly backdropTex?: THREE.Texture | null;
}

export interface GachaBiomeHandle {
  readonly biomeId: GachaBiomeId;
  readonly group: THREE.Group;
  update(act3Progress: number, timeSec: number, viewportAspect?: number): void;
  setBackdropTexture(tex: THREE.Texture): void;
  dispose(): void;
}

type BiomeTickFn = (act3Progress: number, timeSec: number) => void;

interface MoteSeed {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly drift: number;
  readonly phase: number;
  readonly scale: number;
}

interface TrackedCorridorMaterial {
  readonly material: THREE.Material;
  readonly initialOpacity: number;
}

// Pre-allocated scratch transform outside animation loops (zero per-frame GC)
const _biomeDummy = new THREE.Object3D();

// Act 4 settled frustum height at z = BIOME_BACKDROP_Z (-11.6) from camZ = -0.90, fov = 36deg
const ACT4_FRUSTUM_HEIGHT = 2 * Math.abs(BIOME_BACKDROP_Z - -0.9) * Math.tan((36 * Math.PI) / 360);

/** Explicit 1:1 mapping of all 18 `STAGE_BACKGROUNDS` IDs into 6 architectural biomes. */
export const BACKGROUND_TO_BIOME_MAP: Readonly<Record<string, GachaBiomeId>> = Object.freeze({
  s_cyber_megacity_plaza: 'cyberpunk',
  s_cyber_neon_atelier: 'cyberpunk',
  a_cyber_neon_alley: 'cyberpunk',
  a_cyber_arcade_lounge: 'cyberpunk',
  b_seoul_plaza_outdoor: 'seoul_flagship',
  a_hannam_flagship: 'seoul_flagship',
  a_hannam_terrace_outdoor: 'seoul_flagship',
  b_seoul_cafe_terrace: 'seoul_flagship',
  s_grand_paris_atelier: 'paris_atelier',
  s_palais_royal_outdoor: 'paris_atelier',
  a_sunset_rooftop: 'open_sky_courtyard',
  b_brick_courtyard: 'open_sky_courtyard',
  b_stone_courtyard_outdoor: 'open_sky_courtyard',
  c_atelier_plaster: 'private_atelier',
  c_oak_dressing_room: 'private_atelier',
  c_stone_boutique: 'private_atelier',
  b_minimal_loft_window: 'private_atelier',
  c_concrete_gallery: 'concrete_gallery',
});

export function resolveGachaBiomeId(backgroundId: string): GachaBiomeId {
  return BACKGROUND_TO_BIOME_MAP[backgroundId] ?? 'private_atelier';
}

function createArchMaterial(
  color: number,
  isSoftwareGl: boolean,
  roughness = 0.72,
  metalness = 0.14
): THREE.Material {
  return isSoftwareGl
    ? new THREE.MeshLambertMaterial({ color, transparent: true, opacity: 1 })
    : new THREE.MeshStandardMaterial({ color, roughness, metalness, transparent: true, opacity: 1 });
}

function createCorridorFloor(
  parent: THREE.Group,
  color: number,
  isSoftwareGl: boolean,
  roughness: number,
  metalness: number
): void {
  const mat = createArchMaterial(color, isSoftwareGl, roughness, metalness);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 12.6), mat);
  floor.rotation.x = -Math.PI * 0.5;
  floor.position.set(0, BIOME_FLOOR_Y, -6.8);
  parent.add(floor);
}

function buildCyberpunkBiome(parent: THREE.Group, options: GachaBiomeStageOptions): BiomeTickFn {
  createCorridorFloor(parent, 0x0b0e18, options.isSoftwareGl, 0.14, 0.78);
  const towerMat = createArchMaterial(0x111521, options.isSoftwareGl, 0.34, 0.68);
  const neonColors = [0x00f5ff, 0xff2a85, 0xc8ff00, 0xa855f7];
  const glowMats: THREE.MeshBasicMaterial[] = [];
  const towerGeo = new THREE.BoxGeometry(0.92, 6.2, 1.05);

  for (let i = 0; i < 4; i += 1) {
    const zPos = -3.4 - i * 2.15;
    for (const side of [-1, 1]) {
      const tower = new THREE.Mesh(towerGeo, towerMat);
      tower.position.set(side * (3.15 + (i % 2) * 0.25), BIOME_FLOOR_Y + 3.1, zPos);
      parent.add(tower);
      const wash = createGlowPlane(
        options.glowTex,
        neonColors[(i + (side > 0 ? 1 : 0)) % neonColors.length],
        1.5,
        3.2,
        0
      );
      wash.position.set(side * 2.55, BIOME_FLOOR_Y + 2.5 + (i % 2) * 0.55, zPos + 0.2);
      glowMats.push(wash.material);
      parent.add(wash);
    }
  }

  return (act3Progress: number, timeSec: number) => {
    const reveal = smoothstep01(0.08, 0.62, act3Progress);
    for (let i = 0; i < glowMats.length; i += 1) {
      glowMats[i].opacity = reveal * 0.42 * (0.88 + 0.12 * Math.sin(timeSec * (4.2 + i * 0.6) + i));
    }
  };
}

function buildSeoulSkylineAndShafts(
  parent: THREE.Group,
  glowTex: THREE.Texture
): THREE.MeshBasicMaterial[] {
  const skylineMat = new THREE.MeshBasicMaterial({ color: 0x0c0e13, transparent: true, opacity: 1 });
  const widths = [1.4, 1.1, 1.7, 1.2, 1.5];
  const heights = [3.6, 5.2, 4.1, 5.6, 3.8];
  for (let i = 0; i < widths.length; i += 1) {
    const block = new THREE.Mesh(new THREE.BoxGeometry(widths[i], heights[i], 0.35), skylineMat);
    block.position.set(-3.2 + i * 1.6, BIOME_FLOOR_Y + heights[i] * 0.5, -12.4);
    parent.add(block);
  }
  const shaftMats: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < 3; i += 1) {
    const shaft = createGlowPlane(glowTex, 0xffe4be, 1.6, 5.6, 0);
    shaft.position.set(1.2 - i * 1.1, 0.9, -4.4 - i * 2.2);
    shaft.rotation.set(0, -0.22, -0.34);
    shaftMats.push(shaft.material);
    parent.add(shaft);
  }
  return shaftMats;
}

function buildSeoulFlagshipBiome(parent: THREE.Group, options: GachaBiomeStageOptions): BiomeTickFn {
  createCorridorFloor(parent, 0x181a1f, options.isSoftwareGl, 0.56, 0.16);
  const marbleMat = createArchMaterial(0x1f2228, options.isSoftwareGl, 0.42, 0.24);
  const pillarGeo = new THREE.BoxGeometry(0.68, 6.0, 0.68);
  const inlayGeo = new THREE.BoxGeometry(0.04, 4.4, 0.05);
  const inlayMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < 4; i += 1) {
    const zPos = -3.3 - i * 2.15;
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(pillarGeo, marbleMat);
      pillar.position.set(side * 2.95, BIOME_FLOOR_Y + 3.0, zPos);
      parent.add(pillar);
      const inlayMat = new THREE.MeshBasicMaterial({ color: 0xffdca6, transparent: true, opacity: 0 });
      inlayMats.push(inlayMat);
      const inlay = new THREE.Mesh(inlayGeo, inlayMat);
      inlay.position.set(side * 2.59, BIOME_FLOOR_Y + 2.6, zPos + 0.18);
      parent.add(inlay);
    }
  }

  const shaftMats = buildSeoulSkylineAndShafts(parent, options.glowTex);
  return (act3Progress: number, timeSec: number) => {
    for (let i = 0; i < inlayMats.length; i += 1) {
      inlayMats[i].opacity = smoothstep01(0.1 + i * 0.07, 0.34 + i * 0.07, act3Progress) * 0.85;
    }
    const shaftFade = smoothstep01(0.18, 0.85, act3Progress);
    for (let i = 0; i < shaftMats.length; i += 1) {
      shaftMats[i].opacity = shaftFade * (0.18 + 0.04 * Math.sin(timeSec * 1.2 + i));
    }
  };
}

function buildParisAtelierBiome(parent: THREE.Group, options: GachaBiomeStageOptions): BiomeTickFn {
  createCorridorFloor(parent, 0x4a392b, options.isSoftwareGl, 0.52, 0.12);
  const stoneMat = createArchMaterial(0xcbc0ae, options.isSoftwareGl, 0.78, 0.06);
  const pierGeo = new THREE.BoxGeometry(0.46, 3.6, 0.48);
  const archGeo = new THREE.TorusGeometry(2.75, 0.22, 10, 28, Math.PI);
  const arcadeBays: THREE.Group[] = [];
  const sconceMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < 4; i += 1) {
    const bay = new THREE.Group();
    bay.position.set(0, 0, -3.2 - i * 2.15);
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(pierGeo, stoneMat);
      pier.position.set(side * 2.75, BIOME_FLOOR_Y + 1.8, 0);
      bay.add(pier);
      const sconce = createGlowPlane(options.glowTex, 0xffd592, 1.35, 1.35, 0);
      sconce.position.set(side * 2.42, BIOME_FLOOR_Y + 2.55, 0.24);
      sconceMats.push(sconce.material);
      bay.add(sconce);
    }
    const arch = new THREE.Mesh(archGeo, stoneMat);
    arch.position.set(0, BIOME_FLOOR_Y + 3.55, 0);
    bay.add(arch);
    arcadeBays.push(bay);
    parent.add(bay);
  }

  const rayMats: THREE.MeshBasicMaterial[] = [];
  for (let i = 0; i < 3; i += 1) {
    const ray = createGlowPlane(options.glowTex, 0xfff0d4, 2.2, 6.2, 0);
    ray.position.set((i - 1) * 0.7, 1.25, -4.6 - i * 2.0);
    ray.rotation.z = (i - 1) * 0.14;
    rayMats.push(ray.material);
    parent.add(ray);
  }

  return (act3Progress: number, timeSec: number) => {
    for (let i = 0; i < arcadeBays.length; i += 1) {
      const domino = smoothstep01(0.04 + i * 0.14, 0.34 + i * 0.14, act3Progress);
      arcadeBays[i].scale.set(1, 0.72 + domino * 0.28, 1);
      arcadeBays[i].position.y = (1 - domino) * -0.42;
    }
    for (let i = 0; i < sconceMats.length; i += 1) {
      const bayIdx = Math.floor(i / 2);
      const glow = smoothstep01(0.18 + bayIdx * 0.14, 0.48 + bayIdx * 0.14, act3Progress);
      sconceMats[i].opacity = glow * (0.58 + 0.08 * Math.sin(timeSec * 2.4 + i));
    }
    const rayAlpha = smoothstep01(0.14, 0.78, act3Progress) * 0.22;
    for (let i = 0; i < rayMats.length; i += 1) rayMats[i].opacity = rayAlpha;
  };
}

function createSkyDomeMaterial(bg: StageBackgroundItem, parent: THREE.Group): THREE.MeshBasicMaterial {
  const isSunset = bg.id === 'a_sunset_rooftop';
  const isCyber = Boolean(bg.lightingRig?.isNeonScene);
  const zenithHex = isCyber ? 0x0b1128 : isSunset ? 0x2b2342 : 0x284e82;
  const horizonHex = isCyber ? 0x1c3154 : isSunset ? 0xd98a5b : 0x9ec5e8;

  const domeGeo = new THREE.SphereGeometry(16.5, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const posAttr = domeGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const cZenith = new THREE.Color(zenithHex);
  const cHorizon = new THREE.Color(horizonHex);
  const cMix = new THREE.Color();

  for (let i = 0; i < posAttr.count; i += 1) {
    const h = clamp01(posAttr.getY(i) / 16.5);
    cMix.copy(cHorizon).lerp(cZenith, Math.pow(h, 0.7));
    colors[i * 3] = cMix.r;
    colors[i * 3 + 1] = cMix.g;
    colors[i * 3 + 2] = cMix.b;
  }
  domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const domeMat = new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false,
  });
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  domeMesh.position.set(0, BIOME_FLOOR_Y - 0.5, -7.2);
  parent.add(domeMesh);
  return domeMat;
}

function buildSunMotesLayer(
  parent: THREE.Group,
  isCyber: boolean,
  isSoftwareGl: boolean
): BiomeTickFn {
  const moteCount = isSoftwareGl ? 24 : 44;
  const moteSeeds: MoteSeed[] = [];
  for (let i = 0; i < moteCount; i += 1) {
    moteSeeds.push({
      x: (((i * 41) % 100) / 100 - 0.5) * 6.6,
      y: BIOME_FLOOR_Y + 0.6 + ((i * 29) % 100) * 0.045,
      z: -3.2 - ((i * 47) % 100) * 0.078,
      drift: 0.22 + (i % 4) * 0.08,
      phase: i * 0.9,
      scale: 0.025 + (i % 3) * 0.012,
    });
  }
  const moteMat = new THREE.MeshBasicMaterial({
    color: isCyber ? 0x7ef3ff : 0xffe4a0,
    transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const moteMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), moteMat, moteCount);
  moteMesh.frustumCulled = false;
  parent.add(moteMesh);

  return (act3Progress: number, timeSec: number) => {
    moteMat.opacity = smoothstep01(0.05, 0.65, act3Progress) * 0.72;
    for (let i = 0; i < moteSeeds.length; i += 1) {
      const m = moteSeeds[i];
      _biomeDummy.position.set(
        m.x + Math.sin(timeSec * m.drift + m.phase) * 0.28,
        m.y + Math.cos(timeSec * (m.drift * 1.1) + m.phase) * 0.22,
        m.z
      );
      _biomeDummy.rotation.set(timeSec + m.phase, m.phase, 0);
      _biomeDummy.scale.setScalar(m.scale);
      _biomeDummy.updateMatrix();
      moteMesh.setMatrixAt(i, _biomeDummy.matrix);
    }
    moteMesh.instanceMatrix.needsUpdate = true;
  };
}

function buildOpenSkyAtmosphereLayer(
  parent: THREE.Group,
  bg: StageBackgroundItem,
  options: GachaBiomeStageOptions
): BiomeTickFn {
  const isSunset = bg.id === 'a_sunset_rooftop';
  const isCyber = Boolean(bg.lightingRig?.isNeonScene);
  const domeMat = createSkyDomeMaterial(bg, parent);
  const cloudTint = isCyber ? 0x7fd4ff : isSunset ? 0xffd2a8 : 0xeef5ff;
  const cloudMeshes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];

  for (let i = 0; i < 4; i += 1) {
    const cloud = createGlowPlane(options.glowTex, cloudTint, 6.2 + i * 0.9, 1.9, 0);
    cloud.position.set(-4.5 + i * 3.1, 3.6 + (i % 2) * 0.85, -8.5 - i * 1.1);
    cloudMeshes.push(cloud);
    parent.add(cloud);
  }

  const tickMotes = buildSunMotesLayer(parent, isCyber, options.isSoftwareGl);
  return (act3Progress: number, timeSec: number) => {
    const skyAlpha = smoothstep01(0.05, 0.65, act3Progress);
    domeMat.opacity = skyAlpha * 0.88;
    for (let i = 0; i < cloudMeshes.length; i += 1) {
      const c = cloudMeshes[i];
      c.position.x = -5.4 + (((i * 3.1 + timeSec * (0.14 + i * 0.03)) % 10.8) + 10.8) % 10.8;
      c.material.opacity = skyAlpha * 0.24;
    }
    tickMotes(act3Progress, timeSec);
  };
}

function buildCourtyardFrameBiome(
  parent: THREE.Group,
  bg: StageBackgroundItem,
  options: GachaBiomeStageOptions
): BiomeTickFn {
  createCorridorFloor(parent, 0x3a3734, options.isSoftwareGl, 0.78, 0.08);
  const wallHex =
    bg.id === 'b_brick_courtyard' ? 0x6b4a3d : bg.id === 'a_sunset_rooftop' ? 0x4b4648 : 0x9c9488;
  const wallMat = createArchMaterial(wallHex, options.isSoftwareGl, 0.82, 0.06);
  const railGeo = new THREE.BoxGeometry(0.42, 1.55, 8.8);
  const postGeo = new THREE.BoxGeometry(0.56, 2.2, 0.56);
  const glowMats: THREE.MeshBasicMaterial[] = [];

  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, wallMat);
    rail.position.set(side * 2.95, BIOME_FLOOR_Y + 0.78, -7.0);
    parent.add(rail);
    for (let i = 0; i < 3; i += 1) {
      const post = new THREE.Mesh(postGeo, wallMat);
      post.position.set(side * 2.95, BIOME_FLOOR_Y + 1.1, -3.6 - i * 3.1);
      parent.add(post);
      const lantern = createGlowPlane(options.glowTex, 0xffd699, 1.0, 1.0, 0);
      lantern.position.set(side * 2.95, BIOME_FLOOR_Y + 2.38, -3.6 - i * 3.1);
      glowMats.push(lantern.material);
      parent.add(lantern);
    }
  }

  return (act3Progress: number, timeSec: number) => {
    const reveal = smoothstep01(0.15, 0.78, act3Progress);
    for (let i = 0; i < glowMats.length; i += 1) {
      glowMats[i].opacity = reveal * (0.45 + 0.08 * Math.sin(timeSec * 1.9 + i));
    }
  };
}

function buildPrivateAtelierBiome(
  parent: THREE.Group,
  bg: StageBackgroundItem,
  options: GachaBiomeStageOptions
): BiomeTickFn {
  const isOak = bg.id === 'c_oak_dressing_room';
  createCorridorFloor(parent, isOak ? 0x4d3a2a : 0x3b3732, options.isSoftwareGl, 0.64, 0.1);
  const ribHex = isOak ? 0x6e543d : bg.id === 'b_minimal_loft_window' ? 0x3b3938 : 0x9b9287;
  const ribMat = createArchMaterial(ribHex, options.isSoftwareGl, 0.74, 0.08);
  const ribGeo = new THREE.BoxGeometry(0.34, 5.4, 0.42);
  const glowMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < 4; i += 1) {
    const zPos = -3.4 - i * 2.05;
    for (const side of [-1, 1]) {
      const rib = new THREE.Mesh(ribGeo, ribMat);
      rib.position.set(side * 2.88, BIOME_FLOOR_Y + 2.7, zPos);
      parent.add(rib);
    }
    const pendant = createGlowPlane(options.glowTex, 0xffd292, 1.45, 1.45, 0);
    pendant.position.set(i % 2 === 0 ? -1.85 : 1.85, 1.45, zPos);
    glowMats.push(pendant.material);
    parent.add(pendant);
  }

  const goboSweep = createGlowPlane(options.glowTex, 0xffe9c7, 4.6, 5.8, 0);
  goboSweep.rotation.set(-Math.PI * 0.48, 0, 0.24);
  goboSweep.position.set(0.35, BIOME_FLOOR_Y + 0.05, -6.6);
  parent.add(goboSweep);

  return (act3Progress: number, timeSec: number) => {
    goboSweep.material.opacity = smoothstep01(0.12, 0.78, act3Progress) * 0.28;
    goboSweep.position.x = 0.2 + Math.sin(timeSec * 0.45) * 0.22;
    for (let i = 0; i < glowMats.length; i += 1) {
      const step = smoothstep01(0.15 + i * 0.12, 0.44 + i * 0.12, act3Progress);
      glowMats[i].opacity = step * (0.48 + 0.07 * Math.sin(timeSec * 1.6 + i));
    }
  };
}

function buildConcreteGalleryBiome(
  parent: THREE.Group,
  options: GachaBiomeStageOptions
): BiomeTickFn {
  createCorridorFloor(parent, 0x282a2f, options.isSoftwareGl, 0.74, 0.12);
  const concreteMat = createArchMaterial(0x52555c, options.isSoftwareGl, 0.86, 0.05);
  const slabGeo = new THREE.BoxGeometry(0.42, 5.8, 1.65);
  const barGeo = new THREE.BoxGeometry(0.06, 0.08, 1.15);
  const barMats: THREE.MeshBasicMaterial[] = [];
  const washMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < 4; i += 1) {
    const zPos = -3.4 - i * 2.15;
    for (const side of [-1, 1]) {
      const slab = new THREE.Mesh(slabGeo, concreteMat);
      slab.position.set(side * 2.95, BIOME_FLOOR_Y + 2.9, zPos);
      parent.add(slab);
      const barMat = new THREE.MeshBasicMaterial({ color: 0xffe4be, transparent: true, opacity: 0 });
      barMats.push(barMat);
      const bar = new THREE.Mesh(barGeo, barMat);
      bar.position.set(side * 2.66, BIOME_FLOOR_Y + 3.65, zPos);
      parent.add(bar);
      const wash = createGlowPlane(options.glowTex, 0xffe4be, 1.4, 2.5, 0);
      wash.rotation.y = side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      wash.position.set(side * 2.71, BIOME_FLOOR_Y + 2.55, zPos);
      washMats.push(wash.material);
      parent.add(wash);
    }
  }

  const slash = createGlowPlane(options.glowTex, 0xe8f2ff, 2.4, 6.8, 0);
  slash.position.set(-0.35, 1.15, -6.4);
  slash.rotation.set(0, 0.12, -0.46);
  parent.add(slash);

  return (act3Progress: number, timeSec: number) => {
    slash.material.opacity =
      smoothstep01(0.1, 0.72, act3Progress) * (0.24 + 0.03 * Math.sin(timeSec * 0.9));
    for (let i = 0; i < barMats.length; i += 1) {
      const k = smoothstep01(0.14 + i * 0.07, 0.36 + i * 0.07, act3Progress);
      barMats[i].opacity = k * 0.92;
      washMats[i].opacity = k * 0.34;
    }
  };
}

function attachBiomeArchitecture(
  group: THREE.Group,
  biomeId: GachaBiomeId,
  bg: StageBackgroundItem,
  options: GachaBiomeStageOptions
): BiomeTickFn[] {
  const tickers: BiomeTickFn[] = [];
  if (biomeId === 'cyberpunk') tickers.push(buildCyberpunkBiome(group, options));
  else if (biomeId === 'seoul_flagship') tickers.push(buildSeoulFlagshipBiome(group, options));
  else if (biomeId === 'paris_atelier') tickers.push(buildParisAtelierBiome(group, options));
  else if (biomeId === 'open_sky_courtyard') tickers.push(buildCourtyardFrameBiome(group, bg, options));
  else if (biomeId === 'concrete_gallery') tickers.push(buildConcreteGalleryBiome(group, options));
  else tickers.push(buildPrivateAtelierBiome(group, bg, options));

  if (bg.isOutdoor || biomeId === 'open_sky_courtyard') {
    tickers.push(buildOpenSkyAtmosphereLayer(group, bg, options));
  }
  return tickers;
}

function collectCorridorMaterials(root: THREE.Object3D): TrackedCorridorMaterial[] {
  const seen = new Set<THREE.Material>();
  const tracked: TrackedCorridorMaterial[] = [];
  root.traverse((obj) => {
    const raw = (obj as THREE.Mesh).material;
    if (!raw) return;
    const mats = Array.isArray(raw) ? raw : [raw];
    for (const mat of mats) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      tracked.push({ material: mat, initialOpacity: mat.opacity });
    }
  });
  return tracked;
}

function computeBackdropCoverScale(viewportAspect: number): number {
  const clampedAspect = Math.max(0.4, Math.min(2.6, viewportAspect || 0.75));
  const visW = ACT4_FRUSTUM_HEIGHT * clampedAspect;
  const raw = Math.max(
    1.04,
    (visW * 1.08) / BIOME_BACKDROP_W,
    (ACT4_FRUSTUM_HEIGHT * 1.08) / BIOME_BACKDROP_H
  );
  return Math.min(2.6, raw);
}

export function buildGachaBiomeStage(
  bg: StageBackgroundItem,
  options: GachaBiomeStageOptions
): GachaBiomeHandle {
  const biomeId = resolveGachaBiomeId(bg.id);
  const group = new THREE.Group();
  group.name = `gacha-biome-${biomeId}`;

  const corridorGroup = new THREE.Group();
  corridorGroup.name = 'gacha-biome-corridor';
  group.add(corridorGroup);

  const tierPal = resolveGachaTierPalette(bg.tier);
  const tickers = attachBiomeArchitecture(corridorGroup, biomeId, bg, options);
  const corridorMats = collectCorridorMaterials(corridorGroup);

  const stagePlaneGroup = new THREE.Group();
  stagePlaneGroup.name = 'gacha-biome-stage-plane';
  stagePlaneGroup.position.set(0, BIOME_BACKDROP_Y, BIOME_BACKDROP_Z);
  group.add(stagePlaneGroup);

  const backdropMat = new THREE.MeshBasicMaterial({
    color: options.backdropTex ? 0xffffff : tierPal.secondaryHex,
    map: options.backdropTex ?? null,
    transparent: true,
    opacity: 0,
  });
  const backdropMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(BIOME_BACKDROP_W, BIOME_BACKDROP_H),
    backdropMat
  );
  stagePlaneGroup.add(backdropMesh);

  const fixtureNodes = buildSequentialFixtureEmitters(stagePlaneGroup, bg, options.glowTex);
  let disposed = false;
  let ownedBackdropTex: THREE.Texture | null = null;

  const setBackdropTexture = (tex: THREE.Texture) => {
    if (disposed) return;
    if (ownedBackdropTex && ownedBackdropTex !== tex) {
      ownedBackdropTex.dispose();
      ownedBackdropTex = null;
    }
    backdropMat.map = tex;
    backdropMat.color.setHex(0xffffff);
    backdropMat.needsUpdate = true;
  };

  if (!options.backdropTex && bg.imageUrl) {
    loadBackdropTextureLazily(bg.imageUrl, () => disposed, (loadedTex) => {
      ownedBackdropTex = loadedTex;
      backdropMat.map = loadedTex;
      backdropMat.color.setHex(0xffffff);
      backdropMat.needsUpdate = true;
    });
  }

  const update = (act3Progress: number, timeSec: number, viewportAspect = 0.75) => {
    const p = clamp01(act3Progress);
    const corridorFade = 1 - smoothstep01(0.5, 0.92, p);
    if (corridorFade <= 0.005) {
      corridorGroup.visible = false;
    } else {
      corridorGroup.visible = true;
      for (let i = 0; i < tickers.length; i += 1) tickers[i](p, timeSec);
      for (let i = 0; i < corridorMats.length; i += 1) {
        const entry = corridorMats[i];
        entry.material.opacity =
          entry.initialOpacity > 0
            ? entry.initialOpacity * corridorFade
            : entry.material.opacity * corridorFade;
      }
    }

    const backdropAlpha = smoothstep01(0.06, 0.56, p);
    const coverScale = computeBackdropCoverScale(viewportAspect);
    backdropMat.opacity = backdropAlpha * 0.96;
    stagePlaneGroup.position.z = BIOME_BACKDROP_Z - (1 - backdropAlpha) * 1.4;
    stagePlaneGroup.scale.setScalar(coverScale * (0.94 + backdropAlpha * 0.06));
    updateSequentialFixtureEmitters(fixtureNodes, p, timeSec);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    ownedBackdropTex?.dispose();
    ownedBackdropTex = null;
    backdropMat.map = null;
    disposeBiomeSubtree(group, options.glowTex);
  };

  return { biomeId, group, update, setBackdropTexture, dispose };
}
