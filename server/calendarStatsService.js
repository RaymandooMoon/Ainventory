/**
 * server/calendarStatsService.js
 * ---------------------------------------------------------------------------
 * Single transactional source of truth for garment & outfit wear statistics
 * (`wear_count` atomic SQL deltas + `last_worn_date` reconciliation) across
 * Calendar wear log create / edit / delete operations.
 *
 * Concurrency & Accuracy Invariants:
 *  - Applies relative SQL deltas (`COALESCE(wear_count, 0) + ?`) in sorted ID
 *    order inside the active transaction so concurrent mutations and manual
 *    wears never overwrite each other on PostgreSQL READ COMMITTED.
 *  - Tracks remaining worn log counts across all closets so same-day or newer
 *    manual direct wears (`POST /garments/:id/wear`) are strictly preserved.
 */

export function dedupePositiveIntIds(rawIds) {
  if (!Array.isArray(rawIds)) return [];
  return Array.from(
    new Set(rawIds.map((v) => Number(v)).filter((n) => Number.isSafeInteger(n) && n > 0))
  );
}

export function parseLogItemIds(rawItemIds) {
  if (Array.isArray(rawItemIds)) return dedupePositiveIntIds(rawItemIds);
  if (typeof rawItemIds === 'string' && rawItemIds.trim()) {
    try {
      const parsed = JSON.parse(rawItemIds);
      return dedupePositiveIntIds(parsed);
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Pure deterministic reconciliation for `last_worn_date`.
 * @param {{
 *   currentLastWorn?: string | null,
 *   newWearCount?: number,
 *   maxLogDate?: string | null,
 *   remainingLogCount?: number,
 *   prevContributedDate?: string | null,
 * }} params
 * @returns {string | null}
 */
export function reconcileLastWornDate({
  currentLastWorn = null,
  newWearCount = 0,
  maxLogDate = null,
  remainingLogCount = 0,
  prevContributedDate = null,
}) {
  const cleanCurrent = currentLastWorn ? String(currentLastWorn).slice(0, 10) : null;
  const cleanMax = maxLogDate ? String(maxLogDate).slice(0, 10) : null;
  const cleanPrev = prevContributedDate ? String(prevContributedDate).slice(0, 10) : null;
  const count = Number(newWearCount) || 0;
  const calCount = Number(remainingLogCount) || 0;

  if (count <= 0) return null;
  if (cleanMax && (!cleanCurrent || cleanMax > cleanCurrent)) return cleanMax;
  // Preserve manual/non-calendar wear date (including same-day manual wears) when wears exceed remaining calendar logs
  if (count > calCount && cleanCurrent) return cleanCurrent;
  if (cleanPrev && cleanCurrent === cleanPrev) return cleanMax || null;
  return cleanCurrent || cleanMax || null;
}

async function scanRemainingWornLogs(db, targetGarmentIds, targetOutfitIds) {
  const maxByGarment = new Map();
  const countByGarment = new Map();
  const maxByOutfit = new Map();
  const countByOutfit = new Map();
  if (targetGarmentIds.size === 0 && targetOutfitIds.size === 0) {
    return { maxByGarment, countByGarment, maxByOutfit, countByOutfit };
  }

  const rows = await db
    .prepare("SELECT worn_date, outfit_id, item_ids FROM wear_logs WHERE status = 'worn'")
    .all();

  for (const row of rows) {
    const dt = row.worn_date ? String(row.worn_date).slice(0, 10) : '';
    if (!dt) continue;
    const oid = Number(row.outfit_id || 0);
    if (oid > 0 && targetOutfitIds.has(oid)) {
      countByOutfit.set(oid, (countByOutfit.get(oid) || 0) + 1);
      const prev = maxByOutfit.get(oid);
      if (!prev || dt > prev) maxByOutfit.set(oid, dt);
    }
    for (const gid of parseLogItemIds(row.item_ids)) {
      if (!targetGarmentIds.has(gid)) continue;
      countByGarment.set(gid, (countByGarment.get(gid) || 0) + 1);
      const prev = maxByGarment.get(gid);
      if (!prev || dt > prev) maxByGarment.set(gid, dt);
    }
  }
  return { maxByGarment, countByGarment, maxByOutfit, countByOutfit };
}

function buildWearDeltas(prevLog, nextLog) {
  const prevWorn = Boolean(prevLog && prevLog.status === 'worn');
  const nextWorn = Boolean(nextLog && nextLog.status === 'worn');
  const garmentDeltas = new Map();
  const outfitDeltas = new Map();
  const prevGarmentSet = new Set();
  const prevOutfitSet = new Set();

  if (prevWorn) {
    for (const gid of parseLogItemIds(prevLog.item_ids)) {
      prevGarmentSet.add(gid);
      garmentDeltas.set(gid, (garmentDeltas.get(gid) || 0) - 1);
    }
    const prevOid = Number(prevLog.outfit_id || 0);
    if (Number.isSafeInteger(prevOid) && prevOid > 0) {
      prevOutfitSet.add(prevOid);
      outfitDeltas.set(prevOid, (outfitDeltas.get(prevOid) || 0) - 1);
    }
  }
  if (nextWorn) {
    for (const gid of parseLogItemIds(nextLog.item_ids)) {
      garmentDeltas.set(gid, (garmentDeltas.get(gid) || 0) + 1);
    }
    const nextOid = Number(nextLog.outfit_id || 0);
    if (Number.isSafeInteger(nextOid) && nextOid > 0) {
      outfitDeltas.set(nextOid, (outfitDeltas.get(nextOid) || 0) + 1);
    }
  }
  return {
    garmentDeltas,
    outfitDeltas,
    prevGarmentSet,
    prevOutfitSet,
    prevDate: prevWorn && prevLog.worn_date ? String(prevLog.worn_date).slice(0, 10) : null,
  };
}

async function applyAtomicTableWearStats(
  db,
  {
    table,
    deltas,
    prevSet,
    prevDate,
    maxMap,
    countMap,
    allowedClosets = null,
    prevChangedDate = false,
    skippedIds = null,
  }
) {
  const sortedIds = Array.from(deltas.keys()).sort((a, b) => a - b);
  if (sortedIds.length === 0) return;

  const ownerStmt = allowedClosets ? db.prepare(`SELECT closet_owner FROM ${table} WHERE id = ?`) : null;
  const deltaStmt = allowedClosets
    ? db.prepare(
        `UPDATE ${table}
         SET wear_count = CASE WHEN COALESCE(wear_count, 0) + ? > 0 THEN COALESCE(wear_count, 0) + ? ELSE 0 END
         WHERE id = ? AND closet_owner = ?`
      )
    : db.prepare(
        `UPDATE ${table}
         SET wear_count = CASE WHEN COALESCE(wear_count, 0) + ? > 0 THEN COALESCE(wear_count, 0) + ? ELSE 0 END
         WHERE id = ?`
      );
  const selectStmt = allowedClosets
    ? db.prepare(`SELECT wear_count, last_worn_date FROM ${table} WHERE id = ? AND closet_owner = ?`)
    : db.prepare(`SELECT wear_count, last_worn_date FROM ${table} WHERE id = ?`);
  const dateStmt = allowedClosets
    ? db.prepare(`UPDATE ${table} SET last_worn_date = ? WHERE id = ? AND closet_owner = ?`)
    : db.prepare(`UPDATE ${table} SET last_worn_date = ? WHERE id = ?`);

  for (const entityId of sortedIds) {
    const delta = deltas.get(entityId) || 0;
    let verifiedOwner = null;
    if (allowedClosets && ownerStmt) {
      const ownerRow = await ownerStmt.get(entityId);
      if (!ownerRow) continue;
      verifiedOwner = String(ownerRow.closet_owner || '');
      if (!allowedClosets.has(verifiedOwner)) {
        if (skippedIds && (delta !== 0 || (prevSet.has(entityId) && prevChangedDate))) {
          skippedIds.push(entityId);
        }
        continue;
      }
    }
    if (delta !== 0) {
      const updRes =
        verifiedOwner !== null
          ? await deltaStmt.run(delta, delta, entityId, verifiedOwner)
          : await deltaStmt.run(delta, delta, entityId);
      if (verifiedOwner !== null && Number(updRes?.changes || 0) === 0) {
        if (skippedIds) {
          const stillExists = await ownerStmt.get(entityId);
          if (stillExists) skippedIds.push(entityId);
        }
        continue;
      }
    }
    const row =
      verifiedOwner !== null
        ? await selectStmt.get(entityId, verifiedOwner)
        : await selectStmt.get(entityId);
    if (!row) continue;
    const nextLastWorn = reconcileLastWornDate({
      currentLastWorn: row.last_worn_date,
      newWearCount: Number(row.wear_count || 0),
      maxLogDate: maxMap.get(entityId) || null,
      remainingLogCount: countMap.get(entityId) || 0,
      prevContributedDate: prevSet.has(entityId) ? prevDate : null,
    });
    if (nextLastWorn !== (row.last_worn_date ?? null)) {
      if (verifiedOwner !== null) {
        await dateStmt.run(nextLastWorn, entityId, verifiedOwner);
      } else {
        await dateStmt.run(nextLastWorn, entityId);
      }
    }
  }
}

/**
 * Counts distinct `worn_date` entries and total dated worn log rows for a
 * single garment. Filters `wear_logs` in SQL by `item_ids LIKE` or matching
 * `outfit_id`, then checks exact membership in code with `parseLogItemIds`.
 *
 * @param {any} db
 * @param {number} garmentId
 * @returns {Promise<{ days: number, logs: number, firstDate: string | null, lastDate: string | null }>}
 */
export async function getGarmentWearSummary(db, garmentId) {
  const gid = Number(garmentId);
  if (!db || !Number.isSafeInteger(gid) || gid <= 0) {
    return { days: 0, logs: 0, firstDate: null, lastDate: null };
  }

  const idPattern = `%${gid}%`;
  const rows = await db
    .prepare(
      `SELECT worn_date, outfit_id, item_ids
       FROM wear_logs
       WHERE status = 'worn'
         AND (
           item_ids LIKE ?
           OR outfit_id IN (SELECT id FROM outfits WHERE item_ids LIKE ?)
         )`
    )
    .all(idPattern, idPattern);

  const wornDates = new Set();
  let logs = 0;
  const emptyItemOutfitIds = new Set();
  /** @type {Array<{ dt: string, oid: number }>} */
  const outfitFallbackRows = [];

  for (const row of rows) {
    const dt = row.worn_date ? String(row.worn_date).slice(0, 10) : '';
    if (!dt) continue;
    const itemIds = parseLogItemIds(row.item_ids);
    if (itemIds.length > 0) {
      if (itemIds.includes(gid)) {
        wornDates.add(dt);
        logs += 1;
      }
      continue;
    }
    const oid = Number(row.outfit_id || 0);
    if (Number.isSafeInteger(oid) && oid > 0) {
      emptyItemOutfitIds.add(oid);
      outfitFallbackRows.push({ dt, oid });
    }
  }

  if (emptyItemOutfitIds.size > 0) {
    const outfitIds = Array.from(emptyItemOutfitIds);
    const matchingOutfitIds = new Set();
    const chunkSize = 200;
    for (let i = 0; i < outfitIds.length; i += chunkSize) {
      const chunk = outfitIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const outfits = await db
        .prepare(`SELECT id, item_ids FROM outfits WHERE id IN (${placeholders})`)
        .all(...chunk);
      for (const outfit of outfits) {
        if (parseLogItemIds(outfit.item_ids).includes(gid)) {
          matchingOutfitIds.add(Number(outfit.id));
        }
      }
    }
    for (const { dt, oid } of outfitFallbackRows) {
      if (matchingOutfitIds.has(oid)) {
        wornDates.add(dt);
        logs += 1;
      }
    }
  }

  if (wornDates.size === 0) {
    return { days: 0, logs: 0, firstDate: null, lastDate: null };
  }
  const sortedDates = Array.from(wornDates).sort();
  return {
    days: sortedDates.length,
    logs,
    firstDate: sortedDates[0],
    lastDate: sortedDates[sortedDates.length - 1],
  };
}

/**
 * Reconciles garment & outfit `wear_count` and `last_worn_date` INSIDE an active
 * `db.transaction` right after the `wear_logs` INSERT/UPDATE/DELETE statement.
 * When `allowedClosets` is provided, only rows currently inside those verified
 * writable closets are updated, and skipped ids are returned.
 *
 * @param {any} db
 * @param {{
 *   prevLog?: any,
 *   nextLog?: any,
 *   allowedClosets?: Set<string> | null,
 * }} [params]
 * @returns {Promise<{
 *   skippedGarmentIds: number[],
 *   skippedOutfitIds: number[],
 *   wearCountSkipped: boolean,
 * }>}
 */
export async function reconcileCalendarMutationStatsInTx(
  db,
  { prevLog = null, nextLog = null, allowedClosets = null } = {}
) {
  const { garmentDeltas, outfitDeltas, prevGarmentSet, prevOutfitSet, prevDate } = buildWearDeltas(
    prevLog,
    nextLog
  );
  /** @type {number[]} */
  const skippedGarmentIds = [];
  /** @type {number[]} */
  const skippedOutfitIds = [];
  if (garmentDeltas.size === 0 && outfitDeltas.size === 0) {
    return { skippedGarmentIds, skippedOutfitIds, wearCountSkipped: false };
  }

  const prevWorn = Boolean(prevLog && prevLog.status === 'worn');
  const nextWorn = Boolean(nextLog && nextLog.status === 'worn');
  const nextDate = nextWorn && nextLog.worn_date ? String(nextLog.worn_date).slice(0, 10) : null;
  const prevChangedDate = Boolean(prevWorn && nextWorn && prevDate !== nextDate);

  const scan = await scanRemainingWornLogs(
    db,
    new Set(garmentDeltas.keys()),
    new Set(outfitDeltas.keys())
  );
  await applyAtomicTableWearStats(db, {
    table: 'garments',
    deltas: garmentDeltas,
    prevSet: prevGarmentSet,
    prevDate,
    maxMap: scan.maxByGarment,
    countMap: scan.countByGarment,
    allowedClosets,
    prevChangedDate,
    skippedIds: skippedGarmentIds,
  });
  await applyAtomicTableWearStats(db, {
    table: 'outfits',
    deltas: outfitDeltas,
    prevSet: prevOutfitSet,
    prevDate,
    maxMap: scan.maxByOutfit,
    countMap: scan.countByOutfit,
    allowedClosets,
    prevChangedDate,
    skippedIds: skippedOutfitIds,
  });
  return {
    skippedGarmentIds,
    skippedOutfitIds,
    wearCountSkipped: skippedGarmentIds.length > 0 || skippedOutfitIds.length > 0,
  };
}
