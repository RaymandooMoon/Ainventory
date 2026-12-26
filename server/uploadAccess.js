/**
 * One rule for "may someone who can read these closets see this uploaded picture now?".
 *
 * A garment in one of the closets uses the picture, or a shopping check there does and no garment
 * in another closet uses it. A picture that moved out with its garment is not opened again by an old
 * shopping check.
 */

import { getStudioSeedImageForGarment } from '../src/shared/garmentTaxonomy.js';

const UPLOAD_UUID_SUFFIX_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i;
const GARMENT_PHOTO_COLUMNS = ['image_url', 'back_image_url', 'original_front_url', 'receipt_image_url'];

/**
 * @param {any} conn
 * @param {string[]} closets
 * @param {string} uploadUrl
 * @param {string[]} [columns]
 * @returns {Promise<any>} the garment or shopping check that allows it, or null
 */
export async function findReadableUploadRow(
  conn,
  closets,
  uploadUrl,
  columns = GARMENT_PHOTO_COLUMNS
) {
  const keys = (closets || []).map((key) => String(key || '')).filter(Boolean);
  if (keys.length === 0 || !uploadUrl) return null;
  const inClosets = `closet_owner IN (${keys.map(() => '?').join(', ')})`;
  const usesPicture = `(${columns.map((column) => `${column} = ?`).join(' OR ')})`;
  const urls = columns.map(() => uploadUrl);
  try {
    const garment = await conn
      .prepare(`SELECT id FROM garments WHERE ${inClosets} AND ${usesPicture} LIMIT 1`)
      .get(...keys, ...urls);
    if (garment) return garment;
    return (
      (await conn
        .prepare(
          `SELECT id FROM shopping_checks
           WHERE ${inClosets} AND image_url = ?
             AND NOT EXISTS (SELECT 1 FROM garments WHERE ${usesPicture})
           LIMIT 1`
        )
        .get(...keys, uploadUrl, ...urls)) || null
    );
  } catch (err) {
    // Databases from before the receipt photo column.
    if (!columns.includes('receipt_image_url') || !/receipt_image_url/i.test(String(err?.message || ''))) {
      throw err;
    }
    return findReadableUploadRow(
      conn,
      closets,
      uploadUrl,
      columns.filter((column) => column !== 'receipt_image_url')
    );
  }
}

/** @param {unknown} ownerPrefix */
export function sanitizeOwnerPrefix(ownerPrefix) {
  return (
    String(ownerPrefix || 'closet')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 40) || 'closet'
  );
}

/**
 * May a record in this closet point at this uploaded picture? Yes when a garment or shopping check
 * there already does (see findReadableUploadRow), or when the closet made the file and no garment
 * in another closet uses it (fresh upload, undo of a delete). A file name keeps the prefix of its
 * first closet after the garment moves out, so the prefix alone is not enough.
 *
 * @param {any} conn
 * @param {string} closetKey
 * @param {string} uploadUrl
 */
export async function isUploadUsableInCloset(conn, closetKey, uploadUrl) {
  if (await findReadableUploadRow(conn, [closetKey], uploadUrl)) return true;
  const base = String(uploadUrl || '').slice('/uploads/'.length);
  const prefix = `${sanitizeOwnerPrefix(closetKey)}-`;
  if (!base.toLowerCase().startsWith(prefix) || !UPLOAD_UUID_SUFFIX_RE.test(base.slice(prefix.length))) {
    return false;
  }
  const usedByGarment = await conn
    .prepare(
      'SELECT 1 FROM garments WHERE image_url = ? OR back_image_url = ? OR original_front_url = ? OR receipt_image_url = ? LIMIT 1'
    )
    .get(uploadUrl, uploadUrl, uploadUrl, uploadUrl);
  return !usedByGarment;
}

/**
 * Same question inside a closet write. The closet row is locked there, so a garment can't leave
 * between this check and the insert.
 *
 * @param {any} conn
 * @param {string} closetKey
 * @param {Array<string | null | undefined>} urls
 */
export async function areUploadsUsableInCloset(conn, closetKey, urls) {
  for (const url of urls) {
    if (!String(url || '').startsWith('/uploads/')) continue;
    if (!(await isUploadUsableInCloset(conn, closetKey, String(url)))) return false;
  }
  return true;
}

/**
 * Shopping checks in a shared closet can point at the picture of a garment that has since moved to
 * another closet. Those checks get the studio image, so the picture can't come back when that
 * garment is deleted later. The rest of the check stays.
 *
 * @param {any} conn
 * @param {string | null} [closetKey] one shared closet, or every shared closet when left out
 * @returns {Promise<number>} how many checks changed
 */
export async function releaseDepartedCheckPictures(conn, closetKey = null) {
  const usesPicture = `(${GARMENT_PHOTO_COLUMNS.map((column) => `g.${column} = c.image_url`).join(' OR ')})`;
  const rows = await conn
    .prepare(
      `SELECT c.id, c.category, c.subcategory FROM shopping_checks c
       WHERE ${
         closetKey
           ? 'c.closet_owner = ?'
           : "c.closet_owner IN (SELECT closet_key FROM closets WHERE closet_type = 'shared')"
       }
         AND c.image_url LIKE '/uploads/%'
         AND EXISTS (SELECT 1 FROM garments g WHERE g.closet_owner <> c.closet_owner AND ${usesPicture})
         AND NOT EXISTS (SELECT 1 FROM garments g WHERE g.closet_owner = c.closet_owner AND ${usesPicture})
       ORDER BY c.id`
    )
    .all(...(closetKey ? [closetKey] : []));
  for (const row of rows) {
    await conn
      .prepare('UPDATE shopping_checks SET image_url = ? WHERE id = ?')
      .run(getStudioSeedImageForGarment(row.category, row.subcategory), row.id);
  }
  return rows.length;
}
