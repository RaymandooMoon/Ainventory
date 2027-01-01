import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave6-api-test-'));
const isolatedDbPath = path.join(tmpDir, 'wave6.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);
const { buildWishlistClosetKey } = await import('../../server/closetService.js');

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('Wave 6 API: GET /api/account/export & Wave 6 Telemetry Events', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let member: TestUser | null = null;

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
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    member = await registerUser('wave6.member@example.com', 'Wave6 Tester');
  });

  after(async () => {
    await new Promise<void>((resolve) => {
      if (!server) return resolve();
      server.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects unauthenticated requests to GET /api/account/export with 401', async () => {
    const res = await fetch(`${baseUrl}/api/account/export`);
    assert.equal(res.status, 401);
  });

  it('exports privacy-safe portable JSON backup with garments, outfits, wearLogs, packingLists & prefs', async () => {
    assert.ok(member);
    const headers = {
      Authorization: `Bearer ${member.token}`,
      'Content-Type': 'application/json',
    };

    // Seed 1 garment, 1 packing list, and notification preference
    const gRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        name: '캐시미어 크루넥 니트',
        category: 'top',
        subcategory: '니트',
        color_name: '오트밀',
        color_hex: '#D8CFC4',
        fabric: '캐시미어 100%',
        price: 240000,
        seasons: ['가을', '겨울'],
      }),
    });
    assert.equal(gRes.status, 201);

    const pRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        title: '서울 주말 2박',
        destination: '서울',
        start_date: '2026-12-05',
        end_date: '2026-12-07',
        climate: 'cold',
        items: [{ name: '캐시미어 크루넥 니트', checked: true }],
      }),
    });
    assert.equal(pRes.status, 201);

    const prefRes = await fetch(`${baseUrl}/api/notifications/prefs`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ dailyWeatherEnabled: true, sleeperWeeklyEnabled: false }),
    });
    assert.equal(prefRes.status, 200);

    // Fetch portable JSON backup
    const exportRes = await fetch(`${baseUrl}/api/account/export`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get('cache-control') || '', /no-store/i);

    const body = (await exportRes.json()) as {
      ok: boolean;
      backup: {
        schema: string;
        exportedAt: string;
        user: Record<string, unknown>;
        summary: {
          garmentCount: number;
          outfitCount: number;
          wearLogCount: number;
          packingListCount: number;
        };
        garments: Array<{ name: string; seasons: string[] }>;
        outfits: unknown[];
        wearLogs: unknown[];
        packingLists: Array<{ title: string; items: unknown[] }>;
        notificationPrefs: { dailyWeatherEnabled: boolean };
      };
    };

    assert.equal(body.ok, true);
    assert.equal(body.backup.schema, 'invtry.wardrobe.backup.v1');
    assert.equal(body.backup.user.email, 'wave6.member@example.com');
    assert.equal('password_hash' in body.backup.user, false, 'must never expose password_hash');
    assert.equal('salt' in body.backup.user, false, 'must never expose salt');
    assert.ok(body.backup.summary.garmentCount >= 1);
    assert.ok(body.backup.summary.packingListCount >= 1);
    assert.deepEqual((body.backup as any).returnedWeeks, []);
    assert.equal(body.backup.garments[0]?.name, '캐시미어 크루넥 니트');
    assert.ok(Array.isArray(body.backup.garments[0]?.seasons));
    assert.equal(body.backup.packingLists[0]?.title, '서울 주말 2박');
    assert.equal(body.backup.notificationPrefs.dailyWeatherEnabled, true);
  });

  it('accepts Wave 6 telemetry events (affiliate_gap_clicked, care_pickup_clicked, wardrobe_data_exported)', async () => {
    assert.ok(member);
    const res = await fetch(`${baseUrl}/api/telemetry/events`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${member.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        session_id: 'wave6-test-session',
        platform: 'web',
        events: [
          { event_name: 'affiliate_gap_clicked', props: { mall: 'musinsa', gapKey: 'navy_blazer' } },
          { event_name: 'care_pickup_clicked', props: { partner: 'laundrygo' } },
          { event_name: 'wardrobe_data_exported', props: { format: 'json' } },
        ],
      }),
    });
    assert.equal(res.status, 202);
    const data = (await res.json()) as { ok: boolean; inserted?: number; accepted?: number };
    assert.equal(data.ok, true);
    assert.equal(data.inserted ?? data.accepted, 3);
  });

  it('leaves packing rows the member cannot open out of the export like GET /packing-lists, without altering stored rows', async () => {
    const exporter = await registerUser('wave6.packing.export@example.com', 'Export Owner');
    const other = await registerUser('wave6.packing.other@example.com', 'Other Member');
    const ownedPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const otherPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVQImWP4//9/AwgDACDrBvvdapRmAAAAAElFTkSuQmCC';

    const createPhotoGarment = async (
      token: string,
      closetOwner: string,
      name: string,
      imageData: string
    ) => {
      const res = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          closet_owner: closetOwner,
          name,
          category: 'outer',
          subcategory: 'coat',
          color_name: '차콜',
          color_hex: '#2F3136',
          image_data: imageData,
        }),
      });
      assert.equal(res.status, 201);
      const body = (await res.json()) as { garment: { image_url: string } };
      assert.match(body.garment.image_url, /^\/uploads\//);
      return body.garment.image_url;
    };

    const ownedImageUrl = await createPhotoGarment(
      exporter.token,
      exporter.defaultCloset,
      '내 코트',
      ownedPngDataUrl
    );
    const otherImageUrl = await createPhotoGarment(
      other.token,
      other.defaultCloset,
      '떠난 코트',
      otherPngDataUrl
    );
    assert.notEqual(otherImageUrl, ownedImageUrl);
    const deletedImageUrl = '/uploads/deleted-garment-photo.png';
    const queryImageUrl = `${otherImageUrl}?v=1`;
    const seedImageUrl = '/seed/sample-coat.webp';

    // An unreleased shopping check must not reopen an upload used by a garment in another closet.
    await dbMod.default
      .prepare(
        `INSERT INTO shopping_checks (
          closet_owner, image_url, candidate_name, category, subcategory,
          color_name, color_hex, price, verdict, picture_released
        ) VALUES (?, ?, ?, 'outer', 'coat', '차콜', '#2F3136', 0, 'ok', 0)`
      )
      .run(exporter.defaultCloset, otherImageUrl, '떠난 코트');

    const wishRes = await dbMod.default
      .prepare(
        `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, status)
         VALUES (?, '내 위시 셔츠', 'top', 'shirt', '화이트', '#FFFFFF', '/seed/wish.webp', 'active')`
      )
      .run(buildWishlistClosetKey(exporter.id));
    const ownWishId = Number(wishRes.lastInsertRowid);

    const foreignRow = (await dbMod.default
      .prepare('SELECT id FROM garments WHERE image_url = ?')
      .get(otherImageUrl)) as { id: number };
    const foreignId = Number(foreignRow.id);

    const rawItems = [
      { key: 'owned', name: '내 코트', image_url: ownedImageUrl, checked: false },
      { key: 'other', name: '떠난 코트', image_url: otherImageUrl, checked: false },
      { key: 'deleted', name: '삭제된 니트', image_url: deletedImageUrl, checked: true },
      { key: 'query', name: '쿼리 사진 코트', image_url: queryImageUrl, checked: false },
      { key: 'seed', name: '샘플 아우터', image_url: seedImageUrl, checked: false },
      {
        key: `g-${ownWishId}`,
        garment_id: ownWishId,
        name: '내 위시 셔츠',
        image_url: '/seed/wish.webp',
        checked: false,
      },
      { key: `g-${foreignId}`, garment_id: null, name: '돌려받은 코트', image_url: null, checked: false },
      {
        key: 'old-picture',
        garment_id: ownWishId,
        name: '옛 사진 셔츠',
        image_url: otherImageUrl,
        checked: false,
      },
    ];
    const rawItemsJson = JSON.stringify(rawItems);
    const insertRes = await dbMod.default
      .prepare(
        `INSERT INTO packing_lists (closet_owner, title, destination, start_date, end_date, climate, items_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        exporter.defaultCloset,
        '내보내기 권한 확인',
        '부산',
        '2026-12-10',
        '2026-12-12',
        'mild',
        rawItemsJson
      );
    const packingListId = Number(insertRes.lastInsertRowid);

    const exportRes = await fetch(`${baseUrl}/api/account/export`, {
      headers: { Authorization: `Bearer ${exporter.token}` },
    });
    assert.equal(exportRes.status, 200);
    const exportBody = (await exportRes.json()) as {
      backup: {
        packingLists: Array<{
          id: number;
          items_json: string;
          items: Array<{ key: string; name: string; image_url: string | null }>;
          missing_item_count?: number;
        }>;
      };
    };
    const exported = exportBody.backup.packingLists.find((p) => Number(p.id) === packingListId);
    assert.ok(exported, 'expected seeded packing list in export');

    const expected = [
      { key: 'owned', name: '내 코트', image_url: ownedImageUrl },
      { key: 'seed', name: '샘플 아우터', image_url: seedImageUrl },
      { key: `g-${ownWishId}`, name: '내 위시 셔츠', image_url: '/seed/wish.webp' },
      { key: 'old-picture', name: '옛 사진 셔츠', image_url: null },
    ];
    assert.equal(exported.missing_item_count, 4);
    assert.equal(exported.items_json.includes('돌려받은 코트'), false);
    assert.equal(exported.items_json.includes(`g-${foreignId}`), false);
    assert.equal(exported.items_json.includes('떠난 코트'), false);
    assert.equal(exported.items_json.includes(otherImageUrl), false);

    const parsedItemsJson = JSON.parse(exported.items_json) as Array<{
      key: string;
      name: string;
      image_url: string | null;
    }>;
    for (const list of [exported.items, parsedItemsJson]) {
      assert.deepEqual(
        list.map((it) => ({ key: it.key, name: it.name, image_url: it.image_url })),
        expected
      );
    }

    const storedRow = (await dbMod.default
      .prepare('SELECT items_json FROM packing_lists WHERE id = ?')
      .get(packingListId)) as { items_json: string } | undefined;
    assert.equal(storedRow?.items_json, rawItemsJson);
  });
});
