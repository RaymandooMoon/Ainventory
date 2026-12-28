/**
 * Closing the live room of a deleted workspace, until it works.
 *
 * The deletion writes the workspace id here in its own transaction, so a failed call to the
 * realtime worker is not lost with the request. The row goes once the worker has closed the room;
 * the 15-minute maintenance pass tries again until then. A row holds no account and no content,
 * and closing a room twice does no harm.
 */
import { ensureHqSchema } from './hqSchema.js';
import { HqError } from './hqWorkspaceService.js';

const ROOMS_PER_PASS = 50;

/** @param {any} tx @param {string[]} workspaceIds */
export async function rememberRoomsToClose(tx, workspaceIds, now = new Date()) {
  for (const id of workspaceIds) {
    await tx.prepare('INSERT INTO hq_room_closures (workspace_id, created_at) VALUES (?, ?) ON CONFLICT (workspace_id) DO NOTHING').run(id, now.toISOString());
  }
}

/** @param {any} db @param {string} workspaceId */
export async function forgetRoomToClose(db, workspaceId) {
  await db.prepare('DELETE FROM hq_room_closures WHERE workspace_id = ?').run(workspaceId);
}

/**
 * One pass over the rooms still to close. Throws HQ_ROOM_CLOSE_FAILED when a call failed, after trying them all.
 * @param {any} db @param {{ closeRoom: (workspaceId: string) => Promise<boolean>, isOn: () => boolean }} publish
 */
export async function closeRememberedRooms(db, publish) {
  await ensureHqSchema(db);
  // Realtime was switched off meanwhile: nobody can be in a room, and the rows wait for it to come back.
  if (!publish.isOn()) return { closedRooms: 0 };
  const rows = await db.prepare('SELECT workspace_id FROM hq_room_closures ORDER BY created_at ASC, workspace_id ASC LIMIT ?').all(ROOMS_PER_PASS);
  const closed = await Promise.all(
    rows.map(async (row) => {
      const id = String(row.workspace_id);
      if (!(await publish.closeRoom(id))) return false;
      await forgetRoomToClose(db, id);
      return true;
    })
  );
  if (closed.includes(false)) throw new HqError('HQ_ROOM_CLOSE_FAILED', 502);
  return { closedRooms: closed.length };
}
