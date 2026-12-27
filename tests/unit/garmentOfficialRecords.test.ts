import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const ISOLATED_TEST_DB_PATH = path.join(
  os.tmpdir(),
  `ainventory-official-records-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`
);
process.env.AINVENTORY_DB_PATH = ISOLATED_TEST_DB_PATH;
process.env.FORCE_SQLJS = '1';

const {
  buildAuthoritativeOfficialGarmentData,
  buildTagCandidateRawPayload,
  extractStructuredProductFromHtml,
  isAcceptableScreenshotExtraction,
  normalizeSnapshotPayload,
  resolveFrontAndBackOfficialImages,
  resolveScreenshotCutoutImages,
  verifyOfficialCandidateMatch,
} = await import('../../server/officialAcquisitionService.js');

const REPO_ROOT = path.resolve(import.meta.dirname, '../../');
const WIZARD_PATH = path.join(REPO_ROOT, 'src/components/NewAcquisitionWizard.jsx');
const SERVICE_PATH = path.join(REPO_ROOT, 'server/officialAcquisitionService.js');

after(() => {
  if (fs.existsSync(ISOLATED_TEST_DB_PATH)) {
    fs.rmSync(ISOLATED_TEST_DB_PATH, { force: true });
  }
});

describe('STEP 2 (1): honest official snapshot normalization without fabricated defaults', () => {
  it('leaves missing season, fabric, color, sizes, and care empty and excludes them from locked_fields', () => {
    const snap = normalizeSnapshotPayload(
      {
        official_name: 'Plain Shirt',
        brand: 'TESTBRAND',
      },
      { acquisitionType: 'new_offline_tag' }
    ) as Record<string, any>;

    assert.equal(snap.official_locked, true);
    assert.equal(snap.category, '');
    assert.equal(snap.subcategory, '');
    assert.deepEqual(snap.seasons, []);
    assert.equal(snap.fabric, '');
    assert.equal(snap.color_name, '');
    assert.equal(snap.color_hex, '');
    assert.deepEqual(snap.available_sizes, []);
    assert.equal(snap.texture_feel, '');
    assert.equal(snap.thickness, '');
    assert.equal(snap.style_mood, '');
    assert.equal(snap.formality, '');
    assert.equal(snap.min_temp, null);
    assert.equal(snap.max_temp, null);
    assert.equal('care_profile' in snap.garment_details, false);
    assert.equal(snap.cutout_source, '');

    assert.ok(snap.locked_fields.includes('official_name'));
    assert.ok(snap.locked_fields.includes('brand'));
    for (const missingKey of [
      'category',
      'subcategory',
      'seasons',
      'fabric',
      'color_name',
      'color_hex',
      'available_sizes',
      'care_profile',
      'min_temp',
      'max_temp',
    ]) {
      assert.equal(snap.locked_fields.includes(missingKey), false, `${missingKey} must not be locked`);
      assert.ok(snap.missing_fields.includes(missingKey), `${missingKey} must be in missing_fields`);
    }
  });

  it('stores only care fields stated by the source under official_web without inferring missing fields', () => {
    const snap = normalizeSnapshotPayload(
      {
        official_name: 'Merino Knit',
        care_profile: {
          wash_method: 'hand_wash',
          water_temp_c: 0,
        },
      },
      { acquisitionType: 'new_online_url' }
    ) as Record<string, any>;

    assert.deepEqual(snap.garment_details.care_profile, {
      washMethod: 'hand_wash',
      waterTempC: 0,
      source: 'official_web',
    });
    assert.ok(snap.locked_fields.includes('care_profile'));

    const invalidCareSnap = normalizeSnapshotPayload({
      official_name: 'Jacket',
      care_profile: { wash_method: 'not_real' },
    }) as Record<string, any>;
    assert.equal('care_profile' in invalidCareSnap.garment_details, false);
    assert.ok(invalidCareSnap.missing_fields.includes('care_profile'));
  });

  it('preserves empty/null fields and official_locked=false in buildAuthoritativeOfficialGarmentData', () => {
    const snap = normalizeSnapshotPayload(
      {
        official_name: 'Minimal Coat',
        brand: 'BRAND',
        available_sizes: ['M'],
      },
      { officialLocked: false, acquisitionType: 'new_offline_tag' }
    ) as Record<string, any>;

    assert.equal(snap.official_locked, false);
    assert.deepEqual(snap.locked_fields, []);

    const built = buildAuthoritativeOfficialGarmentData(snap, 'M') as Record<string, any>;
    assert.equal(built.official_locked, 0);
    assert.equal(built.category, '');
    assert.equal(built.subcategory, '');
    assert.equal(built.color_name, '');
    assert.equal(built.color_hex, '');
    assert.equal(built.fabric, '');
    assert.equal(built.texture_feel, '');
    assert.equal(built.thickness, '');
    assert.equal(built.style_mood, '');
    assert.equal(built.formality, '');
    assert.deepEqual(built.seasons, []);
    assert.equal(built.min_temp, null);
    assert.equal(built.max_temp, null);
  });
});

describe('STEP 2 (2): grounding URL, domain, and tag identifier verification before locking', () => {
  const sources = [
    { uri: 'https://www.tagbrand.com/item/AB-123', title: 'TAGBRAND AB-123' },
  ];

  it('rejects a missing product_page_url, an ungrounded URL, non-brand domains, and unconfirmed source pages', () => {
    const missingUrl = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: '',
        product_code: 'AB-123',
        barcode: '8801234567890',
        color_name: '블랙',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-123',
        barcode: '8801234567890',
        color_name: '블랙',
      },
      sources,
    }) as Record<string, any>;
    assert.equal(missingUrl.confirmed, false);
    assert.equal(missingUrl.url_grounded, false);
    assert.equal(missingUrl.primary_url, '');

    const check = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://ungrounded.example.com/fake',
        product_code: 'AB-123',
        barcode: '8801234567890',
        color_name: '블랙',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-123',
        barcode: '8801234567890',
        color_name: '블랙',
      },
      sources,
    }) as Record<string, any>;
    assert.equal(check.confirmed, false);
    assert.equal(check.url_grounded, false);
    assert.equal(check.primary_url, '');

    const blogSources = [
      { uri: 'https://random-blog.example.com/post/AB-123', title: 'Random Blog AB-123' },
    ];
    const nonBrandDomain = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://random-blog.example.com/post/AB-123',
        product_code: 'AB-123',
        color_name: '블랙',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-123',
        color_name: '블랙',
      },
      sources: blogSources,
    }) as Record<string, any>;
    assert.equal(nonBrandDomain.confirmed, false);
    assert.equal(nonBrandDomain.url_grounded, true);
    assert.equal(nonBrandDomain.domain_matched, false);

    const noIdOnPageSources = [
      { uri: 'https://www.tagbrand.com/item/other-shirt', title: 'TAGBRAND Shirt' },
    ];
    const noIdOnPage = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/other-shirt',
        product_code: 'AB-123',
        color_name: '블랙',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-123',
        color_name: '블랙',
      },
      sources: noIdOnPageSources,
      sourceText: 'TAGBRAND classic cotton shirt',
    }) as Record<string, any>;
    assert.equal(noIdOnPage.confirmed, false);
    assert.equal(noIdOnPage.domain_matched, true);
    assert.equal(noIdOnPage.identifier_matched, false);
  });

  it('accepts the redirect sources that Google Search really returns, and still needs the page', () => {
    const redirect = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC-1';
    const check = (productPageUrl: string, title: string, uri = redirect, sourceText = '품번: AB-123') =>
      verifyOfficialCandidateMatch({
        parsed: { product_page_url: productPageUrl, product_code: 'AB-123', color_name: '블랙' },
        tagInfo: { brand: 'TAGBRAND', product_code: 'AB-123', color_name: '블랙' },
        sources: [{ uri, title }],
        sourceText,
      }) as Record<string, any>;

    const page = 'https://www.musinsa.com/products/AB-123';
    const found = check(page, 'musinsa.com');
    assert.equal(found.url_grounded, true);
    assert.equal(found.primary_url, page);
    assert.equal(found.confirmed, true);
    assert.equal(check('https://global.musinsa.com/products/AB-123', 'musinsa.com').confirmed, true);

    // The site alone proves nothing: the page has to show the code.
    assert.equal(check(page, 'musinsa.com', redirect, 'TAGBRAND shirt').confirmed, false);

    // A domain that carries the brand's name can belong to anyone: it stays a suggestion.
    assert.equal(check('https://tagbrand.xyz/AB-123', 'tagbrand.xyz').confirmed, false);
    assert.equal(check('https://tagbrand.com/AB-123', 'tagbrand.com').confirmed, false);
    assert.equal(check('https://tagbrand.freehost.io/AB-123', 'freehost.io').url_grounded, false);
    assert.equal(check('https://notmusinsa.com/AB-123', 'notmusinsa.com').url_grounded, false);
    assert.equal(check('https://musinsa.com.shop.example/AB-123', 'musinsa.com').url_grounded, false);
    assert.equal(check(page, 'uniqlo.com').url_grounded, false);
    assert.equal(check(page, 'MUSINSA shirt').url_grounded, false);
    assert.equal(check(page, 'com').url_grounded, false);
    // A site name counts only from Google's own redirect address.
    assert.equal(check(page, 'musinsa.com', 'https://blog.example/post').url_grounded, false);
    assert.equal(
      check(page, 'musinsa.com', 'https://vertexaisearch.cloud.google.com.example/grounding-api-redirect/a')
        .url_grounded,
      false
    );
  });

  it('flags mismatched or missing candidate product_code, barcode, or colorway when tag knows them', () => {
    const codeMismatch = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-123',
        product_code: '999999',
        color_name: '블랙',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: '465-185',
        color_name: '블랙',
      },
      sources,
    }) as Record<string, any>;
    assert.equal(codeMismatch.confirmed, false);
    assert.ok(codeMismatch.mismatches.includes('product_code'));

    const missingCandCode = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-123',
        product_code: '',
        color_name: '블랙',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-123',
        color_name: '블랙',
      },
      sources,
    }) as Record<string, any>;
    assert.equal(missingCandCode.confirmed, false);
    assert.ok(missingCandCode.mismatches.includes('product_code'));

    const missingCandBarcode = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-123',
        barcode: '',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        barcode: '8801234567890',
      },
      sources,
      sourceText: 'EAN 8801234567890',
    }) as Record<string, any>;
    assert.equal(missingCandBarcode.confirmed, false);
    assert.ok(missingCandBarcode.mismatches.includes('barcode'));

    const barcodeMismatch = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-123',
        barcode: '8800000000000',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        barcode: '880 1234567890',
      },
      sources,
    }) as Record<string, any>;
    assert.equal(barcodeMismatch.confirmed, false);
    assert.ok(barcodeMismatch.mismatches.includes('barcode'));

    const colorMismatch = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-123',
        product_code: 'AB-123',
        color_name: '화이트',
        official_name: 'White Shirt',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-123',
        color_name: '블랙',
      },
      sources,
    }) as Record<string, any>;
    assert.equal(colorMismatch.confirmed, false);
    assert.equal(colorMismatch.color_mismatch, true);
    assert.ok(colorMismatch.mismatches.includes('color_name'));
  });

  it('confirms matching brand-domain candidate or link lookup page, and keeps tag values when unconfirmed', () => {
    const tagInfo = {
      brand: 'TAGBRAND',
      product_code: 'AB-123',
      barcode: '8801234567890',
      color_name: '블랙',
      detected_size: 'L',
      material_composition: '면 100%',
      care_tip: '찬물 세탁',
      retail_price_krw: 59000,
    };
    const confirmedCheck = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-123',
        product_code: 'AB123',
        barcode: '880-1234567890',
        color_name: '제트 블랙',
      },
      tagInfo,
      sources,
      sourceText: 'TAGBRAND item AB-123 / 8801234567890',
    }) as Record<string, any>;
    assert.equal(confirmedCheck.confirmed, true);
    assert.equal(confirmedCheck.domain_matched, true);
    assert.equal(confirmedCheck.identifier_matched, true);
    assert.equal(confirmedCheck.primary_url, 'https://www.tagbrand.com/item/AB-123');

    const urlLookupOk = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://shop.example.org/products/99/',
        official_name: 'Relaxed Oxford Shirt',
        confidence: 'high',
      },
      lookupMode: 'url',
      requestedUrl: 'https://shop.example.org/products/99',
      pageData: {
        readable: true,
        title: 'Relaxed Oxford Shirt | Example Shop',
        jsonLd: { name: 'Relaxed Oxford Shirt', sku: 'OX-10099' },
      },
    }) as Record<string, any>;
    assert.equal(urlLookupOk.confirmed, true);

    const urlLookupOmittedUrlAgrees = verifyOfficialCandidateMatch({
      parsed: {
        official_name: 'Relaxed Oxford Shirt',
        product_code: 'OX-10099',
        confidence: 'high',
      },
      lookupMode: 'url',
      requestedUrl: 'https://shop.example.org/products/99',
      pageData: {
        readable: true,
        title: 'Relaxed Oxford Shirt | Example Shop',
        jsonLd: { name: 'Relaxed Oxford Shirt', sku: 'OX-10099' },
      },
    }) as Record<string, any>;
    assert.equal(urlLookupOmittedUrlAgrees.confirmed, true);

    const urlLookupOmittedUrlDisagrees = verifyOfficialCandidateMatch({
      parsed: {
        official_name: 'Heavy Leather Trench Coat',
        product_code: 'TR-55555',
        confidence: 'high',
      },
      lookupMode: 'url',
      requestedUrl: 'https://shop.example.org/products/99',
      pageData: {
        readable: true,
        title: 'Relaxed Oxford Shirt | Example Shop',
        jsonLd: { name: 'Relaxed Oxford Shirt', sku: 'OX-10099' },
      },
    }) as Record<string, any>;
    assert.equal(urlLookupOmittedUrlDisagrees.confirmed, false);
    assert.equal(urlLookupOmittedUrlDisagrees.identifier_matched, false);

    const urlLookupOmittedUrlNoData = verifyOfficialCandidateMatch({
      parsed: {
        official_name: 'Relaxed Oxford Shirt',
        confidence: 'high',
      },
      lookupMode: 'url',
      requestedUrl: 'https://shop.example.org/products/99',
      pageData: { readable: false },
    }) as Record<string, any>;
    assert.equal(urlLookupOmittedUrlNoData.confirmed, false);

    const urlLookupDifferentPage = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://other.example.org/products/100',
        official_name: 'Relaxed Oxford Shirt',
        confidence: 'high',
      },
      lookupMode: 'url',
      requestedUrl: 'https://shop.example.org/products/99',
      pageData: {
        readable: true,
        title: 'Relaxed Oxford Shirt',
      },
    }) as Record<string, any>;
    assert.equal(urlLookupDifferentPage.confirmed, false);

    const urlLookupLabelledCode = (code: string) =>
      verifyOfficialCandidateMatch({
        parsed: { official_name: 'Relaxed Oxford Shirt', product_code: code, confidence: 'high' },
        sources: [{ uri: 'https://shop.example.org/products/99', title: 'shop' }],
        lookupMode: 'url',
        requestedUrl: 'https://shop.example.org/products/99',
        pageData: {
          readable: true,
          title: 'Relaxed Oxford Shirt',
          mainProductText: 'Relaxed Oxford Shirt SKU: RX-90001 in white',
        },
      }) as Record<string, any>;
    assert.equal(urlLookupLabelledCode('RX-90001').confirmed, true);
    assert.equal(urlLookupLabelledCode('RX-90002').confirmed, false);

    const urlLookupBarcode = (barcode: string, pageBarcode: string) =>
      verifyOfficialCandidateMatch({
        parsed: {
          official_name: 'Relaxed Oxford Shirt',
          product_code: 'RX-90001',
          barcode,
          confidence: 'high',
        },
        sources: [{ uri: 'https://shop.example.org/products/99', title: 'shop' }],
        lookupMode: 'url',
        requestedUrl: 'https://shop.example.org/products/99',
        pageData: {
          readable: true,
          title: 'Relaxed Oxford Shirt',
          jsonLd: { name: 'Relaxed Oxford Shirt', sku: 'RX-90001', gtin13: pageBarcode },
        },
      }) as Record<string, any>;
    assert.equal(urlLookupBarcode('8801234567890', '8801234567890').confirmed, true);
    assert.equal(urlLookupBarcode('8801234567890', '8809999999999').confirmed, false);
    const noPageBarcode = urlLookupBarcode('8801234567890', '');
    assert.equal(noPageBarcode.confirmed, true);
    assert.equal(noPageBarcode.barcode_matched, false);

    const unconfirmedCheck = { confirmed: false, color_mismatch: true, primary_url: '' };
    const merged = buildTagCandidateRawPayload(
      {
        brand: 'OTHER',
        product_code: 'OTHER-999',
        barcode: '1111111111111',
        color_name: '화이트',
        color_hex: '#FFFFFF',
        material_composition: '폴리 100%',
        care_tip: '드라이클리닝',
        retail_price_krw: 99000,
      },
      tagInfo,
      unconfirmedCheck
    ) as Record<string, any>;

    assert.equal(merged.brand, 'TAGBRAND');
    assert.equal(merged.product_code, 'AB-123');
    assert.equal(merged.barcode, '8801234567890');
    assert.equal(merged.color_name, '블랙');
    assert.equal(merged.color_hex, '');
    assert.equal(merged.material_composition, '면 100%');
    assert.equal(merged.care_tip, '찬물 세탁');
    assert.equal(merged.retail_price_krw, 59000);

    const serviceSrc = fs.readFileSync(SERVICE_PATH, 'utf8');
    assert.ok(serviceSrc.includes('official_lookup_token: null'));
    assert.ok(serviceSrc.includes('confirmed: false'));
  });

  it('GE5 (2): rejects partial codes (123 in 123456), related-product codes, short codes, unlabeled text, and unreadable pages', () => {
    const partialSources = [
      { uri: 'https://www.tagbrand.com/item/123456', title: 'TAGBRAND 123456' },
    ];
    const partialMatch = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/123456',
        product_code: '123',
        color_name: '블랙',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: '123',
        color_name: '블랙',
      },
      sources: partialSources,
      pageData: {
        readable: true,
        jsonLd: { name: 'Shirt', sku: '123456' },
        mainProductText: 'SKU: 123456',
      },
    }) as Record<string, any>;
    assert.equal(partialMatch.confirmed, false);
    assert.equal(partialMatch.identifier_matched, false);

    const shortCodeOnly = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/123',
        product_code: '123',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: '123',
      },
      sources: [{ uri: 'https://www.tagbrand.com/item/123', title: 'TAGBRAND 123' }],
      pageData: {
        readable: true,
        jsonLd: { name: 'Tee', sku: '123' },
        mainProductText: 'SKU: 123',
      },
    }) as Record<string, any>;
    assert.equal(shortCodeOnly.confirmed, false);
    assert.equal(shortCodeOnly.identifier_matched, false);

    const fiveCharPrefixMismatch = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/12345',
        product_code: '12345',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: '12345',
      },
      sources: [{ uri: 'https://www.tagbrand.com/item/12345', title: 'TAGBRAND 12345' }],
      pageData: {
        readable: true,
        mainProductText: '품번: 123456',
      },
    }) as Record<string, any>;
    assert.equal(fiveCharPrefixMismatch.confirmed, false);
    assert.equal(fiveCharPrefixMismatch.identifier_matched, false);

    const htmlWithRelatedProduct = `
      <html>
        <head>
          <title>Main Shirt | TAGBRAND</title>
          <script type="application/ld+json">
            { "@type": "Product", "name": "Main Shirt", "sku": "MAIN-99999", "isRelatedTo": { "sku": "REL-54321" } }
          </script>
        </head>
        <body>
          <main><h1>Main Shirt</h1><p>품번: MAIN-99999</p></main>
          <section class="related-products">
            <div class="card"><p>SKU: REL-54321</p></div>
          </section>
        </body>
      </html>
    `;
    const extracted = extractStructuredProductFromHtml(
      htmlWithRelatedProduct,
      'https://www.tagbrand.com/item/MAIN-99999'
    ) as Record<string, any>;
    const relatedOnly = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/MAIN-99999',
        product_code: 'REL-54321',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'REL-54321',
      },
      sources: [{ uri: 'https://www.tagbrand.com/item/MAIN-99999', title: 'REL-54321' }],
      pageData: {
        readable: true,
        title: extracted.title,
        jsonLd: extracted.jsonLd,
        mainProductText: extracted.mainProductText,
      },
    }) as Record<string, any>;
    assert.equal(relatedOnly.confirmed, false);
    assert.equal(relatedOnly.identifier_matched, false);

    const unreadablePage = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-12345',
        product_code: 'AB-12345',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-12345',
      },
      sources: [{ uri: 'https://www.tagbrand.com/item/AB-12345', title: 'TAGBRAND AB-12345' }],
      pageData: { readable: false },
    }) as Record<string, any>;
    assert.equal(unreadablePage.confirmed, false);
    assert.equal(unreadablePage.page_readable, false);
    assert.equal(unreadablePage.identifier_matched, false);

    const unlabeledText = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-12345',
        product_code: 'AB-12345',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-12345',
      },
      sources: [{ uri: 'https://www.tagbrand.com/item/AB-12345', title: 'TAGBRAND AB-12345' }],
      pageData: {
        readable: true,
        mainProductText: 'Pairs nicely with AB-12345 jacket in winter',
      },
    }) as Record<string, any>;
    assert.equal(unlabeledText.confirmed, false);

    const spacedMatch = verifyOfficialCandidateMatch({
      parsed: {
        product_page_url: 'https://www.tagbrand.com/item/AB-12345',
        product_code: 'AB12345',
      },
      tagInfo: {
        brand: 'TAGBRAND',
        product_code: 'AB-12345',
      },
      sources: [{ uri: 'https://www.tagbrand.com/item/AB-12345', title: 'TAGBRAND' }],
      pageData: {
        readable: true,
        mainProductText: 'Style No: AB 12345 XL Cotton',
      },
    }) as Record<string, any>;
    assert.equal(spacedMatch.confirmed, true);
  });
});

describe('numbers on a product page are compared by the field that states them', () => {
  const PAGE_URL = 'https://www.tagbrand.com/item/1';
  const look = (jsonLd: Record<string, unknown>, parsed: Record<string, unknown>, text = '') =>
    verifyOfficialCandidateMatch({
      lookupMode: 'url',
      requestedUrl: PAGE_URL,
      parsed: { product_page_url: PAGE_URL, official_name: 'Wool Blend Coat', confidence: 'high', ...parsed },
      pageData: { readable: true, title: 'Wool Blend Coat', jsonLd: { name: 'Wool Blend Coat', ...jsonLd }, mainProductText: text },
    }) as Record<string, any>;

  it('an 8-digit item number is still an item number', () => {
    const other = look({ sku: '12345678' }, { product_code: '87654321' });
    assert.equal(other.confirmed, false);
    assert.ok(other.mismatches.includes('product_code'));
    assert.equal(look({ sku: '12345678' }, { product_code: '12345678' }).confirmed, true);
    assert.equal(look({}, { product_code: '87654321' }, 'Style No: 12345678').confirmed, false);
  });

  it('an item number never agrees with a number the page calls a barcode', () => {
    const page = { sku: 'AB12345', gtin: '8801234567890' };
    const swapped = look(page, { product_code: '8801234567890' });
    assert.equal(swapped.confirmed, false);
    assert.ok(swapped.mismatches.includes('product_code'));
    assert.equal(look(page, { product_code: 'AB12345' }).confirmed, true);
    assert.equal(look(page, { barcode: '8801234567890' }).confirmed, true);
  });

  it('a long number in the item number field may be the barcode', () => {
    const page = { sku: '8801234567890' };
    assert.equal(look(page, { barcode: '8801234567890' }).barcode_matched, true);
    assert.equal(look(page, { product_code: '8801234567890' }).confirmed, true);
    assert.equal(look(page, { product_code: 'AB12345' }).confirmed, true);
    assert.equal(look(page, { barcode: '8800000000000' }).confirmed, false);
  });

  it('an 8-digit barcode is no item number, also when the shop repeats it as its sku', () => {
    assert.equal(look({ gtin8: '12345678' }, { product_code: 'AB12345' }).confirmed, true);
    assert.equal(look({ gtin8: '12345678', sku: '12345678' }, { product_code: 'AB12345' }).confirmed, true);
    assert.equal(look({ gtin8: '12345678' }, { barcode: '87654321' }).confirmed, false);
    assert.equal(look({}, { barcode: '87654321' }, 'Barcode: 12345678').confirmed, false);
  });
});

describe('STEP 2 (3): screenshot rejection and no raw screenshot fallback', () => {
  it('rejects found:false, missing found, and low-confidence screenshot extractions', () => {
    assert.equal(
      isAcceptableScreenshotExtraction({
        found: false,
        confidence: 'high',
        official_name: 'Coat',
        brand: 'BRAND',
        category: 'outer',
      }),
      false
    );
    assert.equal(
      isAcceptableScreenshotExtraction({
        found: true,
        confidence: 'low',
        official_name: 'Coat',
        brand: 'BRAND',
        category: 'outer',
      }),
      false
    );
    assert.equal(
      isAcceptableScreenshotExtraction({
        confidence: 'high',
        official_name: 'Coat',
        brand: 'BRAND',
        category: 'outer',
      }),
      false
    );
    assert.equal(
      isAcceptableScreenshotExtraction({
        found: true,
        confidence: 'medium',
        official_name: 'Coat',
        brand: 'BRAND',
        category: 'outer',
      }),
      true
    );
  });

  it('returns null official photos instead of raw screenshots when studio cut-out fails', async () => {
    const rawFront = 'data:image/jpeg;base64,RAWFRONT';
    const rawBack = 'data:image/jpeg;base64,RAWBACK';
    const failed = (await resolveScreenshotCutoutImages({
      validRawUrls: [rawFront, rawBack],
      frontIdx: 0,
      backIdx: 1,
      parsed: { category: 'top', color_name: 'Black', material: 'Cotton' },
      cutoutFn: async () => {
        throw new Error('cutout unavailable');
      },
    })) as Record<string, any>;

    assert.equal(failed.frontImageData, null);
    assert.equal(failed.backImageData, null);
    assert.equal(failed.cutoutSource, '');

    const studioFront = 'data:image/png;base64,STUDIOFRONT';
    const frontOnly = (await resolveScreenshotCutoutImages({
      validRawUrls: [rawFront, rawBack],
      frontIdx: 0,
      backIdx: 1,
      parsed: { category: 'top' },
      cutoutFn: async ({ side }: { side: string }) => {
        if (side === 'front') return { studioImageDataUrl: studioFront };
        return { studioImageDataUrl: '' };
      },
    })) as Record<string, any>;
    assert.equal(frontOnly.frontImageData, studioFront);
    assert.equal(frontOnly.backImageData, null);
    assert.equal(frontOnly.cutoutSource, 'ai_studio');
  });
});

describe('STEP 2 (4): resolveFrontAndBackOfficialImages returns no back photo on failure', () => {
  it('sets backImageData to null when the image picker call throws', async () => {
    const frontUrl = 'data:image/jpeg;base64,IMG0';
    const secondUrl = 'data:image/jpeg;base64,IMG1';
    const mockAi = {
      models: {
        generateContent: async () => {
          throw new Error('picker failed');
        },
      },
    };
    const result = (await resolveFrontAndBackOfficialImages(
      mockAi,
      ['https://cdn.example.com/0.jpg', 'https://cdn.example.com/1.jpg'],
      '블랙',
      async (url: string) => ({ dataUrl: url.endsWith('0.jpg') ? frontUrl : secondUrl })
    )) as Record<string, any>;

    assert.equal(result.frontImageData, frontUrl);
    assert.equal(result.backImageData, null);
  });
});

describe('STEP 2 (5): NewAcquisitionWizard barcode clear, hidden link, and stale lookup guards', () => {
  it('clears the slot barcode on tag photo replace/remove, avoids sending hidden link in capture mode, and ignores stale lookup responses', () => {
    const src = fs.readFileSync(WIZARD_PATH, 'utf8');

    // Barcode tracking & clearing on replace and both remove buttons
    assert.ok(src.includes('const tagBarcodeBySlotRef = useRef({ primary: \'\', secondary: \'\' });'));
    assert.ok(src.includes('const clearSlotBarcode = (slot) => {'));
    assert.ok(src.includes("clearSlotBarcode(slotKey);"));
    assert.ok(src.includes("clearSlotBarcode('primary');"));
    assert.ok(src.includes("clearSlotBarcode('secondary');"));

    // Capture mode does not send hidden productUrl; it only sends a link explicitly carried
    // from a requires_capture response and displayed as a removable line.
    const shotStart = src.indexOf('const handleRunScreenshotIngest = async () => {');
    assert.ok(shotStart > -1);
    const shotBlock = src.slice(shotStart, src.indexOf('const selectedMeasurements =', shotStart));
    assert.equal(shotBlock.includes('productUrl.trim()'), false);
    assert.ok(shotBlock.includes("source_url: captureSourceUrl || '',"));

    const urlLookupStart = src.indexOf('const handleRunOnlineUrlLookup = async () => {');
    const urlLookupEnd = src.indexOf('const handleScreenshotFile = async', urlLookupStart);
    assert.ok(urlLookupStart > -1 && urlLookupEnd > urlLookupStart);
    const urlLookupBlock = src.slice(urlLookupStart, urlLookupEnd);
    const requiresIdx = urlLookupBlock.indexOf("else if (res?.status === 'requires_capture')");
    const fallbackElseIdx = urlLookupBlock.indexOf('} else {', requiresIdx);
    assert.ok(requiresIdx > -1 && fallbackElseIdx > requiresIdx);
    assert.ok(
      urlLookupBlock.slice(requiresIdx, fallbackElseIdx).includes('setCaptureSourceUrl(trimmed);')
    );
    assert.ok(urlLookupBlock.slice(fallbackElseIdx).includes("setCaptureSourceUrl('');"));
    assert.equal(urlLookupBlock.slice(fallbackElseIdx).includes('setCaptureSourceUrl(trimmed);'), false);

    const switchCaptureIdx = src.indexOf('data-acq-switch-capture="true"');
    assert.ok(switchCaptureIdx > -1);
    assert.ok(src.slice(switchCaptureIdx, switchCaptureIdx + 320).includes("setCaptureSourceUrl('');"));
    assert.ok(src.includes('data-acq-capture-source-url="true"'));
    assert.ok(src.includes('data-acq-capture-source-remove="true"'));

    // Stale lookup sequence guard across offline, online URL, and screenshot lookups
    assert.ok(src.includes('const lookupSeqRef = useRef(0);'));
    assert.ok(src.includes('const invalidatePendingLookup = () => {'));
    const seqGuards = src.match(/lookupSeqRef\.current !== seq/g) || [];
    assert.ok(seqGuards.length >= 6, `Expected >= 6 stale-response guards, got ${seqGuards.length}`);
    assert.ok(src.includes('const tagPhotoSeqRef = useRef({ primary: 0, secondary: 0 });'));
    assert.ok(src.includes('const screenshotSeqRef = useRef({ main: 0, back: 0, size: 0, care: 0 });'));
    assert.ok(src.includes('const [preparingPhotoCount, setPreparingPhotoCount] = useState(0);'));
    assert.ok(src.includes('const preparingPhoto = preparingPhotoCount > 0;'));
    assert.ok(src.includes('if (preparingPhoto) return;'));
    assert.ok(src.includes('disabled={busy || preparingPhoto ||'));
    assert.ok(src.includes('if (!mountedRef.current || screenshotSeqRef.current[key] !== nextSeq) return;'));
    const tagPhotoStart = src.indexOf('const handleTagPhotoFile = async (slot, file) => {');
    const tagPhotoBlock = src.slice(tagPhotoStart, src.indexOf('const handleRunOfflineLookup =', tagPhotoStart));
    assert.ok((tagPhotoBlock.match(/invalidatePendingLookup\(\);/g) || []).length >= 3);
    const shotPhotoStart = src.indexOf('const handleScreenshotFile = async (slotKey, file) => {');
    const shotPhotoBlock = src.slice(shotPhotoStart, src.indexOf('const handleRunScreenshotIngest =', shotPhotoStart));
    assert.ok((shotPhotoBlock.match(/invalidatePendingLookup\(\);/g) || []).length >= 2);
    assert.ok(src.includes('screenshotSeqRef.current[key] += 1;'));
    assert.ok(src.includes('screenshotSeqRef.current.main += 1;'));
    const manualIdx = src.indexOf('data-acq-manual-query="true"');
    assert.ok(manualIdx > -1);
    const manualBlock = src.slice(manualIdx, manualIdx + 260);
    assert.ok(manualBlock.includes('invalidatePendingLookup();'));
    const urlIdx = src.indexOf('data-acq-online-url-input="true"');
    assert.ok(urlIdx > -1);
    const urlBlock = src.slice(urlIdx, urlIdx + 260);
    assert.ok(urlBlock.includes('invalidatePendingLookup();'));
    assert.ok(src.includes('data-official-unconfirmed-badge="true"'));
    assert.ok(src.includes('data-official-unconfirmed-notice="true"'));
    assert.ok(src.includes("tx(lang, '확인되지 않음', 'Not confirmed')"));
    assert.ok(src.includes('data-suggestion-field="official_name"'));
    assert.equal(src.includes('누끼'), false);
  });
});

describe('STEP: official product size input for empty lists, custom sizes, and no-size items', () => {
  it('saves typed sizes as user entries (not locked) and accepts empty size only for sizeSource=none', () => {
    const emptyListSnap = normalizeSnapshotPayload(
      { official_name: 'Canvas Tote', brand: 'BRAND', category: 'accessory' },
      { acquisitionType: 'new_online_url' }
    ) as Record<string, any>;
    assert.deepEqual(emptyListSnap.available_sizes, []);

    const typedOnEmpty = buildAuthoritativeOfficialGarmentData(emptyListSnap, '95') as Record<string, any>;
    assert.equal(typedOnEmpty.size, '95');
    assert.equal(typedOnEmpty.size_source, 'user');
    assert.equal(typedOnEmpty.locked_fields.includes('size'), false);
    assert.deepEqual(JSON.parse(typedOnEmpty.official_measurements_json), {
      unit: 'cm',
      selected_size: '',
      metrics: {},
      size_chart: {},
    });

    const listedSnap = normalizeSnapshotPayload(
      {
        official_name: 'Oxford Shirt',
        brand: 'BRAND',
        category: 'top',
        available_sizes: ['S', 'M', 'L'],
        size_chart: { M: { chest: 54 } },
      },
      { acquisitionType: 'new_offline_tag' }
    ) as Record<string, any>;

    const officialPick = buildAuthoritativeOfficialGarmentData(listedSnap, 'm', {
      sizeSource: 'official',
    }) as Record<string, any>;
    assert.equal(officialPick.size, 'M');
    assert.equal(officialPick.size_source, 'official');
    assert.equal(officialPick.locked_fields.includes('size'), true);
    assert.deepEqual(JSON.parse(officialPick.official_measurements_json).metrics, { chest: 54 });

    const customOverList = buildAuthoritativeOfficialGarmentData(listedSnap, '  XXXL  ', {
      sizeSource: 'user',
    }) as Record<string, any>;
    assert.equal(customOverList.size, 'XXXL');
    assert.equal(customOverList.size_source, 'user');
    assert.equal(customOverList.locked_fields.includes('size'), false);
    assert.deepEqual(JSON.parse(customOverList.official_measurements_json).metrics, {});
    assert.equal(JSON.parse(customOverList.official_measurements_json).selected_size, '');

    const clampedCustom = buildAuthoritativeOfficialGarmentData(listedSnap, 'X'.repeat(40), {
      sizeSource: 'user',
    }) as Record<string, any>;
    assert.equal(clampedCustom.size.length, 32);
    assert.equal(clampedCustom.size_source, 'user');

    assert.throws(
      () => buildAuthoritativeOfficialGarmentData(listedSnap, 'XXXL'),
      (err: Error & { status?: number }) => err.status === 400
    );

    assert.throws(
      () => buildAuthoritativeOfficialGarmentData(listedSnap, '', { sizeSource: 'user' }),
      (err: Error & { status?: number }) => err.status === 400
    );

    const noSize = buildAuthoritativeOfficialGarmentData(listedSnap, 'ignored', {
      sizeSource: 'none',
    }) as Record<string, any>;
    assert.equal(noSize.size, '');
    assert.equal(noSize.size_source, 'none');
    assert.equal(noSize.locked_fields.includes('size'), false);
    assert.deepEqual(JSON.parse(noSize.official_measurements_json).metrics, {});

    assert.throws(
      () => buildAuthoritativeOfficialGarmentData(emptyListSnap, ''),
      (err: Error & { status?: number }) => err.status === 400
    );

    const crudRouteSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'server/routes/garmentCrudRoutes.js'),
      'utf8'
    );
    assert.ok(crudRouteSrc.includes('sizeSource: req.body?.size_source'));
  });

  it('renders custom size input, Other and No size choices, draft restore, and reset in NewAcquisitionWizard', () => {
    const src = fs.readFileSync(WIZARD_PATH, 'utf8');

    assert.ok(src.includes("사이즈를 직접 입력해 주세요 (예: M, 95, 28)"));
    assert.ok(src.includes("Type your size (e.g. M, 95, 28)"));
    assert.ok(src.includes("tx(lang, '직접 입력', 'Other')"));
    assert.ok(src.includes("tx(lang, '없음', 'No size')"));
    assert.ok(src.includes('data-official-size-input="true"'));
    assert.ok(src.includes('data-official-size-custom="true"'));
    assert.ok(src.includes('data-official-size-none="true"'));
    assert.ok(src.includes('maxLength={32}'));
    assert.ok(src.includes('minHeight: 44'));
    assert.ok(src.includes('height: 44'));
    assert.ok(src.includes("size_source: resolvedSizeSource,"));
    assert.ok(src.includes("initialDraft?.sizeMode === 'none'"));
    assert.ok(src.includes("setSizeMode('official');"));
    assert.ok(src.includes("setSizeMode('custom');"));
    assert.ok(src.includes("const hasValidSize = sizeMode === 'none' || Boolean(selectedSize.trim());"));
    assert.ok(src.includes('disabled={saving || !hasValidSize || (!savingToWishlist && !hasClosetOwnershipProof)}') || src.includes('isUnconfirmedSuggestion'));
    assert.ok(src.includes('? !canSaveSuggestion'));
    assert.equal(src.includes('누끼'), false);
  });

  it('maps snapshot locked_fields to canonical DB keys and keeps typed size unlocked', () => {
    const snap = normalizeSnapshotPayload(
      {
        official_name: 'Merino Tee',
        brand: 'TAGBRAND',
        category: 'top',
        fabric: 'Wool',
        available_sizes: ['S', 'M'],
        size_chart: { M: { chest: 52 } },
      },
      { acquisitionType: 'new_offline_tag', officialSourceUrl: 'https://www.tagbrand.com/item/1' }
    ) as Record<string, any>;

    const userTyped = buildAuthoritativeOfficialGarmentData(snap, '95', {
      sizeSource: 'user',
    }) as Record<string, any>;
    assert.ok(userTyped.locked_fields.includes('name'));
    assert.ok(userTyped.locked_fields.includes('brand'));
    assert.ok(userTyped.locked_fields.includes('official_source_url'));
    assert.equal(userTyped.locked_fields.includes('official_name'), false);
    assert.equal(userTyped.locked_fields.includes('size'), false);

    const officialPicked = buildAuthoritativeOfficialGarmentData(snap, 'M', {
      sizeSource: 'official',
    }) as Record<string, any>;
    assert.ok(officialPicked.locked_fields.includes('size'));

    const crudRouteSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'server/routes/garmentCrudRoutes.js'),
      'utf8'
    );
    assert.ok(crudRouteSrc.includes('officialAuthData && Number(officialAuthData.official_locked || 0) === 1 ? 1 : 0'));
    assert.ok(crudRouteSrc.includes('locked_fields_json'));
  });
});
