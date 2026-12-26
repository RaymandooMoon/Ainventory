import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const viewer = readFileSync(new URL('../../src/components/Studio2DFittingViewer.jsx', import.meta.url), 'utf8');
const noop = () => {};

// Exercise the viewer's async callbacks without mounting the WebGL stage.
function viewerAction(name: string, context: Record<string, unknown>) {
  const start = viewer.indexOf('async (', viewer.indexOf('const ' + name + ' = useCallback('));
  const end = viewer.indexOf('\n    },\n    [', start);
  assert.ok(start > 0 && end > start);
  return runInNewContext('(' + viewer.slice(start, end + 6) + ')', context);
}

test('consecutive weather changes isolate front anchors for the same outfit', () => {
  const expression = viewer.match(/const scenarioVtonKey = (.*);/)?.[1];
  assert.ok(expression);
  const snapshots = new Map<string, string>();
  for (const [vtonEffectiveWeather, expected] of [
    ['clear', undefined], ['rain', undefined], ['snow', undefined], ['rain', 'rain-front'],
  ] as const) {
    const key = runInNewContext(expression, {
      normalizedScenarioKey: 'live', isStageOutdoor: true, outfitComboId: 'combo',
      styleMode: 'mode', resolvedAvatarHash: 'avatar', vtonEffectiveWeather,
    });
    assert.equal(snapshots.get(key), expected);
    snapshots.set(key, vtonEffectiveWeather + '-front');
  }
});

for (const cached of [true, false]) {
  test('repair uses ' + (cached ? 'scenario anchor' : 'memory fallback') + ' and indoor key', async () => {
    const params = { avatarConfigHash: 'avatar', outfitComboId: 'combo', styleMode: 'mode', effectiveWeather: 'clear' };
    const weather = { condition: 'clear' };
    const calls: unknown[][] = [];
    let allowed = false;
    let state;
    const repair = viewerAction('handleRepairCurrentAngle', {
      isDemoAccount: false, getCurrentDeviceMemberId: () => '1', isShowingPinnedHistoryRef: { current: false },
      user: { id: 1 }, guardUserPermission: (_: unknown, permission: string) => {
        assert.equal(permission, 'btn:outfits:ai_vton');
        return allowed;
      },
      isRepairingAngle: false, equippedCount: 1, canonicalSliceAngle: 45,
      scenarioVtonKey: 'key', normalizedScenarioKey: 'live', isStageOutdoor: false,
      scenarioVtonSnapshotsRef: { current: cached ? { key: { angleSlices: { 0: 'front' } } } : {} },
      resolvedAvatarHash: 'avatar', outfitComboId: 'combo', styleMode: 'mode',
      vtonWeather: weather, vtonEffectiveWeather: 'clear',
      peekMemoryAiVtonSlice: (input: object) => {
        assert.equal(cached, false);
        assert.deepEqual({ ...input }, { ...params, angleDeg: 0 });
        return { imageUrl: 'fallback' };
      },
      buildAiVtonCacheKey: (input: object) => {
        assert.deepEqual({ ...input }, { ...params, angleDeg: 45 });
        return 'angle45';
      },
      repairSingleVtonAngle: async (...args: unknown[]) => {
        calls.push(args);
        return { ok: true, imageUrl: 'repaired' };
      },
      setAiState: (update: () => object) => { state = update(); },
      setIsRepairingAngle: noop, setFixFeedbackMsg: noop, isEn: true, vtonSlots: {}, skinProfile: {},
      bodySpec: {}, resolvedAvatarSpec: {}, resolvedTheme: '', saggingFit: false, effectiveTopTuckMode: '',
      buildCombinedFixDirective: noop, preloadImageUrls: noop, recordScenarioVtonSnapshot: noop,
      flashJustLitAngle: noop, setFixModalOpen: noop,
    });
    await repair();
    assert.equal(calls.length, 0);
    allowed = true;
    await repair();
    assert.equal(calls.length, 1);
    assert.equal((calls[0][0] as {weather: object}).weather, weather);
    assert.deepEqual(calls[0].slice(1, 3), [45, cached ? 'front' : 'fallback']);
    assert.equal((state as unknown as {cacheKey: string}).cacheKey, 'angle45|sc:live|indoor');
  });
}

test('360 expansion suppresses concurrent requests and releases its lock on abort', async () => {
  let requests = 0;
  const busy: boolean[] = [];
  const notices: string[] = [];
  const expand = viewerAction('expand360TurnaroundNow', {
    isDemoAccount: false, getCurrentDeviceMemberId: () => '1', isShowingPinnedHistoryRef: { current: false },
    expanding360Ref: { current: false }, latestInputsRef: { current: { slots: { top: {} } } },
    AbortController, normalizeTopTuckMode: noop, setStatusToast: noop,
    setProgressiveBgAnglesLoading: (value: boolean) => busy.push(value),
    showToast: (reason: string) => notices.push(reason),
    synthesizeProgressiveMultiAngleVton: async () => {
      requests++;
      return { ok: false, reason: 'aborted' };
    },
  });
  await Promise.all([expand(), expand()]);
  assert.equal(requests, 1);
  await expand();
  assert.equal(requests, 2);
  assert.deepEqual(busy, [true, false, true, false]);
  assert.deepEqual(notices, []);
});

test('sample accounts skip angle repair and 360 generation even with permission', async () => {
  const context = {
    isDemoAccount: true, isShowingPinnedHistoryRef: { current: false }, getCurrentDeviceMemberId: () => 'guest', user: {}, guardUserPermission: () => true,
    equippedCount: 7, isRepairingAngle: false, expanding360Ref: { current: false },
  };
  await viewerAction('handleRepairCurrentAngle', context)();
  await viewerAction('expand360TurnaroundNow', context)();
});

test('an old outfit shown from the history is never repaired as if it were the current one', async () => {
  const context = {
    isDemoAccount: false, isShowingPinnedHistoryRef: { current: true }, getCurrentDeviceMemberId: () => '1',
    user: { id: 1 }, guardUserPermission: () => true, showToast: noop, isEn: true, setFixFeedbackMsg: noop,
    equippedCount: 7, isRepairingAngle: false, expanding360Ref: { current: false },
  };
  await viewerAction('handleRepairCurrentAngle', context)();
});
