// [UPM-HQ-06] Mooncrew workspace shown in the executive suite office
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { validateOfficePackManifest } from '../../src/office-platform/officePackSchema.ts';
import {
  MOONCREW_MAX_SEATS,
  buildMooncrewOfficePack,
  isMooncrewOfficeSource,
  assignCrewSpriteKeys,
  isMooncrewRefreshMessage,
  mooncrewBridgeEvents,
  mooncrewStatusChips,
  mooncrewStatusKo,
  type MooncrewOfficeAgent,
} from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import { CREW_CHARACTERS, CREW_SPRITE_KEYS, resolveCrewFrame, seatedHeightScale, spriteFramePaths, toActorSpriteKey } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';
import { mooncrewCharacterError, saveMooncrewCharacter } from '../../src/dev-hq/exec-slice/mooncrewCharacterApi.ts';
import { clipChipText } from '../../src/dev-hq/exec-slice/execStatusChips.ts';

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

describe('crew figures', () => {
  const base = createDefaultInvtryOfficePack();

  it('gives every seated AI its own non-executive figure, stable across calls', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const keys = assignCrewSpriteKeys(ids);
    assert.equal(new Set(keys).size, ids.length);
    assert.deepEqual(assignCrewSpriteKeys(ids), keys);
    assert.ok(keys.every((k) => !['anchor', 'mirror', 'forge'].includes(k)));
    const pack = buildMooncrewOfficePack(base, { workspaceId: 'w', agents: ids.map((id) => agent(id)) }, NOW);
    assert.deepEqual(pack.agents.map((a) => a.spriteKey), keys);
    assert.match(pack.agents[0].portraitSrc, /^\/assets\/dev-hq\/portraits\/clay\/[a-z]+\.webp/);
  });

  it('seats the character an owner picked and keeps automatic picks off it', () => {
    const auto = assignCrewSpriteKeys(['a1', 'a2']);
    const keys = assignCrewSpriteKeys([
      { id: 'a1', character: auto[1] },
      { id: 'a2', character: null },
      { id: 'a3', character: 'forge' },
      { id: 'a4', character: auto[1] },
    ]);
    assert.equal(keys[0], auto[1]);
    assert.equal(keys[3], auto[1], 'two AIs may share a picked figure');
    assert.notEqual(keys[1], auto[1], 'automatic picks avoid a chosen figure');
    assert.ok(CREW_SPRITE_KEYS.includes(keys[2]), 'executives and unknown ids fall back to automatic');
    const pack = buildMooncrewOfficePack(base, { workspaceId: 'w', agents: [{ ...agent('a1'), character: 'pulse' }] }, NOW);
    assert.equal(pack.agents[0].spriteKey, 'pulse');
    assert.match(pack.agents[0].portraitSrc, /clay\/pulse\.webp/);
  });

  it('offers the same 13 crew figures the server accepts', () => {
    assert.deepEqual(CREW_CHARACTERS.map((c) => c.id), [...CREW_SPRITE_KEYS]);
    assert.ok(CREW_CHARACTERS.every((c) => c.label.ko && c.label.en));
  });

  it('maps character save failures to what the owner is told', async () => {
    assert.equal(mooncrewCharacterError(new Error('HQ_CHARACTER_403')), 'role');
    assert.equal(mooncrewCharacterError(new Error('HQ_CHARACTER_400')), 'invalid');
    assert.equal(mooncrewCharacterError(new Error('HQ_CHARACTER_500')), 'other');
    let seen: { url: string; init?: RequestInit } | null = null;
    const fake = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    await saveMooncrewCharacter('w 1', 'ag/1', null, fake);
    const call = seen as { url: string; init?: RequestInit } | null;
    assert.ok(call?.init, 'fetch was called with init');
    assert.equal(call.url, '/api/hq/v1/workspaces/w%201/agents/ag%2F1/character');
    assert.equal(call.init.method, 'PUT');
    assert.equal((call.init.headers as Record<string, string>)['x-hq-request'], '1');
    assert.equal(call.init.body, JSON.stringify({ character: null }));
  });

  it('maps crew poses to the clay pose set and keeps executives on sprites-v2', () => {
    assert.equal(resolveCrewFrame('pulse', { seated: true, walking: false, deskId: 'ceo', stride: 0, carrying: false }), 'pulse-seated');
    assert.equal(resolveCrewFrame('pulse', { seated: true, walking: false, deskId: 'aro', stride: 0, carrying: false }), 'pulse-seated-back');
    assert.equal(resolveCrewFrame('pulse', { seated: false, walking: true, deskId: 'aro', stride: 1, carrying: false }), 'pulse-walk-handsfree');
    assert.equal(resolveCrewFrame('pulse', { seated: false, walking: false, deskId: 'aro', stride: 0, carrying: false }), 'pulse');
    assert.equal(toActorSpriteKey('unknown'), 'anchor');
    assert.ok(spriteFramePaths('forge', '/x').every(([, url]) => url.startsWith('/x/sprites-v2/')));
    assert.equal(spriteFramePaths('pulse', '/x').length, 5);
    assert.ok(seatedHeightScale('pulse') > 0.5 && seatedHeightScale('anchor') === 0.94);
  });
});

describe('mooncrewStatusChips', () => {
  it('prefers a pending approval, then the fresh report, then waiting', () => {
    const ap = { id: 'p1', agentId: 'a', title: 't', detail: '', status: 'pending', createdAt: NOW.toISOString() };
    const chips = mooncrewStatusChips(
      { agents: [agent('a', { reportedStatus: fresh('working') }), agent('b', { reportedStatus: fresh('blocked', 'CI 실패') }), agent('c')], approvals: [ap] },
      NOW
    );
    assert.deepEqual(chips, {
      'mc-a': { tone: 'approval', text: '승인 요청 1건' },
      'mc-b': { tone: 'blocked', text: 'CI 실패' },
      'mc-c': { tone: 'idle', text: '대기 중' },
    });
  });

  it('clips long notes on code points', () => {
    assert.equal(clipChipText('😀'.repeat(30)), `${'😀'.repeat(21)}…`);
    assert.equal(clipChipText('  짧은   메모 '), '짧은 메모');
  });
});

describe('isMooncrewRefreshMessage', () => {
  it('refreshes on workspace events only', () => {
    assert.equal(isMooncrewRefreshMessage(JSON.stringify({ kind: 'event', event: { type: 'agent.status' } })), true);
    assert.equal(isMooncrewRefreshMessage(JSON.stringify({ kind: 'event', event: { type: 'usage.updated' } })), false);
    assert.equal(isMooncrewRefreshMessage(JSON.stringify({ kind: 'pong' })), false);
    assert.equal(isMooncrewRefreshMessage('not json'), false);
    assert.equal(isMooncrewRefreshMessage(new ArrayBuffer(4)), false);
  });
});
