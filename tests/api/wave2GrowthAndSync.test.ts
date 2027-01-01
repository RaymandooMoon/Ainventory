import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave2-growth-test-'));
const isolatedDbPath = path.join(tmpDir, 'wave2-growth.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.CBT_BATCH_API_TOKEN = 'wave2-test-batch-token-secret';

const [{ default: express }, { createApiRouter }, dbMod, digestMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../scripts/cbt-daily-digest.mjs'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('Wave 2 Growth Telemetry, CBT Retention Analytics, Cloud Economy/Laundry Sync & Travel Packing APIs', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;

  async function registerUser(email: string, displayName: string): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.code || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'female',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      defaultCloset: regBody.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('records first-party telemetry events, strips PII props, and reports funnel + cohorts in /api/admin/cbt-analytics', async () => {
    const alice = await registerUser('wave2-alice@example.com', 'Alice');

    // Non-admin cannot read CBT analytics
    const forbiddenRes = await fetch(`${baseUrl}/api/admin/cbt-analytics?days=30`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    assert.ok(forbiddenRes.status === 401 || forbiddenRes.status === 403);

    // Record telemetry batch including disallowed event & sensitive keys
    const telRes = await fetch(`${baseUrl}/api/telemetry/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        sessionId: 'sess-wave2-01',
        platform: 'web',
        events: [
          {
            event_name: 'onboarding_complete',
            props: { closetChoice: 'capsule', email: 'leak@example.com', photoDataUrl: 'data:...' },
          },
          { event_name: 'garment_added', props: { category: 'top' } },
          { event_name: 'wear_logged', props: { source: 'studio_quick' } },
          { event_name: 'resale_kit_exported', props: { platform: 'danggeun' } },
          { event_name: 'unknown_hack_event', props: { bad: true } },
        ],
      }),
    });
    assert.equal(telRes.status, 202);
    const telBody = (await telRes.json()) as { ok: boolean; inserted: number };
    assert.equal(telBody.ok, true);
    assert.equal(telBody.inserted, 4);

    // Verify PII stripped from stored props_json
    const storedRow = (await db
      .prepare("SELECT props_json FROM product_events WHERE user_id = ? AND event_name = 'onboarding_complete'")
      .get(alice.id)) as { props_json: string };
    assert.ok(storedRow?.props_json);
    assert.equal(storedRow.props_json.includes('leak@example.com'), false);
    assert.equal(storedRow.props_json.includes('photoDataUrl'), false);
    assert.equal(storedRow.props_json.includes('capsule'), true);

    // Fetch CBT analytics using CBT_BATCH_API_TOKEN
    const analyticsRes = await fetch(`${baseUrl}/api/admin/cbt-analytics?days=30`, {
      headers: { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` },
    });
    assert.equal(analyticsRes.status, 200);
    const report = (await analyticsRes.json()) as {
      ok: boolean;
      kpis: { totalRegisteredUsers: number; activeUsers7d: number; d7RetentionPct: number; avgWardrobeItems: number };
      funnel: Array<{ key: string; count: number; pct: number }>;
      cohorts: Array<{ cohortWeek: string; cohortSize: number }>;
      topEvents: Array<{ eventName: string; count: number }>;
    };
    assert.equal(report.ok, true);
    assert.ok(report.kpis.totalRegisteredUsers >= 1);
    assert.ok(report.kpis.activeUsers7d >= 1);
    assert.equal(report.funnel.length, 7);
    assert.ok(Array.isArray(report.cohorts));
    assert.ok(report.topEvents.some((e) => e.eventName === 'resale_kit_exported'));

    // Daily digest renders retentionSummary cleanly in HTML + text
    const digest = digestMod.renderDailyDigestEmail({
      dateKst: '2026-12-01',
      founderItems: [],
      agentAutoItems: [],
      prItems: [],
      healthStats: { crashCount24h: 0, activeTesters24h: 1, aiUsage: { totalCalls: 2, uniqueUsers: 1 } },
      retentionSummary: report,
    });
    assert.ok(digest.html.includes('CBT 활성화 · 리텐션 요약'));
    assert.ok(digest.text.includes('[CBT 활성화 · 리텐션 요약 (최근 30일)]'));
  });

  it('persists and CAS-syncs user economy state including ownedCounts and guaranteedPrisms via GET/PUT /api/user/economy', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-29T03:00:00.000Z') });
    const user = await registerUser('wave2-econ@example.com', 'EconUser');

    const initialRes = await fetch(`${baseUrl}/api/user/economy`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(initialRes.status, 200);
    const initialBody = (await initialRes.json()) as {
      state: {
        iBalance: number;
        synced: boolean;
        version: number;
        ownedCounts: Record<string, number>;
        guaranteedPrisms: { B: number; A: number; S: number };
      };
      economy: { iBalance: number; synced: boolean };
    };
    assert.equal(initialBody.state.iBalance, 0);
    assert.equal(initialBody.economy.synced, false);
    assert.equal(initialBody.state.version, 0);
    assert.deepEqual(initialBody.state.ownedCounts, {});
    assert.deepEqual(initialBody.state.guaranteedPrisms, { B: 0, A: 0, S: 0 });

    // One-time lossless seed migration on unsynced account (version 0 -> 1)
    const put1 = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        iBalance: 120,
        attendanceStreak: 99, // derived strictly from attendanceDates (2 consecutive days)
        attendanceDates: ['2026-11-28', '2026-11-29'],
        ownedBackgroundIds: ['c_atelier_plaster', 'b_seoul_cafe_terrace'],
        ownedCounts: { c_atelier_plaster: 8, b_seoul_cafe_terrace: 2 },
        guaranteedPrisms: { B: 2, A: 1, S: 1 },
        merge: false,
      }),
    });
    assert.equal(put1.status, 200);
    const seededBody = (await put1.json()) as {
      state: {
        iBalance: number;
        version: number;
        attendanceStreak: number;
        lastAttendanceDate: string | null;
        attendanceDates: string[];
      };
    };
    assert.equal(seededBody.state.iBalance, 120);
    assert.equal(seededBody.state.version, 1);
    assert.equal(seededBody.state.attendanceStreak, 2);
    assert.equal(seededBody.state.lastAttendanceDate, '2026-11-29');

    // Stale legacy merge: true request is rejected with 409 + authoritative server state (no Math.max!)
    const putStaleMerge = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        iBalance: 500,
        attendanceDates: ['2026-11-30'],
        ownedBackgroundIds: ['a_hannam_flagship'],
        merge: true,
      }),
    });
    assert.equal(putStaleMerge.status, 409);
    const staleBody = (await putStaleMerge.json()) as {
      code: string;
      state: { iBalance: number; version: number; attendanceDates: string[] };
    };
    assert.equal(staleBody.code, 'ECONOMY_STALE_VERSION');
    assert.equal(staleBody.state.iBalance, 120);
    assert.equal(staleBody.state.version, 1);
    assert.deepEqual(staleBody.state.attendanceDates, ['2026-11-28', '2026-11-29']);

    // Explicit CAS update with matching baseVersion accurately decrements balance, stacks, and prisms
    const putConsume = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        baseVersion: 1,
        iBalance: 110,
        ownedBackgroundIds: ['c_atelier_plaster', 'b_seoul_cafe_terrace', 'a_hannam_flagship'],
        ownedCounts: { c_atelier_plaster: 0, b_seoul_cafe_terrace: 3, a_hannam_flagship: 4 },
        guaranteedPrisms: { B: 1, A: 1, S: 1 },
        merge: false,
      }),
    });
    assert.equal(putConsume.status, 200);

    t.mock.timers.setTime(Date.parse('2026-12-01T00:00:00.000Z'));
    const getAfter = await fetch(`${baseUrl}/api/user/economy`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(getAfter.status, 200);
    const afterBody = (await getAfter.json()) as {
      state: {
        iBalance: number;
        version: number;
        attendanceStreak: number;
        ownedCounts: Record<string, number>;
        guaranteedPrisms: { B: number; A: number; S: number };
      };
    };
    assert.equal(afterBody.state.iBalance, 110);
    assert.equal(afterBody.state.version, 2);
    assert.equal(afterBody.state.attendanceStreak, 0);
    assert.equal(afterBody.state.ownedCounts.c_atelier_plaster, 0);
    assert.equal(afterBody.state.ownedCounts.b_seoul_cafe_terrace, 3);
    assert.deepEqual(afterBody.state.guaranteedPrisms, { B: 1, A: 1, S: 1 });

    // Unauthenticated requests are rejected with 401
    const unauthGet = await fetch(`${baseUrl}/api/user/economy`);
    assert.equal(unauthGet.status, 401);
    const unauthPut = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ iBalance: 999 }),
    });
    assert.equal(unauthPut.status, 401);

    // Synced PUT attempting to mint prisms (A: 1 -> 2, S: 1 -> 500000) is blocked with 409 ECONOMY_PRISM_INCREASE_FORBIDDEN
    const putInflatePrism = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        baseVersion: 2,
        iBalance: 110,
        ownedBackgroundIds: ['c_atelier_plaster'],
        guaranteedPrisms: { B: 1, A: 2, S: 500000 },
        merge: false,
      }),
    });
    assert.equal(putInflatePrism.status, 409);
    assert.equal(
      ((await putInflatePrism.json()) as { code: string }).code,
      'ECONOMY_PRISM_INCREASE_FORBIDDEN'
    );

    // Negative / NaN / oversized counts & invalid prism keys are safely clamped/stripped on valid non-increasing PUT
    const putClamped = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        baseVersion: 2,
        iBalance: 110,
        ownedBackgroundIds: ['c_atelier_plaster'],
        ownedCounts: {
          c_atelier_plaster: -5,
          b_seoul_cafe_terrace: 999999,
          bad_nan: 'NaN',
          constructor: 99,
          prototype: 50,
          toString: 12,
        },
        guaranteedPrisms: { B: -3, A: 1, S: 1, 'S+': 99 },
        merge: false,
      }),
    });
    assert.equal(putClamped.status, 200);
    const clampedBody = (await putClamped.json()) as {
      state: {
        version: number;
        ownedCounts: Record<string, number>;
        guaranteedPrisms: Record<string, number>;
      };
    };
    assert.equal(clampedBody.state.version, 3);
    assert.equal(clampedBody.state.ownedCounts.c_atelier_plaster, 0);
    assert.equal(clampedBody.state.ownedCounts.b_seoul_cafe_terrace, 100000);
    assert.equal(clampedBody.state.ownedCounts.bad_nan, undefined);
    assert.equal(Object.hasOwn(clampedBody.state.ownedCounts, 'constructor'), false);
    assert.equal(Object.hasOwn(clampedBody.state.ownedCounts, 'prototype'), false);
    assert.equal(Object.hasOwn(clampedBody.state.ownedCounts, 'toString'), false);
    assert.deepEqual(clampedBody.state.guaranteedPrisms, { B: 0, A: 1, S: 1 });

    // Caller with merge: false & current baseVersion omitting ownedCounts/guaranteedPrisms preserves existing DB maps
    const putLegacy = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        baseVersion: 3,
        iBalance: 105,
        ownedBackgroundIds: ['c_atelier_plaster'],
        merge: false,
      }),
    });
    assert.equal(putLegacy.status, 200);
    const legacyBody = (await putLegacy.json()) as {
      state: {
        iBalance: number;
        version: number;
        ownedCounts: Record<string, number>;
        guaranteedPrisms: { B: number; A: number; S: number };
      };
    };
    assert.equal(legacyBody.state.iBalance, 105);
    assert.equal(legacyBody.state.version, 4);
    assert.equal(legacyBody.state.ownedCounts.b_seoul_cafe_terrace, 100000);
    assert.equal(legacyBody.state.guaranteedPrisms.A, 1);
  });

  it('syncs laundry basket across members of a shared closet via GET/PUT /api/laundry-basket', async () => {
    const owner = await registerUser('wave2-laundry-owner@example.com', 'Owner');
    const partner = await registerUser('wave2-laundry-partner@example.com', 'Partner');

    // Invite partner into shared closet via /api/closets/invitations
    const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        closetKey: owner.defaultCloset,
        mode: 'invite',
        channel: 'link',
        inviteeEmail: partner.email,
        lang: 'ko',
      }),
    });
    assert.equal(invRes.status, 201);
    const invBody = (await invRes.json()) as { inviteUrl: string; invitation?: { token?: string } };
    const inviteToken =
      invBody.invitation?.token ||
      new URL(invBody.inviteUrl, baseUrl).searchParams.get('invite') ||
      invBody.inviteUrl.split('/').pop() ||
      '';
    assert.ok(inviteToken.length > 4);

    const accRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(inviteToken)}/accept`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${partner.token}` },
      }
    );
    assert.equal(accRes.status, 200);
    const accBody = (await accRes.json()) as { closet: { closetKey: string; closetType: string } };
    const sharedKey = accBody.closet.closetKey;
    assert.equal(accBody.closet.closetType, 'shared');

    // Owner puts garment 777 & 888 into shared closet laundry basket
    const putOwner = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        closet_owner: sharedKey,
        garmentIds: [777, 888],
        lastWashedByGarmentId: {},
      }),
    });
    assert.equal(putOwner.status, 200);

    // Partner sees garment 777 & 888 in shared closet laundry basket
    const getPartner = await fetch(
      `${baseUrl}/api/laundry-basket?closet=${encodeURIComponent(sharedKey)}`,
      { headers: { Authorization: `Bearer ${partner.token}` } }
    );
    assert.equal(getPartner.status, 200);
    const partnerBody = (await getPartner.json()) as {
      basket: { garmentIds: number[]; lastWashedByGarmentId: Record<string, string> };
    };
    assert.deepEqual(partnerBody.basket.garmentIds, [777, 888]);

    // Partner marks 777 washed
    const putPartner = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${partner.token}` },
      body: JSON.stringify({
        closet_owner: sharedKey,
        garmentIds: [888],
        lastWashedByGarmentId: { '777': '2026-12-01' },
      }),
    });
    assert.equal(putPartner.status, 200);

    // Owner sees updated state
    const getOwner = await fetch(
      `${baseUrl}/api/laundry-basket?closet=${encodeURIComponent(sharedKey)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    const ownerBody = (await getOwner.json()) as {
      basket: { garmentIds: number[]; lastWashedByGarmentId: Record<string, string> };
    };
    assert.deepEqual(ownerBody.basket.garmentIds, [888]);
    assert.equal(ownerBody.basket.lastWashedByGarmentId['777'], '2026-12-01');
  });

  it('creates, updates, toggles packed state, and deletes a Travel Packing List via /api/packing-lists', async () => {
    const traveler = await registerUser('wave2-travel@example.com', 'Traveler');

    // Add 2 garments to traveler closet
    for (const [name, category] of [
      ['차콜 캐시미어 니트', 'top'],
      ['네이비 울 슬랙스', 'bottom'],
    ]) {
      const gRes = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traveler.token}` },
        body: JSON.stringify({
          closet_owner: traveler.defaultCloset,
          name,
          category,
          color_name: '차콜',
          color_hex: '#333333',
          image_data: TINY_PNG_DATA_URL,
        }),
      });
      assert.equal(gRes.status, 201);
    }

    const createRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traveler.token}` },
      body: JSON.stringify({
        closet_owner: traveler.defaultCloset,
        title: '도쿄 3일 출장',
        destination: '도쿄',
        start_date: '2026-12-10',
        end_date: '2026-12-12',
        climate: 'cool',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as {
      list: { id: number; items: Array<{ name: string; packed?: boolean }> };
    };
    const created = createdBody.list;
    assert.ok(created.id > 0);
    assert.ok(Array.isArray(created.items));

    // Toggle packed item via PATCH
    const toggledItems = created.items.map((it, idx) =>
      idx === 0 ? { ...it, packed: true } : it
    );
    const updateRes = await fetch(`${baseUrl}/api/packing-lists/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traveler.token}` },
      body: JSON.stringify({ items: toggledItems }),
    });
    assert.equal(updateRes.status, 200);

    const listRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(traveler.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${traveler.token}` } }
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { lists: Array<{ id: number; destination: string }> };
    assert.ok(listBody.lists.some((l) => l.id === created.id && l.destination === '도쿄'));

    const delRes = await fetch(`${baseUrl}/api/packing-lists/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${traveler.token}` },
    });
    assert.equal(delRes.status, 200);
  });

  it('defaults packing list dates to the Seoul day in the Korean morning', async (t) => {
    const traveler = await registerUser('wave2-seoul-day@example.com', 'Traveler');
    // 22:30 UTC is 07:30 the next day in Seoul.
    const now = new Date();
    now.setUTCHours(22, 30, 0, 0);
    t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
    try {
      const res = await fetch(`${baseUrl}/api/packing-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traveler.token}` },
        body: JSON.stringify({ closet_owner: traveler.defaultCloset, destination: '부산' }),
      });
      assert.equal(res.status, 201);
      const { list } = (await res.json()) as { list: { start_date: string; end_date: string } };
      const utcDay = (offset: number) =>
        new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
      assert.equal(list.start_date, utcDay(1));
      assert.equal(list.end_date, utcDay(3));
    } finally {
      t.mock.timers.reset();
    }
  });

  it('drops unreadable garments and unused raw fields in packing list responses without modifying stored rows', async () => {
    const owner = await registerUser('wave2-pack-owner@example.com', 'PackOwner');
    const partner = await registerUser('wave2-pack-partner@example.com', 'PackPartner');
    const partnerPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWP4//9/AwgDACDrBvvdapRmAAAAAElFTkSuQmCC';

    const createPhotoGarment = async (
      token: string,
      closetOwner: string,
      name: string,
      category: string,
      imageData: string
    ) => {
      const res = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          closet_owner: closetOwner,
          name,
          category,
          color_name: '차콜',
          color_hex: '#333333',
          image_data: imageData,
        }),
      });
      assert.equal(res.status, 201);
      const body = (await res.json()) as { garment: { id: number; image_url: string } };
      return { id: Number(body.garment.id), imageUrl: String(body.garment.image_url) };
    };

    const ownGarment = await createPhotoGarment(
      owner.token,
      owner.defaultCloset,
      '내 니트',
      'top',
      TINY_PNG_DATA_URL
    );

    // 1. Own list created via POST omits items_json, closet_owner, and created_at.
    const ownCreateRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        closet_owner: owner.defaultCloset,
        title: '내 여행 짐',
        destination: '제주',
        start_date: '2026-12-10',
        end_date: '2026-12-12',
        climate: 'mild',
      }),
    });
    assert.equal(ownCreateRes.status, 201);
    const ownCreated = ((await ownCreateRes.json()) as { list: Record<string, unknown> }).list;
    assert.equal('items_json' in ownCreated, false);
    assert.equal('closet_owner' in ownCreated, false);
    assert.equal('created_at' in ownCreated, false);
    assert.equal(ownCreated.missing_item_count, 0);
    assert.ok(
      (ownCreated.items as Array<{ garment_id: number | null; image_url: string | null }>).some(
        (it) => it.garment_id === ownGarment.id && it.image_url === ownGarment.imageUrl
      )
    );

    // 2. Partner invites owner to a shared closet, adds a garment, and owner later leaves.
    const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${partner.token}` },
      body: JSON.stringify({
        closetKey: partner.defaultCloset,
        mode: 'invite',
        channel: 'link',
        inviteeEmail: owner.email,
        lang: 'ko',
      }),
    });
    assert.equal(invRes.status, 201);
    const invBody = (await invRes.json()) as { inviteUrl: string; invitation?: { token?: string } };
    const inviteToken =
      invBody.invitation?.token ||
      new URL(invBody.inviteUrl, baseUrl).searchParams.get('invite') ||
      invBody.inviteUrl.split('/').pop() ||
      '';
    const accRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(inviteToken)}/accept`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      }
    );
    assert.equal(accRes.status, 200);
    const sharedKey = ((await accRes.json()) as { closet: { closetKey: string } }).closet.closetKey;

    const partnerCoat = await createPhotoGarment(
      partner.token,
      sharedKey,
      '공유 코트',
      'outer',
      partnerPngDataUrl
    );
    assert.notEqual(partnerCoat.imageUrl, ownGarment.imageUrl);

    const sharedItemsRaw = JSON.stringify([
      {
        key: `g-${ownGarment.id}`,
        garment_id: ownGarment.id,
        name: '내 니트',
        category: 'top',
        image_url: ownGarment.imageUrl,
        checked: false,
        packed: false,
      },
      {
        key: `g-${partnerCoat.id}`,
        garment_id: partnerCoat.id,
        name: '공유 코트',
        category: 'outer',
        image_url: partnerCoat.imageUrl,
        checked: false,
        packed: false,
      },
      {
        key: 'legacy-photo',
        garment_id: null,
        name: '공유 사진 메모',
        image_url: partnerCoat.imageUrl,
        checked: false,
        packed: false,
      },
      {
        key: 'essential-pouch',
        garment_id: null,
        name: '워시 파우치',
        category: 'essential',
        image_url: null,
        checked: false,
        packed: false,
      },
    ]);
    const sharedListInsert = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(owner.defaultCloset, '공유 옷 포함 목록', '도쿄', '2026-12-15', '2026-12-17', 'cool', sharedItemsRaw);
    const sharedListId = Number(sharedListInsert.lastInsertRowid);

    // 3. Broken items_json row returns an empty list cleanly without modifying DB.
    const brokenInsert = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(owner.defaultCloset, '깨진 목록', '부산', '2026-12-18', '2026-12-19', 'mild', '{broken-json');
    const brokenListId = Number(brokenInsert.lastInsertRowid);

    // Before leaving shared closet, both garments are visible.
    const beforeLeaveRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(beforeLeaveRes.status, 200);
    const beforeLeaveLists = ((await beforeLeaveRes.json()) as { lists: Array<Record<string, unknown>> }).lists;
    const beforeShared = beforeLeaveLists.find((l) => Number(l.id) === sharedListId);
    assert.ok(beforeShared);
    assert.equal(beforeShared.missing_item_count, 0);
    assert.equal((beforeShared.items as unknown[]).length, 4);

    // Owner leaves the shared closet.
    const leaveRes = await fetch(
      `${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
        body: JSON.stringify({}),
      }
    );
    assert.equal(leaveRes.status, 200);

    const afterLeaveRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(owner.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${owner.token}` } }
    );
    assert.equal(afterLeaveRes.status, 200);
    const afterLeaveLists = ((await afterLeaveRes.json()) as { lists: Array<Record<string, unknown>> }).lists;

    const afterShared = afterLeaveLists.find((l) => Number(l.id) === sharedListId);
    assert.ok(afterShared);
    assert.equal('items_json' in afterShared, false);
    assert.equal('closet_owner' in afterShared, false);
    assert.equal('created_at' in afterShared, false);
    assert.equal(afterShared.missing_item_count, 2);
    const afterSharedItems = afterShared.items as Array<{
      key: string;
      garment_id: number | null;
      name: string;
    }>;
    assert.deepEqual(
      afterSharedItems.map((it) => it.key),
      [`g-${ownGarment.id}`, 'essential-pouch']
    );
    const serializedAfterShared = JSON.stringify(afterShared);
    assert.equal(serializedAfterShared.includes('공유 코트'), false);
    assert.equal(serializedAfterShared.includes('공유 사진 메모'), false);
    assert.equal(serializedAfterShared.includes(partnerCoat.imageUrl), false);

    const brokenList = afterLeaveLists.find((l) => Number(l.id) === brokenListId);
    assert.ok(brokenList);
    assert.equal('items_json' in brokenList, false);
    assert.equal('closet_owner' in brokenList, false);
    assert.equal('created_at' in brokenList, false);
    assert.deepEqual(brokenList.items, []);
    assert.equal(brokenList.missing_item_count, 0);

    // Stored DB rows stay untouched.
    const storedShared = (await db
      .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
      .get(sharedListId)) as { items_json: string } | undefined;
    const storedBroken = (await db
      .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
      .get(brokenListId)) as { items_json: string } | undefined;
    assert.equal(storedShared?.items_json, sharedItemsRaw);
    assert.equal(storedBroken?.items_json, '{broken-json');
  });

  it('toggleKey PATCH preserves untouched garment references across closets and filters hidden garments like GET', async () => {
    const owner = await registerUser('wave2-patch-owner@example.com', 'PatchOwner');
    const readablePartner = await registerUser('wave2-patch-read@example.com', 'PatchRead');
    const leftPartner = await registerUser('wave2-patch-left@example.com', 'PatchLeft');
    const pngB =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWP4//9/AwgDACDrBvvdapRmAAAAAElFTkSuQmCC';

    const createPhotoGarment = async (
      token: string,
      closetOwner: string,
      name: string,
      category: string,
      imageData: string
    ) => {
      const res = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          closet_owner: closetOwner,
          name,
          category,
          color_name: '차콜',
          color_hex: '#333333',
          image_data: imageData,
        }),
      });
      assert.equal(res.status, 201);
      const body = (await res.json()) as { garment: { id: number; image_url: string } };
      return { id: Number(body.garment.id), imageUrl: String(body.garment.image_url) };
    };

    const joinSharedCloset = async (hostToken: string, hostCloset: string, inviteeToken: string, inviteeEmail: string) => {
      const invRes = await fetch(`${baseUrl}/api/closets/invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hostToken}` },
        body: JSON.stringify({
          closetKey: hostCloset,
          mode: 'invite',
          channel: 'link',
          inviteeEmail,
          lang: 'ko',
        }),
      });
      assert.equal(invRes.status, 201);
      const invBody = (await invRes.json()) as { inviteUrl: string; invitation?: { token?: string } };
      const inviteToken =
        invBody.invitation?.token ||
        new URL(invBody.inviteUrl, baseUrl).searchParams.get('invite') ||
        invBody.inviteUrl.split('/').pop() ||
        '';
      const accRes = await fetch(
        `${baseUrl}/api/closets/invitations/${encodeURIComponent(inviteToken)}/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${inviteeToken}` },
        }
      );
      assert.equal(accRes.status, 200);
      return ((await accRes.json()) as { closet: { closetKey: string } }).closet.closetKey;
    };

    const ownGarment = await createPhotoGarment(owner.token, owner.defaultCloset, '내 니트', 'top', TINY_PNG_DATA_URL);
    const sharedReadableKey = await joinSharedCloset(readablePartner.token, readablePartner.defaultCloset, owner.token, owner.email);
    const movedReadable = await createPhotoGarment(readablePartner.token, sharedReadableKey, '이동한 슬랙스', 'bottom', pngB);

    const sharedLeftKey = await joinSharedCloset(leftPartner.token, leftPartner.defaultCloset, owner.token, owner.email);
    const hiddenGarment = await createPhotoGarment(leftPartner.token, sharedLeftKey, '숨겨진 코트', 'outer', pngB);

    const leaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedLeftKey)}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({}),
    });
    assert.equal(leaveRes.status, 200);

    const initialItems = [
      { key: `g-${ownGarment.id}`, garment_id: ownGarment.id, name: '내 니트', category: 'top', image_url: ownGarment.imageUrl, checked: false, packed: false },
      { key: `g-${movedReadable.id}`, garment_id: movedReadable.id, name: '이동한 슬랙스', category: 'bottom', image_url: movedReadable.imageUrl, checked: false, packed: false },
      { key: `g-${hiddenGarment.id}`, garment_id: hiddenGarment.id, name: '숨겨진 코트', category: 'outer', image_url: hiddenGarment.imageUrl, checked: false, packed: false },
    ];
    const ins = await db
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(owner.defaultCloset, '체크 테스트', '서울', '2026-12-20', '2026-12-22', 'cold', JSON.stringify(initialItems));
    const listId = Number(ins.lastInsertRowid);

    const toggleRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ toggleKey: `g-${ownGarment.id}` }),
    });
    assert.equal(toggleRes.status, 200);
    const toggleBody = (await toggleRes.json()) as {
      ok: boolean;
      items: Array<{ key: string; garment_id: number | null; image_url: string | null; checked: boolean; packed: boolean }>;
      missing_item_count: number;
    };
    assert.equal(toggleBody.ok, true);
    assert.equal(toggleBody.missing_item_count, 1);
    assert.deepEqual(toggleBody.items.map((it) => it.key), [`g-${ownGarment.id}`, `g-${movedReadable.id}`]);
    assert.equal(toggleBody.items[0].checked, true);
    assert.equal(toggleBody.items[0].packed, true);
    assert.equal(toggleBody.items[1].garment_id, movedReadable.id);
    assert.equal(toggleBody.items[1].image_url, movedReadable.imageUrl);
    assert.equal(JSON.stringify(toggleBody).includes('숨겨진 코트'), false);
    assert.equal(JSON.stringify(toggleBody).includes(hiddenGarment.imageUrl), false);

    // Stored DB row keeps untouched garment references verbatim.
    const storedAfterToggle = (await db
      .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
      .get(listId)) as { items_json: string };
    const storedParsed = JSON.parse(storedAfterToggle.items_json) as Array<{ key: string; garment_id: number | null; image_url: string | null; checked: boolean; packed: boolean }>;
    assert.deepEqual(storedParsed, [
      { ...initialItems[0], checked: true, packed: true },
      initialItems[1],
      initialItems[2],
    ]);

    // PATCH with explicit items array also filters unreadable garments from the response.
    const itemsPatchRes = await fetch(`${baseUrl}/api/packing-lists/${listId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        items: [
          { key: `g-${hiddenGarment.id}`, garment_id: hiddenGarment.id, name: '숨겨진 코트', checked: true },
          { key: `g-${ownGarment.id}`, garment_id: ownGarment.id, name: '내 니트', checked: false },
        ],
      }),
    });
    assert.equal(itemsPatchRes.status, 200);
    const itemsPatchBody = (await itemsPatchRes.json()) as {
      items: Array<{ key: string }>;
      missing_item_count: number;
    };
    assert.equal(itemsPatchBody.missing_item_count, 1);
    assert.deepEqual(itemsPatchBody.items.map((it) => it.key), [`g-${ownGarment.id}`]);
    assert.equal(JSON.stringify(itemsPatchBody).includes('숨겨진 코트'), false);
  });

  it('validates packing list dates on POST /api/packing-lists with Korean messages and error codes', async () => {
    const traveler = await registerUser('wave2-dates@example.com', 'DateTester');

    const invalidCases: Array<{ start_date: unknown; end_date: unknown }> = [
      { start_date: '2026-02-30', end_date: '2026-03-02' },
      { start_date: 'not-a-date', end_date: '2026-12-12' },
      { start_date: '', end_date: '2026-12-12' },
      { start_date: null, end_date: '2026-12-12' },
      { start_date: 20261210, end_date: 20261212 },
      { start_date: '2026-12-10T00:00:00Z', end_date: '2026-12-12' },
      { start_date: '2026-12-10', end_date: '2026-13-01' },
      { start_date: '2026-12-10', end_date: '2026-02-29' },
    ];

    for (const dates of invalidCases) {
      const res = await fetch(`${baseUrl}/api/packing-lists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traveler.token}` },
        body: JSON.stringify({
          closet_owner: traveler.defaultCloset,
          destination: '제주',
          ...dates,
        }),
      });
      assert.equal(res.status, 400);
      const body = (await res.json()) as { error?: string; code?: string };
      assert.equal(body.code, 'INVALID_DATE');
      assert.equal(body.error, '올바른 날짜를 입력해 주세요.');
    }

    const reversedRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traveler.token}` },
      body: JSON.stringify({
        closet_owner: traveler.defaultCloset,
        destination: '오사카',
        start_date: '2026-12-12',
        end_date: '2026-12-10',
      }),
    });
    assert.equal(reversedRes.status, 400);
    const reversedBody = (await reversedRes.json()) as { error?: string; code?: string };
    assert.equal(reversedBody.code, 'INVALID_DATE_RANGE');
    assert.equal(reversedBody.error, '종료일은 시작일과 같거나 그 이후여야 해요.');

    const rejectedCount = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM packing_lists WHERE closet_owner = ?')
      .get(traveler.defaultCloset)) as { cnt: number };
    assert.equal(Number(rejectedCount.cnt), 0);

    const sameDayRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traveler.token}` },
      body: JSON.stringify({
        closet_owner: traveler.defaultCloset,
        destination: '서울',
        start_date: '2026-12-10',
        end_date: '2026-12-10',
      }),
    });
    assert.equal(sameDayRes.status, 201);
    const sameDayBody = (await sameDayRes.json()) as { list: { start_date: string; end_date: string } };
    assert.equal(sameDayBody.list.start_date, '2026-12-10');
    assert.equal(sameDayBody.list.end_date, '2026-12-10');

    const leapYearRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${traveler.token}` },
      body: JSON.stringify({
        closet_owner: traveler.defaultCloset,
        destination: '파리',
        start_date: '2028-02-29',
        end_date: '2028-03-01',
      }),
    });
    assert.equal(leapYearRes.status, 201);
    const leapYearBody = (await leapYearRes.json()) as { list: { start_date: string; end_date: string } };
    assert.equal(leapYearBody.list.start_date, '2028-02-29');
    assert.equal(leapYearBody.list.end_date, '2028-03-01');
  });
});
