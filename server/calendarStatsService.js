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

function hasCountedSnapshot(row) {
  return Boolean(row && row.counted_item_ids !== null && row.counted_item_ids !== undefined);
}

function parsePositiveOutfitId(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function loadEntityOwners(db, table, ids) {
  /** @type {Map<number, string>} */
  const map = new Map();
  const cleanIds = dedupePositiveIntIds(ids);
  const chunkSize = 200;
  for (let i = 0; i < cleanIds.length; i += chunkSize) {
    const chunk = cleanIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db
      .prepare(`SELECT id, closet_owner FROM ${table} WHERE id IN (${placeholders})`)
      .all(...chunk);
    for (const row of rows) {
      map.set(Number(row.id), String(row.closet_owner || ''));
    }
  }
  return map;
}

async function canEntryClosetWriteTarget(db, entryCloset, targetCloset, cache) {
  const src = String(entryCloset || '').trim();
  const dst = String(targetCloset || '').trim();
  if (!src || !dst) return false;
  if (src === dst) return true;
  if ((src === 'husband' || src === 'wife') && (dst === 'husband' || dst === 'wife')) {
    return true;
  }
  const cacheKey = `${src}::${dst}`;
  if (cache.has(cacheKey)) return Boolean(cache.get(cacheKey));
  let allowed = false;
  try {
    const found = await db
      .prepare(
        `SELECT 1 AS ok
         FROM closets c_log
         JOIN closet_members cm_log
           ON cm_log.closet_id = c_log.id AND cm_log.role = 'owner'
         JOIN closets c_tgt
           ON c_tgt.closet_key = ?
         LEFT JOIN closet_members cm_tgt
           ON cm_tgt.closet_id = c_tgt.id AND cm_tgt.user_id = cm_log.user_id
         JOIN users u
           ON u.id = cm_log.user_id
         WHERE c_log.closet_key = ?
           AND (cm_tgt.role IN ('owner', 'editor') OR u.role = 'admin')
         LIMIT 1`
      )
      .get(dst, src);
    allowed = Boolean(found);
  } catch {
    allowed = false;
  }
  cache.set(cacheKey, allowed);
  return allowed;
}

async function resolveCountedIdsForLogRow(db, row, garmentOwnerMap, outfitOwnerMap, writeCache) {
  if (!row) {
    return { itemIds: [], outfitId: null };
  }
  if (hasCountedSnapshot(row)) {
    return {
      itemIds: parseLogItemIds(row.counted_item_ids),
      outfitId: parsePositiveOutfitId(row.counted_outfit_id),
    };
  }
  if (row.status !== 'worn') {
    return { itemIds: [], outfitId: null };
  }
  // Legacy rows (counted_item_ids IS NULL) count only when the entry closet owner may write the target closet.
  const rawItems = parseLogItemIds(row.item_ids);
  /** @type {number[]} */
  const itemIds = [];
  for (const gid of rawItems) {
    const owner = garmentOwnerMap.get(gid);
    if (owner && (await canEntryClosetWriteTarget(db, row.closet_owner, owner, writeCache))) {
      itemIds.push(gid);
    }
  }
  const rawOid = parsePositiveOutfitId(row.outfit_id);
  let outfitId = null;
  if (rawOid) {
    const owner = outfitOwnerMap.get(rawOid);
    if (owner && (await canEntryClosetWriteTarget(db, row.closet_owner, owner, writeCache))) {
      outfitId = rawOid;
    }
  }
  return { itemIds, outfitId };
}

async function scanRemainingWornLogs(
  db,
  targetGarmentIds,
  targetOutfitIds,
  garmentOwnerMap,
  outfitOwnerMap,
  writeCache
) {
  const maxByGarment = new Map();
  const countByGarment = new Map();
  const maxByOutfit = new Map();
  const countByOutfit = new Map();
  if (targetGarmentIds.size === 0 && targetOutfitIds.size === 0) {
    return { maxByGarment, countByGarment, maxByOutfit, countByOutfit };
  }

  const rows = await db
    .prepare(
      `SELECT closet_owner, worn_date, outfit_id, item_ids, counted_item_ids, counted_outfit_id
       FROM wear_logs
       WHERE status = 'worn'`
    )
    .all();

  for (const row of rows) {
    const dt = row.worn_date ? String(row.worn_date).slice(0, 10) : '';
    if (!dt) continue;
    if (hasCountedSnapshot(row)) {
      const oid = parsePositiveOutfitId(row.counted_outfit_id);
      if (oid && targetOutfitIds.has(oid)) {
        countByOutfit.set(oid, (countByOutfit.get(oid) || 0) + 1);
        const prev = maxByOutfit.get(oid);
        if (!prev || dt > prev) maxByOutfit.set(oid, dt);
      }
      for (const gid of parseLogItemIds(row.counted_item_ids)) {
        if (!targetGarmentIds.has(gid)) continue;
        countByGarment.set(gid, (countByGarment.get(gid) || 0) + 1);
        const prev = maxByGarment.get(gid);
        if (!prev || dt > prev) maxByGarment.set(gid, dt);
      }
      continue;
    }
    const oid = parsePositiveOutfitId(row.outfit_id);
    if (oid && targetOutfitIds.has(oid)) {
      const outfitOwner = outfitOwnerMap.get(oid);
      if (outfitOwner && (await canEntryClosetWriteTarget(db, row.closet_owner, outfitOwner, writeCache))) {
        countByOutfit.set(oid, (countByOutfit.get(oid) || 0) + 1);
        const prev = maxByOutfit.get(oid);
        if (!prev || dt > prev) maxByOutfit.set(oid, dt);
      }
    }
    for (const gid of parseLogItemIds(row.item_ids)) {
      if (!targetGarmentIds.has(gid)) continue;
      const garmentOwner = garmentOwnerMap.get(gid);
      if (garmentOwner && (await canEntryClosetWriteTarget(db, row.closet_owner, garmentOwner, writeCache))) {
        countByGarment.set(gid, (countByGarment.get(gid) || 0) + 1);
        const prev = maxByGarment.get(gid);
        if (!prev || dt > prev) maxByGarment.set(gid, dt);
      }
    }
  }
  return { maxByGarment, countByGarment, maxByOutfit, countByOutfit };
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

  const garmentRow = await db
    .prepare('SELECT closet_owner FROM garments WHERE id = ?')
    .get(gid);
  if (!garmentRow) {
    return { days: 0, logs: 0, firstDate: null, lastDate: null };
  }
  const garmentOwner = String(garmentRow.closet_owner || '');
  const writeCache = new Map();

  const idPattern = `%${gid}%`;
  const rows = await db
    .prepare(
      `SELECT closet_owner, worn_date, outfit_id, item_ids, counted_item_ids, counted_outfit_id
       FROM wear_logs
       WHERE status = 'worn'
         AND (
           (counted_item_ids IS NOT NULL AND counted_item_ids LIKE ?)
           OR (counted_item_ids IS NULL AND (
             item_ids LIKE ?
             OR outfit_id IN (SELECT id FROM outfits WHERE item_ids LIKE ?)
           ))
         )`
    )
    .all(idPattern, idPattern, idPattern);

  const wornDates = new Set();
  let logs = 0;
  const emptyItemOutfitIds = new Set();
  /** @type {Array<{ dt: string, oid: number }>} */
  const outfitFallbackRows = [];

  for (const row of rows) {
    const dt = row.worn_date ? String(row.worn_date).slice(0, 10) : '';
    if (!dt) continue;
    if (hasCountedSnapshot(row)) {
      if (parseLogItemIds(row.counted_item_ids).includes(gid)) {
        wornDates.add(dt);
        logs += 1;
      }
      continue;
    }
    if (!(await canEntryClosetWriteTarget(db, row.closet_owner, garmentOwner, writeCache))) {
      continue;
    }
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
 *   logId?: number | string | null,
 *   skipCountedPersist?: boolean,
 * }} [params]
 * @returns {Promise<{
 *   skippedGarmentIds: number[],
 *   skippedOutfitIds: number[],
 *   wearCountSkipped: boolean,
 *   countedItemIds: number[],
 *   countedOutfitId: number | null,
 * }>}
 */
export async function reconcileCalendarMutationStatsInTx(
  db,
  { prevLog = null, nextLog = null, allowedClosets = null, logId = null, skipCountedPersist = false } = {}
) {
  const writeCache = new Map();
  const prevWorn = Boolean(prevLog && prevLog.status === 'worn');
  const nextWorn = Boolean(nextLog && nextLog.status === 'worn');
  const prevDate = prevWorn && prevLog.worn_date ? String(prevLog.worn_date).slice(0, 10) : null;
  const nextDate = nextWorn && nextLog.worn_date ? String(nextLog.worn_date).slice(0, 10) : null;
  const prevChangedDate = Boolean(prevWorn && nextWorn && prevDate !== nextDate);
  const becameWorn = Boolean(!prevWorn && nextWorn);

  const allGarmentIds = dedupePositiveIntIds([
    ...parseLogItemIds(prevLog?.item_ids),
    ...parseLogItemIds(prevLog?.counted_item_ids),
    ...parseLogItemIds(nextLog?.item_ids),
  ]);
  const allOutfitIds = dedupePositiveIntIds([
    prevLog?.outfit_id,
    prevLog?.counted_outfit_id,
    nextLog?.outfit_id,
  ]);
  const garmentOwnerMap = await loadEntityOwners(db, 'garments', allGarmentIds);
  const outfitOwnerMap = await loadEntityOwners(db, 'outfits', allOutfitIds);

  const prevCounted = await resolveCountedIdsForLogRow(
    db,
    prevLog,
    garmentOwnerMap,
    outfitOwnerMap,
    writeCache
  );
  const desiredNextItems = nextWorn ? parseLogItemIds(nextLog?.item_ids) : [];
  const desiredNextOutfitId = nextWorn ? parsePositiveOutfitId(nextLog?.outfit_id) : null;

  const isOwnerWritable = (owner) =>
    Boolean(owner) && (allowedClosets === null || allowedClosets.has(owner));

  const prevGarmentSet = new Set(prevCounted.itemIds);
  const desiredGarmentSet = new Set(desiredNextItems);
  /** @type {Set<number>} */
  const appliedGarmentSet = new Set();
  /** @type {Map<number, number>} */
  const garmentDeltas = new Map();
  /** @type {number[]} */
  const skippedGarmentIds = [];

  for (const gid of new Set([...prevGarmentSet, ...desiredGarmentSet])) {
    const owner = garmentOwnerMap.get(gid);
    const inPrev = prevGarmentSet.has(gid);
    const inNext = desiredGarmentSet.has(gid);
    const rawDelta = (inNext ? 1 : 0) - (inPrev ? 1 : 0);
    if (!owner) continue;
    if (isOwnerWritable(owner)) {
      if (inNext) appliedGarmentSet.add(gid);
      garmentDeltas.set(gid, rawDelta);
    } else {
      // Keep previously counted ids when the caller cannot write now so a later edit/delete stays balanced.
      if (inPrev) appliedGarmentSet.add(gid);
      if (rawDelta !== 0 || (inPrev && (prevChangedDate || becameWorn))) {
        skippedGarmentIds.push(gid);
      }
    }
  }

  const prevOutfitSet = new Set(prevCounted.outfitId ? [prevCounted.outfitId] : []);
  const desiredOutfitSet = new Set(desiredNextOutfitId ? [desiredNextOutfitId] : []);
  /** @type {number | null} */
  let appliedCountedOutfitId = null;
  /** @type {Map<number, number>} */
  const outfitDeltas = new Map();
  /** @type {number[]} */
  const skippedOutfitIds = [];

  for (const oid of new Set([...prevOutfitSet, ...desiredOutfitSet])) {
    const owner = outfitOwnerMap.get(oid);
    const inPrev = prevOutfitSet.has(oid);
    const inNext = desiredOutfitSet.has(oid);
    const rawDelta = (inNext ? 1 : 0) - (inPrev ? 1 : 0);
    if (!owner) continue;
    if (isOwnerWritable(owner)) {
      if (inNext) appliedCountedOutfitId = oid;
      outfitDeltas.set(oid, rawDelta);
    } else {
      if (inPrev && !appliedCountedOutfitId) appliedCountedOutfitId = oid;
      if (rawDelta !== 0 || (inPrev && (prevChangedDate || becameWorn))) {
        skippedOutfitIds.push(oid);
      }
    }
  }

  let countedItemIds = Array.from(appliedGarmentSet).sort((a, b) => a - b);
  const numericLogId = logId !== null && logId !== undefined ? Number(logId) : null;
  const shouldPersistCounted = Boolean(
    nextLog && numericLogId && Number.isSafeInteger(numericLogId) && numericLogId > 0 && !skipCountedPersist
  );
  if (shouldPersistCounted) {
    // Write the counted list before scanning worn logs so last-worn reconciliation sees this row's real status.
    await db
      .prepare('UPDATE wear_logs SET counted_item_ids = ?, counted_outfit_id = ? WHERE id = ?')
      .run(JSON.stringify(countedItemIds), appliedCountedOutfitId, numericLogId);
  }

  if (garmentDeltas.size > 0 || outfitDeltas.size > 0) {
    const scan = await scanRemainingWornLogs(
      db,
      new Set(garmentDeltas.keys()),
      new Set(outfitDeltas.keys()),
      garmentOwnerMap,
      outfitOwnerMap,
      writeCache
    );
    /** @type {number[]} */
    const lateSkippedGarments = [];
    /** @type {number[]} */
    const lateSkippedOutfits = [];
    await applyAtomicTableWearStats(db, {
      table: 'garments',
      deltas: garmentDeltas,
      prevSet: prevGarmentSet,
      prevDate,
      maxMap: scan.maxByGarment,
      countMap: scan.countByGarment,
      allowedClosets,
      prevChangedDate,
      skippedIds: lateSkippedGarments,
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
      skippedIds: lateSkippedOutfits,
    });
    if (lateSkippedGarments.length > 0 || lateSkippedOutfits.length > 0) {
      for (const gid of lateSkippedGarments) {
        if (!skippedGarmentIds.includes(gid)) skippedGarmentIds.push(gid);
        if (prevGarmentSet.has(gid)) appliedGarmentSet.add(gid);
        else appliedGarmentSet.delete(gid);
      }
      for (const oid of lateSkippedOutfits) {
        if (!skippedOutfitIds.includes(oid)) skippedOutfitIds.push(oid);
        if (prevOutfitSet.has(oid)) appliedCountedOutfitId = oid;
        else if (appliedCountedOutfitId === oid) appliedCountedOutfitId = null;
      }
      countedItemIds = Array.from(appliedGarmentSet).sort((a, b) => a - b);
      if (shouldPersistCounted) {
        await db
          .prepare('UPDATE wear_logs SET counted_item_ids = ?, counted_outfit_id = ? WHERE id = ?')
          .run(JSON.stringify(countedItemIds), appliedCountedOutfitId, numericLogId);
      }
    }
  }

  return {
    skippedGarmentIds,
    skippedOutfitIds,
    wearCountSkipped: skippedGarmentIds.length > 0 || skippedOutfitIds.length > 0,
    countedItemIds,
    countedOutfitId: appliedCountedOutfitId,
  };
}
