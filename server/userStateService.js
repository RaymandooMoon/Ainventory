/**
 * server/userStateService.js
 * ---------------------------------------------------------------------------
 * Cloud-synced user economy state (i balance, attendance streak, unlocked
 * backgrounds) and per-closet laundry basket persistence (including Shared
 * Closet live synchronization across co-members).
 */

const initializedDbs = new WeakSet();

export async function ensureUserStateTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_economy_state (
      user_id INTEGER PRIMARY KEY,
      i_balance INTEGER NOT NULL DEFAULT 0,
      attendance_streak INTEGER NOT NULL DEFAULT 0,
      attendance_dates_json TEXT NOT NULL DEFAULT '[]',
      owned_backgrounds_json TEXT NOT NULL DEFAULT '[]',
      owned_background_counts_json TEXT NOT NULL DEFAULT '{}',
      guaranteed_prisms_json TEXT NOT NULL DEFAULT '{}',
      free_draw_date TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  for (const alterSql of [
    "ALTER TABLE user_economy_state ADD COLUMN owned_background_counts_json TEXT NOT NULL DEFAULT '{}'",
    "ALTER TABLE user_economy_state ADD COLUMN guaranteed_prisms_json TEXT NOT NULL DEFAULT '{}'",
  ]) {
    try {
      await db.exec(alterSql);
    } catch {
      // Column already exists on SQLite (PostgreSQL rewrites to ADD COLUMN IF NOT EXISTS)
    }
  }

  await db.exec(`
    CREATE TABLE IF NOT EXISTS laundry_basket_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_owner TEXT NOT NULL,
      garment_id INTEGER NOT NULL,
      in_basket INTEGER NOT NULL DEFAULT 1,
      last_washed_date TEXT,
      updated_by_user_id INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (closet_owner, garment_id)
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_laundry_basket_closet
      ON laundry_basket_items (closet_owner, in_basket)
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureUserStateTables(db);
}

function safeParseStringArray(raw) {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((v) => String(v || '').trim()).filter(Boolean)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((v) => String(v || '').trim()).filter(Boolean)));
      }
    } catch {
      // ignore
    }
  }
  return [];
}

const SAFE_COUNT_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const FORBIDDEN_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'tostring', 'valueof']);

function safeParseCountMap(raw) {
  let source = null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    source = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        source = parsed;
      }
    } catch {
      // ignore
    }
  }
  if (!source) return {};
  const out = Object.create(null);
  let keys = 0;
  for (const [k, v] of Object.entries(source)) {
    if (keys >= 200) break;
    const cleanKey = String(k || '').trim();
    if (!cleanKey || !SAFE_COUNT_KEY_RE.test(cleanKey)) continue;
    if (FORBIDDEN_MAP_KEYS.has(cleanKey.toLowerCase())) continue;
    const num = Number(v);
    if (!Number.isFinite(num)) continue;
    out[cleanKey] = Math.max(0, Math.min(100000, Math.floor(num)));
    keys += 1;
  }
  return { ...out };
}

function safeParsePrismMap(raw) {
  let source = null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    source = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        source = parsed;
      }
    } catch {
      // ignore
    }
  }
  const toCount = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(100000, Math.floor(n))) : 0;
  };
  return {
    B: toCount(source?.B),
    A: toCount(source?.A),
    S: toCount(source?.S),
  };
}

function mergeCountMaps(currentCounts, incomingCounts) {
  const out = { ...(currentCounts || {}) };
  for (const [id, count] of Object.entries(incomingCounts || {})) {
    if (!SAFE_COUNT_KEY_RE.test(id) || FORBIDDEN_MAP_KEYS.has(id.toLowerCase())) continue;
    const curVal = Object.hasOwn(out, id) ? Number(out[id]) || 0 : 0;
    const incVal = Number(count);
    out[id] = Math.max(curVal, Number.isFinite(incVal) ? Math.max(0, Math.floor(incVal)) : 0);
  }
  return out;
}

function mergePrismMaps(currentPrisms, incomingPrisms) {
  return {
    B: Math.max(currentPrisms?.B ?? 0, incomingPrisms?.B ?? 0),
    A: Math.max(currentPrisms?.A ?? 0, incomingPrisms?.A ?? 0),
    S: Math.max(currentPrisms?.S ?? 0, incomingPrisms?.S ?? 0),
  };
}

export async function getUserEconomyState(db, userId) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return null;

  const row = await db
    .prepare('SELECT * FROM user_economy_state WHERE user_id = ?')
    .get(uid);
  if (!row) {
    return {
      userId: uid,
      iBalance: 0,
      attendanceStreak: 0,
      attendanceDates: [],
      ownedBackgroundIds: [],
      ownedCounts: {},
      guaranteedPrisms: { B: 0, A: 0, S: 0 },
      freeDrawDate: null,
      updatedAt: null,
      synced: false,
    };
  }
  return {
    userId: uid,
    iBalance: Math.max(0, Number(row.i_balance) || 0),
    attendanceStreak: Math.max(0, Number(row.attendance_streak) || 0),
    attendanceDates: safeParseStringArray(row.attendance_dates_json).sort(),
    ownedBackgroundIds: safeParseStringArray(row.owned_backgrounds_json),
    ownedCounts: safeParseCountMap(row.owned_background_counts_json),
    guaranteedPrisms: safeParsePrismMap(row.guaranteed_prisms_json),
    freeDrawDate: row.free_draw_date ? String(row.free_draw_date) : null,
    updatedAt: row.updated_at || null,
    synced: true,
  };
}

export async function upsertUserEconomyState(db, userId, payload = {}, { merge = false } = {}) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    throw new Error('Valid userId required');
  }

  const current = await getUserEconomyState(db, uid);
  const incomingBalance = Math.max(0, Math.min(1000000, Math.round(Number(payload.iBalance ?? payload.i_balance ?? 0) || 0)));
  const incomingStreak = Math.max(0, Math.min(3650, Math.round(Number(payload.attendanceStreak ?? payload.attendance_streak ?? 0) || 0)));
  const incomingDates = safeParseStringArray(payload.attendanceDates ?? payload.attendance_dates)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .slice(-180);
  const incomingBgs = safeParseStringArray(
    payload.ownedBackgroundIds ?? payload.owned_backgrounds ?? payload.unlockedIds
  ).slice(0, 200);
  const hasIncomingCounts =
    payload.ownedCounts !== undefined || payload.owned_background_counts !== undefined;
  const incomingCounts = safeParseCountMap(payload.ownedCounts ?? payload.owned_background_counts);
  const hasIncomingPrisms =
    payload.guaranteedPrisms !== undefined || payload.guaranteed_prisms !== undefined;
  const incomingPrisms = safeParsePrismMap(payload.guaranteedPrisms ?? payload.guaranteed_prisms);
  const rawFreeDraw = payload.freeDrawDate ?? payload.lastFreeDrawDate;
  const incomingFreeDraw =
    rawFreeDraw && /^\d{4}-\d{2}-\d{2}$/.test(String(rawFreeDraw))
      ? String(rawFreeDraw)
      : null;

  const finalBalance =
    merge && current?.synced ? Math.max(current.iBalance, incomingBalance) : incomingBalance;
  const finalStreak =
    merge && current?.synced ? Math.max(current.attendanceStreak, incomingStreak) : incomingStreak;
  const finalDates =
    merge && current?.synced
      ? Array.from(new Set([...(current.attendanceDates || []), ...incomingDates])).sort().slice(-180)
      : Array.from(new Set(incomingDates)).sort();
  const finalBgs =
    merge && current?.synced
      ? Array.from(new Set([...(current.ownedBackgroundIds || []), ...incomingBgs])).slice(0, 200)
      : incomingBgs;
  const finalOwnedCounts =
    merge && current?.synced
      ? mergeCountMaps(current.ownedCounts, incomingCounts)
      : hasIncomingCounts
        ? incomingCounts
        : current?.ownedCounts || {};
  const finalGuaranteedPrisms =
    merge && current?.synced
      ? mergePrismMaps(current.guaranteedPrisms, incomingPrisms)
      : hasIncomingPrisms
        ? incomingPrisms
        : current?.guaranteedPrisms || { B: 0, A: 0, S: 0 };
  const finalFreeDraw =
    incomingFreeDraw && current?.freeDrawDate
      ? incomingFreeDraw >= current.freeDrawDate
        ? incomingFreeDraw
        : current.freeDrawDate
      : incomingFreeDraw || current?.freeDrawDate || null;

  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO user_economy_state (
         user_id, i_balance, attendance_streak, attendance_dates_json,
         owned_backgrounds_json, owned_background_counts_json, guaranteed_prisms_json,
         free_draw_date, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         i_balance = excluded.i_balance,
         attendance_streak = excluded.attendance_streak,
         attendance_dates_json = excluded.attendance_dates_json,
         owned_backgrounds_json = excluded.owned_backgrounds_json,
         owned_background_counts_json = excluded.owned_background_counts_json,
         guaranteed_prisms_json = excluded.guaranteed_prisms_json,
         free_draw_date = excluded.free_draw_date,
         updated_at = excluded.updated_at`
    )
    .run(
      uid,
      finalBalance,
      finalStreak,
      JSON.stringify(finalDates),
      JSON.stringify(finalBgs),
      JSON.stringify(finalOwnedCounts),
      JSON.stringify(finalGuaranteedPrisms),
      finalFreeDraw,
      nowIso
    );

  return getUserEconomyState(db, uid);
}

export async function getClosetLaundryBasket(db, closetOwner) {
  await ensureLazy(db);
  const cleanCloset = String(closetOwner || '').trim();
  if (!cleanCloset) {
    return { closetOwner: '', garmentIds: [], lastWashedByGarmentId: {}, updatedAt: null };
  }

  const rows = await db
    .prepare(
      `SELECT garment_id, in_basket, last_washed_date, updated_at
       FROM laundry_basket_items
       WHERE closet_owner = ?
       ORDER BY id ASC`
    )
    .all(cleanCloset);

  const garmentIds = [];
  const lastWashedByGarmentId = {};
  let latestUpdated = null;

  for (const row of rows) {
    const gid = Number(row.garment_id);
    if (!Number.isFinite(gid) || gid <= 0) continue;
    if (Number(row.in_basket) === 1) {
      garmentIds.push(gid);
    }
    if (row.last_washed_date) {
      lastWashedByGarmentId[String(gid)] = String(row.last_washed_date);
    }
    if (row.updated_at && (!latestUpdated || String(row.updated_at) > latestUpdated)) {
      latestUpdated = String(row.updated_at);
    }
  }

  return {
    closetOwner: cleanCloset,
    garmentIds,
    lastWashedByGarmentId,
    updatedAt: latestUpdated,
  };
}

const MAX_PG_INT4 = 2_147_483_647;
const MAX_LAUNDRY_TRACKED_IDS = 200;

function isValidGarmentIntId(value) {
  const num = Number(value);
  return Number.isInteger(num) && num >= 1 && num <= MAX_PG_INT4;
}

async function resolveForeignGarmentIds(db, cleanCloset, candidateIds) {
  if (candidateIds.length === 0) return new Set();
  const placeholders = candidateIds.map(() => '?').join(', ');
  const rows = await db
    .prepare(`SELECT id, closet_owner FROM garments WHERE id IN (${placeholders})`)
    .all(...candidateIds);
  const foreignIds = new Set();
  for (const row of rows) {
    if (String(row.closet_owner || '') !== cleanCloset) {
      foreignIds.add(Number(row.id));
    }
  }
  return foreignIds;
}

export async function replaceClosetLaundryBasket(
  db,
  closetOwner,
  { garmentIds = [], lastWashedByGarmentId = {}, updatedByUserId = null } = {}
) {
  await ensureLazy(db);
  const cleanCloset = String(closetOwner || '').trim();
  if (!cleanCloset) throw new Error('closetOwner required');

  const cleanIds = Array.from(
    new Set((Array.isArray(garmentIds) ? garmentIds : []).map(Number).filter(isValidGarmentIntId))
  ).slice(0, MAX_LAUNDRY_TRACKED_IDS);

  const cleanWashed = {};
  if (lastWashedByGarmentId && typeof lastWashedByGarmentId === 'object') {
    for (const [k, v] of Object.entries(lastWashedByGarmentId)) {
      const gid = Number(k);
      if (isValidGarmentIntId(gid) && typeof v === 'string' && v.length >= 8) {
        cleanWashed[String(gid)] = v.slice(0, 20);
      }
    }
  }

  const candidateIds = Array.from(
    new Set([...cleanIds, ...Object.keys(cleanWashed).map(Number)])
  ).slice(0, MAX_LAUNDRY_TRACKED_IDS);
  const foreignIds = await resolveForeignGarmentIds(db, cleanCloset, candidateIds);
  const allTrackedIds = candidateIds.filter((gid) => !foreignIds.has(gid));
  const inBasketSet = new Set(cleanIds.filter((gid) => !foreignIds.has(gid)));
  const nowIso = new Date().toISOString();
  const uid = Number.isFinite(Number(updatedByUserId)) ? Number(updatedByUserId) : null;

  await db.transaction(async () => {
    await db
      .prepare('UPDATE laundry_basket_items SET in_basket = 0, updated_at = ? WHERE closet_owner = ?')
      .run(nowIso, cleanCloset);
    const upsert = db.prepare(
      `INSERT INTO laundry_basket_items (closet_owner, garment_id, in_basket, last_washed_date, updated_by_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(closet_owner, garment_id) DO UPDATE SET
         in_basket = excluded.in_basket,
         last_washed_date = COALESCE(excluded.last_washed_date, laundry_basket_items.last_washed_date),
         updated_by_user_id = excluded.updated_by_user_id,
         updated_at = excluded.updated_at`
    );
    for (const gid of allTrackedIds) {
      await upsert.run(
        cleanCloset,
        gid,
        inBasketSet.has(gid) ? 1 : 0,
        cleanWashed[String(gid)] || null,
        uid,
        nowIso
      );
    }
  });

  return getClosetLaundryBasket(db, cleanCloset);
}
