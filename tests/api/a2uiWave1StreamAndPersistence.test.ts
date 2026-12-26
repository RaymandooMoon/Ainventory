import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { ATELIER_CATALOG_ID, validateA2uiMessage } from '../../src/a2ui/index.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-a2ui-wave1-api-'));
const isolatedDbPath = path.join(tmpDir, 'a2ui-wave1.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.POSSESSION_PROOF_SECRET = ['wave1', 'a2ui', 'test', 'hmac', 'key'].join('-');
process.env.AI_CREDENTIAL_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
delete process.env.GEMINI_API_KEY;

const [{ default: express }, { createApiRouter }, { consumeManagedAiCredit }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/aiCredentialService.js'),
  import('../../server/db.js'),
]);

interface TestUser {
  id: number;
  token: string;
  defaultCloset: string;
}

function parseSseBody(raw: string): Array<{ event: string; data: unknown }> {
  const events: Array<{ event: string; data: unknown }> = [];
  for (const block of raw.replace(/\r\n/g, '\n').split('\n\n')) {
    if (!block.trim()) continue;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

describe('[UPM-AI-01] Wave 1 API Integration: A2UI 1.0 SSE Streaming & Persistence', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;
  let alice: TestUser;
  let bob: TestUser;

  async function registerUser(email: string, displayName: string): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as { devPreviewCode?: string; devCode?: string; code?: string };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');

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
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; defaultCloset: string };
    };
    // Managed closet chat reaches the AI only with the member's consent.
    const consentRes = await fetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${body.token}` },
      body: JSON.stringify({ granted: true }),
    });
    assert.equal(consentRes.status, 200);
    return {
      id: body.user.id,
      token: body.token,
      defaultCloset: body.user.defaultCloset,
    };
  }

  async function seedGarment(user: TestUser, item: Record<string, unknown>): Promise<number> {
    const res = await db
      .prepare(
        `INSERT INTO garments (
          closet_owner, name, category, subcategory, brand, color_name, color_hex,
          fabric, seasons, price, wear_count, status, image_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`
      )
      .run(
        user.defaultCloset,
        item.name,
        item.category,
        item.subcategory,
        item.brand || 'Atelier',
        item.color_name || '블랙',
        item.color_hex || '#1C1C1E',
        'wool',
        JSON.stringify(['봄', '가을', '겨울']),
        item.price ?? 350_000,
        item.wear_count ?? 0,
        item.image_url || '/seed/charcoal-coat.webp'
      );
    return Number(res.lastInsertRowid);
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    alice = await registerUser('alice.a2ui@ainvtry.test', 'Alice');
    bob = await registerUser('bob.a2ui@ainvtry.test', 'Bob');

    await seedGarment(alice, {
      name: '차콜 울 코트',
      category: 'outer',
      subcategory: 'coat',
      brand: 'Lemaire',
      color_name: '블랙',
      price: 920_000,
      wear_count: 0,
    });
    await seedGarment(alice, {
      name: '아이보리 메리노 니트',
      category: 'top',
      subcategory: 'knit',
      brand: 'COS',
      color_name: '아이보리',
      color_hex: '#F5F2EB',
      price: 150_000,
      wear_count: 4,
    });
    await seedGarment(alice, {
      name: '블랙 울 슬랙스',
      category: 'bottom',
      subcategory: 'slacks',
      brand: 'Theory',
      color_name: '블랙',
      price: 290_000,
      wear_count: 9,
    });
    await seedGarment(alice, {
      name: '블랙 로퍼',
      category: 'shoes',
      subcategory: 'loafer',
      brand: 'Paraboot',
      color_name: '블랙',
      price: 540_000,
      wear_count: 6,
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('streams strictly ordered status -> a2ui -> done over SSE and persists a2ui_messages_json across session reload', async () => {
    const resp = await fetch(`${baseUrl}/api/ai/closet-chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
        'X-A2UI-Catalog': ATELIER_CATALOG_ID,
      },
      body: JSON.stringify({
        closetKey: alice.defaultCloset,
        message: '오늘 미팅 있는데 비 예보가 있어. 안 입던 코트 살려서 코디해 줘.',
        weather: { tempC: 14, condition: '비 예보' },
        lang: 'ko',
      }),
    });

    assert.equal(resp.status, 200);
    assert.ok(String(resp.headers.get('content-type') || '').includes('text/event-stream'));
    assert.equal(resp.headers.get('x-a2ui-catalog'), ATELIER_CATALOG_ID);

    const rawSse = await resp.text();
    const events = parseSseBody(rawSse);
    const eventNames = events.map((e) => e.event);
    const statusIdx = eventNames.indexOf('status');
    const a2uiIdx = eventNames.indexOf('a2ui');
    const doneIdx = eventNames.indexOf('done');
    assert.ok(statusIdx >= 0 && a2uiIdx > statusIdx && doneIdx > a2uiIdx, `Unexpected SSE order: ${eventNames.join(' -> ')}`);

    const a2uiEvent = events[a2uiIdx];
    assert.equal(validateA2uiMessage(a2uiEvent.data).ok, true);

    const doneEvent = events[doneIdx].data as {
      ok: boolean;
      sessionId: string;
      a2uiMessages: unknown[];
      suggestedGarmentIds: number[];
    };
    assert.equal(doneEvent.ok, true);
    assert.ok(doneEvent.sessionId);
    assert.ok(Array.isArray(doneEvent.a2uiMessages) && doneEvent.a2uiMessages.length >= 1);
    assert.ok(doneEvent.suggestedGarmentIds.length >= 3);

    // Reload saved session and confirm a2uiMessages persisted cleanly in SQLite
    const histRes = await fetch(
      `${baseUrl}/api/ai/closet-chat/sessions/${encodeURIComponent(doneEvent.sessionId)}`,
      { headers: { Authorization: `Bearer ${alice.token}` } }
    );
    assert.equal(histRes.status, 200);
    const histBody = (await histRes.json()) as {
      ok: boolean;
      messages: Array<{ role: string; a2uiMessages?: unknown[] }>;
    };
    const assistantRow = histBody.messages.find((m) => m.role === 'assistant');
    assert.ok(assistantRow);
    assert.ok(Array.isArray(assistantRow.a2uiMessages) && assistantRow.a2uiMessages.length >= 1);
    assert.equal(validateA2uiMessage(assistantRow.a2uiMessages[0]).ok, true);
  });

  it('emits DuplicateVerdictCard via BOTH SSE /closet-chat/stream and JSON /closet-chat', async () => {
    // 1. Real SSE stream assertion
    const sseRes = await fetch(`${baseUrl}/api/ai/closet-chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        closetKey: alice.defaultCloset,
        message: '42만원 블랙 코트 중복 구매 체크해 줘',
        lang: 'ko',
      }),
    });
    assert.equal(sseRes.status, 200);
    assert.ok(String(sseRes.headers.get('content-type') || '').includes('text/event-stream'));

    const sseEvents = parseSseBody(await sseRes.text());
    const sseA2ui = sseEvents.find((e) => e.event === 'a2ui')?.data as {
      createSurface?: {
        components?: Array<{ component: string }>;
        dataModel?: { duplicate?: { estimatedSavingKrw?: number; similarCount?: number; category?: string } };
      };
    };
    assert.ok(sseA2ui);
    assert.equal(validateA2uiMessage(sseA2ui).ok, true);
    const sseCompTypes = sseA2ui.createSurface?.components?.map((c) => c.component) || [];
    assert.ok(sseCompTypes.includes('DuplicateVerdictCard'));
    assert.equal(sseA2ui.createSurface?.dataModel?.duplicate?.estimatedSavingKrw, 420_000);
    assert.ok((sseA2ui.createSurface?.dataModel?.duplicate?.similarCount || 0) >= 1);
    assert.equal(sseA2ui.createSurface?.dataModel?.duplicate?.category, 'outer');

    // 2. Backward-compatible JSON route assertion
    const jsonRes = await fetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        closetKey: alice.defaultCloset,
        message: '42만원 블랙 코트 중복 구매 체크해 줘',
        lang: 'ko',
      }),
    });
    assert.equal(jsonRes.status, 200);
    const jsonBody = (await jsonRes.json()) as {
      ok: boolean;
      a2uiMessages?: Array<{ createSurface?: { components?: Array<{ component: string }> } }>;
    };
    assert.equal(jsonBody.ok, true);
    const compTypes = jsonBody.a2uiMessages?.[0]?.createSurface?.components?.map((c) => c.component) || [];
    assert.ok(compTypes.includes('DuplicateVerdictCard'));
  });

  it('enforces 401 unauth, 403 CLOSET_FORBIDDEN, 400 EMPTY_MESSAGE, and 402 AI_CREDITS_EXHAUSTED on /ai/closet-chat/stream', async () => {
    // 401 Unauthenticated
    const unauthRes = await fetch(`${baseUrl}/api/ai/closet-chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '코디 추천' }),
    });
    assert.equal(unauthRes.status, 401);

    // 403 Cross-tenant closetKey
    const crossRes = await fetch(`${baseUrl}/api/ai/closet-chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({
        closetKey: alice.defaultCloset,
        message: '남의 옷장 보여줘',
      }),
    });
    assert.equal(crossRes.status, 403);
    const crossBody = (await crossRes.json()) as { code?: string };
    assert.equal(crossBody.code, 'CLOSET_FORBIDDEN');

    // 400 Empty message
    const emptyRes = await fetch(`${baseUrl}/api/ai/closet-chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alice.token}`,
      },
      body: JSON.stringify({
        closetKey: alice.defaultCloset,
        message: '   ',
      }),
    });
    assert.equal(emptyRes.status, 400);
    const emptyBody = (await emptyRes.json()) as { code?: string };
    assert.equal(emptyBody.code, 'EMPTY_MESSAGE');

    // 402 Credits exhausted emits SSE `event: error` with status 402 & AI_CREDITS_EXHAUSTED
    for (let i = 0; i < 10; i += 1) {
      await consumeManagedAiCredit(db, {
        userId: bob.id,
        units: 1,
        reason: 'test_drain',
        subscriptionTier: 'free',
        role: 'member',
      });
    }
    const exhaustedRes = await fetch(`${baseUrl}/api/ai/closet-chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bob.token}`,
      },
      body: JSON.stringify({
        closetKey: bob.defaultCloset,
        message: '코디 추천해 줘',
      }),
    });
    assert.equal(exhaustedRes.status, 200);
    const exhaustedEvents = parseSseBody(await exhaustedRes.text());
    const errEvent = exhaustedEvents.find((e) => e.event === 'error')?.data as {
      status?: number;
      code?: string;
    };
    assert.ok(errEvent);
    assert.equal(errEvent.status, 402);
    assert.equal(errEvent.code, 'AI_CREDITS_EXHAUSTED');
  });
});
