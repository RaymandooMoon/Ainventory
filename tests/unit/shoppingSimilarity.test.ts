import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildShoppingDecisionA2uiSurface } from '../../server/a2uiDecisionBuilder.js';
import { analyzeShoppingCandidate } from '../../server/engine.js';
import { buildStoreQuickCheckA2uiMessages } from '../../src/services/a2uiDecisionSurfaces.ts';
import { decideShoppingVerdict, scoreOwnedItem } from '../../src/shared/shoppingSimilarity.js';
import { writeCachedResponse } from '../../src/utils/offlineSync.ts';
import { handleStandaloneApiFallback } from '../../src/utils/standaloneFallback.ts';

interface OfflineShoppingAnalysis {
  verdict?: string;
  confidenceLabel?: string;
  headline?: string;
  summary?: string;
  similarCount?: number;
  maxSimilarity?: number;
  uncomparedCount?: number;
  comparedCount?: number;
  similarItems?: unknown[];
  closestOtherItems?: unknown[];
  compatibleCount?: number;
  pairingOutfits?: unknown[];
  partnerInsight?: string | null;
}

describe('shoppingSimilarity shared scoring and offline parity', () => {
  it('scores unknown subcategory with same black hex >= 68', () => {
    const res = scoreOwnedItem(
      { subcategory: '', color_name: '블랙', color_hex: '#1D1D1F' },
      { subcategory: 'knit', color_name: '블랙', color_hex: '#1D1D1F' }
    );
    assert.equal(res.subcategoryKnown, false);
    assert.equal(res.colorCompared, true);
    assert.ok(res.similarity >= 68);
  });

  it('scores different known subcategories with same color as 67', () => {
    const res = scoreOwnedItem(
      { subcategory: 'knit', color_name: '블랙', color_hex: '#1D1D1F' },
      { subcategory: 'shirt', color_name: '블랙', color_hex: '#1D1D1F' }
    );
    assert.equal(res.subcategoryKnown, true);
    assert.equal(res.colorCompared, true);
    assert.equal(res.similarity, 67);
  });

  it('scores same subcategory and same color as 98', () => {
    const res = scoreOwnedItem(
      { subcategory: 'knit', color_name: '블랙', color_hex: '#1D1D1F' },
      { subcategory: 'knit', color_name: '블랙', color_hex: '#1D1D1F' }
    );
    assert.equal(res.subcategoryKnown, true);
    assert.equal(res.colorCompared, true);
    assert.equal(res.similarity, 98);
  });

  it('scores 0 when neither subcategory nor color is known', () => {
    const res = scoreOwnedItem(
      { subcategory: '', color_name: '', color_hex: '' },
      { subcategory: '', color_name: '', color_hex: '' }
    );
    assert.equal(res.subcategoryKnown, false);
    assert.equal(res.colorCompared, false);
    assert.equal(res.similarity, 0);
  });

  it('matches analyzeShoppingCandidate and handleStandaloneApiFallback for the same cached closet', async () => {
    const closetKey = 'closet_sim_parity_test';
    const closet = [
      {
        id: 1,
        closet_owner: closetKey,
        name: '블랙 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '블랙',
        color_hex: '#1D1D1F',
        price: 90000,
        wear_count: 2,
        status: 'active',
      },
      {
        id: 2,
        closet_owner: closetKey,
        name: '블랙 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '블랙',
        color_hex: '#1D1D1F',
        price: 80000,
        wear_count: 4,
        status: 'active',
      },
      {
        id: 3,
        closet_owner: closetKey,
        name: '차콜 슬랙스',
        category: 'bottom',
        subcategory: 'slacks',
        color_name: '차콜',
        color_hex: '#373A40',
        price: 110000,
        wear_count: 6,
        status: 'active',
      },
    ];
    await writeCachedResponse(`/garments?closet=${encodeURIComponent(closetKey)}`, {
      garments: closet,
    });

    const candidate = {
      closet_owner: closetKey,
      name: '매장 블랙 상의',
      candidate_name: '매장 블랙 상의',
      category: 'top',
      subcategory: '',
      color_name: '블랙',
      color_hex: '#1D1D1F',
      price: 75000,
    };

    const serverRes = analyzeShoppingCandidate(candidate, closet, []);
    const offlineRes = (await handleStandaloneApiFallback('/shopping/analyze', {
      method: 'POST',
      body: JSON.stringify(candidate),
    })) as { analysis?: OfflineShoppingAnalysis };

    assert.equal(offlineRes.analysis?.verdict, serverRes.verdict);
    assert.equal(offlineRes.analysis?.similarCount, serverRes.similarCount);
    assert.equal(offlineRes.analysis?.maxSimilarity, serverRes.maxSimilarity);
    assert.equal(serverRes.uncomparedCount, 0);
    assert.equal(serverRes.comparedCount, 2);
    assert.equal(offlineRes.analysis?.uncomparedCount, 0);
    assert.equal(offlineRes.analysis?.comparedCount, 2);
  });

  it('returns unknown offline when a personal closet was never cached, even with device-only items', async () => {
    const unreadKey = 'closet_never_read_test';
    const res = (await handleStandaloneApiFallback('/shopping/analyze', {
      method: 'POST',
      body: JSON.stringify({
        closet_owner: unreadKey,
        candidate_name: '블랙 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '블랙',
        color_hex: '#1D1D1F',
      }),
    })) as { analysis?: OfflineShoppingAnalysis };

    assert.equal(res.analysis?.verdict, 'unknown');
    assert.equal(res.analysis?.confidenceLabel, '비교하지 못함');
    assert.equal(res.analysis?.headline, '옷장을 읽지 못해 비교하지 못했습니다');
    assert.equal(res.analysis?.summary, '인터넷에 연결된 뒤 다시 확인해 주세요.');
    assert.equal(res.analysis?.similarCount, 0);
    assert.equal(res.analysis?.maxSimilarity, 0);
    assert.equal(res.analysis?.uncomparedCount, 0);
    assert.equal(res.analysis?.comparedCount, 0);
    assert.deepEqual(res.analysis?.similarItems, []);
    assert.deepEqual(res.analysis?.closestOtherItems, []);
    assert.equal(res.analysis?.compatibleCount, 0);
    assert.deepEqual(res.analysis?.pairingOutfits, []);
    assert.equal(res.analysis?.partnerInsight, null);

    const partialKey = 'closet_partial_device_test';
    const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const store = new Map<string, string>([
      [
        'ainventory_standalone_custom_garments_v1',
        JSON.stringify([
          {
            id: 501,
            closet_owner: partialKey,
            name: '임시 옷',
            category: 'top',
            subcategory: 'knit',
            color_name: '블랙',
            color_hex: '#1D1D1F',
            status: 'active',
          },
        ]),
      ],
    ]);
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    try {
      const partialRes = (await handleStandaloneApiFallback('/shopping-check', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: partialKey,
          candidate_name: '블랙 니트',
          category: 'top',
        }),
      })) as { analysis?: OfflineShoppingAnalysis };
      assert.equal(partialRes.analysis?.verdict, 'unknown');
      assert.equal(partialRes.analysis?.similarCount, 0);
      assert.equal(partialRes.analysis?.maxSimilarity, 0);
      assert.equal(partialRes.analysis?.uncomparedCount, 0);
      assert.equal(partialRes.analysis?.comparedCount, 0);
    } finally {
      if (prevStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevStorageDesc);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });

  it('keeps unknown A2UI surfaces free of overlap, new-style, and XP claims', () => {
    const serverKo = buildShoppingDecisionA2uiSurface({
      candidate: { candidate_name: '매장 니트', category: 'top', price: 89000 },
      analysis: { verdict: 'unknown', similarCount: 0, maxSimilarity: 0, similarItems: [], pairingOutfits: [] },
      lang: 'ko',
    });
    const serverKoModel = serverKo[0].createSurface.dataModel as {
      verdict: { tone: string; badge: string };
    };
    assert.equal(serverKoModel.verdict.tone, 'caution');
    assert.equal(serverKoModel.verdict.badge, '비교하지 못함');
    assert.equal(JSON.stringify(serverKo).includes('XP'), false);
    assert.equal(JSON.stringify(serverKo).includes('새 스타일'), false);

    const clientEn = buildStoreQuickCheckA2uiMessages({
      candidateName: 'Store Knit',
      category: 'top',
      subcategory: '',
      colorName: '',
      colorHex: '',
      price: 89000,
      verdict: 'unknown',
      similarCount: 0,
      maxSimilarity: 0,
      similarItems: [],
      awardedXp: 35,
      lang: 'en',
    });
    const clientEnModel = (clientEn[0] as unknown as {
      createSurface: { dataModel: { verdict: { tone: string; badge: string } } };
    }).createSurface.dataModel;
    assert.equal(clientEnModel.verdict.tone, 'caution');
    assert.equal(clientEnModel.verdict.badge, 'Not compared');
    assert.equal(JSON.stringify(clientEn).includes('XP'), false);
    assert.equal(JSON.stringify(clientEn).includes('No close overlap'), false);
  });

  it('returns unknown in analyzeShoppingCandidate when same-category items cannot be compared', () => {
    const uncomparableCloset = [
      {
        id: 1,
        name: '미분류 상의',
        category: 'top',
        subcategory: '',
        color_name: '',
        color_hex: '',
        price: 50000,
        wear_count: 0,
        status: 'active',
      },
    ];
    const res = analyzeShoppingCandidate(
      {
        name: '새 상의',
        category: 'top',
        subcategory: '',
        color_name: '',
        color_hex: '',
        price: 60000,
      },
      uncomparableCloset,
      []
    );
    assert.equal(res.verdict, 'unknown');
    assert.equal(res.confidenceLabel, '비교하지 못함');
    assert.equal(res.headline, '옷 정보가 부족해 비교하지 못했습니다');
    assert.equal(res.summary, '옷의 세부 종류나 색을 적은 뒤 다시 확인해 주세요.');
    assert.equal(res.similarCount, 0);
    assert.equal(res.maxSimilarity, 0);
    assert.equal(res.uncomparedCount, 1);
    assert.equal(res.comparedCount, 0);
    assert.deepEqual(res.closestOtherItems, []);

    const emptyRes = analyzeShoppingCandidate(
      { name: '새 상의', category: 'top', subcategory: '', color_name: '', color_hex: '' },
      [],
      []
    );
    assert.equal(emptyRes.verdict, 'buy');
    assert.equal(emptyRes.uncomparedCount, 0);
    assert.equal(emptyRes.comparedCount, 0);
  });

  it('returns unknown offline when cached same-category items cannot be compared', async () => {
    const closetKey = 'closet_uncomparable_offline_test';
    await writeCachedResponse(`/garments?closet=${encodeURIComponent(closetKey)}`, {
      garments: [
        {
          id: 11,
          closet_owner: closetKey,
          name: '미분류 상의',
          category: 'top',
          subcategory: '',
          color_name: '',
          color_hex: '',
          price: 50000,
          wear_count: 0,
          status: 'active',
        },
      ],
    });
    const res = (await handleStandaloneApiFallback('/shopping/analyze', {
      method: 'POST',
      body: JSON.stringify({
        closet_owner: closetKey,
        candidate_name: '새 상의',
        category: 'top',
        subcategory: '',
        color_name: '',
        color_hex: '',
      }),
    })) as { analysis?: OfflineShoppingAnalysis };
    assert.equal(res.analysis?.verdict, 'unknown');
    assert.equal(res.analysis?.confidenceLabel, '비교하지 못함');
    assert.equal(res.analysis?.headline, '옷 정보가 부족해 비교하지 못했습니다');
    assert.equal(res.analysis?.summary, '옷의 세부 종류나 색을 적은 뒤 다시 확인해 주세요.');
    assert.equal(res.analysis?.similarCount, 0);
    assert.equal(res.analysis?.maxSimilarity, 0);
    assert.equal(res.analysis?.uncomparedCount, 1);
    assert.equal(res.analysis?.comparedCount, 0);
    assert.deepEqual(res.analysis?.closestOtherItems, []);

    const otherCatKey = 'closet_no_same_cat_offline_test';
    await writeCachedResponse(`/garments?closet=${encodeURIComponent(otherCatKey)}`, {
      garments: [
        {
          id: 12,
          closet_owner: otherCatKey,
          name: '미분류 하의',
          category: 'bottom',
          subcategory: '',
          color_name: '',
          color_hex: '',
          price: 50000,
          wear_count: 0,
          status: 'active',
        },
      ],
    });
    const otherCatRes = (await handleStandaloneApiFallback('/shopping/analyze', {
      method: 'POST',
      body: JSON.stringify({
        closet_owner: otherCatKey,
        candidate_name: '새 상의',
        category: 'top',
        subcategory: '',
        color_name: '',
        color_hex: '',
      }),
    })) as { analysis?: OfflineShoppingAnalysis };
    assert.equal(otherCatRes.analysis?.verdict, 'buy');
    assert.equal(otherCatRes.analysis?.uncomparedCount, 0);
    assert.equal(otherCatRes.analysis?.comparedCount, 0);
  });

  it('decides shopping verdicts across every branch', () => {
    assert.deepEqual(decideShoppingVerdict([]), {
      verdict: 'buy',
      similarCount: 0,
      maxSimilarity: 0,
      uncomparedCount: 0,
    });
    assert.deepEqual(
      decideShoppingVerdict([{ similarity: 40, colorCompared: true, subcategoryKnown: true }]),
      { verdict: 'buy', similarCount: 0, maxSimilarity: 40, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([{ similarity: 75, colorCompared: true, subcategoryKnown: true }]),
      { verdict: 'consider', similarCount: 1, maxSimilarity: 75, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([{ similarity: 85, colorCompared: true, subcategoryKnown: true }]),
      { verdict: 'consider', similarCount: 1, maxSimilarity: 85, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([{ similarity: 86, colorCompared: true, subcategoryKnown: true }]),
      { verdict: 'skip', similarCount: 1, maxSimilarity: 86, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([{ similarity: 90, colorCompared: true, subcategoryKnown: false }]),
      { verdict: 'consider', similarCount: 1, maxSimilarity: 90, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([
        { similarity: 81, colorCompared: true, subcategoryKnown: false },
        { similarity: 81, colorCompared: true, subcategoryKnown: false },
      ]),
      { verdict: 'consider', similarCount: 2, maxSimilarity: 81, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([
        { similarity: 84, colorCompared: false, subcategoryKnown: true },
        { similarity: 70, colorCompared: false, subcategoryKnown: true },
      ]),
      { verdict: 'consider', similarCount: 2, maxSimilarity: 84, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([
        { similarity: 83, colorCompared: true, subcategoryKnown: true },
        { similarity: 68, colorCompared: false, subcategoryKnown: true },
      ]),
      { verdict: 'skip', similarCount: 2, maxSimilarity: 83, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([
        { similarity: 70, colorCompared: true, subcategoryKnown: true },
        { similarity: 88, colorCompared: true, subcategoryKnown: true },
      ]),
      { verdict: 'skip', similarCount: 2, maxSimilarity: 88, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([
        { similarity: 90, colorCompared: true, subcategoryKnown: false },
        { similarity: 83, colorCompared: true, subcategoryKnown: true },
      ]),
      { verdict: 'skip', similarCount: 2, maxSimilarity: 90, uncomparedCount: 0 }
    );
    assert.deepEqual(
      decideShoppingVerdict([{ similarity: 0, colorCompared: false, subcategoryKnown: false }]),
      { verdict: 'unknown', similarCount: 0, maxSimilarity: 0, uncomparedCount: 1 }
    );
    assert.deepEqual(
      decideShoppingVerdict([
        { similarity: 40, colorCompared: true, subcategoryKnown: true },
        { similarity: 0, colorCompared: false, subcategoryKnown: false },
      ]),
      { verdict: 'unknown', similarCount: 0, maxSimilarity: 40, uncomparedCount: 1 }
    );
    assert.deepEqual(
      decideShoppingVerdict([
        { similarity: 72, colorCompared: true, subcategoryKnown: true },
        { similarity: 0, colorCompared: false, subcategoryKnown: false },
      ]),
      { verdict: 'consider', similarCount: 1, maxSimilarity: 72, uncomparedCount: 1 }
    );
  });

  it('returns consider on server and offline for a black knit against two black tops without subcategory', async () => {
    const closetKey = 'closet_black_knit_unknown_sub_test';
    const closet = [
      {
        id: 21,
        closet_owner: closetKey,
        name: '블랙 상의 1',
        category: 'top',
        subcategory: '',
        color_name: '블랙',
        color_hex: '#1D1D1F',
        price: 70000,
        wear_count: 1,
        status: 'active',
      },
      {
        id: 22,
        closet_owner: closetKey,
        name: '블랙 상의 2',
        category: 'top',
        subcategory: '',
        color_name: '블랙',
        color_hex: '#1D1D1F',
        price: 80000,
        wear_count: 3,
        status: 'active',
      },
    ];
    await writeCachedResponse(`/garments?closet=${encodeURIComponent(closetKey)}`, {
      garments: closet,
    });
    const candidate = {
      closet_owner: closetKey,
      name: '블랙 니트',
      candidate_name: '블랙 니트',
      category: 'top',
      subcategory: 'knit',
      color_name: '블랙',
      color_hex: '#1D1D1F',
      price: 90000,
    };

    const serverRes = analyzeShoppingCandidate(candidate, closet, []);
    const offlineRes = (await handleStandaloneApiFallback('/shopping/analyze', {
      method: 'POST',
      body: JSON.stringify(candidate),
    })) as { analysis?: OfflineShoppingAnalysis };
    const expectedSummary =
      "보유 중인 '블랙 상의 1'과(와) 색이 비슷합니다. 세부 종류가 적혀 있지 않아 같은 옷인지는 직접 확인해 주세요.";

    assert.equal(serverRes.verdict, 'consider');
    assert.equal(offlineRes.analysis?.verdict, 'consider');
    assert.equal(serverRes.similarCount, 2);
    assert.equal(offlineRes.analysis?.similarCount, 2);
    assert.equal(serverRes.maxSimilarity, 81);
    assert.equal(offlineRes.analysis?.maxSimilarity, 81);
    assert.equal(serverRes.summary, expectedSummary);
    assert.equal(offlineRes.analysis?.summary, expectedSummary);
  });

  it('reports partial uncompared count and real maxSimilarity on server and offline', async () => {
    const closetKey = 'closet_partial_uncompared_test';
    const closet = [
      {
        id: 31,
        closet_owner: closetKey,
        name: '미분류 상의',
        category: 'top',
        subcategory: '',
        color_name: '',
        color_hex: '',
        price: 50000,
        wear_count: 0,
        status: 'active',
      },
      {
        id: 32,
        closet_owner: closetKey,
        name: '화이트 셔츠',
        category: 'top',
        subcategory: 'shirt',
        color_name: '화이트',
        color_hex: '#FFFFFF',
        price: 65000,
        wear_count: 4,
        status: 'active',
      },
    ];
    await writeCachedResponse(`/garments?closet=${encodeURIComponent(closetKey)}`, {
      garments: closet,
    });
    const candidate = {
      closet_owner: closetKey,
      name: '블랙 니트',
      candidate_name: '블랙 니트',
      category: 'top',
      subcategory: 'knit',
      color_name: '블랙',
      color_hex: '#1D1D1F',
      price: 90000,
    };

    const serverRes = analyzeShoppingCandidate(candidate, closet, []);
    const offlineRes = (await handleStandaloneApiFallback('/shopping/analyze', {
      method: 'POST',
      body: JSON.stringify(candidate),
    })) as { analysis?: OfflineShoppingAnalysis };
    const expectedSummary =
      '비교한 옷 가운데 비슷한 옷은 없었습니다. 비교하지 못한 옷은 세부 종류와 색을 적으면 비교할 수 있습니다.';

    assert.equal(serverRes.verdict, 'unknown');
    assert.equal(offlineRes.analysis?.verdict, 'unknown');
    assert.equal(serverRes.headline, '옷장의 1벌은 비교하지 못했습니다');
    assert.equal(offlineRes.analysis?.headline, '옷장의 1벌은 비교하지 못했습니다');
    assert.equal(serverRes.summary, expectedSummary);
    assert.equal(offlineRes.analysis?.summary, expectedSummary);
    assert.equal(serverRes.similarCount, 0);
    assert.equal(offlineRes.analysis?.similarCount, 0);
    assert.equal(serverRes.uncomparedCount, 1);
    assert.equal(offlineRes.analysis?.uncomparedCount, 1);
    assert.equal(serverRes.comparedCount, 1);
    assert.equal(offlineRes.analysis?.comparedCount, 1);
    assert.ok(serverRes.maxSimilarity > 0 && serverRes.maxSimilarity < 68);
    assert.equal(offlineRes.analysis?.maxSimilarity, serverRes.maxSimilarity);
  });

  it('keeps distinct server skip copy for single near-identical and multi-item matches', () => {
    const candidate = {
      name: '블랙 니트',
      category: 'top',
      subcategory: 'knit',
      color_name: '블랙',
      color_hex: '#1D1D1F',
      price: 90000,
    };
    const singleNear = analyzeShoppingCandidate(
      candidate,
      [
        {
          id: 41,
          name: '블랙 울 니트',
          category: 'top',
          subcategory: 'knit',
          color_name: '블랙',
          color_hex: '#1D1D1F',
          price: 100000,
          wear_count: 5,
          status: 'active',
        },
      ],
      []
    );
    assert.equal(singleNear.verdict, 'skip');
    assert.match(singleNear.headline, /^종류와 색이 거의 같은 옷이 1벌 있습니다/);

    const multiSkip = analyzeShoppingCandidate(
      candidate,
      [
        {
          id: 42,
          name: '블랙 울 니트',
          category: 'top',
          subcategory: 'knit',
          color_name: '블랙',
          color_hex: '#1D1D1F',
          price: 100000,
          wear_count: 5,
          status: 'active',
        },
        {
          id: 43,
          name: '블랙 가디건',
          category: 'top',
          subcategory: 'cardigan',
          color_name: '블랙',
          color_hex: '#1D1D1F',
          price: 85000,
          wear_count: 1,
          status: 'active',
        },
      ],
      []
    );
    assert.equal(multiSkip.verdict, 'skip');
    assert.equal(multiSkip.headline, '내 옷장에 비슷한 옷이 2벌 있습니다');
  });
});
