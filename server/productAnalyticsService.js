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

/** A return rate from fewer members than this says nothing about the app, and too much about them. */
const MIN_RATE_MEMBERS = 5;
const returnRate = (returned, members) =>
  members >= MIN_RATE_MEMBERS ? Math.round((returned / members) * 100) : null;

const ALLOWED_EVENT_SET = new Set(ALLOWED_PRODUCT_EVENTS);

// 클라이언트 trackProductEvent 호출에서 실제로 보내는 속성 키만 허용한다.
export const ALLOWED_PRODUCT_EVENT_PROPS = Object.freeze([
  'action',
  'category',
  'climate',
  'closetChoice',
  'count',
  'dayTarget',
  'decision',
  'format',
  'gapKey',
  'isPro',
  'itemCount',
  'mall',
  'mode',
  'partner',
  'photoMode',
  'planKey',
  'platform',
  'provider',
  'ratio',
  'source',
  'status',
  'target',
  'unlockOutfitsCount',
]);

const ALLOWED_PROP_SET = new Set(ALLOWED_PRODUCT_EVENT_PROPS);
const DATA_URL_PATTERN = /(?:^\s*data:|\bdata:[a-z0-9.+-]+\/[a-z0-9.+-]+)/i;
const EMAIL_PATTERN = /[^\s@<>()[\],;:"']+@[^\s@<>()[\],;:"']+\.[a-z]{2,}/i;
const INTL_PHONE_PATTERN = /\+\d[\d\s().-]{7,18}\d/;
const SEP_PHONE_PATTERN = /(?:^|[^\d])((?:\(?\d{2,4}\)?[\s.-]){2,3}\d{3,4})(?:[^\d]|$)/;
const RAW_PHONE_PATTERN = /\b\d{10,15}\b/;
const TOKEN_PATTERNS = [
  /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/i,
  /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}/,
  /\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /\b(?:sk-[A-Za-z0-9_-]{12,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9_-]{8,}|whsec_[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AIza[0-9A-Za-z_-]{20,}|ya29\.[0-9A-Za-z_-]{16,}|xox[baprs]-[0-9A-Za-z-]{12,}|re_[A-Za-z0-9_-]{16,}|(?:ainv|hqa)_[A-Za-z0-9_-]{12,})/,
  /\b(?:access_token|refresh_token|id_token|api_key|apikey|session_token|token)=[^\s&]{8,}/i,
  /\b[0-9a-f]{32,}\b/i,
];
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
  } catch {
    // Column already exists
  }

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureProductAnalyticsTables(db);
}

const CODE_VALUE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,59}$/;

function sanitizeEventName(raw) {
  const clean = String(raw || '').trim().toLowerCase().slice(0, 64);
  return ALLOWED_EVENT_SET.has(clean) ? clean : null;
}

function looksLikePhoneNumber(text) {
  if (INTL_PHONE_PATTERN.test(text)) return true;
  const sepMatch = text.match(SEP_PHONE_PATTERN);
  if (sepMatch) {
    const digits = sepMatch[1].replace(/\D/g, '');
    if (digits.length >= 9 && digits.length <= 15) return true;
  }
  return RAW_PHONE_PATTERN.test(text);
}

function looksLikeOpaqueToken(text) {
  const parts = text.split(/\s+/);
  for (const part of parts) {
    if (part.length < 24) continue;
    if (!/^[A-Za-z0-9+/_=-]+$/.test(part)) continue;
    const hasLower = /[a-z]/.test(part);
    const hasUpper = /[A-Z]/.test(part);
    const digitCount = (part.match(/\d/g) || []).length;
    if (/^[A-Za-z0-9+/]{22,}={1,2}$/.test(part) && hasLower && hasUpper) return true;
    if (part.endsWith('=') && (hasLower || hasUpper) && digitCount >= 1) return true;
    if (hasLower && hasUpper && digitCount >= 2) return true;
    if (!part.includes('_') && (hasLower || hasUpper) && digitCount >= 4) return true;
  }
  return false;
}

// 이메일, 전화번호, 토큰, data: URL처럼 보이는 문자열은 분석 로그에서 제외한다.
function isSensitivePropString(raw) {
  const text = String(raw || '').trim();
  if (!text) return false;
  if (DATA_URL_PATTERN.test(text)) return true;
  if (EMAIL_PATTERN.test(text)) return true;
  if (looksLikePhoneNumber(text)) return true;
  for (const pattern of TOKEN_PATTERNS) {
    if (pattern.test(text)) return true;
  }
  return looksLikeOpaqueToken(text);
}

export function sanitizePropsJson(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const safe = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 16) break;
    const key = String(k).trim().slice(0, 40);
    // 허용 목록에 등록된 속성 키만 남긴다.
    if (!key || !ALLOWED_PROP_SET.has(key)) continue;
    if (typeof v === 'string') {
      // 이름이나 주소 같은 자유 문장은 빼고, 화면 이름·상태 같은 짧은 코드값만 남긴다.
      if (!CODE_VALUE_PATTERN.test(v) || isSensitivePropString(v)) continue;
      safe[key] = v;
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

/**
 * @param {any} db
 * @param {{ userId?: number | string | null; sessionId?: string | null; events?: any[]; platform?: string }} [input]
 */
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
    } catch {
      // Non-fatal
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

/**
 * Safely parses `product_events.props_json` on both SQLite (TEXT) and
 * PostgreSQL (TEXT or JSONB object).
 * @param {any} raw
 * @returns {Record<string, any> | null}
 */
export function parsePropsJsonSafe(raw) {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Returns true when a product event counts toward first-wear activation.
 * Excludes `wear_logged` events whose `props_json.status` is `'planned'`.
 * @param {string} eventName
 * @param {any} rawProps
 * @returns {boolean}
 */
export function isWearLoggedEventCounted(eventName, rawProps) {
  if (eventName === 'first_wear_log') return true;
  if (eventName !== 'wear_logged') return false;
  const props = parsePropsJsonSafe(rawProps);
  const status = typeof props?.status === 'string' ? props.status.trim().toLowerCase() : '';
  return status !== 'planned';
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
      `SELECT user_id, event_name, props_json, created_at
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
    (await db.prepare("SELECT DISTINCT closet_owner FROM wear_logs WHERE status = 'worn'").all()).map((r) =>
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
  } catch {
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
      eventsByUser.set(uid, { names: new Set(), timestamps: [], hasCountedWearEvent: false });
    }
    const entry = eventsByUser.get(uid);
    entry.names.add(evName);
    if (isWearLoggedEventCounted(evName, ev.props_json)) {
      entry.hasCountedWearEvent = true;
    }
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
    const evInfo = eventsByUser.get(uid) || {
      names: new Set(),
      timestamps: [],
      hasCountedWearEvent: false,
    };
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
    if (wearLogClosets.has(closetKey) || evInfo.hasCountedWearEvent) {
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

      // 가입 후 정확히 N일째가 아니라 N일 이후 어느 날이든 한 번 이상 재방문했는지를 집계한다.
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
      d1Pct: returnRate(c.d1Retained, c.d1Eligible),
      d7Pct: returnRate(c.d7Retained, c.d7Eligible),
      d28Pct: returnRate(c.d28Retained, c.d28Eligible),
    }));

  // When the weeks without a rate hold only a few members together, the overall rate would give
  // them away, so it is taken from the weeks that are shown.
  const d7Cohorts = Array.from(cohortMap.values());
  const sum = (list, key) => list.reduce((acc, c) => acc + c[key], 0);
  const shownWeeks = new Set(cohorts.filter((c) => c.d7Pct !== null).map((c) => c.cohortWeek));
  const withRate = d7Cohorts.filter((c) => shownWeeks.has(c.cohortWeek));
  const unseen = sum(d7Cohorts, 'd7Eligible') - sum(withRate, 'd7Eligible');
  const overall = returnRate(0, unseen) === null ? withRate : d7Cohorts;
  const totalD7Eligible = sum(overall, 'd7Eligible');
  const totalD7Retained = sum(overall, 'd7Retained');
  const d7RetentionPct = returnRate(totalD7Retained, totalD7Eligible);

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
