/**
 * Prototype ②: Real Three.js 3D Isometric HQ Scene
 *
 * Uses the EXACT SAME `24 x 18` HqGridBlueprint in real 3D meter coordinates `(x, y, z)`:
 * - Floors physically rest at `y = 0`
 * - Walls rise `y = 0..2.8` with REAL 3D doorway cutouts (`y = 0..2.2` open + lintel `y = 2.2..2.8`)
 * - Animated 3D auto-sliding glass doors & manual hinged swing door sit physically inside the cutouts
 * - 3D desks, 3D laptops resting on `y = 0.76`, 3D boardroom table & 16 chairs, 3D pantry counter
 * - 16 NB3 bespoke employee sprites grounded at `y = 0` walking via exact BFS tile pathfinding
 */

import * as THREE from 'three';
import {
  buildHqGridBlueprint,
  findGridPath,
  HQ_GRID_COLS,
  HQ_GRID_ROWS,
  type GridDoorSpec,
  type HqGridBlueprint,
} from '../hqTileGridBlueprint.ts';

export interface ThreeHqController {
  setNoir: (noir: boolean) => void;
  focusPreset: (preset: 'ALL' | 'BOARDROOM' | 'DOORS' | 'DESKS' | 'PANTRY') => void;
  destroy: () => void;
}

interface DoorMeshHandle {
  spec: GridDoorSpec;
  openRatio: number;
  leftLeaf?: THREE.Mesh;
  rightLeaf?: THREE.Mesh;
  sensorLed?: THREE.Mesh;
  swingPivot?: THREE.Group;
}

interface Actor3D {
  homeX: number;
  homeZ: number;
  x: number;
  z: number;
  state: 'SEATED' | 'WALKING' | 'PANTRY';
  path: { x: number; y: number }[];
  pathIdx: number;
  timer: number;
  sprite: THREE.Sprite;
  label: THREE.Sprite;
}

function makeNameSprite(text: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(15, 17, 21, 0.86)';
  ctx.beginPath();
  ctx.roundRect(18, 12, 220, 40, 20);
  ctx.fill();
  ctx.font = '700 24px Inter, sans-serif';
  ctx.fillStyle = '#F4F4F5';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(1.75, 0.44, 1);
  return sp;
}

export function mountThreeJsHqPrototype(
  container: HTMLElement,
  options: { initialNoir?: boolean } = {}
): ThreeHqController {
  const blueprint: HqGridBlueprint = buildHqGridBlueprint();
  let isNoir = options.initialNoir ?? true;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(isNoir ? 0x0a0b0d : 0xf4f4f2);

  const w = container.clientWidth || 1280;
  const h = container.clientHeight || 720;
  const aspect = w / h;
  const frustumSize = aspect < 1.15 ? 28 : 22;
  const camera = new THREE.OrthographicCamera(
    (-frustumSize * aspect) / 2,
    (frustumSize * aspect) / 2,
    frustumSize / 2,
    -frustumSize / 2,
    0.1,
    120
  );

  let targetLook = new THREE.Vector3(HQ_GRID_COLS * 0.5, 0, HQ_GRID_ROWS * 0.5);
  let targetZoom = 1.05;
  let orbitAngle = Math.PI * 0.25; // Classic isometric 45 deg
  const orbitDist = 34;

  function updateCameraTransform() {
    camera.position.set(
      targetLook.x + Math.cos(orbitAngle) * orbitDist,
      26,
      targetLook.z + Math.sin(orbitAngle) * orbitDist
    );
    camera.lookAt(targetLook);
    camera.zoom = targetZoom;
    camera.updateProjectionMatrix();
  }
  updateCameraTransform();

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  // Lighting (dynamic Day-White <-> Sunset OLED Noir)
  const hemiLight = new THREE.HemisphereLight(0xdfe8f5, 0x26221e, isNoir ? 0.55 : 1.15);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(isNoir ? 0xffdfb8 : 0xffffff, isNoir ? 1.15 : 1.5);
  dirLight.position.set(22, 32, 16);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(2048, 2048);
  dirLight.shadow.camera.near = 5;
  dirLight.shadow.camera.far = 80;
  const sc = 22;
  dirLight.shadow.camera.left = -sc;
  dirLight.shadow.camera.right = sc;
  dirLight.shadow.camera.top = sc;
  dirLight.shadow.camera.bottom = -sc;
  scene.add(dirLight);

  const warmAccent1 = new THREE.PointLight(0xffd296, isNoir ? 14 : 3, 18);
  warmAccent1.position.set(6, 3.2, 3.5); // Boardroom
  scene.add(warmAccent1);

  const warmAccent2 = new THREE.PointLight(0xffe0b2, isNoir ? 12 : 3, 18);
  warmAccent2.position.set(20, 3.0, 13.5); // Pantry
  scene.add(warmAccent2);

  // Load real seamless architectural PBR floor textures
  const floorTexLoader = new THREE.TextureLoader();
  const makeFloorTex = (url: string, repX: number, repY: number) => {
    const t = floorTexLoader.load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repX, repY);
    return t;
  };
  const texMarbleNoir = makeFloorTex('/assets/dev-hq/tiles-nb3/marble-noir.webp', 3, 2);
  const texMarbleDay = makeFloorTex('/assets/dev-hq/tiles-nb3/marble-day.webp', 3, 2);
  const texHerringbone = makeFloorTex('/assets/dev-hq/tiles-nb3/herringbone.webp', 4, 3);
  const texSlate = makeFloorTex('/assets/dev-hq/tiles-nb3/slate.webp', 4, 2);

  // Materials (reactive to Day/Night toggle)
  const floorMats = {
    marble: new THREE.MeshStandardMaterial({
      map: isNoir ? texMarbleNoir : texMarbleDay,
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.08,
    }),
    herringbone: new THREE.MeshStandardMaterial({
      map: texHerringbone,
      color: isNoir ? 0x9b8a78 : 0xffffff,
      roughness: 0.58,
      metalness: 0.04,
    }),
    corridor: new THREE.MeshStandardMaterial({
      map: texHerringbone,
      color: isNoir ? 0x8a7a6a : 0xf0e6da,
      roughness: 0.52,
      metalness: 0.05,
    }),
    slate: new THREE.MeshStandardMaterial({
      map: texSlate,
      color: isNoir ? 0x8e95a0 : 0xffffff,
      roughness: 0.65,
      metalness: 0.06,
    }),
    pantry: new THREE.MeshStandardMaterial({
      map: isNoir ? texMarbleNoir : texMarbleDay,
      color: isNoir ? 0xd4d4d8 : 0xffffff,
      roughness: 0.42,
      metalness: 0.08,
    }),
  };
  const wallMat = new THREE.MeshStandardMaterial({ color: isNoir ? 0x25282e : 0xe6e4de, roughness: 0.72, metalness: 0.05 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xd6b889, roughness: 0.28, metalness: 0.78 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x9ec5e0,
    transparent: true,
    opacity: 0.3,
    roughness: 0.1,
    metalness: 0.1,
  });
  const walnutMat = new THREE.MeshStandardMaterial({ color: 0x6f4e37, roughness: 0.55 });
  const carbonMat = new THREE.MeshStandardMaterial({ color: 0x2b303a, roughness: 0.45, metalness: 0.25 });
  const creamChairMat = new THREE.MeshStandardMaterial({ color: 0xded8cc, roughness: 0.7 });
  const darkChairMat = new THREE.MeshStandardMaterial({ color: 0x2c3038, roughness: 0.6 });
  const aluminumMat = new THREE.MeshStandardMaterial({ color: 0xd4d4d8, roughness: 0.25, metalness: 0.8 });
  const screenMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.6 });

  // 1. Real 3D Floor Slabs per room zone (y = -0.15..0)
  const addFloorSlab = (x1: number, z1: number, x2: number, z2: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x2 - x1, 0.3, z2 - z1), mat);
    m.position.set((x1 + x2) * 0.5, -0.15, (z1 + z2) * 0.5);
    m.receiveShadow = true;
    scene.add(m);
  };
  addFloorSlab(0, 0, 11, 7, floorMats.marble);
  addFloorSlab(11, 0, 24, 7, floorMats.slate);
  addFloorSlab(0, 7, 24, 10, floorMats.corridor);
  addFloorSlab(0, 10, 12, 18, floorMats.herringbone);
  addFloorSlab(12, 10, 24, 18, floorMats.pantry);

  // Subtle architectural floor grid lines
  const gridHelper = new THREE.GridHelper(24, 24, 0x3f3f46, 0x27272a);
  gridHelper.position.set(12, 0.005, 9);
  gridHelper.scale.set(1, 1, 18 / 24);
  (gridHelper.material as THREE.Material).transparent = true;
  (gridHelper.material as THREE.Material).opacity = 0.22;
  scene.add(gridHelper);

  // 2. Real 3D Walls, Windows & Doorway Cutouts
  const WALL_H = 2.75;
  const DOOR_H = 2.2;
  const WALL_T = 0.22;
  const doorHandles: DoorMeshHandle[] = [];

  for (const seg of blueprint.walls) {
    const len = Math.max(Math.abs(seg.x2 - seg.x1), Math.abs(seg.y2 - seg.y1));
    const cx = (seg.x1 + seg.x2) * 0.5;
    const cz = (seg.y1 + seg.y2) * 0.5;
    const isH = seg.axis === 'H';

    if (seg.kind === 'door-auto' || seg.kind === 'door-manual') {
      const door = blueprint.doors.find((d) => d.id === seg.doorId)!;
      // Upper wall lintel above y = DOOR_H
      const lintelH = WALL_H - DOOR_H;
      const lintel = new THREE.Mesh(
        new THREE.BoxGeometry(isH ? len : WALL_T, lintelH, isH ? WALL_T : len),
        wallMat
      );
      lintel.position.set(cx, DOOR_H + lintelH * 0.5, cz);
      lintel.castShadow = true;
      scene.add(lintel);

      // Left & right brass door jambs anchored at y = 0
      for (const end of [
        { x: door.x1, z: door.y1 },
        { x: door.x2, z: door.y2 },
      ]) {
        const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.12, DOOR_H, 0.26), brassMat);
        jamb.position.set(end.x, DOOR_H * 0.5, end.z);
        scene.add(jamb);
      }

      if (door.kind === 'auto-sliding') {
        const leafW = len * 0.48;
        const leftLeaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, DOOR_H - 0.06, 0.08), glassMat);
        const rightLeaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, DOOR_H - 0.06, 0.08), glassMat);
        leftLeaf.position.set(door.x1 + leafW * 0.5, (DOOR_H - 0.06) * 0.5, door.y1);
        rightLeaf.position.set(door.x2 - leafW * 0.5, (DOOR_H - 0.06) * 0.5, door.y1);
        scene.add(leftLeaf, rightLeaf);

        const sensorMat = new THREE.MeshStandardMaterial({ color: 0xd6b889, emissive: 0xd6b889, emissiveIntensity: 0.9 });
        const sensorLed = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 12), sensorMat);
        sensorLed.position.set(cx, DOOR_H + 0.08, cz + 0.14);
        scene.add(sensorLed);

        doorHandles.push({ spec: door, openRatio: 0, leftLeaf, rightLeaf, sensorLed });
      } else {
        const pivot = new THREE.Group();
        pivot.position.set(door.x1, 0, door.y1);
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(len - 0.12, DOOR_H - 0.06, 0.09), walnutMat);
        leaf.position.set((len - 0.12) * 0.5, (DOOR_H - 0.06) * 0.5, 0);
        leaf.castShadow = true;
        pivot.add(leaf);
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 0.16), brassMat);
        handle.position.set(len - 0.35, 1.05, 0);
        pivot.add(handle);
        scene.add(pivot);
        doorHandles.push({ spec: door, openRatio: 0, swingPivot: pivot });
      }
      continue;
    }

    if (seg.kind === 'window') {
      const pane = new THREE.Mesh(new THREE.BoxGeometry(isH ? len : 0.1, WALL_H, isH ? 0.1 : len), glassMat);
      pane.position.set(cx, WALL_H * 0.5, cz);
      scene.add(pane);
      // Mullions every 2m + top/bottom brass sill
      for (let i = 0; i <= len; i += 2) {
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.12, WALL_H, 0.14), carbonMat);
        mullion.position.set(isH ? seg.x1 + i : seg.x1, WALL_H * 0.5, isH ? seg.y1 : seg.y1 + i);
        scene.add(mullion);
      }
      const cap = new THREE.Mesh(new THREE.BoxGeometry(isH ? len : 0.18, 0.1, isH ? 0.18 : len), brassMat);
      cap.position.set(cx, WALL_H, cz);
      scene.add(cap);
      continue;
    }

    if (seg.kind === 'glass') {
      const pane = new THREE.Mesh(new THREE.BoxGeometry(isH ? len : 0.1, WALL_H * 0.85, isH ? 0.1 : len), glassMat);
      pane.position.set(cx, WALL_H * 0.425, cz);
      scene.add(pane);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(isH ? len : 0.14, 0.08, isH ? 0.14 : len), carbonMat);
      rail.position.set(cx, WALL_H * 0.85, cz);
      scene.add(rail);
      continue;
    }

    const wall = new THREE.Mesh(new THREE.BoxGeometry(isH ? len : WALL_T, WALL_H, isH ? WALL_T : len), wallMat);
    wall.position.set(cx, WALL_H * 0.5, cz);
    wall.castShadow = true;
    wall.receiveShadow = true;
    scene.add(wall);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(isH ? len : WALL_T + 0.04, 0.08, isH ? WALL_T + 0.04 : len), brassMat);
    trim.position.set(cx, WALL_H + 0.04, cz);
    scene.add(trim);
  }

  // 3. Real 3D Grand Boardroom Table & 16 Chairs (physically resting on y = 0!)
  const br = blueprint.boardroom;
  const brTop = new THREE.Mesh(
    new THREE.BoxGeometry(br.x2 - br.x1, 0.14, br.y2 - br.y1),
    new THREE.MeshStandardMaterial({ color: 0xe2d8c5, roughness: 0.35 })
  );
  brTop.position.set((br.x1 + br.x2) * 0.5, 0.72, (br.y1 + br.y2) * 0.5);
  brTop.castShadow = true;
  brTop.receiveShadow = true;
  scene.add(brTop);

  const brInlay = new THREE.Mesh(new THREE.BoxGeometry(br.x2 - br.x1 - 0.8, 0.02, 0.14), brassMat);
  brInlay.position.set((br.x1 + br.x2) * 0.5, 0.8, (br.y1 + br.y2) * 0.5);
  scene.add(brInlay);

  for (const lx of [br.x1 + 1.1, br.x2 - 1.1]) {
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.65, 0.9), carbonMat);
    pedestal.position.set(lx, 0.325, (br.y1 + br.y2) * 0.5);
    pedestal.castShadow = true;
    scene.add(pedestal);
  }

  const add3DChair = (x: number, z: number, facing: 'S' | 'N', mat: THREE.Material) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.5), mat);
    seat.position.y = 0.45;
    seat.castShadow = true;
    g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.48, 0.09), mat);
    back.position.set(0, 0.72, facing === 'S' ? -0.22 : 0.22);
    back.castShadow = true;
    g.add(back);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.42, 8), carbonMat);
    stem.position.y = 0.21;
    g.add(stem);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 12), carbonMat);
    base.position.y = 0.02;
    g.add(base);
    scene.add(g);
  };

  for (const seat of br.seats) {
    add3DChair(seat.x, seat.y, seat.facing, seat.facing === 'S' ? creamChairMat : darkChairMat);
  }

  // 4. Real 3D Workstations (16 Desks + Laptops + Chairs)
  for (const ws of blueprint.workstations) {
    const dMat = ws.deskStyle === 'carbon' ? carbonMat : walnutMat;
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.1, 0.72), dMat);
    deskTop.position.set(ws.deskX, 0.72, ws.deskY);
    deskTop.castShadow = true;
    deskTop.receiveShadow = true;
    scene.add(deskTop);

    for (const side of [-0.65, 0.65]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.64), carbonMat);
      leg.position.set(ws.deskX + side, 0.34, ws.deskY);
      leg.castShadow = true;
      scene.add(leg);
    }

    // Real 3D Open Aluminum Laptop resting physically on y = 0.77!
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.28), aluminumMat);
    base.position.set(ws.deskX, 0.785, ws.deskY);
    scene.add(base);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.025), screenMat);
    lid.position.set(ws.deskX, 0.92, ws.deskY + (ws.facing === 'S' ? 0.13 : -0.13));
    scene.add(lid);

    add3DChair(ws.chairX, ws.chairY, ws.facing === 'N' ? 'N' : 'S', darkChairMat);
  }

  // 5. Real 3D Espresso Pantry Counter & Machine
  const pa = blueprint.pantry;
  const counter = new THREE.Mesh(
    new THREE.BoxGeometry(pa.counterX2 - pa.counterX1, 0.92, pa.counterY2 - pa.counterY1),
    carbonMat
  );
  counter.position.set((pa.counterX1 + pa.counterX2) * 0.5, 0.46, (pa.counterY1 + pa.counterY2) * 0.5);
  counter.castShadow = true;
  counter.receiveShadow = true;
  scene.add(counter);

  const espressoBody = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.58, 0.52), aluminumMat);
  espressoBody.position.set(20.6, 1.21, 11.75);
  espressoBody.castShadow = true;
  scene.add(espressoBody);

  // 6. 16 NB3 Employees as 3D upright billboards grounded at y = 0
  const texLoader = new THREE.TextureLoader();
  const actors: Actor3D[] = blueprint.workstations.map((ws, idx) => {
    const tex = texLoader.load(`/assets/dev-hq/sprites/clay/${ws.spriteKey}.webp?v=7`);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    sp.scale.set(1.3, 1.65, 1);
    sp.position.set(ws.chairX, 0.88, ws.chairY);
    scene.add(sp);

    const lbl = makeNameSprite(ws.displayName);
    lbl.position.set(ws.chairX, 2.05, ws.chairY);
    scene.add(lbl);

    return {
      homeX: ws.chairX,
      homeZ: ws.chairY,
      x: ws.chairX,
      z: ws.chairY,
      state: 'SEATED',
      path: [],
      pathIdx: 0,
      timer: 2 + (idx % 5) * 1.3,
      sprite: sp,
      label: lbl,
    };
  });

  // Start 3 actors actively walking through 3D doorways immediately
  for (const w of [
    { idx: 1, gx: 17.0, gy: 8.5 },
    { idx: 8, gx: 20.5, gy: 13.4 },
    { idx: 12, gx: 6.0, gy: 5.5 },
  ]) {
    const a = actors[w.idx];
    a.path = findGridPath(blueprint, a.x, a.z, w.gx, w.gy);
    a.pathIdx = Math.min(Math.floor(a.path.length * 0.45), a.path.length - 1);
    const pt = a.path[a.pathIdx];
    a.x = pt.x;
    a.z = pt.y;
    a.state = 'WALKING';
  }

  // Interactive Pan/Orbit/Zoom
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const dom = renderer.domElement;
  const onDown = (e: PointerEvent) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    dom.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (e.shiftKey || e.buttons === 2) {
      orbitAngle += dx * 0.006;
    } else {
      const panScale = 0.022 / targetZoom;
      targetLook.x -= (dx * Math.sin(orbitAngle) + dy * Math.cos(orbitAngle)) * panScale;
      targetLook.z -= (-dx * Math.cos(orbitAngle) + dy * Math.sin(orbitAngle)) * panScale;
    }
    updateCameraTransform();
  };
  const onUp = (e: PointerEvent) => {
    dragging = false;
    try {
      dom.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    targetZoom = Math.max(0.7, Math.min(3.4, targetZoom * (e.deltaY < 0 ? 1.12 : 0.89)));
    updateCameraTransform();
  };

  dom.addEventListener('pointerdown', onDown);
  dom.addEventListener('pointermove', onMove);
  dom.addEventListener('pointerup', onUp);
  dom.addEventListener('wheel', onWheel, { passive: false });

  let rafId = 0;
  let lastTs = performance.now();

  function tick(now: number) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;

    // Step actors
    for (const a of actors) {
      if (a.state === 'WALKING') {
        const pt = a.path[a.pathIdx];
        if (!pt) {
          a.state = 'SEATED';
          continue;
        }
        const dx = pt.x - a.x;
        const dz = pt.y - a.z;
        const d = Math.hypot(dx, dz);
        const speed = 2.6;
        if (d < speed * dt) {
          a.x = pt.x;
          a.z = pt.y;
          a.pathIdx += 1;
          if (a.pathIdx >= a.path.length) {
            a.state = Math.hypot(a.x - a.homeX, a.z - a.homeZ) < 0.4 ? 'SEATED' : 'PANTRY';
            a.timer = 4 + Math.random() * 5;
          }
        } else {
          a.x += (dx / d) * speed * dt;
          a.z += (dz / d) * speed * dt;
        }
      } else {
        a.timer -= dt;
        if (a.timer <= 0) {
          if (a.state === 'PANTRY') {
            a.path = findGridPath(blueprint, a.x, a.z, a.homeX, a.homeZ);
            a.pathIdx = 0;
            a.state = 'WALKING';
          } else {
            const dest = Math.random() < 0.65 ? blueprint.pantry.espressoSpot : { x: 6.0, y: 5.5 };
            a.path = findGridPath(blueprint, a.x, a.z, dest.x, dest.y);
            a.pathIdx = 0;
            a.state = 'WALKING';
          }
        }
      }
      const bob = a.state === 'WALKING' ? Math.abs(Math.sin(now * 0.012)) * 0.12 : 0;
      a.sprite.position.set(a.x, 0.88 + bob, a.z);
      a.label.position.set(a.x, 2.02 + bob, a.z);
    }

    // Animate 3D doors smoothly
    for (const dh of doorHandles) {
      let minD = Infinity;
      for (const a of actors) {
        if (a.state !== 'WALKING') continue;
        const d = Math.hypot(a.x - dh.spec.cx, a.z - dh.spec.cy);
        if (d < minD) minD = d;
      }
      const target = minD < 2.2 ? 1 : 0;
      dh.openRatio += (target - dh.openRatio) * Math.min(1, dt * 6);

      if (dh.spec.kind === 'auto-sliding' && dh.leftLeaf && dh.rightLeaf && dh.sensorLed) {
        const len = Math.abs(dh.spec.x2 - dh.spec.x1);
        const leafW = len * 0.48;
        const slide = dh.openRatio * leafW * 0.85;
        dh.leftLeaf.position.x = dh.spec.x1 + leafW * 0.5 - slide;
        dh.rightLeaf.position.x = dh.spec.x2 - leafW * 0.5 + slide;
        const mat = dh.sensorLed.material as THREE.MeshStandardMaterial;
        const col = dh.openRatio > 0.08 ? 0x4ade80 : 0xd6b889;
        mat.color.setHex(col);
        mat.emissive.setHex(col);
      } else if (dh.swingPivot) {
        dh.swingPivot.rotation.y = -dh.openRatio * 1.2;
      }
    }

    renderer.render(scene, camera);
    rafId = requestAnimationFrame(tick);
  }
  rafId = requestAnimationFrame(tick);

  return {
    setNoir(noir: boolean) {
      isNoir = noir;
      scene.background = new THREE.Color(isNoir ? 0x0a0b0d : 0xf4f4f2);
      hemiLight.intensity = isNoir ? 0.55 : 1.15;
      dirLight.intensity = isNoir ? 1.15 : 1.5;
      dirLight.color.setHex(isNoir ? 0xffdfb8 : 0xffffff);
      warmAccent1.intensity = isNoir ? 14 : 3;
      warmAccent2.intensity = isNoir ? 12 : 3;
      floorMats.marble.map = isNoir ? texMarbleNoir : texMarbleDay;
      floorMats.marble.color.setHex(0xffffff);
      floorMats.marble.needsUpdate = true;
      floorMats.herringbone.color.setHex(isNoir ? 0x9b8a78 : 0xffffff);
      floorMats.corridor.color.setHex(isNoir ? 0x8a7a6a : 0xf0e6da);
      floorMats.slate.color.setHex(isNoir ? 0x8e95a0 : 0xffffff);
      floorMats.pantry.map = isNoir ? texMarbleNoir : texMarbleDay;
      floorMats.pantry.color.setHex(isNoir ? 0xd4d4d8 : 0xffffff);
      floorMats.pantry.needsUpdate = true;
      wallMat.color.setHex(isNoir ? 0x25282e : 0xe6e4de);
    },
    focusPreset(preset) {
      if (preset === 'ALL') {
        targetLook.set(HQ_GRID_COLS * 0.5, 0, HQ_GRID_ROWS * 0.5);
        targetZoom = 1.05;
      } else if (preset === 'BOARDROOM') {
        targetLook.set(5.5, 0.5, 3.5);
        targetZoom = 2.6;
      } else if (preset === 'DOORS') {
        targetLook.set(11.5, 0.8, 8.5);
        targetZoom = 2.4;
      } else if (preset === 'DESKS') {
        targetLook.set(17.5, 0.5, 3.5);
        targetZoom = 2.4;
      } else if (preset === 'PANTRY') {
        targetLook.set(19.0, 0.5, 13.0);
        targetZoom = 2.4;
      }
      updateCameraTransform();
    },
    destroy() {
      cancelAnimationFrame(rafId);
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('wheel', onWheel);
      renderer.dispose();
    },
  };
}
