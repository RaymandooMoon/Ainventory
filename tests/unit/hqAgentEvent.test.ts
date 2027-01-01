// Unit tests for v1 HQ agent event format and demo staged events
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  HQ_AGENT_SOURCE_KINDS,
  HQ_AGENT_STATES,
  HQ_AGENT_SYMBOLS,
  HQ_AGENT_UNKNOWN_KEYS,
  HQ_AGENT_UNKNOWN_LABELS,
  hqAgentEventKey,
  mergeHqAgentEvents,
  readHqAgentEvent,
} from '../../src/shared/hqAgentEvent.ts';
import type { HqAgentEvent } from '../../src/shared/hqAgentEvent.ts';
import { DEMO_COPY, DEMO_ESTIMATED_SECONDS, DEMO_STEP_COUNT, formatDemoTime, getDemoVisibleUnknowns, resolveDemoStep } from '../../src/hq/demoData.ts';

const TRUSTED = { trustedMeasuredSources: ['check-runner', 'runner'] } as const;

function validEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    id: 'evt-1',
    at: '2026-01-01T09:00:00Z',
    source: { kind: 'measured', name: 'check-runner' },
    task: 'Verify draft layout',
    state: 'started',
    evidence: [],
    unknown: [],
    next: 'none',
    ...overrides,
  };
}

describe('readHqAgentEvent', () => {
  it('accepts a valid v1 event with a trusted measured source and preserves optional ref and next', () => {
    const res = readHqAgentEvent(
      validEvent({
        state: 'done',
        evidence: [{ label: 'Unit check passed', ref: 'run-1' }, { label: 'Manual note' }],
        next: 'none',
      }),
      TRUSTED
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(res.event, {
      v: 1,
      id: 'evt-1',
      at: '2026-01-01T09:00:00Z',
      source: { kind: 'measured', name: 'check-runner' },
      task: 'Verify draft layout',
      state: 'done',
      evidence: [{ label: 'Unit check passed', ref: 'run-1' }, { label: 'Manual note' }],
      unknown: [],
      next: 'none',
    });
  });

  it('never lets an event call itself measured without caller trust', () => {
    const withoutOptions = readHqAgentEvent(validEvent());
    assert.equal(withoutOptions.ok, true);
    if (withoutOptions.ok) {
      assert.deepEqual(withoutOptions.event.source, { kind: 'self_reported', name: 'check-runner' });
      assert.deepEqual(withoutOptions.event.unknown, ['source']);
    }

    const doneWithoutOptions = readHqAgentEvent(
      validEvent({ state: 'done', evidence: [{ label: 'claimed check' }] })
    );
    assert.equal(doneWithoutOptions.ok, true);
    if (doneWithoutOptions.ok) {
      assert.equal(doneWithoutOptions.event.source.kind, 'self_reported');
      assert.deepEqual(doneWithoutOptions.event.unknown, ['source', 'evidence']);
    }

    for (const options of [
      { trustedMeasuredSources: [] },
      { trustedMeasuredSources: ['other'] },
      { trustedMeasuredSources: ['Check-Runner'] },
    ]) {
      const res = readHqAgentEvent(validEvent(), options);
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.equal(res.event.source.kind, 'self_reported');
      assert.ok(res.event.unknown.includes('source'));
    }

    const paddedName = readHqAgentEvent(
      validEvent({ source: { kind: 'measured', name: ' check-runner ' } }),
      TRUSTED
    );
    assert.equal(paddedName.ok, true);
    if (paddedName.ok) {
      assert.equal(paddedName.event.source.kind, 'self_reported');
      assert.ok(paddedName.event.unknown.includes('source'));
    }

    const missingName = readHqAgentEvent(
      validEvent({ source: { kind: 'measured', name: '  ' } }),
      { trustedMeasuredSources: ['unknown'] }
    );
    assert.equal(missingName.ok, true);
    if (missingName.ok) {
      assert.deepEqual(missingName.event.source, { kind: 'self_reported', name: 'unknown' });
      assert.ok(missingName.event.unknown.includes('source'));
    }

    for (const kind of ['self_reported', 'staged'] as const) {
      const res = readHqAgentEvent(validEvent({ source: { kind, name: 'check-runner' } }), TRUSTED);
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.equal(res.event.source.kind, kind);
      assert.deepEqual(res.event.unknown, []);
    }
  });

  it('rejects non-objects, unsupported versions, and missing or blank ids', () => {
    for (const bad of [null, undefined, 'str', 42, []]) {
      assert.equal(readHqAgentEvent(bad).ok, false);
    }
    assert.deepEqual(readHqAgentEvent(validEvent({ v: 2 })), { ok: false, reason: 'EVENT_UNSUPPORTED_VERSION' });
    assert.deepEqual(readHqAgentEvent(validEvent({ v: undefined })), { ok: false, reason: 'EVENT_UNSUPPORTED_VERSION' });
    assert.deepEqual(readHqAgentEvent(validEvent({ id: '   ' })), { ok: false, reason: 'EVENT_INVALID_ID' });
    assert.deepEqual(readHqAgentEvent(validEvent({ id: 123 })), { ok: false, reason: 'EVENT_INVALID_ID' });
  });

  it('turns missing or unrecognised state into unknown and lists state in unknown', () => {
    for (const badState of [undefined, null, 'finished', 'ok', 99]) {
      const res = readHqAgentEvent(validEvent({ state: badState }));
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.equal(res.event.state, 'unknown');
      assert.ok(res.event.unknown.includes('state'));
    }
    const explicit = readHqAgentEvent(validEvent({ state: 'unknown' }));
    assert.equal(explicit.ok, true);
    if (explicit.ok) {
      assert.equal(explicit.event.state, 'unknown');
      assert.ok(explicit.event.unknown.includes('state'));
    }
  });

  it('turns missing or unrecognised source into unknown and lists source in unknown', () => {
    for (const badSource of [undefined, null, 'bot', [], { kind: 'guess', name: 'x' }]) {
      const res = readHqAgentEvent(validEvent({ source: badSource }));
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.equal(res.event.source.kind, 'unknown');
      assert.ok(res.event.unknown.includes('source'));
    }
    const blankName = readHqAgentEvent(validEvent({ source: { kind: 'self_reported', name: '  ' } }));
    assert.equal(blankName.ok, true);
    if (blankName.ok) {
      assert.deepEqual(blankName.event.source, { kind: 'self_reported', name: 'unknown' });
      assert.ok(blankName.event.unknown.includes('source'));
    }
  });

  it('turns missing or invalid ISO time into unknown and lists time in unknown', () => {
    const badTimes = [undefined, null, '', 'yesterday', '2026-01-01', '2026-02-30T00:00:00Z', '2026-01-01T25:00:00Z', 1700000000000];
    for (const badTime of badTimes) {
      const res = readHqAgentEvent(validEvent({ at: badTime }));
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.equal(res.event.at, 'unknown');
      assert.ok(res.event.unknown.includes('time'));
    }
    for (const goodTime of ['2026-01-01T09:00:00Z', '2026-01-01T09:00:00.250Z', '2026-01-01T18:00:00+09:00', '2026-01-01T09:00Z']) {
      const res = readHqAgentEvent(validEvent({ at: goodTime }));
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.event.at, goodTime);
        assert.ok(!res.event.unknown.includes('time'));
      }
    }
  });

  it('keeps done without measured evidence as done and adds evidence to unknown', () => {
    const measuredEmpty = readHqAgentEvent(
      validEvent({ state: 'done', source: { kind: 'measured', name: 'runner' }, evidence: [] }),
      TRUSTED
    );
    assert.equal(measuredEmpty.ok, true);
    if (measuredEmpty.ok) {
      assert.equal(measuredEmpty.event.state, 'done');
      assert.ok(measuredEmpty.event.unknown.includes('evidence'));
      assert.ok(!measuredEmpty.event.unknown.includes('source'));
    }

    for (const kind of ['self_reported', 'staged', 'not_connected'] as const) {
      const res = readHqAgentEvent(
        validEvent({
          state: 'done',
          source: { kind, name: 'helper' },
          evidence: [{ label: 'note' }],
        }),
        TRUSTED
      );
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.equal(res.event.state, 'done');
      assert.ok(res.event.unknown.includes('evidence'), kind);
    }

    const verified = readHqAgentEvent(
      validEvent({
        state: 'done',
        source: { kind: 'measured', name: 'runner' },
        evidence: [{ label: 'ok' }],
      }),
      TRUSTED
    );
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.event.state, 'done');
      assert.ok(!verified.event.unknown.includes('evidence'));
      assert.ok(!verified.event.unknown.includes('source'));
    }
  });

  it('reads and keeps stopped without treating it as failed or unknown', () => {
    const res = readHqAgentEvent(
      validEvent({
        state: 'stopped',
        source: { kind: 'staged', name: 'helper' },
        evidence: [{ label: 'Declined by user' }],
        unknown: ['after_stop'],
        next: 'none',
      })
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.event.state, 'stopped');
    assert.deepEqual(res.event.unknown, ['after_stop']);
    assert.equal(res.event.next, 'none');
  });

  it('never turns failed into done when fields are missing or invalid', () => {
    const sparse = readHqAgentEvent({ v: 1, id: 'fail-1', state: 'failed' });
    assert.equal(sparse.ok, true);
    if (!sparse.ok) return;
    assert.equal(sparse.event.state, 'failed');
    assert.equal(sparse.event.at, 'unknown');
    assert.equal(sparse.event.source.kind, 'unknown');
    assert.equal(sparse.event.task, 'unknown');
    assert.deepEqual(sparse.event.evidence, []);
    assert.equal(sparse.event.next, undefined);
    assert.deepEqual(sparse.event.unknown, ['unknown_list', 'time', 'source', 'task', 'evidence', 'next']);
  });

  it('drops invalid evidence items and unrecognised next values while flagging unknown', () => {
    const res = readHqAgentEvent(
      validEvent({
        evidence: [{ label: 'good' }, { label: '' }, 'bad-item'],
        next: 'ship_it',
        unknown: ['cause', 'cause', ''],
      }),
      TRUSTED
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(res.event.evidence, [{ label: 'good' }]);
    assert.equal(res.event.next, undefined);
    assert.deepEqual(res.event.unknown, ['cause', 'evidence', 'next']);
  });

  it('distinguishes missing or wrong-typed evidence, unknown, and next from explicit empty values', () => {
    for (const badEvidence of [undefined, null, 'not-a-list', {}]) {
      const res = readHqAgentEvent(validEvent({ evidence: badEvidence }), TRUSTED);
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.deepEqual(res.event.evidence, []);
      assert.ok(res.event.unknown.includes('evidence'));
    }

    for (const badUnknown of [undefined, null, 'bad', {}, ['cause', 123]]) {
      const res = readHqAgentEvent(validEvent({ unknown: badUnknown }), TRUSTED);
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.ok(res.event.unknown.includes('unknown_list'));
      if (Array.isArray(badUnknown)) {
        assert.ok(res.event.unknown.includes('cause'));
      }
    }

    for (const badNext of [undefined, null, 123, {}]) {
      const res = readHqAgentEvent(validEvent({ next: badNext }), TRUSTED);
      assert.equal(res.ok, true);
      if (!res.ok) continue;
      assert.equal(res.event.next, undefined);
      assert.ok(res.event.unknown.includes('next'));
    }

    const explicitEmpty = readHqAgentEvent(
      validEvent({ state: 'started', evidence: [], unknown: [], next: 'none' }),
      TRUSTED
    );
    assert.equal(explicitEmpty.ok, true);
    if (explicitEmpty.ok) {
      assert.deepEqual(explicitEmpty.event.evidence, []);
      assert.deepEqual(explicitEmpty.event.unknown, []);
      assert.equal(explicitEmpty.event.next, 'none');
    }
  });
});

describe('mergeHqAgentEvents', () => {
  const makeEvent = (
    id: string,
    at: string,
    state: HqAgentEvent['state'],
    overrides: Partial<HqAgentEvent> = {}
  ): HqAgentEvent => ({
    v: 1,
    id,
    at,
    source: { kind: 'staged', name: 'sample' },
    task: 't',
    state,
    evidence: [],
    unknown: [],
    ...overrides,
  });

  it('keys events by source name and id without delimiter collisions', () => {
    const a = makeEvent('evt-1', '2026-01-01T09:00:00Z', 'started', {
      source: { kind: 'staged', name: 'alpha' },
    });
    const b = makeEvent('evt-1', '2026-01-01T09:00:00Z', 'failed', {
      source: { kind: 'staged', name: 'beta' },
    });
    assert.notEqual(hqAgentEventKey(a), hqAgentEventKey(b));
    assert.notEqual(
      hqAgentEventKey({ source: { kind: 'staged', name: 'a:b' }, id: 'c' }),
      hqAgentEventKey({ source: { kind: 'staged', name: 'a' }, id: 'b:c' })
    );
    const merged = mergeHqAgentEvents([a, b]);
    assert.equal(merged.length, 2);
    assert.deepEqual(
      merged.map((e) => [e.source.name, e.id, e.state]),
      [
        ['alpha', 'evt-1', 'started'],
        ['beta', 'evt-1', 'failed'],
      ]
    );
  });

  it('deduplicates by key keeping the newest valid timestamp and sorts ascending by time', () => {
    const input = [
      makeEvent('b', '2026-01-01T09:05:00Z', 'working', { evidence: [{ label: 'new-b' }] }),
      makeEvent('a', '2026-01-01T09:01:00Z', 'started', { evidence: [{ label: 'old-a' }] }),
      makeEvent('b', '2026-01-01T09:02:00Z', 'started', { evidence: [{ label: 'old-b' }] }),
      makeEvent('a', '2026-01-01T09:03:00Z', 'failed', { evidence: [{ label: 'new-a' }] }),
      makeEvent('c', 'unknown', 'unknown'),
    ];
    const snapshot = JSON.stringify(input);
    const merged = mergeHqAgentEvents(input);
    assert.equal(JSON.stringify(input), snapshot, 'input must not mutate');
    assert.deepEqual(
      merged.map((e) => [e.id, e.at, e.state, e.evidence, e.unknown]),
      [
        ['a', '2026-01-01T09:03:00Z', 'failed', [{ label: 'new-a' }], []],
        ['b', '2026-01-01T09:05:00Z', 'working', [{ label: 'new-b' }], []],
        ['c', 'unknown', 'unknown', [], []],
      ]
    );
  });

  it('flags same-key same-time disagreements as conflict and merges evidence without duplicates', () => {
    const stateConflict = mergeHqAgentEvents([
      makeEvent('x', '2026-01-01T09:00:00Z', 'started', {
        evidence: [{ label: 'shared' }, { label: 'from-first', ref: 'r1' }],
        unknown: ['cause'],
        next: 'wait',
      }),
      makeEvent('x', '2026-01-01T18:00:00+09:00', 'failed', {
        evidence: [{ label: 'shared' }, { label: 'from-second' }],
        unknown: ['time'],
        next: 'retry',
      }),
    ]);
    assert.equal(stateConflict.length, 1);
    assert.equal(stateConflict[0].state, 'unknown');
    assert.equal(stateConflict[0].next, undefined);
    assert.deepEqual(stateConflict[0].evidence, [
      { label: 'shared' },
      { label: 'from-first', ref: 'r1' },
      { label: 'from-second' },
    ]);
    assert.deepEqual(stateConflict[0].unknown, ['cause', 'time', 'conflict', 'next']);

    const evidenceConflict = mergeHqAgentEvents([
      makeEvent('e', '2026-01-01T09:00:00Z', 'working', {
        evidence: [{ label: 'note', ref: 'r1' }],
      }),
      makeEvent('e', '2026-01-01T09:00:00Z', 'working', {
        evidence: [{ label: 'note', ref: 'r2' }],
      }),
    ]);
    assert.equal(evidenceConflict[0].state, 'working');
    assert.deepEqual(evidenceConflict[0].evidence, [
      { label: 'note', ref: 'r1' },
      { label: 'note', ref: 'r2' },
    ]);
    assert.deepEqual(evidenceConflict[0].unknown, ['conflict', 'next']);

    const unknownTimeConflict = mergeHqAgentEvents([
      makeEvent('u', 'unknown', 'done', { evidence: [{ label: 'a' }] }),
      makeEvent('u', 'unknown', 'failed', { evidence: [{ label: 'b' }] }),
    ]);
    assert.equal(unknownTimeConflict[0].state, 'unknown');
    assert.deepEqual(unknownTimeConflict[0].evidence, [{ label: 'a' }, { label: 'b' }]);
    assert.ok(unknownTimeConflict[0].unknown.includes('conflict'));

    const agreeing = mergeHqAgentEvents([
      makeEvent('s', '2026-01-01T09:00:00Z', 'working', {
        evidence: [{ label: 'a' }, { label: 'b' }],
        next: 'wait',
      }),
      makeEvent('s', '2026-01-01T09:00:00Z', 'working', {
        evidence: [{ label: 'b' }, { label: 'a' }],
        next: 'wait',
      }),
    ]);
    assert.equal(agreeing[0].state, 'working');
    assert.deepEqual(agreeing[0].unknown, []);
    assert.equal(agreeing[0].next, 'wait');
  });

  it('treats same-key same-time differences in task, next, source.kind, or unknown as conflicts', () => {
    const taskDiff = mergeHqAgentEvents([
      makeEvent('t', '2026-01-01T09:00:00Z', 'working', { task: 'build', next: 'wait' }),
      makeEvent('t', '2026-01-01T09:00:00Z', 'working', { task: 'deploy', next: 'wait' }),
    ]);
    assert.equal(taskDiff[0].state, 'working');
    assert.equal(taskDiff[0].next, 'wait');
    assert.deepEqual(taskDiff[0].unknown, ['conflict']);

    const nextDiff = mergeHqAgentEvents([
      makeEvent('n', '2026-01-01T09:00:00Z', 'working', { next: 'wait' }),
      makeEvent('n', '2026-01-01T09:00:00Z', 'working', { next: 'retry' }),
    ]);
    assert.equal(nextDiff[0].state, 'working');
    assert.equal(nextDiff[0].next, undefined);
    assert.deepEqual(nextDiff[0].unknown, ['conflict', 'next']);

    const sourceDiff = mergeHqAgentEvents([
      makeEvent('src', '2026-01-01T09:00:00Z', 'done', {
        source: { kind: 'measured', name: 'ci' },
        next: 'none',
      }),
      makeEvent('src', '2026-01-01T09:00:00Z', 'done', {
        source: { kind: 'self_reported', name: 'ci' },
        next: 'none',
      }),
    ]);
    assert.equal(sourceDiff[0].state, 'done');
    assert.equal(sourceDiff[0].source.kind, 'self_reported');
    assert.deepEqual(sourceDiff[0].unknown, ['conflict']);

    const stagedVsSelf = mergeHqAgentEvents([
      makeEvent('src2', '2026-01-01T09:00:00Z', 'working', {
        source: { kind: 'self_reported', name: 'ci' },
        next: 'wait',
      }),
      makeEvent('src2', '2026-01-01T09:00:00Z', 'working', {
        source: { kind: 'staged', name: 'ci' },
        next: 'wait',
      }),
    ]);
    assert.equal(stagedVsSelf[0].source.kind, 'staged');
    assert.deepEqual(stagedVsSelf[0].unknown, ['conflict']);

    const unknownDiff = mergeHqAgentEvents([
      makeEvent('unk', '2026-01-01T09:00:00Z', 'working', {
        unknown: ['a', 'b'],
        next: 'wait',
      }),
      makeEvent('unk', '2026-01-01T09:00:00Z', 'working', {
        unknown: ['b', 'c'],
        next: 'wait',
      }),
    ]);
    assert.equal(unknownDiff[0].state, 'working');
    assert.deepEqual(unknownDiff[0].unknown, ['a', 'b', 'c', 'conflict']);
  });

  it('treats unknown or evidence lists made solely of blank strings as wrong type', () => {
    const blankUnknown = readHqAgentEvent(
      validEvent({ unknown: ['', '   '], evidence: [{ label: 'ok' }] }),
      TRUSTED
    );
    assert.equal(blankUnknown.ok, true);
    if (blankUnknown.ok) {
      assert.deepEqual(blankUnknown.event.unknown, ['unknown_list']);
    }

    const blankEvidenceStrings = readHqAgentEvent(
      validEvent({ evidence: ['', '   '], unknown: [] }),
      TRUSTED
    );
    assert.equal(blankEvidenceStrings.ok, true);
    if (blankEvidenceStrings.ok) {
      assert.deepEqual(blankEvidenceStrings.event.evidence, []);
      assert.deepEqual(blankEvidenceStrings.event.unknown, ['evidence']);
    }

    const blankEvidenceLabels = readHqAgentEvent(
      validEvent({ evidence: [{ label: '' }, { label: '   ' }], unknown: [] }),
      TRUSTED
    );
    assert.equal(blankEvidenceLabels.ok, true);
    if (blankEvidenceLabels.ok) {
      assert.deepEqual(blankEvidenceLabels.event.evidence, []);
      assert.deepEqual(blankEvidenceLabels.event.unknown, ['evidence']);
    }
  });

  it('keeps valid timestamps over unknown and lets a strictly newer event replace a conflict cleanly', () => {
    const merged = mergeHqAgentEvents([
      makeEvent('x', '2026-01-01T09:00:00Z', 'failed', { evidence: [{ label: 'real' }] }),
      makeEvent('x', 'unknown', 'done', { evidence: [{ label: 'undated' }] }),
      makeEvent('y', 'unknown', 'started'),
      makeEvent('y', '2026-01-01T09:04:00Z', 'working'),
      makeEvent('z', '2026-01-01T09:01:00Z', 'started', { evidence: [{ label: 'z1' }] }),
      makeEvent('z', '2026-01-01T09:01:00Z', 'needs_approval', { evidence: [{ label: 'z2' }] }),
      makeEvent('z', '2026-01-01T09:01:00Z', 'unknown', { evidence: [{ label: 'z1' }, { label: 'z2' }] }),
      makeEvent('w', '2026-01-01T09:02:00Z', 'started', { evidence: [{ label: 'old-1' }] }),
      makeEvent('w', '2026-01-01T09:02:00Z', 'failed', { evidence: [{ label: 'old-2' }] }),
      makeEvent('w', '2026-01-01T09:03:00Z', 'working', { evidence: [{ label: 'fresh' }] }),
    ]);
    assert.deepEqual(
      merged.map((e) => [e.id, e.state, e.evidence, e.unknown]),
      [
        ['x', 'failed', [{ label: 'real' }], []],
        ['z', 'unknown', [{ label: 'z1' }, { label: 'z2' }], ['conflict', 'next']],
        ['w', 'working', [{ label: 'fresh' }], []],
        ['y', 'working', [], []],
      ]
    );
  });
});

describe('HQ_AGENT_SYMBOLS', () => {
  it('assigns every state and source a unique shape, unique glyph, and ko/en labels', () => {
    assert.deepEqual(
      Object.fromEntries(HQ_AGENT_STATES.map((s) => [s, HQ_AGENT_SYMBOLS.state[s].shape])),
      {
        started: 'hollow-circle',
        working: 'half-circle',
        failed: 'cross-in-square',
        stopped: 'hollow-square',
        needs_approval: 'two-bars',
        done: 'filled-circle-check',
        unknown: 'dashed-circle-question',
      }
    );
    assert.deepEqual(HQ_AGENT_SYMBOLS.state.stopped, {
      shape: 'hollow-square',
      glyph: '□',
      label: { ko: '멈춤', en: 'Stopped' },
    });
    for (const s of HQ_AGENT_STATES) {
      if (s === 'stopped') continue;
      assert.notEqual(HQ_AGENT_SYMBOLS.state.stopped.shape, HQ_AGENT_SYMBOLS.state[s].shape, s);
      assert.notEqual(HQ_AGENT_SYMBOLS.state.stopped.glyph, HQ_AGENT_SYMBOLS.state[s].glyph, s);
    }
    const allShapes = [
      ...HQ_AGENT_STATES.map((s) => HQ_AGENT_SYMBOLS.state[s].shape),
      ...HQ_AGENT_SOURCE_KINDS.map((k) => HQ_AGENT_SYMBOLS.source[k].shape),
    ];
    assert.equal(new Set(allShapes).size, allShapes.length);
    const allGlyphs = [
      ...HQ_AGENT_STATES.map((s) => HQ_AGENT_SYMBOLS.state[s].glyph),
      ...HQ_AGENT_SOURCE_KINDS.map((k) => HQ_AGENT_SYMBOLS.source[k].glyph),
    ];
    assert.equal(new Set(allGlyphs).size, allGlyphs.length);
    for (const s of HQ_AGENT_STATES) {
      assert.ok(HQ_AGENT_SYMBOLS.state[s].label.ko && HQ_AGENT_SYMBOLS.state[s].label.en, s);
    }
    for (const k of HQ_AGENT_SOURCE_KINDS) {
      assert.ok(HQ_AGENT_SYMBOLS.source[k].label.ko && HQ_AGENT_SYMBOLS.source[k].label.en, k);
    }
    for (const key of HQ_AGENT_UNKNOWN_KEYS) {
      assert.ok(HQ_AGENT_UNKNOWN_LABELS[key].ko && HQ_AGENT_UNKNOWN_LABELS[key].en, key);
    }
  });
});

describe('demoData', () => {
  it('passes every demo step through readHqAgentEvent as staged, includes a retry step, and keeps total near 90 seconds', () => {
    assert.equal(DEMO_STEP_COUNT, 5);
    assert.equal(DEMO_ESTIMATED_SECONDS, 90);
    for (const lang of ['en', 'ko'] as const) {
      const s1 = resolveDemoStep(1, 'pending', lang);
      const s2 = resolveDemoStep(2, 'pending', lang);
      const s3Retry = resolveDemoStep(3, 'pending', lang);
      const s4Approval = resolveDemoStep(4, 'pending', lang);
      const s5Pending = resolveDemoStep(5, 'pending', lang);
      const s5Done = resolveDemoStep(5, 'approved', lang);
      const s5Declined = resolveDemoStep(5, 'declined', lang);
      for (const rec of [s1, s2, s3Retry, s4Approval, s5Pending, s5Done, s5Declined]) {
        assert.equal(rec.event.source.kind, 'staged');
      }
      assert.equal(s1.event.state, 'started');
      assert.equal(s2.event.state, 'failed');
      assert.equal(s3Retry.key, 'retrying');
      assert.equal(s3Retry.event.state, 'working');
      assert.equal(s3Retry.event.evidence.length, 2);
      assert.equal(s4Approval.event.state, 'needs_approval');
      assert.equal(s5Pending.event.state, 'unknown');
      assert.equal(s5Pending.event.at, 'unknown');
      assert.ok(s5Pending.event.unknown.includes('time'));
      assert.ok(s5Pending.event.unknown.includes('decision'));
      assert.equal(s5Done.event.state, 'done');
      assert.equal(DEMO_COPY[lang].stepTitles[s5Done.key], lang === 'ko' ? '시연에서 승인함' : 'Approved in the demo');
      assert.ok(s5Done.event.unknown.includes('evidence'));
      assert.deepEqual(getDemoVisibleUnknowns(s5Done.event), []);
      assert.equal(
        s5Done.event.evidence[0]?.label.includes(lang === 'ko' ? '시연용 근거' : 'Demo evidence'),
        true
      );
      assert.equal(s5Declined.event.state, 'stopped');
      assert.ok(s5Declined.event.unknown.includes('after_stop'));
      const elapsedSec = (Date.parse(s5Done.event.at) - Date.parse(s1.event.at)) / 1000;
      assert.equal(elapsedSec, 90);
      assert.equal(formatDemoTime(s1.event.at), '09:00');
      assert.equal(formatDemoTime('2026-01-01T18:00:00+09:00'), '18:00');
      for (const bad of ['unknown', '', 'bad', '2026-01-01', '2026-02-30T00:00:00Z', '2026-01-01T25:00:00Z', 'not-a-real-timeTxx:yy']) {
        assert.equal(formatDemoTime(bad), '?', bad);
      }
      for (const key of HQ_AGENT_UNKNOWN_KEYS) {
        assert.equal(DEMO_COPY[lang].unknownLabels[key], HQ_AGENT_UNKNOWN_LABELS[key][lang], `${lang}:${key}`);
      }
      assert.equal(DEMO_COPY[lang].banner, lang === 'ko' ? '시연 · 가짜 자료' : 'Demo · made-up data');
      assert.equal('shortBanner' in DEMO_COPY[lang], false);
      assert.equal(DEMO_COPY[lang].wordlessToggle, lang === 'ko' ? '글 대신 기호로 보기' : 'Show icons instead of text');
    }
  });

  it('keeps demo visual marks for unreached steps, staged framing, and thumb actions in both views', () => {
    const pageSrc = readFileSync(new URL('../../src/hq/DemoPage.tsx', import.meta.url), 'utf8');
    const cssSrc = readFileSync(new URL('../../src/hq/demo.css', import.meta.url), 'utf8');

    assert.match(pageSrc, /if \(num > step\)/);
    assert.match(pageSrc, /className="is-future"/);
    assert.match(pageSrc, /<SourceShapeSvg kind="staged" size=\{18\} \/>\s*<UiIcon kind="flask" size=\{18\} \/>/);
    assert.match(pageSrc, /<span>\{t\.banner\}<\/span>/);
    assert.doesNotMatch(pageSrc, /shortBanner/);
    assert.match(pageSrc, /<UiIcon kind="thumb-up" size=\{20\} \/>/);
    assert.match(pageSrc, /<UiIcon kind="thumb-down" size=\{20\} \/>/);
    assert.doesNotMatch(pageSrc, /<StateShapeSvg state="done" size=\{20\} onDark \/>/);
    assert.doesNotMatch(pageSrc, /<StateShapeSvg state="failed" size=\{20\} \/>/);
    assert.match(pageSrc, /dateTime=\{parseHqAgentEventTime\(event\.at\) !== null \? event\.at : undefined\}/);

    assert.match(cssSrc, /\.hq-demo-card\s*\{[^}]*border:\s*3px dashed/);
    assert.match(cssSrc, /\.hq-demo-banner\s*\{[^}]*border:\s*2px dashed/);
    assert.match(cssSrc, /\.hq-demo-track li\.is-future\s*\{[^}]*border:\s*2px dashed/);
    assert.doesNotMatch(cssSrc, /\.hq-demo\.is-wordless \.hq-demo-banner\s*\{[^}]*[^-]width:\s*44px/);
  });
});
