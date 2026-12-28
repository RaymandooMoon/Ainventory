/**
 * One rule for "may someone who can read these closets see this uploaded picture now?".
 *
 * A garment in one of the closets uses the picture, or a shopping check there does and no garment
 * in another closet uses it. A picture that moved out with its garment is not opened again by an old
 * shopping check, and the closet name inside a file name counts for nothing.
 */

const GARMENT_PHOTO_COLUMNS = ['image_url', 'back_image_url', 'original_front_url', 'receipt_image_url'];
export const SHOPPING_CHECK_GARMENT_NOTE = '오프라인 쇼핑 판독 후 구매 등록';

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
           WHERE ${inClosets} AND image_url = ? AND picture_released = 0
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

/**
 * Asks again inside a closet write about pictures that were already stored before this request.
 * Storing a new picture can take a while, and the garment that uses the old one can leave meanwhile.
 * Pictures stored by the request itself don't belong in `urls`: nothing points at them yet.
 *
 * @param {any} conn
 * @param {string} closetKey
 * @param {Array<string | null | undefined>} urls
 */
export async function areUploadsUsableInCloset(conn, closetKey, urls) {
  for (const url of urls) {
    if (!String(url || '').startsWith('/uploads/')) continue;
    if (!(await findReadableUploadRow(conn, [closetKey], String(url)))) return false;
  }
  return true;
}

/**
 * Marks the shopping checks of a shared closet whose picture belongs to a garment that has moved to
 * another closet. A marked check no longer opens or keeps the picture, also after that garment is
 * deleted. The check and its address stay as they were saved.
 *
 * @param {any} conn
 * @param {string | null} [closetKey] one shared closet, or every shared closet when left out
 * @returns {Promise<number>} how many checks were marked
 */
export async function releaseDepartedCheckPictures(conn, closetKey = null) {
  const usesPicture = `(${GARMENT_PHOTO_COLUMNS.map((column) => `g.${column} = shopping_checks.image_url`).join(' OR ')})`;
  const result = await conn
    .prepare(
      `UPDATE shopping_checks SET picture_released = 1
       WHERE picture_released = 0
         AND ${
           closetKey
             ? 'closet_owner = ?'
             : "closet_owner IN (SELECT closet_key FROM closets WHERE closet_type = 'shared')"
         }
         AND image_url LIKE '/uploads/%'
         AND EXISTS (
           SELECT 1 FROM garments g WHERE g.closet_owner <> shopping_checks.closet_owner AND ${usesPicture}
         )
         AND NOT EXISTS (
           SELECT 1 FROM garments g WHERE g.closet_owner = shopping_checks.closet_owner AND ${usesPicture}
         )`
    )
    .run(...(closetKey ? [closetKey] : []));
  return Number(result?.changes || 0);
}

/**
 * Marks the shopping checks tied to a deleted garment so they no longer keep or show its uploaded
 * picture. Checks from before `added_garment_id` existed match only when marked as bought in the
 * same closet with the same photo and the unmodified note written by a shop check purchase.
 * The check and its address stay as they were saved; while another garment still uses the picture,
 * the file stays visible through that garment.
 *
 * @param {any} conn
 * @param {{ id?: number | string | null; closet_owner?: string | null; image_url?: string | null; notes?: string | null } | null | undefined} garment
 * @returns {Promise<number>} how many checks were marked
 */
export async function releaseDeletedGarmentCheckPictures(conn, garment) {
  const garmentId = Number(garment?.id);
  if (!Number.isSafeInteger(garmentId) || garmentId <= 0) return 0;
  const closetOwner = String(garment?.closet_owner || '').trim();
  const imageUrl = String(garment?.image_url || '').trim();
  const notes = String(garment?.notes || '');
  const legacyMatch =
    Boolean(closetOwner) &&
    imageUrl.startsWith('/uploads/') &&
    notes.startsWith(SHOPPING_CHECK_GARMENT_NOTE);

  if (!legacyMatch) {
    const result = await conn
      .prepare(
        `UPDATE shopping_checks SET picture_released = 1
         WHERE picture_released = 0
           AND image_url LIKE '/uploads/%'
           AND added_garment_id = ?`
      )
      .run(garmentId);
    return Number(result?.changes || 0);
  }

  const result = await conn
    .prepare(
      `UPDATE shopping_checks SET picture_released = 1
       WHERE picture_released = 0
         AND image_url LIKE '/uploads/%'
         AND (
           added_garment_id = ?
           OR (
             added_garment_id IS NULL
             AND was_bought = 1
             AND closet_owner = ?
             AND image_url = ?
           )
         )`
    )
    .run(garmentId, closetOwner, imageUrl);
  return Number(result?.changes || 0);
}
