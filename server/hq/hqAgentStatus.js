/**
 * What an AI says it is doing right now (decision D9, MCP tool office_set_status).
 * One status row per agent (replaced on every report) plus a 90-day work log
 * row per run of work. Not written to the audit log: status pings are frequent
 * and would crowd out real actions in the 7-day log.
 */
import crypto from 'node:crypto';
import { clean } from './hqApprovals.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';

export const HQ_AGENT_STATUSES = Object.freeze(['working', 'break', 'blocked']);
export const HQ_AGENT_STATUS_NOTE_MAX = 80;
export const HQ_AGENT_STATUS_RESULT_MAX = 200;

const cleanText = (value, max) => clean(value, max).replace(/\s+/g, ' ') || null;

/**
 * @typedef {{
 *   id: string,
 *   agentId: string,
 *   agentName: string | null,
 *   note: string | null,
 *   startedAt: string,
 *   endedAt: string | null,
 *   endStatus: string | null,
 *   result: string | null,
 *   resultReportedByAi: boolean,
 * }} HqAgentWorkLogEntry `result` is the AI's own words, not verified by the server.
 */

/** A stop with a runId applies only while that run is the newest one. Older clients omit it. */
export async function setHqAgentStatus(db, agent, input, now = new Date()) {
  const status = String(input?.status || '');
  if (!HQ_AGENT_STATUSES.includes(status)) throw new HqError('HQ_STATUS_INVALID', 400);
  const note = cleanText(input?.note, HQ_AGENT_STATUS_NOTE_MAX);
  const result = cleanText(input?.result, HQ_AGENT_STATUS_RESULT_MAX);
  await ensureHqSchema(db);
  let updatedAt = now.toISOString();
  return db.transaction(async (tx) => {
    await lockHqWorkspace(tx, agent.workspaceId);
    await agent.key?.assertCurrent(tx);
    // Lock the agent row on Postgres so parallel calls cannot both see no open run.
    // No row means that the account was deleted after the token check: write nothing.
    const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const known = await tx.prepare(`SELECT id FROM hq_agents WHERE id = ? AND workspace_id = ?${lock}`).get(agent.agentId, agent.workspaceId);
    if (!known) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
    await agent.key?.markReported(tx);
    const newest = await tx
      .prepare(
        `SELECT id, note, ended_at FROM hq_agent_work_log
         WHERE agent_id = ? AND workspace_id = ?
         ORDER BY CASE WHEN ended_at IS NULL THEN 0 ELSE 1 END, started_at DESC, id DESC LIMIT 1`
      )
      .get(agent.agentId, agent.workspaceId);
    const open = newest && !newest.ended_at ? newest : null;

    if (status !== 'working' && input.runId !== undefined) {
      const ownRun = typeof input.runId === 'string' && /^wrk_[\w-]{1,128}$/.test(input.runId);
      if (ownRun && result) {
        await tx
          .prepare(`UPDATE hq_agent_work_log SET result = ? WHERE id = ? AND agent_id = ? AND workspace_id = ?
                    AND ended_at IS NOT NULL AND result IS NULL`)
          .run(result, input.runId, agent.agentId, agent.workspaceId);
      }
      // The newest run may already have ended: blocked, then break is one AI changing its own state.
      if (!ownRun || input.runId !== newest?.id) return { applied: false, reason: 'RUN_NOT_CURRENT' };
    }

    // Calls can get the lock in another order than they arrived: time never goes back for one agent.
    const last = await tx.prepare('SELECT updated_at FROM hq_agent_status WHERE agent_id = ? AND workspace_id = ?').get(agent.agentId, agent.workspaceId);
    // One millisecond apart, so that paging by time never skips an entry of the same agent.
    if (last && String(last.updated_at) >= updatedAt) updatedAt = new Date(Date.parse(String(last.updated_at)) + 1).toISOString();
    const statusRes = await tx
      .prepare(
        `INSERT INTO hq_agent_status (agent_id, workspace_id, status, note, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (agent_id) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at
         WHERE hq_agent_status.workspace_id = excluded.workspace_id`
      )
      .run(agent.agentId, agent.workspaceId, status, note, updatedAt);
    if (Number(statusRes?.changes ?? 1) === 0) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
    await agent.key?.markStatusReported(tx);
    const applied = { applied: true, status, note, updatedAt, runId: null };

    if (status === 'working') {
      if (open && (!note || (open.note ?? null) === note)) return { ...applied, runId: open.id };
      if (open) {
        await tx
          .prepare('UPDATE hq_agent_work_log SET ended_at = ?, end_status = ? WHERE agent_id = ? AND workspace_id = ? AND ended_at IS NULL')
          .run(updatedAt, 'next', agent.agentId, agent.workspaceId);
      }
      const runId = `wrk_${crypto.randomUUID()}`;
      await tx
        .prepare(
          `INSERT INTO hq_agent_work_log (id, workspace_id, agent_id, note, started_at, ended_at, end_status, result)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL)`
        )
        .run(runId, agent.workspaceId, agent.agentId, note, updatedAt);
      return { ...applied, runId };
    }

    if (!open) return applied;
    // A break says the AI stopped, not that the work is finished.
    const endStatus = status === 'break' ? 'stopped' : 'blocked';
    await tx
      .prepare(
        'UPDATE hq_agent_work_log SET ended_at = ?, end_status = ?, result = ? WHERE agent_id = ? AND workspace_id = ? AND ended_at IS NULL'
      )
      .run(updatedAt, endStatus, result, agent.agentId, agent.workspaceId);
    return applied;
  });
}

/**
 * @param {any} db
 * @param {string} workspaceId
 * @param {{ limit?: unknown, before?: unknown, agentId?: unknown }} [page]
 * @returns {Promise<HqAgentWorkLogEntry[]>}
 */
export async function listHqWorkLog(db, workspaceId, { limit = 50, before, agentId } = {}) {
  await ensureHqSchema(db);
  const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit) || 50)));
  const beforeRaw = before === undefined || before === null ? '' : String(before).trim();
  let beforeIso = null;
  if (beforeRaw) {
    const beforeMs = Date.parse(beforeRaw);
    if (!Number.isFinite(beforeMs)) throw new HqError('HQ_WORK_LOG_BEFORE_INVALID', 400);
    beforeIso = new Date(beforeMs).toISOString();
  }
  const agentIdRaw = agentId === undefined || agentId === null ? '' : String(agentId).trim();
  const where = [
    'l.workspace_id = ?',
    ...(agentIdRaw ? ['l.agent_id = ?'] : []),
    ...(beforeIso ? ['l.started_at < ?'] : []),
  ].join(' AND ');
  const params = [
    workspaceId,
    ...(agentIdRaw ? [agentIdRaw] : []),
    ...(beforeIso ? [beforeIso] : []),
    safeLimit,
  ];
  const rows = await db
    .prepare(
      `SELECT l.id, l.agent_id, a.display_name AS agent_name, l.note, l.started_at, l.ended_at, l.end_status, l.result
       FROM hq_agent_work_log l
       LEFT JOIN hq_agents a ON a.id = l.agent_id AND a.workspace_id = l.workspace_id
       WHERE ${where}
       ORDER BY l.started_at DESC, l.id DESC LIMIT ?`
    )
    .all(...params);
  return rows.map((row) => {
    const reportedResult = row.result ? String(row.result) : null;
    return {
      id: String(row.id),
      agentId: String(row.agent_id),
      agentName: row.agent_name ? String(row.agent_name) : null,
      note: row.note ? String(row.note) : null,
      startedAt: String(row.started_at),
      endedAt: row.ended_at ? String(row.ended_at) : null,
      endStatus: row.end_status ? String(row.end_status) : null,
      // Self-reported by the AI, not verified by the server.
      result: reportedResult,
      resultReportedByAi: reportedResult !== null,
    };
  });
}
