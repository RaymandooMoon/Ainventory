/**
 * Tiny pixel canvas for Mooncrew avatars (D8, Stitch mockups 3+4).
 * A layer is a 32×48 array of hex colours (or null for transparent). Layers are
 * painted by pure builders, outlined with 1px ink, then stacked:
 * 0 shadow · 1 body · 2 outfit · 3 hair · 4 accessory · 5 bubble. Feet sit on the
 * anchor (16, 46).
 */

export const PIXEL_W = 32;
export const PIXEL_H = 48;
export const PIXEL_ANCHOR = Object.freeze({ x: 16, y: 46 });
export const PIXEL_INK = '#2B2D5C';

export type PixelColor = string;
export type PixelLayer = readonly (PixelColor | null)[];

export interface Painter {
  px(x: number, y: number, color: PixelColor): void;
  rect(x: number, y: number, w: number, h: number, color: PixelColor): void;
  ellipse(cx: number, cy: number, rx: number, ry: number, color: PixelColor, keep?: (x: number, y: number) => boolean): void;
  get(x: number, y: number): PixelColor | null;
}

const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < PIXEL_W && y < PIXEL_H;

/** Runs a builder on a fresh transparent layer and returns the finished layer. */
export function paintLayer(draw: (p: Painter) => void): PixelLayer {
  const cells: (PixelColor | null)[] = new Array(PIXEL_W * PIXEL_H).fill(null);
  const px = (x: number, y: number, color: PixelColor) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (inside(ix, iy)) cells[iy * PIXEL_W + ix] = color;
  };
  const painter: Painter = {
    px,
    rect(x, y, w, h, color) {
      for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) px(x + i, y + j, color);
    },
    ellipse(cx, cy, rx, ry, color, keep = () => true) {
      for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
        for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
          const d = ((x - cx) / (rx + 0.5)) ** 2 + ((y - cy) / (ry + 0.5)) ** 2;
          if (d <= 1 && keep(x, y)) px(x, y, color);
        }
      }
    },
    get: (x, y) => (inside(x, y) ? cells[y * PIXEL_W + x] : null),
  };
  draw(painter);
  return Object.freeze(cells);
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

/** Adds a 1px ink outline around every opaque pixel (4-neighbour), on transparent cells only. */
export function outlineLayer(layer: PixelLayer, ink: PixelColor = PIXEL_INK): PixelLayer {
  return Object.freeze(
    layer.map((cell, i) => {
      if (cell) return cell;
      const x = i % PIXEL_W;
      const y = Math.floor(i / PIXEL_W);
      const touches = NEIGHBOURS.some(([dx, dy]) => inside(x + dx, y + dy) && layer[(y + dy) * PIXEL_W + x + dx]);
      return touches ? ink : null;
    })
  );
}

/** Stacks layers bottom-first; a later opaque pixel replaces an earlier one. */
export function stackLayers(layers: readonly PixelLayer[]): PixelLayer {
  return Object.freeze(
    Array.from({ length: PIXEL_W * PIXEL_H }, (_, i) =>
      layers.reduce<PixelColor | null>((acc, layer) => layer[i] ?? acc, null)
    )
  );
}

/** Rows of single characters for tests and debugging: '.' transparent, '#' ink, 'o' any other colour. */
export function layerToRows(layer: PixelLayer): string[] {
  return Array.from({ length: PIXEL_H }, (_, y) =>
    layer.slice(y * PIXEL_W, (y + 1) * PIXEL_W).map((c) => (!c ? '.' : c === PIXEL_INK ? '#' : 'o')).join('')
  );
}

function hexToRgba(hex: string): [number, number, number, number] {
  const h = hex.replace('#', '');
  const n = (k: number) => parseInt(h.slice(k, k + 2), 16);
  return [n(0), n(2), n(4), h.length >= 8 ? n(6) : 255];
}

/** RGBA bytes for ImageData (32×48×4). */
export function layerToRgba(layer: PixelLayer): Uint8ClampedArray {
  const out = new Uint8ClampedArray(PIXEL_W * PIXEL_H * 4);
  layer.forEach((cell, i) => {
    if (cell) out.set(hexToRgba(cell), i * 4);
  });
  return out;
}
