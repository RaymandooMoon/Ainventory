/**
 * server/phase1Router.js
 * ---------------------------------------------------------------------------
 * Modular Express route registration for Premium Main Update Phase 1:
 *  - Live Camera Proof of Physical Possession (`/api/capture-proof/*`,
 *    `POST /api/garments/:id/verify-possession`)
 *  - Inflation-Proof Inventory Rarity Benchmarks (`GET /api/inventory/benchmarks`)
 *  - Diablo II-style Atelier Level-Up & 3-Branch Skill Tree (`/api/progression*`)
 */

import { computeGarmentInventoryGrade } from '../src/shared/inventoryRarityEngine.js';
import {
  createGarmentMovedRetryError,
  getAuthorizedClosetsForUser,
  isClosetAccessRevokedError,
  isGarmentWriteConflictError,
  isWishlistClosetKey,
  withGarmentWrite,
} from './closetService.js';
import {
  AI_CONSENT_REQUIRED_CODE,
  AI_CONSENT_REQUIRED_STATUS,
  buildAiConsentRequiredBody,
  hasLiveAiProcessingConsent,
} from './aiProcessingConsent.js';
import { SITE_DEMO_ROLE_CODE } from './rbac.js';
import {
  getCategoryPriceBenchmarks,
  issueCaptureChallenge,
  verifyAndConsumePossessionProof,
  verifyCaptureProof,
} from './possessionProofService.js';
import {
  allocateSkillPoint,
  awardProgressionXp,
  getProgressionSnapshot,
  respecSkillPoints,
  setActiveAtelierTitle,
} from './progressionService.js';

export function registerPhase1Routes(
  router,
  {
    db,
    requireStrictUserAuth,
    requirePermission = (_perm) => (_req, _res, next) => next(),
    checkRateLimit = null,
    antiSpoofChecker = null,
    parseGarmentRow = (row) => row,
  }
) {
  const rejectSiteDemo = (req, res, next) => {
    if (req.user?.role === SITE_DEMO_ROLE_CODE) {
      return res.status(403).json({
        ok: false,
        code: 'SITE_DEMO_FORBIDDEN',
        error: '사이트 데모 계정에서는 이 기능을 사용할 수 없습니다. 회원 로그인 후 이용해 주세요.',
      });
    }
    return next();
  };

  const enforcePhase1RateLimit = (bucket, maxPerWindow) => (req, res, next) => {
    if (typeof checkRateLimit !== 'function') return next();
    const key = `phase1:${bucket}:${req.user?.id || req.ip || 'anon'}`;
    const result = checkRateLimit(key, maxPerWindow);
    if (!result.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: result.retryAfterSec,
        error: `요청이 너무 많습니다. ${result.retryAfterSec}초 후 다시 시도해 주세요.`,
      });
    }
    return next();
  };

  // 1. Issue ephemeral live-camera capture challenge (120s TTL)
  router.post(
    '/capture-proof/sessions',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforcePhase1RateLimit('capture_session', 25),
    async (req, res) => {
      const purpose = String(req.body?.purpose || 'closet_register').trim();
      const garmentId = req.body?.garmentId ?? req.body?.garment_id ?? null;
      const outcome = await issueCaptureChallenge(db, {
        userId: req.user.id,
        purpose,
        garmentId,
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(201).json(outcome);
    }
  );

  // 2. Verify live dual-frame camera burst & mint single-use `pop1` token
  router.post(
    '/capture-proof/verify',
    requireStrictUserAuth,
    rejectSiteDemo,
    async (req, res, next) => {
      if (!(await hasLiveAiProcessingConsent(db, req.user?.id))) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
      }
      return next();
    },
    enforcePhase1RateLimit('capture_verify', 25),
    async (req, res) => {
      const { challengeId, frameADataUrl, frameBDataUrl, cameraMeta, motionDelta, motionTelemetry } =
        req.body || {};
      let consentMissingDuringCheck = false;
      const consentedAntiSpoofChecker =
        typeof antiSpoofChecker === 'function'
          ? async (input) => {
              // Re-check live consent after challenge lookup and frame decoding.
              if (!(await hasLiveAiProcessingConsent(db, req.user?.id))) {
                consentMissingDuringCheck = true;
                return {
                  isSpoof: false,
                  reason: null,
                  signals: ['ai_consent_required'],
                  aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
                };
              }
              const verdict = await antiSpoofChecker({
                ...input,
                db,
                userId: req.user?.id,
              });
              if (verdict?.aiSkippedReason === AI_CONSENT_REQUIRED_CODE) {
                consentMissingDuringCheck = true;
              }
              return verdict;
            }
          : null;
      const outcome = await verifyCaptureProof(db, {
        userId: req.user.id,
        challengeId,
        frameADataUrl,
        frameBDataUrl,
        cameraMeta: cameraMeta && typeof cameraMeta === 'object' ? cameraMeta : {},
        motionDelta: motionDelta ?? null,
        motionTelemetry: motionTelemetry && typeof motionTelemetry === 'object' ? motionTelemetry : null,
        antiSpoofChecker: consentedAntiSpoofChecker,
      });
      if (consentMissingDuringCheck) {
        // Revert a challenge marked verified before the swallowed mid-check withdrawal signal.
        await db
          .prepare(
            "UPDATE capture_proof_challenges SET status = 'issued', image_sha256 = NULL, liveness_score = NULL WHERE challenge_id = ? AND user_id = ? AND status = 'verified'"
          )
          .run(String(challengeId || '').trim(), req.user.id)
          .catch(() => {});
        res.setHeader('Cache-Control', 'no-store');
        return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
      }
      if (!outcome.ok) {
        return res.status(outcome.status || 422).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(outcome);
    }
  );

  // 3. Verify physical possession for an existing (legacy or official-image) garment via live camera
  router.post(
    '/garments/:id/verify-possession',
    requireStrictUserAuth,
    rejectSiteDemo,
    requirePermission('closet:write'),
    enforcePhase1RateLimit('verify_possession', 25),
    async (req, res) => {
      const garmentId = Number(req.params.id);
      if (!Number.isInteger(garmentId) || garmentId <= 0) {
        return res.status(400).json({ ok: false, code: 'INVALID_GARMENT_ID', error: '유효하지 않은 의류 ID입니다.' });
      }

      const garment = await db.prepare('SELECT * FROM garments WHERE id = ?').get(garmentId);
      if (!garment) {
        return res.status(404).json({ ok: false, code: 'GARMENT_NOT_FOUND', error: '의류를 찾을 수 없습니다.' });
      }

      const closetAuth = await getAuthorizedClosetsForUser(db, req.user, req.user.role);
      if (!closetAuth.allWritable.includes(String(garment.closet_owner))) {
        return res.status(403).json({ ok: false, code: 'FORBIDDEN', error: '이 의류의 실물 인증 권한이 없습니다.' });
      }
      if (isWishlistClosetKey(garment.closet_owner)) {
        return res.status(400).json({
          ok: false,
          code: 'WISHLIST_NOT_VERIFIABLE',
          error: '미보유 위시리스트 항목은 실물 인증 대상이 아닙니다.',
        });
      }

      const captureProofToken = String(req.body?.captureProofToken || '').trim();
      const verifiedAt = new Date().toISOString();
      const closetGarments = await db
        .prepare('SELECT * FROM garments WHERE closet_owner = ?')
        .all(garment.closet_owner);
      const benchmarks = await getCategoryPriceBenchmarks(db);
      const progression = await getProgressionSnapshot(db, req.user.id);

      let verifyOutcome;
      try {
        verifyOutcome = await withGarmentWrite(
          db,
          req,
          garmentId,
          async (conn, freshGarment, freshCloset) => {
            if (isWishlistClosetKey(freshCloset)) {
              return {
                ok: false,
                status: 400,
                code: 'WISHLIST_NOT_VERIFIABLE',
                error: '미보유 위시리스트 항목은 실물 인증 대상이 아닙니다.',
              };
            }
            const proof = await verifyAndConsumePossessionProof(conn, {
              token: captureProofToken,
              userId: req.user.id,
              expectedPurpose: 'possession_verify',
              expectedGarmentId: garmentId,
            });
            if (!proof.ok) {
              return { ok: false, status: proof.status || 422, body: proof };
            }

            const targetClosetGarments =
              freshCloset === String(garment.closet_owner)
                ? closetGarments
                : await conn
                    .prepare('SELECT * FROM garments WHERE closet_owner = ?')
                    .all(freshCloset);
            const updatedCandidate = {
              ...freshGarment,
              possession_verified: 1,
              possession_proof_id: proof.challengeId,
              possession_verified_at: verifiedAt,
            };
            const grade = computeGarmentInventoryGrade(updatedCandidate, targetClosetGarments, {
              benchmarks,
              activePerks: progression.activePerks,
            });

            const updRes = await conn
              .prepare(
                `UPDATE garments
                 SET possession_verified = 1,
                     possession_proof_id = ?,
                     possession_verified_at = ?,
                     ownership_proof_method = 'live_camera',
                     inventory_grade = ?
                 WHERE id = ? AND closet_owner = ?`
              )
              .run(proof.challengeId, verifiedAt, grade.tier, garmentId, freshCloset);
            if (Number(updRes?.changes || 0) === 0) {
              throw createGarmentMovedRetryError();
            }

            const refreshedGarment = await conn
              .prepare('SELECT * FROM garments WHERE id = ? AND closet_owner = ?')
              .get(garmentId, freshCloset);

            return { ok: true, grade, refreshedGarment };
          },
          { need: 'editor' }
        );
      } catch (err) {
        if (isClosetAccessRevokedError(err)) {
          return res.status(403).json({ ok: false, code: err.code, error: err.message });
        }
        if (isGarmentWriteConflictError(err)) {
          return res.status(409).json({ ok: false, code: err.code, error: err.message });
        }
        throw err;
      }
      if (verifyOutcome.notFound) {
        return res.status(404).json({ ok: false, code: 'GARMENT_NOT_FOUND', error: '의류를 찾을 수 없습니다.' });
      }
      if (!verifyOutcome.value.ok) {
        return res
          .status(verifyOutcome.value.status || 422)
          .json(
            verifyOutcome.value.body || {
              ok: false,
              code: verifyOutcome.value.code,
              error: verifyOutcome.value.error,
            }
          );
      }
      const { grade, refreshedGarment } = verifyOutcome.value;

      const xpOutcome = await awardProgressionXp(db, {
        userId: req.user.id,
        actionType: 'possession_verify',
        eventKey: `possession_verify:${req.user.id}:${garmentId}`,
        meta: { garmentId, grade: grade.tier },
      });

      const refreshedProgression = await getProgressionSnapshot(db, req.user.id);

      return res.status(200).json({
        ok: true,
        garment: parseGarmentRow(refreshedGarment),
        rarity: grade,
        xpAward: xpOutcome,
        progression: refreshedProgression,
      });
    }
  );

  // 4. Dynamic category-relative price percentile benchmarks (inflation-proof rarity reference)
  router.get('/inventory/benchmarks', async (_req, res) => {
    const benchmarks = await getCategoryPriceBenchmarks(db);
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({ ok: true, benchmarks });
  });

  // 5. Atelier Level-Up & 3-Branch Skill Tree endpoints
  router.get('/progression', requireStrictUserAuth, rejectSiteDemo, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const progression = await getProgressionSnapshot(db, req.user.id);
    return res.json({ ok: true, progression });
  });

  router.post(
    '/progression/skills/allocate',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforcePhase1RateLimit('progression_write', 30),
    async (req, res) => {
      const skillId = String(req.body?.skillId || '').trim();
      const outcome = await allocateSkillPoint(db, { userId: req.user.id, skillId });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      return res.status(200).json(outcome);
    }
  );

  router.post(
    '/progression/skills/respec',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforcePhase1RateLimit('progression_write', 15),
    async (req, res) => {
      const outcome = await respecSkillPoints(db, { userId: req.user.id });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      return res.status(200).json(outcome);
    }
  );

  router.patch(
    '/progression/title',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforcePhase1RateLimit('progression_write', 30),
    async (req, res) => {
      const titleId = String(req.body?.titleId || '').trim();
      const outcome = await setActiveAtelierTitle(db, { userId: req.user.id, titleId });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      return res.status(200).json(outcome);
    }
  );
}
