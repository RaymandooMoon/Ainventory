import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CARBON_DOM_CONTRACT } from '../../src/contracts/carbonDesignContract.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const EXTRACTED_STUDIO_UI_FILES = [
  'src/components/studio/StudioTopHeaderBar.tsx',
  'src/components/studio/StudioWardrobeSlotGrid.tsx',
  'src/components/studio/StudioWardrobeDrawer.tsx',
  'src/components/studio/StudioWeatherIslandContent.tsx',
  'src/components/studio/StudioAuxiliaryDialogs.tsx',
] as const;

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('OutfitStudioView Step 4 extracted UI DOM contracts & boundaries', () => {
  it('preserves StudioTopHeaderBar DOM contracts, store prefetch wiring, and single theme toggle', () => {
    const src = readRepoFile('src/components/studio/StudioTopHeaderBar.tsx');

    assert.match(src, /<header id="hig-top-bar" className="hig-top-bar atelier-top-bar">/);
    assert.match(src, /className="hig-top-bar-left"/);
    assert.match(src, /className="hig-top-bar-titles"/);
    assert.match(src, /<h1 className="sr-only">\{tx\(lang, '코디', 'Outfits'\)\}<\/h1>/);
    assert.match(src, /className="hig-top-bar-actions"/);
    assert.match(src, /data-outfit-theme-toggle="true"/);
    assert.match(src, /data-open-store-btn="true"/);
    assert.match(src, /className="store-header-dot"/);
    assert.match(src, /data-store-free-draw-bubble=\{bubbleVisible \? 'true' : 'false'\}/);
    assert.match(src, /오늘의 무료 뽑기 상품이 남았어요!/);
    assert.match(src, /Free daily draw left!/);

    // prefetchStoreModal direct import and pointer/focus triggers on store button only
    assert.match(
      src,
      /import\s*\{\s*prefetchStoreModal\s*\}\s*from\s*'\.\.\/gacha\/storeModalLoader\.ts';/
    );
    assert.match(
      src,
      /data-open-store-btn="true"[\s\S]*?onPointerEnter=\{prefetchStoreModal\}[\s\S]*?onFocus=\{prefetchStoreModal\}/
    );
    const bubbleBlock = src.slice(src.indexOf('data-store-free-draw-bubble={bubbleVisible'));
    assert.doesNotMatch(bubbleBlock, /onPointerEnter=\{prefetchStoreModal\}/);
    assert.doesNotMatch(bubbleBlock, /onFocus=\{prefetchStoreModal\}/);

    // TopRightUtilityActions must not receive theme/onToggleTheme (avoids duplicate theme toggle)
    const utilityCallMatch = src.match(/<TopRightUtilityActionsAdapter[\s\S]*?\/>/);
    assert.ok(utilityCallMatch, 'expected TopRightUtilityActionsAdapter JSX invocation');
    assert.doesNotMatch(utilityCallMatch[0], /\btheme=/);
    assert.doesNotMatch(utilityCallMatch[0], /\bonToggleTheme=/);
  });

  it('preserves StudioWardrobeSlotGrid pinned dock, inspector, empty states, packshot cards, and load-more sentinel', () => {
    const src = readRepoFile('src/components/studio/StudioWardrobeSlotGrid.tsx');

    assert.match(src, /className="atelier-drawer-grid-col"/);
    assert.match(src, /className="atelier-pinned-equipped-dock"/);
    assert.match(src, /className="atelier-pinned-equipped-dock flex flex-col gap-2"/);
    assert.match(src, /data-pinned-inspector-card=\{inspectedItem\.id\}/);
    assert.match(src, /data-equip-inspector-btn="true"/);
    assert.match(src, /data-pinned-equipped-card=/);
    assert.match(src, /data-pinned-unequip-btn="true"/);
    assert.match(src, /data-bag-strap-badge=\{bagBadge\.strapBadge\}/);
    assert.match(src, /data-bag-carry-style=\{bagBadge\.carryStyle\}/);
    assert.match(src, /착용 중 · 이너 상의/);
    assert.match(src, /착용 중 · 이너 하의/);
    assert.match(src, /착용 중 · 원피스/);

    assert.match(src, /className="atelier-drawer-grid-scroll"/);
    assert.match(src, /data-slot-equipped-only="true"/);
    assert.match(src, /data-slot-empty-state="true"/);
    assert.match(src, /data-reset-outfit-filters="true"/);
    assert.match(src, /data-empty-go-closet-btn="true"/);
    assert.match(src, /className="studio-mini-inventory-grid"/);
    assert.match(src, /data-slot-garment-id=\{item\.id\}/);
    assert.match(src, /aria-expanded=\{isExpanded \? 'true' : 'false'\}/);
    assert.match(src, /studio-mini-garment-card atelier-packshot-card/);
    assert.match(src, /className="sc-studio-wish-badge"/);
    assert.match(src, /className="atelier-packshot-selected-tag"/);
    assert.match(src, /className="studio-opposite-side-badge"/);
    assert.match(src, /className="studio-mini-material-tag"/);
    assert.match(src, /ref=\{drawerLoadMoreRef\}/);
  });

  it('preserves StudioWardrobeDrawer desktop aside, mobile sheet, filter controls, subtree selectors, and saved rail', () => {
    const src = readRepoFile('src/components/studio/StudioWardrobeDrawer.tsx');

    assert.equal(CARBON_DOM_CONTRACT.studioSlotPickerId, 'studio-slot-picker');
    assert.match(
      src,
      /<aside id=\{CARBON_DOM_CONTRACT\.studioSlotPickerId\} className="studio-desktop-picker-col">/
    );
    assert.match(src, /id="outfit-mobile-wardrobe-sheet"/);
    assert.match(src, /useRef<HTMLInputElement \| null>\(null\)/);

    assert.match(src, /data-drawer-focused-title="true"/);
    assert.match(src, /data-studio-wishlist-toggle="true"/);
    assert.match(src, /className="sc-studio-wish-banner" role="status"/);
    assert.match(src, /role="tablist"/);
    assert.match(src, /data-outfit-occasion-tab=\{tab\.key\}/);
    assert.match(src, /data-outfit-garment-search="true"/);
    assert.match(src, /data-clear-outfit-search="true"/);
    assert.match(src, /data-outfit-season-select="true"/);
    assert.match(src, /data-outfit-season-filter=\{s\.key\}/);

    assert.match(src, /data-fit-tools-micro-bar="true"/);
    assert.match(src, /data-top-tuck-micro-toggle="true"/);
    assert.match(src, /data-top-tuck-mode=\{effectiveTopTuckMode\}/);
    assert.match(src, /data-sagging-fit-toggle="true"/);
    assert.match(src, /data-underwear-sim-trigger="true"/);
    assert.match(src, /data-underwear-risk=\{underwearInteraction\.riskLevel\}/);

    assert.match(src, /data-layer-subtree=/);
    assert.match(src, /data-layer-stage-select=/);
    assert.match(src, /data-accessory-subtree=/);
    assert.match(src, /data-jewelry-subtree=/);
    assert.match(src, /data-subtree-select=/);

    assert.match(src, /className="studio-saved-looks-rail" aria-label="Saved Outfits"/);
    assert.match(src, /import OutfitCategorySilhouetteRail from '\.\.\/OutfitCategorySilhouetteRail\.tsx';/);
    assert.match(src, /import StudioWardrobeSlotGrid from '\.\/StudioWardrobeSlotGrid\.tsx';/);
  });

  it('preserves StudioWeatherIslandContent forecast controls, scenario selector, and Look 1/2 multi-variant DOM contracts', () => {
    const src = readRepoFile('src/components/studio/StudioWeatherIslandContent.tsx');

    assert.match(src, /export function StudioWeatherCondIcon/);
    assert.match(src, /className="weather-popup-content"/);
    assert.match(src, /data-weather-day-target="today"/);
    assert.match(src, /data-weather-day-target="tomorrow"/);
    assert.match(src, /id="log-tomorrow-outfit-btn"/);
    assert.doesNotMatch(src, /'9°\/17°'/);
    assert.match(src, /data-weather-surface-reason="true"/);
    assert.match(src, /data-weather-source-caption="true"/);
    assert.match(src, /data-weather-scenario="live"/);
    assert.match(src, /data-weather-scenario-select="true"/);
    assert.match(src, /data-weather-scenario=\{sc\.key\}/);

    assert.match(src, /data-weather-look-card=\{lookIdx \+ 1\}/);
    assert.match(src, /data-look-style-select=\{String\(lookIdx \+ 1\)\}/);
    assert.match(src, /data-popup-apply-look=\{String\(lookIdx\)\}/);
    assert.match(src, /data-look-variant-btn=\{`\$\{lookIdx \+ 1\}-\$\{slotNum\}`\}/);
    assert.match(src, /data-look-variant-locked=\{isLocked \? 'true' : 'false'\}/);
    assert.match(src, /data-look-variants-paywall-hint="true"/);
    assert.match(src, /tabular-nums/);
  });

  it('preserves StudioAuxiliaryDialogs 7 auxiliary sheets/modals while keeping AddGarmentModal and LazyStoreModalHost outside', () => {
    const src = readRepoFile('src/components/studio/StudioAuxiliaryDialogs.tsx');

    assert.match(src, /id="street-sagging-prompt-modal"/);
    assert.match(src, /data-street-sagging-prompt="true"/);
    assert.match(src, /data-street-sagging-accept="true"/);
    assert.match(src, /data-street-sagging-decline="true"/);

    assert.match(src, /id="underwear-vpl-sim-modal"/);
    assert.match(src, /data-underwear-sim-card="true"/);
    assert.match(src, /data-underwear-risk=\{underwearInteraction\.riskLevel\}/);

    assert.match(src, /id="tomorrow-outfit-prompt-modal"/);
    assert.match(src, /data-tomorrow-outfit-modal="true"/);
    assert.match(src, /data-tomorrow-prompt-no="true"/);
    assert.match(src, /data-tomorrow-prompt-yes="true"/);

    assert.match(src, /id="outfit-saved-calendar-modal"/);
    assert.match(src, /data-outfit-saved-calendar-modal="true"/);
    assert.match(src, /data-saved-calendar-close="true"/);
    assert.match(src, /data-saved-calendar-go="true"/);

    assert.match(src, /<BackgroundPickerModal/);
    assert.match(src, /<ResaleListingKitModal/);
    assert.match(src, /<OutfitExplanationPopup/);

    assert.doesNotMatch(src, /AddGarmentModal/);
    assert.doesNotMatch(src, /LazyStoreModalHost/);
    assert.doesNotMatch(src, /StoreModal/);
  });

  it('wires all extracted UI components cleanly inside OutfitStudioView without breaking parent test boundaries', () => {
    const studioSrc = readRepoFile('src/components/OutfitStudioView.jsx');

    assert.match(studioSrc, /import StudioTopHeaderBar from '\.\/studio\/StudioTopHeaderBar\.tsx';/);
    assert.match(
      studioSrc,
      /import StudioWardrobeDrawer from '\.\/studio\/StudioWardrobeDrawer\.tsx';/
    );
    assert.match(
      studioSrc,
      /import StudioWeatherIslandContent,\s*\{\s*StudioWeatherCondIcon,?\s*\}\s*from '\.\/studio\/StudioWeatherIslandContent\.tsx';/
    );
    assert.match(
      studioSrc,
      /import StudioAuxiliaryDialogs from '\.\/studio\/StudioAuxiliaryDialogs\.tsx';/
    );

    assert.match(studioSrc, /<StudioTopHeaderBar/);
    assert.match(
      studioSrc,
      /<div className="studio-25d-layout">[\s\S]*?<StudioWardrobeDrawer[\s\S]*?variant="desktop"[\s\S]*?<\/div>\s*\n\s*\{\/\* Weather/
    );
    assert.match(studioSrc, /<WeatherDynamicIslandModal[\s\S]*?id=\{CARBON_DOM_CONTRACT\.weatherRecommendPanelId\}/);
    assert.match(studioSrc, /<StudioWeatherIslandContent/);
    assert.match(studioSrc, /<StudioWardrobeDrawer[\s\S]*?variant="mobile"/);
    assert.match(studioSrc, /<StudioAuxiliaryDialogs/);

    // Existing static unit test contracts stay in OutfitStudioView.jsx
    assert.match(studioSrc, /const AddGarmentModal = lazy\(\(\) => import\('\.\/AddGarmentModal\.jsx'\)\);/);
    assert.match(studioSrc, /<AddGarmentModal[\s\S]*?open=\{addGarmentModalOpen\}/);
    assert.match(studioSrc, /<LazyStoreModalHost/);
    assert.doesNotMatch(studioSrc, /import\s*\{\s*prefetchStoreModal\s*\}/);

    // Removed inline JSX render helpers
    for (const helperName of [
      'renderSlotSearchBar',
      'renderFitToolsMicroBar',
      'renderSeasonFilterRail',
      'renderSubTreePanel',
      'renderDrawerHeader',
      'renderOccasionTabs',
      'renderPinnedEquippedCard',
      'renderSlotInventoryGrid',
    ]) {
      assert.doesNotMatch(
        studioSrc,
        new RegExp(`const\\s+${helperName}\\s*=`),
        `expected ${helperName} to be extracted out of OutfitStudioView.jsx`
      );
    }
  });

  it('keeps all 5 extracted TSX files free of static three imports, non-component exports, bloat, and forbidden copy', () => {
    const forbiddenCopy = [/누끼/, /원천 차단/, /파편화된/, /effortlessly/i, /seamless/i];

    for (const relPath of EXTRACTED_STUDIO_UI_FILES) {
      const src = readRepoFile(relPath);
      const lineCount = src.split('\n').length;

      assert.ok(lineCount < 800, `${relPath} must stay <800 lines, got ${lineCount}`);
      assert.doesNotMatch(src, /from\s+['"]three(?:\/|['"])/, `${relPath} must not statically import three`);
      assert.doesNotMatch(src, /StoreModal\.jsx/, `${relPath} must not statically import StoreModal.jsx`);
      assert.doesNotMatch(
        src,
        /export\s+function\s+[a-z]/,
        `${relPath} must not export camelCase functions (oxlint react/only-export-components)`
      );

      for (const re of forbiddenCopy) {
        assert.equal(re.test(src), false, `${relPath} matched forbidden Humanizer pattern ${re}`);
      }
    }
  });
});
