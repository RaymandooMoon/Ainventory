// API tests for feature-flagged in-app doorstep pickup requests (docs/PICKUP_REQUEST_DESIGN.md)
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
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  dbAdapterMod,
  fieldCryptoMod,
  pickupServiceMod,
  pickupRoutesMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/dbAdapter.js'),
  import('../../server/fieldCrypto.js'),
  import('../../server/pickupService.js'),
  import('../../server/routes/pickupRoutes.js'),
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
  createdAt: string | null;
  updatedAt: string | null;
  purgeAfter: string | null;
}

interface RawPickupRow {
  id: string;
  user_id: number;
  garment_ids: string;
  service: string;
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

  async function api(method: string, url: string, token?: string, body?: unknown) {
    const headers: Record<string, string> = {};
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
    name: string
  ): Promise<number> {
    const res = await api('POST', '/garments', token, {
      closet_owner: closetOwner,
      name,
      category: 'outer',
      subcategory: 'coat',
      color_name: '차콜',
      color_hex: '#2F3136',
      fabric: '울 100%',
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
    assert.equal(
      (await api('POST', '/pickup/consent', memberA.token, { granted: true, version: 'old-v0' })).status,
      400
    );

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

      // Submitting only changes status (no partner call), and submitted requests refuse non-status edits.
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

      const completed = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'completed' });
      assert.equal(completed.status, 200);
      const completedDto = completed.json.request as PickupRequestDto;
      assert.equal(completedDto.status, 'completed');
      assert.ok(completedDto.purgeAfter && !Number.isNaN(Date.parse(completedDto.purgeAfter)));

      const editTerminal = await api('PATCH', `/pickup/requests/${requestA.id}`, memberA.token, { status: 'cancelled' });
      assert.equal(editTerminal.status, 409);
      assert.equal(editTerminal.json.code, 'PICKUP_REQUEST_TERMINAL');
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origError;
    }

    const joinedLogs = capturedLogs.join('\n');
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
    assert.equal(
      (await api('PATCH', `/pickup/requests/${completedReq.id}`, memberSweep.token, { status: 'completed' })).status,
      200
    );

    // Backdate oldDraft and activeSubmitted to 8 days ago; freshDraft stays 2 days ago.
    const nowMs = Date.now();
    await db
      .prepare('UPDATE pickup_requests SET created_at = ? WHERE id IN (?, ?)')
      .run(new Date(nowMs - 8 * DAY_MS).toISOString(), oldDraft.id, activeSubmitted.id);
    await db
      .prepare('UPDATE pickup_requests SET created_at = ? WHERE id = ?')
      .run(new Date(nowMs - 2 * DAY_MS).toISOString(), freshDraft.id);

    // Immediate sweep: deletes oldDraft (>7d), keeps freshDraft, keeps activeSubmitted, keeps <30d PII.
    const firstSweep = await pickupServiceMod.sweepPickupRequestRetention(db, nowMs);
    assert.equal(firstSweep.deletedDraftCount, 1);
    assert.equal(firstSweep.purgedPiiCount, 0);
    assert.equal(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(oldDraft.id), undefined);
    assert.ok(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(freshDraft.id));
    assert.ok(await db.prepare('SELECT id FROM pickup_requests WHERE id = ?').get(activeSubmitted.id));

    // At +29 days: completed/cancelled PII is still inside its 30-day window.
    const day29 = await pickupServiceMod.sweepPickupRequestRetention(db, nowMs + 29 * DAY_MS);
    assert.equal(day29.purgedPiiCount, 0);

    // At +31 days: completed/cancelled PII is purged while metadata remains; activeSubmitted keeps PII.
    const day31 = await pickupServiceMod.sweepPickupRequestRetention(db, nowMs + 31 * DAY_MS);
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
    assert.ok(fieldCryptoMod.isEncryptedFieldValue(stillActive.address_line));
    assert.ok(fieldCryptoMod.isEncryptedFieldValue(stillActive.phone));

    // Running the sweep again is idempotent.
    const repeat = await pickupServiceMod.sweepPickupRequestRetention(db, nowMs + 31 * DAY_MS);
    assert.equal(repeat.purgedPiiCount, 0);
    assert.equal(repeat.deletedDraftCount, 0);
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
        addressLine: '서울특별시 용산구 한강대로 405, 3층',
        phone: '010-2222-3333',
        accessNote: '경비실 옆 보관',
      })
    );
    assert.equal(created.status, 201);
    const delReqId = (created.json.request as PickupRequestDto).id;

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
    const delRes = await api('DELETE', '/auth/account', memberDelete.token, {
      confirmPermanentDelete: true,
    });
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
});
