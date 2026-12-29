// [UPM-OPS-06] Source key mapping, outcome states, bilingual copy, and staged-default rules for /dev.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOARD_ACTIVITY_COPY } from '../../src/dev-hq/devHqCopy.ts';
import type { DevHqLiveTaskDto } from '../../src/dev-hq/devHqTypes.ts';
import {
  boardActivityEntries,
  boardActivityView,
  boardSpeechView,
  checkStateToSymbolState,
  computeBoardKeyCounts,
  computePublicKeyCounts,
  mapLiveTaskToDisplay,
  mapTaskOutcomeToState,
  resolveBoardSource,
  type BoardActivity,
  type BoardActor,
  type DevBoardDto,
} from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';
import {
  applyBrainDecisionToAgent,
  createInitialExecutiveAgents,
  describeAgentActionLocationKo,
  recallAllToExecSuite,
  stepExecutiveAutonomousLife,
  triggerBoardroomCouncilAll,
  triggerHuddleAll,
} from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import {
  buildExecutiveStatusChips,
  createLatestPollGuard,
  formatLastCheckedLabel,
  mapActiveLiveTasksToTelemetryChips,
  mapLiveTelemetrySessionsToExecUpdates,
  markTelemetryChipsStale,
} from '../../src/dev-hq/exec-slice/execLiveTelemetryBridge.ts';
import { hasRecentMooncrewSignal } from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import { resolveChipSource, resolveSpeechSource } from '../../src/dev-hq/exec-slice/execStatusChips.ts';

const now = Date.parse('2026-12-22T01:42:00Z');
const ago = (ms: number) => new Date(now - ms).toISOString();

function makeTask(overrides: Partial<DevHqLiveTaskDto> = {}): DevHqLiveTaskDto {
  return {
    id: 'task-1',
    source: 'GITHUB_ACTIONS',
    status: 'RECENT_COMPLETED',
    outcome: 'success',
    evidence: 'measured',
    actorIds: ['exec-cto'],
    collaboratorId: null,
    titleKo: '검사 실행',
    titleEn: 'Check run',
    timestamp: ago(60_000),
    ...overrides,
  };
}

test('[UPM-OPS-06] resolveBoardSource maps GitHub data to measured with measured time', () => {
  for (const kind of ['github_repo', 'github_pr', 'github_check', 'github_deploy', 'approval'] as const) {
    const info = resolveBoardSource({ kind, readable: true, timestampIso: ago(0), outcome: 'passed' }, now);
    assert.equal(info.kind, 'measured', kind);
    assert.equal(info.timeKind, 'measured', kind);
    assert.equal(info.missingTime, false, kind);
    assert.equal(info.missingOutcome, false, kind);
    assert.ok(info.srText.includes('실제 측정') && info.srText.includes('측정'), info.srText);

    const en = resolveBoardSource({ kind, readable: true, timestampIso: ago(0), outcome: 'passed', locale: 'en' }, now);
    assert.equal(en.kind, 'measured', kind);
    assert.ok(en.srText.includes('Measured directly') && en.srText.includes('measured'), en.srText);
  }
});

test('[UPM-OPS-06] resolveBoardSource maps Claude tasks and engine activity to self_reported with written time', () => {
  for (const kind of ['claude_task', 'claude_engine', 'engine_activity'] as const) {
    const info = resolveBoardSource({ kind, readable: true, timestampIso: ago(0), outcome: 'working' }, now);
    assert.equal(info.kind, 'self_reported', kind);
    assert.equal(info.timeKind, 'written', kind);
    assert.ok(info.srText.includes('AI가 보고') && info.srText.includes('기록'), info.srText);

    const en = resolveBoardSource({ kind, readable: true, timestampIso: ago(0), outcome: 'working', locale: 'en' }, now);
    assert.equal(en.kind, 'self_reported', kind);
    assert.ok(en.srText.includes('Reported by AI') && en.srText.includes('written'), en.srText);
  }
});

test('[UPM-OPS-06] resolveBoardSource maps unreadable items to not_connected with model reasons', () => {
  const repo = resolveBoardSource({ kind: 'github_repo', readable: false, reason: 'TOKEN_NEEDED' }, now);
  assert.equal(repo.kind, 'not_connected');
  assert.equal(repo.reason, BOARD_ACTIVITY_COPY.ko.readReasons.TOKEN_NEEDED);
  assert.ok(repo.srText.includes('연결 안 됨'));

  const repoMissing = resolveBoardSource(
    { kind: 'github_check', readable: false, reason: 'NO_ACCESS', useMissingReason: true, locale: 'en' },
    now,
  );
  assert.equal(repoMissing.kind, 'not_connected');
  assert.equal(repoMissing.reason, BOARD_ACTIVITY_COPY.en.missingReasons.NO_ACCESS);

  const claude = resolveBoardSource({ kind: 'claude_task', readable: false, reason: 'not_connected' }, now);
  assert.equal(claude.kind, 'not_connected');
  assert.equal(claude.reason, BOARD_ACTIVITY_COPY.ko.claudeReasons.not_connected);

  const unreadableState = resolveBoardSource(
    { kind: 'github_check', readable: true, timestampIso: ago(0), outcome: 'unreadable' },
    now,
  );
  assert.equal(unreadableState.kind, 'not_connected');
});

test('[UPM-OPS-06] resolveBoardSource maps missing time or missing/unknown outcome to unknown', () => {
  for (const badTime of [null, undefined, '', '2026-02-30T00:00:00Z']) {
    const info = resolveBoardSource({ kind: 'github_check', readable: true, timestampIso: badTime }, now);
    assert.equal(info.kind, 'unknown');
    assert.equal(info.missingTime, true);
    assert.ok(info.srText.includes('출처 불명'));
  }
  const unknownOutcome = resolveBoardSource(
    { kind: 'github_check', readable: true, timestampIso: ago(0), outcome: 'unknown', expectsOutcome: true },
    now,
  );
  assert.equal(unknownOutcome.kind, 'unknown');
  assert.equal(unknownOutcome.missingOutcome, true);

  const missingOutcome = resolveBoardSource(
    { kind: 'github_deploy', readable: true, timestampIso: ago(0), outcome: null, expectsOutcome: true },
    now,
  );
  assert.equal(missingOutcome.kind, 'unknown');
  assert.equal(missingOutcome.missingOutcome, true);
});

test('[UPM-OPS-06] outcome never maps failed, skipped, cancelled, or unknown to done', () => {
  assert.equal(mapTaskOutcomeToState('success'), 'done');
  assert.equal(mapTaskOutcomeToState('failed'), 'failed');
  assert.equal(mapTaskOutcomeToState('skipped'), 'stopped');
  assert.equal(mapTaskOutcomeToState('cancelled'), 'stopped');
  for (const other of ['unknown', null, undefined, 'neutral', 'timed_out', 'completed']) {
    assert.equal(mapTaskOutcomeToState(other), 'unknown', String(other));
    assert.notEqual(mapTaskOutcomeToState(other), 'done', String(other));
  }

  for (const outcome of ['failed', 'skipped', 'cancelled', 'unknown', null] as const) {
    const displayed = mapLiveTaskToDisplay(makeTask({ outcome }), 'ko', now);
    assert.notEqual(displayed.outcomeState, 'done', String(outcome));
    assert.ok(displayed.outcomeLabel && !displayed.outcomeLabel.includes('끝남'), String(displayed.outcomeLabel));
    const displayedEn = mapLiveTaskToDisplay(makeTask({ outcome }), 'en', now);
    assert.notEqual(displayedEn.outcomeState, 'done', String(outcome));
    assert.ok(displayedEn.outcomeLabel && !displayedEn.outcomeLabel.includes('Done'), String(displayedEn.outcomeLabel));
  }

  const skipped = mapLiveTaskToDisplay(makeTask({ outcome: 'skipped', evidence: 'self_reported' }), 'ko', now);
  assert.equal(skipped.outcomeState, 'stopped');
  assert.equal(skipped.source.kind, 'self_reported');
  assert.ok(skipped.outcomeLabel?.includes('멈춤') && skipped.outcomeLabel.includes('건너뜀'));

  const unknownOutcome = mapLiveTaskToDisplay(makeTask({ outcome: 'unknown', evidence: 'measured' }), 'ko', now);
  assert.equal(unknownOutcome.outcomeState, 'unknown');
  assert.equal(unknownOutcome.source.kind, 'unknown');

  const missingTime = mapLiveTaskToDisplay(makeTask({ outcome: 'success', timestamp: '' }), 'ko', now);
  assert.equal(missingTime.outcomeState, 'done');
  assert.equal(missingTime.source.kind, 'unknown');

  assert.equal(checkStateToSymbolState('passed'), 'done');
  assert.equal(checkStateToSymbolState('failed'), 'failed');
  assert.equal(checkStateToSymbolState('cancelled'), 'stopped');
  assert.equal(checkStateToSymbolState('unknown'), 'unknown');
  assert.equal(checkStateToSymbolState('none'), 'unknown');
  assert.equal(checkStateToSymbolState('unreadable'), 'unknown');
});

test('[UPM-OPS-06] board and public key counts reflect visible items without counting staged', () => {
  const actor: BoardActor = {
    role: 'forge', phase: 'start', action: 'writing', label: '작성', task: '테스트', pr: 1,
    sinceIso: ago(60_000), lastSeenIso: ago(0), lastDone: null,
  };
  const activity: BoardActivity = {
    writtenAtIso: ago(0), needsYouAtIso: ago(0), needsYou: ['확인 1'], actors: { Claude: actor },
  };
  const board: DevBoardDto = {
    ok: true,
    generatedAtIso: ago(0),
    github: {
      auth: 'ok',
      refreshSeconds: 60,
      repos: [
        {
          id: 'invtry',
          labelKo: 'iNVTRY',
          status: 'ok',
          reason: null,
          measuredAtIso: ago(0),
          failures: [],
          openPrs: [{ number: 1, title: 'PR', url: null, draft: false, updatedAtIso: ago(0), checks: { state: 'passed', failed: [], atIso: ago(0) } }],
          merged: [],
          production: [{ target: 'web', labelKo: '웹', ok: true, reason: null, sha: 'abcdef1', title: 'v1', deployedAtIso: ago(0) }],
        },
        {
          id: 'chemi',
          labelKo: '케미',
          status: 'error',
          reason: 'NO_ACCESS',
          measuredAtIso: ago(0),
        },
      ],
    },
    approvals: { measuredAtIso: ago(0), count: 0, items: [] },
    claude: {
      status: 'ok',
      writtenAtIso: ago(0),
      tasks: [{ title: '작업', project: 'hq', state: 'working', step: '수정', needs: '', updatedAtIso: ago(0) }],
      engines: [],
    },
    activity,
  };

  const entries = boardActivityEntries(activity, true, now, 'ko');
  const counts = computeBoardKeyCounts({
    board,
    status: 'ready',
    lock: null,
    activityEntries: entries,
    recentEndedTasks: [makeTask({ evidence: 'measured', outcome: 'success' })],
    locale: 'ko',
    now,
  });
  assert.equal(counts.measured, 5); // 1 empty-failures check + 1 PR + 1 prod deploy + 1 approval baseline + 1 ended task
  assert.equal(counts.selfReported, 3); // 1 claude task + 1 needsYou + 1 activity actor row
  assert.equal(counts.notConnected, 1); // 1 unreadable repo
  assert.equal(counts.unknown, 0);
  assert.equal('staged' in counts, false);

  const lockedCounts = computeBoardKeyCounts({ board: null, status: 'locked', lock: { kind: 'signed_out' }, locale: 'en', now });
  assert.equal(lockedCounts.measured, 0);
  assert.equal(lockedCounts.selfReported, 0);
  assert.equal(lockedCounts.notConnected, 1);
  assert.ok(lockedCounts.notConnectedReasons[0].includes('Not signed in'));

  const pubCounts = computePublicKeyCounts({
    activeTasks: [makeTask({ status: 'ACTIVE', outcome: null, evidence: 'self_reported' })],
    recentEndedTasks: [makeTask({ outcome: 'failed', evidence: 'measured' })],
    loadError: true,
    locale: 'ko',
    now,
  });
  assert.equal(pubCounts.measured, 1);
  assert.equal(pubCounts.selfReported, 1);
  assert.equal(pubCounts.notConnected, 1);
  assert.equal('staged' in pubCounts, false);
});

test('[UPM-OPS-06] ko and en copy objects contain every source-key, reason, outcome, and chip label', () => {
  for (const lang of ['ko', 'en'] as const) {
    const c = BOARD_ACTIVITY_COPY[lang];
    assert.ok(c.sourceKey.title && c.sourceKey.openAria && c.sourceKey.closeAria, lang);
    for (const k of ['measured', 'self_reported', 'staged', 'not_connected', 'unknown'] as const) {
      assert.ok(c.sourceKey.labels[k], `${lang}.${k}`);
    }
    for (const k of ['measured', 'self_reported', 'staged', 'not_connected'] as const) {
      assert.ok(c.sourceKey.descriptions[k], `${lang}.desc.${k}`);
    }
    assert.ok(c.timeKinds.measured && c.timeKinds.written && c.timeKinds.missing, lang);
    assert.ok(c.outcomeMissing && c.outcomeDetail.skipped && c.outcomeDetail.cancelled, lang);
    assert.ok(c.recentEndedTitle && c.recentEndedEmpty && c.loadingLabel && c.errorReason, lang);
    assert.ok(c.lockedReason.signed_out && c.lockedReason.other_account && c.lockedReason.session_missing, lang);
    assert.ok(c.readReasons.NO_ACCESS && c.readReasons.TOKEN_NEEDED && c.readReasons.FALLBACK, lang);
    assert.ok(c.claudeReasons.not_connected && c.claudeReasons.unreadable && c.claudeReasons.FALLBACK, lang);
    assert.ok(c.missingReasons.TOKEN_NEEDED && c.missingReasons.NO_ACCESS && c.missingReasons.FALLBACK, lang);
    assert.ok(c.chipLabels.thinking && c.chipLabels.coffeeBreak && c.chipLabels.stagedBoardroom && c.chipLabels.stagedWalking, lang);
    assert.ok(c.chipLabels.approvalCount(2).includes('2'), lang);
  }
  assert.equal(BOARD_ACTIVITY_COPY.ko.sourceKey.labels.staged, '예시 연출');
  assert.equal(BOARD_ACTIVITY_COPY.en.sourceKey.labels.staged, 'Staged example');
  assert.equal(BOARD_ACTIVITY_COPY.ko.sourceKey.descriptions.measured, 'GitHub 검사·배포처럼 직접 읽은 것');
  assert.equal(BOARD_ACTIVITY_COPY.ko.sourceKey.descriptions.self_reported, 'AI나 작업이 스스로 알린 것');
  assert.equal(BOARD_ACTIVITY_COPY.ko.sourceKey.descriptions.staged, '사무실 캐릭터의 걷기·대화 등 움직임');
  assert.equal(BOARD_ACTIVITY_COPY.ko.sourceKey.descriptions.not_connected, '읽지 못했거나 연결하지 않은 것과 그 이유');
});

test('[UPM-OPS-06] staged is the default for simulated speech and chips, never claiming real work', () => {
  assert.equal(resolveSpeechSource(undefined), 'staged');
  assert.equal(resolveSpeechSource({ bubble: '안녕', history: [] }), 'staged');
  assert.equal(resolveSpeechSource({ bubble: '실제', history: [], source: 'self_reported' }), 'self_reported');
  assert.equal(resolveChipSource(undefined), 'staged');
  assert.equal(resolveChipSource({ tone: 'working', text: '작업 중' }), 'staged');

  const agents = createInitialExecutiveAgents(42);
  for (const ag of agents) {
    assert.equal(ag.speechSource, 'staged');
    assert.equal(ag.statusSource, 'staged');
    assert.ok(!describeAgentActionLocationKo(ag).includes('집중 작업'));
  }

  const chips = buildExecutiveStatusChips({
    actors: [
      { id: 'exec-ceo', activity: 'SEATED', statusKo: '', carryingCoffee: false, seatedInBoardroom: true, statusSource: 'staged' },
      { id: 'exec-aro', activity: 'WALKING', statusKo: '', carryingCoffee: false, seatedInBoardroom: false, statusSource: 'staged' },
      { id: 'exec-cto', activity: 'SEATED', statusKo: '', carryingCoffee: true, seatedInBoardroom: false, statusSource: 'staged' },
    ],
    telemetryChips: {},
    pendingApprovalsByActor: {},
    thinkingAgentId: null,
  });
  assert.equal(chips['exec-ceo'].source, 'staged');
  assert.notEqual(chips['exec-ceo'].tone, 'working');
  assert.equal(chips['exec-aro'].source, 'staged');
  assert.notEqual(chips['exec-aro'].tone, 'working');
  assert.equal(chips['exec-cto'].source, 'staged');

  const liveMapped = mapLiveTelemetrySessionsToExecUpdates([
    { actorId: 'exec-cto', taskKo: '배포 확인', evidence: 'measured', timestamp: ago(0) },
    { actorId: 'exec-aro', taskKo: '감사 메모' },
    { actorId: 'exec-ceo', taskKo: '시각 누락', timestamp: 'bad-date' },
  ]);
  assert.equal(liveMapped.chipsByExec['exec-cto'].source, 'measured');
  assert.equal(liveMapped.chipsByExec['exec-aro'].source, 'self_reported');
  assert.equal(liveMapped.chipsByExec['exec-ceo'].source, 'unknown');

  const taskChips = mapActiveLiveTasksToTelemetryChips([
    makeTask({ id: 'a1', status: 'ACTIVE', outcome: null, evidence: 'measured', actorIds: ['exec-cto'] }),
    makeTask({ id: 'a2', status: 'ACTIVE', outcome: null, evidence: 'self_reported', actorIds: ['exec-aro'] }),
  ]);
  assert.equal(taskChips['exec-cto'].source, 'measured');
  assert.equal(taskChips['exec-aro'].source, 'self_reported');

  const speech = boardSpeechView([{ speaker: 'Anchor', text: '보고', atIso: ago(0) }], true, now);
  assert.equal(speech['exec-ceo']?.source, 'self_reported');

  const office = boardActivityView(null, true, now).office;
  assert.equal(office?.['exec-ceo']?.source, 'not_connected');
});

test('[UPM-OPS-06] Mooncrew badge shows LIVE only with a real signal from the last 2 minutes', () => {
  assert.equal(hasRecentMooncrewSignal([], now), false);
  assert.equal(
    hasRecentMooncrewSignal(
      [{ id: 'a1', displayName: 'A', toolKind: 'cursor', reportedStatus: { status: 'working', note: null, updatedAt: ago(121_000) } }],
      now,
    ),
    false,
  );
  assert.equal(
    hasRecentMooncrewSignal(
      [{ id: 'a1', displayName: 'A', toolKind: 'cursor', reportedStatus: { status: 'working', note: null, updatedAt: '2026-02-30T00:00:00Z' } }],
      now,
    ),
    false,
  );
  assert.equal(
    hasRecentMooncrewSignal(
      [{ id: 'a1', displayName: 'A', toolKind: 'cursor', reportedStatus: { status: 'working', note: null, updatedAt: ago(60_000) } }],
      now,
    ),
    true,
  );

  const topBarsSrc = readFileSync(new URL('../../src/dev-hq/exec-slice/execSliceTopBarsView.tsx', import.meta.url), 'utf8');
  assert.match(topBarsSrc, /hasRecentMooncrewSignal/);
  assert.match(topBarsSrc, /연출 · 내 AI 동료들/);
  assert.match(topBarsSrc, /<SourceShapeSvg kind="staged"/);
});

test('[UPM-OPS-06] actor inspector reports worker responsiveness separately from engine connection', () => {
  const inspectorSrc = readFileSync(
    new URL('../../src/dev-hq/exec-slice/execSliceActorInspectorView.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(inspectorSrc.includes('작업기 응답함'));
  assert.ok(inspectorSrc.includes('작업기 응답 없음'));
  assert.ok(inspectorSrc.includes('확인 안 됨'));
  assert.equal(inspectorSrc.includes('OAuth 연결됨'), false);
  assert.equal(inspectorSrc.includes('구독 OAuth 워커 실행'), false);
});

test('[UPM-OPS-06] autonomous life movement and posture logs read as scene direction, never work', () => {
  const logs: string[] = [];
  const pushLog = (_nick: string, reason: string) => logs.push(reason);
  const agents = createInitialExecutiveAgents(7);
  const grid = {
    cols: 10,
    rows: 10,
    cells: new Uint8Array(100).fill(1),
  };
  const grids = { 'exec-suite': grid, 'boardroom-suite': grid };
  for (const action of ['WORK_FOCUS', 'RETURN_DESK', 'BOARDROOM', 'ESPRESSO', 'WINDOW_GAZE', 'TIDY_DESK', 'FREE_ROAM', 'REPLY_PEER'] as const) {
    applyBrainDecisionToAgent(agents[0], agents, grids, { action, thought: '집중 작업 중' }, { pushLog });
  }
  triggerHuddleAll(agents, grids, pushLog);
  triggerBoardroomCouncilAll(agents, grids, pushLog);
  recallAllToExecSuite(agents, grids, pushLog);
  const seatedAgents = createInitialExecutiveAgents(8);
  seatedAgents[0].timer = 0;
  stepExecutiveAutonomousLife(seatedAgents, grids, 0.1, {
    weather: 'yellow_dust',
    solarHour: 14,
    curtainsClosed: false,
    setCurtainsClosed: () => {},
    pushLog,
  }, () => 0.1);

  assert.ok(logs.length >= 10);
  for (const line of logs) {
    assert.ok(line.startsWith('장면: '), `Expected scene prefix: ${line}`);
    assert.equal(line.includes('작업 중'), false, line);
    assert.equal(line.includes('근무'), false, line);
    assert.equal(line.includes('집중'), false, line);
  }
});

test('[UPM-OPS-06] failed board polls mark earlier items as last checked HH:MM and ignore stale responses', () => {
  assert.equal(formatLastCheckedLabel('2026-12-22T01:42:00Z', 'ko'), '마지막 확인 10:42');
  assert.equal(formatLastCheckedLabel('2026-12-22T01:42:00Z', 'en'), 'Last seen 10:42');
  assert.equal(formatLastCheckedLabel(null, 'ko'), '마지막 확인 시각 없음');

  const stale = markTelemetryChipsStale(
    { 'exec-cto': { tone: 'working', text: '배포 확인', source: 'measured' } },
    '2026-12-22T01:42:00Z',
    'ko',
  );
  assert.deepEqual(stale['exec-cto'], {
    tone: 'idle',
    text: '마지막 확인 10:42',
    source: 'unknown',
  });

  const guard = createLatestPollGuard();
  const first = guard.next();
  const second = guard.next();
  assert.equal(first.controller.signal.aborted, true);
  assert.equal(guard.isCurrent(first), false);
  assert.equal(guard.isCurrent(second), true);
  guard.cancel();
  assert.equal(second.controller.signal.aborted, true);
  assert.equal(guard.isCurrent(second), false);

  const liveEffectsSrc = readFileSync(
    new URL('../../src/dev-hq/exec-slice/execSliceLiveEffects.ts', import.meta.url),
    'utf8',
  );
  assert.match(liveEffectsSrc, /createLatestPollGuard/);
  assert.match(liveEffectsSrc, /markTelemetryChipsStale/);
  assert.match(liveEffectsSrc, /signal:\s*token\.controller\.signal/);
});
