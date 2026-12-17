// [UPM-HQ-02] Quest-style /connect: pick a tool, paste once, the AI says hi
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { agentHasCheckedIn, buildConnectQuest, fillQuestCopy } from '../../src/hq/connect/connectQuest.ts';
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
  it('counts a status, a proposed look or any active day', () => {
    assert.equal(agentHasCheckedIn(null), false);
    assert.equal(agentHasCheckedIn({ reportedStatus: null, progress: { lastActiveDay: null } }), false);
    assert.equal(agentHasCheckedIn({ progress: { lastActiveDay: '2026-12-17' } }), true);
    assert.equal(agentHasCheckedIn({ appearanceProposal: { appearance: {} } }), true);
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
});
