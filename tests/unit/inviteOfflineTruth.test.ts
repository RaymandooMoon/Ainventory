import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INVITE_ACCEPT_QUEUED_CODE,
  INVITE_PREVIEW_OFFLINE_CODE,
  InviteOfflineError,
  assertLiveInvitationAccept,
  assertLiveInvitationPreview,
} from '../../src/services/closetService.ts';

describe('invitation offline truth guards', () => {
  it('refuses cached or malformed invitation preview responses', () => {
    const cached = {
      ok: true,
      _fromOfflineCache: true,
      invitation: {
        valid: true,
        status: 'pending',
        emailMismatch: false,
        mode: 'invite',
        inviterName: '멤버',
        closetName: '우리 옷장',
        inviterItemCount: 3,
        myPersonalItemCount: 0,
        alreadyMember: false,
        isInviterSelf: false,
        expiresAt: '2027-01-01T00:00:00.000Z',
      },
    };

    for (const bad of [
      cached,
      { ok: true },
      { ok: true, invitation: null },
      { ok: true, invitation: [] },
      null,
    ]) {
      assert.throws(
        () => assertLiveInvitationPreview(bad),
        (err: unknown) =>
          err instanceof InviteOfflineError &&
          err.code === INVITE_PREVIEW_OFFLINE_CODE &&
          err.message === '연결을 확인한 뒤 초대 링크를 다시 열어 주세요.'
      );
    }
  });

  it('passes live invitation preview responses', () => {
    const normal = {
      ok: true,
      invitation: {
        valid: true,
        status: 'pending',
        emailMismatch: false,
        mode: 'invite',
        inviterName: '멤버',
        closetName: '우리 옷장',
        inviterItemCount: 2,
        myPersonalItemCount: 1,
        alreadyMember: false,
        isInviterSelf: false,
        expiresAt: '2027-01-01T00:00:00.000Z',
      },
    };
    const mismatch = {
      ok: true,
      invitation: { valid: true, status: 'pending', emailMismatch: true },
    };
    const revoked = {
      ok: true,
      invitation: { valid: false, status: 'revoked' },
    };

    assert.equal(assertLiveInvitationPreview(normal), normal);
    assert.equal(assertLiveInvitationPreview(mismatch), mismatch);
    assert.equal(assertLiveInvitationPreview(revoked), revoked);
  });

  it('refuses queued or incomplete invitation accept responses', () => {
    for (const bad of [
      { ok: true, offlineQueued: true },
      { ok: true, offlineQueued: true, closet: { closetKey: 'shared_1234' } },
      { ok: true },
      { ok: true, closet: {} },
      { ok: true, closet: { closetKey: '   ' } },
      null,
    ]) {
      assert.throws(
        () => assertLiveInvitationAccept(bad),
        (err: unknown) =>
          err instanceof InviteOfflineError &&
          err.code === INVITE_ACCEPT_QUEUED_CODE &&
          err.message === '서버에 닿지 않아 아직 수락되지 않았어요. 연결되면 다시 시도해요.'
      );
    }
  });

  it('passes live invitation accept responses with a closetKey', () => {
    const live = {
      ok: true,
      mode: 'invite',
      closet: {
        id: 1,
        closetKey: 'shared_abcd1234',
        closetType: 'shared',
        name: '우리 옷장',
      },
      mergedCount: 0,
      realClosets: [],
      wishlistCloset: {
        id: 2,
        closetKey: 'wishlist_u1',
        closetType: 'wishlist',
        name: '사고 싶은 옷',
        isPrivate: true,
        itemCount: 0,
        totalPrice: 0,
      },
    };

    assert.equal(assertLiveInvitationAccept(live), live);
  });
});
