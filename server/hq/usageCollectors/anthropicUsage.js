/**
 * Anthropic Admin Usage + Cost API collector (admin key, `sk-ant-admin…`).
 * Cost report `amount` is a decimal string in cents (lowest currency unit), so
 * it is divided by 100. Input tokens include uncached, cache-write and cache-read.
 */
import { collectorWindow, dailyBuckets, decimalAmount, fetchCollectorPages, mergeDailyRows, sumResults, toDay, tokenTotals } from './collectorHttp.js';

const BASE = 'https://api.anthropic.com/v1/organizations';
const API_VERSION = '2023-06-01';

function inputTokens(r) {
  if (!Number.isFinite(r?.uncached_input_tokens)) return null;
  const { cache_read_input_tokens: read = 0, cache_creation: cache = {} } = r;
  if (!cache || typeof cache !== 'object' || Array.isArray(cache)) return null;
  const { ephemeral_5m_input_tokens: short = 0, ephemeral_1h_input_tokens: long = 0 } = cache;
  return [read, short, long].every(Number.isFinite) ? r.uncached_input_tokens + read + short + long : null;
}

export function parseAnthropicUsage(body) {
  return dailyBuckets(body).map((bucket) => ({
    day: toDay(bucket.starting_at), ...tokenTotals(bucket.results, inputTokens),
  }));
}

export function parseAnthropicCost(body) {
  return dailyBuckets(body).map((bucket) => {
    const cents = sumResults(bucket.results, (r) => decimalAmount(r?.amount));
    return { day: toDay(bucket.starting_at), costUsd: cents == null ? null : cents / 100 };
  });
}

export async function collectAnthropicUsage({ adminKey, days = 7, now = new Date(), fetchImpl = fetch }) {
  const { start, limit } = collectorWindow(now, days);
  const startIso = new Date(start).toISOString().slice(0, 10) + 'T00:00:00Z';
  const headers = { 'x-api-key': adminKey, 'anthropic-version': API_VERSION };
  const qs = `starting_at=${encodeURIComponent(startIso)}&bucket_width=1d&limit=${limit}`;
  const [usage, cost] = await Promise.all([
    fetchCollectorPages(fetchImpl, `${BASE}/usage_report/messages?${qs}`, headers, 'Anthropic usage', parseAnthropicUsage),
    fetchCollectorPages(fetchImpl, `${BASE}/cost_report?${qs}`, headers, 'Anthropic cost', parseAnthropicCost),
  ]);
  return mergeDailyRows(usage, cost);
}
