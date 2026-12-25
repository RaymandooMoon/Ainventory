import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ATELIER_CATALOG_ID, applyA2uiMessages, canInvokeAtelierFunction, createInitialA2uiStoreState,
  getByJsonPointer, hydrateAuthorizedGarmentsInDataModel, isSafeA2uiUrl, isSafeSwapSlotKey,
  parseA2uiStreamChunk, sanitizeA2uiError, sanitizePlainRecord, setByJsonPointerImmutable,
  validateA2uiMessage, type AuthorizedGarmentSummary,
} from '../../src/a2ui/index.ts';
import { buildTripPackingList } from '../../server/engine.js';
import {
  applyStudioSlotSwap, buildStudioSwapSuggestions,
  findCleanPackingReplacement, resolveTravelClimateSummary,
} from '../../src/services/a2uiDecisionSurfaces.ts';
import { buildClosetA2uiMessages, sanitizeA2uiStreamError } from '../../server/a2uiClosetBuilder.js';
import { buildShoppingDecisionA2uiSurface } from '../../server/a2uiDecisionBuilder.js';
import { normalizeClosetAiSessionId } from '../../server/closetAiChatService.js';
import { executeClosetAiA2uiAction } from '../../src/components/ai/closetAiA2uiActions.ts';
import {
  buildClosetAiHistoryStorageKey, clearCachedClosetAiHistory, formatClosetAiBubbleText,
  formatClosetChatTimestamp, loadCachedClosetAiHistory, removeCachedSession,
  saveCachedClosetAiHistory, upsertCachedSessionMessages,
} from '../../src/services/closetAiHistoryStore.ts';
import {
  analyzeWardrobeGaps, filterWardrobeGapRecommendations, isSafeAffiliateStoreUrl,
  type WardrobeGapRecommendation,
} from '../../src/services/wardrobeGapEngine.ts';
import type { GarmentRecord } from '../../src/contracts/carbonDesignContract.ts';
import { PACKING_GARMENTS, SAMPLE_CLOSET, makeItemReason, makeLookData } from '../helpers/aiUnitHelpers.ts';
import { createMemoryStorage } from '../helpers/b17UnitSetup.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('A2UI 1.0 Core & Decision Security Guards', () => {
  it('blocks prototype pollution in JSON Pointers and preserves immutability', () => {
    const base = Object.freeze({ nested: Object.freeze({ ok: true }) });
    assert.equal(setByJsonPointerImmutable(base, '/__proto__/polluted', true).ok, false);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    const updated = setByJsonPointerImmutable(base, '/nested/count', 3);
    assert.equal(updated.ok, true);
    assert.notEqual(updated.dataModel, base);
    assert.equal(getByJsonPointer(updated.dataModel, '/nested/count'), 3);
    assert.equal(getByJsonPointer(base, '/nested/count'), undefined);
  });

  it('Wave 0 Quick-Win Bug Fixes Verification', () => {
    const cool = buildTripPackingList({
      destination: '서울', startDate: '2026-11-01', endDate: '2026-11-02',
      climate: 'cool', garments: PACKING_GARMENTS,
    });
    assert.equal(cool.items[0]?.packed, false);
    assert.equal(cool.items[0]?.checked, false);
    assert.equal(cool.items.find((i) => i.category === 'top')?.name, '메리노 니트');
    const rainy = buildTripPackingList({
      destination: '도쿄', startDate: '2026-06-10', endDate: '2026-06-12',
      climate: 'rainy', garments: PACKING_GARMENTS,
    });
    assert.equal(
      rainy.items.some((i) => i.key === 'essential-umbrella' && !i.packed && !i.checked),
      true
    );
  });

  it('blocks nested unsafe URLs, traversal/prefix-boundary URLs, nested array __proto__, and preserves rarityTier on hydration', () => {
    const nested = validateA2uiMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 's', catalogId: ATELIER_CATALOG_ID,
        components: [{ id: 'r', component: 'AtelierOutfitCard', garments: [{ id: 101, imageUrl: 'javascript:alert(1)' }] }],
      },
    });
    assert.equal(nested.error?.code, 'UNSAFE_URL');

    const rejectedMessages: Array<[unknown, string]> = [
      [{ version: '0.9', createSurface: { surfaceId: 's1', catalogId: ATELIER_CATALOG_ID } }, 'UNSUPPORTED_VERSION'],
      [{ version: '1.0', createSurface: { surfaceId: 's1', catalogId: ATELIER_CATALOG_ID, theme: { primaryColor: '#ff00ff' } } }, 'VALIDATION_FAILED'],
      [{ version: '1.0', createSurface: { surfaceId: 's1', catalogId: 'https://evil.example/catalog.json' } }, 'UNAPPROVED_CATALOG'],
      [{ version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 'x', component: 'RawHtmlScript' }] } }, 'UNAPPROVED_COMPONENT'],
      [{ version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 'btn', component: 'Button', href: 'javascript:alert(1)' }] } }, 'UNSAFE_URL'],
      [{ version: '1.0', updateDataModel: { surfaceId: 's1', path: '/a' } }, 'VALIDATION_FAILED'],
    ];
    for (const [msg, code] of rejectedMessages) {
      const res = validateA2uiMessage(msg);
      assert.deepEqual([res.ok, res.error?.code], [false, code], code);
    }

    const urlCases: Array<[string, boolean]> = [
      ['/uploads/clean.webp', true], ['/uploads/user1-coat.webp', true],
      ['https://example.com:443/item.webp', true], ['https://github.com/RaymandooMoon/Ainventory', true],
      ['/app', true], ['/app/closet?tab=1', true],
      ['/uploads/../etc/passwd', false], ['/uploads/%2e%2e/secret.txt', false],
      ['/uploads/foo\\bar.png', false], ['/app-evil', false],
      ['https://example.com:8443/item.webp', false], ['https://u:p@example.com/x', false],
      ['http://example.com/item.webp', false], ['//evil.example/a', false],
      ['javascript:void(0)', false],
    ];
    for (const [url, ok] of urlCases) {
      assert.equal(isSafeA2uiUrl(url), ok, url);
    }

    const cleaned = sanitizePlainRecord(JSON.parse('{"rows":[[{"__proto__":{"polluted":true},"safe":1}]]}'));
    const inner = (cleaned.rows as unknown[][])[0][0] as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(inner, '__proto__'), false);
    assert.equal(inner.safe, 1);

    const allowed = new Map<number, AuthorizedGarmentSummary>([[101, {
      id: 101, name: '차콜 울 코트', brand: 'Lemaire', category: 'outer',
      image_url: '/seed/charcoal-coat.webp', wear_count: 2,
      rarity: { tier: 'iconic', labelKo: '아이코닉', labelEn: 'Iconic' },
    }]]);
    const h = hydrateAuthorizedGarmentsInDataModel({
      garmentIds: [101, 9999],
      garments: [
        { id: 101, name: 'Spoofed', imageUrl: 'https://evil.example/x.png', image_url: 'javascript:alert(1)' },
        { id: 999, name: 'Foreign' },
      ],
      garment: { id: 101, name: 'Spoofed' },
      topSimilarGarmentId: 999,
    }, allowed);
    assert.deepEqual(h.garmentIds, [101]);
    assert.equal((h.garments as Array<Record<string, unknown>>)[0].rarityTier, 'iconic');
    assert.equal((h.garments as Array<Record<string, unknown>>)[0].image_url, '/seed/charcoal-coat.webp');
    assert.equal((h.garment as Record<string, unknown>).name, '차콜 울 코트');
    assert.equal(h.topSimilarGarmentId, null);
  });

  it('deletes keys via explicit null updateDataModel and removes surfaces on deleteSurface', () => {
    const s1 = applyA2uiMessages(createInitialA2uiStoreState(), [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'closet_ai_turn_1', catalogId: ATELIER_CATALOG_ID, sendDataModel: true,
          components: [{ id: 'root', component: 'Column', children: [] }],
          dataModel: { outfit: { title: '비 오는 날 출근 코디', tempNote: '12°C' } },
        },
      },
      { version: '1.0', updateDataModel: { surfaceId: 'closet_ai_turn_1', path: '/outfit/tempNote', value: null } },
    ], 1000);
    assert.equal(s1.errors.length, 0);
    assert.equal(getByJsonPointer(s1.surfaces.closet_ai_turn_1.dataModel, '/outfit/title'), '비 오는 날 출근 코디');
    assert.equal(getByJsonPointer(s1.surfaces.closet_ai_turn_1.dataModel, '/outfit/tempNote'), undefined);
    const s2 = applyA2uiMessages(s1, [{ version: '1.0', deleteSurface: { surfaceId: 'closet_ai_turn_1' } }]);
    assert.deepEqual([s2.surfaceOrder.length, s2.surfaces.closet_ai_turn_1], [0, undefined]);
  });

  it('ignores SSE keepalive comments, event/id metadata, and blank lines in parseA2uiStreamChunk', () => {
    const parsed = parseA2uiStreamChunk('', ': ping\nevent: message\nid: 1\n\ndata: {"ok":true}\n\n');
    assert.deepEqual(parsed, { remainder: '', events: [{ ok: true }], parseErrors: [] });
  });

  it('enforces caller permissions, user-activation gates, and safe swap slot keys', () => {
    const gateCases: Array<[string, 'agent' | 'renderer', boolean, boolean, string | undefined]> = [
      ['equipOutfitInStudio', 'agent', false, true, undefined],
      ['saveRecommendedOutfit', 'agent', true, false, 'CALLER_FORBIDDEN'],
      ['saveRecommendedOutfit', 'renderer', false, false, 'USER_ACTIVATION_REQUIRED'],
      ['saveRecommendedOutfit', 'renderer', true, true, undefined],
      ['approveDirective', 'agent', false, false, 'CALLER_FORBIDDEN'],
      ['approveDirective', 'renderer', true, true, undefined],
      ['swapOutfitSlot', 'agent', true, false, 'CALLER_FORBIDDEN'],
      ['swapOutfitSlot', 'renderer', false, false, 'USER_ACTIVATION_REQUIRED'],
      ['swapOutfitSlot', 'renderer', true, true, undefined],
      ['selectDecisionOption', 'agent', false, false, 'CALLER_FORBIDDEN'],
      ['selectDecisionOption', 'renderer', false, true, undefined],
    ];
    for (const [fn, role, activated, ok, code] of gateCases) {
      const res = canInvokeAtelierFunction(fn, role, activated);
      assert.deepEqual([res.ok, res.code], [ok, code], `${fn}:${role}:${activated}`);
    }

    const slotCases: Array<[string, boolean]> = [
      ['top', true], ['bottom', true], ['shoes', true], ['outer', true], ['acc_bag', true],
      ['__proto__', false], ['constructor', false], ['prototype', false],
      ['onepiece', false], ['arbitrary_slot', false],
    ];
    for (const [slot, ok] of slotCases) {
      assert.equal(isSafeSwapSlotKey(slot), ok, slot);
    }
  });

  it('strips stack traces and masks internal DB/VPC/path details in A2UI and SSE errors', () => {
    const sanitized = sanitizeA2uiError(new Error('Boom at /home/antigravity/secret/file.ts:42\n  at stackLine'), 's1');
    assert.deepEqual([
      sanitized.code, sanitized.surfaceId,
      sanitized.message.includes('/home/antigravity'), sanitized.message.includes('stackLine'),
    ], ['RUNTIME_ERROR', 's1', false, false]);

    const maskedDb = sanitizeA2uiStreamError(new Error('password authentication failed for user "postgres" at 10.0.1.4:5432'), 'en');
    assert.equal(maskedDb, 'Could not complete Closet AI response. Please try again.');
    assert.deepEqual([maskedDb.includes('postgres'), maskedDb.includes('10.0.1.4')], [false, false]);

    const maskedPath = sanitizeA2uiStreamError(new Error('TypeError at /home/antigravity/server/closetAiChatService.js:44'), 'ko');
    assert.equal(maskedPath, '옷장 AI 응답을 마무리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    assert.deepEqual([maskedPath.includes('/home/antigravity'), maskedPath.includes(':44')], [false, false]);
  });

  it('strips unauthorized swapGarmentId fail-closed during dataModel hydration (L-03)', () => {
    const allowed = new Map([[102, {
      id: 102, name: '아이보리 셔츠', category: 'top', image_url: '/seed/ivory-shirt.webp',
    }]]);
    const h = hydrateAuthorizedGarmentsInDataModel({
      checklistItems: [
        { key: 'ok', swapGarmentId: 102, swapLabel: 'Swap' },
        { key: 'bad', swapGarmentId: 999999, swapLabel: 'Evil' },
      ],
    }, allowed) as { checklistItems: Array<Record<string, unknown>> };
    assert.equal(h.checklistItems[0].swapGarmentId, 102);
    assert.equal(h.checklistItems[1].swapGarmentId, undefined);
    assert.equal(h.checklistItems[1].swapLabel, undefined);
  });

  it('prevents prototype-chain climate injection (M-02) and blocks socks/underwear-to-accessory swaps (C4)', () => {
    assert.equal(resolveTravelClimateSummary('constructor').key, 'mild');
    assert.equal(resolveTravelClimateSummary('__proto__').en, 'Mild · ~16°C');
    const bagAndSocks = [SAMPLE_CLOSET[12], SAMPLE_CLOSET[13]];
    assert.equal(findCleanPackingReplacement(114, 'socks', bagAndSocks, new Set([114]), new Set([114])), null);
    assert.equal(findCleanPackingReplacement(901, 'underwear', bagAndSocks, new Set([901]), new Set([901])), null);
    assert.equal(findCleanPackingReplacement(103, 'outer', [SAMPLE_CLOSET[11], SAMPLE_CLOSET[7]], new Set([103]), new Set<number>())?.id, 108);
  });

  it('enforces strict HTTPS affiliate domain + path allowlist and rejects open redirectors & control chars (M-05)', () => {
    const cases: Array<[string, boolean]> = [
      ['https://www.musinsa.com/search/goods?keyword=knit', true], ['https://search.29cm.co.kr/?keyword=loafer', true],
      ['https://www.ssg.com/search.ssg?query=coat', true], ['https://www.google.com/search?q=blazer', true],
      ['http://www.musinsa.com/search/goods', false], ['javascript:alert(1)', false],
      ['data:text/html,<h1>x</h1>', false], ['https://user:pass@www.musinsa.com/x', false],
      ['https://www.musinsa.com:8443/x', false], ['https://www.musinsa.com.evil.example/phish', false],
      ['https://www.google.com/url?q=https://evil.example', false],
      ['https://www.musinsa.com/app/redirect?next=evil', false],
      ['https://www.ssg.com/evil/path', false], ['https://www.google.com/search?q=coat\r\nX-Injected:1', false],
    ];
    for (const [url, ok] of cases) {
      assert.equal(isSafeAffiliateStoreUrl(url), ok, url);
    }
  });

  it('swaps studio slots excluding inactive garments (C5) and enforces swimwear rules', () => {
    const cold = buildStudioSwapSuggestions({
      data: makeLookData([makeItemReason('outer', 999, '라이트 바람막이', '베이지', '#CFC4B2')]),
      garments: [SAMPLE_CLOSET[11], SAMPLE_CLOSET[7]],
      weather: { avgTemp: 2, isRainy: false },
    });
    assert.equal(cold.find((s) => s.reasonType === 'cold')?.replacementGarment.id, 108);
    assert.equal(cold.some((s) => s.replacementGarment.id === 112), false);

    const blocked: Array<[string, number]> = [
      ['__proto__', 102], ['constructor', 102], ['prototype', 102], ['onepiece', 110],
      ['top', 110], ['top', 99999], ['outer', 112],
    ];
    for (const [slot, id] of blocked) {
      assert.equal(applyStudioSlotSwap({}, slot, id, SAMPLE_CLOSET).ok, false, `${slot}:${id}`);
    }
    const dress = { top: null, onepiece: SAMPLE_CLOSET[9] } as Record<string, GarmentRecord | null>;
    const cleared = applyStudioSlotSwap(dress, 'top', 102, SAMPLE_CLOSET);
    assert.deepEqual([cleared.ok, cleared.nextSlots.top?.id, cleared.nextSlots.onepiece], [true, 102, null]);
    const swim = { top: null, onepiece: SAMPLE_CLOSET[10] } as Record<string, GarmentRecord | null>;
    const kept = applyStudioSlotSwap(swim, 'top', 102, SAMPLE_CLOSET);
    assert.deepEqual([kept.ok, kept.nextSlots.onepiece?.id], [true, 111]);
  });

  it('disables dead actions and excludes data: URLs in buildShoppingDecisionA2uiSurface', () => {
    const serverSkip = buildShoppingDecisionA2uiSurface({
      checkId: 41,
      candidate: {
        candidate_name: '차콜 메리노 니트', category: 'top', subcategory: 'knit',
        color_name: '차콜', color_hex: '#36383B', price: 89000,
        image_url: 'data:image/webp;base64,SHOULD_NOT_ENTER_DATA_MODEL',
      },
      analysis: {
        verdict: 'skip', similarCount: 2, maxSimilarity: 88, estimatedCpw10Wears: 8900,
        similarItems: [{ id: 101, name: '차콜 메리노 크루넥 니트', wear_count: 0, similarity: 88 }],
        pairingOutfits: [{ key: 'work', label: '출근 단정 코디', existingItems: [{ id: 103 }, { id: 104 }, { id: 105 }] }],
      },
      lang: 'ko',
    });
    const raw = JSON.stringify(serverSkip);
    assert.deepEqual([raw.includes('data:image/webp'), raw.includes('₩8,900'), raw.includes('+35 XP')], [false, true, true]);
    const store = applyA2uiMessages(createInitialA2uiStoreState(), serverSkip as never);
    const pairingCard = Object.values(store.surfaces)[0].componentsById.pairing_outfit_card as Record<string, unknown>;
    assert.deepEqual([pairingCard.saveAction, pairingCard.logWearAction], [null, null]);
  });

  it('enforces budget caps, tone/body-shape ranking, and empty-tier proximity fallback (C2, C5)', () => {
    const baseRecs = analyzeWardrobeGaps(SAMPLE_CLOSET.slice(0, 2), 7);
    assert.equal(filterWardrobeGapRecommendations(baseRecs, { budget: 'under100k' }).every((r) => r.estimatedPriceKrw <= 100000), true);
    assert.equal(filterWardrobeGapRecommendations(baseRecs, { budget: 'under200k' }).every((r) => r.estimatedPriceKrw <= 200000), true);
    const mkRec = (
      key: string, category: WardrobeGapRecommendation['category'],
      colorNameKo: string, colorNameEn: string, estimatedPriceKrw: number, priorityScore = 80
    ): WardrobeGapRecommendation => ({ ...baseRecs[0], key, category, colorNameKo, colorNameEn, estimatedPriceKrw, priorityScore });
    const toneFixtures = [
      mkRec('rec_cool_black', 'top', '블랙', 'Black', 120000),
      mkRec('rec_warm_beige', 'top', '베이지', 'Beige', 120000),
    ];
    assert.equal(filterWardrobeGapRecommendations(toneFixtures, { budget: 'all', focus: 'tone', skinToneSeason: 'Autumn Warm' })[0].key, 'rec_warm_beige');
    assert.equal(filterWardrobeGapRecommendations(toneFixtures, { budget: 'all', focus: 'tone', skinToneSeason: 'Winter Cool' })[0].key, 'rec_cool_black');
    const shapeFixtures = [
      mkRec('rec_top', 'top', '차콜', 'Charcoal', 120000),
      mkRec('rec_bottom', 'bottom', '차콜', 'Charcoal', 120000),
      mkRec('rec_outer', 'outer', '차콜', 'Charcoal', 180000),
    ];
    assert.equal(filterWardrobeGapRecommendations(shapeFixtures, { budget: 'all', focus: 'silhouette', bodyBuild: 'upper_developed' })[0].key, 'rec_bottom');
    assert.equal(['rec_outer', 'rec_top'].includes(filterWardrobeGapRecommendations(shapeFixtures, { budget: 'all', focus: 'silhouette', bodyBuild: 'lower_developed' })[0].key), true);
    assert.equal(['rec_outer', 'rec_bottom'].includes(filterWardrobeGapRecommendations(shapeFixtures, { budget: 'all', focus: 'silhouette', bodyBuild: 'slim' })[0].key), true);
    const fallback = filterWardrobeGapRecommendations(
      [mkRec('rec_350k', 'outer', '블랙', 'Black', 350000, 99), mkRec('rec_150k', 'outer', '블랙', 'Black', 150000, 50)],
      { budget: 'under100k', focus: 'all' }
    );
    assert.equal(fallback[0].key, 'rec_150k');
  });

  it('validates session IDs, isolates/deletes per-user history, and neutralizes repetition-loop replies', () => {
    assert.deepEqual([
      normalizeClosetAiSessionId('cai_0123456789abcdef'),
      normalizeClosetAiSessionId('short'),
      normalizeClosetAiSessionId('../escape/id'),
    ], ['cai_0123456789abcdef', null, null]);
    assert.equal(buildClosetAiHistoryStorageKey(null), 'ainventory_closet_ai_history_v1:guest');

    const store = createMemoryStorage();
    const empty = loadCachedClosetAiHistory(42, store);
    const s1 = {
      id: 'cai_session_1001', closetKey: 'user_42', title: '오늘 출근 코디',
      lastMessagePreview: '조합입니다.', messageCount: 1,
      createdAt: '2026-12-06T08:00:00.000Z', updatedAt: '2026-12-06T08:01:00.000Z',
    };
    const m1 = [{ id: 'cmsg_1', sessionId: s1.id, role: 'user' as const, content: '추천', suggestedGarmentIds: [], createdAt: '2026-12-06T08:00:00.000Z' }];
    const saved = upsertCachedSessionMessages(empty, s1, m1);
    assert.deepEqual([empty.sessions.length, saved.activeSessionId], [0, s1.id]);
    saveCachedClosetAiHistory(42, saved, store);
    const loaded = loadCachedClosetAiHistory(42, store);
    assert.deepEqual([loaded.activeSessionId, loaded.sessions.length, loaded.messagesBySession[s1.id]?.length], [s1.id, 1, 1]);
    assert.equal(loadCachedClosetAiHistory(99, store).sessions.length, 0);
    const removed = removeCachedSession(loaded, s1.id);
    assert.deepEqual([removed.activeSessionId, removed.sessions.length, removed.messagesBySession[s1.id]], [null, 0, undefined]);
    clearCachedClosetAiHistory(42, store);
    assert.equal(loadCachedClosetAiHistory(42, store).sessions.length, 0);

    const gMap = new Map([[1132, { name: '블랙 캐시미어 니트', brand: 'Lemaire' }]]);
    const cleaned = formatClosetAiBubbleText('[#1132] 대신 [#1132]의 블랙 무드에 맞춰 '.repeat(12) + '[#', gMap, 'ko');
    assert.deepEqual([cleaned.includes('다시 질문해 주시면'), cleaned.includes('[#1132]')], [true, false]);
  });

  it('formats Closet AI timestamps differently for same year vs prior year', () => {
    const now = new Date(2026, 5, 15, 12, 0);
    const todayIso = new Date(2026, 5, 15, 9, 5).toISOString();
    assert.equal(formatClosetChatTimestamp(todayIso, 'en', now), 'Today 09:05');
    assert.equal(formatClosetChatTimestamp(todayIso, 'ko', now), '오늘 09:05');
    assert.equal(formatClosetChatTimestamp(new Date(2026, 2, 10, 9, 5).toISOString(), 'en', now), '3/10 09:05');
    assert.equal(formatClosetChatTimestamp(new Date(2025, 11, 20, 9, 5).toISOString(), 'ko', now), '2025.12.20');
  });

  it('strips unsafe image URLs, excludes unowned garments, and keeps safe URLs in buildClosetA2uiMessages', () => {
    const res = buildClosetA2uiMessages({
      rawGarments: [
        { ...SAMPLE_CLOSET[0], image_url: 'javascript:alert(1)' },
        { ...SAMPLE_CLOSET[1] },
        { ...SAMPLE_CLOSET[2], image_url: 'https://cdn.ainvtry.com/garments/slacks.webp' },
        { ...SAMPLE_CLOSET[3], image_url: '/uploads/paraboot.webp' },
      ],
      suggestedGarmentIds: [101, 102, 103, 104, 999999],
    });
    const msg = res.messages[0] as unknown as {
      createSurface: { dataModel: { lang: string; outfit: { garments: Array<{ imageUrl: string }> } } };
    };
    assert.deepEqual(
      msg.createSurface.dataModel.outfit.garments.map((g) => g.imageUrl),
      ['', '/seed/ivory-shirt.webp', 'https://cdn.ainvtry.com/garments/slacks.webp', '/uploads/paraboot.webp']
    );
    assert.equal(msg.createSurface.dataModel.lang, 'ko');
    const enRes = buildClosetA2uiMessages({ rawGarments: [{ ...SAMPLE_CLOSET[1] }], suggestedGarmentIds: [102], lang: 'en' });
    assert.equal((enRes.messages[0] as unknown as typeof msg).createSurface.dataModel.lang, 'en');
  });

  it('enforces userActivated fail-closed gate and filters unauthorized garmentIds in executeClosetAiA2uiAction', async () => {
    const equipped: number[][] = [];
    let savedCalls = 0;
    let loggedCalls = 0;
    let passCalls = 0;
    const garmentMap = new Map([
      [101, { id: 101, name: '셔츠' }],
      [0, { id: 0, name: '영' }],
      [1.5, { id: 1.5, name: '소수' }],
    ]);
    const deps = {
      lang: 'ko' as const, garmentMap,
      onEquipOutfitInStudio: (ids: number[]) => { equipped.push(ids); },
      onCloseAfterSelect: () => {}, onMinimizeAfterEquip: () => {}, onSendRefinement: () => {},
      saveOutfitImpl: async () => { savedCalls += 1; return { id: 1, ok: true }; },
      logWearImpl: async () => { loggedCalls += 1; return { id: 2, ok: true }; },
      recordPassImpl: async () => { passCalls += 1; return { persisted: true, checkId: 3 }; },
    };
    for (const [name, payload] of [
      ['saveRecommendedOutfit', { garmentIds: [101] }],
      ['logWearToday', { garmentIds: [101] }],
      ['recordShoppingDecision', { estimatedSavingKrw: 420000 }],
    ] as const) {
      assert.equal(await executeClosetAiA2uiAction(
        { surfaceId: 's', sourceComponentId: 'c', name, userActivated: false, payload }, deps
      ), false, name);
    }
    assert.deepEqual([savedCalls, loggedCalls, passCalls], [0, 0, 0]);

    const ok = await executeClosetAiA2uiAction(
      { surfaceId: 's', sourceComponentId: 'outfit_card', name: 'equipOutfitInStudio', userActivated: true, payload: { garmentIds: [101, 999, 101, 0, 1.5] } },
      deps
    );
    assert.deepEqual([ok, equipped], [true, [[101]]]);
    assert.equal(await executeClosetAiA2uiAction({ surfaceId: 's', sourceComponentId: 'c', name: 'saveRecommendedOutfit', userActivated: true, payload: { garmentIds: [101], title: '미팅' } }, deps), true);
    assert.equal(await executeClosetAiA2uiAction({ surfaceId: 's', sourceComponentId: 'c', name: 'logWearToday', userActivated: true, payload: { garmentIds: [101] } }, deps), true);
    assert.equal(await executeClosetAiA2uiAction({ surfaceId: 's', sourceComponentId: 'c', name: 'recordShoppingDecision', userActivated: true, payload: { candidateName: '블랙 코트', estimatedSavingKrw: 420000 } }, deps), true);
    assert.deepEqual([savedCalls, loggedCalls, passCalls], [1, 1, 1]);
  });

  it('static regression guards confirm Wave 0 fixes across api.ts, worker, CalendarView, AuthenticityCertificateSheet, garmentIngestRoutes, and mcpRemoteServer', () => {
    const checks: Array<[string, string[]]> = [
      ['src/utils/api.ts', ["normalizedPath === '/ai/closet-chat'", "const isAiEndpoint = path.startsWith('/ai/')", 'if (isAiEndpoint && isBrowserOffline)']],
      ['worker/index.js', ["'/api/ai/closet-chat/stream'", "'last-event-id'"]],
      ['src/components/CalendarView.jsx', ['weather_only=1']],
      ['src/components/authenticity/AuthenticityCertificateSheet.tsx', ["submission.status !== 'authentic'", 'data-auth-cert-verdict={submission.status}']],
      ['server/routes/garmentIngestRoutes.js', ['analysis.similarCount ?? analysis.similar_count']],
      ['server/mcpRemoteServer.js', ['name: candidateLabel']],
    ];
    for (const [rel, needles] of checks) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      for (const needle of needles) {
        assert.equal(src.includes(needle), true, `${rel}: missing ${needle}`);
      }
    }
  });
});
