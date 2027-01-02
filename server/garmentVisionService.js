import { sanitizeCareLabelText } from '../src/shared/careLabelText.js';
import dns from 'node:dns/promises';
import net from 'node:net';
import { ThinkingLevel, Type } from '@google/genai';
import {
  NANO_BANANA_3_MODEL,
  buildNanoBanana3HttpOptions,
  getServerGeminiClient,
  isNanoBanana3Model,
} from './geminiClient.js';
import { recordGeminiUsage } from './geminiUsageTelemetry.js';
import { inspectPngNativeTransparency, transcodePngToAlphaWebp } from './pngAlphaUtils.js';
import { decodeValidatedDataUrl, detectImageMimeType } from './vtonService.js';
import {
  areColorFamiliesCompatible,
  classifyColorFamily,
  detectColorFamilyInText,
  ensureColorInSearchSeed,
} from '../src/shared/garmentColorSearch.js';

const MAX_ANALYZE_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_REMOTE_HTML_BYTES = 400 * 1024;
const MAX_REMOTE_IMAGE_BYTES = 4 * 1024 * 1024;
const REMOTE_FETCH_TIMEOUT_MS = 5500;

export const DEFAULT_GEMINI_GARMENT_VISION_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_GEMINI_GARMENT_LOOKUP_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_GEMINI_STUDIO_CUTOUT_MODEL = NANO_BANANA_3_MODEL;
export const FALLBACK_GEMINI_STUDIO_CUTOUT_MODEL = 'gemini-3.1-flash-lite-image';

export function resolveGarmentVisionModel() {
  return (
    String(process.env.GEMINI_GARMENT_VISION_MODEL || '').trim() ||
    DEFAULT_GEMINI_GARMENT_VISION_MODEL
  );
}

export function resolveGarmentLookupModel() {
  return (
    String(process.env.GEMINI_GARMENT_LOOKUP_MODEL || '').trim() ||
    DEFAULT_GEMINI_GARMENT_LOOKUP_MODEL
  );
}

export function resolveStudioCutoutModel() {
  return (
    String(process.env.GEMINI_STUDIO_CUTOUT_MODEL || '').trim() ||
    DEFAULT_GEMINI_STUDIO_CUTOUT_MODEL
  );
}

const ALLOWED_CATEGORIES = new Set(['top', 'bottom', 'outer', 'shoes', 'accessory', 'jewelry']);
const ALLOWED_MATERIALS = new Set([
  'Corduroy',
  'Cotton',
  'Denim',
  'Wool',
  'Cashmere',
  'Knit',
  'Linen',
  'Nylon',
  'Leather',
  'Suede',
  'Silk',
  'Fleece',
  'Polyester',
  'Fabric',
  '18K Yellow Gold',
  '925 Sterling Silver',
  'Sculptural Bronze',
  'Platinum & Pearl',
]);
const ALLOWED_FITS = new Set([
  'wide',
  'relaxed',
  'straight',
  'regular',
  'slim',
  'oversized',
  'cropped',
]);
const ALLOWED_TEXTURES = new Set(['soft', 'structured', 'crisp', 'plush', 'silky', 'airy']);
const ALLOWED_THICKNESS = new Set(['thin', 'medium', 'thick']);
const ALLOWED_MOODS = new Set(['minimal', 'casual', 'smart', 'formal', 'street', 'sporty']);
const ALLOWED_FORMALITIES = new Set(['casual', 'smart', 'formal', 'sporty']);
const ALLOWED_SEASONS = new Set(['봄', '여름', '가을', '겨울']);

function normalizeHex(raw, fallback = '#3B3D42') {
  const s = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
  }
  return fallback;
}

function parseOptionalRoundedInt(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'string' && !val.trim()) return null;
  if (Array.isArray(val)) return null;
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : null;
}

function isEmptyImageInput(val) {
  return val === null || val === undefined || (typeof val === 'string' && !val.trim());
}

function normalizeMaterial(raw, fallback = 'Fabric') {
  const val = String(raw || '').trim();
  if (!val) return fallback;
  if (ALLOWED_MATERIALS.has(val)) return val;
  const lower = val.toLowerCase();
  if (lower.includes('corduroy') || lower.includes('코듀로이') || lower.includes('골덴')) return 'Corduroy';
  if (lower.includes('denim') || lower.includes('데님') || lower.includes('jean')) return 'Denim';
  if (lower.includes('cashmere') || lower.includes('캐시미어')) return 'Cashmere';
  if (lower.includes('wool') || lower.includes('울') || lower.includes('모')) return 'Wool';
  if (lower.includes('knit') || lower.includes('니트')) return 'Knit';
  if (lower.includes('linen') || lower.includes('린넨') || lower.includes('마')) return 'Linen';
  if (lower.includes('nylon') || lower.includes('나일론') || lower.includes('gore') || lower.includes('tech')) return 'Nylon';
  if (lower.includes('suede') || lower.includes('스웨이드') || lower.includes('nubuck')) return 'Suede';
  if (lower.includes('leather') || lower.includes('가죽') || lower.includes('calf')) return 'Leather';
  if (lower.includes('silk') || lower.includes('실크') || lower.includes('satin')) return 'Silk';
  if (lower.includes('fleece') || lower.includes('플리스') || lower.includes('기모')) return 'Fleece';
  if (lower.includes('cotton') || lower.includes('면') || lower.includes('코튼') || lower.includes('chino')) return 'Cotton';
  if (lower.includes('poly') || lower.includes('폴리')) return 'Polyester';
  return fallback;
}

function parseJsonLoose(rawText) {
  const cleaned = String(rawText || '').trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // continue
      }
    }
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * SSRF Guard: Checks if an IPv4/IPv6 address belongs to private, loopback, link-local, or reserved ranges.
 */
function isPrivateOrReservedIp(ip) {
  const addr = String(ip || '').trim().toLowerCase();
  if (!addr) return true;

  if (net.isIPv4(addr)) {
    const octets = addr.split('.').map(Number);
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(addr)) {
    if (addr === '::' || addr === '::1') return true;
    if (addr.startsWith('fc') || addr.startsWith('fd')) return true;
    if (addr.startsWith('fe8') || addr.startsWith('fe9') || addr.startsWith('fea') || addr.startsWith('feb')) {
      return true;
    }
    if (addr.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(addr.slice(7));
    }
    return false;
  }

  return true;
}

/**
 * Validates that an external URL is strictly HTTPS on a public, non-private hostname.
 */
async function validateSafePublicHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    net.isIP(host) !== 0
  ) {
    return null;
  }
  if (parsed.port && parsed.port !== '443') return null;

  try {
    const records = await dns.lookup(host, { all: true });
    if (!Array.isArray(records) || records.length === 0) return null;
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return null;
      }
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function safeExternalFetch(rawUrl, { maxBytes, acceptHeader, maxRedirects = 2 }) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const safeUrl = await validateSafePublicHttpsUrl(currentUrl);
    if (!safeUrl) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(safeUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AinventoryBot/1.0)',
          Accept: acceptHeader,
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        clearTimeout(timer);
        if (!loc || hop === maxRedirects) return null;
        currentUrl = new URL(loc, safeUrl).toString();
        continue;
      }

      if (!res.ok) {
        clearTimeout(timer);
        return null;
      }

      const contentLen = Number(res.headers.get('content-length') || 0);
      if (Number.isFinite(contentLen) && contentLen > maxBytes) {
        clearTimeout(timer);
        return null;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        clearTimeout(timer);
        return null;
      }
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          reader.cancel().catch(() => {});
          clearTimeout(timer);
          return null;
        }
        chunks.push(Buffer.from(value));
      }
      clearTimeout(timer);
      return {
        finalUrl: safeUrl,
        contentType: String(res.headers.get('content-type') || '').toLowerCase(),
        buffer: Buffer.concat(chunks),
      };
    } catch {
      clearTimeout(timer);
      return null;
    }
  }
  return null;
}

function extractProductImageUrlsFromHtml(html, baseUrl) {
  const candidates = [];
  const pushUrl = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    const cleaned = raw.trim().replace(/&amp;/g, '&');
    if (!cleaned || cleaned.startsWith('data:')) return;
    try {
      const resolved = new URL(cleaned, baseUrl).toString();
      if (resolved.startsWith('https://') && !candidates.includes(resolved)) {
        candidates.push(resolved);
      }
    } catch {
      // ignore invalid URL
    }
  };

  // 1. JSON-LD Product image (usually highest fidelity studio packshot)
  const ldMatches = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  for (const m of ldMatches) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const nodes = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.['@graph'])
          ? parsed['@graph']
          : [parsed];
      for (const node of nodes) {
        const typeVal = String(node?.['@type'] || '').toLowerCase();
        if (typeVal.includes('product')) {
          const img = node.image;
          if (typeof img === 'string') pushUrl(img);
          else if (Array.isArray(img)) {
            for (const entry of img.slice(0, 3)) {
              if (typeof entry === 'string') pushUrl(entry);
              else if (typeof entry?.url === 'string') pushUrl(entry.url);
            }
          } else if (typeof img?.url === 'string') {
            pushUrl(img.url);
          }
        }
      }
    } catch {
      // ignore malformed JSON-LD
    }
  }

  // 2. OpenGraph / Twitter image meta tags
  const metaPatterns = [
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url)?["']/gi,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/gi,
  ];
  for (const re of metaPatterns) {
    for (const match of html.matchAll(re)) {
      pushUrl(match[1]);
    }
  }

  return candidates.slice(0, 5);
}

async function fetchVerifiedImageAsDataUrl(imageUrl) {
  const fetched = await safeExternalFetch(imageUrl, {
    maxBytes: MAX_REMOTE_IMAGE_BYTES,
    acceptHeader: 'image/webp,image/png,image/jpeg,image/*;q=0.8',
    maxRedirects: 2,
  });
  if (!fetched || fetched.buffer.length < 1024) return null;
  const mime = detectImageMimeType(fetched.buffer);
  if (!mime) return null;
  return {
    dataUrl: `data:${mime};base64,${fetched.buffer.toString('base64')}`,
    sourceImageUrl: fetched.finalUrl,
    mimeType: mime,
  };
}

export {
  ALLOWED_CATEGORIES, ALLOWED_MATERIALS, ALLOWED_FITS, ALLOWED_SEASONS, MAX_ANALYZE_IMAGE_BYTES,
  validateSafePublicHttpsUrl,
  safeExternalFetch,
  extractProductImageUrlsFromHtml,
  fetchVerifiedImageAsDataUrl,
  normalizeHex,
  normalizeMaterial,
  parseJsonLoose,
};

// The host ends a request after 120 seconds; stopping earlier keeps an undelivered analysis from being counted.
export const GARMENT_VISION_TIMEOUT_MS = 100 * 1000;

/**
 * 1) Multimodal Front + Back + Optional Neck/Care Tag Garment Analysis via Gemini 4 Hydrogen
 */
export async function analyzeGarmentPhotos({
  frontImage,
  backImage = null,
  tagImages = [],
  lang = 'ko',
  signal = null,
  timeoutMs = GARMENT_VISION_TIMEOUT_MS,
}) {
  const ai = getServerGeminiClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY가 설정되지 않아 AI 의류 분석을 실행할 수 없습니다.');
    err.status = 503;
    throw err;
  }

  const frontInput = isEmptyImageInput(frontImage) ? null : frontImage;
  const backInput = isEmptyImageInput(backImage) ? null : backImage;
  const tagInputs = (Array.isArray(tagImages) ? tagImages : [])
    .filter((img) => !isEmptyImageInput(img))
    .slice(0, 3);

  const frontPart = frontInput !== null ? decodeValidatedDataUrl(frontInput, MAX_ANALYZE_IMAGE_BYTES) : null;
  let backPart = null;
  if (backInput !== null) {
    backPart = decodeValidatedDataUrl(backInput, MAX_ANALYZE_IMAGE_BYTES);
    if (!backPart) {
      throw Object.assign(
        new Error('유효하지 않거나 너무 큰 뒷면 의류 이미지(JPEG/PNG/WebP, 5MB 이하)입니다.'),
        { status: 400, clientSafe: true }
      );
    }
  }
  const validTags = [];
  for (const tagImg of tagInputs) {
    const tagPart = decodeValidatedDataUrl(tagImg, MAX_ANALYZE_IMAGE_BYTES);
    if (!tagPart) {
      throw Object.assign(
        new Error('유효하지 않거나 너무 큰 라벨 이미지(JPEG/PNG/WebP, 5MB 이하)입니다.'),
        { status: 400, clientSafe: true }
      );
    }
    validTags.push(tagPart);
  }

  if (!frontPart && validTags.length === 0) {
    throw Object.assign(
      new Error('유효한 앞면 의류 이미지 또는 라벨 이미지(JPEG/PNG/WebP, 5MB 이하)가 필요합니다.'),
      { status: 400, clientSafe: true }
    );
  }

  const parts = [
    {
      text: [
        'You are a precision luxury fashion archivist and digital wardrobe specialist.',
        'Analyze the attached garment photographs carefully:',
        frontPart
          ? '- Image 1 is the FRONT view of the garment.'
          : '- Front view is not attached yet; rely on the attached NECK TAG / INTERNAL WASH CARE LABEL close-up(s) to identify brand, product/style code, fiber composition, size, and care instructions.',
        backPart ? '- The next image is the BACK view of the garment.' : '- Back view is not attached.',
        validTags.length > 0
          ? `- The remaining ${validTags.length} image(s) are NECK TAG / INTERNAL WASH CARE LABEL close-ups. Perform precision OCR for official brand name, sub-line, product/style/article/SKU code (품번/모델번호/RN/CA), exact fiber composition (소재 혼용률, e.g. 울 80%, 캐시미어 20%), size tag, and washing/care symbols.`
          : '- No tag close-up provided, but still inspect any visible brand/label text on the garment.',
        '',
        'CRITICAL RULES:',
        '1. IGNORE background floors (hardwood, tiles, beds, carpets), shadows, and any human feet/hands at the frame edges when determining the garment true color, category, and material.',
        '2. Detect construction details across BOTH front and back views: for pants/bottoms, carefully check whether the waistband is full elastic (고무줄 밴딩 -> belt_compatible=false), back-only semi-elastic (뒤밴딩), drawstring, or standard belt loops. Check rise and leg drape/length. For tops, carefully inspect the collar/neckline cut and populate garment_details.neckline accurately ("crew" for round/crew-neck, "v_neck" for V-neck, "collar" for shirt/polo collar, "turtle" for turtleneck/mock-neck, "open" for open cardigan).',
        '3. Choose the MOST SPECIFIC material (e.g., if ribbed corduroy cotton, select "Corduroy", not generic "Fabric").',
        '4. Set background_has_clutter_or_body=true if the photo has wood grain/patterned floor, cluttered bed/room, or human feet/hands near the garment so our hybrid cutout pipeline knows to offer AI Studio refinement.',
        '5. If brand and/or product code is visible (luxury or SPA brand like Uniqlo, Zara, COS, Lemaire, Ralph Lauren, Musinsa Standard, Nike, etc.), set has_identifiable_product=true and craft a crisp web_search_query combining brand + style/product code + garment true color (e.g. Black / White / Navy) so official retail search matches the exact colorway.',
        '6. Carefully read all laundry care symbols and care text on any attached CARE LABEL (or infer safely from fabric like wool/cashmere/silk/denim/leather) to populate `care_profile`: wash_method (dry_clean_only | hand_wash | wool_delicate | machine_normal | spot_clean), water_temp_c (0 | 30 | 40 | 60), tumble_dry (allowed | low_heat | no_tumble_flat | no_tumble_hang), bleach (allowed | oxygen_only | no_bleach), iron (allowed | low_cloth | no_iron), color_bleed_risk (high | medium | low), color_group (white_light | dark_vivid | denim_indigo), and needs_laundry_net (boolean). Also populate optional `care_profile.care_label_fields` with the names of the `care_profile` fields READ from a care symbol or care text visible on the label photo (allowed: wash_method, water_temp_c, tumble_dry, bleach, iron). Leave a field out when it is an estimate from the fabric or look; use an empty array [] when no care symbol or care text is readable; never list color_bleed_risk, color_group, or needs_laundry_net.',
        'If a visible care instruction has no exact option, omit that field and copy the label wording (up to 80 characters) into care_profile.raw_label_text under the same field name. Never approximate or infer a replacement. Examples are 50°C for water_temp_c, do not wash for wash_method, and do not tumble dry without a drying position for tumble_dry. Omit unreadable instructions.',
        `7. Provide natural, concise Korean and English garment names (never filenames). Primary user language: ${lang === 'en' ? 'English' : 'Korean'}.`,
      ].join('\n'),
    },
  ];

  if (frontPart) {
    parts.push({
      inlineData: {
        mimeType: frontPart.mimeType,
        data: frontPart.base64Data,
      },
    });
  }

  if (backPart) {
    parts.push({
      inlineData: {
        mimeType: backPart.mimeType,
        data: backPart.base64Data,
      },
    });
  }
  for (const tagPart of validTags) {
    parts.push({
      inlineData: {
        mimeType: tagPart.mimeType,
        data: tagPart.base64Data,
      },
    });
  }

  const visionModel = resolveGarmentVisionModel();
  const effectiveTimeoutMs =
    Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : GARMENT_VISION_TIMEOUT_MS;
  const timeoutController = new AbortController();
  const onOuterAbort = () => timeoutController.abort();
  if (signal?.aborted) {
    timeoutController.abort();
  } else if (signal && typeof signal.addEventListener === 'function') {
    signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  let timeoutTimer = null;
  let response;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      timeoutTimer = setTimeout(() => {
        timeoutController.abort();
        reject(
          Object.assign(
            new Error(
              lang === 'en'
                ? 'Photo analysis timed out. Please try again or enter the details by hand.'
                : 'AI 의류 분석 시간이 초과되었어요. 잠시 후 다시 시도하거나 직접 입력해 주세요.'
            ),
            { status: 504, code: 'VISION_ANALYSIS_TIMEOUT', clientSafe: true }
          )
        );
      }, effectiveTimeoutMs);
      if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();
    });
    const contentConfig = {
      abortSignal: timeoutController.signal,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          name_ko: { type: Type.STRING, description: 'Natural Korean garment name, e.g. 차콜 와이드 코듀로이 밴딩 팬츠' },
          name_en: { type: Type.STRING, description: 'Natural English garment name, e.g. Charcoal Wide Corduroy Elastic Pants' },
          category: { type: Type.STRING, description: 'One of: top, bottom, outer, shoes, accessory, jewelry' },
          subcategory: { type: Type.STRING, description: 'Specific subtype, e.g. trousers, slacks, denim, knit, shirt, coat, sneakers, bag' },
          color_name: { type: Type.STRING, description: 'Korean true garment color name ignoring background, e.g. 차콜, 다크 브라운, 네이비' },
          color_hex: { type: Type.STRING, description: '6-digit hex color of the garment itself, e.g. #3B3D42' },
          material: {
            type: Type.STRING,
            description: 'One of: Corduroy, Cotton, Denim, Wool, Cashmere, Knit, Linen, Nylon, Leather, Suede, Silk, Fleece, Polyester, Fabric, 18K Yellow Gold, 925 Sterling Silver',
          },
          material_composition: { type: Type.STRING, description: 'Fiber composition from care tag if visible, e.g. 면 98%, 폴리우레탄 2%' },
          texture_feel: { type: Type.STRING, description: 'One of: soft, structured, crisp, plush, silky, airy' },
          fit: { type: Type.STRING, description: 'One of: wide, relaxed, straight, regular, slim, oversized, cropped' },
          seasons: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Korean seasons from: 봄, 여름, 가을, 겨울',
          },
          thickness: { type: Type.STRING, description: 'One of: thin, medium, thick' },
          min_temp: { type: Type.INTEGER, description: 'Recommended min temperature in Celsius' },
          max_temp: { type: Type.INTEGER, description: 'Recommended max temperature in Celsius' },
          water_resistant: { type: Type.BOOLEAN },
          formality: { type: Type.STRING, description: 'One of: casual, smart, formal, sporty' },
          style_mood: { type: Type.STRING, description: 'One of: minimal, casual, smart, formal, street, sporty' },
          brand: { type: Type.STRING, description: 'Brand name from tag/logo if visible, else empty string' },
          product_code: { type: Type.STRING, description: 'Product/style/article code from care/neck tag if visible, else empty string' },
          size: { type: Type.STRING, description: 'Size from tag if visible (e.g. M, L, 30, 100), else empty string' },
          care_tip_ko: { type: Type.STRING, description: 'Practical Korean washing & care tip based on material/care label' },
          care_tip_en: { type: Type.STRING, description: 'Practical English washing & care tip' },
          suggested_fit_note_ko: { type: Type.STRING, description: 'Helpful short Korean wearing/fit note inferred from front+back silhouette' },
          suggested_fit_note_en: { type: Type.STRING, description: 'Helpful short English wearing/fit note' },
          garment_details: {
            type: Type.OBJECT,
            properties: {
              waist_type: { type: Type.STRING, description: 'For bottoms: elastic, semi_elastic, belt_loops, drawstring, or empty' },
              belt_compatible: { type: Type.BOOLEAN, description: 'For bottoms: false if elastic/drawstring without belt loops' },
              rise: { type: Type.STRING, description: 'For bottoms: high, mid, low, or empty' },
              length_profile: { type: Type.STRING, description: 'For bottoms: cropped, ankle, full, long, or empty' },
              neckline: { type: Type.STRING, description: 'For tops: crew, v_neck, collar, turtle, open, or empty' },
              sleeve_length: { type: Type.STRING, description: 'For tops: sleeveless, short, half, long, or empty' },
              coat_length: { type: Type.STRING, description: 'For outer: cropped, hip, mid, long, or empty' },
              closure_type: { type: Type.STRING, description: 'For outer: single, double, zip, open, or empty' },
              heel_height: { type: Type.STRING, description: 'For shoes: flat, low, mid, high, or empty' },
              back_detail: { type: Type.STRING, description: 'Notable back detail observed from back photo (e.g. 투포켓, 백프린트, 뒷밴딩)' },
            },
          },
          care_profile: {
            type: Type.OBJECT,
            properties: {
              wash_method: {
                type: Type.STRING,
                description: 'One of: dry_clean_only, hand_wash, wool_delicate, machine_normal, spot_clean',
              },
              water_temp_c: {
                type: Type.INTEGER,
                description: 'Recommended max wash water temp in Celsius: 0 (no water), 30, 40, or 60',
              },
              tumble_dry: {
                type: Type.STRING,
                description: 'One of: allowed, low_heat, no_tumble_flat, no_tumble_hang',
              },
              bleach: {
                type: Type.STRING,
                description: 'One of: allowed, oxygen_only, no_bleach',
              },
              iron: {
                type: Type.STRING,
                description: 'One of: allowed, low_cloth, no_iron',
              },
              color_bleed_risk: {
                type: Type.STRING,
                description: 'One of: high, medium, low',
              },
              color_group: {
                type: Type.STRING,
                description: 'One of: white_light, dark_vivid, denim_indigo',
              },
              needs_laundry_net: {
                type: Type.BOOLEAN,
                description: 'True for knitwear, wool, lingerie, lace, or delicate weaves',
              },
              raw_label_text: {
                type: Type.OBJECT,
                description: 'Exact label words only for unsupported instructions. Omit the matching structured value.',
                properties: {
                  wash_method: { type: Type.STRING },
                  water_temp_c: { type: Type.STRING },
                  tumble_dry: { type: Type.STRING },
                  bleach: { type: Type.STRING },
                  iron: { type: Type.STRING },
                },
              },
              care_label_fields: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Optional list of care_profile field names READ from a care symbol or care text visible on the label photo (allowed: wash_method, water_temp_c, tumble_dry, bleach, iron). Leave a field out when it is an estimate from the fabric or look, use [] when no care symbol or care text is readable, and never list color_bleed_risk, color_group, or needs_laundry_net.',
              },
            },
          },
          background_has_clutter_or_body: {
            type: Type.BOOLEAN,
            description: 'True if textured floor (wood/tile/bed), shadows, or human feet/hands appear in the photo',
          },
          background_reason: { type: Type.STRING, description: 'Brief explanation of background complexity if true' },
          has_identifiable_product: {
            type: Type.BOOLEAN,
            description: 'True if a real retail brand/product code or recognizable SPA/luxury item is detected for web search',
          },
          web_search_query: {
            type: Type.STRING,
            description: 'Focused search query combining brand + product code + garment name/color for official product lookup',
          },
        },
        required: [
          'name_ko',
          'name_en',
          'category',
          'subcategory',
          'color_name',
          'color_hex',
          'material',
          'fit',
          'seasons',
          'thickness',
        ],
      },
    };
    response = await Promise.race([
      ai.models.generateContent({
        model: visionModel,
        contents: { parts },
        config: contentConfig,
      }),
      timeoutPromise,
    ]);
  } finally {
    if (timeoutTimer !== null) clearTimeout(timeoutTimer);
    if (signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onOuterAbort);
    }
  }

  recordGeminiUsage({ feature: 'garment_vision_analyze', model: visionModel, response });
  const parsed = parseJsonLoose(response.text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const err = new Error('AI 의류 분석 결과를 파싱하지 못했습니다.');
    err.status = 502;
    throw err;
  }

  const rawCategory = String(parsed.category || '').trim().toLowerCase();
  const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : null;
  const subcategory = String(parsed.subcategory || '').trim().toLowerCase();
  const colorName = String(parsed.color_name || '').trim().slice(0, 32);
  const colorHex = normalizeHex(parsed.color_hex, '');
  const material = normalizeMaterial(parsed.material, '');
  const rawSeasons = Array.isArray(parsed.seasons)
    ? parsed.seasons.filter((s) => ALLOWED_SEASONS.has(s))
    : [];
  const seasons = [...new Set(rawSeasons)];
  const missingFields = [];
  if (!category) missingFields.push('category');
  if (!subcategory) missingFields.push('subcategory');
  if (!colorName) missingFields.push('color_name');
  if (!colorHex) missingFields.push('color_hex');
  if (!material) missingFields.push('material');
  if (seasons.length === 0) missingFields.push('seasons');
  const thickness = ALLOWED_THICKNESS.has(parsed.thickness) ? parsed.thickness : 'medium';
  const fit = ALLOWED_FITS.has(parsed.fit) ? parsed.fit : 'regular';
  const textureFeel = ALLOWED_TEXTURES.has(parsed.texture_feel) ? parsed.texture_feel : 'soft';
  const styleMood = ALLOWED_MOODS.has(parsed.style_mood) ? parsed.style_mood : 'minimal';
  const formality = ALLOWED_FORMALITIES.has(parsed.formality) ? parsed.formality : 'smart';

  const rawDetails = parsed.garment_details && typeof parsed.garment_details === 'object'
    ? parsed.garment_details
    : {};
  const waistType = String(rawDetails.waist_type || '').trim();
  const inferredBeltCompat =
    typeof rawDetails.belt_compatible === 'boolean'
      ? rawDetails.belt_compatible
      : waistType === 'elastic' || waistType === 'drawstring'
        ? false
        : true;

  const rawCare = parsed.care_profile && typeof parsed.care_profile === 'object'
    ? parsed.care_profile
    : null;
  const ALLOWED_WASH = new Set(['dry_clean_only', 'hand_wash', 'wool_delicate', 'machine_normal', 'spot_clean']);
  const ALLOWED_TUMBLE = new Set(['allowed', 'low_heat', 'no_tumble_flat', 'no_tumble_hang']);
  const ALLOWED_BLEACH = new Set(['allowed', 'oxygen_only', 'no_bleach']);
  const ALLOWED_IRON = new Set(['allowed', 'low_cloth', 'no_iron']);
  const ALLOWED_BLEED = new Set(['high', 'medium', 'low']);
  const ALLOWED_CGROUP = new Set(['white_light', 'dark_vivid', 'denim_indigo']);
  const ALLOWED_CARE_LABEL_FIELDS = new Set([
    'wash_method',
    'water_temp_c',
    'tumble_dry',
    'bleach',
    'iron',
  ]);
  /** @type {Record<string, string>} */
  const CARE_KEY_TO_SNAKE = {
    washMethod: 'wash_method',
    waterTempC: 'water_temp_c',
    tumbleDry: 'tumble_dry',
    bleach: 'bleach',
    iron: 'iron',
    colorBleedRisk: 'color_bleed_risk',
    colorGroup: 'color_group',
    needsLaundryNet: 'needs_laundry_net',
  };
  /** @type {Set<string>} */
  const careLabelFieldSet = new Set();
  if (Array.isArray(rawCare?.care_label_fields)) {
    for (const entry of rawCare.care_label_fields) {
      if (typeof entry !== 'string') continue;
      const name = entry.trim();
      if (ALLOWED_CARE_LABEL_FIELDS.has(name)) careLabelFieldSet.add(name);
    }
  }
  const washMethodRaw = String(rawCare?.wash_method || '').trim();
  const tumbleDryRaw = String(rawCare?.tumble_dry || '').trim();
  const bleachRaw = String(rawCare?.bleach || '').trim();
  const ironRaw = String(rawCare?.iron || '').trim();
  const colorBleedRaw = String(rawCare?.color_bleed_risk || '').trim();
  const colorGroupRaw = String(rawCare?.color_group || '').trim();
  const careFields = rawCare
    ? {
        ...(ALLOWED_WASH.has(washMethodRaw) ? { washMethod: washMethodRaw } : {}),
        ...([0, 30, 40, 60, '0', '30', '40', '60'].includes(rawCare.water_temp_c)
          ? { waterTempC: Number(rawCare.water_temp_c) }
          : {}),
        ...(ALLOWED_TUMBLE.has(tumbleDryRaw) ? { tumbleDry: tumbleDryRaw } : {}),
        ...(ALLOWED_BLEACH.has(bleachRaw) ? { bleach: bleachRaw } : {}),
        ...(ALLOWED_IRON.has(ironRaw) ? { iron: ironRaw } : {}),
        ...(ALLOWED_BLEED.has(colorBleedRaw) ? { colorBleedRisk: colorBleedRaw } : {}),
        ...(ALLOWED_CGROUP.has(colorGroupRaw) ? { colorGroup: colorGroupRaw } : {}),
        ...(typeof rawCare.needs_laundry_net === 'boolean'
          ? { needsLaundryNet: rawCare.needs_laundry_net }
          : {}),
      }
    : {};
  const rawLabelText = validTags.length && rawCare?.raw_label_text
    ? sanitizeCareLabelText(rawCare.raw_label_text)
    : undefined;
  for (const key of Object.keys(rawLabelText || {})) delete careFields[key];
  const careFieldKeys = Object.keys(careFields);
  /** @type {Record<string, 'label' | 'photo'>} */
  const fieldSources = {};
  let labelFieldCount = 0;
  for (const key of careFieldKeys) {
    const isLabel = validTags.length > 0 && careLabelFieldSet.has(CARE_KEY_TO_SNAKE[key]);
    fieldSources[key] = isLabel ? 'label' : 'photo';
    if (isLabel) labelFieldCount += 1;
  }
  const sanitizedCareProfile =
    careFieldKeys.length > 0 || rawLabelText
      ? {
          ...careFields,
          ...(rawLabelText ? { rawLabelText } : {}),
          source:
            labelFieldCount === careFieldKeys.length
              ? 'care_label_scan'
              : labelFieldCount === 0 && !rawLabelText
                ? 'inferred'
                : 'mixed',
          fieldSources,
        }
      : null;

  const rawMinTemp = parseOptionalRoundedInt(parsed.min_temp);
  const rawMaxTemp = parseOptionalRoundedInt(parsed.max_temp);
  let minTemp = rawMinTemp === null ? null : Math.max(-20, Math.min(35, rawMinTemp));
  let maxTemp = rawMaxTemp === null ? null : Math.max(-10, Math.min(42, rawMaxTemp));
  if (
    minTemp !== null &&
    maxTemp !== null &&
    rawMinTemp !== null &&
    rawMaxTemp !== null &&
    rawMinTemp > rawMaxTemp
  ) {
    minTemp = null;
    maxTemp = null;
  }

  return {
    name_ko: String(parsed.name_ko || '').trim().slice(0, 120) || '새 아이템',
    name_en: String(parsed.name_en || '').trim().slice(0, 120) || 'New Garment',
    category,
    subcategory,
    color_name: colorName,
    color_hex: colorHex,
    material,
    material_composition: String(parsed.material_composition || '').trim().slice(0, 140),
    texture_feel: textureFeel,
    fit,
    seasons,
    missing_fields: missingFields,
    thickness,
    min_temp: minTemp,
    max_temp: maxTemp,
    water_resistant: Boolean(parsed.water_resistant),
    formality,
    style_mood: styleMood,
    brand: String(parsed.brand || '').trim().slice(0, 80),
    product_code: String(parsed.product_code || '').trim().slice(0, 64),
    size: String(parsed.size || '').trim().slice(0, 32),
    care_tip: String(lang === 'en' ? parsed.care_tip_en || parsed.care_tip_ko : parsed.care_tip_ko || parsed.care_tip_en || '').trim().slice(0, 220),
    care_profile: sanitizedCareProfile,
    suggested_fit_note: String(
      lang === 'en'
        ? parsed.suggested_fit_note_en || parsed.suggested_fit_note_ko
        : parsed.suggested_fit_note_ko || parsed.suggested_fit_note_en || ''
    ).trim().slice(0, 240),
    garment_details: {
      ...(waistType ? { waist_type: waistType } : {}),
      ...(category === 'bottom' ? { belt_compatible: inferredBeltCompat } : {}),
      ...(rawDetails.rise ? { rise: String(rawDetails.rise).trim() } : {}),
      ...(rawDetails.length_profile ? { length_profile: String(rawDetails.length_profile).trim() } : {}),
      ...(rawDetails.neckline ? { neckline: String(rawDetails.neckline).trim() } : {}),
      ...(rawDetails.sleeve_length ? { sleeve_length: String(rawDetails.sleeve_length).trim() } : {}),
      ...(rawDetails.coat_length ? { coat_length: String(rawDetails.coat_length).trim() } : {}),
      ...(rawDetails.closure_type ? { closure_type: String(rawDetails.closure_type).trim() } : {}),
      ...(rawDetails.heel_height ? { heel_height: String(rawDetails.heel_height).trim() } : {}),
      ...(rawDetails.back_detail ? { back_detail: String(rawDetails.back_detail).trim().slice(0, 120) } : {}),
      ...(sanitizedCareProfile ? { care_profile: sanitizedCareProfile } : {}),
      // The add form rebuilds care_profile from its editable choices but forwards other details.
      ...(rawLabelText ? { care_label_text: rawLabelText } : {}),
    },
    background_quality: {
      hasClutterOrBodyPart: Boolean(parsed.background_has_clutter_or_body),
      reason: String(parsed.background_reason || '').trim().slice(0, 140),
    },
    has_identifiable_product: Boolean(
      parsed.has_identifiable_product ||
        (parsed.brand && String(parsed.brand).trim().length >= 2) ||
        (parsed.product_code && String(parsed.product_code).trim().length >= 3)
    ),
    web_search_query: String(parsed.web_search_query || '').trim().slice(0, 160),
    has_tag_images: validTags.length > 0,
    has_back_image: Boolean(backPart),
  };
}

/**
 * 2) Official Web Product Lookup via Gemini Google Search Grounding + SSRF-Safe Official Image Extraction
 */
export async function lookupOfficialGarmentOnWeb({
  brand = '',
  productCode = '',
  query = '',
  name = '',
  category = '',
  colorName = '',
  material = '',
  lang = 'ko',
}) {
  const ai = getServerGeminiClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY가 설정되지 않아 공식 상품 검색을 실행할 수 없습니다.');
    err.status = 503;
    throw err;
  }

  const cleanBrand = String(brand || '').trim().slice(0, 80);
  const cleanCode = String(productCode || '').trim().slice(0, 64);
  const cleanQuery = String(query || '').trim().slice(0, 160);
  const cleanName = String(name || '').trim().slice(0, 120);

  const baseSeed = cleanQuery || [cleanBrand, cleanCode, cleanName, colorName, material].filter(Boolean).join(' ').trim();
  const searchSeed = ensureColorInSearchSeed(baseSeed, colorName);
  if (!searchSeed || searchSeed.length < 3) {
    return { found: false, reason: '검색할 브랜드나 품번 정보가 부족합니다.' };
  }

  const prompt = [
    `Find the exact official retail product listing for this garment using Google Search:`,
    `- Search query: ${searchSeed}`,
    cleanBrand ? `- Brand: ${cleanBrand}` : '',
    cleanCode ? `- Product / Style Code: ${cleanCode}` : '',
    category ? `- Category: ${category}` : '',
    colorName ? `- Required Colorway: ${colorName} (STRICT COLOR MATCH — you MUST return the listing and image for THIS EXACT colorway; NEVER return a different colorway such as White/Ivory when the garment is Black, or Black when the garment is White)` : '',
    material ? `- Material: ${material}` : '',
    '',
    'Search official brand stores or major fashion retailers (e.g., official brand site, SSENSE, Farfetch, Uniqlo, Zara, COS, Lemaire, Musinsa, 29CM, Ralph Lauren, etc.).',
    'Return ONLY a valid JSON object (no markdown commentary outside JSON) with this exact shape:',
    '{',
    '  "found": true or false,',
    '  "confidence": "high" | "medium" | "low",',
    '  "brand": "Official brand name",',
    '  "official_name": "Official product title (prefer Korean if Korean store found, or clean official English title)",',
    '  "product_code": "Official style/article code if found",',
    '  "color_name": "Official color name in Korean if possible",',
    '  "material": "One of: Corduroy, Cotton, Denim, Wool, Cashmere, Knit, Linen, Nylon, Leather, Suede, Silk, Fleece, Polyester, Fabric",',
    '  "material_composition": "Exact fiber breakdown e.g. 면 98%, 폴리우레탄 2%",',
    '  "fit": "One of: wide, relaxed, straight, regular, slim, oversized, cropped",',
    '  "retail_price_krw": 0,',
    '  "purchase_store": "Official retailer or brand store name",',
    '  "care_tip": "Official washing/care instruction",',
    '  "fit_summary": "Brief official fit/length note",',
    '  "product_page_url": "Best official product URL from search results",',
    '  "candidate_image_urls": ["Direct https product image URLs matching the EXACT required colorway"]',
    '}',
    `Respond in ${lang === 'en' ? 'English' : 'Korean'} for descriptive strings. If no reliable matching product in the requested colorway exists, set found=false and confidence="low".`,
  ]
    .filter(Boolean)
    .join('\n');

  const lookupModel = resolveGarmentLookupModel();
  const response = await ai.models.generateContent({
    model: lookupModel,
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      tools: [{ googleSearch: {} }],
    },
  });
  recordGeminiUsage({ feature: 'garment_vision_lookup', model: lookupModel, response });

  const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const sources = [];
  for (const chunk of groundingChunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (typeof uri === 'string' && uri.startsWith('https://')) {
      if (!sources.some((s) => s.uri === uri)) {
        sources.push({ uri, title: String(title || new URL(uri).hostname).slice(0, 120) });
      }
    }
  }

  const parsed = parseJsonLoose(response.text);
  if (!parsed || !parsed.found || parsed.confidence === 'low') {
    return {
      found: false,
      confidence: parsed?.confidence || 'low',
      sources: sources.slice(0, 4),
    };
  }

  // Reject opposite-colorway retail listings (e.g. searching black turtleneck but getting white variant)
  const expectedColorFamily = classifyColorFamily(colorName);
  const candidateColorText = `${parsed.color_name || ''} ${parsed.official_name || ''}`.trim();
  const candidateColorFamily =
    classifyColorFamily(parsed.color_name) || detectColorFamilyInText(parsed.official_name);
  if (
    expectedColorFamily &&
    candidateColorFamily &&
    !areColorFamiliesCompatible(expectedColorFamily, candidateColorFamily, {
      candidateText: candidateColorText,
    })
  ) {
    return {
      found: false,
      confidence: 'low',
      color_mismatch: true,
      reason:
        lang === 'en'
          ? `Found a different colorway (${parsed.color_name || candidateColorFamily}) instead of ${colorName}. Keeping your original garment photo.`
          : `요청하신 색상(${colorName})과 다른 색상(${parsed.color_name || candidateColorFamily}) 상품만 검색되어 반영하지 않았어요.`,
      sources: sources.slice(0, 4),
    };
  }

  // Safely attempt to fetch a clean official product image via SSRF-guarded server fetch
  const directImageCandidates = Array.isArray(parsed.candidate_image_urls)
    ? parsed.candidate_image_urls.filter((u) => typeof u === 'string' && u.startsWith('https://')).slice(0, 3)
    : [];

  const pageCandidates = [
    ...(typeof parsed.product_page_url === 'string' && parsed.product_page_url.startsWith('https://')
      ? [parsed.product_page_url]
      : []),
    ...sources.map((s) => s.uri),
  ].slice(0, 3);

  let officialImage = null;
  for (const imgUrl of directImageCandidates) {
    officialImage = await fetchVerifiedImageAsDataUrl(imgUrl);
    if (officialImage) break;
  }

  if (!officialImage) {
    for (const pageUrl of pageCandidates) {
      const pageRes = await safeExternalFetch(pageUrl, {
        maxBytes: MAX_REMOTE_HTML_BYTES,
        acceptHeader: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        maxRedirects: 2,
      });
      if (!pageRes || !pageRes.contentType.includes('html')) continue;
      const html = pageRes.buffer.toString('utf8');
      const extractedImgUrls = extractProductImageUrlsFromHtml(html, pageRes.finalUrl);
      for (const imgUrl of extractedImgUrls) {
        officialImage = await fetchVerifiedImageAsDataUrl(imgUrl);
        if (officialImage) break;
      }
      if (officialImage) break;
    }
  }

  const primarySourceUrl =
    (typeof parsed.product_page_url === 'string' && parsed.product_page_url.startsWith('https://')
      ? parsed.product_page_url
      : sources[0]?.uri) || '';

  return {
    found: true,
    confidence: parsed.confidence === 'high' ? 'high' : 'medium',
    brand: String(parsed.brand || cleanBrand).trim().slice(0, 80),
    official_name: String(parsed.official_name || '').trim().slice(0, 120),
    product_code: String(parsed.product_code || cleanCode).trim().slice(0, 64),
    color_name: String(parsed.color_name || '').trim().slice(0, 32),
    material: parsed.material ? normalizeMaterial(parsed.material) : '',
    material_composition: String(parsed.material_composition || '').trim().slice(0, 140),
    fit: ALLOWED_FITS.has(parsed.fit) ? parsed.fit : '',
    retail_price_krw: Math.max(0, Math.round(Number(parsed.retail_price_krw) || 0)),
    purchase_store: String(parsed.purchase_store || '').trim().slice(0, 80),
    care_tip: String(parsed.care_tip || '').trim().slice(0, 220),
    fit_summary: String(parsed.fit_summary || '').trim().slice(0, 220),
    official_source_url: primarySourceUrl,
    official_image_data: officialImage?.dataUrl || null,
    image_fetch_blocked: !officialImage,
    sources: sources.slice(0, 4),
  };
}

function buildStudioCutoutPrompt({ viewLabel, garmentHint, nativeAlpha }) {
  const backdropRequirement = nativeAlpha
    ? '- Isolate the garment on a 100% TRUE TRANSPARENT ALPHA BACKGROUND (RGBA alpha=0 everywhere outside the garment silhouette — ZERO solid white/grey backdrop fill, ZERO checkerboard pattern, ZERO floor wood grain, ZERO room background, ZERO human feet/hands/body parts, ZERO drop shadows, and ZERO external objects).'
    : '- Place the garment on a completely flat, uniform, pure solid white (#FFFFFF) seamless background with ZERO floor wood grain, ZERO room background, ZERO human feet/hands/body parts, ZERO drop shadows, and ZERO external objects.';

  return [
    `Transform the attached garment photograph (${viewLabel} of a ${garmentHint}) into a crisp, professional luxury e-commerce flat-lay studio product packshot.`,
    'STRICT REQUIREMENTS:',
    '- Extract ONLY the single garment itself and center it neatly upright inside the 1:1 square frame with generous clean margin (~10% padding on all sides).',
    backdropRequirement,
    '- Faithfully preserve the exact garment shape, neckline/collar cut, silhouette, waistband construction (elastic gathers, belt loops, pockets), true color (including crisp white or cream fabrics cleanly separated from transparent alpha), and authentic fabric texture (e.g. corduroy ribs, knit weave, denim grain).',
    '- LOGO, EMBLEM & PRINT PRESERVATION LOCK: Faithfully preserve EVERY authentic brand logo, embroidered crest/pony/emblem, stitched chest/sleeve patch, printed wordmark, monogram, and graphic print that ALREADY APPEARS ON the garment in the source photo — keep them razor-sharp in their exact position, scale, and color (NEVER erase, blur, or paint over existing garment logos or lettering!).',
    '- Strictly ZERO floating watermarks, ZERO external UI captions, ZERO background text, ZERO newly invented logos that are not on the original garment, and ZERO extra garments.',
  ].join('\n');
}

/**
 * 3) AI Studio Cutout Refinement via Nano Banana 3 (`gemini-nano-banana-3`, native RGBA alpha transparency)
 * Isolates the exact garment onto a clean transparent studio flat-lay packshot with zero floor/feet/clutter,
 * falling back seamlessly to a pure-white studio cutout on legacy model overrides or transient errors.
 *
 * @param {object} params
 * @param {string} params.imageData
 * @param {string} [params.category]
 * @param {string} [params.side]
 * @param {string} [params.colorName]
 * @param {string} [params.material]
 * @param {any} [params.client]
 */
export async function generateStudioCutoutImage({
  imageData,
  category = 'garment',
  side = 'front',
  colorName = '',
  material = '',
  client = null,
}) {
  const ai = client || getServerGeminiClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY가 설정되지 않아 AI 스튜디오 보정을 실행할 수 없습니다.');
    err.status = 503;
    throw err;
  }

  const decoded = decodeValidatedDataUrl(imageData, MAX_ANALYZE_IMAGE_BYTES);
  if (!decoded) {
    throw Object.assign(
      new Error('유효한 의류 이미지(JPEG/PNG/WebP, 5MB 이하)가 필요합니다.'),
      { status: 400, clientSafe: true }
    );
  }

  const viewLabel = side === 'back' ? 'BACK view' : 'FRONT view';
  const garmentHint = [colorName, material, category].filter(Boolean).join(' ').trim() || 'garment';
  const envPinnedModel = String(process.env.GEMINI_STUDIO_CUTOUT_MODEL || '').trim();
  const primaryModel = resolveStudioCutoutModel();
  const modelCandidates = envPinnedModel
    ? [primaryModel]
    : [...new Set([primaryModel, FALLBACK_GEMINI_STUDIO_CUTOUT_MODEL])];
  const allowTransparent =
    String(process.env.GEMINI_STUDIO_CUTOUT_BACKGROUND || '')
      .trim()
      .toUpperCase() !== 'OPAQUE';

  let lastError = null;
  for (const cutoutModel of modelCandidates) {
    const isNb3 = isNanoBanana3Model(cutoutModel);
    const strategies =
      isNb3 && allowTransparent
        ? [
            {
              nativeAlpha: true,
              config: {
                httpOptions: buildNanoBanana3HttpOptions(),
                responseModalities: ['IMAGE'],
                imageConfig: {
                  aspectRatio: '1:1',
                  imageSize: '1K',
                  background: 'TRANSPARENT',
                },
                thinkingConfig: { thinkingLevel: 'MINIMAL' },
              },
            },
            {
              nativeAlpha: false,
              config: {
                httpOptions: buildNanoBanana3HttpOptions(),
                responseModalities: ['IMAGE'],
                imageConfig: {
                  aspectRatio: '1:1',
                  imageSize: '1K',
                },
              },
            },
          ]
        : [
            {
              nativeAlpha: false,
              config: {
                ...(isNb3 ? { httpOptions: buildNanoBanana3HttpOptions() } : {}),
                responseModalities: ['IMAGE'],
                imageConfig: {
                  aspectRatio: '1:1',
                  ...(isNb3 ? { imageSize: '1K' } : {}),
                },
              },
            },
          ];

    for (const strategy of strategies) {
      try {
        const response = await ai.models.generateContent({
          model: cutoutModel,
          contents: [
            {
              inlineData: {
                mimeType: decoded.mimeType,
                data: decoded.base64Data,
              },
            },
            {
              text: buildStudioCutoutPrompt({
                viewLabel,
                garmentHint,
                nativeAlpha: strategy.nativeAlpha,
              }),
            },
          ],
          config: strategy.config,
        });
        recordGeminiUsage({ feature: 'garment_vision_cutout', model: cutoutModel, response });

        const parts = response.candidates?.[0]?.content?.parts || [];
        const imagePart = parts.find((p) => p?.inlineData?.data);
        if (!imagePart?.inlineData?.data) {
          lastError = Object.assign(new Error('AI 스튜디오 보정 이미지를 생성하지 못했습니다.'), {
            status: 502,
          });
          continue;
        }

        const rawBuf = Buffer.from(imagePart.inlineData.data, 'base64');
        const mimeType =
          detectImageMimeType(rawBuf) || imagePart.inlineData.mimeType || 'image/png';
        const alphaCheck =
          mimeType === 'image/png' ? inspectPngNativeTransparency(rawBuf) : null;
        let outMime = mimeType;
        let outBase64 = imagePart.inlineData.data;
        if (mimeType === 'image/png') {
          const transcoded = await transcodePngToAlphaWebp(rawBuf);
          if (transcoded.transcoded) {
            outMime = transcoded.mimeType;
            outBase64 = transcoded.buffer.toString('base64');
          }
        }
        return {
          studioImageDataUrl: `data:${outMime};base64,${outBase64}`,
          model: cutoutModel,
          nativeAlpha: Boolean(alphaCheck?.isNativeAlphaCutout),
        };
      } catch (err) {
        lastError = err;
        const statusCode = Number(err?.status ?? err?.statusCode ?? 0) || 0;
        // Stop immediately on auth / invalid key / billing errors instead of retrying fallback models
        if (statusCode === 401 || statusCode === 403) {
          throw err;
        }
        // On HTTP 400 for transparent strategy, continue seamlessly to opaque fallback config
        if (statusCode === 400 && strategy.nativeAlpha) {
          continue;
        }
        break;
      }
    }
  }

  if (lastError) {
    throw lastError;
  }
  const err = new Error('AI 스튜디오 보정 이미지를 생성하지 못했습니다.');
  err.status = 502;
  throw err;
}
