/**
 * server/partnerApi/sandboxTryOn.js
 * ---------------------------------------------------------------------------
 * Sandbox mannequin catalog, strict garment input validation (allowlisted
 * HTTPS hosts or <=4 MB base64 with magic-byte check), SSRF-hardened image
 * fetch, and optional live VTON pipeline execution on fixed sample mannequins.
 *
 * Zero imports from member, wardrobe, garment, or user services.
 */

import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { MAX_PACKSHOT_FILE_BYTES, VTON_SLOT_SET } from '../vton/constants.js';
import { normalizeVtonProfile } from '../vton/profile.js';
import { buildCompositeLookParts } from '../vton/compositeLook.js';
import {
  resolveGeminiApiKey,
  resolveGeminiModelChain,
  resolveVertexAiConfig,
} from '../vton/config.js';
import { generateWithGeminiModelChain } from '../vton/gemini.js';
import { detectImageMimeType } from '../vton/packshot.js';

export const MAX_GARMENT_IMAGE_BYTES = MAX_PACKSHOT_FILE_BYTES; // 4 MB
export const MAX_BRAND_LEN = 60;
export const MAX_SKU_LEN = 60;

const ALLOWED_TRYON_TOP_KEYS = new Set(['mannequinId', 'garment']);
const ALLOWED_GARMENT_KEYS = new Set(['imageUrl', 'base64', 'category', 'brand', 'sku']);
const DATA_URL_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const SANDBOX_MANNEQUIN_SPECS = Object.freeze([
  Object.freeze({
    id: 'sbx_mannequin_photoreal_m',
    label: 'Sandbox Photoreal Standard (Neutral/Male)',
    labelKo: '샌드박스 포토리얼 스탠다드 (남성형)',
    styleMode: 'photorealistic',
    imageUrl: '/seed/vton-showcase-photoreal.jpg',
    simulatedResultUrl: '/seed/vton-showcase-3x2-photoreal.jpg',
    syntheticProfile: Object.freeze({
      gender: 'male',
      framePreset: 'masculine',
      bodyShape: 'standard_balanced',
      heightCm: 176,
      weightKg: 68,
      skinToneHex: '#DFBA9B',
      personalColor: 'autumn_warm',
    }),
  }),
  Object.freeze({
    id: 'sbx_mannequin_photoreal_f',
    label: 'Sandbox Editorial Standard (Female)',
    labelKo: '샌드박스 에디토리얼 스탠다드 (여성형)',
    styleMode: 'photorealistic',
    imageUrl: '/seed/demo-cyber-female-0.webp',
    simulatedResultUrl: '/seed/vton-showcase-3x2-cyber-female.jpg',
    syntheticProfile: Object.freeze({
      gender: 'female',
      framePreset: 'feminine',
      bodyShape: 'standard_balanced',
      heightCm: 165,
      weightKg: 54,
      skinToneHex: '#E5C4A8',
      personalColor: 'spring_warm',
    }),
  }),
  Object.freeze({
    id: 'sbx_mannequin_stylized_u',
    label: 'Sandbox Stylized Studio (Unisex)',
    labelKo: '샌드박스 스타일라이즈드 스튜디오 (유니섹스)',
    styleMode: 'stylized_isometric',
    imageUrl: '/seed/vton-showcase-stylized.jpg',
    simulatedResultUrl: '/seed/vton-showcase-3x2-stylized.jpg',
    syntheticProfile: Object.freeze({
      gender: 'unisex',
      framePreset: 'androgynous',
      bodyShape: 'standard_balanced',
      heightCm: 172,
      weightKg: 63,
      skinToneHex: '#DFBA9B',
      personalColor: 'summer_cool',
    }),
  }),
]);

export const SANDBOX_MANNEQUINS = Object.freeze(
  SANDBOX_MANNEQUIN_SPECS.map((m) =>
    Object.freeze({
      id: m.id,
      label: m.label,
      labelKo: m.labelKo,
      styleMode: m.styleMode,
      imageUrl: m.imageUrl,
    })
  )
);

const MANNEQUIN_BY_ID = new Map(SANDBOX_MANNEQUIN_SPECS.map((m) => [m.id, m]));

function stripControlChars(input) {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    out += code > 0x1f && code !== 0x7f ? ch : ' ';
  }
  return out;
}

export function isPartnerApiEnabled(env = process.env) {
  return String(env?.PARTNER_API_ENABLED || '').trim().toLowerCase() === 'true';
}

export function isPartnerSandboxLiveAiEnabled(env = process.env) {
  return String(env?.PARTNER_SANDBOX_LIVE_AI || '').trim().toLowerCase() === 'true';
}

/** @param {string} rawHostname */
export function isPrivateOrLocalHostname(rawHostname) {
  const host = String(rawHostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const [a, b] = host.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return a >= 224;
  }
  if (ipVersion === 6) {
    if (host === '::' || host === '::1') return true;
    return (
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.startsWith('ff') ||
      host.startsWith('::ffff:')
    );
  }
  return false;
}

/**
 * Parses `PARTNER_GARMENT_HOSTS` comma-separated allowlist patterns (`cdn.brand.kr` or `*.brand.kr`).
 * @param {string | undefined} rawEnv
 * @returns {string[]}
 */
export function parsePartnerGarmentHostPatterns(rawEnv) {
  const raw = String(rawEnv || '').trim();
  if (!raw) return [];
  const patterns = [];
  for (const token of raw.split(',')) {
    const clean = token.trim().toLowerCase().replace(/\.+$/, '');
    if (!clean || clean === '*') continue;
    if (clean.startsWith('*.')) {
      const suffix = clean.slice(2);
      if (!suffix || !suffix.includes('.') || suffix.includes('*')) continue;
      if (!/^[a-z0-9.-]+$/.test(suffix)) continue;
      patterns.push(`*.${suffix}`);
    } else if (/^[a-z0-9.-]+$/.test(clean) && !clean.includes('*') && clean.includes('.')) {
      patterns.push(clean);
    }
  }
  return patterns;
}

/** @param {string} hostname @param {string[]} patterns */
export function hostMatchesAllowlist(hostname, patterns) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host || !Array.isArray(patterns) || patterns.length === 0) return false;
  for (const pattern of patterns) {
    if (pattern.startsWith('*.')) {
      const dotSuffix = pattern.slice(1);
      if (host.endsWith(dotSuffix) && host.length > dotSuffix.length) return true;
    } else if (host === pattern) {
      return true;
    }
  }
  return false;
}

/**
 * Validates `garment.imageUrl`: HTTPS only, non-private host, allowlisted via `PARTNER_GARMENT_HOSTS`.
 * @param {unknown} rawUrl
 * @param {Record<string, string | undefined>} [env]
 */
export function validatePartnerGarmentImageUrl(rawUrl, env = process.env) {
  const fail = (error) => ({ ok: false, error, url: null, hostname: null });
  if (typeof rawUrl !== 'string') return fail('INVALID_GARMENT_IMAGE_URL');
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return fail('INVALID_GARMENT_IMAGE_URL');

  const patterns = parsePartnerGarmentHostPatterns(env?.PARTNER_GARMENT_HOSTS);
  if (patterns.length === 0) return fail('GARMENT_IMAGE_URL_NOT_ALLOWED');

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return fail('INVALID_GARMENT_IMAGE_URL');
  }

  if (parsed.protocol !== 'https:') return fail('GARMENT_IMAGE_URL_HTTPS_REQUIRED');
  if (parsed.username || parsed.password || parsed.hash) return fail('INVALID_GARMENT_IMAGE_URL');
  if (parsed.port && parsed.port !== '443') return fail('INVALID_GARMENT_IMAGE_URL');
  if (isPrivateOrLocalHostname(parsed.hostname)) return fail('GARMENT_IMAGE_URL_NOT_ALLOWED');
  if (!hostMatchesAllowlist(parsed.hostname, patterns)) return fail('GARMENT_IMAGE_URL_NOT_ALLOWED');

  return { ok: true, error: null, url: parsed.toString(), hostname: parsed.hostname.toLowerCase() };
}

/**
 * Decodes & validates base64 garment image (<= 4 MB decoded, PNG/JPEG/WEBP magic bytes).
 * @param {unknown} rawBase64
 * @param {number} [maxBytes]
 */
export function decodePartnerGarmentBase64(rawBase64, maxBytes = MAX_GARMENT_IMAGE_BYTES) {
  const fail = (error) => ({
    ok: false,
    error,
    mimeType: null,
    base64Data: null,
    byteLength: 0,
    sha256: null,
  });

  if (typeof rawBase64 !== 'string') return fail('INVALID_GARMENT_IMAGE');
  const trimmed = rawBase64.trim();
  if (!trimmed) return fail('GARMENT_IMAGE_REQUIRED');

  let base64Body = trimmed;
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(DATA_URL_IMAGE_RE);
    if (!match) return fail('INVALID_GARMENT_IMAGE');
    base64Body = match[2];
  }

  const cleanB64 = base64Body.replace(/\s+/g, '');
  if (!cleanB64 || cleanB64.length % 4 !== 0 || !STRICT_BASE64_RE.test(cleanB64)) {
    return fail('INVALID_GARMENT_IMAGE');
  }

  const maxBase64Chars = Math.ceil((maxBytes * 4) / 3) + 4;
  if (cleanB64.length > maxBase64Chars) return fail('GARMENT_IMAGE_TOO_LARGE');

  let buffer;
  try {
    buffer = Buffer.from(cleanB64, 'base64');
  } catch {
    return fail('INVALID_GARMENT_IMAGE');
  }
  if (!buffer || buffer.length === 0) return fail('INVALID_GARMENT_IMAGE');
  if (buffer.length > maxBytes) return fail('GARMENT_IMAGE_TOO_LARGE');

  const mimeType = detectImageMimeType(buffer);
  if (!mimeType) return fail('INVALID_GARMENT_IMAGE');

  return {
    ok: true,
    error: null,
    mimeType,
    base64Data: buffer.toString('base64'),
    byteLength: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

function validateShortOptionalString(rawValue, maxLen, errorCode) {
  if (rawValue === undefined || rawValue === null) return { ok: true, error: null, value: '' };
  if (typeof rawValue !== 'string') return { ok: false, error: errorCode, value: '' };
  const cleaned = stripControlChars(rawValue).trim();
  if (cleaned.length > maxLen) return { ok: false, error: errorCode, value: '' };
  return { ok: true, error: null, value: cleaned };
}

/**
 * Validates `POST /partner/v1/sandbox/tryon` request body with strict field allowlisting.
 * @param {unknown} rawBody
 * @param {Record<string, string | undefined>} [env]
 */
export function validateTryOnRequestBody(rawBody, env = process.env) {
  const fail = (error) => ({ ok: false, error, mannequin: null, garment: null });

  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return fail('INVALID_REQUEST_BODY');
  }
  const body = /** @type {Record<string, unknown>} */ (rawBody);
  for (const key of Object.keys(body)) {
    if (!ALLOWED_TRYON_TOP_KEYS.has(key)) return fail('UNKNOWN_REQUEST_FIELD');
  }

  const mannequinId = typeof body.mannequinId === 'string' ? body.mannequinId.trim() : '';
  const mannequin = MANNEQUIN_BY_ID.get(/** @type {any} */ (mannequinId));
  if (!mannequin) return fail('INVALID_MANNEQUIN_ID');

  const rawGarment = body.garment;
  if (!rawGarment || typeof rawGarment !== 'object' || Array.isArray(rawGarment)) {
    return fail('INVALID_GARMENT');
  }
  const garment = /** @type {Record<string, unknown>} */ (rawGarment);
  for (const key of Object.keys(garment)) {
    if (!ALLOWED_GARMENT_KEYS.has(key)) return fail('UNKNOWN_GARMENT_FIELD');
  }

  const rawCategory =
    typeof garment.category === 'string' ? garment.category.trim().toLowerCase() : '';
  if (!rawCategory || !VTON_SLOT_SET.has(rawCategory)) return fail('INVALID_GARMENT_CATEGORY');

  const brandCheck = validateShortOptionalString(garment.brand, MAX_BRAND_LEN, 'INVALID_GARMENT_BRAND');
  if (!brandCheck.ok) return fail(brandCheck.error);

  const skuCheck = validateShortOptionalString(garment.sku, MAX_SKU_LEN, 'INVALID_GARMENT_SKU');
  if (!skuCheck.ok) return fail(skuCheck.error);

  if (garment.imageUrl !== undefined && garment.imageUrl !== null && typeof garment.imageUrl !== 'string') {
    return fail('INVALID_GARMENT_IMAGE_URL');
  }
  if (garment.base64 !== undefined && garment.base64 !== null && typeof garment.base64 !== 'string') {
    return fail('INVALID_GARMENT_IMAGE');
  }

  const rawImageUrl = typeof garment.imageUrl === 'string' ? garment.imageUrl.trim() : '';
  const rawBase64 = typeof garment.base64 === 'string' ? garment.base64.trim() : '';
  if (rawImageUrl && rawBase64) return fail('PROVIDE_IMAGE_URL_OR_BASE64');
  if (!rawImageUrl && !rawBase64) return fail('GARMENT_IMAGE_REQUIRED');

  let validatedImageUrl = null;
  let validatedImageHostname = null;
  let decodedBase64 = null;
  if (rawImageUrl) {
    const urlCheck = validatePartnerGarmentImageUrl(rawImageUrl, env);
    if (!urlCheck.ok) return fail(urlCheck.error);
    validatedImageUrl = urlCheck.url;
    validatedImageHostname = urlCheck.hostname;
  } else {
    const b64Check = decodePartnerGarmentBase64(rawBase64, MAX_GARMENT_IMAGE_BYTES);
    if (!b64Check.ok) return fail(b64Check.error);
    decodedBase64 = b64Check;
  }

  return {
    ok: true,
    error: null,
    mannequin,
    garment: {
      category: rawCategory,
      brand: brandCheck.value,
      sku: skuCheck.value,
      imageUrl: validatedImageUrl,
      imageHostname: validatedImageHostname,
      decodedBase64,
    },
  };
}

async function readResponseBytesWithLimit(resp, maxBytes) {
  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    /** @type {Buffer[]} */
    const chunks = [];
    let total = 0;
    let done = false;
    try {
      while (!done) {
        const step = await reader.read();
        done = Boolean(step.done);
        if (done) break;
        if (!step.value) continue;
        const chunk = Buffer.from(step.value);
        total += chunk.length;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, error: 'GARMENT_IMAGE_TOO_LARGE', buffer: null };
        }
        chunks.push(chunk);
      }
    } catch {
      return { ok: false, error: 'GARMENT_IMAGE_FETCH_FAILED', buffer: null };
    }
    return { ok: true, error: null, buffer: Buffer.concat(chunks, total) };
  }
  try {
    const buffer = Buffer.from(await resp.arrayBuffer());
    if (buffer.length > maxBytes) return { ok: false, error: 'GARMENT_IMAGE_TOO_LARGE', buffer: null };
    return { ok: true, error: null, buffer };
  } catch {
    return { ok: false, error: 'GARMENT_IMAGE_FETCH_FAILED', buffer: null };
  }
}

/**
 * Fetches an allowlisted HTTPS garment image (DNS rebinding guard, redirect error, <= 4 MB, magic bytes).
 */
export async function fetchAllowlistedGarmentImage(
  url,
  hostname,
  { fetchImpl = globalThis.fetch, skipDnsCheck = false } = {}
) {
  const fail = (error) => ({
    ok: false,
    error,
    mimeType: null,
    base64Data: null,
    byteLength: 0,
    sha256: null,
  });

  if (!skipDnsCheck) {
    let records;
    try {
      records = await dns.lookup(hostname, { all: true });
    } catch {
      return fail('GARMENT_IMAGE_FETCH_FAILED');
    }
    if (!Array.isArray(records) || records.length === 0) return fail('GARMENT_IMAGE_FETCH_FAILED');
    for (const rec of records) {
      if (isPrivateOrLocalHostname(rec?.address || '')) return fail('GARMENT_IMAGE_URL_NOT_ALLOWED');
    }
  }

  let resp;
  try {
    resp = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(10_000) : undefined,
    });
  } catch {
    return fail('GARMENT_IMAGE_FETCH_FAILED');
  }
  if (!resp || !resp.ok) return fail('GARMENT_IMAGE_FETCH_FAILED');

  const contentLen = Number(resp.headers?.get?.('content-length') || 0);
  if (Number.isFinite(contentLen) && contentLen > MAX_GARMENT_IMAGE_BYTES) {
    return fail('GARMENT_IMAGE_TOO_LARGE');
  }

  const readRes = await readResponseBytesWithLimit(resp, MAX_GARMENT_IMAGE_BYTES);
  if (!readRes.ok || !readRes.buffer) return fail(readRes.error || 'GARMENT_IMAGE_FETCH_FAILED');
  if (readRes.buffer.length === 0) return fail('INVALID_GARMENT_IMAGE');

  const mimeType = detectImageMimeType(readRes.buffer);
  if (!mimeType) return fail('INVALID_GARMENT_IMAGE');

  return {
    ok: true,
    error: null,
    mimeType,
    base64Data: readRes.buffer.toString('base64'),
    byteLength: readRes.buffer.length,
    sha256: crypto.createHash('sha256').update(readRes.buffer).digest('hex'),
  };
}

/**
 * Runs the existing VTON Gemini/Vertex pipeline on the fixed synthetic mannequin only.
 */
export async function runSandboxLiveVtonPipeline({ mannequin, garment, packshot }) {
  const fail = (reason, refundable) => ({
    ok: false,
    imageBase64: null,
    mimeType: null,
    reason,
    refundable,
  });

  const apiKey = resolveGeminiApiKey();
  const vertexCfg = resolveVertexAiConfig();
  if (!apiKey && !vertexCfg.enabled) return fail('gemini_api_key_not_configured', true);
  const modelChain = resolveGeminiModelChain();
  if (modelChain.length === 0) return fail('gemini_model_not_configured', true);

  const normalizedProfile = normalizeVtonProfile(mannequin.syntheticProfile, null, {
    styleMode: mannequin.styleMode,
    dominantHand: 'right',
    turnaroundSheet: false,
    viewAngleDeg: 0,
  });

  const slot = garment.category;
  const label = [garment.brand, garment.sku].filter(Boolean).join(' ').slice(0, 80) || `${slot} garment`;
  /** @type {Record<string, any>} */
  const resolvedSlots = {
    [slot]: {
      slot,
      id: null,
      name: label,
      category: slot,
      subcategory: slot,
      colorName: 'neutral',
      colorHex: '#8E8E93',
      fabric: 'woven',
      formality: 'smart',
      brand: garment.brand || '',
      fit: '',
      textureFeel: '',
      fitNote: '',
      garmentDetails: {},
      isBag: slot === 'accessory',
      hasStrap: slot === 'accessory' ? true : null,
      bagCarryStyle: slot === 'accessory' ? 'shoulder' : null,
      bagAssetMirrored: false,
      bagCarrySide: 'left',
      packshot: { mimeType: packshot.mimeType, base64Data: packshot.base64Data },
      imageDigest: `partner:${packshot.sha256.slice(0, 32)}`,
    },
  };

  const gen = await generateWithGeminiModelChain(
    ({ nativeAlpha, lowResBlueprint }) =>
      buildCompositeLookParts(normalizedProfile, resolvedSlots, { nativeAlpha, lowResBlueprint }),
    apiKey,
    modelChain,
    vertexCfg,
    { turnaroundSheet: false }
  );

  if (!gen?.ok || !gen.dataUrl) return fail(gen?.reason || 'gemini_synthesis_failed', false);
  const match = String(gen.dataUrl).match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return fail('invalid_synthesis_output', false);

  return {
    ok: true,
    imageBase64: match[2].replace(/\s+/g, ''),
    mimeType: match[1].toLowerCase(),
    reason: null,
    refundable: false,
  };
}
