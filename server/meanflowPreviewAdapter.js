/**
 * server/meanflowPreviewAdapter.js
 * ---------------------------------------------------------------------------
 * Phase 2 Serverless GPU MeanFlow 2-4 NFE Fast Preview adapter with:
 *   - Strict SSRF-safe HTTPS endpoint validation (trailing dots, CGNAT, RFC1918, IPv6-only ULA/NAT64/6to4)
 *   - `redirect: 'error'` to prevent 307/308 credential/profile leakage
 *   - Deterministic canary bucketing (0..100%) & cold-start timeout (default 1500ms)
 *   - VESFlow-inspired underwear/swimwear editorial modesty safety guardrail (false-positive guarded)
 *   - Zero-downtime fallback chain: meanflow-preview -> gemini-fast-preview -> flatlay-lookbook
 */

import crypto from 'node:crypto';
import { FALLBACK_GEMINI_VTON_MODEL } from './vtonService.js';

export const MEANFLOW_PREVIEW_DEFAULTS = Object.freeze({
  timeoutMs: 1_500,
  nfe: 4,
  canaryPct: 0,
  minTimeoutMs: 300,
  maxTimeoutMs: 5_000,
});

const MODESTY_SLOT_KEYS = new Set(['underwear', 'underwear_top']);
const MODESTY_KEYWORD_RE =
  /(?:^|[^a-z])(?:swimwear|swimsuit|swim[\s_-]*trunks?|bikini|lingerie|underwear|bras?|bralettes?|briefs?|boxers?|pant(?:y|ies)|thong)(?:$|[^a-z])|수영복|스윔웨어|비키니|속옷|언더웨어|브래지어|브라탑|브라렛|누드브라|누브라|팬티|드로즈|란제리|(?:^|[\s/_·-])브라(?:$|[\s/_·-])/i;

const BLOCKED_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^198\.1[89]\./,
  /^2(?:2[4-9]|[3-5]\d)\./,
];

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'instance-data',
]);

function clampInt(raw, fallback, min, max) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function isBlockedIpv6Literal(rawHost) {
  if (!rawHost.includes(':')) return false;
  const clean = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  return /^(::|fc|fd|fe[89ab]|64:ff9b:|2002:)/i.test(clean);
}

export function isSafeExternalMeanflowUrl(rawUrl, { allowLoopback = false } = {}) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const isLoopback =
    host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]';
  if (allowLoopback && isLoopback && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    return true;
  }
  if (parsed.protocol !== 'https:') return false;
  if (isLoopback || BLOCKED_EXACT_HOSTS.has(host) || host.endsWith('.internal')) return false;
  if (BLOCKED_IPV4_PATTERNS.some((re) => re.test(host))) return false;
  if (isBlockedIpv6Literal(host)) return false;
  return true;
}

export function resolveMeanflowPreviewConfig(env = process.env, opts = {}) {
  const enabledRaw = String(env.MEANFLOW_PREVIEW_ENABLED || '').trim().toLowerCase();
  const enabled = enabledRaw === '1' || enabledRaw === 'true';
  const url = String(env.MEANFLOW_PREVIEW_URL || '').trim();
  const apiKey = String(env.MEANFLOW_PREVIEW_API_KEY || '').trim();
  const timeoutMs = clampInt(
    env.MEANFLOW_PREVIEW_TIMEOUT_MS,
    MEANFLOW_PREVIEW_DEFAULTS.timeoutMs,
    MEANFLOW_PREVIEW_DEFAULTS.minTimeoutMs,
    MEANFLOW_PREVIEW_DEFAULTS.maxTimeoutMs
  );
  const nfe = clampInt(env.MEANFLOW_PREVIEW_NFE, MEANFLOW_PREVIEW_DEFAULTS.nfe, 1, 4);
  const canaryPct = clampInt(
    env.MEANFLOW_PREVIEW_CANARY_PCT,
    MEANFLOW_PREVIEW_DEFAULTS.canaryPct,
    0,
    100
  );
  const urlSafe = isSafeExternalMeanflowUrl(url, { allowLoopback: Boolean(opts.allowLoopback) });
  return {
    enabled,
    url: urlSafe ? url : '',
    apiKey,
    timeoutMs,
    nfe,
    canaryPct,
    configured: Boolean(enabled && urlSafe),
  };
}

export function shouldRouteToMeanflowCanary(userKey, canaryPct) {
  const pct = clampInt(canaryPct, 0, 0, 100);
  if (pct <= 0) return false;
  if (pct >= 100) return true;
  const hashHex = crypto
    .createHash('sha256')
    .update(String(userKey || 'guest'))
    .digest('hex')
    .slice(0, 8);
  return parseInt(hashHex, 16) % 100 < pct;
}

export function evaluateVtonSafetyPolicy(slots) {
  const flaggedSlots = [];
  if (slots && typeof slots === 'object') {
    for (const [slotKey, item] of Object.entries(slots)) {
      if (!item) continue;
      const text = [slotKey, item?.name, item?.category, item?.sub_category, item?.tags]
        .filter(Boolean)
        .join(' ');
      if (MODESTY_SLOT_KEYS.has(slotKey) || MODESTY_KEYWORD_RE.test(text)) {
        flaggedSlots.push(slotKey);
      }
    }
  }
  const locked = flaggedSlots.length > 0;
  return {
    safetyMode: locked ? 'editorial_modesty_lock' : 'standard',
    flaggedSlots,
    vesflowGuidance: {
      enabled: locked,
      suppressionStrength: locked ? 0.85 : 0,
      editorialDirective: locked
        ? 'Strictly non-explicit mannequin/fashion-lookbook editorial framing; preserve modest coverage and neutral posture.'
        : 'Standard full-body fashion lookbook framing.',
    },
  };
}

function isSafePreviewImageUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  if (s.startsWith('data:image/')) return true;
  try {
    return new URL(s).protocol === 'https:';
  } catch {
    return false;
  }
}

function parseMeanflowPreviewResponse(body, config, latencyMs) {
  const imageUrl = body?.imageUrl || body?.compositeImageUrl || null;
  if (!isSafePreviewImageUrl(imageUrl)) {
    return { ok: false, reason: 'meanflow_invalid_image_url', imageUrl: null, latencyMs };
  }
  return {
    ok: true,
    imageUrl,
    latencyMs,
    nfe: clampInt(body?.nfe, config.nfe, 1, 4),
    model: String(body?.model || `meanflow-fastgen-${config.nfe}nfe`).slice(0, 80),
  };
}

export async function requestMeanflowServerlessPreview(payload, config, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  if (!config.configured || typeof fetchImpl !== 'function') {
    return { ok: false, reason: 'meanflow_not_configured', imageUrl: null, latencyMs: 0 };
  }
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  const headers = { 'Content-Type': 'application/json' };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  try {
    const res = await fetchImpl(config.url, {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: controller.signal,
      body: JSON.stringify({
        slots: payload.slots || {},
        profile: payload.profile || {},
        styleMode: payload.styleMode || 'photorealistic',
        nfe: clampInt(payload.nfe, config.nfe, 1, 4),
        safetyPolicy: payload.safetyPolicy,
      }),
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) return { ok: false, reason: `meanflow_http_${res.status}`, imageUrl: null, latencyMs };
    const body = await res.json();
    return parseMeanflowPreviewResponse(body, config, latencyMs);
  } catch (err) {
    const reason =
      err?.name === 'AbortError' || controller.signal.aborted
        ? 'meanflow_coldstart_timeout'
        : 'meanflow_network_error';
    return { ok: false, reason, imageUrl: null, latencyMs: Date.now() - startedAt };
  } finally {
    clearTimeout(timer);
  }
}

async function tryGeminiFastPreview(params, safetyPolicy, fallbackReason, startedAt, deps) {
  if (typeof deps.geminiFastPreviewImpl !== 'function') return null;
  try {
    const gem = await deps.geminiFastPreviewImpl({
      ...params,
      model: FALLBACK_GEMINI_VTON_MODEL,
      safetyPolicy,
    });
    if (!gem?.ok || !isSafePreviewImageUrl(gem.imageUrl)) return null;
    return {
      ok: true,
      tier: 'fast-preview',
      provider: 'gemini-fast-preview',
      fallbackToFlatLay: false,
      imageUrl: gem.imageUrl,
      latencyMs: Math.max(0, Date.now() - startedAt),
      nfe: null,
      model: gem.model || FALLBACK_GEMINI_VTON_MODEL,
      fallbackReason,
      safetyMode: safetyPolicy.safetyMode,
    };
  } catch {
    return null;
  }
}

export async function synthesizeFastPreviewWithFallback(params, deps = {}) {
  const startedAt = Date.now();
  const config = deps.config || resolveMeanflowPreviewConfig(deps.env || process.env);
  const safetyPolicy = evaluateVtonSafetyPolicy(params?.slots);
  const inCanary =
    config.configured && shouldRouteToMeanflowCanary(params?.userKey, config.canaryPct);
  let fallbackReason = inCanary ? null : 'meanflow_disabled_or_outside_canary';

  if (inCanary) {
    const mf = await requestMeanflowServerlessPreview({ ...params, safetyPolicy }, config, deps);
    if (mf.ok && mf.imageUrl) {
      return {
        ok: true,
        tier: 'fast-preview',
        provider: 'meanflow-preview',
        fallbackToFlatLay: false,
        imageUrl: mf.imageUrl,
        latencyMs: mf.latencyMs,
        nfe: mf.nfe,
        model: mf.model,
        fallbackReason: null,
        safetyMode: safetyPolicy.safetyMode,
      };
    }
    fallbackReason = mf.reason || 'meanflow_failed';
  }

  const gemOutcome = await tryGeminiFastPreview(params, safetyPolicy, fallbackReason, startedAt, deps);
  if (gemOutcome) return gemOutcome;

  return {
    ok: false,
    tier: 'flatlay',
    provider: 'flatlay-lookbook',
    fallbackToFlatLay: true,
    imageUrl: null,
    latencyMs: Math.max(0, Date.now() - startedAt),
    nfe: null,
    model: null,
    fallbackReason: fallbackReason || 'preview_fallback_flatlay',
    safetyMode: safetyPolicy.safetyMode,
  };
}
