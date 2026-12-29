import { useModalA11y } from '../hooks/useModalA11y.ts';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Loader2,
  Luggage,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import A2uiSurfaceRenderer, {
  type AuthorizedGarmentLookup,
} from '../a2ui/A2uiSurfaceRenderer.tsx';
import { canInvokeAtelierFunction, isSafeA2uiUrl } from '../a2ui/a2uiCatalogSpec.ts';
import type { A2uiAgentToRendererMessage } from '../a2ui/a2uiTypes.ts';
import type { A2uiActionEvent } from '../a2ui/AtelierCatalog.tsx';
import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import {
  buildTravelCapsuleDayPlans,
  buildTravelPackingA2uiMessages,
  findCleanPackingReplacement,
  resolveTravelClimateSummary,
} from '../services/a2uiDecisionSurfaces.ts';
import {
  LAUNDRY_BASKET_EVENT,
  loadLaundryBasket,
  syncLaundryBasketWithServer,
} from '../services/laundryBasketStore.ts';
import { getLocalTodayIso } from '../shared/calendarDateRules.js';
import { withRo } from '../shared/koreanParticle.js';
import { apiFetch, PackingWriteSupersededError, writePackingList } from '../utils/api.ts';
import { englishGarmentName, localizeApiMessage, tx } from '../utils/i18n.ts';
import { pushBackHandler, triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import '../styles/a2uiEditorialDecision.css';
import './TravelPackingSheet.css';

interface PackingItem {
  key?: string;
  id?: string | number;
  garment_id?: number | null;
  name: string;
  category?: string;
  image_url?: string | null;
  packed?: boolean;
  checked?: boolean;
  day?: number;
  qty?: number;
}

interface PackingSwap {
  fromKey: string;
  item: PackingItem;
}

/** The key that the server gives an item without one of its own. */
function packingItemKey(item: PackingItem, index: number): string {
  return item.key || (item.garment_id ? `g-${item.garment_id}` : `item-${index}`);
}

function swappedPackingItem(item: PackingItem, next: GarmentRecord): PackingItem {
  return {
    ...item,
    key: `g-${next.id}`,
    garment_id: Number(next.id),
    name: next.name,
    category: next.category || item.category,
    image_url: next.image_url || null,
    packed: false,
    checked: false,
  };
}

/** A swap was made when the old item is off the list and the new one is on it. */
function countMadeSwaps(items: PackingItem[], swaps: PackingSwap[]): number {
  const keys = new Set(items.map(packingItemKey));
  return swaps.filter(({ fromKey, item }) => !keys.has(fromKey) && items.some((it) => it.garment_id === item.garment_id)).length;
}

const swapLeftText = (lang: string) =>
  tx(
    lang,
    '다른 구성원이 이미 바꿨거나 목록에 있는 옷이라 그대로 두었어요.',
    'Left as it was: someone already changed it, or it is on the list.'
  );

function isPackingItemChecked(item: PackingItem): boolean {
  return Boolean(item.packed !== undefined ? item.packed : item.checked);
}

interface PackingListRecord {
  id: number;
  title: string;
  destination: string;
  start_date: string;
  end_date: string;
  climate: string;
  items: PackingItem[];
  a2uiMessages?: A2uiAgentToRendererMessage[];
}

export interface TravelPackingSheetProps {
  open: boolean;
  onClose: () => void;
  activeCloset?: string | null;
  garments?: GarmentRecord[];
  lang?: 'ko' | 'en' | string;
  showToast?: (message: string) => void;
}

const CLIMATE_OPTIONS = [
  { key: 'mild', ko: '온화함', en: 'Mild' },
  { key: 'cool', ko: '서늘함', en: 'Cool' },
  { key: 'cold', ko: '추움', en: 'Cold' },
  { key: 'warm', ko: '더움', en: 'Warm' },
  { key: 'rainy', ko: '비 · 장마', en: 'Rainy' },
] as const;

function calcTripDays(startDate: string, endDate: string): number {
  const s = Date.parse(startDate);
  const e = Date.parse(endDate);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 3;
  return Math.max(1, Math.min(14, Math.round((e - s) / 86400000) + 1));
}

export default function TravelPackingSheet({
  open,
  onClose,
  activeCloset = 'sample',
  garments = [],
  lang = 'ko',
  showToast,
}: TravelPackingSheetProps) {
  const titleId = useId();
  const resolvedLang: 'ko' | 'en' = lang === 'en' ? 'en' : 'ko';
  const [lists, setLists] = useState<PackingListRecord[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [destination, setDestination] = useState('');
  const [startDate, setStartDate] = useState(() => getLocalTodayIso());
  const [endDate, setEndDate] = useState(() =>
    getLocalTodayIso(new Date(Date.now() + 2 * 86400000))
  );
  const [climate, setClimate] = useState<string>('mild');
  const [openDays, setOpenDays] = useState<Record<number, boolean>>({ 1: true, 2: true, 3: true });
  const [briefDrawerOpen, setBriefDrawerOpen] = useState(false);
  const [laundryIds, setLaundryIds] = useState<number[]>(() => loadLaundryBasket().garmentIds);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setLaundryIds(loadLaundryBasket().garmentIds);
    void syncLaundryBasketWithServer(activeCloset || 'sample', (path, init) =>
      apiFetch(
        path,
        init
          ? {
              method: init.method,
              body: typeof init.body === 'string' ? init.body : undefined,
            }
          : undefined
      )
    )
      .then((synced) => {
        if (active && Array.isArray(synced?.garmentIds)) {
          setLaundryIds(synced.garmentIds);
        }
      })
      .catch(() => {});
    const onLaundryChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ garmentIds?: number[] }>).detail;
      if (Array.isArray(detail?.garmentIds)) {
        setLaundryIds(detail.garmentIds);
      } else {
        setLaundryIds(loadLaundryBasket().garmentIds);
      }
    };
    window.addEventListener(LAUNDRY_BASKET_EVENT, onLaundryChange);
    return () => {
      active = false;
      window.removeEventListener(LAUNDRY_BASKET_EVENT, onLaundryChange);
    };
  }, [open, activeCloset]);

  const loadLists = useCallback(async (restore?: { id: number; items: PackingItem[] }) => {
    setLoading(true);
    try {
      const q = encodeURIComponent(activeCloset || 'sample');
      const res = await apiFetch<{ lists?: PackingListRecord[] }>(
        `/packing-lists?closet=${q}&lang=${resolvedLang}`
      );
      const next = Array.isArray(res?.lists) ? res.lists : [];
      if (restore) {
        const saved = next.find(l => l.id === restore.id);
        setLists(prev => prev.flatMap(l =>
          l.id === restore.id && l.items === restore.items ? saved ?? [] : l
        ));
        return;
      }
      setLists(next);
      setSelectedId((prev) =>
        prev && next.some((l) => l.id === prev) ? prev : next[0]?.id ?? null
      );
    } catch {
      if (!restore) setLists([]);
    } finally {
      setLoading(false);
    }
  }, [activeCloset, resolvedLang]);

  useEffect(() => {
    if (open) {
      setCreateError(null);
      void loadLists();
    }
  }, [open, loadLists]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open, containerRef: dialogRef, onClose });

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      onClose();
      return true;
    });
  }, [open, onClose]);

  const activeList = useMemo(
    () => lists.find((l) => l.id === selectedId) || lists[0] || null,
    [lists, selectedId]
  );

  const unwashedIdSet = useMemo(() => new Set(laundryIds), [laundryIds]);

  const garmentLookupMap = useMemo(() => {
    const map = new Map<number, GarmentRecord>();
    for (const g of garments) {
      const gid = Number(g.id);
      if (Number.isSafeInteger(gid) && gid > 0) map.set(gid, g);
    }
    return map;
  }, [garments]);

  const authorizedGarmentMap = useMemo(() => {
    const map = new Map<number, AuthorizedGarmentLookup>();
    for (const [id, g] of garmentLookupMap.entries()) {
      map.set(id, {
        id,
        name: g.name,
        brand: g.brand,
        category: g.category,
        image_url: g.image_url,
        wear_count: g.wear_count,
      });
    }
    return map;
  }, [garmentLookupMap]);

  const packedStats = useMemo(() => {
    const items = Array.isArray(activeList?.items) ? activeList.items : [];
    const total = items.length;
    const packed = items.filter((i) => isPackingItemChecked(i)).length;
    const pct = total > 0 ? Math.round((packed / total) * 100) : 0;
    const days = activeList ? calcTripDays(activeList.start_date, activeList.end_date) : 0;
    const unwashedItems = items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => {
        const gid = Number(item.garment_id || 0);
        return gid > 0 && unwashedIdSet.has(gid);
      });
    return { total, packed, pct, days, unwashedItems };
  }, [activeList, unwashedIdSet]);

  const dayPlans = useMemo(() => {
    if (!activeList) return [];
    const items = Array.isArray(activeList.items) ? activeList.items : [];
    const totalDays = calcTripDays(activeList.start_date, activeList.end_date);
    return buildTravelCapsuleDayPlans({
      items,
      totalDays,
      ownedGarments: garments,
      unwashedIds: unwashedIdSet,
    });
  }, [activeList, garments, unwashedIdSet]);

  const a2uiMessages = useMemo<A2uiAgentToRendererMessage[]>(() => {
    if (!activeList) return [];
    return buildTravelPackingA2uiMessages({
      listId: activeList.id,
      destination: activeList.destination,
      climate: activeList.climate,
      totalDays: packedStats.days || 3,
      items: activeList.items || [],
      ownedGarments: garments,
      unwashedIds: unwashedIdSet,
      lang: resolvedLang,
    });
  }, [activeList, packedStats.days, garments, unwashedIdSet, resolvedLang]);

  const persistUpdatedItems = useCallback(
    async (
      listId: number,
      nextItems: PackingItem[],
      change: { toggleKey: string; checked: boolean } | { swaps: PackingSwap[] }
    ): Promise<PackingItem[] | null> => {
      setLists((prev) =>
        prev.map((l) => (l.id === listId ? { ...l, items: nextItems } : l))
      );
      try {
        // Only what changed goes out, so another member's changes to the list stay.
        const result = await writePackingList<{ items?: PackingItem[] }>(
          listId,
          { method: 'PATCH', body: JSON.stringify({ ...change, lang: resolvedLang }) }
        );
        if (!result) return null;
        const items = result.items;
        if (!Array.isArray(items)) return nextItems;
        setLists((prev) => prev.map((l) => (l.id === listId ? { ...l, items } : l)));
        return items;
      } catch (err) {
        showToast?.(
          tx(
            lang,
            '짐 목록 변경 내용을 저장하지 못했어요.',
            'Could not save changes to the packing list.'
          )
        );
        if (!(err instanceof PackingWriteSupersededError)) void loadLists({ id: listId, items: nextItems });
        return null;
      }
    },
    [lang, loadLists, resolvedLang, showToast]
  );

  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const dest = destination.trim() || tx(lang, '도쿄', 'Tokyo');
      const res = await apiFetch<{ list?: PackingListRecord }>('/packing-lists', {
        method: 'POST',
        body: JSON.stringify({
          closet_owner: activeCloset || 'sample',
          destination: dest,
          start_date: startDate,
          end_date: endDate,
          climate,
          lang: resolvedLang,
        }),
      });
      if (res?.list) {
        setLists((prev) => [res.list!, ...prev]);
        setSelectedId(res.list.id);
        setDestination('');
        triggerHaptic('medium');
        trackProductEvent('packing_list_created', { climate });
        showToast?.(
          tx(lang, `${dest} 여행 캡슐 짐 목록을 만들었어요.`, `Created packing list for ${dest}.`)
        );
      }
    } catch (err) {
      const apiErr = err as { message?: string; data?: { code?: string; error?: string } };
      const rawMsg =
        typeof apiErr?.data?.error === 'string' && apiErr.data.error.trim()
          ? apiErr.data.error.trim()
          : apiErr?.message;
      const errCode = apiErr?.data?.code;
      const errorText =
        errCode === 'INVALID_DATE'
          ? tx(lang, rawMsg || '올바른 날짜를 입력해 주세요.', 'Please enter a valid date.')
          : errCode === 'INVALID_DATE_RANGE'
            ? tx(
                lang,
                rawMsg || '종료일은 시작일과 같거나 그 이후여야 해요.',
                'The end date must be on or after the start date.'
              )
            : localizeApiMessage(rawMsg, lang) ||
              tx(lang, '여행 짐 목록을 만들지 못했어요.', 'Could not create packing list.');
      setCreateError(errorText);
      showToast?.(errorText);
    } finally {
      setCreating(false);
    }
  };

  const handleSetItemPacked = useCallback(
    async (itemIndex: number, explicitChecked?: boolean) => {
      if (!activeList || itemIndex < 0 || itemIndex >= activeList.items.length) return;
      triggerHaptic('selection');
      const item = activeList.items[itemIndex];
      const checked = explicitChecked ?? !isPackingItemChecked(item);
      const nextItems = activeList.items.map((it, idx) =>
        idx === itemIndex ? { ...it, packed: checked, checked } : it
      );
      await persistUpdatedItems(activeList.id, nextItems, { toggleKey: packingItemKey(item, itemIndex), checked });
    },
    [activeList, persistUpdatedItems]
  );

  const handleSwapPackingItem = useCallback(
    async (itemIndex: number, replacement: GarmentRecord) => {
      if (!activeList || itemIndex < 0 || itemIndex >= activeList.items.length) return;
      triggerHaptic('medium');
      const current = activeList.items[itemIndex];
      const item = swappedPackingItem(current, replacement);
      const nextItems = activeList.items.map((it, idx) => (idx === itemIndex ? item : it));
      const swaps = [{ fromKey: packingItemKey(current, itemIndex), item }];
      const saved = await persistUpdatedItems(activeList.id, nextItems, { swaps });
      if (saved && countMadeSwaps(saved, swaps) === 0) {
        showToast?.(swapLeftText(lang));
      } else if (saved) {
        const replacementEn = lang === 'en' ? englishGarmentName(replacement) : '';
        showToast?.(
          tx(
            lang,
            `${withRo(replacement.name)} 바로 교체했어요.`,
            `Swapped to ${replacementEn}.`
          )
        );
      }
    },
    [activeList, lang, persistUpdatedItems, showToast]
  );

  const handleSwapAllUnwashed = useCallback(async () => {
    if (!activeList || packedStats.unwashedItems.length === 0) return;
    const packedIds = new Set(
      activeList.items
        .map((it) => Number(it.garment_id))
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    );
    const swaps: PackingSwap[] = [];
    const nextItems = activeList.items.map((it, index) => {
      const gid = Number(it.garment_id || 0);
      if (gid <= 0 || !unwashedIdSet.has(gid)) return it;
      const alt = findCleanPackingReplacement(gid, it.category, garments, packedIds, unwashedIdSet);
      if (!alt) return it;
      packedIds.add(Number(alt.id));
      const item = swappedPackingItem(it, alt);
      swaps.push({ fromKey: packingItemKey(it, index), item });
      return item;
    });
    if (swaps.length > 0) {
      triggerHaptic('medium');
      const saved = await persistUpdatedItems(activeList.id, nextItems, { swaps });
      const swappedCount = saved ? countMadeSwaps(saved, swaps) : 0;
      if (saved && swappedCount === 0) {
        showToast?.(swapLeftText(lang));
      } else if (saved) {
        showToast?.(
          tx(
            lang,
            `세탁 바구니 옷 ${swappedCount}벌을 깨끗한 보유 옷으로 교체했어요.`,
            `Swapped ${swappedCount} unwashed item(s) for clean closet pieces.`
          )
        );
      }
    } else {
      showToast?.(
        tx(
          lang,
          '대체할 같은 카테고리의 깨끗한 옷이 없어 출발 전 세탁을 권장해요.',
          'No clean same-category replacement found — wash before departure.'
        )
      );
    }
  }, [activeList, garments, lang, packedStats.unwashedItems.length, persistUpdatedItems, showToast, unwashedIdSet]);

  const handleDeleteTrip = async (id: number) => {
    try {
      if (!await writePackingList(id, { method: 'DELETE' })) return;
      triggerHaptic('selection');
      setLists((prev) => {
        const filtered = prev.filter((l) => l.id !== id);
        setSelectedId(filtered[0]?.id ?? null);
        return filtered;
      });
    } catch {
      showToast?.(tx(lang, '목록을 삭제하지 못했어요.', 'Could not delete list.'));
    }
  };

  const handleSurfaceAction = useCallback(
    async (event: A2uiActionEvent) => {
      const gate = canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated));
      if (!gate.ok || !activeList) return;
      if (event.name === 'swapOutfitSlot') {
        const replacementId = Number(event.payload?.replacementGarmentId || 0);
        const itemIndex = Number(event.payload?.itemIndex);
        const replacement = garmentLookupMap.get(replacementId);
        if (
          replacement &&
          Number.isInteger(itemIndex) &&
          itemIndex >= 0 &&
          itemIndex < activeList.items.length
        ) {
          await handleSwapPackingItem(itemIndex, replacement);
        }
      }
    },
    [activeList, garmentLookupMap, handleSwapPackingItem]
  );

  const handleSurfaceChecklistToggle = useCallback(
    ({ key, checked }: { surfaceId: string; key: string; checked: boolean }) => {
      if (!activeList) return;
      const idx = activeList.items.findIndex(
        (it, i) => (it.key || `pack_${i}`) === key
      );
      if (idx >= 0 && idx < activeList.items.length) {
        void handleSetItemPacked(idx, checked);
      }
    },
    [activeList, handleSetItemPacked]
  );

  if (!open) return null;

  const climateBrief = resolveTravelClimateSummary(activeList?.climate || climate);

  const modalNode = (
    <div className="packing-sheet-backdrop" data-travel-packing-sheet="true" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="packing-sheet-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="packing-drag-handle" aria-hidden="true" />
        <header className="packing-sheet-header">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <span className="editorial-kicker">TRAVEL CAPSULE BRIEF</span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Luggage size={18} aria-hidden="true" />
              <h2 id={titleId} className="packing-sheet-title editorial-headline">
                {tx(lang, '여행 캡슐 패킹 리포트', 'Travel Capsule Packing Report')}
              </h2>
            </div>
          </div>
          <button
            type="button"
            className="resale-kit-close editorial-close-circle"
            aria-label={tx(lang, '닫기', 'Close')}
            onClick={onClose}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        <div className="packing-sheet-body">
          {/* New Trip Builder */}
          <form className="packing-create-card" onSubmit={handleCreateTrip}>
            <input
              type="text"
              className="packing-input"
              maxLength={80}
              placeholder={tx(lang, '여행지 (예: 도쿄, 제주, 파리)', 'Destination (e.g. Tokyo, Seoul)')}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            />
            <div className="packing-form-row">
              <input
                type="date"
                className="packing-input"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (createError) setCreateError(null);
                }}
              />
              <input
                type="date"
                className="packing-input"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  if (createError) setCreateError(null);
                }}
              />
            </div>
            <div className="packing-climate-pills">
              {CLIMATE_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`packing-pill ${climate === opt.key ? 'is-active' : ''}`}
                  onClick={() => setClimate(opt.key)}
                >
                  {lang === 'en' ? opt.en : opt.ko}
                </button>
              ))}
            </div>
            {createError ? (
              <p
                role="alert"
                data-packing-create-error="true"
                style={{
                  margin: 0,
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  color: 'var(--ink-primary, #1d1d1f)',
                  wordBreak: 'keep-all',
                }}
              >
                {createError}
              </p>
            ) : null}
            <button
              type="submit"
              className="resale-btn-primary"
              data-packing-create-btn="true"
              disabled={creating}
            >
              {creating ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
              <span>{tx(lang, '내 옷장으로 자동 패킹 만들기', 'Auto-Build Capsule Packing List')}</span>
            </button>
          </form>

          {/* Saved Trips Pill Switcher */}
          {lists.length > 0 ? (
            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
              {lists.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={`packing-pill ${activeList?.id === l.id ? 'is-active' : ''}`}
                  onClick={() => setSelectedId(l.id)}
                >
                  {l.destination} ({l.start_date.slice(5)})
                </button>
              ))}
            </div>
          ) : null}

          {loading ? (
            <div style={{ textAlign: 'center', padding: 24, opacity: 0.7 }}>
              <Loader2 size={20} className="animate-spin" />
            </div>
          ) : activeList ? (
            <>
              {/* Variant B Editorial Capsule Showcase Summary */}
              <div className="packing-summary-hero" data-packing-summary="true">
                <div className="packing-summary-top">
                  <div>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: '0.72rem',
                        opacity: 0.84,
                      }}
                    >
                      <CloudSun size={13} aria-hidden="true" />
                      <span>
                        {activeList.destination} · {resolvedLang === 'en' ? climateBrief.en : climateBrief.ko}
                      </span>
                    </div>
                    <strong style={{ display: 'block', fontSize: '1.05rem', marginTop: 2 }}>
                      {tx(
                        lang,
                        `${packedStats.total}벌로 ${packedStats.days}일 캡슐 코디 완성`,
                        `${packedStats.total} pieces styled for ${packedStats.days} days`
                      )}
                    </strong>
                    <div style={{ fontSize: '0.72rem', opacity: 0.72, marginTop: 2 }} className="tabular-nums">
                      {activeList.start_date} ~ {activeList.end_date}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={tx(lang, '목록 삭제', 'Delete list')}
                    onClick={() => void handleDeleteTrip(activeList.id)}
                    style={{
                      background: 'rgba(255,255,255,0.14)',
                      border: 'none',
                      color: 'inherit',
                      borderRadius: 999,
                      width: 34,
                      height: 34,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div
                  style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem' }}
                  className="tabular-nums"
                >
                  <span>{tx(lang, '짐 챙기기 진행률', 'Packing Progress')}</span>
                  <strong>
                    {packedStats.packed} / {packedStats.total} ({packedStats.pct}%)
                  </strong>
                </div>
                <div className="packing-progress-track">
                  <div className="packing-progress-fill" style={{ width: `${packedStats.pct}%` }} />
                </div>
              </div>

              {/* Unwashed Laundry Basket Warning Callout */}
              {packedStats.unwashedItems.length > 0 ? (
                <div
                  className="editorial-notice-callout is-warn"
                  role="status"
                  data-packing-laundry-warning="true"
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flex: 1 }}>
                    <AlertTriangle size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <strong>
                        {tx(
                          lang,
                          `세탁 바구니 의류 ${packedStats.unwashedItems.length}벌 감지`,
                          `${packedStats.unwashedItems.length} item(s) in laundry basket`
                        )}
                      </strong>
                      <div style={{ fontSize: '0.74rem', marginTop: 2 }}>
                        {tx(
                          lang,
                          '출발 전 세탁하거나 깨끗한 보유 옷으로 바로 교체해 보세요.',
                          'Wash before departure or swap for clean closet pieces.'
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="packing-pill is-active"
                    data-packing-swap-unwashed-btn="true"
                    onClick={() => void handleSwapAllUnwashed()}
                    style={{ flexShrink: 0 }}
                  >
                    {tx(lang, '깨끗한 옷 교체', 'Swap Clean')}
                  </button>
                </div>
              ) : null}

              {/* Variant B Horizontal Day-by-Day Recycled Capsule Story Rail */}
              {dayPlans.length > 0 ? (
                <section aria-label={tx(lang, '일자별 재활용 캡슐 코디', 'Day-by-Day Capsule Rail')}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'baseline',
                      justifyContent: 'space-between',
                      marginBottom: 8,
                    }}
                  >
                    <span className="editorial-story-title">
                      {tx(lang, '일자별 TPO 캡슐 코디', 'Daily TPO Recycled Capsule')}
                    </span>
                    <span className="editorial-story-sub">
                      {tx(lang, `${dayPlans.length}일 일정`, `${dayPlans.length} days`)}
                    </span>
                  </div>
                  <div className="editorial-story-rail" data-packing-capsule-rail="true">
                    {dayPlans.map((plan) => (
                      <article key={plan.day} className="editorial-story-card">
                        <div className="packing-story-thumbs">
                          {plan.items.slice(0, 3).map(({ item, index }) => {
                            // Fail-closed: hydrate thumbnail strictly from authorized garmentLookupMap
                            const g = item.garment_id ? garmentLookupMap.get(Number(item.garment_id)) : undefined;
                            const rawImg = g?.image_url || '';
                            const safeImg = rawImg && isSafeA2uiUrl(rawImg) ? rawImg : '';
                            return (
                              <div key={`${plan.day}-${index}`} className="packing-story-thumb">
                                {safeImg ? (
                                  <img src={withPublicBaseUrl(safeImg)} alt={item.name} loading="lazy" />
                                ) : (
                                  <Luggage size={14} aria-hidden="true" />
                                )}
                              </div>
                            );
                          })}
                        </div>
                        <span className="editorial-story-title">
                          Day {plan.day} · {resolvedLang === 'en' ? plan.tpoLabelEn : plan.tpoLabelKo}
                        </span>
                        <span className="editorial-story-sub">
                          {plan.recycledCount > 0
                            ? tx(
                                lang,
                                `${plan.items.length}벌 구성 · 재활용 ${plan.recycledCount}벌`,
                                `${plan.items.length} pcs · ${plan.recycledCount} recycled`
                              )
                            : tx(lang, `${plan.items.length}벌 구성`, `${plan.items.length} pieces`)}
                        </span>
                      </article>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Day-by-Day Timeline Accordion with 1-Tap Clean Garment Swap */}
              {dayPlans.map((plan) => {
                const dayNum = plan.day;
                const primaryEntries = plan.items.filter((e) => !e.isRecycled);
                const entries = primaryEntries.length > 0 ? primaryEntries : plan.items;
                const isOpen = openDays[dayNum] !== false;
                const doneCount = entries.filter((e) => isPackingItemChecked(e.item)).length;
                return (
                  <div key={dayNum} className="packing-day-card" data-packing-day={dayNum}>
                    <button
                      type="button"
                      className="packing-day-head"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setOpenDays((prev) => ({ ...prev, [dayNum]: !(prev[dayNum] !== false) }))
                      }
                    >
                      <span>
                        Day {dayNum} · {resolvedLang === 'en' ? plan.tpoLabelEn : plan.tpoLabelKo}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} className="tabular-nums">
                        <span style={{ fontSize: '0.74rem', opacity: 0.7 }}>
                          {doneCount}/{entries.length}
                        </span>
                        {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </span>
                    </button>
                    {isOpen ? (
                      <div className="packing-item-list">
                        {entries.map(({ item, index, isUnwashed, swapCandidate }) => {
                          const isChecked = isPackingItemChecked(item);
                          const matchedGarment = item.garment_id
                            ? garmentLookupMap.get(Number(item.garment_id))
                            : undefined;
                          const itemDisplayName =
                            lang === 'en'
                              ? englishGarmentName({
                                  name: item.name,
                                  name_en: matchedGarment?.name_en,
                                })
                              : item.name;
                          const swapCandidateEn =
                            lang === 'en' && swapCandidate
                              ? englishGarmentName(swapCandidate)
                              : '';
                          return (
                            <div key={`${dayNum}-${index}`} className="packing-item-shell">
                              <div
                                role="checkbox"
                                tabIndex={0}
                                aria-checked={isChecked}
                                data-packing-item-idx={index}
                                className={`packing-item-row ${isChecked ? 'is-packed' : ''}`}
                                onClick={() => void handleSetItemPacked(index)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    void handleSetItemPacked(index);
                                  }
                                }}
                              >
                                <span className="packing-check-box">
                                  {isChecked ? <Check size={13} strokeWidth={2.8} /> : null}
                                </span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div
                                    style={{
                                      fontSize: '0.84rem',
                                      fontWeight: 680,
                                      textDecoration: isChecked ? 'line-through' : 'none',
                                    }}
                                  >
                                    {itemDisplayName}
                                  </div>
                                  <div style={{ fontSize: '0.72rem', opacity: 0.68 }}>
                                    {isUnwashed
                                      ? tx(lang, '세탁 바구니에 있음 · 교체 권장', 'In laundry basket')
                                      : item.category || ''}
                                  </div>
                                </div>
                              </div>
                              {swapCandidate ? (
                                <button
                                  type="button"
                                  className="a2ui-checklist-swap-btn"
                                  data-packing-swap-btn={index}
                                  aria-label={tx(
                                    lang,
                                    `${withRo(swapCandidate.name)} 교체`,
                                    `Swap to ${swapCandidateEn}`
                                  )}
                                  title={tx(
                                    lang,
                                    `${withRo(swapCandidate.name)} 바로 교체`,
                                    `Swap with ${swapCandidateEn}`
                                  )}
                                  onClick={() => void handleSwapPackingItem(index, swapCandidate)}
                                >
                                  <ArrowLeftRight size={15} aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {/* Variant B Collapsible Capsule Checklist & Swap Drawer (A2UI 1.0 Surface) */}
              <div className="editorial-accordion-stack">
                <div className="editorial-accordion-item">
                  <button
                    type="button"
                    className="editorial-accordion-trigger"
                    aria-expanded={briefDrawerOpen}
                    data-packing-brief-accordion="true"
                    onClick={() => setBriefDrawerOpen((prev) => !prev)}
                  >
                    <span className="editorial-accordion-title">
                      {tx(
                        lang,
                        `전체 패킹 요약 & 1탭 교체 (${packedStats.packed}/${packedStats.total} 완료)`,
                        `Full Packing Summary & 1-Tap Swap (${packedStats.packed}/${packedStats.total})`
                      )}
                    </span>
                    {briefDrawerOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                  </button>
                  {briefDrawerOpen ? (
                    <div className="editorial-accordion-body">
                      <A2uiSurfaceRenderer
                        messages={a2uiMessages}
                        garmentMap={authorizedGarmentMap}
                        lang={resolvedLang}
                        onAction={handleSurfaceAction}
                        onChecklistToggle={handleSurfaceChecklistToggle}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: '16px 8px', fontSize: '0.82rem', opacity: 0.72 }}>
              {tx(
                lang,
                '위에서 여행지와 날짜를 고르면 내 옷장 옷으로 일차별 캡슐 짐 목록을 자동으로 만들어 드려요.',
                'Choose a destination and dates above to auto-build a capsule packing list from your closet.'
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalNode;
  return createPortal(modalNode, document.body);
}
