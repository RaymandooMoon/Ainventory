// Hidden acceptance tests for the dup-matcher benchmark. Copied into each engine's worktree only after it finishes.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findDuplicateCandidates } from '../../../src/utils/shoppingDuplicateMatcher.ts';
import type { ClosetItem, ShoppingCandidate } from '../../../src/utils/shoppingDuplicateMatcher.ts';

const NAVY = '#1F2A44';
const item = (id: string, extra: Partial<ClosetItem> = {}): ClosetItem => ({ id, category: 'top', colorHex: NAVY, ...extra });

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

describe('hidden: scoring', () => {
  it('H01 full match scores 100 and is exact', () => {
    const c: ShoppingCandidate = { category: 'top', colorHex: NAVY, pattern: 'solid', brand: 'Uniqlo', name: 'Oxford Shirt Navy' };
    const r = findDuplicateCandidates(c, [item('a', { colorHex: '#202B45', pattern: 'solid', brand: '  uniqlo ', name: 'navy oxford-shirt' })]);
    assert.deepEqual(r, [{ itemId: 'a', score: 100, level: 'exact', reasons: ['same-category', 'color-identical', 'same-pattern', 'same-brand', 'name-overlap'] }]);
  });

  it('H02 near colour uses the linear band and both-unset pattern bonus', () => {
    const r = findDuplicateCandidates({ category: 'top', colorHex: NAVY }, [item('a', { colorHex: '#24304C' })]);
    assert.deepEqual(r, [{ itemId: 'a', score: 56, level: 'similar', reasons: ['same-category', 'color-near'] }]);
  });

  it('H03 far band gives points but no colour reason; minScore filters it', () => {
    const c: ShoppingCandidate = { category: 'top', colorHex: NAVY, pattern: 'stripe' };
    const closet = [item('a', { colorHex: '#33405F', pattern: 'stripe' })];
    assert.deepEqual(findDuplicateCandidates(c, closet), []);
    assert.deepEqual(findDuplicateCandidates(c, closet, { minScore: 0 }), [
      { itemId: 'a', score: 40, level: 'similar', reasons: ['same-category', 'same-pattern'] },
    ]);
  });

  it('H04 rounds only the final sum; Jaccard 0.5 earns name-overlap', () => {
    const c: ShoppingCandidate = { category: 'top', colorHex: NAVY, pattern: 'solid', name: 'linen shirt' };
    const r = findDuplicateCandidates(c, [item('a', { colorHex: '#2A3655', name: 'Linen blend shirt dress' })], { minScore: 0 });
    assert.deepEqual(r, [{ itemId: 'a', score: 47, level: 'similar', reasons: ['same-category', 'color-near', 'name-overlap'] }]);
  });

  it('H05 Jaccard below 0.5 adds points without the reason', () => {
    const c: ShoppingCandidate = { category: 'top', colorHex: NAVY, name: 'wool knit crew sweater' };
    const r = findDuplicateCandidates(c, [item('a', { name: 'wool cardigan' })]);
    // 50 + 10 + 15 * (1/5) = 63
    assert.deepEqual(r, [{ itemId: 'a', score: 63, level: 'similar', reasons: ['same-category', 'color-identical'] }]);
  });

  it('H06 drops one-letter tokens, de-duplicates, and handles Hangul', () => {
    const latin = findDuplicateCandidates({ category: 'top', colorHex: NAVY, name: 'T shirt shirt' }, [item('a', { name: 'shirt' })]);
    assert.equal(latin[0]?.score, 75);
    assert.ok(latin[0]?.reasons.includes('name-overlap'));
    const hangul = findDuplicateCandidates({ category: 'top', colorHex: NAVY, name: '네이비 셔츠' }, [item('a', { name: '셔츠/네이비 오버핏' })]);
    assert.equal(hangul[0]?.score, 70);
    assert.ok(hangul[0]?.reasons.includes('name-overlap'));
  });

  it('H07 pattern: one side set gives 5, different gives 0', () => {
    const one = findDuplicateCandidates({ category: 'top', colorHex: NAVY, pattern: 'check' }, [item('a')]);
    assert.equal(one[0]?.score, 55);
    const diff = findDuplicateCandidates({ category: 'top', colorHex: NAVY, pattern: 'check' }, [item('a', { pattern: 'print' })]);
    assert.equal(diff[0]?.score, 50);
    assert.deepEqual(diff[0]?.reasons, ['same-category', 'color-identical']);
  });

  it('H08 blank brands never match', () => {
    const r = findDuplicateCandidates({ category: 'top', colorHex: NAVY, brand: '   ' }, [item('a', { brand: '   ' })]);
    assert.equal(r[0]?.score, 60);
    assert.ok(!r[0]?.reasons.includes('same-brand'));
  });

  it('H09 level boundary: 85 is exact, 84 is similar', () => {
    // 50 + 20 + 15 = 85
    const exact = findDuplicateCandidates({ category: 'top', colorHex: NAVY, pattern: 'solid', brand: 'Cos' }, [item('a', { pattern: 'solid', brand: 'COS' })]);
    assert.equal(exact[0]?.score, 85);
    assert.equal(exact[0]?.level, 'exact');
    // 46.33 + 20 + 15 = 81.33 -> 81
    const similar = findDuplicateCandidates({ category: 'top', colorHex: NAVY, pattern: 'solid', brand: 'Cos' }, [item('a', { colorHex: '#24304C', pattern: 'solid', brand: 'cos' })]);
    assert.equal(similar[0]?.score, 81);
    assert.equal(similar[0]?.level, 'similar');
  });

  it('H10 three-digit hex is equivalent to six-digit', () => {
    const r = findDuplicateCandidates({ category: 'shoes', colorHex: '#FFF' }, [{ id: 'w', category: 'shoes', colorHex: '#ffffff' }]);
    assert.deepEqual(r[0]?.reasons, ['same-category', 'color-identical']);
    assert.equal(r[0]?.score, 60);
  });

  it('H11 dE beyond 25 gives no colour points', () => {
    const r = findDuplicateCandidates({ category: 'top', colorHex: NAVY, pattern: 'solid', brand: 'A1', name: 'oxford shirt' }, [item('a', { colorHex: '#8B0000', pattern: 'solid', brand: 'a1', name: 'oxford shirt' })]);
    assert.equal(r[0]?.score, 50);
    assert.equal(r[0]?.level, 'similar');
  });
});

describe('hidden: eligibility and output', () => {
  it('H12 skips archived, other categories, and invalid closet colours', () => {
    const closet: ClosetItem[] = [
      item('archived', { archived: true }),
      item('bottom', { category: 'bottom' }),
      item('bad1', { colorHex: '#12345' }),
      item('bad2', { colorHex: '1F2A44' }),
      item('bad3', { colorHex: 'navy' }),
      item('bad4', { colorHex: '#GGGGGG' }),
      item('ok'),
    ];
    assert.deepEqual(findDuplicateCandidates({ category: 'top', colorHex: NAVY }, closet).map((m) => m.itemId), ['ok']);
  });

  it('H13 sorts by score then id and applies limit', () => {
    const closet = [item('c'), item('b'), item('a'), item('d', { colorHex: '#24304C' }), item('z', { brand: 'X', pattern: 'solid' })];
    const c: ShoppingCandidate = { category: 'top', colorHex: NAVY };
    assert.deepEqual(findDuplicateCandidates(c, closet).map((m) => m.itemId), ['a', 'b', 'c']);
    assert.deepEqual(findDuplicateCandidates(c, closet, { limit: 10 }).map((m) => m.itemId), ['a', 'b', 'c', 'd', 'z']);
    assert.deepEqual(findDuplicateCandidates(c, closet, { limit: 1 }).map((m) => m.itemId), ['a']);
  });

  it('H14 uses plain code-unit ordering for ties', () => {
    const closet = [item('b'), item('B'), item('a10'), item('a2')];
    assert.deepEqual(findDuplicateCandidates({ category: 'top', colorHex: NAVY }, closet, { limit: 4 }).map((m) => m.itemId), ['B', 'a10', 'a2', 'b']);
  });

  it('H15 keeps a score exactly equal to minScore', () => {
    const r = findDuplicateCandidates({ category: 'top', colorHex: NAVY }, [item('a')], { minScore: 60 });
    assert.equal(r.length, 1);
    assert.equal(findDuplicateCandidates({ category: 'top', colorHex: NAVY }, [item('a')], { minScore: 61 }).length, 0);
  });

  it('H16 empty closet returns an empty array', () => {
    assert.deepEqual(findDuplicateCandidates({ category: 'bag', colorHex: '#000' }, []), []);
  });
});

describe('hidden: validation and purity', () => {
  it('H17 invalid candidate colour throws TypeError', () => {
    for (const hex of ['#GGG', '1F2A44', '', '#1F2A4', '#1F2A44FF']) {
      assert.throws(() => findDuplicateCandidates({ category: 'top', colorHex: hex }, [item('a')]), TypeError, hex);
    }
  });

  it('H18 invalid options throw RangeError', () => {
    const c: ShoppingCandidate = { category: 'top', colorHex: NAVY };
    for (const options of [{ limit: 0 }, { limit: 1.5 }, { limit: -2 }, { minScore: -1 }, { minScore: 101 }, { minScore: Number.NaN }, { minScore: Number.POSITIVE_INFINITY }]) {
      assert.throws(() => findDuplicateCandidates(c, [item('a')], options), RangeError, JSON.stringify(options));
    }
  });

  it('H19 does not mutate frozen inputs', () => {
    const c = deepFreeze<ShoppingCandidate>({ category: 'top', colorHex: NAVY, name: 'Navy Tee' });
    const closet = deepFreeze<ClosetItem[]>([item('b', { name: 'navy tee' }), item('a')]);
    const snapshot = JSON.stringify(closet);
    assert.doesNotThrow(() => findDuplicateCandidates(c, closet));
    assert.equal(JSON.stringify(closet), snapshot);
  });

  it('H20 returns integer scores in range', () => {
    const closet = ['#1F2A44', '#24304C', '#2A3655', '#33405F', '#3D4B6E', '#4A5A80'].map((hex, i) => item(`i${i}`, { colorHex: hex, name: 'navy tee', pattern: 'solid' }));
    const r = findDuplicateCandidates({ category: 'top', colorHex: NAVY, name: 'tee', pattern: 'solid' }, closet, { limit: 10, minScore: 0 });
    assert.equal(r.length, 6);
    for (const m of r) assert.ok(Number.isInteger(m.score) && m.score >= 0 && m.score <= 100);
  });
});
