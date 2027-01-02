// UPM-STUDIO-03 UPM-STATS-01 — API regression tests for wardrobeInsightsRoutes (H-05, M-03, M-12)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wardrobe-insights-'));
const isolatedDbPath = path.join(tmpDir, 'insights.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod, insightsMod, directorMod, userStateMod] =
  await Promise.all([
    import('express'),
    import('../../server/api.js'),
    import('../../server/db.js'),
    import('../../server/routes/wardrobeInsightsRoutes.js'),
    import('../../server/dailyOutfitDirectorService.js'),
    import('../../server/userStateService.js'),
  ]);

interface RegisteredMember {
  id: number;
  token: string;
  defaultCloset: string;
}

describe('API: Wardrobe Insights Routes (Weather H-05, RBAC M-03, Analytics Prototype Safety M-12)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';

  async function registerMember(
    email: string,
    displayName: string,
    bodySpec: { heightCm: number; weightKg: number; gender: 'male' | 'female' }
  ): Promise<RegisteredMember> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    const otpBody = (await otpRes.json()) as { devOtpCode?: string };
    const code = String(otpBody.devOtpCode || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: bodySpec.gender,
        heightCm: bodySpec.heightCm,
        weightKg: bodySpec.weightKg,
      }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; defaultCloset: string };
    };
    return {
      id: body.user.id,
      token: body.token,
      defaultCloset: body.user.defaultCloset,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use('/api', createApiRouter({ outboxDir: isolatedOutboxDir }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin' }),
    });
    assert.equal(loginRes.status, 200);
    adminToken = String(((await loginRes.json()) as { token?: string }).token || '');
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('uses requester body metrics instead of closet owner metrics on shared closet weather recommendations (H-05)', async () => {
    const owner = await registerMember('owner_h05@example.com', 'OwnerA', {
      heightCm: 191,
      weightKg: 94,
      gender: 'male',
    });
    const guestMember = await registerMember('member_h05@example.com', 'MemberB', {
      heightCm: 162,
      weightKg: 51,
      gender: 'female',
    });

    // Share owner's closet with guestMember via closet_members
    const ownerCloset = await dbMod.default
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get(owner.defaultCloset);
    assert.ok(ownerCloset?.id);
    await dbMod.default
      .prepare(
        `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'member', 'MemberB')`
      )
      .run(ownerCloset.id, guestMember.id);

    const res = await fetch(
      `${baseUrl}/api/weather/recommendations?closet=${encodeURIComponent(owner.defaultCloset)}&city=seoul&scenario=crisp_autumn`,
      { headers: { Authorization: `Bearer ${guestMember.token}` } }
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      stylingProfile?: { heightCm?: number | null; weightKg?: number | null };
    };
    assert.equal(body.stylingProfile?.heightCm, 162);
    assert.equal(body.stylingProfile?.weightKg, 51);
  });

  it('allows sample guest reads (200) while enforcing outfit:read and stats:read RBAC denies (403) (M-03)', async () => {
    // 1. Sample guest keeps 200 access
    const guestWeather = await fetch(
      `${baseUrl}/api/weather/recommendations?closet=sample&weather_only=1`,
      { headers: { 'x-demo-mode': 'sample' } }
    );
    assert.equal(guestWeather.status, 200);

    const guestAnalytics = await fetch(`${baseUrl}/api/analytics?closet=sample`, {
      headers: { 'x-demo-mode': 'sample' },
    });
    assert.equal(guestAnalytics.status, 200);

    // 2. Member with explicit deny on outfit:read and stats:read gets 403 PERMISSION_DENIED
    const member = await registerMember('rbac_m03@example.com', 'RbacDenied', {
      heightCm: 174,
      weightKg: 66,
      gender: 'male',
    });

    const overrideRes = await fetch(`${baseUrl}/api/admin/users/${member.id}/permissions`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        overrides: {
          'outfit:read': 'deny',
          'stats:read': 'deny',
        },
      }),
    });
    assert.equal(overrideRes.status, 200);

    const deniedWeather = await fetch(
      `${baseUrl}/api/weather/recommendations?closet=${encodeURIComponent(member.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(deniedWeather.status, 403);
    const wBody = (await deniedWeather.json()) as { code?: string; requiredPermission?: string };
    assert.equal(wBody.code, 'PERMISSION_DENIED');
    assert.equal(wBody.requiredPermission, 'outfit:read');

    const deniedAnalytics = await fetch(
      `${baseUrl}/api/analytics?closet=${encodeURIComponent(member.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(deniedAnalytics.status, 403);
    const aBody = (await deniedAnalytics.json()) as { code?: string; requiredPermission?: string };
    assert.equal(aBody.code, 'PERMISSION_DENIED');
    assert.equal(aBody.requiredPermission, 'stats:read');
  });

  it('safely aggregates prototype-key categories/colors and preserves full /analytics schema (M-12)', async () => {
    const member = await registerMember('proto_m12@example.com', 'ProtoTester', {
      heightCm: 175,
      weightKg: 70,
      gender: 'male',
    });

    const protoItems = [
      { name: 'Proto Top', category: '__proto__', color_name: 'constructor', color_hex: '#111111', price: 50000, wear_count: 5 },
      { name: 'ToString Pants', category: 'toString', color_name: '__proto__', color_hex: '#222222', price: 80000, wear_count: 1 },
      { name: 'Constructor Coat', category: 'constructor', color_name: 'toString', color_hex: '#333333', price: 120000, wear_count: 0 },
    ];
    for (const item of protoItems) {
      await dbMod.default
        .prepare(
          `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, price, wear_count, image_url, status)
           VALUES (?, ?, ?, 'basic', ?, ?, ?, ?, '/seed/st-01-black-oversized-bomber.webp', 'active')`
        )
        .run(
          member.defaultCloset,
          item.name,
          item.category,
          item.color_name,
          item.color_hex,
          item.price,
          item.wear_count
        );
    }

    const res = await fetch(
      `${baseUrl}/api/analytics?closet=${encodeURIComponent(member.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.totalItems, 3);
    assert.equal(body.totalValue, 250000);
    assert.equal(body.totalWears, 6);
    assert.equal(body.avgCpw, 45000);
    assert.ok(Array.isArray(body.sleepingItems));
    assert.deepEqual(body.sleepingGarments, body.sleepingItems);
    assert.ok(Array.isArray(body.categoryDistribution));
    assert.deepEqual(body.sortedCategories, body.categoryDistribution);
    assert.ok(Array.isArray(body.colorDistribution));
    assert.deepEqual(body.colorDist, body.colorDistribution);
    const catEntries = body.categoryDistribution as Array<{ category: string; count: number }>;
    assert.equal(catEntries.find((c) => c.category === 'toString')?.count, 1);
    assert.equal(catEntries.find((c) => c.category === 'constructor')?.count, 1);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  });

  it('parses exclude_ids strictly (positive safe integers, deduplicated, capped at 200)', () => {
    const parsed = insightsMod.parseExcludeIdsQuery(
      ' 3, 1, 3, -2, 0, 1.5, abc, 1e3, 99999999999999999999, 2 '
    );
    assert.deepEqual(parsed, new Set([3, 1, 2]));

    const over200 = Array.from({ length: 225 }, (_, i) => String(i + 1)).join(',');
    const capped = insightsMod.parseExcludeIdsQuery(over200);
    assert.equal(capped.size, 200);
    assert.equal(capped.has(1), true);
    assert.equal(capped.has(200), true);
    assert.equal(capped.has(201), false);
    assert.deepEqual(insightsMod.parseExcludeIdsQuery(undefined), new Set());
  });

  it('excludes DB laundry basket items unioned with exclude_ids, changes director cache key, and returns empty when all are excluded', async () => {
    const member = await registerMember('laundry_member@example.com', 'LaundryTester', {
      heightCm: 175,
      weightKg: 68,
      gender: 'male',
    });

    const insertGarment = async (name: string, category: string, subcategory: string, status = 'active') => {
      await dbMod.default
        .prepare(
          `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, min_temp, max_temp, image_url, status)
           VALUES (?, ?, ?, ?, 'Black', '#18181B', -10, 35, '/seed/st-01-black-oversized-bomber.webp', ?)`
        )
        .run(member.defaultCloset, name, category, subcategory, status);
      const row = await dbMod.default
        .prepare('SELECT id FROM garments WHERE closet_owner = ? AND name = ? ORDER BY id DESC LIMIT 1')
        .get(member.defaultCloset, name);
      assert.ok(row?.id);
      return Number(row.id);
    };

    const topA = await insertGarment('Top A', 'top', 'shirt');
    const topB = await insertGarment('Top B', 'top', 'knit');
    const bottomA = await insertGarment('Bottom A', 'bottom', 'slacks');
    const bottomB = await insertGarment('Bottom B', 'bottom', 'slacks');
    const shoesA = await insertGarment('Shoes A', 'shoes', 'loafers');
    const archivedTop = await insertGarment('Archived Top', 'top', 'shirt', 'archived');

    await userStateMod.ensureUserStateTables(dbMod.default);
    await dbMod.default
      .prepare(
        `INSERT INTO laundry_basket_items (closet_owner, garment_id, in_basket)
         VALUES (?, ?, 1), (?, ?, 0), (?, ?, 1)`
      )
      .run(member.defaultCloset, topA, member.defaultCloset, topB, member.defaultCloset, archivedTop);

    const keyBefore = directorMod.buildDailyDirectorCacheKey({
      closetOwner: member.defaultCloset,
      targetDate: '2026-03-10',
      look1Style: 'business_casual',
      look2Style: 'comfortable_casual',
      weatherCtx: { avgTemp: 14, cityKey: 'seoul', needOuter: false },
      garments: [
        { id: topA, status: 'active', wear_count: 0 },
        { id: topB, status: 'active', wear_count: 0 },
        { id: bottomA, status: 'active', wear_count: 0 },
        { id: shoesA, status: 'active', wear_count: 0 },
      ],
    });
    const keyAfter = directorMod.buildDailyDirectorCacheKey({
      closetOwner: member.defaultCloset,
      targetDate: '2026-03-10',
      look1Style: 'business_casual',
      look2Style: 'comfortable_casual',
      weatherCtx: { avgTemp: 14, cityKey: 'seoul', needOuter: false },
      garments: [
        { id: topB, status: 'active', wear_count: 0 },
        { id: bottomA, status: 'active', wear_count: 0 },
        { id: shoesA, status: 'active', wear_count: 0 },
      ],
    });
    assert.notEqual(keyBefore, keyAfter);

    const res = await fetch(
      `${baseUrl}/api/weather/recommendations?closet=${encodeURIComponent(member.defaultCloset)}&city=seoul&scenario=crisp_autumn&exclude_ids=${bottomA},bad,-1,0`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      laundryExcludedCount?: number;
      isClosetEmpty?: boolean;
      laundryBasketIds?: number[];
      recommendations?: Array<{
        items?: Array<{ id: number }>;
        variants?: Array<{ items?: Array<{ id: number }> }>;
      }>;
    };
    assert.equal(body.laundryExcludedCount, 2);
    // Only the saved basket, never the ids that the request itself asked to leave out.
    assert.deepEqual(body.laundryBasketIds, [topA, archivedTop].sort((a, b) => a - b));
    assert.ok((body.recommendations || []).length > 0);
    assert.equal(body.isClosetEmpty, false);
    for (const rec of body.recommendations || []) {
      const shown = [rec, ...(rec.variants || [])].flatMap((look) => look.items || []);
      assert.ok(shown.length > 0);
      for (const item of shown) {
        assert.notEqual(Number(item.id), topA);
        assert.notEqual(Number(item.id), bottomA);
      }
    }

    const allRes = await fetch(
      `${baseUrl}/api/weather/recommendations?closet=${encodeURIComponent(member.defaultCloset)}&city=seoul&scenario=crisp_autumn&exclude_ids=${topB},${bottomA},${bottomB},${shoesA}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(allRes.status, 200);
    const allBody = (await allRes.json()) as {
      laundryExcludedCount?: number;
      isClosetEmpty?: boolean;
      recommendations?: unknown[];
    };
    assert.deepEqual(allBody.recommendations, []);
    assert.equal(allBody.laundryExcludedCount, 5);
    assert.equal(allBody.isClosetEmpty, false);

    // Sample closet must ignore DB basket rows and honor ONLY exclude_ids.
    const sampleSeedRes = await fetch(
      `${baseUrl}/api/weather/recommendations?closet=sample&city=seoul&scenario=crisp_autumn`,
      { headers: { 'x-demo-mode': 'sample' } }
    );
    assert.equal(sampleSeedRes.status, 200);
    const sampleGarmentRow = await dbMod.default
      .prepare("SELECT id FROM garments WHERE closet_owner = 'sample' AND (status IS NULL OR status = 'active') LIMIT 1")
      .get();
    assert.ok(sampleGarmentRow?.id);
    const sampleId = Number(sampleGarmentRow.id);
    await dbMod.default
      .prepare(
        `INSERT INTO laundry_basket_items (closet_owner, garment_id, in_basket)
         VALUES ('sample', ?, 1)`
      )
      .run(sampleId);
    try {
      const sampleNoParam = await fetch(
        `${baseUrl}/api/weather/recommendations?closet=sample&city=seoul&scenario=crisp_autumn`,
        { headers: { 'x-demo-mode': 'sample' } }
      );
      assert.equal(sampleNoParam.status, 200);
      const sampleNoParamBody = (await sampleNoParam.json()) as { laundryExcludedCount?: number };
      assert.equal(sampleNoParamBody.laundryExcludedCount, 0);

      const sampleWithParam = await fetch(
        `${baseUrl}/api/weather/recommendations?closet=sample&city=seoul&scenario=crisp_autumn&exclude_ids=${sampleId}`,
        { headers: { 'x-demo-mode': 'sample' } }
      );
      assert.equal(sampleWithParam.status, 200);
      const sampleWithParamBody = (await sampleWithParam.json()) as { laundryExcludedCount?: number };
      assert.equal(sampleWithParamBody.laundryExcludedCount, 1);
    } finally {
      await dbMod.default
        .prepare("DELETE FROM laundry_basket_items WHERE closet_owner = 'sample' AND garment_id = ?")
        .run(sampleId);
    }

    // Missing laundry_basket_items table must fall back gracefully without failing the route.
    await dbMod.default.exec('ALTER TABLE laundry_basket_items RENAME TO laundry_basket_items_hidden_test');
    try {
      const missingTableRes = await fetch(
        `${baseUrl}/api/weather/recommendations?closet=${encodeURIComponent(member.defaultCloset)}&city=seoul&scenario=crisp_autumn&exclude_ids=${bottomA}`,
        { headers: { Authorization: `Bearer ${member.token}` } }
      );
      assert.equal(missingTableRes.status, 200);
      const missingTableBody = (await missingTableRes.json()) as { laundryExcludedCount?: number };
      assert.equal(missingTableBody.laundryExcludedCount, 1);
    } finally {
      await dbMod.default.exec('ALTER TABLE laundry_basket_items_hidden_test RENAME TO laundry_basket_items');
    }

    // Any other database failure must not pass as an empty basket.
    await dbMod.default.exec('ALTER TABLE laundry_basket_items RENAME COLUMN in_basket TO in_basket_hidden_test');
    try {
      const brokenRes = await fetch(
        `${baseUrl}/api/weather/recommendations?closet=${encodeURIComponent(member.defaultCloset)}&city=seoul&scenario=crisp_autumn`,
        { headers: { Authorization: `Bearer ${member.token}` } }
      );
      assert.equal(brokenRes.status, 200);
      const brokenBody = (await brokenRes.json()) as {
        weather?: unknown;
        laundryBasketUnavailable?: boolean;
        recommendations?: unknown[];
      };
      assert.ok(brokenBody.weather);
      assert.equal(brokenBody.laundryBasketUnavailable, true);
      assert.deepEqual(brokenBody.recommendations, []);
    } finally {
      await dbMod.default.exec('ALTER TABLE laundry_basket_items RENAME COLUMN in_basket_hidden_test TO in_basket');
    }
  });
});
