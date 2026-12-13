#!/usr/bin/env node
/**
 * scripts/benchmark-vton-providers.mjs
 * ---------------------------------------------------------------------------
 * Phase 1 Offline PoC Benchmark Harness & Go/No-Go Evaluator for Ainventory
 * 50-garment wardrobe benchmarking (`meanflow-preview` 2-4 NFE vs `gemini-vton`).
 *
 * Usage:
 *   node scripts/benchmark-vton-providers.mjs --mode=mock
 *   node scripts/benchmark-vton-providers.mjs --mode=live --endpoint=https://<serverless-gpu>/predict
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computePercentile } from '../server/vtonTelemetryService.js';
import {
  evaluateVtonSafetyPolicy,
  isSafeExternalMeanflowUrl,
} from '../server/meanflowPreviewAdapter.js';

export const PHASE1_POC_GO_GATE = Object.freeze({
  benchmarkGarmentCount: 50,
  maxP95LatencyMs: 1_000,
  minCategoryColorMatchRate: 0.85,
  maxErrorRate: 0.01,
});

const LIVE_SAMPLE_TIMEOUT_MS = 2_500;

const GARMENT_ARCHETYPES = Object.freeze([
  { slot: 'top', category: 'shirt', colors: ['ivory', 'sky_blue', 'charcoal', 'olive', 'black'] },
  { slot: 'top_mid', category: 'knit', colors: ['cream', 'camel', 'navy', 'oatmeal', 'grey'] },
  { slot: 'bottom', category: 'slacks', colors: ['charcoal', 'black', 'beige', 'denim', 'taupe'] },
  { slot: 'outer', category: 'coat', colors: ['camel', 'black', 'espresso', 'slate', 'khaki'] },
  { slot: 'onepiece', category: 'dress', colors: ['ivory', 'obsidian', 'sage', 'sand', 'navy'] },
]);

export function buildSynthetic50GarmentWardrobe() {
  const wardrobe = [];
  let id = 1;
  for (let round = 0; round < 2; round += 1) {
    for (const arch of GARMENT_ARCHETYPES) {
      for (const color of arch.colors) {
        wardrobe.push({
          id,
          slot: arch.slot,
          category: arch.category,
          color,
          name: `${color}_${arch.category}_${id}`,
        });
        id += 1;
      }
    }
  }
  return wardrobe;
}

export function evaluatePhase1PocBenchmark(samples) {
  const list = Array.isArray(samples) ? samples : [];
  const latencies = [];
  let okCount = 0;
  let matchedCount = 0;

  for (const s of list) {
    if (s?.ok) {
      okCount += 1;
      if (Number.isFinite(Number(s.latencyMs))) latencies.push(Number(s.latencyMs));
      if (s.categoryColorMatched === true) matchedCount += 1;
    }
  }

  const total = list.length;
  const p50Ms = Math.round(computePercentile(latencies, 50));
  const p95Ms = Math.round(computePercentile(latencies, 95));
  const errorRate = total > 0 ? Number(((total - okCount) / total).toFixed(4)) : 1;
  const matchRate = okCount > 0 ? Number((matchedCount / okCount).toFixed(4)) : 0;

  const blockers = [];
  if (total < PHASE1_POC_GO_GATE.benchmarkGarmentCount) {
    blockers.push(`sample_count_below_${PHASE1_POC_GO_GATE.benchmarkGarmentCount}`);
  }
  if (p95Ms >= PHASE1_POC_GO_GATE.maxP95LatencyMs) {
    blockers.push(`p95_latency_${p95Ms}ms_exceeds_${PHASE1_POC_GO_GATE.maxP95LatencyMs}ms`);
  }
  if (matchRate < PHASE1_POC_GO_GATE.minCategoryColorMatchRate) {
    blockers.push(`match_rate_${matchRate}_below_${PHASE1_POC_GO_GATE.minCategoryColorMatchRate}`);
  }
  if (errorRate >= PHASE1_POC_GO_GATE.maxErrorRate) {
    blockers.push(`error_rate_${errorRate}_exceeds_${PHASE1_POC_GO_GATE.maxErrorRate}`);
  }

  return {
    totalSamples: total,
    okCount,
    p50Ms,
    p95Ms,
    errorRate,
    categoryColorMatchRate: matchRate,
    phase2Ready: blockers.length === 0,
    blockers,
  };
}

async function benchmarkLiveSample(item, { endpoint, nfe, apiKey, timeoutMs }) {
  const slots = { [item.slot]: item };
  const safetyPolicy = evaluateVtonSafetyPolicy(slots);
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: controller.signal,
      body: JSON.stringify({ slots, nfe, safetyPolicy }),
    });
    const body = await res.json().catch(() => ({}));
    return {
      id: item.id,
      ok: Boolean(res.ok && body?.imageUrl),
      latencyMs: Date.now() - startedAt,
      categoryColorMatched: body?.categoryColorMatched === true,
    };
  } catch {
    return {
      id: item.id,
      ok: false,
      latencyMs: Date.now() - startedAt,
      categoryColorMatched: false,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runOfflineBenchmark({
  mode = 'mock',
  endpoint = '',
  nfe = 4,
  apiKey = process.env.MEANFLOW_PREVIEW_API_KEY || '',
  timeoutMs = LIVE_SAMPLE_TIMEOUT_MS,
} = {}) {
  const wardrobe = buildSynthetic50GarmentWardrobe();
  const samples = [];

  if (mode === 'live') {
    if (!isSafeExternalMeanflowUrl(endpoint)) {
      throw new Error('Live benchmark requires a valid public HTTPS --endpoint URL.');
    }
    for (const item of wardrobe) {
      samples.push(await benchmarkLiveSample(item, { endpoint, nfe, apiKey, timeoutMs }));
    }
  } else {
    for (const item of wardrobe) {
      samples.push({
        id: item.id,
        ok: true,
        latencyMs: 360 + ((item.id * 37) % 420),
        categoryColorMatched: item.id % 11 !== 0,
      });
    }
  }

  return {
    mode,
    simulated: mode !== 'live',
    nfe,
    summary: evaluatePhase1PocBenchmark(samples),
  };
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCli) {
  const modeArg = process.argv.find((a) => a.startsWith('--mode='))?.split('=')[1] || 'mock';
  const endpointArg = process.argv.find((a) => a.startsWith('--endpoint='))?.split('=')[1] || '';
  const nfeArg = Number(process.argv.find((a) => a.startsWith('--nfe='))?.split('=')[1] || 4);
  const report = await runOfflineBenchmark({ mode: modeArg, endpoint: endpointArg, nfe: nfeArg });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
