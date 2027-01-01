import crypto from 'node:crypto';
import {
  getUserAiQuotaSnapshot,
  MAX_AI_QUOTA_REQUEST_ID_LEN,
  formatVisionQuotaExceededPayload,
  normalizeAiQuotaRequestId,
  finishVisionStartAnswer,
  releaseAiQuotaSlot,
  reserveAiQuotaSlot,
  settleAiQuotaSlot,
} from '../aiQuotaService.js';
import { resolveEffectiveSubscription } from '../billingService.js';
import {
  resolveQuotaTierForUser,
  resolveQuotaUserIdForUser,
} from '../onboardingDemoAccount.js';

export function toSafeIngestErrorMessage(err, status, fallback) {
  return status >= 400 &&
    status < 500 &&
    err?.clientSafe === true &&
    typeof err?.message === 'string' &&
    err.message.trim()
    ? err.message
    : fallback;
}

export function visionAnalysisHandler({ targetDb, checkRateLimit, maxRequests, visionTimeoutMs, prepare, privateInput }) {
  return async (req, res) => {
    const reqLang = req.body?.lang === 'en' ? 'en' : 'ko';
    // Onboarding demo visitors share one bucket, as the single shared demo account did.
    const rate = checkRateLimit(
      `garmentvision:${resolveQuotaUserIdForUser(req.user, req.user?.id) || req.ip || 'local'}`,
      maxRequests
    );
    if (!rate.allowed) {
      return res.status(429).json({
        error: privateInput && reqLang === 'en'
          ? `Too many requests. Try again in ${rate.retryAfterSec} seconds.`
          : `AI 의류 분석 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
      });
    }
    const rawRequestId =
      req.get?.('x-idempotency-key') ||
      req.headers?.['x-idempotency-key'] ||
      req.body?.request_id ||
      req.body?.requestId ||
      null;
    let requestId = null;
    try {
      requestId = normalizeAiQuotaRequestId(rawRequestId);
    } catch {
      return res.status(400).json({
        error:
          reqLang === 'en'
            ? 'Invalid request identifier format.'
            : '요청 식별자 형식이 올바르지 않아요.',
        code: 'INVALID_REQUEST_ID',
      });
    }

    const input = prepare(req, reqLang);
    if (input.error) return res.status(400).json(input.error);
    const reservationRequestId = requestId ? crypto.createHash('sha256')
      .update(JSON.stringify([requestId, ...input.identity])).digest('hex').slice(0, MAX_AI_QUOTA_REQUEST_ID_LEN) : null;

    const userRow =
      req.user?.id !== undefined && req.user?.id !== null
        ? await targetDb
            .prepare(
              'SELECT id, username, auth_provider, role, subscription_tier, subscription_source, premium_upgraded_at, subscription_expires_at FROM users WHERE id = ?'
            )
            .get(req.user.id)
        : null;
    const quotaSubject = {
      ...(userRow || req.user || {}),
      role: req.user?.role || userRow?.role || 'member',
    };
    const effectiveSub = await resolveEffectiveSubscription(targetDb, quotaSubject, { syncExpired: !privateInput });
    const quotaUserId = resolveQuotaUserIdForUser(quotaSubject, req.user?.id);
    const quotaTier = resolveQuotaTierForUser(quotaSubject, effectiveSub.tier);
    const quotaRole = quotaSubject.role;

    const reservation = await reserveAiQuotaSlot(targetDb, {
      userId: quotaUserId,
      role: quotaRole,
      subscriptionTier: quotaTier,
      feature: 'garment_vision',
      units: 1,
      purpose: input.purpose,
      requestId: reservationRequestId,
    });
    if (reservation.userDeleted) {
      return res.status(401).json({ error: '정식 로그인 계정에서만 사용할 수 있는 기능입니다.' });
    }
    if (reservation.inProgress) {
      return res.status(409).json({
        ok: false,
        code: 'ANALYSIS_IN_PROGRESS',
        error:
          reqLang === 'en'
            ? 'This photo analysis is already running.'
            : '같은 사진 분석을 아직 진행하고 있어요.',
      });
    }
    if (!reservation.allowed) {
      const payload = formatVisionQuotaExceededPayload(reservation, reqLang);
      if (privateInput && reqLang === 'en') payload.message = payload.messageEn;
      return res.status(429).json(payload);
    }

    const abortController = new AbortController();
    let timeoutTimer = null;
    let clientDisconnected = false;
    let pendingReleased = false;
    /** @type {((err: Error) => void) | null} */
    let rejectDisconnect = null;

    // From here on a registration debit follows its answer: it is taken back when nothing arrives.
    let startAnswerOpen = reservation.usesStartAllowance && reservation.idempotentReplay;
    const finishStartAnswer = async (delivered) => {
      if (!startAnswerOpen) return;
      startAnswerOpen = false;
      try {
        await finishVisionStartAnswer(targetDb, {
          userId: quotaUserId,
          delivered,
          usageLogId: reservation.usageLogId,
          requestId: reservation.requestId,
          reservedAtIso: reservation.reservedAtIso,
        });
      } catch (finishErr) {
        console.warn(
          '[garmentVision] Failed to record the end of a registration answer:',
          finishErr instanceof Error ? finishErr.message : String(finishErr)
        );
      }
    };
    const releasePendingOnce = async () => {
      if (startAnswerOpen) return finishStartAnswer(false);
      if (pendingReleased || reservation.idempotentReplay || !reservation.usageLogId) return;
      pendingReleased = true;
      try {
        await releaseAiQuotaSlot(targetDb, {
          userId: quotaUserId,
          feature: 'garment_vision',
          usageLogId: reservation.usageLogId,
          requestId: reservation.requestId,
          reservedAtIso: reservation.reservedAtIso,
        });
      } catch (releaseErr) {
        console.warn(
          '[garmentVision] Failed to release pending quota slot:',
          releaseErr instanceof Error ? releaseErr.message : String(releaseErr)
        );
      }
    };

    const disconnectPromise = new Promise((_, reject) => {
      rejectDisconnect = reject;
    });
    // Prevent unhandled rejection when analysis finishes before disconnect.
    disconnectPromise.catch(() => {});

    const onResponseClose = () => {
      if (res.writableEnded) return;
      clientDisconnected = true;
      abortController.abort();
      rejectDisconnect?.(
        Object.assign(new Error('Client disconnected before analysis completed.'), {
          code: 'CLIENT_DISCONNECTED',
        })
      );
    };
    res.once('close', onResponseClose);

    try {
      if (res.destroyed && !res.writableEnded) {
        onResponseClose();
      }
      const timeoutPromise = new Promise((_, reject) => {
        timeoutTimer = setTimeout(() => {
          abortController.abort();
          reject(
            Object.assign(
              new Error(
                reqLang === 'en'
                  ? 'Photo analysis timed out. Please try again or enter the details by hand.'
                  : 'AI 의류 분석 시간이 초과되었어요. 잠시 후 다시 시도하거나 직접 입력해 주세요.'
              ),
              { status: 504, code: 'VISION_ANALYSIS_TIMEOUT', clientSafe: true }
            )
          );
        }, visionTimeoutMs);
        if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();
      });
      const result = await Promise.race([
        input.run(abortController.signal),
        timeoutPromise,
        disconnectPromise,
      ]);
      if (clientDisconnected || (res.destroyed && !res.writableEnded)) {
        await releasePendingOnce();
        return;
      }
      if (result.error || result.empty) {
        await releasePendingOnce();
        if (result.error) return res.status(400).json(result.error);
        const { vision, startAllowance } = await getUserAiQuotaSnapshot(targetDb, {
          userId: quotaUserId, role: quotaRole, subscriptionTier: quotaTier,
        });
        const { used, limit, remaining, period, resetAtIso } = vision;
        return res.json({ ok: true, ...result.body, quota: {
          startAllowance, used, limit, remaining, period, resetAtIso, tier: reservation.tier,
        } });
      }
      const settled =
        !reservation.idempotentReplay && reservation.usageLogId
          ? await settleAiQuotaSlot(targetDb, {
              userId: quotaUserId,
              role: quotaRole,
              subscriptionTier: quotaTier,
              feature: 'garment_vision',
              usageLogId: reservation.usageLogId,
              requestId: reservation.requestId,
              reservedAtIso: reservation.reservedAtIso,
            })
          : null;
      if (settled && 'userDeleted' in settled && settled.userDeleted) {
        return res.status(401).json({ error: '정식 로그인 계정에서만 사용할 수 있는 기능입니다.' });
      }
      if (reservation.usesStartAllowance && !reservation.idempotentReplay) {
        if (!settled?.settled) {
          throw Object.assign(new Error('Photo analysis timed out.'), {
            status: 504, code: 'VISION_ANALYSIS_TIMEOUT',
          });
        }
        startAnswerOpen = true;
      }
      if (clientDisconnected || res.destroyed) {
        await releasePendingOnce();
        return;
      }
      if (startAnswerOpen) {
        res.once('finish', () => void finishStartAnswer(true));
        res.once('close', () => void finishStartAnswer(res.writableFinished));
      }
      const quotaSummary = {
        startAllowance: settled ? settled.startAllowance : reservation.startAllowance ?? null,
        used: settled?.used ?? reservation.used,
        limit: settled?.limit ?? reservation.limit,
        remaining: settled?.remaining ?? reservation.remaining,
        period: settled?.period ?? reservation.period,
        tier: settled?.tier ?? reservation.tier,
        resetAtIso: settled?.resetAtIso ?? reservation.resetAtIso,
      };
      res.json({ ok: true, ...result.body, quota: quotaSummary });
    } catch (err) {
      await releasePendingOnce();
      if (clientDisconnected || res.writableEnded || res.headersSent) {
        return;
      }
      if (privateInput) {
        const timedOut = abortController.signal.aborted || err?.status === 504;
        return res.status(timedOut ? 504 : 502).json({
          code: timedOut ? 'VISION_ANALYSIS_TIMEOUT' : 'VISION_ANALYSIS_FAILED',
          error: reqLang === 'en' ? 'Could not read the picture. Please try again.' : '사진을 읽지 못했어요. 다시 시도해 주세요.',
        });
      }
      const status = Number(err?.status) || 500;
      res.status(status).json({
        ...(err?.code ? { code: err.code } : {}),
        error: toSafeIngestErrorMessage(
          err,
          status,
          'AI 의류 분석 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.'
        ),
      });
    } finally {
      if (timeoutTimer !== null) clearTimeout(timeoutTimer);
      res.removeListener('close', onResponseClose);
    }
  };
}
