import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { analyzeWardrobeGaps } from '../../src/services/wardrobeGapEngine.ts';
import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';

const ROOT = path.resolve(process.cwd());

describe('Wave 3 Wardrobe Gap Recommendation Engine & Stitch UI-5 A Pro Subscription Modal', () => {
  it('recommends missing high-leverage capsule pieces with outfit unlock counts and zero duplicates', () => {
    const ownedCloset: Array<Partial<GarmentRecord>> = [
      {
        id: 1,
        name: '화이트 코튼 옥스포드 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '화이트',
        color_hex: '#FFFFFF',
      },
      {
        id: 2,
        name: '차콜 울 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '차콜',
        color_hex: '#333333',
      },
      {
        id: 3,
        name: '블랙 와이드 슬랙스',
        category: 'bottom',
        subcategory: 'slacks',
        color_name: '블랙',
        color_hex: '#111111',
      },
    ];

    const gaps = analyzeWardrobeGaps(ownedCloset, 3);
    assert.equal(gaps.length, 3);

    // Must NOT recommend shirt or slacks already owned
    assert.equal(
      gaps.some((g) => g.key === 'crisp_white_oxford_shirt'),
      false
    );
    assert.equal(
      gaps.some((g) => g.key === 'tailored_charcoal_slacks'),
      false
    );

    // Should prioritize missing shoes / outer with positive unlock count
    assert.ok(gaps.some((g) => g.category === 'shoes'));
    assert.ok(gaps.some((g) => g.category === 'outer'));
    for (const g of gaps) {
      assert.ok(g.unlockOutfitsCount >= 3);
      assert.ok(g.estimatedPriceKrw > 0);
    }
  });

  it('satisfies Stitch UI-5 Variant A contract, opacity sync, and Humanizer copy rules in ProSubscriptionModal', () => {
    const tsx = fs.readFileSync(
      path.join(ROOT, 'src/components/ProSubscriptionModal.tsx'),
      'utf8'
    );
    const css = fs.readFileSync(
      path.join(ROOT, 'src/components/ProSubscriptionModal.css'),
      'utf8'
    );

    // Must NOT contain stray Stitch title or forbidden jargon
    const forbidden = [
      'Garment Details Sheet',
      '자동 누끼',
      '누끼',
      'WASM 0B',
      '모달',
      '원천 차단',
      '파편화된',
      '혁신적',
      'effortlessly',
      'seamless',
    ];
    for (const bad of forbidden) {
      assert.equal(
        tsx.toLowerCase().includes(bad.toLowerCase()),
        false,
        `Forbidden string "${bad}" found in ProSubscriptionModal.tsx`
      );
    }

    // Must include required Stitch UI-5 A markers & Toss Payments copy
    assert.ok(tsx.includes('data-pro-subscription-modal="true"'));
    assert.ok(tsx.includes('data-pro-usage-meter="true"'));
    assert.ok(tsx.includes('data-pro-plan-card="free"'));
    assert.ok(tsx.includes('data-pro-plan-card="pro"'));
    assert.ok(tsx.includes('자동 배경 정리'));
    assert.ok(tsx.includes('토스페이먼츠 안전 결제'));

    // Opacity sync contract
    assert.ok(css.includes('--hig-nav-bg-opacity'));
    assert.ok(css.includes('--hig-overlay-blur'));
  });
});
