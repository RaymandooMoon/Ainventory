/**
 * server/closetRoutes.js
 * ---------------------------------------------------------------------------
 * Express route handlers for Shared Closets, Email/Message Invitations,
 * Merge Flows, and Wishlist-to-Closet Promotion.
 */

import { sendClosetInviteEmail } from './closetInviteEmail.js';
import {
  INVITATION_TTL_DAYS,
  acceptClosetInvitation,
  createClosetInvitation,
  createSharedCloset,
  getUserClosetOverview,
  getInvitationPreviewByToken,
  leaveSharedCloset,
  promoteWishlistGarmentToCloset,
  removeClosetMember,
  renameClosetForMember,
  revokeClosetInvitation,
  sanitizeInviteBasePath,
} from './closetService.js';
import { resolvePublicOrigin } from './googleOAuthService.js';

export function mountClosetRoutes(router, deps) {
  const {
    db,
    outboxDir,
    requireStrictUserAuth,
    requirePermission,
    checkRateLimit,
    parseGarmentRow,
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
        return res.status(result.status).json({ error: result.error });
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
      const result = await leaveSharedCloset(
        db,
        req.userRow,
        String(req.params.closetKey || '').trim(),
        { reclaimOwnedItems }
      );
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      const overview = await getUserClosetOverview(db, req.userRow);
      res.json({ ok: true, reclaimedCount: result.reclaimedCount, ...overview });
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
      const overview = await getUserClosetOverview(db, req.userRow);
      res.json({ ok: true, reclaimedCount: result.reclaimedCount, ...overview });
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
        return res.status(created.status).json({ error: created.error });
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
        return res.status(accepted.status).json({ error: accepted.error });
      }

      const overview = await getUserClosetOverview(db, req.userRow);
      res.json({
        ok: true,
        mode: accepted.mode,
        closet: accepted.closet,
        mergedCount: accepted.mergedCount,
        ...overview,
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
        return res.status(result.status).json({ error: result.error });
      }
      const overview = await getUserClosetOverview(db, req.userRow);
      res.json({ ok: true, ...overview });
    }
  );

  // 10. Promote a private wishlist garment to a real personal or shared closet
  router.post(
    '/garments/:id/promote-to-closet',
    requireStrictUserAuth,
    requirePermission('closet:write'),
    async (req, res) => {
      const result = await promoteWishlistGarmentToCloset(
        db,
        req.userRow,
        Number(req.params.id),
        {
          targetClosetKey: req.body?.targetClosetKey || req.body?.target_closet_key,
          ownershipScope: req.body?.ownershipScope || req.body?.ownership_scope || 'personal',
          purchaseDate: req.body?.purchaseDate || req.body?.purchase_date || '',
          purchaseStore: req.body?.purchaseStore || req.body?.purchase_store || '',
        }
      );
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      res.json({
        ok: true,
        garment: parseGarmentRow(result.garment),
      });
    }
  );
}
