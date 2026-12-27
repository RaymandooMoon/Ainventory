// API tests for feature-flagged in-app doorstep pickup requests (docs/PICKUP_REQUEST_DESIGN.md)
import { deletionBody } from './accountDeletionPreview.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-pickup-requests-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-pickup-requests.db');
process.env.NODE_ENV = 'test';
delete process.env.PICKUP_REQUESTS_ENABLED;
delete process.env.PICKUP_PARTNER;
delete process.env.PICKUP_DEMO_PREVIEW;
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  dbAdapterMod,
  fieldCryptoMod,
  onboardingDemoMod,
  pickupPartnersMod,
  pickupServiceMod,
  pickupRoutesMod,
  sessionTokenStoreMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/fieldCrypto.js'),
  import('../../server/onboardingDemoAccount.js'),
  import('../../server/pickupPartners/index.js'),
  import('../../server/pickupService.js'),
  import('../../server/routes/pickupRoutes.js'),
  import('../../server/sessionTokenStore.js'),
]);

interface MemberCtx {
  id: number;
  username: string;
  token: string;
  defaultCloset: string;
  garmentId: number;
}

interface PickupRequestDto {
  id: string;
  garmentIds: number[];
  service: string;
  preferredDate: string | null;
  preferredTimeSlot: string | null;
  addressLine: string | null;
  phone: string | null;
  accessNote: string | null;
  status: string;
  partnerId?: string | null;
  partnerRef?: string | null;
  partnerStatus?: string | null;
  partnerStatusUpdatedAt?: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  purgeAfter: string | null;
}

interface RawPickupRow {
  id: string;
  user_id: number;
  garment_ids: string;
  service: string;
  preferred_date: string | null;
  preferred_time_slot: string | null;
  address_line: string | null;
  phone: string | null;
  access_note: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  purge_after: string | null;
}

interface DbLike {
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
    all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
    run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
  };
}

const db = dbMod.default as unknown as DbLike;
const DAY_MS = 86_400_000;

function isoDateOffset(daysFromNow: number): string {
  return new Date(Date.now() + daysFromNow * DAY_MS).toISOString().slice(0, 10);
}

describe('In-app doorstep pickup requests API (feature-flagged, encrypted PII, retention)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let memberA!: MemberCtx;
  let memberB!: MemberCtx;
  let memberValidation!: MemberCtx;
  let memberSweep!: MemberCtx;
  let memberRate!: MemberCtx;
  let memberDelete!: MemberCtx;

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ) {
    const headers: Record<string, string> = { ...(extraHeaders || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, headers: res.headers, json };
  }

  async function createGarmentFor(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ): Promise<number> {
    const res = await api('POST', '/garments', token, {
      closet_owner: closetOwner,
      name,
      category: 'outer',
      subcategory: 'coat',
      color_name: '차콜',
      color_hex: '#2F3136',
      fabric: '울 100%',
      ...extra,
    });
    assert.equal(res.status, 201);
    const garment = res.json.garment as { id: number };
    return Number(garment.id);
  }

  async function createMember(username: string): Promise<MemberCtx> {
    const password = 'PickupUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const token = String(login.json.token || '');
    const user = login.json.user as { id: number; defaultCloset: string };
    const garmentId = await createGarmentFor(token, user.defaultCloset, `${username} 코트`);
    return {
      id: Number(user.id),
      username,
      token,
      defaultCloset: user.defaultCloset,
      garmentId,
    };
  }

  function validRequestBody(garmentIds: number[], overrides: Record<string, unknown> = {}) {
    return {
      garmentIds,
      service: 'laundry',
      preferredDate: isoDateOffset(2),
      preferredTimeSlot: 'morning',
      addressLine: '서울특별시 강남구 테헤란로 123, 101동 202호',
      phone: '010-1234-5678',
      accessNote: '공동현관 #1234* 누르고 문 앞에 두겠습니다',
      ...overrides,
    };
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    const adminLogin = await api('POST', '/auth/login', undefined, { username: 'admin', password: 'admin' });
    assert.equal(adminLogin.status, 200);
    adminToken = String(adminLogin.json.token || '');

    memberA = await createMember('pickup_member_a');
    memberB = await createMember('pickup_member_b');
    memberValidation = await createMember('pickup_member_val');
    memberSweep = await createMember('pickup_member_sweep');
    memberRate = await createMember('pickup_member_rate');
    memberDelete = await createMember('pickup_member_del');
  });

  after(async () => {
    delete process.env.PICKUP_REQUESTS_ENABLED;
    delete process.env.PICKUP_PARTNER;
    delete process.env.PICKUP_DEMO_PREVIEW;
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('defaults to OFF and answers 404 for members, admins, onboarding demo, and unauthenticated callers', async () => {
    assert.equal(pickupServiceMod.isPickupRequestsEnabled(), false);
    const demoRes = await api('POST', '/auth/onboarding-demo', undefined, {});
    assert.equal(demoRes.status, 200);
    const demoToken = String(demoRes.json.token || '');
    const demoUser = demoRes.json.user as { id: number };

    const fakeId = '11111111-1111-4111-8111-111111111111';
    for (const token of [undefined, memberA.token, adminToken, demoToken]) {
      assert.equal((await api('GET', '/pickup/consent', token)).status, 404);
      assert.equal((await api('POST', '/pickup/consent', token, { granted: true })).status, 404);
      assert.equal((await api('DELETE', '/pickup/consent', token)).status, 404);
      assert.equal((await api('GET', '/pickup/requests', token)).status, 404);
      assert.equal((await api('POST', '/pickup/requests', token, validRequestBody([memberA.garmentId]))).status, 404);
      assert.equal((await api('GET', `/pickup/requests/${fakeId}`, token)).status, 404);
      assert.equal((await api('PATCH', `/pickup/requests/${fakeId}`, token, { status: 'cancelled' })).status, 404);
      assert.equal((await api('DELETE', `/pickup/requests/${fakeId}`, token)).status, 404);
    }

    process.env.PICKUP_REQUESTS_ENABLED = '1';
    assert.equal((await api('GET', '/pickup/requests')).status, 401);

    const siteDemo = await api('POST', '/auth/site-demo', undefined, { embed: true });
    assert.equal(siteDemo.status, 200);
    const siteDemoToken = String(siteDemo.json.token || '');
    assert.equal((await api('GET', '/pickup/requests', siteDemoToken)).status, 403);
    assert.equal((await api('POST', '/pickup/consent', siteDemoToken, { granted: true })).status, 403);

    // Onboarding demo visitor, shared onboarding_demo, and sample accounts must all be rejected (403).
    assert.equal((await api('GET', '/pickup/consent', demoToken)).status, 403);
    assert.equal((await api('POST', '/pickup/consent', demoToken, { granted: true })).status, 403);
    assert.equal((await api('GET', '/pickup/requests', demoToken)).status, 403);
    assert.equal(
      (await api('POST', '/pickup/requests', demoToken, validRequestBody([memberA.garmentId]))).status,
      403
    );
    const demoConsentCount = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_consent WHERE user_id = ?')
      .get(demoUser.id)) as { n: number };
    const demoReqCount = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_requests WHERE user_id = ?')
      .get(demoUser.id)) as { n: number };
    assert.equal(Number(demoConsentCount.n), 0);
    assert.equal(Number(demoReqCount.n), 0);

    const sessionExpiry = new Date(Date.now() + 3600_000).toISOString();
    const sharedDemo = (await onboardingDemoMod.ensureFreshOnboardingDemoAccount()) as { id: number } | null;
    const sharedDemoId = Number(sharedDemo?.id || 0);
    assert.ok(sharedDemoId > 0);
    const sharedDemoToken = 'test-shared-onboarding-demo-session-token';
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sessionTokenStoreMod.hashSessionToken(sharedDemoToken), sharedDemoId, sessionExpiry);
    assert.equal((await api('POST', '/pickup/consent', sharedDemoToken, { granted: true })).status, 403);
    assert.equal(
      (await api('POST', '/pickup/requests', sharedDemoToken, validRequestBody([memberA.garmentId]))).status,
      403
    );

    const sampleAccRes = await db
      .prepare(
        `INSERT INTO users (username, password_hash, display_name, role, auth_provider, default_closet)
         VALUES ('sample_pickup_test', '!locked!', 'Sample Test', 'member', 'sample_demo', 'sample')`
      )
      .run();
    const sampleUserId = Number(sampleAccRes.lastInsertRowid);
    assert.ok(sampleUserId > 0);
    const sampleAccToken = 'test-sample-demo-account-session-token';
    await db
      .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sessionTokenStoreMod.hashSessionToken(sampleAccToken), sampleUserId, sessionExpiry);
    assert.equal((await api('POST', '/pickup/consent', sampleAccToken, { granted: true })).status, 403);
    assert.equal(
      (await api('POST', '/pickup/requests', sampleAccToken, validRequestBody([memberA.garmentId]))).status,
      403
    );
  });

  it('requires separate pickup_consent distinct from AI consent', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';

    // Granting AI consent alone must NOT satisfy pickup consent.
    const aiGrant = await api('POST', '/auth/ai-consent', memberA.token, { granted: true });
    assert.equal(aiGrant.status, 200);

    const blocked = await api('POST', '/pickup/requests', memberA.token, validRequestBody([memberA.garmentId]));
    assert.equal(blocked.status, 428);
    assert.equal(blocked.json.code, 'PICKUP_CONSENT_REQUIRED');

    assert.equal((await api('POST', '/pickup/consent', memberA.token, { granted: false })).status, 400);
    assert.equal((await api('POST', '/pickup/consent', memberA.token, {})).status, 400);
    assert.equal((await api('POST', '/pickup/consent', memberA.token, { accepted: true })).status, 400);
    assert.equal(
      (await api('POST', '/pickup/consent', memberA.token, { granted: false, accepted: true })).status,
      400
    );
    assert.equal((await api('POST', '/pickup/consent', memberA.token, { granted: 'true' })).status, 400);
    assert.equal((await api('POST', '/pickup/consent', memberA.token, { granted: 1 })).status, 400);
    assert.equal(
      (await api('POST', '/pickup/consent', memberA.token, { granted: true, version: 'old-v0' })).status,
      400
    );

    // Older consent versions in DB must NOT count as current pickup consent.
    await db
      .prepare('INSERT INTO pickup_consent (user_id, version, granted_at) VALUES (?, ?, ?)')
      .run(memberA.id, '2026-12-v1', new Date().toISOString());
    const staleConsent = await api('GET', '/pickup/consent', memberA.token);
    assert.equal(staleConsent.status, 200);
    assert.equal(staleConsent.json.granted, false);
    assert.equal(await pickupServiceMod.hasPickupConsent(db, memberA.id), false);
    const blockedStale = await api(
      'POST',
      '/pickup/requests',
      memberA.token,
      validRequestBody([memberA.garmentId])
    );
    assert.equal(blockedStale.status, 428);
    assert.equal(blockedStale.json.code, 'PICKUP_CONSENT_REQUIRED');

    const granted = await api('POST', '/pickup/consent', memberA.token, { granted: true });
    assert.equal(granted.status, 200);
    const consent = granted.json.consent as { version: string; grantedAt: string };
    assert.equal(consent.version, pickupServiceMod.PICKUP_CONSENT_VERSION);
    assert.ok(!Number.isNaN(Date.parse(consent.grantedAt)));

    // Withdrawing AI consent must NOT affect pickup consent.
    assert.equal((await api('POST', '/auth/ai-consent', memberA.token, { granted: false })).status, 200);
    const status = await api('GET', '/pickup/consent', memberA.token);
    assert.equal(status.status, 200);
    assert.equal(status.json.granted, true);
  });

  it('validates Korean phone, address length, access note max 200 chars, dates, and garment ownership', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    assert.equal((await api('POST', '/pickup/consent', memberValidation.token, { granted: true })).status, 200);

    const badBodies: Array<[Record<string, unknown>, number]> = [
      [validRequestBody([memberValidation.garmentId], { service: 'shipping' }), 400],
      [validRequestBody([memberValidation.garmentId], { cardNumber: '4111-1111' }), 400],
      [validRequestBody([]), 400],
      [validRequestBody([memberValidation.garmentId], { garmentIds: ['1'] }), 400],
      [validRequestBody([memberValidation.garmentId], { phone: '12345' }), 400],
      [validRequestBody([memberValidation.garmentId], { phone: '+1-415-555-0199' }), 400],
      [validRequestBody([memberValidation.garmentId], { phone: '010-123-456' }), 400],
      [validRequestBody([memberValidation.garmentId], { phone: '099-1234-5678' }), 400],
      [validRequestBody([memberValidation.garmentId], { phone: '010-abcd-efgh' }), 400],
      [validRequestBody([memberValidation.garmentId], { addressLine: '서울' }), 400],
      [validRequestBody([memberValidation.garmentId], { addressLine: '가'.repeat(201) }), 400],
      [validRequestBody([memberValidation.garmentId], { accessNote: '문'.repeat(201) }), 400],
      [validRequestBody([memberValidation.garmentId], { preferredDate: '2026-02-30' }), 400],
      [validRequestBody([memberValidation.garmentId], { preferredDate: isoDateOffset(-2) }), 400],
      [validRequestBody([memberValidation.garmentId], { preferredTimeSlot: 'midnight' }), 400],
      [validRequestBody([memberValidation.garmentId], { status: 'completed' }), 400],
      [validRequestBody([memberValidation.garmentId], { status: 'cancelled' }), 400],
    ];
    for (const [body, expectedStatus] of badBodies) {
      const res = await api('POST', '/pickup/requests', memberValidation.token, body);
      assert.equal(res.status, expectedStatus, `expected ${expectedStatus} for ${JSON.stringify(body)}`);
    }

    // Other user's garment, nonexistent garment, sample garment, and wishlist garment must all be refused.
    assert.equal(
      (await api('POST', '/pickup/requests', memberValidation.token, validRequestBody([memberA.garmentId]))).status,
      403
    );
    assert.equal(
      (await api('POST', '/pickup/requests', memberValidation.token, validRequestBody([999999]))).status,
      403
    );
    const sampleRes = await api('GET', '/garments?closet=sample', memberValidation.token);
    assert.equal(sampleRes.status, 200);
    const sampleGarments = sampleRes.json.garments as Array<{ id: number }>;
    assert.ok(sampleGarments.length > 0);
    assert.equal(
      (await api('POST', '/pickup/requests', memberValidation.token, validRequestBody([sampleGarments[0].id]))).status,
      403
    );
    const wishlistGarmentId = await createGarmentFor(
      memberValidation.token,
      `wishlist_u${memberValidation.id}`,
      '위시 코트'
    );
    assert.equal(
      (await api('POST', '/pickup/requests', memberValidation.token, validRequestBody([wishlistGarmentId]))).status,
      403
    );

    // Valid Korean phone formats normalize cleanly and 200-char accessNote is accepted.
    const acceptedPhones: Array<[string, string]> = [
      ['01012345678', '010-1234-5678'],
      ['+82 10-9876-5432', '010-9876-5432'],
      ['02-123-4567', '02-123-4567'],
      ['0507-1111-2222', '0507-1111-2222'],
    ];
    for (const [rawPhone, normalized] of acceptedPhones) {
      const res = await api(
        'POST',
        '/pickup/requests',
        memberValidation.token,
        validRequestBody([memberValidation.garmentId], {
          service: 'care',
          phone: rawPhone,
          accessNote: '문'.repeat(200),
        })
      );
      assert.equal(res.status, 201);
      const reqDto = res.json.request as PickupRequestDto;
      assert.equal(reqDto.phone, normalized);
      assert.equal(reqDto.accessNote?.length, 200);
    }
  });

  it('encrypts PII at rest with AAD, never logs PII, isolates owners, and restricts submitted edits to status only', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    assert.equal((await api('POST', '/pickup/consent', memberB.token, { granted: true })).status, 200);

    const secretAddress = '서울특별시 송파구 올림픽로 300, 204동 1503호';
    const secretPhone = '010-5555-7777';
    const secretNote = '비밀번호 *9876# 문 앞 수거함';

    const capturedLogs: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origError = console.error;
    const capture = (...args: unknown[]) => {
      capturedLogs.push(args.map((a) => String(a)).join(' '));
    };
    console.log = capture;
    console.warn = capture;
    console.error = capture;

    let requestA!: PickupRequestDto;
    try {
      const created = await api(
        'POST',
        '/pickup/requests',
        memberA.token,
        validRequestBody([memberA.garmentId], {
          service: 'resale',
          addressLine: secretAddress,
          phone: secretPhone,
          accessNote: secretNote,
        })
      );
      assert.equal(created.status, 201);
      assert.match(String(created.headers.get('cache-control') || ''), /no-store/i);
      requestA = created.json.request as PickupRequestDto;
      assert.equal(requestA.status, 'draft');
      assert.equal(requestA.addressLine, secretAddress);
      assert.equal(requestA.phone, secretPhone);
      assert.equal(requestA.accessNote, secretNote);
      assert.equal(requestA.purgeAfter, null);

      // Raw database columns must hold enc:v1 ciphertext, never plaintext.
      const rawRow = (await db
        .prepare('SELECT * FROM pickup_requests WHERE id = ?')
        .get(requestA.id)) as unknown as RawPickupRow;
      assert.ok(fieldCryptoMod.isEncryptedFieldValue(rawRow.address_line));
      assert.ok(fieldCryptoMod.isEncryptedFieldValue(rawRow.phone));
      assert.ok(fieldCryptoMod.isEncryptedFieldValue(rawRow.access_note));
      assert.equal(String(rawRow.address_line).includes(secretAddress), false);
      assert.equal(String(rawRow.phone).includes('5555'), false);
      assert.equal(String(rawRow.access_note).includes('9876'), false);

      // AAD prevents transplanting ciphertext to another column or user.
      assert.equal(
        fieldCryptoMod.decryptFieldValue(rawRow.address_line, {
          aad: pickupServiceMod.pickupFieldAad('phone', requestA.id, memberA.id),
        }),
        null
      );
      assert.equal(
        fieldCryptoMod.decryptFieldValue(rawRow.address_line, {
          aad: pickupServiceMod.pickupFieldAad('address_line', requestA.id, memberB.id),
        }),
        null
      );

      // Owner isolation: memberB cannot see, read, update, or delete memberA's request.
      const listB = await api('GET', '/pickup/requests', memberB.token);
      assert.equal(listB.status, 200);
      assert.deepEqual(listB.json.requests, []);
      assert.equal((await api('GET', `/pickup/requests/${requestA.id}`, memberB.token)).status, 404);
      assert.equal((await api('PATCH', `/pickup/requests/${requestA.id}`, memberB.token, { status: 'cancelled' })).status, 404);
      assert.equal((await api('DELETE', `/pickup/requests/${requestA.id}`, memberB.token)).status, 404);
      assert.equal((await api('GET', '/pickup/requests/not-a-uuid', memberA.token)).status, 404);

      // Submitting only changes status (no partner call), and submitted requests are only cancellable.
      const submitted = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'submitted' });
      assert.equal(submitted.status, 200);
      assert.equal((submitted.json.request as PickupRequestDto).status, 'submitted');

      const editSubmitted = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, {
        addressLine: '서울특별시 마포구 월드컵북로 50',
      });
      assert.equal(editSubmitted.status, 409);
      assert.equal(editSubmitted.json.code, 'PICKUP_REQUEST_ALREADY_SUBMITTED');

      const backToDraft = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'draft' });
      assert.equal(backToDraft.status, 409);

      const selfComplete = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'completed' });
      assert.equal(selfComplete.status, 409);
      assert.equal(selfComplete.json.code, 'INVALID_STATUS_TRANSITION');

      const resubmit = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'submitted' });
      assert.equal(resubmit.status, 409);
      assert.equal(resubmit.json.code, 'INVALID_STATUS_TRANSITION');

      const cancelled = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'cancelled' });
      assert.equal(cancelled.status, 200);
      const cancelledDto = cancelled.json.request as PickupRequestDto;
      assert.equal(cancelledDto.status, 'cancelled');
      assert.ok(cancelledDto.purgeAfter && !Number.isNaN(Date.parse(cancelledDto.purgeAfter)));

      const editTerminal = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'draft' });
      assert.equal(editTerminal.status, 409);
      assert.equal(editTerminal.json.code, 'PICKUP_REQUEST_TERMINAL');
      const reopenSubmitted = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'submitted' });
      assert.equal(reopenSubmitted.status, 409);
      assert.equal(reopenSubmitted.json.code, 'PICKUP_REQUEST_TERMINAL');
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origError;
    }

    const joinedLogs = capturedLogs.join('\n');
    assert.ok(joinedLogs.includes('[fieldCrypto]'));
    assert.equal(joinedLogs.includes(secretAddress), false);
    assert.equal(joinedLogs.includes(secretPhone), false);
    assert.equal(joinedLogs.includes(secretNote), false);
  });

  it('rate-limits pickup request creation per user', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    assert.equal((await api('POST', '/pickup/consent', memberRate.token, { granted: true })).status, 200);

    const limit = pickupRoutesMod.MAX_PICKUP_CREATES_PER_WINDOW;
    for (let i = 0; i < limit; i += 1) {
      const res = await api('POST', '/pickup/requests', memberRate.token, validRequestBody([memberRate.garmentId]));
      assert.equal(res.status, 201, `create #${i + 1} should succeed`);
    }
    const blocked = await api('POST', '/pickup/requests', memberRate.token, validRequestBody([memberRate.garmentId]));
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.code, 'RATE_LIMITED');
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  });

  it('purges stored address/phone/access_note immediately when pickup consent is withdrawn', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    // Give memberB a pickup request so we verify withdrawal only touches memberA.
    const reqB = await api(
      'POST',
      '/pickup/requests',
      memberB.token,
      validRequestBody([memberB.garmentId], { service: 'donation', accessNote: 'B 메모' })
    );
    assert.equal(reqB.status, 201);
    const reqBId = (reqB.json.request as PickupRequestDto).id;

    // Re-grant AI consent on memberA to confirm pickup withdrawal does not touch AI consent.
    assert.equal((await api('POST', '/auth/ai-consent', memberA.token, { granted: true })).status, 200);

    const withdrawn = await api('DELETE', '/pickup/consent', memberA.token);
    assert.equal(withdrawn.status, 200);
    assert.equal(withdrawn.json.withdrawn, true);
    assert.ok(Number(withdrawn.json.purgedRequests) >= 1);

    const listA = await api('GET', '/pickup/requests', memberA.token);
    assert.equal(listA.status, 200);
    const rowsA = listA.json.requests as PickupRequestDto[];
    assert.ok(rowsA.length >= 1);
    for (const row of rowsA) {
      assert.equal(row.addressLine, null);
      assert.equal(row.phone, null);
      assert.equal(row.accessNote, null);
    }

    const rawNullCheck = (await db
      .prepare(
        'SELECT COUNT(*) AS n FROM pickup_requests WHERE user_id = ? AND (address_line IS NOT NULL OR phone IS NOT NULL OR access_note IS NOT NULL)'
      )
      .get(memberA.id)) as { n: number };
    assert.equal(Number(rawNullCheck.n), 0);

    // MemberA can no longer create requests until re-consenting, while AI consent remains intact.
    const blockedAfter = await api('POST', '/pickup/requests', memberA.token, validRequestBody([memberA.garmentId]));
    assert.equal(blockedAfter.status, 428);
    const meA = await api('GET', '/auth/me', memberA.token);
    assert.ok((meA.json.user as { aiProcessingConsentAt?: string | null }).aiProcessingConsentAt);

    // MemberB's data is untouched.
    const readB = await api('GET', `/pickup/requests/${reqBId}`, memberB.token);
    assert.equal(readB.status, 200);
    assert.equal((readB.json.request as PickupRequestDto).accessNote, 'B 메모');
  });

  it('sweeps completed/cancelled PII after 30 days and deletes drafts older than 7 days', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    assert.equal((await api('POST', '/pickup/consent', memberSweep.token, { granted: true })).status, 200);

    const make = async (overrides: Record<string, unknown> = {}) => {
      const res = await api(
        'POST',
        '/pickup/requests',
        memberSweep.token,
        validRequestBody([memberSweep.garmentId], overrides)
      );
      assert.equal(res.status, 201);
      return res.json.request as PickupRequestDto;
    };

    const oldDraft = await make({ status: 'draft' });
    const freshDraft = await make({ status: 'draft' });
    const activeSubmitted = await make({ status: 'submitted' });
    const cancelledReq = await make({ status: 'submitted' });
    const completedReq = await make({ status: 'submitted' });

    assert.equal(
      (await api('PATCH', `/pickup/requests/${cancelledReq.id}`, memberSweep.token, { status: 'cancelled' })).status,
      200
    );
    // Backdate oldDraft and activeSubmitted to 8 days ago; freshDraft stays 2 days ago.
    const nowMs = Date.now();
    assert.ok(completedReq.partnerRef);
    await pickupPartnersMod.advanceTestPartnerStatusForTest(db, completedReq.partnerRef, 'completed', { nowMs });
    await db
      .prepare('UPDATE pickup_requests SET created_at = ? WHERE id IN (?, ?)')
      .run(new Date(nowMs - 8 * DAY_MS).toISOString(), oldDraft.id, activeSubmitted.id);
    await db
      .prepare('UPDATE pickup_requests SET created_at = ? WHERE id = ?')
      .run(new Date(nowMs - 2 * DAY_MS).toISOString(), freshDraft.id);

    // Immediate sweep: deletes oldDraft (>7d), keeps freshDraft, keeps activeSubmitted, keeps <30d PII.
    const firstSweep = await pickupServiceMod.sweepPickupRequestRetention(db, nowMs);
    assert.equal(firstSweep.expiredSubmittedCount, 0);
    assert.equal(firstSweep.deletedDraftCount, 1);
    assert.equal(firstSweep.purgedPiiCount, 0);
    const completed = await db.prepare('SELECT * FROM pickup_requests WHERE id = ?').get(completedReq.id);
    assert.equal(completed?.status, 'completed');
    assert.equal(completed?.purge_after, new Date(nowMs + 30 * DAY_MS).toISOString());
    assert.equal(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(oldDraft.id), undefined);
    assert.ok(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(freshDraft.id));
    assert.ok(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(activeSubmitted.id));

    // At +29 days: completed/cancelled PII is still inside its 30-day window.
    const day29 = await pickupServiceMod.sweepPickupRequestRetention(db, nowMs + 29 * DAY_MS);
    assert.equal(day29.expiredSubmittedCount, 0);
    assert.equal(day29.purgedPiiCount, 0);

    // At +31 days: completed/cancelled PII is purged while metadata remains; activeSubmitted keeps PII.
    const day31 = await pickupServiceMod.sweepPickupRequestRetention(db, nowMs + 31 * DAY_MS);
    assert.equal(day31.expiredSubmittedCount, 0);
    assert.equal(day31.purgedPiiCount, 2);
    for (const id of [cancelledReq.id, completedReq.id]) {
      const row = (await db.prepare('SELECT * FROM pickup_requests WHERE id = ?').get(id)) as unknown as RawPickupRow;
      assert.ok(row, 'non-PII request record remains');
      assert.equal(row.address_line, null);
      assert.equal(row.phone, null);
      assert.equal(row.access_note, null);
    }
    const stillActive = (await db
      .prepare('SELECT * FROM pickup_requests WHERE id = ?')
      .get(activeSubmitted.id)) as unknown as RawPickupRow;
    assert.equal(stillActive.status, 'submitted');
    assert.ok(fieldCryptoMod.isEncryptedFieldValue(stillActive.address_line));
    assert.ok(fieldCryptoMod.isEncryptedFieldValue(stillActive.phone));

    // Submitted requests expire only once preferred_date is more than 30 days past.
    assert.ok(activeSubmitted.preferredDate);
    const prefMs = Date.parse(`${activeSubmitted.preferredDate}T12:00:00.000Z`);
    const day30PastPref = await pickupServiceMod.sweepPickupRequestRetention(db, prefMs + 30 * DAY_MS);
    assert.equal(day30PastPref.expiredSubmittedCount, 0);
    assert.equal(day30PastPref.purgedPiiCount, 0);

    const day31PastPref = await pickupServiceMod.sweepPickupRequestRetention(db, prefMs + 31 * DAY_MS);
    assert.equal(day31PastPref.expiredSubmittedCount, 1);
    assert.equal(day31PastPref.purgedPiiCount, 1);
    const expiredRow = (await db
      .prepare('SELECT * FROM pickup_requests WHERE id = ?')
      .get(activeSubmitted.id)) as unknown as RawPickupRow;
    assert.ok(expiredRow, 'expired submitted record retains non-PII metadata');
    assert.equal(expiredRow.status, 'cancelled');
    assert.ok(activeSubmitted.partnerRef);
    const adapter = pickupPartnersMod.getPickupPartnerAdapter(db);
    assert.equal((await adapter.getStatus(activeSubmitted.partnerRef)).status, 'cancelled');
    assert.ok(expiredRow.purge_after);
    assert.equal(expiredRow.address_line, null);
    assert.equal(expiredRow.phone, null);
    assert.equal(expiredRow.access_note, null);

    // Running the sweep again is idempotent.
    const repeat = await pickupServiceMod.sweepPickupRequestRetention(db, prefMs + 31 * DAY_MS);
    assert.equal(repeat.expiredSubmittedCount, 0);
    assert.equal(repeat.purgedPiiCount, 0);
    assert.equal(repeat.deletedDraftCount, 0);
  });

  it('checks overdue jobs with the partner and retains progress or the original terminal deadline', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    const member = await createMember('pickup_overdue');
    await api('POST', '/pickup/consent', member.token, { granted: true });
    const nowMs = Date.now() + 40 * DAY_MS;
    const changedAt = nowMs - 5 * DAY_MS;
    const jobs = new Map<string, PickupRequestDto>();
    for (const status of ['picked_up', 'in_progress', 'completed', 'cancelled', 'missing']) {
      const res = await api('POST', '/pickup/requests', member.token,
        validRequestBody([member.garmentId], { status: 'submitted' }));
      assert.equal(res.status, 201);
      const job = res.json.request as PickupRequestDto;
      assert.ok(job.partnerRef);
      jobs.set(status, job);
      if (status === 'missing') {
        await db.prepare('DELETE FROM pickup_partner_test_jobs WHERE partner_ref = ?').run(job.partnerRef);
      } else {
        await pickupPartnersMod.advanceTestPartnerStatusForTest(db, job.partnerRef, status, { nowMs: changedAt });
      }
    }

    await pickupServiceMod.sweepPickupRequestRetention(db, nowMs);
    for (const [status, job] of jobs) {
      const row = await db.prepare('SELECT * FROM pickup_requests WHERE id = ?').get(job.id);
      const terminal = status === 'completed' || status === 'cancelled';
      assert.equal(row?.status, terminal ? status : 'submitted');
      assert.equal(row?.purge_after, terminal ? new Date(changedAt + 30 * DAY_MS).toISOString() : null);
      assert.ok(row?.address_line);
    }
    await pickupServiceMod.sweepPickupRequestRetention(db, changedAt + 30 * DAY_MS);
    for (const [status, job] of jobs) {
      const row = await db.prepare('SELECT * FROM pickup_requests WHERE id = ?').get(job.id);
      assert.equal(row?.access_note === null, status === 'completed' || status === 'cancelled');
    }
  });

  it('exports decrypted pickup rows for the owner only and erases all pickup rows on account deletion', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    assert.equal((await api('POST', '/pickup/consent', memberDelete.token, { granted: true })).status, 200);
    const created = await api(
      'POST',
      '/pickup/requests',
      memberDelete.token,
      validRequestBody([memberDelete.garmentId], {
        service: 'laundry',
        status: 'submitted',
        addressLine: '서울특별시 용산구 한강대로 405, 3층',
        phone: '010-2222-3333',
        accessNote: '경비실 옆 보관',
      })
    );
    assert.equal(created.status, 201);
    const { id: delReqId, partnerRef } = created.json.request as PickupRequestDto;
    assert.ok(partnerRef);
    const progress = await pickupPartnersMod.advanceTestPartnerStatusForTest(db, partnerRef, 'scheduled');

    // Owner export decrypts address/phone/accessNote (and works even if flag is switched back off).
    process.env.PICKUP_REQUESTS_ENABLED = '0';
    try {
      const ownerExport = await api('GET', '/account/export', memberDelete.token);
      assert.equal(ownerExport.status, 200);
      const backup = ownerExport.json.backup as {
        pickupConsent?: { version: string; grantedAt: string } | null;
        pickupRequests?: PickupRequestDto[];
      };
      assert.equal(backup.pickupConsent?.version, pickupServiceMod.PICKUP_CONSENT_VERSION);
      assert.equal(backup.pickupRequests?.length, 1);
      assert.equal(backup.pickupRequests?.[0]?.id, delReqId);
      assert.equal(backup.pickupRequests?.[0]?.partnerStatus, 'scheduled');
      assert.equal(backup.pickupRequests?.[0]?.partnerStatusUpdatedAt, progress.updatedAtIso);
      assert.equal(backup.pickupRequests?.[0]?.addressLine, '서울특별시 용산구 한강대로 405, 3층');
      assert.equal(backup.pickupRequests?.[0]?.phone, '010-2222-3333');
      assert.equal(backup.pickupRequests?.[0]?.accessNote, '경비실 옆 보관');

      // Another user's export never includes memberDelete's pickup requests.
      const otherExport = await api('GET', '/account/export', memberB.token);
      assert.equal(otherExport.status, 200);
      const otherBackup = otherExport.json.backup as { pickupRequests?: PickupRequestDto[] };
      assert.equal(
        (otherBackup.pickupRequests || []).some((r) => r.id === delReqId),
        false
      );
    } finally {
      process.env.PICKUP_REQUESTS_ENABLED = '1';
    }

    // Permanent account deletion removes all pickup_requests and pickup_consent rows for that user only.
    // Earlier sweeps may have removed memberB's drafts; give memberB a row of its own to prove it survives.
    await db
      .prepare("INSERT INTO pickup_requests (id, user_id, service, status) VALUES (?, ?, 'laundry', 'submitted')")
      .run(`survivor-${memberB.id}`, memberB.id);
    const delRes = await api('DELETE', '/auth/account', memberDelete.token, await deletionBody(baseUrl, memberDelete.token));
    assert.equal(delRes.status, 200);

    const leftReq = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_requests WHERE user_id = ?')
      .get(memberDelete.id)) as { n: number };
    const leftConsent = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_consent WHERE user_id = ?')
      .get(memberDelete.id)) as { n: number };
    assert.equal(Number(leftReq.n), 0);
    assert.equal(Number(leftConsent.n), 0);

    const bLeft = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_requests WHERE user_id = ?')
      .get(memberB.id)) as { n: number };
    assert.ok(Number(bLeft.n) >= 1, 'other users keep their pickup rows');

    // PostgreSQL adapter parity: neither table has an auto-increment id, so INSERT must not append RETURNING id.
    const insertReqSql = 'INSERT INTO pickup_requests (id, user_id) VALUES ($1, $2)';
    const insertConsentSql = 'INSERT INTO pickup_consent (user_id, version, granted_at) VALUES ($1, $2, $3)';
    assert.equal(dbAdapterMod.appendReturningIdIfNeeded(insertReqSql), insertReqSql);
    assert.equal(dbAdapterMod.appendReturningIdIfNeeded(insertConsentSql), insertConsentSql);
  });

  it('rejects shared garments owned by another closet member and untagged shared-closet garments', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    const sharedOwner = await createMember('pickup_shared_owner');
    const sharedPartner = await createMember('pickup_shared_partner');
    assert.equal((await api('POST', '/pickup/consent', sharedOwner.token, { granted: true })).status, 200);
    assert.equal((await api('POST', '/pickup/consent', sharedPartner.token, { granted: true })).status, 200);

    const inviteRes = await api('POST', '/closets/invitations', sharedOwner.token, {
      closetKey: sharedOwner.defaultCloset,
      mode: 'invite',
      channel: 'link',
    });
    assert.equal(inviteRes.status, 201);
    const inviteToken = String(inviteRes.json.inviteUrl || '').split('/invite/')[1] || '';
    assert.ok(inviteToken.length > 0);
    const acceptRes = await api(
      'POST',
      `/closets/invitations/${inviteToken}/accept`,
      sharedPartner.token,
      {}
    );
    assert.equal(acceptRes.status, 200);

    const partnerSharedGarmentId = await createGarmentFor(
      sharedPartner.token,
      sharedOwner.defaultCloset,
      '공유 캐시미어 니트',
      { ownership_scope: 'shared' }
    );

    const blockedSingle = await api(
      'POST',
      '/pickup/requests',
      sharedOwner.token,
      validRequestBody([partnerSharedGarmentId])
    );
    assert.equal(blockedSingle.status, 403);
    assert.equal(blockedSingle.json.code, 'GARMENT_NOT_OWNED');

    const blockedMixed = await api(
      'POST',
      '/pickup/requests',
      sharedOwner.token,
      validRequestBody([sharedOwner.garmentId, partnerSharedGarmentId])
    );
    assert.equal(blockedMixed.status, 403);
    assert.equal(blockedMixed.json.code, 'GARMENT_NOT_OWNED');

    const ownerOwnAllowed = await api(
      'POST',
      '/pickup/requests',
      sharedPartner.token,
      validRequestBody([partnerSharedGarmentId])
    );
    assert.equal(ownerOwnAllowed.status, 201);

    const untaggedId = await createGarmentFor(
      sharedPartner.token,
      sharedOwner.defaultCloset,
      '미지정 공유 의류',
      { ownership_scope: 'shared' }
    );
    await db.prepare('UPDATE garments SET owner_user_id = NULL WHERE id = ?').run(untaggedId);
    const blockedUntagged = await api(
      'POST',
      '/pickup/requests',
      sharedOwner.token,
      validRequestBody([untaggedId])
    );
    assert.equal(blockedUntagged.status, 403);
    assert.equal(blockedUntagged.json.code, 'GARMENT_NOT_OWNED');
  });

  it('enforces conditional PATCH conflicts, draft submit re-validation, and DELETE status rules', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    const memberLife = await createMember('pickup_member_life');
    assert.equal((await api('POST', '/pickup/consent', memberLife.token, { granted: true })).status, 200);

    // Conditional PATCH conflict on stale status + never reopening cancelled/completed rows.
    const draftConflictRes = await api(
      'POST',
      '/pickup/requests',
      memberLife.token,
      validRequestBody([memberLife.garmentId], { status: 'draft' })
    );
    assert.equal(draftConflictRes.status, 201);
    const draftConflict = draftConflictRes.json.request as PickupRequestDto;
    const staleDraftRow = await db
      .prepare('SELECT * FROM pickup_requests WHERE id = ?')
      .get(draftConflict.id);
    assert.ok(staleDraftRow);
    assert.equal(
      (await api('PATCH', `/pickup/requests/${draftConflict.id}`, memberLife.token, { status: 'cancelled' })).status,
      200
    );
    const staleUpdate = await pickupServiceMod.updatePickupRequest(
      db,
      memberLife.id,
      staleDraftRow,
      { status: 'submitted' }
    );
    assert.equal(staleUpdate.ok, false);
    assert.equal(staleUpdate.status, 409);
    const stillCancelled = (await db
      .prepare('SELECT status FROM pickup_requests WHERE id = ?')
      .get(draftConflict.id)) as { status: string };
    assert.equal(stillCancelled.status, 'cancelled');

    // Concurrent PATCH submit race on draft: one succeeds (200), the other conflicts (409).
    const raceDraftRes = await api(
      'POST',
      '/pickup/requests',
      memberLife.token,
      validRequestBody([memberLife.garmentId], { status: 'draft' })
    );
    assert.equal(raceDraftRes.status, 201);
    const raceDraftId = (raceDraftRes.json.request as PickupRequestDto).id;
    const [raceA, raceB] = await Promise.all([
      api('PATCH', `/pickup/requests/${raceDraftId}`, memberLife.token, { status: 'submitted' }),
      api('PATCH', `/pickup/requests/${raceDraftId}`, memberLife.token, { status: 'submitted' }),
    ]);
    assert.deepEqual([raceA.status, raceB.status].sort(), [200, 409]);

    // Completed terminal row refuses PATCH and DELETE.
    const completedRes = await api(
      'POST',
      '/pickup/requests',
      memberLife.token,
      validRequestBody([memberLife.garmentId], { status: 'submitted' })
    );
    assert.equal(completedRes.status, 201);
    const completedId = (completedRes.json.request as PickupRequestDto).id;
    await db
      .prepare("UPDATE pickup_requests SET status = 'completed', purge_after = ? WHERE id = ?")
      .run(new Date(Date.now() + 30 * DAY_MS).toISOString(), completedId);
    assert.equal(
      (await api('PATCH', `/pickup/requests/${completedId}`, memberLife.token, { status: 'draft' })).status,
      409
    );
    assert.equal(
      (await api('PATCH', `/pickup/requests/${completedId}`, memberLife.token, { status: 'cancelled' })).status,
      409
    );
    const delCompleted = await api('DELETE', `/pickup/requests/${completedId}`, memberLife.token);
    assert.equal(delCompleted.status, 409);
    assert.equal(delCompleted.json.code, 'PICKUP_REQUEST_TERMINAL');
    assert.ok(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(completedId));

    // Status-only draft submit re-validates preferred_date, decryptable contacts, and garment ownership.
    const tempGarmentId = await createGarmentFor(memberLife.token, memberLife.defaultCloset, '임시 코트');
    const submitDraftRes = await api(
      'POST',
      '/pickup/requests',
      memberLife.token,
      validRequestBody([tempGarmentId], { status: 'draft' })
    );
    assert.equal(submitDraftRes.status, 201);
    const submitDraftId = (submitDraftRes.json.request as PickupRequestDto).id;
    const origSubmitRow = (await db
      .prepare('SELECT * FROM pickup_requests WHERE id = ?')
      .get(submitDraftId)) as unknown as RawPickupRow;

    await db
      .prepare('UPDATE pickup_requests SET preferred_date = ? WHERE id = ?')
      .run(isoDateOffset(-1), submitDraftId);
    const pastSubmit = await api('PATCH', `/pickup/requests/${submitDraftId}`, memberLife.token, {
      status: 'submitted',
    });
    assert.equal(pastSubmit.status, 400);
    assert.equal(pastSubmit.json.code, 'INVALID_PREFERRED_DATE');
    await db
      .prepare('UPDATE pickup_requests SET preferred_date = ? WHERE id = ?')
      .run(origSubmitRow.preferred_date, submitDraftId);

    const origErr = console.error;
    console.error = () => {};
    try {
      await db
        .prepare('UPDATE pickup_requests SET address_line = ? WHERE id = ?')
        .run('enc:v1:k1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA:AAAA', submitDraftId);
      const badAddrSubmit = await api('PATCH', `/pickup/requests/${submitDraftId}`, memberLife.token, {
        status: 'submitted',
      });
      assert.equal(badAddrSubmit.status, 400);
      assert.equal(badAddrSubmit.json.code, 'PICKUP_CONTACT_UNREADABLE');
      await db
        .prepare('UPDATE pickup_requests SET address_line = ? WHERE id = ?')
        .run(origSubmitRow.address_line, submitDraftId);

      await db
        .prepare('UPDATE pickup_requests SET access_note = ? WHERE id = ?')
        .run('enc:v1:k1:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA:AAAA', submitDraftId);
      const badNoteSubmit = await api('PATCH', `/pickup/requests/${submitDraftId}`, memberLife.token, {
        status: 'submitted',
      });
      assert.equal(badNoteSubmit.status, 400);
      assert.equal(badNoteSubmit.json.code, 'PICKUP_CONTACT_UNREADABLE');
      await db
        .prepare('UPDATE pickup_requests SET access_note = ? WHERE id = ?')
        .run(origSubmitRow.access_note, submitDraftId);
    } finally {
      console.error = origErr;
    }

    await db.prepare('DELETE FROM garments WHERE id = ?').run(tempGarmentId);
    const lostGarmentSubmit = await api('PATCH', `/pickup/requests/${submitDraftId}`, memberLife.token, {
      status: 'submitted',
    });
    assert.equal(lostGarmentSubmit.status, 403);
    assert.equal(lostGarmentSubmit.json.code, 'GARMENT_NOT_OWNED');

    // DELETE rules: draft -> deleted; submitted -> cancelled (kept); cancelled -> 409 (kept).
    const delDraftRes = await api('DELETE', `/pickup/requests/${submitDraftId}`, memberLife.token);
    assert.equal(delDraftRes.status, 200);
    assert.equal(delDraftRes.json.deleted, true);
    assert.equal(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(submitDraftId), undefined);

    const submittedForDelRes = await api(
      'POST',
      '/pickup/requests',
      memberLife.token,
      validRequestBody([memberLife.garmentId], { status: 'submitted' })
    );
    assert.equal(submittedForDelRes.status, 201);
    const submittedForDelId = (submittedForDelRes.json.request as PickupRequestDto).id;
    const delSubmitted = await api('DELETE', `/pickup/requests/${submittedForDelId}`, memberLife.token);
    assert.equal(delSubmitted.status, 200);
    assert.equal(delSubmitted.json.deleted, false);
    assert.equal(delSubmitted.json.cancelled, true);
    const cancelledViaDel = delSubmitted.json.request as PickupRequestDto;
    assert.equal(cancelledViaDel.status, 'cancelled');
    assert.ok(cancelledViaDel.purgeAfter);

    const delCancelled = await api('DELETE', `/pickup/requests/${submittedForDelId}`, memberLife.token);
    assert.equal(delCancelled.status, 409);
    assert.equal(delCancelled.json.code, 'PICKUP_REQUEST_TERMINAL');
    assert.ok(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(submittedForDelId));
  });

  it('blocks writes after consent withdrawal or stale version and preserves fieldCrypto fallback rotation', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    const memberRace = await createMember('pickup_member_race');
    assert.equal((await api('POST', '/pickup/consent', memberRace.token, { granted: true })).status, 200);

    const draftRes = await api(
      'POST',
      '/pickup/requests',
      memberRace.token,
      validRequestBody([memberRace.garmentId], { status: 'draft' })
    );
    assert.equal(draftRes.status, 201);
    const draftId = (draftRes.json.request as PickupRequestDto).id;
    const draftRow = await db.prepare('SELECT * FROM pickup_requests WHERE id = ?').get(draftId);
    assert.ok(draftRow);

    // Stale consent version blocks non-cancel PATCH with 428.
    await db
      .prepare('UPDATE pickup_consent SET version = ? WHERE user_id = ?')
      .run('2026-01-v0', memberRace.id);
    const stalePatch = await api('PATCH', `/pickup/requests/${draftId}`, memberRace.token, { service: 'care' });
    assert.equal(stalePatch.status, 428);
    assert.equal(stalePatch.json.code, 'PICKUP_CONSENT_REQUIRED');

    // After withdrawal, transactional consent re-check blocks direct create/update writes.
    assert.equal((await api('DELETE', '/pickup/consent', memberRace.token)).status, 200);
    const blockedCreate = await pickupServiceMod.createPickupRequest(
      db,
      memberRace.id,
      validRequestBody([memberRace.garmentId])
    );
    assert.equal(blockedCreate.ok, false);
    assert.equal(blockedCreate.status, 428);
    const blockedUpdate = await pickupServiceMod.updatePickupRequest(
      db,
      memberRace.id,
      draftRow,
      { addressLine: '서울특별시 종로구 세종대로 175' }
    );
    assert.equal(blockedUpdate.ok, false);
    assert.equal(blockedUpdate.status, 428);

    // Concurrent withdrawal vs POST never leaves PII stored once consent is withdrawn.
    assert.equal((await api('POST', '/pickup/consent', memberRace.token, { granted: true })).status, 200);
    await Promise.all([
      api('DELETE', '/pickup/consent', memberRace.token),
      api('POST', '/pickup/requests', memberRace.token, validRequestBody([memberRace.garmentId])),
    ]);
    const remainingPii = (await db
      .prepare(
        'SELECT COUNT(*) AS n FROM pickup_requests WHERE user_id = ? AND (address_line IS NOT NULL OR phone IS NOT NULL OR access_note IS NOT NULL)'
      )
      .get(memberRace.id)) as { n: number };
    assert.equal(Number(remainingPii.n), 0);

    // fieldCrypto: rotation away from fallback keys still decrypts old rows and logs redacted errors.
    const aad = pickupServiceMod.pickupFieldAad(
      'address_line',
      '22222222-2222-4222-8222-222222222222',
      memberRace.id
    );
    const sampleAddr = '서울특별시 중구 세종대로 110, 101호';
    const fallbackAiKey = 'a'.repeat(40);
    const rotatedKey = 'b'.repeat(40);
    const unrelatedKey = 'd'.repeat(40);

    const encFromAiFallback = fieldCryptoMod.encryptFieldValue(sampleAddr, {
      aad,
      env: { NODE_ENV: 'production', AI_CREDENTIAL_ENCRYPTION_KEY: fallbackAiKey },
    });
    assert.equal(
      fieldCryptoMod.decryptFieldValue(encFromAiFallback, {
        aad,
        env: {
          NODE_ENV: 'production',
          PII_FIELD_ENCRYPTION_KEY: rotatedKey,
          PII_FIELD_ENCRYPTION_KEY_ID: 'k2',
          AI_CREDENTIAL_ENCRYPTION_KEY: fallbackAiKey,
        },
      }),
      sampleAddr
    );
    assert.equal(
      fieldCryptoMod.decryptFieldValue(encFromAiFallback, {
        aad,
        env: {
          NODE_ENV: 'production',
          PII_FIELD_ENCRYPTION_KEY: rotatedKey,
          PII_FIELD_ENCRYPTION_KEY_ID: 'k2',
          PII_FIELD_ENCRYPTION_PREVIOUS_KEYS: `k1:${fallbackAiKey}`,
        },
      }),
      sampleAddr
    );

    const encFromDevFallback = fieldCryptoMod.encryptFieldValue(sampleAddr, {
      aad,
      env: { NODE_ENV: 'test' },
    });
    assert.equal(
      fieldCryptoMod.decryptFieldValue(encFromDevFallback, {
        aad,
        env: {
          NODE_ENV: 'test',
          PII_FIELD_ENCRYPTION_KEY: rotatedKey,
          PII_FIELD_ENCRYPTION_KEY_ID: 'k2',
        },
      }),
      sampleAddr
    );

    const decryptErrLogs: string[] = [];
    const origErr = console.error;
    console.error = (...args: unknown[]) => {
      decryptErrLogs.push(args.map((a) => String(a)).join(' '));
    };
    try {
      assert.equal(
        fieldCryptoMod.decryptFieldValue(encFromAiFallback, {
          aad,
          env: { NODE_ENV: 'production', PII_FIELD_ENCRYPTION_KEY: unrelatedKey },
        }),
        null
      );
    } finally {
      console.error = origErr;
    }
    const errText = decryptErrLogs.join('\n');
    assert.ok(errText.includes('[fieldCrypto]'));
    assert.equal(errText.includes(sampleAddr), false);
    assert.equal(errText.includes(encFromAiFallback), false);
    assert.equal(errText.includes(fallbackAiKey), false);
    assert.equal(errText.includes(unrelatedKey), false);
  });

  it('exposes GET /api/pickup/config regardless of flag for members and demo preview accounts, and rejects unauthenticated callers', async () => {
    const demoRes = await api('POST', '/auth/onboarding-demo', undefined, {});
    assert.equal(demoRes.status, 200);
    const demoToken = String(demoRes.json.token || '');
    const siteDemo = await api('POST', '/auth/site-demo', undefined, { embed: true });
    assert.equal(siteDemo.status, 200);
    const siteDemoToken = String(siteDemo.json.token || '');

    try {
      delete process.env.PICKUP_REQUESTS_ENABLED;
      delete process.env.PICKUP_DEMO_PREVIEW;

      // Unauthenticated caller is refused even though /config bypasses the flag-off 404 gate.
      assert.equal((await api('GET', '/pickup/config')).status, 401);

      // Flag OFF: member gets enabled=false, preview=false; demo/sample accounts get preview=true.
      const memberOff = await api('GET', '/pickup/config', memberA.token);
      assert.equal(memberOff.status, 200);
      assert.match(String(memberOff.headers.get('cache-control') || ''), /no-store/i);
      assert.equal(memberOff.json.enabled, false);
      assert.equal(memberOff.json.preview, false);

      const demoOff = await api('GET', '/pickup/config', demoToken);
      assert.equal(demoOff.status, 200);
      assert.equal(demoOff.json.enabled, false);
      assert.equal(demoOff.json.preview, true);

      const sampleGuestOff = await api('GET', '/pickup/config', undefined, undefined, {
        'X-Demo-Mode': 'sample',
      });
      assert.equal(sampleGuestOff.status, 200);
      assert.equal(sampleGuestOff.json.enabled, false);
      assert.equal(sampleGuestOff.json.preview, true);

      const siteDemoOff = await api('GET', '/pickup/config', siteDemoToken);
      assert.equal(siteDemoOff.status, 200);
      assert.equal(siteDemoOff.json.enabled, false);
      assert.equal(siteDemoOff.json.preview, true);

      // Everything else under /api/pickup remains 404 while flag is off.
      assert.equal((await api('GET', '/pickup/requests', demoToken)).status, 404);
      assert.equal((await api('GET', '/pickup/requests', memberA.token)).status, 404);

      // Flag ON: member gets enabled=true, preview=false; demo keeps enabled=false, preview=true & 403 on other routes.
      process.env.PICKUP_REQUESTS_ENABLED = '1';
      assert.equal((await api('GET', '/pickup/config')).status, 401);

      const memberOn = await api('GET', '/pickup/config', memberA.token);
      assert.equal(memberOn.status, 200);
      assert.equal(memberOn.json.enabled, true);
      assert.equal(memberOn.json.preview, false);

      const demoOn = await api('GET', '/pickup/config', demoToken);
      assert.equal(demoOn.status, 200);
      assert.equal(demoOn.json.enabled, false);
      assert.equal(demoOn.json.preview, true);
      assert.equal((await api('GET', '/pickup/requests', demoToken)).status, 403);

      // PICKUP_DEMO_PREVIEW=false disables demo preview without affecting regular members.
      process.env.PICKUP_DEMO_PREVIEW = 'false';
      const demoPreviewDisabled = await api('GET', '/pickup/config', demoToken);
      assert.equal(demoPreviewDisabled.status, 200);
      assert.equal(demoPreviewDisabled.json.enabled, false);
      assert.equal(demoPreviewDisabled.json.preview, false);

      const samplePreviewDisabled = await api('GET', '/pickup/config', undefined, undefined, {
        'X-Demo-Mode': 'sample',
      });
      assert.equal(samplePreviewDisabled.status, 200);
      assert.equal(samplePreviewDisabled.json.enabled, false);
      assert.equal(samplePreviewDisabled.json.preview, false);

      const memberStillOn = await api('GET', '/pickup/config', memberA.token);
      assert.equal(memberStillOn.status, 200);
      assert.equal(memberStillOn.json.enabled, true);
      assert.equal(memberStillOn.json.preview, false);
    } finally {
      delete process.env.PICKUP_REQUESTS_ENABLED;
      delete process.env.PICKUP_DEMO_PREVIEW;
    }
  });

  it('routes submit, getStatus, and cancel through the test partner adapter and refuses unknown PICKUP_PARTNER with 503', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    delete process.env.PICKUP_PARTNER;
    const memberPartner = await createMember('pickup_member_partner');
    assert.equal((await api('POST', '/pickup/consent', memberPartner.token, { granted: true })).status, 200);

    try {
      const created = await api(
        'POST',
        '/pickup/requests',
        memberPartner.token,
        validRequestBody([memberPartner.garmentId], { status: 'submitted' })
      );
      assert.equal(created.status, 201);
      const reqDto = created.json.request as PickupRequestDto;
      assert.equal(reqDto.status, 'submitted');
      assert.equal(reqDto.partnerId, 'test');
      assert.ok(typeof reqDto.partnerRef === 'string' && reqDto.partnerRef.startsWith('test_'));
      assert.equal(reqDto.partnerStatus, 'received');
      assert.ok(reqDto.partnerStatusUpdatedAt && !Number.isNaN(Date.parse(reqDto.partnerStatusUpdatedAt)));

      // Status comes from adapter.getStatus and stays received until advanced by test-only helper.
      const reread = await api('GET', `/pickup/requests/${reqDto.id}`, memberPartner.token);
      assert.equal(reread.status, 200);
      assert.equal((reread.json.request as PickupRequestDto).partnerStatus, 'received');

      await pickupPartnersMod.advanceTestPartnerStatusForTest(db, reqDto.partnerRef, 'scheduled');
      const afterAdvance = await api('GET', `/pickup/requests/${reqDto.id}`, memberPartner.token);
      assert.equal(afterAdvance.status, 200);
      assert.equal((afterAdvance.json.request as PickupRequestDto).partnerStatus, 'scheduled');

      // Cancelling calls adapter.cancel and reflects cancelled via adapter.getStatus.
      const cancelled = await api('PATCH', `/pickup/requests/${reqDto.id}`, memberPartner.token, {
        status: 'cancelled',
      });
      assert.equal(cancelled.status, 200);
      const cancelledDto = cancelled.json.request as PickupRequestDto;
      assert.equal(cancelledDto.status, 'cancelled');
      assert.equal(cancelledDto.partnerStatus, 'cancelled');

      // Completed partner job cannot be cancelled.
      const second = await api(
        'POST',
        '/pickup/requests',
        memberPartner.token,
        validRequestBody([memberPartner.garmentId], { status: 'submitted' })
      );
      assert.equal(second.status, 201);
      const secondDto = second.json.request as PickupRequestDto;
      assert.ok(secondDto.partnerRef);
      await pickupPartnersMod.advanceTestPartnerStatusForTest(db, secondDto.partnerRef, 'completed');
      const cancelCompleted = await api('PATCH', `/pickup/requests/${secondDto.id}`, memberPartner.token, {
        status: 'cancelled',
      });
      assert.equal(cancelCompleted.status, 409);
      assert.equal(cancelCompleted.json.code, 'PICKUP_REQUEST_NOT_CANCELLABLE');
      const readCompleted = await api('GET', `/pickup/requests/${secondDto.id}`, memberPartner.token);
      assert.equal(readCompleted.status, 200);
      const completed = readCompleted.json.request as PickupRequestDto;
      assert.equal(completed.partnerStatus, 'completed');
      assert.equal(completed.status, 'completed');
      assert.ok(completed.partnerStatusUpdatedAt);
      assert.equal(completed.purgeAfter, new Date(Date.parse(completed.partnerStatusUpdatedAt) + 30 * DAY_MS).toISOString());
      const stored = await db.prepare('SELECT * FROM pickup_requests WHERE id = ?').get(secondDto.id);
      assert.equal(stored?.status, 'completed');
      assert.equal(stored?.purge_after, completed.purgeAfter);

      // Any PICKUP_PARTNER other than test refuses with 503 and does not fall back.
      process.env.PICKUP_PARTNER = 'unsupported_partner';
      const refusedList = await api('GET', '/pickup/requests', memberPartner.token);
      assert.equal(refusedList.status, 503);
      assert.equal(refusedList.json.code, 'PICKUP_PARTNER_UNAVAILABLE');
      const refusedCreate = await api(
        'POST',
        '/pickup/requests',
        memberPartner.token,
        validRequestBody([memberPartner.garmentId], { status: 'submitted' })
      );
      assert.equal(refusedCreate.status, 503);
      assert.equal(refusedCreate.json.code, 'PICKUP_PARTNER_UNAVAILABLE');
      const refusedGet = await api('GET', `/pickup/requests/${reqDto.id}`, memberPartner.token);
      assert.equal(refusedGet.status, 503);
      const refusedDel = await api('DELETE', `/pickup/requests/${secondDto.id}`, memberPartner.token);
      assert.equal(refusedDel.status, 503);
    } finally {
      delete process.env.PICKUP_PARTNER;
    }
  });

  it('replays POST /pickup/requests for retries with the same X-Idempotency-Key without storing PII and creates a new row on changed content', async () => {
    process.env.PICKUP_REQUESTS_ENABLED = '1';
    const memberIdem = await createMember('pickup_member_idem');
    assert.equal((await api('POST', '/pickup/consent', memberIdem.token, { granted: true })).status, 200);

    const idemKey = 'pickup_retry_key_001';
    const body1 = validRequestBody([memberIdem.garmentId], {
      status: 'submitted',
      addressLine: '서울특별시 서초구 반포대로 123, 301동 402호',
      phone: '010-7777-8888',
      accessNote: '공동현관 *4321# 문 앞',
    });

    const first = await api('POST', '/pickup/requests', memberIdem.token, body1, {
      'X-Idempotency-Key': idemKey,
    });
    assert.equal(first.status, 201);
    const firstReq = first.json.request as PickupRequestDto;
    assert.ok(firstReq.id);
    assert.ok(firstReq.partnerRef);
    assert.equal(firstReq.addressLine, body1.addressLine);

    // The stored idempotency replay payload must not hold plaintext PII.
    const idemRow = (await db
      .prepare(
        'SELECT status_code, response_json FROM api_idempotency_keys WHERE user_id = ? AND mutation_id = ?'
      )
      .get(memberIdem.id, idemKey)) as { status_code: number; response_json: string } | undefined;
    assert.ok(idemRow);
    assert.equal(Number(idemRow.status_code), 201);
    assert.equal(String(idemRow.response_json).includes(String(body1.addressLine)), false);
    assert.equal(String(idemRow.response_json).includes(String(body1.phone)), false);
    assert.equal(String(idemRow.response_json).includes(String(body1.accessNote)), false);

    // Retry after a lost answer returns the original request and keeps one row.
    const retry = await api('POST', '/pickup/requests', memberIdem.token, body1, {
      'X-Idempotency-Key': idemKey,
    });
    assert.equal(retry.status, 201);
    assert.equal(retry.headers.get('x-idempotent-replay'), 'true');
    const retryReq = retry.json.request as PickupRequestDto;
    assert.equal(retryReq.id, firstReq.id);
    assert.equal(retryReq.partnerRef, firstReq.partnerRef);

    const countAfterRetry = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_requests WHERE user_id = ?')
      .get(memberIdem.id)) as { n: number };
    const partnerJobsAfterRetry = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_partner_test_jobs WHERE request_id = ?')
      .get(firstReq.id)) as { n: number };
    assert.equal(Number(countAfterRetry.n), 1);
    assert.equal(Number(partnerJobsAfterRetry.n), 1);

    // Concurrent duplicates with the same key still create only one row.
    const raceKey = 'pickup_race_key_002';
    const [raceResA, raceResB] = await Promise.all([
      api('POST', '/pickup/requests', memberIdem.token, body1, { 'X-Idempotency-Key': raceKey }),
      api('POST', '/pickup/requests', memberIdem.token, body1, { 'X-Idempotency-Key': raceKey }),
    ]);
    assert.equal(raceResA.status, 201);
    assert.equal(raceResB.status, 201);
    assert.equal(
      (raceResA.json.request as PickupRequestDto).id,
      (raceResB.json.request as PickupRequestDto).id
    );
    const countAfterRace = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_requests WHERE user_id = ?')
      .get(memberIdem.id)) as { n: number };
    assert.equal(Number(countAfterRace.n), 2);

    // Reusing a key with changed content is rejected with 409.
    const body2 = validRequestBody([memberIdem.garmentId], {
      status: 'submitted',
      addressLine: '서울특별시 마포구 월드컵북로 99, 5층',
      phone: '010-7777-8888',
      accessNote: '경비실 앞 보관',
    });
    const mismatch = await api('POST', '/pickup/requests', memberIdem.token, body2, {
      'X-Idempotency-Key': idemKey,
    });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.json.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH');

    // Changed content with a new key creates a new pickup request row.
    const changed = await api('POST', '/pickup/requests', memberIdem.token, body2, {
      'X-Idempotency-Key': 'pickup_new_key_003',
    });
    assert.equal(changed.status, 201);
    const changedReq = changed.json.request as PickupRequestDto;
    assert.notEqual(changedReq.id, firstReq.id);
    assert.notEqual(changedReq.partnerRef, firstReq.partnerRef);

    const countAfterChange = (await db
      .prepare('SELECT COUNT(*) AS n FROM pickup_requests WHERE user_id = ?')
      .get(memberIdem.id)) as { n: number };
    assert.equal(Number(countAfterChange.n), 3);
  });
});
