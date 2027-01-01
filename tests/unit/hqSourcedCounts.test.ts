import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  STALE_READ_LABEL,
  countRealPending,
  readMarkLabel,
  resolveReadCount,
} from '../../src/dev-hq/exec-slice/sourcedCount.ts';
import {
  buildAinTalkMessagesByRoom,
  countUnreadMessages,
  type AinTalkServerMessage,
} from '../../src/dev-hq/ainTalkTypes.ts';
import type { SimDialogueEntry } from '../../src/dev-hq/devHqTypes.ts';

describe('resolveReadCount', () => {
  it('returns measured count when read, unknown with stale label when stale, en dash with not_connected when unread, ellipsis without mark when pending', () => {
    assert.deepEqual(resolveReadCount('read', 0), { text: '0', kind: 'measured' });
    assert.deepEqual(resolveReadCount('read', 4), { text: '4', kind: 'measured' });
    assert.deepEqual(resolveReadCount('stale', 0), { text: '0', kind: 'unknown' });
    assert.deepEqual(resolveReadCount('stale', 3), { text: '3', kind: 'unknown' });
    assert.equal(STALE_READ_LABEL, '마지막으로 읽은 값');
    assert.equal(
      readMarkLabel('stale', { measured: '측정됨', not_connected: '연결 안 됨', unknown: '출처 불명' }),
      '마지막으로 읽은 값'
    );
    assert.deepEqual(resolveReadCount('unread', 0), { text: '–', kind: 'not_connected' });
    assert.deepEqual(resolveReadCount('unread', 7), { text: '–', kind: 'not_connected' });
    assert.deepEqual(resolveReadCount('pending', 0), { text: '…', kind: null });
    assert.deepEqual(resolveReadCount('pending', 3), { text: '…', kind: null });
  });
});

describe('countRealPending', () => {
  it('excludes simulated, approved, and rejected items', () => {
    assert.equal(countRealPending([]), 0);
    assert.equal(
      countRealPending([
        { status: 'pending' },
        { status: 'pending', isSimulated: true },
        { status: 'approved' },
        { status: 'rejected' },
        { status: 'pending' },
      ]),
      2
    );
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
    for (const roomMessages of Object.values(stagedOnly)) {
      for (const msg of roomMessages) {
        if (msg.key.startsWith('seed-')) {
          assert.equal(msg.isStaged, true);
          assert.equal(msg.timeLabel, '');
          assert.notEqual(msg.timeLabel, 'LIVE');
        }
      }
    }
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
    assert.match(src, /resolveReadCount\(officeStateRead,\s*countRealPending\(approvals\)\)/);
    assert.match(src, /`Inbox \(\$\{inboxCount\.text\}\)` : `인박스 \(\$\{inboxCount\.text\}\)`/);
    assert.ok(!src.includes('인박스 ({approvals.length})'));
    assert.doesNotMatch(src, /(?:인박스|Inbox) \(\$?\{approvals\.length\}\)/);
  });
});

it('the meeting-room wall never prints an unread value as zero, and the door counts characters as staged', () => {
  const wall = readFileSync(new URL('../../src/dev-hq/exec-slice/officeCanvasOverlays.ts', import.meta.url), 'utf8');
  assert.match(wall, /pendingApprovals \?\? '–'/);
  assert.match(wall, /telemetry\.integrationsRead \? item\?\.metric : '–'/);
  assert.match(wall, /일부만 읽음/);
  assert.match(wall, /마지막으로 읽은 값/);
  const effects = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts', import.meta.url), 'utf8');
  assert.match(effects, /pendingApprovals:\s*officeStateRead === 'read' \|\| officeStateRead === 'stale' \? countRealPending\(approvals\) : null/);
  const draw = readFileSync(new URL('../../src/dev-hq/exec-slice/execSuiteDraw.ts', import.meta.url), 'utf8');
  assert.match(draw, /\$\{en \? 'Go to boardroom →' : '대회의실 이동 →'\}\$\{targetCount > 0 \? ` △ \$\{targetCount\}` : ''\}/);
  assert.match(draw, /\$\{en \? '← Back to suite' : '← 임원실 복귀'\}\$\{targetCount > 0 \? ` △ \$\{targetCount\}` : ''\}/);
});

it('default integrations in execSliceShared have no digits in metric for the local queue', () => {
  const shared = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceShared.ts', import.meta.url), 'utf8');
  const start = shared.indexOf('export function createTenantDefaultIntegrations');
  assert.ok(start >= 0);
  const block = shared.slice(start, shared.indexOf('\n}', start));
  const metrics = [...block.matchAll(/metric:\s*'([^']*)'/g)].map((m) => m[1]);
  assert.equal(metrics.length, 6);
  for (const metric of metrics) {
    assert.equal(metric, '–');
    assert.ok(!/\d/.test(metric));
  }
  assert.match(block, /const unread = locale === 'en' \? 'Unreadable' : '읽지 못함';/);
  assert.match(block, /antigravity:[\s\S]*?summary:\s*unread[\s\S]*?metric:\s*'–'/);
});

it('guards /state hydration sequence and skips polling after 401/403 refusal', () => {
  const effects = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts', import.meta.url), 'utf8');
  assert.match(effects, /let hydrateSeq = 0;/);
  assert.match(effects, /const seq = \+\+hydrateSeq;/);
  assert.ok((effects.match(/seq !== hydrateSeq/g) ?? []).length >= 2);
  assert.match(effects, /let lastReadRefused = false;/);
  assert.match(effects, /r\.status === 401 \|\| r\.status === 403/);
  assert.match(effects, /lastReadRefused = refused;/);
  assert.match(effects, /!lastReadRefused/);
  assert.match(effects, /stateReadStatus === 'read' \|\| stateReadStatus === 'stale' \|\| stateReadStatus === 'unread'/);
  assert.ok((effects.match(/shouldRetryStateRead\(\)/g) ?? []).length >= 3);
});

it('rehydrates approvals through /state on sync and keeps the MCP approval button strictly simulated', () => {
  const actions = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceCommandActions.ts', import.meta.url), 'utf8');
  const syncStart = actions.indexOf('const handleSyncLiveApprovals =');
  const syncEnd = actions.indexOf('const handleExecuteApproval =', syncStart);
  assert.ok(syncStart >= 0 && syncEnd > syncStart);
  const syncBlock = actions.slice(syncStart, syncEnd);
  assert.ok(!syncBlock.includes('setAllApprovals(data.approvals)'));
  assert.match(syncBlock, /rehydrateStateRef\.current\?\.\(\)/);

  assert.ok(!actions.includes('/mcp'));
  assert.ok(!actions.includes('136건'));
  const mcpStart = actions.indexOf('const handleTriggerLiveMcpApproval =');
  const mcpEnd = actions.indexOf('const handleApprovalDecision =', mcpStart);
  assert.ok(mcpStart >= 0 && mcpEnd > mcpStart);
  const mcpBlock = actions.slice(mcpStart, mcpEnd);
  assert.ok(!mcpBlock.includes('fetch('));
  assert.ok(!mcpBlock.includes('externalUrl'));
  assert.match(mcpBlock, /isSimulated:\s*true/);
  assert.match(mcpBlock, /title:\s*en \? 'Practice approval \(staged\)' : '연습용 결재 \(연출\)'/);
  assert.match(mcpBlock, /summary:\s*en \? 'Practice only\. Approving this runs nothing\.' : '화면 반응을 보는 연습입니다\. 승인해도 아무것도 실행되지 않아요\.'/);
  assert.match(mcpBlock, /sourceKind:\s*'staged'/);
});

it('re-checks the approval item in current approvals before executing in the confirm modal', () => {
  const inbox = readFileSync(new URL('../../src/dev-hq/exec-slice/ApprovalCommandInboxDrawer.tsx', import.meta.url), 'utf8');
  const confirmStart = inbox.indexOf('const handleConfirmExecute =');
  const confirmEnd = inbox.indexOf('return (', confirmStart);
  assert.ok(confirmStart >= 0 && confirmEnd > confirmStart);
  const confirmBlock = inbox.slice(confirmStart, confirmEnd);
  assert.match(confirmBlock, /approvals\.find\(\(a\) => a\.id === confirmItem\.id\)/);
  assert.match(confirmBlock, /!current \|\| current\.status !== 'pending'/);
  assert.match(confirmBlock, /이미 처리된 결재예요\. 목록을 다시 확인해 주세요\./);
  assert.match(inbox, /disabled=\{executing \|\| confirmLocked \|\| confirmStaleOrMissing\}/);
});

it('an approval is marked as handled only after the server accepted it, and samples say they are samples', () => {
  const actions = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceCommandActions.ts', import.meta.url), 'utf8');
  const decision = actions.slice(actions.indexOf('const handleApprovalDecision'));
  assert.ok(decision.indexOf('if (!res.ok || data?.ok === false)') < decision.lastIndexOf('markDecided();'));
  assert.match(decision, /승인' : '반려'}하지 못했어요/);
  assert.doesNotMatch(actions, /Edge 38ms|p95 84ms|Visual QC PASS|PR #128|136건/);
});

it('practice signals never reach the server and one approval is sent once', () => {
  const actions = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceCommandActions.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(actions, /\/adapters\//);
  assert.match(actions, /if \(decidingApprovalRef\.current\) return;/);
  assert.doesNotMatch(actions, /ok: true, message: '로컬 무대/);
});
