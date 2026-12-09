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

interface PopToken2D {
  x: number;
  y: number;
  value: number;
  isGolden: boolean;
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

interface InkSpark2D {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  color: string;
  shape: 'diamond' | 'tick' | 'dot';
  age: number;
  life: number;
}

const MAX_CELLS = 170;
const POP_LIFE_SEC = 0.34;

/** Paper 2D palette — achromatic cotton paper + ink, single vermilion accent on tokens. */
const PAPER = {
  page: '#efefec',
  board: '#ffffff',
  boardEdge: '#d8d8d2',
  gridLine: 'rgba(28, 28, 30, 0.055)',
  ink: '#1c1c1e',
  exact: '#1f8a4c',
  over: '#c62828',
  token: '#e5484d',
  tokenSoft: '#d4898b',
  gold: '#f2b300',
  goldSoft: '#e2c472',
} as const;

/**
 * High-Performance Paper 2D Canvas Renderer — Ainvtry's own flat, minimal editorial board style
 * upgraded with Nano Banana 3 archival cotton paper grain, letterpress gouache token stamps,
 * and refined architectural ink-stamp & drafting VFX.
 * Preserves instant 0-lag drag responsiveness:
 * - Pre-bakes Hi-DPI offscreen stamps (Nano Banana 3 letterpress WebP + crisp digits 1..9) once per resize/tint.
 * - Pre-bakes archival cotton-rag page + card + hairline graph grid into `bgCache` (0ms per-frame overhead).
 * - Uses zero-allocation `Uint8Array` bitmasks, cached `DOMRect`, and synchronous drag painting.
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
  const hintMask = new Uint8Array(MAX_CELLS);
  let hasActiveHint = false;
  let selectionRect: GridSelectionRect | null = null;
  let selectionState: SelectionVisualState = 'idle';
  let softColors = Boolean(options.softColors);
  let reducedMotion = false;

  let viewportW = Math.max(2, canvas.clientWidth || 960);
  let viewportH = Math.max(2, canvas.clientHeight || 600);
  let currentDpr = 1;
  let cachedRect: DOMRect | null = null;
  let boardX = 0;
  let boardY = 0;
  let cellSize = 40;

  // Nano Banana 3 decoded Paper 2D editorial art handles
  let redTokenImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperTokenRed);
  let goldTokenImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperTokenGold);
  let softTokenImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperTokenSoft);
  let paperGrainImg: HTMLImageElement | null = getCachedMinigameImageSync(MINIGAME_ASSETS.paperCottonGrain);

  // Offscreen sprite & static background caches
  let bgCache: HTMLCanvasElement | null = null;
  let spritePixelSize = 0;
  let spriteHalfLogical = 0;
  const tokenSprites: (HTMLCanvasElement | null)[] = new Array(10).fill(null);
  const goldSprites: (HTMLCanvasElement | null)[] = new Array(10).fill(null);

  const popTokens: PopToken2D[] = [];
  const popRings: PopRing2D[] = [];
  const inkSparks: InkSpark2D[] = [];
  let disposed = false;
  let rafId = 0;
  let dirty = true;
  let lastTime = performance.now();
  let elapsed = 0;

  const paintFlatTokenStamp = (
    c: CanvasRenderingContext2D,
    r: number,
    value: number,
    isGolden: boolean
  ): void => {
    const artImg = isGolden ? goldTokenImg : softColors ? softTokenImg ?? redTokenImg : redTokenImg;
    if (artImg) {
      // Letterpress matte pigment disc + minimal ink stem (measured disc center y=0.569)
      const drawDim = r * 2.04;
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'high';
      c.drawImage(artImg, -drawDim * 0.5, -drawDim * 0.57, drawDim, drawDim);
    } else {
      c.fillStyle = isGolden
        ? softColors
          ? PAPER.goldSoft
          : PAPER.gold
        : softColors
          ? PAPER.tokenSoft
          : PAPER.token;
      c.beginPath();
      c.arc(0, 0, r * 0.86, 0, Math.PI * 2);
      c.fill();

      c.strokeStyle = PAPER.ink;
      c.lineWidth = Math.max(1.4, r * 0.1);
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(0, -r * 0.8);
      c.lineTo(0, -r * 1.02);
      c.stroke();
    }

    // Crisp editorial tabular numeral centered inside the pigment disc
    c.font = `750 ${Math.max(12, Math.round(r * 1.04))}px 'Pretendard Variable', 'SF Pro Text', system-ui, -apple-system, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = isGolden ? PAPER.ink : '#ffffff';
    c.fillText(String(value), 0, r * 0.05);
  };

  const rebuildTokenSprites = (): void => {
    if (typeof document === 'undefined' || cellSize <= 0) return;
    const tokenRadius = cellSize * 0.4;
    const logicalBox = Math.ceil(tokenRadius * 2.55);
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
        paintFlatTokenStamp(octx, tokenRadius, digit, isGolden);
      }
    }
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
    bctx.fillStyle = PAPER.page;
    bctx.fillRect(0, 0, viewportW, viewportH);

    // Subtle tiled archival Japanese cotton-rag paper texture on desk surface
    const grainPattern = paperGrainImg ? bctx.createPattern(paperGrainImg, 'repeat') : null;
    if (grainPattern) {
      bctx.save();
      bctx.globalAlpha = 0.65;
      bctx.fillStyle = grainPattern;
      bctx.fillRect(0, 0, viewportW, viewportH);
      bctx.restore();
    }

    const pad = Math.max(8, cellSize * 0.24);
    const frameX = boardX - pad;
    const frameY = boardY - pad;
    const frameW = boardCols * cellSize + pad * 2;
    const frameH = boardRows * cellSize + pad * 2;

    bctx.save();
    bctx.shadowColor = 'rgba(20, 20, 22, 0.08)';
    bctx.shadowBlur = 18;
    bctx.shadowOffsetY = 3;
    bctx.fillStyle = PAPER.board;
    bctx.beginPath();
    bctx.roundRect(frameX, frameY, frameW, frameH, 12);
    bctx.fill();
    bctx.restore();

    // Very subtle tactile cotton tooth inside the white archival card
    if (grainPattern) {
      bctx.save();
      bctx.beginPath();
      bctx.roundRect(frameX, frameY, frameW, frameH, 12);
      bctx.clip();
      bctx.globalAlpha = 0.24;
      bctx.fillStyle = grainPattern;
      bctx.fillRect(frameX, frameY, frameW, frameH);
      bctx.restore();
    }

    bctx.strokeStyle = PAPER.boardEdge;
    bctx.lineWidth = 1;
    bctx.beginPath();
    bctx.roundRect(frameX + 0.5, frameY + 0.5, frameW - 1, frameH - 1, 12);
    bctx.stroke();

    // Fine drafting registration marks at outer corners of the archival board
    const regLen = Math.max(6, Math.min(11, pad * 0.72));
    const regOff = 5;
    bctx.strokeStyle = 'rgba(28, 28, 30, 0.22)';
    bctx.lineWidth = 1;
    bctx.beginPath();
    bctx.moveTo(frameX - regOff, frameY + regLen);
    bctx.lineTo(frameX - regOff, frameY - regOff);
    bctx.lineTo(frameX + regLen, frameY - regOff);
    bctx.moveTo(frameX + frameW - regLen, frameY - regOff);
    bctx.lineTo(frameX + frameW + regOff, frameY - regOff);
    bctx.lineTo(frameX + frameW + regOff, frameY + regLen);
    bctx.moveTo(frameX - regOff, frameY + frameH - regLen);
    bctx.lineTo(frameX - regOff, frameY + frameH + regOff);
    bctx.lineTo(frameX + regLen, frameY + frameH + regOff);
    bctx.moveTo(frameX + frameW - regLen, frameY + frameH + regOff);
    bctx.lineTo(frameX + frameW + regOff, frameY + frameH + regOff);
    bctx.lineTo(frameX + frameW + regOff, frameY + frameH - regLen);
    bctx.stroke();

    // Hairline cell grid (archival graph-paper feel)
    bctx.strokeStyle = PAPER.gridLine;
    bctx.lineWidth = 1;
    bctx.beginPath();
    for (let c = 1; c < boardCols; c += 1) {
      const x = Math.round(boardX + c * cellSize) + 0.5;
      bctx.moveTo(x, boardY);
      bctx.lineTo(x, boardY + boardRows * cellSize);
    }
    for (let r = 1; r < boardRows; r += 1) {
      const y = Math.round(boardY + r * cellSize) + 0.5;
      bctx.moveTo(boardX, y);
      bctx.lineTo(boardX + boardCols * cellSize, y);
    }
    bctx.stroke();
  };

  const computeLayout = (): void => {
    const padX = Math.max(16, viewportW * 0.04);
    const padY = Math.max(16, viewportH * 0.04);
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
    state === 'exact' ? PAPER.exact : state === 'over' ? PAPER.over : PAPER.ink;

  const drawFrame = (dt: number): void => {
    if (bgCache) {
      ctx.drawImage(bgCache, 0, 0, viewportW, viewportH);
    } else {
      ctx.fillStyle = PAPER.page;
      ctx.fillRect(0, 0, viewportW, viewportH);
    }

    const drawSize = spriteHalfLogical * 2;
    const markInset = cellSize * 0.08;
    const markSize = cellSize - markInset * 2;
    const markStrokeW = Math.max(1.5, cellSize * 0.05);
    const exactScale = selectionState === 'exact' ? 0.96 + 0.03 * Math.sin(elapsed * 14) : 0.92;

    // Draw all active letterpress tokens using pre-baked Hi-DPI sprite stamps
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
        ctx.lineWidth = isSelected && selectionState === 'exact' ? markStrokeW * 1.25 : markStrokeW;
        if (isSelected) {
          const selCol = selectionColor(selectionState);
          if (selectionState === 'exact') {
            ctx.fillStyle = 'rgba(31, 138, 76, 0.09)';
            ctx.beginPath();
            ctx.roundRect(cellX + markInset, cellY + markInset, markSize, markSize, cellSize * 0.18);
            ctx.fill();
          }
          ctx.strokeStyle = selCol;
          ctx.globalAlpha = 1;
        } else {
          ctx.strokeStyle = PAPER.ink;
          ctx.globalAlpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(elapsed * 7.0));
        }
        ctx.beginPath();
        ctx.roundRect(cellX + markInset, cellY + markInset, markSize, markSize, cellSize * 0.18);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      const sprite = (cell.isGolden ? goldSprites : tokenSprites)[cell.value];
      if (sprite) {
        if (isSelected) {
          const scaled = drawSize * exactScale;
          ctx.drawImage(sprite, cx - scaled * 0.5, cy - scaled * 0.5, scaled, scaled);
        } else {
          ctx.drawImage(sprite, cx - spriteHalfLogical, cy - spriteHalfLogical, drawSize, drawSize);
        }
      }
    }

    // Ink drag rectangle with animated drafting dashes & precision corner ticks
    if (selectionRect) {
      const minX = boardX + Math.min(selectionRect.x1, selectionRect.x2) * cellSize;
      const minY = boardY + Math.min(selectionRect.y1, selectionRect.y2) * cellSize;
      const w = Math.max(4, Math.abs(selectionRect.x2 - selectionRect.x1) * cellSize);
      const h = Math.max(4, Math.abs(selectionRect.y2 - selectionRect.y1) * cellSize);
      const color = selectionColor(selectionState);

      ctx.save();
      ctx.globalAlpha = selectionState === 'exact' ? 0.1 : 0.06;
      ctx.fillStyle = color;
      ctx.fillRect(minX, minY, w, h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = selectionState === 'exact' ? 2 : 1.5;
      ctx.setLineDash([6, 4]);
      if (selectionState === 'exact' && !reducedMotion) {
        ctx.lineDashOffset = -elapsed * 28;
      }
      ctx.strokeRect(minX, minY, w, h);
      ctx.setLineDash([]);

      const tick = Math.min(13, w * 0.3, h * 0.3);
      ctx.lineWidth = selectionState === 'exact' ? 3.5 : 3;
      ctx.lineCap = 'square';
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
      ctx.restore();
    }

    // In-place letterpress pop: token swells cleanly and fades with ease-out
    for (let i = popTokens.length - 1; i >= 0; i -= 1) {
      const pt = popTokens[i];
      pt.age += dt;
      if (pt.age >= pt.life) {
        popTokens.splice(i, 1);
        continue;
      }
      const t = pt.age / pt.life;
      const eased = 1 - Math.pow(1 - t, 3);
      const sprite = (pt.isGolden ? goldSprites : tokenSprites)[pt.value];
      if (sprite) {
        const scaled = drawSize * (1 + 0.38 * eased);
        ctx.save();
        ctx.globalAlpha = Math.pow(1 - t, 1.3);
        ctx.drawImage(sprite, pt.x - scaled * 0.5, pt.y - scaled * 0.5, scaled, scaled);
        ctx.restore();
      }
    }

    // Expanding concentric architectural ink ripples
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
      ctx.globalAlpha = (1 - t) * 0.72;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(1, 2.2 * (1 - t));
      if (ring.dashed) {
        ctx.setLineDash([4, 4]);
      }
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Minimalist architectural ink ticks & geometric paper confetti
    for (let i = inkSparks.length - 1; i >= 0; i -= 1) {
      const sp = inkSparks[i];
      sp.age += dt;
      if (sp.age >= sp.life) {
        inkSparks.splice(i, 1);
        continue;
      }
      const t = sp.age / sp.life;
      sp.vx *= Math.max(0, 1 - dt * 4.5);
      sp.vy *= Math.max(0, 1 - dt * 4.5);
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.rot += sp.vRot * dt;

      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.translate(sp.x, sp.y);
      ctx.rotate(sp.rot);
      ctx.fillStyle = sp.color;
      ctx.strokeStyle = sp.color;
      if (sp.shape === 'tick') {
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-sp.size, 0);
        ctx.lineTo(sp.size, 0);
        ctx.stroke();
      } else if (sp.shape === 'diamond') {
        const s = sp.size * (1 - t * 0.35);
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s, 0);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, sp.size * 0.65 * (1 - t * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  };

  const hasPendingAnimation = (): boolean =>
    popTokens.length > 0 ||
    popRings.length > 0 ||
    inkSparks.length > 0 ||
    hasActiveHint ||
    (selectionRect !== null && selectionState === 'exact' && !reducedMotion);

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

  // Async hydrate any Nano Banana 3 Paper 2D assets not yet decoded in cache
  const hydratePaperAssets = (): void => {
    if (!redTokenImg) {
      void loadMinigameImage(MINIGAME_ASSETS.paperTokenRed).then((img) => {
        if (disposed || !img) return;
        redTokenImg = img;
        rebuildTokenSprites();
        dirty = true;
        scheduleLoop();
      });
    }
    if (!goldTokenImg) {
      void loadMinigameImage(MINIGAME_ASSETS.paperTokenGold).then((img) => {
        if (disposed || !img) return;
        goldTokenImg = img;
        rebuildTokenSprites();
        dirty = true;
        scheduleLoop();
      });
    }
    if (!softTokenImg) {
      void loadMinigameImage(MINIGAME_ASSETS.paperTokenSoft).then((img) => {
        if (disposed || !img) return;
        softTokenImg = img;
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

  hydratePaperAssets();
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
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        if (id >= 0 && id < MAX_CELLS) selectedMask[id] = 1;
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

        // Centroid editorial drafting compass ring on multi-clears / combos / golden pops
        if (event.clearedCells.length >= 3 || event.combo >= 2 || hasGolden) {
          popRings.push({
            x: cx,
            y: cy,
            startR: cellSize * 0.4,
            endR: cellSize * (1.8 + event.clearedCells.length * 0.35),
            color: hasGolden ? PAPER.gold : PAPER.exact,
            age: 0,
            life: POP_LIFE_SEC * 1.55,
            dashed: true,
          });
        }

        const sparkPalette = hasGolden
          ? [PAPER.gold, PAPER.ink, PAPER.exact]
          : [PAPER.exact, PAPER.token, PAPER.ink];
        const shapes: readonly ('diamond' | 'tick' | 'dot')[] = ['tick', 'diamond', 'dot'];

        for (const cell of event.clearedCells) {
          const px = boardX + (cell.col + 0.5) * cellSize;
          const py = boardY + (cell.row + 0.5) * cellSize;
          popTokens.push({
            x: px,
            y: py,
            value: cell.value,
            isGolden: cell.isGolden,
            age: 0,
            life: POP_LIFE_SEC,
          });
          popRings.push({
            x: px,
            y: py,
            startR: cellSize * 0.28,
            endR: cellSize * 0.82,
            color: cell.isGolden ? PAPER.gold : PAPER.exact,
            age: 0,
            life: POP_LIFE_SEC * 1.35,
            dashed: false,
          });

          // Crisp minimal geometric drafting bursts radiating outward from popped cell
          for (let k = 0; k < 6; k += 1) {
            const ang = (k / 6) * Math.PI * 2 + Math.random() * 0.45;
            const speed = 75 + Math.random() * 115;
            inkSparks.push({
              x: px + Math.cos(ang) * cellSize * 0.16,
              y: py + Math.sin(ang) * cellSize * 0.16,
              vx: Math.cos(ang) * speed,
              vy: Math.sin(ang) * speed,
              size: 2.5 + Math.random() * 2.8,
              rot: ang,
              vRot: (Math.random() - 0.5) * 6,
              color: sparkPalette[k % sparkPalette.length],
              shape: shapes[k % shapes.length],
              age: 0,
              life: 0.34 + Math.random() * 0.16,
            });
          }
        }
      }
      dirty = true;
      scheduleLoop();
    },
    setFeverLevel() {
      // Paper 2D stays calm and editorial regardless of fever level
    },
    setSoftColors(soft) {
      if (softColors === soft) return;
      softColors = soft;
      rebuildTokenSprites();
      dirty = true;
      scheduleLoop();
    },
    setHighFx() {
      // Pre-baked 2D sprite engine always runs effortlessly at 60-120fps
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
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      bgCache = null;
      for (let i = 0; i < 10; i += 1) {
        tokenSprites[i] = null;
        goldSprites[i] = null;
      }
    },
  };
}
