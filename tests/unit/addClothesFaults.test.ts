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

  it('invalidates photo analysis on front/back/tag/care label pick and live capture', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    const pickBlock = modalSrc.slice(
      modalSrc.indexOf('const handlePickPhoto ='),
      modalSrc.indexOf('const triggerWebLookup =')
    );
    assert.match(
      pickBlock,
      /if \(slot === 'front'\) \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(frontPreview\) \}\);/
    );
    assert.match(
      pickBlock,
      /else if \(slot === 'back'\) \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(backPreview\) \}\);/
    );
    assert.match(
      pickBlock,
      /else if \(slot === 'tag'\) \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(neckTagPreview\) \}\);/
    );
    assert.match(
      pickBlock,
      /else if \(slot === 'care_label'\) \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(careLabelPreview\) \}\);/
    );
    assert.match(
      modalSrc,
      /onCaptured=\{\(result\) => \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(frontPreview\) \}\);/
    );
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
    assert.match(beforeApi, /const photoSeq = photoSeqRef\.current;/);
    assert.match(
      beforeApi,
      /const isStale = \(\) =>\s*!mountedRef\.current \|\| photoSeqRef\.current !== photoSeq \|\| seq !== webLookupSeqRef\.current;/
    );
    assert.match(beforeApi, /setWebMatch\(null\);/);
    assert.match(beforeApi, /setOfficialImageCutout\(null\);/);
    assert.match(beforeApi, /setUsingOfficialPhoto\(false\);/);
    const afterApi = lookupBlock.slice(apiIdx);
    assert.equal((afterApi.match(/if \(isStale\(\)\) return null;/g) || []).length, 4);
    assert.match(
      lookupBlock,
      /catch \(err\) \{\s*if \(isStale\(\)\) return null;[\s\S]*?setWebLookupStatus\('idle'\);/
    );
  });

  it('replacing any photo clears official information and stops late answers', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');

    const pickBlock = modalSrc.slice(
      modalSrc.indexOf('const handlePickPhoto ='),
      modalSrc.indexOf('const triggerWebLookup =')
    );
    assert.match(
      pickBlock,
      /if \(slot === 'front'\) \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(frontPreview\) \}\);/
    );
    assert.match(
      pickBlock,
      /else if \(slot === 'back'\) \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(backPreview\) \}\);/
    );
    assert.match(
      pickBlock,
      /else if \(slot === 'tag'\) \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(neckTagPreview\) \}\);/
    );
    assert.match(
      pickBlock,
      /else if \(slot === 'care_label'\) \{\s*invalidatePhotoAnalysis\(\{ replaced: Boolean\(careLabelPreview\) \}\);/
    );

    assert.match(
      modalSrc,
      /onClick=\{\(\) => \{\s*invalidatePhotoAnalysis\(\{ replaced: true \}\);\s*setNeckTagPreview\(null\);\s*\}\}/
    );
    assert.match(
      modalSrc,
      /onClick=\{\(\) => \{\s*invalidatePhotoAnalysis\(\{ replaced: true \}\);\s*setCareLabelPreview\(null\);\s*\}\}/
    );

    const clearStart = modalSrc.indexOf('const clearOfficialInfo =');
    const invalidateStart = modalSrc.indexOf('const invalidatePhotoAnalysis =');
    assert.ok(clearStart > 0 && invalidateStart > clearStart);
    const clearBlock = modalSrc.slice(clearStart, invalidateStart);
    assert.match(clearBlock, /setWebMatch\(null\);/);
    assert.match(clearBlock, /setOfficialImageCutout\(null\);/);
    assert.match(clearBlock, /setUsingOfficialPhoto\(false\);/);
    assert.match(clearBlock, /setWebLookupStatus\('idle'\);/);
    assert.match(clearBlock, /setSyncModalOpen\(false\);/);
    assert.match(clearBlock, /setOfficialSourceUrl\(''\);/);
    assert.match(clearBlock, /setCutoutSource\(\(s\) => \(s === 'official_web' \? 'local_ml' : s\)\);/);
    assert.match(clearBlock, /for \(const field of official\) dirty\.delete\(field\);/);
    assert.match(clearBlock, /if \(official\.has\('name'\)\) setName\(''\);/);
    assert.match(clearBlock, /if \(official\.has\('color'\)\) \{\s*setColorName\(''\);\s*setColorHex\(''\);\s*\}/);
    assert.match(clearBlock, /if \(official\.has\('material'\)\) setMaterial\(''\);/);
    assert.match(clearBlock, /if \(official\.has\('fit'\)\) setFit\('relaxed'\);/);
    assert.match(clearBlock, /if \(official\.has\('price'\)\) setPrice\(''\);/);
    assert.match(clearBlock, /if \(official\.has\('purchaseStore'\)\) setPurchaseStore\(''\);/);
    assert.match(clearBlock, /if \(official\.has\('fitNote'\)\) setFitNote\(''\);/);
    assert.match(clearBlock, /official\.clear\(\);/);
    assert.match(clearBlock, /if \(!dirty\.has\('brand'\)\) setBrand\(''\);/);
    assert.match(clearBlock, /if \(!dirty\.has\('productCode'\)\) setProductCode\(''\);/);
    assert.match(clearBlock, /if \(!dirty\.has\('size'\)\) setSize\(''\);/);
    assert.match(clearBlock, /if \(!dirty\.has\('materialComposition'\)\) setMaterialComposition\(''\);/);
    assert.match(clearBlock, /if \(!dirty\.has\('careTip'\)\) setCareTip\(''\);/);
    assert.match(clearBlock, /if \(!dirty\.has\('careProfile'\)\) \{\s*const prevCare = careProfileOverrideRef\.current;[\s\S]*?setCareProfileOverride\(null\);[\s\S]*?dirty\.has\(`careProfile\.\$\{key\}`\)/);

    const invalidateBlock = modalSrc.slice(invalidateStart, modalSrc.indexOf('const handlePickPhoto ='));
    assert.match(
      invalidateBlock,
      /const invalidatePhotoAnalysis = \(\{ replaced = false \} = \{\}\) => \{\s*if \(replaced\) \{\s*clearOfficialInfo\(\);[\s\S]*?photoSeqRef\.current \+= 1;/
    );

    const labelStart = modalSrc.indexOf('const handleLabelBrandDbSearch =');
    const flowStart = modalSrc.indexOf('const startAnalysisAndGuidedFlow =');
    assert.ok(labelStart > 0 && flowStart > labelStart);
    const labelBlock = modalSrc.slice(labelStart, flowStart);
    const photoSeqDeclIdx = labelBlock.indexOf('const photoSeq = photoSeqRef.current;');
    const visionIdx = labelBlock.indexOf("apiFetch('/garments/vision-analyze'");
    const guardIdx = labelBlock.indexOf('if (!mountedRef.current || photoSeqRef.current !== photoSeq) return;');
    const firstSetBrandIdx = labelBlock.indexOf('setBrand(');
    const lookupCallIdx = labelBlock.indexOf('await triggerWebLookup(');
    assert.ok(photoSeqDeclIdx > 0 && photoSeqDeclIdx < visionIdx);
    assert.ok(visionIdx > 0 && guardIdx > visionIdx);
    assert.ok(firstSetBrandIdx > guardIdx);
    assert.ok(lookupCallIdx > guardIdx);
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

  it('offers the bulk sheet in the chooser opened from the closet and from the guide', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    assert.match(modalSrc, /data-acq-entry="batch"/);
    assert.match(modalSrc, /tx\(lang, '사진 여러 장 한꺼번에', 'Add Several Photos at Once'\)/);
    assert.match(
      readRepoFile('src/components/WardrobeView.jsx'),
      /onOpenBatchUpload=\{\(\) => \{\s*setAddModalOpen\(false\);\s*setBatchUploadOpen\(true\);/
    );
    assert.match(
      readRepoFile('src/App.jsx'),
      /onOpenBatchUpload=\{\(\) => \{\s*setFirstGuideAddModalOpen\(false\);\s*setBatchUploadRequested\(true\);\s*navigateTab\('closet'\);/
    );
  });

  it('opens each step at its top and lets an empty name fall back', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    assert.match(
      modalSrc,
      /formRef\.current\?\.closest\('\.ui-sheet-content'\)\?\.scrollTo\?\.\(\{ top: 0 \}\);\s*\}, \[step\]\);/
    );
    const nameInput = modalSrc.slice(modalSrc.indexOf('id="add-garment-name-input"'));
    assert.doesNotMatch(nameInput.slice(0, nameInput.indexOf('/>')), /\brequired\b/);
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
    assert.match(laundryBlock, /const previous = loadLaundryBasket\(laundryClosetKey\);\s*const \{ state, added \} = toggleLaundryBasketItem\(/);
    assert.match(laundryBlock, /pushLaundryBasketToServer\(\s*laundryClosetKey,\s*state,\s*apiFetch,\s*\{ previous \}\s*\)/);
    assert.match(laundryBlock, /if \(getCurrentDeviceMemberId\(\) === memberAtSubmit\) \{\s*setInLaundryBasket\(\s*loadLaundryBasket\(laundryClosetKey\)\.garmentIds\.includes\(Number\(garment\.id\)\)\s*\);/);
    assert.equal((laundryBlock.match(/toggleLaundryBasketItem\(/g) || []).length, 1);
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

  it('tracks per-field care label provenance without storing fieldSources on garments', () => {
    const visionSrc = readRepoFile('server/garmentVisionService.js');
    const mediaSrc = readRepoFile('server/garmentMediaHelpers.js');
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    const detailSrc = readRepoFile('src/components/ItemDetailSheet.jsx');

    assert.match(visionSrc, /care_label_fields:\s*\{\s*type:\s*Type\.ARRAY/);
    assert.match(visionSrc, /'wash_method',\s*'water_temp_c',\s*'tumble_dry',\s*'bleach',\s*'iron'/);
    assert.match(visionSrc, /never list color_bleed_risk, color_group, or needs_laundry_net/);
    assert.match(visionSrc, /fieldSources,/);
    assert.doesNotMatch(visionSrc, /hasLabelText/);

    const mediaStart = mediaSrc.indexOf('function sanitizeCareProfileInput(cp) {');
    const mediaEnd = mediaSrc.indexOf('export function sanitizeGarmentDetailsInput(', mediaStart);
    assert.ok(mediaStart > 0 && mediaEnd > mediaStart);
    assert.doesNotMatch(mediaSrc.slice(mediaStart, mediaEnd), /fieldSources/);

    assert.match(modalSrc, /rawCp\.fieldSources/);
    assert.match(modalSrc, /fieldSource === 'label' \? 'label' : 'photo'/);
    assert.doesNotMatch(modalSrc, /rawCp\.source/);

    assert.match(detailSrc, /'여러 방법으로 얻은 값', 'From several sources'/);
    assert.doesNotMatch(detailSrc, /'직접 고른 값과 자동 분석'|'Your choices and photo analysis'/);
  });
});
