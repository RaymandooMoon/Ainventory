/**
 * server/routes/authOAuthRoutes.js
 * ---------------------------------------------------------------------------
 * Social OAuth (Apple Sign-In, Google OAuth 2.0 Authorization Code + PKCE,
 * Google One Tap ID token), auth capability config, and logout routes.
 *
 * Autonomous runner policy: BLOCKED (^server/routes/(?:auth|admin|maps|newsletter)[A-Za-z0-9_-]*\.js$).
 */
import { initializeVisionStartForSignup } from '../aiQuotaService.js';
import crypto from 'node:crypto';
import { WEB_DELETION_PATH } from '../../src/shared/accountDeletionPath.js';
import { isOnboardingDemoAccount } from '../onboardingDemoAccount.js';
import db, { DB_DIALECT, computeVerificationHash, hashPassword, storage } from '../db.js';
import {
  buildGoogleAuthorizationUrl,
  createPkceChallenge,
  exchangeGoogleAuthCode,
  fetchGooglePeopleProfile,
  isGooglePeopleScopesEnabled,
  resolveOAuthStateSecret,
  resolveOrCreateGoogleUser,
  resolvePublicOrigin,
  sanitizeAppReturnTo,
  signOAuthStateCookie,
  verifyGoogleIdTokenJwks,
  verifyOAuthStateCookie,
} from '../googleOAuthService.js';
import { isClosetKeyTaken } from '../closetService.js';
import { SITE_DEMO_ROLE_CODE, assignUserRole } from '../rbac.js';
import { isCbtGateEnabled, redeemCbtInviteCode, validateCbtAccess } from '../cbtGateService.js';
import { getVapidConfig } from '../pushNotificationService.js';
import { consumeDistributedRateLimit } from '../rateLimitStore.js';
import { sessionTokenLookupKeys, storedSessionTokenDigest } from '../sessionTokenStore.js';
import { storeAppleRefreshTokenFromCode } from '../appleTokenRevocation.js';

const OAUTH_STATE_COOKIE_NAME = 'ainv_google_oauth';
const MAX_GOOGLE_OAUTH_FLOW_PER_WINDOW = 30;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function isMockAppleAuthAllowed() {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_MOCK_APPLE_AUTH === 'true';
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function isUniqueConstraintError(err) {
  const msg = String(err?.message || '');
  return err?.code === '23505' || /UNIQUE constraint failed|duplicate key value/i.test(msg);
}

function getNamedCookie(req, name) {
  const cookieHeader = String(req?.headers?.cookie || '');
  if (!cookieHeader) return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]+)`));
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function clearGoogleOAuthStateCookie(req, res, { isHttpsRequest, appendSetCookieHeader }) {
  const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
  appendSetCookieHeader(
    res,
    `${OAUTH_STATE_COOKIE_NAME}=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`
  );
}

function buildAuthRedirectUrl(basePath, paramName, paramValue) {
  const safePath = sanitizeAppReturnTo(basePath, '/app');
  const sep = safePath.includes('?') ? '&' : '?';
  return `${safePath}${sep}${encodeURIComponent(paramName)}=${encodeURIComponent(paramValue)}`;
}

function resolveGoogleOAuthConfig(options) {
  const googleClientId = String(
    process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || ''
  ).trim();
  const googleClientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const stateSecret = resolveOAuthStateSecret();
  const hasCustomExchanger = Boolean(options?.exchangeGoogleAuthCode);
  return {
    googleClientId,
    googleClientSecret,
    stateSecret,
    isCodeFlowConfigured: Boolean(googleClientId && (googleClientSecret || hasCustomExchanger)),
  };
}

async function verifyAppleIdTokenClaims(rawIdToken, appleClientId, verifyAppleIdentityToken, isMock) {
  try {
    const claims = await verifyAppleIdentityToken(rawIdToken, appleClientId);
    const resolvedSub = String(claims?.sub || '').trim();
    const rawEmail = claims?.email ? String(claims.email).trim().toLowerCase() : '';
    const emailVerified = claims?.email_verified === true || claims?.email_verified === 'true';
    return { ok: true, resolvedSub, resolvedEmail: rawEmail, gateEmail: emailVerified && rawEmail ? rawEmail : '' };
  } catch {
    const msg = isMock ? '유효하지 않은 Apple 인증 토큰입니다.' : '유효하지 않거나 만료된 Apple 인증 토큰입니다.';
    return { ok: false, status: 401, body: { error: msg, code: 'INVALID_APPLE_TOKEN' } };
  }
}

async function resolveAppleCredentials(body, verifyAppleIdentityToken) {
  const { id_token = '', idToken = '', apple_sub = '', appleSub = '', email = '' } = body || {};
  const rawIdToken = String(id_token || idToken || '').trim();
  const allowMockApple = isMockAppleAuthAllowed();
  const appleClientId = String(process.env.APPLE_CLIENT_ID || '').trim();

  let creds;
  if (!allowMockApple) {
    if (!appleClientId) {
      return {
        ok: false,
        status: 503,
        body: { error: 'Apple 로그인 서버 설정(APPLE_CLIENT_ID)이 구성되지 않았습니다.', code: 'APPLE_AUTH_NOT_CONFIGURED' },
      };
    }
    if (!rawIdToken) {
      return {
        ok: false,
        status: 401,
        body: { error: '유효한 Apple Identity Token(id_token)이 필요합니다.', code: 'APPLE_ID_TOKEN_REQUIRED' },
      };
    }
    creds = await verifyAppleIdTokenClaims(rawIdToken, appleClientId, verifyAppleIdentityToken, false);
  } else if (rawIdToken && appleClientId) {
    creds = await verifyAppleIdTokenClaims(rawIdToken, appleClientId, verifyAppleIdentityToken, true);
  } else {
    const resolvedSub = String(apple_sub || appleSub || '').trim();
    const resolvedEmail = String(email || '').trim().toLowerCase();
    if (!resolvedSub) {
      return { ok: false, status: 400, body: { error: 'Apple 고유 식별자(appleSub) 또는 인증 토큰이 필요합니다.' } };
    }
    creds = { ok: true, resolvedSub, resolvedEmail, gateEmail: resolvedEmail };
  }

  if (!creds.ok) return creds;
  if (!creds.resolvedSub || creds.resolvedSub.length > 128) {
    return { ok: false, status: 400, body: { error: '유효하지 않은 Apple 계정 식별자입니다.' } };
  }
  const finalEmail =
    creds.resolvedEmail || `apple_${sha256Hex(creds.resolvedSub).slice(0, 12)}@privaterelay.appleid.com`;
  return { ok: true, resolvedSub: creds.resolvedSub, resolvedEmail: finalEmail, gateEmail: creds.gateEmail };
}

async function findExistingAppleUser(resolvedSub, resolvedEmail, gateEmail = '') {
  const appleIdentity = await db
    .prepare("SELECT user_id FROM user_identities WHERE provider = 'apple' AND provider_sub = ?")
    .get(resolvedSub);
  const user = appleIdentity
    ? await db.prepare('SELECT * FROM users WHERE id = ?').get(appleIdentity.user_id)
    : await db.prepare("SELECT * FROM users WHERE apple_sub = ? AND auth_provider = 'apple'").get(resolvedSub);

  if (user && !appleIdentity) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO user_identities (user_id, provider, provider_sub, provider_email, email_verified)
         VALUES (?, 'apple', ?, ?, ?)`
      )
      .run(user.id, resolvedSub, resolvedEmail || user.email || null, gateEmail ? 1 : 0);
  }
  return user || null;
}

async function allocateAppleUsername(resolvedSub) {
  const shortHash = sha256Hex(resolvedSub).slice(0, 10);
  let username = `apple_${shortHash}`;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const [uTaken, cTaken] = await Promise.all([
      db.prepare('SELECT id FROM users WHERE username = ?').get(username),
      isClosetKeyTaken(db, `closet_${username}`),
    ]);
    if (!uTaken && !cTaken) break;
    username =
      attempt < 24
        ? `apple_${shortHash}_${crypto.randomInt(100, 9999)}`
        : `apple_${shortHash}_${crypto.randomBytes(4).toString('hex')}`;
  }
  return username;
}

async function insertAppleUserRow({ username, resolvedSub, resolvedEmail, gateEmail, displayName, gateCheck }) {
  if (gateCheck?.matchedBy === 'invite_code') {
    const redeemed = await redeemCbtInviteCode(db, gateCheck.inviteCode);
    if (!redeemed.ok) {
      const abortErr = new Error(redeemed.error);
      abortErr.resolvedFailure = {
        status: redeemed.status || 403,
        body: { error: redeemed.error, code: redeemed.code },
      };
      throw abortErr;
    }
  }
  const nowIso = new Date().toISOString();
  const vHash = computeVerificationHash(username, resolvedEmail, nowIso);
  const inserted = await db
    .prepare(`
      INSERT INTO users (
        username, email, password_hash, display_name, role, default_closet,
        closet_name, verified_at, verification_hash, profile_completed,
        apple_sub, auth_provider
      ) VALUES (?, ?, ?, ?, 'member', ?, ?, ?, ?, 1, ?, 'apple')
    `)
    .run(
      username,
      resolvedEmail,
      hashPassword(crypto.randomBytes(24).toString('hex')),
      displayName,
      `closet_${username}`,
      '내 옷장',
      nowIso,
      vHash,
      resolvedSub
    );
  const createdId = Number(inserted?.lastInsertRowid || 0);
  if (createdId > 0) {
    await db
      .prepare(
        `INSERT INTO user_identities (user_id, provider, provider_sub, provider_email, email_verified)
         VALUES (?, 'apple', ?, ?, ?)`
      )
      .run(createdId, resolvedSub, resolvedEmail, gateEmail ? 1 : 0);
    await initializeVisionStartForSignup(db, createdId);
    await assignUserRole(db, createdId, 'member');
  }
  return db.prepare("SELECT * FROM users WHERE apple_sub = ? AND auth_provider = 'apple'").get(resolvedSub);
}

async function insertAppleUserTransactional(params) {
  try {
    const createdUser = await db.transaction(() => insertAppleUserRow(params));
    return { ok: true, user: createdUser };
  } catch (err) {
    if (err?.resolvedFailure) {
      return { ok: false, status: err.resolvedFailure.status, body: err.resolvedFailure.body };
    }
    if (isUniqueConstraintError(err)) {
      const racedUser = await findExistingAppleUser(params.resolvedSub, params.resolvedEmail, params.gateEmail);
      if (racedUser && racedUser.role !== 'admin') {
        return { ok: true, user: racedUser };
      }
    }
    throw err;
  }
}

async function createAppleUserWithCbtGate(
  req,
  { resolvedSub, resolvedEmail, gateEmail, fullName },
  extractInviteCode
) {
  const emailOwner = await db
    .prepare('SELECT id, role, auth_provider FROM users WHERE lower(email) = ?')
    .get(resolvedEmail);
  if (emailOwner) {
    const racedUser = await findExistingAppleUser(resolvedSub, resolvedEmail, gateEmail);
    if (racedUser && racedUser.role !== 'admin') return { ok: true, user: racedUser };
    return {
      ok: false,
      status: 409,
      body: {
        error: '이미 다른 방식으로 가입된 이메일 계정입니다. 기존 로그인 방식을 이용해 주세요.',
        code: 'ACCOUNT_EMAIL_CONFLICT',
      },
    };
  }

  let gateCheck = null;
  if (isCbtGateEnabled()) {
    gateCheck = await validateCbtAccess(db, {
      email: gateEmail,
      inviteCode: extractInviteCode(req),
    });
    if (!gateCheck.allowed) {
      const racedUser = await findExistingAppleUser(resolvedSub, resolvedEmail, gateEmail);
      if (racedUser && racedUser.role !== 'admin') return { ok: true, user: racedUser };
      return {
        ok: false,
        status: gateCheck.status || 403,
        body: { error: gateCheck.error, code: gateCheck.code },
      };
    }
  }

  const username = await allocateAppleUsername(resolvedSub);
  const displayName = String(fullName || '').trim().slice(0, 60) || 'Apple 사용자';
  return insertAppleUserTransactional({ username, resolvedSub, resolvedEmail, gateEmail, displayName, gateCheck });
}

async function handleAppleSignIn(req, res, deps) {
  const rate = deps.checkRateLimit(`apple:${req.ip || 'local'}`, deps.limits.MAX_AUTH_ATTEMPTS_PER_WINDOW);
  if (!rate.allowed) {
    return res.status(429).json({
      error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const creds = await resolveAppleCredentials(req.body, deps.verifyAppleIdentityToken);
  if (!creds.ok) return res.status(creds.status).json(creds.body);

  let user = await findExistingAppleUser(creds.resolvedSub, creds.resolvedEmail, creds.gateEmail);
  if (user && user.role === 'admin') {
    return res.status(403).json({ error: '관리자 계정은 소셜 로그인 연동이 허용되지 않습니다.' });
  }
  if (!user) {
    const fullName = req.body?.full_name || req.body?.fullName || '';
    const created = await createAppleUserWithCbtGate(req, { ...creds, fullName }, deps.extractInviteCode);
    if (!created.ok) return res.status(created.status).json(created.body);
    user = created.user;
  }

  // Keep Apple's refresh token (encrypted) so account deletion can revoke it (5.1.1(v)).
  const appleAuthCode = req.body?.code || req.body?.authorizationCode || '';
  if (appleAuthCode) await storeAppleRefreshTokenFromCode(db, user.id, appleAuthCode);

  const token = await deps.issueUserSession(req, res, user);
  const ref = typeof deps.sessionRef === 'function' ? deps.sessionRef(token) : null;
  return res.json({ ok: true, token, ...(ref ? { sessionRef: ref } : {}), user: await deps.formatUserPayload(user) });
}

function handleAuthConfig(_req, res, options) {
  res.setHeader('Cache-Control', 'no-store');
  const cfg = resolveGoogleOAuthConfig(options);
  const appleClientId = String(process.env.APPLE_CLIENT_ID || '').trim();
  const vapid = getVapidConfig();
  return res.json({
    ok: true,
    googleEnabled: Boolean(cfg.googleClientId),
    googleClientId: cfg.googleClientId || null,
    googleOAuthCodeFlowEnabled: cfg.isCodeFlowConfigured,
    appleEnabled: Boolean(appleClientId || isMockAppleAuthAllowed()),
    appleSignInConfigured: Boolean(appleClientId),
    appleClientId: appleClientId || null,
    webPushConfigured: vapid.configured,
    vapidPublicKey: vapid.publicKey,
    dbDialect: DB_DIALECT,
    storageMode: storage.mode,
  });
}

async function resolveGoogleLinkSession(req, getAuthToken) {
  const token = getAuthToken(req);
  if (!token) {
    return { ok: false, status: 401, body: { ok: false, error: '계정 연결을 위해 먼저 로그인해 주세요.', code: 'AUTH_REQUIRED' } };
  }
  const session = await db
    .prepare(
      `SELECT s.expires_at, u.id, u.role, u.username, u.auth_provider
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token IN (?, ?)`
    )
    .get(...sessionTokenLookupKeys(token));
  if (!session || new Date(session.expires_at) < new Date()) {
    return {
      ok: false,
      status: 401,
      body: { ok: false, error: '로그인 세션이 만료되었습니다. 다시 로그인해 주세요.', code: 'AUTH_REQUIRED' },
    };
  }
  if (session.role === 'admin') {
    return {
      ok: false,
      status: 403,
      body: { ok: false, error: '관리자 계정은 소셜 로그인 연동이 허용되지 않습니다.', code: 'ADMIN_SOCIAL_FORBIDDEN' },
    };
  }
  if (session.role === SITE_DEMO_ROLE_CODE || session.username === 'sample_guest' || isOnboardingDemoAccount(session)) {
    return {
      ok: false,
      status: 403,
      body: { ok: false, error: '데모 계정에는 Google 계정을 연결할 수 없습니다.', code: 'DEMO_LINK_FORBIDDEN' },
    };
  }
  return { ok: true, linkUserId: Number(session.id), linkSessionHash: sha256Hex(token) };
}

async function validateGoogleLinkCallbackSession(req, oauthState, { getAuthToken, timingSafeStringEquals }) {
  const linkUserId = Number(oauthState?.linkUserId || 0);
  const expectedHash = String(oauthState?.linkSessionHash || '').trim();
  if (!Number.isInteger(linkUserId) || linkUserId <= 0 || !SHA256_HEX_RE.test(expectedHash)) {
    return false;
  }
  const targetUser = await db
    .prepare('SELECT id, role, username, auth_provider FROM users WHERE id = ?')
    .get(linkUserId);
  if (
    !targetUser ||
    isOnboardingDemoAccount(targetUser) ||
    targetUser.role === 'admin' ||
    targetUser.role === SITE_DEMO_ROLE_CODE ||
    targetUser.username === 'sample_guest'
  ) {
    return false;
  }

  const now = new Date();
  const userSessions = await db.prepare('SELECT token, expires_at FROM sessions WHERE user_id = ?').all(linkUserId);
  const hasOriginatingSession = userSessions.some(
    (row) => row?.token && new Date(row.expires_at) >= now && timingSafeStringEquals(expectedHash, storedSessionTokenDigest(row.token))
  );
  if (!hasOriginatingSession) return false;

  const reqToken = getAuthToken(req);
  if (reqToken) {
    const reqSession = await db
      .prepare('SELECT user_id, expires_at FROM sessions WHERE token IN (?, ?)')
      .get(...sessionTokenLookupKeys(reqToken));
    if (reqSession && new Date(reqSession.expires_at) >= now && Number(reqSession.user_id) !== linkUserId) {
      return false;
    }
  }
  return true;
}

async function findExistingGoogleOrEmailUser(claims) {
  const resolvedSub = String(claims?.sub || '').trim();
  const resolvedEmail = String(claims?.email || '').trim().toLowerCase();
  const emailVerified = claims?.email_verified === true || claims?.email_verified === 'true';
  const configuredChairmanEmail = String(process.env.CHAIRMAN_EMAIL || 'raymond@ainvtry.com')
    .trim()
    .toLowerCase();
  const isVerifiedChairmanClaim = emailVerified && Boolean(resolvedEmail) && resolvedEmail === configuredChairmanEmail;

  const existingIdentity = resolvedSub
    ? await db.prepare("SELECT user_id FROM user_identities WHERE provider = 'google' AND provider_sub = ?").get(resolvedSub)
    : null;
  const existingGoogleUser = existingIdentity
    ? await db.prepare('SELECT id FROM users WHERE id = ?').get(existingIdentity.user_id)
    : resolvedSub
      ? await db.prepare("SELECT id FROM users WHERE apple_sub = ? AND auth_provider = 'google'").get(resolvedSub)
      : null;
  const existingEmailUser = resolvedEmail
    ? await db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(resolvedEmail)
    : null;
  const hasAccount = Boolean(existingGoogleUser || existingEmailUser);
  return { hasAccount, skipsGate: hasAccount || isVerifiedChairmanClaim };
}

async function retryExistingGoogleIdentity(claims, googleUserDeps, peopleProfile) {
  const resolvedSub = String(claims?.sub || '').trim();
  if (!resolvedSub) return null;
  const identity = await db
    .prepare("SELECT user_id FROM user_identities WHERE provider = 'google' AND provider_sub = ?")
    .get(resolvedSub);
  if (!identity) return null;
  return resolveOrCreateGoogleUser(db, claims, { ...googleUserDeps, linkUserId: null, peopleProfile, mustExist: true });
}

async function resolveGoogleWithoutCbtGate(claims, { linkUserId, peopleProfile, googleUserDeps, mustExist }) {
  try {
    const resolved = await resolveOrCreateGoogleUser(db, claims, { ...googleUserDeps, linkUserId, peopleProfile, mustExist });
    if (!linkUserId && resolved?.code === 'ACCOUNT_EMAIL_CONFLICT') {
      const retried = await retryExistingGoogleIdentity(claims, googleUserDeps, peopleProfile);
      if (retried) return retried;
    }
    return resolved;
  } catch (err) {
    if (!linkUserId && isUniqueConstraintError(err)) {
      const retried = await retryExistingGoogleIdentity(claims, googleUserDeps, peopleProfile);
      if (retried) return retried;
    }
    throw err;
  }
}

async function resolveGoogleUserWithCbtGate(
  claims,
  { linkUserId = null, peopleProfile = null, inviteCode = '' } = {}
) {
  const googleUserDeps = { hashPassword, computeVerificationHash, assignUserRole };
  // An account found here and deleted before the next step must not be made again without a new sign-up.
  const { hasAccount: mustExist, skipsGate } = linkUserId
    ? { hasAccount: false, skipsGate: false }
    : await findExistingGoogleOrEmailUser(claims);
  if (linkUserId || !isCbtGateEnabled()) {
    return resolveGoogleWithoutCbtGate(claims, { linkUserId, peopleProfile, googleUserDeps, mustExist });
  }
  if (skipsGate) {
    return resolveOrCreateGoogleUser(db, claims, { ...googleUserDeps, linkUserId: null, peopleProfile, mustExist });
  }

  const gateCheck = await validateCbtAccess(db, {
    email: String(claims?.email || '').trim().toLowerCase(),
    inviteCode,
  });
  if (!gateCheck.allowed) {
    const retried = await retryExistingGoogleIdentity(claims, googleUserDeps, peopleProfile);
    if (retried) return retried;
    return { ok: false, status: gateCheck.status || 403, code: gateCheck.code, error: gateCheck.error };
  }

  try {
    return await db.transaction(async () => {
      if (gateCheck.matchedBy === 'invite_code') {
        const redeemed = await redeemCbtInviteCode(db, gateCheck.inviteCode);
        if (!redeemed.ok) {
          const abortErr = new Error(redeemed.error);
          abortErr.resolvedFailure = { ok: false, status: redeemed.status || 403, code: redeemed.code, error: redeemed.error };
          throw abortErr;
        }
      }
      const resolved = await resolveOrCreateGoogleUser(db, claims, { ...googleUserDeps, linkUserId: null, peopleProfile });
      if (!resolved.ok) {
        const abortErr = new Error(resolved.error || 'google_auth_failed');
        abortErr.resolvedFailure = resolved;
        throw abortErr;
      }
      return resolved;
    });
  } catch (err) {
    const isRaceFailure =
      isUniqueConstraintError(err) ||
      err?.resolvedFailure?.code === 'ACCOUNT_EMAIL_CONFLICT' ||
      err?.resolvedFailure?.status === 403;
    if (isRaceFailure) {
      const retried = await retryExistingGoogleIdentity(claims, googleUserDeps, peopleProfile);
      if (retried) return retried;
    }
    if (err?.resolvedFailure) return err.resolvedFailure;
    throw err;
  }
}

function setGoogleOAuthStateCookie(req, res, payload, stateSecret, deps) {
  const signedCookie = signOAuthStateCookie(payload, stateSecret);
  const secureAttr = deps.isHttpsRequest(req) ? '; Secure' : '';
  deps.appendSetCookieHeader(
    res,
    `${OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(signedCookie)}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secureAttr}`
  );
}

async function handleGoogleStart(req, res, deps) {
  res.setHeader('Cache-Control', 'no-store');
  const rate = deps.checkRateLimit(`google-start:${req.ip || 'local'}`, MAX_GOOGLE_OAUTH_FLOW_PER_WINDOW);
  if (!rate.allowed) {
    return res.status(429).json({
      ok: false,
      error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
  }
  const cfg = resolveGoogleOAuthConfig(deps.options);
  if (!cfg.isCodeFlowConfigured || !cfg.stateSecret) {
    return res.status(503).json({ ok: false, error: 'google_sign_in_not_configured', code: 'GOOGLE_AUTH_NOT_CONFIGURED' });
  }

  const returnTo = sanitizeAppReturnTo(typeof req.query?.returnTo === 'string' ? req.query.returnTo : '/app', '/app');
  const mode = String(req.query?.mode || '').trim().toLowerCase();
  let linkUserId = null;
  let linkSessionHash = null;
  if (mode === 'link') {
    const linkCheck = await resolveGoogleLinkSession(req, deps.getAuthToken);
    if (!linkCheck.ok) return res.status(linkCheck.status).json(linkCheck.body);
    linkUserId = linkCheck.linkUserId;
    linkSessionHash = linkCheck.linkSessionHash;
  }

  const state = (returnTo === WEB_DELETION_PATH ? 'web.' : '') + crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const { codeVerifier, codeChallenge } = createPkceChallenge();
  const redirectUri = `${resolvePublicOrigin(req)}/api/auth/google/callback`;
  const inviteCode = String(req.query?.inviteCode || req.query?.cbtInviteCode || '').trim().slice(0, 64);

  setGoogleOAuthStateCookie(
    req,
    res,
    { state, nonce, codeVerifier, returnTo, linkUserId, redirectUri, ...(linkSessionHash ? { linkSessionHash } : {}), ...(inviteCode ? { inviteCode } : {}) },
    cfg.stateSecret,
    deps
  );
  return res.redirect(
    302,
    buildGoogleAuthorizationUrl({ clientId: cfg.googleClientId, redirectUri, state, nonce, codeChallenge })
  );
}

async function validateGoogleCallbackState(req, cfg, deps) {
  // Even when the cookie expires, a browser sign-in error has a fixed web destination.
  // Only verified state controls successful sign-in.
  const oauthState = verifyOAuthStateCookie(getNamedCookie(req, OAUTH_STATE_COOKIE_NAME), cfg.stateSecret);
  const browserDeletion = oauthState?.returnTo === WEB_DELETION_PATH || String(req.query?.state || '').startsWith('web.');
  const loginPath = browserDeletion ? WEB_DELETION_PATH : '/app/login';
  const rate = deps.checkRateLimit(`google-cb:${req.ip || 'local'}`, MAX_GOOGLE_OAUTH_FLOW_PER_WINDOW);
  if (!rate.allowed) {
    return { ok: false, redirect: buildAuthRedirectUrl(loginPath, 'auth_error', 'rate_limited') };
  }
  const oauthError = String(req.query?.error || '').trim();
  if (oauthError) {
    const code = oauthError === 'access_denied' ? 'access_denied' : 'google_oauth_error';
    return { ok: false, redirect: buildAuthRedirectUrl(loginPath, 'auth_error', code) };
  }
  if (!cfg.isCodeFlowConfigured || !cfg.stateSecret) {
    return { ok: false, redirect: buildAuthRedirectUrl(loginPath, 'auth_error', 'google_not_configured') };
  }

  if (!oauthState || !oauthState.state || !oauthState.nonce || !oauthState.codeVerifier) {
    return { ok: false, redirect: buildAuthRedirectUrl(loginPath, 'auth_error', 'oauth_state_invalid') };
  }
  const returnTo = sanitizeAppReturnTo(oauthState.returnTo, '/app');
  const errorBasePath = oauthState.linkUserId ? returnTo : loginPath;
  if (!deps.timingSafeStringEquals(oauthState.state, String(req.query?.state || '').trim())) {
    return { ok: false, redirect: buildAuthRedirectUrl(errorBasePath, 'auth_error', 'oauth_state_mismatch') };
  }
  const authCode = String(req.query?.code || '').trim();
  if (!authCode || authCode.length > 2048) {
    return { ok: false, redirect: buildAuthRedirectUrl(errorBasePath, 'auth_error', 'missing_auth_code') };
  }
  if (oauthState.linkUserId && !(await validateGoogleLinkCallbackSession(req, oauthState, deps))) {
    return { ok: false, redirect: buildAuthRedirectUrl(errorBasePath, 'auth_error', 'link_session_invalid') };
  }
  const remainingTtlMs = Math.max(
    1000,
    Math.min(10 * 60 * 1000, Number(oauthState.exp) - Date.now())
  );
  const stateUse = await consumeDistributedRateLimit(
    db,
    `oauth-state-used:${sha256Hex(oauthState.state)}`,
    { maxCount: 1, windowMs: remainingTtlMs }
  );
  if (!stateUse.allowed) {
    return { ok: false, redirect: buildAuthRedirectUrl(errorBasePath, 'auth_error', 'oauth_state_invalid') };
  }
  return { ok: true, oauthState, returnTo, errorBasePath, authCode };
}

async function exchangeAndVerifyGoogleCallback(req, oauthState, authCode, cfg, resolvers) {
  let idToken;
  let accessToken = '';
  try {
    const exchanged = await resolvers.googleCodeExchanger({
      code: authCode,
      clientId: cfg.googleClientId,
      clientSecret: cfg.googleClientSecret,
      redirectUri: oauthState.redirectUri || `${resolvePublicOrigin(req)}/api/auth/google/callback`,
      codeVerifier: oauthState.codeVerifier,
    });
    idToken = exchanged?.idToken;
    accessToken = String(exchanged?.accessToken || '').trim();
  } catch {
    return { ok: false, errorCode: 'token_exchange_failed' };
  }

  let claims;
  try {
    claims = await resolvers.googleVerifier(idToken, cfg.googleClientId, { expectedNonce: oauthState.nonce });
  } catch {
    return { ok: false, errorCode: 'invalid_google_token' };
  }

  // People 스코프 플래그가 켜진 경우에만 Google People API를 호출한다.
  const peopleProfile =
    isGooglePeopleScopesEnabled() && accessToken && !oauthState.linkUserId
      ? await Promise.resolve(resolvers.googlePeopleFetcher(accessToken)).catch(() => ({
          gender: null,
          age: null,
          ageGroup: null,
        }))
      : null;
  return { ok: true, claims, peopleProfile };
}

async function handleGoogleCallback(req, res, deps, resolvers) {
  res.setHeader('Cache-Control', 'no-store');
  clearGoogleOAuthStateCookie(req, res, deps);
  const cfg = resolveGoogleOAuthConfig(deps.options);

  const check = await validateGoogleCallbackState(req, cfg, deps);
  if (!check.ok) return res.redirect(302, check.redirect);
  const { oauthState, returnTo, errorBasePath, authCode } = check;

  const exchanged = await exchangeAndVerifyGoogleCallback(req, oauthState, authCode, cfg, resolvers);
  if (!exchanged.ok) {
    return res.redirect(302, buildAuthRedirectUrl(errorBasePath, 'auth_error', exchanged.errorCode));
  }

  const resolved = await resolveGoogleUserWithCbtGate(exchanged.claims, {
    linkUserId: oauthState.linkUserId || null,
    peopleProfile: exchanged.peopleProfile,
    inviteCode: String(oauthState.inviteCode || ''),
  });
  if (!resolved.ok) {
    return res.redirect(
      302,
      buildAuthRedirectUrl(errorBasePath, 'auth_error', String(resolved.code || 'google_auth_failed').toLowerCase())
    );
  }

  try {
    await deps.issueUserSession(req, res, resolved.user);
  } catch (err) {
    if (err?.code !== 'SESSION_NOT_ISSUED') throw err;
    return res.redirect(302, buildAuthRedirectUrl(errorBasePath, 'auth_error', 'account_gone'));
  }
  const resultTag = resolved.linked ? 'google_linked' : resolved.isNewUser ? 'google_new' : 'google_ok';
  return res.redirect(302, buildAuthRedirectUrl(returnTo, 'auth_result', resultTag));
}

function validateGoogleOneTapCredential(req, options) {
  const rawCredential = String(req.body?.credential || '').trim();
  if (!rawCredential) {
    return { ok: false, status: 400, body: { success: false, error: '유효한 Google Credential(ID 토큰)이 필요합니다.', code: 'INVALID_CREDENTIAL' } };
  }
  if (rawCredential.length > 4096 || rawCredential.split('.').length !== 3) {
    return { ok: false, status: 400, body: { success: false, error: '잘못된 형식의 Google 인증 토큰입니다.', code: 'MALFORMED_CREDENTIAL' } };
  }
  const { googleClientId } = resolveGoogleOAuthConfig(options);
  if (!googleClientId) {
    return { ok: false, status: 503, body: { success: false, error: 'google_sign_in_not_configured', code: 'GOOGLE_AUTH_NOT_CONFIGURED' } };
  }
  return { ok: true, rawCredential, googleClientId };
}

async function handleGoogleOneTap(req, res, deps, googleVerifier) {
  const rate = deps.checkRateLimit(`google:${req.ip || 'local'}`, deps.limits.MAX_AUTH_ATTEMPTS_PER_WINDOW);
  if (!rate.allowed) {
    return res.status(429).json({
      success: false,
      error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
  }

  const input = validateGoogleOneTapCredential(req, deps.options);
  if (!input.ok) return res.status(input.status).json(input.body);

  let claims;
  try {
    claims = await googleVerifier(input.rawCredential, input.googleClientId);
  } catch {
    return res.status(401).json({
      success: false,
      error: '유효하지 않거나 만료된 Google 인증 토큰입니다.',
      code: 'INVALID_GOOGLE_TOKEN',
    });
  }

  const resolved = await resolveGoogleUserWithCbtGate(claims, { inviteCode: deps.extractInviteCode(req) });
  if (!resolved.ok) {
    return res.status(resolved.status || 400).json({ success: false, error: resolved.error, code: resolved.code });
  }

  const token = await deps.issueUserSession(req, res, resolved.user);
  const ref = typeof deps.sessionRef === 'function' ? deps.sessionRef(token) : null;
  return res.json({ ok: true, token, ...(ref ? { sessionRef: ref } : {}), isNewUser: resolved.isNewUser, user: await deps.formatUserPayload(resolved.user) });
}

async function handleLogout(req, res, deps) {
  const token = deps.getAuthToken(req);
  const requestedRef = req.body?.sessionRef;
  if (typeof requestedRef === 'string') {
    const currentRef =
      token && typeof deps.sessionRef === 'function' ? deps.sessionRef(token) : null;
    if (!currentRef || !deps.timingSafeStringEquals(requestedRef, currentRef)) {
      return res.json({ ok: true, skipped: true });
    }
  }
  if (token) {
    await db.prepare('DELETE FROM sessions WHERE token IN (?, ?)').run(...sessionTokenLookupKeys(token));
  }
  deps.clearSessionCookie(req, res);
  return res.json({ ok: true });
}

export function registerAuthOAuthRoutes(router, deps) {
  const resolvers = {
    googleVerifier: deps.options?.verifyGoogleIdToken || verifyGoogleIdTokenJwks,
    googleCodeExchanger: deps.options?.exchangeGoogleAuthCode || exchangeGoogleAuthCode,
    googlePeopleFetcher: deps.options?.fetchGooglePeopleProfile || fetchGooglePeopleProfile,
  };

  router.post('/auth/apple', (req, res) => handleAppleSignIn(req, res, deps));
  router.get('/auth/config', (req, res) => handleAuthConfig(req, res, deps.options));
  router.get('/auth/google/start', (req, res) => handleGoogleStart(req, res, deps));
  router.get('/auth/google/callback', (req, res) => handleGoogleCallback(req, res, deps, resolvers));
  router.post('/auth/google', (req, res) => handleGoogleOneTap(req, res, deps, resolvers.googleVerifier));
  router.post('/auth/logout', (req, res) => handleLogout(req, res, deps));
}
