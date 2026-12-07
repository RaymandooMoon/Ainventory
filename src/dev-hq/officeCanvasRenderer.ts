/**
 * Dual-Skin Isometric Office Canvas Renderer (`Variant C: 16-Bit Pixel-Art Tycoon` & `Variant D: 2.5D Clay Diorama`).
 * Renders the `24x18` cutaway headquarters, desks, digital garment racks, Grand Boardroom, espresso lounge,
 * and 16 self-designed employee characters with stamina gauges, floating stat popups, and speech bubbles.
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

const HAIR_HEX: Record<string, string> = {
  'obsidian-silver-streak': '#22242A',
  'obsidian-black': '#18181B',
  'silver-ash': '#A1A1AA',
  'deep-chestnut': '#5C3A28',
  'warm-espresso': '#432C20',
  'graphite-grey': '#52525B',
  'midnight-navy-tint': '#1E293B',
  'dark-walnut': '#3F2E23',
  'deep-espresso-charcoal': '#2B2625',
  'platinum-ash': '#D4D4D8',
  'smoky-taupe': '#78716C',
  'ink-slate': '#334155',
  'warm-chestnut-ash': '#6D4C3D',
  'silver-graphite': '#94A3B8',
  'salt-and-pepper-steel': '#64748B',
};

const OUTFIT_HEX: Record<string, string> = {
  'charcoal-double-breasted-blazer': '#1F2937',
  'ivory-lapel-trench-blazer': '#EAE6DF',
  'charcoal-mockneck-atelier-blazer': '#27272A',
  'linen-ivory-draped-cardigan': '#E7E2D8',
  'slate-utility-overshirt': '#475569',
  'monochrome-knit-polo': '#3F3F46',
  'jet-black-high-collar-jacket': '#111827',
  'heather-grey-hooded-workshirt': '#6B7280',
  'pinstripe-graphite-waistcoat': '#334155',
  'stone-grey-merino-crewneck': '#78716C',
  'structured-midnight-turtleneck-suit': '#1E2430',
  'monochrome-bomber-over-mockneck': '#374151',
  'light-stone-tailored-jacket': '#D6D0C4',
  'slate-cardigan-over-crisp-shirt': '#4B5563',
  'charcoal-mandarin-collar-vest': '#2E3440',
  'double-breasted-onyx-suit': '#18181B',
};

function drawIsoDiamond(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  hw: number,
  hh: number,
  fill: string,
  stroke?: string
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
    ctx.lineWidth = 1;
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

  if (skin === 'pixel-tycoon') {
    if (!room) {
      return {
        fill: checker ? '#DDD3C2' : '#D5C9B6',
        stroke: 'rgba(84, 70, 54, 0.22)',
      };
    }
    if (room.floorTone === 'boardroom') {
      return { fill: checker ? '#D7E2E8' : '#CCD9E0', stroke: 'rgba(65, 88, 104, 0.25)' };
    }
    if (room.floorTone === 'exec') {
      return { fill: checker ? '#C9B393' : '#C0A886', stroke: 'rgba(78, 60, 38, 0.28)' };
    }
    if (room.floorTone === 'cto') {
      return { fill: checker ? '#E5E5EA' : '#DCDCE2', stroke: 'rgba(60, 60, 67, 0.2)' };
    }
    if (room.floorTone === 'lounge') {
      return { fill: checker ? '#D2BA9A' : '#C8AE8C', stroke: 'rgba(84, 65, 44, 0.26)' };
    }
    return { fill: checker ? '#ECE6DC' : '#E3DDD1', stroke: 'rgba(80, 72, 60, 0.2)' };
  }

  // Variant D: 2.5D Porcelain-Clay Architectural Maquette
  if (!room) {
    return {
      fill: checker ? '#EAE5DC' : '#E5DFD5',
      stroke: 'rgba(29, 29, 31, 0.08)',
    };
  }
  if (room.floorTone === 'boardroom') {
    return { fill: '#F3F1EC', stroke: 'rgba(29, 29, 31, 0.1)' };
  }
  if (room.floorTone === 'cto') {
    return { fill: '#EFEDE8', stroke: 'rgba(29, 29, 31, 0.09)' };
  }
  return { fill: '#F5F2EB', stroke: 'rgba(29, 29, 31, 0.08)' };
}

function drawBackCutawayWalls(
  ctx: CanvasRenderingContext2D,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode
) {
  const wallH = 38 * camera.zoom;
  const hw = HALF_TILE_W * camera.zoom;
  const hh = HALF_TILE_H * camera.zoom;
  const isPixel = skin === 'pixel-tycoon';

  for (let tx = 0; tx < GRID_COLS; tx += 1) {
    const p = worldToScreen(tx, 0, 0, camera, vpW, vpH);
    const hasWindow = tx >= 2 && tx <= 6 || (tx >= 11 && tx <= 15);
    drawIsoBox(
      ctx,
      p.sx,
      p.sy,
      hw * 0.96,
      hh * 0.96,
      wallH,
      isPixel ? '#F3EEE5' : '#FAF8F5',
      isPixel ? '#D8CFC0' : '#E5E0D7',
      hasWindow ? (isPixel ? '#BFD6E6' : '#DCE6EC') : isPixel ? '#E5DDD0' : '#EFECE6',
      isPixel ? '#4A433B' : 'rgba(29,29,31,0.14)'
    );
  }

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
      isPixel ? '#F3EEE5' : '#FAF8F5',
      hasWindow ? (isPixel ? '#B8D0E0' : '#D8E2E8') : isPixel ? '#D8CFC0' : '#E5E0D7',
      isPixel ? '#E5DDD0' : '#EFECE6',
      isPixel ? '#4A433B' : 'rgba(29,29,31,0.14)'
    );
  }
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

  // 1. Grand Boardroom Circular Glass Table (center at tx=4, ty=2.5)
  const tablePos = worldToScreen(4, 2.5, 0, camera, vpW, vpH);
  if (!isPixel) {
    ctx.save();
    ctx.setLineDash([4 * z, 4 * z]);
    ctx.strokeStyle = 'rgba(29, 29, 31, 0.24)';
    ctx.lineWidth = 1.5 * z;
    ctx.beginPath();
    ctx.ellipse(tablePos.sx, tablePos.sy, 84 * z, 42 * z, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.ellipse(tablePos.sx, tablePos.sy - 10 * z, 56 * z, 28 * z, 0, 0, Math.PI * 2);
  ctx.fillStyle = isPixel ? 'rgba(176, 208, 226, 0.88)' : 'rgba(120, 120, 126, 0.82)';
  ctx.fill();
  ctx.strokeStyle = isPixel ? '#334155' : 'rgba(255,255,255,0.6)';
  ctx.lineWidth = isPixel ? 2 : 1.5;
  ctx.stroke();

  // Boardroom Quorum Badge
  ctx.save();
  ctx.font = `600 ${Math.max(10, Math.round(11 * z))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  const qText = state.boardVote.active
    ? `${state.boardVote.talliedWeight.toFixed(1)}x / 18.0x`
    : locale === 'ko'
      ? '18.0x 정족수'
      : '18.0x Quorum';
  const qw = ctx.measureText(qText).width + 16 * z;
  ctx.fillStyle = '#18181B';
  ctx.beginPath();
  ctx.roundRect(tablePos.sx - qw * 0.5, tablePos.sy - 38 * z, qw, 20 * z, 10 * z);
  ctx.fill();
  ctx.fillStyle = '#F5F5F7';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(qText, tablePos.sx, tablePos.sy - 28 * z);
  ctx.restore();

  // 2. Digital Wardrobe Garment Rack & 3D Mannequin in CTO Studio (tx=10.5, ty=6)
  const rackPos = worldToScreen(10.6, 6, 0, camera, vpW, vpH);
  drawIsoBox(
    ctx,
    rackPos.sx,
    rackPos.sy,
    24 * z,
    12 * z,
    28 * z,
    isPixel ? '#38BDF8' : '#E5E0D8',
    isPixel ? '#0F172A' : '#CFC8BC',
    isPixel ? '#1E293B' : '#DDD7CC',
    isPixel ? '#0F172A' : 'rgba(29,29,31,0.2)'
  );
  // Hanging garments silhouette
  const hangerColors = isPixel ? ['#34D399', '#F472B6', '#60A5FA'] : ['#D6CFC4', '#BDB5A8', '#8E887E'];
  hangerColors.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.fillRect(rackPos.sx - 12 * z + i * 9 * z, rackPos.sy - 23 * z, 6 * z, 14 * z);
  });

  // 3. Cloud Server Towers (tx=22, ty=4.5)
  const srvPos = worldToScreen(22, 4.5, 0, camera, vpW, vpH);
  drawIsoBox(
    ctx,
    srvPos.sx,
    srvPos.sy,
    18 * z,
    10 * z,
    34 * z,
    '#27272A',
    '#18181B',
    '#3F3F46',
    '#09090B'
  );
  ctx.fillStyle = '#22C55E';
  ctx.fillRect(srvPos.sx - 4 * z, srvPos.sy - 26 * z, 3 * z, 3 * z);
  ctx.fillRect(srvPos.sx + 2 * z, srvPos.sy - 20 * z, 3 * z, 3 * z);

  // 4. Espresso Machine Counter & ARO Trophy Shelf (tx=21, ty=11.5)
  const cafePos = worldToScreen(21, 11.5, 0, camera, vpW, vpH);
  drawIsoBox(
    ctx,
    cafePos.sx,
    cafePos.sy,
    26 * z,
    14 * z,
    18 * z,
    isPixel ? '#8B5A2B' : '#D5C7B4',
    isPixel ? '#5C3A1B' : '#B8A894',
    isPixel ? '#704822' : '#C7B8A3',
    isPixel ? '#2E1D0E' : 'rgba(29,29,31,0.18)'
  );
  // Espresso maker & golden ARO Kudos trophy
  ctx.fillStyle = '#D4AF37';
  ctx.beginPath();
  ctx.arc(cafePos.sx + 8 * z, cafePos.sy - 24 * z, 5 * z, 0, Math.PI * 2);
  ctx.fill();
}

function drawDeskWorkstation(
  ctx: CanvasRenderingContext2D,
  actor: SimActor,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number,
  skin: DevHqSkinMode
) {
  const [dtx, dty] = actor.leader.character.deskTile;
  const p = worldToScreen(dtx, dty, 0, camera, vpW, vpH);
  const z = camera.zoom;
  const isPixel = skin === 'pixel-tycoon';

  drawIsoBox(
    ctx,
    p.sx,
    p.sy,
    20 * z,
    10 * z,
    13 * z,
    isPixel ? '#A67C52' : '#E4DDD2',
    isPixel ? '#755333' : '#C9C0B3',
    isPixel ? '#8C653F' : '#D7CFC3',
    isPixel ? '#3B2818' : 'rgba(29,29,31,0.18)'
  );

  // Dual Monitor
  ctx.fillStyle = isPixel ? '#1E293B' : '#2C2C2E';
  ctx.fillRect(p.sx - 9 * z, p.sy - 23 * z, 11 * z, 8 * z);
  ctx.fillStyle = actor.state === 'TYPING_AT_DESK' || actor.state === 'FEVER_BURST' ? '#60A5FA' : '#94A3B8';
  ctx.fillRect(p.sx - 8 * z, p.sy - 22 * z, 9 * z, 6 * z);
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
    (actor.subPhase !== 'ACTIVE' && (actor.state === 'ARO_KUDOS_VISIT' || actor.state === 'ESPRESSO_BREAK' || actor.state === 'PEER_DIALOGUE'));
  const isTyping = actor.state === 'TYPING_AT_DESK' || actor.state === 'FEVER_BURST';

  const bounce = isWalking
    ? Math.abs(Math.sin(elapsedSec * 11 + actor.leader.draftOrder)) * 4
    : isTyping
      ? Math.sin(elapsedSec * 14 + actor.leader.draftOrder) * 1.4
      : 0;

  const pos = worldToScreen(actor.tx, actor.ty, bounce, camera, vpW, vpH);
  const hairColor = HAIR_HEX[actor.leader.character.avatarStyle.hairTone] || '#18181B';
  const outfitColor = OUTFIT_HEX[actor.leader.character.avatarStyle.outfit] || '#27272A';
  const accessory = actor.leader.character.avatarStyle.accessory;

  // Fever Burst or Selection Ring on Floor
  const groundPos = worldToScreen(actor.tx, actor.ty, 0, camera, vpW, vpH);
  if (actor.state === 'FEVER_BURST') {
    ctx.save();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2.2 * z;
    ctx.beginPath();
    ctx.ellipse(groundPos.sx, groundPos.sy, 18 * z, 9 * z, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  if (isSelected) {
    ctx.save();
    ctx.strokeStyle = '#111827';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 2 * z;
    ctx.beginPath();
    ctx.ellipse(groundPos.sx, groundPos.sy, 16 * z, 8 * z, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.beginPath();
  ctx.ellipse(groundPos.sx, groundPos.sy, 10 * z, 5 * z, 0, 0, Math.PI * 2);
  ctx.fill();

  if (isPixel) {
    // 16-Bit Pixel Chibi Sprite
    const px = Math.max(1.4, 2.0 * z);
    const cx = Math.round(pos.sx);
    const cy = Math.round(pos.sy);
    const legSwing = isWalking ? Math.round(Math.sin(elapsedSec * 14) * 2 * px) : 0;

    // Legs
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(cx - 3 * px, cy - 4 * px + legSwing, 2.4 * px, 4 * px);
    ctx.fillRect(cx + 0.8 * px, cy - 4 * px - legSwing, 2.4 * px, 4 * px);

    // Torso / Outfit with crisp pixel outline
    ctx.fillStyle = '#111827';
    ctx.fillRect(cx - 5 * px, cy - 12 * px, 10 * px, 8.5 * px);
    ctx.fillStyle = outfitColor;
    ctx.fillRect(cx - 4 * px, cy - 11 * px, 8 * px, 7 * px);
    // Shirt collar accent
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(cx - 1.5 * px, cy - 11 * px, 3 * px, 2.5 * px);

    // Head
    ctx.fillStyle = '#111827';
    ctx.fillRect(cx - 5.5 * px, cy - 21 * px, 11 * px, 9.5 * px);
    ctx.fillStyle = '#F5D0B5';
    ctx.fillRect(cx - 4.5 * px, cy - 20 * px, 9 * px, 7.8 * px);

    // Hair cap & bangs
    ctx.fillStyle = hairColor;
    ctx.fillRect(cx - 5 * px, cy - 22 * px, 10 * px, 4 * px);
    if (actor.leader.character.avatarStyle.hairStyle.includes('bob') || actor.leader.character.avatarStyle.hairStyle.includes('lob')) {
      ctx.fillRect(cx - 5.5 * px, cy - 19 * px, 2 * px, 6 * px);
      ctx.fillRect(cx + 3.5 * px, cy - 19 * px, 2 * px, 6 * px);
    }

    // Eyes & Glasses / Headphones
    ctx.fillStyle = '#111827';
    ctx.fillRect(cx - 2.6 * px, cy - 16.5 * px, 1.5 * px, 1.8 * px);
    ctx.fillRect(cx + 1.2 * px, cy - 16.5 * px, 1.5 * px, 1.8 * px);

    if (accessory.includes('glasses') || accessory.includes('frames')) {
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = Math.max(1, 0.8 * z);
      ctx.strokeRect(cx - 3.6 * px, cy - 17.2 * px, 3.2 * px, 2.6 * px);
      ctx.strokeRect(cx + 0.5 * px, cy - 17.2 * px, 3.2 * px, 2.6 * px);
    } else if (accessory.includes('headphones')) {
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(cx - 6.2 * px, cy - 18.5 * px, 1.6 * px, 4 * px);
      ctx.fillRect(cx + 4.6 * px, cy - 18.5 * px, 1.6 * px, 4 * px);
    }
  } else {
    // Variant D: 2.5D Smooth Clay Figurine
    const cx = pos.sx;
    const cy = pos.sy;

    // Rounded clay body cone
    ctx.fillStyle = outfitColor;
    ctx.beginPath();
    ctx.roundRect(cx - 8 * z, cy - 22 * z, 16 * z, 19 * z, 7 * z);
    ctx.fill();
    ctx.strokeStyle = 'rgba(29,29,31,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Porcelain chibi head
    ctx.fillStyle = '#F3DAC6';
    ctx.beginPath();
    ctx.arc(cx, cy - 29 * z, 9.5 * z, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Sculpted clay hair
    ctx.fillStyle = hairColor;
    ctx.beginPath();
    ctx.arc(cx, cy - 31.5 * z, 9.6 * z, Math.PI, Math.PI * 2);
    ctx.fill();

    // Minimal clay eyes
    ctx.fillStyle = '#1D1D1F';
    ctx.beginPath();
    ctx.arc(cx - 3.2 * z, cy - 28.5 * z, 1.2 * z, 0, Math.PI * 2);
    ctx.arc(cx + 3.2 * z, cy - 28.5 * z, 1.2 * z, 0, Math.PI * 2);
    ctx.fill();
  }

  // Miniature Stamina Bar beneath character (Game Dev Story signature!)
  const stamRatio = Math.max(0.08, Math.min(1, actor.stamina / actor.leader.character.stats.staminaMax));
  const barW = 24 * z;
  const barH = Math.max(3, 3.6 * z);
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

  // Overhead Nameplate Pill (`Anchor (CEO · 2.0x)` or `Prism`)
  const tagText = actor.leader.isExecutive
    ? `${actor.leader.nickname} (${actor.leader.officeOrWing} · ${actor.leader.votingWeight.toFixed(1)}x)`
    : actor.leader.nickname;
  ctx.save();
  ctx.font = `600 ${Math.max(10, Math.round(10.5 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
  const tw = ctx.measureText(tagText).width + 12 * z;
  const th = 17 * z;
  const txBox = pos.sx - tw * 0.5;
  const tyBox = pos.sy - 56 * z;

  const isCeo = actor.id === 'exec-ceo';
  ctx.fillStyle = isCeo || isSelected ? '#18181B' : 'rgba(255, 255, 255, 0.94)';
  ctx.strokeStyle = isCeo || isSelected ? '#18181B' : 'rgba(29, 29, 31, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(txBox, tyBox, tw, th, 8 * z);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isCeo || isSelected ? '#FFFFFF' : '#1D1D1F';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tagText, pos.sx, tyBox + th * 0.5);
  ctx.restore();
}

function drawSpeechBubblesAndPopups(
  ctx: CanvasRenderingContext2D,
  actors: readonly SimActor[],
  popups: readonly SimPopup[],
  locale: DevHqLocale,
  camera: OfficeSimCamera,
  vpW: number,
  vpH: number
) {
  const z = camera.zoom;

  // Speech bubbles (max 4 visible cleanly)
  let drawnBubbles = 0;
  for (const actor of actors) {
    const text = locale === 'ko' ? actor.bubbleTextKo : actor.bubbleTextEn;
    if (!text || drawnBubbles >= 4) continue;
    drawnBubbles += 1;

    const pos = worldToScreen(actor.tx, actor.ty, 0, camera, vpW, vpH);
    ctx.save();
    ctx.font = `600 ${Math.max(10, Math.round(10.5 * z))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
    const bw = ctx.measureText(text).width + 16 * z;
    const bh = 21 * z;
    const bx = pos.sx - bw * 0.5;
    const by = pos.sy - 81 * z;

    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 9 * z);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#18181B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pos.sx, by + bh * 0.5);
    ctx.restore();
  }

  // Floating +TECH / +DESIGN / +AUDIT / KUDOS +1 Popups
  for (const p of popups) {
    const t = Math.min(1, p.ageSec / p.ttlSec);
    const alpha = t < 0.72 ? 1 : 1 - (t - 0.72) / 0.28;
    const rise = 26 * (1 - Math.pow(1 - t, 3));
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
    ctx.font = `700 ${Math.max(10, Math.round(10.5 * z))}px -apple-system, BlinkMacSystemFont, sans-serif`;
    const pw = ctx.measureText(p.label).width + 12 * z;
    const ph = 18 * z;
    ctx.fillStyle = bg;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(pos.sx - pw * 0.5, pos.sy - ph, pw, ph, 5 * z);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.label, pos.sx, pos.sy - ph * 0.5);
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
  selectedActorId: string
): void {
  ctx.save();
  ctx.clearRect(0, 0, vpW, vpH);

  // Studio Backdrop
  ctx.fillStyle = skin === 'pixel-tycoon' ? '#D6CEBF' : '#DED8CE';
  ctx.fillRect(0, 0, vpW, vpH);

  const hw = HALF_TILE_W * camera.zoom;
  const hh = HALF_TILE_H * camera.zoom;

  // Variant D Limestone Plinth Base Shadow
  if (skin === 'clay-diorama') {
    const topCorner = worldToScreen(0, 0, 0, camera, vpW, vpH);
    const rightCorner = worldToScreen(GRID_COLS - 1, 0, 0, camera, vpW, vpH);
    const bottomCorner = worldToScreen(GRID_COLS - 1, GRID_ROWS - 1, 0, camera, vpW, vpH);
    const leftCorner = worldToScreen(0, GRID_ROWS - 1, 0, camera, vpW, vpH);
    const plinthDepth = 26 * camera.zoom;

    ctx.fillStyle = '#C9C1B4';
    ctx.beginPath();
    ctx.moveTo(leftCorner.sx - hw, leftCorner.sy);
    ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh);
    ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh + plinthDepth);
    ctx.lineTo(leftCorner.sx - hw, leftCorner.sy + plinthDepth);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#B8AFA1';
    ctx.beginPath();
    ctx.moveTo(rightCorner.sx + hw, rightCorner.sy);
    ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh);
    ctx.lineTo(bottomCorner.sx, bottomCorner.sy + hh + plinthDepth);
    ctx.lineTo(rightCorner.sx + hw, rightCorner.sy + plinthDepth);
    ctx.closePath();
    ctx.fill();
    void topCorner;
  }

  // 1. Isometric Floor Tiles
  for (let ty = 0; ty < GRID_ROWS; ty += 1) {
    for (let tx = 0; tx < GRID_COLS; tx += 1) {
      const p = worldToScreen(tx, ty, 0, camera, vpW, vpH);
      const style = resolveTileFill(tx, ty, skin);
      drawIsoDiamond(ctx, p.sx, p.sy, hw, hh, style.fill, style.stroke);
    }
  }

  // 2. Subtle Zone Labels on Floor
  ctx.save();
  ctx.font = `600 ${Math.max(9, Math.round(9.5 * camera.zoom))}px -apple-system, BlinkMacSystemFont, 'Pretendard', sans-serif`;
  ctx.fillStyle = 'rgba(29, 29, 31, 0.38)';
  ctx.textAlign = 'center';
  for (const room of OFFICE_ROOMS) {
    const center = worldToScreen((room.x1 + room.x2) * 0.5, room.y2 + 0.15, 0, camera, vpW, vpH);
    ctx.fillText(locale === 'ko' ? room.labelKo : room.labelEn, center.sx, center.sy);
  }
  ctx.restore();

  // 3. Back Cutaway Walls & Special Room Furniture
  drawBackCutawayWalls(ctx, camera, vpW, vpH, skin);
  drawSpecialRoomProps(ctx, state, camera, vpW, vpH, skin, locale);

  // 4. Depth-Sorted Desks + Employee Characters (Painter's Order)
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

  // 5. Speech Bubbles & Floating Stat Popups
  drawSpeechBubblesAndPopups(ctx, state.actors, state.popups, locale, camera, vpW, vpH);

  ctx.restore();
}
