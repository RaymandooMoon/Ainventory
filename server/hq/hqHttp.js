/**
 * Small HTTP helpers shared by the HQ routers: cookies, CSRF header gate,
 * session resolution and uniform JSON errors.
 */
import { HQ_ACCOUNT_HEADER, HQ_CSRF_HEADER, hqSessionCookieName, isProductionRuntime } from './hqConfig.js';
import { consumeDistributedRateLimit } from '../rateLimitStore.js';
import { resolveHqSession } from './hqUserStore.js';
import { HQ_MANAGER_ROLES, HqError, getWorkspaceForMember } from './hqWorkspaceService.js';

export function readCookie(req, name) {
  const header = String(req.headers?.cookie || '');
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

export function cookieOptions(env, maxAgeMs) {
  return {
    httpOnly: true,
    secure: isProductionRuntime(env),
    sameSite: 'lax',
    path: '/',
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}

/** State-changing requests must carry a custom header, which a cross-site form cannot send. */
export function requireCsrfHeader(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  // MCP uses a bearer token, never the session cookie, so a cross-site form cannot ride it.
  if (req.path === '/mcp') return next();
  // The maintenance route is called by the scheduler with a token, never with the session cookie.
  if (req.path === '/internal/maintenance') return next();
  if (String(req.headers[HQ_CSRF_HEADER] || '') !== '1') {
    return res.status(403).json({ ok: false, error: 'HQ_CSRF_HEADER_REQUIRED' });
  }
  return next();
}

export function requireHqUser(db, env = process.env) {
  return async (req, res, next) => {
    try {
      const user = await resolveHqSession(db, readCookie(req, hqSessionCookieName(env)));
      if (!user) return res.status(401).json({ ok: false, error: 'HQ_AUTH_REQUIRED' });
      const shown = req.headers[HQ_ACCOUNT_HEADER];
      if (shown !== undefined && shown !== user.id) return res.status(409).json({ ok: false, error: 'HQ_ACCOUNT_CHANGED' });
      req.hqUser = user;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

function expandIpv6(ip) {
  const [head, tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const missing = ip.includes('::') ? Math.max(0, 8 - left.length - right.length) : 0;
  return [...left, ...Array(missing).fill('0'), ...right];
}

/**
 * Rate-limit bucket for a client address: IPv4 as is (also when IPv4-mapped),
 * IPv6 by its /64 so one host cannot rotate through its own prefix.
 * Which address Express reports depends on `trust proxy` (server/start.js).
 */
export function hqClientIpKey(ip) {
  const raw = String(ip || '').trim().toLowerCase().replace(/%.*$/, '');
  if (!raw) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(raw);
  if (mapped) return mapped[1];
  if (!raw.includes(':')) return raw;
  return `${expandIpv6(raw).slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/**
 * The client IP for HQ rate limits. In production the edge worker sets
 * X-Forwarded-For to the visitor and Cloud Run appends the worker's address,
 * so `trust proxy 1` would key everyone on a Cloudflare IP. HQ_CLIENT_IP_HOPS=2
 * reads the entry the worker wrote, counting from the right. Unset keeps req.ip.
 */
export function resolveHqClientIp(req, env = process.env) {
  const hops = Number.parseInt(String(env.HQ_CLIENT_IP_HOPS || ''), 10);
  if (!Number.isInteger(hops) || hops < 1) return req.ip;
  const entries = String(req.headers?.['x-forwarded-for'] || '').split(',').map((part) => part.trim());
  if (entries.length < hops) return req.ip;
  return entries[entries.length - hops] || req.ip;
}

/** Per-IP cap on every HQ request (300/min) before any login or token check (masterplan H). */
export function rateLimitHqByIp(db, env = process.env) {
  return asyncRoute(async (req, res, next) => {
    const verdict = await consumeDistributedRateLimit(db, `hq:ip:${hqClientIpKey(resolveHqClientIp(req, env))}`, { maxCount: 300, windowMs: 60_000 });
    if (!verdict.allowed) {
      res.set('Retry-After', String(verdict.retryAfterSec));
      return res.status(429).json({ ok: false, error: 'HQ_RATE_LIMITED' });
    }
    return next();
  });
}

/** Per-user cap on authenticated writes (60/min) so one session cannot flood hq_* tables. */
export function rateLimitHqWrites(db) {
  return asyncRoute(async (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    // The counter carries the account id. The row lock makes this wait for a running deletion, so no counter comes back after it.
    const onlyIf = async (tx) =>
      Boolean(await tx.prepare(`SELECT id FROM hq_users WHERE id = ? AND deleted_at IS NULL${tx.dialect === 'postgres' ? ' FOR SHARE' : ''}`).get(req.hqUser.id));
    const verdict = await consumeDistributedRateLimit(db, `hq:write:${req.hqUser.id}`, { maxCount: 60, windowMs: 60_000, onlyIf });
    if (!verdict) return res.status(401).json({ ok: false, error: 'HQ_AUTH_REQUIRED' });
    if (!verdict.allowed) {
      res.set('Retry-After', String(verdict.retryAfterSec));
      return res.status(429).json({ ok: false, error: 'HQ_RATE_LIMITED' });
    }
    return next();
  });
}

/** Members carry a role; only owners and admins may change a workspace. */
export function hasWorkspaceRole(workspace, roles) {
  return roles.includes(String(workspace?.role || ''));
}

/** Loads the route's workspace for the signed-in member; `manage` requires owner/admin. */
export async function loadWorkspace(db, req, { manage = false } = {}) {
  const workspace = await getWorkspaceForMember(db, req.hqUser.id, req.params.workspaceId);
  if (manage && !hasWorkspaceRole(workspace, HQ_MANAGER_ROLES)) throw new HqError('HQ_ROLE_REQUIRED', 403);
  return workspace;
}

export function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

// Express error handlers are identified by arity, so all four parameters stay.
export function hqErrorHandler(err, req, res, _next) {
  if (err instanceof HqError) {
    return res.status(err.status).json({ ok: false, error: err.code });
  }
  if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    return res.status(400).json({ ok: false, error: 'HQ_BAD_REQUEST' });
  }
  return res.status(500).json({ ok: false, error: 'HQ_INTERNAL' });
}
