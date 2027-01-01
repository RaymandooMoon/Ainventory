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
import { isGarmentChangeRecording } from './garmentChangeHistoryService.js';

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
  return Boolean(row && row.counted_wears !== null && row.counted_wears !== undefined);
}

function parsePositiveOutfitId(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function normalizeIsoDate(raw) {
  if (raw === null || raw === undefined) return '';
  const dt = String(raw).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(dt) ? dt : '';
}

/**
 * Parses `wear_logs.counted_wears` JSON entries (`{"g": id, "d": "YYYY-MM-DD"}`
 * or `{"o": id, "d": "YYYY-MM-DD"}`).
 *
 * @param {any} raw
 * @returns {Array<{ kind: 'g' | 'o', id: number, date: string }>}
 */
export function parseCountedWears(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  /** @type {Array<{ kind: 'g' | 'o', id: number, date: string }>} */
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const date = normalizeIsoDate(entry.d);
    if (!date) continue;
    const gId = Number(entry.g);
    if (Number.isSafeInteger(gId) && gId > 0) {
      out.push({ kind: 'g', id: gId, date });
      continue;
    }
    const oId = Number(entry.o);
    if (Number.isSafeInteger(oId) && oId > 0) {
      out.push({ kind: 'o', id: oId, date });
    }
  }
  return out;
}

function sortCredits(credits) {
  return [...credits].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
    if (a.id !== b.id) return a.id - b.id;
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return 0;
  });
}

function serializeCountedWears(credits) {
  return JSON.stringify(
    sortCredits(credits).map((c) => (c.kind === 'g' ? { g: c.id, d: c.date } : { o: c.id, d: c.date }))
  );
}

function maxCreditDate(credits) {
  let max = null;
  for (const c of credits) {
    if (c.date && (!max || c.date > max)) max = c.date;
  }
  return max;
}

function haveDifferentDates(prevCredits, desiredCredits) {
  if (prevCredits.length === 0 || desiredCredits.length === 0) return false;
  return desiredCredits.some((dc) => !prevCredits.some((pc) => pc.date === dc.date));
}

async function insertWearCredits(db, credits) {
  if (!Array.isArray(credits) || credits.length === 0) return;
  /** @type {Map<string, { kind: 'g' | 'o', id: number, date: string, count: number }>} */
  const grouped = new Map();
  for (const c of credits) {
    if (c.kind !== 'g' && c.kind !== 'o') continue;
    const date = normalizeIsoDate(c.date);
    if (!date || !Number.isSafeInteger(c.id) || c.id <= 0) continue;
    const key = `${c.kind}::${c.id}::${date}`;
    const existing = grouped.get(key);
    if (existing) existing.count += 1;
    else grouped.set(key, { kind: c.kind, id: c.id, date, count: 1 });
  }
  if (grouped.size === 0) return;
  const stmt = db.prepare(
    `INSERT INTO wear_credits (garment_id, outfit_id, worn_date, credit_count)
     VALUES (?, ?, ?, ?)`
  );
  for (const row of grouped.values()) {
    await stmt.run(
      row.kind === 'g' ? row.id : null,
      row.kind === 'o' ? row.id : null,
      row.date,
      row.count
    );
  }
}

async function loadEntityOwners(db, table, ids, forUpdate = false) {
  /** @type {Map<number, string>} */
  const map = new Map();
  const cleanIds = dedupePositiveIntIds(ids);
  const lock = forUpdate && db.dialect === 'postgres' ? ' ORDER BY id FOR UPDATE' : '';
  if (lock) cleanIds.sort((a, b) => a - b);
  const chunkSize = 200;
  for (let i = 0; i < cleanIds.length; i += chunkSize) {
    const chunk = cleanIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db
      .prepare(`SELECT id, closet_owner FROM ${table} WHERE id IN (${placeholders})${lock}`)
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

async function resolveCountedWearsForLogRow(db, row, garmentOwnerMap, outfitOwnerMap, writeCache) {
  if (!row) return [];
  if (hasCountedSnapshot(row)) {
    return parseCountedWears(row.counted_wears);
  }
  if (row.status !== 'worn') return [];
  const dt = normalizeIsoDate(row.worn_date);
  if (!dt) return [];
  // Legacy rows (counted_wears IS NULL) count only when the entry closet owner may write the target closet.
  /** @type {Array<{ kind: 'g' | 'o', id: number, date: string }>} */
  const credits = [];
  for (const gid of parseLogItemIds(row.item_ids)) {
    const owner = garmentOwnerMap.get(gid);
    if (owner && (await canEntryClosetWriteTarget(db, row.closet_owner, owner, writeCache))) {
      credits.push({ kind: 'g', id: gid, date: dt });
    }
  }
  const rawOid = parsePositiveOutfitId(row.outfit_id);
  if (rawOid) {
    const owner = outfitOwnerMap.get(rawOid);
    if (owner && (await canEntryClosetWriteTarget(db, row.closet_owner, owner, writeCache))) {
      credits.push({ kind: 'o', id: rawOid, date: dt });
    }
  }
  return credits;
}

async function addWearCreditsToScanMaps(db, targetKind, targetIds, countMap, maxMap) {
  const cleanIds = dedupePositiveIntIds(Array.from(targetIds));
  const idCol = targetKind === 'g' ? 'garment_id' : 'outfit_id';
  const chunkSize = 200;
  for (let i = 0; i < cleanIds.length; i += chunkSize) {
    const chunk = cleanIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db
      .prepare(
        `SELECT ${idCol} AS target_id, worn_date, credit_count
         FROM wear_credits
         WHERE ${idCol} IN (${placeholders})`
      )
      .all(...chunk);
    for (const row of rows) {
      const id = Number(row.target_id);
      const cnt = Math.max(0, Number(row.credit_count || 0));
      const dt = normalizeIsoDate(row.worn_date);
      if (!Number.isSafeInteger(id) || id <= 0 || cnt <= 0 || !dt) continue;
      countMap.set(id, (countMap.get(id) || 0) + cnt);
      const prev = maxMap.get(id);
      if (!prev || dt > prev) maxMap.set(id, dt);
    }
  }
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
      `SELECT closet_owner, worn_date, outfit_id, item_ids, counted_wears
       FROM wear_logs
       WHERE (counted_wears IS NOT NULL AND counted_wears != '[]')
          OR (counted_wears IS NULL AND status = 'worn')`
    )
    .all();

  for (const row of rows) {
    if (hasCountedSnapshot(row)) {
      for (const credit of parseCountedWears(row.counted_wears)) {
        if (credit.kind === 'o' && targetOutfitIds.has(credit.id)) {
          countByOutfit.set(credit.id, (countByOutfit.get(credit.id) || 0) + 1);
          const prev = maxByOutfit.get(credit.id);
          if (!prev || credit.date > prev) maxByOutfit.set(credit.id, credit.date);
        } else if (credit.kind === 'g' && targetGarmentIds.has(credit.id)) {
          countByGarment.set(credit.id, (countByGarment.get(credit.id) || 0) + 1);
          const prev = maxByGarment.get(credit.id);
          if (!prev || credit.date > prev) maxByGarment.set(credit.id, credit.date);
        }
      }
      continue;
    }
    const dt = normalizeIsoDate(row.worn_date);
    if (!dt) continue;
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

  await addWearCreditsToScanMaps(db, 'g', targetGarmentIds, countByGarment, maxByGarment);
  await addWearCreditsToScanMaps(db, 'o', targetOutfitIds, countByOutfit, maxByOutfit);
  return { maxByGarment, countByGarment, maxByOutfit, countByOutfit };
}

async function applyAtomicTableWearStats(
  db,
  {
    table,
    deltas,
    prevDateMap,
    maxMap,
    countMap,
    allowedClosets = null,
    changedDateSet = null,
    skippedOwners = null,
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
        if (skippedOwners && (delta !== 0 || changedDateSet?.has(entityId))) {
          skippedOwners.set(entityId, verifiedOwner);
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
        if (skippedOwners) {
          const stillExists = await ownerStmt.get(entityId);
          if (stillExists) skippedOwners.set(entityId, String(stillExists.closet_owner || ''));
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
      prevContributedDate: prevDateMap.get(entityId) || null,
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
 * Counts distinct credited dates and total credited wears for a single garment
 * from `wear_logs.counted_wears` (regardless of current status), legacy NULL rows,
 * and preserved `wear_credits`.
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
      `SELECT closet_owner, worn_date, outfit_id, item_ids, counted_wears
       FROM wear_logs
       WHERE (counted_wears IS NOT NULL AND counted_wears != '[]' AND counted_wears LIKE ?)
          OR (counted_wears IS NULL AND status = 'worn' AND (
            item_ids LIKE ?
            OR outfit_id IN (SELECT id FROM outfits WHERE item_ids LIKE ?)
          ))`
    )
    .all(idPattern, idPattern, idPattern);

  const wornDates = new Set();
  let logs = 0;
  const emptyItemOutfitIds = new Set();
  /** @type {Array<{ dt: string, oid: number }>} */
  const outfitFallbackRows = [];

  for (const row of rows) {
    if (hasCountedSnapshot(row)) {
      for (const credit of parseCountedWears(row.counted_wears)) {
        if (credit.kind === 'g' && credit.id === gid) {
          wornDates.add(credit.date);
          logs += 1;
        }
      }
      continue;
    }
    const dt = normalizeIsoDate(row.worn_date);
    if (!dt) continue;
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

  const creditRows = await db
    .prepare(
      `SELECT worn_date, credit_count
       FROM wear_credits
       WHERE garment_id = ?`
    )
    .all(gid);
  for (const row of creditRows) {
    const cnt = Math.max(0, Number(row.credit_count || 0));
    const dt = normalizeIsoDate(row.worn_date);
    if (cnt > 0 && dt) {
      wornDates.add(dt);
      logs += cnt;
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
 * Moves active wear credits on purged `wear_logs` whose target garment or outfit
 * belongs to a surviving closet into `wear_credits` without any member identifier.
 * Credits targeting closets inside `closetsToPurge` are dropped with the account.
 *
 * @param {any} db
 * @param {string[]} closetsToPurge
 * @returns {Promise<number>}
 */
export async function preserveWearCreditsBeforePurge(db, closetsToPurge) {
  const purgeList = Array.from(
    new Set((closetsToPurge || []).map((c) => String(c || '').trim()).filter(Boolean))
  );
  if (purgeList.length === 0) return 0;
  const purgeSet = new Set(purgeList);
  const placeholders = purgeList.map(() => '?').join(', ');
  const rows = await db
    .prepare(
      `SELECT closet_owner, worn_date, outfit_id, item_ids, counted_wears, status
       FROM wear_logs
       WHERE closet_owner IN (${placeholders})
         AND (
           (counted_wears IS NOT NULL AND counted_wears != '[]')
           OR (counted_wears IS NULL AND status = 'worn')
         )`
    )
    .all(...purgeList);
  if (!rows || rows.length === 0) return 0;

  const garmentIds = dedupePositiveIntIds(
    rows.flatMap((row) => [
      ...parseLogItemIds(row.item_ids),
      ...parseCountedWears(row.counted_wears)
        .filter((c) => c.kind === 'g')
        .map((c) => c.id),
    ])
  );
  const outfitIds = dedupePositiveIntIds(
    rows.flatMap((row) => [
      row.outfit_id,
      ...parseCountedWears(row.counted_wears)
        .filter((c) => c.kind === 'o')
        .map((c) => c.id),
    ])
  );
  const garmentOwnerMap = await loadEntityOwners(db, 'garments', garmentIds);
  const outfitOwnerMap = await loadEntityOwners(db, 'outfits', outfitIds);
  const writeCache = new Map();

  /** @type {Array<{ kind: 'g' | 'o', id: number, date: string }>} */
  const creditsToKeep = [];
  for (const row of rows) {
    const credits = await resolveCountedWearsForLogRow(
      db,
      row,
      garmentOwnerMap,
      outfitOwnerMap,
      writeCache
    );
    for (const c of credits) {
      const owner = c.kind === 'g' ? garmentOwnerMap.get(c.id) : outfitOwnerMap.get(c.id);
      if (!owner || purgeSet.has(owner)) continue;
      creditsToKeep.push({ kind: c.kind, id: c.id, date: c.date });
    }
  }
  await insertWearCredits(db, creditsToKeep);
  return creditsToKeep.length;
}

/**
 * Reconciles garment & outfit `wear_count`, `last_worn_date`, and `wear_logs.counted_wears`
 * INSIDE an active `db.transaction` right after the `wear_logs` INSERT/UPDATE/DELETE.
 * When deleting an entry whose credits cannot be taken back now, those credits are
 * moved into `wear_credits` without any member identifier before scanning last-worn dates.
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
 *   movedWears: Array<{ id: number, from: string, to: string | null }>,
 *   skippedGarmentIds: number[],
 *   skippedOutfitIds: number[],
 *   wearCountSkipped: boolean,
 *   countedWears: Array<{ g?: number, o?: number, d: string }>,
 * }>}
 */
export async function reconcileCalendarMutationStatsInTx(
  db,
  { prevLog = null, nextLog = null, allowedClosets = null, logId = null, skipCountedPersist = false } = {}
) {
  const writeCache = new Map();
  const prevWorn = Boolean(prevLog && prevLog.status === 'worn');
  const nextWorn = Boolean(nextLog && nextLog.status === 'worn');
  const nextDate = nextWorn ? normalizeIsoDate(nextLog?.worn_date) : '';
  const becameWorn = Boolean(!prevWorn && nextWorn);

  const prevStoredCredits = parseCountedWears(prevLog?.counted_wears);
  const allGarmentIds = dedupePositiveIntIds([
    ...parseLogItemIds(prevLog?.item_ids),
    ...prevStoredCredits.filter((c) => c.kind === 'g').map((c) => c.id),
    ...parseLogItemIds(nextLog?.item_ids),
  ]);
  const allOutfitIds = dedupePositiveIntIds([
    prevLog?.outfit_id,
    ...prevStoredCredits.filter((c) => c.kind === 'o').map((c) => c.id),
    nextLog?.outfit_id,
  ]);
  // Moving a worn day can leave both stats unchanged, so no later UPDATE would lock the garment.
  // Only the change history needs that lock: an account deletion takes the same rows in the other order.
  const lockForHistory = isGarmentChangeRecording()
    && (prevWorn || prevStoredCredits.length > 0);
  const garmentOwnerMap = await loadEntityOwners(db, 'garments', allGarmentIds, lockForHistory);
  const outfitOwnerMap = await loadEntityOwners(db, 'outfits', allOutfitIds);

  const prevCredits = await resolveCountedWearsForLogRow(
    db,
    prevLog,
    garmentOwnerMap,
    outfitOwnerMap,
    writeCache
  );
  /** @type {Array<{ kind: 'g' | 'o', id: number, date: string }>} */
  const desiredCredits = [];
  if (nextWorn && nextDate) {
    for (const gid of parseLogItemIds(nextLog?.item_ids)) {
      desiredCredits.push({ kind: 'g', id: gid, date: nextDate });
    }
    const nextOid = parsePositiveOutfitId(nextLog?.outfit_id);
    if (nextOid) desiredCredits.push({ kind: 'o', id: nextOid, date: nextDate });
  }

  const isOwnerWritable = (owner) =>
    Boolean(owner) && (allowedClosets === null || allowedClosets.has(owner));

  /** @type {Map<string, Array<{ kind: 'g' | 'o', id: number, date: string }>>} */
  const prevByEntity = new Map();
  for (const c of prevCredits) {
    const key = `${c.kind}:${c.id}`;
    const list = prevByEntity.get(key) || [];
    list.push(c);
    prevByEntity.set(key, list);
  }
  /** @type {Map<string, Array<{ kind: 'g' | 'o', id: number, date: string }>>} */
  const desiredByEntity = new Map();
  for (const c of desiredCredits) {
    const key = `${c.kind}:${c.id}`;
    const list = desiredByEntity.get(key) || [];
    list.push(c);
    desiredByEntity.set(key, list);
  }

  /** @type {Array<{ kind: 'g' | 'o', id: number, date: string }>} */
  const appliedCredits = [];
  /** @type {Array<{ kind: 'g' | 'o', id: number, date: string }>} */
  const frozenCreditsToInsert = [];
  /** @type {Map<number, number>} */
  const garmentDeltas = new Map();
  /** @type {Map<number, number>} */
  const outfitDeltas = new Map();
  /** @type {Map<number, string>} */
  const garmentPrevDateMap = new Map();
  /** @type {Map<number, string>} */
  const outfitPrevDateMap = new Map();
  /** @type {Set<number>} */
  const garmentChangedDateSet = new Set();
  /** @type {Set<number>} */
  const outfitChangedDateSet = new Set();
  /** @type {number[]} */
  const skippedGarmentIds = [];
  /** @type {number[]} */
  const skippedOutfitIds = [];

  for (const key of new Set([...prevByEntity.keys(), ...desiredByEntity.keys()])) {
    const sepIdx = key.indexOf(':');
    const kind = /** @type {'g' | 'o'} */ (key.slice(0, sepIdx));
    const id = Number(key.slice(sepIdx + 1));
    const owner = kind === 'g' ? garmentOwnerMap.get(id) : outfitOwnerMap.get(id);
    if (!owner) continue;
    const prevForEntity = prevByEntity.get(key) || [];
    const desiredForEntity = desiredByEntity.get(key) || [];

    if (isOwnerWritable(owner)) {
      const delta = desiredForEntity.length - prevForEntity.length;
      appliedCredits.push(...desiredForEntity);
      const prevMaxDate = maxCreditDate(prevForEntity);
      const changedDate = haveDifferentDates(prevForEntity, desiredForEntity);
      if (kind === 'g') {
        garmentDeltas.set(id, delta);
        if (prevMaxDate) garmentPrevDateMap.set(id, prevMaxDate);
        if (changedDate) garmentChangedDateSet.add(id);
      } else {
        outfitDeltas.set(id, delta);
        if (prevMaxDate) outfitPrevDateMap.set(id, prevMaxDate);
        if (changedDate) outfitChangedDateSet.add(id);
      }
    } else {
      // Freeze previously credited entries (with their original dates) when the caller cannot write now.
      appliedCredits.push(...prevForEntity);
      if (!nextLog && prevForEntity.length > 0) {
        for (const c of prevForEntity) {
          frozenCreditsToInsert.push({ kind, id, date: c.date });
        }
      }
      const changed =
        desiredForEntity.length !== prevForEntity.length ||
        haveDifferentDates(prevForEntity, desiredForEntity) ||
        (prevForEntity.length > 0 && becameWorn);
      if (changed) {
        if (kind === 'g') skippedGarmentIds.push(id);
        else skippedOutfitIds.push(id);
      }
    }
  }

  const numericLogId = logId !== null && logId !== undefined ? Number(logId) : null;
  const shouldPersistCounted = Boolean(
    nextLog && numericLogId && Number.isSafeInteger(numericLogId) && numericLogId > 0 && !skipCountedPersist
  );
  if (shouldPersistCounted) {
    // Write credits before scanning so last-worn reconciliation sees this row's real credits.
    await db
      .prepare('UPDATE wear_logs SET counted_wears = ? WHERE id = ?')
      .run(serializeCountedWears(appliedCredits), numericLogId);
  } else if (!nextLog && frozenCreditsToInsert.length > 0) {
    // Persist preserved credits before scanning so last-worn reconciliation keeps them.
    await insertWearCredits(db, frozenCreditsToInsert);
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
    /** @type {Map<number, string>} */
    const lateSkippedGarments = new Map();
    /** @type {Map<number, string>} */
    const lateSkippedOutfits = new Map();
    await applyAtomicTableWearStats(db, {
      table: 'garments',
      deltas: garmentDeltas,
      prevDateMap: garmentPrevDateMap,
      maxMap: scan.maxByGarment,
      countMap: scan.countByGarment,
      allowedClosets,
      changedDateSet: garmentChangedDateSet,
      skippedOwners: lateSkippedGarments,
    });
    await applyAtomicTableWearStats(db, {
      table: 'outfits',
      deltas: outfitDeltas,
      prevDateMap: outfitPrevDateMap,
      maxMap: scan.maxByOutfit,
      countMap: scan.countByOutfit,
      allowedClosets,
      changedDateSet: outfitChangedDateSet,
      skippedOwners: lateSkippedOutfits,
    });
    if (lateSkippedGarments.size > 0 || lateSkippedOutfits.size > 0) {
      /** @type {Array<{ kind: 'g' | 'o', id: number, date: string }>} */
      const lateFrozenForDelete = [];
      const revertLate = (kind, skippedMap, skippedList) => {
        for (const id of skippedMap.keys()) {
          if (!skippedList.includes(id)) skippedList.push(id);
          for (let i = appliedCredits.length - 1; i >= 0; i -= 1) {
            if (appliedCredits[i].kind === kind && appliedCredits[i].id === id) {
              appliedCredits.splice(i, 1);
            }
          }
          const prevForEntity = prevByEntity.get(`${kind}:${id}`) || [];
          appliedCredits.push(...prevForEntity);
          if (!nextLog && prevForEntity.length > 0) {
            for (const c of prevForEntity) {
              lateFrozenForDelete.push({ kind, id, date: c.date });
            }
          }
        }
      };
      revertLate('g', lateSkippedGarments, skippedGarmentIds);
      revertLate('o', lateSkippedOutfits, skippedOutfitIds);
      if (shouldPersistCounted) {
        await db
          .prepare('UPDATE wear_logs SET counted_wears = ? WHERE id = ?')
          .run(serializeCountedWears(appliedCredits), numericLogId);
      } else if (!nextLog && lateFrozenForDelete.length > 0) {
        await insertWearCredits(db, lateFrozenForDelete);
      }
    }
  }

  // Worn days taken off a garment or moved to another day.
  const movedWears = [];
  for (const id of garmentDeltas.keys()) {
    if (skippedGarmentIds.includes(id)) continue;
    const before = new Set((prevByEntity.get(`g:${id}`) || []).map((c) => c.date));
    const after = new Set((desiredByEntity.get(`g:${id}`) || []).map((c) => c.date));
    const added = [...after].filter((date) => !before.has(date));
    for (const date of before) if (!after.has(date)) movedWears.push({ id, from: date, to: added.shift() || null });
  }

  return {
    movedWears,
    skippedGarmentIds,
    skippedOutfitIds,
    wearCountSkipped: skippedGarmentIds.length > 0 || skippedOutfitIds.length > 0,
    countedWears: sortCredits(appliedCredits).map((c) =>
      c.kind === 'g' ? { g: c.id, d: c.date } : { o: c.id, d: c.date }
    ),
  };
}
