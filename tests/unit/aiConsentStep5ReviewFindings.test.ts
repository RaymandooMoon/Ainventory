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
  GEMINI_API_KEY: 'YOUR_STEP5_KEY',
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
const {
  checkLiveReportAiConsent,
  classifyFeedbackWithGemini,
  runTriageBatch,
} = triageMod;
const { runApprovedDevPipeline } = devRunnerMod;

const closers: Array<() => void> = [];
after(() => {
  for (const close of closers) close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// A member who may read their closets; the live check reads this from the database.
const MEMBER_READ_SQL = `
  CREATE TABLE IF NOT EXISTS role_permissions (role_code TEXT NOT NULL, permission_code TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS user_permission_overrides (user_id INTEGER, permission_code TEXT, effect TEXT);
  INSERT INTO role_permissions VALUES ('member', 'closet:read_own');
`;

async function freshDb(name: string) {
  const { db, closeAndFlush } = await createDatabaseAdapter({
    dbPath: path.join(tmpRoot, `${name}.db`),
  });
  closers.push(closeAndFlush);
  await db.exec(MEMBER_READ_SQL);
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
    CREATE TABLE IF NOT EXISTS closet_members (
      closet_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'owner',
      PRIMARY KEY (closet_id, user_id)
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
      geminiApiKey: 'YOUR_TRIAGE_KEY',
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
      geminiApiKey: 'YOUR_DEV_KEY',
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
    // Ownerless item in a shared closet is excluded without needing a creator user lookup.
    assert.equal(queries.length, 0);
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

describe('STEP CO6 — per-call live checks, history stripping, OpenRouter isolation, positive personal proof', () => {
  it('checkLiveReportAiConsent fails closed on odd values, HTTP errors, and thrown errors', async () => {
    const oddValues: unknown[] = ['yes', 1, null, undefined, false, {}];
    for (const val of oddValues) {
      const ok = await checkLiveReportAiConsent({
        report: { id: 9 },
        apiBaseUrl: 'https://example.test',
        batchApiToken: 'tok',
        fetchImpl: (async () =>
          new Response(JSON.stringify({ report: { id: 9, aiProcessingConsent: val } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch,
      });
      assert.equal(ok, false);
    }

    const httpFail = await checkLiveReportAiConsent({
      report: { id: 9 },
      apiBaseUrl: 'https://example.test',
      batchApiToken: 'tok',
      fetchImpl: (async () => new Response('err', { status: 500 })) as typeof fetch,
    });
    assert.equal(httpFail, false);

    const threw = await checkLiveReportAiConsent({
      report: { id: 9 },
      apiBaseUrl: 'https://example.test',
      batchApiToken: 'tok',
      fetchImpl: (async () => {
        throw new Error('network down');
      }) as typeof fetch,
    });
    assert.equal(threw, false);

    const strictlyTrue = await checkLiveReportAiConsent({
      report: { id: 9 },
      apiBaseUrl: 'https://example.test',
      batchApiToken: 'tok',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ report: { id: 9, aiProcessingConsent: true } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    assert.equal(strictlyTrue, true);
  });

  it('re-checks consent between two reports and between triage and auto-fix plan', async () => {
    let report301Consent = true;
    let report302Consent = true;
    const geminiPrompts: string[] = [];

    const makeTriageResp = (bucket: 'founder_required' | 'agent_auto') =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      bucket,
                      summaryKo: '테스트 분류입니다.',
                      recommendationKo: '확인해 주세요.',
                      confidence: 0.9,
                      suspectedFiles: ['src/utils/i18n.ts'],
                      improvementPlan: {
                        rootCauseKo: '문구 확인',
                        proposedFixKo: '문구 수정',
                        implementationSteps: ['수정'],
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

    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/admin/cbt-feedback/batch')) {
        return new Response(
          JSON.stringify({
            sinceIso: '2026-12-25T00:00:00.000Z',
            reports: [
              { id: 301, message: 'FIRST_REPORT_BUG', route: '/closet', aiProcessingConsent: true },
              { id: 302, message: 'SECOND_REPORT_BUG', route: '/closet', aiProcessingConsent: true },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/admin/cbt-feedback/301')) {
        return new Response(
          JSON.stringify({ report: { id: 301, aiProcessingConsent: report301Consent } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/admin/cbt-feedback/302')) {
        return new Response(
          JSON.stringify({ report: { id: 302, aiProcessingConsent: report302Consent } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        const body = String(init?.body || '');
        geminiPrompts.push(body);
        if (body.includes('FIRST_REPORT_BUG')) {
          // Withdraw consent for BOTH #301 (before auto-fix plan) and #302 (before next report triage).
          report301Consent = false;
          report302Consent = false;
        }
        return makeTriageResp('agent_auto');
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const result = await runTriageBatch({
      dryRun: false,
      geminiApiKey: 'YOUR_KEY',
      apiBaseUrl: 'https://example.test',
      batchApiToken: 'tok',
      githubToken: 'gh-tok',
      githubRepository: 'owner/repo',
      enableAutoPr: true,
      fetchImpl: fetchImpl as typeof fetch,
    });

    assert.equal(result.processedReportIds.length, 2);
    assert.equal(geminiPrompts.length, 1);
    assert.ok(geminiPrompts[0].includes('FIRST_REPORT_BUG'));
    assert.ok(!geminiPrompts[0].includes('SECOND_REPORT_BUG'));
    assert.ok(!geminiPrompts[0].includes('candidate_files'));
  });

  it('stops classifyFeedbackWithGemini retry when consent is withdrawn after model failure', async () => {
    let consent = true;
    let geminiCalls = 0;
    const out = await classifyFeedbackWithGemini(
      { id: 309, message: 'RETRY_TEST_REPORT', route: '/closet' },
      'YOUR_KEY',
      {
        confirmAiConsent: async () => consent,
        fetchImpl: (async () => {
          geminiCalls += 1;
          consent = false;
          return new Response('err', { status: 500 });
        }) as typeof fetch,
      }
    );
    assert.equal(geminiCalls, 1);
    assert.equal(out.fallbackReason, 'ai_consent_withdrawn');
  });

  it('stops cbt-approved-dev-runner before patch generation when consent is withdrawn after discovery', async () => {
    let consentChecks = 0;
    let geminiCalls = 0;
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/admin/cbt-feedback/401')) {
        consentChecks += 1;
        // Allow initial check (1) and discoverTargetFiles (2), then withdraw before patch (3).
        return new Response(
          JSON.stringify({ report: { id: 401, aiProcessingConsent: consentChecks <= 2 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        geminiCalls += 1;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ files: ['src/components/common/aiConsentCopy.ts'] }) }],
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

    const out = await runApprovedDevPipeline({
      dryRun: true,
      report: {
        id: 401,
        message: '버튼 겹침',
        approvalStatus: 'approved',
        aiProcessingConsent: true,
      },
      geminiApiKey: 'YOUR_DEV_KEY',
      apiBaseUrl: 'https://example.test',
      batchApiToken: 'tok',
      fetchImpl: fetchImpl as typeof fetch,
    });

    assert.equal(out.ok, false);
    assert.equal(out.status, 'failed');
    assert.equal(out.publicReason, 'AI_CONSENT_REQUIRED');
    assert.equal(geminiCalls, 1);
    assert.ok(consentChecks >= 3);
  });

  it('drops chat history when garments are excluded and re-checks owners before managed retry', async () => {
    const rawDb = await freshDb('co6-chat-history-retry');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z', 20, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_retry', 'shared', 'Shared Retry', 10);
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_retry', 10, 'CALLER_COAT', 'outer');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_retry', 20, 'PARTNER_WITHDRAWN_KNIT', 'top');

    const sentBodies: string[] = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.includes('generativelanguage.googleapis.com')) {
        throw new Error(`Unexpected URL: ${url}`);
      }
      sentBodies.push(String(init?.body || ''));
      if (sentBodies.length === 1) {
        // Partner withdraws right before managed Gemini retries on the fallback model.
        await rawDb
          .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
          .run(20);
        return new Response('upstream failure', { status: 500 });
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'CALLER_COAT [#1] 추천해요.' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 10, role: 'member', subscriptionTier: 'free', defaultCloset: 'shared_retry' },
      closetKey: 'shared_retry',
      message: '오늘 뭐 입지?',
      history: [{ role: 'assistant', content: 'HISTORY_PARTNER_GARMENT_NOTE' }],
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, true);
    assert.equal((res as { excludedGarmentCount?: number }).excludedGarmentCount, 1);
    assert.equal(sentBodies.length, 2);
    assert.ok(sentBodies[0].includes('PARTNER_WITHDRAWN_KNIT'));
    assert.ok(!sentBodies[0].includes('HISTORY_PARTNER_GARMENT_NOTE'));
    assert.ok(!sentBodies[1].includes('PARTNER_WITHDRAWN_KNIT'));
    assert.ok(!sentBodies[1].includes('HISTORY_PARTNER_GARMENT_NOTE'));
    assert.ok(sentBodies[1].includes('CALLER_COAT'));
  });

  it('excludes unconsented co-member garments and history on own OpenRouter in chat and daily look', async () => {
    const rawDb = await freshDb('co6-openrouter-shared');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(51, null, 52, null);
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_or', 'shared', 'Shared OR', 51);
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_or', 51, 'OR_MINE_JACKET', 'outer');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_or', 52, 'OR_OTHER_SECRET_SHIRT', 'top');
    await seedOpenRouterKey(rawDb, 51);

    let openRouterBody = '';
    let openRouterCalls = 0;
    let geminiCalls = 0;
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        openRouterCalls += 1;
        openRouterBody = String(init?.body || '');
        return new Response(
          JSON.stringify({
            model: 'openrouter/auto',
            choices: [{ message: { content: 'OR_MINE_JACKET [#1] 추천드려요.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) geminiCalls += 1;
      throw new Error(`Unexpected URL: ${url}`);
    };

    const chatRes = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 51, role: 'member', subscriptionTier: 'free', defaultCloset: 'shared_or' },
      closetKey: 'shared_or',
      message: '오늘 뭐 입지?',
      history: [{ role: 'assistant', content: 'HISTORY_SECRET_OR_TURN' }],
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.equal(chatRes.ok, true);
    assert.equal((chatRes as { providerUsed?: string }).providerUsed, 'openrouter_pkce');
    assert.equal((chatRes as { excludedGarmentCount?: number }).excludedGarmentCount, 1);
    assert.ok(openRouterBody.includes('OR_MINE_JACKET'));
    assert.ok(!openRouterBody.includes('OR_OTHER_SECRET_SHIRT'));
    assert.ok(!openRouterBody.includes('HISTORY_SECRET_OR_TURN'));
    assert.equal(openRouterCalls, 1);
    assert.equal(geminiCalls, 0);

    openRouterCalls = 0;
    const directorRes = await curateDailyOutfitsWithDirector({
      db: rawDb,
      userId: 51,
      closetOwner: 'shared_or',
      targetDate: '2026-12-26',
      look1Candidates: [
        {
          candidateId: 'C1',
          ensembleScore: 92,
          loadoutBySlot: {
            outer: { id: 1, name: 'OR_MINE_JACKET', owner_user_id: 51 },
            top: { id: 2, name: 'OR_OTHER_SECRET_SHIRT', owner_user_id: 52 },
          },
        },
      ],
      look2Candidates: [],
      garments: [
        { id: 1, name: 'OR_MINE_JACKET', owner_user_id: 51 },
        { id: 2, name: 'OR_OTHER_SECRET_SHIRT', owner_user_id: 52 },
      ],
      enforceAiConsent: true,
      allowLiveLlm: true,
      allowLiveInTest: true,
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.equal(directorRes.directorMeta.directorUsed, false);
    assert.equal(
      (directorRes.directorMeta as { aiSkippedReason?: string }).aiSkippedReason,
      'AI_CONSENT_REQUIRED'
    );
    assert.equal(openRouterCalls, 0);
    assert.equal(geminiCalls, 0);
  });

  it('allows ownerless garments only with positive proof of a personal solo closet', async () => {
    const rawDb = await freshDb('co6-ownerless-proof');
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('solo_p', 'personal', 'Solo', 100);
    const soloRow = await rawDb.prepare('SELECT id FROM closets WHERE closet_key = ?').get('solo_p');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?)')
      .run(soloRow.id, 100, 'owner');

    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('promoted_p', 'personal', 'Promoted', 100);
    const promotedRow = await rawDb
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get('promoted_p');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)')
      .run(promotedRow.id, 100, 'owner', promotedRow.id, 101, 'editor');

    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_owned_by_me', 'shared', 'Shared', 100);

    const ownerless = [{ id: 1, owner_user_id: null, name: 'NoOwner' }];

    // Positive proof passes.
    const soloRes = await filterGarmentsByOwnerConsent(rawDb, {
      garments: ownerless,
      requesterUserId: 100,
      closetKey: 'solo_p',
    });
    assert.equal(soloRes.allowed.length, 1);
    assert.equal(soloRes.excludedCount, 0);

    // Extra member in personal closet fails closed.
    const multiMemberRes = await filterGarmentsByOwnerConsent(rawDb, {
      garments: ownerless,
      requesterUserId: 100,
      closetKey: 'promoted_p',
    });
    assert.equal(multiMemberRes.allowed.length, 0);
    assert.equal(multiMemberRes.excludedCount, 1);

    // Shared closet fails closed even if created by caller.
    const sharedRes = await filterGarmentsByOwnerConsent(rawDb, {
      garments: ownerless,
      requesterUserId: 100,
      closetKey: 'shared_owned_by_me',
    });
    assert.equal(sharedRes.allowed.length, 0);
    assert.equal(sharedRes.excludedCount, 1);

    // Missing closet row fails closed.
    const missingRes = await filterGarmentsByOwnerConsent(rawDb, {
      garments: ownerless,
      requesterUserId: 100,
      closetKey: 'nonexistent_personal',
    });
    assert.equal(missingRes.allowed.length, 0);
    assert.equal(missingRes.excludedCount, 1);

    // Closet lookup error fails closed.
    const failingClosetDb = {
      prepare: (sql: string) => {
        if (sql.includes('FROM closets')) {
          return {
            get: async () => {
              throw new Error('closets table unavailable');
            },
          };
        }
        return rawDb.prepare(sql);
      },
    };
    const lookupFailRes = await filterGarmentsByOwnerConsent(failingClosetDb, {
      garments: ownerless,
      requesterUserId: 100,
      closetKey: 'solo_p',
    });
    assert.equal(lookupFailRes.allowed.length, 0);
    assert.equal(lookupFailRes.excludedCount, 1);

    // Member lookup error fails closed.
    const failingMembersDb = {
      prepare: (sql: string) => {
        if (sql.includes('FROM closet_members')) {
          return {
            get: async () => {
              throw new Error('closet_members table unavailable');
            },
          };
        }
        return rawDb.prepare(sql);
      },
    };
    const memberFailRes = await filterGarmentsByOwnerConsent(failingMembersDb, {
      garments: ownerless,
      requesterUserId: 100,
      closetKey: 'solo_p',
    });
    assert.equal(memberFailRes.allowed.length, 0);
    assert.equal(memberFailRes.excludedCount, 1);
  });
});

describe('STEP CO8 — pre-call owner check, solo history proof, and OpenRouter retry credential', () => {
  it('re-checks garment owners directly after credit debit before the first managed call', async () => {
    const rawDb = await freshDb('co8-credit-race');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z', 20, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_credit_race', 'shared', 'Shared Race', 10);
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_credit_race', 10, 'CALLER_JACKET', 'outer');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_credit_race', 20, 'PARTNER_RACE_COAT', 'top');

    const events: string[] = [];
    const wrapPrepare = (conn: any) => ({
      exec: (sql: string) => conn.exec(sql),
      transaction:
        typeof conn.transaction === 'function'
          ? (fn: (tx: any) => Promise<any>) => conn.transaction((tx: any) => fn(tx ? wrapPrepare(tx) : conn))
          : undefined,
      prepare: (sql: string) => {
        const stmt = conn.prepare(sql);
        if (sql.includes('INSERT INTO ai_credit_ledger')) {
          return {
            ...stmt,
            run: async (...args: unknown[]) => {
              const out = await stmt.run(...args);
              events.push('credit_debit');
              // Force partner withdrawal while the credit debit runs, before the first model call.
              await conn
                .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
                .run(20);
              return out;
            },
          };
        }
        if (sql.includes('FROM users WHERE id IN (')) {
          events.push('owner_check');
        }
        return stmt;
      },
    });

    const sentBodies: string[] = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('generativelanguage.googleapis.com')) {
        throw new Error(`Unexpected URL: ${url}`);
      }
      events.push('model_call');
      sentBodies.push(String(init?.body || ''));
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'CALLER_JACKET [#1] 추천드려요.' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await runAlwaysOnClosetChat(wrapPrepare(rawDb), {
      user: { id: 10, role: 'member', subscriptionTier: 'free', defaultCloset: 'shared_credit_race' },
      closetKey: 'shared_credit_race',
      message: '오늘 뭐 입지?',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, true);
    assert.equal((res as { excludedGarmentCount?: number }).excludedGarmentCount, 1);
    assert.equal(sentBodies.length, 1);
    assert.ok(sentBodies[0].includes('CALLER_JACKET'));
    assert.ok(!sentBodies[0].includes('PARTNER_RACE_COAT'));
    assert.deepEqual(events, ['credit_debit', 'owner_check', 'model_call']);
  });

  it('sends stored history only for proven solo personal sessions written while solo personal', async () => {
    const rawDb = await freshDb('co8-history-proof');
    await rawDb.exec(`
      ALTER TABLE closets ADD COLUMN created_at TEXT NOT NULL DEFAULT '2026-12-26T00:00:00.000Z';
      ALTER TABLE closets ADD COLUMN updated_at TEXT NOT NULL DEFAULT '2026-12-26T00:00:00.000Z';
      CREATE TABLE IF NOT EXISTS closet_invitations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        closet_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
      );
    `);
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?)')
      .run(77, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare(
        'INSERT INTO closets (closet_key, closet_type, name, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('solo_hist', 'personal', 'Solo Hist', 77, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z');
    const soloRow = await rawDb.prepare('SELECT id FROM closets WHERE closet_key = ?').get('solo_hist');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?)')
      .run(soloRow.id, 77, 'owner');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('solo_hist', 77, 'SOLO_TRENCH', 'outer');

    const sentBodies: string[] = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('generativelanguage.googleapis.com')) {
        throw new Error(`Unexpected URL: ${url}`);
      }
      sentBodies.push(String(init?.body || ''));
      const turn = sentBodies.length;
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: `TURN_${turn}_REPLY SOLO_TRENCH [#1]` }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    // Unverified client-supplied history without a stored session must be dropped.
    const unverifiedRes = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 77, role: 'member', subscriptionTier: 'free', defaultCloset: 'solo_hist' },
      closetKey: 'solo_hist',
      message: 'TURN_1_QUESTION',
      history: [{ role: 'assistant', content: 'CLIENT_FORGED_HISTORY' }],
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.equal(unverifiedRes.ok, true);
    assert.ok(!sentBodies[0].includes('CLIENT_FORGED_HISTORY'));
    const sessionId = (unverifiedRes as { sessionId?: string }).sessionId;
    assert.ok(sessionId);

    // Same solo personal session: Turn 2 receives Turn 1 history written while solo personal.
    const turn2Res = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 77, role: 'member', subscriptionTier: 'free', defaultCloset: 'solo_hist' },
      closetKey: 'solo_hist',
      sessionId,
      message: 'TURN_2_QUESTION',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.equal(turn2Res.ok, true);
    assert.ok(sentBodies[1].includes('TURN_1_REPLY'));

    // Promote closet to shared: Turn 3 sends no history and stores is_solo_personal = 0.
    await rawDb
      .prepare("UPDATE closets SET closet_type = 'shared', updated_at = '2026-12-26T00:05:00.000Z' WHERE id = ?")
      .run(soloRow.id);
    await runAlwaysOnClosetChat(rawDb, {
      user: { id: 77, role: 'member', subscriptionTier: 'free', defaultCloset: 'solo_hist' },
      closetKey: 'solo_hist',
      sessionId,
      message: 'TURN_3_SHARED',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.ok(!sentBodies[2].includes('TURN_1_REPLY'));
    assert.ok(!sentBodies[2].includes('TURN_2_REPLY'));

    // Convert back to personal: Turn 4 in the same session still sends no history.
    await rawDb
      .prepare("UPDATE closets SET closet_type = 'personal', updated_at = '2026-12-26T00:10:00.000Z' WHERE id = ?")
      .run(soloRow.id);
    await runAlwaysOnClosetChat(rawDb, {
      user: { id: 77, role: 'member', subscriptionTier: 'free', defaultCloset: 'solo_hist' },
      closetKey: 'solo_hist',
      sessionId,
      message: 'TURN_4_AFTER_SHARED',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.ok(!sentBodies[3].includes('TURN_3_SHARED'));
    assert.ok(!sentBodies[3].includes('TURN_1_REPLY'));

    // Unmarked legacy session created before closets.updated_at sends no history.
    await rawDb
      .prepare(
        `INSERT INTO closet_ai_sessions (id, user_id, closet_key, title, message_count, created_at, updated_at)
         VALUES ('legacy_sess_01', 77, 'solo_hist', 'Legacy', 2, '2026-12-26T00:02:00.000Z', '2026-12-26T00:02:00.000Z')`
      )
      .run();
    await rawDb
      .prepare(
        `INSERT INTO closet_ai_messages (id, session_id, user_id, seq, role, content, closet_key, is_solo_personal, created_at)
         VALUES ('lmsg_1', 'legacy_sess_01', 77, 1, 'user', 'LEGACY_OLD_NOTE', 'solo_hist', NULL, '2026-12-26T00:02:00.000Z')`
      )
      .run();
    await runAlwaysOnClosetChat(rawDb, {
      user: { id: 77, role: 'member', subscriptionTier: 'free', defaultCloset: 'solo_hist' },
      closetKey: 'solo_hist',
      sessionId: 'legacy_sess_01',
      message: 'TURN_5_LEGACY',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.ok(!sentBodies[4].includes('LEGACY_OLD_NOTE'));

    // Unmarked session after updated_at still fails closed when an accepted invitation exists.
    await rawDb
      .prepare("INSERT INTO closet_invitations (closet_id, status) VALUES (?, 'accepted')")
      .run(soloRow.id);
    await rawDb
      .prepare(
        `INSERT INTO closet_ai_sessions (id, user_id, closet_key, title, message_count, created_at, updated_at)
         VALUES ('legacy_sess_02', 77, 'solo_hist', 'Legacy2', 1, '2099-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z')`
      )
      .run();
    await rawDb
      .prepare(
        `INSERT INTO closet_ai_messages (id, session_id, user_id, seq, role, content, closet_key, is_solo_personal, created_at)
         VALUES ('lmsg_2', 'legacy_sess_02', 77, 1, 'user', 'LEGACY_INVITED_NOTE', 'solo_hist', NULL, '2099-01-01T00:00:00.000Z')`
      )
      .run();
    await runAlwaysOnClosetChat(rawDb, {
      user: { id: 77, role: 'member', subscriptionTier: 'free', defaultCloset: 'solo_hist' },
      closetKey: 'solo_hist',
      sessionId: 'legacy_sess_02',
      message: 'TURN_6_INVITED',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.ok(!sentBodies[5].includes('LEGACY_INVITED_NOTE'));
  });

  it('keeps member OpenRouter credential across repetition retry and succeeds', async () => {
    const rawDb = await freshDb('co8-openrouter-retry');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?)')
      .run(88, null);
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('or_retry_88', 'personal', 'OR Retry', 88);
    const row = await rawDb.prepare('SELECT id FROM closets WHERE closet_key = ?').get('or_retry_88');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?)')
      .run(row.id, 88, 'owner');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('or_retry_88', 88, 'OR_RETRY_JACKET', 'outer');
    const rawKey = 'sk-or-v1-retry-cred-check';
    await seedOpenRouterKey(rawDb, 88, rawKey);

    let openRouterCalls = 0;
    let geminiCalls = 0;
    const authHeaders: string[] = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        openRouterCalls += 1;
        const headers = new Headers(init?.headers);
        authHeaders.push(headers.get('Authorization') || '');
        const content =
          openRouterCalls === 1
            ? 'OR_RETRY_JACKET [#1] 추천드려요. '.repeat(6)
            : 'OR_RETRY_JACKET [#1] 단정하게 어울려요.';
        return new Response(
          JSON.stringify({ model: 'openrouter/auto', choices: [{ message: { content } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) geminiCalls += 1;
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 88, role: 'member', subscriptionTier: 'free', defaultCloset: 'or_retry_88' },
      closetKey: 'or_retry_88',
      message: '오늘 코디 알려줘',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, true);
    assert.equal((res as { providerUsed?: string }).providerUsed, 'openrouter_pkce');
    assert.equal((res as { reply?: string }).reply, 'OR_RETRY_JACKET [#1] 단정하게 어울려요.');
    assert.equal(openRouterCalls, 2);
    assert.deepEqual(authHeaders, [`Bearer ${rawKey}`, `Bearer ${rawKey}`]);
    assert.equal(geminiCalls, 0);
  });
});

describe('STEP CO9 — single prepareOutgoing builder and forced-order races', () => {
  it('refuses with AI_CONSENT_REQUIRED and refunds credit when caller withdraws during rebuild', async () => {
    const rawDb = await freshDb('co9-caller-withdraw-rebuild');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('solo_caller_withdraw', 'personal', 'Solo Withdraw', 10);
    const soloRow = await rawDb
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get('solo_caller_withdraw');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?)')
      .run(soloRow.id, 10, 'owner');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('solo_caller_withdraw', 10, 'CALLER_ONLY_COAT', 'outer');

    const events: string[] = [];
    let withdrew = false;
    const wrapPrepare = (conn: any) => ({
      exec: (sql: string) => conn.exec(sql),
      transaction:
        typeof conn.transaction === 'function'
          ? (fn: (tx: any) => Promise<any>) => conn.transaction((tx: any) => fn(tx ? wrapPrepare(tx) : conn))
          : undefined,
      prepare: (sql: string) => {
        const stmt = conn.prepare(sql);
        if (sql.includes('INSERT INTO ai_credit_ledger')) {
          return {
            ...stmt,
            run: async (...args: unknown[]) => {
              const out = await stmt.run(...args);
              events.push(events.includes('credit_debit') ? 'credit_refund' : 'credit_debit');
              return out;
            },
          };
        }
        if (sql.includes('FROM garments') && sql.includes('closet_owner = ?')) {
          return {
            ...stmt,
            all: async (...args: unknown[]) => {
              const rows = await stmt.all(...args);
              if (events.includes('credit_debit') && !withdrew) {
                withdrew = true;
                events.push('garment_read');
                // Force caller withdrawal during prepareOutgoing, before its single consent query.
                await conn
                  .prepare('UPDATE users SET ai_processing_consent_at = NULL WHERE id = ?')
                  .run(10);
              }
              return rows;
            },
          };
        }
        if (sql.includes('FROM users WHERE id IN (')) {
          events.push('consent_query');
        }
        return stmt;
      },
    });

    let modelCalls = 0;
    const fetchImpl = async (): Promise<Response> => {
      modelCalls += 1;
      events.push('model_call');
      throw new Error('model must not be called after caller withdrawal');
    };

    const res = await runAlwaysOnClosetChat(wrapPrepare(rawDb), {
      user: { id: 10, role: 'member', subscriptionTier: 'free', defaultCloset: 'solo_caller_withdraw' },
      closetKey: 'solo_caller_withdraw',
      message: '오늘 뭐 입지?',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, false);
    assert.equal((res as { status?: number }).status, 428);
    assert.equal((res as { code?: string }).code, 'AI_CONSENT_REQUIRED');
    assert.equal(modelCalls, 0);
    assert.deepEqual(events, ['credit_debit', 'garment_read', 'consent_query', 'credit_refund']);

    const balance = await rawDb
      .prepare('SELECT COALESCE(SUM(delta), 0) AS net FROM ai_credit_ledger WHERE user_id = ?')
      .get(10);
    assert.equal(Number(balance?.net || 0), 0);
  });

  it('does not mark turn as solo history when a shared closet becomes solo during rebuild', async () => {
    const rawDb = await freshDb('co9-shared-to-solo-rebuild');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z', 20, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('flip_shared_to_solo', 'shared', 'Flip Closet', 10);
    const closetRow = await rawDb
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get('flip_shared_to_solo');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)')
      .run(closetRow.id, 10, 'owner', closetRow.id, 20, 'editor');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('flip_shared_to_solo', 10, 'FLIP_CALLER_COAT', 'outer');

    let flipped = false;
    const wrapPrepare = (conn: any) => ({
      exec: (sql: string) => conn.exec(sql),
      transaction:
        typeof conn.transaction === 'function'
          ? (fn: (tx: any) => Promise<any>) => conn.transaction((tx: any) => fn(tx ? wrapPrepare(tx) : conn))
          : undefined,
      prepare: (sql: string) => {
        const stmt = conn.prepare(sql);
        if (sql.includes('FROM garments') && sql.includes('closet_owner = ?')) {
          return {
            ...stmt,
            all: async (...args: unknown[]) => {
              const rows = await stmt.all(...args);
              if (!flipped) {
                flipped = true;
                // Closet was shared at step 1 of prepareOutgoing; become solo during step 2.
                await conn
                  .prepare("UPDATE closets SET closet_type = 'personal' WHERE id = ?")
                  .run(closetRow.id);
                await conn
                  .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
                  .run(closetRow.id, 20);
              }
              return rows;
            },
          };
        }
        return stmt;
      },
    });

    const sentBodies: string[] = [];
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('generativelanguage.googleapis.com')) {
        throw new Error(`Unexpected URL: ${url}`);
      }
      sentBodies.push(String(init?.body || ''));
      const text =
        sentBodies.length === 1
          ? 'TURN_1_FLIP_SECRET FLIP_CALLER_COAT [#1]'
          : 'TURN_2_CLEAN FLIP_CALLER_COAT [#1]';
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const turn1 = await runAlwaysOnClosetChat(wrapPrepare(rawDb), {
      user: { id: 10, role: 'member', subscriptionTier: 'free', defaultCloset: 'flip_shared_to_solo' },
      closetKey: 'flip_shared_to_solo',
      message: 'TURN_1_QUESTION',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.equal(turn1.ok, true);
    assert.equal(flipped, true);
    const sessionId = (turn1 as { sessionId?: string }).sessionId;
    assert.ok(sessionId);

    const storedRows = await rawDb
      .prepare('SELECT is_solo_personal FROM closet_ai_messages WHERE session_id = ?')
      .all(sessionId);
    assert.equal(storedRows.length, 2);
    assert.ok(storedRows.every((r: { is_solo_personal: number | null }) => Number(r.is_solo_personal) === 0));

    const turn2 = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 10, role: 'member', subscriptionTier: 'free', defaultCloset: 'flip_shared_to_solo' },
      closetKey: 'flip_shared_to_solo',
      sessionId,
      message: 'TURN_2_CHECK',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });
    assert.equal(turn2.ok, true);
    assert.equal(sentBodies.length, 2);
    assert.ok(!sentBodies[1].includes('TURN_1_FLIP_SECRET'));
  });
});

/** Rows of a chat table; the table exists only after a first turn was stored. */
async function countStoredChatRows(db: any, table: 'closet_ai_sessions' | 'closet_ai_messages'): Promise<number> {
  const exists = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  if (!exists) return 0;
  const row = await db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get();
  return Number(row?.cnt || 0);
}

describe('STEP CO10 — live closet read access guard across retries and save', () => {
  it('stops managed retry with 403 CLOSET_FORBIDDEN, refunds once, and stores nothing when removed during call 1', async () => {
    const rawDb = await freshDb('co10-managed-retry-revoked');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z', 20, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_co10_m', 'shared', 'Shared CO10', 10);
    const closetRow = await rawDb
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get('shared_co10_m');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)')
      .run(closetRow.id, 10, 'owner', closetRow.id, 20, 'editor');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_co10_m', 10, 'FORMER_SHARED_COAT', 'outer');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_co10_m', 20, 'MEMBER_OWN_TOP', 'top');

    let modelCalls = 0;
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('generativelanguage.googleapis.com')) {
        throw new Error(`Unexpected URL: ${url}`);
      }
      modelCalls += 1;
      // Remove member 20 while the first managed call runs, before the fallback retry.
      await rawDb
        .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
        .run(closetRow.id, 20);
      return new Response('upstream error', { status: 500 });
    };

    const res = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 20, role: 'member', subscriptionTier: 'free', defaultCloset: 'user_20' },
      closetKey: 'shared_co10_m',
      message: '오늘 뭐 입지?',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, false);
    assert.equal((res as { status?: number }).status, 403);
    assert.equal((res as { code?: string }).code, 'CLOSET_FORBIDDEN');
    assert.equal(modelCalls, 1);
    assert.ok(!JSON.stringify(res).includes('FORMER_SHARED_COAT'));

    const ledger = await rawDb
      .prepare(
        'SELECT COALESCE(SUM(delta), 0) AS net, COUNT(CASE WHEN delta > 0 THEN 1 END) AS refunds FROM ai_credit_ledger WHERE user_id = ?'
      )
      .get(20);
    assert.equal(Number(ledger?.net || 0), 0);
    assert.equal(Number(ledger?.refunds || 0), 1);

    const sessions = { cnt: await countStoredChatRows(rawDb, 'closet_ai_sessions') };
    const messages = { cnt: await countStoredChatRows(rawDb, 'closet_ai_messages') };
    assert.equal(Number(sessions?.cnt || 0), 0);
    assert.equal(Number(messages?.cnt || 0), 0);
  });

  it('stops OpenRouter repetition retry with 403 CLOSET_FORBIDDEN and stores nothing when removed during call 1', async () => {
    const rawDb = await freshDb('co10-openrouter-retry-revoked');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z', 20, null);
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_co10_or', 'shared', 'Shared OR CO10', 10);
    const closetRow = await rawDb
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get('shared_co10_or');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)')
      .run(closetRow.id, 10, 'owner', closetRow.id, 20, 'editor');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_co10_or', 10, 'OR_FORMER_COAT', 'outer');
    await seedOpenRouterKey(rawDb, 20, 'sk-or-v1-co10-revoked');

    let openRouterCalls = 0;
    let geminiCalls = 0;
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes('openrouter.ai/api/v1/chat/completions')) {
        openRouterCalls += 1;
        await rawDb
          .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
          .run(closetRow.id, 20);
        return new Response(
          JSON.stringify({
            model: 'openrouter/auto',
            choices: [{ message: { content: 'OR_FORMER_COAT [#1] 추천해요. '.repeat(6) } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) geminiCalls += 1;
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 20, role: 'member', subscriptionTier: 'free', defaultCloset: 'user_20' },
      closetKey: 'shared_co10_or',
      message: '오늘 뭐 입지?',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, false);
    assert.equal((res as { status?: number }).status, 403);
    assert.equal((res as { code?: string }).code, 'CLOSET_FORBIDDEN');
    assert.equal(openRouterCalls, 1);
    assert.equal(geminiCalls, 0);
    assert.ok(!JSON.stringify(res).includes('OR_FORMER_COAT'));

    const sessions = { cnt: await countStoredChatRows(rawDb, 'closet_ai_sessions') };
    const messages = { cnt: await countStoredChatRows(rawDb, 'closet_ai_messages') };
    assert.equal(Number(sessions?.cnt || 0), 0);
    assert.equal(Number(messages?.cnt || 0), 0);
  });

  it('refuses final save with 403 CLOSET_FORBIDDEN and refunds once when removed during a successful call', async () => {
    const rawDb = await freshDb('co10-save-revoked');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z', 20, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_co10_save', 'shared', 'Shared Save CO10', 10);
    const closetRow = await rawDb
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get('shared_co10_save');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)')
      .run(closetRow.id, 10, 'owner', closetRow.id, 20, 'editor');
    await rawDb
      .prepare('INSERT INTO garments (closet_owner, owner_user_id, name, category) VALUES (?, ?, ?, ?)')
      .run('shared_co10_save', 10, 'FORMER_SAVE_COAT', 'outer');

    let modelCalls = 0;
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('generativelanguage.googleapis.com')) {
        throw new Error(`Unexpected URL: ${url}`);
      }
      modelCalls += 1;
      await rawDb
        .prepare('DELETE FROM closet_members WHERE closet_id = ? AND user_id = ?')
        .run(closetRow.id, 20);
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'FORMER_SAVE_COAT [#1] 추천해요.' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 20, role: 'member', subscriptionTier: 'free', defaultCloset: 'user_20' },
      closetKey: 'shared_co10_save',
      message: '오늘 뭐 입지?',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, false);
    assert.equal((res as { status?: number }).status, 403);
    assert.equal((res as { code?: string }).code, 'CLOSET_FORBIDDEN');
    assert.equal(modelCalls, 1);
    assert.ok(!JSON.stringify(res).includes('FORMER_SAVE_COAT'));

    const ledger = await rawDb
      .prepare(
        'SELECT COALESCE(SUM(delta), 0) AS net, COUNT(CASE WHEN delta > 0 THEN 1 END) AS refunds FROM ai_credit_ledger WHERE user_id = ?'
      )
      .get(20);
    assert.equal(Number(ledger?.net || 0), 0);
    assert.equal(Number(ledger?.refunds || 0), 1);

    const sessions = { cnt: await countStoredChatRows(rawDb, 'closet_ai_sessions') };
    const messages = { cnt: await countStoredChatRows(rawDb, 'closet_ai_messages') };
    assert.equal(Number(sessions?.cnt || 0), 0);
    assert.equal(Number(messages?.cnt || 0), 0);
  });

  it('keeps an authorized empty shared closet allowed instead of treating it as revoked', async () => {
    const rawDb = await freshDb('co10-empty-shared');
    await rawDb
      .prepare('INSERT INTO users (id, ai_processing_consent_at) VALUES (?, ?), (?, ?)')
      .run(10, '2026-12-26T00:00:00.000Z', 20, '2026-12-26T00:00:00.000Z');
    await rawDb
      .prepare('INSERT INTO closets (closet_key, closet_type, name, created_by_user_id) VALUES (?, ?, ?, ?)')
      .run('shared_co10_empty', 'shared', 'Shared Empty', 10);
    const closetRow = await rawDb
      .prepare('SELECT id FROM closets WHERE closet_key = ?')
      .get('shared_co10_empty');
    await rawDb
      .prepare('INSERT INTO closet_members (closet_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)')
      .run(closetRow.id, 10, 'owner', closetRow.id, 20, 'editor');

    let modelCalls = 0;
    const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes('generativelanguage.googleapis.com')) {
        throw new Error(`Unexpected URL: ${url}`);
      }
      modelCalls += 1;
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '옷이 아직 없어요.' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await runAlwaysOnClosetChat(rawDb, {
      user: { id: 20, role: 'member', subscriptionTier: 'free', defaultCloset: 'user_20' },
      closetKey: 'shared_co10_empty',
      message: '오늘 뭐 입지?',
      lang: 'ko',
      fetchImpl: fetchImpl as typeof fetch,
      env: TEST_ENV,
    });

    assert.equal(res.ok, true);
    assert.equal((res as { closetItemCount?: number }).closetItemCount, 0);
    assert.equal(modelCalls, 1);
  });
});
