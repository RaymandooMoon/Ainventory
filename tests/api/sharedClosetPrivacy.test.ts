import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-shared-closet-privacy-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'shared-closet-privacy.db');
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

interface TestUser {
  id: number;
  token: string;
  email: string;
  displayName: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

interface GarmentSeed {
  id: number;
  name: string;
  category: string;
  subcategory: string;
  color_name: string;
  color_hex: string;
  price: number;
}

interface MemberFixture {
  user: TestUser;
  privateGarment: GarmentSeed;
  wishlistGarment: GarmentSeed;
  sharedGarment: GarmentSeed;
}

function assertNoForbidden(label: string, rawBody: string, forbiddenTokens: string[]) {
  for (const token of forbiddenTokens) {
    assert.equal(
      rawBody.includes(token),
      false,
      `${label} must not expose "${token}"`
    );
  }
}

describe('Shared Closet Privacy Isolation (A <-> B & demo partner guard)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;
  let sharedKey = '';
  let fixtureA: MemberFixture;
  let fixtureB: MemberFixture;

  async function registerEmailUser(
    email: string,
    displayName: string,
    password = 'Password123!'
  ): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as {
      devPreviewCode?: string;
      devCode?: string;
      code?: string;
    };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');
    assert.ok(code.length >= 4, 'Expected dev OTP code in test environment');

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password,
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: {
        id: number;
        email: string;
        displayName: string;
        defaultCloset: string;
        wishlistClosetKey: string;
      };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      displayName: regBody.user.displayName,
      defaultCloset: regBody.user.defaultCloset,
      wishlistClosetKey: regBody.user.wishlistClosetKey,
    };
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    spec: Omit<GarmentSeed, 'id'>,
    extra: Record<string, unknown> = {}
  ): Promise<GarmentSeed> {
    const res = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        closet_owner: closetOwner,
        name: spec.name,
        category: spec.category,
        subcategory: spec.subcategory,
        color_name: spec.color_name,
        color_hex: spec.color_hex,
        brand: 'TEST_LABEL',
        price: spec.price,
        ...extra,
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { garment: { id: number } };
    return { id: Number(body.garment.id), ...spec };
  }

  async function createSharedClosetAndInvite(inviter: TestUser, invitee: TestUser): Promise<string> {
    const createRes = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${inviter.token}`,
      },
      body: JSON.stringify({ name: 'Shared Test Closet' }),
    });
    assert.equal(createRes.status, 201);
    const createBody = (await createRes.json()) as { closet: { closetKey: string } };
    const closetKey = String(createBody.closet.closetKey);

    const inviteRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${inviter.token}`,
      },
      body: JSON.stringify({
        closetKey,
        mode: 'invite',
        channel: 'link',
      }),
    });
    assert.equal(inviteRes.status, 201);
    const inviteBody = (await inviteRes.json()) as { inviteUrl: string };
    const token = inviteBody.inviteUrl.split('/invite/')[1] || '';
    assert.ok(token.length > 10);

    const acceptRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(token)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${invitee.token}`,
        },
      }
    );
    assert.equal(acceptRes.status, 200);
    const acceptBody = (await acceptRes.json()) as {
      closet: { closetKey: string; closetType: string };
    };
    assert.equal(acceptBody.closet.closetKey, closetKey);
    assert.equal(acceptBody.closet.closetType, 'shared');
    return closetKey;
  }

  async function seedPrivateActivity(fixture: MemberFixture, wornDate: string) {
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${fixture.user.token}`,
    };

    const shopRes = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: fixture.user.defaultCloset,
        candidate_name: `${fixture.privateGarment.name} 후보`,
        category: fixture.privateGarment.category,
        subcategory: fixture.privateGarment.subcategory,
        color_name: fixture.privateGarment.color_name,
        color_hex: fixture.privateGarment.color_hex,
        price: fixture.privateGarment.price,
        save_history: true,
      }),
    });
    assert.equal(shopRes.status, 200);

    const privOutfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: fixture.user.defaultCloset,
        title: `${fixture.privateGarment.name} 코디`,
        item_ids: [fixture.privateGarment.id],
      }),
    });
    assert.equal(privOutfitRes.status, 201);

    // Mixed outfit with a wishlist item must stay isolated to the author's private wishlist.
    const wishOutfitRes = await fetch(`${baseUrl}/api/outfits`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: sharedKey,
        title: `${fixture.wishlistGarment.name} 코디`,
        item_ids: [fixture.sharedGarment.id, fixture.wishlistGarment.id],
      }),
    });
    assert.equal(wishOutfitRes.status, 201);
    const wishOutfitBody = (await wishOutfitRes.json()) as { closet_owner: string };
    assert.equal(wishOutfitBody.closet_owner, fixture.user.wishlistClosetKey);

    const calRes = await fetch(`${baseUrl}/api/calendar`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: fixture.user.defaultCloset,
        worn_date: wornDate,
        item_ids: [fixture.privateGarment.id],
        status: 'worn',
        note: `${fixture.privateGarment.name} 기록`,
      }),
    });
    assert.equal(calRes.status, 201);
  }

  async function verifyDirection(directionLabel: string, viewer: MemberFixture, other: MemberFixture) {
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${viewer.user.token}`,
    };
    const forbiddenNames = [other.privateGarment.name, other.wishlistGarment.name];
    const forbiddenWithColors = [
      ...forbiddenNames,
      other.privateGarment.color_hex,
      other.wishlistGarment.color_hex,
    ];

    // 1. Shopping analyze from private closet (should see hint for partner's shared item only)
    const analyzePrivateRes = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: viewer.user.defaultCloset,
        candidate_name: '공유 컬러 비교 후보',
        category: other.sharedGarment.category,
        subcategory: other.sharedGarment.subcategory,
        color_name: other.sharedGarment.color_name,
        color_hex: other.sharedGarment.color_hex,
        price: 110000,
        save_history: false,
      }),
    });
    assert.equal(analyzePrivateRes.status, 200);
    const analyzePrivateRaw = await analyzePrivateRes.text();
    assertNoForbidden(`${directionLabel} shopping/analyze (private)`, analyzePrivateRaw, forbiddenWithColors);
    const analyzePrivateBody = JSON.parse(analyzePrivateRaw) as {
      analysis?: { partnerInsight?: string | null };
    };
    assert.ok(
      analyzePrivateBody.analysis?.partnerInsight?.includes(other.sharedGarment.name),
      `${directionLabel} private shopping/analyze should hint shared item "${other.sharedGarment.name}", got: ${analyzePrivateBody.analysis?.partnerInsight}`
    );

    // 2. Shopping analyze from shared closet (should see hint for partner's shared item only)
    const analyzeSharedRes = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: sharedKey,
        candidate_name: '공유 옷장 컬러 비교 후보',
        category: other.sharedGarment.category,
        subcategory: other.sharedGarment.subcategory,
        color_name: other.sharedGarment.color_name,
        color_hex: other.sharedGarment.color_hex,
        price: 110000,
        save_history: false,
      }),
    });
    assert.equal(analyzeSharedRes.status, 200);
    const analyzeSharedRaw = await analyzeSharedRes.text();
    assertNoForbidden(`${directionLabel} shopping/analyze (shared)`, analyzeSharedRaw, forbiddenWithColors);
    const analyzeSharedBody = JSON.parse(analyzeSharedRaw) as {
      analysis?: { partnerInsight?: string | null };
    };
    assert.ok(
      analyzeSharedBody.analysis?.partnerInsight?.includes(other.sharedGarment.name),
      `${directionLabel} shared shopping/analyze should hint shared item "${other.sharedGarment.name}", got: ${analyzeSharedBody.analysis?.partnerInsight}`
    );

    // 3. Shopping analyze matching the other person's private closet and wishlist colors
    for (const [tag, target] of [
      ['other private color', other.privateGarment],
      ['other wishlist color', other.wishlistGarment],
    ] as const) {
      const probeRes = await fetch(`${baseUrl}/api/shopping/analyze`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          closet_owner: viewer.user.defaultCloset,
          candidate_name: '색상 비교 후보',
          category: target.category,
          subcategory: target.subcategory,
          color_name: target.color_name,
          color_hex: target.color_hex,
          price: 150000,
          save_history: false,
        }),
      });
      assert.equal(probeRes.status, 200);
      const probeRaw = await probeRes.text();
      assertNoForbidden(`${directionLabel} shopping/analyze (${tag})`, probeRaw, forbiddenNames);
    }

    // 4. Shopping history (private + shared)
    for (const [tag, query] of [
      ['private', ''],
      ['shared', `?closet=${encodeURIComponent(sharedKey)}`],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/shopping/history${query}`, { headers });
      assert.equal(res.status, 200);
      assertNoForbidden(`${directionLabel} shopping/history (${tag})`, await res.text(), forbiddenWithColors);
    }

    // 5. Analytics (private + shared)
    for (const [tag, query] of [
      ['private', ''],
      ['shared', `?closet=${encodeURIComponent(sharedKey)}`],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/analytics${query}`, { headers });
      assert.equal(res.status, 200);
      assertNoForbidden(`${directionLabel} analytics (${tag})`, await res.text(), forbiddenWithColors);
    }

    // 6. Weather recommendations with simulated crisp_autumn scenario (no live network)
    for (const [tag, query] of [
      ['private', '?scenario=crisp_autumn'],
      ['shared', `?scenario=crisp_autumn&closet=${encodeURIComponent(sharedKey)}`],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/weather/recommendations${query}`, { headers });
      assert.equal(res.status, 200);
      assertNoForbidden(
        `${directionLabel} weather/recommendations (${tag})`,
        await res.text(),
        forbiddenWithColors
      );
    }

    // 7. Calendar (private + shared)
    for (const [tag, query] of [
      ['private', ''],
      ['shared', `?closet=${encodeURIComponent(sharedKey)}`],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/calendar${query}`, { headers });
      assert.equal(res.status, 200);
      assertNoForbidden(`${directionLabel} calendar (${tag})`, await res.text(), forbiddenWithColors);
    }

    // 8. Outfits list (private + shared)
    for (const [tag, query] of [
      ['private', ''],
      ['shared', `?closet=${encodeURIComponent(sharedKey)}`],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/outfits${query}`, { headers });
      assert.equal(res.status, 200);
      assertNoForbidden(`${directionLabel} outfits (${tag})`, await res.text(), forbiddenWithColors);
    }

    // 9. Packing list creation (private + shared, auto-built from DB)
    for (const [tag, closetOwner] of [
      ['private', viewer.user.defaultCloset],
      ['shared', sharedKey],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/packing-lists`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          closet_owner: closetOwner,
          destination: '부산',
          start_date: '2026-12-27',
          end_date: '2026-12-29',
          climate: 'cool',
        }),
      });
      assert.equal(res.status, 201);
      assertNoForbidden(`${directionLabel} packing-lists (${tag})`, await res.text(), forbiddenWithColors);
    }

    // 10. Garment list without closet param and with own wishlist included
    for (const [tag, query] of [
      ['default', ''],
      ['default+wishlist', '?include_wishlist=1'],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/garments${query}`, { headers });
      assert.equal(res.status, 200);
      assertNoForbidden(`${directionLabel} garments (${tag})`, await res.text(), forbiddenWithColors);
    }

    // 11. Garment list directly targeting the other person's private closet and wishlist keys
    for (const [tag, key] of [
      ['other private key', other.user.defaultCloset],
      ['other wishlist key', other.user.wishlistClosetKey],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/garments?closet=${encodeURIComponent(key)}`, {
        headers,
      });
      const raw = await res.text();
      assertNoForbidden(`${directionLabel} garments (${tag})`, raw, forbiddenWithColors);
      assert.ok(
        res.status === 403 || forbiddenNames.every((name) => !raw.includes(name)),
        `${directionLabel} garments (${tag}) returned unexpected status ${res.status}`
      );
    }
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.disable('x-powered-by');
    app.use(
      '/api',
      createApiRouter({
        outboxDir: tmpDir,
        inviteEmailSender: async () => ({
          sent: true,
          configured: true,
          delivery: 'email',
          outboxFile: null,
        }),
      })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const userB = await registerEmailUser('privacy_member_b@example.com', 'Member B');
    const userA = await registerEmailUser('privacy_member_a@example.com', 'Member A');
    sharedKey = await createSharedClosetAndInvite(userB, userA);

    const uniqueKeys = new Set([
      userA.defaultCloset,
      userB.defaultCloset,
      userA.wishlistClosetKey,
      userB.wishlistClosetKey,
      sharedKey,
    ]);
    assert.equal(uniqueKeys.size, 5, 'Private, wishlist, and shared closet keys must be distinct');

    const bPrivate = await createGarment(userB.token, userB.defaultCloset, {
      name: '비공개B전용 버건디 울코트',
      category: 'outer',
      subcategory: 'coat',
      color_name: '버건디',
      color_hex: '#6D1A36',
      price: 410000,
    });
    const bWishlist = await createGarment(userB.token, userB.wishlistClosetKey, {
      name: '위시B전용 머스타드 가디건',
      category: 'top',
      subcategory: 'cardigan',
      color_name: '머스타드',
      color_hex: '#C99A2E',
      price: 180000,
    });
    const bShared = await createGarment(
      userB.token,
      sharedKey,
      {
        name: '공유B 코발트 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '코발트',
        color_hex: '#2255AA',
        price: 120000,
      },
      { ownership_scope: 'shared' }
    );

    const aPrivate = await createGarment(userA.token, userA.defaultCloset, {
      name: '비공개A전용 에메랄드 트렌치',
      category: 'outer',
      subcategory: 'trench',
      color_name: '에메랄드',
      color_hex: '#1B6E57',
      price: 390000,
    });
    const aWishlist = await createGarment(userA.token, userA.wishlistClosetKey, {
      name: '위시A전용 라벤더 블라우스',
      category: 'top',
      subcategory: 'blouse',
      color_name: '라벤더',
      color_hex: '#8B7BB8',
      price: 140000,
    });
    const aShared = await createGarment(
      userA.token,
      sharedKey,
      {
        name: '공유A 올리브 자켓',
        category: 'outer',
        subcategory: 'jacket',
        color_name: '올리브',
        color_hex: '#556B2F',
        price: 260000,
      },
      { ownership_scope: 'shared' }
    );

    fixtureA = {
      user: userA,
      privateGarment: aPrivate,
      wishlistGarment: aWishlist,
      sharedGarment: aShared,
    };
    fixtureB = {
      user: userB,
      privateGarment: bPrivate,
      wishlistGarment: bWishlist,
      sharedGarment: bShared,
    };

    await seedPrivateActivity(fixtureB, '2026-11-15');
    await seedPrivateActivity(fixtureA, '2026-11-16');
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race
    }
  });

  it('never leaks B private or wishlist garments to A while keeping shared closet hint', async () => {
    await verifyDirection('A -> B', fixtureA, fixtureB);
  });

  it('never leaks A private or wishlist garments to B while keeping shared closet hint', async () => {
    await verifyDirection('B -> A', fixtureB, fixtureA);
  });

  it('does not read demo wife closet during shopping/analyze when caller lacks read access to wife', async () => {
    const memberC = await registerEmailUser('privacy_member_c@example.com', 'Member C');
    const secretDemoName = '데모파트너비공개 마젠타 코트';

    await db
      .prepare(`
        INSERT INTO garments (
          closet_owner, name, category, subcategory, color_name, color_hex,
          seasons, min_temp, max_temp, water_resistant, formality,
          brand, price, wear_count, status, image_url, notes,
          fabric, slot_key, base_glb, physics_preset, custom_texture
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'smart', ?, ?, 0, 'active', ?, '', 'wool', ?, ?, ?, 0)
      `)
      .run(
        'wife',
        secretDemoName,
        'outer',
        'coat',
        '마젠타',
        '#AA2277',
        JSON.stringify(['봄', '가을']),
        8,
        20,
        'TEST_LABEL',
        300000,
        '/seed/store-navy-sweater.jpg',
        'outer',
        '',
        'cloth'
      );

    await db
      .prepare(
        `INSERT OR IGNORE INTO closets (closet_key, closet_type, name, created_by_user_id)
         VALUES ('husband', 'shared', 'Demo Shared Closet', NULL)`
      )
      .run();
    const husbandCloset = (await db
      .prepare("SELECT id FROM closets WHERE closet_key = 'husband'")
      .get()) as { id: number } | undefined;
    assert.ok(husbandCloset, 'Expected husband closet row');
    await db
      .prepare(
        `INSERT OR IGNORE INTO closet_members (closet_id, user_id, role, display_label)
         VALUES (?, ?, 'editor', ?)`
      )
      .run(husbandCloset.id, memberC.id, memberC.displayName);

    const res = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberC.token}`,
      },
      body: JSON.stringify({
        closet_owner: 'husband',
        candidate_name: '색상 비교 후보',
        category: 'outer',
        subcategory: 'coat',
        color_name: '마젠타',
        color_hex: '#AA2277',
        price: 250000,
        save_history: false,
      }),
    });
    assert.equal(res.status, 200);
    assertNoForbidden('Member C shopping/analyze on husband', await res.text(), [
      secretDemoName,
    ]);
  });
});
