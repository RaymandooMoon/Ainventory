/**
 * Daily usage/cost rows (hq_usage_daily). Sources: `self_report` (MCP
 * office_report_usage for tools without a usage API), `openai`, `anthropic`.
 * Values are bounded so one bad report cannot poison a dashboard.
 */
import { upsertHqAgentActivity } from './hqAgentProgress.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';

export const HQ_USAGE_SOURCES = Object.freeze(['self_report', 'openai', 'anthropic']);
const MAX_TOKENS_PER_REPORT = 50_000_000;
const MAX_TOKENS_PER_COLLECTOR_DAY = 10_000_000_000;
const MAX_COST_PER_REPORT = 10_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** @typedef {{ day: string, tokensIn: number, tokensOut: number, costUsd: number, errors: number }} HqUsageReport */

function boundedInt(value, max) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new HqError('HQ_USAGE_OUT_OF_RANGE', 400);
  return Math.floor(n);
}

/**
 * @param {{ day?: unknown, tokensIn?: unknown, tokensOut?: unknown, costUsd?: unknown, errors?: unknown }} input
 * @param {Date} [now]
 * @param {{ source?: string }} [options]
 * @returns {HqUsageReport}
 */
export function normalizeUsageReport(input, now = new Date(), { source = 'self_report' } = {}) {
  const day = input?.day ? String(input.day) : now.toISOString().slice(0, 10);
  if (!DAY_RE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw new HqError('HQ_USAGE_DAY_INVALID', 400);
  const ageDays = (now.getTime() - Date.parse(`${day}T00:00:00Z`)) / 86_400_000;
  if (ageDays > 31 || ageDays < -1) throw new HqError('HQ_USAGE_DAY_INVALID', 400);
  const cost = Number(input?.costUsd ?? 0);
  if (!Number.isFinite(cost) || cost < 0 || cost > MAX_COST_PER_REPORT) throw new HqError('HQ_USAGE_OUT_OF_RANGE', 400);
  const maxTokens = source === 'self_report' ? MAX_TOKENS_PER_REPORT : MAX_TOKENS_PER_COLLECTOR_DAY;
  return {
    day,
    tokensIn: boundedInt(input?.tokensIn, maxTokens),
    tokensOut: boundedInt(input?.tokensOut, maxTokens),
    costUsd: Math.round(cost * 1e6) / 1e6,
    errors: boundedInt(input?.errors, 100_000),
  };
}

/**
 * Writes one usage row inside a transaction that already holds the workspace lock.
 * Self reports accumulate; collector rows replace the day's value (APIs return totals).
 * @param {any} tx
 * @param {{ workspaceId: string, agentId: string, source: any }} target
 * @param {{ day?: unknown, tokensIn?: unknown, tokensOut?: unknown, costUsd?: unknown, errors?: unknown }} report
 * @param {Date} [now]
 * @returns {Promise<HqUsageReport>}
 */
export async function upsertHqUsage(tx, { workspaceId, agentId, source }, report, now = new Date()) {
  if (!HQ_USAGE_SOURCES.includes(source)) throw new HqError('HQ_USAGE_SOURCE_INVALID', 400);
  const r = normalizeUsageReport(report, now, { source });
  const accumulate = source === 'self_report';
  const set = accumulate
    ? 'tokens_in = hq_usage_daily.tokens_in + excluded.tokens_in, tokens_out = hq_usage_daily.tokens_out + excluded.tokens_out, cost_usd = hq_usage_daily.cost_usd + excluded.cost_usd, errors = hq_usage_daily.errors + excluded.errors'
    : 'tokens_in = excluded.tokens_in, tokens_out = excluded.tokens_out, cost_usd = excluded.cost_usd, errors = excluded.errors';
  await tx
    .prepare(
      `INSERT INTO hq_usage_daily (workspace_id, agent_id, day, source, tokens_in, tokens_out, cost_usd, errors, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, agent_id, day, source) DO UPDATE SET ${set}, updated_at = excluded.updated_at`
    )
    .run(workspaceId, agentId, r.day, source, r.tokensIn, r.tokensOut, r.costUsd, r.errors, now.toISOString());
  return r;
}

/**
 * Self reports accumulate; collector rows replace the day's value (APIs return totals).
 * @param {any} db
 * @param {{ workspaceId: string, agentId: string, source: any }} target
 * @param {{ day?: unknown, tokensIn?: unknown, tokensOut?: unknown, costUsd?: unknown, errors?: unknown }} report
 * @param {Date} [now]
 * @param {{ recordActivity?: boolean, assertCurrentKey?: (tx: any) => Promise<void> }} [options]
 * @returns {Promise<HqUsageReport>}
 */
export async function recordHqUsage(db, { workspaceId, agentId, source }, report, now = new Date(), { recordActivity = false, assertCurrentKey } = {}) {
  if (!HQ_USAGE_SOURCES.includes(source)) throw new HqError('HQ_USAGE_SOURCE_INVALID', 400);
  const r = normalizeUsageReport(report, now, { source });
  await ensureHqSchema(db);
  return db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId);
    await assertCurrentKey?.(tx);
    if (source === 'self_report') {
      const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const known = await tx.prepare(`SELECT id FROM hq_agents WHERE id = ? AND workspace_id = ?${lock}`).get(agentId, workspaceId);
      if (!known) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
    }
    await upsertHqUsage(tx, { workspaceId, agentId, source }, r, now);
    if (recordActivity && source === 'self_report') {
      await upsertHqAgentActivity(tx, { workspaceId, agentId, task: false }, now);
    }
    return r;
  });
}

export async function listHqUsage(db, workspaceId, days = 7, now = new Date()) {
  await ensureHqSchema(db);
  const safeDays = Math.min(90, Math.max(1, Math.floor(Number(days) || 7)));
  const since = new Date(now.getTime() - (safeDays - 1) * 86_400_000).toISOString().slice(0, 10);
  const rows = await db
    .prepare(
      `SELECT agent_id, day, source, tokens_in, tokens_out, cost_usd, errors FROM hq_usage_daily
       WHERE workspace_id = ? AND day >= ? ORDER BY day ASC, agent_id ASC, source ASC`
    )
    .all(workspaceId, since);
  return rows.map((r) => ({
    agentId: String(r.agent_id),
    day: String(r.day),
    source: String(r.source),
    tokensIn: Number(r.tokens_in),
    tokensOut: Number(r.tokens_out),
    costUsd: Number(r.cost_usd),
    errors: Number(r.errors),
  }));
}
