/**
 * Prototype ①: True Code-Based Isometric Tilemap Engine (Single 24x18 Grid Coordinate System)
 *
 * Every floor tile, wall segment, panoramic window, doorway cutout, animated auto/manual door,
 * desk, chair, laptop, boardroom seat, pantry counter, and walking NB3 employee is rendered
 * from ONE mathematical `(gx, gy)` coordinate projection.
 *
 * Result: Mathematically impossible for furniture to float on windows or doors to drift at ANY zoom.
 */

import {
  buildHqGridBlueprint,
  findGridPath,
  type GridDoorSpec,
  type GridWallSegment,
  type GridWorkstationSpec,
  type HqGridBlueprint,
  type TileFloorKind,
} from '../hqTileGridBlueprint.ts';

export interface PrototypeCameraState {
  panX: number;
  panY: number;
  zoom: number;
}

export interface PrototypeSimActor {
  readonly id: string;
  readonly name: string;
  readonly roleShort: string;
  readonly spriteKey: string;
  readonly homeX: number;
  readonly homeY: number;
  readonly facing: 'S' | 'N' | 'E' | 'W';
  x: number;
  y: number;
  state: 'SEATED' | 'WALKING' | 'PANTRY';
  path: { x: number; y: number }[];
  pathIdx: number;
  timer: number;
  speech: string | null;
  carryingCoffee: boolean;
}

export interface TilemapController {
  setNoir: (noir: boolean) => void;
  setCamera: (cam: Partial<PrototypeCameraState>) => void;
  focusPreset: (preset: 'ALL' | 'BOARDROOM' | 'DOORS' | 'DESKS' | 'PANTRY') => void;
  getCamera: () => PrototypeCameraState;
  destroy: () => void;
}

const TILE_W = 54;
const TILE_H = 27;
const WALL_H = 44;

function gridToIso(gx: number, gy: number, originX: number, originY: number, z = 0): { sx: number; sy: number } {
  return {
    sx: originX + (gx - gy) * (TILE_W * 0.5),
    sy: originY + (gx + gy) * (TILE_H * 0.5) - z,
  };
}

function loadImg(src: string): HTMLImageElement {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  return img;
}

export function mountNb3TilemapPrototype(
  canvas: HTMLCanvasElement,
  options: { initialNoir?: boolean; onCameraChange?: (cam: PrototypeCameraState) => void } = {}
): TilemapController {
  const ctx = canvas.getContext('2d')!;
  const blueprint: HqGridBlueprint = buildHqGridBlueprint();
  let isNoir = options.initialNoir ?? true;
  const camera: PrototypeCameraState = { panX: 0, panY: 0, zoom: 1.0 };

  // Load NB3 bespoke employee sprites (stand, seated, walk)
  const sprites = new Map<string, HTMLImageElement>();
  for (const ws of blueprint.workstations) {
    for (const suffix of ['', '-seated', '-seated-back', '-walk']) {
      const key = `${ws.spriteKey}${suffix}`;
      sprites.set(key, loadImg(`/assets/dev-hq/sprites/pixel/${key}.webp?v=7`));
    }
  }
  const boardChairImg = loadImg('/assets/dev-hq/furniture/pixel/boardroom-chair.webp?v=7');
  const chairSeImg = loadImg('/assets/dev-hq/furniture/pixel/chair-se.webp?v=7');
  const chairNwImg = loadImg('/assets/dev-hq/furniture/pixel/chair-nw.webp?v=7');
  const espressoImg = loadImg('/assets/dev-hq/furniture/pixel/espresso-machine.webp?v=7');

  // Create simulation actors from blueprint workstations
  const actors: PrototypeSimActor[] = blueprint.workstations.map((ws, idx) => ({
    id: ws.actorId,
    name: ws.displayName,
    roleShort: ws.roleShort,
    spriteKey: ws.spriteKey,
    homeX: ws.chairX,
    homeY: ws.chairY,
    facing: ws.facing,
    x: ws.chairX,
    y: ws.chairY,
    state: 'SEATED',
    path: [],
    pathIdx: 0,
    timer: 1.5 + (idx % 5) * 1.4,
    speech: null,
    carryingCoffee: false,
  }));

  // Immediately kick off 3 actors walking through doorways so doors & human life are alive from frame 1!
  const initialWalkers: { idx: number; gx: number; gy: number; speech: string; coffee: boolean }[] = [
    { idx: 1, gx: 17.0, gy: 8.5, speech: '탕비실 자동문 통과 중!', coffee: false }, // Mirror walking through exec manual door -> corridor
    { idx: 8, gx: 20.5, gy: 13.4, speech: '아이스 아메리카노 한 잔만요.', coffee: true }, // Voxel walking from CTO hall -> Pantry
    { idx: 12, gx: 6.0, gy: 5.5, speech: '대회의실 점검 중입니다.', coffee: false }, // Bridge walking into Boardroom
  ];
  for (const w of initialWalkers) {
    const a = actors[w.idx];
    if (!a) continue;
    a.path = findGridPath(blueprint, a.x, a.y, w.gx, w.gy);
    a.pathIdx = Math.min(Math.floor(a.path.length * 0.45), a.path.length - 1);
    const pt = a.path[a.pathIdx];
    a.x = pt.x;
    a.y = pt.y;
    a.state = 'WALKING';
    a.speech = w.speech;
    a.carryingCoffee = w.coffee;
  }

  const doorOpenRatios = new Map<string, number>();
  for (const d of blueprint.doors) doorOpenRatios.set(d.id, 0);

  let rafId = 0;
  let lastTs = performance.now();
  let dragging = false;
  let dragX = 0;
  let dragY = 0;

  const onPointerDown = (e: PointerEvent) => {
    dragging = true;
    dragX = e.clientX;
    dragY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    camera.panX += (e.clientX - dragX) / camera.zoom;
    camera.panY += (e.clientY - dragY) / camera.zoom;
    dragX = e.clientX;
    dragY = e.clientY;
    options.onCameraChange?.({ ...camera });
  };
  const onPointerUp = (e: PointerEvent) => {
    dragging = false;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    camera.zoom = Math.max(0.65, Math.min(3.2, camera.zoom * factor));
    options.onCameraChange?.({ ...camera });
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  function getFloorColors(kind: TileFloorKind, noir: boolean): { fill: string; stroke: string; accent: string } {
    if (noir) {
      switch (kind) {
        case 'marble':
          return { fill: '#22262C', stroke: 'rgba(214,184,137,0.14)', accent: '#2A2F37' };
        case 'herringbone':
          return { fill: '#3A2C22', stroke: 'rgba(214,184,137,0.12)', accent: '#453529' };
        case 'corridor':
          return { fill: '#332820', stroke: 'rgba(214,184,137,0.16)', accent: '#3F3127' };
        case 'slate':
          return { fill: '#1D2026', stroke: 'rgba(255,255,255,0.07)', accent: '#252932' };
        case 'pantry':
          return { fill: '#1B1E23', stroke: 'rgba(214,184,137,0.14)', accent: '#232830' };
        default:
          return { fill: '#0A0B0D', stroke: 'transparent', accent: '#0A0B0D' };
      }
    }
    switch (kind) {
      case 'marble':
        return { fill: '#F1EFEA', stroke: 'rgba(113,113,122,0.18)', accent: '#E7E4DC' };
      case 'herringbone':
        return { fill: '#C8A988', stroke: 'rgba(120,90,60,0.22)', accent: '#BE9D7A' };
      case 'corridor':
        return { fill: '#D5C2AA', stroke: 'rgba(120,90,60,0.20)', accent: '#CBB69D' };
      case 'slate':
        return { fill: '#E5E7EB', stroke: 'rgba(113,113,122,0.18)', accent: '#DCDFE4' };
      case 'pantry':
        return { fill: '#EAE8E3', stroke: 'rgba(113,113,122,0.18)', accent: '#E0DDD6' };
      default:
        return { fill: '#F5F5F4', stroke: 'transparent', accent: '#F5F5F4' };
    }
  }

  function drawIsoBox(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    z0: number,
    z1: number,
    ox: number,
    oy: number,
    topColor: string,
    leftColor: string,
    rightColor: string,
    strokeColor = 'rgba(0,0,0,0.28)'
  ) {
    const tNW = gridToIso(x1, y1, ox, oy, z1);
    const tNE = gridToIso(x2, y1, ox, oy, z1);
    const tSE = gridToIso(x2, y2, ox, oy, z1);
    const tSW = gridToIso(x1, y2, ox, oy, z1);
    const bNE = gridToIso(x2, y1, ox, oy, z0);
    const bSE = gridToIso(x2, y2, ox, oy, z0);
    const bSW = gridToIso(x1, y2, ox, oy, z0);

    // SW visible face (x1..x2 at y2)
    ctx.fillStyle = leftColor;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(tSW.sx, tSW.sy);
    ctx.lineTo(tSE.sx, tSE.sy);
    ctx.lineTo(bSE.sx, bSE.sy);
    ctx.lineTo(bSW.sx, bSW.sy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // SE visible face (y1..y2 at x2)
    ctx.fillStyle = rightColor;
    ctx.beginPath();
    ctx.moveTo(tSE.sx, tSE.sy);
    ctx.lineTo(tNE.sx, tNE.sy);
    ctx.lineTo(bNE.sx, bNE.sy);
    ctx.lineTo(bSE.sx, bSE.sy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Top face
    ctx.fillStyle = topColor;
    ctx.beginPath();
    ctx.moveTo(tNW.sx, tNW.sy);
    ctx.lineTo(tNE.sx, tNE.sy);
    ctx.lineTo(tSE.sx, tSE.sy);
    ctx.lineTo(tSW.sx, tSW.sy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  function drawWallSegment(seg: GridWallSegment, ox: number, oy: number) {
    const p1 = gridToIso(seg.x1, seg.y1, ox, oy, 0);
    const p2 = gridToIso(seg.x2, seg.y2, ox, oy, 0);
    const p1T = gridToIso(seg.x1, seg.y1, ox, oy, WALL_H);
    const p2T = gridToIso(seg.x2, seg.y2, ox, oy, WALL_H);

    if (seg.kind === 'door-auto' || seg.kind === 'door-manual') {
      const door = blueprint.doors.find((d) => d.id === seg.doorId);
      if (door) drawAnimatedTileDoor(door, ox, oy);
      return;
    }

    if (seg.kind === 'window') {
      // Panoramic floor-to-ceiling glass window with crisp architectural mullions
      const skyFill = isNoir ? 'rgba(20, 32, 52, 0.72)' : 'rgba(186, 218, 242, 0.58)';
      ctx.fillStyle = skyFill;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.lineTo(p2T.sx, p2T.sy);
      ctx.lineTo(p1T.sx, p1T.sy);
      ctx.closePath();
      ctx.fill();

      // City silhouette bars inside window
      const len = Math.max(Math.abs(seg.x2 - seg.x1), Math.abs(seg.y2 - seg.y1));
      ctx.strokeStyle = isNoir ? '#3F3F46' : '#71717A';
      ctx.lineWidth = 1.6;
      for (let i = 0; i <= len; i += 2) {
        const t = i / len;
        const bx = p1.sx + (p2.sx - p1.sx) * t;
        const by = p1.sy + (p2.sy - p1.sy) * t;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx, by - WALL_H);
        ctx.stroke();
      }
      // Top & bottom brass-trimmed window sill
      ctx.strokeStyle = isNoir ? '#D6B889' : '#52525B';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(p1T.sx, p1T.sy);
      ctx.lineTo(p2T.sx, p2T.sy);
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
      return;
    }

    if (seg.kind === 'glass') {
      ctx.fillStyle = isNoir ? 'rgba(148, 197, 228, 0.16)' : 'rgba(120, 165, 200, 0.22)';
      ctx.strokeStyle = isNoir ? '#52525B' : '#71717A';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.lineTo(p2T.sx, p2T.sy);
      ctx.lineTo(p1T.sx, p1T.sy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      return;
    }

    // Solid architectural stone/obsidian wall
    const wallFill =
      seg.axis === 'H'
        ? isNoir
          ? '#272A30'
          : '#E4E2DC'
        : isNoir
          ? '#1E2126'
          : '#D6D3CB';
    ctx.fillStyle = wallFill;
    ctx.strokeStyle = isNoir ? '#3A3E47' : '#A1A1AA';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(p1.sx, p1.sy);
    ctx.lineTo(p2.sx, p2.sy);
    ctx.lineTo(p2T.sx, p2T.sy);
    ctx.lineTo(p1T.sx, p1T.sy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Champagne-brass architectural crown molding
    ctx.strokeStyle = isNoir ? '#D6B889' : '#71717A';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(p1T.sx, p1T.sy);
    ctx.lineTo(p2T.sx, p2T.sy);
    ctx.stroke();
  }

  function drawAnimatedTileDoor(door: GridDoorSpec, ox: number, oy: number) {
    const open = doorOpenRatios.get(door.id) ?? 0;
    const doorH = WALL_H * 0.84;
    const p1 = gridToIso(door.x1, door.y1, ox, oy, 0);
    const p2 = gridToIso(door.x2, door.y2, ox, oy, 0);
    const p1Lintel = gridToIso(door.x1, door.y1, ox, oy, doorH);
    const p2Lintel = gridToIso(door.x2, door.y2, ox, oy, doorH);
    const p1Top = gridToIso(door.x1, door.y1, ox, oy, WALL_H);
    const p2Top = gridToIso(door.x2, door.y2, ox, oy, WALL_H);

    // Upper wall lintel above the doorway (strictly flush with adjacent walls!)
    ctx.fillStyle = isNoir ? '#272A30' : '#E4E2DC';
    ctx.strokeStyle = isNoir ? '#3A3E47' : '#A1A1AA';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p1Lintel.sx, p1Lintel.sy);
    ctx.lineTo(p2Lintel.sx, p2Lintel.sy);
    ctx.lineTo(p2Top.sx, p2Top.sy);
    ctx.lineTo(p1Top.sx, p1Top.sy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Door jamb pillars anchored strictly on the floor sill!
    const frameColor = isNoir ? '#D6B889' : '#3F3F46';
    ctx.strokeStyle = frameColor;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(p1.sx, p1.sy);
    ctx.lineTo(p1Lintel.sx, p1Lintel.sy);
    ctx.lineTo(p2Lintel.sx, p2Lintel.sy);
    ctx.lineTo(p2.sx, p2.sy);
    ctx.stroke();

    const glassFill = isNoir ? 'rgba(186, 218, 240, 0.28)' : 'rgba(130, 180, 215, 0.34)';

    if (door.kind === 'auto-sliding') {
      // Overhead motion sensor LED
      const mx = (p1Lintel.sx + p2Lintel.sx) * 0.5;
      const my = (p1Lintel.sy + p2Lintel.sy) * 0.5;
      ctx.fillStyle = open > 0.08 ? '#4ADE80' : '#D6B889';
      ctx.beginPath();
      ctx.arc(mx, my, 3.0, 0, Math.PI * 2);
      ctx.fill();

      // Two sliding glass leaves parting inside the exact 2-tile doorway opening (never sticking out!)
      const leafSpan = 0.48 * (1 - open * 0.85);
      // Left leaf: t from 0 to leafSpan
      const l1 = gridToIso(door.x1, door.y1, ox, oy, 0);
      const l2 = gridToIso(door.x1 + (door.x2 - door.x1) * leafSpan, door.y1 + (door.y2 - door.y1) * leafSpan, ox, oy, 0);
      // Right leaf: t from 1 - leafSpan to 1
      const r1 = gridToIso(
        door.x1 + (door.x2 - door.x1) * (1 - leafSpan),
        door.y1 + (door.y2 - door.y1) * (1 - leafSpan),
        ox,
        oy,
        0
      );
      const r2 = gridToIso(door.x2, door.y2, ox, oy, 0);

      for (const [a, b] of [
        [l1, l2],
        [r1, r2],
      ]) {
        ctx.fillStyle = glassFill;
        ctx.strokeStyle = frameColor;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.lineTo(b.sx, b.sy - doorH);
        ctx.lineTo(a.sx, a.sy - doorH);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    } else {
      // Manual Hinged Swing Door pivoting on left jamb (x1, y1) into the room (+Y)!
      const angle = open * 1.18; // 0..68 deg
      const span = Math.hypot(door.x2 - door.x1, door.y2 - door.y1) * 0.92;
      const tipGx = door.x1 + Math.cos(angle) * span;
      const tipGy = door.y1 + Math.sin(angle) * span;
      const tip = gridToIso(tipGx, tipGy, ox, oy, 0);

      ctx.fillStyle = isNoir ? 'rgba(139, 108, 76, 0.82)' : 'rgba(168, 134, 98, 0.88)';
      ctx.strokeStyle = frameColor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(tip.sx, tip.sy);
      ctx.lineTo(tip.sx, tip.sy - doorH);
      ctx.lineTo(p1.sx, p1.sy - doorH);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Brass pull handle
      const hx = p1.sx + (tip.sx - p1.sx) * 0.82;
      const hy = p1.sy + (tip.sy - p1.sy) * 0.82;
      ctx.strokeStyle = '#F5D8A8';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(hx, hy - doorH * 0.35);
      ctx.lineTo(hx, hy - doorH * 0.58);
      ctx.stroke();
    }
  }

  function drawWorkstation(ws: GridWorkstationSpec, ox: number, oy: number) {
    const isCarbon = ws.deskStyle === 'carbon';
    const topC = isCarbon ? (isNoir ? '#2F343D' : '#4B5563') : '#7C583B';
    const leftC = isCarbon ? (isNoir ? '#1F232A' : '#374151') : '#5B3E28';
    const rightC = isCarbon ? (isNoir ? '#262B33' : '#3F4756') : '#6A4930';
    // Desk body: 1.5 tiles wide x 0.72 tiles deep, height 13px
    drawIsoBox(ws.deskX - 0.72, ws.deskY - 0.34, ws.deskX + 0.72, ws.deskY + 0.34, 0, 13, ox, oy, topC, leftC, rightC);
    // Open aluminum laptop strictly resting ON top of the desk surface (z = 13..18)!
    drawIsoBox(ws.deskX - 0.24, ws.deskY - 0.16, ws.deskX + 0.24, ws.deskY + 0.14, 13, 14.5, ox, oy, '#D4D4D8', '#71717A', '#A1A1AA');
    // Laptop glowing screen
    const scrY = ws.facing === 'S' ? ws.deskY + 0.12 : ws.deskY - 0.14;
    const s1 = gridToIso(ws.deskX - 0.22, scrY, ox, oy, 14.5);
    const s2 = gridToIso(ws.deskX + 0.22, scrY, ox, oy, 14.5);
    ctx.fillStyle = isNoir ? '#38BDF8' : '#0284C7';
    ctx.strokeStyle = '#E4E4E7';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(s1.sx, s1.sy);
    ctx.lineTo(s2.sx, s2.sy);
    ctx.lineTo(s2.sx, s2.sy - 7.5);
    ctx.lineTo(s1.sx, s1.sy - 7.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  function stepSim(dt: number) {
    for (const a of actors) {
      if (a.state === 'WALKING') {
        const target = a.path[a.pathIdx];
        if (!target) {
          a.state = Math.hypot(a.x - a.homeX, a.y - a.homeY) < 0.3 ? 'SEATED' : 'PANTRY';
          a.timer = 4 + Math.random() * 5;
          continue;
        }
        const dx = target.x - a.x;
        const dy = target.y - a.y;
        const dist = Math.hypot(dx, dy);
        const speed = 2.6;
        if (dist < speed * dt) {
          a.x = target.x;
          a.y = target.y;
          a.pathIdx += 1;
          if (a.pathIdx >= a.path.length) {
            if (Math.hypot(a.x - a.homeX, a.y - a.homeY) < 0.4) {
              a.state = 'SEATED';
              a.speech = null;
              a.carryingCoffee = false;
              a.timer = 6 + Math.random() * 10;
            } else {
              a.state = 'PANTRY';
              a.timer = 3.5 + Math.random() * 3.0;
            }
          }
        } else {
          a.x += (dx / dist) * speed * dt;
          a.y += (dy / dist) * speed * dt;
        }
      } else {
        a.timer -= dt;
        if (a.timer <= 0) {
          if (a.state === 'PANTRY') {
            a.path = findGridPath(blueprint, a.x, a.y, a.homeX, a.homeY);
            a.pathIdx = 0;
            a.state = 'WALKING';
            a.carryingCoffee = true;
            a.speech = '커피 챙겨서 복귀합니다!';
          } else {
            const walkingNow = actors.filter((x) => x.state !== 'SEATED').length;
            if (walkingNow < 4) {
              const dest =
                Math.random() < 0.65
                  ? blueprint.pantry.espressoSpot
                  : { x: 5.8 + (Math.random() - 0.5) * 2, y: 5.5 };
              a.path = findGridPath(blueprint, a.x, a.y, dest.x, dest.y);
              a.pathIdx = 0;
              a.state = 'WALKING';
              a.speech = dest === blueprint.pantry.espressoSpot ? '탕비실 커피 한 잔 뽑으러 가요.' : '대회의실 확인하고 올게요.';
            } else {
              a.timer = 4 + Math.random() * 6;
            }
          }
        }
      }
    }

    // Smooth proximity-triggered doors
    for (const door of blueprint.doors) {
      let minD = Infinity;
      for (const a of actors) {
        if (a.state !== 'WALKING') continue;
        const d = Math.hypot(a.x - door.cx, a.y - door.cy);
        if (d < minD) minD = d;
      }
      const targetOpen = minD < 2.1 ? 1 : 0;
      const prev = doorOpenRatios.get(door.id) ?? 0;
      doorOpenRatios.set(door.id, prev + (targetOpen - prev) * Math.min(1, dt * 6));
    }
  }

  function render() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 1280;
    const h = canvas.clientHeight || 720;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = isNoir ? '#0A0B0D' : '#F4F4F2';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(camera.panX, camera.panY);

    // Center the 24x18 grid cleanly
    const ox = -65;
    const oy = -275;

    // 1. Floor Tiles (exact mathematical diamonds)
    for (let y = 0; y < blueprint.rows; y += 1) {
      for (let x = 0; x < blueprint.cols; x += 1) {
        const kind = blueprint.floors[y][x];
        if (kind === 'void') continue;
        const c = getFloorColors(kind, isNoir);
        const pN = gridToIso(x, y, ox, oy);
        const pE = gridToIso(x + 1, y, ox, oy);
        const pS = gridToIso(x + 1, y + 1, ox, oy);
        const pW = gridToIso(x, y + 1, ox, oy);
        ctx.fillStyle = (x + y) % 2 === 0 ? c.fill : c.accent;
        ctx.strokeStyle = c.stroke;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(pN.sx, pN.sy);
        ctx.lineTo(pE.sx, pE.sy);
        ctx.lineTo(pS.sx, pS.sy);
        ctx.lineTo(pW.sx, pW.sy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 2. Depth-sorted draw list (walls, doors, furniture, boardroom, pantry, 16 employees)
    type DrawCmd = { depth: number; draw: () => void };
    const queue: DrawCmd[] = [];

    // Walls & Doors
    for (const seg of blueprint.walls) {
      const midX = (seg.x1 + seg.x2) * 0.5;
      const midY = (seg.y1 + seg.y2) * 0.5;
      queue.push({
        depth: midX + midY - 0.15,
        draw: () => drawWallSegment(seg, ox, oy),
      });
    }

    // Grand Boardroom monolithic table
    const br = blueprint.boardroom;
    queue.push({
      depth: (br.x1 + br.x2) * 0.5 + (br.y1 + br.y2) * 0.5,
      draw: () => {
        drawIsoBox(
          br.x1,
          br.y1,
          br.x2,
          br.y2,
          0,
          13,
          ox,
          oy,
          isNoir ? '#DDD2BE' : '#EFEAE0',
          '#B7A689',
          '#9C8B6E'
        );
        // Brass center inlay strip
        drawIsoBox(br.x1 + 0.5, 3.42, br.x2 - 0.5, 3.58, 13, 13.8, ox, oy, '#D6B889', '#B8955E', '#A07E4A');
      },
    });

    // Grand Boardroom 16 chairs (STRICTLY inside boardroom floor!)
    for (const seat of br.seats) {
      queue.push({
        depth: seat.x + seat.y,
        draw: () => {
          const p = gridToIso(seat.x, seat.y, ox, oy, 0);
          const img = seat.facing === 'S' ? boardChairImg : chairNwImg;
          if (img.complete && img.naturalWidth > 0) {
            ctx.drawImage(img, p.sx - 13, p.sy - 21, 26, 26);
          } else {
            drawIsoBox(seat.x - 0.28, seat.y - 0.28, seat.x + 0.28, seat.y + 0.28, 0, 10, ox, oy, '#D4CFC4', '#9A9386', '#7F786C');
          }
        },
      });
    }

    // Espresso Pantry Counter & Machine
    const pa = blueprint.pantry;
    queue.push({
      depth: (pa.counterX1 + pa.counterX2) * 0.5 + (pa.counterY1 + pa.counterY2) * 0.5,
      draw: () => {
        drawIsoBox(pa.counterX1, pa.counterY1, pa.counterX2, pa.counterY2, 0, 16, ox, oy, '#3F3F46', '#18181B', '#27272A');
        const ep = gridToIso(20.6, 11.75, ox, oy, 16);
        if (espressoImg.complete && espressoImg.naturalWidth > 0) {
          ctx.drawImage(espressoImg, ep.sx - 15, ep.sy - 24, 30, 30);
        }
      },
    });

    // 16 Workstations (Desks + Chairs)
    for (const ws of blueprint.workstations) {
      queue.push({
        depth: ws.deskX + ws.deskY,
        draw: () => drawWorkstation(ws, ox, oy),
      });
      queue.push({
        depth: ws.chairX + ws.chairY - 0.05,
        draw: () => {
          const cp = gridToIso(ws.chairX, ws.chairY, ox, oy, 0);
          const img = ws.facing === 'S' ? chairSeImg : chairNwImg;
          if (img.complete && img.naturalWidth > 0) {
            ctx.drawImage(img, cp.sx - 13, cp.sy - 22, 26, 26);
          }
        },
      });
    }

    // 16 NB3 Employees
    for (const a of actors) {
      queue.push({
        depth: a.x + a.y + 0.05,
        draw: () => {
          const p = gridToIso(a.x, a.y, ox, oy, 0);
          const suffix = a.state === 'WALKING' ? '-walk' : a.facing === 'N' ? '-seated-back' : '-seated';
          const img = sprites.get(`${a.spriteKey}${suffix}`) ?? sprites.get(a.spriteKey);
          // Ground shadow
          ctx.fillStyle = 'rgba(0,0,0,0.32)';
          ctx.beginPath();
          ctx.ellipse(p.sx, p.sy, 10, 5, 0, 0, Math.PI * 2);
          ctx.fill();

          if (img && img.complete && img.naturalWidth > 0) {
            const bob = a.state === 'WALKING' ? Math.abs(Math.sin(performance.now() * 0.012)) * 2.5 : 0;
            ctx.drawImage(img, p.sx - 18, p.sy - 40 - bob, 36, 44);
          }

          // Name badge
          ctx.font = '600 9px Inter, sans-serif';
          const tw = ctx.measureText(a.name).width + 10;
          ctx.fillStyle = 'rgba(15, 17, 21, 0.84)';
          ctx.beginPath();
          ctx.roundRect(p.sx - tw * 0.5, p.sy - 52, tw, 13, 6);
          ctx.fill();
          ctx.fillStyle = '#F4F4F5';
          ctx.textAlign = 'center';
          ctx.fillText(a.name, p.sx, p.sy - 42.5);

          // Speech bubble
          if (a.speech) {
            ctx.font = '600 9.5px Inter, sans-serif';
            const sw = ctx.measureText(a.speech).width + 14;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
            ctx.strokeStyle = 'rgba(24, 24, 27, 0.25)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(p.sx - sw * 0.5, p.sy - 71, sw, 16, 7);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#18181B';
            ctx.fillText(a.speech, p.sx, p.sy - 60);
          }
        },
      });
    }

    queue.sort((a, b) => a.depth - b.depth);
    for (const item of queue) item.draw();

    // Architectural iNVTRY brand mark on Boardroom wall
    const logoP = gridToIso(11, 3.2, ox, oy, 26);
    ctx.save();
    ctx.font = '800 13px Inter, sans-serif';
    ctx.fillStyle = isNoir ? '#D6B889' : '#27272A';
    ctx.textAlign = 'center';
    ctx.fillText('iNVTRY', logoP.sx - 6, logoP.sy);
    ctx.restore();

    ctx.restore();
  }

  function loop(now: number) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    stepSim(dt);
    render();
    rafId = requestAnimationFrame(loop);
  }
  rafId = requestAnimationFrame(loop);

  return {
    setNoir(noir: boolean) {
      isNoir = noir;
    },
    setCamera(cam: Partial<PrototypeCameraState>) {
      if (typeof cam.panX === 'number') camera.panX = cam.panX;
      if (typeof cam.panY === 'number') camera.panY = cam.panY;
      if (typeof cam.zoom === 'number') camera.zoom = cam.zoom;
      options.onCameraChange?.({ ...camera });
    },
    focusPreset(preset) {
      if (preset === 'ALL') {
        camera.panX = 0;
        camera.panY = 15;
        camera.zoom = 1.0;
      } else if (preset === 'BOARDROOM') {
        camera.panX = 95;
        camera.panY = 140;
        camera.zoom = 2.4;
      } else if (preset === 'DOORS') {
        camera.panX = -25;
        camera.panY = 10;
        camera.zoom = 2.4;
      } else if (preset === 'DESKS') {
        camera.panX = -225;
        camera.panY = 85;
        camera.zoom = 2.4;
      } else if (preset === 'PANTRY') {
        camera.panX = -135;
        camera.panY = -125;
        camera.zoom = 2.3;
      }
      options.onCameraChange?.({ ...camera });
    },
    getCamera: () => ({ ...camera }),
    destroy() {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
