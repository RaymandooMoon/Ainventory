import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildGeminiTryOnPrompt,
  normalizeVtonProfile,
} from '../../server/vtonService.js';
import {
  buildQcCorrectionHint,
  evaluateVisionQcVerdict,
} from '../../server/vtonQcMiddleware.js';
import { sanitizeGarmentCareProfile } from '../../src/utils/garmentCareEngine.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');

const readRepoFile = (relPath: string): string =>
  fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');

const WHITE_SHIRT = {
  id: 101,
  name: '화이트 옥스퍼드 셔츠',
  category: 'top',
  subcategory: 'shirt',
  colorName: 'white',
  colorHex: '#F7F7F5',
  fabric: 'cotton',
};

const CHARCOAL_PANTS = {
  id: 202,
  name: '차콜 와이드 코듀로이 팬츠',
  category: 'bottom',
  subcategory: 'trousers',
  colorName: 'charcoal',
  colorHex: '#3B3D42',
  fabric: 'corduroy',
};

const WHITE_SNEAKERS = {
  id: 303,
  name: '화이트 레더 스니커즈',
  category: 'shoes',
  subcategory: 'sneakers',
  colorName: 'white',
  colorHex: '#F5F5F7',
  fabric: 'leather',
};

const NAVY_BLAZER = {
  id: 404,
  name: '네이비 울 블레이저',
  category: 'outer',
  subcategory: 'blazer',
  colorName: 'navy',
  colorHex: '#1F2A44',
  fabric: 'wool',
};

// ============================================================================
// [P0-1] CBT #5 (Issue #26): Prevent hallucinated jacket when no outerwear equipped
// ============================================================================
test('P0-1: 3-item outfit without outerwear locks standalone top and forbids hallucinated jacket', () => {
  const profile = normalizeVtonProfile({
    gender: 'male',
    styleMode: 'photorealistic',
    weatherMood: 'cloudy',
  });
  const prompt = buildGeminiTryOnPrompt(profile, {
    top: WHITE_SHIRT,
    bottom: CHARCOAL_PANTS,
    shoes: WHITE_SNEAKERS,
  });

  assert.ok(
    !prompt.includes('beneath any mid-layer or outerwear'),
    'Standalone top prompt must NOT mention peeking beneath mid-layer or outerwear'
  );
  assert.ok(
    prompt.includes('STRICT NO-OUTERWEAR'),
    'Prompt must include explicit STRICT NO-OUTERWEAR lock when no outer/top_mid is equipped'
  );
  assert.ok(
    prompt.includes('SOLE OUTERMOST'),
    'Top placement cue must lock the shirt as the SOLE OUTERMOST uncovered upper garment'
  );
});

test('P0-1: outfit WITH outer jacket preserves layered top directive and omits NO-OUTERWEAR lock', () => {
  const profile = normalizeVtonProfile({
    gender: 'male',
    styleMode: 'photorealistic',
  });
  const prompt = buildGeminiTryOnPrompt(profile, {
    top: WHITE_SHIRT,
    outer: NAVY_BLAZER,
    bottom: CHARCOAL_PANTS,
    shoes: WHITE_SNEAKERS,
  });

  assert.ok(
    prompt.includes('beneath any mid-layer or outerwear'),
    'Layered outfit with outerwear should keep inner collar/cuffs layering cue'
  );
  assert.ok(
    !prompt.includes('STRICT NO-OUTERWEAR'),
    'Outfit with outerwear equipped must NOT contain STRICT NO-OUTERWEAR lock'
  );
});

test('P0-1: Vision QC rejects hallucinated outerwear when no outer/top_mid equipped and emits fix cue', () => {
  const rejected = evaluateVisionQcVerdict({
    verdict: {
      noseAndToesImageDirection: 'straight_at_viewer',
      facingDirection: 'front',
      orientationValid: true,
      isRearNotFront: true,
      torsoBodyRotated: true,
      bagObservedImageSide: 'occluded_or_none',
      bagSideValid: true,
      armpitTuckDetected: false,
      strapMatchesSpec: true,
      outfitConsistent: true,
      hasTextOrLabels: false,
      hallucinatedOuterwear: true,
      defectCode: 'hallucinated_outerwear',
    },
    canonicalAngle: 0,
    hasEquippedBag: false,
    hasEquippedOuter: false,
    hasEquippedTopMid: false,
  });

  assert.equal(rejected.ok, false);
  assert.ok(rejected.reasons.includes('0:hallucinated_outerwear'));

  const ignoredWhenOuterEquipped = evaluateVisionQcVerdict({
    verdict: {
      noseAndToesImageDirection: 'straight_at_viewer',
      facingDirection: 'front',
      orientationValid: true,
      isRearNotFront: true,
      torsoBodyRotated: true,
      bagObservedImageSide: 'occluded_or_none',
      bagSideValid: true,
      armpitTuckDetected: false,
      strapMatchesSpec: true,
      outfitConsistent: true,
      hasTextOrLabels: false,
      hallucinatedOuterwear: true,
      defectCode: 'none',
    },
    canonicalAngle: 0,
    hasEquippedBag: false,
    hasEquippedOuter: true,
    hasEquippedTopMid: false,
  });

  assert.equal(ignoredWhenOuterEquipped.ok, true);

  const hint = buildQcCorrectionHint(['0:hallucinated_outerwear']);
  assert.ok(
    /NO-OUTERWEAR|UNEQUIPPED jacket|remove the invented jacket/i.test(hint),
    'buildQcCorrectionHint must emit explicit no-outerwear retry instruction'
  );
});

// ============================================================================
// [P0-2] Bonus Bug A: sanitizeGarmentCareProfile missing fallback live crash
// ============================================================================
test('P0-2: sanitizeGarmentCareProfile safely defaults fallback when called with 1 argument', () => {
  const sanitized = (sanitizeGarmentCareProfile as (raw: Record<string, unknown> | null) => ReturnType<typeof sanitizeGarmentCareProfile>)({
    washMethod: 'hand_wash',
    waterTempC: 30,
    source: 'inferred',
  });
  assert.equal(sanitized.washMethod, 'hand_wash');
  assert.equal(sanitized.waterTempC, 30);
  assert.equal(sanitized.careLabelImageUrl, null);

  const fromNull = (sanitizeGarmentCareProfile as (raw: null) => ReturnType<typeof sanitizeGarmentCareProfile>)(null);
  assert.equal(fromNull.careLabelImageUrl, null);
  assert.ok(Boolean(fromNull.washMethod));
});

test('P0-2: AddGarmentModal passes fallback to sanitizeGarmentCareProfile and hides raw JS errors', () => {
  const src = readRepoFile('src/components/AddGarmentModal.jsx');
  assert.ok(
    !/sanitizeGarmentCareProfile\(\{\s*\.\.\.a\.care_profile[\s\S]{0,220}?\}\s*\)/.test(src),
    'AddGarmentModal must pass an explicit inferred fallback argument to sanitizeGarmentCareProfile'
  );
  assert.ok(
    /sanitizeAnalysisErrorMessage|Cannot read properties of|TypeError/.test(src),
    'AddGarmentModal catch block must filter raw JS runtime error messages out of user-facing analysisNote'
  );
});

// ============================================================================
// [P1-1] CBT #4 (Issue #25): Top tuck control visible pre-gen & no silent bypass
// ============================================================================
test('P1-1: Studio2DFittingViewer exposes labeled top-tuck trigger pre-generation and avoids profile bypass', () => {
  const viewerSrc = readRepoFile('src/components/Studio2DFittingViewer.jsx');

  // Must NOT gate topTuckEligible solely behind resolvedAiImageUrl on the stage utility stack
  assert.ok(
    !viewerSrc.includes('(topTuckEligible && Boolean(resolvedAiImageUrl))'),
    'Top-tuck trigger container must mount whenever topTuckEligible, including before first generation'
  );
  assert.ok(
    !viewerSrc.includes('topTuckEligible && (showOriginalImageLink || Boolean(resolvedAiImageUrl))'),
    'Top-tuck trigger button must render before generation when topTuckEligible is true'
  );

  // Visible text label on top-tuck trigger (not icon-only)
  assert.ok(
    viewerSrc.includes('studio-vton-style-options-label') &&
      viewerSrc.includes('넣입·빼입'),
    'Top-tuck button must show a visible Korean/English text label (e.g. 넣입·빼입 / 빼입 / 넣입)'
  );

  // Profile modal event must not blindly force userApprovedGenRef=true when uncached non-demo topTuckEligible is in auto mode
  assert.ok(
    viewerSrc.includes('shouldStageForTopTuckChoice'),
    'Profile style/config update listeners must respect top-tuck staging for uncached non-demo outfits'
  );
});

// ============================================================================
// [P1-2] CBT #1 (Issue #22): Reactive wearing/fit summary & waist-name sync
// ============================================================================
test('P1-2: garmentFitSummary syncs stale waist tokens in AI name and builds live summary tokens', async () => {
  const mod = await import('../../src/utils/garmentFitSummary.ts');
  assert.equal(
    mod.syncGarmentNameWithWaistType('차콜 와이드 코듀로이 밴딩 팬츠', 'belt_loops', 'ko'),
    '차콜 와이드 코듀로이 팬츠'
  );
  assert.equal(
    mod.syncGarmentNameWithWaistType('Charcoal Elastic Corduroy Pants', 'belt_loops', 'en'),
    'Charcoal Corduroy Pants'
  );
  assert.equal(
    mod.syncGarmentNameWithWaistType('차콜 와이드 드로우스트링 팬츠', 'belt_loops', 'ko'),
    '차콜 와이드 팬츠'
  );
  // Preserves elastic name when waist_type stays elastic
  assert.equal(
    mod.syncGarmentNameWithWaistType('차콜 와이드 코듀로이 밴딩 팬츠', 'elastic', 'ko'),
    '차콜 와이드 코듀로이 밴딩 팬츠'
  );

  const tokensKo = mod.buildGarmentFitSummaryTokens({
    category: 'bottom',
    garmentDetails: {
      waist_type: 'belt_loops',
      belt_compatible: true,
      rise: 'mid',
      length_profile: 'full',
    },
    lang: 'ko',
  });
  assert.deepEqual(tokensKo, ['벨트 루프', '벨트 착용 가능', '미드라이즈', '풀렝스 · 신발 덮음']);

  const noBeltTokens = mod.buildGarmentFitSummaryTokens({
    category: 'bottom',
    garmentDetails: {
      waist_type: 'elastic',
      belt_compatible: false,
    },
    lang: 'ko',
  });
  assert.deepEqual(noBeltTokens, ['고무줄 밴딩', '벨트 불가']);

  const addGarmentSrc = readRepoFile('src/components/AddGarmentModal.jsx');
  assert.ok(
    addGarmentSrc.includes('data-garment-fit-summary="true"'),
    'AddGarmentModal Step 2 must render a live reactive fit summary banner'
  );
});

// ============================================================================
// [P1-3] CBT #3 (Issue #24): Obvious "본인 사진 변경" entry point across tabs
// ============================================================================
test('P1-3: SkinToneAnalysisModal & AccountSettingsSheet provide direct portrait change entry points', () => {
  const modalSrc = readRepoFile('src/components/SkinToneAnalysisModal.jsx');
  assert.ok(
    modalSrc.includes('data-profile-change-photo-btn="true"'),
    'AI Fitting Model card in SkinToneAnalysisModal must include a clickable portrait change button across all tabs'
  );
  assert.ok(
    modalSrc.includes('사진 변경') && modalSrc.includes('Change Photo'),
    'Portrait change button must provide clear localized KO/EN copy'
  );

  const settingsSrc = readRepoFile('src/components/AccountSettingsSheet.jsx');
  assert.ok(
    settingsSrc.includes('본인 사진 변경'),
    'AccountSettingsSheet must expose an unmistakable 본인 사진 변경 shortcut'
  );
});

// ============================================================================
// [P1-4] Bonus Bug B: Prevent Korean single-char wrapping on mobile buttons
// ============================================================================
test('P1-4: Mobile action buttons enforce white-space: nowrap and word-break: keep-all', () => {
  const acqCss = readRepoFile('src/styles/garmentAcquisition.css');
  const indexCss = readRepoFile('src/index.css');
  const avatarCss = readRepoFile('src/components/AvatarStudioModal.css');

  const expectKeepAllAndNowrap = (css: string, selector: string, label: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = css.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`, 'm'));
    assert.ok(match, `${label}: selector ${selector} must exist`);
    assert.ok(
      /white-space:\s*nowrap/.test(match[0]) && /word-break:\s*keep-all/.test(match[0]),
      `${label}: ${selector} must declare both white-space: nowrap and word-break: keep-all`
    );
  };

  expectKeepAllAndNowrap(acqCss, '.acq-back-link', 'garmentAcquisition.css');
  expectKeepAllAndNowrap(acqCss, '.acq-locked-badge', 'garmentAcquisition.css');
  expectKeepAllAndNowrap(indexCss, '.hig-reg-seg-btn', 'index.css');
  expectKeepAllAndNowrap(indexCss, '.hig-reg-mini-btn', 'index.css');
  expectKeepAllAndNowrap(indexCss, '.hig-guided-back-btn', 'index.css');
  expectKeepAllAndNowrap(indexCss, '.hig-guided-quicksave-btn', 'index.css');
  expectKeepAllAndNowrap(indexCss, '.hig-primary-cta-btn', 'index.css');
  expectKeepAllAndNowrap(avatarCss, '#profile-studio-sheet .hig-primary-cta-btn', 'AvatarStudioModal.css');
});

// ============================================================================
// [P2-1] CBT #2 (Issue #23): Bottom inch slider & multi-system size selector
// ============================================================================
test('P2-1: garmentSizeSystem supports inch slider, KR 44-88, KR 85-115, alpha, shoes mm, and bidirectional parsing', async () => {
  const mod = await import('../../src/utils/garmentSizeSystem.ts');

  assert.equal(mod.getDefaultSizeSystemForCategory('bottom'), 'inch');
  assert.equal(mod.getDefaultSizeSystemForCategory('top'), 'alpha');
  assert.equal(mod.getDefaultSizeSystemForCategory('outer'), 'alpha');
  assert.equal(mod.getDefaultSizeSystemForCategory('shoes'), 'shoe_mm');

  const bottomSystems = mod.getSizeSystemsForCategory('bottom').map((s: { key: string }) => s.key);
  assert.deepEqual(bottomSystems, ['inch', 'kr_women', 'alpha', 'custom']);

  const topSystems = mod.getSizeSystemsForCategory('top').map((s: { key: string }) => s.key);
  assert.deepEqual(topSystems, ['alpha', 'kr_women', 'kr_numeric', 'custom']);

  assert.equal(mod.inchToCm(30), 76);
  assert.equal(mod.formatInchSizeTag(30), '30"');
  assert.ok(mod.formatInchWaistHint(30, 'ko').includes('76cm'));

  assert.deepEqual(mod.parseGarmentSizeValue('30"', 'bottom'), {
    system: 'inch',
    value: '30"',
    numericValue: 30,
  });
  assert.deepEqual(mod.parseGarmentSizeValue('30', 'bottom'), {
    system: 'inch',
    value: '30"',
    numericValue: 30,
  });
  assert.deepEqual(mod.parseGarmentSizeValue('55', 'bottom'), {
    system: 'kr_women',
    value: '55',
    numericValue: 55,
  });
  assert.deepEqual(mod.parseGarmentSizeValue('66', 'top'), {
    system: 'kr_women',
    value: '66',
    numericValue: 66,
  });
  assert.deepEqual(mod.parseGarmentSizeValue('M', 'bottom'), {
    system: 'alpha',
    value: 'M',
    numericValue: null,
  });
  assert.deepEqual(mod.parseGarmentSizeValue('100', 'top'), {
    system: 'kr_numeric',
    value: '100',
    numericValue: 100,
  });
  assert.deepEqual(mod.parseGarmentSizeValue('270mm', 'shoes'), {
    system: 'shoe_mm',
    value: '270mm',
    numericValue: 270,
  });

  const pickerSrc = readRepoFile('src/components/garment/GarmentSizePicker.tsx');
  assert.ok(
    pickerSrc.includes('type="range"') &&
      pickerSrc.includes('add-garment-size-input') &&
      pickerSrc.includes('role="tabpanel"') &&
      pickerSrc.includes('aria-valuetext'),
    'GarmentSizePicker must render an accessible inch/mm range slider, tabpanel, and preserve #add-garment-size-input'
  );

  const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
  assert.ok(
    modalSrc.includes('GarmentSizePicker') && !modalSrc.includes('QUICK_SIZES'),
    'AddGarmentModal must integrate GarmentSizePicker and remove duplicate legacy QUICK_SIZES'
  );
});

test('Review regressions: standalone hoodie avoids self-contradiction, 뒤밴딩 syncs cleanly, SVG/external care labels & env-var errors are blocked, and mobile tuck pill stays auto-width', async () => {
  const profile = normalizeVtonProfile({ gender: 'male', styleMode: 'photorealistic' });
  const hoodiePrompt = buildGeminiTryOnPrompt(profile, {
    top: {
      id: 505,
      name: '블랙 헤비 후디',
      category: 'top',
      subcategory: 'hoodie',
      colorName: 'black',
      colorHex: '#1D1D1F',
      fabric: 'cotton',
    },
    bottom: CHARCOAL_PANTS,
    shoes: WHITE_SNEAKERS,
  });
  assert.ok(hoodiePrompt.includes('STRICT NO-OUTERWEAR'));
  assert.ok(!hoodiePrompt.includes('NO hoodie'), 'Standalone hoodie prompt must NOT say NO hoodie');

  const fitMod = await import('../../src/utils/garmentFitSummary.ts');
  assert.equal(
    fitMod.syncGarmentNameWithWaistType('차콜 와이드 뒤밴딩 팬츠', 'belt_loops', 'ko'),
    '차콜 와이드 팬츠'
  );
  assert.equal(
    fitMod.syncGarmentNameWithWaistType('Belted Wool Trousers', 'drawstring', 'ko'),
    'Wool Trousers'
  );
  const maskedEnvErr = fitMod.sanitizeAnalysisErrorMessage(
    'GEMINI_API_KEY가 설정되지 않아 AI 의류 분석을 실행할 수 없습니다.',
    'GEMINI_API_KEY가 설정되지 않아 AI 의류 분석을 실행할 수 없습니다.',
    'ko'
  );
  assert.ok(!maskedEnvErr.includes('GEMINI_API_KEY'), 'Env var names must never surface in UI error banner');

  const careMod = await import('../../src/utils/garmentCareEngine.ts');
  assert.equal(
    careMod.sanitizeCareLabelImageUrl('data:image/svg+xml;base64,PHN2Zz4='),
    null,
    'SVG data URLs must be rejected in careLabelImageUrl'
  );
  assert.equal(
    careMod.sanitizeCareLabelImageUrl('https://evil.example/pixel.png'),
    null,
    'External HTTP(S) URLs must be rejected in careLabelImageUrl'
  );
  assert.equal(
    careMod.sanitizeCareLabelImageUrl('data:image/webp;base64,UklGRh4AAABXRUJQVlA4'),
    'data:image/webp;base64,UklGRh4AAABXRUJQVlA4'
  );

  const viewerCss = readRepoFile('src/components/Studio2DFittingViewer.css');
  assert.ok(
    viewerCss.includes('.studio-vton-original-link.studio-vton-style-options-btn'),
    'Mobile @media (max-width: 1060px) must preserve auto width for labeled top-tuck pill'
  );
});
