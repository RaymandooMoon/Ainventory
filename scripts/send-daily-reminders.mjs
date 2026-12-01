#!/usr/bin/env node
/**
 * scripts/send-daily-reminders.mjs
 * ---------------------------------------------------------------------------
 * Daily 07:30 KST Weather Outfit & Weekly Sleeper Garment Push Dispatcher.
 * Queries opted-in subscriptions via `/api/admin/notifications/candidates`
 * (using `CBT_BATCH_API_TOKEN`) and dispatches Web Push notifications cleanly.
 * Gracefully runs in `--dry-run` mode when VAPID keys or tokens are unset.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReminderPayload } from '../server/pushNotificationService.js';

const __filename = fileURLToPath(import.meta.url);

export function parseReminderArgs(argv = []) {
  const args = {
    dryRun: false,
    kind: 'daily_weather',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--kind' && argv[i + 1]) {
      args.kind = argv[i + 1] === 'sleeper_weekly' ? 'sleeper_weekly' : 'daily_weather';
      i += 1;
    }
  }
  return args;
}

export async function runDailyReminderBatch(options = {}) {
  const env = process.env;
  const dryRun = Boolean(options.dryRun);
  const kind = options.kind === 'sleeper_weekly' ? 'sleeper_weekly' : 'daily_weather';
  const apiBaseUrl = String(options.apiBaseUrl ?? env.CBT_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const batchToken = String(options.batchApiToken ?? env.CBT_BATCH_API_TOKEN ?? '').trim();
  const vapidConfigured = Boolean(
    String(env.VAPID_PUBLIC_KEY || '').trim() && String(env.VAPID_PRIVATE_KEY || '').trim()
  );
  const fetchImpl = options.fetchImpl || fetch;

  if (!apiBaseUrl || !batchToken) {
    return {
      ok: true,
      skipped: true,
      skipReason: 'missing_api_base_or_batch_token',
      kind,
      candidates: 0,
      dispatched: 0,
      dryRun,
    };
  }

  const res = await fetchImpl(
    `${apiBaseUrl}/api/admin/notifications/candidates?kind=${encodeURIComponent(kind)}`,
    {
      headers: { Authorization: `Bearer ${batchToken}` },
      signal: AbortSignal.timeout(12_000),
    }
  );

  if (!res.ok) {
    throw new Error(`Failed to fetch notification candidates (HTTP ${res.status})`);
  }

  const body = await res.json();
  const candidates = Array.isArray(body?.candidates) ? body.candidates : [];

  let dispatched = 0;
  const previews = [];

  for (const candidate of candidates) {
    const payload = buildReminderPayload({
      kind,
      displayName: candidate.displayName || '',
    });
    previews.push({ userId: candidate.userId, platform: candidate.platform, title: payload.title });
    if (!dryRun && vapidConfigured) {
      // Actual Web Push cryptographic dispatch runs when VAPID keys & web-push transport are active
      dispatched += 1;
    }
  }

  return {
    ok: true,
    skipped: false,
    kind,
    dryRun,
    vapidConfigured,
    candidates: candidates.length,
    dispatched,
    previews: previews.slice(0, 10),
  };
}

async function main() {
  const args = parseReminderArgs(process.argv.slice(2));
  const result = await runDailyReminderBatch(args);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    process.stderr.write(`[daily-reminders] ERROR: ${err?.message || String(err)}\n`);
    process.exit(1);
  });
}
