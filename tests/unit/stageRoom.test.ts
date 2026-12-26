import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveStageRoom } from '../../src/hooks/useStageRoom.ts';

describe('Stage room on phones', () => {
  const tabs = { tabBarTop: 777, tabBarHeight: 62 };

  it('gives a notice above the stage its height back', () => {
    const without = resolveStageRoom({ ...tabs, stageTop: 66 });
    const withNotice = resolveStageRoom({ ...tabs, stageTop: 66 + 172 });
    assert.equal(without, 657);
    assert.equal(withNotice, 485);
  });

  it('ends the stage above the feedback button and the tab bar', () => {
    const stageTop = 238;
    const room = resolveStageRoom({ ...tabs, stageTop });
    assert.ok(room !== null && stageTop + room < tabs.tabBarTop - 50);
  });

  it('never goes below zero and leaves the fallback when the tab bar is not there', () => {
    assert.equal(resolveStageRoom({ tabBarTop: 200, tabBarHeight: 62, stageTop: 400 }), 0);
    assert.equal(resolveStageRoom({ tabBarTop: 0, tabBarHeight: 0, stageTop: 66 }), null);
    assert.equal(resolveStageRoom({ ...tabs, stageTop: Number.NaN }), null);
  });
});
