/**
 * HQ workspaces, memberships, agents and entitlements. Every read is scoped
 * by membership so one tenant can never see another tenant's rows.
 */
import crypto from 'node:crypto';
import { ensureHqSchema } from './hqSchema.js';
import { HQ_MAX_OWNED_WORKSPACES } from './hqConfig.js';
import { appendHqAudit } from './hqAuditLog.js';
import { toHqAgentProgress } from './hqAgentProgress.js';
import { HQ_AVATAR_LAYERS, normalizeHqPartId } from '../../src/shared/hqAvatarCatalog.js';
import {
  canAddAgent,
  consumeAppearanceRechoose,
  defaultEntitlementsForPlan,
  evaluateAppearanceChange,
} from './hqEntitlements.js';

export const HQ_TEMPLATES = Object.freeze(['oled-noir', 'studio-loft', 'home-office']);
export const HQ_TOOL_KINDS = Object.freeze(['claude', 'chatgpt', 'cursor', 'gemini', 'antigravity', 'local', 'other']);

/** Only these roles may change a workspace. */
export const HQ_MANAGER_ROLES = Object.freeze(['owner', 'admin']);

export class HqError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function cleanName(value, fallback, max = 60) {
  const text = Array.from(String(value ?? ''))
    .filter((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f)
    .join('')
    .trim()
    .slice(0, max);
  return text || fallback;
}

function toWorkspace(row) {
  return {
    id: String(row.id),
    name: String(row.name),
    templateId: String(row.template_id),
    plan: String(row.plan),
    region: String(row.region),
    role: row.role ? String(row.role) : undefined,
    createdAt: String(row.created_at),
  };
}

export function toEntitlements(row) {
  return {
    plan: String(row.plan),
    maxAgents: Number(row.max_agents),
    appearanceChange: Number(row.appearance_change) === 1,
    appearanceRechooseRemaining: Number(row.appearance_rechoose_remaining),
    geminiBriefDaily: Number(row.gemini_brief_daily),
    retentionDays: Number(row.retention_days),
  };
}

/** The AI's own last status (decision D9); null when it never reported. */
function toReportedStatus(row) {
  if (!row?.status_value) return null;
  return { status: String(row.status_value), note: row.status_note ? String(row.status_note) : null, updatedAt: String(row.status_updated_at) };
}

/** Parses a stored look and maps part ids renamed since it was saved. */
function readStoredLook(json) {
  const look = JSON.parse(String(json));
  if (!look || typeof look !== 'object') return null;
  return Object.fromEntries(
    Object.entries(look).map(([layer, id]) => [layer, HQ_AVATAR_LAYERS.includes(layer) ? normalizeHqPartId(layer, String(id)) : id])
  );
}

function toAgent(row) {
  return {
    id: String(row.id),
    displayName: String(row.display_name),
    toolKind: String(row.tool_kind),
    appearance: row.appearance_json ? readStoredLook(row.appearance_json) : null,
    appearanceReason: row.appearance_reason ? String(row.appearance_reason) : null,
    appearanceProposal: row.appearance_proposal_json
      ? { appearance: readStoredLook(row.appearance_proposal_json), reason: String(row.appearance_proposal_reason || '') }
      : null,
    // A status that came with a replaced key no longer describes the AI; its past work stays in the log.
    reportedStatus: ['none', 'report'].includes(row.key_report_state) ? null : toReportedStatus(row),
    // Undefined for a key made before this was recorded: the page then goes by all earlier activity.
    checkedInWithCurrentKey: row.key_report_state ? row.key_report_state !== 'none' : undefined,
    character: row.character_value ? String(row.character_value) : null,
    progress: toHqAgentProgress(row),
    createdAt: String(row.created_at),
  };
}

/**
 * Locks the workspace entitlement row on PostgreSQL and rejects deleted workspaces.
 * With `managerId`, the person is checked again inside the write itself: the route's check may be older than
 * the deletion of their account. The order (person, then workspace) is the one the deletion uses.
 * @param {any} tx
 * @param {string} workspaceId
 * @param {string | null} [managerId]
 */
export async function lockHqWorkspace(tx, workspaceId, managerId = null) {
  const pg = tx.dialect === 'postgres';
  if (managerId) {
    const person = await tx.prepare(`SELECT id FROM hq_users WHERE id = ? AND deleted_at IS NULL${pg ? ' FOR SHARE' : ''}`).get(managerId);
    if (!person) throw new HqError('HQ_AUTH_REQUIRED', 401);
  }
  const entRow = await tx.prepare(`SELECT * FROM hq_entitlements WHERE workspace_id = ?${pg ? ' FOR UPDATE' : ''}`).get(workspaceId);
  if (!entRow) throw new HqError('HQ_WORKSPACE_NOT_FOUND', 404);
  if (managerId) {
    const member = await tx.prepare('SELECT role FROM hq_members WHERE workspace_id = ? AND user_id = ?').get(workspaceId, managerId);
    if (!member) throw new HqError('HQ_WORKSPACE_NOT_FOUND', 404);
    if (!HQ_MANAGER_ROLES.includes(String(member.role))) throw new HqError('HQ_ROLE_REQUIRED', 403);
  }
  return entRow;
}

async function insertWorkspaceInTx(tx, userId, input, now, auditActor) {
  const templateId = HQ_TEMPLATES.includes(input.templateId) ? input.templateId : 'home-office';
  const id = `ws_${crypto.randomUUID()}`;
  const at = now.toISOString();
  const ent = defaultEntitlementsForPlan('beta_free');
  const owned = await tx.prepare('SELECT COUNT(*) AS n FROM hq_workspaces WHERE owner_user_id = ?').get(userId);
  if (Number(owned?.n || 0) >= HQ_MAX_OWNED_WORKSPACES) throw new HqError('HQ_WORKSPACE_LIMIT', 403);
  await tx
    .prepare('INSERT INTO hq_workspaces (id, name, template_id, plan, region, owner_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, cleanName(input.name, 'My HQ'), templateId, ent.plan, 'asia-northeast3', userId, at);
  await tx
    .prepare('INSERT INTO hq_members (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
    .run(id, userId, 'owner', at);
  await tx
    .prepare(
      `INSERT INTO hq_entitlements (workspace_id, plan, max_agents, appearance_change, appearance_rechoose_remaining,
       gemini_brief_daily, retention_days, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, ent.plan, ent.maxAgents, ent.appearanceChange ? 1 : 0, ent.appearanceRechooseRemaining, ent.geminiBriefDaily, ent.retentionDays, at);
  if (auditActor) {
    await appendHqAudit(
      tx,
      { workspaceId: id, actor: auditActor, action: 'workspace.create', meta: { templateId } },
      now,
      { ensureSchema: false }
    );
  }
  return id;
}

/**
 * @param {any} db
 * @param {string} userId
 * @param {Record<string, any>} [input]
 * @param {Date} [now]
 * @param {{ auditActor?: string | null }} [options]
 */
export async function createWorkspace(db, userId, input = {}, now = new Date(), { auditActor = null } = {}) {
  await ensureHqSchema(db);
  // Count and insert share one transaction; on Postgres the user row lock serializes parallel creates.
  const id = await db.transaction(async (tx) => {
    const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const user = await tx.prepare(`SELECT id FROM hq_users WHERE id = ? AND deleted_at IS NULL${lockSuffix}`).get(userId);
    if (!user) throw new HqError('HQ_AUTH_REQUIRED', 401);
    return insertWorkspaceInTx(tx, userId, input, now, auditActor);
  });
  return getWorkspaceForMember(db, userId, id);
}

/**
 * Returns the user's earliest workspace, creating `My HQ` once if they belong
 * to none. Locking `hq_users` serializes concurrent first logins on PostgreSQL.
 * @param {any} db
 * @param {string} userId
 * @param {Record<string, any>} [input]
 * @param {Date} [now]
 */
export async function ensureDefaultWorkspace(db, userId, input = { name: 'My HQ' }, now = new Date()) {
  await ensureHqSchema(db);
  const id = await db.transaction(async (tx) => {
    const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const user = await tx.prepare(`SELECT id FROM hq_users WHERE id = ? AND deleted_at IS NULL${lockSuffix}`).get(userId);
    if (!user) throw new HqError('HQ_AUTH_REQUIRED', 401);
    const existing = await tx
      .prepare(
        `SELECT w.id FROM hq_workspaces w JOIN hq_members m ON m.workspace_id = w.id
         WHERE m.user_id = ? ORDER BY w.created_at ASC, w.id ASC LIMIT 1`
      )
      .get(userId);
    if (existing) return String(existing.id);
    return insertWorkspaceInTx(tx, userId, input, now, null);
  });
  return getWorkspaceForMember(db, userId, id);
}

export async function listWorkspacesForUser(db, userId) {
  await ensureHqSchema(db);
  const rows = await db
    .prepare(
      `SELECT w.*, m.role FROM hq_workspaces w JOIN hq_members m ON m.workspace_id = w.id
       WHERE m.user_id = ? ORDER BY w.created_at ASC`
    )
    .all(userId);
  return rows.map(toWorkspace);
}

/** Returns the workspace only if `userId` is a member; otherwise throws 404 (no existence leak). */
export async function getWorkspaceForMember(db, userId, workspaceId) {
  await ensureHqSchema(db);
  const row = await db
    .prepare(
      `SELECT w.*, m.role FROM hq_workspaces w JOIN hq_members m ON m.workspace_id = w.id
       WHERE m.user_id = ? AND w.id = ?`
    )
    .get(userId, String(workspaceId || ''));
  if (!row) throw new HqError('HQ_WORKSPACE_NOT_FOUND', 404);
  return toWorkspace(row);
}

export async function getEntitlements(db, workspaceId) {
  const row = await db.prepare('SELECT * FROM hq_entitlements WHERE workspace_id = ?').get(workspaceId);
  if (!row) throw new HqError('HQ_WORKSPACE_NOT_FOUND', 404);
  return toEntitlements(row);
}

export async function listAgents(db, workspaceId) {
  const rows = await db
    .prepare(
      `SELECT a.*, s.status AS status_value, s.note AS status_note, s.updated_at AS status_updated_at, c.character_key AS character_value,
              t.report_state AS key_report_state,
              p.tasks_total AS progress_tasks, p.streak_days AS progress_streak, p.best_streak AS progress_best, p.last_active_day AS progress_day
       FROM hq_agents a LEFT JOIN hq_agent_status s ON s.agent_id = a.id AND s.workspace_id = a.workspace_id
       LEFT JOIN hq_agent_tokens t ON t.agent_id = a.id AND t.workspace_id = a.workspace_id
       LEFT JOIN hq_agent_character c ON c.agent_id = a.id AND c.workspace_id = a.workspace_id
       LEFT JOIN hq_agent_progress p ON p.agent_id = a.id AND p.workspace_id = a.workspace_id
       WHERE a.workspace_id = ? ORDER BY a.created_at ASC, a.id ASC`
    )
    .all(workspaceId);
  return rows.map(toAgent);
}

/**
 * Count + insert run in one transaction so parallel requests cannot pass the agent cap.
 * @param {any} db
 * @param {string} workspaceId
 * @param {Record<string, any>} [input]
 * @param {Date} [now]
 * @param {{ auditActor?: string | null }} [options]
 */
export async function createAgent(db, workspaceId, input = {}, now = new Date(), { auditActor = null } = {}) {
  await ensureHqSchema(db);
  const toolKind = HQ_TOOL_KINDS.includes(input.toolKind) ? input.toolKind : 'other';
  const id = `agt_${crypto.randomUUID()}`;
  return db.transaction(async (tx) => {
    const entRow = await lockHqWorkspace(tx, workspaceId, auditActor);
    const countRow = await tx.prepare('SELECT COUNT(*) AS n FROM hq_agents WHERE workspace_id = ?').get(workspaceId);
    if (!canAddAgent(toEntitlements(entRow), Number(countRow?.n || 0))) {
      throw new HqError('HQ_ENTITLEMENT_MAX_AGENTS', 403);
    }
    await tx
      .prepare('INSERT INTO hq_agents (id, workspace_id, display_name, tool_kind, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, workspaceId, cleanName(input.displayName, 'New AI', 40), toolKind, now.toISOString());
    const agent = toAgent(await tx.prepare('SELECT * FROM hq_agents WHERE id = ?').get(id));
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId, actor: auditActor, action: 'agent.create', meta: { agentId: agent.id, toolKind: agent.toolKind } },
        now,
        { ensureSchema: false }
      );
    }
    return agent;
  });
}

async function getAgentRow(db, workspaceId, agentId, lockSuffix = '') {
  const row = await db
    .prepare(`SELECT * FROM hq_agents WHERE id = ? AND workspace_id = ?${lockSuffix}`)
    .get(String(agentId || ''), workspaceId);
  if (!row) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
  return row;
}

/**
 * Applies an appearance choice under the entitlement rules (decisions #6 and #15).
 * When `proposal` is omitted, reads the pending proposal inside the transaction.
 * Otherwise `proposal.appearance` must already be validated against the avatar catalog.
 * @param {any} db
 * @param {string} workspaceId
 * @param {string} agentId
 * @param {{ appearance: Record<string, unknown>, reason?: string }} [proposal]
 * @param {{ auditActor?: string | null }} [options]
 */
export async function setAgentAppearance(db, workspaceId, agentId, proposal = undefined, { auditActor = null } = {}) {
  await ensureHqSchema(db);
  return db.transaction(async (tx) => {
    const entRow = await lockHqWorkspace(tx, workspaceId, auditActor);
    const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const ent = toEntitlements(entRow);
    const row = await getAgentRow(tx, workspaceId, agentId, lockSuffix);
    let choice = proposal;
    if (!choice) {
      const appearance = row.appearance_proposal_json ? readStoredLook(row.appearance_proposal_json) : null;
      if (!appearance) throw new HqError('HQ_APPEARANCE_NO_PROPOSAL', 409);
      choice = { appearance, reason: String(row.appearance_proposal_reason || '') };
    }
    const verdict = evaluateAppearanceChange(ent, { hasAppearance: Boolean(row.appearance_json) });
    if (!verdict.allowed) throw new HqError('HQ_APPEARANCE_LOCKED', 403);
    const at = new Date();
    if (verdict.consumesRechoose) {
      const next = consumeAppearanceRechoose(ent);
      await tx
        .prepare('UPDATE hq_entitlements SET appearance_rechoose_remaining = ?, updated_at = ? WHERE workspace_id = ?')
        .run(next.appearanceRechooseRemaining, at.toISOString(), workspaceId);
    }
    await tx
      .prepare('UPDATE hq_agents SET appearance_json = ?, appearance_reason = ?, appearance_proposal_json = NULL, appearance_proposal_reason = NULL WHERE id = ? AND workspace_id = ?')
      .run(JSON.stringify(choice.appearance), cleanName(choice.reason, '', 280) || null, row.id, workspaceId);
    const updated = await getAgentRow(tx, workspaceId, agentId);
    const agent = toAgent(updated);
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId, actor: auditActor, action: 'appearance.accept', meta: { agentId: agent.id, reason: verdict.reason } },
        at,
        { ensureSchema: false }
      );
    }
    return { agent, verdict };
  });
}
