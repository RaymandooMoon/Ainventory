// [UPM-HQ-06] Mooncrew workspace shown in the executive suite office
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { validateOfficePackManifest } from '../../src/office-platform/officePackSchema.ts';
import {
  MOONCREW_MAX_SEATS,
  MOONCREW_PANEL_APPROVAL_LIMIT,
  applyMooncrewOfficeLoad,
  buildMooncrewOledSummary,
  buildMooncrewOfficePack,
  isMooncrewOfficeSource,
  assignCrewSpriteKeys,
  isMooncrewRefreshMessage,
  mooncrewBridgeEvents,
  mooncrewHeadlineKo,
  approvalTimeKo,
  isLongApprovalDetail,
  mooncrewHiddenApprovalsCount,
  mooncrewStatusChips,
  mooncrewStatusKo,
  type MooncrewOfficeAgent,
  type MooncrewOfficeSnapshot,
} from '../../src/dev-hq/exec-slice/mooncrewOfficeBridge.ts';
import { mayBeCutApproval } from '../../src/hq/charm/charmModel.ts';
import { CREW_CHARACTERS, CREW_SPRITE_KEYS, resolveCrewFrame, seatedHeightScale, spriteFramePaths, toActorSpriteKey } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';
import { mooncrewCharacterError, saveMooncrewCharacter } from '../../src/dev-hq/exec-slice/mooncrewCharacterApi.ts';
import { clipChipText, resolveChipSource } from '../../src/dev-hq/exec-slice/execStatusChips.ts';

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
  it('falls back to not connected when the report is stale or missing', () => {
    const stale = { status: 'working' as const, note: null, updatedAt: '2026-12-12T08:00:00.000Z' };
    assert.equal(mooncrewStatusKo(agent('a', { reportedStatus: stale }), NOW), '최근 보고 없음');
    assert.equal(mooncrewStatusKo(agent('a'), NOW), '최근 보고 없음');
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
    assert.equal(seen!.url, '/api/hq/v1/workspaces/w%201/agents/ag%2F1/character');
    assert.equal(seen!.init?.method, 'PUT');
    const headers = (seen!.init?.headers ?? {}) as Record<string, string>;
    assert.equal(headers['x-hq-request'], '1');
    assert.equal(seen!.init?.body, JSON.stringify({ character: null }));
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
    const sources = ['mc-a', 'mc-b', 'mc-c'].map((id) => resolveChipSource(chips[id]));
    assert.deepEqual(sources, ['measured', 'self_reported', 'not_connected']);
    assert.deepEqual(chips, {
      'mc-a': { tone: 'approval', text: '승인 요청 1건', source: 'measured' },
      'mc-b': { tone: 'blocked', text: 'CI 실패', source: 'self_reported' },
      'mc-c': { tone: 'idle', text: '최근 보고 없음', source: 'not_connected' },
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

describe('applyMooncrewOfficeLoad and hidden approval count', () => {
  const base = createDefaultInvtryOfficePack();
  const headlines = {
    closed: 'closed',
    'signed-out': 'signed-out',
    error: 'error',
  } as const;

  it('clears canvas pack, chips, and refs when load leaves ready state', () => {
    const state: { prev: MooncrewOfficeSnapshot | null; rosterKey: string | null } = { prev: null, rosterKey: null };
    const packs: Array<{ packId: string; agentCount: number }> = [];
    const ctrlPacks: Array<{ packId: string; agentCount: number }> = [];
    const chipHistory: Array<Readonly<Record<string, unknown>>> = [];
    const events: unknown[] = [];
    const shownHeadlines: string[] = [];
    const ctrl = {
      applyOfficePack: (p: typeof base) => ctrlPacks.push({ packId: p.packId, agentCount: p.agents.length }),
      handlePlatformBridgeEvent: (ev: unknown) => events.push(ev),
      setActorStatusChips: (chips: Readonly<Record<string, unknown>>) => chipHistory.push(chips),
    };
    const readyLoad = {
      kind: 'ready' as const,
      workspaceId: 'ws_1',
      agents: [agent('a', { reportedStatus: fresh('working', 'PR 작업') })],
      approvals: [{ id: 'ap1', agentId: 'a', title: '승인 대기', status: 'pending' }],
    };

    applyMooncrewOfficeLoad({
      load: readyLoad,
      basePack: base,
      state,
      ctrl,
      setPack: (p) => packs.push({ packId: p.packId, agentCount: p.agents.length }),
      setLatestHeadline: (h) => shownHeadlines.push(h),
      headlines,
      now: NOW,
    });
    assert.equal(packs.at(-1)?.agentCount, 1);
    assert.equal(shownHeadlines.at(-1), mooncrewHeadlineKo(readyLoad, NOW));
    assert.match(shownHeadlines.at(-1) ?? '', /^AI 1명 · 승인 요청 1건 · 작업 중 1명$/);
    assert.ok(state.prev && state.rosterKey);
    assert.ok(Object.keys(chipHistory.at(-1) ?? {}).length > 0);

    for (const kind of ['signed-out', 'closed', 'error'] as const) {
      applyMooncrewOfficeLoad({
        load: { kind },
        basePack: base,
        state,
        ctrl,
        setPack: (p) => packs.push({ packId: p.packId, agentCount: p.agents.length }),
        setLatestHeadline: (h) => shownHeadlines.push(h),
        headlines,
        now: NOW,
      });
      assert.equal(state.prev, null);
      assert.equal(state.rosterKey, null);
      assert.deepEqual(packs.at(-1), { packId: 'mooncrew-none', agentCount: 0 });
      assert.deepEqual(ctrlPacks.at(-1), { packId: 'mooncrew-none', agentCount: 0 });
      assert.deepEqual(chipHistory.at(-1), {});
      assert.equal(shownHeadlines.at(-1), headlines[kind]);
    }

    // Re-entering ready with the same roster rebuilds the pack without replaying old approvals.
    events.length = 0;
    applyMooncrewOfficeLoad({
      load: readyLoad,
      basePack: base,
      state,
      ctrl,
      setPack: (p) => packs.push({ packId: p.packId, agentCount: p.agents.length }),
      setLatestHeadline: (h) => shownHeadlines.push(h),
      headlines,
      now: NOW,
    });
    assert.equal(packs.at(-1)?.agentCount, 1);
    assert.equal(events.some((ev) => (ev as { action?: string }).action === 'APPROVAL_REQUEST'), false);
  });

  it('never calls an AI connected in the headline while its chip says it is not', () => {
    const agents = [agent('a', { reportedStatus: fresh('working') }), agent('b')];
    assert.equal(mooncrewHeadlineKo({ agents, approvals: [] }, NOW), 'AI 2명 · 작업 중 1명 · 최근 보고 없음 1명');
    assert.equal(mooncrewHeadlineKo({ agents: [agent('b')], approvals: [] }, NOW), 'AI 1명 · 최근 보고 없음 1명');
  });

  it('gives the canvas the same empty pack on every failing poll', () => {
    const stamps: unknown[] = [];
    for (const at of [NOW, new Date(NOW.getTime() + 15_000)]) {
      applyMooncrewOfficeLoad({
        load: { kind: 'error' },
        basePack: base,
        state: { prev: null, rosterKey: null },
        ctrl: null,
        setPack: (p) => stamps.push(p.updatedAtIso),
        setLatestHeadline: () => {},
        headlines,
        now: at,
      });
    }
    assert.equal(stamps[0], stamps[1]);
  });

  it('reports how many pending approvals are hidden beyond the panel limit', () => {
    assert.equal(MOONCREW_PANEL_APPROVAL_LIMIT, 5);
    assert.equal(mooncrewHiddenApprovalsCount(0), 0);
    assert.equal(mooncrewHiddenApprovalsCount(5), 0);
    assert.equal(mooncrewHiddenApprovalsCount(6), 1);
    assert.equal(mooncrewHiddenApprovalsCount(9), 4);
  });

  it('folds a long request and says when it was made', () => {
    assert.equal(isLongApprovalDetail(''), false);
    assert.equal(isLongApprovalDetail('🙂'.repeat(160)), false);
    assert.equal(isLongApprovalDetail('가'.repeat(161)), true);
    assert.equal(isLongApprovalDetail('a\nb\nc\nd'), false);
    assert.equal(isLongApprovalDetail('a\nb\nc\nd\ne'), true);
    assert.equal(approvalTimeKo('2026-12-28T07:02:00.000Z', 'Asia/Seoul'), '12월 28일 16:02');
    assert.equal(mayBeCutApproval({ title: '가'.repeat(139), detail: 'x'.repeat(1999) }), false);
    assert.equal(mayBeCutApproval({ title: '가'.repeat(140) }), true);
    assert.equal(mayBeCutApproval({ title: 'Go', detail: 'x'.repeat(2000) }), true);
    assert.equal(approvalTimeKo(undefined), '');
    assert.equal(approvalTimeKo('soon'), '');
  });

  it('builds a Mooncrew OLED summary with real counts and seated statuses', () => {
    const summary = buildMooncrewOledSummary(
      {
        agents: [
          agent('a', { reportedStatus: fresh('working', 'PR 검토') }),
          agent('b', { reportedStatus: fresh('blocked', '권한 필요') }),
          agent('c'),
        ],
        approvals: [{ id: 'ap1', agentId: 'a', title: '배포 승인', status: 'pending' }],
      },
      NOW,
    );
    assert.equal(summary.connectedAgents, 3);
    assert.equal(summary.pendingApprovals, 1);
    assert.equal(summary.workingCount, 1);
    assert.equal(summary.blockedCount, 1);
    assert.equal(summary.notConnectedCount, 1);
    assert.deepEqual(summary.items.map((item) => item.tone), ['approval', 'blocked', 'idle']);
  });
});
