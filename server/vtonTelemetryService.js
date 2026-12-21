/**
 * server/vtonTelemetryService.js
 * ---------------------------------------------------------------------------
 * Phase 0 MeanFlow Go/No-Go telemetry & 2-Tier VTON (explore preview vs final
 * 360° synthesis) metrics aggregator backed by `ai_usage_logs` with a cached
 * DDL guard and an in-memory ring buffer fallback.
 */

import { ensureAiQuotaTable } from './aiQuotaService.js';

export const VTON_TELEMETRY_FEATURES = Object.freeze({
  preview: 'vton_preview_telemetry',
  finalize: 'vton_finalize_telemetry',
});

export const PHASE0_GO_GATE = Object.freeze({
  minExploreToFinalizeRatio: 3.0,
  minProjectedMonthlyCalls: 30_000,
  maxPreviewP95Ms: 1_500,
});

const MAX_MEMORY_EVENTS = 500;
const MAX_TELEMETRY_QUERY_ROWS = 50_000;
const memoryTelemetryEvents = [];
/** @type {WeakSet<object>} */
const initializedTelemetryDbs = new WeakSet();

async function ensureTelemetryTableOnce(targetDb) {
  if (!targetDb || typeof targetDb.exec !== 'function') return;
  if (initializedTelemetryDbs.has(targetDb)) return;
  await ensureAiQuotaTable(targetDb);
  initializedTelemetryDbs.add(targetDb);
}

function parseSafeMeta(rawMeta) {
  if (!rawMeta) return {};
  if (typeof rawMeta === 'object') return rawMeta;
  try {
    const parsed = JSON.parse(String(rawMeta));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function computePercentile(values, pct) {
  const nums = (Array.isArray(values) ? values : [])
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  if (nums.length === 0) return 0;
  const rank = Math.ceil((Math.max(0, Math.min(100, pct)) / 100) * nums.length) - 1;
  return nums[Math.max(0, Math.min(nums.length - 1, rank))];
}

export function evaluatePhase0GoGate({ exploreToFinalizeRatio, projectedMonthlyPreviewCalls }) {
  const blockers = [];
  if (exploreToFinalizeRatio < PHASE0_GO_GATE.minExploreToFinalizeRatio) {
    blockers.push(`explore_to_finalize_ratio_below_${PHASE0_GO_GATE.minExploreToFinalizeRatio}`);
  }
  if (projectedMonthlyPreviewCalls < PHASE0_GO_GATE.minProjectedMonthlyCalls) {
    blockers.push(
      `projected_monthly_preview_calls_below_${PHASE0_GO_GATE.minProjectedMonthlyCalls}`
    );
  }
  return { phase1Ready: blockers.length === 0, blockers };
}

function tallyTelemetryRows(records, { excludeGuestRows = false } = {}) {
  const previewLatencies = [];
  const finalizeLatencies = [];
  /** @type {Record<string, number>} */
  const providers = {};
  let totalPreviewCalls = 0;
  let totalFinalizeCalls = 0;
  let retriedCount = 0;

  for (const row of Array.isArray(records) ? records : []) {
    if (excludeGuestRows && String(row?.user_id ?? '') === '0') continue;
    const feature = String(row?.feature || '').trim();
    const meta = parseSafeMeta(row?.meta ?? row?.meta_json);
    const isPreview =
      feature === VTON_TELEMETRY_FEATURES.preview || feature === 'vton_preview';
    const isFinalize =
      feature === VTON_TELEMETRY_FEATURES.finalize || feature === 'vton_synthesize';
    if (!isPreview && !isFinalize) continue;

    const provider = String(
      meta.provider || (isPreview ? 'flatlay-lookbook' : 'gemini-vton')
    );
    const latencyMs = Number(meta.latencyMs);
    if (meta.retried) retriedCount += 1;
    providers[provider] = (providers[provider] || 0) + 1;

    if (isPreview) {
      totalPreviewCalls += 1;
      if (Number.isFinite(latencyMs) && latencyMs >= 0) previewLatencies.push(latencyMs);
    } else {
      totalFinalizeCalls += 1;
      if (Number.isFinite(latencyMs) && latencyMs >= 0) finalizeLatencies.push(latencyMs);
    }
  }
  return {
    previewLatencies,
    finalizeLatencies,
    providers,
    totalPreviewCalls,
    totalFinalizeCalls,
    retriedCount,
  };
}

export function summarizeVtonTelemetryRecords(
  records,
  { windowDays = 30, excludeGuestRows = false } = {}
) {
  const safeDays = Math.max(1, Math.min(90, Math.round(Number(windowDays) || 30)));
  const stats = tallyTelemetryRows(records, { excludeGuestRows });
  const totalCalls = stats.totalPreviewCalls + stats.totalFinalizeCalls;
  const exploreToFinalizeRatio =
    stats.totalFinalizeCalls > 0
      ? Number((stats.totalPreviewCalls / stats.totalFinalizeCalls).toFixed(2))
      : stats.totalPreviewCalls > 0
        ? Number(stats.totalPreviewCalls.toFixed(2))
        : 0;
  const projectedMonthlyPreviewCalls = Math.round((stats.totalPreviewCalls / safeDays) * 30);
  const gate = evaluatePhase0GoGate({ exploreToFinalizeRatio, projectedMonthlyPreviewCalls });

  return {
    windowDays: safeDays,
    totalPreviewCalls: stats.totalPreviewCalls,
    totalFinalizeCalls: stats.totalFinalizeCalls,
    exploreToFinalizeRatio,
    projectedMonthlyPreviewCalls,
    previewP50Ms: Math.round(computePercentile(stats.previewLatencies, 50)),
    previewP95Ms: Math.round(computePercentile(stats.previewLatencies, 95)),
    finalizeP95Ms: Math.round(computePercentile(stats.finalizeLatencies, 95)),
    retryRate: totalCalls > 0 ? Number((stats.retriedCount / totalCalls).toFixed(4)) : 0,
    providers: stats.providers,
    phase1Ready: gate.phase1Ready,
    blockers: gate.blockers,
  };
}

function pushMemoryEvent(record) {
  memoryTelemetryEvents.push(record);
  if (memoryTelemetryEvents.length > MAX_MEMORY_EVENTS) {
    memoryTelemetryEvents.splice(0, memoryTelemetryEvents.length - MAX_MEMORY_EVENTS);
  }
}

/**
 * Drops a deleted account's events from the in-memory telemetry buffer
 * (the DB copy lives in ai_usage_logs and is erased by the account purge).
 */
export function forgetVtonTelemetryUser(userId) {
  const target = String(userId ?? '');
  if (!target || target === '0') return 0;
  const kept = memoryTelemetryEvents.filter((row) => String(row?.user_id ?? '') !== target);
  const removed = memoryTelemetryEvents.length - kept.length;
  if (removed > 0) memoryTelemetryEvents.splice(0, memoryTelemetryEvents.length, ...kept);
  return removed;
}

export async function recordVtonTelemetryEvent(targetDb, event) {
  const feature =
    event?.feature === VTON_TELEMETRY_FEATURES.preview
      ? VTON_TELEMETRY_FEATURES.preview
      : VTON_TELEMETRY_FEATURES.finalize;
  const userId = Number(event?.userId) > 0 ? Number(event.userId) : 0;
  const createdAt = new Date().toISOString();
  const meta = {
    provider: String(event?.provider || 'flatlay-lookbook').slice(0, 64),
    tier: String(event?.tier || 'flatlay').slice(0, 32),
    latencyMs: Math.max(0, Math.round(Number(event?.latencyMs) || 0)),
    nfe: Number.isFinite(Number(event?.nfe)) ? Number(event.nfe) : null,
    retried: Boolean(event?.retried),
    fallbackReason: event?.fallbackReason ? String(event.fallbackReason).slice(0, 120) : null,
    safetyMode: String(event?.safetyMode || 'standard').slice(0, 40),
  };

  pushMemoryEvent({ feature, user_id: String(userId), meta, created_at: createdAt });

  if (!targetDb || typeof targetDb.prepare !== 'function') {
    return { recorded: true, persisted: false };
  }
  try {
    await ensureTelemetryTableOnce(targetDb);
    await targetDb
      .prepare(
        `INSERT INTO ai_usage_logs (user_id, feature, units, status, meta_json, created_at)
         VALUES (?, ?, 0, 'telemetry', ?, ?)`
      )
      .run(String(userId), feature, JSON.stringify(meta), createdAt);
    return { recorded: true, persisted: true };
  } catch {
    return { recorded: true, persisted: false };
  }
}

export async function summarizeVtonPhase0Metrics(targetDb, { windowDays = 30 } = {}) {
  const safeDays = Math.max(1, Math.min(90, Math.round(Number(windowDays) || 30)));
  const sinceIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000).toISOString();

  if (targetDb && typeof targetDb.prepare === 'function') {
    try {
      await ensureTelemetryTableOnce(targetDb);
      const rows = await targetDb
        .prepare(
          `SELECT user_id, feature, meta_json, created_at
           FROM ai_usage_logs
           WHERE feature IN (?, ?) AND status = 'telemetry' AND user_id <> '0' AND created_at >= ?
           ORDER BY created_at DESC
           LIMIT ?`
        )
        .all(
          VTON_TELEMETRY_FEATURES.preview,
          VTON_TELEMETRY_FEATURES.finalize,
          sinceIso,
          MAX_TELEMETRY_QUERY_ROWS
        );
      if (Array.isArray(rows)) {
        return summarizeVtonTelemetryRecords(rows, { windowDays: safeDays, excludeGuestRows: true });
      }
    } catch {
      // Fall back to in-memory ring buffer if DB read fails transiently
    }
  }

  const recentMemory = memoryTelemetryEvents.filter((ev) => ev.created_at >= sinceIso);
  return summarizeVtonTelemetryRecords(recentMemory, {
    windowDays: safeDays,
    excludeGuestRows: true,
  });
}
