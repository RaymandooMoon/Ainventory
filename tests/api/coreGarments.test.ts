import sharp from 'sharp';
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { persistClosetAiTurn } from '../../server/closetAiHistoryRepository.js';
import {
  type CoreApiContext,
  type TestUser,
  LIVE_FRAME_B,
  MAX_IMAGE_BYTES,
  MAX_RECEIPT_BYTES,
  OFFICIAL_TOKEN_TTL_MS,
  TINY_PNG_DATA_URL,
  baseGarment,
  makeImageDataUrl,
  makeOfficialSnapshot,
  startCoreApiServer,
} from '../helpers/coreApi.ts';

const GENERAL_VISION_ERR = 'AI 의류 분석 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.';
const FAKE_KEY = 'fake-gemini-key-for-core-tests';

type PostCase = { name: string; actor?: string; closet?: string; now?: number; body: Record<string, unknown>; status: number; code?: string; error?: string; expect?: Record<string, unknown> };
type HttpCase = { name: string; method: string; url: string; token?: string; headers?: Record<string, string>; body?: Record<string, unknown>; status: number; code?: string };

function assertFields(actual: Record<string, any>, expected: Record<string, unknown>, label: string) {
  for (const [key, value] of Object.entries(expected)) {
    assert.deepEqual(actual[key], value, `${label}.${key}`);
  }
}

describe('core garment registration flows', () => {
  let ctx: CoreApiContext;
  let alice: TestUser;
  let bob: TestUser;
  let siteDemoToken = '';

  before(async () => {
    ctx = await startCoreApiServer();
    alice = await ctx.registerUser('core-alice@example.com', 'Alice');
    bob = await ctx.registerUser('core-bob@example.com', 'Bob');
    // Photo recognition, live capture and receipts reach the AI only with the member's consent.
    for (const member of [alice, bob]) {
      const consent = await ctx.request('POST', '/api/auth/ai-consent', {
        token: member.token,
        body: { granted: true },
      });
      assert.equal(consent.status, 200);
    }
    siteDemoToken = await ctx.loginSiteDemo();
  });

  after(async () => {
    await ctx.close();
  });

  it('2. validates name, category, status, price, wear_count, and memo on POST /garments', async () => {
    const cases: PostCase[] = [
      { name: 'blank name', body: { name: '' }, status: 400 },
      { name: 'whitespace name', body: { name: '   ' }, status: 400 },
      { name: 'null name', body: { name: null }, status: 400 },
      { name: 'missing name', body: { name: undefined }, status: 400 },
      { name: 'zero name', body: { name: 0 }, status: 400 },
      { name: 'name 120 chars', body: { name: 'a'.repeat(120) }, status: 201, expect: { name: 'a'.repeat(120) } },
      { name: 'name 121 chars', body: { name: 'a'.repeat(121) }, status: 201, expect: { name: 'a'.repeat(120) } },
      { name: 'blank category', body: { category: '' }, status: 400, code: 'CATEGORY_REQUIRED' },
      { name: 'whitespace category', body: { category: '   ' }, status: 400, code: 'CATEGORY_REQUIRED' },
      { name: 'status active', body: { status: 'active' }, status: 201, expect: { status: 'active' } },
      { name: 'status trimmed case', body: { status: '  Donated  ' }, status: 201, expect: { status: 'donated' } },
      { name: 'status sold', body: { status: 'sold' }, status: 201, expect: { status: 'sold' } },
      { name: 'status archived', body: { status: 'archived' }, status: 201, expect: { status: 'archived' } },
      { name: 'status blank', body: { status: '' }, status: 400, code: 'INVALID_GARMENT_STATUS' },
      { name: 'status unknown', body: { status: 'pending' }, status: 400, code: 'INVALID_GARMENT_STATUS' },
      { name: 'status null', body: { status: null }, status: 400, code: 'INVALID_GARMENT_STATUS' },
      { name: 'status number', body: { status: 1 }, status: 400, code: 'INVALID_GARMENT_STATUS' },
      { name: 'wishlist overrides status and wear', closet: alice.wishlistClosetKey, body: { status: 'bad', wear_count: 5 }, status: 201, expect: { status: 'wishlist', wear_count: 0 } },
      { name: 'negative price clamps to 0', body: { price: -1 }, status: 201, expect: { price: 0 } },
      { name: 'string price rejected', body: { price: 'abc' }, status: 400, error: '가격은 유한한 숫자여야 합니다.' },
      { name: 'zero price kept', body: { price: 0 }, status: 201, expect: { price: 0 } },
      { name: 'positive price kept', body: { price: 1 }, status: 201, expect: { price: 1 } },
      { name: 'negative wear_count clamps to 0', body: { wear_count: -1 }, status: 201, expect: { wear_count: 0 } },
      { name: 'string wear_count rejected', body: { wear_count: 'abc' }, status: 400, error: '착용 횟수는 정수여야 합니다.' },
      { name: 'positive wear_count kept', body: { wear_count: 3 }, status: 201, expect: { wear_count: 3 } },
      { name: 'memo 500 chars', body: { memo: 'm'.repeat(500) }, status: 201, expect: { memo: 'm'.repeat(500) } },
      { name: 'memo 501 chars truncated', body: { memo: 'm'.repeat(501) }, status: 201, expect: { memo: 'm'.repeat(500) } },
      { name: 'empty memo overrides notes', body: { memo: '', notes: 'keep' }, status: 201, expect: { notes: '' } },
      { name: 'notes fallback truncated', body: { notes: '  ' + 'n'.repeat(501) }, status: 201, expect: { notes: 'n'.repeat(500) } },
    ];
    const countGarments = async (closetOwner: string) => {
      const row = await ctx.db
        .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
        .get(closetOwner);
      return Number(row?.cnt ?? 0);
    };
    for (const tc of cases) {
      const targetCloset = tc.closet ?? alice.defaultCloset;
      const beforeCount = tc.status === 400 ? await countGarments(targetCloset) : 0;
      const res = await ctx.request('POST', '/api/garments', {
        token: alice.token,
        body: baseGarment(targetCloset, tc.body),
      });
      assert.equal(res.status, tc.status, tc.name);
      if (tc.code) assert.equal(res.body.code, tc.code, tc.name);
      if (tc.error) assert.equal(res.body.error, tc.error, tc.name);
      if (tc.expect) assertFields(res.body.garment, tc.expect, tc.name);
      if (tc.status === 400) assert.equal(await countGarments(targetCloset), beforeCount, `${tc.name} saved nothing`);
    }
  });

  it('3. enforces official_lookup_token ownership, expiry boundary, size, and field locking', async () => {
    const t0 = Date.now();
    const aliceToken = await ctx.withFixedNow(t0, async () =>
      ctx.official.issueOfficialSnapshotToken(alice.id, makeOfficialSnapshot())
    );
    const cases: PostCase[] = [
      { name: 'forged token', actor: alice.token, body: { official_lookup_token: 'off_forged', size: 'M' }, status: 400, code: 'OFFICIAL_TOKEN_EXPIRED' },
      { name: 'wrong type token', actor: alice.token, body: { official_lookup_token: 123, size: 'M' }, status: 400, code: 'OFFICIAL_TOKEN_EXPIRED' },
      { name: 'another member token', actor: bob.token, body: { official_lookup_token: aliceToken, size: 'M' }, status: 400, code: 'OFFICIAL_TOKEN_EXPIRED' },
      { name: 'blank size', actor: alice.token, now: t0, body: { official_lookup_token: aliceToken, size: '' }, status: 400 },
      { name: 'null size', actor: alice.token, now: t0, body: { official_lookup_token: aliceToken, size: null }, status: 400 },
      { name: 'disallowed size', actor: alice.token, now: t0, body: { official_lookup_token: aliceToken, size: 'XXXL' }, status: 400 },
      {
        name: 'valid 1ms before expiry overrides tamper',
        actor: alice.token,
        now: t0 + OFFICIAL_TOKEN_TTL_MS - 1,
        body: { closet_owner: alice.defaultCloset, official_lookup_token: aliceToken, size: 'M', name: 'TAMPER', brand: 'FAKE', official_locked: 0 },
        status: 201,
        expect: { closet_owner: alice.wishlistClosetKey, official_locked: true, name: '메리노 울 니트', brand: 'COS', ownership_proof_method: 'none' },
      },
      { name: 'expired at TTL', actor: alice.token, now: t0 + OFFICIAL_TOKEN_TTL_MS, body: { official_lookup_token: aliceToken, size: 'M' }, status: 400, code: 'OFFICIAL_TOKEN_EXPIRED' },
      {
        name: 'whitespace token falls back to unlocked existing',
        actor: alice.token,
        body: { closet_owner: alice.defaultCloset, name: '일반 셔츠', category: 'top', official_lookup_token: '   ', official_locked: 1 },
        status: 201,
        expect: { official_locked: false, acquisition_type: 'existing' },
      },
    ];
    for (const tc of cases) {
      const run = () => ctx.request('POST', '/api/garments', { token: tc.actor, body: tc.body });
      const res = tc.now !== undefined ? await ctx.withFixedNow(tc.now, run) : await run();
      assert.equal(res.status, tc.status, tc.name);
      if (tc.code) assert.equal(res.body.code, tc.code, tc.name);
      if (tc.expect) assertFields(res.body.garment, tc.expect, tc.name);
    }
  });

  it('4. enforces ownership proof, replay blocking, and receipt limits for official closet saves', async () => {
    const snap = () => ctx.official.issueOfficialSnapshotToken(alice.id, makeOfficialSnapshot());
    const aliceProof = await ctx.mintCaptureProof(alice.token);
    const bobProof = await ctx.mintCaptureProof(bob.token);
    const storeCheckProof = await ctx.mintCaptureProof(alice.token, 'store_check');
    const fakeMagic = `data:image/png;base64,${Buffer.alloc(40, 0).toString('base64')}`;

    const cases: PostCase[] = [
      { name: 'closet save without proof', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M' }, status: 403, code: 'OWNERSHIP_PROOF_REQUIRED' },
      { name: 'whitespace proof tokens', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', captureProofToken: '  ', receipt_image_data: '  ' }, status: 403, code: 'OWNERSHIP_PROOF_REQUIRED' },
      { name: 'missing proof image', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', captureProofToken: aliceProof.token }, status: 422, code: 'POSSESSION_PROOF_IMAGE_REQUIRED' },
      { name: 'forged proof token', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', captureProofToken: 'pop1.bad.sig', original_front_data: aliceProof.frameA }, status: 422, code: 'POSSESSION_PROOF_INVALID' },
      { name: 'wrong user proof token', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', captureProofToken: bobProof.token, original_front_data: bobProof.frameA }, status: 403, code: 'POSSESSION_PROOF_USER_MISMATCH' },
      { name: 'wrong purpose proof token', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', captureProofToken: storeCheckProof.token, original_front_data: storeCheckProof.frameA }, status: 422, code: 'POSSESSION_PROOF_PURPOSE_MISMATCH' },
      { name: 'mismatched proof image hash', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', captureProofToken: aliceProof.token, original_front_data: LIVE_FRAME_B }, status: 422, code: 'POSSESSION_PROOF_HASH_MISMATCH' },
      { name: 'valid live camera proof', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', captureProofToken: aliceProof.token, original_front_data: aliceProof.frameA }, status: 201, expect: { ownership_proof_method: 'live_camera' } },
      { name: 'reused live camera proof', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', captureProofToken: aliceProof.token, original_front_data: aliceProof.frameA }, status: 409, code: 'POSSESSION_PROOF_REPLAYED' },
      { name: 'receipt invalid text', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', receipt_image_data: 'not-an-image' }, status: 400, code: 'INVALID_RECEIPT_IMAGE' },
      { name: 'receipt invalid magic', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', receipt_image_data: fakeMagic }, status: 400, code: 'INVALID_RECEIPT_IMAGE' },
      { name: 'receipt too short (<32B)', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', receipt_image_data: makeImageDataUrl('png', 20) }, status: 400, code: 'INVALID_RECEIPT_IMAGE' },
      { name: 'receipt exactly 4MB', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', receipt_image_data: makeImageDataUrl('png', MAX_RECEIPT_BYTES) }, status: 201, expect: { ownership_proof_method: 'none' } },
      { name: 'receipt 4MB + 1 byte', body: { save_target: 'closet', official_lookup_token: snap(), size: 'M', receipt_image_data: makeImageDataUrl('png', MAX_RECEIPT_BYTES + 1) }, status: 413, code: 'RECEIPT_IMAGE_TOO_LARGE' },
    ];
    for (const tc of cases) {
      const res = await ctx.request('POST', '/api/garments', { token: alice.token, body: tc.body });
      assert.equal(res.status, tc.status, tc.name);
      if (tc.code) assert.equal(res.body.code, tc.code, tc.name);
      if (tc.expect) assertFields(res.body.garment, tc.expect, tc.name);
    }
  });

  it('5. isolates member closets, sample account, and foreign upload attachments', async () => {
    const bobUpload = await ctx.request('POST', '/api/garments', {
      token: bob.token,
      body: baseGarment(bob.defaultCloset, { image_data: TINY_PNG_DATA_URL }),
    });
    assert.equal(bobUpload.status, 201);
    const bobUrl = String(bobUpload.body.garment.image_url);
    const bobFile = path.basename(bobUrl);

    const cases: HttpCase[] = [
      { name: 'anon POST /garments', method: 'POST', url: '/api/garments', body: baseGarment(alice.defaultCloset), status: 401 },
      { name: 'sample guest POST /garments', method: 'POST', url: '/api/garments', headers: { 'X-Demo-Mode': 'sample' }, body: baseGarment('sample'), status: 401 },
      { name: 'site_demo POST /garments', method: 'POST', url: '/api/garments', token: siteDemoToken, body: baseGarment('sample'), status: 403, code: 'PERMISSION_DENIED' },
      { name: 'site_demo GET sample', method: 'GET', url: '/api/garments?closet=sample', token: siteDemoToken, status: 200 },
      { name: 'site_demo GET member closet', method: 'GET', url: `/api/garments?closet=${alice.defaultCloset}`, token: siteDemoToken, status: 403 },
      { name: 'anon POST vision-analyze', method: 'POST', url: '/api/garments/vision-analyze', body: { front_image: TINY_PNG_DATA_URL }, status: 401 },
      { name: 'site_demo POST vision-analyze', method: 'POST', url: '/api/garments/vision-analyze', token: siteDemoToken, body: { front_image: TINY_PNG_DATA_URL }, status: 403, code: 'PERMISSION_DENIED' },
      { name: 'alice POST bob closet', method: 'POST', url: '/api/garments', token: alice.token, body: baseGarment(bob.defaultCloset), status: 403 },
      { name: 'alice POST bob wishlist', method: 'POST', url: '/api/garments', token: alice.token, body: baseGarment(bob.wishlistClosetKey), status: 403 },
      { name: 'alice POST sample', method: 'POST', url: '/api/garments', token: alice.token, body: baseGarment('sample'), status: 403 },
      { name: 'alice GET bob closet', method: 'GET', url: `/api/garments?closet=${bob.defaultCloset}`, token: alice.token, status: 403 },
      { name: 'alice GET bob wishlist', method: 'GET', url: `/api/garments?closet=${bob.wishlistClosetKey}`, token: alice.token, status: 403 },
      { name: 'alice uses bob image_url', method: 'POST', url: '/api/garments', token: alice.token, body: baseGarment(alice.defaultCloset, { image_url: bobUrl }), status: 403 },
      { name: 'alice uses bob back_image_url', method: 'POST', url: '/api/garments', token: alice.token, body: baseGarment(alice.defaultCloset, { back_image_url: bobUrl }), status: 403 },
      { name: 'alice signed-url bob file', method: 'GET', url: `/api/uploads/signed-url/${bobFile}`, token: alice.token, status: 404 },
      { name: 'site_demo signed-url bob file', method: 'GET', url: `/api/uploads/signed-url/${bobFile}`, token: siteDemoToken, status: 403 },
      { name: 'bob signed-url own file', method: 'GET', url: `/api/uploads/signed-url/${bobFile}`, token: bob.token, status: 200 },
    ];
    for (const tc of cases) {
      const res = await ctx.request(tc.method, tc.url, { token: tc.token, headers: tc.headers, body: tc.body });
      assert.equal(res.status, tc.status, tc.name);
      if (tc.code) assert.equal(res.body.code, tc.code, tc.name);
    }
  });

  it('7. validates image data URL limits/types and resolveOwnedUploadUrl ownership', async () => {
    const decodeCases: Array<{ name: string; input: unknown; ok: boolean; status?: number; ext?: string }> = [
      { name: 'PNG exact 5MB', input: makeImageDataUrl('png', MAX_IMAGE_BYTES), ok: true, ext: 'png' },
      { name: 'PNG 5MB + 1B', input: makeImageDataUrl('png', MAX_IMAGE_BYTES + 1), ok: false, status: 413 },
      { name: 'JPEG exact 5MB', input: makeImageDataUrl('jpeg', MAX_IMAGE_BYTES), ok: true, ext: 'jpg' },
      { name: 'JPEG 5MB + 1B', input: makeImageDataUrl('jpeg', MAX_IMAGE_BYTES + 1), ok: false, status: 413 },
      { name: 'WebP exact 5MB', input: makeImageDataUrl('webp', MAX_IMAGE_BYTES), ok: true, ext: 'webp' },
      { name: 'WebP 5MB + 1B', input: makeImageDataUrl('webp', MAX_IMAGE_BYTES + 1), ok: false, status: 413 },
      { name: 'image/jpg mime alias', input: makeImageDataUrl('jpeg', 64, 0x42, 'image/jpg'), ok: true, ext: 'jpg' },
      { name: 'svg mime rejected', input: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', ok: false, status: 400 },
      { name: 'gif mime rejected', input: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', ok: false, status: 400 },
      { name: 'non-image mime', input: 'data:text/plain;base64,aGVsbG8=', ok: false, status: 400 },
      { name: 'empty string', input: '', ok: false, status: 400 },
      { name: 'null input', input: null, ok: false, status: 400 },
      { name: 'number input', input: 42, ok: false, status: 400 },
      { name: 'corrupt base64 chars', input: 'data:image/png;base64,!!!invalid!!!', ok: false, status: 400 },
      { name: 'empty base64 payload', input: 'data:image/png;base64,', ok: false, status: 400 },
      { name: 'bad magic bytes', input: 'data:image/png;base64,AAAA', ok: false, status: 400 },
      { name: 'truncated PNG header', input: 'data:image/png;base64,iVBORw==', ok: false, status: 400 },
    ];
    for (const tc of decodeCases) {
      const res = ctx.media.validateAndDecodeDataUrl(tc.input);
      assert.equal(res.ok, tc.ok, tc.name);
      if (tc.ok) assert.equal(res.ext, tc.ext, tc.name);
      else assert.equal(res.status, tc.status, tc.name);
    }

    await ctx.db
      .prepare('INSERT INTO garments (closet_owner, name, category, subcategory, color_name, color_hex, image_url, receipt_image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(alice.defaultCloset, 'Receipt', 'top', 'shirt', '백', '#FFFFFF', '/seed/white-shirt.jpg', '/uploads/receipt-owned-a.png');
    await ctx.db
      .prepare('INSERT INTO shopping_checks (closet_owner, image_url, candidate_name, category, subcategory, color_name, color_hex, verdict) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(alice.defaultCloset, '/uploads/check-owned-a.webp', 'Check', 'top', 'shirt', '백', '#FFFFFF', 'buy');

    const ownUuid = `/uploads/${alice.defaultCloset}-11111111-1111-4111-8111-111111111111.png`;
    const bobUuid = `/uploads/${bob.defaultCloset}-22222222-2222-4222-8222-222222222222.png`;
    const urlCases: Array<{ name: string; url: string; owner: string; ok: boolean; status?: number }> = [
      { name: 'traversal blocked', url: '/uploads/../secret.png', owner: alice.defaultCloset, ok: false, status: 400 },
      { name: 'nested path blocked', url: '/uploads/sub/file.png', owner: alice.defaultCloset, ok: false, status: 400 },
      { name: 'bad ext svg', url: '/uploads/file.svg', owner: alice.defaultCloset, ok: false, status: 400 },
      { name: 'jpeg ext rejected', url: '/uploads/file.jpeg', owner: alice.defaultCloset, ok: false, status: 400 },
      { name: 'own UUID prefix without a record', url: ownUuid, owner: alice.defaultCloset, ok: false, status: 403 },
      { name: 'other UUID prefix', url: bobUuid, owner: alice.defaultCloset, ok: false, status: 403 },
      { name: 'own garments receipt ref', url: '/uploads/receipt-owned-a.png', owner: alice.defaultCloset, ok: true },
      { name: 'other garments receipt ref', url: '/uploads/receipt-owned-a.png', owner: bob.defaultCloset, ok: false, status: 403 },
      { name: 'own shopping_checks ref', url: '/uploads/check-owned-a.webp', owner: alice.defaultCloset, ok: true },
      { name: 'other shopping_checks ref', url: '/uploads/check-owned-a.webp', owner: bob.defaultCloset, ok: false, status: 403 },
      { name: 'unowned upload ref', url: '/uploads/unknown-owner.png', owner: alice.defaultCloset, ok: false, status: 403 },
    ];
    for (const tc of urlCases) {
      const res = await ctx.media.saveDataUrlImage(tc.url, tc.owner, '');
      assert.equal(res.ok, tc.ok, tc.name);
      if (tc.ok) assert.equal(res.url, tc.url, tc.name);
      else assert.equal(res.status, tc.status, tc.name);
    }
  });

  it('8. cleans up saved receipt and front files when back photo or DB insert fails', async () => {
    const origPutUpload = ctx.storage.putUpload;
    const origDeleteUpload = ctx.storage.deleteUpload;
    const savedUrls: string[] = [];
    const deletedFiles = new Set<string>();
    const dbExec = (ctx.db as unknown as { exec: (sql: string) => Promise<void> }).exec.bind(ctx.db);
    const countBobGarments = async () => {
      const row = await ctx.db
        .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
        .get(bob.defaultCloset);
      return Number(row?.cnt ?? 0);
    };
    const assertCleaned = async (urls: string[], label: string) => {
      assert.equal(urls.length, 2, `${label}: expected receipt + front uploads`);
      for (const url of urls) {
        const filename = path.basename(url);
        assert.equal(deletedFiles.has(filename), true, `${label}: ${filename} not deleted`);
        const queued = await ctx.db
          .prepare('SELECT storage_key FROM pending_storage_deletions WHERE storage_key = ?')
          .get(`uploads/${filename}`);
        assert.equal(queued, undefined, `${label}: ${filename} should not be queued`);
      }
    };
    const receiptData = makeImageDataUrl('png', 128);
    const frontData = makeImageDataUrl('png', 128, 0x42);

    ctx.storage.putUpload = async (filename, buffer, contentType) => {
      const stored = await origPutUpload(filename, buffer, contentType);
      savedUrls.push(stored.url);
      return stored;
    };
    ctx.storage.deleteUpload = async (filename) => {
      deletedFiles.add(filename);
      return origDeleteUpload(filename);
    };
    try {
      const beforeBackFail = await countBobGarments();
      savedUrls.length = 0;
      deletedFiles.clear();
      const badBackToken = ctx.official.issueOfficialSnapshotToken(
        bob.id,
        makeOfficialSnapshot({
          front_image_data: frontData,
          back_image_data: 'https://evil.example/bad-back.png',
        })
      );
      const backFailRes = await ctx.request('POST', '/api/garments', {
        token: bob.token,
        body: {
          save_target: 'closet',
          official_lookup_token: badBackToken,
          size: 'M',
          receipt_image_data: receiptData,
        },
      });
      assert.equal(backFailRes.status, 400);
      assert.equal(await countBobGarments(), beforeBackFail);
      await assertCleaned(savedUrls, 'bad back photo');

      const beforeDbFail = await countBobGarments();
      savedUrls.length = 0;
      deletedFiles.clear();
      await dbExec(
        `CREATE TRIGGER trg_fail_core_garment_insert
         BEFORE INSERT ON garments
         BEGIN
           SELECT RAISE(ABORT, 'forced insert failure');
         END;`
      );
      try {
        const dbFailToken = ctx.official.issueOfficialSnapshotToken(
          bob.id,
          makeOfficialSnapshot({ front_image_data: frontData })
        );
        const dbFailRes = await ctx.request('POST', '/api/garments', {
          token: bob.token,
          body: {
            save_target: 'closet',
            official_lookup_token: dbFailToken,
            size: 'M',
            receipt_image_data: receiptData,
          },
        });
        assert.equal(dbFailRes.status, 500);
        assert.equal(await countBobGarments(), beforeDbFail);
        await assertCleaned(savedUrls, 'DB insert failure');
      } finally {
        await dbExec('DROP TRIGGER IF EXISTS trg_fail_core_garment_insert;');
      }
    } finally {
      ctx.storage.putUpload = origPutUpload;
      ctx.storage.deleteUpload = origDeleteUpload;
    }
  });

  it('normalizes garment and care photos on create and edit', async () => {
    const { storage } = await import('../../server/db.js');
    for (const format of ['jpeg', 'png', 'webp'] as const) {
      const original = await sharp({
        create: { width: 24, height: 12, channels: 4, background: '#33669980' },
      }).withMetadata({ orientation: 6 }).withExifMerge({
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '12/1 34/1 56/1',
          GPSLongitudeRef: 'E', GPSLongitude: '11/1 22/1 33/1' },
      }).toFormat(format).toBuffer();
      const metadata = await sharp(original).metadata();
      assert.ok(metadata.exif?.includes(Buffer.from('0c0000000100000022000000', 'hex')));
      assert.equal(metadata.orientation, 6);
      const url = `data:image/${format};base64,${original.toString('base64')}`;
      const details = { care_profile: { careLabelImageUrl: url } };
      const created = await ctx.request('POST', '/api/garments', {
        token: alice.token, body: baseGarment(alice.defaultCloset, { image_data: url, garment_details: details }),
      });
      assert.equal(created.status, 201);
      const id = created.body.garment.id;
      const edited = await ctx.request('PATCH', `/api/garments/${id}`, {
        token: alice.token, body: { garment_details: JSON.stringify(details) },
      });
      assert.equal(edited.status, 200);
      const file = await storage.readUploadBuffer(path.basename(created.body.garment.image_url));
      assert.ok(file);
      assert.equal(file.contentType, `image/${format}`);
      const outputs = [file.buffer];
      for (const { body } of [created, edited]) {
        assert.ok(!JSON.stringify(body).includes(original.toString('base64')));
        const label = body.garment.garment_details.care_profile.careLabelImageUrl;
        assert.equal(JSON.parse(body.garment.garment_details_json).care_profile.careLabelImageUrl, label);
        outputs.push(Buffer.from(label.split(',')[1], 'base64'));
      }
      for (const bytes of outputs) {
        const info = await sharp(bytes).metadata();
        assert.deepEqual([info.format, info.width, info.height], [format, 12, 24]);
        assert.ok(!info.orientation && !info.exif && !info.xmp && !info.iptc && !info.icc);
        if (format !== 'jpeg') assert.equal((await sharp(bytes).raw().toBuffer())[3], 128);
      }
    }
  });

  function syntheticLabel(width: number, height: number) {
    const pixels = Buffer.alloc(width * height * 3);
    let seed = 1;
    for (let i = 0; i < pixels.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels[i] = seed >>> 24;
    }
    return sharp(pixels, { raw: { width, height, channels: 3 } }).withMetadata({ orientation: 6 });
  }

  for (const format of ['jpeg', 'webp'] as const) {
    it(`fits a compressed ${format} care label within the inline budget`, async () => {
      const input = await syntheticLabel(480, 360).toFormat(format, { quality: format === 'jpeg' ? 54 : 45 }).toBuffer();
      const prefix = `data:image/${format};base64,`;
      const url = prefix + input.toString('base64');
      assert.ok(url.length <= 120000);
      const first = await sharp(input).autoOrient().toFormat(format, { quality: 90 }).toBuffer();
      assert.ok(prefix.length + first.toString('base64').length > 120000);
      const result = await ctx.request('POST', '/api/garments', {
        token: alice.token, body: baseGarment(alice.defaultCloset, {
          garment_details: { care_profile: { careLabelImageUrl: url } },
        }),
      });
      assert.equal(result.status, 201);
      const saved = result.body.garment.garment_details.care_profile.careLabelImageUrl;
      assert.ok(saved.startsWith(prefix) && saved.length <= 120000);
      assert.ok(!JSON.stringify(result.body).includes(url));
      const info = await sharp(Buffer.from(saved.slice(prefix.length), 'base64')).metadata();
      assert.equal(info.format, format);
      assert.ok(info.height > info.width && !info.exif && !info.orientation && !info.icc);
    });
  }

  it('preserves an echoed official care profile while editing notes', async () => {
    const input = await syntheticLabel(100, 80).jpeg().toBuffer();
    const created = await ctx.request('POST', '/api/garments', {
      token: alice.token, body: baseGarment(alice.defaultCloset, {
        garment_details: { care_profile: { careLabelImageUrl: 'data:image/jpeg;base64,' + input.toString('base64') } },
      }),
    });
    assert.equal(created.status, 201);
    const { id, garment_details } = created.body.garment;
    for (const field of ['care_profile', 'garment_details']) {
      await ctx.db.prepare('UPDATE garments SET official_locked = 1, locked_fields_json = ? WHERE id = ?')
        .run(JSON.stringify([field]), id);
      const result = await ctx.request('PATCH', `/api/garments/${id}`, {
        token: alice.token, body: { notes: field, garment_details },
      });
      assert.equal(result.status, 200);
      assert.equal(result.body.garment.notes, field);
      const row = await ctx.db.prepare('SELECT garment_details_json FROM garments WHERE id = ?').get(id);
      assert.ok(JSON.parse(String(row?.garment_details_json)).care_profile.careLabelImageUrl ===
        garment_details.care_profile.careLabelImageUrl);
      const changed = await ctx.request('PATCH', `/api/garments/${id}`, {
        token: alice.token, body: { garment_details: { care_profile: { careLabelImageUrl: null } } },
      });
      assert.equal(changed.status, 403);
    }
  });

  it('rejects unreadable and oversized photos before writing uploads', async (t) => {
    const writes = t.mock.method(ctx.storage, 'putUpload');
    const wide = await sharp({ create: { width: 16385, height: 1, channels: 3, background: 'red' } }).png().toBuffer();
    const large = await sharp({ create: { width: 7100, height: 7100, channels: 3, background: 'red' } }).png().toBuffer();
    for (const [mime, bytes, status] of [
      ['png', wide, 413], ['png', large, 413],
      ['png', wide.subarray(0, 40), 400],
      ['jpeg', Buffer.from([255, 216, 255, 224]), 400],
      ['webp', Buffer.from('RIFF0000WEBP'), 400],
    ] as const) {
      const url = `data:image/${mime};base64,${bytes.toString('base64')}`;
      for (const fields of [{ image_data: url }, { garment_details: { care_profile: { careLabelImageUrl: url } } }]) {
        const result = await ctx.request('POST', '/api/garments', {
          token: alice.token, body: baseGarment(alice.defaultCloset, fields),
        });
        assert.equal(result.status, status);
      }
    }
    assert.equal(writes.mock.callCount(), 0);
  });

  it('9. checks API key first and validates photo requirements, 3-tag cap, and 5 MB limits in analyzeGarmentPhotos', async () => {
    await ctx.withGeminiMock(null, null, async () => {
      await assert.rejects(() => ctx.vision.analyzeGarmentPhotos({}), (err: Error & { status?: number }) => err.status === 503);
      const res = await ctx.request('POST', '/api/garments/vision-analyze', { token: alice.token, body: {} });
      assert.equal(res.status, 503);
      assert.equal(res.body.error, GENERAL_VISION_ERR);
    });

    const png5mb = makeImageDataUrl('png', MAX_IMAGE_BYTES);
    const png5mbPlus1 = makeImageDataUrl('png', MAX_IMAGE_BYTES + 1);
    const reply = JSON.stringify({ name_ko: '니트', category: 'top', subcategory: 'knit', color_name: '흑', color_hex: '#111111', material: 'Wool', seasons: ['겨울'] });
    const cases: Array<{ name: string; input: Record<string, unknown>; status?: number; parts?: number; hasTag?: boolean; hasBack?: boolean }> = [
      { name: 'empty input', input: {}, status: 400 },
      { name: 'back only', input: { backImage: TINY_PNG_DATA_URL }, status: 400 },
      { name: 'bad front string', input: { frontImage: 'bad' }, status: 400 },
      { name: 'front 5MB + 1B', input: { frontImage: png5mbPlus1 }, status: 400 },
      { name: 'tag 5MB + 1B alone', input: { tagImages: [png5mbPlus1] }, status: 400 },
      { name: 'tagImages wrong type', input: { tagImages: 'not-array' }, status: 400 },
      { name: 'tag only succeeds', input: { tagImages: [TINY_PNG_DATA_URL] }, parts: 1, hasTag: true, hasBack: false },
      { name: 'front exact 5MB', input: { frontImage: png5mb }, parts: 1, hasTag: false, hasBack: false },
      { name: 'tag exact 5MB', input: { tagImages: [png5mb] }, parts: 1, hasTag: true, hasBack: false },
      { name: 'front + 3 tags', input: { frontImage: TINY_PNG_DATA_URL, tagImages: Array(3).fill(TINY_PNG_DATA_URL) }, parts: 4, hasTag: true, hasBack: false },
      { name: 'front + 4 tags capped at 3', input: { frontImage: TINY_PNG_DATA_URL, tagImages: Array(4).fill(TINY_PNG_DATA_URL) }, parts: 4, hasTag: true, hasBack: false },
      { name: 'front + back + 4 tags', input: { frontImage: TINY_PNG_DATA_URL, backImage: TINY_PNG_DATA_URL, tagImages: Array(4).fill(TINY_PNG_DATA_URL) }, parts: 5, hasTag: true, hasBack: true },
    ];
    for (const tc of cases) {
      let seenParts = 0;
      await ctx.withGeminiMock(FAKE_KEY, async (req) => {
        seenParts = req.contents.parts.filter((p: Record<string, unknown>) => 'inlineData' in p).length;
        return { text: reply };
      }, async () => {
        if (tc.status === 400) {
          await assert.rejects(() => ctx.vision.analyzeGarmentPhotos(tc.input), (err: Error & { status?: number }) => err.status === 400, tc.name);
        } else {
          const out = await ctx.vision.analyzeGarmentPhotos(tc.input);
          assert.equal(seenParts, tc.parts, tc.name);
          assert.equal(out.has_tag_images, tc.hasTag, tc.name);
          assert.equal(out.has_back_image, tc.hasBack, tc.name);
        }
      });
    }
  });

  it('blocks private and shared reads after a permission override while keeping sample access', async () => {
    const member = bob;
    const auth = { token: member.token };
    const shared = alice.defaultCloset;
    const created = await ctx.request('POST', '/api/garments', {
      ...auth, body: baseGarment(member.defaultCloset),
    });
    assert.equal(created.status, 201);
    await ctx.db.prepare(`INSERT INTO closet_members (closet_id, user_id, role)
      SELECT id, ?, 'editor' FROM closets WHERE closet_key = ?`).run(member.id, shared);
    try {
      const history = '/api/ai/closet-chat/sessions';
      const saveTurn = (closetKey: string) => persistClosetAiTurn(ctx.db, {
        userId: member.id, closetKey, requestedSessionId: null,
        userMessage: 'Outfit?', assistantReply: 'Shirt',
      });
      const personalTurn = await saveTurn(member.defaultCloset);
      const sampleTurn = await saveTurn('sample');
      assert.ok(personalTurn?.sessionId && sampleTurn?.sessionId);
      const personalPath = history + '/' + personalTurn.sessionId;
      assert.equal((await ctx.request('GET', personalPath, auth)).status, 200);
      const overview = await ctx.request('GET', '/api/closets', auth);
      assert.ok(overview.body.realClosets.length >= 2);
      assert.equal(overview.body.wishlistCloset.closetKey, member.wishlistClosetKey);
      for (const closet of [member.defaultCloset, shared]) {
        assert.equal((await ctx.request('GET', '/api/garments?closet=' + closet, auth)).status, 200);
      }
      await ctx.db.prepare(`INSERT INTO user_permission_overrides (user_id, permission_code, effect)
        VALUES (?, 'closet:read_own', 'deny')`).run(member.id);
      const hidden = await ctx.request('GET', '/api/closets', auth);
      assert.equal(hidden.status, 200);
      assert.deepEqual(hidden.body, { ok: true, realClosets: [], wishlistCloset: null });
      for (const path of [history, history + '?closetKey=' + shared, personalPath + '?closetKey=sample']) {
        assert.equal((await ctx.request('GET', path, auth)).status, 403, path);
      }
      const sampleHistory = await ctx.request('GET', history + '?closetKey=sample', auth);
      assert.deepEqual(sampleHistory.body.sessions.map((s: { id: string }) => s.id), [sampleTurn.sessionId]);
      assert.equal((await ctx.request('GET', history + '/' + sampleTurn.sessionId, auth)).status, 200);
      const item = '/api/garments/' + created.body.garment.id;
      for (const [method, path] of [['PATCH', item], ['POST', item + '/wear']]) {
        const result = await ctx.request(method, path, { ...auth, body: {} });
        assert.equal(result.status, 403, path);
        assert.equal(result.body.requiredPermission, 'closet:read_own');
      }
      for (const route of [
        'garments', 'garments?closet=' + shared, 'garments?closet=' + member.wishlistClosetKey,
        'garments/' + created.body.garment.id + '/life', 'garments/99999999/life', 'outfits', 'calendar', 'calendar/ics',
        'packing-lists', 'analytics', 'weather/recommendations?scenario=crisp_autumn',
        'laundry-basket', 'shopping/history', 'uploads/signed-url/photo.png',
      ]) {
        const res = await ctx.request('GET', '/api/' + route, auth);
        assert.equal(res.status, 403, route);
        assert.equal(res.body.code, 'PERMISSION_DENIED', route);
        assert.equal(res.body.requiredPermission, 'closet:read_own', route);
      }
      for (const [route, body] of [
        ['shopping/analyze', { save_history: false }], ['shopping/analyze', {}],
        ['garments/ensure-material-seeds', {}], ['outfits', { title: 'Set', item_ids: [created.body.garment.id] }],
        ['packing-lists', {}], ['garments/tag-inspect', {}], ['garments/url-ingest', {}],
        ['garments/screenshot-ingest', {}], ['ai/closet-chat', {}], ['ai/closet-chat/stream', {}],
      ] as const) {
        const res = await ctx.request('POST', '/api/' + route, { ...auth, body });
        assert.equal(res.status, 403, route);
        assert.equal(res.body.requiredPermission, 'closet:read_own', route);
      }
      // A day that is already logged comes back in the answer of a second write.
      const again = await ctx.request('POST', '/api/calendar', { ...auth, body: { worn_date: '2026-12-01', only_if_no_worn_log: true } });
      assert.equal(again.status, 403);
      assert.equal(again.body.requiredPermission, 'closet:read_own');
      assert.equal('log' in again.body, false);
      // An empty edit answers with the stored day, so it needs the read permission as well.
      assert.equal((await ctx.request('PATCH', '/api/calendar/1', { ...auth, body: {} })).body.requiredPermission, 'closet:read_own');
      // A member keeps the right to a copy of their own data.
      assert.equal((await ctx.request('GET', '/api/account/export', auth)).status, 200);
      for (const token of [undefined, siteDemoToken, member.token]) {
        const sample = await ctx.request('GET', '/api/garments?closet=sample&include_wishlist=1', { token });
        assert.equal(sample.status, 200);
        assert.ok(sample.body.garments.length);
        assert.equal(sample.body.wishlistGarments, undefined);
      }
    } finally {
      await ctx.db.prepare("DELETE FROM user_permission_overrides WHERE user_id = ? AND permission_code = 'closet:read_own'").run(member.id);
      await ctx.db.prepare('DELETE FROM closet_members WHERE user_id = ? AND closet_id IN (SELECT id FROM closets WHERE closet_key = ?)').run(member.id, shared);
    }
  });

  it('preserves a legacy temperature when saving garment details again', async () => {
    const { sanitizeGarmentDetailsInput } = await import('../../server/garmentMediaHelpers.js');
    const saved = sanitizeGarmentDetailsInput({
      care_profile: { source: 'user_edited', waterTempC: 50, bleach: 'no_bleach' },
    });
    assert.deepEqual(saved, {
      care_profile: { source: 'user_edited', rawLabelText: { waterTempC: '50°C' }, bleach: 'no_bleach' },
    });
    assert.deepEqual(sanitizeGarmentDetailsInput(saved), saved);
  });

  it('keeps unsupported label words through analysis, add-form field selection and storage', async () => {
    const raw = { wash_method: '물세탁 금지', water_temp_c: '50°C', tumble_dry: 'Do not tumble dry' };
    const profile = {
      wash_method: 'hand_wash', water_temp_c: 60, tumble_dry: 'no_tumble_flat', iron: 'no_iron',
      care_label_fields: [...Object.keys(raw), 'iron'], raw_label_text: { ...raw, extra: 'ignore' },
    };
    await ctx.withGeminiMock(FAKE_KEY, async () => ({ text: JSON.stringify({ care_profile: profile }) }), async () => {
      const scan = await ctx.vision.analyzeGarmentPhotos({ frontImage: TINY_PNG_DATA_URL, tagImages: [TINY_PNG_DATA_URL] });
      const words = { washMethod: raw.wash_method, waterTempC: raw.water_temp_c, tumbleDry: raw.tumble_dry };
      assert.deepEqual(scan.care_profile.rawLabelText, words);
      assert.deepEqual(scan.care_profile.fieldSources, { iron: 'label' });
      for (const key of Object.keys(words)) assert.equal(scan.care_profile[key], undefined);
      // The add form spreads garment_details but rebuilds care_profile from recognized choices.
      const details = { ...scan.garment_details, care_profile: { iron: 'no_iron', source: 'care_label_scan' } };
      const res = await ctx.request('POST', '/api/garments', {
        token: bob.token, body: baseGarment(bob.defaultCloset, { garment_details: details }),
      });
      assert.equal(res.status, 201);
      const saved = res.body.garment.garment_details.care_profile;
      assert.deepEqual(saved, { source: 'care_label_scan', iron: 'no_iron', rawLabelText: words });
      const updated = await ctx.request('PATCH', '/api/garments/' + res.body.garment.id, {
        token: bob.token, body: { garment_details: { care_profile: { ...saved, waterTempC: null } } },
      });
      assert.equal(updated.status, 200);
      assert.deepEqual(updated.body.garment.garment_details.care_profile, saved);
      const unverified = await ctx.vision.analyzeGarmentPhotos({ frontImage: TINY_PNG_DATA_URL });
      assert.equal(unverified.care_profile?.rawLabelText, undefined);
    });
  });

  it('keeps a raw-only label, bounds its text and rejects unrelated or non-text fields', async () => {
    const raw = { tumble_dry: '  No\nheat  ', wash_method: ['wash'], iron: 'a'.repeat(120), unknown: 'x' };
    const text = JSON.stringify({ care_profile: { raw_label_text: raw, water_temp_c: '  ' } });
    await ctx.withGeminiMock(FAKE_KEY, async () => ({ text }), async () => {
      const scan = await ctx.vision.analyzeGarmentPhotos({ tagImages: [TINY_PNG_DATA_URL] });
      assert.deepEqual(scan.care_profile, {
        rawLabelText: { tumbleDry: 'No heat', iron: 'a'.repeat(80) },
        source: 'care_label_scan', fieldSources: {},
      });
    });
  });

  it('10. cleans vision enums/numbers, returns 502 on broken JSON, and scrubs secret names on 4xx and key/header/URL values on 5xx', async () => {
    for (const rawText of ['not json {{{', '', 'null', '123', '"str"']) {
      await ctx.withGeminiMock(FAKE_KEY, async () => ({ text: rawText }), async () => {
        await assert.rejects(
          () => ctx.vision.analyzeGarmentPhotos({ frontImage: TINY_PNG_DATA_URL }),
          (err: Error & { status?: number }) => err.status === 502,
          `direct:${rawText}`
        );
        const res = await ctx.request('POST', '/api/garments/vision-analyze', {
          token: alice.token,
          body: { front_image: TINY_PNG_DATA_URL },
        });
        assert.equal(res.status, 502, `route:${rawText}`);
        assert.equal(res.body.error, GENERAL_VISION_ERR, `msg:${rawText}`);
      });
    }

    const cleanCases: Array<{ name: string; input: Record<string, unknown>; rawText: string; expect: Record<string, unknown>; extra?: (o: Record<string, any>) => void }> = [
      {
        name: 'invalid enums, low clamps, bad care_profile',
        input: { frontImage: TINY_PNG_DATA_URL },
        rawText: JSON.stringify({ name_ko: '  ', name_en: '', category: 'spaceship', subcategory: '', color_name: ' ', color_hex: '#12345', material: 'Unobtanium', seasons: ['화성'], thickness: 'ultra', fit: 'baggy', texture_feel: 'rough', style_mood: 'goth', formality: 'blacktie', min_temp: -50, max_temp: -50, brand: 'A', product_code: 'AB', care_profile: { wash_method: 'boil', water_temp_c: 45, tumble_dry: 'lava', bleach: 'acid', iron: 'torch', color_bleed_risk: 'high2', color_group: 'rainbow', needs_laundry_net: 'yes' } }),
        expect: { name_ko: '새 아이템', name_en: 'New Garment', category: null, color_hex: '', material: '', missing_fields: ['category', 'subcategory', 'color_name', 'color_hex', 'material', 'seasons'], thickness: 'medium', fit: 'regular', texture_feel: 'soft', style_mood: 'minimal', formality: 'smart', min_temp: -20, max_temp: -10, care_profile: null, has_identifiable_product: false },
      },
      {
        name: 'fenced JSON, upper clamps, normalization, care_label_scan',
        input: { frontImage: TINY_PNG_DATA_URL, tagImages: [TINY_PNG_DATA_URL] },
        rawText: '```json\n' + JSON.stringify({ name_ko: '가'.repeat(125), name_en: 'e'.repeat(125), category: 'BOTTOM', subcategory: 'Trousers', color_name: '올리브', color_hex: '#abc', material: '코듀로이 면', material_composition: '면 98%', seasons: ['화성', '봄', '봄', '여름'], min_temp: 99, max_temp: 99, brand: 'CO', garment_details: { waist_type: 'elastic' }, care_profile: { wash_method: 'hand_wash', water_temp_c: 0, needs_laundry_net: true, care_label_fields: ['wash_method', 'water_temp_c', 'needs_laundry_net', 7] } }) + '\n```',
        expect: { name_ko: '가'.repeat(120), name_en: 'e'.repeat(120), category: 'bottom', subcategory: 'trousers', color_hex: '#AABBCC', material: 'Corduroy', seasons: ['봄', '여름'], missing_fields: [], min_temp: 35, max_temp: 42, care_profile: { washMethod: 'hand_wash', waterTempC: 0, needsLaundryNet: true, source: 'mixed', fieldSources: { washMethod: 'label', waterTempC: 'label', needsLaundryNet: 'photo' } }, has_identifiable_product: true },
        extra: (o) => assert.equal(o.garment_details.belt_compatible, false),
      },
      {
        name: 'non-numeric temps fallback and inferred care source',
        input: { frontImage: TINY_PNG_DATA_URL },
        rawText: JSON.stringify({ category: 'top', subcategory: 'knit', color_name: '흑', color_hex: '#111111', material: 'Wool', seasons: ['겨울'], min_temp: 'bad', max_temp: 'bad', care_profile: { wash_method: 'wool_delicate', water_temp_c: true } }),
        expect: { min_temp: null, max_temp: null, care_profile: { washMethod: 'wool_delicate', source: 'inferred', fieldSources: { washMethod: 'photo' } } },
        extra: (o) => assert.equal('belt_compatible' in o.garment_details, false),
      },
    ];
    for (const tc of cleanCases) {
      await ctx.withGeminiMock(FAKE_KEY, async () => ({ text: tc.rawText }), async () => {
        const out = await ctx.vision.analyzeGarmentPhotos(tc.input);
        assertFields(out, tc.expect, tc.name);
        if (tc.extra) tc.extra(out);
      });
    }

    const fakeBearer = 'fake-provider-bearer-token';
    const fakeAuth = `Authorization: Bearer ${fakeBearer}`;
    const fakeProviderUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent';
    const assertNoLeak = (
      res: { status: number; body: Record<string, any>; headers: Headers },
      label: string
    ) => {
      const headerLines: string[] = [];
      res.headers.forEach((value, key) => headerLines.push(`${key}: ${value}`));
      const serialized = `${res.status}\n${headerLines.join('\n')}\n${JSON.stringify(res.body)}`;
      assert.equal(serialized.includes(FAKE_KEY), false, `${label}: key value leaked`);
      assert.equal(serialized.includes(fakeBearer), false, `${label}: bearer value leaked`);
      assert.equal(/authorization/i.test(serialized), false, `${label}: Authorization header leaked`);
      assert.equal(serialized.includes('generativelanguage.googleapis.com'), false, `${label}: provider URL leaked`);
    };

    const secretCases: Array<{ name: string; status: number; message: string; clientSafe?: boolean; expected: string }> = [
      { name: 'GEMINI_API_KEY 400', status: 400, message: `Invalid GEMINI_API_KEY=${FAKE_KEY}`, expected: GENERAL_VISION_ERR },
      { name: 'MY_AUTH_TOKEN 400', status: 400, message: `Bad MY_AUTH_TOKEN leaked (${fakeAuth})`, expected: GENERAL_VISION_ERR },
      { name: 'OAUTH_SECRET 400', status: 400, message: `Exposed OAUTH_SECRET at ${fakeProviderUrl}`, expected: GENERAL_VISION_ERR },
      { name: 'upstream 500', status: 500, message: `Upstream error key=${FAKE_KEY} ${fakeAuth} url=${fakeProviderUrl}`, expected: GENERAL_VISION_ERR },
      { name: 'unmarked 400 scrubbed', status: 400, message: '사진 해상도가 낮아요.', expected: GENERAL_VISION_ERR },
      { name: 'clientSafe 400 passed through', status: 400, message: '사진 해상도가 낮아요.', clientSafe: true, expected: '사진 해상도가 낮아요.' },
    ];
    for (const tc of secretCases) {
      await ctx.withGeminiMock(FAKE_KEY, async () => {
        throw Object.assign(new Error(tc.message), {
          status: tc.status,
          ...(tc.clientSafe ? { clientSafe: true } : {}),
        });
      }, async () => {
        const res = await ctx.requestFull('POST', '/api/garments/vision-analyze', {
          token: alice.token,
          body: { front_image: TINY_PNG_DATA_URL },
        });
        assert.equal(res.status, tc.status, tc.name);
        assert.equal(res.body.error, tc.expected, tc.name);
        assertNoLeak(res, tc.name);
      });
    }
  });

  it('10. scrubs fake key value, Authorization header, and provider URL on 4xx errors without *_KEY/*_TOKEN/*_SECRET', async () => {
    const fakeBearer = 'fake-provider-bearer-token';
    const fakeProviderUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent';
    const msg = `Upstream rejected request (${FAKE_KEY}, Authorization: Bearer ${fakeBearer}, ${fakeProviderUrl})`;
    for (const status of [400, 403, 429]) {
      await ctx.withGeminiMock(FAKE_KEY, async () => {
        throw Object.assign(new Error(msg), { status });
      }, async () => {
        const res = await ctx.requestFull('POST', '/api/garments/vision-analyze', {
          token: alice.token,
          body: { front_image: TINY_PNG_DATA_URL },
        });
        assert.equal(res.status, status, `status ${status}`);
        assert.equal(res.body.error, GENERAL_VISION_ERR, `msg ${status}`);
        const headerLines: string[] = [];
        res.headers.forEach((value, key) => headerLines.push(`${key}: ${value}`));
        const serialized = `${res.status}\n${headerLines.join('\n')}\n${JSON.stringify(res.body)}`;
        assert.equal(serialized.includes(FAKE_KEY), false, `${status}: key value leaked`);
        assert.equal(serialized.includes(fakeBearer), false, `${status}: bearer value leaked`);
        assert.equal(/authorization/i.test(serialized), false, `${status}: Authorization header leaked`);
        assert.equal(serialized.includes('generativelanguage.googleapis.com'), false, `${status}: provider URL leaked`);
      });
    }
  });
});
