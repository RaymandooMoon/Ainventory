import * as THREE from 'three';
import type {
  GuaranteedPrismTier,
  StageBackgroundItem,
} from '../../utils/stageBackgroundCatalog.ts';
import {
  createRadialAuraGlowTexture,
  createStudioEnvironmentTexture,
  disposeObject3DTree,
} from '../../components/three/threeRuntimeCapabilities.ts';
import {
  type GachaFakeoutDecision,
  type GachaTierPalette,
  decideGachaFakeout,
  getRainbowSpectrumColor,
  resolveGachaTierPalette,
} from './gachaTierPalette.ts';
import { type GachaBiomeHandle, buildGachaBiomeStage } from './gachaBiomeStages.ts';
import {
  type BeamAuraRig,
  type CrucibleRig,
  MAX_TIER_PARTICLES,
  type ParticleRig,
  buildBeamAndAuraRig,
  buildCrucibleRig,
  buildParticleRig,
} from './gachaCrucibleRig.ts';

export const ACT1_END_SEC = 1.6;
export const HITSTOP_END_SEC = 1.85;
export const FAKEOUT_SHATTER_SEC = 2.25;
export const SPLUS_AWAKEN_SEC = 2.6;
export const ACT2_END_SEC = 3.0;
export const ACT3_END_SEC = 4.6;
export const CHISEL_STRIKE_TIMES = [0.35, 0.85, 1.35] as const;

export type GachaCinematicAct = 'act1' | 'hitstop' | 'act2' | 'act3' | 'act4';
export type GachaHapticStyle = 'light' | 'medium' | 'heavy';

export interface GachaDirectorCallbacks {
  readonly onActChange?: (act: GachaCinematicAct) => void;
  readonly onHaptic?: (style: GachaHapticStyle) => void;
  readonly onFakeoutShatter?: () => void;
  readonly onThirdStageAwaken?: () => void;
}

export interface GachaSequenceParams {
  readonly background: StageBackgroundItem;
  readonly usedPrismTier: GuaranteedPrismTier | null;
  readonly reducedMotion?: boolean;
  readonly rng?: () => number;
}

export interface GachaDirectorOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly isSoftwareGl: boolean;
  readonly callbacks?: GachaDirectorCallbacks;
}

const STRIKE_HAPTICS: readonly GachaHapticStyle[] = ['light', 'medium', 'medium'];

// Pre-allocated scratch helpers outside animation loops (Zero per-frame GC)
const _dummy = new THREE.Object3D();
const _camPos = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _primaryColor = new THREE.Color();
const _rainbowColor = new THREE.Color();
const _whiteColor = new THREE.Color(0xffffff);
const _neutralCoreColor = new THREE.Color(0x2a2d36);
const _neutralMetalColor = new THREE.Color(0x9ea4b0);
const _scratchMat4 = new THREE.Matrix4();

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function easeOutCubic(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv * inv;
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export class GachaCinematicDirector {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly isSoftwareGl: boolean;
  private readonly callbacks: GachaDirectorCallbacks;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly glowTex: THREE.CanvasTexture;
  private envTexture: THREE.Texture | null;
  private readonly coreLight: THREE.PointLight;
  private readonly crucible: CrucibleRig;
  private readonly beams: BeamAuraRig;
  private readonly particles: ParticleRig;

  private biomeHandle: GachaBiomeHandle | null = null;
  private activeBg: StageBackgroundItem | null = null;
  private realPalette: GachaTierPalette = resolveGachaTierPalette('C');
  private disguisePalette: GachaTierPalette | null = null;
  private decision: GachaFakeoutDecision = {
    isFakeout: false,
    disguiseTier: null,
    hasThirdStageAwakening: false,
  };

  private elapsed = 0;
  private currentAct: GachaCinematicAct = 'act1';
  private reducedMotion = false;
  private strikeFired: [boolean, boolean, boolean] = [false, false, false];
  private act2ImpactFired = false;
  private fakeoutFired = false;
  private splusFired = false;
  private rainbowColorsDirty = false;
  private ringSpinAngle = 0;
  private disposed = false;

  constructor(options: GachaDirectorOptions) {
    this.renderer = options.renderer;
    this.isSoftwareGl = options.isSoftwareGl;
    this.callbacks = options.callbacks ?? {};

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050507);
    if (!this.isSoftwareGl) this.scene.fog = new THREE.FogExp2(0x050507, 0.055);

    this.envTexture = this.isSoftwareGl ? null : createStudioEnvironmentTexture(this.renderer, false);
    if (this.envTexture) this.scene.environment = this.envTexture;
    this.glowTex = createRadialAuraGlowTexture(this.renderer);

    const w = Math.max(1, this.renderer.domElement.clientWidth || 390);
    const h = Math.max(1, this.renderer.domElement.clientHeight || 844);
    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 45);
    this.camera.position.set(0, 0.35, 4.4);
    this.camera.lookAt(0, 0.15, 0);

    this.scene.add(new THREE.HemisphereLight(0xdce6fa, 0x121318, 0.72));
    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(2.4, 4.6, 3.8);
    this.scene.add(key);

    this.coreLight = new THREE.PointLight(0xffffff, 1.6, 12, 1.8);
    this.coreLight.position.set(0, 0.22, 0.6);
    this.scene.add(this.coreLight);

    this.crucible = buildCrucibleRig(this.scene, this.isSoftwareGl);
    this.beams = buildBeamAndAuraRig(this.scene, this.glowTex);
    this.particles = buildParticleRig(this.scene, this.isSoftwareGl);
  }

  public startSequence(params: GachaSequenceParams): void {
    if (this.disposed) return;

    if (this.biomeHandle) {
      this.scene.remove(this.biomeHandle.group);
      this.biomeHandle.dispose();
      this.biomeHandle = null;
    }

    this.activeBg = params.background;
    this.reducedMotion = Boolean(params.reducedMotion);
    this.realPalette = resolveGachaTierPalette(params.background.tier);
    this.decision = decideGachaFakeout(params.background.tier, params.usedPrismTier, params.rng);
    this.disguisePalette =
      this.decision.isFakeout && this.decision.disguiseTier
        ? resolveGachaTierPalette(this.decision.disguiseTier)
        : null;

    this.biomeHandle = buildGachaBiomeStage(params.background, {
      isSoftwareGl: this.isSoftwareGl,
      glowTex: this.glowTex,
    });
    this.biomeHandle.group.visible = false;
    this.scene.add(this.biomeHandle.group);

    this.elapsed = 0;
    this.ringSpinAngle = 0;
    this.strikeFired = [false, false, false];
    this.act2ImpactFired = false;
    this.fakeoutFired = false;
    this.splusFired = false;
    this.resetTierParticleColors();

    this.currentAct = 'act1';
    if (this.reducedMotion) {
      this.skipToAct4();
      return;
    }

    this.callbacks.onActChange?.('act1');
    this.evaluateFrame(0);
  }

  public skipToAct4(): void {
    if (this.disposed) return;
    this.elapsed = ACT3_END_SEC;
    this.strikeFired = [true, true, true];
    this.act2ImpactFired = true;
    this.fakeoutFired = this.decision.isFakeout;
    this.splusFired = this.decision.hasThirdStageAwakening;
    if (this.currentAct !== 'act4') {
      this.currentAct = 'act4';
      this.callbacks.onActChange?.('act4');
    }
    this.evaluateFrame(0);
    this.render();
  }

  public update(dtSec: number): void {
    if (this.disposed) return;
    const maxStep = this.isSoftwareGl ? 0.24 : 0.08;
    const clampedDt = Math.min(maxStep, Math.max(0.001, dtSec));
    this.elapsed += clampedDt;
    this.fireTimelineMilestones();
    this.evaluateFrame(clampedDt);
  }

  public render(): void {
    if (this.disposed) return;
    this.renderer.render(this.scene, this.camera);
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    this.camera.aspect = safeW / safeH;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(safeW, safeH, false);
  }

  public getCurrentAct(): GachaCinematicAct {
    return this.currentAct;
  }

  public getElapsedSec(): number {
    return this.elapsed;
  }

  public getDecision(): GachaFakeoutDecision {
    return this.decision;
  }

  public getActiveBackground(): StageBackgroundItem | null {
    return this.activeBg;
  }

  public handleContextRestored(): void {
    if (this.disposed || this.isSoftwareGl) return;
    try {
      const prevEnv = this.envTexture;
      const nextEnv = createStudioEnvironmentTexture(this.renderer, false);
      this.envTexture = nextEnv;
      this.scene.environment = nextEnv;
      prevEnv?.dispose();
    } catch {
      // Non-fatal if PMREM rebuild fails during transient context restore
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.biomeHandle) {
      this.scene.remove(this.biomeHandle.group);
      this.biomeHandle.dispose();
      this.biomeHandle = null;
    }
    this.scene.environment = null;
    this.envTexture?.dispose();
    this.glowTex.dispose();
    disposeObject3DTree(this.scene);
  }

  private resetTierParticleColors(): void {
    if (!this.rainbowColorsDirty) return;
    for (let i = 0; i < MAX_TIER_PARTICLES; i += 1) {
      this.particles.tierMesh.setColorAt(i, _whiteColor);
    }
    if (this.particles.tierMesh.instanceColor) {
      this.particles.tierMesh.instanceColor.needsUpdate = true;
    }
    this.rainbowColorsDirty = false;
  }

  private fireTimelineMilestones(): void {
    for (let i = 0; i < CHISEL_STRIKE_TIMES.length; i += 1) {
      if (!this.strikeFired[i] && this.elapsed >= CHISEL_STRIKE_TIMES[i]) {
        this.strikeFired[i] = true;
        this.callbacks.onHaptic?.(STRIKE_HAPTICS[i]);
      }
    }

    const nextAct: GachaCinematicAct =
      this.elapsed < ACT1_END_SEC
        ? 'act1'
        : this.elapsed < HITSTOP_END_SEC
          ? 'hitstop'
          : this.elapsed < ACT2_END_SEC
            ? 'act2'
            : this.elapsed < ACT3_END_SEC
              ? 'act3'
              : 'act4';

    if (nextAct !== this.currentAct) {
      this.currentAct = nextAct;
      this.callbacks.onActChange?.(nextAct);
    }

    if (!this.act2ImpactFired && this.elapsed >= HITSTOP_END_SEC) {
      this.act2ImpactFired = true;
      const strongImmediate = !this.decision.isFakeout && this.realPalette.glowIntensity >= 1.7;
      this.callbacks.onHaptic?.(strongImmediate ? 'heavy' : 'medium');
    }

    if (this.decision.isFakeout && !this.fakeoutFired && this.elapsed >= FAKEOUT_SHATTER_SEC) {
      this.fakeoutFired = true;
      this.callbacks.onHaptic?.('heavy');
      this.callbacks.onFakeoutShatter?.();
    }

    if (this.decision.hasThirdStageAwakening && !this.splusFired && this.elapsed >= SPLUS_AWAKEN_SEC) {
      this.splusFired = true;
      this.callbacks.onHaptic?.('heavy');
      this.callbacks.onThirdStageAwaken?.();
    }
  }

  private resolveDisplayedPalette(): { palette: GachaTierPalette; isRainbowActive: boolean } {
    const inDisguise =
      this.decision.isFakeout &&
      this.disguisePalette !== null &&
      this.elapsed >= HITSTOP_END_SEC &&
      this.elapsed < FAKEOUT_SHATTER_SEC;
    const palette = inDisguise && this.disguisePalette ? this.disguisePalette : this.realPalette;
    const isRainbowActive =
      this.decision.hasThirdStageAwakening && this.elapsed >= SPLUS_AWAKEN_SEC;
    return { palette, isRainbowActive };
  }

  private evaluateFrame(dt: number): void {
    const t = this.elapsed;
    const { palette, isRainbowActive } = this.resolveDisplayedPalette();

    if (t < HITSTOP_END_SEC) this.updateAct1AndHitstop(t, dt);
    else if (t < ACT2_END_SEC) this.updateAct2Awakening(t, dt, palette, isRainbowActive);
    else this.updateAct3And4Portal(t, palette, isRainbowActive);

    this.updateSparks(t);
    this.updateShatterShards(t);
    this.updateTierParticles(t, palette, isRainbowActive);
  }

  private updateAct1AndHitstop(t: number, dt: number): void {
    const isHitstop = t >= ACT1_END_SEC;
    const p1 = clamp01(t / ACT1_END_SEC);

    this.crucible.root.visible = true;
    this.crucible.root.scale.setScalar(1);
    this.crucible.shellMesh.visible = true;
    this.crucible.coreMat.color.copy(_neutralCoreColor);
    this.crucible.ringMat.color.copy(_neutralMetalColor);
    this.crucible.shellMat.opacity = 0.52;

    if (this.biomeHandle) this.biomeHandle.group.visible = false;
    this.beams.pillarMesh.material.opacity = 0;
    this.beams.shockwaveMesh.material.opacity = 0;
    this.beams.shockwave2Mesh.material.opacity = 0;
    this.beams.auraHaloMesh.material.opacity = 0.14 + p1 * 0.24;
    this.beams.auraHaloMesh.material.color.setHex(0xe8edf7);
    this.beams.rainbowGroup.visible = false;

    this.ringSpinAngle += dt * (isHitstop ? 0.18 : 1.4 + p1 * 9.6);
    for (let i = 0; i < this.crucible.rings.length; i += 1) {
      const r = this.crucible.rings[i];
      const dir = i % 2 === 0 ? 1 : -1;
      const jitter = isHitstop ? Math.sin(t * 95 + i) * 0.02 : 0;
      r.rotation.y = this.ringSpinAngle * dir * (1 + i * 0.28) + jitter;
      r.rotation.x = 0.35 + i * 0.42 + this.ringSpinAngle * 0.4 * dir;
    }

    let strikePulse = 0;
    for (let i = 0; i < CHISEL_STRIKE_TIMES.length; i += 1) {
      const age = t - CHISEL_STRIKE_TIMES[i];
      if (age >= 0 && age < 0.22) strikePulse = Math.max(strikePulse, 1 - age / 0.22);
    }
    this.crucible.laserMesh.material.opacity = strikePulse * 0.92;
    this.crucible.laserMesh.scale.set(0.6 + strikePulse * 0.9, 1, 0.6 + strikePulse * 0.9);
    this.coreLight.position.set(0, 0.22, 0.6);
    this.coreLight.color.setHex(0xf8fbff);
    this.coreLight.intensity = 1.4 + strikePulse * 3.4 + (isHitstop ? 2.6 : 0);

    const fissureAlpha = isHitstop ? 0.95 : strikePulse * 0.45;
    for (let i = 0; i < this.crucible.fissures.length; i += 1) {
      this.crucible.fissures[i].material.opacity = fissureAlpha;
    }

    const shake = this.reducedMotion ? 0 : strikePulse * 0.08 + (isHitstop ? 0.025 : 0);
    _camPos.set(Math.sin(t * 73) * shake, 0.34 - p1 * 0.12 + Math.cos(t * 61) * shake, 4.4 - p1 * 0.55);
    _camTarget.set(0, 0.15, 0);
    this.applyCamera(40 - p1 * 11, _camPos, _camTarget);
  }

  private updateAct2Awakening(
    t: number,
    dt: number,
    palette: GachaTierPalette,
    isRainbowActive: boolean
  ): void {
    const p2 = clamp01((t - HITSTOP_END_SEC) / (ACT2_END_SEC - HITSTOP_END_SEC));
    const postShatter = this.decision.isFakeout && t >= FAKEOUT_SHATTER_SEC;

    this.crucible.root.visible = true;
    this.crucible.laserMesh.material.opacity = 0;
    this.crucible.shellMesh.visible = !postShatter;
    for (let i = 0; i < this.crucible.fissures.length; i += 1) {
      this.crucible.fissures[i].material.opacity = Math.max(0, 1 - p2 * 3.5);
    }

    if (isRainbowActive) getRainbowSpectrumColor(t * 0.72, _primaryColor);
    else _primaryColor.setHex(palette.primaryHex);

    this.crucible.coreMat.color.copy(_primaryColor);
    this.crucible.ringMat.color.setHex(palette.metalHex);
    this.coreLight.position.set(0, 0.22, 0.6);
    this.coreLight.color.copy(_primaryColor);
    this.coreLight.intensity = 2.4 * palette.glowIntensity;

    // Rings brake and reverse-spin sharply on fake-out shatter
    this.ringSpinAngle += dt * (postShatter ? -11.5 : 5.2);
    for (let i = 0; i < this.crucible.rings.length; i += 1) {
      const r = this.crucible.rings[i];
      r.rotation.y = this.ringSpinAngle * (i % 2 === 0 ? 1 : -1) * (1 + i * 0.25);
      r.rotation.z = 0.28 * i + Math.sin(t * 4 + i) * 0.14;
    }

    this.updateAct2BeamsAndWaves(t, p2, postShatter, palette, isRainbowActive);
  }

  private updateAct2BeamsAndWaves(
    t: number,
    p2: number,
    postShatter: boolean,
    palette: GachaTierPalette,
    isRainbowActive: boolean
  ): void {
    this.beams.pillarMesh.material.color.copy(_primaryColor);
    this.beams.pillarMesh.material.opacity = Math.min(
      0.82,
      easeOutCubic(p2 * 2.2) * 0.42 * palette.glowIntensity
    );
    const pillarScale = 0.8 + palette.glowIntensity * 0.25;
    this.beams.pillarMesh.scale.set(pillarScale, 1, pillarScale);

    const w1 = clamp01((t - HITSTOP_END_SEC) / 0.55);
    this.beams.shockwaveMesh.material.color.copy(_primaryColor);
    this.beams.shockwaveMesh.material.opacity = (1 - w1) * 0.88;
    this.beams.shockwaveMesh.scale.setScalar(0.6 + easeOutCubic(w1) * 4.4);

    const w2 = postShatter ? clamp01((t - FAKEOUT_SHATTER_SEC) / 0.52) : 1;
    this.beams.shockwave2Mesh.material.color.copy(_primaryColor);
    this.beams.shockwave2Mesh.material.opacity = postShatter ? (1 - w2) * 0.96 : 0;
    this.beams.shockwave2Mesh.scale.setScalar(0.7 + easeOutCubic(w2) * 5.6);

    this.beams.auraHaloMesh.material.color.copy(_primaryColor);
    this.beams.auraHaloMesh.material.opacity = Math.min(0.85, 0.38 * palette.glowIntensity);

    this.beams.rainbowGroup.visible = isRainbowActive;
    if (isRainbowActive) {
      const rp = clamp01((t - SPLUS_AWAKEN_SEC) / 0.4);
      this.beams.rainbowGroup.rotation.z = t * 0.55;
      this.beams.rainbowGroup.scale.setScalar(0.45 + easeOutCubic(rp) * 0.85);
      for (let i = 0; i < this.beams.rainbowRayMats.length; i += 1) {
        this.beams.rainbowRayMats[i].opacity = easeOutCubic(rp) * 0.52;
      }
    }

    const shake = this.reducedMotion ? 0 : (1 - w1) * 0.1 + (postShatter ? (1 - w2) * 0.16 : 0);
    _camPos.set(Math.sin(t * 82) * shake, 0.22 + Math.cos(t * 68) * shake, 3.85 + p2 * 0.5);
    _camTarget.set(0, 0.18, 0);
    this.applyCamera(29 + p2 * 5, _camPos, _camTarget);
  }

  private updateAct3And4Portal(
    t: number,
    palette: GachaTierPalette,
    isRainbowActive: boolean
  ): void {
    const p3 = clamp01((t - ACT2_END_SEC) / (ACT3_END_SEC - ACT2_END_SEC));
    const warp = easeInOutCubic(p3);
    const isAct4 = t >= ACT3_END_SEC;

    if (this.biomeHandle) {
      this.biomeHandle.group.visible = true;
      this.biomeHandle.update(p3, t);
    }

    const crucibleFade = clamp01(1 - p3 * 2.2);
    this.crucible.root.visible = crucibleFade > 0.01;
    this.crucible.root.scale.setScalar(1 + p3 * 0.8);
    this.beams.pillarMesh.material.opacity = crucibleFade * 0.58;
    this.beams.shockwaveMesh.material.opacity = 0;
    this.beams.shockwave2Mesh.material.opacity = 0;
    this.beams.auraHaloMesh.material.opacity = crucibleFade * 0.45;
    this.beams.rainbowGroup.visible = isRainbowActive && crucibleFade > 0.02;
    if (this.beams.rainbowGroup.visible) {
      for (let i = 0; i < this.beams.rainbowRayMats.length; i += 1) {
        this.beams.rainbowRayMats[i].opacity = crucibleFade * 0.45;
      }
    }

    if (isRainbowActive) getRainbowSpectrumColor(t * 0.32, _primaryColor);
    else _primaryColor.setHex(palette.primaryHex);
    this.coreLight.color.copy(_primaryColor);
    this.coreLight.position.set(0, 0.8, -5.2);
    this.coreLight.intensity = 1.6 + palette.glowIntensity * 0.45;

    const swayX = isAct4 && !this.reducedMotion ? Math.sin(t * 0.45) * 0.14 : 0;
    const swayY = isAct4 && !this.reducedMotion ? Math.cos(t * 0.38) * 0.06 : 0;
    _camPos.set(swayX, 0.22 + warp * 0.12 + swayY, 4.35 - warp * 8.55);
    _camTarget.set(swayX * 0.3, 0.28, -11.6);
    this.applyCamera(34 + Math.sin(p3 * Math.PI) * 14 + warp * 8, _camPos, _camTarget);
  }

  private updateSparks(t: number): void {
    let lastStrikeAge = -1;
    for (let i = 0; i < CHISEL_STRIKE_TIMES.length; i += 1) {
      const age = t - CHISEL_STRIKE_TIMES[i];
      if (age >= 0 && age < 0.34) lastStrikeAge = age;
    }
    const active = lastStrikeAge >= 0 && t < HITSTOP_END_SEC;
    this.particles.sparkMesh.visible = active;
    if (!active) return;

    const fade = 1 - lastStrikeAge / 0.34;
    this.particles.sparkMesh.material.opacity = fade * 0.95;
    for (let i = 0; i < this.particles.sparkSeeds.length; i += 1) {
      const s = this.particles.sparkSeeds[i];
      const dist = lastStrikeAge * s.speed;
      _dummy.position.set(
        s.dirX * dist,
        0.15 + s.dirY * dist - lastStrikeAge * lastStrikeAge * 2.4,
        s.dirZ * dist
      );
      _dummy.rotation.set(t * s.spinX, t * s.spinY, 0);
      _dummy.scale.setScalar(s.scale * fade * 20);
      _dummy.updateMatrix();
      this.particles.sparkMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.particles.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  private updateShatterShards(t: number): void {
    const active = this.decision.isFakeout && t >= FAKEOUT_SHATTER_SEC && t < ACT3_END_SEC;
    this.particles.shardMesh.visible = active;
    if (!active) return;

    const age = t - FAKEOUT_SHATTER_SEC;
    const fade = clamp01(1 - age / 1.4);
    this.particles.shardMesh.material.opacity = fade * 0.92;
    for (let i = 0; i < this.particles.shardSeeds.length; i += 1) {
      const s = this.particles.shardSeeds[i];
      const dist = age * s.speed * 0.85;
      _dummy.position.set(s.dirX * dist, 0.15 + s.dirY * dist - age * age * 1.9, s.dirZ * dist);
      _dummy.rotation.set(age * s.spinX, age * s.spinY, age * 2.1);
      _dummy.scale.setScalar(fade * (0.7 + (i % 4) * 0.25));
      _dummy.updateMatrix();
      this.particles.shardMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.particles.shardMesh.instanceMatrix.needsUpdate = true;
  }

  private updateTierParticles(
    t: number,
    palette: GachaTierPalette,
    isRainbowActive: boolean
  ): void {
    const visible = t >= HITSTOP_END_SEC;
    this.particles.tierMesh.visible = visible;
    if (!visible) return;

    const targetCount = Math.min(
      MAX_TIER_PARTICLES,
      this.isSoftwareGl ? Math.ceil(palette.particleCount * 0.55) : palette.particleCount
    );
    const inPortal = t >= ACT2_END_SEC;
    const portalShiftZ = inPortal
      ? -6.2 * easeInOutCubic((t - ACT2_END_SEC) / (ACT3_END_SEC - ACT2_END_SEC))
      : 0;

    if (isRainbowActive) {
      this.particles.tierMesh.material.color.copy(_whiteColor);
      this.rainbowColorsDirty = true;
    } else {
      this.resetTierParticleColors();
      this.particles.tierMesh.material.color.setHex(palette.primaryHex);
    }

    for (let i = 0; i < MAX_TIER_PARTICLES; i += 1) {
      if (i >= targetCount) {
        _scratchMat4.makeScale(0, 0, 0);
        this.particles.tierMesh.setMatrixAt(i, _scratchMat4);
        continue;
      }
      const s = this.particles.tierSeeds[i];
      const ang = s.theta + t * s.speed * (inPortal ? 0.45 : 1.35);
      const r = s.radius * (inPortal ? 1.35 : 1.0);
      _dummy.position.set(
        Math.cos(ang) * r,
        s.yBase + Math.sin(t * 1.4 + s.theta) * 0.22,
        Math.sin(ang) * r * 0.6 + portalShiftZ + (inPortal ? s.zOffset * 0.45 : 0)
      );
      _dummy.rotation.set(t + i, ang, 0);
      _dummy.scale.setScalar(s.scale * (inPortal ? 1.15 : 1.0));
      _dummy.updateMatrix();
      this.particles.tierMesh.setMatrixAt(i, _dummy.matrix);

      if (isRainbowActive) {
        getRainbowSpectrumColor(i / targetCount + t * 0.28, _rainbowColor);
        this.particles.tierMesh.setColorAt(i, _rainbowColor);
      }
    }

    this.particles.tierMesh.instanceMatrix.needsUpdate = true;
    if (isRainbowActive && this.particles.tierMesh.instanceColor) {
      this.particles.tierMesh.instanceColor.needsUpdate = true;
    }
  }

  private applyCamera(fov: number, pos: THREE.Vector3, target: THREE.Vector3): void {
    if (Math.abs(this.camera.fov - fov) > 0.02) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.copy(pos);
    this.camera.lookAt(target);
  }
}
