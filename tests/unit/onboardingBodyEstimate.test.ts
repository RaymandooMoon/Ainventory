import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  BODY_ESTIMATE_HEIGHT_MAX_CM,
  BODY_ESTIMATE_HEIGHT_MIN_CM,
  BODY_ESTIMATE_MIN_CONFIDENCE,
  BODY_ESTIMATE_WEIGHT_MAX_KG,
  BODY_ESTIMATE_WEIGHT_MIN_KG,
  sanitizeBodyMeasurementEstimate,
  sanitizeOnboardingErrorMessage,
} from '../../server/onboardingRoutes.js';
import {
  BODY_ESTIMATE_FIELD_COPY,
  ONBOARDING_ACCOUNT_CHANGED_COPY,
  ONBOARDING_GENDER_REQUIRED_COPY,
  applyDeclinedConsentBodyState,
  applyDemographicDefaultBodyFields,
  applyFailedAnalysisBodyState,
  applyOnboardingPhotoEstimate,
  applyPhotoBodyEstimate,
  applyUnverifiedConsentBodyState,
  applyWithdrawnConsentBodyState,
  buildOnboardingPhotoHintGender,
  createInitialBodyFieldsState,
  editHeightInput,
  editWeightInput,
  getInitialOnboardingGender,
  getOnboardingBodyStepSubtitle,
  isAcceptedPhotoBodyEstimate,
  nudgeHeightInput,
  nudgeWeightInput,
  parseOnboardingBodyFields,
  resolveOnboardingGenderPatch,
  resolveOnboardingSeasonPatch,
} from '../../src/components/onboarding/onboardingBodyEstimate.ts';
import { AI_CONSENT_COPY } from '../../src/components/common/aiConsentCopy.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('Onboarding photo height/weight estimation bounds, confidence & editable prefill', () => {
  it('accepts valid full-body estimates within 120-220 cm and 30-200 kg above threshold', () => {
    assert.deepEqual(
      sanitizeBodyMeasurementEstimate({
        heightCm: 174.4,
        weightKg: 68.6,
        confidence: 0.82,
        photoScope: 'full_body',
      }),
      { heightCm: 174, weightKg: 69, confidence: 0.82 }
    );
    assert.deepEqual(
      sanitizeBodyMeasurementEstimate({
        estimatedHeightCm: BODY_ESTIMATE_HEIGHT_MIN_CM,
        estimatedWeightKg: BODY_ESTIMATE_WEIGHT_MIN_KG,
        confidence: BODY_ESTIMATE_MIN_CONFIDENCE,
        photoScope: 'full_body',
      }),
      { heightCm: 120, weightKg: 30, confidence: 0.6 }
    );
    assert.deepEqual(
      sanitizeBodyMeasurementEstimate({
        heightCm: BODY_ESTIMATE_HEIGHT_MAX_CM,
        weightKg: BODY_ESTIMATE_WEIGHT_MAX_KG,
        confidence: 'high',
        photoScope: 'full_body',
      }),
      { heightCm: 220, weightKg: 200, confidence: 0.85 }
    );
  });

  it('returns null for out-of-bounds height/weight, low confidence, or upper-body/headshot/missing-scope photos', () => {
    const cases = [
      null,
      {},
      { heightCm: 119, weightKg: 65, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 221, weightKg: 65, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 29, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 201, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 0.59, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 0.599, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: '0.595', photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 'low', photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 1.4, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: -0.1, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, photoScope: 'upper_body' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, photoScope: 'face_only' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, photoScope: 'no_person' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, bodyVisible: false },
      { heightCm: 172, weightKg: 65, confidence: 0.9 },
      { heightCm: 172, weightKg: 65, confidence: 0.9, photoScope: '' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, photoScope: '   ' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, photoScope: null },
      { heightCm: null, weightKg: 65, confidence: 0.9, photoScope: 'full_body' },
    ];
    for (const sample of cases) {
      assert.equal(sanitizeBodyMeasurementEstimate(sample), null, JSON.stringify(sample));
    }
  });

  it('redacts both image data URLs and standalone Base64 payloads in analyzer error logs', () => {
    const rawPng =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const rawJpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

    const fromDataUrl = sanitizeOnboardingErrorMessage(
      new Error(`Bad image data:image/png;base64,${rawPng} rejected`)
    );
    assert.equal(fromDataUrl, 'Bad image [redacted-image] rejected');

    const fromRawPayload = sanitizeOnboardingErrorMessage(
      new Error(`Gemini error {"inlineData":{"data":"${rawJpeg}"}} failed`)
    );
    assert.equal(fromRawPayload, 'Gemini error {"inlineData":{"data":"[redacted-base64]"}} failed');
    assert.equal(fromRawPayload.includes(rawJpeg), false);
    assert.equal(sanitizeOnboardingErrorMessage(new Error('Gemini photo pre-analysis timed out')), 'Gemini photo pre-analysis timed out');
    assert.equal(sanitizeOnboardingErrorMessage(rawPng), 'unknown error');
  });

  it('prefills height/weight from a photo estimate and keeps both fields editable without snapping back', () => {
    let state = createInitialBodyFieldsState(null, null, { heightCm: 174, weightKg: 75 });
    assert.equal(state.source, 'default');

    state = applyPhotoBodyEstimate({ heightCm: 168, weightKg: 58, confidence: 0.84 });
    assert.equal(state.source, 'photo_estimate');
    assert.equal(state.heightInput, '168');
    assert.equal(state.weightInput, '58');
    assert.equal(BODY_ESTIMATE_FIELD_COPY.prefilled.ko, '사진으로 추정한 값이에요. 다르면 고쳐 주세요.');
    assert.ok(BODY_ESTIMATE_FIELD_COPY.prefilled.en.length > 0);

    // Direct typing and stepper nudges edit the prefilled values cleanly.
    state = editHeightInput(state, '171cm');
    state = editWeightInput(state, '62');
    assert.equal(state.source, 'manual');
    assert.equal(state.heightInput, '171');
    assert.equal(state.weightInput, '62');

    state = nudgeHeightInput(state, 1, 174);
    state = nudgeWeightInput(state, -2, 75);
    assert.deepEqual(parseOnboardingBodyFields(state), { heightCm: 172, weightKg: 60 });

    // Changing gender/age demographic defaults never overwrites prefilled or edited fields.
    const afterDemographicChange = applyDemographicDefaultBodyFields(state, { heightCm: 161, weightKg: 56 });
    assert.deepEqual(afterDemographicChange, state);
  });

  it('leaves height/weight empty when photo estimate is unavailable or AI consent is declined', () => {
    const unavailable = applyPhotoBodyEstimate(null);
    assert.equal(unavailable.source, 'photo_unavailable');
    assert.equal(unavailable.heightInput, '');
    assert.equal(unavailable.weightInput, '');
    assert.deepEqual(parseOnboardingBodyFields(unavailable), { heightCm: null, weightKg: null });

    // User can type values in after an unavailable photo estimate.
    const typed = editWeightInput(editHeightInput(unavailable, '165'), '55');
    assert.deepEqual(parseOnboardingBodyFields(typed), { heightCm: 165, weightKg: 55 });

    // Declining consent clears default values for manual entry, while preserving already-saved ones.
    const initialDefault = createInitialBodyFieldsState(null, null, { heightCm: 174, weightKg: 75 });
    const declined = applyDeclinedConsentBodyState(initialDefault);
    assert.equal(declined.source, 'consent_declined');
    assert.equal(declined.heightInput, '');
    assert.equal(declined.weightInput, '');

    const initialSaved = createInitialBodyFieldsState(170, 64, { heightCm: 174, weightKg: 75 });
    const declinedSaved = applyDeclinedConsentBodyState(initialSaved);
    assert.equal(declinedSaved.heightInput, '170');
    assert.equal(declinedSaved.weightInput, '64');
  });

  it('preserves saved/manual measurements on failed or subsequent estimates and reports accurate subtitles', () => {
    const saved = createInitialBodyFieldsState(170, 64, { heightCm: 174, weightKg: 75 });
    assert.deepEqual(applyPhotoBodyEstimate(null, saved), saved);
    assert.deepEqual(
      applyPhotoBodyEstimate({ heightCm: 168, weightKg: 58, confidence: 0.84 }, saved),
      saved
    );

    const manual = editWeightInput(editHeightInput(saved, '172'), '66');
    assert.deepEqual(applyPhotoBodyEstimate(null, manual), manual);
    assert.deepEqual(
      applyPhotoBodyEstimate({ heightCm: 168, weightKg: 58, confidence: 0.84 }, manual),
      manual
    );

    // Only empty fields are prefilled when the user has entered one field manually.
    const partialManual = editWeightInput(editHeightInput(saved, '172'), '');
    assert.deepEqual(
      applyPhotoBodyEstimate({ heightCm: 168, weightKg: 58, confidence: 0.84 }, partialManual),
      { heightInput: '172', weightInput: '58', source: 'manual' }
    );
    assert.deepEqual(applyPhotoBodyEstimate(null, partialManual), partialManual);

    // Values from an earlier photo estimate can be updated or cleared by a newer photo.
    const fromPhoto = applyPhotoBodyEstimate({ heightCm: 168, weightKg: 58, confidence: 0.84 });
    assert.deepEqual(
      applyPhotoBodyEstimate({ heightCm: 171, weightKg: 61, confidence: 0.85 }, fromPhoto),
      { heightInput: '171', weightInput: '61', source: 'photo_estimate' }
    );
    assert.deepEqual(applyPhotoBodyEstimate(null, fromPhoto), {
      heightInput: '',
      weightInput: '',
      source: 'photo_unavailable',
    });

    // Withdrawn-in-race state keeps saved/manual values and uses distinct copy otherwise.
    assert.deepEqual(applyWithdrawnConsentBodyState(saved), saved);
    const withdrawn = applyWithdrawnConsentBodyState(
      createInitialBodyFieldsState(null, null, { heightCm: 174, weightKg: 75 })
    );
    assert.equal(withdrawn.source, 'consent_withdrawn');

    // Subtitles accurately identify the source and never label saved/manual as demographic averages.
    const savedSub = getOnboardingBodyStepSubtitle('saved');
    const manualSub = getOnboardingBodyStepSubtitle('manual');
    const defaultSub = getOnboardingBodyStepSubtitle('default');
    const withdrawnSub = getOnboardingBodyStepSubtitle('consent_withdrawn');
    assert.doesNotMatch(savedSub.ko, /평균/);
    assert.doesNotMatch(savedSub.en, /demographic average/i);
    assert.doesNotMatch(manualSub.ko, /평균/);
    assert.doesNotMatch(manualSub.en, /demographic average/i);
    assert.match(defaultSub.ko, /평균/);
    assert.match(defaultSub.en, /demographic average/i);
    assert.doesNotMatch(withdrawnSub.en, /only checked skin tone on your device/i);
  });

  it('uses distinct consent_unverified and analysis_failed states and subtitles while preserving saved/manual values', () => {
    const initialDefault = createInitialBodyFieldsState(null, null, { heightCm: 174, weightKg: 75 });
    const saved = createInitialBodyFieldsState(170, 64, { heightCm: 174, weightKg: 75 });
    const manual = editWeightInput(editHeightInput(saved, '172'), '66');

    assert.deepEqual(applyUnverifiedConsentBodyState(initialDefault), {
      heightInput: '',
      weightInput: '',
      source: 'consent_unverified',
    });
    assert.deepEqual(applyUnverifiedConsentBodyState(saved), saved);
    assert.deepEqual(applyUnverifiedConsentBodyState(manual), manual);

    assert.deepEqual(applyFailedAnalysisBodyState(initialDefault), {
      heightInput: '',
      weightInput: '',
      source: 'analysis_failed',
    });
    assert.deepEqual(applyFailedAnalysisBodyState(saved), saved);
    assert.deepEqual(applyFailedAnalysisBodyState(manual), manual);

    assert.deepEqual(
      getOnboardingBodyStepSubtitle('consent_unverified'),
      BODY_ESTIMATE_FIELD_COPY.unverified
    );
    assert.deepEqual(
      getOnboardingBodyStepSubtitle('analysis_failed'),
      BODY_ESTIMATE_FIELD_COPY.failed
    );
    assert.equal(
      BODY_ESTIMATE_FIELD_COPY.failed.ko,
      '사진 분석을 끝내지 못했어요. 다시 시도하거나 키와 몸무게를 직접 입력해 주세요.'
    );
    assert.equal(
      BODY_ESTIMATE_FIELD_COPY.failed.en,
      "The photo analysis didn't finish. Try again, or type in your height and weight."
    );
  });

  it('requires full_body on the client and keeps member gender and age group unchanged when an estimate is rejected', () => {
    const validBody = { heightCm: 176, weightKg: 70, confidence: 0.86 };
    assert.equal(isAcceptedPhotoBodyEstimate(validBody, 'full_body'), true);
    assert.equal(isAcceptedPhotoBodyEstimate(validBody, 'upper_body'), false);
    assert.equal(isAcceptedPhotoBodyEstimate(validBody, 'face_only'), false);
    assert.equal(isAcceptedPhotoBodyEstimate(validBody, null), false);
    assert.equal(isAcceptedPhotoBodyEstimate({ heightCm: 176, weightKg: 70, confidence: 0.59 }, 'full_body'), false);
    assert.equal(isAcceptedPhotoBodyEstimate({ heightCm: 230, weightKg: 70, confidence: 0.9 }, 'full_body'), false);

    const defaultFields = createInitialBodyFieldsState(null, null, { heightCm: 162, weightKg: 56 });
    assert.deepEqual(applyPhotoBodyEstimate(validBody, defaultFields, 'upper_body'), {
      heightInput: '',
      weightInput: '',
      source: 'photo_unavailable',
    });
    assert.deepEqual(applyPhotoBodyEstimate(validBody, defaultFields, 'face_only'), {
      heightInput: '',
      weightInput: '',
      source: 'photo_unavailable',
    });
    assert.deepEqual(applyPhotoBodyEstimate(validBody, defaultFields, null), {
      heightInput: '',
      weightInput: '',
      source: 'photo_unavailable',
    });

    const rejectedCases = [
      {
        estimate: { gender: 'male', ageGroup: '20s', bodyFatPct: 16, photoScope: 'upper_body' },
        bodyEstimate: validBody,
      },
      {
        estimate: { gender: 'male', ageGroup: '20s', bodyFatPct: 16, photoScope: 'face_only' },
        bodyEstimate: validBody,
      },
      {
        estimate: { gender: 'male', ageGroup: '20s', bodyFatPct: 16 },
        bodyEstimate: validBody,
      },
      {
        estimate: { gender: 'male', ageGroup: '20s', bodyFatPct: 16, photoScope: 'full_body' },
        bodyEstimate: { heightCm: 176, weightKg: 70, confidence: 0.5 },
      },
      {
        estimate: { gender: 'male', ageGroup: '20s', bodyFatPct: 16, photoScope: 'full_body' },
        bodyEstimate: { heightCm: 240, weightKg: 70, confidence: 0.9 },
      },
      {
        estimate: { gender: 'male', ageGroup: '20s', bodyFatPct: 16, photoScope: 'full_body' },
        bodyEstimate: null,
      },
    ];
    for (const sample of rejectedCases) {
      const res = applyOnboardingPhotoEstimate({
        estimate: sample.estimate,
        bodyEstimate: sample.bodyEstimate,
        prevGender: 'female',
        prevAgeGroup: '40s',
        prevBodyFields: defaultFields,
        prevBodyFatPct: 26.5,
        genderLocked: false,
      });
      assert.equal(res.accepted, false);
      assert.equal(res.aiEstimate, null);
      assert.equal(res.gender, 'female');
      assert.equal(res.ageGroup, '40s');
      assert.equal(res.bodyFatPct, 26.5);
      assert.deepEqual(res.bodyFields, {
        heightInput: '',
        weightInput: '',
        source: 'photo_unavailable',
      });
    }

    const acceptedUnlocked = applyOnboardingPhotoEstimate({
      estimate: { gender: 'male', ageGroup: '20s', bodyFatPct: 16.4, photoScope: 'full_body' },
      bodyEstimate: validBody,
      prevGender: 'female',
      prevAgeGroup: '40s',
      prevBodyFields: defaultFields,
      prevBodyFatPct: 26.5,
      genderLocked: false,
    });
    assert.equal(acceptedUnlocked.accepted, true);
    assert.equal(acceptedUnlocked.gender, 'male');
    assert.equal(acceptedUnlocked.ageGroup, '20s');
    assert.equal(acceptedUnlocked.bodyFatPct, 16.4);
    assert.deepEqual(acceptedUnlocked.bodyFields, {
      heightInput: '176',
      weightInput: '70',
      source: 'photo_estimate',
    });

    const acceptedLocked = applyOnboardingPhotoEstimate({
      estimate: { gender: 'male', ageGroup: '20s', bodyFatPct: 16.4, photoScope: 'full_body' },
      bodyEstimate: validBody,
      prevGender: 'female',
      prevAgeGroup: '40s',
      prevBodyFields: defaultFields,
      prevBodyFatPct: 26.5,
      genderLocked: true,
    });
    assert.equal(acceptedLocked.accepted, true);
    assert.equal(acceptedLocked.gender, 'female');
    assert.equal(acceptedLocked.ageGroup, '20s');
  });

  it('keeps onboarding inputs editable and aligns privacy policy and in-app consent copy with photo processing', () => {
    const wizardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/onboarding/OnboardingWizardModal.tsx'),
      'utf8'
    );
    assert.match(wizardSrc, /id="onboarding-height-input"/);
    assert.match(wizardSrc, /id="onboarding-weight-input"/);
    assert.match(wizardSrc, /ensureAiProcessingConsent\(\)/);
    assert.match(wizardSrc, /refreshAiProcessingConsent\(/);
    assert.match(wizardSrc, /applyOnboardingPhotoEstimate\(/);
    assert.match(wizardSrc, /사진에서 추정할 수 있을 때/);
    assert.match(wizardSrc, /when the photo allows it/);

    const combinedConsentKo = [
      AI_CONSENT_COPY.title.ko,
      AI_CONSENT_COPY.desc.ko,
      ...AI_CONSENT_COPY.sentItems.map((item) => item.ko),
    ].join(' ');
    const combinedConsentEn = [
      AI_CONSENT_COPY.title.en,
      AI_CONSENT_COPY.desc.en,
      ...AI_CONSENT_COPY.sentItems.map((item) => item.en),
    ].join(' ');
    assert.match(AI_CONSENT_COPY.desc.ko, /Google/);
    assert.match(AI_CONSENT_COPY.desc.en, /Google/);
    assert.match(combinedConsentKo, /사진에서 추정할 수 있을 때/);
    assert.match(combinedConsentEn, /when the photo allows it/i);
    assert.match(AI_CONSENT_COPY.sentItems[0].ko, /온보딩.*힌트/);
    assert.match(AI_CONSENT_COPY.sentItems[0].en, /Onboarding.*hints/i);
    assert.match(AI_CONSENT_COPY.sentItems[1].ko, /피팅.*옷 사진/);
    assert.match(AI_CONSENT_COPY.sentItems[1].en, /try-on.*clothes/i);

    const settingRowSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/common/AiConsentSettingRow.tsx'),
      'utf8'
    );
    assert.doesNotMatch(settingRowSrc, /Nothing is sent/i);

    const privacyHtml = fs.readFileSync(path.join(ROOT, 'site/public/privacy/index.html'), 'utf8');
    assert.match(privacyHtml, /아래 2절의 모든 AI 기능은 앱에서 동의한 경우에만/);
    assert.match(privacyHtml, /all AI features listed in section 2 send data through our server to Google Gemini only after you agree in the app/);
    assert.match(
      privacyHtml,
      /온보딩 추정<\/strong>:[^<]*성별·연령대 힌트[^<]*성별·연령대·키·몸무게·체지방률·체형/
    );
    assert.match(privacyHtml, /실사 피팅<\/strong>:[^<]*신체·프로필 정보[^<]*옷 사진/);
    assert.match(
      privacyHtml,
      /Onboarding estimate<\/strong>:[^<]*gender\/age-group hints[^<]*gender, age group, height, weight, body fat and build/i
    );
    assert.match(privacyHtml, /Realistic try-on<\/strong>:[^<]*body and profile details[^<]*clothes to try on/i);

    const appUiSrc = fs.readFileSync(path.join(ROOT, 'src/components/common/AppUI.jsx'), 'utf8');
    assert.doesNotMatch(appUiSrc, /Raw face photos are never uploaded|원본 얼굴 사진은 외부 서버로 업로드되지 않습니다|서버로 전송·저장되지 않고/);
  });

  it('starts without an assumed gender, omits unchosen hints/season, and guards tab switches before saving', () => {
    assert.equal(getInitialOnboardingGender(null), null);
    assert.equal(getInitialOnboardingGender(undefined), null);
    assert.equal(getInitialOnboardingGender(''), null);
    assert.equal(getInitialOnboardingGender('unspecified'), null);
    assert.equal(getInitialOnboardingGender('male'), 'male');
    assert.equal(getInitialOnboardingGender('female'), 'female');

    assert.deepEqual(buildOnboardingPhotoHintGender(null), {});
    assert.equal('hintGender' in buildOnboardingPhotoHintGender(null), false);
    assert.deepEqual(buildOnboardingPhotoHintGender('female'), { hintGender: 'female' });
    assert.deepEqual(buildOnboardingPhotoHintGender('male'), { hintGender: 'male' });

    assert.equal(resolveOnboardingGenderPatch(null, false), null);
    assert.equal(resolveOnboardingGenderPatch(null, true), null);
    assert.equal(resolveOnboardingGenderPatch('female', false), null);
    assert.deepEqual(resolveOnboardingGenderPatch('female', true), {
      gender: 'female',
      lockGender: true,
    });

    assert.deepEqual(resolveOnboardingSeasonPatch(false, 'autumn_warm', '#DFBA9B'), {});
    assert.equal(
      'personalColor' in resolveOnboardingSeasonPatch(false, 'autumn_warm', '#DFBA9B'),
      false
    );
    assert.equal(
      'skinToneHex' in resolveOnboardingSeasonPatch(false, 'autumn_warm', '#DFBA9B'),
      false
    );
    assert.deepEqual(resolveOnboardingSeasonPatch(true, 'summer_cool', '#E6C7BE'), {
      personalColor: 'summer_cool',
      skinToneHex: '#E6C7BE',
    });

    // Unset gender stays null when a photo estimate is rejected or provides no gender.
    const defaultFields = createInitialBodyFieldsState(null, null, { heightCm: 174, weightKg: 75 });
    const rejectedNullGender = applyOnboardingPhotoEstimate({
      estimate: { gender: null, ageGroup: '20s', photoScope: 'face_only' },
      bodyEstimate: null,
      prevGender: null,
      prevAgeGroup: '30s',
      prevBodyFields: defaultFields,
      prevBodyFatPct: 17.5,
      genderLocked: false,
    });
    assert.equal(rejectedNullGender.accepted, false);
    assert.equal(rejectedNullGender.gender, null);

    const acceptedWithoutGender = applyOnboardingPhotoEstimate({
      estimate: { gender: null, ageGroup: '20s', photoScope: 'full_body' },
      bodyEstimate: { heightCm: 170, weightKg: 62, confidence: 0.85 },
      prevGender: null,
      prevAgeGroup: '30s',
      prevBodyFields: defaultFields,
      prevBodyFatPct: 17.5,
      genderLocked: false,
    });
    assert.equal(acceptedWithoutGender.accepted, true);
    assert.equal(acceptedWithoutGender.gender, null);

    assert.equal(ONBOARDING_GENDER_REQUIRED_COPY.ko, '성별을 골라 주세요');
    assert.equal(
      ONBOARDING_ACCOUNT_CHANGED_COPY.ko,
      '다른 계정으로 바뀌었어요. 새로고침해 주세요.'
    );

    const wizardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/onboarding/OnboardingWizardModal.tsx'),
      'utf8'
    );
    assert.match(wizardSrc, /getInitialOnboardingGender\(user\.gender\)/);
    assert.doesNotMatch(wizardSrc, /user\.gender === 'female' \? 'female' : 'male'/);
    assert.match(wizardSrc, /buildOnboardingPhotoHintGender\(gender\)/);
    assert.match(wizardSrc, /resolveOnboardingGenderPatch\(gender, genderConfirmed\)/);
    assert.match(wizardSrc, /ONBOARDING_GENDER_REQUIRED_COPY/);
    assert.match(wizardSrc, /data-onboarding-gender-error="true"/);
    assert.match(wizardSrc, /setGenderConfirmed\(false\)/);
    assert.match(
      wizardSrc,
      /resolveOnboardingSeasonPatch\(seasonChosen, personalColor, skinToneHex\)/
    );
    assert.match(wizardSrc, /matchesExpectedDeviceOwner\(expectedOwnerId\)/);
    assert.match(wizardSrc, /ONBOARDING_ACCOUNT_CHANGED_COPY/);
  });

  it('keeps sign-up gender optional with no default male and documents starter capsule permission', () => {
    const loginSrc = fs.readFileSync(path.join(ROOT, 'src/components/LoginView.jsx'), 'utf8');
    assert.match(loginSrc, /const \[regGender, setRegGender\] = useState\(null\);/);
    assert.doesNotMatch(loginSrc, /useState\('male'\)/);
    assert.match(loginSrc, /\.\.\.\(regGender \? \{ gender: regGender \} : \{\}\),/);
    assert.doesNotMatch(loginSrc, /gender:\s*regGender,/);
    assert.match(loginSrc, /Gender \(optional\)/);

    const emailSignupSrc = fs.readFileSync(
      path.join(ROOT, 'server/routes/authEmailSignupRoutes.js'),
      'utf8'
    );
    assert.match(
      emailSignupSrc,
      /body\?\.gender === 'female' \? 'female' : body\?\.gender === 'male' \? 'male' : null/
    );
    assert.doesNotMatch(emailSignupSrc, /body\?\.gender === 'female' \? 'female' : 'male'/);

    const onboardingSrc = fs.readFileSync(path.join(ROOT, 'server/onboardingRoutes.js'), 'utf8');
    assert.match(
      onboardingSrc,
      /\/auth\/onboarding\/starter-capsule',\s*requireStrictUserAuth,\s*\/\/ Uses closet:write only; btn:closet:sample_import is for the closet sample-import button\.\s*requirePermission\('closet:write'\)/
    );

    const wizardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/onboarding/OnboardingWizardModal.tsx'),
      'utf8'
    );
    assert.match(
      wizardSrc,
      /const \[genderConfirmed, setGenderConfirmed\] = useState<boolean>\(Boolean\(prefilledGender\)\);/
    );
  });
});
