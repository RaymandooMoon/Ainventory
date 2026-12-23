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
  manButton: HTMLButtonElement | null;
  reducedMotion: boolean;
  theme: SnowTheme;
  level: SnowLevel;
  showFlakes: boolean;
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
  debug: unknown;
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
