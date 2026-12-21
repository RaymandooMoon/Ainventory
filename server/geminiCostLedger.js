/**
 * server/geminiCostLedger.js
 * ---------------------------------------------------------------------------
 * Month-to-date Gemini cost ledger and monthly budget watch.
 *
 * `recordGeminiUsage` (geminiUsageTelemetry.js) hands every call's token counts
 * here. This module:
 *   1. estimates USD from geminiCostPriceTable.js (estimates, not billing data),
 *   2. accumulates per (UTC month, feature, model) in `gemini_cost_monthly`
 *      (in memory only until `configureGeminiCostLedger({ db })` runs),
 *   3. alerts once per month at 80% and once at 100% of GEMINI_MONTHLY_CAP_USD
 *      (default 200), deduplicated across instances by `gemini_cost_alerts`.
 *
 * Contract with the request path: `trackGeminiCost` never throws, never awaits
 * the database in the caller, and drops work when the queue is backed up.
 * Only numeric counters and short feature/model labels are stored.
 */

import { estimateGeminiCostUsd, GEMINI_PRICE_TABLE } from './geminiCostPriceTable.js';
import { resolveOpsAlertRecipient } from './opsAlertRecipient.js';

export const DEFAULT_GEMINI_MONTHLY_CAP_USD = 200;
export const GEMINI_CAP_WARN_RATIO = 0.8;
const MAX_PENDING_WRITES = 500;
const MAX_MEMORY_ROWS = 256;

/** @typedef {'warn_80' | 'cap_100'} GeminiCapLevel */
/** @typedef {{ level: GeminiCapLevel, month: string, costUsd: number, capUsd: number, topFeatures: Array<{ feature: string, costUsd: number }>, env: Record<string, any>, now: Date }} GeminiCapAlert */

const state = {
  /** @type {any} */ db: null,
  /** @type {Record<string, any>} */ env: process.env,
  /** @type {(alert: GeminiCapAlert) => Promise<any>} */ notify: defaultGeminiCapNotifier,
  /** @type {() => Date} */ now: () => new Date(),
  /** @type {Promise<void>} */ queue: Promise.resolve(),
  pending: 0,
  dropped: 0,
  failures: 0,
  tablesReady: false,
  /** @type {Map<string, any>} key: month::feature::model */ memory: new Map(),
  /** @type {Set<string>} month::level already claimed by this instance */ alerted: new Set(),
};

export function monthKeyUtc(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

export function resolveGeminiMonthlyCapUsd(env = process.env) {
  const raw = Number(String(env?.GEMINI_MONTHLY_CAP_USD ?? '').trim());
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_GEMINI_MONTHLY_CAP_USD;
}

/** Level reached by `costUsd` against `capUsd`, or null below 80%. */
export function geminiCapLevel(costUsd, capUsd) {
  if (!(capUsd > 0)) return null;
  const ratio = costUsd / capUsd + 1e-9; // tolerate float error at exact thresholds
  if (ratio >= 1) return 'cap_100';
  if (ratio >= GEMINI_CAP_WARN_RATIO) return 'warn_80';
  return null;
}

/**
 * Wires the ledger to the app database (called once from server/api.js).
 * @param {{ db?: any, env?: Record<string, any>, notify?: (alert: GeminiCapAlert) => Promise<any>, now?: () => Date }} [options]
 */
export function configureGeminiCostLedger({ db = null, env = process.env, notify, now } = {}) {
  state.db = db;
  state.env = env;
  state.notify = typeof notify === 'function' ? notify : defaultGeminiCapNotifier;
  state.now = typeof now === 'function' ? now : () => new Date();
  state.tablesReady = false;
  state.alerted.clear();
}

/** Test helper: forget all state and detach the database. */
export function resetGeminiCostLedger() {
  configureGeminiCostLedger({});
  state.queue = Promise.resolve();
  state.pending = 0;
  state.dropped = 0;
  state.failures = 0;
  state.memory.clear();
}

/** Resolves once every queued write and cap check has finished. */
export function flushGeminiCostLedger() {
  return state.queue;
}

export async function ensureGeminiCostTables(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS gemini_cost_monthly (
      month TEXT NOT NULL,
      feature TEXT NOT NULL,
      model TEXT NOT NULL,
      calls BIGINT NOT NULL DEFAULT 0,
      prompt_tokens BIGINT NOT NULL DEFAULT 0,
      cached_tokens BIGINT NOT NULL DEFAULT 0,
      output_tokens BIGINT NOT NULL DEFAULT 0,
      thought_tokens BIGINT NOT NULL DEFAULT 0,
      image_output_tokens BIGINT NOT NULL DEFAULT 0,
      cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      priced INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (month, feature, model)
    );
    CREATE TABLE IF NOT EXISTS gemini_cost_alerts (
      month TEXT NOT NULL,
      level TEXT NOT NULL,
      cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      cap_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (month, level)
    );
  `);
}

function toRow(event, now) {
  const { costUsd, priced } = estimateGeminiCostUsd(event, event.model);
  return {
    month: monthKeyUtc(now),
    feature: String(event.feature || 'unknown'),
    model: String(event.model || 'unknown'),
    calls: 1,
    promptTokens: Number(event.promptTokens) || 0,
    cachedTokens: Number(event.cachedTokens) || 0,
    outputTokens: Number(event.outputTokens) || 0,
    thoughtTokens: Number(event.thoughtTokens) || 0,
    imageOutputTokens: Number(event.imageOutputTokens) || 0,
    costUsd,
    priced,
  };
}

function addToMemory(row) {
  const key = `${row.month}::${row.feature}::${row.model}`;
  const prev = state.memory.get(key);
  if (!prev && state.memory.size >= MAX_MEMORY_ROWS) {
    const oldest = state.memory.keys().next().value;
    if (oldest !== undefined) state.memory.delete(oldest);
  }
  state.memory.set(
    key,
    prev
      ? {
          ...prev,
          calls: prev.calls + 1,
          promptTokens: prev.promptTokens + row.promptTokens,
          cachedTokens: prev.cachedTokens + row.cachedTokens,
          outputTokens: prev.outputTokens + row.outputTokens,
          thoughtTokens: prev.thoughtTokens + row.thoughtTokens,
          imageOutputTokens: prev.imageOutputTokens + row.imageOutputTokens,
          costUsd: Math.round((prev.costUsd + row.costUsd) * 1e6) / 1e6,
          priced: prev.priced && row.priced,
        }
      : row
  );
}

async function persistRow(db, row, nowIso) {
  if (!state.tablesReady) {
    await ensureGeminiCostTables(db);
    state.tablesReady = true;
  }
  await db
    .prepare(
      `INSERT INTO gemini_cost_monthly (month, feature, model, calls, prompt_tokens, cached_tokens, output_tokens, thought_tokens, image_output_tokens, cost_usd, priced, updated_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (month, feature, model) DO UPDATE SET
         calls = gemini_cost_monthly.calls + 1,
         prompt_tokens = gemini_cost_monthly.prompt_tokens + excluded.prompt_tokens,
         cached_tokens = gemini_cost_monthly.cached_tokens + excluded.cached_tokens,
         output_tokens = gemini_cost_monthly.output_tokens + excluded.output_tokens,
         thought_tokens = gemini_cost_monthly.thought_tokens + excluded.thought_tokens,
         image_output_tokens = gemini_cost_monthly.image_output_tokens + excluded.image_output_tokens,
         cost_usd = gemini_cost_monthly.cost_usd + excluded.cost_usd,
         priced = CASE WHEN excluded.priced = 0 THEN 0 ELSE gemini_cost_monthly.priced END,
         updated_at = excluded.updated_at`
    )
    .run(
      row.month,
      row.feature,
      row.model,
      row.promptTokens,
      row.cachedTokens,
      row.outputTokens,
      row.thoughtTokens,
      row.imageOutputTokens,
      row.costUsd,
      row.priced ? 1 : 0,
      nowIso
    );
}

async function readMonthRows(db, month) {
  if (!db) {
    return [...state.memory.values()].filter((r) => r.month === month);
  }
  if (!state.tablesReady) {
    await ensureGeminiCostTables(db);
    state.tablesReady = true;
  }
  const rows = await db
    .prepare(
      `SELECT feature, model, calls, prompt_tokens, cached_tokens, output_tokens, thought_tokens, image_output_tokens, cost_usd, priced
       FROM gemini_cost_monthly WHERE month = ?`
    )
    .all(month);
  return rows.map((r) => ({
    month,
    feature: String(r.feature),
    model: String(r.model),
    calls: Number(r.calls) || 0,
    promptTokens: Number(r.prompt_tokens) || 0,
    cachedTokens: Number(r.cached_tokens) || 0,
    outputTokens: Number(r.output_tokens) || 0,
    thoughtTokens: Number(r.thought_tokens) || 0,
    imageOutputTokens: Number(r.image_output_tokens) || 0,
    costUsd: Number(r.cost_usd) || 0,
    priced: Number(r.priced) !== 0,
  }));
}

/** Claims a (month, level) alert slot; true only for the first claimer anywhere. */
async function claimAlert(db, month, level, costUsd, capUsd, nowIso) {
  const key = `${month}::${level}`;
  if (state.alerted.has(key)) return false;
  let claimed = true;
  if (db) {
    const res = await db
      .prepare('INSERT OR IGNORE INTO gemini_cost_alerts (month, level, cost_usd, cap_usd, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(month, level, costUsd, capUsd, nowIso);
    claimed = Number(res?.changes ?? 0) > 0;
  }
  // Remember only after the claim query succeeded, so a failed write is retried on the next call.
  state.alerted.add(key);
  return claimed;
}

/** Gives a claimed slot back when the notification itself failed, so a later call retries it. */
async function releaseAlert(db, month, level) {
  state.alerted.delete(`${month}::${level}`);
  if (db) await db.prepare('DELETE FROM gemini_cost_alerts WHERE month = ? AND level = ?').run(month, level);
}

function topFeatures(rows, limit = 3) {
  const byFeature = new Map();
  for (const r of rows) byFeature.set(r.feature, (byFeature.get(r.feature) || 0) + r.costUsd);
  return [...byFeature.entries()]
    .map(([feature, costUsd]) => ({ feature, costUsd: Math.round(costUsd * 100) / 100 }))
    .sort((a, b) => b.costUsd - a.costUsd)
    .slice(0, limit);
}

async function checkCap(db, month, now) {
  const capUsd = resolveGeminiMonthlyCapUsd(state.env);
  const rows = await readMonthRows(db, month);
  const costUsd = rows.reduce((s, r) => s + r.costUsd, 0);
  const level = geminiCapLevel(costUsd, capUsd);
  if (!level) return null;
  const nowIso = now.toISOString();
  const levels = level === 'cap_100' ? ['warn_80', 'cap_100'] : ['warn_80'];
  // Crossing 80% and 100% in one step claims both slots but sends only the 100% alert.
  const claimedNow = [];
  for (const lv of levels) {
    if (await claimAlert(db, month, lv, costUsd, capUsd, nowIso)) claimedNow.push(lv);
  }
  if (claimedNow.length === 0) return null;
  const alert = {
    level: claimedNow[claimedNow.length - 1],
    month,
    costUsd: Math.round(costUsd * 100) / 100,
    capUsd,
    topFeatures: topFeatures(rows),
    env: state.env,
    now,
  };
  try {
    await state.notify(alert);
  } catch (err) {
    for (const lv of claimedNow) await releaseAlert(db, month, lv).catch(() => {});
    throw err;
  }
  return alert;
}

/**
 * Fire-and-forget: queue one call's usage for the ledger and cap watch.
 * Safe to call from any request path; never throws and never blocks.
 * @param {{ feature?: string, model?: string, promptTokens?: number, cachedTokens?: number, outputTokens?: number, thoughtTokens?: number, imageOutputTokens?: number } | null} event
 */
export function trackGeminiCost(event) {
  try {
    if (!event || typeof event !== 'object') return;
    const now = state.now();
    const row = toRow(event, now);
    const db = state.db;
    if (!db) addToMemory(row);
    if (state.pending >= MAX_PENDING_WRITES) {
      state.dropped += 1;
      return;
    }
    state.pending += 1;
    state.queue = state.queue
      .then(async () => {
        if (db) await persistRow(db, row, now.toISOString());
        await checkCap(db, row.month, now);
      })
      .catch((err) => {
        state.failures += 1;
        if (state.env?.NODE_ENV !== 'test') {
          process.stderr.write(`${JSON.stringify({ type: 'gemini_cost_ledger_error', code: String(err?.code || err?.name || 'ERROR') })}\n`);
        }
      })
      .finally(() => {
        state.pending -= 1;
      });
  } catch {
    // The ledger must never break a Gemini caller.
  }
}

function sumRowsBy(rows, key) {
  const map = new Map();
  for (const r of rows) {
    const prev = map.get(r[key]) || { [key]: r[key], calls: 0, costUsd: 0 };
    map.set(r[key], { ...prev, calls: prev.calls + r.calls, costUsd: prev.costUsd + r.costUsd });
  }
  return [...map.values()]
    .map((r) => ({ ...r, costUsd: Math.round(r.costUsd * 100) / 100 }))
    .sort((a, b) => b.costUsd - a.costUsd);
}

/**
 * Month-to-date estimated Gemini spend for the ops dashboard.
 * @param {{ db?: any, env?: Record<string, any>, now?: Date }} [options]
 */
export async function getGeminiMonthToDate({ db = state.db, env = state.env, now = state.now() } = {}) {
  const month = monthKeyUtc(now);
  const rows = await readMonthRows(db, month);
  const capUsd = resolveGeminiMonthlyCapUsd(env);
  const rawCost = rows.reduce((s, r) => s + r.costUsd, 0);
  const costUsd = Math.round(rawCost * 100) / 100;
  const level = geminiCapLevel(rawCost, capUsd);
  return {
    month,
    estimated: true,
    priceTableVersion: GEMINI_PRICE_TABLE.version,
    capUsd,
    costUsd,
    pctOfCap: capUsd > 0 ? Math.round((rawCost / capUsd) * 1000) / 10 : 0,
    status: level === 'cap_100' ? 'over' : level === 'warn_80' ? 'warn' : 'ok',
    calls: rows.reduce((s, r) => s + r.calls, 0),
    tokens: {
      prompt: rows.reduce((s, r) => s + r.promptTokens, 0),
      cached: rows.reduce((s, r) => s + r.cachedTokens, 0),
      output: rows.reduce((s, r) => s + r.outputTokens, 0),
      thought: rows.reduce((s, r) => s + r.thoughtTokens, 0),
      imageOutput: rows.reduce((s, r) => s + r.imageOutputTokens, 0),
    },
    byFeature: sumRowsBy(rows, 'feature'),
    byModel: sumRowsBy(rows, 'model'),
    unpricedModels: [...new Set(rows.filter((r) => !r.priced).map((r) => r.model))],
    source: db ? 'db' : 'memory',
    ledgerHealth: { dropped: state.dropped, failures: state.failures },
  };
}

/**
 * Default cap notifier: one structured log line, plus an email through the same
 * Resend path as the ops critical alerts. Never sends under NODE_ENV=test or
 * without RESEND_API_KEY.
 * @param {GeminiCapAlert} alert
 */
export async function defaultGeminiCapNotifier(alert) {
  const env = alert.env || process.env;
  const isTest = String(env.NODE_ENV || '').toLowerCase() === 'test';
  if (!isTest) {
    process.stdout.write(
      `${JSON.stringify({ type: 'gemini_cost_alert', level: alert.level, month: alert.month, costUsd: alert.costUsd, capUsd: alert.capUsd })}\n`
    );
  }
  const resendApiKey = String(env.RESEND_API_KEY || '').trim();
  if (isTest || !resendApiKey) return { sent: false, skipped: isTest ? 'test_env' : 'missing_resend_api_key' };

  const { renderCriticalAlertEmail, deliverResendEmail } = await import('../scripts/send-founder-briefing-email.mjs');
  const pct = Math.round((alert.costUsd / alert.capUsd) * 100);
  const over = alert.level === 'cap_100';
  const rendered = renderCriticalAlertEmail({
    kind: 'critical_issue',
    title: over
      ? `Gemini 월 예산 상한 도달 (${pct}%, 추정)`
      : `Gemini 월 예산 80% 경고 (${pct}%, 추정)`,
    summary: `${alert.month} 누적 Gemini 추정 비용이 $${alert.costUsd.toFixed(2)}로 월 상한 $${alert.capUsd.toFixed(0)}의 ${pct}%입니다. 가격표 추정치이므로 실제 청구액은 Google Cloud Billing에서 확인하세요.`,
    details: [
      { label: '월', value: alert.month },
      { label: '추정 누적 비용', value: `$${alert.costUsd.toFixed(2)}` },
      { label: '월 상한', value: `$${alert.capUsd.toFixed(0)} (GEMINI_MONTHLY_CAP_USD)` },
      ...alert.topFeatures.map((f) => ({ label: `기능 ${f.feature}`, value: `$${f.costUsd.toFixed(2)}` })),
    ],
    actionUrl: 'https://ainvtry.com/dev',
    actionLabel: '/dev 사옥에서 이번 달 Gemini 비용 보기',
    recommendedSteps: [
      'Google Cloud Billing에서 실제 청구액과 이 추정치를 비교하세요.',
      '비용 상위 기능의 호출량(피팅 재시도, 비전 분석 등)을 확인하세요.',
      over ? '필요하면 해당 기능의 모델을 더 저렴한 모델로 낮추거나 무료 한도를 줄이세요.' : '이 속도면 월말 전에 상한에 닿을 수 있습니다.',
    ],
    now: alert.now,
  });
  return deliverResendEmail({
    ...rendered,
    toEmail: resolveOpsAlertRecipient(env),
    fromEmail: env.OPS_BRIEFING_FROM_EMAIL || env.RESEND_FROM_EMAIL || '',
    resendApiKey,
  });
}
