import {
  MINIGAME_ASSETS,
  getCachedMinigameImageSync,
  loadMinigameImage,
} from '../assets/minigameAssetManifest.ts';
import type { FruitBoxCell, GridSelectionRect } from '../fruitBoxEngine.ts';
import type {
  AppleStageBurstEvent,
  AppleStageController,
  SelectionVisualState,
} from './AppleArcadeStage.ts';

interface SlicedHalf2D {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  side: -1 | 1;
  isGolden: boolean;
  age: number;
  life: number;
}

interface SlashStreak2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  age: number;
  life: number;
}

interface PopRing2D {
  x: number;
  y: number;
  startR: number;
  endR: number;
  color: string;
  age: number;
  life: number;
  dashed: boolean;
}

interface JuiceParticle2D {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  color: string;
  shape: 'tear' | 'star4' | 'dot';
  age: number;
  life: number;
}

const MAX_CELLS = 170;
const SLICE_LIFE_SEC = 0.56;

/** Warm Studio Botanical Paper 2D Palette — Japanese hinoki wood, fine-art ivory mat, brass & ruby glaze. */
const STUDIO = {
  deskFallback: '#dfd3be',
  matOuter: '#c9b492',
  matEdge: '#9e845c',
  paper: '#faf6ee',
  wellFill: 'rgba(186, 166, 134, 0.13)',
  wellRim: 'rgba(164, 142, 108, 0.24)',
  ink: '#241e19',
  cyanChain: '#0ea5a8',
  exact: '#158f4c',
  exactGlow: '#29d173',
  over: '#d12638',
  ruby: '#df3438',
  rubySoft: '#d87b70',
  gold: '#e8a317',
  goldSoft: '#dfc06e',
  flesh: '#fff5da',
  seed: '#4f3321',
} as const;

/**
 * High-Performance Illustrated Studio 2D Canvas Renderer:
 * - Nano Banana 3 warm Japanese hinoki wood + woven oatmeal linen studio desk (`paperDeskWood`)
 * - Crafted brass-beveled fine-art ivory cotton board (`paperCottonGrain`) with recessed pressed cell wells
 * - Nano Banana 3 painterly glazed 3D-shaded apple sprites (Ruby / Honey Gold / Soft Peach) with contact shadows
 * - Full Arcade VFX: live animated glowing energy chain, sliced illustrated apple halves with creamy flesh & seeds,
 *   diagonal slash streak, directional teardrop juice droplets, 4-point starbursts, micro-shake & fever golden rim!
 */
export function createPaperBoard2D(options: {
  readonly canvas: HTMLCanvasElement;
  readonly cols: number;
  readonly rows: number;
  readonly softColors?: boolean;
}): AppleStageController | null {
  const { canvas } = options;
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true }) ?? canvas.getContext('2d');
  if (!ctx) return null;

  let boardCols = options.cols;
  let boardRows = options.rows;
  let cells: readonly FruitBoxCell[] = [];
  const selectedMask = new Uint8Array(MAX_CELLS);
  let orderedSelectedIds: number[] = [];
  const hintMask = new Uint8Array(MAX_CELLS);
  let hasActiveHint = false;
  let selectionRect: GridSelectionRect | null = null;
  let selectionState: SelectionVisualState = 'idle';
  let softColors = Boolean(options.softColors);
  let reducedMotion = false;
  let feverLevel = 0;
  let boardShake = 0;

  let viewportW = Math.max(2, canvas.clientWidth || 960);
  let viewportH = Math.max(2, canvas.clientHeight || 600);
  let currentDpr = 1;
  let cachedRect: DOMRect | null = null;
  let boardX = 0;
  let boardY = 0;
  let cellSize = 40;

  // Nano Banana 3 decoded Studio 2D artwork handles
  let redAppleImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperTokenRed);
  let goldAppleImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperTokenGold);
  let softAppleImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperTokenSoft);
  let paperGrainImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperCottonGrain);
  let deskWoodImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperDeskWood);

  // Offscreen static desk/board cache & Hi-DPI whole + sliced apple sprite caches
  let bgCache: HTMLCanvasElement | null = null;
  let spritePixelSize = 0;
  let spriteHalfLogical = 0;
  const tokenSprites: (HTMLCanvasElement | null)[] = new Array(10).fill(null);
  const goldSprites: (HTMLCanvasElement | null)[] = new Array(10).fill(null);
  let halfLeftRed: HTMLCanvasElement | null = null;
  let halfRightRed: HTMLCanvasElement | null = null;
  let halfLeftGold: HTMLCanvasElement | null = null;
  let halfRightGold: HTMLCanvasElement | null = null;

  const slicedHalves: SlicedHalf2D[] = [];
  const slashStreaks: SlashStreak2D[] = [];
  const popRings: PopRing2D[] = [];
  const juiceParticles: JuiceParticle2D[] = [];
  let disposed = false;
  let rafId = 0;
  let dirty = true;
  let lastTime = performance.now();
  let elapsed = 0;

  const paintIllustratedApple = (
    c: CanvasRenderingContext2D,
    r: number,
    value: number,
    isGolden: boolean
  ): void => {
    // Soft warm grounding contact shadow beneath the apple on the fine-art paper mat
    c.save();
    c.fillStyle = 'rgba(54, 38, 22, 0.22)';
    c.beginPath();
    c.ellipse(0, r * 0.78, r * 0.72, r * 0.22, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();

    const artImg = isGolden ? goldAppleImg : softColors ? softAppleImg ?? redAppleImg : redAppleImg;
    if (artImg) {
      // Measured v2 illustrated apple belly center is y=0.582 -> align belly precisely to tile center
      const drawDim = r * 2.52;
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(artImg, -drawDim * 0.5, -drawDim * 0.545, drawDim, drawDim);
    } else {
      c.fillStyle = isGolden
        ? softColors
          ? STUDIO.goldSoft
          : STUDIO.gold
        : softColors
          ? STUDIO.rubySoft
          : STUDIO.ruby;
      c.beginPath();
      c.arc(0, 0, r * 0.88, 0, Math.PI * 2);
      c.fill();
    }

    // Razor-sharp numeral centered over the luminous apple belly
    const fontPx = Math.max(13, Math.round(r * 1.06));
    c.font = `850 ${fontPx}px 'Pretendard Variable', 'SF Pro Rounded', system-ui, -apple-system, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    if (isGolden) {
      c.lineWidth = Math.max(2.4, r * 0.14);
      c.strokeStyle = 'rgba(255, 248, 220, 0.85)';
      c.strokeText(String(value), 0, r * 0.12);
      c.fillStyle = '#2d1c08';
      c.fillText(String(value), 0, r * 0.12);
    } else {
      c.lineWidth = Math.max(2.6, r * 0.16);
      c.strokeStyle = 'rgba(56, 12, 14, 0.72)';
      c.strokeText(String(value), 0, r * 0.12);
      c.fillStyle = '#ffffff';
      c.fillText(String(value), 0, r * 0.12);
    }
  };

  const bakeHalfSprite = (
    r: number,
    isGolden: boolean,
    side: -1 | 1,
    logicalBox: number
  ): HTMLCanvasElement | null => {
    const off = document.createElement('canvas');
    off.width = spritePixelSize;
    off.height = spritePixelSize;
    const octx = off.getContext('2d');
    if (!octx) return null;

    octx.setTransform(currentDpr, 0, 0, currentDpr, spriteHalfLogical * currentDpr, spriteHalfLogical * currentDpr);
    octx.clearRect(-spriteHalfLogical, -spriteHalfLogical, logicalBox, logicalBox);

    const artImg = isGolden ? goldAppleImg : softColors ? softAppleImg ?? redAppleImg : redAppleImg;
    const drawDim = r * 2.52;

    // Clip cleanly to left or right half of the illustrated apple
    octx.save();
    octx.beginPath();
    if (side < 0) {
      octx.rect(-spriteHalfLogical, -spriteHalfLogical, spriteHalfLogical + 1, logicalBox);
    } else {
      octx.rect(-1, -spriteHalfLogical, spriteHalfLogical + 1, logicalBox);
    }
    octx.clip();
    if (artImg) {
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(artImg, -drawDim * 0.5, -drawDim * 0.545, drawDim, drawDim);
    } else {
      octx.fillStyle = isGolden ? STUDIO.gold : STUDIO.ruby;
      octx.beginPath();
      octx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
      octx.fill();
    }
    octx.restore();

    // Paint juicy creamy-ivory sliced cross-section rim + tiny apple seed along the cut edge!
    octx.save();
    octx.fillStyle = STUDIO.flesh;
    octx.strokeStyle = isGolden ? '#d98f10' : '#a81c24';
    octx.lineWidth = Math.max(1.2, r * 0.08);
    octx.beginPath();
    octx.ellipse(side * 1.2, r * 0.06, r * 0.24, r * 0.68, 0, 0, Math.PI * 2);
    octx.fill();
    octx.stroke();

    // Cute tiny dark apple seed inside the creamy cut flesh
    octx.fillStyle = STUDIO.seed;
    octx.beginPath();
    octx.ellipse(side * r * 0.08, r * 0.06, r * 0.06, r * 0.11, side * 0.25, 0, Math.PI * 2);
    octx.fill();
    octx.restore();

    return off;
  };

  const rebuildTokenSprites = (): void => {
    if (typeof document === 'undefined' || cellSize <= 0) return;
    const tokenRadius = cellSize * 0.41;
    const logicalBox = Math.ceil(tokenRadius * 2.75);
    spriteHalfLogical = logicalBox * 0.5;
    spritePixelSize = Math.max(16, Math.ceil(logicalBox * currentDpr));

    for (let digit = 1; digit <= 9; digit += 1) {
      for (const isGolden of [false, true]) {
        const targetArr = isGolden ? goldSprites : tokenSprites;
        let off = targetArr[digit];
        if (!off) {
          off = document.createElement('canvas');
          targetArr[digit] = off;
        }
        off.width = spritePixelSize;
        off.height = spritePixelSize;
        const octx = off.getContext('2d');
        if (!octx) continue;
        octx.setTransform(currentDpr, 0, 0, currentDpr, spriteHalfLogical * currentDpr, spriteHalfLogical * currentDpr);
        octx.clearRect(-spriteHalfLogical, -spriteHalfLogical, logicalBox, logicalBox);
        paintIllustratedApple(octx, tokenRadius, digit, isGolden);
      }
    }

    halfLeftRed = bakeHalfSprite(tokenRadius, false, -1, logicalBox);
    halfRightRed = bakeHalfSprite(tokenRadius, false, 1, logicalBox);
    halfLeftGold = bakeHalfSprite(tokenRadius, true, -1, logicalBox);
    halfRightGold = bakeHalfSprite(tokenRadius, true, 1, logicalBox);
  };

  const rebuildBackgroundCache = (): void => {
    if (typeof document === 'undefined' || viewportW <= 2 || viewportH <= 2) return;
    if (!bgCache) {
      bgCache = document.createElement('canvas');
    }
    bgCache.width = Math.floor(viewportW * currentDpr);
    bgCache.height = Math.floor(viewportH * currentDpr);
    const bctx = bgCache.getContext('2d');
    if (!bctx) return;

    bctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);
    bctx.fillStyle = STUDIO.deskFallback;
    bctx.fillRect(0, 0, viewportW, viewportH);

    // 1) Nano Banana 3 Japanese hinoki blond oak & woven oatmeal linen studio tabletop (cover-fit)
    if (deskWoodImg && deskWoodImg.naturalWidth > 0) {
      const imgAspect = deskWoodImg.naturalWidth / deskWoodImg.naturalHeight;
      const viewAspect = viewportW / viewportH;
      let dw = viewportW;
      let dh = viewportH;
      let dx = 0;
      let dy = 0;
      if (viewAspect > imgAspect) {
        dh = viewportW / imgAspect;
        dy = (viewportH - dh) * 0.5;
      } else {
        dw = viewportH * imgAspect;
        dx = (viewportW - dw) * 0.5;
      }
      bctx.imageSmoothingEnabled = true;
      bctx.imageSmoothingQuality = 'high';
      bctx.drawImage(deskWoodImg, dx, dy, dw, dh);
    }

    const pad = Math.max(12, cellSize * 0.34);
    const frameX = boardX - pad;
    const frameY = boardY - pad;
    const frameW = boardCols * cellSize + pad * 2;
    const frameH = boardRows * cellSize + pad * 2;

    // 2) Sculpted warm walnut-brass outer tray frame with elevated shadow on the wood/linen desk
    bctx.save();
    bctx.shadowColor = 'rgba(42, 28, 14, 0.28)';
    bctx.shadowBlur = 28;
    bctx.shadowOffsetY = 8;
    const trayGrad = bctx.createLinearGradient(frameX, frameY, frameX, frameY + frameH);
    trayGrad.addColorStop(0, '#e3d3b6');
    trayGrad.addColorStop(0.5, '#cbb48f');
    trayGrad.addColorStop(1, '#b59970');
    bctx.fillStyle = trayGrad;
    bctx.beginPath();
    bctx.roundRect(frameX - 5, frameY - 5, frameW + 10, frameH + 10, 18);
    bctx.fill();
    bctx.restore();

    // Inner archival ivory fine-art cotton paper mat
    bctx.save();
    bctx.fillStyle = STUDIO.paper;
    bctx.beginPath();
    bctx.roundRect(frameX, frameY, frameW, frameH, 13);
    bctx.fill();
    bctx.restore();

    // Clearly visible cold-press cotton paper texture inside the fine-art board
    const grainPattern = paperGrainImg ? bctx.createPattern(paperGrainImg, 'repeat') : null;
    if (grainPattern) {
      bctx.save();
      bctx.beginPath();
      bctx.roundRect(frameX, frameY, frameW, frameH, 13);
      bctx.clip();
      bctx.globalCompositeOperation = 'multiply';
      bctx.globalAlpha = 0.44;
      bctx.fillStyle = grainPattern;
      bctx.fillRect(frameX, frameY, frameW, frameH);
      bctx.restore();
    }

    // Crisp brushed-brass inner rim & corner rivets
    bctx.strokeStyle = STUDIO.matEdge;
    bctx.lineWidth = 1.5;
    bctx.beginPath();
    bctx.roundRect(frameX + 0.75, frameY + 0.75, frameW - 1.5, frameH - 1.5, 13);
    bctx.stroke();

    const rivetOff = Math.max(7, pad * 0.46);
    const rivetPts = [
      [frameX + rivetOff, frameY + rivetOff],
      [frameX + frameW - rivetOff, frameY + rivetOff],
      [frameX + rivetOff, frameY + frameH - rivetOff],
      [frameX + frameW - rivetOff, frameY + frameH - rivetOff],
    ];
    for (const [rx, ry] of rivetPts) {
      bctx.fillStyle = '#c49d56';
      bctx.beginPath();
      bctx.arc(rx, ry, 2.8, 0, Math.PI * 2);
      bctx.fill();
      bctx.strokeStyle = 'rgba(72, 48, 20, 0.35)';
      bctx.lineWidth = 0.8;
      bctx.stroke();
    }

    // 3) 170 Pressed letterpress recessed tile wells (gives tactile physical depth even on empty slots!)
    const wellGap = Math.max(2.5, cellSize * 0.065);
    const wellSize = cellSize - wellGap * 2;
    const wellRad = Math.max(5, cellSize * 0.16);
    bctx.fillStyle = STUDIO.wellFill;
    bctx.strokeStyle = STUDIO.wellRim;
    bctx.lineWidth = 1;
    for (let r = 0; r < boardRows; r += 1) {
      for (let c = 0; c < boardCols; c += 1) {
        const wx = boardX + c * cellSize + wellGap;
        const wy = boardY + r * cellSize + wellGap;
        bctx.beginPath();
        bctx.roundRect(wx, wy, wellSize, wellSize, wellRad);
        bctx.fill();
        bctx.stroke();
      }
    }
  };

  const computeLayout = (): void => {
    const padX = Math.max(24, viewportW * 0.055);
    const padY = Math.max(20, viewportH * 0.05);
    const availW = Math.max(100, viewportW - padX * 2);
    const availH = Math.max(100, viewportH - padY * 2);
    cellSize = Math.min(availW / boardCols, availH / boardRows);
    const totalW = cellSize * boardCols;
    const totalH = cellSize * boardRows;
    boardX = (viewportW - totalW) * 0.5;
    boardY = (viewportH - totalH) * 0.5;
    rebuildBackgroundCache();
    rebuildTokenSprites();
    dirty = true;
  };

  const selectionColor = (state: SelectionVisualState): string =>
    state === 'exact' ? STUDIO.exact : state === 'over' ? STUDIO.over : STUDIO.cyanChain;

  const drawFrame = (dt: number): void => {
    if (boardShake > 0.001) {
      boardShake = Math.max(0, boardShake - dt * 5.2);
    }
    const shakeX = reducedMotion || boardShake <= 0.001 ? 0 : Math.sin(elapsed * 78) * boardShake * 5.5;
    const shakeY = reducedMotion || boardShake <= 0.001 ? 0 : Math.cos(elapsed * 86) * boardShake * 4.5;

    ctx.save();
    if (shakeX !== 0 || shakeY !== 0) {
      ctx.translate(shakeX, shakeY);
    }

    if (bgCache) {
      ctx.drawImage(bgCache, 0, 0, viewportW, viewportH);
    } else {
      ctx.fillStyle = STUDIO.deskFallback;
      ctx.fillRect(0, 0, viewportW, viewportH);
    }

    // Warm gilded Fever rim glow around the handcrafted studio board when Fever climbs
    if (feverLevel > 0.15) {
      const pad = Math.max(12, cellSize * 0.34);
      const pulse = 0.65 + 0.35 * Math.sin(elapsed * 7.0);
      ctx.save();
      ctx.shadowColor = `rgba(242, 169, 24, ${(feverLevel * 0.72 * pulse).toFixed(2)})`;
      ctx.shadowBlur = 24;
      ctx.strokeStyle = `rgba(245, 178, 28, ${(feverLevel * 0.85 * pulse).toFixed(2)})`;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.roundRect(
        boardX - pad - 3,
        boardY - pad - 3,
        boardCols * cellSize + pad * 2 + 6,
        boardRows * cellSize + pad * 2 + 6,
        16
      );
      ctx.stroke();
      ctx.restore();
    }

    const drawSize = spriteHalfLogical * 2;
    const markInset = cellSize * 0.055;
    const markSize = cellSize - markInset * 2;
    const markStrokeW = Math.max(2, cellSize * 0.06);
    const exactPulse = selectionState === 'exact' ? 1.07 + 0.04 * Math.sin(elapsed * 16) : 1.04;

    // 1) Draw all active illustrated apples with vibrant selection halos
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (cell.cleared) continue;

      const cellX = boardX + cell.col * cellSize;
      const cellY = boardY + cell.row * cellSize;
      const cx = cellX + cellSize * 0.5;
      const cy = cellY + cellSize * 0.5;
      const isSelected = cell.id >= 0 && cell.id < MAX_CELLS && selectedMask[cell.id] === 1;
      const isHint = cell.id >= 0 && cell.id < MAX_CELLS && hintMask[cell.id] === 1;

      if (isSelected || isHint) {
        ctx.save();
        if (isSelected) {
          const selCol = selectionColor(selectionState);
          if (selectionState === 'exact') {
            ctx.shadowColor = 'rgba(41, 209, 115, 0.75)';
            ctx.shadowBlur = 14;
            ctx.fillStyle = 'rgba(41, 209, 115, 0.22)';
          } else if (selectionState === 'over') {
            ctx.fillStyle = 'rgba(209, 38, 56, 0.14)';
          } else {
            ctx.fillStyle = 'rgba(14, 165, 168, 0.15)';
          }
          ctx.beginPath();
          ctx.roundRect(cellX + markInset, cellY + markInset, markSize, markSize, cellSize * 0.2);
          ctx.fill();
          ctx.strokeStyle = selCol;
          ctx.lineWidth = selectionState === 'exact' ? markStrokeW * 1.25 : markStrokeW;
          ctx.stroke();
        } else {
          const hp = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(elapsed * 8.0));
          ctx.strokeStyle = STUDIO.cyanChain;
          ctx.globalAlpha = hp;
          ctx.lineWidth = markStrokeW * 1.15;
          ctx.beginPath();
          ctx.roundRect(cellX + markInset, cellY + markInset, markSize, markSize, cellSize * 0.2);
          ctx.stroke();
        }
        ctx.restore();
      }

      const sprite = (cell.isGolden ? goldSprites : tokenSprites)[cell.value];
      if (sprite) {
        if (isSelected) {
          const wobbleX =
            selectionState === 'over' && !reducedMotion ? Math.sin(elapsed * 42 + cell.id) * 2.2 : 0;
          const scaled = drawSize * exactPulse;
          ctx.drawImage(sprite, cx + wobbleX - scaled * 0.5, cy - scaled * 0.5, scaled, scaled);
        } else {
          ctx.drawImage(sprite, cx - spriteHalfLogical, cy - spriteHalfLogical, drawSize, drawSize);
        }
      }
    }

    // 2) Live Glowing Energy Chain connecting selected apples + animated selection cage
    if (selectionRect) {
      const minX = boardX + Math.min(selectionRect.x1, selectionRect.x2) * cellSize;
      const minY = boardY + Math.min(selectionRect.y1, selectionRect.y2) * cellSize;
      const w = Math.max(4, Math.abs(selectionRect.x2 - selectionRect.x1) * cellSize);
      const h = Math.max(4, Math.abs(selectionRect.y2 - selectionRect.y1) * cellSize);
      const color = selectionColor(selectionState);

      ctx.save();
      ctx.globalAlpha = selectionState === 'exact' ? 0.14 : 0.08;
      ctx.fillStyle = color;
      ctx.fillRect(minX, minY, w, h);
      ctx.globalAlpha = 1;

      if (selectionState === 'exact') {
        ctx.shadowColor = STUDIO.exactGlow;
        ctx.shadowBlur = 12;
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = selectionState === 'exact' ? 2.8 : 2;
      ctx.setLineDash([7, 4]);
      if (!reducedMotion) {
        ctx.lineDashOffset = -elapsed * (selectionState === 'exact' ? 42 : 20);
      }
      ctx.strokeRect(minX, minY, w, h);
      ctx.setLineDash([]);

      // Heavy precision corner brackets
      const tick = Math.min(15, w * 0.34, h * 0.34);
      ctx.lineWidth = selectionState === 'exact' ? 4.2 : 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(minX, minY + tick);
      ctx.lineTo(minX, minY);
      ctx.lineTo(minX + tick, minY);
      ctx.moveTo(minX + w - tick, minY);
      ctx.lineTo(minX + w, minY);
      ctx.lineTo(minX + w, minY + tick);
      ctx.moveTo(minX + w, minY + h - tick);
      ctx.lineTo(minX + w, minY + h);
      ctx.lineTo(minX + w - tick, minY + h);
      ctx.moveTo(minX + tick, minY + h);
      ctx.lineTo(minX, minY + h);
      ctx.lineTo(minX, minY + h - tick);
      ctx.stroke();

      // Crackling electric/luminous energy chain connecting 2+ selected apples
      if (orderedSelectedIds.length >= 2) {
        const chainJitter = reducedMotion ? 0 : selectionState === 'exact' ? 5.5 : 2.8;
        ctx.beginPath();
        let started = false;
        let prevX = 0;
        let prevY = 0;
        for (let i = 0; i < orderedSelectedIds.length; i += 1) {
          const c = cells[orderedSelectedIds[i]];
          if (!c || c.cleared) continue;
          const px = boardX + (c.col + 0.5) * cellSize;
          const py = boardY + (c.row + 0.5) * cellSize;
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            const mx = (prevX + px) * 0.5 + Math.sin(elapsed * 45 + i * 3.7) * chainJitter;
            const my = (prevY + py) * 0.5 + Math.cos(elapsed * 52 + i * 2.9) * chainJitter;
            ctx.lineTo(mx, my);
            ctx.lineTo(px, py);
          }
          prevX = px;
          prevY = py;
        }
        ctx.strokeStyle = selectionState === 'exact' ? STUDIO.exactGlow : color;
        ctx.lineWidth = selectionState === 'exact' ? 4.5 : 2.6;
        ctx.globalAlpha = 0.55;
        ctx.stroke();

        ctx.strokeStyle = selectionState === 'exact' ? '#fff7b8' : '#ffffff';
        ctx.lineWidth = selectionState === 'exact' ? 2.0 : 1.2;
        ctx.globalAlpha = 0.9;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3) Sliced Illustrated Apple Halves tumbling apart with juicy physics
    for (let i = slicedHalves.length - 1; i >= 0; i -= 1) {
      const sh = slicedHalves[i];
      sh.age += dt;
      if (sh.age >= sh.life) {
        slicedHalves.splice(i, 1);
        continue;
      }
      const t = sh.age / sh.life;
      sh.vy += 680 * dt;
      sh.x += sh.vx * dt;
      sh.y += sh.vy * dt;
      sh.rot += sh.vRot * dt;

      const sprite = sh.isGolden
        ? sh.side < 0
          ? halfLeftGold
          : halfRightGold
        : sh.side < 0
          ? halfLeftRed
          : halfRightRed;
      if (sprite) {
        const scale = 1.06 - t * 0.25;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.pow(1 - t, 1.15));
        ctx.translate(sh.x, sh.y);
        ctx.rotate(sh.rot);
        ctx.scale(scale, scale);
        ctx.drawImage(sprite, -spriteHalfLogical, -spriteHalfLogical, drawSize, drawSize);
        ctx.restore();
      }
    }

    // 4) Diagonal Energy Cut Slash Streaks
    for (let i = slashStreaks.length - 1; i >= 0; i -= 1) {
      const sl = slashStreaks[i];
      sl.age += dt;
      if (sl.age >= sl.life) {
        slashStreaks.splice(i, 1);
        continue;
      }
      const t = sl.age / sl.life;
      const alpha = Math.pow(1 - t, 1.3);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      ctx.shadowColor = sl.color;
      ctx.shadowBlur = 16;
      ctx.strokeStyle = sl.color;
      ctx.lineWidth = Math.max(2, (1 - t) * 10);
      ctx.beginPath();
      ctx.moveTo(sl.x1, sl.y1);
      ctx.lineTo(sl.x2, sl.y2);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1, (1 - t) * 4.5);
      ctx.stroke();
      ctx.restore();
    }

    // 5) Expanding Concentric Juicy Splash Rings
    for (let i = popRings.length - 1; i >= 0; i -= 1) {
      const ring = popRings[i];
      ring.age += dt;
      if (ring.age >= ring.life) {
        popRings.splice(i, 1);
        continue;
      }
      const t = ring.age / ring.life;
      const eased = 1 - Math.pow(1 - t, 3);
      const r = ring.startR + (ring.endR - ring.startR) * eased;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.82;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(1.2, 3.2 * (1 - t));
      if (ring.dashed) {
        ctx.setLineDash([6, 4]);
      }
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 6) Glossy Directional Teardrop Juice Droplets & 4-Point Arcade Starbursts
    for (let i = juiceParticles.length - 1; i >= 0; i -= 1) {
      const sp = juiceParticles[i];
      sp.age += dt;
      if (sp.age >= sp.life) {
        juiceParticles.splice(i, 1);
        continue;
      }
      const t = sp.age / sp.life;
      sp.vx *= Math.max(0, 1 - dt * 2.4);
      sp.vy = sp.vy * Math.max(0, 1 - dt * 1.8) + 420 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.rot += sp.vRot * dt;

      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - Math.pow(t, 1.4));
      ctx.translate(sp.x, sp.y);
      ctx.fillStyle = sp.color;
      if (sp.shape === 'tear') {
        const ang = Math.atan2(sp.vy, sp.vx);
        ctx.rotate(ang);
        const s = sp.size * (1 - t * 0.35);
        ctx.beginPath();
        ctx.moveTo(s * 1.45, 0);
        ctx.quadraticCurveTo(0, s * 0.72, -s * 0.85, 0);
        ctx.quadraticCurveTo(0, -s * 0.72, s * 1.45, 0);
        ctx.fill();
      } else if (sp.shape === 'star4') {
        ctx.rotate(sp.rot);
        const s = sp.size * 1.25 * (1 - t * 0.25);
        const inner = s * 0.3;
        ctx.beginPath();
        for (let k = 0; k < 8; k += 1) {
          const rad = k % 2 === 0 ? s : inner;
          const a = (k * Math.PI) / 4;
          if (k === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
          else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, sp.size * 0.7 * (1 - t * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();
  };

  const hasPendingAnimation = (): boolean =>
    slicedHalves.length > 0 ||
    slashStreaks.length > 0 ||
    popRings.length > 0 ||
    juiceParticles.length > 0 ||
    boardShake > 0.001 ||
    feverLevel > 0.15 ||
    hasActiveHint ||
    (selectionRect !== null && !reducedMotion);

  const scheduleLoop = (): void => {
    if (disposed || rafId !== 0) return;
    lastTime = performance.now();
    rafId = window.requestAnimationFrame(tick);
  };

  const tick = (now: number): void => {
    rafId = 0;
    if (disposed) return;
    if (document.hidden) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
    lastTime = now;
    elapsed += dt;

    const needsContinuousAnimation = hasPendingAnimation();

    if (dirty || needsContinuousAnimation) {
      dirty = false;
      drawFrame(dt);
    }

    if (needsContinuousAnimation) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const onVisibilityChange = () => {
    if (!document.hidden && (dirty || hasPendingAnimation())) scheduleLoop();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const requestPaintNow = (): void => {
    dirty = true;
    if (!disposed && !document.hidden) {
      const now = performance.now();
      const dt = Math.min(0.033, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      elapsed += dt;
      dirty = false;
      drawFrame(dt);
      if (hasPendingAnimation()) {
        scheduleLoop();
      }
    }
  };

  const hydrateStudioAssets = (): void => {
    if (!redAppleImg) {
      void loadMinigameImage(MINIGAME_ASSETS.paperTokenRed).then((img) => {
        if (disposed || !img) return;
        redAppleImg = img;
        rebuildTokenSprites();
        dirty = true;
        scheduleLoop();
      });
    }
    if (!goldAppleImg) {
      void loadMinigameImage(MINIGAME_ASSETS.paperTokenGold).then((img) => {
        if (disposed || !img) return;
        goldAppleImg = img;
        rebuildTokenSprites();
        dirty = true;
        scheduleLoop();
      });
    }
    if (!softAppleImg) {
      void loadMinigameImage(MINIGAME_ASSETS.paperTokenSoft).then((img) => {
        if (disposed || !img) return;
        softAppleImg = img;
        if (softColors) {
          rebuildTokenSprites();
          dirty = true;
          scheduleLoop();
        }
      });
    }
    if (!paperGrainImg) {
      void loadMinigameImage(MINIGAME_ASSETS.paperCottonGrain).then((img) => {
        if (disposed || !img) return;
        paperGrainImg = img;
        rebuildBackgroundCache();
        dirty = true;
        scheduleLoop();
      });
    }
    if (!deskWoodImg) {
      void loadMinigameImage(MINIGAME_ASSETS.paperDeskWood).then((img) => {
        if (disposed || !img) return;
        deskWoodImg = img;
        rebuildBackgroundCache();
        dirty = true;
        scheduleLoop();
      });
    }
  };

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    viewportW = Math.max(2, Math.floor(width));
    viewportH = Math.max(2, Math.floor(height));
    currentDpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(viewportW * currentDpr);
    canvas.height = Math.floor(viewportH * currentDpr);
    ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);
    cachedRect = canvas.getBoundingClientRect();
    computeLayout();
    scheduleLoop();
  };

  hydrateStudioAssets();
  resize(viewportW, viewportH);

  return {
    syncBoard(nextCells, cols, rows) {
      cells = nextCells;
      if (cols !== boardCols || rows !== boardRows) {
        boardCols = cols;
        boardRows = rows;
        computeLayout();
      }
      dirty = true;
      scheduleLoop();
    },
    setSelection(rect, ids, state) {
      selectionRect = rect;
      selectedMask.fill(0);
      orderedSelectedIds = [];
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        if (id >= 0 && id < MAX_CELLS) {
          selectedMask[id] = 1;
          orderedSelectedIds.push(id);
        }
      }
      selectionState = state;
      requestPaintNow();
    },
    setHintIds(ids) {
      hintMask.fill(0);
      hasActiveHint = ids.length > 0;
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        if (id >= 0 && id < MAX_CELLS) hintMask[id] = 1;
      }
      dirty = true;
      scheduleLoop();
    },
    triggerBurst(event: AppleStageBurstEvent) {
      if (!reducedMotion) {
        const cx = boardX + event.centroidCol * cellSize;
        const cy = boardY + event.centroidRow * cellSize;
        const hasGolden = event.goldenCount > 0;

        boardShake = Math.min(
          1.1,
          0.25 + event.clearedCells.length * 0.08 + (hasGolden ? 0.45 : 0) + Math.min(0.3, event.combo * 0.06)
        );

        // Diagonal luminous slash streak cutting through cleared apple cluster
        let minPx = cx;
        let maxPx = cx;
        let minPy = cy;
        let maxPy = cy;
        for (const c of event.clearedCells) {
          const px = boardX + (c.col + 0.5) * cellSize;
          const py = boardY + (c.row + 0.5) * cellSize;
          if (px < minPx) minPx = px;
          if (px > maxPx) maxPx = px;
          if (py < minPy) minPy = py;
          if (py > maxPy) maxPy = py;
        }
        const padSlash = cellSize * 0.85;
        slashStreaks.push({
          x1: minPx - padSlash,
          y1: maxPy + padSlash * 0.45,
          x2: maxPx + padSlash,
          y2: minPy - padSlash * 0.45,
          color: hasGolden ? STUDIO.gold : STUDIO.exactGlow,
          age: 0,
          life: 0.28,
        });

        popRings.push({
          x: cx,
          y: cy,
          startR: cellSize * 0.45,
          endR: cellSize * (2.1 + event.clearedCells.length * 0.4),
          color: hasGolden ? STUDIO.gold : STUDIO.exactGlow,
          age: 0,
          life: 0.54,
          dashed: true,
        });

        const juicePalette = hasGolden
          ? ['#ffbf1f', '#ffe57f', '#ff5733', '#29d173']
          : ['#eb3238', '#ff7b3b', '#29d173', '#ffd23f'];
        const shapes: readonly ('tear' | 'star4' | 'dot')[] = ['tear', 'star4', 'tear', 'dot'];

        for (const cell of event.clearedCells) {
          const px = boardX + (cell.col + 0.5) * cellSize;
          const py = boardY + (cell.row + 0.5) * cellSize;

          // Slice every cleared illustrated apple cleanly into tumbling Left & Right halves!
          for (const side of [-1, 1] as const) {
            slicedHalves.push({
              x: px + side * cellSize * 0.08,
              y: py,
              vx: side * (95 + Math.random() * 85),
              vy: -(160 + Math.random() * 110),
              rot: side * 0.14,
              vRot: side * (3.6 + Math.random() * 3.8),
              side,
              isGolden: cell.isGolden,
              age: 0,
              life: SLICE_LIFE_SEC + Math.random() * 0.12,
            });
          }

          popRings.push({
            x: px,
            y: py,
            startR: cellSize * 0.28,
            endR: cellSize * 0.96,
            color: cell.isGolden ? STUDIO.gold : STUDIO.ruby,
            age: 0,
            life: 0.42,
            dashed: false,
          });

          // Lush directional juice splash droplets + 4-point starburst sparkles
          const burstN = cell.isGolden ? 14 : 10;
          for (let k = 0; k < burstN; k += 1) {
            const ang = (k / burstN) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
            const speed = 115 + Math.random() * 195;
            juiceParticles.push({
              x: px + Math.cos(ang) * cellSize * 0.15,
              y: py + Math.sin(ang) * cellSize * 0.15,
              vx: Math.cos(ang) * speed,
              vy: Math.sin(ang) * speed - 75,
              size: 3.8 + Math.random() * 4.2,
              rot: ang,
              vRot: (Math.random() - 0.5) * 9,
              color: juicePalette[k % juicePalette.length],
              shape: shapes[k % shapes.length],
              age: 0,
              life: 0.44 + Math.random() * 0.24,
            });
          }
        }
      }
      dirty = true;
      scheduleLoop();
    },
    setFeverLevel(level) {
      feverLevel = Math.max(0, Math.min(1, level));
      if (feverLevel > 0.15) {
        scheduleLoop();
      } else {
        dirty = true;
      }
    },
    setSoftColors(soft) {
      if (softColors === soft) return;
      softColors = soft;
      rebuildTokenSprites();
      dirty = true;
      scheduleLoop();
    },
    setHighFx() {
      // Pre-baked 2D sprite engine runs effortlessly at 60-120fps
    },
    setReducedMotion(reduced) {
      reducedMotion = reduced;
    },
    clientToGrid(clientX, clientY) {
      const rect = cachedRect ?? canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || cellSize <= 0) return null;
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      return {
        col: Math.max(-0.5, Math.min(boardCols + 0.5, (localX - boardX) / cellSize)),
        row: Math.max(-0.5, Math.min(boardRows + 0.5, (localY - boardY) / cellSize)),
      };
    },
    gridToClient(col, row) {
      return {
        x: boardX + col * cellSize,
        y: boardY + row * cellSize,
      };
    },
    refreshRect() {
      cachedRect = canvas.getBoundingClientRect();
    },
    resize,
    dispose() {
      if (disposed) return;
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      bgCache = null;
      halfLeftRed = null;
      halfRightRed = null;
      halfLeftGold = null;
      halfRightGold = null;
      for (let i = 0; i < 10; i += 1) {
        tokenSprites[i] = null;
        goldSprites[i] = null;
      }
    },
  };
}
