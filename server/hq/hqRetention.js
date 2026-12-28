/**
 * Retention purge for HQ data (masterplan H·I: beta keeps 7 days).
 *
 * Each workspace keeps audit entries, usage rows and approvals for its own
 * `retention_days` (from hq_entitlements). Pending approvals older than that
 * are dropped too, since no one acted on them. Rows of a workspace without an
 * entitlements row use the beta default. System audit rows without a
 * workspace: `account.deleted` (a salted hash, no personal data) is kept 90
 * days as proof of deletion; `user.signup_refused` follows the beta default.
 * Expired sessions always go. Agent work log rows (hq_agent_work_log) are
 * kept for 90 days across every workspace, using COALESCE(ended_at, started_at).
 *
 * Every rule is one WHERE clause that only matches rows past their retention.
 * The same clause is used to count (dry run) and to delete, so a dry run shows
 * exactly what a real run would remove.
 */
import { ensureHqSchema } from './hqSchema.js';

const DAY_MS = 86_400_000;
export const HQ_SYSTEM_AUDIT_RETENTION_DAYS = 90;
export const HQ_WORK_LOG_RETENTION_DAYS = 90;
export const HQ_FALLBACK_RETENTION_DAYS = 7;

const cutoffIso = (now, days) => new Date(now.getTime() - days * DAY_MS).toISOString();

/** Retention below 1 day or not a number falls back to the beta default, never to "delete everything". */
export function retentionDays(value) {
  const days = Math.floor(Number(value));
  return Number.isFinite(days) && days >= 1 ? days : HQ_FALLBACK_RETENTION_DAYS;
}

/**
 * @typedef {{ bucket: 'auditRows' | 'usageRows' | 'approvalRows' | 'systemAuditRows' | 'workLogRows' | 'sessionRows', table: string, where: string, params: unknown[] }} PurgeRule
 */

/** @returns {PurgeRule[]} */
function workspaceRules(workspaceId, days, now) {
  const cutoff = cutoffIso(now, days);
  return [
    { bucket: 'auditRows', table: 'hq_audit_log', where: 'workspace_id = ? AND at < ?', params: [workspaceId, cutoff] },
    { bucket: 'usageRows', table: 'hq_usage_daily', where: 'workspace_id = ? AND day < ?', params: [workspaceId, cutoff.slice(0, 10)] },
    {
      bucket: 'approvalRows',
      table: 'hq_approvals',
      where: "workspace_id = ? AND ((status = 'pending' AND created_at < ?) OR (status <> 'pending' AND decided_at < ?))",
      params: [workspaceId, cutoff, cutoff],
    },
  ];
}

/** Rows whose workspace has no entitlements row (never expected, but never kept forever). @returns {PurgeRule[]} */
function orphanRules(now) {
  const cutoff = cutoffIso(now, HQ_FALLBACK_RETENTION_DAYS);
  const orphan = 'workspace_id IS NOT NULL AND workspace_id NOT IN (SELECT workspace_id FROM hq_entitlements)';
  return [
    { bucket: 'auditRows', table: 'hq_audit_log', where: `${orphan} AND at < ?`, params: [cutoff] },
    { bucket: 'usageRows', table: 'hq_usage_daily', where: `${orphan} AND day < ?`, params: [cutoff.slice(0, 10)] },
    { bucket: 'approvalRows', table: 'hq_approvals', where: `${orphan} AND created_at < ?`, params: [cutoff] },
  ];
}

/** @returns {PurgeRule[]} */
function systemRules(now) {
  return [
    {
      bucket: 'systemAuditRows',
      table: 'hq_audit_log',
      where: "workspace_id IS NULL AND action = 'account.deleted' AND at < ?",
      params: [cutoffIso(now, HQ_SYSTEM_AUDIT_RETENTION_DAYS)],
    },
    {
      bucket: 'systemAuditRows',
      table: 'hq_audit_log',
      where: "workspace_id IS NULL AND action <> 'account.deleted' AND at < ?",
      params: [cutoffIso(now, HQ_FALLBACK_RETENTION_DAYS)],
    },
    {
      bucket: 'workLogRows',
      table: 'hq_agent_work_log',
      where: 'COALESCE(ended_at, started_at) < ?',
      params: [cutoffIso(now, HQ_WORK_LOG_RETENTION_DAYS)],
    },
    { bucket: 'sessionRows', table: 'hq_sessions', where: 'expires_at_ms <= ?', params: [now.getTime()] },
  ];
}

/** Every rule for the current entitlements, workspace rules first. */
export async function buildHqRetentionRules(db, now = new Date()) {
  await ensureHqSchema(db);
  const rows = await db.prepare('SELECT workspace_id, retention_days FROM hq_entitlements').all();
  const rules = rows.flatMap((row) => workspaceRules(String(row.workspace_id), retentionDays(row.retention_days), now));
  return { workspaces: rows.length, rules: [...rules, ...orphanRules(now), ...systemRules(now)] };
}

/** @param {PurgeRule} rule */
async function applyRule(db, rule, dryRun) {
  if (dryRun) {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${rule.table} WHERE ${rule.where}`).get(...rule.params);
    return Number(row?.n || 0);
  }
  const res = await db.prepare(`DELETE FROM ${rule.table} WHERE ${rule.where}`).run(...rule.params);
  return Number(res.changes || 0);
}

/**
 * With `dryRun`, counts what would go and deletes nothing.
 * @returns {Promise<{dryRun: boolean, workspaces: number, auditRows: number, usageRows: number, approvalRows: number, systemAuditRows: number, workLogRows: number, sessionRows: number}>}
 */
export async function purgeExpiredHqData(db, now = new Date(), { dryRun = false } = {}) {
  const { workspaces, rules } = await buildHqRetentionRules(db, now);
  const summary = { dryRun: Boolean(dryRun), workspaces, auditRows: 0, usageRows: 0, approvalRows: 0, systemAuditRows: 0, workLogRows: 0, sessionRows: 0 };
  const failures = [];
  for (const rule of rules) {
    try {
      summary[rule.bucket] += await applyRule(db, rule, Boolean(dryRun));
    } catch (err) {
      failures.push(err);
    }
  }
  // One failing rule must not keep the others from running, and the pass still counts as failed.
  if (failures.length > 0) throw failures[0];
  return summary;
}
