import {
  useMemo,
  useRef,
  type ComponentType,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react';
import { ChevronLeft, Filter, Lock, Search, Trash2, X } from 'lucide-react';
import { CARBON_DOM_CONTRACT } from '../../contracts/carbonDesignContract.ts';
import {
  SUB_SLOT_META_BY_KEY,
  type FittingSlotKey,
  type FittingTabKey,
} from '../../services/fittingRenderer.ts';
import { getTopTuckOptionMeta } from '../../shared/topTuckMode.js';
import { localizeOutfitTitle, tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import { ResponsiveSheetModal } from '../common/AppUI.jsx';
import OutfitCategorySilhouetteRail from '../OutfitCategorySilhouetteRail.tsx';
import {
  ACCESSORY_BRANCH_GROUPS,
  JEWELRY_BRANCH_GROUPS,
  PARENT_CATEGORY_HEADER_LABELS,
  STUDIO_OCCASION_TABS,
  STUDIO_SEASON_FILTERS,
  type SubSlotBranchGroup,
} from './outfitStudioConstants.ts';
import type { StudioGarmentLike } from './outfitStudioFormatters.ts';
import type { StudioSlotsMap } from './outfitStudioSlots.ts';
import StudioWardrobeSlotGrid from './StudioWardrobeSlotGrid.tsx';

interface ResponsiveSheetAdapterProps {
  readonly id?: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly lang?: string;
  readonly title?: string;
  readonly maxWidth?: number;
  readonly expandable?: boolean;
  readonly children: ReactNode;
}

const ResponsiveSheetModalAdapter =
  ResponsiveSheetModal as unknown as ComponentType<ResponsiveSheetAdapterProps>;

export interface SavedOutfitSummaryLike {
  readonly id: number | string;
  readonly title?: string | null;
  readonly item_ids?: unknown;
  readonly items?: readonly StudioGarmentLike[];
  readonly [key: string]: unknown;
}

export interface UnderwearInteractionLike {
  readonly hasInteraction?: boolean;
  readonly showThroughLevel: 'visible' | 'subtle' | 'none' | string;
  readonly vplLevel: 'visible' | 'subtle' | 'none' | string;
  readonly riskLevel: 'high' | 'medium' | 'low' | string;
  readonly summaryKo: string;
  readonly summaryEn: string;
  readonly tipKo?: string;
  readonly tipEn?: string;
}

export interface StudioWardrobeDrawerProps {
  readonly variant: 'desktop' | 'mobile';
  readonly mobileOpen?: boolean;
  /** Shown above the clothes on wide screens (first 40 garments card). */
  readonly topCard?: ReactNode;
  /** A closet without clothes has nothing to list: the card stands alone. */
  readonly topCardOnly?: boolean;
  readonly onCloseMobile?: () => void;
  readonly lang?: 'ko' | 'en' | string;
  readonly slots: StudioSlotsMap;
  readonly activeSlotKey: FittingSlotKey;
  readonly activeParentTab: FittingTabKey;
  readonly equippedCountByParentTab: Partial<Record<FittingTabKey, number>>;
  readonly slotGarments: readonly StudioGarmentLike[];
  readonly rawSlotGarmentCount: number;
  readonly totalWearableCount: number;
  readonly wishlistCount: number;
  readonly includeWishlistInDrawer: boolean;
  readonly equippedWishlistCount: number;
  readonly occasionFilter: string;
  readonly seasonFilter: string;
  readonly searchQuery: string;
  readonly drawerSearchOpen: boolean;
  readonly drawerVisibleCount: number;
  readonly drawerLoadMoreRef: RefObject<HTMLDivElement | null>;
  readonly selectedInspectorId: number | string | null;
  readonly topTuckEligible: boolean;
  readonly effectiveTopTuckMode: string;
  readonly isBottomSaggingEligible: boolean;
  readonly effectiveSaggingFit: boolean;
  readonly underwearInteraction: UnderwearInteractionLike | null;
  readonly uniqueSavedOutfits?: readonly SavedOutfitSummaryLike[];
  readonly onSelectTopFittingTab: (tabKey: FittingTabKey) => void;
  readonly onStepPrevFittingTab: () => void;
  readonly onSelectSubSlotKey: (slotKey: FittingSlotKey) => void;
  readonly onToggleWishlistInDrawer: () => void;
  readonly onSetDrawerSearchOpen: Dispatch<SetStateAction<boolean>>;
  readonly onOccasionFilterChange: (occasionKey: string) => void;
  readonly onSeasonFilterChange: (seasonKey: string) => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onResetFilters: () => void;
  readonly onCycleTopTuckMode: () => void;
  readonly onToggleSaggingFit: () => void;
  readonly onOpenUnderwearSimModal: () => void;
  readonly onSelectInspectorId: Dispatch<SetStateAction<number | string | null>>;
  readonly onToggleEquip: (item: StudioGarmentLike) => void;
  readonly onUnequipSlot: (slotKey: FittingSlotKey) => void;
  readonly onNavigateToCloset: () => void;
  readonly onApplySavedOutfit?: (outfit: SavedOutfitSummaryLike) => void;
  readonly onDeleteSavedOutfit?: (outfitId: number | string) => void;
}

const LAYER_SUBTREE_CONFIG = {
  top: {
    altKey: 'top_mid' as FittingSlotKey,
    defaultKey: 'top' as FittingSlotKey,
    regionKo: '상의 레이어링 단계 선택',
    regionEn: 'Top Layering Stage',
    selectKo: '상의 단계 선택',
    selectEn: 'Select Top Layer Stage',
    options: [
      { value: 'top', ko: '1단계 · 이너 상의 (티·셔츠·니트)', en: 'Stage 1 · Base Top (Tee · Shirt · Knit)' },
      { value: 'top_mid', ko: '2단계 · 미드 레이어 (가디건·조끼)', en: 'Stage 2 · Mid Layer (Cardigan · Vest)' },
    ],
  },
  outer: {
    altKey: 'outer_mid' as FittingSlotKey,
    defaultKey: 'outer' as FittingSlotKey,
    regionKo: '외투 레이어링 단계 선택',
    regionEn: 'Outerwear Layering Stage',
    selectKo: '외투 단계 선택',
    selectEn: 'Select Outerwear Layer Stage',
    options: [
      { value: 'outer_mid', ko: '1단계 · 미드 아우터 (블레이저·자켓)', en: 'Stage 1 · Mid Outer (Blazer · Jacket)' },
      { value: 'outer', ko: '2단계 · 아우터 (코트·트렌치·패딩)', en: 'Stage 2 · Outer Coat (Coat · Trench · Puffer)' },
    ],
  },
  underwear: {
    altKey: 'underwear_top' as FittingSlotKey,
    defaultKey: 'underwear' as FittingSlotKey,
    regionKo: '언더웨어 멀티 착용 구성 선택',
    regionEn: 'Underwear Multi-Wear View',
    selectKo: '언더웨어 파트 선택',
    selectEn: 'Select Underwear Part',
    options: [
      { value: 'underwear', ko: '전체 · 멀티 착용 (상의+하의 동시 선택)', en: 'All · Multi-Wear (Top + Bottom)' },
      { value: 'underwear_top', ko: '이너 상의만 보기 (누브라 · 이너탑)', en: 'Inner Top Only (Nubra · Inner Top)' },
    ],
  },
} as const;

interface DrawerSharedProps extends StudioWardrobeDrawerProps {
  readonly resolvedLang: string;
  readonly focusedDrawerTitle: string;
  readonly hasActiveDrawerFilter: boolean;
  readonly searchInputRef: RefObject<HTMLInputElement | null>;
  readonly onToggleTitleSearch: () => void;
  readonly onFocusSearchAndFilters: () => void;
  readonly onClearSearch: () => void;
}

function resolveDrawerCategoryTitle(
  activeParentTab: FittingTabKey,
  activeSlotKey: FittingSlotKey,
  lang: string
): string {
  const parentPair = PARENT_CATEGORY_HEADER_LABELS[activeParentTab];
  const parentLabel = parentPair
    ? tx(lang, parentPair.ko, parentPair.en)
    : tx(lang, '아이템 선택', 'Select Item');
  const subMeta = SUB_SLOT_META_BY_KEY[activeSlotKey];
  if (subMeta && activeSlotKey !== 'accessory') {
    return `${parentLabel} · ${lang === 'en' ? subMeta.shortEn : subMeta.shortKo}`;
  }
  return parentLabel;
}

function resolveVplStatusLabel(interaction: UnderwearInteractionLike | null, lang: string): string {
  if (interaction?.riskLevel === 'high') return tx(lang, '비침·VPL 주의', 'VPL / Sheer');
  if (interaction?.riskLevel === 'medium') return tx(lang, '비침·VPL 미세', 'VPL Subtle');
  return tx(lang, '비침·VPL 안정', 'VPL Clean');
}

function DrawerHeaderActions(props: DrawerSharedProps) {
  const { resolvedLang: lang, wishlistCount, includeWishlistInDrawer, hasActiveDrawerFilter } =
    props;
  return (
    <div className="flex items-center gap-1.5">
      {wishlistCount > 0 && (
        <button
          type="button"
          data-studio-wishlist-toggle="true"
          aria-pressed={includeWishlistInDrawer}
          className={`sc-studio-wish-toggle ${includeWishlistInDrawer ? 'is-active' : ''}`}
          onClick={() => {
            triggerHaptic('selection');
            props.onToggleWishlistInDrawer();
          }}
        >
          <Lock size={11} aria-hidden="true" />
          <span>{tx(lang, `사고 싶은 옷 (${wishlistCount})`, `Wishlist (${wishlistCount})`)}</span>
        </button>
      )}
      <button
        type="button"
        className={`atelier-drawer-filter-btn ${hasActiveDrawerFilter ? 'has-active-filter' : ''}`.trim()}
        aria-label={tx(lang, '의류 검색 및 필터 포커스', 'Focus search and filters')}
        title={tx(lang, '검색 및 필터', 'Search & Filters')}
        onClick={props.onFocusSearchAndFilters}
      >
        <Filter size={15} />
        {hasActiveDrawerFilter && <span className="atelier-drawer-filter-dot" aria-hidden="true" />}
      </button>
    </div>
  );
}

function DrawerWishlistBanner(props: { readonly lang: string; readonly count: number }) {
  if (props.count <= 0) return null;
  return (
    <div className="px-3 pb-2">
      <div className="sc-studio-wish-banner" role="status">
        <span>
          {tx(
            props.lang,
            `구매 예정 ${props.count}벌 착용 중 · 저장 시 나만 보기로 보관돼요`,
            `Trying ${props.count} wishlist item(s) · Saved outfits stay private`
          )}
        </span>
      </div>
    </div>
  );
}

function DrawerHeaderBar(props: DrawerSharedProps) {
  const { resolvedLang: lang, variant, focusedDrawerTitle, drawerSearchOpen } = props;
  const isMobileSheet = variant === 'mobile';
  return (
    <>
      <div className="atelier-drawer-header">
        <div className="atelier-drawer-title-group">
          <button
            type="button"
            className="atelier-drawer-nav-btn"
            aria-label={
              isMobileSheet
                ? tx(lang, '옷장 서랍 닫기', 'Close wardrobe drawer')
                : tx(lang, '이전 카테고리', 'Previous category')
            }
            onClick={() => {
              if (isMobileSheet) {
                triggerHaptic('selection');
                props.onCloseMobile?.();
              } else {
                props.onStepPrevFittingTab();
              }
            }}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            className={`atelier-drawer-focused-title is-search-trigger ${drawerSearchOpen ? 'is-open' : ''}`.trim()}
            data-drawer-focused-title="true"
            aria-expanded={drawerSearchOpen}
            title={tx(lang, '눌러서 의류 검색', 'Tap to search garments')}
            onClick={props.onToggleTitleSearch}
          >
            <span className="atelier-drawer-focused-title-label">{focusedDrawerTitle}</span>
            <span className="atelier-drawer-search-hint">
              {tx(lang, '눌러서 검색', 'Tap to search')}
            </span>
          </button>
        </div>
        <DrawerHeaderActions {...props} />
      </div>
      <DrawerWishlistBanner lang={lang} count={props.equippedWishlistCount} />
    </>
  );
}

function DrawerOccasionTabs(props: DrawerSharedProps) {
  const { resolvedLang: lang, occasionFilter, onOccasionFilterChange } = props;
  return (
    <div
      className="atelier-occasion-tabs"
      role="tablist"
      aria-label={tx(lang, '무드 및 상황 필터', 'Mood & Occasion Filter')}
    >
      {STUDIO_OCCASION_TABS.map((tab) => {
        const active = occasionFilter === tab.key;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            data-outfit-occasion-tab={tab.key}
            aria-selected={active}
            className={`atelier-occasion-tab ${active ? 'is-active' : ''}`.trim()}
            onClick={() => {
              triggerHaptic('selection');
              onOccasionFilterChange(tab.key);
            }}
          >
            <span>{tx(lang, tab.ko, tab.en)}</span>
          </button>
        );
      })}
    </div>
  );
}

function DrawerSlotSearchBar(props: DrawerSharedProps) {
  const { resolvedLang: lang, searchQuery, searchInputRef } = props;
  return (
    <div className="studio-slot-search-wrap studio-clearable-input-wrap">
      <Search size={15} className="studio-slot-search-icon" aria-hidden="true" />
      <input
        ref={searchInputRef}
        type="text"
        data-outfit-garment-search="true"
        className="hig-native-input studio-slot-search-input has-clear-btn"
        placeholder={tx(lang, '의류 이름 · 브랜드 · 색상 검색', 'Search item, brand, color...')}
        aria-label={tx(lang, '코디 의류 검색', 'Search garments in slot')}
        value={searchQuery}
        onChange={(e) => props.onSearchQueryChange(e.target.value)}
        maxLength={60}
      />
      {searchQuery.length > 0 && (
        <button
          type="button"
          data-clear-outfit-search="true"
          className="studio-input-clear-btn"
          aria-label={tx(lang, '검색어 전체 지우기', 'Clear search text')}
          onClick={props.onClearSearch}
        >
          <X size={15} />
        </button>
      )}
    </div>
  );
}

function DrawerSeasonSelect(props: DrawerSharedProps) {
  const { resolvedLang: lang, seasonFilter, onSeasonFilterChange } = props;
  return (
    <div className="studio-season-dropdown-row">
      <select
        data-outfit-season-select="true"
        className="studio-dropdown-select"
        aria-label={tx(lang, '계절 필터', 'Season Filter')}
        value={seasonFilter}
        onChange={(e) => {
          triggerHaptic('selection');
          onSeasonFilterChange(e.target.value);
        }}
      >
        {STUDIO_SEASON_FILTERS.map((s) => (
          <option key={s.key} value={s.key} data-outfit-season-filter={s.key}>
            {tx(lang, s.ko, s.en)}
          </option>
        ))}
      </select>
    </div>
  );
}

function DrawerFitToolsMicroBar(props: DrawerSharedProps) {
  const { resolvedLang: lang, topTuckEligible, effectiveTopTuckMode, underwearInteraction } = props;
  if (!topTuckEligible && !props.isBottomSaggingEligible && !underwearInteraction) return null;
  const activeTuckMeta = getTopTuckOptionMeta(effectiveTopTuckMode);
  return (
    <div className="atelier-fit-micro-bar" data-fit-tools-micro-bar="true">
      {topTuckEligible && (
        <button
          type="button"
          data-top-tuck-micro-toggle="true"
          data-top-tuck-mode={effectiveTopTuckMode}
          aria-pressed={effectiveTopTuckMode !== 'auto'}
          className={`atelier-fit-micro-btn ${effectiveTopTuckMode !== 'auto' ? 'is-active' : ''}`}
          onClick={props.onCycleTopTuckMode}
        >
          <span>{tx(lang, `상의 · ${activeTuckMeta.shortKo}`, `Top · ${activeTuckMeta.shortEn}`)}</span>
        </button>
      )}
      {props.isBottomSaggingEligible && (
        <button
          type="button"
          data-sagging-fit-toggle="true"
          aria-pressed={props.effectiveSaggingFit}
          className={`atelier-fit-micro-btn ${props.effectiveSaggingFit ? 'is-active' : ''}`}
          onClick={props.onToggleSaggingFit}
        >
          <span>{tx(lang, props.effectiveSaggingFit ? '새깅 핏 · ON' : '새깅 핏 · OFF', props.effectiveSaggingFit ? 'Sagging · ON' : 'Sagging · OFF')}</span>
        </button>
      )}
      {underwearInteraction && (
        <button
          type="button"
          data-underwear-sim-trigger="true"
          data-underwear-risk={underwearInteraction.riskLevel}
          className={`atelier-fit-micro-btn ${underwearInteraction.riskLevel === 'high' ? 'is-alert' : ''}`}
          onClick={() => {
            triggerHaptic('selection');
            props.onOpenUnderwearSimModal();
          }}
        >
          <span>{resolveVplStatusLabel(underwearInteraction, lang)}</span>
        </button>
      )}
    </div>
  );
}

function LayerStageSubTreePanel(props: DrawerSharedProps) {
  const { resolvedLang: lang, activeParentTab, activeSlotKey, onSelectSubSlotKey } = props;
  if (activeParentTab !== 'top' && activeParentTab !== 'outer' && activeParentTab !== 'underwear') {
    return null;
  }
  const cfg = LAYER_SUBTREE_CONFIG[activeParentTab];
  const stageValue = activeSlotKey === cfg.altKey ? cfg.altKey : cfg.defaultKey;
  return (
    <div
      className="studio-subtree-panel"
      data-layer-subtree={activeParentTab}
      role="region"
      aria-label={tx(lang, cfg.regionKo, cfg.regionEn)}
    >
      <div className="studio-subtree-select-wrap">
        <select
          data-layer-stage-select={activeParentTab}
          className="studio-dropdown-select"
          aria-label={tx(lang, cfg.selectKo, cfg.selectEn)}
          value={stageValue}
          onChange={(e) => {
            triggerHaptic('selection');
            onSelectSubSlotKey(e.target.value as FittingSlotKey);
          }}
        >
          {cfg.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {tx(lang, opt.ko, opt.en)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function BodyPartOptGroup(props: {
  readonly group: SubSlotBranchGroup;
  readonly slots: StudioSlotsMap;
  readonly lang: string;
}) {
  const { group, slots, lang } = props;
  return (
    <optgroup label={lang === 'en' ? group.branchEn : group.branchKo}>
      {group.items.map((sub) => {
        const equippedInSub = Boolean(slots[sub.key]);
        const labelText = lang === 'en' ? sub.labelEn : sub.labelKo;
        return (
          <option key={sub.key} value={sub.key}>
            {equippedInSub ? `✓ ${labelText} (${tx(lang, '착용 중', 'Worn')})` : labelText}
          </option>
        );
      })}
    </optgroup>
  );
}

function BodyPartSubTreePanel(props: DrawerSharedProps) {
  const { resolvedLang: lang, slots, activeParentTab, activeSlotKey, onSelectSubSlotKey } = props;
  const isAcc = activeParentTab === 'accessory';
  const isJwl = activeParentTab === 'jewelry';
  if (!isAcc && !isJwl) return null;
  const branchGroups = isAcc ? ACCESSORY_BRANCH_GROUPS : JEWELRY_BRANCH_GROUPS;
  return (
    <div
      className="studio-subtree-panel"
      data-accessory-subtree={isAcc ? 'true' : undefined}
      data-jewelry-subtree={isJwl ? 'true' : undefined}
      role="region"
      aria-label={
        isAcc
          ? tx(lang, '액세서리 부위별 착용 선택', 'Accessory Body-Part Selector')
          : tx(lang, '주얼리 부위별 착용 선택', 'Jewelry Body-Part Selector')
      }
    >
      <div className="studio-subtree-select-wrap">
        <select
          data-subtree-select={isAcc ? 'accessory' : 'jewelry'}
          className="studio-dropdown-select"
          aria-label={
            isAcc
              ? tx(lang, '액세서리 부위 선택', 'Select Accessory Part')
              : tx(lang, '주얼리 부위 선택', 'Select Jewelry Part')
          }
          value={activeSlotKey}
          onChange={(e) => {
            triggerHaptic('selection');
            onSelectSubSlotKey(e.target.value as FittingSlotKey);
          }}
        >
          {branchGroups.map((group) => (
            <BodyPartOptGroup key={group.branchKey} group={group} slots={slots} lang={lang} />
          ))}
        </select>
      </div>
    </div>
  );
}

function SavedOutfitsRail(props: {
  readonly lang: string;
  readonly uniqueSavedOutfits: readonly SavedOutfitSummaryLike[];
  readonly onApplySavedOutfit?: (outfit: SavedOutfitSummaryLike) => void;
  readonly onDeleteSavedOutfit?: (outfitId: number | string) => void;
}) {
  const { lang, uniqueSavedOutfits, onApplySavedOutfit, onDeleteSavedOutfit } = props;
  if (uniqueSavedOutfits.length === 0) return null;
  return (
    <div className="studio-saved-looks-rail" aria-label="Saved Outfits">
      {uniqueSavedOutfits.map((outfit) => {
        const displayOutfitTitle = localizeOutfitTitle(outfit.title, lang);
        return (
          <div key={outfit.id} className="studio-saved-look-chip">
            <button
              type="button"
              className="studio-saved-look-select"
              onClick={() => onApplySavedOutfit?.(outfit)}
            >
              {displayOutfitTitle}
            </button>
            <button
              type="button"
              className="studio-saved-look-del"
              aria-label={lang === 'en' ? `Delete ${displayOutfitTitle}` : `${outfit.title} 삭제`}
              onClick={() => onDeleteSavedOutfit?.(outfit.id)}
            >
              <Trash2 size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function DrawerCategoryAndGrid(props: DrawerSharedProps) {
  const isMobile = props.variant === 'mobile';
  return (
    <div className="atelier-drawer-body">
      <OutfitCategorySilhouetteRail
        activeParentTab={props.activeParentTab}
        equippedCountByParentTab={props.equippedCountByParentTab}
        lang={props.resolvedLang}
        isDesktopDrawer={!isMobile}
        onSelectTab={props.onSelectTopFittingTab}
      />
      <StudioWardrobeSlotGrid
        lang={props.resolvedLang}
        slots={props.slots}
        activeSlotKey={props.activeSlotKey}
        activeParentTab={props.activeParentTab}
        slotGarments={props.slotGarments}
        rawSlotGarmentCount={props.rawSlotGarmentCount}
        totalWearableCount={props.totalWearableCount}
        drawerVisibleCount={props.drawerVisibleCount}
        drawerLoadMoreRef={props.drawerLoadMoreRef}
        selectedInspectorId={props.selectedInspectorId}
        hasFilterOrSearch={props.hasActiveDrawerFilter}
        closeOnPick={isMobile}
        onSelectInspectorId={props.onSelectInspectorId}
        onToggleEquip={props.onToggleEquip}
        onUnequipSlot={props.onUnequipSlot}
        onCloseMobileSheet={props.onCloseMobile}
        onResetFilters={props.onResetFilters}
        onNavigateToCloset={props.onNavigateToCloset}
      />
    </div>
  );
}

function DrawerInnerBody(props: DrawerSharedProps) {
  const showSearchBar = props.drawerSearchOpen || props.searchQuery.trim().length > 0;
  return (
    <>
      <DrawerHeaderBar {...props} />
      <DrawerOccasionTabs {...props} />
      <div className="atelier-filter-strip">
        {showSearchBar && <DrawerSlotSearchBar {...props} />}
        <DrawerSeasonSelect {...props} />
        <DrawerFitToolsMicroBar {...props} />
      </div>
      <LayerStageSubTreePanel {...props} />
      <BodyPartSubTreePanel {...props} />
      <DrawerCategoryAndGrid {...props} />
    </>
  );
}

function useDrawerSearchControls(
  onSetDrawerSearchOpen: Dispatch<SetStateAction<boolean>>,
  onSearchQueryChange: (query: string) => void
) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  return {
    searchInputRef,
    onToggleTitleSearch: () => {
      triggerHaptic('selection');
      onSetDrawerSearchOpen((prev) => {
        const next = !prev;
        if (next) requestAnimationFrame(() => searchInputRef.current?.focus());
        return next;
      });
    },
    onFocusSearchAndFilters: () => {
      triggerHaptic('selection');
      onSetDrawerSearchOpen(true);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    },
    onClearSearch: () => {
      triggerHaptic('selection');
      onSearchQueryChange('');
      searchInputRef.current?.focus();
    },
  };
}

export default function StudioWardrobeDrawer(props: StudioWardrobeDrawerProps) {
  const lang = props.lang ?? 'ko';
  const activeSlotCategoryTitle = useMemo(
    () => resolveDrawerCategoryTitle(props.activeParentTab, props.activeSlotKey, lang),
    [props.activeParentTab, props.activeSlotKey, lang]
  );
  const searchControls = useDrawerSearchControls(
    props.onSetDrawerSearchOpen,
    props.onSearchQueryChange
  );
  const sharedProps: DrawerSharedProps = {
    ...props,
    resolvedLang: lang,
    focusedDrawerTitle: activeSlotCategoryTitle,
    hasActiveDrawerFilter:
      props.occasionFilter !== 'all' ||
      props.seasonFilter !== 'all' ||
      props.searchQuery.trim().length > 0,
    ...searchControls,
  };
  if (props.variant === 'mobile') {
    return (
      <ResponsiveSheetModalAdapter
        id="outfit-mobile-wardrobe-sheet"
        open={Boolean(props.mobileOpen)}
        onClose={() => props.onCloseMobile?.()}
        lang={lang}
        title={activeSlotCategoryTitle}
        maxWidth={520}
        expandable={true}
      >
        <DrawerInnerBody {...sharedProps} />
      </ResponsiveSheetModalAdapter>
    );
  }
  return (
    <aside id={CARBON_DOM_CONTRACT.studioSlotPickerId} className="studio-desktop-picker-col">
      {props.topCard}
      {!props.topCardOnly && <DrawerInnerBody {...sharedProps} />}
      <SavedOutfitsRail
        lang={lang}
        uniqueSavedOutfits={props.uniqueSavedOutfits ?? []}
        onApplySavedOutfit={props.onApplySavedOutfit}
        onDeleteSavedOutfit={props.onDeleteSavedOutfit}
      />
    </aside>
  );
}
