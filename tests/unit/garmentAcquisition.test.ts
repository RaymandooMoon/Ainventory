import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import {
  ACQUISITION_TYPES,
  detectOfficialLockedPatchViolations,
  extractSizeMeasurements,
  formatMeasurementEntries,
  getAcquisitionBadgeLabel,
  isOfficialAcquisitionType,
  normalizeAcquisitionType,
  normalizeAvailableSizes,
  normalizeOfficialMeasurementsPayload,
  sanitizeOfficialSizeChart,
} from '../../src/shared/garmentAcquisition.js';

const ISOLATED_TEST_DB_PATH = path.join(
  os.tmpdir(),
  `ainventory-acq-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`
);
process.env.AINVENTORY_DB_PATH = ISOLATED_TEST_DB_PATH;
process.env.FORCE_SQLJS = '1';

const {
  buildAuthoritativeOfficialGarmentData,
  clearOfficialSnapshotStoreForTests,
  detectBlockedStorefrontAccess,
  extractStructuredProductFromHtml,
  isAcceptableScreenshotExtraction,
  issueOfficialSnapshotToken,
  resolveOfficialSnapshotForUser,
} = await import('../../server/officialAcquisitionService.js');
const {
  buildSnapshotDuplicateCandidate,
  evaluateSnapshotDuplicatesWithLiveAccess,
} = await import('../../server/routes/garmentIngestRoutes.js');
const { analyzeShoppingCandidate } = await import('../../server/engine.js');
const {
  AUTH_CONTEXT_CHANGED_MESSAGE,
  ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE,
  applyOptimisticLocalMutation,
  bumpOfflineAuthGeneration,
  captureOfflineAuthContext,
  getQueuedMutationCount,
  isOfflineAuthContextCurrent,
  isOnlineOnlyGarmentPhotoPatch,
} = await import('../../src/utils/offlineSync.ts');
const { isOfflineQueuedGarmentResponse } = await import('../../src/services/batchUploadRows.ts');

describe('garmentAcquisition shared schema & lock validator', () => {
  it('normalizes acquisition types and localized source badge labels cleanly', () => {
    assert.deepEqual(ACQUISITION_TYPES, [
      'existing',
      'new_offline_tag',
      'new_online_url',
      'new_online_capture',
    ]);
    assert.equal(normalizeAcquisitionType('new_offline_tag'), 'new_offline_tag');
    assert.equal(normalizeAcquisitionType('NEW_ONLINE_URL'), 'new_online_url');
    assert.equal(normalizeAcquisitionType('new_online_capture'), 'new_online_capture');
    assert.equal(normalizeAcquisitionType('unknown'), 'existing');
    assert.equal(isOfficialAcquisitionType('existing'), false);
    assert.equal(isOfficialAcquisitionType('new_online_capture'), true);

    assert.equal(getAcquisitionBadgeLabel('new_offline_tag', 'ko'), '오프라인 택 조회');
    assert.equal(getAcquisitionBadgeLabel('new_online_url', 'en'), 'Online link lookup');
    assert.equal(getAcquisitionBadgeLabel('new_online_capture', 'ko'), '쇼핑몰 캡처 조회');
    assert.equal(getAcquisitionBadgeLabel('existing', 'en'), 'Owned item');
  });

  it('sanitizes Korean/English size charts, extracts selected size cm metrics, and formats entries', () => {
    const chart = sanitizeOfficialSizeChart({
      M: { 총장: '70.5cm', 어깨너비: 47, 가슴단면: '56', 소매길이: 62, bogus: 9999 },
      L: { total_length: 72, shoulder_width: 49, chest: 59, sleeve_length: 63.5 },
    });
    assert.deepEqual(chart.M, { total_length: 70.5, shoulder: 47, chest: 56, sleeve: 62 });
    assert.deepEqual(chart.L, { total_length: 72, shoulder: 49, chest: 59, sleeve: 63.5 });

    const sizes = normalizeAvailableSizes(['S', 'M', 'm', 'L'], chart);
    assert.deepEqual(sizes, ['S', 'M', 'L']);

    const extracted = extractSizeMeasurements(chart, 'l');
    assert.deepEqual(extracted, { total_length: 72, shoulder: 49, chest: 59, sleeve: 63.5 });

    const payload = normalizeOfficialMeasurementsPayload({
      unit: 'cm',
      selected_size: 'L',
      metrics: extracted,
      size_chart: chart,
    });
    const koEntries = formatMeasurementEntries(payload, 'ko');
    assert.equal(koEntries.length, 4);
    assert.deepEqual(koEntries[0], { key: 'total_length', label: '총장', value: 72, unit: 'cm' });

    const enEntries = formatMeasurementEntries(payload, 'en');
    assert.deepEqual(enEntries[1], { key: 'shoulder', label: 'Shoulder', value: 49, unit: 'cm' });
  });

  it('detects official-locked PATCH violations while allowing personal fields and identical echoes', () => {
    const lockedRow = {
      official_locked: 1,
      name: '울 블렌드 오버사이즈 코트',
      brand: 'COS',
      category: 'outer',
      subcategory: 'coat',
      color_name: '차콜',
      color_hex: '#2F3136',
      fabric: 'Wool',
      material_composition: '울 80%, 나일론 20%',
      fit: 'oversized',
      size: 'L',
      product_code: 'COS-12345',
      barcode: '8801234567890',
      care_tip: '드라이클리닝 전용',
      has_strap: 0,
      bag_carry_style: '',
      garment_details_json: '{"coat_length":"long"}',
      official_measurements_json: '{"unit":"cm","selected_size":"L","metrics":{"total_length":114}}',
    };

    // Personal-only edit -> allowed (0 violations)
    assert.deepEqual(
      detectOfficialLockedPatchViolations(lockedRow, {
        price: 390000,
        purchase_store: '코스 한남',
        fit_note: '어깨가 여유 있어요',
        memo: '어깨가 여유 있어요',
        wishlist_priority: 'high',
      }),
      []
    );

    // Exact echo of official values -> allowed (0 violations)
    assert.deepEqual(
      detectOfficialLockedPatchViolations(lockedRow, {
        name: '울 블렌드 오버사이즈 코트',
        size: 'L',
        fabric: 'Wool',
        fit_note: '개인 메모 변경',
      }),
      []
    );

    // Any official field mutation -> blocked
    const violations = detectOfficialLockedPatchViolations(lockedRow, {
      name: '임의 변경 코트',
      size: 'M',
      care_tip: '물세탁 가능',
      has_strap: true,
      image_data: 'data:image/png;base64,AAAA',
    });
    assert.deepEqual(violations.sort(), ['care_tip', 'has_strap', 'image_data', 'name', 'size']);

    // Unlocked existing item -> always allowed
    assert.deepEqual(
      detectOfficialLockedPatchViolations(
        { ...lockedRow, official_locked: 0 },
        { name: '수정 가능', size: 'XL' }
      ),
      []
    );
  });
});

describe('officialAcquisitionService storefront detection, HTML extraction & snapshots', () => {
  it('classifies login-gated, Cloudflare/CAPTCHA, and restricted pages cleanly without bypassing', () => {
    assert.deepEqual(
      detectBlockedStorefrontAccess({
        status: 401,
        finalUrl: 'https://shop.example.com/item/1',
        requestedUrl: 'https://shop.example.com/item/1',
        html: '',
      }),
      { blocked: true, reason: 'login_required' }
    );

    assert.deepEqual(
      detectBlockedStorefrontAccess({
        status: 403,
        finalUrl: 'https://shop.example.com/item/1',
        requestedUrl: 'https://shop.example.com/item/1',
        html: '<html><title>Just a moment...</title><div>cf-challenge verify you are human</div></html>',
      }),
      { blocked: true, reason: 'bot_protected' }
    );

    assert.deepEqual(
      detectBlockedStorefrontAccess({
        status: 200,
        finalUrl: 'https://shop.example.com/member/login?next=%2Fitem%2F1',
        requestedUrl: 'https://shop.example.com/item/1',
        html: '<html><form><input type="password" /></form></html>',
      }),
      { blocked: true, reason: 'login_required' }
    );

    assert.deepEqual(
      detectBlockedStorefrontAccess({
        status: 200,
        finalUrl: 'https://shop.example.com/product/wool-coat',
        requestedUrl: 'https://shop.example.com/product/wool-coat',
        html: '<html><head><title>Wool Coat</title></head><body><h1>Wool Coat</h1><p>100% Wool</p></body></html>',
      }),
      { blocked: false, reason: null }
    );
  });

  it('extracts JSON-LD Product metadata and OpenGraph gallery images from storefront HTML', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <meta property="og:title" content="Relaxed Oxford Shirt" />
          <meta property="og:site_name" content="COS" />
          <meta property="og:image" content="https://cdn.example.com/shirt-front.jpg" />
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Product",
              "name": "릴랙스드 옥스포드 셔츠",
              "brand": { "@type": "Brand", "name": "COS" },
              "sku": "1234567001",
              "gtin13": "8809876543210",
              "color": "화이트",
              "image": [
                "https://cdn.example.com/shirt-front.jpg",
                "https://cdn.example.com/shirt-back.jpg"
              ],
              "offers": { "price": "135000", "priceCurrency": "KRW" }
            }
          </script>
        </head>
        <body>
          <h1>릴랙스드 옥스포드 셔츠</h1>
          <img src="https://cdn.example.com/shirt-back.jpg" alt="back" />
          <p>면 100% · 찬물 세탁</p>
        </body>
      </html>
    `;
    const parsed = extractStructuredProductFromHtml(html, 'https://shop.example.com/p/1234567001');
    assert.equal(parsed.title, 'Relaxed Oxford Shirt');
    assert.equal(parsed.siteName, 'COS');
    assert.equal(parsed.jsonLd?.name, '릴랙스드 옥스포드 셔츠');
    assert.equal(parsed.jsonLd?.sku, '1234567001');
    assert.equal(parsed.jsonLd?.gtin13, '8809876543210');
    assert.ok(parsed.imageCandidates.includes('https://cdn.example.com/shirt-front.jpg'));
    assert.ok(parsed.imageCandidates.includes('https://cdn.example.com/shirt-back.jpg'));
    assert.match(parsed.plainText, /면 100%/);
  });

  it('enforces strict user isolation on official snapshot tokens and validates selected size', () => {
    clearOfficialSnapshotStoreForTests();
    const token = issueOfficialSnapshotToken(101, {
      acquisition_type: 'new_offline_tag',
      official_name: '메리노 울 크루넥 니트',
      brand: 'UNIQLO',
      category: 'top',
      subcategory: 'knit',
      color_name: '네이비',
      color_hex: '#1F2A44',
      fabric: 'Wool',
      material_composition: '울 100%',
      care_tip: '드라이클리닝 또는 울 코스 찬물 세탁',
      product_code: '465185',
      barcode: '2000192837465',
      retail_price_krw: 49900,
      available_sizes: ['S', 'M', 'L'],
      size_chart: {
        S: { total_length: 64, chest: 50, shoulder: 42 },
        M: { total_length: 66, chest: 53, shoulder: 44 },
        L: { total_length: 69, chest: 56, shoulder: 46 },
      },
      front_image_data: null,
      back_image_data: null,
    });

    assert.equal(resolveOfficialSnapshotForUser(token, 202), null);
    assert.equal(resolveOfficialSnapshotForUser('invalid-token', 101), null);
    const snap = resolveOfficialSnapshotForUser(token, 101);
    assert.ok(snap);

    assert.throws(
      () => buildAuthoritativeOfficialGarmentData(snap, ''),
      (err: Error & { status?: number }) => err.status === 400
    );

    assert.throws(
      () => buildAuthoritativeOfficialGarmentData(snap, 'XXXL'),
      (err: Error & { status?: number }) => err.status === 400
    );

    const built = buildAuthoritativeOfficialGarmentData(snap, 'L');
    assert.equal(built.size, 'L');
    assert.equal(built.official_locked, 1);
    assert.equal(built.acquisition_type, 'new_offline_tag');
    const parsedMeasures = JSON.parse(built.official_measurements_json);
    assert.deepEqual(parsedMeasures.metrics, {
      total_length: 69,
      chest: 56,
      shoulder: 46,
    });
  });
});

describe('Express API live enforcement for Official-Locked Wishlist Acquisition', () => {
  let server: ReturnType<express.Express['listen']> | null = null;
  let baseUrl = '';
  let userToken = '';
  let otherUserToken = '';
  let userId = 0;
  let userPersonalCloset = '';
  let userWishlistCloset = '';
  let closeDbFn: (() => void) | null = null;
  let testDb: { prepare: (sql: string) => { get: (id: unknown) => Promise<unknown> } } | null = null;

  before(async () => {
    const dbMod = await import('../../server/db.js');
    const apiMod = await import('../../server/api.js');
    const closetMod = await import('../../server/closetService.js');
    const rbacMod = await import('../../server/rbac.js');
    closeDbFn = dbMod.closeAndFlushDatabase;
    await dbMod.initDb();

    const db = dbMod.default;
    testDb = db;
    const createTestUser = async (username: string, email: string, tokenVal: string) => {
      const pw = dbMod.hashPassword('TestPassword!123');
      const res = await db
        .prepare(
          `INSERT INTO users (username, email, display_name, password_hash, role, default_closet, gender)
           VALUES (?, ?, ?, ?, 'member', ?, 'male')`
        )
        .run(username, email, username, pw, `closet_${username}`);
      const id = Number(res.lastInsertRowid);
      await rbacMod.assignUserRole(db, id, 'member');
      const uRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      const ensured = await closetMod.ensureUserPersonalAndWishlistClosets(db, uRow);
      await db
        .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
        .run(tokenVal, id, new Date(Date.now() + 86400 * 1000).toISOString());
      return {
        id,
        personalCloset:
          ensured?.personalCloset?.closetKey ||
          ensured?.personalCloset?.closet_key ||
          `closet_${username}`,
        wishlistCloset:
          ensured?.wishlistCloset?.closetKey ||
          ensured?.wishlistCloset?.closet_key ||
          closetMod.buildWishlistClosetKey(id) ||
          `wishlist_u${id}`,
      };
    };

    userToken = 'tok_acq_primary_' + Date.now();
    otherUserToken = 'tok_acq_other_' + Date.now();
    const u1 = await createTestUser('acq_tester_1', 'acq1@example.com', userToken);
    await createTestUser('acq_tester_2', 'acq2@example.com', otherUserToken);
    userId = u1.id;
    userPersonalCloset = u1.personalCloset;
    userWishlistCloset = u1.wishlistCloset;

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', apiMod.createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}/api`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    clearOfficialSnapshotStoreForTests();
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    try {
      closeDbFn?.();
    } catch {
      // ignore flush errors in temp test db
    }
    if (fs.existsSync(ISOLATED_TEST_DB_PATH)) {
      fs.rmSync(ISOLATED_TEST_DB_PATH, { force: true });
    }
  });

  it('routes official token registration to wishlist, locks official fields, and ignores client tampering', async () => {
    const token = issueOfficialSnapshotToken(userId, {
      acquisition_type: 'new_online_capture',
      official_name: '헤비 코튼 트윌 워크 재킷',
      brand: 'LEMAIRE',
      category: 'outer',
      subcategory: 'jacket',
      color_name: '다크 브라운',
      color_hex: '#3A2D24',
      fabric: 'Cotton',
      material_composition: '면 100%',
      fit: 'relaxed',
      care_tip: '찬물 단독 세탁, 건조기 불가',
      product_code: 'OW1042-CT01',
      barcode: '8800011223344',
      retail_price_krw: 980000,
      official_source_url: 'https://www.lemaire.fr/products/work-jacket',
      available_sizes: ['S', 'M', 'L'],
      size_chart: {
        M: { total_length: 71, shoulder: 48, chest: 58, sleeve: 63 },
        L: { total_length: 74, shoulder: 50, chest: 61, sleeve: 65 },
      },
      front_image_data: null,
      back_image_data: null,
    });

    // Cross-user token replay must be rejected with 400
    const replayRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${otherUserToken}`,
      },
      body: JSON.stringify({
        official_lookup_token: token,
        size: 'M',
      }),
    });
    assert.equal(replayRes.status, 400);

    // Primary user submits with tampered official fields & wrong closet_owner -> server enforces snapshot & wishlist
    const createRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userPersonalCloset, // should be overridden to wishlist_u<id>
        official_lookup_token: token,
        size: 'L',
        name: 'TAMPERED FAKE NAME',
        brand: 'FAKE BRAND',
        fabric: 'Polyester',
        official_locked: 0,
        wishlist_priority: 'high',
        fit_note: '매장에서 L 사이즈 시착 완료',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as { garment: Record<string, unknown> };
    const created = createdJson.garment;
    assert.equal(created.closet_owner, userWishlistCloset);
    assert.equal(created.is_wishlist, true);
    assert.equal(created.official_locked, true);
    assert.equal(created.acquisition_type, 'new_online_capture');
    assert.equal(created.name, '헤비 코튼 트윌 워크 재킷');
    assert.equal(created.brand, 'LEMAIRE');
    assert.equal(created.fabric, 'Cotton');
    assert.equal(created.size, 'L');
    assert.ok(testDb);
    const storedCreatedRow = (await testDb
      .prepare('SELECT image_url FROM garments WHERE id = ?')
      .get(created.id)) as { image_url: string } | undefined;
    assert.equal(storedCreatedRow?.image_url, '');
    assert.equal(created.barcode, '8800011223344');
    assert.equal(created.fit_note, '매장에서 L 사이즈 시착 완료');
    assert.deepEqual(
      (created.official_measurements as { metrics?: Record<string, number> })?.metrics,
      { total_length: 74, shoulder: 50, chest: 61, sleeve: 65 }
    );

    // PATCH attempting to mutate official fields -> 403 OFFICIAL_LOCKED_FIELD
    const tamperPatch = await fetch(`${baseUrl}/garments/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        name: '변경 시도',
        size: 'S',
        care_tip: '건조기 가능',
      }),
    });
    assert.equal(tamperPatch.status, 403);
    const tamperJson = (await tamperPatch.json()) as { code?: string; lockedFields?: string[] };
    assert.equal(tamperJson.code, 'OFFICIAL_LOCKED_FIELD');
    assert.deepEqual(tamperJson.lockedFields?.sort(), ['care_tip', 'name', 'size']);

    // PATCH updating ONLY personal management fields -> 200 OK
    const personalPatch = await fetch(`${baseUrl}/garments/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        price: 890000,
        purchase_store: '성수 플래그십',
        purchase_date: '2026-11',
        fit_note: '소매 한 번 접어 입기 좋음',
        memo: '소매 한 번 접어 입기 좋음',
        notes: '소매 한 번 접어 입기 좋음',
      }),
    });
    assert.equal(personalPatch.status, 200);
    const updatedJson = (await personalPatch.json()) as { garment: Record<string, unknown> };
    assert.equal(updatedJson.garment.price, 890000);
    assert.equal(updatedJson.garment.purchase_store, '성수 플래그십');
    assert.equal(updatedJson.garment.fit_note, '소매 한 번 접어 입기 좋음');
    // Official fields remain intact
    assert.equal(updatedJson.garment.name, '헤비 코튼 트윌 워크 재킷');
    assert.equal(updatedJson.garment.size, 'L');
    assert.equal(updatedJson.garment.official_locked, true);
  });

  it('forces existing unlocked mode when POST /garments has no official_lookup_token', async () => {
    const createRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userPersonalCloset,
        name: '기존 보유 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '화이트',
        color_hex: '#F5F5F5',
        fabric: 'Cotton',
        acquisition_type: 'new_offline_tag', // client spoof attempt without token
        official_locked: 1, // client spoof attempt without token
      }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as { garment: Record<string, unknown> };
    assert.equal(createdJson.garment.acquisition_type, 'existing');
    assert.equal(createdJson.garment.official_locked, false);

    // Existing item allows free editing of name and size
    const editRes = await fetch(`${baseUrl}/garments/${createdJson.garment.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ name: '수정된 기존 셔츠', size: 'XL' }),
    });
    assert.equal(editRes.status, 200);
    const edited = (await editRes.json()) as { garment: Record<string, unknown> };
    assert.equal(edited.garment.name, '수정된 기존 셔츠');
    assert.equal(edited.garment.size, 'XL');
  });

  it('keeps missing color_hex empty in buildSnapshotDuplicateCandidate without inventing #3B3D42', () => {
    const closet = [
      {
        id: 1,
        name: '차콜 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '차콜',
        color_hex: '#3B3D42',
        wear_count: 1,
        price: 90000,
        status: 'active',
      },
      {
        id: 2,
        name: '블랙 팬츠',
        category: 'bottom',
        subcategory: 'slacks',
        color_name: '블랙',
        color_hex: '#161618',
        wear_count: 2,
        price: 120000,
        status: 'active',
      },
    ];
    const cases = [
      {
        name: 'missing color stays empty and skips color match/harmony',
        snapshot: { official_name: '무색 셔츠', category: 'top', subcategory: 'shirt', retail_price_krw: 80000 },
        expectedHex: '',
        expectedCompatible: 0,
      },
      {
        name: 'explicit charcoal hex is preserved',
        snapshot: {
          official_name: '차콜 셔츠',
          category: 'top',
          subcategory: 'shirt',
          color_name: '차콜',
          color_hex: '#3B3D42',
          retail_price_krw: 80000,
        },
        expectedHex: '#3B3D42',
        expectedCompatible: 1,
      },
    ];
    for (const tc of cases) {
      const candidate = buildSnapshotDuplicateCandidate(tc.snapshot);
      assert.ok(candidate, tc.name);
      assert.equal(candidate.color_hex, tc.expectedHex, tc.name);
      const analysis = analyzeShoppingCandidate(candidate, closet, []);
      assert.equal(analysis.compatibleCount, tc.expectedCompatible, tc.name);
      if (!tc.expectedHex) {
        assert.equal(analysis.similarItems[0]?.colorCompared ?? false, false, tc.name);
      }
    }
  });

  it('keeps user-facing copy free of disallowed jargon in all new acquisition UI files', () => {
    const uiFiles = [
      'src/components/NewAcquisitionWizard.jsx',
      'src/components/AddGarmentModal.jsx',
      'src/components/ItemDetailSheet.jsx',
      'src/shared/garmentAcquisition.js',
    ];
    for (const rel of uiFiles) {
      const text = fs.readFileSync(path.resolve(import.meta.dirname, '../../', rel), 'utf8');
      assert.equal(text.includes('누끼'), false, `Found disallowed term in ${rel}`);
    }
  });

  it('stores no sample image for official lookup or unconfirmed suggestion without a photo, and allows adding a photo later', async () => {
    const token = issueOfficialSnapshotToken(userId, {
      acquisition_type: 'new_online_capture',
      official_name: '사진 없는 공식 니트',
      brand: 'STUDIO',
      category: 'top',
      subcategory: 'knit',
      available_sizes: ['M'],
      locked_fields: ['official_name', 'brand', 'category'],
      front_image_data: null,
      back_image_data: null,
    });
    const officialRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userWishlistCloset,
        official_lookup_token: token,
        size: 'M',
      }),
    });
    assert.equal(officialRes.status, 201);
    const officialCreated = ((await officialRes.json()) as { garment: Record<string, unknown> }).garment;
    assert.ok(testDb);
    const storedOfficialRow = (await testDb
      .prepare('SELECT image_url FROM garments WHERE id = ?')
      .get(officialCreated.id)) as { image_url: string } | undefined;
    assert.equal(storedOfficialRow?.image_url, '');
    assert.equal(officialCreated.official_locked, true);

    const png1x1 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const addPhotoRes = await fetch(`${baseUrl}/garments/${officialCreated.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ image_data: png1x1, cutout_source: 'local' }),
    });
    assert.equal(addPhotoRes.status, 200);
    const updatedOfficial = ((await addPhotoRes.json()) as { garment: Record<string, unknown> }).garment;
    assert.ok(String(updatedOfficial.image_url || '').startsWith('/uploads/'));

    const suggestionRes = await fetch(`${baseUrl}/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        closet_owner: userPersonalCloset,
        unconfirmed_suggestion: true,
        name: '확인 전 제안 셔츠',
        category: 'top',
      }),
    });
    assert.equal(suggestionRes.status, 201);
    const suggestionCreated = ((await suggestionRes.json()) as { garment: Record<string, unknown> }).garment;
    assert.ok(testDb);
    const storedSuggestionRow = (await testDb
      .prepare('SELECT image_url FROM garments WHERE id = ?')
      .get(suggestionCreated.id)) as { image_url: string } | undefined;
    assert.equal(storedSuggestionRow?.image_url, '');
  });

  it('requires both official_name and category before locking screenshot extractions', () => {
    assert.equal(
      isAcceptableScreenshotExtraction({ found: true, confidence: 'high', brand: 'COS' }),
      false
    );
    assert.equal(
      isAcceptableScreenshotExtraction({ found: true, confidence: 'high', official_name: '니트' }),
      false
    );
    assert.equal(
      isAcceptableScreenshotExtraction({ found: true, confidence: 'high', category: 'top' }),
      false
    );
    assert.equal(
      isAcceptableScreenshotExtraction({
        found: true,
        confidence: 'high',
        official_name: '  ',
        category: 'top',
      }),
      false
    );
    assert.equal(
      isAcceptableScreenshotExtraction({
        found: true,
        confidence: 'high',
        official_name: '울 니트',
        category: 'top',
      }),
      true
    );

    const brandOnly = buildAuthoritativeOfficialGarmentData(
      { acquisition_type: 'new_online_capture', official_name: '', brand: 'COS', category: '' },
      '',
      { sizeSource: 'none' }
    );
    assert.equal(brandOnly.official_locked, 0);
    assert.deepEqual(brandOnly.locked_fields, []);

    const nameOnly = buildAuthoritativeOfficialGarmentData(
      { acquisition_type: 'new_online_capture', official_name: '울 니트', category: '' },
      '',
      { sizeSource: 'none' }
    );
    assert.equal(nameOnly.official_locked, 0);
    assert.deepEqual(nameOnly.locked_fields, []);

    const complete = buildAuthoritativeOfficialGarmentData(
      { acquisition_type: 'new_online_capture', official_name: '울 니트', category: 'top' },
      '',
      { sizeSource: 'none' }
    );
    assert.equal(complete.official_locked, 1);

    const serviceSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../server/officialAcquisitionService.js'),
      'utf8'
    );
    assert.match(serviceSrc, /hasPartialIdentity/);
    assert.match(serviceSrc, /official_lookup_token: null/);
  });

  it('skips duplicate comparison without a category and ignores non-active garments', () => {
    assert.equal(buildSnapshotDuplicateCandidate({ official_name: '브랜드만 있음', brand: 'COS' }), null);
    assert.equal(buildSnapshotDuplicateCandidate({ official_name: '공백', category: '   ' }), null);
    const noSub = buildSnapshotDuplicateCandidate({ official_name: '니트', category: 'top' });
    assert.ok(noSub);
    assert.equal(noSub.subcategory, '');

    const mixedCloset = [
      {
        id: 10,
        name: '판매된 네이비 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '네이비',
        color_hex: '#1F2A44',
        wear_count: 1,
        price: 80000,
        status: 'sold',
      },
      {
        id: 11,
        name: '보관 중인 네이비 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '네이비',
        color_hex: '#1F2A44',
        wear_count: 1,
        price: 80000,
        status: 'archived',
      },
      {
        id: 12,
        name: '입는 화이트 슬랙스',
        category: 'bottom',
        subcategory: 'slacks',
        color_name: '화이트',
        color_hex: '#F5F5F5',
        wear_count: 3,
        price: 110000,
        status: 'active',
      },
    ];
    const emptyCategoryResult = analyzeShoppingCandidate(
      { name: '미분류 아이템', category: '' },
      mixedCloset,
      []
    );
    assert.equal(emptyCategoryResult.verdict, 'unknown');
    assert.equal(emptyCategoryResult.similarCount, 0);
    assert.equal(emptyCategoryResult.similarItems.length, 0);
    assert.equal(emptyCategoryResult.pairingOutfits.length, 0);

    const activeOnlyResult = analyzeShoppingCandidate(
      {
        name: '새 네이비 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '네이비',
        color_hex: '#1F2A44',
      },
      mixedCloset,
      []
    );
    assert.equal(activeOnlyResult.similarCount, 0);
    assert.equal(activeOnlyResult.maxSimilarity, 0);
    assert.equal(activeOnlyResult.similarItems.length, 0);
    assert.equal(activeOnlyResult.verdict, 'buy');

    const ingestSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../server/routes/garmentIngestRoutes.js'),
      'utf8'
    );
    assert.match(ingestSrc, /resolveAuthorizedClosets\(req, requestedRaw, \{ mode: 'read' \}\)/);
    assert.match(ingestSrc, /COALESCE\(NULLIF\(LOWER\(TRIM\(status\)\), ''\), 'active'\) = 'active'/);
  });

  it('wires MF2 guards across LoginView, AppUI, AddGarmentModal, NewAcquisitionWizard, and ItemDetailSheet', () => {
    const read = (rel: string) =>
      fs.readFileSync(path.resolve(import.meta.dirname, '../../', rel), 'utf8');

    const loginSrc = read('src/components/LoginView.jsx');
    const regStart = loginSrc.indexOf('const executeRegister = async () => {');
    const regEnd = loginSrc.indexOf('const handleCompleteRegister =', regStart);
    assert.ok(regStart >= 0 && regEnd > regStart);
    const regBody = loginSrc.slice(regStart, regEnd);
    assert.doesNotMatch(regBody, /cbtGateStatus\.required && !trimmedInviteCode/);
    assert.match(regBody, /CBT_INVITE_/);
    assert.match(regBody, /setFieldErrors\(\{ cbtInviteCode: msg \}\)/);

    const appUiSrc = read('src/components/common/AppUI.jsx');
    assert.match(appUiSrc, /closeDisabled = false/);
    assert.match(appUiSrc, /if \(closeDisabledRef\.current\) return true;/);
    assert.match(appUiSrc, /if \(closeDisabledRef\.current\) return;/);

    const addModalSrc = read('src/components/AddGarmentModal.jsx');
    assert.match(addModalSrc, /closeDisabled=\{isSaving\}/);
    assert.match(addModalSrc, /if \(isSavingRef\.current && !registeredJustNowRef\.current\) return;/);
    assert.match(addModalSrc, /initialDraft\?\.submitIdempotencyKey/);
    assert.match(addModalSrc, /submitIdempotencyKey,/);

    const wizardSrc = read('src/components/NewAcquisitionWizard.jsx');
    assert.match(wizardSrc, /data-official-no-photo-notice="true"/);
    assert.match(wizardSrc, /if \(savingRef\.current\) return;/);
    assert.match(wizardSrc, /'X-Idempotency-Key': idempotencyKey/);
    assert.match(wizardSrc, /onSavingChangeRef\.current\?\.\(false\)/);
    assert.match(wizardSrc, /res\?\.inspectionMode === 'consent_missing'/);
    assert.match(wizardSrc, /source_url: captureSourceUrl \|\| ''/);

    const detailSrc = read('src/components/ItemDetailSheet.jsx');
    assert.match(detailSrc, /data-item-add-photo-btn="true"/);
    assert.match(detailSrc, /\{hasNoRealPicture && \(/);
  });

  it('re-checks live closet membership before duplicate comparison and skips without falling back when removed', async () => {
    const activeSharedMembers = new Set<number>([1, 2]);
    let garmentQueries = 0;
    const queriedClosets: string[] = [];
    const mockDb = {
      async transaction<T>(fn: (tx: unknown) => Promise<T>) {
        return fn(mockDb);
      },
      prepare(sql: string) {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        return {
          async get(...params: unknown[]) {
            if (normalized.includes('FROM closet_members cm')) {
              const closetKey = String(params[0]);
              const uid = Number(params[1]);
              if (closetKey === 'shared_abc' && activeSharedMembers.has(uid)) {
                return {
                  closet_id: 10,
                  user_id: uid,
                  role: 'viewer',
                  closet_type: 'shared',
                  created_by_user_id: 2,
                };
              }
              return undefined;
            }
            if (normalized.includes('SELECT id, closet_type, created_by_user_id FROM closets')) {
              if (String(params[0]) === 'shared_abc') {
                return { id: 10, closet_type: 'shared', created_by_user_id: 2 };
              }
              return undefined;
            }
            if (normalized.includes('SELECT id, role FROM users WHERE id = ?')) {
              if (Number(params[0]) === 1) {
                return { id: 1, role: 'member' };
              }
              return undefined;
            }
            if (
              normalized.includes('FROM user_permission_overrides') &&
              normalized.includes('FROM role_permissions')
            ) {
              if (Number(params[0]) === 1 && params[1] === 'closet:read_own') {
                return { effect: null, granted: 1 };
              }
              return { effect: null, granted: 0 };
            }
            return undefined;
          },
          async all(...params: unknown[]) {
            if (normalized.includes('FROM garments WHERE closet_owner = ?')) {
              const closetKey = String(params[0]);
              garmentQueries += 1;
              queriedClosets.push(closetKey);
              if (closetKey === 'shared_abc') {
                return [
                  {
                    id: 99,
                    closet_owner: 'shared_abc',
                    name: '비밀 캐시미어 코트',
                    brand: 'SECRET',
                    color_name: '차콜',
                    color_hex: '#2F3136',
                    category: 'outer',
                    subcategory: 'coat',
                    status: 'active',
                    wear_count: 1,
                    price: 450000,
                  },
                ];
              }
              if (closetKey === 'closet_u1') {
                return [
                  {
                    id: 100,
                    closet_owner: 'closet_u1',
                    name: '개인 코트',
                    brand: 'OWN',
                    color_name: '차콜',
                    color_hex: '#2F3136',
                    category: 'outer',
                    subcategory: 'coat',
                    status: 'active',
                    wear_count: 2,
                    price: 200000,
                  },
                ];
              }
            }
            return [];
          },
        };
      },
    };

    const req = {
      user: { id: 1, role: 'member', defaultCloset: 'closet_u1' },
      userClosetAuth: {
        personalCloset: 'closet_u1',
        sharedClosets: ['shared_abc'],
        allReadable: ['closet_u1', 'shared_abc'],
      },
      body: { closet_owner: 'shared_abc' },
    };
    const snapshot = {
      official_name: '차콜 울 코트',
      category: 'outer',
      subcategory: 'coat',
      color_name: '차콜',
      color_hex: '#2F3136',
      retail_price_krw: 390000,
    };
    const resolveStaleAuth = (_r: unknown, closetRaw: string) => ({
      ok: true,
      primaryCloset: closetRaw,
      closets: [closetRaw],
    });
    const parseRow = (row: Record<string, unknown>) => row;

    const allowedOutcome = await evaluateSnapshotDuplicatesWithLiveAccess({
      dbConn: mockDb,
      req,
      snapshot,
      targetClosetRaw: 'shared_abc',
      resolveAuthorizedClosets: resolveStaleAuth,
      parseGarmentRow: parseRow,
    });
    assert.equal(allowedOutcome.compared, true);
    assert.equal(allowedOutcome.duplicateCheck?.similar_items[0]?.name, '비밀 캐시미어 코트');
    assert.deepEqual(queriedClosets, ['shared_abc']);

    // Simulate removal from the shared closet while waiting for the AI response; req.userClosetAuth is still stale.
    garmentQueries = 0;
    queriedClosets.length = 0;
    activeSharedMembers.delete(1);

    const revokedOutcome = await evaluateSnapshotDuplicatesWithLiveAccess({
      dbConn: mockDb,
      req,
      snapshot,
      targetClosetRaw: 'shared_abc',
      resolveAuthorizedClosets: resolveStaleAuth,
      parseGarmentRow: parseRow,
    });
    assert.equal(revokedOutcome.compared, false);
    assert.equal(revokedOutcome.duplicateCheck, null);
    assert.equal(revokedOutcome.reason, 'closet_access_revoked');
    assert.equal(garmentQueries, 0);
    assert.deepEqual(queriedClosets, []);

    const ingestSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../server/routes/garmentIngestRoutes.js'),
      'utf8'
    );
    assert.match(ingestSrc, /duplicate_check_compared/);
    assert.match(ingestSrc, /duplicate_check_skipped_reason/);
    assert.match(ingestSrc, /skipMembershipCheck: false/);
  });

  it('keeps adding a garment photo online-only and aborts if account or garment changes while reading the file', async () => {
    assert.equal(
      isOnlineOnlyGarmentPhotoPatch(
        '/garments/5',
        'PATCH',
        JSON.stringify({ image_data: 'data:image/png;base64,AAAA', cutout_source: 'local' })
      ),
      true
    );
    assert.equal(
      isOnlineOnlyGarmentPhotoPatch('/garments/5', 'PATCH', JSON.stringify({ memo: '메모만 수정' })),
      false
    );

    await assert.rejects(
      () =>
        applyOptimisticLocalMutation(
          '/garments/5',
          'PATCH',
          JSON.stringify({ image_data: 'data:image/png;base64,AAAA' }),
          true
        ),
      (err: Error) => err.message === ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE
    );
    assert.equal(await getQueuedMutationCount(), 0);

    const detailSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../src/components/ItemDetailSheet.jsx'),
      'utf8'
    );
    const fnStart = detailSrc.indexOf('const handleAddGarmentPhoto = async (file) => {');
    const fnEnd = detailSrc.indexOf('const handleReRefineStudioCutout = async () => {', fnStart);
    assert.ok(fnStart > -1 && fnEnd > fnStart);
    const fnCode = detailSrc.slice(fnStart, fnEnd);

    const runHandler = (opts: {
      online: boolean;
      garmentId?: number;
      onBeforeFileLoad?: () => void;
      apiFetchImpl?: (url: string, init: unknown) => Promise<unknown>;
    }) => {
      const toasts: string[] = [];
      const updated: unknown[] = [];
      const apiCalls: Array<{ url: string; init: unknown }> = [];
      const photoUnconfirmedCalls: boolean[] = [];
      const activeGarmentIdRef = { current: opts.garmentId ?? 5 };
      let triggerFileLoad: (() => void) | null = null;
      const loadDone = new Promise<void>((resolve) => {
        triggerFileLoad = resolve;
      });
      class MockFileReader {
        result = 'data:image/jpeg;base64,RAW';
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        readAsDataURL() {
          queueMicrotask(() => {
            opts.onBeforeFileLoad?.();
            this.onload?.();
            triggerFileLoad?.();
          });
        }
      }
      class MockImage {
        width = 200;
        height = 200;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_v: string) {
          queueMicrotask(() => {
            this.onload?.();
          });
        }
      }
      const mockDoc = {
        createElement() {
          return {
            width: 0,
            height: 0,
            getContext() {
              return { fillStyle: '', fillRect() {}, drawImage() {} };
            },
            toDataURL() {
              return 'data:image/jpeg;base64,COMPRESSED';
            },
          };
        },
      };
      const fn = vm.runInNewContext(fnCode + '\nhandleAddGarmentPhoto', {
        uploadingPhoto: false,
        guardUserPermission: () => true,
        user: { id: 1 },
        tx: (_lang: string, ko: string, en: string) => (_lang === 'en' ? en : ko),
        lang: 'ko',
        showToast: (msg: string) => toasts.push(msg),
        navigator: { onLine: opts.online },
        garment: { id: opts.garmentId ?? 5 },
        captureOfflineAuthContext,
        getStoredToken: () => 'tok_member_a',
        mountedRef: { current: true },
        activeGarmentIdRef,
        isOfflineAuthContextCurrent,
        setUploadingPhoto() {},
        FileReader: MockFileReader,
        Image: MockImage,
        document: mockDoc,
        apiFetch: async (url: string, init: unknown) => {
          apiCalls.push({ url, init });
          return opts.apiFetchImpl
            ? opts.apiFetchImpl(url, init)
            : { garment: { id: opts.garmentId ?? 5, image_url: '/uploads/a.jpg' } };
        },
        isOfflineQueuedGarmentResponse,
        AUTH_CONTEXT_CHANGED_MESSAGE,
        ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE,
        setPhotoUnconfirmed: (value: boolean) => photoUnconfirmedCalls.push(value),
        onUpdated: (g: unknown) => updated.push(g),
        setViewMode() {},
        triggerHaptic() {},
        localizeApiMessage: (msg: string) => msg,
      }) as (file: unknown) => Promise<void>;
      return { fn, toasts, updated, apiCalls, photoUnconfirmedCalls, activeGarmentIdRef, loadDone };
    };

    // 1) Offline: says not saved yet and sends/queues nothing.
    const offlineRun = runHandler({ online: false });
    await offlineRun.fn({ name: 'shirt.jpg' });
    assert.equal(offlineRun.apiCalls.length, 0);
    assert.equal(offlineRun.updated.length, 0);
    assert.deepEqual(offlineRun.toasts, [ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE]);

    // 2) Account changes while reading the file: sends nothing and shows no stale toast.
    const accountSwapRun = runHandler({
      online: true,
      onBeforeFileLoad: () => {
        bumpOfflineAuthGeneration();
      },
    });
    await accountSwapRun.fn({ name: 'shirt.jpg' });
    assert.equal(accountSwapRun.apiCalls.length, 0);
    assert.equal(accountSwapRun.updated.length, 0);
    assert.equal(accountSwapRun.toasts.length, 0);

    // 3) Opened garment changes while reading the file: sends nothing.
    let garmentSwapRef: { current: number } | null = null;
    const garmentSwapRun = runHandler({
      online: true,
      onBeforeFileLoad: () => {
        if (garmentSwapRef) garmentSwapRef.current = 6;
      },
    });
    garmentSwapRef = garmentSwapRun.activeGarmentIdRef;
    await garmentSwapRun.fn({ name: 'shirt.jpg' });
    assert.equal(garmentSwapRun.apiCalls.length, 0);
    assert.equal(garmentSwapRun.updated.length, 0);

    // 4) Queued/offline response never reports "사진을 추가했어요."
    const queuedRun = runHandler({
      online: true,
      apiFetchImpl: async () => ({ garment: { id: 5 }, offlineQueued: true }),
    });
    await queuedRun.fn({ name: 'shirt.jpg' });
    assert.equal(queuedRun.apiCalls.length, 1);
    assert.equal(queuedRun.updated.length, 0);
    assert.deepEqual(queuedRun.toasts, [ONLINE_ONLY_GARMENT_PHOTO_OFFLINE_MESSAGE]);

    // 5) Confirmed online save updates garment and shows success toast.
    const okRun = runHandler({ online: true });
    await okRun.fn({ name: 'shirt.jpg' });
    assert.equal(okRun.apiCalls.length, 1);
    assert.equal(okRun.updated.length, 1);
    assert.deepEqual(okRun.toasts, ['사진을 추가했어요.']);

    // 6) Sent request whose connection broke: says unconfirmed (not unsaved) and marks photo unconfirmed.
    const unconfirmedRun = runHandler({
      online: true,
      apiFetchImpl: async () => {
        throw Object.assign(
          new Error('사진이 저장됐는지 확인하지 못했어요. 연결되면 이 옷을 다시 열어 확인해 주세요.'),
          { status: 0, isBackendUnavailable: true }
        );
      },
    });
    await unconfirmedRun.fn({ name: 'shirt.jpg' });
    assert.equal(unconfirmedRun.apiCalls.length, 1);
    assert.equal(unconfirmedRun.updated.length, 0);
    assert.deepEqual(unconfirmedRun.toasts, [
      '사진이 저장됐는지 확인하지 못했어요. 연결되면 이 옷을 다시 열어 확인해 주세요.',
    ]);
    assert.equal(
      unconfirmedRun.toasts.some((msg) => msg.includes('아직 저장되지 않았어요')),
      false
    );
    assert.deepEqual(unconfirmedRun.photoUnconfirmedCalls, [true]);

    // 7) 200 response with empty/unusable garment body (e.g., truncated JSON parsed as {}): says unconfirmed and marks photo unconfirmed.
    for (const badBody of [{}, { garment: {} }]) {
      const badBodyRun = runHandler({
        online: true,
        apiFetchImpl: async () => badBody,
      });
      await badBodyRun.fn({ name: 'shirt.jpg' });
      assert.equal(badBodyRun.apiCalls.length, 1);
      assert.equal(badBodyRun.updated.length, 0);
      assert.deepEqual(badBodyRun.toasts, [
        '사진이 저장됐는지 확인하지 못했어요. 연결되면 이 옷을 다시 열어 확인해 주세요.',
      ]);
      assert.equal(
        badBodyRun.toasts.some((msg) => msg.includes('아직 저장되지 않았어요')),
        false
      );
      assert.deepEqual(badBodyRun.photoUnconfirmedCalls, [true]);
    }
  });
});
