/**
 * Anthropic Admin Usage + Cost API collector (admin key, `sk-ant-admin…`).
 * Cost report `amount` is a decimal string in cents (lowest currency unit), so
 * it is divided by 100. Input tokens include uncached, cache-write and cache-read.
 */
import { collectorWindow, dailyBuckets, fetchCollectorPages, mergeDailyRows, toDay } from './collectorHttp.js';

const BASE = 'https://api.anthropic.com/v1/organizations';
const API_VERSION = '2023-06-01';

function inputTokens(r) {
  const cacheCreation = r?.cache_creation || {};
  return (
    Number(r?.uncached_input_tokens || 0) +
    Number(r?.cache_read_input_tokens || 0) +
    Number(cacheCreation.ephemeral_5m_input_tokens || 0) +
    Number(cacheCreation.ephemeral_1h_input_tokens || 0)
  );
}

export function parseAnthropicUsage(body) {
  return dailyBuckets(body).map((bucket) => {
    const { results } = bucket;
    return {
      day: toDay(bucket.starting_at),
      tokensIn: results.reduce((s, r) => s + inputTokens(r), 0),
      tokensOut: results.reduce((s, r) => s + Number(r?.output_tokens || 0), 0),
    };
  });
}

export function parseAnthropicCost(body) {
  return dailyBuckets(body).map((bucket) => {
    const { results } = bucket;
    const cents = results.reduce((s, r) => s + Number(r?.amount || 0), 0);
    return { day: toDay(bucket.starting_at), costUsd: cents / 100 };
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
