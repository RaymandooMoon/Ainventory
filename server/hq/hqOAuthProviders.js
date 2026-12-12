/**
 * Google + GitHub login for HQ (decision #8). Authorization Code + PKCE.
 * Google reuses the iNVTRY JWKS verifier; GitHub reads the verified primary
 * email. Client ids/secrets come only from env; nothing is logged.
 */
import crypto from 'node:crypto';
import {
  createPkceChallenge,
  exchangeGoogleAuthCode,
  verifyGoogleIdTokenJwks,
} from '../googleOAuthService.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GITHUB_AUTH_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_API = 'https://api.github.com';

export function resolveHqOAuthClient(provider, env = process.env) {
  if (provider === 'google') {
    const clientId = String(env.HQ_GOOGLE_OAUTH_CLIENT_ID || env.GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = String(env.HQ_GOOGLE_OAUTH_CLIENT_SECRET || env.GOOGLE_CLIENT_SECRET || '').trim();
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }
  if (provider === 'github') {
    const clientId = String(env.HQ_GITHUB_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = String(env.HQ_GITHUB_OAUTH_CLIENT_SECRET || '').trim();
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }
  return null;
}

export function createHqOAuthStart() {
  const pkce = createPkceChallenge();
  return {
    state: crypto.randomUUID(),
    nonce: crypto.randomUUID(),
    codeVerifier: pkce.codeVerifier,
    codeChallenge: pkce.codeChallenge,
  };
}

export function buildHqAuthorizationUrl(provider, { clientId, redirectUri, state, nonce, codeChallenge }) {
  const common = { client_id: clientId, redirect_uri: redirectUri, state, code_challenge: codeChallenge, code_challenge_method: 'S256' };
  if (provider === 'google') {
    const params = new URLSearchParams({ ...common, response_type: 'code', scope: 'openid email profile', nonce, prompt: 'select_account' });
    return `${GOOGLE_AUTH_URL}?${params.toString()}`;
  }
  const params = new URLSearchParams({ ...common, scope: 'read:user user:email', allow_signup: 'true' });
  return `${GITHUB_AUTH_URL}?${params.toString()}`;
}

async function fetchJson(fetchImpl, url, init, label) {
  const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`${label} failed (${res.status})`);
  return res.json();
}

async function exchangeGithubProfile({ code, client, redirectUri, codeVerifier, fetchImpl }) {
  const form = new URLSearchParams({
    client_id: client.clientId,
    client_secret: client.clientSecret,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });
  const token = await fetchJson(fetchImpl, GITHUB_TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  }, 'GitHub token exchange');
  const accessToken = String(token?.access_token || '');
  if (!accessToken) throw new Error('GitHub token exchange returned no access_token');
  const headers = { Accept: 'application/vnd.github+json', Authorization: `Bearer ${accessToken}`, 'User-Agent': 'hq-login' };
  const user = await fetchJson(fetchImpl, `${GITHUB_API}/user`, { headers }, 'GitHub user lookup');
  const emails = await fetchJson(fetchImpl, `${GITHUB_API}/user/emails`, { headers }, 'GitHub email lookup');
  const primary = Array.isArray(emails) ? emails.find((e) => e?.primary && e?.verified) : null;
  if (!user?.id) throw new Error('GitHub user lookup returned no id');
  return {
    provider: 'github',
    subject: String(user.id),
    email: primary?.email || null,
    displayName: user.name || user.login || null,
    // Used only for the signup risk score (masterplan H); never stored.
    accountCreatedAt: typeof user.created_at === 'string' ? user.created_at : null,
  };
}

async function exchangeGoogleProfile({ code, client, redirectUri, codeVerifier, nonce, fetchImpl, verifyIdToken }) {
  const { idToken } = await exchangeGoogleAuthCode({
    code,
    clientId: client.clientId,
    clientSecret: client.clientSecret,
    redirectUri,
    codeVerifier,
    fetchImpl,
  });
  if (!nonce) throw new Error('Google login requires a nonce');
  const claims = await verifyIdToken(idToken, client.clientId, { expectedNonce: nonce, fetchImpl });
  if (!claims?.sub) throw new Error('Google ID token has no subject');
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  const email = verified ? claims.email || null : null;
  return { provider: 'google', subject: String(claims.sub), email, displayName: claims.name || null, locale: claims.locale };
}

/** Exchanges an authorization code for a verified profile. */
export async function exchangeHqOAuthProfile(provider, args) {
  const deps = { fetchImpl: fetch, verifyIdToken: verifyGoogleIdTokenJwks, ...args };
  if (provider === 'google') return exchangeGoogleProfile(deps);
  if (provider === 'github') return exchangeGithubProfile(deps);
  throw new Error('HQ_UNKNOWN_PROVIDER');
}
