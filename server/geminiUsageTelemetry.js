/**
 * server/geminiUsageTelemetry.js
 * ---------------------------------------------------------------------------
 * Bounded, privacy-safe token & prompt-cache observability for server-side
 * Gemini `generateContent` calls.
 *
 * Strictly records numeric counters and short feature/model labels only —
 * NEVER logs prompts, replies, user identifiers, or API keys.
 */

import { trackGeminiCost } from './geminiCostLedger.js';

const MAX_BUCKETS = 128;

/** @type {Map<string, { feature: string, model: string, calls: number, promptTokens: number, cachedTokens: number, outputTokens: number, thoughtTokens: number, totalTokens: number, lastAt: string }>} */
const buckets = new Map();

function nonNegInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Image-modality output tokens (billed separately from text) from `candidatesTokensDetails`. */
function imageOutputTokensOf(meta) {
  const details = Array.isArray(meta?.candidatesTokensDetails) ? meta.candidatesTokensDetails : [];
  return details
    .filter((d) => typeof d?.modality === 'string' && d.modality.toUpperCase() === 'IMAGE')
    .reduce((sum, d) => sum + nonNegInt(d?.tokenCount), 0);
}

function sanitizeLabel(value, fallback) {
  const clean = String(value ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._:/-]/g, '_')
    .slice(0, 64);
  return clean || fallback;
}

/**
 * Extracts normalized token/cache metadata from either REST or `@google/genai`
 * `generateContent` responses. Returns `null` when `usageMetadata` is absent.
 *
 * @param {any} response
 */
export function extractGeminiUsage(response) {
  const meta = response?.usageMetadata;
  if (!meta || typeof meta !== 'object') return null;
  const promptTokens = nonNegInt(meta.promptTokenCount);
  const cachedTokens = nonNegInt(meta.cachedContentTokenCount);
  const outputTokens = nonNegInt(meta.candidatesTokenCount);
  const thoughtTokens = nonNegInt(meta.thoughtsTokenCount);
  const imageOutputTokens = Math.min(outputTokens, imageOutputTokensOf(meta));
  const rawTotal = nonNegInt(meta.totalTokenCount);
  const totalTokens = rawTotal > 0 ? rawTotal : promptTokens + outputTokens + thoughtTokens;
  const cacheHitRatio =
    promptTokens > 0 ? Math.min(1, Math.round((cachedTokens / promptTokens) * 1000) / 1000) : 0;
  return {
    promptTokens,
    cachedTokens,
    outputTokens,
    thoughtTokens,
    imageOutputTokens,
    totalTokens,
    cacheHitRatio,
  };
}

/**
 * Updates bounded in-memory counters and emits a single redacted JSON log line
 * (suppressed under `NODE_ENV === 'test'` unless an explicit `logger` is passed).
 *
 * @param {{ feature: string, model: string, response: any, logger?: ((line: string) => void) | null }} params
 */
export function recordGeminiUsage({ feature, model, response, logger = null }) {
  const usage = extractGeminiUsage(response);
  if (!usage) return null;

  const cleanFeature = sanitizeLabel(feature, 'unknown');
  const cleanModel = sanitizeLabel(model, 'unknown');
  const key = `${cleanFeature}::${cleanModel}`;
  const now = new Date().toISOString();

  const existing = buckets.get(key);
  if (existing) {
    existing.calls += 1;
    existing.promptTokens += usage.promptTokens;
    existing.cachedTokens += usage.cachedTokens;
    existing.outputTokens += usage.outputTokens;
    existing.thoughtTokens += usage.thoughtTokens;
    existing.totalTokens += usage.totalTokens;
    existing.lastAt = now;
  } else {
    if (buckets.size >= MAX_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) buckets.delete(oldestKey);
    }
    buckets.set(key, {
      feature: cleanFeature,
      model: cleanModel,
      calls: 1,
      promptTokens: usage.promptTokens,
      cachedTokens: usage.cachedTokens,
      outputTokens: usage.outputTokens,
      thoughtTokens: usage.thoughtTokens,
      totalTokens: usage.totalTokens,
      lastAt: now,
    });
  }

  const event = {
    type: 'gemini_usage',
    feature: cleanFeature,
    model: cleanModel,
    ...usage,
    at: now,
  };
  // Month-to-date cost ledger + cap watch: queued, never throws into the caller.
  trackGeminiCost(event);
  if (typeof logger === 'function') {
    logger(JSON.stringify(event));
  } else if (process.env.NODE_ENV !== 'test') {
    process.stdout.write(`${JSON.stringify(event)}\n`);
  }
  return event;
}

/**
 * Returns an immutable snapshot of aggregated Gemini token/cache counters.
 */
export function getGeminiUsageSnapshot() {
  const rows = [...buckets.values()].map((row) => ({
    ...row,
    cacheHitRatio:
      row.promptTokens > 0
        ? Math.min(1, Math.round((row.cachedTokens / row.promptTokens) * 1000) / 1000)
        : 0,
  }));
  const totals = rows.reduce(
    (acc, row) => ({
      calls: acc.calls + row.calls,
      promptTokens: acc.promptTokens + row.promptTokens,
      cachedTokens: acc.cachedTokens + row.cachedTokens,
      outputTokens: acc.outputTokens + row.outputTokens,
      thoughtTokens: acc.thoughtTokens + row.thoughtTokens,
      totalTokens: acc.totalTokens + row.totalTokens,
    }),
    { calls: 0, promptTokens: 0, cachedTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 }
  );
  return Object.freeze({
    totals: Object.freeze({
      ...totals,
      cacheHitRatio:
        totals.promptTokens > 0
          ? Math.min(1, Math.round((totals.cachedTokens / totals.promptTokens) * 1000) / 1000)
          : 0,
    }),
    buckets: Object.freeze(rows.map((r) => Object.freeze(r))),
  });
}

export function resetGeminiUsageSnapshot() {
  buckets.clear();
}
