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
import {
  areColorFamiliesCompatible,
  classifyColorFamily,
  detectColorFamilyInText,
  ensureColorInSearchSeed,
} from '../src/shared/garmentColorSearch.js';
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
const ALLOWED_WASH_METHODS = new Set([
  'dry_clean_only',
  'hand_wash',
  'wool_delicate',
  'machine_normal',
  'spot_clean',
]);
const ALLOWED_TUMBLE_DRY = new Set([
  'allowed',
  'low_heat',
  'no_tumble_flat',
  'no_tumble_hang',
]);
const ALLOWED_BLEACH = new Set(['allowed', 'oxygen_only', 'no_bleach']);
const ALLOWED_IRON = new Set(['allowed', 'low_cloth', 'no_iron']);
const ALLOWED_COLOR_BLEED = new Set(['high', 'medium', 'low']);
const ALLOWED_COLOR_GROUPS = new Set(['white_light', 'dark_vivid', 'denim_indigo']);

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

/**
 * @param {any} val
 * @param {number} min
 * @param {number} max
 * @returns {number | null}
 */
function parseOptionalClampedInt(val, min, max) {
  if (val === null || val === undefined || typeof val === 'boolean' || Array.isArray(val)) {
    return null;
  }
  if (typeof val === 'string' && !val.trim()) return null;
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

/**
 * @param {any} rawCare
 * @returns {Record<string, any> | null}
 */
function extractOfficialCareProfile(rawCare) {
  if (!rawCare || typeof rawCare !== 'object' || Array.isArray(rawCare)) return null;
  const washMethod = String(rawCare.wash_method ?? rawCare.washMethod ?? '').trim();
  const rawTemp = rawCare.water_temp_c ?? rawCare.waterTempC;
  const hasValidTemp =
    rawTemp !== null &&
    rawTemp !== undefined &&
    rawTemp !== '' &&
    typeof rawTemp !== 'boolean' &&
    !Array.isArray(rawTemp) &&
    [0, 30, 40, 60].includes(Number(rawTemp));
  const tumbleDry = String(rawCare.tumble_dry ?? rawCare.tumbleDry ?? '').trim();
  const bleach = String(rawCare.bleach ?? '').trim();
  const iron = String(rawCare.iron ?? '').trim();
  const colorBleedRisk = String(rawCare.color_bleed_risk ?? rawCare.colorBleedRisk ?? '').trim();
  const colorGroup = String(rawCare.color_group ?? rawCare.colorGroup ?? '').trim();
  const needsLaundryNet = rawCare.needs_laundry_net ?? rawCare.needsLaundryNet;
  const fields = {
    ...(ALLOWED_WASH_METHODS.has(washMethod) ? { washMethod } : {}),
    ...(hasValidTemp ? { waterTempC: Number(rawTemp) } : {}),
    ...(ALLOWED_TUMBLE_DRY.has(tumbleDry) ? { tumbleDry } : {}),
    ...(ALLOWED_BLEACH.has(bleach) ? { bleach } : {}),
    ...(ALLOWED_IRON.has(iron) ? { iron } : {}),
    ...(ALLOWED_COLOR_BLEED.has(colorBleedRisk) ? { colorBleedRisk } : {}),
    ...(ALLOWED_COLOR_GROUPS.has(colorGroup) ? { colorGroup } : {}),
    ...(typeof needsLaundryNet === 'boolean' ? { needsLaundryNet } : {}),
  };
  if (Object.keys(fields).length === 0) return null;
  return { ...fields, source: 'official_web' };
}

function normalizeCodeForCompare(val) {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function normalizeBarcodeForCompare(val) {
  const cleaned = normalizeBarcodeValue(val);
  if (!cleaned) return '';
  return cleaned.replace(/\D/g, '') || cleaned.toUpperCase();
}

const KNOWN_OFFICIAL_SHOP_DOMAINS = new Set([
  'uniqlo.com',
  'zara.com',
  'cos.com',
  'musinsa.com',
  '29cm.co.kr',
  'ssense.com',
  'farfetch.com',
  'wconcept.co.kr',
  'ssfshop.com',
  'thehandsome.com',
  'lfmall.co.kr',
  'kolonmall.com',
  'kream.co.kr',
  'net-a-porter.com',
  'mrporter.com',
  'mytheresa.com',
  'nordstrom.com',
  'saksfifthavenue.com',
  'endclothing.com',
  'arket.com',
  'hm.com',
  'massimodutti.com',
  'mango.com',
  'nike.com',
  'adidas.com',
  'adidas.co.kr',
  'newbalance.com',
  'nbkorea.com',
  'ralphlauren.com',
  'ralphlauren.co.kr',
  'lemaire.fr',
  'apc-us.com',
  'acnestudios.com',
  'muji.com',
  'mujikorea.net',
  'patagonia.com',
  'arcteryx.com',
  'lululemon.com',
  'lacoste.com',
]);

const HOST_NOISE_LABELS = new Set([
  'www', 'm', 'shop', 'store', 'online', 'global', 'official',
  'kr', 'en', 'us', 'jp', 'eu', 'fr', 'uk', 'de', 'it', 'co', 'com', 'net', 'org', 'io', 'app',
]);

const KOREAN_BRAND_HOST_ALIASES = new Map([
  ['유니클로', 'uniqlo'],
  ['무신사', 'musinsa'],
  ['무신사스탠다드', 'musinsa'],
  ['자라', 'zara'],
  ['코스', 'cos'],
  ['나이키', 'nike'],
  ['아디다스', 'adidas'],
  ['뉴발란스', 'newbalance'],
  ['랄프로렌', 'ralphlauren'],
  ['폴로랄프로렌', 'ralphlauren'],
  ['르메르', 'lemaire'],
  ['무인양품', 'muji'],
  ['파타고니아', 'patagonia'],
  ['아크테릭스', 'arcteryx'],
  ['라코스테', 'lacoste'],
  ['룰루레몬', 'lululemon'],
]);

function normalizeUrlForExactPageCompare(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return '';
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin.toLowerCase()}${pathname}`;
  } catch {
    return '';
  }
}

function isBrandOrShopDomain(urlStr, brandCandidates = []) {
  let hostname = '';
  try {
    const u = new URL(String(urlStr || '').trim());
    if (u.protocol !== 'https:') return false;
    hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return false;
  }
  if (!hostname) return false;
  for (const domain of KNOWN_OFFICIAL_SHOP_DOMAINS) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) {
      return true;
    }
  }
  const labels = hostname.split('.').filter((l) => l && !HOST_NOISE_LABELS.has(l));
  for (const rawBrand of brandCandidates) {
    const clean = String(rawBrand || '').trim();
    if (!clean) continue;
    const compact = clean.toLowerCase().replace(/\s+/g, '');
    const alias = KOREAN_BRAND_HOST_ALIASES.get(compact) || '';
    const token = alias || normalizeCodeForCompare(clean).toLowerCase();
    if (!token || token.length < 2) continue;
    if (
      labels.some(
        (label) =>
          label === token ||
          label.replace(/-/g, '') === token ||
          (token.length >= 4 && label.startsWith(token))
      )
    ) {
      return true;
    }
  }
  return false;
}

const SEARCH_REDIRECT_PREFIX = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/';
const SITE_NAME_PATTERN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/;

function siteHost(urlStr) {
  try {
    const url = new URL(String(urlStr || '').trim());
    return url.protocol === 'https:' ? url.hostname.toLowerCase().replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

function isKnownShopSite(urlStr) {
  const host = siteHost(urlStr);
  return [...KNOWN_OFFICIAL_SHOP_DOMAINS].some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
}

/**
 * Google Search answers name a source by a Google redirect address, with the site's domain as
 * its title. Such a source can only say that the search saw this site, so it counts only for a
 * known shop: a domain that merely carries the brand's name can belong to anyone. The page is read
 * and compared with the tag later, before anything counts as official.
 */
function isSearchSourceForUrl(source, productUrl) {
  if (source.uri === productUrl) return true;
  if (!source.uri.startsWith(SEARCH_REDIRECT_PREFIX) || !isKnownShopSite(productUrl)) return false;
  const site = source.title.toLowerCase().replace(/^www\./, '');
  if (!SITE_NAME_PATTERN.test(site)) return false;
  const host = siteHost(productUrl);
  return host === site || host.endsWith(`.${site}`);
}

const MIN_CONFIRM_IDENTIFIER_LENGTH = 5;
const JSONLD_IDENTIFIER_KEYS = ['sku', 'mpn', 'productID', 'gtin', 'gtin8', 'gtin12', 'gtin13', 'gtin14'];
const BARCODE_KEY_RE = /^gtin/i;
const BARCODE_LABEL_RE = /^(?:barcode|바코드|gtin)/i;
// Shops often write the barcode into their sku field.
const LONG_BARCODE_RE = /^\d{12,14}$/;
const NAME_STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'official', 'store', 'shop', 'online', '공식', '온라인', '스토어']);
const CODE_LABEL_RE =
  /(?:품번|상품\s*코드|모델\s*번호|\bstyle(?:\s*(?:no|num|number|code))?|\bsku|\bitem(?:\s*(?:no|num|number|code))?|\bmodel\s*(?:no|num|number|code)|\bbarcode|바코드|\bgtin(?:[-\s]?(?:8|12|13|14))?)(?:\s*[:：#.=/-]|\s)+\s*([A-Za-z0-9]+(?:[-\s][A-Za-z0-9]+){0,4})/gi;
const RELATED_SECTION_MARKER_RE =
  /(?:related|recommend|similar|also[-_\s]?like|cross[-_\s]?sell|up[-_\s]?sell|recent(?:ly)?[-_\s]?view|other[-_\s]?product|best[-_\s]?seller)/i;

function isCodeContinuationChunk(chunk) {
  if (/^(?:XS|S|M|L|XL|XXL|XXXL|2XL|3XL|FREE|OS)$/i.test(chunk)) return false;
  return /^\d+$/.test(chunk) || /^[A-Z0-9]{1,4}$/.test(chunk) || /\d/.test(chunk);
}

/**
 * Extracts normalized whole identifiers from JSON-LD Product fields (never related items).
 * `barcodes` gets those stated in a barcode field.
 * @param {any} jsonLd
 * @param {Set<string>} [barcodes]
 * @param {Set<string>} [codes]
 * @returns {Set<string>}
 */
function extractJsonLdIdentifiers(jsonLd, barcodes = new Set(), codes = new Set()) {
  /** @type {Set<string>} */
  const ids = new Set();
  const addId = (id, key) => {
    ids.add(id);
    (BARCODE_KEY_RE.test(key) ? barcodes : codes).add(id);
  };
  const addVal = (raw, key) => {
    if (Array.isArray(raw)) {
      for (const entry of raw) addVal(entry, key);
      return;
    }
    if (typeof raw !== 'string' && typeof raw !== 'number') return;
    const text = String(raw).trim();
    if (!text) return;
    const whole = normalizeCodeForCompare(text);
    if (whole) addId(whole, key);
    // Split multi-identifier strings only at explicit list delimiters so hyphenated/spaced codes stay intact.
    for (const part of text.split(/[,;/|()[\]{}<>"']+/)) {
      const norm = normalizeCodeForCompare(part);
      if (norm) addId(norm, key);
    }
  };
  const visitProductNode = (node) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    for (const key of JSONLD_IDENTIFIER_KEYS) {
      if (node[key] !== undefined) addVal(node[key], key);
    }
    if (node.offers) {
      const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
      for (const offer of offers) {
        if (!offer || typeof offer !== 'object') continue;
        for (const key of JSONLD_IDENTIFIER_KEYS) {
          if (offer[key] !== undefined) addVal(offer[key], key);
        }
      }
    }
  };
  visitProductNode(jsonLd);
  return ids;
}

/**
 * Extracts normalized whole identifiers that appear beside an explicit code label in product text.
 * @param {any} text
 * @param {Set<string>} [barcodes]
 * @param {Set<string>} [codes]
 * @returns {Set<string>}
 */
function extractLabeledIdentifiers(text, barcodes = new Set(), codes = new Set()) {
  /** @type {Set<string>} */
  const ids = new Set();
  const clean = String(text || '');
  if (!clean) return ids;
  CODE_LABEL_RE.lastIndex = 0;
  let match;
  while ((match = CODE_LABEL_RE.exec(clean)) !== null) {
    const rawCapture = String(match[1] || '').trim();
    if (!rawCapture) continue;
    const chunks = rawCapture.split(/\s+/).filter(Boolean);
    if (chunks.length === 0) continue;
    let combined = chunks[0];
    for (let i = 1; i < chunks.length; i += 1) {
      if (!isCodeContinuationChunk(chunks[i])) break;
      combined = `${combined} ${chunks[i]}`;
    }
    const norm = normalizeCodeForCompare(combined);
    if (norm) {
      ids.add(norm);
      (BARCODE_LABEL_RE.test(match[0]) ? barcodes : codes).add(norm);
    }
  }
  return ids;
}

function normalizeTextForNameCompare(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNameTokens(raw) {
  return normalizeTextForNameCompare(raw)
    .split(' ')
    .filter((tok) => tok.length >= 2 && !NAME_STOP_WORDS.has(tok));
}

function doesNameAgree(candidateName, pageText) {
  const candNorm = normalizeTextForNameCompare(candidateName);
  const pageNorm = normalizeTextForNameCompare(pageText);
  if (!candNorm || !pageNorm) return false;
  if (candNorm === pageNorm) return true;
  if (candNorm.length >= 4 && pageNorm.includes(candNorm)) return true;
  if (pageNorm.length >= 4 && candNorm.includes(pageNorm)) return true;
  const candTokens = extractNameTokens(candidateName);
  const pageTokens = new Set(extractNameTokens(pageText));
  if (candTokens.length < 2 || pageTokens.size === 0) return false;
  const matched = candTokens.filter((tok) => pageTokens.has(tok)).length;
  return matched >= 2 && matched / candTokens.length >= 0.6;
}

/**
 * Strips script/style/nav/footer/aside and related-product blocks using balanced tag depth.
 * @param {string} rawHtml
 * @returns {string}
 */
function stripNonMainProductBlocks(rawHtml) {
  const base = String(rawHtml || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');
  const tagRe = /<(\/?)(section|div|aside|nav|footer|ul)\b([^>]*)>/gi;
  let out = '';
  let lastIdx = 0;
  let skipDepth = 0;
  let skipTag = '';
  let m;
  while ((m = tagRe.exec(base)) !== null) {
    const isClose = m[1] === '/';
    const tagName = m[2].toLowerCase();
    const attrs = m[3] || '';
    if (skipDepth > 0) {
      if (tagName === skipTag) {
        skipDepth += isClose ? -1 : 1;
        if (skipDepth === 0) {
          lastIdx = tagRe.lastIndex;
          skipTag = '';
        }
      }
      continue;
    }
    if (!isClose) {
      const idClassMatch = attrs.match(/(?:id|class)\s*=\s*["']([^"']+)["']/i);
      const isRelated = Boolean(idClassMatch && RELATED_SECTION_MARKER_RE.test(idClassMatch[1]));
      const isChrome = tagName === 'aside' || tagName === 'nav' || tagName === 'footer';
      if (isRelated || isChrome) {
        out += `${base.slice(lastIdx, m.index)} `;
        skipDepth = 1;
        skipTag = tagName;
      }
    }
  }
  if (skipDepth === 0) {
    out += base.slice(lastIdx);
  }
  return out;
}

/**
 * Verifies that a tag-lookup candidate is grounded in a readable brand or shop source page whose
 * own product data names the tag's full normalized identifier, or that a link-lookup result agrees
 * with the fetched page's own product data.
 * @param {{ parsed?: Record<string, any>, tagInfo?: Record<string, any>, sources?: any[], lookupMode?: 'tag' | 'url', requestedUrl?: string, pageData?: { readable?: boolean, title?: string, jsonLd?: any, mainProductText?: string }, sourceText?: string }} params
 */
export function verifyOfficialCandidateMatch({
  parsed = {},
  tagInfo = {},
  sources = [],
  lookupMode = 'tag',
  requestedUrl = '',
  pageData,
  sourceText = '',
}) {
  const rawProductUrl =
    typeof parsed?.product_page_url === 'string' ? parsed.product_page_url.trim() : '';

  if (lookupMode === 'url') {
    const requestedNormalized = normalizeUrlForExactPageCompare(requestedUrl);
    if (rawProductUrl) {
      const candidateNormalized = normalizeUrlForExactPageCompare(rawProductUrl);
      if (!requestedNormalized || !candidateNormalized || requestedNormalized !== candidateNormalized) {
        return {
          confirmed: false,
          url_grounded: false,
          domain_matched: false,
          identifier_matched: false,
          primary_url: '',
          mismatches: [],
          color_mismatch: false,
        };
      }
    }

    const pageReadable =
      pageData?.readable !== undefined
        ? Boolean(pageData.readable)
        : Boolean(
            pageData?.title ||
              pageData?.jsonLd ||
              pageData?.mainProductText ||
              String(sourceText || '').trim()
          );
    /** @type {Set<string>} */
    const pageBarcodes = new Set();
    /** @type {Set<string>} */
    const pageCodes = new Set();
    extractJsonLdIdentifiers(pageData?.jsonLd, pageBarcodes, pageCodes);
    extractLabeledIdentifiers(pageData?.mainProductText || sourceText || '', pageBarcodes, pageCodes);
    // 12 to 14 digits in an item number field are most often the shop's barcode: they can agree with either kind,
    // but an item number that differs from them is no contradiction.
    /** @type {Set<string>} */
    const pageLongCodes = new Set();
    for (const id of [...pageCodes]) {
      if (LONG_BARCODE_RE.test(id) && !pageBarcodes.has(id)) pageLongCodes.add(id);
    }
    for (const id of pageLongCodes) pageBarcodes.add(id);
    // A number that the page also gives as its barcode is no item number.
    for (const id of pageBarcodes) pageCodes.delete(id);
    const candCode = normalizeCodeForCompare(parsed?.product_code);
    const candBarcode = normalizeBarcodeForCompare(parsed?.barcode);
    const codeEligible = candCode.length >= MIN_CONFIRM_IDENTIFIER_LENGTH;
    const barcodeEligible = candBarcode.length >= MIN_CONFIRM_IDENTIFIER_LENGTH;
    // An item number is looked up among the page's item numbers only, a barcode among its barcodes only.
    const codeMatched = codeEligible && (pageCodes.has(candCode) || pageLongCodes.has(candCode));
    // Any code the page itself states counts, from its product data or beside a code label.
    // Item numbers and barcodes are compared each with their own kind,
    // told apart by the field or label the page gives them, not by their length.
    const barcodeMatched = barcodeEligible && pageBarcodes.has(candBarcode);
    const codeAgrees = codeMatched || barcodeMatched;
    const codeConflicts = Boolean(
      (codeEligible && pageCodes.size > 0 && !codeMatched) ||
        (barcodeEligible && pageBarcodes.size > 0 && !barcodeMatched)
    );
    const candName = String(parsed?.official_name || parsed?.name || '').trim();
    const pageTitle = String(pageData?.title || '').trim();
    const pageTitleHead = pageTitle.split(/\s*[|·—-]\s*/)[0].trim();
    const jsonLdName =
      typeof pageData?.jsonLd?.name === 'string' ? pageData.jsonLd.name.trim() : '';
    const nameAgrees = Boolean(
      (jsonLdName && doesNameAgree(candName, jsonLdName)) ||
        (pageTitleHead && doesNameAgree(candName, pageTitleHead)) ||
        (pageTitle && doesNameAgree(candName, pageTitle))
    );
    const pageAgreed = pageReadable && !codeConflicts && (codeAgrees || nameAgrees);
    const urlGrounded = Boolean(requestedNormalized && pageAgreed);
    const confirmed = Boolean(urlGrounded && parsed?.confidence !== 'low');
    return {
      confirmed,
      url_grounded: Boolean(requestedNormalized && pageReadable),
      domain_matched: Boolean(requestedNormalized),
      identifier_matched: pageAgreed,
      barcode_matched: barcodeMatched,
      primary_url: confirmed ? String(requestedUrl).trim() : '',
      mismatches: codeConflicts ? ['product_code'] : [],
      color_mismatch: false,
    };
  }

  const sourceEntries = (Array.isArray(sources) ? sources : [])
    .map((s) => ({
      uri: String(s?.uri || '').trim(),
      title: String(s?.title || '').trim(),
    }))
    .filter((s) => s.uri.startsWith('https://'));
  // Do not fall back to the first search source when the candidate omits product_page_url.
  const matchedSource =
    rawProductUrl && rawProductUrl.startsWith('https://')
      ? sourceEntries.find((s) => isSearchSourceForUrl(s, rawProductUrl)) || null
      : null;
  const urlGrounded = Boolean(matchedSource);
  const primaryUrl = matchedSource ? rawProductUrl : '';
  const brandCandidates = tagInfo?.brand ? [tagInfo.brand] : [parsed?.brand];
  const domainMatched = urlGrounded ? isBrandOrShopDomain(primaryUrl, brandCandidates) : false;

  /** @type {string[]} */
  const mismatches = [];
  const tagCode = normalizeCodeForCompare(tagInfo?.product_code);
  const candCode = normalizeCodeForCompare(parsed?.product_code);
  if (tagCode && candCode !== tagCode) {
    mismatches.push('product_code');
  }

  const tagBarcode = normalizeBarcodeForCompare(tagInfo?.barcode);
  const candBarcode = normalizeBarcodeForCompare(parsed?.barcode);
  if (tagBarcode && candBarcode !== tagBarcode) {
    mismatches.push('barcode');
  }

  const expectedColorFamily = classifyColorFamily(tagInfo?.color_name || '');
  const candidateColorText = `${parsed?.color_name || ''} ${parsed?.official_name || ''}`.trim();
  const candidateColorFamily =
    classifyColorFamily(parsed?.color_name || '') ||
    detectColorFamilyInText(parsed?.official_name || '');
  const colorMismatch = Boolean(
    expectedColorFamily &&
      candidateColorFamily &&
      !areColorFamiliesCompatible(expectedColorFamily, candidateColorFamily, {
        candidateText: candidateColorText,
      })
  );
  if (colorMismatch) {
    mismatches.push('color_name');
  }

  // Only confirm from a readable source page's own product fields or labeled free text;
  // never fall back to the URL or title, and never confirm codes shorter than 5 characters alone.
  const pageReadable =
    pageData?.readable !== undefined
      ? Boolean(pageData.readable)
      : Boolean(pageData?.jsonLd || pageData?.mainProductText || String(sourceText || '').trim());
  const codeEligible = tagCode.length >= MIN_CONFIRM_IDENTIFIER_LENGTH;
  const barcodeEligible = tagBarcode.length >= MIN_CONFIRM_IDENTIFIER_LENGTH;
  let identifierMatched = false;
  if (pageReadable && (codeEligible || barcodeEligible)) {
    const jsonLdIds = extractJsonLdIdentifiers(pageData?.jsonLd);
    const labeledIds = extractLabeledIdentifiers(pageData?.mainProductText || sourceText || '');
    const pageMentionsCode = Boolean(
      codeEligible && (jsonLdIds.has(tagCode) || labeledIds.has(tagCode))
    );
    const pageMentionsBarcode = Boolean(
      barcodeEligible && (jsonLdIds.has(tagBarcode) || labeledIds.has(tagBarcode))
    );
    identifierMatched = pageMentionsCode || pageMentionsBarcode;
  }

  return {
    confirmed: Boolean(
      urlGrounded &&
        domainMatched &&
        pageReadable &&
        identifierMatched &&
        mismatches.length === 0
    ),
    url_grounded: urlGrounded,
    domain_matched: domainMatched,
    page_readable: pageReadable,
    identifier_matched: identifierMatched,
    primary_url: primaryUrl,
    mismatches,
    color_mismatch: colorMismatch,
  };
}

/**
 * Keeps tag-read values authoritative when a candidate is unconfirmed or for exact identifiers.
 * @param {Record<string, any>} [parsed]
 * @param {Record<string, any>} [tagInfo]
 * @param {Record<string, any>} [verification]
 */
export function buildTagCandidateRawPayload(parsed = {}, tagInfo = {}, verification = {}) {
  if (verification?.confirmed) {
    return {
      ...parsed,
      ...(tagInfo?.product_code ? { product_code: tagInfo.product_code } : {}),
      ...(tagInfo?.barcode ? { barcode: tagInfo.barcode } : {}),
      ...(tagInfo?.detected_size ? { detected_size: tagInfo.detected_size } : {}),
    };
  }
  return {
    ...parsed,
    ...(tagInfo?.brand ? { brand: tagInfo.brand } : {}),
    ...(tagInfo?.product_code ? { product_code: tagInfo.product_code } : {}),
    ...(tagInfo?.barcode ? { barcode: tagInfo.barcode } : {}),
    ...(tagInfo?.color_name ? { color_name: tagInfo.color_name } : {}),
    ...(verification?.color_mismatch || tagInfo?.color_name ? { color_hex: '' } : {}),
    ...(tagInfo?.detected_size ? { detected_size: tagInfo.detected_size } : {}),
    ...(tagInfo?.material_composition
      ? { material_composition: tagInfo.material_composition }
      : {}),
    ...(tagInfo?.care_tip ? { care_tip: tagInfo.care_tip } : {}),
    ...(Number(tagInfo?.retail_price_krw) > 0
      ? { retail_price_krw: Number(tagInfo.retail_price_krw) }
      : {}),
    ...(tagInfo?.official_name_hint ? { official_name: tagInfo.official_name_hint } : {}),
  };
}

/**
 * @param {Record<string, any>} raw
 * @param {Record<string, any>} [defaults]
 */
export function normalizeSnapshotPayload(raw, defaults = {}) {
  const rawCategory = String(raw?.category || '').trim().toLowerCase();
  const category = ALLOWED_CATEGORIES.has(rawCategory)
    ? rawCategory
    : ALLOWED_CATEGORIES.has(defaults.category)
      ? defaults.category
      : '';
  const subcategory = String(raw?.subcategory || defaults.subcategory || '')
    .trim()
    .toLowerCase()
    .slice(0, 48);
  const seasons = Array.isArray(raw?.seasons)
    ? [...new Set(raw.seasons.filter((s) => ALLOWED_SEASONS.has(s)))]
    : [];
  const fabric = normalizeMaterial(raw?.material || raw?.fabric || defaults.fabric || '', '');
  const colorName = String(raw?.color_name || defaults.colorName || '').trim().slice(0, 32);
  const colorHex = normalizeHex(raw?.color_hex || defaults.colorHex, '');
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
  const fit = ALLOWED_FITS.has(raw?.fit) ? raw.fit : '';
  const textureFeel = ALLOWED_TEXTURES.has(raw?.texture_feel) ? raw.texture_feel : '';
  const thickness = ALLOWED_THICKNESS.has(raw?.thickness) ? raw.thickness : '';
  const styleMood = ALLOWED_MOODS.has(raw?.style_mood) ? raw.style_mood : '';
  const formality = ALLOWED_FORMALITIES.has(raw?.formality) ? raw.formality : '';
  let minTemp = parseOptionalClampedInt(raw?.min_temp, -15, 32);
  let maxTemp = parseOptionalClampedInt(raw?.max_temp, 0, 42);
  if (minTemp !== null && maxTemp !== null && minTemp > maxTemp) {
    minTemp = null;
    maxTemp = null;
  }
  const hasWaterResistant = typeof raw?.water_resistant === 'boolean';
  const rawPrice = Number(raw?.retail_price_krw || raw?.price || 0);
  const retailPriceKrw = Number.isFinite(rawPrice) ? Math.max(0, Math.round(rawPrice)) : 0;

  // Keep only care fields stated by the official source; never label inferred care as official_web.
  const careProfile = extractOfficialCareProfile(raw?.care_profile);

  const officialLocked = defaults.officialLocked !== false;
  const fieldChecks = [
    ['brand', Boolean(brand)],
    ['official_name', Boolean(officialName)],
    ['product_code', Boolean(productCode)],
    ['barcode', Boolean(barcode)],
    ['category', Boolean(category)],
    ['subcategory', Boolean(subcategory)],
    ['color_name', Boolean(colorName)],
    ['color_hex', Boolean(colorHex)],
    ['fabric', Boolean(fabric)],
    ['material_composition', Boolean(materialComposition)],
    ['fit', Boolean(fit)],
    ['texture_feel', Boolean(textureFeel)],
    ['thickness', Boolean(thickness)],
    ['style_mood', Boolean(styleMood)],
    ['formality', Boolean(formality)],
    ['seasons', seasons.length > 0],
    ['min_temp', minTemp !== null],
    ['max_temp', maxTemp !== null],
    ['water_resistant', hasWaterResistant],
    ['care_tip', Boolean(careTip)],
    ['care_profile', Boolean(careProfile)],
    ['available_sizes', availableSizes.length > 0],
    ['size_chart', Object.keys(sizeChart).length > 0],
  ];
  const lockedFields = officialLocked
    ? fieldChecks.filter(([, present]) => present).map(([key]) => key)
    : [];
  const missingFields = fieldChecks.filter(([, present]) => !present).map(([key]) => key);

  const rawDetails = raw?.garment_details && typeof raw.garment_details === 'object'
    ? raw.garment_details
    : {};
  const officialSourceUrl =
    defaults.officialSourceUrl !== undefined
      ? String(defaults.officialSourceUrl).trim().slice(0, 500)
      : String(raw?.official_source_url || '').trim().slice(0, 500);
  const cutoutSource =
    defaults.cutoutSource !== undefined
      ? defaults.cutoutSource
      : defaults.frontImageData
        ? 'official_web'
        : '';

  return {
    acquisition_type: normalizeAcquisitionType(defaults.acquisitionType || raw?.acquisition_type),
    official_locked: officialLocked,
    locked_fields: lockedFields,
    missing_fields: missingFields,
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
    fit,
    texture_feel: textureFeel,
    thickness,
    style_mood: styleMood,
    formality,
    seasons,
    min_temp: minTemp,
    max_temp: maxTemp,
    water_resistant: hasWaterResistant ? raw.water_resistant : false,
    retail_price_krw: retailPriceKrw,
    purchase_store: String(raw?.purchase_store || defaults.purchaseStore || '').trim().slice(0, 80),
    care_tip: careTip,
    fit_summary: String(raw?.fit_summary || '').trim().slice(0, 220),
    official_source_url: officialSourceUrl,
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
      ...(careProfile ? { care_profile: careProfile } : {}),
    },
    available_sizes: availableSizes,
    detected_tag_size: detectedTagSize,
    size_chart: sizeChart,
    front_image_data: defaults.frontImageData || null,
    back_image_data: defaults.backImageData || null,
    cutout_source: cutoutSource,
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

  const mainProductText = stripNonMainProductBlocks(rawHtml)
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
    mainProductText,
  };
}

/**
 * Downloads up to 4 candidate official image URLs and selects the cleanest FRONT and BACK
 * garment images (falling back gracefully when only front is available).
 */
/**
 * @param {any} ai
 * @param {string[]} [candidateUrls]
 * @param {string} [expectedColorName]
 * @param {(url: string) => Promise<{ dataUrl?: string } | null>} [fetchImage]
 */
export async function resolveFrontAndBackOfficialImages(
  ai,
  candidateUrls = [],
  expectedColorName = '',
  fetchImage = fetchVerifiedImageAsDataUrl
) {
  const uniqueUrls = [...new Set(candidateUrls.filter((u) => typeof u === 'string' && u.startsWith('https://')))].slice(0, 6);
  const fetched = [];
  for (const url of uniqueUrls) {
    if (fetched.length >= 4) break;
    const img = await fetchImage(url);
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
      backImageData: null,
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
    'Leave any field missing from the source empty ("" / null / []), and omit care_profile fields not explicitly stated in the source.',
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

  // Step 3: Verify URL grounding, brand/shop domain, and source page identifier before locking
  const preVerification = verifyOfficialCandidateMatch({ parsed, tagInfo, sources });
  let extractedImageCandidates = [];
  let verification = preVerification;
  if (
    preVerification.url_grounded &&
    preVerification.domain_matched &&
    preVerification.mismatches.length === 0 &&
    preVerification.primary_url
  ) {
    /** @type {{ readable: boolean, title?: string, jsonLd?: any, mainProductText?: string }} */
    let pageData = { readable: false };
    const pageFetch = await fetchStorefrontPageSafe(preVerification.primary_url, 2);
    // An error page, or a page on another site after a redirect, says nothing about the product.
    const landedOnShop =
      isKnownShopSite(pageFetch.finalUrl) ||
      siteHost(pageFetch.finalUrl) === siteHost(preVerification.primary_url);
    if (pageFetch.ok && pageFetch.html && pageFetch.status < 400 && landedOnShop) {
      const extracted = extractStructuredProductFromHtml(pageFetch.html, pageFetch.finalUrl);
      extractedImageCandidates = extracted.imageCandidates;
      pageData = {
        readable: true,
        title: extracted.title,
        jsonLd: extracted.jsonLd,
        mainProductText: extracted.mainProductText,
      };
    }
    verification = verifyOfficialCandidateMatch({
      parsed,
      tagInfo,
      sources,
      pageData,
    });
  }
  const rawForSnapshot = buildTagCandidateRawPayload(parsed, tagInfo, verification);
  const primaryUrl = verification.primary_url;

  if (!verification.confirmed) {
    const unconfirmedSnapshot = normalizeSnapshotPayload(rawForSnapshot, {
      acquisitionType: 'new_offline_tag',
      officialLocked: false,
      brand: tagInfo.brand,
      productCode: tagInfo.product_code,
      barcode: tagInfo.barcode,
      colorName: tagInfo.color_name,
      detectedTagSize: tagInfo.detected_size,
      materialComposition: tagInfo.material_composition,
      careTip: tagInfo.care_tip,
      officialSourceUrl: primaryUrl,
      frontImageData: null,
      backImageData: null,
      cutoutSource: '',
      sources,
    });
    if (!unconfirmedSnapshot.retail_price_krw && tagInfo.retail_price_krw > 0) {
      unconfirmedSnapshot.retail_price_krw = tagInfo.retail_price_krw;
    }
    const reason = verification.color_mismatch
      ? lang === 'en'
        ? `Found a different colorway (${parsed.color_name || ''}) than the tag (${tagInfo.color_name || ''}). This result is not confirmed.`
        : `택의 색상(${tagInfo.color_name || ''})과 다른 색상(${parsed.color_name || ''}) 상품이 검색되어 확정하지 않았어요.`
      : verification.mismatches.length > 0
        ? lang === 'en'
          ? 'The item number or barcode did not match the tag. This result is not confirmed.'
          : '택의 품번이나 바코드와 일치하지 않아 공식 정보로 확정하지 않았어요.'
        : !verification.url_grounded
          ? lang === 'en'
            ? 'The product link was not verified among the search sources. This result is not confirmed.'
            : '검색 출처에서 확인되지 않은 상품 주소여서 공식 정보로 확정하지 않았어요.'
          : !verification.domain_matched
            ? lang === 'en'
              ? 'This page is not on the brand or shop domain. This result is not confirmed.'
              : '브랜드나 공식 판매처 도메인이 아니어서 공식 정보로 확정하지 않았어요.'
            : lang === 'en'
              ? 'The source page did not confirm the tag item number or barcode. This result is not confirmed.'
              : '출처 페이지에서 택의 품번이나 바코드를 확인하지 못해 공식 정보로 확정하지 않았어요.';

    return {
      found: true,
      confirmed: false,
      unconfirmed: true,
      official_locked: false,
      confidence: 'low',
      color_mismatch: verification.color_mismatch,
      mismatch_fields: verification.mismatches,
      url_grounded: verification.url_grounded,
      domain_matched: verification.domain_matched,
      identifier_matched: verification.identifier_matched,
      tag_info: tagInfo,
      sources: sources.slice(0, 4),
      official_lookup_token: null,
      reason,
      snapshot: unconfirmedSnapshot,
    };
  }

  const candidateImageUrls = [
    ...(Array.isArray(parsed.candidate_front_image_urls) ? parsed.candidate_front_image_urls : []),
    ...(Array.isArray(parsed.candidate_back_image_urls) ? parsed.candidate_back_image_urls : []),
    ...extractedImageCandidates,
  ];

  const { frontImageData, backImageData } = await resolveFrontAndBackOfficialImages(
    ai,
    candidateImageUrls,
    tagInfo.color_name || parsed.color_name || ''
  );

  const snapshot = normalizeSnapshotPayload(rawForSnapshot, {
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
    cutoutSource: frontImageData ? 'official_web' : '',
    sources,
  });

  if (!snapshot.retail_price_krw && tagInfo.retail_price_krw > 0) {
    snapshot.retail_price_krw = tagInfo.retail_price_krw;
  }

  const officialLookupToken = issueOfficialSnapshotToken(userId, snapshot);

  return {
    found: true,
    confirmed: true,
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

  const urlVerification = verifyOfficialCandidateMatch({
    parsed,
    sources: [{ uri: fetched.finalUrl, title: extracted.siteName || hostName }],
    lookupMode: 'url',
    requestedUrl: fetched.finalUrl,
    pageData: {
      readable: true,
      title: extracted.title,
      jsonLd: extracted.jsonLd,
      mainProductText: extracted.mainProductText,
    },
  });

  if (!urlVerification.confirmed) {
    const unconfirmedSnapshot = normalizeSnapshotPayload(parsed, {
      acquisitionType: 'new_online_url',
      officialLocked: false,
      purchaseStore: extracted.siteName || hostName,
      officialSourceUrl: fetched.finalUrl,
      frontImageData: null,
      backImageData: null,
      cutoutSource: '',
      sources: [{ uri: fetched.finalUrl, title: extracted.siteName || hostName }],
    });
    return {
      status: 'ready',
      found: true,
      confirmed: false,
      unconfirmed: true,
      official_locked: false,
      official_lookup_token: null,
      reason:
        lang === 'en'
          ? 'This result could not be confirmed as the page of the link you entered. You can edit it before saving.'
          : '입력하신 링크의 상품 페이지와 일치 확인이 되지 않았어요. 내용을 수정한 뒤 저장해 주세요.',
      snapshot: unconfirmedSnapshot,
    };
  }

  // A barcode the page doesn't state is the model's guess, never an official fact.
  if (!urlVerification.barcode_matched) parsed.barcode = '';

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
    confirmed: true,
    official_lookup_token: officialLookupToken,
    snapshot,
  };
}

/**
 * @param {any} parsed
 * @returns {boolean}
 */
export function isAcceptableScreenshotExtraction(parsed) {
  return Boolean(
    parsed &&
      parsed.found === true &&
      parsed.confidence !== 'low' &&
      String(parsed.official_name || '').trim() &&
      String(parsed.category || '').trim()
  );
}

/**
 * @param {{ validRawUrls?: string[], frontIdx?: number, backIdx?: number, parsed?: Record<string, any>, cutoutFn?: (input: any) => Promise<any> }} params
 */
export async function resolveScreenshotCutoutImages({
  validRawUrls = [],
  frontIdx = 0,
  backIdx = -1,
  parsed = {},
  cutoutFn = generateStudioCutoutImage,
}) {
  let frontImageData = null;
  let backImageData = null;
  let cutoutSource = '';

  try {
    const frontStudio = await cutoutFn({
      imageData: validRawUrls[frontIdx],
      category: parsed?.category || 'garment',
      side: 'front',
      colorName: parsed?.color_name || '',
      material: parsed?.material || '',
    });
    if (frontStudio?.studioImageDataUrl) {
      frontImageData = frontStudio.studioImageDataUrl;
      cutoutSource = 'ai_studio';
    }
  } catch {
    // Do not store the raw screenshot as an official photo when cut-out fails.
  }

  if (backIdx >= 0 && validRawUrls[backIdx]) {
    try {
      const backStudio = await cutoutFn({
        imageData: validRawUrls[backIdx],
        category: parsed?.category || 'garment',
        side: 'back',
        colorName: parsed?.color_name || '',
        material: parsed?.material || '',
      });
      if (backStudio?.studioImageDataUrl) {
        backImageData = backStudio.studioImageDataUrl;
        if (!cutoutSource) cutoutSource = 'ai_studio';
      }
    } catch {
      // Do not store the raw screenshot as an official photo when cut-out fails.
    }
  }

  return { frontImageData, backImageData, cutoutSource };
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
  if (!isAcceptableScreenshotExtraction(parsed)) {
    const hasPartialIdentity = Boolean(
      parsed &&
        parsed.found === true &&
        parsed.confidence !== 'low' &&
        (String(parsed.official_name || '').trim() ||
          String(parsed.brand || '').trim() ||
          String(parsed.category || '').trim())
    );
    if (hasPartialIdentity) {
      const sources = safeSourceUrl
        ? [{ uri: safeSourceUrl, title: parsed.purchase_store || new URL(safeSourceUrl).hostname }]
        : [];
      const unconfirmedSnapshot = normalizeSnapshotPayload(parsed, {
        acquisitionType: 'new_online_capture',
        officialLocked: false,
        officialSourceUrl: safeSourceUrl,
        frontImageData: null,
        backImageData: null,
        cutoutSource: '',
        sources,
      });
      return {
        found: true,
        confirmed: false,
        confidence: parsed?.confidence || 'medium',
        reason:
          lang === 'en'
            ? 'Could not confirm both product name and category from the screenshots. Review and edit the fields before saving.'
            : '캡처에서 상품명과 카테고리를 모두 확인하지 못해 잠그지 않았어요. 내용을 확인하고 수정한 뒤 저장해 주세요.',
        official_lookup_token: null,
        snapshot: unconfirmedSnapshot,
      };
    }
    return {
      found: false,
      confidence: parsed?.confidence || 'low',
      reason:
        lang === 'en'
          ? 'Could not confirm garment information from the screenshots. Include the main product photo and title.'
          : '캡처 화면에서 의류 상품 정보를 확실하게 읽지 못했어요. 상품 사진과 상품명이 잘 보이는 화면을 올려주세요.',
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
  const { frontImageData, backImageData, cutoutSource } = await resolveScreenshotCutoutImages({
    validRawUrls,
    frontIdx,
    backIdx,
    parsed,
  });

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
 * @param {Record<string, any>} snapshot
 * @param {any} selectedSizeRaw
 * @param {{ sizeSource?: any }} [options]
 */
export function buildAuthoritativeOfficialGarmentData(snapshot, selectedSizeRaw, options = {}) {
  const available = Array.isArray(snapshot.available_sizes) ? snapshot.available_sizes : [];
  const rawSizeSource = String(options?.sizeSource || '').trim().toLowerCase();
  const isNoneMode = rawSizeSource === 'none';
  const isUserMode = rawSizeSource === 'user';

  let selectedSize = '';
  /** @type {'official' | 'user' | 'none'} */
  let sizeSource = 'official';
  let matchedOfficial = '';

  if (isNoneMode) {
    selectedSize = '';
    sizeSource = 'none';
  } else {
    selectedSize = normalizeSizeLabel(selectedSizeRaw);
    if (!selectedSize) {
      const err = new Error(
        isUserMode ? '사이즈를 입력해 주세요.' : '사이즈를 선택해 주세요.'
      );
      err.status = 400;
      throw err;
    }

    if (isUserMode) {
      sizeSource = 'user';
    } else if (available.length > 0) {
      const match = available.find((s) => s.toUpperCase() === selectedSize.toUpperCase());
      if (!match) {
        const err = new Error('공식 제공 사이즈 목록에서 사이즈를 선택해 주세요.');
        err.status = 400;
        throw err;
      }
      matchedOfficial = match;
      selectedSize = match;
      sizeSource = 'official';
    } else {
      // No official size list exists on the snapshot, so any typed size is the member's own entry.
      sizeSource = 'user';
    }
  }

  const hasLockableIdentity = Boolean(
    String(snapshot.official_name || '').trim() && String(snapshot.category || '').trim()
  );
  const shouldLockOfficial = snapshot.official_locked !== false && hasLockableIdentity;
  const isOfficialSize =
    shouldLockOfficial && sizeSource === 'official' && Boolean(matchedOfficial);
  const sizeMetrics = isOfficialSize
    ? extractSizeMeasurements(snapshot.size_chart || {}, selectedSize)
    : {};
  const officialMeasurements = {
    unit: 'cm',
    selected_size: isOfficialSize ? selectedSize : '',
    metrics: sizeMetrics,
    size_chart: snapshot.size_chart || {},
  };

  const hasExplicitLockedList = Array.isArray(snapshot.locked_fields);
  /** @type {Record<string, string[]>} */
  const snapshotToDbLockKeys = {
    official_name: ['name'],
    brand: ['brand'],
    product_code: ['product_code'],
    barcode: ['barcode'],
    category: ['category'],
    subcategory: ['subcategory'],
    color_name: ['color_name'],
    color_hex: ['color_hex'],
    fabric: ['fabric'],
    material_composition: ['material_composition'],
    fit: ['fit'],
    texture_feel: ['texture_feel'],
    thickness: ['thickness'],
    style_mood: ['style_mood'],
    formality: ['formality'],
    seasons: ['seasons'],
    min_temp: ['min_temp'],
    max_temp: ['max_temp'],
    water_resistant: ['water_resistant'],
    care_tip: ['care_tip'],
    care_profile: ['care_profile'],
    available_sizes: ['official_measurements', 'official_measurements_json'],
    size_chart: ['official_measurements', 'official_measurements_json'],
  };
  /** @type {string[] | null} */
  let lockedFields = null;
  if (!shouldLockOfficial) {
    lockedFields = [];
  } else if (hasExplicitLockedList) {
    const mapped = new Set();
    for (const rawKey of snapshot.locked_fields) {
      if (typeof rawKey !== 'string') continue;
      const targets = snapshotToDbLockKeys[rawKey] || [rawKey];
      for (const target of targets) {
        if (target !== 'size') mapped.add(target);
      }
    }
    if (isOfficialSize) mapped.add('size');
    if (snapshot.official_source_url) mapped.add('official_source_url');
    if (snapshot.front_image_data) {
      mapped.add('image_url');
      mapped.add('image_data');
      mapped.add('original_front_url');
      mapped.add('original_front_data');
    }
    if (snapshot.back_image_data) {
      mapped.add('back_image_url');
      mapped.add('back_image_data');
    }
    const detailKeys =
      snapshot.garment_details && typeof snapshot.garment_details === 'object'
        ? Object.keys(snapshot.garment_details)
        : [];
    if (detailKeys.some((k) => k !== 'care_profile')) {
      mapped.add('garment_details');
    }
    lockedFields = [...mapped];
  }
  const baseMissingFields = Array.isArray(snapshot.missing_fields) ? snapshot.missing_fields : [];
  const missingFields = isOfficialSize
    ? baseMissingFields.filter((key) => key !== 'size')
    : baseMissingFields;

  return {
    acquisition_type: normalizeAcquisitionType(snapshot.acquisition_type),
    official_locked: shouldLockOfficial ? 1 : 0,
    locked_fields: lockedFields,
    missing_fields: missingFields,
    size_source: sizeSource,
    barcode: normalizeBarcodeValue(snapshot.barcode),
    official_measurements_json: JSON.stringify(officialMeasurements),
    name: snapshot.official_name || `${snapshot.brand || ''} ${snapshot.subcategory || ''}`.trim(),
    brand: snapshot.brand || '',
    product_code: snapshot.product_code || '',
    category: snapshot.category || '',
    subcategory: snapshot.subcategory || '',
    color_name: snapshot.color_name || '',
    color_hex: snapshot.color_hex || '',
    fabric: snapshot.fabric || '',
    material_composition: snapshot.material_composition || '',
    fit: snapshot.fit || '',
    texture_feel: snapshot.texture_feel || '',
    thickness: snapshot.thickness || '',
    style_mood: snapshot.style_mood || '',
    formality: snapshot.formality || '',
    seasons: Array.isArray(snapshot.seasons) ? snapshot.seasons : [],
    min_temp: parseOptionalClampedInt(snapshot.min_temp, -15, 32),
    max_temp: parseOptionalClampedInt(snapshot.max_temp, 0, 42),
    water_resistant: Boolean(snapshot.water_resistant),
    size: selectedSize,
    price: Math.max(0, Number(snapshot.retail_price_krw || 0)),
    purchase_store: snapshot.purchase_store || '',
    care_tip: snapshot.care_tip || '',
    garment_details: snapshot.garment_details || {},
    official_source_url: snapshot.official_source_url || '',
    front_image_data: snapshot.front_image_data || null,
    back_image_data: snapshot.back_image_data || null,
    cutout_source:
      snapshot.cutout_source !== undefined
        ? snapshot.cutout_source
        : snapshot.front_image_data
          ? 'official_web'
          : '',
  };
}
