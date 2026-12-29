// Unit tests for HQ executive-suite fault fixes (tenant isolation, live-board guard,
// exact agent lookup, Mooncrew OLED wall, read-only interaction gating, status-chip clamping,
// and accessible Mooncrew room controls).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { createInitialExecutiveAgents } from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import {
  findMatchingAgent,
  initialOledTelemetryForTenant,
  reconcilePackAgents,
  resetTenantSceneState,
} from '../../src/dev-hq/exec-slice/execSuitePackReconcile.ts';
import {
  buildOledWarRoomTelemetry,
  describeOfficeCanvasAriaLabel,
  hasBoardControlledActors,
  isCoffeeBarLockedByBoard,
  isDeskPropInteractive,
  isSpatialZoneInteractive,
  resolvePublicRoomCounts,
  unlockedAgentsForEvent,
} from '../../src/dev-hq/exec-slice/execSandboxGuard.ts';
import { drawActorStatusChip } from '../../src/dev-hq/exec-slice/execStatusChips.ts';
import { renderBoardroomLiveOledWall } from '../../src/dev-hq/exec-slice/officeCanvasOverlays.ts';
import type { BoardOffice } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';
import type { ActorSpriteKey } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';

function makeRecordingCtx(charWidth = 7) {
  const texts: string[] = [];
  const roundRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    globalAlpha: 1,
    textAlign: 'left',
    textBaseline: 'middle',
    save() {},
    restore() {},
    translate() {},
    scale() {},
    transform() {},
    setLineDash() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() {},
    stroke() {},
    clearRect() {},
    fillRect() {},
    drawImage() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    roundRect(x: number, y: number, w: number, h: number) {
      roundRects.push({ x, y, w, h });
    },
    measureText(text: string) {
      return { width: Array.from(text).length * charWidth };
    },
    fillText(text: string) {
      texts.push(text);
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, roundRects };
}

test('tenant switch clears maps, relay timers, logs, and recreates agents with shared IDs', () => {
  const urls = new Map<string, string | null>([['exec-ceo', 'https://github.com/org/old/pull/1']]);
  const apps = new Map<string, string | null>([['exec-ceo', 'github']]);
  const powers = new Map<string, number>([['exec-ceo', 1]]);
  const props = new Map([['exec-ceo', { coffee: 1, notebook: 1, tablet: 1, documents: 1, headphones: 1 }]]);
  const logs = [{ id: '1', timeLabel: '10:00', actorNickname: 'Anchor', reasonKo: '이전 로그' }];
  const fakeTimer = 42 as unknown as ReturnType<typeof setTimeout>;
  const relayTimers = [fakeTimer];
  const cleared: Array<ReturnType<typeof setTimeout>> = [];

  resetTenantSceneState({
    actorExternalUrlByExec: urls,
    actorSourceAppByExec: apps,
    relayTimers,
    logs,
    screenPowerByExec: powers,
    propAlphasByExec: props,
    clearTimeoutFn: (t) => cleared.push(t),
  });
  assert.equal(urls.size, 0);
  assert.equal(apps.size, 0);
  assert.equal(powers.size, 0);
  assert.equal(props.size, 0);
  assert.equal(logs.length, 0);
  assert.deepEqual(relayTimers, []);
  assert.deepEqual(cleared, [fakeTimer]);

  const agents = createInitialExecutiveAgents(1);
  agents[0].statusKo = 'iNVTRY 이전 상태';
  agents[0].lastBrainThought = '이전 판단';
  agents[0].targetRef = 'PR #999';
  const base = createDefaultInvtryOfficePack();
  const nextPack = {
    ...base,
    packId: 'acme-pack',
    tenant: { ...base.tenant, tenantId: 'acme-ai-studio', brandName: 'ACME AI' },
    agents: base.agents.slice(0, 3).map((a) => ({ ...a, defaultStatusKo: 'ACME 기본 상태' })),
  };
  const sameTenant = reconcilePackAgents({
    agents,
    nextPack: base,
    tenantChanged: false,
    actorSourceAppByExec: new Map([['exec-ceo', 'github']]),
    toValidSpriteKey: (raw) => raw as ActorSpriteKey,
  });
  assert.equal(sameTenant[0].lastBrainThought, '이전 판단');

  const switched = reconcilePackAgents({
    agents,
    nextPack,
    tenantChanged: true,
    actorSourceAppByExec: apps,
    toValidSpriteKey: (raw) => raw as ActorSpriteKey,
  });
  assert.equal(switched[0].bp.id, 'exec-ceo');
  assert.equal(switched[0].lastBrainThought, null);
  assert.equal(switched[0].targetRef, null);
  assert.notEqual(switched[0].statusKo, 'iNVTRY 이전 상태');
  assert.equal(initialOledTelemetryForTenant({ tenantId: 'mooncrew', brandName: 'Mooncrew' }).latestHeadline, 'AI 동료 상태를 읽는 중');
});

test('live-board guard skips board-controlled executives and locks coffee bar when no exec-suite actor is free', () => {
  const agents = createInitialExecutiveAgents(2);
  const prism = { bp: { id: 'dept-cto-stitch', slotType: 'boardroom-seat' as const } };
  const boardOffice: BoardOffice = {
    'exec-ceo': { mode: 'work', count: 1, label: 'Anchor', statusKo: '작업', source: 'self_reported' },
    'exec-aro': { mode: 'work', count: 1, label: 'Mirror', statusKo: '작업', source: 'self_reported' },
    'exec-cto': { mode: 'work', count: 1, label: 'Forge', statusKo: '작업', source: 'self_reported' },
  };
  assert.equal(hasBoardControlledActors(boardOffice), true);
  assert.equal(hasBoardControlledActors(null), false);
  assert.equal(unlockedAgentsForEvent(agents, boardOffice).length, 0);
  assert.equal(isCoffeeBarLockedByBoard([...agents, prism], boardOffice), true);
  assert.equal(isCoffeeBarLockedByBoard(agents, null), false);
});

test('findMatchingAgent returns undefined for unmatched or empty agentId without falling back to CTO', () => {
  const agents = createInitialExecutiveAgents(3);
  assert.equal(findMatchingAgent(agents, 'exec-aro')?.bp.id, 'exec-aro');
  assert.equal(findMatchingAgent(agents, 'forge')?.bp.id, 'exec-cto');
  assert.equal(findMatchingAgent(agents, 'mc-other'), undefined);
  assert.equal(findMatchingAgent(agents, ''), undefined);
});

test('Mooncrew boardroom OLED wall renders Mooncrew summary instead of iNVTRY integration tiles', () => {
  const now = new Date('2026-12-12T10:00:00.000Z');
  const telemetry = buildOledWarRoomTelemetry({
    tenantId: 'mooncrew',
    brandName: 'Mooncrew',
    pendingApprovals: null,
    pendingCommands: null,
    officeStateRead: 'unread',
    integrationsRead: 'unread',
    latestHeadline: 'AI 2명 · 승인 요청 1건 · 작업 중 1명',
    integrations: {},
    mooncrewOffice: {
      kind: 'ready',
      workspaceId: 'ws_1',
      agents: [
        { id: 'a', displayName: 'Alpha', toolKind: 'claude-code', reportedStatus: { status: 'working', note: 'PR 작성', updatedAt: '2026-12-12T09:58:00.000Z' } },
        { id: 'b', displayName: 'Beta', toolKind: 'cursor', reportedStatus: { status: 'blocked', note: '승인 대기', updatedAt: '2026-12-12T09:58:00.000Z' } },
      ],
      approvals: [{ id: 'ap1', agentId: 'b', title: '배포', status: 'pending' }],
    },
    now,
  });
  assert.equal(telemetry.mooncrewSummary?.connectedAgents, 2);
  assert.equal(telemetry.mooncrewSummary?.pendingApprovals, 1);

  const off = makeRecordingCtx();
  const main = makeRecordingCtx();
  const prevDoc = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElement() {
      return { width: 520, height: 240, getContext: () => off.ctx };
    },
  };
  try {
    renderBoardroomLiveOledWall(
      main.ctx,
      [{ u: 0.5, v: 0.3 }, { u: 0.7, v: 0.4 }, { u: 0.7, v: 0.5 }, { u: 0.5, v: 0.4 }],
      { ox: 0, oy: 0, drawW: 1344, drawH: 756, scale: 1 },
      1,
      telemetry,
      0,
    );
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }
  assert.ok(off.texts.includes('Mooncrew · 내 AI 동료'));
  assert.ok(off.texts.includes('AI 2명 · 승인 1건'));
  assert.ok(off.texts.includes('Alpha'));
  assert.ok(off.texts.includes('Beta'));
  assert.ok(off.texts.some((t) => t.includes('작업 1 · 휴식 0 · 막힘 1 · 최근 보고 없음 0')));
  assert.equal(off.texts.some((t) => t.includes('github') || t.includes('읽지 못함') || t.includes('연동 상태를 읽는 중')), false);
});

test('read-only modes disable documents prop and oled-wall zone while keeping window interactive', () => {
  assert.equal(isDeskPropInteractive('documents', false), false);
  assert.equal(isDeskPropInteractive('tablet', false), false);
  assert.equal(isDeskPropInteractive('documents', true), true);
  assert.equal(isSpatialZoneInteractive('oled-wall', false), false);
  assert.equal(isSpatialZoneInteractive('oled-wall', true), true);
  assert.equal(isSpatialZoneInteractive('window', false), true);
});

test('drawActorStatusChip clamps inside a 320px viewport, lifts above faces, and skips unplaceable collisions', () => {
  const rec = makeRecordingCtx(7);
  const chip = { tone: 'working' as const, text: '일하는 중', source: 'self_reported' as const };
  const clamped = drawActorStatusChip(rec.ctx, {
    chip, x: 310, y: 200, uiScale: 0.72, isNoir: true, now: 0, viewport: 320, viewportH: 568, obstacles: [],
  });
  assert.ok(clamped && clamped.x >= 4 && clamped.x + clamped.w <= 316);
  const placed = rec.roundRects.at(-1)!;
  assert.ok(placed.x >= 4 && placed.x + placed.w <= 316);

  const face = { x: 240, y: 185, w: 60, h: 40 };
  const lifted = drawActorStatusChip(rec.ctx, {
    chip, x: 310, y: 200, uiScale: 0.72, isNoir: true, now: 0, viewport: 320, viewportH: 568, obstacles: [face],
  });
  assert.ok(lifted && lifted.y + lifted.h <= face.y - 4);

  const wideRec = makeRecordingCtx(16);
  const shrunk = drawActorStatusChip(wideRec.ctx, {
    chip: { tone: 'blocked', text: '아주 긴 상태 메시지입니다 1234567890', source: 'self_reported' },
    x: 310, y: 260, uiScale: 1, isNoir: true, now: 0, viewport: 320, viewportH: 200, obstacles: [],
  });
  assert.ok(shrunk && shrunk.x >= 4 && shrunk.x + shrunk.w <= 316 && shrunk.y + shrunk.h <= 196);

  const blockedRec = makeRecordingCtx(7);
  const hidden = drawActorStatusChip(blockedRec.ctx, {
    chip, x: 160, y: 18, uiScale: 0.72, isNoir: true, now: 0, viewport: 320, viewportH: 568, obstacles: [{ x: 0, y: 10, w: 320, h: 220 }],
  });
  assert.equal(hidden, null);
  assert.equal(blockedRec.roundRects.length, 0);
});

test('Mooncrew room counts avoid fake defaults and canvas aria-label describes room and navigation', () => {
  assert.deepEqual(
    resolvePublicRoomCounts({ mooncrewMode: true, mooncrewReady: false, snapshotRoomCounts: null, fallbackExecCount: 3, fallbackBoardroomCount: 1 }),
    { execCount: null, boardroomCount: null },
  );
  assert.deepEqual(
    resolvePublicRoomCounts({ mooncrewMode: true, mooncrewReady: true, snapshotRoomCounts: { 'exec-suite': 3, 'boardroom-suite': 2 }, fallbackExecCount: 3, fallbackBoardroomCount: 1 }),
    { execCount: 3, boardroomCount: 2 },
  );
  const loadingLabel = describeOfficeCanvasAriaLabel({
    brandName: 'Mooncrew', activeRoomId: 'exec-suite', mooncrewMode: true, execCount: null, boardroomCount: null,
  });
  assert.match(loadingLabel, /상단 버튼으로 공간을 바꿀 수 있어요/);
  assert.doesNotMatch(loadingLabel, /3명|1명/);

  const readyLabel = describeOfficeCanvasAriaLabel({
    brandName: 'Mooncrew', activeRoomId: 'boardroom-suite', mooncrewMode: true, execCount: 3, boardroomCount: 2,
  });
  assert.match(readyLabel, /현재 공간 대회의실/);
  assert.match(readyLabel, /임원실 AI 3명, 대회의실 AI 2명/);
});
