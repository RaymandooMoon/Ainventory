import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import {
  BODY_ESTIMATE_HEIGHT_MAX_CM,
  BODY_ESTIMATE_HEIGHT_MIN_CM,
  BODY_ESTIMATE_MIN_CONFIDENCE,
  BODY_ESTIMATE_WEIGHT_MAX_KG,
  BODY_ESTIMATE_WEIGHT_MIN_KG,
  mountOnboardingRoutes,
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
  buildOnboardingIdentityPatch,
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
import { resolveInitialOnboardingStep } from '../../src/services/onboardingService.ts';
import {
  avatarSpecToLegacyBodySpec,
  bridgeLegacyPropsToAvatarSpec,
  computeAvatarConfigHash,
  getDefaultAvatarSpec,
  resetAvatarSpecMemorySnapshot,
  resolveCoupledBodyMetrics,
  resolveProfileBodySavePatch,
  sanitizeAvatarSpec,
  setAvatarSpec,
  shouldCommitSliderValue,
  validateHeightCmInput,
} from '../../src/services/avatarSpecStore.ts';
import { BODY_LIMITS, validateBodyMeasurementInput } from '../../src/shared/bodyLimits.js';
import { getMstSwatch } from '../../src/services/monkSkinTone.ts';
import {
  BODY_MEASUREMENT_LIMITS,
  FIGURE_DRAWING_LIMITS,
  deriveBodySpecFromUser,
  getDefaultBodySpec,
  getFigureDrawingLimitNotice,
  sanitizeBodySpec,
} from '../../src/services/parametricAvatar3D.ts';
import { DEFAULT_SKIN_PROFILE, resolveSkinProfile } from '../../src/services/skinProfileStore.ts';
import { normalizeGenderNeutralProfile } from '../../src/services/vton2d/profile.ts';
import {
  buildAiVtonCacheKey,
  clearAllCachedAiVtonSlices,
  listCachedAiVtonOutfits,
  persistAiVtonSlices,
} from '../../src/services/vton2d/sliceCache.ts';
import { AI_CONSENT_COPY } from '../../src/components/common/aiConsentCopy.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('Onboarding photo height/weight estimation bounds, confidence & editable prefill', () => {
  it('accepts valid full-body estimates within 100-230 cm and 30-200 kg above threshold', () => {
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
      { heightCm: 100, weightKg: 30, confidence: 0.6 }
    );
    assert.deepEqual(
      sanitizeBodyMeasurementEstimate({
        heightCm: BODY_ESTIMATE_HEIGHT_MAX_CM,
        weightKg: BODY_ESTIMATE_WEIGHT_MAX_KG,
        confidence: 'high',
        photoScope: 'full_body',
      }),
      { heightCm: 230, weightKg: 200, confidence: 0.85 }
    );
  });

  it('returns null for out-of-bounds height/weight, low confidence, or upper-body/headshot/missing-scope photos', () => {
    const cases = [
      null,
      {},
      { heightCm: 99, weightKg: 65, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 231, weightKg: 65, confidence: 0.9, photoScope: 'full_body' },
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
    assert.equal(state.heightInput, '');
    assert.equal(state.weightInput, '');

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
    assert.match(defaultSub.en, /estimated average/i);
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
    assert.equal(isAcceptedPhotoBodyEstimate({ heightCm: 231, weightKg: 70, confidence: 0.9 }, 'full_body'), false);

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
      estimate: {
        gender: 'male',
        ageGroup: '20s',
        bodyFatPct: 16.4,
        photoScope: 'full_body',
        estimated: {
          gender: true,
          ageGroup: true,
          heightCm: true,
          weightKg: true,
          bodyFatPct: true,
        },
      },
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
      estimate: {
        gender: 'male',
        ageGroup: '20s',
        bodyFatPct: 16.4,
        photoScope: 'full_body',
        estimated: {
          gender: true,
          ageGroup: true,
          heightCm: true,
          weightKg: true,
          bodyFatPct: true,
        },
      },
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
      estimate: {
        gender: null,
        ageGroup: '20s',
        photoScope: 'full_body',
        estimated: {
          gender: false,
          ageGroup: true,
          heightCm: true,
          weightKg: true,
          bodyFatPct: false,
        },
      },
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

  it('keeps untouched onboarding fields empty, builds minimal patches, and advances past optional body step', () => {
    const empty = createInitialBodyFieldsState(null, null, { heightCm: 174, weightKg: 75 });
    assert.deepEqual(empty, { heightInput: '', weightInput: '', source: 'default' });
    assert.deepEqual(
      applyDemographicDefaultBodyFields(empty, { heightCm: 161, weightKg: 56 }),
      empty
    );

    const onlyHeightSaved = createInitialBodyFieldsState(170, null, { heightCm: 174, weightKg: 75 });
    assert.deepEqual(onlyHeightSaved, { heightInput: '170', weightInput: '', source: 'saved' });
    const onlyWeightSaved = createInitialBodyFieldsState(null, 64, { heightCm: 174, weightKg: 75 });
    assert.deepEqual(onlyWeightSaved, { heightInput: '', weightInput: '64', source: 'saved' });

    const untouchedPatch = buildOnboardingIdentityPatch({
      genderPatch: { gender: 'female', lockGender: true },
      ageGroup: null,
      ageGroupTouched: false,
      bodyFields: empty,
      bodyFatPct: 25,
      bodyFatTouched: false,
      heightTouched: false,
      weightTouched: false,
      canonicalBodyShape: 'standard_balanced',
      inbodyKey: 'balanced',
    });
    assert.deepEqual(untouchedPatch, { gender: 'female', lockGender: true });

    const savedUntouchedPatch = buildOnboardingIdentityPatch({
      genderPatch: { gender: 'male', lockGender: true },
      ageGroup: '30s',
      ageGroupTouched: false,
      bodyFields: createInitialBodyFieldsState(178, 72, { heightCm: 174, weightKg: 75 }),
      bodyFatPct: 17.5,
      bodyFatTouched: false,
      heightTouched: false,
      weightTouched: false,
      canonicalBodyShape: 'standard_balanced',
      inbodyKey: 'balanced',
    });
    assert.deepEqual(savedUntouchedPatch, { gender: 'male', lockGender: true });

    const partialPatch = buildOnboardingIdentityPatch({
      genderPatch: { gender: 'male', lockGender: true },
      ageGroup: null,
      ageGroupTouched: false,
      bodyFields: editHeightInput(empty, '180'),
      bodyFatPct: 17.5,
      bodyFatTouched: false,
      heightTouched: true,
      weightTouched: false,
      canonicalBodyShape: 'standard_balanced',
      inbodyKey: 'balanced',
    });
    assert.deepEqual(partialPatch, {
      gender: 'male',
      lockGender: true,
      heightCm: 180,
      inbodyType: 'balanced',
      bodyShape: 'standard_balanced',
    });

    const ageOnlyPatch = buildOnboardingIdentityPatch({
      genderPatch: { gender: 'female', lockGender: true },
      ageGroup: '20s',
      ageGroupTouched: true,
      bodyFields: empty,
      bodyFatPct: 23.5,
      bodyFatTouched: false,
      heightTouched: false,
      weightTouched: false,
      canonicalBodyShape: 'standard_balanced',
      inbodyKey: 'balanced',
    });
    assert.deepEqual(ageOnlyPatch, {
      gender: 'female',
      lockGender: true,
      ageGroup: '20s',
    });

    const photoPatch = buildOnboardingIdentityPatch({
      genderPatch: { gender: 'female', lockGender: true },
      ageGroup: '20s',
      ageGroupTouched: true,
      bodyFields: { heightInput: '166', weightInput: '55', source: 'photo_estimate' },
      bodyFatPct: 23.1,
      bodyFatTouched: true,
      heightTouched: true,
      weightTouched: true,
      canonicalBodyShape: 'slim_lean',
      inbodyKey: 'slim',
    });
    assert.deepEqual(photoPatch, {
      gender: 'female',
      lockGender: true,
      ageGroup: '20s',
      heightCm: 166,
      weightKg: 55,
      bodyFatPct: 23.1,
      inbodyType: 'slim',
      bodyShape: 'slim_lean',
    });

    // When a photo only estimated height and weight (no age group or body fat),
    // untouched demographic placeholders must never be sent.
    const partialPhotoApplied = applyOnboardingPhotoEstimate({
      estimate: {
        gender: 'female',
        ageGroup: '40s',
        bodyFatPct: 25,
        photoScope: 'full_body',
        estimated: {
          gender: true,
          ageGroup: false,
          heightCm: true,
          weightKg: true,
          bodyFatPct: false,
        },
      },
      bodyEstimate: { heightCm: 166, weightKg: 55, confidence: 0.85 },
      prevGender: null,
      prevAgeGroup: '',
      prevBodyFields: empty,
      prevBodyFatPct: 25,
      genderLocked: false,
    });
    assert.equal(partialPhotoApplied.accepted, true);
    assert.equal(partialPhotoApplied.ageGroup, '');
    assert.equal(partialPhotoApplied.bodyFatPct, 25);
    assert.deepEqual(partialPhotoApplied.estimatedFields, {
      ageGroup: false,
      heightCm: true,
      weightKg: true,
      bodyFatPct: false,
    });
    const partialPhotoPatch = buildOnboardingIdentityPatch({
      genderPatch: { gender: 'female', lockGender: true },
      ageGroup: partialPhotoApplied.ageGroup || null,
      ageGroupTouched: partialPhotoApplied.estimatedFields.ageGroup,
      bodyFields: partialPhotoApplied.bodyFields,
      bodyFatPct: partialPhotoApplied.bodyFatPct,
      bodyFatTouched: partialPhotoApplied.estimatedFields.bodyFatPct,
      heightTouched: partialPhotoApplied.estimatedFields.heightCm,
      weightTouched: partialPhotoApplied.estimatedFields.weightKg,
      canonicalBodyShape: 'slim_lean',
      inbodyKey: 'slim',
    });
    assert.deepEqual(partialPhotoPatch, {
      gender: 'female',
      lockGender: true,
      heightCm: 166,
      weightKg: 55,
      inbodyType: 'slim',
      bodyShape: 'slim_lean',
    });

    // Missing `estimated` object means nothing is treated as estimated.
    const missingFlagsApplied = applyOnboardingPhotoEstimate({
      estimate: {
        gender: 'female',
        ageGroup: '20s',
        bodyFatPct: 22.0,
        photoScope: 'full_body',
      },
      bodyEstimate: { heightCm: 166, weightKg: 55, confidence: 0.85 },
      prevGender: null,
      prevAgeGroup: '',
      prevBodyFields: empty,
      prevBodyFatPct: 26,
      genderLocked: false,
    });
    assert.equal(missingFlagsApplied.accepted, false);
    assert.equal(missingFlagsApplied.aiEstimate, null);
    assert.equal(missingFlagsApplied.gender, null);
    assert.equal(missingFlagsApplied.ageGroup, '');
    assert.equal(missingFlagsApplied.bodyFatPct, 26);
    assert.deepEqual(missingFlagsApplied.bodyFields, empty);
    assert.deepEqual(missingFlagsApplied.estimatedFields, {
      ageGroup: false,
      heightCm: false,
      weightKg: false,
      bodyFatPct: false,
    });

    // Account or manually chosen age group must never be replaced by a photo estimate,
    // while an assistant-only placeholder age group can still be replaced.
    const preserveAgeApplied = applyOnboardingPhotoEstimate({
      estimate: {
        gender: 'female',
        ageGroup: '20s',
        bodyFatPct: 22.0,
        photoScope: 'full_body',
        estimated: {
          gender: true,
          ageGroup: true,
          heightCm: true,
          weightKg: true,
          bodyFatPct: true,
        },
      },
      bodyEstimate: { heightCm: 166, weightKg: 55, confidence: 0.85 },
      prevGender: 'female',
      prevAgeGroup: '40s',
      prevBodyFields: empty,
      prevBodyFatPct: 26,
      genderLocked: true,
      ageGroupLocked: true,
    });
    assert.equal(preserveAgeApplied.ageGroup, '40s');
    assert.equal(preserveAgeApplied.estimatedFields.ageGroup, false);
    assert.equal(preserveAgeApplied.bodyFatPct, 22.0);
    assert.equal(preserveAgeApplied.estimatedFields.bodyFatPct, true);

    const replaceAssistantAgeApplied = applyOnboardingPhotoEstimate({
      estimate: {
        gender: 'female',
        ageGroup: '20s',
        bodyFatPct: 22.0,
        photoScope: 'full_body',
        estimated: {
          gender: true,
          ageGroup: true,
          heightCm: true,
          weightKg: true,
          bodyFatPct: true,
        },
      },
      bodyEstimate: { heightCm: 166, weightKg: 55, confidence: 0.85 },
      prevGender: 'female',
      prevAgeGroup: '40s',
      prevBodyFields: empty,
      prevBodyFatPct: 26,
      genderLocked: true,
      ageGroupLocked: false,
    });
    assert.equal(replaceAssistantAgeApplied.ageGroup, '20s');
    assert.equal(replaceAssistantAgeApplied.estimatedFields.ageGroup, true);
    assert.equal(replaceAssistantAgeApplied.bodyFatPct, 22.0);
    assert.equal(replaceAssistantAgeApplied.estimatedFields.bodyFatPct, true);

    assert.equal(
      resolveInitialOnboardingStep(
        {
          id: 1,
          username: 'newmember',
          displayName: 'New Member',
          role: 'member',
          defaultCloset: 'closet_newmember',
          genderLocked: true,
          ageGroup: null,
          heightCm: null,
          garmentCount: 0,
          onboarding: {
            status: 'deferred',
            currentStep: 'closet_seed',
            steps: { photo_capture: 'manual', identity_body: true },
            completedCount: 2,
            totalSteps: 4,
          },
        },
        0
      ),
      'closet_seed'
    );
    assert.equal(
      resolveInitialOnboardingStep(
        {
          id: 2,
          username: 'skippedbody',
          displayName: 'Skipped Body',
          role: 'member',
          defaultCloset: 'closet_skippedbody',
          genderLocked: true,
          ageGroup: null,
          heightCm: null,
          garmentCount: 0,
          onboarding: {
            status: 'not_started',
            currentStep: 'photo_capture',
            steps: { photo_capture: 'manual', identity_body: true },
            completedCount: 2,
            totalSteps: 4,
          },
        },
        0
      ),
      'closet_seed'
    );
  });

  it('keeps omitted body fields null for new members and preserves stored values for existing members in PATCH /auth/onboarding', async () => {
    type UserRow = Record<string, unknown>;
    let row: UserRow = {
      id: 11,
      username: 'new_user',
      role: 'member',
      gender: null,
      gender_locked: 0,
      age_group: null,
      age: null,
      height_cm: null,
      weight_kg: null,
      body_shape: null,
      body_fat_pct: null,
      personal_color: null,
      skin_tone_hex: null,
      handedness: 'right',
      onboarding_status: 'not_started',
      onboarding_step: 'identity_body',
      onboarding_steps_json: '{}',
    };

    const fakeDb = {
      async transaction<T>(fn: () => Promise<T>): Promise<T> {
        return fn();
      },
      prepare(sql: string) {
        return {
          async get() {
            return { ...row };
          },
          async run(...params: unknown[]) {
            if (sql.includes('UPDATE users')) {
              row = {
                ...row,
                gender: params[0],
                gender_locked: params[1],
                age_group: params[2],
                age: params[3],
                height_cm: params[4],
                weight_kg: params[5],
                body_shape: params[6],
                body_fat_pct: params[7],
                personal_color: params[8],
                skin_tone_hex: params[9],
                handedness: params[10],
                onboarding_status: params[11],
                onboarding_step: params[12],
                onboarding_steps_json: params[13],
              };
            }
            return { changes: 1 };
          },
        };
      },
    };

    let patchHandler:
      | ((
          req: { user: { id: number }; headers: Record<string, string>; body: Record<string, unknown> },
          res: {
            statusCode: number;
            payload: unknown;
            status(code: number): unknown;
            json(body: unknown): unknown;
          }
        ) => Promise<unknown>)
      | null = null;
    const fakeRouter = {
      get() {},
      post() {},
      delete() {},
      patch(routePath: string, ...handlers: unknown[]) {
        if (routePath === '/auth/onboarding') {
          patchHandler = handlers[handlers.length - 1] as typeof patchHandler;
        }
      },
    };

    mountOnboardingRoutes(fakeRouter, {
      db: fakeDb,
      saveServerProfileConfig: async () => ({}),
      formatUserPayload: async (u: UserRow) => u,
      requireStrictUserAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
      requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next(),
      resolveAuthorizedClosets: () => ({ ok: true, primaryCloset: 'closet_new_user' }),
      resolveManifestSlotAndGlb: () => ({}),
      parseGarmentRow: (g: unknown) => g,
    });
    assert.ok(patchHandler);

    const callPatch = async (body: Record<string, unknown>) => {
      const res = {
        statusCode: 200,
        payload: null as unknown,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(data: unknown) {
          this.payload = data;
          return this;
        },
      };
      await patchHandler!({ user: { id: 11 }, headers: {}, body }, res);
      return res;
    };

    const skippedRes = await callPatch({
      status: 'in_progress',
      currentStep: 'closet_seed',
      gender: 'female',
      lockGender: true,
      stepsPatch: { identity_body: true },
    });
    assert.equal(skippedRes.statusCode, 200);
    assert.equal(row.gender, 'female');
    assert.equal(row.gender_locked, 1);
    assert.equal(row.age_group, null);
    assert.equal(row.age, null);
    assert.equal(row.height_cm, null);
    assert.equal(row.weight_kg, null);
    assert.equal(row.body_shape, null);
    assert.equal(row.body_fat_pct, null);

    // Body fat alone without height/weight must not invent body_shape from fallback numbers.
    const bfOnlyRes = await callPatch({ bodyFatPct: 24.5 });
    assert.equal(bfOnlyRes.statusCode, 200);
    assert.equal(row.body_fat_pct, 24.5);
    assert.equal(row.height_cm, null);
    assert.equal(row.weight_kg, null);
    assert.equal(row.body_shape, null);

    // Explicit measurements save normally.
    const withFieldsRes = await callPatch({
      ageGroup: '20s',
      heightCm: 165,
      weightKg: 54,
      bodyFatPct: 23.0,
    });
    assert.equal(withFieldsRes.statusCode, 200);
    assert.equal(row.age_group, '20s');
    assert.equal(row.height_cm, 165);
    assert.equal(row.weight_kg, 54);
    assert.equal(row.body_fat_pct, 23.0);
    assert.ok(row.body_shape);

    // Omitting fields later preserves everything already stored.
    const prevShape = row.body_shape;
    const preserveRes = await callPatch({
      status: 'in_progress',
      currentStep: 'closet_seed',
    });
    assert.equal(preserveRes.statusCode, 200);
    assert.equal(row.age_group, '20s');
    assert.equal(row.height_cm, 165);
    assert.equal(row.weight_kg, 54);
    assert.equal(row.body_fat_pct, 23.0);
    assert.equal(row.body_shape, prevShape);
  });

  it('stores null height and weight when POST /auth/register-email receives empty fields', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-empty-signup-'));
    const tmpDbPath = path.join(tmpDir, 'test.db');
    const resultPath = path.join(tmpDir, 'result.json');
    const dbUrl = pathToFileURL(path.join(ROOT, 'server/db.js')).href;
    const cbtUrl = pathToFileURL(path.join(ROOT, 'server/cbtGateService.js')).href;
    const routeUrl = pathToFileURL(path.join(ROOT, 'server/routes/authEmailSignupRoutes.js')).href;

    const script = [
      "import fs from 'node:fs';",
      `const dbMod = await import(${JSON.stringify(dbUrl)});`,
      `const cbtMod = await import(${JSON.stringify(cbtUrl)});`,
      `const routeMod = await import(${JSON.stringify(routeUrl)});`,
      'await dbMod.initDb();',
      'await cbtMod.ensureCbtGateTables(dbMod.default);',
      "const email = 'emptybody@example.com';",
      "const otp = await cbtMod.createEmailOtp(dbMod.default, { email, purpose: 'register' });",
      'const handlers = new Map();',
      'routeMod.registerAuthEmailSignupRoutes({ post(p, h) { handlers.set(p, h); } }, {',
      '  checkRateLimit: () => ({ allowed: true, remaining: 5, retryAfterSec: 0 }),',
      '  checkDistributedRateLimit: async () => ({ allowed: true, remaining: 5, retryAfterSec: 0 }),',
      '  peekRateLimitBlocked: () => ({ blocked: false, retryAfterSec: 0 }),',
      '  rateBuckets: new Map(),',
      "  sanitizeSafeSlug: (raw, fb = 'member') => String(raw || fb).toLowerCase().replace(/[^a-z0-9]/g, '') || fb,",
      '  isDevOtpPreviewAllowed: () => false,',
      "  extractInviteCode: () => '',",
      '  mailerOptions: {},',
      "  issueUserSession: async () => 'test-token',",
      '  formatUserPayload: async (u) => ({ id: u.id, heightCm: u.height_cm, weightKg: u.weight_kg, gender: u.gender }),',
      '  limits: { MAX_DISPATCH_PER_WINDOW: 5, MAX_VERIFY_FAILS_PER_WINDOW: 5, MIN_PASSWORD_LEN: 6, MAX_PASSWORD_LEN: 128, OTP_TTL_MS: 600000, RESEND_COOLDOWN_MS: 60000 },',
      '});',
      'const res = {',
      '  statusCode: 200,',
      '  body: null,',
      '  status(code) { this.statusCode = code; return this; },',
      '  json(payload) { this.body = payload; return this; },',
      '};',
      "await handlers.get('/auth/register-email')({ ip: '127.0.0.1', headers: {}, body: { email, code: otp.code, password: 'secret123', displayName: 'Empty Body', heightCm: '', weightKg: '' } }, res);",
      "const saved = await dbMod.default.prepare('SELECT gender, height_cm, weight_kg FROM users WHERE lower(email) = ?').get(email);",
      'dbMod.closeAndFlushDatabase();',
      `fs.writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify({ statusCode: res.statusCode, saved, user: res.body?.user }));`,
    ].join('\n');

    try {
      execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          AINVENTORY_DB_PATH: tmpDbPath,
          FORCE_SQLJS: '1',
          DATABASE_URL: '',
          CBT_INVITE_GATE_ENABLED: 'false',
          NODE_ENV: 'test',
        },
      });
      const result = JSON.parse(fs.readFileSync(resultPath, 'utf8')) as {
        statusCode: number;
        saved: { gender: string | null; height_cm: number | null; weight_kg: number | null };
        user: { gender: string | null; heightCm: number | null; weightKg: number | null };
      };
      assert.equal(result.statusCode, 201);
      assert.deepEqual(result.saved, { gender: null, height_cm: null, weight_kg: null });
      assert.equal(result.user.heightCm, null);
      assert.equal(result.user.weightKg, null);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('marks average fitting values as estimated and prevents writing them back to the account', () => {
    resetAvatarSpecMemorySnapshot();
    const base = getDefaultAvatarSpec('masculine');
    const marked = sanitizeAvatarSpec({
      ...base,
      anthropometrics: { ...base.anthropometrics, heightEstimated: true, weightEstimated: true },
    });
    assert.equal(marked.anthropometrics.heightEstimated, true);
    assert.equal(marked.anthropometrics.weightEstimated, true);
    assert.equal(computeAvatarConfigHash(marked), computeAvatarConfigHash(base));

    const clearedHeight = sanitizeAvatarSpec({
      ...marked,
      anthropometrics: { ...marked.anthropometrics, heightEstimated: false },
    });
    assert.equal(clearedHeight.anthropometrics.heightEstimated, undefined);
    assert.equal(clearedHeight.anthropometrics.weightEstimated, true);

    const bridgedMissing = bridgeLegacyPropsToAvatarSpec({
      user: { gender: 'male', heightCm: null, weightKg: null },
      bodySpec: { gender: 'male', heightCm: 176, weightKg: 70 },
    }).spec;
    assert.equal(bridgedMissing.anthropometrics.heightCm, 176);
    assert.equal(bridgedMissing.anthropometrics.weightKg, 70);
    assert.equal(bridgedMissing.anthropometrics.heightEstimated, true);
    assert.equal(bridgedMissing.anthropometrics.weightEstimated, true);
    const legacyFromMissing = avatarSpecToLegacyBodySpec(bridgedMissing, 'male');
    assert.equal(legacyFromMissing.heightEstimated, true);
    assert.equal(legacyFromMissing.weightEstimated, true);

    const bridgedPartial = bridgeLegacyPropsToAvatarSpec({
      user: { gender: 'male', heightCm: 180, weightKg: null },
      bodySpec: { gender: 'male', heightCm: 180, weightKg: 70 },
    }).spec;
    assert.equal(bridgedPartial.anthropometrics.heightEstimated, undefined);
    assert.equal(bridgedPartial.anthropometrics.weightEstimated, true);

    const bridgedSaved = bridgeLegacyPropsToAvatarSpec({
      user: { gender: 'male', heightCm: 180, weightKg: 74 },
      bodySpec: { gender: 'male', heightCm: 180, weightKg: 74 },
    }).spec;
    assert.equal(bridgedSaved.anthropometrics.heightEstimated, undefined);
    assert.equal(bridgedSaved.anthropometrics.weightEstimated, undefined);

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    assert.match(appSrc, /resolveProfileBodySavePatch\(/);
    assert.match(appSrc, /heightEstimated: !hasAccountHeight/);
    assert.match(appSrc, /weightEstimated: !hasAccountWeight/);

    const loginSrc = fs.readFileSync(path.join(ROOT, 'src/components/LoginView.jsx'), 'utf8');
    assert.match(loginSrc, /const \[regHeightCm, setRegHeightCm\] = useState\(''\);/);
    assert.match(loginSrc, /const \[regWeightKg, setRegWeightKg\] = useState\(''\);/);
    assert.doesNotMatch(loginSrc, /heightCm:\s*Number\(regHeightCm\) \|\| undefined/);
    assert.doesNotMatch(loginSrc, /weightKg:\s*Number\(regWeightKg\) \|\| undefined/);

    const controlsSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/AvatarStudioControls.jsx'),
      'utf8'
    );
    assert.match(
      controlsSrc,
      /키와 몸무게를 아직 안 적어서 평균으로 그렸어요\. 적으면 내 몸에 맞춰요\./
    );
    assert.match(controlsSrc, /tx\(lang, '추정', 'estimated'\)/);
    assert.match(controlsSrc, /onPointerCancel=\{handlePointerCancel\}/);
    assert.match(controlsSrc, /shouldCommitSliderValue\(/);

    const statsSrc = fs.readFileSync(path.join(ROOT, 'src/components/StatsView.jsx'), 'utf8');
    assert.match(statsSrc, /tx\(lang, '추정', 'estimated'\)/);

    const settingsSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/AccountSettingsSheet.jsx'),
      'utf8'
    );
    assert.match(settingsSrc, /tx\(lang, '추정', 'estimated'\)/);

    const viewerSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/Studio2DFittingViewer.jsx'),
      'utf8'
    );
    assert.match(viewerSrc, /평균 키와 몸무게로 그린 추정 그림이에요/);
    assert.match(viewerSrc, /Drawn with average height and weight \(estimated\)/);
    assert.match(viewerSrc, /data-vton-estimated-size-banner="true"/);

    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/SkinToneAnalysisModal.jsx'),
      'utf8'
    );
    assert.match(modalSrc, /draftSpec\.anthropometrics\.heightEstimated \?/);
    assert.match(modalSrc, /draftSpec\.anthropometrics\.weightEstimated \?/);
  });

  it('echoes request hints with estimated flags false and returns null without hints from POST /auth/onboarding/analyze-photo', async () => {
    type AnalyzePayload = {
      estimate: {
        gender: string | null;
        ageGroup: string | null;
        heightCm: number | null;
        weightKg: number | null;
        bodyFatPct: number | null;
        estimated: Record<string, boolean>;
      };
    };
    type AnalyzeHandler = (
      req: {
        user: { id: number; role: string };
        ip: string;
        headers: Record<string, string>;
        body: Record<string, unknown>;
      },
      res: {
        statusCode: number;
        payload: AnalyzePayload | null;
        setHeader(): void;
        status(code: number): unknown;
        json(body: unknown): unknown;
      }
    ) => Promise<unknown>;

    const analyzeHandlers = new Map<string, AnalyzeHandler>();
    const fakeRouter = {
      get() {},
      patch() {},
      delete() {},
      post(routePath: string, ...handlers: unknown[]) {
        if (routePath === '/auth/onboarding/analyze-photo') {
          analyzeHandlers.set(routePath, handlers[handlers.length - 1] as AnalyzeHandler);
        }
      },
    };

    const fakeDb = {
      prepare() {
        return {
          async get() {
            return {
              id: 7,
              role: 'member',
              gender: null,
              gender_locked: 0,
              age_group: null,
              age: null,
              ai_processing_consent_at: null,
            };
          },
          async run() {
            return { changes: 0 };
          },
        };
      },
    };

    mountOnboardingRoutes(fakeRouter, {
      db: fakeDb,
      saveServerProfileConfig: async () => ({}),
      formatUserPayload: async (u: unknown) => u,
      requireStrictUserAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
      requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next(),
      resolveAuthorizedClosets: () => ({ ok: true, primaryCloset: 'closet_u' }),
      resolveManifestSlotAndGlb: () => ({}),
      parseGarmentRow: (g: unknown) => g,
    });
    const analyzeHandler = analyzeHandlers.get('/auth/onboarding/analyze-photo');
    assert.ok(analyzeHandler);

    const res: {
      statusCode: number;
      payload: AnalyzePayload | null;
      setHeader(): void;
      status(code: number): unknown;
      json(data: unknown): unknown;
    } = {
      statusCode: 200,
      payload: null,
      setHeader() {},
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(data: unknown) {
        this.payload = data as AnalyzePayload;
        return this;
      },
    };

    await analyzeHandler(
      {
        user: { id: 7, role: 'member' },
        ip: '127.0.0.1',
        headers: {},
        body: { imageDataUrl: 'data:image/png;base64,AA==' },
      },
      res
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload?.estimate.gender, null);
    assert.equal(res.payload?.estimate.ageGroup, null);
    assert.equal(res.payload?.estimate.heightCm, null);
    assert.equal(res.payload?.estimate.weightKg, null);
    assert.equal(res.payload?.estimate.bodyFatPct, null);
    assert.deepEqual(res.payload?.estimate.estimated, {
      gender: false,
      ageGroup: false,
      heightCm: false,
      weightKg: false,
      bodyFatPct: false,
    });

    const hintedRes: {
      statusCode: number;
      payload: AnalyzePayload | null;
      setHeader(): void;
      status(code: number): unknown;
      json(data: unknown): unknown;
    } = {
      statusCode: 200,
      payload: null,
      setHeader() {},
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(data: unknown) {
        this.payload = data as AnalyzePayload;
        return this;
      },
    };
    await analyzeHandler(
      {
        user: { id: 7, role: 'member' },
        ip: '127.0.0.1',
        headers: {},
        body: {
          imageDataUrl: 'data:image/png;base64,AA==',
          hintGender: 'female',
          hintAgeGroup: '40s',
          hintBodyFatPct: 24.5,
        },
      },
      hintedRes
    );
    assert.equal(hintedRes.statusCode, 200);
    assert.equal(hintedRes.payload?.estimate.gender, 'female');
    assert.equal(hintedRes.payload?.estimate.ageGroup, '40s');
    assert.equal(hintedRes.payload?.estimate.bodyFatPct, 24.5);
    assert.equal(hintedRes.payload?.estimate.heightCm, null);
    assert.equal(hintedRes.payload?.estimate.weightKg, null);
    assert.deepEqual(hintedRes.payload?.estimate.estimated, {
      gender: false,
      ageGroup: false,
      heightCm: false,
      weightKg: false,
      bodyFatPct: false,
    });

    // When AI returns height/weight only (no ageGroup, no estimatedBodyFatPct),
    // the server must keep ageGroup and bodyFatPct null instead of filling 30s or average body fat.
    const analyzeAiHandlers = new Map<string, AnalyzeHandler>();
    const fakeAiRouter = {
      get() {},
      patch() {},
      delete() {},
      post(routePath: string, ...handlers: unknown[]) {
        if (routePath === '/auth/onboarding/analyze-photo') {
          analyzeAiHandlers.set(routePath, handlers[handlers.length - 1] as AnalyzeHandler);
        }
      },
    };
    const consentedDb = {
      prepare(sql: string) {
        return {
          async get() {
            if (sql.includes('FROM users')) {
              return {
                id: 8,
                role: 'member',
                gender: null,
                gender_locked: 0,
                age_group: null,
                age: null,
                ai_processing_consent_at: '2026-12-27T00:00:00.000Z',
              };
            }
            return { used_units: 0 };
          },
          async run() {
            return { changes: 1 };
          },
        };
      },
      async exec() {},
    };
    mountOnboardingRoutes(fakeAiRouter, {
      db: consentedDb,
      saveServerProfileConfig: async () => ({}),
      formatUserPayload: async (u: unknown) => u,
      requireStrictUserAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
      requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next(),
      resolveAuthorizedClosets: () => ({ ok: true, primaryCloset: 'closet_u' }),
      resolveManifestSlotAndGlb: () => ({}),
      parseGarmentRow: (g: unknown) => g,
      onboardingPhotoAnalyzer: async () => ({
        gender: 'female',
        ageGroup: null,
        heightCm: 165,
        weightKg: 54,
        estimatedBodyFatPct: null,
        photoScope: 'full_body',
        confidence: 0.85,
      }),
    });
    const analyzeWithAiHandler = analyzeAiHandlers.get('/auth/onboarding/analyze-photo');
    assert.ok(analyzeWithAiHandler);
    const aiRes: {
      statusCode: number;
      payload: AnalyzePayload | null;
      setHeader(): void;
      status(code: number): unknown;
      json(data: unknown): unknown;
    } = {
      statusCode: 200,
      payload: null,
      setHeader() {},
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(data: unknown) {
        this.payload = data as AnalyzePayload;
        return this;
      },
    };
    await analyzeWithAiHandler(
      {
        user: { id: 8, role: 'member' },
        ip: '127.0.0.1',
        headers: {},
        body: { imageDataUrl: 'data:image/png;base64,AA==', hintAgeGroup: '40s' },
      },
      aiRes
    );
    assert.equal(aiRes.statusCode, 200);
    assert.equal(aiRes.payload?.estimate.gender, 'female');
    assert.equal(aiRes.payload?.estimate.heightCm, 165);
    assert.equal(aiRes.payload?.estimate.weightKg, 54);
    assert.equal(aiRes.payload?.estimate.ageGroup, '40s');
    assert.equal(aiRes.payload?.estimate.bodyFatPct, null);
    assert.deepEqual(aiRes.payload?.estimate.estimated, {
      gender: true,
      ageGroup: false,
      heightCm: true,
      weightKg: true,
      bodyFatPct: false,
    });
  });

  it('ignores unchanged presses and pointercancel, and never clamps an unedited stored 180 kg weight', () => {
    // Press without change and pointercancel while scrolling must never commit.
    assert.equal(shouldCommitSliderValue(70, 70, false), false);
    assert.equal(shouldCommitSliderValue(70, 74, true), false);
    assert.equal(shouldCommitSliderValue(70, 70, true), false);
    assert.equal(shouldCommitSliderValue(70, 74, false), true);

    // Stored 180 kg stays 180 kg in the fitting spec; saving another field must NOT send weight_kg.
    const clampedSpec = sanitizeAvatarSpec({
      ...getDefaultAvatarSpec('masculine'),
      archetypePreset: 'athletic',
      anthropometrics: {
        ...getDefaultAvatarSpec('masculine').anthropometrics,
        heightCm: 180,
        weightKg: 180,
      },
    });
    assert.equal(clampedSpec.anthropometrics.weightKg, 180);
    const legacyFromClamped = avatarSpecToLegacyBodySpec(clampedSpec, 'male');
    assert.equal(legacyFromClamped.heightEdited, false);
    assert.equal(legacyFromClamped.weightEdited, false);

    const shapeOnlyPatch = resolveProfileBodySavePatch({
      nextSpec: legacyFromClamped,
      user: {
        gender: 'male',
        genderLocked: true,
        heightCm: 180,
        weightKg: 180,
        bodyShape: 'standard_balanced',
        handedness: 'right',
      },
      bodySpec: { bodyShape: 'standard_balanced' },
      resolvedGender: 'male',
      shouldMarkConfirmed: false,
      handedness: undefined,
    });
    assert.deepEqual(shapeOnlyPatch, { body_shape: 'muscular' });
    assert.equal('weight_kg' in shapeOnlyPatch, false);
    assert.equal('height_cm' in shapeOnlyPatch, false);

    // Editing only height sends height_cm and still leaves stored 180 kg untouched.
    const heightOnlySpec = sanitizeAvatarSpec({
      ...clampedSpec,
      anthropometrics: {
        ...clampedSpec.anthropometrics,
        heightCm: 182,
        heightEdited: true,
      },
    });
    const heightOnlyPatch = resolveProfileBodySavePatch({
      nextSpec: avatarSpecToLegacyBodySpec(heightOnlySpec, 'male'),
      user: {
        gender: 'male',
        genderLocked: true,
        heightCm: 180,
        weightKg: 180,
        bodyShape: 'muscular',
      },
      bodySpec: { bodyShape: 'muscular' },
      resolvedGender: 'male',
      shouldMarkConfirmed: false,
      handedness: undefined,
    });
    assert.deepEqual(heightOnlyPatch, { height_cm: 182 });
    assert.equal('weight_kg' in heightOnlyPatch, false);

    // Estimated untouched averages never write to the account.
    const estSpec = sanitizeAvatarSpec({
      ...getDefaultAvatarSpec('masculine'),
      anthropometrics: {
        ...getDefaultAvatarSpec('masculine').anthropometrics,
        heightEstimated: true,
        weightEstimated: true,
      },
    });
    const estPatch = resolveProfileBodySavePatch({
      nextSpec: avatarSpecToLegacyBodySpec(estSpec, 'male'),
      user: {
        gender: 'male',
        genderLocked: true,
        heightCm: null,
        weightKg: null,
        bodyShape: null,
      },
      bodySpec: { bodyShape: 'standard_balanced' },
      resolvedGender: 'male',
      shouldMarkConfirmed: false,
      handedness: undefined,
    });
    assert.deepEqual(estPatch, {});
  });

  it('uses shared height/weight limits, preserves stored 180 kg, limits figure drawing, and exposes the notice', () => {
    assert.deepEqual(BODY_MEASUREMENT_LIMITS, BODY_LIMITS);
    assert.deepEqual(BODY_MEASUREMENT_LIMITS, {
      heightCm: { min: 100, max: 230 },
      weightKg: { min: 30, max: 200 },
    });
    assert.deepEqual(FIGURE_DRAWING_LIMITS, {
      heightCm: { min: 150, max: 198 },
      weightKg: { min: 35, max: 160 },
    });

    assert.equal(sanitizeBodySpec({ gender: 'male', heightCm: 180, weightKg: 180 }).weightKg, 180);
    // Stored values outside BODY_LIMITS stay intact when displayed.
    assert.equal(sanitizeBodySpec({ gender: 'male', heightCm: 95, weightKg: 20 }).heightCm, 95);
    assert.equal(sanitizeBodySpec({ gender: 'male', heightCm: 95, weightKg: 20 }).weightKg, 20);
    assert.equal(sanitizeBodySpec({ gender: 'male', heightCm: 240, weightKg: 210 }).heightCm, 240);
    assert.equal(sanitizeBodySpec({ gender: 'male', heightCm: 240, weightKg: 210 }).weightKg, 210);

    resetAvatarSpecMemorySnapshot();
    const bridged = bridgeLegacyPropsToAvatarSpec({
      user: { gender: 'male', heightCm: 180, weightKg: 180, isSampleDemo: false },
    });
    assert.equal(bridged.spec.anthropometrics.weightKg, 180);
    assert.equal(
      normalizeGenderNeutralProfile({
        user: { id: 1, gender: 'male', heightCm: 180, weightKg: 180, isSampleDemo: false },
        avatarSpec: bridged.spec,
      }).weightKg,
      180
    );

    const specAt160 = sanitizeAvatarSpec({
      ...getDefaultAvatarSpec('masculine'),
      anthropometrics: {
        ...getDefaultAvatarSpec('masculine').anthropometrics,
        heightCm: 220,
        weightKg: 160,
      },
    });
    const specAt180 = sanitizeAvatarSpec({
      ...specAt160,
      anthropometrics: {
        ...specAt160.anthropometrics,
        heightCm: 220,
        weightKg: 180,
      },
    });
    const m160 = resolveCoupledBodyMetrics(specAt160);
    const m180 = resolveCoupledBodyMetrics(specAt180);
    assert.equal(m180.bmiSoftIndex, m160.bmiSoftIndex);
    assert.equal(m180.waistHalfWidth, m160.waistHalfWidth);
    assert.equal(m180.shoulderHalfWidth, m160.shoulderHalfWidth);
    assert.equal(m180.thighRadius, m160.thighRadius);
    assert.equal(m180.heightScale, m160.heightScale);
    assert.ok(m180.bmi > m160.bmi);

    for (const [h, w] of [
      [120, 30],
      [120, 200],
      [220, 30],
      [220, 200],
    ] as const) {
      const m = resolveCoupledBodyMetrics(
        sanitizeAvatarSpec({
          ...getDefaultAvatarSpec('androgynous'),
          anthropometrics: {
            ...getDefaultAvatarSpec('androgynous').anthropometrics,
            heightCm: h,
            weightKg: w,
          },
        })
      );
      assert.ok(Number.isFinite(m.waistHalfWidth) && m.waistHalfWidth > 0);
      assert.ok(Number.isFinite(m.shoulderHalfWidth) && m.shoulderHalfWidth > 0);
      assert.ok(Number.isFinite(m.thighRadius) && m.thighRadius > 0);
      assert.ok(Number.isFinite(m.footLength) && m.footLength > 0);
    }

    assert.equal(
      getFigureDrawingLimitNotice('weightKg', 180, 'ko'),
      '그림은 160kg까지만 반영돼요'
    );
    assert.equal(
      getFigureDrawingLimitNotice('weightKg', 180, 'en'),
      'The figure only goes up to 160 kg'
    );
    assert.equal(getFigureDrawingLimitNotice('weightKg', 160, 'ko'), '');
    assert.equal(
      getFigureDrawingLimitNotice('heightCm', 210, 'ko'),
      '그림은 198cm까지만 반영돼요'
    );
    assert.equal(
      getFigureDrawingLimitNotice('heightCm', 140, 'en'),
      'The figure only goes down to 150 cm'
    );

    const sliderSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/AvatarStudioControls.jsx'),
      'utf8'
    );
    assert.match(sliderSrc, /BODY_MEASUREMENT_LIMITS\.weightKg\.max/);
    assert.match(sliderSrc, /BODY_MEASUREMENT_LIMITS\.heightCm\.max/);
    assert.match(sliderSrc, /displayValue=\{currentWeightKg\}/);
    assert.match(sliderSrc, /footerNote=\{weightLimitNote\}/);
    assert.match(sliderSrc, /data-body-limit-note=\{sliderKey\}/);
  });

  it('persists bodyEstimated with fitting slices so archive and comparison keep the fact after account edits', async () => {
    const imgUrl = 'data:image/png;base64,iVBORw0KGgo=';
    const estProfile = normalizeGenderNeutralProfile({
      user: { id: 42, gender: 'male', heightCm: null, weightKg: null, isSampleDemo: false },
    });
    assert.equal(estProfile.bodyEstimated, true);

    const measuredProfile = normalizeGenderNeutralProfile({
      user: { id: 42, gender: 'male', heightCm: 178, weightKg: 74, isSampleDemo: false },
    });
    assert.equal(measuredProfile.bodyEstimated, false);

    try {
      await clearAllCachedAiVtonSlices();
      const keyEst = buildAiVtonCacheKey({
        avatarConfigHash: 'av_est_test',
        outfitComboId: 'outfit_est_1',
        styleMode: 'photorealistic',
        effectiveWeather: 'clear',
        angleDeg: 0,
      });
      const keyKnown = buildAiVtonCacheKey({
        avatarConfigHash: 'av_known_test',
        outfitComboId: 'outfit_known_1',
        styleMode: 'photorealistic',
        effectiveWeather: 'clear',
        angleDeg: 0,
      });
      const keyLegacy = buildAiVtonCacheKey({
        avatarConfigHash: 'av_legacy_test',
        outfitComboId: 'outfit_legacy_1',
        styleMode: 'photorealistic',
        effectiveWeather: 'clear',
        angleDeg: 0,
      });

      await persistAiVtonSlices([
        {
          cacheKey: keyEst,
          avatarConfigHash: 'av_est_test',
          outfitComboId: 'outfit_est_1',
          styleMode: 'photorealistic',
          angleDeg: 0,
          weatherMood: 'clear',
          effectiveWeather: 'clear',
          imageUrl: imgUrl,
          outfitLabel: 'Estimated look',
          garmentLabels: ['Coat'],
          equippedCount: 1,
          bodyEstimated: estProfile.bodyEstimated,
          model: 'test-model',
          updatedAt: 3000,
        },
        {
          cacheKey: keyKnown,
          avatarConfigHash: 'av_known_test',
          outfitComboId: 'outfit_known_1',
          styleMode: 'photorealistic',
          angleDeg: 0,
          weatherMood: 'clear',
          effectiveWeather: 'clear',
          imageUrl: imgUrl,
          outfitLabel: 'Measured look',
          garmentLabels: ['Shirt'],
          equippedCount: 1,
          bodyEstimated: measuredProfile.bodyEstimated,
          model: 'test-model',
          updatedAt: 2000,
        },
        {
          cacheKey: keyLegacy,
          avatarConfigHash: 'av_legacy_test',
          outfitComboId: 'outfit_legacy_1',
          styleMode: 'photorealistic',
          angleDeg: 0,
          weatherMood: 'clear',
          effectiveWeather: 'clear',
          imageUrl: imgUrl,
          outfitLabel: 'Legacy look',
          garmentLabels: ['Jacket'],
          equippedCount: 1,
          model: 'test-model',
          updatedAt: 1000,
        },
      ]);

      // Even after the member later fills in real measurements, stored entries keep their own fact.
      const updatedAccountProfile = normalizeGenderNeutralProfile({
        user: { id: 42, gender: 'male', heightCm: 180, weightKg: 75, isSampleDemo: false },
      });
      assert.equal(updatedAccountProfile.bodyEstimated, false);

      const history = await listCachedAiVtonOutfits(20);
      const estEntry = history.find((it) => it.outfitComboId === 'outfit_est_1');
      const knownEntry = history.find((it) => it.outfitComboId === 'outfit_known_1');
      const legacyEntry = history.find((it) => it.outfitComboId === 'outfit_legacy_1');

      assert.equal(estEntry?.bodyEstimated, true);
      assert.equal(knownEntry?.bodyEstimated, false);
      assert.equal(legacyEntry?.bodyEstimated, undefined);
    } finally {
      await clearAllCachedAiVtonSlices();
    }

    const viewerSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/Studio2DFittingViewer.jsx'),
      'utf8'
    );
    assert.match(viewerSrc, /data-vton-pinned-estimated="true"/);
    assert.match(viewerSrc, /data-vton-history-estimated="true"/);
    assert.match(viewerSrc, /pictureBodyEstimated=\{activePictureBodyEstimated\}/);
    assert.match(viewerSrc, /storedBodyEstimated: pinnedHistoryItem\.bodyEstimated/);
    assert.match(viewerSrc, /storedBodyEstimated: item\.bodyEstimated,/);
    assert.match(viewerSrc, /activePictureBodyEstimated === true/);

    const boardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/EditorialFlatLayBoard.jsx'),
      'utf8'
    );
    assert.match(boardSrc, /data-compare-estimated=/);
    assert.match(boardSrc, /pictureBodyEstimated === true/);
  });

  it('stores 110 cm and 190 kg, refuses 240 cm with limit text, and keeps stored 95 cm untouched across saves', async () => {
    // 1. Client validation and save patch accept 110 cm and 190 kg and refuse 240 cm with limit text.
    assert.deepEqual(validateHeightCmInput('110', 'ko'), { valid: true, heightCm: 110 });
    const rejected240Ko = validateHeightCmInput('240', 'ko');
    assert.equal(rejected240Ko.valid, false);
    if (!rejected240Ko.valid) {
      assert.match(rejected240Ko.message, /100/);
      assert.match(rejected240Ko.message, /230/);
    }
    const rejected240En = validateHeightCmInput('240', 'en');
    assert.equal(rejected240En.valid, false);
    if (!rejected240En.valid) {
      assert.match(rejected240En.message, /100/);
      assert.match(rejected240En.message, /230/);
    }

    const shared240 = validateBodyMeasurementInput('heightCm', 240);
    assert.equal(shared240.ok, false);
    if (!shared240.ok) {
      assert.match(shared240.message, /100/);
      assert.match(shared240.message, /230/);
      assert.match(shared240.messageEn, /100/);
      assert.match(shared240.messageEn, /230/);
    }

    const acceptPatch = resolveProfileBodySavePatch({
      nextSpec: {
        heightCm: 110,
        weightKg: 190,
        heightEdited: true,
        weightEdited: true,
      },
      user: { gender: 'male', genderLocked: true, heightCm: 170, weightKg: 70 },
      bodySpec: { bodyShape: 'standard_balanced' },
      resolvedGender: 'male',
      shouldMarkConfirmed: false,
      handedness: undefined,
    });
    assert.deepEqual(acceptPatch, { height_cm: 110, weight_kg: 190 });

    // 2. Stored 95 cm stays 95 everywhere on screen and is omitted when saving another field.
    resetAvatarSpecMemorySnapshot();
    assert.equal(sanitizeBodySpec({ gender: 'male', heightCm: 95, weightKg: 70 }).heightCm, 95);
    assert.equal(
      sanitizeAvatarSpec({
        ...getDefaultAvatarSpec('masculine'),
        anthropometrics: { ...getDefaultAvatarSpec('masculine').anthropometrics, heightCm: 95, weightKg: 70 },
      }).anthropometrics.heightCm,
      95
    );
    const bridged95 = bridgeLegacyPropsToAvatarSpec({
      user: { gender: 'male', heightCm: 95, weightKg: 70, isSampleDemo: false },
    });
    assert.equal(bridged95.spec.anthropometrics.heightCm, 95);
    assert.equal(bridged95.spec.anthropometrics.heightEstimated, undefined);
    assert.equal(
      normalizeGenderNeutralProfile({
        user: { id: 9, gender: 'male', heightCm: 95, weightKg: 70, isSampleDemo: false },
        avatarSpec: bridged95.spec,
      }).heightCm,
      95
    );
    assert.equal(createInitialBodyFieldsState(95, 70).heightInput, '95');
    assert.equal(
      getFigureDrawingLimitNotice('heightCm', 95, 'ko'),
      '그림은 150cm부터만 반영돼요'
    );

    const saveOtherWith95Patch = resolveProfileBodySavePatch({
      nextSpec: {
        heightCm: 95,
        weightKg: 190,
        heightEdited: false,
        weightEdited: true,
      },
      user: { gender: 'male', genderLocked: true, heightCm: 95, weightKg: 70 },
      bodySpec: { bodyShape: 'standard_balanced' },
      resolvedGender: 'male',
      shouldMarkConfirmed: false,
      handedness: undefined,
    });
    assert.deepEqual(saveOtherWith95Patch, { weight_kg: 190 });
    assert.equal('height_cm' in saveOtherWith95Patch, false);

    // 3. PATCH /auth/onboarding preserves stored 95 cm, accepts 110 cm / 190 kg, and refuses 240 cm.
    const row: Record<string, unknown> = {
      id: 95,
      role: 'member',
      gender: 'male',
      gender_locked: 1,
      age_group: '30s',
      age: null,
      height_cm: 95,
      weight_kg: 70,
      body_shape: 'standard_balanced',
      body_fat_pct: null,
      personal_color: 'autumn_warm',
      skin_tone_hex: '#DFBA9B',
      handedness: 'right',
      onboarding_status: 'in_progress',
      onboarding_step: 'identity_body',
      onboarding_steps_json: '{}',
    };
    type PatchHandler = (
      req: { user: { id: number }; headers: Record<string, string>; body: Record<string, unknown> },
      res: { statusCode: number; payload: unknown; status(c: number): unknown; json(b: unknown): unknown }
    ) => Promise<unknown>;
    const patchHandlers = new Map<string, PatchHandler>();
    mountOnboardingRoutes(
      {
        get() {},
        post() {},
        delete() {},
        patch(routePath: string, ...handlers: unknown[]) {
          patchHandlers.set(routePath, handlers[handlers.length - 1] as PatchHandler);
        },
      },
      {
        db: {
          async transaction<T>(fn: () => Promise<T>): Promise<T> {
            return fn();
          },
          prepare(sql: string) {
            return {
              async get() {
                return { ...row };
              },
              async run(...args: unknown[]) {
                if (sql.includes('UPDATE users')) {
                  row.height_cm = args[4];
                  row.weight_kg = args[5];
                }
                return { changes: 1 };
              },
            };
          },
        },
        saveServerProfileConfig: async () => ({}),
        formatUserPayload: async (u: unknown) => u,
        requireStrictUserAuth: (_req: unknown, _res: unknown, next: () => void) => next(),
        requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next(),
        resolveAuthorizedClosets: () => ({ ok: true, primaryCloset: 'closet_u' }),
        resolveManifestSlotAndGlb: () => ({}),
        parseGarmentRow: (g: unknown) => g,
      }
    );
    const patchHandler = patchHandlers.get('/auth/onboarding');
    assert.ok(patchHandler);
    const runPatch = async (body: Record<string, unknown>) => {
      const res: { statusCode: number; payload: { error?: string } | null; status(c: number): unknown; json(b: unknown): unknown } = {
        statusCode: 200,
        payload: null,
        status(c: number) {
          this.statusCode = c;
          return this;
        },
        json(b: unknown) {
          this.payload = b as { error?: string };
          return this;
        },
      };
      await patchHandler({ user: { id: 95 }, headers: {}, body }, res);
      return res;
    };

    const keep95Res = await runPatch({ weightKg: 190 });
    assert.equal(keep95Res.statusCode, 200);
    assert.equal(row.height_cm, 95);
    assert.equal(row.weight_kg, 190);

    const refuse240Res = await runPatch({ heightCm: 240 });
    assert.equal(refuse240Res.statusCode, 400);
    assert.match(String(refuse240Res.payload?.error || ''), /100/);
    assert.match(String(refuse240Res.payload?.error || ''), /230/);
    assert.equal(row.height_cm, 95);

    const save110Res = await runPatch({ heightCm: 110 });
    assert.equal(save110Res.statusCode, 200);
    assert.equal(row.height_cm, 110);

    // 4. POST /auth/profile and POST /auth/register-email share the same limits in an isolated DB.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainvtry-body-limits-'));
    const tmpDbPath = path.join(tmpDir, 'test.db');
    const resultPath = path.join(tmpDir, 'result.json');
    const dbUrl = pathToFileURL(path.join(ROOT, 'server/db.js')).href;
    const cbtUrl = pathToFileURL(path.join(ROOT, 'server/cbtGateService.js')).href;
    const profileRouteUrl = pathToFileURL(path.join(ROOT, 'server/routes/authAccountProfileRoutes.js')).href;
    const signupRouteUrl = pathToFileURL(path.join(ROOT, 'server/routes/authEmailSignupRoutes.js')).href;

    const script = [
      "import fs from 'node:fs';",
      `const dbMod = await import(${JSON.stringify(dbUrl)});`,
      `const cbtMod = await import(${JSON.stringify(cbtUrl)});`,
      `const profileMod = await import(${JSON.stringify(profileRouteUrl)});`,
      `const signupMod = await import(${JSON.stringify(signupRouteUrl)});`,
      'await dbMod.initDb();',
      'await cbtMod.ensureCbtGateTables(dbMod.default);',
      "await dbMod.default.prepare(\"INSERT INTO users (username, email, password_hash, display_name, role, default_closet, closet_name, gender, height_cm, weight_kg, profile_completed) VALUES ('legacy95', 'legacy95@example.com', 'x', 'Legacy 95', 'member', 'closet_legacy95', 'Legacy', 'male', 95, 70, 1)\").run();",
      "const u = await dbMod.default.prepare(\"SELECT id FROM users WHERE username = 'legacy95'\").get();",
      'const profileHandlers = new Map();',
      'const noop = (_req, _res, next) => next();',
      'profileMod.registerAuthAccountProfileRoutes({ post(p, ...hs) { profileHandlers.set(p, hs[hs.length - 1]); }, put() {}, patch() {}, get() {}, delete() {} }, {',
      '  requireStrictUserAuth: noop,',
      '  requirePermission: () => noop,',
      '  canWriteClosetOwner: () => false,',
      '  checkRateLimit: () => ({ allowed: true, remaining: 5, retryAfterSec: 0 }),',
      '  unlinkUploadIfUnreferenced: async () => {},',
      '  formatUserPayload: async (r) => ({ id: r.id, heightCm: r.height_cm, weightKg: r.weight_kg }),',
      '  limits: { MIN_PASSWORD_LEN: 6, MAX_PASSWORD_LEN: 128, MAX_WARDROBE_REGEN_PER_WINDOW: 5 },',
      '});',
      'const callProfile = async (body) => {',
      '  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };',
      "  await profileHandlers.get('/auth/profile')({ path: '/auth/profile', user: { id: u.id, role: 'member' }, headers: {}, ip: '127.0.0.1', body }, res);",
      '  return res;',
      '};',
      'const keep95 = await callProfile({ weight_kg: 190 });',
      "const afterKeep95 = await dbMod.default.prepare('SELECT height_cm, weight_kg FROM users WHERE id = ?').get(u.id);",
      'const refuse240 = await callProfile({ height_cm: 240 });',
      "const afterRefuse240 = await dbMod.default.prepare('SELECT height_cm, weight_kg FROM users WHERE id = ?').get(u.id);",
      'const save110 = await callProfile({ height_cm: 110 });',
      "const afterSave110 = await dbMod.default.prepare('SELECT height_cm, weight_kg FROM users WHERE id = ?').get(u.id);",
      'const signupHandlers = new Map();',
      'signupMod.registerAuthEmailSignupRoutes({ post(p, h) { signupHandlers.set(p, h); } }, {',
      '  checkRateLimit: () => ({ allowed: true, remaining: 5, retryAfterSec: 0 }),',
      '  checkDistributedRateLimit: async () => ({ allowed: true, remaining: 5, retryAfterSec: 0 }),',
      '  peekRateLimitBlocked: () => ({ blocked: false, retryAfterSec: 0 }),',
      '  rateBuckets: new Map(),',
      "  sanitizeSafeSlug: (raw, fb = 'member') => String(raw || fb).toLowerCase().replace(/[^a-z0-9]/g, '') || fb,",
      '  isDevOtpPreviewAllowed: () => false,',
      "  extractInviteCode: () => '',",
      '  mailerOptions: {},',
      "  issueUserSession: async () => 'test-token',",
      '  formatUserPayload: async (r) => ({ id: r.id, heightCm: r.height_cm, weightKg: r.weight_kg }),',
      '  limits: { MAX_DISPATCH_PER_WINDOW: 5, MAX_VERIFY_FAILS_PER_WINDOW: 5, MIN_PASSWORD_LEN: 6, MAX_PASSWORD_LEN: 128, OTP_TTL_MS: 600000, RESEND_COOLDOWN_MS: 60000 },',
      '});',
      "const badEmail = 'badheight@example.com';",
      "const badOtp = await cbtMod.createEmailOtp(dbMod.default, { email: badEmail, purpose: 'register' });",
      'const signup240 = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };',
      "await signupHandlers.get('/auth/register-email')({ ip: '127.0.0.1', headers: {}, body: { email: badEmail, code: badOtp.code, password: 'secret123', heightCm: 240 } }, signup240);",
      "const badRow = await dbMod.default.prepare('SELECT id FROM users WHERE lower(email) = ?').get(badEmail);",
      "const okEmail = 'limits110@example.com';",
      "const okOtp = await cbtMod.createEmailOtp(dbMod.default, { email: okEmail, purpose: 'register' });",
      'const signup110 = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };',
      "await signupHandlers.get('/auth/register-email')({ ip: '127.0.0.1', headers: {}, body: { email: okEmail, code: okOtp.code, password: 'secret123', heightCm: 110, weightKg: 190 } }, signup110);",
      "const okRow = await dbMod.default.prepare('SELECT height_cm, weight_kg FROM users WHERE lower(email) = ?').get(okEmail);",
      'dbMod.closeAndFlushDatabase();',
      `fs.writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify({ keep95: keep95.statusCode, afterKeep95, refuse240Status: refuse240.statusCode, refuse240Error: refuse240.body?.error, afterRefuse240, save110: save110.statusCode, afterSave110, signup240Status: signup240.statusCode, signup240Error: signup240.body?.error, badRow: badRow ?? null, signup110Status: signup110.statusCode, okRow }));`,
    ].join('\n');

    try {
      execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          AINVENTORY_DB_PATH: tmpDbPath,
          FORCE_SQLJS: '1',
          DATABASE_URL: '',
          CBT_INVITE_GATE_ENABLED: 'false',
          NODE_ENV: 'test',
        },
      });
      const result = JSON.parse(fs.readFileSync(resultPath, 'utf8')) as {
        keep95: number;
        afterKeep95: { height_cm: number; weight_kg: number };
        refuse240Status: number;
        refuse240Error?: string;
        afterRefuse240: { height_cm: number; weight_kg: number };
        save110: number;
        afterSave110: { height_cm: number; weight_kg: number };
        signup240Status: number;
        signup240Error?: string;
        badRow: unknown;
        signup110Status: number;
        okRow: { height_cm: number; weight_kg: number };
      };
      assert.equal(result.keep95, 200);
      assert.deepEqual(result.afterKeep95, { height_cm: 95, weight_kg: 190 });
      assert.equal(result.refuse240Status, 400);
      assert.match(String(result.refuse240Error || ''), /100/);
      assert.match(String(result.refuse240Error || ''), /230/);
      assert.deepEqual(result.afterRefuse240, { height_cm: 95, weight_kg: 190 });
      assert.equal(result.save110, 200);
      assert.deepEqual(result.afterSave110, { height_cm: 110, weight_kg: 190 });
      assert.equal(result.signup240Status, 400);
      assert.match(String(result.signup240Error || ''), /100/);
      assert.match(String(result.signup240Error || ''), /230/);
      assert.equal(result.badRow, null);
      assert.equal(result.signup110Status, 201);
      assert.deepEqual(result.okRow, { height_cm: 110, weight_kg: 190 });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/SkinToneAnalysisModal.jsx'),
      'utf8'
    );
    assert.match(modalSrc, /isUntouchedStoredHeight/);
    const sliderSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/AvatarStudioControls.jsx'),
      'utf8'
    );
    assert.match(sliderSrc, /isStoredUntouchedHeight/);
  });

  it('keeps modal live hash and stage hash identical after applying Inclusive Avatar Studio edits', () => {
    try {
      resetAvatarSpecMemorySnapshot();
      const sampleUser = {
        gender: 'female',
        heightCm: 170,
        weightKg: 52,
        personalColor: 'winter_cool',
        skinToneHex: '#F2DFD3',
        isSampleDemo: true,
      };
      const initialSkin = resolveSkinProfile(
        {
          skinToneHex: sampleUser.skinToneHex,
          personalColor: sampleUser.personalColor,
          gender: sampleUser.gender,
        },
        DEFAULT_SKIN_PROFILE
      );
      const initialBody = deriveBodySpecFromUser(sampleUser, getDefaultBodySpec('female'), {
        allowSample: true,
      });

      const mst10Warm = getMstSwatch(10, 'warm');
      const initialSpec = bridgeLegacyPropsToAvatarSpec({
        skinProfile: initialSkin,
        bodySpec: initialBody,
        user: sampleUser,
      }).spec;
      const draftSpec = sanitizeAvatarSpec({
        ...initialSpec,
        framePreset: 'androgynous',
        archetypePreset: 'plus_size',
        anthropometrics: {
          ...initialSpec.anthropometrics,
          heightCm: 164,
          weightKg: 103,
          heightEstimated: false,
          weightEstimated: false,
          heightEdited: true,
          weightEdited: true,
          chestForm: 'full_bust',
        },
        appearance: {
          ...initialSpec.appearance,
          mstLevel: mst10Warm.level,
          mstUndertone: mst10Warm.undertone,
          skinToneHex: mst10Warm.hex,
          personalColor: mst10Warm.personalColor,
          hairStyle: 'type4_coily_afro',
          facialHair: 'short_boxed_beard',
        },
      });

      const previewSkin = {
        skinToneHex: draftSpec.appearance.skinToneHex,
        personalColor: draftSpec.appearance.personalColor,
        mstLevel: draftSpec.appearance.mstLevel,
        mstUndertone: draftSpec.appearance.mstUndertone,
        mstCode: mst10Warm.code,
        portraitDataUrl: null,
      };
      const liveLegacyBody = avatarSpecToLegacyBodySpec(draftSpec, 'female');
      const modalLiveHash = normalizeGenderNeutralProfile({
        skinToneHex: draftSpec.appearance.skinToneHex,
        personalColor: draftSpec.appearance.personalColor,
        skinProfile: previewSkin,
        bodySpec: liveLegacyBody,
        avatarSpec: draftSpec,
        personReferenceUrl: null,
      }).avatarConfigHash;
      assert.match(modalLiveHash, /^av2_[0-9a-f]{16}$/);

      // Mirror commitAvatarStudioChanges: save legacy body/skin, update user, persist finalSpec.
      const savedBody = sanitizeBodySpec({ ...liveLegacyBody, gender: 'female' });
      const savedSkin = resolveSkinProfile(
        { ...previewSkin, gender: 'female' },
        initialSkin
      );
      const updatedUser = {
        ...sampleUser,
        gender: 'female',
        heightCm: savedBody.heightCm,
        weightKg: savedBody.weightKg,
        bodyShape: savedBody.bodyShape,
        skinToneHex: savedSkin.skinToneHex,
        personalColor: savedSkin.personalColor,
      };
      setAvatarSpec(draftSpec, { persist: true });

      const bridgedStage = bridgeLegacyPropsToAvatarSpec({
        skinProfile: savedSkin,
        bodySpec: savedBody,
        user: updatedUser,
        personReferenceUrl: null,
      });

      assert.equal(bridgedStage.spec.anthropometrics.heightCm, 164);
      assert.equal(bridgedStage.spec.anthropometrics.weightKg, 103);
      assert.equal(bridgedStage.spec.anthropometrics.heightEdited, undefined);
      assert.equal(bridgedStage.spec.anthropometrics.weightEdited, undefined);
      assert.equal(bridgedStage.avatarConfigHash, modalLiveHash);

      const withEstimatedFlags = sanitizeAvatarSpec({
        ...draftSpec,
        anthropometrics: {
          ...draftSpec.anthropometrics,
          heightEstimated: true,
          weightEstimated: true,
        },
      });
      assert.equal(computeAvatarConfigHash(withEstimatedFlags), modalLiveHash);

      // Picture-affecting fields still change the hash.
      const withDifferentHair = sanitizeAvatarSpec({
        ...draftSpec,
        appearance: { ...draftSpec.appearance, hairStyle: 'buzz_shaved' },
      });
      assert.notEqual(computeAvatarConfigHash(withDifferentHair), modalLiveHash);
    } finally {
      resetAvatarSpecMemorySnapshot();
    }
  });
});
