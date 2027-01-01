/**
 * Account export and deletion (G9: store review + GDPR/PIPA).
 * Deletion is immediate and hard: owned workspaces and every child row go.
 * The audit trail keeps only a salted hash of the deleted user id.
 */
import crypto from 'node:crypto';
import { HQ_USAGE_EXPORT_SELECT } from './hqUsage.js';
import { ensureHqSchema } from './hqSchema.js';
import { ensureScaleGuardTables } from '../rateLimitStore.js';
import { appendHqAudit } from './hqAuditLog.js';
import { toPublicUser } from './hqUserStore.js';
import { HqError } from './hqWorkspaceService.js';
import { resolveHqRealtimeConfig } from './hqRealtime.js';
import { rememberMemberToClose, rememberRoomsToClose } from './hqRoomClosures.js';

const WORKSPACE_CHILD_TABLES = Object.freeze([
  'hq_agents',
  'hq_connector_credentials',
  'hq_entitlements',
  'hq_usage_daily',
  'hq_audit_log',
  'hq_members',
  'hq_agent_tokens',
  'hq_approvals',
  'hq_agent_status',
  'hq_agent_character',
  'hq_agent_progress',
  'hq_agent_work_log',
  'hq_member_closures',
]);

async function ownedWorkspaceIds(db, userId) {
  const rows = await db.prepare('SELECT id FROM hq_workspaces WHERE owner_user_id = ? ORDER BY id ASC').all(userId);
  return rows.map((r) => String(r.id)).sort();
}

/** Other people in a workspace are not the exporting member's data: their ids become one neutral word. */
const maskOthers = (value, userId) => (String(value ?? '').startsWith('usr_') && String(value) !== userId ? 'other-member' : value);

async function exportWorkspace(db, workspaceId, userId) {
  const [workspace, agents, entitlements, usage, audit] = await Promise.all([
    db.prepare('SELECT id, name, template_id, plan, region, created_at FROM hq_workspaces WHERE id = ?').get(workspaceId),
    db.prepare('SELECT id, display_name, tool_kind, appearance_json, appearance_reason, created_at FROM hq_agents WHERE workspace_id = ?').all(workspaceId),
    db.prepare('SELECT * FROM hq_entitlements WHERE workspace_id = ?').get(workspaceId),
    db.prepare(HQ_USAGE_EXPORT_SELECT).all(workspaceId),
    db.prepare('SELECT actor, action, meta_json, at FROM hq_audit_log WHERE workspace_id = ? ORDER BY at ASC').all(workspaceId),
  ]);
  // Export only this member's confirmation, never the ciphertext or another member's answer.
  const connectors = await db
    .prepare(`SELECT provider, masked_prefix, created_at, CASE WHEN age_confirmed_by = ? THEN age_confirmed_at END AS age_confirmed_at
              FROM hq_connector_credentials WHERE workspace_id = ?`)
    .all(userId, workspaceId);
  const [agentStatus, agentCharacters, agentProgress, agentWorkLog, approvals, members] = await Promise.all([
    db.prepare('SELECT agent_id, status, note, updated_at FROM hq_agent_status WHERE workspace_id = ?').all(workspaceId),
    db.prepare('SELECT agent_id, character_key, updated_at FROM hq_agent_character WHERE workspace_id = ?').all(workspaceId),
    db
      .prepare('SELECT agent_id, tasks_total, streak_days, best_streak, last_active_day, updated_at FROM hq_agent_progress WHERE workspace_id = ?')
      .all(workspaceId),
    db
      .prepare(
        'SELECT id, agent_id, note, started_at, ended_at, end_status, result FROM hq_agent_work_log WHERE workspace_id = ? ORDER BY started_at ASC, id ASC'
      )
      .all(workspaceId),
    db
      .prepare('SELECT id, agent_id, title, detail, status, decision_note, created_at, decided_at FROM hq_approvals WHERE workspace_id = ? ORDER BY created_at ASC')
      .all(workspaceId),
    db.prepare('SELECT user_id, role, created_at FROM hq_members WHERE workspace_id = ?').all(workspaceId),
  ]);
  return {
    workspace, agents, agentStatus, agentCharacters, agentProgress, agentWorkLog, approvals, entitlements, connectors,
    // Nothing was read for an unknown day, so its count of errors is not known either.
    usage: usage.map((u) => (u.state === 'unknown' ? { ...u, errors: null } : u)),
    members: members.map((m) => ({ ...m, user_id: maskOthers(m.user_id, userId) })),
    audit: audit.map((a) => ({ ...a, actor: maskOthers(a.actor, userId) })),
  };
}

const countRows = async (db, table, ids, extra = '') => {
  if (!ids.length) return 0;
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id IN (${ids.map(() => '?').join(', ')})${extra}`).get(...ids);
  return Number(row?.n || 0);
};

/** What the account screen shows before a deletion: counted from the same workspaces deleteHqAccount removes. */
export async function summarizeHqAccount(db, userId) {
  await ensureHqSchema(db);
  const ids = await ownedWorkspaceIds(db, userId);
  const [agents, workLog, keys, connectors, memberships] = await Promise.all([
    countRows(db, 'hq_agents', ids),
    countRows(db, 'hq_agent_work_log', ids),
    countRows(db, 'hq_agent_tokens', ids),
    countRows(db, 'hq_connector_credentials', ids),
    db.prepare('SELECT COUNT(*) AS n FROM hq_members m JOIN hq_workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? AND w.owner_user_id <> ?').get(userId, userId),
  ]);
  return { workspaces: ids.length, agents, workLog, keys, connectors, otherWorkspaces: Number(memberships?.n || 0) };
}

const SHARED_OFFICES_NOTE =
  'Offices that belong to someone else. Here are your role, the approvals you decided with your own notes, and your activity. ' +
  'What the requests said, which AIs they came from and the details of each activity belong to that office and are left out.';

/** In an office of somebody else, only what this member did and what describes the member. Never the rows or words of others. */
async function exportSharedOffices(db, userId) {
  const offices = await db
    .prepare(`SELECT w.id, w.name, m.role, m.created_at FROM hq_members m JOIN hq_workspaces w ON w.id = m.workspace_id
              WHERE m.user_id = ? AND w.owner_user_id <> ? ORDER BY m.created_at ASC, w.id ASC`)
    .all(userId, userId);
  const shared = [];
  for (const { id, name, role, created_at } of offices) {
    const [approvals, audit] = await Promise.all([
      db.prepare('SELECT status, decision_note, decided_at FROM hq_approvals WHERE workspace_id = ? AND decided_by = ? ORDER BY decided_at ASC, id ASC').all(id, userId),
      db.prepare('SELECT action, at FROM hq_audit_log WHERE workspace_id = ? AND actor = ? ORDER BY at ASC, id ASC').all(id, userId),
    ]);
    shared.push({ name, role, joined_at: created_at, approvals, audit });
  }
  return shared;
}

export async function exportHqAccount(db, userId, now = new Date()) {
  await ensureHqSchema(db);
  const user = await db.prepare('SELECT * FROM hq_users WHERE id = ? AND deleted_at IS NULL').get(userId);
  if (!user) return null;
  const ids = await ownedWorkspaceIds(db, userId);
  const workspaces = [];
  for (const id of ids) {
    workspaces.push(await exportWorkspace(db, id, userId));
  }
  const otherWorkspaceKeyConfirmations = await db
    .prepare(`SELECT c.workspace_id, c.provider, c.age_confirmed_at FROM hq_connector_credentials c
              JOIN hq_workspaces w ON w.id = c.workspace_id WHERE c.age_confirmed_by = ? AND w.owner_user_id <> ?`)
    .all(userId, userId);
  return {
    format: 'hq-account-export/v1', exportedAt: now.toISOString(),
    user: { ...toPublicUser(user), providerUserId: String(user.provider_subject), ageConfirmedAt: user.age_confirmed_at ?? null, otherWorkspaceKeyConfirmations },
    workspaces,
    sharedOffices: await exportSharedOffices(db, userId),
    sharedOfficesNote: SHARED_OFFICES_NOTE,
  };
}

export async function deleteHqAccount(db, userId, env = process.env) {
  await ensureHqSchema(db);
  await ensureScaleGuardTables(db);
  const { ids, revokedWorkspaceIds } = await db.transaction(async (tx) => {
    const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    // A second request for the same account finds it gone: nothing more to delete, no second record.
    if (!(await tx.prepare(`SELECT id FROM hq_users WHERE id = ?${lock}`).get(userId))) throw new HqError('HQ_AUTH_REQUIRED', 401);
    const ownedIds = await ownedWorkspaceIds(tx, userId);
    const memberRows = await tx.prepare('SELECT workspace_id FROM hq_members WHERE user_id = ?').all(userId);
    const memberIds = [...new Set([...ownedIds, ...memberRows.map((r) => String(r.workspace_id))])].sort();
    if (tx.dialect === 'postgres') {
      // Lock the entitlements of every workspace this person is in, in ascending workspace_id order, before deleting
      // any row: writes there wait, and two members leaving at once cannot block each other.
      for (const id of memberIds) {
        await tx.prepare('SELECT workspace_id FROM hq_entitlements WHERE workspace_id = ? FOR UPDATE').get(id);
      }
    }
    for (const id of ownedIds) {
      for (const table of WORKSPACE_CHILD_TABLES) {
        await tx.prepare(`DELETE FROM ${table} WHERE workspace_id = ?`).run(id);
      }
      await tx.prepare('DELETE FROM hq_workspaces WHERE id = ?').run(id);
    }
    const realtimeOn = resolveHqRealtimeConfig(env) !== null;
    await rememberRoomsToClose(tx, ownedIds, realtimeOn);
    await rememberMemberToClose(tx, memberIds.filter((id) => !ownedIds.includes(id)), userId, realtimeOn);
    // The policy promises that keys a member registered go with the account, also those in another office.
    await tx.prepare('DELETE FROM hq_connector_credentials WHERE age_confirmed_by = ?').run(userId);
    await tx.prepare('DELETE FROM hq_members WHERE user_id = ?').run(userId);
    await tx.prepare('DELETE FROM hq_sessions WHERE user_id = ?').run(userId);
    await tx.prepare('DELETE FROM hq_users WHERE id = ?').run(userId);
    // The per-member write counter carries the account id, so it goes too.
    await tx.prepare('DELETE FROM rate_limit_buckets WHERE bucket_key = ?').run(`hq:write:${userId}`);
    // The proof of deletion stands or falls with the deletion itself.
    const salt = String(env.HQ_AUDIT_HASH_SALT || 'hq-audit');
    const userHash = crypto.createHash('sha256').update(`${salt}:${userId}`).digest('hex').slice(0, 16);
    await appendHqAudit(tx, { actor: 'system', action: 'account.deleted', meta: { userHash, workspaces: ownedIds.length } }, new Date(), { ensureSchema: false });
    return { ids: ownedIds, revokedWorkspaceIds: memberIds };
  });
  return { deletedWorkspaces: ids.length, deletedWorkspaceIds: ids, revokedWorkspaceIds };
}
