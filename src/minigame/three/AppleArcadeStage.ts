import * as THREE from 'three';
import {
  MINIGAME_ASSETS,
  getCachedMinigameImageSync,
  loadMinigameImage,
} from '../assets/minigameAssetManifest.ts';
import type { FruitBoxCell, GridSelectionRect } from '../fruitBoxEngine.ts';
import {
  createAppleFleshCapGeometry,
  createAppleHalfGeometry,
  createAppleLeafGeometry,
  createAppleStemGeometry,
  createBurstFlareMaterial,
  createCellSocketGeometry,
  createDigitAtlasTexture,
  createInstancedDigitMaterial,
  createJuiceParticleMaterial,
  createNeonBackdropMaterial,
  createSculptedAppleGeometry,
  createSelectionFieldMaterial,
  createShockwaveRingMaterial,
  createSlashArcMaterial,
} from './appleAssets.ts';

export type SelectionVisualState = 'idle' | 'under' | 'exact' | 'over';

export interface AppleStageBurstEvent {
  readonly clearedCells: readonly FruitBoxCell[];
  readonly centroidCol: number;
  readonly centroidRow: number;
  readonly combo: number;
  readonly goldenCount: number;
  readonly isFever: boolean;
}

export interface AppleStageController {
  syncBoard: (cells: readonly FruitBoxCell[], cols: number, rows: number, animateEntrance?: boolean) => void;
  setSelection: (
    rect: GridSelectionRect | null,
    selectedIds: readonly number[],
    state: SelectionVisualState
  ) => void;
  setHintIds: (ids: readonly number[]) => void;
  triggerBurst: (event: AppleStageBurstEvent) => void;
  setFeverLevel: (level: number) => void;
  setSoftColors: (soft: boolean) => void;
  setHighFx: (highFx: boolean) => void;
  setReducedMotion: (reduced: boolean) => void;
  clientToGrid: (clientX: number, clientY: number) => { col: number; row: number } | null;
  gridToClient: (col: number, row: number) => { x: number; y: number } | null;
  refreshRect?: () => void;
  resize: (width: number, height: number) => void;
  dispose: () => void;
}

export interface CreateAppleArcadeStageOptions {
  readonly canvas: HTMLCanvasElement;
  readonly cols: number;
  readonly rows: number;
  readonly softColors?: boolean;
  readonly highFx?: boolean;
  readonly reducedMotion?: boolean;
  readonly onWebglUnavailable?: (reason: string) => void;
}

interface SlicedHalfAnim {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  vRotX: number;
  vRotY: number;
  vRotZ: number;
  age: number;
  duration: number;
  scale: number;
  isGolden: boolean;
  side: -1 | 1;
}

interface ShockwaveEntry {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  duration: number;
  maxScale: number;
}

interface BurstFlareEntry {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  duration: number;
  maxScale: number;
  spinSpeed: number;
}

interface SlashArcEntry {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  duration: number;
}

const MAX_CELLS = 170;
const MAX_SLICED_HALVES = 64;
const CELL_PITCH = 1.06;
const MAX_PARTICLES = 1800;
const MAX_SHOCKWAVES = 16;
const MAX_FLARES = 10;
const MAX_SLASHES = 8;
const MAX_CHAIN_SEGS = 40;
const CHAIN_SUBSTEPS = 5;
const MAX_CHAIN_VERTS = MAX_CHAIN_SEGS * CHAIN_SUBSTEPS + 1;
const AMBIENT_ORB_COUNT = 72;

function isSoftwareWebGL(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const label = String(
      dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    ).toLowerCase();
    return (
      label.includes('swiftshader') ||
      label.includes('llvmpipe') ||
      label.includes('software') ||
      label.includes('warp')
    );
  } catch {
    return false;
  }
}

export function createAppleArcadeStage(
  options: CreateAppleArcadeStageOptions
): AppleStageController | null {
  const { canvas, onWebglUnavailable } = options;

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'default',
      failIfMajorPerformanceCaveat: false,
      preserveDrawingBuffer: false,
    });
  } catch {
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
        preserveDrawingBuffer: false,
      });
    } catch (err) {
      onWebglUnavailable?.(err instanceof Error ? err.message : 'webgl_init_failed');
      return null;
    }
  }

  const gl = renderer.getContext();
  if (!gl || gl.isContextLost()) {
    renderer.dispose();
    onWebglUnavailable?.('webgl_context_lost_on_init');
    return null;
  }

  const isSoftwareGl = isSoftwareWebGL(renderer);
  const maxDpr = isSoftwareGl ? 1.0 : 1.5;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.24;

  // Background Nano Banana 3 Crystal Arena Scene
  const backdropScene = new THREE.Scene();
  const backdropCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const backdropMat = createNeonBackdropMaterial();
  const backdropQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), backdropMat);
  backdropScene.add(backdropQuad);

  // Main 3D Jewel & Neon Arcade Scene
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.5, 120);
  camera.position.set(0, 0, 22);

  const ambientLight = new THREE.AmbientLight(0xdceaff, 1.08);
  scene.add(ambientLight);

  const keyLight = new THREE.DirectionalLight(0xfff6eb, 2.75);
  keyLight.position.set(6, 10, 18);
  scene.add(keyLight);

  const cyanRimLight = new THREE.PointLight(0x00f5ff, 44, 54, 1.45);
  cyanRimLight.position.set(-13, 6, 9);
  scene.add(cyanRimLight);

  const magentaRimLight = new THREE.PointLight(0xff2a85, 44, 54, 1.45);
  magentaRimLight.position.set(13, -5, 9);
  scene.add(magentaRimLight);

  const goldAccentLight = new THREE.PointLight(0xffd700, 0, 36, 1.5);
  goldAccentLight.position.set(0, 0, 7);
  scene.add(goldAccentLight);

  // =========================================================================
  // Sculpted 3D Neon Glass Arcade Tray Frame (obsidian chrome + glowing rails)
  // =========================================================================
  const boardPlateGeo = new THREE.PlaneGeometry(1, 1);
  const boardPlateMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#070416'),
    transparent: true,
    opacity: 0.3,
  });
  const boardPlateMesh = new THREE.Mesh(boardPlateGeo, boardPlateMat);
  boardPlateMesh.position.set(0, 0, -0.68);
  scene.add(boardPlateMesh);

  const frameRailGeo = new THREE.BoxGeometry(1, 1, 1);
  const frameRailMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#1a1638'),
    specular: new THREE.Color('#9beeff'),
    shininess: 95,
    reflectivity: 0.45,
    combine: THREE.MixOperation,
    emissive: new THREE.Color('#101638'),
    emissiveIntensity: 0.55,
  });
  const frameTopBar = new THREE.Mesh(frameRailGeo, frameRailMat);
  const frameBotBar = new THREE.Mesh(frameRailGeo, frameRailMat);
  const frameLeftBar = new THREE.Mesh(frameRailGeo, frameRailMat);
  const frameRightBar = new THREE.Mesh(frameRailGeo, frameRailMat);
  scene.add(frameTopBar, frameBotBar, frameLeftBar, frameRightBar);

  const neonTubeGeo = new THREE.BoxGeometry(1, 1, 1);
  const neonTubeCyanMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#00f5ff') });
  const neonTubeMagentaMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a85') });
  const neonTubeTop = new THREE.Mesh(neonTubeGeo, neonTubeCyanMat);
  const neonTubeLeft = new THREE.Mesh(neonTubeGeo, neonTubeCyanMat);
  const neonTubeBot = new THREE.Mesh(neonTubeGeo, neonTubeMagentaMat);
  const neonTubeRight = new THREE.Mesh(neonTubeGeo, neonTubeMagentaMat);
  scene.add(neonTubeTop, neonTubeLeft, neonTubeBot, neonTubeRight);

  const cornerGeo = new THREE.OctahedronGeometry(0.38, 0);
  const cornerCyanMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#70f8ff'),
    specular: new THREE.Color('#ffffff'),
    shininess: 160,
    reflectivity: 0.5,
    combine: THREE.MixOperation,
    emissive: new THREE.Color('#00e5ff'),
    emissiveIntensity: 0.95,
  });
  const cornerMagentaMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#ff7ec8'),
    specular: new THREE.Color('#ffffff'),
    shininess: 160,
    reflectivity: 0.5,
    combine: THREE.MixOperation,
    emissive: new THREE.Color('#ff2a85'),
    emissiveIntensity: 0.95,
  });
  const cornerPods = [
    new THREE.Mesh(cornerGeo, cornerCyanMat),
    new THREE.Mesh(cornerGeo, cornerMagentaMat),
    new THREE.Mesh(cornerGeo, cornerCyanMat),
    new THREE.Mesh(cornerGeo, cornerMagentaMat),
  ];
  scene.add(...cornerPods);

  // 170 Instanced Illuminated Octagonal Cell Sockets behind apples (1 draw call)
  const socketGeo = createCellSocketGeometry();
  const socketMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffffff'),
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const socketMesh = new THREE.InstancedMesh(socketGeo, socketMat, MAX_CELLS);
  socketMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  socketMesh.renderOrder = 1;
  scene.add(socketMesh);

  // =========================================================================
  // Instanced Diamond-Cut Crystal Apples + Metallic Stems + Crystal Leaves
  // =========================================================================
  const appleGeo = createSculptedAppleGeometry(isSoftwareGl ? 8 : 10);
  const appleMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#ffffff'),
    specular: new THREE.Color('#ffffff'),
    shininess: 150,
    reflectivity: 0.34,
    combine: THREE.MixOperation,
    emissive: new THREE.Color('#4a0b24'),
    emissiveIntensity: 0.42,
  });
  const appleMesh = new THREE.InstancedMesh(appleGeo, appleMat, MAX_CELLS);
  appleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(appleMesh);

  const stemGeo = createAppleStemGeometry();
  const stemMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#ffffff'),
    specular: new THREE.Color('#fff0b8'),
    shininess: 110,
    reflectivity: 0.45,
    combine: THREE.MixOperation,
    emissive: new THREE.Color('#3b220a'),
    emissiveIntensity: 0.32,
  });
  const stemMesh = new THREE.InstancedMesh(stemGeo, stemMat, MAX_CELLS);
  stemMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(stemMesh);

  const leafGeo = createAppleLeafGeometry();
  const leafMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#ffffff'),
    specular: new THREE.Color('#d4ffea'),
    shininess: 120,
    reflectivity: 0.3,
    combine: THREE.MixOperation,
    emissive: new THREE.Color('#107a42'),
    emissiveIntensity: 0.72,
  });
  const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, MAX_CELLS);
  leafMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(leafMesh);

  // =========================================================================
  // Pooled 3D Sliced Apple Halves + Glowing Creamy Flesh Cut Caps (2 draw calls)
  // =========================================================================
  const halfLeftGeo = createAppleHalfGeometry(-1, 6);
  const halfRightGeo = createAppleHalfGeometry(1, 6);
  const fleshCapGeo = createAppleFleshCapGeometry();
  const halfMat = new THREE.MeshPhongMaterial({
    color: new THREE.Color('#ffffff'),
    specular: new THREE.Color('#ffffff'),
    shininess: 150,
    reflectivity: 0.34,
    combine: THREE.MixOperation,
    emissive: new THREE.Color('#4d0c28'),
    emissiveIntensity: 0.5,
    side: THREE.DoubleSide,
  });
  const fleshMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#fff5dc'),
    side: THREE.DoubleSide,
  });
  const halfLeftMesh = new THREE.InstancedMesh(halfLeftGeo, halfMat, MAX_SLICED_HALVES);
  const halfRightMesh = new THREE.InstancedMesh(halfRightGeo, halfMat, MAX_SLICED_HALVES);
  const fleshCapMesh = new THREE.InstancedMesh(fleshCapGeo, fleshMat, MAX_SLICED_HALVES * 2);
  halfLeftMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  halfRightMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  fleshCapMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  halfLeftMesh.count = 0;
  halfRightMesh.count = 0;
  fleshCapMesh.count = 0;
  scene.add(halfLeftMesh, halfRightMesh, fleshCapMesh);

  const slicedHalves: SlicedHalfAnim[] = Array.from({ length: MAX_SLICED_HALVES * 2 }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    vRotX: 0,
    vRotY: 0,
    vRotZ: 0,
    age: 0,
    duration: 0.56,
    scale: 1,
    isGolden: false,
    side: -1,
  }));
  let slicedCursor = 0;

  // Instanced Crisp High-DPI Numbers (1 draw call)
  const digitAtlas = createDigitAtlasTexture();
  const digitGeo = new THREE.PlaneGeometry(0.66, 0.66);
  const digitValuesAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CELLS), 1);
  const digitStatesAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CELLS), 1);
  const digitAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CELLS), 1);
  digitValuesAttr.setUsage(THREE.DynamicDrawUsage);
  digitStatesAttr.setUsage(THREE.DynamicDrawUsage);
  digitAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  digitGeo.setAttribute('aDigit', digitValuesAttr);
  digitGeo.setAttribute('aState', digitStatesAttr);
  digitGeo.setAttribute('aAlpha', digitAlphaAttr);

  const digitMat = digitAtlas
    ? createInstancedDigitMaterial(digitAtlas)
    : new THREE.MeshBasicMaterial({ visible: false });
  const digitMesh = new THREE.InstancedMesh(digitGeo, digitMat, MAX_CELLS);
  digitMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  digitMesh.renderOrder = 4;
  scene.add(digitMesh);

  // Foreground Animated Laser Energy Selection Cage (in front of apples!)
  const selFieldGeo = new THREE.PlaneGeometry(1, 1);
  const selFieldMat = createSelectionFieldMaterial();
  const selFieldMesh = new THREE.Mesh(selFieldGeo, selFieldMat);
  selFieldMesh.visible = false;
  selFieldMesh.position.z = 1.12;
  selFieldMesh.renderOrder = 7;
  scene.add(selFieldMesh);

  // Live Crackling Electric / Plasma Chain Connecting Selected Apples (2 additive beams)
  const chainCorePos = new Float32Array(MAX_CHAIN_VERTS * 3);
  const chainGlowPos = new Float32Array(MAX_CHAIN_VERTS * 3);
  const chainCoreGeo = new THREE.BufferGeometry();
  const chainGlowGeo = new THREE.BufferGeometry();
  const chainCoreAttr = new THREE.BufferAttribute(chainCorePos, 3);
  const chainGlowAttr = new THREE.BufferAttribute(chainGlowPos, 3);
  chainCoreAttr.setUsage(THREE.DynamicDrawUsage);
  chainGlowAttr.setUsage(THREE.DynamicDrawUsage);
  chainCoreGeo.setAttribute('position', chainCoreAttr);
  chainGlowGeo.setAttribute('position', chainGlowAttr);

  const chainCoreMat = new THREE.LineBasicMaterial({
    color: new THREE.Color('#ffffff'),
    transparent: true,
    opacity: 0.96,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const chainGlowMat = new THREE.LineBasicMaterial({
    color: new THREE.Color('#00f5ff'),
    transparent: true,
    opacity: 0.85,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const chainCoreLine = new THREE.Line(chainCoreGeo, chainCoreMat);
  const chainGlowLine = new THREE.Line(chainGlowGeo, chainGlowMat);
  chainCoreLine.visible = false;
  chainGlowLine.visible = false;
  chainCoreLine.frustumCulled = false;
  chainGlowLine.frustumCulled = false;
  chainCoreLine.renderOrder = 8;
  chainGlowLine.renderOrder = 8;
  scene.add(chainGlowLine, chainCoreLine);

  // Pooled 3D Katana Slash Arcs
  const slashGeo = new THREE.PlaneGeometry(1, 1);
  const slashArcs: SlashArcEntry[] = [];
  for (let i = 0; i < MAX_SLASHES; i += 1) {
    const material = createSlashArcMaterial();
    const mesh = new THREE.Mesh(slashGeo, material);
    mesh.visible = false;
    mesh.renderOrder = 9;
    scene.add(mesh);
    slashArcs.push({ mesh, material, active: false, age: 0, duration: 0.24 });
  }
  let slashCursor = 0;

  // Pooled 3D Chromatic Shockwave Rings
  const ringGeo = new THREE.PlaneGeometry(1, 1);
  const shockwaves: ShockwaveEntry[] = [];
  for (let i = 0; i < MAX_SHOCKWAVES; i += 1) {
    const material = createShockwaveRingMaterial();
    const mesh = new THREE.Mesh(ringGeo, material);
    mesh.visible = false;
    mesh.renderOrder = 8;
    scene.add(mesh);
    shockwaves.push({ mesh, material, active: false, age: 0, duration: 0.65, maxScale: 4.5 });
  }
  let shockwaveCursor = 0;

  // Pooled 3D Supernova Burst Flares
  const flareGeo = new THREE.PlaneGeometry(1, 1);
  const flares: BurstFlareEntry[] = [];
  for (let i = 0; i < MAX_FLARES; i += 1) {
    const material = createBurstFlareMaterial();
    const mesh = new THREE.Mesh(flareGeo, material);
    mesh.visible = false;
    mesh.renderOrder = 9;
    scene.add(mesh);
    flares.push({ mesh, material, active: false, age: 0, duration: 0.3, maxScale: 4.2, spinSpeed: 4.5 });
  }
  let flareCursor = 0;

  // Pooled 3D Dual-Shape Juice Droplets & 4-Point Arcade Starbursts
  const pPos = new Float32Array(MAX_PARTICLES * 3);
  const pVel = new Float32Array(MAX_PARTICLES * 3);
  const pCol = new Float32Array(MAX_PARTICLES * 3);
  const pSize = new Float32Array(MAX_PARTICLES);
  const pAlpha = new Float32Array(MAX_PARTICLES);
  const pShape = new Float32Array(MAX_PARTICLES);
  const pAge = new Float32Array(MAX_PARTICLES);
  const pLife = new Float32Array(MAX_PARTICLES);

  const particleGeo = new THREE.BufferGeometry();
  const pPosAttr = new THREE.BufferAttribute(pPos, 3);
  const pColAttr = new THREE.BufferAttribute(pCol, 3);
  const pSizeAttr = new THREE.BufferAttribute(pSize, 1);
  const pAlphaAttr = new THREE.BufferAttribute(pAlpha, 1);
  const pShapeAttr = new THREE.BufferAttribute(pShape, 1);
  pPosAttr.setUsage(THREE.DynamicDrawUsage);
  pColAttr.setUsage(THREE.DynamicDrawUsage);
  pSizeAttr.setUsage(THREE.DynamicDrawUsage);
  pAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  pShapeAttr.setUsage(THREE.DynamicDrawUsage);
  particleGeo.setAttribute('position', pPosAttr);
  particleGeo.setAttribute('aColor', pColAttr);
  particleGeo.setAttribute('aSize', pSizeAttr);
  particleGeo.setAttribute('aAlpha', pAlphaAttr);
  particleGeo.setAttribute('aShape', pShapeAttr);

  const particleMat = createJuiceParticleMaterial();
  const particlePoints = new THREE.Points(particleGeo, particleMat);
  particlePoints.frustumCulled = false;
  particlePoints.renderOrder = 10;
  scene.add(particlePoints);
  let particleCursor = 0;

  // Ambient Floating Crystal Dust Orbs & Sparkles
  const orbPos = new Float32Array(AMBIENT_ORB_COUNT * 3);
  const orbCol = new Float32Array(AMBIENT_ORB_COUNT * 3);
  const orbSize = new Float32Array(AMBIENT_ORB_COUNT);
  const orbAlpha = new Float32Array(AMBIENT_ORB_COUNT);
  const orbShape = new Float32Array(AMBIENT_ORB_COUNT);
  const orbSeed = new Float32Array(AMBIENT_ORB_COUNT);
  const orbPalette = [
    new THREE.Color('#00f5ff'),
    new THREE.Color('#ff2a85'),
    new THREE.Color('#ffd700'),
    new THREE.Color('#9d6bff'),
    new THREE.Color('#39ff14'),
  ];
  for (let i = 0; i < AMBIENT_ORB_COUNT; i += 1) {
    orbPos[i * 3] = (Math.random() - 0.5) * 34;
    orbPos[i * 3 + 1] = (Math.random() - 0.5) * 22;
    orbPos[i * 3 + 2] = -2.0 - Math.random() * 7;
    const c = orbPalette[i % orbPalette.length];
    orbCol[i * 3] = c.r;
    orbCol[i * 3 + 1] = c.g;
    orbCol[i * 3 + 2] = c.b;
    orbSize[i] = 0.28 + Math.random() * 0.72;
    orbAlpha[i] = 0.26 + Math.random() * 0.42;
    orbShape[i] = i % 2 === 0 ? 1.0 : 0.0;
    orbSeed[i] = Math.random() * Math.PI * 2;
  }
  const orbGeo = new THREE.BufferGeometry();
  const orbPosAttr = new THREE.BufferAttribute(orbPos, 3);
  orbGeo.setAttribute('position', orbPosAttr);
  orbGeo.setAttribute('aColor', new THREE.BufferAttribute(orbCol, 3));
  orbGeo.setAttribute('aSize', new THREE.BufferAttribute(orbSize, 1));
  orbGeo.setAttribute('aAlpha', new THREE.BufferAttribute(orbAlpha, 1));
  orbGeo.setAttribute('aShape', new THREE.BufferAttribute(orbShape, 1));
  const orbMat = createJuiceParticleMaterial();
  const orbPoints = new THREE.Points(orbGeo, orbMat);
  orbPoints.frustumCulled = false;
  scene.add(orbPoints);

  // Runtime mutable state
  let boardCols = options.cols;
  let boardRows = options.rows;
  let cells: readonly FruitBoxCell[] = [];
  const selectedMask = new Uint8Array(MAX_CELLS);
  const prevSelectedMask = new Uint8Array(MAX_CELLS);
  let orderedSelectedIds: number[] = [];
  const hintMask = new Uint8Array(MAX_CELLS);
  let cellsDirty = true;
  const cellHiddenFlags = new Uint8Array(MAX_CELLS);
  const rippleImpulse = new Float32Array(MAX_CELLS);
  let activeParticleCount = 0;
  let selectionRect: GridSelectionRect | null = null;
  let selectionState: SelectionVisualState = 'idle';
  let softColors = Boolean(options.softColors);
  let highFx = options.highFx ?? !isSoftwareGl;
  let reducedMotion = Boolean(options.reducedMotion);
  let targetFever = 0;
  let smoothFever = 0;
  let smoothSoft = softColors ? 1 : 0;

  let viewportW = Math.max(2, canvas.clientWidth || window.innerWidth || 1280);
  let viewportH = Math.max(2, canvas.clientHeight || window.innerHeight || 720);
  let cachedRect: DOMRect | null = null;
  let baseCameraZ = 22;
  let worldHalfH = 7;
  let worldHalfW = 12;
  let cameraShake = 0;
  let cameraFovPunch = 0;
  let hitstopTimer = 0;
  let entranceTime = 0;

  // Nano Banana 3 Textures (Albedo + Neon Studio EnvMap + Crystal Arena Backdrop)
  let appleSkinTex: THREE.Texture | null = null;
  let neonEnvTex: THREE.Texture | null = null;
  let backdropArtTex: THREE.Texture | null = null;
  let hasBackdropArt = false;
  let backdropTexBlend = 0;
  let disposed = false;

  const applySkinTexture = (img: HTMLImageElement): void => {
    if (disposed) return;
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    tex.needsUpdate = true;
    appleSkinTex = tex;
    appleMat.map = tex;
    appleMat.needsUpdate = true;
    halfMat.map = tex;
    halfMat.needsUpdate = true;
  };

  const applyNeonEnvMap = (img: HTMLImageElement): void => {
    if (disposed) return;
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.needsUpdate = true;
    neonEnvTex = tex;
    appleMat.envMap = tex;
    appleMat.needsUpdate = true;
    halfMat.envMap = tex;
    halfMat.needsUpdate = true;
    stemMat.envMap = tex;
    stemMat.needsUpdate = true;
    leafMat.envMap = tex;
    leafMat.needsUpdate = true;
    frameRailMat.envMap = tex;
    frameRailMat.needsUpdate = true;
    cornerCyanMat.envMap = tex;
    cornerCyanMat.needsUpdate = true;
    cornerMagentaMat.envMap = tex;
    cornerMagentaMat.needsUpdate = true;
  };

  const applyBackdropTexture = (img: HTMLImageElement, immediate: boolean): void => {
    if (disposed) return;
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    const prev = backdropMat.uniforms.uBackdropTex.value as THREE.Texture | null;
    if (prev && prev !== tex) {
      prev.dispose();
    }
    backdropArtTex = tex;
    backdropMat.uniforms.uBackdropTex.value = tex;
    hasBackdropArt = true;
    if (immediate) {
      backdropTexBlend = 1.0;
      backdropMat.uniforms.uTexBlend.value = 1.0;
    }
  };

  const cachedSkin = getCachedMinigameImageSync(MINIGAME_ASSETS.appleSkinAlbedo);
  if (cachedSkin) {
    applySkinTexture(cachedSkin);
  } else {
    void loadMinigameImage(MINIGAME_ASSETS.appleSkinAlbedo).then((img) => {
      if (img) applySkinTexture(img);
    });
  }

  const cachedEnv = getCachedMinigameImageSync(MINIGAME_ASSETS.neonStudioEnv);
  if (cachedEnv) {
    applyNeonEnvMap(cachedEnv);
  } else {
    void loadMinigameImage(MINIGAME_ASSETS.neonStudioEnv).then((img) => {
      if (img) applyNeonEnvMap(img);
    });
  }

  const cachedBackdrop = getCachedMinigameImageSync(MINIGAME_ASSETS.neonArcadeBg);
  if (cachedBackdrop) {
    applyBackdropTexture(cachedBackdrop, true);
  } else {
    void loadMinigameImage(MINIGAME_ASSETS.neonArcadeBg).then((img) => {
      if (img) applyBackdropTexture(img, false);
    });
  }

  const hoverSpring = new Float32Array(MAX_CELLS);
  const dummyObj = new THREE.Object3D();
  const digitObj = new THREE.Object3D();
  const scratchColor = new THREE.Color();
  const scratchLeafColor = new THREE.Color();
  const scratchStemColor = new THREE.Color();
  const scratchSocketColor = new THREE.Color();
  const projVec = new THREE.Vector3();

  const COL_RUBY = new THREE.Color('#ff1d52');
  const COL_RUBY_ALT = new THREE.Color('#ff3878');
  const COL_SOFT_APPLE = new THREE.Color('#e08a8c');
  const COL_GOLDEN = new THREE.Color('#ffd029');
  const COL_SELECTED_CYAN = new THREE.Color('#00f0ff');
  const COL_EXACT_EMERALD = new THREE.Color('#28ff80');
  const COL_OVER_PINK = new THREE.Color('#ff1476');
  const COL_HINT_CYAN = new THREE.Color('#5ef8ff');
  const COL_LEAF_NEON = new THREE.Color('#18ff96');
  const COL_LEAF_GOLD = new THREE.Color('#fff199');
  const COL_LEAF_SOFT = new THREE.Color('#74b58b');
  const COL_STEM_CHROME = new THREE.Color('#d2a266');
  const COL_STEM_GOLD = new THREE.Color('#fff08a');
  const COL_SOCKET_IDLE = new THREE.Color('#3e88ff');
  const COL_SOCKET_EMPTY = new THREE.Color('#6a48ff');

  const gridToWorld = (colCenter: number, rowCenter: number): { x: number; y: number } => {
    const x = (colCenter - boardCols * 0.5) * CELL_PITCH;
    const y = (boardRows * 0.5 - rowCenter) * CELL_PITCH;
    return { x, y };
  };

  const updateBoardFrameAndCamera = (): void => {
    const boardW = boardCols * CELL_PITCH;
    const boardH = boardRows * CELL_PITCH;
    const outerW = boardW + 1.05;
    const outerH = boardH + 1.05;
    const railThick = 0.28;
    const railDepth = 0.42;
    const tubeThick = 0.065;
    const railZ = -0.46;
    const tubeZ = -0.22;

    boardPlateMesh.scale.set(outerW, outerH, 1);

    frameTopBar.scale.set(outerW + railThick * 2, railThick, railDepth);
    frameTopBar.position.set(0, outerH * 0.5 + railThick * 0.5, railZ);
    frameBotBar.scale.set(outerW + railThick * 2, railThick, railDepth);
    frameBotBar.position.set(0, -(outerH * 0.5 + railThick * 0.5), railZ);
    frameLeftBar.scale.set(railThick, outerH, railDepth);
    frameLeftBar.position.set(-(outerW * 0.5 + railThick * 0.5), 0, railZ);
    frameRightBar.scale.set(railThick, outerH, railDepth);
    frameRightBar.position.set(outerW * 0.5 + railThick * 0.5, 0, railZ);

    neonTubeTop.scale.set(outerW + 0.14, tubeThick, tubeThick);
    neonTubeTop.position.set(0, outerH * 0.5 + 0.03, tubeZ);
    neonTubeBot.scale.set(outerW + 0.14, tubeThick, tubeThick);
    neonTubeBot.position.set(0, -(outerH * 0.5 + 0.03), tubeZ);
    neonTubeLeft.scale.set(tubeThick, outerH + 0.14, tubeThick);
    neonTubeLeft.position.set(-(outerW * 0.5 + 0.03), 0, tubeZ);
    neonTubeRight.scale.set(tubeThick, outerH + 0.14, tubeThick);
    neonTubeRight.position.set(outerW * 0.5 + 0.03, 0, tubeZ);

    const cx = outerW * 0.5 + railThick * 0.55;
    const cy = outerH * 0.5 + railThick * 0.55;
    cornerPods[0].position.set(-cx, cy, -0.18);
    cornerPods[1].position.set(cx, cy, -0.18);
    cornerPods[2].position.set(-cx, -cy, -0.18);
    cornerPods[3].position.set(cx, -cy, -0.18);

    cellsDirty = true;
    cellHiddenFlags.fill(0);
    // Position all 170 cell sockets once per layout change
    const halfCols = boardCols * 0.5;
    const halfRows = boardRows * 0.5;
    const total = Math.min(MAX_CELLS, boardCols * boardRows);
    socketMesh.count = total;
    for (let i = 0; i < total; i += 1) {
      const col = i % boardCols;
      const row = Math.floor(i / boardCols);
      const sx = (col + 0.5 - halfCols) * CELL_PITCH;
      const sy = (halfRows - (row + 0.5)) * CELL_PITCH;
      dummyObj.position.set(sx, sy, -0.6);
      dummyObj.rotation.set(0, 0, 0);
      dummyObj.scale.set(1, 1, 1);
      dummyObj.updateMatrix();
      socketMesh.setMatrixAt(i, dummyObj.matrix);
      socketMesh.setColorAt(i, COL_SOCKET_IDLE);
    }
    socketMesh.instanceMatrix.needsUpdate = true;
    if (socketMesh.instanceColor) socketMesh.instanceColor.needsUpdate = true;

    const aspect = Math.max(0.4, viewportW / Math.max(1, viewportH));
    camera.aspect = aspect;
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const tanHalfFov = Math.tan(fovRad * 0.5);

    // Slightly wider framing on desktop so the Nano Banana 3 crystal pillars & neon floor shine around the frame
    const padX = aspect < 0.85 ? 1.1 : 1.24;
    const padY = aspect < 0.85 ? 1.1 : 1.21;
    const distY = (outerH * 0.5 * padY) / tanHalfFov;
    const distX = (outerW * 0.5 * padX) / (tanHalfFov * aspect);

    baseCameraZ = Math.max(distX, distY) + 1.4;
    worldHalfH = tanHalfFov * baseCameraZ;
    worldHalfW = worldHalfH * aspect;
    camera.position.set(0, 0, baseCameraZ);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    backdropMat.uniforms.uAspect.value = aspect;
  };

  const PARTICLE_PALETTE_GOLDEN = [
    new THREE.Color('#ffe066'),
    new THREE.Color('#ffaa00'),
    new THREE.Color('#ffffff'),
    new THREE.Color('#ff55cc'),
  ];
  const PARTICLE_PALETTE_FEVER = [
    new THREE.Color('#00f5ff'),
    new THREE.Color('#ff2a85'),
    new THREE.Color('#39ff14'),
    new THREE.Color('#ffd700'),
  ];
  const PARTICLE_PALETTE_CLASSIC = [
    new THREE.Color('#ff285b'),
    new THREE.Color('#ff8c3a'),
    new THREE.Color('#39ff14'),
    new THREE.Color('#00f5ff'),
  ];

  const spawnBurstParticles = (
    wx: number,
    wy: number,
    count: number,
    isGolden: boolean,
    isFever: boolean
  ): void => {
    const scaledCount = highFx ? count : Math.max(10, Math.round(count * 0.45));
    const palette = isGolden
      ? PARTICLE_PALETTE_GOLDEN
      : isFever
        ? PARTICLE_PALETTE_FEVER
        : PARTICLE_PALETTE_CLASSIC;
    const starChance = isGolden ? 0.55 : isFever ? 0.48 : 0.38;

    for (let i = 0; i < scaledCount; i += 1) {
      const idx = particleCursor;
      particleCursor = (particleCursor + 1) % MAX_PARTICLES;
      if (pAlpha[idx] <= 0.001) {
        activeParticleCount += 1;
      }

      const angle = Math.random() * Math.PI * 2;
      const speed = 3.2 + Math.random() * (isGolden ? 9.4 : 6.8);
      pPos[idx * 3] = wx + (Math.random() - 0.5) * 0.36;
      pPos[idx * 3 + 1] = wy + (Math.random() - 0.5) * 0.36;
      pPos[idx * 3 + 2] = 0.48 + Math.random() * 0.45;

      pVel[idx * 3] = Math.cos(angle) * speed;
      pVel[idx * 3 + 1] = Math.sin(angle) * speed + 2.3;
      pVel[idx * 3 + 2] = 1.8 + Math.random() * 5.0;

      const c = palette[i % palette.length];
      pCol[idx * 3] = c.r;
      pCol[idx * 3 + 1] = c.g;
      pCol[idx * 3 + 2] = c.b;

      const isStar = Math.random() < starChance;
      pShape[idx] = isStar ? 1.0 : 0.0;
      pSize[idx] = (isStar ? 0.62 : isGolden ? 0.56 : 0.42) + Math.random() * 0.56;
      pAge[idx] = 0;
      pLife[idx] = 0.5 + Math.random() * 0.48;
      pAlpha[idx] = 1.0;
    }
    pColAttr.needsUpdate = true;
    pSizeAttr.needsUpdate = true;
    pShapeAttr.needsUpdate = true;
  };

  const spawnSelectSparks = (wx: number, wy: number, isExact: boolean): void => {
    if (reducedMotion || !highFx) return;
    const count = isExact ? 7 : 4;
    const colA = isExact ? COL_EXACT_EMERALD : COL_SELECTED_CYAN;
    const colB = isExact ? COL_GOLDEN : COL_HINT_CYAN;
    for (let i = 0; i < count; i += 1) {
      const idx = particleCursor;
      particleCursor = (particleCursor + 1) % MAX_PARTICLES;
      if (pAlpha[idx] <= 0.001) {
        activeParticleCount += 1;
      }
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.8 + Math.random() * 2.8;
      pPos[idx * 3] = wx + Math.cos(ang) * 0.24;
      pPos[idx * 3 + 1] = wy + Math.sin(ang) * 0.24;
      pPos[idx * 3 + 2] = 1.05;
      pVel[idx * 3] = Math.cos(ang) * spd;
      pVel[idx * 3 + 1] = Math.sin(ang) * spd + 1.2;
      pVel[idx * 3 + 2] = 0.8 + Math.random() * 1.4;

      const c = i % 2 === 0 ? colA : colB;
      pCol[idx * 3] = c.r;
      pCol[idx * 3 + 1] = c.g;
      pCol[idx * 3 + 2] = c.b;
      pShape[idx] = 1.0;
      pSize[idx] = 0.38 + Math.random() * 0.28;
      pAge[idx] = 0;
      pLife[idx] = 0.26 + Math.random() * 0.16;
      pAlpha[idx] = 0.96;
    }
    pColAttr.needsUpdate = true;
    pSizeAttr.needsUpdate = true;
    pShapeAttr.needsUpdate = true;
  };

  const spawnSlicedPair = (wx: number, wy: number, isGolden: boolean): void => {
    for (const side of [-1, 1] as const) {
      const idx = slicedCursor;
      slicedCursor = (slicedCursor + 1) % slicedHalves.length;
      const h = slicedHalves[idx];
      h.active = true;
      h.side = side;
      h.isGolden = isGolden;
      h.x = wx + side * 0.1;
      h.y = wy;
      h.z = 0.65;
      h.vx = side * (3.6 + Math.random() * 2.6);
      h.vy = 3.8 + Math.random() * 3.0;
      h.vz = 3.2 + Math.random() * 3.2;
      h.rotX = (Math.random() - 0.5) * 0.4;
      h.rotY = side * 0.35;
      h.rotZ = side * 0.22;
      h.vRotX = (Math.random() - 0.5) * 9;
      h.vRotY = side * (5 + Math.random() * 6);
      h.vRotZ = -side * (8 + Math.random() * 7);
      h.age = 0;
      h.duration = 0.54 + Math.random() * 0.16;
      h.scale = 1.12;
    }
  };

  const spawnSlashArc = (
    wx: number,
    wy: number,
    angle: number,
    length: number,
    colorHex: string
  ): void => {
    if (reducedMotion) return;
    const sl = slashArcs[slashCursor];
    slashCursor = (slashCursor + 1) % MAX_SLASHES;
    sl.active = true;
    sl.age = 0;
    sl.duration = 0.26;
    sl.mesh.position.set(wx, wy, 1.24);
    sl.mesh.rotation.set(0, 0, angle);
    sl.mesh.scale.set(Math.max(3.6, length), 1.65, 1);
    sl.material.uniforms.uColor.value.set(colorHex);
    sl.material.uniforms.uProgress.value = 0;
    sl.material.uniforms.uAlpha.value = 1.0;
    sl.mesh.visible = true;
  };

  const spawnShockwave = (
    wx: number,
    wy: number,
    colorHex: string,
    maxScale: number,
    duration = 0.62
  ): void => {
    const sw = shockwaves[shockwaveCursor];
    shockwaveCursor = (shockwaveCursor + 1) % MAX_SHOCKWAVES;
    sw.active = true;
    sw.age = 0;
    sw.duration = duration;
    sw.maxScale = maxScale;
    sw.mesh.position.set(wx, wy, 1.08);
    sw.mesh.scale.set(0.45, 0.45, 1);
    sw.material.uniforms.uColor.value.set(colorHex);
    sw.material.uniforms.uAlpha.value = 0.98;
    sw.mesh.visible = true;
  };

  const spawnBurstFlare = (
    wx: number,
    wy: number,
    colorHex: string,
    maxScale: number,
    duration = 0.3,
    spinSpeed = 5.4
  ): void => {
    if (reducedMotion) return;
    const fl = flares[flareCursor];
    flareCursor = (flareCursor + 1) % MAX_FLARES;
    fl.active = true;
    fl.age = 0;
    fl.duration = duration;
    fl.maxScale = maxScale;
    fl.spinSpeed = spinSpeed;
    fl.mesh.position.set(wx, wy, 1.18);
    fl.mesh.scale.set(0.55, 0.55, 1);
    fl.material.uniforms.uColor.value.set(colorHex);
    fl.material.uniforms.uAlpha.value = 1.0;
    fl.material.uniforms.uSpin.value = Math.random() * Math.PI;
    fl.mesh.visible = true;
  };

  const updateSelectionMeshAndChain = (t: number): void => {
    if (!selectionRect) {
      selFieldMesh.visible = false;
      chainCoreLine.visible = false;
      chainGlowLine.visible = false;
      return;
    }
    const minC = Math.min(selectionRect.x1, selectionRect.x2);
    const maxC = Math.max(selectionRect.x1, selectionRect.x2);
    const minR = Math.min(selectionRect.y1, selectionRect.y2);
    const maxR = Math.max(selectionRect.y1, selectionRect.y2);

    const w = Math.max(0.18, (maxC - minC) * CELL_PITCH);
    const h = Math.max(0.18, (maxR - minR) * CELL_PITCH);
    const center = gridToWorld((minC + maxC) * 0.5, (minR + maxR) * 0.5);

    selFieldMesh.visible = true;
    selFieldMesh.position.set(center.x, center.y, 1.12);
    selFieldMesh.scale.set(w, h, 1);
    selFieldMat.uniforms.uTime.value = t;
    selFieldMat.uniforms.uSize.value.set(w, h);
    selFieldMat.uniforms.uState.value =
      selectionState === 'exact' ? 1 : selectionState === 'over' ? 2 : 0;

    // Live crackling electric / plasma laser chain linking every selected apple!
    const selCount = Math.min(orderedSelectedIds.length, MAX_CHAIN_SEGS + 1);
    if (selCount >= 2) {
      const jitterAmp = reducedMotion
        ? 0
        : selectionState === 'exact'
          ? 0.22
          : selectionState === 'over'
            ? 0.17
            : 0.11;
      let vIdx = 0;
      for (let s = 0; s < selCount - 1; s += 1) {
        const cA = cells[orderedSelectedIds[s]];
        const cB = cells[orderedSelectedIds[s + 1]];
        if (!cA || !cB || cA.cleared || cB.cleared) continue;
        const pA = gridToWorld(cA.col + 0.5, cA.row + 0.5);
        const pB = gridToWorld(cB.col + 0.5, cB.row + 0.5);
        const dx = pB.x - pA.x;
        const dy = pB.y - pA.y;
        const dist = Math.max(0.01, Math.hypot(dx, dy));
        const nx = -dy / dist;
        const ny = dx / dist;

        for (let k = 0; k < CHAIN_SUBSTEPS; k += 1) {
          const frac = k / CHAIN_SUBSTEPS;
          const midWeight = Math.sin(frac * Math.PI);
          const jitter =
            k === 0
              ? 0
              : Math.sin(t * 48.0 + s * 7.3 + k * 4.1) *
                Math.cos(t * 31.0 - k * 2.7) *
                jitterAmp *
                midWeight;
          const jitter2 =
            k === 0
              ? 0
              : Math.cos(t * 54.0 - s * 5.9 + k * 3.3) * jitterAmp * 1.45 * midWeight;

          const bx = pA.x + dx * frac;
          const by = pA.y + dy * frac;
          chainCorePos[vIdx * 3] = bx + nx * jitter;
          chainCorePos[vIdx * 3 + 1] = by + ny * jitter;
          chainCorePos[vIdx * 3 + 2] = 1.18;

          chainGlowPos[vIdx * 3] = bx + nx * jitter2;
          chainGlowPos[vIdx * 3 + 1] = by + ny * jitter2;
          chainGlowPos[vIdx * 3 + 2] = 1.16;
          vIdx += 1;
        }
      }

      const lastCell = cells[orderedSelectedIds[selCount - 1]];
      if (lastCell && !lastCell.cleared && vIdx < MAX_CHAIN_VERTS) {
        const pLast = gridToWorld(lastCell.col + 0.5, lastCell.row + 0.5);
        chainCorePos[vIdx * 3] = pLast.x;
        chainCorePos[vIdx * 3 + 1] = pLast.y;
        chainCorePos[vIdx * 3 + 2] = 1.18;
        chainGlowPos[vIdx * 3] = pLast.x;
        chainGlowPos[vIdx * 3 + 1] = pLast.y;
        chainGlowPos[vIdx * 3 + 2] = 1.16;
        vIdx += 1;
      }

      if (vIdx >= 2) {
        chainCoreGeo.setDrawRange(0, vIdx);
        chainGlowGeo.setDrawRange(0, vIdx);
        chainCoreAttr.needsUpdate = true;
        chainGlowAttr.needsUpdate = true;
        chainGlowMat.color.copy(
          selectionState === 'exact'
            ? COL_EXACT_EMERALD
            : selectionState === 'over'
              ? COL_OVER_PINK
              : COL_SELECTED_CYAN
        );
        chainCoreMat.color.set(selectionState === 'exact' ? '#fff7a8' : '#ffffff');
        chainCoreLine.visible = true;
        chainGlowLine.visible = true;
      } else {
        chainCoreLine.visible = false;
        chainGlowLine.visible = false;
      }
    } else {
      chainCoreLine.visible = false;
      chainGlowLine.visible = false;
    }
  };

  let isContextLost = false;
  let rafId = 0;
  let lastFrameTime = performance.now();
  let elapsed = 0;

  const onContextLost = (ev: Event): void => {
    ev.preventDefault();
    isContextLost = true;
    onWebglUnavailable?.('webgl_context_lost');
  };
  const onContextRestored = (): void => {
    isContextLost = false;
    updateBoardFrameAndCamera();
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    viewportW = Math.max(2, Math.floor(width));
    viewportH = Math.max(2, Math.floor(height));
    const dpr = Math.min(window.devicePixelRatio || 1, highFx ? maxDpr : 1.0);
    renderer.setPixelRatio(dpr);
    renderer.setSize(viewportW, viewportH, false);
    cachedRect = canvas.getBoundingClientRect();
    updateBoardFrameAndCamera();
  };

  const renderLoop = (now: number): void => {
    if (disposed) return;
    rafId = window.requestAnimationFrame(renderLoop);
    if (isContextLost || document.hidden) {
      lastFrameTime = now;
      return;
    }

    const rawDt = (now - lastFrameTime) * 0.001;
    lastFrameTime = now;
    const clampedDt = Math.min(0.05, Math.max(0.001, rawDt));

    // Crisp arcade hitstop micro-slowmo right at juicy combo / golden slice impact
    let timeScale = 1.0;
    if (hitstopTimer > 0 && !reducedMotion) {
      hitstopTimer = Math.max(0, hitstopTimer - clampedDt);
      timeScale = hitstopTimer > 0.04 ? 0.24 : 0.6;
    }
    const dt = clampedDt * timeScale;
    elapsed += dt;
    entranceTime += clampedDt;

    smoothFever += (targetFever - smoothFever) * Math.min(1, clampedDt * 4.5);
    const softTarget = softColors ? 1 : 0;
    if (smoothSoft !== softTarget) {
      smoothSoft += (softTarget - smoothSoft) * Math.min(1, clampedDt * 6.0);
      if (Math.abs(softTarget - smoothSoft) < 0.001) smoothSoft = softTarget;
      cellsDirty = true;
    }
    if (hasBackdropArt && backdropTexBlend < 1) {
      backdropTexBlend = Math.min(1, backdropTexBlend + clampedDt * 3.8);
      backdropMat.uniforms.uTexBlend.value = backdropTexBlend;
    }
    backdropMat.uniforms.uTime.value = reducedMotion ? elapsed * 0.2 : elapsed;
    backdropMat.uniforms.uFever.value = smoothFever;
    backdropMat.uniforms.uSoft.value = smoothSoft;
    backdropMat.uniforms.uPulseAge.value += clampedDt;

    if (digitMat instanceof THREE.ShaderMaterial) {
      digitMat.uniforms.uTime.value = elapsed;
    }
    particleMat.uniforms.uTime.value = elapsed;
    orbMat.uniforms.uTime.value = elapsed;

    const lightOrbit = reducedMotion ? 0.2 : elapsed * (0.72 + smoothFever * 1.3);
    cyanRimLight.position.x = Math.cos(lightOrbit) * 14;
    cyanRimLight.position.y = Math.sin(lightOrbit * 0.7) * 8;
    cyanRimLight.intensity = 40 + smoothFever * 28;

    magentaRimLight.position.x = Math.cos(lightOrbit + Math.PI) * 14;
    magentaRimLight.position.y = Math.sin(lightOrbit * 0.7 + Math.PI) * 8;
    magentaRimLight.intensity = 40 + smoothFever * 30;

    if (goldAccentLight.intensity > 0) {
      goldAccentLight.intensity = Math.max(0, goldAccentLight.intensity - clampedDt * 64);
    }

    if (cameraShake > 0.001) {
      cameraShake = Math.max(0, cameraShake - clampedDt * 3.1);
    }
    if (cameraFovPunch > 0.001) {
      cameraFovPunch = Math.max(0, cameraFovPunch - clampedDt * 8.5);
    }
    const shakeAmp = reducedMotion ? 0 : cameraShake * 0.3;
    camera.position.x = Math.sin(elapsed * 64) * shakeAmp;
    camera.position.y = Math.cos(elapsed * 73) * shakeAmp;
    camera.position.z = baseCameraZ - (reducedMotion ? 0 : cameraFovPunch * 0.65);

    // Animate 3D neon arcade frame tubes & spinning crystal corner armor pods
    const feverHue = (0.52 + smoothFever * 0.42 + Math.sin(elapsed * 1.1) * 0.04) % 1;
    neonTubeCyanMat.color.setHSL(feverHue, 1.0, 0.56);
    neonTubeMagentaMat.color.setHSL((feverHue + 0.38) % 1, 1.0, 0.56);
    const podPulse = 0.85 + smoothFever * 0.8 + Math.sin(elapsed * 4.5) * 0.22;
    cornerCyanMat.emissive.setHSL(feverHue, 1.0, 0.54);
    cornerCyanMat.emissiveIntensity = podPulse;
    cornerMagentaMat.emissive.setHSL((feverHue + 0.38) % 1, 1.0, 0.54);
    cornerMagentaMat.emissiveIntensity = podPulse;
    const cornerSpin = reducedMotion ? 0 : elapsed * (1.2 + smoothFever * 2.2);
    for (let i = 0; i < cornerPods.length; i += 1) {
      cornerPods[i].rotation.set(cornerSpin, cornerSpin * 1.3 + i * 0.8, 0);
    }

    // Update all 170 crystal apples, stems, leaves, digits & recessed sockets
    const count = Math.min(MAX_CELLS, cells.length);
    const halfCols = boardCols * 0.5;
    const halfRows = boardRows * 0.5;
    const hoverLerp = Math.min(1, clampedDt * 30);
    const rippleDecay = Math.max(0, 1 - dt * 6.5);
    const hintPulse = 0.5 + 0.5 * Math.sin(elapsed * 9.5);
    const exactGoldLerp = 0.35 + 0.28 * Math.sin(elapsed * 18);
    const softBlend = smoothSoft * 0.72;

    const updateCells = cellsDirty || !reducedMotion;
    cellsDirty = false;
    let buffersChanged = false;
    for (let i = 0; updateCells && i < MAX_CELLS; i += 1) {
      const cell = i < count ? cells[i] : null;
      if (!cell || cell.cleared) {
        if (cellHiddenFlags[i] === 0) {
          buffersChanged = true;
          if (i < socketMesh.count) socketMesh.setColorAt(i, COL_SOCKET_EMPTY);
          cellHiddenFlags[i] = 1;
          dummyObj.scale.set(0, 0, 0);
          dummyObj.position.set(0, 0, -50);
          dummyObj.updateMatrix();
          appleMesh.setMatrixAt(i, dummyObj.matrix);
          stemMesh.setMatrixAt(i, dummyObj.matrix);
          leafMesh.setMatrixAt(i, dummyObj.matrix);
          digitMesh.setMatrixAt(i, dummyObj.matrix);
          digitAlphaAttr.setX(i, 0);
        }
        continue;
      }

      buffersChanged = true;
      cellHiddenFlags[i] = 0;

      const isSelected = cell.id >= 0 && cell.id < MAX_CELLS && selectedMask[cell.id] === 1;
      const isHint = cell.id >= 0 && cell.id < MAX_CELLS && hintMask[cell.id] === 1;
      const targetHover = isSelected ? 1 : isHint ? 0.55 : 0;
      hoverSpring[i] += (targetHover - hoverSpring[i]) * hoverLerp;

      // Keep drawing until hover settles, or while a hint/exact pulse is visible.
      if (Math.abs(targetHover - hoverSpring[i]) < 0.001) hoverSpring[i] = targetHover;
      else cellsDirty = true;
      if (isHint || (isSelected && selectionState === 'exact')) cellsDirty = true;

      let rip = rippleImpulse[i];
      if (rip > 0.002) {
        rip *= rippleDecay;
        rippleImpulse[i] = rip > 0.002 ? rip : 0;
      } else {
        rip = 0;
      }

      const waveDelay = cell.col * 0.011 + cell.row * 0.014;
      const rawEnter = reducedMotion ? 1 : Math.max(0, Math.min(1, (entranceTime - waveDelay) * 4.4));
      const enterScale =
        rawEnter >= 1
          ? 1
          : 1 - Math.pow(1 - rawEnter, 3) + Math.sin(rawEnter * Math.PI) * 0.14;

      const x = (cell.col + 0.5 - halfCols) * CELL_PITCH;
      const y = (halfRows - (cell.row + 0.5)) * CELL_PITCH;
      const breathe = reducedMotion
        ? 0
        : Math.sin(elapsed * 2.5 + cell.col * 0.45 + cell.row * 0.6) * 0.034;

      const h = hoverSpring[i];
      const exactPulse =
        isSelected && selectionState === 'exact'
          ? 0.095 * Math.sin(elapsed * 20.0 + cell.id)
          : 0;
      const overWobble =
        isSelected && selectionState === 'over' && !reducedMotion
          ? Math.sin(elapsed * 38.0 + cell.id) * 0.095
          : 0;

      const ripWave = reducedMotion ? 0 : rip;
      const finalScale = Math.max(0.001, enterScale * (1.0 + h * 0.18 + exactPulse + ripWave * 0.14));
      const posZ = h * 0.56 + breathe * 1.6 + ripWave * 0.48 + (cell.isGolden ? 0.12 : 0);

      dummyObj.position.set(x + overWobble, y + breathe, posZ);
      // Gentle faceted rotation makes crystal facets shimmer visibly with cyan/magenta/gold envMap reflections!
      const crystalSpin = reducedMotion
        ? 0
        : Math.sin(elapsed * 1.65 + cell.id * 0.41) * 0.28 +
          (cell.isGolden ? elapsed * 0.95 + cell.id * 0.4 : 0) +
          (isSelected && selectionState === 'exact' ? Math.sin(elapsed * 10.0 + cell.id) * 0.24 : 0);
      dummyObj.rotation.set(breathe * 1.1 + ripWave * 0.3, crystalSpin, overWobble * 1.4);
      dummyObj.scale.set(finalScale, finalScale, finalScale);
      dummyObj.updateMatrix();
      appleMesh.setMatrixAt(i, dummyObj.matrix);
      stemMesh.setMatrixAt(i, dummyObj.matrix);
      leafMesh.setMatrixAt(i, dummyObj.matrix);

      if (isSelected && selectionState === 'exact') {
        scratchColor.copy(COL_EXACT_EMERALD).lerp(COL_GOLDEN, exactGoldLerp);
        scratchSocketColor.copy(COL_EXACT_EMERALD);
      } else if (isSelected && selectionState === 'over') {
        scratchColor.copy(COL_OVER_PINK);
        scratchSocketColor.copy(COL_OVER_PINK);
      } else if (isSelected) {
        scratchColor.copy(cell.isGolden ? COL_GOLDEN : COL_RUBY).lerp(COL_SELECTED_CYAN, 0.5);
        scratchSocketColor.copy(COL_SELECTED_CYAN);
      } else if (isHint) {
        scratchColor.copy(cell.isGolden ? COL_GOLDEN : COL_RUBY).lerp(COL_HINT_CYAN, 0.58 * hintPulse);
        scratchSocketColor.copy(COL_HINT_CYAN);
      } else if (cell.isGolden) {
        scratchColor.copy(COL_GOLDEN);
        scratchSocketColor.copy(COL_GOLDEN);
      } else {
        scratchColor
          .copy((cell.col + cell.row) % 2 === 0 ? COL_RUBY : COL_RUBY_ALT)
          .lerp(COL_SOFT_APPLE, softBlend);
        scratchSocketColor.copy(COL_SOCKET_IDLE);
      }
      appleMesh.setColorAt(i, scratchColor);
      if (i < socketMesh.count) {
        socketMesh.setColorAt(i, scratchSocketColor);
      }

      scratchStemColor.copy(cell.isGolden ? COL_STEM_GOLD : COL_STEM_CHROME);
      stemMesh.setColorAt(i, scratchStemColor);

      scratchLeafColor
        .copy(cell.isGolden ? COL_LEAF_GOLD : COL_LEAF_NEON)
        .lerp(COL_LEAF_SOFT, softBlend);
      leafMesh.setColorAt(i, scratchLeafColor);

      digitObj.position.set(x + overWobble, y + breathe - 0.02, posZ + 0.5 * finalScale);
      digitObj.rotation.set(0, 0, overWobble * 0.6);
      digitObj.scale.set(finalScale, finalScale, 1);
      digitObj.updateMatrix();
      digitMesh.setMatrixAt(i, digitObj.matrix);

      const dState = isSelected
        ? selectionState === 'exact'
          ? 2
          : selectionState === 'over'
            ? 3
            : 1
        : isHint
          ? 4
          : 0;
      digitStatesAttr.setX(i, dState);
      digitAlphaAttr.setX(i, Math.min(1, rawEnter * 1.4));
    }

    if (buffersChanged) {
      appleMesh.instanceMatrix.needsUpdate = true;
      if (appleMesh.instanceColor) appleMesh.instanceColor.needsUpdate = true;
      stemMesh.instanceMatrix.needsUpdate = true;
      if (stemMesh.instanceColor) stemMesh.instanceColor.needsUpdate = true;
      leafMesh.instanceMatrix.needsUpdate = true;
      if (leafMesh.instanceColor) leafMesh.instanceColor.needsUpdate = true;
      if (socketMesh.instanceColor) socketMesh.instanceColor.needsUpdate = true;
      digitMesh.instanceMatrix.needsUpdate = true;
      digitStatesAttr.needsUpdate = true;
      digitAlphaAttr.needsUpdate = true;
    }

    // Update 3D Sliced Apple Halves & Creamy Cut Caps
    let leftCount = 0;
    let rightCount = 0;
    let capCount = 0;
    for (let i = 0; i < slicedHalves.length; i += 1) {
      const h = slicedHalves[i];
      if (!h.active) continue;
      h.age += dt;
      const p = h.age / h.duration;
      if (p >= 1) {
        h.active = false;
        continue;
      }
      h.vy -= 21.0 * dt;
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.z += h.vz * dt;
      h.rotX += h.vRotX * dt;
      h.rotY += h.vRotY * dt;
      h.rotZ += h.vRotZ * dt;

      const s = h.scale * Math.max(0.01, 1 - p * p) * (1 + Math.sin(p * Math.PI) * 0.22);
      dummyObj.position.set(h.x, h.y, h.z);
      dummyObj.rotation.set(h.rotX, h.rotY, h.rotZ);
      dummyObj.scale.set(s, s, s);
      dummyObj.updateMatrix();

      scratchColor.copy(h.isGolden ? COL_GOLDEN : COL_RUBY);
      if (h.side < 0 && leftCount < MAX_SLICED_HALVES) {
        halfLeftMesh.setMatrixAt(leftCount, dummyObj.matrix);
        halfLeftMesh.setColorAt(leftCount, scratchColor);
        leftCount += 1;
      } else if (h.side > 0 && rightCount < MAX_SLICED_HALVES) {
        halfRightMesh.setMatrixAt(rightCount, dummyObj.matrix);
        halfRightMesh.setColorAt(rightCount, scratchColor);
        rightCount += 1;
      }
      if (capCount < MAX_SLICED_HALVES * 2) {
        fleshCapMesh.setMatrixAt(capCount, dummyObj.matrix);
        capCount += 1;
      }
    }
    halfLeftMesh.count = leftCount;
    halfRightMesh.count = rightCount;
    fleshCapMesh.count = capCount;
    if (leftCount > 0) {
      halfLeftMesh.instanceMatrix.needsUpdate = true;
      if (halfLeftMesh.instanceColor) halfLeftMesh.instanceColor.needsUpdate = true;
    }
    if (rightCount > 0) {
      halfRightMesh.instanceMatrix.needsUpdate = true;
      if (halfRightMesh.instanceColor) halfRightMesh.instanceColor.needsUpdate = true;
    }
    if (capCount > 0) {
      fleshCapMesh.instanceMatrix.needsUpdate = true;
    }

    updateSelectionMeshAndChain(elapsed);

    // Update Katana Energy Slash Arcs
    for (let i = 0; i < slashArcs.length; i += 1) {
      const sl = slashArcs[i];
      if (!sl.active) continue;
      sl.age += clampedDt;
      const p = sl.age / sl.duration;
      if (p >= 1) {
        sl.active = false;
        sl.mesh.visible = false;
      } else {
        sl.material.uniforms.uProgress.value = p;
        sl.material.uniforms.uAlpha.value = Math.pow(1 - p, 0.9);
      }
    }

    // Update Chromatic Shockwave Rings
    for (let i = 0; i < shockwaves.length; i += 1) {
      const sw = shockwaves[i];
      if (!sw.active) continue;
      sw.age += dt;
      const p = sw.age / sw.duration;
      if (p >= 1) {
        sw.active = false;
        sw.mesh.visible = false;
      } else {
        const eased = 1 - Math.pow(1 - p, 3);
        const s = 0.55 + eased * sw.maxScale;
        sw.mesh.scale.set(s, s, 1);
        sw.material.uniforms.uAlpha.value = (1 - p) * (1 - p) * 0.96;
      }
    }

    // Update Supernova Burst Flares
    for (let i = 0; i < flares.length; i += 1) {
      const fl = flares[i];
      if (!fl.active) continue;
      fl.age += clampedDt;
      const p = fl.age / fl.duration;
      if (p >= 1) {
        fl.active = false;
        fl.mesh.visible = false;
      } else {
        const popIn = Math.min(1, p * 5.0);
        const s = (0.4 + popIn * 0.6) * fl.maxScale * (0.75 + 0.45 * Math.sin(p * Math.PI));
        fl.mesh.scale.set(s, s, 1);
        fl.material.uniforms.uSpin.value += clampedDt * fl.spinSpeed;
        fl.material.uniforms.uAlpha.value = Math.pow(1 - p, 1.3);
      }
    }

    // Update 1800-Particle Juice & 4-Point Arcade Starburst Pool
    if (activeParticleCount > 0) {
      let stillAlive = 0;
      for (let i = 0; i < MAX_PARTICLES; i += 1) {
        if (pAlpha[i] <= 0.001) continue;
        pAge[i] += dt;
        const ratio = pAge[i] / Math.max(0.05, pLife[i]);
        if (ratio >= 1) {
          pAlpha[i] = 0;
        } else {
          stillAlive += 1;
          pVel[i * 3] *= 1 - dt * 1.65;
          pVel[i * 3 + 1] = pVel[i * 3 + 1] * (1 - dt * 1.2) - 11.2 * dt;
          pVel[i * 3 + 2] *= 1 - dt * 2.0;

          pPos[i * 3] += pVel[i * 3] * dt;
          pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
          pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
          pAlpha[i] = Math.pow(1 - ratio, 1.45);
        }
      }
      activeParticleCount = stillAlive;
      pPosAttr.needsUpdate = true;
      pAlphaAttr.needsUpdate = true;
    }

    if (!reducedMotion && highFx) {
      for (let i = 0; i < AMBIENT_ORB_COUNT; i += 1) {
        orbPos[i * 3 + 1] += dt * (0.32 + smoothFever * 0.65);
        orbPos[i * 3] += Math.sin(elapsed * 0.75 + orbSeed[i]) * dt * 0.28;
        if (orbPos[i * 3 + 1] > 11) {
          orbPos[i * 3 + 1] = -11;
        }
      }
      orbPosAttr.needsUpdate = true;
    }

    renderer.autoClear = false;
    renderer.clear();
    renderer.render(backdropScene, backdropCamera);
    renderer.clearDepth();
    renderer.render(scene, camera);
  };

  resize(viewportW, viewportH);
  rafId = window.requestAnimationFrame(renderLoop);

  return {
    syncBoard(nextCells, cols, rows, animateEntrance = false) {
      cellsDirty = true;
      const dimsChanged = cols !== boardCols || rows !== boardRows;
      boardCols = cols;
      boardRows = rows;
      cells = nextCells;
      for (let i = 0; i < MAX_CELLS; i += 1) {
        digitValuesAttr.setX(i, i < nextCells.length ? nextCells[i].value : 1);
      }
      digitValuesAttr.needsUpdate = true;
      if (dimsChanged) {
        updateBoardFrameAndCamera();
      }
      if (animateEntrance) {
        entranceTime = 0;
        cellHiddenFlags.fill(0);
        rippleImpulse.fill(0);
        for (let i = 0; i < slicedHalves.length; i += 1) {
          slicedHalves[i].active = false;
        }
        for (let i = 0; i < MAX_CELLS; i += 1) {
          hoverSpring[i] = 0;
        }
      }
    },
    setSelection(rect, selectedIds, state) {
      cellsDirty = true;
      selectionRect = rect;
      selectedMask.fill(0);
      orderedSelectedIds = [];
      for (let i = 0; i < selectedIds.length; i += 1) {
        const id = selectedIds[i];
        if (id >= 0 && id < MAX_CELLS) {
          selectedMask[id] = 1;
          orderedSelectedIds.push(id);
          if (rect !== null && prevSelectedMask[id] === 0 && id < cells.length) {
            const c = cells[id];
            if (c && !c.cleared) {
              const w = gridToWorld(c.col + 0.5, c.row + 0.5);
              spawnSelectSparks(w.x, w.y, state === 'exact');
            }
          }
        }
      }
      prevSelectedMask.set(selectedMask);
      selectionState = state;
    },
    setHintIds(ids) {
      cellsDirty = true;
      hintMask.fill(0);
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        if (id >= 0 && id < MAX_CELLS) hintMask[id] = 1;
      }
    },
    triggerBurst(event) {
      const centerWorld = gridToWorld(event.centroidCol, event.centroidRow);
      const hasGolden = event.goldenCount > 0;

      // Calculate dramatic slash angle & span across cleared apple cluster
      let minWx = centerWorld.x;
      let maxWx = centerWorld.x;
      let minWy = centerWorld.y;
      let maxWy = centerWorld.y;

      for (let i = 0; i < event.clearedCells.length; i += 1) {
        const c = event.clearedCells[i];
        const w = gridToWorld(c.col + 0.5, c.row + 0.5);
        if (w.x < minWx) minWx = w.x;
        if (w.x > maxWx) maxWx = w.x;
        if (w.y < minWy) minWy = w.y;
        if (w.y > maxWy) maxWy = w.y;

        if (!reducedMotion) {
          spawnSlicedPair(w.x, w.y, c.isGolden);
        }
        spawnBurstParticles(
          w.x,
          w.y,
          c.isGolden ? 64 : 36,
          c.isGolden,
          event.isFever || event.combo >= 3
        );
      }

      if (!reducedMotion) {
        const wavePower = hasGolden ? 1.0 : event.combo >= 3 ? 0.85 : 0.65;
        for (let i = 0; i < cells.length && i < MAX_CELLS; i += 1) {
          const cell = cells[i];
          if (cell.cleared) continue;
          const dist = Math.hypot(cell.col + 0.5 - event.centroidCol, cell.row + 0.5 - event.centroidRow);
          if (dist > 0.2 && dist <= 5.2) {
            const amp = (1 - dist / 5.2) * wavePower;
            rippleImpulse[i] = Math.min(1, rippleImpulse[i] + amp);
          }
        }
      }

      const ringColor = hasGolden
        ? '#ffd700'
        : event.isFever || event.combo >= 4
          ? '#ff2a85'
          : '#39ff14';

      const spanLen = Math.hypot(maxWx - minWx, maxWy - minWy) + 2.8;
      const slashAng =
        maxWx - minWx >= maxWy - minWy
          ? 0.24 + (Math.random() - 0.5) * 0.22
          : -Math.PI * 0.36 + (Math.random() - 0.5) * 0.22;
      spawnSlashArc(centerWorld.x, centerWorld.y, slashAng, spanLen, ringColor);
      if (hasGolden || event.combo >= 3 || event.clearedCells.length >= 4) {
        spawnSlashArc(centerWorld.x, centerWorld.y, slashAng - Math.PI * 0.48, spanLen * 0.92, '#00f5ff');
      }

      spawnShockwave(
        centerWorld.x,
        centerWorld.y,
        ringColor,
        4.4 + event.clearedCells.length * 1.05,
        0.62
      );
      spawnBurstFlare(
        centerWorld.x,
        centerWorld.y,
        ringColor,
        3.4 + event.clearedCells.length * 0.65 + (hasGolden ? 2.1 : 0),
        0.32,
        hasGolden ? 7.2 : 5.2
      );
      if (hasGolden || event.combo >= 2 || event.clearedCells.length >= 4) {
        spawnShockwave(centerWorld.x, centerWorld.y, '#00f5ff', 7.4, 0.8);
        spawnBurstFlare(centerWorld.x, centerWorld.y, '#00f5ff', 5.2, 0.38, -6.0);
      }

      projVec.set(centerWorld.x, centerWorld.y, 0).project(camera);
      backdropMat.uniforms.uPulseCenter.value.set(
        (projVec.x + 1) * 0.5,
        (projVec.y + 1) * 0.5
      );
      backdropMat.uniforms.uPulseAge.value = 0.0;
      backdropMat.uniforms.uPulseStrength.value = Math.min(
        1.8,
        0.95 + event.combo * 0.18 + (hasGolden ? 0.65 : 0)
      );

      if (hasGolden) {
        goldAccentLight.position.set(centerWorld.x, centerWorld.y, 6.0);
        goldAccentLight.intensity = 78;
      }
      if (!reducedMotion && (hasGolden || event.combo >= 2 || event.clearedCells.length >= 4)) {
        hitstopTimer = hasGolden ? 0.085 : 0.06;
      }
      cameraShake = Math.min(
        1.35,
        0.28 + event.clearedCells.length * 0.1 + (hasGolden ? 0.5 : 0) + Math.min(0.4, event.combo * 0.07)
      );
      cameraFovPunch = Math.min(
        1.65,
        0.45 + (hasGolden ? 0.65 : 0) + (event.clearedCells.length >= 4 ? 0.42 : 0)
      );
    },
    setFeverLevel(level) {
      targetFever = Math.max(0, Math.min(1, level));
    },
    setSoftColors(soft) {
      softColors = soft;
    },
    setHighFx(nextHighFx) {
      highFx = nextHighFx;
      resize(viewportW, viewportH);
    },
    setReducedMotion(reduced) {
      cellsDirty = true;
      reducedMotion = reduced;
    },
    clientToGrid(clientX, clientY) {
      const rect = cachedRect ?? canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
      const wx = ndcX * worldHalfW;
      const wy = ndcY * worldHalfH;
      const col = wx / CELL_PITCH + boardCols * 0.5;
      const row = boardRows * 0.5 - wy / CELL_PITCH;
      return {
        col: Math.max(-0.5, Math.min(boardCols + 0.5, col)),
        row: Math.max(-0.5, Math.min(boardRows + 0.5, row)),
      };
    },
    gridToClient(col, row) {
      const rect = cachedRect ?? canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const w = gridToWorld(col, row);
      projVec.set(w.x, w.y, 0.5).project(camera);
      return {
        x: ((projVec.x + 1) * 0.5) * rect.width,
        y: ((-projVec.y + 1) * 0.5) * rect.height,
      };
    },
    refreshRect() {
      cachedRect = canvas.getBoundingClientRect();
    },
    resize,
    dispose() {
      if (disposed) return;
      disposed = true;
      window.cancelAnimationFrame(rafId);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      const currentBackdropTex = backdropMat.uniforms.uBackdropTex.value as THREE.Texture | null;
      currentBackdropTex?.dispose();
      if (backdropArtTex && backdropArtTex !== currentBackdropTex) {
        backdropArtTex.dispose();
      }
      appleSkinTex?.dispose();
      neonEnvTex?.dispose();

      backdropQuad.geometry.dispose();
      backdropMat.dispose();
      boardPlateGeo.dispose();
      boardPlateMat.dispose();
      frameRailGeo.dispose();
      frameRailMat.dispose();
      neonTubeGeo.dispose();
      neonTubeCyanMat.dispose();
      neonTubeMagentaMat.dispose();
      cornerGeo.dispose();
      cornerCyanMat.dispose();
      cornerMagentaMat.dispose();
      socketMesh.dispose();
      socketGeo.dispose();
      socketMat.dispose();
      appleMesh.dispose();
      appleGeo.dispose();
      appleMat.dispose();
      stemMesh.dispose();
      stemGeo.dispose();
      stemMat.dispose();
      leafMesh.dispose();
      leafGeo.dispose();
      leafMat.dispose();
      halfLeftMesh.dispose();
      halfRightMesh.dispose();
      fleshCapMesh.dispose();
      halfLeftGeo.dispose();
      halfRightGeo.dispose();
      fleshCapGeo.dispose();
      halfMat.dispose();
      fleshMat.dispose();
      digitMesh.dispose();
      digitGeo.dispose();
      digitMat.dispose();
      digitAtlas?.dispose();
      selFieldGeo.dispose();
      selFieldMat.dispose();
      chainCoreGeo.dispose();
      chainGlowGeo.dispose();
      chainCoreMat.dispose();
      chainGlowMat.dispose();
      slashGeo.dispose();
      for (const sl of slashArcs) {
        sl.material.dispose();
      }
      ringGeo.dispose();
      for (const sw of shockwaves) {
        sw.material.dispose();
      }
      flareGeo.dispose();
      for (const fl of flares) {
        fl.material.dispose();
      }
      particleGeo.dispose();
      particleMat.dispose();
      orbGeo.dispose();
      orbMat.dispose();
      renderer.dispose();
    },
  };
}
