import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CHAIRMAN_DIRECTIVE_MAX_LENGTH,
  focusActorFromDialogue,
  getCommandStatusPresentation,
  getDirectiveBadgeMeta,
  getHudModeToggleState,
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
