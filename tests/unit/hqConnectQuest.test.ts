// [UPM-HQ-02] Quest-style /connect: pick a tool, paste once, the AI says hi
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONNECT_REPORT_FRESH_MS,
  agentHasCheckedIn,
  buildConnectQuest,
  fillQuestCopy,
  resolveAgentStatus,
  resolveFreshStatusNote,
  shouldShowNewHireLabel,
} from '../../src/hq/connect/connectQuest.ts';
import { scheduleReportExpiry, startConnectPolling } from '../../src/hq/connect/connectPolling.ts';
import { HQ_COPY } from '../../src/hq/hqCopy.ts';

describe('buildConnectQuest', () => {
  it('starts on step 2 with a tool already picked', () => {
    assert.deepEqual(buildConnectQuest({ tool: 'claude-code', pasted: false, agent: {} }), { steps: ['done', 'current', 'todo'], doneCount: 1 });
  });

  it('moves to "say hi" after the snippet is copied', () => {
    assert.deepEqual(buildConnectQuest({ tool: 'cursor', pasted: true, agent: {} }).steps, ['done', 'done', 'current']);
  });

  it('finishes when the AI checks in, even if this browser never copied', () => {
    const quest = buildConnectQuest({ tool: 'claude-code', pasted: false, agent: { reportedStatus: { status: 'working' } } });
    assert.deepEqual(quest, { steps: ['done', 'done', 'done'], doneCount: 3 });
  });

  it('asks for a tool first when none is picked', () => {
    assert.deepEqual(buildConnectQuest({ tool: null, pasted: false, agent: null }).steps, ['current', 'todo', 'todo']);
  });
});

describe('agentHasCheckedIn', () => {
  it('waits for the current key even when a prior report, look and active day exist', () => {
    const old = {
      reportedStatus: { status: 'working', note: 'Previous', updatedAt: new Date().toISOString() },
      appearanceProposal: { appearance: {} },
      progress: { lastActiveDay: '2026-12-17' },
    };
    const rotated = { ...old, checkedInWithCurrentKey: false };
    assert.equal(agentHasCheckedIn(old), true, 'older summaries still count');
    assert.equal(agentHasCheckedIn(rotated), false);
    assert.equal(resolveAgentStatus(rotated), 'waiting');
    assert.equal(resolveFreshStatusNote(rotated), null);
    const input = { tool: 'cursor' as const, pasted: true, agent: rotated };
    assert.deepEqual(buildConnectQuest(input).steps, ['done', 'done', 'current']);
    assert.equal(buildConnectQuest({ ...input, agent: { checkedInWithCurrentKey: true } }).doneCount, 3);
  });

  it('counts a status, a proposed look or any active day', () => {
    assert.equal(agentHasCheckedIn(null), false);
    assert.equal(agentHasCheckedIn({ reportedStatus: null, progress: { lastActiveDay: null } }), false);
    assert.equal(agentHasCheckedIn({ progress: { lastActiveDay: '2026-12-17' } }), true);
    assert.equal(agentHasCheckedIn({ appearanceProposal: { appearance: {} } }), true);
  });
});

describe('resolveAgentStatus and new-hire label', () => {
  const NOW = Date.parse('2026-12-26T12:00:00.000Z');
  const ago = (ms: number) => new Date(NOW - ms).toISOString();

  it('returns waiting before check-in, reported state when fresh, and offline when stale or absent', () => {
    assert.equal(resolveAgentStatus(null, NOW), 'waiting');
    assert.equal(resolveAgentStatus({ reportedStatus: null, progress: { lastActiveDay: null } }, NOW), 'waiting');
    assert.equal(resolveAgentStatus({ reportedStatus: { status: 'working', note: null, updatedAt: ago(5 * 60_000) } }, NOW), 'working');
    assert.equal(resolveAgentStatus({ reportedStatus: { status: 'break', note: null, updatedAt: ago(5 * 60_000) } }, NOW), 'break');
    assert.equal(resolveAgentStatus({ reportedStatus: { status: 'blocked', note: 'CI failing', updatedAt: ago(5 * 60_000) } }, NOW), 'blocked');
    assert.equal(resolveAgentStatus({ reportedStatus: { status: 'working', note: null, updatedAt: ago(CONNECT_REPORT_FRESH_MS) } }, NOW), 'working');
    assert.equal(resolveAgentStatus({ reportedStatus: { status: 'working', note: null, updatedAt: ago(CONNECT_REPORT_FRESH_MS + 1) } }, NOW), 'offline');
    assert.equal(resolveAgentStatus({ reportedStatus: { status: 'break', note: null, updatedAt: ago(-60_000) } }, NOW), 'offline');
    assert.equal(resolveAgentStatus({ reportedStatus: { status: 'blocked', note: null, updatedAt: 'not-a-date' } }, NOW), 'offline');
    assert.equal(resolveAgentStatus({ progress: { lastActiveDay: '2026-12-20' } }, NOW), 'offline');
    assert.equal(resolveAgentStatus({ appearanceProposal: { appearance: {} } }, NOW), 'offline');
  });

  it('exposes the status note only while the report is fresh and non-blank', () => {
    assert.equal(resolveFreshStatusNote({ reportedStatus: { status: 'blocked', note: '  CI failing  ', updatedAt: ago(60_000) } }, NOW), 'CI failing');
    assert.equal(resolveFreshStatusNote({ reportedStatus: { status: 'blocked', note: '   ', updatedAt: ago(60_000) } }, NOW), null);
    assert.equal(resolveFreshStatusNote({ reportedStatus: { status: 'blocked', note: 'Old note', updatedAt: ago(CONNECT_REPORT_FRESH_MS + 1) } }, NOW), null);
  });

  it('shows the new-hire label only before check-in and before a character is assigned', () => {
    assert.equal(shouldShowNewHireLabel({ reportedStatus: null, character: null }), true);
    assert.equal(shouldShowNewHireLabel({ reportedStatus: null, character: 'pulse' }), false);
    assert.equal(shouldShowNewHireLabel({ progress: { lastActiveDay: '2026-12-20' }, character: null }), false);
    assert.equal(shouldShowNewHireLabel({ reportedStatus: { status: 'break', note: null, updatedAt: ago(60_000) } }), false);
  });
});

describe('quest copy', () => {
  it('fills slots and keeps unknown ones', () => {
    assert.equal(fillQuestCopy(HQ_COPY.ko.questTitle, { name: 'Scout' }), '퀘스트: Scout 연결하기');
    assert.equal(fillQuestCopy('{a} {b}', { a: 'x' }), 'x {b}');
  });

  it('has every quest key in both languages', () => {
    for (const key of ['beta', 'onTheWay', 'questTitle', 'stepPick', 'stepPaste', 'stepHello', 'helloHint', 'helloDone', 'toolSoon'] as const) {
      assert.ok(HQ_COPY.en[key] && HQ_COPY.ko[key], key);
    }
  });

  it('wraps agent card text and status pill cleanly on narrow screens without stretching the avatar', () => {
    const css = readFileSync('src/hq/connect/connect.css', 'utf8');
    assert.match(css, /\.hq-connect-agent\s*\{[^}]*flex-wrap:\s*wrap/);
    assert.match(css, /\.hq-connect-agent > div:not\(\.hq-connect-avatar\)\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere/);
    const mobile = css.slice(css.indexOf('@media (max-width:480px)'));
    assert.match(mobile, /\.hq-connect-pill\s*\{[^}]*margin-left:\s*0;[^}]*white-space:\s*normal/);
  });
});

describe('Connect refresh timers', () => {
  it('polls while visible, slows after hello and immediately refreshes on return', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const page = Object.assign(new EventTarget(), { hidden: false });
    let reads = 0;
    const reload = () => { reads += 1; };
    const stopWaiting = startConnectPolling(page, true, reload);
    t.mock.timers.tick(10_000);
    assert.equal(reads, 1);
    stopWaiting();
    const stop = startConnectPolling(page, false, reload);
    t.mock.timers.tick(29_999);
    assert.equal(reads, 1);
    t.mock.timers.tick(1);
    assert.equal(reads, 2);
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    t.mock.timers.tick(60_000);
    assert.equal(reads, 2);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    assert.equal(reads, 3);
    t.mock.timers.tick(30_000);
    assert.equal(reads, 4);
    stop();
    page.dispatchEvent(new Event('visibilitychange'));
    t.mock.timers.tick(30_000);
    assert.equal(reads, 4);
  });

  it('expires the badge and note without a successful poll and cancels superseded timers', (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
    const updatedAt = new Date(Date.now() - CONNECT_REPORT_FRESH_MS + 100).toISOString();
    const agent = { reportedStatus: { status: 'working', note: 'Build', updatedAt } };
    const states: unknown[] = [];
    const render = () => states.push([resolveAgentStatus(agent), resolveFreshStatusNote(agent)]);
    render();
    const cancel = scheduleReportExpiry(updatedAt, render);
    cancel?.();
    scheduleReportExpiry(updatedAt, render);
    t.mock.timers.tick(100);
    assert.deepEqual(states, [['working', 'Build']]);
    t.mock.timers.tick(1);
    assert.deepEqual(states, [['working', 'Build'], ['offline', null]]);
  });
});

it('does not show a status that came with an earlier key', () => {
  const now = Date.now();
  const agent = { checkedInWithCurrentKey: true, reportedStatus: { status: 'working', note: 'old', updatedAt: new Date(now).toISOString() } };
  assert.equal(resolveAgentStatus(agent, now), 'working');
  assert.equal(resolveAgentStatus({ ...agent, statusFromCurrentKey: false }, now), 'offline');
  assert.equal(resolveFreshStatusNote({ ...agent, statusFromCurrentKey: false }, now), null);
});
