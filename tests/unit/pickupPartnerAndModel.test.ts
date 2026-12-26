import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { appendReturningIdIfNeeded, createDatabaseAdapter } from '../../server/dbAdapter.js';
import {
  DEFAULT_PICKUP_PARTNER_ID,
  PickupPartnerUnavailableError,
  advanceTestPartnerStatusForTest,
  getPickupPartnerAdapter,
  isPickupPartnerSupported,
  resolveConfiguredPickupPartnerId,
} from '../../server/pickupPartners/index.js';
import {
  PICKUP_CONSENT_PAYMENT_KO,
  PICKUP_CONSENT_PRIMARY_EN,
  PICKUP_CONSENT_PRIMARY_KO,
  PREVIEW_DUMMY_ADDRESS_KO,
  PREVIEW_DUMMY_PHONE,
  canAdvancePickupStep,
  createBrowserPreviewPickupAdapter,
  createInitialPickupFormState,
  filterEligiblePickupGarments,
  getPickupDateRange,
  getPickupSessionKey,
  getPickupStatusDisplay,
  isPickupDateInRange,
  isPickupRequestCancellable,
  normalizeKoreanPhoneClient,
  validatePickupStep,
} from '../../src/services/pickupRequestModel.ts';

describe('server/pickupPartners — adapter contract and test adapter', () => {
  it('defaults to test partner and refuses any unknown PICKUP_PARTNER with 503 (no fallback)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainv-pickup-partner-'));
    const { db, closeAndFlush } = await createDatabaseAdapter({
      databaseUrl: '',
      dbPath: path.join(tmpDir, 'partner.db'),
    });
    try {
      assert.equal(resolveConfiguredPickupPartnerId({}), DEFAULT_PICKUP_PARTNER_ID);
      assert.equal(resolveConfiguredPickupPartnerId({ PICKUP_PARTNER: '  test ' }), 'test');
      assert.equal(isPickupPartnerSupported({}), true);
      assert.equal(isPickupPartnerSupported({ PICKUP_PARTNER: 'unknown_partner' }), false);

      const defaultAdapter = getPickupPartnerAdapter(db, { env: {} });
      assert.equal(defaultAdapter.id, 'test');

      assert.throws(
        () => getPickupPartnerAdapter(db, { env: { PICKUP_PARTNER: 'unconfigured_partner' } }),
        (err: unknown) => {
          assert.ok(err instanceof PickupPartnerUnavailableError);
          assert.equal(err.status, 503);
          assert.equal(err.code, 'PICKUP_PARTNER_UNAVAILABLE');
          return true;
        }
      );

      const sql = 'INSERT INTO pickup_partner_test_jobs (partner_ref, request_id) VALUES ($1, $2)';
      assert.equal(appendReturningIdIfNeeded(sql), sql);
    } finally {
      closeAndFlush();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists test adapter state, starts at received, advances only via test helper, cancels cleanly, and never logs/stores PII', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainv-pickup-partner-state-'));
    const { db, closeAndFlush } = await createDatabaseAdapter({
      databaseUrl: '',
      dbPath: path.join(tmpDir, 'partner-state.db'),
    });
    let fakeNow = Date.parse('2026-12-22T09:00:00.000Z');
    const secretAddress = '서울특별시 강남구 역삼로 100, 301호';
    const secretPhone = '010-4444-8888';
    const secretNote = '공동현관 #4321*';

    const logs: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origError = console.error;
    const capture = (...args: unknown[]) => {
      logs.push(args.map((a) => String(a)).join(' '));
    };
    console.log = capture;
    console.warn = capture;
    console.error = capture;

    try {
      const adapter = getPickupPartnerAdapter(db, { env: {}, nowFn: () => fakeNow });
      const submitted = await adapter.submit({
        requestId: 'req-1',
        service: 'laundry',
        garmentIds: [11, 12],
        preferredDate: '2026-12-24',
        preferredTimeSlot: 'morning',
        addressLine: secretAddress,
        phone: secretPhone,
        accessNote: secretNote,
      });
      assert.ok(submitted.partnerRef.startsWith('test_'));
      assert.equal(submitted.status, 'received');

      // Status never advances by itself even as time moves forward.
      fakeNow += 3 * 86_400_000;
      const status1 = await adapter.getStatus(submitted.partnerRef);
      assert.equal(status1.status, 'received');
      assert.equal(status1.updatedAtIso, '2026-12-22T09:00:00.000Z');

      // Test-only helper advances status and refuses production runtime.
      await assert.rejects(
        () =>
          advanceTestPartnerStatusForTest(db, submitted.partnerRef, 'scheduled', {
            env: { NODE_ENV: 'production' },
          }),
        /production/i
      );
      await advanceTestPartnerStatusForTest(db, submitted.partnerRef, 'scheduled', {
        nowMs: fakeNow,
        env: { NODE_ENV: 'test' },
      });
      const status2 = await adapter.getStatus(submitted.partnerRef);
      assert.equal(status2.status, 'scheduled');
      assert.equal(status2.updatedAtIso, new Date(fakeNow).toISOString());

      // Cancel transitions cancellable job to cancelled.
      fakeNow += 60_000;
      const cancelled = await adapter.cancel(submitted.partnerRef);
      assert.equal(cancelled.status, 'cancelled');
      const status3 = await adapter.getStatus(submitted.partnerRef);
      assert.equal(status3.status, 'cancelled');

      // Completed job refuses cancellation with 409.
      const completedJob = await adapter.submit({
        requestId: 'req-2',
        service: 'care',
        garmentIds: [21],
        preferredDate: '2026-12-25',
        preferredTimeSlot: 'afternoon',
        addressLine: secretAddress,
        phone: secretPhone,
        accessNote: null,
      });
      await advanceTestPartnerStatusForTest(db, completedJob.partnerRef, 'completed', {
        nowMs: fakeNow,
        env: { NODE_ENV: 'test' },
      });
      await assert.rejects(
        () => adapter.cancel(completedJob.partnerRef),
        (err: unknown) => {
          const e = err as { code?: string; status?: number };
          assert.equal(e.code, 'PICKUP_REQUEST_NOT_CANCELLABLE');
          assert.equal(e.status, 409);
          return true;
        }
      );

      // Verify PII is never stored in pickup_partner_test_jobs and never logged.
      const rawJobs = await db.prepare('SELECT * FROM pickup_partner_test_jobs').all();
      // A random job number can hold four of the same digits by chance, so it is taken out first.
      const serialized = JSON.stringify(rawJobs)
        .replaceAll(submitted.partnerRef, '')
        .replaceAll(completedJob.partnerRef, '');
      assert.equal(serialized.includes(secretAddress), false);
      assert.equal(serialized.includes('4444'), false);
      assert.equal(serialized.includes('4321'), false);
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origError;
      closeAndFlush();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const joinedLogs = logs.join('\n');
    assert.equal(joinedLogs.includes(secretAddress), false);
    assert.equal(joinedLogs.includes(secretPhone), false);
    assert.equal(joinedLogs.includes(secretNote), false);
  });
});

describe('src/services/pickupRequestModel — step validation and preview adapter', () => {
  const fixedNow = new Date(2026, 11, 22); // 2026-12-22

  it('isolates pickup sessions by account, garment and mode and disables the sheet without config', () => {
    const member = { id: 5, username: 'member' };
    const live = { enabled: true, preview: false };
    const key = getPickupSessionKey(member, 3, live);
    assert.ok(key);
    assert.equal(getPickupSessionKey({ ...member }, 3, live), key);
    assert.notEqual(getPickupSessionKey({ ...member, id: 6 }, 3, live), key);
    assert.notEqual(getPickupSessionKey({ ...member, isSampleDemo: true }, 3, live), key);
    assert.notEqual(getPickupSessionKey(member, 4, live), key);
    assert.notEqual(getPickupSessionKey(member, 3, { enabled: false, preview: true }), key);
    assert.equal(getPickupSessionKey(member, 3, { enabled: false, preview: false }), null);
  });

  it('never infers partner progress from the local lifecycle', () => {
    for (const status of [null, undefined, 'submitted', 'unknown']) {
      assert.equal(getPickupStatusDisplay(status, 'completed', 'ko').label, '상태 확인 중');
      assert.equal(getPickupStatusDisplay(status, 'submitted', 'en').label, 'Checking status');
    }
  });

  it('allows only static seed thumbnails in preview', () => {
    const garments = [{ id: 1, image_url: '/seed/cream-knit.webp' }, { id: 2, image_url: '/api/private' },
      { id: 3, image_url: '/seed/../api/private' }, { id: 4, image_url: 'https://example.org/api/private' }];
    const preview = filterEligiblePickupGarments(garments, null, null, true);
    assert.deepEqual(preview.map((item) => item.image_url), [garments[0].image_url, undefined, undefined, undefined]);
  });

  it('enforces purpose & garments, date range (today+1..+30), unticked consent gate, and required phone/address', () => {
    const initial = createInitialPickupFormState({
      initialGarmentId: 42,
      preview: false,
      now: fixedNow,
    });
    assert.deepEqual(initial.garmentIds, [42]);
    assert.equal(initial.consentChecked, false);
    assert.equal(initial.addressLine, '');
    assert.equal(initial.phone, '');

    // Step 0: purpose + at least one garment.
    assert.equal(canAdvancePickupStep(0, initial, { now: fixedNow }), true);
    assert.equal(
      canAdvancePickupStep(0, { ...initial, garmentIds: [] }, { now: fixedNow }),
      false
    );
    assert.equal(
      canAdvancePickupStep(0, { ...initial, service: '' }, { now: fixedNow }),
      false
    );

    // Step 1: date must be within today+1 .. today+30.
    const range = getPickupDateRange(fixedNow);
    assert.equal(range.today, '2026-12-22');
    assert.equal(range.minDate, '2026-12-23');
    assert.equal(range.maxDate, '2027-01-21');
    assert.equal(isPickupDateInRange('2026-12-22', fixedNow), false);
    assert.equal(isPickupDateInRange('2026-12-21', fixedNow), false);
    assert.equal(isPickupDateInRange('2026-12-23', fixedNow), true);
    assert.equal(isPickupDateInRange('2027-01-21', fixedNow), true);
    assert.equal(isPickupDateInRange('2027-01-22', fixedNow), false);
    assert.equal(isPickupDateInRange('2026-02-30', fixedNow), false);
    assert.equal(
      canAdvancePickupStep(1, { ...initial, preferredDate: '2026-12-22' }, { now: fixedNow }),
      false
    );
    assert.equal(
      canAdvancePickupStep(1, { ...initial, preferredDate: '2027-01-22' }, { now: fixedNow }),
      false
    );
    assert.equal(
      canAdvancePickupStep(1, { ...initial, preferredDate: '2026-12-23' }, { now: fixedNow }),
      true
    );

    // Step 2: consent starts unticked and blocks advancing until ticked.
    assert.equal(canAdvancePickupStep(2, initial, { now: fixedNow }), false);
    const consentFail = validatePickupStep(2, initial, { now: fixedNow });
    assert.equal(consentFail.valid, false);
    assert.ok(consentFail.errors.consent);
    assert.ok(PICKUP_CONSENT_PRIMARY_KO.includes('주소, 연락처, 출입 메모'));
    assert.ok(PICKUP_CONSENT_PRIMARY_EN.includes('entry notes'));
    assert.ok(PICKUP_CONSENT_PRIMARY_KO.includes('30일 안에 지워져요'));
    assert.ok(PICKUP_CONSENT_PAYMENT_KO.includes('앱 안에서 결제하지 않아요'));

    const withConsent = { ...initial, consentChecked: true };
    assert.equal(canAdvancePickupStep(2, withConsent, { now: fixedNow }), true);

    // Step 3: address & Korean phone are required; entry note is optional <= 200 chars.
    assert.equal(canAdvancePickupStep(3, withConsent, { now: fixedNow }), false);
    assert.equal(
      canAdvancePickupStep(
        3,
        { ...withConsent, addressLine: '서울', phone: '010-1234-5678' },
        { now: fixedNow }
      ),
      false
    );
    assert.equal(
      canAdvancePickupStep(
        3,
        { ...withConsent, addressLine: '서울특별시 강남구 테헤란로 123', phone: '12345' },
        { now: fixedNow }
      ),
      false
    );
    assert.equal(
      canAdvancePickupStep(
        3,
        {
          ...withConsent,
          addressLine: '서울특별시 강남구 테헤란로 123',
          phone: '010-1234-5678',
          accessNote: '문'.repeat(201),
        },
        { now: fixedNow }
      ),
      false
    );
    const completeForm = {
      ...withConsent,
      addressLine: '서울특별시 강남구 테헤란로 123',
      phone: '01012345678',
      accessNote: '',
    };
    assert.equal(normalizeKoreanPhoneClient(completeForm.phone), '010-1234-5678');
    assert.equal(canAdvancePickupStep(3, completeForm, { now: fixedNow }), true);
    assert.equal(canAdvancePickupStep(4, completeForm, { now: fixedNow }), true);
    // Step 4 still refuses if consent is later unticked.
    assert.equal(
      canAdvancePickupStep(4, { ...completeForm, consentChecked: false }, { now: fixedNow }),
      false
    );
  });

  it('prefills made-up preview values with unticked consent and runs session-only browser adapter', async () => {
    const previewInit = createInitialPickupFormState({
      initialGarmentId: 7,
      preview: true,
      lang: 'ko',
      now: fixedNow,
    });
    assert.equal(previewInit.addressLine, PREVIEW_DUMMY_ADDRESS_KO);
    assert.equal(previewInit.phone, PREVIEW_DUMMY_PHONE);
    assert.equal(previewInit.consentChecked, false);
    assert.equal(canAdvancePickupStep(2, previewInit, { now: fixedNow }), false);

    const adapter = createBrowserPreviewPickupAdapter(() => Date.parse('2026-12-22T10:00:00.000Z'));
    assert.equal(adapter.id, 'test');
    const sub = await adapter.submit({
      requestId: 'prev-1',
      service: 'donation',
      garmentIds: [7],
      preferredDate: '2026-12-23',
      preferredTimeSlot: 'evening',
      addressLine: previewInit.addressLine,
      phone: previewInit.phone,
      accessNote: null,
    });
    assert.equal(sub.status, 'received');
    const st1 = await adapter.getStatus(sub.partnerRef);
    assert.equal(st1.status, 'received');
    assert.equal(getPickupStatusDisplay(st1.status, 'submitted', 'ko').label, '신청됨');
    assert.equal(
      isPickupRequestCancellable({ status: 'submitted', partnerStatus: st1.status }),
      true
    );

    const cancelled = await adapter.cancel(sub.partnerRef);
    assert.equal(cancelled.status, 'cancelled');
    const st2 = await adapter.getStatus(sub.partnerRef);
    assert.equal(st2.status, 'cancelled');
    assert.equal(getPickupStatusDisplay(st2.status, 'cancelled', 'ko').label, '취소');
    assert.equal(
      isPickupRequestCancellable({ status: 'cancelled', partnerStatus: st2.status }),
      false
    );

    // Own-garment filter blocks sample, wishlist, and other users' garments in live mode.
    const mixed = [
      { id: 1, name: '내 코트', closet_owner: 'closet_u5', owner_user_id: 5 },
      { id: 2, name: '타인 공유 니트', closet_owner: 'closet_u5', owner_user_id: 9, ownership_scope: 'shared' },
      { id: 3, name: '위시 셔츠', closet_owner: 'wishlist_u5', owner_user_id: 5 },
      { id: 4, name: '샘플 자켓', closet_owner: 'sample' },
    ];
    const liveOwn = filterEligiblePickupGarments(mixed, { id: 5, defaultCloset: 'closet_u5' }, null, false);
    assert.deepEqual(liveOwn.map((g) => g.id), [1]);
    const previewList = filterEligiblePickupGarments(mixed, { id: 0, defaultCloset: 'sample' }, null, true);
    assert.deepEqual(previewList.map((g) => g.id), [1, 2, 4]);
  });
});

describe('pickup partner in production', () => {
  it('refuses the test adapter in production unless it is allowed on purpose', () => {
    assert.equal(isPickupPartnerSupported({ NODE_ENV: 'production' }), false);
    assert.throws(() => getPickupPartnerAdapter(null, { env: { NODE_ENV: 'production' } }), PickupPartnerUnavailableError);
    assert.equal(isPickupPartnerSupported({ NODE_ENV: 'production', PICKUP_ALLOW_TEST_PARTNER: 'true' }), true);
    assert.equal(isPickupPartnerSupported({ NODE_ENV: 'test' }), true);
  });
});
