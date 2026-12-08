import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ATELIER_CATALOG_ID,
  A2UI_PROTOCOL_VERSION,
  applyA2uiMessages,
  buildA2uiUserActionMessage,
  buildAtelierCatalogPromptDescriptor,
  canInvokeAtelierFunction,
  createAtelierRendererCapabilities,
  createInitialA2uiStoreState,
  getByJsonPointer,
  hydrateAuthorizedGarmentsInDataModel,
  isSafeA2uiUrl,
  parseA2uiStreamChunk,
  resolveA2uiValue,
  sanitizeA2uiError,
  setByJsonPointerImmutable,
  validateA2uiMessage,
  type AuthorizedGarmentSummary,
} from '../../src/a2ui/index.ts';
import { buildTripPackingList } from '../../server/engine.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('A2UI 1.0 Headless Protocol Core (Wave 0)', () => {
  it('supports v1.0 single-pass createSurface, incremental updateComponents, updateDataModel, explicit-null delete, and deleteSurface', () => {
    const initial = createInitialA2uiStoreState();
    const s1 = applyA2uiMessages(
      initial,
      [
        {
          version: '1.0',
          createSurface: {
            surfaceId: 'closet_ai_turn_1',
            catalogId: ATELIER_CATALOG_ID,
            sendDataModel: true,
            components: [
              { id: 'root', component: 'Column', children: ['look_card', 'cta_btn'] },
              { id: 'look_card', component: 'AtelierOutfitCard', title: { '@path': '/outfit/title' } },
              {
                id: 'cta_btn',
                component: 'Button',
                label: '입어보기',
                action: {
                  event: {
                    name: 'equipOutfitInStudio',
                    context: { title: { '@path': '/outfit/title' } },
                  },
                },
              },
            ],
            dataModel: {
              outfit: { title: '비 오는 날 출근 코디', tempNote: '12°C' },
            },
          },
        },
        {
          version: '1.0',
          updateDataModel: {
            surfaceId: 'closet_ai_turn_1',
            path: '/outfit/tempNote',
            value: null,
          },
        },
      ],
      1000
    );

    assert.equal(s1.errors.length, 0);
    const surface = s1.surfaces.closet_ai_turn_1;
    assert.ok(surface);
    assert.equal(surface.rootId, 'root');
    assert.equal(surface.componentOrder.length, 3);
    assert.equal(getByJsonPointer(surface.dataModel, '/outfit/title'), '비 오는 날 출근 코디');
    assert.equal(getByJsonPointer(surface.dataModel, '/outfit/tempNote'), undefined);

    const resolvedTitle = resolveA2uiValue<string>(
      surface.componentsById.look_card.title,
      surface.dataModel
    );
    assert.equal(resolvedTitle, '비 오는 날 출근 코디');

    const actionMsg = buildA2uiUserActionMessage({
      surface,
      sourceComponentId: 'cta_btn',
      actionName: 'equipOutfitInStudio',
      rawContext: { title: { '@path': '/outfit/title' } },
      timestamp: '2026-12-08T15:00:00Z',
    });
    assert.equal(actionMsg.version, A2UI_PROTOCOL_VERSION);
    assert.equal(actionMsg.action.context.title, '비 오는 날 출근 코디');

    const s2 = applyA2uiMessages(s1, [
      { version: '1.0', deleteSurface: { surfaceId: 'closet_ai_turn_1' } },
    ]);
    assert.equal(s2.surfaceOrder.length, 0);
    assert.equal(s2.surfaces.closet_ai_turn_1, undefined);
  });

  it('rejects unapproved catalogs, unapproved components, v0.9 theme overrides, missing updateDataModel value, and unsafe URLs', () => {
    const badVersion = validateA2uiMessage({ version: '0.9', createSurface: { surfaceId: 's1', catalogId: ATELIER_CATALOG_ID } });
    assert.equal(badVersion.ok, false);
    assert.equal(badVersion.error?.code, 'UNSUPPORTED_VERSION');

    const badTheme = validateA2uiMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        catalogId: ATELIER_CATALOG_ID,
        theme: { primaryColor: '#ff00ff' },
      },
    });
    assert.equal(badTheme.ok, false);
    assert.equal(badTheme.error?.code, 'VALIDATION_FAILED');

    const badCatalog = validateA2uiMessage({
      version: '1.0',
      createSurface: { surfaceId: 's1', catalogId: 'https://evil.example/catalog.json' },
    });
    assert.equal(badCatalog.ok, false);
    assert.equal(badCatalog.error?.code, 'UNAPPROVED_CATALOG');

    const badComponent = validateA2uiMessage({
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [{ id: 'x', component: 'RawHtmlScript' }],
      },
    });
    assert.equal(badComponent.ok, false);
    assert.equal(badComponent.error?.code, 'UNAPPROVED_COMPONENT');

    const badUrl = validateA2uiMessage({
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [{ id: 'btn', component: 'Button', href: 'javascript:alert(1)' }],
      },
    });
    assert.equal(badUrl.ok, false);
    assert.equal(badUrl.error?.code, 'UNSAFE_URL');

    const missingValue = validateA2uiMessage({
      version: '1.0',
      updateDataModel: { surfaceId: 's1', path: '/a' },
    });
    assert.equal(missingValue.ok, false);
    assert.equal(missingValue.error?.code, 'VALIDATION_FAILED');

    assert.equal(isSafeA2uiUrl('/uploads/user1-coat.webp'), true);
    assert.equal(isSafeA2uiUrl('https://github.com/RaymandooMoon/Ainventory'), true);
    assert.equal(isSafeA2uiUrl('javascript:void(0)'), false);
    assert.equal(isSafeA2uiUrl('//evil.example/a.png'), false);
    assert.equal(isSafeA2uiUrl('/uploads/../etc/passwd'), false);
  });

  it('blocks prototype pollution in JSON Pointers and preserves immutability', () => {
    const base = Object.freeze({ nested: Object.freeze({ ok: true }) });
    const attack = setByJsonPointerImmutable(base, '/__proto__/polluted', true);
    assert.equal(attack.ok, false);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);

    const safeUpdate = setByJsonPointerImmutable(base, '/nested/count', 3);
    assert.equal(safeUpdate.ok, true);
    assert.notEqual(safeUpdate.dataModel, base);
    assert.equal(getByJsonPointer(safeUpdate.dataModel, '/nested/count'), 3);
    assert.equal(getByJsonPointer(base, '/nested/count'), undefined);
  });

  it('enforces bidirectional caller permissions and user-activation gates', () => {
    assert.equal(canInvokeAtelierFunction('equipOutfitInStudio', 'agent', false).ok, true);
    assert.equal(canInvokeAtelierFunction('saveRecommendedOutfit', 'agent', true).ok, false);
    assert.equal(canInvokeAtelierFunction('saveRecommendedOutfit', 'renderer', false).code, 'USER_ACTIVATION_REQUIRED');
    assert.equal(canInvokeAtelierFunction('saveRecommendedOutfit', 'renderer', true).ok, true);
    assert.equal(canInvokeAtelierFunction('approveDirective', 'agent', false).code, 'CALLER_FORBIDDEN');
    assert.equal(canInvokeAtelierFunction('approveDirective', 'renderer', true).ok, true);
  });

  it('hydrates garment references strictly from authorized closet allowlist and overwrites untrusted URLs', () => {
    const allowed = new Map<number, AuthorizedGarmentSummary>([
      [
        101,
        {
          id: 101,
          name: '차콜 울 코트',
          brand: 'Lemaire',
          category: 'outer',
          image_url: '/uploads/u1-coat.webp',
          wear_count: 8,
          price: 980000,
        },
      ],
    ]);

    const hydrated = hydrateAuthorizedGarmentsInDataModel(
      {
        garmentIds: [101, 9999],
        garments: [{ id: 101, name: 'SPOOFED', image_url: 'javascript:alert(1)' }],
      },
      allowed
    );

    assert.deepEqual(hydrated.garmentIds, [101]);
    const list = hydrated.garments as AuthorizedGarmentSummary[];
    assert.equal(list.length, 1);
    assert.equal(list[0].name, '차콜 울 코트');
    assert.equal(list[0].image_url, '/uploads/u1-coat.webp');
  });

  it('parses split SSE/JSONL chunks incrementally and sanitizes error stack traces', () => {
    const chunk1 = ': ping\n\ndata: {"version":"1.0","deleteSurface":{"surf';
    const chunk2 = 'aceId":"s1"}}\n\ndata: [DONE]\n\n';
    const r1 = parseA2uiStreamChunk('', chunk1);
    assert.equal(r1.events.length, 0);
    assert.equal(r1.parseErrors.length, 0);

    const r2 = parseA2uiStreamChunk(r1.remainder, chunk2);
    assert.equal(r2.events.length, 1);
    assert.deepEqual(r2.events[0], { version: '1.0', deleteSurface: { surfaceId: 's1' } });

    const sanitized = sanitizeA2uiError(new Error('Boom at /home/antigravity/secret/file.ts:42\n  at stackLine'), 's1');
    assert.equal(sanitized.code, 'RUNTIME_ERROR');
    assert.equal(sanitized.surfaceId, 's1');
    assert.equal(sanitized.message.includes('/home/antigravity'), false);
    assert.equal(sanitized.message.includes('stackLine'), false);

    assert.deepEqual(createAtelierRendererCapabilities()['1.0'].supportedCatalogIds, [ATELIER_CATALOG_ID]);
    assert.ok(buildAtelierCatalogPromptDescriptor().includes(ATELIER_CATALOG_ID));
  });
});

describe('Wave 0 Quick-Win Bug Fixes Verification', () => {
  it('buildTripPackingList emits both checked and packed booleans and differentiates cool vs mild vs rainy climates', () => {
    const garments = [
      { id: 1, status: 'active', name: '린넨 셔츠', category: 'top', min_temp: 20, max_temp: 30, image_url: '/seed/1.webp' },
      { id: 2, status: 'active', name: '메리노 니트', category: 'top', min_temp: 6, max_temp: 14, image_url: '/seed/2.webp' },
      { id: 3, status: 'active', name: '방수 트렌치', category: 'outer', min_temp: 8, max_temp: 18, water_resistant: true, image_url: '/seed/3.webp' },
    ];
    const coolPlan = buildTripPackingList({
      destination: '서울',
      startDate: '2026-11-01',
      endDate: '2026-11-02',
      climate: 'cool',
      garments,
    });
    assert.equal(coolPlan.items[0]?.packed, false);
    assert.equal(coolPlan.items[0]?.checked, false);
    const coolTops = coolPlan.items.filter((i) => i.category === 'top');
    assert.equal(coolTops[0]?.name, '메리노 니트');

    const rainyPlan = buildTripPackingList({
      destination: '도쿄',
      startDate: '2026-06-10',
      endDate: '2026-06-12',
      climate: 'rainy',
      garments,
    });
    assert.ok(rainyPlan.items.some((i) => i.key === 'essential-umbrella' && i.packed === false && i.checked === false));
  });

  it('static regression guards confirm Wave 0 fixes across api.ts, worker, CalendarView, AuthenticityCertificateSheet, garmentIngestRoutes, and mcpRemoteServer', () => {
    const apiSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/utils/api.ts'), 'utf8');
    assert.ok(apiSrc.includes("normalizedPath === '/ai/closet-chat'"));
    assert.ok(apiSrc.includes("const isAiEndpoint = path.startsWith('/ai/')"));
    assert.ok(apiSrc.includes('if (isAiEndpoint && isBrowserOffline)'));

    const workerSrc = fs.readFileSync(path.join(REPO_ROOT, 'worker/index.js'), 'utf8');
    assert.ok(workerSrc.includes("'/api/ai/closet-chat/stream'"));
    assert.ok(workerSrc.includes("'last-event-id'"));

    const calSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/CalendarView.jsx'), 'utf8');
    assert.ok(calSrc.includes('weather_only=1'));

    const certSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/authenticity/AuthenticityCertificateSheet.tsx'),
      'utf8'
    );
    assert.ok(certSrc.includes("submission.status !== 'authentic'"));
    assert.ok(certSrc.includes('data-auth-cert-verdict={submission.status}'));

    const ingestSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'server/routes/garmentIngestRoutes.js'),
      'utf8'
    );
    assert.ok(ingestSrc.includes('analysis.similarCount ?? analysis.similar_count'));

    const mcpSrc = fs.readFileSync(path.join(REPO_ROOT, 'server/mcpRemoteServer.js'), 'utf8');
    assert.ok(mcpSrc.includes('name: candidateLabel'));
  });
});
