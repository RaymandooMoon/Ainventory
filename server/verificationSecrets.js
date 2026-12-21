/**
 * Email-verification secrets on the users row (`verification_token`, `verification_code`).
 *
 * The link token and the 6-digit code go out by email and are returned only once to the
 * caller that requested them (dev preview); the database keeps `vh1:<sha256>` of each, so a
 * leaked database or backup can't be used to verify someone else's email. Same scheme as
 * `hashGateCode` in cbtGateService (context-bound SHA-256).
 *
 * Transition: rows written before this change hold the raw values. Lookups and comparisons
 * accept either form; those rows expire with the 10-minute verification window anyway.
 */
import crypto from 'node:crypto';

export const VERIFICATION_HASH_PREFIX = 'vh1:';

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/** Stored form of an email-verification link token. */
export function hashVerificationToken(rawToken) {
  return `${VERIFICATION_HASH_PREFIX}${sha256Hex(`ainvtry-verify-token-v1:${String(rawToken || '')}`)}`;
}

/** Stored form of a 6-digit verification code, bound to the account's username. */
export function hashVerificationCode(username, rawCode) {
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanCode = String(rawCode || '').trim();
  return `${VERIFICATION_HASH_PREFIX}${sha256Hex(`ainvtry-verify-code-v1:${cleanUser}:${cleanCode}`)}`;
}

/** The two `verification_token` values a raw link token may be stored under. */
export function verificationTokenLookupKeys(rawToken) {
  const raw = String(rawToken || '');
  return [hashVerificationToken(raw), raw];
}

export function isHashedVerificationSecret(stored) {
  return String(stored || '').startsWith(VERIFICATION_HASH_PREFIX);
}

/**
 * Value to compare a candidate against with a timing-safe equality: the candidate's hash for
 * hashed rows, the raw candidate for legacy rows.
 */
export function comparableVerificationToken(stored, candidate) {
  return isHashedVerificationSecret(stored) ? hashVerificationToken(candidate) : String(candidate || '');
}

export function comparableVerificationCode(stored, username, candidate) {
  return isHashedVerificationSecret(stored) ? hashVerificationCode(username, candidate) : String(candidate || '');
}
