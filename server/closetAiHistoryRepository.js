/**
 * server/closetAiHistoryRepository.js
 * ---------------------------------------------------------------------------
 * Dedicated persistence layer for Always-On Closet AI chat sessions & turns.
 * Supports both SQLite (sql.js / better-sqlite3) and PostgreSQL via dbAdapter.
 * Every query enforces strict `user_id` ownership isolation.
 */

import crypto from 'node:crypto';

const MAX_SESSION_TITLE_LEN = 42;
const MAX_SESSION_PREVIEW_LEN = 120;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const initializedHistoryDbs = new WeakSet();

export async function ensureClosetAiHistoryTables(db) {
  if (!db || typeof db.exec !== 'function') return;
  if (initializedHistoryDbs.has(db)) return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS closet_ai_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      closet_key TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      last_message_preview TEXT NOT NULL DEFAULT '',
      message_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_closet_ai_sessions_user_updated
      ON closet_ai_sessions (user_id, updated_at DESC)
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS closet_ai_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      seq INTEGER NOT NULL DEFAULT 0,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      suggested_garment_ids_json TEXT NOT NULL DEFAULT '[]',
      a2ui_messages_json TEXT NOT NULL DEFAULT '[]',
      provider_used TEXT NOT NULL DEFAULT '',
      model_used TEXT NOT NULL DEFAULT '',
      credits_charged INTEGER NOT NULL DEFAULT 0,
      closet_key TEXT NOT NULL DEFAULT '',
      is_solo_personal INTEGER DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  for (const stmt of [
    `ALTER TABLE closet_ai_messages ADD COLUMN a2ui_messages_json TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE closet_ai_messages ADD COLUMN closet_key TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE closet_ai_messages ADD COLUMN is_solo_personal INTEGER DEFAULT NULL`,
  ]) {
    try {
      await db.exec(stmt);
    } catch {
      // Column already exists on migrated SQLite/PostgreSQL databases
    }
  }

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_closet_ai_messages_session_seq
      ON closet_ai_messages (session_id, seq ASC, created_at ASC)
  `);

  initializedHistoryDbs.add(db);
}

export function normalizeClosetAiSessionId(raw) {
  const s = String(raw || '').trim();
  return SESSION_ID_RE.test(s) ? s : null;
}

export function deriveClosetAiSessionTitle(firstMessage) {
  const collapsed = String(firstMessage || '').replace(/\s+/g, ' ').trim();
  if (!collapsed) return '옷장 AI 대화';
  if (collapsed.length <= MAX_SESSION_TITLE_LEN) return collapsed;
  return `${collapsed.slice(0, MAX_SESSION_TITLE_LEN - 1).trimEnd()}…`;
}

function derivePreviewText(text) {
  const collapsed = String(text || '').replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_SESSION_PREVIEW_LEN) return collapsed;
  return `${collapsed.slice(0, MAX_SESSION_PREVIEW_LEN - 1).trimEnd()}…`;
}

function parseGarmentIdsJson(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((n) => Number(n))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
  } catch {
    return [];
  }
}

function parseA2uiMessagesJson(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((msg) => msg && typeof msg === 'object' && msg.version === '1.0')
      .slice(0, 12);
  } catch {
    return [];
  }
}

function mapSessionRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    closetKey: String(row.closet_key || ''),
    title: String(row.title || '옷장 AI 대화'),
    lastMessagePreview: String(row.last_message_preview || ''),
    messageCount: Math.max(0, Number(row.message_count || 0)),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function mapMessageRow(row) {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    role: row.role === 'user' ? 'user' : 'assistant',
    content: String(row.content || ''),
    suggestedGarmentIds: parseGarmentIdsJson(row.suggested_garment_ids_json),
    a2uiMessages: parseA2uiMessagesJson(row.a2ui_messages_json),
    providerUsed: String(row.provider_used || ''),
    modelUsed: String(row.model_used || ''),
    creditsCharged: Math.max(0, Number(row.credits_charged || 0)),
    closetKey: String(row.closet_key || ''),
    isSoloPersonal:
      row.is_solo_personal === null || row.is_solo_personal === undefined
        ? null
        : Number(row.is_solo_personal) === 1,
    createdAt: String(row.created_at || ''),
  };
}

export async function listClosetAiSessions(db, userId, { closetKey = '', limit = 40 } = {}) {
  const uid = Number(userId);
  if (!Number.isSafeInteger(uid) || uid <= 0) return [];
  await ensureClosetAiHistoryTables(db);
  const safeLimit = Math.max(1, Math.min(60, Math.floor(Number(limit) || 40)));
  const cleanCloset = String(closetKey || '').trim();
  const rows = cleanCloset
    ? await db
        .prepare(
          `SELECT id, closet_key, title, last_message_preview, message_count, created_at, updated_at
           FROM closet_ai_sessions
           WHERE user_id = ? AND closet_key = ?
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .all(uid, cleanCloset, safeLimit)
    : await db
        .prepare(
          `SELECT id, closet_key, title, last_message_preview, message_count, created_at, updated_at
           FROM closet_ai_sessions
           WHERE user_id = ?
           ORDER BY updated_at DESC
           LIMIT ?`
        )
        .all(uid, safeLimit);
  return (rows || []).map(mapSessionRow).filter(Boolean);
}

export async function getClosetAiSessionWithMessages(db, userId, rawSessionId) {
  const uid = Number(userId);
  const sessionId = normalizeClosetAiSessionId(rawSessionId);
  if (!Number.isSafeInteger(uid) || uid <= 0 || !sessionId) return null;
  await ensureClosetAiHistoryTables(db);

  const sessionRow = await db
    .prepare(
      `SELECT id, closet_key, title, last_message_preview, message_count, created_at, updated_at
       FROM closet_ai_sessions
       WHERE id = ? AND user_id = ?`
    )
    .get(sessionId, uid);
  if (!sessionRow) return null;

  const messageRows = await db
    .prepare(
      `SELECT id, session_id, role, content, suggested_garment_ids_json, a2ui_messages_json,
              provider_used, model_used, credits_charged, closet_key, is_solo_personal, created_at
       FROM closet_ai_messages
       WHERE session_id = ? AND user_id = ?
       ORDER BY seq ASC, created_at ASC`
    )
    .all(sessionId, uid);

  return {
    session: mapSessionRow(sessionRow),
    messages: (messageRows || []).map(mapMessageRow),
  };
}

async function runInTransaction(db, work) {
  if (db && typeof db.transaction === 'function') {
    return db.transaction(work);
  }
  return work();
}

export async function deleteClosetAiSession(db, userId, rawSessionId) {
  const uid = Number(userId);
  const sessionId = normalizeClosetAiSessionId(rawSessionId);
  if (!Number.isSafeInteger(uid) || uid <= 0 || !sessionId) return { deleted: false };
  await ensureClosetAiHistoryTables(db);

  return runInTransaction(db, async () => {
    const existing = await db
      .prepare('SELECT id FROM closet_ai_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, uid);
    if (!existing) return { deleted: false };

    await db
      .prepare('DELETE FROM closet_ai_messages WHERE session_id = ? AND user_id = ?')
      .run(sessionId, uid);
    await db
      .prepare('DELETE FROM closet_ai_sessions WHERE id = ? AND user_id = ?')
      .run(sessionId, uid);
    return { deleted: true, sessionId };
  });
}

export async function persistClosetAiTurn(
  db,
  {
    userId,
    closetKey,
    requestedSessionId,
    userMessage,
    assistantReply,
    suggestedGarmentIds = [],
    a2uiMessages = [],
    providerUsed = '',
    modelUsed = '',
    creditsCharged = 0,
    isSoloPersonal = false,
    requireMembershipCheck = false,
  }
) {
  const uid = Number(userId);
  if (!Number.isSafeInteger(uid) || uid <= 0 || !db || typeof db.exec !== 'function') {
    return null;
  }
  await ensureClosetAiHistoryTables(db);

  const nowIso = new Date().toISOString();
  const cleanClosetKey = String(closetKey || '');
  const soloPersonalFlag = isSoloPersonal ? 1 : 0;
  const normalizedRequested = normalizeClosetAiSessionId(requestedSessionId);
  const userMessageId = `cmsg_${crypto.randomBytes(10).toString('hex')}`;
  const assistantMessageId = `cmsg_${crypto.randomBytes(10).toString('hex')}`;
  const preview = derivePreviewText(assistantReply || userMessage);
  const safeGarmentIdsJson = JSON.stringify(
    Array.isArray(suggestedGarmentIds)
      ? suggestedGarmentIds.map((n) => Number(n)).filter((n) => Number.isSafeInteger(n) && n > 0)
      : []
  );
  const safeA2uiList = Array.isArray(a2uiMessages)
    ? a2uiMessages.filter((m) => m && typeof m === 'object' && m.version === '1.0').slice(0, 12)
    : [];
  const rawA2uiJson = JSON.stringify(safeA2uiList);
  const safeA2uiMessagesJson = rawA2uiJson.length <= 49_152 ? rawA2uiJson : '[]';

  return runInTransaction(db, async (tx) => {
    const conn = tx || db;
    if (requireMembershipCheck) {
      const lockClause = conn?.dialect === 'postgres' ? ' FOR SHARE OF cm' : '';
      const memberRow = await conn
        .prepare(
          `SELECT 1 FROM closet_members cm
           JOIN closets c ON c.id = cm.closet_id
           WHERE c.closet_key = ? AND cm.user_id = ? AND c.closet_type != 'wishlist'${lockClause}`
        )
        .get(cleanClosetKey, uid);
      if (!memberRow) {
        return { accessRevoked: true };
      }
    }

    const existing = normalizedRequested
      ? await db
          .prepare('SELECT id, title, closet_key FROM closet_ai_sessions WHERE id = ? AND user_id = ?')
          .get(normalizedRequested, uid)
      : null;
    // Never append turns from a different closet into an existing session.
    const reusable =
      existing && String(existing.closet_key || '') === cleanClosetKey ? existing : null;

    const sessionId = reusable ? String(reusable.id) : `cai_${crypto.randomBytes(12).toString('hex')}`;
    const sessionTitle = reusable ? String(reusable.title) : deriveClosetAiSessionTitle(userMessage);

    let baseSeq = 0;
    if (reusable) {
      const seqRow = await db
        .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM closet_ai_messages WHERE session_id = ? AND user_id = ?')
        .get(sessionId, uid);
      baseSeq = Math.max(0, Number(seqRow?.max_seq || 0));
    }

    if (!reusable) {
      await db
        .prepare(
          `INSERT INTO closet_ai_sessions (
            id, user_id, closet_key, title, last_message_preview, message_count, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(sessionId, uid, cleanClosetKey, sessionTitle, preview, 2, nowIso, nowIso);
    } else {
      await db
        .prepare(
          `UPDATE closet_ai_sessions
           SET last_message_preview = ?, message_count = message_count + 2, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .run(preview, nowIso, sessionId, uid);
    }

    await db
      .prepare(
        `INSERT INTO closet_ai_messages (
          id, session_id, user_id, seq, role, content, suggested_garment_ids_json, a2ui_messages_json,
          provider_used, model_used, credits_charged, closet_key, is_solo_personal, created_at
        ) VALUES (?, ?, ?, ?, 'user', ?, '[]', '[]', '', '', 0, ?, ?, ?)`
      )
      .run(userMessageId, sessionId, uid, baseSeq + 1, userMessage, cleanClosetKey, soloPersonalFlag, nowIso);

    await db
      .prepare(
        `INSERT INTO closet_ai_messages (
          id, session_id, user_id, seq, role, content, suggested_garment_ids_json, a2ui_messages_json,
          provider_used, model_used, credits_charged, closet_key, is_solo_personal, created_at
        ) VALUES (?, ?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        assistantMessageId,
        sessionId,
        uid,
        baseSeq + 2,
        assistantReply,
        safeGarmentIdsJson,
        safeA2uiMessagesJson,
        String(providerUsed || ''),
        String(modelUsed || ''),
        Math.max(0, Number(creditsCharged || 0)),
        cleanClosetKey,
        soloPersonalFlag,
        nowIso
      );

    return {
      sessionId,
      sessionTitle,
      updatedAt: nowIso,
      userMessageId,
      assistantMessageId,
    };
  });
}
