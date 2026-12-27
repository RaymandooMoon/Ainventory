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

  function buildPendingChallengePayload(email, delivery) {
    return {
      ok: true,
      status: 'pending_verification',
      email,
      expiresInSec: Math.floor(NEWSLETTER_OTP_TTL_MS / 1000),
      cooldownSec: Math.floor(NEWSLETTER_RESEND_COOLDOWN_MS / 1000),
      delivery,
    };
  }

  function respondEmailNotConfigured(res) {
    return res.status(503).json({
      ok: false,
      error:
        '이메일 인증 발송 서비스(RESEND_API_KEY)가 아직 설정되지 않았습니다. 관리자에게 문의해 주세요.',
      code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
    });
  }

  function checkEmailOtpRateLimit(res, email) {
    const emailRate = checkRateLimit(`newsletter:otp:${email}`, 5);
    if (!emailRate.allowed) {
      res.setHeader('Retry-After', String(emailRate.retryAfterSec));
      res.status(429).json({
        ok: false,
        error: `인증 메일 발송 한도를 초과했습니다. ${emailRate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
        retryAfterSec: emailRate.retryAfterSec,
      });
      return true;
    }
    return false;
  }

  function respondResendCooldown(res, sentAtRaw) {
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
  }

  function isInResendCooldown(sentAtRaw) {
    if (!sentAtRaw) return false;
    const sentMs = parseSqliteUtcMs(sentAtRaw);
    return sentMs > 0 && Date.now() - sentMs < NEWSLETTER_RESEND_COOLDOWN_MS;
  }

  function createChallengeSecrets(req, email) {
    const code = String(crypto.randomInt(100000, 1000000));
    const token = crypto.randomBytes(24).toString('hex');
    const codeHash = hashNewsletterSecret(email, code);
    const tokenHash = hashNewsletterSecret(email, token);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + NEWSLETTER_OTP_TTL_MS).toISOString();
    const verifyBase = resolveNewsletterVerifyBaseUrl(req);
    const verifyUrl = `${verifyBase}/?nl_verify=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
    return { code, token, codeHash, tokenHash, nowIso, expiresIso, verifyUrl };
  }

  async function deliverVerificationChallenge({
    res,
    email,
    lang,
    code,
    verifyUrl,
    releaseClaim,
    allowDevPreview,
    isPublicResend,
    neutralResend,
  }) {
    let emailResult;
    try {
      emailResult = await sendNewsletterVerificationEmail(
        { email, lang, code, verifyUrl, expiresInMinutes: 10 },
        process.env,
        newsletterFetchImpl
      );
    } catch (err) {
      await releaseClaim();
      if (isPublicResend) {
        console.error('[Newsletter] Resend mail failed:', err?.message || err);
        neutralResend();
        return { sent: false, handled: true };
      }
      throw err;
    }

    if (!emailResult.sent) {
      if (emailResult.configured) {
        await releaseClaim();
        if (isPublicResend) {
          console.error('[Newsletter] Resend mail was not accepted by the mail service');
          neutralResend();
          return { sent: false, handled: true };
        }
        res.status(502).json({
          ok: false,
          error: '인증 메일 발송에 실패했습니다. 잠시 후 다시 시도해 주세요.',
          code: 'EMAIL_SEND_FAILED',
        });
        return { sent: false, handled: true };
      }
      if (!allowDevPreview) {
        await releaseClaim();
        respondEmailNotConfigured(res);
        return { sent: false, handled: true };
      }
    }

    rateBuckets.delete(`newsletter:vfail:${email}`);
    return { sent: true, handled: false, emailSent: Boolean(emailResult.sent) };
  }

  async function issueNewsletterVerificationChallenge(req, res, { email, lang, source, isResend }) {
    const resendConfigured = Boolean(String(process.env.RESEND_API_KEY || '').trim());
    const devPreviewAllowed = isDevOtpPreviewAllowed();
    const neutralResendDelivery = () =>
      resendConfigured ? 'email' : devPreviewAllowed ? 'dev_preview' : 'email';
    const neutralResend = () =>
      res.status(202).json(buildPendingChallengePayload(email, neutralResendDelivery()));

    const refuseSending = () => {
      if (checkEmailOtpRateLimit(res, email)) return true;
      if (!resendConfigured && !devPreviewAllowed) {
        respondEmailNotConfigured(res);
        return true;
      }
      return false;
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

    const sendCooldownResponse = (sentAtRaw) =>
      isResend ? neutralResend() : respondResendCooldown(res, sentAtRaw);

    if (existing && isInResendCooldown(existing.verification_sent_at)) {
      return sendCooldownResponse(existing.verification_sent_at);
    }

    if (!isResend && refuseSending()) return res;

    const { code, token, codeHash, tokenHash, nowIso, expiresIso, verifyUrl } =
      createChallengeSecrets(req, email);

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

    const outcome = await deliverVerificationChallenge({
      res,
      email,
      lang,
      code,
      verifyUrl,
      releaseClaim,
      allowDevPreview: devPreviewAllowed,
      isPublicResend: isResend,
      neutralResend,
    });
    if (outcome.handled) return res;

    const responsePayload = buildPendingChallengePayload(email, outcome.emailSent ? 'email' : 'dev_preview');
    if (devPreviewAllowed && !outcome.emailSent) {
      responsePayload.devPreviewCode = code;
      responsePayload.devVerifyToken = token;
    }
    return res.status(202).json(responsePayload);
  }

  // Sends the same confirmation mail as public resend without changing subscriber status or exposing preview tokens.
  async function sendAdminNewsletterConfirmation(req, res, { subscriberId, requestedByPerson }) {
    const existing = await db
      .prepare(
        `SELECT id, email, lang, status, unsubscribed_at, reconfirm_requested_at,
                verification_code_hash, verification_token_hash,
                verification_expires_at, verification_sent_at, verification_fail_count
         FROM newsletter_subscribers WHERE id = ?`
      )
      .get(subscriberId);
    if (!existing) {
      return res.status(404).json({ ok: false, error: '구독자를 찾을 수 없습니다.', code: 'NOT_FOUND' });
    }
    if (existing.status === 'subscribed') {
      return res.status(409).json({
        ok: false,
        error: '이미 구독 중인 주소에는 확인 메일을 보낼 수 없어요.',
        code: 'ALREADY_SUBSCRIBED',
      });
    }
    if (existing.status !== 'pending' && existing.status !== 'unsubscribed') {
      return res.status(409).json({
        ok: false,
        error: '확인 메일을 보낼 수 없는 상태입니다.',
        code: 'INVALID_STATUS',
      });
    }
    const isUnsubscribed = existing.status === 'unsubscribed';
    if (isUnsubscribed && requestedByPerson !== true) {
      return res.status(400).json({
        ok: false,
        error: '이 분이 다시 받고 싶다고 직접 말했는지 확인해 주세요.',
        code: 'REQUEST_NOT_CONFIRMED',
      });
    }

    const email = normalizeNewsletterEmail(existing.email);
    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    const resendConfigured = Boolean(String(process.env.RESEND_API_KEY || '').trim());
    if (!resendConfigured) {
      return respondEmailNotConfigured(res);
    }

    if (isInResendCooldown(existing.verification_sent_at)) {
      return respondResendCooldown(res, existing.verification_sent_at);
    }
    if (checkEmailOtpRateLimit(res, email)) return res;

    const lang = existing.lang === 'en' ? 'en' : 'ko';
    const prevSentAt = existing.verification_sent_at ?? null;
    const prevUnsubAt = existing.unsubscribed_at ?? null;
    const prevReconfirmAt = existing.reconfirm_requested_at ?? null;
    const sentCond =
      prevSentAt === null ? 'verification_sent_at IS NULL' : 'verification_sent_at = ?';
    const unsubCond = isUnsubscribed
      ? prevUnsubAt === null
        ? 'AND unsubscribed_at IS NULL'
        : 'AND unsubscribed_at = ?'
      : '';
    const reconfirmCond = isUnsubscribed
      ? prevReconfirmAt === null
        ? 'AND reconfirm_requested_at IS NULL'
        : 'AND reconfirm_requested_at = ?'
      : '';
    const { code, tokenHash, codeHash, nowIso, expiresIso, verifyUrl } =
      createChallengeSecrets(req, email);

    if (isUnsubscribed) {
      const unsubMs = parseSqliteUtcMs(prevUnsubAt);
      if (unsubMs > 0 && Date.parse(nowIso) <= unsubMs) {
        return res.status(409).json({
          ok: false,
          error: '수신 거부한 시점보다 이후의 요청일 때만 확인 메일을 보낼 수 있어요.',
          code: 'RECONFIRM_NOT_NEWER_THAN_UNSUBSCRIBE',
        });
      }
    }

    const reconfirmSetSql = isUnsubscribed ? 'reconfirm_requested_at = ?,' : '';
    const claimResult = await db
      .prepare(
        `UPDATE newsletter_subscribers
         SET ${reconfirmSetSql}
             verification_code_hash = ?,
             verification_token_hash = ?,
             verification_expires_at = ?,
             verification_sent_at = ?,
             verification_fail_count = 0,
             updated_at = datetime('now')
         WHERE id = ? AND status = ? AND ${sentCond} ${unsubCond} ${reconfirmCond}`
      )
      .run(
        ...(isUnsubscribed ? [nowIso] : []),
        codeHash,
        tokenHash,
        expiresIso,
        nowIso,
        existing.id,
        existing.status,
        ...(prevSentAt === null ? [] : [prevSentAt]),
        ...(isUnsubscribed && prevUnsubAt !== null ? [prevUnsubAt] : []),
        ...(isUnsubscribed && prevReconfirmAt !== null ? [prevReconfirmAt] : [])
      );
    if (Number(claimResult?.changes || 0) === 0) {
      const current = await db
        .prepare('SELECT status, verification_sent_at FROM newsletter_subscribers WHERE id = ?')
        .get(existing.id);
      if (current?.status === 'subscribed') {
        return res.status(409).json({
          ok: false,
          error: '이미 구독 중인 주소에는 확인 메일을 보낼 수 없어요.',
          code: 'ALREADY_SUBSCRIBED',
        });
      }
      if (!current || current.status !== existing.status) {
        return res.status(409).json({
          ok: false,
          error: '구독 상태가 바뀌었어요. 목록을 새로고침해 주세요.',
          code: 'STATUS_CHANGED',
        });
      }
      return respondResendCooldown(res, current.verification_sent_at);
    }

    const releaseClaim = async () => {
      try {
        const restoreReconfirmSet = isUnsubscribed ? 'reconfirm_requested_at = ?,' : '';
        const restoreReconfirmWhere = isUnsubscribed ? 'AND reconfirm_requested_at = ?' : '';
        await db
          .prepare(
            `UPDATE newsletter_subscribers
             SET ${restoreReconfirmSet}
                 verification_code_hash = ?,
                 verification_token_hash = ?,
                 verification_expires_at = ?,
                 verification_sent_at = ?,
                 verification_fail_count = ?,
                 updated_at = datetime('now')
             WHERE id = ? AND status = ? AND verification_token_hash = ? AND verification_sent_at = ? ${restoreReconfirmWhere}`
          )
          .run(
            ...(isUnsubscribed ? [prevReconfirmAt] : []),
            existing.verification_code_hash ?? null,
            existing.verification_token_hash ?? null,
            existing.verification_expires_at ?? null,
            prevSentAt,
            Number(existing.verification_fail_count || 0),
            existing.id,
            existing.status,
            tokenHash,
            nowIso,
            ...(isUnsubscribed ? [nowIso] : [])
          );
      } catch {
        // Best-effort release preserves the delivery error response.
      }
    };

    const outcome = await deliverVerificationChallenge({
      res,
      email,
      lang,
      code,
      verifyUrl,
      releaseClaim,
      allowDevPreview: false,
      isPublicResend: false,
      neutralResend: () => {},
    });
    if (outcome.handled) return res;

    return res.status(202).json({
      ok: true,
      status: existing.status,
      email,
      expiresInSec: Math.floor(NEWSLETTER_OTP_TTL_MS / 1000),
      cooldownSec: Math.floor(NEWSLETTER_RESEND_COOLDOWN_MS / 1000),
      delivery: 'email',
      ...(isUnsubscribed ? { reconfirm_requested_at: nowIso } : {}),
    });
  }

  return {
    normalizeNewsletterEmail,
    NEWSLETTER_ALLOWED_SOURCES,
    issueNewsletterVerificationChallenge,
    sendAdminNewsletterConfirmation,
    NEWSLETTER_MAX_VERIFY_FAILS,
    parseSqliteUtcMs,
    hashNewsletterSecret,
    newsletterFetchImpl,
  };
}
