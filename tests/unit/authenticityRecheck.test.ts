import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  getAuthenticityAction,
  getRecheckFallbackNote,
} from '../../src/components/authenticity/authenticityAction.ts';
import { buildCertifiedSnapshot } from '../../src/shared/authenticityEditStatus.js';
import { isGarmentEligibleForAuthenticityCheck } from '../../server/authenticity/authenticityService.js';
import { parseGarmentRow } from '../../server/garmentMediaHelpers.js';

const SAMPLE_SHA_A = 'a'.repeat(64);
const SAMPLE_SHA_B = 'b'.repeat(64);

describe('Authenticity recheck eligibility helper', () => {
  it('allows unauthenticated garments and flags them as non-recheck', () => {
    for (const status of ['unverified', 'none', 'inconclusive', 'cancelled', 'counterfeit', 'pending', '']) {
      assert.deepEqual(
        isGarmentEligibleForAuthenticityCheck({ authenticity_status: status }),
        { eligible: true, isRecheck: false }
      );
    }
  });

  it('blocks unedited authentic garments and legacy authentic garments without a baseline', () => {
    const baseline = JSON.stringify(
      buildCertifiedSnapshot({ image_url: '/uploads/a.webp', brand: 'BrandA', price: 100000 }, SAMPLE_SHA_A)
    );
    assert.deepEqual(
      isGarmentEligibleForAuthenticityCheck(
        {
          authenticity_status: 'authentic',
          image_url: '/uploads/a.webp',
          brand: 'BrandA',
          price: 100000,
          authenticity_certified_json: baseline,
        },
        SAMPLE_SHA_A
      ),
      { eligible: false, isRecheck: false }
    );
    // Same image bytes at a new upload URL are treated as unedited.
    assert.deepEqual(
      isGarmentEligibleForAuthenticityCheck(
        {
          authenticity_status: 'authentic',
          image_url: '/uploads/a-moved.webp',
          brand: 'BrandA',
          price: 100000,
          authenticity_certified_json: baseline,
        },
        SAMPLE_SHA_A
      ),
      { eligible: false, isRecheck: false }
    );
    assert.deepEqual(
      isGarmentEligibleForAuthenticityCheck({
        authenticity_status: 'authentic',
        image_url: '/uploads/a.webp',
        brand: 'BrandA',
        price: 100000,
        authenticity_certified_json: null,
      }),
      { eligible: false, isRecheck: false }
    );
    assert.deepEqual(
      isGarmentEligibleForAuthenticityCheck({
        authenticity_status: 'authentic',
        image_url: '/uploads/a.webp',
        brand: 'BrandA',
        price: 100000,
        authenticity_certified_json: '{bad-json',
      }),
      { eligible: false, isRecheck: false }
    );
  });

  it('allows edited authentic garments (photo hash, brand, or price) as rechecks', () => {
    const baseline = JSON.stringify(
      buildCertifiedSnapshot({ image_url: '/uploads/a.webp', brand: 'BrandA', price: 100000 }, SAMPLE_SHA_A)
    );
    assert.deepEqual(
      isGarmentEligibleForAuthenticityCheck(
        {
          authenticity_status: 'authentic',
          image_url: '/uploads/a.webp',
          brand: 'BrandB',
          price: 100000,
          authenticity_certified_json: baseline,
        },
        SAMPLE_SHA_A
      ),
      { eligible: true, isRecheck: true }
    );
    assert.deepEqual(
      isGarmentEligibleForAuthenticityCheck(
        {
          authenticity_status: 'authentic',
          image_url: '/uploads/a.webp',
          brand: 'BrandA',
          price: 120000,
          authenticity_certified_json: baseline,
        },
        SAMPLE_SHA_A
      ),
      { eligible: true, isRecheck: true }
    );
    assert.deepEqual(
      isGarmentEligibleForAuthenticityCheck(
        {
          authenticity_status: 'authentic',
          image_url: '/uploads/b.webp',
          brand: 'BrandA',
          price: 100000,
          authenticity_certified_json: baseline,
        },
        SAMPLE_SHA_B
      ),
      { eligible: true, isRecheck: true }
    );
  });
});

describe('Item detail authenticity action recheck states', () => {
  it('shows reapply only for edited authentic items without an open recheck', () => {
    const clean = getAuthenticityAction('authentic', 'ko', {
      authenticity_edited: false,
    });
    assert.equal(clean?.canReapply, false);
    assert.equal(clean?.recheckNotes, null);

    const edited = getAuthenticityAction('authentic', 'ko', {
      authenticity_edited: true,
      authenticity_edited_at: '2026-12-31T15:30:00.000Z',
    });
    assert.equal(edited?.canReapply, true);
    assert.equal(edited?.recheckNotes, null);
    assert.equal(
      edited?.description,
      '정품 인증 완료 · 디지털 인증서 발급됨 · 확인 뒤 수정됨 2027.01.01'
    );
  });

  it('appends being-rechecked copy without reapply button for open rechecks and switches to add-photos when needed', () => {
    for (const openStatus of ['submitted', 'in_review']) {
      const ko = getAuthenticityAction('authentic', 'ko', {
        authenticity_edited: true,
        authenticity_edited_at: '2026-12-31T15:30:00.000Z',
        authenticity_recheck_status: openStatus,
      });
      assert.equal(ko?.canReapply, false);
      assert.equal(ko?.label, '정품 인증서');
      assert.match(ko?.description || '', /다시 확인 중$/);
      assert.doesNotMatch(ko?.description || '', /[A-Za-z]/);

      const en = getAuthenticityAction('authentic', 'en', {
        authenticity_edited: true,
        authenticity_edited_at: null,
        authenticity_recheck_status: openStatus,
      });
      assert.equal(en?.canReapply, false);
      assert.equal(en?.label, 'Certificate');
      assert.match(en?.description || '', /Being rechecked$/);
    }

    const koMore = getAuthenticityAction('authentic', 'ko', {
      authenticity_edited: true,
      authenticity_recheck_status: 'additional_photos_needed',
    });
    assert.equal(koMore?.canReapply, false);
    assert.equal(koMore?.label, '사진 추가');
    assert.match(koMore?.description || '', /다시 확인 중$/);
    assert.doesNotMatch(koMore?.description || '', /[A-Za-z]/);

    const enMore = getAuthenticityAction('authentic', 'en', {
      authenticity_edited: true,
      authenticity_recheck_status: 'additional_photos_needed',
    });
    assert.equal(enMore?.canReapply, false);
    assert.equal(enMore?.label, 'Add photos');
    assert.match(enMore?.description || '', /Being rechecked$/);

    // Reverted back to certified values while a recheck is still open: keep showing being-rechecked copy.
    for (const openStatus of ['submitted', 'in_review', 'additional_photos_needed']) {
      const revertedKo = getAuthenticityAction('authentic', 'ko', {
        authenticity_edited: false,
        authenticity_recheck_status: openStatus,
      });
      assert.equal(revertedKo?.canReapply, false);
      assert.equal(revertedKo?.recheckNotes, null);
      assert.equal(
        revertedKo?.description,
        '정품 인증 완료 · 디지털 인증서 발급됨 · 다시 확인 중'
      );
      assert.equal(
        revertedKo?.label,
        openStatus === 'additional_photos_needed' ? '사진 추가' : '정품 인증서'
      );

      const revertedEn = getAuthenticityAction('authentic', 'en', {
        authenticity_edited: false,
        authenticity_recheck_status: openStatus,
      });
      assert.equal(revertedEn?.canReapply, false);
      assert.equal(revertedEn?.recheckNotes, null);
      assert.equal(
        revertedEn?.description,
        'Authenticated · Certificate issued · Being rechecked'
      );
    }
  });

  it('shows server notes or localized fallback copy and restores reapply after inconclusive or cancelled rechecks', () => {
    const custom = getAuthenticityAction('authentic', 'ko', {
      authenticity_edited: true,
      authenticity_recheck_status: 'inconclusive',
      authenticity_recheck_notes: '라벨이 흐려 다시 확인이 필요해요',
    });
    assert.equal(custom?.canReapply, true);
    assert.equal(custom?.recheckNotes, '라벨이 흐려 다시 확인이 필요해요');

    const incFallbackKo = getAuthenticityAction('authentic', 'ko', {
      authenticity_edited: true,
      authenticity_recheck_status: 'inconclusive',
      authenticity_recheck_notes: null,
    });
    assert.equal(incFallbackKo?.canReapply, true);
    assert.equal(incFallbackKo?.recheckNotes, '판정을 확정하지 못했어요');
    assert.equal(getRecheckFallbackNote('inconclusive', 'en'), 'Could not reach a verdict');

    const cancelFallbackKo = getAuthenticityAction('authentic', 'ko', {
      authenticity_edited: true,
      authenticity_recheck_status: 'cancelled',
      authenticity_recheck_notes: '   ',
    });
    assert.equal(cancelFallbackKo?.canReapply, true);
    assert.equal(cancelFallbackKo?.recheckNotes, '접수가 취소됐어요');
    assert.equal(getRecheckFallbackNote('cancelled', 'en'), 'Request cancelled');

    // Reverted back to certified values after a rejected recheck: hide reapply and notes.
    for (const rejectedStatus of ['inconclusive', 'cancelled']) {
      for (const editedFlag of [false, null, undefined]) {
        const revertedKo = getAuthenticityAction('authentic', 'ko', {
          authenticity_edited: editedFlag,
          authenticity_recheck_status: rejectedStatus,
          authenticity_recheck_notes: '라벨이 흐려 다시 확인이 필요해요',
        });
        assert.equal(revertedKo?.canReapply, false);
        assert.equal(revertedKo?.recheckNotes, null);
        assert.equal(revertedKo?.label, '정품 인증서');
        assert.equal(revertedKo?.description, '정품 인증 완료 · 디지털 인증서 발급됨');

        const revertedEn = getAuthenticityAction('authentic', 'en', {
          authenticity_edited: editedFlag,
          authenticity_recheck_status: rejectedStatus,
          authenticity_recheck_notes: 'Label too blurry',
        });
        assert.equal(revertedEn?.canReapply, false);
        assert.equal(revertedEn?.recheckNotes, null);
        assert.equal(revertedEn?.label, 'Certificate');
        assert.equal(revertedEn?.description, 'Authenticated · Certificate issued');
      }
    }
  });
});

describe('DTO hygiene and UI wiring guards', () => {
  it('omits recheck fields from parseGarmentRow by default and includes them only when requested', () => {
    const baseRow = {
      id: 1,
      closet_owner: 'shared_1',
      name: 'Test Coat',
      category: 'outer',
      subcategory: 'coat',
      price: 100000,
      wear_count: 1,
      authenticity_status: 'authentic',
    };
    const defaultDto = parseGarmentRow(baseRow) as Record<string, unknown>;
    assert.equal(Object.hasOwn(defaultDto, 'authenticity_recheck_status'), false);
    assert.equal(Object.hasOwn(defaultDto, 'authenticity_recheck_notes'), false);

    const ownerDto = parseGarmentRow(
      {
        ...baseRow,
        authenticity_recheck_status: 'in_review',
        authenticity_recheck_notes: null,
      },
      { includeRecheck: true }
    ) as Record<string, unknown>;
    assert.equal(ownerDto.authenticity_recheck_status, 'in_review');
    assert.equal(ownerDto.authenticity_recheck_notes, null);
  });

  it('guards optimistic updates in ItemDetailSheet and preserves existing certificate in AuthenticityCertificateSheet', () => {
    const detail = readFileSync('src/components/ItemDetailSheet.jsx', 'utf8');
    assert.match(detail, /data-reapply-authenticity-btn="true"/);
    assert.match(detail, /tx\(lang, '다시 인증 신청', 'Apply again'\)/);
    assert.match(detail, /if \(isRecheck && submission\.status !== 'authentic' && submission\.status !== 'counterfeit'\)/);
    assert.match(detail, /WebkitLineClamp:\s*2/);
    assert.match(detail, /WebkitBoxOrient:\s*'vertical'/);
    assert.match(detail, /authenticityAction\?\.recheckNotes && \(\s*<button[\s\S]*?setAuthCertOpen\(true\)[\s\S]*?data-auth-recheck-notes="true"/);

    const sheet = readFileSync('src/components/authenticity/AuthenticityCertificateSheet.tsx', 'utf8');
    assert.match(sheet, /data-auth-cert-recheck=/);
    assert.match(sheet, /data-auth-recheck-reapply-btn="true"/);
    assert.match(sheet, /tx\(lang, '다시 인증 신청', 'Apply again'\)/);
    assert.match(sheet, /canReapplyRecheck && \(\s*<button[\s\S]*?data-auth-recheck-reapply-btn="true"/);
    assert.match(sheet, /const canReapplyRecheck = isSubmissionStale\s*\?\s*Boolean\(garment\?\.authenticity_edited\)\s*:\s*typeof submission\.garmentEdited === 'boolean'/);
    assert.match(sheet, /data-auth-recheck-reason="true"[\s\S]*?overflowWrap:\s*'anywhere'/);
    assert.match(sheet, /const garmentIsAuthentic =\s*String\(garment\?\.authenticity_status \?\? ''\)\.trim\(\)\.toLowerCase\(\) === 'authentic';/);
    assert.match(sheet, /const certSubmission = garmentIsAuthentic\s*\?/);
    assert.match(sheet, /if \(!certSubmission\?\.certificateCode \|\| isSubmissionStale \|\| !garmentIsAuthentic\) return;/);
    assert.match(sheet, /disabled=\{isSubmissionStale\}\s*onClick=\{\(\) => void handleCopyCode\(\)\}/);
    assert.match(sheet, /data-auth-cert-order="true"[\s\S]*?paymentMessage\(order\.status, lang, false, order\.unusable\)[\s\S]*?data-auth-cert-order-refund-btn="true"/);
    assert.match(sheet, /submissionIdDiffers \|\|\s*verifiedAtDiffers/);
  });
});
