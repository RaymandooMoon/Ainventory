import { createHmac } from 'node:crypto';
import { closePendingGarmentChecks } from './authenticity/authenticityService.js';
import { careLabelUploadFromDetails, preserveCareLabelAccess } from './uploadAccess.js';
import { extractPackingKeyGarmentId } from './routes/packingListRoutes.js';

// Membership controls disclosure only. A former shared closet may now be personal.
// Only an exclusive personal closet or private wishlist can have implicit legacy owners.
export async function readDeletionGarments(db, userId, privateKeys, lock = false) {
  const keys = privateKeys.filter(Boolean);
  const legacy = keys.length
    ? `OR (g.owner_user_id IS NULL AND g.closet_owner IN (${keys.map(() => '?').join(', ')}))`
    : '';
  // Leave inline label images out of the locked result and all media out of the preview.
  const photos = lock
    ? `, g.image_url, g.back_image_url, g.original_front_url, g.receipt_image_url,
         CASE WHEN g.garment_details_json LIKE '%/uploads/%' THEN g.garment_details_json END AS details`
    : '';
  return db.prepare(
    `SELECT g.id, g.owner_user_id, g.closet_owner, c.id AS closet_id,
            CASE WHEN cm.user_id IS NOT NULL THEN c.name END AS visible_name${photos}
       FROM garments g
       LEFT JOIN closets c ON c.closet_key = g.closet_owner
       LEFT JOIN closet_members cm ON cm.closet_id = c.id AND cm.user_id = ?
      WHERE g.owner_user_id = ? ${legacy}
      ORDER BY g.id ASC${lock && db.dialect === 'postgres' ? ' FOR UPDATE OF g' : ''}`
  ).all(userId, userId, ...keys);
}

export function deletionPreview(userId, session, rows) {
  const visible = new Map();
  // Bind the confirmation to this session and the actual set. A same-count
  // substitution, a move, or loss of access also needs a fresh preview.
  const digest = createHmac('sha256', session).update(`account-deletion:${userId}:`);
  for (const row of rows) {
    digest.update(JSON.stringify([row.id, row.owner_user_id, row.closet_owner, row.visible_name]));
    if (row.visible_name == null) continue;
    const entry = visible.get(row.closet_owner) || { name: row.visible_name, garmentCount: 0 };
    entry.garmentCount++;
    visible.set(row.closet_owner, entry);
  }
  return {
    userId,
    garmentCount: rows.length,
    closets: Array.from(visible.values()),
    confirmation: digest.digest('hex'),
  };
}

function withoutDeleted(raw, matches) {
  if (!raw) return raw;
  let items;
  try {
    items = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (!Array.isArray(items)) return raw;
  const kept = items.filter((item) => !matches(item));
  return kept.length === items.length ? raw : JSON.stringify(kept);
}

// Saved references can follow a garment across closets. Keep the containing records,
// including empty outfits, and never overwrite a concurrent edit to a stored list.
async function removeSavedReferences(db, ids, busy) {
  const removed = (id) => ids.has(Number(id));
  const tables = {
    outfits: { item_ids: removed },
    wear_logs: { item_ids: removed, counted_wears: (entry) => removed(entry?.g) },
    packing_lists: {
      items_json: (item) => removed(item?.garment_id) || removed(extractPackingKeyGarmentId(item?.key)),
    },
  };
  for (const [table, filters] of Object.entries(tables)) {
    const fields = Object.keys(filters);
    // A cheap prefilter avoids loading unrelated lists for small closures.
    // For large wardrobes scan once in bounded pages instead of building
    // unbounded SQL or rescanning the same table for every batch.
    const patterns = ids.size <= 32 ? [...ids].map((id) => `%${id}%`) : [];
    const candidates = fields.flatMap((field) => patterns.map(() => `${field} LIKE ?`));
    const where = candidates.length ? ` AND (${candidates.join(' OR ')})` : '';
    const params = fields.flatMap(() => patterns);
    let cursor = 0;
    while (true) {
      const page = await db.prepare(
        `SELECT id, ${fields.join(', ')} FROM ${table} WHERE id > ?${where} ORDER BY id LIMIT 500`
      ).all(cursor, ...params);
      for (const row of page) {
        for (const [field, matches] of Object.entries(filters)) {
          const next = withoutDeleted(row[field], matches);
          if (next === row[field]) continue;
          const result = await db.prepare(
            `UPDATE ${table} SET ${field} = ? WHERE id = ? AND ${field} = ?`
          ).run(next, row.id, row[field]);
          if (!result.changes) throw busy();
        }
      }
      if (page.length < 500) break;
      cursor = page[page.length - 1].id;
    }
  }
}

// Caller holds the membership and garment locks. Delete only the reviewed rows,
// repeating the owner predicate on the write even for a last-member closet.
export async function eraseDeletionGarments(db, userId, rows, optional, busy) {
  if (!rows.length) return [];
  const ids = new Set(rows.map((row) => Number(row.id)));
  await preserveCareLabelAccess(db, rows, ids);
  await removeSavedReferences(db, ids, busy);
  for (let i = 0; i < rows.length; i += 250) {
    const chunk = rows.slice(i, i + 250);
    const batch = chunk.map((row) => row.id);
    const params = batch.map(() => '?').join(', ');
    try {
      await db.transaction(() => closePendingGarmentChecks(db, userId, batch));
    } catch (error) {
      // Authenticity tables are optional in older installations.
      if (error.code !== '42P01' && !/no such table/i.test(error.message)) throw error;
    }
    for (const table of ['garment_life_events', 'laundry_basket_items', 'wear_credits']) {
      await optional(db, `DELETE FROM ${table} WHERE garment_id IN (${params})`, ...batch);
    }
    const result = await db.prepare(
      `DELETE FROM garments WHERE id IN (${params}) AND (owner_user_id = ? OR owner_user_id IS NULL)`
    ).run(...batch, userId);
    if (Number(result.changes) !== batch.length) throw busy();
  }
  for (const key of new Set(rows.map((row) => row.closet_owner))) {
    await optional(db, 'DELETE FROM daily_outfit_director_cache WHERE closet_owner = ?', key);
  }
  return rows.flatMap((row) => [
    row.image_url, row.back_image_url, row.original_front_url, row.receipt_image_url,
    careLabelUploadFromDetails(row.details),
  ]).filter((url) => typeof url === 'string' && url.startsWith('/uploads/'));
}
