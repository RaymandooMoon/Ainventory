import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildWishlistClosetKey,
  generateInviteToken,
  hashInviteToken,
  isSharedClosetKey,
  isWishlistClosetKey,
  leaveSharedCloset,
  normalizeOwnershipScope,
  normalizeWishlistPriority,
  sanitizeClosetName,
  sanitizeInviteBasePath,
} from '../../server/closetService.js';
import { buildClosetInviteEmailPayload } from '../../server/closetInviteEmail.js';
import { buildInviteRoutePath, parseInviteTokenFromPath } from '../../src/utils/appRouter.ts';
import {
  CLOSET_OFFLINE_CODE,
  INVITE_URL_MISSING_CODE,
  InviteOfflineError,
  buildInviteShareMessage,
  createClosetInvitationApi,
  leaveSharedClosetApi,
  removeClosetMemberApi,
  renameClosetApi,
  revokeClosetInvitationApi,
  shareInviteViaMessage,
} from '../../src/services/closetService.ts';
import { getQueuedMutationCount } from '../../src/utils/offlineSync.ts';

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

  it('reports copied and copy_failed accurately from shareInviteViaMessage', async () => {
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const withMockedClipboard = async (
      writeText: (text: string) => Promise<void>,
      run: () => Promise<void>
    ) => {
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)',
          clipboard: { writeText },
        },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'document', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      try {
        await run();
      } finally {
        if (prevNavigator) {
          Object.defineProperty(globalThis, 'navigator', prevNavigator);
        } else {
          Reflect.deleteProperty(globalThis, 'navigator');
        }
        if (prevDocument) {
          Object.defineProperty(globalThis, 'document', prevDocument);
        } else {
          Reflect.deleteProperty(globalThis, 'document');
        }
      }
    };

    const options = {
      inviterName: '초대한 사람',
      closetName: '우리 옷장',
      mode: 'invite' as const,
      inviteUrl: 'https://ainvtry.com/app/invite/testToken1234567890',
      lang: 'ko',
    };

    let copiedText = '';
    await withMockedClipboard(
      async (text) => {
        copiedText = text;
      },
      async () => {
        const result = await shareInviteViaMessage(options);
        assert.equal(result, 'copied');
      }
    );
    assert.equal(copiedText, buildInviteShareMessage(options));

    await withMockedClipboard(
      async () => {
        throw new Error('clipboard denied');
      },
      async () => {
        const result = await shareInviteViaMessage(options);
        assert.equal(result, 'copy_failed');
      }
    );
  });

  it('checks copy results and labels the rename input in SharedClosetModal', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/SharedClosetModal.tsx'),
      'utf8'
    );

    const shareStart = modalSrc.indexOf('const handleShareViaMessage = async () => {');
    const shareEnd = modalSrc.indexOf('const handleCopyInviteLink = async () => {', shareStart);
    assert.ok(shareStart > 0 && shareEnd > shareStart);
    const shareBlock = modalSrc.slice(shareStart, shareEnd);
    assert.equal(shareBlock.includes("outcome === 'copy_failed'"), true);
    assert.equal(
      shareBlock.includes('메시지 복사에 실패했어요. 아래 주소를 직접 복사해 주세요.'),
      true
    );
    assert.equal(shareBlock.includes('Copy failed. Copy the link shown below.'), true);
    assert.equal(shareBlock.includes("setGeneratedInviteUrl('')"), false);

    const linkCardStart = modalSrc.indexOf('{generatedInviteUrl && (');
    const linkCardEnd = modalSrc.indexOf('{errorMsg && (', linkCardStart);
    assert.ok(linkCardStart > 0 && linkCardEnd > linkCardStart);
    const linkCardBlock = modalSrc.slice(linkCardStart, linkCardEnd);
    assert.equal(
      linkCardBlock.includes('const copied = await copyTextToClipboard(generatedInviteUrl);'),
      true
    );
    assert.equal(
      linkCardBlock.includes('링크 복사에 실패했어요. 아래 주소를 직접 복사해 주세요.'),
      true
    );
    assert.equal(linkCardBlock.includes('Copy failed. Copy the link shown below.'), true);

    const renameStart = modalSrc.indexOf('{renameOpen && (');
    const renameEnd = modalSrc.indexOf('</form>', renameStart);
    assert.ok(renameStart > 0 && renameEnd > renameStart);
    const renameBlock = modalSrc.slice(renameStart, renameEnd);
    assert.equal(
      renameBlock.includes("aria-label={tx(lang, '새 옷장 이름', 'New closet name')}"),
      true
    );
  });

  it('tracks invite link channel so message sharing never reuses an email-only link', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/SharedClosetModal.tsx'),
      'utf8'
    );

    assert.match(modalSrc, /const \[generatedChannel, setGeneratedChannel\] = useState<'email' \| 'message' \| null>\(null\);/);
    assert.match(modalSrc, /channel:\s*'email'[\s\S]*?setGeneratedChannel\('email'\);/);
    assert.match(
      modalSrc,
      /if \(generatedInviteUrl && generatedMode === inviteMode && generatedChannel === 'message'\)/
    );
    assert.match(modalSrc, /channel:\s*'message'[\s\S]*?setGeneratedChannel\('message'\);/);
    assert.match(
      modalSrc,
      /inviteUrl:\s*generatedChannel === 'message' && generatedInviteUrl/
    );

    const linkCardStart = modalSrc.indexOf('{generatedInviteUrl && (');
    const linkCardEnd = modalSrc.indexOf('{errorMsg && (', linkCardStart);
    assert.ok(linkCardStart > 0 && linkCardEnd > linkCardStart);
    const linkCardBlock = modalSrc.slice(linkCardStart, linkCardEnd);
    assert.match(linkCardBlock, /generatedChannel === 'email'/);
    assert.match(linkCardBlock, /초대한 이메일 주소로만 사용할 수 있어요\./);
    assert.match(linkCardBlock, /This link only works for the invited email address\./);
    assert.equal(linkCardBlock.includes('inviteeEmail'), false);
  });

  it('keeps closet and invite mutations online-only and rejects missing inviteUrl without queueing', async () => {
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const restore = () => {
      if (prevNavigator) {
        Object.defineProperty(globalThis, 'navigator', prevNavigator);
      } else {
        Reflect.deleteProperty(globalThis, 'navigator');
      }
      if (prevFetch) {
        Object.defineProperty(globalThis, 'fetch', prevFetch);
      } else {
        Reflect.deleteProperty(globalThis, 'fetch');
      }
    };

    try {
      let fetchCalls = 0;
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: false },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'fetch', {
        value: async () => {
          fetchCalls += 1;
          throw new Error('should not be called offline');
        },
        configurable: true,
        writable: true,
      });

      const ops: Array<() => Promise<unknown>> = [
        () =>
          createClosetInvitationApi({
            closetKey: 'shared_test1',
            mode: 'invite',
            channel: 'email',
            inviteeEmail: 'friend@example.com',
          }),
        () => revokeClosetInvitationApi(10),
        () => removeClosetMemberApi('shared_test1', 2),
        () => renameClosetApi('shared_test1', '새 옷장'),
        () => leaveSharedClosetApi('shared_test1'),
      ];
      for (const run of ops) {
        await assert.rejects(
          run,
          (err: unknown) => err instanceof InviteOfflineError && err.code === CLOSET_OFFLINE_CODE
        );
      }
      assert.equal(fetchCalls, 0);
      assert.equal(await getQueuedMutationCount(), 0);

      // Network failure while online must not fall back to the offline queue.
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'fetch', {
        value: async () => {
          fetchCalls += 1;
          throw new TypeError('network down');
        },
        configurable: true,
        writable: true,
      });
      await assert.rejects(
        () =>
          createClosetInvitationApi({
            closetKey: 'shared_test1',
            mode: 'invite',
            channel: 'email',
            inviteeEmail: 'friend@example.com',
          }),
        (err: unknown) => err instanceof InviteOfflineError && err.code === CLOSET_OFFLINE_CODE
      );
      assert.equal(fetchCalls, 1);
      assert.equal(await getQueuedMutationCount(), 0);

      // 201 responses with offlineQueued or missing/blank inviteUrl must not report success.
      const badPayloads = [
        { ok: true, offlineQueued: true },
        { ok: true },
        { ok: true, inviteUrl: '   ' },
      ];
      for (const payload of badPayloads) {
        Object.defineProperty(globalThis, 'fetch', {
          value: async () =>
            new Response(JSON.stringify(payload), {
              status: 201,
              headers: { 'content-type': 'application/json' },
            }),
          configurable: true,
          writable: true,
        });
        await assert.rejects(
          () =>
            createClosetInvitationApi({
              closetKey: 'shared_test1',
              mode: 'invite',
              channel: 'email',
              inviteeEmail: 'friend@example.com',
            }),
          (err: unknown) =>
            err instanceof InviteOfflineError &&
            (payload.offlineQueued
              ? err.code === CLOSET_OFFLINE_CODE
              : err.code === INVITE_URL_MISSING_CODE)
        );
      }

      // Valid live inviteUrl resolves normally.
      Object.defineProperty(globalThis, 'fetch', {
        value: async () =>
          new Response(
            JSON.stringify({ ok: true, inviteUrl: 'https://ainvtry.com/app/invite/liveToken123456' }),
            {
              status: 201,
              headers: { 'content-type': 'application/json' },
            }
          ),
        configurable: true,
        writable: true,
      });
      const created = await createClosetInvitationApi({
        closetKey: 'shared_test1',
        mode: 'invite',
        channel: 'email',
        inviteeEmail: 'friend@example.com',
      });
      assert.equal(created.inviteUrl, 'https://ainvtry.com/app/invite/liveToken123456');
    } finally {
      restore();
    }
  });

  it('guards SharedClosetModal against double-tapping share and missing inviteUrl', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/SharedClosetModal.tsx'),
      'utf8'
    );

    assert.match(modalSrc, /const inviteRequestInFlightRef = useRef\(false\);/);

    const emailStart = modalSrc.indexOf('const handleSendEmailInvite = async');
    const emailEnd = modalSrc.indexOf('const ensureMessageInviteUrl = async', emailStart);
    assert.ok(emailStart > 0 && emailEnd > emailStart);
    const emailBlock = modalSrc.slice(emailStart, emailEnd);
    assert.ok(emailBlock.indexOf('inviteRequestInFlightRef.current = true;') < emailBlock.indexOf('await createClosetInvitationApi'));
    assert.ok(emailBlock.indexOf('!inviteUrl') < emailBlock.indexOf("setInviteeEmail('')"));
    assert.match(emailBlock, /초대 링크를 만들지 못했어요\. 다시 시도해 주세요\./);
    assert.match(emailBlock, /Could not create invite link\. Please try again\./);
    assert.match(emailBlock, /finally\s*\{\s*inviteRequestInFlightRef\.current = false;/);

    const ensureStart = modalSrc.indexOf('const ensureMessageInviteUrl = async');
    const ensureEnd = modalSrc.indexOf('const handleShareViaMessage = async', ensureStart);
    assert.ok(ensureStart > 0 && ensureEnd > ensureStart);
    const ensureBlock = modalSrc.slice(ensureStart, ensureEnd);
    assert.ok(
      ensureBlock.indexOf('if (inviteRequestInFlightRef.current) return null;') <
        ensureBlock.indexOf('inviteRequestInFlightRef.current = true;')
    );
    assert.ok(
      ensureBlock.indexOf('inviteRequestInFlightRef.current = true;') <
        ensureBlock.indexOf('await createClosetInvitationApi')
    );
    assert.match(ensureBlock, /finally\s*\{\s*inviteRequestInFlightRef\.current = false;/);

    const shareStart = modalSrc.indexOf('const handleShareViaMessage = async');
    const shareEnd = modalSrc.indexOf('const handleCopyInviteLink = async', shareStart);
    assert.ok(shareStart > 0 && shareEnd > shareStart);
    const shareBlock = modalSrc.slice(shareStart, shareEnd);
    assert.ok(
      shareBlock.indexOf('if (inviteRequestInFlightRef.current) return;') <
        shareBlock.indexOf('await ensureMessageInviteUrl()')
    );
  });

  it('rejects non-JSON 200 and missing overview fields for cancel, rename, remove member, and leave', async () => {
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
    const restore = () => {
      if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
      else Reflect.deleteProperty(globalThis, 'navigator');
      if (prevFetch) Object.defineProperty(globalThis, 'fetch', prevFetch);
      else Reflect.deleteProperty(globalThis, 'fetch');
    };

    const validOverview = {
      ok: true,
      reclaimedCount: 1,
      realClosets: [],
      wishlistCloset: {
        id: 1,
        closetKey: 'wishlist_u1',
        closetType: 'wishlist',
        name: '사고 싶은 옷',
        isPrivate: true,
        itemCount: 0,
        totalPrice: 0,
      },
    };

    try {
      Object.defineProperty(globalThis, 'navigator', {
        value: { onLine: true },
        configurable: true,
        writable: true,
      });

      const ops: Array<() => Promise<unknown>> = [
        () => revokeClosetInvitationApi(10),
        () => renameClosetApi('shared_test1', '새 옷장'),
        () => removeClosetMemberApi('shared_test1', 2),
        () => leaveSharedClosetApi('shared_test1'),
      ];

      for (const bodyText of [
        'not valid json',
        JSON.stringify({ ok: true }),
        JSON.stringify({ ok: true, realClosets: [], wishlistCloset: { id: 1 } }),
      ]) {
        Object.defineProperty(globalThis, 'fetch', {
          value: async () =>
            new Response(bodyText, {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          configurable: true,
          writable: true,
        });
        for (const run of ops) {
          await assert.rejects(
            run,
            (err: unknown) => err instanceof InviteOfflineError && err.code === CLOSET_OFFLINE_CODE
          );
        }
      }

      // leave and removeMember require a non-negative integer reclaimedCount.
      Object.defineProperty(globalThis, 'fetch', {
        value: async () =>
          new Response(JSON.stringify({ ...validOverview, reclaimedCount: undefined }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        configurable: true,
        writable: true,
      });
      await assert.rejects(
        () => leaveSharedClosetApi('shared_test1'),
        (err: unknown) => err instanceof InviteOfflineError && err.code === CLOSET_OFFLINE_CODE
      );
      await assert.rejects(
        () => removeClosetMemberApi('shared_test1', 2),
        (err: unknown) => err instanceof InviteOfflineError && err.code === CLOSET_OFFLINE_CODE
      );

      // Valid overview payload succeeds across all four endpoints.
      Object.defineProperty(globalThis, 'fetch', {
        value: async () =>
          new Response(JSON.stringify(validOverview), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        configurable: true,
        writable: true,
      });
      for (const run of ops) {
        const res = await run();
        assert.ok(res);
      }
    } finally {
      restore();
    }
  });

  it('guards SharedClosetModal async replies by device member and sheet instance', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/SharedClosetModal.tsx'),
      'utf8'
    );

    assert.match(modalSrc, /import \{ getCurrentDeviceMemberId \} from '\.\.\/services\/deviceOwner\.ts';/);
    assert.match(modalSrc, /let nextSharedClosetSheetInstance = 0;/);
    assert.match(modalSrc, /const overviewIssuedSeqByMember = new Map<string, number>\(\);/);
    assert.match(modalSrc, /const overviewAppliedSeqByMember = new Map<string, number>\(\);/);
    assert.match(modalSrc, /const memberId = getCurrentDeviceMemberId\(\);/);
    assert.match(modalSrc, /const sheetInstance = sheetInstanceRef\.current;/);
    assert.match(modalSrc, /if \(overviewSeq <= appliedSeq\) return false;/);
    assert.match(
      modalSrc,
      /onOverviewUpdated\(overview, isCurrentSheet\(\) \? switchToClosetKey : undefined\);/
    );
    assert.match(modalSrc, /key=\{`\$\{getCurrentDeviceMemberId\(\)\}:\$\{user\?\.id \?\? ''\}:/);

    for (const [startMarker, endMarker, expectsClose] of [
      ['const handleSendEmailInvite = async', 'const ensureMessageInviteUrl = async', false],
      ['const ensureMessageInviteUrl = async', 'const handleShareViaMessage = async', false],
      ['const handleRevokeInvite = async', 'const handleRenameSubmit = async', false],
      ['const handleRenameSubmit = async', 'const handleLeaveShared = async', false],
      ['const handleLeaveShared = async', 'const handleRemoveMember = async', true],
      ['const handleRemoveMember = async', 'const previewMsg =', false],
    ] as const) {
      const start = modalSrc.indexOf(startMarker);
      const end = modalSrc.indexOf(endMarker, start);
      assert.ok(start > 0 && end > start, startMarker);
      const block = modalSrc.slice(start, end);
      assert.match(block, /const req = beginRequest\(\);/, startMarker);
      assert.ok(
        block.indexOf('if (!req.isSameMember()) return') < block.indexOf('req.applyOverview('),
        `${startMarker} must ignore late replies after member change`
      );
      assert.ok(
        block.indexOf('req.applyOverview(') < block.indexOf('if (!req.isCurrentSheet()) return'),
        `${startMarker} must still update parent overview if only the sheet closed`
      );
      if (expectsClose) {
        assert.match(block, /req\.applyOverview\(res, nextPersonal\);/);
        assert.ok(
          block.indexOf('if (!req.isCurrentSheet()) return;') < block.indexOf('onClose();'),
          `${startMarker} must not close a newer sheet`
        );
      }
    }
  });

  it('locks the closet row FOR UPDATE on Postgres before departing as the last member', async () => {
    const queries: string[] = [];
    const mockDb = {
      dialect: 'postgres',
      async transaction(fn: (tx: unknown) => Promise<unknown>) {
        return fn(mockDb);
      },
      prepare(sql: string) {
        queries.push(sql.replace(/\s+/g, ' ').trim());
        return {
          async get() {
            if (sql.includes('FROM closets WHERE closet_key')) {
              return { id: 9, closet_key: 'shared_pg1', closet_type: 'shared' };
            }
            if (sql.includes('FROM closet_members') && sql.includes('user_id = ?')) {
              return { closet_id: 9, user_id: 2, role: 'owner' };
            }
            return undefined;
          },
          async all() {
            if (sql.includes('SELECT id, owner_user_id FROM garments')) {
              return [{ id: 101, owner_user_id: 1 }];
            }
            return [];
          },
          async run() {
            if (sql.includes('UPDATE garments') && sql.includes('owner_user_id = ?')) {
              return { changes: 0, lastInsertRowid: 0 };
            }
            return { changes: 1, lastInsertRowid: 0 };
          },
        };
      },
    };

    const res = await leaveSharedCloset(
      mockDb,
      { id: 2, default_closet: 'closet_u2' },
      'shared_pg1'
    );
    assert.deepEqual(res, { ok: true, reclaimedCount: 0, movedOthersCount: 1 });
    assert.match(queries[0], /SELECT \* FROM closets WHERE closet_key = \? FOR UPDATE/);
    assert.ok(queries.some((q) => q.includes('UPDATE garments SET closet_owner = ? WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('UPDATE wear_logs SET closet_owner = ? WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('UPDATE packing_lists SET closet_owner = ? WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('UPDATE outfits SET closet_owner = ? WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('UPDATE garment_life_events SET closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('UPDATE shopping_checks SET picture_released = 1')));
  });

  it('shows exact bilingual notices for last-member leave and shared-closet account deletion', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/SharedClosetModal.tsx'),
      'utf8'
    );
    assert.match(modalSrc, /activeCloset\.memberCount === 1 && othersItemCount > 0/);
    assert.ok(modalSrc.includes('다른 사람이 두고 간 옷 ${othersItemCount}벌도 내 옷장으로 옮겨요.'));
    assert.ok(modalSrc.includes('left by others will move to your closet too.'));
    assert.ok(modalSrc.includes('다른 사람이 두고 간 옷 ${movedOthersCount}벌을 내 옷장으로 옮겼어요.'));
    assert.equal(modalSrc.includes('—'), false);

    const sheetSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/AccountSettingsSheet.jsx'),
      'utf8'
    );
    assert.match(
      sheetSrc,
      /c\?\.closetType === 'shared' &&\s*Number\(c\?\.memberCount \|\| 0\) > 1 &&\s*Number\(c\?\.myItemCount \|\| 0\) > 0/
    );
    assert.ok(sheetSrc.includes('data-account-delete-shared-notice="true"'));
    const expectedKo =
      '공유 옷장에 올린 옷과 사진은 남은 멤버에게 계속 보여요. 지우려면 탈퇴 전에 옷장에서 옷을 빼 주세요. 옷 사진(앞·뒤·원본·영수증), 메모, 가격은 남고, 올린 사람 이름과 직접 남긴 세탁·수선 기록은 지워져요.';
    const expectedEn =
      'Items and photos you added to a shared closet stay visible to remaining members. Remove them before deleting your account if you want them gone. Garment photos (front, back, original, receipt), notes, and prices stay; your name and the wash or repair records you added are deleted.';
    assert.ok(sheetSrc.includes(expectedKo));
    assert.ok(sheetSrc.includes(expectedEn));
    assert.equal(expectedKo.includes('—'), false);
    assert.equal(expectedEn.includes('—'), false);

    const publicHtml = fs.readFileSync(
      path.join(repoRoot, 'site/public/account-deletion/index.html'),
      'utf8'
    );
    assert.ok(publicHtml.includes(expectedKo));
    assert.ok(publicHtml.includes(expectedEn));
    assert.equal(publicHtml.includes('—'), false);
  });
});
