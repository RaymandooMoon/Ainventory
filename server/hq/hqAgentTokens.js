/**
 * Per-agent MCP credentials: one AI = one character (masterplan C).
 * The raw token (`hqa_…`) is shown once on /connect; only its SHA-256 is stored.
 * Issuing a new token for an agent revokes the previous one.
 */
import crypto from 'node:crypto';
import { appendHqAudit } from './hqAuditLog.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';

export const HQ_AGENT_TOKEN_PREFIX = 'hqa_';
const TOKEN_RE = /^hqa_[A-Za-z0-9_-]{43}$/;

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw), 'utf8').digest('hex');
}

/**
 * @param {any} db
 * @param {string} workspaceId
 * @param {string} agentId
 * @param {Date} [now]
 * @param {{ auditActor?: string | null }} [options]
 */
export async function issueHqAgentToken(db, workspaceId, agentId, now = new Date(), { auditActor = null } = {}) {
  await ensureHqSchema(db);
  const rawToken = `${HQ_AGENT_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  await db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId, auditActor);
    // Lock the agent row on Postgres so parallel issues serialize and only the last key stays valid.
    const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const known = await tx.prepare(`SELECT id FROM hq_agents WHERE id = ? AND workspace_id = ?${lock}`).get(agentId, workspaceId);
    if (!known) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
    await tx.prepare('DELETE FROM hq_agent_tokens WHERE agent_id = ?').run(agentId);
    await tx
      .prepare("INSERT INTO hq_agent_tokens (token_hash, agent_id, workspace_id, created_at, report_state) VALUES (?, ?, ?, ?, 'none')")
      .run(hashToken(rawToken), agentId, workspaceId, now.toISOString());
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId, actor: auditActor, action: 'agent.token.issue', meta: { agentId } },
        now,
        { ensureSchema: false }
      );
    }
  });
  return rawToken;
}

/** Resolves a bearer token to its agent; returns null for anything malformed or unknown. */
export async function resolveHqAgentToken(db, rawToken) {
  const token = String(rawToken || '').trim();
  if (!TOKEN_RE.test(token)) return null;
  await ensureHqSchema(db);
  const hash = hashToken(token);
  const lookup = (client) => client
    .prepare(
      `SELECT t.agent_id, t.workspace_id, t.last_used_at, a.display_name, a.tool_kind, a.appearance_json
       FROM hq_agent_tokens t JOIN hq_agents a ON a.id = t.agent_id AND a.workspace_id = t.workspace_id
       WHERE t.token_hash = ?`
    )
    .get(hash);
  const row = await lookup(db);
  if (!row) return null;
  const lastUsedMs = row.last_used_at ? Date.parse(String(row.last_used_at)) : 0;
  if (Date.now() - lastUsedMs > 60_000) {
    await db.prepare('UPDATE hq_agent_tokens SET last_used_at = ? WHERE token_hash = ?').run(new Date().toISOString(), hash);
  }
  return {
    agentId: String(row.agent_id),
    workspaceId: String(row.workspace_id),
    displayName: String(row.display_name),
    toolKind: String(row.tool_kind),
    hasAppearance: Boolean(row.appearance_json),
    // Used inside write transactions that hold the workspace lock. The digest stays private to this closure.
    key: {
      async assertCurrent(tx) {
        const current = await lookup(tx);
        if (!current || current.agent_id !== row.agent_id || current.workspace_id !== row.workspace_id) {
          throw new HqError('HQ_AGENT_KEY_REPLACED', 409);
        }
      },
      /** Kept with the key and in the same transaction, so clocks cannot credit an older key's report to it. */
      async markReported(tx) {
        await tx.prepare("UPDATE hq_agent_tokens SET report_state = 'report' WHERE token_hash = ? AND report_state = 'none'").run(hash);
      },
      async markStatusReported(tx) {
        await tx.prepare("UPDATE hq_agent_tokens SET report_state = 'status' WHERE token_hash = ? AND (report_state IS NULL OR report_state <> 'status')").run(hash);
      },
    },
  };
}

export function readBearerToken(req) {
  const header = String(req.headers?.authorization || '');
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : '';
}
