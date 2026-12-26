import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildGarmentRegistrationStepperState } from '../../src/utils/garmentRegistrationStepper.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('AddGarmentModal registration faults', () => {
  it('renders the step 0 save button only when category is set', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    assert.match(modalSrc, /\{category && \(\s*<button[^>]*data-step0-save-btn="true"/);
  });

  it('invalidates photo analysis on front/back pick and live capture, not on tags', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    const pickBlock = modalSrc.slice(
      modalSrc.indexOf('const handlePickPhoto ='),
      modalSrc.indexOf('const triggerWebLookup =')
    );
    assert.match(pickBlock, /if \(slot === 'front'\) \{\s*invalidatePhotoAnalysis\(\);/);
    assert.match(pickBlock, /else if \(slot === 'back'\) \{\s*invalidatePhotoAnalysis\(\);/);
    assert.doesNotMatch(pickBlock, /else if \(slot === 'tag'\) \{\s*invalidatePhotoAnalysis\(\);/);
    assert.doesNotMatch(pickBlock, /else if \(slot === 'care_label'\) \{\s*invalidatePhotoAnalysis\(\);/);
    assert.match(modalSrc, /onCaptured=\{\(result\) => \{\s*invalidatePhotoAnalysis\(\);/);
  });

  it('guards studio refinement and idle preview spinner against stale runs', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    const studioBlock = modalSrc.slice(
      modalSrc.indexOf('const handleRunStudioRefinement ='),
      modalSrc.indexOf('const applyOfficialMatchFields =')
    );
    assert.match(studioBlock, /const photoSeq = photoSeqRef\.current;/);
    assert.equal((studioBlock.match(/photoSeqRef\.current !== photoSeq\) return;/g) || []).length, 2);
    assert.match(studioBlock, /if \(mountedRef\.current && photoSeqRef\.current === photoSeq\)/);

    const bannerSrc = readRepoFile('src/components/GarmentRegistrationBanner.jsx');
    assert.match(
      bannerSrc,
      /currentStatus === 'processing_local' \|\|\s*\(analysisStatus === 'analyzing' &&\s*currentStatus === 'idle' &&\s*\(isFront \|\| Boolean\(backOriginal\)\)\)/
    );
  });

  it('clears official photo state before apiFetch and guards stale lookup results', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    const lookupBlock = modalSrc.slice(
      modalSrc.indexOf('const triggerWebLookup ='),
      modalSrc.indexOf('const handleLabelBrandDbSearch =')
    );
    const apiIdx = lookupBlock.indexOf("apiFetch('/garments/web-lookup'");
    assert.ok(apiIdx > 0);
    const beforeApi = lookupBlock.slice(0, apiIdx);
    assert.match(beforeApi, /const seq = \+\+webLookupSeqRef\.current;/);
    assert.match(beforeApi, /setWebMatch\(null\);/);
    assert.match(beforeApi, /setOfficialImageCutout\(null\);/);
    assert.match(beforeApi, /setUsingOfficialPhoto\(false\);/);
    const afterApi = lookupBlock.slice(apiIdx);
    assert.equal((afterApi.match(/seq !== webLookupSeqRef\.current\) return null;/g) || []).length, 4);
    assert.match(
      lookupBlock,
      /catch \{\s*if \(!mountedRef\.current \|\| seq !== webLookupSeqRef\.current\) return null;\s*setWebLookupStatus\('idle'\);/
    );
  });

  it('sets analysis note on empty analysis response and avoids immediate-save stepper text', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    assert.match(
      modalSrc,
      /if \(!a\) \{\s*setAnalysisStatus\('fallback'\);\s*setAnalysisNote\(sanitizeAnalysisErrorMessage\('', '', lang\)\);\s*return;\s*\}/
    );

    const ko = buildGarmentRegistrationStepperState({ hasFront: true, hasBack: false, lang: 'ko' });
    assert.equal(ko.missingRequirementText.includes('바로 저장'), false);
    const en = buildGarmentRegistrationStepperState({ hasFront: true, hasBack: false, lang: 'en' });
    assert.equal(en.missingRequirementText.includes('Save now'), false);
  });

  it('treats rarityFilter as active filter and uses hasActiveFilterOrSearch for empty state', () => {
    const wardrobeSrc = readRepoFile('src/components/WardrobeView.jsx');
    assert.match(
      wardrobeSrc,
      /const hasActiveFilterOrSearch =\s*activeCategory !== 'all' \|\|\s*activeSubPart !== 'all' \|\|\s*rarityFilter !== 'all' \|\|\s*ownerFilter !== 'all' \|\|\s*searchQuery\.trim\(\)\.length > 0;/
    );
    assert.match(
      wardrobeSrc,
      /\{hasActiveFilterOrSearch\s*\?\s*tx\(lang, '검색 조건에 맞는 의류가 없습니다', 'No matching items found'\)/
    );
  });

  it('passes wishlistClosetKey to AddGarmentModal in WardrobeView and App', () => {
    const wardrobeSrc = readRepoFile('src/components/WardrobeView.jsx');
    assert.match(wardrobeSrc, /\bwishlistClosetKey = null,/);
    assert.doesNotMatch(wardrobeSrc, /_wishlistClosetKey/);
    const wardrobeModalIdx = wardrobeSrc.indexOf('<AddGarmentModal');
    assert.ok(wardrobeModalIdx >= 0);
    const wardrobeModal = wardrobeSrc.slice(wardrobeModalIdx, wardrobeSrc.indexOf('/>', wardrobeModalIdx));
    assert.match(wardrobeModal, /wishlistClosetKey=\{wishlistClosetKey\}/);
    assert.match(
      wardrobeModal,
      /onRegistered=\{\(created, savedToWishlist, xpAwards\) => \{\s*onGarmentRegistered\?\.\(created, Boolean\(savedToWishlist && wishlistClosetKey\), xpAwards\);/
    );

    const appSrc = readRepoFile('src/App.jsx');
    const appOpenIdx = appSrc.indexOf('open={firstGuideAddModalOpen}');
    assert.ok(appOpenIdx >= 0);
    const appModalStart = appSrc.lastIndexOf('<AddGarmentModal', appOpenIdx);
    assert.ok(appModalStart >= 0);
    const appModal = appSrc.slice(appModalStart, appSrc.indexOf('/>', appOpenIdx));
    assert.match(appModal, /wishlistClosetKey=\{wishlistClosetKey\}/);
    assert.match(
      appModal,
      /onRegistered=\{\(created, savedToWishlist, xpAwards\) => \{\s*handleGarmentRegistered\(created, Boolean\(savedToWishlist && wishlistClosetKey\), xpAwards\);/
    );
  });

  it('avoids bare garment in GarmentLifeSheet loadLife dependencies', () => {
    const lifeSrc = readRepoFile('src/components/life/GarmentLifeSheet.tsx');
    assert.match(lifeSrc, /const hasGarment = Boolean\(garment\);/);
    const loadLifeStart = lifeSrc.indexOf('const loadLife = useCallback(');
    assert.ok(loadLifeStart >= 0);
    const loadLifeEnd = lifeSrc.indexOf('useEffect(() => {', loadLifeStart);
    assert.ok(loadLifeEnd > loadLifeStart);
    const loadLifeBlock = lifeSrc.slice(loadLifeStart, loadLifeEnd);
    assert.match(loadLifeBlock, /if \(!open \|\| !hasGarment\) return;/);
    const depsMatch = loadLifeBlock.match(/\}, \[([^\]]*)\]\);/);
    assert.ok(depsMatch);
    const deps = depsMatch[1].split(',').map((d) => d.trim());
    assert.ok(deps.includes('hasGarment'));
    assert.equal(deps.includes('garment'), false);
  });

  it('keeps full stored purchase date, reverts failed laundry toggle, and labels receipt delete button', () => {
    const detailSrc = readRepoFile('src/components/ItemDetailSheet.jsx');

    const dateStart = detailSrc.indexOf('id="detail-purchase-date"');
    assert.ok(dateStart > 0);
    const dateBlock = detailSrc.slice(dateStart, detailSrc.indexOf('/>', dateStart));
    assert.match(dateBlock, /value=\{purchaseDate\.slice\(0, 7\)\}/);
    assert.match(dateBlock, /const month = e\.target\.value;/);
    assert.match(dateBlock, /const stored = garment\.purchase_date \|\| '';/);
    assert.match(dateBlock, /setPurchaseDate\(month && stored\.startsWith\(month\) \? stored : month\);/);

    const careMapIdx = detailSrc.indexOf('data-open-nearby-care-map="true"');
    assert.ok(careMapIdx > 0);
    const careMapBtnStart = detailSrc.lastIndexOf('<button', careMapIdx);
    const laundryBtnStart = detailSrc.lastIndexOf('<button', careMapBtnStart - 1);
    const laundryBlock = detailSrc.slice(laundryBtnStart, careMapBtnStart);
    assert.match(laundryBlock, /onClick=\{async \(\) => \{/);
    assert.match(laundryBlock, /const memberAtSubmit = getCurrentDeviceMemberId\(\);/);
    assert.match(laundryBlock, /const result = await pushLaundryBasketToServer\(laundryClosetKey, state, apiFetch\);/);
    assert.match(laundryBlock, /!result\.conflict &&\s*getCurrentDeviceMemberId\(\) === memberAtSubmit &&\s*loadLaundryBasket\(laundryClosetKey\)\.garmentIds\.includes\(Number\(garment\.id\)\) === added/);
    assert.match(laundryBlock, /toggleLaundryBasketItem\(Number\(garment\.id\), laundryClosetKey\);\s*setInLaundryBasket\(!added\);/);
    assert.doesNotMatch(laundryBlock, /restoreLaundryBasketState/);
    assert.ok(laundryBlock.includes('다른 기기에서 세탁 바구니가 변경되어 최신 상태로 맞췄습니다. 다시 확인해 주세요.'));
    assert.ok(laundryBlock.includes('Your laundry basket changed on another device and was refreshed. Please try again.'));
    assert.ok(laundryBlock.includes('세탁 바구니에 저장하지 못했어요. 다시 시도해 주세요.'));
    assert.ok(laundryBlock.includes('Could not save to the laundry basket. Please try again.'));
    assert.match(laundryBlock, /return;\s*\}\s*showToast\?\.\(\s*added/);

    const receiptClearIdx = detailSrc.indexOf("onClick={() => setPromoteReceiptData('')}");
    assert.ok(receiptClearIdx > 0);
    const receiptBtnStart = detailSrc.lastIndexOf('<button', receiptClearIdx);
    const receiptBtn = detailSrc.slice(receiptBtnStart, receiptClearIdx);
    assert.match(receiptBtn, /aria-label=\{tx\(lang, '영수증 첨부 삭제', 'Remove receipt photo'\)\}/);
  });
});
