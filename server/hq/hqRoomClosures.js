/**
 * Closing the live room of a deleted workspace, until it works.
 *
 * The deletion writes the workspace id here in its own transaction, so a failed call to the
 * realtime worker is not lost with the request. The row goes once the worker has closed the room;
 * the 15-minute maintenance pass tries again until then. A row holds no account and no content,
 * and closing a room twice does no harm. While realtime is off the rows wait for it to come back.
 *
 * In an office of somebody else only the connections of the member who left close. Those rows name the
 * deleted member id, because the worker finds the connections by it, so they are not kept for long:
 * the first pass after the last lease must be over drops the row, closed or not.
 */
import { HQ_REALTIME_TICKET_TTL_MS } from '../../src/shared/hqRealtimeTicket.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError } from './hqWorkspaceService.js';

const ROOMS_PER_PASS = 50;
/** A ticket taken just before the deletion (and 5 seconds of clock skew), then the worker's SOCKET_MAX_AGE_MS. */
export const MEMBER_CONNECTION_ENDS_MS = HQ_REALTIME_TICKET_TTL_MS + 5_000 + 10 * 60_000;

/**
 * `realtimeOn` is the setting right now. A room can also be left from a time when it was on: the maintenance
 * pass reports the `rooms` task only while realtime is on, so its state row says that it once was.
 * @param {any} tx @param {string[]} workspaceIds @param {boolean} realtimeOn
 */
export async function rememberRoomsToClose(tx, workspaceIds, realtimeOn, now = new Date()) {
  if (!realtimeOn && !(await tx.prepare("SELECT task FROM hq_maintenance_state WHERE task = 'rooms'").get())) return;
  for (const id of workspaceIds) {
    await tx.prepare('INSERT INTO hq_room_closures (workspace_id, tried_at) VALUES (?, ?) ON CONFLICT (workspace_id) DO NOTHING').run(id, now.toISOString());
  }
}

/** @param {any} db @param {string} workspaceId */
export async function forgetRoomToClose(db, workspaceId) {
  await db.prepare('DELETE FROM hq_room_closures WHERE workspace_id = ?').run(workspaceId);
}

/**
 * One pass over the rooms still to close. Throws HQ_ROOM_CLOSE_FAILED when a call failed, after trying them all.
 * @param {any} db @param {{ closeRoom: (workspaceId: string) => Promise<boolean> }} publish
 */
export async function closeRememberedRooms(db, publish, now = new Date()) {
  await ensureHqSchema(db);
  const rows = await db.prepare('SELECT workspace_id FROM hq_room_closures ORDER BY tried_at ASC, workspace_id ASC LIMIT ?').all(ROOMS_PER_PASS);
  const closed = await Promise.all(
    rows.map(async (row) => {
      const id = String(row.workspace_id);
      if (!(await publish.closeRoom(id))) {
        // To the back of the line, so rooms that keep failing never hold up the others.
        await db.prepare('UPDATE hq_room_closures SET tried_at = ? WHERE workspace_id = ?').run(now.toISOString(), id);
        return false;
      }
      await forgetRoomToClose(db, id);
      return true;
    })
  );
  if (closed.includes(false)) throw new HqError('HQ_ROOM_CLOSE_FAILED', 502);
  return { closedRooms: closed.length };
}

/**
 * The offices of other people that a deleted member could still be connected to.
 * @param {any} tx @param {string[]} workspaceIds @param {string} userId @param {boolean} realtimeOn
 */
export async function rememberMemberToClose(tx, workspaceIds, userId, realtimeOn, now = new Date()) {
  if (!realtimeOn) return;
  const endsAt = new Date(now.getTime() + MEMBER_CONNECTION_ENDS_MS).toISOString();
  for (const id of workspaceIds) {
    await tx
      .prepare('INSERT INTO hq_member_closures (workspace_id, user_id, ends_at, tried_at) VALUES (?, ?, ?, ?) ON CONFLICT (workspace_id, user_id) DO NOTHING')
      .run(id, userId, endsAt, now.toISOString());
  }
}

/** @param {any} db @param {string} workspaceId @param {string} userId */
export async function forgetMemberToClose(db, workspaceId, userId) {
  await db.prepare('DELETE FROM hq_member_closures WHERE workspace_id = ? AND user_id = ?').run(workspaceId, userId);
}

/** Connections that have ended by themselves need no call any more. Runs while realtime is off too. */
export async function forgetEndedMembers(db, now = new Date()) {
  await ensureHqSchema(db);
  await db.prepare('DELETE FROM hq_member_closures WHERE ends_at <= ?').run(now.toISOString());
}

/**
 * One pass over the members still connected elsewhere, like closeRememberedRooms.
 * @param {any} db @param {{ revokeUser: (workspaceId: string, userId: string) => Promise<boolean> }} publish
 */
export async function closeRememberedMembers(db, publish, now = new Date()) {
  await forgetEndedMembers(db, now);
  const rows = await db.prepare('SELECT workspace_id, user_id FROM hq_member_closures ORDER BY tried_at ASC, workspace_id ASC, user_id ASC LIMIT ?').all(ROOMS_PER_PASS);
  const closed = await Promise.all(
    rows.map(async (row) => {
      const [id, userId] = [String(row.workspace_id), String(row.user_id)];
      if (!(await publish.revokeUser(id, userId))) {
        await db.prepare('UPDATE hq_member_closures SET tried_at = ? WHERE workspace_id = ? AND user_id = ?').run(now.toISOString(), id, userId);
        return false;
      }
      await forgetMemberToClose(db, id, userId);
      return true;
    })
  );
  if (closed.includes(false)) throw new HqError('HQ_ROOM_CLOSE_FAILED', 502);
  return { closedMembers: closed.length };
}

/** Both passes. One that fails never keeps the other from running. */
export async function closeRememberedConnections(db, publish, now = new Date()) {
  const passes = await Promise.allSettled([closeRememberedRooms(db, publish, now), closeRememberedMembers(db, publish, now)]);
  const result = {};
  for (const pass of passes) {
    if (pass.status === 'rejected') throw pass.reason;
    Object.assign(result, pass.value);
  }
  return result;
}
