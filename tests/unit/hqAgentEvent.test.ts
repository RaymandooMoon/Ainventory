// Unit tests for v1 HQ agent event format and demo staged events
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  HQ_AGENT_SOURCE_KINDS,
  HQ_AGENT_STATES,
  HQ_AGENT_SYMBOLS,
  mergeHqAgentEvents,
  readHqAgentEvent,
} from '../../src/shared/hqAgentEvent.ts';
import type { HqAgentEvent } from '../../src/shared/hqAgentEvent.ts';
import { DEMO_COPY, formatDemoTime, resolveDemoStep } from '../../src/hq/demoData.ts';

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
    ...overrides,
  };
}

describe('readHqAgentEvent', () => {
  it('accepts a valid v1 event and preserves optional ref and next fields', () => {
    const res = readHqAgentEvent(
      validEvent({
        state: 'done',
        evidence: [{ label: 'Unit check passed', ref: 'run-1' }, { label: 'Manual note' }],
        next: 'none',
      })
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
    const measuredEmpty = readHqAgentEvent(validEvent({ state: 'done', source: { kind: 'measured', name: 'runner' }, evidence: [] }));
    assert.equal(measuredEmpty.ok, true);
    if (measuredEmpty.ok) {
      assert.equal(measuredEmpty.event.state, 'done');
      assert.ok(measuredEmpty.event.unknown.includes('evidence'));
    }

    for (const kind of ['self_reported', 'staged', 'not_connected'] as const) {
      const res = readHqAgentEvent(
        validEvent({
          state: 'done',
          source: { kind, name: 'helper' },
          evidence: [{ label: 'note' }],
        })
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
      })
    );
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.event.state, 'done');
      assert.ok(!verified.event.unknown.includes('evidence'));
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
    assert.deepEqual(sparse.event.unknown, ['time', 'source', 'task']);
  });

  it('drops invalid evidence items and unrecognised next values while flagging unknown', () => {
    const res = readHqAgentEvent(
      validEvent({
        evidence: [{ label: 'good' }, { label: '' }, 'bad-item'],
        next: 'ship_it',
        unknown: ['cause', 'cause', ''],
      })
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(res.event.evidence, [{ label: 'good' }]);
    assert.equal(res.event.next, undefined);
    assert.deepEqual(res.event.unknown, ['cause', 'evidence', 'next']);
  });

  it('flags non-array evidence as unknown', () => {
    const res = readHqAgentEvent(validEvent({ evidence: 'not-a-list' }));
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(res.event.evidence, []);
    assert.ok(res.event.unknown.includes('evidence'));
  });
});

describe('mergeHqAgentEvents', () => {
  const makeEvent = (id: string, at: string, state: HqAgentEvent['state']): HqAgentEvent => ({
    v: 1,
    id,
    at,
    source: { kind: 'staged', name: 'sample' },
    task: 't',
    state,
    evidence: [],
    unknown: [],
  });

  it('deduplicates by id keeping the newest valid timestamp and sorts ascending by time', () => {
    const input = [
      makeEvent('b', '2026-01-01T09:05:00Z', 'working'),
      makeEvent('a', '2026-01-01T09:01:00Z', 'started'),
      makeEvent('b', '2026-01-01T09:02:00Z', 'started'),
      makeEvent('a', '2026-01-01T09:03:00Z', 'failed'),
      makeEvent('c', 'unknown', 'unknown'),
    ];
    const snapshot = JSON.stringify(input);
    const merged = mergeHqAgentEvents(input);
    assert.equal(JSON.stringify(input), snapshot, 'input must not mutate');
    assert.deepEqual(
      merged.map((e) => [e.id, e.at, e.state]),
      [
        ['a', '2026-01-01T09:03:00Z', 'failed'],
        ['b', '2026-01-01T09:05:00Z', 'working'],
        ['c', 'unknown', 'unknown'],
      ]
    );
  });

  it('prefers a valid timestamp over unknown and keeps later entry on ties', () => {
    const merged = mergeHqAgentEvents([
      makeEvent('x', '2026-01-01T09:00:00Z', 'failed'),
      makeEvent('x', 'unknown', 'done'),
      makeEvent('y', 'unknown', 'started'),
      makeEvent('y', '2026-01-01T09:04:00Z', 'working'),
      makeEvent('z', '2026-01-01T09:01:00Z', 'started'),
      makeEvent('z', '2026-01-01T09:01:00Z', 'needs_approval'),
    ]);
    assert.deepEqual(
      merged.map((e) => [e.id, e.state]),
      [
        ['x', 'failed'],
        ['z', 'needs_approval'],
        ['y', 'working'],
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
  });
});

describe('demoData', () => {
  it('passes every demo step through readHqAgentEvent with expected states and staged unknowns', () => {
    for (const lang of ['en', 'ko'] as const) {
      const s1 = resolveDemoStep(1, 'pending', lang);
      const s2 = resolveDemoStep(2, 'pending', lang);
      const s3 = resolveDemoStep(3, 'pending', lang);
      const s4Done = resolveDemoStep(4, 'approved', lang);
      const s4Declined = resolveDemoStep(4, 'declined', lang);
      assert.equal(s1.event.state, 'started');
      assert.equal(s2.event.state, 'failed');
      assert.equal(s3.event.state, 'needs_approval');
      assert.equal(s4Done.event.state, 'done');
      assert.ok(s4Done.event.unknown.includes('evidence'));
      assert.equal(s4Declined.event.state, 'stopped');
      assert.ok(s4Declined.event.unknown.includes('after_stop'));
      assert.equal(formatDemoTime(s1.event.at), '09:00');
      assert.equal(DEMO_COPY[lang].banner, lang === 'ko' ? '시연 · 가짜 자료' : 'Demo · made-up data');
    }
  });
});
