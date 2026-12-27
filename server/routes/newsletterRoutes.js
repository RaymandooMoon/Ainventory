/**
 * server/routes/newsletterRoutes.js
 * ---------------------------------------------------------------------------
 * Public newsletter subscribe / resend / verify / sync / unsubscribe endpoints.
 *
 * Extracted verbatim from `server/api.js#createApiRouter` (refactor/api-domain-routers)
 * with zero API behavior change: identical paths, middleware order, and response
 * schemas. The register call stays at the exact original position inside
 * createApiRouter, so global guards mounted earlier there (e.g. `router.use(requireAuth)`)
 * still run first. Closure/module helpers are injected through `deps`.
 * CBT autonomous runner policy: BLOCKED from autonomous edits (scripts/cbt-approved-dev-runner.mjs).
 */

import crypto from 'node:crypto';
import db, { DB_DIALECT } from '../db.js';
import { mailLogoHtml } from '../mailBrand.js';
import { escapeHtml, sendEmail } from '../mailer.js';
import {
  buildNewsletterUnsubscribeLinks,
  dispatchNewsletterNotifications,
  resolveNewsletterUnsubSecret,
  resolveSafeWebhookUrl,
  signNewsletterUnsubscribe,
} from '../newsletterNotifications.js';
import { sessionTokenLookupKeys } from '../sessionTokenStore.js';
import { createNewsletterSupport } from './newsletterSupport.js';

export { signNewsletterUnsubscribe };

const NEWSLETTER_UNSUB_MAX_EMAILS_PER_WINDOW = 3;

function resolveNewsletterUnsubBaseUrl(req) {
  const configured = String(process.env.SITE_PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  if (configured && /^https:\/\//i.test(configured)) {
    return configured;
  }
  const originHeader = String(req?.headers?.origin || '').trim();
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(originHeader)) {
    return originHeader;
  }
  return 'https://ainvtry.com';
}

function getNewsletterAuthToken(req) {
  const authHeader = String(req?.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim() || null;
  }
  const cookieHeader = String(req?.headers?.cookie || '');
  const match = cookieHeader.match(/(?:^|;\s*)ainventory_token=([^;]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]) || null;
  } catch {
    return null;
  }
}

/**
 * @param {import('express').Router} router
 * @param {Record<string, any>} deps
 */
export function registerNewsletterRoutes(router, deps) {
  const {
    checkRateLimit,
    MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW,
    peekRateLimitBlocked,
    timingSafeStringEquals,
    rateBuckets,
  } = deps;
  const {
    normalizeNewsletterEmail,
    NEWSLETTER_ALLOWED_SOURCES,
    issueNewsletterVerificationChallenge,
    NEWSLETTER_MAX_VERIFY_FAILS,
    parseSqliteUtcMs,
    hashNewsletterSecret,
    newsletterFetchImpl,
  } = deps.newsletterSupport || createNewsletterSupport(deps);


  router.get('/newsletter/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      service: 'ainventory-express-newsletter',
      storage: DB_DIALECT === 'postgres' ? 'postgres' : 'sqlite',
      verificationRequired: true,
      emailConfigured: Boolean(String(process.env.RESEND_API_KEY || '').trim()),
      webhookConfigured: Boolean(resolveSafeWebhookUrl(process.env.NEWSLETTER_WEBHOOK_URL)),
    });
  });

  router.post('/newsletter/subscribe', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const rate = checkRateLimit(`newsletter:sub:${clientIp}`, MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    // Honeypot check: silently acknowledge bot submissions without writing to DB
    if (typeof body.website === 'string' && body.website.trim().length > 0) {
      return res.status(200).json({ ok: true, status: 'subscribed' });
    }

    const email = normalizeNewsletterEmail(body.email);
    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    if (body.consent !== true) {
      return res.status(400).json({
        ok: false,
        error: '뉴스레터 수신 및 개인정보 수집 동의가 필요합니다.',
        code: 'CONSENT_REQUIRED',
      });
    }

    const lang = body.lang === 'en' ? 'en' : 'ko';
    const rawSource = typeof body.source === 'string' ? body.source.trim() : 'site_modal';
    const source = NEWSLETTER_ALLOWED_SOURCES.has(rawSource) ? rawSource : 'site_modal';

    try {
      return await issueNewsletterVerificationChallenge(req, res, {
        email,
        lang,
        source,
        isResend: false,
      });
    } catch (err) {
      console.error('[Newsletter] Subscribe challenge failed:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: '인증코드 발송 중 오류가 발생했습니다.',
        code: 'NEWSLETTER_SUBSCRIBE_FAILED',
      });
    }
  });

  router.post('/newsletter/resend', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const rate = checkRateLimit(`newsletter:sub:${clientIp}`, MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = normalizeNewsletterEmail(body.email);
    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    const existing = await db
      .prepare('SELECT lang, source FROM newsletter_subscribers WHERE email = ?')
      .get(email);
    const lang = body.lang === 'en' ? 'en' : existing?.lang === 'en' ? 'en' : 'ko';
    const rawSource =
      typeof body.source === 'string' ? body.source.trim() : existing?.source || 'site_modal';
    const source = NEWSLETTER_ALLOWED_SOURCES.has(rawSource) ? rawSource : 'site_modal';

    try {
      return await issueNewsletterVerificationChallenge(req, res, {
        email,
        lang,
        source,
        isResend: true,
      });
    } catch (err) {
      console.error('[Newsletter] Resend challenge failed:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: '인증코드 재발송 중 오류가 발생했습니다.',
        code: 'NEWSLETTER_RESEND_FAILED',
      });
    }
  });

  router.post('/newsletter/verify', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const ipRate = checkRateLimit(`newsletter:verifyip:${clientIp}`, MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW * 2);
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: '인증 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
        retryAfterSec: ipRate.retryAfterSec,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = normalizeNewsletterEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '').trim() : '';
    const token = typeof body.token === 'string' ? body.token.trim() : '';

    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    if (!/^\d{6}$/.test(code) && !/^[a-f0-9]{32,128}$/i.test(token)) {
      return res.status(400).json({
        ok: false,
        error: '6자리 숫자 인증코드 또는 유효한 인증 링크가 필요합니다.',
        code: 'INVALID_CODE',
      });
    }

    const failBlock = peekRateLimitBlocked(`newsletter:vfail:${email}`, NEWSLETTER_MAX_VERIFY_FAILS);
    if (failBlock.blocked) {
      res.setHeader('Retry-After', String(failBlock.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: `인증 시도 횟수(${NEWSLETTER_MAX_VERIFY_FAILS}회)를 초과했습니다. ${failBlock.retryAfterSec}초 후 인증코드를 다시 발송해 주세요.`,
        code: 'OTP_ATTEMPTS_EXCEEDED',
        retryAfterSec: failBlock.retryAfterSec,
      });
    }

    const notifyHandledAtEdge = String(req.headers['x-newsletter-notify-handled'] || '') === '1';

    try {
      const row = await db
        .prepare(
          `SELECT id, email, lang, source, status, unsubscribed_at,
                  verification_code_hash, verification_token_hash,
                  verification_expires_at, verification_fail_count
           FROM newsletter_subscribers WHERE email = ?`
        )
        .get(email);

      if (!row) {
        return res.status(400).json({
          ok: false,
          error: '진행 중인 이메일 인증 내역이 없습니다. 인증코드를 먼저 요청해 주세요.',
          code: 'NO_PENDING_VERIFICATION',
        });
      }

      if (row.status === 'subscribed') {
        return res.status(200).json({
          ok: true,
          status: 'already_subscribed',
          verified: true,
          email,
        });
      }

      // Accept both pending sign-ups and unsubscribed rows that received a fresh confirmation mail.
      const allowedStatus =
        row.status === 'pending' || row.status === 'unsubscribed' ? row.status : null;
      if (!allowedStatus || (!row.verification_code_hash && !row.verification_token_hash)) {
        return res.status(400).json({
          ok: false,
          error: '진행 중인 이메일 인증 내역이 없습니다. 인증코드를 먼저 요청해 주세요.',
          code: 'NO_PENDING_VERIFICATION',
        });
      }

      // Every change below applies only while this exact code and status are still the ones waiting.
      const challenge = [row.verification_code_hash || '', row.verification_token_hash || ''];
      const expiresMs = parseSqliteUtcMs(row.verification_expires_at);
      if (!expiresMs || Date.now() > expiresMs) {
        await db
          .prepare(
            `UPDATE newsletter_subscribers
             SET verification_code_hash = NULL, verification_token_hash = NULL, updated_at = datetime('now')
             WHERE id = ? AND status = ?
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
          )
          .run(row.id, allowedStatus, ...challenge);
        return res.status(400).json({
          ok: false,
          error: '인증 유효시간(10분)이 만료되었습니다. 인증코드를 다시 요청해 주세요.',
          code: 'OTP_EXPIRED',
        });
      }

      const currentFails = Number(row.verification_fail_count || 0);
      if (currentFails >= NEWSLETTER_MAX_VERIFY_FAILS) {
        await db
          .prepare(
            `UPDATE newsletter_subscribers
             SET verification_code_hash = NULL, verification_token_hash = NULL, updated_at = datetime('now')
             WHERE id = ? AND status = ?
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
          )
          .run(row.id, allowedStatus, ...challenge);
        return res.status(429).json({
          ok: false,
          error: `인증 시도 횟수(${NEWSLETTER_MAX_VERIFY_FAILS}회)를 초과했습니다. 인증코드를 다시 발송해 주세요.`,
          code: 'OTP_ATTEMPTS_EXCEEDED',
        });
      }

      const codeMatched =
        Boolean(code) &&
        Boolean(row.verification_code_hash) &&
        timingSafeStringEquals(row.verification_code_hash, hashNewsletterSecret(email, code));
      const tokenMatched =
        Boolean(token) &&
        Boolean(row.verification_token_hash) &&
        timingSafeStringEquals(row.verification_token_hash, hashNewsletterSecret(email, token));

      if (!codeMatched && !tokenMatched) {
        const nextFails = currentFails + 1;
        const failRes = checkRateLimit(`newsletter:vfail:${email}`, NEWSLETTER_MAX_VERIFY_FAILS);
        if (nextFails >= NEWSLETTER_MAX_VERIFY_FAILS) {
          await db
            .prepare(
              `UPDATE newsletter_subscribers
               SET verification_fail_count = ?, verification_code_hash = NULL, verification_token_hash = NULL, updated_at = datetime('now')
               WHERE id = ? AND status = ?
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
            )
            .run(nextFails, row.id, allowedStatus, ...challenge);
          return res.status(429).json({
            ok: false,
            error: `인증 시도 횟수(${NEWSLETTER_MAX_VERIFY_FAILS}회)를 초과했습니다. 인증코드를 다시 발송해 주세요.`,
            code: 'OTP_ATTEMPTS_EXCEEDED',
            remainingAttempts: 0,
          });
        }
        await db
          .prepare(
            `UPDATE newsletter_subscribers SET verification_fail_count = ?, updated_at = datetime('now') WHERE id = ? AND status = ?
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
          )
          .run(nextFails, row.id, allowedStatus, ...challenge);
        const remainingAttempts = Math.max(0, NEWSLETTER_MAX_VERIFY_FAILS - nextFails);
        return res.status(400).json({
          ok: false,
          error: `인증코드가 일치하지 않습니다. (남은 시도 ${remainingAttempts}회)`,
          code: 'INVALID_CODE',
          remainingAttempts: Math.min(remainingAttempts, failRes.remaining),
        });
      }

      const wasResubscribed = Boolean(row.unsubscribed_at);
      const confirmed = await db
        .prepare(
          `UPDATE newsletter_subscribers
           SET status = 'subscribed',
               verified_at = datetime('now'),
               consent_at = datetime('now'),
               unsubscribed_at = NULL,
               verification_code_hash = NULL,
               verification_token_hash = NULL,
               verification_expires_at = NULL,
               verification_fail_count = 0,
               updated_at = datetime('now')
           WHERE id = ? AND status = ?
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
        )
        .run(row.id, allowedStatus, ...challenge);
      if (Number(confirmed?.changes || 0) === 0) {
        // Another request confirmed, unsubscribed or asked for a new code in the meantime.
        const latest = await db
          .prepare('SELECT status FROM newsletter_subscribers WHERE id = ?')
          .get(row.id);
        if (latest?.status === 'subscribed') {
          return res.status(200).json({ ok: true, status: 'already_subscribed', verified: true, email });
        }
        return res.status(400).json({
          ok: false,
          error: '인증코드가 바뀌었어요. 가장 최근에 받은 코드를 입력해 주세요.',
          code: 'NO_PENDING_VERIFICATION',
        });
      }

      rateBuckets.delete(`newsletter:vfail:${email}`);

      if (!notifyHandledAtEdge) {
        void dispatchNewsletterNotifications(
          {
            type: 'subscribed',
            email,
            lang: row.lang || 'ko',
            source: row.source || 'site_modal',
            resubscribed: wasResubscribed,
            storage: 'express',
          },
          process.env,
          newsletterFetchImpl
        );
      }

      return res.status(200).json({
        ok: true,
        status: 'subscribed',
        verified: true,
        resubscribed: wasResubscribed || undefined,
        email,
      });
    } catch (err) {
      console.error('[Newsletter] Verify failed:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: '이메일 인증 확인 중 오류가 발생했습니다.',
        code: 'NEWSLETTER_VERIFY_FAILED',
      });
    }
  });

  // Optional HMAC-authenticated sync endpoint for Edge-verified Cloudflare Worker mirrors
  router.post('/newsletter/sync-verified', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const syncSecret = String(process.env.NEWSLETTER_SYNC_SECRET || '').trim();
    if (syncSecret.length < 16) {
      return res.status(404).json({ ok: false, code: 'NOT_ENABLED' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const email = normalizeNewsletterEmail(body.email);
    const ts = Number(req.headers['x-newsletter-sync-ts'] || 0);
    const sig = String(req.headers['x-newsletter-sync-signature'] || '').trim();
    if (!email || !Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000 || !sig) {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });
    }
    // Bind the read-only check to its own signature so it cannot authorize a subscription.
    const checkOnly = body.checkOnly === true;
    const action = checkOnly ? 'check' : 'subscribed';
    const expectedSig = crypto
      .createHmac('sha256', syncSecret)
      .update(`${ts}:${email}:${action}`)
      .digest('hex');
    if (!timingSafeStringEquals(expectedSig, sig)) {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });
    }
    const lang = body.lang === 'en' ? 'en' : 'ko';
    const rawSource = typeof body.source === 'string' ? body.source.trim() : 'site_modal';
    const source = NEWSLETTER_ALLOWED_SOURCES.has(rawSource) ? rawSource : 'site_modal';
    const existing = await db
      .prepare('SELECT id, status, unsubscribed_at FROM newsletter_subscribers WHERE email = ?')
      .get(email);
    if (checkOnly) return res.json({
      ok: true, status: 'ready',
      subscribed: existing?.status === 'subscribed',
      unsubscribedAt: existing?.unsubscribed_at || null,
    });
    if (existing) {
      await db
        .prepare(
          `UPDATE newsletter_subscribers
           SET status = 'subscribed', lang = ?, source = ?, verified_at = COALESCE(verified_at, datetime('now')),
               unsubscribed_at = NULL, verification_code_hash = NULL, verification_token_hash = NULL,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(lang, source, existing.id);
    } else {
      await db
        .prepare(
          `INSERT INTO newsletter_subscribers (email, lang, source, status, verified_at)
           VALUES (?, ?, ?, 'subscribed', datetime('now'))`
        )
        .run(email, lang, source);
    }
    return res.status(200).json({ ok: true, status: 'subscribed', verified: true, email });
  });

  async function isSignedInEmailOwner(req, email) {
    const token = getNewsletterAuthToken(req);
    if (!token) return false;
    try {
      const session = await db
        .prepare(
          `SELECT s.expires_at, u.id, u.email, u.role
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token IN (?, ?)`
        )
        .get(...sessionTokenLookupKeys(token));
      if (!session || new Date(session.expires_at) < new Date()) return false;
      const role = String(session.role || '').trim().toLowerCase();
      if (role === 'site_demo' || role === 'guest' || Number(session.id || 0) <= 0) return false;
      return normalizeNewsletterEmail(session.email) === email;
    } catch {
      return false;
    }
  }

  // Read-only redirect so GET opens the site confirmation flow without mutating state on prefetch.
  router.get('/newsletter/unsubscribe', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const baseUrl = resolveNewsletterUnsubBaseUrl(req);
    const email = normalizeNewsletterEmail(req.query?.email);
    const rawSig = typeof req.query?.sig === 'string' ? req.query.sig.trim() : '';
    const params = new URLSearchParams({ nl_unsubscribe: '1' });
    if (email) params.set('email', email);
    if (/^[a-f0-9]{64}$/i.test(rawSig)) params.set('sig', rawSig);
    return res.redirect(302, `${baseUrl}/?${params.toString()}`);
  });

  router.post('/newsletter/unsubscribe', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
    const rate = checkRateLimit(
      `newsletter:unsub:${clientIp}`,
      MAX_NEWSLETTER_SUBSCRIBES_PER_WINDOW
    );
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        ok: false,
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        code: 'RATE_LIMITED',
        retryAfterSec: rate.retryAfterSec,
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    // Accept query params too so RFC 8058 One-Click POSTs work with form-encoded bodies.
    const email = normalizeNewsletterEmail(body.email ?? req.query?.email);
    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    const rawTs = body.ts ?? req.query?.ts ?? req.headers?.['x-newsletter-unsub-ts'];
    const rawSig = body.sig ?? req.query?.sig ?? req.headers?.['x-newsletter-unsub-signature'];
    const hasSignedParams =
      (rawTs !== undefined && rawTs !== null && String(rawTs).trim() !== '') ||
      (rawSig !== undefined && rawSig !== null && String(rawSig).trim() !== '');

    const secret = resolveNewsletterUnsubSecret(process.env);
    let authorized = false;

    if (hasSignedParams) {
      const sig = String(rawSig ?? '').trim();
      const expectedSig = secret ? signNewsletterUnsubscribe(email, secret) : '';
      if (!secret || sig.length !== 64 || !timingSafeStringEquals(expectedSig, sig)) {
        return res.status(401).json({
          ok: false,
          code: 'INVALID_UNSUBSCRIBE_SIGNATURE',
          error: '유효하지 않은 수신 거부 링크예요. 아래 버튼으로 새 확인 메일을 받아 주세요.',
          errorEn: 'This unsubscribe link is not valid. Please request a fresh confirmation link below.',
        });
      }
      authorized = true;
    } else {
      authorized = await isSignedInEmailOwner(req, email);
    }

    if (!authorized) {
      const resendConfigured = Boolean(String(process.env.RESEND_API_KEY || '').trim());
      if (resendConfigured && secret) {
        const emailRate = checkRateLimit(
          `newsletter:unsubmail:${email}`,
          NEWSLETTER_UNSUB_MAX_EMAILS_PER_WINDOW
        );
        if (emailRate.allowed) {
          const baseUrl = resolveNewsletterUnsubBaseUrl(req);
          // Run lookup and mail send off the response path so timing never reveals subscription state.
          void Promise.resolve()
            .then(async () => {
              const row = await db
                .prepare("SELECT lang FROM newsletter_subscribers WHERE email = ? AND status <> 'unsubscribed'")
                .get(email);
              if (!row) return;
              const isEn = row.lang === 'en';
              const unsubLinks = buildNewsletterUnsubscribeLinks({
                email,
                env: process.env,
                siteOrigin: baseUrl,
              });
              if (!unsubLinks) return;
              const unsubUrl = unsubLinks.pageUrl;
              const safeUrl = escapeHtml(unsubUrl);
              await sendEmail(
                {
                  to: email,
                  subject: isEn
                    ? '[iNVTRY] Confirm newsletter unsubscribe'
                    : '[iNVTRY] 뉴스레터 수신 거부 확인',
                  text: isEn
                    ? [
                        'Open the link below to unsubscribe from the iNVTRY newsletter.',
                        '',
                        unsubUrl,
                        '',
                        'If you did not request this, you can ignore this email.',
                      ].join('\n')
                    : [
                        '아래 링크를 눌러 뉴스레터 수신 거부를 완료해 주세요.',
                        '',
                        unsubUrl,
                        '',
                        '본인이 요청하지 않으셨다면 이 메일은 무시하셔도 돼요.',
                      ].join('\n'),
                  html: `<div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:24px;background:#111114;color:#f5f5f7;border-radius:12px;">
                    ${mailLogoHtml()}
                    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">${
                      isEn
                        ? 'Open the link below to unsubscribe from the iNVTRY newsletter.'
                        : '아래 링크를 눌러 뉴스레터 수신 거부를 완료해 주세요.'
                    }</p>
                    <p style="margin:0 0 16px;"><a href="${safeUrl}" style="display:inline-block;padding:11px 20px;border-radius:999px;background:#f5f5f7;color:#101013;font-size:13px;font-weight:600;text-decoration:none;">${
                      isEn ? 'Confirm unsubscribe' : '수신 거부 확인하기'
                    }</a></p>
                    <p style="margin:0;font-size:12px;color:#8e8e93;">${
                      isEn
                        ? 'If you did not request this, you can ignore this email.'
                        : '본인이 요청하지 않으셨다면 이 메일은 무시하셔도 돼요.'
                    }</p>
                  </div>`,
                  headers: unsubLinks.headers,
                },
                {
                  env: process.env,
                  fetchImpl: newsletterFetchImpl,
                  outboxDir: deps.options?.outboxDir,
                }
              );
            })
            .catch(() => {});
        }
        return res.status(202).json({
          ok: true,
          status: 'confirmation_requested',
          message: '요청을 받았어요. 이 주소로 소식을 받고 있다면 확인 메일이 갑니다. 몇 분 안에 오지 않으면 다시 눌러 주세요.',
          messageEn: 'We received your request. If this address gets our newsletter, a confirmation email is on its way. If it does not arrive within a few minutes, please try again.',
        });
      }
      return res.status(200).json({
        ok: true,
        status: 'link_required',
        message: '보안을 위해 메일 주소만으로는 바로 수신 거부할 수 없어요. 받은 뉴스레터 메일 아래에 있는 수신 거부 링크를 이용해 주세요.',
        messageEn: 'For your security, we cannot unsubscribe by email address alone. Please use the unsubscribe link in the newsletter emails you received.',
      });
    }

    const notifyHandledAtEdge = String(req.headers['x-newsletter-notify-handled'] || '') === '1';

    try {
      const statusChanged = await db.transaction(async (tx) => {
        // Lock the row on Postgres so reading the prior status and clearing it stay atomic.
        const lockClause = DB_DIALECT === 'postgres' ? ' FOR UPDATE' : '';
        const previous = await tx
          .prepare(`SELECT status FROM newsletter_subscribers WHERE email = ?${lockClause}`)
          .get(email);
        const updated = await tx
          .prepare(
            `UPDATE newsletter_subscribers
             SET status = 'unsubscribed',
                 unsubscribed_at = CASE WHEN status <> 'unsubscribed' THEN datetime('now') ELSE unsubscribed_at END,
                 reconfirm_requested_at = NULL,
                 verification_code_hash = NULL,
                 verification_token_hash = NULL,
                 verification_expires_at = NULL,
                 updated_at = datetime('now')
             WHERE email = ?
               AND (
                 status <> 'unsubscribed'
                 OR verification_code_hash IS NOT NULL
                 OR verification_token_hash IS NOT NULL
                 OR verification_expires_at IS NOT NULL
                 OR reconfirm_requested_at IS NOT NULL
               )`
          )
          .run(email);
        if (Number(updated?.changes || 0) === 0) return false;
        return previous ? previous.status !== 'unsubscribed' : true;
      });
      if (!notifyHandledAtEdge && statusChanged) {
        void dispatchNewsletterNotifications(
          {
            type: 'unsubscribed',
            email,
            storage: 'express',
          },
          process.env,
          newsletterFetchImpl
        );
      }
      // Uniform response to avoid subscriber email enumeration
      return res.status(200).json({
        ok: true,
        status: 'unsubscribed',
      });
    } catch (err) {
      console.error('[Newsletter] Unsubscribe failed:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: '수신 거부 처리 중 오류가 발생했습니다.',
        code: 'NEWSLETTER_UNSUBSCRIBE_FAILED',
      });
    }
  });
}
