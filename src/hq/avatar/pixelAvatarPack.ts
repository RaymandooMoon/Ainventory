/**
 * Deterministic Pixel Avatar Data Pack (v1) for Mooncrew avatars.
 *
 * Inspired by the open-source Apache-2.0 data-pack design in `meta/muse-gadget-sdk`
 * (`avatar_pixel` / `PIXEL_AVATAR.md` v1): packs a composed 32x48 pixel avatar into
 * non-executable, bounded, integrity-checked data (RGB565 palette + palette indices
 * + independent A8 alpha plane + CRC32 + owner/content binding) ready for web
 * caching, Android home widgets, Wear OS tiles, or future desk gadgets.
 *
 * Strictly contains NO executable code, NO remote fetches, and NO inferred face rig.
 */
import { PIXEL_H, PIXEL_W, layerToRgba } from './pixelCanvas.ts';
import type { PixelLayer } from './pixelCanvas.ts';

export const PIXEL_PACK_VERSION = 1;
export const PIXEL_PACK_MAX_BYTES = 65_536;
export const PIXEL_PACK_MAX_PALETTE = 256;
export const PIXEL_PACK_CHUNK_BYTES = 600;
export const PIXEL_PACK_CAP_ALPHA = 1 << 0;
export const PIXEL_PACK_CAP_STATE_TINT = 1 << 1;

export interface PixelAvatarPackV1 {
  readonly version: 1;
  readonly width: number;
  readonly height: number;
  readonly capabilityMask: number;
  readonly ownerId: string;
  readonly contentKey: string;
  /** RGB565 little-endian uint16 entries (max 256). Index 0 is reserved when transparent. */
  readonly paletteRgb565: readonly number[];
  /** Hex RGB strings aligned 1:1 with paletteRgb565 for crisp web/canvas decoding. */
  readonly paletteHex: readonly string[];
  /** Base64-encoded palette index buffer (length === width * height). */
  readonly indicesBase64: string;
  /** Base64-encoded independent A8 alpha plane (length === width * height). */
  readonly alphaBase64: string;
  /** Unsigned 32-bit CRC32 over canonical pack payload (metadata + indices + alpha). */
  readonly crc32: number;
}

export interface PixelAvatarPackChunk {
  readonly contentKey: string;
  readonly index: number;
  readonly total: number;
  readonly dataBase64: string;
}

export type PackValidationResult =
  | { readonly ok: true; readonly byteLength: number }
  | { readonly ok: false; readonly reason: string };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Deterministic browser-safe 64-bit FNV-1a hex content key (no node:crypto dependency). */
export function computeContentKey(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((b + i) & 0xff), 0x85ebca6b) >>> 0;
  }
  return `px1-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function rgbToRgb565(r: number, g: number, b: number): number {
  const r5 = (r >> 3) & 0x1f;
  const g6 = (g >> 2) & 0x3f;
  const b5 = (b >> 3) & 0x1f;
  return ((r5 << 11) | (g6 << 5) | b5) >>> 0;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array | null {
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(b64, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function encodeCanonicalCrcBytes(pack: {
  version: number;
  width: number;
  height: number;
  capabilityMask: number;
  ownerId: string;
  contentKey: string;
  paletteRgb565: readonly number[];
  paletteHex: readonly string[];
  indices: Uint8Array;
  alpha: Uint8Array;
}): Uint8Array {
  const header = JSON.stringify({
    v: pack.version,
    w: pack.width,
    h: pack.height,
    c: pack.capabilityMask,
    o: pack.ownerId,
    k: pack.contentKey,
    p: pack.paletteRgb565,
    x: pack.paletteHex,
  });
  const headerBytes = new TextEncoder().encode(header);
  const combined = new Uint8Array(headerBytes.length + 1 + pack.indices.length + pack.alpha.length);
  combined.set(headerBytes, 0);
  combined[headerBytes.length] = 0;
  combined.set(pack.indices, headerBytes.length + 1);
  combined.set(pack.alpha, headerBytes.length + 1 + pack.indices.length);
  return combined;
}

function sanitizeOwnerId(ownerId: string): string {
  const trimmed = String(ownerId ?? '').trim();
  if (!trimmed || trimmed.length > 128 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('Invalid pixel avatar pack ownerId');
  }
  return trimmed;
}

function toHexRgb(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/**
 * Exports a composed PixelLayer (32x48) into a validated v1 PixelAvatarPack.
 * Preserves full independent A8 alpha and throws if palette or byte limits are exceeded.
 */
export function buildPixelAvatarPack(
  layer: PixelLayer,
  ownerId: string,
  {
    width = PIXEL_W,
    height = PIXEL_H,
    capabilityMask = PIXEL_PACK_CAP_ALPHA | PIXEL_PACK_CAP_STATE_TINT,
  }: { width?: number; height?: number; capabilityMask?: number } = {}
): PixelAvatarPackV1 {
  const cleanOwner = sanitizeOwnerId(ownerId);
  const rgba = layerToRgba(layer);
  const pixelCount = width * height;
  if (rgba.length !== pixelCount * 4) {
    throw new Error(`Unexpected pixel buffer size: expected ${pixelCount * 4}, got ${rgba.length}`);
  }

  const paletteRgb565: number[] = [];
  const paletteHex: string[] = [];
  const colorToIndex = new Map<string, number>();
  const indices = new Uint8Array(pixelCount);
  const alpha = new Uint8Array(pixelCount);

  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 4;
    const r = rgba[off];
    const g = rgba[off + 1];
    const b = rgba[off + 2];
    const a = rgba[off + 3];
    alpha[i] = a;
    if (a === 0) {
      indices[i] = 0;
      continue;
    }
    const hex = toHexRgb(r, g, b);
    let idx = colorToIndex.get(hex);
    if (idx === undefined) {
      if (paletteHex.length >= PIXEL_PACK_MAX_PALETTE) {
        throw new Error(`Pixel avatar pack palette exceeds ${PIXEL_PACK_MAX_PALETTE} colors`);
      }
      idx = paletteHex.length;
      colorToIndex.set(hex, idx);
      paletteHex.push(hex);
      paletteRgb565.push(rgbToRgb565(r, g, b));
    }
    indices[i] = idx;
  }

  if (paletteHex.length === 0) {
    paletteHex.push('#000000');
    paletteRgb565.push(0);
  }

  const contentBytes = new Uint8Array(paletteRgb565.length * 2 + indices.length + alpha.length);
  for (let i = 0; i < paletteRgb565.length; i += 1) {
    contentBytes[i * 2] = paletteRgb565[i] & 0xff;
    contentBytes[i * 2 + 1] = (paletteRgb565[i] >> 8) & 0xff;
  }
  contentBytes.set(indices, paletteRgb565.length * 2);
  contentBytes.set(alpha, paletteRgb565.length * 2 + indices.length);
  const contentKey = computeContentKey(contentBytes);

  const crc32 = computeCrc32(
    encodeCanonicalCrcBytes({
      version: PIXEL_PACK_VERSION,
      width,
      height,
      capabilityMask,
      ownerId: cleanOwner,
      contentKey,
      paletteRgb565,
      paletteHex,
      indices,
      alpha,
    })
  );

  const pack: PixelAvatarPackV1 = Object.freeze({
    version: PIXEL_PACK_VERSION,
    width,
    height,
    capabilityMask,
    ownerId: cleanOwner,
    contentKey,
    paletteRgb565: Object.freeze(paletteRgb565),
    paletteHex: Object.freeze(paletteHex),
    indicesBase64: bytesToBase64(indices),
    alphaBase64: bytesToBase64(alpha),
    crc32,
  });

  const check = validatePixelAvatarPack(pack, { expectedOwnerId: cleanOwner, expectedContentKey: contentKey });
  if (!check.ok) {
    throw new Error(`Generated pixel avatar pack failed validation: ${check.reason}`);
  }
  return pack;
}

/**
 * Fail-closed validator: ensures dimensions, palette bounds, indices, A8 alpha,
 * owner/content-key bindings, 64 KiB cap, and CRC32 all pass before replacing a cached pack.
 */
export function validatePixelAvatarPack(
  pack: unknown,
  { expectedOwnerId, expectedContentKey }: { expectedOwnerId?: string; expectedContentKey?: string } = {}
): PackValidationResult {
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) {
    return { ok: false, reason: 'PACK_NOT_OBJECT' };
  }
  const p = pack as Record<string, unknown>;
  if (p.version !== PIXEL_PACK_VERSION) return { ok: false, reason: 'UNSUPPORTED_VERSION' };

  const byteLength = new TextEncoder().encode(JSON.stringify(p)).length;
  if (byteLength > PIXEL_PACK_MAX_BYTES) return { ok: false, reason: 'PACK_TOO_LARGE' };

  const width = p.width;
  const height = p.height;
  if (
    typeof width !== 'number' || typeof height !== 'number' ||
    !Number.isInteger(width) || !Number.isInteger(height) ||
    width <= 0 || height <= 0 || width > 128 || height > 128
  ) {
    return { ok: false, reason: 'INVALID_DIMENSIONS' };
  }
  if (typeof p.capabilityMask !== 'number' || !Number.isInteger(p.capabilityMask) || p.capabilityMask < 0) {
    return { ok: false, reason: 'INVALID_CAPABILITY_MASK' };
  }
  if (typeof p.ownerId !== 'string' || !p.ownerId.trim() || p.ownerId.length > 128) {
    return { ok: false, reason: 'INVALID_OWNER' };
  }
  if (expectedOwnerId && p.ownerId !== expectedOwnerId) {
    return { ok: false, reason: 'OWNER_MISMATCH' };
  }
  if (typeof p.contentKey !== 'string' || !/^px1-[0-9a-f]{16}$/.test(p.contentKey)) {
    return { ok: false, reason: 'INVALID_CONTENT_KEY' };
  }
  if (expectedContentKey && p.contentKey !== expectedContentKey) {
    return { ok: false, reason: 'CONTENT_KEY_MISMATCH' };
  }
  if (
    !Array.isArray(p.paletteRgb565) || !Array.isArray(p.paletteHex) ||
    p.paletteRgb565.length === 0 || p.paletteRgb565.length > PIXEL_PACK_MAX_PALETTE ||
    p.paletteRgb565.length !== p.paletteHex.length
  ) {
    return { ok: false, reason: 'INVALID_PALETTE' };
  }
  for (let i = 0; i < p.paletteRgb565.length; i += 1) {
    const c565 = p.paletteRgb565[i];
    const hex = p.paletteHex[i];
    if (typeof c565 !== 'number' || !Number.isInteger(c565) || c565 < 0 || c565 > 0xffff) {
      return { ok: false, reason: 'INVALID_PALETTE_ENTRY' };
    }
    if (typeof hex !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(hex)) {
      return { ok: false, reason: 'INVALID_PALETTE_HEX' };
    }
  }

  const indices = base64ToBytes(String(p.indicesBase64 ?? ''));
  const alpha = base64ToBytes(String(p.alphaBase64 ?? ''));
  const pixelCount = width * height;
  if (!indices || indices.length !== pixelCount) return { ok: false, reason: 'INVALID_INDICES' };
  if (!alpha || alpha.length !== pixelCount) return { ok: false, reason: 'INVALID_ALPHA' };
  for (let i = 0; i < indices.length; i += 1) {
    if (indices[i] >= p.paletteRgb565.length) return { ok: false, reason: 'INDEX_OUT_OF_RANGE' };
  }

  const expectedCrc = computeCrc32(
    encodeCanonicalCrcBytes({
      version: p.version,
      width,
      height,
      capabilityMask: p.capabilityMask,
      ownerId: p.ownerId,
      contentKey: p.contentKey,
      paletteRgb565: p.paletteRgb565 as number[],
      paletteHex: p.paletteHex as string[],
      indices,
      alpha,
    })
  );
  if (p.crc32 !== expectedCrc) return { ok: false, reason: 'CRC_MISMATCH' };

  return { ok: true, byteLength };
}

/** Decodes a validated v1 PixelAvatarPack back into RGBA pixels (`width * height * 4`). */
export function decodePixelAvatarPackToRgba(pack: PixelAvatarPackV1): Uint8ClampedArray {
  const check = validatePixelAvatarPack(pack);
  if (!check.ok) throw new Error(`Invalid pixel avatar pack: ${check.reason}`);
  const indices = base64ToBytes(pack.indicesBase64)!;
  const alpha = base64ToBytes(pack.alphaBase64)!;
  const out = new Uint8ClampedArray(pack.width * pack.height * 4);
  for (let i = 0; i < indices.length; i += 1) {
    const a = alpha[i];
    if (a === 0) continue;
    const hex = pack.paletteHex[indices[i]];
    const off = i * 4;
    out[off] = parseInt(hex.slice(1, 3), 16);
    out[off + 1] = parseInt(hex.slice(3, 5), 16);
    out[off + 2] = parseInt(hex.slice(5, 7), 16);
    out[off + 3] = a;
  }
  return out;
}

/** Splits a serialized pack into bounded transport chunks (default 600 bytes for BLE/widget transport). */
export function chunkPixelAvatarPack(
  pack: PixelAvatarPackV1,
  chunkSize = PIXEL_PACK_CHUNK_BYTES
): readonly PixelAvatarPackChunk[] {
  const check = validatePixelAvatarPack(pack);
  if (!check.ok) throw new Error(`Cannot chunk invalid pixel avatar pack: ${check.reason}`);
  const safeSize = Math.max(64, Math.min(PIXEL_PACK_CHUNK_BYTES, Math.floor(chunkSize)));
  const raw = new TextEncoder().encode(JSON.stringify(pack));
  const total = Math.ceil(raw.length / safeSize);
  const chunks: PixelAvatarPackChunk[] = [];
  for (let i = 0; i < total; i += 1) {
    const slice = raw.slice(i * safeSize, (i + 1) * safeSize);
    chunks.push(
      Object.freeze({
        contentKey: pack.contentKey,
        index: i,
        total,
        dataBase64: bytesToBase64(slice),
      })
    );
  }
  return Object.freeze(chunks);
}
