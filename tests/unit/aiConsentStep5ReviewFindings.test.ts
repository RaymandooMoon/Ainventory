import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { formatExcludedGarmentsNote } from '../../src/components/common/aiConsentCopy.ts';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-ai-consent-step5-'));
const TEST_ENC_KEY = crypto.randomBytes(32).toString('hex');
const TEST_ENV = {
  NODE_ENV: 'development',
  GEMINI_API_KEY: 'fake-step5-gemini-key',
  AI_CREDENTIAL_ENCRYPTION_KEY: TEST_ENC_KEY,
};

const [
  consentMod,
  credMod,
  closetChatMod,
  directorMod,
  adapterMod,
  triageMod,
  devRunnerMod,
] = await Promise.all([
  import('../../server/aiProcessingConsent.js'),
  import('../../server/aiCredentialService.js'),
  import('../../server/closetAiChatService.js'),
  import('../../server/dailyOutfitDirectorService.js'),
  import('../../server/dbAdapter.js'),
  import('../../scripts/cbt-triage-batch.mjs'),
  import('../../scripts/cbt-approved-dev-runner.mjs'),
]);

const {
  parseConsentUserId,
  getConsentedUserIdSet,
  filterGarmentsByOwnerConsent,
} = consentMod;
const { encryptCredentialSecret, ensureAiCredentialTables } = credMod;
const { runAlwaysOnClosetChat } = closetChatMod;
const { curateDailyOutfitsWithDirector } = directorMod;
const { createDatabaseAdapter } = adapterMod;
const { runTriageBatch } = triageMod;
const { runApprovedDevPipeline } = devRunnerMod;

const closers: Array<() => void> = [];
after(() => {
  for (const close of closers) close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

async function freshDb(name: string) {
  const { db, closeAndFlush } = await createDatabaseAdapter({
    dbPath: path.join(tmpRoot, `${name}.db`),
  });
  closers.push(closeAndFlush);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      ai_processing_consent_at TEXT DEFAULT NULL
    );
    CREATE TABLE IF NOT EXISTS closets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_key TEXT UNIQUE NOT NULL,
      closet_type TEXT NOT NULL DEFAULT 'personal',
      name TEXT NOT NULL DEFAULT 'Closet',
      created_by_user_id INTEGER DEFAULT NULL
    );
    CREATE TABLE IF NOT EXISTS garments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      closet_owner TEXT NOT NULL,
      owner_user_id INTEGER DEFAULT NULL,
      name TEXT NOT NULL,
      brand TEXT DEFAULT '',
      category TEXT DEFAULT 'top',
      subcategory TEXT DEFAULT '',
      color_name TEXT DEFAULT 'black',
      fabric TEXT DEFAULT 'cotton',
      seasons TEXT DEFAULT 'all',
      wear_count INTEGER DEFAULT 0,
      price INTEGER DEFAULT 50000,
      status TEXT DEFAULT 'active',
      is_favorite INTEGER DEFAULT 0,
      possession_verified INTEGER DEFAULT 0
    );
  `);
  await ensureAiCredentialTables(db);
  return db;
}

function spyDbBatchUserQueries(db: any) {
  const queries: string[] = [];
  const wrapped = {
    exec: (sql: string) => db.exec(sql),
    transaction: typeof db.transaction === 'function' ? db.transaction.bind(db) : undefined,
    prepare: (sql: string) => {
      if (sql.includes('FROM users WHERE id IN (')) {
        queries.push(sql);
      }
      return db.prepare(sql);
    },
  };
  return { db: wrapped, queries };
}

async function seedOpenRouterKey(db: any, userId: number, rawKey = 'sk-or-v1-test-member-key') {
  const encrypted = encryptCredentialSecret(rawKey, TEST_ENV, `user:${userId}:openrouter`);
  await db
    .prepare(
      `INSERT OR REPLACE INTO user_ai_credentials (
        user_id, provider, encrypted_key_json, key_prefix, key_label, preferred_model, status
      ) VALUES (?, 'openrouter', ?, 'sk-or-v1...', 'Test', 'openrouter/auto', 'connected')`
    )
    .run(userId, encrypted);
}

describe('STEP 5 — consent helper batch queries', () => {
  it('parses strict positive integer IDs and checks live consent in one query', async () => {
    assert.equal(parseConsentUserId(42), 42);
    assert.equal(parseConsentUserId('42'), 42);
    assert.equal(parseConsentUserId('0'), 0);
    assert.equal(parseConsentUserId('-5'), 0);
    assert.equal(parseConsentUserId('42abc'), 0);
    assert.equal(parseConsentUserId(null), 0);

    const rawDb = await freshDb('batch-helper');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?)')
      .run(1, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?)')
      .run(2, null);
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?)')
      .run(3, '2026-12-26T01:00:00.000Z');

    const { db, queries } = spyDbBatchUserQueries(rawDb);
    const set = await getConsentedUserIdSet(db, ['1', 2, '3', '1', 'guest', null]);
    assert.equal(queries.length, 1);
    assert.equal(set.has(1), true);
    assert.equal(set.has(2), false);
    assert.equal(set.has(3), true);

    const failingDb = {
      prepare: () => ({
        all: async () => {
          throw new Error('db unavailable');
        },
      }),
    };
    const emptyOnError = await getConsentedUserIdSet(failingDb, [1, 3]);
    assert.equal(emptyOnError.size, 0);
  });

  it('treats empty owner_user_id as the closet creator and fails closed on unowned shared items', async () => {
    const rawDb = await freshDb('filter-helper');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?), (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z', 20, null, 30, null);
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_team', 'shared', 'Team', 30);

    const { db, queries } = spyDbBatchUserQueries(rawDb);
    const res = await filterGarmentsByOwnerConsent(db, {
      requesterUserId: 10,
      closetKey: 'shared_team',
      garments: [
        { id: 1, owner_user_id: 10, name: 'Mine' },
        { id: 2, owner_user_id: 20, name: 'OtherNoConsent' },
        { id: 3, owner_user_id: null, name: 'CreatorNoConsent' },
      ],
    });
    assert.equal(queries.length, 1);
    assert.deepEqual(
      res.allowed.map((g: { id?: number }) => g.id),
      [1]
    );
    assert.equal(res.excludedCount, 2);
  });
});

describe('STEP 5 — feedback triage scripts respect report.aiProcessingConsent', () => {
  it('cbt-triage-batch skips Gemini when consent is missing or false, and calls Gemini when true', async () => {
    const fixturePath = path.join(tmpRoot, 'triage-fixture.json');
    fs.writeFileSync(
      fixturePath,
      JSON.stringify({
        sinceIso: '2026-12-25T00:00:00.000Z',
        reports: [
          { id: 101, message: '제보자A 버튼 겹침', route: '/closet', deviceInfo: 'iOS' },
          { id: 102, message: '제보자B 여백 깨짐', route: '/closet', deviceInfo: 'Android', aiProcessingConsent: false },
          { id: 103, message: '색상 라벨 오타', route: '/closet', deviceInfo: 'iOS', aiProcessingConsent: true },
        ],
      })
    );

    const geminiBodies: string[] = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        geminiBodies.push(String(init?.body || ''));
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        bucket: 'founder_required',
                        summaryKo: '테스트 분류입니다.',
                        recommendationKo: '확인해 주세요.',
                        confidence: 0.9,
                        suspectedFiles: ['src/utils/i18n.ts'],
                        improvementPlan: {
                          rootCauseKo: '라벨 확인 필요',
                          proposedFixKo: '문구 수정',
                          implementationSteps: ['문구 수정'],
                          targetFiles: ['src/utils/i18n.ts'],
                          deployImpactKo: '프론트엔드',
                          riskLevel: 'low',
                        },
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const result = await runTriageBatch({
      fixturePath,
      dryRun: false,
      geminiApiKey: 'fake-triage-key',
      apiBaseUrl: 'https://example.test',
      batchApiToken: 'tok',
      githubToken: '',
      enableAutoPr: false,
      fetchImpl: fetchImpl as typeof fetch,
    });

    assert.equal(result.processedReportIds.length, 3);
    assert.equal(geminiBodies.length, 1);
    assert.ok(geminiBodies[0].includes('색상 라벨 오타'));
    assert.ok(!geminiBodies[0].includes('제보자A 버튼 겹침'));
    assert.ok(!geminiBodies[0].includes('제보자B 여백 깨짐'));
  });

  it('cbt-approved-dev-runner refuses with AI_CONSENT_REQUIRED and makes zero Gemini calls', async () => {
    let geminiCalls = 0;
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('generativelanguage.googleapis.com')) geminiCalls += 1;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const out = await runApprovedDevPipeline({
      dryRun: true,
      report: {
        id: 201,
        message: '버튼 겹침',
        approvalStatus: 'approved',
        aiProcessingConsent: false,
      },
      geminiApiKey: 'fake-dev-key',
      apiBaseUrl: 'https://example.test',
      batchApiToken: 'tok',
      fetchImpl: fetchImpl as typeof fetch,
    });

    assert.equal(out.ok, false);
    assert.equal(out.status, 'failed');
    assert.equal(out.publicReason, 'AI_CONSENT_REQUIRED');
    assert.equal(geminiCalls, 0);
  });
});

describe('STEP 5 — shared closet consent filtering and own OpenRouter route', () => {
  it('excludes garments of unconsented co-members and creator in closet chat with one owners query', async () => {
    const rawDb = await freshDb('shared-closet-chat');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?), (?, ?), (?, ?)')
      .run(
        10,
        '2026-12-26T00:00:00.000Z',
        20,
        null,
        30,
        null,
        40,
        '2026-12-26T00:00:00.000Z'
      );
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_pair', 'shared', 'Shared', 30);
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_pair', 10, 'MY_OWN_JACKET', 'outer');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_pair', 20, 'SECRET_NO_CONSENT_COAT', 'outer');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_pair', null, 'CREATOR_NULL_OWNER_SHIRT', 'top');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_pair', 40, 'CONSENTED_PARTNER_PANTS', 'bottom');

    const { db, queries } = spyDbBatchUserQueries(rawDb);
    let sentPrompt = '';
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('generativelanguage.googleapis.com')) {
        sentPrompt = String(init?.body || '');
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'MY_OWN_JACKET [#1] 추천드려요.' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await runAlwaysOnClosetChat(db, {
      user: { id: 10, role: 'member', subscriptionTier: 'free', defaultCloset: 'shared_pair' },
      closetKey: 'shared_pair',
      message: '오늘 뭐 입지?',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, true);
    const okRes = res as { ok: boolean; excludedGarmentCount?: number };
    assert.equal(okRes.excludedGarmentCount, 2);
    assert.equal(queries.length, 1);
    assert.ok(sentPrompt.includes('MY_OWN_JACKET'));
    assert.ok(sentPrompt.includes('CONSENTED_PARTNER_PANTS'));
    assert.ok(!sentPrompt.includes('SECRET_NO_CONSENT_COAT'));
    assert.ok(!sentPrompt.includes('CREATOR_NULL_OWNER_SHIRT'));
  });

  it('keeps own OpenRouter working without AI consent in both closet chat and daily look', async () => {
    const rawDb = await freshDb('openrouter-no-consent');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?)')
      .run(50, null);
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('user_50', 'personal', 'Mine', 50);
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('user_50', 50, 'OR_TEST_COAT', 'outer');
    await seedOpenRouterKey(rawDb, 50);

    let openRouterCalls = 0;
    let geminiCalls = 0;
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        openRouterCalls += 1;
        return new Response(
          JSON.stringify({
            model: 'openrouter/auto',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    look1: [{ candidateId: 'C1', titleKo: '코트 룩', titleEn: 'Coat look' }],
                    look2: [],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) geminiCalls += 1;
      throw new Error(`Unexpected URL: ${url}`);
    };

    const chatRes = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 50, role: 'member', subscriptionTier: 'free', defaultCloset: 'user_50' },
      closetKey: 'user_50',
      message: '오늘 코디 알려줘',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.equal(chatRes.ok, true);
    const okChatRes = chatRes as { ok: boolean; providerUsed?: string; excludedGarmentCount?: number };
    assert.equal(okChatRes.providerUsed, 'openrouter_pkce');
    assert.equal(okChatRes.excludedGarmentCount, 0);

    const directorRes = await curateDailyOutfitsWithDirector({
      db: rawDb,
      userId: 50,
      closetOwner: 'user_50',
      targetDate: '2026-12-26',
      look1Candidates: [
        {
          candidateId: 'C1',
          ensembleScore: 90,
          loadoutBySlot: { outer: { id: 1, name: 'OR_TEST_COAT', owner_user_id: 50 } },
        },
      ],
      look2Candidates: [],
      garments: [{ id: 1, name: 'OR_TEST_COAT', owner_user_id: 50 }],
      enforceAiConsent: true,
      allowLiveLlm: true,
      allowLiveInTest: true,
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.equal(directorRes.directorMeta.providerUsed, 'openrouter_director');
    assert.equal(
      (directorRes.directorMeta as { aiSkippedReason?: string }).aiSkippedReason,
      undefined
    );
    assert.equal(openRouterCalls, 2);
    assert.equal(geminiCalls, 0);
  });

  it('uses rule-based daily look with AI_CONSENT_REQUIRED when a candidate includes an unconsented owner', async () => {
    const rawDb = await freshDb('shared-daily-look');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(60, '2026-12-26T00:00:00.000Z', 70, null);
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_daily', 'shared', 'Shared Daily', 70);

    const { db, queries } = spyDbBatchUserQueries(rawDb);
    let geminiCalls = 0;
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('generativelanguage.googleapis.com')) geminiCalls += 1;
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await curateDailyOutfitsWithDirector({
      db,
      userId: 60,
      closetOwner: 'shared_daily',
      targetDate: '2026-12-26',
      look1Candidates: [
        {
          candidateId: 'C1',
          ensembleScore: 88,
          loadoutBySlot: {
            outer: { id: 1, name: 'My Coat', owner_user_id: 60 },
            top: { id: 2, name: 'Creator Shirt', owner_user_id: null },
          },
        },
      ],
      look2Candidates: [],
      garments: [
        { id: 1, name: 'My Coat', owner_user_id: 60 },
        { id: 2, name: 'Creator Shirt', owner_user_id: null },
      ],
      enforceAiConsent: true,
      allowLiveLlm: true,
      allowLiveInTest: true,
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.directorMeta.directorUsed, false);
    assert.equal(
      (res.directorMeta as { aiSkippedReason?: string }).aiSkippedReason,
      'AI_CONSENT_REQUIRED'
    );
    assert.equal(queries.length, 1);
    assert.equal(geminiCalls, 0);
  });

  it('formats excluded shared-closet garment notice neutrally in KO and EN', () => {
    assert.equal(formatExcludedGarmentsNote(0, 'ko'), '');
    assert.equal(formatExcludedGarmentsNote(undefined, 'en'), '');
    const ko = formatExcludedGarmentsNote(2, 'ko');
    assert.equal(ko, '공유 옷장에서 다른 회원의 옷 2벌은 빼고 답했어요.');
    assert.ok(!ko.includes('동의'));
    const enOne = formatExcludedGarmentsNote(1, 'en');
    assert.equal(enOne, 'Left out 1 item of other members in this shared closet.');
    assert.ok(!/consent/i.test(enOne));
  });

  it('keeps wardrobeInsightsRoutes OpenRouter bypass and bodyShapeShort consent gate wired', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'server/routes/wardrobeInsightsRoutes.js'),
      'utf8'
    );
    assert.match(src, /decryptUserOpenRouterKey/);
    assert.match(src, /allowLiveLlm:\s*Boolean\(\(hasAiConsent \|\| hasOpenRouterKey\) && directorRate\?\.allowed\)/);
    assert.match(src, /bodyShapeShort:\s*hasAiConsent \? plan\.bodyMetrics\?\.shapeShortKo \|\| '' : ''/);
  });
});
