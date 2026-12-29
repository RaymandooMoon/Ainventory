import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  COLOR_PALETTE,
  colorSimilarityScore,
  deltaE76,
  hexToRgb,
  matchClosestPaletteColor,
  parseHexToRgb,
  rgbToCieLab,
  rgbToHex,
} from '../../src/shared/colorMath.js';
import { analyzeShoppingCandidate } from '../../server/engine.js';

describe('colorMath isomorphic color conversions', () => {
  it('parses 6-digit, 3-digit, and malformed hex strings safely', () => {
    assert.deepEqual(hexToRgb('#1D1D1F'), { r: 29, g: 29, b: 31 });
    assert.deepEqual(hexToRgb('#fff'), { r: 255, g: 255, b: 255 });
    assert.deepEqual(hexToRgb('invalid-hex'), { r: 142, g: 146, b: 153 });

    assert.deepEqual(parseHexToRgb('#1D1D1F'), { r: 29, g: 29, b: 31 });
    assert.deepEqual(parseHexToRgb('#fff'), { r: 255, g: 255, b: 255 });
    assert.equal(parseHexToRgb(''), null);
    assert.equal(parseHexToRgb(null), null);
    assert.equal(parseHexToRgb(undefined), null);
    assert.equal(parseHexToRgb('invalid-hex'), null);
    assert.equal(parseHexToRgb('#12345'), null);
  });

  it('clamps and formats RGB bytes into uppercase 6-digit hex', () => {
    assert.equal(rgbToHex(255, 255, 255), '#FFFFFF');
    assert.equal(rgbToHex(-12, 128.4, 300), '#0080FF');
  });

  it('computes D65 CIELAB coordinates and symmetric deltaE76 distance', () => {
    const whiteLab = rgbToCieLab(255, 255, 255);
    const blackLab = rgbToCieLab(0, 0, 0);
    assert.ok(whiteLab.L > 99.5 && whiteLab.L <= 100.1);
    assert.ok(blackLab.L >= -0.1 && blackLab.L < 0.5);

    const d1 = deltaE76(whiteLab, blackLab);
    const d2 = deltaE76(blackLab, whiteLab);
    assert.ok(Math.abs(d1 - d2) < 1e-9);
    assert.ok(d1 > 95);
  });

  it('scores identical colors at 100, distant colors near 0, and returns null when either hex is missing/invalid', () => {
    assert.equal(colorSimilarityScore('#1D1D1F', '#1D1D1F'), 100);
    assert.ok((colorSimilarityScore('#1D1D1F', '#FFFFFF') ?? 100) < 10);
    assert.equal(colorSimilarityScore('', '#8E9299'), null);
    assert.equal(colorSimilarityScore('invalid-hex', '#8E9299'), null);
    assert.equal(colorSimilarityScore('#8E9299', ''), null);
    assert.equal(colorSimilarityScore(null, '#8E9299'), null);
  });

  it('re-weights shopping similarity without colour when colour is unknown and never declares a duplicate from colour alone', () => {
    const closet = [
      {
        id: 1,
        name: '그레이 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '그레이',
        color_hex: '#8E9299',
        price: 120000,
        wear_count: 1,
        status: 'active',
      },
      {
        id: 2,
        name: '그레이 니트 2',
        category: 'top',
        subcategory: 'knit',
        color_name: '그레이',
        color_hex: '#8E9299',
        price: 110000,
        wear_count: 0,
        status: 'active',
      },
    ];

    const unknownResult = analyzeShoppingCandidate(
      {
        name: '색상 미상 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '',
        color_hex: '',
        price: 90000,
      },
      closet,
      []
    );
    assert.equal(unknownResult.verdict, 'consider');
    assert.equal(unknownResult.maxSimilarity, 80);
    assert.equal(unknownResult.similarItems[0]?.colorCompared, false);
    const reasonText = `${unknownResult.headline} ${unknownResult.summary}`;
    const ownWording = closet.reduce(
      (text, item) => text.replaceAll(`'${item.name}'`, ''),
      reasonText
    );
    assert.doesNotMatch(ownWording, /컬러|색감|톤|계열|그레이|차콜/);

    const otherSubUnknown = analyzeShoppingCandidate(
      {
        name: '색상 미상 팬츠 후보',
        category: 'top',
        subcategory: 'coat',
        color_name: '',
        color_hex: 'invalid',
        price: 90000,
      },
      closet,
      []
    );
    assert.equal(otherSubUnknown.verdict, 'buy');
    assert.equal(otherSubUnknown.maxSimilarity, 25);
    assert.doesNotMatch(`${otherSubUnknown.headline} ${otherSubUnknown.summary}`, /컬러|색감|톤|계열|그레이|차콜/);

    const knownGreyMatch = analyzeShoppingCandidate(
      {
        name: '그레이 니트 후보',
        category: 'top',
        subcategory: 'knit',
        color_name: '그레이',
        color_hex: '#8E9299',
        price: 90000,
      },
      closet,
      []
    );
    assert.equal(knownGreyMatch.verdict, 'skip');
    assert.equal(knownGreyMatch.maxSimilarity, 98);
    assert.equal(knownGreyMatch.similarItems[0]?.colorCompared, true);

    const emptySubCloset = [
      {
        id: 10,
        name: '미분류 상의',
        category: 'top',
        subcategory: '',
        color_name: '',
        color_hex: '',
        price: 50000,
        wear_count: 0,
        status: 'active',
      },
    ];
    const emptySubResult = analyzeShoppingCandidate(
      {
        name: '새 미분류 상의',
        category: 'top',
        subcategory: '',
        color_name: '',
        color_hex: '',
        price: 50000,
      },
      emptySubCloset,
      []
    );
    assert.equal(emptySubResult.verdict, 'unknown');
    assert.equal(emptySubResult.maxSimilarity, 0);
    assert.equal(emptySubResult.summary.includes('  '), false);
    assert.doesNotMatch(`${emptySubResult.headline} ${emptySubResult.summary}`, /컬러|색감|톤|계열|그레이|차콜/);

    const omittedSubResult = analyzeShoppingCandidate(
      {
        name: '종류 미상 상의',
        category: 'top',
        color_name: '',
        color_hex: '',
        price: 90000,
      },
      closet,
      []
    );
    assert.equal(omittedSubResult.verdict, 'unknown');
    assert.equal(omittedSubResult.maxSimilarity, 0);
  });

  it('matches closest canonical palette entry without mutating COLOR_PALETTE', () => {
    const beforeLen = COLOR_PALETTE.length;
    const matched = matchClosestPaletteColor('#1E1E20');
    assert.equal(matched.name, '블랙');
    assert.equal(matched.hex, '#1D1D1F');
    assert.equal(COLOR_PALETTE.length, beforeLen);
  });
});
