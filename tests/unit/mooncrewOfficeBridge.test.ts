// [UPM-HQ-06] Mooncrew workspace shown in the executive suite office
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { validateOfficePackManifest } from '../../src/office-platform/officePackSchema.ts';
import {
  MOONCREW_MAX_SEATS,
  buildMooncrewOfficePack,
  isMooncrewOfficeSource,
  mooncrewBridgeEvents,
  mooncrewStatusKo,
  type MooncrewOfficeAgent,
} from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const fresh = (status: 'working' | 'break' | 'blocked', note: string | null = null) => ({
  status,
  note,
  updatedAt: '2026-12-12T09:55:00.000Z',
});
const agent = (id: string, extra: Partial<MooncrewOfficeAgent> = {}): MooncrewOfficeAgent => ({
  id,
  displayName: `Agent ${id}`,
  toolKind: 'claude-code',
  reportedStatus: null,
  ...extra,
});

describe('isMooncrewOfficeSource', () => {
  it('turns on only for ?source=mooncrew', () => {
    assert.equal(isMooncrewOfficeSource('?source=mooncrew'), true);
    assert.equal(isMooncrewOfficeSource('?tenant=acme'), false);
    assert.equal(isMooncrewOfficeSource(''), false);
  });
});

describe('buildMooncrewOfficePack', () => {
  const base = createDefaultInvtryOfficePack();

  it('seats the first three agents at the executive desks and keeps a valid pack', () => {
    const pack = buildMooncrewOfficePack(base, { workspaceId: 'ws_1', agents: [agent('a'), agent('b')] }, NOW);
    assert.equal(validateOfficePackManifest(pack).valid, true);
    assert.equal(pack.tenant.tenantId, 'mooncrew');
    assert.equal(pack.tenant.customWallLogoText, 'Mooncrew');
    assert.deepEqual(pack.agents.map((a) => a.id), ['mc-a', 'mc-b']);
    assert.deepEqual(pack.agents.map((a) => a.deskId), ['ceo', 'aro']);
    assert.equal(pack.agents[0].name, 'Agent a');
    assert.equal(pack.agents[0].roleBadge, 'AI');
    assert.equal(pack.agents[0].roleKo, 'Claude Code');
  });

  it('puts agents four to six in the boardroom and drops the rest', () => {
    const many = Array.from({ length: 8 }, (_, i) => agent(String(i)));
    const pack = buildMooncrewOfficePack(base, { workspaceId: 'ws_1', agents: many }, NOW);
    assert.equal(pack.agents.length, MOONCREW_MAX_SEATS);
    assert.equal(pack.agents.slice(3).every((a) => a.slotType === 'boardroom-seat' && a.deskId === 'none'), true);
    assert.equal(validateOfficePackManifest(pack).valid, true);
  });

  it('does not mutate the base pack', () => {
    const before = JSON.stringify(base);
    buildMooncrewOfficePack(base, { workspaceId: 'ws_1', agents: [agent('a')] }, NOW);
    assert.equal(JSON.stringify(base), before);
  });
});

describe('mooncrewStatusKo', () => {
  it('shows a fresh report with its note', () => {
    assert.equal(mooncrewStatusKo(agent('a', { reportedStatus: fresh('blocked', 'CI 실패') }), NOW), '막힘 · CI 실패');
  });
  it('falls back to waiting when the report is stale or missing', () => {
    const stale = { status: 'working' as const, note: null, updatedAt: '2026-12-12T08:00:00.000Z' };
    assert.equal(mooncrewStatusKo(agent('a', { reportedStatus: stale }), NOW), '연결됨 · 대기 중');
    assert.equal(mooncrewStatusKo(agent('a'), NOW), '연결됨 · 대기 중');
  });
});

describe('mooncrewBridgeEvents', () => {
  it('emits nothing when nothing changed', () => {
    const agents = [agent('a', { reportedStatus: fresh('working') })];
    assert.deepEqual(mooncrewBridgeEvents({ agents, approvals: [] }, { agents, approvals: [] }, NOW), []);
  });

  it('maps status changes to office actions', () => {
    const prev = { agents: [agent('a'), agent('b'), agent('c')], approvals: [] };
    const next = {
      agents: [
        agent('a', { reportedStatus: fresh('working', 'PR 리뷰') }),
        agent('b', { reportedStatus: fresh('break') }),
        agent('c', { reportedStatus: fresh('blocked', '권한 필요') }),
      ],
      approvals: [],
    };
    const events = mooncrewBridgeEvents(prev, next, NOW);
    assert.deepEqual(events.map((e) => [e.agentId, e.action, e.moveAction ?? null]), [
      ['mc-a', 'WORKING', 'RETURN_DESK'],
      ['mc-b', 'BREAK', null],
      ['mc-c', 'ALERT', null],
    ]);
    assert.equal(events[0].title, '일하는 중 · PR 리뷰');
    assert.equal(events.every((e) => e.sourceApp === 'mooncrew'), true);
  });

  it('announces only approvals it has not seen before', () => {
    const ap = { id: 'p1', agentId: 'a', title: '배포 승인', detail: '', status: 'pending', createdAt: NOW.toISOString() };
    const agents = [agent('a')];
    const first = mooncrewBridgeEvents({ agents, approvals: [] }, { agents, approvals: [ap] }, NOW);
    assert.deepEqual(first.map((e) => [e.agentId, e.action, e.title]), [['mc-a', 'APPROVAL_REQUEST', '배포 승인']]);
    assert.deepEqual(mooncrewBridgeEvents({ agents, approvals: [ap] }, { agents, approvals: [ap] }, NOW), []);
  });

  it('treats the first load as a baseline without replaying old approvals', () => {
    const ap = { id: 'p1', agentId: 'a', title: '배포 승인', detail: '', status: 'pending', createdAt: NOW.toISOString() };
    const events = mooncrewBridgeEvents(null, { agents: [agent('a', { reportedStatus: fresh('working') })], approvals: [ap] }, NOW);
    assert.deepEqual(events.map((e) => e.action), ['WORKING']);
  });
});
