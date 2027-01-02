/**
 * server/pushNotificationService.js
 * ---------------------------------------------------------------------------
 * Web Push (VAPID) + Native Capacitor Push subscription storage & user
 * notification preference management (Daily 07:30 KST Weather Outfit & Weekly
 * Sleeper Garment Reminders).
 */

const initializedDbs = new WeakSet();
const MS_PER_DAY = 86_400_000;
const SLEEPER_NOTICE_DAYS = 30;
const SEOUL_DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function formatSeoulDateKey(ms) {
  const parts = SEOUL_DATE_FMT.formatToParts(new Date(ms));
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return year && month && day ? `${year}-${month}-${day}` : '';
}

function parseSeoulDateKey(rawDate) {
  if (rawDate instanceof Date) {
    const t = rawDate.getTime();
    return Number.isFinite(t) ? formatSeoulDateKey(t) : null;
  }
  const text = String(rawDate ?? '').trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  // Match wardrobeSleeperMetrics.js: SQLite datetime('now') strings are UTC.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
    ? `${text.replace(' ', 'T')}Z`
    : text;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? formatSeoulDateKey(ms) : null;
}

function resolveGarmentRefSeoulDateKey(garment) {
  // Match wardrobeSleeperMetrics.js: never-worn garments count from created_at.
  const rawLastWorn = garment?.last_worn_date;
  if (rawLastWorn instanceof Date || String(rawLastWorn ?? '').trim()) {
    return parseSeoulDateKey(rawLastWorn);
  }
  return parseSeoulDateKey(garment?.created_at);
}

export async function ensurePushTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT,
      auth TEXT,
      platform TEXT NOT NULL DEFAULT 'web',
      native_token TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
      ON push_subscriptions (user_id)
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS notification_prefs (
      user_id INTEGER PRIMARY KEY,
      daily_weather_enabled INTEGER NOT NULL DEFAULT 0,
      daily_weather_hour_kst INTEGER NOT NULL DEFAULT 7,
      sleeper_weekly_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensurePushTables(db);
}

export function getVapidConfig() {
  const publicKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(process.env.VAPID_SUBJECT || 'mailto:raymond@ainvtry.com').trim();
  return {
    configured: Boolean(publicKey && privateKey),
    publicKey: publicKey || null,
    subject,
  };
}

/** 매일 07:30 알림이 정말 나가는지. 예약이 켜져 있고 발송 키가 있어야 해요. */
export function isDailyWeatherPushLive(env = process.env) {
  return env.PUSH_SCHEDULE_ENABLED === 'true' && getVapidConfig().configured;
}

export async function getNotificationPrefs(db, userId) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    return {
      dailyWeatherEnabled: false,
      dailyWeatherHourKst: 7,
      sleeperWeeklyEnabled: false,
      subscriptionCount: 0,
    };
  }

  const [prefRow, subCountRow] = await Promise.all([
    db.prepare('SELECT * FROM notification_prefs WHERE user_id = ?').get(uid),
    db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?').get(uid),
  ]);

  return {
    dailyWeatherEnabled: Boolean(Number(prefRow?.daily_weather_enabled || 0)),
    dailyWeatherHourKst: Math.max(5, Math.min(22, Number(prefRow?.daily_weather_hour_kst ?? 7))),
    sleeperWeeklyEnabled: Boolean(Number(prefRow?.sleeper_weekly_enabled || 0)),
    subscriptionCount: Math.max(0, Number(subCountRow?.c || 0)),
    updatedAt: prefRow?.updated_at || null,
  };
}

export async function upsertNotificationPrefs(db, userId, payload = {}) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    throw new Error('Valid userId required');
  }

  const current = await getNotificationPrefs(db, uid);
  const dailyWeatherEnabled =
    payload.dailyWeatherEnabled !== undefined
      ? Boolean(payload.dailyWeatherEnabled)
      : payload.daily_weather_enabled !== undefined
        ? Boolean(payload.daily_weather_enabled)
        : current.dailyWeatherEnabled;
  const dailyWeatherHourKst = Math.max(
    5,
    Math.min(
      22,
      Math.round(
        Number(
          payload.dailyWeatherHourKst ??
            payload.daily_weather_hour_kst ??
            current.dailyWeatherHourKst ??
            7
        ) || 7
      )
    )
  );
  const sleeperWeeklyEnabled =
    payload.sleeperWeeklyEnabled !== undefined
      ? Boolean(payload.sleeperWeeklyEnabled)
      : payload.sleeper_weekly_enabled !== undefined
        ? Boolean(payload.sleeper_weekly_enabled)
        : current.sleeperWeeklyEnabled;

  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO notification_prefs (user_id, daily_weather_enabled, daily_weather_hour_kst, sleeper_weekly_enabled, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         daily_weather_enabled = excluded.daily_weather_enabled,
         daily_weather_hour_kst = excluded.daily_weather_hour_kst,
         sleeper_weekly_enabled = excluded.sleeper_weekly_enabled,
         updated_at = excluded.updated_at`
    )
    .run(uid, dailyWeatherEnabled ? 1 : 0, dailyWeatherHourKst, sleeperWeeklyEnabled ? 1 : 0, nowIso);

  return getNotificationPrefs(db, uid);
}

export async function upsertPushSubscription(db, userId, payload = {}) {
  await ensureLazy(db);
  const uid = Number(userId);
  const endpoint = String(payload.endpoint || '').trim();
  const platform = String(payload.platform || 'web').trim().toLowerCase().slice(0, 24) || 'web';
  const nativeToken = payload.nativeToken ? String(payload.nativeToken).trim().slice(0, 512) : null;
  const effectiveEndpoint = endpoint || (nativeToken ? `native://${platform}/${nativeToken}` : '');

  if (!effectiveEndpoint || effectiveEndpoint.length > 1000) {
    return { ok: false, status: 400, error: '유효한 푸시 구독 엔드포인트가 필요합니다.' };
  }
  if (
    !effectiveEndpoint.startsWith('https://') &&
    !effectiveEndpoint.startsWith('native://')
  ) {
    return { ok: false, status: 400, error: 'HTTPS 또는 네이티브 푸시 엔드포인트만 허용됩니다.' };
  }

  const p256dh = String(payload.keys?.p256dh || payload.p256dh || '').trim().slice(0, 256) || null;
  const auth = String(payload.keys?.auth || payload.auth || '').trim().slice(0, 256) || null;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, platform, native_token, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         user_id = excluded.user_id,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         platform = excluded.platform,
         native_token = excluded.native_token,
         updated_at = excluded.updated_at`
    )
    .run(uid, effectiveEndpoint, p256dh, auth, platform, nativeToken, nowIso, nowIso);

  const prefs = await getNotificationPrefs(db, uid);
  return { ok: true, endpoint: effectiveEndpoint, platform, prefs };
}

export async function deletePushSubscription(db, userId, endpoint) {
  await ensureLazy(db);
  const uid = Number(userId);
  const cleanEndpoint = String(endpoint || '').trim();
  if (cleanEndpoint) {
    await db
      .prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
      .run(uid, cleanEndpoint);
  } else {
    await db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(uid);
  }
  return { ok: true, prefs: await getNotificationPrefs(db, uid) };
}

/**
 * Removes an expired/revoked Web Push subscription endpoint (HTTP 404/410 from push service).
 */
export async function pruneExpiredPushSubscription(db, endpoint) {
  await ensureLazy(db);
  const cleanEndpoint = String(endpoint || '').trim();
  if (!cleanEndpoint) return { ok: false, pruned: 0 };
  const res = await db
    .prepare('DELETE FROM push_subscriptions WHERE endpoint = ?')
    .run(cleanEndpoint);
  return { ok: true, pruned: Number(res?.changes || 0), endpoint: cleanEndpoint };
}

export async function resolveUniqueVerifiedRecipientId(db, rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return { matched: false, userId: null };
  }
  const rows = await db
    .prepare(
      `SELECT u.id
       FROM users u
       WHERE lower(TRIM(COALESCE(u.email, ''))) = ?
         AND (
           (u.verified_at IS NOT NULL AND TRIM(u.verified_at) != '')
           OR EXISTS (
             SELECT 1 FROM user_identities ui
             WHERE ui.user_id = u.id
               AND ui.provider = 'google'
               AND ui.email_verified = 1
               AND lower(TRIM(COALESCE(ui.provider_email, ''))) = ?
           )
         )
       LIMIT 2`
    )
    .all(email, email);
  if (!Array.isArray(rows) || rows.length !== 1) {
    return { matched: false, userId: null };
  }
  const userId = Number(rows[0]?.id);
  return Number.isFinite(userId) && userId > 0
    ? { matched: true, userId }
    : { matched: false, userId: null };
}

export async function listDispatchCandidates(
  db,
  { kind = 'daily_weather', audience = 'all', recipientUserId = null, nowMs = Date.now() } = {}
) {
  await ensureLazy(db);
  const col = kind === 'sleeper_weekly' ? 'sleeper_weekly_enabled' : 'daily_weather_enabled';
  const ownerOnly = audience === 'owner';
  if (ownerOnly) {
    const uid = Number(recipientUserId);
    if (!Number.isFinite(uid) || uid <= 0) {
      return [];
    }
  }
  const ownerClause = ownerOnly ? ' AND u.id = ?' : '';
  const params = ownerOnly ? [Number(recipientUserId)] : [];
  const rows = await db
    .prepare(
      `SELECT
         p.user_id,
         u.display_name,
         u.default_closet,
         p.daily_weather_hour_kst,
         s.endpoint,
         s.p256dh,
         s.auth,
         s.platform,
         s.native_token
       FROM notification_prefs p
       JOIN users u ON u.id = p.user_id
       JOIN push_subscriptions s ON s.user_id = p.user_id
       WHERE p.${col} = 1${ownerClause}`
    )
    .all(...params);

  const sleeperByUser = new Map();
  if (kind === 'sleeper_weekly' && Array.isArray(rows) && rows.length > 0) {
    const safeNowMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const cutoffSeoulDate = formatSeoulDateKey(safeNowMs - SLEEPER_NOTICE_DAYS * MS_PER_DAY);
    const defaultClosetByUser = new Map();
    for (const row of rows) {
      const uid = Number(row.user_id);
      if (Number.isInteger(uid) && uid > 0 && !defaultClosetByUser.has(uid)) {
        defaultClosetByUser.set(uid, String(row.default_closet || '').trim());
      }
    }
    for (const [uid, defaultCloset] of defaultClosetByUser.entries()) {
      try {
        const memberClosets = await db
          .prepare(
            `SELECT c.closet_key, c.closet_type
             FROM closet_members cm
             JOIN closets c ON c.id = cm.closet_id
             WHERE cm.user_id = ?
               AND c.closet_type != 'wishlist'
               AND c.closet_key != 'sample'`
          )
          .all(uid);
        /** @type {Set<string>} */
        const sharedKeys = new Set();
        /** @type {Set<string>} */
        const personalKeys = new Set();
        for (const mc of memberClosets || []) {
          const key = String(mc?.closet_key || '').trim();
          if (!key || key === 'sample' || /^wishlist_u\d+$/.test(key)) continue;
          if (mc.closet_type === 'shared') {
            sharedKeys.add(key);
          } else {
            personalKeys.add(key);
          }
        }
        if (
          defaultCloset &&
          defaultCloset !== 'sample' &&
          !/^wishlist_u\d+$/.test(defaultCloset) &&
          !sharedKeys.has(defaultCloset) &&
          !personalKeys.has(defaultCloset)
        ) {
          const dcRow = await db
            .prepare('SELECT closet_type FROM closets WHERE closet_key = ?')
            .get(defaultCloset);
          if (!dcRow || dcRow.closet_type === 'personal') {
            personalKeys.add(defaultCloset);
          }
        }

        const candidateRows = [];
        const sharedList = [...sharedKeys];
        if (sharedList.length > 0) {
          const ph = sharedList.map(() => '?').join(', ');
          const sharedRows = await db
            .prepare(
              `SELECT id, name, wear_count, last_worn_date, created_at
               FROM garments
               WHERE closet_owner IN (${ph})
                 AND owner_user_id = ?
                 AND COALESCE(status, 'active') = 'active'
               ORDER BY COALESCE(wear_count, 0) ASC, id ASC`
            )
            .all(...sharedList, uid);
          if (Array.isArray(sharedRows)) candidateRows.push(...sharedRows);
        }
        const personalList = [...personalKeys];
        if (personalList.length > 0) {
          const ph = personalList.map(() => '?').join(', ');
          const personalRows = await db
            .prepare(
              `SELECT id, name, wear_count, last_worn_date, created_at
               FROM garments
               WHERE closet_owner IN (${ph})
                 AND (owner_user_id = ? OR (owner_user_id IS NULL AND NOT EXISTS (
                   SELECT 1 FROM closet_members cm
                   JOIN closets c ON c.id = cm.closet_id
                   WHERE c.closet_key = garments.closet_owner AND cm.user_id != ?
                 )))
                 AND COALESCE(status, 'active') = 'active'
               ORDER BY COALESCE(wear_count, 0) ASC, id ASC`
            )
            .all(...personalList, uid, uid);
          if (Array.isArray(personalRows)) candidateRows.push(...personalRows);
        }

        candidateRows.sort(
          (a, b) =>
            (Number(a?.wear_count) || 0) - (Number(b?.wear_count) || 0) ||
            (Number(a?.id) || 0) - (Number(b?.id) || 0)
        );
        const sleeper = candidateRows.find((g) => {
          const refDateKey = resolveGarmentRefSeoulDateKey(g);
          return Boolean(cutoffSeoulDate && refDateKey && refDateKey <= cutoffSeoulDate);
        });
        if (sleeper?.name) {
          sleeperByUser.set(uid, String(sleeper.name).trim());
        }
      } catch {
        // Non-fatal if garments lookup fails
      }
    }
  }

  const eligible = kind === 'sleeper_weekly'
    ? (rows || []).filter((row) => sleeperByUser.get(Number(row.user_id)))
    : rows || [];
  return eligible.map((r) => {
    const userId = Number(r.user_id);
    const defaultCloset = r.default_closet || 'sample';
    return {
      userId,
      displayName: r.display_name || '사용자',
      defaultCloset,
      hourKst: Number(r.daily_weather_hour_kst ?? 7),
      endpoint: String(r.endpoint),
      p256dh: r.p256dh ? String(r.p256dh) : null,
      auth: r.auth ? String(r.auth) : null,
      nativeToken: r.native_token ? String(r.native_token) : null,
      platform: String(r.platform || 'web'),
      hasWebPushKeys: Boolean(r.p256dh && r.auth),
      sleeperGarmentName: sleeperByUser.get(userId) || null,
    };
  });
}

export function buildReminderPayload({
  kind = 'daily_weather',
  displayName = '',
  weatherText = '',
  sleeperGarmentName = '',
} = {}) {
  if (kind === 'sleeper_weekly') {
    const cleanGarment = String(sleeperGarmentName || '').trim();
    const prefix = displayName ? `${displayName}님, ` : '';
    return {
      title: '옷장에서 오래 쉬고 있는 옷을 꺼내 볼까요?',
      body: cleanGarment
        ? `${prefix}30일 넘게 안 입은 '${cleanGarment}'으로 오늘 코디를 맞추거나 판매 키트를 만들어 보세요.`
        : `${prefix}30일 이상 안 입은 옷으로 오늘 코디를 맞추거나 판매 키트를 만들어 보세요.`,
      url: '/app#stats',
      tag: 'ainventory-sleeper-weekly',
    };
  }
  return {
    title: '오늘 날씨에 맞는 코디가 준비됐어요',
    body: weatherText
      ? `${weatherText} · 내 옷장 기준 추천 코디를 1초 만에 확인해 보세요.`
      : '출근 전 내 옷장 기준 오늘의 추천 코디를 바로 확인해 보세요.',
    url: '/app#outfits',
    tag: 'ainventory-daily-weather',
  };
}
