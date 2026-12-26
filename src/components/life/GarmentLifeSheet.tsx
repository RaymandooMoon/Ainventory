import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Share2,
  Shirt,
  Trash2,
} from 'lucide-react';
import type { GarmentRecord, UserProfile } from '../../contracts/carbonDesignContract.ts';
import { useModalA11y } from '../../hooks/useModalA11y.ts';
import type { RealClosetSummary } from '../../services/closetService.ts';
import { copyTextToClipboard } from '../../services/closetService.ts';
import {
  GARMENT_WASH_METHOD_OPTIONS,
  type GarmentLifeApiPayload,
  type GarmentLifeGarmentInput,
  type GarmentWashMethod,
  buildGarmentLifeExport,
  buildGarmentLifeView,
  getLocalTodayKey,
  isValidGarmentLifeResponse,
} from '../../services/garmentLife.ts';
import { getSeoulTodayIso, isGarmentRepairOpen } from '../../shared/garmentLifePolicy.js';
import {
  apiFetch,
  hasUserPermission,
  isEffectivelyOffline,
  isSampleDemoMode,
  isSiteDemoUser,
} from '../../utils/api.ts';
import {
  localizeApiMessage,
  localizeBrandName,
  localizeColorName,
  localizeGarmentName,
  localizeMaterialLabel,
  tx,
} from '../../utils/i18n.ts';
import { pushBackHandler, triggerHaptic, withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import { generateClientMutationId } from '../../utils/offlineSync.ts';
import type { ResaleGarmentInput } from '../../utils/resaleListingKit.ts';
import ResaleListingKitModal from '../ResaleListingKitModal.tsx';
import './GarmentLifeSheet.css';

const MAX_REPAIR_NOTE_LEN = 200;
const MAX_REPAIR_COST = 100_000_000;

export interface GarmentLifeSheetProps {
  open: boolean;
  onClose: () => void;
  user?: UserProfile | null;
  garment: GarmentLifeGarmentInput | null;
  closetGarments?: GarmentRecord[];
  realClosets?: RealClosetSummary[];
  lang?: 'ko' | 'en' | string;
  today?: string;
  onOpenCalendar?: () => void;
  onGarmentsUpdated?: (garments: GarmentRecord[]) => void;
  showToast?: (message: string) => void;
}

type SheetLoadState = 'loading' | 'ready' | 'failed' | 'sample';
type InlineFormKind = 'wash' | 'repair' | null;

function resolveCanWriteGarment(
  user: UserProfile | null | undefined,
  garment: GarmentLifeGarmentInput | null,
  realClosets: RealClosetSummary[],
  isSampleMode: boolean,
  life: GarmentLifeApiPayload | null
): boolean {
  if (isSampleMode || !user || !garment) return false;
  if (!hasUserPermission(user, 'closet:write')) return false;
  if (life?.canWrite === false || life?.readOnly === true) return false;
  const gRecord = garment as { can_write?: boolean; readonly?: boolean };
  if (gRecord.can_write === false || gRecord.readonly === true) return false;
  const owner = String(garment.closet_owner || '').trim();
  const matching = realClosets.find((c) => c.closetKey === owner);
  if (matching && matching.closetType === 'shared') {
    const ext = matching as RealClosetSummary & { canWrite?: boolean };
    if (ext.canWrite === false) return false;
    if (matching.myRole !== 'owner' && matching.myRole !== 'editor') return false;
  }
  return true;
}

export default function GarmentLifeSheet({
  open,
  onClose,
  user = null,
  garment,
  closetGarments = [],
  realClosets = [],
  lang = 'ko',
  today,
  onOpenCalendar,
  onGarmentsUpdated,
  showToast,
}: GarmentLifeSheetProps) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const saveLockRef = useRef(false);
  const deleteLockRef = useRef(false);
  const requestSeqRef = useRef(0);

  const isSampleMode = Boolean(
    !user ||
      Number(user.id) <= 0 ||
      user.isSampleDemo ||
      isSiteDemoUser(user) ||
      user.role === 'guest' ||
      isSampleDemoMode() ||
      String(garment?.closet_owner || '').trim() === 'sample'
  );

  const [localTodayKey] = useState(() => getLocalTodayKey());
  const normalizedTodayProp =
    typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today.trim()) ? today.trim() : '';
  const todayKey = normalizedTodayProp || localTodayKey;
  const repairOpen = isGarmentRepairOpen(normalizedTodayProp || getSeoulTodayIso());
  const [loadState, setLoadState] = useState<SheetLoadState>(() =>
    isSampleMode ? 'sample' : 'loading'
  );
  const [lifeData, setLifeData] = useState<GarmentLifeApiPayload | null>(null);
  const [activeForm, setActiveForm] = useState<InlineFormKind>(null);
  const [formDate, setFormDate] = useState(todayKey);
  const [washMethod, setWashMethod] = useState<Exclude<GarmentWashMethod, ''>>('home');
  const [repairNote, setRepairNote] = useState('');
  const [repairCost, setRepairCost] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [deleteErrorEventId, setDeleteErrorEventId] = useState<string | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [includeNameAndBrand, setIncludeNameAndBrand] = useState(true);
  const [exportStatus, setExportStatus] = useState('');
  const [resaleKitOpen, setResaleKitOpen] = useState(false);

  const garmentId = Number(garment?.id || 0);
  const hasGarment = Boolean(garment);

  const loadLife = useCallback(async () => {
    if (!open || !hasGarment) return;
    if (isSampleMode) {
      setLoadState('sample');
      setLifeData(null);
      return;
    }
    if (!Number.isSafeInteger(garmentId) || garmentId <= 0) {
      setLoadState('failed');
      setLifeData(null);
      return;
    }
    const seq = ++requestSeqRef.current;
    setLoadState('loading');
    try {
      const res = await apiFetch<unknown>(`/garments/${garmentId}/life`);
      if (seq !== requestSeqRef.current) return;
      if (!isValidGarmentLifeResponse(res)) {
        setLifeData(null);
        setLoadState('failed');
        return;
      }
      setLifeData(res);
      setLoadState('ready');
    } catch {
      if (seq !== requestSeqRef.current) return;
      setLifeData(null);
      setLoadState('failed');
    }
  }, [hasGarment, garmentId, isSampleMode, open]);

  useEffect(() => {
    if (!open) return undefined;
    setActiveForm(null);
    setFormError('');
    setConfirmDeleteId(null);
    setDeleteError('');
    setDeleteErrorEventId(null);
    setExportOpen(false);
    setIncludeNameAndBrand(true);
    setExportStatus('');
    setResaleKitOpen(false);
    void loadLife();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [open, garmentId, loadLife]);

  useModalA11y({
    open,
    containerRef: sheetRef,
    onClose,
    paused: resaleKitOpen,
  });

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      onClose();
      return true;
    });
  }, [open, onClose]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const canWrite = useMemo(
    () => resolveCanWriteGarment(user, garment, realClosets, isSampleMode, lifeData),
    [user, garment, realClosets, isSampleMode, lifeData]
  );

  const matchingCloset = useMemo(() => {
    const owner = String(garment?.closet_owner || '').trim();
    if (!owner) return null;
    return realClosets.find((c) => c.closetKey === owner) || null;
  }, [garment?.closet_owner, realClosets]);

  const isSharedCloset = matchingCloset?.closetType === 'shared';
  const isClosetOwner = matchingCloset?.myRole === 'owner';

  const eventMetaById = useMemo(() => {
    const map = new Map<string, { canDelete?: boolean; mine?: boolean }>();
    for (const ev of lifeData?.events || []) {
      if (!ev?.id) continue;
      const canDelete = (ev as { canDelete?: unknown }).canDelete;
      map.set(ev.id, {
        canDelete: typeof canDelete === 'boolean' ? canDelete : undefined,
        mine: ev.mine,
      });
    }
    return map;
  }, [lifeData?.events]);

  const canDeleteEvent = useCallback(
    (eventId: string | null) => {
      if (!eventId) return false;
      const ev = eventMetaById.get(eventId);
      if (typeof ev?.canDelete === 'boolean') return ev.canDelete;
      if (!isSharedCloset) return true;
      return isClosetOwner || ev?.mine === true;
    },
    [eventMetaById, isSharedCloset, isClosetOwner]
  );

  const view = useMemo(
    () =>
      buildGarmentLifeView({
        garment,
        life: loadState === 'failed' ? null : lifeData,
        todayKey,
        lang,
        status: loadState === 'sample' ? 'sample' : loadState === 'failed' ? 'failed' : 'ready',
      }),
    [garment, lifeData, loadState, todayKey, lang]
  );

  const exportText = useMemo(
    () => buildGarmentLifeExport(view, garment, lang, { includeNameAndBrand }),
    [view, garment, lang, includeNameAndBrand]
  );

  const canUseShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const openInlineForm = (kind: 'wash' | 'repair') => {
    if (kind === 'repair' && !repairOpen) return;
    triggerHaptic('selection');
    setFormError('');
    setFormDate(todayKey);
    setConfirmDeleteId(null);
    if (kind === 'wash') {
      setWashMethod('home');
    } else {
      setRepairNote('');
      setRepairCost('');
    }
    setActiveForm((prev) => (prev === kind ? null : kind));
  };

  const closeInlineForm = () => {
    if (saving) return;
    setActiveForm(null);
    setFormError('');
  };

  const handleSaveInlineEvent = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeForm || saveLockRef.current || saving) return;

    const cleanDate = formDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      setFormError(tx(lang, '날짜를 선택해 주세요.', 'Please choose a valid date.'));
      return;
    }
    if (cleanDate > todayKey) {
      setFormError(
        tx(lang, '미래 날짜는 기록할 수 없어요.', 'Future dates cannot be recorded.')
      );
      return;
    }

    let parsedCost: number | null = null;
    if (activeForm === 'repair' && repairCost.trim() !== '') {
      const n = Number(repairCost.trim());
      if (!Number.isSafeInteger(n) || n < 0 || n > MAX_REPAIR_COST) {
        setFormError(
          tx(
            lang,
            '비용은 0원 이상의 정수로 입력해 주세요.',
            'Enter a valid non-negative integer cost.'
          )
        );
        return;
      }
      parsedCost = n;
    }

    const cleanNote = repairNote.trim();
    if (activeForm === 'repair' && [...cleanNote].length > MAX_REPAIR_NOTE_LEN) {
      setFormError(
        tx(
          lang,
          `수선 메모는 ${MAX_REPAIR_NOTE_LEN}자 이하로 입력해 주세요.`,
          `Keep the note within ${MAX_REPAIR_NOTE_LEN} characters.`
        )
      );
      return;
    }

    if (isEffectivelyOffline()) {
      setFormError(
        tx(lang, '연결된 뒤에 기록할 수 있어요.', 'You can record this once you are back online.')
      );
      return;
    }

    saveLockRef.current = true;
    setSaving(true);
    setFormError('');
    try {
      const payload =
        activeForm === 'wash'
          ? { kind: 'wash', eventDate: cleanDate, method: washMethod, note: '' }
          : { kind: 'repair', eventDate: cleanDate, method: '', note: cleanNote, cost: parsedCost };

      const res = await apiFetch<{ ok?: boolean; offlineQueued?: boolean }>(
        `/garments/${garmentId}/life`,
        {
          method: 'POST',
          headers: { 'X-Idempotency-Key': generateClientMutationId() },
          body: JSON.stringify(payload),
        }
      );

      if (res?.offlineQueued) {
        setFormError(
          tx(lang, '연결된 뒤에 기록할 수 있어요.', 'You can record this once you are back online.')
        );
        return;
      }

      triggerHaptic('medium');
      setActiveForm(null);
      setRepairNote('');
      setRepairCost('');
      setFormError('');
      await loadLife();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === '연결된 뒤에 기록할 수 있어요.' || isEffectivelyOffline()) {
        setFormError(
          tx(lang, '연결된 뒤에 기록할 수 있어요.', 'You can record this once you are back online.')
        );
      } else {
        setFormError(
          localizeApiMessage(msg, lang) ||
            tx(lang, '기록을 저장하지 못했어요. 다시 시도해 주세요.', 'Could not save the record.')
        );
      }
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  };

  const handleConfirmDeleteEvent = async (eventId: string) => {
    if (deleteLockRef.current || deletingId) return;
    if (isEffectivelyOffline()) {
      setDeleteErrorEventId(eventId);
      setDeleteError(
        tx(lang, '연결된 뒤에 기록할 수 있어요.', 'You can record this once you are back online.')
      );
      return;
    }

    deleteLockRef.current = true;
    setDeletingId(eventId);
    setDeleteError('');
    setDeleteErrorEventId(null);
    try {
      const res = await apiFetch<{ ok?: boolean; offlineQueued?: boolean }>(
        `/garments/${garmentId}/life/${encodeURIComponent(eventId)}`,
        { method: 'DELETE' }
      );
      if (res?.offlineQueued) {
        setDeleteErrorEventId(eventId);
        setDeleteError(
          tx(lang, '연결된 뒤에 기록할 수 있어요.', 'You can record this once you are back online.')
        );
        return;
      }
      triggerHaptic('medium');
      setConfirmDeleteId(null);
      await loadLife();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setDeleteErrorEventId(eventId);
      setDeleteError(
        msg === '연결된 뒤에 기록할 수 있어요.' || isEffectivelyOffline()
          ? tx(lang, '연결된 뒤에 기록할 수 있어요.', 'You can record this once you are back online.')
          : localizeApiMessage(msg, lang) ||
              tx(lang, '기록을 지우지 못했어요. 다시 시도해 주세요.', 'Could not delete the record.')
      );
    } finally {
      deleteLockRef.current = false;
      setDeletingId(null);
    }
  };

  const handleShareOrCopyExport = async () => {
    if (!exportOpen) return;
    setExportStatus('');
    if (canUseShare) {
      try {
        await navigator.share({
          title: tx(lang, '이 옷의 시작과 끝', 'Garment Life'),
          text: exportText,
        });
        triggerHaptic('medium');
        setExportStatus(tx(lang, '공유 창을 열었어요.', 'Share sheet opened.'));
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          const copied = await copyTextToClipboard(exportText);
          setExportStatus(
            copied
              ? tx(lang, '복사했어요.', 'Copied to clipboard.')
              : tx(lang, '복사하지 못했어요.', 'Could not copy.')
          );
        }
      }
      return;
    }

    const copied = await copyTextToClipboard(exportText);
    if (copied) {
      triggerHaptic('medium');
      setExportStatus(tx(lang, '복사했어요.', 'Copied to clipboard.'));
    } else {
      setExportStatus(tx(lang, '복사하지 못했어요.', 'Could not copy.'));
    }
  };

  const handleOpenCalendarWear = () => {
    triggerHaptic('selection');
    onClose();
    onOpenCalendar?.();
  };

  if (!open || !garment) return null;

  const displayName =
    lang === 'en' && typeof garment.name_en === 'string' && garment.name_en.trim()
      ? garment.name_en.trim()
      : localizeGarmentName(garment.name || '', lang);
  const displayBrand = garment.brand ? localizeBrandName(garment.brand, lang) : '';
  const displayColor = garment.color_name ? localizeColorName(garment.color_name, lang) : '';
  const displayMaterial =
    typeof garment.fabric === 'string' && garment.fabric.trim()
      ? localizeMaterialLabel(garment.fabric, lang)
      : '';
  const thumbSrc = garment.image_url ? withPublicBaseUrl(garment.image_url) : '';

  const purchaseRow = view.rows[0];
  const wearRow = view.rows[1];
  const washRow = view.rows[2];
  const repairRow = view.rows[3];
  const handoverRow = view.rows[4];

  const showWriteControls = canWrite && loadState === 'ready';

  const renderInlineForm = (kind: 'wash' | 'repair') => (
    <form
      className="glife-inline-form"
      data-life-inline-form={kind}
      onSubmit={(e) => void handleSaveInlineEvent(e)}
    >
      <div className="glife-field">
        <label htmlFor={`glife-${kind}-date`} className="glife-field-label">
          {tx(lang, '날짜', 'Date')}
        </label>
        <input
          id={`glife-${kind}-date`}
          type="date"
          className="glife-input tabular-nums"
          max={todayKey}
          value={formDate}
          onChange={(e) => setFormDate(e.target.value)}
          disabled={saving}
        />
      </div>

      {kind === 'wash' ? (
        <div className="glife-field">
          <span className="glife-field-label">{tx(lang, '세탁 방법', 'Wash method')}</span>
          <div className="glife-method-grid" role="radiogroup" aria-label={tx(lang, '세탁 방법', 'Wash method')}>
            {GARMENT_WASH_METHOD_OPTIONS.map((opt) => {
              const active = washMethod === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-life-wash-method={opt.key}
                  className={`glife-method-chip ${active ? 'is-active' : ''}`}
                  disabled={saving}
                  onClick={() => {
                    triggerHaptic('selection');
                    setWashMethod(opt.key);
                  }}
                >
                  {tx(lang, opt.ko, opt.en)}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          <div className="glife-field">
            <div className="glife-field-head">
              <label htmlFor="glife-repair-note" className="glife-field-label">
                {tx(lang, '수선 메모', 'Repair note')}
              </label>
              <span className="glife-field-count tabular-nums">
                {[...repairNote].length}/{MAX_REPAIR_NOTE_LEN}
              </span>
            </div>
            <textarea
              id="glife-repair-note"
              className="glife-input glife-textarea"
              maxLength={MAX_REPAIR_NOTE_LEN}
              placeholder={tx(lang, '예: 소매 단추 보강', 'e.g. Reinforced cuff button')}
              value={repairNote}
              onChange={(e) => setRepairNote(e.target.value)}
              disabled={saving}
            />
          </div>

          <div className="glife-field">
            <label htmlFor="glife-repair-cost" className="glife-field-label">
              {tx(lang, '비용 (선택, 원)', 'Cost (optional, KRW)')}
            </label>
            <input
              id="glife-repair-cost"
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_REPAIR_COST}
              step={1}
              className="glife-input tabular-nums"
              placeholder="15000"
              value={repairCost}
              onChange={(e) => setRepairCost(e.target.value)}
              disabled={saving}
            />
          </div>
        </>
      )}

      {formError ? (
        <p className="glife-form-error" role="alert" data-life-form-error="true">
          {formError}
        </p>
      ) : null}

      <div className="glife-form-actions">
        <button
          type="button"
          className="glife-secondary-btn"
          disabled={saving}
          onClick={closeInlineForm}
        >
          {tx(lang, '취소', 'Cancel')}
        </button>
        <button
          type="submit"
          className="glife-save-btn"
          data-life-form-save-btn="true"
          disabled={saving}
        >
          {saving ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          <span>{saving ? tx(lang, '저장 중...', 'Saving...') : tx(lang, '저장', 'Save')}</span>
        </button>
      </div>
    </form>
  );

  const modalNode = (
    <>
      <div className="glife-backdrop" onClick={onClose}>
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="glife-sheet"
        data-garment-life-sheet="true"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="glife-nav-bar">
          <button
            type="button"
            className="glife-nav-back-btn"
            aria-label={tx(lang, '옷 상세로 돌아가기', 'Back to item details')}
            onClick={onClose}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <h2 id={titleId} className="glife-nav-title">
            {tx(lang, '이 옷의 시작과 끝', 'Garment Life')}
          </h2>
          <button
            type="button"
            className="glife-nav-export-btn"
            data-life-export-toggle-btn="true"
            aria-expanded={exportOpen}
            disabled={loadState === 'loading'}
            onClick={() => {
              triggerHaptic('selection');
              setExportStatus('');
              setExportOpen((prev) => !prev);
            }}
          >
            <Share2 size={15} aria-hidden="true" />
            <span>{tx(lang, '내보내기', 'Export')}</span>
          </button>
        </header>

        <div className="glife-body">
          {/* Compact Garment Header */}
          <div className="glife-garment-head">
            <div className="glife-garment-thumb">
              {thumbSrc ? (
                <img src={thumbSrc} alt={displayName} />
              ) : (
                <Shirt size={22} aria-hidden="true" />
              )}
            </div>
            <div className="glife-garment-info">
              <h3 className="glife-garment-name">{displayName}</h3>
              <div className="glife-garment-meta">
                {displayBrand ? <span>{displayBrand}</span> : null}
                {displayBrand && (displayColor || displayMaterial) ? (
                  <span aria-hidden="true">·</span>
                ) : null}
                {garment.color_hex ? (
                  <span
                    className="glife-color-swatch"
                    style={{ backgroundColor: garment.color_hex }}
                    aria-hidden="true"
                  />
                ) : null}
                {displayColor ? <span>{displayColor}</span> : null}
                {displayColor && displayMaterial ? <span aria-hidden="true">·</span> : null}
                {displayMaterial ? <span>{displayMaterial}</span> : null}
              </div>
            </div>
          </div>

          {loadState === 'sample' ? (
            <div className="glife-notice-card" role="status" data-life-sample-notice="true">
              <p className="glife-notice-text">
                {tx(lang, '샘플 옷장은 보기만 할 수 있어요.', 'The sample closet is view-only.')}
              </p>
            </div>
          ) : null}

          {loadState === 'failed' ? (
            <div className="glife-notice-card is-error" role="alert" data-life-error-banner="true">
              <p className="glife-notice-text">
                {tx(lang, '기록을 읽지 못했어요.', 'Could not load records.')}
              </p>
              <button
                type="button"
                className="glife-secondary-btn"
                data-life-retry-btn="true"
                onClick={() => void loadLife()}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{tx(lang, '다시 시도', 'Retry')}</span>
              </button>
            </div>
          ) : null}

          {/* Vertical Timeline */}
          <section
            className="glife-timeline-wrap"
            aria-label={tx(lang, '옷의 기록 흐름', 'Garment timeline')}
            aria-busy={loadState === 'loading'}
          >
            <div className="glife-section-heading-row">
              <h3 className="glife-section-heading">{tx(lang, '기록 흐름', 'Timeline')}</h3>
              <span className="glife-section-ref-date tabular-nums">
                {loadState === 'loading'
                  ? tx(lang, '불러오는 중', 'Loading')
                  : view.ownedDays
                    ? tx(
                        lang,
                        `${view.ownedDays.label} · ${view.todayDisplay} 기준`,
                        `${view.ownedDays.label} · as of ${view.todayDisplay}`
                      )
                    : tx(lang, `${view.todayDisplay} 기준`, `As of ${view.todayDisplay}`)}
              </span>
            </div>

            {loadState === 'loading' ? (
              <ol className="glife-timeline-list" data-life-loading-skeleton="true">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <li key={idx} className="glife-timeline-item">
                    <span className="glife-timeline-node" aria-hidden="true">
                      <span className="glife-timeline-dot" />
                    </span>
                    <div className="glife-timeline-card">
                      <div className="glife-skel-bar is-short" />
                      <div className="glife-skel-bar is-long" />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <ol className="glife-timeline-list">
                {/* 1. Purchase */}
                <li
                  className={`glife-timeline-item is-${purchaseRow.state}`}
                  data-life-row="purchase"
                >
                  <span className="glife-timeline-node" aria-hidden="true">
                    <span className="glife-timeline-dot" />
                  </span>
                  <div className="glife-timeline-card">
                    {purchaseRow.state === 'missing' ? (
                      <div className="glife-missing-info">
                        <span className="glife-timeline-stage">{purchaseRow.label}</span>
                        <span className="glife-missing-status">{purchaseRow.subText}</span>
                      </div>
                    ) : (
                      <>
                        <div className="glife-timeline-top">
                          <span className="glife-timeline-stage-group">
                            <span className="glife-timeline-stage">{purchaseRow.label}</span>
                            {purchaseRow.dateText ? (
                              <span className="glife-timeline-date tabular-nums">
                                {purchaseRow.dateText}
                              </span>
                            ) : null}
                          </span>
                          {purchaseRow.figureText ? (
                            <span className="glife-timeline-figure tabular-nums">
                              {purchaseRow.figureText}
                            </span>
                          ) : null}
                        </div>
                        {purchaseRow.subText ? (
                          <p className="glife-timeline-sub">{purchaseRow.subText}</p>
                        ) : null}
                      </>
                    )}
                  </div>
                </li>

                {/* 2. Wear */}
                <li className={`glife-timeline-item is-${wearRow.state}`} data-life-row="wear">
                  <span className="glife-timeline-node" aria-hidden="true">
                    <span className="glife-timeline-dot" />
                  </span>
                  <div className="glife-timeline-card">
                    {wearRow.state === 'missing' || wearRow.state === 'failed' ? (
                      <div className="glife-missing-row">
                        <div className="glife-missing-info">
                          <span className="glife-timeline-stage">{wearRow.label}</span>
                          <span className="glife-missing-status">{wearRow.subText}</span>
                        </div>
                        {showWriteControls && onOpenCalendar ? (
                          <button
                            type="button"
                            className="glife-add-step-btn"
                            data-life-add-wear-btn="true"
                            onClick={handleOpenCalendarWear}
                          >
                            {tx(lang, '착용 기록하기', 'Log wear')}
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <>
                        <div className="glife-timeline-top">
                          <span className="glife-timeline-stage-group">
                            <span className="glife-timeline-stage">{wearRow.label}</span>
                            {wearRow.dateText ? (
                              <span className="glife-timeline-date tabular-nums">
                                {wearRow.dateText}
                              </span>
                            ) : null}
                          </span>
                          {wearRow.figureText ? (
                            <span className="glife-timeline-figure tabular-nums">
                              {wearRow.figureText}
                            </span>
                          ) : null}
                        </div>
                        {wearRow.extraLines.map((line, i) => (
                          <p key={i} className="glife-timeline-sub tabular-nums">
                            {line}
                          </p>
                        ))}
                        {wearRow.subText ? (
                          <p className="glife-timeline-sub tabular-nums">{wearRow.subText}</p>
                        ) : null}
                        {showWriteControls && onOpenCalendar ? (
                          <div className="glife-row-actions">
                            <button
                              type="button"
                              className="glife-add-step-btn"
                              data-life-add-wear-btn="true"
                              onClick={handleOpenCalendarWear}
                            >
                              {tx(lang, '착용 기록하기', 'Log wear')}
                            </button>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                </li>

                {/* 3. Wash */}
                <li className={`glife-timeline-item is-${washRow.state}`} data-life-row="wash">
                  <span className="glife-timeline-node" aria-hidden="true">
                    <span className="glife-timeline-dot" />
                  </span>
                  <div className="glife-timeline-card">
                    {washRow.state === 'missing' || washRow.state === 'failed' ? (
                      <div className="glife-missing-row">
                        <div className="glife-missing-info">
                          <span className="glife-timeline-stage">{washRow.label}</span>
                          <span className="glife-missing-status">{washRow.subText}</span>
                        </div>
                        {showWriteControls ? (
                          <button
                            type="button"
                            className="glife-add-step-btn"
                            data-life-add-wash-btn="true"
                            onClick={() => openInlineForm('wash')}
                          >
                            {tx(lang, '세탁 기록하기', 'Log wash')}
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <>
                        <div className="glife-timeline-top">
                          <span className="glife-timeline-stage-group">
                            <span className="glife-timeline-stage">{washRow.label}</span>
                            {washRow.dateText ? (
                              <span className="glife-timeline-date tabular-nums">
                                {washRow.dateText}
                              </span>
                            ) : null}
                          </span>
                          <span className="glife-timeline-figure tabular-nums">
                            {washRow.figureText}
                          </span>
                        </div>

                        <ul className="glife-event-list" data-life-wash-list="true">
                          {view.wash.items.map((item, idx) => {
                            const key = item.id || `basket-${item.eventDate}-${idx}`;
                            const isConfirming = Boolean(item.id && confirmDeleteId === item.id);
                            const isDeleting = Boolean(item.id && deletingId === item.id);
                            return (
                              <li
                                key={key}
                                className="glife-event-line"
                                data-life-wash-item={item.source}
                              >
                                <div className="glife-event-line-main">
                                  <div className="glife-event-line-copy">
                                    <span className="glife-event-line-title">
                                      {item.methodLabel}
                                    </span>
                                    <span className="glife-event-line-meta tabular-nums">
                                      {item.displayDate}
                                    </span>
                                  </div>
                                  {showWriteControls && item.deletable && item.id && canDeleteEvent(item.id) ? (
                                    <button
                                      type="button"
                                      className="glife-icon-btn"
                                      data-life-event-delete-btn={item.id}
                                      aria-label={tx(lang, '세탁 기록 지우기', 'Delete wash record')}
                                      disabled={Boolean(deletingId)}
                                      onClick={() => {
                                        triggerHaptic('selection');
                                        setDeleteError('');
                                        setDeleteErrorEventId(null);
                                        setConfirmDeleteId(item.id);
                                      }}
                                    >
                                      <Trash2 size={16} aria-hidden="true" />
                                    </button>
                                  ) : null}
                                </div>

                                {isConfirming && item.id ? (
                                  <div className="glife-confirm-bar" role="group">
                                    <span className="glife-confirm-label">
                                      {tx(lang, '지울까요?', 'Delete this record?')}
                                    </span>
                                    <div className="glife-confirm-actions">
                                      <button
                                        type="button"
                                        className="glife-secondary-btn"
                                        disabled={isDeleting}
                                        onClick={() => {
                                          setConfirmDeleteId(null);
                                          setDeleteError('');
                                          setDeleteErrorEventId(null);
                                        }}
                                      >
                                        {tx(lang, '취소', 'Cancel')}
                                      </button>
                                      <button
                                        type="button"
                                        className="glife-danger-btn"
                                        data-life-event-confirm-delete-btn={item.id}
                                        disabled={isDeleting}
                                        onClick={() => void handleConfirmDeleteEvent(item.id!)}
                                      >
                                        {isDeleting ? (
                                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                                        ) : null}
                                        <span>{tx(lang, '지우기', 'Delete')}</span>
                                      </button>
                                    </div>
                                  </div>
                                ) : null}

                                {deleteError && deleteErrorEventId === item.id ? (
                                  <p className="glife-form-error" role="alert">
                                    {deleteError}
                                  </p>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>

                        {showWriteControls ? (
                          <div className="glife-row-actions">
                            <button
                              type="button"
                              className="glife-add-step-btn"
                              data-life-add-wash-btn="true"
                              onClick={() => openInlineForm('wash')}
                            >
                              <Plus size={14} aria-hidden="true" />
                              <span>{tx(lang, '세탁 기록하기', 'Log wash')}</span>
                            </button>
                          </div>
                        ) : null}
                      </>
                    )}
                    {showWriteControls && activeForm === 'wash' ? renderInlineForm('wash') : null}
                  </div>
                </li>

                {/* 4. Repair */}
                <li className={`glife-timeline-item is-${repairRow.state}`} data-life-row="repair">
                  <span className="glife-timeline-node" aria-hidden="true">
                    <span className="glife-timeline-dot" />
                  </span>
                  <div className="glife-timeline-card">
                    {repairRow.state === 'missing' || repairRow.state === 'failed' ? (
                      <div className="glife-missing-row">
                        <div className="glife-missing-info">
                          <span className="glife-timeline-stage">{repairRow.label}</span>
                          <span className="glife-missing-status">{repairRow.subText}</span>
                        </div>
                        {showWriteControls ? (
                          repairOpen ? (
                            <button
                              type="button"
                              className="glife-add-step-btn"
                              data-life-add-repair-btn="true"
                              onClick={() => openInlineForm('repair')}
                            >
                              {tx(lang, '수선 기록하기', 'Log repair')}
                            </button>
                          ) : (
                            <span
                              className="glife-missing-status"
                              data-life-repair-opens-notice="true"
                            >
                              {tx(lang, '1월 25일부터 남길 수 있어요', 'Opens January 25')}
                            </span>
                          )
                        ) : null}
                      </div>
                    ) : (
                      <>
                        <div className="glife-timeline-top">
                          <span className="glife-timeline-stage-group">
                            <span className="glife-timeline-stage">{repairRow.label}</span>
                            {repairRow.dateText ? (
                              <span className="glife-timeline-date tabular-nums">
                                {repairRow.dateText}
                              </span>
                            ) : null}
                          </span>
                          <span className="glife-timeline-figure tabular-nums">
                            {repairRow.figureText}
                          </span>
                        </div>

                        <ul className="glife-event-list" data-life-repair-list="true">
                          {view.repair.items.map((item) => {
                            const isConfirming = confirmDeleteId === item.id;
                            const isDeleting = deletingId === item.id;
                            const costText =
                              item.cost !== null
                                ? lang === 'en'
                                  ? `₩${item.cost.toLocaleString('en-US')}`
                                  : `${item.cost.toLocaleString('ko-KR')}원`
                                : '';
                            return (
                              <li
                                key={item.id}
                                className="glife-event-line"
                                data-life-repair-item="event"
                              >
                                <div className="glife-event-line-main">
                                  <div className="glife-event-line-copy">
                                    <span className="glife-event-line-title">
                                      {item.note || tx(lang, '수선', 'Repair')}
                                    </span>
                                    <span className="glife-event-line-meta tabular-nums">
                                      {[item.displayDate, costText].filter(Boolean).join(' · ')}
                                    </span>
                                  </div>
                                  {showWriteControls && item.deletable && canDeleteEvent(item.id) ? (
                                    <button
                                      type="button"
                                      className="glife-icon-btn"
                                      data-life-event-delete-btn={item.id}
                                      aria-label={tx(lang, '수선 기록 지우기', 'Delete repair record')}
                                      disabled={Boolean(deletingId)}
                                      onClick={() => {
                                        triggerHaptic('selection');
                                        setDeleteError('');
                                        setDeleteErrorEventId(null);
                                        setConfirmDeleteId(item.id);
                                      }}
                                    >
                                      <Trash2 size={16} aria-hidden="true" />
                                    </button>
                                  ) : null}
                                </div>

                                {isConfirming ? (
                                  <div className="glife-confirm-bar" role="group">
                                    <span className="glife-confirm-label">
                                      {tx(lang, '지울까요?', 'Delete this record?')}
                                    </span>
                                    <div className="glife-confirm-actions">
                                      <button
                                        type="button"
                                        className="glife-secondary-btn"
                                        disabled={isDeleting}
                                        onClick={() => {
                                          setConfirmDeleteId(null);
                                          setDeleteError('');
                                          setDeleteErrorEventId(null);
                                        }}
                                      >
                                        {tx(lang, '취소', 'Cancel')}
                                      </button>
                                      <button
                                        type="button"
                                        className="glife-danger-btn"
                                        data-life-event-confirm-delete-btn={item.id}
                                        disabled={isDeleting}
                                        onClick={() => void handleConfirmDeleteEvent(item.id)}
                                      >
                                        {isDeleting ? (
                                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                                        ) : null}
                                        <span>{tx(lang, '지우기', 'Delete')}</span>
                                      </button>
                                    </div>
                                  </div>
                                ) : null}

                                {deleteError && deleteErrorEventId === item.id ? (
                                  <p className="glife-form-error" role="alert">
                                    {deleteError}
                                  </p>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>

                        {showWriteControls ? (
                          <div className="glife-row-actions">
                            {repairOpen ? (
                              <button
                                type="button"
                                className="glife-add-step-btn"
                                data-life-add-repair-btn="true"
                                onClick={() => openInlineForm('repair')}
                              >
                                <Plus size={14} aria-hidden="true" />
                                <span>{tx(lang, '수선 기록하기', 'Log repair')}</span>
                              </button>
                            ) : (
                              <span
                                className="glife-missing-status"
                                data-life-repair-opens-notice="true"
                              >
                                {tx(lang, '1월 25일부터 남길 수 있어요', 'Opens January 25')}
                              </span>
                            )}
                          </div>
                        ) : null}
                      </>
                    )}
                    {showWriteControls && repairOpen && activeForm === 'repair'
                      ? renderInlineForm('repair')
                      : null}
                  </div>
                </li>

                {/* 5. Hand-over */}
                <li
                  className={`glife-timeline-item is-${handoverRow.state}`}
                  data-life-row="handover"
                >
                  <span className="glife-timeline-node" aria-hidden="true">
                    <span className="glife-timeline-dot" />
                  </span>
                  <div className="glife-timeline-card">
                    <div className="glife-timeline-top">
                      <span className="glife-timeline-stage-group">
                        <span className="glife-timeline-stage">{handoverRow.label}</span>
                        {handoverRow.dateText ? (
                          <span className="glife-timeline-date tabular-nums">
                            {handoverRow.dateText}
                          </span>
                        ) : null}
                      </span>
                      <span className="glife-timeline-figure">{handoverRow.figureText}</span>
                    </div>
                    {handoverRow.subText ? (
                      <p className="glife-timeline-sub">{handoverRow.subText}</p>
                    ) : null}
                  </div>
                </li>
              </ol>
            )}
          </section>

          {/* Export Preview Strip */}
          {loadState !== 'loading' ? (
            <section
              className="glife-export-card"
              aria-label={tx(lang, '내보내기 안내', 'Export preview')}
              data-life-export-panel={exportOpen ? 'open' : 'summary'}
            >
              <div className="glife-export-head">
                <Lock size={14} aria-hidden="true" />
                <span>
                  {tx(lang, '내보내기 미리보기', 'Export preview')}
                </span>
              </div>
              {exportOpen ? (
                <>
                  <p className="glife-export-note" data-life-export-name-warning="true">
                    {tx(
                      lang,
                      '계정, 구매한 곳, 메모, 수선·세탁 비용은 넣지 않아요. 구매 가격은 들어가요. 이름, 브랜드, 색상, 소재는 적어 둔 그대로 들어가요. 보내기 전에 읽어 보세요.',
                      'Your account, store, notes and wash or repair costs are left out. Purchase price is included. Name, brand, color and material go in exactly as you typed them. Read it before you send it.'
                    )}
                  </p>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeNameAndBrand}
                    data-life-export-include-name-switch="true"
                    className="glife-export-switch-row"
                    onClick={() => {
                      triggerHaptic('selection');
                      setIncludeNameAndBrand((prev) => !prev);
                    }}
                  >
                    <span className="glife-export-switch-label">
                      {tx(lang, '이름, 브랜드, 색상, 소재 넣기', 'Include name, brand, color and material')}
                    </span>
                    <span
                      className={`glife-switch-track ${includeNameAndBrand ? 'is-on' : ''}`}
                      aria-hidden="true"
                    >
                      <span className="glife-switch-thumb" />
                    </span>
                  </button>
                  <pre className="glife-export-preview tabular-nums" data-life-export-text="true">
                    {exportText}
                  </pre>
                  <p className="glife-export-note">
                    {tx(
                      lang,
                      '직접 누르기 전에는 복사하거나 보내지 않아요.',
                      'Nothing is copied or shared until you tap the button.'
                    )}
                  </p>
                  <div className="glife-export-actions">
                    <button
                      type="button"
                      className="glife-save-btn"
                      data-life-export-share-btn="true"
                      onClick={() => void handleShareOrCopyExport()}
                    >
                      {canUseShare ? (
                        <Share2 size={14} aria-hidden="true" />
                      ) : (
                        <Copy size={14} aria-hidden="true" />
                      )}
                      <span>
                        {canUseShare
                          ? tx(lang, '공유하기', 'Share')
                          : tx(lang, '텍스트 복사', 'Copy text')}
                      </span>
                    </button>
                    {exportStatus ? (
                      <p className="glife-export-feedback" role="status">
                        {exportStatus}
                      </p>
                    ) : null}
                  </div>
                </>
              ) : (
                <p className="glife-export-note">
                  {tx(
                    lang,
                    '상단 내보내기를 누르면 보낼 문구를 먼저 확인할 수 있어요.',
                    'Tap Export at the top to read the text before copying or sharing it.'
                  )}
                </p>
              )}
            </section>
          ) : null}
        </div>

        {/* Fixed Bottom Primary Action */}
        <footer className="glife-bottom-bar">
          <button
            type="button"
            className="glife-primary-cta-btn"
            data-life-handover-btn="true"
            onClick={() => {
              triggerHaptic('selection');
              setResaleKitOpen(true);
            }}
          >
            <span>{tx(lang, '넘겨주기 준비', 'Prepare hand-over')}</span>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </footer>
      </div>
      </div>

      <ResaleListingKitModal
        open={resaleKitOpen}
        onClose={() => setResaleKitOpen(false)}
        initialTab="resale"
        garment={garment as unknown as ResaleGarmentInput}
        closetGarments={closetGarments}
        onGarmentsUpdated={onGarmentsUpdated}
        lang={lang}
        showToast={showToast}
      />
    </>
  );

  if (typeof document === 'undefined') return modalNode;
  return createPortal(modalNode, document.body);
}
