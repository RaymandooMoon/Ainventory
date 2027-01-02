/**
 * What was changed on a garment after it was added: the field, the value before and after, and
 * the Korean day. Not kept: the time of day, who did it, and any picture. Members can't delete
 * single lines; all of them go with the garment. Adding a worn day is not a change and is not kept.
 */
import { normalizeCertifiedImageUrl } from '../src/shared/authenticityEditStatus.js';
import { getSeoulTodayIso } from '../src/shared/garmentLifePolicy.js';

/**
 * First Korean day (YYYY-MM-DD) whose changes are kept. Null keeps recording off.
 * Set it only once the privacy policy names this record and its notice period is over.
 * @type {string | null}
 */
export const GARMENT_CHANGE_RECORD_FROM = null;

let recordFrom = GARMENT_CHANGE_RECORD_FROM;

export function isGarmentChangeRecording(day = getSeoulTodayIso()) {
  return recordFrom !== null && day >= recordFrom;
}

/**
 * Tests turn recording on with this; nothing else may.
 * @param {string | null} day
 */
export function setGarmentChangeRecordFromForTests(day) {
  if (process.env.NODE_ENV !== 'test') throw new Error('for tests only');
  recordFrom = day;
}

/** @typedef {{ field: string, from: string | null, to: string | null }} GarmentChange */

const readyByDb = new WeakMap();

/**
 * @param {any} db
 * @returns {Promise<void>}
 */
export function ensureGarmentChangeTable(db) {
  if (!readyByDb.has(db)) {
    const ready = (async () => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS garment_changes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          garment_id INTEGER NOT NULL,
          field TEXT NOT NULL CHECK(field IN ('brand', 'size', 'price', 'purchase_date', 'wear_count', 'photo', 'wear_record', 'care_record')),
          old_value TEXT,
          new_value TEXT,
          changed_day TEXT NOT NULL,
          FOREIGN KEY (garment_id) REFERENCES garments(id) ON DELETE CASCADE
        )
      `);
      await db.exec('CREATE INDEX IF NOT EXISTS idx_garment_changes_garment ON garment_changes (garment_id, id)');
      // After a transfer the garment no longer identifies whose account should erase a cleared
      // line. Keep only that link, never the editor, and never include it in a download.
      await db.exec(`
        CREATE TABLE IF NOT EXISTS transferred_garment_changes (
          id INTEGER PRIMARY KEY REFERENCES garment_changes(id) ON DELETE CASCADE,
          owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
        )
      `);
      await db.exec('CREATE INDEX IF NOT EXISTS idx_transferred_changes_owner ON transferred_garment_changes (owner_user_id)');
    })();
    ready.catch(() => readyByDb.delete(db));
    readyByDb.set(db, ready);
  }
  return readyByDb.get(db);
}

const text = (value) => {
  const clean = value === null || value === undefined ? '' : String(value).trim();
  return clean === '' ? null : clean;
};
const number = (value) => String(Number(value) || 0);

/**
 * The fields a buyer would rely on that differ between two states of one garment row.
 * @param {any} before
 * @param {any} after
 * @returns {GarmentChange[]}
 */
export function listGarmentEdits(before, after) {
  /** @type {GarmentChange[]} */
  const changes = [];
  const compare = (field, read) => {
    const from = read(before[field]);
    const to = read(after[field]);
    if (from !== to) changes.push({ field, from, to });
  };
  for (const field of ['brand', 'size', 'purchase_date']) compare(field, text);
  for (const field of ['price', 'wear_count']) compare(field, number);
  // That the photo changed is kept, never which picture it was.
  if (normalizeCertifiedImageUrl(before.image_url) !== normalizeCertifiedImageUrl(after.image_url)) {
    changes.push({ field: 'photo', from: null, to: null });
  }
  return changes;
}

const ONCE_A_DAY = new Set(['brand', 'size', 'price', 'purchase_date', 'wear_count']);

/**
 * Writes the changes with the transaction that makes them, so neither exists without the other.
 * The caller holds the garment's row. Several edits of one field on one day become one line from
 * the first value to the last; a field set back to its first value that day leaves none.
 *
 * @param {any} conn
 * @param {number} garmentId
 * @param {GarmentChange[]} changes
 */
export async function recordGarmentChanges(conn, garmentId, changes) {
  const today = getSeoulTodayIso();
  if (!isGarmentChangeRecording(today) || !changes.length) return;
  // An ownerless edit could otherwise appear in someone else's download when a closet becomes personal.
  const garment = await conn.prepare('SELECT owner_user_id FROM garments WHERE id = ?').get(garmentId);
  if (garment?.owner_user_id == null) return;
  for (const { field, from, to } of changes) {
    const sameDay = ONCE_A_DAY.has(field) || field === 'photo'
      ? await conn
          .prepare(`SELECT id, old_value FROM garment_changes
            WHERE garment_id = ? AND field = ? AND changed_day = ?
              AND NOT EXISTS (SELECT 1 FROM transferred_garment_changes t WHERE t.id = garment_changes.id)
              AND (field = 'photo' OR old_value IS NOT NULL OR new_value IS NOT NULL)`)
          .get(garmentId, field, today)
      : null;
    if (!sameDay) {
      await conn
        .prepare('INSERT INTO garment_changes (garment_id, field, old_value, new_value, changed_day) VALUES (?, ?, ?, ?, ?)')
        .run(garmentId, field, from, to, today);
    } else if (field !== 'photo') {
      if ((sameDay.old_value ?? null) === to) {
        await conn.prepare('DELETE FROM garment_changes WHERE id = ?').run(sameDay.id);
      } else {
        await conn.prepare('UPDATE garment_changes SET new_value = ? WHERE id = ?').run(to, sameDay.id);
      }
    }
  }
}

// While recording has never run there is nothing to clear, so no garment needs a lock.
async function historyIsUnused(conn) {
  return !recordFrom && !(await conn.prepare('SELECT 1 AS found FROM garment_changes LIMIT 1').get());
}

/**
 * Call before the clothes of others in this closet become this member's: the new owner keeps
 * that something was changed and when, not what the earlier owner had typed.
 * @param {any} conn
 * @param {string} closetKey
 * @param {number} newOwnerId
 */
export async function forgetEarlierOwnersValues(conn, closetKey, newOwnerId) {
  if (await historyIsUnused(conn)) return;
  const transferring = 'SELECT id FROM garments WHERE closet_owner = ? AND (owner_user_id IS NULL OR owner_user_id != ?)';
  // Wait for pending edits before the UPDATE takes its snapshot of the history.
  if (conn.dialect === 'postgres') {
    await conn.prepare(`${transferring} ORDER BY id FOR UPDATE`).all(closetKey, newOwnerId);
  }
  await conn
    .prepare(`UPDATE garment_changes SET old_value = NULL, new_value = NULL
      WHERE garment_id IN (${transferring})`)
    .run(closetKey, newOwnerId);
  // A second transfer must not reassign the first owner's lines. Skip deleted and unknown owners.
  await conn.prepare(`INSERT INTO transferred_garment_changes (id, owner_user_id)
    SELECT h.id, u.id FROM garment_changes h JOIN garments g ON g.id = h.garment_id
    JOIN users u ON u.id = g.owner_user_id
    WHERE g.closet_owner = ? AND g.owner_user_id <> ?
    ON CONFLICT (id) DO NOTHING`).run(closetKey, newOwnerId);
}

// Use the same ownership test for erasure and export, including unambiguous legacy rows.
const OWNED_GARMENT = `(g.owner_user_id = ? OR (g.owner_user_id IS NULL
  AND g.closet_owner = (SELECT default_closet FROM users WHERE id = ?)
  AND NOT EXISTS (SELECT 1 FROM users WHERE default_closet = g.closet_owner AND id <> ?)
  AND NOT EXISTS (SELECT 1 FROM closets c LEFT JOIN closet_members cm ON cm.closet_id = c.id
    WHERE c.closet_key = g.closet_owner AND (c.closet_type = 'shared' OR cm.user_id <> ?))))`;

/** Run inside account deletion, before ownership or membership changes, even if recording stopped. */
export async function eraseOwnedGarmentChanges(conn, userId) {
  if (await historyIsUnused(conn)) return;
  const owned = `SELECT g.id FROM garments g WHERE ${OWNED_GARMENT}`;
  const params = [userId, userId, userId, userId];
  if (conn.dialect === 'postgres') {
    // Let pending edits commit before the DELETE takes its snapshot.
    await conn.prepare(`${owned} ORDER BY g.id FOR UPDATE`).all(...params);
  }
  await conn.prepare(`DELETE FROM garment_changes WHERE garment_id IN (${owned})`).run(...params);
  await conn.prepare(`DELETE FROM garment_changes WHERE id IN (
    SELECT id FROM transferred_garment_changes WHERE owner_user_id = ?
  )`).run(userId);
}

/**
 * The lines of these garments, oldest first, for the owner's own data download.
 * @param {any} db
 * @param {number[]} garmentIds
 * @param {number} userId
 */
export async function listGarmentChanges(db, garmentIds, userId) {
  /** @type {Array<{ garmentId: number, field: string, before: string | null, after: string | null, day: string }>} */
  const lines = [];
  for (let i = 0; i < garmentIds.length; i += 200) {
    const ids = garmentIds.slice(i, i + 200);
    const rows = await db
      .prepare(`SELECT h.garment_id, h.field, h.old_value, h.new_value, h.changed_day FROM garment_changes h
        JOIN garments g ON g.id = h.garment_id
        WHERE h.garment_id IN (${ids.map(() => '?').join(', ')})
          AND ${OWNED_GARMENT}
        ORDER BY h.id`)
      .all(...ids, userId, userId, userId, userId);
    for (const row of rows) {
      lines.push({
        garmentId: Number(row.garment_id),
        field: String(row.field),
        before: row.old_value ?? null,
        after: row.new_value ?? null,
        day: String(row.changed_day),
      });
    }
  }
  return lines;
}
