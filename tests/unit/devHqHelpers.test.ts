import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { describeStoredCommand } from '../../src/dev-hq/chairmanCommandResult.ts';
import {
  CHAIRMAN_DIRECTIVE_MAX_LENGTH,
  createHqRequestGate,
  focusActorFromDialogue,
  getCommandStatusPresentation,
  getDirectiveBadgeMeta,
  getHudModeToggleState,
  getRunningRunsLabel,
  getWorkflowRunBadgeMeta,
  isLatestRequestSeq,
  nextRequestSeq,
} from '../../src/dev-hq/devHqHelpers.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('[UPM-OPS-05] Dev HQ UI helpers and layout guards', () => {
  it('marks older fetchHqState requests stale once a newer request starts', () => {
    const requestSeqRef = { current: 0 };
    const unauthSeq = nextRequestSeq(requestSeqRef);
    const chairmanSeq = nextRequestSeq(requestSeqRef);
    assert.equal(isLatestRequestSeq(requestSeqRef, unauthSeq), false);
    assert.equal(isLatestRequestSeq(requestSeqRef, chairmanSeq), true);
  });

  it('keeps a chairman sign-in safe from the public poll before, during and after it', () => {
    const gate = createHqRequestGate();
    const pollBefore = gate.begin('poll');
    assert.equal(pollBefore, 1);
    const login = gate.begin('login');
    assert.ok(login !== null);
    // The poll that was already out may no longer paint, and the next ones do not start.
    assert.equal(gate.isCurrent(1), false);
    assert.equal(gate.begin('poll'), null);
    gate.end(1);
    assert.equal(gate.begin('poll'), null, 'an older poll ending does not release the sign-in');
    assert.equal(gate.isCurrent(login), true);
    gate.end(login);
    const pollAfter = gate.begin('poll');
    assert.ok(pollAfter !== null);
    assert.equal(gate.isCurrent(pollAfter), true);
  });

  it('labels every CI conclusion with the reading the summary counts', () => {
    const badge = (status: string, conclusion: string | null) =>
      getWorkflowRunBadgeMeta({ status, conclusion }, true);
    for (const conclusion of ['failure', 'timed_out', 'startup_failure', 'action_required']) {
      assert.deepEqual(badge('completed', conclusion), { badgeKind: 'is-error', badgeText: '실패' });
    }
    assert.deepEqual(badge('completed', 'success'), { badgeKind: 'is-ok', badgeText: '성공' });
    assert.deepEqual(badge('completed', 'cancelled'), { badgeKind: 'is-muted', badgeText: '취소됨' });
    assert.deepEqual(badge('completed', 'skipped'), { badgeKind: 'is-muted', badgeText: '건너뜀' });
    assert.deepEqual(badge('completed', null), { badgeKind: 'is-muted', badgeText: '결과 미확인' });
    assert.deepEqual(badge('queued', null), { badgeKind: 'is-running', badgeText: '진행 중' });
  });

  it('names the number of CI runs that were really read', () => {
    assert.equal(getRunningRunsLabel(1, 5, true), '최근 5건 중 진행 1');
    assert.equal(getRunningRunsLabel(1, 5, false), 'Running 1 (latest 5)');
    assert.equal(getRunningRunsLabel(null, null, true), '진행 –');
    assert.equal(getRunningRunsLabel(2, undefined, false), 'Running 2');
  });

  it('tells "stored" and "the mail did not go" apart and shows neither in green', () => {
    for (const emailStatus of ['failed', 'not_configured'] as const) {
      const result = describeStoredCommand({ emailStatus }, true, true);
      assert.equal(result.message, '지시를 저장했어요.');
      assert.match(String(result.mailProblem), /메일/);
      assert.deepEqual(getCommandStatusPresentation(result), {
        className: 'devhq-stored-text',
        role: 'status',
      });
    }
    assert.match(
      String(describeStoredCommand({ emailStatus: 'not_configured' }, true, false).mailProblem),
      /isn't set up/
    );

    const sent = describeStoredCommand({ emailStatus: 'sent' }, true, true);
    assert.equal(sent.mailProblem, null);
    assert.equal(sent.message, '지시를 저장했어요 (메일 서비스가 접수함).');
    assert.equal(getCommandStatusPresentation(sent).className, 'devhq-ok-text');

    const unrecorded = describeStoredCommand({ emailStatus: 'sent', emailStatusRecorded: false }, true, true);
    assert.equal(unrecorded.mailProblem, '메일 결과를 기록하지 못했어요.');
    // Asked for a mail and got no word about it: say so instead of "not requested".
    assert.ok(describeStoredCommand({}, true, true).mailProblem);
    assert.equal(describeStoredCommand({ emailStatus: 'not_requested' }, false, true).mailProblem, null);
  });

  it('distinguishes approved_pending_token and dispatching from pending directive badges', () => {
    assert.deepEqual(getDirectiveBadgeMeta('approved_pending_token', false, true), {
      badgeKind: 'is-muted',
      statusLabel: '승인됨 · 토큰 대기',
    });
    assert.deepEqual(getDirectiveBadgeMeta('approved_pending_token', false, false), {
      badgeKind: 'is-muted',
      statusLabel: 'Approved · token pending',
    });
    assert.deepEqual(getDirectiveBadgeMeta('dispatching', false, true), {
      badgeKind: 'is-running',
      statusLabel: '실행 요청 중',
    });
    assert.deepEqual(getDirectiveBadgeMeta('dispatching', false, false), {
      badgeKind: 'is-running',
      statusLabel: 'Dispatching',
    });
    assert.deepEqual(getDirectiveBadgeMeta('pending', false, true), {
      badgeKind: 'is-muted',
      statusLabel: '대기',
    });
  });

  it('focuses matched actors from AIN Talk dialogue and ignores unknown IDs', () => {
    const focused: string[] = [];
    const actors = [{ id: 'exec-ceo' }, { id: 'exec-aro' }];
    assert.equal(
      focusActorFromDialogue(actors, 'exec-aro', (id) => focused.push(id)),
      true
    );
    assert.equal(
      focusActorFromDialogue(actors, 'missing-actor', (id) => focused.push(id)),
      false
    );
    assert.deepEqual(focused, ['exec-aro']);
  });

  it('presents failed chairman commands as alert errors and enforces 500-char limit', () => {
    assert.equal(CHAIRMAN_DIRECTIVE_MAX_LENGTH, 500);
    assert.deepEqual(getCommandStatusPresentation({ ok: false, message: '실패' }), {
      className: 'devhq-error-text',
      role: 'alert',
    });
    assert.deepEqual(getCommandStatusPresentation({ ok: true, message: '완료' }), {
      className: 'devhq-ok-text',
      role: 'status',
    });
  });

  it('lifts the AIN Talk FAB above the roster strip and classic bottom dock', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'src', 'dev-hq', 'devHq.css'), 'utf8');
    assert.match(
      css,
      /\.devhq-aintalk-fab\s*\{[^}]*bottom:\s*calc\(56px \+ env\(safe-area-inset-bottom, 0px\)\)/
    );
    assert.match(
      css,
      /\.devhq-shell:has\(\.devhq-bottom-dock\)\s+\.devhq-aintalk-fab\s*\{[^}]*bottom:\s*calc\(176px \+ env\(safe-area-inset-bottom, 0px\)\)/
    );
  });

  it('disables hudMode toggle and reports spatial mode when clay-diorama skin is active', () => {
    const pixel = getHudModeToggleState('pixel-tycoon', 'classic', true);
    assert.equal(pixel.disabled, false);
    assert.equal(pixel.effectiveMode, 'classic');
    assert.equal(pixel.title, undefined);

    const clayKo = getHudModeToggleState('clay-diorama', 'classic', true);
    assert.equal(clayKo.disabled, true);
    assert.equal(clayKo.effectiveMode, 'spatial');
    assert.match(String(clayKo.title), /고정해요/);
    assert.match(String(clayKo.classicAriaLabel), /클래식/);

    const clayEn = getHudModeToggleState('clay-diorama', 'classic', false);
    assert.equal(clayEn.disabled, true);
    assert.equal(clayEn.effectiveMode, 'spatial');
    assert.match(String(clayEn.title), /Game HUD/);
  });
});
