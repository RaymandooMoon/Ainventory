// [UPM-OPS-06] A private activity snapshot is the only source of live work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boardActivityView, boardSpeechView, seoulTime, wrapSpeech, isDevBoardDto, type BoardActivity, type BoardActor } from '../../src/dev-hq/exec-slice/devLiveBoardModel.ts';
import { createInitialExecutiveAgents, stepExecutiveAutonomousLife } from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import { singleLineSpeech, speechPosition } from '../../src/dev-hq/exec-slice/execStatusChips.ts';
import { buildSuiteWalkmaskGrid } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

const now = Date.parse('2026-12-22T01:42:00Z');
const ago = (ms: number) => new Date(now - ms).toISOString();
const forge: BoardActor = {
  role: 'forge', phase: 'start', action: 'writing', label: '작성', task: '날씨 3단계', pr: 154,
  sinceIso: ago(720000), lastSeenIso: ago(0), lastDone: null,
};
const snapshot: BoardActivity = {
  writtenAtIso: ago(0), needsYouAtIso: ago(0), needsYou: [],
  actors: {
    OpenCode: forge, Gemini: forge,
    Claude: { ...forge, role: 'anchor', action: 'deploying' },
    Dot: { ...forge, role: 'mirror', action: 'reviewing' },
  },
};

test('[UPM-OPS-06] roles choose their own desks and count only fresh active engines', () => {
  const view = boardActivityView(snapshot, true, now);
  assert.equal(view.office?.['exec-cto']?.label, 'Forge ×2 · OpenCode, Gemini');
  assert.equal(view.office?.['exec-cto']?.count, 2);
  assert.equal(view.office?.['exec-aro']?.label, 'Mirror · Dot');
  assert.equal(view.office?.['exec-ceo']?.label, 'Anchor · Claude');
  assert.equal(view.office?.['exec-ceo']?.mode, 'work');
  assert.ok(view.rows.includes('Forge · OpenCode 코드 작성 중 · PR #154 날씨 3단계 · 12분째'));
  assert.ok(boardActivityView(snapshot, true, now, 'en').rows.some(row => row.includes('Writing code')));
});

test('[UPM-OPS-06] actor and board expire independently just after ten minutes', () => {
  const actors = { Gemini: { ...forge, lastSeenIso: ago(600001) }, OpenCode: { ...forge, lastSeenIso: ago(600000) } };
  const view = boardActivityView({ ...snapshot, actors }, true, now);
  assert.equal(view.office?.['exec-cto']?.count, 1);
  assert.ok(view.rows.includes('Forge · Gemini 마지막 확인 10:31'));
  const expired = boardActivityView({ ...snapshot, writtenAtIso: ago(600001), needsYou: ['검토'] }, true, now);
  assert.ok(expired.rows.every(row => !row.includes('중')));
  assert.equal(expired.office?.['exec-cto']?.mode, 'idle');
  assert.deepEqual(expired.needsYou, []);
  assert.equal(boardActivityView(null, true, now).office?.['exec-aro']?.mode, 'idle');
});

test('[UPM-OPS-06] idle shows the last result in Seoul, signed-out readers keep demo movement', () => {
  const lastDone = { label: '리뷰 끝', task: '날씨', pr: 154, atIso: ago(0), ok: true };
  const view = boardActivityView({ ...snapshot, actors: { Dot: { ...forge, phase: 'end', action: 'idle', lastDone } } }, true, now);
  assert.equal(view.rows[0], 'Forge · Dot 쉬는 중 · 마지막: 리뷰 끝 (10:42)');
  assert.equal(view.office?.['exec-cto']?.mode, 'idle');
  assert.deepEqual(boardActivityView({ ...snapshot, needsYou: ['검토'] }, false, now), { office: null, rows: [], needsYou: [] });
});

test('[UPM-OPS-06] gather, walk back to the correct desks, and stop typing when activity disappears', () => {
  const agents = createInitialExecutiveAgents(1);
  const grid = buildSuiteWalkmaskGrid();
  const step = (activity: BoardActivity | null) => {
    const { office } = boardActivityView(activity, true, now);
    const env = { boardOffice: office, weather: 'clear' as const, solarHour: 12, curtainsClosed: false, setCurtainsClosed() {}, pushLog() {} };
    for (let i = 0; i < 900; i++) stepExecutiveAutonomousLife(agents, grid, 0.05, env);
  };
  step({ ...snapshot, needsYou: ['검토'] });
  assert.ok(agents.every(a => a.seatedInBoardroom));
  step(snapshot);
  assert.ok(agents.every(a => a.activity === 'SEATED' && a.u === a.bp.seatUV.u && a.deskState === 'busy'));
  step(null);
  const clocks = agents.map(a => a.typingClock);
  step(null);
  assert.deepEqual(agents.map(a => a.typingClock), clocks);
  assert.ok(agents.every(a => a.deskState === 'clean'));
});

test('[UPM-OPS-06] reduced motion changes seats without walking or typing', () => {
  const agents = createInitialExecutiveAgents(2);
  const grid = buildSuiteWalkmaskGrid();
  for (const needsYou of [['검토'], []]) {
    const { office } = boardActivityView({ ...snapshot, needsYou }, true, now);
    stepExecutiveAutonomousLife(agents, grid, 0.05, {
      boardOffice: office, reducedMotion: true, weather: 'clear', solarHour: 12,
      curtainsClosed: false, setCurtainsClosed() {}, pushLog() {},
    });
    assert.ok(agents.every(a => a.seatedInBoardroom === Boolean(needsYou.length)));
    assert.ok(agents.every(a => a.activity !== 'WALKING' && a.typingClock === 0));
  }
});

test('[UPM-OPS-06] a fresh actor cannot keep decisions alive beyond their own ten minutes', () => {
  const pending = { ...snapshot, needsYou: ['검토'], needsYouAtIso: ago(600000) };
  assert.equal(boardActivityView(pending, true, now).office?.['exec-cto']?.mode, 'meeting');
  const expired = boardActivityView(pending, true, now + 1);
  assert.deepEqual(expired.needsYou, []);
  assert.equal(expired.office?.['exec-cto']?.mode, 'work');
  assert.deepEqual(boardActivityView({ ...pending, needsYouAtIso: null }, true, now).needsYou, []);
});

test('[UPM-OPS-06] previous Seoul dates appear on stale actors and completions', () => {
  const yesterday = '2026-12-21T14:59:00Z';
  const lastDone = { label: '작성 끝', task: '날씨', pr: null, ok: true, atIso: yesterday };
  const actors = {
    Dot: { ...forge, lastSeenIso: yesterday },
    Gemini: { ...forge, action: 'idle' as const, lastDone },
  };
  const view = boardActivityView({ ...snapshot, actors }, true, now);
  assert.equal(view.rows.length, 2);
  assert.ok(view.rows.every(row => row.includes('12/21 23:59')));
});

test('[UPM-OPS-06] malformed activity is rejected before rendering or scheduling expiry', () => {
  const board = { ok: true, generatedAtIso: ago(0), github: { repos: [] }, approvals: { items: [] }, activity: snapshot };
  assert.equal(isDevBoardDto(board), true);
  assert.equal(isDevBoardDto({ ...board, generatedAtIso: 'bad' }), false);
  for (const patch of [
    { actors: undefined }, { actors: [] }, { writtenAtIso: 'invalid' }, { needsYouAtIso: 'invalid' },
    { needsYou: [null] }, { actors: { Dot: null } },
    ...[{ sinceIso: 'no' }, { lastSeenIso: '12/21/2026' }, { lastDone: { ...forge, ok: true, atIso: 'bad' } },
      { role: 'other' }].map(fields => ({ actors: { Dot: { ...forge, ...fields } } })),
  ]) assert.equal(isDevBoardDto({ ...board, activity: { ...snapshot, ...patch } }), false);
});

test('[UPM-OPS-06] Dot reviews for Mirror and design work appears under Prism', () => {
  const activity: BoardActivity = { ...snapshot, actors: {
    Dot: snapshot.actors.Dot, Gemini: { ...forge, role: 'design', action: 'designing' },
  } };
  assert.ok(isDevBoardDto({ ok: true, generatedAtIso: ago(0), github: { repos: [] }, approvals: { items: [] }, activity }));
  const { rows } = boardActivityView(activity, true, now);
  assert.ok(rows.some(row => row.startsWith('Mirror · Dot 리뷰 중')));
  assert.ok(rows.some(row => row.startsWith('Prism · Gemini 시안 작업 중')));
});

test('[UPM-OPS-06] only real speakers lose demo talk, even after their 30 minute bubble expires', () => {
  const lines = [
    { speaker: 'Anchor', text: '오래된 소식', atIso: ago(86400000) },
    { speaker: 'Prism', text: '시안', atIso: ago(1800000) },
    { speaker: 'Anchor', text: '<b>그대로</b>', atIso: ago(1799999) },
  ] as const;
  assert.deepEqual(boardSpeechView(lines, false, now), {});
  assert.deepEqual(boardSpeechView([], true, now), {});
  const view = boardSpeechView(lines, true, now);
  assert.equal(view['exec-ceo']?.bubble, lines[2].text);
  assert.deepEqual(view['exec-ceo']?.history, [lines[2], lines[0]]);
  assert.equal(view['dept-cto-stitch']?.bubble, null);
  assert.equal(view['dept-cto-stitch']?.history.length, 1);
  assert.equal(view['exec-aro'], undefined);
  assert.equal(view['exec-cto'], undefined);
  assert.equal(boardSpeechView(lines, true, now + 1)['exec-ceo']?.bubble, null);

  const pushedOut = boardSpeechView(
    [{ speaker: 'Forge', text: '최근 작업', atIso: ago(1000) }],
    true,
    now,
    ['Anchor', 'Forge'],
  );
  assert.deepEqual(pushedOut['exec-ceo'], { history: [], bubble: null });
  assert.equal(pushedOut['exec-cto']?.bubble, '최근 작업');
  assert.equal(pushedOut['exec-aro'], undefined);
});

test('[UPM-OPS-06] two measured rows fit exactly and only overflow calls for More', () => {
  const measure = (text: string) => Array.from(text).length;
  assert.deepEqual(wrapSpeech('한글두줄', 2, measure), { rows: ['한글', '두줄'], more: false });
  assert.deepEqual(wrapSpeech('한글두줄더', 2, measure), { rows: ['한글', '두줄'], more: true });
  assert.deepEqual(wrapSpeech('A😀', 2, measure), { rows: ['A😀'], more: false });
  assert.deepEqual(wrapSpeech('한글두줄  ', 2, measure), { rows: ['한글', '두줄'], more: false });
  assert.deepEqual(wrapSpeech('한글 두줄', 2, measure), { rows: ['한글', '두줄'], more: false });
  assert.deepEqual(wrapSpeech('첫째\n둘째\n셋째', 4, measure), { rows: ['첫째', '둘째'], more: true });
});

test('[UPM-OPS-06] malformed lines are rejected and phone bubbles clamp, shrink, or hide without covering faces', () => {
  const line = { speaker: 'Forge' as const, text: '소식', atIso: ago(0) };
  const anchorLine = { speaker: 'Anchor' as const, text: '첫 줄\n' + '가'.repeat(160), atIso: ago(0) };
  const board = { ok: true, generatedAtIso: ago(0), github: { repos: [] }, approvals: { items: [] } };
  assert.equal(isDevBoardDto({ ...board, lines: [line, anchorLine], speakersWithLines: ['Anchor', 'Forge'] }), true);
  for (const lines of [
    null,
    Array.from({ length: 41 }, () => line),
    [{ ...line, speaker: 'Unknown' }],
    [{ ...line, text: '   ' }],
    [{ ...line, text: '가'.repeat(141) }],
    [{ ...line, atIso: '2026-02-30T00:00:00Z' }],
    [{ ...line, task: '나'.repeat(61) }],
  ]) assert.equal(isDevBoardDto({ ...board, lines }), false);
  assert.equal(isDevBoardDto({ ...board, speakersWithLines: ['Unknown'] }), false);
  assert.equal(seoulTime(ago(0), now), '10:42');
  assert.equal(seoulTime('2026-12-21T14:59:00Z', now), '12/21 23:59');
  const left = speechPosition(12, 200, 180, 48, 390, []);
  assert.equal(left?.x, 4);
  const right = speechPosition(385, 200, 180, 48, 390, []);
  assert.equal(right && right.x + right.w, 386);
  const face = { x: 180, y: 160, w: 30, h: 30 };
  const lifted = speechPosition(195, 200, 180, 48, 390, [face]);
  assert.ok(lifted && lifted.y + lifted.h <= face.y - 4);
  const highFace = { x: 180, y: 42, w: 30, h: 30 };
  assert.equal(speechPosition(195, 80, 180, 48, 390, [highFace]), null);
  const compact = speechPosition(195, 80, 180, 32, 390, [highFace]);
  assert.ok(compact && compact.y + compact.h <= highFace.y - 4);
  assert.equal(speechPosition(195, 80, 180, 32, 390, [{ x: 180, y: 20, w: 30, h: 30 }]), null);
  assert.equal(singleLineSpeech('첫째 줄\n둘째 줄', 5, text => Array.from(text).length), '첫째 줄…');
});
