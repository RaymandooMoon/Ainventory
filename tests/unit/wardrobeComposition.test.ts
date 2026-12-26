import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  countWardrobeByCategory,
  countWardrobeBySeason,
} from '../../src/utils/wardrobeComposition.ts';

describe('wardrobeComposition pure counting helpers', () => {
  it('groups jewelry into accessory and computes category shares', () => {
    const garments = [
      ...Array.from({ length: 68 }, () => ({ category: 'accessory' })),
      ...Array.from({ length: 26 }, () => ({ category: 'jewelry' })),
      { category: 'Jewelry' },
      { category: 'top' },
      { category: 'dress' },
      { category: 'bottom' },
      { category: 'outer' },
      { category: 'shoes' },
    ];

    const result = countWardrobeByCategory(garments);
    assert.equal(result.total, 100);
    assert.deepEqual(result.counts, {
      top: 2,
      bottom: 1,
      outer: 1,
      shoes: 1,
      accessory: 95,
    });
    assert.deepEqual(result.shares, {
      top: 2,
      bottom: 1,
      outer: 1,
      shoes: 1,
      accessory: 95,
    });
  });

  it('counts multi-season garments once per season tag and bases shares on mentions', () => {
    const result = countWardrobeBySeason([
      { seasons: ['봄', '가을'] },
      { seasons: ['Spring', 'Summer', 'Fall'] },
      { seasons: ['봄', '봄'] },
      { seasons: ['겨울'] },
    ]);

    assert.equal(result.total, 4);
    assert.equal(result.unknown, 0);
    assert.equal(result.mentions, 7);
    assert.deepEqual(result.counts, {
      spring: 3,
      summer: 1,
      autumn: 2,
      winter: 1,
    });
    assert.deepEqual(result.shares, {
      spring: Math.round((3 / 7) * 100),
      summer: Math.round((1 / 7) * 100),
      autumn: Math.round((2 / 7) * 100),
      winter: Math.round((1 / 7) * 100),
    });
  });

  it('counts garments without a recognized season as unknown instead of spring and autumn', () => {
    const result = countWardrobeBySeason([
      { seasons: [] },
      {},
      { seasons: null },
      { seasons: ['   '] },
      { seasons: ['all'] },
      { seasons: ['여름'] },
    ]);

    assert.equal(result.total, 6);
    assert.equal(result.unknown, 5);
    assert.equal(result.mentions, 1);
    assert.deepEqual(result.counts, {
      spring: 0,
      summer: 1,
      autumn: 0,
      winter: 0,
    });
    assert.deepEqual(result.shares, {
      spring: 0,
      summer: 100,
      autumn: 0,
      winter: 0,
    });
  });

  it('returns zero counts and shares for an empty closet', () => {
    assert.deepEqual(countWardrobeByCategory([]), {
      counts: { top: 0, bottom: 0, outer: 0, shoes: 0, accessory: 0 },
      shares: { top: 0, bottom: 0, outer: 0, shoes: 0, accessory: 0 },
      total: 0,
    });

    assert.deepEqual(countWardrobeBySeason([]), {
      counts: { spring: 0, summer: 0, autumn: 0, winter: 0 },
      shares: { spring: 0, summer: 0, autumn: 0, winter: 0 },
      mentions: 0,
      unknown: 0,
      total: 0,
    });
  });

  it('handles closets where every garment lacks a season tag', () => {
    const result = countWardrobeBySeason([{ seasons: [] }, { seasons: null }]);

    assert.deepEqual(result, {
      counts: { spring: 0, summer: 0, autumn: 0, winter: 0 },
      shares: { spring: 0, summer: 0, autumn: 0, winter: 0 },
      mentions: 0,
      unknown: 2,
      total: 2,
    });
  });

  it('counts all-season tags across all four seasons without double counting', () => {
    const result = countWardrobeBySeason([
      { seasons: ['사계절'] },
      { seasons: ['All-Season'] },
      { seasons: ['all season'] },
      { seasons: ['4계절'] },
      { seasons: ['사계절', '봄'] },
      { seasons: ['fall season'] },
    ]);

    assert.equal(result.total, 6);
    assert.equal(result.unknown, 0);
    assert.equal(result.mentions, 21);
    assert.deepEqual(result.counts, {
      spring: 5,
      summer: 5,
      autumn: 6,
      winter: 5,
    });
    assert.deepEqual(result.shares, {
      spring: Math.round((5 / 21) * 100),
      summer: Math.round((5 / 21) * 100),
      autumn: Math.round((6 / 21) * 100),
      winter: Math.round((5 / 21) * 100),
    });
  });
});
