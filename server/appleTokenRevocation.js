/**
 * Sign in with Apple token revocation (App Store Review Guideline 5.1.1(v)).
 *
 * Apps that offer Sign in with Apple must revoke the user's Apple tokens when the account
 * is deleted. Flow:
 *   1. At sign-in the client sends Apple's one-time `authorization.code` along with the
 *      id_token. The server exchanges it at /auth/token for a refresh token and keeps it
 *      AES-256-GCM encrypted (aiCredentialService, AAD bound to the user id) on the
 *      user's `user_identities` apple row.
 *   2. On account deletion the server calls /auth/revoke with that refresh token.
 *
 * Needs APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY (the .p8 key, PEM; literal "\n"
 * sequences are accepted) plus the existing APPLE_CLIENT_ID. Without them both steps are
 * skipped and sign-in / deletion work exactly as before. Neither step can block the user:
 * failures are logged and the sign-in or deletion carries on.
 */
import crypto from 'node:crypto';
import { decryptCredentialSecret, encryptCredentialSecret } from './aiCredentialService.js';

const APPLE_AUDIENCE = 'https://appleid.apple.com';
const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const APPLE_REQUEST_TIMEOUT_MS = 8000;
const CLIENT_SECRET_TTL_SEC = 5 * 60;
const MAX_AUTH_CODE_LENGTH = 512;

export function resolveAppleRevocationConfig(env = process.env) {
  const teamId = String(env.APPLE_TEAM_ID || '').trim();
  const keyId = String(env.APPLE_KEY_ID || '').trim();
  const privateKey = String(env.APPLE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  const clientId = String(env.APPLE_CLIENT_ID || '').trim();
  const configured = Boolean(teamId && keyId && privateKey && clientId);
  return { configured, teamId, keyId, privateKey, clientId };
}

/**
 * Names (never values) of the Apple settings still missing once Apple sign-in is on.
 * Sign-in only needs APPLE_CLIENT_ID, but account deletion must also revoke the Apple
 * token, which needs all four; a half-set config would let review pass sign-in and fail deletion.
 */
export function missingAppleRevocationSettings(env = process.env) {
  if (!String(env.APPLE_CLIENT_ID || '').trim()) return [];
  return ['APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'].filter(
    (name) => !String(env[name] || '').trim()
  );
}

/** ES256 client secret JWT that Apple's token endpoints expect. */
export function buildAppleClientSecret({ teamId, keyId, privateKey, clientId }, nowSec = Math.floor(Date.now() / 1000)) {
  const header = { alg: 'ES256', kid: keyId, typ: 'JWT' };
  const payload = { iss: teamId, iat: nowSec, exp: nowSec + CLIENT_SECRET_TTL_SEC, aud: APPLE_AUDIENCE, sub: clientId };
  const encode = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const signingInput = `${encode(header)}.${encode(payload)}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${signature.toString('base64url')}`;
}

async function postAppleForm(url, form, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APPLE_REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Exchanges the one-time authorization code for a refresh token. Returns null on any failure. */
export async function exchangeAppleAuthorizationCode(code, { env = process.env, fetchImpl = fetch } = {}) {
  const cleanCode = String(code || '').trim();
  const config = resolveAppleRevocationConfig(env);
  if (!config.configured || !cleanCode || cleanCode.length > MAX_AUTH_CODE_LENGTH) return null;
  const res = await postAppleForm(
    APPLE_TOKEN_URL,
    {
      client_id: config.clientId,
      client_secret: buildAppleClientSecret(config),
      code: cleanCode,
      grant_type: 'authorization_code',
    },
    fetchImpl
  );
  if (!res.ok) {
    console.warn('[AppleAuth] authorization code exchange failed with status', res.status);
    return null;
  }
  const body = await res.json().catch(() => null);
  const refreshToken = String(body?.refresh_token || '').trim();
  return refreshToken || null;
}

/** Revokes a refresh token at Apple. Returns true when Apple answered 200. */
export async function revokeAppleRefreshToken(refreshToken, { env = process.env, fetchImpl = fetch } = {}) {
  const token = String(refreshToken || '').trim();
  const config = resolveAppleRevocationConfig(env);
  if (!config.configured || !token) return false;
  const res = await postAppleForm(
    APPLE_REVOKE_URL,
    {
      client_id: config.clientId,
      client_secret: buildAppleClientSecret(config),
      token,
      token_type_hint: 'refresh_token',
    },
    fetchImpl
  );
  if (!res.ok) console.warn('[AppleAuth] token revocation failed with status', res.status);
  return res.ok;
}

function refreshTokenAad(userId) {
  return `apple-refresh-token:${Number(userId)}`;
}

/**
 * Sign-in hook: exchanges the code and stores the encrypted refresh token on the user's
 * apple identity row. Never throws.
 */
export async function storeAppleRefreshTokenFromCode(db, userId, code, options = {}) {
  try {
    const refreshToken = await exchangeAppleAuthorizationCode(code, options);
    if (!refreshToken) return false;
    const encrypted = encryptCredentialSecret(refreshToken, options.env || process.env, refreshTokenAad(userId));
    await db
      .prepare("UPDATE user_identities SET refresh_token_enc = ? WHERE user_id = ? AND provider = 'apple'")
      .run(encrypted, userId);
    return true;
  } catch (err) {
    console.warn('[AppleAuth] could not keep refresh token for revocation:', err?.message || err);
    return false;
  }
}

// Capture only the encrypted value before the identity disappears. A stale
// confirmation or a rolled-back transaction must not revoke an active login.
export async function prepareAppleTokenRevocation(db, userId, options = {}) {
  const env = options.env || process.env;
  if (!resolveAppleRevocationConfig(env).configured) return async () => 'not_configured';
  let row;
  try {
    row = await db.transaction(() => db
      .prepare("SELECT refresh_token_enc FROM user_identities WHERE user_id = ? AND provider = 'apple'")
      .get(userId));
  } catch {
    // Best effort even on older schemas without the encrypted token column.
    return async () => 'failed';
  }
  return async () => {
    try {
      if (!row?.refresh_token_enc) return 'none';
      const token = decryptCredentialSecret(row.refresh_token_enc, env, refreshTokenAad(userId));
      if (!token) return 'none';
      return (await revokeAppleRefreshToken(token, options)) ? 'revoked' : 'failed';
    } catch {
      console.warn('[AppleAuth] token revocation failed');
      return 'failed';
    }
  };
}
