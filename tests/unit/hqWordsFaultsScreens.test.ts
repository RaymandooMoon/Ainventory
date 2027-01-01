// Tests for zero leaked Korean across the remaining /dev HQ screen components and helpers in English.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'rolldown/utils';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { BOARD_ACTIVITY_COPY } from '../../src/dev-hq/devHqCopy.ts';
import { describeOfficeCanvasAriaLabel } from '../../src/dev-hq/exec-slice/execSandboxGuard.ts';
import { formatWeatherUnavailableBadge, startLiveWeatherSync } from '../../src/dev-hq/exec-slice/liveWeatherSync.ts';
import {
  READ_LINK_COPIED_LABEL,
  READ_LINK_DEFAULT_LABEL,
  READ_LINK_FAILED_LABEL,
  createReadLinkCopyController,
  readLinkCopiedLabel,
  readLinkDefaultLabel,
  readLinkFailedLabel,
} from '../../src/dev-hq/exec-slice/readLinkCopy.ts';
import { formatLiveWeatherBadge, formatSliceWeatherLabel } from '../../src/dev-hq/exec-slice/sliceWeatherMapping.ts';
import type { PendingApprovalItem } from '../../src/dev-hq/exec-slice/ApprovalCommandInboxDrawer.tsx';
import type { QueuedCommandItem } from '../../src/dev-hq/exec-slice/OfficeIntegrationsDrawer.tsx';
import type { MooncrewOfficeLoad } from '../../src/dev-hq/exec-slice/useMooncrewOfficeSource.ts';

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
const { PublicRoomTabs } = await import('../../src/dev-hq/exec-slice/PublicRoomTabs.tsx');
const { OfficeReadLinkButton } = await import('../../src/dev-hq/exec-slice/OfficeReadLinkButton.tsx');
const { renderPublicTopBar, renderControlBar } = await import('../../src/dev-hq/exec-slice/execSliceTopBarsView.tsx');
const { renderActorInspector } = await import('../../src/dev-hq/exec-slice/execSliceActorInspectorView.tsx');
const {
  renderMissionStrip,
  renderZoomControls,
  renderHudRestore,
  renderApprovalCard,
  renderMooncrewFunnelCard,
} = await import('../../src/dev-hq/exec-slice/execSliceStageOverlaysView.tsx');
const { MooncrewOfficePanel, MooncrewApprovalItem } = await import('../../src/dev-hq/exec-slice/MooncrewOfficePanel.tsx');
const { MooncrewCharacterPicker } = await import('../../src/dev-hq/exec-slice/MooncrewCharacterPicker.tsx');
const { DEFAULT_BRAIN_MODELS, TIME_PRESETS, formatBrainModelLabel } = await import('../../src/dev-hq/exec-slice/execSliceShared.ts');
const { mooncrewHeadlines } = await import('../../src/dev-hq/exec-slice/useMooncrewOfficeSource.ts');
views.deregister();

function baseViewModel(overrides: Record<string, unknown> = {}) {
  const locale = (overrides.locale === 'ko' ? 'ko' : 'en') as 'ko' | 'en';
  return {
    ctrlRef: { current: null },
    pack: {
      tenant: { tenantId: 'invtry-hq', brandName: 'iNVTRY', taglineKo: 'AI HQ', accentHex: '#D6B889' },
      agents: [{ id: 'exec-ceo', nickname: 'Anchor' }],
    },
    activePackKey: 'invtry',
    activeRoomId: 'exec-suite',
    execCount: 3,
    boardroomCount: 1,
    liveWeatherBadge: locale === 'en' ? 'Seoul 10° · Clear' : '서울 10° · 맑음',
    hourDisplay: '12:00',
    handleSwitchRoom: () => {},
    curtainsClosed: false,
    lightsMode: 'auto',
    preset: 'ALL',
    activePresets: [{ key: 'ALL', label: locale === 'en' ? 'All' : '전체' }],
    rightDrawer: 'none',
    setRightDrawer: () => {},
    hudHidden: false,
    setHudHidden: () => {},
    integrationsRead: 'read',
    integrations: {},
    integrationChecks: { checked: 2, ok: 1, failed: 1, unchecked: 4, total: 6 },
    ainTalkOpen: false,
    setAinTalkOpen: () => {},
    setCastingStudioOpen: () => {},
    chairmanAuthenticated: true,
    publicViewMode: false,
    setPublicViewMode: () => {},
    notificationsEnabled: false,
    selected: null,
    setSelected: () => {},
    selectedLive: null,
    snapshot: {
      actors: [
        {
          id: 'exec-cto',
          nickname: 'Forge',
          roleBadge: 'CTO',
          activity: 'WALKING',
          statusSource: 'measured',
          actionLocationLabelKo: 'Desk',
          actionMeaningKo: 'Checking PRs',
          statusKo: 'Working',
        },
      ],
      doorOpen: false,
      boardroomOledActive: false,
      lightsActive: false,
      soundEnabled: false,
      zoom: 1,
      followActorId: null,
    },
    bridgeConnected: true,
    officeStateRead: 'read',
    approvals: [],
    approvalHighlight: false,
    activeSkin: {
      accentHex: '#D6B889',
      borderAccent: 'rgba(255,255,255,0.14)',
      surfaceTintNoir: 'rgba(14,15,18,0.9)',
      surfaceTintDay: 'rgba(241,242,237,0.92)',
    },
    toggleRightDrawer: () => {},
    handleToggleNotifications: async () => {},
    handlePreset: () => {},
    handleToggleCurtains: () => {},
    handleCycleLights: () => {},
    handleSwitchWhiteLabelPack: () => {},
    handleApprovalDecision: async () => {},
    handleFocusActorFromAinTalk: () => {},
    handleToggleFollow: () => {},
    handleUpdateAgentBrain: async () => {},
    triggerAgentBrainThink: async () => {},
    sendDirectiveText: async () => {},
    handleSendDirectCommand: async () => {},
    isNoir: true,
    mooncrewMode: false,
    mooncrew: { office: null },
    liveOpsTasks: { activeTasks: [], recentCompletedTasks: [], loadError: false, lastCheckedIso: null },
    boardCopy: BOARD_ACTIVITY_COPY[locale],
    publicKeyCounts: { measured: 0, selfReported: 0, notConnected: 0, unknown: 0, notConnectedReasons: [] },
    sourceKeyOpen: false,
    setSourceKeyOpen: () => {},
    missionStripCollapsed: false,
    setMissionStripCollapsed: () => {},
    projectSnapshot: null,
    brainThinkingAgentId: 'exec-cto',
    brainErrorByAgent: {},
    brainModels: [{ id: 'opencode:gemini-4-neon', label: 'OpenCode' }],
    agentBrainProfiles: {
      'exec-cto': { agentId: 'exec-cto', modelId: 'opencode:gemini-4-neon', autonomyEnabled: true },
    },
    workerStatus: {
      online: true,
      hostLabel: 'vm-1',
      engines: { opencode: { loggedIn: true, tier: 'GREEN', fiveHourRemainingPct: 80 } },
    },
    activityLog: [],
    commandInput: '',
    setCommandInput: () => {},
    commandSending: false,
    commandFeedback: null,
    showsDevBoard: true,
    devBoard: { status: 'ready', now: T0, copy: BOARD_ACTIVITY_COPY[locale], speech: {} },
    locale,
    nowMs: T0,
    ...overrides,
  };
}

describe('Remaining /dev HQ screens and helpers in English and Korean', () => {
  it('renders ApprovalCommandInboxDrawer tabs with zero Korean in English and keeps Korean exact', () => {
    const approvals: PendingApprovalItem[] = [
      {
        id: 'apr_1',
        agentId: 'exec-cto',
        sourceApp: 'github',
        actionType: 'github_merge',
        title: 'Merge PR #1',
        summary: 'Ready',
        externalUrl: 'https://github.com/o/r/pull/1',
        status: 'pending',
        executionResult: { ok: false, error: 'Failed', manualUrl: 'https://github.com/o/r/pull/1' },
      },
      {
        id: 'apr_2',
        agentId: 'exec-cto',
        sourceApp: 'github',
        title: 'Done PR',
        status: 'approved',
        isSimulated: true,
      },
    ];
    const htmlEn = renderToStaticMarkup(
      createElement(ApprovalCommandInboxDrawer, {
        locale: 'en',
        isNoir: true,
        brandName: 'iNVTRY',
        initialTab: 'approvals',
        officeStateRead: 'stale',
        approvals,
        commands: [],
        syncingApprovals: false,
        syncNotice: null,
        onSyncLiveApprovals: async () => {},
        onDecideApproval: async () => {},
        onExecuteApproval: async () => ({ ok: true }),
        onTriggerRelayBriefing: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(htmlEn.includes('Approvals · Command inbox'));
    assert.ok(htmlEn.includes('Sync live PR · CBT'));
    assert.ok(htmlEn.includes('3-way briefing'));
    assert.ok(htmlEn.includes('GitHub PR merge'));
    assert.ok(htmlEn.includes('Step 2 confirm · run'));
    assert.ok(htmlEn.includes('Decline'));
    assert.ok(htmlEn.includes('Reconnecting right now, so approvals are paused.'));
    assert.ok(htmlEn.includes('Recent approval history'));
    assert.doesNotMatch(htmlEn, HANGUL_RE);

    const emptyCmdEn = renderToStaticMarkup(
      createElement(ApprovalCommandInboxDrawer, {
        locale: 'en',
        isNoir: true,
        brandName: 'iNVTRY',
        initialTab: 'commands',
        officeStateRead: 'read',
        approvals: [],
        commands: [],
        syncingApprovals: false,
        syncNotice: null,
        onSyncLiveApprovals: async () => {},
        onDecideApproval: async () => {},
        onExecuteApproval: async () => ({ ok: true }),
        onTriggerRelayBriefing: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(emptyCmdEn.includes('No commands sent yet.'));
    assert.doesNotMatch(emptyCmdEn, HANGUL_RE);

    const htmlKo = renderToStaticMarkup(
      createElement(ApprovalCommandInboxDrawer, {
        locale: 'ko',
        isNoir: true,
        brandName: 'iNVTRY',
        initialTab: 'approvals',
        officeStateRead: 'read',
        approvals,
        commands: [],
        syncingApprovals: false,
        syncNotice: null,
        onSyncLiveApprovals: async () => {},
        onDecideApproval: async () => {},
        onExecuteApproval: async () => ({ ok: true }),
        onTriggerRelayBriefing: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(htmlKo.includes('통합 결재 · 명령 인박스'));
    assert.ok(htmlKo.includes('2단계 확인 · 실행'));
    assert.ok(htmlKo.includes('최근 결재 처리 내역'));
  });

  it('renders OfficeIntegrationsDrawer with zero Korean in English and keeps Korean exact', () => {
    const commands: QueuedCommandItem[] = [
      { id: 'c1', agentId: 'exec-cto', kind: 'message', note: 'Run check', status: 'pending', createdAtIso: new Date(T0).toISOString() },
    ];
    const htmlEn = renderToStaticMarkup(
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
            ciStatus: 'passed',
            summary: 'Healthy',
            metric: '2 PR',
            updatedAtIso: new Date(T0).toISOString(),
            externalUrl: null,
            waitingCount: 2,
          },
        },
        commands,
        officeStateRead: 'read',
        integrationsRead: 'read',
        probing: false,
        onRunLiveProbe: () => {},
        onTriggerSampleSignal: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(htmlEn.includes('6-connector hub'));
    assert.ok(htmlEn.includes('Connected'));
    assert.ok(htmlEn.includes('CI: Passed'));
    assert.ok(htmlEn.includes('Waiting: Open PRs 2'));
    assert.ok(htmlEn.includes('Practice signals (staged, never sent to server)'));
    assert.ok(htmlEn.includes('Local AI pull queue (waiting 1 · recent 1)'));
    assert.ok(htmlEn.includes('Copy 1-line MCP config'));
    assert.ok(htmlEn.includes('Copy webhook endpoints'));
    assert.doesNotMatch(htmlEn, HANGUL_RE);

    const htmlKo = renderToStaticMarkup(
      createElement(OfficeIntegrationsDrawer, {
        locale: 'ko',
        isNoir: true,
        tenantId: 'invtry-hq',
        brandName: 'iNVTRY',
        integrations: {},
        commands: [],
        officeStateRead: 'unread',
        integrationsRead: 'unread',
        probing: false,
        onRunLiveProbe: () => {},
        onTriggerSampleSignal: () => {},
        onClose: () => {},
      }),
    );
    assert.ok(htmlKo.includes('6대 실전 연동 허브'));
    assert.ok(htmlKo.includes('아직 읽지 못했어요. 의장 로그인 뒤에 보여요.'));
  });

  it('renders PublicRoomTabs, OfficeReadLinkButton, top bars, inspector, and overlays with zero Korean in English', async () => {
    const tabsEn = renderToStaticMarkup(
      createElement(PublicRoomTabs, {
        activeRoomId: 'exec-suite',
        execCount: 3,
        boardroomCount: 1,
        isNoir: true,
        mooncrewMode: false,
        stagedLabel: 'Staged example',
        locale: 'en',
        onSwitchRoom: () => {},
      }),
    );
    assert.ok(tabsEn.includes('Suite'));
    assert.ok(tabsEn.includes('Boardroom'));
    assert.doesNotMatch(tabsEn, HANGUL_RE);

    const linkBtnEn = renderToStaticMarkup(
      createElement(OfficeReadLinkButton, { tenantId: 'invtry-hq', isNoir: true, locale: 'en' }),
    );
    assert.ok(linkBtnEn.includes('Copy view link'));
    assert.doesNotMatch(linkBtnEn, HANGUL_RE);

    assert.equal(readLinkDefaultLabel(), READ_LINK_DEFAULT_LABEL);
    assert.equal(readLinkCopiedLabel(), READ_LINK_COPIED_LABEL);
    assert.equal(readLinkFailedLabel(), READ_LINK_FAILED_LABEL);
    assert.equal(readLinkDefaultLabel('en'), 'Copy view link');
    assert.equal(readLinkCopiedLabel('en'), 'Copied');
    assert.equal(readLinkFailedLabel('en'), 'Copy failed');
    const labels: string[] = [];
    const ctrl = createReadLinkCopyController({
      locale: 'en',
      fetchImpl: (async () => new Response(JSON.stringify({ url: 'https://example.com' }), { status: 200 })) as typeof fetch,
      writeText: async () => {},
      setTimeoutImpl: () => 1,
      clearTimeoutImpl: () => {},
      onLabel: (l) => labels.push(l),
    });
    await ctrl.copy('invtry-hq');
    assert.deepEqual(labels, ['Copied']);

    const pubTopEn = renderToStaticMarkup(
      renderPublicTopBar(baseViewModel({ publicViewMode: true, locale: 'en' }) as unknown as Parameters<typeof renderPublicTopBar>[0]),
    );
    assert.ok(pubTopEn.includes('Open controls'));
    assert.doesNotMatch(pubTopEn, HANGUL_RE);

    const ctrlBarEn = renderToStaticMarkup(
      renderControlBar(baseViewModel({ locale: 'en' }) as unknown as Parameters<typeof renderControlBar>[0]),
    );
    assert.ok(ctrlBarEn.includes('Suite'));
    assert.ok(ctrlBarEn.includes('Boardroom'));
    assert.ok(ctrlBarEn.includes('Avatar studio'));
    assert.ok(ctrlBarEn.includes('Inbox (0)'));
    assert.ok(ctrlBarEn.includes('Showcase'));
    assert.ok(ctrlBarEn.includes('Connectors (2 checked · 1 OK · 1 failed · 4 unchecked)'));
    assert.ok(ctrlBarEn.includes('Curtains open'));
    assert.ok(ctrlBarEn.includes('Lights: Auto'));
    assert.ok(ctrlBarEn.includes('Muted'));
    assert.ok(ctrlBarEn.includes('Hide HUD'));
    assert.ok(ctrlBarEn.includes('Delivery editor ↗'));
    assert.doesNotMatch(ctrlBarEn, HANGUL_RE);

    const inspectorEn = renderToStaticMarkup(
      renderActorInspector(
        baseViewModel({
          locale: 'en',
          selectedLive: {
            id: 'exec-cto',
            roomId: 'exec-suite',
            name: 'Marcus',
            nickname: 'Forge',
            roleBadge: 'CTO',
            roleKo: 'CTO',
            portraitSrc: '/x.png',
            laptopModelKo: 'Laptop',
            hasFixedDesk: true,
            deskState: 'clean',
            screenPoweredOn: true,
            hasDualMonitor: true,
            deskProps: { coffee: true, notebook: false, tablet: true, documents: false, headphones: false },
            lastBrainThought: 'Checking',
            statusSource: 'measured',
            statusKo: 'Working',
            latestExternalUrl: 'https://github.com/o/r/pull/1',
            activity: 'SEATED',
          },
          activityLog: [
            {
              id: 'l1',
              timestampIso: new Date(T0).toISOString(),
              agentId: 'exec-cto',
              agentName: 'Forge',
              role: 'CTO',
              source: 'vm-session',
              action: 'VM_CODE',
              targetZone: 'desk',
              projectArea: 'codebase',
              targetRef: null,
              meaningKo: 'Editing',
              modelId: 'codex',
            },
          ],
        }) as unknown as Parameters<typeof renderActorInspector>[0],
      ),
    );
    assert.ok(inspectorEn.includes('Room: '));
    assert.ok(inspectorEn.includes('Executive Suite'));
    assert.ok(inspectorEn.includes('Screen sync: '));
    assert.ok(inspectorEn.includes('Assigned AI engine (Worker online · Engine: Engine connected (GREEN))'));
    assert.ok(inspectorEn.includes('Auto ON'));
    assert.ok(inspectorEn.includes('VM session log'));
    assert.ok(inspectorEn.includes('Open PR review'));
    assert.ok(inspectorEn.includes('Live desk props (click documents or tablet)'));
    assert.ok(inspectorEn.includes('Lock camera on agent'));
    assert.doesNotMatch(inspectorEn, HANGUL_RE);

    const missionEn = renderToStaticMarkup(
      renderMissionStrip(baseViewModel({ locale: 'en' }) as unknown as Parameters<typeof renderMissionStrip>[0]),
    );
    assert.ok(missionEn.includes('Project activity monitor'));
    assert.ok(missionEn.includes('Details ↗'));
    assert.ok(missionEn.includes('Deciding…'));
    assert.doesNotMatch(missionEn, HANGUL_RE);

    const zoomEn = renderToStaticMarkup(
      renderZoomControls(baseViewModel({ locale: 'en' }) as unknown as Parameters<typeof renderZoomControls>[0]),
    );
    assert.ok(zoomEn.includes('Zoom controls'));
    assert.doesNotMatch(zoomEn, HANGUL_RE);

    const restoreEn = renderToStaticMarkup(
      renderHudRestore(
        baseViewModel({
          locale: 'en',
          hudHidden: true,
          approvals: [{ id: 'a1', status: 'pending' }],
        }) as unknown as Parameters<typeof renderHudRestore>[0],
      ),
    );
    assert.ok(restoreEn.includes('Review 1 pending approval'));
    assert.ok(restoreEn.includes('Show HUD (H)'));
    assert.doesNotMatch(restoreEn, HANGUL_RE);

    const cardEn = renderToStaticMarkup(
      renderApprovalCard(
        baseViewModel({
          locale: 'en',
          officeStateRead: 'stale',
          approvals: [
            {
              id: 'a1',
              agentId: 'exec-cto',
              sourceApp: 'github',
              actionType: 'github_merge',
              title: 'Merge #1',
              summary: 'Ready',
              externalUrl: 'https://github.com/o/r/pull/1',
              status: 'pending',
            },
          ],
        }) as unknown as Parameters<typeof renderApprovalCard>[0],
      ),
    );
    assert.ok(cardEn.includes('External AI approval (github)'));
    assert.ok(cardEn.includes('View source ↗'));
    assert.ok(cardEn.includes('Step 2 safety check →'));
    assert.ok(cardEn.includes('Decline'));
    assert.ok(cardEn.includes('Reconnecting right now, so approvals are paused.'));
    assert.doesNotMatch(cardEn, HANGUL_RE);

    const funnelEn = renderToStaticMarkup(
      renderMooncrewFunnelCard(
        baseViewModel({
          locale: 'en',
          publicViewMode: true,
          chairmanAuthenticated: false,
        }) as unknown as Parameters<typeof renderMooncrewFunnelCard>[0],
      ),
    );
    assert.ok(funnelEn.includes('Seat your own AI team in this office'));
    assert.ok(funnelEn.includes('Start Mooncrew'));
    assert.ok(funnelEn.includes('Preview avatars'));
    assert.doesNotMatch(funnelEn, HANGUL_RE);

    const ctrlBarKo = renderToStaticMarkup(
      renderControlBar(baseViewModel({ locale: 'ko' }) as unknown as Parameters<typeof renderControlBar>[0]),
    );
    assert.ok(ctrlBarKo.includes('임원실'));
    assert.ok(ctrlBarKo.includes('아바타 스튜디오'));
    assert.ok(ctrlBarKo.includes('납품 에디터 ↗'));
  });

  it('renders Mooncrew panels and weather/aria helpers with zero Korean in English', async () => {
    for (const kind of ['closed', 'signed-out', 'error'] as const) {
      const html = renderToStaticMarkup(
        createElement(MooncrewOfficePanel, {
          office: { kind } as MooncrewOfficeLoad,
          live: false,
          locale: 'en',
          onChanged: () => {},
        }),
      );
      assert.doesNotMatch(html, HANGUL_RE, kind);
    }

    const readyHtml = renderToStaticMarkup(
      createElement(MooncrewOfficePanel, {
        office: {
          kind: 'ready',
          workspaceId: 'ws_1',
          agents: [{ id: 'a1', displayName: 'Helper', toolKind: 'other', character: null }],
          approvals: [
            { id: 'ap1', agentId: 'a1', title: 'Approve step', detail: 'Details', status: 'pending', createdAt: new Date(T0).toISOString() },
          ],
        } as unknown as MooncrewOfficeLoad,
        live: true,
        locale: 'en',
        onChanged: () => {},
        onOpenCastingStudio: () => {},
      }),
    );
    assert.ok(readyHtml.includes('1 approval request'));
    assert.ok(readyHtml.includes('Live'));
    assert.ok(readyHtml.includes('Collapse'));
    assert.ok(readyHtml.includes('Choose character'));
    assert.ok(readyHtml.includes('Avatar studio (up to 3)'));
    assert.ok(readyHtml.includes('Manage AI connections'));
    assert.doesNotMatch(readyHtml, HANGUL_RE);

    const itemEn = renderToStaticMarkup(
      createElement(MooncrewApprovalItem, {
        approval: { id: 'ap1', agentId: 'a1', title: 'Approve', detail: 'Detail', status: 'pending', createdAt: '' },
        who: 'Helper',
        busy: false,
        done: 'approved',
        locale: 'en',
        onDecide: () => {},
      }),
    );
    assert.ok(itemEn.includes('Approved.'));
    assert.doesNotMatch(itemEn, HANGUL_RE);

    const pickerKo = renderToStaticMarkup(
      createElement(MooncrewCharacterPicker, {
        workspaceId: 'ws_1',
        agents: [{ id: 'a1', displayName: 'Helper', toolKind: 'other', character: null }],
        onSaved: () => {},
      }),
    );
    assert.ok(pickerKo.includes('캐릭터 고르기'));

    assert.doesNotMatch(
      describeOfficeCanvasAriaLabel({
        brandName: 'iNVTRY',
        activeRoomId: 'exec-suite',
        mooncrewMode: false,
        execCount: 3,
        boardroomCount: 1,
        locale: 'en',
      }),
      HANGUL_RE,
    );
    assert.doesNotMatch(
      describeOfficeCanvasAriaLabel({
        brandName: 'Mooncrew',
        activeRoomId: 'boardroom-suite',
        mooncrewMode: true,
        execCount: null,
        boardroomCount: null,
        locale: 'en',
      }),
      HANGUL_RE,
    );
    assert.ok(
      describeOfficeCanvasAriaLabel({
        brandName: 'iNVTRY',
        activeRoomId: 'exec-suite',
        mooncrewMode: false,
        execCount: 3,
        boardroomCount: 1,
      }).includes('임원실 캐릭터 3명'),
    );

    assert.equal(formatSliceWeatherLabel('clear', null, 'ko'), '맑음');
    assert.equal(formatSliceWeatherLabel('clear', null, 'en'), 'Clear');
    for (const weather of ['rain', 'snow', 'thunderstorm', 'fog', 'haze', 'yellow_dust'] as const) {
      for (const level of [1, 2, 3] as const) {
        assert.doesNotMatch(formatSliceWeatherLabel(weather, level, 'en'), HANGUL_RE);
      }
    }
    assert.doesNotMatch(
      formatLiveWeatherBadge({ cityName: 'Seoul', tempC: 10, weather: 'rain', level: 2, locale: 'en' }),
      HANGUL_RE,
    );
    assert.equal(formatWeatherUnavailableBadge('Seoul', 'en'), 'Seoul weather unavailable');
    assert.equal(formatWeatherUnavailableBadge('서울', 'ko'), '서울 날씨 확인 안 됨');

    const badges: string[] = [];
    const stop = startLiveWeatherSync({
      cityKey: 'seoul',
      cityName: 'Seoul',
      lat: 37.5,
      lon: 127,
      locale: 'en',
      onBadge: (b) => badges.push(b),
      onWeather: () => {},
      fetchWeather: async () => null,
      retryMs: [],
    });
    await new Promise((r) => setTimeout(r, 0));
    stop();
    assert.deepEqual(badges, ['Seoul checking weather', 'Seoul weather unavailable']);
  });

  it('localizes default brain models, Mooncrew headlines without restarting polling, and aligns all time preset labels', () => {
    for (const model of DEFAULT_BRAIN_MODELS) {
      assert.equal(formatBrainModelLabel(model), model.label);
      assert.equal(formatBrainModelLabel(model, 'ko'), model.label);
      assert.doesNotMatch(formatBrainModelLabel(model, 'en'), HANGUL_RE, model.id);
      assert.doesNotMatch(
        formatBrainModelLabel({ id: model.id, label: model.label }, 'en'),
        HANGUL_RE,
        `fallback ${model.id}`,
      );
    }

    const inspectorDefaultModelsEn = renderToStaticMarkup(
      renderActorInspector(
        baseViewModel({
          locale: 'en',
          brainModels: DEFAULT_BRAIN_MODELS,
          selectedLive: {
            id: 'exec-cto',
            roomId: 'exec-suite',
            name: 'Marcus',
            nickname: 'Forge',
            roleBadge: 'CTO',
            roleKo: 'CTO',
            portraitSrc: '/x.png',
            laptopModelKo: 'Laptop',
            hasFixedDesk: true,
            deskState: 'clean',
            screenPoweredOn: true,
            hasDualMonitor: true,
            deskProps: { coffee: false, notebook: false, tablet: false, documents: false, headphones: false },
            lastBrainThought: null,
            statusSource: 'measured',
            statusKo: 'Working',
            latestExternalUrl: null,
            activity: 'SEATED',
          },
        }) as unknown as Parameters<typeof renderActorInspector>[0],
      ),
    );
    assert.ok(inspectorDefaultModelsEn.includes('OAuth subscription'));
    assert.ok(inspectorDefaultModelsEn.includes('Cloud fallback'));
    assert.doesNotMatch(inspectorDefaultModelsEn, HANGUL_RE);

    for (const kind of ['closed', 'signed-out', 'error'] as const) {
      assert.doesNotMatch(mooncrewHeadlines('en')[kind], HANGUL_RE, kind);
      assert.match(mooncrewHeadlines('ko')[kind], HANGUL_RE, kind);
    }
    const effectsSrc = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts', import.meta.url), 'utf8');
    const sourceSrc = readFileSync(new URL('../../src/dev-hq/exec-slice/useMooncrewOfficeSource.ts', import.meta.url), 'utf8');
    const drawersSrc = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceDrawersView.tsx', import.meta.url), 'utf8');
    assert.match(effectsSrc, /useMooncrewOfficeSource\(\{[^}]*locale\s*\}\)/);
    assert.match(sourceSrc, /headlines:\s*mooncrewHeadlines\(localeRef\.current\)/);
    assert.match(sourceSrc, /\[\s*basePack,\s*ctrlRef,\s*setPack,\s*setLatestHeadline\s*\]/);

    const toClock = (hour: number) => {
      const h = Math.floor(hour);
      const m = Math.round((hour - h) * 60);
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    };
    for (const tp of TIME_PRESETS) {
      const clock = toClock(tp.hour);
      assert.ok(tp.label.includes(clock), `${tp.hour} -> ${tp.label}`);
      assert.match(drawersSrc, new RegExp(`${String(tp.hour).replace('.', '\\.')}: '[^']*${clock}'`));
    }
  });
});
