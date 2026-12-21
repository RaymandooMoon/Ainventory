import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DONATION_PARTNERS } from '../../src/shared/donationPartners.js';
import {
  GARMENT_STATUSES,
  INACTIVE_CLOSET_STATUSES,
  filterActiveClosetGarments,
  isActiveClosetGarment,
  isDonatedGarment,
  normalizeGarmentStatus,
} from '../../src/shared/garmentStatus.js';

const ROOT = path.resolve(process.cwd());

describe('Donation partners catalog shape & safety contracts', () => {
  it('contains exactly 아름다운가게 and 굿윌스토어 with HTTPS official URLs and exact descriptions', () => {
    assert.equal(Object.isFrozen(DONATION_PARTNERS), true);
    assert.equal(DONATION_PARTNERS.length, 2);

    const [beautifulStore, goodwill] = DONATION_PARTNERS;
    assert.deepEqual(beautifulStore, {
      id: 'beautiful_store',
      name_ko: '아름다운가게',
      name_en: 'Beautiful Store',
      url: 'https://www.beautifulstore.org',
      description_ko: '의류·잡화 기증, 판매 수익으로 나눔',
      description_en: 'Clothing donations, proceeds fund charity',
    });
    assert.deepEqual(goodwill, {
      id: 'goodwill_store_korea',
      name_ko: '굿윌스토어',
      name_en: 'Goodwill Store Korea',
      url: 'https://www.goodwillstore.org',
      description_ko: '기증품 판매로 장애인 일자리',
      description_en: 'Donations create jobs for people with disabilities',
    });

    for (const org of DONATION_PARTNERS) {
      assert.equal(Object.isFrozen(org), true);
      const parsed = new URL(org.url);
      assert.equal(parsed.protocol, 'https:');
      assert.ok(org.name_ko.length > 0 && org.name_en.length > 0);
      assert.ok(org.description_ko.length > 0 && org.description_en.length > 0);

      const combinedCopy = `${org.name_ko} ${org.name_en} ${org.description_ko} ${org.description_en}`;
      assert.doesNotMatch(
        combinedCopy,
        /영수증|세액공제|방문수거|수거|제휴|파트너|tax receipt|deduction|pickup|partner/i
      );
    }
  });
});

describe('Donated garment status normalization & active closet filtering', () => {
  it('normalizes supported statuses including donated and rejects invalid values', () => {
    assert.deepEqual([...GARMENT_STATUSES], ['active', 'donated', 'sold', 'archived', 'wishlist']);
    assert.deepEqual([...INACTIVE_CLOSET_STATUSES], ['donated', 'sold', 'archived']);

    assert.equal(normalizeGarmentStatus('donated'), 'donated');
    assert.equal(normalizeGarmentStatus(' DONATED '), 'donated');
    assert.equal(normalizeGarmentStatus('active'), 'active');
    assert.equal(normalizeGarmentStatus('sold'), 'sold');
    assert.equal(normalizeGarmentStatus('archived'), 'archived');
    assert.equal(normalizeGarmentStatus('wishlist'), 'wishlist');
    assert.equal(normalizeGarmentStatus('unknown'), null);
    assert.equal(normalizeGarmentStatus(''), null);
    assert.equal(normalizeGarmentStatus(null), null);
  });

  it('excludes donated, sold, and archived garments from active closet without mutating input', () => {
    const garments = [
      { id: 1, name: 'Active Trench', status: 'active' },
      { id: 2, name: 'Donated Knit', status: 'donated' },
      { id: 3, name: 'Sold Blazer', status: 'sold' },
      { id: 4, name: 'Archived Coat', status: 'archived' },
      { id: 5, name: 'Legacy Default Shirt' },
    ];

    const active = filterActiveClosetGarments(garments);
    assert.deepEqual(
      active.map((g) => g.id),
      [1, 5]
    );
    assert.equal(garments.length, 5);
    assert.equal(isActiveClosetGarment(garments[0]), true);
    assert.equal(isActiveClosetGarment(garments[1]), false);
    assert.equal(isActiveClosetGarment(garments[4]), true);
    assert.equal(isDonatedGarment(garments[1]), true);
    assert.equal(isDonatedGarment(garments[0]), false);
    assert.deepEqual(filterActiveClosetGarments(null), []);
  });

  it('wires the Donate tab inside ResaleListingKitModal with noopener links and clean copy', () => {
    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ResaleListingKitModal.tsx'),
      'utf8'
    );
    const donateSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ResaleDonateTab.tsx'),
      'utf8'
    );

    assert.match(modalSrc, /data-resale-tab="donate"/);
    assert.match(modalSrc, /<ResaleDonateTab/);
    assert.match(donateSrc, /DONATION_PARTNERS/);
    assert.match(donateSrc, /rel="noopener noreferrer"/);
    assert.match(donateSrc, /target="_blank"/);
    assert.match(donateSrc, /status:\s*'donated'/);
    assert.match(donateSrc, /기부 완료로 표시/);
    assert.doesNotMatch(donateSrc, /영수증|세액공제|방문수거|제휴|tax receipt|pickup|partnership/i);
    assert.doesNotMatch(donateSrc, /누끼|모달|원천 차단|파편화된|혁신적|압도적|effortlessly|seamless|leverage/i);
  });
});
