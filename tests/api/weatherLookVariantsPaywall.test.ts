// UPM-STUDIO-03 — API integration tests for Look 1/2 3-variant Free vs Premium Paywall & D-1 Non-Consecutive Wear Log Rotation
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-look-variants-api-'));
const isolatedDbPath = path.join(tmpDir, 'variants.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('API: GET /api/weather/recommendations — Look 1/2 × 3 Variants Paywall & D-1 Non-Consecutive Gate', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let freeMember: TestUser | null = null;

  async function registerFreeUser(email: string, displayName: string): Promise<TestUser> {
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
        gender: 'male',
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

  async function seedRichWardrobe(closetOwner: string) {
    const db = dbMod.default;
    const garments = [
      // 3 outers
      { name: '블랙 나일론 MA-1 보머 자켓', category: 'outer', subcategory: 'jacket', slot_key: 'outer', fabric: 'nylon', color_name: '블랙', color_hex: '#16171A', min_temp: -5, max_temp: 18, formality: 'casual' },
      { name: '버건디 울 바시티 테디 자켓', category: 'outer', subcategory: 'jacket', slot_key: 'outer', fabric: 'wool', color_name: '버건디', color_hex: '#591D26', min_temp: -5, max_temp: 18, formality: 'casual' },
      { name: '차콜 피쉬테일 파카 코트', category: 'outer', subcategory: 'coat', slot_key: 'outer', fabric: 'nylon', color_name: '차콜', color_hex: '#2B2D30', min_temp: -8, max_temp: 16, formality: 'casual' },
      // 4 tops
      { name: '아이보리 헤비웨이트 후드티', category: 'top', subcategory: 'hoodie', slot_key: 'top', fabric: 'cotton', color_name: '아이보리', color_hex: '#F3EEE5', min_temp: -10, max_temp: 22, formality: 'casual' },
      { name: '차콜 박시 스웨트셔츠 맨투맨', category: 'top', subcategory: 'sweatshirt', slot_key: 'top', fabric: 'cotton', color_name: '차콜', color_hex: '#36393F', min_temp: -10, max_temp: 22, formality: 'casual' },
      { name: '네이비 모헤어 스트라이프 니트', category: 'top', subcategory: 'sweater', slot_key: 'top', fabric: 'wool', color_name: '네이비', color_hex: '#1E2D45', min_temp: -10, max_temp: 20, formality: 'casual' },
      { name: '화이트 드롭숄더 오버사이즈 티셔츠', category: 'top', subcategory: 'tshirt', slot_key: 'top', fabric: 'cotton', color_name: '화이트', color_hex: '#F7F7F7', min_temp: -5, max_temp: 28, formality: 'casual' },
      // 4 bottoms
      { name: '올리브 파라슈트 카고 팬츠', category: 'bottom', subcategory: 'cargo', slot_key: 'bottom', fabric: 'nylon', color_name: '올리브', color_hex: '#505844', min_temp: -10, max_temp: 24, formality: 'casual' },
      { name: '워시드 인디고 루즈핏 배기 데님', category: 'bottom', subcategory: 'jeans', slot_key: 'bottom', fabric: 'denim', color_name: '인디고', color_hex: '#2C3F5E', min_temp: -10, max_temp: 24, formality: 'casual' },
      { name: '헤더 그레이 헤비 코튼 조거 팬츠', category: 'bottom', subcategory: 'jogger', slot_key: 'bottom', fabric: 'cotton', color_name: '그레이', color_hex: '#8C9096', min_temp: -10, max_temp: 22, formality: 'casual' },
      { name: '블랙 바우하우스 카고 팬츠', category: 'bottom', subcategory: 'cargo', slot_key: 'bottom', fabric: 'cotton', color_name: '블랙', color_hex: '#18191D', min_temp: -10, max_temp: 24, formality: 'casual' },
      // 3 shoes
      { name: '그레이 메쉬 러너 스니커즈', category: 'shoes', subcategory: 'sneakers', slot_key: 'shoes', fabric: 'mesh', color_name: '그레이', color_hex: '#848890', min_temp: -15, max_temp: 30, formality: 'casual' },
      { name: '블랙 하이탑 지오바스켓 스니커즈', category: 'shoes', subcategory: 'sneakers', slot_key: 'shoes', fabric: 'leather', color_name: '블랙', color_hex: '#1A1B1E', min_temp: -15, max_temp: 30, formality: 'casual' },
      { name: '탄 누벅 워크 부츠', category: 'shoes', subcategory: 'combat_boots', slot_key: 'shoes', fabric: 'leather', color_name: '브라운', color_hex: '#8C6239', min_temp: -15, max_temp: 24, formality: 'casual' },
    ];

    for (const g of garments) {
      await db
        .prepare(
          `INSERT INTO garments (closet_owner, name, category, subcategory, slot_key, fabric, color_name, color_hex, min_temp, max_temp, formality, image_url, status, wear_count)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0)`
        )
        .run(
          closetOwner,
          g.name,
          g.category,
          g.subcategory,
          g.slot_key,
          g.fabric,
          g.color_name,
          g.color_hex,
          g.min_temp,
          g.max_temp,
          g.formality,
          '/seed/st-01-black-oversized-bomber.webp'
        );
    }
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    freeMember = await registerFreeUser('variants.free@example.com', 'Variants Tester');
    await seedRichWardrobe(freeMember.defaultCloset);
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      if (!server) return resolve();
      server.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('masks variants 2 and 3 on the server for Free accounts, then unlocks all 3 distinct variants immediately after CBT Premium upgrade', async () => {
    assert.ok(freeMember);
    const authHeaders = {
      Authorization: `Bearer ${freeMember.token}`,
      'Content-Type': 'application/json',
    };

    const query = `closet=${encodeURIComponent(freeMember.defaultCloset)}&city=seoul&scenario=crisp_autumn&look1_style=street&look2_style=hiphop&tpo_category=cafe_casual`;

    // 1. Free member -> Option 1 unlocked, Options 2 & 3 server-masked (no items/loadoutBySlot leaked)
    const freeRes = await fetch(`${baseUrl}/api/weather/recommendations?${query}`, {
      headers: authHeaders,
    });
    assert.equal(freeRes.status, 200);
    const freeBody = (await freeRes.json()) as any;
    assert.equal(freeBody.weather?.scenarioKey, 'crisp_autumn', 'Test must use the simulated crisp_autumn scenario');
    assert.equal(freeBody.weather?.isSimulated, true, 'Test must not fall through to live weather');
    assert.equal(freeBody.isPremiumAccess, false, 'Free member must receive isPremiumAccess === false');
    assert.equal(freeBody.recommendations.length, 2);

    const ALLOWED_LOCKED_KEYS = ['available', 'id', 'locked', 'slotNumber', 'tagEn', 'tagKo', 'variantIndex'];
    for (const rec of freeBody.recommendations) {
      assert.equal(rec.variants.length, 3);
      assert.equal(rec.variants[0].locked, false);
      assert.ok(Array.isArray(rec.variants[0].items) && rec.variants[0].items.length > 0);
      for (const vIdx of [1, 2]) {
        const masked = rec.variants[vIdx];
        assert.equal(masked.locked, true, `Variant ${vIdx + 1} must be locked for Free members`);
        assert.deepEqual(
          Object.keys(masked).sort(),
          ALLOWED_LOCKED_KEYS,
          `Masked variant ${vIdx + 1} must expose ONLY metadata keys (no items/itemIds/loadoutBySlot/title/rationale/candidateId)`
        );
      }
    }

    // Free member viewing the `sample` demo closet must STILL stay Free-masked (no accidental bypass)
    const freeSampleRes = await fetch(
      `${baseUrl}/api/weather/recommendations?closet=sample&city=seoul&scenario=crisp_autumn`,
      { headers: authHeaders }
    );
    assert.equal(freeSampleRes.status, 200);
    const freeSampleBody = (await freeSampleRes.json()) as any;
    assert.equal(freeSampleBody.weather?.scenarioKey, 'crisp_autumn', 'Test must use the simulated crisp_autumn scenario');
    assert.equal(freeSampleBody.weather?.isSimulated, true, 'Test must not fall through to live weather');
    assert.equal(
      freeSampleBody.isPremiumAccess,
      false,
      'Authenticated Free member viewing sample closet must still receive isPremiumAccess === false'
    );

    // 2. Upgrade Free member via existing CBT free upgrade endpoint
    const upgradeRes = await fetch(`${baseUrl}/api/auth/cbt-upgrade-premium`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ featureKey: 'ai_look_variants' }),
    });
    assert.equal(upgradeRes.status, 200);

    // 3. Re-fetch -> isPremiumAccess === true & all 3 variants unlocked with distinct combinations
    const premiumRes = await fetch(`${baseUrl}/api/weather/recommendations?${query}`, {
      headers: authHeaders,
    });
    assert.equal(premiumRes.status, 200);
    const premiumBody = (await premiumRes.json()) as any;
    assert.equal(premiumBody.isPremiumAccess, true, 'Upgraded member must receive isPremiumAccess === true');
    assert.equal(premiumBody.recommendations.length, 2);

    for (const rec of premiumBody.recommendations) {
      assert.equal(rec.variants.length, 3);
      const signatures = new Set<string>();
      for (const v of rec.variants) {
        assert.equal(v.locked, false);
        assert.equal(v.available, true);
        assert.ok(Array.isArray(v.items) && v.items.length >= 3);
        assert.ok(v.loadoutBySlot && typeof v.loadoutBySlot === 'object');
        signatures.add((v.itemIds || []).slice().sort((a: number, b: number) => a - b).join('-'));
      }
      assert.equal(signatures.size, 3, `All 3 variants for ${rec.id} must be distinct`);
    }
  });

  it('excludes yesterday worn outfit items across all multi-option slots via POST /api/calendar', async () => {
    assert.ok(freeMember);
    const authHeaders = {
      Authorization: `Bearer ${freeMember.token}`,
      'Content-Type': 'application/json',
    };

    const query = `closet=${encodeURIComponent(freeMember.defaultCloset)}&city=seoul&scenario=crisp_autumn&look1_style=street&look2_style=hiphop`;
    const beforeRes = await fetch(`${baseUrl}/api/weather/recommendations?${query}`, {
      headers: authHeaders,
    });
    assert.equal(beforeRes.status, 200);
    const beforeBody = (await beforeRes.json()) as any;
    assert.equal(beforeBody.weather?.scenarioKey, 'crisp_autumn', 'Test must use the simulated crisp_autumn scenario');
    assert.equal(beforeBody.weather?.isSimulated, true, 'Test must not fall through to live weather');
    const targetDate = String(beforeBody.weather?.date || new Date().toISOString().slice(0, 10));
    const yesterday = new Date(`${targetDate}T12:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const yesterdayIso = yesterday.toISOString().slice(0, 10);

    const prevPrimary = beforeBody.recommendations[0];
    const prevIds: number[] = prevPrimary.itemIds || prevPrimary.items.map((i: any) => Number(i.id));
    assert.ok(prevIds.length >= 4);

    // Log those exact items as worn yesterday via POST /api/calendar
    const calRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: freeMember.defaultCloset,
        worn_date: yesterdayIso,
        outfit_title: 'Yesterday Street Fit',
        item_ids: prevIds,
        status: 'worn',
      }),
    });
    assert.ok(calRes.status === 200 || calRes.status === 201, `Calendar log failed with HTTP ${calRes.status}`);

    // Re-query today's recommendations -> none of yesterday's multi-option items should repeat in Look 1
    const afterRes = await fetch(`${baseUrl}/api/weather/recommendations?${query}`, {
      headers: authHeaders,
    });
    assert.equal(afterRes.status, 200);
    const afterBody = (await afterRes.json()) as any;
    assert.equal(afterBody.weather?.scenarioKey, 'crisp_autumn', 'Test must use the simulated crisp_autumn scenario');
    assert.equal(afterBody.weather?.isSimulated, true, 'Test must not fall through to live weather');
    const nextPrimary = afterBody.recommendations[0];
    const prevSet = new Set(prevIds);
    for (const slot of ['outer', 'top', 'bottom', 'shoes']) {
      const nextId = nextPrimary.loadoutBySlot?.[slot]?.id;
      assert.ok(nextId, `Slot "${slot}" must be populated after D-1 exclusion`);
      assert.equal(
        prevSet.has(Number(nextId)),
        false,
        `Slot "${slot}" (#${nextId}) must not repeat yesterday's worn garment`
      );
    }
  });
});
