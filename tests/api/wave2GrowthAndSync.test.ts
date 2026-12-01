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

  it('persists and safely merge-syncs user economy state across devices via GET/PUT /api/user/economy', async () => {
    const user = await registerUser('wave2-econ@example.com', 'EconUser');

    const initialRes = await fetch(`${baseUrl}/api/user/economy`, {
      headers: { Authorization: `Bearer ${user.token}` },
    });
    assert.equal(initialRes.status, 200);
    const initialBody = (await initialRes.json()) as {
      state: { iBalance: number; synced: boolean };
      economy: { iBalance: number; synced: boolean };
    };
    assert.equal(initialBody.state.iBalance, 0);
    assert.equal(initialBody.economy.synced, false);

    // Save initial balance & attendance dates
    const put1 = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        iBalance: 120,
        attendanceStreak: 4,
        attendanceDates: ['2026-11-28', '2026-11-29'],
        ownedBackgroundIds: ['atelier-white', 'seoul-concrete'],
        merge: true,
      }),
    });
    assert.equal(put1.status, 200);

    // Second device sends older balance (50) + newer date ('2026-11-30') with merge: true
    const put2 = await fetch(`${baseUrl}/api/user/economy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        iBalance: 50,
        attendanceStreak: 2,
        attendanceDates: ['2026-11-30'],
        ownedBackgroundIds: ['tokyo-studio'],
        merge: true,
      }),
    });
    assert.equal(put2.status, 200);
    const mergedBody = (await put2.json()) as {
      state: {
        iBalance: number;
        attendanceStreak: number;
        attendanceDates: string[];
        ownedBackgroundIds: string[];
      };
    };
    assert.equal(mergedBody.state.iBalance, 120);
    assert.equal(mergedBody.state.attendanceStreak, 4);
    assert.deepEqual(mergedBody.state.attendanceDates, ['2026-11-28', '2026-11-29', '2026-11-30']);
    assert.ok(mergedBody.state.ownedBackgroundIds.includes('tokyo-studio'));
    assert.ok(mergedBody.state.ownedBackgroundIds.includes('seoul-concrete'));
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
});
