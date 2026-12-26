import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  type ResaleGarmentInput,
  computeConditionGrade,
  estimateResalePriceKrw,
  extractResaleMeasurementRows,
  generateResaleListingCopy,
  stripGeneratedLinesFromDraft,
} from '../../src/utils/resaleListingKit.ts';

const ROOT = path.resolve(process.cwd());

const SAMPLE_GARMENT: ResaleGarmentInput = {
  id: 42,
  name: '오버핏 울 블레이저',
  brand: 'COS',
  category: 'outer',
  subcategory: 'blazer',
  color_name: '차콜',
  color_hex: '#2F3134',
  fabric: 'Wool',
  size: 'L',
  price: 250000,
  wear_count: 1,
  seasons: ['봄', '가을'],
  official_measurements: {
    selected_size: 'L',
    metrics: {
      shoulder: 49,
      chest: 58,
      total_length: 75,
    },
  },
};

describe('Wave 2 Resale Listing Kit, OOTD Share Card, Travel Packing & Admin CBT Analytics Contracts', () => {
  it('computes resale condition grade, price depreciation, and measurement rows accurately', () => {
    const noWears = computeConditionGrade(0);
    assert.deepEqual(noWears, {
      code: 'WEAR LOG',
      ko: '옷장에 착용 기록 없음',
      en: 'No wears recorded in the closet',
    });
    const wornOnce = computeConditionGrade(1);
    assert.deepEqual(wornOnce, {
      code: 'WEAR LOG',
      ko: '옷장 기록 기준 착용 1회',
      en: '1 recorded wear',
    });
    const wornTwice = computeConditionGrade(2);
    assert.deepEqual(wornTwice, {
      code: 'WEAR LOG',
      ko: '옷장 기록 기준 착용 2회',
      en: '2 recorded wears',
    });
    const wornMany = computeConditionGrade(15);
    assert.deepEqual(wornMany, {
      code: 'WEAR LOG',
      ko: '옷장 기록 기준 착용 15회',
      en: '15 recorded wears',
    });
    assert.deepEqual(computeConditionGrade('3'), {
      code: 'WEAR LOG',
      ko: '옷장 기록 기준 착용 3회',
      en: '3 recorded wears',
    });
    for (const unknown of [null, undefined, '', '   ', 'abc', -1, NaN, Infinity, 1.5]) {
      assert.deepEqual(computeConditionGrade(unknown), {
        code: 'WEAR LOG',
        ko: '착용 횟수 미확인',
        en: 'Wear count not known',
      });
    }

    const est = estimateResalePriceKrw(SAMPLE_GARMENT);
    assert.ok(est > 100000 && est < 250000, `Expected depreciated price, got ${est}`);
    assert.equal(est % 1000, 0);
    for (const unknown of [null, undefined, -1, NaN]) {
      assert.equal(estimateResalePriceKrw({ ...SAMPLE_GARMENT, wear_count: unknown }), 0);
    }

    const rows = extractResaleMeasurementRows(SAMPLE_GARMENT, 'ko');
    assert.ok(rows.length >= 3);
    assert.ok(rows.some((r) => r.valueCm === 49));
  });

  it('generates platform-tailored listing copy for Danggeun, Bunjang, and KREAM in KO and EN', () => {
    for (const platform of ['danggeun', 'bunjang', 'kream'] as const) {
      const ko = generateResaleListingCopy(SAMPLE_GARMENT, platform, 'ko');
      assert.ok(ko.title.includes('COS'));
      assert.ok(ko.body.includes('• 공식 치수:'));
      assert.equal(ko.body.includes('실측'), false);
      assert.ok(ko.recommendedPrice > 0);
      assert.ok(ko.body.includes('• 참고 가격 (구매가와 착용 횟수로 계산):'));

      const en = generateResaleListingCopy(SAMPLE_GARMENT, platform, 'en');
      assert.ok(en.title.includes('COS'));
      assert.ok(en.body.includes('- Official size chart:'));
      assert.equal(en.body.includes('Measurements:'), false);
      assert.ok(en.body.includes('- Reference price (from purchase price and wears):'));
      assert.ok(en.body.length > 40);
    }
  });

  it('never inserts unverified condition or transaction claims across wear counts, platforms, and languages', () => {
    const wearCounts: ReadonlyArray<number | null> = [0, 1, 5, 20, null];
    const platforms = ['danggeun', 'bunjang', 'kream'] as const;
    const langs = ['ko', 'en'] as const;
    const forbiddenClaims = [
      '새 상품',
      '최상',
      '양호',
      '정품 보관',
      '번개페이',
      'Mint',
      'Like New',
      'Excellent',
      'Good Pre-Owned',
    ];
    const expectedWearLine = {
      ko: new Map<number | null, string>([
        [0, '• 착용 기록: 옷장에 착용 기록 없음'],
        [1, '• 착용 기록: 옷장 기록 기준 착용 1회'],
        [5, '• 착용 기록: 옷장 기록 기준 착용 5회'],
        [20, '• 착용 기록: 옷장 기록 기준 착용 20회'],
        [null, '• 착용 기록: 착용 횟수 미확인'],
      ]),
      en: new Map<number | null, string>([
        [0, '- Wear record: No wears recorded in the closet'],
        [1, '- Wear record: 1 recorded wear'],
        [5, '- Wear record: 5 recorded wears'],
        [20, '- Wear record: 20 recorded wears'],
        [null, '- Wear record: Wear count not known'],
      ]),
    };

    for (const wearCount of wearCounts) {
      const garment: ResaleGarmentInput = { ...SAMPLE_GARMENT, wear_count: wearCount };
      for (const platform of platforms) {
        for (const lang of langs) {
          const { body, recommendedPrice } = generateResaleListingCopy(garment, platform, lang);
          const lowerBody = body.toLowerCase();
          for (const claim of forbiddenClaims) {
            assert.equal(
              lowerBody.includes(claim.toLowerCase()),
              false,
              `Unexpected claim "${claim}" for wear=${String(wearCount)}, platform=${platform}, lang=${lang}`
            );
          }
          if (wearCount === null) {
            assert.equal(recommendedPrice, 0);
            assert.equal(body.includes('참고 가격'), false);
            assert.equal(body.includes('Reference price'), false);
            assert.equal(body.includes('₩0'), false);
          } else {
            assert.ok(recommendedPrice > 0);
          }
          assert.ok(body.includes(expectedWearLine[lang].get(wearCount) ?? ''));
          if (lang === 'ko') {
            assert.equal(body.includes('옷장 기록을 바탕으로 정리한 판매 글이에요.'), false);
            const conditionLine = '• 상태: (얼룩, 보풀, 수선 흔적을 직접 확인하고 적어 주세요)';
            const deliveryLine = '• 거래 방법: (직거래, 택배 가운데 가능한 것을 적어 주세요)';
            const authLine = '• 정품 여부: (확인한 근거를 직접 적어 주세요)';
            assert.ok(body.includes(conditionLine));
            assert.ok(body.includes(deliveryLine));
            assert.ok(body.includes(authLine));
            assert.ok(body.indexOf(conditionLine) < body.indexOf(deliveryLine));
            assert.ok(body.indexOf(deliveryLine) < body.indexOf(authLine));
          } else {
            assert.equal(body.includes('Prepared from closet records.'), false);
            const conditionLine =
              '- Condition: (check for stains, pilling and repairs, then describe it yourself)';
            const deliveryLine = '- Delivery: (add the options you offer)';
            const authLine = '- Authenticity: (add your own proof)';
            assert.ok(body.includes(conditionLine));
            assert.ok(body.includes(deliveryLine));
            assert.ok(body.includes(authLine));
            assert.ok(body.indexOf(conditionLine) < body.indexOf(deliveryLine));
            assert.ok(body.indexOf(deliveryLine) < body.indexOf(authLine));
          }
        }
      }
    }
  });

  it('satisfies Stitch UI-3 (A+B), UI-4 (A), and UI-6 (B) opacity sync & Humanizer copy contracts', () => {
    const uiFiles = [
      'src/components/ResaleListingKitModal.tsx',
      'src/components/ResaleListingKitModal.css',
      'src/components/TravelPackingSheet.tsx',
      'src/components/TravelPackingSheet.css',
      'src/components/admin/AdminCbtAnalyticsPanel.tsx',
    ];

    const forbiddenCopy = [
      '누끼',
      '모달',
      '원천 차단',
      '파편화된',
      '혁신적',
      '압도적',
      'effortlessly',
      'seamless',
      'leverage',
    ];

    for (const rel of uiFiles) {
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      for (const word of forbiddenCopy) {
        assert.equal(
          text.toLowerCase().includes(word.toLowerCase()),
          false,
          `Forbidden Humanizer word "${word}" found in ${rel}`
        );
      }
    }

    // Opacity sync contract on both new sheets
    const resaleCss = fs.readFileSync(
      path.join(ROOT, 'src/components/ResaleListingKitModal.css'),
      'utf8'
    );
    assert.ok(resaleCss.includes('--hig-nav-bg-opacity'));
    assert.ok(resaleCss.includes('--hig-overlay-blur'));

    const packingCss = fs.readFileSync(
      path.join(ROOT, 'src/components/TravelPackingSheet.css'),
      'utf8'
    );
    assert.ok(packingCss.includes('--hig-nav-bg-opacity'));
    assert.ok(packingCss.includes('--hig-overlay-blur'));

    // Stitch UI-6 B 2-column funnel + cohort heatmap markers
    const adminPanel = fs.readFileSync(
      path.join(ROOT, 'src/components/admin/AdminCbtAnalyticsPanel.tsx'),
      'utf8'
    );
    assert.ok(adminPanel.includes('data-admin-cbt-analytics="true"'));
    assert.ok(adminPanel.includes('d1Pct') && adminPanel.includes('d7Pct') && adminPanel.includes('d28Pct'));
  });

  it('strips exact generated proof lines from edited drafts and flags leftover edits', () => {
    const purchaseLine = '• 구매 영수증 보유 (2025-03, 공식 온라인, ₩250,000)';
    const careLine1 = '• 관리 이력: 드라이클리닝 2회, 손세탁 1회 · 최근 세탁: 2026-11';
    const careLine2 = '• 수선 1회 (마지막 2026-10)';

    const exact = stripGeneratedLinesFromDraft(
      ['제목', '', `  ${purchaseLine}  `, '내 메모'].join('\n'),
      [purchaseLine]
    );
    assert.deepEqual(exact, {
      text: ['제목', '', '내 메모'].join('\n'),
      leftover: false,
    });

    const partial = stripGeneratedLinesFromDraft(
      ['제목', careLine1, '• 수선 한 번 했어요', '내 메모'].join('\n'),
      [careLine1, careLine2]
    );
    assert.deepEqual(partial, {
      text: ['제목', '• 수선 한 번 했어요', '내 메모'].join('\n'),
      leftover: true,
    });

    const untouched = stripGeneratedLinesFromDraft(
      ['제목', '• 구매 영수증 있음 (직접 수정)', '내 메모'].join('\n'),
      [purchaseLine]
    );
    assert.deepEqual(untouched, {
      text: ['제목', '• 구매 영수증 있음 (직접 수정)', '내 메모'].join('\n'),
      leftover: true,
    });

    const duplicate = stripGeneratedLinesFromDraft(
      ['제목', purchaseLine, `  ${purchaseLine}  `, '내 메모'].join('\r\n'),
      [purchaseLine]
    );
    assert.deepEqual(duplicate, {
      text: ['제목', '내 메모'].join('\r\n'),
      leftover: false,
    });

    const duplicateWithMissing = stripGeneratedLinesFromDraft(
      ['제목', purchaseLine, purchaseLine, '• 수선 한 번 했어요'].join('\r\n'),
      [purchaseLine, careLine2]
    );
    assert.deepEqual(duplicateWithMissing, {
      text: ['제목', '• 수선 한 번 했어요'].join('\r\n'),
      leftover: true,
    });

    const empty = stripGeneratedLinesFromDraft('제목\n내 메모', []);
    assert.deepEqual(empty, { text: '제목\n내 메모', leftover: false });
  });

  it('keeps the leftover warning until restored, re-enabled, or dismissed explicitly', () => {
    const modalSource = fs.readFileSync(
      path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'),
      'utf8'
    );

    assert.ok(modalSource.includes('const [leftoverFlags, setLeftoverFlags] = useState({ purchase: false, care: false });'));
    assert.ok(modalSource.includes('const leftoverWarning = leftoverFlags.purchase || leftoverFlags.care;'));
    // An edited copy of a removed line cannot be recognised, so the warning always shows for an edited draft.
    assert.ok(modalSource.includes('purchase: true,') && modalSource.includes('care: true,'));
    assert.ok(modalSource.includes('setLeftoverFlags((prev) => ({ ...prev, purchase: false }));'));
    assert.ok(modalSource.includes('setLeftoverFlags((prev) => ({ ...prev, care: false }));'));
    assert.equal(modalSource.includes('setLeftoverWarning(false)'), false);

    const textareaStart = modalSource.indexOf('className="resale-copy-textarea"');
    assert.ok(textareaStart > -1);
    const textareaEnd = modalSource.indexOf('/>', textareaStart);
    assert.ok(textareaEnd > textareaStart);
    const textareaBlock = modalSource.slice(textareaStart, textareaEnd);
    assert.ok(textareaBlock.includes('const isEdited = nextValue !== generated.body;'));
    assert.ok(textareaBlock.includes('if (!isEdited) {'));
    assert.ok(textareaBlock.includes('setLeftoverFlags({ purchase: false, care: false });'));

    const warningStart = modalSource.indexOf('data-resale-leftover-warning="true"');
    assert.ok(warningStart > -1);
    const warningEnd = modalSource.indexOf('</div>', warningStart);
    assert.ok(warningEnd > warningStart);
    const warningBlock = modalSource.slice(warningStart, warningEnd);
    assert.ok(warningBlock.includes('className="resale-draft-reset-btn"'));
    assert.ok(warningBlock.includes('data-resale-leftover-dismiss-btn="true"'));
    assert.ok(warningBlock.includes("tx(lang, '확인했어요', 'I checked it')"));
    assert.ok(warningBlock.includes('onClick={handleDismissLeftoverWarning}'));

    const copyStart = modalSource.indexOf('const handleCopyListing = async () => {');
    assert.ok(copyStart > -1);
    const copyEnd = modalSource.indexOf('const handleExportResaleCard', copyStart);
    assert.ok(copyEnd > copyStart);
    const copyBlock = modalSource.slice(copyStart, copyEnd);
    assert.equal(copyBlock.includes('setLeftoverFlags'), false);
  });
});
