import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { WARDROBE_PILL_FILTERS } from '../../src/contracts/carbonDesignContract.ts';
import { tx } from '../../src/utils/i18n.ts';
import {
  isWardrobeFilterActive,
  wardrobeCountLabel,
} from '../../src/utils/wardrobeCountLabel.ts';
import {
  applyOptimisticLocalMutation,
  purgeAllLocalUserData,
  readCachedResponse,
  writeCachedResponse,
} from '../../src/utils/offlineSync.ts';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(import.meta.dirname, '../..', relPath), 'utf8');
}

describe('Closet screen defaults and Korean labels', () => {
  it('defaults official product lookup to my closet and avoids falling back to activeCloset for wishlist', () => {
    const modalSrc = readRepoFile('src/components/AddGarmentModal.jsx');

    assert.match(modalSrc, /const effectiveWishlistCloset = wishlistClosetKey \|\| '';/);
    assert.doesNotMatch(
      modalSrc,
      /const effectiveWishlistCloset = wishlistClosetKey \|\| activeCloset;/
    );
    assert.match(modalSrc, /<NewAcquisitionWizard[\s\S]*?defaultSaveTarget="closet"/);
    assert.match(modalSrc, /tx\(lang, '내 옷장 · 공식 조회', 'My Closet \/ Official'\)/);
    assert.match(modalSrc, /\{effectiveWishlistCloset\s*\?\s*tx\(/);
  });

  it('localizes closet header, count text, and category chips in Korean while preserving English and DOM anchors', () => {
    const wardrobeSrc = readRepoFile('src/components/WardrobeView.jsx');

    assert.match(wardrobeSrc, /aria-label=\{tx\(lang, '옷장', 'Closet'\)\}/);
    assert.match(wardrobeSrc, /<h1 className="sr-only">\{tx\(lang, '옷장', 'Closet'\)\}<\/h1>/);
    assert.match(wardrobeSrc, /aria-label=\{tx\(lang, '카테고리 필터', 'Category Filter'\)\}/);
    assert.match(wardrobeSrc, /id=\{CARBON_DOM_CONTRACT\.wardrobeItemCountId\}/);
    assert.match(wardrobeSrc, /id=\{CARBON_DOM_CONTRACT\.wardrobeCategoryRailId\}/);
    assert.match(wardrobeSrc, /data-category-pill=\{pill\.key\}/);
    assert.match(wardrobeSrc, /data-wardrobe-jewelry-pill=\{pill\.key === 'jewelry' \? 'true' : undefined\}/);
    assert.match(wardrobeSrc, /\{tx\(lang, pill\.labelKo \|\| pill\.label, pill\.label\)\}/);
    assert.match(wardrobeSrc, /\$\{displaySourceGarments\.length\}벌/);
    assert.match(
      wardrobeSrc,
      /\$\{filteredGarments\.length\} \/ \$\{displaySourceGarments\.length\}벌/
    );
    assert.match(wardrobeSrc, /\{itemCountText\}/);
  });

  it('produces expected Korean and English labels for category pills and item counts', () => {
    assert.deepEqual(
      WARDROBE_PILL_FILTERS.map((pill) => tx('ko', pill.labelKo || pill.label, pill.label)),
      ['전체', '상의', '하의', '아우터', '신발', '액세서리', '주얼리']
    );
    assert.deepEqual(
      WARDROBE_PILL_FILTERS.map((pill) => tx('en', pill.labelKo || pill.label, pill.label)),
      ['All', 'Tops', 'Bottoms', 'Outerwear', 'Shoes', 'Accessories', 'Jewelry']
    );

    const idleFilters = { category: 'all', rarity: 'all', owner: 'all', search: '' };
    const filteredFilters = { category: 'top', rarity: 'all', owner: 'all', search: '' };

    assert.equal(
      tx(
        'ko',
        isWardrobeFilterActive(idleFilters) ? '12 / 258벌' : '258벌',
        wardrobeCountLabel(258, 258, idleFilters, false).text
      ),
      '258벌'
    );
    assert.equal(
      tx(
        'en',
        isWardrobeFilterActive(idleFilters) ? '12 / 258벌' : '258벌',
        wardrobeCountLabel(258, 258, idleFilters, true).text
      ),
      '258 ITEMS'
    );
    assert.equal(
      tx(
        'ko',
        isWardrobeFilterActive(filteredFilters) ? '12 / 258벌' : '258벌',
        wardrobeCountLabel(12, 258, filteredFilters, false).text
      ),
      '12 / 258벌'
    );
    assert.equal(
      tx(
        'en',
        isWardrobeFilterActive(filteredFilters) ? '12 / 258벌' : '258벌',
        wardrobeCountLabel(12, 258, filteredFilters, true).text
      ),
      '12 / 258 ITEMS'
    );
    assert.equal(wardrobeCountLabel(258, 258, idleFilters, false).spoken, '전체 258벌');
    assert.equal(wardrobeCountLabel(12, 258, filteredFilters, false).spoken, '전체 258벌 중 12벌');
    assert.equal(wardrobeCountLabel(258, 258, idleFilters, true).spoken, '258 items');
    assert.equal(wardrobeCountLabel(12, 258, filteredFilters, true).spoken, '12 of 258 items');
  });

  it('defaults NewAcquisitionWizard to closet and updates step A target badge with saveTarget', () => {
    const wizardSrc = readRepoFile('src/components/NewAcquisitionWizard.jsx');

    assert.match(wizardSrc, /defaultSaveTarget\s*=\s*'closet'/);
    assert.match(
      wizardSrc,
      /return defaultSaveTarget === 'wishlist' && Boolean\(wishlistClosetKey\) \? 'wishlist' : 'closet';/
    );
    assert.match(
      wizardSrc,
      /const savingToWishlist = saveTarget === 'wishlist' && Boolean\(wishlistClosetKey\);/
    );
    assert.match(
      wizardSrc,
      /savingToWishlist\s*\?\s*tx\(lang, '위시리스트 저장', 'Saves to Wishlist'\)\s*:\s*tx\(lang, '내 옷장 저장', 'Saves to Closet'\)/
    );
    assert.doesNotMatch(wizardSrc, /'사고 싶은 옷 저장'/);
  });

  it('keeps is_wishlist and save_target on optimistic offline POST /garments without putting wishlist items in closet caches', async () => {
    await purgeAllLocalUserData();
    try {
      const ownedCloset = 'closet_step2_test';
      const wishlistCloset = 'wishlist_u9021';
      await writeCachedResponse(`/garments?closet=${ownedCloset}`, { garments: [] });
      await writeCachedResponse(`/garments?closet=${ownedCloset}&include_wishlist=1`, {
        garments: [],
        wishlistGarments: [],
      });
      await writeCachedResponse('/garments?closet=all', { garments: [] });

      const wishRes = (await applyOptimisticLocalMutation(
        '/garments',
        'POST',
        {
          closet_owner: wishlistCloset,
          save_target: 'wishlist',
          name: '오프라인 위시 코트',
          category: 'outer',
          subcategory: 'coat',
          wear_count: 5,
        },
        true
      )) as { garment: Record<string, unknown> };

      assert.equal(wishRes.garment.is_wishlist, true);
      assert.equal(wishRes.garment.save_target, 'wishlist');
      assert.equal(wishRes.garment.status, 'wishlist');
      assert.equal(wishRes.garment.wear_count, 0);

      const ownedOnlyCache = await readCachedResponse<{ garments: unknown[] }>(
        `/garments?closet=${ownedCloset}`
      );
      const combinedCache = await readCachedResponse<{
        garments: unknown[];
        wishlistGarments: Array<Record<string, unknown>>;
      }>(`/garments?closet=${ownedCloset}&include_wishlist=1`);
      const allCache = await readCachedResponse<{ garments: unknown[] }>('/garments?closet=all');
      const directWishCache = await readCachedResponse<{
        garments: Array<Record<string, unknown>>;
      }>(`/garments?closet=${wishlistCloset}`);

      assert.equal(ownedOnlyCache?.garments.length, 0);
      assert.equal(combinedCache?.garments.length, 0);
      assert.equal(combinedCache?.wishlistGarments.length, 1);
      assert.equal(combinedCache?.wishlistGarments[0]?.is_wishlist, true);
      assert.equal(allCache?.garments.length, 0);
      assert.equal(directWishCache?.garments.length, 1);
      assert.equal(directWishCache?.garments[0]?.save_target, 'wishlist');

      const mismatchedWishRes = (await applyOptimisticLocalMutation(
        '/garments',
        'POST',
        {
          closet_owner: ownedCloset,
          save_target: 'wishlist',
          name: '잘못된 키 위시 니트',
          category: 'top',
          subcategory: 'knit',
        },
        true
      )) as { garment: Record<string, unknown> };

      assert.equal(mismatchedWishRes.garment.is_wishlist, true);
      assert.equal(mismatchedWishRes.garment.save_target, 'wishlist');
      const ownedAfterMismatch = await readCachedResponse<{ garments: unknown[] }>(
        `/garments?closet=${ownedCloset}`
      );
      assert.equal(ownedAfterMismatch?.garments.length, 0);

      const closetRes = (await applyOptimisticLocalMutation(
        '/garments',
        'POST',
        {
          closet_owner: ownedCloset,
          save_target: 'closet',
          name: '오프라인 내 옷장 셔츠',
          category: 'top',
          subcategory: 'shirt',
        },
        true
      )) as { garment: Record<string, unknown> };

      assert.equal(closetRes.garment.is_wishlist, false);
      assert.equal(closetRes.garment.save_target, 'closet');
      assert.equal(closetRes.garment.status, 'active');
      const ownedAfterCloset = await readCachedResponse<{
        garments: Array<Record<string, unknown>>;
      }>(`/garments?closet=${ownedCloset}`);
      assert.equal(ownedAfterCloset?.garments.length, 1);
      assert.equal(ownedAfterCloset?.garments[0]?.save_target, 'closet');
    } finally {
      await purgeAllLocalUserData();
    }
  });
});
