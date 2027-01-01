import { formatCityName } from '../../src/dev-hq/exec-slice/liveWeatherSync.ts';
// Tests for English/Korean text inside the /dev HQ canvas engine, helpers, and source-level coverage.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { transformSync } from 'rolldown/utils';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { buildBoardroomWalkmaskGrid } from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import {
  applyBrainDecisionToAgent,
  createInitialExecutiveAgents,
  describeAgentActionLocation,
  describeAgentActionLocationKo,
  recallAllToExecSuite,
  stepExecutiveAutonomousLife,
  triggerBoardroomCouncilAll,
  triggerHuddleAll,
  type MultiRoomNavGrids,
} from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import { spatialZoneHint } from '../../src/dev-hq/exec-slice/execSpatialHotspots.ts';
import { createExecScene } from '../../src/dev-hq/exec-slice/execSuiteScene.ts';
import { createExecInput } from '../../src/dev-hq/exec-slice/execSuiteInput.ts';
import { createExecDraw } from '../../src/dev-hq/exec-slice/execSuiteDraw.ts';
import { createExecRender } from '../../src/dev-hq/exec-slice/execSuiteRender.ts';
import { mountExecSuiteSlice } from '../../src/dev-hq/exec-slice/execSuiteRenderer.ts';
import {
  buildSuiteWalkmaskGrid,
  formatDefaultStatus,
  formatLaptopModel,
} from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';
import { initialOledTelemetryForTenant } from '../../src/dev-hq/exec-slice/execSuitePackReconcile.ts';
import {
  buildMooncrewOledSummary,
  mooncrewBridgeEvents,
  mooncrewHeadline,
  mooncrewHeadlineKo,
  mooncrewStatusChips,
  type MooncrewOfficeSnapshot,
} from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import { formatIntegrationLabel } from '../../src/dev-hq/exec-slice/officeCanvasOverlays.ts';
import { applyQuickWorkspacePack } from '../../src/dev-hq/exec-slice/saasOnboardingHelpers.ts';
import { parseExecSlashCommand } from '../../src/dev-hq/exec-slice/slashCommandParser.ts';
import { copyFeedback } from '../../src/dev-hq/exec-slice/drawerFeedback.ts';
import { boardActivityView } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';

const HANGUL_RE = /[\uAC00-\uD7A3\u3131-\u318E]/;
const EXEC_SLICE_DIR = new URL('../../src/dev-hq/exec-slice/', import.meta.url);
const NOW = new Date('2026-12-12T10:00:00.000Z');

const views = registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' };
    if (!url.endsWith('.tsx')) return next(url, context);
    const source = transformSync(url, readFileSync(new URL(url), 'utf8'), { jsx: { runtime: 'automatic' } }).code;
    return { format: 'module', shortCircuit: true, source };
  },
});
const { SliceBrand } = await import('../../src/dev-hq/exec-slice/SliceBrand.tsx');
views.deregister();

interface MockEnvHandle {
  readonly canvas: HTMLCanvasElement;
  readonly drawnTexts: string[];
  readonly flushTimers: () => void;
  readonly restore: () => void;
}

function installMockCanvasEnv(): MockEnvHandle {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevImage = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  const prevRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const prevCancelRaf = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');
  const prevSetTimeout = Object.getOwnPropertyDescriptor(globalThis, 'setTimeout');
  const prevClearTimeout = Object.getOwnPropertyDescriptor(globalThis, 'clearTimeout');

  const drawnTexts: string[] = [];
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;

  const stubSetTimeout = ((fn: () => void) => {
    const id = nextTimerId++;
    timers.set(id, fn);
    return id;
  }) as unknown as typeof setTimeout;
  const stubClearTimeout = ((id: number) => {
    timers.delete(id);
  }) as unknown as typeof clearTimeout;

  const createCtxProxy = (targetCanvas: unknown) =>
    new Proxy(
      {
        canvas: targetCanvas,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'middle',
        shadowColor: '',
        shadowBlur: 0,
        measureText(text: string) {
          return { width: String(text).length * 6 };
        },
        fillText(text: string) {
          drawnTexts.push(String(text));
        },
        createLinearGradient() {
          return { addColorStop() {} };
        },
        createRadialGradient() {
          return { addColorStop() {} };
        },
        getImageData() {
          return { data: new Uint8ClampedArray(4) };
        },
      } as Record<string, unknown>,
      {
        get(target, prop) {
          if (prop === 'then') return undefined;
          if (prop in target) return target[prop as string];
          return () => {};
        },
        set(target, prop, value) {
          target[prop as string] = value;
          return true;
        },
      },
    );

  const createMockCanvas = () => {
    const canvas: Record<string, unknown> = {
      width: 1280,
      height: 720,
      clientWidth: 1280,
      clientHeight: 720,
      style: { cursor: '' },
      title: '',
      addEventListener() {},
      removeEventListener() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 1280, height: 720 };
      },
    };
    const ctx = createCtxProxy(canvas);
    canvas.getContext = () => ctx;
    return canvas as unknown as HTMLCanvasElement;
  };

  class MockImage {
    complete = true;
    naturalWidth = 100;
    naturalHeight = 100;
    decoding = '';
    fetchPriority = '';
    crossOrigin = '';
    src = '';
    dataset: Record<string, string> = {};
    private attrs = new Map<string, string>();
    setAttribute(k: string, v: string) {
      this.attrs.set(k, v);
    }
    getAttribute(k: string) {
      return this.attrs.get(k) ?? null;
    }
  }

  const canvas = createMockCanvas();
  const mockWindow = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    setTimeout: stubSetTimeout,
    clearTimeout: stubClearTimeout,
    matchMedia: () => ({ matches: false }),
  };
  const mockDocument = {
    createElement: () => createMockCanvas(),
  };

  Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Image', { value: MockImage, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { value: () => 1, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: () => {}, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'setTimeout', { value: stubSetTimeout, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'clearTimeout', { value: stubClearTimeout, configurable: true, writable: true });

  return {
    canvas,
    drawnTexts,
    flushTimers() {
      const pending = Array.from(timers.values());
      timers.clear();
      for (const fn of pending) fn();
    },
    restore() {
      const restoreKey = (key: string, desc: PropertyDescriptor | undefined) => {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else delete (globalThis as Record<string, unknown>)[key];
      };
      restoreKey('window', prevWindow);
      restoreKey('document', prevDocument);
      restoreKey('Image', prevImage);
      restoreKey('requestAnimationFrame', prevRaf);
      restoreKey('cancelAnimationFrame', prevCancelRaf);
      restoreKey('setTimeout', prevSetTimeout);
      restoreKey('clearTimeout', prevClearTimeout);
    },
  };
}

function stripCommentsKeepLines(source: string): string {
  let out = '';
  let i = 0;
  let quote: "'" | '"' | '`' | null = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    out += ch;
    i += 1;
  }
  return out;
}

const STRICT_CANVAS_FILES = new Set([
  'execSuiteDraw.ts',
  'execSuiteRender.ts',
  'execSuiteInput.ts',
  'execSuiteStep.ts',
  'execSuiteScene.ts',
  'execSuiteController.ts',
  'execAutonomousLife.ts',
  'execSuitePackReconcile.ts',
]);

const INTENTIONAL_KOREAN_ALLOWLIST: Readonly<Record<string, string>> = Object.freeze({
  'execSpatialHotspots.ts': 'SPATIAL_ZONE_HINT_KO pairs with SPATIAL_ZONE_HINT_EN via spatialZoneHint(zone, locale).',
  'execSuiteSceneData.ts': 'DESK_PROP_LABELS_KO pairs with DESK_PROP_LABELS_EN; blueprint *Ko fields stay intact for manifests and map to English via formatLaptopModel/formatDefaultStatus.',
  'execSliceShared.ts': 'QUICK_COMMAND_CHIPS.prompt is sent to the server; preset/weather/time/event lists have *_EN maps in callers; DEFAULT_BRAIN_MODELS pairs label with labelEn; PACK_PRESETS.label is unused; createTenantDefaultIntegrations.labelKo pairs with INTEGRATION_LABELS_EN.',
  'execSliceViewModel.ts': 'ainTalkSimDialogues.toRoleKo is a *Ko compatibility field; visible toName/presets/headlines are localized.',
  'slashCommandParser.ts': 'SLASH_COMMAND_SUGGESTIONS.label is not rendered (only item.command is shown); parsed relay/step strings localize by locale.',
  'drawerFeedback.ts': 'COPIED_KO/FAILED_KO preserve exact Korean copy and pair with COPIED_EN/FAILED_EN via copyLabelText(ok, locale).',
  'mooncrewOfficeBridge.ts': 'TOOL_LABEL_KO, STATUS_KO, IDLE_LABEL, and *Ko exports preserve Korean defaults/compatibility and pair with EN helpers.',
  'useMooncrewOfficeSource.ts': 'HEADLINE_KO pairs with HEADLINE_EN via mooncrewHeadlines(locale).',
  'officeCanvasOverlays.ts': 'INTEGRATION_LABELS_EN translates known labelKo titles on the OLED wall in English; all other text pairs inline with en ?.',
  'devLiveBoardModel.ts': 'TASK_STATE_KO, CHECK_STATE_KO, READ_REASONS, CLAUDE_REASONS, MISSING_REASON_KO, and *Ko helpers preserve Korean defaults alongside EN maps; BoardAssignment.statusKo pairs with statusText.',
  'commandDispatchStatus.ts': 'Korean status/route/brief dictionaries pair with English dictionaries via locale.',
  'sourcedCount.ts': 'STALE_READ_LABEL and Korean summaries pair with STALE_READ_LABEL_EN and locale === "en" branches.',
  'officeSkins.ts': 'nameKo and taglineKo pair with nameEn and taglineEn on every skin.',
  'readLinkCopy.ts': 'READ_LINK_*_LABEL constants preserve Korean exports and pair with English in readLink*Label(locale).',
  'sliceWeatherMapping.ts': 'Korean weather labels pair with English labels via locale === "en".',
  'liveWeatherSync.ts': 'Korean weather loading/unavailable badges pair with English via locale === "en".',
  'MooncrewCharacterPicker.tsx': 'ERROR_KO pairs with ERROR_EN via en ? ERROR_EN : ERROR_KO.',
  'ApprovalCommandInboxDrawer.tsx': 'cmd.dispatchReasonKo is server-supplied *Ko data; UI literals pair inline with en ?.',
  'SaasOnboardingShareDrawer.tsx': 'curlSnippet contains a sample POST JSON payload title; UI literals pair inline with en ?.',
  'execSliceActorInspectorView.tsx': 'VM_ACTION_LABELS_KO pairs with VM_ACTION_LABELS_EN; roleKo/laptopModelKo render roleEn/formatLaptopModel in English.',
  'execSliceDrawersView.tsx': 'Draws preset/weather/time/event arrays through *_EN maps and inline en ? checks.',
});

describe('HQ canvas English/Korean localization', () => {
  it('emits zero Hangul from the English controller, logs, relays, and keeps Staged markers', () => {
    const env = installMockCanvasEnv();
    try {
      const ctrl = mountExecSuiteSlice(env.canvas, { locale: 'en' });
      const initial = ctrl.getSnapshot();
      assert.equal(initial.logs[0].timeLabel, 'Now');
      assert.doesNotMatch(initial.logs[0].reasonKo, HANGUL_RE);
      for (const actor of initial.actors) {
        assert.equal(actor.statusKo, 'Staged · at desk');
        assert.equal(actor.actionLocationLabel, 'Desk · staged idle');
        assert.ok(actor.roleEn && actor.roleEn.length > 0);
        assert.doesNotMatch(actor.roleEn, HANGUL_RE);
      }

      ctrl.setCurtainsClosed(true);
      ctrl.setCurtainsClosed(false);
      ctrl.setAutonomousRoam(false);
      ctrl.setAutonomousRoam(true);
      ctrl.toggleDeskProp('exec-ceo', 'coffee', true);
      ctrl.toggleDeskProp('exec-ceo', 'coffee', false);
      ctrl.walkAgentToPoint('exec-ceo', 0.5, 0.6);
      ctrl.applyOfficePack(createDefaultInvtryOfficePack(), 'en-test');
      ctrl.triggerRelayBriefing('', 'live-ops', 'staged');
      env.flushTimers();

      const afterRelay = ctrl.getSnapshot();
      const aro = afterRelay.actors.find((a) => a.id === 'exec-aro');
      const ceo = afterRelay.actors.find((a) => a.id === 'exec-ceo');
      assert.equal(aro?.statusKo, 'Staged · cross-check note');
      assert.equal(ceo?.statusKo, 'Staged · summary note');

      ctrl.triggerAppEvent('busy-sprint');
      ctrl.triggerAppEvent('espresso-break');
      ctrl.triggerAppEvent('exec-huddle');
      ctrl.triggerAppEvent('boardroom-council');
      ctrl.triggerAppEvent('recall-exec-suite');
      ctrl.triggerAppEvent('meeting-laptop');
      ctrl.handlePlatformBridgeEvent({ agentId: 'exec-ceo', action: 'CURTAIN', curtainsClosed: true, title: 'Closed' });
      ctrl.handlePlatformBridgeEvent({ agentId: 'exec-ceo', action: 'LIGHTS', lightsMode: 'on', title: 'Lights on' });
      ctrl.handlePlatformBridgeEvent({ agentId: 'exec-ceo', action: 'MEETING', title: 'Meeting' });
      ctrl.handlePlatformBridgeEvent({ agentId: 'exec-ceo', action: 'BREAK', title: 'Break' });

      const finalSnap = ctrl.getSnapshot();
      for (const log of finalSnap.logs) {
        assert.doesNotMatch(log.timeLabel, HANGUL_RE, log.id);
        assert.doesNotMatch(log.actorNickname, HANGUL_RE, log.id);
        assert.doesNotMatch(log.reasonKo, HANGUL_RE, log.id);
      }
      for (const actor of finalSnap.actors) {
        assert.doesNotMatch(actor.statusKo, HANGUL_RE, actor.id);
        assert.doesNotMatch(actor.actionLocationLabel ?? '', HANGUL_RE, actor.id);
      }
      ctrl.destroy();
    } finally {
      env.restore();
    }
  });

  it('draws English portal pills, More fallback, and window hints in English while preserving exact Korean defaults', () => {
    const env = installMockCanvasEnv();
    try {
      const longBubble =
        'This speech bubble is intentionally long enough to wrap past two lines so the More label renders inside the canvas chip.';
      const enScene = createExecScene(env.canvas, { locale: 'en' });
      const enInput = createExecInput(enScene);
      const enDraw = createExecDraw(enScene);
      const enRender = createExecRender(enScene, enInput, enDraw);
      const rect = { ox: 0, oy: 0, drawW: 1280, drawH: 720, scale: 1 };

      enScene.st.boardSpeech = {
        'exec-ceo': { bubble: longBubble, source: 'staged', history: [] },
      };
      enScene.st.moreLabel = '';
      env.drawnTexts.length = 0;
      enRender.render(1000);
      assert.ok(env.drawnTexts.includes('Go to boardroom →'));
      assert.ok(env.drawnTexts.includes('More'));
      for (const text of env.drawnTexts) assert.doesNotMatch(text, HANGUL_RE, text);

      enScene.st.activeRoomId = 'boardroom-suite';
      env.drawnTexts.length = 0;
      enDraw.renderInteractivePortalPill(rect, true, 1280);
      assert.ok(env.drawnTexts.includes('← Back to suite △ 3'));
      for (const text of env.drawnTexts) assert.doesNotMatch(text, HANGUL_RE, text);

      enScene.st.activeRoomId = 'exec-suite';
      const enRect = enScene.computeStageRect(1280, 720);
      enInput.onMove({
        pointerId: 1,
        clientX: enRect.ox + 0.35 * enRect.drawW,
        clientY: enRect.oy + 0.35 * enRect.drawH,
      } as PointerEvent);
      assert.equal(env.canvas.title, 'Click window · open/close curtains');
      assert.doesNotMatch(env.canvas.title, HANGUL_RE);

      const koScene = createExecScene(env.canvas, {});
      const koInput = createExecInput(koScene);
      const koDraw = createExecDraw(koScene);
      const koRender = createExecRender(koScene, koInput, createExecDraw(koScene));
      assert.equal(koScene.logs[0].timeLabel, '방금');
      assert.equal(koScene.logs[0].reasonKo, '스페이스 블랙 16" 프로 + 27" 듀얼모니터 활성화 (실전 브리지 연결)');
      assert.equal(koScene.agents[0].statusKo, '연출 · 자리 대기');
      assert.equal(koScene.toActorState(koScene.agents[0]).actionLocationLabelKo, '책상 · 연출 대기');

      koScene.st.boardSpeech = {
        'exec-ceo': { bubble: longBubble, source: 'staged', history: [] },
      };
      koScene.st.moreLabel = '';
      env.drawnTexts.length = 0;
      koRender.render(1000);
      assert.ok(env.drawnTexts.includes('대회의실 이동 →'));
      assert.ok(env.drawnTexts.includes('더 보기'));

      koScene.st.activeRoomId = 'boardroom-suite';
      env.drawnTexts.length = 0;
      koDraw.renderInteractivePortalPill(rect, true, 1280);
      assert.ok(env.drawnTexts.includes('← 임원실 복귀 △ 3'));

      koScene.st.activeRoomId = 'exec-suite';
      const koRect = koScene.computeStageRect(1280, 720);
      koInput.onMove({
        pointerId: 1,
        clientX: koRect.ox + 0.35 * koRect.drawW,
        clientY: koRect.oy + 0.35 * koRect.drawH,
      } as PointerEvent);
      assert.equal(env.canvas.title, '창문 클릭 · 커튼 열기/닫기');
      koScene.cancelIdleWarmup();
      koScene.soundscape.destroy();
      enScene.cancelIdleWarmup();
      enScene.soundscape.destroy();
    } finally {
      env.restore();
    }
  });

  it('localizes autonomous life, helpers, brand title, Mooncrew bridge, and removes headline text checks', async () => {
    const grids: MultiRoomNavGrids = {
      'exec-suite': buildSuiteWalkmaskGrid(),
      'boardroom-suite': buildBoardroomWalkmaskGrid(),
    };
    const enAgents = createInitialExecutiveAgents(7, 'en');
    const enLogs: string[] = [];
    triggerBoardroomCouncilAll(enAgents, grids, (_n, r) => enLogs.push(r), 'en');
    recallAllToExecSuite(enAgents, grids, (_n, r) => enLogs.push(r), 'en');
    triggerHuddleAll(enAgents, grids, (_n, r) => enLogs.push(r), 'en');
    enAgents[0].timer = 0.01;
    for (let i = 0; i < 60; i += 1) {
      stepExecutiveAutonomousLife(
        enAgents,
        grids,
        0.05,
        {
          locale: 'en',
          weather: 'yellow_dust',
          solarHour: 14,
          curtainsClosed: false,
          setCurtainsClosed: () => {},
          pushLog: (_n, r) => enLogs.push(r),
        },
        () => 0.1,
      );
    }
    applyBrainDecisionToAgent(
      enAgents[0],
      enAgents,
      grids,
      { action: 'TIDY_DESK' },
      { locale: 'en', pushLog: (_n, r) => enLogs.push(r) },
    );
    for (const log of enLogs) assert.doesNotMatch(log, HANGUL_RE, log);
    for (const ag of enAgents) {
      assert.doesNotMatch(ag.statusKo, HANGUL_RE, ag.bp.id);
      assert.doesNotMatch(describeAgentActionLocation(ag, 'en'), HANGUL_RE, ag.bp.id);
    }

    const koAgents = createInitialExecutiveAgents(7);
    assert.equal(koAgents[0].statusKo, '연출 · 자리 대기');
    assert.equal(describeAgentActionLocationKo(koAgents[0]), '책상 · 연출 대기');
    assert.equal(spatialZoneHint('window', 'ko'), '창문 클릭 · 커튼 열기/닫기');
    assert.equal(spatialZoneHint('window', 'en'), 'Click window · open/close curtains');
    assert.equal(formatLaptopModel('샴페인 실버 13" 울트라북', 'en'), 'Champagne silver 13" ultrabook');
    assert.equal(formatDefaultStatus('연출 · 품질 검토', 'en'), 'Staged · quality review');
    assert.equal(formatIntegrationLabel('antigravity', '에이전트 작업 브리지', 'en'), 'Agent bridge');
    assert.equal(initialOledTelemetryForTenant({ tenantId: 'invtry-hq', locale: 'en' }).latestHeadline, 'Loading connector status');
    assert.equal(initialOledTelemetryForTenant({ tenantId: 'invtry-hq' }).latestHeadline, '연동 상태를 읽는 중');

    for (const input of ['/goal', '/meeting', '/deploy', '/status']) {
      const parsedEn = parseExecSlashCommand(input, 'exec-ceo', 'en');
      assert.doesNotMatch(parsedEn.relayHeadline, HANGUL_RE, input);
      assert.doesNotMatch(parsedEn.subject, HANGUL_RE, input);
      for (const step of parsedEn.steps) assert.doesNotMatch(step.task, HANGUL_RE, input);
    }
    assert.equal(parseExecSlashCommand('/goal').relayHeadline, '목표 착수: 핵심 마일스톤 실행');

    const pack = createDefaultInvtryOfficePack();
    const okRes = await applyQuickWorkspacePack({
      pack,
      next: { tenantId: 'demo', brandName: 'Demo', githubRepo: 'o/r' },
      locale: 'en',
      fetchImpl: (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch,
      onApplied: () => {},
    });
    const failRes = await applyQuickWorkspacePack({
      pack,
      next: { tenantId: 'demo', brandName: 'Demo', githubRepo: 'o/r' },
      locale: 'en',
      fetchImpl: (async () => new Response('{}', { status: 401 })) as typeof fetch,
      onApplied: () => {},
    });
    assert.doesNotMatch(okRes.message, HANGUL_RE);
    assert.doesNotMatch(failRes.message, HANGUL_RE);

    const mcSnap: MooncrewOfficeSnapshot = {
      agents: [
        { id: 'a', displayName: 'Helper', toolKind: 'claude-code', reportedStatus: { status: 'working', note: null, updatedAt: '2026-12-12T09:55:00.000Z' } },
      ],
      approvals: [{ id: 'p1', agentId: 'a', title: 'Deploy', status: 'pending', createdAt: NOW.toISOString() }],
    };
    assert.doesNotMatch(mooncrewHeadline(mcSnap, NOW, 'en'), HANGUL_RE);
    assert.match(mooncrewHeadlineKo(mcSnap, NOW), HANGUL_RE);
    assert.doesNotMatch(mooncrewStatusChips(mcSnap, NOW, 'en')['mc-a'].text, HANGUL_RE);
    assert.doesNotMatch(buildMooncrewOledSummary(mcSnap, NOW, 'en').items[0].statusText, HANGUL_RE);
    assert.doesNotMatch(mooncrewBridgeEvents(null, mcSnap, NOW, 'en')[0].title, HANGUL_RE);

    assert.equal(await copyFeedback('hi', { writeText: async () => {} }, 'en'), '✓ Copied');
    assert.equal(await copyFeedback('hi', null, 'en'), 'Copy failed');
    assert.equal(await copyFeedback('hi', { writeText: async () => {} }), '✓ 복사됨 / Copied');
    assert.equal(await copyFeedback('hi', null), '복사 실패 / Copy failed');

    const boardEn = boardActivityView(
      {
        writtenAtIso: NOW.toISOString(),
        needsYouAtIso: null,
        needsYou: [],
        actors: {
          Astra: {
            role: 'forge',
            action: 'writing',
            phase: 'start',
            task: 'UI',
            label: 'UI',
            pr: 1,
            sinceIso: NOW.toISOString(),
            lastSeenIso: NOW.toISOString(),
            lastDone: null,
          },
        },
      },
      true,
      NOW.getTime(),
      'en',
    );
    assert.doesNotMatch(boardEn.office?.['exec-cto']?.statusText ?? '', HANGUL_RE);

    const brandHtml = renderToStaticMarkup(
      createElement(SliceBrand, {
        tenant: { brandName: 'iNVTRY', taglineKo: pack.tenant.taglineKo, taglineEn: pack.tenant.taglineEn, accentHex: '#D6B889' },
        locale: 'en',
        accent: false,
        isNoir: true,
      }),
    );
    assert.ok(brandHtml.includes('Autonomous Multi-Room AI HQ'));
    assert.doesNotMatch(brandHtml, HANGUL_RE);

    const coreSrc = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceCoreState.ts', import.meta.url), 'utf8');
    const effectsSrc = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts', import.meta.url), 'utf8');
    assert.match(coreSrc, /isEn && pack\.tenant\.taglineEn \? pack\.tenant\.taglineEn : pack\.tenant\.taglineKo/);
    assert.match(effectsSrc, /mountExecSuiteSlice\(canvas,\s*\{\s*locale,/);
    assert.equal(effectsSrc.includes("prev === '연동 상태를 읽는 중'"), false);
  });

  it('ensures every non-comment Hangul literal in exec-slice has an English pair or a documented allowlist reason', () => {
    const files = readdirSync(EXEC_SLICE_DIR)
      .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))
      .sort();
    const violations: string[] = [];

    for (const file of files) {
      const raw = readFileSync(new URL(file, EXEC_SLICE_DIR), 'utf8');
      const stripped = stripCommentsKeepLines(raw);
      const lines = stripped.split('\n');
      const hangulLineNumbers = lines
        .map((line, idx) => (HANGUL_RE.test(line) ? idx : -1))
        .filter((idx) => idx >= 0);
      if (hangulLineNumbers.length === 0) continue;

      if (STRICT_CANVAS_FILES.has(file)) {
        for (const idx of hangulLineNumbers) {
          const windowText = lines.slice(Math.max(0, idx - 6), idx + 7).join('\n');
          if (!/\b(?:en|isEn)\s*\?|(?:st\.)?locale\s*===\s*'en'/.test(windowText)) {
            violations.push(`${file}:${idx + 1}: ${lines[idx].trim()}`);
          }
        }
        continue;
      }

      const reason = INTENTIONAL_KOREAN_ALLOWLIST[file];
      if (reason && reason.trim().length > 0) continue;

      const hasFileEnPair = /\b(?:en|isEn)\s*\?|(?:[a-z]+\.)?locale\s*===\s*'en'|_EN\b|\b(?:label|role|name|tagline)En\b/.test(stripped);
      if (!hasFileEnPair) {
        violations.push(`${file}:${hangulLineNumbers[0] + 1}: missing English pair or allowlist reason (${lines[hangulLineNumbers[0]].trim()})`);
      }
    }

    assert.deepEqual(violations, []);
  });
});

describe('office weather badge city', () => {
  it('names the two office pack cities in English and keeps Korean by default', () => {
    assert.equal(formatCityName('seoul', '서울', 'en'), 'Seoul');
    assert.equal(formatCityName('san-francisco', '샌프란시스코', 'en'), 'San Francisco');
    assert.equal(formatCityName('seoul', '서울'), '서울');
    assert.equal(formatCityName('busan', '부산', 'en'), '부산');
  });
});
