import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import type { AutonomousDecisionLog } from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import {
  reconcilePackAgents,
  resetTenantSceneState,
  resolvePackResetScope,
  shouldResetSceneScope,
} from '../../src/dev-hq/exec-slice/execSuitePackReconcile.ts';
import { buildMooncrewOfficePack } from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import type { DeskPropId } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

test('resolvePackResetScope separates workspaceId and mooncrew packId even when tenantId is unchanged', () => {
  const base = createDefaultInvtryOfficePack();
  const ws1 = buildMooncrewOfficePack(base, { workspaceId: 'ws_1', agents: [] }, new Date('2026-12-26T00:00:00Z'));
  const ws2 = buildMooncrewOfficePack(base, { workspaceId: 'ws_2', agents: [] }, new Date('2026-12-26T00:01:00Z'));
  const signedOut = buildMooncrewOfficePack(base, { workspaceId: 'none', agents: [] }, new Date(0));

  assert.equal(ws1.tenant.tenantId, 'mooncrew');
  assert.equal(ws2.tenant.tenantId, 'mooncrew');
  assert.equal(signedOut.tenant.tenantId, 'mooncrew');
  assert.notEqual(resolvePackResetScope(ws1), resolvePackResetScope(ws2));
  assert.notEqual(resolvePackResetScope(ws1), resolvePackResetScope(signedOut));

  const explicitA = { packId: 'shared', tenant: { tenantId: 'same', workspaceId: 'ws-a' } };
  const explicitB = { packId: 'shared', tenant: { tenantId: 'same', workspaceId: 'ws-b' } };
  assert.notEqual(resolvePackResetScope(explicitA), resolvePackResetScope(explicitB));

  const renamed = { ...base, packId: 'invtry-exec-suite-v3', updatedAtIso: '2026-12-27T00:00:00Z' };
  assert.equal(resolvePackResetScope(base), resolvePackResetScope(renamed));
});

test('shouldResetSceneScope treats workspaceId, mooncrew sign-out, and access scope changes as reset boundaries', () => {
  const base = createDefaultInvtryOfficePack();
  const ws1 = buildMooncrewOfficePack(base, { workspaceId: 'ws_1', agents: [] }, new Date('2026-12-26T00:00:00Z'));
  const ws2 = buildMooncrewOfficePack(base, { workspaceId: 'ws_2', agents: [] }, new Date('2026-12-26T00:01:00Z'));
  const signedOut = buildMooncrewOfficePack(base, { workspaceId: 'none', agents: [] }, new Date(0));

  assert.equal(shouldResetSceneScope(ws1, signedOut), true);
  assert.equal(shouldResetSceneScope(ws1, ws2), true);
  assert.equal(shouldResetSceneScope(ws1, ws1), false);

  assert.equal(shouldResetSceneScope(base, base, undefined, 'invtry-hq:viewer'), false);
  assert.equal(shouldResetSceneScope(base, base, 'invtry-hq:operator', 'invtry-hq:viewer'), true);
  assert.equal(shouldResetSceneScope(base, base, 'invtry-hq:operator', 'invtry-hq:public'), true);
  assert.equal(shouldResetSceneScope(base, base, 'invtry-hq:operator', 'invtry-hq:operator'), false);
});

test('resetTenantSceneState clears logs, cancels relay timers, and wipes actor state', () => {
  const actorExternalUrlByExec = new Map<string, string | null>([['exec-ceo', 'https://example.com']]);
  const actorSourceAppByExec = new Map<string, string | null>([['exec-ceo', 'github']]);
  const timerA = setTimeout(() => {}, 60_000);
  const timerB = setTimeout(() => {}, 60_000);
  const relayTimers = [timerA, timerB];
  const stopped: ReturnType<typeof setTimeout>[] = [];
  const logs: AutonomousDecisionLog[] = [
    { id: 'log-1', timeLabel: '10:00', actorNickname: 'Anchor', reasonKo: '이전 세션 로그' },
  ];
  const screenPowerByExec = new Map<string, number>([['exec-ceo', 1]]);
  const propAlphasByExec = new Map<string, Record<DeskPropId, number>>([
    ['exec-ceo', { coffee: 1, notebook: 1, tablet: 0, documents: 1, headphones: 0 }],
  ]);

  resetTenantSceneState({
    actorExternalUrlByExec,
    actorSourceAppByExec,
    relayTimers,
    logs,
    screenPowerByExec,
    propAlphasByExec,
    clearTimeoutFn: (t) => {
      stopped.push(t);
      clearTimeout(t);
    },
  });

  assert.equal(actorExternalUrlByExec.size, 0);
  assert.equal(actorSourceAppByExec.size, 0);
  assert.equal(relayTimers.length, 0);
  assert.equal(stopped.length, 2);
  assert.equal(stopped.includes(timerA), true);
  assert.equal(stopped.includes(timerB), true);
  assert.equal(logs.length, 0);
  assert.equal(screenPowerByExec.size, 0);
  assert.equal(propAlphasByExec.size, 0);
});

test('reconcilePackAgents replaces agents cleanly when workspaceId changes under the same tenantId', () => {
  const base = createDefaultInvtryOfficePack();
  const ws1 = buildMooncrewOfficePack(
    base,
    { workspaceId: 'ws_1', agents: [{ id: 'a1', displayName: 'One', toolKind: 'claude-code' }] },
    new Date('2026-12-26T00:00:00Z'),
  );
  const ws2 = buildMooncrewOfficePack(
    base,
    { workspaceId: 'ws_2', agents: [{ id: 'a1', displayName: 'One', toolKind: 'claude-code' }] },
    new Date('2026-12-26T00:01:00Z'),
  );

  const first = reconcilePackAgents({
    agents: [],
    nextPack: ws1,
    tenantChanged: true,
    actorSourceAppByExec: new Map(),
    toValidSpriteKey: () => 'pulse',
  });
  first[0].statusKo = 'ws_1 private status';
  first[0].drives.workIntensity = 99;

  const resetBoundary = shouldResetSceneScope(ws1, ws2);
  assert.equal(resetBoundary, true);
  const second = reconcilePackAgents({
    agents: first,
    nextPack: ws2,
    tenantChanged: resetBoundary,
    actorSourceAppByExec: new Map(),
    toValidSpriteKey: () => 'pulse',
  });

  assert.notEqual(second[0], first[0]);
  assert.notEqual(second[0].statusKo, 'ws_1 private status');
});
