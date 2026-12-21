import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyOfficialSyncSelection,
  buildGarmentRegistrationStepperState,
  buildOfficialSyncFields,
} from '../../src/utils/garmentRegistrationStepper.ts';
import { computeVtonStageProgress } from '../../src/utils/vtonStageProgress.ts';

test('garment registration stepper unlocks save with 1 front photo by default and supports optional 2-photo strict mode', () => {
  const empty = buildGarmentRegistrationStepperState({
    hasFront: false,
    hasBack: false,
    hasNeckTag: false,
    hasCareLabel: false,
    hasOfficialSync: false,
    currentFormStep: 0,
    lang: 'ko',
  });
  assert.equal(empty.canSave, false);
  assert.equal(empty.requiredCapturedCount, 0);
  assert.equal(empty.requiredTotalCount, 1);
  assert.equal(empty.stages[0].status, 'active');
  assert.equal(empty.stages[1].required, false);
  assert.match(empty.missingRequirementText, /앞면 사진 1장/);

  const frontOnly = buildGarmentRegistrationStepperState({
    hasFront: true,
    hasBack: false,
    hasNeckTag: false,
    hasCareLabel: false,
    hasOfficialSync: false,
    currentFormStep: 0,
    lang: 'ko',
  });
  assert.equal(frontOnly.canSave, true);
  assert.equal(frontOnly.requiredCapturedCount, 1);
  assert.equal(frontOnly.stages[0].status, 'done');
  assert.equal(frontOnly.stages[1].status, 'optional_ready');
  assert.match(frontOnly.missingRequirementText, /앞면 사진 준비 완료/);

  const backOnly = buildGarmentRegistrationStepperState({
    hasFront: false,
    hasBack: true,
    hasNeckTag: false,
    hasCareLabel: false,
    hasOfficialSync: false,
    currentFormStep: 0,
    lang: 'ko',
  });
  assert.equal(backOnly.canSave, false);
  assert.equal(backOnly.requiredCapturedCount, 0);
  assert.match(backOnly.missingRequirementText, /앞면/);

  const strictTwoPhoto = buildGarmentRegistrationStepperState({
    hasFront: true,
    hasBack: false,
    hasNeckTag: false,
    hasCareLabel: false,
    hasOfficialSync: false,
    currentFormStep: 0,
    requireBackPhoto: true,
    lang: 'ko',
  });
  assert.equal(strictTwoPhoto.canSave, false);
  assert.equal(strictTwoPhoto.requiredTotalCount, 2);
  assert.equal(strictTwoPhoto.stages[1].required, true);
  assert.match(strictTwoPhoto.missingRequirementText, /뒷면/);

  const ready = buildGarmentRegistrationStepperState({
    hasFront: true,
    hasBack: true,
    hasNeckTag: true,
    hasCareLabel: true,
    hasOfficialSync: true,
    currentFormStep: 2,
    lang: 'ko',
  });
  assert.equal(ready.canSave, true);
  assert.equal(ready.requiredCapturedCount, 1);
  assert.equal(ready.stages[0].status, 'done');
  assert.equal(ready.stages[1].status, 'done');
  assert.equal(ready.stages[2].status, 'done');
  assert.equal(ready.stages[3].status, 'active');
});

test('official info sync fields diff current form and apply only selected updates', () => {
  const webMatch = {
    found: true,
    official_name: '우영미 울 블렌드 싱글 블레이저',
    brand: 'WOOYOUNGMI',
    product_code: 'W243JK01999',
    material_composition: '울 70%, 나일론 25%, 캐시미어 5%',
    material: '울',
    care_tip: '드라이클리닝 전용',
    retail_price_krw: 1280000,
    purchase_store: 'SSENSE',
    official_image_data: 'data:image/webp;base64,AAA',
  };

  const fields = buildOfficialSyncFields(
    webMatch,
    {
      name: '검정 재킷',
      brand: '',
      productCode: '',
      materialComposition: '',
      material: '',
      careTip: '',
      price: '',
      purchaseStore: '',
    },
    'ko'
  );

  assert.ok(fields.length >= 6);
  const brandField = fields.find((f) => f.key === 'brand');
  const codeField = fields.find((f) => f.key === 'product_code');
  const compField = fields.find((f) => f.key === 'material_composition');
  assert.equal(brandField?.officialValue, 'WOOYOUNGMI');
  assert.equal(codeField?.officialValue, 'W243JK01999');
  assert.equal(compField?.officialValue, '울 70%, 나일론 25%, 캐시미어 5%');

  const applied = applyOfficialSyncSelection(
    webMatch,
    ['brand', 'product_code', 'material_composition'],
    true
  );

  assert.equal(applied.patch.brand, 'WOOYOUNGMI');
  assert.equal(applied.patch.productCode, 'W243JK01999');
  assert.equal(applied.patch.materialComposition, '울 70%, 나일론 25%, 캐시미어 5%');
  assert.equal(applied.patch.name, undefined);
  assert.equal(applied.applyOfficialPhoto, true);
  assert.equal(applied.appliedCount, 4);
});

test('computeVtonStageProgress transitions cleanly across anchor, turnaround streaming, and repair stages', () => {
  const idle = computeVtonStageProgress({
    aiLoading: false,
    progressiveBgAnglesLoading: false,
    lang: 'ko',
  });
  assert.equal(idle.visible, false);
  assert.equal(idle.phase, 'idle');

  const anchorStart = computeVtonStageProgress({
    aiLoading: true,
    elapsedMs: 1000,
    equippedCount: 4,
    lang: 'ko',
  });
  assert.equal(anchorStart.visible, true);
  assert.equal(anchorStart.phase, 'front_anchor');
  assert.ok(anchorStart.progressPct >= 10 && anchorStart.progressPct < 40);
  assert.match(anchorStart.label, /착장 4종/);

  const anchorLate = computeVtonStageProgress({
    aiLoading: true,
    elapsedMs: 12000,
    equippedCount: 4,
    lang: 'ko',
  });
  assert.ok(anchorLate.progressPct > anchorStart.progressPct);
  assert.ok(anchorLate.progressPct <= 94);

  const turnaround = computeVtonStageProgress({
    aiLoading: false,
    progressiveBgAnglesLoading: true,
    readyAnglesCount: 4,
    totalAnglesCount: 8,
    elapsedMs: 0,
    lang: 'ko',
  });
  assert.equal(turnaround.visible, true);
  assert.equal(turnaround.phase, 'turnaround_streaming');
  assert.equal(turnaround.progressPct, 50);
  assert.match(turnaround.label, /4\/8/);

  const repair = computeVtonStageProgress({
    aiLoading: false,
    isRepairingAngle: true,
    activeAngleDeg: 180,
    elapsedMs: 3200,
    lang: 'ko',
  });
  assert.equal(repair.visible, true);
  assert.equal(repair.phase, 'repairing_angle');
  assert.match(repair.label, /180°/);
});

test('computeVtonStageProgress renders single-shot 360° stages for Premium subscribers (KO & EN)', () => {
  const koMid = computeVtonStageProgress({
    aiLoading: true,
    singleShot360: true,
    elapsedMs: 5000,
    equippedCount: 3,
    lang: 'ko',
  });
  assert.equal(koMid.visible, true);
  assert.equal(koMid.phase, 'front_anchor');
  assert.equal(koMid.badge, '360° 피팅');
  assert.match(koMid.label, /360°/);
  assert.ok(koMid.progressPct >= 10 && koMid.progressPct <= 94);

  const koAlign = computeVtonStageProgress({
    aiLoading: true,
    singleShot360: true,
    elapsedMs: 12000,
    equippedCount: 3,
    lang: 'ko',
  });
  assert.ok(koAlign.progressPct > koMid.progressPct);
  assert.match(koAlign.label, /8개 각도/);

  const enFinal = computeVtonStageProgress({
    aiLoading: true,
    singleShot360: true,
    elapsedMs: 20000,
    equippedCount: 3,
    lang: 'en',
  });
  assert.equal(enFinal.badge, '360° Fit');
  assert.match(enFinal.label, /360°/);
  assert.ok(enFinal.progressPct <= 94);
});

test('first-look progress keeps moving through a realistic 45s wait and reassures when slow', () => {
  const base = {
    aiLoading: true,
    singleShot360: true,
    readyAnglesCount: 0,
    totalAnglesCount: 8,
    equippedCount: 3,
    lang: 'ko' as const,
  };
  const at20 = computeVtonStageProgress({ ...base, elapsedMs: 20000 });
  const at40 = computeVtonStageProgress({ ...base, elapsedMs: 40000 });
  const at60 = computeVtonStageProgress({ ...base, elapsedMs: 60000 });
  const at90 = computeVtonStageProgress({ ...base, elapsedMs: 90000 });
  // No longer parks at the cap ~30s in: still climbing between 20s, 40s and 60s.
  assert.ok(at20.progressPct < at40.progressPct);
  assert.ok(at40.progressPct < at60.progressPct);
  assert.ok(at40.progressPct < 90);
  assert.ok(at90.progressPct <= 97);
  assert.match(at20.hint || '', /20초 · 보통 45초 안팎/);
  assert.equal(at20.isSlow, false);
  assert.equal(at90.isSlow, true);
  assert.match(at90.label, /평소보다 오래/);
  assert.match(at90.hint || '', /90초/);

  const en = computeVtonStageProgress({ ...base, lang: 'en', singleShot360: false, elapsedMs: 5000 });
  assert.match(en.hint || '', /5s · usually about 30s/);
});
