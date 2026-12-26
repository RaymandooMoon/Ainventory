/**
 * server/routes/newsletterSupport.js
 * ---------------------------------------------------------------------------
 * Newsletter double opt-in helpers (email normalization, OTP challenge issuance).
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: BLOCKED from autonomous edits (scripts/cbt-approved-dev-runner.mjs).
 */

import crypto from 'node:crypto';
import db from '../db.js';
import { sendNewsletterVerificationEmail } from '../newsletterNotifications.js';

/**
 * @param {Record<string, any>} deps
 * @returns {Record<string, any>}
 */
export function createNewsletterSupport(deps) {
  const {
    options,
    checkRateLimit,
    isDevOtpPreviewAllowed,
    rateBuckets,
  } = deps;

  // =========================================================================
  // Official Site Newsletter Subscription (Public Subscribe & Unsubscribe)
  // =========================================================================
  const NEWSLETTER_EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[a-z]{2,63}$/i;
  const NEWSLETTER_ALLOWED_SOURCES = new Set([
    'site_footer',
    'site_about',
    'site_hero',
    'site_modal',
  ]);

  function normalizeNewsletterEmail(raw) {
    if (typeof raw !== 'string') return null;
    if (/[\r\n\u0000-\u001f]/.test(raw)) return null;
    const normalized = raw.trim().toLowerCase();
    if (!normalized || normalized.length > 254) return null;
    if (normalized.includes('..')) return null;
    if (!NEWSLETTER_EMAIL_RE.test(normalized)) return null;
    const [localPart, domainPart] = normalized.split('@');
    if (!localPart || !domainPart || localPart.length > 64 || domainPart.length > 190) {
      return null;
    }
    return normalized;
  }

  const newsletterFetchImpl = options.newsletterFetchImpl || fetch;
  const NEWSLETTER_OTP_TTL_MS = 10 * 60 * 1000;
  const NEWSLETTER_RESEND_COOLDOWN_MS = 60 * 1000;
  const NEWSLETTER_MAX_VERIFY_FAILS = 5;

  function hashNewsletterSecret(email, rawSecret) {
    return crypto
      .createHash('sha256')
      .update(`ainvtry-nl-v1:${email}:${String(rawSecret || '').trim()}`)
      .digest('hex');
  }

  function resolveNewsletterVerifyBaseUrl(req) {
    const configured = String(process.env.SITE_PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
    if (configured && /^https:\/\//i.test(configured)) {
      return configured;
    }
    const originHeader = String(req.headers.origin || '').trim();
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(originHeader)) {
      return originHeader;
    }
    return 'https://ainvtry.com';
  }

  function parseSqliteUtcMs(raw) {
    if (!raw) return 0;
    const str = String(raw).trim();
    const iso = str.includes('T') ? str : `${str.replace(' ', 'T')}Z`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  }

  async function issueNewsletterVerificationChallenge(req, res, { email, lang, source, isResend }) {
    const existing = await db
      .prepare(
        `SELECT id, status, lang, source, verification_sent_at
         FROM newsletter_subscribers WHERE email = ?`
      )
      .get(email);

    const buildPendingResponse = (delivery) => ({
      ok: true,
      status: 'pending_verification',
      email,
      expiresInSec: Math.floor(NEWSLETTER_OTP_TTL_MS / 1000),
      cooldownSec: Math.floor(NEWSLETTER_RESEND_COOLDOWN_MS / 1000),
      delivery,
      resent: Boolean(isResend),
    });

    const neutralResendDelivery = () =>
      String(process.env.RESEND_API_KEY || '').trim()
        ? 'email'
        : isDevOtpPreviewAllowed()
          ? 'dev_preview'
          : 'email';

    // Only owner-initiated pending signups may resend; return the same neutral answer for all other states.
    if (isResend && (!existing || existing.status !== 'pending')) {
      return res.status(202).json(buildPendingResponse(neutralResendDelivery()));
    }

    if (existing && existing.status === 'subscribed') {
      await db
        .prepare(
          "UPDATE newsletter_subscribers SET lang = ?, source = ?, updated_at = datetime('now') WHERE id = ?"
        )
        .run(lang, source, existing.id);
      return res.status(200).json({
        ok: true,
        status: 'already_subscribed',
        email,
      });
    }

    if (existing && existing.verification_sent_at) {
      const sentMs = parseSqliteUtcMs(existing.verification_sent_at);
      const elapsedMs = Date.now() - sentMs;
      if (sentMs > 0 && elapsedMs < NEWSLETTER_RESEND_COOLDOWN_MS) {
        const retryAfterSec = Math.max(
          1,
          Math.ceil((NEWSLETTER_RESEND_COOLDOWN_MS - elapsedMs) / 1000)
        );
        res.setHeader('Retry-After', String(retryAfterSec));
        return res.status(429).json({
          ok: false,
          error: `인증코드를 방금 발송했습니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
          code: 'RESEND_COOLDOWN',
          retryAfterSec,
        });
      }
    }

    const emailRate = checkRateLimit(`newsletter:otp:${email}`, 5);
    if (!emailRate.allowed) {
      res.setHeader('Retry-After', String(emailRate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: `인증 메일 발송 한도를 초과했습니다. ${emailRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: emailRate.retryAfterSec,
      });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const token = crypto.randomBytes(24).toString('hex');
    const codeHash = hashNewsletterSecret(email, code);
    const tokenHash = hashNewsletterSecret(email, token);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + NEWSLETTER_OTP_TTL_MS).toISOString();
    const verifyBase = resolveNewsletterVerifyBaseUrl(req);
    const verifyUrl = `${verifyBase}/?nl_verify=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;

    const emailResult = await sendNewsletterVerificationEmail(
      { email, lang, code, verifyUrl, expiresInMinutes: 10 },
      process.env,
      newsletterFetchImpl
    );

    const devPreviewAllowed = isDevOtpPreviewAllowed();
    if (!emailResult.sent) {
      if (emailResult.configured) {
        return res.status(502).json({
          ok: false,
          error: '인증 메일 발송에 실패했습니다. 잠시 후 다시 시도해 주세요.',
          code: 'EMAIL_SEND_FAILED',
        });
      }
      if (!devPreviewAllowed) {
        return res.status(503).json({
          ok: false,
          error:
            '이메일 인증 발송 서비스(RESEND_API_KEY)가 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.',
          code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
        });
      }
    }

    if (existing) {
      const updateResult = await db
        .prepare(
          isResend
            ? `UPDATE newsletter_subscribers
               SET lang = ?,
                   source = ?,
                   verification_code_hash = ?,
                   verification_token_hash = ?,
                   verification_expires_at = ?,
                   verification_sent_at = ?,
                   verification_fail_count = 0,
                   updated_at = datetime('now')
               WHERE id = ? AND status = 'pending'`
            : `UPDATE newsletter_subscribers
               SET status = 'pending',
                   lang = ?,
                   source = ?,
                   consent_at = datetime('now'),
                   verification_code_hash = ?,
                   verification_token_hash = ?,
                   verification_expires_at = ?,
                   verification_sent_at = ?,
                   verification_fail_count = 0,
                   updated_at = datetime('now')
               WHERE id = ?`
        )
        .run(lang, source, codeHash, tokenHash, expiresIso, nowIso, existing.id);
      // Avoid clearing verification failure state or returning preview tokens if status changed concurrently.
      if (isResend && Number(updateResult?.changes || 0) === 0) {
        return res.status(202).json(buildPendingResponse(neutralResendDelivery()));
      }
    } else {
      await db
        .prepare(
          `INSERT INTO newsletter_subscribers (
             email, lang, source, status,
             verification_code_hash, verification_token_hash,
             verification_expires_at, verification_sent_at, verification_fail_count
           ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, 0)`
        )
        .run(email, lang, source, codeHash, tokenHash, expiresIso, nowIso);
    }

    rateBuckets.delete(`newsletter:vfail:${email}`);

    const responsePayload = buildPendingResponse(emailResult.sent ? 'email' : 'dev_preview');
    if (devPreviewAllowed && !emailResult.sent) {
      responsePayload.devPreviewCode = code;
      responsePayload.devVerifyToken = token;
    }
    return res.status(202).json(responsePayload);
  }

  return {
    normalizeNewsletterEmail,
    NEWSLETTER_ALLOWED_SOURCES,
    issueNewsletterVerificationChallenge,
    NEWSLETTER_MAX_VERIFY_FAILS,
    parseSqliteUtcMs,
    hashNewsletterSecret,
    newsletterFetchImpl,
  };
}
