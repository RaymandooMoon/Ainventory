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
    const newGrade = computeConditionGrade(0);
    assert.equal(newGrade.code, 'S GRADE');
    const wornTwice = computeConditionGrade(2);
    assert.equal(wornTwice.code, 'A++ CONDITION');
    const wornMany = computeConditionGrade(15);
    assert.equal(wornMany.code, 'A CONDITION');

    const est = estimateResalePriceKrw(SAMPLE_GARMENT);
    assert.ok(est > 100000 && est < 250000, `Expected depreciated price, got ${est}`);
    assert.equal(est % 1000, 0);

    const rows = extractResaleMeasurementRows(SAMPLE_GARMENT, 'ko');
    assert.ok(rows.length >= 3);
    assert.ok(rows.some((r) => r.valueCm === 49));
  });

  it('generates platform-tailored listing copy for Danggeun, Bunjang, and KREAM in KO and EN', () => {
    for (const platform of ['danggeun', 'bunjang', 'kream'] as const) {
      const ko = generateResaleListingCopy(SAMPLE_GARMENT, platform, 'ko');
      assert.ok(ko.title.includes('COS'));
      assert.ok(ko.body.includes('실측') || ko.body.includes('상태'));
      assert.ok(ko.recommendedPrice > 0);

      const en = generateResaleListingCopy(SAMPLE_GARMENT, platform, 'en');
      assert.ok(en.title.includes('COS'));
      assert.ok(en.body.length > 40);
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
});
