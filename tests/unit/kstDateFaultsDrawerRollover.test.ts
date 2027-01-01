import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getSeoulTodayIso } from '../../src/shared/garmentLifePolicy.js';
import {
  applyCalendarTodayChange,
  flushDeferredCalendarRollover,
  getMsUntilNextKstMidnight,
} from '../../src/shared/kstDateTime.js';

function buildDrawerSessionKey(closetKey: string, selectedDate: string, entryId: string | null) {
  return `${closetKey}::${selectedDate}::${entryId ?? 'auto'}::`;
}

function createCalendarSessionSimulator(initial: {
  todayStr: string;
  cursorDate: string;
  selectedDate: string;
  editorOpen: boolean;
  claimedDates: string[];
}) {
  let state = {
    todayStr: initial.todayStr,
    cursorDate: initial.cursorDate,
    selectedDate: initial.selectedDate,
    pendingRollover: null as { fromToday: string; toToday: string } | null,
    editorOpen: initial.editorOpen,
  };
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const claimedDates = initial.claimedDates;

  const syncToday = () => {
    const nextToday = getSeoulTodayIso(Date.now());
    const next = applyCalendarTodayChange({
      todayStr: state.todayStr,
      cursorDate: state.cursorDate,
      selectedDate: state.selectedDate,
      pendingRollover: state.pendingRollover,
      nextToday,
      editorOpen: state.editorOpen,
    });
    state = { ...state, ...next };
  };

  const scheduleNextMidnight = () => {
    if (timerId !== null) clearTimeout(timerId);
    const delayMs = getMsUntilNextKstMidnight(Date.now()) + 50;
    timerId = setTimeout(() => {
      syncToday();
      scheduleNextMidnight();
    }, delayMs);
  };

  return {
    start() {
      scheduleNextMidnight();
    },
    stop() {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    },
    getState() {
      return {
        ...state,
        attendanceClaimedToday: claimedDates.includes(state.todayStr),
        sessionKey: buildDrawerSessionKey('sample', state.selectedDate, 'new'),
      };
    },
    changeDateWhileOpen(nextDate: string) {
      state = {
        ...state,
        selectedDate: nextDate,
        cursorDate: nextDate,
        pendingRollover: null,
      };
    },
    closeEditor() {
      const flushed = flushDeferredCalendarRollover({
        cursorDate: state.cursorDate,
        selectedDate: state.selectedDate,
        pendingRollover: state.pendingRollover,
      });
      state = {
        ...state,
        editorOpen: false,
        cursorDate: flushed.cursorDate,
        selectedDate: flushed.selectedDate,
        pendingRollover: flushed.pendingRollover,
      };
    },
  };
}

describe('calendar midnight rollover with an open editing drawer', () => {
  it('keeps selectedDate and drawer sessionKey across KST midnight, enables attendance, and rolls over on close', (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'), // 2026-12-31 23:59 KST
    });

    const sim = createCalendarSessionSimulator({
      todayStr: getSeoulTodayIso(Date.now()),
      cursorDate: '2026-12-31',
      selectedDate: '2026-12-31',
      editorOpen: true,
      claimedDates: ['2026-12-31'],
    });
    sim.start();
    const before = sim.getState();
    assert.equal(before.todayStr, '2026-12-31');
    assert.equal(before.selectedDate, '2026-12-31');
    assert.equal(before.attendanceClaimedToday, true);

    t.mock.timers.tick(60_050); // 2027-01-01 00:00:00.050 KST
    const atMidnight = sim.getState();
    assert.equal(atMidnight.todayStr, '2027-01-01');
    assert.equal(atMidnight.attendanceClaimedToday, false);
    assert.equal(atMidnight.selectedDate, '2026-12-31');
    assert.equal(atMidnight.cursorDate, '2026-12-31');
    assert.equal(atMidnight.sessionKey, before.sessionKey);

    // 2027-01-01 08:59 KST and 09:00 KST keep the open drawer session intact.
    t.mock.timers.setTime(Date.parse('2026-12-31T23:59:00.000Z'));
    assert.equal(sim.getState().sessionKey, before.sessionKey);
    t.mock.timers.setTime(Date.parse('2027-01-01T00:00:00.000Z'));
    assert.equal(sim.getState().sessionKey, before.sessionKey);

    sim.closeEditor();
    const afterClose = sim.getState();
    assert.equal(afterClose.todayStr, '2027-01-01');
    assert.equal(afterClose.selectedDate, '2027-01-01');
    assert.equal(afterClose.cursorDate, '2027-01-01');
    assert.equal(afterClose.pendingRollover, null);
    sim.stop();
  });

  it('preserves a date chosen by the user while the drawer stays open after midnight', (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    const sim = createCalendarSessionSimulator({
      todayStr: '2026-12-31',
      cursorDate: '2026-12-31',
      selectedDate: '2026-12-31',
      editorOpen: true,
      claimedDates: ['2026-12-31'],
    });
    sim.start();
    t.mock.timers.tick(60_050);

    // Choosing another date (even stepping away and back to 2026-12-31) clears deferred rollover.
    sim.changeDateWhileOpen('2026-12-30');
    sim.closeEditor();
    assert.equal(sim.getState().selectedDate, '2026-12-30');
    assert.equal(sim.getState().cursorDate, '2026-12-30');
    assert.equal(sim.getState().todayStr, '2027-01-01');

    const simBack = createCalendarSessionSimulator({
      todayStr: '2026-12-31',
      cursorDate: '2026-12-31',
      selectedDate: '2026-12-31',
      editorOpen: true,
      claimedDates: ['2026-12-31'],
    });
    simBack.start();
    t.mock.timers.tick(60_050);
    simBack.changeDateWhileOpen('2027-01-01');
    simBack.changeDateWhileOpen('2026-12-31');
    simBack.closeEditor();
    assert.equal(simBack.getState().selectedDate, '2026-12-31');
    assert.equal(simBack.getState().cursorDate, '2026-12-31');
    sim.stop();
    simBack.stop();
  });

  it('defers across two midnights and preserves past dates even after close', (t) => {
    t.mock.timers.enable({
      apis: ['Date', 'setTimeout'],
      now: Date.parse('2026-12-31T14:59:00.000Z'),
    });

    const sim = createCalendarSessionSimulator({
      todayStr: '2026-12-31',
      cursorDate: '2026-12-31',
      selectedDate: '2026-12-31',
      editorOpen: true,
      claimedDates: ['2026-12-31'],
    });
    sim.start();
    t.mock.timers.tick(60_050); // 2027-01-01 00:00:00.050 KST
    t.mock.timers.tick(86_400_000); // 2027-01-02 00:00:00.050 KST
    assert.equal(sim.getState().todayStr, '2027-01-02');
    assert.equal(sim.getState().selectedDate, '2026-12-31');
    sim.closeEditor();
    assert.equal(sim.getState().selectedDate, '2027-01-02');
    assert.equal(sim.getState().cursorDate, '2027-01-02');
    sim.stop();

    const pastAfterClose = applyCalendarTodayChange({
      todayStr: '2026-12-31',
      cursorDate: '2026-12-15',
      selectedDate: '2026-12-15',
      pendingRollover: null,
      nextToday: '2027-01-01',
      editorOpen: false,
    });
    assert.equal(pastAfterClose.todayStr, '2027-01-01');
    assert.equal(pastAfterClose.selectedDate, '2026-12-15');
    assert.equal(pastAfterClose.cursorDate, '2026-12-15');
    assert.equal(pastAfterClose.pendingRollover, null);
  });
});
