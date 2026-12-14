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
 *   - Strictly fail-open (1.5s legacy / 4s office-platform timeout): telemetry
 *     outage never blocks real work.
 *   - Office-platform sync signs its body with `OFFICE_PLATFORM_HMAC_SECRET`
 *     (`x-office-signature: sha256=<hex>`) when set, and reports a token-free
 *     `officePlatform.reason` (e.g. `NO_OFFICE_PLATFORM_CREDENTIAL`, `HTTP_401`).
 */

import crypto from 'node:crypto';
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
 * Emits a live work telemetry pulse to `/api/dev-hq/agent-telemetry` AND dual-emits
 * non-blocking to `/api/office-platform/v1/tenants/:tenantId/adapters/agent-tool`
 * so both `/dev` and the 2D Pre-Rendered Spatial AI HQ (`/dev-slice`) animate live.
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
  externalUrl = '',
  tenantId = process.env.OFFICE_PLATFORM_TENANT_ID || 'invtry-hq',
  endpointUrl = process.env.DEV_HQ_TELEMETRY_URL || 'https://ainvtry.com/api/dev-hq/agent-telemetry',
  officePlatformBaseUrl = process.env.OFFICE_PLATFORM_BASE_URL || 'https://ainvtry.com/api/office-platform/v1',
  fetchImpl = fetch,
  officeTimeoutMs = 4000,
} = {}) {
  loadLocalEnvSafe();
  const token = String(
    process.env.DEV_HQ_AGENT_TELEMETRY_TOKEN || process.env.DEV_HQ_CHAIRMAN_TOKEN || ''
  ).trim();
  const officeApiKey = String(process.env.OFFICE_PLATFORM_API_KEY || '').trim();
  const chairmanToken = String(process.env.DEV_HQ_CHAIRMAN_TOKEN || '').trim();
  const officeHmacSecret = String(process.env.OFFICE_PLATFORM_HMAC_SECRET || '').trim();

  if (!sessionId) {
    return { ok: false, skipped: true, reason: 'NO_TOKEN_OR_SESSION' };
  }

  const normalizedSource = String(source || 'ANTIGRAVITY').toLowerCase();
  const officeToolSource = normalizedSource.includes('stitch')
    ? 'stitch'
    : normalizedSource.includes('browser')
      ? 'gemini-browser'
      : 'antigravity';
  const primaryActor = Array.isArray(actorIds) && actorIds.length > 0 ? actorIds[0] : 'cto-marcus-han';

  const emitLegacy = async () => {
    if (!token) return { ok: false, skipped: true, reason: 'NO_TOKEN_OR_SESSION' };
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
  };

  const emitOfficePlatform = async () => {
    if (!officeApiKey && !chairmanToken) {
      return { ok: false, status: 0, reason: 'NO_OFFICE_PLATFORM_CREDENTIAL' };
    }
    const controller = new AbortController();
    const safeTimeoutMs = Number.isFinite(officeTimeoutMs) && officeTimeoutMs > 0 ? officeTimeoutMs : 4000;
    const timer = setTimeout(() => controller.abort(), safeTimeoutMs);
    try {
      const url = `${officePlatformBaseUrl.replace(/\/+$/, '')}/tenants/${encodeURIComponent(tenantId)}/adapters/agent-tool`;
      const body = JSON.stringify({
        source: officeToolSource,
        phase: action,
        agentId: primaryActor,
        title: detailKo || titlePublicKo,
        externalUrl: externalUrl || undefined,
      });
      const signature = officeHmacSecret
        ? `sha256=${crypto.createHmac('sha256', officeHmacSecret).update(body).digest('hex')}`
        : '';
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(officeApiKey ? { 'x-office-api-key': officeApiKey } : {}),
          ...(chairmanToken ? { 'x-chairman-token': chairmanToken } : {}),
          ...(signature ? { 'x-office-signature': signature } : {}),
          'User-Agent': 'ainvtry-office-pulse/2.0',
        },
        body,
        signal: controller.signal,
      });
      const status = res?.status || 0;
      const ok = Boolean(res?.ok);
      return { ok, status, reason: ok ? '' : `HTTP_${status}` };
    } catch {
      return { ok: false, status: 0, reason: controller.signal.aborted ? 'NETWORK_TIMEOUT' : 'NETWORK_ERROR' };
    } finally {
      clearTimeout(timer);
    }
  };

  const [legacyRes, officeRes] = await Promise.all([emitLegacy(), emitOfficePlatform()]);
  if (!token && !officeApiKey && !chairmanToken) {
    return { ok: false, skipped: true, reason: 'NO_TOKEN_OR_SESSION' };
  }
  return {
    ok: Boolean(legacyRes.ok || officeRes.ok),
    status: legacyRes.status || officeRes.status || 0,
    officePlatformOk: officeRes.ok,
    officePlatform: officeRes,
  };
}

// CLI entrypoint: node scripts/agent-pulse.mjs --action START --session s1 --actors dept-cto-stitch --title "..."
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
export function parsePulseArgs(args) {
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
  const titlePublicKo = getArg('--title-ko', getArg('--title', getArg('--task-ko', getArg('--task', '부서 실무 작업 진행 중'))));
  const titlePublicEn = getArg('--title-en', 'Department live task in progress');
  const detailKo = getArg('--detail-ko', titlePublicKo);
  const detailEn = getArg('--detail-en', titlePublicEn);
  const externalUrl = getArg('--url', '');
  const ttlSec = Number(getArg('--ttl', '180')) || 180;

  return {
    sessionId,
    action,
    actorIds,
    collaboratorId,
    source,
    titlePublicKo,
    titlePublicEn,
    detailKo,
    detailEn,
    externalUrl,
    ttlSec,
  };
}

if (isMain) {
  emitAgentPulse(parsePulseArgs(process.argv.slice(2))).then((res) => {
    process.stdout.write(`${JSON.stringify(res)}\n`);
  }).catch(() => {
    // Telemetry must never fail the caller or print sensitive errors.
  });
}
