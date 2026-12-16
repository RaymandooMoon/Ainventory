import { createServerLogger, isBenignDdlError } from './serverLogger.js';

const serverLog = createServerLogger('productAnalyticsService');
/**
 * server/productAnalyticsService.js
 * ---------------------------------------------------------------------------
 * First-party CBT activation funnel, event telemetry & D1/D7/D28 cohort
 * retention engine. Compatible with both SQLite (`sql.js`/`node:sqlite`) and
 * PostgreSQL 16 via `server/dbAdapter.js`.
 */

export const ALLOWED_PRODUCT_EVENTS = Object.freeze([
  'signup',
  'onboarding_complete',
  'first_garment',
  'garment_added',
  'batch_upload_completed',
  'first_outfit',
  'outfit_saved',
  'first_vton',
  'vton_completed',
  'first_store_check',
  'store_check_completed',
  'first_wear_log',
  'wear_logged',
  'resale_kit_exported',
  'ootd_card_shared',
  'packing_list_created',
  'gap_rec_clicked',
  'affiliate_gap_clicked',
  'care_pickup_clicked',
  'wardrobe_data_exported',
  'pro_modal_viewed',
  'pro_checkout_started',
  'app_session_ping',
]);

const ALLOWED_EVENT_SET = new Set(ALLOWED_PRODUCT_EVENTS);
const initializedDbs = new WeakSet();

export async function ensureProductAnalyticsTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS product_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      session_id TEXT,
      event_name TEXT NOT NULL,
      props_json TEXT,
      platform TEXT NOT NULL DEFAULT 'web',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_product_events_user_event_created
      ON product_events (user_id, event_name, created_at)
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_product_events_created_at
      ON product_events (created_at)
  `);

  try {
    await db.exec(`ALTER TABLE users ADD COLUMN last_active_at TEXT`);
  } catch (err) {
    if (!isBenignDdlError(err)) serverLog.warn('ddl_failed', err);
    // Column already exists
  }

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureProductAnalyticsTables(db);
}

function sanitizeEventName(raw) {
  const clean = String(raw || '').trim().toLowerCase().slice(0, 64);
  return ALLOWED_EVENT_SET.has(clean) ? clean : null;
}

function sanitizePropsJson(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const safe = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 16) break;
    const key = String(k).trim().slice(0, 40);
    if (!key || /photo|image|dataurl|email|password|token|secret/i.test(key)) continue;
    if (typeof v === 'string') {
      safe[key] = v.slice(0, 120);
      count += 1;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      safe[key] = v;
      count += 1;
    } else if (typeof v === 'boolean') {
      safe[key] = v;
      count += 1;
    }
  }
  return count > 0 ? JSON.stringify(safe) : null;
}

export async function recordProductEvents(
  db,
  { userId = null, sessionId = null, events = [], platform = 'web' } = {}
) {
  await ensureLazy(db);
  const cleanPlatform = String(platform || 'web').trim().slice(0, 32) || 'web';
  const cleanSession = sessionId ? String(sessionId).trim().slice(0, 80) : null;
  const uid = Number.isFinite(Number(userId)) && Number(userId) > 0 ? Number(userId) : null;
  const list = Array.isArray(events) ? events.slice(0, 25) : [];
  const nowIso = new Date().toISOString();

  let inserted = 0;
  const stmt = db.prepare(
    `INSERT INTO product_events (user_id, session_id, event_name, props_json, platform, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  for (const ev of list) {
    const name = sanitizeEventName(ev?.event_name ?? ev?.eventName ?? ev?.name);
    if (!name) continue;
    const propsJson = sanitizePropsJson(ev?.props);
    await stmt.run(uid, cleanSession, name, propsJson, cleanPlatform, nowIso);
    inserted += 1;
  }

  if (uid && inserted > 0) {
    try {
      await db.prepare('UPDATE users SET last_active_at = ? WHERE id = ?').run(nowIso, uid);
    } catch (err) {
      serverLog.warn('last_active_update_failed', err);
    }
  }

  return { inserted, recordedAt: nowIso };
}

function parseTimestampMs(raw) {
  if (!raw) return NaN;
  const s = String(raw).trim();
  if (!s) return NaN;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  return Date.parse(normalized);
}

function isoWeekLabel(ms) {
  const dt = new Date(ms);
  const utc = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() - day + 1);
  return utc.toISOString().slice(0, 10);
}

export async function computeCbtAnalyticsReport(db, { lookbackDays = 56 } = {}) {
  await ensureLazy(db);
  const nowMs = Date.now();
  const safeLookback = Math.max(7, Math.min(180, Number(lookbackDays) || 56));
  const sevenDaysAgoMs = nowMs - 7 * 86400000;

  const userRows = await db
    .prepare(
      `SELECT id, username, role, default_closet, onboarding_status, created_at, last_active_at
       FROM users
       WHERE LOWER(COALESCE(role, 'user')) NOT IN ('site_demo', 'sample_demo')
         AND LOWER(COALESCE(username, '')) NOT IN ('sample', 'site_demo', 'demo')
       ORDER BY id ASC`
    )
    .all();

  const allEvents = await db
    .prepare(
      `SELECT user_id, event_name, created_at
       FROM product_events
       WHERE created_at >= ?
       ORDER BY created_at DESC
       LIMIT 10000`
    )
    .all(new Date(nowMs - safeLookback * 86400000).toISOString());

  // Cross-reference core tables so pre-telemetry users also populate funnel accurately
  const garmentCountsByCloset = new Map();
  const garmentRows = await db
    .prepare(
      `SELECT closet_owner, COUNT(*) AS cnt FROM garments WHERE closet_owner NOT LIKE '%__wishlist%' GROUP BY closet_owner`
    )
    .all();
  for (const r of garmentRows) {
    garmentCountsByCloset.set(String(r.closet_owner || ''), Number(r.cnt) || 0);
  }

  const outfitClosets = new Set(
    (await db.prepare('SELECT DISTINCT closet_owner FROM outfits').all()).map((r) =>
      String(r.closet_owner || '')
    )
  );
  const wearLogClosets = new Set(
    (await db.prepare('SELECT DISTINCT closet_owner FROM wear_logs').all()).map((r) =>
      String(r.closet_owner || '')
    )
  );
  const shoppingCheckClosets = new Set(
    (await db.prepare('SELECT DISTINCT closet_owner FROM shopping_checks').all()).map((r) =>
      String(r.closet_owner || '')
    )
  );

  let vtonUserIds = new Set();
  try {
    const vtonRows = await db
      .prepare("SELECT DISTINCT user_id FROM ai_usage_logs WHERE feature = 'vton_synthesize'")
      .all();
    vtonUserIds = new Set(vtonRows.map((r) => String(r.user_id || '')));
  } catch (err) {
    serverLog.warn('ai_usage_logs_read_failed', err);
    // ai_usage_logs may not exist yet on fresh DB
  }

  const eventsByUser = new Map();
  const eventCountMap = new Map();
  for (const ev of allEvents) {
    const evName = String(ev.event_name || '');
    eventCountMap.set(evName, (eventCountMap.get(evName) || 0) + 1);
    if (!ev.user_id) continue;
    const uid = Number(ev.user_id);
    if (!eventsByUser.has(uid)) {
      eventsByUser.set(uid, { names: new Set(), timestamps: [] });
    }
    const entry = eventsByUser.get(uid);
    entry.names.add(evName);
    const ts = parseTimestampMs(ev.created_at);
    if (Number.isFinite(ts)) entry.timestamps.push(ts);
  }

  const totalRegisteredUsers = userRows.length;
  let activeUsers7d = 0;
  let totalGarmentsAcrossUsers = 0;
  let onboardingDoneCount = 0;
  let firstGarmentCount = 0;
  let firstOutfitCount = 0;
  let firstVtonCount = 0;
  let firstStoreCheckCount = 0;
  let firstWearLogCount = 0;

  const cohortMap = new Map();

  for (const u of userRows) {
    const uid = Number(u.id);
    const closetKey = String(u.default_closet || '');
    const evInfo = eventsByUser.get(uid) || { names: new Set(), timestamps: [] };
    const createdMs = parseTimestampMs(u.created_at);
    const lastActiveMs = parseTimestampMs(u.last_active_at);
    const latestEventMs =
      evInfo.timestamps.length > 0 ? Math.max(...evInfo.timestamps) : NaN;
    const effectiveLastActiveMs = Math.max(
      Number.isFinite(lastActiveMs) ? lastActiveMs : 0,
      Number.isFinite(latestEventMs) ? latestEventMs : 0,
      Number.isFinite(createdMs) ? createdMs : 0
    );

    if (effectiveLastActiveMs >= sevenDaysAgoMs) {
      activeUsers7d += 1;
    }

    const gCount = garmentCountsByCloset.get(closetKey) || 0;
    totalGarmentsAcrossUsers += gCount;

    if (
      String(u.onboarding_status || '').toLowerCase() === 'completed' ||
      evInfo.names.has('onboarding_complete')
    ) {
      onboardingDoneCount += 1;
    }
    if (
      gCount > 0 ||
      evInfo.names.has('first_garment') ||
      evInfo.names.has('garment_added') ||
      evInfo.names.has('batch_upload_completed')
    ) {
      firstGarmentCount += 1;
    }
    if (
      outfitClosets.has(closetKey) ||
      evInfo.names.has('first_outfit') ||
      evInfo.names.has('outfit_saved')
    ) {
      firstOutfitCount += 1;
    }
    if (
      vtonUserIds.has(String(uid)) ||
      evInfo.names.has('first_vton') ||
      evInfo.names.has('vton_completed')
    ) {
      firstVtonCount += 1;
    }
    if (
      shoppingCheckClosets.has(closetKey) ||
      evInfo.names.has('first_store_check') ||
      evInfo.names.has('store_check_completed')
    ) {
      firstStoreCheckCount += 1;
    }
    if (
      wearLogClosets.has(closetKey) ||
      evInfo.names.has('first_wear_log') ||
      evInfo.names.has('wear_logged')
    ) {
      firstWearLogCount += 1;
    }

    if (Number.isFinite(createdMs)) {
      const weekKey = isoWeekLabel(createdMs);
      if (!cohortMap.has(weekKey)) {
        cohortMap.set(weekKey, {
          cohortWeek: weekKey,
          cohortSize: 0,
          d1Eligible: 0,
          d1Retained: 0,
          d7Eligible: 0,
          d7Retained: 0,
          d28Eligible: 0,
          d28Retained: 0,
        });
      }
      const bucket = cohortMap.get(weekKey);
      bucket.cohortSize += 1;

      const allActivityTs = [
        ...evInfo.timestamps,
        ...(Number.isFinite(lastActiveMs) ? [lastActiveMs] : []),
      ];

      const hasReturnAfter = (minDays) =>
        allActivityTs.some((ts) => ts - createdMs >= minDays * 86400000);

      if (nowMs - createdMs >= 1 * 86400000) {
        bucket.d1Eligible += 1;
        if (hasReturnAfter(1)) bucket.d1Retained += 1;
      }
      if (nowMs - createdMs >= 7 * 86400000) {
        bucket.d7Eligible += 1;
        if (hasReturnAfter(7)) bucket.d7Retained += 1;
      }
      if (nowMs - createdMs >= 28 * 86400000) {
        bucket.d28Eligible += 1;
        if (hasReturnAfter(28)) bucket.d28Retained += 1;
      }
    }
  }

  const cohorts = Array.from(cohortMap.values())
    .sort((a, b) => (a.cohortWeek < b.cohortWeek ? 1 : -1))
    .slice(0, 8)
    .map((c) => ({
      cohortWeek: c.cohortWeek,
      cohortSize: c.cohortSize,
      d1Pct: c.d1Eligible > 0 ? Math.round((c.d1Retained / c.d1Eligible) * 100) : null,
      d7Pct: c.d7Eligible > 0 ? Math.round((c.d7Retained / c.d7Eligible) * 100) : null,
      d28Pct: c.d28Eligible > 0 ? Math.round((c.d28Retained / c.d28Eligible) * 100) : null,
    }));

  const eligibleD7Cohorts = Array.from(cohortMap.values()).filter((c) => c.d7Eligible > 0);
  const totalD7Eligible = eligibleD7Cohorts.reduce((acc, c) => acc + c.d7Eligible, 0);
  const totalD7Retained = eligibleD7Cohorts.reduce((acc, c) => acc + c.d7Retained, 0);
  const d7RetentionPct =
    totalD7Eligible > 0 ? Math.round((totalD7Retained / totalD7Eligible) * 100) : 0;

  const pct = (n) => (totalRegisteredUsers > 0 ? Math.round((n / totalRegisteredUsers) * 100) : 0);

  const funnel = [
    { key: 'signup', labelKo: '회원가입 완료', labelEn: 'Signed Up', count: totalRegisteredUsers, pct: pct(totalRegisteredUsers) },
    { key: 'onboarding_complete', labelKo: '온보딩 완료', labelEn: 'Onboarding Done', count: onboardingDoneCount, pct: pct(onboardingDoneCount) },
    { key: 'first_garment', labelKo: '첫 옷 등록', labelEn: 'First Garment', count: firstGarmentCount, pct: pct(firstGarmentCount) },
    { key: 'first_outfit', labelKo: '첫 코디 저장', labelEn: 'First Outfit', count: firstOutfitCount, pct: pct(firstOutfitCount) },
    { key: 'first_vton', labelKo: '첫 AI 피팅', labelEn: 'First AI Try-On', count: firstVtonCount, pct: pct(firstVtonCount) },
    { key: 'first_store_check', labelKo: '매장 빠른 확인', labelEn: 'Store Quick Check', count: firstStoreCheckCount, pct: pct(firstStoreCheckCount) },
    { key: 'first_wear_log', labelKo: '착용 캘린더 기록', labelEn: 'Wear Calendar Log', count: firstWearLogCount, pct: pct(firstWearLogCount) },
  ];

  const topEvents = Array.from(eventCountMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([eventName, count]) => ({ eventName, count }));

  return {
    generatedAt: new Date(nowMs).toISOString(),
    kpis: {
      totalRegisteredUsers,
      activeUsers7d,
      d7RetentionPct,
      avgWardrobeItems:
        totalRegisteredUsers > 0
          ? Number((totalGarmentsAcrossUsers / totalRegisteredUsers).toFixed(1))
          : 0,
    },
    funnel,
    cohorts,
    topEvents,
  };
}
