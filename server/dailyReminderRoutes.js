/**
 * server/dailyReminderRoutes.js
 * ---------------------------------------------------------------------------
 * GCP Cloud Scheduler endpoint for exact-time daily weather push alerts:
 *   - POST /api/ops/daily-reminders  (07:30 KST daily, body: {"kind":"daily_weather"})
 *
 * Authentication:
 *   Uses OPS_CRON_TOKEN or a verified Cloud Scheduler OIDC ID token only.
 *   CBT_BATCH_API_TOKEN is deliberately disabled for this broadcast route.
 */

import { getKstNowParts } from '../scripts/send-founder-briefing-email.mjs';
import {
  DEFAULT_BATCH_DEADLINE_MS,
  DEFAULT_SEND_CONCURRENCY,
  DEFAULT_SEND_TIMEOUT_MS,
  dispatchDailyReminders,
} from './dailyReminderBatch.js';
import {
  authenticateOpsSchedulerRequest,
  defaultVerifyGoogleOidcToken,
  ensureOpsSchedulerTables,
} from './opsBriefingRouter.js';
import {
  listDispatchCandidates,
  pruneExpiredPushSubscription,
  resolveUniqueVerifiedRecipientId,
} from './pushNotificationService.js';

const DAILY_WEATHER_KIND = 'daily_weather';
const WINDOW_START_HOUR_KST = 7;
const WINDOW_END_HOUR_KST = 10;
const CLAIM_PLACEHOLDER = 'sending';

/**
 * Queries notification dispatch candidates using the same database logic as
 * GET /api/admin/notifications/audience-candidates.
 *
 * @param {any} db
 * @param {{ kind?: string, audience?: 'owner' | 'all', recipientEmail?: string }} [options]
 * @returns {Promise<{ matched: boolean, candidates: any[] }>}
 */
export async function queryAudienceCandidates(
  db,
  { kind = DAILY_WEATHER_KIND, audience = 'all', recipientEmail = '' } = {}
) {
  const safeKind = kind === 'sleeper_weekly' ? 'sleeper_weekly' : DAILY_WEATHER_KIND;
  if (audience === 'owner') {
    const match = await resolveUniqueVerifiedRecipientId(db, recipientEmail);
    const candidates = match.matched
      ? await listDispatchCandidates(db, {
          kind: safeKind,
          audience: 'owner',
          recipientUserId: match.userId,
        })
      : [];
    return { matched: Boolean(match.matched), candidates };
  }
  const candidates = await listDispatchCandidates(db, { kind: safeKind, audience: 'all' });
  return { matched: true, candidates };
}

/** The ops scheduler check without the CBT batch token. */
function authenticateDailyReminders(req, options) {
  return authenticateOpsSchedulerRequest(req, {
    ...options,
    env: { ...options.env, CBT_BATCH_API_TOKEN: '' },
  });
}

function isDuplicateKeyError(err) {
  const detail = `${String(err?.code || '')} ${String(err?.message || '')}`;
  return /UNIQUE|SQLITE_CONSTRAINT|23505|duplicate key/i.test(detail);
}

function writeCountsLog(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

/**
 * Registers POST /ops/daily-reminders onto the Express API router.
 *
 * @param {import('express').Router} router
 * @param {{
 *   db: any,
 *   env?: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch,
 *   verifyOidcToken?: (idToken: string, fetchImpl?: typeof fetch) => Promise<any>,
 *   nowProvider?: () => Date,
 *   webPushImpl?: any,
 *   concurrency?: number,
 *   sendTimeoutMs?: number,
 *   deadlineMs?: number,
 *   dispatchImpl?: typeof dispatchDailyReminders,
 * }} deps
 */
export function registerDailyReminderRoutes(
  router,
  {
    db,
    env = process.env,
    fetchImpl = fetch,
    verifyOidcToken = defaultVerifyGoogleOidcToken,
    nowProvider = () => new Date(),
    webPushImpl = null,
    concurrency = DEFAULT_SEND_CONCURRENCY,
    sendTimeoutMs = DEFAULT_SEND_TIMEOUT_MS,
    deadlineMs = DEFAULT_BATCH_DEADLINE_MS,
    dispatchImpl = dispatchDailyReminders,
  }
) {
  let tablesEnsured = false;
  async function ensureTablesOnce() {
    if (tablesEnsured) return;
    await ensureOpsSchedulerTables(db);
    tablesEnsured = true;
  }

  router.post('/ops/daily-reminders', async (req, res) => {
    const requestStartedMs = Date.now();
    res.setHeader('Cache-Control', 'private, no-store');

    const auth = await authenticateDailyReminders(req, {
      env,
      verifyOidcToken,
      fetchImpl,
      nowProvider,
    });
    if (!auth?.ok) {
      return res.status(401).json({
        ok: false,
        error: '스케줄러 인증에 실패했어요.',
        code: 'OPS_UNAUTHORIZED',
      });
    }

    if (req.body?.kind !== DAILY_WEATHER_KIND) {
      return res.status(400).json({
        ok: false,
        error: "kind는 'daily_weather'만 보낼 수 있어요.",
        code: 'INVALID_REMINDER_KIND',
      });
    }

    if (env.PUSH_SCHEDULE_ENABLED !== 'true') {
      return res.status(200).json({ ok: true, skipped: true, reason: 'schedule_off' });
    }

    const vapidPublicKey = String(env.VAPID_PUBLIC_KEY || '').trim();
    const vapidPrivateKey = String(env.VAPID_PRIVATE_KEY || '').trim();
    const vapidSubject =
      String(env.VAPID_SUBJECT || 'mailto:raymond@ainvtry.com').trim() ||
      'mailto:raymond@ainvtry.com';
    if (!vapidPublicKey || !vapidPrivateKey) {
      return res.status(200).json({ ok: true, skipped: true, reason: 'vapid_missing' });
    }

    const now = nowProvider();
    const kst = getKstNowParts(now);
    if (kst.hour < WINDOW_START_HOUR_KST) {
      return res.status(200).json({ ok: true, skipped: true, reason: 'too_early' });
    }
    if (kst.hour >= WINDOW_END_HOUR_KST) {
      return res.status(200).json({ ok: true, skipped: true, reason: 'too_late' });
    }

    await ensureTablesOnce();
    const dispatchKey = `push:daily_weather:${kst.dateStr}`;
    const claimedAt = now.toISOString();

    // Claimed before the first send so retries and concurrent calls cannot send twice.
    // A failure before the first send starts releases this claim so the retry can run.
    // Once the first send has started, the claim stays even if the run stops half way,
    // because we cannot tell which members already received the push.
    let claimChanges = 0;
    try {
      const claim = await db
        .prepare(
          `INSERT INTO ops_briefing_dispatches (dispatch_key, kst_date, slot, subject, sent_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(dispatch_key) DO NOTHING`
        )
        .run(dispatchKey, kst.dateStr, DAILY_WEATHER_KIND, CLAIM_PLACEHOLDER, claimedAt);
      claimChanges = Number(claim?.changes || 0);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        claimChanges = 0;
      } else {
        throw err;
      }
    }
    if (claimChanges !== 1) {
      return res.status(200).json({ ok: true, skipped: true, reason: 'already_sent' });
    }

    let result;
    let sendStarted = false;
    try {
      const remainingDeadlineMs = Math.max(
        1,
        Math.min(DEFAULT_BATCH_DEADLINE_MS, (Number(deadlineMs) || DEFAULT_BATCH_DEADLINE_MS) - (Date.now() - requestStartedMs))
      );
      result = await dispatchImpl({
        kind: DAILY_WEATHER_KIND,
        dryRun: false,
        loadCandidates: async () => {
          const { candidates } = await queryAudienceCandidates(db, {
            kind: DAILY_WEATHER_KIND,
            audience: 'all',
          });
          return candidates.filter(
            (c) =>
              c &&
              c.hasWebPushKeys &&
              String(c.p256dh || '').trim() !== '' &&
              String(c.auth || '').trim() !== ''
          );
        },
        pruneEndpoint: async (endpoint) => {
          const outcome = await pruneExpiredPushSubscription(db, endpoint);
          return Boolean(outcome?.ok && Number(outcome?.pruned || 0) > 0);
        },
        vapidPublicKey,
        vapidPrivateKey,
        vapidSubject,
        fetchImpl,
        webPushImpl,
        concurrency,
        sendTimeoutMs,
        deadlineMs: remainingDeadlineMs,
        buildPreviews: false,
        onBeforeFirstSend: () => {
          sendStarted = true;
        },
      });
    } catch {
      if (!sendStarted) {
        try {
          await db
            .prepare('DELETE FROM ops_briefing_dispatches WHERE dispatch_key = ? AND subject = ?')
            .run(dispatchKey, CLAIM_PLACEHOLDER);
        } catch {
          // Best-effort release; a failed delete leaves the claim in place.
        }
      }
      writeCountsLog({
        event: 'daily_reminder_error',
        kstDate: kst.dateStr,
        kind: DAILY_WEATHER_KIND,
        code: 'DISPATCH_FAILED',
      });
      return res.status(500).json({
        ok: false,
        error: '알림을 보내는 중 문제가 생겼어요.',
        code: 'DAILY_REMINDER_FAILED',
      });
    }

    const summary = {
      ok: true,
      skipped: false,
      kind: DAILY_WEATHER_KIND,
      candidates: result.candidates,
      receivers: result.receivers,
      dispatched: result.dispatched,
      failed: result.failed,
      pruned: result.pruned,
      deferred: result.deferred,
    };

    try {
      const countsSubject =
        `candidates=${summary.candidates} receivers=${summary.receivers} ` +
        `dispatched=${summary.dispatched} failed=${summary.failed} ` +
        `pruned=${summary.pruned} deferred=${summary.deferred}`;
      await db
        .prepare(
          `UPDATE ops_briefing_dispatches
           SET subject = ?, sent_at = ?
           WHERE dispatch_key = ?`
        )
        .run(countsSubject, nowProvider().toISOString(), dispatchKey);
    } catch {
      // Non-fatal: the claim row stays in place so retries cannot resend.
    }

    writeCountsLog({
      event: 'daily_reminder_dispatch',
      kstDate: kst.dateStr,
      ...summary,
    });

    return res.status(200).json(summary);
  });
}
