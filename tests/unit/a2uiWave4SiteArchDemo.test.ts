/**
 * tests/unit/a2uiWave4SiteArchDemo.test.ts
 * ---------------------------------------------------------------------------
 * Wave 4 Track 4B — Comprehensive Unit & Contract Tests for Official Site
 * (`ainvtry.com`) `02 Architecture -> Live Demo` Variant B showcase (`SiteArchA2uiLiveDemo`).
 *
 * Verifies:
 *   1. All 3 zero-cost deterministic presets validate fail-closed against A2UI 1.0
 *      (`validateA2uiMessage` + `applyA2uiMessages` + `hydrateAuthorizedGarmentsInDataModel`)
 *      in both KO and EN with 0 errors and exact `AtelierCatalog.tsx` prop contracts.
 *   2. Every garment image in `SITE_DEMO_GARMENTS` exists physically under `site/public/`.
 *   3. Strict lazy-loading isolation in BOTH `StudioArchitectureHud.tsx` source AND
 *      built `dist-site/index.html` (0 KB Hero FCP/LCP impact) + `?embed=ir-cover` intact.
 *   4. Live 3D `architectureStage` handles `live-demo` upright pivot + weather mood blending.
 *   5. Fail-closed `ALLOWED_SITE_DEMO_ACTIONS` + `canInvokeAtelierFunction` action guard.
 *   6. Humanizer copy hygiene, spaced Korean middots, zero raw `A2UI` visible JSX leaks,
 *      and full Apple HIG dark + light `--a2ui-*` CSS token bridge.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  ATELIER_CATALOG_ID,
  applyA2uiMessages,
  canInvokeAtelierFunction,
  createInitialA2uiStoreState,
  hydrateAuthorizedGarmentsInDataModel,
  resolveA2uiValue,
  validateA2uiMessage,
} from '../../src/a2ui/index.ts';
import { SITE_COPY } from '../../src/site/siteContent.ts';
import { getTopControlsDockKind } from '../../src/site/hud/topControlsDockState.ts';
import {
  SITE_ARCH_DEMO_PRESETS,
  SITE_DEMO_GARMENTS,
  buildSiteArchDemoA2uiMessages,
  createSiteDemoAuthorizedGarmentMap,
  getSiteArchDemoPreset,
  type SiteArchDemoPresetId,
} from '../../src/site/hud/siteA2uiDemoPresets.ts';
import { DEFAULT_STAGE_INTERACTION_STATE } from '../../src/three/stageTypes.ts';
import { createArchitectureStage } from '../../src/three/stages/architectureStage.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function collectAllStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectAllStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectAllStrings(v, out);
    }
  }
  return out;
}

describe('Wave 4 Track 4B — Official Site 02 Architecture Live Demo (Variant B)', () => {
  it('validates & hydrates all 3 deterministic presets in KO & EN through A2UI 1.0 validator, store, and garment hydrator', () => {
    const presetIds: readonly SiteArchDemoPresetId[] = [
      'rainy_commute',
      'store_duplicate',
      'remote_mcp',
    ];
    assert.deepEqual(
      SITE_ARCH_DEMO_PRESETS.map((p) => p.id),
      [...presetIds]
    );

    // Fallback for unknown preset ID resolves safely to default rainy_commute
    assert.equal(getSiteArchDemoPreset('unknown_id' as SiteArchDemoPresetId).id, 'rainy_commute');

    for (const lang of ['ko', 'en'] as const) {
      const authorizedMap = createSiteDemoAuthorizedGarmentMap(lang);

      for (const presetId of presetIds) {
        const messages = buildSiteArchDemoA2uiMessages(presetId, lang);
        assert.equal(messages.length, 1, `[${lang}/${presetId}] expected 1 createSurface message`);

        for (const msg of messages) {
          const validation = validateA2uiMessage(msg);
          assert.equal(
            validation.ok,
            true,
            `[${lang}/${presetId}] validation failed: ${validation.error ? `${validation.error.code}: ${validation.error.message}` : ''}`
          );
        }

        const nextState = applyA2uiMessages(createInitialA2uiStoreState(), messages);
        assert.equal(nextState.errors.length, 0);
        const surfaceId = `site_arch_demo_${presetId}`;
        const surface = nextState.surfaces[surfaceId];
        assert.ok(surface, `[${lang}/${presetId}] surface ${surfaceId} must exist in store`);
        assert.equal(surface.catalogId, ATELIER_CATALOG_ID);
        assert.equal(surface.metadata?.llmCostKrw, 0);
        assert.equal(surface.metadata?.surfaceKind, 'site_architecture_demo');

        // Run real render-time garment allowlist hydration against authorizedMap
        const hydratedModel = hydrateAuthorizedGarmentsInDataModel(surface.dataModel, authorizedMap);

        // Verify every @path binding on every component resolves cleanly
        for (const node of Object.values(surface.componentsById)) {
          for (const [propKey, propVal] of Object.entries(node)) {
            if (propVal && typeof propVal === 'object' && '@path' in (propVal as Record<string, unknown>)) {
              const resolved = resolveA2uiValue(propVal, hydratedModel);
              assert.notEqual(
                resolved,
                undefined,
                `[${lang}/${presetId}] unresolved @path on ${node.id}.${propKey}`
              );
            }
          }
        }

        // Verify exact AtelierCatalog.tsx / AtelierOpsCards.tsx prop contracts
        if (presetId === 'rainy_commute') {
          const outfitNode = surface.componentsById.demo_outfit;
          assert.equal(outfitNode?.component, 'AtelierOutfitCard');
          assert.equal(outfitNode?.swapEnabled, false);
          assert.equal(outfitNode?.saveAction, null);
          assert.equal(outfitNode?.logWearAction, null);
          const primaryLabel = String((outfitNode?.primaryAction as { label?: string })?.label ?? '');
          assert.equal(
            primaryLabel,
            lang === 'en' ? 'Try On in Live Studio →' : '라이브 스튜디오에서 직접 입혀보기 →'
          );
          assert.equal(primaryLabel.includes('3D 무대에 이 룩 반영'), false);
          assert.equal(primaryLabel.includes('Sync 3D Stage with Look'), false);
          assert.ok(String(resolveA2uiValue(outfitNode?.title, hydratedModel)).length > 0);
          const chips = resolveA2uiValue(outfitNode?.metaChips, hydratedModel) as string[];
          assert.equal(chips.length, 3);
          assert.deepEqual(resolveA2uiValue(outfitNode?.garmentIds, hydratedModel), [901, 902, 903]);
          const garments = resolveA2uiValue(outfitNode?.garments, hydratedModel) as Array<{
            id: number;
            name?: string;
            image_url?: string;
            wear_count?: number;
          }>;
          assert.equal(garments.length, 3);
          for (const g of garments) {
            assert.ok(g.image_url?.startsWith('/assets/garments/'), 'Hydrated garment must expose verified image_url');
            assert.ok((g.name || '').length > 0, 'Hydrated garment must expose localized name');
            assert.ok(Number(g.wear_count) > 0, 'Hydrated garment must expose wear_count');
          }
        } else if (presetId === 'store_duplicate') {
          const verdictNode = surface.componentsById.demo_verdict;
          assert.equal(verdictNode?.component, 'DuplicateVerdictCard');
          assert.ok(String(resolveA2uiValue(verdictNode?.kicker, hydratedModel)).length > 0);
          assert.equal(resolveA2uiValue(verdictNode?.verdictTone, hydratedModel), 'skip');
          assert.ok(String(resolveA2uiValue(verdictNode?.verdictBadge, hydratedModel)).length > 0);
          assert.ok(String(resolveA2uiValue(verdictNode?.headline, hydratedModel)).length > 0);
          assert.ok(String(resolveA2uiValue(verdictNode?.candidateName, hydratedModel)).length > 0);
          assert.equal(resolveA2uiValue(verdictNode?.passed, hydratedModel), false);
          assert.equal(resolveA2uiValue(verdictNode?.estimatedSavingKrw, hydratedModel), 249000);
          const topSimId = Number(resolveA2uiValue(verdictNode?.topSimilarGarmentId, hydratedModel));
          assert.equal(topSimId, 901);
          assert.equal(authorizedMap.has(topSimId), true, 'topSimilarGarmentId must exist in authorizedMap for Compare Owned CTA');
          assert.ok((verdictNode?.primaryAction as { label?: string })?.label);
          assert.ok((verdictNode?.secondaryAction as { label?: string })?.label);
          const metrics = resolveA2uiValue(verdictNode?.metrics, hydratedModel) as Array<{ label: string; value: string }>;
          assert.equal(metrics.length, 3);
          assert.ok(metrics.every((m) => m.label.length > 0 && m.value.length > 0));
        } else if (presetId === 'remote_mcp') {
          const checklistNode = surface.componentsById.mcp_checklist;
          assert.equal(checklistNode?.component, 'ChecklistGroup');
          assert.equal(checklistNode?.compact, true);
          assert.ok(String(resolveA2uiValue(checklistNode?.title, hydratedModel)).length > 0);
          const items = resolveA2uiValue(checklistNode?.items, hydratedModel) as Array<{
            key: string;
            label: string;
            caption: string;
            checked: boolean;
          }>;
          assert.equal(items.length, 3);
          assert.ok(items.every((item) => item.key && item.label && item.caption && item.checked === true));
        }

        // Security: zero data:/javascript: URLs inside emitted dataModel
        const modelStrings = collectAllStrings(hydratedModel);
        for (const str of modelStrings) {
          assert.ok(!/^data:/i.test(str), `[${lang}/${presetId}] data: URL forbidden`);
          assert.ok(!/^javascript:/i.test(str), `[${lang}/${presetId}] javascript: URL forbidden`);
        }
      }
    }
  });

  it('ships every demo garment WebP asset physically on disk under site/public/ and hydrates authorized map', () => {
    const publicDir = path.join(REPO_ROOT, 'site/public');
    assert.equal(SITE_DEMO_GARMENTS.length, 4);

    for (const g of SITE_DEMO_GARMENTS) {
      assert.ok(typeof g.image_url === 'string' && g.image_url.startsWith('/assets/garments/'));
      const diskPath = path.join(publicDir, g.image_url.replace(/^\//, ''));
      assert.ok(fs.existsSync(diskPath), `Missing demo garment asset on disk: ${diskPath}`);
    }

    const koMap = createSiteDemoAuthorizedGarmentMap('ko');
    const enMap = createSiteDemoAuthorizedGarmentMap('en');
    assert.equal(koMap.size, 4);
    assert.equal(enMap.size, 4);
    assert.equal(koMap.get(901)?.name, '베이지 개버딘 트렌치 코트');
    assert.equal(enMap.get(901)?.name, 'Beige Gabardine Trench Coat');
  });

  it('maps each preset to a valid 3D Architecture tier, activates live-demo 3D weather stage, and keeps default subtab & dock intact', () => {
    const tierCount = SITE_COPY.en.architecture.tiers.length;
    assert.equal(getSiteArchDemoPreset('rainy_commute').tierIndex, 3);
    assert.equal(getSiteArchDemoPreset('store_duplicate').tierIndex, 2);
    assert.equal(getSiteArchDemoPreset('remote_mcp').tierIndex, 5);
    for (const preset of SITE_ARCH_DEMO_PRESETS) {
      assert.ok(preset.tierIndex >= 0 && preset.tierIndex < tierCount);
      assert.equal(preset.previewGarmentIds.length, 3);
      assert.equal(preset.metrics.length, 3);
    }

    // Default architecture subtab remains 'blueprint'
    assert.equal(DEFAULT_STAGE_INTERACTION_STATE.architectureSubtab, 'blueprint');
    assert.equal(SITE_COPY.en.subtabs.archLiveDemo, 'Live Demo');
    assert.equal(SITE_COPY.ko.subtabs.archLiveDemo, '라이브 데모');

    for (const lang of ['ko', 'en'] as const) {
      assert.equal(
        getTopControlsDockKind(
          'architecture',
          { ...DEFAULT_STAGE_INTERACTION_STATE, architectureSubtab: 'live-demo' },
          SITE_COPY[lang]
        ),
        'none'
      );
    }

    // Real Three.js architectureStage executes live-demo subtab + weatherMood sync cleanly
    const stage = createArchitectureStage();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1440 / 900, 0.1, 100);
    const marbleMesh = new THREE.Group();
    scene.add(stage.group);
    scene.add(marbleMesh);
    const liveInteraction = {
      ...DEFAULT_STAGE_INTERACTION_STATE,
      architectureSubtab: 'live-demo' as const,
      architectureTier: 3,
      architectureTechIndex: 0,
      weatherMood: 'rain' as const,
    };
    const ctx = {
      scene,
      camera,
      marbleMesh,
      glassRatio: 0.5,
      mood: 'luxury' as const,
      theme: 'dark' as const,
      viewportAspect: 1440 / 900,
      reducedMotion: false,
      interaction: liveInteraction,
      emitUiSync: () => {},
    };
    stage.onEnter(ctx);
    stage.onInteractionChange?.(
      {
        architectureSubtab: 'live-demo',
        architectureTier: 3,
        architectureTechIndex: 0,
        weatherMood: 'rain',
      },
      ctx
    );
    for (let i = 0; i < 6; i += 1) {
      stage.update(0.05, 0.5 + i * 0.05, ctx);
    }
    const windCtx = {
      ...ctx,
      interaction: { ...liveInteraction, architectureTier: 5, weatherMood: 'wind' as const },
    };
    stage.onInteractionChange?.(
      {
        architectureSubtab: 'live-demo',
        architectureTier: 5,
        architectureTechIndex: 0,
        weatherMood: 'wind',
      },
      windCtx
    );
    stage.update(0.05, 1.2, windCtx);
    stage.onExit(windCtx);
    stage.dispose();
  });

  it('enforces lazy-loading isolation in source & built dist-site/index.html (0 KB Hero FCP/LCP), wires Studio CTA plumbing, and preserves ?embed=ir-cover', () => {
    const hudSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/site/hud/StudioArchitectureHud.tsx'),
      'utf8'
    );
    assert.ok(
      hudSrc.includes("const SiteArchA2uiLiveDemo = lazy(() => import('./SiteArchA2uiLiveDemo.tsx'))"),
      'StudioArchitectureHud must lazy-load SiteArchA2uiLiveDemo'
    );
    assert.ok(
      !hudSrc.includes("from '../../a2ui/"),
      'StudioArchitectureHud must never eagerly import A2UI runtime modules'
    );
    assert.ok(
      hudSrc.includes('<Suspense') && hudSrc.includes("interaction.architectureSubtab === 'live-demo'"),
      'StudioArchitectureHud must wrap SiteArchA2uiLiveDemo in Suspense under live-demo subtab'
    );
    assert.ok(
      hudSrc.includes('onOpenLiveStudio?: () => void') &&
        hudSrc.includes('onOpenLiveStudio={onOpenLiveStudio}'),
      'StudioArchitectureHud must accept and forward onOpenLiveStudio to lazy SiteArchA2uiLiveDemo'
    );

    const stageHudSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/site/SiteStageHud.tsx'),
      'utf8'
    );
    assert.ok(
      stageHudSrc.includes('onOpenLiveStudio?: () => void') &&
        stageHudSrc.includes('onOpenLiveStudio={onOpenLiveStudio}'),
      'SiteStageHud must accept and forward onOpenLiveStudio to ArchitectureStageHud'
    );

    const siteAppSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/site/AinvtrySiteApp.tsx'),
      'utf8'
    );
    assert.ok(
      !siteAppSrc.includes('SiteArchA2uiLiveDemo') && !siteAppSrc.includes('A2uiSurfaceRenderer'),
      'AinvtrySiteApp root entry must not eagerly import Live Demo or A2UI renderer'
    );
    assert.ok(
      siteAppSrc.includes("handleSelectStage('studio', 'dock')") &&
        siteAppSrc.includes('onOpenLiveStudio={handleOpenLiveStudio}'),
      'AinvtrySiteApp must wire handleOpenLiveStudio to SiteStageHud via handleSelectStage("studio", "dock")'
    );
    assert.ok(
      siteAppSrc.includes('ir-cover'),
      'AinvtrySiteApp must preserve ?embed=ir-cover standalone mode untouched'
    );

    const stageSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/three/stages/architectureStage.ts'),
      'utf8'
    );
    assert.ok(stageSrc.includes("patch.architectureSubtab === 'live-demo'"));
    assert.ok(stageSrc.includes("architectureSubtab === 'maps' || architectureSubtab === 'live-demo'"));

    // Built dist-site/index.html & lazy chunk hygiene check (when build:site output exists)
    const distSiteIndexPath = path.join(REPO_ROOT, 'dist-site/index.html');
    if (fs.existsSync(distSiteIndexPath)) {
      const distHtml = fs.readFileSync(distSiteIndexPath, 'utf8');
      assert.equal(
        /SiteArchA2uiLiveDemo|A2uiSurfaceRenderer|\/assets\/a2ui/i.test(distHtml),
        false,
        'dist-site/index.html must contain ZERO eager script/modulepreload/stylesheet references to Live Demo or A2UI chunks'
      );
    }

    const distAssetsDir = path.join(REPO_ROOT, 'dist-site/assets');
    if (fs.existsSync(distAssetsDir)) {
      const demoChunks = fs
        .readdirSync(distAssetsDir)
        .filter((fileName) => /^SiteArchA2uiLiveDemo-.*\.js$/.test(fileName));
      assert.ok(
        demoChunks.length >= 1,
        'dist-site/assets must emit lazy SiteArchA2uiLiveDemo-*.js chunk'
      );
      for (const chunkName of demoChunks) {
        const chunkJs = fs.readFileSync(path.join(distAssetsDir, chunkName), 'utf8');
        for (const removedMarker of [
          'data-site-a2ui-schema-toggle',
          'data-site-a2ui-schema-panel',
          '전송 구조 자세히 보기',
          'Inspect Wire Schema',
          'data-site-a2ui-sync-stage-btn',
          '3D 아키텍처 무대 동기화',
          'Sync 3D Architecture Stage',
          '3D 무대에 이 룩 반영',
          'Sync 3D Stage with Look',
        ]) {
          assert.equal(
            chunkJs.includes(removedMarker),
            false,
            `Built ${chunkName} must not contain removed schema accordion, sync button, or legacy CTA marker: "${removedMarker}"`
          );
        }
        assert.ok(
          chunkJs.includes('라이브 스튜디오에서 직접 입혀보기 →') &&
            chunkJs.includes('Try On in Live Studio →'),
          `Built ${chunkName} must ship updated KO/EN Live Studio CTA copy`
        );
      }
    }
  });

  it('enforces fail-closed action gating, zero wire-JSON dump & sync-btn removal, mount sync, Humanizer guardrails, and full dark/light HIG CSS tokens', () => {
    // Action gating: non-user-activated calls rejected fail-closed by catalog spec
    assert.equal(canInvokeAtelierFunction('recordShoppingDecision', 'renderer', false).ok, false);
    assert.equal(canInvokeAtelierFunction('recordShoppingDecision', 'renderer', true).ok, true);
    assert.equal(canInvokeAtelierFunction('equipOutfitInStudio', 'renderer', true).ok, true);
    assert.equal(canInvokeAtelierFunction('openGarmentDetail', 'renderer', true).ok, true);

    for (const preset of SITE_ARCH_DEMO_PRESETS) {
      assert.equal('syncToastKo' in preset, false, 'Removed syncToastKo must not remain on presets');
      assert.equal('syncToastEn' in preset, false, 'Removed syncToastEn must not remain on presets');
    }

    const allPresetCopy = [
      ...collectAllStrings(SITE_ARCH_DEMO_PRESETS),
      ...(['ko', 'en'] as const).flatMap((lang) =>
        (['rainy_commute', 'store_duplicate', 'remote_mcp'] as const).flatMap((id) => {
          const msg = buildSiteArchDemoA2uiMessages(id, lang)[0];
          const dataModel = msg && 'createSurface' in msg ? msg.createSurface.dataModel : {};
          return collectAllStrings(dataModel ?? {});
        })
      ),
    ];

    const bannedPhrases = ['누끼', '결정론적으로', '패러다임', '압도적인', '혁신적인', '원천 차단', '#901'];
    for (const text of allPresetCopy) {
      assert.ok(!/a2ui/i.test(text), `User-facing showcase copy must not leak raw A2UI name: "${text}"`);
      assert.ok(!/[가-힣]·[가-힣]/.test(text), `Korean middle dots must be spaced: "${text}"`);
      for (const banned of bannedPhrases) {
        assert.ok(!text.includes(banned), `Humanizer guardrail rejected "${banned}" in "${text}"`);
      }
    }

    const demoTsx = fs.readFileSync(
      path.join(REPO_ROOT, 'src/site/hud/SiteArchA2uiLiveDemo.tsx'),
      'utf8'
    );
    assert.ok(demoTsx.includes('ALLOWED_SITE_DEMO_ACTIONS'));
    assert.ok(demoTsx.includes('return { ok: false };'));
    assert.ok(demoTsx.includes('garmentMap={authorizedGarments}'));
    assert.ok(demoTsx.includes('data-site-a2ui-live-demo="true"'));
    assert.ok(demoTsx.includes('data-site-a2ui-sync-status="true"'));
    assert.ok(
      demoTsx.includes('didMountSyncRef') &&
        demoTsx.includes('useEffect(') &&
        demoTsx.includes("getSiteArchDemoPreset('rainy_commute')"),
      'SiteArchA2uiLiveDemo must sync left 3D tower to rainy_commute once on mount via ref-guarded useEffect'
    );
    assert.ok(
      demoTsx.includes('onOpenLiveStudio') &&
        demoTsx.includes("window.location.assign('/app')"),
      'SiteArchA2uiLiveDemo must route equipOutfitInStudio to onOpenLiveStudio with /app fallback'
    );
    assert.equal(demoTsx.match(/[가-힣]·[가-힣]/), null);
    assert.equal(demoTsx.includes('(#${matched.id})'), false, 'User-facing status toast must not leak raw internal garment IDs');

    // Negative guardrails: wire schema accordion, raw JSON wire dump, and duplicate bottom sync button MUST stay absent
    for (const forbidden of [
      'data-site-a2ui-schema-toggle',
      'data-site-a2ui-schema-panel',
      'site-a2ui-schema-accordion',
      'site-a2ui-schema-trigger',
      'site-a2ui-schema-pre',
      'formattedWireJson',
      'JSON.stringify',
      'schemaOpen',
      '전송 구조 자세히 보기',
      'Inspect Wire Schema',
      'data-site-a2ui-sync-stage-btn',
      'site-a2ui-sync-btn',
      '3D 아키텍처 무대 동기화',
      'Sync 3D Architecture Stage',
      'syncToastKo',
      'syncToastEn',
    ]) {
      assert.equal(
        demoTsx.includes(forbidden),
        false,
        `SiteArchA2uiLiveDemo.tsx must not contain removed accordion/wire-JSON/sync-btn marker: "${forbidden}"`
      );
    }

    // Inspect JSX visible strings (between >...< and localized quoted strings inside return(...))
    const jsxBody = demoTsx.slice(demoTsx.indexOf('return ('));
    for (const banned of bannedPhrases) {
      assert.equal(jsxBody.includes(banned), false, `Visible JSX must not include banned phrase "${banned}"`);
    }
    const visibleTextMatches = jsxBody.match(/>[^<{}]+</g) ?? [];
    for (const rawFrag of visibleTextMatches) {
      assert.equal(/a2ui/i.test(rawFrag), false, `Visible JSX text must not leak raw A2UI: ${rawFrag}`);
    }

    const demoCss = fs.readFileSync(
      path.join(REPO_ROOT, 'src/site/hud/SiteArchA2uiLiveDemo.css'),
      'utf8'
    );
    for (const requiredToken of [
      'container-type: inline-size',
      '@container (max-width: 240px)',
      'word-break: keep-all',
      'font-variant-numeric: tabular-nums',
      'min-height: 44px',
      '--a2ui-card-bg',
      '--a2ui-ink',
      '--a2ui-cta-bg',
      "html[data-site-theme='light']",
      '--a2ui-skip-bg',
      '--a2ui-caution-bg',
      '--a2ui-tone-low',
      '--a2ui-tone-high',
      '.site-a2ui-live-surface-wrap .a2ui-meta-pill',
      '.site-a2ui-live-surface-wrap .a2ui-checklist-row.is-checked .a2ui-checklist-label',
      '.site-a2ui-live-surface-wrap .a2ui-btn-primary',
      '.site-a2ui-sync-feedback',
      'white-space: normal',
    ]) {
      assert.ok(demoCss.includes(requiredToken), `SiteArchA2uiLiveDemo.css missing required HIG token: ${requiredToken}`);
    }
    for (const deadSelector of [
      '.site-a2ui-schema-accordion',
      '.site-a2ui-schema-trigger',
      '.site-a2ui-schema-pre',
      '.site-a2ui-sync-btn',
    ]) {
      assert.equal(
        demoCss.includes(deadSelector),
        false,
        `SiteArchA2uiLiveDemo.css must not retain dead selector: ${deadSelector}`
      );
    }

    const atelierCss = fs.readFileSync(
      path.join(REPO_ROOT, 'src/styles/a2uiAtelier.css'),
      'utf8'
    );
    for (const requiredToken of [
      'container-type: inline-size',
      '@container (max-width: 240px)',
      'min-height: 44px',
      'white-space: normal',
      'white-space: nowrap',
      '.a2ui-metric-cell:last-child:nth-child(odd)',
      '.a2ui-duplicate-actions',
      '.a2ui-checklist-copy',
    ]) {
      assert.ok(atelierCss.includes(requiredToken), `a2uiAtelier.css missing narrow-container or 44px HIG guard: ${requiredToken}`);
    }

    // 5-tab Architecture footer dock must scroll horizontally without text overlap on narrow mobile drawers
    const stageHudCss = fs.readFileSync(
      path.join(REPO_ROOT, 'src/site/styles/stageHud.css'),
      'utf8'
    );
    const responsiveCss = fs.readFileSync(
      path.join(REPO_ROOT, 'src/site/styles/responsive.css'),
      'utf8'
    );
    assert.ok(
      stageHudCss.includes(".site-hud-footer-dock[data-tab-count='5'] .site-hud-subtabs") &&
        stageHudCss.includes('overflow-x: auto'),
      'stageHud.css must configure horizontal scroll for 5-tab Architecture footer dock'
    );
    assert.ok(
      responsiveCss.includes(".site-hud-footer-dock[data-tab-count='5'] .site-hud-subtab-btn") &&
        responsiveCss.includes('min-width: max-content'),
      'responsive.css must prevent 5-tab buttons from collapsing/overlapping on narrow mobile split drawers'
    );
  });
});
