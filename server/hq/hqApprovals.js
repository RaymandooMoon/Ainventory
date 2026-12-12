/**
 * Approval queue (decision #10): the AI asks, the user decides in HQ, and the
 * AI fetches the decision over MCP and executes in the customer's own
 * environment. Our server never executes anything for HQ workspaces.
 */
import crypto from 'node:crypto';
import { ensureHqSchema } from './hqSchema.js';
import { HqError } from './hqWorkspaceService.js';

export const HQ_APPROVAL_DECISIONS = Object.freeze(['approved', 'rejected']);
const MAX_PENDING_PER_AGENT = 20;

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

export async function createHqApproval(db, { workspaceId, agentId, title, detail }, now = new Date()) {
  await ensureHqSchema(db);
  const cleanTitle = clean(title, 140);
  if (!cleanTitle) throw new HqError('HQ_APPROVAL_TITLE_REQUIRED', 400);
  const pending = await db
    .prepare("SELECT COUNT(*) AS n FROM hq_approvals WHERE agent_id = ? AND status = 'pending'")
    .get(agentId);
  if (Number(pending?.n || 0) >= MAX_PENDING_PER_AGENT) throw new HqError('HQ_APPROVAL_QUEUE_FULL', 429);
  const id = `apr_${crypto.randomUUID()}`;
  await db
    .prepare(
      "INSERT INTO hq_approvals (id, workspace_id, agent_id, title, detail, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)"
    )
    .run(id, workspaceId, agentId, cleanTitle, clean(detail, 2000), now.toISOString());
  return toApproval(await db.prepare('SELECT * FROM hq_approvals WHERE id = ?').get(id));
}

export async function listHqApprovals(db, workspaceId, { status } = {}) {
  await ensureHqSchema(db);
  const rows = status
    ? await db.prepare('SELECT * FROM hq_approvals WHERE workspace_id = ? AND status = ? ORDER BY created_at DESC LIMIT 100').all(workspaceId, status)
    : await db.prepare('SELECT * FROM hq_approvals WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100').all(workspaceId);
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

export async function decideHqApproval(db, workspaceId, approvalId, { decision, note, actor }, now = new Date()) {
  if (!HQ_APPROVAL_DECISIONS.includes(decision)) throw new HqError('HQ_APPROVAL_DECISION_INVALID', 400);
  await ensureHqSchema(db);
  const res = await db
    .prepare(
      "UPDATE hq_approvals SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ? AND workspace_id = ? AND status = 'pending'"
    )
    .run(decision, actor, clean(note, 500) || null, now.toISOString(), String(approvalId || ''), workspaceId);
  const row = await db.prepare('SELECT * FROM hq_approvals WHERE id = ? AND workspace_id = ?').get(String(approvalId || ''), workspaceId);
  if (!row) throw new HqError('HQ_APPROVAL_NOT_FOUND', 404);
  if (Number(res.changes) === 0) throw new HqError('HQ_APPROVAL_ALREADY_DECIDED', 409);
  return toApproval(row);
}
