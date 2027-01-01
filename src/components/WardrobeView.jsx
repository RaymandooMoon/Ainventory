import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Images,
  Plus,
  RotateCcw,
  ScanSearch,
  Search,
  Sparkles,
  Users,
  WashingMachine,
  X,
} from 'lucide-react';
import {
  CARBON_DOM_CONTRACT,
  WARDROBE_PILL_FILTERS,
  normalizeWardrobeCategoryKey,
} from '../contracts/carbonDesignContract.ts';
import {
  classifyAccessoryOrJewelryPart,
  isJewelryGarment,
} from '../services/fittingRenderer.ts';
import { isGarmentWearCountUnresolved } from '../services/demoCalendarStore.ts';
import { getCurrentDeviceMemberId } from '../services/deviceOwner.ts';
import {
  LAUNDRY_BASKET_EVENT,
  loadLaundryBasket,
  syncLaundryBasketWithServer,
} from '../services/laundryBasketStore.ts';
import { formatGarmentAuthenticityEditedLabel } from '../shared/authenticityEditStatus.js';
import { computeGarmentInventoryGrade } from '../shared/inventoryRarityEngine.js';
import { matchesGarmentSearchQuery } from '../shared/garmentColorSearch.js';
import { takeBulkUploadAsk } from '../services/firstFortyQuest.ts';
import { filterActiveClosetGarments } from '../shared/garmentStatus.js';
import { apiFetch, isSiteDemoUser } from '../utils/api.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import {
  localizeBrandName,
  localizeColorName,
  localizeGarmentName,
  localizeMaterialLabel,
  tx,
} from '../utils/i18n.ts';
import { triggerHaptic } from '../utils/nativeBridge.ts';
import { computeNextVisibleBatch } from '../utils/resourcePriority.ts';
import AddGarmentModal from './AddGarmentModal.jsx';
import BatchGarmentUploadSheet from './BatchGarmentUploadSheet.tsx';
import ClosetSwitcherDropdown from './ClosetSwitcherDropdown.tsx';
import GarmentObject25D from './GarmentObject25D.jsx';
import NearbyCareMapModal from './NearbyCareMapModal.jsx';
import SmartLaundryBasketModal from './SmartLaundryBasketModal.jsx';
import StoreQuickCheckModal from './StoreQuickCheckModal.tsx';
import { useFirstForty } from './firstForty/useFirstForty.ts';
import AppHeaderBrand from './common/AppHeaderBrand.tsx';
import { TopRightUtilityActions } from './common/AppUI.jsx';
import '../styles/sharedClosetWishlist.css';
import { isWardrobeFilterActive, wardrobeCountLabel } from '../utils/wardrobeCountLabel.ts';

const WARDROBE_INITIAL_VISIBLE = 16;
const WARDROBE_VISIBLE_BATCH = 20;
const WARDROBE_HIGH_PRIORITY_COUNT = 6;

const RARITY_FILTER_OPTIONS = [
  { key: 'all', ko: '전체 등급', en: 'All Grades' },
  { key: 'unique', ko: '유니크', en: 'Unique' },
  { key: 'set', ko: '세트', en: 'Set' },
  { key: 'rare', ko: '레어', en: 'Rare' },
  { key: 'magic', ko: '실물 인증', en: 'Verified' },
  { key: 'unidentified', ko: '미감정', en: 'Unidentified' },
];

const ACCESSORY_WARDROBE_SUBPARTS = [
  { key: 'all', ko: '전체', en: 'All' },
  { key: 'bag', ko: '가방', en: 'Bag' },
  { key: 'umbrella', ko: '우산', en: 'Umbrella' },
  { key: 'watch', ko: '시계', en: 'Watch' },
  { key: 'gloves', ko: '장갑', en: 'Gloves' },
  { key: 'eyewear', ko: '아이웨어', en: 'Eyewear' },
  { key: 'headwear', ko: '머리·모자', en: 'Headwear' },
  { key: 'neckwear', ko: '목·머플러', en: 'Neckwear' },
  { key: 'belt', ko: '벨트', en: 'Belt' },
];

const JEWELRY_WARDROBE_SUBPARTS = [
  { key: 'all', ko: '전체', en: 'All' },
  { key: 'necklace', ko: '목걸이', en: 'Necklace' },
  { key: 'earring', ko: '귀걸이', en: 'Earring' },
  { key: 'bracelet', ko: '팔찌', en: 'Bracelet' },
  { key: 'ring', ko: '반지', en: 'Ring' },
  { key: 'brooch', ko: '브로치', en: 'Brooch' },
];

const SORT_OPTIONS = [
  { key: 'recent', ko: '최신순', en: 'Recent' },
  { key: 'worn', ko: '착용순', en: 'Most Worn' },
  { key: 'name', ko: '이름순', en: 'A–Z' },
];

/**
 * MY WARDROBE — Variant A Atelier Precision Closet Screen (Owned Inventory + Diablo II Rarity)
 */
export default function WardrobeView({
  user,
  activeCloset,
  garments = [],
  wishlistGarments: _wishlistGarments = [],
  realClosets = [],
  wishlistClosetKey = null,
  wardrobeMode = 'real',
  onChangeWardrobeMode,
  onSelectRealCloset,
  onOpenShareModal,
  onTryInOutfits: _onTryInOutfits,
  onTryStoreCandidateInStudio,
  loading = false,
  theme = 'light',
  lang = 'ko',
  skinProfile,
  progression = null,
  onOpenMasterySheet,
  onOpenClosetAi,
  onOpenProfile,
  onOpenAccount,
  onSelectGarment,
  onGarmentRegistered,
  onClosetUpdated,
  onRequestPremiumFeature,
  onOpenCareArchive,
  closetLoaded = false,
  onOpenFirstForty,
  showToast,
}) {
  const [activeCategory, setActiveCategory] = useState('all');
  const [activeSubPart, setActiveSubPart] = useState('all');
  const [rarityFilter, setRarityFilter] = useState('all');
  const ownerFilterScope = `${activeCloset || ''}:${wardrobeMode}`;
  const [ownerFilterSelection, setOwnerFilterSelection] = useState({
    scope: ownerFilterScope,
    value: 'all',
  }); // 'all' | 'me' | 'shared' | `u:${id}`
  const ownerFilter =
    ownerFilterSelection.scope === ownerFilterScope ? ownerFilterSelection.value : 'all';
  const setOwnerFilter = (nextValue) => {
    setOwnerFilterSelection({ scope: ownerFilterScope, value: nextValue });
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [sortBy, setSortBy] = useState('recent');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [batchUploadOpen, setBatchUploadOpen] = useState(false);
  const [storeCheckOpen, setStoreCheckOpen] = useState(false);
  // The first 40 garments card on the outfits tab asks for the bulk sheet, then switches to this tab.
  useEffect(() => {
    if (takeBulkUploadAsk()) setBatchUploadOpen(true);
  }, []);
  const firstForty = useFirstForty({ user, activeCloset, garments, closetLoaded });
  const [laundryModalOpen, setLaundryModalOpen] = useState(false);
  const [laundryCount, setLaundryCount] = useState(
    () => loadLaundryBasket(activeCloset).garmentIds.length
  );
  const [careMapState, setCareMapState] = useState({ open: false, garment: null, serviceType: null });
  const ensuredSeedRef = useRef(new Set());

  const isMemberAccount = Boolean(
    user && Number(user.id) > 0 && !user.isSampleDemo && !isSiteDemoUser(user)
  );
  // Wishlist UI is retired per Proof-of-Physical-Possession policy; wardrobe displays owned garments only.
  const isWishlistMode = false;
  const activeRealClosetMeta = useMemo(
    () => realClosets.find((c) => c.closetKey === activeCloset) || realClosets[0] || null,
    [realClosets, activeCloset]
  );
  const isSharedCloset = Boolean(activeRealClosetMeta?.closetType === 'shared');
  const displaySourceGarments = useMemo(
    () => filterActiveClosetGarments(garments),
    [garments]
  );
  const targetAddClosetKey = activeCloset;

  const ownerFilterOptions = useMemo(() => {
    if (!isSharedCloset || !activeRealClosetMeta) return [];
    const members = Array.isArray(activeRealClosetMeta.members) ? activeRealClosetMeta.members : [];
    const others = members.filter((m) => !m.isMe);
    return [
      { key: 'all', label: tx(lang, '전체', 'All') },
      { key: 'me', label: tx(lang, '내 옷', 'Mine') },
      ...others.map((m) => ({
        key: `u:${m.userId}`,
        label: m.displayName || m.username,
      })),
      { key: 'shared', label: tx(lang, '함께 입는 옷', 'Shared') },
    ];
  }, [isSharedCloset, activeRealClosetMeta, lang]);

  useEffect(() => {
    const cleanCloset = String(activeCloset || '').trim();
    const syncBasketCount = (ev) => {
      if (ev?.type !== 'storage') {
        const detail = ev?.detail;
        if (detail?.closetKey && detail.closetKey !== cleanCloset) return;
        if (detail?.memberId && detail.memberId !== getCurrentDeviceMemberId()) return;
      }
      const next = loadLaundryBasket(activeCloset);
      setLaundryCount(Array.isArray(next.garmentIds) ? next.garmentIds.length : 0);
    };
    window.addEventListener(LAUNDRY_BASKET_EVENT, syncBasketCount);
    window.addEventListener('storage', syncBasketCount);
    return () => {
      window.removeEventListener(LAUNDRY_BASKET_EVENT, syncBasketCount);
      window.removeEventListener('storage', syncBasketCount);
    };
  }, [activeCloset]);

  useEffect(() => {
    setLaundryCount(loadLaundryBasket(activeCloset).garmentIds.length);
    if (!isMemberAccount || !activeCloset) return undefined;
    let cancelled = false;
    const memberAtSync = getCurrentDeviceMemberId();
    void syncLaundryBasketWithServer(activeCloset, apiFetch).then((next) => {
      if (!cancelled && getCurrentDeviceMemberId() === memberAtSync) {
        setLaundryCount(Array.isArray(next.garmentIds) ? next.garmentIds.length : 0);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isMemberAccount, activeCloset]);

  const ownerFilteredGarments = useMemo(() => {
    if (!isSharedCloset || ownerFilter === 'all') return displaySourceGarments;
    const myUserId = Number(user?.id || 0);
    if (ownerFilter === 'shared') {
      return displaySourceGarments.filter((item) => item.ownership_scope === 'shared');
    }
    if (ownerFilter === 'me') {
      return displaySourceGarments.filter(
        (item) =>
          item.ownership_scope !== 'shared' &&
          Number(item.owner_user_id || myUserId) === myUserId
      );
    }
    if (ownerFilter.startsWith('u:')) {
      const targetUid = Number(ownerFilter.slice(2));
      return displaySourceGarments.filter(
        (item) => item.ownership_scope !== 'shared' && Number(item.owner_user_id) === targetUid
      );
    }
    return displaySourceGarments;
  }, [displaySourceGarments, isSharedCloset, ownerFilter, user?.id]);

  const categoryFilteredGarments = useMemo(() => {
    if (activeCategory === 'all') return ownerFilteredGarments;
    if (activeCategory === 'jewelry') {
      return ownerFilteredGarments.filter((item) => {
        if (!isJewelryGarment(item)) return false;
        if (activeSubPart === 'all') return true;
        return classifyAccessoryOrJewelryPart(item) === activeSubPart;
      });
    }
    if (activeCategory === 'accessory') {
      return ownerFilteredGarments.filter((item) => {
        if (isJewelryGarment(item)) return false;
        if (normalizeWardrobeCategoryKey(item.category) !== 'accessory') return false;
        if (activeSubPart === 'all') return true;
        return classifyAccessoryOrJewelryPart(item) === activeSubPart;
      });
    }
    return ownerFilteredGarments.filter(
      (item) =>
        !isJewelryGarment(item) && normalizeWardrobeCategoryKey(item.category) === activeCategory
    );
  }, [ownerFilteredGarments, activeCategory, activeSubPart]);

  const rarityById = useMemo(() => {
    const map = new Map();
    const activePerks = progression?.activePerks || {};
    for (const item of displaySourceGarments) {
      const computed =
        item.rarity && item.rarity.tokens
          ? item.rarity
          : computeGarmentInventoryGrade(item, displaySourceGarments, { activePerks });
      map.set(item.id, computed);
    }
    return map;
  }, [displaySourceGarments, progression?.activePerks]);

  const filteredGarments = useMemo(() => {
    const q = searchQuery.trim();
    const searched = q
      ? categoryFilteredGarments.filter((item) =>
          matchesGarmentSearchQuery(item, q, {
            localizedName: localizeGarmentName(item.name, lang),
            localizedBrand: localizeBrandName(item.brand, lang),
            localizedColor: localizeColorName(item.color_name, lang),
          })
        )
      : categoryFilteredGarments;

    const rarityFiltered =
      rarityFilter === 'all'
        ? searched
        : searched.filter((item) => {
            const g = rarityById.get(item.id);
            if (!g) return false;
            if (rarityFilter === 'unidentified') return Boolean(g.isUnidentified);
            return g.tier === rarityFilter;
          });

    if (sortBy === 'worn') {
      return [...rarityFiltered].sort(
        (a, b) => Number(b.wear_count || 0) - Number(a.wear_count || 0)
      );
    }
    if (sortBy === 'name') {
      return [...rarityFiltered].sort((a, b) =>
        localizeGarmentName(a.name, lang).localeCompare(
          localizeGarmentName(b.name, lang),
          lang === 'en' ? 'en' : 'ko'
        )
      );
    }
    return [...rarityFiltered].sort((a, b) => {
      const aId = Number(a.id || 0);
      const bId = Number(b.id || 0);
      const aTemp = aId < 0 ? 1 : 0;
      const bTemp = bId < 0 ? 1 : 0;
      if (aTemp !== bTemp) return bTemp - aTemp;
      return bId - aId;
    });
  }, [categoryFilteredGarments, rarityById, rarityFilter, searchQuery, sortBy, lang]);

  const [visibleCount, setVisibleCount] = useState(WARDROBE_INITIAL_VISIBLE);
  const loadMoreSentinelRef = useRef(null);

  useEffect(() => {
    setVisibleCount(WARDROBE_INITIAL_VISIBLE);
  }, [activeCategory, activeSubPart, rarityFilter, ownerFilter, searchQuery, sortBy, activeCloset, wardrobeMode]);

  const hasMoreGarments = visibleCount < filteredGarments.length;
  const countFilterState = {
    category: activeCategory,
    rarity: rarityFilter,
    owner: ownerFilter,
    search: searchQuery,
  };
  const itemCountLabel = wardrobeCountLabel(
    filteredGarments.length,
    displaySourceGarments.length,
    countFilterState,
    lang === 'en'
  );
  const itemCountText = tx(
    lang,
    isWardrobeFilterActive(countFilterState)
      ? `${filteredGarments.length} / ${displaySourceGarments.length}벌`
      : `${displaySourceGarments.length}벌`,
    itemCountLabel.text
  );

  useEffect(() => {
    if (!hasMoreGarments) return undefined;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') {
      setVisibleCount(filteredGarments.length);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) =>
            computeNextVisibleBatch(prev, filteredGarments.length, WARDROBE_VISIBLE_BATCH)
          );
        }
      },
      { rootMargin: '360px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreGarments, filteredGarments.length, visibleCount]);

  const visibleGarments = useMemo(
    () => filteredGarments.slice(0, visibleCount),
    [filteredGarments, visibleCount]
  );

  // Auto-seed 5 material items ONLY for built-in showcase closets (`sample`, `husband`, `wife`) —
  // real member personal closets must stay clean until the user adds items explicitly.
  useEffect(() => {
    if (loading || isWishlistMode) return;
    if (activeCategory !== 'jewelry' && activeCategory !== 'accessory') return;
    if (categoryFilteredGarments.length > 0) return;

    const closetKey = activeCloset || 'sample';
    const isBuiltInShowcaseCloset =
      closetKey === 'sample' || closetKey === 'husband' || closetKey === 'wife';
    if (!isBuiltInShowcaseCloset) return;
    const guardKey = `${closetKey}:${activeCategory}:${activeSubPart}`;
    if (ensuredSeedRef.current.has(guardKey)) return;
    ensuredSeedRef.current.add(guardKey);

    let cancelled = false;
    apiFetch('/garments/ensure-material-seeds', {
      method: 'POST',
      body: JSON.stringify({ closet_owner: closetKey }),
    })
      .then(/** @param {{ inserted?: number }} res */ (res) => {
        if (!cancelled && res?.inserted > 0) {
          onGarmentRegistered?.(null);
        }
      })
      .catch(() => {
        // ignore offline race
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeCategory,
    activeSubPart,
    categoryFilteredGarments.length,
    loading,
    activeCloset,
    isWishlistMode,
    onGarmentRegistered,
  ]);

  const activeSubPartOptions =
    activeCategory === 'jewelry'
      ? JEWELRY_WARDROBE_SUBPARTS
      : activeCategory === 'accessory'
        ? ACCESSORY_WARDROBE_SUBPARTS
        : null;

  const hasActiveFilterOrSearch =
    activeCategory !== 'all' ||
    activeSubPart !== 'all' ||
    rarityFilter !== 'all' ||
    ownerFilter !== 'all' ||
    searchQuery.trim().length > 0;

  // Search + sort stay folded until requested; an active query keeps them visible.
  const toolbarOpen = searchOpen || searchQuery.length > 0;

  return (
    <section className="hig-screen-container hig-closet-screen" aria-label={tx(lang, '옷장', 'Closet')}>
      {/* Top Bar: Left Search | Center iNVTRY Brand | Right '+' + Profile + Account Settings */}
      <header className="hig-top-bar">
        <div className="hig-top-bar-left ui-nav-utility-group">
          <button
            type="button"
            className={`hig-circle-icon-btn hig-wardrobe-search-toggle ${toolbarOpen ? 'active' : ''}`}
            data-wardrobe-search-toggle="true"
            aria-expanded={toolbarOpen}
            aria-controls="wardrobe-search-toolbar"
            aria-label={tx(lang, '검색·정렬 열기', 'Open search and sort')}
            onClick={() => {
              triggerHaptic('selection');
              if (toolbarOpen && !searchQuery) {
                setSearchOpen(false);
              } else {
                setSearchOpen(true);
              }
            }}
          >
            <Search size={19} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            className={`hig-circle-icon-btn relative ${laundryCount > 0 ? 'active' : ''}`}
            data-laundry-basket-toggle="true"
            aria-label={tx(lang, '스마트 세탁 바구니 열기', 'Open Smart Laundry Basket')}
            onClick={() => {
              if (!guardUserPermission(user, 'btn:closet:laundry')) return;
              triggerHaptic('selection');
              if (onRequestPremiumFeature) {
                onRequestPremiumFeature('smart_care', () => setLaundryModalOpen(true));
                return;
              }
              setLaundryModalOpen(true);
            }}
          >
            <WashingMachine size={18} strokeWidth={2.1} />
            {laundryCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-neutral-950 text-[10px] font-bold flex items-center justify-center tabular-nums shadow-sm">
                {laundryCount > 99 ? '99+' : laundryCount}
              </span>
            )}
          </button>
          {isMemberAccount && (
            <button
              type="button"
              className="hig-circle-icon-btn is-subtle"
              data-open-shared-closet-btn="true"
              aria-label={tx(lang, '옷장 함께 쓰기', 'Share closet')}
              onClick={() => {
                triggerHaptic('selection');
                onOpenShareModal?.();
              }}
            >
              <Users size={18} strokeWidth={2.1} />
            </button>
          )}
        </div>

        <div className="hig-top-bar-titles">
          <h1 className="sr-only">{tx(lang, '옷장', 'Closet')}</h1>
          {isMemberAccount && realClosets.length > 0 ? (
            <ClosetSwitcherDropdown
              realClosets={realClosets}
              activeRealClosetKey={activeCloset}
              lang={lang}
              onSelectCloset={(key) => {
                onSelectRealCloset?.(key);
                onChangeWardrobeMode?.('real');
              }}
              onOpenShareModal={() => onOpenShareModal?.()}
            />
          ) : (
            <AppHeaderBrand effectiveTheme={theme} lang={lang} />
          )}
        </div>

        <div className="hig-top-bar-actions">
          <TopRightUtilityActions
            skinProfile={skinProfile}
            lang={lang}
            onOpenProfile={onOpenProfile}
            onOpenAccount={onOpenAccount}
            extraActions={
              <button
                id={CARBON_DOM_CONTRACT.wardrobeOpenAddBtnId}
                type="button"
                className="hig-circle-icon-btn"
                aria-label={
                  isWishlistMode
                    ? tx(lang, '사고 싶은 옷 담기', 'Add wishlist item')
                    : tx(lang, '옷 등록', 'Add Item')
                }
                onClick={() => {
                  if (!guardUserPermission(user, 'btn:closet:add')) return;
                  triggerHaptic('selection');
                  setAddModalOpen(true);
                }}
              >
                <Plus size={21} strokeWidth={2.2} />
              </button>
            }
          />
        </div>
      </header>

      {/* Owned Closet Action Bar + Atelier Mastery Trigger (Wishlist Retired) */}
      {isMemberAccount && (
        <div className="sc-mode-segment-wrap">
          <div className="store-check-mode-row">
            {progression && onOpenMasterySheet && (
              <button
                type="button"
                className="inv-mastery-trigger-pill"
                data-atelier-mastery-trigger="true"
                onClick={() => {
                  triggerHaptic('selection');
                  onOpenMasterySheet();
                }}
              >
                <Award size={14} aria-hidden="true" />
                <span>
                  {tx(
                    lang,
                    `Lv.${progression.level} · SP ${progression.availableSkillPoints}`,
                    `Lv.${progression.level} · ${progression.availableSkillPoints} SP`
                  )}
                </span>
              </button>
            )}
            {onOpenClosetAi && (
              <button
                type="button"
                className="ai-closet-trigger-pill"
                data-closet-ai-trigger="true"
                onClick={() => {
                  triggerHaptic('selection');
                  onOpenClosetAi();
                }}
              >
                <Sparkles size={13} aria-hidden="true" />
                <span>{tx(lang, '옷장 AI', 'Closet AI')}</span>
              </button>
            )}
            <button
              type="button"
              className="store-check-entry-btn"
              data-batch-upload-btn="true"
              aria-label={tx(lang, '옷 여러 벌 한 번에 올리기', 'Open Batch Garment Upload')}
              onClick={() => {
                if (!guardUserPermission(user, 'btn:closet:add')) return;
                triggerHaptic('selection');
                setBatchUploadOpen(true);
              }}
            >
              <Images size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>{tx(lang, '일괄 등록', 'Batch Add')}</span>
            </button>
            <button
              type="button"
              className="store-check-entry-btn"
              data-store-quick-check-btn="true"
              aria-label={tx(lang, '매장 빠른 확인 열기', 'Open Store Quick Check')}
              onClick={() => {
                if (!guardUserPermission(user, 'shopping:write')) return;
                triggerHaptic('selection');
                setStoreCheckOpen(true);
              }}
            >
              <ScanSearch size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>{tx(lang, '매장 확인', 'Store Check')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Shared Closet Owner Filter Row */}
      {isSharedCloset && ownerFilterOptions.length > 0 && (
        <div
          className="sc-owner-rail"
          role="group"
          aria-label={tx(lang, '소유자별 보기', 'Filter by owner')}
        >
          {ownerFilterOptions.map((opt) => {
            const active = ownerFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                data-owner-filter-chip={opt.key}
                className={`sc-owner-chip ${active ? 'is-active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setOwnerFilter(opt.key);
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Progressive Disclosure: Search + Sort live behind the header toggle */}
      <div
        id="wardrobe-search-toolbar"
        className="hig-wardrobe-toolbar"
        data-open={toolbarOpen ? 'true' : 'false'}
        hidden={!toolbarOpen}
      >
        <div className="hig-wardrobe-search-wrap">
          <Search size={15} className="hig-wardrobe-search-icon" aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={tx(
              lang,
              '아이템명, 브랜드, 소재 검색...',
              'Search name, brand, material...'
            )}
            aria-label={tx(lang, '옷장 아이템 검색', 'Search wardrobe items')}
            className="hig-wardrobe-search-input"
          />
          {searchQuery && (
            <button
              type="button"
              className="hig-wardrobe-search-clear"
              aria-label={tx(lang, '검색어 지우기', 'Clear search')}
              onClick={() => setSearchQuery('')}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div
          className="hig-wardrobe-sort-group"
          role="group"
          aria-label={tx(lang, '정렬 기준', 'Sort order')}
        >
          {SORT_OPTIONS.map((opt) => {
            const active = sortBy === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                className={`hig-wardrobe-sort-pill ${active ? 'active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setSortBy(opt.key);
                }}
              >
                {tx(lang, opt.ko, opt.en)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Relocated Wardrobe Item Count Pill (Cleanly clear of top-bar utilities) */}
      <div className="hig-wardrobe-meta-row">
        <span
          id={CARBON_DOM_CONTRACT.wardrobeItemCountId}
          className="hig-item-count tabular-nums"
          aria-label={itemCountLabel.spoken}
        >
          {itemCountText}
        </span>
        <span className="sr-only" role="status" aria-live="polite">
          {itemCountLabel.spoken}
        </span>
        {firstForty.open && firstForty.state.closed && wardrobeMode !== 'wishlist' && (
          <button
            type="button"
            className="hig-first-forty-link"
            data-testid="first-forty-reopen"
            onClick={() => {
              triggerHaptic('selection');
              firstForty.update({ closed: false });
              onOpenFirstForty?.();
            }}
          >
            {tx(
              lang,
              `첫 40벌 채우기 ${firstForty.summary.count} / 40`,
              `First 40 items ${firstForty.summary.count} / 40`
            )}
          </button>
        )}
      </div>

      {/* Variant A Diablo II Inventory Rarity Filter Chips */}
      <div
        className="inv-rarity-filter-bar"
        role="group"
        aria-label={tx(lang, '인벤토리 등급 필터', 'Filter by inventory grade')}
        data-rarity-filter-bar="true"
      >
        {RARITY_FILTER_OPTIONS.map((opt) => {
          const active = rarityFilter === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              aria-pressed={active}
              data-rarity-filter={opt.key}
              className={`inv-rarity-filter-chip ${active ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setRarityFilter(opt.key);
              }}
            >
              {tx(lang, opt.ko, opt.en)}
            </button>
          );
        })}
      </div>

      {/* Single Horizontal Pill Category Axis (Jewelry included — no duplicate row) */}
      <nav
        id={CARBON_DOM_CONTRACT.wardrobeCategoryRailId}
        className="hig-pill-rail"
        aria-label={tx(lang, '카테고리 필터', 'Category Filter')}
      >
        {WARDROBE_PILL_FILTERS.map((pill) => {
          const active = activeCategory === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              data-category-pill={pill.key}
              data-wardrobe-jewelry-pill={pill.key === 'jewelry' ? 'true' : undefined}
              aria-pressed={active}
              className={`hig-filter-pill ${active ? 'active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setActiveCategory(pill.key);
                setActiveSubPart('all');
              }}
            >
              {tx(lang, pill.labelKo || pill.label, pill.label)}
            </button>
          );
        })}
      </nav>

      {/* Sub-Part Rail — disclosed only for Accessories / Jewelry */}
      {activeSubPartOptions && (
        <div
          className="hig-wardrobe-subtree-wrap"
          data-wardrobe-subtree="true"
          role="group"
          aria-label={tx(lang, '세부 분류', 'Sub-category')}
        >
          {activeSubPartOptions.map((sub) => {
            const active = activeSubPart === sub.key;
            return (
              <button
                key={sub.key}
                type="button"
                data-wardrobe-subpart-pill={sub.key}
                aria-pressed={active}
                className={`hig-wardrobe-sub-pill ${active ? 'active' : ''}`}
                onClick={() => {
                  triggerHaptic('selection');
                  setActiveSubPart(sub.key);
                }}
              >
                {tx(lang, sub.ko, sub.en)}
              </button>
            );
          })}
        </div>
      )}

      {/* Main 2~4 Column Squircle Inventory Grid */}
      {loading && displaySourceGarments.length === 0 ? (
        <div className="hig-wardrobe-grid" aria-busy="true">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="hig-squircle-skeleton" />
          ))}
        </div>
      ) : (
        <div id={CARBON_DOM_CONTRACT.wardrobeGridId} className="hig-wardrobe-grid">
          {filteredGarments.length === 0 ? (
            <div className="hig-minimal-empty" style={{ gridColumn: '1 / -1' }}>
              <span>
                {hasActiveFilterOrSearch
                  ? tx(lang, '검색 조건에 맞는 의류가 없습니다', 'No matching items found')
                  : isWishlistMode
                    ? tx(
                        lang,
                        '사고 싶은 옷을 미리 담아 내 옷과 맞춰 보세요',
                        'Save pieces you are eyeing and test them with your own clothes'
                      )
                    : tx(lang, '등록된 의류가 없습니다', 'No Items')}
              </span>
              <div className="hig-empty-actions">
                {hasActiveFilterOrSearch && (
                  <button
                    type="button"
                    className="hig-pill-action-btn"
                    onClick={() => {
                      setActiveCategory('all');
                      setActiveSubPart('all');
                      setRarityFilter('all');
                      setOwnerFilter('all');
                      setSearchQuery('');
                    }}
                  >
                    <RotateCcw size={15} />
                    <span>{tx(lang, '필터 초기화', 'Reset Filters')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="hig-pill-action-btn"
                  onClick={() => {
                    if (!guardUserPermission(user, 'btn:closet:add')) return;
                    setAddModalOpen(true);
                  }}
                >
                  <Plus size={15} />
                  <span>{tx(lang, '+ 옷 등록', '+ Add Item')}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {visibleGarments.map((item, idx) => {
                const displayName =
                  lang === 'en' && typeof item.name_en === 'string' && item.name_en.trim()
                    ? item.name_en.trim()
                    : localizeGarmentName(item.name, lang);
                const displayBrand = localizeBrandName(item.brand, lang);
                const isAccOrJwl =
                  isJewelryGarment(item) ||
                  normalizeWardrobeCategoryKey(item.category) === 'accessory';
                const materialText =
                  isAccOrJwl && item.fabric ? localizeMaterialLabel(item.fabric, lang) : '';
                const subtitle = [displayBrand, materialText].filter(Boolean).join(' · ');
                const wearUnresolved = isGarmentWearCountUnresolved(item);
                const wearCount = Number(item.wear_count || 0);
                const isAboveFold = idx < WARDROBE_HIGH_PRIORITY_COUNT;

                const rarity = rarityById.get(item.id) || computeGarmentInventoryGrade(item, displaySourceGarments);
                const frameClass =
                  rarity.isUnidentified && rarity.tier === 'normal'
                    ? 'inv-grade-unidentified'
                    : rarity.tokens.cssClass;
                const badgeText =
                  rarity.tier !== 'normal'
                    ? lang === 'en'
                      ? rarity.tokens.badgeEn
                      : rarity.tokens.badgeKo
                    : rarity.isUnidentified
                      ? tx(lang, '미감정 · 라이브 인증', 'Unidentified')
                      : '';
                const pillClass =
                  rarity.tier !== 'normal' ? rarity.tokens.cssClass : 'inv-grade-unidentified';
                const editedAuthLabel = formatGarmentAuthenticityEditedLabel(item, lang);

                const myUid = Number(user?.id || 0);
                const ownerBadge = isSharedCloset
                  ? item.ownership_scope === 'shared'
                    ? tx(lang, '함께', 'Shared')
                    : Number(item.owner_user_id || myUid) === myUid
                      ? tx(lang, '나', 'Me')
                      : item.owner_display_name || tx(lang, '멤버', 'Member')
                  : null;

                return (
                  <div key={item.id} className="flex flex-col">
                    <button
                      type="button"
                      data-garment-id={item.id}
                      data-inventory-grade={rarity.tier}
                      className={`hig-wardrobe-card ${frameClass}`}
                      style={{ '--card-stagger': Math.min(idx, 11) }}
                      onClick={() => {
                        triggerHaptic('selection');
                        onSelectGarment?.({ ...item, rarity });
                      }}
                    >
                      <div className={CARBON_DOM_CONTRACT.cutoutTileClass}>
                        <GarmentObject25D
                          item={item}
                          alt={displayName}
                          padding="13%"
                          eager={isAboveFold}
                          fetchPriority={isAboveFold ? 'high' : 'low'}
                        />
                        {ownerBadge && <span className="sc-card-owner-badge">{ownerBadge}</span>}
                        {wearUnresolved ? (
                          <span
                            className="hig-card-wear-badge tabular-nums"
                            aria-label={tx(lang, '착용 횟수 확인 전', 'Wear count not checked yet')}
                            title={tx(lang, '착용 횟수 확인 전', 'Wear count not checked yet')}
                          >
                            –
                          </span>
                        ) : wearCount > 0 ? (
                          <span className="hig-card-wear-badge tabular-nums">
                            {tx(lang, `${wearCount}회`, `${wearCount}×`)}
                          </span>
                        ) : null}
                      </div>
                      <div className="hig-garment-meta">
                        <span className={`hig-garment-name inv-rarity-name ${rarity.tokens.cssClass}`}>
                          {displayName}
                        </span>
                        {subtitle ? (
                          <span className="hig-garment-brand tabular-nums">{subtitle}</span>
                        ) : null}
                        {badgeText ? (
                          <div className="inv-rarity-badge-row">
                            <span className={`inv-rarity-pill ${pillClass}`}>
                              {badgeText}
                            </span>
                            {editedAuthLabel ? (
                              <span className="inv-rarity-edited-note" data-auth-edited-note="true">
                                {editedAuthLabel}
                              </span>
                            ) : null}
                          </div>
                        ) : editedAuthLabel ? (
                          <span
                            className="inv-rarity-edited-note"
                            data-auth-edited-note="true"
                            style={{ marginTop: 4 }}
                          >
                            {editedAuthLabel}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  </div>
                );
              })}
              {hasMoreGarments && (
                <div
                  ref={loadMoreSentinelRef}
                  aria-hidden="true"
                  style={{ gridColumn: '1 / -1', height: 24 }}
                />
              )}
            </>
          )}
        </div>
      )}

      <AddGarmentModal
        open={addModalOpen}
        activeCloset={targetAddClosetKey}
        realClosetKey={activeCloset}
        wishlistClosetKey={wishlistClosetKey}
        isWishlistMode={false}
        isSharedCloset={isSharedCloset}
        lang={lang}
        onClose={() => setAddModalOpen(false)}
        onRegistered={(created, savedToWishlist, xpAwards) => {
          onGarmentRegistered?.(created, Boolean(savedToWishlist && wishlistClosetKey), xpAwards);
        }}
        showToast={showToast}
      />

      <SmartLaundryBasketModal
        open={laundryModalOpen}
        onClose={() => setLaundryModalOpen(false)}
        activeCloset={activeCloset}
        garments={garments}
        lang={lang}
        onOpenCareMap={(garment, serviceType) => {
          setLaundryModalOpen(false);
          setCareMapState({ open: true, garment, serviceType });
        }}
        onOpenCareArchive={onOpenCareArchive}
        showToast={showToast}
      />

      <BatchGarmentUploadSheet
        open={batchUploadOpen}
        onClose={() => setBatchUploadOpen(false)}
        activeCloset={activeCloset}
        defaultTarget="closet"
        lang={lang}
        onBatchRegistered={(createdList) => {
          for (const created of createdList) {
            onGarmentRegistered?.(created, false);
          }
          onClosetUpdated?.(createdList[0] || null);
        }}
        showToast={showToast}
      />

      <StoreQuickCheckModal
        open={storeCheckOpen}
        onClose={() => setStoreCheckOpen(false)}
        user={user}
        lang={lang}
        theme={theme}
        garments={garments}
        activeCloset={activeCloset}
        onClosetUpdated={(created) => {
          if (created) {
            onGarmentRegistered?.(created, false);
          }
          onClosetUpdated?.(created);
        }}
        onTryInStudio={
          onTryStoreCandidateInStudio
            ? (payload) => {
                setStoreCheckOpen(false);
                onTryStoreCandidateInStudio(payload);
              }
            : undefined
        }
        showToast={showToast}
      />

      <NearbyCareMapModal
        open={careMapState.open}
        onClose={() => setCareMapState({ open: false, garment: null, serviceType: null })}
        garment={careMapState.garment}
        initialServiceType={careMapState.serviceType}
        lang={lang}
      />
    </section>
  );
}
