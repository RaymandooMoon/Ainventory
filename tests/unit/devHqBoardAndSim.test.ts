// [UPM-OPS-05] [UPM-OPS-06] /dev board, expiry, governance math, redaction & honest counts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { BOARD_NOW, REPO_ROOT, boardAgo, goodGithubAnswer, makeBoardActivity, makeBoardDto, makeFakeGithub, makeForgeActor, makeGhRun, makeLiveTask, readRepoJson } from '../helpers/devHqTestHelpers.ts';
import { createDevBoardService, deployStateFor, summarizeChecks } from '../../server/devBoardService.js';
import { buildDualChannelReportEmail, validateDualChannelReportPayload } from '../../server/devHqReportMailer.js';
import { evaluateExactTwoThirdsQuorum, projectTier1PublicMinutes, projectTier1PublicState, verifyConstantTimeToken } from '../../server/devHqRouter.js';
import { sanitizeAppReturnTo } from '../../server/googleOAuthService.js';
import type { DevHqLiveTaskDto, SimDialogueEntry } from '../../src/dev-hq/devHqTypes.ts';
import {
  buildAinTalkMessagesByRoom,
  countUnreadMessages,
  type AinTalkServerMessage,
} from '../../src/dev-hq/ainTalkTypes.ts';
import { BOARD_ACTIVITY_COPY, normalizeUnifiedLeaders } from '../../src/dev-hq/devHqCopy.ts';
import {
  boardActivityEntries,
  boardActivityView,
  boardCounts,
  boardSpeechView,
  checkStateToSymbolState,
  computeBoardKeyCounts,
  computePublicKeyCounts,
  isDevBoardDto,
  mapLiveTaskToDisplay,
  mapTaskOutcomeToState,
  resolveBoardSource,
  type BoardActivity,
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
import { resolveChipSource, resolveSpeechSource, speechPosition } from '../../src/dev-hq/exec-slice/execStatusChips.ts';
import { hasRecentMooncrewSignal } from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import { STALE_READ_LABEL, countRealPending, readMarkLabel, resolveReadCount } from '../../src/dev-hq/exec-slice/sourcedCount.ts';
import {
  conveneBoardVote,
  createInitialOfficeSimState,
  findOfficePath,
  isDevHqPathname,
  isDevOfficePathname,
} from '../../src/dev-hq/officeSimEngine.ts';

const forge = makeForgeActor();
const snap = makeBoardActivity() as unknown as BoardActivity;
const task = (over: Record<string, unknown> = {}) => makeLiveTask(over) as unknown as DevHqLiveTaskDto;

test('[UPM-OPS-06] actor and board expire independently just after ten minutes', () => {
  const split = makeBoardActivity({ actors: { Gemini: { ...forge, lastSeenIso: boardAgo(600_001) }, OpenCode: { ...forge, lastSeenIso: boardAgo(600_000) } } }) as unknown as BoardActivity;
  const rows = [
    [snap, true, BOARD_NOW, 'work', 2, 'Forge ×2 · OpenCode, Gemini', 0],
    [split, true, BOARD_NOW, 'work', 1, 'Forge · OpenCode', 0],
    [{ ...snap, writtenAtIso: boardAgo(600_001), needsYou: ['검토'] }, true, BOARD_NOW, 'idle', 0, 'Forge', 0],
    [{ ...snap, needsYou: ['검토'], needsYouAtIso: boardAgo(600_000) }, true, BOARD_NOW, 'meeting', 2, 'Forge ×2 · OpenCode, Gemini', 1],
    [{ ...snap, needsYou: ['검토'], needsYouAtIso: boardAgo(600_000) }, true, BOARD_NOW + 1, 'work', 2, 'Forge ×2 · OpenCode, Gemini', 0],
    [{ ...snap, needsYou: ['검토'], needsYouAtIso: null }, true, BOARD_NOW, 'work', 2, 'Forge ×2 · OpenCode, Gemini', 0],
    [null, true, BOARD_NOW, 'idle', 0, 'Forge', 0],
  ] as const;
  for (const [act, auth, now, mode, count, label, needsLen] of rows) {
    const v = boardActivityView(act, auth, now);
    assert.deepEqual({ mode: v.office?.['exec-cto']?.mode, count: v.office?.['exec-cto']?.count, label: v.office?.['exec-cto']?.label, needs: v.needsYou.length }, { mode, count, label, needs: needsLen });
  }
  assert.ok(boardActivityView(split, true, BOARD_NOW).rows.includes('Forge · Gemini 마지막 확인 10:31'));
  assert.deepEqual(boardActivityView({ ...snap, needsYou: ['검토'] }, false, BOARD_NOW), { office: null, rows: [], needsYou: [] });
});

test('[UPM-OPS-06] devBoardService summarizes checks, deploy state & unreadable facts', async () => {
  for (const [runs, state, failed] of [
    [[], 'none', []],
    [[makeGhRun(2, 'CI', 'completed', 'success'), makeGhRun(1, 'CI', 'completed', 'failure')], 'passed', []],
    [[makeGhRun(2, 'CI', 'completed', 'action_required')], 'unknown', []],
    [[makeGhRun(2, 'CI', 'completed', 'failure'), makeGhRun(3, 'M', 'completed', 'skipped')], 'failed', ['CI']],
  ] as const) assert.deepEqual({ s: summarizeChecks([...runs]).state, f: summarizeChecks([...runs]).failed }, { s: state, f: [...failed] });
  const order = new Map([['new', 0], ['live', 1], ['old', 2]]);
  for (const [sha, files, exp] of [['old', null, 'live'], ['new', ['server/a.js'], 'waiting'], ['new', ['docs/a.md'], 'not_needed'], ['new', null, 'unknown'], ['off', null, 'unknown']] as const) {
    assert.equal(deployStateFor({ order, sha, liveSha: 'live', files: files ? [...files] : null, paths: ['server/'] }), exp);
  }
  assert.equal(deployStateFor({ order, sha: 'new', liveSha: 'gone', files: ['server/a.js'], paths: ['server/'] }), 'unknown');
  const T0 = Date.parse('2026-12-21T21:00:00Z');
  const repos = [{ id: 'invtry', repo: 'o/r', labelKo: 'iNVTRY' }];
  const goodGh = makeFakeGithub(goodGithubAnswer);
  const cachedSvc = createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: goodGh.fetchImpl, now: () => T0, repos });
  const r1 = (await cachedSvc.getGithubBoard()).repos[0];
  assert.deepEqual({ url: r1.merged[0].url, deploy: r1.merged[0].deploy.map((d: { state: string }) => d.state), live: r1.production[0].title }, { url: null, deploy: ['not_needed', 'waiting'], live: 'live one' });
  const callsBeforeForce = goodGh.calls.length;
  await cachedSvc.getGithubBoard({ force: true });
  assert.equal(goodGh.calls.length, callsBeforeForce);
  const err = (await createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: makeFakeGithub(() => ({ status: 404 })).fetchImpl, now: () => T0, repos }).getGithubBoard()).repos[0];
  assert.deepEqual({ reason: err.reason, openPrs: err.openPrs }, { reason: 'NO_ACCESS', openPrs: undefined });
  const noTok = (await createDevBoardService({ env: {}, fetchImpl: makeFakeGithub(() => ({ status: 404 })).fetchImpl, now: () => T0, repos }).getGithubBoard()).repos[0];
  assert.equal(noTok.reason, 'TOKEN_NEEDED');
  const badDeploy = (await createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: makeFakeGithub((p) => (p.includes('/deployments') ? { status: 500 } : goodGithubAnswer(p))).fetchImpl, now: () => T0, repos }).getGithubBoard()).repos[0];
  assert.equal(badDeploy.production[0].reason, 'GITHUB_ERROR');
  assert.deepEqual(badDeploy.merged[0].deploy.map((d: { state: string }) => d.state), ['unknown', 'unknown']);
  let clock = T0;
  let down = false;
  const rateSvc = createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: makeFakeGithub((p) => (down ? { status: 403, remaining: '0' } : goodGithubAnswer(p))).fetchImpl, now: () => clock, repos });
  await rateSvc.getGithubBoard();
  down = true;
  clock += 60_000;
  const staleRepo = (await rateSvc.getGithubBoard()).repos[0];
  assert.deepEqual({ stale: staleRepo.stale, reason: staleRepo.reason, measuredAtIso: staleRepo.measuredAtIso }, { stale: true, reason: 'RATE_LIMITED', measuredAtIso: new Date(T0).toISOString() });
  const anonFallback = makeFakeGithub((p, authed) => (authed ? { status: 404 } : goodGithubAnswer(p)));
  const board = await createDevBoardService({ env: { GITHUB_TOKEN: 't' }, fetchImpl: anonFallback.fetchImpl, now: () => T0, repos }).getGithubBoard();
  assert.deepEqual({ status: board.repos[0].status, refresh: board.refreshSeconds, anon: anonFallback.calls.some((c) => !c.authed) }, { status: 'ok', refresh: 600, anon: true });
  assert.equal(boardCounts({ ok: true, generatedAtIso: '2026-12-21T21:00:00Z', github: { auth: 'token', refreshSeconds: 45, repos: [{ id: 'c', labelKo: '케미', status: 'error', reason: 'NO_ACCESS', measuredAtIso: '2026-12-21T21:00:00Z' }] }, approvals: { measuredAtIso: '2026-12-21T21:00:00Z', count: 2, items: [] } } as unknown as DevBoardDto).openPrs, null);
});

test('[UPM-OPS-05] evaluates exact rational 2/3 supermajority math without floating-point rejection on 11.0x / 16.5x', () => {
  for (const [yes, pool, exp] of [[11.0, 16.5, true], [10.5, 16.5, false], [11.0, 16.0, true], [10.5, 16.0, false]] as const) {
    assert.equal(evaluateExactTwoThirdsQuorum(yes, pool), exp);
  }
});

test('[UPM-OPS-05] projects Tier-1 Public Investor DTO with zero private aliases, zero agent file paths, and zero Chairman ledger keys', () => {
  const roster = readRepoJson('ops/company/roster.json');
  const dto = projectTier1PublicState({ charter: readRepoJson('ops/company/charter.json'), roster });
  const mins = projectTier1PublicMinutes([readRepoJson('ops/company/minutes/MINUTES-2026-001.json')]);
  const raw = JSON.stringify(dto);
  assert.deepEqual({ tier: dto.tier, auth: dto.chairmanAuthenticated, name: dto.company.chairmanPublicName, ledger: 'chairmanLedger' in dto }, { tier: 'public_investor', auth: false, name: 'Raymond Moon', ledger: false });
  for (const s of ['만두님', 'Raymandoo님', '.agent/agents/']) assert.equal(raw.includes(s), false, s);
  assert.deepEqual({ redacted: mins[0].redactedForPublic, res: 'resolutions' in mins[0] }, { redacted: true, res: false });
  for (const [p, hq, off] of [
    ['/dev', true, false],
    ['/dev/', true, false],
    ['/Ainventory/dev', true, false],
    ['/app', false, false],
    ['/dev-office', false, true],
    ['/dev-office/', false, true],
  ] as const) {
    assert.deepEqual([isDevHqPathname(p), isDevOfficePathname(p)], [hq, off], p);
  }
  for (const [p, exp] of [['/dev', '/dev'], ['/dev/', '/dev/'], ['/dev-office', '/dev-office'], ['/dev-officer', '/app'], ['/dev-evil', '/app'], ['//evil.com/dev', '/app']] as const) assert.equal(sanitizeAppReturnTo(p), exp);
  const tok = ['chair', 'token', 'thirty', 'two', 'chars', 'minimum', 'ok'].join('_');
  assert.deepEqual([verifyConstantTimeToken(tok, tok), verifyConstantTimeToken('wrong', tok), verifyConstantTimeToken('short', 'short')], [true, false, false]);
  const unified = normalizeUnifiedLeaders(roster.executives, roster.departments);
  assert.equal(unified.reduce((sum, u) => sum + u.votingWeight, 0), 18.0);
  const v1 = conveneBoardVote(createInitialOfficeSimState(unified, 7));
  const v2 = conveneBoardVote(v1);
  assert.equal(v1.boardVote.phase, v2.boardVote.phase);
});

test('[UPM-OPS-05] enforces strict 2-channel email reporting and blocks unattested minutes or unauthorized channels', () => {
  assert.equal(validateDualChannelReportPayload({ channel: 'RANDOM_DM', headline: 'h', summaryLines: ['x'] }).code, 'FORBIDDEN_REPORT_CHANNEL');
  assert.equal(validateDualChannelReportPayload({ channel: 'ALL_HANDS_MINUTES_REPORT', headline: 'h', summaryLines: ['x'], aroAuditAttestation: { sodCompliance: false } }).code, 'ARO_ATTESTATION_REQUIRED');
  const mail = buildDualChannelReportEmail({ channel: 'CEO_DIRECT_REPORT', headline: '배포 완료', summaryLines: ['검증 통과'] }, { now: new Date('2026-12-07T08:00:00Z'), env: {} });
  assert.deepEqual(mail.to, ['raymond@ainvtry.com']);
  assert.equal(mail.subject.startsWith('[iNVTRY CEO 직보]'), true);
});

test('[UPM-OPS-06] outcome never maps failed, skipped, cancelled, or unknown to done', () => {
  for (const kind of ['github_repo', 'github_pr', 'github_check', 'github_deploy', 'approval'] as const) {
    const info = resolveBoardSource({ kind, readable: true, timestampIso: boardAgo(0), outcome: 'passed' }, BOARD_NOW);
    assert.deepEqual(
      { kind: info.kind, timeKind: info.timeKind, missingTime: info.missingTime, missingOutcome: info.missingOutcome },
      { kind: 'measured', timeKind: 'measured', missingTime: false, missingOutcome: false },
      kind
    );
  }
  for (const kind of ['claude_task', 'claude_engine', 'engine_activity'] as const) {
    const info = resolveBoardSource({ kind, readable: true, timestampIso: boardAgo(0), outcome: 'working' }, BOARD_NOW);
    assert.deepEqual({ kind: info.kind, timeKind: info.timeKind }, { kind: 'self_reported', timeKind: 'written' }, kind);
  }
  for (const [input, exp] of [
    [{ kind: 'github_repo' as const, readable: false, reason: 'TOKEN_NEEDED' }, { kind: 'not_connected', reason: BOARD_ACTIVITY_COPY.ko.readReasons.TOKEN_NEEDED }],
    [{ kind: 'github_check' as const, readable: false, reason: 'NO_ACCESS', useMissingReason: true, locale: 'en' as const }, { kind: 'not_connected', reason: BOARD_ACTIVITY_COPY.en.missingReasons.NO_ACCESS }],
    [{ kind: 'claude_task' as const, readable: false, reason: 'not_connected' }, { kind: 'not_connected', reason: BOARD_ACTIVITY_COPY.ko.claudeReasons.not_connected }],
    [{ kind: 'github_check' as const, readable: true, timestampIso: boardAgo(0), outcome: 'unreadable' as const }, { kind: 'not_connected' }],
  ] as const) {
    const info = resolveBoardSource(input, BOARD_NOW);
    assert.equal(info.kind, exp.kind);
    if ('reason' in exp) assert.equal(info.reason, exp.reason);
  }
  for (const badTime of [null, undefined, '', '2026-02-30T00:00:00Z']) {
    const info = resolveBoardSource({ kind: 'github_check', readable: true, timestampIso: badTime }, BOARD_NOW);
    assert.deepEqual({ kind: info.kind, missingTime: info.missingTime }, { kind: 'unknown', missingTime: true });
  }
  for (const outcome of ['unknown', null] as const) {
    const info = resolveBoardSource({ kind: 'github_deploy', readable: true, timestampIso: boardAgo(0), outcome, expectsOutcome: true }, BOARD_NOW);
    assert.deepEqual({ kind: info.kind, missingOutcome: info.missingOutcome }, { kind: 'unknown', missingOutcome: true });
  }
  for (const [o, exp] of [['success', 'done'], ['failed', 'failed'], ['skipped', 'stopped'], ['cancelled', 'stopped'], ['unknown', 'unknown'], [null, 'unknown'], [undefined, 'unknown'], ['neutral', 'unknown'], ['timed_out', 'unknown'], ['completed', 'unknown']] as const) {
    assert.equal(mapTaskOutcomeToState(o), exp, String(o));
    if (o !== 'success') assert.notEqual(mapLiveTaskToDisplay(task({ outcome: o }), 'ko', BOARD_NOW).outcomeState, 'done', String(o));
  }
  const skipped = mapLiveTaskToDisplay(task({ outcome: 'skipped', evidence: 'self_reported' }), 'ko', BOARD_NOW);
  assert.deepEqual({ state: skipped.outcomeState, src: skipped.source.kind }, { state: 'stopped', src: 'self_reported' });
  const unknownOutcome = mapLiveTaskToDisplay(task({ outcome: 'unknown', evidence: 'measured' }), 'ko', BOARD_NOW);
  assert.deepEqual({ state: unknownOutcome.outcomeState, src: unknownOutcome.source.kind }, { state: 'unknown', src: 'unknown' });
  const missingTime = mapLiveTaskToDisplay(task({ outcome: 'success', timestamp: '' }), 'ko', BOARD_NOW);
  assert.deepEqual({ state: missingTime.outcomeState, src: missingTime.source.kind }, { state: 'done', src: 'unknown' });
  for (const [s, exp] of [['passed', 'done'], ['failed', 'failed'], ['cancelled', 'stopped'], ['unknown', 'unknown'], ['none', 'unknown'], ['unreadable', 'unknown']] as const) assert.equal(checkStateToSymbolState(s), exp);
  const board = makeBoardDto({ writtenAtIso: boardAgo(0), needsYouAtIso: boardAgo(0), needsYou: ['n'], actors: { Claude: forge } }) as unknown as DevBoardDto;
  const kc = computeBoardKeyCounts({ board, status: 'ready', lock: null, activityEntries: boardActivityEntries(board.activity, true, BOARD_NOW, 'ko'), recentEndedTasks: [task()], locale: 'ko', now: BOARD_NOW });
  assert.deepEqual({ m: kc.measured, s: kc.selfReported, n: kc.notConnected, u: kc.unknown, staged: 'staged' in kc }, { m: 5, s: 3, n: 1, u: 0, staged: false });
  const lockedCounts = computeBoardKeyCounts({ board: null, status: 'locked', lock: { kind: 'signed_out' }, locale: 'en', now: BOARD_NOW });
  assert.deepEqual({ m: lockedCounts.measured, s: lockedCounts.selfReported, n: lockedCounts.notConnected }, { m: 0, s: 0, n: 1 });
  const pubCounts = computePublicKeyCounts({ activeTasks: [task({ status: 'ACTIVE', outcome: null, evidence: 'self_reported' })], recentEndedTasks: [task({ outcome: 'failed', evidence: 'measured' })], loadError: true, locale: 'ko', now: BOARD_NOW });
  assert.deepEqual({ m: pubCounts.measured, s: pubCounts.selfReported, n: pubCounts.notConnected, staged: 'staged' in pubCounts }, { m: 1, s: 1, n: 1, staged: false });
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
    { actorId: 'exec-cto', taskKo: '배포 확인', evidence: 'measured', timestamp: boardAgo(0) },
    { actorId: 'exec-aro', taskKo: '감사 메모' },
    { actorId: 'exec-ceo', taskKo: '시각 누락', timestamp: 'bad-date' },
  ]);
  assert.equal(liveMapped.chipsByExec['exec-cto'].source, 'measured');
  assert.equal(liveMapped.chipsByExec['exec-aro'].source, 'self_reported');
  assert.equal(liveMapped.chipsByExec['exec-ceo'].source, 'unknown');

  const taskChips = mapActiveLiveTasksToTelemetryChips([
    task({ id: 'a1', status: 'ACTIVE', outcome: null, evidence: 'measured', actorIds: ['exec-cto'] }),
    task({ id: 'a2', status: 'ACTIVE', outcome: null, evidence: 'self_reported', actorIds: ['exec-aro'] }),
  ]);
  assert.equal(taskChips['exec-cto'].source, 'measured');
  assert.equal(taskChips['exec-aro'].source, 'self_reported');

  const speech = boardSpeechView([{ speaker: 'Anchor', text: '보고', atIso: boardAgo(0) }], true, BOARD_NOW);
  assert.equal(speech['exec-ceo']?.source, 'self_reported');

  const office = boardActivityView(null, true, BOARD_NOW).office;
  assert.equal(office?.['exec-ceo']?.source, 'not_connected');
});

test('[UPM-OPS-06] Mooncrew badge shows LIVE only with a real signal from the last 2 minutes', () => {
  assert.equal(hasRecentMooncrewSignal([], BOARD_NOW), false);
  const cases: ReadonlyArray<readonly [string, string, boolean]> = [
    ['1ms past 2m limit', boardAgo(120_001), false],
    ['1s past 2m limit', boardAgo(121_000), false],
    ['exact 2m limit', boardAgo(120_000), true],
    ['1m ago', boardAgo(60_000), true],
    ['invalid calendar date', '2026-02-30T00:00:00Z', false],
  ];
  for (const [label, updatedAt, expected] of cases) {
    assert.equal(
      hasRecentMooncrewSignal(
        [{ id: 'a1', displayName: 'A', toolKind: 'cursor', reportedStatus: { status: 'working', note: null, updatedAt } }],
        BOARD_NOW
      ),
      expected,
      label
    );
  }

  const topBarsSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSliceTopBarsView.tsx'), 'utf8');
  assert.match(topBarsSrc, /hasRecentMooncrewSignal/);
  assert.match(topBarsSrc, /연출 · 내 AI 동료들/);
  assert.match(topBarsSrc, /<SourceShapeSvg kind="staged"/);
});

test('[UPM-OPS-06] actor inspector reports worker responsiveness separately from engine connection', () => {
  const inspectorSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSliceActorInspectorView.tsx'),
    'utf8'
  );
  assert.ok(inspectorSrc.includes('작업기 응답함'));
  assert.ok(inspectorSrc.includes('작업기 응답 없음'));
  assert.ok(inspectorSrc.includes('확인 안 됨'));
  assert.ok(inspectorSrc.includes('엔진 연결 안 됨'));
  assert.ok(inspectorSrc.includes('엔진 연결됨 ('));
  assert.ok(inspectorSrc.includes("!workerStatus?.online || engineQuota.tier === 'UNPROBED'"));
  assert.equal(inspectorSrc.includes('OAuth 연결됨'), false);
  assert.equal(inspectorSrc.includes('구독 OAuth 워커 실행'), false);
});

test('[UPM-OPS-06] autonomous life movement and posture logs read as scene direction, never work', () => {
  const logs: string[] = [];
  const pushLog = (_nick: string, reason: string) => logs.push(reason);
  const agents = createInitialExecutiveAgents(7);
  const grid = { cols: 10, rows: 10, cells: new Uint8Array(100).fill(1) };
  const grids = { 'exec-suite': grid, 'boardroom-suite': grid };
  for (const action of ['WORK_FOCUS', 'RETURN_DESK', 'BOARDROOM', 'ESPRESSO', 'WINDOW_GAZE', 'TIDY_DESK', 'FREE_ROAM', 'REPLY_PEER'] as const) {
    applyBrainDecisionToAgent(agents[0], agents, grids, { action, thought: '집중 작업 중' }, { pushLog });
  }
  triggerHuddleAll(agents, grids, pushLog);
  triggerBoardroomCouncilAll(agents, grids, pushLog);
  recallAllToExecSuite(agents, grids, pushLog);
  const seatedAgents = createInitialExecutiveAgents(8);
  seatedAgents[0].timer = 0;
  stepExecutiveAutonomousLife(
    seatedAgents,
    grids,
    0.1,
    {
      weather: 'yellow_dust',
      solarHour: 14,
      curtainsClosed: false,
      setCurtainsClosed: () => {},
      pushLog,
    },
    () => 0.1
  );

  assert.ok(logs.length >= 10);
  for (const line of logs) {
    assert.ok(line.startsWith('장면: '), `Expected scene prefix: ${line}`);
    assert.equal(line.includes('작업 중'), false, line);
    assert.equal(line.includes('근무'), false, line);
    assert.equal(line.includes('집중'), false, line);
  }
});

test('[UPM-OPS-06] AIN Talk unread counting excludes staged sim dialogues and counts only unread server messages', () => {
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

  // Even without a seed-/sim- prefix key, isStaged excludes the message from unread counts.
  assert.equal(countUnreadMessages([{ key: 'custom-1', isMe: false, isStaged: true, sortMs: 5000 }], 0), 0);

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

test('[UPM-OPS-06] meeting-room wall never prints unread values as zero, door marks staged count, and default integrations have no digits', () => {
  const wall = fs.readFileSync(path.join(REPO_ROOT, 'src/dev-hq/exec-slice/officeCanvasOverlays.ts'), 'utf8');
  assert.match(wall, /pendingApprovals \?\? '–'/);
  assert.match(wall, /telemetry\.integrationsRead \? item\?\.metric : '–'/);
  assert.match(wall, /일부만 읽음/);
  assert.match(wall, /마지막으로 읽은 값/);
  const effects = fs.readFileSync(path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSliceLiveEffects.ts'), 'utf8');
  assert.match(effects, /pendingApprovals:\s*officeStateRead === 'read' \|\| officeStateRead === 'stale' \? countRealPending\(approvals\) : null/);
  const draw = fs.readFileSync(path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSuiteDraw.ts'), 'utf8');
  assert.match(draw, /대회의실 이동 →\$\{targetCount > 0 \? ` △ \$\{targetCount\}`/);

  const shared = fs.readFileSync(path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSliceShared.ts'), 'utf8');
  const start = shared.indexOf('export function createTenantDefaultIntegrations');
  assert.ok(start >= 0);
  const block = shared.slice(start, shared.indexOf('\n}', start));
  const metrics = [...block.matchAll(/metric:\s*'([^']*)'/g)].map((m) => m[1]);
  assert.equal(metrics.length, 6);
  for (const metric of metrics) {
    assert.equal(metric, '–');
    assert.ok(!/\d/.test(metric));
  }
  assert.match(block, /antigravity:[\s\S]*?summary:\s*'읽지 못함'[\s\S]*?metric:\s*'–'/);
});

test('[UPM-OPS-06] rejects malformed board activity/lines and hides real speech when signed out', () => {
  const baseBoard = { ok: true, generatedAtIso: boardAgo(0), github: { repos: [] }, approvals: { items: [] }, activity: snap };
  assert.equal(isDevBoardDto(baseBoard), true);
  assert.equal(isDevBoardDto({ ...baseBoard, generatedAtIso: 'bad' }), false);
  for (const patch of [
    { actors: undefined },
    { actors: [] },
    { writtenAtIso: 'invalid' },
    { needsYouAtIso: 'invalid' },
    { needsYou: [null] },
    { actors: { Dot: null } },
    { actors: { Dot: { ...forge, sinceIso: 'no' } } },
    { actors: { Dot: { ...forge, lastSeenIso: '12/21/2026' } } },
    { actors: { Dot: { ...forge, lastDone: { ...forge, ok: true, atIso: 'bad' } } } },
    { actors: { Dot: { ...forge, role: 'other' } } },
  ]) {
    assert.equal(isDevBoardDto({ ...baseBoard, activity: { ...snap, ...patch } }), false);
  }
  const line = { speaker: 'Forge' as const, text: '소식', atIso: boardAgo(0) };
  for (const badLines of [
    null,
    Array.from({ length: 41 }, () => line),
    [{ ...line, speaker: 'Unknown' }],
    [{ ...line, text: '   ' }],
    [{ ...line, text: '가'.repeat(141) }],
    [{ ...line, atIso: '2026-02-30T00:00:00Z' }],
    [{ ...line, task: '나'.repeat(61) }],
  ]) {
    assert.equal(isDevBoardDto({ ...baseBoard, lines: badLines }), false);
  }
  assert.equal(isDevBoardDto({ ...baseBoard, speakersWithLines: ['Unknown'] }), false);
  assert.deepEqual(boardSpeechView([{ speaker: 'Anchor', text: '<b>그대로</b>', atIso: boardAgo(1000) }], false, BOARD_NOW), {});
});

test('[UPM-OPS-06] uses resolveReadCount for inbox and never prints approvals.length directly', () => {
  for (const [state, n, exp] of [['read', 0, { text: '0', kind: 'measured' }], ['stale', 3, { text: '3', kind: 'unknown' }], ['unread', 7, { text: '–', kind: 'not_connected' }], ['pending', 3, { text: '…', kind: null }]] as const) {
    assert.deepEqual(resolveReadCount(state, n), exp);
  }
  assert.equal(STALE_READ_LABEL, '마지막으로 읽은 값');
  assert.equal(
    readMarkLabel('stale', { measured: '측정됨', not_connected: '연결 안 됨', unknown: '출처 불명' }),
    '마지막으로 읽은 값'
  );
  assert.equal(countRealPending([]), 0);
  assert.equal(countRealPending([{ status: 'pending' }, { status: 'pending', isSimulated: true }, { status: 'approved' }, { status: 'rejected' }, { status: 'pending' }]), 2);
  const topSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSliceTopBarsView.tsx'), 'utf8');
  assert.match(topSrc, /resolveReadCount\(officeStateRead,\s*countRealPending\(approvals\)\)/);
  assert.equal(topSrc.includes('인박스 ({inboxCount.text})'), true);
  assert.equal(topSrc.includes('인박스 ({approvals.length})'), false);
});

test('[UPM-OPS-06] guards /state hydration sequence and skips polling after 401/403 refusal', () => {
  assert.equal(formatLastCheckedLabel('2026-12-22T01:42:00Z', 'en'), 'Last seen 10:42');
  assert.equal(formatLastCheckedLabel(null, 'ko'), '마지막 확인 시각 없음');
  assert.deepEqual(markTelemetryChipsStale({ 'exec-cto': { tone: 'working', text: 'x', source: 'measured' } }, '2026-12-22T01:42:00Z', 'ko')['exec-cto'], { tone: 'idle', text: '마지막 확인 10:42', source: 'unknown' });
  const guard = createLatestPollGuard();
  const [p1, p2] = [guard.next(), guard.next()];
  assert.deepEqual([p1.controller.signal.aborted, guard.isCurrent(p1), guard.isCurrent(p2)], [true, false, true]);
  guard.cancel();
  assert.deepEqual([p2.controller.signal.aborted, guard.isCurrent(p2)], [true, false]);
  const effSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSliceLiveEffects.ts'), 'utf8');
  assert.match(effSrc, /createLatestPollGuard/);
  assert.match(effSrc, /markTelemetryChipsStale/);
  assert.match(effSrc, /signal:\s*token\.controller\.signal/);
  assert.ok(/let hydrateSeq = 0;/.test(effSrc) && (effSrc.match(/seq !== hydrateSeq/g) ?? []).length >= 2);
  assert.ok(/r\.status === 401 \|\| r\.status === 403/.test(effSrc) && /lastReadRefused = refused;/.test(effSrc) && /!lastReadRefused/.test(effSrc) && /stateReadStatus === 'read' \|\| stateReadStatus === 'stale' \|\| stateReadStatus === 'unread'/.test(effSrc) && (effSrc.match(/shouldRetryStateRead\(\)/g) ?? []).length >= 3);
});

test('[UPM-OPS-06] findOfficePath stops at start tile without omitting or duplicating steps', () => {
  assert.deepEqual(findOfficePath({ tx: 8, ty: 8 }, { tx: 10, ty: 8 }, new Set()), [
    { tx: 9, ty: 8 },
    { tx: 10, ty: 8 },
  ]);
});

test('[UPM-OPS-06] speechPosition clamps horizontal bubbles with 4px viewport margins', () => {
  for (const [center, expX] of [[0, 4], [200, 116]] as const) {
    assert.deepEqual(speechPosition(center, 100, 80, 40, 200, []), { x: expX, y: 60, w: 80, h: 40 });
  }
});

test('[UPM-OPS-06] keeps real approvals apart from practice signals and rehydrates via /state on sync', () => {
  const actions = fs.readFileSync(
    path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSliceCommandActions.ts'),
    'utf8'
  );
  const syncStart = actions.indexOf('const handleSyncLiveApprovals =');
  const syncEnd = actions.indexOf('const handleExecuteApproval =', syncStart);
  assert.ok(syncStart >= 0 && syncEnd > syncStart);
  const syncBlock = actions.slice(syncStart, syncEnd);
  assert.equal(syncBlock.includes('setAllApprovals(data.approvals)'), false);
  assert.match(syncBlock, /rehydrateStateRef\.current\?\.\(\)/);

  assert.equal(actions.includes('/mcp'), false);
  assert.doesNotMatch(actions, /\/adapters\//);
  assert.doesNotMatch(actions, /Edge 38ms|p95 84ms|Visual QC PASS|PR #128|136건/);
  assert.doesNotMatch(actions, /ok: true, message: '로컬 무대/);

  const mcpStart = actions.indexOf('const handleTriggerLiveMcpApproval =');
  const mcpEnd = actions.indexOf('const handleApprovalDecision =', mcpStart);
  assert.ok(mcpStart >= 0 && mcpEnd > mcpStart);
  const mcpBlock = actions.slice(mcpStart, mcpEnd);
  assert.equal(mcpBlock.includes('fetch('), false);
  assert.equal(mcpBlock.includes('externalUrl'), false);
  assert.match(mcpBlock, /isSimulated:\s*true/);
  assert.match(mcpBlock, /title:\s*'연습용 결재 \(연출\)'/);
  assert.match(mcpBlock, /summary:\s*'화면 반응을 보는 연습입니다\. 승인해도 아무것도 실행되지 않아요\.'/);
  assert.match(mcpBlock, /sourceKind:\s*'staged'/);
});

test('[UPM-OPS-06] prevents re-running handled approvals, marking handled before success, or double approval', () => {
  const inbox = fs.readFileSync(
    path.join(REPO_ROOT, 'src/dev-hq/exec-slice/ApprovalCommandInboxDrawer.tsx'),
    'utf8'
  );
  const confirmStart = inbox.indexOf('const handleConfirmExecute =');
  const confirmEnd = inbox.indexOf('return (', confirmStart);
  assert.ok(confirmStart >= 0 && confirmEnd > confirmStart);
  const confirmBlock = inbox.slice(confirmStart, confirmEnd);
  assert.match(confirmBlock, /approvals\.find\(\(a\) => a\.id === confirmItem\.id\)/);
  assert.match(confirmBlock, /!current \|\| current\.status !== 'pending'/);
  assert.match(confirmBlock, /이미 처리된 결재예요\. 목록을 다시 확인해 주세요\./);
  assert.match(inbox, /disabled=\{executing \|\| confirmLocked \|\| confirmStaleOrMissing\}/);

  const actions = fs.readFileSync(
    path.join(REPO_ROOT, 'src/dev-hq/exec-slice/execSliceCommandActions.ts'),
    'utf8'
  );
  const decision = actions.slice(actions.indexOf('const handleApprovalDecision'));
  const guardIdx = decision.indexOf('if (!res.ok || data?.ok === false)');
  assert.ok(guardIdx >= 0 && guardIdx < decision.lastIndexOf('markDecided();'));
  assert.match(decision, /승인' : '반려'}하지 못했어요/);
  assert.match(actions, /if \(decidingApprovalRef\.current\) return;/);
});
