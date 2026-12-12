/**
 * Retention purge for HQ data (masterplan H·I: beta keeps 7 days).
 *
 * Each workspace keeps audit entries, usage rows and approvals for its own
 * `retention_days` (from hq_entitlements). Pending approvals older than that
 * are dropped too, since no one acted on them. Rows of a workspace without an
 * entitlements row use the beta default. System audit rows without a
 * workspace: `account.deleted` (a salted hash, no personal data) is kept 90
 * days as proof of deletion; `user.signup_refused` follows the beta default.
 * Expired sessions always go.
 */
import { ensureHqSchema } from './hqSchema.js';

const DAY_MS = 86_400_000;
export const HQ_SYSTEM_AUDIT_RETENTION_DAYS = 90;
const FALLBACK_RETENTION_DAYS = 7;

const cutoffIso = (now, days) => new Date(now.getTime() - days * DAY_MS).toISOString();

function retentionDays(value) {
  const days = Math.floor(Number(value));
  return Number.isFinite(days) && days >= 1 ? days : FALLBACK_RETENTION_DAYS;
}

async function purgeWorkspace(db, workspaceId, days, now) {
  const cutoff = cutoffIso(now, days);
  const audit = await db.prepare('DELETE FROM hq_audit_log WHERE workspace_id = ? AND at < ?').run(workspaceId, cutoff);
  const usage = await db.prepare('DELETE FROM hq_usage_daily WHERE workspace_id = ? AND day < ?').run(workspaceId, cutoff.slice(0, 10));
  const approvals = await db
    .prepare(
      `DELETE FROM hq_approvals WHERE workspace_id = ?
       AND ((status = 'pending' AND created_at < ?) OR (status <> 'pending' AND decided_at < ?))`
    )
    .run(workspaceId, cutoff, cutoff);
  return { audit: Number(audit.changes), usage: Number(usage.changes), approvals: Number(approvals.changes) };
}

/** Rows whose workspace has no entitlements row (never expected, but never kept forever). */
async function purgeOrphans(db, cutoff) {
  const orphan = 'workspace_id IS NOT NULL AND workspace_id NOT IN (SELECT workspace_id FROM hq_entitlements)';
  const audit = await db.prepare(`DELETE FROM hq_audit_log WHERE ${orphan} AND at < ?`).run(cutoff);
  const usage = await db.prepare(`DELETE FROM hq_usage_daily WHERE ${orphan} AND day < ?`).run(cutoff.slice(0, 10));
  const approvals = await db.prepare(`DELETE FROM hq_approvals WHERE ${orphan} AND created_at < ?`).run(cutoff);
  return { audit: Number(audit.changes), usage: Number(usage.changes), approvals: Number(approvals.changes) };
}

/**
 * @returns {Promise<{workspaces: number, auditRows: number, usageRows: number, approvalRows: number, systemAuditRows: number, sessionRows: number}>}
 */
export async function purgeExpiredHqData(db, now = new Date()) {
  await ensureHqSchema(db);
  const rows = await db.prepare('SELECT workspace_id, retention_days FROM hq_entitlements').all();
  const summary = { workspaces: rows.length, auditRows: 0, usageRows: 0, approvalRows: 0, systemAuditRows: 0, sessionRows: 0 };
  for (const row of rows) {
    const purged = await purgeWorkspace(db, String(row.workspace_id), retentionDays(row.retention_days), now);
    summary.auditRows += purged.audit;
    summary.usageRows += purged.usage;
    summary.approvalRows += purged.approvals;
  }
  const orphans = await purgeOrphans(db, cutoffIso(now, FALLBACK_RETENTION_DAYS));
  summary.auditRows += orphans.audit;
  summary.usageRows += orphans.usage;
  summary.approvalRows += orphans.approvals;
  const deletionProofs = await db
    .prepare("DELETE FROM hq_audit_log WHERE workspace_id IS NULL AND action = 'account.deleted' AND at < ?")
    .run(cutoffIso(now, HQ_SYSTEM_AUDIT_RETENTION_DAYS));
  const otherSystem = await db
    .prepare("DELETE FROM hq_audit_log WHERE workspace_id IS NULL AND action <> 'account.deleted' AND at < ?")
    .run(cutoffIso(now, FALLBACK_RETENTION_DAYS));
  const system = { changes: Number(deletionProofs.changes) + Number(otherSystem.changes) };
  const sessions = await db.prepare('DELETE FROM hq_sessions WHERE expires_at_ms <= ?').run(now.getTime());
  return { ...summary, systemAuditRows: Number(system.changes), sessionRows: Number(sessions.changes) };
}
