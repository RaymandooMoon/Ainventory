#!/usr/bin/env node
/**
 * scripts/agent-pulse.mjs
 * ---------------------------------------------------------------------------
 * Real-Time Agent & MCP Telemetry Pulse Bridge (`MINUTES-2026-002` RES-007).
 * Emits non-blocking START / HEARTBEAT / COMPLETE pulses to
 * `POST /api/dev-hq/agent-telemetry` so active work in local or CI agent
 * sessions immediately animates the responsible leader(s) on `ainvtry.com/dev`.
 *
 * Security Invariants (RES-008):
 *   - Reads `DEV_HQ_AGENT_TELEMETRY_TOKEN` (or `DEV_HQ_CHAIRMAN_TOKEN`) from
 *     environment or gitignored `.env.local`. Never prints or logs any token.
 *   - Strictly fail-open (1.5s timeout): telemetry outage never blocks real work.
 */

import fs from 'node:fs';
import path from 'node:path';

function loadLocalEnvSafe() {
  try {
    const envFile = path.resolve(process.cwd(), '.env.local');
    if (!fs.existsSync(envFile)) return;
    const raw = fs.readFileSync(envFile, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      const v = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (k && !(k in process.env)) {
        process.env[k] = v;
      }
    }
  } catch {
    // Ignore local env read errors
  }
}

/**
 * Emits a live work telemetry pulse to `/api/dev-hq/agent-telemetry`.
 * Always resolves cleanly (never throws) so tool execution is never blocked.
 */
export async function emitAgentPulse({
  sessionId,
  action = 'START',
  actorIds = [],
  collaboratorId = null,
  source = 'AGENT_TASK',
  titlePublicKo = '부서 실무 작업 진행 중',
  titlePublicEn = 'Department task in progress',
  detailKo = '',
  detailEn = '',
  ttlSec = 180,
  endpointUrl = process.env.DEV_HQ_TELEMETRY_URL || 'https://ainvtry.com/api/dev-hq/agent-telemetry',
  fetchImpl = fetch,
} = {}) {
  loadLocalEnvSafe();
  const token = String(
    process.env.DEV_HQ_AGENT_TELEMETRY_TOKEN || process.env.DEV_HQ_CHAIRMAN_TOKEN || ''
  ).trim();
  if (!token || !sessionId) {
    return { ok: false, skipped: true, reason: 'NO_TOKEN_OR_SESSION' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetchImpl(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Agent-Telemetry-Token': token,
        'User-Agent': 'ainvtry-dev-hq/1.0',
      },
      body: JSON.stringify({
        sessionId,
        action,
        actorIds,
        collaboratorId,
        source,
        titlePublicKo,
        titlePublicEn,
        detailKo: detailKo || titlePublicKo,
        detailEn: detailEn || titlePublicEn,
        ttlSec,
      }),
      signal: controller.signal,
    });
    return { ok: Boolean(res?.ok), status: res?.status || 0 };
  } catch {
    return { ok: false, skipped: true, reason: 'NETWORK_TIMEOUT' };
  } finally {
    clearTimeout(timer);
  }
}

// CLI entrypoint: node scripts/agent-pulse.mjs --action START --session s1 --actors dept-cto-stitch --title "..."
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback = '') => {
    const idx = args.indexOf(flag);
    return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : fallback;
  };
  const sessionId = getArg('--session', getArg('--task-id', `cli-${Date.now()}`));
  const action = getArg('--action', getArg('--status', 'START')).toUpperCase();
  const actorIds = getArg('--actors', '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const collaboratorId = getArg('--collab', '') || null;
  const source = getArg('--source', 'AGENT_TASK').toUpperCase();
  const titlePublicKo = getArg('--title-ko', getArg('--title', '부서 실무 작업 진행 중'));
  const titlePublicEn = getArg('--title-en', 'Department live task in progress');
  const detailKo = getArg('--detail-ko', titlePublicKo);
  const detailEn = getArg('--detail-en', titlePublicEn);
  const ttlSec = Number(getArg('--ttl', '180')) || 180;

  emitAgentPulse({
    sessionId,
    action,
    actorIds,
    collaboratorId,
    source,
    titlePublicKo,
    titlePublicEn,
    detailKo,
    detailEn,
    ttlSec,
  }).then((res) => {
    process.stdout.write(`${JSON.stringify(res)}\n`);
  });
}
