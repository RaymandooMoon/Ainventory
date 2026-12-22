// [UPM-OPS-06] Server-to-server writes. The only reader is the unlocked board GET.
const ACTIVITY_TTL_MS = 10 * 60_000;
const LIMIT = 8192;
const ENGINES = ['Claude', 'OpenCode', 'Gemini', 'Astra', 'Dot'];
const ROLES = ['forge', 'mirror', 'anchor', 'design'];
const ACTIONS = ['writing', 'reviewing', 'fixing', 'checking', 'deploying', 'designing', 'waiting', 'idle'];
const PHASES = ['start', 'heartbeat', 'end'];
const FIELDS = ['engine', 'role', 'action', 'phase', 'label', 'task', 'pr', 'atIso', 'runId', 'seq'];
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
  return label && task && (pr === null || (Number.isSafeInteger(pr) && pr > 0)) ? { label, task, pr } : null;
}

const FINISHED = { label: '', task: '', pr: null };

function actorFields(raw, stored = false) {
  const info = stored && raw?.phase === 'end' ? FINISHED : details(raw);
  if (!info || !ROLES.includes(raw.role) || !ACTIONS.includes(raw.action) || !PHASES.includes(raw.phase)) return null;
  return { ...info, role: raw.role, action: stored && raw.phase === 'end' ? 'idle' : raw.action, phase: raw.phase };
}

function eventFrom(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const keys = Object.keys(raw);
  const { runId, seq, phase } = raw;
  if ('runId' in raw || 'seq' in raw) {
    if (typeof runId !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(runId)) return null;
    if (!Number.isSafeInteger(seq) || seq < 0) return null;
  }
  if (raw.engine === 'board') {
    const needsYou = titles(raw.needsYou);
    if (!keys.every((k) => ['engine', 'action', 'needsYou', 'atIso', 'phase', 'runId', 'seq'].includes(k))) return null;
    if (('atIso' in raw && !iso(raw.atIso)) || ('phase' in raw && !PHASES.includes(raw.phase))) return null;
    return needsYou && raw.action === 'waiting' ? { engine: 'board', needsYou, runId, seq, phase } : null;
  }
  const end = raw.phase === 'end';
  if (!ENGINES.includes(raw.engine) || !keys.every((k) => FIELDS.includes(k) || (end && k === 'ok'))) return null;
  if (end && typeof raw.ok !== 'boolean') return null;
  const fields = actorFields(raw);
  const atIso = iso(raw.atIso);
  return fields && atIso ? { engine: raw.engine, fields, atIso, ok: raw.ok, runId, seq, phase } : null;
}

function nextRunState(previous, { runId, seq, phase }) {
  const { lastRunId, lastSeq, endedRunIds = [] } = previous ?? {};
  // Legacy writes still update activity, but must not erase replay protection.
  if (!runId) return lastRunId ? { lastRunId, lastSeq, endedRunIds } : {};
  if (endedRunIds.includes(runId) || (runId === lastRunId && seq <= lastSeq)) return null;
  // A different run may take over only with its start event, so a late event of an older run
  // that never sent its end cannot overwrite the newer run.
  if (lastRunId && runId !== lastRunId && (phase === 'heartbeat' || phase === 'end')) return null;
  return {
    lastRunId: runId,
    lastSeq: seq,
    endedRunIds: phase === 'end' ? [...endedRunIds, runId].slice(-20) : endedRunIds,
  };
}

function normalizedActor(entry) {
  const fields = actorFields(entry, true);
  const sinceIso = iso(entry?.sinceIso);
  const lastSeenIso = iso(entry?.lastSeenIso);
  if (!fields || !sinceIso || !lastSeenIso) return null;
  const done = entry.lastDone;
  const info = details(done);
  const atIso = iso(done?.atIso);
  const lastDone = info && atIso && typeof done.ok === 'boolean' ? { ...info, ok: done.ok, atIso } : null;
  if (fields.phase === 'end' && !lastDone) return null;
  return { ...fields, sinceIso, lastSeenIso, lastDone };
}

export async function readActivity(env) {
  const [board, ...entries] = await Promise.all(['board', ...ENGINES].map(async engine => {
    try {
      return await env.DEV_BOARD_KV?.get(`activity:${engine}`, 'json');
    } catch {
      return null;
    }
  }));
  const needsYouAtIso = iso(board?.needsYouAtIso);
  const needsYou = needsYouAtIso && Date.parse(needsYouAtIso) >= Date.now() - ACTIVITY_TTL_MS
    ? titles(board.needsYou) ?? [] : [];
  const actors = {};
  let writtenAtIso = needsYouAtIso;
  for (const [index, engine] of ENGINES.entries()) {
    const actor = normalizedActor(entries[index]);
    if (!actor) continue;
    actors[engine] = actor;
    if (!writtenAtIso || actor.lastSeenIso > writtenAtIso) writtenAtIso = actor.lastSeenIso;
  }
  return writtenAtIso ? { writtenAtIso, actors, needsYou, needsYouAtIso } : null;
}

function mergeActor(old, event) {
  const now = Date.now();
  const writtenAtIso = new Date(now).toISOString();
  const { fields, atIso, ok } = event;
  const { label, task, pr, phase } = fields;
  const continuing = phase === 'heartbeat' && old && old.phase !== 'end' && old.action !== 'idle' &&
    Date.parse(old.lastSeenIso) >= now - ACTIVITY_TTL_MS &&
    old.role === fields.role && old.task === task && old.pr === pr;
  const since = Date.parse(atIso);
  const sinceIso = continuing ? old.sinceIso : new Date(Math.max(now - 86_400_000, Math.min(now, since))).toISOString();
  const lastDone = phase === 'end' ? { label, task, pr, ok, atIso: writtenAtIso } : old?.lastDone ?? null;
  return { ...fields, ...(phase === 'end' ? { ...FINISHED, action: 'idle' } : {}), sinceIso, lastSeenIso: writtenAtIso, lastDone };
}

// Anchor is published directly by the coordinator. No ingest role can write that key.
const AUTO_SPEAKERS = { forge: 'Forge', mirror: 'Mirror', design: 'Prism' };
const VERBS = {
  writing: '코드 작성', reviewing: '리뷰', fixing: '리뷰 수정', checking: '검사',
  deploying: '배포', designing: '시안 작업',
};

function hasBatchim(word) {
  // Dot is read as 닷. The other allowed engine names end in open syllables.
  if (word === 'Dot') return true;
  const last = word.replace(/[ ·-]+$/, '').at(-1);
  if (!last) return false;
  if (/[0-9]/.test(last)) return '013678'.includes(last);
  return /[가-힣]/.test(last) && (last.charCodeAt(0) - 0xac00) % 28 !== 0;
}

function activityText({ engine, fields: { task, action }, phase, ok }) {
  const subject = engine + (hasBatchim(engine) ? '이' : '가');
  const verb = VERBS[action];
  const object = verb + (hasBatchim(verb) ? '을' : '를');
  if (phase === 'start') return `${subject} '${task}' ${object} 시작했어요`;
  return ok ? `${subject} '${task}' ${object} 마쳤어요` : `${subject} '${task}' ${verb} 중 멈췄어요`;
}

function lineText(value, max) {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim();
  return Array.from(clean).slice(0, max).join('').trim();
}

function newestFirst(a, b) {
  return Date.parse(b.atIso) - Date.parse(a.atIso);
}

function storedLines(raw, speaker) {
  if (!Array.isArray(raw?.lines)) return [];
  const lines = [];
  for (const item of raw.lines) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const atIso = iso(item.atIso);
    if (!atIso || ('speaker' in item && item.speaker !== speaker)) continue;
    const text = speaker === 'Anchor'
      ? (typeof item.text === 'string' && item.text.trim() ? item.text : '')
      : lineText(item.text, 140);
    if (!text) continue;
    const task = lineText(item.task, 60);
    lines.push({ text, atIso, ...(task && { task }) });
  }
  return lines.sort(newestFirst).slice(0, 20);
}

const LINE_SPEAKERS = ['Anchor', ...Object.values(AUTO_SPEAKERS)];
const LINE_KEYS = [
  ['Anchor', 'lines:Anchor'],
  ...Object.values(AUTO_SPEAKERS).flatMap(speaker => ENGINES.map(engine => [speaker, `lines:${speaker}:${engine}`])),
];

export async function readBoardLines(env) {
  const groups = await Promise.all(LINE_KEYS.map(async ([speaker, key]) => {
    try {
      const raw = await env?.DEV_BOARD_KV?.get(key, 'json');
      return storedLines(raw, speaker).map(line => ({ speaker, ...line }));
    } catch {
      return [];
    }
  }));
  const all = groups.flat();
  const speakersWithLines = LINE_SPEAKERS.filter(speaker => all.some(line => line.speaker === speaker));
  const sorted = all.sort(newestFirst);
  // Each speaker's newest line is kept first, so a busy speaker cannot push another
  // speaker's fresh bubble out; the rest fills up to 40, the most the page accepts.
  const kept = new Set();
  for (const speaker of speakersWithLines) {
    const newest = sorted.find(line => line.speaker === speaker);
    if (newest) kept.add(newest);
  }
  for (const line of sorted) {
    if (kept.size >= 40) break;
    kept.add(line);
  }
  const lines = sorted.filter(line => kept.has(line));
  return { lines, speakersWithLines };
}

async function appendBoardLine(kv, event, atIso) {
  const speaker = AUTO_SPEAKERS[event.fields.role];
  const verb = VERBS[event.fields.action];
  if (!speaker || !verb || event.phase === 'heartbeat') return;
  const key = `lines:${speaker}:${event.engine}`;
  const previous = storedLines(await kv.get(key, 'json'), speaker);
  const text = lineText(activityText(event), 140);
  const task = lineText(event.fields.task, 60);
  const line = { text, atIso, ...(task && { task }) };
  const lines = [line, ...previous].sort(newestFirst).slice(0, 20);
  await kv.put(key, JSON.stringify({ lines }));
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

function reply(status, extra = {}) {
  return Response.json({ ok: status === 200, ...extra }, { status, headers: { 'cache-control': 'no-store' } });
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
    const key = `activity:${event.engine}`;
    const previous = await kv.get(key, 'json');
    const run = nextRunState(previous, event);
    if (!run) return reply(200, { ignored: true });
    const next = event.engine === 'board'
      ? { needsYou: event.needsYou, needsYouAtIso: new Date(Date.now()).toISOString() }
      : mergeActor(normalizedActor(previous), event);
    await kv.put(key, JSON.stringify({ ...next, ...run }));
    if (event.engine !== 'board') {
      try {
        await appendBoardLine(kv, event, next.lastSeenIso);
      } catch {
        // Line writes are best-effort and must never fail the activity update.
      }
    }
    return reply(200);
  } catch {
    return reply(503);
  }
}
