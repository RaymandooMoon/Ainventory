/**
 * OpenAI organization Usage + Costs API collector (admin key, `sk-admin-…`).
 * Returns one row per UTC day: tokens from /usage/completions, USD from /costs.
 */
import { collectorWindow, dailyBuckets, decimalAmount, fetchCollectorPages, mergeDailyRows, sumResults, toDay, tokenTotals } from './collectorHttp.js';

const BASE = 'https://api.openai.com/v1/organization';

export function parseOpenAiCompletionsUsage(body) {
  return dailyBuckets(body).map((bucket) => ({
    day: toDay(Number(bucket.start_time)),
    ...tokenTotals(bucket.results, (r) => r?.input_tokens),
  }));
}

export function parseOpenAiCosts(body) {
  return dailyBuckets(body).map((bucket) => ({
    day: toDay(Number(bucket.start_time)), costUsd: sumResults(bucket.results, (r) => decimalAmount(r?.amount?.value)),
  }));
}

export async function collectOpenAiUsage({ adminKey, days = 7, now = new Date(), fetchImpl = fetch }) {
  const { start, limit } = collectorWindow(now, days);
  const headers = { Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
  const qs = `start_time=${start / 1000}&bucket_width=1d&limit=${limit}`;
  const [usage, costs] = await Promise.all([
    fetchCollectorPages(fetchImpl, `${BASE}/usage/completions?${qs}`, headers, 'OpenAI usage', parseOpenAiCompletionsUsage),
    fetchCollectorPages(fetchImpl, `${BASE}/costs?${qs}`, headers, 'OpenAI costs', parseOpenAiCosts),
  ]);
  return mergeDailyRows(usage, costs);
}
