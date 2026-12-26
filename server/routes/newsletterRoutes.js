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
import {
  dispatchNewsletterNotifications,
  resolveSafeWebhookUrl,
} from '../newsletterNotifications.js';
import { createNewsletterSupport } from './newsletterSupport.js';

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
  } = createNewsletterSupport(deps);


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

      if (row.status !== 'pending' || (!row.verification_code_hash && !row.verification_token_hash)) {
        return res.status(400).json({
          ok: false,
          error: '진행 중인 이메일 인증 내역이 없습니다. 인증코드를 먼저 요청해 주세요.',
          code: 'NO_PENDING_VERIFICATION',
        });
      }

      // Every change below applies only while this exact code is still the one waiting.
      const challenge = [row.verification_code_hash || '', row.verification_token_hash || ''];
      const expiresMs = parseSqliteUtcMs(row.verification_expires_at);
      if (!expiresMs || Date.now() > expiresMs) {
        await db
          .prepare(
            `UPDATE newsletter_subscribers
             SET verification_code_hash = NULL, verification_token_hash = NULL, updated_at = datetime('now')
             WHERE id = ? AND status = 'pending'
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
          )
          .run(row.id, ...challenge);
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
             WHERE id = ? AND status = 'pending'
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
          )
          .run(row.id, ...challenge);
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
               WHERE id = ? AND status = 'pending'
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
            )
            .run(nextFails, row.id, ...challenge);
          return res.status(429).json({
            ok: false,
            error: `인증 시도 횟수(${NEWSLETTER_MAX_VERIFY_FAILS}회)를 초과했습니다. 인증코드를 다시 발송해 주세요.`,
            code: 'OTP_ATTEMPTS_EXCEEDED',
            remainingAttempts: 0,
          });
        }
        await db
          .prepare(
            `UPDATE newsletter_subscribers SET verification_fail_count = ?, updated_at = datetime('now') WHERE id = ? AND status = 'pending'
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
          )
          .run(nextFails, row.id, ...challenge);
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
           WHERE id = ? AND status = 'pending'
               AND COALESCE(verification_code_hash, '') = ? AND COALESCE(verification_token_hash, '') = ?`
        )
        .run(row.id, ...challenge);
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
      .prepare('SELECT id FROM newsletter_subscribers WHERE email = ?')
      .get(email);
    if (checkOnly) return res.json({ ok: true, status: 'ready' });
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
    const email = normalizeNewsletterEmail(body.email);
    if (!email) {
      return res.status(400).json({
        ok: false,
        error: '올바른 이메일 주소를 입력해 주세요.',
        code: 'INVALID_EMAIL',
      });
    }

    const notifyHandledAtEdge = String(req.headers['x-newsletter-notify-handled'] || '') === '1';

    try {
      const updated = await db
        .prepare(
          `UPDATE newsletter_subscribers
           SET status = 'unsubscribed',
               unsubscribed_at = datetime('now'),
               verification_code_hash = NULL,
               verification_token_hash = NULL,
               updated_at = datetime('now')
           WHERE email = ? AND status <> 'unsubscribed'`
        )
        .run(email);
      if (!notifyHandledAtEdge && Number(updated?.changes || 0) > 0) {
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
