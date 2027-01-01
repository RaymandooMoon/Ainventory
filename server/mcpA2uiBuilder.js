/**
 * server/mcpA2uiBuilder.js
 * ---------------------------------------------------------------------------
 * Wave 4 Track 4A — A2UI 1.0 (`application/a2ui+json`) Resource & DataModel
 * Builder for Ainventory's Remote MCP Server (`server/mcpRemoteServer.js`).
 *
 * Security & Compliance invariants:
 *   1. Zero-LLM deterministic A2UI 1.0 emission (`llmCostKrw: 0`).
 *   2. Static `a2ui://atelier/*` layout templates contain zero user PII and
 *      align 1:1 with `src/a2ui/AtelierCatalog.tsx` & `AtelierOpsCards.tsx`.
 *   3. Garment thumbnails NEVER expose `data:` URLs, arbitrary external HTTPS
 *      URLs, private/loopback IPs, or raw cookie-gated GCS `/uploads/*` paths:
 *      in GCS mode, issues 15-minute (<=900s) Zone B V4 Signed URLs via
 *      `storage.getSignedUploadUrl(filename, 900)` and fails closed on error.
 *   4. All tool EmbeddedResources pair `createSurface` (layout + dataModel)
 *      with strict component/URL allowlists so both stateless MCP hosts and
 *      A2UI 1.0 renderers validate cleanly with `validateA2uiMessage()`.
 */

import { formatAuthenticityEditedLabel } from '../src/shared/authenticityEditStatus.js';

export const A2UI_PROTOCOL_VERSION = '1.0';
export const ATELIER_CATALOG_ID = 'https://ainvtry.com/a2ui/v1_0/catalogs/atelier/catalog.json';
export const MCP_A2UI_MIME_TYPE = 'application/a2ui+json';
export const MCP_SIGNED_URL_TTL_SEC = 900; // 15-minute short-lived GCS Zone B V4 Signed URL

const SAFE_UPLOAD_FILENAME_RE = /^[A-Za-z0-9._-]{1,160}\.(webp|png|jpg|jpeg)$/i;
const SAFE_STATIC_ASSET_RE = /^\/(seed|assets)\/[A-Za-z0-9/._-]{1,220}\.(webp|png|jpg|jpeg)$/i;
const SAFE_IMAGE_PATH_EXT_RE = /\.(webp|png|jpg|jpeg|avif)$/i;
const TRUSTED_GCS_HOSTS = new Set(['storage.googleapis.com', 'storage.cloud.google.com']);

function stripControlChars(raw, maxLen = 240) {
  if (typeof raw !== 'string') return '';
  const bounded = raw.slice(0, Math.max(256, maxLen * 4));
  let out = '';
  for (let i = 0; i < bounded.length && out.length < maxLen; i += 1) {
    const c = bounded.charCodeAt(i);
    if (c > 0x1f && c !== 0x7f) out += bounded[i];
  }
  return out.trim();
}

function safeStr(raw, fallback = '', maxLen = 120) {
  const cleaned = stripControlChars(raw, maxLen);
  return (cleaned || fallback).slice(0, maxLen);
}

function safeInt(raw, fallback = 0) {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function formatKrw(amount) {
  const v = Math.max(0, safeInt(amount, 0));
  return `₩${v.toLocaleString('en-US')}`;
}

function isPrivateOrIpHost(hostname) {
  const h = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  // Reject IPv4 literals (including loopback 127.x, RFC1918, metadata 169.254.x) and IPv6 literals
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  if (h.includes(':')) return true;
  if (/^\d+$/.test(h)) return true;
  return false;
}

function parseSafeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  if (rawUrl.length > 2048) return null;
  for (let i = 0; i < rawUrl.length; i += 1) {
    const c = rawUrl.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443') return null;
    if (isPrivateOrIpHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeSafePublicOrigin(rawOrigin) {
  const parsed = parseSafeHttpsUrl(rawOrigin);
  if (!parsed) return '';
  return parsed.origin;
}

function isSafeSignedGcsUrl(rawUrl) {
  const parsed = parseSafeHttpsUrl(rawUrl);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!TRUSTED_GCS_HOSTS.has(host)) return false;
  const pathname = parsed.pathname || '';
  const normalizedPath = pathname.replace(/\/{2,}/g, '/').toLowerCase();
  if (
    !pathname ||
    pathname.startsWith('//') ||
    normalizedPath.startsWith('/uploads/') ||
    normalizedPath.includes('..')
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves a garment `image_url` for external MCP hosts (ChatGPT / Claude).
 * - Rejects `data:`, `javascript:`, path traversal, private/IP hosts, and control chars fail-closed.
 * - For `/uploads/<filename>` in GCS mode: issues a <=15-minute V4 Signed URL via
 *   `storage.getSignedUploadUrl(filename, 900)` and fails closed on missing signer, error, or non-GCS URL.
 * - In local non-GCS mode: keeps safe relative `/uploads/<filename>` (or HTTPS public origin URL).
 * - For static `/seed/*` & `/assets/*`: returns safe HTTPS origin URL or relative path.
 * - For direct `https://` URLs: restricted strictly to trusted hosts (`ainvtry.com`, `storage.googleapis.com`),
 *   static asset paths (on app origin), non-`/uploads/` paths, and safe image extensions.
 *
 * @param {string | null | undefined} rawImageUrl
 * @param {{ storage?: { mode?: string, getSignedUploadUrl?: (filename: string, ttlSeconds?: number) => Promise<{ url?: string, expiresInSec?: number }> } | null, publicOrigin?: string }} [options]
 */
export async function resolveMcpGarmentThumbnailUrl(
  rawImageUrl,
  { storage = null, publicOrigin = '' } = {}
) {
  if (typeof rawImageUrl !== 'string') {
    return { imageUrl: null, signedExpiresInSec: null };
  }
  if (rawImageUrl.length > 512) {
    return { imageUrl: null, signedExpiresInSec: null };
  }
  for (let i = 0; i < rawImageUrl.length; i += 1) {
    const c = rawImageUrl.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) {
      return { imageUrl: null, signedExpiresInSec: null };
    }
  }
  const trimmed = rawImageUrl.trim();
  if (!trimmed) {
    return { imageUrl: null, signedExpiresInSec: null };
  }
  if (
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    /%2e/i.test(trimmed) ||
    /%5c/i.test(trimmed) ||
    /%2f/i.test(trimmed) ||
    trimmed.startsWith('//')
  ) {
    return { imageUrl: null, signedExpiresInSec: null };
  }

  const normalizedOrigin = normalizeSafePublicOrigin(publicOrigin);

  if (trimmed.startsWith('/uploads/')) {
    const filename = trimmed.slice('/uploads/'.length);
    if (!SAFE_UPLOAD_FILENAME_RE.test(filename) || filename.includes('/')) {
      return { imageUrl: null, signedExpiresInSec: null };
    }
    if (storage && storage.mode === 'gcs') {
      if (typeof storage.getSignedUploadUrl !== 'function') {
        // Fail closed in GCS mode even if signer is missing/misconfigured
        return { imageUrl: null, signedExpiresInSec: null };
      }
      try {
        const signed = await storage.getSignedUploadUrl(filename, MCP_SIGNED_URL_TTL_SEC);
        if (signed && isSafeSignedGcsUrl(signed.url)) {
          const ttl = Math.max(
            1,
            Math.min(MCP_SIGNED_URL_TTL_SEC, safeInt(signed.expiresInSec, MCP_SIGNED_URL_TTL_SEC))
          );
          return {
            imageUrl: signed.url.trim(),
            signedExpiresInSec: ttl,
          };
        }
      } catch {
        // Fail closed in GCS mode: never fall back to cookie-gated /uploads/
        return { imageUrl: null, signedExpiresInSec: null };
      }
      return { imageUrl: null, signedExpiresInSec: null };
    }
    // Local filesystem storage mode (dev/test)
    return {
      imageUrl: normalizedOrigin ? `${normalizedOrigin}/uploads/${filename}` : `/uploads/${filename}`,
      signedExpiresInSec: null,
    };
  }

  if (SAFE_STATIC_ASSET_RE.test(trimmed)) {
    return {
      imageUrl: normalizedOrigin ? `${normalizedOrigin}${trimmed}` : trimmed,
      signedExpiresInSec: null,
    };
  }

  const parsedHttps = parseSafeHttpsUrl(trimmed);
  if (parsedHttps) {
    const host = parsedHttps.hostname.toLowerCase().replace(/\.+$/, '');
    const pathname = parsedHttps.pathname || '';
    if (host === 'ainvtry.com' || host === 'www.ainvtry.com') {
      if (!pathname.startsWith('//') && SAFE_STATIC_ASSET_RE.test(pathname)) {
        return { imageUrl: parsedHttps.toString(), signedExpiresInSec: null };
      }
    } else if (
      TRUSTED_GCS_HOSTS.has(host) &&
      isSafeSignedGcsUrl(trimmed) &&
      SAFE_IMAGE_PATH_EXT_RE.test(pathname)
    ) {
      return { imageUrl: parsedHttps.toString(), signedExpiresInSec: null };
    }
  }

  return { imageUrl: null, signedExpiresInSec: null };
}

/**
 * Resolve thumbnails for an array of owned garments concurrently with bounded fan-out.
 *
 * @param {any[]} garments
 * @param {{ storage?: { mode?: string, getSignedUploadUrl?: (filename: string, ttlSeconds?: number) => Promise<{ url?: string, expiresInSec?: number }> } | null, publicOrigin?: string, includeThumbnails?: boolean }} [opts]
 */
export async function resolveMcpGarmentListWithThumbnails(garments, opts = {}) {
  const list = Array.isArray(garments) ? garments.slice(0, 25) : [];
  const includeThumbnails = opts.includeThumbnails !== false;
  return Promise.all(
    list.map(async (g) => {
      const thumb = includeThumbnails
        ? await resolveMcpGarmentThumbnailUrl(g.image_url, opts)
        : { imageUrl: null, signedExpiresInSec: null };
      const authStatus = safeStr(g.authenticity_status, '', 24);
      const authEdited = authStatus === 'authentic' && g.authenticity_edited === true;
      const authEditedAt =
        authEdited && typeof g.authenticity_edited_at === 'string' && g.authenticity_edited_at.trim()
          ? g.authenticity_edited_at.trim()
          : null;
      const authEditedLabel = authEdited
        ? formatAuthenticityEditedLabel(true, authEditedAt, 'en')
        : '';
      return {
        id: safeInt(g.id, 0),
        name: safeStr(g.name, 'Garment', 80),
        brand: safeStr(g.brand, '', 60),
        category: safeStr(g.category, 'top', 40),
        color: safeStr(g.color_name, '', 40),
        grade: safeStr(g.rarity?.tier, 'normal', 20),
        wearCount: Math.max(0, safeInt(g.wear_count, 0)),
        price: Math.max(0, safeInt(g.price, 0)),
        possessionVerified: Boolean(Number(g.possession_verified || 0) === 1),
        authenticityStatus: authStatus,
        authenticityEdited: authEdited,
        authenticityEditedAt: authEditedAt,
        authenticityEditedLabel: authEditedLabel,
        imageUrl: thumb.imageUrl,
        signedExpiresInSec: thumb.signedExpiresInSec,
      };
    })
  );
}

/**
 * Filters a hydrated garment for MCP responses based on granted OAuth scopes.
 * Without `closet:read` (`closet:style`-only), returns only what outfit advice
 * and duplicate checks need: `id`, `name`, `category`, and `color` (plus
 * `similarity` on duplicate results). Photos stay gated behind `closet:read`
 * because the `closet:style` consent text does not grant image access.
 *
 * @param {Record<string, any>} item
 * @param {{ canRead?: boolean, mode?: 'outfit' | 'duplicate' | 'a2ui', rawItem?: Record<string, any> | null }} [options]
 * @returns {Record<string, any>}
 */
export function filterMcpGarmentForScopes(
  item,
  { canRead = false, mode = 'a2ui', rawItem = null } = {}
) {
  const base = {
    id: safeInt(item?.id, 0),
    name: safeStr(item?.name, 'Garment', 80),
    category: safeStr(item?.category, 'top', 40),
  };
  const color = safeStr(item?.color, '', 40);

  if (!canRead) {
    /** @type {Record<string, any>} */
    const styleOnly = { ...base, color };
    if (mode === 'duplicate' && rawItem && Number.isFinite(Number(rawItem.similarity))) {
      styleOnly.similarity = Math.round(Number(rawItem.similarity));
    }
    return styleOnly;
  }

  const authStatus = safeStr(item?.authenticityStatus, '', 24);
  const authEdited = authStatus === 'authentic' && Boolean(item?.authenticityEdited);
  const authEditedAt =
    authEdited && typeof item?.authenticityEditedAt === 'string' && item.authenticityEditedAt.trim()
      ? item.authenticityEditedAt.trim()
      : null;
  const authEditedLabel = authEdited
    ? safeStr(
        item?.authenticityEditedLabel || formatAuthenticityEditedLabel(true, authEditedAt, 'en'),
        'Edited after certification',
        64
      )
    : '';
  const authFields =
    authStatus === 'authentic'
      ? {
          authenticityStatus: 'authentic',
          authenticityEdited: authEdited,
          authenticityEditedAt: authEditedAt,
          ...(authEditedLabel ? { authenticityEditedLabel: authEditedLabel } : {}),
        }
      : {};

  if (mode === 'a2ui') {
    return {
      ...base,
      brand: safeStr(item?.brand, '', 60),
      ...(item?.imageUrl ? { image_url: item.imageUrl } : {}),
      wear_count: Math.max(0, safeInt(item?.wearCount, 0)),
      price: Math.max(0, safeInt(item?.price, 0)),
      rarityTier: safeStr(item?.grade, 'normal', 20),
      ...authFields,
    };
  }

  /** @type {Record<string, any>} */
  const out = {
    ...base,
    brand: safeStr(item?.brand, '', 60),
    color,
    grade: safeStr(item?.grade, 'normal', 20),
    ...(mode === 'duplicate'
      ? {
          wearCount: Math.max(0, safeInt(item?.wearCount, 0)),
          price: Math.max(0, safeInt(item?.price, 0)),
        }
      : {}),
    ...(item?.imageUrl ? { imageUrl: item.imageUrl } : {}),
    ...authFields,
  };
  if (mode === 'duplicate' && rawItem && Number.isFinite(Number(rawItem.similarity))) {
    out.similarity = Math.round(Number(rawItem.similarity));
  }
  if (mode === 'duplicate' && rawItem && rawItem.cpw != null && Number.isFinite(Number(rawItem.cpw))) {
    out.cpw = Math.round(Number(rawItem.cpw));
  }
  return out;
}

/**
 * @param {Record<string, any>} item
 * @param {boolean} [canRead]
 */
function toA2uiGarmentPayload(item, canRead = false) {
  return filterMcpGarmentForScopes(item, { canRead, mode: 'a2ui' });
}

// ============================================================================
// 1. Static `a2ui://atelier/*` Layout Resources (Zero PII, Cacheable Templates)
// ============================================================================

export const MCP_A2UI_RESOURCES = Object.freeze([
  Object.freeze({
    uri: 'a2ui://atelier/outfit-card',
    name: 'Atelier Styled Outfit Card (A2UI 1.0)',
    mimeType: MCP_A2UI_MIME_TYPE,
    requiredScope: 'closet:style',
    description:
      'Static A2UI 1.0 layout template for styled outfit recommendations backed by owned garments and 15-minute signed thumbnails.',
  }),
  Object.freeze({
    uri: 'a2ui://atelier/closet-search',
    name: 'Atelier Closet Search Results (A2UI 1.0)',
    mimeType: MCP_A2UI_MIME_TYPE,
    requiredScope: 'closet:read',
    description:
      'Static A2UI 1.0 layout template for filtered wardrobe inventory cards with rarity tiers and wear counts.',
  }),
  Object.freeze({
    uri: 'a2ui://atelier/duplicate-verdict',
    name: 'Atelier Store Duplicate Verdict (A2UI 1.0)',
    mimeType: MCP_A2UI_MIME_TYPE,
    requiredScope: 'closet:style',
    description:
      'Static A2UI 1.0 layout template for purchase duplicate analysis, similarity KPIs, and owned overlap comparisons.',
  }),
  Object.freeze({
    uri: 'a2ui://atelier/closet-stats',
    name: 'Atelier Wardrobe Mastery & Stats (A2UI 1.0)',
    mimeType: MCP_A2UI_MIME_TYPE,
    requiredScope: 'closet:read',
    description:
      'Static A2UI 1.0 layout template for wardrobe totals, physical verification count, Atelier Mastery level, and sleeping pieces.',
  }),
]);

const STATIC_TEMPLATE_COMPONENTS = Object.freeze(
  Object.assign(Object.create(null), {
    'a2ui://atelier/outfit-card': [
      { id: 'root', component: 'Column', gap: 'sm', children: ['outfit_metrics', 'outfit_card'] },
      { id: 'outfit_metrics', component: 'AtelierMetricStrip', metrics: { '@path': '/metrics' } },
      {
        id: 'outfit_card',
        component: 'AtelierOutfitCard',
        title: { '@path': '/outfit/title' },
        metaChips: { '@path': '/outfit/metaChips' },
        garmentIds: { '@path': '/outfit/garmentIds' },
        garments: { '@path': '/outfit/garments' },
        swapEnabled: false,
        saveAction: null,
        logWearAction: null,
      },
    ],
    'a2ui://atelier/closet-search': [
      { id: 'root', component: 'Column', gap: 'sm', children: ['search_metrics', 'search_card'] },
      { id: 'search_metrics', component: 'AtelierMetricStrip', metrics: { '@path': '/metrics' } },
      {
        id: 'search_card',
        component: 'AtelierOutfitCard',
        title: { '@path': '/search/title' },
        metaChips: { '@path': '/search/metaChips' },
        garmentIds: { '@path': '/search/garmentIds' },
        garments: { '@path': '/search/garments' },
        swapEnabled: false,
        saveAction: null,
        logWearAction: null,
      },
    ],
    'a2ui://atelier/duplicate-verdict': [
      { id: 'root', component: 'Column', gap: 'sm', children: ['verdict_metrics', 'verdict_card'] },
      { id: 'verdict_metrics', component: 'AtelierMetricStrip', metrics: { '@path': '/metrics' } },
      {
        id: 'verdict_card',
        component: 'DuplicateVerdictCard',
        kicker: { '@path': '/verdict/kicker' },
        verdictTone: { '@path': '/verdict/tone' },
        verdictBadge: { '@path': '/verdict/badge' },
        headline: { '@path': '/verdict/headline' },
        metrics: { '@path': '/verdict/metrics' },
        candidateName: { '@path': '/verdict/candidateName' },
        category: { '@path': '/verdict/category' },
        subcategory: { '@path': '/verdict/subcategory' },
        colorName: { '@path': '/verdict/colorName' },
        colorHex: { '@path': '/verdict/colorHex' },
        estimatedSavingKrw: { '@path': '/verdict/estimatedSavingKrw' },
        topSimilarGarmentId: { '@path': '/verdict/topSimilarGarmentId' },
        passed: { '@path': '/verdict/passed' },
      },
    ],
    'a2ui://atelier/closet-stats': [
      { id: 'root', component: 'Column', gap: 'sm', children: ['stats_metrics', 'sleeping_checklist'] },
      { id: 'stats_metrics', component: 'AtelierMetricStrip', metrics: { '@path': '/metrics' } },
      {
        id: 'sleeping_checklist',
        component: 'ChecklistGroup',
        compact: true,
        title: { '@path': '/sleepingTitle' },
        items: { '@path': '/sleepingItems' },
      },
    ],
  })
);

/**
 * Returns a static A2UI 1.0 `createSurface` layout definition for a registered `a2ui://` URI.
 */
export function getMcpA2uiStaticResource(uri) {
  if (typeof uri !== 'string') return null;
  const cleanUri = uri.trim();
  const meta = MCP_A2UI_RESOURCES.find((r) => r.uri === cleanUri);
  const components = Object.hasOwn(STATIC_TEMPLATE_COMPONENTS, cleanUri)
    ? STATIC_TEMPLATE_COMPONENTS[cleanUri]
    : null;
  if (!meta || !components) return null;

  const surfaceSlug = cleanUri.split('/').pop().replace(/[^a-z0-9_-]/gi, '_');
  return {
    uri: meta.uri,
    mimeType: MCP_A2UI_MIME_TYPE,
    messages: [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: {
          surfaceId: `mcp_template_${surfaceSlug}`,
          catalogId: ATELIER_CATALOG_ID,
          sendDataModel: false,
          components,
          '@metadata': {
            journeyId: 'UPM-AI-02',
            templateUri: meta.uri,
            llmCostKrw: 0,
          },
        },
      },
    ],
  };
}

// ============================================================================
// 2. Dynamic EmbeddedResource Builders (Tool Calls -> A2UI 1.0 Surface + Data)
// ============================================================================

function wrapEmbeddedA2uiResource(uri, messages) {
  return {
    type: 'resource',
    resource: {
      uri,
      mimeType: MCP_A2UI_MIME_TYPE,
      text: JSON.stringify(messages),
    },
  };
}

export function buildMcpOutfitA2uiResource({
  occasion = 'daily',
  tempC = 18,
  isRainy = false,
  presetKey = 'minimal_daily',
  presetLabel = 'Minimal Daily',
  ensembleScore = null,
  pieces = [],
  canRead = false,
}) {
  const validPieces = (Array.isArray(pieces) ? pieces : []).filter((p) => safeInt(p.id, 0) > 0);
  const garments = validPieces.map((p) => toA2uiGarmentPayload(p, canRead));
  const garmentIds = garments.map((g) => g.id);
  const surfaceId = 'mcp_outfit_card';

  const dataModel = {
    metrics: [
      { label: 'Temperature', value: `${safeInt(tempC, 18)}°C${isRainy ? ' · Rain' : ''}`, tone: 'neutral' },
      { label: 'Style Preset', value: safeStr(presetLabel || presetKey, 'Minimal Daily', 32), tone: 'neutral' },
      {
        label: 'Harmony Score',
        value:
          ensembleScore !== null && Number.isFinite(Number(ensembleScore))
            ? `${Math.round(Number(ensembleScore))}pt`
            : `${garments.length} pcs`,
        tone: 'low',
      },
    ],
    outfit: {
      title: safeStr(`${presetLabel} · ${occasion}`, 'Styled Wardrobe Look', 80),
      metaChips: [
        `${safeInt(tempC, 18)}°C`,
        safeStr(occasion, 'daily', 24),
        isRainy ? 'Rain-Ready' : 'Dry Weather',
      ],
      garmentIds,
      garments,
    },
  };

  const messages = [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components: STATIC_TEMPLATE_COMPONENTS['a2ui://atelier/outfit-card'],
        dataModel,
        '@metadata': {
          journeyId: 'UPM-AI-02',
          templateUri: 'a2ui://atelier/outfit-card',
          llmCostKrw: 0,
        },
      },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: {
        surfaceId,
        path: '/outfit/garments',
        value: garments,
      },
    },
  ];

  return wrapEmbeddedA2uiResource('a2ui://atelier/outfit-card', messages);
}

export function buildMcpSearchA2uiResource({
  query = '',
  category = '',
  grade = '',
  totalCount = 0,
  items = [],
}) {
  const validItems = (Array.isArray(items) ? items : [])
    .filter((p) => safeInt(p.id, 0) > 0)
    .slice(0, 12);
  const garments = validItems.map((p) => toA2uiGarmentPayload(p, true));
  const garmentIds = garments.map((g) => g.id);
  const filterTags = [
    query ? `Query: ${safeStr(query, '', 24)}` : null,
    category ? `Category: ${safeStr(category, '', 20)}` : null,
    grade ? `Grade: ${safeStr(grade, '', 16)}` : null,
  ].filter(Boolean);

  const surfaceId = 'mcp_closet_search';
  const dataModel = {
    metrics: [
      { label: 'Matched Items', value: `${Math.max(0, safeInt(totalCount, garments.length))}`, tone: 'neutral' },
      { label: 'Shown', value: `${garments.length}`, tone: 'neutral' },
      { label: 'Verified', value: `${validItems.filter((i) => i.possessionVerified).length}`, tone: 'low' },
    ],
    search: {
      title: filterTags.length > 0 ? `Closet Search (${filterTags.join(' · ')})` : 'Owned Closet Inventory',
      metaChips: filterTags.length > 0 ? filterTags : ['All Owned Garments'],
      garmentIds,
      garments,
    },
  };

  const messages = [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components: STATIC_TEMPLATE_COMPONENTS['a2ui://atelier/closet-search'],
        dataModel,
        '@metadata': {
          journeyId: 'UPM-AI-02',
          templateUri: 'a2ui://atelier/closet-search',
          llmCostKrw: 0,
        },
      },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: {
        surfaceId,
        path: '/search/garments',
        value: garments,
      },
    },
  ];

  return wrapEmbeddedA2uiResource('a2ui://atelier/closet-search', messages);
}

export function buildMcpDuplicateA2uiResource({ candidate = {}, analysis = {} }) {
  const verdictRaw = String(analysis.verdict || 'consider').toLowerCase();
  // AtelierCatalog.tsx ALLOWED_VERDICT_TONES = {'skip', 'caution', 'buy'}
  const verdictTone =
    verdictRaw === 'skip'
      ? 'skip'
      : verdictRaw === 'buy'
        ? 'buy'
        : 'caution';
  const maxSim = Math.max(0, Math.min(100, safeInt(analysis.maxSimilarity, 0)));
  const similarCount = Math.max(0, safeInt(analysis.similarCount, 0));
  const price = Math.max(0, safeInt(candidate.price, 0));
  const topSimilarId =
    Array.isArray(analysis.similarItems) && safeInt(analysis.similarItems[0]?.id, 0) > 0
      ? safeInt(analysis.similarItems[0].id, 0)
      : 0;
  const candidateName = safeStr(candidate.name, 'Candidate Item', 80);
  const cleanCategory = safeStr(candidate.category, 'top', 40);
  const cleanSubcategory = safeStr(candidate.subcategory, '', 40);
  const cleanColorName = safeStr(candidate.color_name, 'Black', 40);
  const cleanColorHex = /^#[0-9a-f]{6}$/i.test(String(candidate.color_hex || ''))
    ? String(candidate.color_hex)
    : '#1D1D1F';
  const estimatedSavingKrw = verdictTone === 'buy' ? 0 : price;
  const cpw10Label = price > 0 ? formatKrw(Math.round(price / 10)) : 'No price';

  const surfaceId = 'mcp_duplicate_verdict';
  const dataModel = {
    metrics: [
      { label: 'Max Overlap', value: `${maxSim}%`, tone: maxSim >= 75 ? 'high' : 'neutral' },
      { label: 'Similar Owned', value: `${similarCount}`, tone: similarCount > 0 ? 'medium' : 'low' },
      { label: '10-Wear CPW', value: cpw10Label, tone: 'neutral' },
    ],
    verdict: {
      kicker: 'Pre-Checkout Duplicate Check',
      tone: verdictTone,
      badge:
        verdictTone === 'skip'
          ? 'Skip · High Overlap'
          : verdictTone === 'buy'
            ? 'New Addition · Low Overlap'
            : 'Caution · Compare Owned',
      headline: safeStr(
        analysis.headline || analysis.summary,
        similarCount > 0
          ? `Found ${similarCount} similar piece(s) already in your closet (${maxSim}% overlap).`
          : `No close overlap detected for ${candidateName}.`,
        180
      ),
      metrics: [
        { label: 'Max Overlap', value: `${maxSim}%` },
        { label: 'Similar Owned', value: `${similarCount}` },
        { label: 'Est. Savings', value: formatKrw(estimatedSavingKrw) },
      ],
      candidateName,
      category: cleanCategory,
      subcategory: cleanSubcategory,
      colorName: cleanColorName,
      colorHex: cleanColorHex,
      estimatedSavingKrw,
      topSimilarGarmentId: topSimilarId,
      passed: false,
    },
  };

  const messages = [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components: STATIC_TEMPLATE_COMPONENTS['a2ui://atelier/duplicate-verdict'],
        dataModel,
        '@metadata': {
          journeyId: 'UPM-AI-02',
          templateUri: 'a2ui://atelier/duplicate-verdict',
          llmCostKrw: 0,
        },
      },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: {
        surfaceId,
        path: '/verdict',
        value: dataModel.verdict,
      },
    },
  ];

  return wrapEmbeddedA2uiResource('a2ui://atelier/duplicate-verdict', messages);
}

export function buildMcpStatsA2uiResource({
  totalGarments = 0,
  verifiedPhysicalCount = 0,
  atelierLevel = 1,
  atelierTitle = 'Atelier Member',
  sleepingItems = [],
}) {
  const safeSleeping = (Array.isArray(sleepingItems) ? sleepingItems : []).slice(0, 8);
  const checklistItems =
    safeSleeping.length > 0
      ? safeSleeping.map((g, idx) => {
          const authEditedNote =
            g.authenticityStatus === 'authentic' && g.authenticityEdited === true
              ? safeStr(
                  g.authenticityEditedLabel ||
                    formatAuthenticityEditedLabel(true, g.authenticityEditedAt ?? null, 'en'),
                  'Edited after certification',
                  64
                )
              : '';
          const captionParts = [
            safeStr(g.category, 'item', 24),
            '0 wears',
            safeStr(g.grade, 'normal', 16),
          ];
          if (authEditedNote) captionParts.push(authEditedNote);
          return {
            key: `sleeper_${safeInt(g.id, idx + 1)}`,
            label: safeStr(g.name, 'Unworn Piece', 60),
            caption: captionParts.join(' · '),
            checked: false,
          };
        })
      : [
          {
            key: 'all_active',
            label: 'All owned garments have been worn at least once',
            caption: 'Great wardrobe utilization balance',
            checked: true,
          },
        ];

  const surfaceId = 'mcp_closet_stats';
  const dataModel = {
    metrics: [
      { label: 'Total Garments', value: `${Math.max(0, safeInt(totalGarments, 0))}`, tone: 'neutral' },
      { label: 'Verified Physical', value: `${Math.max(0, safeInt(verifiedPhysicalCount, 0))}`, tone: 'low' },
      {
        label: 'Atelier Mastery',
        value: `Lv.${Math.max(1, safeInt(atelierLevel, 1))} ${safeStr(atelierTitle, '', 24)}`.trim(),
        tone: 'neutral',
      },
    ],
    sleepingTitle: `Sleeping Garments (${safeSleeping.length})`,
    sleepingItems: checklistItems,
  };

  const messages = [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        catalogId: ATELIER_CATALOG_ID,
        sendDataModel: true,
        components: STATIC_TEMPLATE_COMPONENTS['a2ui://atelier/closet-stats'],
        dataModel,
        '@metadata': {
          journeyId: 'UPM-AI-02',
          templateUri: 'a2ui://atelier/closet-stats',
          llmCostKrw: 0,
        },
      },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: {
        surfaceId,
        path: '/sleepingItems',
        value: checklistItems,
      },
    },
  ];

  return wrapEmbeddedA2uiResource('a2ui://atelier/closet-stats', messages);
}
