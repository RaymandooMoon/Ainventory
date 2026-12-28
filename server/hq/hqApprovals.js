/**
 * Approval queue (decision #10): the AI asks, the user decides in HQ, and the
 * AI fetches the decision over MCP and executes in the customer's own
 * environment. Our server never executes anything for HQ workspaces.
 */
import crypto from 'node:crypto';
import { appendHqAudit } from './hqAuditLog.js';
import { upsertHqAgentActivity } from './hqAgentProgress.js';
import { ensureHqSchema } from './hqSchema.js';
import { HQ_BETA_DEFAULTS } from './hqEntitlements.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';

export const HQ_APPROVAL_DECISIONS = Object.freeze(['approved', 'rejected']);
const MAX_PENDING_PER_AGENT = 20;
export const HQ_APPROVAL_TITLE_MAX = 140;
export const HQ_APPROVAL_DETAIL_MAX = 2000;
const APPROVAL_HISTORY_LIMIT = 100;

// Drops control characters and Unicode format characters (bidi overrides, zero-width),
// so AI-written text cannot make an approval card read differently from what it says.
const FORMAT_CHAR_RE = /\p{Cf}/u;

export function clean(value, max) {
  const kept = Array.from(String(value ?? ''))
    .filter((ch) => (ch === '\n' || !/\p{Cc}/u.test(ch)) && !FORMAT_CHAR_RE.test(ch))
    .join('')
    .trim();
  // Cut on code points so an emoji is never split in half.
  return Array.from(kept).slice(0, max).join('');
}

/** A request is refused when it is too long: a silent cut would let someone approve words they never saw. */
function whole(value, max) {
  const text = clean(value, Infinity);
  if (Array.from(text).length > max) throw new HqError('HQ_APPROVAL_TOO_LONG', 400);
  return text;
}

export function toApproval(row) {
  return {
    id: String(row.id),
    agentId: String(row.agent_id),
    title: String(row.title),
    detail: row.detail ? String(row.detail) : '',
    status: String(row.status),
    decisionNote: row.decision_note ? String(row.decision_note) : null,
    createdAt: String(row.created_at),
    decidedAt: row.decided_at ? String(row.decided_at) : null,
  };
}

/**
 * @param {any} db
 * @param {{ workspaceId: string, agentId: string, title: unknown, detail?: unknown }} input
 * @param {Date} [now]
 * @param {{ auditActor?: string | null, recordActivity?: boolean, key?: any }} [options]
 */
export async function createHqApproval(
  db,
  { workspaceId, agentId, title, detail },
  now = new Date(),
  { auditActor = null, recordActivity = false, key } = {}
) {
  await ensureHqSchema(db);
  const cleanTitle = whole(title, HQ_APPROVAL_TITLE_MAX);
  if (!cleanTitle) throw new HqError('HQ_APPROVAL_TITLE_REQUIRED', 400);
  const id = `apr_${crypto.randomUUID()}`;
  const cleanDetail = whole(detail, HQ_APPROVAL_DETAIL_MAX);
  const at = now.toISOString();
  return db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId);
    await key?.assertCurrent(tx);
    const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const known = await tx.prepare(`SELECT id FROM hq_agents WHERE id = ? AND workspace_id = ?${lock}`).get(agentId, workspaceId);
    if (!known) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
    await key?.markReported(tx);
    const pending = await tx
      .prepare("SELECT COUNT(*) AS n FROM hq_approvals WHERE workspace_id = ? AND agent_id = ? AND status = 'pending'")
      .get(workspaceId, agentId);
    if (Number(pending?.n || 0) >= MAX_PENDING_PER_AGENT) throw new HqError('HQ_APPROVAL_QUEUE_FULL', 429);
    await tx
      .prepare(
        "INSERT INTO hq_approvals (id, workspace_id, agent_id, title, detail, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)"
      )
      .run(id, workspaceId, agentId, cleanTitle, cleanDetail, at);
    const approval = toApproval(await tx.prepare('SELECT * FROM hq_approvals WHERE id = ?').get(id));
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId, actor: auditActor, action: 'approval.request', meta: { approvalId: approval.id } },
        now,
        { ensureSchema: false }
      );
    }
    if (recordActivity) {
      await upsertHqAgentActivity(tx, { workspaceId, agentId, task: true }, now);
    }
    return approval;
  });
}

export async function listHqApprovals(db, workspaceId, { status } = {}) {
  await ensureHqSchema(db);
  if (status === 'pending') {
    const ent = await db.prepare('SELECT max_agents FROM hq_entitlements WHERE workspace_id = ?').get(workspaceId);
    const maxAgents = Math.max(HQ_BETA_DEFAULTS.maxAgents, Math.floor(Number(ent?.max_agents) || 0));
    const rows = await db
      .prepare("SELECT * FROM hq_approvals WHERE workspace_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT ?")
      .all(workspaceId, maxAgents * MAX_PENDING_PER_AGENT);
    return rows.map(toApproval);
  }
  const rows = status
    ? await db.prepare('SELECT * FROM hq_approvals WHERE workspace_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, status, APPROVAL_HISTORY_LIMIT)
    : await db.prepare('SELECT * FROM hq_approvals WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, APPROVAL_HISTORY_LIMIT);
  return rows.map(toApproval);
}

/** An agent may only read approvals it requested itself. */
export async function getHqApprovalForAgent(db, agent, approvalId) {
  await ensureHqSchema(db);
  const row = await db
    .prepare('SELECT * FROM hq_approvals WHERE id = ? AND workspace_id = ? AND agent_id = ?')
    .get(String(approvalId || ''), agent.workspaceId, agent.agentId);
  if (!row) throw new HqError('HQ_APPROVAL_NOT_FOUND', 404);
  return toApproval(row);
}

export async function listDecidedApprovalsForAgent(db, agent, limit = 10) {
  await ensureHqSchema(db);
  const rows = await db
    .prepare("SELECT * FROM hq_approvals WHERE workspace_id = ? AND agent_id = ? AND status != 'pending' ORDER BY decided_at DESC LIMIT ?")
    .all(agent.workspaceId, agent.agentId, Math.min(50, Math.max(1, Number(limit) || 10)));
  return rows.map(toApproval);
}

/**
 * @param {any} db
 * @param {string} workspaceId
 * @param {string} approvalId
 * @param {{ decision: any, note?: unknown, actor: string, auditActor?: string | null }} input
 * @param {Date} [now]
 */
export async function decideHqApproval(db, workspaceId, approvalId, { decision, note, actor, auditActor = null }, now = new Date()) {
  if (!HQ_APPROVAL_DECISIONS.includes(decision)) throw new HqError('HQ_APPROVAL_DECISION_INVALID', 400);
  await ensureHqSchema(db);
  const id = String(approvalId || '');
  return db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId, auditActor);
    const res = await tx
      .prepare(
        "UPDATE hq_approvals SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ? AND workspace_id = ? AND status = 'pending'"
      )
      .run(decision, actor, clean(note, 500) || null, now.toISOString(), id, workspaceId);
    const row = await tx.prepare('SELECT * FROM hq_approvals WHERE id = ? AND workspace_id = ?').get(id, workspaceId);
    if (!row) throw new HqError('HQ_APPROVAL_NOT_FOUND', 404);
    if (Number(res.changes) === 0) throw new HqError('HQ_APPROVAL_ALREADY_DECIDED', 409);
    const approval = toApproval(row);
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId, actor: auditActor, action: `approval.${approval.status}`, meta: { approvalId: approval.id } },
        now,
        { ensureSchema: false }
      );
    }
    return approval;
  });
}
