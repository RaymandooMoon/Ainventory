import { parse } from 'tldts';
import { isAllowedPublicLandingVerifier, isBlockedAiScraper } from './investorShield.js';

const PREFIX = 'opens:';
const SOURCES = new Set(['linkedin', 'application', 'mail', 'other']);
const BOT = /bot|spider|crawl|headless|facebookexternalhit|preview|lighthouse|pingdom|slurp|whatsapp|kakaotalk-scrap|googleweblight|monitoring/i;

function domain(value) {
  if (!value || value.length > 4096) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        host.length > 253 || !/\.[a-z][a-z0-9-]+$/.test(host)) return null;
    if (!host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
    // Tenant and visitor labels on private hosting services must also be discarded.
    const parsed = parse(host, { extractHostname: false, allowPrivateDomains: false });
    return parsed.isIcann ? parsed.domain : null;
  } catch {
    return null;
  }
}

export function recordOpen(request, url, page, env, ctx) {
  if (request.method !== 'GET' || !ctx?.waitUntil) return;
  try {
    const ua = request.headers.get('User-Agent');
    const cf = request.cf;
    if (!ua || ua.length > 1024 || cf?.botManagement?.verifiedBot || BOT.test(ua) ||
        isBlockedAiScraper(ua) || isAllowedPublicLandingVerifier(ua) ||
        /prefetch|prerender/i.test(request.headers.get('Sec-Purpose') || request.headers.get('Purpose') || '')) return;

    const tag = url.searchParams.get('source');
    const time = Date.now();
    const metadata = {
      time, page,
      country: /^[A-Z]{2}$/.test(cf?.country) ? cf.country : null,
      referrer: domain(request.headers.get('Referer')),
      device: /mobile|iphone|android|windows phone/i.test(ua) ? 'phone' : 'PC',
      source: tag === null ? null : SOURCES.has(tag) ? tag : 'other',
    };
    // Random per write, never reused across opens. No read-modify-write or cleanup job.
    const key = PREFIX + time + ':' + crypto.randomUUID();
    ctx.waitUntil(Promise.resolve().then(() => env.DEV_BOARD_KV.put(key, '', {
      metadata, expiration: Math.floor(time / 1000) + 90 * 86400,
    })).catch(() => {}));
  } catch {
    // Counting is best effort, including when scheduling itself fails.
  }
}

export const PAGE_OPENS_PATH = '/api/office-platform/v1/page-opens';

export async function readOpens(request, url, env, checkOwner) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  const refuse = status => new Response(null, { status, headers });
  if (request.method !== 'GET') return refuse(405);
  try {
    const session = request.headers.get('Cookie')?.match(/(?:^|;\s*)(ainventory_token=[^;]+)/);
    if (!session) return refuse(403);
    const auth = await checkOwner(new Request(new URL(PAGE_OPENS_PATH, url.origin), {
      headers: { Cookie: session[1] },
    }));
    if (auth.status !== 204 || auth.headers.get('X-Page-Owner') !== 'verified') return refuse(403);

    const cursor = url.searchParams.get('cursor') || undefined;
    if (cursor && cursor.length > 2048) return refuse(400);
    const batch = await env.DEV_BOARD_KV.list({ prefix: PREFIX, limit: 100, cursor });
    const rows = batch.keys
      .filter(key => key.name.startsWith(PREFIX) && key.expiration * 1000 > Date.now())
      .map(key => key.metadata);
    return Response.json({ count: rows.length, rows, cursor: batch.list_complete ? null : batch.cursor }, { headers });
  } catch {
    return refuse(503);
  }
}
