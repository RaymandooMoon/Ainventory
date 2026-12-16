/**
 * Office platform input guards: sanitizers, tenant/pack validation, constant-time
 * token checks, SSRF-safe callback URL validation and HMAC webhook signature verification.
 */
import crypto from 'node:crypto';

export const ALLOWED_ACTIONS = new Set([
  'START',
  'WORKING',
  'MEETING',
  'BREAK',
  'ALERT',
  'CURTAIN',
  'LIGHTS',
  'DESK_PROPS',
  'APPROVAL_REQUEST',
  'COMPLETE',
]);

export const ALLOWED_DESK_PROPS = ['coffee', 'notebook', 'tablet', 'documents', 'headphones'];
export const TENANT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;

export function sanitizeDeskProps(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  /** @type {Record<string, boolean>} */
  const out = {};
  let hasAny = false;
  for (const key of ALLOWED_DESK_PROPS) {
    if (typeof raw[key] === 'boolean') {
      out[key] = raw[key];
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function sanitizeText(value, maxLen = 180) {
  if (typeof value !== 'string') return '';
  return value.replace(/\p{Cc}/gu, ' ').trim().slice(0, maxLen);
}

export const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function sha256Hex(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}

export function constantTimeEquals(provided, expected) {
  const a = String(provided || '').trim();
  const b = String(expected || '').trim();
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function constantTimeMatchesHash(provided, expectedHex) {
  const cleanProvided = String(provided || '').trim();
  const cleanExpected = String(expectedHex || '').trim().toLowerCase();
  if (!cleanProvided || !/^[0-9a-f]{64}$/.test(cleanExpected)) return false;
  const actualBuf = Buffer.from(sha256Hex(cleanProvided), 'hex');
  const expectedBuf = Buffer.from(cleanExpected, 'hex');
  return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function validatePackManifestPayload(raw, expectedTenantId) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Pack manifest JSON object is required' };
  }
  if (typeof raw.packId !== 'string' || !raw.packId.trim()) {
    return { ok: false, error: 'packId is required' };
  }
  if (!raw.tenant || typeof raw.tenant !== 'object') {
    return { ok: false, error: 'tenant config is required' };
  }
  const packTenantId = String(raw.tenant.tenantId || '').trim().toLowerCase();
  if (!TENANT_ID_RE.test(packTenantId) || packTenantId !== expectedTenantId) {
    return { ok: false, error: `tenant.tenantId must match route tenantId (${expectedTenantId})` };
  }
  if (typeof raw.tenant.brandName !== 'string' || !raw.tenant.brandName.trim()) {
    return { ok: false, error: 'tenant.brandName is required' };
  }
  if (raw.tenant.githubRepo && !REPO_SLUG_RE.test(String(raw.tenant.githubRepo).trim())) {
    return { ok: false, error: 'tenant.githubRepo must match owner/repo format' };
  }
  if (raw.tenant.probeUrl && !isSafeOutboundCallbackUrl(String(raw.tenant.probeUrl).trim())) {
    return { ok: false, error: 'tenant.probeUrl must be a safe public HTTP(S) URL' };
  }
  if (!Array.isArray(raw.rooms) || raw.rooms.length < 1 || raw.rooms.length > 12) {
    return { ok: false, error: 'rooms must contain 1..12 rooms' };
  }
  if (!Array.isArray(raw.agents) || raw.agents.length < 1 || raw.agents.length > 6) {
    return { ok: false, error: 'agents must contain 1..6 dynamic agents' };
  }
  for (const ag of raw.agents) {
    if (!ag || typeof ag !== 'object' || typeof ag.id !== 'string' || !ag.id.trim() || typeof ag.name !== 'string' || !ag.name.trim()) {
      return { ok: false, error: 'Each agent must define id and name' };
    }
  }
  const serialized = JSON.stringify(raw);
  if (serialized.length > 180_000) {
    return { ok: false, error: 'Pack manifest exceeds maximum allowed size (180KB)' };
  }
  return { ok: true, serialized };
}

export function parseTenantTokensMap(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return { ...raw };
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Strict SSRF guard for outbound human->agent webhook callbacks.
 * Blocks loopback, RFC1918 private networks, link-local metadata IPs, and non-HTTP(S) schemes.
 */
export function isSafeOutboundCallbackUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.metadata.google.internal') ||
    host === 'metadata.goog' ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  if (host.includes(':')) {
    if (
      host === '::' ||
      host === '::1' ||
      host === '0:0:0:0:0:0:0:0' ||
      host === '0:0:0:0:0:0:0:1' ||
      host.startsWith('::ffff:') ||
      host.startsWith('0:0:0:0:0:ffff:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    ) {
      return false;
    }
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return false;
    }
  }
  return true;
}

export function verifyHmacSignature(rawBody, signatureHeader, secret) {
  if (!secret) return true;
  if (typeof signatureHeader !== 'string' || !signatureHeader.trim()) return false;
  const clean = signatureHeader.trim().replace(/^sha256=/i, '');
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    const a = Buffer.from(clean, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
