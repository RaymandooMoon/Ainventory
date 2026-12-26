/**
 * HQ users and sessions. Accounts are separate from the iNVTRY wardrobe
 * `users` table (decision #8). Session tokens are random 32-byte values;
 * only their SHA-256 hash is stored.
 */
import crypto from 'node:crypto';
import { appendHqAudit } from './hqAuditLog.js';
import { ensureHqSchema } from './hqSchema.js';
import { HQ_SESSION_TTL_MS } from './hqConfig.js';
import { HqError, lockHqWorkspace } from './hqWorkspaceService.js';

export const HQ_PROVIDERS = Object.freeze(['google', 'github']);
const SUPPORTED_LOCALES = new Set(['en', 'ko']);

export function hashSessionToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken), 'utf8').digest('hex');
}

// Hash the stored session id again so it never leaves the server.
export function hqSessionTag(rawToken) {
  return hashSessionToken(hashSessionToken(rawToken)).slice(0, 32);
}

function normalizeProfile(profile) {
  const provider = String(profile?.provider || '');
  const subject = String(profile?.subject || '').trim().slice(0, 128);
  if (!HQ_PROVIDERS.includes(provider) || !subject) {
    throw new Error('HQ_INVALID_PROFILE');
  }
  const locale = SUPPORTED_LOCALES.has(String(profile?.locale)) ? String(profile.locale) : 'en';
  return {
    provider,
    subject,
    email: profile?.email ? String(profile.email).trim().toLowerCase().slice(0, 254) : null,
    displayName: profile?.displayName ? String(profile.displayName).trim().slice(0, 80) : null,
    locale,
  };
}

export function toPublicUser(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    provider: String(row.provider),
    email: row.email ? String(row.email) : null,
    displayName: row.display_name ? String(row.display_name) : null,
    locale: String(row.locale || 'en'),
    createdAt: String(row.created_at),
  };
}

/** The live HQ account of this OAuth identity, or null. */
export async function findHqUserId(db, provider, subject) {
  await ensureHqSchema(db);
  const row = await db
    .prepare('SELECT id FROM hq_users WHERE provider = ? AND provider_subject = ? AND deleted_at IS NULL')
    .get(String(provider || ''), String(subject || '').trim().slice(0, 128));
  return row ? String(row.id) : null;
}

/** True when this OAuth identity already has a live HQ account (used before signup checks). */
export async function hqUserExists(db, provider, subject) {
  return (await findHqUserId(db, provider, subject)) !== null;
}

/** Refreshes an existing HQ user for a verified OAuth profile; null when there is none, or when it is not `onlyId`. Never creates one. */
export async function refreshHqUser(db, profile, onlyId = null) {
  await ensureHqSchema(db);
  const p = normalizeProfile(profile);
  const row = await db.transaction((tx) =>
    tx
      .prepare(
        `UPDATE hq_users SET email = ?, display_name = ?
         WHERE provider = ? AND provider_subject = ? AND deleted_at IS NULL${onlyId ? ' AND id = ?' : ''}
         RETURNING *`
      )
      .get(p.email, p.displayName, p.provider, p.subject, ...(onlyId ? [onlyId] : []))
  );
  return row ? { user: toPublicUser(row), created: false } : null;
}

/** Finds or creates the HQ user for a verified OAuth profile. */
export async function upsertHqUser(db, profile, now = new Date(), { ageConfirmedAt = null } = {}) {
  await ensureHqSchema(db);
  const p = normalizeProfile(profile);
  const id = `usr_${crypto.randomUUID()}`;
  // The transaction also flushes the sql.js adapter after a write read via get().
  const row = await db.transaction((tx) =>
    tx
      .prepare(
        `INSERT INTO hq_users (id, provider, provider_subject, email, display_name, locale, created_at, age_confirmed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (provider, provider_subject) DO UPDATE SET
           email = excluded.email,
           display_name = excluded.display_name
         WHERE hq_users.deleted_at IS NULL
         RETURNING *`
      )
      .get(id, p.provider, p.subject, p.email, p.displayName, p.locale, now.toISOString(), ageConfirmedAt?.toISOString() ?? null)
  );
  if (!row) throw new HqError('HQ_ACCOUNT_DELETED', 403);
  return { user: toPublicUser(row), created: String(row.id) === id };
}

/**
 * @param {any} db
 * @param {string} userId
 * @param {number} [nowMs]
 * @param {{ audit?: { workspaceId?: string | null, actor: string, action: string, meta?: Record<string, unknown> } | null }} [options]
 */
export async function createHqSession(db, userId, nowMs = Date.now(), { audit = null } = {}) {
  await ensureHqSchema(db);
  const expiresAtMs = nowMs + HQ_SESSION_TTL_MS;
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const at = new Date(nowMs);
  await db.transaction(async (tx) => {
    const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const user = await tx.prepare(`SELECT id FROM hq_users WHERE id = ? AND deleted_at IS NULL${lockSuffix}`).get(userId);
    if (!user) throw new HqError('HQ_AUTH_REQUIRED', 401);
    if (audit?.workspaceId) {
      await lockHqWorkspace(tx, audit.workspaceId);
    }
    await tx.prepare('DELETE FROM hq_sessions WHERE user_id = ? AND expires_at_ms <= ?').run(userId, nowMs);
    await tx
      .prepare('INSERT INTO hq_sessions (token_hash, user_id, created_at, expires_at_ms) VALUES (?, ?, ?, ?)')
      .run(tokenHash, userId, at.toISOString(), expiresAtMs);
    if (audit) {
      await appendHqAudit(tx, audit, at, { ensureSchema: false });
    }
  });
  return { rawToken, expiresAtMs };
}

export async function resolveHqSession(db, rawToken, nowMs = Date.now()) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length > 128) return null;
  await ensureHqSchema(db);
  const row = await db
    .prepare(
      `SELECT u.*, s.expires_at_ms FROM hq_sessions s JOIN hq_users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND u.deleted_at IS NULL`
    )
    .get(hashSessionToken(rawToken));
  if (!row || Number(row.expires_at_ms) <= nowMs) return null;
  return toPublicUser(row);
}

/** True when this very session was opened by a sign-in within the last `maxAgeMs`. */
export async function isHqSessionFresh(db, rawToken, maxAgeMs, nowMs = Date.now()) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.length > 128) return false;
  const row = await db
    .prepare('SELECT created_at, expires_at_ms FROM hq_sessions WHERE token_hash = ?')
    .get(hashSessionToken(rawToken));
  if (!row || Number(row.expires_at_ms) <= nowMs) return false;
  const age = nowMs - Date.parse(String(row.created_at));
  return age >= 0 && age <= maxAgeMs;
}

export async function revokeHqSession(db, rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return;
  await ensureHqSchema(db);
  // The transaction also flushes the sql.js adapter after a write read via get().
  const row = await db.transaction(tx =>
    tx.prepare('DELETE FROM hq_sessions WHERE token_hash = ? RETURNING user_id').get(hashSessionToken(rawToken))
  );
  return row?.user_id;
}
