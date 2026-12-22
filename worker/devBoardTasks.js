import { readActivity, readBoardLines } from './devBoardActivity.js';

/**
 * Claude task list for the /dev development board.
 *
 * The task list lives in Claude, not in GitHub, so Claude writes a snapshot to a private
 * Workers KV namespace and this module adds it to the board answer. It runs only on a 200
 * answer from the API, after the office read lock has passed; a refused request never reaches KV.
 * The snapshot carries the time it was written, and the page shows that time.
 */
export const DEV_BOARD_PATH = '/api/office-platform/v1/tenants/invtry-hq/dev-board';
export const DEV_BOARD_KV_KEY = 'tasks';

const STATES = new Set(['working', 'needs_you', 'waiting', 'blocked', 'done']);
const MAX_TASKS = 40;
const MAX_ENGINES = 8;

/** @param {unknown} value @param {number} max */
function text(value, max) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max)
    : '';
}

/** @param {unknown} value */
function iso(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** @param {unknown} value */
function percent(value) {
  return typeof value === 'number' && value >= 0 && value <= 100 ? Math.round(value) : null;
}

/** Keeps known fields only. @param {any} raw */
export function normalizeDevBoardSnapshot(raw) {
  const writtenAtIso = iso(raw?.writtenAtIso);
  if (!writtenAtIso || !Array.isArray(raw?.tasks)) return { status: 'invalid', writtenAtIso: null, tasks: [], engines: [] };
  return {
    status: 'ok',
    writtenAtIso,
    tasks: raw.tasks
      .slice(0, MAX_TASKS)
      .map((/** @type {any} */ t) => ({
        title: text(t?.title, 120),
        project: text(t?.project, 24),
        state: STATES.has(t?.state) ? t.state : 'waiting',
        step: text(t?.step, 160),
        needs: text(t?.needs, 160),
        updatedAtIso: iso(t?.updatedAtIso),
      }))
      .filter((/** @type {any} */ t) => t.title),
    engines: (Array.isArray(raw.engines) ? raw.engines : [])
      .slice(0, MAX_ENGINES)
      .map((/** @type {any} */ e) => ({
        name: text(e?.name, 48),
        fiveHourLeftPct: percent(e?.fiveHourLeftPct),
        weeklyLeftPct: percent(e?.weeklyLeftPct),
        measuredAtIso: iso(e?.measuredAtIso),
      }))
      .filter((/** @type {any} */ e) => e.name),
  };
}

/** @param {any} env */
async function readSnapshot(env) {
  const kv = env?.DEV_BOARD_KV;
  const empty = { writtenAtIso: null, tasks: [], engines: [] };
  if (!kv || typeof kv.get !== 'function') return { status: 'not_connected', ...empty };
  try {
    const raw = await kv.get(DEV_BOARD_KV_KEY, 'json');
    return raw ? normalizeDevBoardSnapshot(raw) : { status: 'empty', ...empty };
  } catch {
    return { status: 'unreadable', ...empty };
  }
}

/**
 * @param {Request} request
 * @param {any} env
 * @param {Response} response The API's answer
 */
export async function addDevBoardTasks(request, env, response) {
  if (request.method !== 'GET' || response.status !== 200 || new URL(request.url).pathname !== DEV_BOARD_PATH) {
    return response;
  }
  const body = await response.json().catch(() => null);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  if (!body || body.ok !== true) return new Response(JSON.stringify(body ?? { ok: false }), { status: 502, headers });
  const [claude, activity, { lines, speakersWithLines }] = await Promise.all([
    readSnapshot(env), readActivity(env), readBoardLines(env),
  ]);
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify({ ...body, claude, activity, lines, speakersWithLines }), { status: 200, headers });
}
