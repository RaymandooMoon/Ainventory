import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildWishlistClosetKey,
  generateInviteToken,
  hashInviteToken,
  isSharedClosetKey,
  isWishlistClosetKey,
  normalizeOwnershipScope,
  normalizeWishlistPriority,
  sanitizeClosetName,
  sanitizeInviteBasePath,
} from '../../server/closetService.js';
import { buildClosetInviteEmailPayload } from '../../server/closetInviteEmail.js';
import { buildInviteRoutePath, parseInviteTokenFromPath } from '../../src/utils/appRouter.ts';
import { buildInviteShareMessage } from '../../src/services/closetService.ts';

describe('Shared Closet & Private Wishlist Domain Unit Helpers', () => {
  it('generates deterministic per-user wishlist keys and classifies keys safely', () => {
    assert.equal(buildWishlistClosetKey(42), 'wishlist_u42');
    assert.equal(buildWishlistClosetKey(0), null);
    assert.equal(buildWishlistClosetKey(-5), null);

    assert.equal(isWishlistClosetKey('wishlist_u42'), true);
    assert.equal(isWishlistClosetKey('closet_ray'), false);
    assert.equal(isWishlistClosetKey('shared_abcd1234'), false);
    assert.equal(isSharedClosetKey('shared_abcd1234'), true);
    assert.equal(isSharedClosetKey('closet_ray'), false);
  });

  it('hashes invite tokens consistently without exposing raw tokens', () => {
    const { rawToken, tokenHash } = generateInviteToken();
    assert.ok(rawToken.length >= 24);
    assert.equal(tokenHash.length, 64);
    assert.notEqual(rawToken, tokenHash);
    assert.equal(hashInviteToken(rawToken), tokenHash);
  });

  it('normalizes ownership scopes, wishlist priorities, closet names, and base paths', () => {
    assert.equal(normalizeOwnershipScope('shared'), 'shared');
    assert.equal(normalizeOwnershipScope('invalid', 'personal'), 'personal');
    assert.equal(normalizeWishlistPriority('high'), 'high');
    assert.equal(normalizeWishlistPriority('unknown', 'medium'), 'medium');
    assert.equal(sanitizeClosetName('  우리\n옷장  '), '우리 옷장');
    assert.equal(sanitizeClosetName('   ', '기본 옷장'), '기본 옷장');
    assert.equal(sanitizeInviteBasePath('/app'), '/app');
    assert.equal(sanitizeInviteBasePath(''), '');
    assert.equal(sanitizeInviteBasePath('https://evil.com'), '/app');
  });

  it('parses and builds invite route paths cleanly across /app and root mounts', () => {
    const sampleToken = 'AbCdEfGhIjKlMnOpQrStUvWx1234';
    assert.equal(parseInviteTokenFromPath(`/invite/${sampleToken}`), sampleToken);
    assert.equal(parseInviteTokenFromPath(`/invite/${sampleToken}/`), sampleToken);
    assert.equal(parseInviteTokenFromPath('/invite/short'), null);
    assert.equal(parseInviteTokenFromPath('/closet'), null);

    assert.equal(buildInviteRoutePath(sampleToken, '/app'), `/app/invite/${sampleToken}`);
    assert.equal(buildInviteRoutePath(sampleToken, ''), `/invite/${sampleToken}`);
  });

  it('builds localized KO/EN invite email payloads and share messages without disallowed copy', () => {
    const koMail = buildClosetInviteEmailPayload({
      inviteeEmail: 'partner@example.com',
      inviterName: '레이먼드',
      closetName: '우리 옷장',
      mode: 'merge',
      inviteUrl: 'https://ainvtry.com/app/invite/testToken1234567890',
      lang: 'ko',
    });
    assert.match(koMail.subject, /레이먼드/);
    assert.match(koMail.html, /서로의 옷장 합치기/);
    assert.equal(koMail.html.includes('누끼'), false);
    assert.equal(koMail.html.includes('와이프'), false);

    const enMail = buildClosetInviteEmailPayload({
      inviteeEmail: 'partner@example.com',
      inviterName: 'Raymond',
      closetName: 'Our Closet',
      mode: 'invite',
      inviteUrl: 'https://ainvtry.com/app/invite/testToken1234567890',
      lang: 'en',
    });
    assert.match(enMail.subject, /Raymond/);
    assert.match(enMail.text, /Join shared closet/);

    const msgKo = buildInviteShareMessage({
      inviterName: '레이먼드',
      closetName: '우리 옷장',
      mode: 'merge',
      inviteUrl: 'https://ainvtry.com/app/invite/testToken1234567890',
      lang: 'ko',
    });
    assert.match(msgKo, /우리 옷장/);
    assert.match(msgKo, /https:\/\/ainvtry\.com\/app\/invite\/testToken1234567890/);
  });
});
