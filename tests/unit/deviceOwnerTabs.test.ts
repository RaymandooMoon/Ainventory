import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEVICE_OWNER_STORAGE_KEY,
  matchesExpectedDeviceOwner,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';

test('다른 탭에서 다른 회원이 로그인하면 이 탭의 늦은 저장을 막는다', () => {
  const holder = globalThis as Record<string, unknown>;
  const previous = holder.localStorage;
  const store = new Map<string, string>();
  holder.localStorage = { getItem: (key: string) => store.get(key) ?? null };
  try {
    setCurrentDeviceMemberId(101);
    assert.equal(matchesExpectedDeviceOwner('101'), true);
    store.set(DEVICE_OWNER_STORAGE_KEY, '101');
    assert.equal(matchesExpectedDeviceOwner('101'), true);
    store.set(DEVICE_OWNER_STORAGE_KEY, '202');
    assert.equal(matchesExpectedDeviceOwner('101'), false);
    // 비로그인 샘플 상태는 기기 소유자와 상관없이 그대로 동작한다.
    setCurrentDeviceMemberId(null);
    assert.equal(matchesExpectedDeviceOwner('guest'), true);
  } finally {
    if (previous === undefined) delete holder.localStorage;
    else holder.localStorage = previous;
  }
});
