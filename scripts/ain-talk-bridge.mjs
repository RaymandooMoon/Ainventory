#!/usr/bin/env node
/**
 * scripts/ain-talk-bridge.mjs
 * ---------------------------------------------------------------------------
 * Autonomous Bridge CLI between `ainvtry.com/dev` AIN Talk and the Antigravity
 * coding agent.
 *
 * Commands:
 *   node scripts/ain-talk-bridge.mjs inbox [--all] [--id N]
 *   node scripts/ain-talk-bridge.mjs reply --room <roomId> --outcome <completed|failed> --body-ko "<text>" \
 *     [--body-en "<text>"] [--directive-ids 1,2] [--commit <sha>] \
 *     [--sender-id exec-ceo] [--sender-name Anchor] [--sender-role CEO] \
 *     [--email] [--email-subject "<subject>"]
 *
 * Security Invariants:
 *   - Reads `DEV_HQ_AGENT_TELEMETRY_TOKEN` (or `DEV_HQ_CHAIRMAN_TOKEN`) from
 *     env or gitignored `.env.local`. Never prints or logs any token.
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

function getBaseUrl() {
  return String(process.env.DEV_HQ_BASE_URL || 'https://ainvtry.com').replace(/\/+$/, '');
}

function getAuthToken() {
  loadLocalEnvSafe();
  return String(
    process.env.DEV_HQ_AGENT_TELEMETRY_TOKEN || process.env.DEV_HQ_CHAIRMAN_TOKEN || ''
  ).trim();
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

async function runInbox(flags) {
  const token = getAuthToken();
  if (!token) {
    console.error('Missing DEV_HQ_AGENT_TELEMETRY_TOKEN in environment or .env.local');
    process.exit(1);
  }
  const status = flags.all ? 'all' : 'pending';
  const url = `${getBaseUrl()}/api/dev-hq/ain-talk/agent-inbox?status=${encodeURIComponent(status)}${Number(flags.id) > 0 ? `&id=${Number(flags.id)}` : ''}`;
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Agent-Telemetry-Token': token,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    console.error(
      res.status === 503
        ? `불러오지 못했어요 / Couldn't load (${res.status}):`
        : `Inbox request failed (${res.status}):`,
      data.error || data.code || 'no error text'
    );
    process.exit(1);
  }
  console.log(JSON.stringify(data, null, 2));
}

async function runReply(flags) {
  const token = getAuthToken();
  if (!token) {
    console.error('Missing DEV_HQ_AGENT_TELEMETRY_TOKEN in environment or .env.local');
    process.exit(1);
  }
  const roomId = String(flags.room || 'ceo-dm').trim();
  const outcome = String(flags.outcome || '').trim().toLowerCase();
  if (outcome !== 'completed' && outcome !== 'failed') {
    console.error('--outcome <completed|failed> is required');
    process.exit(1);
  }
  const bodyKo = String(flags['body-ko'] || '').trim();
  if (!bodyKo) {
    console.error('--body-ko is required');
    process.exit(1);
  }
  const rawDirectiveArg = typeof flags['directive-ids'] === 'string' ? flags['directive-ids'] : '';
  const rawDirectiveTokens = rawDirectiveArg
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (rawDirectiveTokens.length === 0) {
    console.error('--directive-ids <id[,id...]> is required (at least one positive integer)');
    process.exit(1);
  }
  const directiveMessageIds = [];
  for (const token of rawDirectiveTokens) {
    if (!/^\d+$/.test(token)) {
      console.error(`Invalid directive id "${token}": expected a positive integer`);
      process.exit(1);
    }
    const id = Number(token);
    if (!Number.isSafeInteger(id) || id <= 0) {
      console.error(`Invalid directive id "${token}": expected a positive integer`);
      process.exit(1);
    }
    if (!directiveMessageIds.includes(id)) {
      directiveMessageIds.push(id);
    }
  }
  if (directiveMessageIds.length === 0) {
    console.error('--directive-ids must contain at least one valid positive integer');
    process.exit(1);
  }

  const payload = {
    roomId,
    outcome,
    senderId: String(flags['sender-id'] || 'exec-ceo').trim(),
    senderName: String(flags['sender-name'] || 'Anchor').trim(),
    senderRoleKo: String(flags['sender-role'] || 'CEO').trim(),
    bodyKo,
    bodyEn: String(flags['body-en'] || bodyKo).trim(),
    directiveMessageIds,
    commitSha: String(flags.commit || '').trim(),
    sendEmail: Boolean(flags.email),
    emailSubject: String(flags['email-subject'] || '').trim(),
  };

  const url = `${getBaseUrl()}/api/dev-hq/ain-talk/agent-reply`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'X-Agent-Telemetry-Token': token,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    console.error(
      res.status === 503
        ? `불러오지 못했어요 / Couldn't load (${res.status}):`
        : `Reply request failed (${res.status}):`,
      data.error || data.code || 'no error text'
    );
    process.exit(1);
  }
  // Public Actions log: the answer repeats the reply text, so only states and ids are printed.
  console.log(
    JSON.stringify({
      ok: true,
      messageId: Number(data.messageId) || null,
      directiveIds: directiveMessageIds,
      outcome,
      emailDispatched: data.emailDispatched === true,
    })
  );
}

const [command, ...rest] = process.argv.slice(2);
const flags = parseFlags(rest);

if (command === 'inbox') {
  await runInbox(flags);
} else if (command === 'reply') {
  await runReply(flags);
} else {
  console.error('Usage: node scripts/ain-talk-bridge.mjs <inbox|reply> [options]');
  process.exit(1);
}
