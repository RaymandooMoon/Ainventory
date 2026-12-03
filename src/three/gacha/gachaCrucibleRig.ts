import * as THREE from 'three';
import { RAINBOW_PRISM_HEX_STOPS } from './gachaTierPalette.ts';

export const MAX_TIER_PARTICLES = 180;
export const SPARK_COUNT = 40;
export const SHARD_COUNT = 56;

export interface ParticleSeed {
  readonly radius: number;
  readonly yBase: number;
  readonly theta: number;
  readonly speed: number;
  readonly scale: number;
  readonly zOffset: number;
}

export interface ShardSeed {
  readonly dirX: number;
  readonly dirY: number;
  readonly dirZ: number;
  readonly speed: number;
  readonly spinX: number;
  readonly spinY: number;
  readonly scale: number;
}

export interface CrucibleRig {
  readonly root: THREE.Group;
  readonly pedestalMesh: THREE.Mesh;
  readonly corePivot: THREE.Group;
  readonly coreMesh: THREE.Mesh;
  readonly coreMat: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;
  readonly shellMesh: THREE.Mesh;
  readonly shellMat: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;
  readonly rings: readonly THREE.Mesh[];
  readonly ringMat: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;
  readonly fissures: readonly THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>[];
  readonly laserMesh: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
}

export interface BeamAuraRig {
  readonly pillarMesh: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  readonly shockwaveMesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  readonly shockwave2Mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  readonly auraHaloMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly rainbowGroup: THREE.Group;
  readonly rainbowRayMats: readonly THREE.MeshBasicMaterial[];
}

export interface ParticleRig {
  readonly sparkMesh: THREE.InstancedMesh<THREE.OctahedronGeometry, THREE.MeshBasicMaterial>;
  readonly sparkSeeds: readonly ShardSeed[];
  readonly shardMesh: THREE.InstancedMesh<
    THREE.TetrahedronGeometry,
    THREE.MeshStandardMaterial | THREE.MeshBasicMaterial
  >;
  readonly shardSeeds: readonly ShardSeed[];
  readonly tierMesh: THREE.InstancedMesh<THREE.OctahedronGeometry, THREE.MeshBasicMaterial>;
  readonly tierSeeds: readonly ParticleSeed[];
}

const _initWhite = new THREE.Color(0xffffff);

function buildCoreFissures(
  corePivot: THREE.Group
): THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>[] {
  const fissures: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>[] = [];
  const fissureGeo = new THREE.BoxGeometry(0.032, 0.96, 0.032);
  for (let i = 0; i < 6; i += 1) {
    const fMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const fMesh = new THREE.Mesh(fissureGeo, fMat);
    fMesh.rotation.set(i * 0.52, i * 1.04, 0.4 + i * 0.36);
    corePivot.add(fMesh);
    fissures.push(fMesh);
  }
  return fissures;
}

export function buildCrucibleRig(scene: THREE.Scene, isSoftwareGl: boolean): CrucibleRig {
  const root = new THREE.Group();
  root.name = 'gacha-crucible-rig';
  scene.add(root);

  const pedProfile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(1.18, 0),
    new THREE.Vector2(1.06, 0.22),
    new THREE.Vector2(0.86, 0.56),
    new THREE.Vector2(0.76, 0.72),
    new THREE.Vector2(0, 0.72),
  ];
  const pedMat = isSoftwareGl
    ? new THREE.MeshLambertMaterial({ color: 0x16171d })
    : new THREE.MeshStandardMaterial({ color: 0x16171d, roughness: 0.84, metalness: 0.14 });
  const pedestalMesh = new THREE.Mesh(new THREE.LatheGeometry(pedProfile, 12), pedMat);
  pedestalMesh.position.y = -1.65;
  root.add(pedestalMesh);

  const corePivot = new THREE.Group();
  corePivot.position.set(0, 0.15, 0);
  root.add(corePivot);

  const coreMat = isSoftwareGl
    ? new THREE.MeshPhongMaterial({ color: 0x2a2d36, specular: 0xffffff, shininess: 90 })
    : new THREE.MeshStandardMaterial({ color: 0x2a2d36, roughness: 0.2, metalness: 0.82 });
  const coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), coreMat);
  corePivot.add(coreMesh);

  const shellMat = isSoftwareGl
    ? new THREE.MeshPhongMaterial({ color: 0x525766, transparent: true, opacity: 0.55, shininess: 100 })
    : new THREE.MeshStandardMaterial({
        color: 0x525766, roughness: 0.12, metalness: 0.52, transparent: true, opacity: 0.52,
      });
  const shellMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.56, 1), shellMat);
  corePivot.add(shellMesh);

  const ringMat = isSoftwareGl
    ? new THREE.MeshPhongMaterial({ color: 0x9ea4b0, specular: 0xf4f6fb, shininess: 86 })
    : new THREE.MeshStandardMaterial({ color: 0x9ea4b0, roughness: 0.18, metalness: 0.94 });
  const rings = [0.86, 1.08, 1.32].map((r, i) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, 0.022 - i * 0.002, 12, 48), ringMat);
    mesh.rotation.set(0.35 + i * 0.42, i * 0.55, i * 0.28);
    corePivot.add(mesh);
    return mesh;
  });

  const laserMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const laserMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.055, 5.2, 10, 1, true),
    laserMat
  );
  laserMesh.position.set(0, 2.75, 0);
  root.add(laserMesh);

  return {
    root,
    pedestalMesh,
    corePivot,
    coreMesh,
    coreMat,
    shellMesh,
    shellMat,
    rings,
    ringMat,
    fissures: buildCoreFissures(corePivot),
    laserMesh,
  };
}

function createShockwaveRing(scene: THREE.Scene): THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.72, 40), mat);
  mesh.position.set(0, 0.15, 0.12);
  scene.add(mesh);
  return mesh;
}

export function buildBeamAndAuraRig(scene: THREE.Scene, glowTex: THREE.Texture): BeamAuraRig {
  const pillarMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const pillarMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.46, 0.82, 14, 20, 1, true),
    pillarMat
  );
  pillarMesh.position.set(0, 1.4, -0.1);
  scene.add(pillarMesh);

  const auraHaloMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 4.6),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: glowTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  auraHaloMesh.position.set(0, 0.18, -0.45);
  scene.add(auraHaloMesh);

  const rainbowGroup = new THREE.Group();
  rainbowGroup.position.set(0, 0.15, -0.55);
  rainbowGroup.visible = false;
  scene.add(rainbowGroup);

  const rayGeo = new THREE.PlaneGeometry(0.46, 6.2);
  const rainbowRayMats = RAINBOW_PRISM_HEX_STOPS.map((hex, i) => {
    const rMat = new THREE.MeshBasicMaterial({
      color: hex,
      map: glowTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ray = new THREE.Mesh(rayGeo, rMat);
    const ang = (i / RAINBOW_PRISM_HEX_STOPS.length) * Math.PI * 2;
    ray.rotation.z = ang;
    ray.position.set(Math.cos(ang) * 1.15, Math.sin(ang) * 1.15, 0);
    rainbowGroup.add(ray);
    return rMat;
  });

  return {
    pillarMesh,
    shockwaveMesh: createShockwaveRing(scene),
    shockwave2Mesh: createShockwaveRing(scene),
    auraHaloMesh,
    rainbowGroup,
    rainbowRayMats,
  };
}

function buildDirectionSeeds(count: number, minSpeed: number, maxSpeed: number): ShardSeed[] {
  const seeds: ShardSeed[] = [];
  for (let i = 0; i < count; i += 1) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / count);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const speed = minSpeed + ((i * 29) % 100) * 0.01 * (maxSpeed - minSpeed);
    seeds.push({
      dirX: Math.sin(phi) * Math.cos(theta),
      dirY: Math.cos(phi) * 0.85 + 0.2,
      dirZ: Math.sin(phi) * Math.sin(theta),
      speed,
      spinX: 3.5 + (i % 7),
      spinY: 4.2 + (i % 5),
      scale: 0.045 + (i % 4) * 0.018,
    });
  }
  return seeds;
}

export function buildParticleRig(scene: THREE.Scene, isSoftwareGl: boolean): ParticleRig {
  const sparkMesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(0.032, 0),
    new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
    }),
    SPARK_COUNT
  );
  sparkMesh.frustumCulled = false;
  scene.add(sparkMesh);

  const shardMat = isSoftwareGl
    ? new THREE.MeshBasicMaterial({ color: 0xe6ecff, transparent: true, opacity: 0.92 })
    : new THREE.MeshStandardMaterial({
        color: 0xe6ecff, roughness: 0.14, metalness: 0.86, transparent: true, opacity: 0.92,
      });
  const shardMesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.11, 0), shardMat, SHARD_COUNT);
  shardMesh.frustumCulled = false;
  scene.add(shardMesh);

  const tierSeeds: ParticleSeed[] = [];
  for (let i = 0; i < MAX_TIER_PARTICLES; i += 1) {
    const frac = i / MAX_TIER_PARTICLES;
    tierSeeds.push({
      radius: 1.05 + (i % 9) * 0.26,
      yBase: -1.25 + frac * 3.8,
      theta: frac * Math.PI * 14,
      speed: 0.65 + (i % 6) * 0.22,
      scale: 0.022 + (i % 4) * 0.01,
      zOffset: -(((i * 31) % 100) * 0.095),
    });
  }
  const tierMesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(1, 0),
    new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false,
    }),
    MAX_TIER_PARTICLES
  );
  tierMesh.frustumCulled = false;
  for (let i = 0; i < MAX_TIER_PARTICLES; i += 1) tierMesh.setColorAt(i, _initWhite);
  if (tierMesh.instanceColor) tierMesh.instanceColor.needsUpdate = true;
  scene.add(tierMesh);

  return {
    sparkMesh,
    sparkSeeds: buildDirectionSeeds(SPARK_COUNT, 2.2, 5.2),
    shardMesh,
    shardSeeds: buildDirectionSeeds(SHARD_COUNT, 2.4, 5.6),
    tierMesh,
    tierSeeds,
  };
}
