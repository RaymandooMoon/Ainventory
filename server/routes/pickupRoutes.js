/**
 * server/routes/pickupRoutes.js
 * ---------------------------------------------------------------------------
 * In-app doorstep pickup request CRUD & separate pickup consent endpoints.
 * Design: docs/PICKUP_REQUEST_DESIGN.md
 *
 * Security Invariants:
 *   - GET /api/pickup/config stays reachable when the flag is off and returns { enabled, preview }.
 *   - Every other path answers 404 unless PICKUP_REQUESTS_ENABLED is on (checked per request).
 *   - Strict auth only on request/consent routes; demo and sample accounts are refused (403).
 *   - Owner-only isolation: another user's request id answers 404 (no existence leak).
 *   - Separate pickup_consent required before creating/editing requests; withdrawal purges PII.
 *   - Creation is rate-limited; address, phone, and access_note are encrypted and never logged.
 *   - Partner calls go through server/pickupPartners/ (only `test` supported; unknown PICKUP_PARTNER -> 503).
 */
import { SITE_DEMO_ROLE_CODE, SITE_DEMO_USERNAME } from '../rbac.js';
import { createIdempotencyMiddleware } from '../idempotencyStore.js';
import { ONBOARDING_DEMO_AUTH_PROVIDER, isOnboardingDemoAccount } from '../onboardingDemoAccount.js';
import { getPickupPartnerAdapter, isPickupPartnerSupported } from '../pickupPartners/index.js';
import {
  PICKUP_CONSENT_REQUIRED_CODE,
  PICKUP_CONSENT_REQUIRED_STATUS,
  PICKUP_CONSENT_VERSION,
  createPickupRequest,
  deletePickupRequest,
  getOwnedPickupRequestRow,
  getPickupConsent,
  grantPickupConsent,
  hasPickupConsent,
  isCurrentPickupConsent,
  isPickupDemoPreviewEnabled,
  isPickupRequestsEnabled,
  listPickupRequestsForOwner,
  normalizePickupRequestInput,
  resolvePickupRequestWithPartnerStatus,
  updatePickupRequest,
  verifyGarmentsBelongToUser,
  withdrawPickupConsent,
} from '../pickupService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_PICKUP_CREATES_PER_WINDOW = 10;
const CREATE_WINDOW_MS = 10 * 60_000;
const MAX_PICKUP_WRITES_PER_WINDOW = 60;
const WRITE_WINDOW_MS = 60_000;

/**
 * @param {any} router Express router (req.user / req.userRow are set by requireAuth)
 * @param {{
 *   db: any,
 *   requireStrictUserAuth: import('express').RequestHandler,
 *   checkRateLimit: (key: string, max: number, windowMs?: number) => any,
 *   env?: Record<string, string | undefined>,
 * }} deps
 */
export function registerPickupRoutes(router, deps) {
  const { db, requireStrictUserAuth, checkRateLimit } = deps;
  const env = deps.env || process.env;

  const gate = (_req, res, next) => {
    if (!isPickupRequestsEnabled(env)) return res.status(404).json({ error: 'Not found' });
    res.setHeader('Cache-Control', 'private, no-store');
    return next();
  };

  const isDemoOrSampleAccount = (req) => {
    const user = req.user;
    const row = req.userRow;
    const role = String(user?.role || row?.role || '').trim().toLowerCase();
    const username = String(user?.username || row?.username || '').trim().toLowerCase();
    const authProvider = String(user?.authProvider || row?.auth_provider || '').trim().toLowerCase();
    const defaultCloset = String(user?.defaultCloset || row?.default_closet || '').trim().toLowerCase();
    return (
      Boolean(req.isSampleGuest) ||
      Boolean(req.isSampleDemo) ||
      Boolean(user?.isSampleDemo) ||
      Boolean(user?.isSiteDemo) ||
      role === SITE_DEMO_ROLE_CODE ||
      role === 'sample_demo' ||
      role === 'guest' ||
      username === SITE_DEMO_USERNAME ||
      username === 'sample_guest' ||
      authProvider === ONBOARDING_DEMO_AUTH_PROVIDER ||
      authProvider === 'sample_demo' ||
      defaultCloset === 'sample' ||
      isOnboardingDemoAccount(row) ||
      isOnboardingDemoAccount(user)
    );
  };

  const refuseDemoAccounts = (req, res, next) => {
    if (isDemoOrSampleAccount(req)) {
      return res.status(403).json({
        ok: false,
        error: '데모 또는 샘플 계정에서는 방문수거 요청을 사용할 수 없습니다.',
        code: 'PERMISSION_DENIED',
      });
    }
    return next();
  };

  const resolveEffectiveUserRow = (req) =>
    req.userRow ? { ...req.userRow, role: req.user?.role || req.userRow.role } : req.user;

  const limitWrites = async (req, res, next) => {
    const outcome = await checkRateLimit(
      `pickup-write:${req.user.id}`,
      MAX_PICKUP_WRITES_PER_WINDOW,
      WRITE_WINDOW_MS
    );
    if (outcome && outcome.allowed === false) {
      const retryAfterSec = Number(outcome.retryAfterSec || 60);
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec,
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      });
    }
    return next();
  };

  const validateId = (req, res, next) => {
    if (!UUID_RE.test(String(req.params.id || ''))) {
      return res.status(404).json({ ok: false, error: '방문수거 요청을 찾을 수 없습니다.' });
    }
    return next();
  };

  const resolvePartner = (req, res, next) => {
    try {
      req.pickupPartner = getPickupPartnerAdapter(db, { env });
      return next();
    } catch (err) {
      if (err?.code === 'PICKUP_PARTNER_UNAVAILABLE') {
        return res.status(503).json({
          ok: false,
          code: 'PICKUP_PARTNER_UNAVAILABLE',
          error: err.message || '방문수거 파트너 연동이 아직 준비되지 않았습니다.',
        });
      }
      return next(err);
    }
  };

  const base = [gate, requireStrictUserAuth, refuseDemoAccounts];
  const write = [...base, limitWrites];
  const partnerBase = [...base, resolvePartner];
  const partnerWrite = [...partnerBase, limitWrites];

  // Reachable even when PICKUP_REQUESTS_ENABLED is off; auth is enforced by requireAuth.
  router.get('/pickup/config', (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!req.user) {
      return res.status(401).json({ error: '로그인이 필요합니다.' });
    }
    const isDemo = isDemoOrSampleAccount(req);
    const isRegularMember =
      !isDemo && !req.isSampleGuest && !req.isSampleDemo && Number(req.user.id || 0) > 0;
    return res.json({
      ok: true,
      enabled: isPickupRequestsEnabled(env) && isRegularMember && isPickupPartnerSupported(env),
      preview: isDemo && isPickupDemoPreviewEnabled(env),
    });
  });

  router.get('/pickup/consent', ...base, async (req, res) => {
    const consent = await getPickupConsent(db, req.user.id);
    return res.json({
      ok: true,
      granted: isCurrentPickupConsent(consent),
      consent,
      currentVersion: PICKUP_CONSENT_VERSION,
    });
  });

  router.post('/pickup/consent', ...write, async (req, res) => {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    if (body.granted !== true) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_CONSENT_PAYLOAD',
        error: '방문수거 개인정보 처리 동의 확인(granted: true)이 필요합니다.',
      });
    }
    const rawVersion = body.version === undefined ? PICKUP_CONSENT_VERSION : body.version;
    if (typeof rawVersion !== 'string' || rawVersion.trim() !== PICKUP_CONSENT_VERSION) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_CONSENT_VERSION',
        error: '최신 방문수거 동의 버전이 필요합니다.',
        currentVersion: PICKUP_CONSENT_VERSION,
      });
    }
    const consent = await grantPickupConsent(db, req.user.id, { version: PICKUP_CONSENT_VERSION });
    return res.json({ ok: true, consent });
  });

  router.delete('/pickup/consent', ...write, async (req, res) => {
    const outcome = await withdrawPickupConsent(db, req.user.id);
    return res.json({ ok: true, ...outcome });
  });

  router.get('/pickup/requests', ...partnerBase, async (req, res) => {
    const requests = await listPickupRequestsForOwner(db, req.user.id, {
      env,
      adapter: req.pickupPartner,
    });
    return res.json({ ok: true, requests });
  });

  router.post(
    '/pickup/requests',
    ...partnerWrite,
    createIdempotencyMiddleware(db, 'POST /pickup/requests', {
      // A retry gets the stored answer only while the request is still the caller's own.
      checkReplayAccess: async ({ req, body }) => {
        const requestId = String(body?.request?.id || '');
        const row = requestId ? await getOwnedPickupRequestRow(db, req.user.id, requestId) : null;
        if (row) return { allowed: true };
        return {
          allowed: false,
          status: 404,
          body: { ok: false, error: '방문수거 요청을 찾을 수 없습니다.' },
        };
      },
    }),
    async (req, res) => {
    const consented = await hasPickupConsent(db, req.user.id);
    if (!consented) {
      return res.status(PICKUP_CONSENT_REQUIRED_STATUS).json({
        ok: false,
        code: PICKUP_CONSENT_REQUIRED_CODE,
        error: '방문수거 개인정보 처리 동의가 필요합니다. 동의 후 다시 시도해 주세요.',
        currentVersion: PICKUP_CONSENT_VERSION,
      });
    }
    const parsed = normalizePickupRequestInput(req.body, { partial: false });
    if (!parsed.ok) {
      return res.status(400).json({ ok: false, code: parsed.code, error: parsed.error });
    }
    const ownerCheck = await verifyGarmentsBelongToUser(
      db,
      resolveEffectiveUserRow(req),
      parsed.fields.garmentIds
    );
    if (!ownerCheck.ok) {
      return res.status(ownerCheck.status || 403).json({
        ok: false,
        code: ownerCheck.code,
        error: ownerCheck.error,
      });
    }
    const createRate = await checkRateLimit(
      `pickup-create:${req.user.id}`,
      MAX_PICKUP_CREATES_PER_WINDOW,
      CREATE_WINDOW_MS
    );
    if (createRate && createRate.allowed === false) {
      const retryAfterSec = Number(createRate.retryAfterSec || 60);
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec,
        error: '방문수거 요청 생성 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.',
      });
    }
    const idempotencyCtx = /** @type {any} */ (req).idempotency || null;
    let created;
    try {
      created = await createPickupRequest(db, req.user.id, parsed.fields, {
        env,
        adapter: req.pickupPartner,
        idempotency: idempotencyCtx,
      });
    } catch (err) {
      if (err?.code === 'IDEMPOTENCY_COMMIT_FAILED') {
        if (idempotencyCtx) idempotencyCtx.preserveReservation = true;
        return res.status(409).json({
          ok: false,
          code: 'IDEMPOTENCY_IN_PROGRESS',
          error: '동일한 요청을 처리 중입니다. 잠시 후 다시 확인해 주세요.',
          errorEn: 'This request is already being processed. Please try again shortly.',
        });
      }
      if (err?.code === 'PICKUP_ENCRYPTION_UNAVAILABLE') {
        return res.status(503).json({
          ok: false,
          code: 'PICKUP_ENCRYPTION_UNAVAILABLE',
          error: '암호화 설정이 완료되지 않아 방문수거 요청을 저장할 수 없습니다.',
        });
      }
      if (err?.code === 'PICKUP_PARTNER_UNAVAILABLE') {
        return res.status(503).json({
          ok: false,
          code: 'PICKUP_PARTNER_UNAVAILABLE',
          error: err.message || '방문수거 파트너 연동이 아직 준비되지 않았습니다.',
        });
      }
      throw err;
    }
    if (!created.ok) {
      return res.status(created.status || PICKUP_CONSENT_REQUIRED_STATUS).json({
        ok: false,
        code: created.code || PICKUP_CONSENT_REQUIRED_CODE,
        error: created.error,
        ...(created.currentVersion ? { currentVersion: created.currentVersion } : {}),
      });
    }
    if (idempotencyCtx) {
      idempotencyCtx.persistedInTx = true;
    }
    const row = await getOwnedPickupRequestRow(db, req.user.id, created.id);
    return res.status(201).json({
      ok: true,
      request: await resolvePickupRequestWithPartnerStatus(db, row, req.user.id, req.pickupPartner, { env }),
    });
  });

  router.get('/pickup/requests/:id', ...partnerBase, validateId, async (req, res) => {
    const row = await getOwnedPickupRequestRow(db, req.user.id, req.params.id);
    if (!row) return res.status(404).json({ ok: false, error: '방문수거 요청을 찾을 수 없습니다.' });
    return res.json({
      ok: true,
      request: await resolvePickupRequestWithPartnerStatus(db, row, req.user.id, req.pickupPartner, { env }),
    });
  });

  router.patch('/pickup/requests/:id', ...partnerWrite, validateId, async (req, res) => {
    const current = await getOwnedPickupRequestRow(db, req.user.id, req.params.id);
    if (!current) {
      return res.status(404).json({ ok: false, error: '방문수거 요청을 찾을 수 없습니다.' });
    }
    const parsed = normalizePickupRequestInput(req.body, { partial: true });
    if (!parsed.ok) {
      return res.status(400).json({ ok: false, code: parsed.code, error: parsed.error });
    }
    const fieldKeys = Object.keys(parsed.fields);
    if (fieldKeys.length === 0) {
      return res.status(400).json({
        ok: false,
        code: 'NO_UPDATABLE_FIELDS',
        error: '변경할 항목을 입력해 주세요.',
      });
    }
    const isPureCancel = fieldKeys.length === 1 && parsed.fields.status === 'cancelled';
    if (!isPureCancel) {
      const consented = await hasPickupConsent(db, req.user.id);
      if (!consented) {
        return res.status(PICKUP_CONSENT_REQUIRED_STATUS).json({
          ok: false,
          code: PICKUP_CONSENT_REQUIRED_CODE,
          error: '방문수거 개인정보 처리 동의가 필요합니다. 동의 후 다시 시도해 주세요.',
          currentVersion: PICKUP_CONSENT_VERSION,
        });
      }
    }
    let updated;
    try {
      updated = await updatePickupRequest(db, req.user.id, current, parsed.fields, {
        env,
        userRow: resolveEffectiveUserRow(req),
        adapter: req.pickupPartner,
      });
    } catch (err) {
      if (err?.code === 'PICKUP_ENCRYPTION_UNAVAILABLE') {
        return res.status(503).json({
          ok: false,
          code: 'PICKUP_ENCRYPTION_UNAVAILABLE',
          error: '암호화 설정이 완료되지 않아 방문수거 요청을 저장할 수 없습니다.',
        });
      }
      if (err?.code === 'PICKUP_PARTNER_UNAVAILABLE') {
        return res.status(503).json({
          ok: false,
          code: 'PICKUP_PARTNER_UNAVAILABLE',
          error: err.message || '방문수거 파트너 연동이 아직 준비되지 않았습니다.',
        });
      }
      throw err;
    }
    if (!updated.ok) {
      return res.status(updated.status || 409).json({
        ok: false,
        code: updated.code,
        error: updated.error,
        ...(updated.currentVersion ? { currentVersion: updated.currentVersion } : {}),
      });
    }
    const row = await getOwnedPickupRequestRow(db, req.user.id, req.params.id);
    return res.json({
      ok: true,
      request: await resolvePickupRequestWithPartnerStatus(db, row, req.user.id, req.pickupPartner, { env }),
    });
  });

  router.delete('/pickup/requests/:id', ...partnerWrite, validateId, async (req, res) => {
    const outcome = await deletePickupRequest(db, req.user.id, req.params.id, {
      env,
      adapter: req.pickupPartner,
    });
    if (!outcome.ok) {
      return res.status(outcome.status || 409).json({
        ok: false,
        ...(outcome.code ? { code: outcome.code } : {}),
        error: outcome.error || '방문수거 요청을 찾을 수 없습니다.',
      });
    }
    if (outcome.cancelled) {
      const row = await getOwnedPickupRequestRow(db, req.user.id, req.params.id);
      return res.json({
        ok: true,
        deleted: false,
        cancelled: true,
        request: await resolvePickupRequestWithPartnerStatus(db, row, req.user.id, req.pickupPartner, { env }),
      });
    }
    return res.json({ ok: true, deleted: true });
  });
}
