import type { SnowmanStills } from './snowmanStills.ts';
export type SnowLevel = 0 | 1 | 2 | 3;
export type SnowTheme = 'light' | 'dark';
export type SnowCapKind = 'pill' | 'circle' | 'logo' | 'dock';

export interface SnowCapElement {
  el: HTMLElement;
  kind: SnowCapKind;
}

export interface SnowSceneOptions {
  onFailure: (reason: string) => void;
  canvas: HTMLCanvasElement;
  stage: HTMLElement | null;
  dock: HTMLElement | null;
  getCapElements: () => SnowCapElement[];
  getDockButtons: () => HTMLElement[];
  getGazePoint?: () => { x: number; y: number } | null;
  manButton: HTMLButtonElement | null;
  reducedMotion: boolean;
  theme: SnowTheme;
  level: SnowLevel;
  showFlakes: boolean;
  /** Pictures of the snowman for the 2D renderer; without them it draws none. */
  stills?: SnowmanStills | null;
  onFirstFrame?: () => void;
}

export interface SnowSceneController {
  prepare3d: (three: typeof import('./snowThree.ts'), context: WebGL2RenderingContext, signal: AbortSignal) => Promise<void>;
  swap: () => void;
  fallback: () => void;
  busy: () => boolean;
  start: () => void;
  stop: () => void;
  dispose: () => void;
  measure: () => void;
  setTheme: (theme: SnowTheme) => void;
  setLevel: (level: SnowLevel) => void;
  setManVisible: (visible: boolean) => void;
  setShowFlakes: (show: boolean) => void;
  setReducedMotion: (on: boolean) => void;
  shake: (el: HTMLElement) => void;
  expectHit: (idx: number) => void;
  hitDock: (idx: number, impactX: number, speed: number) => void;
  playIntro: () => void;
  showAdult: () => void;
  info: () => unknown;
  debug: {
    readonly man: Readonly<Record<string, number>>;
    readonly state: unknown;
    readonly caps: readonly unknown[];
    advance: (seconds: number, dt?: number) => void;
  };
}

export function createSnowScene(options: SnowSceneOptions): SnowSceneController | null;

export function capLimits(top: number, contentTop: number, topbar: boolean): {
  peak: number;
  front: number;
  rim: boolean;
};
export function tailDip(offset: number): number;
export function flakeAlpha(
  x: number, y: number, radius: number,
  boxes: readonly Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>[]
): number;

export function footerPlacement(strip: {
  top: number;
  bottom: number;
  right: number;
  lastRight: number;
}): { left: number; bottom: number; width: number; height: number } | null;

export function logoPlacement(
  box: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  outline?: { tops: readonly number[]; bottom: number } | null
): { x: number; y: number; w: number; front: number; offsets: number[] };

export interface GazePoint {
  x: number;
  y: number;
}

export interface DampedState {
  value: number;
  velocity: number;
}

export interface GazePose {
  yaw: number;
  pitch: number;
  eyeX: number;
  eyeY: number;
  glintX: number;
  glintY: number;
}

export interface ProjectedFacePoint {
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
}

export interface LookAroundPose {
  gazeX: number;
  gazeY: number;
  tilt: number;
}

export const GAZE_SCALE_PX: number;
export const GAZE_SMOOTH_TIME: number;
export const LOOK_AROUND_DURATION: number;
export const WAVE_DURATION: number;

export function gazeDirection(
  dx: number,
  dy: number,
  scalePx?: number,
  out?: GazePoint | null
): GazePoint;

export function stepDamped(
  value: number,
  velocity: number,
  target: number,
  smoothTime: number,
  dt: number,
  out?: DampedState | null
): DampedState;

export function gazePose(
  gazeX: number,
  gazeY: number,
  out?: GazePose | null
): GazePose;

export function projectFacePoint(
  x: number,
  y: number,
  radius: number,
  yaw: number,
  pitch: number,
  out?: ProjectedFacePoint | null
): ProjectedFacePoint;

export function lookAroundPose(
  elapsed: number,
  duration?: number,
  out?: LookAroundPose | null
): LookAroundPose;

export function waveEnvelope(elapsed: number, duration?: number): number;

export function nextSeed(seed: number): number;
export function seedUnit(seed: number): number;
