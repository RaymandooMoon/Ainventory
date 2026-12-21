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
} from '../../server/onboardingRoutes.js';
import {
  BODY_ESTIMATE_FIELD_COPY,
  applyDeclinedConsentBodyState,
  applyDemographicDefaultBodyFields,
  applyPhotoBodyEstimate,
  createInitialBodyFieldsState,
  editHeightInput,
  editWeightInput,
  nudgeHeightInput,
  nudgeWeightInput,
  parseOnboardingBodyFields,
} from '../../src/components/onboarding/onboardingBodyEstimate.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('Onboarding photo height/weight estimation bounds, confidence & editable prefill', () => {
  it('accepts valid full-body and upper-body estimates within 120-220 cm and 30-200 kg above threshold', () => {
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
        photoScope: 'upper_body',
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

  it('returns null for out-of-bounds height/weight, low confidence, or headshot/no-body photos', () => {
    const cases = [
      null,
      {},
      { heightCm: 119, weightKg: 65, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 221, weightKg: 65, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 29, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 201, confidence: 0.9, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 0.59, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 'low', photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 1.4, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: -0.1, photoScope: 'full_body' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, photoScope: 'face_only' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, photoScope: 'no_person' },
      { heightCm: 172, weightKg: 65, confidence: 0.9, bodyVisible: false },
      { heightCm: null, weightKg: 65, confidence: 0.9, photoScope: 'full_body' },
    ];
    for (const sample of cases) {
      assert.equal(sanitizeBodyMeasurementEstimate(sample), null, JSON.stringify(sample));
    }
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

  it('keeps onboarding inputs editable and aligns privacy policy and in-app consent copy with photo processing', () => {
    const wizardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/onboarding/OnboardingWizardModal.tsx'),
      'utf8'
    );
    assert.match(wizardSrc, /id="onboarding-height-input"/);
    assert.match(wizardSrc, /id="onboarding-weight-input"/);
    assert.match(wizardSrc, /ensureAiProcessingConsent\(\)/);

    const privacyHtml = fs.readFileSync(path.join(ROOT, 'site/public/privacy/index.html'), 'utf8');
    assert.match(privacyHtml, /온보딩 체형·키·몸무게 추정이나 실사 가상 피팅을 요청하고 앱에서 동의한 경우에만/);
    assert.match(privacyHtml, /onboarding body-shape, height and weight estimation or a realistic try-on/);

    const appUiSrc = fs.readFileSync(path.join(ROOT, 'src/components/common/AppUI.jsx'), 'utf8');
    assert.doesNotMatch(appUiSrc, /Raw face photos are never uploaded|원본 얼굴 사진은 외부 서버로 업로드되지 않습니다|서버로 전송·저장되지 않고/);
  });
});
