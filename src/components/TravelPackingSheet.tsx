import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronUp, Loader2, Luggage, Plus, Trash2, X } from 'lucide-react';
import { apiFetch } from '../utils/api.ts';
import { localizeApiMessage, tx } from '../utils/i18n.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import { pushBackHandler, triggerHaptic } from '../utils/nativeBridge.ts';
import './TravelPackingSheet.css';

interface PackingItem {
  id?: string | number;
  garment_id?: number | null;
  name: string;
  category?: string;
  packed?: boolean;
  checked?: boolean;
  day?: number;
  qty?: number;
}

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
}

export interface TravelPackingSheetProps {
  open: boolean;
  onClose: () => void;
  activeCloset?: string | null;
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
  lang = 'ko',
  showToast,
}: TravelPackingSheetProps) {
  const titleId = useId();
  const [lists, setLists] = useState<PackingListRecord[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [destination, setDestination] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() =>
    new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)
  );
  const [climate, setClimate] = useState<string>('mild');
  const [openDays, setOpenDays] = useState<Record<number, boolean>>({ 1: true, 2: true, 3: true });

  const loadLists = useCallback(async () => {
    setLoading(true);
    try {
      const q = encodeURIComponent(activeCloset || 'sample');
      const res = await apiFetch<{ lists?: PackingListRecord[] }>(`/packing-lists?closet=${q}`);
      const next = Array.isArray(res?.lists) ? res.lists : [];
      setLists(next);
      setSelectedId((prev) =>
        prev && next.some((l) => l.id === prev) ? prev : next[0]?.id ?? null
      );
    } catch {
      setLists([]);
    } finally {
      setLoading(false);
    }
  }, [activeCloset]);

  useEffect(() => {
    if (open) {
      void loadLists();
    }
  }, [open, loadLists]);

  useEffect(() => {
    if (!open) return undefined;
    const popBack = pushBackHandler(() => {
      onClose();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      popBack();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const activeList = useMemo(
    () => lists.find((l) => l.id === selectedId) || lists[0] || null,
    [lists, selectedId]
  );

  const dayGroups = useMemo(() => {
    if (!activeList) return [];
    const items = Array.isArray(activeList.items) ? activeList.items : [];
    const totalDays = calcTripDays(activeList.start_date, activeList.end_date);
    const map = new Map<number, Array<{ item: PackingItem; index: number }>>();
    for (let d = 1; d <= totalDays; d += 1) {
      map.set(d, []);
    }
    items.forEach((item, index) => {
      const targetDay =
        Number.isFinite(Number(item.day)) && Number(item.day) >= 1
          ? Math.min(totalDays, Math.round(Number(item.day)))
          : (index % totalDays) + 1;
      const bucket = map.get(targetDay) || [];
      bucket.push({ item, index });
      map.set(targetDay, bucket);
    });
    return Array.from(map.entries()).filter(([, arr]) => arr.length > 0);
  }, [activeList]);

  const packedStats = useMemo(() => {
    const items = Array.isArray(activeList?.items) ? activeList.items : [];
    const total = items.length;
    const packed = items.filter((i) => isPackingItemChecked(i)).length;
    const pct = total > 0 ? Math.round((packed / total) * 100) : 0;
    const days = activeList ? calcTripDays(activeList.start_date, activeList.end_date) : 0;
    return { total, packed, pct, days };
  }, [activeList]);

  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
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
      showToast?.(
        localizeApiMessage((err as Error)?.message, lang) ||
          tx(lang, '여행 짐 목록을 만들지 못했어요.', 'Could not create packing list.')
      );
    } finally {
      setCreating(false);
    }
  };

  const handleToggleItemPacked = async (itemIndex: number) => {
    if (!activeList) return;
    triggerHaptic('selection');
    const nextItems = activeList.items.map((it, idx) => {
      if (idx !== itemIndex) return it;
      const nextPacked = !isPackingItemChecked(it);
      return { ...it, packed: nextPacked, checked: nextPacked };
    });
    setLists((prev) =>
      prev.map((l) => (l.id === activeList.id ? { ...l, items: nextItems } : l))
    );
    try {
      await apiFetch(`/packing-lists/${activeList.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ items: nextItems }),
      });
    } catch {
      void loadLists();
    }
  };

  const handleDeleteTrip = async (id: number) => {
    try {
      await apiFetch(`/packing-lists/${id}`, { method: 'DELETE' });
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

  if (!open) return null;

  const modalNode = (
    <div className="packing-sheet-backdrop" data-travel-packing-sheet="true" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="packing-sheet-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="packing-sheet-header">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Luggage size={18} aria-hidden="true" />
            <h2 id={titleId} className="packing-sheet-title">
              {tx(lang, '여행 짐 싸기 & 패킹 체크리스트', 'Travel Capsule Packing List')}
            </h2>
          </div>
          <button
            type="button"
            className="resale-kit-close"
            aria-label={tx(lang, '닫기', 'Close')}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="packing-sheet-body">
          {/* New Trip Builder */}
          <form className="packing-create-card" onSubmit={handleCreateTrip}>
            <input
              type="text"
              className="packing-input"
              placeholder={tx(lang, '여행지 (예: 도쿄, 제주, 파리)', 'Destination (e.g. Tokyo, Seoul)')}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
            />
            <div className="packing-form-row">
              <input
                type="date"
                className="packing-input"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
              <input
                type="date"
                className="packing-input"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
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
              {/* Stitch UI-4 Variant A Capsule Summary Banner */}
              <div className="packing-summary-hero" data-packing-summary="true">
                <div className="packing-summary-top">
                  <div>
                    <div style={{ fontSize: '0.72rem', opacity: 0.78 }}>
                      {activeList.destination} · {activeList.start_date} ~ {activeList.end_date}
                    </div>
                    <strong style={{ fontSize: '1.02rem' }}>
                      {tx(
                        lang,
                        `${packedStats.total}벌로 ${packedStats.days}일 코디 완성`,
                        `${packedStats.total} pieces for ${packedStats.days} days`
                      )}
                    </strong>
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
                      width: 32,
                      height: 32,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem' }} className="tabular-nums">
                  <span>{tx(lang, '짐 챙기기 진행률', 'Packing Progress')}</span>
                  <strong>
                    {packedStats.packed} / {packedStats.total} ({packedStats.pct}%)
                  </strong>
                </div>
                <div className="packing-progress-track">
                  <div className="packing-progress-fill" style={{ width: `${packedStats.pct}%` }} />
                </div>
              </div>

              {/* Day-by-Day Timeline Accordion */}
              {dayGroups.map(([dayNum, entries]) => {
                const isOpen = openDays[dayNum] !== false;
                const doneCount = entries.filter((e) => isPackingItemChecked(e.item)).length;
                return (
                  <div key={dayNum} className="packing-day-card" data-packing-day={dayNum}>
                    <button
                      type="button"
                      className="packing-day-head"
                      onClick={() =>
                        setOpenDays((prev) => ({ ...prev, [dayNum]: !(prev[dayNum] !== false) }))
                      }
                    >
                      <span>
                        Day {dayNum} · {tx(lang, `${entries.length}벌 코디`, `${entries.length} items`)}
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
                        {entries.map(({ item, index }) => {
                          const isChecked = isPackingItemChecked(item);
                          return (
                          <div
                            key={`${dayNum}-${index}`}
                            role="checkbox"
                            tabIndex={0}
                            aria-checked={isChecked}
                            data-packing-item-idx={index}
                            className={`packing-item-row ${isChecked ? 'is-packed' : ''}`}
                            onClick={() => void handleToggleItemPacked(index)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                void handleToggleItemPacked(index);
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
                                {item.name}
                              </div>
                              {item.category ? (
                                <div style={{ fontSize: '0.72rem', opacity: 0.65 }}>{item.category}</div>
                              ) : null}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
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
