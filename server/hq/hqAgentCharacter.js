/**
 * Which crew character an AI appears as in the Mooncrew office, chosen by an
 * owner/admin. One row per agent; no row means "pick automatically".
 */
import { isHqCrewCharacter } from '../../src/shared/hqCrewCharacters.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError } from './hqWorkspaceService.js';

/** @returns {Promise<string | null>} the stored character, or null after a reset */
export async function setHqAgentCharacter(db, workspaceId, agentId, character, now = new Date()) {
  await ensureHqSchema(db);
  if (character === null) {
    await db.prepare('DELETE FROM hq_agent_character WHERE agent_id = ? AND workspace_id = ?').run(agentId, workspaceId);
    return null;
  }
  if (!isHqCrewCharacter(character)) throw new HqError('HQ_CHARACTER_INVALID', 400);
  await db
    .prepare(
      `INSERT INTO hq_agent_character (agent_id, workspace_id, character_key, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (agent_id) DO UPDATE SET character_key = excluded.character_key, updated_at = excluded.updated_at
       WHERE hq_agent_character.workspace_id = excluded.workspace_id`
    )
    .run(agentId, workspaceId, character, now.toISOString());
  return character;
}
