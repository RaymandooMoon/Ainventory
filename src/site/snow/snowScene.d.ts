import type * as ThreeNamespace from 'three';

export type SnowLevel = 0 | 1 | 2 | 3;
export type SnowTheme = 'light' | 'dark';
export type SnowCapKind = 'pill' | 'circle' | 'logo' | 'bubble' | 'dock';

export interface SnowCapElement {
  el: HTMLElement;
  kind: SnowCapKind;
}

export interface SnowSceneOptions {
  THREE: typeof ThreeNamespace | null;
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
