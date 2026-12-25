import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { createAfterStatusCapsule } from '../../src/utils/afterStatusCapsule.ts';
import { emitStatusCapsule } from '../../src/utils/nativeBridge.ts';

test('a notice waits until the message of the action has gone, then shows once', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let shown = 0;
    const notice = createAfterStatusCapsule(() => {
      shown += 1;
    });
    notice.schedule();
    mock.timers.tick(1000);
    emitStatusCapsule('3벌을 세탁 완료 처리했습니다.');
    mock.timers.tick(2400);
    assert.equal(shown, 0);
    mock.timers.tick(200);
    assert.equal(shown, 1);
    emitStatusCapsule('다른 알림');
    mock.timers.tick(10000);
    assert.equal(shown, 1);
    notice.cancel();
  } finally {
    mock.timers.reset();
  }
});

test('a cancelled notice is not shown', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let shown = 0;
    const notice = createAfterStatusCapsule(() => {
      shown += 1;
    });
    notice.schedule();
    notice.cancel();
    mock.timers.tick(10000);
    assert.equal(shown, 0);
  } finally {
    mock.timers.reset();
  }
});
