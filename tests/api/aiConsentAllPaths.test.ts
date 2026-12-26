import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-ai-consent-all-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'consent-all.db');
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'development';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';
process.env.POSSESSION_PROOF_SECRET = 'consent-all-paths-test-secret-01';
process.env.AI_CREDENTIAL_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.GEMINI_API_KEY = 'fake-consent-test-key';
process.env.CBT_BATCH_API_TOKEN = 'test-cbt-batch-token-step5';

const VALID_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const VALID_PNG_URL = `data:image/png;base64,${VALID_PNG_B64}`;
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const LIVE_FRAME_A =
  'data:image/jpeg;base64,' +
  Buffer.concat([JPEG_MAGIC, Buffer.from('LIVE-FRAME-A-' + 'A'.repeat(240))]).toString('base64');
const LIVE_FRAME_B =
  'data:image/jpeg;base64,' +
  Buffer.concat([JPEG_MAGIC, Buffer.from('LIVE-FRAME-B-' + 'B'.repeat(240))]).toString('base64');

let modelCalls: number = 0;
let openRouterCalls: number = 0;
const originalFetch = globalThis.fetch;

function makeModelJsonResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const bodyText = typeof init?.body === 'string' ? init.body : '';

  if (url.includes('openrouter.ai/api/v1/chat/completions')) {
    openRouterCalls += 1;
    return new Response(
      JSON.stringify({
        model: 'openrouter/auto',
        choices: [{ message: { content: '연결된 OpenRouter 스타일 응답입니다.' } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  if (url.includes('generativelanguage.googleapis.com')) {
    modelCalls += 1;
    if (url.includes('nano-banana') || bodyText.includes('"IMAGE"')) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'image/png', data: VALID_PNG_B64 } }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (bodyText.includes('isLikelyReceipt')) {
      return makeModelJsonResponse({
        isLikelyReceipt: true,
        confidence: 95,
        storeName: 'Mock Store',
        purchaseDate: '2026-12-01',
        totalAmountKrw: 89000,
      });
    }
    if (bodyText.includes('screen_replay_detected')) {
      return makeModelJsonResponse({
        isSpoof: false,
        reason: 'ok',
        confidence: 90,
        signals: [],
      });
    }
    if (bodyText.includes('Editorial Outfit Director')) {
      return makeModelJsonResponse({
        look1: [
          {
            candidateId: 'C1',
            titleKo: 'AI 맞춤 출근 룩',
            titleEn: 'AI Curated Look',
            rationaleKo: 'AI가 오늘 기온에 맞춰 골랐어요.',
            rationaleEn: 'Selected for today weather.',
          },
        ],
        look2: [
          {
            candidateId: 'D1',
            titleKo: 'AI 데일리 룩',
            titleEn: 'AI Daily Look',
          },
        ],
      });
    }
    if (bodyText.includes('name_ko')) {
      return makeModelJsonResponse({
        name_ko: '네이비 니트',
        name_en: 'Navy Knit',
        category: 'top',
        subcategory: 'knit',
        color_name: '네이비',
        color_hex: '#1E2A44',
        material: 'Wool',
        fit: 'regular',
        seasons: ['가을', '겨울'],
        thickness: 'medium',
      });
    }
    if (bodyText.includes('candidate_front_image_urls') || bodyText.includes('candidate_image_urls')) {
      return makeModelJsonResponse({ found: false, confidence: 'low' });
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: '보유하신 옷장 기준으로 추천하는 코디입니다.' }],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }

  return originalFetch(input, init);
};

const [
  { default: express },
  { createApiRouter },
  dbMod,
  { encryptCredentialSecret, ensureAiCredentialTables },
  { ensureClosetAiHistoryTables },
  {
    buildDailyDirectorCacheKey,
    curateDailyOutfitsWithDirector,
    ensureDailyDirectorCacheTable,
    resetDirectorRuntimeCaches,
  },
  { hasLiveAiProcessingConsent },
  { runAlwaysOnClosetChat },
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/aiCredentialService.js'),
  import('../../server/closetAiHistoryRepository.js'),
  import('../../server/dailyOutfitDirectorService.js'),
  import('../../server/aiProcessingConsent.js'),
  import('../../server/closetAiChatService.js'),
]);

interface MemberSession {
  id: number;
  token: string;
  defaultCloset: string;
  wishlistClosetKey: string;
}

describe('AI processing consent across all server model paths', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;

  async function registerMember(email: string): Promise<MemberSession> {
    const otpRes = await originalFetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as {
      devPreviewCode?: string;
      devOtpCode?: string;
      code?: string;
    };
    const code = String(otpBody.devPreviewCode || otpBody.devOtpCode || otpBody.code || '');

    const regRes = await originalFetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName: 'Consent Member',
        gender: 'male',
        heightCm: 176,
        weightKg: 70,
      }),
    });
    assert.equal(regRes.status, 201);
    const body = (await regRes.json()) as {
      token: string;
      user: { id: number; defaultCloset: string; wishlistClosetKey: string };
    };
    return {
      id: body.user.id,
      token: body.token,
      defaultCloset: body.user.defaultCloset,
      wishlistClosetKey: body.user.wishlistClosetKey,
    };
  }

  async function setConsent(token: string, granted: boolean): Promise<void> {
    const res = await originalFetch(`${baseUrl}/api/auth/ai-consent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ granted }),
    });
    assert.equal(res.status, 200);
  }

  async function seedClosetOutfits(closetOwner: string): Promise<void> {
    const items = [
      { name: '네이비 울 코트', cat: 'outer', sub: 'coat', color: '네이비', hex: '#1E2A44' },
      { name: '차콜 트렌치', cat: 'outer', sub: 'trench', color: '차콜', hex: '#3A3A3C' },
      { name: '화이트 셔츠', cat: 'top', sub: 'shirt', color: '화이트', hex: '#F5F5F7' },
      { name: '그레이 니트', cat: 'top', sub: 'knit', color: '그레이', hex: '#8E8E93' },
      { name: '블랙 슬랙스', cat: 'bottom', sub: 'slacks', color: '블랙', hex: '#1D1D1F' },
      { name: '인디고 데님', cat: 'bottom', sub: 'denim', color: '네이비', hex: '#2B3A55' },
      { name: '블랙 더비', cat: 'shoes', sub: 'derby', color: '블랙', hex: '#1D1D1F' },
      { name: '화이트 스니커즈', cat: 'shoes', sub: 'sneakers', color: '화이트', hex: '#F5F5F7' },
    ];
    for (const item of items) {
      await db
        .prepare(
          `INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, seasons, min_temp, max_temp, formality, brand, price, wear_count, status, image_url)
           VALUES (?, ?, ?, ?, ?, ?, '["봄","가을","겨울"]', 0, 25, 'smart', 'Atelier', 120000, 1, 'active', '/seed/cream-knit.jpg')`
        )
        .run(closetOwner, item.name, item.cat, item.sub, item.color, item.hex);
    }
  }

  async function issueLiveChallenge(token: string, purpose = 'closet_register'): Promise<string> {
    const res = await originalFetch(`${baseUrl}/api/capture-proof/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ purpose }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { challengeId: string };
    return body.challengeId;
  }

  before(async () => {
    await dbMod.initDb();
    await ensureAiCredentialTables(db);
    await ensureClosetAiHistoryTables(db);
    await ensureDailyDirectorCacheTable(db);
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await dbMod.closeAndFlushDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('treats failed DB reads as no consent in hasLiveAiProcessingConsent', async () => {
    const failingDb = {
      prepare: () => ({
        get: async () => {
          throw new Error('db_read_failed');
        },
      }),
    };
    assert.equal(await hasLiveAiProcessingConsent(failingDb, 1), false);
    assert.equal(await hasLiveAiProcessingConsent(null, 1), false);
    assert.equal(await hasLiveAiProcessingConsent(db, null), false);
  });

  it('gates daily outfit director and never serves cached AI output without live consent', async () => {
    resetDirectorRuntimeCaches();
    const user = await registerMember('director-consent@example.com');
    await seedClosetOutfits(user.defaultCloset);
    const url = `${baseUrl}/api/weather/recommendations?closet=${encodeURIComponent(user.defaultCloset)}&city=seoul&scenario=crisp_autumn`;
    const headers = { Authorization: `Bearer ${user.token}` };

    // 1. No consent -> rule-based look with AI_CONSENT_REQUIRED, 0 model calls.
    modelCalls = 0;
    const noConsentRes = await originalFetch(url, { headers });
    assert.equal(noConsentRes.status, 200);
    assert.match(String(noConsentRes.headers.get('cache-control') || ''), /no-store/);
    const noConsentBody = (await noConsentRes.json()) as {
      aiSkippedReason?: string;
      directorMeta: { directorUsed: boolean; cacheHit: boolean; providerUsed: string; aiSkippedReason?: string };
      recommendations: Array<{ directorUsed: boolean; directorTitleKo: string | null; directorProvider: string }>;
    };
    assert.equal(modelCalls, 0);
    assert.equal(noConsentBody.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(noConsentBody.directorMeta.directorUsed, false);
    assert.equal(noConsentBody.directorMeta.cacheHit, false);
    assert.equal(noConsentBody.directorMeta.providerUsed, 'ensemble_fallback');
    assert.equal(noConsentBody.directorMeta.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.ok(noConsentBody.recommendations.length > 0);
    assert.equal(noConsentBody.recommendations[0].directorUsed, false);
    assert.equal(noConsentBody.recommendations[0].directorTitleKo, null);
    assert.equal(noConsentBody.recommendations[0].directorProvider, 'ensemble_fallback');

    // 2. Grant consent -> model called once, AI answer returned.
    await setConsent(user.token, true);
    modelCalls = 0;
    const grantedRes = await originalFetch(url, { headers });
    assert.equal(grantedRes.status, 200);
    const grantedBody = (await grantedRes.json()) as {
      aiSkippedReason?: string;
      directorMeta: { directorUsed: boolean; providerUsed: string };
      recommendations: Array<{ directorUsed: boolean; directorTitleKo: string | null }>;
    };
    assert.equal(modelCalls, 1);
    assert.equal(grantedBody.aiSkippedReason, undefined);
    assert.equal(grantedBody.directorMeta.directorUsed, true);
    assert.equal(grantedBody.recommendations[0].directorTitleKo, 'AI 맞춤 출근 룩');

    // 3. Withdraw consent -> 2 requests with the same session both return rule-based answer with 0 calls.
    await setConsent(user.token, false);
    modelCalls = 0;
    for (let i = 0; i < 2; i += 1) {
      const withdrawnRes = await originalFetch(url, { headers });
      assert.equal(withdrawnRes.status, 200);
      const withdrawnBody = (await withdrawnRes.json()) as {
        aiSkippedReason?: string;
        directorMeta: { directorUsed: boolean; cacheHit: boolean; providerUsed: string };
        recommendations: Array<{ directorUsed: boolean; directorTitleKo: string | null }>;
      };
      assert.equal(withdrawnBody.aiSkippedReason, 'AI_CONSENT_REQUIRED');
      assert.equal(withdrawnBody.directorMeta.directorUsed, false);
      assert.equal(withdrawnBody.directorMeta.cacheHit, false);
      assert.equal(withdrawnBody.directorMeta.providerUsed, 'ensemble_fallback');
      assert.equal(withdrawnBody.recommendations[0].directorTitleKo, null);
    }
    assert.equal(modelCalls, 0);

    // 4. Direct cache guard: a pre-existing cached AI row with matching cacheKey is never served after withdrawal.
    const candidates = [
      {
        candidateId: 'C1',
        fullSig: '1-2-3',
        ensembleScore: 95,
        items: [{ id: 1, name: 'Outer', color_name: '블랙', fabric: 'wool', wear_count: 1 }],
        loadoutBySlot: { outer: { id: 1, name: 'Outer', color_name: '블랙', fabric: 'wool', wear_count: 1 } },
      },
    ];
    const cacheArgs = {
      closetOwner: user.defaultCloset,
      userId: user.id,
      bodyShapeShort: '',
      targetDate: '2026-12-26',
      dayTarget: 'today',
      look1Style: 'business_casual',
      look2Style: 'comfortable_casual',
      weatherCtx: { avgTemp: 10, cityKey: 'seoul', cityName: '서울', needOuter: true },
      tpoCategory: 'daily',
      personalColorKey: 'autumn_warm',
      look1Candidates: candidates,
      look2Candidates: candidates,
      garments: [],
      previousDayIds: [],
    };
    const exactKey = buildDailyDirectorCacheKey(cacheArgs);
    await db
      .prepare(
        `INSERT OR REPLACE INTO daily_outfit_director_cache
         (cache_key, closet_owner, target_date, payload_json, provider_used, model_used)
         VALUES (?, ?, ?, ?, 'gemini_director', 'mock-model')`
      )
      .run(
        exactKey,
        user.defaultCloset,
        '2026-12-26',
        JSON.stringify({
          look1: [{ candidateId: 'C1', fullSig: '1-2-3', titleKo: '이전 AI 캐시 제목' }],
          look2: [{ candidateId: 'C1', fullSig: '1-2-3', titleKo: '이전 AI 캐시 제목' }],
          primaryItemIds: [1],
        })
      );
    modelCalls = 0;
    const cachedBlocked = await curateDailyOutfitsWithDirector({
      db,
      ...cacheArgs,
      enforceAiConsent: true,
      allowLiveLlm: true,
      allowLiveInTest: true,
      env: { NODE_ENV: 'development', GEMINI_API_KEY: 'fake-consent-test-key' },
    });
    assert.equal(modelCalls, 0);
    assert.equal(cachedBlocked.directorMeta.directorUsed, false);
    assert.equal(cachedBlocked.directorMeta.cacheHit, false);
    assert.equal(cachedBlocked.directorMeta.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(cachedBlocked.look1Variants[0].directorTitleKo ?? null, null);

    // 5. Sample guest without an account keeps existing behavior.
    const guestRes = await originalFetch(
      `${baseUrl}/api/weather/recommendations?closet=sample&city=seoul&scenario=crisp_autumn`,
      { headers: { 'X-Demo-Mode': 'sample' } }
    );
    assert.equal(guestRes.status, 200);
    const guestBody = (await guestRes.json()) as { aiSkippedReason?: string };
    assert.equal(guestBody.aiSkippedReason, undefined);
  });

  it('gates closet chat (JSON and SSE) before debiting credits or creating sessions, while leaving OpenRouter as is', async () => {
    const user = await registerMember('chat-consent@example.com');
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    };
    const countRows = async () => {
      const ledger = (await db
        .prepare('SELECT COUNT(*) AS cnt FROM ai_credit_ledger WHERE user_id = ?')
        .get(user.id)) as { cnt: number };
      const net = (await db
        .prepare('SELECT COALESCE(SUM(delta), 0) AS net_delta FROM ai_credit_ledger WHERE user_id = ?')
        .get(user.id)) as { net_delta: number };
      const sessions = (await db
        .prepare('SELECT COUNT(*) AS cnt FROM closet_ai_sessions WHERE user_id = ?')
        .get(user.id)) as { cnt: number };
      return { ledger: Number(ledger.cnt), netDelta: Number(net.net_delta), sessions: Number(sessions.cnt) };
    };

    // 1. Before consent: both routes return 428 with 0 model calls, 0 debits, 0 session rows.
    modelCalls = 0;
    for (const route of ['/api/ai/closet-chat', '/api/ai/closet-chat/stream']) {
      const res = await originalFetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ closetKey: user.defaultCloset, message: '오늘 뭐 입을까?' }),
      });
      assert.equal(res.status, 428, `${route} must return 428 without consent`);
      assert.match(String(res.headers.get('cache-control') || ''), /no-store/);
      const body = (await res.json()) as { ok: boolean; code: string; error: string };
      assert.equal(body.ok, false);
      assert.equal(body.code, 'AI_CONSENT_REQUIRED');
      assert.equal(body.error, 'AI_CONSENT_REQUIRED');
    }
    assert.equal(modelCalls, 0);
    assert.deepEqual(await countRows(), { ledger: 0, netDelta: 0, sessions: 0 });

    // 2. Grant consent -> model called, credit debited, session persisted.
    await setConsent(user.token, true);
    modelCalls = 0;
    const okJson = await originalFetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ closetKey: user.defaultCloset, message: '오늘 출근 룩 추천해줘' }),
    });
    assert.equal(okJson.status, 200);
    assert.equal(modelCalls, 1);
    const afterGrantCounts = await countRows();
    assert.equal(afterGrantCounts.ledger, 1);
    assert.equal(afterGrantCounts.netDelta, -1);
    assert.equal(afterGrantCounts.sessions, 1);

    const okStream = await originalFetch(`${baseUrl}/api/ai/closet-chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ closetKey: user.defaultCloset, message: '주말 룩도 알려줘' }),
    });
    assert.equal(okStream.status, 200);
    await okStream.text();
    assert.equal(modelCalls, 2);
    const afterStreamCounts = await countRows();
    assert.equal(afterStreamCounts.ledger, 2);
    assert.equal(afterStreamCounts.netDelta, -2);
    assert.equal(afterStreamCounts.sessions, 2);

    // 3. Withdraw consent -> 2 requests each on same session return 428, 0 calls, no new debits or sessions.
    await setConsent(user.token, false);
    modelCalls = 0;
    for (let i = 0; i < 2; i += 1) {
      for (const route of ['/api/ai/closet-chat', '/api/ai/closet-chat/stream']) {
        const res = await originalFetch(`${baseUrl}${route}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ closetKey: user.defaultCloset, message: '철회 후 질문' }),
        });
        assert.equal(res.status, 428);
        assert.equal((await res.json()).code, 'AI_CONSENT_REQUIRED');
      }
    }
    assert.equal(modelCalls, 0);
    assert.deepEqual(await countRows(), afterStreamCounts);

    // 4. Member withdraws consent mid-request during credit debit -> credit refunded, 0 model calls, 0 new sessions.
    await setConsent(user.token, true);
    let withdrewOnce = false;
    const racingDb = {
      dialect: db.dialect,
      exec: (sql: string) => db.exec(sql),
      prepare: (sql: string) => db.prepare(sql),
      transaction: async <T>(work: (txDb: typeof db) => Promise<T>): Promise<T> => {
        const out = (await db.transaction(work)) as T;
        if (!withdrewOnce) {
          withdrewOnce = true;
          await db.prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?').run(user.id);
        }
        return out;
      },
    };
    modelCalls = 0;
    const raceOut = await runAlwaysOnClosetChat(racingDb, {
      user: { id: user.id, defaultCloset: user.defaultCloset, role: 'member' },
      closetKey: user.defaultCloset,
      message: '중간 철회 테스트',
    });
    assert.equal(withdrewOnce, true);
    assert.equal(raceOut.ok, false);
    assert.equal(raceOut.status, 428);
    assert.equal(raceOut.code, 'AI_CONSENT_REQUIRED');
    assert.equal(modelCalls, 0);
    const afterRaceCounts = await countRows();
    assert.equal(afterRaceCounts.netDelta, afterStreamCounts.netDelta);
    assert.equal(afterRaceCounts.sessions, afterStreamCounts.sessions);

    // 5. Member with own connected OpenRouter key is not gated by AI consent.
    const orUser = await registerMember('chat-openrouter@example.com');
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO user_ai_credentials (
          user_id, provider, encrypted_key_json, key_prefix, key_label, preferred_model, status, connected_at, updated_at
        ) VALUES (?, 'openrouter', ?, 'sk-or-v1-••••test', 'OpenRouter PKCE', 'openrouter/auto', 'connected', ?, ?)`
      )
      .run(
        orUser.id,
        encryptCredentialSecret('sk-or-v1-test-key-123456', process.env, `user:${orUser.id}:openrouter`),
        nowIso,
        nowIso
      );
    modelCalls = 0;
    openRouterCalls = 0;
    const orRes = await originalFetch(`${baseUrl}/api/ai/closet-chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${orUser.token}`,
      },
      body: JSON.stringify({ closetKey: orUser.defaultCloset, message: 'OpenRouter 테스트' }),
    });
    assert.equal(orRes.status, 200);
    assert.equal((await orRes.json()).providerUsed, 'openrouter_pkce');
    assert.equal(openRouterCalls, 1);
    assert.equal(modelCalls, 0);
  });

  it('gates all six garment ingest routes with 428 before model calls', async () => {
    const user = await registerMember('ingest-consent@example.com');
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    };
    const routes: Array<{ path: string; body: Record<string, unknown>; expectsModelCall: boolean }> = [
      {
        path: '/api/garments/vision-analyze',
        body: { front_image: VALID_PNG_URL, lang: 'ko' },
        expectsModelCall: true,
      },
      {
        path: '/api/garments/web-lookup',
        body: { brand: 'Atelier', product_code: 'AT-001', lang: 'ko' },
        expectsModelCall: true,
      },
      {
        path: '/api/garments/studio-cutout',
        body: { image_data: VALID_PNG_URL, category: 'top', side: 'front' },
        expectsModelCall: true,
      },
      {
        path: '/api/garments/tag-inspect',
        body: { detected_barcode: '8801234567890', lang: 'ko' },
        expectsModelCall: true,
      },
      {
        path: '/api/garments/url-ingest',
        body: { url: 'http://invalid.local/item', lang: 'ko' },
        expectsModelCall: false,
      },
      {
        path: '/api/garments/screenshot-ingest',
        body: { screenshots: [VALID_PNG_URL], lang: 'ko' },
        expectsModelCall: true,
      },
    ];

    // 1. Before consent: every route returns 428 and makes 0 model calls.
    modelCalls = 0;
    for (const r of routes) {
      const res = await originalFetch(`${baseUrl}${r.path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(r.body),
      });
      assert.equal(res.status, 428, `${r.path} must return 428 without consent`);
      assert.match(String(res.headers.get('cache-control') || ''), /no-store/);
      assert.equal((await res.json()).code, 'AI_CONSENT_REQUIRED');
    }
    assert.equal(modelCalls, 0);

    // 2. Grant consent -> routes pass the consent gate and invoke the model where reachable.
    await setConsent(user.token, true);
    for (const r of routes) {
      const callsBefore: number = modelCalls;
      const res = await originalFetch(`${baseUrl}${r.path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(r.body),
      });
      assert.notEqual(res.status, 428, `${r.path} must pass consent gate once granted`);
      if (r.expectsModelCall) {
        assert.ok(modelCalls > callsBefore, `${r.path} must call model once consent is granted`);
      }
    }

    // 3. Withdraw consent -> 2 requests per route with the same session return 428 and 0 calls.
    await setConsent(user.token, false);
    modelCalls = 0;
    for (let i = 0; i < 2; i += 1) {
      for (const r of routes) {
        const res = await originalFetch(`${baseUrl}${r.path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(r.body),
        });
        assert.equal(res.status, 428, `${r.path} must return 428 after withdrawal`);
        assert.equal((await res.json()).code, 'AI_CONSENT_REQUIRED');
      }
    }
    assert.equal(modelCalls, 0);
  });

  it('gates live capture verification (428) and leaves receipt photos unchecked (consent_missing)', async () => {
    const user = await registerMember('proof-consent@example.com');
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    };

    // --- Live capture verify ---
    const ch1 = await issueLiveChallenge(user.token);
    modelCalls = 0;
    const capNoConsent = await originalFetch(`${baseUrl}/api/capture-proof/verify`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        challengeId: ch1,
        frameADataUrl: LIVE_FRAME_A,
        frameBDataUrl: LIVE_FRAME_B,
        cameraMeta: { deviceLabel: 'Rear Camera', liveStream: true },
        motionDelta: 0.4,
      }),
    });
    assert.equal(capNoConsent.status, 428);
    assert.match(String(capNoConsent.headers.get('cache-control') || ''), /no-store/);
    assert.equal((await capNoConsent.json()).code, 'AI_CONSENT_REQUIRED');
    assert.equal(modelCalls, 0);

    await setConsent(user.token, true);
    modelCalls = 0;
    const capGranted = await originalFetch(`${baseUrl}/api/capture-proof/verify`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        challengeId: ch1,
        frameADataUrl: LIVE_FRAME_A,
        frameBDataUrl: LIVE_FRAME_B,
        cameraMeta: { deviceLabel: 'Rear Camera', liveStream: true },
        motionDelta: 0.4,
      }),
    });
    assert.equal(capGranted.status, 200);
    assert.equal(modelCalls, 1);

    await setConsent(user.token, false);
    modelCalls = 0;
    for (let i = 0; i < 2; i += 1) {
      const chNext = await issueLiveChallenge(user.token);
      const capWithdrawn = await originalFetch(`${baseUrl}/api/capture-proof/verify`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          challengeId: chNext,
          frameADataUrl: LIVE_FRAME_A,
          frameBDataUrl: LIVE_FRAME_B,
          cameraMeta: { deviceLabel: 'Rear Camera', liveStream: true },
          motionDelta: 0.4,
        }),
      });
      assert.equal(capWithdrawn.status, 428);
      assert.equal((await capWithdrawn.json()).code, 'AI_CONSENT_REQUIRED');
    }
    assert.equal(modelCalls, 0);

    // --- Receipt upload via POST /api/garments ---
    modelCalls = 0;
    const gNoConsentRes = await originalFetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        name: '영수증 미동의 코트',
        category: 'outer',
        subcategory: 'coat',
        receipt_image_data: VALID_PNG_URL,
      }),
    });
    assert.equal(gNoConsentRes.status, 201);
    const gNoConsentBody = (await gNoConsentRes.json()) as {
      inspectionMode?: string;
      aiSkippedReason?: string;
      garment: {
        receipt_image_url: string | null;
        receipt_verified_at: string | null;
        possession_verified: boolean;
        receipt_meta: { inspectionMode?: string; verified?: boolean; aiSkippedReason?: string };
      };
    };
    assert.equal(modelCalls, 0);
    assert.ok(gNoConsentBody.garment.receipt_image_url?.startsWith('/uploads/'));
    assert.equal(gNoConsentBody.garment.receipt_verified_at, null);
    assert.equal(gNoConsentBody.garment.possession_verified, false);
    assert.equal(gNoConsentBody.garment.receipt_meta.inspectionMode, 'consent_missing');
    assert.equal(gNoConsentBody.garment.receipt_meta.verified, false);
    assert.equal(gNoConsentBody.garment.receipt_meta.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(gNoConsentBody.inspectionMode, 'consent_missing');
    assert.equal(gNoConsentBody.aiSkippedReason, 'AI_CONSENT_REQUIRED');

    await setConsent(user.token, true);
    modelCalls = 0;
    const gGrantedRes = await originalFetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        closet_owner: user.defaultCloset,
        name: '영수증 동의 코트',
        category: 'outer',
        subcategory: 'coat',
        receipt_image_data: VALID_PNG_URL,
      }),
    });
    assert.equal(gGrantedRes.status, 201);
    const gGrantedBody = (await gGrantedRes.json()) as {
      garment: { receipt_verified_at: string | null; receipt_meta: { inspectionMode?: string } };
    };
    assert.equal(modelCalls, 1);
    assert.ok(gGrantedBody.garment.receipt_verified_at);
    assert.equal(gGrantedBody.garment.receipt_meta.inspectionMode, 'gemini_vision');

    await setConsent(user.token, false);
    modelCalls = 0;
    for (let i = 0; i < 2; i += 1) {
      const gWithdrawnRes = await originalFetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          closet_owner: user.defaultCloset,
          name: `영수증 철회 코트 ${i}`,
          category: 'outer',
          subcategory: 'coat',
          receipt_image_data: VALID_PNG_URL,
        }),
      });
      assert.equal(gWithdrawnRes.status, 201);
      const gWithdrawnBody = (await gWithdrawnRes.json()) as {
        garment: {
          receipt_image_url: string | null;
          receipt_verified_at: string | null;
          possession_verified: boolean;
          receipt_meta: { inspectionMode?: string; verified?: boolean };
        };
      };
      assert.ok(gWithdrawnBody.garment.receipt_image_url?.startsWith('/uploads/'));
      assert.equal(gWithdrawnBody.garment.receipt_verified_at, null);
      assert.equal(gWithdrawnBody.garment.possession_verified, false);
      assert.equal(gWithdrawnBody.garment.receipt_meta.inspectionMode, 'consent_missing');
      assert.equal(gWithdrawnBody.garment.receipt_meta.verified, false);
    }
    assert.equal(modelCalls, 0);

    // --- Receipt upload via POST /api/garments/:id/promote-to-closet ---
    const createWish = async (name: string): Promise<number> => {
      const res = await originalFetch(`${baseUrl}/api/garments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          closet_owner: user.wishlistClosetKey,
          name,
          category: 'top',
          subcategory: 'knit',
        }),
      });
      assert.equal(res.status, 201);
      const body = (await res.json()) as { garment: { id: number } };
      return body.garment.id;
    };

    const wishNoConsent = await createWish('위시 미동의 니트');
    modelCalls = 0;
    const promoNoConsentRes = await originalFetch(
      `${baseUrl}/api/garments/${wishNoConsent}/promote-to-closet`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          targetClosetKey: user.defaultCloset,
          receipt_image_data: VALID_PNG_URL,
        }),
      }
    );
    assert.equal(promoNoConsentRes.status, 200);
    const promoNoConsentBody = (await promoNoConsentRes.json()) as {
      inspectionMode?: string;
      aiSkippedReason?: string;
      garment: {
        receipt_image_url: string | null;
        receipt_verified_at: string | null;
        possession_verified: boolean;
        receipt_meta: { inspectionMode?: string; verified?: boolean; aiSkippedReason?: string };
      };
    };
    assert.equal(modelCalls, 0);
    assert.ok(promoNoConsentBody.garment.receipt_image_url?.startsWith('/uploads/'));
    assert.equal(promoNoConsentBody.garment.receipt_verified_at, null);
    assert.equal(promoNoConsentBody.garment.possession_verified, false);
    assert.equal(promoNoConsentBody.garment.receipt_meta.inspectionMode, 'consent_missing');
    assert.equal(promoNoConsentBody.garment.receipt_meta.verified, false);
    assert.equal(promoNoConsentBody.garment.receipt_meta.aiSkippedReason, 'AI_CONSENT_REQUIRED');
    assert.equal(promoNoConsentBody.inspectionMode, 'consent_missing');
    assert.equal(promoNoConsentBody.aiSkippedReason, 'AI_CONSENT_REQUIRED');

    await setConsent(user.token, true);
    const wishGranted = await createWish('위시 동의 니트');
    modelCalls = 0;
    const promoGrantedRes = await originalFetch(
      `${baseUrl}/api/garments/${wishGranted}/promote-to-closet`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          targetClosetKey: user.defaultCloset,
          receipt_image_data: VALID_PNG_URL,
        }),
      }
    );
    assert.equal(promoGrantedRes.status, 200);
    const promoGrantedBody = (await promoGrantedRes.json()) as {
      receiptCheck?: string;
      garment: {
        receipt_verified_at: string | null;
        ownership_proof_method: string;
        receipt_meta: { inspectionMode?: string };
      };
    };
    assert.equal(modelCalls, 1);
    assert.ok(promoGrantedBody.garment.receipt_verified_at);
    assert.equal(promoGrantedBody.garment.ownership_proof_method, 'receipt');
    assert.equal(promoGrantedBody.receiptCheck, 'checked');
    assert.equal(promoGrantedBody.garment.receipt_meta.inspectionMode, 'gemini_vision');

    await setConsent(user.token, false);
    modelCalls = 0;
    for (let i = 0; i < 2; i += 1) {
      const wishWithdrawn = await createWish(`위시 철회 니트 ${i}`);
      const promoWithdrawnRes = await originalFetch(
        `${baseUrl}/api/garments/${wishWithdrawn}/promote-to-closet`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            targetClosetKey: user.defaultCloset,
            receipt_image_data: VALID_PNG_URL,
          }),
        }
      );
      assert.equal(promoWithdrawnRes.status, 200);
      const promoWithdrawnBody = (await promoWithdrawnRes.json()) as {
        garment: {
          receipt_image_url: string | null;
          receipt_verified_at: string | null;
          possession_verified: boolean;
          receipt_meta: { inspectionMode?: string; verified?: boolean };
        };
      };
      assert.ok(promoWithdrawnBody.garment.receipt_image_url?.startsWith('/uploads/'));
      assert.equal(promoWithdrawnBody.garment.receipt_verified_at, null);
      assert.equal(promoWithdrawnBody.garment.possession_verified, false);
      assert.equal(promoWithdrawnBody.garment.receipt_meta.inspectionMode, 'consent_missing');
      assert.equal(promoWithdrawnBody.garment.receipt_meta.verified, false);
    }
    assert.equal(modelCalls, 0);
  });

  it('cbt feedback batch and single feeds attach live aiProcessingConsent (false for guests)', async () => {
    const user = await registerMember('consent-feedback@example.com');
    const batchHeaders = { Authorization: `Bearer ${process.env.CBT_BATCH_API_TOKEN}` };

    const guestSubmit = await originalFetch(`${baseUrl}/api/cbt/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'bug',
        message: '비회원 화면에서 버튼이 겹쳐 보입니다.',
        route: '/closet',
      }),
    });
    assert.equal(guestSubmit.status, 201);
    const guestId = ((await guestSubmit.json()) as { id: number }).id;

    const memberSubmit = await originalFetch(`${baseUrl}/api/cbt/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({
        category: 'bug',
        message: '회원 화면에서 여백이 깨져 보입니다.',
        route: '/closet',
      }),
    });
    assert.equal(memberSubmit.status, 201);
    const memberId = ((await memberSubmit.json()) as { id: number }).id;

    const checkConsent = async (expectedMember: boolean) => {
      const batchRes = await originalFetch(`${baseUrl}/api/admin/cbt-feedback/batch`, {
        headers: batchHeaders,
      });
      assert.equal(batchRes.status, 200);
      const batchBody = (await batchRes.json()) as {
        reports: Array<{ id: number; aiProcessingConsent?: boolean }>;
      };
      const guestRow = batchBody.reports.find((r) => r.id === guestId);
      const memberRow = batchBody.reports.find((r) => r.id === memberId);
      assert.equal(guestRow?.aiProcessingConsent, false);
      assert.equal(memberRow?.aiProcessingConsent, expectedMember);

      const singleGuest = await originalFetch(`${baseUrl}/api/admin/cbt-feedback/${guestId}`, {
        headers: batchHeaders,
      });
      assert.equal(singleGuest.status, 200);
      assert.equal(
        ((await singleGuest.json()) as { report: { aiProcessingConsent?: boolean } }).report
          .aiProcessingConsent,
        false
      );

      const singleMember = await originalFetch(`${baseUrl}/api/admin/cbt-feedback/${memberId}`, {
        headers: batchHeaders,
      });
      assert.equal(singleMember.status, 200);
      assert.equal(
        ((await singleMember.json()) as { report: { aiProcessingConsent?: boolean } }).report
          .aiProcessingConsent,
        expectedMember
      );
    };

    await checkConsent(false);
    await setConsent(user.token, true);
    await checkConsent(true);
    await setConsent(user.token, false);
    await checkConsent(false);
  });
});
