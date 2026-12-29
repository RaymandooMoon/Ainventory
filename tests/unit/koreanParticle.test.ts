import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withRo } from '../../src/shared/koreanParticle.js';

describe('withRo Korean instrumental particle helper', () => {
  it('picks 으로 or 로 for Hangul syllables, digits, trailing punctuation, and Latin/unknown endings', () => {
    const cases: ReadonlyArray<readonly [string | null | undefined, string]> = [
      ['패딩', '패딩으로'],
      ['티셔츠', '티셔츠로'],
      ['스커트', '스커트로'],
      ['청바지', '청바지로'],
      ['울', '울로'],
      ['니트 (M)', '니트 (M)(으)로'],
      ['Coat', 'Coat(으)로'],
      ['501', '501로'],
      ['0', '0으로'],
      ['2', '2로'],
      ['3', '3으로'],
      ['4', '4로'],
      ['5', '5로'],
      ['6', '6으로'],
      ['7', '7로'],
      ['8', '8로'],
      ['9', '9로'],
      ['10', '10으로'],
      ['500', '500으로'],
      ['패딩!', '패딩!으로'],
      ['니트 (블랙)', '니트 (블랙)으로'],
      ['코트)', '코트)로'],
      ['셔츠 [2]', '셔츠 [2]로'],
      ['셔츠 [3]', '셔츠 [3]으로'],
      ['', '(으)로'],
      ['   ', '(으)로'],
      [null, '(으)로'],
      ['...', '...(으)로'],
    ];

    for (const [input, expected] of cases) {
      assert.equal(withRo(input), expected, `withRo(${String(input)})`);
    }
  });
});
