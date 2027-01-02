import '../site/public/ceo/js/months.js';

/**
 * The resume page at /ceo/.
 *
 * This repository is public, so the page in site/public/ceo/ carries placeholders for the words that
 * must not be committed. They live in the private Workers KV namespace and are filled in here, on each
 * request. While one is missing, the page answers 503: a placeholder is never shown.
 */
export const CEO_PAGE_KV_KEY = 'ceo-page';
const FIELDS = ['CEO_EMPLOYER_KO', 'CEO_EMPLOYER_EN'];

/** @param {string} pathname */
export function isCeoPagePath(pathname) {
  return pathname === '/ceo' || pathname === '/ceo/' || pathname === '/ceo/index.html';
}

/** @param {string} value */
function escapeHtml(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Returns the finished page, or null when a word is missing or a placeholder would be left.
 * The numbers of months are written for the month it is now in Seoul.
 * @param {string} html @param {any} words @param {number} [now]
 */
export function fillCeoPage(html, words, now = Date.now()) {
  let page = /** @type {any} */ (globalThis).CEO_MONTHS.fill(html, now);
  for (const field of FIELDS) {
    const value = typeof words?.[field] === 'string' ? words[field].trim() : '';
    if (!value || !page.includes(`{{${field}}}`)) return null;
    page = page.replaceAll(`{{${field}}}`, () => escapeHtml(value));
  }
  return /\{\{[A-Z_]+\}\}|\{\{M:/.test(page) ? null : page;
}

/** @param {Request} request @param {URL} url @param {any} env */
export async function handleCeoPage(request, url, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  // The page's own img/ and js/ paths are relative, so it lives under one address with the slash.
  if (url.pathname !== '/ceo/') {
    return new Response(null, { status: 308, headers: { Location: `/ceo/${url.search}`, 'Cache-Control': 'no-cache' } });
  }
  // A plain GET without the visitor's conditions, so that the asset never answers 304 for an unfilled page.
  const asset = await env.ASSETS.fetch(new Request(new URL('/ceo/', url.origin)));
  let words = null;
  try {
    words = await env.DEV_BOARD_KV?.get(CEO_PAGE_KV_KEY, 'json');
  } catch {
    words = null;
  }
  const page = asset.ok ? fillCeoPage(await asset.text(), words) : null;
  if (page === null) {
    return new Response('This page is not available right now.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '300', 'X-Robots-Tag': 'noindex' },
    });
  }
  const headers = new Headers(asset.headers);
  for (const name of ['ETag', 'Last-Modified', 'Content-Length', 'Content-Encoding']) headers.delete(name);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-cache');
  headers.set('X-Robots-Tag', 'noindex, noai, noimageai');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Vary', 'User-Agent');
  return new Response(request.method === 'HEAD' ? null : page, { status: 200, headers });
}
