import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  GARMENT_DRAFT_TTL_MS,
  buildDraftSummaryTitle,
  clearGarmentDraft,
  getGarmentDraftSync,
  hasMeaningfulGarmentDraft,
  loadGarmentDraft,
  normalizeDraftScopeKey,
  saveGarmentDraft,
  type GarmentRegistrationDraft,
} from '../../src/services/garmentDraftStore.ts';

const ROOT = process.cwd();

describe('Garment Registration In-Progress Draft Persistence & Scroll-Dismiss Guard', () => {
  it('ignores empty initial form states so fresh (+) opens cleanly on mode chooser', () => {
    const scope = 'user_empty_test';
    clearGarmentDraft(scope);

    const emptyExisting: GarmentRegistrationDraft = {
      version: 1,
      scopeKey: scope,
      entryMode: 'existing',
      updatedAt: Date.now(),
      existing: {
        step: 0,
        name: '',
        brand: '',
        frontPreview: null,
        category: 'bottom',
        colorName: '차콜',
      },
    };
    assert.equal(hasMeaningfulGarmentDraft(emptyExisting), false);
    saveGarmentDraft(emptyExisting);
    assert.equal(getGarmentDraftSync(scope), null);

    const emptyOfficial: GarmentRegistrationDraft = {
      version: 1,
      scopeKey: scope,
      entryMode: 'new_acquisition',
      updatedAt: Date.now(),
      newAcquisition: {
        channel: 'offline',
        onlineInputMode: 'url',
        productUrl: '   ',
        manualQuery: '',
        screenshots: { main: null, back: null, size: null, care: null },
      },
    };
    assert.equal(hasMeaningfulGarmentDraft(emptyOfficial), false);
    saveGarmentDraft(emptyOfficial);
    assert.equal(getGarmentDraftSync(scope), null);
  });

  it('persists, resumes, summarizes, isolates by scope, expires after TTL, and clears both live-camera and official drafts', async () => {
    const scopeA = 'closet_user_a';
    const scopeB = 'closet_user_b';
    clearGarmentDraft(scopeA);
    clearGarmentDraft(scopeB);

    const now = Date.now();
    const existingDraft: GarmentRegistrationDraft = {
      version: 1,
      scopeKey: scopeA,
      entryMode: 'existing',
      updatedAt: now,
      existing: {
        step: 1,
        captureProofToken: 'pop1.sample-token',
        frontPreview: 'data:image/jpeg;base64,/9j/4AAQ',
        brand: 'COS',
        name: '울 더블 브레스티드 코트',
        category: 'outer',
        size: 'L',
        dirtyFields: ['name', 'brand'],
      },
    };

    assert.equal(hasMeaningfulGarmentDraft(existingDraft), true);
    saveGarmentDraft(existingDraft);

    // Instant sync resume on scopeA; isolated from scopeB
    const resumedA = getGarmentDraftSync(scopeA, now + 1000);
    assert.ok(resumedA);
    assert.equal(resumedA.entryMode, 'existing');
    assert.equal(resumedA.existing?.name, '울 더블 브레스티드 코트');
    assert.equal(resumedA.existing?.captureProofToken, 'pop1.sample-token');
    assert.equal(getGarmentDraftSync(scopeB, now + 1000), null);
    assert.equal(buildDraftSummaryTitle(resumedA, 'ko'), 'COS · 울 더블 브레스티드 코트');

    // Photo-only live camera draft summary
    const photoOnlyDraft: GarmentRegistrationDraft = {
      version: 1,
      scopeKey: scopeA,
      entryMode: 'existing',
      updatedAt: now,
      existing: {
        step: 0,
        frontPreview: 'data:image/jpeg;base64,/9j/front',
        backPreview: 'data:image/jpeg;base64,/9j/back',
      },
    };
    assert.equal(buildDraftSummaryTitle(photoOnlyDraft, 'ko'), '라이브 촬영 사진 2장 임시 저장됨');
    assert.equal(buildDraftSummaryTitle(photoOnlyDraft, 'en'), 'Live camera draft (2 photos)');

    // Official lookup draft on scopeB
    const officialDraft: GarmentRegistrationDraft = {
      version: 1,
      scopeKey: scopeB,
      entryMode: 'new_acquisition',
      updatedAt: now,
      newAcquisition: {
        channel: 'online',
        onlineInputMode: 'url',
        productUrl: 'https://www.musinsa.com/products/123456',
        lookupToken: 'tok_official_1',
        snapshot: { brand: 'Lemaire', name: 'Belted Wool Trousers' },
        selectedSize: '48',
        saveTarget: 'closet',
        proofMode: 'receipt',
        receiptImageData: 'data:image/jpeg;base64,/9j/receipt',
      },
    };
    saveGarmentDraft(officialDraft);
    const loadedB = await loadGarmentDraft(scopeB, now + 2000);
    assert.ok(loadedB);
    assert.equal(loadedB.entryMode, 'new_acquisition');
    assert.equal(loadedB.newAcquisition?.selectedSize, '48');
    assert.equal(buildDraftSummaryTitle(loadedB, 'en'), 'Lemaire · Belted Wool Trousers');

    // TTL expiration clears stale draft automatically
    assert.equal(getGarmentDraftSync(scopeA, now + GARMENT_DRAFT_TTL_MS + 1000), null);

    // Explicit clear removes scopeB immediately
    clearGarmentDraft(scopeB);
    assert.equal(getGarmentDraftSync(scopeB, now + 2000), null);
    assert.equal(normalizeDraftScopeKey('  '), 'default');
  });

  it('guards ResponsiveSheetModal against accidental body scroll-dismiss while registering and wires resume/discard UI in AddGarmentModal & NewAcquisitionWizard', () => {
    const appUiSrc = fs.readFileSync(path.join(ROOT, 'src/components/common/AppUI.jsx'), 'utf8');
    assert.match(appUiSrc, /dragDismissFromHandleOnly = false/);
    assert.match(appUiSrc, /if \(!fromHandle && dragDismissFromHandleOnlyRef\.current\) return;/);

    const addModalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/AddGarmentModal.jsx'),
      'utf8'
    );
    assert.match(addModalSrc, /dragDismissFromHandleOnly=\{entryMode !== 'choose'\}/);
    assert.match(addModalSrc, /data-garment-draft-resume-banner="true"/);
    assert.match(addModalSrc, /data-garment-draft-resume-card="true"/);
    assert.match(addModalSrc, /data-garment-draft-discard="true"/);
    assert.match(addModalSrc, /clearGarmentDraft\(draftScopeKey\)/);
    assert.match(addModalSrc, /작성하던 옷 정보를 불러왔어요/);
    assert.match(addModalSrc, /Resumed your in-progress item/);

    const wizardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/NewAcquisitionWizard.jsx'),
      'utf8'
    );
    assert.match(wizardSrc, /initialDraft = null/);
    assert.match(wizardSrc, /onDraftChangeRef\.current\?\.\(/);
  });
});
