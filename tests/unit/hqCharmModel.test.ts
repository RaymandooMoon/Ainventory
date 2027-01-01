// [UPM-HQ-04] Charm view data layer: mood, progress, activity, gestures and KR/EN copy
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  CHARM_LONG_PRESS_MS,
  appendCharmPastWork,
  buildCharmActivity,
  refreshCharmPastWork,
  buildCharmWorkLog,
  charmActivityTime,
  charmWorkLines,
  charmWorkTime,
  classifyPointerGesture,
  countPendingApprovals,
  isPinchOut,
  computeCharmProgress,
  deriveCharmMood,
  gazeFromTilt,
  isShakeMotion,
  outfitTone,
  wrapCharmIndex,
} from '../../src/hq/charm/charmModel.ts';
import { charmDecisionError, loadCharmData, loadOlderCharmWork } from '../../src/hq/charm/charmApi.ts';
import { CHARM_COPY, charmActivityLabel, charmBubble, charmStateLabel, charmWatchStateLabel, fillCharmCopy } from '../../src/hq/charm/charmCopy.ts';
import { buildCharmPackSummary } from '../../src/hq/charm/charmPack.ts';
import type { CharmApproval, CharmAuditEntry, CharmUsageRow, CharmWorkLogEntry } from '../../src/hq/charm/charmModel.ts';

const NOW = new Date('2026-12-11T10:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const audit = (actor: string, action: string, at: string): CharmAuditEntry => ({ id: `${actor}-${action}-${at}`, actor, action, at });
const usage = (agentId: string, day: string, costUsd = 0, errors = 0): CharmUsageRow => ({ agentId, day, costUsd, errors });
const approval = (agentId: string, status = 'pending'): CharmApproval => ({ id: `apr_${agentId}`, agentId, title: 'Send the weekly report', detail: '', status, createdAt: minutesAgo(1) });

describe('deriveCharmMood with a self-reported status (decision D9)', () => {
  const reported = (status: 'working' | 'break' | 'blocked', minutes: number, note: string | null = null) => ({ status, note, updatedAt: minutesAgo(minutes) });

  it('prefers a fresh report over what the audit log suggests and carries the note', () => {
    const busyAudit = [audit('a1', 'usage.report', minutesAgo(2))];
    const onBreak = deriveCharmMood({ agentId: 'a1', approvals: [], usage: [], audit: busyAudit, reported: reported('break', 5), now: NOW });
    assert.equal(onBreak.state, 'BREAK');
    const blocked = deriveCharmMood({ agentId: 'a1', approvals: [], usage: [], audit: [], reported: reported('blocked', 1, 'Waiting on CI'), now: NOW });
    assert.equal(blocked.state, 'ALERT');
    assert.equal(blocked.statusNote, 'Waiting on CI');
    assert.equal(charmBubble('en', blocked, null), 'Waiting on CI');
  });

  it('still raises a hand for a pending approval, and ignores reports older than 30 minutes', () => {
    const asking = deriveCharmMood({ agentId: 'a1', approvals: [approval('a1')], usage: [], audit: [], reported: reported('working', 1), now: NOW });
    assert.equal(asking.state, 'APPROVAL_REQUEST');
    const stale = deriveCharmMood({ agentId: 'a1', approvals: [], usage: [], audit: [], reported: reported('working', 31, 'old'), now: NOW });
    assert.equal(stale.state, 'BREAK');
    assert.equal(stale.statusNote, null);
  });
});

describe('deriveCharmMood', () => {
  it('is BREAK with the idle pose when nothing happened recently', () => {
    const mood = deriveCharmMood({ agentId: 'a1', approvals: [], usage: [], audit: [audit('a1', 'approval.request', minutesAgo(90))], now: NOW });
    assert.equal(mood.state, 'BREAK');
    assert.equal(mood.pose, 'idle');
    assert.equal(mood.costSpike, false);
    assert.equal(mood.pendingApproval, null);
  });

  it('is WORKING with the laptop pose after own activity in the last 15 minutes', () => {
    const mood = deriveCharmMood({ agentId: 'a1', approvals: [], usage: [], audit: [audit('a1', 'usage.report', minutesAgo(5)), audit('a2', 'x', minutesAgo(1))], now: NOW });
    assert.equal(mood.state, 'WORKING');
    assert.equal(mood.pose, 'laptop');
  });

  it('ignores other agents and users when deciding WORKING', () => {
    const mood = deriveCharmMood({ agentId: 'a1', approvals: [approval('a2')], usage: [usage('a2', '2026-12-11', 0, 3)], audit: [audit('a2', 'x', minutesAgo(1))], now: NOW });
    assert.equal(mood.state, 'BREAK');
  });

  it('puts ALERT above WORKING when today has errors', () => {
    const mood = deriveCharmMood({ agentId: 'a1', approvals: [], usage: [usage('a1', '2026-12-11', 0, 2)], audit: [audit('a1', 'x', minutesAgo(1))], now: NOW });
    assert.equal(mood.state, 'ALERT');
    assert.equal(mood.pose, 'charm_worried');
  });

  it('puts a pending approval above everything and returns the newest one', () => {
    const older = { ...approval('a1'), id: 'apr_old', createdAt: minutesAgo(30) };
    const mood = deriveCharmMood({ agentId: 'a1', approvals: [older, approval('a1'), approval('a1', 'approved')], usage: [usage('a1', '2026-12-11', 0, 5)], audit: [], now: NOW });
    assert.equal(mood.state, 'APPROVAL_REQUEST');
    assert.equal(mood.pose, 'charm_happy');
    assert.equal(mood.pendingApproval?.id, 'apr_a1');
  });

  it('flags a cost spike only when today is at least $1 and over twice the earlier daily average', () => {
    const base = { agentId: 'a1', approvals: [], audit: [], now: NOW };
    const spike = deriveCharmMood({ ...base, usage: [usage('a1', '2026-12-09', 0.5), usage('a1', '2026-12-10', 0.5), usage('a1', '2026-12-11', 1.2)] });
    assert.equal(spike.costSpike, true);
    const small = deriveCharmMood({ ...base, usage: [usage('a1', '2026-12-10', 0.1), usage('a1', '2026-12-11', 0.9)] });
    assert.equal(small.costSpike, false);
    const steady = deriveCharmMood({ ...base, usage: [usage('a1', '2026-12-10', 1), usage('a1', '2026-12-11', 1.5)] });
    assert.equal(steady.costSpike, false);
    const firstDay = deriveCharmMood({ ...base, usage: [usage('a1', '2026-12-11', 5)] });
    assert.equal(firstDay.costSpike, false);
  });

  it('adds up several usage sources for the same day', () => {
    const mood = deriveCharmMood({
      agentId: 'a1', approvals: [], audit: [], now: NOW,
      usage: [usage('a1', '2026-12-10', 0.4), usage('a1', '2026-12-11', 0.6), usage('a1', '2026-12-11', 0.6)],
    });
    assert.equal(mood.costSpike, true);
    assert.equal(mood.todayCostUsd, 1.2);
  });

  it('returns null for todayCostUsd with no usage row today, and 0 when reported as 0', () => {
    const base = { agentId: 'a1', approvals: [], audit: [], now: NOW };
    assert.equal(deriveCharmMood({ ...base, usage: [] }).todayCostUsd, null);
    assert.equal(deriveCharmMood({ ...base, usage: [usage('a1', '2026-12-10', 1), usage('a2', '2026-12-11', 2)] }).todayCostUsd, null);
    assert.equal(deriveCharmMood({ ...base, usage: [usage('a1', '2026-12-11', 0)] }).todayCostUsd, 0);
  });

  it('keeps an incomplete daily cost unknown and excludes it from the spike baseline without dropping errors', () => {
    const base = { agentId: 'a1', approvals: [], audit: [], now: NOW };
    const pending = { ...usage('a1', '2026-12-11', 0, 1), costUsd: null };
    const mood = deriveCharmMood({ ...base, usage: [pending, usage('a1', pending.day, 1)] });
    assert.equal(mood.todayCostUsd, null);
    assert.equal(mood.state, 'ALERT');
    const today = usage('a1', pending.day, 2);
    assert.equal(deriveCharmMood({ ...base, usage: [{ ...pending, day: '2026-12-10' }, today] }).costSpike, false);
    assert.equal(deriveCharmMood({ ...base, usage: [usage('a1', '2026-12-10', 0), today] }).costSpike, true);
  });
});

describe('computeCharmProgress', () => {
  it('ignores fully unknown days while counting reported tokens with delayed cost', () => {
    const row = { ...usage('a1', '2026-12-11'), costUsd: null, tokensIn: null, tokensOut: null };
    const base = { agentId: 'a1', audit: [], now: NOW };
    assert.equal(computeCharmProgress({ ...base, usage: [row] }).streakDays, 0);
    const reported = { ...row, tokensIn: 2, tokensOut: 1 };
    assert.equal(computeCharmProgress({ ...base, usage: [reported] }).streakDays, 1);
  });

  it('uses the same Seoul dates for Past work and streaks across midnight and 09:00', () => {
    const midnight = '2026-12-26T15:00:00.000Z';
    const nine = '2026-12-27T00:00:00.000Z';
    const before = (iso: string) => new Date(Date.parse(iso) - 1).toISOString();
    const streak = (start: string, end: string) => computeCharmProgress({
      agentId: 'a1', now: new Date(end), usage: [],
      audit: [start, end].map(at => audit('a1', 'approval.request', at)),
    }).streakDays;
    assert.equal(streak(before(midnight), midnight), 2);
    assert.equal(streak(before(nine), nine), 1);
    assert.equal(charmActivityTime(midnight, 'ko'), '12월 27일 00:00');
    assert.equal(charmWorkTime({ startedAt: before(midnight), endedAt: midnight }, 'en'), 'Dec 26, 23:59 to Dec 27, 00:00');
    assert.equal(charmWorkTime({ startedAt: before(nine), endedAt: nine }, 'ko'), '12월 27일 08:59 ~ 09:00');
  });

  it('expires a stored streak at Seoul midnight, even when a UTC usage row still looks recent', () => {
    const progress = (at: string) => computeCharmProgress({
      agentId: 'a1', now: new Date(at), audit: [], usage: [usage('a1', '2026-12-25')],
      lifetime: { tasksTotal: 5, streakDays: 3, lastActiveDay: '2026-12-25' },
    });
    assert.equal(progress('2026-12-26T14:59:59.999Z').streakDays, 3);
    assert.equal(progress('2026-12-26T15:00:00.000Z').streakDays, 0);
  });

  it('does not count a single Seoul morning twice when usage spans UTC midnight', () => {
    const result = computeCharmProgress({
      agentId: 'a1', now: new Date('2026-12-27T00:00:00.000Z'), audit: [],
      usage: [usage('a1', '2026-12-26'), usage('a1', '2026-12-27')],
      lifetime: { tasksTotal: 0, streakDays: 1, lastActiveDay: '2026-12-27' },
    });
    assert.equal(result.streakDays, 1);
  });

  it('counts own tasks, the active-day streak and the tasks left to the next look', () => {
    const entries = [
      audit('a1', 'approval.request', '2026-12-11T09:00:00.000Z'),
      audit('a1', 'usage.report', '2026-12-10T09:00:00.000Z'),
      audit('a1', 'usage.report', '2026-12-09T09:00:00.000Z'),
      audit('a2', 'usage.report', '2026-12-11T09:00:00.000Z'),
      audit('a1', 'usage.report', '2026-12-06T09:00:00.000Z'),
    ];
    const progress = computeCharmProgress({ agentId: 'a1', audit: entries, usage: [usage('a1', '2026-12-08')], now: NOW });
    assert.equal(progress.tasks, 4);
    assert.equal(progress.streakDays, 4);
    assert.ok(progress.level >= 1);
    assert.ok(progress.tasksToNextLook >= 1);
    assert.ok(progress.progressPct >= 0 && progress.progressPct <= 100);
  });

  it('keeps a streak that ended yesterday and drops one that ended earlier', () => {
    const yesterday = computeCharmProgress({ agentId: 'a1', audit: [], usage: [usage('a1', '2026-12-10'), usage('a1', '2026-12-09')], now: NOW });
    assert.equal(yesterday.streakDays, 2);
    const stale = computeCharmProgress({ agentId: 'a1', audit: [], usage: [usage('a1', '2026-12-08')], now: NOW });
    assert.equal(stale.streakDays, 0);
  });

  it('keeps lifetime totals after the audit log has been trimmed', () => {
    const lifetime = { tasksTotal: 40, streakDays: 9, lastActiveDay: '2026-12-10' };
    const progress = computeCharmProgress({ agentId: 'a1', audit: [], usage: [], now: NOW, lifetime });
    assert.equal(progress.tasks, 40);
    assert.equal(progress.streakDays, 9, 'a streak that ended yesterday still counts');
    assert.ok(progress.level > computeCharmProgress({ agentId: 'a1', audit: [], usage: [], now: NOW }).level);
  });

  it('uses whichever is larger and drops a lifetime streak that already ended', () => {
    const entries = [audit('a1', 'approval.request', '2026-12-11T09:00:00.000Z'), audit('a1', 'approval.request', '2026-12-11T10:00:00.000Z')];
    const fresh = computeCharmProgress({ agentId: 'a1', audit: entries, usage: [], now: NOW, lifetime: { tasksTotal: 1, streakDays: 0, lastActiveDay: null } });
    assert.equal(fresh.tasks, 2, 'the audit log wins before the counter has caught up');
    const ended = computeCharmProgress({ agentId: 'a1', audit: [], usage: [], now: NOW, lifetime: { tasksTotal: 5, streakDays: 7, lastActiveDay: '2026-12-08' } });
    assert.equal(ended.streakDays, 0);
    assert.equal(ended.tasks, 5);
  });

  it('starts at level 1 with nothing done', () => {
    const progress = computeCharmProgress({ agentId: 'a1', audit: [], usage: [], now: NOW });
    assert.deepEqual([progress.tasks, progress.streakDays, progress.level, progress.progressPct], [0, 0, 1, 0]);
  });
});

describe('buildCharmActivity', () => {
  it('returns the newest own entries first, up to the limit', () => {
    const entries = [
      audit('a1', 'approval.request', minutesAgo(30)),
      audit('a1', 'appearance.propose', minutesAgo(5)),
      audit('u1', 'approval.approved', minutesAgo(2)),
      audit('a1', 'usage.report', minutesAgo(60)),
      audit('a1', 'usage.report', minutesAgo(120)),
    ];
    const activity = buildCharmActivity(entries, 'a1', 3);
    assert.deepEqual(activity.map((a) => a.action), ['appearance.propose', 'approval.request', 'usage.report']);
  });
});

describe('loadCharmData and buildCharmWorkLog', () => {
  it('loads at most 10 work log entries per AI once each and keeps a quiet AI entry', async () => {
    const requested: string[] = [];
    const entry = (id: string, agentId: string, startedAt: string, note: string): CharmWorkLogEntry => ({
      id,
      agentId,
      note,
      startedAt,
      endedAt: startedAt,
      endStatus: 'stopped',
      result: `${note} ok`,
      resultReportedByAi: true,
    });
    const byAgent: Record<string, CharmWorkLogEntry[]> = {
      loud: [
        entry('w_l1', 'loud', '2026-12-11T09:00:00.000Z', 'Loud 1'),
        entry('w_l2', 'loud', '2026-12-11T09:05:00.000Z', 'Loud 2'),
      ],
      quiet: [entry('w_q1', 'quiet', '2026-10-01T09:00:00.000Z', 'Quiet old')],
    };
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
      if (url.endsWith('/agents')) {
        return json({
          agents: [
            { id: 'loud', displayName: 'Loud', toolKind: 'claude', appearance: null, appearanceReason: null },
            { id: 'quiet', displayName: 'Quiet', toolKind: 'cursor', appearance: null, appearanceReason: null },
          ],
        });
      }
      if (url.includes('/approvals')) return json({ approvals: [] });
      if (url.includes('/usage')) return json({ usage: [] });
      if (url.includes('/audit')) return json({ entries: [] });
      if (url.includes('/work-log')) {
        const agentId = new URL(url, 'https://hq.test').searchParams.get('agentId') ?? '';
        return json({ entries: byAgent[agentId] ?? [] });
      }
      return new Response('{}', { status: 404 });
    };

    const loaded = await loadCharmData(fetchImpl);
    if (loaded.kind !== 'ready') assert.fail(`expected ready, got ${loaded.kind}`);

    assert.deepEqual(
      requested.filter((u) => u.includes('/work-log')),
      [
        '/api/hq/v1/workspaces/ws1/work-log?agentId=loud&limit=10',
        '/api/hq/v1/workspaces/ws1/work-log?agentId=quiet&limit=10',
      ]
    );
    assert.deepEqual(buildCharmWorkLog(loaded.workLog, 'loud', 10).map((r) => r.id), ['w_l2', 'w_l1']);
    assert.deepEqual(buildCharmWorkLog(loaded.workLog, 'quiet', 10).map((r) => r.id), ['w_q1']);
  });

  it('filters to the shown AI, sorts newest first, and caps at 10', () => {
    const rows: CharmWorkLogEntry[] = Array.from({ length: 12 }, (_, i) => ({
      id: `w_${String(i).padStart(2, '0')}`,
      agentId: 'a1',
      note: `Work ${i}`,
      startedAt: new Date(NOW.getTime() - (12 - i) * 60_000).toISOString(),
      endedAt: null,
      endStatus: null,
      result: null,
    }));
    rows.push({
      id: 'w_other',
      agentId: 'a2',
      note: 'Other',
      startedAt: NOW.toISOString(),
      endedAt: null,
      endStatus: null,
      result: null,
    });
    const shown = buildCharmWorkLog(rows, 'a1', 20);
    assert.equal(shown.length, 10);
    assert.equal(shown[0].id, 'w_11');
    assert.equal(shown[9].id, 'w_02');
    assert.equal(shown.some((r) => r.agentId === 'a2'), false);
  });
});

describe('past work beyond the first page', () => {
  const entry = (n: number): CharmWorkLogEntry => ({
    id: `w_${n}`,
    agentId: 'a1',
    note: `Work ${n}`,
    startedAt: new Date(NOW.getTime() + n * 60_000).toISOString(),
    endedAt: null,
    endStatus: null,
    result: null,
  });
  const rows = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => entry(from - i));
  const numbers = (past: { entries: CharmWorkLogEntry[] }) => past.entries.map((e) => Number(e.id.slice(2)));
  const down = (from: number, to: number) => rows(from, to).map((e) => Number(e.id.slice(2)));

  it('reads the next page of one AI only, and a refusal is not an empty page', async () => {
    const asked: string[] = [];
    const page = await loadOlderCharmWork('ws 1', 'a1', '2026-12-26T01:00:00.000Z', async (input) => {
      asked.push(String(input));
      return Response.json({ entries: rows(2, 1) });
    });
    assert.deepEqual(asked, ['/api/hq/v1/workspaces/ws%201/work-log?agentId=a1&limit=10&before=2026-12-26T01%3A00%3A00.000Z']);
    assert.equal(page.length, 2);
    await assert.rejects(loadOlderCharmWork('ws1', 'a1', 'x', async () => Response.json({}, { status: 500 })));
  });

  it('keeps loaded pages over a refresh, shows nothing twice and stops at the end', () => {
    let past = refreshCharmPastWork(undefined, rows(25, 16));
    assert.equal(past.hasOlder, true);
    past = appendCharmPastWork(past, entry(16).startedAt, rows(15, 6));
    assert.equal(past.hasOlder, true);
    past = appendCharmPastWork(past, entry(6).startedAt, rows(5, 1));
    assert.deepEqual([numbers(past), past.hasOlder], [down(25, 1), false]);

    const ended = { ...entry(26), result: 'Done' };
    past = refreshCharmPastWork(past, [ended, ...rows(25, 17)]);
    assert.deepEqual([numbers(past), past.hasOlder], [down(26, 1), false]);
    assert.equal(past.entries[0].result, 'Done');
  });

  it('starts over rather than hide a gap, also for a page that arrives late', () => {
    const first = refreshCharmPastWork(undefined, rows(20, 11));
    const jumped = refreshCharmPastWork(first, rows(50, 41));
    assert.deepEqual([numbers(jumped), jumped.hasOlder], [down(50, 41), true]);
    assert.equal(appendCharmPastWork(jumped, entry(11).startedAt, rows(10, 1)), jumped);
    assert.deepEqual(refreshCharmPastWork(first, []), { entries: [], hasOlder: false });
    // Nine left on the server: the others were deleted after 90 days.
    assert.deepEqual(numbers(refreshCharmPastWork(first, rows(20, 12))), down(20, 12));
  });
});

describe('charmWorkTime and charmWorkLines', () => {
  const workEntry = (over: Partial<CharmWorkLogEntry> = {}): CharmWorkLogEntry => ({
    id: 'w_1',
    agentId: 'a1',
    note: 'Ship report',
    startedAt: '2026-12-26T00:10:00.000Z',
    endedAt: '2026-12-26T00:42:00.000Z',
    endStatus: 'stopped',
    result: 'Sent 3 files',
    ...over,
  });

  it('formats same-day ended ranges with date and end clock in Asia/Seoul for both languages', () => {
    const entry = workEntry();
    assert.equal(charmWorkTime(entry, 'ko', 'Asia/Seoul'), '12월 26일 09:10 ~ 09:42');
    assert.equal(charmWorkTime(entry, 'en', 'Asia/Seoul'), 'Dec 26, 09:10 to 09:42');
  });

  it('formats open runs without an end time in Asia/Seoul for both languages', () => {
    const entry = workEntry({ endedAt: null, endStatus: null, result: null });
    assert.equal(charmWorkTime(entry, 'ko', 'Asia/Seoul'), '12월 26일 09:10 ~ 끝 보고 전');
    assert.equal(charmWorkTime(entry, 'en', 'Asia/Seoul'), 'Dec 26, 09:10, no end reported yet');
  });

  it('includes the end date when a run ends on another day in Asia/Seoul', () => {
    const entry = workEntry({
      startedAt: '2026-12-26T14:50:00.000Z',
      endedAt: '2026-12-26T15:15:00.000Z',
    });
    assert.equal(charmWorkTime(entry, 'ko', 'Asia/Seoul'), '12월 26일 23:50 ~ 12월 27일 00:15');
    assert.equal(charmWorkTime(entry, 'en', 'Asia/Seoul'), 'Dec 26, 23:50 to Dec 27, 00:15');
  });

  it('builds note, status and result lines for ended, open, blocked, next, stopped and missing results', () => {
    const ended = workEntry();
    assert.deepEqual(charmWorkLines(ended, 'ko'), { note: 'Ship report', status: null, result: 'AI 보고: Sent 3 files' });
    assert.deepEqual(charmWorkLines(ended, 'en'), { note: 'Ship report', status: null, result: 'AI report: Sent 3 files' });

    const open = workEntry({ note: null, endedAt: null, endStatus: null, result: null });
    assert.deepEqual(charmWorkLines(open, 'ko'), { note: '내용 없음', status: null, result: null });
    assert.deepEqual(charmWorkLines(open, 'en'), { note: 'Untitled work', status: null, result: null });

    const blocked = workEntry({ note: 'Deploy build', endStatus: 'blocked', result: null });
    assert.deepEqual(charmWorkLines(blocked, 'ko'), { note: 'Deploy build', status: '막힘', result: '결과를 적지 않았습니다.' });
    assert.deepEqual(charmWorkLines(blocked, 'en'), { note: 'Deploy build', status: 'Blocked', result: 'No result was given.' });

    const next = workEntry({ note: 'Triage bugs', endStatus: 'next', result: '   ' });
    assert.deepEqual(charmWorkLines(next, 'ko'), { note: 'Triage bugs', status: '다음 일로 넘어감', result: '결과를 적지 않았습니다.' });
    assert.deepEqual(charmWorkLines(next, 'en'), { note: 'Triage bugs', status: 'Moved on to the next task', result: 'No result was given.' });

    const stoppedNoResult = workEntry({ endStatus: 'stopped', result: null });
    assert.deepEqual(charmWorkLines(stoppedNoResult, 'ko'), { note: 'Ship report', status: null, result: '결과를 적지 않았습니다.' });
    assert.deepEqual(charmWorkLines(stoppedNoResult, 'en'), { note: 'Ship report', status: null, result: 'No result was given.' });
  });

  it('provides the 90-day self-report notice in both languages', () => {
    assert.equal(CHARM_COPY.ko.pastWorkNotice, 'AI가 직접 적은 기록이고, 시각은 보고가 도착한 한국 시간입니다. 90일 뒤에 지워집니다.');
    assert.equal(CHARM_COPY.en.pastWorkNotice, 'Written by the AI itself; the times are when its reports arrived, in Korean time (KST). Deleted after 90 days.');
  });
});

describe('gestures', () => {
  it('wraps the swipe index both ways', () => {
    assert.equal(wrapCharmIndex(0, -1, 4), 3);
    assert.equal(wrapCharmIndex(3, 1, 4), 0);
    assert.equal(wrapCharmIndex(1, 1, 4), 2);
    assert.equal(wrapCharmIndex(0, 1, 0), 0);
  });

  it('maps tilt to a clamped gaze and treats a hard jolt as a shake', () => {
    assert.deepEqual(gazeFromTilt(45, 0), { x: 0, y: 0 });
    assert.deepEqual(gazeFromTilt(200, -90), { x: -1, y: 1 });
    assert.deepEqual(gazeFromTilt(null, null), { x: 0, y: 0 });
    assert.equal(isShakeMotion({ x: 12, y: 14, z: 9.8 }), true);
    assert.equal(isShakeMotion({ x: 0, y: 0, z: 9.8 }), false);
    assert.equal(isShakeMotion(null), false);
    assert.ok(CHARM_LONG_PRESS_MS >= 400);
  });
});

describe('charm copy', () => {
  it('has every key in both languages, with the same placeholders', () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).toSorted().join(',');
    assert.deepEqual(Object.keys(CHARM_COPY.ko).toSorted(), Object.keys(CHARM_COPY.en).toSorted());
    for (const key of Object.keys(CHARM_COPY.en) as Array<keyof typeof CHARM_COPY.en>) {
      assert.ok(CHARM_COPY.ko[key].trim().length > 0, key);
      assert.equal(placeholders(CHARM_COPY.ko[key]), placeholders(CHARM_COPY.en[key]), key);
    }
  });

  it('fills placeholders and labels states and activity in both languages', () => {
    assert.equal(fillCharmCopy(CHARM_COPY.en.subtitle, { tasks: 12, streak: 4 }), '12 requests and suggestions sent · 4-day streak');
    assert.equal(fillCharmCopy(CHARM_COPY.ko.subtitle, { tasks: 12, streak: 4 }), 'AI가 보낸 요청과 제안 12건 · 4일 연속');
    assert.equal(fillCharmCopy(CHARM_COPY.en.tasksLeft, { n: 3 }), 'About 3 more requests or suggestions');
    assert.equal(fillCharmCopy(CHARM_COPY.ko.tasksLeft, { n: 3 }), '요청이나 제안 약 3건 더');
    assert.equal(fillCharmCopy('{missing} stays', {}), '{missing} stays');
    assert.equal(charmStateLabel('ko', 'WORKING'), '일하는 중');
    assert.equal(charmWatchStateLabel('en', 'APPROVAL_REQUEST'), 'WAIT');
    assert.equal(charmWatchStateLabel('ko', 'APPROVAL_REQUEST'), '대기');
    assert.equal(charmWatchStateLabel('en', 'ALERT'), 'CHECK');
    assert.equal(charmWatchStateLabel('ko', 'WORKING'), '작업');
    assert.equal(charmActivityLabel('en', 'approval.request'), 'Asked for approval');
    assert.equal(charmActivityLabel('ko', 'agent.token.issue'), CHARM_COPY.ko.actOther);
  });
});

describe('pointer gestures', () => {
  it('reads horizontal swipes, long presses and ignores the rest', () => {
    assert.equal(classifyPointerGesture(-80, 10, 200), 'next');
    assert.equal(classifyPointerGesture(90, -20, 200), 'previous');
    assert.equal(classifyPointerGesture(70, 60, 200), null);
    assert.equal(classifyPointerGesture(3, 2, 650), 'long-press');
    assert.equal(classifyPointerGesture(3, 2, 120), null);
    assert.equal(classifyPointerGesture(30, 0, 900), null);
  });

  it('treats two fingers closing to 70% or less as a pinch out', () => {
    assert.equal(isPinchOut(200, 130), true);
    assert.equal(isPinchOut(200, 150), false);
    assert.equal(isPinchOut(0, 10), false);
  });
});

describe('charmBubble', () => {
  const mood = (over: Partial<ReturnType<typeof deriveCharmMood>>) => ({ state: 'BREAK' as const, pose: 'idle' as const, costSpike: false, todayCostUsd: 0, pendingApproval: null, statusNote: null, ...over });
  it('puts reactions first, then the approval title, then alert, cost and mood', () => {
    const asking = mood({ state: 'APPROVAL_REQUEST', pendingApproval: approval('a1') });
    assert.equal(charmBubble('en', asking, 'pet'), CHARM_COPY.en.bubblePet);
    assert.equal(charmBubble('en', asking, 'shake'), CHARM_COPY.en.bubbleShake);
    assert.equal(charmBubble('en', asking, null), 'Send the weekly report');
    assert.equal(charmBubble('ko', mood({ state: 'ALERT', costSpike: true }), null), CHARM_COPY.ko.bubbleAlert);
    assert.equal(charmBubble('en', mood({ state: 'WORKING', costSpike: true }), null), CHARM_COPY.en.bubbleSpike);
    assert.equal(charmBubble('en', mood({ state: 'WORKING' }), null), CHARM_COPY.en.bubbleWorking);
    assert.equal(charmBubble('en', mood({}), null), CHARM_COPY.en.bubbleBreak);
  });
});

describe('outfitTone', () => {
  it('is stable per outfit and falls back for no look', () => {
    assert.equal(outfitTone({ outfit: 'knit_sand' }), outfitTone({ outfit: 'knit_sand' }));
    assert.match(outfitTone(null), /^#[0-9A-F]{6}$/);
  });
});

describe('countPendingApprovals', () => {
  it('counts only pending approvals for the selected agent', () => {
    const rows: CharmApproval[] = [
      { ...approval('a1', 'pending'), id: 'p1' },
      { ...approval('a1', 'pending'), id: 'p2' },
      { ...approval('a1', 'approved'), id: 'p3' },
      { ...approval('a2', 'pending'), id: 'p4' },
    ];
    assert.equal(countPendingApprovals(rows, 'a1'), 2);
    assert.equal(countPendingApprovals(rows, 'a2'), 1);
    assert.equal(countPendingApprovals(rows, 'a3'), 0);
  });
});

describe('buildCharmPackSummary', () => {
  it('returns validated size and dimensions for a valid owner and fails closed for blank ownerId', () => {
    const valid = buildCharmPackSummary({
      appearance: { body: 'skin-2', outfit: 'blazer', hair: 'bob', accessory: 'glasses' },
      pose: 'laptop',
      ownerId: 'ws_demo:claire',
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.version, 1);
    assert.equal(valid.dimensionsLabel, '32×48');
    assert.ok(valid.byteLength > 0 && valid.byteLength <= 65_536);
    assert.match(valid.kbLabel, /^\d+\.\d$/);
    assert.match(valid.contentKey ?? '', /^px1-[0-9a-f]{16}$/);

    const invalid = buildCharmPackSummary({
      appearance: null,
      pose: 'idle',
      ownerId: '   ',
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.byteLength, 0);
    assert.equal(invalid.contentKey, null);
  });
});

describe('charmDecisionError', () => {
  it('blames the role only on 403 and names an already-made decision on 409', () => {
    assert.equal(charmDecisionError(new Error('HQ_DECISION_403')), 'role');
    assert.equal(charmDecisionError(new Error('HQ_DECISION_409')), 'already-decided');
    assert.equal(charmDecisionError(new Error('HQ_DECISION_500')), 'other');
    assert.equal(charmDecisionError(new TypeError('Failed to fetch')), 'other');
    assert.equal(charmDecisionError('nope'), 'other');
  });
});

describe('charm resilience, honest progress copy, activity time and 403 handling', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('isolates per-agent work-log failures and flags HTTP 403 on audit logs', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
      if (url.endsWith('/agents')) {
        return json({
          agents: [
            { id: 'ok_agent', displayName: 'OK', toolKind: 'claude', appearance: null, appearanceReason: null },
            { id: 'bad_agent', displayName: 'Bad', toolKind: 'cursor', appearance: null, appearanceReason: null },
          ],
        });
      }
      if (url.includes('/approvals')) return json({ approvals: [] });
      if (url.includes('/usage')) return json({ usage: [] });
      if (url.includes('/audit')) return json({ ok: false, error: 'HQ_ROLE_REQUIRED' }, 403);
      if (url.includes('agentId=bad_agent')) return json({ ok: false, error: 'HQ_INTERNAL' }, 500);
      if (url.includes('agentId=ok_agent')) {
        return json({
          entries: [{ id: 'w_ok', agentId: 'ok_agent', note: 'Kept', startedAt: '2026-12-26T01:00:00.000Z', endedAt: null, endStatus: null, result: null }],
        });
      }
      return json({}, 404);
    };

    const loaded = await loadCharmData(fetchImpl);
    if (loaded.kind !== 'ready') assert.fail(`expected ready, got ${loaded.kind}`);
    assert.equal(loaded.auditForbidden, true);
    assert.deepEqual(loaded.audit, []);
    assert.deepEqual(loaded.workLogFailedAgentIds, ['bad_agent']);
    assert.deepEqual(loaded.workLog.map((row) => row.id), ['w_ok']);
  });

  it('treats a refused or missing work log (403, 404) as not read, never as no work', async () => {
    for (const status of [403, 404]) {
      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        if (url.endsWith('/me')) return json({ workspaces: [{ id: 'ws1' }] });
        if (url.endsWith('/agents')) {
          return json({ agents: [{ id: 'a1', displayName: 'A', toolKind: 'claude', appearance: null, appearanceReason: null }] });
        }
        if (url.includes('/approvals')) return json({ approvals: [] });
        if (url.includes('/usage')) return json({ usage: [] });
        if (url.includes('/audit')) return json({ entries: [] });
        return json({ ok: false }, status);
      };
      const loaded = await loadCharmData(fetchImpl);
      if (loaded.kind !== 'ready') assert.fail(`expected ready, got ${loaded.kind}`);
      assert.deepEqual(loaded.workLogFailedAgentIds, ['a1'], String(status));
      assert.deepEqual(loaded.workLog, []);
    }
  });

  it('formats activity timestamps with date and 00:xx at midnight in both languages', () => {
    assert.equal(charmActivityTime('2026-12-26T15:05:00.000Z', 'ko', 'Asia/Seoul'), '12월 27일 00:05');
    assert.equal(charmActivityTime('2026-12-26T15:05:00.000Z', 'en', 'Asia/Seoul'), 'Dec 27, 00:05');
    assert.equal(charmActivityTime('not-a-date', 'en', 'Asia/Seoul'), 'not-a-date');
  });

  it('describes level progress honestly and wires approval decision guards, reload preservation and progressbar aria-label', () => {
    assert.doesNotMatch(CHARM_COPY.en.nextLook, /unlock/i);
    assert.doesNotMatch(CHARM_COPY.ko.nextLook, /옷|해금/);
    assert.match(CHARM_COPY.ko.activityForbidden, /소유자/);
    assert.match(CHARM_COPY.en.activityForbidden, /owners/i);

    const page = readFileSync('src/hq/charm/CharmPage.tsx', 'utf8');
    const views = readFileSync('src/hq/charm/charmViews.tsx', 'utf8');
    assert.match(page, /decidingRef\.current/);
    assert.match(page, /await onChanged\(\);\s*if \(mountedRef\.current\) setDecision\(\{ busy: false, error: null \}\)/);
    assert.match(page, /if \(kind === 'already-decided'\)/);
    assert.match(page, /prev\?\.state\.kind === 'ready' \? prev/);
    assert.match(page, /data-testid="hq-charm-retry"/);
    assert.match(views, /data-testid="hq-charm-approval-refresh"/);
    assert.match(views, /role="progressbar"\s*aria-label=/);
    assert.match(views, /data-testid="hq-charm-activity-forbidden"/);
  });
});

it('describes both device mockups as web previews', () => {
  for (const lang of ['ko', 'en'] as const) {
    const copy = CHARM_COPY[lang];
    assert.match(copy.watchStageHint, lang === 'ko' ? /웹.*미리보기/ : /web preview/i);
    for (const label of [copy.watchPreviewLabel, copy.widgetPreviewLabel]) {
      assert.match(label, lang === 'ko' ? /미리보기/ : /preview/i);
    }
  }
});
