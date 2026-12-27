/**
 * One rule for "may someone who can read these closets see this uploaded picture now?".
 *
 * A garment in one of the closets uses the picture, or a shopping check there does and no garment
 * in another closet uses it. A picture that moved out with its garment is not opened again by an old
 * shopping check, and the closet name inside a file name counts for nothing.
 */

const GARMENT_PHOTO_COLUMNS = ['image_url', 'back_image_url', 'original_front_url', 'receipt_image_url'];

export function isCareLabelUpload(url) {
  return typeof url === 'string' && url.length <= 120000 &&
    /^\/uploads\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/i.test(url);
}

// Stored garment details are JSON text. Never treat arbitrary text or inline images
// as storage keys, or use a label field on its own to grant access to an upload.
export function careLabelUploadFromDetails(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const url = JSON.parse(raw)?.care_profile?.careLabelImageUrl;
    return isCareLabelUpload(url) && url.startsWith('/uploads/') ? url : null;
  } catch {
    return null;
  }
}

export async function isUploadStillReferenced(conn, imageUrl) {
  const usesPhoto = GARMENT_PHOTO_COLUMNS.map((column) => `${column} = ?`).join(' OR ');
  const garment = await conn.prepare(`SELECT 1 FROM garments WHERE ${usesPhoto} LIMIT 1`)
    .get(...GARMENT_PHOTO_COLUMNS.map(() => imageUrl));
  if (garment) return true;
  const check = await conn
    .prepare('SELECT 1 FROM shopping_checks WHERE image_url = ? AND picture_released = 0 LIMIT 1')
    .get(imageUrl);
  if (check) return true;
  if (!isCareLabelUpload(imageUrl)) return false;

  // JSON.stringify leaves upload paths literal. Prefilter without LIKE wildcards,
  // then verify the exact field and value, including on SQLite without JSON1.
  const position = conn.dialect === 'postgres' ? 'strpos' : 'instr';
  const rows = await conn.prepare(
    `SELECT garment_details_json FROM garments WHERE ${position}(garment_details_json, ?) > 0`
  ).all(imageUrl);
  return rows.some((row) => careLabelUploadFromDetails(row.garment_details_json) === imageUrl);
}

/**
 * @param {any} conn
 * @param {string[]} closets
 * @param {string} uploadUrl
 * @param {string[]} [columns]
 * @param {boolean} [reuse] Keep the source row stable while saving a new reference.
 * @returns {Promise<any>} the garment or shopping check that allows it, or null
 */
export async function findReadableUploadRow(
  conn,
  closets,
  uploadUrl,
  columns = GARMENT_PHOTO_COLUMNS,
  reuse = false
) {
  const keys = (closets || []).map((key) => String(key || '')).filter(Boolean);
  if (keys.length === 0 || !uploadUrl) return null;
  const inClosets = `closet_owner IN (${keys.map(() => '?').join(', ')})`;
  const usesPicture = `(${columns.map((column) => `${column} = ?`).join(' OR ')})`;
  const urls = columns.map(() => uploadUrl);
  const lock = reuse && conn.dialect === 'postgres' ? ' FOR SHARE' : '';
  try {
    const garment = await conn
      .prepare(`SELECT id FROM garments WHERE ${inClosets} AND ${usesPicture} LIMIT 1${lock}`)
      .get(...keys, ...urls);
    if (garment) return garment;
    return (
      (await conn
        .prepare(
          `SELECT id FROM shopping_checks
           WHERE ${inClosets} AND image_url = ? AND picture_released = 0
             AND NOT EXISTS (SELECT 1 FROM garments WHERE ${usesPicture})
           LIMIT 1${lock}`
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
      columns.filter((column) => column !== 'receipt_image_url'),
      reuse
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
    if (!(await findReadableUploadRow(conn, [closetKey], String(url), GARMENT_PHOTO_COLUMNS, true))) return false;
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
