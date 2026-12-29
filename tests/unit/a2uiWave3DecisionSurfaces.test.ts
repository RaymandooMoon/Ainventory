/**
 * tests/unit/a2uiWave3DecisionSurfaces.test.ts
 * ---------------------------------------------------------------------------
 * Wave 3 Unit & Contract Verification for all 4 Variant B Mobile Decision Sheets:
 *   - [UPM-CLOSET-04] Store Duplicate Check (Server + Client A2UI 1.0 builders)
 *   - [UPM-CAL-03] Travel Capsule Packing (Day-by-day recycled capsule + laundry swap)
 *   - [UPM-STATS-01][UPM-STATS-02] Wardrobe Gap Advisor (Filters + HTTPS store allowlist)
 *   - [UPM-STUDIO-03] Studio Outfit Notes (Rain/Cold/Heat/VPL 1-tap swap suggestions)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ATELIER_CATALOG_ID,
  applyA2uiMessages,
  canInvokeAtelierFunction,
  createInitialA2uiStoreState,
  hydrateAuthorizedGarmentsInDataModel,
  isSafeA2uiUrl,
  isSafeSwapSlotKey,
  resolveA2uiValue,
  validateA2uiMessage,
} from '../../src/a2ui/index.ts';
import {
  buildShoppingDecisionA2uiSurface,
  buildTravelPackingA2uiSurface,
} from '../../server/a2uiDecisionBuilder.js';
import {
  applyStudioSlotSwap,
  buildGapAffiliateA2uiMessages,
  buildOutfitNotesA2uiMessages,
  buildStoreQuickCheckA2uiMessages,
  buildStudioSwapSuggestions,
  buildTravelCapsuleDayPlans,
  buildTravelPackingA2uiMessages,
  findCleanPackingReplacement,
  resolveTravelClimateSummary,
} from '../../src/services/a2uiDecisionSurfaces.ts';
import {
  analyzeWardrobeGaps,
  filterWardrobeGapRecommendations,
  isSafeAffiliateStoreUrl,
  type WardrobeGapRecommendation,
} from '../../src/services/wardrobeGapEngine.ts';
import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';
import type { OutfitExplanationData } from '../../src/components/studio/OutfitExplanationPopup.tsx';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function assertValidResolvedA2ui(messages: unknown[]) {
  assert.ok(Array.isArray(messages) && messages.length > 0, 'Expected non-empty A2UI messages');
  for (const msg of messages) {
    const check = validateA2uiMessage(msg);
    assert.equal(check.ok, true, `A2UI validation failed: ${check.error?.code} - ${check.error?.message}`);
  }
  const store = applyA2uiMessages(createInitialA2uiStoreState(), messages as never);
  assert.equal(store.errors.length, 0);
  for (const surface of Object.values(store.surfaces)) {
    assert.equal(surface.catalogId, ATELIER_CATALOG_ID);
    assert.equal(surface.metadata?.llmCostKrw, 0, 'Wave 3 surfaces must incur ₩0 extra LLM cost');
    for (const node of Object.values(surface.componentsById)) {
      for (const [key, val] of Object.entries(node)) {
        if (val && typeof val === 'object' && !Array.isArray(val) && '@path' in (val as Record<string, unknown>)) {
          const resolved = resolveA2uiValue(val, surface.dataModel);
          assert.notEqual(
            resolved,
            undefined,
            `Unresolved @path binding on ${node.component}#${node.id}.${key}`
          );
        }
      }
    }
  }
  return store;
}

function makeGarment(overrides: Partial<GarmentRecord> & { id: number; name: string; category: string }): GarmentRecord {
  return {
    closet_owner: 'sample',
    subcategory: 'knit',
    color_name: '차콜',
    color_hex: '#36383B',
    seasons: ['봄', '가을', '겨울'],
    min_temp: 5,
    max_temp: 22,
    water_resistant: 0,
    formality: 'smart',
    brand: 'Ainventory',
    price: 90000,
    wear_count: 0,
    status: 'active',
    is_favorite: 0,
    image_url: '/seed/charcoal-knit.webp',
    ...overrides,
  };
}

const SAMPLE_CLOSET: GarmentRecord[] = [
  makeGarment({
    id: 101,
    name: '차콜 메리노 크루넥 니트',
    category: 'top',
    subcategory: 'knit',
    color_name: '차콜',
    color_hex: '#36383B',
    fabric: 'wool',
    min_temp: 0,
    max_temp: 16,
    wear_count: 0,
    image_url: '/seed/charcoal-knit.webp',
  }),
  makeGarment({
    id: 102,
    name: '아이보리 코튼 옥스포드 셔츠',
    category: 'top',
    subcategory: 'shirt',
    color_name: '아이보리',
    color_hex: '#F4F1EA',
    fabric: 'cotton',
    min_temp: 10,
    max_temp: 28,
    wear_count: 2,
    image_url: '/seed/ivory-shirt.webp',
  }),
  makeGarment({
    id: 103,
    name: '스톤 베이지 발마칸 코트',
    category: 'outer',
    subcategory: 'coat',
    color_name: '베이지',
    color_hex: '#CFC4B2',
    fabric: 'cotton',
    water_resistant: 1,
    min_temp: 4,
    max_temp: 18,
    wear_count: 5,
    image_url: '/seed/beige-coat.webp',
  }),
  makeGarment({
    id: 104,
    name: '차콜 와이드 울 슬랙스',
    category: 'bottom',
    subcategory: 'slacks',
    color_name: '차콜',
    color_hex: '#383A3E',
    fabric: 'wool',
    min_temp: 2,
    max_temp: 18,
    wear_count: 12,
    image_url: '/seed/charcoal-slacks.webp',
  }),
  makeGarment({
    id: 105,
    name: '블랙 레더 방수 로퍼',
    category: 'shoes',
    subcategory: 'loafers',
    color_name: '블랙',
    color_hex: '#1C1C1E',
    fabric: 'leather',
    water_resistant: 1,
    wear_count: 4,
    image_url: '/seed/black-loafer.webp',
  }),
  makeGarment({
    id: 106,
    name: '베이지 스웨이드 스니커즈',
    category: 'shoes',
    subcategory: 'sneakers',
    color_name: '베이지',
    color_hex: '#D2C6B2',
    fabric: 'suede',
    water_resistant: 0,
    wear_count: 16,
    image_url: '/seed/suede-sneakers.webp',
  }),
  makeGarment({
    id: 107,
    name: '화이트 린넨 와이드 팬츠',
    category: 'bottom',
    subcategory: 'pants',
    color_name: '화이트',
    color_hex: '#F8F8F6',
    fabric: 'linen',
    min_temp: 20,
    max_temp: 34,
    wear_count: 1,
    image_url: '/seed/white-linen.webp',
  }),
  makeGarment({
    id: 108,
    name: '블랙 헤비 덕다운 패딩',
    category: 'outer',
    subcategory: 'puffer',
    color_name: '블랙',
    color_hex: '#18181A',
    fabric: 'down',
    min_temp: -10,
    max_temp: 8,
    wear_count: 1,
    image_url: '/seed/black-puffer.webp',
  }),
  makeGarment({
    id: 109,
    name: '네이비 린넨 반팔 셔츠',
    category: 'top',
    subcategory: 'shirt',
    color_name: '네이비',
    color_hex: '#1F2A44',
    fabric: 'linen',
    min_temp: 22,
    max_temp: 35,
    wear_count: 1,
    image_url: '/seed/navy-linen-shirt.webp',
  }),
  makeGarment({
    id: 110,
    name: '블랙 미디 원피스',
    category: 'onepiece',
    subcategory: 'dress',
    color_name: '블랙',
    color_hex: '#1C1C1E',
    fabric: 'cotton',
    wear_count: 1,
    image_url: '/seed/black-dress.webp',
  }),
  makeGarment({
    id: 111,
    name: '네이비 원피스 수영복',
    category: 'onepiece',
    subcategory: 'swimwear',
    color_name: '네이비',
    color_hex: '#1D2940',
    fabric: 'nylon',
    wear_count: 0,
    image_url: '/seed/navy-swim.webp',
  }),
  makeGarment({
    id: 112,
    name: '아카이브 울 재킷',
    category: 'outer',
    subcategory: 'jacket',
    color_name: '블랙',
    color_hex: '#1A1A1A',
    fabric: 'wool',
    status: 'archived',
    min_temp: -5,
    max_temp: 10,
    wear_count: 0,
    image_url: '/seed/archived-jacket.webp',
  }),
  makeGarment({
    id: 113,
    name: '블랙 레더 토트백',
    category: 'accessory',
    subcategory: 'bag',
    color_name: '블랙',
    color_hex: '#1C1C1E',
    fabric: 'leather',
    wear_count: 3,
    image_url: '/seed/black-bag.webp',
  }),
  makeGarment({
    id: 114,
    name: '화이트 리브드 양말',
    category: 'socks',
    subcategory: 'socks',
    color_name: '화이트',
    color_hex: '#F6F6F4',
    fabric: 'cotton',
    wear_count: 2,
    image_url: '/seed/white-socks.webp',
  }),
];

describe('Wave 3 A2UI 1.0 Function Permissions & Security Gates', () => {
  it('enforces renderer-only and user-activation gates on swapOutfitSlot and selectDecisionOption', () => {
    assert.equal(canInvokeAtelierFunction('swapOutfitSlot', 'agent', true).code, 'CALLER_FORBIDDEN');
    assert.equal(
      canInvokeAtelierFunction('swapOutfitSlot', 'renderer', false).code,
      'USER_ACTIVATION_REQUIRED'
    );
    assert.equal(canInvokeAtelierFunction('swapOutfitSlot', 'renderer', true).ok, true);

    assert.equal(
      canInvokeAtelierFunction('selectDecisionOption', 'agent', false).code,
      'CALLER_FORBIDDEN'
    );
    assert.equal(canInvokeAtelierFunction('selectDecisionOption', 'renderer', false).ok, true);
  });

  it('enforces strict port checks in isSafeA2uiUrl and allowlist checks in isSafeSwapSlotKey', () => {
    assert.equal(isSafeA2uiUrl('https://example.com/item.webp'), true);
    assert.equal(isSafeA2uiUrl('https://example.com:443/item.webp'), true);
    assert.equal(isSafeA2uiUrl('/uploads/item.webp'), true);
    assert.equal(isSafeA2uiUrl('https://example.com:8443/item.webp'), false);
    assert.equal(isSafeA2uiUrl('https://user:pass@example.com/item.webp'), false);
    assert.equal(isSafeA2uiUrl('http://example.com/item.webp'), false);
    assert.equal(isSafeA2uiUrl('javascript:alert(1)'), false);

    assert.equal(isSafeSwapSlotKey('top'), true);
    assert.equal(isSafeSwapSlotKey('bottom'), true);
    assert.equal(isSafeSwapSlotKey('shoes'), true);
    assert.equal(isSafeSwapSlotKey('outer'), true);
    assert.equal(isSafeSwapSlotKey('acc_bag'), true);
    assert.equal(isSafeSwapSlotKey('__proto__'), false);
    assert.equal(isSafeSwapSlotKey('constructor'), false);
    assert.equal(isSafeSwapSlotKey('prototype'), false);
    assert.equal(isSafeSwapSlotKey('onepiece'), false);
    assert.equal(isSafeSwapSlotKey('arbitrary_slot'), false);
  });

  it('strips unauthorized swapGarmentId fail-closed during dataModel hydration (L-03)', () => {
    const authorized = new Map([
      [102, { id: 102, name: '아이보리 코튼 옥스포드 셔츠', category: 'top', image_url: '/seed/ivory-shirt.webp' }],
    ]);
    const hydrated = hydrateAuthorizedGarmentsInDataModel(
      {
        checklistItems: [
          { key: 'ok-row', label: 'Allowed swap', swapGarmentId: 102, swapLabel: 'Swap to #102' },
          { key: 'evil-row', label: 'Foreign swap', swapGarmentId: 999999, swapLabel: 'Swap to foreign' },
        ],
      },
      authorized
    ) as { checklistItems: Array<Record<string, unknown>> };

    assert.equal(hydrated.checklistItems[0].swapGarmentId, 102);
    assert.equal(hydrated.checklistItems[0].swapLabel, 'Swap to #102');
    assert.equal(hydrated.checklistItems[1].swapGarmentId, undefined);
    assert.equal(hydrated.checklistItems[1].swapLabel, undefined);
  });
});

describe('[UPM-CLOSET-04] Track 3A — Store Duplicate Check A2UI 1.0 Decision Surfaces', () => {
  it('builds valid branching skip vs buy A2UI 1.0 surfaces on both server and client with ₩0 LLM cost', () => {
    const serverSkip = buildShoppingDecisionA2uiSurface({
      checkId: 41,
      candidate: {
        candidate_name: '차콜 메리노 니트',
        category: 'top',
        subcategory: 'knit',
        color_name: '차콜',
        color_hex: '#36383B',
        price: 89000,
        image_url: 'data:image/webp;base64,SHOULD_NOT_ENTER_DATA_MODEL',
      },
      analysis: {
        verdict: 'skip',
        similarCount: 2,
        maxSimilarity: 88,
        estimatedCpw10Wears: 8900,
        partnerInsight: '파트너 옷장과 톤온톤 커플룩 2벌 조합 가능',
        similarItems: [{ id: 101, name: '차콜 메리노 크루넥 니트', wear_count: 0, similarity: 88 }],
        pairingOutfits: [
          { key: 'work', label: '출근 단정 코디', existingItems: [{ id: 103 }, { id: 104 }, { id: 105 }] },
        ],
      },
      lang: 'ko',
    });

    const skipStore = assertValidResolvedA2ui(serverSkip);
    const skipJson = JSON.stringify(serverSkip);
    assert.equal(skipJson.includes('data:image/webp'), false, 'data: URLs must never enter A2UI dataModel');
    assert.ok(skipJson.includes('₩8,900'), 'Must surface 10-wear CPW');
    assert.ok(skipJson.includes('+35 XP'), 'Must surface skip XP bonus (+35 XP)');
    assert.ok(skipJson.includes('커플룩 2벌'), 'Must surface partner insight');
    const skipSurface = Object.values(skipStore.surfaces)[0];
    assert.ok(skipSurface.componentsById['verdict_card']);
    assert.ok(skipSurface.componentsById['pairing_outfit_card']);
    const pairingCard = skipSurface.componentsById['pairing_outfit_card'] as Record<string, unknown>;
    assert.equal(pairingCard.saveAction, null, 'Pairing card must disable dead saveAction');
    assert.equal(pairingCard.logWearAction, null, 'Pairing card must disable dead logWearAction');

    const clientBuy = buildStoreQuickCheckA2uiMessages({
      checkId: 42,
      candidateName: 'Olive Nylon Backpack',
      category: 'accessory',
      subcategory: 'bag',
      colorName: 'Olive',
      colorHex: '#556B2F',
      price: 120000,
      verdict: 'buy',
      similarCount: 0,
      maxSimilarity: 18,
      compatibleCount: 6,
      estimatedCpw10Wears: 12000,
      partnerInsight: null,
      similarItems: [],
      selectedPairingLabel: 'Weekend Casual',
      selectedPairingGarmentIds: [102, 104],
      passed: true,
      lang: 'en',
    });

    const buyStore = assertValidResolvedA2ui(clientBuy);
    const buySurface = Object.values(buyStore.surfaces)[0];
    assert.equal((buySurface.dataModel.verdict as Record<string, unknown>).tone, 'buy');
    assert.equal((buySurface.dataModel.verdict as Record<string, unknown>).passed, true);
    assert.equal(buySurface.componentsById['partner_note'], undefined);
    assert.equal(
      JSON.stringify(buySurface.dataModel.metrics).includes('XP'),
      false,
      'Client surface must omit XP bonus when server has not awarded XP'
    );
  });

  it('shows XP bonus only when awarded by the server for this check and strips unverified XP from serverMessages', () => {
    for (const invalidXp of [undefined, null, 0, -15, Number.NaN]) {
      for (const lang of ['ko', 'en'] as const) {
        const msgs = buildStoreQuickCheckA2uiMessages({
          checkId: 50,
          candidateName: 'Charcoal Knit',
          category: 'top',
          subcategory: 'knit',
          colorName: 'Charcoal',
          colorHex: '#333333',
          price: 89000,
          verdict: 'skip',
          similarCount: 1,
          maxSimilarity: 82,
          similarItems: [],
          awardedXp: invalidXp,
          lang,
        });
        const store = assertValidResolvedA2ui(msgs);
        const surface = Object.values(store.surfaces)[0];
        const metricsJson = JSON.stringify(surface.dataModel.metrics);
        assert.equal(metricsJson.includes('XP'), false);
        assert.equal(metricsJson.includes('절약 보너스'), false);
        assert.equal(metricsJson.includes('Skip Bonus'), false);
      }
    }

    const awardedKo = buildStoreQuickCheckA2uiMessages({
      checkId: 51,
      candidateName: '차콜 니트',
      category: 'top',
      subcategory: 'knit',
      colorName: '차콜',
      colorHex: '#333333',
      price: 89000,
      verdict: 'skip',
      similarCount: 1,
      maxSimilarity: 82,
      similarItems: [],
      passed: true,
      awardedXp: 25,
      lang: 'ko',
    });
    const koStore = assertValidResolvedA2ui(awardedKo);
    const koMetrics = Object.values(koStore.surfaces)[0].dataModel.metrics as Array<{
      label: string;
      value: string;
    }>;
    assert.deepEqual(koMetrics[2], { label: '절약 보너스', value: '+25 XP' });

    const accordionSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/shopping/StoreQuickCheckA2uiAccordion.tsx'),
      'utf8'
    );
    const surfacesSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/services/a2uiDecisionSurfaces.ts'),
      'utf8'
    );
    assert.equal(accordionSrc.includes('+35 XP'), false);
    assert.equal(surfacesSrc.includes('+35 XP'), false);
    assert.match(accordionSrc, /verifiedAwardedXp !== null \? \(\s*<div className="editorial-stat-cell" data-store-check-xp-cell="true">/);

    const fnStart = accordionSrc.indexOf('function normalizeAwardedXp(');
    const fnEnd = accordionSrc.indexOf('export default function StoreQuickCheckA2uiAccordion(', fnStart);
    assert.ok(fnStart >= 0 && fnEnd > fnStart);
    const jsHelpers = accordionSrc
      .slice(fnStart, fnEnd)
      .replace('(value: number | null | undefined): number | null {', '(value) {')
      .replace('(entry: unknown): boolean {', '(entry) {')
      .replace('const rec = entry as Record<string, unknown>;', 'const rec = entry;')
      .replace(
        /\(\s*messages:\s*ReadonlyArray<A2uiAgentToRendererMessage>\s*\):\s*A2uiAgentToRendererMessage\[\]\s*\{/,
        '(messages) {'
      );
    const { normalizeAwardedXp, stripUnverifiedXpMetrics } = new Function(
      `${jsHelpers}; return { normalizeAwardedXp, stripUnverifiedXpMetrics };`
    )() as {
      normalizeAwardedXp: (v: number | null | undefined) => number | null;
      stripUnverifiedXpMetrics: (msgs: unknown[]) => unknown[];
    };

    assert.equal(normalizeAwardedXp(null), null);
    assert.equal(normalizeAwardedXp(0), null);
    assert.equal(normalizeAwardedXp(-5), null);
    assert.equal(normalizeAwardedXp(35), 35);

    const serverSkipWithHardcodedXp = buildShoppingDecisionA2uiSurface({
      checkId: 52,
      candidate: { candidate_name: '차콜 니트', category: 'top', price: 89000 },
      analysis: { verdict: 'skip', similarCount: 1, maxSimilarity: 85, similarItems: [], pairingOutfits: [] },
      lang: 'ko',
    });
    const stripped = stripUnverifiedXpMetrics(serverSkipWithHardcodedXp);
    const strippedJson = JSON.stringify(stripped);
    assert.equal(strippedJson.includes('XP'), false);
    assert.equal(strippedJson.includes('절약 보너스'), false);
    assert.equal(strippedJson.includes('패스 보너스'), false);
    assert.ok(strippedJson.includes('₩89,000'), 'Must keep non-XP metrics intact');

    const modalSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/StoreQuickCheckModal.tsx'),
      'utf8'
    );
    assert.match(modalSrc, /decisionRes\?\.xpAward\?\.awarded === true/);
    assert.match(modalSrc, /awardedXp=\{visibleAwardedSkipXp\}/);
    assert.match(modalSrc, /awardedSkipXp\.checkId === result\.checkId/);
  });
});

describe('[UPM-CAL-03] Track 3B — Travel Capsule Packing A2UI 1.0, Recycled Capsule & Laundry Swap', () => {
  it('detects unwashed laundry items, proposes clean same-category swaps, and recycles anchors across days', () => {
    const items = [
      { key: 'g-101', garment_id: 101, name: '차콜 메리노 크루넥 니트', category: 'top', packed: false, day: 1 },
      { key: 'g-103', garment_id: 103, name: '스톤 베이지 발마칸 코트', category: 'outer', packed: true, day: 1 },
      { key: 'g-104', garment_id: 104, name: '차콜 와이드 울 슬랙스', category: 'bottom', packed: false, day: 2 },
      { key: 'g-106', garment_id: 106, name: '베이지 스웨이드 스니커즈', category: 'shoes', packed: false, day: 2 },
    ];
    const unwashedIds = new Set([101]);

    const dayPlans = buildTravelCapsuleDayPlans({
      items,
      totalDays: 3,
      ownedGarments: SAMPLE_CLOSET,
      unwashedIds,
    });

    assert.ok(dayPlans.length >= 2);
    const day1Top = dayPlans[0].items.find((e) => e.item.garment_id === 101);
    assert.equal(day1Top?.isUnwashed, true, 'Garment #101 in laundry basket must be flagged unwashed');
    assert.equal(day1Top?.swapCandidate?.id, 102, 'Clean owned top #102 must be proposed as replacement');
    assert.ok(
      dayPlans.some((p) => p.day >= 2 && p.recycledCount > 0),
      'Days 2+ must recycle versatile outer/shoes anchors'
    );

    const serverMsgs = buildTravelPackingA2uiSurface({
      list: {
        id: 7,
        destination: '도쿄',
        start_date: '2026-12-10',
        end_date: '2026-12-12',
        climate: 'rainy',
        items,
      },
      garments: SAMPLE_CLOSET,
      unwashedGarmentIds: [101],
      lang: 'ko',
    });
    const serverStore = assertValidResolvedA2ui(serverMsgs);
    const serverSurface = Object.values(serverStore.surfaces)[0];
    assert.ok(serverSurface.componentsById['laundry_alert'], 'Must render unwashed laundry alert');

    const clientMsgs = buildTravelPackingA2uiMessages({
      listId: 7,
      destination: 'Tokyo',
      climate: 'rainy',
      totalDays: 3,
      items,
      ownedGarments: SAMPLE_CLOSET,
      unwashedIds,
      lang: 'en',
    });
    const clientStore = assertValidResolvedA2ui(clientMsgs);
    const clientSurface = Object.values(clientStore.surfaces)[0];
    const checklist = clientSurface.dataModel.checklistItems as Array<Record<string, unknown>>;
    const knitItem = checklist.find((c) => c.key === 'g-101');
    assert.equal(knitItem?.swapGarmentId, 102);
  });

  it('prevents prototype-chain climate injection (M-02) and blocks socks/underwear-to-accessory swaps (C4)', () => {
    const protoSummary = resolveTravelClimateSummary('constructor');
    const protoSummary2 = resolveTravelClimateSummary('__proto__');
    assert.equal(protoSummary.key, 'mild');
    assert.equal(protoSummary.ko, '온화함 · 약 16°C');
    assert.equal(protoSummary2.key, 'mild');
    assert.equal(protoSummary2.en, 'Mild · ~16°C');

    const serverProtoMsgs = buildTravelPackingA2uiSurface({
      list: {
        id: 8,
        destination: 'Seoul',
        climate: 'constructor',
        items: [{ key: 'g-101', garment_id: 101, name: '차콜 니트', category: 'top', packed: false }],
      },
      garments: SAMPLE_CLOSET,
      unwashedGarmentIds: [],
      lang: 'en',
    });
    const serverProtoStore = assertValidResolvedA2ui(serverProtoMsgs);
    const serverSurface = Object.values(serverProtoStore.surfaces)[0];
    assert.ok(JSON.stringify(serverSurface.dataModel).includes('Mild'));

    // Granular category matching: unwashed socks/underwear must NEVER swap with accessory (bag #113)
    const socksSwap = findCleanPackingReplacement(
      114,
      'socks',
      [SAMPLE_CLOSET.find((g) => g.id === 113)!, SAMPLE_CLOSET.find((g) => g.id === 114)!],
      new Set([114]),
      new Set([114])
    );
    assert.equal(socksSwap, null, 'Socks must never be replaced by a bag/accessory');

    const underwearSwap = findCleanPackingReplacement(
      901,
      'underwear',
      [SAMPLE_CLOSET.find((g) => g.id === 113)!, SAMPLE_CLOSET.find((g) => g.id === 114)!],
      new Set([901]),
      new Set([901])
    );
    assert.equal(underwearSwap, null, 'Underwear must never be replaced by a bag or socks');
  });
});

describe('[UPM-STATS-01][UPM-STATS-02] Track 3C — Wardrobe Gap Advisor Filters & HTTPS Store Allowlist', () => {
  it('enforces strict HTTPS affiliate domain + path allowlist and rejects open redirectors & control chars (M-05)', () => {
    assert.equal(isSafeAffiliateStoreUrl('https://www.musinsa.com/search/goods?keyword=knit'), true);
    assert.equal(isSafeAffiliateStoreUrl('https://search.29cm.co.kr/?keyword=loafer'), true);
    assert.equal(isSafeAffiliateStoreUrl('https://www.ssg.com/search.ssg?query=coat'), true);
    assert.equal(isSafeAffiliateStoreUrl('https://www.google.com/search?q=blazer'), true);

    assert.equal(isSafeAffiliateStoreUrl('http://www.musinsa.com/search/goods'), false);
    assert.equal(isSafeAffiliateStoreUrl('javascript:alert(1)'), false);
    assert.equal(isSafeAffiliateStoreUrl('data:text/html,<h1>x</h1>'), false);
    assert.equal(isSafeAffiliateStoreUrl('https://user:pass@www.musinsa.com/x'), false);
    assert.equal(isSafeAffiliateStoreUrl('https://www.musinsa.com:8443/x'), false);
    assert.equal(isSafeAffiliateStoreUrl('https://www.musinsa.com.evil.example/phish'), false);
    // Open-redirector & arbitrary path rejection on allowlisted hosts
    assert.equal(isSafeAffiliateStoreUrl('https://www.google.com/url?q=https://evil.example'), false);
    assert.equal(isSafeAffiliateStoreUrl('https://www.musinsa.com/app/redirect?next=evil'), false);
    assert.equal(isSafeAffiliateStoreUrl('https://www.ssg.com/evil/path'), false);
    // Control characters must be rejected
    assert.equal(isSafeAffiliateStoreUrl('https://www.google.com/search?q=coat\r\nX-Injected:1'), false);
  });

  it('reorders gap recommendations distinctly for warm vs cool tone, body shapes, budget tiers, and empty-tier proximity fallback (C2, C5)', () => {
    const baseRecs = analyzeWardrobeGaps(SAMPLE_CLOSET.slice(0, 2), 7);
    assert.ok(baseRecs.length >= 3);

    const under100k = filterWardrobeGapRecommendations(baseRecs, { budget: 'under100k' });
    assert.ok(under100k.length >= 1);
    assert.ok(under100k.every((r) => r.estimatedPriceKrw <= 100000));

    const under200k = filterWardrobeGapRecommendations(baseRecs, { budget: 'under200k' });
    assert.ok(under200k.length >= 1);
    assert.ok(under200k.every((r) => r.estimatedPriceKrw <= 200000));

    const signature = filterWardrobeGapRecommendations(baseRecs, { budget: 'signature' });
    assert.ok(signature.length >= 1);

    // Deterministic tie-broken fixtures proving tone & canonical BodyShapeKey actually change rank order
    const mkRec = (
      key: string,
      category: WardrobeGapRecommendation['category'],
      colorNameKo: string,
      colorNameEn: string,
      estimatedPriceKrw: number
    ): WardrobeGapRecommendation => ({
      ...baseRecs[0],
      key,
      category,
      colorNameKo,
      colorNameEn,
      estimatedPriceKrw,
      priorityScore: 80,
    });

    const toneFixtures = [
      mkRec('rec_cool_black', 'top', '블랙', 'Black', 120000),
      mkRec('rec_warm_beige', 'top', '베이지', 'Beige', 120000),
    ];
    const warmRanked = filterWardrobeGapRecommendations(toneFixtures, {
      budget: 'all',
      focus: 'tone',
      skinToneSeason: 'Autumn Warm',
    });
    const coolRanked = filterWardrobeGapRecommendations(toneFixtures, {
      budget: 'all',
      focus: 'tone',
      skinToneSeason: 'Winter Cool',
    });
    assert.equal(warmRanked[0].key, 'rec_warm_beige', 'Warm season must rank beige above black');
    assert.equal(coolRanked[0].key, 'rec_cool_black', 'Cool season must rank black above beige');

    const silhouetteFixtures = [
      mkRec('rec_top', 'top', '차콜', 'Charcoal', 120000),
      mkRec('rec_bottom', 'bottom', '차콜', 'Charcoal', 120000),
      mkRec('rec_outer', 'outer', '차콜', 'Charcoal', 180000),
    ];
    const upperDevRanked = filterWardrobeGapRecommendations(silhouetteFixtures, {
      budget: 'all',
      focus: 'silhouette',
      bodyBuild: 'upper_developed',
    });
    const lowerDevRanked = filterWardrobeGapRecommendations(silhouetteFixtures, {
      budget: 'all',
      focus: 'silhouette',
      bodyBuild: 'lower_developed',
    });
    const slimRanked = filterWardrobeGapRecommendations(silhouetteFixtures, {
      budget: 'all',
      focus: 'silhouette',
      bodyBuild: 'slim',
    });
    assert.equal(upperDevRanked[0].key, 'rec_bottom', 'upper_developed must prioritize bottom/shoes');
    assert.ok(
      lowerDevRanked[0].key === 'rec_outer' || lowerDevRanked[0].key === 'rec_top',
      'lower_developed must prioritize outer/top'
    );
    assert.ok(
      slimRanked[0].key === 'rec_outer' || slimRanked[0].key === 'rec_bottom',
      'slim must prioritize outer/bottom'
    );

    // Empty budget-tier fallback must preserve closest price proximity rather than higher priorityScore
    const expensiveOnly: WardrobeGapRecommendation[] = [
      { ...mkRec('rec_350k', 'outer', '블랙', 'Black', 350000), priorityScore: 99 },
      { ...mkRec('rec_150k', 'outer', '블랙', 'Black', 150000), priorityScore: 50 },
    ];
    const emptyUnder100kFallback = filterWardrobeGapRecommendations(expensiveOnly, {
      budget: 'under100k',
      focus: 'all',
    });
    assert.equal(
      emptyUnder100kFallback[0].key,
      'rec_150k',
      'Empty under100k tier fallback must sort ascending by price proximity'
    );

    const msgs = buildGapAffiliateA2uiMessages({
      activeRec: warmRanked[0],
      filter: { budget: 'under200k', focus: 'tone' },
      skinToneLabel: '가을 웜톤',
      bodySummaryLabel: '슬림 체형',
      lang: 'ko',
    });
    const store = assertValidResolvedA2ui(msgs);
    const surface = Object.values(store.surfaces)[0];
    assert.equal(surface.componentsById['budget_picker']?.component, 'ChoicePicker');
    assert.equal(surface.componentsById['profile_picker']?.component, 'ChoicePicker');
    assert.equal(surface.componentsById['gap_metrics']?.component, 'AtelierMetricStrip');
  });
});

describe('[UPM-STUDIO-03] Track 3D — Studio Outfit Notes 1-Tap Swap Suggestions & Slot Integrity', () => {
  const baseLook: OutfitExplanationData = {
    lookNumber: 1,
    slotNumber: 1,
    slotTagKo: '추천',
    slotTagEn: 'Pick',
    styleKey: 'minimal_daily',
    styleLabelKo: '미니멀 데일리',
    styleLabelEn: 'Minimal Daily',
    title: '데일리 출근 코디',
    isCustomEdited: false,
    overallSummaryKo: '균형 잡힌 데일리 조합이에요.',
    overallSummaryEn: 'Balanced daily look.',
    highlights: [],
    itemReasons: [],
  };

  it('generates deterministic rain, cold, heat, VPL, and rotation swap proposals while excluding inactive garments (C5)', () => {
    // 1. Rain + VPL branches
    const rainyLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'shoes',
          slotLabelKo: '슈즈',
          slotLabelEn: 'SHOES',
          garmentId: 106,
          name: '베이지 스웨이드 스니커즈',
          nameEn: 'Beige Suede Sneakers',
          imageUrl: '/seed/suede-sneakers.webp',
          colorName: '베이지',
          colorHex: '#D2C6B2',
          brand: '',
          isUserPicked: false,
          reasonKo: '가벼운 톤의 스웨이드 스니커즈예요.',
          reasonEn: 'Light suede sneakers.',
        },
        {
          slotKey: 'bottom',
          slotLabelKo: '하의',
          slotLabelEn: 'BOTTOM',
          garmentId: 107,
          name: '화이트 린넨 와이드 팬츠',
          nameEn: 'White Linen Wide Pants',
          imageUrl: '/seed/white-linen.webp',
          colorName: '화이트',
          colorHex: '#F8F8F6',
          brand: '',
          isUserPicked: false,
          reasonKo: '밝은 린넨 하의예요.',
          reasonEn: 'Bright linen trousers.',
        },
      ],
    };

    const rainSuggestions = buildStudioSwapSuggestions({
      data: rainyLook,
      garments: SAMPLE_CLOSET,
      weather: { avgTemp: 13, isRainy: true, precipProb: 80 },
    });
    const rainSwap = rainSuggestions.find((s) => s.reasonType === 'rain');
    assert.ok(rainSwap, 'Must detect suede shoes on rainy day and propose waterproof/leather swap');
    assert.equal(rainSwap.slotKey, 'shoes');
    assert.equal(rainSwap.replacementGarment.id, 105);

    const vplSwap = rainSuggestions.find((s) => s.reasonType === 'vpl');
    assert.ok(vplSwap, 'Must detect bright white bottom and propose dark tonal swap');
    assert.equal(vplSwap.slotKey, 'bottom');
    assert.equal(vplSwap.replacementGarment.id, 104);

    // 2. Cold branch (avgTemp <= 6): must pick active down puffer #108, NEVER archived wool jacket #112
    const coldLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'outer',
          slotLabelKo: '아우터',
          slotLabelEn: 'OUTER',
          garmentId: 999,
          name: '라이트 코튼 바람막이',
          nameEn: 'Light Cotton Windbreaker',
          imageUrl: '/seed/windbreaker.webp',
          colorName: '베이지',
          colorHex: '#CFC4B2',
          brand: '',
          isUserPicked: false,
          reasonKo: '얇은 면 소재 아우터예요.',
          reasonEn: 'Thin cotton windbreaker.',
        },
      ],
    };
    const coldSuggestions = buildStudioSwapSuggestions({
      data: coldLook,
      garments: [
        SAMPLE_CLOSET.find((g) => g.id === 112)!,
        SAMPLE_CLOSET.find((g) => g.id === 108)!,
      ],
      weather: { avgTemp: 2, isRainy: false },
    });
    const coldSwap = coldSuggestions.find((s) => s.reasonType === 'cold');
    assert.ok(coldSwap, 'Must trigger cold warmth swap when avgTemp <= 6');
    assert.equal(coldSwap.replacementGarment.id, 108);
    assert.equal(
      coldSuggestions.some((s) => s.replacementGarment.id === 112),
      false,
      'Archived garments must never be proposed for swap'
    );

    // 3. Heat branch (avgTemp >= 25): wool knit #101 -> breathable cotton/linen top (#102 or #109)
    const heatLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'top',
          slotLabelKo: '상의',
          slotLabelEn: 'TOP',
          garmentId: 101,
          name: '차콜 메리노 크루넥 니트',
          nameEn: 'Charcoal Merino Knit',
          imageUrl: '/seed/charcoal-knit.webp',
          colorName: '차콜',
          colorHex: '#36383B',
          brand: '',
          isUserPicked: false,
          reasonKo: '울 니트예요.',
          reasonEn: 'Wool knit.',
        },
      ],
    };
    const heatSuggestions = buildStudioSwapSuggestions({
      data: heatLook,
      garments: SAMPLE_CLOSET,
      weather: { avgTemp: 28, isRainy: false },
    });
    const heatSwap = heatSuggestions.find((s) => s.reasonType === 'heat');
    assert.ok(heatSwap, 'Must trigger heat breathability swap when avgTemp >= 25');
    assert.ok([102, 109].includes(Number(heatSwap.replacementGarment.id)));

    // 4. Rotation branch (mild weather, no rain/vpl): surfaces low-wear owned alternative
    const mildLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'top',
          slotLabelKo: '상의',
          slotLabelEn: 'TOP',
          garmentId: 102,
          name: '아이보리 코튼 옥스포드 셔츠',
          nameEn: 'Ivory Cotton Oxford Shirt',
          imageUrl: '/seed/ivory-shirt.webp',
          colorName: '아이보리',
          colorHex: '#F4F1EA',
          brand: '',
          isUserPicked: false,
          reasonKo: '깔끔한 셔츠예요.',
          reasonEn: 'Clean shirt.',
        },
      ],
    };
    const rotationSuggestions = buildStudioSwapSuggestions({
      data: mildLook,
      garments: SAMPLE_CLOSET,
      weather: { avgTemp: 16, isRainy: false },
    });
    const rotationSwap = rotationSuggestions.find((s) => s.reasonType === 'rotation');
    assert.ok(rotationSwap, 'Must trigger wardrobe rotation swap in mild conditions');
    assert.equal(rotationSwap.replacementGarment.id, 101);

    const notesMsgs = buildOutfitNotesA2uiMessages({
      data: rainyLook,
      suggestions: rainSuggestions,
      lang: 'ko',
    });
    const notesStore = assertValidResolvedA2ui(notesMsgs);
    const notesSurface = Object.values(notesStore.surfaces)[0];
    assert.equal(notesSurface.componentsById['notes_swaps']?.component, 'ChecklistGroup');

    // Empty suggestions should still render a valid all-clear checklist item
    const clearMsgs = buildOutfitNotesA2uiMessages({
      data: rainyLook,
      suggestions: [],
      lang: 'en',
    });
    assertValidResolvedA2ui(clearMsgs);
  });

  it('enforces fail-closed slot compatibility, ownership, active status, and swimwear-aware onepiece clearing in applyStudioSlotSwap (C4, L-08)', () => {
    const dress = SAMPLE_CLOSET.find((g) => g.id === 110)!;
    const swimsuit = SAMPLE_CLOSET.find((g) => g.id === 111)!;
    const top102 = SAMPLE_CLOSET.find((g) => g.id === 102)!;

    // Rejects prototype-pollution / disallowed slots
    assert.equal(applyStudioSlotSwap({}, '__proto__', 102, SAMPLE_CLOSET).ok, false);
    assert.equal(applyStudioSlotSwap({}, 'constructor', 102, SAMPLE_CLOSET).ok, false);
    assert.equal(applyStudioSlotSwap({}, 'onepiece', 110, SAMPLE_CLOSET).ok, false);

    // Rejects equipping a onepiece dress into top slot (prevents dual-layer collision)
    assert.equal(applyStudioSlotSwap({}, 'top', 110, SAMPLE_CLOSET).ok, false);

    // Rejects unowned or archived garment
    assert.equal(applyStudioSlotSwap({}, 'top', 99999, SAMPLE_CLOSET).ok, false);
    assert.equal(applyStudioSlotSwap({}, 'outer', 112, SAMPLE_CLOSET).ok, false);

    // Swapping top clears non-swimwear onepiece dress
    const clearedDress = applyStudioSlotSwap(
      { top: null, onepiece: dress } as Record<string, GarmentRecord | null>,
      'top',
      102,
      SAMPLE_CLOSET
    );
    assert.equal(clearedDress.ok, true);
    assert.equal(clearedDress.nextSlots.top?.id, top102.id);
    assert.equal(clearedDress.nextSlots.onepiece, null, 'Non-swimwear onepiece must clear on top swap');

    // Swapping top preserves swimwear onepiece
    const keptSwim = applyStudioSlotSwap(
      { top: null, onepiece: swimsuit } as Record<string, GarmentRecord | null>,
      'top',
      102,
      SAMPLE_CLOSET
    );
    assert.equal(keptSwim.ok, true);
    assert.equal(keptSwim.nextSlots.onepiece?.id, swimsuit.id, 'Swimwear onepiece must be preserved');
  });

  it('filters studio swap candidates by thermal tier at 1°C, preserves list order within a tier, and keeps unknown weather unchanged', () => {
    const woolKnit = makeGarment({
      id: 201,
      name: '아이보리 울 니트',
      category: 'top',
      subcategory: 'knit',
      fabric: 'wool',
      min_temp: 0,
      max_temp: 16,
      wear_count: 8,
    });
    const boxyTee = makeGarment({
      id: 202,
      name: '블랙 박시 반팔 티셔츠',
      category: 'top',
      subcategory: 'tshirt',
      fabric: 'cotton',
      min_temp: 14,
      max_temp: 32,
      wear_count: 0,
    });
    const knitLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'top',
          slotLabelKo: '상의',
          slotLabelEn: 'TOP',
          garmentId: 201,
          name: woolKnit.name,
          nameEn: 'Ivory Wool Knit',
          imageUrl: '',
          colorName: '아이보리',
          colorHex: '#F4F1EA',
          brand: '',
          isUserPicked: false,
          reasonKo: '울 니트예요.',
          reasonEn: 'Wool knit.',
        },
      ],
    };

    // At 1°C, tier-3 t-shirt must not replace a wool knit (no candidate left -> no suggestion)
    const blockedTeeSuggestions = buildStudioSwapSuggestions({
      data: knitLook,
      garments: [woolKnit, boxyTee],
      weather: { avgTemp: 1, isRainy: false },
    });
    assert.equal(blockedTeeSuggestions.length, 0);

    // At 1°C, a tier-1 padded coat may replace an outer garment and uses 으로
    const woolCoat = makeGarment({
      id: 203,
      name: '차콜 울 코트',
      category: 'outer',
      subcategory: 'coat',
      fabric: 'wool',
      min_temp: -4,
      max_temp: 12,
      wear_count: 8,
    });
    const paddedCoat = makeGarment({
      id: 204,
      name: '블랙 숏 패딩',
      category: 'outer',
      subcategory: 'short_padding',
      fabric: 'down',
      min_temp: -15,
      max_temp: 8,
      wear_count: 0,
    });
    const coatLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'outer',
          slotLabelKo: '아우터',
          slotLabelEn: 'OUTER',
          garmentId: 203,
          name: woolCoat.name,
          nameEn: 'Charcoal Wool Coat',
          imageUrl: '',
          colorName: '차콜',
          colorHex: '#36383B',
          brand: '',
          isUserPicked: false,
          reasonKo: '울 코트예요.',
          reasonEn: 'Wool coat.',
        },
      ],
    };
    const paddedSuggestions = buildStudioSwapSuggestions({
      data: coatLook,
      garments: [woolCoat, paddedCoat],
      weather: { avgTemp: 1, isRainy: false },
    });
    assert.equal(paddedSuggestions.length, 1);
    assert.equal(paddedSuggestions[0].replacementGarment.id, 204);
    assert.equal(paddedSuggestions[0].labelKo, '덜 입은 블랙 숏 패딩으로 분위기 전환');
    const notesMsgs = buildOutfitNotesA2uiMessages({
      data: coatLook,
      suggestions: paddedSuggestions,
      lang: 'ko',
    });
    const notesSurface = Object.values(assertValidResolvedA2ui(notesMsgs).surfaces)[0];
    const swapItems = notesSurface.dataModel.swapItems as Array<{ swapLabel?: string }>;
    assert.equal(swapItems[0].swapLabel, '블랙 숏 패딩으로 바로 교체');

    // Unknown weather keeps previous behavior
    for (const unknownWeather of [
      null,
      { reading: 'pending', avgTemp: 1 },
      { reading: 'unavailable', avgTemp: 1 },
      { avgTemp: undefined },
    ]) {
      const unknownSuggestions = buildStudioSwapSuggestions({
        data: knitLook,
        garments: [woolKnit, boxyTee],
        weather: unknownWeather,
      });
      assert.equal(unknownSuggestions.length, 1);
      assert.equal(unknownSuggestions[0].replacementGarment.id, 202);
    }

    // Rule 1 (rain): skips tier-3 waterproof shell and prefers tier 1 over tier 2
    const thinOuter = makeGarment({
      id: 301,
      name: '베이지 코튼 자켓',
      category: 'outer',
      subcategory: 'jacket',
      fabric: 'cotton',
      min_temp: 8,
      max_temp: 20,
      wear_count: 8,
    });
    const summerRainShell = makeGarment({
      id: 302,
      name: '여름 방수 쉘',
      category: 'outer',
      subcategory: 'windbreaker',
      water_resistant: 1,
      min_temp: 15,
      max_temp: 28,
      wear_count: 0,
    });
    const mildRainTrench = makeGarment({
      id: 303,
      name: '간절기 방수 트렌치',
      category: 'outer',
      subcategory: 'trench',
      water_resistant: 1,
      min_temp: 6,
      max_temp: 18,
      wear_count: 0,
    });
    const winterRainPadding = makeGarment({
      id: 304,
      name: '겨울 방수 패딩',
      category: 'outer',
      subcategory: 'short_padding',
      water_resistant: 1,
      min_temp: -10,
      max_temp: 8,
      wear_count: 0,
    });
    const outerRainLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'outer',
          slotLabelKo: '아우터',
          slotLabelEn: 'OUTER',
          garmentId: 301,
          name: thinOuter.name,
          nameEn: 'Beige Cotton Jacket',
          imageUrl: '',
          colorName: '베이지',
          colorHex: '#CFC4B2',
          brand: '',
          isUserPicked: false,
          reasonKo: '얇은 면 자켓이에요.',
          reasonEn: 'Thin cotton jacket.',
        },
      ],
    };
    const rainFiltered = buildStudioSwapSuggestions({
      data: outerRainLook,
      garments: [thinOuter, summerRainShell, mildRainTrench, winterRainPadding],
      weather: { avgTemp: 1, isRainy: true, precipProb: 80 },
    });
    assert.equal(rainFiltered[0]?.reasonType, 'rain');
    assert.equal(rainFiltered[0]?.replacementGarment.id, 304);
    assert.equal(rainFiltered[0]?.labelKo, '비 오는 날 대비 겨울 방수 패딩으로 교체');
    assert.equal(
      buildStudioSwapSuggestions({
        data: outerRainLook,
        garments: [thinOuter, summerRainShell],
        weather: { avgTemp: 1, isRainy: true, precipProb: 80 },
      }).length,
      0
    );

    // Rule 2 (cold): skips tier-3 warm-keyword garment when temperature range does not fit
    const thinShirt = makeGarment({
      id: 401,
      name: '화이트 코튼 셔츠',
      category: 'top',
      subcategory: 'shirt',
      fabric: 'cotton',
      min_temp: 10,
      max_temp: 24,
      wear_count: 8,
    });
    const summerKnit = makeGarment({
      id: 402,
      name: '블랙 여름 반팔 니트',
      category: 'top',
      subcategory: 'knit',
      fabric: 'cotton',
      min_temp: 20,
      max_temp: 32,
      wear_count: 0,
    });
    const shirtLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'top',
          slotLabelKo: '상의',
          slotLabelEn: 'TOP',
          garmentId: 401,
          name: thinShirt.name,
          nameEn: 'White Cotton Shirt',
          imageUrl: '',
          colorName: '화이트',
          colorHex: '#F4F4F2',
          brand: '',
          isUserPicked: false,
          reasonKo: '얇은 셔츠예요.',
          reasonEn: 'Thin shirt.',
        },
      ],
    };
    assert.equal(
      buildStudioSwapSuggestions({
        data: shirtLook,
        garments: [thinShirt, summerKnit],
        weather: { avgTemp: 1, isRainy: false },
      }).length,
      0
    );

    // Rule 4 (light bottom): skips tier-3 dark summer pants and respects hasExtremeHeatAlert
    const whiteBottom = makeGarment({
      id: 501,
      name: '화이트 코튼 팬츠',
      category: 'bottom',
      subcategory: 'pants',
      color_name: '화이트',
      min_temp: 0,
      max_temp: 18,
      wear_count: 6,
    });
    const darkLinenBottom = makeGarment({
      id: 502,
      name: '블랙 린넨 팬츠',
      category: 'bottom',
      subcategory: 'pants',
      color_name: '블랙',
      fabric: 'linen',
      min_temp: 20,
      max_temp: 34,
      wear_count: 0,
    });
    const darkThickBottom = makeGarment({
      id: 503,
      name: '블랙 헤비 울 팬츠',
      category: 'bottom',
      subcategory: 'slacks',
      color_name: '블랙',
      fabric: 'wool',
      min_temp: 0,
      max_temp: 18,
      wear_count: 0,
    });
    const whiteBottomLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'bottom',
          slotLabelKo: '하의',
          slotLabelEn: 'BOTTOM',
          garmentId: 501,
          name: whiteBottom.name,
          nameEn: 'White Cotton Pants',
          imageUrl: '',
          colorName: '화이트',
          colorHex: '#FAFAFA',
          brand: '',
          isUserPicked: false,
          reasonKo: '밝은 하의예요.',
          reasonEn: 'Light bottom.',
        },
      ],
    };
    assert.equal(
      buildStudioSwapSuggestions({
        data: whiteBottomLook,
        garments: [whiteBottom, darkLinenBottom],
        weather: { avgTemp: 1, isRainy: false },
      }).length,
      0
    );
    assert.equal(
      buildStudioSwapSuggestions({
        data: whiteBottomLook,
        garments: [whiteBottom, darkThickBottom],
        weather: { avgTemp: 24, isRainy: false, hasExtremeHeatAlert: true },
      }).length,
      0
    );
    assert.equal(
      buildStudioSwapSuggestions({
        data: whiteBottomLook,
        garments: [whiteBottom, darkThickBottom],
        weather: { avgTemp: 24, isRainy: false, hasExtremeHeatAlert: false },
      })[0]?.replacementGarment.id,
      503
    );

    // Rule 5 (rotation): skips tier worse than current garment and keeps list order for equal tier
    const tier2Top = makeGarment({
      id: 601,
      name: '간절기 코튼 니트',
      category: 'top',
      subcategory: 'knit',
      fabric: 'cotton',
      min_temp: 6,
      max_temp: 20,
      wear_count: 8,
    });
    const tier2Alt = makeGarment({
      id: 602,
      name: '네이비 간절기 니트',
      category: 'top',
      subcategory: 'knit',
      fabric: 'cotton',
      min_temp: 6,
      max_temp: 20,
      wear_count: 0,
    });
    const tier1First = makeGarment({
      id: 603,
      name: '차콜 겨울 니트',
      category: 'top',
      subcategory: 'knit',
      fabric: 'wool',
      min_temp: -2,
      max_temp: 14,
      wear_count: 0,
    });
    const tier1Second = makeGarment({
      id: 604,
      name: '블랙 겨울 니트',
      category: 'top',
      subcategory: 'knit',
      fabric: 'wool',
      min_temp: -2,
      max_temp: 14,
      wear_count: 0,
    });
    assert.equal(
      buildStudioSwapSuggestions({
        data: knitLook,
        garments: [woolKnit, tier2Alt],
        weather: { avgTemp: 1, isRainy: false },
      }).length,
      0
    );
    const tier2KnitLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          ...knitLook.itemReasons[0],
          garmentId: 601,
          name: tier2Top.name,
        },
      ],
    };
    const bestTierRotation = buildStudioSwapSuggestions({
      data: tier2KnitLook,
      garments: [tier2Top, tier2Alt, tier1First, tier1Second],
      weather: { avgTemp: 1, isRainy: false },
    });
    assert.equal(bestTierRotation[0]?.replacementGarment.id, 603);

    // Forwards isSnowy and hasSnowIceAlert into classifyItemThermalTier
    const sneakers = makeGarment({
      id: 701,
      name: '그레이 스니커즈',
      category: 'shoes',
      subcategory: 'sneakers',
      min_temp: 7,
      max_temp: 20,
      wear_count: 8,
    });
    const derby = makeGarment({
      id: 702,
      name: '블랙 더비',
      category: 'shoes',
      subcategory: 'derby',
      min_temp: 7,
      max_temp: 20,
      wear_count: 0,
    });
    const boots = makeGarment({
      id: 703,
      name: '블랙 윈터 부츠',
      category: 'shoes',
      subcategory: 'boots',
      min_temp: 7,
      max_temp: 20,
      wear_count: 0,
    });
    const shoesLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'shoes',
          slotLabelKo: '슈즈',
          slotLabelEn: 'SHOES',
          garmentId: 701,
          name: sneakers.name,
          nameEn: 'Grey Sneakers',
          imageUrl: '',
          colorName: '그레이',
          colorHex: '#888888',
          brand: '',
          isUserPicked: false,
          reasonKo: '스니커즈예요.',
          reasonEn: 'Sneakers.',
        },
      ],
    };
    const withoutAlertSuggestions = buildStudioSwapSuggestions({
      data: shoesLook,
      garments: [sneakers, derby, boots],
      weather: { avgTemp: 0, isSnowy: true, hasSnowIceAlert: false },
    });
    assert.equal(withoutAlertSuggestions[0]?.replacementGarment.id, 702);
    const withoutSnowSuggestions = buildStudioSwapSuggestions({
      data: shoesLook,
      garments: [sneakers, derby, boots],
      weather: { avgTemp: 0, isSnowy: false, hasSnowIceAlert: true },
    });
    assert.equal(withoutSnowSuggestions[0]?.replacementGarment.id, 702);
    const snowSuggestions = buildStudioSwapSuggestions({
      data: shoesLook,
      garments: [sneakers, derby, boots],
      weather: { avgTemp: 0, isSnowy: true, hasSnowIceAlert: true },
    });
    assert.equal(snowSuggestions[0]?.replacementGarment.id, 703);

    // Rule 3 (heat): skips tier-3 candidates at 35°C and still suggests a linen shirt
    const heatWoolKnit = makeGarment({
      id: 801,
      name: '차콜 울 니트',
      category: 'top',
      subcategory: 'knit',
      fabric: 'wool',
      min_temp: 0,
      max_temp: 16,
      wear_count: 8,
    });
    const fleeceTee = makeGarment({
      id: 802,
      name: '블랙 코튼 기모 티셔츠',
      category: 'top',
      subcategory: 'tshirt',
      fabric: 'cotton fleece',
      min_temp: 4,
      max_temp: 18,
      wear_count: 0,
    });
    const linenShirt = makeGarment({
      id: 803,
      name: '화이트 린넨 셔츠',
      category: 'top',
      subcategory: 'shirt',
      fabric: 'linen',
      min_temp: 22,
      max_temp: 36,
      wear_count: 0,
    });
    const heatWoolLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'top',
          slotLabelKo: '상의',
          slotLabelEn: 'TOP',
          garmentId: 801,
          name: heatWoolKnit.name,
          nameEn: 'Charcoal Wool Knit',
          imageUrl: '',
          colorName: '차콜',
          colorHex: '#36383B',
          brand: '',
          isUserPicked: false,
          reasonKo: '울 니트예요.',
          reasonEn: 'Wool knit.',
        },
      ],
    };
    assert.equal(
      buildStudioSwapSuggestions({
        data: heatWoolLook,
        garments: [heatWoolKnit, fleeceTee],
        weather: { avgTemp: 35, isRainy: false },
      }).length,
      0
    );
    const heatLinenSuggestions = buildStudioSwapSuggestions({
      data: heatWoolLook,
      garments: [heatWoolKnit, linenShirt],
      weather: { avgTemp: 35, isRainy: false },
    });
    assert.equal(heatLinenSuggestions.length, 1);
    assert.equal(heatLinenSuggestions[0]?.reasonType, 'heat');
    assert.equal(heatLinenSuggestions[0]?.replacementGarment.id, 803);

    // Rule 4 (light bottom): skips tier-2 dark bottom when wearing a tier-1 light winter bottom
    const whiteWinterBottom = makeGarment({
      id: 504,
      name: '아이보리 울 윈터 팬츠',
      category: 'bottom',
      subcategory: 'slacks',
      color_name: '아이보리',
      fabric: 'wool',
      min_temp: -5,
      max_temp: 12,
      wear_count: 6,
    });
    const darkMidBottom = makeGarment({
      id: 505,
      name: '차콜 간절기 슬랙스',
      category: 'bottom',
      subcategory: 'slacks',
      color_name: '차콜',
      fabric: 'cotton',
      min_temp: 6,
      max_temp: 20,
      wear_count: 0,
    });
    const whiteWinterBottomLook: OutfitExplanationData = {
      ...baseLook,
      itemReasons: [
        {
          slotKey: 'bottom',
          slotLabelKo: '하의',
          slotLabelEn: 'BOTTOM',
          garmentId: 504,
          name: whiteWinterBottom.name,
          nameEn: 'Ivory Wool Winter Pants',
          imageUrl: '',
          colorName: '아이보리',
          colorHex: '#F4F1EA',
          brand: '',
          isUserPicked: false,
          reasonKo: '밝은 겨울 하의예요.',
          reasonEn: 'Light winter bottom.',
        },
      ],
    };
    assert.equal(
      buildStudioSwapSuggestions({
        data: whiteWinterBottomLook,
        garments: [whiteWinterBottom, darkMidBottom],
        weather: { avgTemp: 1, isRainy: false },
      }).length,
      0
    );

    // Travel packing A2UI swapLabel uses withRo
    const packingMsgs = buildTravelPackingA2uiMessages({
      listId: 9,
      destination: 'Seoul',
      climate: 'cold',
      totalDays: 2,
      items: [
        {
          key: 'g-203',
          garment_id: 203,
          name: woolCoat.name,
          category: 'outer',
          packed: false,
        },
      ],
      ownedGarments: [woolCoat, paddedCoat],
      unwashedIds: new Set([203]),
      lang: 'ko',
    });
    const packingSurface = Object.values(assertValidResolvedA2ui(packingMsgs).surfaces)[0];
    const checklistItems = packingSurface.dataModel.checklistItems as Array<{ swapLabel?: string }>;
    assert.equal(checklistItems[0].swapLabel, '블랙 숏 패딩으로 1탭 교체');
  });
});

describe('Wave 3 Variant B Humanizer Copy & Editorial Maison CSS Guardrails', () => {
  it('keeps customer-facing Wave 3 UI and emitted A2UI dataModels free of internal protocol jargon and AI clichés', () => {
    const uiFiles = [
      'src/components/shopping/StoreQuickCheckA2uiAccordion.tsx',
      'src/components/TravelPackingSheet.tsx',
      'src/components/GapAffiliateSheet.tsx',
      'src/components/studio/OutfitExplanationPopup.tsx',
    ];
    const forbiddenCustomerCopy = [
      '누끼',
      '원천 차단',
      '파편화된',
      '혁신적',
      '압도적',
      'effortlessly',
      'seamless',
      'cutting-edge',
    ];

    for (const rel of uiFiles) {
      const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      for (const word of forbiddenCustomerCopy) {
        assert.equal(
          text.toLowerCase().includes(word.toLowerCase()),
          false,
          `Forbidden Humanizer copy "${word}" found in ${rel}`
        );
      }
      // Customer-facing JSX strings (excluding JSX comments) must never display raw protocol name "A2UI"
      const withoutComments = text.replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
      assert.equal(
        />[^<]*A2UI[^<]*</.test(withoutComments),
        false,
        `Internal protocol term "A2UI" leaked into customer UI JSX in ${rel}`
      );
    }

    // Also verify zero customer-facing "A2UI" text inside serialized dataModels emitted by all Wave 3 builders
    const baseRecs = analyzeWardrobeGaps(SAMPLE_CLOSET.slice(0, 2), 3);
    const builderOutputs = [
      buildShoppingDecisionA2uiSurface({
        checkId: 1,
        candidate: { candidate_name: '차콜 니트', category: 'top', price: 89000 },
        analysis: { verdict: 'skip', similarCount: 1, maxSimilarity: 85, similarItems: [], pairingOutfits: [] },
        lang: 'ko',
      }),
      buildTravelPackingA2uiSurface({
        list: { id: 1, destination: '교토', climate: 'mild', items: [] },
        garments: SAMPLE_CLOSET,
        unwashedGarmentIds: [],
        lang: 'ko',
      }),
      buildStoreQuickCheckA2uiMessages({
        candidateName: 'Charcoal Knit',
        category: 'top',
        subcategory: 'knit',
        colorName: 'Charcoal',
        colorHex: '#333333',
        price: 89000,
        verdict: 'skip',
        similarCount: 1,
        maxSimilarity: 82,
        similarItems: [],
        lang: 'en',
      }),
      buildTravelPackingA2uiMessages({
        listId: 1,
        destination: 'Kyoto',
        climate: 'mild',
        totalDays: 3,
        items: [],
        ownedGarments: SAMPLE_CLOSET,
        unwashedIds: new Set(),
        lang: 'en',
      }),
      buildGapAffiliateA2uiMessages({
        activeRec: baseRecs[0],
        filter: { budget: 'all', focus: 'all' },
        lang: 'ko',
      }),
      buildOutfitNotesA2uiMessages({
        data: {
          lookNumber: 1,
          slotNumber: 1,
          slotTagKo: '추천',
          slotTagEn: 'Pick',
          styleKey: 'minimal_daily',
          styleLabelKo: '미니멀 데일리',
          styleLabelEn: 'Minimal Daily',
          title: '데일리 코디',
          isCustomEdited: false,
          overallSummaryKo: '균형 잡힌 조합이에요.',
          overallSummaryEn: 'Balanced look.',
          highlights: [],
          itemReasons: [],
        },
        suggestions: [],
        lang: 'ko',
      }),
    ];
    for (const msgs of builderOutputs) {
      for (const msg of msgs) {
        const dm = (msg as { createSurface?: { dataModel?: unknown } }).createSurface?.dataModel;
        assert.equal(
          /\ba2ui\b/i.test(JSON.stringify(dm || {})),
          false,
          'Internal protocol term "A2UI" must not appear inside customer-facing builder dataModel'
        );
      }
    }

    const editorialCss = fs.readFileSync(
      path.join(REPO_ROOT, 'src/styles/a2uiEditorialDecision.css'),
      'utf8'
    );
    assert.ok(editorialCss.includes('word-break: keep-all'));
    assert.ok(editorialCss.includes('font-variant-numeric: tabular-nums'));
    assert.ok(editorialCss.includes("[data-theme='dark']"));
    assert.ok(editorialCss.includes('width: 44px'));
  });
});
