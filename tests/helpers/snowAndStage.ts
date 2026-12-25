import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import * as THREE from 'three';
import { createSnowScene, type SnowLevel } from '../../src/site/snow/snowScene.js';
import {
  AinvtryStageDirector,
  DEFAULT_STAGE_INTERACTION_STATE,
  DomDockColliderSync,
  HERO_CAMERA_PRESET,
  HERO_MARBLE_WELL,
  STAGE_CAMERA_PRESETS,
  type ActiveStageId,
  type HeroMarblePhysicsPort,
  type MoodMode,
  type StageContext,
  type StageId,
  type StageInteractionState,
  type StageModule,
  type ThemeMode,
} from '../../src/three/ainvtryStageDirector.ts';

export interface MockRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export const makeEl = (rect: MockRect): HTMLElement =>
  ({ getBoundingClientRect: () => rect }) as unknown as HTMLElement;

export const makeDataTex = (name: string): THREE.DataTexture => {
  const tex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  tex.name = name;
  tex.needsUpdate = true;
  return tex;
};

export function hasForbiddenUrlScheme(value: unknown): boolean {
  if (typeof value === 'string') return /^(?:data|javascript):/i.test(value);
  if (Array.isArray(value)) return value.some(hasForbiddenUrlScheme);
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(hasForbiddenUrlScheme);
  }
  return false;
}

export function raycastCanvasPoint(
  camera: THREE.PerspectiveCamera,
  x: number,
  y: number,
  w = 1440,
  h = 900
): THREE.Vector3 {
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, -((y / h) * 2 - 1)), camera);
  const hit = new THREE.Vector3();
  raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), hit);
  return hit;
}

export function instrumentGL(canvas: HTMLCanvasElement) {
  const completed = new Set<WebGLProgram>();
  const completion = 0x91b1;
  let links = 0;
  let id = 0;
  const gl: WebGL2RenderingContext = new Proxy(
    {
      canvas,
      getContextAttributes: () => ({ alpha: true, antialias: true }),
      getShaderPrecisionFormat: () => ({ precision: 23 }),
      isContextLost: () => false,
      getParameter(key: number) {
        if (key === gl.VERSION) return 'WebGL 2.0';
        if (key === gl.SCISSOR_BOX || key === gl.VIEWPORT) return [0, 0, 390, 800];
        return key === gl.MAX_TEXTURE_SIZE ? 16384 : 16;
      },
      getExtension(name: string) {
        if (name === 'KHR_parallel_shader_compile') return { COMPLETION_STATUS_KHR: completion };
        if (name === 'WEBGL_lose_context') return { loseContext() {} };
        return name === 'EXT_color_buffer_float' ? {} : null;
      },
      linkProgram() {
        links++;
      },
      getProgramParameter(program: WebGLProgram, key: number) {
        if (key === completion) {
          completed.add(program);
          return true;
        }
        assert.ok(completed.has(program), 'blocking query before completion');
        return key === gl.LINK_STATUS;
      },
    } as unknown as WebGL2RenderingContext,
    {
      get(target, key: string) {
        if (key in target) return Reflect.get(target, key);
        if (/^[A-Z_0-9]+$/.test(key)) {
          Reflect.set(target, key, ++id);
          return id;
        }
        return key.startsWith('create') ? () => ({}) : () => {};
      },
    }
  );
  return { gl, count: () => links };
}

const snowCleanups = new WeakMap<TestContext, Array<() => void>>();

export function mountSnowScene(
  t: TestContext,
  opts: { level?: SnowLevel; dpr?: number; dockCaps?: boolean } = {}
) {
  const events = new EventTarget();
  const grad = () => ({ addColorStop() {} });
  const ctx = new Proxy(
    { createLinearGradient: grad, createRadialGradient: grad },
    { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }
  );
  const rect = { left: 170, top: 130, width: 390, height: 800, bottom: 930 };
  const makeNode = () =>
    Object.assign(new EventTarget(), {
      style: {},
      isConnected: true,
      setAttribute() {},
      getBoundingClientRect: () => rect,
      getContext: () => ctx,
    });
  const tray = {
    querySelector: () => ({ querySelectorAll: () => [] }),
    getBoundingClientRect: () => ({ ...rect, right: 560, top: 860, height: 70 }),
  };
  const stage = Object.assign(makeNode(), {
    querySelector: (s: string) => (s === '.site-bottombar-tray' ? tray : null),
  });
  const button = makeNode();
  const dockEls = opts.dockCaps ? Array.from({ length: 4 }, makeNode) : [];
  const doc = { createElement: makeNode, createElementNS: makeNode, hidden: false };
  let frame: FrameRequestCallback | undefined;
  const globals: Record<string, unknown> = {
    window: globalThis,
    self: globalThis,
    document: doc,
    devicePixelRatio: opts.dpr ?? 1,
    innerWidth: 390,
    getComputedStyle: () => ({
      visibility: 'visible',
      opacity: '1',
      paddingLeft: '0',
      paddingRight: '0',
      paddingTop: '0',
      paddingBottom: '0',
      borderTopWidth: '0',
      borderBottomWidth: '0',
    }),
    requestAnimationFrame(cb: FrameRequestCallback) {
      frame = cb;
      return 1;
    },
    cancelAnimationFrame() {
      frame = undefined;
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const list: Array<() => void> = snowCleanups.get(t) ?? [];
  if (!snowCleanups.has(t)) {
    snowCleanups.set(t, list);
    t.after(() => { while (list.length) list.pop()?.(); });
  }
  const saved = Object.entries(globals).map(([key, value]) => {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    return [key, prev] as const;
  });
  list.push(() => saved.forEach(([key, prev]) => {
    if (prev) Object.defineProperty(globalThis, key, prev);
    else Reflect.deleteProperty(globalThis, key);
  }));
  const point = t.mock.fn((): { x: number; y: number } | null => ({ x: 0, y: 0 }));
  const ctrl = createSnowScene({
    canvas: makeNode() as unknown as HTMLCanvasElement,
    stage: stage as unknown as HTMLElement,
    manButton: opts.dockCaps ? null : (button as unknown as HTMLButtonElement),
    dock: opts.dockCaps ? (makeNode() as unknown as HTMLElement) : null,
    getCapElements: () =>
      dockEls.map((el) => ({ el: el as unknown as HTMLElement, kind: 'dock' as const })),
    getDockButtons: () => dockEls as unknown as HTMLElement[],
    getGazePoint: opts.dockCaps ? undefined : point,
    onFailure: assert.fail,
    reducedMotion: false,
    level: opts.level ?? 3,
    theme: 'light',
    showFlakes: true,
  });
  assert.ok(ctrl);
  list.push(() => ctrl.dispose());
  const { man, advance } = ctrl.debug as {
    man: Record<string, number>;
    advance: (sec: number, dt?: number) => void;
  };
  const move = (x: number, y: number) =>
    events.dispatchEvent(
      Object.assign(new Event('pointermove'), {
        pointerType: 'mouse',
        clientX: rect.left + man.x + x,
        clientY: rect.top - man.y - 59.4 + y,
      })
    );
  return {
    ctrl,
    man,
    advance,
    button,
    events,
    stage,
    rect,
    move,
    point,
    doc,
    canvas: makeNode() as unknown as HTMLCanvasElement,
    getFrame: () => frame,
  };
}

export function makeStageCtx(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  marbleMesh: THREE.Object3D,
  overrides: Partial<Omit<StageContext, 'interaction' | 'scene' | 'camera' | 'marbleMesh'>> & {
    interaction?: Partial<StageInteractionState>;
  } = {}
): StageContext {
  const { interaction, ...rest } = overrides;
  return {
    scene,
    camera,
    marbleMesh,
    glassRatio: 0.5,
    mood: 'luxury',
    theme: 'dark',
    viewportAspect: 1440 / 900,
    reducedMotion: false,
    emitUiSync: () => {},
    ...rest,
    interaction: { ...DEFAULT_STAGE_INTERACTION_STATE, ...interaction },
  };
}

export interface MockStageSpies {
  module: StageModule;
  readonly events: string[];
  glassHistory: number[];
  visualHistory: Array<{ mood: MoodMode; theme: ThemeMode }>;
  interactionHistory: Array<Partial<StageInteractionState>>;
  dragCalls: Array<{ dx: number; dy: number }>;
  moveCalls: Array<{ ndcX: number; ndcY: number }>;
  tapCalls: Array<{ ndcX: number; ndcY: number }>;
  updateCount: number;
  disposed: boolean;
  lastCtx: StageContext | null;
}

export function createMockStage(id: ActiveStageId, anchor: THREE.Vector3): MockStageSpies {
  const group = new THREE.Group();
  group.name = `mock-${id}`;
  const spies: MockStageSpies = {
    module: null as unknown as StageModule,
    events: [],
    glassHistory: [],
    visualHistory: [],
    interactionHistory: [],
    dragCalls: [],
    moveCalls: [],
    tapCalls: [],
    updateCount: 0,
    disposed: false,
    lastCtx: null,
  };
  spies.module = {
    id,
    group,
    cameraPreset: STAGE_CAMERA_PRESETS[id],
    getMarbleAnchor: () => anchor.clone(),
    onEnter: (ctx) => {
      spies.lastCtx = ctx;
      spies.events.push('enter');
    },
    onExit: (ctx) => {
      spies.lastCtx = ctx;
      spies.events.push('exit');
    },
    onGlassChange: (ratio) => {
      spies.glassHistory.push(ratio);
      spies.events.push(`glass:${ratio.toFixed(2)}`);
    },
    onVisualModeChange: (mood, theme) => {
      spies.visualHistory.push({ mood, theme });
      spies.events.push(`visual:${mood}:${theme}`);
    },
    onInteractionChange: (patch, ctx) => {
      spies.lastCtx = ctx;
      spies.interactionHistory.push(patch);
    },
    onPointerMove: (ndcX, ndcY, ctx) => {
      spies.lastCtx = ctx;
      spies.moveCalls.push({ ndcX, ndcY });
    },
    onPointerDrag: (dx, dy, ctx) => {
      spies.lastCtx = ctx;
      spies.dragCalls.push({ dx, dy });
    },
    onPointerTap: (ndcX, ndcY, ctx) => {
      spies.lastCtx = ctx;
      spies.tapCalls.push({ ndcX, ndcY });
    },
    update: (_dt, _elapsed, ctx) => {
      spies.lastCtx = ctx;
      spies.updateCount += 1;
    },
    dispose: () => {
      spies.disposed = true;
      spies.events.push('dispose');
    },
  };
  return spies;
}

export function createHeroPhysicsStub(initialPos = HERO_MARBLE_WELL.clone()) {
  const position = initialPos.clone();
  const enabledHistory: boolean[] = [];
  let resetCount = 0;
  const port: HeroMarblePhysicsPort = {
    setPhysicsEnabled: (enabled) => {
      enabledHistory.push(enabled);
    },
    resetToCenterWell: () => {
      resetCount += 1;
      position.copy(HERO_MARBLE_WELL);
    },
    getWorldPosition: (target) => target.copy(position),
    getRadius: () => 0.18,
  };
  return {
    port,
    position,
    enabledHistory,
    getResetCount: () => resetCount,
  };
}

export function createDirectorHarness(
  options: { reducedMotion?: boolean; aspect?: number; realStages?: StageModule[] } = {}
) {
  const aspect = options.aspect ?? 1440 / 900;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, aspect, 0.1, 100);
  camera.position.copy(HERO_CAMERA_PRESET.position);
  camera.lookAt(HERO_CAMERA_PRESET.lookAt);
  camera.updateMatrixWorld();
  const marbleMesh = new THREE.Group();
  marbleMesh.position.copy(HERO_MARBLE_WELL);
  scene.add(marbleMesh);
  const canvasEl = makeEl({ left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 });
  const dockColliders = new DomDockColliderSync(camera, canvasEl, 0);
  const heroPhysics = createHeroPhysicsStub();
  const stageChanges: Array<{ next: StageId; prev: StageId }> = [];
  const dockRipples: ActiveStageId[] = [];
  const uiSyncPatches: Array<Partial<StageInteractionState>> = [];
  const director = new AinvtryStageDirector(
    scene,
    camera,
    marbleMesh,
    heroPhysics.port,
    dockColliders,
    {
      onStageChange: (next, prev) => stageChanges.push({ next, prev }),
      onDockRipple: (stageId) => dockRipples.push(stageId),
      onUiSync: (patch) => uiSyncPatches.push(patch),
    },
    {
      initialAspect: aspect,
      transitionDurationSec: 0.85,
      reducedMotion: options.reducedMotion ?? false,
    }
  );
  const mocks = {
    studio: createMockStage('studio', new THREE.Vector3(-0.6, -1.12, 2.08)),
    architecture: createMockStage('architecture', new THREE.Vector3(0.0, 0.25, 0.45)),
    specs: createMockStage('specs', new THREE.Vector3(-0.8, 0.6, 0.2)),
    about: createMockStage('about', new THREE.Vector3(0.4, -0.35, 1.35)),
  };
  if (options.realStages) {
    for (const stage of options.realStages) director.registerStage(stage);
  } else {
    for (const spy of Object.values(mocks)) director.registerStage(spy.module);
  }
  return {
    scene,
    camera,
    marbleMesh,
    dockColliders,
    heroPhysics,
    director,
    mocks,
    stageChanges,
    dockRipples,
    uiSyncPatches,
  };
}

function addBone(parent: THREE.Object3D, name: string, x: number, y: number, z: number): THREE.Bone {
  const bone = new THREE.Bone();
  bone.name = name;
  bone.position.set(x, y, z);
  parent.add(bone);
  return bone;
}

export function stepRig(
  rig: { root: THREE.Group },
  solver: { update: (o: { dt: number; windWorld?: THREE.Vector3 }) => void },
  frames: number,
  onStep?: (i: number) => void,
  windWorld?: THREE.Vector3
): void {
  for (let i = 0; i < frames; i++) {
    onStep?.(i);
    if (onStep) rig.root.updateMatrixWorld(true);
    solver.update(windWorld ? { dt: 1 / 60, windWorld } : { dt: 1 / 60 });
  }
}

export function stepDirector(
  director: AinvtryStageDirector,
  frames: number,
  dt: number,
  startElapsed = 0
): void {
  for (let i = 0; i < frames; i++) director.update(dt, startElapsed + i * 0.05);
}

export function buildSpringRig() {
  const root = new THREE.Group();
  const turntable = new THREE.Group();
  const armature = new THREE.Group();
  armature.scale.setScalar(0.01);
  root.add(turntable);
  turntable.add(armature);
  const head = addBone(armature, 'Bip01 Head', 0, 152, 0);
  const hair1 = addBone(head, 'Jiggle_Hair_01', 0, 10, -14);
  const hair2 = addBone(hair1, 'Jiggle_Hair_02', 0, -10, -2);
  addBone(hair2, 'Jiggle_Hair_02_Tip', 0, -10, -1);
  const jacketFL = addBone(armature, 'Jiggle_JacketHem_FL', 8, 102, 10);
  addBone(jacketFL, 'Jiggle_JacketHem_FL_Tip', 1, -11, 2);
  const bustL = addBone(armature, 'Jiggle_Bust_L', 7, 128, 3);
  addBone(bustL, 'Jiggle_Bust_L_Tip', 0.5, -1, 8.5);
  const coatF = addBone(turntable, 'Jiggle_CoatHem_F', 0, 1.08, 0.16);
  addBone(coatF, 'Jiggle_CoatHem_F_Tip', 0, -0.48, 0.06);
  root.updateMatrixWorld(true);
  return { root, turntable, hair1, hair2, jacketFL, bustL, coatF };
}
