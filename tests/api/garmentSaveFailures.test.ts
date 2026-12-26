// API behaviour tests for garment registration failure paths (items 1-7).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-garment-save-fail-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-garment-save-failures.db');
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = 'test-fake-gemini-key-not-real';
process.env.POSSESSION_PROOF_SECRET = 'test-possession-proof-secret-123456';
delete process.env.ADMIN_INITIAL_PASSWORD;
delete process.env.SITE_DEMO_PASSWORD;
delete process.env.GCS_PRIVATE_BUCKET;

const [
  { default: express },
  { createApiRouter },
  dbMod,
  mediaMod,
  visionMod,
  geminiClientMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/garmentMediaHelpers.js'),
  import('../../server/garmentVisionService.js'),
  import('../../server/geminiClient.js'),
]);

interface DbLike {
  exec: (sql: string) => Promise<void>;
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Promise<Record<string, unknown> | undefined>;
    all: (...params: unknown[]) => Promise<Array<Record<string, unknown>>>;
    run: (...params: unknown[]) => Promise<{ changes: number; lastInsertRowid: number }>;
  };
}

interface StorageLike {
  deleteUpload: (filename: string) => Promise<boolean>;
}

interface GeminiModelsLike {
  generateContent: (req: unknown) => Promise<unknown>;
}

interface MemberCtx {
  id: number;
  token: string;
  defaultCloset: string;
  ownerPrefix: string;
}

const db = dbMod.default as unknown as DbLike;
const storage = dbMod.storage as unknown as StorageLike;
const uploadsDir = String(dbMod.UPLOADS_DIR);
const { validateAndDecodeDataUrl, saveDataUrlImage, sanitizeOwnerPrefix, MAX_UPLOAD_BYTES } =
  mediaMod as {
    validateAndDecodeDataUrl: (url: string) => { ok: boolean; status?: number; ext?: string; error?: string };
    saveDataUrlImage: (
      url: unknown,
      owner: string,
      fallback?: string
    ) => Promise<{ ok: boolean; status?: number; url?: string; error?: string }>;
    sanitizeOwnerPrefix: (owner: string) => string;
    MAX_UPLOAD_BYTES: number;
  };
const { analyzeGarmentPhotos } = visionMod as {
  analyzeGarmentPhotos: (input: {
    frontImage?: unknown;
    backImage?: unknown;
    tagImages?: unknown[];
    lang?: string;
  }) => Promise<Record<string, unknown>>;
};
const geminiClient = (
  geminiClientMod as { getServerGeminiClient: () => { models: GeminiModelsLike } | null }
).getServerGeminiClient();
if (!geminiClient) {
  throw new Error('Expected test Gemini client');
}

const originalGenerateContent = geminiClient.models.generateContent.bind(geminiClient.models);
const originalDeleteUpload = storage.deleteUpload.bind(storage);

function makeFakePng(seed = 1, size = 128): string {
  const buf = Buffer.alloc(size, seed & 0xff);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function makeFakeJpeg(seed = 2, size = 128, mime = 'image/jpeg'): string {
  const buf = Buffer.alloc(size, seed & 0xff);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function makeFakeWebp(seed = 3, size = 128): string {
  const buf = Buffer.alloc(size, seed & 0xff);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(size - 8, 4);
  buf.write('WEBP', 8, 'ascii');
  return `data:image/webp;base64,${buf.toString('base64')}`;
}

function makeOversizedPngDataUrl(): string {
  const minB64Len = Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 64;
  return `data:image/png;base64,${'A'.repeat(minB64Len)}`;
}

describe('Garment registration failure & validation paths', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let adminToken = '';
  let crudUser!: MemberCtx;
  let validationUser!: MemberCtx;
  let ingestUser!: MemberCtx;
  let otherUser!: MemberCtx;
  let otherUploadUrl = '';
  const createdPrefixes = new Set<string>();

  async function api(
    method: string,
    url: string,
    token?: string,
    body?: unknown
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}/api${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  }

  async function createMember(username: string): Promise<MemberCtx> {
    const password = 'SaveFailUser123!';
    const created = await api('POST', '/admin/users', adminToken, {
      username,
      password,
      displayName: username,
      role: 'member',
    });
    assert.equal(created.status, 201);
    const login = await api('POST', '/auth/login', undefined, { username, password });
    assert.equal(login.status, 200);
    const user = login.json.user as { id: number; defaultCloset: string };
    const ownerPrefix = sanitizeOwnerPrefix(user.defaultCloset);
    createdPrefixes.add(ownerPrefix);
    // Live capture and photo recognition reach the AI only with the member's consent.
    const consent = await api('POST', '/auth/ai-consent', String(login.json.token || ''), { granted: true });
    assert.equal(consent.status, 200);
    return {
      id: Number(user.id),
      token: String(login.json.token || ''),
      defaultCloset: user.defaultCloset,
      ownerPrefix,
    };
  }

  async function issueLiveProof(user: MemberCtx, frameA: string, frameB: string) {
    const session = await api('POST', '/capture-proof/sessions', user.token, {
      purpose: 'closet_register',
    });
    assert.equal(session.status, 201);
    const challengeId = String(session.json.challengeId || '');
    const verified = await api('POST', '/capture-proof/verify', user.token, {
      challengeId,
      frameADataUrl: frameA,
      frameBDataUrl: frameB,
      cameraMeta: { liveStream: true, deviceLabel: 'Built-in Camera' },
    });
    assert.equal(verified.status, 200);
    return {
      challengeId,
      captureProofToken: String(verified.json.captureProofToken || ''),
    };
  }

  async function getChallengeStatus(challengeId: string): Promise<string> {
    const row = await db
      .prepare('SELECT status FROM capture_proof_challenges WHERE challenge_id = ?')
      .get(challengeId);
    return String(row?.status || '');
  }

  function listOwnerUploads(ownerPrefix: string): string[] {
    if (!fs.existsSync(uploadsDir)) return [];
    return fs.readdirSync(uploadsDir).filter((f) => f.startsWith(`${ownerPrefix}-`));
  }

  before(async () => {
    const app = express();
    app.disable('x-powered-by');
    // The check answers here: this file is about saves that fail later.
    app.use(
      '/api',
      createApiRouter({ antiSpoofChecker: async () => ({ isSpoof: false, reason: null, signals: [] }) })
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const adminLogin = await api('POST', '/auth/login', undefined, {
      username: 'admin',
      password: 'admin',
    });
    assert.equal(adminLogin.status, 200);
    adminToken = String(adminLogin.json.token || '');

    crudUser = await createMember('savefail_crud');
    validationUser = await createMember('savefail_val');
    ingestUser = await createMember('savefail_ingest');
    otherUser = await createMember('savefail_other');

    const otherSave = await api('POST', '/garments', otherUser.token, {
      closet_owner: otherUser.defaultCloset,
      name: '타인 셔츠',
      category: 'top',
      image_data: makeFakePng(77),
    });
    assert.equal(otherSave.status, 201);
    otherUploadUrl = String((otherSave.json.garment as { image_url: string }).image_url);
  });

  after(async () => {
    storage.deleteUpload = originalDeleteUpload;
    geminiClient.models.generateContent = originalGenerateContent;
    await db.exec('DROP TRIGGER IF EXISTS trg_fail_garment_insert;').catch(() => {});
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    for (const prefix of createdPrefixes) {
      for (const file of listOwnerUploads(prefix)) {
        fs.rmSync(path.join(uploadsDir, file), { force: true });
      }
    }
    if (typeof (dbMod as Record<string, unknown>).closeAndFlushDatabase === 'function') {
      (dbMod as { closeAndFlushDatabase: () => void }).closeAndFlushDatabase();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1) keeps possession proof usable after failed saves and allows only one concurrent save', async () => {
    const frameA = makeFakePng(11);
    const frameB = makeFakePng(211);
    const proof = await issueLiveProof(crudUser, frameA, frameB);

    const earlyFailCases: Array<{ label: string; patch: Record<string, unknown>; expected: number }> = [
      { label: 'blank name', patch: { name: '   ' }, expected: 400 },
      { label: 'missing category', patch: { category: '' }, expected: 400 },
      { label: 'wishlist status on normal closet', patch: { status: 'wishlist' }, expected: 400 },
      { label: 'invalid back photo', patch: { back_image_data: 'data:image/png;base64,   ' }, expected: 400 },
    ];

    for (const tc of earlyFailCases) {
      const before = new Set(listOwnerUploads(crudUser.ownerPrefix));
      const res = await api('POST', '/garments', crudUser.token, {
        closet_owner: crudUser.defaultCloset,
        name: '실물 인증 자켓',
        category: 'outer',
        image_data: frameA,
        captureProofToken: proof.captureProofToken,
        uploadSource: 'live_camera',
        ...tc.patch,
      });
      assert.equal(res.status, tc.expected, tc.label);
      assert.equal(await getChallengeStatus(proof.challengeId), 'verified', tc.label);
      const added = listOwnerUploads(crudUser.ownerPrefix).filter((f) => !before.has(f));
      assert.deepEqual(added, [], `orphans left for ${tc.label}`);
    }

    await db.exec(
      `CREATE TRIGGER trg_fail_garment_insert
       BEFORE INSERT ON garments
       BEGIN
         SELECT RAISE(ABORT, 'forced insert failure');
       END;`
    );
    try {
      const before = new Set(listOwnerUploads(crudUser.ownerPrefix));
      const failedInsert = await api('POST', '/garments', crudUser.token, {
        closet_owner: crudUser.defaultCloset,
        name: '실물 인증 자켓',
        category: 'outer',
        image_data: frameA,
        back_image_data: makeFakePng(33),
        captureProofToken: proof.captureProofToken,
        uploadSource: 'live_camera',
      });
      assert.equal(failedInsert.status, 500);
      assert.equal(await getChallengeStatus(proof.challengeId), 'verified');
      const added = listOwnerUploads(crudUser.ownerPrefix).filter((f) => !before.has(f));
      assert.deepEqual(added, [], 'front/back files should be deleted on insert failure');
    } finally {
      await db.exec('DROP TRIGGER IF EXISTS trg_fail_garment_insert;');
    }

    const beforeRace = new Set(listOwnerUploads(crudUser.ownerPrefix));
    const racePayload = {
      closet_owner: crudUser.defaultCloset,
      name: '동시 요청 자켓',
      category: 'outer',
      image_data: frameA,
      captureProofToken: proof.captureProofToken,
      uploadSource: 'live_camera',
    };
    const [r1, r2] = await Promise.all([
      api('POST', '/garments', crudUser.token, racePayload),
      api('POST', '/garments', crudUser.token, racePayload),
    ]);
    const sorted = [r1, r2].sort((a, b) => a.status - b.status);
    assert.equal(sorted[0].status, 201);
    assert.equal(sorted[1].status, 409);
    assert.equal(sorted[1].json.code, 'POSSESSION_PROOF_REPLAYED');
    assert.equal(await getChallengeStatus(proof.challengeId), 'consumed');
    const addedInRace = listOwnerUploads(crudUser.ownerPrefix).filter((f) => !beforeRace.has(f));
    assert.equal(addedInRace.length, 1, 'loser upload must be deleted');
  });

  it('2) deletes orphan uploads on failure and enqueues them when deleteUpload fails', async () => {
    const failedDeletes: string[] = [];
    storage.deleteUpload = async (filename: string) => {
      if (filename.startsWith(`${crudUser.ownerPrefix}-`)) {
        failedDeletes.push(filename);
        throw new Error('simulated storage delete failure');
      }
      return originalDeleteUpload(filename);
    };

    try {
      const before = new Set(listOwnerUploads(crudUser.ownerPrefix));
      const res = await api('POST', '/garments', crudUser.token, {
        closet_owner: crudUser.defaultCloset,
        name: '삭제 실패 큐 테스트',
        category: 'top',
        image_data: makeFakePng(51),
        back_image_data: 'https://evil.example/bad-back.png',
      });
      assert.equal(res.status, 400);
      const added = listOwnerUploads(crudUser.ownerPrefix).filter((f) => !before.has(f));
      assert.equal(added.length, 1);
      assert.ok(failedDeletes.includes(added[0]));
      const queued = await db
        .prepare('SELECT storage_key FROM pending_storage_deletions WHERE storage_key = ?')
        .get(`uploads/${added[0]}`);
      assert.ok(queued, 'failed delete must be recorded in pending_storage_deletions');
    } finally {
      storage.deleteUpload = originalDeleteUpload;
    }
  });

  it('3) returns the same error for failed or foreign original_front as for front photo', async () => {
    const pngWithJpegMime = makeFakePng(61).replace('image/png', 'image/jpeg');
    const cases: Array<{
      label: string;
      frontField: string;
      origField: string;
      value: string;
      status: number;
    }> = [
      {
        label: 'foreign upload',
        frontField: 'image_url',
        origField: 'original_front_url',
        value: otherUploadUrl,
        status: 403,
      },
      {
        label: 'external https url',
        frontField: 'image_url',
        origField: 'original_front_url',
        value: 'https://evil.example/foreign.png',
        status: 400,
      },
      {
        label: 'blank base64',
        frontField: 'image_data',
        origField: 'original_front_data',
        value: 'data:image/png;base64,   ',
        status: 400,
      },
      {
        label: 'declared type mismatch',
        frontField: 'image_data',
        origField: 'original_front_data',
        value: pngWithJpegMime,
        status: 400,
      },
    ];

    for (const tc of cases) {
      const frontRes = await api('POST', '/garments', crudUser.token, {
        closet_owner: crudUser.defaultCloset,
        name: '원본 에러 비교',
        category: 'top',
        [tc.frontField]: tc.value,
      });
      const beforeOrig = new Set(listOwnerUploads(crudUser.ownerPrefix));
      const origRes = await api('POST', '/garments', crudUser.token, {
        closet_owner: crudUser.defaultCloset,
        name: '원본 에러 비교',
        category: 'top',
        image_data: makeFakePng(62),
        [tc.origField]: tc.value,
      });
      assert.equal(frontRes.status, tc.status, `front ${tc.label}`);
      assert.equal(origRes.status, frontRes.status, `orig status ${tc.label}`);
      assert.equal(origRes.json.error, frontRes.json.error, `orig error ${tc.label}`);
      const added = listOwnerUploads(crudUser.ownerPrefix).filter((f) => !beforeOrig.has(f));
      assert.deepEqual(added, [], `front upload must be deleted when orig fails (${tc.label})`);
    }
  });

  it('4) validates name, category, memo, price, wear_count, and wishlist status on POST /garments', async () => {
    const invalidCases: Array<{ label: string; patch: Record<string, unknown>; code?: string }> = [
      { label: 'name number', patch: { name: 123 } },
      { label: 'name object', patch: { name: { text: 'shirt' } } },
      { label: 'name array', patch: { name: ['shirt'] } },
      { label: 'name boolean', patch: { name: true } },
      { label: 'category number', patch: { category: 99 } },
      { label: 'category object', patch: { category: {} } },
      { label: 'category array', patch: { category: ['top'] } },
      { label: 'category null', patch: { category: null } },
      { label: 'memo number', patch: { memo: 42 } },
      { label: 'memo object', patch: { memo: { note: 'hi' } } },
      { label: 'memo boolean', patch: { memo: false } },
      { label: 'notes number', patch: { notes: 42 } },
      { label: 'price Infinity string', patch: { price: 'Infinity' } },
      { label: 'price 1e309 string', patch: { price: '1e309' } },
      { label: 'price NaN string', patch: { price: 'NaN' } },
      { label: 'price text', patch: { price: 'abc' } },
      { label: 'price boolean', patch: { price: true } },
      { label: 'price array', patch: { price: [100] } },
      { label: 'wear_count fraction', patch: { wear_count: 1.5 } },
      { label: 'wear_count fraction string', patch: { wear_count: '2.5' } },
      { label: 'wear_count Infinity string', patch: { wear_count: 'Infinity' } },
      { label: 'wear_count text', patch: { wear_count: 'two' } },
      { label: 'wear_count boolean', patch: { wear_count: true } },
      { label: 'wear_count array', patch: { wear_count: [] } },
      { label: 'wishlist status on normal closet', patch: { status: 'wishlist' }, code: 'INVALID_GARMENT_STATUS' },
    ];

    for (const tc of invalidCases) {
      const res = await api('POST', '/garments', validationUser.token, {
        closet_owner: validationUser.defaultCloset,
        name: '검증 셔츠',
        category: 'top',
        ...tc.patch,
      });
      assert.equal(res.status, 400, tc.label);
      if (tc.code) assert.equal(res.json.code, tc.code, tc.label);
    }

    const okNullMemo = await api('POST', '/garments', validationUser.token, {
      closet_owner: validationUser.defaultCloset,
      name: '정상 셔츠',
      category: 'top',
      memo: null,
      notes: 'ignored when memo is null',
      price: '12500.5',
      wear_count: '3',
    });
    assert.equal(okNullMemo.status, 201);
    const garment = okNullMemo.json.garment as Record<string, unknown>;
    assert.equal(garment.notes, '');
    assert.equal(garment.memo, '');
    assert.equal(garment.price, 12500.5);
    assert.equal(garment.wear_count, 3);
    assert.equal(garment.min_temp, 8);
    assert.equal(garment.max_temp, 20);

    const tempSaveCases: Array<{
      label: string;
      patch: Record<string, unknown>;
      expectedMin: number;
      expectedMax: number;
    }> = [
      { label: 'null temps', patch: { min_temp: null, max_temp: null }, expectedMin: 8, expectedMax: 20 },
      { label: 'blank string temps', patch: { min_temp: '', max_temp: '   ' }, expectedMin: 8, expectedMax: 20 },
      { label: 'boolean/array/text temps', patch: { min_temp: false, max_temp: 'abc' }, expectedMin: 8, expectedMax: 20 },
      { label: 'zero and negative temps', patch: { min_temp: -8, max_temp: 0 }, expectedMin: -8, expectedMax: 0 },
    ];
    for (const tc of tempSaveCases) {
      const saved = await api('POST', '/garments', validationUser.token, {
        closet_owner: validationUser.defaultCloset,
        name: `온도 테스트 ${tc.label}`,
        category: 'outer',
        ...tc.patch,
      });
      assert.equal(saved.status, 201, tc.label);
      const savedGarment = saved.json.garment as Record<string, unknown>;
      assert.equal(savedGarment.min_temp, tc.expectedMin, tc.label);
      assert.equal(savedGarment.max_temp, tc.expectedMax, tc.label);
    }

    const patchClear = await api('POST', '/garments', validationUser.token, {
      closet_owner: validationUser.defaultCloset,
      name: '빈 온도는 그대로',
      category: 'top',
      min_temp: 10,
      max_temp: 20,
    });
    assert.equal(patchClear.status, 201);
    const patchClearId = Number((patchClear.json.garment as { id: number }).id);
    const cleared = await api('PATCH', `/garments/${patchClearId}`, validationUser.token, {
      min_temp: null,
      max_temp: '',
    });
    assert.equal(cleared.status, 200);
    const clearedGarment = cleared.json.garment as Record<string, unknown>;
    assert.equal(clearedGarment.min_temp, 10);
    assert.equal(clearedGarment.max_temp, 20);
  });

  it('5) validates blank base64, magic-byte type match, and unknown URLs in garmentMediaHelpers', async () => {
    const decodeCases: Array<{
      label: string;
      input: string;
      ok: boolean;
      status?: number;
      ext?: string;
    }> = [
      { label: 'empty base64', input: 'data:image/png;base64,', ok: false, status: 400 },
      { label: 'whitespace base64', input: 'data:image/png;base64,   \n ', ok: false, status: 400 },
      { label: 'padding-only base64', input: 'data:image/png;base64,====', ok: false, status: 400 },
      { label: 'oversized base64', input: makeOversizedPngDataUrl(), ok: false, status: 413 },
      { label: 'jpg matches jpeg bytes', input: makeFakeJpeg(1, 64, 'image/jpg'), ok: true, ext: 'jpg' },
      { label: 'jpeg matches jpeg bytes', input: makeFakeJpeg(2, 64, 'image/jpeg'), ok: true, ext: 'jpg' },
      { label: 'png matches png bytes', input: makeFakePng(3, 64), ok: true, ext: 'png' },
      { label: 'webp matches webp bytes', input: makeFakeWebp(4, 64), ok: true, ext: 'webp' },
      {
        label: 'jpeg declared with png bytes',
        input: makeFakePng(5, 64).replace('image/png', 'image/jpeg'),
        ok: false,
        status: 400,
      },
      {
        label: 'png declared with jpeg bytes',
        input: makeFakeJpeg(6, 64).replace('image/jpeg', 'image/png'),
        ok: false,
        status: 400,
      },
      {
        label: 'webp declared with png bytes',
        input: makeFakePng(7, 64).replace('image/png', 'image/webp'),
        ok: false,
        status: 400,
      },
    ];
    for (const tc of decodeCases) {
      const out = validateAndDecodeDataUrl(tc.input);
      assert.equal(out.ok, tc.ok, tc.label);
      if (tc.status !== undefined) assert.equal(out.status, tc.status, tc.label);
      if (tc.ext !== undefined) assert.equal(out.ext, tc.ext, tc.label);
    }

    const urlCases: Array<{ label: string; input: string; ok: boolean; status?: number; url?: string }> = [
      { label: 'https url refused', input: 'https://evil.example/pic.png', ok: false, status: 400 },
      { label: 'http url refused', input: 'http://127.0.0.1/pic.png', ok: false, status: 400 },
      { label: 'protocol-relative refused', input: '//evil.example/pic.png', ok: false, status: 400 },
      { label: 'unknown path refused', input: '/other/pic.png', ok: false, status: 400 },
      { label: 'javascript uri refused', input: 'javascript:alert(1)', ok: false, status: 400 },
      { label: 'bare string refused', input: 'not-a-url.png', ok: false, status: 400 },
      { label: 'empty string uses fallback', input: '', ok: true, url: '/seed/cream-knit.jpg' },
      { label: 'whitespace uses fallback', input: '   ', ok: true, url: '/seed/cream-knit.jpg' },
      { label: 'seed path allowed', input: '/seed/cream-knit.jpg', ok: true, url: '/seed/cream-knit.jpg' },
    ];
    for (const tc of urlCases) {
      const out = await saveDataUrlImage(tc.input, 'savefail_val', '/seed/cream-knit.jpg');
      assert.equal(out.ok, tc.ok, tc.label);
      if (tc.status !== undefined) assert.equal(out.status, tc.status, tc.label);
      if (tc.url !== undefined) assert.equal(out.url, tc.url, tc.label);
    }
  });

  it('6) filters empty tags, rejects bad back/tag photos, rejects arrays with 502, and keeps empty/invalid temps null', async () => {
    const front = makeFakePng(10);
    const t1 = makeFakePng(11);
    const t2 = makeFakePng(12);
    const t3 = makeFakePng(13);
    const t4 = makeFakePng(14);
    const oversized = makeOversizedPngDataUrl();

    const badPhotoCases = [
      { label: 'broken back', input: { frontImage: front, backImage: 'broken' } },
      { label: 'oversized back', input: { frontImage: front, backImage: oversized } },
      { label: 'broken tag', input: { frontImage: front, tagImages: ['', t1, 'broken'] } },
      { label: 'oversized tag', input: { frontImage: front, tagImages: [t1, oversized] } },
      { label: 'non-string tag', input: { frontImage: front, tagImages: [123] } },
    ];
    let callCount = 0;
    geminiClient.models.generateContent = async () => {
      callCount += 1;
      return { text: '{}' };
    };
    try {
      for (const tc of badPhotoCases) {
        await assert.rejects(
          () => analyzeGarmentPhotos(tc.input),
          (err: unknown) => (err as { status?: number })?.status === 400,
          tc.label
        );
      }
      assert.equal(callCount, 0, 'provider must not be called for invalid back/tag images');

      let seenParts: Array<{ inlineData?: { data?: string } }> = [];
      geminiClient.models.generateContent = async (req: unknown) => {
        const contents = (req as { contents?: { parts?: Array<{ inlineData?: { data?: string } }> } })
          .contents;
        seenParts = contents?.parts || [];
        return {
          text: JSON.stringify({
            name_ko: '니트',
            name_en: 'Knit',
            category: 'top',
            subcategory: 'knit',
            color_name: '네이비',
            color_hex: '#112233',
            material: 'Wool',
            fit: 'regular',
            seasons: ['가을'],
            thickness: 'medium',
          }),
        };
      };
      const tagRes = await analyzeGarmentPhotos({
        frontImage: front,
        tagImages: ['', null, '   ', t1, t2, t3, t4],
      });
      assert.equal(tagRes.has_tag_images, true);
      const inlineDataParts = seenParts.filter((p) => p.inlineData?.data);
      assert.equal(inlineDataParts.length, 4);
      const b64Of = (dataUrl: string) => dataUrl.split(',')[1];
      assert.deepEqual(
        inlineDataParts.map((p) => p.inlineData?.data),
        [front, t1, t2, t3].map(b64Of)
      );

      for (const arrText of ['[]', '[{"category":"top"}]']) {
        geminiClient.models.generateContent = async () => ({ text: arrText });
        await assert.rejects(
          () => analyzeGarmentPhotos({ frontImage: front }),
          (err: unknown) => (err as { status?: number })?.status === 502,
          arrText
        );
      }

      const tempCases: Array<{
        label: string;
        min_temp: unknown;
        max_temp: unknown;
        expectedMin: number | null;
        expectedMax: number | null;
      }> = [
        { label: 'nulls stay null', min_temp: null, max_temp: null, expectedMin: null, expectedMax: null },
        { label: 'empty strings stay null', min_temp: '', max_temp: '   ', expectedMin: null, expectedMax: null },
        { label: 'omitted stay null', min_temp: undefined, max_temp: undefined, expectedMin: null, expectedMax: null },
        { label: 'invalid stay null', min_temp: false, max_temp: 'abc', expectedMin: null, expectedMax: null },
        { label: 'zeros kept', min_temp: 0, max_temp: 0, expectedMin: 0, expectedMax: 0 },
        { label: 'min above max dropped', min_temp: 25, max_temp: 10, expectedMin: null, expectedMax: null },
        { label: 'raw min above max dropped', min_temp: 40, max_temp: 38, expectedMin: null, expectedMax: null },
        { label: 'valid range kept', min_temp: 8, max_temp: 20, expectedMin: 8, expectedMax: 20 },
      ];
      for (const tc of tempCases) {
        geminiClient.models.generateContent = async () => ({
          text: JSON.stringify({
            name_ko: '셔츠',
            name_en: 'Shirt',
            category: 'top',
            subcategory: 'shirt',
            color_name: '화이트',
            color_hex: '#FFFFFF',
            material: 'Cotton',
            fit: 'regular',
            seasons: ['봄'],
            thickness: 'thin',
            ...(tc.min_temp !== undefined ? { min_temp: tc.min_temp } : {}),
            ...(tc.max_temp !== undefined ? { max_temp: tc.max_temp } : {}),
          }),
        });
        const out = await analyzeGarmentPhotos({ frontImage: front });
        assert.equal(out.min_temp, tc.expectedMin, tc.label);
        assert.equal(out.max_temp, tc.expectedMax, tc.label);
      }
    } finally {
      geminiClient.models.generateContent = originalGenerateContent;
    }
  });

  it('7) never passes AI provider 4xx text through ingest routes', async () => {
    const png = makeFakePng(90);
    const cases = [
      {
        route: '/garments/vision-analyze',
        body: { front_image: png },
        status: 400,
        leak: 'AIzaSyTestLeak001',
        providerMsg: 'API key not valid: AIzaSyTestLeak001',
        fallback: 'AI 의류 분석 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
      },
      {
        route: '/garments/web-lookup',
        body: { brand: 'TestBrand', product_code: 'TB-1' },
        status: 403,
        leak: 'secret-leak-002',
        providerMsg: 'Permission denied using apiKey=secret-leak-002',
        fallback: '공식 상품 검색 중 오류가 발생했습니다.',
      },
      {
        route: '/garments/studio-cutout',
        body: { image_data: png },
        status: 401,
        leak: 'secret-leak-003',
        providerMsg: 'Invalid x-goog-api-key header secret-leak-003',
        fallback: 'AI 스튜디오 배경 제거 보정 중 일시적인 오류가 발생했습니다.',
      },
      {
        route: '/garments/tag-inspect',
        body: { manual_query: 'COS coat 123' },
        status: 429,
        leak: 'secret-leak-004',
        providerMsg: 'Quota exceeded for credential secret-leak-004',
        fallback: '택·바코드 공식 정보 조회 중 오류가 발생했습니다.',
      },
      {
        route: '/garments/screenshot-ingest',
        body: { screenshots: [png] },
        status: 400,
        leak: 'secret-leak-005',
        providerMsg: 'Bad upstream payload echoing secret-leak-005',
        fallback: '쇼핑몰 캡처 분석 중 오류가 발생했습니다.',
      },
    ];

    try {
      for (const tc of cases) {
        geminiClient.models.generateContent = async () => {
          throw Object.assign(new Error(tc.providerMsg), { status: tc.status });
        };
        const res = await api('POST', tc.route, ingestUser.token, tc.body);
        assert.equal(res.status, tc.status, tc.route);
        const msg = String(res.json.error || '');
        assert.equal(msg, tc.fallback, tc.route);
        assert.equal(msg.includes(tc.leak), false, tc.route);
      }
    } finally {
      geminiClient.models.generateContent = originalGenerateContent;
    }
  });
});
