import { DEV_BOARD_PATH } from './devBoardTasks.js';

/**
 * A private page for the owner at /team.
 *
 * This repository is public, so it holds only the frame: a sign-in notice and the code that shows a
 * stored page. What the page shows is one JSON value in the private Workers KV namespace.
 * The value leaves the edge only after the API answered 200 for the /dev development board with this
 * visitor's own session, so the lock is the board's lock (server/officePlatformRouter.js, 20b) and
 * nothing here decides who the owner is. A refused request never reaches KV.
 */
export const OWNER_PAGE_KV_KEY = 'team:page';
export const OWNER_PAGE_DATA_PATH = '/api/office-platform/v1/tenants/invtry-hq/owner-page';
/** Sign-in may only come back to paths under /dev, so this one sends the owner on to the page. */
export const OWNER_PAGE_RETURN_PATH = '/dev/team';

const SESSION_HEADERS = ['cookie', 'user-agent', 'accept-language', 'cf-connecting-ip', 'x-forwarded-for'];
const NO_INDEX = 'noindex, nofollow, noarchive, nosnippet, noai, noimageai';

/** @param {string} pathname */
export function isOwnerPagePath(pathname) {
  return pathname === '/team' || pathname === '/team/' || pathname === OWNER_PAGE_RETURN_PATH;
}

/** @param {unknown} body @param {number} status @param {Record<string, string>} [extra] */
function json(body, status, extra = {}) {
  // No CORS headers: only the page itself, on this origin, reads the answer.
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': NO_INDEX,
      'Cross-Origin-Resource-Policy': 'same-origin',
      Vary: 'Cookie',
      ...extra,
    },
  });
}

/** Keeps known fields only; null when a part is missing. @param {any} raw */
export function normalizeOwnerPage(raw) {
  for (const part of ['css', 'body', 'script']) {
    if (typeof raw?.[part] !== 'string') return null;
  }
  if (!raw.body.trim() || !raw.data || typeof raw.data !== 'object') return null;
  return {
    title: typeof raw.title === 'string' ? raw.title.slice(0, 80) : '',
    css: raw.css,
    body: raw.body,
    script: raw.script,
    data: raw.data,
  };
}

/**
 * @param {Request} request @param {any} env
 * @param {(request: Request) => Promise<Response>} askApi Sends a request to the API as the visitor
 */
export async function handleOwnerPageData(request, env, askApi) {
  if (request.method !== 'GET') return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' });
  // Only the signed-in session counts here: the board's other keys (headers) are not passed on.
  const headers = new Headers();
  for (const name of SESSION_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const gate = await askApi(new Request(new URL(DEV_BOARD_PATH, request.url), { headers }));
  const open = gate.status === 200 ? (await gate.json().catch(() => null))?.ok === true : false;
  if (!open) {
    if (gate.status === 401 || gate.status === 403) return json({ ok: false, error: 'CHAIRMAN_SESSION_REQUIRED' }, gate.status);
    return json({ ok: false, error: 'UNAVAILABLE' }, 503);
  }
  let page = null;
  try {
    page = normalizeOwnerPage(await env.DEV_BOARD_KV?.get(OWNER_PAGE_KV_KEY, 'json'));
  } catch {
    page = null;
  }
  return page ? json({ ok: true, page }, 200) : json({ ok: false, error: 'NOT_FOUND' }, 404);
}

const SIGN_IN_HREF = `/api/auth/google/start?returnTo=${encodeURIComponent(OWNER_PAGE_RETURN_PATH)}`;

const STYLE = `
:root{color-scheme:light dark;--bg:light-dark(#f2f2f0,#121212);--ink:light-dark(#141414,#f1f1ee);--sub:light-dark(#5b5b57,#a5a5a0)}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink)}
body{font:16px/1.6 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",system-ui,sans-serif;word-break:keep-all}
main{min-height:100%;box-sizing:border-box;padding:24px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center}
p{margin:0;max-width:32em}
#act{display:inline-flex;align-items:center;min-height:48px;padding:0 24px;border-radius:24px;background:var(--ink);color:var(--bg);font-weight:600;text-decoration:none}
#act:focus-visible{outline:3px solid var(--sub);outline-offset:3px}
[hidden]{display:none!important}
iframe{position:fixed;inset:0;width:100%;height:100%;border:0;color-scheme:light dark;background:var(--bg)}`;

// The stored page runs in a sandboxed frame without allow-same-origin: it has its own opaque origin,
// so it cannot read this site's cookies or storage, and its own policy lets it load nothing.
const SCRIPT = String.raw`{
const nonce=document.currentScript.nonce,main=document.querySelector('main'),msg=document.getElementById('msg'),act=document.getElementById('act');
const signIn=act.getAttribute('href');
let frame=null,shown='',busy=false;
const say=(text,label,href)=>{frame?.remove();frame=null;shown='';main.hidden=false;msg.textContent=text;act.hidden=!label;if(label){act.textContent=label;act.setAttribute('href',href)}};
const show=page=>{
const policy="default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const data=JSON.stringify(page.data).replace(/</g,'\\u003c');
const next=document.createElement('iframe');
next.setAttribute('sandbox','allow-scripts');next.referrerPolicy='no-referrer';next.title=page.title;
next.srcdoc='<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><style>'+page.css+'</style></head><body>'+page.body+'<script nonce="'+nonce+'">window.PAGE_DATA='+data+'<\/script><script nonce="'+nonce+'">'+page.script+'<\/script></body></html>';
frame?.remove();frame=next;document.body.append(next);main.hidden=true};
const load=async()=>{
if(busy)return;busy=true;
try{
const res=await fetch('${OWNER_PAGE_DATA_PATH}',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});
if(res.status===401)say('로그인이 필요한 페이지입니다.','Google로 로그인',signIn);
else if(res.status===403)say('이 계정으로는 볼 수 없는 페이지입니다.','다른 계정으로 로그인',signIn);
else if(res.status===404)say('아직 올라온 내용이 없습니다.');
else if(!res.ok)throw new Error('unavailable');
else{const text=await res.text();if(text!==shown){show(JSON.parse(text).page);shown=text}}
}catch{say('지금은 확인할 수 없습니다. 잠시 뒤 다시 열어 주세요.','다시 시도','/team')}
finally{busy=false}};
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void load()});
setInterval(()=>{if(document.visibilityState==='visible')void load()},300000);
void load()}`;

function newNonce() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
}

/** The same answer for everyone; it says nothing about what is stored. @param {Request} request @param {URL} url */
export function handleOwnerPage(request, url) {
  const common = {
    'Cache-Control': 'no-store',
    'X-Robots-Tag': NO_INDEX,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { ...common, Allow: 'GET, HEAD' } });
  }
  if (url.pathname === OWNER_PAGE_RETURN_PATH) {
    return new Response(null, { status: 302, headers: { ...common, Location: '/team' } });
  }
  const nonce = newNonce();
  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="${NO_INDEX}">
<link rel="icon" type="image/svg+xml" href="/icons/tab-v.svg">
<title>iNVTRY</title>
<style>${STYLE}</style>
</head>
<body>
<main><p id="msg" role="status">확인하고 있습니다.</p><a id="act" href="${SIGN_IN_HREF}" hidden>Google로 로그인</a></main>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
  return new Response(request.method === 'HEAD' ? null : html, {
    status: 200,
    headers: {
      ...common,
      'Content-Type': 'text/html; charset=utf-8',
      // The framed page inherits this policy too: inline code runs only with this answer's nonce.
      'Content-Security-Policy': [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        "style-src 'unsafe-inline'",
        "img-src 'self'",
        "connect-src 'self'",
        "frame-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join('; '),
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}
