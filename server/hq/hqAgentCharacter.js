/**
 * Which crew character an AI appears as in the Mooncrew office, chosen by an
 * owner/admin. One row per agent; no row means "pick automatically".
 */
import { isHqCrewCharacter } from '../../src/shared/hqCrewCharacters.js';
import { appendHqAudit } from './hqAuditLog.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';

/**
 * @param {any} db
 * @param {string} workspaceId
 * @param {string} agentId
 * @param {string | null} character
 * @param {Date} [now]
 * @param {{ auditActor?: string | null }} [options]
 * @returns {Promise<string | null>} the stored character, or null after a reset
 */
export async function setHqAgentCharacter(db, workspaceId, agentId, character, now = new Date(), { auditActor = null } = {}) {
  if (character !== null && !isHqCrewCharacter(character)) throw new HqError('HQ_CHARACTER_INVALID', 400);
  await ensureHqSchema(db);
  return db.transaction(async (tx) => {
    await lockHqWorkspace(tx, workspaceId, auditActor);
    const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const known = await tx.prepare(`SELECT id FROM hq_agents WHERE id = ? AND workspace_id = ?${lockSuffix}`).get(agentId, workspaceId);
    if (!known) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
    if (character === null) {
      await tx.prepare('DELETE FROM hq_agent_character WHERE agent_id = ? AND workspace_id = ?').run(agentId, workspaceId);
    } else {
      await tx
        .prepare(
          `INSERT INTO hq_agent_character (agent_id, workspace_id, character_key, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (agent_id) DO UPDATE SET character_key = excluded.character_key, updated_at = excluded.updated_at
           WHERE hq_agent_character.workspace_id = excluded.workspace_id`
        )
        .run(agentId, workspaceId, character, now.toISOString());
    }
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId, actor: auditActor, action: 'agent.character', meta: { agentId, character } },
        now,
        { ensureSchema: false }
      );
    }
    return character;
  });
}
