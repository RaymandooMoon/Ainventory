import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { resolveReadCount } from '../../src/dev-hq/exec-slice/sourcedCount.ts';
import {
  buildAinTalkMessagesByRoom,
  countUnreadMessages,
  type AinTalkServerMessage,
} from '../../src/dev-hq/ainTalkTypes.ts';
import type { SimDialogueEntry } from '../../src/dev-hq/devHqTypes.ts';

describe('resolveReadCount', () => {
  it('returns measured count when read, en dash with not_connected when unread, ellipsis without mark when pending', () => {
    assert.deepEqual(resolveReadCount('read', 0), { text: '0', kind: 'measured' });
    assert.deepEqual(resolveReadCount('read', 4), { text: '4', kind: 'measured' });
    assert.deepEqual(resolveReadCount('unread', 0), { text: '–', kind: 'not_connected' });
    assert.deepEqual(resolveReadCount('unread', 7), { text: '–', kind: 'not_connected' });
    assert.deepEqual(resolveReadCount('pending', 0), { text: '…', kind: null });
    assert.deepEqual(resolveReadCount('pending', 3), { text: '…', kind: null });
  });
});

describe('AIN Talk unread counting', () => {
  it('excludes staged sim dialogues and counts only unread server messages', () => {
    const simDialogues: SimDialogueEntry[] = [
      {
        id: 1,
        timeLabel: '12:00',
        fromId: 'exec-ceo',
        fromName: 'Anchor',
        fromRoleKo: 'CEO',
        toId: 'all-hands',
        toName: '임원실',
        toRoleKo: '임원실',
        messageKo: '연출 대화 1',
        messageEn: 'Staged line 1',
        channel: 'OPS',
      },
      {
        id: 2,
        timeLabel: '12:01',
        fromId: 'exec-cto',
        fromName: 'Forge',
        fromRoleKo: 'CTO',
        toId: 'all-hands',
        toName: '임원실',
        toRoleKo: '임원실',
        messageKo: '연출 대화 2',
        messageEn: 'Staged line 2',
        channel: 'OPS',
      },
    ];

    const stagedOnly = buildAinTalkMessagesByRoom({
      simDialogues,
      serverMessages: [],
      chairmanAuthenticated: false,
      locale: 'ko',
    });

    assert.ok(stagedOnly['all-hands'].some((m) => m.isStaged === true));
    assert.equal(countUnreadMessages(stagedOnly['all-hands'], 0), 0);
    assert.equal(countUnreadMessages(stagedOnly.product, 0), 0);

    // Even when a staged message does not use a sim- prefix key, isStaged excludes it.
    assert.equal(
      countUnreadMessages(
        [{ key: 'custom-1', isMe: false, isStaged: true, sortMs: 5000 }],
        0
      ),
      0
    );

    const serverMessages: AinTalkServerMessage[] = [
      {
        id: 101,
        roomId: 'all-hands',
        senderId: 'exec-ceo',
        senderName: 'Anchor',
        senderRoleKo: 'CEO',
        senderKind: 'employee',
        recipientId: null,
        bodyKo: '서버 메시지 1',
        bodyEn: 'Server message 1',
        isPrivate: false,
        createdAtMs: 5000,
      },
      {
        id: 102,
        roomId: 'all-hands',
        senderId: 'chairman',
        senderName: 'Raymond Moon',
        senderRoleKo: '의장',
        senderKind: 'chairman',
        recipientId: null,
        bodyKo: '내가 보낸 메시지',
        bodyEn: 'Chairman message',
        isPrivate: false,
        createdAtMs: 6000,
      },
      {
        id: 103,
        roomId: 'product',
        senderId: 'exec-cto',
        senderName: 'Forge',
        senderRoleKo: 'CTO',
        senderKind: 'employee',
        recipientId: null,
        bodyKo: '프로덕트 서버 메시지',
        bodyEn: 'Product server message',
        isPrivate: false,
        createdAtMs: 7000,
      },
    ];

    const mixed = buildAinTalkMessagesByRoom({
      simDialogues,
      serverMessages,
      chairmanAuthenticated: false,
      locale: 'ko',
    });

    assert.equal(countUnreadMessages(mixed['all-hands'], 0), 2);
    assert.equal(countUnreadMessages(mixed['all-hands'], 5000), 1);
    assert.equal(countUnreadMessages(mixed.product, 0), 1);
  });
});

describe('execSliceTopBarsView inbox source mark', () => {
  it('uses resolveReadCount for inbox and never prints approvals.length directly', () => {
    const src = readFileSync(
      new URL('../../src/dev-hq/exec-slice/execSliceTopBarsView.tsx', import.meta.url),
      'utf8'
    );
    assert.match(src, /resolveReadCount\(officeStateRead,\s*approvals\.length\)/);
    assert.match(src, /인박스 \(\{inboxCount\.text\}\)/);
    assert.ok(!src.includes('인박스 ({approvals.length})'));
  });
});

it('the meeting-room wall never prints an unread value as zero, and the door counts characters as staged', () => {
  const wall = readFileSync(new URL('../../src/dev-hq/exec-slice/officeCanvasOverlays.ts', import.meta.url), 'utf8');
  assert.match(wall, /pendingApprovals \?\? '–'/);
  assert.match(wall, /telemetry\.integrationsRead \? item\?\.metric : '–'/);
  const effects = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts', import.meta.url), 'utf8');
  assert.match(effects, /pendingApprovals: officeStateRead === 'read' \? approvals\.length : null/);
  const draw = readFileSync(new URL('../../src/dev-hq/exec-slice/execSuiteDraw.ts', import.meta.url), 'utf8');
  assert.match(draw, /대회의실 이동 →\$\{targetCount > 0 \? ` △ \$\{targetCount\}`/);
});
