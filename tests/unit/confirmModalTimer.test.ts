import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearConfirmCloseTimer,
  scheduleConfirmCloseTimer,
  shouldCloseConfirmItem,
  type TimerApi,
} from '../../src/dev-hq/exec-slice/confirmModalTimer.ts';

function makeFakeTimers() {
  let seq = 1;
  const active = new Map<number, () => void>();
  const api: TimerApi = {
    setTimeout: (fn) => {
      const id = seq++;
      active.set(id, fn);
      return id;
    },
    clearTimeout: (id) => {
      active.delete(id);
    },
  };
  return { api, active };
}

describe('confirmModalTimer', () => {
  it('clears a pending close timer on cancel and before scheduling a new one', () => {
    const { api, active } = makeFakeTimers();
    const ref: { current: number | null } = { current: null };
    const closed: string[] = [];

    scheduleConfirmCloseTimer(ref, api, 1200, () => closed.push('first'));
    assert.equal(active.size, 1);
    clearConfirmCloseTimer(ref, api);
    assert.equal(active.size, 0);
    assert.equal(ref.current, null);

    scheduleConfirmCloseTimer(ref, api, 1200, () => closed.push('second'));
    const supersededId = ref.current!;
    scheduleConfirmCloseTimer(ref, api, 1200, () => closed.push('third'));
    assert.equal(active.has(supersededId), false);
    assert.equal(active.size, 1);

    const remaining = [...active.values()][0];
    remaining();
    assert.deepEqual(closed, ['third']);
    assert.equal(ref.current, null);
  });

  it('closes the confirm modal only when the open item id still matches the executed id', () => {
    assert.equal(shouldCloseConfirmItem('apr-1', 'apr-1'), true);
    assert.equal(shouldCloseConfirmItem('apr-2', 'apr-1'), false);
    assert.equal(shouldCloseConfirmItem(null, 'apr-1'), false);
  });
});
