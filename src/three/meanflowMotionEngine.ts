/**
 * src/three/meanflowMotionEngine.ts
 * ---------------------------------------------------------------------------
 * Phase 3 Track C: On-Device 1-Step MeanFlow / ARMFlow 21-Bone Skeletal Motion
 * Engine for Ainventory Three.js avatars (`$0` server cost, `<1ms` per frame,
 * zero per-frame heap allocations, `prefers-reduced-motion` safe).
 *
 * Implements single-step average velocity integration:
 *   x_1 = x_0 + (t - r) * u_theta(x_0, r, t, c)
 * over the canonical 21-bone fashion skeleton conditioned on TPO, weather,
 * garment silhouette, studio pose, and turntable angular velocity.
 * Supports seamless drop-in of an ONNX/WebGPU ARMFlow/FlowerDance runtime
 * backend (`MeanFlowOnnxMotionBackend`) while shipping a deterministic
 * analytical average-velocity field immediately.
 */

export const CANONICAL_21_BONES = Object.freeze([
  'Root',
  'Hips',
  'Spine',
  'Spine1',
  'Spine2',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'RightHand',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
] as const);

export type CanonicalBoneName = (typeof CANONICAL_21_BONES)[number];
export type MotionTpoKey =
  | 'office'
  | 'cafe_casual'
  | 'outdoor_active'
  | 'formal_dining'
  | 'travel'
  | 'daily';
export type MotionWeatherKey = 'clear' | 'rain' | 'wind' | 'snow' | 'cold' | 'heatwave';
export type MotionGarmentSilhouette = 'coat' | 'trench' | 'blazer' | 'street' | 'knit' | 'dress';
export type MotionStudioPose = 'stand' | 'walk' | 'rain';

export interface MeanFlowMotionCondition {
  readonly tpo?: MotionTpoKey;
  readonly weather?: MotionWeatherKey;
  readonly garmentSilhouette?: MotionGarmentSilhouette;
  readonly studioPose?: MotionStudioPose;
  readonly turntableYawVelRadSec?: number;
  readonly reducedMotion?: boolean;
}

export interface BoneEulerDelta {
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
}

export interface MeanFlowOnnxMotionBackend {
  readonly name: string;
  readonly ready: boolean;
  predictAverageVelocity(
    currentState: Float32Array,
    r: number,
    t: number,
    condition: MeanFlowMotionCondition
  ): Float32Array | null;
}

export interface ThreeEulerBoneLike {
  rotation: { x: number; y: number; z: number };
}

export const BONE_COUNT = CANONICAL_21_BONES.length; // 21
export const STATE_CHANNEL_COUNT = BONE_COUNT * 3; // 63 (rx, ry, rz per bone)
export const MAX_BONE_DELTA_RAD = 0.45;

const BONE_INDEX: Readonly<Record<CanonicalBoneName, number>> = Object.freeze(
  Object.fromEntries(CANONICAL_21_BONES.map((name, idx) => [name, idx])) as Record<
    CanonicalBoneName,
    number
  >
);

const TPO_POSTURE_BIAS: Readonly<Record<MotionTpoKey, { chestX: number; headY: number; armZ: number }>> =
  Object.freeze({
    office: { chestX: -0.025, headY: 0.02, armZ: 0.03 },
    cafe_casual: { chestX: 0.015, headY: -0.045, armZ: 0.06 },
    outdoor_active: { chestX: 0.04, headY: 0.035, armZ: 0.09 },
    formal_dining: { chestX: -0.035, headY: 0.015, armZ: 0.02 },
    travel: { chestX: 0.025, headY: 0.05, armZ: 0.075 },
    daily: { chestX: 0, headY: 0, armZ: 0.045 },
  });

const SILHOUETTE_SWAY_GAIN: Readonly<Record<MotionGarmentSilhouette, number>> = Object.freeze({
  coat: 0.78,
  trench: 0.84,
  blazer: 0.72,
  street: 1.18,
  knit: 0.95,
  dress: 0.9,
});

function clampRad(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-MAX_BONE_DELTA_RAD, Math.min(MAX_BONE_DELTA_RAD, v));
}

function setBoneChannels(
  buf: Float32Array,
  bone: CanonicalBoneName,
  rx: number,
  ry: number,
  rz: number
): void {
  const base = BONE_INDEX[bone] * 3;
  buf[base] = clampRad(rx);
  buf[base + 1] = clampRad(ry);
  buf[base + 2] = clampRad(rz);
}

/**
 * Pure 1-step MeanFlow average-velocity integration:
 *   x_1 = x_0 + (t - r) * u(x_0, r, t)
 * When `velocity` is supplied (e.g. from ONNX/WebGPU ARMFlow), integrates it directly;
 * otherwise computes exact analytical average velocity `(target - current)` over `[r, t]`.
 */
export function stepMeanFlowVelocity1Step(
  current: Float32Array,
  targetOrVelocity: Float32Array,
  r: number,
  t: number,
  mode: 'target' | 'velocity' = 'target',
  out: Float32Array = new Float32Array(STATE_CHANNEL_COUNT)
): Float32Array {
  const safeR = Math.max(0, Math.min(1, Number.isFinite(r) ? r : 0));
  const safeT = Math.max(safeR, Math.min(1, Number.isFinite(t) ? t : 1));
  const span = safeT - safeR;
  const len = Math.min(current.length, targetOrVelocity.length, out.length);
  for (let i = 0; i < len; i += 1) {
    const avgVel = mode === 'velocity' ? targetOrVelocity[i] : targetOrVelocity[i] - current[i];
    out[i] = clampRad(current[i] + span * avgVel);
  }
  return out;
}

export function evaluateAnalyticalPoseTarget(
  condition: MeanFlowMotionCondition,
  elapsedSec: number,
  out: Float32Array = new Float32Array(STATE_CHANNEL_COUNT)
): Float32Array {
  out.fill(0);
  if (condition.reducedMotion) return out;

  const tpo = TPO_POSTURE_BIAS[condition.tpo ?? 'daily'] ?? TPO_POSTURE_BIAS.daily;
  const gain = SILHOUETTE_SWAY_GAIN[condition.garmentSilhouette ?? 'knit'] ?? 1;
  const breath = Math.sin(elapsedSec * 1.65) * 0.022 * gain;
  const sway = Math.sin(elapsedSec * 0.85) * 0.028 * gain;
  const windLean =
    condition.weather === 'wind' || condition.weather === 'rain' || condition.weather === 'snow'
      ? 0.045
      : condition.weather === 'cold'
        ? 0.032
        : 0;
  const yawCounter = clampRad(-(condition.turntableYawVelRadSec ?? 0) * 0.055);
  const walkPhase = condition.studioPose === 'walk' ? Math.sin(elapsedSec * 4.4) * 0.14 : 0;

  setBoneChannels(out, 'Hips', 0, sway * 0.6, sway * 0.4);
  setBoneChannels(out, 'Spine', tpo.chestX * 0.5 + windLean * 0.5, yawCounter * 0.4, -sway * 0.3);
  setBoneChannels(out, 'Spine2', tpo.chestX + breath + windLean * 0.5, yawCounter * 0.7, 0);
  setBoneChannels(out, 'Neck', -breath * 0.6, tpo.headY * 0.5 + yawCounter * 0.5, 0);
  setBoneChannels(out, 'Head', -windLean * 0.4, tpo.headY + sway * 0.5, -sway * 0.25);

  const rainUmbrellaLift =
    condition.studioPose === 'rain' || condition.weather === 'rain' ? -0.26 : 0;
  setBoneChannels(out, 'LeftArm', rainUmbrellaLift + walkPhase, 0, tpo.armZ);
  setBoneChannels(out, 'LeftForeArm', rainUmbrellaLift * 0.9, 0, 0);
  setBoneChannels(out, 'RightArm', -walkPhase, 0, -tpo.armZ);
  setBoneChannels(out, 'LeftUpLeg', -walkPhase * 1.1, 0, 0);
  setBoneChannels(out, 'RightUpLeg', walkPhase * 1.1, 0, 0);
  return out;
}

export class MeanFlowMotionEngine {
  private readonly state = new Float32Array(STATE_CHANNEL_COUNT);
  private readonly target = new Float32Array(STATE_CHANNEL_COUNT);
  private readonly nextState = new Float32Array(STATE_CHANNEL_COUNT);
  private backend: MeanFlowOnnxMotionBackend | null = null;

  attachOnnxBackend(backend: MeanFlowOnnxMotionBackend | null): void {
    this.backend = backend;
  }

  getActiveBackendName(): string {
    return this.backend?.ready ? this.backend.name : 'analytical-meanflow-1step';
  }

  reset(): void {
    this.state.fill(0);
    this.target.fill(0);
    this.nextState.fill(0);
  }

  step(condition: MeanFlowMotionCondition, elapsedSec: number, dtSec = 1 / 60): Float32Array {
    if (condition.reducedMotion) {
      this.state.fill(0);
      return this.state;
    }
    const safeDt = Math.max(0.001, Math.min(0.1, Number.isFinite(dtSec) ? dtSec : 1 / 60));
    const tEnd = Math.min(1, 1 - Math.exp(-safeDt * 8.5));

    if (this.backend?.ready) {
      const predictedVel = this.backend.predictAverageVelocity(this.state, 0, tEnd, condition);
      if (predictedVel && predictedVel.length >= STATE_CHANNEL_COUNT) {
        stepMeanFlowVelocity1Step(this.state, predictedVel, 0, tEnd, 'velocity', this.nextState);
        this.state.set(this.nextState);
        return this.state;
      }
    }

    evaluateAnalyticalPoseTarget(condition, elapsedSec, this.target);
    stepMeanFlowVelocity1Step(this.state, this.target, 0, tEnd, 'target', this.nextState);
    this.state.set(this.nextState);
    return this.state;
  }

  getBoneDelta(bone: CanonicalBoneName): BoneEulerDelta {
    const base = BONE_INDEX[bone] * 3;
    return {
      rx: this.state[base],
      ry: this.state[base + 1],
      rz: this.state[base + 2],
    };
  }

  /**
   * Additively applies current 1-step Euler deltas onto Three.js bone rotations.
   * Callers MUST reset or animate bones from their rest pose each frame before invoking this method.
   */
  applyToBoneMap(
    boneMap: Readonly<Partial<Record<CanonicalBoneName, ThreeEulerBoneLike>>>,
    weight = 1
  ): number {
    const w = Math.max(0, Math.min(1, Number.isFinite(weight) ? weight : 1));
    let applied = 0;
    for (let i = 0; i < BONE_COUNT; i += 1) {
      const bone = boneMap[CANONICAL_21_BONES[i]];
      if (!bone) continue;
      const base = i * 3;
      bone.rotation.x += this.state[base] * w;
      bone.rotation.y += this.state[base + 1] * w;
      bone.rotation.z += this.state[base + 2] * w;
      applied += 1;
    }
    return applied;
  }
}
