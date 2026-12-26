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
  applyDonationSyncSnapshot,
  formatDonationEmptyMessage,
  formatDonationOutcomeMessage,
  formatDonationRefusedMessage,
  formatDonationStatusNotice,
  removeExcludedIds,
  summarizeDonationResults,
} from '../../src/utils/donationOutcome.ts';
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

describe('Donation batch outcome summarization & offline-queued messages', () => {
  const sampleA = { id: 1, name: 'Coat A', status: 'donated' } as GarmentRecord;
  const sampleB = { id: 2, name: 'Knit B', status: 'donated' } as GarmentRecord;
  const sampleC = { id: 3, name: 'Pants C', status: 'donated' } as GarmentRecord;

  it('partitions saved, queued, and failed items while preserving the first error', () => {
    assert.deepEqual(summarizeDonationResults([]), {
      saved: [],
      queued: [],
      failedIds: new Set(),
      firstError: '',
    });

    const savedOnly = summarizeDonationResults([{ status: 'saved', garment: sampleA }]);
    assert.deepEqual(savedOnly.saved, [sampleA]);
    assert.deepEqual(savedOnly.queued, []);
    assert.deepEqual([...savedOnly.failedIds], []);
    assert.equal(savedOnly.firstError, '');

    const queuedOnly = summarizeDonationResults([
      { status: 'queued', garment: sampleA },
      { status: 'queued', garment: sampleB },
    ]);
    assert.deepEqual(queuedOnly.saved, []);
    assert.deepEqual(queuedOnly.queued, [sampleA, sampleB]);
    assert.deepEqual([...queuedOnly.failedIds], []);

    const mixed = summarizeDonationResults([
      { status: 'saved', garment: sampleA },
      { status: 'failed', id: 10, error: '' },
      { status: 'queued', garment: sampleB },
      { status: 'failed', id: 11, error: '첫 번째 오류' },
      { status: 'queued', garment: sampleC },
      { status: 'failed', id: 12, error: '두 번째 오류' },
    ]);
    assert.deepEqual(
      mixed.saved.map((g) => g.id),
      [1]
    );
    assert.deepEqual(
      mixed.queued.map((g) => g.id),
      [2, 3]
    );
    assert.deepEqual([...mixed.failedIds], [10, 11, 12]);
    assert.equal(mixed.firstError, '첫 번째 오류');
  });

  it('formats saved-only, queued-only, failed-only, and mixed messages with proper English singular/plural', () => {
    assert.equal(formatDonationOutcomeMessage({ saved: 0, queued: 0, failed: 0 }, 'ko'), '');
    assert.equal(formatDonationOutcomeMessage({ saved: 0, queued: 0, failed: 0 }, 'en'), '');

    // Saved only (existing wording preserved)
    assert.equal(
      formatDonationOutcomeMessage({ saved: 2, queued: 0, failed: 0 }, 'ko'),
      '2벌을 기부 완료로 표시했어요.'
    );
    assert.equal(
      formatDonationOutcomeMessage({ saved: 1, queued: 0, failed: 0 }, 'en'),
      'Marked 1 item as donated.'
    );
    assert.equal(
      formatDonationOutcomeMessage({ saved: 3, queued: 0, failed: 0 }, 'en'),
      'Marked 3 items as donated.'
    );

    // Queued only (never claims marked/saved on server)
    for (const count of [1, 3]) {
      const koMsg = formatDonationOutcomeMessage({ saved: 0, queued: count, failed: 0 }, 'ko');
      const enMsg = formatDonationOutcomeMessage({ saved: 0, queued: count, failed: 0 }, 'en');
      const koNotice = formatDonationStatusNotice({ saved: 0, queued: count }, 'ko');
      const enNotice = formatDonationStatusNotice({ saved: 0, queued: count }, 'en');

      assert.equal(
        koMsg,
        `${count}벌은 아직 서버에 저장되지 않았어요. 연결되면 기부 완료로 저장을 다시 시도해요.`
      );
      assert.equal(
        enMsg,
        `${count} ${count === 1 ? 'item' : 'items'} not saved on the server yet. We will try to mark ${count === 1 ? 'it' : 'them'} as donated once you are back online.`
      );
      assert.equal(koNotice, koMsg);
      assert.equal(enNotice, enMsg);

      for (const text of [koMsg, enMsg, koNotice, enNotice]) {
        assert.equal(text.includes('완료로 표시했어요'), false);
        assert.equal(text.includes('Marked'), false);
        assert.equal(text.includes('will be saved'), false);
        assert.equal(text.includes('옷장에서 정리되었고'), false);
        assert.equal(text.includes('Removed from your active closet'), false);
      }
    }

    // Failed only (existing wording preserved)
    assert.equal(
      formatDonationOutcomeMessage({ saved: 0, queued: 0, failed: 2 }, 'ko'),
      '기부 상태를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'
    );
    assert.equal(
      formatDonationOutcomeMessage({ saved: 0, queued: 0, failed: 2 }, 'en'),
      'Could not update donation status. Please try again.'
    );

    // Saved + failed (existing wording preserved)
    assert.equal(
      formatDonationOutcomeMessage({ saved: 2, queued: 0, failed: 1 }, 'ko'),
      '2벌은 완료했고 1벌은 저장하지 못했어요. 다시 시도해 주세요.'
    );
    assert.equal(
      formatDonationOutcomeMessage({ saved: 1, queued: 0, failed: 2 }, 'en'),
      'Updated 1 item, but 2 could not be saved. Please try again.'
    );

    // Mixed saved + queued
    assert.equal(
      formatDonationOutcomeMessage({ saved: 1, queued: 2, failed: 0 }, 'ko'),
      '1벌을 기부 완료로 표시했어요. 2벌은 아직 서버에 저장되지 않았어요. 연결되면 기부 완료로 저장을 다시 시도해요.'
    );
    assert.equal(
      formatDonationOutcomeMessage({ saved: 1, queued: 2, failed: 0 }, 'en'),
      'Marked 1 item as donated. 2 items not saved on the server yet. We will try to mark them as donated once you are back online.'
    );

    // Mixed queued + failed
    assert.equal(
      formatDonationOutcomeMessage({ saved: 0, queued: 1, failed: 2 }, 'ko'),
      '1벌은 아직 서버에 저장되지 않았어요. 연결되면 기부 완료로 저장을 다시 시도해요. 2벌은 저장하지 못했어요. 다시 시도해 주세요.'
    );
    assert.equal(
      formatDonationOutcomeMessage({ saved: 0, queued: 1, failed: 2 }, 'en'),
      '1 item not saved on the server yet. We will try to mark it as donated once you are back online. 2 items could not be saved. Please try again.'
    );

    // Mixed saved + queued + failed
    assert.equal(
      formatDonationOutcomeMessage({ saved: 2, queued: 1, failed: 1 }, 'ko'),
      '2벌을 기부 완료로 표시했어요. 1벌은 아직 서버에 저장되지 않았어요. 연결되면 기부 완료로 저장을 다시 시도해요. 1벌은 저장하지 못했어요. 다시 시도해 주세요.'
    );
    assert.equal(
      formatDonationOutcomeMessage({ saved: 2, queued: 1, failed: 1 }, 'en'),
      'Marked 2 items as donated. 1 item not saved on the server yet. We will try to mark it as donated once you are back online. 1 item could not be saved. Please try again.'
    );
  });

  it('keeps saved and queued counts as separate sentences in the status notice', () => {
    assert.equal(formatDonationStatusNotice({ saved: 0, queued: 0 }, 'ko'), '');
    assert.equal(formatDonationStatusNotice({ saved: 0, queued: 0 }, 'en'), '');

    assert.equal(
      formatDonationStatusNotice({ saved: 2, queued: 0 }, 'ko'),
      '2벌을 기부 완료로 표시했어요. 옷장에서 정리되었고 기록에는 남아 있어요.'
    );
    assert.equal(
      formatDonationStatusNotice({ saved: 1, queued: 0 }, 'en'),
      'Marked 1 item as donated. Removed from your active closet and kept in history.'
    );
    assert.equal(
      formatDonationStatusNotice({ saved: 2, queued: 1 }, 'ko'),
      '2벌을 기부 완료로 표시했어요. 옷장에서 정리되었고 기록에는 남아 있어요. 1벌은 아직 서버에 저장되지 않았어요. 연결되면 기부 완료로 저장을 다시 시도해요.'
    );
    assert.equal(
      formatDonationStatusNotice({ saved: 2, queued: 1 }, 'en'),
      'Marked 2 items as donated. Removed from your active closet and kept in history. 1 item not saved on the server yet. We will try to mark it as donated once you are back online.'
    );

    const donateSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ResaleDonateTab.tsx'),
      'utf8'
    );
    assert.match(donateSrc, /data-donate-status-notice="true"/);
    assert.match(donateSrc, /data-donate-queued-count=\{sessionQueuedCount\}/);
    assert.match(donateSrc, /res\?\.offlineQueued === true \? 'queued' : 'saved'/);
    assert.match(donateSrc, /onGarmentsUpdated\?\.\(updated\)/);
    assert.match(donateSrc, /return subscribeOfflineSync\(/);
    assert.match(donateSrc, /applyDonationSyncSnapshot\(/);
    assert.match(donateSrc, /formatDonationRefusedMessage\(/);
    assert.equal(donateSrc.includes('will be saved as donated'), false);
  });

  it('reconciles queued donations from offline sync events without claiming saved on partial or refused flushes', () => {
    assert.equal(
      formatDonationRefusedMessage('ko'),
      '연결된 뒤 저장되지 않은 변경이 있어요. 옷장에서 기부 상태를 확인하고 다시 시도해 주세요.'
    );
    assert.equal(
      formatDonationRefusedMessage('en'),
      'Some changes were refused after reconnecting. Check the donation status in your closet and try again.'
    );

    // No queued donations in this tab -> never claims saved, still tracks deadLettered
    assert.deepEqual(
      applyDonationSyncSnapshot({ queued: 0, sawDeadLetter: false }, { queuedCount: 0, flushed: 2 }),
      { status: 'none', queued: 0, savedDelta: 0, sawDeadLetter: false, unconfirmed: false }
    );
    assert.deepEqual(
      applyDonationSyncSnapshot(
        { queued: 0, sawDeadLetter: false },
        { queuedCount: 0, flushed: 0, deadLettered: 1 }
      ),
      { status: 'none', queued: 0, savedDelta: 0, sawDeadLetter: true, unconfirmed: false }
    );

    // Partial flush or omitted flush report -> stay waiting
    assert.deepEqual(
      applyDonationSyncSnapshot({ queued: 2, sawDeadLetter: false }, { queuedCount: 1, flushed: 1 }),
      { status: 'none', queued: 2, savedDelta: 0, sawDeadLetter: false, unconfirmed: false }
    );
    assert.deepEqual(
      applyDonationSyncSnapshot({ queued: 2, sawDeadLetter: false }, { queuedCount: 0 }),
      { status: 'none', queued: 2, savedDelta: 0, sawDeadLetter: false, unconfirmed: false }
    );
    assert.deepEqual(
      applyDonationSyncSnapshot(
        { queued: 2, sawDeadLetter: false },
        { queuedCount: Number.NaN, flushed: 2 }
      ),
      { status: 'none', queued: 2, savedDelta: 0, sawDeadLetter: false, unconfirmed: false }
    );

    // Empty queue with flushed < queued -> unconfirmed, never claims saved
    assert.deepEqual(
      applyDonationSyncSnapshot({ queued: 2, sawDeadLetter: false }, { queuedCount: 0, flushed: 0 }),
      { status: 'unconfirmed', queued: 2, savedDelta: 0, sawDeadLetter: false, unconfirmed: true }
    );
    assert.deepEqual(
      applyDonationSyncSnapshot({ queued: 2, sawDeadLetter: false }, { queuedCount: 0, flushed: 1 }),
      { status: 'unconfirmed', queued: 2, savedDelta: 0, sawDeadLetter: false, unconfirmed: true }
    );
    assert.equal(
      formatDonationStatusNotice({ saved: 0, queued: 2, unconfirmed: true }, 'ko'),
      '저장됐는지 아직 확인하지 못했어요. 옷장에서 확인해 주세요.'
    );
    assert.equal(
      formatDonationStatusNotice({ saved: 0, queued: 2, unconfirmed: true }, 'en'),
      'Not confirmed yet. Check in your closet.'
    );
    assert.equal(
      formatDonationStatusNotice({ saved: 1, queued: 2, unconfirmed: true }, 'ko'),
      '1벌을 기부 완료로 표시했어요. 옷장에서 정리되었고 기록에는 남아 있어요. 저장됐는지 아직 확인하지 못했어요. 옷장에서 확인해 주세요.'
    );
    assert.equal(
      formatDonationStatusNotice({ saved: 1, queued: 2, unconfirmed: true }, 'en'),
      'Marked 1 item as donated. Removed from your active closet and kept in history. Not confirmed yet. Check in your closet.'
    );

    // Clean drain with flushed >= queued -> count queued donations as saved
    assert.deepEqual(
      applyDonationSyncSnapshot({ queued: 2, sawDeadLetter: false }, { queuedCount: 0, flushed: 2 }),
      { status: 'saved', queued: 0, savedDelta: 2, sawDeadLetter: false, unconfirmed: false }
    );
    assert.deepEqual(
      applyDonationSyncSnapshot({ queued: 2, sawDeadLetter: false }, { queuedCount: 0, flushed: 3 }),
      { status: 'saved', queued: 0, savedDelta: 2, sawDeadLetter: false, unconfirmed: false }
    );

    // Refused during partial flush -> stop waiting and report refused
    const refused = applyDonationSyncSnapshot(
      { queued: 2, sawDeadLetter: false },
      { queuedCount: 1, flushed: 0, deadLettered: 1 }
    );
    assert.deepEqual(refused, {
      status: 'refused',
      queued: 0,
      savedDelta: 0,
      sawDeadLetter: true,
      unconfirmed: false,
    });

    // Mixed success + refusal in one event -> still refused, never saved
    assert.deepEqual(
      applyDonationSyncSnapshot(
        { queued: 2, sawDeadLetter: false },
        { queuedCount: 0, flushed: 1, deadLettered: 1 }
      ),
      { status: 'refused', queued: 0, savedDelta: 0, sawDeadLetter: true, unconfirmed: false }
    );

    // Subsequent clean drain after a refusal -> never claim saved
    assert.deepEqual(
      applyDonationSyncSnapshot(
        { queued: refused.queued, sawDeadLetter: refused.sawDeadLetter },
        { queuedCount: 0, flushed: 2, deadLettered: 0 }
      ),
      { status: 'none', queued: 0, savedDelta: 0, sawDeadLetter: true, unconfirmed: false }
    );
    assert.deepEqual(
      applyDonationSyncSnapshot(
        { queued: 2, sawDeadLetter: true },
        { queuedCount: 0, flushed: 2, deadLettered: 0 }
      ),
      { status: 'none', queued: 2, savedDelta: 0, sawDeadLetter: true, unconfirmed: false }
    );
    assert.deepEqual(
      applyDonationSyncSnapshot(
        { queued: 2, sawDeadLetter: true, unconfirmed: true },
        { queuedCount: 0, flushed: 2, deadLettered: 0 }
      ),
      { status: 'none', queued: 2, savedDelta: 0, sawDeadLetter: true, unconfirmed: true }
    );
  });

  it('releases refused queued ids from excludedIds and switches empty-list wording after refusal or unconfirmed sync', () => {
    const excluded = new Set([1, 2, 3]);
    const afterRelease = removeExcludedIds(excluded, [2, 3]);
    assert.deepEqual([...afterRelease], [1]);
    assert.deepEqual([...excluded], [1, 2, 3]);

    // Saved A + refused B -> never says all picked items are marked as donated
    const refusedKo = formatDonationEmptyMessage(
      { saved: 1, queued: 0, hasRefused: true, unconfirmed: false },
      'ko'
    );
    const refusedEn = formatDonationEmptyMessage(
      { saved: 1, queued: 0, hasRefused: true, unconfirmed: false },
      'en'
    );
    assert.equal(refusedKo, '저장되지 않은 옷이 있어요. 옷장을 새로 열어 기부 상태를 확인해 주세요.');
    assert.equal(
      refusedEn,
      'Some items were not saved. Reopen your closet and check their donation status.'
    );
    assert.equal(refusedKo.includes('모두 기부 완료로 표시했어요'), false);
    assert.equal(refusedEn.includes('All picked items are marked as donated'), false);

    // Unconfirmed empty list wording
    assert.equal(
      formatDonationEmptyMessage({ saved: 0, queued: 2, unconfirmed: true }, 'ko'),
      '저장됐는지 아직 확인하지 못했어요. 옷장에서 확인해 주세요.'
    );
    assert.equal(
      formatDonationEmptyMessage({ saved: 0, queued: 2, unconfirmed: true }, 'en'),
      'Not confirmed yet. Check in your closet.'
    );
    assert.equal(
      formatDonationEmptyMessage({ saved: 1, queued: 2, unconfirmed: true }, 'ko'),
      '일부는 기부 완료로 표시했고, 나머지는 저장됐는지 아직 확인하지 못했어요. 옷장에서 확인해 주세요.'
    );
    assert.equal(
      formatDonationEmptyMessage({ saved: 1, queued: 2, unconfirmed: true }, 'en'),
      'Some items are marked as donated. Not confirmed yet for the rest. Check in your closet.'
    );

    // Saved only (no refusal) keeps existing empty-list wording
    assert.equal(
      formatDonationEmptyMessage({ saved: 2, queued: 0, hasRefused: false }, 'ko'),
      '선택한 옷을 모두 기부 완료로 표시했어요. 지난 착용 기록에서는 계속 볼 수 있어요.'
    );
    assert.equal(
      formatDonationEmptyMessage({ saved: 2, queued: 0, hasRefused: false }, 'en'),
      'All picked items are marked as donated. You can still see them in your wear history.'
    );
    // Queued only keeps singular/plural retry wording
    assert.equal(
      formatDonationEmptyMessage({ saved: 0, queued: 1 }, 'en'),
      'The picked item is not saved on the server yet. We will try to mark it as donated once you are back online.'
    );
    assert.equal(
      formatDonationEmptyMessage({ saved: 0, queued: 2 }, 'en'),
      'Picked items are not saved on the server yet. We will try to mark them as donated once you are back online.'
    );
    // Nothing donated yet
    assert.equal(
      formatDonationEmptyMessage({ saved: 0, queued: 0 }, 'ko'),
      '기부할 수 있는 보유 의류가 없어요.'
    );

    const donateSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ResaleDonateTab.tsx'),
      'utf8'
    );
    assert.match(donateSrc, /removeExcludedIds\(prev, refusedIds\)/);
    assert.match(donateSrc, /setHasRefusedSync\(true\)/);
    assert.match(donateSrc, /formatDonationEmptyMessage\(/);
    assert.match(donateSrc, /decision\.status === 'unconfirmed'/);
  });
});
