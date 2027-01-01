/**
 * OpenAI organization Usage + Costs API collector (admin key, `sk-admin-…`).
 * Returns one row per UTC day: tokens from /usage/completions, USD from /costs.
 */
import { collectorWindow, dailyBuckets, fetchCollectorPages, mergeDailyRows, toDay } from './collectorHttp.js';

const BASE = 'https://api.openai.com/v1/organization';

export function parseOpenAiCompletionsUsage(body) {
  return dailyBuckets(body).map((bucket) => {
    const { results } = bucket;
    return {
      day: toDay(Number(bucket.start_time)),
      tokensIn: results.reduce((s, r) => s + Number(r?.input_tokens || 0), 0),
      tokensOut: results.reduce((s, r) => s + Number(r?.output_tokens || 0), 0),
    };
  });
}

export function parseOpenAiCosts(body) {
  return dailyBuckets(body).map((bucket) => {
    const { results } = bucket;
    return { day: toDay(Number(bucket.start_time)), costUsd: results.reduce((s, r) => s + Number(r?.amount?.value || 0), 0) };
  });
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
