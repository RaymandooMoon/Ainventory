#!/usr/bin/env node
/**
 * scripts/send-daily-reminders.mjs
 * ---------------------------------------------------------------------------
 * Daily 07:30 KST Weather Outfit & Weekly Sleeper Garment Web Push Dispatcher.
 *
 * - Queries opted-in subscriptions via `/api/admin/notifications/audience-candidates`
 *   using `CBT_BATCH_API_TOKEN`.
 * - Fetches live Seoul morning temperature & condition from Open-Meteo for
 *   personalized `daily_weather` copy (graceful fallback when offline).
 * - Dispatches real VAPID-signed encrypted Web Push messages via `web-push`.
 * - Automatically prunes expired/revoked endpoints (HTTP 404/410) via
 *   `DELETE /api/admin/notifications/subscriptions`.
 * - Safely runs in `--dry-run` mode or skips cleanly when VAPID/tokens are unset.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  dispatchDailyReminders,
  fetchMorningWeatherSummary,
} from '../server/dailyReminderBatch.js';

export { fetchMorningWeatherSummary };

const __filename = fileURLToPath(import.meta.url);

const ALLOWED_SKIP_REASONS = new Set([
  'missing_api_base_or_batch_token',
  'broadcast_disabled',
  'test_recipient_missing',
  'audience_not_confirmed',
  'test_recipient_not_found',
  'owner_audience_has_more_than_one_member',
]);

function normalizeAudience(value) {
  return value === 'all' ? 'all' : 'owner';
}

function toSafeCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

export function toPublicSummary(result = {}) {
  const skipReason =
    typeof result?.skipReason === 'string' && ALLOWED_SKIP_REASONS.has(result.skipReason)
      ? result.skipReason
      : null;
  return {
    ok: Boolean(result?.ok),
    skipped: Boolean(result?.skipped),
    skipReason,
    kind: result?.kind === 'sleeper_weekly' ? 'sleeper_weekly' : 'daily_weather',
    dryRun: Boolean(result?.dryRun),
    audience: normalizeAudience(result?.audience),
    vapidConfigured: Boolean(result?.vapidConfigured),
    candidates: toSafeCount(result?.candidates),
    receivers: toSafeCount(result?.receivers),
    dispatched: toSafeCount(result?.dispatched),
    failed: toSafeCount(result?.failed),
    pruned: toSafeCount(result?.pruned),
  };
}

export function parseReminderArgs(argv = []) {
  const args = {
    dryRun: false,
    kind: 'daily_weather',
    audience: 'owner',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--kind' && argv[i + 1]) {
      args.kind = argv[i + 1] === 'sleeper_weekly' ? 'sleeper_weekly' : 'daily_weather';
      i += 1;
    } else if (a === '--audience') {
      if (argv[i + 1] && !String(argv[i + 1]).startsWith('--')) {
        args.audience = normalizeAudience(argv[i + 1]);
        i += 1;
      } else {
        args.audience = 'owner';
      }
    } else if (typeof a === 'string' && a.startsWith('--audience=')) {
      args.audience = normalizeAudience(a.slice('--audience='.length));
    }
  }
  return args;
}

export async function runDailyReminderBatch(options = {}) {
  const env = process.env;
  const dryRun = Boolean(options.dryRun);
  const kind = options.kind === 'sleeper_weekly' ? 'sleeper_weekly' : 'daily_weather';
  const audience = normalizeAudience(options.audience);
  const apiBaseUrl = String(options.apiBaseUrl ?? env.CBT_API_BASE_URL ?? '')
    .trim()
    .replace(/\/+$/, '');
  const batchToken = String(options.batchApiToken ?? env.CBT_BATCH_API_TOKEN ?? '').trim();
  const vapidPublicKey = String(options.vapidPublicKey ?? env.VAPID_PUBLIC_KEY ?? '').trim();
  const vapidPrivateKey = String(options.vapidPrivateKey ?? env.VAPID_PRIVATE_KEY ?? '').trim();
  const vapidSubject =
    String(options.vapidSubject ?? env.VAPID_SUBJECT ?? 'mailto:raymond@ainvtry.com').trim() ||
    'mailto:raymond@ainvtry.com';
  const vapidConfigured = Boolean(vapidPublicKey && vapidPrivateKey);
  const testRecipientEmail = String(
    options.testRecipientEmail ?? env.PUSH_TEST_RECIPIENT_EMAIL ?? ''
  )
    .trim()
    .toLowerCase();
  const fetchImpl = options.fetchImpl || fetch;

  if (!apiBaseUrl || !batchToken) {
    return {
      ok: true,
      skipped: true,
      skipReason: 'missing_api_base_or_batch_token',
      kind,
      dryRun,
      audience,
      vapidConfigured,
      candidates: 0,
      receivers: 0,
      dispatched: 0,
      failed: 0,
      pruned: 0,
    };
  }

  if (audience === 'all' && env.PUSH_SCHEDULE_ENABLED !== 'true') {
    return {
      ok: false,
      skipped: true,
      skipReason: 'broadcast_disabled',
      kind,
      dryRun,
      audience,
      vapidConfigured,
      candidates: 0,
      receivers: 0,
      dispatched: 0,
      failed: 0,
      pruned: 0,
    };
  }

  if (audience === 'owner' && (!testRecipientEmail || !testRecipientEmail.includes('@'))) {
    return {
      ok: false,
      skipped: true,
      skipReason: 'test_recipient_missing',
      kind,
      dryRun,
      audience,
      vapidConfigured,
      candidates: 0,
      receivers: 0,
      dispatched: 0,
      failed: 0,
      pruned: 0,
    };
  }

  const requestHeaders = {
    Authorization: `Bearer ${batchToken}`,
    ...(audience === 'owner'
      ? { 'X-Push-Test-Recipient': testRecipientEmail }
      : { 'X-Push-Broadcast': 'enabled' }),
  };

  const batchResult = await dispatchDailyReminders({
    kind,
    dryRun,
    loadCandidates: async () => {
      const res = await fetchImpl(
        `${apiBaseUrl}/api/admin/notifications/audience-candidates?kind=${encodeURIComponent(kind)}&audience=${encodeURIComponent(audience)}`,
        {
          headers: requestHeaders,
          signal: AbortSignal.timeout(12_000),
        }
      );

      if (!res.ok) {
        const httpStatus = Number(res.status) || 0;
        const err = new Error(`Failed to fetch notification candidates (HTTP ${httpStatus})`);
        err.httpStatus = httpStatus;
        throw err;
      }

      const body = await res.json();
      // Fail closed when talking to an older server or mismatched audience response.
      if (body?.audience !== audience) {
        return { skipped: true, ok: false, skipReason: 'audience_not_confirmed' };
      }

      if (audience === 'owner' && body?.recipientMatched !== true) {
        return { skipped: true, ok: false, skipReason: 'test_recipient_not_found' };
      }

      const candidates = Array.isArray(body?.candidates) ? body.candidates : [];
      const receiverKeys = new Set(
        candidates.map((c, idx) =>
          c?.userId === undefined || c?.userId === null || c?.userId === ''
            ? `__unknown_${idx}`
            : String(c.userId)
        )
      );
      const receivers = receiverKeys.size;

      // Fail closed in owner mode if the server ever returns more than one member.
      if (audience === 'owner' && receivers > 1) {
        return {
          skipped: true,
          ok: false,
          skipReason: 'owner_audience_has_more_than_one_member',
          candidates: candidates.length,
          receivers,
        };
      }

      return candidates;
    },
    pruneEndpoint: async (endpoint) => {
      const pruneRes = await fetchImpl(`${apiBaseUrl}/api/admin/notifications/subscriptions`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${batchToken}`,
        },
        body: JSON.stringify({ endpoint }),
        signal: AbortSignal.timeout(8_000),
      });
      return pruneRes.ok;
    },
    vapidPublicKey,
    vapidPrivateKey,
    vapidSubject,
    weatherText: options.weatherText,
    skipWeatherFetch: options.skipWeatherFetch,
    fetchImpl,
    webPushImpl: options.webPushImpl,
    buildPreviews: true,
  });

  if (batchResult.skipped) {
    return {
      ok: batchResult.ok,
      skipped: true,
      skipReason: batchResult.skipReason,
      kind,
      dryRun,
      audience,
      vapidConfigured,
      candidates: batchResult.candidates,
      receivers: batchResult.receivers,
      dispatched: 0,
      failed: 0,
      pruned: 0,
    };
  }

  return {
    ok: true,
    skipped: false,
    skipReason: null,
    kind,
    dryRun,
    audience,
    vapidConfigured,
    weatherText: batchResult.weatherText,
    candidates: batchResult.candidates,
    receivers: batchResult.receivers,
    dispatched: batchResult.dispatched,
    failed: batchResult.failed,
    pruned: batchResult.pruned,
    previews: batchResult.previews,
  };
}

async function main() {
  const args = parseReminderArgs(process.argv.slice(2));
  const result = await runDailyReminderBatch(args);
  process.stdout.write(`${JSON.stringify(toPublicSummary(result), null, 2)}\n`);
  if (!result.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    const status = Number(err?.httpStatus || err?.statusCode || err?.status || 0);
    const safeDetail =
      Number.isInteger(status) && status >= 100 && status <= 599
        ? `HTTP ${status}`
        : 'unexpected_error';
    process.stderr.write(`[daily-reminders] ERROR: ${safeDetail}\n`);
    process.exitCode = 1;
  });
}
