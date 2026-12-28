/**
 * server/dailyReminderBatch.js
 * ---------------------------------------------------------------------------
 * Shared Web Push dispatch engine used by both the CLI owner-test script
 * (scripts/send-daily-reminders.mjs) and the scheduled Cloud Run endpoint
 * (server/dailyReminderRoutes.js).
 */

import { buildReminderPayload } from './pushNotificationService.js';

const OPEN_METEO_SEOUL_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=37.5665&longitude=126.9780&current=temperature_2m,weather_code&timezone=Asia%2FSeoul';

export const DEFAULT_SEND_CONCURRENCY = 10;
export const DEFAULT_SEND_TIMEOUT_MS = 10_000;
export const DEFAULT_PRUNE_TIMEOUT_MS = 8_000;
// Leaves headroom inside Cloud Run's 120s request timeout (--timeout=120).
export const DEFAULT_BATCH_DEADLINE_MS = 100_000;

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

function toSafeCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function countUniqueReceivers(candidates) {
  const receiverKeys = new Set(
    candidates.map((c, idx) =>
      c?.userId === undefined || c?.userId === null || c?.userId === ''
        ? `__unknown_${idx}`
        : String(c.userId)
    )
  );
  return receiverKeys.size;
}

function withTimeout(workFactory, timeoutMs) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error('push_send_timeout'), { code: 'PUSH_SEND_TIMEOUT' }));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  const workPromise = Promise.resolve().then(workFactory);
  // Prevent unhandledRejection if a timed-out send fails later.
  workPromise.catch(() => {});
  return Promise.race([workPromise, timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
}

function clampLimit(value, fallback, maxAllowed) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(maxAllowed, n);
}

/**
 * Loads reminder candidates, optionally fetches Seoul morning weather, sends
 * encrypted Web Push payloads with bounded concurrency and timeouts, and
 * prunes expired 404/410 endpoints via the injected callback.
 *
 * @param {{
 *   kind?: string,
 *   dryRun?: boolean,
 *   loadCandidates: () => Promise<any[] | { skipped: true, ok?: boolean, skipReason?: string | null, candidates?: number, receivers?: number }>,
 *   pruneEndpoint?: (endpoint: string) => Promise<boolean | { ok?: boolean }>,
 *   vapidPublicKey?: string,
 *   vapidPrivateKey?: string,
 *   vapidSubject?: string,
 *   weatherText?: string,
 *   skipWeatherFetch?: boolean,
 *   fetchImpl?: typeof fetch,
 *   webPushImpl?: any,
 *   concurrency?: number,
 *   sendTimeoutMs?: number,
 *   pruneTimeoutMs?: number,
 *   deadlineMs?: number,
 *   nowMs?: () => number,
 *   buildPreviews?: boolean,
 *   onBeforeFirstSend?: () => void,
 * }} options
 */
export async function dispatchDailyReminders({
  kind = 'daily_weather',
  dryRun = false,
  loadCandidates,
  pruneEndpoint,
  vapidPublicKey = '',
  vapidPrivateKey = '',
  vapidSubject = 'mailto:raymond@ainvtry.com',
  weatherText: initialWeatherText = '',
  skipWeatherFetch = false,
  fetchImpl = fetch,
  webPushImpl = null,
  concurrency = DEFAULT_SEND_CONCURRENCY,
  sendTimeoutMs = DEFAULT_SEND_TIMEOUT_MS,
  pruneTimeoutMs = DEFAULT_PRUNE_TIMEOUT_MS,
  deadlineMs = DEFAULT_BATCH_DEADLINE_MS,
  nowMs = () => Date.now(),
  buildPreviews = false,
  onBeforeFirstSend = null,
}) {
  const safeKind = kind === 'sleeper_weekly' ? 'sleeper_weekly' : 'daily_weather';
  const publicKey = String(vapidPublicKey || '').trim();
  const privateKey = String(vapidPrivateKey || '').trim();
  const subject = String(vapidSubject || 'mailto:raymond@ainvtry.com').trim() || 'mailto:raymond@ainvtry.com';
  const vapidConfigured = Boolean(publicKey && privateKey);
  const startedAt = nowMs();
  const effectiveDeadlineMs = Math.max(1, Math.min(DEFAULT_BATCH_DEADLINE_MS, Number(deadlineMs) || DEFAULT_BATCH_DEADLINE_MS));
  const deadlineAt = startedAt + effectiveDeadlineMs;
  const maxConcurrency = clampLimit(concurrency, DEFAULT_SEND_CONCURRENCY, DEFAULT_SEND_CONCURRENCY);
  const perSendTimeoutMs = clampLimit(sendTimeoutMs, DEFAULT_SEND_TIMEOUT_MS, DEFAULT_SEND_TIMEOUT_MS);
  const perPruneTimeoutMs = clampLimit(pruneTimeoutMs, DEFAULT_PRUNE_TIMEOUT_MS, DEFAULT_PRUNE_TIMEOUT_MS);

  const loaded = await loadCandidates();
  if (!Array.isArray(loaded)) {
    return {
      ok: Boolean(loaded?.ok),
      skipped: true,
      skipReason: loaded?.skipReason || null,
      kind: safeKind,
      dryRun: Boolean(dryRun),
      vapidConfigured,
      weatherText: null,
      candidates: toSafeCount(loaded?.candidates),
      receivers: toSafeCount(loaded?.receivers),
      dispatched: 0,
      failed: 0,
      pruned: 0,
      deferred: 0,
      previews: [],
    };
  }

  const candidates = loaded;
  const receivers = countUniqueReceivers(candidates);

  let weatherText = String(initialWeatherText || '').trim();
  if (!weatherText && safeKind === 'daily_weather' && !skipWeatherFetch && candidates.length > 0) {
    weatherText = await fetchMorningWeatherSummary(fetchImpl);
  }

  const shouldSend = !dryRun && vapidConfigured && candidates.length > 0;
  let webPushClient = webPushImpl || null;
  if (!webPushClient && shouldSend) {
    const mod = await import('web-push');
    webPushClient = mod.default || mod;
  }
  if (webPushClient && shouldSend && typeof webPushClient.setVapidDetails === 'function') {
    webPushClient.setVapidDetails(subject, publicKey, privateKey);
  }

  let dispatched = 0;
  let failed = 0;
  let pruned = 0;
  let deferred = 0;
  let nextIndex = 0;
  let firstSendStarted = false;
  const previews = buildPreviews ? new Array(candidates.length) : [];

  const processCandidate = async (candidate, idx) => {
    const payload = buildReminderPayload({
      kind: safeKind,
      displayName: candidate?.displayName || '',
      weatherText,
      sleeperGarmentName: candidate?.sleeperGarmentName || '',
    });
    if (buildPreviews) {
      previews[idx] = {
        userId: candidate?.userId,
        platform: candidate?.platform,
        title: payload.title,
        body: payload.body,
      };
    }

    if (!shouldSend || !webPushClient) return;
    if (!candidate?.hasWebPushKeys || !candidate?.p256dh || !candidate?.auth) return;

    const remainingMs = deadlineAt - nowMs();
    if (remainingMs <= 0) {
      deferred += 1;
      return;
    }
    const attemptTimeoutMs = Math.max(1, Math.min(perSendTimeoutMs, remainingMs));

    if (!firstSendStarted) {
      firstSendStarted = true;
      if (typeof onBeforeFirstSend === 'function') onBeforeFirstSend();
    }

    try {
      await withTimeout(
        () =>
          webPushClient.sendNotification(
            {
              endpoint: candidate.endpoint,
              keys: {
                p256dh: candidate.p256dh,
                auth: candidate.auth,
              },
            },
            JSON.stringify(payload),
            { TTL: 3600, timeout: attemptTimeoutMs }
          ),
        attemptTimeoutMs
      );
      dispatched += 1;
    } catch (err) {
      failed += 1;
      const statusCode = Number(err?.statusCode || err?.status || 0);
      if ((statusCode === 404 || statusCode === 410) && typeof pruneEndpoint === 'function') {
        const pruneRemainingMs = deadlineAt - nowMs();
        if (pruneRemainingMs > 0) {
          try {
            const pruneOutcome = await withTimeout(
              () => pruneEndpoint(candidate.endpoint),
              Math.max(1, Math.min(perPruneTimeoutMs, pruneRemainingMs))
            );
            if (
              pruneOutcome === true ||
              Boolean(pruneOutcome && typeof pruneOutcome === 'object' && pruneOutcome.ok === true)
            ) {
              pruned += 1;
            }
          } catch {
            // Non-fatal cleanup error
          }
        }
      }
    }
  };

  if (candidates.length > 0) {
    const workerCount = shouldSend ? Math.min(maxConcurrency, candidates.length) : 1;
    const worker = async () => {
      while (nextIndex < candidates.length) {
        const idx = nextIndex;
        nextIndex += 1;
        if (shouldSend && nowMs() >= deadlineAt) {
          deferred += 1;
          continue;
        }
        await processCandidate(candidates[idx], idx);
      }
    };
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  return {
    ok: true,
    skipped: false,
    skipReason: null,
    kind: safeKind,
    dryRun: Boolean(dryRun),
    vapidConfigured,
    weatherText: weatherText || null,
    candidates: candidates.length,
    receivers,
    dispatched,
    failed,
    pruned,
    deferred,
    previews: buildPreviews ? previews.filter(Boolean).slice(0, 10) : [],
  };
}
