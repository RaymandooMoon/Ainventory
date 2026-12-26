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
    const buildPendingResponse = (delivery) => ({
      ok: true,
      status: 'pending_verification',
      email,
      expiresInSec: Math.floor(NEWSLETTER_OTP_TTL_MS / 1000),
      cooldownSec: Math.floor(NEWSLETTER_RESEND_COOLDOWN_MS / 1000),
      delivery,
      resent: Boolean(isResend),
    });

    const resendConfigured = Boolean(String(process.env.RESEND_API_KEY || '').trim());
    const devPreviewAllowed = isDevOtpPreviewAllowed();
    const neutralResendDelivery = () =>
      resendConfigured ? 'email' : devPreviewAllowed ? 'dev_preview' : 'email';
    const neutralResend = () => res.status(202).json(buildPendingResponse(neutralResendDelivery()));

    const refuseSending = () => {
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

      if (!resendConfigured && !devPreviewAllowed) {
        return res.status(503).json({
          ok: false,
          error:
            '이메일 인증 발송 서비스(RESEND_API_KEY)가 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.',
          code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
        });
      }
      return null;
    };
    // A resend answers the same for every address, so the limits come before the address is looked up.
    if (isResend && refuseSending()) return res;

    const existing = await db
      .prepare(
        `SELECT id, status, lang, source, consent_at,
                verification_code_hash, verification_token_hash,
                verification_expires_at, verification_sent_at, verification_fail_count
         FROM newsletter_subscribers WHERE email = ?`
      )
      .get(email);

    // Only a sign-up that waits for its code and gave consent may resend; all other states get the same answer.
    if (isResend && (existing?.status !== 'pending' || !String(existing.consent_at || '').trim())) {
      return neutralResend();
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

    const sendCooldownResponse = (sentAtRaw) => {
      if (isResend) return neutralResend();
      const sentMs = parseSqliteUtcMs(sentAtRaw);
      const elapsedMs = Date.now() - sentMs;
      const retryAfterSec =
        sentMs > 0 && elapsedMs < NEWSLETTER_RESEND_COOLDOWN_MS
          ? Math.max(1, Math.ceil((NEWSLETTER_RESEND_COOLDOWN_MS - elapsedMs) / 1000))
          : Math.floor(NEWSLETTER_RESEND_COOLDOWN_MS / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: `인증코드를 방금 발송했습니다. ${retryAfterSec}초 후에 다시 요청해 주세요.`,
        code: 'RESEND_COOLDOWN',
        retryAfterSec,
      });
    };

    if (existing && existing.verification_sent_at) {
      const sentMs = parseSqliteUtcMs(existing.verification_sent_at);
      const elapsedMs = Date.now() - sentMs;
      if (sentMs > 0 && elapsedMs < NEWSLETTER_RESEND_COOLDOWN_MS) {
        return sendCooldownResponse(existing.verification_sent_at);
      }
    }

    if (!isResend && refuseSending()) return res;

    const code = String(crypto.randomInt(100000, 1000000));
    const token = crypto.randomBytes(24).toString('hex');
    const codeHash = hashNewsletterSecret(email, code);
    const tokenHash = hashNewsletterSecret(email, token);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + NEWSLETTER_OTP_TTL_MS).toISOString();
    const verifyBase = resolveNewsletterVerifyBaseUrl(req);
    const verifyUrl = `${verifyBase}/?nl_verify=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;

    // Claim verification_sent_at and challenge hashes before sending so parallel requests cannot issue two codes.
    let insertedNew = false;
    const prevSentAt = existing ? (existing.verification_sent_at ?? null) : null;
    if (existing) {
      const sentCond =
        prevSentAt === null ? 'verification_sent_at IS NULL' : 'verification_sent_at = ?';
      const sql = isResend
        ? `UPDATE newsletter_subscribers
           SET lang = ?,
               source = ?,
               verification_code_hash = ?,
               verification_token_hash = ?,
               verification_expires_at = ?,
               verification_sent_at = ?,
               verification_fail_count = 0,
               updated_at = datetime('now')
           WHERE id = ? AND status = 'pending' AND ${sentCond}`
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
           WHERE id = ? AND status = ? AND ${sentCond}`;
      const args = [
        lang,
        source,
        codeHash,
        tokenHash,
        expiresIso,
        nowIso,
        existing.id,
        ...(isResend ? [] : [existing.status]),
        ...(prevSentAt === null ? [] : [prevSentAt]),
      ];
      const claimResult = await db.prepare(sql).run(...args);
      if (Number(claimResult?.changes || 0) === 0) {
        const current = await db
          .prepare('SELECT status, verification_sent_at FROM newsletter_subscribers WHERE email = ?')
          .get(email);
        if (!isResend && current?.status === 'subscribed') {
          return res.status(200).json({ ok: true, status: 'already_subscribed', email });
        }
        return sendCooldownResponse(current?.verification_sent_at);
      }
    } else {
      const claimResult = await db
        .prepare(
          `INSERT OR IGNORE INTO newsletter_subscribers (
             email, lang, source, status,
             verification_code_hash, verification_token_hash,
             verification_expires_at, verification_sent_at, verification_fail_count
           ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, 0)`
        )
        .run(email, lang, source, codeHash, tokenHash, expiresIso, nowIso);
      if (Number(claimResult?.changes || 0) === 0) {
        const current = await db
          .prepare('SELECT status, verification_sent_at FROM newsletter_subscribers WHERE email = ?')
          .get(email);
        if (!isResend && current?.status === 'subscribed') {
          return res.status(200).json({ ok: true, status: 'already_subscribed', email });
        }
        return sendCooldownResponse(current?.verification_sent_at);
      }
      insertedNew = true;
    }

    const releaseClaim = async () => {
      try {
        if (insertedNew) {
          await db
            .prepare(
              `DELETE FROM newsletter_subscribers
               WHERE email = ? AND status = 'pending' AND verification_token_hash = ? AND verification_sent_at = ?`
            )
            .run(email, tokenHash, nowIso);
        } else {
          await db
            .prepare(
              `UPDATE newsletter_subscribers
               SET status = ?,
                   lang = ?,
                   source = ?,
                   consent_at = COALESCE(?, consent_at),
                   verification_code_hash = ?,
                   verification_token_hash = ?,
                   verification_expires_at = ?,
                   verification_sent_at = ?,
                   verification_fail_count = ?,
                   updated_at = datetime('now')
               WHERE id = ? AND status = 'pending' AND verification_token_hash = ? AND verification_sent_at = ?`
            )
            .run(
              existing.status,
              existing.lang,
              existing.source,
              existing.consent_at ?? null,
              existing.verification_code_hash ?? null,
              existing.verification_token_hash ?? null,
              existing.verification_expires_at ?? null,
              prevSentAt,
              Number(existing.verification_fail_count || 0),
              existing.id,
              tokenHash,
              nowIso
            );
        }
      } catch {
        // Best-effort release preserves the delivery error response.
      }
    };

    let emailResult;
    try {
      emailResult = await sendNewsletterVerificationEmail(
        { email, lang, code, verifyUrl, expiresInMinutes: 10 },
        process.env,
        newsletterFetchImpl
      );
    } catch (err) {
      await releaseClaim();
      if (isResend) {
        console.error('[Newsletter] Resend mail failed:', err?.message || err);
        return neutralResend();
      }
      throw err;
    }

    if (!emailResult.sent) {
      if (emailResult.configured) {
        await releaseClaim();
        if (isResend) {
          console.error('[Newsletter] Resend mail was not accepted by the mail service');
          return neutralResend();
        }
        return res.status(502).json({
          ok: false,
          error: '인증 메일 발송에 실패했습니다. 잠시 후 다시 시도해 주세요.',
          code: 'EMAIL_SEND_FAILED',
        });
      }
      if (!devPreviewAllowed) {
        await releaseClaim();
        return res.status(503).json({
          ok: false,
          error:
            '이메일 인증 발송 서비스(RESEND_API_KEY)가 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.',
          code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
        });
      }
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
