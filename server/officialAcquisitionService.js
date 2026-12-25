import crypto from 'node:crypto';
import { ThinkingLevel } from '@google/genai';
import { getServerGeminiClient } from './geminiClient.js';
import { decodeValidatedDataUrl } from './vtonService.js';
import {
  extractProductImageUrlsFromHtml,
  fetchVerifiedImageAsDataUrl,
  generateStudioCutoutImage,
  normalizeHex,
  normalizeMaterial,
  parseJsonLoose,
  validateSafePublicHttpsUrl,
} from './garmentVisionService.js';
import {
  extractSizeMeasurements,
  normalizeAcquisitionType,
  normalizeAvailableSizes,
  normalizeBarcodeValue,
  normalizeSizeLabel,
  sanitizeOfficialSizeChart,
} from '../src/shared/garmentAcquisition.js';
import { inferGarmentCareProfile, sanitizeGarmentCareProfile } from '../src/utils/garmentCareEngine.ts';
import { ensureColorInSearchSeed } from '../src/shared/garmentColorSearch.js';
import { recordGeminiUsage } from './geminiUsageTelemetry.js';

const MAX_TAG_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const MAX_ONLINE_HTML_BYTES = 500 * 1024;
const ONLINE_FETCH_TIMEOUT_MS = 6500;
const SNAPSHOT_TTL_MS = 30 * 60 * 1000;
const MAX_SNAPSHOT_ENTRIES = 512;

const ALLOWED_CATEGORIES = new Set(['top', 'bottom', 'outer', 'shoes', 'accessory', 'jewelry']);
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

/** @type {Map<string, { userId: number, expiresAt: number, snapshot: Record<string, any> }>} */
const officialSnapshotStore = new Map();

function pruneExpiredSnapshots(now = Date.now()) {
  for (const [token, entry] of officialSnapshotStore.entries()) {
    if (!entry || entry.expiresAt <= now) {
      officialSnapshotStore.delete(token);
    }
  }
  while (officialSnapshotStore.size >= MAX_SNAPSHOT_ENTRIES) {
    const oldest = officialSnapshotStore.keys().next().value;
    if (!oldest) break;
    officialSnapshotStore.delete(oldest);
  }
}

/**
 * Issues a server-side tamper-proof token bound to `userId` storing the authoritative
 * official garment snapshot (images, specs, size chart, care guide).
 */
export function issueOfficialSnapshotToken(userId, snapshot) {
  const uid = Number(userId || 0);
  pruneExpiredSnapshots();
  const token = `off_${crypto.randomBytes(24).toString('base64url')}`;
  officialSnapshotStore.set(token, {
    userId: uid,
    expiresAt: Date.now() + SNAPSHOT_TTL_MS,
    snapshot: structuredClone(snapshot),
  });
  return token;
}

/**
 * Resolves a previously issued official snapshot strictly for the same `userId`.
 */
export function resolveOfficialSnapshotForUser(token, userId) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return null;
  const entry = officialSnapshotStore.get(cleanToken);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    officialSnapshotStore.delete(cleanToken);
    return null;
  }
  if (Number(entry.userId) !== Number(userId || 0)) {
    return null;
  }
  return structuredClone(entry.snapshot);
}

export function clearOfficialSnapshotStoreForTests() {
  officialSnapshotStore.clear();
}

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function defaultSubcategoryFor(category) {
  const map = {
    top: 'shirt',
    bottom: 'slacks',
    outer: 'jacket',
    shoes: 'sneakers',
    accessory: 'bag',
    jewelry: 'necklace',
  };
  return map[category] || 'shirt';
}

function normalizeSnapshotPayload(raw, defaults = {}) {
  const category = ALLOWED_CATEGORIES.has(String(raw?.category || '').trim().toLowerCase())
    ? String(raw.category).trim().toLowerCase()
    : ALLOWED_CATEGORIES.has(defaults.category)
      ? defaults.category
      : 'top';
  const subcategory =
    String(raw?.subcategory || defaults.subcategory || defaultSubcategoryFor(category))
      .trim()
      .toLowerCase()
      .slice(0, 48) || defaultSubcategoryFor(category);
  const seasons = Array.isArray(raw?.seasons)
    ? raw.seasons.filter((s) => ALLOWED_SEASONS.has(s))
    : [];
  const resolvedSeasons = seasons.length > 0 ? seasons : ['봄', '가을'];
  const fabric = normalizeMaterial(raw?.material || raw?.fabric || defaults.fabric || 'Cotton');
  const colorName = String(raw?.color_name || defaults.colorName || '네이비').trim().slice(0, 32);
  const colorHex = normalizeHex(raw?.color_hex || defaults.colorHex, '#3B3D42');
  const materialComposition = String(raw?.material_composition || defaults.materialComposition || '')
    .trim()
    .slice(0, 140);
  const careTip = String(raw?.care_tip || defaults.careTip || '').trim().slice(0, 240);
  const officialName = String(
    raw?.official_name || raw?.name || defaults.officialName || ''
  )
    .trim()
    .slice(0, 120);
  const brand = String(raw?.brand || defaults.brand || '').trim().slice(0, 80);
  const productCode = String(raw?.product_code || defaults.productCode || '').trim().slice(0, 64);
  const barcode = normalizeBarcodeValue(raw?.barcode || defaults.barcode || '');
  const sizeChart = sanitizeOfficialSizeChart(raw?.size_chart || raw?.sizeChart || {});
  const detectedTagSize = normalizeSizeLabel(raw?.detected_size || defaults.detectedTagSize || '');
  const availableSizes = normalizeAvailableSizes(
    [
      ...(Array.isArray(raw?.available_sizes) ? raw.available_sizes : []),
      ...(detectedTagSize ? [detectedTagSize] : []),
    ],
    sizeChart
  );
  const finalSizes =
    availableSizes.length > 0 ? availableSizes : ['XS', 'S', 'M', 'L', 'XL', 'FREE'];

  const inferredCare = inferGarmentCareProfile({
    name: officialName,
    category,
    subcategory,
    fabric,
    material_composition: materialComposition,
    color_name: colorName,
    color_hex: colorHex,
    care_tip: careTip,
  });
  const careProfile = raw?.care_profile && typeof raw.care_profile === 'object'
    ? sanitizeGarmentCareProfile(
        {
          washMethod: raw.care_profile.wash_method ?? raw.care_profile.washMethod,
          waterTempC: raw.care_profile.water_temp_c ?? raw.care_profile.waterTempC,
          tumbleDry: raw.care_profile.tumble_dry ?? raw.care_profile.tumbleDry,
          bleach: raw.care_profile.bleach,
          iron: raw.care_profile.iron,
          colorBleedRisk: raw.care_profile.color_bleed_risk ?? raw.care_profile.colorBleedRisk,
          colorGroup: raw.care_profile.color_group ?? raw.care_profile.colorGroup,
          needsLaundryNet:
            raw.care_profile.needs_laundry_net ?? raw.care_profile.needsLaundryNet,
          source: 'official_web',
        },
        inferredCare
      )
    : { ...inferredCare, source: 'official_web' };

  const rawDetails = raw?.garment_details && typeof raw.garment_details === 'object'
    ? raw.garment_details
    : {};

  return {
    acquisition_type: normalizeAcquisitionType(defaults.acquisitionType || raw?.acquisition_type),
    official_locked: true,
    brand,
    official_name: officialName,
    product_code: productCode,
    barcode,
    category,
    subcategory,
    color_name: colorName,
    color_hex: colorHex,
    fabric,
    material_composition: materialComposition,
    fit: ALLOWED_FITS.has(raw?.fit) ? raw.fit : '',
    texture_feel: ALLOWED_TEXTURES.has(raw?.texture_feel) ? raw.texture_feel : 'soft',
    thickness: ALLOWED_THICKNESS.has(raw?.thickness) ? raw.thickness : 'medium',
    style_mood: ALLOWED_MOODS.has(raw?.style_mood) ? raw.style_mood : 'minimal',
    formality: ALLOWED_FORMALITIES.has(raw?.formality) ? raw.formality : 'smart',
    seasons: resolvedSeasons,
    min_temp: clampInt(raw?.min_temp, -15, 32, 8),
    max_temp: clampInt(raw?.max_temp, 0, 42, 22),
    water_resistant: Boolean(raw?.water_resistant),
    retail_price_krw: Math.max(0, Math.round(Number(raw?.retail_price_krw || raw?.price || 0))),
    purchase_store: String(raw?.purchase_store || defaults.purchaseStore || '').trim().slice(0, 80),
    care_tip: careTip,
    fit_summary: String(raw?.fit_summary || '').trim().slice(0, 220),
    official_source_url: String(raw?.official_source_url || defaults.officialSourceUrl || '')
      .trim()
      .slice(0, 500),
    garment_details: {
      ...(rawDetails.waist_type ? { waist_type: String(rawDetails.waist_type).trim().slice(0, 48) } : {}),
      ...(typeof rawDetails.belt_compatible === 'boolean'
        ? { belt_compatible: rawDetails.belt_compatible }
        : {}),
      ...(rawDetails.rise ? { rise: String(rawDetails.rise).trim().slice(0, 48) } : {}),
      ...(rawDetails.length_profile
        ? { length_profile: String(rawDetails.length_profile).trim().slice(0, 48) }
        : {}),
      ...(rawDetails.neckline ? { neckline: String(rawDetails.neckline).trim().slice(0, 48) } : {}),
      ...(rawDetails.sleeve_length
        ? { sleeve_length: String(rawDetails.sleeve_length).trim().slice(0, 48) }
        : {}),
      ...(rawDetails.closure_type
        ? { closure_type: String(rawDetails.closure_type).trim().slice(0, 48) }
        : {}),
      ...(rawDetails.back_detail
        ? { back_detail: String(rawDetails.back_detail).trim().slice(0, 120) }
        : {}),
      care_profile: careProfile,
    },
    available_sizes: finalSizes,
    detected_tag_size: detectedTagSize,
    size_chart: sizeChart,
    front_image_data: defaults.frontImageData || null,
    back_image_data: defaults.backImageData || null,
    cutout_source: defaults.cutoutSource || 'official_web',
    sources: Array.isArray(defaults.sources) ? defaults.sources.slice(0, 4) : [],
  };
}

/**
 * Classifies whether an external storefront fetch hit a login gate, anti-bot/CAPTCHA
 * challenge, or empty non-public response so the UI cleanly transitions to screenshot capture
 * (NEVER attempting to bypass authentication or CAPTCHA).
 */
export function detectBlockedStorefrontAccess({
  status = 200,
  requestedUrl = '',
  finalUrl = '',
  html = '',
}) {
  const lowerFinal = String(finalUrl || '').toLowerCase();
  const lowerReq = String(requestedUrl || '').toLowerCase();
  const lowerHtml = String(html || '').toLowerCase();

  if (status === 401) {
    return { blocked: true, reason: 'login_required' };
  }
  if (status === 403 || status === 429) {
    if (
      /captcha|turnstile|cf-challenge|cloudflare|bot|access denied|verify you are human|perimeterx|akamai/.test(
        lowerHtml
      )
    ) {
      return { blocked: true, reason: 'bot_protected' };
    }
    return { blocked: true, reason: 'access_restricted' };
  }
  if (status >= 400) {
    return { blocked: true, reason: status === 404 ? 'not_found' : 'access_restricted' };
  }

  const redirectedToLogin =
    lowerFinal &&
    lowerFinal !== lowerReq &&
    /(\/login|\/signin|\/sign-in|\/auth\/|\/member\/login|nid\.naver\.com|accounts\.kakao\.com|accounts\.google\.com|\/account\/login)/.test(
      lowerFinal
    );
  if (redirectedToLogin) {
    return { blocked: true, reason: 'login_required' };
  }

  if (
    /<title[^>]*>[^<]*(just a moment|attention required|access denied|robot check|verify|captcha|로그인|회원 전용)/i.test(
      html
    ) ||
    /cf-browser-verification|challenges\.cloudflare\.com\/turnstile|g-recaptcha|h-captcha|verify you are human|are you a robot/.test(
      lowerHtml
    )
  ) {
    const isLoginTitle = /로그인|회원 전용|sign in|log in/i.test(html.slice(0, 4000));
    return {
      blocked: true,
      reason: isLoginTitle ? 'login_required' : 'bot_protected',
    };
  }

  const hasLoginFormWithoutProduct =
    /<input[^>]+type=["']password["']/i.test(html) &&
    !/application\/ld\+json/i.test(html) &&
    !/og:image/i.test(html);
  if (hasLoginFormWithoutProduct) {
    return { blocked: true, reason: 'login_required' };
  }

  return { blocked: false, reason: null };
}

/**
 * SSRF-hardened storefront HTML fetch returning status + redirect URL + body
 * so blocked/login pages can be accurately distinguished from network errors.
 */
async function fetchStorefrontPageSafe(rawUrl, maxRedirects = 3) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const safeUrl = await validateSafePublicHttpsUrl(currentUrl);
    if (!safeUrl) {
      return { ok: false, invalidUrl: true, status: 0, finalUrl: currentUrl, html: '' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ONLINE_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(safeUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AinventoryBot/1.0)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        clearTimeout(timer);
        if (!loc || hop === maxRedirects) {
          return { ok: false, status: res.status, finalUrl: safeUrl, html: '' };
        }
        const resolvedNext = new URL(loc, safeUrl).toString();
        const blockRedirectCheck = detectBlockedStorefrontAccess({
          status: 200,
          requestedUrl: rawUrl,
          finalUrl: resolvedNext,
          html: '',
        });
        if (blockRedirectCheck.blocked) {
          return {
            ok: true,
            status: res.status,
            finalUrl: resolvedNext,
            html: '',
            redirectBlocked: blockRedirectCheck,
          };
        }
        currentUrl = resolvedNext;
        continue;
      }

      const reader = res.body?.getReader();
      let html = '';
      if (reader) {
        const chunks = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_ONLINE_HTML_BYTES) {
            chunks.push(Buffer.from(value.subarray(0, Math.max(0, value.byteLength - (total - MAX_ONLINE_HTML_BYTES)))));
            reader.cancel().catch(() => {});
            break;
          }
          chunks.push(Buffer.from(value));
        }
        html = Buffer.concat(chunks).toString('utf8');
      }
      clearTimeout(timer);
      return {
        ok: true,
        status: res.status,
        finalUrl: safeUrl,
        contentType: String(res.headers.get('content-type') || '').toLowerCase(),
        html,
      };
    } catch {
      clearTimeout(timer);
      return { ok: false, status: 0, finalUrl: safeUrl, html: '' };
    }
  }
  return { ok: false, status: 0, finalUrl: currentUrl, html: '' };
}

/**
 * Extracts JSON-LD Product data, OpenGraph tags, gallery images (front + back candidates),
 * and clean readable text snippet from an HTML product page.
 */
export function extractStructuredProductFromHtml(html, baseUrl) {
  const rawHtml = String(html || '');
  const jsonLdProducts = [];
  const ldMatches = rawHtml.matchAll(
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
          jsonLdProducts.push(node);
        }
      }
    } catch {
      // ignore malformed JSON-LD
    }
  }

  const readMeta = (pattern) => {
    const m = rawHtml.match(pattern);
    return m?.[1] ? m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim() : '';
  };

  const titleTag = readMeta(/<title[^>]*>([\s\S]*?)<\/title>/i).slice(0, 180);
  const ogTitle =
    readMeta(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    readMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  const ogDesc =
    readMeta(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
    readMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i) ||
    readMeta(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  const ogSiteName =
    readMeta(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i) ||
    readMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:site_name["']/i);

  const imageCandidates = [...extractProductImageUrlsFromHtml(rawHtml, baseUrl)];
  const imgMatches = rawHtml.matchAll(/<img[^>]+(?:src|data-src|data-original)=["']([^"']+)["'][^>]*>/gi);
  for (const match of imgMatches) {
    if (imageCandidates.length >= 12) break;
    const rawSrc = String(match[1] || '').trim().replace(/&amp;/g, '&');
    if (!rawSrc || rawSrc.startsWith('data:') || /sprite|icon|logo|banner|badge|svg$/i.test(rawSrc)) {
      continue;
    }
    try {
      const resolved = new URL(rawSrc, baseUrl).toString();
      if (resolved.startsWith('https://') && !imageCandidates.includes(resolved)) {
        imageCandidates.push(resolved);
      }
    } catch {
      // ignore
    }
  }

  const plainText = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 9000);

  return {
    title: ogTitle || titleTag,
    description: ogDesc,
    siteName: ogSiteName,
    jsonLd: jsonLdProducts[0] || null,
    imageCandidates: imageCandidates.slice(0, 10),
    plainText,
  };
}

/**
 * Downloads up to 4 candidate official image URLs and selects the cleanest FRONT and BACK
 * garment images (falling back gracefully when only front is available).
 */
async function resolveFrontAndBackOfficialImages(ai, candidateUrls = [], expectedColorName = '') {
  const uniqueUrls = [...new Set(candidateUrls.filter((u) => typeof u === 'string' && u.startsWith('https://')))].slice(0, 6);
  const fetched = [];
  for (const url of uniqueUrls) {
    if (fetched.length >= 4) break;
    const img = await fetchVerifiedImageAsDataUrl(url);
    if (img?.dataUrl) {
      fetched.push({ url, ...img });
    }
  }
  if (fetched.length === 0) {
    return { frontImageData: null, backImageData: null };
  }
  if (fetched.length === 1 || !ai) {
    return { frontImageData: fetched[0].dataUrl, backImageData: null };
  }

  const cleanExpectedColor = String(expectedColorName || '').trim();
  try {
    const parts = [
      {
        text: [
          `You are given ${fetched.length} official e-commerce product images indexed 0 to ${fetched.length - 1}.`,
          cleanExpectedColor
            ? `STRICT COLORWAY LOCK: The target garment color is "${cleanExpectedColor}". Prioritize images showing THIS EXACT "${cleanExpectedColor}" colorway and avoid selecting opposite colorways (e.g. do NOT pick a white garment image when the target color is black).`
            : '',
          'Identify which single index is the best clean FRONT view of the garment (`front_index`) and which index (if any) is the best clean BACK view of the garment (`back_index`, or -1 if none of the images show the back).',
          'Prefer isolated packshot/ghost-mannequin or clean studio full-garment shots over cropped close-ups or size charts.',
          'Return ONLY valid JSON: { "front_index": 0, "back_index": -1 }',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ];
    for (const item of fetched) {
      const decoded = decodeValidatedDataUrl(item.dataUrl, MAX_TAG_IMAGE_BYTES);
      if (decoded) {
        parts.push({ inlineData: { mimeType: decoded.mimeType, data: decoded.base64Data } });
      }
    }
    const resp = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
    });
    recordGeminiUsage({ feature: 'official_image_pick', model: 'gemini-4-hydrogen', response: resp });
    const parsed = parseJsonLoose(resp.text);
    const frontIdx =
      Number.isInteger(parsed?.front_index) && parsed.front_index >= 0 && parsed.front_index < fetched.length
        ? parsed.front_index
        : 0;
    const backIdx =
      Number.isInteger(parsed?.back_index) &&
      parsed.back_index >= 0 &&
      parsed.back_index < fetched.length &&
      parsed.back_index !== frontIdx
        ? parsed.back_index
        : -1;
    return {
      frontImageData: fetched[frontIdx]?.dataUrl || fetched[0].dataUrl,
      backImageData: backIdx >= 0 ? fetched[backIdx]?.dataUrl || null : null,
    };
  } catch {
    return {
      frontImageData: fetched[0].dataUrl,
      backImageData: fetched.length > 1 ? fetched[1].dataUrl : null,
    };
  }
}

function buildOfficialSpecJsonInstruction(lang = 'ko') {
  return [
    'Return ONLY a valid JSON object (no markdown outside JSON) with this exact structure:',
    '{',
    '  "found": true or false,',
    '  "confidence": "high" | "medium" | "low",',
    '  "brand": "Official brand name",',
    '  "official_name": "Official retail product title",',
    '  "product_code": "Official style/article/SKU code if present",',
    '  "barcode": "EAN/UPC/GTIN digits if present",',
    '  "category": "One of: top, bottom, outer, shoes, accessory, jewelry",',
    '  "subcategory": "Specific lowercase subcategory e.g. shirt, knit, tee, hoodie, slacks, jeans, coat, blazer, jacket, sneakers, loafer, bag, cap, necklace",',
    '  "color_name": "Official color name (Korean if lang=ko)",',
    '  "color_hex": "#RRGGBB hex matching the official garment color",',
    '  "material": "One of: Corduroy, Cotton, Denim, Wool, Cashmere, Knit, Linen, Nylon, Leather, Suede, Silk, Fleece, Polyester, Fabric",',
    '  "material_composition": "Exact fiber breakdown e.g. 면 100% or 울 80%, 나일론 20%",',
    '  "fit": "One of: wide, relaxed, straight, regular, slim, oversized, cropped",',
    '  "texture_feel": "One of: soft, structured, crisp, plush, silky, airy",',
    '  "thickness": "One of: thin, medium, thick",',
    '  "style_mood": "One of: minimal, casual, smart, formal, street, sporty",',
    '  "formality": "One of: casual, smart, formal, sporty",',
    '  "seasons": ["봄", "가을"],',
    '  "min_temp": 8,',
    '  "max_temp": 22,',
    '  "water_resistant": false,',
    '  "retail_price_krw": 0,',
    '  "purchase_store": "Official brand store or shopping mall name",',
    '  "care_tip": "Official washing and care instructions",',
    '  "care_profile": {',
    '    "wash_method": "dry_clean_only | hand_wash | wool_delicate | machine_normal | spot_clean",',
    '    "water_temp_c": 30,',
    '    "tumble_dry": "allowed | low_heat | no_tumble_flat | no_tumble_hang",',
    '    "bleach": "allowed | oxygen_only | no_bleach",',
    '    "iron": "allowed | low_cloth | no_iron",',
    '    "color_bleed_risk": "high | medium | low",',
    '    "color_group": "white_light | dark_vivid | denim_indigo",',
    '    "needs_laundry_net": false',
    '  },',
    '  "fit_summary": "Brief official fit/drape summary",',
    '  "available_sizes": ["S", "M", "L", "XL"],',
    '  "detected_size": "Size printed on tag or selected in page/screenshot if visible, else empty",',
    '  "size_chart": {',
    '    "M": { "total_length": 72, "shoulder": 46, "chest": 55, "sleeve": 62 }',
    '  },',
    '  "product_page_url": "Best official HTTPS product URL",',
    '  "candidate_front_image_urls": ["https://..."],',
    '  "candidate_back_image_urls": ["https://..."]',
    '}',
    'For size_chart keys use canonical metric keys in cm: total_length, shoulder, chest, sleeve, waist, hip, rise, thigh, hem, inseam, foot_length, heel_height, width, height, depth, strap_length.',
    'Only include real official measurements actually found in the source — leave size_chart as {} if no measurement chart exists (NEVER fabricate measurements).',
    `Respond in ${lang === 'en' ? 'English' : 'Korean'} for descriptive strings.`,
  ].join('\n');
}

/**
 * 1) Offline New Acquisition: Tag / Barcode Photo OCR + Official Web Lookup + Front/Back + Size Chart
 */
export async function inspectGarmentTagAndLookup({
  userId,
  tagImages = [],
  detectedBarcode = '',
  manualQuery = '',
  lang = 'ko',
}) {
  const ai = getServerGeminiClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY가 설정되지 않아 공식 상품 조회를 실행할 수 없습니다.');
    err.status = 503;
    throw err;
  }

  const validTagParts = (Array.isArray(tagImages) ? tagImages : [])
    .slice(0, 3)
    .map((img) => decodeValidatedDataUrl(img, MAX_TAG_IMAGE_BYTES))
    .filter(Boolean);
  const cleanBarcode = normalizeBarcodeValue(detectedBarcode);
  const cleanManualQuery = String(manualQuery || '').trim().slice(0, 160);

  if (validTagParts.length === 0 && !cleanBarcode && !cleanManualQuery) {
    throw Object.assign(new Error('상품 택·바코드 사진이나 품번을 입력해 주세요.'), {
      status: 400,
      clientSafe: true,
    });
  }

  // Step 1: Precision OCR on tag/barcode photo(s)
  let tagInfo = {
    brand: '',
    product_code: '',
    barcode: cleanBarcode,
    color_name: '',
    detected_size: '',
    official_name_hint: '',
    retail_price_krw: 0,
    material_composition: '',
    care_tip: '',
    web_search_query: cleanManualQuery,
  };

  if (validTagParts.length > 0) {
    const ocrParts = [
      {
        text: [
          'You are an expert retail apparel hang-tag & barcode OCR scanner.',
          'Read EVERY printed identifier from the attached clothing price tag / barcode / neck tag / care label photo(s):',
          cleanBarcode ? `- Pre-decoded optical barcode digits from client scanner: ${cleanBarcode}` : '',
          cleanManualQuery ? `- User hint: ${cleanManualQuery}` : '',
          'Return ONLY valid JSON:',
          '{',
          '  "brand": "Brand name printed on tag",',
          '  "product_code": "Exact style/article/model/SKU code (품번/스타일코드)",',
          '  "barcode": "Full numeric EAN/UPC/JAN barcode printed below bars",',
          '  "color_name": "Color name or color code printed on tag",',
          '  "detected_size": "Size printed on tag (e.g. M, L, 100, 30, 270)",',
          '  "official_name_hint": "Product name printed on tag if any",',
          '  "retail_price_krw": 0,',
          '  "material_composition": "Fiber composition if printed",',
          '  "care_tip": "Washing instruction if printed",',
          '  "web_search_query": "Best concise search query combining brand + exact product_code + color_name + product hint"',
          '}',
        ]
          .filter(Boolean)
          .join('\n'),
      },
      ...validTagParts.map((part) => ({
        inlineData: { mimeType: part.mimeType, data: part.base64Data },
      })),
    ];

    const ocrResp = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts: ocrParts },
      config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
    });
    recordGeminiUsage({ feature: 'official_tag_ocr', model: 'gemini-4-hydrogen', response: ocrResp });
    const parsedTag = parseJsonLoose(ocrResp.text) || {};
    tagInfo = {
      brand: String(parsedTag.brand || '').trim().slice(0, 80),
      product_code: String(parsedTag.product_code || '').trim().slice(0, 64),
      barcode: cleanBarcode || normalizeBarcodeValue(parsedTag.barcode),
      color_name: String(parsedTag.color_name || '').trim().slice(0, 48),
      detected_size: normalizeSizeLabel(parsedTag.detected_size),
      official_name_hint: String(parsedTag.official_name_hint || '').trim().slice(0, 120),
      retail_price_krw: Math.max(0, Math.round(Number(parsedTag.retail_price_krw) || 0)),
      material_composition: String(parsedTag.material_composition || '').trim().slice(0, 140),
      care_tip: String(parsedTag.care_tip || '').trim().slice(0, 220),
      web_search_query:
        cleanManualQuery ||
        String(parsedTag.web_search_query || '').trim().slice(0, 160) ||
        [parsedTag.brand, parsedTag.product_code, parsedTag.color_name, parsedTag.barcode, parsedTag.official_name_hint]
          .filter(Boolean)
          .join(' ')
          .trim()
          .slice(0, 160),
    };
  }

  const baseSearchSeed =
    cleanManualQuery ||
    tagInfo.web_search_query ||
    [tagInfo.brand, tagInfo.product_code, tagInfo.color_name, tagInfo.barcode, tagInfo.official_name_hint]
      .filter(Boolean)
      .join(' ')
      .trim();
  const searchSeed = ensureColorInSearchSeed(baseSearchSeed, tagInfo.color_name);

  if (!searchSeed || searchSeed.length < 3) {
    return {
      found: false,
      tag_info: tagInfo,
      reason:
        lang === 'en'
          ? 'Could not read a clear brand, SKU, or barcode from the tag photo. Try a closer photo.'
          : '택 사진에서 브랜드나 품번·바코드를 선명하게 읽지 못했어요. 가까이 다시 촬영해 주세요.',
    };
  }

  // Step 2: Official retail web lookup via Gemini Google Search Grounding
  const searchPrompt = [
    'Find the EXACT official retail product page, front & back official product images, available sizes, official size measurement chart (cm), color, material composition, and care instructions using Google Search:',
    `- Search query: ${searchSeed}`,
    tagInfo.brand ? `- Brand: ${tagInfo.brand}` : '',
    tagInfo.product_code ? `- Style / Article Code: ${tagInfo.product_code}` : '',
    tagInfo.barcode ? `- Barcode / EAN / UPC: ${tagInfo.barcode}` : '',
    tagInfo.color_name
      ? `- Required Colorway: ${tagInfo.color_name} (STRICT COLORWAY MATCH — select the listing and official images matching THIS exact color; NEVER substitute a different colorway such as White when the item is Black)`
      : '',
    tagInfo.detected_size ? `- Tag size: ${tagInfo.detected_size}` : '',
    tagInfo.official_name_hint ? `- Tag product title: ${tagInfo.official_name_hint}` : '',
    '',
    'Search official brand stores or verified major retailers (Uniqlo, Zara, COS, Musinsa, 29CM, SSENSE, Farfetch, Ralph Lauren, Nike, Lemaire, etc.).',
    buildOfficialSpecJsonInstruction(lang),
  ]
    .filter(Boolean)
    .join('\n');

  const searchResp = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: searchPrompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      tools: [{ googleSearch: {} }],
    },
  });
  recordGeminiUsage({ feature: 'official_tag_search', model: 'gemini-4-hydrogen', response: searchResp });

  const groundingChunks = searchResp.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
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

  const parsed = parseJsonLoose(searchResp.text);
  if (!parsed || !parsed.found || parsed.confidence === 'low') {
    return {
      found: false,
      tag_info: tagInfo,
      sources: sources.slice(0, 4),
      reason:
        lang === 'en'
          ? 'No verified official product matched this tag. Try typing the style code or switch to Owned Item registration.'
          : '인터넷에서 일치하는 공식 상품 정보를 찾지 못했어요. 품번을 직접 입력하거나 기존 보유 의류 등록으로 전환해 주세요.',
    };
  }

  // Step 3: Collect candidate official front + back images safely
  const primaryUrl =
    typeof parsed.product_page_url === 'string' && parsed.product_page_url.startsWith('https://')
      ? parsed.product_page_url
      : sources[0]?.uri || '';

  const candidateImageUrls = [
    ...(Array.isArray(parsed.candidate_front_image_urls) ? parsed.candidate_front_image_urls : []),
    ...(Array.isArray(parsed.candidate_back_image_urls) ? parsed.candidate_back_image_urls : []),
  ];

  if (candidateImageUrls.length < 2 && primaryUrl) {
    const pageFetch = await fetchStorefrontPageSafe(primaryUrl, 2);
    if (pageFetch.ok && pageFetch.html) {
      const extracted = extractStructuredProductFromHtml(pageFetch.html, pageFetch.finalUrl);
      candidateImageUrls.push(...extracted.imageCandidates);
    }
  }

  const { frontImageData, backImageData } = await resolveFrontAndBackOfficialImages(
    ai,
    candidateImageUrls,
    tagInfo.color_name || parsed.color_name || ''
  );

  const snapshot = normalizeSnapshotPayload(parsed, {
    acquisitionType: 'new_offline_tag',
    brand: tagInfo.brand,
    productCode: tagInfo.product_code,
    barcode: tagInfo.barcode,
    colorName: tagInfo.color_name,
    detectedTagSize: tagInfo.detected_size,
    materialComposition: tagInfo.material_composition,
    careTip: tagInfo.care_tip,
    officialSourceUrl: primaryUrl,
    frontImageData,
    backImageData,
    cutoutSource: frontImageData ? 'official_web' : 'local',
    sources,
  });

  if (!snapshot.retail_price_krw && tagInfo.retail_price_krw > 0) {
    snapshot.retail_price_krw = tagInfo.retail_price_krw;
  }

  const officialLookupToken = issueOfficialSnapshotToken(userId, snapshot);

  return {
    found: true,
    confidence: parsed.confidence === 'high' ? 'high' : 'medium',
    tag_info: tagInfo,
    official_lookup_token: officialLookupToken,
    snapshot,
  };
}

/**
 * 2) Online New Acquisition (Path A): Direct Storefront URL Parsing with Login/Bot Wall Detection
 */
export async function ingestOnlineProductUrl({ userId, url = '', lang = 'ko' }) {
  const ai = getServerGeminiClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY가 설정되지 않아 링크 분석을 실행할 수 없습니다.');
    err.status = 503;
    throw err;
  }

  const rawUrl = String(url || '').trim();
  const safeUrl = await validateSafePublicHttpsUrl(rawUrl);
  if (!safeUrl) {
    throw Object.assign(
      new Error(
        lang === 'en'
          ? 'Please enter a valid public https:// shopping product URL.'
          : '올바른 공개 https:// 쇼핑몰 상품 링크를 입력해 주세요.'
      ),
      { status: 400, clientSafe: true }
    );
  }

  const fetched = await fetchStorefrontPageSafe(safeUrl, 3);
  if (fetched.redirectBlocked?.blocked) {
    return {
      status: 'requires_capture',
      blocked_reason: fetched.redirectBlocked.reason,
      source_url: safeUrl,
      message:
        lang === 'en'
          ? 'This store requires login. Upload screenshots of the product page to import its official details.'
          : '로그인이 필요한 쇼핑몰이에요. 상품 화면을 캡처해 올려주시면 정보를 자동으로 정리해 드릴게요.',
    };
  }

  const blockCheck = detectBlockedStorefrontAccess({
    status: fetched.status,
    requestedUrl: safeUrl,
    finalUrl: fetched.finalUrl,
    html: fetched.html,
  });

  if (!fetched.ok || blockCheck.blocked) {
    const reason = blockCheck.reason || 'access_restricted';
    const koMessage =
      reason === 'login_required'
        ? '로그인이 필요한 쇼핑몰이에요. 상품 화면을 캡처해 올려주시면 정보를 자동으로 정리해 드릴게요.'
        : reason === 'bot_protected'
          ? '보안 확인으로 자동 접근이 제한된 사이트예요. 상품 화면을 캡처해 올려주시면 바로 정리해 드릴게요.'
          : '사이트에서 자동 조회를 허용하지 않아요. 상품 화면을 캡처해 올려주시면 정보를 자동으로 정리해 드릴게요.';
    const enMessage =
      reason === 'login_required'
        ? 'This store requires login. Upload screenshots of the product page to import official details.'
        : 'This storefront restricts automated access. Upload product screenshots to extract official details.';
    return {
      status: 'requires_capture',
      blocked_reason: reason,
      source_url: safeUrl,
      message: lang === 'en' ? enMessage : koMessage,
    };
  }

  const extracted = extractStructuredProductFromHtml(fetched.html, fetched.finalUrl);
  const hostName = new URL(fetched.finalUrl).hostname.replace(/^www\./, '');
  const hasUsefulHtml =
    Boolean(extracted.jsonLd) ||
    Boolean(extracted.title && extracted.title.length >= 4) ||
    extracted.plainText.length >= 250;

  if (!hasUsefulHtml) {
    return {
      status: 'requires_capture',
      blocked_reason: 'spa_empty',
      source_url: fetched.finalUrl,
      message:
        lang === 'en'
          ? 'Could not read product text from this dynamic page. Please upload screenshots of the product page.'
          : '동적 화면이라 페이지 본문을 바로 읽지 못했어요. 상품 화면을 캡처해 올려주시면 자동으로 정리해 드릴게요.',
    };
  }

  const extractionPrompt = [
    'Extract the official apparel product specifications from this verified e-commerce product page:',
    `- Product URL: ${fetched.finalUrl}`,
    `- Store domain: ${hostName}`,
    extracted.siteName ? `- Site name: ${extracted.siteName}` : '',
    extracted.title ? `- Page title: ${extracted.title}` : '',
    extracted.description ? `- Meta description: ${extracted.description}` : '',
    extracted.jsonLd
      ? `- JSON-LD Product schema: ${JSON.stringify(extracted.jsonLd).slice(0, 3500)}`
      : '',
    `- Candidate image URLs found on page: ${JSON.stringify(extracted.imageCandidates)}`,
    `- Visible page text excerpt:\n${extracted.plainText}`,
    '',
    'If the page text is missing size measurements or care details, you may verify them from public official listings for the exact same product.',
    buildOfficialSpecJsonInstruction(lang),
  ]
    .filter(Boolean)
    .join('\n');

  const resp = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: extractionPrompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      tools: [{ googleSearch: {} }],
    },
  });
  recordGeminiUsage({ feature: 'official_url_extract', model: 'gemini-4-hydrogen', response: resp });

  const parsed = parseJsonLoose(resp.text);
  if (!parsed || !parsed.found || !parsed.official_name) {
    return {
      status: 'requires_capture',
      blocked_reason: 'parse_incomplete',
      source_url: fetched.finalUrl,
      message:
        lang === 'en'
          ? 'Could not extract complete product details from the link. Upload screenshots of the product page instead.'
          : '링크에서 상품 상세 정보를 충분히 읽지 못했어요. 상품 화면을 캡처해 올려주시면 자동으로 정리해 드릴게요.',
    };
  }

  const imagePool = [
    ...(Array.isArray(parsed.candidate_front_image_urls) ? parsed.candidate_front_image_urls : []),
    ...(Array.isArray(parsed.candidate_back_image_urls) ? parsed.candidate_back_image_urls : []),
    ...extracted.imageCandidates,
  ];
  const { frontImageData, backImageData } = await resolveFrontAndBackOfficialImages(
    ai,
    imagePool,
    parsed.color_name || ''
  );

  const snapshot = normalizeSnapshotPayload(parsed, {
    acquisitionType: 'new_online_url',
    purchaseStore: extracted.siteName || hostName,
    officialSourceUrl: fetched.finalUrl,
    frontImageData,
    backImageData,
    cutoutSource: frontImageData ? 'official_web' : 'local',
    sources: [{ uri: fetched.finalUrl, title: extracted.siteName || hostName }],
  });

  const officialLookupToken = issueOfficialSnapshotToken(userId, snapshot);

  return {
    status: 'ready',
    found: true,
    official_lookup_token: officialLookupToken,
    snapshot,
  };
}

/**
 * 3) Online New Acquisition (Path B): Multi-Screenshot Store Page Extraction + Studio Packshot Crop
 */
export async function ingestOnlineScreenshots({
  userId,
  screenshots = [],
  sourceUrl = '',
  lang = 'ko',
}) {
  const ai = getServerGeminiClient();
  if (!ai) {
    const err = new Error('GEMINI_API_KEY가 설정되지 않아 캡처 분석을 실행할 수 없습니다.');
    err.status = 503;
    throw err;
  }

  const rawList = Array.isArray(screenshots) ? screenshots.slice(0, 4) : [];
  const validParts = [];
  const validRawUrls = [];
  for (const dataUrl of rawList) {
    const decoded = decodeValidatedDataUrl(dataUrl, MAX_SCREENSHOT_BYTES);
    if (decoded) {
      validParts.push(decoded);
      validRawUrls.push(dataUrl);
    }
  }

  if (validParts.length === 0) {
    throw Object.assign(
      new Error('유효한 쇼핑몰 캡처 이미지(JPEG/PNG/WebP, 5MB 이하)를 1장 이상 올려주세요.'),
      { status: 400, clientSafe: true }
    );
  }

  const safeSourceUrl = sourceUrl ? (await validateSafePublicHttpsUrl(sourceUrl)) || '' : '';

  const promptParts = [
    {
      text: [
        `You are analyzing ${validParts.length} mobile/desktop e-commerce shopping page screenshot(s) indexed 0 to ${validParts.length - 1}.`,
        safeSourceUrl ? `- Source product link provided by user: ${safeSourceUrl}` : '',
        'CRITICAL INSTRUCTIONS:',
        '1. COMPLETELY IGNORE phone status bars, browser address bars, cart/buy buttons, navigation bars, promotional banners, and user review widgets.',
        '2. Extract the EXACT official brand, product title, product/SKU code, color name & hex, retail price (KRW), fiber composition, washing/care instructions, available size options, and EVERY numeric measurement (cm) from any size table shown in the screenshots.',
        '3. Also include `"front_screenshot_index"` (integer 0..N-1 showing the clearest FRONT product photo) and `"back_screenshot_index"` (integer 0..N-1 showing the clearest BACK product photo, or -1 if no back view appears).',
        buildOfficialSpecJsonInstruction(lang),
      ]
        .filter(Boolean)
        .join('\n'),
    },
    ...validParts.map((part) => ({
      inlineData: { mimeType: part.mimeType, data: part.base64Data },
    })),
  ];

  const resp = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: { parts: promptParts },
    config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
  });
  recordGeminiUsage({ feature: 'official_screenshot_extract', model: 'gemini-4-hydrogen', response: resp });

  const parsed = parseJsonLoose(resp.text);
  if (!parsed || (!parsed.official_name && !parsed.brand && !parsed.category)) {
    return {
      found: false,
      reason:
        lang === 'en'
          ? 'Could not recognize garment information from the screenshots. Include the main product photo and title.'
          : '캡처 화면에서 의류 상품 정보를 충분히 읽지 못했어요. 상품 사진과 상품명이 잘 보이는 화면을 올려주세요.',
    };
  }

  const frontIdx =
    Number.isInteger(parsed.front_screenshot_index) &&
    parsed.front_screenshot_index >= 0 &&
    parsed.front_screenshot_index < validRawUrls.length
      ? parsed.front_screenshot_index
      : 0;
  const backIdx =
    Number.isInteger(parsed.back_screenshot_index) &&
    parsed.back_screenshot_index >= 0 &&
    parsed.back_screenshot_index < validRawUrls.length &&
    parsed.back_screenshot_index !== frontIdx
      ? parsed.back_screenshot_index
      : -1;

  // Cleanly isolate garment packshot from phone/browser screenshot chrome via studio cutout model
  let frontImageData = validRawUrls[frontIdx];
  let backImageData = backIdx >= 0 ? validRawUrls[backIdx] : null;
  let cutoutSource = 'capture_crop';

  try {
    const frontStudio = await generateStudioCutoutImage({
      imageData: validRawUrls[frontIdx],
      category: parsed.category || 'garment',
      side: 'front',
      colorName: parsed.color_name || '',
      material: parsed.material || '',
    });
    if (frontStudio?.studioImageDataUrl) {
      frontImageData = frontStudio.studioImageDataUrl;
      cutoutSource = 'ai_studio';
    }
  } catch {
    // Graceful fallback: retain clean screenshot image if studio extraction is unavailable
  }

  if (backIdx >= 0) {
    try {
      const backStudio = await generateStudioCutoutImage({
        imageData: validRawUrls[backIdx],
        category: parsed.category || 'garment',
        side: 'back',
        colorName: parsed.color_name || '',
        material: parsed.material || '',
      });
      if (backStudio?.studioImageDataUrl) {
        backImageData = backStudio.studioImageDataUrl;
      }
    } catch {
      // Keep original back screenshot fallback
    }
  }

  const snapshot = normalizeSnapshotPayload(parsed, {
    acquisitionType: 'new_online_capture',
    officialSourceUrl: safeSourceUrl,
    frontImageData,
    backImageData,
    cutoutSource,
    sources: safeSourceUrl ? [{ uri: safeSourceUrl, title: parsed.purchase_store || new URL(safeSourceUrl).hostname }] : [],
  });

  const officialLookupToken = issueOfficialSnapshotToken(userId, snapshot);

  return {
    found: true,
    official_lookup_token: officialLookupToken,
    snapshot,
  };
}

/**
 * Resolves final immutable DB insert payload from a server-issued official snapshot token
 * and user-selected size. Ignores any client attempts to alter official fields.
 */
export function buildAuthoritativeOfficialGarmentData(snapshot, selectedSizeRaw) {
  const selectedSize = normalizeSizeLabel(selectedSizeRaw);
  if (!selectedSize) {
    const err = new Error('사이즈를 선택해 주세요.');
    err.status = 400;
    throw err;
  }

  const available = Array.isArray(snapshot.available_sizes) ? snapshot.available_sizes : [];
  if (available.length > 0) {
    const match = available.find((s) => s.toUpperCase() === selectedSize.toUpperCase());
    if (!match) {
      const err = new Error('공식 제공 사이즈 목록에서 사이즈를 선택해 주세요.');
      err.status = 400;
      throw err;
    }
  }

  const sizeMetrics = extractSizeMeasurements(snapshot.size_chart || {}, selectedSize);
  const officialMeasurements = {
    unit: 'cm',
    selected_size: selectedSize,
    metrics: sizeMetrics,
    size_chart: snapshot.size_chart || {},
  };

  return {
    acquisition_type: normalizeAcquisitionType(snapshot.acquisition_type),
    official_locked: 1,
    barcode: normalizeBarcodeValue(snapshot.barcode),
    official_measurements_json: JSON.stringify(officialMeasurements),
    name: snapshot.official_name || `${snapshot.brand} ${snapshot.subcategory}`.trim() || '공식 등록 아이템',
    brand: snapshot.brand || '',
    product_code: snapshot.product_code || '',
    category: snapshot.category || 'top',
    subcategory: snapshot.subcategory || defaultSubcategoryFor(snapshot.category || 'top'),
    color_name: snapshot.color_name || '네이비',
    color_hex: snapshot.color_hex || '#3B3D42',
    fabric: snapshot.fabric || 'Cotton',
    material_composition: snapshot.material_composition || '',
    fit: snapshot.fit || '',
    texture_feel: snapshot.texture_feel || 'soft',
    thickness: snapshot.thickness || 'medium',
    style_mood: snapshot.style_mood || 'minimal',
    formality: snapshot.formality || 'smart',
    seasons: Array.isArray(snapshot.seasons) && snapshot.seasons.length > 0 ? snapshot.seasons : ['봄', '가을'],
    min_temp: Number.isFinite(Number(snapshot.min_temp)) ? Number(snapshot.min_temp) : 8,
    max_temp: Number.isFinite(Number(snapshot.max_temp)) ? Number(snapshot.max_temp) : 22,
    water_resistant: Boolean(snapshot.water_resistant),
    size: selectedSize,
    price: Math.max(0, Number(snapshot.retail_price_krw || 0)),
    purchase_store: snapshot.purchase_store || '',
    care_tip: snapshot.care_tip || '',
    garment_details: snapshot.garment_details || {},
    official_source_url: snapshot.official_source_url || '',
    front_image_data: snapshot.front_image_data || null,
    back_image_data: snapshot.back_image_data || null,
    cutout_source: snapshot.cutout_source || 'official_web',
  };
}
