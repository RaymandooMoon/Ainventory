export type Rgb = readonly [number, number, number];
export type Pt = readonly [number, number];

export const SLATE: Rgb = [148, 163, 184];
export const SAGE: Rgb = [94, 156, 126];
export const MUTED_SAGE: Rgb = [98, 147, 126];
export const COBALT: Rgb = [77, 121, 184];
export const MAUVE: Rgb = [142, 111, 158];
export const TERRACOTTA: Rgb = [179, 131, 104];
export const WARM_STONE: Rgb = [216, 207, 196];

export const SHIRT_ITEM = {
  id: 101,
  name: '화이트 옥스퍼드 셔츠',
  category: 'top',
  subcategory: 'shirt',
  color_name: '화이트',
  colorName: 'white',
  color_hex: '#F8F8F8',
  colorHex: '#F8F8F8',
  fabric: 'cotton',
  image_url: '/seed/shirt-white.png',
};

export const SLACKS_ITEM = {
  id: 202,
  name: '차콜 울 슬랙스',
  category: 'bottom',
  subcategory: 'slacks',
  color_name: '차콜',
  colorName: 'charcoal grey',
  color_hex: '#4A4D52',
  colorHex: '#4A4D52',
  fabric: 'wool',
  image_url: '/seed/slacks-grey.png',
};

export const DRESS_ITEM = {
  id: 303,
  name: '블랙 미디 원피스',
  category: 'onepiece',
  subcategory: 'dress',
  color_name: '블랙',
  colorName: 'black',
  color_hex: '#1D1D1F',
  colorHex: '#1D1D1F',
  fabric: 'crepe',
  image_url: '/seed/dress-black.png',
};

export const TRENCH_ITEM = {
  id: 501,
  name: 'Stone Beige Gabardine Single Trench Coat',
  category: 'outer',
  subcategory: 'trench',
  colorName: 'stone beige',
  colorHex: '#C9B79C',
  fabric: 'cotton gabardine',
};

export const FIT_SLACKS_ITEM = {
  id: 502,
  name: 'Charcoal Wool Slacks',
  category: 'bottom',
  subcategory: 'slacks',
  colorName: 'charcoal',
  colorHex: '#3A3B3F',
  fabric: 'wool',
};

export const SRV_TUCK_SLOTS = {
  top: { ...SHIRT_ITEM, slot: 'top', imageDigest: 'd1', garmentDetails: {}, packshot: null },
  bottom: { ...SLACKS_ITEM, slot: 'bottom', imageDigest: 'd2', garmentDetails: {}, packshot: null },
};

export function fillRect(
  buf: Uint8ClampedArray,
  w: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  rgb: Rgb,
  a = 255
): void {
  const rx0 = Math.round(x0);
  const rx1 = Math.round(x1);
  const ry0 = Math.round(y0);
  const ry1 = Math.round(y1);
  for (let y = ry0; y <= ry1; y += 1) {
    for (let x = rx0; x <= rx1; x += 1) {
      const i = (y * w + x) * 4;
      buf[i] = rgb[0];
      buf[i + 1] = rgb[1];
      buf[i + 2] = rgb[2];
      buf[i + 3] = a;
    }
  }
}

export function makeCanvas(w: number, h: number, bg: Rgb = [0, 0, 0], alpha = 255): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  if (bg[0] !== 0 || bg[1] !== 0 || bg[2] !== 0 || alpha !== 0) {
    fillRect(buf, w, 0, w - 1, 0, h - 1, bg, alpha);
  }
  return buf;
}

export function alphaAt(buf: Uint8ClampedArray, w: number, x: number, y: number): number {
  return buf[(y * w + x) * 4 + 3];
}

export function rgbAt(buf: Uint8ClampedArray, w: number, x: number, y: number): [number, number, number, number] {
  const i = (y * w + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}

export function stripExactBgToAiOut(orig: Uint8ClampedArray, bg: Rgb): Uint8ClampedArray {
  const out = new Uint8ClampedArray(orig);
  for (let i = 0; i < out.length; i += 4) {
    if (orig[i] === bg[0] && orig[i + 1] === bg[1] && orig[i + 2] === bg[2]) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
    }
  }
  return out;
}

export function buildForearmAndNeckScene(
  key: Rgb,
  skin: Rgb,
  garment: Rgb,
  stripWidth: number
): { data: Uint8ClampedArray; skinMask: Uint8Array; w: number; h: number } {
  const w = 64;
  const h = 96;
  const data = makeCanvas(w, h, key, 255);
  const skinMask = new Uint8Array(w * h);
  fillRect(data, w, 20, 43, 20, 80, garment);
  fillRect(data, w, 44, 44 + stripWidth - 1, 30, 70, skin);
  fillRect(data, w, 28, 35, 12, 19, skin);
  for (let y = 30; y <= 70; y += 1) {
    for (let x = 44; x < 44 + stripWidth; x += 1) skinMask[y * w + x] = 1;
  }
  for (let y = 12; y <= 19; y += 1) {
    for (let x = 28; x <= 35; x += 1) skinMask[y * w + x] = 1;
  }
  return { data, skinMask, w, h };
}

export function measureSkinLoss(
  scene: { data: Uint8ClampedArray; skinMask: Uint8Array; w: number; h: number },
  skin: Rgb
): { erodedPixels: number; minAlpha: number; maxColorShift: number } {
  let erodedPixels = 0;
  let minAlpha = 255;
  let maxColorShift = 0;
  for (let p = 0; p < scene.w * scene.h; p += 1) {
    if (!scene.skinMask[p]) continue;
    const i = p * 4;
    const a = scene.data[i + 3];
    minAlpha = Math.min(minAlpha, a);
    if (a < 240) erodedPixels += 1;
    if (a > 0) {
      maxColorShift = Math.max(
        maxColorShift,
        Math.abs(scene.data[i] - skin[0]),
        Math.abs(scene.data[i + 1] - skin[1]),
        Math.abs(scene.data[i + 2] - skin[2])
      );
    }
  }
  return { erodedPixels, minAlpha, maxColorShift };
}

export function buildUnderUmbrellaPlasterScene(): { data: Uint8ClampedArray; w: number; h: number } {
  const w = 140;
  const h = 144;
  const cx = w / 2;
  const data = makeCanvas(w, h, WARM_STONE, 255);
  fillRect(data, w, cx - 46, cx + 46, 10, 26, [32, 36, 44]);
  fillRect(data, w, cx - 46, cx - 40, 26, 44, [32, 36, 44]);
  fillRect(data, w, cx + 40, cx + 46, 26, 44, [32, 36, 44]);
  fillRect(data, w, cx + 15, cx + 39, 27, 43, [192, 184, 174]);
  fillRect(data, w, cx - 9, cx + 9, 27, 43, [223, 186, 155]);
  fillRect(data, w, cx - 46, cx + 46, 44, 49, [176, 128, 72]);
  fillRect(data, w, cx - 19, cx + 19, 44, 92, [176, 128, 72]);
  return { data, w, h };
}

export function buildCobaltPuddleAndSlitScene(): {
  orig: Uint8ClampedArray;
  aiOut: Uint8ClampedArray;
  cachedOnly: Uint8ClampedArray;
  w: number;
  h: number;
} {
  const w = 180;
  const h = 240;
  const orig = makeCanvas(w, h, COBALT, 255);
  fillRect(orig, w, 78, 102, 24, 54, [232, 192, 170]);
  fillRect(orig, w, 58, 122, 56, 134, [144, 148, 152]);
  fillRect(orig, w, 82, 98, 56, 110, [248, 248, 246]);
  fillRect(orig, w, 66, 86, 135, 206, [62, 66, 74]);
  fillRect(orig, w, 94, 114, 135, 206, [62, 66, 74]);
  fillRect(orig, w, 54, 65, 136, 158, [236, 194, 172]);
  fillRect(orig, w, 115, 126, 136, 158, [236, 194, 172]);
  fillRect(orig, w, 58, 60, 142, 152, [150, 169, 217]);
  fillRect(orig, w, 119, 121, 142, 152, [150, 169, 217]);
  fillRect(orig, w, 64, 85, 207, 222, [248, 249, 250]);
  fillRect(orig, w, 95, 116, 207, 222, [248, 249, 250]);
  fillRect(orig, w, 82, 99, 212, 222, [99, 149, 211]);
  fillRect(orig, w, 96, 114, 222, 222, [128, 156, 210]);
  const aiOut = stripExactBgToAiOut(orig, COBALT);
  return { orig, aiOut, cachedOnly: new Uint8ClampedArray(aiOut), w, h };
}

export function alphas(
  buf: Uint8ClampedArray,
  w: number,
  points: ReadonlyArray<Pt>
): number[] {
  return points.map(([x, y]) => alphaAt(buf, w, x, y));
}

export function buildMidBlueDenimCutout(): { buf: Uint8ClampedArray; w: number; h: number } {
  const [w, h] = [160, 220];
  const buf = makeCanvas(w, h, [0, 0, 0], 0);
  fillRect(buf, w, 68, 92, 18, 44, [224, 184, 162]);
  fillRect(buf, w, 54, 106, 46, 114, [246, 246, 244]);
  fillRect(buf, w, 58, 78, 115, 198, [88, 112, 138]);
  fillRect(buf, w, 82, 102, 115, 198, [88, 112, 138]);
  return { buf, w, h };
}

export function buildSoftGreySweatpantsScene(): { buf: Uint8ClampedArray; w: number; h: number } {
  const w = 180;
  const h = 260;
  const buf = makeCanvas(w, h, MUTED_SAGE, 255);
  fillRect(buf, w, 76, 104, 18, 50, [218, 178, 152]);
  fillRect(buf, w, 52, 128, 51, 134, [34, 38, 44]);
  fillRect(buf, w, 62, 118, 135, 154, [124, 126, 125]);
  for (const [x0, x1] of [[62, 84], [96, 118]] as const) {
    for (let y = 135; y <= 226; y += 1) {
      for (const ex of [x0 - 1, x1 + 1]) {
        const i = (y * w + ex) * 4;
        buf[i] = Math.round((MUTED_SAGE[0] + 116) * 0.5);
        buf[i + 1] = Math.round((MUTED_SAGE[1] + 119) * 0.5);
        buf[i + 2] = Math.round((MUTED_SAGE[2] + 117) * 0.5);
        buf[i + 3] = 255;
      }
      for (let x = x0; x <= x1; x += 1) {
        const edgeDist = Math.min(x - x0, x1 - x);
        const shade = edgeDist <= 4 ? 114 + edgeDist * 2 : 126 + ((x + y) % 5);
        const i = (y * w + x) * 4;
        buf[i] = shade;
        buf[i + 1] = shade + 2;
        buf[i + 2] = shade + 1;
        buf[i + 3] = 255;
      }
    }
  }
  fillRect(buf, w, 62, 85, 227, 240, [236, 236, 234]);
  fillRect(buf, w, 95, 118, 227, 240, [236, 236, 234]);
  fillRect(buf, w, 86, 94, 155, 226, MUTED_SAGE);
  return { buf, w, h };
}

export function buildPantScene(bg: Rgb, pant: Rgb, w = 140, h = 200): Uint8ClampedArray {
  const buf = makeCanvas(w, h, bg, 255);
  fillRect(buf, w, 58, 82, 16, 44, [214, 174, 150]);
  fillRect(buf, w, 46, 94, 45, 106, [32, 34, 40]);
  fillRect(buf, w, 48, 66, 107, 176, pant);
  fillRect(buf, w, 74, 92, 107, 176, pant);
  fillRect(buf, w, 48, 66, 177, 188, [28, 28, 32]);
  fillRect(buf, w, 74, 92, 177, 188, [28, 28, 32]);
  return buf;
}

export function buildPantReconcileScene(): { orig: Uint8ClampedArray; w: number; h: number } {
  const w = 160;
  const h = 220;
  const orig = makeCanvas(w, h, MUTED_SAGE, 255);
  fillRect(orig, w, 68, 92, 18, 46, [214, 176, 150]);
  fillRect(orig, w, 48, 112, 47, 118, [30, 34, 42]);
  fillRect(orig, w, 54, 106, 119, 134, [124, 126, 125]);
  fillRect(orig, w, 54, 74, 135, 192, [122, 125, 123]);
  fillRect(orig, w, 86, 106, 135, 192, [122, 125, 123]);
  fillRect(orig, w, 54, 74, 193, 204, [238, 238, 236]);
  fillRect(orig, w, 86, 106, 193, 204, [238, 238, 236]);
  fillRect(orig, w, 12, 18, 20, 26, [40, 40, 40]);
  return { orig, w, h };
}

export function makeSliceRgba(params: {
  width?: number;
  height?: number;
  topY: number;
  bottomY: number;
  leftX: number;
  rightX: number;
  headCrownNarrow?: boolean;
  rgb?: Rgb;
  chromaHoleRect?: { x0: number; x1: number; y0: number; y1: number; rgb: Rgb };
}): { buf: Uint8ClampedArray; width: number; height: number } {
  const width = params.width ?? 120;
  const height = params.height ?? 180;
  const buf = new Uint8ClampedArray(width * height * 4);
  const rgb = params.rgb ?? [48, 52, 64];
  const cx = Math.round((params.leftX + params.rightX) / 2);
  for (let y = params.topY; y <= params.bottomY; y += 1) {
    if (y < 0 || y >= height) continue;
    const halfHead = Math.max(8, Math.round((params.rightX - params.leftX) * 0.28));
    const xStart = params.headCrownNarrow && y < params.topY + 18 ? cx - halfHead : params.leftX;
    const xEnd = params.headCrownNarrow && y < params.topY + 18 ? cx + halfHead : params.rightX;
    fillRect(buf, width, Math.max(0, xStart), Math.min(width - 1, xEnd), y, y, rgb);
  }
  if (params.chromaHoleRect) {
    const { x0, x1, y0, y1, rgb: hRgb } = params.chromaHoleRect;
    fillRect(buf, width, x0, x1, y0, y1, hRgb);
  }
  return { buf, width, height };
}

export function buildLightBlueDenimScene(): { buf: Uint8ClampedArray; w: number; h: number } {
  const w = 120;
  const h = 180;
  const buf = makeCanvas(w, h, SAGE, 255);
  fillRect(buf, w, 50, 70, 14, 38, [68, 52, 44]);
  fillRect(buf, w, 38, 82, 39, 98, [74, 54, 42]);
  fillRect(buf, w, 43, 57, 99, 156, [104, 148, 172]);
  fillRect(buf, w, 62, 77, 99, 156, [104, 148, 172]);
  fillRect(buf, w, 65, 74, 122, 148, [78, 126, 134]);
  fillRect(buf, w, 43, 57, 157, 168, [242, 242, 240]);
  fillRect(buf, w, 62, 77, 157, 168, [242, 242, 240]);
  return { buf, w, h };
}

export function countRegion(
  buf: Uint8ClampedArray,
  w: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  pred: (r: number, g: number, b: number, a: number) => boolean
): number {
  let count = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = (y * w + x) * 4;
      if (pred(buf[i], buf[i + 1], buf[i + 2], buf[i + 3])) count += 1;
    }
  }
  return count;
}
