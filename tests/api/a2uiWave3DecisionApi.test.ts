/**
 * tests/api/a2uiWave3DecisionApi.test.ts
 * ---------------------------------------------------------------------------
 * Wave 3 API Integration & Security Tests (`UPM-CLOSET-04`, `UPM-CAL-03`):
 *   - `POST /api/shopping/analyze` (member & sample demo) emits valid A2UI 1.0
 *     `a2uiMessages` with ₩0 LLM cost and zero `data:` URL leakage
 *   - `POST /api/shopping/decision` records skip + awards progression XP
 *   - `GET/POST/PATCH /api/packing-lists` emits A2UI 1.0 packing surfaces with
 *     live laundry basket unwashed warnings, clean swap proposals, and fail-closed
 *     anti-IDOR garment ownership validation
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  ATELIER_CATALOG_ID,
  applyA2uiMessages,
  createInitialA2uiStoreState,
  resolveA2uiValue,
  validateA2uiMessage,
} from '../../src/a2ui/index.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-wave3-api-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'wave3.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
delete process.env.CBT_INVITE_GATE_ENABLED;
delete process.env.RESEND_API_KEY;

const [{ default: express }, dbMod, { createApiRouter }] = await Promise.all([
  import('express'),
  import('../../server/db.js'),
  import('../../server/api.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function assertValidA2uiEnvelope(messages: unknown[]) {
  assert.ok(Array.isArray(messages) && messages.length > 0, 'Expected non-empty A2UI messages');
  for (const msg of messages) {
    const check = validateA2uiMessage(msg);
    assert.equal(check.ok, true, `Invalid A2UI message: ${check.error?.code} - ${check.error?.message}`);
  }
  const store = applyA2uiMessages(createInitialA2uiStoreState(), messages as never);
  assert.equal(store.errors.length, 0);
  for (const surface of Object.values(store.surfaces)) {
    assert.equal(surface.catalogId, ATELIER_CATALOG_ID);
    assert.equal(surface.metadata?.llmCostKrw, 0);
    for (const node of Object.values(surface.componentsById)) {
      for (const [k, v] of Object.entries(node)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && '@path' in (v as Record<string, unknown>)) {
          const resolved = resolveA2uiValue(v, surface.dataModel);
          assert.notEqual(resolved, undefined, `Unresolved @path on ${node.component}#${node.id}.${k}`);
        }
      }
    }
  }
  return store;
}

describe('[UPM-CLOSET-04][UPM-CAL-03] Wave 3 Shopping & Travel Packing A2UI 1.0 API Integration', () => {
  let server: http.Server;
  let baseUrl = '';

  async function registerUser(email: string, displayName: string) {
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
      user: { id: number; defaultCloset: string };
    };
    return { token: regBody.token, user: regBody.user };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '4mb' }));
    app.use('/api', createApiRouter());
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('POST /api/shopping/analyze returns valid A2UI 1.0 decision surfaces for member and sample guest with zero data: URL leaks', async () => {
    const member = await registerUser('wave3-shop@example.com', 'Shopper');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${member.token}`,
    };

    // Seed 3 garments in member's closet
    for (const g of [
      {
        name: '차콜 메리노 크루넥 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '차콜',
        color_hex: '#36383B',
        price: 89000,
      },
      {
        name: '블랙 와이드 슬랙스',
        category: 'bottom',
        subcategory: 'slacks',
        color_name: '블랙',
        color_hex: '#1C1C1E',
        price: 110000,
      },
      {
        name: '블랙 페니 로퍼',
        category: 'shoes',
        subcategory: 'loafers',
        color_name: '블랙',
        color_hex: '#161618',
        price: 180000,
      },
    ]) {
      const r = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          closet_owner: member.user.defaultCloset,
          ...g,
          image_data: TINY_PNG_DATA_URL,
        }),
      });
      assert.equal(r.status, 201);
    }

    // 1. Member duplicate analysis
    const analyzeRes = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.user.defaultCloset,
        candidate_name: '매장 차콜 크루넥 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '차콜',
        color_hex: '#383A3D',
        price: 89000,
        image_data: TINY_PNG_DATA_URL,
        lang: 'ko',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const analyzeBody = (await analyzeRes.json()) as {
      checkId: number;
      analysis: { verdict: string; similarCount: number; estimatedCpw10Wears: number | null };
      a2uiMessages: unknown[];
    };
    assert.ok(analyzeBody.checkId > 0);
    assert.ok(analyzeBody.analysis.similarCount >= 1);
    assert.equal(analyzeBody.analysis.estimatedCpw10Wears, 8900);

    const store = assertValidA2uiEnvelope(analyzeBody.a2uiMessages);
    assert.equal(
      JSON.stringify(analyzeBody.a2uiMessages).includes('data:image/'),
      false,
      'Base64 data URLs must not leak into A2UI dataModel'
    );
    const surface = Object.values(store.surfaces)[0];
    assert.ok(surface.componentsById['verdict_card']);

    // 2. Skip decision awards positive progression XP and persists in shopping history
    const decRes = await fetch(`${baseUrl}/api/shopping/decision`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ checkId: analyzeBody.checkId, decision: 'skip' }),
    });
    assert.equal(decRes.status, 200);
    const decBody = (await decRes.json()) as {
      ok: boolean;
      xpAward?: { awarded?: boolean; xpDelta?: number } | null;
    };
    assert.equal(decBody.ok, true);
    assert.equal(decBody.xpAward?.awarded, true, 'Skip decision must mark progression XP awarded');
    assert.equal(decBody.xpAward?.xpDelta, 35, 'Skip decision must award +35 impulse_defend XP');

    const historyRes = await fetch(
      `${baseUrl}/api/shopping/history?closet=${encodeURIComponent(member.user.defaultCloset)}`,
      { headers: authHeaders }
    );
    assert.equal(historyRes.status, 200);
    const historyBody = (await historyRes.json()) as {
      history: Array<{ id: number; decision?: string }>;
    };
    const loggedRow = historyBody.history.find((row) => row.id === analyzeBody.checkId);
    assert.equal(loggedRow?.decision, 'skip', 'Shopping history must persist recorded skip decision');

    // 2b. Fresh buy verdict + price: 0 edge case + cross-user 403 on shopping decision
    const freshBuyRes = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        closet_owner: member.user.defaultCloset,
        candidate_name: '올리브 나일론 백팩',
        category: 'accessory',
        subcategory: 'bag',
        color_name: '올리브',
        color_hex: '#556B2F',
        price: 0,
        lang: 'en',
      }),
    });
    assert.equal(freshBuyRes.status, 200);
    const freshBuyBody = (await freshBuyRes.json()) as {
      analysis: { verdict: string; estimatedCpw10Wears: number | null };
      a2uiMessages: unknown[];
    };
    assert.equal(freshBuyBody.analysis.verdict, 'buy');
    assert.equal(freshBuyBody.analysis.estimatedCpw10Wears, null);
    const buyStore = assertValidA2uiEnvelope(freshBuyBody.a2uiMessages);
    const buySurface = Object.values(buyStore.surfaces)[0];
    assert.equal((buySurface.dataModel.verdict as Record<string, unknown>).tone, 'buy');

    const intruder = await registerUser('wave3-shop-intruder@example.com', 'Intruder');
    const crossDecisionRes = await fetch(`${baseUrl}/api/shopping/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${intruder.token}`,
      },
      body: JSON.stringify({ checkId: analyzeBody.checkId, decision: 'bought' }),
    });
    assert.equal(crossDecisionRes.status, 403, 'Cross-user shopping decision must be rejected with 403');

    // 3. Read-only Sample Guest mode also receives valid A2UI 1.0 messages
    const guestRes = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-Mode': 'sample' },
      body: JSON.stringify({
        closet_owner: 'sample',
        candidate_name: 'Sample Navy Knit',
        category: 'top',
        subcategory: 'knit',
        color_name: '네이비',
        color_hex: '#1E273B',
        price: 79000,
        lang: 'en',
      }),
    });
    assert.equal(guestRes.status, 200);
    const guestBody = (await guestRes.json()) as { isSampleDemo: boolean; a2uiMessages: unknown[] };
    assert.equal(guestBody.isSampleDemo, true);
    assertValidA2uiEnvelope(guestBody.a2uiMessages);
  });

  it('GET/POST/PATCH /api/packing-lists emits laundry-aware A2UI surfaces, enforces H-01/M-01/M-02/L-01 hardening, and persists toggleKey', async () => {
    const userA = await registerUser('wave3-pack-a@example.com', 'TravelerA');
    const userB = await registerUser('wave3-pack-b@example.com', 'TravelerB');
    const headersA = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userA.token}`,
    };
    const headersB = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${userB.token}`,
    };

    const createGarment = async (headers: Record<string, string>, closetOwner: string, name: string, category: string) => {
      const r = await fetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          closet_owner: closetOwner,
          name,
          category,
          color_name: '차콜',
          color_hex: '#333333',
          image_data: TINY_PNG_DATA_URL,
        }),
      });
      assert.equal(r.status, 201);
      const body = (await r.json()) as { garment?: { id: number }; id?: number };
      return Number(body.garment?.id ?? body.id);
    };

    const topA1 = await createGarment(headersA, userA.user.defaultCloset, '차콜 캐시미어 니트', 'top');
    const topA2 = await createGarment(headersA, userA.user.defaultCloset, '아이보리 코튼 셔츠', 'top');
    const bottomA = await createGarment(headersA, userA.user.defaultCloset, '블랙 울 슬랙스', 'bottom');
    const foreignGarmentB = await createGarment(headersB, userB.user.defaultCloset, '타인 비공개 아우터', 'outer');
    assert.ok(topA1 > 0 && topA2 > 0 && bottomA > 0 && foreignGarmentB > 0);

    // Put topA1 into laundry basket so packing surface warns about unwashed item
    const laundryRes = await fetch(`${baseUrl}/api/laundry-basket`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        garmentIds: [topA1],
        lastWashedByGarmentId: {},
      }),
    });
    assert.equal(laundryRes.status, 200);

    // 1. Create packing list with forged victim image_url & prototype-pollution climate -> server strips/hydrates fail-closed
    const createRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        destination: '도쿄',
        start_date: '2026-12-10',
        end_date: '2026-12-12',
        climate: 'constructor',
        items: [
          {
            key: `g-${topA1}`,
            garment_id: topA1,
            name: '차콜 캐시미어 니트',
            category: 'top',
            image_url: '/uploads/victim-private-photo.webp',
            packed: false,
          },
          {
            key: `g-${bottomA}`,
            garment_id: bottomA,
            name: '블랙 울 슬랙스',
            category: 'bottom',
            image_url: '/uploads/%2e%2e/secret.webp',
            packed: false,
          },
          {
            key: 'forged-foreign-on-post',
            garment_id: foreignGarmentB,
            name: 'Forged Foreign',
            category: 'outer',
            image_url: '/uploads/victim-2.webp',
            packed: false,
          },
          {
            key: 'oversized-url-item',
            garment_id: null,
            name: 'Oversized URL',
            category: 'top',
            image_url: `/uploads/${'a'.repeat(300)}.webp`,
            packed: false,
          },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as {
      list: {
        id: number;
        climate: string;
        items: Array<{ key: string; garment_id: number | null; image_url: string | null }>;
        a2uiMessages: unknown[];
      };
    };
    assert.equal(createdBody.list.climate, 'mild', 'Disallowed prototype climate must normalize to mild');
    const createdTopRow = createdBody.list.items.find((it) => it.key === `g-${topA1}`);
    assert.notEqual(
      createdTopRow?.image_url,
      '/uploads/victim-private-photo.webp',
      'H-01: Client-supplied image_url must never override owned garment server thumbnail'
    );
    const createdForeignRow = createdBody.list.items.find((it) => it.key === 'forged-foreign-on-post');
    assert.equal(createdForeignRow?.garment_id, null);
    assert.equal(createdForeignRow?.image_url, null, 'H-01: Forged /uploads/ path on unowned item must be stripped');
    const createdOversizedRow = createdBody.list.items.find((it) => it.key === 'oversized-url-item');
    assert.equal(createdOversizedRow?.image_url, null);

    const packingStore = assertValidA2uiEnvelope(createdBody.list.a2uiMessages);
    const packingSurface = Object.values(packingStore.surfaces)[0];
    assert.ok(packingSurface.componentsById['laundry_alert'], 'Must warn about unwashed packed item');

    const checklistItems = packingSurface.dataModel.checklistItems as Array<Record<string, unknown>>;
    const unwashedRow = checklistItems.find((row) => row.key === `g-${topA1}`);
    assert.equal(unwashedRow?.swapGarmentId, topA2, 'Must propose clean owned topA2 as swap replacement');

    // 2. GET /api/packing-lists?closet=...&lang=en hydrates server A2UI surfaces & laundry alerts
    const getRes = await fetch(
      `${baseUrl}/api/packing-lists?closet=${encodeURIComponent(userA.user.defaultCloset)}&lang=en`,
      { headers: headersA }
    );
    assert.equal(getRes.status, 200);
    const getBody = (await getRes.json()) as {
      lists: Array<{ id: number; a2uiMessages: unknown[] }>;
    };
    const fetchedList = getBody.lists.find((l) => l.id === createdBody.list.id);
    assert.ok(fetchedList, 'GET /api/packing-lists must return created list');
    const getStore = assertValidA2uiEnvelope(fetchedList.a2uiMessages);
    const getSurface = Object.values(getStore.surfaces)[0];
    assert.ok(getSurface.componentsById['laundry_alert'], 'GET /api/packing-lists must include laundry alert');

    // 3. Auto-build POST /api/packing-lists (without explicit items) generates items + valid A2UI
    const autoBuildRes = await fetch(`${baseUrl}/api/packing-lists`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        closet_owner: userA.user.defaultCloset,
        destination: '오사카',
        start_date: '2026-12-20',
        end_date: '2026-12-22',
        climate: 'cold',
      }),
    });
    assert.equal(autoBuildRes.status, 201);
    const autoBuildBody = (await autoBuildRes.json()) as {
      list: { id: number; items: unknown[]; a2uiMessages: unknown[] };
    };
    assert.ok(autoBuildBody.list.items.length > 0, 'Auto-built packing list must generate items');
    assertValidA2uiEnvelope(autoBuildBody.list.a2uiMessages);

    // 4. Attempt anti-IDOR injection of foreignGarmentB & malicious image_url via PATCH
    const patchRes = await fetch(`${baseUrl}/api/packing-lists/${createdBody.list.id}`, {
      method: 'PATCH',
      headers: headersA,
      body: JSON.stringify({
        items: [
          {
            key: `g-${topA2}`,
            garment_id: topA2,
            name: '아이보리 코튼 셔츠',
            category: 'top',
            packed: false,
          },
          {
            key: 'evil-foreign',
            garment_id: foreignGarmentB,
            name: 'Injected Foreign Item',
            category: 'outer',
            image_url: 'javascript:alert(1)',
            packed: false,
          },
        ],
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = (await patchRes.json()) as {
      items: Array<{ key: string; garment_id: number | null; image_url: string | null; packed: boolean }>;
      a2uiMessages: unknown[];
    };
    assertValidA2uiEnvelope(patchBody.a2uiMessages);
    const swappedItem = patchBody.items.find((it) => it.key === `g-${topA2}`);
    assert.equal(swappedItem?.garment_id, topA2);
    const foreignItem = patchBody.items.find((it) => it.key === 'evil-foreign');
    assert.equal(foreignItem?.garment_id, null, 'Foreign garment_id must be stripped fail-closed');
    assert.equal(foreignItem?.image_url, null, 'Unsafe javascript: image_url must be stripped');

    // 5. Authorized PATCH with { toggleKey } toggles packed state and persists
    const toggleRes = await fetch(`${baseUrl}/api/packing-lists/${createdBody.list.id}`, {
      method: 'PATCH',
      headers: headersA,
      body: JSON.stringify({ toggleKey: `g-${topA2}` }),
    });
    assert.equal(toggleRes.status, 200);
    const toggleBody = (await toggleRes.json()) as {
      items: Array<{ key: string; packed: boolean }>;
      a2uiMessages: unknown[];
    };
    assertValidA2uiEnvelope(toggleBody.a2uiMessages);
    assert.equal(
      toggleBody.items.find((it) => it.key === `g-${topA2}`)?.packed,
      true,
      'Authorized toggleKey PATCH must flip packed to true'
    );

    // 6. Invalid :id -> 400, nonexistent :id -> 404, cross-user PATCH -> 403
    const badIdPatch = await fetch(`${baseUrl}/api/packing-lists/not-a-number`, {
      method: 'PATCH',
      headers: headersA,
      body: JSON.stringify({ toggleKey: `g-${topA2}` }),
    });
    assert.equal(badIdPatch.status, 400);

    const missingIdPatch = await fetch(`${baseUrl}/api/packing-lists/999999`, {
      method: 'PATCH',
      headers: headersA,
      body: JSON.stringify({ toggleKey: `g-${topA2}` }),
    });
    assert.equal(missingIdPatch.status, 404);

    const crossUserPatch = await fetch(`${baseUrl}/api/packing-lists/${createdBody.list.id}`, {
      method: 'PATCH',
      headers: headersB,
      body: JSON.stringify({ toggleKey: `g-${topA2}` }),
    });
    assert.equal(crossUserPatch.status, 403);
  });
});
