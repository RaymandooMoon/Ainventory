import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ACCESSORY_JEWELRY_CATALOG } from '../../src/shared/accessoryJewelryCatalog.js';
import { BRANDED_ARTWORK_IMAGE_URLS } from '../../src/shared/brandedArtworkImages.js';
import { computeGarmentInventoryGrade, isSampleOrStarterGarment } from '../../src/shared/inventoryRarityEngine.js';
import { LAYERED_10_CATALOG } from '../../src/shared/layered10Catalog.js';
import { LUXURY_STREET_CATALOG, LUXURY_STREET_CATALOG_ALL } from '../../src/shared/luxuryStreetCatalog.js';
import { SEASONAL_120_CATALOG } from '../../src/shared/seasonal120Catalog.js';
import {
  STARTER_HD_GARMENTS,
  STARTER_STYLE_PRESETS,
  selectStarterCapsuleByStyle,
} from '../../src/shared/starterStyleCatalog.js';
import { INVENTED_SAMPLE_BRANDS, SAMPLE_BRAND_RENAMES } from '../../src/shared/sampleBrands.js';

const SEEDED = [
  ...STARTER_HD_GARMENTS,
  ...LAYERED_10_CATALOG,
  ...LUXURY_STREET_CATALOG,
  ...SEASONAL_120_CATALOG,
  ...ACCESSORY_JEWELRY_CATALOG,
];

describe('sample and starter clothes use invented brands', () => {
  it('every seeded item carries one of the invented brand names', () => {
    const invented = new Set(INVENTED_SAMPLE_BRANDS);
    const offenders = SEEDED.filter((item) => !invented.has(String(item.brand)));
    assert.deepEqual(offenders.map((i) => `${i.image_url}: ${i.brand}`), []);
  });

  it('no invented name is itself one of the real labels being replaced', () => {
    for (const name of INVENTED_SAMPLE_BRANDS) {
      assert.equal(SAMPLE_BRAND_RENAMES[name], undefined, name);
    }
  });

  it('packshots with real-brand artwork are not seeded but stay resolvable for old rows', () => {
    for (const item of SEEDED) {
      assert.ok(!BRANDED_ARTWORK_IMAGE_URLS.has(item.image_url), item.image_url);
    }
    const allUrls = new Set(LUXURY_STREET_CATALOG_ALL.map((i) => i.image_url));
    assert.ok(allUrls.has('/seed/st-44-olive-monogram-mini-duffel.webp'));
  });

  it('starter capsules never hand out branded artwork', () => {
    for (const preset of STARTER_STYLE_PRESETS) {
      for (const gender of ['male', 'female']) {
        for (const ageGroup of ['10s', '20s', '30s', '50s']) {
          for (const personalColor of ['spring_warm', 'summer_cool', 'autumn_warm', 'winter_cool']) {
            for (const [heightCm, weightKg] of [[160, 48], [175, 70], [188, 95]]) {
              const items = selectStarterCapsuleByStyle({
                style: preset.key, gender, ageGroup, heightCm, weightKg, personalColor,
              });
              for (const item of items) {
                assert.ok(!BRANDED_ARTWORK_IMAGE_URLS.has(item.image_url), `${preset.key}: ${item.image_url}`);
              }
            }
          }
        }
      }
    }
  });
});

describe('sample and starter clothes skip live verification', () => {
  const pricey = { category: 'outer', subcategory: 'coat', brand: 'AUMERRE', price: 9_900_000 };

  it('marks a member item at a high price as unidentified', () => {
    const grade = computeGarmentInventoryGrade({ ...pricey, brand: 'ATELIER OF MY OWN', closet_owner: 'closet_member_1', notes: '' });
    assert.equal(grade.isUnidentified, true);
    assert.equal(grade.isSampleItem, false);
  });

  it('never marks starter, sample or demo items as unidentified', () => {
    const cases = [
      { closet_owner: 'closet_member_1', notes: '[starter_capsule] 미니멀 기본 옷' },
      { closet_owner: 'sample', notes: '' },
      { closet_owner: 'wife', notes: '' },
      { closet_owner: 'closet_onboarding_demo', notes: '' },
      { closet_owner: 'closet_onboarding_demo_v_3af7b3d45cfac1d2', notes: '' },
      { closet_owner: 'closet_member_1', notes: '샘플 캡슐에서 가져온 아이템' },
      { closet_owner: 'closet_member_1', notes: '30대 연령대 통계 벤치마크(겨울) & 가을 웜 퍼스널컬러 맞춤 큐레이션' },
    ];
    for (const extra of cases) {
      const garment = { ...pricey, ...extra };
      assert.equal(isSampleOrStarterGarment(garment), true, JSON.stringify(extra));
      const grade = computeGarmentInventoryGrade(garment);
      assert.equal(grade.isUnidentified, false, JSON.stringify(extra));
      assert.equal(grade.isSampleItem, true);
    }
  });

  it('does not trust an edited note on a member item with its own label', () => {
    const garment = { ...pricey, brand: 'ATELIER OF MY OWN', closet_owner: 'closet_member_1', notes: '[starter_capsule] 기본 옷' };
    assert.equal(isSampleOrStarterGarment(garment), false);
    assert.equal(computeGarmentInventoryGrade(garment).isUnidentified, true);
  });

  it('keeps an invented-label starter item off live verification even after its note is edited', () => {
    const garment = { ...pricey, closet_owner: 'closet_member_1', notes: '내가 쓴 메모' };
    assert.equal(isSampleOrStarterGarment(garment), true);
  });

  it('still recognises a pre-rename starter item by its note and old seed label', () => {
    const garment = { ...pricey, brand: 'STONE ISLAND', closet_owner: 'closet_member_1', notes: '[starter_capsule] 스트릿 기본 옷', image_url: '/seed/st-15-cream-compass-sweatshirt.webp' };
    assert.equal(isSampleOrStarterGarment(garment), true);
    const ownPhoto = { ...garment, image_url: 'https://cdn.example/u/123.webp' };
    assert.equal(isSampleOrStarterGarment(ownPhoto), false);
  });
});
