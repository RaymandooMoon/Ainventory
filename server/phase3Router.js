/**
 * server/phase3Router.js
 * ---------------------------------------------------------------------------
 * Modular Express route registration for Phase 3 — Authenticity Guard:
 *  - Public HMAC-signed Webhook (mounted BEFORE `requireAuth`):
 *      `POST /api/authenticity/webhooks/:partnerId`
 *  - Strict Authenticated Member Routes:
 *      `GET  /api/authenticity/partners`
 *      `GET  /api/authenticity/submissions`
 *      `GET  /api/authenticity/submissions/:submissionId`
 *      `POST /api/authenticity/submissions`
 *      `POST /api/authenticity/submissions/:submissionId/simulate-verdict` (non-prod sandbox only)
 *      `PATCH /api/authenticity/garments/:garmentId/inscription`
 */

import { getBillingProviderConfig } from './billingService.js';
import { getAuthorizedClosetsForUser } from './closetService.js';
import { resolvePublicOrigin as defaultResolvePublicOrigin } from './googleOAuthService.js';
import { getProgressionSnapshot } from './progressionService.js';
import { SITE_DEMO_ROLE_CODE } from './rbac.js';
import {
  applyAuthenticityVerdict,
  createAuthenticityCheckoutOrder,
  createAuthenticitySubmission,
  getMonthlyAuthCreditSummary,
  getMemberCheckOrder,
  requestAuthenticityRefund,
  stopWaitingForAuthenticity,
  getUserAuthenticitySubmissionById,
  listUserAuthenticitySubmissions,
  processAuthenticityPartnerWebhook,
  submitAdditionalAuthenticityPhotos,
  syncAuthenticitySubmissionStatus,
  updateGarmentRunewordInscription,
} from './authenticity/authenticityService.js';
import {
  CATEGORY_REQUIRED_ANGLES,
  MASTER_APPRAISER_EXPRESS_DISCOUNT_RATE,
  isSandboxSimulationAllowed,
  listAuthenticityPartners,
} from './authenticity/partnerRegistry.js';

const ALLOWED_WEBHOOK_PARTNERS = new Set(['legitgrails', 'kr_atelier_partner']);

function parsePositiveIntParam(raw) {
  if (!/^\d+$/.test(String(raw || '').trim())) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function registerPhase3PublicWebhooks(router, { db, checkRateLimit = null }) {
  router.post('/authenticity/webhooks/:partnerId', async (req, res) => {
    const partnerId = String(req.params.partnerId || '').trim().toLowerCase();
    if (!ALLOWED_WEBHOOK_PARTNERS.has(partnerId)) {
      return res.status(404).json({ ok: false, code: 'UNKNOWN_PARTNER', error: 'Unknown partner webhook.' });
    }
    if (typeof checkRateLimit === 'function') {
      const ipLimit = await Promise.resolve(
        checkRateLimit(`phase3:webhook:ip:${req.ip || 'anon'}`, 60)
      );
      if (ipLimit && !ipLimit.allowed) {
        return res.status(429).json({ ok: false, code: 'RATE_LIMITED', retryAfterSec: ipLimit.retryAfterSec });
      }
    }
    if (!Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) {
      return res.status(400).json({ ok: false, code: 'INVALID_WEBHOOK_BODY', error: 'Raw JSON webhook body required.' });
    }
    const sig = String(
      req.headers['x-legitgrails-signature'] ||
        req.headers['x-authenticity-signature'] ||
        req.headers['webhook-signature'] ||
        ''
    );
    const outcome = await processAuthenticityPartnerWebhook(db, {
      partnerId,
      rawBody: req.rawBody,
      parsedBody: req.body,
      signatureHeader: sig,
    });
    if (!outcome.ok) {
      return res.status(outcome.status || 400).json(outcome);
    }
    return res.status(200).json(outcome);
  });
}

export function registerPhase3Routes(
  router,
  {
    db,
    requireStrictUserAuth,
    requirePermission = null,
    checkRateLimit = null,
    resolvePublicOrigin = defaultResolvePublicOrigin,
    fetchImpl = globalThis.fetch,
    verifyPaymentImpl = null,
  }
) {
  const rejectSiteDemo = (req, res, next) => {
    if (req.user?.role === SITE_DEMO_ROLE_CODE) {
      return res.status(403).json({
        ok: false,
        code: 'SITE_DEMO_FORBIDDEN',
        error: '사이트 데모 계정에서는 정가품 검사 기능을 사용할 수 없습니다. 회원 로그인 후 이용해 주세요.',
      });
    }
    return next();
  };

  const guardClosetWrite =
    typeof requirePermission === 'function'
      ? requirePermission('closet:write')
      : (_req, _res, next) => next();

  const enforceRate = (bucket, maxPerWindow) => async (req, res, next) => {
    if (typeof checkRateLimit !== 'function') return next();
    const outcome = await Promise.resolve(
      checkRateLimit(`phase3:${bucket}:${req.user?.id || req.ip || 'anon'}`, maxPerWindow)
    );
    if (outcome && !outcome.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: outcome.retryAfterSec,
        error: `요청이 너무 많습니다. ${outcome.retryAfterSec}초 후 다시 시도해 주세요.`,
      });
    }
    return next();
  };

  // 1. Partner catalog + Pro monthly credit balance + Archivist perks + billing config + required angles
  router.get('/authenticity/partners', requireStrictUserAuth, rejectSiteDemo, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const [credits, prog] = await Promise.all([
      getMonthlyAuthCreditSummary(db, {
        userId: req.user.id,
        subscriptionTier: req.user.subscriptionTier || req.user.subscription_tier || 'free',
        role: req.user.role || 'member',
      }),
      getProgressionSnapshot(db, req.user.id).catch(() => null),
    ]);

    return res.json({
      ok: true,
      partners: listAuthenticityPartners(),
      credits,
      billingConfig: getBillingProviderConfig(),
      sandboxSimulationAllowed: isSandboxSimulationAllowed(),
      perks: {
        masterAppraiser: Boolean(prog?.activePerks?.masterAppraiser),
        expressDiscountRate: prog?.activePerks?.masterAppraiser ? MASTER_APPRAISER_EXPRESS_DISCOUNT_RATE : 0,
        runewordForging: Boolean(prog?.activePerks?.runewordForging),
      },
      requiredAnglesByGroup: CATEGORY_REQUIRED_ANGLES,
    });
  });

  // 1-b. Single-order PG checkout order creation for paid live authenticity checks
  router.post(
    '/authenticity/checkout',
    requireStrictUserAuth,
    rejectSiteDemo,
    guardClosetWrite,
    enforceRate('checkout', 20),
    async (req, res) => {
      const authz = await getAuthorizedClosetsForUser(db, req.user, req.user.role);
      const body = req.body || {};
      const outcome = await createAuthenticityCheckoutOrder(db, {
        user: req.user,
        authorizedClosets: authz.realClosets || [req.user.defaultCloset],
        garmentId: body.garmentId,
        partnerId: body.partnerId || 'legitgrails',
        turnaroundTier: body.turnaroundTier || 'standard',
        userClosetAuth: req.userClosetAuth || authz,
        capturedAngles: body.capturedAngles || [],
        amountKrw: body.amountKrw ?? null,
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(201).json(outcome);
    }
  );

  // 2. List user's authenticity submissions & certificates
  router.get('/authenticity/submissions', requireStrictUserAuth, rejectSiteDemo, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const rawGid = req.query?.garmentId;
    const garmentId = rawGid !== undefined && rawGid !== '' ? parsePositiveIntParam(rawGid) : null;
    if (rawGid !== undefined && rawGid !== '' && !garmentId) {
      return res.status(400).json({ ok: false, code: 'INVALID_GARMENT_ID', error: '유효하지 않은 의류 ID입니다.' });
    }
    const submissions = await listUserAuthenticitySubmissions(db, {
      userId: req.user.id,
      garmentId,
    });
    const order = await getMemberCheckOrder(db, { userId: req.user.id, garmentId });
    return res.json({ ok: true, submissions, order });
  });

  router.post('/authenticity/orders/:orderId/refund', requireStrictUserAuth, rejectSiteDemo,
    enforceRate('refund', 10), async (req, res) => {
      const outcome = await requestAuthenticityRefund(db, { userId: req.user.id, orderId: req.params.orderId });
      return res.status(outcome.status).json(outcome);
    });

  router.post('/authenticity/submissions/:submissionId/stop-waiting', requireStrictUserAuth, rejectSiteDemo,
    enforceRate('stop-waiting', 10), async (req, res) => {
      const outcome = await stopWaitingForAuthenticity(db, {
        userId: req.user.id, submissionId: parsePositiveIntParam(req.params.submissionId),
      });
      return res.status(outcome.status).json(outcome);
    });

  // 3. Get single submission / certificate (strictly owned by user)
  router.get(
    '/authenticity/submissions/:submissionId',
    requireStrictUserAuth,
    rejectSiteDemo,
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const sid = parsePositiveIntParam(req.params.submissionId);
      if (!sid) {
        return res.status(400).json({ ok: false, code: 'INVALID_SUBMISSION_ID', error: '유효하지 않은 감정 신청 ID입니다.' });
      }
      const submission = await getUserAuthenticitySubmissionById(db, {
        userId: req.user.id,
        submissionId: sid,
      });
      if (!submission) {
        return res.status(404).json({ ok: false, code: 'SUBMISSION_NOT_FOUND', error: '감정 내역을 찾을 수 없습니다.' });
      }
      return res.json({ ok: true, submission });
    }
  );

  // 4. Submit fresh multi-angle live-camera authenticity check
  router.post(
    '/authenticity/submissions',
    requireStrictUserAuth,
    rejectSiteDemo,
    guardClosetWrite,
    enforceRate('submit', 10),
    async (req, res) => {
      const authz = await getAuthorizedClosetsForUser(db, req.user, req.user.role);
      const body = req.body || {};
      const outcome = await createAuthenticitySubmission(db, {
        user: req.user,
        authorizedClosets: authz.realClosets || [req.user.defaultCloset],
        userClosetAuth: req.userClosetAuth || authz,
        garmentId: body.garmentId,
        partnerId: body.partnerId || 'legitgrails',
        turnaroundTier: body.turnaroundTier || 'standard',
        useProCredit: Boolean(body.useProCredit),
        capturedAngles: body.capturedAngles || [],
        paymentOrderId: body.paymentOrderId || '',
        paymentKey: body.paymentKey || '',
        paymentProvider: body.paymentProvider || 'toss_portone',
        callbackOrigin: resolvePublicOrigin(req),
        fetchImpl,
        verifyPaymentImpl,
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(201).json(outcome);
    }
  );

  // 4-b. Live partner status polling fallback
  router.post(
    '/authenticity/submissions/:submissionId/sync',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('sync', 20),
    async (req, res) => {
      const sid = parsePositiveIntParam(req.params.submissionId);
      if (!sid) {
        return res.status(400).json({ ok: false, code: 'INVALID_SUBMISSION_ID', error: '유효하지 않은 감정 신청 ID입니다.' });
      }
      const outcome = await syncAuthenticitySubmissionStatus(db, {
        userId: req.user.id,
        submissionId: sid,
        fetchImpl,
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(outcome);
    }
  );

  // 4-c. Supplemental live-camera photo submission when partner requests additional angles
  router.post(
    '/authenticity/submissions/:submissionId/additional-photos',
    requireStrictUserAuth,
    rejectSiteDemo,
    guardClosetWrite,
    enforceRate('additional_photos', 15),
    async (req, res) => {
      const sid = parsePositiveIntParam(req.params.submissionId);
      if (!sid) {
        return res.status(400).json({ ok: false, code: 'INVALID_SUBMISSION_ID', error: '유효하지 않은 감정 신청 ID입니다.' });
      }
      const outcome = await submitAdditionalAuthenticityPhotos(db, {
        user: req.user,
        userClosetAuth: req.userClosetAuth || null,
        submissionId: sid,
        capturedAngles: req.body?.capturedAngles || [],
        fetchImpl,
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(outcome);
    }
  );

  // 5. Non-production sandbox-only verdict simulation (strictly disabled in production!)
  router.post(
    '/authenticity/submissions/:submissionId/simulate-verdict',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('simulate', 15),
    async (req, res) => {
      if (!isSandboxSimulationAllowed()) {
        return res.status(403).json({
          ok: false,
          code: 'SANDBOX_SIMULATION_DISABLED',
          error: '운영 환경에서는 수동 정품 판정 시뮬레이션을 사용할 수 없습니다.',
        });
      }
      const sid = parsePositiveIntParam(req.params.submissionId);
      if (!sid) {
        return res.status(400).json({ ok: false, code: 'INVALID_SUBMISSION_ID', error: '유효하지 않은 감정 신청 ID입니다.' });
      }
      const existing = await getUserAuthenticitySubmissionById(db, {
        userId: req.user.id,
        submissionId: sid,
      });
      if (!existing) {
        return res.status(404).json({ ok: false, code: 'SUBMISSION_NOT_FOUND', error: '감정 내역을 찾을 수 없습니다.' });
      }
      if (existing.partnerMode !== 'sandbox') {
        return res.status(403).json({
          ok: false,
          code: 'LIVE_ORDER_SIMULATION_FORBIDDEN',
          error: '실제 파트너 API에 접수된 주문은 수동 판정을 시뮬레이션할 수 없습니다.',
        });
      }
      const outcome = await applyAuthenticityVerdict(db, {
        submissionId: existing.id,
        memberUserId: req.user.id,
        verdict: req.body?.verdict || 'authentic',
        confidence: req.body?.verdict === 'inconclusive' ? 45 : 99,
        notes: '샌드박스 감정 시뮬레이션 완료 (테스트/개발 환경 전용)',
        requestedAngles: req.body?.requestedAngles || [],
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(outcome);
    }
  );

  // 6. Archivist T4 (`archivist_runeword_forging`): Custom heirloom inscription on authentic garment
  router.patch(
    '/authenticity/garments/:garmentId/inscription',
    requireStrictUserAuth,
    rejectSiteDemo,
    guardClosetWrite,
    enforceRate('inscription', 20),
    async (req, res) => {
      const gid = parsePositiveIntParam(req.params.garmentId);
      if (!gid) {
        return res.status(400).json({ ok: false, code: 'INVALID_GARMENT_ID', error: '유효하지 않은 의류 ID입니다.' });
      }
      const authz = await getAuthorizedClosetsForUser(db, req.user, req.user.role);
      const outcome = await updateGarmentRunewordInscription(db, {
        userId: req.user.id,
        user: req.user,
        authorizedClosets: authz.realClosets || [req.user.defaultCloset],
        userClosetAuth: req.userClosetAuth || authz,
        garmentId: gid,
        inscription: req.body?.inscription,
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      return res.status(200).json(outcome);
    }
  );
}
