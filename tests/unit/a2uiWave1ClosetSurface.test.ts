import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ATELIER_CATALOG_ID,
  applyA2uiMessages,
  createInitialA2uiStoreState,
  hydrateAuthorizedGarmentsInDataModel,
  isSafeA2uiUrl,
  resolveA2uiValue,
  sanitizePlainRecord,
  validateA2uiMessage,
} from '../../src/a2ui/index.ts';
import { parseSseFrames } from '../../src/services/alwaysOnAiService.ts';
import { executeClosetAiA2uiAction } from '../../src/components/ai/closetAiA2uiActions.ts';
import {
  buildClosetA2uiMessages,
  evaluateChatDuplicateIntent,
  sanitizeA2uiStreamError,
} from '../../server/a2uiClosetBuilder.js';

const ROOT = process.cwd();

const SAMPLE_GARMENTS = [
  {
    id: 101,
    name: '차콜 울 코트',
    brand: 'Lemaire',
    category: 'outer',
    subcategory: 'coat',
    color_name: '블랙',
    color_hex: '#1C1C1E',
    price: 980_000,
    wear_count: 0,
    status: 'active',
    image_url: '/seed/charcoal-coat.webp',
  },
  {
    id: 102,
    name: '아이보리 메리노 니트',
    brand: 'COS',
    category: 'top',
    subcategory: 'knit',
    color_name: '아이보리',
    color_hex: '#F5F2EB',
    price: 165_000,
    wear_count: 4,
    status: 'active',
    image_url: 'javascript:alert(1)', // Must be stripped fail-closed!
  },
  {
    id: 103,
    name: '블랙 울 슬랙스',
    brand: 'Theory',
    category: 'bottom',
    subcategory: 'slacks',
    color_name: '블랙',
    color_hex: '#141416',
    price: 320_000,
    wear_count: 9,
    status: 'active',
    image_url: 'https://cdn.ainvtry.com/garments/slacks.webp',
  },
  {
    id: 104,
    name: '블랙 페니 로퍼',
    brand: 'Paraboot',
    category: 'shoes',
    subcategory: 'loafer',
    color_name: '블랙',
    color_hex: '#111111',
    price: 540_000,
    wear_count: 6,
    status: 'active',
    image_url: '/uploads/paraboot.webp',
  },
];

describe('[UPM-AI-01] Wave 1 A2UI 1.0 Closet Surface Builder, Security Hardening & Variant A Contracts', () => {
  it('builds a valid A2UI 1.0 surface passing strict client validator and strips unsafe image URLs', () => {
    const built = buildClosetA2uiMessages({
      replyText: '비 오는 날 출근 코디를 정리했어요.',
      digest: { items: SAMPLE_GARMENTS.map((g) => ({ id: g.id, name: g.name, brand: g.brand, category: g.category, wearCount: g.wear_count, grade: 'epic' })) },
      rawGarments: SAMPLE_GARMENTS,
      suggestedGarmentIds: [101, 102, 103, 104, 999999],
      message: '오늘 미팅 있는데 비 예보가 있어. 안 입던 코트 살려서 코디해 줘.',
      weather: { tempC: 14, condition: '비 예보' },
      lang: 'ko',
    });

    assert.ok(built.surfaceId);
    assert.equal(built.messages.length, 1);
    const validation = validateA2uiMessage(built.messages[0]);
    assert.equal(validation.ok, true);

    const store = applyA2uiMessages(createInitialA2uiStoreState(), built.messages);
    const surface = store.surfaces[built.surfaceId!];
    assert.ok(surface);
    assert.equal(surface.catalogId, ATELIER_CATALOG_ID);

    const outfitNode = surface.componentsById.outfit_card;
    assert.equal(outfitNode.component, 'AtelierOutfitCard');
    assert.equal(resolveA2uiValue(outfitNode.title, surface.dataModel), '비 오는 날 차분한 미팅 코디');

    const hydrated = resolveA2uiValue(outfitNode.garments, surface.dataModel) as Array<Record<string, unknown>>;
    assert.equal(hydrated.length, 4, 'unowned garment 999999 must be excluded');
    assert.equal(hydrated[0].imageUrl, '/seed/charcoal-coat.webp');
    assert.equal(hydrated[1].imageUrl, '', 'javascript: URL must be stripped');
    assert.equal(hydrated[2].imageUrl, 'https://cdn.ainvtry.com/garments/slacks.webp');
    assert.equal(hydrated[3].imageUrl, '/uploads/paraboot.webp');
  });

  it('detects duplicate purchase intent and appends a validated DuplicateVerdictCard with savings & shopping metadata', () => {
    const dup = evaluateChatDuplicateIntent('42만원 블랙 코트 중복 구매 체크해 줘', SAMPLE_GARMENTS, 'ko');
    assert.ok(dup);
    assert.equal(dup.estimatedSavingKrw, 420_000);
    assert.equal(dup.category, 'outer');
    assert.equal(dup.subcategory, 'coat');
    assert.ok(dup.analysis.similarCount >= 1);

    const built = buildClosetA2uiMessages({
      replyText: '유사한 코트가 이미 있습니다.',
      digest: { items: SAMPLE_GARMENTS.map((g) => ({ id: g.id, name: g.name, brand: g.brand, category: g.category, wearCount: g.wear_count, grade: 'rare' })) },
      rawGarments: SAMPLE_GARMENTS,
      suggestedGarmentIds: [101],
      message: '42만원 블랙 코트 중복 구매 체크해 줘',
      lang: 'ko',
    });

    const validation = validateA2uiMessage(built.messages[0]);
    assert.equal(validation.ok, true);

    const store = applyA2uiMessages(createInitialA2uiStoreState(), built.messages);
    const surface = store.surfaces[built.surfaceId!];
    assert.ok(surface.componentsById.duplicate_card);
    assert.equal(surface.componentsById.duplicate_card.component, 'DuplicateVerdictCard');
    const metrics = resolveA2uiValue(surface.componentsById.duplicate_card.metrics, surface.dataModel) as Array<{ value: string }>;
    assert.ok(metrics.some((m) => m.value.includes('420,000')));
  });

  it('supports bilingual English generation and masks ALL unexpected internal 500 error details over SSE', () => {
    const builtEn = buildClosetA2uiMessages({
      replyText: 'Balanced look ready.',
      digest: { items: SAMPLE_GARMENTS.map((g) => ({ id: g.id, name: g.name, brand: g.brand, category: g.category, wearCount: g.wear_count, grade: 'common' })) },
      rawGarments: SAMPLE_GARMENTS,
      suggestedGarmentIds: [101, 102],
      message: 'Rainy day meeting outfit please',
      weather: { tempC: 12, condition: 'Rain' },
      lang: 'en',
    });

    const store = applyA2uiMessages(createInitialA2uiStoreState(), builtEn.messages);
    const surface = store.surfaces[builtEn.surfaceId!];
    assert.equal(resolveA2uiValue(surface.componentsById.outfit_card.title, surface.dataModel), 'Calm Rainy-Day Meeting Look');

    const dupEn = evaluateChatDuplicateIntent('Should I buy a black coat duplicate?', SAMPLE_GARMENTS, 'en');
    assert.ok(dupEn);
    assert.equal(dupEn.candidateName, 'black coat');

    // Internal DB/VPC/filesystem errors must NEVER leak verbatim to SSE clients
    const maskedDb = sanitizeA2uiStreamError(new Error('password authentication failed for user "postgres" at 10.0.1.4:5432'), 'en');
    assert.equal(maskedDb, 'Could not complete Closet AI response. Please try again.');
    assert.equal(maskedDb.includes('postgres'), false);
    assert.equal(maskedDb.includes('10.0.1.4'), false);

    const maskedPath = sanitizeA2uiStreamError(new Error('TypeError at /home/antigravity/server/closetAiChatService.js:44'), 'ko');
    assert.equal(maskedPath, '옷장 AI 응답을 마무리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    assert.equal(maskedPath.includes('/home/antigravity'), false);
    assert.equal(maskedPath.includes(':44'), false);
  });

  it('blocks nested unsafe URLs, traversal/prefix-boundary URLs, nested array __proto__, and preserves rarityTier on hydration', () => {
    // Nested unsafe URL inside component node must be rejected fail-closed
    const badNestedMsg = {
      version: '1.0',
      createSurface: {
        surfaceId: 'surf_bad_nested',
        catalogId: ATELIER_CATALOG_ID,
        components: [
          {
            id: 'root',
            component: 'AtelierOutfitCard',
            garments: [{ id: 101, imageUrl: 'javascript:alert(1)' }],
          },
        ],
      },
    };
    const nestedRes = validateA2uiMessage(badNestedMsg);
    assert.equal(nestedRes.ok, false);
    assert.equal(nestedRes.error?.code, 'UNSAFE_URL');

    // URL traversal & route boundary hardening
    assert.equal(isSafeA2uiUrl('/uploads/%2e%2e/secret.txt'), false);
    assert.equal(isSafeA2uiUrl('/uploads/foo\\bar.png'), false);
    assert.equal(isSafeA2uiUrl('/app-evil'), false);
    assert.equal(isSafeA2uiUrl('/app'), true);
    assert.equal(isSafeA2uiUrl('/app/closet?tab=1'), true);
    assert.equal(isSafeA2uiUrl('/uploads/clean.webp'), true);

    // Nested array prototype pollution sanitization
    const dirty = JSON.parse('{"rows":[[{"__proto__":{"polluted":true},"safe":1}]]}');
    const cleaned = sanitizePlainRecord(dirty);
    const inner = (cleaned.rows as unknown[][])[0][0] as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(inner, '__proto__'), false);
    assert.equal(inner.safe, 1);

    // Hydration preserves rarityTier, re-hydrates singular garment, and drops unauthorized topSimilarGarmentId
    const allowedMap = new Map([
      [
        101,
        {
          id: 101,
          name: '차콜 울 코트',
          brand: 'Lemaire',
          category: 'outer',
          image_url: '/seed/charcoal-coat.webp',
          wear_count: 2,
          rarity: { tier: 'iconic', labelKo: '아이코닉', labelEn: 'Iconic' },
        },
      ],
    ]);
    const hydrated = hydrateAuthorizedGarmentsInDataModel(
      {
        garments: [{ id: 101, name: 'Spoofed', imageUrl: 'https://evil.example/x.png' }, { id: 999, name: 'Foreign' }],
        garment: { id: 101, name: 'Spoofed' },
        topSimilarGarmentId: 999,
      },
      allowedMap
    );
    const list = hydrated.garments as Array<Record<string, unknown>>;
    assert.equal(list.length, 1);
    assert.equal(list[0].name, '차콜 울 코트');
    assert.equal(list[0].image_url, '/seed/charcoal-coat.webp');
    assert.equal(list[0].rarityTier, 'iconic');
    assert.equal((hydrated.garment as Record<string, unknown>).name, '차콜 울 코트');
    assert.equal(hydrated.topSimilarGarmentId, null);
  });

  it('enforces userActivated fail-closed gate on executeClosetAiA2uiAction and parses split SSE frames accurately', async () => {
    const garmentMap = new Map([
      [101, { id: 101, name: '차콜 울 코트', brand: 'Lemaire', category: 'outer', wear_count: 0 }],
    ]);
    let savedCalls = 0;
    let loggedCalls = 0;
    let passCalls = 0;
    let equippedIds: number[] = [];

    const baseDeps = {
      lang: 'ko' as const,
      closetKey: 'alice',
      garmentMap,
      onEquipOutfitInStudio: (ids: number[]) => {
        equippedIds = ids;
      },
      onCloseAfterSelect: () => {},
      onMinimizeAfterEquip: () => {},
      onSendRefinement: () => {},
      saveOutfitImpl: async () => {
        savedCalls += 1;
        return { id: 1, ok: true };
      },
      logWearImpl: async () => {
        loggedCalls += 1;
        return { id: 2, ok: true };
      },
      recordPassImpl: async () => {
        passCalls += 1;
        return { persisted: true, checkId: 3 };
      },
    };

    // Programmatic (userActivated: false) mutating actions MUST be blocked fail-closed
    const blockedSave = await executeClosetAiA2uiAction(
      { surfaceId: 's1', sourceComponentId: 'c1', name: 'saveRecommendedOutfit', userActivated: false, payload: { garmentIds: [101] } },
      baseDeps
    );
    const blockedWear = await executeClosetAiA2uiAction(
      { surfaceId: 's1', sourceComponentId: 'c1', name: 'logWearToday', userActivated: false, payload: { garmentIds: [101] } },
      baseDeps
    );
    const blockedPass = await executeClosetAiA2uiAction(
      { surfaceId: 's1', sourceComponentId: 'c1', name: 'recordShoppingDecision', userActivated: false, payload: { estimatedSavingKrw: 420000 } },
      baseDeps
    );
    assert.equal(blockedSave, false);
    assert.equal(blockedWear, false);
    assert.equal(blockedPass, false);
    assert.equal(savedCalls, 0);
    assert.equal(loggedCalls, 0);
    assert.equal(passCalls, 0);

    // User-activated calls succeed and drop unauthorized IDs (999)
    assert.equal(
      await executeClosetAiA2uiAction(
        { surfaceId: 's1', sourceComponentId: 'c1', name: 'equipOutfitInStudio', userActivated: true, payload: { garmentIds: [101, 999] } },
        baseDeps
      ),
      true
    );
    assert.deepEqual(equippedIds, [101]);

    assert.equal(
      await executeClosetAiA2uiAction(
        { surfaceId: 's1', sourceComponentId: 'c1', name: 'saveRecommendedOutfit', userActivated: true, payload: { garmentIds: [101], title: '미팅 코디' } },
        baseDeps
      ),
      true
    );
    assert.equal(
      await executeClosetAiA2uiAction(
        { surfaceId: 's1', sourceComponentId: 'c1', name: 'logWearToday', userActivated: true, payload: { garmentIds: [101] } },
        baseDeps
      ),
      true
    );
    assert.equal(
      await executeClosetAiA2uiAction(
        { surfaceId: 's1', sourceComponentId: 'c1', name: 'recordShoppingDecision', userActivated: true, payload: { candidateName: '블랙 코트', estimatedSavingKrw: 420000 } },
        baseDeps
      ),
      true
    );
    assert.equal(savedCalls, 1);
    assert.equal(loggedCalls, 1);
    assert.equal(passCalls, 1);

    // Incremental SSE chunk parser across CRLF and split boundaries
    const part1 = parseSseFrames('event: status\r\ndata: {"stage":"analyzing"}\r\n\r\nevent: a2ui\ndata: {"ver');
    assert.equal(part1.frames.length, 1);
    assert.equal(part1.frames[0].event, 'status');
    const part2 = parseSseFrames(`${part1.remainder}sion":"1.0"}\n\n`);
    assert.equal(part2.frames.length, 1);
    assert.equal(part2.frames[0].event, 'a2ui');
    assert.equal(part2.frames[0].data, '{"version":"1.0"}');
  });

  it('enforces <800 line modularity ceiling on Wave 1 UI files and verifies Studio equip wiring', () => {
    const filesToCheck = [
      'src/components/ai/AlwaysOnClosetAiSheet.tsx',
      'src/components/ai/ClosetAiSheetChrome.tsx',
      'src/components/ai/ClosetAiMessageStream.tsx',
      'src/components/ai/closetAiA2uiActions.ts',
      'src/a2ui/AtelierCatalog.tsx',
      'src/a2ui/A2uiSurfaceRenderer.tsx',
    ];
    for (const rel of filesToCheck) {
      const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n').length;
      assert.ok(lines < 800, `${rel} exceeded 800 lines (${lines})`);
    }

    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    assert.ok(appSrc.includes('handleTryOutfitInOutfits'));
    assert.ok(appSrc.includes('onEquipOutfitInStudio={handleTryOutfitInOutfits}'));

    const cssSrc = fs.readFileSync(path.join(ROOT, 'src/styles/a2uiAtelier.css'), 'utf8');
    assert.ok(cssSrc.includes('a2ui-outfit-grid-2x2'));
    assert.ok(cssSrc.includes('word-break: keep-all'));
    assert.ok(cssSrc.includes('tabular-nums'));
  });
});
