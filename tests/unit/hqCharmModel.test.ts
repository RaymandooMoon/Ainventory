// [UPM-HQ-04] Charm view data layer: mood, progress, activity, gestures and KR/EN copy
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CHARM_LONG_PRESS_MS,
  buildCharmActivity,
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
import { charmDecisionError } from '../../src/hq/charm/charmApi.ts';
import { CHARM_COPY, charmActivityLabel, charmBubble, charmStateLabel, charmWatchStateLabel, fillCharmCopy } from '../../src/hq/charm/charmCopy.ts';
import { buildCharmPackSummary } from '../../src/hq/charm/charmPack.ts';
import type { CharmApproval, CharmAuditEntry, CharmUsageRow } from '../../src/hq/charm/charmModel.ts';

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
});

describe('computeCharmProgress', () => {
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
    assert.equal(fillCharmCopy(CHARM_COPY.en.subtitle, { tasks: 12, streak: 4 }), '12 done · 4-day streak');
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
