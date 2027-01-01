/**
 * server/mcpRemoteServer.js
 * ---------------------------------------------------------------------------
 * Track D — Ainventory Remote MCP Server (OAuth 2.1 + PKCE S256 + RFC 7591
 * Dynamic Client Registration + RFC 9728 Protected Resource Metadata +
 * Streamable HTTP JSON-RPC 2.0 at `/mcp`).
 *
 * Allows ChatGPT Connectors and Claude Integrations to securely query the
 * authenticated user's real owned wardrobe with scoped, revocable tokens.
 * Tokens are stored ONLY as SHA-256 hashes in `mcp_oauth_tokens`.
 */

import crypto from 'node:crypto';
import {
  evaluateAuthenticityEditState,
  formatAuthenticityEditedLabel,
} from '../src/shared/authenticityEditStatus.js';
import { INACTIVE_CLOSET_STATUSES } from '../src/shared/garmentStatus.js';
import { computeGarmentInventoryGrade } from '../src/shared/inventoryRarityEngine.js';
import {
  LOOK_STYLE_PRESETS,
  generateStyledLookCandidates,
  selectDistinctVariantsFromCandidates,
} from '../src/shared/outfitStylingEngine.js';
import { analyzeShoppingCandidate } from './engine.js';
import {
  MCP_A2UI_RESOURCES,
  buildMcpDuplicateA2uiResource,
  buildMcpOutfitA2uiResource,
  buildMcpSearchA2uiResource,
  buildMcpStatsA2uiResource,
  filterMcpGarmentForScopes,
  getMcpA2uiStaticResource,
  resolveMcpGarmentListWithThumbnails,
} from './mcpA2uiBuilder.js';
import { getCategoryPriceBenchmarks } from './possessionProofService.js';
import { getProgressionSnapshot } from './progressionService.js';
import { resolveEffectiveSubscription } from './billingService.js';
import { isSharedClosetKey, isWishlistClosetKey } from './closetService.js';
import { SITE_DEMO_ROLE_CODE, getUserRbacContext, hasPermission } from './rbac.js';
import { sessionTokenLookupKeys } from './sessionTokenStore.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const MCP_ALLOWED_SCOPES = Object.freeze(['closet:read', 'closet:style']);
const CONSENT_REQUEST_TTL_MS = 10 * 60 * 1000; // 10 minutes
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour short-lived access token
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days rotating refresh token
const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
// RFC 7636 §4.2: S256 challenge = BASE64URL(SHA256(verifier)) without padding -> exactly 43 chars
const PKCE_S256_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_REDIRECT_URIS = 10;
const initializedDbs = new WeakSet();
let ephemeralDevMcpSecret = '';

function isProductionRuntime(env = process.env) {
  return env.NODE_ENV === 'production' || Boolean(env.K_SERVICE) || env.RENDER === 'true';
}

export function resolveMcpSigningSecret(env = process.env) {
  const explicit = String(env.MCP_OAUTH_SIGNING_SECRET || '').trim();
  if (explicit.length >= 16) return explicit;
  const fallbackSeed = String(
    env.OAUTH_STATE_SECRET || env.CBT_BATCH_API_TOKEN || env.GOOGLE_CLIENT_SECRET || ''
  ).trim();
  if (fallbackSeed.length >= 12) {
    return crypto
      .createHash('sha256')
      .update(`ainvtry-mcp-oauth-v1:${fallbackSeed}`)
      .digest('hex');
  }
  if (isProductionRuntime(env)) {
    throw new Error('MCP_OAUTH_SIGNING_SECRET is required in production');
  }
  if (!ephemeralDevMcpSecret) {
    ephemeralDevMcpSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralDevMcpSecret;
}

function legacySha256Hex(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}

function hashMcpSecretToken(raw, env = process.env) {
  const secret = resolveMcpSigningSecret(env);
  return crypto.createHmac('sha256', secret).update(`mcp-v1:${String(raw || '')}`, 'utf8').digest('hex');
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isValidOAuthRedirectUri(rawUri) {
  try {
    const parsed = new URL(String(rawUri || '').trim());
    if (parsed.username || parsed.password || parsed.hash) return false;
    const isLoopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:' && isLoopback) return true;
    return false;
  } catch {
    return false;
  }
}

export function isValidPkceS256Challenge(rawChallenge) {
  return PKCE_S256_CHALLENGE_RE.test(String(rawChallenge || '').trim());
}

/**
 * Resolve the scopes to grant for a client request. Requested scopes MUST be a subset of the
 * scopes the client registered with (no escalation). Unknown scope tokens are ignored; an
 * empty request defaults to the client's full registered scope set.
 */
export function resolveGrantedMcpScopes(requestedScope, clientScope) {
  const clientAllowed = normalizeMcpScopes(clientScope);
  const requested = String(requestedScope || '')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => MCP_ALLOWED_SCOPES.includes(s));
  if (requested.length === 0) {
    return { ok: true, scopes: clientAllowed };
  }
  const escalated = requested.filter((s) => !clientAllowed.includes(s));
  if (escalated.length > 0) {
    return { ok: false, escalated: Array.from(new Set(escalated)) };
  }
  return { ok: true, scopes: Array.from(new Set(requested)) };
}

function invalidScopeError() {
  return {
    ok: false,
    status: 400,
    error: 'invalid_scope',
    error_description: 'Requested scope exceeds the scopes registered for this client.',
  };
}

export function normalizeMcpScopes(rawScope) {
  const parts = String(rawScope || 'closet:read closet:style')
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => MCP_ALLOWED_SCOPES.includes(s));
  return parts.length > 0 ? Array.from(new Set(parts)) : ['closet:read'];
}

export async function ensureMcpOAuthTables(db) {
  if (!db || typeof db.exec !== 'function') return;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL DEFAULT 'External AI Connector',
      redirect_uris_json TEXT NOT NULL,
      grant_types_json TEXT NOT NULL DEFAULT '["authorization_code","refresh_token"]',
      scope TEXT NOT NULL DEFAULT 'closet:read closet:style',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_consent_requests (
      request_id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      client_name TEXT NOT NULL DEFAULT 'External AI Connector',
      redirect_uri TEXT NOT NULL,
      scope TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      redirect_uri TEXT NOT NULL,
      scope TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      code_challenge_method TEXT NOT NULL DEFAULT 'S256',
      status TEXT NOT NULL DEFAULT 'issued',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
      token_id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      refresh_token_hash TEXT DEFAULT NULL,
      refresh_expires_at TEXT DEFAULT NULL,
      token_family_id TEXT DEFAULT NULL,
      rotated_at TEXT DEFAULT NULL,
      client_id TEXT NOT NULL,
      client_name TEXT NOT NULL DEFAULT 'External AI Connector',
      user_id INTEGER NOT NULL,
      scope TEXT NOT NULL,
      issued_from_code_hash TEXT DEFAULT NULL,
      revoked_at TEXT DEFAULT NULL,
      expires_at TEXT NOT NULL,
      last_used_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const tokenAlterStmts = [
    'ALTER TABLE mcp_oauth_tokens ADD COLUMN issued_from_code_hash TEXT DEFAULT NULL',
    'ALTER TABLE mcp_oauth_tokens ADD COLUMN refresh_token_hash TEXT DEFAULT NULL',
    'ALTER TABLE mcp_oauth_tokens ADD COLUMN refresh_expires_at TEXT DEFAULT NULL',
    'ALTER TABLE mcp_oauth_tokens ADD COLUMN token_family_id TEXT DEFAULT NULL',
    'ALTER TABLE mcp_oauth_tokens ADD COLUMN rotated_at TEXT DEFAULT NULL',
  ];
  for (const stmt of tokenAlterStmts) {
    try {
      await db.exec(stmt);
    } catch {
      // Column already exists
    }
  }

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_user
      ON mcp_oauth_tokens (user_id, revoked_at)
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_refresh
      ON mcp_oauth_tokens (refresh_token_hash)
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_family
      ON mcp_oauth_tokens (token_family_id)
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_revoked_families (
      family_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      revoked_at TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT 'revoked'
    )
  `);

  await db.exec(`
    CREATE INDEX IF NOT EXISTS idx_mcp_oauth_revoked_families_user
      ON mcp_oauth_revoked_families (user_id)
  `);

  initializedDbs.add(db);
}

async function ensureLazy(db) {
  if (db && typeof db === 'object' && initializedDbs.has(db)) return;
  await ensureMcpOAuthTables(db);
}

export async function sweepExpiredMcpOAuthRows(db, nowMs = Date.now()) {
  await ensureLazy(db);
  const nowIso = new Date(nowMs).toISOString();
  await db.prepare('DELETE FROM mcp_oauth_consent_requests WHERE expires_at <= ?').run(nowIso);
  await db.prepare('DELETE FROM mcp_oauth_codes WHERE expires_at <= ?').run(nowIso);
}

/**
 * Create a short-lived server-backed consent request bound to authoritative DB client metadata
 * so the frontend consent modal never trusts unsigned URL query parameters.
 */
export async function createMcpConsentRequest(
  db,
  { clientId, redirectUri, codeChallenge, codeChallengeMethod = 'S256', scope = '', state = '', nowMs = Date.now() }
) {
  await ensureLazy(db);
  if (String(codeChallengeMethod || '').toUpperCase() !== 'S256') {
    return { ok: false, status: 400, error: 'invalid_request', error_description: 'OAuth 2.1 requires PKCE S256 code_challenge.' };
  }
  const cleanChallenge = String(codeChallenge || '').trim();
  if (!isValidPkceS256Challenge(cleanChallenge)) {
    return { ok: false, status: 400, error: 'invalid_request', error_description: 'Invalid PKCE code_challenge.' };
  }
  const client = await db
    .prepare('SELECT client_id, client_name, redirect_uris_json, scope FROM mcp_oauth_clients WHERE client_id = ?')
    .get(String(clientId || '').trim());
  if (!client) {
    return { ok: false, status: 400, error: 'invalid_client', error_description: 'Unknown MCP client_id.' };
  }
  let allowedUris = [];
  try {
    allowedUris = JSON.parse(client.redirect_uris_json || '[]');
  } catch {
    allowedUris = [];
  }
  const cleanRedirect = String(redirectUri || '').trim();
  if (!allowedUris.includes(cleanRedirect) || !isValidOAuthRedirectUri(cleanRedirect)) {
    return { ok: false, status: 400, error: 'invalid_redirect_uri', error_description: 'Unregistered redirect_uri.' };
  }

  const grant = resolveGrantedMcpScopes(scope, client.scope);
  if (!grant.ok) return invalidScopeError();
  const requestId = `mcp_req_${crypto.randomBytes(20).toString('base64url')}`;
  const normalizedScope = grant.scopes.join(' ');
  const expiresAt = new Date(nowMs + CONSENT_REQUEST_TTL_MS).toISOString();
  const cleanState = String(state || '').trim().slice(0, 256);

  await db
    .prepare(
      `INSERT INTO mcp_oauth_consent_requests (
        request_id, client_id, client_name, redirect_uri, scope, code_challenge, state, status, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .run(
      requestId,
      client.client_id,
      String(client.client_name || 'External AI Connector'),
      cleanRedirect,
      normalizedScope,
      cleanChallenge,
      cleanState,
      expiresAt
    );

  return {
    ok: true,
    requestId,
    clientId: client.client_id,
    clientName: String(client.client_name || 'External AI Connector'),
    redirectUri: cleanRedirect,
    scope: normalizedScope,
    state: cleanState,
    expiresAt,
  };
}

export async function getMcpConsentRequest(db, requestId, nowMs = Date.now()) {
  await ensureLazy(db);
  const cleanId = String(requestId || '').trim();
  if (!cleanId) return null;
  const row = await db
    .prepare('SELECT * FROM mcp_oauth_consent_requests WHERE request_id = ?')
    .get(cleanId);
  if (!row || row.status !== 'pending' || Date.parse(row.expires_at) < nowMs) {
    return null;
  }
  return {
    requestId: row.request_id,
    clientId: row.client_id,
    clientName: row.client_name,
    redirectUri: row.redirect_uri,
    scope: row.scope,
    state: row.state || '',
    expiresAt: row.expires_at,
  };
}

export async function consumeMcpConsentRequest(db, requestId, nowMs = Date.now()) {
  await ensureLazy(db);
  const cleanId = String(requestId || '').trim();
  if (!cleanId) return null;
  const row = await db
    .prepare('SELECT * FROM mcp_oauth_consent_requests WHERE request_id = ?')
    .get(cleanId);
  if (!row || row.status !== 'pending' || Date.parse(row.expires_at) < nowMs) {
    return null;
  }
  const nowIso = new Date(nowMs).toISOString();
  const res = await db
    .prepare(
      "UPDATE mcp_oauth_consent_requests SET status = 'consumed' WHERE request_id = ? AND status = 'pending' AND expires_at >= ?"
    )
    .run(cleanId, nowIso);
  if (Number(res?.changes ?? 0) === 0) return null;
  return row;
}

/**
 * RFC 7591 Dynamic Client Registration for ChatGPT / Claude Remote MCP.
 */
export async function registerMcpOAuthClient(db, { clientName, redirectUris, scope }) {
  await ensureLazy(db);
  const rawUris = Array.isArray(redirectUris) ? redirectUris : [];
  const uris = Array.from(
    new Set(rawUris.filter((u) => typeof u === 'string').map((u) => u.trim()))
  );
  const allValid = uris.length === rawUris.length && uris.every(isValidOAuthRedirectUri);
  if (!allValid || uris.length === 0 || uris.length > MAX_REDIRECT_URIS) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_redirect_uri',
      error_description: 'At least one valid HTTPS or localhost redirect_uri is required.',
    };
  }
  const cleanName = String(clientName || 'External AI Connector').trim().slice(0, 80);
  const scopes = normalizeMcpScopes(scope).join(' ');
  const clientId = `mcp_cli_${crypto.randomBytes(16).toString('hex')}`;

  await db
    .prepare(
      `INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris_json, grant_types_json, scope)
       VALUES (?, ?, ?, '["authorization_code","refresh_token"]', ?)`
    )
    .run(clientId, cleanName, JSON.stringify(uris), scopes);

  return {
    ok: true,
    client_id: clientId,
    client_name: cleanName,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: scopes,
  };
}

function resolveTokenFamilyKey(row) {
  const raw = String(row?.token_family_id || '').trim();
  return raw || String(row?.token_id || '').trim();
}

async function markFamilyRevoked(conn, familyId, userId, nowIso, reason = 'revoked') {
  const cleanFamily = String(familyId || '').trim();
  const uid = Number(userId);
  if (!cleanFamily || !Number.isInteger(uid) || uid <= 0) return;
  await conn
    .prepare(
      `INSERT OR IGNORE INTO mcp_oauth_revoked_families (family_id, user_id, revoked_at, reason)
       VALUES (?, ?, ?, ?)`
    )
    .run(cleanFamily, uid, nowIso, String(reason || 'revoked').slice(0, 40));
}

async function isFamilyRevoked(conn, familyId) {
  const cleanFamily = String(familyId || '').trim();
  if (!cleanFamily) return false;
  const found = await conn
    .prepare('SELECT family_id FROM mcp_oauth_revoked_families WHERE family_id = ?')
    .get(cleanFamily);
  return Boolean(found);
}

async function revokeFamiliesForCodeHash(conn, codeHash, userId, nowIso, reason) {
  const rows = await conn
    .prepare('SELECT DISTINCT token_id, token_family_id, user_id FROM mcp_oauth_tokens WHERE issued_from_code_hash = ?')
    .all(codeHash);
  for (const r of rows || []) {
    await markFamilyRevoked(conn, resolveTokenFamilyKey(r), r.user_id ?? userId, nowIso, reason);
  }
  await conn
    .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE issued_from_code_hash = ? AND revoked_at IS NULL')
    .run(nowIso, codeHash);
}

async function isAnyFamilyRevokedForCodeHash(conn, codeHash) {
  const found = await conn
    .prepare(
      `SELECT 1 AS hit
       FROM mcp_oauth_tokens t
       JOIN mcp_oauth_revoked_families rf
         ON rf.family_id = COALESCE(NULLIF(t.token_family_id, ''), t.token_id)
       WHERE t.issued_from_code_hash = ?
       LIMIT 1`
    )
    .get(codeHash);
  return Boolean(found);
}

async function isDefaultClosetAccessibleForMcp(conn, userRow, roleCode) {
  const uid = Number(userRow?.id);
  const closetKey = typeof userRow?.default_closet === 'string'
    ? userRow.default_closet.trim()
    : '';
  if (!Number.isInteger(uid) || uid <= 0 || !closetKey || closetKey === 'sample') {
    return false;
  }
  if (isWishlistClosetKey(closetKey)) {
    return false;
  }

  const row = await conn
    .prepare(
      `SELECT c.id, c.closet_type, cm.user_id AS member_user_id
       FROM closets c
       LEFT JOIN closet_members cm ON cm.closet_id = c.id AND cm.user_id = ?
       WHERE c.closet_key = ?`
    )
    .get(uid, closetKey);

  if (row) {
    if (row.closet_type === 'wishlist') return false;
    return row.member_user_id !== null && Number(row.member_user_id) === uid;
  }

  if (isSharedClosetKey(closetKey)) {
    return false;
  }

  // Once a member has closets set up, their default_closet must exist and belong to them.
  const hasAnySetupCloset = await conn
    .prepare(
      `SELECT 1 AS hit
       FROM closets c
       LEFT JOIN closet_members cm ON cm.closet_id = c.id AND cm.user_id = ?
       WHERE c.closet_type IN ('personal', 'shared')
         AND (cm.user_id = ? OR c.created_by_user_id = ?)
       LIMIT 1`
    )
    .get(uid, uid, uid);
  if (hasAnySetupCloset) {
    return false;
  }

  if (roleCode === 'admin' && (closetKey === 'husband' || closetKey === 'wife')) {
    return true;
  }
  const otherOwner = await conn
    .prepare('SELECT id FROM users WHERE default_closet = ? AND id != ? LIMIT 1')
    .get(closetKey, uid);
  return !otherOwner;
}

async function checkMcpUserAccess(conn, userRow) {
  const uid = Number(userRow?.id);
  if (!conn || !userRow || !Number.isInteger(uid) || uid <= 0) {
    return { ok: false, reason: 'User account unavailable.' };
  }
  const rbac = await getUserRbacContext(conn, userRow);
  if (rbac.roleCode === SITE_DEMO_ROLE_CODE) {
    return { ok: false, reason: 'Demo accounts cannot use MCP connections.' };
  }
  if (!hasPermission(rbac.permissions, 'closet:read_own')) {
    return { ok: false, reason: 'Closet read permission is disabled for this account.' };
  }
  const closetOk = await isDefaultClosetAccessibleForMcp(conn, userRow, rbac.roleCode);
  if (!closetOk) {
    return { ok: false, reason: 'Default closet is no longer available to this account.' };
  }
  return { ok: true, rbac };
}

/**
 * Issue single-use OAuth 2.1 PKCE S256 authorization code after authenticated user approval.
 * A route must always pass `sessionToken` ('' when there is none, which is refused).
 * @param {any} db
 * @param {{ clientId?: string, userId: number | string, redirectUri?: string, codeChallenge?: string,
 *   codeChallengeMethod?: string, scope?: string, sessionToken?: string, consentRequestId?: string, nowMs?: number }} params
 */
export async function issueMcpAuthorizationCode(
  db,
  {
    clientId,
    userId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod = 'S256',
    scope,
    sessionToken,
    consentRequestId,
    nowMs = Date.now(),
  }
) {
  await ensureLazy(db);
  const uid = Number(userId);
  if (!Number.isInteger(uid) || uid <= 0) {
    return { ok: false, status: 401, error: '로그인이 필요합니다.' };
  }
  const cleanConsentId = String(consentRequestId || '').trim();
  if (!cleanConsentId) {
    if (String(codeChallengeMethod || '').toUpperCase() !== 'S256') {
      return {
        ok: false,
        status: 400,
        error: 'invalid_request',
        error_description: 'OAuth 2.1 requires PKCE S256 code_challenge_method.',
      };
    }
    if (!isValidPkceS256Challenge(String(codeChallenge || '').trim())) {
      return { ok: false, status: 400, error: 'invalid_request', error_description: 'Invalid PKCE code_challenge.' };
    }
  }

  const runIssue = async (tx) => {
    const conn = tx || db;
    const isPostgres = conn.dialect === 'postgres';
    const userRow = await conn
      .prepare(`SELECT id, role, default_closet FROM users WHERE id = ?${isPostgres ? ' FOR SHARE' : ''}`)
      .get(uid);
    // Re-check the approving session under the user row lock so a password change or logout
    // between auth middleware and this transaction cannot mint a new authorization code.
    if (sessionToken !== undefined) {
      const rawSessionToken = typeof sessionToken === 'string' ? sessionToken.trim() : '';
      if (!rawSessionToken) {
        return { ok: false, status: 401, error: '로그인이 필요합니다.' };
      }
      const sessionRow = await conn
        .prepare(
          `SELECT user_id, expires_at FROM sessions WHERE token IN (?, ?)${isPostgres ? ' FOR SHARE' : ''}`
        )
        .get(...sessionTokenLookupKeys(rawSessionToken));
      const sessionExpMs = sessionRow ? Date.parse(sessionRow.expires_at) : NaN;
      if (
        !sessionRow ||
        Number(sessionRow.user_id) !== uid ||
        !Number.isFinite(sessionExpMs) ||
        sessionExpMs < nowMs
      ) {
        return { ok: false, status: 401, error: '로그인이 필요합니다.' };
      }
    }
    const access = await checkMcpUserAccess(conn, userRow);
    if (!access.ok) {
      return { ok: false, status: 403, error: 'access_denied', error_description: access.reason };
    }

    const nowIso = new Date(nowMs).toISOString();
    let targetClientId = clientId;
    let targetRedirectUri = redirectUri;
    let targetChallenge = String(codeChallenge || '').trim();
    let targetScope = scope;

    if (cleanConsentId) {
      const consentRow = await conn
        .prepare(
          `SELECT * FROM mcp_oauth_consent_requests WHERE request_id = ?${isPostgres ? ' FOR UPDATE' : ''}`
        )
        .get(cleanConsentId);
      if (
        !consentRow ||
        consentRow.status !== 'pending' ||
        Date.parse(consentRow.expires_at) < nowMs
      ) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_request',
          error_description: 'Consent request is invalid, already used, or expired.',
        };
      }
      targetClientId = consentRow.client_id;
      targetRedirectUri = consentRow.redirect_uri;
      targetChallenge = String(consentRow.code_challenge || '').trim();
      targetScope = consentRow.scope;
      if (!isValidPkceS256Challenge(targetChallenge)) {
        return { ok: false, status: 400, error: 'invalid_request', error_description: 'Invalid PKCE code_challenge.' };
      }
    }

    const client = await conn
      .prepare('SELECT * FROM mcp_oauth_clients WHERE client_id = ?')
      .get(String(targetClientId || '').trim());
    if (!client) {
      return { ok: false, status: 400, error: 'invalid_client', error_description: 'Unknown MCP client_id.' };
    }

    let allowedUris = [];
    try {
      allowedUris = JSON.parse(client.redirect_uris_json || '[]');
    } catch {
      allowedUris = [];
    }
    const cleanRedirect = String(targetRedirectUri || '').trim();
    if (!allowedUris.includes(cleanRedirect) || !isValidOAuthRedirectUri(cleanRedirect)) {
      return { ok: false, status: 400, error: 'invalid_redirect_uri', error_description: 'Unregistered redirect_uri.' };
    }

    const grant = resolveGrantedMcpScopes(targetScope, client.scope);
    if (!grant.ok) return invalidScopeError();

    if (cleanConsentId) {
      const consentConsumed = await conn
        .prepare(
          "UPDATE mcp_oauth_consent_requests SET status = 'consumed' WHERE request_id = ? AND status = 'pending' AND expires_at >= ?"
        )
        .run(cleanConsentId, nowIso);
      if (Number(consentConsumed?.changes ?? 0) === 0) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_request',
          error_description: 'Consent request is invalid, already used, or expired.',
        };
      }
    }

    const rawCode = `mcp_code_${crypto.randomBytes(24).toString('base64url')}`;
    const codeHash = hashMcpSecretToken(rawCode);
    const normalizedScope = grant.scopes.join(' ');
    const expiresAt = new Date(nowMs + AUTH_CODE_TTL_MS).toISOString();

    await conn
      .prepare(
        `INSERT INTO mcp_oauth_codes (
          code_hash, client_id, user_id, redirect_uri, scope, code_challenge, code_challenge_method, status, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'S256', 'issued', ?)`
      )
      .run(codeHash, client.client_id, uid, cleanRedirect, normalizedScope, targetChallenge, expiresAt);

    return {
      ok: true,
      code: rawCode,
      redirectUri: cleanRedirect,
      scope: normalizedScope,
      expiresAt,
    };
  };

  return typeof db.transaction === 'function' ? db.transaction(runIssue) : runIssue(db);
}

/**
 * Exchange OAuth 2.1 authorization code + PKCE `code_verifier` for a short-lived
 * Bearer MCP access token (1h) + rotating refresh token (30d).
 * Per OAuth 2.1 §4.1.3, replaying a consumed code revokes all tokens minted from that code,
 * and failed PKCE/client/redirect checks immediately invalidate the code.
 */
export async function exchangeMcpAuthorizationCode(
  db,
  { clientId, code, redirectUri, codeVerifier, env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const cleanCode = String(code || '').trim();
  const cleanVerifier = String(codeVerifier || '').trim();
  const cleanClientId = String(clientId || '').trim();
  const cleanRedirect = String(redirectUri || '').trim();

  if (!cleanCode || !cleanVerifier || !cleanClientId || !cleanRedirect) {
    return { ok: false, status: 400, error: 'invalid_request', error_description: 'Missing required token parameters.' };
  }
  if (!PKCE_VERIFIER_RE.test(cleanVerifier)) {
    return { ok: false, status: 400, error: 'invalid_request', error_description: 'Invalid PKCE code_verifier format.' };
  }

  const keyedCodeHash = hashMcpSecretToken(cleanCode, env);
  const legacyCodeHash = legacySha256Hex(cleanCode);
  const nowIso = new Date(nowMs).toISOString();
  let initialRow = await db.prepare('SELECT * FROM mcp_oauth_codes WHERE code_hash = ?').get(keyedCodeHash);
  let codeHash = keyedCodeHash;
  if (!initialRow && legacyCodeHash !== keyedCodeHash) {
    initialRow = await db.prepare('SELECT * FROM mcp_oauth_codes WHERE code_hash = ?').get(legacyCodeHash);
    if (initialRow) codeHash = legacyCodeHash;
  }
  if (!initialRow) {
    return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Invalid authorization code.' };
  }

  const runExchange = async (tx) => {
    const conn = tx || db;
    const isPostgres = conn.dialect === 'postgres';
    // Lock user before OAuth rows so concurrent disconnect/password-change/erasure cannot leave a surviving token.
    const user = await conn
      .prepare(`SELECT id, role, default_closet FROM users WHERE id = ?${isPostgres ? ' FOR SHARE' : ''}`)
      .get(Number(initialRow.user_id));
    const row = await conn
      .prepare(`SELECT * FROM mcp_oauth_codes WHERE code_hash = ?${isPostgres ? ' FOR UPDATE' : ''}`)
      .get(codeHash);
    if (!row) {
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Invalid authorization code.' };
    }
    if (!user) {
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'User account unavailable.' };
    }
    if (row.status === 'consumed') {
      // OAuth 2.1 §4.1.3: replay detected -> mark and revoke all token families previously minted from this code
      await revokeFamiliesForCodeHash(conn, codeHash, row.user_id, nowIso, 'code_replay');
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Authorization code already consumed.' };
    }
    if (row.status !== 'issued') {
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Authorization code is no longer valid.' };
    }
    if (Date.parse(row.expires_at) < nowMs) {
      await conn
        .prepare("UPDATE mcp_oauth_codes SET status = 'expired' WHERE code_hash = ? AND status = 'issued'")
        .run(codeHash);
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Authorization code expired.' };
    }
    if (row.client_id !== cleanClientId || row.redirect_uri !== cleanRedirect) {
      await conn
        .prepare("UPDATE mcp_oauth_codes SET status = 'failed' WHERE code_hash = ? AND status = 'issued'")
        .run(codeHash);
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Invalid authorization code.' };
    }

    const computedChallenge = crypto.createHash('sha256').update(cleanVerifier, 'utf8').digest('base64url');
    if (!timingSafeEquals(computedChallenge, row.code_challenge)) {
      await conn
        .prepare("UPDATE mcp_oauth_codes SET status = 'failed' WHERE code_hash = ? AND status = 'issued'")
        .run(codeHash);
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'PKCE code_verifier mismatch.' };
    }

    const access = await checkMcpUserAccess(conn, user);
    if (!access.ok) {
      return { ok: false, status: 400, error: 'invalid_grant', error_description: access.reason };
    }

    if (await isAnyFamilyRevokedForCodeHash(conn, codeHash)) {
      await conn
        .prepare("UPDATE mcp_oauth_codes SET status = 'revoked' WHERE code_hash = ? AND status = 'issued'")
        .run(codeHash);
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Authorization code is no longer valid.' };
    }

    const consumeRes = await conn
      .prepare(
        "UPDATE mcp_oauth_codes SET status = 'consumed' WHERE code_hash = ? AND client_id = ? AND redirect_uri = ? AND status = 'issued' AND expires_at >= ?"
      )
      .run(codeHash, cleanClientId, cleanRedirect, nowIso);
    if (Number(consumeRes?.changes ?? 0) === 0) {
      await revokeFamiliesForCodeHash(conn, codeHash, row.user_id, nowIso, 'code_replay');
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Authorization code already consumed.' };
    }

    const client = await conn
      .prepare('SELECT client_name FROM mcp_oauth_clients WHERE client_id = ?')
      .get(cleanClientId);

    const rawAccessToken = `ainv_mcp_${crypto.randomBytes(32).toString('base64url')}`;
    const rawRefreshToken = `ainv_mcpr_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = hashMcpSecretToken(rawAccessToken, env);
    const refreshTokenHash = hashMcpSecretToken(rawRefreshToken, env);
    const tokenId = crypto.randomUUID();
    const tokenFamilyId = `fam_${crypto.randomBytes(12).toString('hex')}`;
    const expiresAt = new Date(nowMs + ACCESS_TOKEN_TTL_MS).toISOString();
    const refreshExpiresAt = new Date(nowMs + REFRESH_TOKEN_TTL_MS).toISOString();

    await conn
      .prepare(
        `INSERT INTO mcp_oauth_tokens (
          token_id, token_hash, refresh_token_hash, refresh_expires_at, token_family_id,
          client_id, client_name, user_id, scope, issued_from_code_hash, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        tokenId,
        tokenHash,
        refreshTokenHash,
        refreshExpiresAt,
        tokenFamilyId,
        cleanClientId,
        client?.client_name || 'External AI Connector',
        Number(row.user_id),
        row.scope,
        codeHash,
        expiresAt
      );

    return {
      ok: true,
      access_token: rawAccessToken,
      refresh_token: rawRefreshToken,
      token_type: 'Bearer',
      expires_in: Math.round(ACCESS_TOKEN_TTL_MS / 1000),
      scope: row.scope,
      token_id: tokenId,
    };
  };

  return typeof db.transaction === 'function' ? db.transaction(runExchange) : runExchange(db);
}

/**
 * OAuth 2.1 §4.3.1 Refresh Token Rotation with Reuse Detection.
 * Rotates the refresh token into a fresh (access, refresh) pair in the same family.
 * If an already-rotated or revoked refresh token is presented again, the entire
 * `token_family_id` is immediately revoked to contain theft.
 */
export async function exchangeMcpRefreshToken(
  db,
  { clientId, refreshToken, env = process.env, nowMs = Date.now() }
) {
  await ensureLazy(db);
  const cleanClientId = String(clientId || '').trim();
  const cleanRefresh = String(refreshToken || '').trim();
  if (!cleanClientId || !cleanRefresh || cleanRefresh.length < 20) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_request',
      error_description: 'Missing required client_id or refresh_token.',
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  const keyedRefreshHash = hashMcpSecretToken(cleanRefresh, env);
  const initialRow = await db
    .prepare('SELECT * FROM mcp_oauth_tokens WHERE refresh_token_hash = ?')
    .get(keyedRefreshHash);

  if (!initialRow || !timingSafeEquals(initialRow.refresh_token_hash, keyedRefreshHash)) {
    return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Invalid refresh token.' };
  }
  if (initialRow.client_id !== cleanClientId) {
    return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Client mismatch.' };
  }

  const runRotation = async (tx) => {
    const conn = tx || db;
    const isPostgres = conn.dialect === 'postgres';
    // Lock user before token row so concurrent disconnect/password-change/erasure cannot leave a rotated token alive.
    const user = await conn
      .prepare(`SELECT id, role, default_closet FROM users WHERE id = ?${isPostgres ? ' FOR SHARE' : ''}`)
      .get(Number(initialRow.user_id));
    const row = await conn
      .prepare(`SELECT * FROM mcp_oauth_tokens WHERE token_id = ?${isPostgres ? ' FOR UPDATE' : ''}`)
      .get(initialRow.token_id);

    if (!row || !timingSafeEquals(row.refresh_token_hash, keyedRefreshHash)) {
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Invalid refresh token.' };
    }
    if (row.client_id !== cleanClientId) {
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Client mismatch.' };
    }
    if (!user) {
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'User account unavailable.' };
    }

    const familyId = resolveTokenFamilyKey(row);
    const familyRevoked = await isFamilyRevoked(conn, familyId);

    // Reuse detection or lasting family withdrawal mark -> revoke entire family and refuse rotation
    if (familyRevoked || row.rotated_at || row.revoked_at) {
      await markFamilyRevoked(conn, familyId, row.user_id, nowIso, familyRevoked ? 'revoked' : 'refresh_reuse');
      if (row.token_family_id) {
        await conn
          .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE token_family_id = ? AND revoked_at IS NULL')
          .run(nowIso, row.token_family_id);
      } else {
        await conn
          .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE token_id = ? AND revoked_at IS NULL')
          .run(nowIso, row.token_id);
      }
      return {
        ok: false,
        status: 400,
        error: 'invalid_grant',
        error_description: 'Refresh token has already been used or revoked.',
      };
    }

    const refreshExpMs = Date.parse(row.refresh_expires_at || '');
    if (!Number.isFinite(refreshExpMs) || refreshExpMs < nowMs) {
      await conn
        .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE token_id = ? AND revoked_at IS NULL')
        .run(nowIso, row.token_id);
      return { ok: false, status: 400, error: 'invalid_grant', error_description: 'Refresh token expired.' };
    }

    const access = await checkMcpUserAccess(conn, user);
    if (!access.ok) {
      return { ok: false, status: 400, error: 'invalid_grant', error_description: access.reason };
    }

    if (await isFamilyRevoked(conn, familyId)) {
      return {
        ok: false,
        status: 400,
        error: 'invalid_grant',
        error_description: 'Refresh token has already been used or revoked.',
      };
    }

    // Atomic rotation guard against concurrent refresh race
    const rotateRes = await conn
      .prepare(
        'UPDATE mcp_oauth_tokens SET rotated_at = ?, revoked_at = ? WHERE token_id = ? AND rotated_at IS NULL AND revoked_at IS NULL'
      )
      .run(nowIso, nowIso, row.token_id);
    if (Number(rotateRes?.changes ?? 0) === 0) {
      await markFamilyRevoked(conn, familyId, row.user_id, nowIso, 'refresh_reuse');
      if (row.token_family_id) {
        await conn
          .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE token_family_id = ? AND revoked_at IS NULL')
          .run(nowIso, row.token_family_id);
      }
      return {
        ok: false,
        status: 400,
        error: 'invalid_grant',
        error_description: 'Refresh token replay detected.',
      };
    }

    const rawAccessToken = `ainv_mcp_${crypto.randomBytes(32).toString('base64url')}`;
    const rawNextRefresh = `ainv_mcpr_${crypto.randomBytes(32).toString('base64url')}`;
    const nextTokenHash = hashMcpSecretToken(rawAccessToken, env);
    const nextRefreshHash = hashMcpSecretToken(rawNextRefresh, env);
    const nextTokenId = crypto.randomUUID();
    const nextAccessExpiresAt = new Date(nowMs + ACCESS_TOKEN_TTL_MS).toISOString();
    const nextRefreshExpiresAt = new Date(nowMs + REFRESH_TOKEN_TTL_MS).toISOString();

    await conn
      .prepare(
        `INSERT INTO mcp_oauth_tokens (
          token_id, token_hash, refresh_token_hash, refresh_expires_at, token_family_id,
          client_id, client_name, user_id, scope, issued_from_code_hash, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        nextTokenId,
        nextTokenHash,
        nextRefreshHash,
        nextRefreshExpiresAt,
        familyId,
        row.client_id,
        row.client_name,
        Number(row.user_id),
        row.scope,
        row.issued_from_code_hash || null,
        nextAccessExpiresAt
      );

    return {
      ok: true,
      access_token: rawAccessToken,
      refresh_token: rawNextRefresh,
      token_type: 'Bearer',
      expires_in: Math.round(ACCESS_TOKEN_TTL_MS / 1000),
      scope: row.scope,
      token_id: nextTokenId,
    };
  };

  return typeof db.transaction === 'function' ? db.transaction(runRotation) : runRotation(db);
}

export async function authenticateMcpBearerToken(
  db,
  rawAuthHeader,
  nowMs = Date.now(),
  env = process.env
) {
  await ensureLazy(db);
  const header = String(rawAuthHeader || '').trim();
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token || token.length < 20) return null;

  const keyedHash = hashMcpSecretToken(token, env);
  const legacyHash = legacySha256Hex(token);
  const selectActiveSql = `
    SELECT t.*
    FROM mcp_oauth_tokens t
    WHERE t.token_hash = ? AND t.revoked_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM mcp_oauth_revoked_families rf
        WHERE rf.family_id = COALESCE(NULLIF(t.token_family_id, ''), t.token_id)
      )
  `;
  let row = await db.prepare(selectActiveSql).get(keyedHash);
  let expectedHash = keyedHash;
  if (!row && legacyHash !== keyedHash) {
    row = await db.prepare(selectActiveSql).get(legacyHash);
    expectedHash = legacyHash;
  }
  if (!row || !timingSafeEquals(row.token_hash, expectedHash)) return null;
  const expiresAtMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs < nowMs) return null;

  const user = await db
    .prepare(
      'SELECT id, username, display_name, role, default_closet, subscription_tier, subscription_source, subscription_expires_at FROM users WHERE id = ?'
    )
    .get(Number(row.user_id));
  const access = await checkMcpUserAccess(db, user);
  if (!access.ok) return null;
  const effectiveSub = await resolveEffectiveSubscription(
    db,
    { ...user, role: access.rbac.roleCode },
    { nowMs }
  );

  await db
    .prepare('UPDATE mcp_oauth_tokens SET last_used_at = ? WHERE token_id = ? AND revoked_at IS NULL')
    .run(new Date(nowMs).toISOString(), row.token_id);

  return {
    tokenId: row.token_id,
    clientId: row.client_id,
    clientName: row.client_name,
    scopes: String(row.scope || '')
      .split(/\s+/)
      .filter((s) => MCP_ALLOWED_SCOPES.includes(s)),
    user: {
      ...user,
      role: access.rbac.roleCode,
      permissions: access.rbac.permissions,
      subscription_tier: effectiveSub.tier,
      subscriptionTier: effectiveSub.tier,
      isPremium: effectiveSub.isPremium,
    },
  };
}

export async function listUserMcpTokens(db, userId) {
  await ensureLazy(db);
  const rows = await db
    .prepare(
      `SELECT t.token_id, t.client_id, t.client_name, t.scope, t.expires_at, t.refresh_expires_at, t.last_used_at, t.created_at
       FROM mcp_oauth_tokens t
       WHERE t.user_id = ? AND t.revoked_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM mcp_oauth_revoked_families rf
           WHERE rf.family_id = COALESCE(NULLIF(t.token_family_id, ''), t.token_id)
         )
       ORDER BY t.created_at DESC`
    )
    .all(Number(userId));
  return (rows || []).map((r) => ({
    tokenId: r.token_id,
    clientId: r.client_id,
    clientName: r.client_name,
    scopes: String(r.scope || '').split(/\s+/).filter(Boolean),
    expiresAt: r.refresh_expires_at || r.expires_at,
    lastUsedAt: r.last_used_at,
    createdAt: r.created_at,
  }));
}

export async function revokeUserMcpToken(db, { userId, tokenId }) {
  await ensureLazy(db);
  const cleanId = String(tokenId || '').trim();
  const uid = Number(userId);
  if (!cleanId || !Number.isInteger(uid) || uid <= 0) return { ok: false };
  const nowIso = new Date().toISOString();

  const runRevoke = async (tx) => {
    const conn = tx || db;
    const isPostgres = conn.dialect === 'postgres';
    // Lock user before token rows so disconnect serializes against exchange, refresh, password change, and erasure.
    await conn
      .prepare(`SELECT id FROM users WHERE id = ?${isPostgres ? ' FOR UPDATE' : ''}`)
      .get(uid);
    const target = await conn
      .prepare(
        `SELECT token_id, token_family_id FROM mcp_oauth_tokens WHERE token_id = ? AND user_id = ?${isPostgres ? ' FOR UPDATE' : ''}`
      )
      .get(cleanId, uid);
    if (!target) return { ok: false };
    const familyKey = resolveTokenFamilyKey(target);
    const alreadyMarked = await isFamilyRevoked(conn, familyKey);
    await markFamilyRevoked(conn, familyKey, uid, nowIso, 'disconnect');
    const res = target.token_family_id
      ? await conn
          .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE token_family_id = ? AND user_id = ? AND revoked_at IS NULL')
          .run(nowIso, target.token_family_id, uid)
      : await conn
          .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE token_id = ? AND user_id = ? AND revoked_at IS NULL')
          .run(nowIso, cleanId, uid);
    return { ok: Number(res?.changes ?? 0) > 0 || !alreadyMarked };
  };

  return typeof db.transaction === 'function' ? db.transaction(runRevoke) : runRevoke(db);
}

export async function revokeMcpTokenByRawValue(db, rawToken, env = process.env) {
  await ensureLazy(db);
  const token = String(rawToken || '').trim();
  if (!token) return { ok: true };
  const nowIso = new Date().toISOString();
  const keyedHash = hashMcpSecretToken(token, env);
  const legacyHash = legacySha256Hex(token);

  const initialMatch = await db
    .prepare(
      `SELECT token_id, token_family_id, user_id
       FROM mcp_oauth_tokens
       WHERE token_hash IN (?, ?) OR refresh_token_hash = ?
       LIMIT 1`
    )
    .get(keyedHash, legacyHash, keyedHash);
  if (!initialMatch) return { ok: true };

  const runRevoke = async (tx) => {
    const conn = tx || db;
    const isPostgres = conn.dialect === 'postgres';
    await conn
      .prepare(`SELECT id FROM users WHERE id = ?${isPostgres ? ' FOR UPDATE' : ''}`)
      .get(Number(initialMatch.user_id));
    const matched = await conn
      .prepare(
        `SELECT token_id, token_family_id, user_id
         FROM mcp_oauth_tokens
         WHERE token_id = ?${isPostgres ? ' FOR UPDATE' : ''}`
      )
      .get(initialMatch.token_id);
    if (!matched) return { ok: true };
    const familyKey = resolveTokenFamilyKey(matched);
    await markFamilyRevoked(conn, familyKey, matched.user_id, nowIso, 'oauth_revoke');
    if (matched.token_family_id) {
      await conn
        .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE token_family_id = ? AND revoked_at IS NULL')
        .run(nowIso, matched.token_family_id);
    } else {
      await conn
        .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE token_id = ? AND revoked_at IS NULL')
        .run(nowIso, matched.token_id);
    }
    return { ok: true };
  };

  return typeof db.transaction === 'function' ? db.transaction(runRevoke) : runRevoke(db);
}

function isMissingMcpTableError(err) {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return code === '42P01' || /no such table/i.test(msg);
}

async function runOptionalMcpTxOp(conn, fn) {
  try {
    return typeof conn.transaction === 'function' ? await conn.transaction(fn) : await fn(conn);
  } catch (err) {
    if (isMissingMcpTableError(err)) return null;
    throw err;
  }
}

/**
 * Revokes every active MCP OAuth access/refresh token and waiting authorization code
 * owned by `userId` inside the caller's transaction.
 * Locks the user row first to serialize against concurrent token exchange or refresh.
 */
export async function revokeAllMcpOAuthForUser(conn, userId, nowMs = Date.now()) {
  const uid = Number(userId);
  if (!conn || !Number.isInteger(uid) || uid <= 0) {
    return {
      revokedAppCount: 0,
      revokedTokenCount: 0,
      revokedCodeCount: 0,
      hadConnectedApps: false,
    };
  }
  const nowIso = new Date(nowMs).toISOString();
  const isPostgres = conn.dialect === 'postgres';
  await conn
    .prepare(`SELECT id FROM users WHERE id = ?${isPostgres ? ' FOR UPDATE' : ''}`)
    .get(uid);

  const tokenStats = await runOptionalMcpTxOp(conn, async (tx) => {
    const c = tx || conn;
    const families = await c
      .prepare(
        'SELECT DISTINCT COALESCE(NULLIF(token_family_id, \'\'), token_id) AS family_id FROM mcp_oauth_tokens WHERE user_id = ?'
      )
      .all(uid);
    const countRow = await c
      .prepare(
        `SELECT COUNT(DISTINCT COALESCE(NULLIF(token_family_id, ''), token_id)) AS cnt
         FROM mcp_oauth_tokens
         WHERE user_id = ? AND revoked_at IS NULL
           AND ((refresh_expires_at IS NOT NULL AND refresh_expires_at >= ?) OR expires_at >= ?)`
      )
      .get(uid, nowIso, nowIso);
    await runOptionalMcpTxOp(c, async (ftx) => {
      const fc = ftx || c;
      for (const f of families || []) {
        await markFamilyRevoked(fc, f.family_id, uid, nowIso, 'user_revoked');
      }
    });
    const updRes = await c
      .prepare('UPDATE mcp_oauth_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(nowIso, uid);
    return {
      revokedAppCount: Number(countRow?.cnt || 0),
      revokedTokenCount: Number(updRes?.changes || 0),
    };
  });

  const codeStats = await runOptionalMcpTxOp(conn, async (tx) => {
    const c = tx || conn;
    const updRes = await c
      .prepare("UPDATE mcp_oauth_codes SET status = 'revoked' WHERE user_id = ? AND status = 'issued'")
      .run(uid);
    return Number(updRes?.changes || 0);
  });

  const revokedAppCount = tokenStats?.revokedAppCount ?? 0;
  return {
    revokedAppCount,
    revokedTokenCount: tokenStats?.revokedTokenCount ?? 0,
    revokedCodeCount: codeStats ?? 0,
    hadConnectedApps: revokedAppCount > 0,
  };
}

const MCP_TOOLS = Object.freeze([
  {
    name: 'search_closet',
    description: 'Search the user owned Ainventory closet by category, brand, color, rarity grade, or keyword.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional keyword (name, brand, color, fabric)' },
        category: { type: 'string', description: 'Optional category: outer, top, bottom, dress, shoes, accessory, jewelry' },
        grade: { type: 'string', description: 'Optional rarity grade: normal, magic, rare, set, unique, crafted' },
      },
    },
  },
  {
    name: 'get_outfit_recommendation',
    description: 'Generate a cohesive outfit recommendation built strictly from the user owned garments using Ainventory Outfit Styling Engine.',
    inputSchema: {
      type: 'object',
      properties: {
        occasion: { type: 'string', description: 'Occasion e.g. office, weekend, formal, date, street' },
        tempC: { type: 'number', description: 'Expected temperature in Celsius' },
        isRainy: { type: 'boolean', description: 'Whether rain or precipitation is expected' },
      },
    },
  },
  {
    name: 'get_closet_stats',
    description: 'Return wardrobe statistics, rarity breakdown, Atelier Mastery level, and sleeping garments.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'check_duplicate_candidate',
    description: 'Check whether a prospective purchase duplicates items already owned in the user closet.',
    inputSchema: {
      type: 'object',
      required: ['name', 'category'],
      properties: {
        name: { type: 'string' },
        category: { type: 'string' },
        subcategory: { type: 'string' },
        color_name: { type: 'string' },
        price: { type: 'number' },
      },
    },
  },
]);

const TOOL_REQUIRED_SCOPE = Object.freeze(
  Object.assign(Object.create(null), {
    search_closet: 'closet:read',
    get_closet_stats: 'closet:read',
    get_outfit_recommendation: 'closet:style',
    check_duplicate_candidate: 'closet:style',
  })
);

const FORBIDDEN_SLUG_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'tostring',
  'valueof',
  'hasownproperty',
]);

const MCP_GARMENT_SELECT_COLUMNS = [
  'id',
  'name',
  'category',
  'subcategory',
  'color_name',
  'color_hex',
  'seasons',
  'min_temp',
  'max_temp',
  'water_resistant',
  'formality',
  'brand',
  'size',
  'price',
  'wear_count',
  'last_worn_date',
  'status',
  'is_favorite',
  'image_url',
  'fabric',
  'slot_key',
  'fit',
  'texture_feel',
  'material_composition',
  'thickness',
  'style_mood',
  'acquisition_type',
  'official_locked',
  'possession_verified',
  'authenticity_status',
  'authenticity_certified_json',
  'authenticity_edited_at',
  'inventory_grade',
  'created_at',
].join(', ');

// Exclude archived/sold/donated garments and wishlist items even if stored in a closet row.
const MCP_EXCLUDED_STATUSES = Object.freeze([...INACTIVE_CLOSET_STATUSES, 'wishlist']);
const MCP_EXCLUDED_STATUS_PLACEHOLDERS = MCP_EXCLUDED_STATUSES.map(() => '?').join(', ');
const MCP_ACTIVE_CLOSET_WHERE = `closet_owner = ? AND COALESCE(NULLIF(LOWER(TRIM(status)), ''), 'active') NOT IN (${MCP_EXCLUDED_STATUS_PLACEHOLDERS})`;
const MCP_MAX_GARMENTS_LOADED = 1000;
const MCP_PARTIAL_NOTE = `Only the first ${MCP_MAX_GARMENTS_LOADED} garments were checked.`;

const TRUSTED_MCP_HOST_PATTERNS = [
  /^ainvtry\.com$/i,
  /^www\.ainvtry\.com$/i,
  /^[a-z0-9-]+\.ainvtry\.com$/i,
  /^ainventory[a-z0-9-]*\.a\.run\.app$/i,
];

function isValidLocalHost(host) {
  const m = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i.exec(host);
  if (!m) return false;
  if (m[2] !== undefined) {
    const port = Number(m[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

function getConfiguredPublicOrigin() {
  const envOrigin = String(process.env.APP_PUBLIC_ORIGIN || '').trim();
  if (!envOrigin) return '';
  try {
    const parsed = new URL(envOrigin);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
      return parsed.origin;
    }
  } catch {
    // ignore invalid env
  }
  return '';
}

function hasControlChars(str) {
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return true;
  }
  return false;
}

function isTrustedMcpHost(rawHost, isProd) {
  if (typeof rawHost !== 'string') return false;
  const host = rawHost.trim();
  if (!host || host.length > 253) return false;
  if (hasControlChars(host) || /[\s"'<>\\/@]/.test(host)) return false;
  const configured = getConfiguredPublicOrigin();
  if (configured) {
    try {
      if (new URL(configured).host.toLowerCase() === host.toLowerCase()) return true;
    } catch {
      // ignore
    }
  }
  if (TRUSTED_MCP_HOST_PATTERNS.some((re) => re.test(host))) return true;
  if (!isProd && isValidLocalHost(host)) return true;
  return false;
}

/**
 * Strictly validates the public origin from an HTTP request for OAuth 2.1 / MCP
 * metadata, `WWW-Authenticate` headers, and `/oauth/authorize` redirects.
 * Rejects spoofed `Host` / `X-Forwarded-Host` headers in BOTH dev and production.
 *
 * @param {any} req
 * @param {{ fallbackOrigin?: string }} [options]
 */
export function resolveValidatedMcpOrigin(req, { fallbackOrigin } = {}) {
  const configured = getConfiguredPublicOrigin();
  if (configured) return configured;

  const isProd =
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.K_SERVICE) ||
    process.env.RENDER === 'true';
  const safeFallback =
    typeof fallbackOrigin === 'string' && /^https?:\/\/[a-z0-9.:[\]-]+$/i.test(fallbackOrigin)
      ? fallbackOrigin
      : isProd
        ? 'https://ainvtry.com'
        : 'http://localhost:3000';

  const rawHostHeader = String(
    (isProd ? req?.headers?.['x-forwarded-host'] : '') ||
      req?.headers?.host ||
      (typeof req?.get === 'function' ? req.get('host') : '') ||
      ''
  )
    .split(',')[0]
    .trim();

  if (!isTrustedMcpHost(rawHostHeader, isProd)) {
    return safeFallback;
  }

  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const rawProto = String(req?.protocol || '').trim().toLowerCase();
  const isLocal = isValidLocalHost(rawHostHeader);
  const proto = isLocal
    ? rawProto === 'https' || forwardedProto === 'https'
      ? 'https'
      : 'http'
    : isProd || forwardedProto === 'https' || rawProto === 'https' || req?.secure
      ? 'https'
      : 'http';

  return `${proto}://${rawHostHeader}`;
}

function sanitizeResolvedOrigin(rawOrigin, fallback = 'http://localhost:3000') {
  if (typeof rawOrigin !== 'string') return fallback;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed.length > 256 || hasControlChars(trimmed) || /[\s"'<>\\]/.test(trimmed)) {
    return fallback;
  }
  const isProd =
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.K_SERVICE) ||
    process.env.RENDER === 'true';
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
      return fallback;
    }
    if (!isTrustedMcpHost(parsed.host, isProd)) {
      return fallback;
    }
    return parsed.origin;
  } catch {
    return fallback;
  }
}

function stripMcpControlChars(raw, maxLen = 120) {
  if (typeof raw !== 'string') return '';
  const bounded = raw.slice(0, Math.max(256, maxLen * 4));
  let out = '';
  for (let i = 0; i < bounded.length && out.length < maxLen; i += 1) {
    const c = bounded.charCodeAt(i);
    if (c > 0x1f && c !== 0x7f) out += bounded[i];
  }
  return out.trim();
}

function sanitizeMcpSlug(raw, fallback = '') {
  const cleaned = stripMcpControlChars(raw, 40).toLowerCase();
  if (!cleaned || FORBIDDEN_SLUG_KEYS.has(cleaned) || !/^[a-z0-9_-]{1,40}$/.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

function parseStrictFiniteTempC(raw, fallback = 18) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(-35, Math.min(50, raw));
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed)) {
      return Math.max(-35, Math.min(50, parsed));
    }
  }
  return fallback;
}

function parseStrictBoolean(raw) {
  if (raw === true) return true;
  if (typeof raw === 'string' && raw.trim().toLowerCase() === 'true') return true;
  return false;
}

function mapMcpOccasionToPresetKey(rawOccasion) {
  const val = String(rawOccasion || '').trim().toLowerCase();
  if (/formal|wedding|interview|suit|정장|격식|포멀/.test(val)) return 'formal_office';
  if (/office|work|business|commute|출근|오피스|비즈니스/.test(val)) return 'business_casual';
  if (/street|urban|스트릿/.test(val)) return 'street';
  if (/hiphop|hip-hop|힙합/.test(val)) return 'hiphop';
  if (/weekend|casual|relax|주말|캐주얼|편한/.test(val)) return 'comfortable_casual';
  return 'minimal_daily';
}

// Give closet:style-only callers constant read/wear/purchase fields so neither
// outfit ranking nor duplicate-check prose depends on them (wear_count > 2 keeps
// engine.js from picking its unworn-item summary branch or low-wear boost).
function neutralizeGarmentForStyleScope(garment) {
  return {
    ...garment,
    price: 0,
    wear_count: 999,
    last_worn_date: null,
    acquisition_type: null,
    official_locked: 0,
    possession_verified: 0,
    authenticity_status: null,
    authenticity_certified_json: null,
    authenticity_edited_at: null,
    inventory_grade: null,
    created_at: null,
  };
}

function projectDuplicateGarmentItem(hydratedItem, rawItem, canReadCloset = false) {
  return filterMcpGarmentForScopes(hydratedItem, {
    canRead: canReadCloset,
    mode: 'duplicate',
    rawItem,
  });
}

async function buildSanitizedDuplicateAnalysisDto(analysis, thumbOpts, canReadCloset = false) {
  const rawSimilar = Array.isArray(analysis?.similarItems) ? analysis.similarItems.slice(0, 8) : [];
  const rawClosest = Array.isArray(analysis?.closestOtherItems)
    ? analysis.closestOtherItems.slice(0, 6)
    : [];
  const rawPairings = Array.isArray(analysis?.pairingOutfits)
    ? analysis.pairingOutfits.slice(0, 4)
    : [];

  const [hydratedSimilar, hydratedClosest] = await Promise.all([
    resolveMcpGarmentListWithThumbnails(rawSimilar, thumbOpts),
    resolveMcpGarmentListWithThumbnails(rawClosest, thumbOpts),
  ]);

  const sanitizedPairings = await Promise.all(
    rawPairings.map(async (outfit) => {
      const existingRaw = Array.isArray(outfit?.existingItems)
        ? outfit.existingItems.slice(0, 6)
        : [];
      const hydratedExisting = await resolveMcpGarmentListWithThumbnails(existingRaw, thumbOpts);
      return {
        title: stripMcpControlChars(String(outfit?.label || outfit?.title || ''), 80),
        score: Number.isFinite(Number(outfit?.score)) ? Math.round(Number(outfit.score)) : 0,
        existingItems: hydratedExisting.map((h, idx) =>
          projectDuplicateGarmentItem(h, existingRaw[idx], canReadCloset)
        ),
      };
    })
  );

  return {
    verdict:
      analysis?.verdict === 'skip' || analysis?.verdict === 'buy' || analysis?.verdict === 'consider'
        ? analysis.verdict
        : 'consider',
    confidenceLabel: stripMcpControlChars(String(analysis?.confidenceLabel || ''), 60),
    headline: stripMcpControlChars(String(analysis?.headline || ''), 180),
    summary: stripMcpControlChars(String(analysis?.summary || ''), 280),
    similarCount: Math.max(0, Number(analysis?.similarCount) || 0),
    maxSimilarity: Math.max(0, Math.min(100, Math.round(Number(analysis?.maxSimilarity) || 0))),
    compatibleCount: Math.max(0, Number(analysis?.compatibleCount) || 0),
    estimatedCpw10Wears: Math.max(0, Math.round(Number(analysis?.estimatedCpw10Wears) || 0)),
    similarItems: hydratedSimilar.map((h, idx) =>
      projectDuplicateGarmentItem(h, rawSimilar[idx], canReadCloset)
    ),
    closestOtherItems: hydratedClosest.map((h, idx) =>
      projectDuplicateGarmentItem(h, rawClosest[idx], canReadCloset)
    ),
    pairingOutfits: sanitizedPairings,
  };
}

/**
 * Execute an MCP JSON-RPC 2.0 request for an authenticated MCP token context.
 *
 * @param {any} db
 * @param {any} authCtx
 * @param {any} rpcBody
 * @param {{ storage?: { mode?: string, getSignedUploadUrl?: (filename: string, ttlSeconds?: number) => Promise<{ url?: string, expiresInSec?: number }> } | null, publicOrigin?: string }} [options]
 */
export async function handleMcpJsonRpcRequest(
  db,
  authCtx,
  rpcBody,
  { storage = null, publicOrigin = '' } = {}
) {
  const id = rpcBody?.id ?? null;
  const method = typeof rpcBody?.method === 'string' ? rpcBody.method.trim() : '';
  const params =
    rpcBody?.params && typeof rpcBody.params === 'object' && !Array.isArray(rpcBody.params)
      ? rpcBody.params
      : {};
  const grantedScopes = new Set(Array.isArray(authCtx?.scopes) ? authCtx.scopes : []);
  const canReadCloset = grantedScopes.has('closet:read');
  const thumbOpts = { storage, publicOrigin };
  const styleThumbOpts = canReadCloset ? thumbOpts : { ...thumbOpts, includeThumbnails: false };

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          resources: { listChanged: false },
        },
        serverInfo: {
          name: 'Ainventory Closet MCP',
          version: '2.6.0',
        },
      },
    };
  }

  if (method === 'notifications/initialized' || method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    const allowedTools = MCP_TOOLS.filter((tool) => {
      const reqScope = Object.hasOwn(TOOL_REQUIRED_SCOPE, tool.name)
        ? TOOL_REQUIRED_SCOPE[tool.name]
        : null;
      return !reqScope || grantedScopes.has(reqScope);
    });
    return { jsonrpc: '2.0', id, result: { tools: allowedTools } };
  }

  if (method === 'resources/list') {
    const resources = [];
    if (grantedScopes.has('closet:read')) {
      resources.push({
        uri: 'ainventory://closet/summary',
        name: 'Owned Wardrobe Summary',
        mimeType: 'application/json',
        description: 'Structured summary of the user owned garments, rarity grades, and Atelier mastery.',
      });
    }
    for (const tpl of MCP_A2UI_RESOURCES) {
      if (grantedScopes.has(tpl.requiredScope)) {
        resources.push({
          uri: tpl.uri,
          name: tpl.name,
          mimeType: tpl.mimeType,
          description: tpl.description,
        });
      }
    }
    return {
      jsonrpc: '2.0',
      id,
      result: { resources },
    };
  }

  // Normalize resource URI BEFORE scope & static-template checks (zero DB reads for static or unknown URIs)
  const targetUri = method === 'resources/read' && typeof params.uri === 'string' ? params.uri.trim() : '';

  if (method === 'resources/read' && targetUri.startsWith('a2ui://')) {
    const meta = MCP_A2UI_RESOURCES.find((r) => r.uri === targetUri);
    if (!meta) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown resource URI' } };
    }
    if (!grantedScopes.has(meta.requiredScope)) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32003,
          message: `Forbidden: insufficient OAuth scope (${meta.requiredScope} required)`,
          data: { requiredScope: meta.requiredScope },
        },
        _httpStatus: 403,
        _requiredScope: meta.requiredScope,
      };
    }
    const staticRes = getMcpA2uiStaticResource(targetUri);
    if (!staticRes) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown resource URI' } };
    }
    return {
      jsonrpc: '2.0',
      id,
      result: {
        contents: [
          {
            uri: staticRes.uri,
            mimeType: staticRes.mimeType,
            text: JSON.stringify(staticRes.messages),
          },
        ],
      },
    };
  }

  // Enforce OAuth 2.1 scope AND known URI BEFORE querying user wardrobe data
  if (method === 'resources/read') {
    if (!grantedScopes.has('closet:read')) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32003,
          message: 'Forbidden: insufficient OAuth scope (closet:read required)',
          data: { requiredScope: 'closet:read' },
        },
        _httpStatus: 403,
        _requiredScope: 'closet:read',
      };
    }
    if (targetUri !== 'ainventory://closet/summary') {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown resource URI' } };
    }
  }

  let validatedToolName = '';
  if (method === 'tools/call') {
    validatedToolName = typeof params.name === 'string' ? params.name.trim() : '';
    const requiredScope = Object.hasOwn(TOOL_REQUIRED_SCOPE, validatedToolName)
      ? TOOL_REQUIRED_SCOPE[validatedToolName]
      : null;
    if (!requiredScope) {
      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown MCP tool' } };
    }
    if (!grantedScopes.has(requiredScope)) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32003,
          message: `Forbidden: insufficient OAuth scope (${requiredScope} required)`,
          data: { requiredScope },
        },
        _httpStatus: 403,
        _requiredScope: requiredScope,
      };
    }
  }

  if (method !== 'resources/read' && method !== 'tools/call') {
    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported MCP method' } };
  }

  // Fail closed when authenticated account lacks permission or an assigned closet key (never fall back to 'sample')
  const freshUser = authCtx?.user?.id
    ? await db
        .prepare('SELECT id, role, default_closet FROM users WHERE id = ?')
        .get(Number(authCtx.user.id))
    : null;
  const access = await checkMcpUserAccess(db, freshUser);
  if (!access.ok) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32003,
        message: `Forbidden: ${access.reason}`,
      },
      _httpStatus: 403,
      _requiredScope: 'closet:read',
    };
  }
  const closetKey = typeof freshUser?.default_closet === 'string'
    ? freshUser.default_closet.trim()
    : '';
  const hasUsableCloset = Boolean(closetKey) && !isWishlistClosetKey(closetKey);
  const activeClosetParams = hasUsableCloset ? [closetKey, ...MCP_EXCLUDED_STATUSES] : [];
  const rawGarments = hasUsableCloset
    ? await db
        .prepare(
          `SELECT ${MCP_GARMENT_SELECT_COLUMNS} FROM garments WHERE ${MCP_ACTIVE_CLOSET_WHERE} ORDER BY is_favorite DESC, id DESC LIMIT ${MCP_MAX_GARMENTS_LOADED}`
        )
        .all(...activeClosetParams)
    : [];
  const totalCountRow =
    hasUsableCloset && rawGarments.length >= MCP_MAX_GARMENTS_LOADED
      ? await db
          .prepare(`SELECT COUNT(*) AS cnt FROM garments WHERE ${MCP_ACTIVE_CLOSET_WHERE}`)
          .get(...activeClosetParams)
      : null;
  const totalGarments = totalCountRow !== null ? Number(totalCountRow?.cnt || 0) : rawGarments.length;
  const partialFields =
    totalGarments > MCP_MAX_GARMENTS_LOADED
      ? { partial: true, partialNote: MCP_PARTIAL_NOTE }
      : {};
  const workingGarments = canReadCloset
    ? rawGarments
    : rawGarments.map(neutralizeGarmentForStyleScope);
  const benchmarks =
    canReadCloset && workingGarments.length > 0 ? await getCategoryPriceBenchmarks(db) : new Map();
  const enriched = workingGarments.map((g) => {
    const editState = canReadCloset
      ? evaluateAuthenticityEditState(g)
      : { edited: false, editedAt: null };
    const { authenticity_certified_json: _omitBaseline, ...safeGarment } = g;
    return {
      ...safeGarment,
      authenticity_edited: Boolean(editState.edited),
      authenticity_edited_at: editState.editedAt,
      rarity: canReadCloset
        ? computeGarmentInventoryGrade(safeGarment, workingGarments, { benchmarks })
        : { tier: 'normal' },
    };
  });

  if (method === 'resources/read') {
    const progression = await getProgressionSnapshot(db, authCtx.user.id);
    const hydratedSummaryItems = await resolveMcpGarmentListWithThumbnails(
      enriched.slice(0, 25),
      thumbOpts
    );
    return {
      jsonrpc: '2.0',
      id,
      result: {
        contents: [
          {
            uri: 'ainventory://closet/summary',
            mimeType: 'application/json',
            text: JSON.stringify({
              totalGarments,
              ...partialFields,
              atelierLevel: progression.level,
              activeTitle: progression.activeTitle.nameEn,
              items: hydratedSummaryItems.map((g) => ({
                id: g.id,
                name: g.name,
                brand: g.brand,
                category: g.category,
                color: g.color,
                grade: g.grade,
                possessionVerified: g.possessionVerified,
                wearCount: g.wearCount,
                ...(g.authenticityStatus === 'authentic'
                  ? {
                      authenticityStatus: 'authentic',
                      authenticityEdited: Boolean(g.authenticityEdited),
                      authenticityEditedAt: g.authenticityEditedAt || null,
                      ...(g.authenticityEdited && g.authenticityEditedLabel
                        ? { authenticityEditedLabel: g.authenticityEditedLabel }
                        : {}),
                    }
                  : {}),
                ...(g.imageUrl ? { imageUrl: g.imageUrl } : {}),
              })),
            }),
          },
        ],
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = validatedToolName;
    const args =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? params.arguments
        : {};

    if (toolName === 'search_closet') {
      const q = stripMcpControlChars(args.query, 80).toLowerCase();
      const cat = sanitizeMcpSlug(args.category, '');
      const grade = sanitizeMcpSlug(args.grade, '');
      const matched = enriched.filter((g) => {
        if (cat && String(g.category || '').toLowerCase() !== cat) return false;
        if (grade && g.rarity.tier !== grade) return false;
        if (q) {
          const hay = `${g.name} ${g.brand} ${g.color_name} ${g.fabric} ${g.subcategory}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const hydrated = await resolveMcpGarmentListWithThumbnails(matched.slice(0, 25), thumbOpts);
      const a2uiResource = buildMcpSearchA2uiResource({
        query: q,
        category: cat,
        grade,
        totalCount: matched.length,
        items: hydrated,
      });
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                count: matched.length,
                ...partialFields,
                items: hydrated.map((g) => ({
                  id: g.id,
                  name: g.name,
                  brand: g.brand,
                  category: g.category,
                  color: g.color,
                  grade: g.grade,
                  wearCount: g.wearCount,
                  price: g.price,
                  ...(g.authenticityStatus === 'authentic'
                    ? {
                        authenticityStatus: 'authentic',
                        authenticityEdited: Boolean(g.authenticityEdited),
                        authenticityEditedAt: g.authenticityEditedAt || null,
                        ...(g.authenticityEdited && g.authenticityEditedLabel
                          ? { authenticityEditedLabel: g.authenticityEditedLabel }
                          : {}),
                      }
                    : {}),
                  ...(g.imageUrl ? { imageUrl: g.imageUrl } : {}),
                })),
              }),
            },
            a2uiResource,
          ],
        },
      };
    }

    if (toolName === 'get_outfit_recommendation') {
      const tempC = parseStrictFiniteTempC(args.tempC, 18);
      const isRainy = parseStrictBoolean(args.isRainy);
      const occasion = stripMcpControlChars(args.occasion, 40) || 'daily';
      const presetKey = mapMcpOccasionToPresetKey(occasion);
      const presetMeta = LOOK_STYLE_PRESETS[presetKey] || LOOK_STYLE_PRESETS.minimal_daily;

      const weatherCtx = {
        avgTemp: tempC,
        minTemp: tempC - 3,
        maxTemp: tempC + 3,
        diurnalSwing: 6,
        isRainy,
        isSnowy: tempC <= 0 && isRainy,
        isWindy: false,
        needOuter: tempC < 21,
        needWarmAcc: tempC <= 6,
      };

      const { candidates } = generateStyledLookCandidates({
        weatherCtx,
        garments: enriched,
        presetKey,
        lookId: 'mcp_styled_look',
        closetOwner: closetKey || 'empty',
        tpoCategory: occasion,
        maxCandidates: 6,
      });
      const selectedVariants = selectDistinctVariantsFromCandidates(candidates, {
        count: 1,
        closetOwner: closetKey || 'empty',
        presetKey,
      });
      const topVariant = selectedVariants[0] || null;

      let chosenGarments = Array.isArray(topVariant?.items) ? topVariant.items : [];
      if (chosenGarments.length === 0) {
        const pick = (c) => enriched.find((g) => g.category === c) || null;
        chosenGarments = [weatherCtx.needOuter ? pick('outer') : null, pick('top'), pick('bottom'), pick('shoes')].filter(
          Boolean
        );
      }

      const hydratedPieces = await resolveMcpGarmentListWithThumbnails(chosenGarments, styleThumbOpts);
      const ensembleScore = topVariant?.ensembleScore ?? null;
      const a2uiResource = buildMcpOutfitA2uiResource({
        occasion,
        tempC,
        isRainy,
        presetKey: presetMeta.key,
        presetLabel: presetMeta.en,
        ensembleScore,
        pieces: hydratedPieces,
        canRead: canReadCloset,
      });

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                occasion,
                tempC,
                isRainy,
                presetKey: presetMeta.key,
                engine: topVariant ? 'outfitStylingEngine' : 'categoryFallback',
                ...(ensembleScore !== null ? { ensembleScore } : {}),
                ...partialFields,
                pieces: hydratedPieces.map((g) =>
                  filterMcpGarmentForScopes(g, { canRead: canReadCloset, mode: 'outfit' })
                ),
              }),
            },
            a2uiResource,
          ],
        },
      };
    }

    if (toolName === 'get_closet_stats') {
      const progression = await getProgressionSnapshot(db, authCtx.user.id);
      const gradeCounts = {};
      for (const g of enriched) {
        gradeCounts[g.rarity.tier] = (gradeCounts[g.rarity.tier] || 0) + 1;
      }
      // Map sleeping items directly without unnecessary GCS signing RPCs (thumbnails unused in stats)
      const sleepingSummary = enriched
        .filter((g) => Number(g.wear_count || 0) === 0)
        .slice(0, 8)
        .map((g) => {
          const isAuth = canReadCloset && g.authenticity_status === 'authentic';
          const isEdited = isAuth && g.authenticity_edited === true;
          const editedAt = isEdited ? g.authenticity_edited_at || null : null;
          return {
            id: Number(g.id) || 0,
            name: stripMcpControlChars(String(g.name || ''), 60) || 'Unworn Piece',
            category: stripMcpControlChars(String(g.category || ''), 24) || 'item',
            grade: stripMcpControlChars(String(g.rarity?.tier || ''), 16) || 'normal',
            ...(isAuth
              ? {
                  authenticityStatus: 'authentic',
                  authenticityEdited: isEdited,
                  authenticityEditedAt: editedAt,
                  ...(isEdited
                    ? {
                        authenticityEditedLabel: formatAuthenticityEditedLabel(
                          true,
                          editedAt,
                          'en'
                        ),
                      }
                    : {}),
                }
              : {}),
          };
        });
      const verifiedPhysicalCount = enriched.filter((g) => Number(g.possession_verified || 0) === 1).length;
      const a2uiResource = buildMcpStatsA2uiResource({
        totalGarments,
        verifiedPhysicalCount,
        atelierLevel: progression.level,
        atelierTitle: progression.activeTitle.nameEn,
        sleepingItems: sleepingSummary,
      });

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                totalGarments,
                ...partialFields,
                verifiedPhysicalCount,
                gradeCounts,
                atelierLevel: progression.level,
                atelierTitle: progression.activeTitle.nameEn,
                sleepingGarmentCount: sleepingSummary.length,
              }),
            },
            a2uiResource,
          ],
        },
      };
    }

    if (toolName === 'check_duplicate_candidate') {
      const candidateLabel = stripMcpControlChars(args.name, 120) || 'Candidate';
      const cleanCategory = sanitizeMcpSlug(args.category, 'top');
      const cleanSubcategory = sanitizeMcpSlug(args.subcategory, '');
      const cleanColorName = stripMcpControlChars(args.color_name, 40) || '블랙';
      const rawPrice =
        typeof args.price === 'number' || (typeof args.price === 'string' && args.price.trim() !== '')
          ? Number(args.price)
          : NaN;
      const cleanPrice = Number.isFinite(rawPrice)
        ? Math.min(100_000_000, Math.max(0, Math.round(rawPrice)))
        : 0;
      const candidateObj = {
        name: candidateLabel,
        candidate_name: candidateLabel,
        category: cleanCategory,
        subcategory: cleanSubcategory,
        color_name: cleanColorName,
        color_hex: '#1D1D1F',
        price: cleanPrice,
      };
      const rawAnalysis = analyzeShoppingCandidate(candidateObj, enriched);
      const safeAnalysis = await buildSanitizedDuplicateAnalysisDto(
        rawAnalysis,
        styleThumbOpts,
        canReadCloset
      );
      const a2uiResource = buildMcpDuplicateA2uiResource({
        candidate: candidateObj,
        analysis: safeAnalysis,
      });
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            { type: 'text', text: JSON.stringify({ ...safeAnalysis, ...partialFields }) },
            a2uiResource,
          ],
        },
      };
    }

    return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown MCP tool' } };
  }

  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported MCP method' } };
}

function createBoundedFallbackRateLimiter(windowMs = 60_000, maxKeys = 10_000) {
  const buckets = new Map();
  return (key, maxCount) => {
    const now = Date.now();
    if (buckets.size >= maxKeys) {
      for (const [k, v] of buckets) {
        if (now - v.start > windowMs) buckets.delete(k);
        if (buckets.size < maxKeys * 0.8) break;
      }
      if (buckets.size >= maxKeys) buckets.clear();
    }
    const existing = buckets.get(key);
    if (!existing || now - existing.start > windowMs) {
      buckets.set(key, { count: 1, start: now });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= maxCount) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.start + windowMs - now) / 1000)),
      };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}

/**
 * Mounts public OAuth 2.1 metadata, DCR, authorize/token/revoke, and Streamable HTTP `/mcp`
 * directly onto an Express `app` (used by both `server/start.js` and API integration tests).
 *
 * @param {any} app
 * @param {{ db: any, storage?: { mode?: string, getSignedUploadUrl?: (filename: string, ttlSeconds?: number) => Promise<{ url?: string, expiresInSec?: number }> } | null, resolveOrigin?: (req: any) => string, checkRateLimit?: any }} options
 */
export function mountMcpAndOAuthRoutes(
  app,
  {
    db,
    storage = null,
    resolveOrigin = (req) => resolveValidatedMcpOrigin(req),
    checkRateLimit = null,
  }
) {
  const safeOriginFor = (req) => sanitizeResolvedOrigin(resolveOrigin(req), resolveValidatedMcpOrigin(req));
  const fallbackLimiter = createBoundedFallbackRateLimiter();
  const limiterFn = typeof checkRateLimit === 'function' ? checkRateLimit : fallbackLimiter;

  const enforceLimit = (bucket, maxPerWindow) => async (req, res, next) => {
    try {
      const resLimit = await Promise.resolve(limiterFn(`mcp:${bucket}:${req.ip || 'anon'}`, maxPerWindow));
      if (resLimit && !resLimit.allowed) {
        return res.status(429).json({
          error: 'too_many_requests',
          retryAfterSec: resLimit.retryAfterSec || 60,
        });
      }
    } catch {
      // Shared limiter backend failed: degrade to the in-process bounded limiter (never fail open)
      const local = fallbackLimiter(`mcp:${bucket}:${req.ip || 'anon'}`, maxPerWindow);
      if (!local.allowed) {
        return res.status(429).json({ error: 'too_many_requests', retryAfterSec: local.retryAfterSec || 60 });
      }
    }
    return next();
  };

  // RFC 9728 Protected Resource Metadata
  app.get('/.well-known/oauth-protected-resource', (req, res) => {
    const origin = safeOriginFor(req);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: MCP_ALLOWED_SCOPES,
      bearer_methods_supported: ['header'],
    });
  });

  // RFC 8414 OAuth 2.1 Authorization Server Metadata
  app.get('/.well-known/oauth-authorization-server', (req, res) => {
    const origin = safeOriginFor(req);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: MCP_ALLOWED_SCOPES,
    });
  });

  // RFC 7591 Dynamic Client Registration
  app.post('/oauth/register', enforceLimit('register', 20), async (req, res) => {
    const body = req.body || {};
    const outcome = await registerMcpOAuthClient(db, {
      clientName: body.client_name,
      redirectUris: body.redirect_uris,
      scope: body.scope,
    });
    if (!outcome.ok) {
      return res.status(outcome.status || 400).json({
        error: outcome.error,
        error_description: outcome.error_description,
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json(outcome);
  });

  // OAuth 2.1 Authorization Endpoint (creates server-backed consent request to prevent spoofing)
  app.get('/oauth/authorize', enforceLimit('authorize', 40), async (req, res) => {
    const origin = safeOriginFor(req);
    const responseType = String(req.query?.response_type || '').trim();
    if (responseType !== 'code') {
      return res.status(400).json({
        error: 'unsupported_response_type',
        error_description: 'Only response_type=code is supported.',
      });
    }

    const consent = await createMcpConsentRequest(db, {
      clientId: req.query?.client_id,
      redirectUri: req.query?.redirect_uri,
      codeChallenge: req.query?.code_challenge,
      codeChallengeMethod: req.query?.code_challenge_method,
      scope: req.query?.scope,
      state: req.query?.state,
    });
    if (!consent.ok) {
      return res.status(consent.status || 400).json({
        error: consent.error,
        error_description: consent.error_description,
      });
    }

    const params = new URLSearchParams({
      mcp_oauth_req: consent.requestId,
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.redirect(302, `${origin}/app?${params.toString()}`);
  });

  // OAuth 2.1 Token Exchange (PKCE S256 + Rotating Refresh Tokens)
  app.post('/oauth/token', enforceLimit('token', 30), async (req, res) => {
    const body = req.body || {};
    const grantType = String(body.grant_type || '').trim();
    let outcome;
    if (grantType === 'authorization_code') {
      outcome = await exchangeMcpAuthorizationCode(db, {
        clientId: body.client_id,
        code: body.code,
        redirectUri: body.redirect_uri,
        codeVerifier: body.code_verifier,
      });
    } else if (grantType === 'refresh_token') {
      outcome = await exchangeMcpRefreshToken(db, {
        clientId: body.client_id,
        refreshToken: body.refresh_token,
      });
    } else {
      return res.status(400).json({
        error: 'unsupported_grant_type',
        error_description: 'Supported grant_type values: authorization_code, refresh_token.',
      });
    }
    if (!outcome.ok) {
      return res.status(outcome.status || 400).json({
        error: outcome.error,
        error_description: outcome.error_description,
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    return res.status(200).json(outcome);
  });

  // OAuth 2.1 Token Revocation
  app.post('/oauth/revoke', enforceLimit('revoke', 30), async (req, res) => {
    const rawToken = req.body?.token;
    await revokeMcpTokenByRawValue(db, rawToken);
    return res.status(200).json({ ok: true });
  });

  // Streamable HTTP MCP Endpoint (`GET /mcp` probe -> 401 if unauth, 405 POST-only if auth)
  app.get('/mcp', enforceLimit('rpc', 60), async (req, res) => {
    const origin = safeOriginFor(req);
    const authCtx = await authenticateMcpBearerToken(db, req.headers.authorization);
    if (!authCtx) {
      res.setHeader(
        'WWW-Authenticate',
        `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`
      );
      return res.status(401).json({ error: 'unauthorized' });
    }
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method_not_allowed', message: 'Use POST /mcp for Streamable HTTP JSON-RPC 2.0.' });
  });

  // Streamable HTTP MCP Endpoint (`POST /mcp`)
  app.post('/mcp', enforceLimit('rpc', 90), async (req, res) => {
    const origin = safeOriginFor(req);
    const authCtx = await authenticateMcpBearerToken(db, req.headers.authorization);
    if (!authCtx) {
      res.setHeader(
        'WWW-Authenticate',
        `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`
      );
      return res.status(401).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32001, message: 'Unauthorized: valid OAuth 2.1 Bearer token required' },
      });
    }

    const rpcBody =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const isNotification =
      !Object.prototype.hasOwnProperty.call(rpcBody, 'id') || rpcBody.id === undefined;
    const rpcResponse = await handleMcpJsonRpcRequest(db, authCtx, rpcBody, {
      storage,
      publicOrigin: origin,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('MCP-Protocol-Version', MCP_PROTOCOL_VERSION);
    if (isNotification && !rpcResponse?.error) {
      return res.status(202).end();
    }
    if (rpcResponse && rpcResponse._httpStatus === 403) {
      const reqScope = rpcResponse._requiredScope || 'closet:read';
      res.setHeader(
        'WWW-Authenticate',
        `Bearer error="insufficient_scope", scope="${reqScope}", resource_metadata="${origin}/.well-known/oauth-protected-resource"`
      );
      const { _httpStatus: _s, _requiredScope: _r, ...cleanBody } = rpcResponse;
      return res.status(403).json(cleanBody);
    }
    return res.status(200).json(rpcResponse);
  });
}
