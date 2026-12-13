/**
 * server/meanflowTurnaroundAdapter.js
 * ---------------------------------------------------------------------------
 * Phase 3 Track B: 360° Multi-Angle Turnaround Anchor-Interpolation adapter
 * (`RETA + MeanFlow`, 4-NFE default).
 *
 * Uses 2 high-fidelity keyframe anchors (0° front + 180° back from Gemini Nano
 * Banana 3) to synthesize the remaining 6 intermediate camera angles
 * (45°, 90°, 135°, 225°, 270°, 315°) with strict geometric validation and
 * automatic zero-downtime fallback to the existing 4x2 turnaround sheet path.
 */

import { isSafeExternalMeanflowUrl } from './meanflowPreviewAdapter.js';

export const ANCHOR_ANGLES = Object.freeze([0, 180]);
export const INTERPOLATED_ANGLES = Object.freeze([45, 90, 135, 225, 270, 315]);
export const ALL_TURNAROUND_ANGLES = Object.freeze([0, 45, 90, 135, 180, 225, 270, 315]);

const DEFAULT_TIMEOUT_MS = 4_000;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 12_000;

function clampInt(raw, fallback, min, max) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function isSafeImageRef(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  if (s.startsWith('data:image/')) return true;
  try {
    return new URL(s).protocol === 'https:';
  } catch {
    return false;
  }
}

export function resolveMeanflowTurnaroundConfig(env = process.env, opts = {}) {
  const enabledRaw = String(env.MEANFLOW_TURNAROUND_ENABLED || '').trim().toLowerCase();
  const enabled = enabledRaw === '1' || enabledRaw === 'true';
  const url = String(env.MEANFLOW_TURNAROUND_URL || '').trim();
  const apiKey = String(env.MEANFLOW_TURNAROUND_API_KEY || '').trim();
  const timeoutMs = clampInt(
    env.MEANFLOW_TURNAROUND_TIMEOUT_MS,
    DEFAULT_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS
  );
  const nfe = clampInt(env.MEANFLOW_TURNAROUND_NFE, 4, 1, 4);
  const urlSafe = isSafeExternalMeanflowUrl(url, { allowLoopback: Boolean(opts.allowLoopback) });
  return {
    enabled,
    url: urlSafe ? url : '',
    apiKey,
    timeoutMs,
    nfe,
    configured: Boolean(enabled && urlSafe),
  };
}

export function validateAnchorSlices(anchors) {
  if (!anchors || typeof anchors !== 'object') {
    return { ok: false, reason: 'missing_anchors' };
  }
  const front = anchors[0] ?? anchors['0'];
  const back = anchors[180] ?? anchors['180'];
  if (!isSafeImageRef(front) || !isSafeImageRef(back)) {
    return { ok: false, reason: 'invalid_anchor_images' };
  }
  return { ok: true, front: String(front), back: String(back) };
}

function mergeValidatedInterpolatedAngles(front, back, rawSlices) {
  if (!rawSlices || typeof rawSlices !== 'object') return null;
  /** @type {Record<number, string>} */
  const merged = { 0: front, 180: back };
  for (const deg of INTERPOLATED_ANGLES) {
    const candidate = rawSlices[deg] ?? rawSlices[String(deg)];
    if (!isSafeImageRef(candidate)) return null;
    merged[deg] = String(candidate);
  }
  return merged;
}

function buildTurnaroundFallback(reason, latencyMs = 0) {
  return {
    ok: false,
    provider: 'gemini-vton',
    fallbackToGeminiSheet: true,
    reason,
    angleSlices: null,
    latencyMs,
  };
}

function buildTurnaroundRequestPayload(anchorCheck, params, config) {
  return {
    anchorFront: anchorCheck.front,
    anchorBack: anchorCheck.back,
    targetAngles: INTERPOLATED_ANGLES,
    styleMode: params?.styleMode || 'photorealistic',
    nfe: clampInt(params?.nfe, config.nfe, 1, 4),
    safetyPolicy: params?.safetyPolicy || null,
  };
}

export async function interpolateTurnaroundAnglesWithMeanflow(params, deps = {}) {
  const config = deps.config || resolveMeanflowTurnaroundConfig(deps.env || process.env);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  if (!config.configured || typeof fetchImpl !== 'function') {
    return buildTurnaroundFallback('meanflow_turnaround_not_configured');
  }
  const anchorCheck = validateAnchorSlices(params?.anchors);
  if (!anchorCheck.ok) return buildTurnaroundFallback(anchorCheck.reason);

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
      body: JSON.stringify(buildTurnaroundRequestPayload(anchorCheck, params, config)),
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) return buildTurnaroundFallback(`meanflow_turnaround_http_${res.status}`, latencyMs);
    const body = await res.json().catch(() => ({}));
    const merged = mergeValidatedInterpolatedAngles(anchorCheck.front, anchorCheck.back, body?.angleSlices);
    if (!merged) return buildTurnaroundFallback('meanflow_turnaround_incomplete_angles', latencyMs);
    return {
      ok: true,
      provider: 'meanflow-turnaround',
      fallbackToGeminiSheet: false,
      reason: null,
      angleSlices: merged,
      nfe: clampInt(body?.nfe, config.nfe, 1, 4),
      latencyMs,
    };
  } catch (err) {
    const reason = err?.name === 'AbortError' ? 'meanflow_turnaround_timeout' : 'meanflow_turnaround_error';
    return buildTurnaroundFallback(reason, Date.now() - startedAt);
  } finally {
    clearTimeout(timer);
  }
}
