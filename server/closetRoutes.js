/**
 * server/closetRoutes.js
 * ---------------------------------------------------------------------------
 * Express route handlers for Shared Closets, Email/Message Invitations,
 * Merge Flows, and Wishlist-to-Closet Promotion.
 */

import { computeGarmentInventoryGrade } from '../src/shared/inventoryRarityEngine.js';
import { AI_CONSENT_REQUIRED_CODE } from './aiProcessingConsent.js';
import { sendClosetInviteEmail } from './closetInviteEmail.js';
import {
  INVITATION_TTL_DAYS,
  OUTFIT_MOVE_CHOICE_NEEDED_CODE,
  WISHLIST_PROMOTE_CONFLICT_CODE,
  WISHLIST_PROMOTE_CONFLICT_MESSAGE_KO,
  acceptClosetInvitation,
  buildWishlistClosetKey,
  createClosetInvitation,
  createSharedCloset,
  getAuthorizedClosetsForUser,
  getUserClosetOverview,
  getInvitationPreviewByToken,
  isAlreadyPromotedMemberGarment,
  isClosetAccessRevokedError,
  isWishlistClosetKey,
  leaveSharedCloset,
  promoteWishlistGarmentToCloset,
  removeClosetMember,
  renameClosetForMember,
  revokeClosetInvitation,
  sanitizeInviteBasePath,
} from './closetService.js';
import { resolvePublicOrigin } from './googleOAuthService.js';
import { enqueuePendingUploadUrls } from './pendingStorageDeletionService.js';
import { validateAndInspectReceipt } from './possessionAntiSpoofService.js';
import {
  computeBufferSha256,
  decodeImageDataUrl,
  getCategoryPriceBenchmarks,
  verifyAndConsumePossessionProof,
} from './possessionProofService.js';
import { awardProgressionXp, getProgressionSnapshot } from './progressionService.js';

export function mountClosetRoutes(router, deps) {
  const {
    db,
    outboxDir,
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    parseGarmentRow,
    saveDataUrlImage = null,
    inviteEmailSender = sendClosetInviteEmail,
  } = deps;

  // 1. Get authenticated user's closets (personal + shared) and private wishlist overview
  router.get('/closets', requireStrictUserAuth, async (req, res) => {
    const overview = await getUserClosetOverview(db, req.userRow);
    res.json({
      ok: true,
      ...overview,
    });
  });

  // 2. Create a new shared closet
  router.post(
    '/closets',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const rate = checkRateLimit(`closetcreate:${req.user.id}`, 10);
      if (!rate.allowed) {
        return res.status(429).json({
          error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
          code: 'RATE_LIMITED',
          retryAfterSec: rate.retryAfterSec,
        });
      }

      const created = await createSharedCloset(db, req.userRow, {
        name: req.body?.name,
      });
      const overview = await getUserClosetOverview(db, req.userRow);
      res.status(201).json({
        ok: true,
        closet: {
          id: Number(created.id),
          closetKey: created.closet_key,
          closetType: created.closet_type,
          name: created.name,
        },
        ...overview,
      });
    }
  );

  // 3. Rename a closet (member)
  router.patch(
    '/closets/:closetKey',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const result = await renameClosetForMember(
        db,
        req.user.id,
        String(req.params.closetKey || '').trim(),
        req.body?.name
      );
      if (!result.ok) {
        return res
          .status(result.status)
          .json({ error: result.error, ...(result.code ? { code: result.code } : {}) });
      }
      const overview = await getUserClosetOverview(db, req.userRow);
      res.json({ ok: true, closet: result.closet, ...overview });
    }
  );

  // 4. Leave a shared closet (with optional ownership reclamation)
  router.post(
    '/closets/:closetKey/leave',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const reclaimOwnedItems = req.body?.reclaimOwnedItems !== false;
      const expectedPlan =
        req.body && Object.prototype.hasOwnProperty.call(req.body, 'expectedPlan')
          ? req.body.expectedPlan
          : undefined;
      const result = await leaveSharedCloset(
        db,
        req.userRow,
        String(req.params.closetKey || '').trim(),
        { reclaimOwnedItems, expectedPlan }
      );
      if (!result.ok) {
        return res.status(result.status).json({
          error: result.error,
          ...(result.code ? { code: result.code } : {}),
          ...(result.errorEn ? { errorEn: result.errorEn } : {}),
        });
      }
      let overview = null;
      let refreshed = true;
      try {
        overview = await getUserClosetOverview(db, req.userRow);
      } catch {
        refreshed = false;
      }
      res.json({
        ok: true,
        refreshed,
        reclaimedCount: result.reclaimedCount,
        movedOthersCount: result.movedOthersCount,
        keptAsPersonal: Boolean(result.keptAsPersonal),
        destinationClosetKey: result.destinationClosetKey ?? null,
        ...(overview || {}),
      });
    }
  );

  // 5. Remove a member from a shared closet (owner only)
  router.delete(
    '/closets/:closetKey/members/:userId',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const result = await removeClosetMember(
        db,
        req.userRow,
        String(req.params.closetKey || '').trim(),
        Number(req.params.userId)
      );
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      let overview = null;
      let refreshed = true;
      try {
        overview = await getUserClosetOverview(db, req.userRow);
      } catch {
        refreshed = false;
      }
      res.json({ ok: true, refreshed, reclaimedCount: result.reclaimedCount, ...(overview || {}) });
    }
  );

  // 6. Issue a shared-closet invitation (email or message/link; invite or merge)
  router.post(
    '/closets/invitations',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const rate = checkRateLimit(`closetinvite:${req.user.id}`, 15);
      if (!rate.allowed) {
        return res.status(429).json({
          error: `초대 요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
          code: 'RATE_LIMITED',
          retryAfterSec: rate.retryAfterSec,
        });
      }

      const {
        closetKey,
        mode = 'invite',
        channel = 'link',
        inviteeEmail = '',
        sharedClosetName = '',
        lang = 'ko',
        basePath = '/app',
      } = req.body || {};

      const created = await createClosetInvitation(db, req.userRow, {
        closetKey,
        mode,
        channel,
        inviteeEmail,
        sharedClosetName,
      });
      if (!created.ok) {
        return res
          .status(created.status)
          .json({ error: created.error, ...(created.code ? { code: created.code } : {}) });
      }

      const origin = resolvePublicOrigin(req);
      const cleanBasePath = sanitizeInviteBasePath(basePath);
      const invitePath = `${cleanBasePath}/invite/${encodeURIComponent(created.rawToken)}`;
      const inviteUrl = `${origin}${invitePath}`;

      let emailDispatch = null;
      if (created.invitation.channel === 'email' && created.invitation.inviteeEmail) {
        emailDispatch = await inviteEmailSender(
          {
            inviteeEmail: created.invitation.inviteeEmail,
            inviterName: req.userRow.display_name || req.userRow.username,
            closetName: created.invitation.closetName,
            mode: created.invitation.mode,
            inviteUrl,
            expiresInDays: INVITATION_TTL_DAYS,
            lang: lang === 'en' ? 'en' : 'ko',
          },
          { outboxDir }
        );
      }

      const overview = await getUserClosetOverview(db, req.userRow);
      res.status(201).json({
        ok: true,
        invitation: created.invitation,
        inviteUrl,
        invitePath,
        delivery: emailDispatch ? emailDispatch.delivery : created.invitation.channel,
        emailSent: Boolean(emailDispatch?.sent),
        ...overview,
      });
    }
  );

  // 7. Public invitation preview (works both logged out and logged in)
  router.get('/closets/invitations/:token', async (req, res) => {
    const rate = checkRateLimit(`invitepreview:${req.ip || 'local'}`, 40);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
        code: 'RATE_LIMITED',
      });
    }

    const preview = await getInvitationPreviewByToken(
      db,
      req.params.token,
      req.userRow || null
    );
    if (!preview.ok) {
      return res.status(preview.status).json({
        error: preview.error,
        code: preview.code,
      });
    }
    res.json({ ok: true, invitation: preview.invitation });
  });

  // 8. Accept invitation (requires authenticated user; executes invite or merge transaction)
  router.post(
    '/closets/invitations/:token/accept',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const rate = checkRateLimit(`inviteaccept:${req.user.id}`, 10);
      if (!rate.allowed) {
        return res.status(429).json({
          error: `요청이 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
          code: 'RATE_LIMITED',
        });
      }

      const accepted = await acceptClosetInvitation(db, req.params.token, req.userRow);
      if (!accepted.ok) {
        return res
          .status(accepted.status)
          .json({ error: accepted.error, ...(accepted.code ? { code: accepted.code } : {}) });
      }

      let overview = null;
      let refreshed = true;
      try {
        overview = await getUserClosetOverview(db, req.userRow);
      } catch {
        refreshed = false;
      }
      res.json({
        ok: true,
        refreshed,
        mode: accepted.mode,
        closet: accepted.closet,
        mergedCount: accepted.mergedCount,
        ...(overview || {}),
      });
    }
  );

  // 9. Revoke a pending invitation
  router.delete(
    '/closets/invitations/:id',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const result = await revokeClosetInvitation(db, req.user.id, Number(req.params.id));
      if (!result.ok) {
        return res
          .status(result.status)
          .json({ error: result.error, ...(result.code ? { code: result.code } : {}) });
      }
      const overview = await getUserClosetOverview(db, req.userRow);
      res.json({ ok: true, ...overview });
    }
  );

  // 10. Promote a private wishlist garment to a real personal or shared closet
  // Requires either Live Camera possession proof (`captureProofToken`) or Purchase Receipt (`receipt_image_data`)
  router.post(
    '/garments/:id/promote-to-closet',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const garmentId = Number(req.params.id);
      if (!Number.isInteger(garmentId) || garmentId <= 0) {
        return res.status(400).json({ ok: false, code: 'INVALID_GARMENT_ID', error: '유효하지 않은 의류 ID입니다.' });
      }

      const myWishlistKey = buildWishlistClosetKey(req.user.id);
      const existingGarment = await db.prepare('SELECT * FROM garments WHERE id = ?').get(garmentId);
      if (!existingGarment) {
        return res.status(404).json({ ok: false, error: '아이템을 찾을 수 없습니다.' });
      }
      const auth = await getAuthorizedClosetsForUser(db, req.userRow);
      if (existingGarment.closet_owner !== myWishlistKey) {
        if (
          isAlreadyPromotedMemberGarment(
            existingGarment,
            req.user.id,
            myWishlistKey,
            auth.realClosets
          )
        ) {
          return res.status(409).json({
            ok: false,
            code: WISHLIST_PROMOTE_CONFLICT_CODE,
            error: WISHLIST_PROMOTE_CONFLICT_MESSAGE_KO,
          });
        }
        return res.status(400).json({ ok: false, error: '사고 싶은 옷에 담긴 아이템만 구매 완료로 옮길 수 있습니다.' });
      }

      const resolvedTarget = String(
        req.body?.targetClosetKey || req.body?.target_closet_key || req.userRow.default_closet || ''
      ).trim();
      if (
        !resolvedTarget ||
        resolvedTarget === 'sample' ||
        isWishlistClosetKey(resolvedTarget) ||
        !auth.realClosets.includes(resolvedTarget)
      ) {
        return res.status(403).json({ ok: false, error: '선택한 옷장에 옮길 권한이 없습니다.' });
      }

      const captureProofToken = String(req.body?.captureProofToken || '').trim();
      const rawReceiptData = String(req.body?.receipt_image_data || req.body?.receiptImageData || '').trim();
      const rawOriginalFront = String(
        req.body?.original_front_data || req.body?.originalFrontData || ''
      ).trim();

      if (!captureProofToken && !rawReceiptData) {
        return res.status(403).json({
          ok: false,
          code: 'OWNERSHIP_PROOF_REQUIRED',
          error:
            '위시리스트 아이템을 내 옷장으로 옮기려면 라이브 카메라 1회 실물 촬영 또는 구매 영수증 등록이 필요합니다.',
        });
      }

      let ownershipProof = null;
      let pendingProofConsume = null;
      const rawOutfitsToo = req.body?.outfitsToo;
      const outfitsToo = typeof rawOutfitsToo === 'boolean' ? rawOutfitsToo : undefined;
      let resolvedPurchaseDate = String(req.body?.purchaseDate || req.body?.purchase_date || '').trim();
      let resolvedPurchaseStore = String(req.body?.purchaseStore || req.body?.purchase_store || '').trim();
      let xpAward = null;
      let receiptConsentMissing = false;
      /** @type {'checked' | 'not_checked' | null} */
      let receiptCheck = null;
      /** @type {string[]} */
      const newlyUploadedUrls = [];
      let result;

      try {
        if (captureProofToken) {
          let expectedImageSha256 = null;
          if (rawOriginalFront && rawOriginalFront.startsWith('data:image/')) {
            const decoded = decodeImageDataUrl(rawOriginalFront);
            if (!decoded) {
              return res.status(422).json({
                ok: false,
                code: 'POSSESSION_PROOF_IMAGE_REQUIRED',
                error: '라이브 카메라 원본 이미지 형식이 올바르지 않습니다.',
              });
            }
            expectedImageSha256 = computeBufferSha256(decoded.buffer);
          }

          // Verify without consuming yet so a 409 outfit-move question does not burn the live token.
          let proof = await verifyAndConsumePossessionProof(db, {
            token: captureProofToken,
            userId: req.user.id,
            expectedPurpose: 'possession_verify',
            expectedGarmentId: garmentId,
            expectedImageSha256,
            consume: false,
          });
          if (!proof.ok && proof.code === 'POSSESSION_PROOF_PURPOSE_MISMATCH') {
            proof = await verifyAndConsumePossessionProof(db, {
              token: captureProofToken,
              userId: req.user.id,
              expectedPurpose: 'closet_register',
              expectedImageSha256,
              consume: false,
            });
          }
          if (!proof.ok) {
            return res.status(proof.status || 422).json(proof);
          }
          pendingProofConsume = {
            challengeId: proof.challengeId,
            imageSha256: proof.imageSha256,
          };

          let originalFrontUrl = null;
          if (rawOriginalFront && typeof saveDataUrlImage === 'function') {
            const savedOrig = await saveDataUrlImage(rawOriginalFront, resolvedTarget, '');
            if (savedOrig.ok && savedOrig.url) {
              originalFrontUrl = savedOrig.url;
              if (rawOriginalFront.startsWith('data:') && savedOrig.url.startsWith('/uploads/')) {
                newlyUploadedUrls.push(savedOrig.url);
              }
            }
          }

          const verifiedAt = new Date().toISOString();
          const closetGarments = await db
            .prepare('SELECT * FROM garments WHERE closet_owner = ?')
            .all(resolvedTarget);
          const benchmarks = await getCategoryPriceBenchmarks(db);
          const progression = await getProgressionSnapshot(db, req.user.id).catch(() => null);
          const grade = computeGarmentInventoryGrade(
            {
              ...existingGarment,
              possession_verified: 1,
              possession_proof_id: proof.challengeId,
              possession_verified_at: verifiedAt,
            },
            closetGarments,
            { benchmarks, activePerks: progression?.activePerks || {} }
          );

          ownershipProof = {
            method: 'live_camera',
            proofId: proof.challengeId,
            verifiedAt,
            originalFrontUrl,
            inventoryGrade: grade.tier,
          };
        } else {
          const receiptOutcome = await validateAndInspectReceipt({
            receiptImageData: rawReceiptData,
            purchaseStore: resolvedPurchaseStore,
            purchaseDate: resolvedPurchaseDate,
            db,
            userId: req.user?.id,
          });
          if (!receiptOutcome.ok) {
            return res.status(receiptOutcome.status || 400).json(receiptOutcome);
          }
          let receiptUrl = null;
          if (typeof saveDataUrlImage === 'function') {
            const savedReceipt = await saveDataUrlImage(rawReceiptData, resolvedTarget, '');
            if (!savedReceipt.ok || !savedReceipt.url) {
              return res
                .status(savedReceipt.status || 400)
                .json({ ok: false, error: savedReceipt.error || '영수증 이미지를 저장하지 못했습니다.' });
            }
            receiptUrl = savedReceipt.url;
            if (rawReceiptData.startsWith('data:') && savedReceipt.url.startsWith('/uploads/')) {
              newlyUploadedUrls.push(savedReceipt.url);
            }
          }
          if (!resolvedPurchaseStore && receiptOutcome.purchaseStore) {
            resolvedPurchaseStore = receiptOutcome.purchaseStore;
          }
          if (!resolvedPurchaseDate && receiptOutcome.purchaseDate) {
            resolvedPurchaseDate = receiptOutcome.purchaseDate;
          }
          receiptConsentMissing = receiptOutcome.meta?.inspectionMode === 'consent_missing';
          const receiptVerified =
            receiptOutcome.meta?.inspectionMode === 'gemini_vision' &&
            receiptOutcome.meta?.receiptVerified === true;
          receiptCheck = receiptVerified ? 'checked' : 'not_checked';
          ownershipProof = {
            method: receiptVerified ? 'receipt' : 'none',
            verifiedAt: receiptVerified ? new Date().toISOString() : null,
            receiptUrl,
            receiptMeta: receiptOutcome.meta || {},
          };
        }

        result = await promoteWishlistGarmentToCloset(
          db,
          req.userRow,
          garmentId,
          {
            targetClosetKey: resolvedTarget,
            ownershipScope: req.body?.ownershipScope || req.body?.ownership_scope || 'personal',
            purchaseDate: resolvedPurchaseDate,
            purchaseStore: resolvedPurchaseStore,
            ownershipProof,
            storedPhotoUrls: [ownershipProof?.originalFrontUrl, ownershipProof?.receiptUrl].filter(
              (url) => url && !newlyUploadedUrls.includes(url)
            ),
            outfitsToo,
            pendingProofConsume,
          }
        );
      } catch (err) {
        await enqueuePendingUploadUrls(db, newlyUploadedUrls);
        if (isClosetAccessRevokedError(err)) {
          return res.status(403).json({ error: err.message, code: err.code });
        }
        throw err;
      }
      if (!result.ok) {
        await enqueuePendingUploadUrls(db, newlyUploadedUrls);
        return res.status(result.status).json({
          error: result.error,
          ...(result.code ? { code: result.code } : {}),
          ...(result.code === OUTFIT_MOVE_CHOICE_NEEDED_CODE
            ? {
                outfitCount: result.outfitCount,
                outfitTitles: result.outfitTitles,
                privateItemCount: result.privateItemCount,
              }
            : {}),
        });
      }

      if (ownershipProof?.method === 'live_camera') {
        try {
          xpAward = await awardProgressionXp(db, {
            userId: req.user.id,
            actionType: 'possession_verify',
            eventKey: `possession_verify:${req.user.id}:${garmentId}`,
            meta: { garmentId, source: 'wishlist_promote_live_camera' },
          });
        } catch {
          xpAward = null;
        }
      }

      res.json({
        ok: true,
        garment: parseGarmentRow(result.garment),
        ownershipProofMethod: ownershipProof.method,
        ...(receiptCheck ? { receiptCheck } : {}),
        ...(receiptConsentMissing
          ? {
              inspectionMode: 'consent_missing',
              aiSkippedReason: AI_CONSENT_REQUIRED_CODE,
            }
          : {}),
        ...(xpAward ? { xpAward } : {}),
      });
    }
  );
}
