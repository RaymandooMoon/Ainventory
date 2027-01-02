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

/** @typedef {{ day: string, tokensIn: number | null, tokensOut: number | null, costUsd: number | null, errors: number }} HqUsageReport */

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
  const self = source === 'self_report';
  const maxTokens = self ? MAX_TOKENS_PER_REPORT : MAX_TOKENS_PER_COLLECTOR_DAY;
  const hasTokens = self || (input?.tokensIn != null && input?.tokensOut != null);
  return {
    day,
    tokensIn: hasTokens ? boundedInt(input?.tokensIn, maxTokens) : null,
    tokensOut: hasTokens ? boundedInt(input?.tokensOut, maxTokens) : null,
    costUsd: !self && input?.costUsd == null ? null : Math.round(cost * 1e6) / 1e6,
    errors: boundedInt(input?.errors, 100_000),
  };
}

function collectorPart(known, columns) {
  return columns.map((column) =>
    `${column} = CASE WHEN excluded.${known} = 1 OR hq_usage_daily.connector_id <> excluded.connector_id
      THEN excluded.${column} ELSE hq_usage_daily.${column} END`
  ).join(', ');
}

// Different writers replace both parts. When crossing the legacy boundary, wait
// for every stored part so an unidentified total is neither lost nor mixed.
const COLLECTOR_UPDATE = `connector_id = excluded.connector_id,
  ${collectorPart('tokens_known', ['tokens_in', 'tokens_out', 'tokens_known', 'errors'])},
  ${collectorPart('cost_known', ['cost_usd', 'cost_known'])}
  WHERE (hq_usage_daily.connector_id IS NULL) = (excluded.connector_id IS NULL)
     OR (excluded.tokens_known >= hq_usage_daily.tokens_known AND excluded.cost_known >= hq_usage_daily.cost_known)`;

/**
 * Writes one usage row inside a transaction that already holds the workspace lock.
 * Self reports accumulate; collector rows replace the day's value (APIs return totals).
 * @param {any} tx
 * @param {{ workspaceId: string, agentId: string, source: any, connectorId?: string }} target
 * @param {{ day?: unknown, tokensIn?: unknown, tokensOut?: unknown, costUsd?: unknown, errors?: unknown }} report
 * @param {Date} [now]
 * @returns {Promise<HqUsageReport>}
 */
export async function upsertHqUsage(tx, { workspaceId, agentId, source, connectorId }, report, now = new Date()) {
  if (!HQ_USAGE_SOURCES.includes(source)) throw new HqError('HQ_USAGE_SOURCE_INVALID', 400);
  const r = normalizeUsageReport(report, now, { source });
  const hasTokens = r.tokensIn != null && r.tokensOut != null;
  const hasCost = r.costUsd != null;
  const set = source === 'self_report'
    ? 'tokens_in = hq_usage_daily.tokens_in + excluded.tokens_in, tokens_out = hq_usage_daily.tokens_out + excluded.tokens_out, cost_usd = hq_usage_daily.cost_usd + excluded.cost_usd, errors = hq_usage_daily.errors + excluded.errors'
    : COLLECTOR_UPDATE;
  await tx
    .prepare(
      `INSERT INTO hq_usage_daily (workspace_id, agent_id, day, source, tokens_in, tokens_out, cost_usd, errors, updated_at, tokens_known, cost_known, connector_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, agent_id, day, source) DO UPDATE SET updated_at = excluded.updated_at, ${set}`
    )
    .run(workspaceId, agentId, r.day, source, r.tokensIn ?? 0, r.tokensOut ?? 0, r.costUsd ?? 0, r.errors, now.toISOString(),
      Number(hasTokens), Number(hasCost), connectorId ?? null);
  return r;
}

/**
 * Self reports accumulate; collector rows replace the day's value (APIs return totals).
 * @param {any} db
 * @param {{ workspaceId: string, agentId: string, source: any, connectorId?: string }} target
 * @param {{ day?: unknown, tokensIn?: unknown, tokensOut?: unknown, costUsd?: unknown, errors?: unknown }} report
 * @param {Date} [now]
 * @param {{ recordActivity?: boolean, key?: any }} [options]
 * @returns {Promise<HqUsageReport>}
 */
export async function recordHqUsage(db, target, report, now = new Date(), { recordActivity = false, key } = {}) {
  const { workspaceId, agentId, source } = target;
  if (!HQ_USAGE_SOURCES.includes(source)) throw new HqError('HQ_USAGE_SOURCE_INVALID', 400);
  const r = normalizeUsageReport(report, now, { source });
  await ensureHqSchema(db);
  return db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId);
    await key?.assertCurrent(tx);
    if (source === 'self_report') {
      const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const known = await tx.prepare(`SELECT id FROM hq_agents WHERE id = ? AND workspace_id = ?${lock}`).get(agentId, workspaceId);
      if (!known) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
    }
    await key?.markReported(tx);
    await upsertHqUsage(tx, target, r, now);
    if (recordActivity && source === 'self_report') {
      await upsertHqAgentActivity(tx, { workspaceId, agentId, task: false }, now);
    }
    return r;
  });
}

// Shared base columns for the usage endpoint and account export. The original columns are NOT NULL.
const HQ_USAGE_BASE_COLUMNS = `agent_id, day, source,
  CASE WHEN tokens_known = 1 THEN tokens_in END AS tokens_in,
  CASE WHEN tokens_known = 1 THEN tokens_out END AS tokens_out,
  CASE WHEN cost_known = 1 THEN cost_usd END AS cost_usd`;
export const HQ_USAGE_COLUMNS = `${HQ_USAGE_BASE_COLUMNS}, errors`;
export const HQ_USAGE_SELECT = `SELECT ${HQ_USAGE_COLUMNS}
  FROM hq_usage_daily WHERE workspace_id = ? AND (tokens_known = 1 OR cost_known = 1 OR errors > 0)`;
/** For the account export: also the days nothing could be read for, which the screens leave out. */
export const HQ_USAGE_EXPORT_SELECT = `SELECT ${HQ_USAGE_BASE_COLUMNS},
  CASE WHEN tokens_known = 1 OR errors > 0 THEN errors END AS errors,
  CASE WHEN tokens_known = 1 AND cost_known = 1 THEN 'known'
       WHEN tokens_known = 1 OR cost_known = 1 OR errors > 0 THEN 'partial' ELSE 'unknown' END AS state
  FROM hq_usage_daily WHERE workspace_id = ? ORDER BY day ASC, agent_id ASC, source ASC`;

export async function listHqUsage(db, workspaceId, days = 7, now = new Date()) {
  await ensureHqSchema(db);
  const safeDays = Math.min(90, Math.max(1, Math.floor(Number(days) || 7)));
  const since = new Date(now.getTime() - (safeDays - 1) * 86_400_000).toISOString().slice(0, 10);
  const rows = await db
    .prepare(`${HQ_USAGE_SELECT} AND day >= ? ORDER BY day ASC, agent_id ASC, source ASC`)
    .all(workspaceId, since);
  return rows.map((r) => ({
    agentId: String(r.agent_id),
    day: String(r.day),
    source: String(r.source),
    tokensIn: r.tokens_in == null ? null : Number(r.tokens_in),
    tokensOut: r.tokens_out == null ? null : Number(r.tokens_out),
    costUsd: r.cost_usd == null ? null : Number(r.cost_usd),
    errors: Number(r.errors),
  }));
}
