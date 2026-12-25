import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';
import {
  buildCalendarGarmentMap,
  buildCalendarPickerGarments,
} from '../../src/components/calendar/calendarHelpers.js';
import { DONATION_PARTNERS } from '../../src/shared/donationPartners.js';
import {
  GARMENT_STATUSES,
  INACTIVE_CLOSET_STATUSES,
  filterActiveClosetGarments,
  isActiveClosetGarment,
  isDonatedGarment,
  normalizeGarmentStatus,
} from '../../src/shared/garmentStatus.js';
import {
  STANDALONE_SAMPLE_GARMENTS,
  handleStandaloneApiFallback,
} from '../../src/utils/standaloneFallback.ts';

const ROOT = path.resolve(process.cwd());

async function withMockLocalStorage<T>(fn: () => Promise<T>): Promise<T> {
  const store = new Map<string, string>();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
    },
    configurable: true,
    writable: true,
  });
  try {
    return await fn();
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
  }
}

describe('Donation partners catalog shape & safety contracts', () => {
  it('contains exactly 아름다운가게 and 굿윌스토어 with HTTPS official URLs and exact descriptions', () => {
    assert.equal(Object.isFrozen(DONATION_PARTNERS), true);
    assert.equal(DONATION_PARTNERS.length, 2);

    const [beautifulStore, goodwill] = DONATION_PARTNERS;
    assert.deepEqual(beautifulStore, {
      id: 'beautiful_store',
      name_ko: '아름다운가게',
      name_en: 'Beautiful Store',
      url: 'https://giveus.beautifulstore.org/',
      description_ko: '의류·잡화 기증, 판매 수익으로 나눔',
      description_en: 'Clothing donations, proceeds fund charity',
    });
    assert.deepEqual(goodwill, {
      id: 'goodwill_store_korea',
      name_ko: '굿윌스토어',
      name_en: 'Goodwill Store Korea',
      url: 'https://www.goodwillstore.org/donation/donate_items.php',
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
    assert.equal(normalizeGarmentStatus(undefined), null);
    assert.equal(normalizeGarmentStatus(['sold']), null);
    assert.equal(normalizeGarmentStatus(['donated']), null);
    assert.equal(normalizeGarmentStatus([]), null);
    assert.equal(normalizeGarmentStatus(123), null);
    assert.equal(normalizeGarmentStatus(true), null);
    assert.equal(normalizeGarmentStatus({ toString: () => 'donated' }), null);
    assert.equal(isDonatedGarment({ status: ['donated'] }), false);
    assert.equal(isActiveClosetGarment({ status: ['sold'] }), true);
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

  it('resolves donated garments referenced in historical calendar entries without exposing them for new picks', () => {
    const activeKnit = { id: 10, name: 'Active Knit', status: 'active' };
    const activeSlacks = { id: 11, name: 'Active Slacks', status: 'active' };
    const donatedCoat = { id: 42, name: 'Donated Coat', status: 'donated' };
    const archivedJacket = { id: 43, name: 'Archived Jacket', status: 'archived' };

    const historicalEntry = {
      id: 900,
      item_ids: [42, 10],
      items: [donatedCoat, activeKnit],
    };
    const savedOutfit = {
      id: 500,
      item_ids: [43, 10],
      items: [archivedJacket, activeKnit],
    };

    const garmentMap = buildCalendarGarmentMap({
      garments: [activeKnit, activeSlacks],
      logs: [historicalEntry],
      outfits: [savedOutfit],
      baseMap: new Map([[10, activeKnit]]),
    });

    assert.equal(garmentMap.get(42)?.name, 'Donated Coat');
    assert.equal(garmentMap.get(43)?.name, 'Archived Jacket');
    assert.equal(garmentMap.get(10)?.name, 'Active Knit');

    const editingPicker = buildCalendarPickerGarments({
      garments: [activeKnit, activeSlacks],
      activeEntry: historicalEntry,
      selectedItemIds: [42, 10],
      outfits: [savedOutfit],
      garmentMap,
    });
    assert.deepEqual(
      editingPicker.map((g) => g.id),
      [10, 11, 42]
    );

    const afterUncheckingDonated = buildCalendarPickerGarments({
      garments: [activeKnit, activeSlacks],
      activeEntry: historicalEntry,
      selectedItemIds: [10],
      outfits: [savedOutfit],
      garmentMap,
    });
    assert.deepEqual(
      afterUncheckingDonated.map((g) => g.id),
      [10, 11, 42]
    );

    const newEntryPicker = buildCalendarPickerGarments({
      garments: [activeKnit, activeSlacks],
      activeEntry: null,
      selectedItemIds: [10],
      outfits: [savedOutfit],
      garmentMap,
    });
    assert.deepEqual(
      newEntryPicker.map((g) => g.id),
      [10, 11]
    );

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    const calendarSrc = fs.readFileSync(path.join(ROOT, 'src/components/CalendarView.jsx'), 'utf8');
    const drawerSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/calendar/CalendarSlideOverDrawer.jsx'),
      'utf8'
    );
    assert.match(appSrc, /<CalendarView[\s\S]*?garments=\{garments\}/);
    assert.match(calendarSrc, /buildCalendarGarmentMap/);
    assert.match(calendarSrc, /<TravelPackingSheet[\s\S]*?garments=\{activeGarments\}/);
    assert.match(drawerSrc, /buildCalendarGarmentMap/);
    assert.match(drawerSrc, /buildCalendarPickerGarments/);
  });
});

describe('Standalone fallback garment PATCH persistence, status validation & active analytics', () => {
  it('applies and persists all garment fields plus status on PATCH and rejects malformed status payloads', async () => {
    await withMockLocalStorage(async () => {
      const createdRes = (await handleStandaloneApiFallback('/garments', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: 'closet_patch_test',
          name: '원래 니트',
          category: 'top',
          subcategory: 'knit',
          brand: 'OldBrand',
          price: 100000,
          wear_count: 1,
        }),
      })) as { garment: GarmentRecord };

      const patchedRes = (await handleStandaloneApiFallback(`/garments/${createdRes.garment.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: '수정된 캐시미어 니트',
          brand: 'NewBrand',
          price: 240000,
          wear_count: 4,
          is_favorite: true,
          size: 'L',
          memo: '드라이클리닝 권장',
        }),
      })) as { garment: GarmentRecord };

      assert.equal(patchedRes.garment.name, '수정된 캐시미어 니트');
      assert.equal(patchedRes.garment.brand, 'NewBrand');
      assert.equal(patchedRes.garment.price, 240000);
      assert.equal(patchedRes.garment.wear_count, 4);
      assert.equal(patchedRes.garment.cpw, 60000);
      assert.equal(patchedRes.garment.is_favorite, true);
      assert.equal(patchedRes.garment.size, 'L');
      assert.equal(patchedRes.garment.memo, '드라이클리닝 권장');
      assert.equal(patchedRes.garment.status, 'active');

      const fetched = (await handleStandaloneApiFallback('/garments?closet=closet_patch_test')) as {
        garments: GarmentRecord[];
      };
      assert.equal(fetched.garments.length, 1);
      assert.equal(fetched.garments[0].name, '수정된 캐시미어 니트');
      assert.equal(fetched.garments[0].price, 240000);
      assert.equal(fetched.garments[0].is_favorite, true);

      await assert.rejects(
        () =>
          handleStandaloneApiFallback(`/garments/${createdRes.garment.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: ['sold'] }),
          }),
        (err: unknown) => {
          const httpErr = err as { status?: number; code?: string };
          return httpErr?.status === 400 && httpErr?.code === 'INVALID_GARMENT_STATUS';
        }
      );

      for (const invalidStatus of ['', '   ', 'not_a_real_status', ['sold'], null]) {
        await assert.rejects(
          () =>
            handleStandaloneApiFallback('/garments', {
              method: 'POST',
              body: JSON.stringify({
                closet_owner: 'closet_patch_test',
                name: '잘못된 생성 상태',
                status: invalidStatus,
              }),
            }),
          (err: unknown) => {
            const httpErr = err as { status?: number; code?: string };
            return httpErr?.status === 400 && httpErr?.code === 'INVALID_GARMENT_STATUS';
          }
        );
      }

      await assert.rejects(
        () =>
          handleStandaloneApiFallback('/garments/999999999', {
            method: 'PATCH',
            body: JSON.stringify({ status: 'donated' }),
          }),
        (err: unknown) => (err as { status?: number })?.status === 404
      );
    });
  });

  it('persists sample garment donations across fetches without resurrection or duplication', async () => {
    await withMockLocalStorage(async () => {
      const sampleTarget = STANDALONE_SAMPLE_GARMENTS[0];
      const beforeList = (await handleStandaloneApiFallback('/garments?closet=sample')) as {
        garments: GarmentRecord[];
      };
      assert.equal(
        beforeList.garments.some((g) => Number(g.id) === Number(sampleTarget.id)),
        true
      );

      const donatedRes = (await handleStandaloneApiFallback(`/garments/${sampleTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: '기부 처리 자켓', price: 777000, status: 'donated' }),
      })) as { garment: GarmentRecord };
      assert.equal(donatedRes.garment.status, 'donated');
      assert.equal(donatedRes.garment.name, '기부 처리 자켓');
      assert.equal(donatedRes.garment.price, 777000);

      const afterActive = (await handleStandaloneApiFallback('/garments?closet=sample')) as {
        garments: GarmentRecord[];
      };
      assert.equal(afterActive.garments.length, beforeList.garments.length - 1);
      assert.equal(
        afterActive.garments.some((g) => Number(g.id) === Number(sampleTarget.id)),
        false
      );

      const afterDonated = (await handleStandaloneApiFallback(
        '/garments?closet=sample&status=donated'
      )) as { garments: GarmentRecord[] };
      assert.deepEqual(
        afterDonated.garments.map((g) => Number(g.id)),
        [Number(sampleTarget.id)]
      );
      assert.equal(afterDonated.garments[0].name, '기부 처리 자켓');

      const afterAll = (await handleStandaloneApiFallback('/garments?closet=sample&status=all')) as {
        garments: GarmentRecord[];
      };
      const matchingInAll = afterAll.garments.filter((g) => Number(g.id) === Number(sampleTarget.id));
      assert.equal(matchingInAll.length, 1);
      assert.equal(matchingInAll[0].status, 'donated');
    });
  });

  it('excludes donated, sold, and archived garments from standalone analytics and throws 400 on invalid status queries', async () => {
    await withMockLocalStorage(async () => {
      const sampleTarget = STANDALONE_SAMPLE_GARMENTS[0];
      const beforeSampleAnalytics = (await handleStandaloneApiFallback('/analytics?closet=sample')) as {
        totalItems: number;
        totalValue: number;
        totalWears: number;
        cpwRanking: Array<{ id: number }>;
      };

      await handleStandaloneApiFallback(`/garments/${sampleTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'donated' }),
      });

      const afterSampleAnalytics = (await handleStandaloneApiFallback('/analytics?closet=sample')) as {
        totalItems: number;
        totalValue: number;
        totalWears: number;
        cpwRanking: Array<{ id: number }>;
      };
      assert.equal(afterSampleAnalytics.totalItems, beforeSampleAnalytics.totalItems - 1);
      assert.equal(afterSampleAnalytics.totalValue, beforeSampleAnalytics.totalValue - sampleTarget.price);
      assert.equal(
        afterSampleAnalytics.totalWears,
        beforeSampleAnalytics.totalWears - sampleTarget.wear_count
      );
      assert.equal(
        afterSampleAnalytics.cpwRanking.some((g) => Number(g.id) === Number(sampleTarget.id)),
        false
      );

      for (const [name, status, price, wearCount] of [
        ['Active Item', 'active', 100000, 2],
        ['Donated Item', 'donated', 400000, 8],
        ['Sold Item', 'sold', 300000, 10],
        ['Archived Item', 'archived', 200000, 5],
      ] as const) {
        await handleStandaloneApiFallback('/garments', {
          method: 'POST',
          body: JSON.stringify({
            closet_owner: 'closet_analytics_test',
            name,
            category: 'top',
            status,
            price,
            wear_count: wearCount,
          }),
        });
      }

      const customAnalytics = (await handleStandaloneApiFallback(
        '/analytics?closet=closet_analytics_test'
      )) as {
        totalItems: number;
        totalValue: number;
        totalWears: number;
        cpwRanking: Array<{ name: string }>;
      };
      assert.equal(customAnalytics.totalItems, 1);
      assert.equal(customAnalytics.totalValue, 100000);
      assert.equal(customAnalytics.totalWears, 2);
      assert.deepEqual(
        customAnalytics.cpwRanking.map((g) => g.name),
        ['Active Item']
      );

      await assert.rejects(
        () => handleStandaloneApiFallback('/garments?closet=sample&status=not_a_real_status'),
        (err: unknown) => {
          const httpErr = err as { status?: number; code?: string };
          return httpErr?.status === 400 && httpErr?.code === 'INVALID_GARMENT_STATUS';
        }
      );
      await assert.rejects(
        () => handleStandaloneApiFallback('/garments?closet=sample&status=active&status=donated'),
        (err: unknown) => {
          const httpErr = err as { status?: number; code?: string };
          return httpErr?.status === 400 && httpErr?.code === 'INVALID_GARMENT_STATUS';
        }
      );
    });
  });
});
