import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { overlayEditedFields } from '../../src/shared/garmentEditPatch.js';
import {
  buildResaleListingProof,
  formatResalePriceKrw,
  normalizeYearMonth,
  sanitizeStoreOrChannel,
  whitelistCareHistory,
  whitelistPurchaseProof,
} from '../../src/shared/resaleListingProof.js';
import {
  type ResaleGarmentInput,
  formatResaleColorLabel,
  formatResaleFabricLabel,
  generateResaleListingCopy,
  getResaleSpecCardHeaderLabel,
  hasStaleReceiptMentionInDraft,
  isResaleGarmentAuthenticated,
  syncEditedDraftWithGenerated,
} from '../../src/utils/resaleListingKit.ts';

const ROOT = path.resolve(process.cwd());

describe('Resale listing purchase proof & care history', () => {
  it('whitelists receipt fields and strips card, order, contact, address, and barcode data', () => {
    const sensitiveReceipt = {
      proofType: 'receipt',
      storeName: '공식 온라인 (카드번호: 4111-****-****-1234, Tel: 010-9876-5432)',
      purchaseDate: '2025-03-18',
      totalAmountKrw: 249999.6,
      cardNumber: '4111-1111-1111-1234',
      cardLast4: '1234',
      cardIssuer: '현대카드',
      approvalNumber: 'APPR-88990011',
      orderNumber: 'ORD-20250318-998877',
      receiptNumber: 'RCPT-445566',
      buyerName: '홍길동',
      phone: '010-9876-5432',
      email: 'buyer@example.com',
      address: '서울시 강남구 테헤란로 123 101호',
      streetAddress: '123 Teheran-ro, Gangnam-gu',
      postalCode: '06123',
      barcode: '8801234567890',
      barcodeText: '8801234567890',
      imageSha256: 'deadbeefcafebabe00112233',
    };

    const garment: ResaleGarmentInput = {
      id: 101,
      name: '울 발마칸 코트',
      brand: 'COS',
      size: 'L',
      price: 250000,
      wear_count: 2,
      barcode: '8801234567890',
      acquisition_type: 'new_online_url',
      purchase_store: '성수동 개인 편집숍',
      ownership_proof_method: 'receipt',
      receipt_image_url: '/uploads/private-receipt-999.jpg',
      receipt_verified_at: '2026-12-01T00:00:00.000Z',
      receipt_meta: sensitiveReceipt,
      care_events: [
        {
          type: 'dry_clean',
          date: '2026-11-09',
          shopName: '강남명품세탁',
          phone: '02-555-7777',
          address: '서울시 강남구 압구정로 45',
          receiptNumber: 'CLEAN-778899',
          note: '고객 홍길동 요청',
        },
      ],
      repairs: [],
    };

    const ko = generateResaleListingCopy(garment, 'danggeun', 'ko', { receipt: sensitiveReceipt });
    const en = generateResaleListingCopy(garment, 'kream', 'en', { receipt: sensitiveReceipt });
    const forbidden = [
      '4111', '1234', '현대카드', 'APPR-88990011', 'ORD-20250318-998877', 'RCPT-445566',
      '홍길동', '010-9876-5432', '02-555-7777', 'buyer@example.com', '테헤란로', '압구정로',
      'Teheran-ro', '06123', '8801234567890', 'deadbeef', 'private-receipt-999',
      '강남명품세탁', 'CLEAN-778899', '2025-03-18', '2026-11-09',
      '성수동 개인 편집숍',
    ];
    for (const token of forbidden) {
      assert.equal(ko.body.includes(token), false, `KO leaked: ${token}`);
      assert.equal(en.body.includes(token), false, `EN leaked: ${token}`);
    }
    assert.ok(ko.body.includes('구매 영수증 보유 (2025-03, 공식 온라인, 가격 ₩250,000)'));
    assert.ok(en.body.includes('Purchase receipt on file (2025-03, Official online, price ₩250,000)'));
  });

  it('enforces month precision and scrubs embedded PII from store names', () => {
    assert.equal(normalizeYearMonth('2025-03-28'), '2025-03');
    assert.equal(normalizeYearMonth('2025.3.9'), '2025-03');
    assert.equal(normalizeYearMonth('2025/03/18T12:34:56Z'), '2025-03');
    assert.equal(normalizeYearMonth('2025년 3월 18일'), '2025-03');
    assert.equal(normalizeYearMonth('20250318'), '2025-03');
    assert.equal(normalizeYearMonth('2025-13-01'), null);
    assert.equal(formatResalePriceKrw(249999.6, 'ko'), '₩250,000');
    assert.equal(formatResalePriceKrw(189000, 'en'), '₩189,000');
    assert.equal(sanitizeStoreOrChannel('COS 강남점 서울시 강남구 테헤란로 123 (06123)'), 'COS 강남점');
    assert.equal(sanitizeStoreOrChannel('COS 강남점 테헤란로 123'), 'COS 강남점');
    assert.equal(sanitizeStoreOrChannel('편집숍 성수이로7길 15-2 2층'), '편집숍');
    assert.equal(sanitizeStoreOrChannel('29CM'), '29CM');
    assert.equal(sanitizeStoreOrChannel('COS Atelier'), 'COS Atelier');
    assert.equal(sanitizeStoreOrChannel('4111-****-****-1234'), null);
    assert.equal(sanitizeStoreOrChannel('user@example.com'), null);
  });

  it('hides purchase proof and care history blocks when data is missing or toggled off', () => {
    const bare: ResaleGarmentInput = {
      id: 202,
      name: '코튼 셔츠',
      brand: 'Uniqlo',
      price: 49900,
      wear_count: 0,
      acquisition_type: 'existing',
      receipt_meta: {},
      garment_details: { care_profile: { washMethod: 'machine_normal', source: 'inferred' } },
      repairs: [],
    };
    const emptyBundle = buildResaleListingProof(bare, { lang: 'ko' });
    assert.equal(emptyBundle.purchase.hasData, false);
    assert.equal(emptyBundle.purchase.bulletLine, null);
    assert.equal(emptyBundle.care.hasData, false);
    assert.deepEqual([...emptyBundle.care.lines], []);

    const piiOnly = whitelistPurchaseProof(
      { name: '셔츠' },
      { cardNumber: '4111-1111-1111-1234', buyerName: '홍길동', phone: '010-1111-2222', orderNumber: 'ORD-123456' }
    );
    assert.equal(piiOnly.hasData, false);

    const bareKo = generateResaleListingCopy(bare, 'danggeun', 'ko');
    assert.equal(bareKo.body.includes('구매 영수증'), false);
    assert.equal(bareKo.body.includes('구매 이력'), false);
    assert.equal(bareKo.body.includes('관리 이력'), false);
    assert.equal(bareKo.body.includes('수선 이력'), false);

    const rich: ResaleGarmentInput = {
      id: 203,
      name: '캐시미어 니트',
      brand: 'COS',
      price: 290000,
      wear_count: 3,
      purchase_date: '2025-03-04',
      purchase_store: '공식 온라인',
      ownership_proof_method: 'receipt',
      last_washed_date: '2026-11-12',
      wash_count: 2,
    };
    const toggledOff = generateResaleListingCopy(rich, 'bunjang', 'ko', {
      includePurchaseProof: false,
      includeCareHistory: false,
    });
    assert.equal(toggledOff.body.includes('구매 영수증'), false);
    assert.equal(toggledOff.body.includes('관리 이력'), false);
  });

  it('formats Korean and English purchase proof and care history summaries', () => {
    const garment: ResaleGarmentInput = {
      id: 303,
      name: '트렌치 코트',
      brand: 'Burberry',
      price: 1850000,
      wear_count: 0,
      purchase_date: '2025-03-21',
      acquisition_type: 'new_online_url',
      ownership_proof_method: 'receipt',
      receipt_verified_at: '2026-12-01T00:00:00.000Z',
      care_events: [
        { type: 'dry_clean', date: '2025-11-04' },
        { type: 'dry_clean', date: '2026-04-12' },
        { type: 'dry_clean', date: '2026-11-19' },
      ],
      repairs: [],
    };
    const koBundle = buildResaleListingProof(garment, { lang: 'ko' });
    assert.equal(
      koBundle.purchase.summary,
      '구매 영수증 보유 (영수증 날짜 없음, 회원이 적은 구매월 2025-03, 공식 온라인, 가격 ₩1,850,000)'
    );
    assert.deepEqual([...koBundle.care.lines], ['드라이클리닝 3회, 마지막 2026-11', '기록된 수선 없음']);

    const enBundle = buildResaleListingProof(garment, { lang: 'en' });
    assert.equal(
      enBundle.purchase.summary,
      'Purchase receipt on file (no receipt date, member-entered month 2025-03, Official online, price ₩1,850,000)'
    );
    assert.deepEqual([...enBundle.care.lines], ['Dry cleaned 3 times, last 2026-11', 'No repairs recorded']);

    const koCopy = generateResaleListingCopy(garment, 'danggeun', 'ko');
    assert.ok(
      koCopy.body.includes(
        '• 구매 영수증 보유 (영수증 날짜 없음, 회원이 적은 구매월 2025-03, 공식 온라인, 가격 ₩1,850,000)'
      )
    );
    assert.ok(koCopy.body.includes('• 관리 이력: 드라이클리닝 3회, 마지막 2026-11'));
    assert.ok(koCopy.body.includes('• 기록된 수선 없음'));

    const enCopy = generateResaleListingCopy(garment, 'kream', 'en');
    assert.ok(
      enCopy.body.includes(
        '- Purchase receipt on file (no receipt date, member-entered month 2025-03, Official online, price ₩1,850,000)'
      )
    );
    assert.ok(enCopy.body.includes('- Care history: Dry cleaned 3 times, last 2026-11'));
    assert.ok(enCopy.body.includes('- No repairs recorded'));
  });

  it('derives care history from laundry lastWashedDate, care_label_scan, and wear_logs', () => {
    const garment: ResaleGarmentInput = {
      id: 404,
      name: '캐시미어 머플러',
      brand: 'Acne Studios',
      wear_count: 0,
      garment_details: { care_profile: { washMethod: 'dry_clean_only', source: 'care_label_scan' } },
    };
    const wearLogs = [
      { status: 'worn', item_ids: [404, 505], worn_date: '2026-10-02', note: '홍길동 미팅' },
      { status: 'worn', item_ids: '[404]', worn_date: '2026-10-20', note: '비밀 메모' },
      { status: 'planned', item_ids: [404], worn_date: '2026-12-01' },
    ];
    const care = whitelistCareHistory(garment, { lastWashedDate: '2026-11-08', wearLogs });
    assert.equal(care.hasData, true);
    assert.equal(care.wearCount, 2);
    assert.equal(care.lastWornMonth, '2026-10');
    assert.equal(care.lastCleanedMonth, '2026-11');
    assert.equal(care.careLabelScanned, true);

    const koBundle = buildResaleListingProof(garment, { lang: 'ko', lastWashedDate: '2026-11-08', wearLogs });
    assert.deepEqual([...koBundle.care.lines], ['최근 세탁: 2026-11 · 착용 2회', '케어 라벨 스캔됨']);
    assert.equal(koBundle.care.lines.join(' ').includes('홍길동'), false);
  });

  it('wires conditional proof and care checkboxes inside ResaleListingKitModal', () => {
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('buildResaleListingProof'));
    assert.ok(modalSrc.includes('data-resale-proof-option="purchase"'));
    assert.ok(modalSrc.includes('data-resale-proof-option="care"'));
    assert.ok(modalSrc.includes('type="checkbox"'));
    assert.ok(modalSrc.includes('lastWashedByGarmentId'));
    assert.ok(modalSrc.includes('draftEdited'));
    assert.ok(modalSrc.includes('data-resale-reset-copy-btn="true"'));
    assert.ok(modalSrc.includes('자동 문구 다시 넣기'));
  });

  it('strictly validates store names and rejects leading Korean/English addresses and payment tokens', () => {
    assert.equal(sanitizeStoreOrChannel('COS ORD-AB1234'), null);
    assert.equal(sanitizeStoreOrChannel('COS Visa ending 1234'), null);
    assert.equal(sanitizeStoreOrChannel('COS MasterCard'), null);
    assert.equal(sanitizeStoreOrChannel('COS 주문건'), null);
    assert.equal(sanitizeStoreOrChannel('COS 카드승인'), null);
    assert.equal(sanitizeStoreOrChannel('테헤란로 123'), null);
    assert.equal(sanitizeStoreOrChannel('성수이로7길 15-2'), null);
    assert.equal(sanitizeStoreOrChannel('역삼동 123-4'), null);
    assert.equal(sanitizeStoreOrChannel('123 Main Street'), null);
    assert.equal(sanitizeStoreOrChannel('Main St'), null);
    assert.equal(sanitizeStoreOrChannel('user@internal'), null);
    assert.equal(sanitizeStoreOrChannel('www.cos.com'), null);
    assert.equal(sanitizeStoreOrChannel('One Two Three Four Five'), null);
    assert.equal(sanitizeStoreOrChannel('ABCDEFGHIJKLMNOPQRSTUVWXYZ'), null);

    const fallback = whitelistPurchaseProof({
      purchase_store: 'COS ORD-AB1234',
      acquisition_type: 'new_online_url',
      purchase_date: '2025-05-10',
    });
    assert.equal(fallback.storeName, null);
    assert.equal(fallback.storeChannelKey, 'official_online');
  });

  it('never interpolates free-text care_tip into KO or EN listing copy', () => {
    const garment: ResaleGarmentInput = {
      id: 501,
      name: '울 재킷',
      brand: 'COS',
      price: 220000,
      wear_count: 1,
      care_tip: '개인 메모: 010-1234-5678 테헤란로 123 세탁소 맡기기',
    };
    const koEnabled = generateResaleListingCopy(garment, 'danggeun', 'ko', { includeCareHistory: true });
    const koDisabled = generateResaleListingCopy(garment, 'danggeun', 'ko', { includeCareHistory: false });
    const enEnabled = generateResaleListingCopy(garment, 'kream', 'en', { includeCareHistory: true });
    for (const copy of [koEnabled, koDisabled, enEnabled]) {
      assert.equal(copy.body.includes('개인 메모'), false);
      assert.equal(copy.body.includes('010-1234-5678'), false);
      assert.equal(copy.body.includes('테헤란로'), false);
    }
  });

  it('does not trigger receipt-on-file from metadata containing only date, merchant, or amount', () => {
    const metaOnly = whitelistPurchaseProof(
      { id: 502, name: '니트' },
      { purchaseDate: '2025-04-12', storeName: 'COS', totalAmountKrw: 150000 }
    );
    assert.equal(metaOnly.hasData, true);
    assert.equal(metaOnly.hasReceipt, false);
    const bundle = buildResaleListingProof(
      { id: 502, name: '니트' },
      { lang: 'en', receipt: { purchaseDate: '2025-04-12', storeName: 'COS', totalAmountKrw: 150000 } }
    );
    assert.equal(bundle.purchase.summary?.includes('Purchase receipt on file'), false);
    assert.equal(bundle.purchase.bulletLine, '- Purchase info: 2025-04');
    assert.equal(bundle.purchase.bulletLine?.includes('150,000'), false);
    assert.equal(bundle.purchase.bulletLine?.includes('COS'), false);
  });

  it('claims a receipt only when it was verified, never from a stored picture alone', () => {
    const picture = { id: 502, name: '니트', purchase_date: '2025-04-12', receipt_image_url: '/r.jpg' };
    const verifiedAt = '2026-12-01T00:00:00.000Z';
    const claims = (extra: object) => {
      const garment = { ...picture, ...extra } as ResaleGarmentInput;
      const body = generateResaleListingCopy(garment, 'danggeun', 'ko').body;
      assert.equal(body.includes('구매 영수증 보유'), whitelistPurchaseProof(garment).hasReceipt);
      return whitelistPurchaseProof(garment).hasReceipt;
    };
    assert.equal(claims({}), false);
    assert.equal(claims({ ownership_proof_method: 'receipt' }), false);
    assert.equal(
      claims({ receipt_meta: { proofType: 'receipt', receiptVerified: false, receiptCheck: 'not_checked' } }),
      false
    );
    // Rows moved from the wishlist before this rule carry a verified time without a check.
    assert.equal(
      claims({
        ownership_proof_method: 'receipt',
        receipt_verified_at: verifiedAt,
        receipt_meta: { proofType: 'receipt', inspectionMode: 'magic_bytes_only' },
      }),
      false
    );
    assert.equal(
      claims({
        ownership_proof_method: 'receipt',
        receipt_verified_at: verifiedAt,
        receipt_meta: { proofType: 'receipt', inspectionMode: 'gemini_vision', receiptVerified: true },
      }),
      true
    );
  });

  it('attributes generic laundry dates to last cleaned rather than dry cleaning', () => {
    const garment: ResaleGarmentInput = {
      id: 503,
      name: '울 코트',
      care_events: [{ type: 'dry_clean', date: '2025-11-04' }],
    };
    const enBundle = buildResaleListingProof(garment, { lang: 'en', lastWashedDate: '2026-11-10' });
    assert.deepEqual([...enBundle.care.lines], ['Dry cleaned 1 time, last 2025-11 · Last cleaned: 2026-11']);
    const koBundle = buildResaleListingProof(garment, { lang: 'ko', lastWashedDate: '2026-11-10' });
    assert.deepEqual([...koBundle.care.lines], ['드라이클리닝 1회, 마지막 2025-11 · 최근 세탁: 2026-11']);

    const withWashEvent = buildResaleListingProof(
      {
        id: 504,
        name: '울 코트',
        care_events: [
          { type: 'dry_clean', date: '2025-10-01' },
          { type: 'dry_clean', date: '2025-11-01' },
          { type: 'wash', date: '2026-04-01' },
        ],
      },
      { lang: 'en' }
    );
    assert.deepEqual([...withWashEvent.care.lines], ['2 dry cleanings, 1 wash · Last cleaned: 2026-04']);
  });

  it('uses scanned care label instructions instead of historical cleaning method', () => {
    const garment: ResaleGarmentInput = {
      id: 505,
      name: '실크 블라우스',
      garment_details: { care_profile: { washMethod: 'hand_wash', source: 'care_label_scan' } },
      care_events: [{ type: 'dry_clean', date: '2026-10-05' }],
    };
    const enBundle = buildResaleListingProof(garment, { lang: 'en' });
    assert.deepEqual([...enBundle.care.lines], ['Dry cleaned 1 time, last 2026-10', 'Care label scanned']);
    const koBundle = buildResaleListingProof(garment, { lang: 'ko' });
    assert.deepEqual([...koBundle.care.lines], ['드라이클리닝 1회, 마지막 2026-10', '케어 라벨 스캔됨']);
  });

  it('filters wear logs by string garment id and skips wear logs when id is missing', () => {
    const wearLogs = [
      { status: 'worn', item_ids: ['sample-coat-1'], worn_date: '2026-09-12' },
      { status: 'worn', item_ids: ['other-item-2'], worn_date: '2026-11-20' },
      { status: 'worn', worn_date: '2026-12-01' },
    ];
    const matched = whitelistCareHistory({ id: 'sample-coat-1', name: '코트' }, { wearLogs });
    assert.equal(matched.wearCount, 1);
    assert.equal(matched.lastWornMonth, '2026-09');

    const noId = whitelistCareHistory({ name: '코트' }, { wearLogs });
    assert.equal(noId.wearCount, 0);
    assert.equal(noId.lastWornMonth, null);
  });

  it('reports repair history as recorded rather than none when has_repairs is true with empty array', () => {
    const enBundle = buildResaleListingProof({ id: 506, name: '데님', has_repairs: true, repairs: [] }, { lang: 'en' });
    assert.deepEqual([...enBundle.care.lines], ['Repair history: yes (details not recorded)']);
    const koBundle = buildResaleListingProof({ id: 506, name: '데님', has_repairs: true, repairs: [] }, { lang: 'ko' });
    assert.deepEqual([...koBundle.care.lines], ['수선 이력 있음 (상세 미기록)']);
  });

  it('parses ItemDetailSheet resale price safely and keeps explicitly cleared fields cleared', () => {
    const sheetSrc = fs.readFileSync(path.join(ROOT, 'src/components/ItemDetailSheet.jsx'), 'utf8');
    assert.ok(sheetSrc.includes('price: parseSafePriceKrw(price) ?? 0'));
    assert.equal(sheetSrc.includes('purchaseStore.trim() || garment.purchase_store'), false);
  });

  it('never copies free-text purchase_store or receipt storeName into generated listing copy', () => {
    const inStore: ResaleGarmentInput = {
      id: 601,
      name: '울 재킷',
      brand: 'COS',
      price: 290000,
      purchase_date: '2025-05-12',
      purchase_store: 'COS 한남 플래그십',
      acquisition_type: 'new_offline_tag',
      receipt_meta: { storeName: '개인 부티크', purchaseDate: '2025-05-12' },
    };
    const ko = generateResaleListingCopy(inStore, 'danggeun', 'ko');
    const en = generateResaleListingCopy(inStore, 'kream', 'en');
    assert.equal(ko.body.includes('한남 플래그십'), false);
    assert.equal(ko.body.includes('개인 부티크'), false);
    assert.equal(en.body.includes('한남 플래그십'), false);
    assert.equal(en.body.includes('개인 부티크'), false);
    assert.ok(ko.body.includes('• 구매 이력: 2025-05, 오프라인 매장, 가격 ₩290,000'));
    assert.ok(en.body.includes('- Purchase info: 2025-05, In-store, price ₩290,000'));

    const storeOnly = whitelistPurchaseProof({ id: 602, purchase_store: '29CM', acquisition_type: 'existing' });
    assert.equal(storeOnly.hasData, false);
    assert.equal(storeOnly.storeName, null);
    assert.equal(storeOnly.storeChannelKey, null);
  });

  it('uses exact care wording for date-only wash, scanned-label-only, and never infers dry cleaning without an event', () => {
    const dateOnly = { id: 603, name: '니트', last_washed_date: '2026-11-15', dry_clean_count: 2 };
    assert.deepEqual([...buildResaleListingProof(dateOnly, { lang: 'ko' }).care.lines], ['최근 세탁: 2026-11']);
    assert.deepEqual([...buildResaleListingProof(dateOnly, { lang: 'en' }).care.lines], ['Last cleaned: 2026-11']);

    const labelOnly = {
      id: 604,
      name: '코트',
      garment_details: { care_profile: { washMethod: 'dry_clean_only', source: 'care_label_scan' } },
    };
    const koLabel = buildResaleListingProof(labelOnly, { lang: 'ko' });
    const enLabel = buildResaleListingProof(labelOnly, { lang: 'en' });
    assert.deepEqual([...koLabel.care.lines], ['케어 라벨 스캔됨']);
    assert.deepEqual([...enLabel.care.lines], ['Care label scanned']);
    assert.equal(koLabel.care.lines.join(' ').includes('드라이'), false);
    assert.equal(enLabel.care.lines.join(' ').toLowerCase().includes('dry'), false);
  });

  it('shows certified header only for authenticated garments and removes smoke-free claim', () => {
    assert.equal(isResaleGarmentAuthenticated({ authenticity_status: 'authentic' }), true);
    assert.equal(isResaleGarmentAuthenticated({ authenticity_status: ' AUTHENTIC ' }), true);
    assert.equal(getResaleSpecCardHeaderLabel({ authenticity_status: 'authentic' }), 'iNVTRY SPEC CERTIFIED');

    for (const status of [undefined, null, '', 'unverified', 'pending', 'submitted', 'counterfeit', 'inconclusive']) {
      assert.equal(isResaleGarmentAuthenticated({ authenticity_status: status }), false);
      assert.equal(getResaleSpecCardHeaderLabel({ authenticity_status: status }), 'iNVTRY listing');
    }

    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('getResaleSpecCardHeaderLabel(targetGarment)'));
    assert.equal(modalSrc.includes('iNVTRY SPEC CERTIFIED'), false);

    const enCopy = generateResaleListingCopy(
      { id: 701, name: '블랙 크롭 레더 모토 라이더 자켓', fabric: 'leather', color_name: '블랙', wear_count: 0 },
      'danggeun',
      'en'
    );
    assert.equal(enCopy.body.toLowerCase().includes('smoke-free'), false);
  });

  it('localizes fabric and color names in resale chips and exported text', () => {
    assert.equal(formatResaleFabricLabel('leather', 'ko'), '가죽');
    assert.equal(formatResaleFabricLabel('leather', 'en'), 'Leather');
    assert.equal(formatResaleFabricLabel('gabardine', 'ko'), '패브릭');
    assert.equal(formatResaleFabricLabel('gabardine', 'en'), 'Fabric');
    assert.equal(formatResaleFabricLabel('Tencel', 'en'), 'Tencel');
    assert.equal(formatResaleFabricLabel('', 'ko'), '');

    assert.equal(formatResaleColorLabel('블랙', 'ko'), '블랙');
    assert.equal(formatResaleColorLabel('블랙', 'en'), 'Black');
    assert.equal(formatResaleColorLabel('Black', 'ko'), '블랙');
    assert.equal(formatResaleColorLabel('navy', 'ko'), '네이비');
    assert.equal(formatResaleColorLabel('네이비', 'en'), 'Navy');
    assert.equal(formatResaleColorLabel('', 'en'), '');

    const garment: ResaleGarmentInput = {
      id: 702,
      name: '블랙 크롭 레더 모토 라이더 자켓',
      brand: 'CORVASSE',
      fabric: 'leather',
      color_name: '블랙',
      wear_count: 1,
    };
    const koCopy = generateResaleListingCopy(garment, 'danggeun', 'ko');
    const enCopy = generateResaleListingCopy(garment, 'danggeun', 'en');
    assert.ok(koCopy.body.includes('• 색상: 블랙'));
    assert.ok(koCopy.body.includes('• 소재: 가죽'));
    assert.equal(koCopy.body.includes('• 소재: leather'), false);
    assert.ok(enCopy.body.includes('- Color: Black'));
    assert.ok(enCopy.body.includes('- Material: Leather'));

    const englishColorGarment: ResaleGarmentInput = {
      id: 703,
      name: '네이비 울 코트',
      fabric: 'wool',
      color_name: 'Navy',
      wear_count: 2,
    };
    const koFromEn = generateResaleListingCopy(englishColorGarment, 'danggeun', 'ko');
    assert.ok(koFromEn.body.includes('• 색상: 네이비'));
    assert.ok(koFromEn.body.includes('• 소재: 울'));

    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('formatResaleFabricLabel(targetGarment.fabric, lang)'));
    assert.ok(modalSrc.includes('formatResaleColorLabel(targetGarment.color_name, lang)'));
  });

  it('loads garment life events, guards stale replies, shows export warning, and displays wear record badge in modal', () => {
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('isValidGarmentLifeResponse'));
    assert.ok(modalSrc.includes('apiFetch<unknown>(`/garments/${targetGarmentId}/life`)'));
    assert.ok(modalSrc.includes('careEvents: activeLifeProof?.careEvents ?? null'));
    assert.ok(modalSrc.includes('repairs: activeLifeProof?.repairs ?? null'));
    assert.ok(modalSrc.includes('lifeRequestSeqRef'));
    assert.ok(modalSrc.includes('lifeProofState.garmentId === targetGarmentId'));
    assert.ok(modalSrc.includes('data-resale-life-error="true"'));
    assert.ok(modalSrc.includes('관리 기록을 불러오지 못해 마지막 세탁만 넣었어요.'));
    assert.ok(modalSrc.includes('Care records could not be loaded, so only the last wash is included.'));
    assert.ok(modalSrc.includes('data-resale-export-warning="true"'));
    assert.ok(modalSrc.includes('저장하거나 공유한 그림은 나중에 회수할 수 없어요. 그림에 공식 치수와 가격이 들어 있는지 확인해 주세요.'));
    assert.ok(modalSrc.includes('A picture you save or share cannot be taken back. Check whether it shows the official size chart and price.'));
    assert.ok(modalSrc.includes("gridColumn: '1 / -1'"));
    assert.ok(modalSrc.includes('computeConditionGrade(targetGarment?.wear_count)'));
    assert.equal(modalSrc.includes('condition.code'), false);
    assert.ok(modalSrc.includes('tx(lang, condition.ko, condition.en)'));
    assert.ok(modalSrc.includes('formatWearCountHeader(targetGarment.wear_count)'));
  });

  it('formats mapped garment life events and avoids claiming zero repairs when loading failed', () => {
    const garment: ResaleGarmentInput = { id: 801, name: '울 재킷', brand: 'COS' };
    const loadedKo = buildResaleListingProof(garment, {
      lang: 'ko',
      lastWashedDate: '2026-10-05',
      careEvents: [
        { type: 'dry_clean', date: '2026-10-01' },
        { type: 'dry_clean', date: '2026-11-01' },
      ],
      repairs: [{ date: '2026-10-15' }],
    });
    assert.deepEqual([...loadedKo.care.lines], [
      '드라이클리닝 2회, 마지막 2026-11',
      '수선 1회 (마지막 2026-10)',
    ]);

    const handWashEn = buildResaleListingProof(garment, {
      lang: 'en',
      careEvents: [{ type: 'hand_wash', date: '2026-09-12' }],
      repairs: [],
    });
    assert.deepEqual([...handWashEn.care.lines], [
      'Hand washed 1 time, last 2026-09',
      'No repairs recorded',
    ]);

    const failedKo = buildResaleListingProof(garment, {
      lang: 'ko',
      lastWashedDate: '2026-10-05',
      careEvents: null,
      repairs: null,
    });
    assert.deepEqual([...failedKo.care.lines], ['최근 세탁: 2026-10']);
    assert.equal(failedKo.care.lines.join(' ').includes('수선'), false);

    const failedEn = buildResaleListingProof(garment, {
      lang: 'en',
      lastWashedDate: '2026-10-05',
      careEvents: null,
      repairs: null,
    });
    assert.deepEqual([...failedEn.care.lines], ['Last cleaned: 2026-10']);
    assert.equal(failedEn.care.lines.join(' ').toLowerCase().includes('repair'), false);
  });

  it('lists every recorded washing method with its count alongside last wash date and repairs', () => {
    const garment: ResaleGarmentInput = { id: 802, name: '울 코트', brand: 'COS' };
    const multiEvents = [
      { type: 'dry_clean', date: '2026-09-10' },
      { type: 'dry_clean', date: '2026-11-02' },
      { type: 'hand_wash', date: '2026-10-15' },
    ];
    const repairs = [{ date: '2026-10-20' }];

    const koBundle = buildResaleListingProof(garment, {
      lang: 'ko',
      careEvents: multiEvents,
      repairs,
    });
    assert.deepEqual([...koBundle.care.lines], [
      '드라이클리닝 2회, 손세탁 1회 · 최근 세탁: 2026-11',
      '수선 1회 (마지막 2026-10)',
    ]);

    const enBundle = buildResaleListingProof(garment, {
      lang: 'en',
      careEvents: multiEvents,
      repairs,
    });
    assert.deepEqual([...enBundle.care.lines], [
      '2 dry cleanings, 1 hand wash · Last cleaned: 2026-11',
      '1 repair (last 2026-10)',
    ]);

    const undatedKo = buildResaleListingProof(garment, {
      lang: 'ko',
      careEvents: [{ type: 'dry_clean' }, { type: 'hand_wash' }],
    });
    assert.deepEqual([...undatedKo.care.lines], ['드라이클리닝 1회, 손세탁 1회']);
    assert.equal(undatedKo.care.lines.join(' ').includes('수선'), false);

    const undatedEn = buildResaleListingProof(garment, {
      lang: 'en',
      careEvents: [{ type: 'dry_clean' }, { type: 'hand_wash' }],
    });
    assert.deepEqual([...undatedEn.care.lines], ['1 dry cleaning, 1 hand wash']);
    assert.equal(undatedEn.care.lines.join(' ').toLowerCase().includes('repair'), false);
  });

  it('labels receipt total separately from garment price and collapses equal amounts to price', () => {
    const baseReceipt = {
      proofType: 'receipt',
      inspectionMode: 'gemini_vision',
      receiptVerified: true,
      storeName: '개인 매장',
      orderNumber: 'ORD-000123',
      purchaseDate: '2025-12-03',
    };
    const verifiedAt = '2026-12-01T00:00:00.000Z';

    const different: ResaleGarmentInput = {
      id: 901,
      name: '코튼 셔츠',
      price: 50000,
      purchase_date: '2025-12-03',
      ownership_proof_method: 'receipt',
      receipt_verified_at: verifiedAt,
      receipt_meta: { ...baseReceipt, totalAmountKrw: 120000 },
    };
    const diffProof = whitelistPurchaseProof(different);
    assert.equal(diffProof.priceKrw, 50000);
    assert.equal(diffProof.receiptTotalKrw, 120000);
    assert.equal(diffProof.receiptDateMismatch, false);
    const diffKo = buildResaleListingProof(different, { lang: 'ko' });
    const diffEn = buildResaleListingProof(different, { lang: 'en' });
    assert.equal(diffKo.purchase.summary, '구매 영수증 보유 (2025-12, 가격 ₩50,000, 영수증 합계 ₩120,000)');
    assert.equal(diffEn.purchase.summary, 'Purchase receipt on file (2025-12, price ₩50,000, receipt total ₩120,000)');
    assert.equal(diffKo.purchase.summary?.includes('개인 매장'), false);
    assert.equal(diffKo.purchase.summary?.includes('ORD-000123'), false);

    const same: ResaleGarmentInput = {
      ...different,
      price: 50000,
      receipt_meta: { ...baseReceipt, totalAmountKrw: 50000 },
    };
    const sameProof = whitelistPurchaseProof(same);
    assert.equal(sameProof.priceKrw, 50000);
    assert.equal(sameProof.receiptTotalKrw, 50000);
    const sameKo = buildResaleListingProof(same, { lang: 'ko' });
    const sameEn = buildResaleListingProof(same, { lang: 'en' });
    assert.equal(sameKo.purchase.summary, '구매 영수증 보유 (2025-12, 가격 ₩50,000)');
    assert.equal(sameEn.purchase.summary, 'Purchase receipt on file (2025-12, price ₩50,000)');
    assert.equal(sameKo.purchase.summary?.includes('영수증 합계'), false);
    assert.equal(sameEn.purchase.summary?.includes('receipt total'), false);

    const totalOnly: ResaleGarmentInput = {
      id: 902,
      name: '코튼 셔츠',
      price: 0,
      purchase_date: '2025-12-03',
      ownership_proof_method: 'receipt',
      receipt_verified_at: verifiedAt,
      receipt_meta: { ...baseReceipt, totalAmountKrw: 120000 },
    };
    const totalOnlyProof = whitelistPurchaseProof(totalOnly);
    assert.equal(totalOnlyProof.priceKrw, null);
    assert.equal(totalOnlyProof.receiptTotalKrw, 120000);
    const totalOnlyKo = buildResaleListingProof(totalOnly, { lang: 'ko' });
    const totalOnlyEn = buildResaleListingProof(totalOnly, { lang: 'en' });
    assert.equal(totalOnlyKo.purchase.summary, '구매 영수증 보유 (2025-12, 영수증 합계 ₩120,000)');
    assert.equal(totalOnlyEn.purchase.summary, 'Purchase receipt on file (2025-12, receipt total ₩120,000)');
  });

  it('drops receipt claim and total when member purchase month differs, keeps them otherwise, and preserves stored data', () => {
    const receiptMeta = {
      proofType: 'receipt',
      inspectionMode: 'gemini_vision',
      receiptVerified: true,
      storeName: '개인 매장',
      orderNumber: 'ORD-000456',
      purchaseDate: '2025-12-03',
      totalAmountKrw: 120000,
    };
    const verifiedAt = '2026-12-01T00:00:00.000Z';

    const mismatched: ResaleGarmentInput = {
      id: 903,
      name: '코튼 셔츠',
      price: 50000,
      purchase_date: '2026-01-15',
      acquisition_type: 'new_online_url',
      ownership_proof_method: 'receipt',
      receipt_verified_at: verifiedAt,
      receipt_meta: receiptMeta,
    };
    const mismatchedProof = whitelistPurchaseProof(mismatched);
    assert.equal(mismatchedProof.hasData, true);
    assert.equal(mismatchedProof.hasReceipt, false);
    assert.equal(mismatchedProof.receiptTotalKrw, null);
    assert.equal(mismatchedProof.receiptDateMismatch, true);
    assert.equal(mismatchedProof.purchaseMonth, '2026-01');
    assert.equal(mismatchedProof.storeChannelKey, 'official_online');
    assert.equal(mismatchedProof.priceKrw, 50000);
    const mismatchKo = buildResaleListingProof(mismatched, { lang: 'ko' });
    const mismatchEn = buildResaleListingProof(mismatched, { lang: 'en' });
    assert.equal(mismatchKo.purchase.bulletLine, '• 구매 이력: 2026-01, 공식 온라인, 가격 ₩50,000');
    assert.equal(mismatchEn.purchase.bulletLine, '- Purchase info: 2026-01, Official online, price ₩50,000');
    assert.equal(mismatchKo.purchase.bulletLine?.includes('영수증'), false);
    assert.equal(mismatchEn.purchase.bulletLine?.toLowerCase().includes('receipt'), false);
    assert.equal(mismatchKo.purchase.bulletLine?.includes('120,000'), false);
    assert.equal(mismatchKo.purchase.bulletLine?.includes('개인 매장'), false);
    assert.equal(mismatchKo.purchase.bulletLine?.includes('ORD-000456'), false);
    // Stored record remains untouched.
    assert.equal(mismatched.receipt_verified_at, verifiedAt);
    assert.equal(receiptMeta.purchaseDate, '2025-12-03');
    assert.equal(receiptMeta.totalAmountKrw, 120000);

    const sameMonthOtherDay: ResaleGarmentInput = {
      ...mismatched,
      purchase_date: '2025-12-28',
    };
    const sameMonthProof = whitelistPurchaseProof(sameMonthOtherDay);
    assert.equal(sameMonthProof.hasReceipt, true);
    assert.equal(sameMonthProof.receiptTotalKrw, 120000);
    assert.equal(sameMonthProof.receiptDateMismatch, false);
    assert.equal(
      buildResaleListingProof(sameMonthOtherDay, { lang: 'ko' }).purchase.summary,
      '구매 영수증 보유 (2025-12, 공식 온라인, 가격 ₩50,000, 영수증 합계 ₩120,000)'
    );
    assert.equal(
      buildResaleListingProof(sameMonthOtherDay, { lang: 'en' }).purchase.summary,
      'Purchase receipt on file (2025-12, Official online, price ₩50,000, receipt total ₩120,000)'
    );

    const noReceiptDate: ResaleGarmentInput = {
      ...mismatched,
      purchase_date: '2026-01-15',
      receipt_meta: { ...receiptMeta, purchaseDate: null },
    };
    const noDateProof = whitelistPurchaseProof(noReceiptDate);
    assert.equal(noDateProof.hasReceipt, true);
    assert.equal(noDateProof.receiptMonth, null);
    assert.equal(noDateProof.receiptTotalKrw, 120000);
    assert.equal(noDateProof.receiptDateMismatch, false);
    assert.equal(
      buildResaleListingProof(noReceiptDate, { lang: 'ko' }).purchase.summary,
      '구매 영수증 보유 (영수증 날짜 없음, 회원이 적은 구매월 2026-01, 공식 온라인, 가격 ₩50,000, 영수증 합계 ₩120,000)'
    );
    assert.equal(
      buildResaleListingProof(noReceiptDate, { lang: 'en' }).purchase.summary,
      'Purchase receipt on file (no receipt date, member-entered month 2026-01, Official online, price ₩50,000, receipt total ₩120,000)'
    );

    const clearedDate: ResaleGarmentInput = {
      ...mismatched,
      purchase_date: '',
    };
    const clearedProof = whitelistPurchaseProof(clearedDate);
    assert.equal(clearedProof.hasReceipt, true);
    assert.equal(clearedProof.purchaseMonth, '2025-12');
    assert.equal(clearedProof.receiptTotalKrw, 120000);
    assert.equal(clearedProof.receiptDateMismatch, false);
    assert.equal(
      buildResaleListingProof(clearedDate, { lang: 'ko' }).purchase.summary,
      '구매 영수증 보유 (2025-12, 공식 온라인, 가격 ₩50,000, 영수증 합계 ₩120,000)'
    );
    assert.equal(
      buildResaleListingProof(clearedDate, { lang: 'en' }).purchase.summary,
      'Purchase receipt on file (2025-12, Official online, price ₩50,000, receipt total ₩120,000)'
    );

    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('proofBundle.purchase.receiptDateMismatch'));
    assert.ok(modalSrc.includes('data-resale-receipt-date-mismatch="true"'));
    assert.ok(modalSrc.includes('구매일이 영수증 날짜와 달라 영수증 표시를 뺐어요.'));
    assert.ok(modalSrc.includes('Receipt left out because the purchase date differs from it.'));
  });

  it('hides receipt total and date-mismatch notice for unverified receipts and preserves acquisition channel on mismatch', () => {
    const unverifiedCases = [
      { proofType: 'receipt', receiptVerified: false, receiptCheck: 'not_checked', purchaseDate: '2025-12-03', totalAmountKrw: 120000 },
      { proofType: 'receipt', inspectionMode: 'consent_missing', purchaseDate: '2025-12-03', totalAmountKrw: 120000 },
      { proofType: 'receipt', inspectionMode: 'magic_bytes_only', purchaseDate: '2025-12-03', totalAmountKrw: 120000 },
    ];
    for (const meta of unverifiedCases) {
      const noPrice: ResaleGarmentInput = {
        id: 904,
        name: '코튼 셔츠',
        price: 0,
        purchase_date: '2026-01-15',
        ownership_proof_method: 'receipt',
        receipt_verified_at: '2026-12-01T00:00:00.000Z',
        receipt_meta: meta,
      };
      const proofNoPrice = whitelistPurchaseProof(noPrice);
      assert.equal(proofNoPrice.hasReceipt, false);
      assert.equal(proofNoPrice.receiptTotalKrw, null);
      assert.equal(proofNoPrice.priceKrw, null);
      assert.equal(proofNoPrice.receiptDateMismatch, false);
      const koNoPrice = buildResaleListingProof(noPrice, { lang: 'ko' });
      const enNoPrice = buildResaleListingProof(noPrice, { lang: 'en' });
      assert.equal(koNoPrice.purchase.bulletLine, '• 구매 이력: 2026-01');
      assert.equal(enNoPrice.purchase.bulletLine, '- Purchase info: 2026-01');
      assert.equal(koNoPrice.purchase.bulletLine?.includes('영수증'), false);
      assert.equal(enNoPrice.purchase.bulletLine?.toLowerCase().includes('receipt'), false);
      assert.equal(koNoPrice.purchase.bulletLine?.includes('120,000'), false);

      const withPrice: ResaleGarmentInput = { ...noPrice, price: 50000 };
      const proofWithPrice = whitelistPurchaseProof(withPrice);
      assert.equal(proofWithPrice.hasReceipt, false);
      assert.equal(proofWithPrice.receiptTotalKrw, null);
      assert.equal(proofWithPrice.priceKrw, 50000);
      assert.equal(proofWithPrice.receiptDateMismatch, false);
      assert.equal(buildResaleListingProof(withPrice, { lang: 'ko' }).purchase.bulletLine, '• 구매 이력: 2026-01, 가격 ₩50,000');
      assert.equal(buildResaleListingProof(withPrice, { lang: 'en' }).purchase.bulletLine, '- Purchase info: 2026-01, price ₩50,000');
    }

    const inStoreMismatch: ResaleGarmentInput = {
      id: 905,
      name: '코튼 셔츠',
      price: 50000,
      purchase_date: '2026-01-15',
      acquisition_type: 'new_offline_tag',
      ownership_proof_method: 'receipt',
      receipt_verified_at: '2026-12-01T00:00:00.000Z',
      receipt_meta: {
        proofType: 'receipt',
        inspectionMode: 'gemini_vision',
        receiptVerified: true,
        purchaseDate: '2025-12-03',
        totalAmountKrw: 120000,
      },
    };
    const inStoreProof = whitelistPurchaseProof(inStoreMismatch);
    assert.equal(inStoreProof.hasReceipt, false);
    assert.equal(inStoreProof.receiptTotalKrw, null);
    assert.equal(inStoreProof.receiptDateMismatch, true);
    assert.equal(inStoreProof.storeChannelKey, 'in_store');
    assert.equal(
      buildResaleListingProof(inStoreMismatch, { lang: 'ko' }).purchase.bulletLine,
      '• 구매 이력: 2026-01, 오프라인 매장, 가격 ₩50,000'
    );
    assert.equal(
      buildResaleListingProof(inStoreMismatch, { lang: 'en' }).purchase.bulletLine,
      '- Purchase info: 2026-01, In-store, price ₩50,000'
    );
  });

  it('labels undated verified receipts separately even when member purchase date is empty', () => {
    const undatedOnly: ResaleGarmentInput = {
      id: 906,
      name: '코튼 셔츠',
      price: 50000,
      purchase_date: '',
      ownership_proof_method: 'receipt',
      receipt_verified_at: '2026-12-01T00:00:00.000Z',
      receipt_meta: {
        proofType: 'receipt',
        inspectionMode: 'gemini_vision',
        receiptVerified: true,
        purchaseDate: null,
        totalAmountKrw: 120000,
      },
    };
    const proof = whitelistPurchaseProof(undatedOnly);
    assert.equal(proof.hasReceipt, true);
    assert.equal(proof.receiptMonth, null);
    assert.equal(proof.purchaseMonth, null);
    assert.equal(
      buildResaleListingProof(undatedOnly, { lang: 'ko' }).purchase.summary,
      '구매 영수증 보유 (영수증 날짜 없음, 가격 ₩50,000, 영수증 합계 ₩120,000)'
    );
    assert.equal(
      buildResaleListingProof(undatedOnly, { lang: 'en' }).purchase.summary,
      'Purchase receipt on file (no receipt date, price ₩50,000, receipt total ₩120,000)'
    );
  });

  it('pairs receipt date and total from consistent verified copies without letting unverified copies hide them', () => {
    const verifiedAt = '2026-12-01T00:00:00.000Z';
    const verifiedA = {
      proofType: 'receipt',
      inspectionMode: 'gemini_vision',
      receiptVerified: true,
      purchaseDate: '2025-12-03',
      totalAmountKrw: 120000,
    };
    const unverifiedB = {
      proofType: 'receipt',
      receiptVerified: false,
      receiptCheck: 'not_checked',
      purchaseDate: '2024-01-01',
      totalAmountKrw: 99000,
    };

    const verifiedWins = whitelistPurchaseProof(
      {
        id: 907,
        price: 50000,
        purchase_date: '2025-12-03',
        receipt_verified_at: verifiedAt,
        receipt: unverifiedB,
        receipt_meta: verifiedA,
      },
      null
    );
    assert.equal(verifiedWins.hasReceipt, true);
    assert.equal(verifiedWins.receiptMonth, '2025-12');
    assert.equal(verifiedWins.receiptTotalKrw, 120000);

    const monthConflict = whitelistPurchaseProof({
      id: 908,
      price: 50000,
      purchase_date: '2025-12-03',
      receipt_verified_at: verifiedAt,
      receipt: { ...verifiedA, purchaseDate: '2026-01-03' },
      receipt_meta: verifiedA,
    });
    assert.equal(monthConflict.hasReceipt, false);
    assert.equal(monthConflict.receiptMonth, null);
    assert.equal(monthConflict.receiptTotalKrw, null);
    assert.equal(monthConflict.receiptDateMismatch, false);
    assert.equal(monthConflict.receiptConflict, true);

    const totalConflict = whitelistPurchaseProof({
      id: 909,
      price: 50000,
      purchase_date: '2025-12-03',
      receipt_verified_at: verifiedAt,
      receipt: { ...verifiedA, totalAmountKrw: 90000 },
      receipt_meta: verifiedA,
    });
    assert.equal(totalConflict.hasReceipt, false);
    assert.equal(totalConflict.receiptMonth, null);
    assert.equal(totalConflict.receiptTotalKrw, null);
    assert.equal(totalConflict.receiptConflict, true);

    const legacyUnchecked = whitelistPurchaseProof({
      id: 910,
      price: 50000,
      purchase_date: '2025-12-03',
      receipt_verified_at: verifiedAt,
      receipt_meta: { proofType: 'receipt', inspectionMode: 'magic_bytes_only', purchaseDate: '2025-12-03', totalAmountKrw: 120000 },
    });
    assert.equal(legacyUnchecked.hasReceipt, false);
    assert.equal(legacyUnchecked.receiptTotalKrw, null);

    const mixedPartialCopies = whitelistPurchaseProof({
      id: 911,
      price: 50000,
      purchase_date: '',
      receipt_verified_at: verifiedAt,
      receipt: { purchaseDate: '2025-12-03' },
      receipt_meta: { totalAmountKrw: 120000 },
    });
    assert.equal(mixedPartialCopies.hasReceipt, false);
    assert.equal(mixedPartialCopies.receiptMonth, null);
    assert.equal(mixedPartialCopies.receiptTotalKrw, null);

    const sameCopyJson = whitelistPurchaseProof({
      id: 912,
      price: 50000,
      purchase_date: '2025-12-03',
      receipt_verified_at: verifiedAt,
      receipt_meta: verifiedA,
      receipt_meta_json: JSON.stringify(verifiedA),
    });
    assert.equal(sameCopyJson.hasReceipt, true);
    assert.equal(sameCopyJson.receiptMonth, '2025-12');
    assert.equal(sameCopyJson.receiptTotalKrw, 120000);
  });

  it('overlays only edited purchase_date and price values onto refreshed garment data for the resale kit', () => {
    const base = { purchase_date: '2025-10-01', price: 50000 };
    const refreshed = { id: 913, purchase_date: '2025-12-03', price: 80000, brand: '브랜드A' };

    const untouched = overlayEditedFields(
      refreshed,
      { purchase_date: '2025-10-01', price: '50,000' },
      base
    );
    assert.equal(untouched.purchase_date, '2025-12-03');
    assert.equal(untouched.price, 80000);

    const edited = overlayEditedFields(
      refreshed,
      { purchase_date: '2026-01-15', price: 60000 },
      base
    );
    assert.equal(edited.purchase_date, '2026-01-15');
    assert.equal(edited.price, 60000);

    const clearedPrice = overlayEditedFields(
      refreshed,
      { purchase_date: '2025-10-01', price: 0 },
      base
    );
    assert.equal(clearedPrice.purchase_date, '2025-12-03');
    assert.equal(clearedPrice.price, 0);

    const sheetSrc = fs.readFileSync(path.join(ROOT, 'src/components/ItemDetailSheet.jsx'), 'utf8');
    assert.ok(sheetSrc.includes('overlayEditedFields('));
    assert.ok(sheetSrc.includes('price: parseSafePriceKrw(price) ?? 0'));
    assert.ok(sheetSrc.includes('editPrice === editBase.price'));

    const decimalInput = '50000.5';
    const decimalEditPrice = Math.max(0, Number(String(decimalInput).replace(/[^0-9]/g, '')) || 0);
    const decimalBase = { purchase_date: '2025-10-01', price: decimalEditPrice };
    const decimalUntouched = overlayEditedFields(
      { id: 914, purchase_date: '2025-10-01', price: 80000 },
      { purchase_date: '2025-10-01', price: 50001 },
      { ...decimalBase, price: decimalEditPrice === decimalBase.price ? 50001 : decimalBase.price }
    );
    assert.equal(decimalUntouched.price, 80000);
    const decimalEdited = overlayEditedFields(
      { id: 914, purchase_date: '2025-10-01', price: 80000 },
      { purchase_date: '2025-10-01', price: 60000 },
      { ...decimalBase, price: 60000 === decimalBase.price ? 60000 : decimalBase.price }
    );
    assert.equal(decimalEdited.price, 60000);
  });

  it('syncs changed generated lines in edited drafts, flags unmatched edits, and shows conflict notice without blocking copy', () => {
    const oldCopy = generateResaleListingCopy(
      {
        id: 915,
        name: '코튼 셔츠',
        price: 50000,
        purchase_date: '2025-12-03',
        acquisition_type: 'new_online_url',
        wear_count: 0,
      },
      'danggeun',
      'ko'
    );
    const newCopy = generateResaleListingCopy(
      {
        id: 915,
        name: '코튼 셔츠',
        price: 80000,
        purchase_date: '2025-12-03',
        acquisition_type: 'new_online_url',
        wear_count: 0,
      },
      'danggeun',
      'ko'
    );
    assert.notEqual(oldCopy.body, newCopy.body);

    const verbatimUpdated = syncEditedDraftWithGenerated(
      `${oldCopy.body}\n직접 적은 메모`,
      oldCopy.body,
      newCopy.body
    );
    assert.equal(verbatimUpdated.unmatchedChange, false);
    assert.ok(verbatimUpdated.text.includes('가격 ₩80,000'));
    assert.ok(verbatimUpdated.text.includes(`${newCopy.recommendedPrice.toLocaleString('ko-KR')}원`));
    assert.equal(verbatimUpdated.text.includes('가격 ₩50,000'), false);
    assert.ok(verbatimUpdated.text.endsWith('\n직접 적은 메모'));

    const editedPurchaseLine = oldCopy.body.replace(
      '• 구매 이력: 2025-12, 공식 온라인, 가격 ₩50,000',
      '• 구매 이력: 5만 원쯤 (직접 수정)'
    );
    const unmatchedUpdated = syncEditedDraftWithGenerated(
      editedPurchaseLine,
      oldCopy.body,
      newCopy.body
    );
    assert.equal(unmatchedUpdated.unmatchedChange, true);
    assert.ok(unmatchedUpdated.text.includes('• 구매 이력: 5만 원쯤 (직접 수정)'));
    assert.ok(unmatchedUpdated.text.includes(`${newCopy.recommendedPrice.toLocaleString('ko-KR')}원`));

    assert.equal(hasStaleReceiptMentionInDraft('• 구매 영수증 있음', false), true);
    assert.equal(hasStaleReceiptMentionInDraft('Receipt included from winter', false), true);
    assert.equal(hasStaleReceiptMentionInDraft(newCopy.body, false), false);
    assert.equal(hasStaleReceiptMentionInDraft('• 구매 영수증 보유', true), false);

    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'), 'utf8');
    assert.ok(modalSrc.includes('syncEditedDraftWithGenerated('));
    assert.equal(modalSrc.includes('syncEditedPurchaseLineInDraft('), false);
    assert.ok(modalSrc.includes('hasStaleReceiptMentionInDraft('));
    assert.ok(modalSrc.includes('proofBundle.purchase.receiptConflict'));
    assert.ok(modalSrc.includes('data-resale-receipt-conflict="true"'));
    assert.ok(modalSrc.includes('영수증 기록끼리 달라 영수증 표시를 뺐어요.'));
    assert.ok(modalSrc.includes('Receipt left out because its records disagree.'));
    assert.ok(modalSrc.includes('data-resale-draft-details-changed="true"'));
    assert.ok(modalSrc.includes('옷 정보가 바뀌었어요. 직접 고친 글을 확인해 주세요.'));
    assert.ok(modalSrc.includes("This garment's details changed. Please check your edited text."));
    assert.ok(modalSrc.includes('data-resale-stale-receipt-mention="true"'));
    assert.ok(modalSrc.includes('직접 고친 글에 영수증 이야기가 남아 있어요. 확인해 주세요.'));
    assert.ok(modalSrc.includes('Your edited text still mentions a receipt. Please check it.'));
    const copyStart = modalSrc.indexOf('const handleCopyListing = async () => {');
    const copyEnd = modalSrc.indexOf('const handleExportResaleCard', copyStart);
    const copyBlock = modalSrc.slice(copyStart, copyEnd);
    assert.equal(copyBlock.includes('staleReceiptMention'), false);
    assert.equal(copyBlock.includes('draftDetailsChanged'), false);
    assert.equal(copyBlock.includes('receiptConflict'), false);
  });
});
