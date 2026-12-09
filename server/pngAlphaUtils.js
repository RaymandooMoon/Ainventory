/**
 * server/pngAlphaUtils.js
 * ---------------------------------------------------------------------------
 * Zero-dependency PNG RGBA transparency verifier for Nano Banana 3 native alpha outputs.
 * Empirically inspects PNG IHDR color type and unfilters IDAT scanlines to confirm
 * that all 4 canonical corners are transparent (`alpha <= 15`) while valid opaque
 * subject pixels exist — ensuring downstream cutout/QC pipelines only fast-path
 * genuine native-alpha cutouts and fall back safely on opaque outputs.
 */

import zlib from 'node:zlib';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CORNER_TRANSPARENT_ALPHA_MAX = 15;
const FOREGROUND_OPAQUE_ALPHA_MIN = 40;
const MAX_INSPECT_PIXELS = 90_000_000; // Guard against decompression bombs (>8K+)

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Inspects a raster PNG buffer and determines whether it carries genuine native alpha transparency.
 * Never throws; returns `{ isNativeAlphaCutout: false }` for non-PNG, opaque, or malformed buffers.
 */
export function inspectPngNativeTransparency(buffer) {
  const empty = {
    isPng: false,
    width: 0,
    height: 0,
    colorType: -1,
    hasAlphaChannel: false,
    cornersTransparent: false,
    hasOpaqueForeground: false,
    isNativeAlphaCutout: false,
  };
  if (!Buffer.isBuffer(buffer) || buffer.length < 33) return empty;
  if (!buffer.subarray(0, 8).equals(PNG_SIG)) return empty;

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let interlace = 0;
  const idatChunks = [];

  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const chunkLen = buffer.readUInt32BE(offset);
    const chunkType = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > buffer.length) break;

    if (chunkType === 'IHDR' && chunkLen >= 13) {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer[dataStart + 8];
      colorType = buffer[dataStart + 9];
      interlace = buffer[dataStart + 12];
    } else if (chunkType === 'IDAT') {
      idatChunks.push(buffer.subarray(dataStart, dataEnd));
    } else if (chunkType === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  const hasAlphaChannel = colorType === 6 || colorType === 4;
  const base = {
    isPng: width > 0 && height > 0,
    width,
    height,
    colorType,
    hasAlphaChannel,
    cornersTransparent: false,
    hasOpaqueForeground: false,
    isNativeAlphaCutout: false,
  };

  if (
    !base.isPng ||
    !hasAlphaChannel ||
    bitDepth !== 8 ||
    interlace !== 0 ||
    idatChunks.length === 0 ||
    width * height > MAX_INSPECT_PIXELS
  ) {
    return base;
  }

  const bpp = colorType === 6 ? 4 : 2;
  const alphaOffset = bpp - 1;
  const rowBytes = width * bpp;
  const stride = rowBytes + 1;

  let inflated;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  } catch {
    return base;
  }
  if (inflated.length < stride * height) return base;

  const prevRow = new Uint8Array(rowBytes);
  const currRow = new Uint8Array(rowBytes);

  const xL = Math.min(2, width - 1);
  const xR = Math.max(0, width - 3);
  const yT = Math.min(2, height - 1);
  const yB = Math.max(0, height - 3);

  let topLeftA = 255;
  let topRightA = 255;
  let botLeftA = 255;
  let botRightA = 255;
  let sampledOpaque = 0;
  let sampledTotal = 0;
  const sampleStepY = Math.max(1, Math.floor(height / 48));
  const sampleStepX = Math.max(1, Math.floor(width / 48));

  for (let y = 0; y < height; y += 1) {
    const srcOff = y * stride;
    const filter = inflated[srcOff];
    for (let i = 0; i < rowBytes; i += 1) {
      const raw = inflated[srcOff + 1 + i];
      const left = i >= bpp ? currRow[i - bpp] : 0;
      const up = y > 0 ? prevRow[i] : 0;
      const upLeft = y > 0 && i >= bpp ? prevRow[i - bpp] : 0;
      let val = raw;
      if (filter === 1) val = (raw + left) & 0xff;
      else if (filter === 2) val = (raw + up) & 0xff;
      else if (filter === 3) val = (raw + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      currRow[i] = val;
    }

    if (y === yT) {
      topLeftA = currRow[xL * bpp + alphaOffset];
      topRightA = currRow[xR * bpp + alphaOffset];
    }
    if (y === yB) {
      botLeftA = currRow[xL * bpp + alphaOffset];
      botRightA = currRow[xR * bpp + alphaOffset];
    }
    if (y % sampleStepY === 0) {
      for (let x = 0; x < width; x += sampleStepX) {
        sampledTotal += 1;
        if (currRow[x * bpp + alphaOffset] >= FOREGROUND_OPAQUE_ALPHA_MIN) {
          sampledOpaque += 1;
        }
      }
    }

    prevRow.set(currRow);
  }

  const cornersTransparent =
    topLeftA <= CORNER_TRANSPARENT_ALPHA_MAX &&
    topRightA <= CORNER_TRANSPARENT_ALPHA_MAX &&
    botLeftA <= CORNER_TRANSPARENT_ALPHA_MAX &&
    botRightA <= CORNER_TRANSPARENT_ALPHA_MAX;
  const opaqueRatio = sampledTotal > 0 ? sampledOpaque / sampledTotal : 0;
  const hasOpaqueForeground = opaqueRatio >= 0.015 && opaqueRatio <= 0.96;

  return {
    ...base,
    cornersTransparent,
    hasOpaqueForeground,
    isNativeAlphaCutout: cornersTransparent && hasOpaqueForeground,
  };
}
