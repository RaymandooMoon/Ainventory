# Task: offline-shopping duplicate matcher

Ainventory helps a shopper standing in a store check whether an item they are about to buy
duplicates something already in their closet. Implement the pure matching module below.

## Deliverables

1. `src/utils/shoppingDuplicateMatcher.ts` (TypeScript, strict mode, no new dependencies).
2. `tests/unit/shoppingDuplicateMatcher.test.ts` with your own unit tests (`node:test` + `node:assert/strict`,
   same style as the other files in `tests/unit/`). Run them with
   `node --experimental-strip-types --test tests/unit/shoppingDuplicateMatcher.test.ts`.
3. The repository must still pass `npm run lint` and `npm run typecheck`.

You may reuse `rgbToCieLab` and `deltaE76` from `src/shared/colorMath.js` (sRGB D65 -> CIELAB, CIE76).
Note that `hexToRgb` there silently falls back to grey for malformed input, so it does not validate.

## Public API (export exactly these names)

```ts
export type GarmentCategory = 'top' | 'bottom' | 'outer' | 'dress' | 'shoes' | 'bag' | 'accessory';
export type GarmentPattern = 'solid' | 'stripe' | 'check' | 'print' | 'other';
export type DuplicateReason =
  | 'same-category' | 'color-identical' | 'color-near' | 'same-pattern' | 'same-brand' | 'name-overlap';

export interface ShoppingCandidate {
  category: GarmentCategory;
  colorHex: string;
  pattern?: GarmentPattern;
  brand?: string;
  name?: string;
}
export interface ClosetItem extends ShoppingCandidate {
  id: string;
  archived?: boolean;
}
export interface DuplicateMatch {
  itemId: string;
  score: number;               // integer 0..100
  level: 'exact' | 'similar';
  reasons: DuplicateReason[];
}
export interface DuplicateMatchOptions {
  limit?: number;     // default 3
  minScore?: number;  // default 50
}
export function findDuplicateCandidates(
  candidate: ShoppingCandidate,
  closet: readonly ClosetItem[],
  options?: DuplicateMatchOptions,
): DuplicateMatch[];
```

## Rules

1. **Validation.** A colour is valid when it matches `#RGB` or `#RRGGBB` (hex digits, case-insensitive, the `#` is
   required). An invalid `candidate.colorHex` throws `TypeError`. A closet item with an invalid colour is skipped.
   `limit` must be a positive integer and `minScore` a finite number in `[0, 100]`; otherwise throw `RangeError`.
2. **Eligibility.** Archived items and items whose category differs from the candidate are never returned.
   Every returned match has the reason `'same-category'` (it adds 0 points).
3. **Colour (max 50).** `dE` = CIE76 distance between the two colours in CIELAB.
   - `dE <= 2`: 50 points, reason `'color-identical'`.
   - `2 < dE <= 10`: `50 - (dE - 2) * 30 / 8` points, reason `'color-near'`.
   - `10 < dE <= 25`: `20 * (25 - dE) / 15` points, no reason.
   - `dE > 25`: 0 points.
4. **Pattern (max 20).** Both set and equal: 20, reason `'same-pattern'`. Both unset: 10. Exactly one set: 5.
   Both set and different: 0.
5. **Brand (max 15).** Both non-empty after trimming and equal ignoring case: 15, reason `'same-brand'`.
6. **Name (max 15).** Tokenise each name by lower-casing and splitting on `/[^\p{L}\p{N}]+/u`; keep only tokens of
   length >= 2 and de-duplicate them. With Jaccard similarity `J` of the two token sets (0 when either set is empty
   or either name is missing): `15 * J` points, and reason `'name-overlap'` when `J >= 0.5`.
7. **Score.** Sum the four parts as unrounded numbers, then `score = Math.round(sum)`, capped at 100.
8. **Level.** `'exact'` when `score >= 85`, otherwise `'similar'`.
9. **Output.** Keep matches with `score >= minScore`, sort by score descending then `itemId` ascending
   (plain `<` string comparison), and return at most `limit`. `reasons` follow this fixed order:
   `same-category, color-identical, color-near, same-pattern, same-brand, name-overlap`.
10. **Purity.** Do not mutate the inputs. No I/O, no randomness, no globals.

Only add the two files above. Do not commit, do not install packages, do not touch other files.
