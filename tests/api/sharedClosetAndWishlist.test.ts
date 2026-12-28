import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-shared-closet-test-'));
const isolatedDbPath = path.join(tmpDir, 'test-shared-closet.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  displayName: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

describe('Shared Closet (Invite + Merge) & Private 1-Per-User Wishlist API', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const dispatchedEmails: Array<Record<string, unknown>> = [];

  async function registerEmailUser(
    email: string,
    displayName: string,
    password = 'Password123!'
  ): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; devCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');
    assert.ok(code.length >= 4, 'Expected dev OTP code in test environment');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password,
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: {
        id: number;
        email: string;
        displayName: string;
        defaultCloset: string;
        wishlistClosetKey: string;
      };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      displayName: regBody.user.displayName,
      defaultCloset: regBody.user.defaultCloset,
      wishlistClosetKey: regBody.user.wishlistClosetKey,
    };
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ) {
    const res = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        closet_owner: closetOwner,
        name,
        category: 'outer',
        subcategory: 'coat',
        color_name: '차콜',
        color_hex: '#2F3136',
        brand: 'LEMAIRE',
        price: 500000,
        image_data: TINY_PNG_DATA_URL,
        ...extra,
      }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use(
      '/api',
      createApiRouter({
        inviteEmailSender: async (params: Record<string, unknown>) => {
          dispatchedEmails.push(params);
          return { sent: true, configured: true, delivery: 'email', outboxFile: null };
        },
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('provisions 1 private wishlist per user, blocks cross-user wishlist access, and excludes wishlist from analytics & wear logs', async () => {
    const husband = await registerEmailUser('husband_iso@example.com', '레이먼드');
    const wife = await registerEmailUser('wife_iso@example.com', '지민');

    assert.ok(husband.wishlistClosetKey.startsWith('wishlist_u'));
    assert.ok(wife.wishlistClosetKey.startsWith('wishlist_u'));
    assert.notEqual(husband.wishlistClosetKey, wife.wishlistClosetKey);

    // Husband adds a wishlist item
    const wishCreated = await createGarment(
      husband.token,
      husband.wishlistClosetKey,
      '트위드 크롭 블루종',
      {
        wishlist_url: 'https://example.com/item/101',
        wishlist_priority: 'high',
        price: 890000,
      }
    );
    assert.equal(wishCreated.status, 201);
    const wishGarment = wishCreated.body.garment as Record<string, unknown>;
    assert.equal(wishGarment.is_wishlist, true);
    assert.equal(wishGarment.status, 'wishlist');
    assert.equal(wishGarment.wishlist_url, 'https://example.com/item/101');
    assert.equal(wishGarment.wishlist_priority, 'high');

    // Wife cannot read or write Husband's private wishlist
    const spyRead = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(husband.wishlistClosetKey)}`,
      { headers: { Authorization: `Bearer ${wife.token}` } }
    );
    assert.equal(spyRead.status, 403);

    const spyWrite = await createGarment(wife.token, husband.wishlistClosetKey, '무단 추가');
    assert.equal(spyWrite.status, 403);

    // Cannot share a private wishlist closet
    const shareWishRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${husband.token}`,
      },
      body: JSON.stringify({
        closetKey: husband.wishlistClosetKey,
        mode: 'invite',
        channel: 'link',
      }),
    });
    assert.equal(shareWishRes.status, 400);

    // Cannot log wear count or calendar or analytics directly on wishlist
    const wearWish = await fetch(`${baseUrl}/api/garments/${wishGarment.id}/wear`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${husband.token}` },
    });
    assert.equal(wearWish.status, 400);

    const analyticsWish = await fetch(
      `${baseUrl}/api/analytics?closet=${encodeURIComponent(husband.wishlistClosetKey)}`,
      { headers: { Authorization: `Bearer ${husband.token}` } }
    );
    assert.equal(analyticsWish.status, 400);
  });

  it('supports Mode 1 (invite via email) with unauthenticated preview, signup, acceptance, and wishlist outfit privacy', async () => {
    const owner = await registerEmailUser('owner_inv@example.com', '민수');
    const ownCoat = await createGarment(owner.token, owner.defaultCloset, '네이비 발마칸 코트');
    assert.equal(ownCoat.status, 201);
    const ownCoatId = Number((ownCoat.body.garment as Record<string, unknown>).id);

    const ownWish = await createGarment(owner.token, owner.wishlistClosetKey, '사고 싶은 부츠', {
      category: 'shoes',
      subcategory: 'boots',
    });
    assert.equal(ownWish.status, 201);
    const ownWishId = Number((ownWish.body.garment as Record<string, unknown>).id);

    // Issue email invite
    const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closetKey: owner.defaultCloset,
        mode: 'invite',
        channel: 'email',
        inviteeEmail: 'partner_inv@example.com',
        lang: 'ko',
      }),
    });
    assert.equal(invRes.status, 201);
    const invBody = (await invRes.json()) as {
      inviteUrl: string;
      emailSent: boolean;
      invitation: { id: number; mode: string };
    };
    assert.equal(invBody.emailSent, true);
    assert.equal(dispatchedEmails.length, 1);
    const token = invBody.inviteUrl.split('/invite/')[1];
    assert.ok(token && token.length > 20);

    // Unauthenticated preview works before signup
    const previewRes = await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}`);
    assert.equal(previewRes.status, 200);
    const previewBody = (await previewRes.json()) as {
      invitation: { valid: boolean; mode: string; inviterName: string; inviterItemCount: number };
    };
    assert.equal(previewBody.invitation.valid, true);
    assert.equal(previewBody.invitation.mode, 'invite');
    assert.equal(previewBody.invitation.inviterName, '민수');
    assert.equal(previewBody.invitation.inviterItemCount, 1);

    // Invitee signs up and accepts invitation
    const partner = await registerEmailUser('partner_inv@example.com', '서연');
    const acceptRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${partner.token}`,
        },
      }
    );
    assert.equal(acceptRes.status, 200);
    const acceptBody = (await acceptRes.json()) as {
      closet: { closetKey: string; closetType: string };
    };
    assert.equal(acceptBody.closet.closetKey, owner.defaultCloset);
    assert.equal(acceptBody.closet.closetType, 'shared');

    // Partner can read and add items in the shared closet
    const partnerRead = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${partner.token}` } }
    );
    assert.equal(partnerRead.status, 200);
    const partnerReadBody = (await partnerRead.json()) as {
      garments: Array<Record<string, unknown>>;
    };
    assert.equal(partnerReadBody.garments.length, 1);
    assert.equal(partnerReadBody.garments[0].owner_user_id, owner.id);

    const partnerAdd = await createGarment(partner.token, owner.defaultCloset, '캐시미어 스웨터', {
      category: 'top',
      subcategory: 'knit',
      ownership_scope: 'shared',
    });
    assert.equal(partnerAdd.status, 201);
    assert.equal((partnerAdd.body.garment as Record<string, unknown>).ownership_scope, 'shared');

    // Owner saves a mixed outfit (owned real item + private wishlist item)
    const mixOutfit = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closet_owner: owner.defaultCloset,
        title: '부츠 시뮬레이션 코디',
        item_ids: [ownCoatId, ownWishId],
      }),
    });
    assert.equal(mixOutfit.status, 201);
    const mixBody = (await mixOutfit.json()) as {
      includes_wishlist: boolean;
      closet_owner: string;
    };
    assert.equal(mixBody.includes_wishlist, true);
    assert.equal(mixBody.closet_owner, owner.wishlistClosetKey);

    // Partner does NOT see Owner's private wishlist outfit when reading shared closet outfits
    const partnerOutfits = await fetch(
      `${baseUrl}/api/outfits?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${partner.token}` } }
    );
    assert.equal(partnerOutfits.status, 200);
    const partnerOutfitsBody = (await partnerOutfits.json()) as {
      outfits: Array<{ title: string }>;
    };
    assert.equal(
      partnerOutfitsBody.outfits.some((o) => o.title === '부츠 시뮬레이션 코디'),
      false
    );

    // Token cannot be reused after acceptance
    const reuseRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${partner.token}`,
        },
      }
    );
    assert.equal(reuseRes.status, 409);
  });

  it('supports Mode 2 (merge two closets), preserves owner tags, supports personal calendar + leave reclamation, and promotes wishlist to shared closet', async () => {
    const husband = await registerEmailUser('husband_merge@example.com', '현우');
    const wife = await registerEmailUser('wife_merge@example.com', '수빈');

    const hItem = await createGarment(husband.token, husband.defaultCloset, '남편 울 코트');
    const wItem = await createGarment(wife.token, wife.defaultCloset, '아내 실크 블라우스', {
      category: 'top',
      subcategory: 'shirt',
    });
    assert.equal(hItem.status, 201);
    assert.equal(wItem.status, 201);
    const wItemId = Number((wItem.body.garment as Record<string, unknown>).id);

    // Husband creates a merge invite via message link
    const mergeInvRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${husband.token}`,
      },
      body: JSON.stringify({
        closetKey: husband.defaultCloset,
        mode: 'merge',
        channel: 'message',
        sharedClosetName: '우리 옷장',
      }),
    });
    assert.equal(mergeInvRes.status, 201);
    const mergeInvBody = (await mergeInvRes.json()) as { inviteUrl: string };
    const token = mergeInvBody.inviteUrl.split('/invite/')[1];

    // Wife accepts merge
    const acceptRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${wife.token}`,
        },
      }
    );
    assert.equal(acceptRes.status, 200);
    const acceptBody = (await acceptRes.json()) as {
      mergedCount: number;
      closet: { closetKey: string; name: string };
    };
    assert.equal(acceptBody.mergedCount, 2);
    assert.equal(acceptBody.closet.name, '우리 옷장');
    const sharedKey = acceptBody.closet.closetKey;
    assert.ok(sharedKey.startsWith('shared_'));

    // Both items now live in sharedKey with owner_user_id and owner_display_name preserved
    const sharedListRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(sharedKey)}&include_wishlist=1`,
      { headers: { Authorization: `Bearer ${husband.token}` } }
    );
    assert.equal(sharedListRes.status, 200);
    const sharedList = (await sharedListRes.json()) as {
      garments: Array<Record<string, unknown>>;
      wishlistGarments: Array<Record<string, unknown>>;
    };
    assert.equal(sharedList.garments.length, 2);
    const owners = new Set(sharedList.garments.map((g) => g.owner_user_id));
    assert.deepEqual(owners, new Set([husband.id, wife.id]));
    assert.ok(Array.isArray(sharedList.wishlistGarments));

    // Husband logs wearing an item from the shared closet on his PERSONAL calendar
    const calRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${husband.token}`,
      },
      body: JSON.stringify({
        closet_owner: husband.defaultCloset,
        item_ids: [wItemId],
        note: '공유 옷장 셔츠 착용',
      }),
    });
    assert.equal(calRes.status, 201);

    const calGetRes = await fetch(
      `${baseUrl}/api/calendar?closet=${encodeURIComponent(husband.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${husband.token}` } }
    );
    assert.equal(calGetRes.status, 200);
    const calGetBody = (await calGetRes.json()) as {
      logs: Array<{ items: Array<{ id: number }> }>;
    };
    assert.equal(calGetBody.logs[0].items[0].id, wItemId);

    // Husband adds a wishlist item and promotes it to the shared closet as a shared item
    const wishItemRes = await createGarment(
      husband.token,
      husband.wishlistClosetKey,
      '레더 토트백',
      { category: 'accessory', subcategory: 'bag', price: 650000 }
    );
    const wishId = Number((wishItemRes.body.garment as Record<string, unknown>).id);
    const blockedPromoteRes = await fetch(`${baseUrl}/api/garments/${wishId}/promote-to-closet`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${husband.token}`,
      },
      body: JSON.stringify({
        targetClosetKey: sharedKey,
        ownershipScope: 'shared',
        purchaseStore: '편집숍',
      }),
    });
    assert.equal(blockedPromoteRes.status, 403);

    const sampleReceiptPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWP4//9/AwgDACDrBvvdapRmAAAAAElFTkSuQmCC';
    const promoteRes = await fetch(`${baseUrl}/api/garments/${wishId}/promote-to-closet`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${husband.token}`,
      },
      body: JSON.stringify({
        targetClosetKey: sharedKey,
        ownershipScope: 'shared',
        purchaseStore: '편집숍',
        receiptImageData: sampleReceiptPng,
      }),
    });
    assert.equal(promoteRes.status, 200);
    const promoteBody = (await promoteRes.json()) as {
      garment: Record<string, unknown>;
      ownershipProofMethod?: string;
    };
    assert.equal(promoteBody.garment.closet_owner, sharedKey);
    assert.equal(promoteBody.garment.ownership_scope, 'shared');
    assert.equal(promoteBody.garment.is_wishlist, false);
    // No check of the receipt runs in this test, so it is kept as not checked.
    assert.equal(promoteBody.ownershipProofMethod, 'none');

    // Wife leaves the shared closet and reclaims her personal items back to her personal closet
    const leaveRes = await fetch(
      `${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${wife.token}`,
        },
        body: JSON.stringify({ reclaimOwnedItems: true }),
      }
    );
    assert.equal(leaveRes.status, 200);
    const leaveBody = (await leaveRes.json()) as { reclaimedCount: number };
    assert.equal(leaveBody.reclaimedCount, 1);

    // Wife's personal closet now has her reclaimed blouse back
    const wifePersonalRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(wife.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${wife.token}` } }
    );
    assert.equal(wifePersonalRes.status, 200);
    const wifePersonalBody = (await wifePersonalRes.json()) as {
      garments: Array<{ name: string }>;
    };
    assert.equal(wifePersonalBody.garments.length, 1);
    assert.equal(wifePersonalBody.garments[0].name, '아내 실크 블라우스');

    // Wife can no longer access the shared closet she left
    const wifeFormerShared = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(sharedKey)}`,
      { headers: { Authorization: `Bearer ${wife.token}` } }
    );
    assert.equal(wifeFormerShared.status, 403);
  });

  it('rejects DELETE /api/outfits/:id with 400 when id is not a positive safe integer', async () => {
    const owner = await registerEmailUser('outfit_id_check@example.com', '코디검증');
    for (const badId of ['abc', '0', '-1', '1.5', '9007199254740992', '0x10', '1e2']) {
      const res = await fetch(`${baseUrl}/api/outfits/${encodeURIComponent(badId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${owner.token}` },
      });
      assert.equal(res.status, 400, `expected 400 for id=${badId}`);
    }

    const missingRes = await fetch(`${baseUrl}/api/outfits/999999`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(missingRes.status, 404);

    const garment = await createGarment(owner.token, owner.defaultCloset, '네이비 자켓');
    assert.equal(garment.status, 201);
    const garmentId = Number((garment.body.garment as Record<string, unknown>).id);
    const createdOutfit = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closet_owner: owner.defaultCloset,
        title: '삭제 테스트 코디',
        item_ids: [garmentId],
      }),
    });
    assert.equal(createdOutfit.status, 201);
    const outfitId = Number(((await createdOutfit.json()) as { id: number }).id);
    const delRes = await fetch(`${baseUrl}/api/outfits/${outfitId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { ok: true });
  });

  it('hides unreadable garment ids in GET /api/outfits, reports missing_item_count, and keeps stored rows unchanged', async () => {
    const owner = await registerEmailUser('outfit_read_owner@example.com', '코디주인');
    const partner = await registerEmailUser('outfit_read_partner@example.com', '코디동료');

    const ownerCoat = await createGarment(owner.token, owner.defaultCloset, '주인 울 코트');
    const partnerBlouse = await createGarment(partner.token, partner.defaultCloset, '동료 셔츠', {
      category: 'top',
      subcategory: 'shirt',
    });
    assert.equal(ownerCoat.status, 201);
    assert.equal(partnerBlouse.status, 201);
    const ownerCoatId = Number((ownerCoat.body.garment as Record<string, unknown>).id);
    const partnerBlouseId = Number((partnerBlouse.body.garment as Record<string, unknown>).id);

    const mergeInvRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closetKey: owner.defaultCloset,
        mode: 'merge',
        channel: 'message',
        sharedClosetName: '코디 공유 옷장',
      }),
    });
    assert.equal(mergeInvRes.status, 201);
    const mergeInvBody = (await mergeInvRes.json()) as { inviteUrl: string };
    const token = mergeInvBody.inviteUrl.split('/invite/')[1];

    const acceptRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${partner.token}`,
        },
      }
    );
    assert.equal(acceptRes.status, 200);
    const acceptBody = (await acceptRes.json()) as { closet: { closetKey: string } };
    const sharedKey = acceptBody.closet.closetKey;

    const ownerPants = await createGarment(owner.token, sharedKey, '공유 슬랙스', {
      category: 'bottom',
      subcategory: 'slacks',
    });
    assert.equal(ownerPants.status, 201);
    const ownerPantsId = Number((ownerPants.body.garment as Record<string, unknown>).id);

    const createOutfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        closet_owner: sharedKey,
        title: '공유 출근 코디',
        item_ids: [ownerCoatId, partnerBlouseId, ownerPantsId],
      }),
    });
    assert.equal(createOutfitRes.status, 201);
    const outfitId = Number(((await createOutfitRes.json()) as { id: number }).id);

    const fetchOutfits = async () => {
      const res = await fetch(
        `${baseUrl}/api/outfits?closet=${encodeURIComponent(sharedKey)}`,
        { headers: { Authorization: `Bearer ${owner.token}` } }
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        outfits: Array<{
          id: number;
          item_ids: number[];
          items: Array<{ id: number }>;
          missing_item_count: number;
        }>;
      };
      const found = body.outfits.find((o) => Number(o.id) === outfitId);
      assert.ok(found, 'expected created outfit in GET /api/outfits');
      return found;
    };

    const readStoredIds = async () => {
      const row = (await dbMod.default
        .prepare('SELECT item_ids FROM outfits WHERE id = ?')
        .get(outfitId)) as { item_ids: string } | undefined;
      assert.ok(row);
      return JSON.parse(row.item_ids) as number[];
    };

    const beforeLeave = await fetchOutfits();
    assert.deepEqual(beforeLeave.item_ids, [ownerCoatId, partnerBlouseId, ownerPantsId]);
    assert.deepEqual(
      beforeLeave.items.map((item) => Number(item.id)),
      [ownerCoatId, partnerBlouseId, ownerPantsId]
    );
    assert.equal(beforeLeave.missing_item_count, 0);

    const leaveRes = await fetch(
      `${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${partner.token}`,
        },
        body: JSON.stringify({ reclaimOwnedItems: true }),
      }
    );
    assert.equal(leaveRes.status, 200);

    const afterLeave = await fetchOutfits();
    assert.deepEqual(afterLeave.item_ids, [ownerCoatId, ownerPantsId]);
    assert.deepEqual(
      afterLeave.items.map((item) => Number(item.id)),
      [ownerCoatId, ownerPantsId]
    );
    assert.equal(afterLeave.missing_item_count, 1);
    assert.deepEqual(await readStoredIds(), [ownerCoatId, partnerBlouseId, ownerPantsId]);

    const delRes = await fetch(`${baseUrl}/api/garments/${ownerPantsId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(delRes.status, 200);

    const afterDelete = await fetchOutfits();
    assert.deepEqual(afterDelete.item_ids, [ownerCoatId]);
    assert.deepEqual(
      afterDelete.items.map((item) => Number(item.id)),
      [ownerCoatId]
    );
    assert.equal(afterDelete.missing_item_count, 2);
    assert.deepEqual(await readStoredIds(), [ownerCoatId, partnerBlouseId, ownerPantsId]);
  });

  it('revokes a departing or removed member invitations permanently and revokes on accept when inviter loses right', async () => {
    const owner = await registerEmailUser('sc1_rev_owner@example.com', '방장');
    const memberA = await registerEmailUser('sc1_rev_mema@example.com', '멤버A');
    const inviteeX = await registerEmailUser('sc1_rev_invx@example.com', '초대대상X');

    const createSharedRes = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({ name: '초대회수 테스트 옷장' }),
    });
    assert.equal(createSharedRes.status, 201);
    const sharedKey = ((await createSharedRes.json()) as { closet: { closetKey: string } }).closet
      .closetKey;

    const issueInvite = async (token: string, closetKey = sharedKey) => {
      const res = await fetch(`${baseUrl}/api/closets/invitations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ closetKey, mode: 'invite', channel: 'link' }),
      });
      assert.equal(res.status, 201);
      const body = (await res.json()) as {
        inviteUrl: string;
        invitation: { id: number };
      };
      return {
        id: body.invitation.id,
        rawToken: body.inviteUrl.split('/invite/')[1],
      };
    };

    const acceptInvite = async (token: string, rawToken: string) =>
      fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(rawToken)}/accept`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

    const getInviteStatus = async (id: number) => {
      const row = (await dbMod.default
        .prepare('SELECT status FROM closet_invitations WHERE id = ?')
        .get(id)) as { status: string } | undefined;
      return row?.status;
    };

    // Owner invites Member A
    const joinA1 = await issueInvite(owner.token);
    assert.equal((await acceptInvite(memberA.token, joinA1.rawToken)).status, 200);

    // Member A creates invA1, then leaves -> invA1 must be revoked and stay dead after rejoining
    const invA1 = await issueInvite(memberA.token);
    const leaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberA.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true }),
    });
    assert.equal(leaveRes.status, 200);
    assert.equal(await getInviteStatus(invA1.id), 'revoked');

    const rejoinA1 = await issueInvite(owner.token);
    assert.equal((await acceptInvite(memberA.token, rejoinA1.rawToken)).status, 200);
    const previewA1 = (await (
      await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(invA1.rawToken)}`)
    ).json()) as { invitation: { valid: boolean; status: string } };
    assert.equal(previewA1.invitation.valid, false);
    assert.equal(previewA1.invitation.status, 'revoked');
    assert.equal((await acceptInvite(inviteeX.token, invA1.rawToken)).status, 409);

    // Member A creates invA2, then Owner removes Member A -> invA2 revoked and stays dead after rejoining
    const invA2 = await issueInvite(memberA.token);
    const removeRes = await fetch(
      `${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/members/${memberA.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${owner.token}` },
      }
    );
    assert.equal(removeRes.status, 200);
    assert.equal(await getInviteStatus(invA2.id), 'revoked');

    const rejoinA2 = await issueInvite(owner.token);
    assert.equal((await acceptInvite(memberA.token, rejoinA2.rawToken)).status, 200);
    assert.equal((await acceptInvite(inviteeX.token, invA2.rawToken)).status, 409);

    // Simulate inviter losing edit right without departure: preview stays read-only, accept revokes for good
    const invA3 = await issueInvite(memberA.token);
    const closetRow = (await dbMod.default
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(sharedKey)) as { id: number };
    await dbMod.default
      .prepare("UPDATE closet_members SET role = 'viewer' WHERE closet_id = ? AND user_id = ?")
      .run(closetRow.id, memberA.id);

    const previewA3 = (await (
      await fetch(`${baseUrl}/api/closets/invitations/${encodeURIComponent(invA3.rawToken)}`)
    ).json()) as { invitation: { valid: boolean; status: string } };
    assert.equal(previewA3.invitation.valid, false);
    assert.equal(previewA3.invitation.status, 'revoked');
    assert.equal(await getInviteStatus(invA3.id), 'pending');

    assert.equal((await acceptInvite(inviteeX.token, invA3.rawToken)).status, 409);
    assert.equal(await getInviteStatus(invA3.id), 'revoked');

    await dbMod.default
      .prepare("UPDATE closet_members SET role = 'editor' WHERE closet_id = ? AND user_id = ?")
      .run(closetRow.id, memberA.id);
    assert.equal((await acceptInvite(inviteeX.token, invA3.rawToken)).status, 409);
    assert.equal(await getInviteStatus(invA3.id), 'revoked');
  });
});
