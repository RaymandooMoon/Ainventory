import { useMemo, type ComponentType, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Check, Plus, RotateCcw, X } from 'lucide-react';
import {
  getOppositeSideSubSlot,
  isAccessorySlotKey,
  isJewelrySlotKey,
  type FittingSlotKey,
  type FittingTabKey,
} from '../../services/fittingRenderer.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import GarmentObject25D from '../GarmentObject25D.jsx';
import {
  resolveBagCarryBadge,
  resolveGarmentDisplayName,
  resolveGarmentInspectorSpecs,
  resolveInspectorMaterialLabel,
  type GarmentInspectorSpecs,
  type StudioGarmentLike,
} from './outfitStudioFormatters.ts';
import type { StudioSlotsMap } from './outfitStudioSlots.ts';

interface GarmentThumbProps {
  readonly item: StudioGarmentLike;
  readonly alt: string;
  readonly padding?: string;
  readonly eager?: boolean;
  readonly fetchPriority?: 'auto' | 'high' | 'low';
}

const GarmentThumb = GarmentObject25D as unknown as ComponentType<GarmentThumbProps>;

export interface StudioWardrobeSlotGridProps {
  readonly lang?: 'ko' | 'en' | string;
  readonly slots: StudioSlotsMap;
  readonly activeSlotKey: FittingSlotKey;
  readonly activeParentTab: FittingTabKey;
  readonly slotGarments: readonly StudioGarmentLike[];
  readonly rawSlotGarmentCount: number;
  readonly totalWearableCount: number;
  readonly drawerVisibleCount: number;
  readonly drawerLoadMoreRef: RefObject<HTMLDivElement | null>;
  readonly selectedInspectorId: number | string | null;
  readonly hasFilterOrSearch: boolean;
  readonly closeOnPick?: boolean;
  readonly onSelectInspectorId: Dispatch<SetStateAction<number | string | null>>;
  readonly onToggleEquip: (item: StudioGarmentLike) => void;
  readonly onUnequipSlot: (slotKey: FittingSlotKey) => void;
  readonly onCloseMobileSheet?: () => void;
  readonly onResetFilters: () => void;
  readonly onNavigateToCloset: () => void;
}

interface PinnedSlotInfo {
  readonly item: StudioGarmentLike;
  readonly slotKey: FittingSlotKey;
  readonly isOnepieceFallback: boolean;
}

function resolveSlotEmptyCopy(lang: string, isFilterEmptyOnly: boolean, totalWearableCount: number) {
  const titleText = isFilterEmptyOnly
    ? tx(
        lang,
        '검색어 또는 필터 조건에 맞는 의류가 없습니다.',
        'No garments match the current search or filter.'
      )
    : totalWearableCount === 0
      ? tx(lang, '아직 옷장에 등록된 의류가 없습니다.', 'Your closet has no garments yet.')
      : tx(
          lang,
          '이 카테고리에 선택 가능한 의류가 없습니다.',
          'No selectable garments in this category yet.'
        );
  const descText = isFilterEmptyOnly
    ? tx(
        lang,
        '필터를 초기화하면 이 카테고리의 전체 의류를 다시 확인할 수 있습니다.',
        'Reset filters to view all garments available in this slot.'
      )
    : tx(
        lang,
        '옷장에서 의류 사진을 등록하면 4각도 AI 가상 피팅과 날씨 코디에 즉시 활용됩니다.',
        'Add garments in your Closet to try them on across 4 angles and weather scenes.'
      );
  return { titleText, descText };
}

function SpecMetaPills(props: {
  readonly item: StudioGarmentLike;
  readonly specs: GarmentInspectorSpecs;
  readonly includeBagBadge: boolean;
  readonly lang: string;
}) {
  const { item, specs, includeBagBadge, lang } = props;
  const bagBadge = includeBagBadge ? resolveBagCarryBadge(item, lang) : null;
  return (
    <div className="atelier-spec-meta-pills">
      <span className="atelier-spec-meta-pill">
        <span
          className="atelier-spec-color-dot"
          style={{ backgroundColor: specs.colorHex }}
          aria-hidden="true"
        />
        <span>{specs.colorLabel}</span>
      </span>
      <span className="atelier-spec-meta-pill">{specs.materialLabel}</span>
      <span className="atelier-spec-meta-pill">{specs.seasonLabel}</span>
      {bagBadge && (
        <span
          className="atelier-spec-meta-pill"
          data-bag-strap-badge={bagBadge.strapBadge}
          data-bag-carry-style={bagBadge.carryStyle}
        >
          {bagBadge.label}
        </span>
      )}
    </div>
  );
}

function SpecCardBody(props: {
  readonly item: StudioGarmentLike;
  readonly specs: GarmentInspectorSpecs;
  readonly includeBagBadge: boolean;
  readonly lang: string;
}) {
  const { item, specs, includeBagBadge, lang } = props;
  return (
    <div className="atelier-spec-main-row">
      <div className="atelier-spec-info-col">
        <span className="atelier-spec-item-name">{specs.displayName}</span>
        <span className="atelier-spec-brand-line">
          {`${specs.brandLabel} · ${specs.subcategoryLabel}`}
        </span>
        <SpecMetaPills item={item} specs={specs} includeBagBadge={includeBagBadge} lang={lang} />
      </div>
      <div className="atelier-spec-thumb-squircle">
        <GarmentThumb item={item} alt={specs.displayName} padding="8%" />
      </div>
    </div>
  );
}

function InspectedStatusBar(props: {
  readonly lang: string;
  readonly isEquippedOpposite: boolean;
  readonly oppositeBadgeLabel: string;
  readonly onWear: () => void;
  readonly onDismiss: () => void;
}) {
  const { lang, isEquippedOpposite, oppositeBadgeLabel, onWear, onDismiss } = props;
  return (
    <div className="atelier-spec-status-bar">
      <div className="atelier-spec-status-left">
        <span className="atelier-spec-status-pill is-selected">
          <span>{tx(lang, '선택됨', 'Selected')}</span>
        </span>
        {isEquippedOpposite && (
          <span className="atelier-spec-opposite-chip">{oppositeBadgeLabel}</span>
        )}
      </div>
      <div className="atelier-spec-status-actions">
        <button
          type="button"
          data-equip-inspector-btn="true"
          className="atelier-spec-equip-btn"
          onClick={onWear}
        >
          {tx(lang, '착용', 'Wear')}
        </button>
        <button
          type="button"
          className="atelier-spec-dismiss-btn"
          aria-label={tx(lang, '선택 닫기', 'Close preview')}
          onClick={onDismiss}
        >
          <X size={13} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function InspectedItemSpecCard(props: {
  readonly inspectedItem: StudioGarmentLike;
  readonly activeSlotKey: FittingSlotKey;
  readonly slots: StudioSlotsMap;
  readonly lang: string;
  readonly closeOnPick: boolean;
  readonly onToggleEquip: (item: StudioGarmentLike) => void;
  readonly onCloseMobileSheet?: () => void;
  readonly onSelectInspectorId: Dispatch<SetStateAction<number | string | null>>;
}) {
  const { inspectedItem, activeSlotKey, slots, lang, closeOnPick } = props;
  const specs = resolveGarmentInspectorSpecs(inspectedItem, lang);
  const oppositeSlotKey = getOppositeSideSubSlot(activeSlotKey);
  const oppositeItem = oppositeSlotKey ? slots[oppositeSlotKey] : null;
  const isEquippedOpposite = Boolean(oppositeItem && oppositeItem.id === inspectedItem.id);
  const oppositeBadgeLabel = oppositeSlotKey?.endsWith('_left')
    ? tx(lang, 'L 착용', 'Worn L')
    : tx(lang, 'R 착용', 'Worn R');
  return (
    <div className="atelier-pinned-equipped-dock">
      <div
        className="atelier-inventory-spec-card is-pinned is-inspecting"
        data-pinned-inspector-card={inspectedItem.id}
        role="region"
        aria-label={tx(lang, '선택한 아이템 상세 정보', 'Selected item details')}
      >
        <InspectedStatusBar
          lang={lang}
          isEquippedOpposite={isEquippedOpposite}
          oppositeBadgeLabel={oppositeBadgeLabel}
          onWear={() => {
            props.onToggleEquip(inspectedItem);
            if (closeOnPick) props.onCloseMobileSheet?.();
          }}
          onDismiss={() => {
            triggerHaptic('selection');
            props.onSelectInspectorId(null);
          }}
        />
        <SpecCardBody item={inspectedItem} specs={specs} includeBagBadge={true} lang={lang} />
      </div>
    </div>
  );
}

function EquippedSpecCardItem(props: {
  readonly item: StudioGarmentLike;
  readonly slotKey: FittingSlotKey;
  readonly statusLabel: string;
  readonly ariaLabel: string;
  readonly includeBagBadge: boolean;
  readonly lang: string;
  readonly onUnequipSlot: (slotKey: FittingSlotKey) => void;
}) {
  const { item, slotKey, statusLabel, ariaLabel, includeBagBadge, lang, onUnequipSlot } = props;
  const specs = resolveGarmentInspectorSpecs(item, lang);
  return (
    <div
      className="atelier-inventory-spec-card is-pinned"
      data-pinned-equipped-card={item.id}
      role="region"
      aria-label={ariaLabel}
    >
      <div className="atelier-spec-status-bar">
        <span className="atelier-spec-status-pill is-equipped">
          <Check size={11} strokeWidth={2.8} aria-hidden="true" />
          <span>{statusLabel}</span>
        </span>
        <button
          type="button"
          data-pinned-unequip-btn="true"
          className="atelier-spec-unequip-btn"
          onClick={() => onUnequipSlot(slotKey)}
        >
          {tx(lang, '해제', 'Remove')}
        </button>
      </div>
      <SpecCardBody item={item} specs={specs} includeBagBadge={includeBagBadge} lang={lang} />
    </div>
  );
}

function UnderwearEquippedDock(props: {
  readonly lang: string;
  readonly slots: StudioSlotsMap;
  readonly onUnequipSlot: (slotKey: FittingSlotKey) => void;
}) {
  const { lang, slots, onUnequipSlot } = props;
  const cards: Array<{ slotKey: FittingSlotKey; item: StudioGarmentLike; statusLabel: string }> =
    [];
  if (slots.underwear_top) {
    cards.push({
      slotKey: 'underwear_top',
      item: slots.underwear_top,
      statusLabel: tx(lang, '착용 중 · 이너 상의', 'Equipped · Inner Top'),
    });
  }
  if (slots.underwear) {
    cards.push({
      slotKey: 'underwear',
      item: slots.underwear,
      statusLabel: tx(lang, '착용 중 · 이너 하의', 'Equipped · Underwear'),
    });
  }
  if (cards.length === 0) return null;
  return (
    <div className="atelier-pinned-equipped-dock flex flex-col gap-2">
      {cards.map((entry) => (
        <EquippedSpecCardItem
          key={entry.slotKey}
          item={entry.item}
          slotKey={entry.slotKey}
          statusLabel={entry.statusLabel}
          ariaLabel={tx(lang, '현재 착용 중인 언더웨어', 'Currently equipped underwear')}
          includeBagBadge={false}
          lang={lang}
          onUnequipSlot={onUnequipSlot}
        />
      ))}
    </div>
  );
}

function PinnedEquippedDock(props: {
  readonly lang: string;
  readonly slots: StudioSlotsMap;
  readonly activeSlotKey: FittingSlotKey;
  readonly activeParentTab: FittingTabKey;
  readonly inspectedItem: StudioGarmentLike | null;
  readonly pinnedSlotInfo: PinnedSlotInfo | null;
  readonly closeOnPick: boolean;
  readonly onSelectInspectorId: Dispatch<SetStateAction<number | string | null>>;
  readonly onToggleEquip: (item: StudioGarmentLike) => void;
  readonly onUnequipSlot: (slotKey: FittingSlotKey) => void;
  readonly onCloseMobileSheet?: () => void;
}) {
  const { lang, slots, activeSlotKey, activeParentTab, inspectedItem, pinnedSlotInfo } = props;
  if (inspectedItem) {
    return (
      <InspectedItemSpecCard
        inspectedItem={inspectedItem}
        activeSlotKey={activeSlotKey}
        slots={slots}
        lang={lang}
        closeOnPick={props.closeOnPick}
        onToggleEquip={props.onToggleEquip}
        onCloseMobileSheet={props.onCloseMobileSheet}
        onSelectInspectorId={props.onSelectInspectorId}
      />
    );
  }
  if (activeParentTab === 'underwear') {
    return <UnderwearEquippedDock lang={lang} slots={slots} onUnequipSlot={props.onUnequipSlot} />;
  }
  if (!pinnedSlotInfo?.item) return null;
  const statusLabel = pinnedSlotInfo.isOnepieceFallback
    ? tx(lang, '착용 중 · 원피스', 'Equipped · Dress')
    : tx(lang, '착용 중', 'Equipped');
  return (
    <div className="atelier-pinned-equipped-dock">
      <EquippedSpecCardItem
        item={pinnedSlotInfo.item}
        slotKey={pinnedSlotInfo.slotKey}
        statusLabel={statusLabel}
        ariaLabel={tx(lang, '현재 착용 중인 아이템', 'Currently equipped item')}
        includeBagBadge={true}
        lang={lang}
        onUnequipSlot={props.onUnequipSlot}
      />
    </div>
  );
}

function SlotEquippedOnlyNote(props: { readonly lang: string; readonly onNavigateToCloset: () => void }) {
  const { lang, onNavigateToCloset } = props;
  return (
    <div className="studio-slot-equipped-only-note" data-slot-equipped-only="true">
      <p className="studio-slot-empty-desc">
        {tx(
          lang,
          '현재 착용 중인 아이템 외 추가 의류가 없습니다.',
          'No other garments in this category besides the currently worn item.'
        )}
      </p>
      <button
        type="button"
        data-empty-go-closet-btn="true"
        className="studio-empty-cta-btn"
        onClick={onNavigateToCloset}
      >
        <Plus size={14} />
        <span>{tx(lang, '옷장에서 의류 추가하기', 'Add Garments in Closet')}</span>
      </button>
    </div>
  );
}

function SlotEmptyState(props: {
  readonly lang: string;
  readonly isFilterEmptyOnly: boolean;
  readonly totalWearableCount: number;
  readonly onResetFilters: () => void;
  readonly onNavigateToCloset: () => void;
}) {
  const { lang, isFilterEmptyOnly, totalWearableCount, onResetFilters, onNavigateToCloset } = props;
  const { titleText, descText } = resolveSlotEmptyCopy(lang, isFilterEmptyOnly, totalWearableCount);
  return (
    <div className="studio-slot-empty-state" data-slot-empty-state="true">
      <p className="studio-slot-empty-title">{titleText}</p>
      <p className="studio-slot-empty-desc">{descText}</p>
      {isFilterEmptyOnly ? (
        <button
          type="button"
          data-reset-outfit-filters="true"
          className="studio-empty-cta-btn"
          onClick={() => {
            triggerHaptic('selection');
            onResetFilters();
          }}
        >
          <RotateCcw size={14} />
          <span>{tx(lang, '필터·검색 초기화', 'Reset Search & Filter')}</span>
        </button>
      ) : (
        <button
          type="button"
          data-empty-go-closet-btn="true"
          className="studio-empty-cta-btn is-primary"
          onClick={onNavigateToCloset}
        >
          <Plus size={15} />
          <span>{tx(lang, '옷장에서 의류 추가하기', 'Add Garments in Closet')}</span>
        </button>
      )}
    </div>
  );
}

interface SlotPackshotCardProps {
  readonly item: StudioGarmentLike;
  readonly idx: number;
  readonly lang: string;
  readonly isExpanded: boolean;
  readonly isEquippedOpposite: boolean;
  readonly oppositeBadgeLabel: string;
  readonly showMaterialBadge: boolean;
  readonly onSelectInspectorId: Dispatch<SetStateAction<number | string | null>>;
}

function SlotPackshotCard(props: SlotPackshotCardProps) {
  const { item, idx, lang, isExpanded, isEquippedOpposite, oppositeBadgeLabel, showMaterialBadge } =
    props;
  const displayName = resolveGarmentDisplayName(item, lang);
  return (
    <button
      type="button"
      data-slot-garment-id={item.id}
      aria-expanded={isExpanded ? 'true' : 'false'}
      className={`studio-mini-garment-card atelier-packshot-card${
        isExpanded ? ' is-inspector-selected' : ''
      }`}
      onClick={() => {
        triggerHaptic('selection');
        props.onSelectInspectorId((prev) => (prev === item.id ? null : (item.id ?? null)));
      }}
    >
      <div className="studio-mini-squircle">
        <GarmentThumb
          item={item}
          alt={displayName}
          padding="10%"
          eager={idx < 4}
          fetchPriority={idx < 4 ? 'auto' : 'low'}
        />
        {Boolean(item.is_wishlist) && (
          <span className="sc-studio-wish-badge">{tx(lang, '구매 예정', 'Wish')}</span>
        )}
        {isExpanded && (
          <span className="atelier-packshot-selected-tag">{tx(lang, '선택', 'Pick')}</span>
        )}
        {isEquippedOpposite && (
          <span className="studio-opposite-side-badge">{oppositeBadgeLabel}</span>
        )}
      </div>
      <span className="hig-garment-name atelier-packshot-tooltip" title={displayName}>
        {displayName}
      </span>
      {showMaterialBadge && item.fabric && (
        <span className="studio-mini-material-tag">
          {resolveInspectorMaterialLabel(item.fabric, lang)}
        </span>
      )}
    </button>
  );
}

function SlotInventoryGridBody(props: StudioWardrobeSlotGridProps) {
  const lang = props.lang ?? 'ko';
  const oppositeSlotKey = getOppositeSideSubSlot(props.activeSlotKey);
  const oppositeItem = oppositeSlotKey ? props.slots[oppositeSlotKey] : null;
  const showMaterialBadge =
    isAccessorySlotKey(props.activeSlotKey) || isJewelrySlotKey(props.activeSlotKey);
  const hasEquippedInSlot =
    props.activeParentTab === 'underwear'
      ? Boolean(props.slots.underwear || props.slots.underwear_top)
      : Boolean(props.slots[props.activeSlotKey]);
  if (props.slotGarments.length === 0 && hasEquippedInSlot && !props.hasFilterOrSearch) {
    return <SlotEquippedOnlyNote lang={lang} onNavigateToCloset={props.onNavigateToCloset} />;
  }
  if (props.slotGarments.length === 0) {
    return (
      <SlotEmptyState
        lang={lang}
        isFilterEmptyOnly={props.rawSlotGarmentCount > 0 && props.hasFilterOrSearch}
        totalWearableCount={props.totalWearableCount}
        onResetFilters={props.onResetFilters}
        onNavigateToCloset={props.onNavigateToCloset}
      />
    );
  }
  const oppositeBadgeLabel = oppositeSlotKey?.endsWith('_left')
    ? tx(lang, 'L 착용', 'Worn L')
    : tx(lang, 'R 착용', 'Worn R');
  const { drawerLoadMoreRef } = props;
  return (
    <div className="studio-mini-inventory-grid">
      {props.slotGarments.slice(0, props.drawerVisibleCount).map((item, idx) => (
        <SlotPackshotCard
          key={item.id ?? idx}
          item={item}
          idx={idx}
          lang={lang}
          isExpanded={props.selectedInspectorId === item.id}
          isEquippedOpposite={Boolean(oppositeItem && oppositeItem.id === item.id)}
          oppositeBadgeLabel={oppositeBadgeLabel}
          showMaterialBadge={showMaterialBadge}
          onSelectInspectorId={props.onSelectInspectorId}
        />
      ))}
      {props.drawerVisibleCount < props.slotGarments.length && (
        <div ref={drawerLoadMoreRef} aria-hidden="true" style={{ gridColumn: '1 / -1', height: 20 }} />
      )}
    </div>
  );
}

export default function StudioWardrobeSlotGrid(props: StudioWardrobeSlotGridProps) {
  const { lang = 'ko', slots, activeSlotKey, activeParentTab, slotGarments, selectedInspectorId } =
    props;
  const pinnedSlotInfo = useMemo<PinnedSlotInfo | null>(() => {
    const activeItem = slots[activeSlotKey];
    if (activeItem) return { item: activeItem, slotKey: activeSlotKey, isOnepieceFallback: false };
    if (activeParentTab === 'top' && slots.onepiece) {
      return { item: slots.onepiece, slotKey: 'onepiece', isOnepieceFallback: true };
    }
    return null;
  }, [slots, activeSlotKey, activeParentTab]);
  const inspectedItem =
    selectedInspectorId != null ? slotGarments.find((g) => g.id === selectedInspectorId) || null : null;
  return (
    <div className="atelier-drawer-grid-col">
      <PinnedEquippedDock
        lang={lang}
        slots={slots}
        activeSlotKey={activeSlotKey}
        activeParentTab={activeParentTab}
        inspectedItem={inspectedItem}
        pinnedSlotInfo={pinnedSlotInfo}
        closeOnPick={Boolean(props.closeOnPick)}
        onSelectInspectorId={props.onSelectInspectorId}
        onToggleEquip={props.onToggleEquip}
        onUnequipSlot={props.onUnequipSlot}
        onCloseMobileSheet={props.onCloseMobileSheet}
      />
      <div className="atelier-drawer-grid-scroll">
        <SlotInventoryGridBody {...props} lang={lang} />
      </div>
    </div>
  );
}
