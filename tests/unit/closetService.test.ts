import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildWishlistClosetKey,
  computeLeavePlanToken,
  generateInviteToken,
  getAuthorizedClosetsForUser,
  getInvitationPreviewByToken,
  getUserClosetOverview,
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
  it('limits both session rows and resolved users to sample after read access is revoked', async () => {
    const user = { id: 7, role: 'member', default_closet: 'closet_7' };
    const db = {
      prepare(sql: string) {
        return {
          get: () => undefined,
          all: () => {
            if (sql.includes('FROM role_permissions')) return [{ permission_code: 'closet:read_own' }];
            if (sql.includes('FROM user_permission_overrides')) {
              return [{ permission_code: 'closet:read_own', effect: 'deny' }];
            }
            return [{ closet_key: 'shared_1', closet_type: 'shared', member_role: 'editor' }];
          },
        };
      },
    };
    const allowed = await getAuthorizedClosetsForUser(db, { ...user, permissions: ['closet:read_own'] });
    assert.deepEqual(allowed.allReadable.sort(), ['closet_7', 'sample', 'shared_1', 'wishlist_u7']);
    for (const row of [user, { ...user, permissions: ['closet:write'] }]) {
      const auth = await getAuthorizedClosetsForUser(db, row);
      assert.deepEqual(auth.allReadable, ['sample']);
      assert.deepEqual(auth.realClosets, []);
      assert.equal(auth.wishlistCloset, null);
      assert.deepEqual(auth.allWritable, allowed.allWritable);
      assert.deepEqual(await getUserClosetOverview(db, row), { realClosets: [], wishlistCloset: null });
    }
  });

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
      /onOverviewUpdated\(\s*overview,\s*isCurrentSheet\(\) \? switchToClosetKey : undefined,\s*expectedGeneration\s*\);/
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

  it('locks source and destination closets in ascending id order FOR UPDATE on Postgres before departing as the last member', async () => {
    const queries: string[] = [];
    const mockDb = {
      dialect: 'postgres',
      async transaction(fn: (tx: unknown) => Promise<unknown>) {
        return fn(mockDb);
      },
      prepare(sql: string) {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        queries.push(normalized);
        return {
          async get(...params: unknown[]) {
            if (normalized === 'SELECT id, closet_key FROM closets WHERE closet_key = ?') {
              return { id: 9, closet_key: 'shared_pg1' };
            }
            if (normalized.startsWith('SELECT * FROM closets WHERE id = ?')) {
              const id = Number(params[0]);
              if (id === 4) {
                return {
                  id: 4,
                  closet_key: 'closet_u2',
                  closet_type: 'personal',
                  name: '내 개인 옷장',
                  created_by_user_id: 2,
                };
              }
              if (id === 9) {
                return {
                  id: 9,
                  closet_key: 'shared_pg1',
                  closet_type: 'shared',
                  name: '공유 옷장',
                  created_by_user_id: 1,
                };
              }
            }
            return undefined;
          },
          async all(...params: unknown[]) {
            if (normalized.includes('JOIN closet_members cm ON cm.closet_id = c.id')) {
              return [{ id: 4, closet_key: 'closet_u2', name: '내 개인 옷장' }];
            }
            if (normalized.includes('FROM closet_members cm WHERE cm.closet_id = ?')) {
              const cid = Number(params[0]);
              if (cid === 4) return [{ closet_id: 4, user_id: 2, role: 'owner' }];
              if (cid === 9) return [{ closet_id: 9, user_id: 2, role: 'owner' }];
              return [];
            }
            if (normalized === 'SELECT id, owner_user_id FROM garments WHERE closet_owner = ?') {
              return [{ id: 101, owner_user_id: 1 }];
            }
            if (normalized.includes('FROM laundry_basket_items')) {
              return [
                {
                  garment_id: 101,
                  in_basket: 1,
                  last_washed_date: '2026-12-20',
                  updated_by_user_id: 1,
                  updated_at: '2026-12-20T00:00:00.000Z',
                },
              ];
            }
            return [];
          },
          async run() {
            if (normalized.includes('UPDATE garments') && normalized.includes('owner_user_id = ?')) {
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
    assert.deepEqual(res, {
      ok: true,
      reclaimedCount: 0,
      movedOthersCount: 1,
      keptAsPersonal: false,
      destinationClosetKey: 'closet_u2',
    });
    const lockClosetIndices = queries
      .map((q, idx) => (q === 'SELECT * FROM closets WHERE id = ? FOR UPDATE' ? idx : -1))
      .filter((idx) => idx >= 0);
    assert.equal(lockClosetIndices.length, 2);
    const lockMemberIndices = queries
      .map((q, idx) =>
        q.includes('FROM closet_members cm WHERE cm.closet_id = ? ORDER BY cm.user_id ASC FOR UPDATE OF cm')
          ? idx
          : -1
      )
      .filter((idx) => idx >= 0);
    assert.equal(lockMemberIndices.length, 2);
    assert.ok(lockClosetIndices[1] < lockMemberIndices[0]);
    assert.ok(queries.some((q) => q.includes("UPDATE garments SET closet_owner = ?, owner_user_id = ?, ownership_scope = 'personal' WHERE closet_owner = ? AND (owner_user_id IS NULL OR owner_user_id != ?)")));
    assert.ok(queries.some((q) => q.includes("UPDATE garments SET closet_owner = ?, ownership_scope = 'personal' WHERE closet_owner = ?")));
    assert.ok(queries.some((q) => q.includes('UPDATE wear_logs SET closet_owner = ? WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('UPDATE packing_lists SET closet_owner = ? WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('UPDATE outfits SET closet_owner = ? WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('INSERT INTO laundry_basket_items') && q.includes('ON CONFLICT(closet_owner, garment_id)')));
    assert.ok(queries.some((q) => q.includes('DELETE FROM laundry_basket_items WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('INSERT INTO closet_laundry_meta') && q.includes('ON CONFLICT(closet_owner)')));
    assert.ok(queries.some((q) => q.includes('UPDATE authenticity_submissions SET closet_owner = ? WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('DELETE FROM daily_outfit_director_cache WHERE closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('UPDATE garment_life_events SET closet_owner = ?')));
    assert.ok(queries.some((q) => q.includes('created_by_user_id IS NULL OR created_by_user_id NOT IN')));
    assert.ok(queries.some((q) => q.includes('UPDATE shopping_checks SET picture_released = 1')));
  });

  it('keeps the closet as personal on Postgres when the locked destination becomes shared, and retries when a new personal closet appears', async () => {
    const queries: string[] = [];
    let attempt = 0;
    let depth = 0;
    const mockDb = {
      dialect: 'postgres',
      async transaction(fn: (tx: unknown) => Promise<unknown>) {
        // Nested calls are savepoints of the same attempt.
        if (depth === 0) attempt += 1;
        depth += 1;
        try {
          return await fn(mockDb);
        } finally {
          depth -= 1;
        }
      },
      prepare(sql: string) {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        queries.push(normalized);
        return {
          async get(...params: unknown[]) {
            if (normalized === 'SELECT id, closet_key FROM closets WHERE closet_key = ?') {
              return { id: 9, closet_key: 'shared_pg2' };
            }
            if (normalized.startsWith('SELECT * FROM closets WHERE id = ?')) {
              const id = Number(params[0]);
              if (id === 4) {
                return {
                  id: 4,
                  closet_key: 'closet_u2',
                  closet_type: 'shared',
                  name: '공유된 기본 옷장',
                  created_by_user_id: 2,
                };
              }
              if (id === 9) {
                return {
                  id: 9,
                  closet_key: 'shared_pg2',
                  closet_type: 'shared',
                  name: '나갈 공유 옷장',
                  created_by_user_id: 1,
                };
              }
            }
            return undefined;
          },
          async all(...params: unknown[]) {
            if (normalized.includes('JOIN closet_members cm ON cm.closet_id = c.id')) {
              // On attempt 1, a new personal closet appears after locking; on attempt 2 it is shared so source is kept.
              if (attempt === 1) {
                return [{ id: 4, closet_key: 'closet_u2', name: '공유된 기본 옷장' }];
              }
              return [];
            }
            if (normalized.includes('FROM closet_members cm WHERE cm.closet_id = ?')) {
              const cid = Number(params[0]);
              if (cid === 9) return [{ closet_id: 9, user_id: 2, role: 'editor' }];
              if (cid === 4) {
                return [
                  { closet_id: 4, user_id: 2, role: 'owner' },
                  { closet_id: 4, user_id: 3, role: 'editor' },
                ];
              }
            }
            if (normalized === 'SELECT id FROM garments WHERE closet_owner = ?') {
              return [{ id: 202 }];
            }
            return [];
          },
          async run() {
            return { changes: 1, lastInsertRowid: 0 };
          },
        };
      },
    };

    const res = await leaveSharedCloset(
      mockDb,
      { id: 2, default_closet: 'closet_u2' },
      'shared_pg2'
    );
    assert.equal(attempt, 2);
    assert.deepEqual(res, {
      ok: true,
      reclaimedCount: 0,
      movedOthersCount: 0,
      keptAsPersonal: true,
      destinationClosetKey: 'shared_pg2',
    });
    assert.ok(queries.some((q) => q.includes("UPDATE closets SET closet_type = 'personal'")));
    assert.ok(queries.some((q) => q.includes("UPDATE closet_members SET role = 'owner'")));
    assert.ok(queries.some((q) => q.includes("UPDATE closet_invitations SET status = 'revoked'")));
    assert.ok(queries.some((q) => q.includes("UPDATE garments SET owner_user_id = ?, ownership_scope = 'personal' WHERE closet_owner = ? AND (owner_user_id IS NULL OR owner_user_id != ?)")));
    assert.ok(queries.some((q) => q.includes("UPDATE garments SET ownership_scope = 'personal' WHERE closet_owner = ? AND owner_user_id = ? AND ownership_scope != 'personal'")));
    assert.equal(queries.some((q) => q.includes('DELETE FROM closets')), false);
  });

  it('shows exact bilingual notices for last-member leave and shared-closet account deletion', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/SharedClosetModal.tsx'),
      'utf8'
    );
    assert.match(modalSrc, /activeCloset\.memberCount === 1 && othersItemCount > 0/);
    assert.ok(modalSrc.includes('옮길 다른 개인 옷장이 없어 이 옷장을 내 개인 옷장으로 바꿔 그대로 둬요.'));
    assert.ok(modalSrc.includes('다른 사람이 두고 간 옷 ${othersItemCount}벌도 이 옷장에 남아요.'));
    assert.ok(modalSrc.includes('옮길 개인 옷장이 없어 내가 올린 옷도 이 공유 옷장에 남아요.'));
    assert.ok(modalSrc.includes('공유 옷장에서 나가면 내가 원래 등록한 옷은 "${leaveDestLabel}"(내 개인 옷장)으로 옮겨져요.'));
    assert.ok(modalSrc.includes('다른 사람이 두고 간 옷 ${othersItemCount}벌도 "${leaveDestLabel}" 옷장으로 옮겨요.'));
    assert.ok(modalSrc.includes('다른 사람이 두고 간 옷 ${othersItemCount}벌도 내 옷장으로 옮겨요.'));
    assert.ok(modalSrc.includes('left by others will move to "${leaveDestLabel}" too.'));
    assert.ok(modalSrc.includes('다른 사람이 두고 간 옷 ${movedOthersCount}벌을 "${destClosetName}" 옷장으로 옮겼어요.'));
    assert.ok(modalSrc.includes('다른 사람이 두고 간 옷 ${movedOthersCount}벌을 내 옷장으로 옮겼어요.'));
    assert.ok(modalSrc.includes('이 옷장을 내 개인 옷장으로 바꿨어요.'));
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

  it('includes shared-scope and record-move leave notices and shared outfit/calendar account-deletion notice', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/SharedClosetModal.tsx'),
      'utf8'
    );
    const sharedScopeMatches = modalSrc.match(
      /'함께 입는 옷'으로 표시한 옷은 공유 옷장에 남아요\./g
    );
    assert.equal(sharedScopeMatches?.length, 2);
    assert.match(modalSrc, /activeCloset\.memberCount > 1/);
    assert.match(modalSrc, /남은 저장된 코디와 착용 기록도 "\$\{leaveDestLabel\}" 옷장으로 옮겨져요\./);
    assert.match(modalSrc, /남은 저장된 코디와 착용 기록도 내 개인 옷장으로 옮겨져요\./);

    const sheetSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/AccountSettingsSheet.jsx'),
      'utf8'
    );
    assert.ok(
      sheetSrc.includes(
        '공유 옷장의 저장된 코디, 캘린더 기록, 여행 짐 목록, 쇼핑 확인 기록도 지워지지 않고 남은 멤버에게 남아요.'
      )
    );
    assert.ok(
      sheetSrc.includes(
        'Saved outfits, calendar records, packing lists, and shopping checks in a shared closet are not deleted and stay with the remaining members.'
      )
    );
  });

  it('returns closetKey in invitation preview only to signed-in active members and wires Open Closet', async () => {
    const rawToken = 'activeMemberPreviewToken12345';
    const tokenHash = hashInviteToken(rawToken);
    const memberIds = new Set([1, 2]);
    const mockDb = {
      prepare(sql: string) {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        return {
          async get(...params: unknown[]) {
            if (normalized.includes('FROM closet_invitations inv')) {
              if (params[0] !== tokenHash) return undefined;
              return {
                id: 50,
                closet_id: 10,
                inviter_user_id: 1,
                mode: 'invite',
                channel: 'link',
                invitee_email: null,
                shared_closet_name: null,
                status: 'pending',
                expires_at: '2099-01-01T00:00:00.000Z',
                closet_key: 'shared_abc123',
                closet_type: 'shared',
                closet_name: '우리 옷장',
                inviter_role: 'member',
                inviter_default_closet: 'closet_u1',
                inviter_display_name: '회원1',
                inviter_username: 'member1',
              };
            }
            if (normalized.includes('SELECT cm.closet_id, cm.user_id, cm.role')) {
              const uid = Number(params[1]);
              if (params[0] === 'shared_abc123' && memberIds.has(uid)) {
                return {
                  closet_id: 10,
                  user_id: uid,
                  role: uid === 1 ? 'owner' : 'editor',
                  closet_type: 'shared',
                  created_by_user_id: 1,
                };
              }
              return undefined;
            }
            if (normalized === 'SELECT 1 FROM closet_members WHERE closet_id = ? AND user_id = ?') {
              return params[0] === 10 && memberIds.has(Number(params[1])) ? { 1: 1 } : undefined;
            }
            if (normalized.startsWith('SELECT COUNT(*) AS cnt FROM garments')) {
              return { cnt: 3 };
            }
            return undefined;
          },
        };
      },
    };

    const guestPreview = await getInvitationPreviewByToken(mockDb, rawToken, null);
    assert.equal(guestPreview.ok, true);
    assert.ok(guestPreview.invitation);
    assert.equal(guestPreview.invitation.valid, true);
    assert.equal('closetKey' in guestPreview.invitation, false);

    const outsiderPreview = await getInvitationPreviewByToken(mockDb, rawToken, {
      id: 3,
      role: 'member',
      default_closet: 'closet_u3',
    });
    assert.equal(outsiderPreview.ok, true);
    assert.ok(outsiderPreview.invitation);
    assert.equal(outsiderPreview.invitation.alreadyMember, false);
    assert.equal('closetKey' in outsiderPreview.invitation, false);

    const demoPreview = await getInvitationPreviewByToken(mockDb, rawToken, {
      id: 2,
      role: 'site_demo',
      default_closet: 'sample',
    });
    assert.equal(demoPreview.ok, true);
    assert.ok(demoPreview.invitation);
    assert.equal('closetKey' in demoPreview.invitation, false);

    const memberPreview = await getInvitationPreviewByToken(mockDb, rawToken, {
      id: 2,
      role: 'member',
      default_closet: 'closet_u2',
    });
    assert.equal(memberPreview.ok, true);
    assert.ok(memberPreview.invitation);
    assert.equal(memberPreview.invitation.alreadyMember, true);
    assert.equal(memberPreview.invitation.closetKey, 'shared_abc123');

    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const overlaySrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/InviteLandingOverlay.tsx'),
      'utf8'
    );
    assert.match(overlaySrc, /data-invite-open-closet-btn="true"/);
    assert.match(overlaySrc, /if \(targetKey && onOpenCloset\)/);
    assert.match(overlaySrc, /onOpenCloset\(targetKey\);/);

    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
    assert.match(
      appSrc,
      /<InviteLandingOverlay[\s\S]*?onOpenCloset=\{\(closetKey\) => \{[\s\S]*?handleSelectRealCloset\(closetKey\);[\s\S]*?setActiveTab\('closet'\);/
    );
  });

  it('computes deterministic leave_plan tokens and masks pending inviteeEmail for non-inviter non-owner members', async () => {
    const basePlan = computeLeavePlanToken({
      memberIds: [2, 1],
      isLastMember: false,
      destinationClosetKey: 'closet_u2',
      keepsClosetAsPersonal: false,
      garments: [
        { id: 10, ownerUserId: 1, ownershipScope: 'personal', action: 'stay' },
        { id: 11, ownerUserId: 2, ownershipScope: 'personal', action: 'move' },
      ],
    });
    assert.equal(
      basePlan,
      computeLeavePlanToken({
        memberIds: [1, 2],
        isLastMember: false,
        destinationClosetKey: 'closet_u2',
        keepsClosetAsPersonal: false,
        garments: [
          { id: 11, ownerUserId: 2, ownershipScope: 'personal', action: 'move' },
          { id: 10, ownerUserId: 1, ownershipScope: 'personal', action: 'stay' },
        ],
      })
    );
    // Changing owner or scope with the same count must change the plan token.
    assert.notEqual(
      basePlan,
      computeLeavePlanToken({
        memberIds: [1, 2],
        isLastMember: false,
        destinationClosetKey: 'closet_u2',
        keepsClosetAsPersonal: false,
        garments: [
          { id: 10, ownerUserId: 2, ownershipScope: 'personal', action: 'move' },
          { id: 11, ownerUserId: 1, ownershipScope: 'personal', action: 'stay' },
        ],
      })
    );
    assert.notEqual(
      basePlan,
      computeLeavePlanToken({
        memberIds: [1, 2],
        isLastMember: false,
        destinationClosetKey: 'closet_u2',
        keepsClosetAsPersonal: false,
        garments: [
          { id: 10, ownerUserId: 1, ownershipScope: 'personal', action: 'stay' },
          { id: 11, ownerUserId: 2, ownershipScope: 'shared', action: 'stay' },
        ],
      })
    );
    assert.notEqual(
      basePlan,
      computeLeavePlanToken({
        memberIds: [1, 2],
        isLastMember: true,
        destinationClosetKey: 'closet_u2',
        keepsClosetAsPersonal: false,
        garments: [
          { id: 10, ownerUserId: 1, ownershipScope: 'personal', action: 'take_and_move' },
          { id: 11, ownerUserId: 2, ownershipScope: 'personal', action: 'move' },
        ],
      })
    );

    const makeMockDb = (myRole: 'owner' | 'editor') => ({
      prepare(sql: string) {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        return {
          async get() {
            if (normalized.includes('FROM closets WHERE closet_key = ?')) {
              return { id: 10, closet_key: 'shared_vis', closet_type: 'shared', name: '공유옷장' };
            }
            if (normalized.startsWith('SELECT COUNT(*) AS cnt FROM garments')) {
              return { cnt: 2 };
            }
            return undefined;
          },
          async all() {
            if (normalized.includes('FROM garments WHERE closet_owner = ? ORDER BY id ASC')) {
              return [
                { id: 10, owner_user_id: 1, ownership_scope: 'personal' },
                { id: 11, owner_user_id: 2, ownership_scope: 'personal' },
              ];
            }
            if (normalized.includes('cm.role AS my_role')) {
              return [
                {
                  id: 10,
                  closet_key: 'shared_vis',
                  closet_type: 'shared',
                  name: '공유옷장',
                  created_by_user_id: 1,
                  created_at: '2026-01-01T00:00:00.000Z',
                  my_role: myRole,
                  joined_at: '2026-01-01T00:00:00.000Z',
                },
              ];
            }
            if (normalized.includes('FROM closet_members cm JOIN users u')) {
              return [
                { user_id: 1, role: 'owner', display_label: '방장', joined_at: '2026-01-01', username: 'u1', display_name: '방장' },
                { user_id: 2, role: 'editor', display_label: '멤버2', joined_at: '2026-01-02', username: 'u2', display_name: '멤버2' },
                { user_id: 3, role: 'editor', display_label: '멤버3', joined_at: '2026-01-03', username: 'u3', display_name: '멤버3' },
              ];
            }
            if (normalized.includes('FROM closet_invitations')) {
              return [
                {
                  id: 77,
                  inviter_user_id: 2,
                  mode: 'invite',
                  channel: 'email',
                  invitee_email: 'hidden@example.com',
                  shared_closet_name: null,
                  status: 'pending',
                  expires_at: '2099-01-01T00:00:00.000Z',
                  created_at: '2026-01-04T00:00:00.000Z',
                },
              ];
            }
            return [];
          },
          async run() {
            return { changes: 0, lastInsertRowid: 0 };
          },
        };
      },
    });

    const ownerView = await getUserClosetOverview(makeMockDb('owner'), {
      id: 1,
      role: 'member',
      default_closet: 'closet_u1',
      permissions: ['closet:read_own'],
    });
    const inviterView = await getUserClosetOverview(makeMockDb('editor'), {
      id: 2,
      role: 'member',
      default_closet: 'closet_u2',
      permissions: ['closet:read_own'],
    });
    const bystanderView = await getUserClosetOverview(makeMockDb('editor'), {
      id: 3,
      role: 'member',
      default_closet: 'closet_u3',
      permissions: ['closet:read_own'],
    });

    assert.equal(ownerView.realClosets[0].pendingInvitations[0].inviteeEmail, 'hidden@example.com');
    assert.equal(ownerView.realClosets[0].pendingInvitations[0].inviteeHidden, false);
    assert.equal(inviterView.realClosets[0].pendingInvitations[0].inviteeEmail, 'hidden@example.com');
    assert.equal(inviterView.realClosets[0].pendingInvitations[0].inviteeHidden, false);
    assert.equal('inviteeEmail' in bystanderView.realClosets[0].pendingInvitations[0], false);
    assert.equal(bystanderView.realClosets[0].pendingInvitations[0].inviteeHidden, true);
    assert.equal(typeof ownerView.realClosets[0].leave_plan, 'string');
  });

  it('covers SC1 UI copy, cancelled link clearing, hidden invitee, 409 LEAVE_PLAN_CHANGED, and unconfirmed reload texts', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const serviceSrc = fs.readFileSync(
      path.join(repoRoot, 'src/services/closetService.ts'),
      'utf8'
    );
    const modalSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/SharedClosetModal.tsx'),
      'utf8'
    );
    const overlaySrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/InviteLandingOverlay.tsx'),
      'utf8'
    );

    // SC3 kept-as-personal card and toast sentences (accurate about others' erased notes/costs)
    assert.ok(
      modalSrc.includes(
        '옮길 다른 개인 옷장이 없어 이 옷장을 내 개인 옷장으로 바꿔 그대로 둬요. 옷과 내가 적은 기록은 남고, 다른 사람이 적은 관리 메모와 비용은 지워져요. 대기 중인 초대는 모두 취소돼요.'
      )
    );
    assert.ok(
      modalSrc.includes(
        'You have no other personal closet to move items to, so this closet will become your personal closet. Clothes and the records you wrote stay, and care notes and costs others wrote are erased. Pending invitations will be cancelled.'
      )
    );
    assert.ok(
      modalSrc.includes(
        '옮길 다른 개인 옷장이 없어 이 옷장을 내 개인 옷장으로 바꿨어요. 옷과 내가 적은 기록은 남고, 다른 사람이 적은 관리 메모와 비용은 지웠어요. 대기 중인 초대는 모두 취소했어요.'
      )
    );
    assert.ok(
      modalSrc.includes(
        'No other personal closet was available, so this closet became your personal closet. Clothes and the records you wrote stayed, care notes and costs others wrote were erased, and pending invitations were cancelled.'
      )
    );
    assert.equal(modalSrc.includes('옷과 기록은 지워지지 않고'), false);
    assert.equal(modalSrc.includes('Clothes and records will not be deleted'), false);

    // Moving my clothes also states others' care notes/costs on my clothes are erased
    const myClothesNotesKo = '내 옷에 다른 사람이 적은 관리 메모와 비용은 옮기지 않고 지워져요.';
    const myClothesNotesEn =
      'Care notes and costs others wrote on your clothes are not moved and are erased.';
    assert.equal(modalSrc.split(myClothesNotesKo).length - 1, 2);
    assert.equal(modalSrc.split(myClothesNotesEn).length - 1, 2);

    // InviteLandingOverlay never guesses acceptance by closet names or baseline key snapshots
    assert.equal(overlaySrc.includes('initialClosetKeysRef'), false);
    assert.equal(overlaySrc.includes('addedShared'), false);
    assert.equal(overlaySrc.includes('previewClosetName'), false);
    assert.match(overlaySrc, /afterPreview\.acceptedByMe === true/);
    assert.match(overlaySrc, /const isConflict = err instanceof ApiError && err\.status === 409;/);
    assert.match(overlaySrc, /isUncertainClosetError\(err, INVITE_ACCEPT_QUEUED_CODE\) \|\| isConflict/);
    assert.match(
      overlaySrc,
      /\(isConflict &&\s*afterPreview\?\.valid === false &&\s*\(afterPreview\.status === 'revoked' \|\| afterPreview\.status === 'expired'\)\)/
    );

    // SharedClosetModal clears shown link when fresh overview drops it as pending
    assert.match(modalSrc, /const clearGeneratedIfNotPending = \(overview: ClosetsOverview/);
    assert.match(modalSrc, /generatedSeenInPendingRef/);

    // Last-member takeover sentence in all 3 branches (with othersItemCount > 0)
    const takeoverKo =
      '다른 사람이 두고 간 옷은 내 옷이 되고, 그 옷에 다른 사람이 적은 관리 메모와 비용은 지워져요.';
    const takeoverEn =
      'Clothes left by others become yours, and the care notes and costs others wrote on them are erased.';
    assert.equal(modalSrc.split(takeoverKo).length - 1, 3);
    assert.equal(modalSrc.split(takeoverEn).length - 1, 3);

    // Staying-members erased-notes sentence in all 3 branches
    const erasedKo = '공유 옷장에 남는 옷에 내가 적은 관리 메모와 비용은 지워져요.';
    const erasedEn = 'Care notes and costs you wrote on clothes that stay will be erased.';
    assert.equal(modalSrc.split(erasedKo).length - 1, 3);
    assert.equal(modalSrc.split(erasedEn).length - 1, 3);

    // Hidden pending invitee label
    assert.ok(modalSrc.includes("tx(lang, '초대 대기 중', 'Invitation pending')"));

    // Cancelled invitation clears link, copy button, and 7-day text in the same step
    assert.match(modalSrc, /const \[generatedInvitationId, setGeneratedInvitationId\] = useState<number \| null>\(null\);/);
    const revokeStart = modalSrc.indexOf('const handleRevokeInvite = async');
    const revokeEnd = modalSrc.indexOf('const handleRenameSubmit = async', revokeStart);
    assert.ok(revokeStart > 0 && revokeEnd > revokeStart);
    const revokeBlock = modalSrc.slice(revokeStart, revokeEnd);
    assert.match(revokeBlock, /clearGeneratedIfNotPending\(overview, invitationId\);/);
    assert.match(modalSrc, /setGeneratedInviteUrl\(''\);/);
    assert.match(modalSrc, /setGeneratedChannel\(null\);/);
    assert.match(modalSrc, /setGeneratedInvitationId\(null\);/);

    // 409 LEAVE_PLAN_CHANGED path reloads closets, keeps leave card open, and does not leave
    assert.match(serviceSrc, /if \(typeof expectedPlan === 'string' && expectedPlan\.trim\(\)\) \{\s*payload\.expectedPlan = expectedPlan\.trim\(\);/);
    assert.match(serviceSrc, /export async function fetchFreshClosetsOverview\(\): Promise<ClosetsOverview>/);
    assert.match(serviceSrc, /method: 'GET',\s*timeoutMs: 15_000,/);
    assert.match(serviceSrc, /export async function fetchFreshInvitationPreview\(/);
    assert.match(serviceSrc, /export function isUncertainClosetError\(/);
    assert.equal(modalSrc.includes('function buildClosetRequestHeaders'), false);
    assert.equal(modalSrc.includes('function fetchFreshClosetsOverview'), false);
    assert.equal(modalSrc.includes('function postLeaveSharedClosetOnlineOnly'), false);
    assert.equal(modalSrc.includes('function isUncertainClosetWriteError'), false);
    assert.equal(overlaySrc.includes('function buildLiveHeaders'), false);
    assert.equal(overlaySrc.includes('function fetchFreshClosetsOverview'), false);
    assert.equal(overlaySrc.includes('function fetchFreshInvitationPreview'), false);
    assert.equal(overlaySrc.includes('function isUncertainAcceptError'), false);
    const leaveStart = modalSrc.indexOf('const handleLeaveShared = async');
    const leaveEnd = modalSrc.indexOf('const handleRemoveMember = async', leaveStart);
    assert.ok(leaveStart > 0 && leaveEnd > leaveStart);
    const leaveBlock = modalSrc.slice(leaveStart, leaveEnd);
    assert.match(leaveBlock, /await leaveSharedClosetApi\(activeCloset\.closetKey, true, leavePlan\);/);
    assert.match(leaveBlock, /err\.status === 409 && err\.data\?\.code === 'LEAVE_PLAN_CHANGED'/);
    assert.match(leaveBlock, /freshOverview = await fetchFreshClosetsOverview\(\);/);
    assert.match(leaveBlock, /req\.applyOverview\(freshOverview\);/);
    assert.match(leaveBlock, /setConfirmLeave\(true\);/);
    assert.ok(leaveBlock.includes('그사이 옷장이 바뀌었어요. 바뀐 내용을 다시 확인해 주세요.'));
    assert.ok(leaveBlock.includes('The closet changed in the meantime. Please check again.'));
    // Key must not include activeCloset.name so a rename during 409 reload keeps the leave card open
    assert.match(
      modalSrc,
      /key=\{`\$\{getCurrentDeviceMemberId\(\)\}:\$\{user\?\.id \?\? ''\}:\$\{activeCloset\.closetKey\}:\$\{lang\}`\}/
    );

    // Unconfirmed reload message in both modal and invite overlay
    const unconfirmedKo = '처리됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.';
    const unconfirmedEn = "We couldn't confirm it. Please refresh to check.";
    assert.ok(modalSrc.includes(unconfirmedKo));
    assert.ok(modalSrc.includes(unconfirmedEn));
    assert.ok(overlaySrc.includes(unconfirmedKo));
    assert.ok(overlaySrc.includes(unconfirmedEn));
    assert.equal(modalSrc.includes('—'), false);
    assert.equal(overlaySrc.includes('—'), false);
  });
});
