/**
 * HQ login routes: /auth/:provider/start, /auth/:provider/callback,
 * /auth/logout, and a mock login that exists only outside production.
 */
import { resolveOAuthStateSecret, resolvePublicOrigin, signOAuthStateCookie, verifyOAuthStateCookie } from '../googleOAuthService.js';
import { HQ_POLICY_FROM, isNewHqPolicyInForce } from '../../src/shared/hqPolicyDate.js';
import { consumeDistributedRateLimit } from '../rateLimitStore.js';
import {
  HQ_AGE_COOKIE,
  HQ_BRAND,
  HQ_MOCK_SUBJECT_PREFIX,
  HQ_OAUTH_STATE_COOKIE,
  HQ_SESSION_TTL_MS,
  hqSessionCookieName,
  isHqMockAuthAllowed,
  isProductionRuntime,
} from './hqConfig.js';
import { decideHqSignup, resolveHqSignupPolicy, scoreHqSignup } from './hqAbuseGuard.js';
import { appendHqAudit } from './hqAuditLog.js';
import { asyncRoute, cookieOptions, hqClientIpKey, readCookie, resolveHqClientIp } from './hqHttp.js';
import { buildHqAuthorizationUrl, createHqOAuthStart, exchangeHqOAuthProfile, resolveHqOAuthClient } from './hqOAuthProviders.js';
import { resolveHqRealtimeConfig } from './hqRealtime.js';
import { HQ_PROVIDERS, createHqSession, findHqUserId, hqSessionTag, hqUserIdExists, refreshHqUser, resolveHqSession, revokeHqSession, upsertHqUser } from './hqUserStore.js';
import { ensureDefaultWorkspace, listWorkspacesForUser } from './hqWorkspaceService.js';

const STATE_TTL_MS = 10 * 60 * 1000;
const LOGIN_DONE_PATH = '/hq/';
const DELETE_SCREEN_PATH = '/hq/?view=account&do=delete';

function definedOnly(obj) {
  return Object.fromEntries(Object.entries(obj || {}).filter(([, v]) => v !== undefined));
}

/** Production requires a dedicated secret; the shared fallback may derive from a public client id. */
function stateSecret(env) {
  const explicit = String(env.HQ_OAUTH_STATE_SECRET || '').trim();
  if (isProductionRuntime(env)) return explicit.length >= 32 ? explicit : '';
  return explicit.length >= 16 ? explicit : resolveOAuthStateSecret();
}

function redirectUriFor(req, env, provider) {
  const origin = String(env.HQ_PUBLIC_ORIGIN || '').trim() || resolvePublicOrigin(req);
  return `${origin}${HQ_BRAND.apiBase}/auth/${provider}/callback`;
}

function rateLimitAuth(db, env) {
  return asyncRoute(async (req, res, next) => {
    const verdict = await consumeDistributedRateLimit(db, `hq:auth:${hqClientIpKey(resolveHqClientIp(req, env))}`, { maxCount: 20, windowMs: 60_000 });
    if (!verdict.allowed) {
      res.set('Retry-After', String(verdict.retryAfterSec));
      return res.status(429).json({ ok: false, error: 'HQ_RATE_LIMITED' });
    }
    return next();
  });
}

/**
 * Signup gate (masterplan H): existing users always pass; a new signup is
 * scored, and turned away only while signups are paused or risky signups
 * are blocked. A refusal stores nothing but an audit line without personal data.
 */
async function checkSignup(db, env, profile) {
  const memberId = await findHqUserId(db, profile.provider, profile.subject);
  const isNewUser = !memberId;
  const risk = isNewUser ? scoreHqSignup(profile) : null;
  const decision = decideHqSignup({ isNewUser, score: risk?.score ?? 100 }, resolveHqSignupPolicy(env));
  if (decision !== 'allow') {
    await appendHqAudit(db, {
      actor: 'system',
      action: 'user.signup_refused',
      meta: { provider: profile.provider, decision, riskScore: risk.score, riskReasons: risk.reasons.join(',') },
    });
  }
  return { decision, risk, isNewUser, memberId };
}

/**
 * Signs a user in: creates a personal workspace on first login and sets the session cookie.
 * `onlyId` is the member the check found. When that account is gone, the answer is null: a sign-in never makes an account again.
 */
async function completeLogin(db, env, res, profile, { risk = null, ageConfirmedAt = null, onlyId = null } = {}) {
  const saved = onlyId ? await refreshHqUser(db, profile, onlyId) : await upsertHqUser(db, profile, undefined, { ageConfirmedAt });
  if (!saved) return null;
  const { user, created } = saved;
  const workspace = await ensureDefaultWorkspace(db, user.id, { name: 'My HQ' });
  const session = await createHqSession(db, user.id, undefined, {
    audit: {
      workspaceId: workspace.id,
      actor: user.id,
      action: created ? 'user.signup' : 'user.login',
      meta: created && risk ? { provider: profile.provider, riskScore: risk.score, riskReasons: risk.reasons.join(',') } : { provider: profile.provider },
    },
  });
  res.cookie(hqSessionCookieName(env), session.rawToken, cookieOptions(env, HQ_SESSION_TTL_MS));
  return { user, workspace };
}

/**
 * The age question lives in one signed cookie: the callback of a first sign-in writes it with the
 * provider, the button's POST marks it answered, and the next start uses it up.
 */
function writeAgeCookie(res, env, provider, confirmedAt = null, exp = Date.now() + STATE_TTL_MS) {
  const value = signOAuthStateCookie({ purpose: 'age', provider, confirmedAt, exp }, stateSecret(env));
  res.cookie(HQ_AGE_COOKIE, value, cookieOptions(env, STATE_TTL_MS));
}

function readAgeCookie(req, env) {
  const saved = verifyOAuthStateCookie(readCookie(req, HQ_AGE_COOKIE), stateSecret(env));
  return saved?.purpose === 'age' && HQ_PROVIDERS.includes(saved.provider) ? saved : null;
}

/** The age question starts together with the policy that names it. */
const asksAge = (env) => isNewHqPolicyInForce(Date.now(), (!isProductionRuntime(env) && env.HQ_AGE_GATE_FROM) || HQ_POLICY_FROM);

function askAge(res, env, provider) {
  writeAgeCookie(res, env, provider);
  return res.redirect(302, `${LOGIN_DONE_PATH}?signup=age`);
}

/** Answered by the button on /hq only: the CSRF header keeps other sites and plain links out. */
function confirmAgeHandler(env) {
  return (req, res) => {
    const asked = readAgeCookie(req, env);
    if (!asked) return res.status(409).json({ ok: false, error: 'HQ_AGE_NOT_ASKED' });
    // The answer keeps the question's own ten minutes, however often it is sent.
    writeAgeCookie(res, env, asked.provider, asked.confirmedAt ?? Date.now(), asked.exp);
    return res.json({ ok: true, provider: asked.provider });
  };
}

function startHandler(db, env) {
  return asyncRoute(async (req, res) => {
    const provider = String(req.params.provider);
    const client = resolveHqOAuthClient(provider, env);
    const secret = stateSecret(env);
    if (!client || !secret) return res.status(503).json({ ok: false, error: 'HQ_OAUTH_NOT_CONFIGURED' });
    const answered = readAgeCookie(req, env);
    // The moment the button was pressed; it is what the account keeps.
    const age14At = answered?.provider === provider ? answered.confirmedAt : null;
    res.clearCookie(HQ_AGE_COOKIE, cookieOptions(env));
    // Signing in again before a deletion is tied to the account that asked; nobody signed in means an ordinary sign-in.
    const signedInAs = (await resolveHqSession(db, readCookie(req, hqSessionCookieName(env))))?.id;
    const deletes = req.query.next === 'delete' ? signedInAs : undefined;
    const start = createHqOAuthStart();
    const redirectUri = redirectUriFor(req, env, provider);
    const cookie = signOAuthStateCookie({ provider, state: start.state, nonce: start.nonce, codeVerifier: start.codeVerifier, age14At, deletes, signedInAs, exp: Date.now() + STATE_TTL_MS }, secret);
    res.cookie(HQ_OAUTH_STATE_COOKIE, cookie, cookieOptions(env, STATE_TTL_MS));
    return res.redirect(302, buildHqAuthorizationUrl(provider, { clientId: client.clientId, redirectUri, ...start }));
  });
}

function callbackHandler(db, env, deps) {
  return asyncRoute(async (req, res) => {
    const provider = String(req.params.provider);
    const client = resolveHqOAuthClient(provider, env);
    const saved = verifyOAuthStateCookie(readCookie(req, HQ_OAUTH_STATE_COOKIE), stateSecret(env));
    res.clearCookie(HQ_OAUTH_STATE_COOKIE, cookieOptions(env));
    if (String(req.query.error || '') === 'access_denied') {
      return res.redirect(302, saved?.deletes ? `${DELETE_SCREEN_PATH}&auth_error=cancelled` : `${LOGIN_DONE_PATH}?auth_error=cancelled`);
    }
    const code = String(req.query.code || '');
    if (!client || !saved || saved.provider !== provider || saved.state !== String(req.query.state || '') || !code) {
      return res.redirect(302, `${LOGIN_DONE_PATH}?auth_error=failed`);
    }
    let profile;
    try {
      profile = await exchangeHqOAuthProfile(provider, {
        code, client, redirectUri: redirectUriFor(req, env, provider), codeVerifier: saved.codeVerifier, nonce: saved.nonce, ...definedOnly(deps),
      });
    } catch {
      return res.redirect(302, `${LOGIN_DONE_PATH}?auth_error=failed`);
    }
    // Another identity picked on the way to a deletion neither signs in nor signs up.
    if (saved.deletes && (await findHqUserId(db, profile.provider, profile.subject)) !== saved.deletes) {
      return res.redirect(302, `${DELETE_SCREEN_PATH}&auth_error=other_account`);
    }
    const gate = await checkSignup(db, env, profile);
    if (gate.decision !== 'allow') return res.redirect(302, `${LOGIN_DONE_PATH}?signup=${gate.decision}`);
    // This sign-in began in the browser of a member whose account was deleted since: it ends here instead of joining again.
    if (gate.isNewUser && saved.signedInAs && !(await hqUserIdExists(db, saved.signedInAs))) return res.redirect(302, LOGIN_DONE_PATH);
    // A new member answers the age question once; until then no account or workspace is made.
    const requireAge = asksAge(env);
    const ageConfirmedAt = requireAge && Number.isFinite(saved.age14At) ? new Date(saved.age14At) : null;
    if (requireAge && gate.isNewUser && !ageConfirmedAt) return askAge(res, env, provider);
    const login = await completeLogin(db, env, res, profile, { risk: gate.risk, ageConfirmedAt, onlyId: saved.deletes || gate.memberId });
    // The account was deleted between the check and the sign-in. Joining again is the person's own next step.
    if (!login) return requireAge && !saved.deletes ? askAge(res, env, provider) : res.redirect(302, LOGIN_DONE_PATH);
    return res.redirect(302, saved.deletes ? DELETE_SCREEN_PATH : LOGIN_DONE_PATH);
  });
}

function mockLoginHandler(db, env) {
  return asyncRoute(async (req, res) => {
    if (!isHqMockAuthAllowed(env)) return res.status(404).json({ ok: false, error: 'HQ_NOT_FOUND' });
    const body = req.body || {};
    const provider = HQ_PROVIDERS.includes(body.provider) ? body.provider : 'github';
    const profile = {
      provider,
      subject: `${HQ_MOCK_SUBJECT_PREFIX}${String(body.subject || 'user').slice(0, 64)}`,
      email: body.email,
      displayName: body.displayName,
      locale: body.locale,
      accountCreatedAt: body.accountCreatedAt,
    };
    const gate = await checkSignup(db, env, profile);
    if (gate.decision !== 'allow') return res.status(403).json({ ok: false, error: gate.decision === 'paused' ? 'HQ_SIGNUPS_PAUSED' : 'HQ_SIGNUP_REVIEW' });
    const result = await completeLogin(db, env, res, profile, { risk: gate.risk });
    return res.json({ ok: true, ...result });
  });
}

export function registerHqAuthRoutes(router, { db, env, fetchImpl, verifyIdToken, publish }) {
  const providerGuard = (req, res, next) =>
    HQ_PROVIDERS.includes(String(req.params.provider)) ? next() : res.status(404).json({ ok: false, error: 'HQ_NOT_FOUND' });
  router.use('/auth', rateLimitAuth(db, env));
  router.get('/auth/:provider/start', providerGuard, startHandler(db, env));
  router.get('/auth/:provider/callback', providerGuard, callbackHandler(db, env, { fetchImpl, verifyIdToken }));
  router.post('/auth/age', confirmAgeHandler(env));
  router.post('/auth/mock', mockLoginHandler(db, env));
  router.post('/auth/logout', asyncRoute(async (req, res) => {
    const token = readCookie(req, hqSessionCookieName(env));
    const userId = await revokeHqSession(db, token);
    if (userId && resolveHqRealtimeConfig(env)) {
      const tag = hqSessionTag(token);
      void listWorkspacesForUser(db, userId)
        .then(rooms => Promise.all(rooms.map(room => publish.revokeSession(room.id, userId, tag))))
        .catch(() => console.warn('[hq-realtime] session revoke failed'));
    }
    res.clearCookie(hqSessionCookieName(env), cookieOptions(env));
    return res.json({ ok: true });
  }));
}
