import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-garment-donate-api-'));
const isolatedDbPath = path.join(tmpDir, 'donate-status.db');
const isolatedOutboxDir = path.join(tmpDir, 'outbox');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

interface MemberSession {
  token: string;
  defaultCloset: string;
  userId: number;
  wishlistCloset: string;
}

describe('API: Garment donated status persistence, active closet filter & history retention', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  async function registerMember(email: string, displayName: string): Promise<MemberSession> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lang: 'ko' }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devOtpCode?: string; devPreviewCode?: string };
    const code = String(otpBody.devOtpCode || otpBody.devPreviewCode || '');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'female',
        heightCm: 166,
        weightKg: 54,
      }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; defaultCloset: string };
    };
    return {
      token: body.token,
      defaultCloset: body.user.defaultCloset,
      userId: body.user.id,
      wishlistCloset: `wishlist_u${body.user.id}`,
    };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.disable('x-powered-by');
    app.use('/api', createApiRouter({ outboxDir: isolatedOutboxDir }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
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

  it('marks garments donated via PATCH /api/garments/:id, removes them from active closet/analytics, and keeps history intact', async () => {
    const member = await registerMember('donate-member@example.com', 'DonateTester');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${member.token}`,
    };

    const createA = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        name: '베이지 울 코트',
        category: 'outer',
        subcategory: 'coat',
        color_name: '베이지',
        color_hex: '#D4C4AE',
        price: 290000,
      }),
    });
    assert.equal(createA.status, 201);
    const { garment: garmentA } = (await createA.json()) as { garment: { id: number; status: string } };
    assert.equal(garmentA.status, 'active');

    const createB = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        name: '네이비 메리노 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '네이비',
        color_hex: '#1E2C47',
        price: 120000,
      }),
    });
    assert.equal(createB.status, 201);
    const { garment: garmentB } = (await createB.json()) as { garment: { id: number; status: string } };

    const logRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        worn_date: '2026-12-01',
        item_ids: [garmentA.id],
        status: 'worn',
        note: '기부 전 마지막 착용',
      }),
    });
    assert.equal(logRes.status, 201);

    // Mark garment A as donated
    const patchRes = await fetch(`${baseUrl}/api/garments/${garmentA.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'donated' }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { garment: { id: number; status: string } };
    assert.equal(patched.garment.status, 'donated');

    // Default active closet excludes donated item
    const activeRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(activeRes.status, 200);
    const activeBody = (await activeRes.json()) as { garments: Array<{ id: number; status: string }> };
    assert.deepEqual(activeBody.garments.map((g) => g.id), [garmentB.id]);

    // Explicit status=donated & status=all queries still return donated history
    const donatedRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&status=donated`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(donatedRes.status, 200);
    const donatedBody = (await donatedRes.json()) as { garments: Array<{ id: number; status: string }> };
    assert.deepEqual(donatedBody.garments.map((g) => g.id), [garmentA.id]);

    const allRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&status=all`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(allRes.status, 200);
    const allBody = (await allRes.json()) as { garments: Array<{ id: number }> };
    assert.equal(allBody.garments.length, 2);

    // Calendar wear history and account export preserve the donated garment
    const calRes = await fetch(
      `${baseUrl}/api/calendar?closet=${encodeURIComponent(member.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(calRes.status, 200);
    const calBody = (await calRes.json()) as {
      logs: Array<{ items: Array<{ id: number; status: string }> }>;
    };
    assert.equal(calBody.logs[0]?.items[0]?.id, garmentA.id);
    assert.equal(calBody.logs[0]?.items[0]?.status, 'donated');

    const exportRes = await fetch(`${baseUrl}/api/account/export`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(exportRes.status, 200);
    const exportBody = (await exportRes.json()) as {
      backup: { garments: Array<{ id: number; status: string }> };
    };
    assert.equal(
      exportBody.backup.garments.find((g) => g.id === garmentA.id)?.status,
      'donated'
    );

    // Active analytics excludes donated garment
    const analyticsRes = await fetch(
      `${baseUrl}/api/analytics?closet=${encodeURIComponent(member.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(analyticsRes.status, 200);
    const analyticsBody = (await analyticsRes.json()) as { totalItems: number };
    assert.equal(analyticsBody.totalItems, 1);

    // Invalid status values are rejected with 400
    const badPatch = await fetch(`${baseUrl}/api/garments/${garmentB.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'not_a_real_status' }),
    });
    assert.equal(badPatch.status, 400);
    const badPatchBody = (await badPatch.json()) as { code?: string };
    assert.equal(badPatchBody.code, 'INVALID_GARMENT_STATUS');

    const badQuery = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&status=not_a_real_status`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(badQuery.status, 400);

    // Non-string status payloads are rejected with 400 on PATCH, POST, and GET
    for (const malformedStatus of [['sold'], [], 123, null]) {
      const malformedPatch = await fetch(`${baseUrl}/api/garments/${garmentB.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ status: malformedStatus }),
      });
      assert.equal(malformedPatch.status, 400);
      const malformedPatchBody = (await malformedPatch.json()) as { code?: string };
      assert.equal(malformedPatchBody.code, 'INVALID_GARMENT_STATUS');

      const malformedPost = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          closet_owner: member.defaultCloset,
          name: '잘못된 상태 테스트',
          category: 'top',
          subcategory: 'knit',
          status: malformedStatus,
        }),
      });
      assert.equal(malformedPost.status, 400);
      const malformedPostBody = (await malformedPost.json()) as { code?: string };
      assert.equal(malformedPostBody.code, 'INVALID_GARMENT_STATUS');
    }

    const multiStatusQuery = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&status=active&status=donated`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(multiStatusQuery.status, 400);
    const multiStatusQueryBody = (await multiStatusQuery.json()) as { code?: string };
    assert.equal(multiStatusQueryBody.code, 'INVALID_GARMENT_STATUS');

    // Legacy uppercase/whitespace statuses are normalized in SQL queries
    const createLegacy = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        name: '레거시 기부 자켓',
        category: 'outer',
        subcategory: 'jacket',
        color_name: '차콜',
        color_hex: '#2F3136',
        price: 180000,
      }),
    });
    assert.equal(createLegacy.status, 201);
    const { garment: legacyGarment } = (await createLegacy.json()) as {
      garment: { id: number; status: string };
    };
    await dbMod.default
      .prepare('UPDATE garments SET status = ? WHERE id = ?')
      .run('  DONATED  ', legacyGarment.id);

    const activeAfterLegacyRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(activeAfterLegacyRes.status, 200);
    const activeAfterLegacyBody = (await activeAfterLegacyRes.json()) as {
      garments: Array<{ id: number }>;
    };
    assert.deepEqual(
      activeAfterLegacyBody.garments.map((g) => g.id),
      [garmentB.id]
    );

    const donatedAfterLegacyRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&status=donated`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(donatedAfterLegacyRes.status, 200);
    const donatedAfterLegacyBody = (await donatedAfterLegacyRes.json()) as {
      garments: Array<{ id: number }>;
    };
    assert.deepEqual(
      donatedAfterLegacyBody.garments.map((g) => g.id).sort((a, b) => a - b),
      [garmentA.id, legacyGarment.id].sort((a, b) => a - b)
    );

    const ensureSeedsRes = await fetch(`${baseUrl}/api/garments/ensure-material-seeds`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ closet_owner: member.defaultCloset }),
    });
    assert.equal(ensureSeedsRes.status, 200);
    const ensureSeedsBody = (await ensureSeedsRes.json()) as { garments: Array<{ id: number }> };
    assert.deepEqual(ensureSeedsBody.garments.map((g) => g.id), [garmentB.id]);
  });

  it('validates POST status identically to PATCH (accepting sold/archived, rejecting empty/invalid) and filters inactive wishlistGarments', async () => {
    const member = await registerMember('status-create-member@example.com', 'StatusCreateTester');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${member.token}`,
    };

    const createActive = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        name: '기본 활성 셔츠',
        category: 'top',
        subcategory: 'shirt',
        price: 80000,
      }),
    });
    assert.equal(createActive.status, 201);
    const { garment: activeGarment } = (await createActive.json()) as {
      garment: { id: number; status: string };
    };
    assert.equal(activeGarment.status, 'active');

    const createSold = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        name: '판매 완료 블레이저',
        category: 'outer',
        subcategory: 'blazer',
        price: 210000,
        status: 'sold',
      }),
    });
    assert.equal(createSold.status, 201);
    const { garment: soldGarment } = (await createSold.json()) as {
      garment: { id: number; status: string };
    };
    assert.equal(soldGarment.status, 'sold');

    const createArchived = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.defaultCloset,
        name: '보관 처리 코트',
        category: 'outer',
        subcategory: 'coat',
        price: 340000,
        status: ' ARCHIVED ',
      }),
    });
    assert.equal(createArchived.status, 201);
    const { garment: archivedGarment } = (await createArchived.json()) as {
      garment: { id: number; status: string };
    };
    assert.equal(archivedGarment.status, 'archived');

    for (const invalidStatus of ['', '   ', 'not_a_real_status']) {
      const badPost = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          closet_owner: member.defaultCloset,
          name: '잘못된 상태 생성',
          category: 'top',
          subcategory: 'knit',
          status: invalidStatus,
        }),
      });
      assert.equal(badPost.status, 400);
      const badBody = (await badPost.json()) as { code?: string };
      assert.equal(badBody.code, 'INVALID_GARMENT_STATUS');
    }

    const soldRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&status=sold`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(soldRes.status, 200);
    const soldBody = (await soldRes.json()) as { garments: Array<{ id: number; status: string }> };
    assert.deepEqual(soldBody.garments.map((g) => g.id), [soldGarment.id]);

    const archivedRes = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&status=archived`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(archivedRes.status, 200);
    const archivedBody = (await archivedRes.json()) as { garments: Array<{ id: number; status: string }> };
    assert.deepEqual(archivedBody.garments.map((g) => g.id), [archivedGarment.id]);

    // Wishlist garments obey the same inactive-status rule on include_wishlist=1
    const wishActiveRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.wishlistCloset,
        name: '위시 트렌치',
        category: 'outer',
        subcategory: 'coat',
      }),
    });
    assert.equal(wishActiveRes.status, 201);
    const { garment: wishActive } = (await wishActiveRes.json()) as { garment: { id: number } };

    const wishArchivedRes = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.wishlistCloset,
        name: '보관 위시 니트',
        category: 'top',
        subcategory: 'knit',
      }),
    });
    assert.equal(wishArchivedRes.status, 201);
    const { garment: wishArchived } = (await wishArchivedRes.json()) as { garment: { id: number } };

    const patchWish = await fetch(`${baseUrl}/api/garments/${wishArchived.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'archived' }),
    });
    assert.equal(patchWish.status, 200);

    const defaultWithWishlist = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&include_wishlist=1`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(defaultWithWishlist.status, 200);
    const defaultBody = (await defaultWithWishlist.json()) as {
      garments: Array<{ id: number }>;
      wishlistGarments: Array<{ id: number }>;
    };
    assert.deepEqual(defaultBody.garments.map((g) => g.id), [activeGarment.id]);
    assert.deepEqual(defaultBody.wishlistGarments.map((g) => g.id), [wishActive.id]);

    const allWithWishlist = await fetch(
      `${baseUrl}/api/garments?closet=${encodeURIComponent(member.defaultCloset)}&include_wishlist=1&status=all`,
      { headers: { Authorization: `Bearer ${member.token}` } }
    );
    assert.equal(allWithWishlist.status, 200);
    const allBody = (await allWithWishlist.json()) as {
      garments: Array<{ id: number }>;
      wishlistGarments: Array<{ id: number }>;
    };
    assert.equal(allBody.garments.length, 3);
    assert.equal(allBody.wishlistGarments.length, 2);
  });
});
