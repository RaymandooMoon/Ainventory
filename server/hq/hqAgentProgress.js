/**
 * Lifetime progress per AI for the Charm view: approval requests and look proposals sent, plus the day streak.
 * The audit log is kept for 7 days only, so level and streak would shrink without
 * this counter. One row per agent, updated in a single upsert so parallel tool
 * calls cannot lose an increment. Days follow the Seoul calendar (YYYY-MM-DD).
 */
import { hqActivityDay } from '../../src/shared/hqActivityDay.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';

const DAY_MS = 86_400_000;

/**
 * Same-day events keep the streak, the next day extends it, a gap restarts it; older days change nothing.
 * Compares the time of the last event, not last_active_day: rows written before the switch hold UTC days there.
 */
const NEXT_STREAK = `CASE
  WHEN hq_agent_progress.updated_at >= ? THEN hq_agent_progress.streak_days
  WHEN hq_agent_progress.updated_at >= ? THEN hq_agent_progress.streak_days + 1
  ELSE 1 END`;

/**
 * Writes one progress update inside a transaction that already holds the workspace lock.
 * @param {any} tx
 * @param {{ workspaceId: string, agentId: string, task: boolean }} activity
 * @param {Date} [now]
 */
export async function upsertHqAgentActivity(tx, { workspaceId, agentId, task }, now = new Date()) {
  const today = hqActivityDay(now.getTime());
  const dayStart = Date.parse(`${today}T00:00:00+09:00`);
  const starts = [new Date(dayStart).toISOString(), new Date(dayStart - DAY_MS).toISOString()];
  await tx
    .prepare(
      `INSERT INTO hq_agent_progress (agent_id, workspace_id, tasks_total, streak_days, best_streak, last_active_day, updated_at)
       VALUES (?, ?, ?, 1, 1, ?, ?)
       ON CONFLICT (agent_id) DO UPDATE SET
         tasks_total = hq_agent_progress.tasks_total + excluded.tasks_total,
         streak_days = ${NEXT_STREAK},
         best_streak = CASE WHEN ${NEXT_STREAK} > hq_agent_progress.best_streak THEN ${NEXT_STREAK} ELSE hq_agent_progress.best_streak END,
         last_active_day = CASE WHEN excluded.updated_at > hq_agent_progress.updated_at
           THEN excluded.last_active_day ELSE hq_agent_progress.last_active_day END,
         updated_at = CASE WHEN excluded.updated_at > hq_agent_progress.updated_at
           THEN excluded.updated_at ELSE hq_agent_progress.updated_at END
       WHERE hq_agent_progress.workspace_id = excluded.workspace_id`
    )
    .run(agentId, workspaceId, task ? 1 : 0, today, now.toISOString(), ...starts, ...starts, ...starts);
}

/**
 * @param {any} db
 * @param {{ workspaceId: string, agentId: string, task: boolean }} activity
 *   task=true counts an approval request or appearance proposal sent by the AI. False marks an active day only.
 * @param {Date} [now]
 * @returns {Promise<boolean>} false when the workspace or agent no longer exists
 */
export async function recordHqAgentActivity(db, { workspaceId, agentId, task }, now = new Date()) {
  await ensureHqSchema(db);
  return db.transaction(async (tx) => {
    try {
      await lockHqWorkspace(tx, workspaceId);
    } catch (err) {
      if (err instanceof HqError && err.code === 'HQ_WORKSPACE_NOT_FOUND') return false;
      throw err;
    }
    const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const known = await tx.prepare(`SELECT id FROM hq_agents WHERE id = ? AND workspace_id = ?${lock}`).get(agentId, workspaceId);
    if (!known) return false;
    await upsertHqAgentActivity(tx, { workspaceId, agentId, task }, now);
    return true;
  });
}

/** Row → API shape; agents with no activity yet read as zeros. */
export function toHqAgentProgress(row) {
  return {
    tasksTotal: Number(row?.progress_tasks || 0),
    streakDays: Number(row?.progress_streak || 0),
    bestStreak: Number(row?.progress_best || 0),
    lastActiveDay: row?.progress_at ? hqActivityDay(Date.parse(row.progress_at)) : null,
  };
}
