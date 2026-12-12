/**
 * What an AI says it is doing right now (decision D9, MCP tool office_set_status).
 * One row per agent, replaced on every report. Not written to the audit log:
 * status pings are frequent and would crowd out real actions in the 7-day log.
 */
import { clean } from './hqApprovals.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError } from './hqWorkspaceService.js';

export const HQ_AGENT_STATUSES = Object.freeze(['working', 'break', 'blocked']);
export const HQ_AGENT_STATUS_NOTE_MAX = 80;

/** @returns {Promise<{ status: string, note: string | null, updatedAt: string }>} */
export async function setHqAgentStatus(db, agent, input, now = new Date()) {
  const status = String(input?.status || '');
  if (!HQ_AGENT_STATUSES.includes(status)) throw new HqError('HQ_STATUS_INVALID', 400);
  const note = clean(input?.note, HQ_AGENT_STATUS_NOTE_MAX).replace(/\s+/g, ' ') || null;
  const updatedAt = now.toISOString();
  await ensureHqSchema(db);
  await db
    .prepare(
      `INSERT INTO hq_agent_status (agent_id, workspace_id, status, note, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (agent_id) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at
       WHERE hq_agent_status.workspace_id = excluded.workspace_id`
    )
    .run(agent.agentId, agent.workspaceId, status, note, updatedAt);
  return { status, note, updatedAt };
}
