#!/usr/bin/env node
/**
 * scripts/send-daily-reminders.mjs
 * ---------------------------------------------------------------------------
 * Daily 07:30 KST Weather Outfit & Weekly Sleeper Garment Web Push Dispatcher.
 *
 * - Queries opted-in subscriptions via `/api/admin/notifications/candidates`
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
import { buildReminderPayload } from '../server/pushNotificationService.js';

const __filename = fileURLToPath(import.meta.url);
const OPEN_METEO_SEOUL_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=37.5665&longitude=126.9780&current=temperature_2m,weather_code&timezone=Asia%2FSeoul';

function describeWmoWeatherKo(code) {
  const n = Number(code);
  if (n === 0) return '맑음';
  if (n >= 1 && n <= 3) return '구름 조금';
  if (n === 45 || n === 48) return '안개';
  if ((n >= 51 && n <= 67) || (n >= 80 && n <= 82)) return '비 예보';
  if ((n >= 71 && n <= 77) || n === 85 || n === 86) return '눈 예보';
  if (n >= 95) return '천둥번개';
  return '외출 전 확인';
}

export async function fetchMorningWeatherSummary(fetchImpl = fetch) {
  try {
    const res = await fetchImpl(OPEN_METEO_SEOUL_URL, {
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return '';
    const data = await res.json();
    const temp = data?.current?.temperature_2m;
    const code = data?.current?.weather_code;
    if (typeof temp !== 'number' || !Number.isFinite(temp)) return '';
    return `서울 ${Math.round(temp)}°C · ${describeWmoWeatherKo(code)}`;
  } catch {
    return '';
  }
}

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
  const fetchImpl = options.fetchImpl || fetch;

  if (!apiBaseUrl || !batchToken) {
    return {
      ok: true,
      skipped: true,
      skipReason: 'missing_api_base_or_batch_token',
      kind,
      candidates: 0,
      dispatched: 0,
      failed: 0,
      pruned: 0,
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

  let weatherText = String(options.weatherText || '').trim();
  if (!weatherText && kind === 'daily_weather' && !options.skipWeatherFetch && candidates.length > 0) {
    weatherText = await fetchMorningWeatherSummary(fetchImpl);
  }

  let webPushClient = options.webPushImpl || null;
  if (!webPushClient && !dryRun && vapidConfigured) {
    const mod = await import('web-push');
    webPushClient = mod.default || mod;
  }
  if (webPushClient && !dryRun && vapidConfigured && typeof webPushClient.setVapidDetails === 'function') {
    webPushClient.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  }

  let dispatched = 0;
  let failed = 0;
  let pruned = 0;
  const previews = [];

  for (const candidate of candidates) {
    const payload = buildReminderPayload({
      kind,
      displayName: candidate.displayName || '',
      weatherText,
      sleeperGarmentName: candidate.sleeperGarmentName || '',
    });
    previews.push({
      userId: candidate.userId,
      platform: candidate.platform,
      title: payload.title,
      body: payload.body,
    });

    if (!dryRun && vapidConfigured && webPushClient && candidate.hasWebPushKeys && candidate.p256dh && candidate.auth) {
      try {
        await webPushClient.sendNotification(
          {
            endpoint: candidate.endpoint,
            keys: {
              p256dh: candidate.p256dh,
              auth: candidate.auth,
            },
          },
          JSON.stringify(payload),
          { TTL: 3600 }
        );
        dispatched += 1;
      } catch (err) {
        failed += 1;
        const statusCode = Number(err?.statusCode || err?.status || 0);
        if (statusCode === 404 || statusCode === 410) {
          try {
            const pruneRes = await fetchImpl(`${apiBaseUrl}/api/admin/notifications/subscriptions`, {
              method: 'DELETE',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${batchToken}`,
              },
              body: JSON.stringify({ endpoint: candidate.endpoint }),
              signal: AbortSignal.timeout(8_000),
            });
            if (pruneRes.ok) pruned += 1;
          } catch {
            // Non-fatal cleanup error
          }
        }
      }
    }
  }

  return {
    ok: true,
    skipped: false,
    kind,
    dryRun,
    vapidConfigured,
    weatherText: weatherText || null,
    candidates: candidates.length,
    dispatched,
    failed,
    pruned,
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
