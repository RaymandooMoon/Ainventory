import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  getOpenModalCount,
  isTopOpenModal,
  pushOpenModal,
  removeOpenModal,
  resolveTrapFocusTarget,
} from '../../src/utils/modalA11y.ts';

const el = (name: string) => ({ name, focus: () => undefined });

describe('Modal accessibility: focus trap', () => {
  const first = el('first');
  const middle = el('middle');
  const last = el('last');
  const focusables = [first, middle, last];

  it('traps the first Tab in either direction when the dialog itself has focus', () => {
    const dialog = el('dialog');
    const initial = { focusables, activeElement: dialog, activeInside: true, fallback: dialog };
    assert.equal(resolveTrapFocusTarget({ ...initial, shiftKey: true }), last);
    assert.equal(resolveTrapFocusTarget({ ...initial, shiftKey: false }), first);
  });

  it('wraps Tab from the last element to the first and Shift+Tab back', () => {
    assert.equal(resolveTrapFocusTarget({ focusables, activeElement: last, shiftKey: false, activeInside: true }), first);
    assert.equal(resolveTrapFocusTarget({ focusables, activeElement: first, shiftKey: true, activeInside: true }), last);
  });

  it('lets the browser move focus normally between inner elements', () => {
    assert.equal(resolveTrapFocusTarget({ focusables, activeElement: middle, shiftKey: false, activeInside: true }), null);
    assert.equal(resolveTrapFocusTarget({ focusables, activeElement: middle, shiftKey: true, activeInside: true }), null);
  });

  it('pulls focus back in when it escaped the dialog, or onto the dialog when nothing is focusable', () => {
    assert.equal(resolveTrapFocusTarget({ focusables, activeElement: null, shiftKey: false, activeInside: false }), first);
    assert.equal(resolveTrapFocusTarget({ focusables, activeElement: null, shiftKey: true, activeInside: false }), last);
    const dialog = el('dialog');
    assert.equal(resolveTrapFocusTarget({ focusables: [], activeElement: null, shiftKey: false, activeInside: false, fallback: dialog }), dialog);
  });
});

describe('Modal accessibility: open dialog stack', () => {
  it('lets only the topmost dialog handle Escape, and hands back on close', () => {
    const base = getOpenModalCount();
    pushOpenModal('sheet');
    pushOpenModal('confirm');
    assert.equal(isTopOpenModal('confirm'), true);
    assert.equal(isTopOpenModal('sheet'), false);
    removeOpenModal('confirm');
    assert.equal(isTopOpenModal('sheet'), true);
    pushOpenModal('sheet');
    assert.equal(getOpenModalCount(), base + 1, 're-opening does not duplicate');
    removeOpenModal('sheet');
    assert.equal(getOpenModalCount(), base);
  });
});

describe('Modal accessibility: wiring', () => {
  const MODALS = [
    'src/components/camera/LivePossessionCamera.tsx',
    'src/components/BatchGarmentUploadSheet.tsx',
    'src/components/StoreQuickCheckModal.tsx',
    'src/components/TravelPackingSheet.tsx',
    'src/components/WardrobeCareArchiveSheet.tsx',
    'src/components/GapAffiliateSheet.tsx',
    'src/components/PermissionDeniedModal.jsx',
    'src/components/common/PremiumCbtUpgradeModal.tsx',
    'src/components/ai/McpOAuthConsentModal.tsx',
    'src/components/FittingStyleOptionsModal.jsx',
    'src/components/onboarding/StarterStylePickerModal.tsx',
    'src/components/ProSubscriptionModal.tsx',
    'src/components/ResaleListingKitModal.tsx',
    'src/components/authenticity/AuthenticityGuardModal.tsx',
    'src/components/progression/AtelierMasterySheet.tsx',
    'src/components/InviteLandingOverlay.tsx',
  ];

  it('uses the shared hook in each app dialog, labelled and marked modal', () => {
    for (const file of MODALS) {
      const src = fs.readFileSync(file, 'utf8');
      assert.match(src, /useModalA11y\(\{/, `${file} uses useModalA11y`);
      assert.match(src, /aria-modal="true"/, `${file} is aria-modal`);
      assert.match(src, /aria-label(ledby)?=/, `${file} has an accessible name`);
      assert.doesNotMatch(src, /addEventListener\('keydown'/, `${file} has no separate Escape listener`);
    }
  });

  it('keeps the shared sheet stack-aware with focus return', () => {
    const src = fs.readFileSync('src/components/common/AppUI.jsx', 'utf8');
    assert.match(src, /isTopOpenModal\(modalStackId\)/);
    assert.match(src, /resolveTrapFocusTarget\(/);
    assert.match(src, /prevEl\.focus\(\)/);
    assert.match(src, /const applyExpandedState = \(next\) =>/);
  });
});
