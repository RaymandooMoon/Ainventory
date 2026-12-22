// [UPM-OPS-06] Server-to-server writes. The only reader is the unlocked board GET.
const KEY = 'activity';
const LIMIT = 8192;
const ENGINES = ['Claude', 'OpenCode', 'Gemini', 'Astra', 'Dot'];
const ROLES = ['forge', 'mirror', 'anchor'];
const ACTIONS = ['writing', 'reviewing', 'fixing', 'checking', 'deploying', 'waiting', 'idle'];
const PHASES = ['start', 'heartbeat', 'end'];
const FIELDS = ['engine', 'role', 'action', 'phase', 'label', 'task', 'pr', 'atIso'];
const encoder = new TextEncoder();

function iso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  // Date.parse alone rolls impossible dates into the following month.
  const day = value.slice(0, 10);
  const date = new Date(day);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function title(value, max) {
  if (typeof value !== 'string') return null;
  const stripped = value.replace(/[\p{Cc}\p{Cf}]/gu, '');
  const clean = stripped.trim();
  return stripped.length <= max && /^[가-힣0-9 ·-]+$/.test(clean) && /[가-힣]/.test(clean) ? clean : null;
}

function titles(items) {
  if (!Array.isArray(items) || items.length > 5) return null;
  const clean = items.map((item) => title(item, 60));
  return clean.every(Boolean) ? clean : null;
}

function details(raw) {
  const label = title(raw?.label, 48);
  const task = title(raw?.task, 60);
  const pr = raw?.pr;
  return label && task && (pr === null || Number.isSafeInteger(pr)) ? { label, task, pr } : null;
}

const FINISHED = { label: '', task: '', pr: null };

function actorFields(raw, stored = false) {
  const info = stored && raw?.phase === 'end' ? FINISHED : details(raw);
  if (!info || !ROLES.includes(raw.role) || !ACTIONS.includes(raw.action) || !PHASES.includes(raw.phase)) return null;
  return { ...info, role: raw.role, action: raw.phase === 'end' ? 'idle' : raw.action, phase: raw.phase };
}

function eventFrom(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const keys = Object.keys(raw);
  if (raw.engine === 'board') {
    const needsYou = titles(raw.needsYou);
    if (!keys.every((k) => ['engine', 'action', 'needsYou', 'atIso', 'phase'].includes(k))) return null;
    if (('atIso' in raw && !iso(raw.atIso)) || ('phase' in raw && !PHASES.includes(raw.phase))) return null;
    return needsYou && raw.action === 'waiting' ? { needsYou } : null;
  }
  const end = raw.phase === 'end';
  if (!ENGINES.includes(raw.engine) || !keys.every((k) => FIELDS.includes(k) || (end && k === 'ok'))) return null;
  if (end && typeof raw.ok !== 'boolean') return null;
  const fields = actorFields(raw);
  const atIso = iso(raw.atIso);
  return fields && atIso ? { engine: raw.engine, fields, atIso, ok: raw.ok } : null;
}

function normalized(raw) {
  const writtenAtIso = iso(raw?.writtenAtIso);
  if (!writtenAtIso) return null;
  const actors = {};
  for (const engine of ENGINES) {
    const entry = raw.actors?.[engine];
    const fields = actorFields(entry, true);
    const sinceIso = iso(entry?.sinceIso);
    const lastSeenIso = iso(entry?.lastSeenIso);
    if (!fields || !sinceIso || !lastSeenIso) continue;
    const done = entry.lastDone;
    const info = details(done);
    const atIso = iso(done?.atIso);
    const lastDone = info && atIso && typeof done.ok === 'boolean' ? { ...info, ok: done.ok, atIso } : null;
    if (fields.phase === 'end' && !lastDone) continue;
    actors[engine] = { ...fields, sinceIso, lastSeenIso, lastDone };
  }
  return { writtenAtIso, actors, needsYou: titles(raw.needsYou) ?? [] };
}

export async function readActivity(env) {
  try {
    return normalized(await env.DEV_BOARD_KV?.get(KEY, 'json'));
  } catch {
    return null;
  }
}

function merge(previous, event) {
  const now = Date.now();
  const writtenAtIso = new Date(now).toISOString();
  const actors = previous?.actors ?? {};
  if (event.needsYou) return { writtenAtIso, actors, needsYou: event.needsYou };
  const { engine, fields, atIso, ok } = event;
  const { label, task, pr, phase } = fields;
  const old = actors[engine];
  const continuing = phase === 'heartbeat' && old && old.phase !== 'end' &&
    old.role === fields.role && old.task === task && old.pr === pr;
  const since = Date.parse(atIso);
  const sinceIso = continuing ? old.sinceIso : new Date(Math.max(now - 86_400_000, Math.min(now, since))).toISOString();
  const lastDone = phase === 'end' ? { label, task, pr, ok, atIso: writtenAtIso } : old?.lastDone ?? null;
  const actor = { ...fields, ...(phase === 'end' ? FINISHED : {}), sinceIso, lastSeenIso: writtenAtIso, lastDone };
  return { writtenAtIso, actors: { ...actors, [engine]: actor }, needsYou: previous?.needsYou ?? [] };
}

async function authorized(header, expected) {
  const match = /^Bearer ([^\s,]+)$/i.exec(header ?? '');
  if (!match) return false;
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(match[1]));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const hash = expected.toLowerCase();
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(encoder.encode(hex), encoder.encode(hash));
  // Node's Web Crypto lacks the Workers extension. Always compare all 64 hex digits.
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= hex.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

// Bound the actual byte stream even when Content-Length is absent or inaccurate.
async function readBody(request) {
  if (Number(request.headers.get('content-length')) > LIMIT) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const buffer = new Uint8Array(LIMIT);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size));
    if (size + value.length > LIMIT) {
      void reader.cancel().catch(() => {});
      return null;
    }
    buffer.set(value, size);
    size += value.length;
  }
}

function reply(status) {
  return Response.json({ ok: status === 200 }, { status, headers: { 'cache-control': 'no-store' } });
}

/** @param {Request} request @param {Record<string, any>} env */
export async function ingestActivity(request, env) {
  if (request.method !== 'POST') return reply(405);
  const expected = env.DEV_BOARD_INGEST_TOKEN_SHA256;
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/i.test(expected)) return reply(503);
  if (!await authorized(request.headers.get('authorization'), expected)) return reply(401);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(415);
  let event;
  try {
    const body = await readBody(request);
    if (body === null) return reply(413);
    event = eventFrom(JSON.parse(body));
  } catch {
    return reply(400);
  }
  if (!event) return reply(400);
  try {
    const kv = env.DEV_BOARD_KV;
    // Don't overwrite the snapshot if the previous read failed.
    const previous = normalized(await kv.get(KEY, 'json'));
    await kv.put(KEY, JSON.stringify(merge(previous, event)));
    return reply(200);
  } catch {
    return reply(503);
  }
}
