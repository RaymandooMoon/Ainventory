// Tests for zero leaked Korean in English renders of DevLiveBoard, LiveProjectMonitorDrawer,
// SaasOnboardingShareDrawer, and execSliceDrawersView, while keeping Korean renders exact.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'rolldown/utils';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { BOARD_ACTIVITY_COPY } from '../../src/dev-hq/devHqCopy.ts';
import type { DevBoardDto } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';
import type {
  ExecutiveActivityRecord,
} from '../../src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx';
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
const { DevLiveBoardPanel, DevLiveBoardStrip } = await import('../../src/dev-hq/exec-slice/DevLiveBoard.tsx');
const { LiveProjectMonitorDrawer } = await import('../../src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx');
const { SaasOnboardingShareDrawer } = await import('../../src/dev-hq/exec-slice/SaasOnboardingShareDrawer.tsx');
const { renderBottomDock, renderDrawers } = await import('../../src/dev-hq/exec-slice/execSliceDrawersView.tsx');
views.deregister();

function makeBoard(refreshSeconds = 45): DevBoardDto {
  const nowIso = new Date(T0).toISOString();
  const oldIso = new Date(T0 - 7 * 60 * 60_000).toISOString();
  return {
    ok: true,
    generatedAtIso: nowIso,
    github: {
      auth: 'token',
      refreshSeconds,
      repos: [
        {
          id: 'invtry',
          labelKo: 'iNVTRY',
          status: 'ok',
          reason: null,
          stale: true,
          measuredAtIso: nowIso,
          failuresSinceIso: nowIso,
          failures: [
            { name: 'CI', where: 'PR #1', url: null, failedAtIso: nowIso, retrying: true },
          ],
          openPrs: [
            {
              number: 1,
              title: 'Open PR',
              url: 'https://github.com/o/r/pull/1',
              draft: true,
              updatedAtIso: null,
              checks: { state: 'failed', failed: ['CI'], atIso: nowIso },
            },
          ],
          merged: [
            {
              number: 2,
              title: 'Merged PR',
              url: null,
              mergedAtIso: nowIso,
              deploy: [{ target: 'web', labelKo: 'Web', state: 'waiting' }],
            },
          ],
          production: [
            { target: 'web', labelKo: 'Web', ok: true, reason: null, sha: null, title: null, deployedAtIso: null },
            { target: 'api', labelKo: 'API', ok: true, reason: null, sha: 'abcdef1234', title: 'Release', deployedAtIso: nowIso },
          ],
          mainChecks: { state: 'passed', failed: [], atIso: nowIso },
        },
        {
          id: 'emptyrepo',
          labelKo: 'EmptyRepo',
          status: 'ok',
          reason: null,
          measuredAtIso: nowIso,
          failures: [],
          openPrs: [],
          merged: [],
          production: [],
        },
        {
          id: 'chemi',
          labelKo: 'Chemi',
          status: 'error',
          reason: 'NO_ACCESS',
          measuredAtIso: nowIso,
        },
      ],
    },
    approvals: {
      measuredAtIso: nowIso,
      count: 2,
      items: [{ id: 'a1', title: 'Approval 1', createdAtIso: nowIso }],
    },
    claude: {
      status: 'ok',
      writtenAtIso: oldIso,
      tasks: [
        { title: 'Task A', project: 'hq', state: 'needs_you', step: '', needs: '', updatedAtIso: nowIso },
        { title: 'Task B', project: 'hq', state: 'working', step: 'editing', needs: '', updatedAtIso: nowIso },
      ],
      engines: [
        { name: 'Gemini', fiveHourLeftPct: null, weeklyLeftPct: 80, measuredAtIso: nowIso },
      ],
    },
  };
}

function makeBoardState(overrides: Partial<DevLiveBoardState> = {}): DevLiveBoardState {
  const locale = overrides.locale ?? 'en';
  return {
    status: 'ready',
    board: makeBoard(),
    lock: null,
    now: T0,
    locale,
    activity: { rows: [], needsYou: [], office: null },
    activityEntries: { rows: [], needsYou: [] },
    recentEndedTasks: [],
    recentEndedStale: false,
    recentEndedLastCheckedIso: null,
    speech: {},
    copy: BOARD_ACTIVITY_COPY[locale],
    refreshing: false,
    refresh: () => {},
    ...overrides,
  };
}

function makeDockViewModel(overrides: Record<string, unknown> = {}) {
  const locale = (overrides.locale === 'ko' ? 'ko' : 'en') as 'ko' | 'en';
  return {
    ctrlRef: { current: null },
    pack: { tenant: { tenantId: 'invtry-hq', brandName: 'iNVTRY' }, agents: [{ id: 'exec-ceo' }] },
    solarHour: 13.5,
    setSolarHour: () => {},
    weather: 'rain',
    setWeather: () => {},
    weatherLevel: 2,
    setWeatherLevel: () => {},
    showWalkmask: false,
    setShowWalkmask: () => {},
    hudHidden: false,
    integrationsRead: 'unread',
    publicViewMode: false,
    sandboxMode: true,
    setSandboxMode: () => {},
    snapshot: {
      actors: [{ id: 'exec-cto', nickname: 'Forge' }],
      autonomousRoamEnabled: true,
      autoDirectorEnabled: false,
    },
    bridgeConnected: true,
    officeStateRead: 'read',
    latestHeadline: 'All clear',
    commandSending: false,
    globalCommandInput: '',
    setGlobalCommandInput: () => {},
    globalCommandNotice: null,
    brainThinkingAgentId: 'exec-cto',
    lastBrainBanner: null,
    approvals: [],
    activeSkin: {
      borderAccent: 'rgba(255,255,255,0.14)',
      surfaceTintNoir: 'rgba(14,15,18,0.9)',
      surfaceTintDay: 'rgba(241,242,237,0.92)',
    },
    toggleRightDrawer: () => {},
    handleSendGlobalSlashCommand: async () => {},
    handleTriggerLiveMcpApproval: () => {},
    isNoir: true,
    boardroomCount: 1,
    integrationChecks: { checked: 2, ok: 2, failed: 0, unchecked: 4, total: 6 },
    waitingWorkText: 'Open PRs 2',
    pendingCommandCount: 1,
    boardCopy: BOARD_ACTIVITY_COPY[locale],
    locale,
    chairmanAuthenticated: false,
    rightDrawer: 'none',
    setRightDrawer: () => {},
    ...overrides,
  };
}

describe('English UI renders for DevLiveBoard, monitor, setup drawer, and bottom dock', () => {
  it('renders DevLiveBoardStrip and DevLiveBoardPanel with zero Korean in English and exact Korean defaults', () => {
    const locks = [
      { kind: 'signed_out' as const },
      { kind: 'other_account' as const, account: 'a@b.test' },
      { kind: 'session_missing' as const },
    ];
    for (const lock of locks) {
      const stripHtml = renderToStaticMarkup(
        createElement(DevLiveBoardStrip, {
          state: makeBoardState({ status: 'locked', board: null, lock, locale: 'en' }),
          isNoir: true,
          collapsed: false,
          onToggle: () => {},
          onOpen: () => {},
        }),
      );
      assert.doesNotMatch(stripHtml, HANGUL_RE, lock.kind);
    }

    const errorHtml = renderToStaticMarkup(
      createElement(DevLiveBoardStrip, {
        state: makeBoardState({ status: 'error', locale: 'en' }),
        isNoir: true,
        collapsed: false,
        onToggle: () => {},
        onOpen: () => {},
      }),
    );
    assert.ok(errorHtml.includes('Showing the last read values below.'));
    assert.doesNotMatch(errorHtml, HANGUL_RE);

    const panelEn = renderToStaticMarkup(
      createElement(DevLiveBoardPanel, {
        state: makeBoardState({ board: makeBoard(120), locale: 'en' }),
        isNoir: true,
      }),
    );
    assert.ok(panelEn.includes('Needs your input'));
    assert.ok(panelEn.includes('Claude tasks'));
    assert.ok(panelEn.includes('AI engine quota left'));
    assert.ok(panelEn.includes('Approve in /dev inbox'));
    assert.ok(panelEn.includes('Showing 1 of 2 inbox approvals.'));
    assert.ok(panelEn.includes('No deploy record on GitHub'));
    assert.ok(panelEn.includes('No checks are failing right now.'));
    assert.ok(panelEn.includes('No open PRs.'));
    assert.ok(panelEn.includes('No recently merged PRs.'));
    assert.ok(panelEn.includes('Screen refreshes every 30s and GitHub every 2m. Times are in Seoul time.'));
    assert.doesNotMatch(panelEn, HANGUL_RE);

    const panelKo = renderToStaticMarkup(
      createElement(DevLiveBoardPanel, {
        state: makeBoardState({ locale: 'ko' }),
        isNoir: true,
      }),
    );
    assert.ok(panelKo.includes('내 확인이 필요한 것'));
    assert.ok(panelKo.includes('실패한 검사'));
    assert.ok(panelKo.includes('AI 엔진 남은 한도'));
    assert.ok(panelKo.includes('인박스 결재 2건 중 1건만 보여요.'));
    assert.ok(panelKo.includes('Web 배포 대기'));
  });

  it('renders LiveProjectMonitorDrawer movements and board views with zero Korean in English', () => {
    const actors = [
      {
        id: 'exec-cto',
        nickname: 'Forge',
        roleBadge: 'CTO',
        activity: 'WALKING',
        projectArea: 'secrets',
        targetRef: 'src/index.ts',
        actionLocationLabelKo: '대회의실 이동 중',
        actionLocationLabel: 'Going to boardroom',
        statusSource: 'measured',
        actionMeaningKo: 'Checking files',
        lastBrainThought: null,
        statusKo: 'Working',
      },
    ];
    const activityLog: ExecutiveActivityRecord[] = [
      {
        id: 'log_1',
        timestampIso: new Date(T0).toISOString(),
        agentId: 'exec-cto',
        agentName: 'Forge',
        role: 'CTO',
        source: 'vm-session',
        action: 'VM_CODE',
        targetZone: 'desk',
        projectArea: 'codebase',
        targetRef: 'src/index.ts',
        meaningKo: 'Editing file',
        modelId: 'codex',
      },
      {
        id: 'log_2',
        timestampIso: new Date(T0).toISOString(),
        agentId: 'exec-aro',
        agentName: 'Mirror',
        role: 'ARO',
        source: 'oauth-worker',
        action: 'VM_AUDIT',
        targetZone: 'desk',
        projectArea: 'approvals',
        targetRef: null,
        meaningKo: 'Reviewing PR',
        modelId: 'claude',
      },
      {
        id: 'log_3',
        timestampIso: new Date(T0).toISOString(),
        agentId: 'exec-ceo',
        agentName: 'Anchor',
        role: 'CEO',
        source: 'autonomous',
        action: 'COFFEE',
        targetZone: 'bar',
        projectArea: 'break',
        targetRef: null,
        meaningKo: 'Coffee break',
        modelId: null,
      },
    ];

    const movementsHtml = renderToStaticMarkup(
      createElement(LiveProjectMonitorDrawer, {
        isNoir: true,
        locale: 'en',
        tenantId: 'invtry-hq',
        brandName: 'iNVTRY',
        devBoard: null,
        actors: actors as unknown as Parameters<typeof LiveProjectMonitorDrawer>[0]['actors'],
        projectSnapshot: null,
        activityLog,
        integrations: {},
        refreshing: false,
        thinkingAgentId: 'exec-cto',
        onRefreshProject: () => {},
        onFocusActor: () => {},
        onTriggerThink: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(movementsHtml.includes('Project activity monitor'));
    assert.ok(movementsHtml.includes('Office activity'));
    assert.ok(movementsHtml.includes('Project status'));
    assert.ok(movementsHtml.includes('Deciding…'));
    assert.ok(movementsHtml.includes('P0 ops secrets'));
    assert.ok(movementsHtml.includes('VM code'));
    assert.ok(movementsHtml.includes('VM audit'));
    assert.ok(movementsHtml.includes('Espresso break'));
    assert.ok(movementsHtml.includes('OAuth worker'));
    assert.ok(movementsHtml.includes('Auto'));
    assert.ok(movementsHtml.includes('Decide again'));
    assert.ok(!movementsHtml.includes('대회의실 이동 중'));
    assert.ok(movementsHtml.includes('VM only'));
    assert.doesNotMatch(movementsHtml, HANGUL_RE);

    const idleEnHtml = renderToStaticMarkup(
      createElement(LiveProjectMonitorDrawer, {
        isNoir: true,
        locale: 'en',
        tenantId: 'invtry-hq',
        brandName: 'iNVTRY',
        devBoard: null,
        actors: actors as unknown as Parameters<typeof LiveProjectMonitorDrawer>[0]['actors'],
        projectSnapshot: null,
        activityLog,
        integrations: {},
        refreshing: false,
        thinkingAgentId: null,
        onRefreshProject: () => {},
        onFocusActor: () => {},
        onTriggerThink: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(idleEnHtml.includes('Going to boardroom'));
    assert.doesNotMatch(idleEnHtml, HANGUL_RE);

    const boardHtml = renderToStaticMarkup(
      createElement(LiveProjectMonitorDrawer, {
        isNoir: true,
        locale: 'en',
        tenantId: 'invtry-hq',
        brandName: 'iNVTRY',
        devBoard: makeBoardState({ locale: 'en' }),
        actors: [],
        projectSnapshot: null,
        activityLog: [],
        integrations: {},
        refreshing: false,
        thinkingAgentId: null,
        onRefreshProject: () => {},
        onFocusActor: () => {},
        onTriggerThink: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(boardHtml.includes('Development board'));
    assert.ok(boardHtml.includes('Dev board'));
    assert.ok(boardHtml.includes('Code · Secrets'));
    assert.doesNotMatch(boardHtml, HANGUL_RE);

    const koHtml = renderToStaticMarkup(
      createElement(LiveProjectMonitorDrawer, {
        isNoir: true,
        locale: 'ko',
        tenantId: 'invtry-hq',
        brandName: 'iNVTRY',
        devBoard: null,
        actors: actors as unknown as Parameters<typeof LiveProjectMonitorDrawer>[0]['actors'],
        projectSnapshot: null,
        activityLog,
        integrations: {},
        refreshing: false,
        thinkingAgentId: null,
        onRefreshProject: () => {},
        onFocusActor: () => {},
        onTriggerThink: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(koHtml.includes('실 프로젝트 동작 모니터'));
    assert.ok(koHtml.includes('대회의실 이동 중'));
    assert.ok(koHtml.includes('실무 재판단'));
    assert.ok(koHtml.includes('VM 구현'));
  });

  it('renders all three SaasOnboardingShareDrawer tabs with zero Korean in English', () => {
    for (const initialTab of ['onboard', 'share', 'skins'] as const) {
      const html = renderToStaticMarkup(
        createElement(SaasOnboardingShareDrawer, {
          locale: 'en',
          isNoir: true,
          tenantId: 'invtry-hq',
          brandName: 'iNVTRY',
          githubRepo: 'o/r',
          activeSkinId: 'apple-mono',
          initialTab,
          onSelectSkin: () => {},
          onQuickWorkspaceApply: async () => ({ ok: true, message: 'ok' }),
          onSendTestSignal: async () => ({ ok: true, message: 'ok' }),
          onOpenPublicPreview: () => {},
          onClose: () => {},
        }),
      );
      assert.doesNotMatch(html, HANGUL_RE, initialTab);
    }

    const koShare = renderToStaticMarkup(
      createElement(SaasOnboardingShareDrawer, {
        locale: 'ko',
        isNoir: true,
        tenantId: 'invtry-hq',
        brandName: 'iNVTRY',
        githubRepo: 'o/r',
        activeSkinId: 'apple-mono',
        initialTab: 'share',
        onSelectSkin: () => {},
        onQuickWorkspaceApply: async () => ({ ok: true, message: 'ok' }),
        onSendTestSignal: async () => ({ ok: true, message: 'ok' }),
        onOpenPublicPreview: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(koShare.includes('프라이버시 자동 마스킹 미리보기'));
    assert.ok(koShare.includes('공개 뷰 미리보기 →'));
  });

  it('renders execSliceDrawersView logs drawer and bottom dock with zero Korean in English', () => {
    const logsView = makeDockViewModel({
      locale: 'en',
      rightDrawer: 'logs',
      snapshot: {
        actors: [],
        logs: [{ id: 'l1', timeLabel: '12:00', actorNickname: 'Forge', reasonKo: 'Checked status' }],
      },
    });
    const logsHtml = renderToStaticMarkup(
      renderDrawers(logsView as unknown as Parameters<typeof renderDrawers>[0], null),
    );
    assert.ok(logsHtml.includes('Decision and integration log'));
    assert.doesNotMatch(logsHtml, HANGUL_RE);

    const lockedDevBoard = makeBoardState({
      activity: {
        rows: [],
        needsYou: [],
        office: { 'exec-cto': { mode: 'work', count: 1, label: 'Forge', statusKo: 'Working', source: 'self_reported' } },
      },
    });
    const dockEn = renderToStaticMarkup(
      renderBottomDock(
        makeDockViewModel({ locale: 'en', integrationsRead: 'read' }) as unknown as Parameters<typeof renderBottomDock>[0],
        lockedDevBoard,
      ),
    );
    assert.ok(dockEn.includes('Office signal connected'));
    assert.ok(dockEn.includes('Approvals 0 · Queue 1'));
    assert.ok(dockEn.includes('1 staged character'));
    assert.ok(dockEn.includes('Waiting: Open PRs 2'));
    assert.ok(dockEn.includes('Morning 09:30'));
    assert.ok(dockEn.includes('Day 13:30'));
    assert.ok(dockEn.includes('Dusk 17:48'));
    assert.ok(dockEn.includes('Night 21:30'));
    assert.ok(dockEn.includes('Clear'));
    assert.ok(dockEn.includes('Light'));
    assert.ok(dockEn.includes('Call all to boardroom'));
    assert.ok(dockEn.includes('Return all to suite'));
    assert.ok(dockEn.includes('Test external MCP approval'));
    assert.ok(dockEn.includes('Movement and focus scene buttons are off while the board is moving executives.'));
    assert.doesNotMatch(dockEn, HANGUL_RE);

    const dockUnreadEn = renderToStaticMarkup(
      renderBottomDock(
        makeDockViewModel({ locale: 'en', integrationsRead: 'unread', bridgeConnected: false, commandSending: true }) as unknown as Parameters<typeof renderBottomDock>[0],
        null,
      ),
    );
    assert.ok(dockUnreadEn.includes('Connectors unread'));
    assert.ok(dockUnreadEn.includes('Office signal disconnected'));
    assert.ok(dockUnreadEn.includes('Sending'));
    assert.doesNotMatch(dockUnreadEn, HANGUL_RE);

    const dockKo = renderToStaticMarkup(
      renderBottomDock(
        makeDockViewModel({ locale: 'ko', integrationsRead: 'read' }) as unknown as Parameters<typeof renderBottomDock>[0],
        lockedDevBoard,
      ),
    );
    assert.ok(dockKo.includes('● 사옥 신호 연결됨'));
    assert.ok(dockKo.includes('결재 대기 0 · 명령 큐 1'));
    assert.ok(dockKo.includes('연출 캐릭터 1명'));
    assert.ok(dockKo.includes('임원실 전원 복귀'));
    assert.ok(dockKo.includes('외부 MCP 승인 요청 테스트'));
  });
});
