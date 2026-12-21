/**
 * Session token storage (`sessions.token`).
 *
 * The browser keeps the raw bearer token (cookie / Authorization header); the database
 * keeps only `h1:<sha256 hex>` of it, so a leaked database or backup can't be replayed
 * as live sessions. Sessions are random 256-bit tokens, so a single unsalted SHA-256 is
 * enough (no password-style stretching needed).
 *
 * Transition: rows written before this change hold the raw token. Lookups match either
 * form until those rows expire (sessions live 30 days at most), so nobody is signed out
 * by the deploy, and an older instance still serving during a rolling deploy keeps
 * working. New rows are always hashed.
 */
import crypto from 'node:crypto';

export const SESSION_TOKEN_HASH_PREFIX = 'h1:';

/** SHA-256 hex of the raw token (same digest the Google link flow keeps in OAuth state). */
export function sha256SessionToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest('hex');
}

/** Value stored in `sessions.token` for a raw token. */
export function hashSessionToken(rawToken) {
  return `${SESSION_TOKEN_HASH_PREFIX}${sha256SessionToken(rawToken)}`;
}

/**
 * The two `sessions.token` values a raw token may be stored under: hashed (current) and
 * raw (legacy rows only). Use with `WHERE token IN (?, ?)`.
 * @param {string} rawToken
 * @returns {[string, string]}
 */
export function sessionTokenLookupKeys(rawToken) {
  const raw = String(rawToken || '');
  return [hashSessionToken(raw), raw];
}

/** SHA-256 hex digest of whatever token a stored row represents (hashed or legacy raw). */
export function storedSessionTokenDigest(storedToken) {
  const stored = String(storedToken || '');
  return stored.startsWith(SESSION_TOKEN_HASH_PREFIX)
    ? stored.slice(SESSION_TOKEN_HASH_PREFIX.length)
    : sha256SessionToken(stored);
}
