// Server-side guide images: pose blueprint sheets and bag position guide PNGs.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT_DIR } from '../db.js';
import { computeBagAssetPlacementBox, normalizeHandedness } from '../../src/services/vtonQualityControl.ts';
import { detectImageMimeType } from './packshot.js';
import {
  CUTOUT_STAGE_HEX,
  DEFAULT_ISO_VIEW_ANGLE,
  LEGACY_SHEET_6_ANGLES,
  TURNAROUND_ANGLES,
} from './constants.js';
import { normalizeIsoViewAngleDeg } from './profile.js';

const POSE_BLUEPRINT_4X2_MALE_WEBP_PATH = path.join(
  ROOT_DIR,
  'server',
  'assets',
  'turnaround-4x2-pose-blueprint.webp'
);

const POSE_BLUEPRINT_4X2_FEMALE_WEBP_PATH = path.join(
  ROOT_DIR,
  'server',
  'assets',
  'turnaround-4x2-pose-blueprint-female.webp'
);

const POSE_BLUEPRINT_4X2_MALE_PATH = path.join(
  ROOT_DIR,
  'server',
  'assets',
  'turnaround-4x2-pose-blueprint.png'
);

const POSE_BLUEPRINT_4X2_FEMALE_PATH = path.join(
  ROOT_DIR,
  'server',
  'assets',
  'turnaround-4x2-pose-blueprint-female.png'
);

const cachedPoseBlueprint4x2Parts = new Map();

/**
 * @param {Record<string, any> | null} [profile]
 */
export function buildServerPoseBlueprintPart(profile = null) {
  if (profile && (!profile.turnaroundSheet || profile.turnaroundLayout === 'turnaround_3x2')) {
    return null;
  }
  const isFemale = String(profile?.gender || '').toLowerCase() === 'female';
  const variantKey = isFemale ? 'female' : 'male';
  const cached = cachedPoseBlueprint4x2Parts.get(variantKey);
  if (cached) {
    return { ...cached };
  }
  try {
    const candidates = isFemale
      ? [
          POSE_BLUEPRINT_4X2_FEMALE_WEBP_PATH,
          POSE_BLUEPRINT_4X2_FEMALE_PATH,
          POSE_BLUEPRINT_4X2_MALE_WEBP_PATH,
          POSE_BLUEPRINT_4X2_MALE_PATH,
        ]
      : [POSE_BLUEPRINT_4X2_MALE_WEBP_PATH, POSE_BLUEPRINT_4X2_MALE_PATH];
    const targetPath = candidates.find((p) => fs.existsSync(p)) || '';
    if (!targetPath) return null;
    const buffer = fs.readFileSync(targetPath);
    const mimeType = detectImageMimeType(buffer);
    if (!mimeType || buffer.length === 0) return null;
    const part = {
      mimeType,
      data: buffer.toString('base64'),
    };
    cachedPoseBlueprint4x2Parts.set(variantKey, part);
    return { ...part };
  } catch {
    return null;
  }
}

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Buf(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = PNG_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(typeAscii, dataBuf) {
  const typeBuf = Buffer.from(typeAscii, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32Buf(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function encodeRgbPngBase64(width, height, rgbBuf) {
  const stride = width * 3 + 1;
  const rawScanlines = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const dstRow = y * stride;
    rawScanlines[dstRow] = 0;
    rgbBuf.copy(rawScanlines, dstRow + 1, y * width * 3, (y + 1) * width * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(rawScanlines, { level: 6 });
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const full = Buffer.concat([
    pngSig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
  return full.toString('base64');
}

function parseHexToRgbTuple(hex, fallback = [148, 163, 184]) {
  const clean = String(hex || '').trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return [
    Number.parseInt(clean.slice(1, 3), 16),
    Number.parseInt(clean.slice(3, 5), 16),
    Number.parseInt(clean.slice(5, 7), 16),
  ];
}

function fillRgbRect(rgbBuf, imgW, imgH, x, y, w, h, rgb) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(imgW, Math.ceil(x + w));
  const y1 = Math.min(imgH, Math.ceil(y + h));
  for (let py = y0; py < y1; py += 1) {
    const rowOff = py * imgW * 3;
    for (let px = x0; px < x1; px += 1) {
      const idx = rowOff + px * 3;
      rgbBuf[idx] = rgb[0];
      rgbBuf[idx + 1] = rgb[1];
      rgbBuf[idx + 2] = rgb[2];
    }
  }
}

function paintGuideCellWithMirroredBag(
  rgbBuf,
  imgW,
  imgH,
  cellX,
  cellY,
  cellW,
  cellH,
  angleDeg,
  handedness,
  bagSpec = null
) {
  const cx = cellX + cellW * 0.5;
  const topY = cellY + cellH * 0.1;
  const botY = cellY + cellH * 0.9;
  const figH = botY - topY;
  const headH = figH / 7.5;
  const normalizedAngle =
    angleDeg === -45
      ? 315
      : angleDeg === -90
        ? 270
        : angleDeg === -135
          ? 225
          : TURNAROUND_ANGLES.includes(angleDeg)
            ? angleDeg
            : 0;
  const isSide = normalizedAngle === 90 || normalizedAngle === 270;
  const widthCompact = isSide ? 0.54 : normalizedAngle === 0 || normalizedAngle === 180 ? 1 : 0.85;
  const shoulderW = headH * 1.95 * widthCompact;
  const hipW = headH * 1.65 * widthCompact;
  const shoulderY = topY + headH * 1.42;
  const waistY = topY + headH * 3.1;
  const crotchY = topY + headH * 4.05;
  const bodyRgb = [108, 122, 142];
  const shoeRgb = [44, 52, 64];
  const bagRgb = [196, 132, 68];
  const shoeH = Math.max(4, headH * 0.42);
  const ankleY = botY - shoeH;

  // Head + anatomically accurate facing cue: nose protrusion on facing edge, ear on rear edge
  fillRgbRect(rgbBuf, imgW, imgH, cx - headH * 0.34, topY, headH * 0.68, headH * 0.94, bodyRgb);
  const obliqueFacingSign =
    normalizedAngle === 45 || normalizedAngle === 90 || normalizedAngle === 135
      ? 1
      : normalizedAngle === 225 || normalizedAngle === 270 || normalizedAngle === 315
        ? -1
        : 0;
  if (obliqueFacingSign !== 0) {
    const noseX = obliqueFacingSign > 0 ? cx + headH * 0.30 : cx - headH * 0.42;
    const earX = obliqueFacingSign > 0 ? cx - headH * 0.34 : cx + headH * 0.22;
    fillRgbRect(rgbBuf, imgW, imgH, noseX, topY + headH * 0.36, headH * 0.12, headH * 0.20, bodyRgb);
    fillRgbRect(rgbBuf, imgW, imgH, earX, topY + headH * 0.34, headH * 0.12, headH * 0.28, shoeRgb);
  }
  // Torso
  fillRgbRect(rgbBuf, imgW, imgH, cx - shoulderW * 0.5, shoulderY, shoulderW, crotchY - shoulderY, bodyRgb);
  // Legs + distinct directional dark shoes at bottom of every cell (anchors full-body scale & facing in both rows)
  if (isSide) {
    fillRgbRect(rgbBuf, imgW, imgH, cx - hipW * 0.28, crotchY, hipW * 0.56, ankleY - crotchY, bodyRgb);
    const toeShift = normalizedAngle === 90 ? 0.14 : -0.34;
    fillRgbRect(rgbBuf, imgW, imgH, cx + hipW * toeShift, ankleY, hipW * 0.72, shoeH, shoeRgb);
  } else {
    fillRgbRect(rgbBuf, imgW, imgH, cx - hipW * 0.42, crotchY, hipW * 0.34, ankleY - crotchY, bodyRgb);
    fillRgbRect(rgbBuf, imgW, imgH, cx + hipW * 0.08, crotchY, hipW * 0.34, ankleY - crotchY, bodyRgb);
    const obliqueToeShift = obliqueFacingSign * hipW * 0.14;
    fillRgbRect(
      rgbBuf,
      imgW,
      imgH,
      cx - hipW * 0.46 + obliqueToeShift,
      ankleY,
      hipW * 0.42,
      shoeH,
      shoeRgb
    );
    fillRgbRect(
      rgbBuf,
      imgW,
      imgH,
      cx + hipW * 0.04 + obliqueToeShift,
      ankleY,
      hipW * 0.42,
      shoeH,
      shoeRgb
    );
  }

  const placement = computeBagAssetPlacementBox({
    angleDeg: normalizedAngle,
    handedness,
    hasStrap: bagSpec?.hasStrap,
    bagCarryStyle: bagSpec?.bagCarryStyle,
    cx,
    shoulderY,
    waistY,
    shoulderW,
    hipW,
    headH,
    widthCompact,
  });
  if (placement.visible) {
    if (placement.strapRect) {
      fillRgbRect(
        rgbBuf,
        imgW,
        imgH,
        placement.strapRect.x,
        placement.strapRect.y,
        placement.strapRect.width,
        placement.strapRect.height,
        bagRgb
      );
    }
    if (placement.secondaryStrapRect) {
      fillRgbRect(
        rgbBuf,
        imgW,
        imgH,
        placement.secondaryStrapRect.x,
        placement.secondaryStrapRect.y,
        placement.secondaryStrapRect.width,
        placement.secondaryStrapRect.height,
        bagRgb
      );
    }
    if (placement.bagRect) {
      fillRgbRect(
        rgbBuf,
        imgW,
        imgH,
        placement.bagRect.x,
        placement.bagRect.y,
        placement.bagRect.width,
        placement.bagRect.height,
        bagRgb
      );
    }
  }
}

/**
 * @param {Record<string, any>} profile
 * @param {string} [backdropHex]
 * @param {{ hasStrap?: boolean | null, bagCarryStyle?: string | null } | null} [bagSpec]
 */
export function buildServerBagPositionGuidePngPart(
  profile,
  backdropHex = CUTOUT_STAGE_HEX,
  bagSpec = null
) {
  try {
    const bgRgb = parseHexToRgbTuple(backdropHex, [148, 163, 184]);
    const handedness = normalizeHandedness(profile?.dominantHand, 'right');
    if (profile?.turnaroundSheet) {
      const is3x2 = profile?.turnaroundLayout === 'turnaround_3x2';
      const cols = is3x2 ? 3 : 4;
      const angles = is3x2 ? LEGACY_SHEET_6_ANGLES : TURNAROUND_ANGLES;
      const w = is3x2 ? 360 : 480;
      const h = is3x2 ? 240 : 360;
      const buf = Buffer.alloc(w * h * 3);
      fillRgbRect(buf, w, h, 0, 0, w, h, bgRgb);
      const cellW = w / cols;
      const cellH = h / 2;
      for (let i = 0; i < angles.length; i += 1) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        paintGuideCellWithMirroredBag(
          buf,
          w,
          h,
          col * cellW,
          row * cellH,
          cellW,
          cellH,
          angles[i],
          handedness,
          bagSpec
        );
      }
      return {
        mimeType: 'image/png',
        data: encodeRgbPngBase64(w, h, buf),
      };
    }

    const w = 180;
    const h = 240;
    const buf = Buffer.alloc(w * h * 3);
    fillRgbRect(buf, w, h, 0, 0, w, h, bgRgb);
    paintGuideCellWithMirroredBag(
      buf,
      w,
      h,
      0,
      0,
      w,
      h,
      normalizeIsoViewAngleDeg(profile?.viewAngleDeg, DEFAULT_ISO_VIEW_ANGLE),
      handedness,
      bagSpec
    );
    return {
      mimeType: 'image/png',
      data: encodeRgbPngBase64(w, h, buf),
    };
  } catch {
    return null;
  }
}
