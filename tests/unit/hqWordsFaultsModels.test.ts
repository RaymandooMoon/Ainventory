// Tests for English/Korean dictionary and model helpers in /dev HQ and their direct callers.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'rolldown/utils';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { BOARD_ACTIVITY_COPY } from '../../src/dev-hq/devHqCopy.ts';
import {
  describeBriefSource,
  describeCommandRoute,
  describeCommandStatus,
} from '../../src/dev-hq/exec-slice/commandDispatchStatus.ts';
import {
  CHECK_STATE_EN,
  CHECK_STATE_KO,
  TASK_STATE_EN,
  TASK_STATE_KO,
  boardCounts,
  checkStateLabel,
  deployText,
  deployTextKo,
  seoulTime,
  taskStateLabel,
  type CheckState,
  type DevBoardDto,
  type TaskState,
} from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';
import { buildOledWarRoomTelemetry } from '../../src/dev-hq/exec-slice/execSandboxGuard.ts';
import {
  renderBoardroomLiveOledWall,
  type OledWarRoomTelemetry,
} from '../../src/dev-hq/exec-slice/officeCanvasOverlays.ts';
import { OFFICE_SKINS } from '../../src/dev-hq/exec-slice/officeSkins.ts';
import {
  STALE_READ_LABEL,
  STALE_READ_LABEL_EN,
  formatIntegrationCheckSummary,
  formatWaitingWorkItems,
  readMarkLabel,
  staleReadLabel,
} from '../../src/dev-hq/exec-slice/sourcedCount.ts';
import type { QueuedCommandItem } from '../../src/dev-hq/exec-slice/OfficeIntegrationsDrawer.tsx';
import type { PendingApprovalItem } from '../../src/dev-hq/exec-slice/ApprovalCommandInboxDrawer.tsx';
import type { DevLiveBoardState } from '../../src/dev-hq/exec-slice/useDevLiveBoard.ts';

const HANGUL_RE = /[\uAC00-\uD7A3\u3131-\u318E]/;
const T0 = Date.parse('2026-12-21T21:00:00Z');

const views = registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' };
    if (!url.endsWith('.tsx')) return next(url, context);
    const source = transformSync(url, readFileSync(new URL(url), 'utf8'), { jsx: { runtime: 'automatic' } }).code;
    return { format: 'module', shortCircuit: true, source };
  },
});
const { ApprovalCommandInboxDrawer } = await import('../../src/dev-hq/exec-slice/ApprovalCommandInboxDrawer.tsx');
const { OfficeIntegrationsDrawer } = await import('../../src/dev-hq/exec-slice/OfficeIntegrationsDrawer.tsx');
const { SaasOnboardingShareDrawer } = await import('../../src/dev-hq/exec-slice/SaasOnboardingShareDrawer.tsx');
const { SourceMark } = await import('../../src/dev-hq/exec-slice/SourcedCount.tsx');
const { DevLiveBoardPanel } = await import('../../src/dev-hq/exec-slice/DevLiveBoard.tsx');
const { createSliceCommandActions } = await import('../../src/dev-hq/exec-slice/execSliceCommandActions.ts');
views.deregister();

function baseCommand(overrides: Partial<QueuedCommandItem> = {}): QueuedCommandItem {
  return {
    id: 'cmd_1',
    agentId: 'exec-cto',
    kind: 'message',
    note: 'Check status',
    status: 'pending',
    createdAtIso: new Date(T0).toISOString(),
    ...overrides,
  };
}

function makeRecordingCanvas() {
  const texts: string[] = [];
  const offCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: 'left',
    textBaseline: 'middle',
    clearRect() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    fillRect() {},
    beginPath() {},
    arc() {},
    fill() {},
    stroke() {},
    roundRect() {},
    fillText(text: string) {
      texts.push(text);
    },
  };
  const stageCtx = {
    globalAlpha: 1,
    save() {},
    transform() {},
    drawImage() {},
    restore() {},
  };
  const doc = {
    createElement() {
      return {
        width: 520,
        height: 240,
        getContext() {
          return offCtx;
        },
      };
    },
  };
  return { texts, stageCtx: stageCtx as unknown as CanvasRenderingContext2D, doc };
}

const FULL_QUAD = [
  { u: 0, v: 0 },
  { u: 1, v: 0 },
  { u: 1, v: 1 },
  { u: 0, v: 1 },
] as const;

const FULL_RECT = { ox: 0, oy: 0, drawW: 520, drawH: 240, scale: 1 };

describe('HQ dictionary and model helpers in English and Korean', () => {
  it('localizes commandDispatchStatus helpers while keeping Korean defaults exact', () => {
    const cases: QueuedCommandItem[] = [
      baseCommand({ status: 'completed' }),
      baseCommand({ status: 'failed' }),
      baseCommand({ status: 'running' }),
      baseCommand({ status: 'pending', dispatchMode: 'oauth-worker', workerOnlineAtDispatch: true }),
      baseCommand({ status: 'pending', dispatchMode: 'oauth-worker', workerOnlineAtDispatch: false, workerJobId: 'j9' }),
      baseCommand({ status: 'pending', dispatchMode: 'mcp-pull' }),
      baseCommand({ status: 'pending' }),
    ];

    for (const cmd of cases) {
      assert.doesNotMatch(describeCommandStatus(cmd, 'en').label, HANGUL_RE);
      assert.equal(describeCommandStatus(cmd).label, describeCommandStatus(cmd, 'ko').label);

      const enRoute = describeCommandRoute(cmd, 'en');
      if (enRoute !== null) assert.doesNotMatch(enRoute, HANGUL_RE);
      assert.equal(describeCommandRoute(cmd), describeCommandRoute(cmd, 'ko'));
    }

    assert.equal(describeCommandStatus(cases[0]).label, '완료');
    assert.equal(describeCommandStatus(cases[0], 'en').label, 'Done');
    assert.equal(describeCommandStatus(cases[3]).label, 'OAuth 워커 수령 대기');
    assert.equal(describeCommandStatus(cases[4]).label, '워커 오프라인 · 대기');
    assert.equal(describeCommandStatus(cases[5]).label, 'MCP 수령 대기 · 실행 안 됨');
    assert.equal(describeCommandRoute(cases[4]), '담당 Forge · CTO · 엔진 미배정 · 워커 오프라인 · 잡 j9');
    assert.equal(describeCommandRoute(cases[4], 'en'), 'Owner Forge · CTO · No engine assigned · worker offline · job j9');
    assert.equal(describeCommandRoute(cases[5]), '담당 Forge · CTO · 엔진 미배정 · MCP Pull 경로');
    assert.equal(describeCommandRoute(cases[5], 'en'), 'Owner Forge · CTO · No engine assigned · MCP Pull');

    const briefCases: QueuedCommandItem[] = [
      baseCommand({ briefMode: 'gemini-live' }),
      baseCommand({ briefMode: 'ain-talk-live' }),
      baseCommand({ briefMode: 'fallback', briefFallbackReason: 'GEMINI_NOT_CONFIGURED' }),
      baseCommand({ briefMode: 'fallback', briefFallbackReason: 'GEMINI_TIMEOUT' }),
      baseCommand({ briefMode: 'fallback', briefFallbackReason: 'GEMINI_ERROR' }),
      baseCommand({ briefMode: 'fallback', briefFallbackReason: 'GEMINI_EMPTY_RESPONSE' }),
      baseCommand({ briefMode: 'fallback', briefFallbackReason: 'RATE_LIMITED' }),
      baseCommand({ briefMode: 'fallback', briefFallbackReason: null }),
    ];

    for (const cmd of briefCases) {
      assert.doesNotMatch(describeBriefSource(cmd, 'en'), HANGUL_RE);
      assert.equal(describeBriefSource(cmd), describeBriefSource(cmd, 'ko'));
    }
    assert.equal(describeBriefSource(briefCases[0]), 'Gemini 2.5 작성');
    assert.equal(describeBriefSource(briefCases[3], 'en'), 'Auto text · Gemini timed out (6s)');
    assert.equal(describeBriefSource(briefCases[7]), '자동 문구 · AI 미사용');
    assert.equal(describeBriefSource(briefCases[7], 'en'), 'Auto text · no AI');
  });

  it('localizes sourcedCount labels and summaries while keeping Korean exports exact', () => {
    assert.equal(STALE_READ_LABEL, '마지막으로 읽은 값');
    assert.equal(STALE_READ_LABEL_EN, 'Last read value');
    assert.equal(staleReadLabel(), '마지막으로 읽은 값');
    assert.equal(staleReadLabel('ko'), '마지막으로 읽은 값');
    assert.equal(staleReadLabel('en'), 'Last read value');
    assert.doesNotMatch(staleReadLabel('en'), HANGUL_RE);

    assert.equal(readMarkLabel('stale', BOARD_ACTIVITY_COPY.ko.sourceKey.labels), '마지막으로 읽은 값');
    assert.equal(readMarkLabel('stale', BOARD_ACTIVITY_COPY.en.sourceKey.labels, 'en'), 'Last read value');
    assert.doesNotMatch(readMarkLabel('stale', BOARD_ACTIVITY_COPY.en.sourceKey.labels, 'en') ?? '', HANGUL_RE);
    assert.equal(readMarkLabel('read', BOARD_ACTIVITY_COPY.en.sourceKey.labels, 'en'), 'Measured directly');
    assert.equal(readMarkLabel('unread', BOARD_ACTIVITY_COPY.en.sourceKey.labels, 'en'), 'Not connected');

    assert.equal(
      formatIntegrationCheckSummary({ checked: 2, ok: 1, failed: 1, unchecked: 4, total: 6 }, 'ko'),
      '연결 확인 2곳 중 1곳 정상 · 실패 1곳 · 미확인 4곳',
    );
    const enSummary = formatIntegrationCheckSummary({ checked: 2, ok: 1, failed: 1, unchecked: 4, total: 6 }, 'en');
    assert.doesNotMatch(enSummary, HANGUL_RE);

    const waitingEn = formatWaitingWorkItems(
      {
        github: { id: 'github', waitingCount: 3, waitingTruncated: true },
        antigravity: { id: 'antigravity', waitingCount: 2 },
        gcp: { id: 'gcp', labelKo: 'GCP', waitingCount: 1 },
      },
      'en',
    );
    for (const line of waitingEn) assert.doesNotMatch(line, HANGUL_RE, line);
  });

  it('provides English names and taglines for every office skin without changing Korean copy', () => {
    assert.equal(OFFICE_SKINS.length, 4);
    for (const skin of OFFICE_SKINS) {
      assert.ok(skin.nameEn.length > 0);
      assert.ok(skin.taglineEn.length > 0);
      assert.doesNotMatch(skin.nameEn, HANGUL_RE, skin.id);
      assert.doesNotMatch(skin.taglineEn, HANGUL_RE, skin.id);
    }
    assert.equal(OFFICE_SKINS[0].nameKo, 'Apple 모노크롬');
    assert.equal(OFFICE_SKINS[0].nameEn, 'Apple Monochrome');
    assert.equal(OFFICE_SKINS[3].nameKo, '미드나잇 시안');
    assert.equal(OFFICE_SKINS[3].nameEn, 'Midnight Cyan');
  });

  it('localizes devLiveBoardModel states, time, deploy text, and boardCounts reasons', () => {
    const taskStates: readonly TaskState[] = ['working', 'needs_you', 'waiting', 'blocked', 'done'];
    for (const st of taskStates) {
      assert.equal(taskStateLabel(st), TASK_STATE_KO[st]);
      assert.equal(taskStateLabel(st, 'ko'), TASK_STATE_KO[st]);
      assert.equal(taskStateLabel(st, 'en'), TASK_STATE_EN[st]);
      assert.doesNotMatch(taskStateLabel(st, 'en'), HANGUL_RE, st);
    }

    const checkStates: readonly CheckState[] = ['passed', 'running', 'failed', 'cancelled', 'unknown', 'none', 'unreadable'];
    for (const st of checkStates) {
      assert.equal(checkStateLabel(st), CHECK_STATE_KO[st]);
      assert.equal(checkStateLabel(st, 'ko'), CHECK_STATE_KO[st]);
      assert.equal(checkStateLabel(st, 'en'), CHECK_STATE_EN[st]);
      assert.doesNotMatch(checkStateLabel(st, 'en'), HANGUL_RE, st);
    }

    assert.equal(seoulTime(null), '시각 없음');
    assert.equal(seoulTime(null, T0, 'ko'), '시각 없음');
    assert.equal(seoulTime(null, T0, 'en'), 'no time');
    assert.doesNotMatch(seoulTime(null, T0, 'en'), HANGUL_RE);

    assert.equal(deployText([]).text, '배포 기록 없음');
    assert.equal(deployText([], 'en').text, 'No deploy record');
    assert.deepEqual(deployTextKo([{ labelKo: '웹', state: 'waiting' }]), { text: '웹 배포 대기', waiting: true });
    assert.deepEqual(deployText([{ labelKo: 'Web', state: 'waiting' }], 'en'), { text: 'Web deploy pending', waiting: true });
    assert.equal(deployText([{ labelKo: 'Web', state: 'unknown' }], 'en').text, 'Could not verify');
    assert.equal(deployText([{ labelKo: 'Web', state: 'not_needed' }], 'en').text, 'Nothing to deploy');
    assert.equal(deployText([{ labelKo: 'Web', state: 'live' }], 'en').text, 'Live');

    const board = {
      ok: true,
      generatedAtIso: new Date(T0).toISOString(),
      github: {
        auth: 'token',
        refreshSeconds: 45,
        repos: [
          {
            id: 'chemi',
            labelKo: 'Chemi',
            status: 'error',
            reason: 'NO_ACCESS',
            measuredAtIso: new Date(T0).toISOString(),
          },
        ],
      },
      approvals: { measuredAtIso: new Date(T0).toISOString(), count: 0, items: [] },
    } as unknown as DevBoardDto;

    assert.deepEqual(boardCounts(board).missingReasons, ['Chemi: 등록된 토큰에 이 저장소의 검사 기록을 읽을 권한이 없어요']);
    const enCounts = boardCounts(board, 'en');
    assert.equal(enCounts.missingReasons.length, 1);
    assert.doesNotMatch(enCounts.missingReasons[0], HANGUL_RE);
  });

  it('produces zero Korean text in execSliceCommandActions English notices and practice items', async () => {
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const prevFetch = globalThis.fetch;
    Object.defineProperty(globalThis, 'window', {
      value: { setTimeout: () => 0 },
      configurable: true,
      writable: true,
    });

    try {
      const runForLocale = async (locale: 'ko' | 'en') => {
        const notices: string[] = [];
        const toasts: string[] = [];
        const events: { title: string }[] = [];
        const approvals: PendingApprovalItem[] = [];
        let fetchMode: 'ok' | 'conflict' | 'in_progress' | 'unauth' | 'server_error' | 'throw' = 'ok';

        globalThis.fetch = (async () => {
          if (fetchMode === 'throw') throw new Error('network');
          if (fetchMode === 'ok') {
            return new Response(JSON.stringify({ ok: true, command: baseCommand() }), { status: 200 });
          }
          if (fetchMode === 'in_progress') {
            return new Response(JSON.stringify({ ok: false, error: 'APPROVAL_IN_PROGRESS' }), { status: 409 });
          }
          if (fetchMode === 'conflict') {
            return new Response(JSON.stringify({ ok: false }), { status: 409 });
          }
          if (fetchMode === 'unauth') {
            return new Response(JSON.stringify({ ok: false }), { status: 401 });
          }
          return new Response(JSON.stringify({ ok: false }), { status: 500 });
        }) as unknown as typeof fetch;

        const state = {
          locale,
          ctrlRef: {
            current: {
              playSoundCue() {},
              handlePlatformBridgeEvent(ev: { title: string }) {
                events.push(ev);
              },
              triggerRelayBriefing() {},
              triggerAppEvent() {},
            },
          },
          tenantGenerationRef: { current: 1 },
          rehydrateStateRef: { current: null },
          setSpatialToast(msg: string | null) {
            if (msg) toasts.push(msg);
          },
          decidingApprovalRef: { current: null as string | null },
          pack: { tenant: { tenantId: 'invtry-hq', githubRepo: 'o/r' } },
          setPack() {},
          setActivePackKey() {},
          setAllApprovals(updater: PendingApprovalItem[] | ((prev: PendingApprovalItem[]) => PendingApprovalItem[])) {
            const next = typeof updater === 'function' ? updater(approvals) : updater;
            approvals.splice(0, approvals.length, ...next);
          },
          setCommands() {},
          setLatestHeadline() {},
          setSyncingApprovals() {},
          setSyncNotice() {},
          commandInput: '',
          setCommandInput() {},
          commandSending: false,
          setCommandSending() {},
          setCommandFeedback() {},
          globalCommandInput: '',
          setGlobalCommandInput() {},
          setGlobalCommandNotice(n: { text: string } | null) {
            if (n) notices.push(n.text);
          },
          handleRunLiveProbe: async () => {},
          selectedLive: { id: 'exec-ceo' },
        };

        const actions = createSliceCommandActions(state as unknown as Parameters<typeof createSliceCommandActions>[0]);
        await actions.handleSendGlobalSlashCommand(undefined, '/goal ship dashboard');
        await actions.handleSendGlobalSlashCommand(undefined, '/deploy now');
        actions.handleTriggerAdapterSample('github');
        actions.handleTriggerAdapterSample('stitch');
        actions.handleTriggerLiveMcpApproval();

        const simItem = approvals[0];
        const simExec = await actions.handleExecuteApproval(simItem);
        const realItem: PendingApprovalItem = {
          id: 'real_1',
          agentId: 'exec-cto',
          sourceApp: 'github',
          title: 'PR #1',
          status: 'pending',
        };
        const okExec = await actions.handleExecuteApproval(realItem);
        fetchMode = 'server_error';
        const failExec = await actions.handleExecuteApproval(realItem);
        fetchMode = 'throw';
        const throwExec = await actions.handleExecuteApproval(realItem);

        await actions.handleApprovalDecision(simItem, 'approve');
        await actions.handleApprovalDecision(simItem, 'reject');
        fetchMode = 'in_progress';
        await actions.handleApprovalDecision(realItem, 'approve');
        fetchMode = 'conflict';
        await actions.handleApprovalDecision(realItem, 'reject');
        fetchMode = 'unauth';
        await actions.handleApprovalDecision(realItem, 'approve');
        fetchMode = 'server_error';
        await actions.handleApprovalDecision(realItem, 'reject');
        fetchMode = 'throw';
        await actions.handleApprovalDecision(realItem, 'approve');

        return {
          notices,
          toasts,
          events: events.map((e) => e.title),
          approvals: approvals.flatMap((a) => [a.title, a.summary ?? '']),
          execTexts: [simExec.summary ?? '', okExec.summary ?? '', failExec.error ?? '', throwExec.error ?? ''],
        };
      };

      const en = await runForLocale('en');
      const allEn = [...en.notices, ...en.toasts, ...en.events, ...en.approvals, ...en.execTexts];
      assert.ok(allEn.length >= 16);
      for (const text of allEn) assert.doesNotMatch(text, HANGUL_RE, text);

      const ko = await runForLocale('ko');
      assert.equal(ko.notices[0], 'CEO→CTO→ARO 3단계 분해 및 큐 적재 완료');
      assert.equal(ko.execTexts[0], '연출 항목을 로컬에서만 승인 처리했습니다.');
      assert.equal(ko.execTexts[1], '2단계 실행 완료');
      assert.equal(ko.execTexts[2], '실행 실패 (HTTP 500)');
      assert.equal(ko.execTexts[3], '실행 API 연결에 실패했습니다.');
    } finally {
      globalThis.fetch = prevFetch;
      if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
      else delete (globalThis as { window?: unknown }).window;
    }
  });

  it('draws zero Korean text on the OLED wall in English for both iNVTRY and Mooncrew', () => {
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const rec = makeRecordingCanvas();
    Object.defineProperty(globalThis, 'document', {
      value: rec.doc,
      configurable: true,
      writable: true,
    });

    try {
      const invtryTelemetry = buildOledWarRoomTelemetry({
        tenantId: 'invtry-hq',
        locale: 'en',
        brandName: 'iNVTRY',
        pendingApprovals: 1,
        pendingCommands: 2,
        officeStateRead: 'stale',
        integrationsRead: 'unread',
        latestHeadline: '',
        integrations: {},
      });
      assert.equal(invtryTelemetry.locale, 'en');
      renderBoardroomLiveOledWall(rec.stageCtx, FULL_QUAD, FULL_RECT, 1, invtryTelemetry, T0);
      assert.ok(rec.texts.includes('iNVTRY · Last read value'));
      assert.ok(rec.texts.includes('Approvals 1 · Queue 2'));
      for (const text of rec.texts) assert.doesNotMatch(text, HANGUL_RE, text);

      rec.texts.length = 0;
      const mooncrewTelemetry: OledWarRoomTelemetry = {
        tenantId: 'mooncrew',
        locale: 'en',
        brandName: 'Mooncrew',
        accentHex: '#38BDF8',
        pendingApprovals: 0,
        pendingCommands: 0,
        integrationsRead: true,
        latestHeadline: '',
        integrations: {},
        mooncrewSummary: {
          connectedAgents: 2,
          pendingApprovals: 1,
          workingCount: 1,
          breakCount: 0,
          blockedCount: 0,
          notConnectedCount: 1,
          items: [
            { name: 'Agent A', tone: 'working', statusText: 'Running' },
            { name: 'Agent B', tone: 'idle', statusText: '' },
          ],
        },
      };
      renderBoardroomLiveOledWall(rec.stageCtx, FULL_QUAD, FULL_RECT, 1, mooncrewTelemetry, T0);
      assert.ok(rec.texts.includes('Mooncrew · My AI crew'));
      assert.ok(rec.texts.includes('2 AI · 1 approval'));
      assert.ok(rec.texts.includes('No recent report'));
      assert.ok(rec.texts.includes('Working 1 · Break 0 · Blocked 0 · No recent report 1'));
      for (const text of rec.texts) assert.doesNotMatch(text, HANGUL_RE, text);

      rec.texts.length = 0;
      renderBoardroomLiveOledWall(rec.stageCtx, FULL_QUAD, FULL_RECT, 1, { ...mooncrewTelemetry, locale: 'ko' }, T0);
      assert.ok(rec.texts.includes('Mooncrew · 내 AI 동료'));
      assert.ok(rec.texts.includes('AI 2명 · 승인 1건'));
    } finally {
      if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
      else delete (globalThis as { document?: unknown }).document;
    }
  });

  it('renders English dictionary and model values in the updated caller components', () => {
    const sourceMarkHtml = renderToStaticMarkup(
      createElement(SourceMark, { kind: 'measured', isNoir: true, locale: 'en' }),
    );
    assert.ok(sourceMarkHtml.includes('Measured directly'));
    assert.doesNotMatch(sourceMarkHtml, HANGUL_RE);

    const skinsHtml = renderToStaticMarkup(
      createElement(SaasOnboardingShareDrawer, {
        locale: 'en',
        isNoir: true,
        tenantId: 'invtry-hq',
        brandName: 'iNVTRY',
        githubRepo: 'o/r',
        activeSkinId: 'apple-mono',
        initialTab: 'skins',
        onSelectSkin: () => {},
        onQuickWorkspaceApply: async () => ({ ok: true, message: 'ok' }),
        onSendTestSignal: async () => ({ ok: true, message: 'ok' }),
        onOpenPublicPreview: () => {},
        onClose: () => {},
      }),
    );
    for (const skin of OFFICE_SKINS) {
      assert.ok(skinsHtml.includes(skin.nameEn), skin.nameEn);
      assert.ok(skinsHtml.includes(skin.taglineEn), skin.taglineEn);
      assert.equal(skinsHtml.includes(skin.nameKo), false, skin.nameKo);
    }

    const inboxCmdHtml = renderToStaticMarkup(
      createElement(ApprovalCommandInboxDrawer, {
        locale: 'en',
        isNoir: true,
        brandName: 'iNVTRY',
        initialTab: 'commands',
        officeStateRead: 'stale',
        approvals: [],
        commands: [
          baseCommand({
            dispatchMode: 'oauth-worker',
            workerOnlineAtDispatch: true,
            assignedEngine: 'codex',
            workerHostLabel: 'vm-1',
            workerJobId: 'job_42',
            aiBrief: 'Ready',
            briefMode: 'fallback',
            briefFallbackReason: 'GEMINI_TIMEOUT',
          }),
        ],
        syncingApprovals: false,
        syncNotice: null,
        onSyncLiveApprovals: async () => {},
        onDecideApproval: async () => {},
        onExecuteApproval: async () => ({ ok: true }),
        onTriggerRelayBriefing: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(inboxCmdHtml.includes('Last read value'));
    assert.ok(inboxCmdHtml.includes('Waiting for OAuth worker'));
    assert.ok(inboxCmdHtml.includes('Owner Forge · CTO · codex · vm-1 online · job job_42'));
    assert.ok(inboxCmdHtml.includes('Auto text · Gemini timed out (6s)'));
    assert.equal(inboxCmdHtml.includes('마지막으로 읽은 값'), false);
    assert.equal(inboxCmdHtml.includes('OAuth 워커 수령 대기'), false);

    const integrationsHtml = renderToStaticMarkup(
      createElement(OfficeIntegrationsDrawer, {
        locale: 'en',
        isNoir: true,
        tenantId: 'invtry-hq',
        brandName: 'iNVTRY',
        integrations: {
          github: {
            id: 'github',
            labelKo: 'GitHub',
            status: 'ok',
            connection: 'ok',
            connectionCheckedAtIso: new Date(T0).toISOString(),
            summary: 'ok',
            metric: '2 PR',
            updatedAtIso: new Date(T0).toISOString(),
            externalUrl: null,
            waitingCount: 2,
          },
        },
        commands: [],
        officeStateRead: 'stale',
        integrationsRead: 'stale',
        probing: false,
        onRunLiveProbe: () => {},
        onTriggerSampleSignal: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(integrationsHtml.includes('Last read value'));
    assert.ok(integrationsHtml.includes('Open PRs 2'));
    assert.equal(integrationsHtml.includes('마지막으로 읽은 값'), false);
    assert.equal(integrationsHtml.includes('열린 PR 2건'), false);

    const boardState: DevLiveBoardState = {
      status: 'ready',
      board: {
        ok: true,
        generatedAtIso: new Date(T0).toISOString(),
        github: {
          auth: 'token',
          refreshSeconds: 45,
          repos: [
            {
              id: 'invtry',
              labelKo: 'iNVTRY',
              status: 'ok',
              reason: null,
              measuredAtIso: new Date(T0).toISOString(),
              openPrs: [
                {
                  number: 1,
                  title: 'Test PR',
                  url: null,
                  draft: false,
                  updatedAtIso: null,
                  checks: { state: 'passed', failed: [], atIso: null },
                },
              ],
              merged: [
                {
                  number: 2,
                  title: 'Merged PR',
                  url: null,
                  mergedAtIso: null,
                  deploy: [{ target: 'web', labelKo: 'Web', state: 'waiting' }],
                },
              ],
              production: [],
              mainChecks: { state: 'failed', failed: ['CI'], atIso: null },
            },
          ],
        },
        approvals: { measuredAtIso: new Date(T0).toISOString(), count: 0, items: [] },
        claude: {
          status: 'ok',
          writtenAtIso: null,
          tasks: [{ title: 'Build UI', project: 'hq', state: 'working', step: 'edit', needs: '', updatedAtIso: null }],
          engines: [],
        },
      },
      lock: null,
      now: T0,
      locale: 'en',
      activity: { rows: [], needsYou: [], office: null },
      activityEntries: { rows: [], needsYou: [] },
      recentEndedTasks: [],
      recentEndedStale: false,
      recentEndedLastCheckedIso: null,
      speech: {},
      copy: BOARD_ACTIVITY_COPY.en,
      refreshing: false,
      refresh: () => {},
    };
    const boardHtml = renderToStaticMarkup(createElement(DevLiveBoardPanel, { state: boardState, isNoir: true }));
    assert.ok(boardHtml.includes('Working'));
    assert.ok(boardHtml.includes('Passed'));
    assert.ok(boardHtml.includes('Failed'));
    assert.ok(boardHtml.includes('Web deploy pending'));
    assert.ok(boardHtml.includes('no time'));
    assert.equal(boardHtml.includes('시각 없음'), false);
    assert.equal(boardHtml.includes('배포 대기'), false);
  });
});
