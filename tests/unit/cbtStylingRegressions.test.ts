// UPM-STUDIO-03 UPM-CLOSET-05 — CBT/P0/P1/P2 regressions & underwear/gender styling rules
import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureCbtFeedbackTable, getCbtDailyHealthStats } from '../../server/cbtFeedbackService.js';
import { generateStudioCutoutImage } from '../../server/garmentVisionService.js';
import { buildQcCorrectionHint, evaluateVisionQcVerdict } from '../../server/vtonQcMiddleware.js';
import { buildCompositeLookParts, buildGeminiTryOnPrompt, computeVtonHashes, normalizeVtonProfile, resolveGarmentNeckline } from '../../server/vtonService.js';
import { isUnderwearGarment, mapGarmentToFittingSlot } from '../../src/services/fittingRenderer.ts';
import { areColorFamiliesCompatible, classifyColorFamily, classifyColorFromHex, ensureColorInSearchSeed, matchesGarmentSearchQuery } from '../../src/shared/garmentColorSearch.js';
import { computeGarmentInventoryGrade, isSampleOrStarterGarment } from '../../src/shared/inventoryRarityEngine.js';
import { buildTopTuckPromptDirectives, isTopTuckEligible, resolveEffectiveTopTuckMode, resolveTopTuckHashToken } from '../../src/shared/topTuckMode.js';
import { sanitizeCareLabelImageUrl, sanitizeGarmentCareProfile } from '../../src/utils/garmentCareEngine.ts';
import { buildGarmentFitSummaryTokens, sanitizeAnalysisErrorMessage, syncGarmentNameWithWaistType } from '../../src/utils/garmentFitSummary.ts';
import { formatInchSizeTag, formatInchWaistHint, getDefaultSizeSystemForCategory, getSizeSystemsForCategory, inchToCm, parseGarmentSizeValue } from '../../src/utils/garmentSizeSystem.ts';
import { CHARCOAL_PANTS, NAVY_BLAZER, WHITE_SHIRT, WHITE_SNEAKERS, createSqliteAsyncAdapter, readRepoFile } from '../helpers/stylingFixtures.ts';

const TINY_JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString('base64');
const promptFor = (opts: Record<string, any>, slots: Record<string, any>) => buildGeminiTryOnPrompt(normalizeVtonProfile({ gender: 'male', ...opts }), slots);
const g = (id: number, category: string, subcategory: string, name: string, extra: Record<string, any> = {}) => ({ id, category, subcategory, name, status: 'active', ...extra });
const BOXERS = g(901, 'underwear', 'boxer_briefs', '힙합 로고 밴드 블랙 드로즈 언더웨어', { color_name: '블랙', color_hex: '#161618', colorName: '블랙', colorHex: '#161618', fabric: 'cotton' });

const REGRESSION_CASES: Array<[string, () => void | Promise<void>]> = [
  ['CBT #20: color-aware garment search matches black turtleneck and excludes white garments', () => {
    const bt = g(101, 'top', 'knit', '캐시미어 터틀넥 니트', { color_name: '블랙', color_hex: '#161618' });
    const wt = g(102, 'top', 'knit', '화이트 블랙로고 목폴라 니트', { color_name: '화이트', color_hex: '#F6F6F4' });
    const tee = g(103, 'top', 'tshirt', '블랙 라운드넥 반팔 티셔츠', { color_name: '블랙', color_hex: '#18181A' });
    for (const [it, q, exp] of [
      [bt, '검은색 목폴라', true], [bt, 'black turtleneck', true],
      [wt, '검은색 목폴라', false], [wt, '블랙 목폴라', false], [wt, '흰색 목폴라', true],
      [tee, '검은색 목폴라', false], [tee, '검은색 반팔', true],
    ] as const) {
      assert.equal(matchesGarmentSearchQuery(it, q), exp, q);
    }
  }],
  ['CBT #20: color family classification, compatibility guard, and search seed color enrichment', () => {
    assert.deepEqual([classifyColorFromHex('#141416'), classifyColorFromHex('#F8F8F6'), classifyColorFromHex('#1E2A4A'),
      classifyColorFamily('오프화이트', '#F4F1EA'), classifyColorFamily('검정', '#181818'), classifyColorFamily('차콜', '#3A3B3F')],
    ['black', 'white', 'navy', 'white', 'black', 'gray']);
    assert.deepEqual([areColorFamiliesCompatible('black', 'white'), areColorFamiliesCompatible('white', 'black'),
      areColorFamiliesCompatible('black', 'black'), areColorFamiliesCompatible('navy', 'blue'),
      areColorFamiliesCompatible('black', 'gray', { candidateText: '차콜 블랙 터틀넥' })], [false, false, true, true, true]);
    assert.deepEqual([ensureColorInSearchSeed('Uniqlo 450514 turtleneck', '블랙'),
      ensureColorInSearchSeed('유니클로 450514 목폴라', '블랙'), ensureColorInSearchSeed('Uniqlo Black turtleneck', '블랙')],
    ['Uniqlo 450514 turtleneck Black', '유니클로 450514 목폴라 블랙', 'Uniqlo Black turtleneck']);
  }],
  ['CBT #22: resolveGarmentNeckline, VTON hash invalidation, and unified neckline + logo directives', () => {
    assert.deepEqual([
      resolveGarmentNeckline({ name: '화이트 라운드넥 반팔 티셔츠', subcategory: 'tshirt' }, 'top'),
      resolveGarmentNeckline({ name: '네이비 브이넥 니트', subcategory: 'knit' }, 'top'),
      resolveGarmentNeckline({ name: '검은색 목폴라', subcategory: 'knit' }, 'top'),
      resolveGarmentNeckline({ name: 'Minimal Tee', garmentDetails: { neckline: 'round_neck' } }, 'top'),
    ], ['crew', 'v_neck', 'turtle', 'crew']);
    const profile = normalizeVtonProfile({ gender: 'male', viewAngleDeg: 0 });
    const crew = { ...WHITE_SHIRT, slot: 'top', id: 501, garmentDetails: { neckline: 'crew' },
      packshot: { mimeType: 'image/jpeg', base64Data: 'AAAA' }, imageDigest: 'img-crew' };
    const blazer = { ...NAVY_BLAZER, slot: 'outer', id: 502, garmentDetails: {},
      packshot: { mimeType: 'image/jpeg', base64Data: 'BBBB' }, imageDigest: 'img-blazer' };
    assert.notEqual(computeVtonHashes(profile, { top: crew }).comboHash,
      computeVtonHashes(profile, { top: { ...crew, garmentDetails: { neckline: 'v_neck' } } }).comboHash);
    const text = buildCompositeLookParts(profile, { top: crew, outer: blazer })
      .filter((p) => typeof p?.text === 'string').map((p) => p.text).join('\n');
    for (const cue of [
      'INNER TOP NECKLINE PRESERVATION',
      'NEVER morph a round crew-neck into a V-neck',
      'GARMENT LOGO, EMBLEM & PRINT FIDELITY LOCK',
      'Preserve all garment logos, brand wordmarks, emblems, embroidery',
    ]) assert.ok(text.includes(cue), cue);
  }],
  ['CBT #23: studio cutout preserves authentic garment logos and ItemDetailSheet persists original-photo re-refinement', async () => {
    let prompt = '';
    const res = await generateStudioCutoutImage({
      imageData: `data:image/jpeg;base64,${TINY_JPEG_B64}`, category: 'top', side: 'front', colorName: 'navy', material: 'cotton',
      client: { models: { async generateContent(req: { contents: Array<{ text?: string }> }) {
        prompt = req.contents.map((c) => c.text || '').join('\n');
        return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: TINY_JPEG_B64 } }] } }] };
      } } },
    });
    assert.ok(prompt.includes('LOGO, EMBLEM & PRINT PRESERVATION LOCK') && res.studioImageDataUrl.startsWith('data:image/jpeg;base64,'));
    assert.ok(readRepoFile('server/garmentVisionService.js').includes('color_mismatch: true'));
    const sheet = readRepoFile('src/components/ItemDetailSheet.jsx');
    assert.ok(
      sheet.includes('garment.original_front_url || garment.image_url')
      && sheet.includes('loadGarmentSourceAsDataUrl')
      && sheet.includes('keyStudioWhiteCutout')
      && sheet.includes("method: 'PATCH'")
      && sheet.includes('image_data: keyed.cutoutDataUrl')
    );
  }],
  ['Morning Briefing Health Stats: deployed & dismissed critical CBT reports are excluded from openCritical', async () => {
    const db = createSqliteAsyncAdapter();
    try {
      await ensureCbtFeedbackTable(db);
      const now = new Date().toISOString();
      const sql = 'INSERT INTO cbt_feedback_reports (category, severity, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)';
      for (const [cat, sev, st] of [['crash', 'p0_crash', 'deployed'], ['bug', 'high', 'dismissed'],
        ['bug', 'high', 'resolved'], ['bug', 'high', 'pr_opened'], ['bug', 'normal', 'new']]) {
        await db.prepare(sql).run(cat, sev, `${sev}-${st}`, st, now, now);
      }
      assert.equal((await getCbtDailyHealthStats(db)).openCritical, 1);
    } finally { db.close(); }
  }],
  ['P0-1: 3-item outfit without outerwear locks standalone top and forbids hallucinated jacket', () => {
    const p = promptFor({ styleMode: 'photorealistic' }, { top: WHITE_SHIRT, bottom: CHARCOAL_PANTS, shoes: WHITE_SNEAKERS });
    assert.ok(!p.includes('beneath any mid-layer or outerwear') && p.includes('STRICT NO-OUTERWEAR') && p.includes('SOLE OUTERMOST'));
    const hoodie = promptFor({}, { top: { ...WHITE_SHIRT, id: 505, subcategory: 'hoodie' }, bottom: CHARCOAL_PANTS, shoes: WHITE_SNEAKERS });
    assert.equal(hoodie.includes('NO hoodie'), false);
  }],
  ['P0-1: outfit WITH outer jacket preserves layered top directive and omits NO-OUTERWEAR lock', () => {
    const p = promptFor({}, { top: WHITE_SHIRT, outer: NAVY_BLAZER, bottom: CHARCOAL_PANTS, shoes: WHITE_SNEAKERS });
    assert.ok(p.includes('beneath any mid-layer or outerwear') && !p.includes('STRICT NO-OUTERWEAR'));
  }],
  ['P0-1: Vision QC rejects hallucinated outerwear when no outer/top_mid equipped and emits fix cue', () => {
    const base = {
      noseAndToesImageDirection: 'straight_at_viewer', facingDirection: 'front', orientationValid: true,
      isRearNotFront: true, torsoBodyRotated: true, bagObservedImageSide: 'occluded_or_none', bagSideValid: true,
      armpitTuckDetected: false, strapMatchesSpec: true, outfitConsistent: true, hasTextOrLabels: false, hallucinatedOuterwear: true,
    };
    const rej = evaluateVisionQcVerdict({ verdict: { ...base, defectCode: 'hallucinated_outerwear' }, canonicalAngle: 0, hasEquippedBag: false, hasEquippedOuter: false, hasEquippedTopMid: false });
    const ok = evaluateVisionQcVerdict({ verdict: { ...base, defectCode: 'none' }, canonicalAngle: 0, hasEquippedBag: false, hasEquippedOuter: true, hasEquippedTopMid: false });
    assert.ok(!rej.ok && rej.reasons.includes('0:hallucinated_outerwear') && ok.ok);
    assert.match(buildQcCorrectionHint(['0:hallucinated_outerwear']), /NO-OUTERWEAR|UNEQUIPPED jacket|remove the invented jacket/i);
  }],
  ['P0-2: sanitizeGarmentCareProfile safely defaults fallback when called with 1 argument', () => {
    const oneArg = sanitizeGarmentCareProfile as (raw: Record<string, unknown> | null) => ReturnType<typeof sanitizeGarmentCareProfile>;
    const obj = oneArg({ washMethod: 'hand_wash', waterTempC: 30, source: 'inferred' });
    assert.deepEqual([obj.washMethod, obj.waterTempC, obj.careLabelImageUrl, oneArg(null).careLabelImageUrl], ['hand_wash', 30, null, null]);
    const webp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4';
    assert.deepEqual(['data:image/svg+xml;base64,PHN2Zz4=', 'https://evil.example/pixel.png', webp].map((u) => sanitizeCareLabelImageUrl(u)), [null, null, webp]);
  }],
  ['P0-2: AddGarmentModal passes fallback to sanitizeGarmentCareProfile and hides raw JS errors', () => {
    assert.equal(sanitizeAnalysisErrorMessage('TypeError: Cannot read properties of undefined', 'TypeError', 'ko').includes('TypeError'), false);
    assert.equal(sanitizeAnalysisErrorMessage('GEMINI_API_KEY가 설정되지 않아 AI 의류 분석을 실행할 수 없습니다.', 'GEMINI_API_KEY missing', 'ko').includes('GEMINI_API_KEY'), false);
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    assert.equal(/sanitizeGarmentCareProfile\(\{\s*\.\.\.a\.care_profile[\s\S]{0,220}?\}\s*\)/.test(modalSrc), false);
    assert.ok(modalSrc.includes('sanitizeAnalysisErrorMessage('));
  }],
  ['P1-1: Studio2DFittingViewer exposes labeled top-tuck trigger pre-generation and avoids profile bypass', () => {
    assert.deepEqual([isTopTuckEligible({ top: WHITE_SHIRT, bottom: CHARCOAL_PANTS }), isTopTuckEligible({ top: WHITE_SHIRT, bottom: CHARCOAL_PANTS }, { saggingFit: true }),
      resolveEffectiveTopTuckMode('tuck_in', { top: WHITE_SHIRT }), resolveTopTuckHashToken('auto', { top: WHITE_SHIRT, bottom: CHARCOAL_PANTS })], [true, false, 'auto', '']);
    assert.equal(buildTopTuckPromptDirectives('tuck_out', { topItem: WHITE_SHIRT, bottomItem: CHARCOAL_PANTS })?.mode, 'tuck_out');
    const src = readRepoFile('src/components/Studio2DFittingViewer.jsx');
    assert.ok(
      !src.includes('(topTuckEligible && Boolean(resolvedAiImageUrl))')
      && !src.includes('topTuckEligible && (showOriginalImageLink || Boolean(resolvedAiImageUrl))')
      && src.includes('studio-vton-style-options-label')
      && src.includes('data-vton-staged-tuck-btn="true"')
    );
  }],
  ['P1-2: garmentFitSummary syncs stale waist tokens in AI name and builds live summary tokens', () => {
    for (const [name, waist, lang, exp] of [
      ['차콜 와이드 코듀로이 밴딩 팬츠', 'belt_loops', 'ko', '차콜 와이드 코듀로이 팬츠'],
      ['Charcoal Elastic Corduroy Pants', 'belt_loops', 'en', 'Charcoal Corduroy Pants'],
      ['차콜 와이드 드로우스트링 팬츠', 'belt_loops', 'ko', '차콜 와이드 팬츠'],
      ['차콜 와이드 뒤밴딩 팬츠', 'belt_loops', 'ko', '차콜 와이드 팬츠'],
      ['Belted Wool Trousers', 'drawstring', 'ko', 'Wool Trousers'],
      ['차콜 와이드 코듀로이 밴딩 팬츠', 'elastic', 'ko', '차콜 와이드 코듀로이 밴딩 팬츠'],
    ] as const) assert.equal(syncGarmentNameWithWaistType(name, waist, lang), exp);
    assert.deepEqual(
      buildGarmentFitSummaryTokens({ category: 'bottom', garmentDetails: { waist_type: 'belt_loops', belt_compatible: true, rise: 'mid', length_profile: 'full' }, lang: 'ko' }),
      ['벨트 루프', '벨트 착용 가능', '미드라이즈', '풀렝스 · 신발 덮음'],
    );
    assert.deepEqual(buildGarmentFitSummaryTokens({ category: 'bottom', garmentDetails: { waist_type: 'elastic', belt_compatible: false }, lang: 'ko' }), ['고무줄 밴딩', '벨트 불가']);
    assert.ok(readRepoFile('src/components/AddGarmentModal.jsx').includes('data-garment-fit-summary="true"'));
  }],
  ['P1-3: SkinToneAnalysisModal & AccountSettingsSheet provide direct portrait change entry points', () => {
    const modal = readRepoFile('src/components/SkinToneAnalysisModal.jsx');
    assert.ok(modal.includes('data-profile-change-photo-btn="true"') && modal.includes('사진 변경') && modal.includes('Change Photo'));
    assert.ok(readRepoFile('src/components/AccountSettingsSheet.jsx').includes('본인 사진 변경'));
  }],
  ['P1-4: Mobile action buttons enforce white-space: nowrap and word-break: keep-all', () => {
    const [acq, idx, av] = ['src/styles/garmentAcquisition.css', 'src/index.css', 'src/components/AvatarStudioModal.css'].map((p) => readRepoFile(p));
    for (const [css, sel] of [
      [acq, '.acq-back-link'], [acq, '.acq-locked-badge'], [idx, '.hig-reg-seg-btn'], [idx, '.hig-reg-mini-btn'],
      [idx, '.hig-guided-back-btn'], [idx, '.hig-guided-quicksave-btn'], [idx, '.hig-primary-cta-btn'],
      [av, '#profile-studio-sheet .hig-primary-cta-btn'],
    ] as const) {
      const rule = css.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*\\}`, 'm'))?.[0] || '';
      assert.ok(/white-space:\s*nowrap/.test(rule) && /word-break:\s*keep-all/.test(rule), sel);
    }
  }],
  ['P2-1: garmentSizeSystem supports inch slider, KR 44-88, KR 85-115, alpha, shoes mm, and bidirectional parsing', () => {
    assert.deepEqual(['bottom', 'top', 'outer', 'shoes'].map((c) => getDefaultSizeSystemForCategory(c)), ['inch', 'alpha', 'alpha', 'shoe_mm']);
    assert.deepEqual(getSizeSystemsForCategory('bottom').map((s) => s.key), ['inch', 'kr_women', 'alpha', 'custom']);
    assert.deepEqual(getSizeSystemsForCategory('top').map((s) => s.key), ['alpha', 'kr_women', 'kr_numeric', 'custom']);
    assert.deepEqual([inchToCm(30), formatInchSizeTag(30), formatInchWaistHint(30, 'ko').includes('76cm')], [76, '30"', true]);
    for (const [raw, cat, exp] of [
      ['30"', 'bottom', { system: 'inch', value: '30"', numericValue: 30 }],
      ['30', 'bottom', { system: 'inch', value: '30"', numericValue: 30 }],
      ['55', 'bottom', { system: 'kr_women', value: '55', numericValue: 55 }],
      ['66', 'top', { system: 'kr_women', value: '66', numericValue: 66 }],
      ['100', 'top', { system: 'kr_numeric', value: '100', numericValue: 100 }],
      ['M', 'bottom', { system: 'alpha', value: 'M', numericValue: null }],
      ['270mm', 'shoes', { system: 'shoe_mm', value: '270mm', numericValue: 270 }],
    ] as const) assert.deepEqual(parseGarmentSizeValue(raw, cat), exp);
    const pickerSrc = readRepoFile('src/components/garment/GarmentSizePicker.tsx');
    assert.ok(pickerSrc.includes('type="range"') && pickerSrc.includes('add-garment-size-input'));
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');
    assert.ok(modalSrc.includes('GarmentSizePicker') && !modalSrc.includes('QUICK_SIZES'));
  }],
  ['briefcase bags containing 브리프 NEVER classify as underwear and route cleanly to accessory', () => {
    for (const bag of [g(1, 'accessory', 'briefcase', '차콜 메리노 울 펠트 브리프백'), g(2, '', '', '미니멀 레더 브리프백')]) {
      assert.equal(isUnderwearGarment(bag), false, bag.name);
      if (bag.category) assert.equal(mapGarmentToFittingSlot(bag), 'accessory', bag.name);
    }
  }],
  ['CBT #15: dressed sweatshirt + pants + underwear with sagging OFF enforces concealment and omits raw underwear reference/', () => {
    const p = promptFor({ viewAngleDeg: 0, saggingFit: false }, {
      top: { slot: 'top', category: 'top', subcategory: 'sweatshirt', name: '맨투맨', colorName: '그레이', colorHex: '#6E7278', fabric: 'cotton' },
      bottom: { slot: 'bottom', category: 'bottom', subcategory: 'denim', name: '데님', colorName: '인디고', colorHex: '#253145', fabric: 'denim' },
      underwear: { ...BOXERS, slot: 'underwear', packshot: { mimeType: 'image/webp', base64Data: 'AAAA' } },
    });
    assert.ok(p.includes('STRICT UNDERWEAR CONCEALMENT RULE (SAGGING OFF)') && p.includes('OPAQUE OUTERWEAR UNDERWEAR CONCEALMENT LOCK'));
    assert.ok(
      !p.includes('Garment reference (underwear)')
      && !p.includes('Faithfully copy the exact waistband detail')
      && !p.includes('HERO EXPOSED SAGGING LAYER')
    );
  }],
  ['sample and starter clothes skip live verification without trusting edited member notes', () => {
    const pricey = { category: 'outer', subcategory: 'coat', brand: 'AUMERRE', price: 9_900_000 };
    const ownItem = { ...pricey, brand: 'ATELIER OF MY OWN', closet_owner: 'closet_member_1', notes: '' };
    assert.equal(computeGarmentInventoryGrade(ownItem).isUnidentified, true);
    assert.equal(isSampleOrStarterGarment(ownItem), false);

    const forgedNote = { ...ownItem, notes: '[starter_capsule] 기본 옷' };
    assert.equal(isSampleOrStarterGarment(forgedNote), false);
    assert.equal(computeGarmentInventoryGrade(forgedNote).isUnidentified, true);

    for (const extra of [
      { closet_owner: 'sample', notes: '' },
      { closet_owner: 'wife', notes: '' },
      { closet_owner: 'closet_onboarding_demo', notes: '' },
      { closet_owner: 'closet_onboarding_demo_v_3af7b3d45cfac1d2', notes: '' },
      { closet_owner: 'closet_member_1', notes: '[starter_capsule] 미니멀 기본 옷' },
    ]) {
      const sampleItem = { ...pricey, ...extra };
      assert.equal(isSampleOrStarterGarment(sampleItem), true, JSON.stringify(extra));
      assert.equal(computeGarmentInventoryGrade(sampleItem).isUnidentified, false, JSON.stringify(extra));
    }

    const legacyStarter = {
      ...pricey,
      brand: 'STONE ISLAND',
      closet_owner: 'closet_member_1',
      notes: '[starter_capsule] 스트릿 기본 옷',
      image_url: '/seed/st-15-cream-compass-sweatshirt.webp',
    };
    assert.equal(isSampleOrStarterGarment(legacyStarter), true);
    assert.equal(isSampleOrStarterGarment({ ...legacyStarter, image_url: 'https://cdn.example/u/123.webp' }), false);
  }],
];

for (const [name, fn] of REGRESSION_CASES) test(name, fn);
