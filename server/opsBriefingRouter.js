/**
 * server/opsBriefingRouter.js
 * ---------------------------------------------------------------------------
 * GCP Cloud Scheduler -> Cloud Run exact-time ops endpoints:
 *   - POST /api/ops/founder-briefing  (08:00 & 18:00 KST exact delivery, idempotent per KST date+slot)
 *   - POST /api/ops/health-watchdog   (15-min live prod health monitor with DB outage deduplication)
 *
 * Authentication:
 *   1. Google Cloud Scheduler OIDC ID Token (`Authorization: Bearer <jwt>`) verified against
 *      Google's tokeninfo endpoint + strict `iss`, `aud`, `email_verified`, and SA allowlist checks.
 *   2. Shared ops token fallback (`Authorization: Bearer <token>` or `X-Ops-Token: <token>`)
 *      matching `OPS_CRON_TOKEN` or `CBT_BATCH_API_TOKEN` via timing-safe comparison.
 */

import crypto from 'node:crypto';
import {
  DEFAULT_HEALTH_ENDPOINTS,
  deliverResendEmail,
  executeFounderBriefing,
  getKstNowParts,
  probeHealthEndpoints,
  renderCriticalAlertEmail,
  resolveBriefingSlot,
} from '../scripts/send-founder-briefing-email.mjs';
import { buildHourlyCeoReportPayload } from '../scripts/send-dev-hq-hourly-report.mjs';
import { getCbtDailyHealthStats } from './cbtFeedbackService.js';
import { dispatchDualChannelReportEmail } from './devHqReportMailer.js';

const GOOGLE_TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo';
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const WATCHDOG_STATE_KEY = 'prod_critical_endpoints';
/** Stands in for the subject while an hourly report is on its way. */
const HOURLY_SENDING = 'sending';

function timingSafeEquals(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (left.length === 0 || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function normalizeUrlNoTrailingSlash(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function parseAllowedServiceAccounts(env = process.env) {
  const raw = String(env.OPS_SCHEDULER_SA_EMAILS || '').trim();
  if (!raw) return new Set();
  return new Set(
    raw
      .split(/[,\s;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.includes('@'))
  );
}

function buildAllowedAudiences(req, env = process.env) {
  const allowed = new Set();
  const add = (val) => {
    const clean = normalizeUrlNoTrailingSlash(val);
    if (clean) allowed.add(clean);
  };
  for (const raw of String(env.OPS_SCHEDULER_AUDIENCE || '').split(/[,\s;]+/)) {
    add(raw);
  }
  add(env.APP_PUBLIC_ORIGIN);
  const host = String(req.get?.('host') || '').trim();
  if (host) {
    const proto = String(req.headers?.['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim();
    const root = `${proto}://${host}`;
    add(root);
    add(`https://${host}`);
    const fullPath = `${req.baseUrl || ''}${req.path || ''}`;
    if (fullPath) {
      add(`${root}${fullPath}`);
      add(`https://${host}${fullPath}`);
    }
  }
  return allowed;
}

export async function defaultVerifyGoogleOidcToken(idToken, fetchImpl = fetch) {
  const token = String(idToken || '').trim();
  if (!token || token.split('.').length !== 3) return null;
  try {
    const url = `${GOOGLE_TOKENINFO_URL}?${new URLSearchParams({ id_token: token }).toString()}`;
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function authenticateOpsSchedulerRequest(
  req,
  {
    env = process.env,
    verifyOidcToken = defaultVerifyGoogleOidcToken,
    fetchImpl = fetch,
    nowProvider = () => new Date(),
  } = {}
) {
  const authHeader = String(req.headers?.authorization || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const bearerToken = bearerMatch ? bearerMatch[1].trim() : '';
  const opsHeaderToken = String(
    req.headers?.['x-ops-token'] || req.headers?.['x-cbt-batch-token'] || ''
  ).trim();

  // 1. Shared ops/batch token auth
  const candidateTokens = [opsHeaderToken, bearerToken].filter(Boolean);
  const configuredSecrets = [
    String(env.OPS_CRON_TOKEN || '').trim(),
    String(env.CBT_BATCH_API_TOKEN || '').trim(),
  ].filter(Boolean);

  for (const candidate of candidateTokens) {
    for (const secret of configuredSecrets) {
      if (timingSafeEquals(candidate, secret)) {
        return { ok: true, method: 'shared_token', actor: 'ops-token' };
      }
    }
  }

  // 2. Google Cloud Scheduler OIDC ID token auth
  const allowedSAs = parseAllowedServiceAccounts(env);
  if (bearerToken && bearerToken.split('.').length === 3 && allowedSAs.size > 0) {
    const claims = await verifyOidcToken(bearerToken, fetchImpl);
    if (!claims || typeof claims !== 'object') {
      return { ok: false, reason: 'invalid_oidc_token' };
    }
    const iss = String(claims.iss || '').trim();
    const email = String(claims.email || '').trim().toLowerCase();
    const emailVerified = claims.email_verified === true || claims.email_verified === 'true';
    const aud = normalizeUrlNoTrailingSlash(claims.aud);
    const exp = Number(claims.exp);
    const nowSec = Math.floor(nowProvider().getTime() / 1000);
    const allowedAudiences = buildAllowedAudiences(req, env);

    if (!VALID_GOOGLE_ISSUERS.has(iss)) {
      return { ok: false, reason: 'invalid_oidc_issuer' };
    }
    if (!emailVerified || !allowedSAs.has(email)) {
      return { ok: false, reason: 'unauthorized_service_account' };
    }
    if (!Number.isFinite(exp) || exp <= nowSec) {
      return { ok: false, reason: 'expired_oidc_token' };
    }
    if (allowedAudiences.size > 0 && !allowedAudiences.has(aud)) {
      return { ok: false, reason: 'invalid_oidc_audience' };
    }
    return { ok: true, method: 'gcp_oidc', actor: email };
  }

  return { ok: false, reason: 'missing_or_invalid_credentials' };
}

export async function ensureOpsSchedulerTables(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS ops_briefing_dispatches (
      dispatch_key TEXT PRIMARY KEY,
      kst_date TEXT NOT NULL,
      slot TEXT NOT NULL,
      subject TEXT NOT NULL,
      sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ops_watchdog_state (
      state_key TEXT PRIMARY KEY,
      is_outage INTEGER NOT NULL DEFAULT 0,
      started_at TEXT,
      last_checked_at TEXT NOT NULL,
      last_error TEXT
    );
  `);
}

function parseBooleanFlag(val) {
  if (val === true || val === 1) return true;
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

/**
 * Registers Cloud Scheduler operational endpoints onto the Express API router.
 *
 * @param {import('express').Router} router
 * @param {{
 *   db: any,
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 *   verifyOidcToken?: (idToken: string, fetchImpl?: typeof fetch) => Promise<any>,
 *   nowProvider?: () => Date,
 *   watchdogRetryDelayMs?: number,
 * }} deps
 */
export function registerOpsBriefingRoutes(
  router,
  {
    db,
    env = process.env,
    fetchImpl = fetch,
    verifyOidcToken = defaultVerifyGoogleOidcToken,
    nowProvider = () => new Date(),
    watchdogRetryDelayMs = 2000,
  }
) {
  let tablesEnsured = false;
  async function ensureTablesOnce() {
    if (tablesEnsured) return;
    await ensureOpsSchedulerTables(db);
    tablesEnsured = true;
  }

  async function requireOpsSchedulerAuth(req, res, next) {
    res.setHeader('Cache-Control', 'private, no-store');
    const auth = await authenticateOpsSchedulerRequest(req, {
      env,
      verifyOidcToken,
      fetchImpl,
      nowProvider,
    });
    if (!auth.ok) {
      return res.status(401).json({
        ok: false,
        error: '스케줄러 인증에 실패했습니다.',
        code: 'OPS_UNAUTHORIZED',
      });
    }
    req.opsAuth = auth;
    return next();
  }

  router.post('/ops/founder-briefing', requireOpsSchedulerAuth, async (req, res) => {
    await ensureTablesOnce();
    const now = nowProvider();
    const rawSlot = String(req.body?.slot ?? req.query?.slot ?? 'auto').trim();
    const dryRun = parseBooleanFlag(req.body?.dryRun ?? req.body?.dry_run ?? req.query?.dryRun);
    const force = parseBooleanFlag(req.body?.force ?? req.query?.force);

    const slot = resolveBriefingSlot(rawSlot, now);
    const kst = getKstNowParts(now);
    const dispatchKey = `${kst.dateStr}:${slot}`;

    if (!dryRun && !force) {
      const existing = await db
        .prepare('SELECT dispatch_key, subject, sent_at FROM ops_briefing_dispatches WHERE dispatch_key = ?')
        .get(dispatchKey);
      if (existing) {
        return res.json({
          ok: true,
          status: 'already_sent',
          slot,
          dispatchKey,
          subject: existing.subject,
          sentAt: existing.sent_at,
          emailSent: false,
        });
      }
    }

    let cbtOverride = null;
    try {
      cbtOverride = await getCbtDailyHealthStats(db);
    } catch {
      cbtOverride = null;
    }

    const siteOrigin = String(
      env.APP_PUBLIC_ORIGIN || env.CBT_API_BASE_URL || 'https://ainvtry.com'
    ).trim();
    const repo = String(env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory').trim();
    const toEmail =
      env.CBT_FOUNDER_EMAIL || env.NEWSLETTER_NOTIFY_EMAIL || env.NOTIFY_TO_EMAIL || 'raymond@ainvtry.com';
    const fromEmail =
      env.OPS_BRIEFING_FROM_EMAIL || env.RESEND_FROM_EMAIL || 'iNVTRY Ops <newsletter@ainvtry.com>';
    const resendApiKey = String(env.RESEND_API_KEY || '').trim();
    const githubToken = String(env.GITHUB_TOKEN || '').trim();

    const result = await executeFounderBriefing({
      slot,
      siteOrigin,
      repo,
      githubToken,
      cbtOverride,
      resendApiKey,
      toEmail,
      fromEmail,
      dryRun,
      now,
      fetchImpl,
    });

    if (result.outcome.sent) {
      const sentAt = now.toISOString();
      await db
        .prepare(
          `INSERT INTO ops_briefing_dispatches (dispatch_key, kst_date, slot, subject, sent_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(dispatch_key) DO UPDATE SET subject = excluded.subject, sent_at = excluded.sent_at`
        )
        .run(dispatchKey, kst.dateStr, slot, result.outcome.subject, sentAt);
    }

    return res.json({
      ok: true,
      status: result.outcome.dryRun
        ? 'dry_run'
        : result.outcome.skipped
          ? 'skipped'
          : 'sent',
      slot,
      dispatchKey,
      subject: result.outcome.subject,
      emailSent: Boolean(result.outcome.sent),
      skipReason: result.outcome.skipReason || null,
      cbtIncluded: Boolean(result.cbt?.available),
      githubIncluded: Boolean(result.github?.available),
      hasCritical: result.rendered.hasCritical,
      hasHigh: result.rendered.hasHigh,
    });
  });

  router.post('/ops/dev-hq-hourly-report', requireOpsSchedulerAuth, async (req, res) => {
    await ensureTablesOnce();
    const now = nowProvider();
    const dryRun = parseBooleanFlag(req.body?.dryRun ?? req.body?.dry_run ?? req.query?.dryRun);
    const force = parseBooleanFlag(req.body?.force ?? req.query?.force);
    const kst = getKstNowParts(now);
    const hourStr = String(kst.hour).padStart(2, '0');
    const slot = `dev_hq_hourly_${hourStr}`;
    const dispatchKey = `dev-hq-hourly:${kst.dateStr}:${hourStr}`;

    if (!dryRun && !force) {
      // Taken before the e-mail goes out, so that two calls in the same hour cannot both send it.
      const claim = await db
        .prepare(
          `INSERT INTO ops_briefing_dispatches (dispatch_key, kst_date, slot, subject, sent_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(dispatch_key) DO NOTHING`
        )
        .run(dispatchKey, kst.dateStr, slot, HOURLY_SENDING, now.toISOString());
      if (Number(claim?.changes || 0) !== 1) {
        const existing = await db
          .prepare('SELECT subject, sent_at FROM ops_briefing_dispatches WHERE dispatch_key = ?')
          .get(dispatchKey);
        if (!existing || existing.subject === HOURLY_SENDING) {
          // Another call is sending it, or was cut off while sending: nobody can say that it arrived.
          return res.status(409).json({ ok: false, status: 'sending', dispatchKey, emailSent: false });
        }
        return res.json({
          ok: true,
          status: 'already_sent',
          dispatchKey,
          subject: existing.subject,
          sentAt: existing.sent_at,
          emailSent: false,
        });
      }
    }
    // Only a clear no frees the hour; a lost answer may hide a sent e-mail.
    const releaseHour = () =>
      dryRun || force
        ? undefined
        : db
            .prepare('DELETE FROM ops_briefing_dispatches WHERE dispatch_key = ? AND subject = ?')
            .run(dispatchKey, HOURLY_SENDING);

    let payload;
    try {
      payload = await buildHourlyCeoReportPayload({ env, now, fetchImpl });
    } catch (err) {
      await releaseHour();
      throw err;
    }
    const delivery = await dispatchDualChannelReportEmail(payload, {
      env,
      fetchImpl,
      dryRun,
    });

    if (delivery.delivered) {
      const sentAt = now.toISOString();
      await db
        .prepare(
          `INSERT INTO ops_briefing_dispatches (dispatch_key, kst_date, slot, subject, sent_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(dispatch_key) DO UPDATE SET subject = excluded.subject, sent_at = excluded.sent_at`
        )
        .run(dispatchKey, kst.dateStr, slot, delivery.subject, sentAt);
    } else if (delivery.refused || delivery.reason === 'RESEND_API_KEY_NOT_CONFIGURED') {
      await releaseHour();
    }

    return res.json({
      ok: true,
      status: delivery.dryRun ? 'dry_run' : delivery.delivered ? 'sent' : 'skipped',
      dispatchKey,
      subject: delivery.subject,
      emailSent: Boolean(delivery.delivered),
      skipReason: delivery.reason || null,
    });
  });

  router.post('/ops/health-watchdog', requireOpsSchedulerAuth, async (req, res) => {
    await ensureTablesOnce();
    const now = nowProvider();
    const nowIso = now.toISOString();
    const dryRun = parseBooleanFlag(req.body?.dryRun ?? req.body?.dry_run ?? req.query?.dryRun);

    const siteOrigin = String(
      env.APP_PUBLIC_ORIGIN || env.CBT_API_BASE_URL || 'https://ainvtry.com'
    ).trim();
    const repo = String(env.GITHUB_REPOSITORY || 'RaymandooMoon/Ainventory').trim();
    const toEmail =
      env.CBT_FOUNDER_EMAIL || env.NEWSLETTER_NOTIFY_EMAIL || env.NOTIFY_TO_EMAIL || 'raymond@ainvtry.com';
    const fromEmail =
      env.OPS_BRIEFING_FROM_EMAIL || env.RESEND_FROM_EMAIL || 'iNVTRY Ops <newsletter@ainvtry.com>';
    const resendApiKey = String(env.RESEND_API_KEY || '').trim();

    const health = await probeHealthEndpoints({
      siteOrigin,
      endpoints: DEFAULT_HEALTH_ENDPOINTS.filter((e) => e.critical),
      retries: 2,
      retryDelayMs: watchdogRetryDelayMs,
      fetchImpl,
    });

    const prevState = await db
      .prepare('SELECT is_outage, started_at, last_error FROM ops_watchdog_state WHERE state_key = ?')
      .get(WATCHDOG_STATE_KEY);
    const wasOutage = Number(prevState?.is_outage || 0) === 1;

    const upsertState = async (isOutage, startedAt, lastError) => {
      if (dryRun) return;
      await db
        .prepare(
          `INSERT INTO ops_watchdog_state (state_key, is_outage, started_at, last_checked_at, last_error)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(state_key) DO UPDATE SET
             is_outage = excluded.is_outage,
             started_at = excluded.started_at,
             last_checked_at = excluded.last_checked_at,
             last_error = excluded.last_error`
        )
        .run(WATCHDOG_STATE_KEY, isOutage ? 1 : 0, startedAt, nowIso, lastError);
    };

    if (health.criticalHealthy && !wasOutage) {
      await upsertState(false, null, null);
      return res.json({ ok: true, status: 'healthy', emailSent: false, checks: health.checks });
    }

    if (!health.criticalHealthy && wasOutage) {
      const errSummary = health.criticalFailures
        .map((f) => `${f.label}: ${f.error || `HTTP ${f.status}`}`)
        .join('; ');
      await upsertState(true, prevState?.started_at || nowIso, errSummary);
      return res.json({
        ok: true,
        status: 'outage_ongoing',
        emailSent: false,
        checks: health.checks,
      });
    }

    if (!health.criticalHealthy && !wasOutage) {
      const errSummary = health.criticalFailures
        .map((f) => `${f.label}: ${f.error || `HTTP ${f.status}`}`)
        .join('; ');
      const rendered = renderCriticalAlertEmail({
        kind: 'outage',
        title: '라이브 서비스 응답 장애 감지',
        summary: '실시간 모니터링에서 핵심 엔드포인트 응답 실패(3회 재시도 포함)가 감지되었습니다.',
        details: health.criticalFailures.map((f) => ({
          label: f.label,
          value: `${f.error || `HTTP ${f.status}`} (${f.url})`,
        })),
        actionUrl: `https://github.com/${repo}/actions`,
        actionLabel: '운영 로그 및 배포 상태 확인',
        recommendedSteps: [
          'GCP Cloud Run (서울 asia-northeast3) 서비스 로그에서 5xx / DB 연결 오류를 확인하세요.',
          'Cloudflare Workers(ainvtry.com) 상태 및 최근 배포 버전을 점검하세요.',
          '서비스가 200 OK로 돌아오면 자동으로 복구 완료 알림 메일이 발송됩니다.',
        ],
        repo,
        now,
      });
      const delivery = await deliverResendEmail({
        ...rendered,
        toEmail,
        fromEmail,
        resendApiKey,
        dryRun,
        fetchImpl,
      });
      await upsertState(true, nowIso, errSummary);
      return res.json({
        ok: true,
        status: 'outage_alerted',
        emailSent: Boolean(delivery.sent),
        subject: delivery.subject,
        checks: health.checks,
      });
    }

    // Service recovered
    const rendered = renderCriticalAlertEmail({
      kind: 'recovery',
      title: '라이브 서비스가 정상 복구되었습니다',
      summary: '이전에 감지되었던 핵심 프로덕션 엔드포인트가 모두 200 OK 정상 응답으로 복구되었습니다.',
      details: health.checks.map((c) => ({
        label: c.label,
        value: `${c.status} OK (${c.latencyMs}ms)`,
      })),
      actionUrl: siteOrigin,
      actionLabel: '라이브 서비스 열기',
      repo,
      now,
    });
    const delivery = await deliverResendEmail({
      ...rendered,
      toEmail,
      fromEmail,
      resendApiKey,
      dryRun,
      fetchImpl,
    });
    await upsertState(false, null, null);
    return res.json({
      ok: true,
      status: 'recovered',
      emailSent: Boolean(delivery.sent),
      subject: delivery.subject,
      checks: health.checks,
    });
  });
}
