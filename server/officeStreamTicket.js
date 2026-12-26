/**
 * Single-use stream tickets for the /dev office SSE stream.
 *
 * EventSource cannot send headers, so the long-lived office read token used to
 * ride in the stream URL (`?token=`), where access logs, proxies and browser
 * history keep it. Now the page sends the read token in a header to
 * POST /tenants/:id/stream-ticket and opens `/stream?ticket=…` with what it gets:
 * a ticket bound to that tenant, valid 60 seconds and accepted once. A ticket
 * found in a log afterwards is spent or expired.
 *
 * The signing key is derived from the office secrets every instance already
 * shares, so any instance can check a ticket another one issued. Single use is
 * enforced per instance (in memory, pruned at expiry).
 */
import crypto from 'node:crypto';

export const OFFICE_STREAM_TICKET_TTL_MS = 60_000;
const MAX_REMEMBERED = 5000;

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** Returns null when no office secret is configured (reads are open then, and no ticket is needed). */
export function deriveOfficeStreamTicketKey(secrets) {
  const material = secrets.map((s) => String(s || '').trim()).filter(Boolean);
  if (material.length === 0) return null;
  return crypto.createHash('sha256').update(`office-stream-ticket.v1:${material.join('|')}`).digest();
}

export function createOfficeStreamTickets(key, { now = () => Date.now() } = {}) {
  const used = new Map();

  const sign = (body) => b64url(crypto.createHmac('sha256', key).update(`office.stream.v1:${body}`).digest());

  function prune(at) {
    for (const [jti, exp] of used) if (exp <= at) used.delete(jti);
    while (used.size > MAX_REMEMBERED) used.delete(used.keys().next().value);
  }

  return {
    /** `seesPrivate`: the caller may read private rooms, so the stream it opens carries their items too. */
    issue(tenantId, { seesPrivate = false } = {}) {
      if (!key) return null;
      const body = b64url(JSON.stringify({ t: tenantId, exp: now() + OFFICE_STREAM_TICKET_TTL_MS, jti: b64url(crypto.randomBytes(16)), ...(seesPrivate ? { p: 1 } : {}) }));
      return `${body}.${sign(body)}`;
    },
    /** @returns {'OK' | 'OK_PRIVATE' | 'TICKET_MALFORMED' | 'TICKET_BAD_SIGNATURE' | 'TICKET_EXPIRED' | 'TICKET_WRONG_TENANT' | 'TICKET_REUSED'} */
    redeem(ticket, tenantId) {
      if (!key || typeof ticket !== 'string' || ticket.length > 512) return 'TICKET_MALFORMED';
      const [body, mac] = ticket.split('.');
      if (!body || !mac || !/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(mac)) return 'TICKET_MALFORMED';
      const expected = Buffer.from(sign(body));
      const given = Buffer.from(mac);
      if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return 'TICKET_BAD_SIGNATURE';
      let claims;
      try {
        claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      } catch {
        return 'TICKET_MALFORMED';
      }
      const at = now();
      if (typeof claims?.exp !== 'number' || claims.exp <= at || claims.exp - at > OFFICE_STREAM_TICKET_TTL_MS) return 'TICKET_EXPIRED';
      if (claims.t !== tenantId) return 'TICKET_WRONG_TENANT';
      prune(at);
      if (typeof claims.jti !== 'string' || used.has(claims.jti)) return 'TICKET_REUSED';
      used.set(claims.jti, claims.exp);
      return claims.p === 1 ? 'OK_PRIVATE' : 'OK';
    },
  };
}
