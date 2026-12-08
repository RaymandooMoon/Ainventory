/**
 * Dual-Skin Isometric Office Canvas Renderer (`Variant C: 16-Bit Pixel-Art Tycoon` & `Variant D: 2.5D Clay Diorama`).
 * Faithfully renders Stitch Variant C & Variant D architectural cutaway walls, panoramic windows,
 * glass interior partitions, dual-monitor workstations with chairs, 3D garment racks & mannequins,
 * Grand Boardroom table & whiteboards, Espresso & ARO Trophy lounge, potted plants, high-craft
 * chibi/clay characters, and collision-free nameplates & popups.
 */

import type {
  DevHqLocale,
  DevHqSkinMode,
  OfficeSimCamera,
  OfficeSimState,
  SimActor,
  SimPopup,
} from './devHqTypes';
import {
  GRID_COLS,
  GRID_ROWS,
  HALF_TILE_H,
  HALF_TILE_W,
  OFFICE_ROOMS,
  worldToScreen,
} from './officeSimEngine';
import {
  BOARDROOM_CENTER_UV,
  STAGE_TILE_COLS,
  STAGE_TILE_ROWS,
  computeStageTransform,
  getActorDeskAnchor,
  getCachedLaptopImage,
  getCachedOfficeChairImage,
  getCachedSpriteImage,
  getCachedStageImage,
  getCachedStageTileImage,
  resolveActorStagePose,
  stageUVToScreen,
  type DeskSeatAnchor,
} from './officeStageAssets';
import {
  drawStageFurnitureOccluder,
  getStageFurnitureOccluders,
  sortUnifiedDepthQueue,
  type FurnitureOccluderDef,
} from './officeDepthLayering';
import {
  drawActorPersonalDeskProps,
  drawBoardroomHoloProjection,
  drawEspressoMachineSteam,
  drawWorkstationMonitorScreen,
} from './officeWorkstationRenderer';
import { renderIsometricModularHqCanvas } from './isometricModularHqRenderer';
import {
  createDefaultWeatherState,
  drawOfficeWeatherAndLightingOverlay,
  type DevHqWeatherState,
} from './officeWeatherShadowOverlay';

const HAIR_HEX: Record<string, string> = {
  'obsidian-silver-streak': '#252830',
  'obsidian-black': '#1D1E24',
  'silver-ash': '#A1A1AA',
  'deep-chestnut': '#5B3A29',
  'warm-espresso': '#442C20',
  'graphite-grey': '#52525B',
  'midnight-navy-tint': '#1E293B',
  'dark-walnut': '#3F2E23',
  'deep-espresso-charcoal': '#2C2624',
  'platinum-ash': '#D4D4D8',
  'smoky-taupe': '#78716C',
  'ink-slate': '#334155',
  'warm-chestnut-ash': '#6D4C3D',
  'silver-graphite': '#94A3B8',
  'salt-and-pepper-steel': '#64748B',
};

const OUTFIT_HEX: Record<string, string> = {
  'charcoal-double-breasted-blazer': '#2B3442',
  'ivory-lapel-trench-blazer': '#EAE4DA',
  'charcoal-mockneck-atelier-blazer': '#2A2B30',
  'linen-ivory-draped-cardigan': '#E5DFD4',
  'slate-utility-overshirt': '#4A596B',
  'monochrome-knit-polo': '#3F3F46',
  'jet-black-high-collar-jacket': '#1B202A',
  'heather-grey-hooded-workshirt': '#6E7480',
  'pinstripe-graphite-waistcoat': '#364152',
  'stone-grey-merino-crewneck': '#7C766E',
  'structured-midnight-turtleneck-suit': '#222938',
  'monochrome-bomber-over-mockneck': '#3A4350',
  'light-stone-tailored-jacket': '#D7D0C4',
  'slate-cardigan-over-crisp-shirt': '#4E5866',
  'charcoal-mandarin-collar-vest': '#303744',
  'double-breasted-onyx-suit': '#1F2026',
};

const POTTED_PLANT_TILES: ReadonlyArray<[number, number]> = [
  [1, 1],
  [7, 1],
  [10, 1],
  [15, 1],
  [1, 10],
  [18, 10],
  [18, 16],
  [7, 16],
  [15, 16],
];

interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  return a.x < b.x + b.w + 4 && a.x + a.w + 4 > b.x && a.y < b.y + b.h + 2 && a.y + a.h + 2 > b.y;
}

function placeNonOverlappingRect(desired: LabelRect, placed: LabelRect[]): LabelRect {
  const candidate = { ...desired };
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (!placed.some((p) => rectsOverlap(candidate, p))) {
      placed.push(candidate);
      return candidate;
    }
    candidate.y -= desired.h + 4;
  }
  placed.push(candidate);
  return candidate;
}

function drawIsoDiamond(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  hw: number,
  hh: number,
  fill: string,
  stroke?: string,
  lineWidth = 1
) {
  ctx.beginPath();
  ctx.moveTo(sx, sy - hh);
  ctx.lineTo(sx + hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx - hw, sy);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function drawIsoBox(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  hw: number,
  hh: number,
  heightPx: number,
  topColor: string,
  leftColor: string,
  rightColor: string,
  strokeColor?: string
) {
  // Left face
  ctx.beginPath();
  ctx.moveTo(sx - hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx, sy + hh - heightPx);
  ctx.lineTo(sx - hw, sy - heightPx);
  ctx.closePath();
  ctx.fillStyle = leftColor;
  ctx.fill();
  if (strokeColor) {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Right face
  ctx.beginPath();
  ctx.moveTo(sx + hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx, sy + hh - heightPx);
  ctx.lineTo(sx + hw, sy - heightPx);
  ctx.closePath();
  ctx.fillStyle = rightColor;
  ctx.fill();
  if (strokeColor) {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Top face
  drawIsoDiamond(ctx, sx, sy - heightPx, hw, hh, topColor, strokeColor);
}

function resolveTileFill(
  tx: number,
  ty: number,
  skin: DevHqSkinMode
): { fill: string; stroke: string } {
  const room = OFFICE_ROOMS.find((r) => tx >= r.x1 && tx <= r.x2 && ty >= r.y1 && ty <= r.y2);
  const checker = (tx + ty) % 2 === 0;
  const plank = tx % 2 === 0;

  if (skin === 'pixel-tycoon') {
    if (!room) {
      // Warm oatmeal corridor tiles matching Stitch Variant C
      return {
        fill: checker ? '#E8E1D3' : '#DFD7C7',
        stroke: 'rgba(110, 96, 78, 0.2)',
      };
    }
    if (room.floorTone === 'boardroom') {
      return { fill: checker ? '#DFE8EE' : '#D5E1E8', stroke: 'rgba(72, 96, 112, 0.22)' };
    }
    if (room.id === 'ENGINE_CORE') {
      // Dark architectural 3D Atelier studio floor matching Stitch Variant C right-hand wardrobe studio
      return { fill: checker ? '#4F555E' : '#474D56', stroke: 'rgba(20, 24, 30, 0.36)' };
    }
    if (room.floorTone === 'exec') {
      return { fill: plank ? '#D5B895' : '#CCA982', stroke: 'rgba(104, 76, 46, 0.24)' };
    }
    if (room.floorTone === 'cto') {
      return { fill: checker ? '#EAEAEF' : '#E1E1E8', stroke: 'rgba(72, 74, 86, 0.18)' };
    }
    if (room.floorTone === 'lounge') {
      return { fill: plank ? '#CFAF89' : '#C5A27B', stroke: 'rgba(92, 68, 42, 0.25)' };
    }
    return { fill: plank ? '#DFC7A9' : '#D6BC9B', stroke: 'rgba(102, 78, 52, 0.22)' };
  }

  // Variant D: 2.5D Porcelain-Clay & Sunlit Wood Architectural Diorama matching Stitch Variant D
  if (!room) {
    return {
      fill: checker ? '#EDE8DF' : '#E7E1D6',
      stroke: 'rgba(29, 29, 31, 0.06)',
    };
  }
  if (room.floorTone === 'boardroom') {
    return { fill: '#F4F1EA', stroke: 'rgba(29, 29, 31, 0.07)' };
  }
  if (room.id === 'ENGINE_CORE' || room.floorTone === 'lounge') {
    return { fill: plank ? '#DFD3C2' : '#D8CBB8', stroke: 'rgba(92, 74, 52, 0.1)' };
  }
  if (room.floorTone === 'cto') {
    return { fill: '#F1EEE8', stroke: 'rgba(29, 29, 31, 0.06)' };
  }
  return { fill: plank ? '#EFE8DC' : '#EAE2D5', stroke: 'rgba(92, 74, 52, 0.08)' };
}

function drawCutawayPerimeterAndPartitions(
  ctx: CanvasRenderingContext2D,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode
) {
  const z = camera.zoom;
  const wallH = (skin === 'pixel-tycoon' ? 46 : 42) * z;
  const hw = HALF_TILE_W * z;
  const hh = HALF_TILE_H * z;
  const isPixel = skin === 'pixel-tycoon';

  // Back-Right Perimeter Wall (ty = 0) with panoramic studio windows
  for (let tx = 0; tx < GRID_COLS; tx += 1) {
    const p = worldToScreen(tx, 0, 0, camera, vpW, vpH);
    const hasWindow = (tx >= 2 && tx <= 6) || (tx >= 11 && tx <= 14) || (tx >= 18 && tx <= 21);
    drawIsoBox(
      ctx,
      p.sx,
      p.sy,
      hw * 0.96,
      hh * 0.96,
      wallH,
      isPixel ? '#F7F3EB' : '#2C2D32',
      isPixel ? '#CFC5B4' : '#3E4047',
      isPixel ? '#EAE2D5' : '#ECE7DE',
      isPixel ? '#4E4439' : 'rgba(29,29,31,0.16)'
    );

    if (hasWindow) {
      // Glowing daylight window pane on inner right face
      ctx.beginPath();
      ctx.moveTo(p.sx + hw * 0.12, p.sy + hh * 0.85 - wallH * 0.24);
      ctx.lineTo(p.sx + hw * 0.86, p.sy + hh * 0.14 - wallH * 0.24);
      ctx.lineTo(p.sx + hw * 0.86, p.sy + hh * 0.14 - wallH * 0.78);
      ctx.lineTo(p.sx + hw * 0.12, p.sy + hh * 0.85 - wallH * 0.78);
      ctx.closePath();
      ctx.fillStyle = isPixel ? '#CBE3F4' : '#DCE9F2';
      ctx.fill();
      ctx.strokeStyle = isPixel ? '#64748B' : '#94A3B8';
      ctx.lineWidth = Math.max(1, 1.1 * z);
      ctx.stroke();
    }
  }

  // Back-Left Perimeter Wall (tx = 0) with tall panoramic windows
  for (let ty = 1; ty < GRID_ROWS; ty += 1) {
    const p = worldToScreen(0, ty, 0, camera, vpW, vpH);
    const hasWindow = (ty >= 2 && ty <= 6) || (ty >= 11 && ty <= 15);
    drawIsoBox(
      ctx,
      p.sx,
      p.sy,
      hw * 0.96,
      hh * 0.96,
      wallH,
      isPixel ? '#F7F3EB' : '#2C2D32',
      isPixel ? '#DDD4C5' : '#E5DFD5',
      isPixel ? '#CFC5B4' : '#3A3C42',
      isPixel ? '#4E4439' : 'rgba(29,29,31,0.16)'
    );

    if (hasWindow) {
      ctx.beginPath();
      ctx.moveTo(p.sx - hw * 0.86, p.sy + hh * 0.14 - wallH * 0.24);
      ctx.lineTo(p.sx - hw * 0.12, p.sy + hh * 0.85 - wallH * 0.24);
      ctx.lineTo(p.sx - hw * 0.12, p.sy + hh * 0.85 - wallH * 0.78);
      ctx.lineTo(p.sx - hw * 0.86, p.sy + hh * 0.14 - wallH * 0.78);
      ctx.closePath();
      ctx.fillStyle = isPixel ? '#C2DDF0' : '#D6E5F0';
      ctx.fill();
      ctx.strokeStyle = isPixel ? '#64748B' : '#94A3B8';
      ctx.lineWidth = Math.max(1, 1.1 * z);
      ctx.stroke();
    }
  }

  // Interior Low Cutaway Glass & Drywall Partitions separating major wings (leaves doorways at corridors)
  const drawLowDivider = (tx1: number, ty1: number, tx2: number, ty2: number, glass = true) => {
    const a = worldToScreen(tx1, ty1, 0, camera, vpW, vpH);
    const b = worldToScreen(tx2, ty2, 0, camera, vpW, vpH);
    const h = (glass ? 22 : 18) * z;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.lineTo(b.sx, b.sy - h);
    ctx.lineTo(a.sx, a.sy - h);
    ctx.closePath();
    ctx.fillStyle = glass
      ? isPixel
        ? 'rgba(186, 214, 232, 0.34)'
        : 'rgba(220, 232, 240, 0.42)'
      : isPixel
        ? 'rgba(232, 224, 210, 0.88)'
        : 'rgba(242, 238, 231, 0.9)';
    ctx.fill();
    ctx.strokeStyle = isPixel ? '#5A5046' : 'rgba(40, 42, 48, 0.38)';
    ctx.lineWidth = Math.max(1.2, 1.6 * z);
    ctx.stroke();

    // Top architectural rail cap
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy - h);
    ctx.lineTo(b.sx, b.sy - h);
    ctx.strokeStyle = isPixel ? '#3E362E' : '#2C2D32';
    ctx.lineWidth = Math.max(1.8, 2.4 * z);
    ctx.stroke();
    ctx.restore();
  };

  // Boardroom / Executive divider & CTO / Finance wing dividers
  drawLowDivider(7.6, 1, 7.6, 4.4, true);
  drawLowDivider(1, 4.6, 3.6, 4.6, true);
  drawLowDivider(9.6, 1, 9.6, 7.2, true);
  drawLowDivider(16.6, 1, 16.6, 7.2, false);
  drawLowDivider(1, 9.5, 7.4, 9.5, true);
  drawLowDivider(9.6, 9.5, 15.5, 9.5, true);
}

function drawPottedPlant(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode
) {
  const z = camera.zoom;
  const p = worldToScreen(tx, ty, 0, camera, vpW, vpH);
  const isPixel = skin === 'pixel-tycoon';

  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  ctx.beginPath();
  ctx.ellipse(p.sx, p.sy, 8 * z, 4 * z, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ceramic pot
  drawIsoBox(
    ctx,
    p.sx,
    p.sy,
    6.5 * z,
    3.5 * z,
    7 * z,
    isPixel ? '#D6CFC4' : '#FAF8F5',
    isPixel ? '#A89F92' : '#E2DDD5',
    isPixel ? '#BEB5A8' : '#EEEAE2',
    isPixel ? '#3E362E' : 'rgba(29,29,31,0.16)'
  );

  // Lush foliage clusters
  const greens = isPixel ? ['#2E7D32', '#43A047', '#66BB6A'] : ['#4A6B49', '#5E825C', '#7BA078'];
  const offsets: ReadonlyArray<[number, number, number]> = [
    [-4, -12, 5.5],
    [4, -11, 5.2],
    [0, -16, 6.2],
  ];
  offsets.forEach(([ox, oy, r], idx) => {
    ctx.beginPath();
    ctx.arc(p.sx + ox * z, p.sy + oy * z, r * z, 0, Math.PI * 2);
    ctx.fillStyle = greens[idx % greens.length];
    ctx.fill();
    if (isPixel) {
      ctx.strokeStyle = '#1B4332';
      ctx.lineWidth = Math.max(0.8, 1 * z);
      ctx.stroke();
    }
  });
}

function drawOfficeChair(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  z: number,
  skin: DevHqSkinMode
) {
  const isPixel = skin === 'pixel-tycoon';
  // Chair base wheel cross
  ctx.strokeStyle = '#3F3F46';
  ctx.lineWidth = Math.max(1, 1.4 * z);
  ctx.beginPath();
  ctx.moveTo(sx - 5 * z, sy);
  ctx.lineTo(sx + 5 * z, sy);
  ctx.moveTo(sx, sy - 2.5 * z);
  ctx.lineTo(sx, sy + 2.5 * z);
  ctx.stroke();

  // Seat cushion & backrest
  ctx.fillStyle = isPixel ? '#3B4252' : '#4A4B52';
  ctx.beginPath();
  ctx.ellipse(sx, sy - 4.5 * z, 6.5 * z, 3.6 * z, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isPixel ? '#2E3440' : '#35363B';
  ctx.beginPath();
  ctx.roundRect(sx - 5 * z, sy - 13 * z, 10 * z, 8 * z, 3 * z);
  ctx.fill();
}

function drawSpecialRoomProps(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode,
  locale: DevHqLocale
) {
  const z = camera.zoom;
  const isPixel = skin === 'pixel-tycoon';

  // 1. Grand Boardroom Circular Glass Table + 6 Swivel Chairs + Wall Whiteboard (tx=4, ty=2.5)
  const tablePos = worldToScreen(4, 2.5, 0, camera, vpW, vpH);

  // Back-wall whiteboard with strategy chart bars
  const wbPos = worldToScreen(5.2, 0.35, 0, camera, vpW, vpH);
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = isPixel ? '#334155' : '#94A3B8';
  ctx.lineWidth = Math.max(1.2, 1.6 * z);
  ctx.beginPath();
  ctx.roundRect(wbPos.sx - 20 * z, wbPos.sy - 36 * z, 40 * z, 22 * z, 3 * z);
  ctx.fill();
  ctx.stroke();
  // Mini bar chart on whiteboard
  const bars = [
    ['#3B82F6', 7],
    ['#10B981', 12],
    ['#F59E0B', 9],
    ['#6366F1', 14],
  ] as const;
  bars.forEach(([col, h], idx) => {
    ctx.fillStyle = col;
    ctx.fillRect(wbPos.sx - 13 * z + idx * 7 * z, wbPos.sy - 18 * z - h * z, 4.5 * z, h * z);
  });
  ctx.restore();

  // Concentric terrazzo ring in Variant D
  if (!isPixel) {
    ctx.save();
    ctx.setLineDash([4 * z, 4 * z]);
    ctx.strokeStyle = 'rgba(29, 29, 31, 0.18)';
    ctx.lineWidth = 1.4 * z;
    ctx.beginPath();
    ctx.ellipse(tablePos.sx, tablePos.sy, 86 * z, 43 * z, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Conference chairs around table
  const chairAngles = [-2.5, -1.6, -0.7, 0.5, 1.5, 2.5];
  for (const ang of chairAngles) {
    const cx = tablePos.sx + Math.cos(ang) * 62 * z;
    const cy = tablePos.sy + Math.sin(ang) * 30 * z;
    drawOfficeChair(ctx, cx, cy, z * 0.9, skin);
  }

  // Table pedestal shadow + pedestal
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.ellipse(tablePos.sx, tablePos.sy + 2 * z, 52 * z, 24 * z, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#3F3F46';
  ctx.fillRect(tablePos.sx - 6 * z, tablePos.sy - 12 * z, 12 * z, 14 * z);

  // Frosted Glass Tabletop
  ctx.beginPath();
  ctx.ellipse(tablePos.sx, tablePos.sy - 12 * z, 54 * z, 26 * z, 0, 0, Math.PI * 2);
  ctx.fillStyle = isPixel ? 'rgba(182, 214, 232, 0.92)' : 'rgba(130, 134, 142, 0.86)';
  ctx.fill();
  ctx.strokeStyle = isPixel ? '#334155' : 'rgba(255,255,255,0.68)';
  ctx.lineWidth = isPixel ? 2 : 1.5;
  ctx.stroke();
  // Specular highlight arc
  ctx.beginPath();
  ctx.ellipse(tablePos.sx - 12 * z, tablePos.sy - 16 * z, 22 * z, 9 * z, -0.15, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fill();

  // Boardroom Quorum Badge
  ctx.save();
  ctx.font = `700 ${Math.max(9.5, Math.round(10.5 * z))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  const qText = state.boardVote.active
    ? locale === 'ko'
      ? '회의 진행 중'
      : 'Meeting Live'
    : locale === 'ko'
      ? '대회의실'
      : 'Boardroom';
  const qw = ctx.measureText(qText).width + 16 * z;
  ctx.fillStyle = '#18181B';
  ctx.beginPath();
  ctx.roundRect(tablePos.sx - qw * 0.5, tablePos.sy - 44 * z, qw, 19 * z, 9.5 * z);
  ctx.fill();
  ctx.fillStyle = '#F5F5F7';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(qText, tablePos.sx, tablePos.sy - 34.5 * z);
  ctx.restore();

  // 2. 3D Wardrobe & Vision Atelier: Twin Clothing Racks + Fashion Mannequins (tx=10.5..12.2, ty=6)
  const drawGarmentRack = (rtx: number, rty: number, colors: readonly string[]) => {
    const rp = worldToScreen(rtx, rty, 0, camera, vpW, vpH);
    // Metal frame legs & crossbar
    ctx.strokeStyle = isPixel ? '#CBD5E1' : '#52525B';
    ctx.lineWidth = Math.max(1.5, 2.2 * z);
    ctx.beginPath();
    ctx.moveTo(rp.sx - 16 * z, rp.sy);
    ctx.lineTo(rp.sx - 16 * z, rp.sy - 26 * z);
    ctx.lineTo(rp.sx + 16 * z, rp.sy - 32 * z);
    ctx.lineTo(rp.sx + 16 * z, rp.sy - 6 * z);
    ctx.stroke();

    // Hanging garments
    colors.forEach((col, i) => {
      const gx = rp.sx - 11 * z + i * 7.5 * z;
      const gy = rp.sy - 26 * z - i * 1.4 * z;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.roundRect(gx, gy, 6.2 * z, 16 * z, 2 * z);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    });
  };

  drawGarmentRack(
    10.4,
    5.8,
    isPixel ? ['#34D399', '#F472B6', '#60A5FA', '#FBBF24'] : ['#D8D0C4', '#9CA3AF', '#4B5563', '#E7E2D8']
  );
  drawGarmentRack(
    11.8,
    6.4,
    isPixel ? ['#38BDF8', '#A78BFA', '#FB7185'] : ['#C7BEB0', '#78716C', '#27272A']
  );

  // Studio Mannequin on circular stand
  const manPos = worldToScreen(13.2, 6.1, 0, camera, vpW, vpH);
  ctx.fillStyle = '#E5E7EB';
  ctx.beginPath();
  ctx.ellipse(manPos.sx, manPos.sy, 8 * z, 4 * z, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isPixel ? '#F5F5F4' : '#E7E2D8';
  ctx.beginPath();
  ctx.roundRect(manPos.sx - 4 * z, manPos.sy - 24 * z, 8 * z, 15 * z, 3 * z);
  ctx.fill();
  ctx.fillStyle = '#38BDF8';
  ctx.fillRect(manPos.sx - 3 * z, manPos.sy - 20 * z, 6 * z, 9 * z);

  // 3. Twin Cloud Server Towers (tx=22, ty=4.3 & 5.4)
  for (const syTile of [4.3, 5.5]) {
    const srvPos = worldToScreen(22, syTile, 0, camera, vpW, vpH);
    drawIsoBox(
      ctx,
      srvPos.sx,
      srvPos.sy,
      15 * z,
      8 * z,
      36 * z,
      '#3F3F46',
      '#18181B',
      '#27272A',
      '#09090B'
    );
    const pulse = Math.sin(state.elapsedSec * 5 + syTile) > 0;
    ctx.fillStyle = pulse ? '#22C55E' : '#15803D';
    ctx.fillRect(srvPos.sx - 6 * z, srvPos.sy - 28 * z, 3 * z, 2.5 * z);
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(srvPos.sx - 6 * z, srvPos.sy - 22 * z, 3 * z, 2.5 * z);
    ctx.fillStyle = '#22C55E';
    ctx.fillRect(srvPos.sx - 6 * z, srvPos.sy - 16 * z, 3 * z, 2.5 * z);
  }

  // 4. Espresso Lounge Counter + Chrome Espresso Machine + Bar Stools + ARO Trophy Cabinet
  const cafePos = worldToScreen(21, 11.4, 0, camera, vpW, vpH);
  drawIsoBox(
    ctx,
    cafePos.sx,
    cafePos.sy,
    30 * z,
    15 * z,
    18 * z,
    isPixel ? '#D6B996' : '#E9E2D7',
    isPixel ? '#7A512D' : '#BFA990',
    isPixel ? '#94653B' : '#CEBA9F',
    isPixel ? '#3B2613' : 'rgba(29,29,31,0.18)'
  );
  // Chrome Espresso Machine
  drawIsoBox(
    ctx,
    cafePos.sx - 7 * z,
    cafePos.sy - 18 * z,
    9 * z,
    5 * z,
    11 * z,
    '#E2E8F0',
    '#64748B',
    '#94A3B8',
    '#1E293B'
  );
  // Bar stools in front of espresso bar
  for (let i = 0; i < 3; i += 1) {
    const stool = worldToScreen(19.6, 11 + i * 1.1, 0, camera, vpW, vpH);
    ctx.fillStyle = '#4A3525';
    ctx.fillRect(stool.sx - 1.5 * z, stool.sy - 9 * z, 3 * z, 9 * z);
    ctx.fillStyle = isPixel ? '#A6754B' : '#C9B8A3';
    ctx.beginPath();
    ctx.ellipse(stool.sx, stool.sy - 9 * z, 6 * z, 3.2 * z, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // ARO Golden Kudos Trophy Cabinet (tx=22, ty=13.5)
  const trophyPos = worldToScreen(22, 13.5, 0, camera, vpW, vpH);
  drawIsoBox(
    ctx,
    trophyPos.sx,
    trophyPos.sy,
    18 * z,
    9 * z,
    24 * z,
    isPixel ? '#A6784B' : '#D9CCB9',
    isPixel ? '#6E4B2A' : '#B5A58F',
    isPixel ? '#8A6038' : '#C6B7A2',
    isPixel ? '#3B2613' : 'rgba(29,29,31,0.18)'
  );
  // 3 Gleaming Golden ARO Kudos Trophies
  [-6, 0, 6].forEach((ox) => {
    ctx.fillStyle = '#EAB308';
    ctx.beginPath();
    ctx.arc(trophyPos.sx + ox * z, trophyPos.sy - 29 * z, 3.2 * z, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#CA8A04';
    ctx.fillRect(trophyPos.sx + (ox - 1.5) * z, trophyPos.sy - 26 * z, 3 * z, 3 * z);
  });

  // 5. Lush Potted Indoor Plants at Room Corners
  for (const [ptx, pty] of POTTED_PLANT_TILES) {
    drawPottedPlant(ctx, ptx, pty, camera, vpW, vpH, skin);
  }
}

function drawDeskWorkstation(
  ctx: CanvasRenderingContext2D,
  actor: SimActor,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode
) {
  const [stx, sty] = actor.leader.character.seatTile;
  const [dtx, dty] = actor.leader.character.deskTile;
  const seatP = worldToScreen(stx, sty, 0, camera, vpW, vpH);
  const p = worldToScreen(dtx, dty, 0, camera, vpW, vpH);
  const z = camera.zoom;
  const isPixel = skin === 'pixel-tycoon';

  // Swivel chair at employee's workstation seat
  drawOfficeChair(ctx, seatP.sx, seatP.sy, z * 0.92, skin);

  // Desk soft floor shadow
  ctx.fillStyle = 'rgba(0,0,0,0.14)';
  drawIsoDiamond(ctx, p.sx, p.sy + 2 * z, 22 * z, 11 * z, 'rgba(0,0,0,0.13)');

  // Isometric Wood / Porcelain Desk
  drawIsoBox(
    ctx,
    p.sx,
    p.sy,
    21 * z,
    10.5 * z,
    13 * z,
    isPixel ? '#C19363' : '#EAE4DA',
    isPixel ? '#7D5836' : '#C9C0B3',
    isPixel ? '#9B7047' : '#D8D0C4',
    isPixel ? '#3B2818' : 'rgba(29,29,31,0.16)'
  );

  // Dual Angled Monitors + Keyboard Pad
  const isActive = actor.state === 'TYPING_AT_DESK' || actor.state === 'FEVER_BURST';
  const screenGlow = isActive ? '#60A5FA' : '#94A3B8';

  // Monitor stands
  ctx.fillStyle = '#334155';
  ctx.fillRect(p.sx - 6 * z, p.sy - 16 * z, 2.5 * z, 4 * z);
  ctx.fillRect(p.sx + 4 * z, p.sy - 15 * z, 2.5 * z, 4 * z);

  // Left monitor
  ctx.fillStyle = '#18181B';
  ctx.beginPath();
  ctx.roundRect(p.sx - 13 * z, p.sy - 25 * z, 12 * z, 9 * z, 1.5 * z);
  ctx.fill();
  ctx.fillStyle = screenGlow;
  ctx.fillRect(p.sx - 12 * z, p.sy - 24 * z, 10 * z, 6.8 * z);
  // Mini code lines on screen
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillRect(p.sx - 11 * z, p.sy - 22.5 * z, 6 * z, 1.2 * z);
  ctx.fillRect(p.sx - 11 * z, p.sy - 20 * z, 8 * z, 1.2 * z);

  // Right monitor
  ctx.fillStyle = '#18181B';
  ctx.beginPath();
  ctx.roundRect(p.sx + 1 * z, p.sy - 23.5 * z, 10 * z, 8 * z, 1.5 * z);
  ctx.fill();
  ctx.fillStyle = isActive ? '#34D399' : '#94A3B8';
  ctx.fillRect(p.sx + 2 * z, p.sy - 22.5 * z, 8 * z, 6 * z);

  // Keyboard & coffee mug prop
  ctx.fillStyle = '#27272A';
  ctx.fillRect(p.sx - 5 * z, p.sy - 12.5 * z, 8 * z, 2.5 * z);
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(p.sx + 7 * z, p.sy - 14 * z, 3 * z, 3.5 * z);
}

function drawEmployeeCharacter(
  ctx: CanvasRenderingContext2D,
  actor: SimActor,
  isSelected: boolean,
  elapsedSec: number,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode
) {
  const z = camera.zoom;
  const isPixel = skin === 'pixel-tycoon';
  const isWalking =
    actor.state === 'WALKING_TO_PEER' ||
    actor.state === 'WALKING_TO_BOARDROOM' ||
    (actor.subPhase !== 'ACTIVE' &&
      (actor.state === 'ARO_KUDOS_VISIT' ||
        actor.state === 'ESPRESSO_BREAK' ||
        actor.state === 'PEER_DIALOGUE'));
  const isTyping = actor.state === 'TYPING_AT_DESK' || actor.state === 'FEVER_BURST';

  const bounce = isWalking
    ? Math.abs(Math.sin(elapsedSec * 11 + actor.leader.draftOrder)) * 4
    : isTyping
      ? Math.sin(elapsedSec * 14 + actor.leader.draftOrder) * 1.2
      : 0;

  const pos = worldToScreen(actor.tx, actor.ty, bounce, camera, vpW, vpH);
  const hairColor = HAIR_HEX[actor.leader.character.avatarStyle.hairTone] || '#1D1E24';
  const outfitColor = OUTFIT_HEX[actor.leader.character.avatarStyle.outfit] || '#2B3442';
  const accessory = actor.leader.character.avatarStyle.accessory;
  const hairStyle = actor.leader.character.avatarStyle.hairStyle;
  const hasLongHair = hairStyle.includes('bob') || hairStyle.includes('lob') || hairStyle.includes('ponytail');

  const groundPos = worldToScreen(actor.tx, actor.ty, 0, camera, vpW, vpH);

  // Fever Burst or Selection Ring on Floor
  if (actor.state === 'FEVER_BURST') {
    ctx.save();
    ctx.strokeStyle = '#F59E0B';
    ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
    ctx.lineWidth = 2 * z;
    ctx.beginPath();
    ctx.ellipse(groundPos.sx, groundPos.sy, 17 * z, 8.5 * z, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  if (isSelected) {
    ctx.save();
    ctx.strokeStyle = '#111827';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.lineWidth = 2.2 * z;
    ctx.beginPath();
    ctx.ellipse(groundPos.sx, groundPos.sy, 16 * z, 8 * z, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Contact shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
  ctx.beginPath();
  ctx.ellipse(groundPos.sx, groundPos.sy, 10 * z, 5 * z, 0, 0, Math.PI * 2);
  ctx.fill();

  if (isPixel) {
    // High-Craft 16-Bit Kairosoft Chibi Sprite
    const px = Math.max(1.4, 2.05 * z);
    const cx = Math.round(pos.sx);
    const cy = Math.round(pos.sy);
    const legSwing = isWalking ? Math.round(Math.sin(elapsedSec * 14 + actor.leader.draftOrder) * 2 * px) : 0;
    const armOffset = isTyping ? Math.round(Math.sin(elapsedSec * 18 + actor.leader.draftOrder) * 1 * px) : 0;

    // Legs & Shoes
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(cx - 3.2 * px, cy - 4.2 * px + legSwing, 2.5 * px, 4.2 * px);
    ctx.fillRect(cx + 0.8 * px, cy - 4.2 * px - legSwing, 2.5 * px, 4.2 * px);

    // Back hair for bob/ponytail
    if (hasLongHair) {
      ctx.fillStyle = hairColor;
      ctx.fillRect(cx - 6 * px, cy - 20 * px, 12 * px, 9 * px);
    }

    // Torso / Tailored Outfit + Arms
    ctx.fillStyle = '#18181B';
    ctx.fillRect(cx - 5.6 * px, cy - 12.6 * px, 11.2 * px, 9 * px);
    ctx.fillStyle = outfitColor;
    ctx.fillRect(cx - 4.6 * px, cy - 11.6 * px, 9.2 * px, 7.4 * px);
    // Crisp white shirt collar & dark tie
    ctx.fillStyle = '#FAFAFA';
    ctx.fillRect(cx - 1.8 * px, cy - 11.6 * px, 3.6 * px, 3.2 * px);
    ctx.fillStyle = '#18181B';
    ctx.fillRect(cx - 0.6 * px, cy - 10.6 * px, 1.2 * px, 4 * px);
    // Animated hands
    ctx.fillStyle = '#FAD7BE';
    ctx.fillRect(cx - 5.8 * px, cy - 8.2 * px + armOffset, 1.8 * px, 2 * px);
    ctx.fillRect(cx + 4 * px, cy - 8.2 * px - armOffset, 1.8 * px, 2 * px);

    // Rounded Chibi Head
    ctx.fillStyle = '#18181B';
    ctx.fillRect(cx - 5.4 * px, cy - 22.6 * px, 10.8 * px, 10.4 * px);
    ctx.fillRect(cx - 6.2 * px, cy - 21.4 * px, 12.4 * px, 8 * px);
    ctx.fillStyle = '#FAD7BE';
    ctx.fillRect(cx - 4.6 * px, cy - 21.4 * px, 9.2 * px, 8.6 * px);
    ctx.fillRect(cx - 5.4 * px, cy - 20.4 * px, 10.8 * px, 6.4 * px);

    // Rosy cheeks
    ctx.fillStyle = '#F2A79B';
    ctx.fillRect(cx - 4.4 * px, cy - 15.6 * px, 1.5 * px, 1 * px);
    ctx.fillRect(cx + 2.9 * px, cy - 15.6 * px, 1.5 * px, 1 * px);

    // Sculpted Hair & Bangs
    ctx.fillStyle = hairColor;
    ctx.fillRect(cx - 5.4 * px, cy - 23.8 * px, 10.8 * px, 4.4 * px);
    ctx.fillRect(cx - 6 * px, cy - 21.6 * px, 2.2 * px, 4.6 * px);
    ctx.fillRect(cx + 3.8 * px, cy - 21.6 * px, 2.2 * px, 4.6 * px);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(cx - 3 * px, cy - 22.6 * px, 4 * px, 1 * px);

    // Expressive eyes with specular catchlight
    ctx.fillStyle = '#18181B';
    ctx.fillRect(cx - 2.8 * px, cy - 17.6 * px, 1.6 * px, 2.2 * px);
    ctx.fillRect(cx + 1.2 * px, cy - 17.6 * px, 1.6 * px, 2.2 * px);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cx - 2.6 * px, cy - 17.4 * px, 0.7 * px, 0.8 * px);
    ctx.fillRect(cx + 1.4 * px, cy - 17.4 * px, 0.7 * px, 0.8 * px);

    if (accessory.includes('glasses') || accessory.includes('frames')) {
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = Math.max(1, 0.9 * z);
      ctx.strokeRect(cx - 3.8 * px, cy - 18.2 * px, 3.4 * px, 2.8 * px);
      ctx.strokeRect(cx + 0.4 * px, cy - 18.2 * px, 3.4 * px, 2.8 * px);
    } else if (accessory.includes('headphones')) {
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(cx - 6.8 * px, cy - 19.6 * px, 1.6 * px, 4.2 * px);
      ctx.fillRect(cx + 5.2 * px, cy - 19.6 * px, 1.6 * px, 4.2 * px);
    }
  } else {
    // Variant D: 2.5D Studio-Lit Porcelain Clay Figurine
    const cx = pos.sx;
    const cy = pos.sy;

    // Back hair volume
    if (hasLongHair) {
      ctx.fillStyle = hairColor;
      ctx.beginPath();
      ctx.roundRect(cx - 10.5 * z, cy - 35 * z, 21 * z, 15 * z, 8 * z);
      ctx.fill();
    }

    // Rounded clay torso & tailored collar
    ctx.fillStyle = outfitColor;
    ctx.beginPath();
    ctx.roundRect(cx - 8.5 * z, cy - 22.5 * z, 17 * z, 19.5 * z, 7.5 * z);
    ctx.fill();
    ctx.strokeStyle = 'rgba(29,29,31,0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Inner collar highlight
    ctx.fillStyle = '#FAFAFA';
    ctx.beginPath();
    ctx.moveTo(cx - 3.2 * z, cy - 22.5 * z);
    ctx.lineTo(cx, cy - 16.5 * z);
    ctx.lineTo(cx + 3.2 * z, cy - 22.5 * z);
    ctx.closePath();
    ctx.fill();

    // Porcelain clay head with warm radial lighting
    const headGrad = ctx.createRadialGradient(
      cx - 3 * z,
      cy - 33 * z,
      1.5 * z,
      cx,
      cy - 30 * z,
      11 * z
    );
    headGrad.addColorStop(0, '#FCE4D1');
    headGrad.addColorStop(0.75, '#F2CEB4');
    headGrad.addColorStop(1, '#DCB193');
    ctx.fillStyle = headGrad;
    ctx.beginPath();
    ctx.arc(cx, cy - 30 * z, 10 * z, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(29,29,31,0.12)';
    ctx.stroke();

    // Sculpted clay hair cap
    ctx.fillStyle = hairColor;
    ctx.beginPath();
    ctx.arc(cx, cy - 32.5 * z, 10.2 * z, Math.PI * 0.96, Math.PI * 2.04);
    ctx.fill();

    // Clay eyes & subtle glasses
    ctx.fillStyle = '#1D1D1F';
    ctx.beginPath();
    ctx.arc(cx - 3.3 * z, cy - 29 * z, 1.3 * z, 0, Math.PI * 2);
    ctx.arc(cx + 3.3 * z, cy - 29 * z, 1.3 * z, 0, Math.PI * 2);
    ctx.fill();

    if (accessory.includes('glasses') || accessory.includes('frames')) {
      ctx.strokeStyle = '#52525B';
      ctx.lineWidth = Math.max(0.9, 1 * z);
      ctx.beginPath();
      ctx.arc(cx - 3.3 * z, cy - 29 * z, 2.8 * z, 0, Math.PI * 2);
      ctx.arc(cx + 3.3 * z, cy - 29 * z, 2.8 * z, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Miniature Stamina Bar beneath character
  const stamRatio = Math.max(0.08, Math.min(1, actor.stamina / actor.leader.character.stats.staminaMax));
  const barW = 24 * z;
  const barH = Math.max(3, 3.5 * z);
  const bx = groundPos.sx - barW * 0.5;
  const by = groundPos.sy + 5 * z;
  ctx.fillStyle = 'rgba(24, 24, 27, 0.72)';
  ctx.beginPath();
  ctx.roundRect(bx, by, barW, barH, 2);
  ctx.fill();
  ctx.fillStyle = stamRatio > 0.35 ? '#16A34A' : '#EA580C';
  ctx.beginPath();
  ctx.roundRect(bx + 0.5, by + 0.5, (barW - 1) * stamRatio, barH - 1, 2);
  ctx.fill();
}

function drawCollisionFreeOverlays(
  ctx: CanvasRenderingContext2D,
  actors: readonly SimActor[],
  popups: readonly SimPopup[],
  selectedActorId: string,
  locale: DevHqLocale,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
) {
  const z = camera.zoom;
  const placed: LabelRect[] = [];

  // Prioritize selected actor & 3 executives first so their labels stay right above their heads
  const prioritized = [...actors].sort((a, b) => {
    const scoreA = (a.id === selectedActorId ? 100 : 0) + (a.leader.isExecutive ? 50 : 0);
    const scoreB = (b.id === selectedActorId ? 100 : 0) + (b.leader.isExecutive ? 50 : 0);
    return scoreB - scoreA;
  });

  // 1. Overhead Nameplate Pills (collision-avoided!)
  ctx.save();
  ctx.font = `600 ${Math.max(9.5, Math.round(10 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
  for (const actor of prioritized) {
    const pos = worldToScreen(actor.tx, actor.ty, 0, camera, vpW, vpH);
    const isSelected = actor.id === selectedActorId;
    const tagText = actor.leader.isExecutive
      ? `${actor.leader.nickname} (${actor.leader.officeOrWing} · ${actor.leader.votingWeight.toFixed(1)}x)`
      : actor.leader.nickname;
    const tw = ctx.measureText(tagText).width + 12 * z;
    const th = 16.5 * z;
    const rect = placeNonOverlappingRect(
      {
        x: pos.sx - tw * 0.5,
        y: pos.sy - 56 * z,
        w: tw,
        h: th,
      },
      placed
    );

    const isCeo = actor.id === 'exec-ceo';
    ctx.fillStyle = isCeo || isSelected ? '#18181B' : 'rgba(255, 255, 255, 0.94)';
    ctx.strokeStyle = isCeo || isSelected ? '#18181B' : 'rgba(29, 29, 31, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 8 * z);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isCeo || isSelected ? '#FFFFFF' : '#1D1D1F';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
  }
  ctx.restore();

  // 2. Clean Speech Bubbles (max 2 visible simultaneously, collision-free)
  let drawnBubbles = 0;
  for (const actor of prioritized) {
    const text = locale === 'ko' ? actor.bubbleTextKo : actor.bubbleTextEn;
    if (!text || drawnBubbles >= 2) continue;
    drawnBubbles += 1;

    const pos = worldToScreen(actor.tx, actor.ty, 0, camera, vpW, vpH);
    ctx.save();
    ctx.font = `600 ${Math.max(9.5, Math.round(10 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
    const bw = ctx.measureText(text).width + 16 * z;
    const bh = 20 * z;
    const rect = placeNonOverlappingRect(
      {
        x: pos.sx - bw * 0.5,
        y: pos.sy - 80 * z,
        w: bw,
        h: bh,
      },
      placed
    );

    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 9 * z);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    ctx.restore();
  }

  // 3. Floating +TECH / +DESIGN / +AUDIT / KUDOS +1 Popups (max 3 visible, collision-free)
  for (const p of popups.slice(-3)) {
    const t = Math.min(1, p.ageSec / p.ttlSec);
    const alpha = t < 0.72 ? 1 : 1 - (t - 0.72) / 0.28;
    const rise = 24 * (1 - Math.pow(1 - t, 3));
    const pos = worldToScreen(p.tx, p.ty, 46 + rise, camera, vpW, vpH);

    let bg = '#EFF6FF';
    let fg = '#1D4ED8';
    if (p.kind === 'KUDOS') {
      bg = '#ECFDF5';
      fg = '#047857';
    } else if (p.kind === 'DESIGN') {
      bg = '#F5EFE6';
      fg = '#785A32';
    } else if (p.kind === 'AUDIT') {
      bg = '#F1F5F9';
      fg = '#0F172A';
    }

    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.font = `700 ${Math.max(9.5, Math.round(10 * z))}px -apple-system, BlinkMacSystemFont, sans-serif`;
    const pw = ctx.measureText(p.label).width + 12 * z;
    const ph = 17.5 * z;
    const rect = placeNonOverlappingRect(
      {
        x: pos.sx - pw * 0.5,
        y: pos.sy - ph,
        w: pw,
        h: ph,
      },
      placed
    );

    ctx.fillStyle = bg;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 5 * z);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.label, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    ctx.restore();
  }
}

function renderStitchIllustratedStage(
  ctx: CanvasRenderingContext2D,
  stageImg: HTMLImageElement,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode,
  locale: DevHqLocale,
  selectedActorId: string
): void {
  const isPixel = skin === 'pixel-tycoon';
  const z = Math.max(0.75, Math.min(1.6, camera.zoom));

  // Seamless studio backdrop matching Stitch's outer perimeter tone
  ctx.fillStyle = isPixel ? '#D1C5B3' : '#DFD8CC';
  ctx.fillRect(0, 0, vpW, vpH);

  // 1. Crisp 8-Tile (4x2) 2K Ultra-HD Monitor-Free Office Stage (4096x2288 effective resolution)
  const tf = computeStageTransform(camera, vpW, vpH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Draw stitched 4K base first so any tile still loading never flickers
  ctx.drawImage(stageImg, tf.drawX, tf.drawY, tf.drawW, tf.drawH);

  // Overlay each of the 8 native 2K tiles (4 cols x 2 rows) for razor-sharp zoom clarity
  const tileDrawW = tf.drawW / STAGE_TILE_COLS;
  const tileDrawH = tf.drawH / STAGE_TILE_ROWS;
  for (let row = 0; row < STAGE_TILE_ROWS; row += 1) {
    for (let col = 0; col < STAGE_TILE_COLS; col += 1) {
      const tileImg = getCachedStageTileImage(skin, row, col);
      if (!tileImg) continue;
      const tx = tf.drawX + col * tileDrawW;
      const ty = tf.drawY + row * tileDrawH;
      // Slight 0.6px bleed prevents subpixel hairline gaps between adjacent tiles
      ctx.drawImage(tileImg, tx, ty, tileDrawW + 0.6, tileDrawH + 0.6);
    }
  }

  // 2. Grand Boardroom 18.0x Quorum Pill & Animated Roll-Call Ring
  const boardCenter = stageUVToScreen(BOARDROOM_CENTER_UV[skin], camera, vpW, vpH);

  const placed: LabelRect[] = [];
  ctx.save();
  ctx.font = `700 ${Math.max(10, Math.round(11 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
  const qText = state.boardVote.active
    ? locale === 'ko'
      ? '● 회의 진행 중'
      : '● Meeting Live'
    : locale === 'ko'
      ? '● 대회의실'
      : '● Boardroom';
  const qw = ctx.measureText(qText).width + 16 * z;
  const qh = 20 * z;
  const qRect = placeNonOverlappingRect(
    {
      x: boardCenter.sx - qw * 0.5,
      y: boardCenter.sy - 36 * z,
      w: qw,
      h: qh,
    },
    placed
  );
  ctx.fillStyle = 'rgba(24, 24, 27, 0.92)';
  ctx.beginPath();
  ctx.roundRect(qRect.x, qRect.y, qRect.w, qRect.h, 10 * z);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(qText, qRect.x + qRect.w * 0.5, qRect.y + qRect.h * 0.5);
  ctx.restore();

  // 3. Wave 2 Unified Isometric Y-Sorting Pass:
  //    Monitors + 16 Multi-Pose Actors + Separated Furniture Occluders + Stitch Personal Desk Props
  const actorEntries = state.actors.map((actor) => {
    const pose = resolveActorStagePose(actor, state.actors, skin);
    const uv = { u: pose.u, v: pose.v };
    const basePos = stageUVToScreen(uv, camera, vpW, vpH);
    const isMoving =
      actor.state === 'WALKING_TO_PEER' ||
      actor.state === 'WALKING_TO_BOARDROOM' ||
      (actor.subPhase !== 'ACTIVE' &&
        (actor.state === 'ARO_KUDOS_VISIT' ||
          actor.state === 'ESPRESSO_BREAK' ||
          actor.state === 'PEER_DIALOGUE'));
    const isWorking =
      actor.state === 'WORKING_TASK' ||
      actor.state === 'TYPING_AT_DESK' ||
      actor.state === 'PEER_DIALOGUE' ||
      actor.state === 'COUNCIL_VOTE';
    const isSeated =
      actor.state === 'IDLE_AT_DESK' ||
      actor.state === 'WORKING_TASK' ||
      actor.state === 'TYPING_AT_DESK' ||
      actor.state === 'COUNCIL_VOTE';
    const isIdle = actor.state === 'IDLE_AT_DESK';
    return {
      actor,
      uv,
      facingLeft: pose.facingLeft,
      backView: Boolean(pose.backView),
      deskInFront: Boolean(pose.deskInFront),
      basePos,
      isMoving,
      isWorking,
      isSeated,
      isIdle,
    };
  });

  type ActorEntry = (typeof actorEntries)[number];
  type UnifiedRenderItem =
    | { kind: 'monitor'; sortV: number; tieBreaker: 0; actor: SimActor; anchor: DeskSeatAnchor }
    | { kind: 'actor'; sortV: number; tieBreaker: 1; entry: ActorEntry }
    | { kind: 'occluder'; sortV: number; tieBreaker: 2; occluder: FurnitureOccluderDef }
    | { kind: 'prop'; sortV: number; tieBreaker: 3; actor: SimActor; anchor: DeskSeatAnchor }
    | { kind: 'boardroom-holo'; sortV: number; tieBreaker: 3 };

  const unifiedItems: UnifiedRenderItem[] = [
    {
      kind: 'boardroom-holo',
      sortV: BOARDROOM_CENTER_UV[skin].v + 0.012,
      tieBreaker: 3,
    },
  ];

  for (const occluder of getStageFurnitureOccluders(skin)) {
    unifiedItems.push({
      kind: 'occluder',
      sortV: occluder.sortV,
      tieBreaker: 2,
      occluder,
    });
  }

  for (const entry of actorEntries) {
    const anchor = getActorDeskAnchor(entry.actor.id, skin);
    unifiedItems.push({
      kind: 'monitor',
      sortV: anchor.monitorV,
      tieBreaker: 0,
      actor: entry.actor,
      anchor,
    });
    unifiedItems.push({
      kind: 'actor',
      sortV: entry.uv.v,
      tieBreaker: 1,
      entry,
    });
    unifiedItems.push({
      kind: 'prop',
      sortV: anchor.deskInFront ? anchor.monitorV + 0.024 : anchor.monitorV + 0.008,
      tieBreaker: 3,
      actor: entry.actor,
      anchor,
    });
  }

  const depthSortedQueue = sortUnifiedDepthQueue(unifiedItems);
  const actorScreenMap = new Map<string, { sx: number; sy: number }>();
  const charScale = Math.max(0.35, tf.scale * 1.04);
  const chairImg = getCachedOfficeChairImage(skin);

  for (const renderItem of depthSortedQueue) {
    if (renderItem.kind === 'monitor') {
      drawWorkstationMonitorScreen(
        ctx,
        renderItem.actor,
        renderItem.anchor,
        camera,
        vpW,
        vpH,
        tf.scale,
        state.elapsedSec,
        skin
      );
      continue;
    }
    if (renderItem.kind === 'occluder') {
      drawStageFurnitureOccluder(ctx, stageImg, renderItem.occluder, camera, vpW, vpH, isPixel);
      continue;
    }
    if (renderItem.kind === 'prop') {
      drawActorPersonalDeskProps(
        ctx,
        renderItem.actor,
        renderItem.anchor,
        state,
        camera,
        vpW,
        vpH,
        tf.scale,
        skin
      );
      continue;
    }
    if (renderItem.kind === 'boardroom-holo') {
      drawBoardroomHoloProjection(ctx, state, camera, vpW, vpH, tf.scale, skin);
      if (state.boardVote.active) {
        const pulseR = (38 + Math.sin(state.elapsedSec * 5) * 4) * tf.scale * 1.4;
        ctx.save();
        ctx.strokeStyle = '#18181B';
        ctx.fillStyle = 'rgba(24, 24, 27, 0.12)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.ellipse(boardCenter.sx, boardCenter.sy, pulseR * 1.35, pulseR * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      continue;
    }

    const {
      actor,
      facingLeft,
      backView,
      deskInFront,
      basePos,
      isMoving,
      isWorking,
      isSeated,
      isIdle,
    } = renderItem.entry;
    const isSelected = actor.id === selectedActorId;
    const isVoting = actor.state === 'COUNCIL_VOTE';
    const bounce = isMoving
      ? Math.abs(Math.sin(state.elapsedSec * 11 + actor.leader.draftOrder)) * 4.2 * charScale
      : isWorking && !isVoting
        ? Math.sin(state.elapsedSec * 13 + actor.leader.draftOrder) * 0.85 * charScale
        : 0; // Calm seated standby when IDLE_AT_DESK
    const cx = basePos.sx;
    const cy = basePos.sy - bounce;
    actorScreenMap.set(actor.id, { sx: cx, sy: cy });

    const hairColor = HAIR_HEX[actor.leader.character.avatarStyle.hairTone] || '#1D1E24';
    const outfitColor = OUTFIT_HEX[actor.leader.character.avatarStyle.outfit] || '#2B3442';
    const accessory = actor.leader.character.avatarStyle.accessory;
    const hairStyle = actor.leader.character.avatarStyle.hairStyle;
    const hasLongHair =
      hairStyle.includes('bob') || hairStyle.includes('lob') || hairStyle.includes('ponytail');

    // Selection or Active-Work Floor Halo
    if (isSelected || isMoving || isWorking) {
      ctx.save();
      ctx.strokeStyle = isSelected ? '#18181B' : isMoving ? '#16A34A' : 'rgba(22, 163, 74, 0.55)';
      ctx.fillStyle = isSelected
        ? 'rgba(255, 255, 255, 0.36)'
        : isMoving
          ? 'rgba(22, 163, 74, 0.14)'
          : 'rgba(22, 163, 74, 0.08)';
      ctx.lineWidth = isSelected ? 1.8 : 1.4;
      ctx.beginPath();
      ctx.ellipse(basePos.sx, basePos.sy + 3 * charScale, 14 * charScale, 6.4 * charScale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Grounded elliptical contact shadow (softer when seated in chair)
    ctx.save();
    ctx.fillStyle = isPixel ? 'rgba(0, 0, 0, 0.22)' : 'rgba(29, 29, 31, 0.16)';
    ctx.beginPath();
    ctx.ellipse(
      basePos.sx,
      basePos.sy + 2.5 * charScale,
      (isSeated ? 10.0 : 11.5) * charScale,
      (isSeated ? 4.4 : 5.0) * charScale,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();

    // Primary High-Craft Sprite: seated facing actual desk monitor (rear-3/4 for NW/NE desks, front-3/4 for SE/SW desks)
    const desiredPose = isSeated ? (backView ? 'seated-back' : 'seated') : 'walk';
    const stitchSprite = getCachedSpriteImage(actor.leader.nickname, skin, desiredPose);
    if (stitchSprite) {
      const baseH = isSeated ? (isPixel ? 42 : 44) : isPixel ? 47 : 49;
      const spriteH = baseH * charScale * (isSelected ? 1.06 : 1.0);
      const aspect = Math.min(1.15, Math.max(0.32, stitchSprite.naturalWidth / Math.max(1, stitchSprite.naturalHeight)));
      const spriteW = spriteH * aspect;
      const breathScaleY = isIdle
        ? 1 + Math.sin(state.elapsedSec * 1.7 + actor.leader.draftOrder * 0.9) * 0.012
        : 1;
      const tilt = isMoving
        ? Math.sin(state.elapsedSec * 11 + actor.leader.draftOrder) * 0.065
        : isWorking && !isVoting
          ? (facingLeft ? -0.035 : 0.035) + Math.sin(state.elapsedSec * 13 + actor.leader.draftOrder) * 0.018
          : isVoting && actor.voteCastWeight > 0
            ? -0.055
            : 0;
      const seatSinkY = isSeated ? (deskInFront ? 9.5 : 7.5) * charScale : 3.0 * charScale;

      // 1) Draw seated/walking Stitch character sprite
      ctx.save();
      if (isSeated && deskInFront) {
        // Hide legs & lower waist behind the tabletop surface for front-facing desks (e.g. Gavel, Anchor, Mirror)
        const clipBottomY = basePos.sy - 5.2 * charScale;
        ctx.beginPath();
        ctx.rect(
          cx - spriteW * 0.9,
          cy - spriteH * 1.35,
          spriteW * 1.8,
          Math.max(4, clipBottomY - (cy - spriteH * 1.35))
        );
        ctx.clip();
      }
      ctx.translate(cx, cy + seatSinkY);
      if (tilt !== 0) ctx.rotate(tilt);
      ctx.scale(facingLeft ? -1 : 1, breathScaleY);
      ctx.imageSmoothingEnabled = !isPixel;
      ctx.drawImage(stitchSprite, -spriteW * 0.5, -spriteH, spriteW, spriteH);
      ctx.restore();

      // 2) For rear-facing seated staff ONLY (backView === true), overlay just the ergonomic chair
      //    backrest cushion over their lower back — never draw a duplicate chair base/wheels or
      //    a rear chair on front-facing staff (stage already renders the real floor chair).
      if (isSeated && !isMoving && backView && chairImg && chairImg.naturalHeight > 0) {
        const chairFlipX = facingLeft ? 1 : -1;
        const chairH = (isPixel ? 33 : 35) * charScale;
        const chairW = chairH * (chairImg.naturalWidth / chairImg.naturalHeight);
        const chairX = basePos.sx + (facingLeft ? 2.4 : -2.4) * charScale;
        const chairY = basePos.sy + 11.4 * charScale;
        ctx.save();
        ctx.translate(chairX, chairY);
        ctx.scale(chairFlipX, 1);
        // Clip strictly to the upper backrest mesh/cushion so wheels never duplicate the stage chair
        ctx.beginPath();
        ctx.rect(chairW * 0.02, -chairH * 0.95, chairW * 0.48, chairH * 0.48);
        ctx.clip();
        ctx.imageSmoothingEnabled = !isPixel;
        ctx.drawImage(chairImg, -chairW * 0.5, -chairH, chairW, chairH);
        ctx.restore();
      }

      // 4) Every employee carries their sleek personal Stitch laptop when walking around HQ
      //    and opens it in front of them at the Grand Boardroom table
      if (isMoving || !isSeated) {
        const carryImg = getCachedLaptopImage(skin, 'carry');
        if (carryImg && carryImg.naturalHeight > 0) {
          const lw = (isPixel ? 13 : 14) * charScale;
          const lh = lw / (carryImg.naturalWidth / carryImg.naturalHeight);
          ctx.save();
          ctx.translate(
            cx + (facingLeft ? -6.2 : 6.2) * charScale,
            cy + seatSinkY - spriteH * 0.36
          );
          ctx.rotate((facingLeft ? -0.35 : 0.35) + tilt * 0.6);
          ctx.scale(facingLeft ? -1 : 1, 1);
          ctx.imageSmoothingEnabled = !isPixel;
          ctx.drawImage(carryImg, -lw * 0.5, -lh * 0.5, lw, lh);
          ctx.restore();
        }
      } else if (isVoting) {
        const boardLaptop = getCachedLaptopImage(skin, backView ? 'open-screen' : 'open-back');
        if (boardLaptop && boardLaptop.naturalHeight > 0) {
          const lw = (isPixel ? 17 : 18) * charScale;
          const lh = lw / (boardLaptop.naturalWidth / boardLaptop.naturalHeight);
          ctx.save();
          ctx.translate(
            cx + (facingLeft ? -9.5 : 9.5) * charScale,
            cy + seatSinkY - spriteH * 0.28
          );
          ctx.scale(facingLeft ? 1 : -1, 1);
          ctx.imageSmoothingEnabled = !isPixel;
          ctx.drawImage(boardLaptop, -lw * 0.5, -lh * 0.5, lw, lh);
          ctx.restore();
        }
      }

      // Subtle active-work monitor glow when executing a real operational task
      if (isWorking && !isVoting && isSeated) {
        const glowX = cx + (facingLeft ? -11 : 11) * charScale;
        const glowY = cy - spriteH * 0.42;
        const pulse = 0.22 + Math.sin(state.elapsedSec * 6 + actor.leader.draftOrder) * 0.08;
        ctx.save();
        const grad = ctx.createRadialGradient(glowX, glowY, 1, glowX, glowY, 13 * charScale);
        grad.addColorStop(0, `rgba(34, 197, 94, ${pulse.toFixed(2)})`);
        grad.addColorStop(1, 'rgba(34, 197, 94, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(glowX, glowY, 13 * charScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      actorScreenMap.set(`${actor.id}:top`, {
        sx: cx,
        sy: cy + seatSinkY - spriteH * breathScaleY - 2 * charScale,
      });
      continue;
    }

    if (isPixel) {
      // Real 16-Bit Kairosoft Chibi Full-Body Character
      const px = Math.max(1.35, 1.95 * charScale);
      const rx = Math.round(cx);
      const ry = Math.round(cy);
      const stride = isMoving
        ? Math.round(Math.sin(state.elapsedSec * 14 + actor.leader.draftOrder) * 2.4 * px)
        : 0;
      const armMotion = isWorking && !isVoting
        ? Math.round(Math.sin(state.elapsedSec * 16 + actor.leader.draftOrder) * 1.2 * px)
        : isMoving
          ? Math.round(Math.cos(state.elapsedSec * 14 + actor.leader.draftOrder) * 1.6 * px)
          : 0;
      const seatedDrop = isMoving ? 0 : 1.8 * px;

      // Articulated Legs & Shoes (standing/striding when moving, tucked seated at desk)
      ctx.fillStyle = '#1E293B';
      if (isMoving) {
        ctx.fillRect(rx - 3.2 * px, ry - 4.6 * px + stride, 2.6 * px, 4.8 * px);
        ctx.fillRect(rx + 0.7 * px, ry - 4.6 * px - stride, 2.6 * px, 4.8 * px);
      } else {
        ctx.fillRect(rx - 3.4 * px, ry - 2.6 * px, 2.8 * px, 2.6 * px);
        ctx.fillRect(rx + 0.6 * px, ry - 2.6 * px, 2.8 * px, 2.6 * px);
      }

      const bodyY = ry + seatedDrop;

      // Back hair for bob/ponytail
      if (hasLongHair) {
        ctx.fillStyle = hairColor;
        ctx.fillRect(rx - 6 * px, bodyY - 20.5 * px, 12 * px, 9.2 * px);
      }

      // Tailored Monochrome Suit / Blazer Torso
      ctx.fillStyle = '#18181B';
      ctx.fillRect(rx - 5.6 * px, bodyY - 12.8 * px, 11.2 * px, 9.2 * px);
      ctx.fillStyle = outfitColor;
      ctx.fillRect(rx - 4.6 * px, bodyY - 11.8 * px, 9.2 * px, 7.6 * px);
      // Crisp shirt collar & tie
      ctx.fillStyle = '#FAFAFA';
      ctx.fillRect(rx - 1.8 * px, bodyY - 11.8 * px, 3.6 * px, 3.2 * px);
      ctx.fillStyle = '#18181B';
      ctx.fillRect(rx - 0.6 * px, bodyY - 10.8 * px, 1.2 * px, 4 * px);

      // Articulated Arms & Hands (calm when idle, typing when working, swinging when walking, raised when voting)
      ctx.fillStyle = '#FAD7BE';
      if (isVoting && actor.voteCastWeight > 0) {
        ctx.fillRect(rx - 5.8 * px, bodyY - 8.2 * px, 1.8 * px, 2 * px);
        ctx.fillRect(rx + 4.2 * px, bodyY - 16.5 * px, 2.0 * px, 4.5 * px);
      } else {
        ctx.fillRect(rx - 5.8 * px, bodyY - 8.2 * px + armMotion, 1.8 * px, 2.1 * px);
        ctx.fillRect(rx + 4.0 * px, bodyY - 8.2 * px - armMotion, 1.8 * px, 2.1 * px);
      }

      // Rounded Chibi Head
      ctx.fillStyle = '#18181B';
      ctx.fillRect(rx - 5.4 * px, bodyY - 22.8 * px, 10.8 * px, 10.4 * px);
      ctx.fillRect(rx - 6.2 * px, bodyY - 21.6 * px, 12.4 * px, 8 * px);
      ctx.fillStyle = '#FAD7BE';
      ctx.fillRect(rx - 4.6 * px, bodyY - 21.6 * px, 9.2 * px, 8.6 * px);
      ctx.fillRect(rx - 5.4 * px, bodyY - 20.6 * px, 10.8 * px, 6.4 * px);

      // Soft cheeks
      ctx.fillStyle = '#F2A79B';
      ctx.fillRect(rx - 4.4 * px, bodyY - 15.8 * px, 1.5 * px, 1 * px);
      ctx.fillRect(rx + 2.9 * px, bodyY - 15.8 * px, 1.5 * px, 1 * px);

      // Sculpted Hair & Bangs
      ctx.fillStyle = hairColor;
      ctx.fillRect(rx - 5.4 * px, bodyY - 24.0 * px, 10.8 * px, 4.4 * px);
      ctx.fillRect(rx - 6.0 * px, bodyY - 21.8 * px, 2.2 * px, 4.6 * px);
      ctx.fillRect(rx + 3.8 * px, bodyY - 21.8 * px, 2.2 * px, 4.6 * px);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(rx - 3.0 * px, bodyY - 22.8 * px, 4 * px, 1 * px);

      // Expressive eyes
      ctx.fillStyle = '#18181B';
      ctx.fillRect(rx - 2.8 * px, bodyY - 17.8 * px, 1.6 * px, 2.2 * px);
      ctx.fillRect(rx + 1.2 * px, bodyY - 17.8 * px, 1.6 * px, 2.2 * px);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(rx - 2.6 * px, bodyY - 17.6 * px, 0.7 * px, 0.8 * px);
      ctx.fillRect(rx + 1.4 * px, bodyY - 17.6 * px, 0.7 * px, 0.8 * px);

      if (accessory.includes('glasses') || accessory.includes('frames')) {
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = Math.max(1, 0.9 * charScale);
        ctx.strokeRect(rx - 3.8 * px, bodyY - 18.4 * px, 3.4 * px, 2.8 * px);
        ctx.strokeRect(rx + 0.4 * px, bodyY - 18.4 * px, 3.4 * px, 2.8 * px);
      } else if (accessory.includes('headphones')) {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(rx - 6.8 * px, bodyY - 19.8 * px, 1.6 * px, 4.2 * px);
        ctx.fillRect(rx + 5.2 * px, bodyY - 19.8 * px, 1.6 * px, 4.2 * px);
      }
    } else {
      // Real 2.5D Studio-Lit Porcelain Clay Full-Body Figurine
      const s = charScale;
      const stride = isMoving
        ? Math.sin(state.elapsedSec * 13 + actor.leader.draftOrder) * 3.8 * s
        : 0;
      const armSwing = isMoving
        ? Math.cos(state.elapsedSec * 13 + actor.leader.draftOrder) * 3.0 * s
        : isWorking && !isVoting
          ? Math.sin(state.elapsedSec * 15 + actor.leader.draftOrder) * 2.0 * s
          : 0;
      const seatedDrop = isMoving ? 0 : 2.6 * s;

      // Articulated Clay Legs & Matte Shoes
      ctx.save();
      ctx.fillStyle = '#27272A';
      if (isMoving) {
        ctx.beginPath();
        ctx.roundRect(cx - 5.2 * s, cy - 8.5 * s + stride, 4.0 * s, 9.2 * s, 2.2 * s);
        ctx.roundRect(cx + 1.2 * s, cy - 8.5 * s - stride, 4.0 * s, 9.2 * s, 2.2 * s);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.roundRect(cx - 5.4 * s, cy - 4.5 * s, 4.2 * s, 5.0 * s, 2.2 * s);
        ctx.roundRect(cx + 1.2 * s, cy - 4.5 * s, 4.2 * s, 5.0 * s, 2.2 * s);
        ctx.fill();
      }

      const by = cy + seatedDrop;

      // Back hair volume
      if (hasLongHair) {
        ctx.fillStyle = hairColor;
        ctx.beginPath();
        ctx.roundRect(cx - 10.5 * s, by - 36 * s, 21 * s, 15.5 * s, 8 * s);
        ctx.fill();
      }

      // Articulated Clay Arms
      ctx.fillStyle = outfitColor;
      ctx.strokeStyle = 'rgba(29,29,31,0.14)';
      ctx.lineWidth = 0.9;
      // Left arm
      ctx.beginPath();
      ctx.roundRect(cx - 11.2 * s, by - 21.5 * s + armSwing * 0.5, 4.0 * s, 11.5 * s, 2.4 * s);
      ctx.fill();
      ctx.stroke();
      // Right arm (raises during vote)
      ctx.beginPath();
      if (isVoting && actor.voteCastWeight > 0) {
        ctx.roundRect(cx + 7.2 * s, by - 33.0 * s, 4.0 * s, 12.0 * s, 2.4 * s);
      } else {
        ctx.roundRect(cx + 7.2 * s, by - 21.5 * s - armSwing * 0.5, 4.0 * s, 11.5 * s, 2.4 * s);
      }
      ctx.fill();
      ctx.stroke();

      // Sculpted Clay Torso & Tailored Blazer
      ctx.fillStyle = outfitColor;
      ctx.beginPath();
      ctx.roundRect(cx - 8.2 * s, by - 23.0 * s, 16.4 * s, 17.5 * s, 7.2 * s);
      ctx.fill();
      ctx.stroke();

      // Crisp inner shirt V collar
      ctx.fillStyle = '#FAFAFA';
      ctx.beginPath();
      ctx.moveTo(cx - 3.2 * s, by - 23.0 * s);
      ctx.lineTo(cx, by - 17.0 * s);
      ctx.lineTo(cx + 3.2 * s, by - 23.0 * s);
      ctx.closePath();
      ctx.fill();

      // Studio-Lit Porcelain Clay Head
      const headGrad = ctx.createRadialGradient(
        cx - 3 * s,
        by - 33.5 * s,
        1.5 * s,
        cx,
        by - 30.5 * s,
        10.8 * s
      );
      headGrad.addColorStop(0, '#FCE4D1');
      headGrad.addColorStop(0.75, '#F2CEB4');
      headGrad.addColorStop(1, '#DCB193');
      ctx.fillStyle = headGrad;
      ctx.beginPath();
      ctx.arc(cx, by - 30.5 * s, 9.8 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(29,29,31,0.12)';
      ctx.stroke();

      // Sculpted Clay Hair Cap
      ctx.fillStyle = hairColor;
      ctx.beginPath();
      ctx.arc(cx, by - 32.8 * s, 10.0 * s, Math.PI * 0.96, Math.PI * 2.04);
      ctx.fill();

      // Minimalist Clay Eyes & Optional Glasses
      ctx.fillStyle = '#1D1D1F';
      ctx.beginPath();
      ctx.arc(cx - 3.2 * s, by - 29.5 * s, 1.3 * s, 0, Math.PI * 2);
      ctx.arc(cx + 3.2 * s, by - 29.5 * s, 1.3 * s, 0, Math.PI * 2);
      ctx.fill();

      if (accessory.includes('glasses') || accessory.includes('frames')) {
        ctx.strokeStyle = '#52525B';
        ctx.lineWidth = Math.max(0.9, 1 * s);
        ctx.beginPath();
        ctx.arc(cx - 3.2 * s, by - 29.5 * s, 2.7 * s, 0, Math.PI * 2);
        ctx.arc(cx + 3.2 * s, by - 29.5 * s, 2.7 * s, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Store head-top anchor for clean nameplate placement
    actorScreenMap.set(`${actor.id}:top`, {
      sx: cx,
      sy: cy - (isPixel ? 45 * charScale : 43 * charScale),
    });

    // Mark unused idle cleanly
    void isIdle;
  }

  // 3a-post. Espresso Lounge Steam
  drawEspressoMachineSteam(ctx, state, camera, vpW, vpH, tf.scale, skin);

  // 3b. Prioritized Collision-Free Nameplates (Selected & Executives first)
  const prioritized = [...actorEntries].sort((a, b) => {
    const scoreA =
      (a.actor.id === selectedActorId ? 100 : 0) +
      (a.isMoving || a.isWorking ? 60 : 0) +
      (a.actor.leader.isExecutive ? 40 : 0);
    const scoreB =
      (b.actor.id === selectedActorId ? 100 : 0) +
      (b.isMoving || b.isWorking ? 60 : 0) +
      (b.actor.leader.isExecutive ? 40 : 0);
    return scoreB - scoreA;
  });

  for (const { actor, isMoving, isWorking } of prioritized) {
    const topPos = actorScreenMap.get(`${actor.id}:top`) ?? actorScreenMap.get(actor.id);
    if (!topPos) continue;
    const isSelected = actor.id === selectedActorId;
    const isActiveRealWork = isMoving || isWorking;

    ctx.save();
    ctx.font = `600 ${Math.max(9.2, Math.round(10 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
    const isExec = actor.leader.isExecutive;
    const tagText = isExec
      ? `${actor.leader.nickname} (${actor.leader.officeOrWing} · ${actor.leader.votingWeight.toFixed(1)}x)`
      : actor.leader.nickname;
    const dotPad = 10 * z;
    const tw = ctx.measureText(tagText).width + 14 * z + dotPad;
    const th = 17.5 * z;
    const rect = placeNonOverlappingRect(
      {
        x: topPos.sx - tw * 0.5,
        y: topPos.sy - th - 4,
        w: tw,
        h: th,
      },
      placed
    );

    const isDarkPill = actor.id === 'exec-ceo' || isSelected;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.14)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 1.5;
    ctx.fillStyle = isDarkPill ? 'rgba(24, 24, 27, 0.94)' : 'rgba(255, 255, 255, 0.93)';
    ctx.strokeStyle = isDarkPill
      ? '#18181B'
      : isActiveRealWork
        ? 'rgba(22, 163, 74, 0.55)'
        : 'rgba(29, 29, 31, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 9 * z);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.stroke();

    // Live Work Status Dot (Emerald = real active work, Neutral Grey = calm standby)
    ctx.fillStyle = isActiveRealWork ? '#16A34A' : '#9CA3AF';
    ctx.beginPath();
    ctx.arc(rect.x + 8 * z, rect.y + rect.h * 0.5, 2.8 * z, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isDarkPill ? '#FFFFFF' : '#1D1D1F';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, rect.x + 14 * z, rect.y + rect.h * 0.5);
    ctx.restore();
  }

  // 4. Clean Speech Bubbles (max 2 visible, prioritizing selected actor)
  let drawnBubbles = 0;
  for (const { actor } of prioritized) {
    const text = locale === 'ko' ? actor.bubbleTextKo : actor.bubbleTextEn;
    if (!text || drawnBubbles >= 2) continue;
    const pos = actorScreenMap.get(`${actor.id}:top`) ?? actorScreenMap.get(actor.id);
    if (!pos) continue;
    drawnBubbles += 1;

    ctx.save();
    ctx.font = `600 ${Math.max(9.5, Math.round(10.2 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
    const bw = ctx.measureText(text).width + 16 * z;
    const bh = 20 * z;
    const clampedBx = Math.max(10, Math.min(vpW - bw - 10, pos.sx - bw * 0.5));
    const rect = placeNonOverlappingRect(
      {
        x: clampedBx,
        y: Math.max(54, pos.sy - 56 * z),
        w: bw,
        h: bh,
      },
      placed
    );
    ctx.shadowColor = 'rgba(0, 0, 0, 0.14)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = 'rgba(24, 24, 27, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 10 * z);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.stroke();

    ctx.fillStyle = '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    ctx.restore();
  }

  // 5. Floating +TECH / +DESIGN / +AUDIT / KUDOS +1 Popups (max 3 visible)
  for (const p of state.popups.slice(-3)) {
    const t = Math.min(1, p.ageSec / p.ttlSec);
    const alpha = t < 0.72 ? 1 : 1 - (t - 0.72) / 0.28;
    const rise = 24 * (1 - Math.pow(1 - t, 3));
    // Anchor popup near closest matching actor or boardroom
    const matchingActor =
      state.actors.find(
        (a) => Math.abs(a.tx - p.tx) < 1.5 && Math.abs(a.ty - p.ty) < 1.5
      ) || state.actors[0];
    const anchorPos =
      (matchingActor && actorScreenMap.get(matchingActor.id)) || boardCenter;

    let bg = '#EFF6FF';
    let fg = '#1D4ED8';
    if (p.kind === 'KUDOS') {
      bg = '#ECFDF5';
      fg = '#047857';
    } else if (p.kind === 'DESIGN') {
      bg = '#F5EFE6';
      fg = '#785A32';
    } else if (p.kind === 'AUDIT') {
      bg = '#F1F5F9';
      fg = '#0F172A';
    }

    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.font = `700 ${Math.max(9.5, Math.round(10.2 * z))}px -apple-system, BlinkMacSystemFont, sans-serif`;
    const pw = ctx.measureText(p.label).width + 12 * z;
    const ph = 18 * z;
    const rect = placeNonOverlappingRect(
      {
        x: anchorPos.sx - pw * 0.5,
        y: anchorPos.sy - 36 * z - rise,
        w: pw,
        h: ph,
      },
      placed
    );
    ctx.fillStyle = bg;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 6 * z);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.label, rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
    ctx.restore();
  }
}

export function renderOfficeSimulationCanvas(
  ctx: CanvasRenderingContext2D,
  state: OfficeSimState,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode,
  locale: DevHqLocale,
  selectedActorId: string,
  weather?: DevHqWeatherState
): void {
  ctx.save();
  ctx.clearRect(0, 0, vpW, vpH);

  // Unified iNVTRY Dual-Shell (16-tile 2K / 8K UHD Day-White <-> OLED Noir) + Independent Stitch Furniture Engine
  // Powers BOTH Isometric Pixel and Isometric 3D Clay Diorama skins with 1:1 /app weather & shadow parity.
  if (skin === 'pixel-tycoon' || skin === 'clay-diorama') {
    renderIsometricModularHqCanvas(ctx, state, camera, vpW, vpH, skin, locale, selectedActorId, weather);
    ctx.restore();
    return;
  }

  // 3D Clay Diorama Mode: Render real Google Stitch HD Isometric Stage Artwork + Live Simulation Overlays
  const stitchStageImg = getCachedStageImage(skin);
  if (stitchStageImg) {
    renderStitchIllustratedStage(
      ctx,
      stitchStageImg,
      state,
      camera,
      vpW,
      vpH,
      skin,
      locale,
      selectedActorId
    );
    const activeWeather = weather ?? createDefaultWeatherState();
    const tf = computeStageTransform(camera, vpW, vpH);
    drawOfficeWeatherAndLightingOverlay(ctx, activeWeather, tf, vpW, vpH, state.elapsedSec);
    ctx.restore();
    return;
  }

  // Warm Studio Backdrop Gradient Fallback (while 3D Clay WebP is loading)
  const bgGrad = ctx.createLinearGradient(0, 0, 0, vpH);
  bgGrad.addColorStop(0, '#EAE4DA');
  bgGrad.addColorStop(1, '#D8CFC0');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, vpW, vpH);

  const hw = HALF_TILE_W * camera.zoom;
  const hh = HALF_TILE_H * camera.zoom;

  // Architectural Slab / Diorama Plinth Base
  const rightCorner = worldToScreen(GRID_COLS - 1, 0, 0, camera, vpW, vpH);
  const bottomCorner = worldToScreen(GRID_COLS - 1, GRID_ROWS - 1, 0, camera, vpW, vpH);
  const leftCorner = worldToScreen(0, GRID_ROWS - 1, 0, camera, vpW, vpH);
  const plinthDepth = 30 * camera.zoom;

  // Soft diorama drop shadow
  ctx.fillStyle = 'rgba(29, 29, 31, 0.14)';
  ctx.beginPath();
  ctx.moveTo(leftCorner.sx - hw, leftCorner.sy + plinthDepth + 4);
  ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh + plinthDepth + 12);
  ctx.lineTo(rightCorner.sx + hw, rightCorner.sy + plinthDepth + 4);
  ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh + 2);
  ctx.closePath();
  ctx.fill();

  // Front-Left Plinth Face
  ctx.fillStyle = '#CFC7BA';
  ctx.beginPath();
  ctx.moveTo(leftCorner.sx - hw, leftCorner.sy);
  ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh);
  ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh + plinthDepth);
  ctx.lineTo(leftCorner.sx - hw, leftCorner.sy + plinthDepth);
  ctx.closePath();
  ctx.fill();

  // Front-Right Plinth Face
  ctx.fillStyle = '#B9B0A2';
  ctx.beginPath();
  ctx.moveTo(rightCorner.sx + hw, rightCorner.sy);
  ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh);
  ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh + plinthDepth);
  ctx.lineTo(rightCorner.sx + hw, rightCorner.sy + plinthDepth);
  ctx.closePath();
  ctx.fill();

  // 1. Isometric Floor Tiles
  for (let ty = 0; ty < GRID_ROWS; ty += 1) {
    for (let tx = 0; tx < GRID_COLS; tx += 1) {
      const p = worldToScreen(tx, ty, 0, camera, vpW, vpH);
      const style = resolveTileFill(tx, ty, skin);
      drawIsoDiamond(ctx, p.sx, p.sy, hw, hh, style.fill, style.stroke);
    }
  }

  // 2. Subtle Floor Zone Labels
  ctx.save();
  ctx.font = `600 ${Math.max(8.5, Math.round(9 * camera.zoom))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
  ctx.textAlign = 'center';
  for (const room of OFFICE_ROOMS) {
    const center = worldToScreen((room.x1 + room.x2) * 0.5, room.y2 + 0.15, 0, camera, vpW, vpH);
    ctx.fillStyle = 'rgba(29, 29, 31, 0.36)';
    ctx.fillText(locale === 'ko' ? room.labelKo : room.labelEn, center.sx, center.sy);
  }
  ctx.restore();

  // 3. Architectural Cutaway Walls, Windows, Interior Glass Partitions & Signature Room Props
  drawCutawayPerimeterAndPartitions(ctx, camera, vpW, vpH, skin);
  drawSpecialRoomProps(ctx, state, camera, vpW, vpH, skin, locale);

  // 4. Depth-Sorted Workstations (Chair + Desk + Dual Monitors) + 16 Characters
  type DrawItem =
    | { kind: 'desk'; depth: number; actor: SimActor }
    | { kind: 'actor'; depth: number; actor: SimActor };
  const items: DrawItem[] = [];
  for (const actor of state.actors) {
    const [dtx, dty] = actor.leader.character.deskTile;
    items.push({ kind: 'desk', depth: (dtx + dty) * 100 + 3, actor });
    items.push({ kind: 'actor', depth: (actor.tx + actor.ty) * 100 + 5, actor });
  }
  items.sort((a, b) => a.depth - b.depth);

  for (const item of items) {
    if (item.kind === 'desk') {
      drawDeskWorkstation(ctx, item.actor, camera, vpW, vpH, skin);
    } else {
      drawEmployeeCharacter(
        ctx,
        item.actor,
        item.actor.id === selectedActorId,
        state.elapsedSec,
        camera,
        vpW,
        vpH,
        skin
      );
    }
  }

  // 5. Collision-Free Nameplates, Speech Bubbles & Floating Stat Popups
  drawCollisionFreeOverlays(
    ctx,
    state.actors,
    state.popups,
    selectedActorId,
    locale,
    camera,
    vpW,
    vpH
  );

  ctx.restore();
}
