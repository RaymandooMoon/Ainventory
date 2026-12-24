import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ACCESSORY_JEWELRY_CATALOG } from '../../src/shared/accessoryJewelryCatalog.js';
import { LAYERED_10_CATALOG } from '../../src/shared/layered10Catalog.js';
import { LUXURY_STREET_CATALOG } from '../../src/shared/luxuryStreetCatalog.js';
import {
  DEFAULT_SAMPLE_LOOK_UNWORN_PATHS,
  isSampleGarmentUnworn,
} from '../../src/shared/sampleWearRule.js';
import { SEASONAL_120_CATALOG } from '../../src/shared/seasonal120Catalog.js';

const CYBER_DEMO_URLS = [
  '/seed/cyber-black-moto-jacket.webp',
  '/seed/cyber-black-belted-pleated-skirt.webp',
  '/seed/cyber-black-pleated-skirt.webp',
  '/seed/cyber-black-sheer-stockings.webp',
  '/seed/cyber-black-overknee-stockings.webp',
  '/seed/cyber-black-combat-boots.webp',
  '/seed/cyber-black-platform-walker-boots.webp',
  '/seed/cyber-silver-chain-choker.webp',
];

const SERVER_EXTRA_SAMPLE_URLS = [
  '/seed/studio-hiphop-boxer-briefs.webp',
  '/seed/studio-check-boxers.webp',
  '/seed/studio-seamless-nude-set.webp',
  '/seed/studio-black-lace-set.webp',
  '/seed/studio-street-crew-socks.webp',
  '/seed/studio-sheer-dress-socks.webp',
  '/seed/s4-summer-dress-linen.webp',
  '/seed/studio-nubra.webp',
  '/seed/studio-thong.webp',
];

const STANDALONE_SAMPLE_URLS = [
  ...CYBER_DEMO_URLS,
  ...SEASONAL_120_CATALOG.map((item) => item.image_url),
  ...ACCESSORY_JEWELRY_CATALOG.map((item) => item.image_url),
  ...LAYERED_10_CATALOG.map((item) => item.image_url),
  ...LUXURY_STREET_CATALOG.map((item) => item.image_url),
];

const SERVER_SAMPLE_URLS = [...STANDALONE_SAMPLE_URLS, ...SERVER_EXTRA_SAMPLE_URLS];

const DEFAULT_SAMPLE_LOOK_URLS = [
  '/seed/cyber-black-moto-jacket.webp',
  '/seed/cyber-black-belted-pleated-skirt.webp',
  '/seed/cyber-black-sheer-stockings.webp',
  '/seed/cyber-black-combat-boots.webp',
  '/seed/cyber-silver-chain-choker.webp',
  '/seed/s4-winter-15-black-merino-mockneck.webp',
  '/seed/s5-31-black-leather-belt.webp',
];

describe('sampleWearRule', () => {
  it('marks between 25% and 42% of sample garments as unworn', () => {
    const standaloneUnworn = STANDALONE_SAMPLE_URLS.filter(isSampleGarmentUnworn).length;
    const standaloneShare = standaloneUnworn / STANDALONE_SAMPLE_URLS.length;
    assert.ok(
      standaloneShare >= 0.25 && standaloneShare <= 0.42,
      `Expected standalone share in [0.25, 0.42], got ${standaloneShare.toFixed(4)} (${standaloneUnworn}/${STANDALONE_SAMPLE_URLS.length})`
    );

    const serverUnworn = SERVER_SAMPLE_URLS.filter(isSampleGarmentUnworn).length;
    const serverShare = serverUnworn / SERVER_SAMPLE_URLS.length;
    assert.ok(
      serverShare >= 0.25 && serverShare <= 0.42,
      `Expected server share in [0.25, 0.42], got ${serverShare.toFixed(4)} (${serverUnworn}/${SERVER_SAMPLE_URLS.length})`
    );
  });

  it('always marks at least three default sample look garments as unworn', () => {
    const catalogSet = new Set(STANDALONE_SAMPLE_URLS);
    assert.ok(DEFAULT_SAMPLE_LOOK_UNWORN_PATHS.length >= 3);
    for (const url of DEFAULT_SAMPLE_LOOK_UNWORN_PATHS) {
      assert.ok(catalogSet.has(url), `Default unworn path missing from catalog: ${url}`);
      assert.equal(isSampleGarmentUnworn(url), true, `Expected default unworn path: ${url}`);
    }
    const defaultLookUnwornCount = DEFAULT_SAMPLE_LOOK_URLS.filter(isSampleGarmentUnworn).length;
    assert.ok(
      defaultLookUnwornCount >= 3,
      `Expected at least 3 default look items unworn, got ${defaultLookUnwornCount}`
    );
  });

  it('returns the same deterministic result with and without origin, query, or hash', () => {
    assert.equal(isSampleGarmentUnworn(''), false);
    assert.equal(isSampleGarmentUnworn('   '), false);
    assert.equal(isSampleGarmentUnworn(null), false);
    assert.equal(isSampleGarmentUnworn(undefined), false);

    for (const url of SERVER_SAMPLE_URLS) {
      const expected = isSampleGarmentUnworn(url);
      assert.equal(isSampleGarmentUnworn(url), expected);
      assert.equal(isSampleGarmentUnworn(`https://ainvtry.com${url}?v=2&size=m`), expected);
      assert.equal(
        isSampleGarmentUnworn(`http://localhost:5173${url}?cache=bust#preview`),
        expected
      );
      assert.equal(isSampleGarmentUnworn(`//cdn.ainvtry.com${url}?t=1`), expected);
      assert.equal(isSampleGarmentUnworn(`${url}?foo=bar`), expected);
      assert.equal(isSampleGarmentUnworn(`${url}#section`), expected);
      assert.equal(isSampleGarmentUnworn(url.slice(1)), expected);
    }
  });
});
