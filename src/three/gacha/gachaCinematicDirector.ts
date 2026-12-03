import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type {
  GuaranteedPrismTier,
  StageBackgroundItem,
  StageBackgroundTier,
} from '../../utils/stageBackgroundCatalog.ts';
import { createRadialAuraGlowTexture } from '../../components/three/threeRuntimeCapabilities.ts';
import {
  type GachaBiomeHandle,
  buildGachaBiomeStage,
} from './gachaBiomeStages.ts';
import { type PackVfxRig, buildPackVfxRig } from './gachaPackRig.ts';
import {
  type GachaFakeoutDecision,
  type GachaTierPalette,
  decideGachaFakeout,
  resolveGachaTierPalette,
} from './gachaTierPalette.ts';

export type GachaCinematicAct = 'act1' | 'hitstop' | 'act2' | 'act3' | 'act4';
export type GachaHapticStyle = 'light' | 'medium' | 'heavy' | 'selection';

export interface GachaDirectorCallbacks {
  onActChange?: (act: GachaCinematicAct) => void;
  onHaptic?: (style: GachaHapticStyle) => void;
  onTearProgress?: (progress01: number) => void;
  onPackRipOpen?: () => void;
  onTierImpact?: (tier: StageBackgroundTier) => void;
  onFakeoutShatter?: (realTier: StageBackgroundTier) => void;
  onThirdStageAwaken?: () => void;
}

export interface GachaDirectorOptions {
  renderer: THREE.WebGLRenderer;
  isSoftwareGl: boolean;
  callbacks?: GachaDirectorCallbacks;
}

export interface GachaSequenceParams {
  background: StageBackgroundItem;
  usedPrismTier?: GuaranteedPrismTier | null;
  reducedMotion?: boolean;
  rng?: () => number;
}

const ACT1_AUTO_TEAR_START_SEC = 0.32;
const ACT1_END_SEC = 1.6;
const HITSTOP_END_SEC = 1.85;
const FAKEOUT_SHATTER_SEC = 2.25;
const SPLUS_AWAKEN_SEC = 2.6;
const ACT2_END_SEC = 3.0;
const ACT3_END_SEC = 4.5;

const TEAR_HAPTIC_THRESHOLDS: readonly [number, number, number] = [0.26, 0.6, 0.92];
const _tmpCamLook = new THREE.Vector3();
const _tmpColor = new THREE.Color();

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export class GachaCinematicDirector {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly isSoftwareGl: boolean;
  private readonly callbacks: GachaDirectorCallbacks;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly glowTex: THREE.CanvasTexture;
  private readonly keyLight: THREE.PointLight;
  private readonly packRig: PackVfxRig;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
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
  private tearProgress = 0;
  private manualTearActive = false;
  private quickRipActive = false;
  private pointerTiltX = 0;
  private pointerTiltY = 0;
  private currentAct: GachaCinematicAct = 'act1';
  private reducedMotion = false;
  private tearHapticsFired: [boolean, boolean, boolean] = [false, false, false];
  private ripOpenFired = false;
  private act2ImpactFired = false;
  private fakeoutFired = false;
  private splusFired = false;
  private disposed = false;

  constructor(options: GachaDirectorOptions) {
    this.renderer = options.renderer;
    this.isSoftwareGl = options.isSoftwareGl;
    this.callbacks = options.callbacks ?? {};

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x040407);
    if (!this.isSoftwareGl) this.scene.fog = new THREE.FogExp2(0x040407, 0.048);

    this.glowTex = createRadialAuraGlowTexture(this.renderer);

    const w = Math.max(1, this.renderer.domElement.clientWidth || 390);
    const h = Math.max(1, this.renderer.domElement.clientHeight || 844);
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.1, 45);
    this.camera.position.set(0, 0.16, 4.35);
    this.camera.lookAt(0, 0.08, 0);

    this.scene.add(new THREE.HemisphereLight(0xd8e4ff, 0x0b0c12, 0.78));
    const dir = new THREE.DirectionalLight(0xffffff, 1.3);
    dir.position.set(2.2, 4.2, 3.8);
    this.scene.add(dir);

    this.keyLight = new THREE.PointLight(0xffffff, 1.8, 12, 1.8);
    this.keyLight.position.set(0, 0.35, 1.6);
    this.scene.add(this.keyLight);

    this.packRig = buildPackVfxRig(this.scene, this.isSoftwareGl);
    this.packRig.bokehMat.uniforms.uPixelRatio.value = this.isSoftwareGl
      ? 0.5
      : Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);

    this.initPostProcessing(w, h);
  }

  private initPostProcessing(width: number, height: number): void {
    if (this.isSoftwareGl) return;
    if (typeof this.renderer.getDrawingBufferSize !== 'function') return;
    try {
      const composer = new EffectComposer(this.renderer);
      composer.addPass(new RenderPass(this.scene, this.camera));
      const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.72, 0.52, 0.78);
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
      composer.setSize(width, height);
      this.composer = composer;
      this.bloomPass = bloom;
    } catch {
      this.composer = null;
      this.bloomPass = null;
    }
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
    this.decision = decideGachaFakeout(
      params.background.tier,
      params.usedPrismTier ?? null,
      params.rng
    );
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
    this.tearProgress = 0;
    this.manualTearActive = false;
    this.quickRipActive = false;
    this.pointerTiltX = 0;
    this.pointerTiltY = 0;
    this.tearHapticsFired = [false, false, false];
    this.ripOpenFired = false;
    this.act2ImpactFired = false;
    this.fakeoutFired = false;
    this.splusFired = false;

    this.currentAct = 'act1';
    if (this.reducedMotion) {
      this.skipToAct4();
      return;
    }

    this.callbacks.onActChange?.('act1');
    this.evaluateFrame(0);
  }

  /**
   * Drives interactive left-to-right metallic foil swipe tearing during Act 1.
   */
  public setTearProgress(progress01: number): void {
    if (this.disposed || this.currentAct !== 'act1') return;
    this.manualTearActive = true;
    const clamped = clamp01(progress01);
    if (clamped > this.tearProgress) {
      this.tearProgress = clamped;
      this.callbacks.onTearProgress?.(this.tearProgress);
      this.checkTearHaptics();
    }
    if (this.tearProgress >= 0.96) {
      this.triggerPackOpen();
    }
  }

  /**
   * Immediately completes the metallic pack tear on user tap or swipe-release past threshold.
   */
  public triggerPackOpen(): void {
    if (this.disposed || this.currentAct !== 'act1') return;
    this.manualTearActive = true;
    this.quickRipActive = true;
  }

  public setPointerTilt(nx: number, ny: number): void {
    this.pointerTiltX = Math.max(-1, Math.min(1, nx));
    this.pointerTiltY = Math.max(-1, Math.min(1, ny));
  }

  public skipToAct4(): void {
    if (this.disposed) return;
    this.elapsed = ACT3_END_SEC;
    this.tearProgress = 1;
    this.tearHapticsFired = [true, true, true];
    this.ripOpenFired = true;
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

    if (this.currentAct === 'act1') {
      this.advanceAct1Tear(clampedDt);
    } else {
      this.elapsed += clampedDt;
    }

    this.fireTimelineMilestones();
    this.evaluateFrame(clampedDt);
  }

  private advanceAct1Tear(dt: number): void {
    if (this.quickRipActive) {
      this.tearProgress = Math.min(1, this.tearProgress + dt * 3.8);
      this.callbacks.onTearProgress?.(this.tearProgress);
      this.checkTearHaptics();
      if (this.tearProgress >= 1) {
        this.elapsed = ACT1_END_SEC;
        this.quickRipActive = false;
      } else {
        this.elapsed = Math.min(ACT1_END_SEC - 0.02, this.elapsed + dt);
      }
      return;
    }

    this.elapsed += dt;
    if (!this.manualTearActive && this.elapsed >= ACT1_AUTO_TEAR_START_SEC) {
      const autoP = clamp01(
        (this.elapsed - ACT1_AUTO_TEAR_START_SEC) / (ACT1_END_SEC - ACT1_AUTO_TEAR_START_SEC)
      );
      if (autoP > this.tearProgress) {
        this.tearProgress = autoP;
        this.callbacks.onTearProgress?.(this.tearProgress);
        this.checkTearHaptics();
      }
    } else if (this.manualTearActive && this.elapsed >= ACT1_END_SEC - 0.05) {
      // Hold gracefully near end of Act 1 while user is actively dragging
      this.elapsed = ACT1_END_SEC - 0.05;
    }
  }

  private checkTearHaptics(): void {
    for (let i = 0; i < 3; i += 1) {
      if (!this.tearHapticsFired[i] && this.tearProgress >= TEAR_HAPTIC_THRESHOLDS[i]) {
        this.tearHapticsFired[i] = true;
        this.callbacks.onHaptic?.(i === 0 ? 'light' : 'medium');
      }
    }
  }

  public render(): void {
    if (this.disposed) return;
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    this.camera.aspect = safeW / safeH;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(safeW, safeH, false);
    this.composer?.setSize(safeW, safeH);
    this.bloomPass?.resolution.set(safeW, safeH);
    if (this.biomeHandle && this.biomeHandle.group.visible) {
      const p3 = clamp01((this.elapsed - ACT2_END_SEC) / (ACT3_END_SEC - ACT2_END_SEC));
      this.biomeHandle.update(p3, this.elapsed, this.camera.aspect);
    }
  }

  public getCurrentAct(): GachaCinematicAct {
    return this.currentAct;
  }

  public getElapsedSec(): number {
    return this.elapsed;
  }

  public getTearProgress(): number {
    return this.tearProgress;
  }

  public getDecision(): GachaFakeoutDecision {
    return this.decision;
  }

  public getActiveBackground(): StageBackgroundItem | null {
    return this.activeBg;
  }

  public handleContextRestored(): void {
    if (this.disposed || this.isSoftwareGl) return;
    const w = Math.max(1, this.renderer.domElement.clientWidth || 390);
    const h = Math.max(1, this.renderer.domElement.clientHeight || 844);
    this.bloomPass?.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.bloomPass = null;
    this.initPostProcessing(w, h);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.biomeHandle) {
      this.scene.remove(this.biomeHandle.group);
      this.biomeHandle.dispose();
      this.biomeHandle = null;
    }
    this.packRig.dispose();
    this.glowTex.dispose();
    this.bloomPass?.dispose();
    this.composer?.dispose();
    this.bloomPass = null;
    this.composer = null;
  }

  private getCurrentActivePalette(): GachaTierPalette {
    if (this.decision.isFakeout && this.disguisePalette && this.elapsed < FAKEOUT_SHATTER_SEC) {
      return this.disguisePalette;
    }
    return this.realPalette;
  }

  private getCurrentDisplayTier(): StageBackgroundTier {
    if (this.decision.isFakeout && this.decision.disguiseTier && this.elapsed < FAKEOUT_SHATTER_SEC) {
      return this.decision.disguiseTier;
    }
    return this.activeBg?.tier ?? 'C';
  }

  private fireTimelineMilestones(): void {
    const t = this.elapsed;

    if (!this.ripOpenFired && t >= ACT1_END_SEC) {
      this.ripOpenFired = true;
      this.callbacks.onPackRipOpen?.();
    }

    if (!this.act2ImpactFired && t >= HITSTOP_END_SEC) {
      this.act2ImpactFired = true;
      const tier = this.getCurrentDisplayTier();
      this.callbacks.onHaptic?.(tier === 'S+' || tier === 'S' ? 'heavy' : 'medium');
      this.callbacks.onTierImpact?.(tier);
    }

    if (this.decision.isFakeout && !this.fakeoutFired && t >= FAKEOUT_SHATTER_SEC) {
      this.fakeoutFired = true;
      this.callbacks.onHaptic?.('heavy');
      if (this.activeBg) this.callbacks.onFakeoutShatter?.(this.activeBg.tier);
    }

    if (this.decision.hasThirdStageAwakening && !this.splusFired && t >= SPLUS_AWAKEN_SEC) {
      this.splusFired = true;
      this.callbacks.onHaptic?.('heavy');
      this.callbacks.onThirdStageAwaken?.();
    }

    let nextAct: GachaCinematicAct = 'act1';
    if (t >= ACT3_END_SEC) nextAct = 'act4';
    else if (t >= ACT2_END_SEC) nextAct = 'act3';
    else if (t >= HITSTOP_END_SEC) nextAct = 'act2';
    else if (t >= ACT1_END_SEC) nextAct = 'hitstop';

    if (nextAct !== this.currentAct) {
      this.currentAct = nextAct;
      this.callbacks.onActChange?.(nextAct);
    }
  }

  private evaluateFrame(_dt: number): void {
    const t = this.elapsed;
    const pal = this.getCurrentActivePalette();
    const isSPlusRainbow = pal.isRainbowPrism && t >= SPLUS_AWAKEN_SEC;

    this.syncShaderColors(t, pal, isSPlusRainbow);

    if (t < ACT1_END_SEC) {
      this.evalAct1Pack(t);
    } else if (t < HITSTOP_END_SEC) {
      this.evalHitStop(t);
    } else if (t < ACT2_END_SEC) {
      this.evalAct2Burst(t, pal);
    } else {
      this.evalAct3And4Biome(t, pal);
    }
  }

  private syncShaderColors(t: number, pal: GachaTierPalette, isRainbow: boolean): void {
    const rainbowFlag = isRainbow ? 1 : 0;
    const rig = this.packRig;

    rig.bodyMat.uniforms.uTime.value = t;
    rig.bodyMat.uniforms.uTear.value = this.tearProgress;
    rig.bodyMat.uniforms.uRainbow.value = rainbowFlag;
    rig.bodyMat.uniforms.uTierColor.value.setHex(pal.primaryHex);
    rig.bodyMat.uniforms.uSecondaryColor.value.setHex(pal.secondaryHex);

    rig.topStripMat.uniforms.uTime.value = t;
    rig.topStripMat.uniforms.uTear.value = this.tearProgress;
    rig.topStripMat.uniforms.uRainbow.value = rainbowFlag;
    rig.topStripMat.uniforms.uTierColor.value.setHex(pal.primaryHex);
    rig.topStripMat.uniforms.uSecondaryColor.value.setHex(pal.secondaryHex);

    rig.burstMat.uniforms.uTime.value = t;
    rig.burstMat.uniforms.uRainbow.value = rainbowFlag;
    rig.burstMat.uniforms.uPrimaryColor.value.setHex(pal.primaryHex);
    rig.burstMat.uniforms.uSecondaryColor.value.setHex(pal.secondaryHex);

    rig.bokehMat.uniforms.uTime.value = t;
    rig.bokehMat.uniforms.uRainbow.value = rainbowFlag;
    rig.bokehMat.uniforms.uPrimaryColor.value.setHex(pal.primaryHex);
    rig.bokehMat.uniforms.uSecondaryColor.value.setHex(pal.secondaryHex);

    rig.shockwave1Mat.uniforms.uRainbow.value = rainbowFlag;
    rig.shockwave1Mat.uniforms.uColor.value.setHex(pal.primaryHex);
    rig.shockwave2Mat.uniforms.uRainbow.value = rainbowFlag;
    rig.shockwave2Mat.uniforms.uColor.value.setHex(pal.secondaryHex);

    this.keyLight.color.setHex(pal.primaryHex);
  }

  private evalAct1Pack(t: number): void {
    const rig = this.packRig;
    const p = this.tearProgress;
    if (this.biomeHandle) this.biomeHandle.group.visible = false;

    rig.packPivot.visible = true;
    rig.packPivot.position.set(
      Math.sin(t * 28) * 0.012 * p,
      -0.06 + Math.sin(t * 2.1) * 0.045,
      0.28 + p * 0.22
    );
    rig.packPivot.rotation.set(
      this.pointerTiltY * 0.16 + Math.sin(t * 1.4) * 0.04,
      this.pointerTiltX * 0.24 + Math.cos(t * 1.1) * 0.09,
      -p * 0.04
    );
    rig.packPivot.scale.setScalar(1 + p * 0.06);

    rig.bodyMat.uniforms.uCharge.value = p * 0.9;
    rig.bodyMat.uniforms.uOpacity.value = 1;
    rig.topStripMat.uniforms.uCharge.value = p * 0.9;
    rig.topStripMat.uniforms.uOpacity.value = 1;

    // Top foil strip begins lifting & curling as user slices past seam
    const peel = Math.max(0, (p - 0.15) / 0.85);
    rig.topStripPivot.position.set(peel * 0.14, 0.64 + peel * 0.22, peel * 0.08);
    rig.topStripPivot.rotation.set(-peel * 0.32, peel * 0.12, -peel * 0.28);

    // Blazing plasma laser cut along active tear tip
    rig.seamLaserMesh.material.opacity = p > 0.02 ? 0.55 + p * 0.45 : 0;
    rig.seamLaserMesh.scale.set(Math.max(0.08, p), 1 + p * 1.2, 1);
    rig.seamLaserMesh.position.x = -0.78 + p * 0.78;

    rig.innerSlitMesh.material.opacity = p * p * 0.55;
    rig.innerSlitMesh.scale.set(0.5 + p * 0.6, 0.35 + p * 0.65, 1);
    rig.risingCardMesh.material.opacity = 0;

    rig.burstMat.uniforms.uIntensity.value = p * 0.42;
    rig.burstMat.uniforms.uExpand.value = 0.15 + p * 0.25;
    rig.shockwave1Mat.uniforms.uOpacity.value = 0;
    rig.shockwave2Mat.uniforms.uOpacity.value = 0;
    rig.bokehMat.uniforms.uOpacity.value = 0.25 + p * 0.45;
    rig.bokehMat.uniforms.uBurst.value = p * 0.25;
    rig.bokehPoints.position.z = 0;
    rig.flashMat.uniforms.uOpacity.value = 0;

    if (this.bloomPass) this.bloomPass.strength = 0.65 + p * 0.5;
    this.camera.fov = 38 - easeInOutCubic(p) * 7.5;
    this.camera.position.set(0, 0.16, 4.35 - p * 0.55);
    this.camera.lookAt(0, 0.08, 0);
    this.camera.updateProjectionMatrix();
  }

  private evalHitStop(t: number): void {
    const rig = this.packRig;
    const p = clamp01((t - ACT1_END_SEC) / (HITSTOP_END_SEC - ACT1_END_SEC));
    const fly = easeOutCubic(p);

    // Top foil strip cleanly rockets up & off-screen
    rig.topStripPivot.position.set(0.14 + fly * 1.45, 0.86 + fly * 1.9, 0.08 + fly * 0.4);
    rig.topStripPivot.rotation.set(-0.32 - fly * 1.4, fly * 0.8, -0.28 - fly * 1.9);
    rig.topStripMat.uniforms.uOpacity.value = Math.max(0, 1 - fly * 1.1);

    rig.bodyMat.uniforms.uCharge.value = 1 + p * 0.9;
    rig.seamLaserMesh.material.opacity = 1 - p;
    rig.innerSlitMesh.material.opacity = 0.75 + p * 0.25;
    rig.innerSlitMesh.scale.set(1.1 + p * 0.5, 1 + p * 0.4, 1);

    rig.burstMat.uniforms.uIntensity.value = 0.65 + p * 0.65;
    rig.flashMat.uniforms.uColor.value.setHex(0xffffff);
    rig.flashMat.uniforms.uOpacity.value = p * 0.65;
    if (this.bloomPass) this.bloomPass.strength = 1.2 + p * 0.45;

    this.camera.fov = 30.5 - p * 2.5;
    this.camera.position.set(0, 0.16, 3.78);
    this.camera.updateProjectionMatrix();
  }

  private evalAct2Burst(t: number, pal: GachaTierPalette): void {
    const rig = this.packRig;
    const p = clamp01((t - HITSTOP_END_SEC) / (ACT2_END_SEC - HITSTOP_END_SEC));
    const impactDecay = Math.exp(-p * 3.8);
    const fakeAge = this.decision.isFakeout && t >= FAKEOUT_SHATTER_SEC ? t - FAKEOUT_SHATTER_SEC : -1;
    const fakeSpike = fakeAge >= 0 ? Math.exp(-fakeAge * 5.2) : 0;

    // Pouch slides gracefully away downward as a luminous card silhouette ascends
    const drop = easeInOutCubic(clamp01(p * 1.55));
    rig.packPivot.visible = p < 0.92;
    rig.packPivot.position.set(0, -0.06 - drop * 2.6, 0.5 - drop * 0.4);
    rig.bodyMat.uniforms.uOpacity.value = Math.max(0, 1 - drop * 1.25);
    rig.topStripMat.uniforms.uOpacity.value = 0;
    rig.seamLaserMesh.material.opacity = 0;

    rig.risingCardMesh.material.color.setHex(pal.secondaryHex);
    rig.risingCardMesh.material.opacity = Math.sin(clamp01(p * 1.2) * Math.PI) * 0.95;
    rig.risingCardMesh.position.set(0, 0.1 + easeOutExpo(p) * 1.45, 0.2 + p * 0.6);
    rig.risingCardMesh.rotation.set(0, p * Math.PI * 1.85, 0);

    rig.innerSlitMesh.material.opacity = impactDecay * 0.95;
    rig.innerSlitMesh.scale.set(1.5 + p * 2.2, 1.4 + p * 0.8, 1);

    // Volumetric God-Rays & dual chromatic shockwaves explode outward
    rig.burstMat.uniforms.uIntensity.value =
      (0.95 + pal.glowIntensity * 0.25) * (0.45 + impactDecay * 0.55 + fakeSpike * 0.8);
    rig.burstMat.uniforms.uExpand.value = 0.35 + easeOutExpo(p) * 0.65;

    rig.shockwave1Mat.uniforms.uProgress.value = easeOutExpo(clamp01(p * 1.35));
    rig.shockwave1Mat.uniforms.uOpacity.value = Math.max(0, (1 - p * 1.25) * 0.95);

    if (fakeAge >= 0) {
      const fp = clamp01(fakeAge / 0.65);
      rig.shockwave2Mat.uniforms.uProgress.value = easeOutExpo(fp);
      rig.shockwave2Mat.uniforms.uOpacity.value = (1 - fp) * 0.95;
    } else {
      const p2 = clamp01((p - 0.14) * 1.35);
      rig.shockwave2Mat.uniforms.uProgress.value = easeOutExpo(p2);
      rig.shockwave2Mat.uniforms.uOpacity.value = p > 0.14 ? Math.max(0, (1 - p2) * 0.68) : 0;
    }

    rig.bokehMat.uniforms.uOpacity.value = 0.92;
    rig.bokehMat.uniforms.uBurst.value = 0.25 + easeOutCubic(p) * 0.95 + fakeSpike * 0.35;
    rig.bokehPoints.position.z = 0;

    // Climax whiteout flash & fake-out shatter flash
    _tmpColor.setHex(pal.secondaryHex).lerp(new THREE.Color(0xffffff), 0.65);
    rig.flashMat.uniforms.uColor.value.copy(_tmpColor);
    rig.flashMat.uniforms.uOpacity.value = clamp01(impactDecay * 0.78 + fakeSpike * 0.88);

    if (this.bloomPass) {
      this.bloomPass.strength = 0.85 + impactDecay * 0.75 + fakeSpike * 0.95;
    }

    const shake = (impactDecay * 0.11 + fakeSpike * 0.18) * (pal.tier === 'C' ? 0.55 : 1.0);
    this.camera.fov = 28 + easeOutCubic(p) * 14;
    this.camera.position.set(
      Math.sin(t * 74) * shake,
      0.16 + Math.cos(t * 62) * shake * 0.75,
      3.78 + easeOutCubic(p) * 0.55
    );
    this.camera.lookAt(0, 0.1, 0);
    this.camera.updateProjectionMatrix();
  }

  private evalAct3And4Biome(t: number, _pal: GachaTierPalette): void {
    const rig = this.packRig;
    const p3 = clamp01((t - ACT2_END_SEC) / (ACT3_END_SEC - ACT2_END_SEC));
    const eased3 = easeInOutCubic(p3);

    rig.packPivot.visible = false;
    rig.shockwave1Mat.uniforms.uOpacity.value = 0;
    rig.shockwave2Mat.uniforms.uOpacity.value = 0;
    rig.flashMat.uniforms.uOpacity.value = Math.max(0, (1 - p3 * 4.2) * 0.35);

    // Fade burst cleanly out as the destination stage photo becomes the full-bleed hero
    rig.burstMat.uniforms.uIntensity.value = Math.max(0, (1 - eased3 * 1.15) * 0.68);
    rig.burstMat.uniforms.uExpand.value = 0.92;
    rig.bokehPoints.position.z = -3.8 * eased3;
    rig.bokehMat.uniforms.uOpacity.value = 0.72 - eased3 * 0.38;
    rig.bokehMat.uniforms.uBurst.value = 1.15;

    if (this.bloomPass) {
      this.bloomPass.strength = 0.82 - eased3 * 0.44;
    }

    if (this.biomeHandle) {
      this.biomeHandle.group.visible = true;
      this.biomeHandle.update(p3, t, this.camera.aspect);
    }

    const camZ = 4.35 - eased3 * 5.25;
    const camY = 0.18 + eased3 * 0.17 + (p3 >= 1 ? Math.sin(t * 0.65) * 0.022 : 0);
    const camX = p3 >= 1 ? Math.sin(t * 0.45) * 0.04 : 0;
    this.camera.fov = 42 - eased3 * 6;
    this.camera.position.set(camX, camY, camZ);
    _tmpCamLook.set(0, 0.12 + eased3 * 0.23, camZ - 4.2);
    this.camera.lookAt(_tmpCamLook);
    this.camera.updateProjectionMatrix();
  }
}
