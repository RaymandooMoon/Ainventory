import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useModalA11y } from '../hooks/useModalA11y.ts';
import { createPortal } from 'react-dom';
import { Check, Copy, Download, Share2, X } from 'lucide-react';
import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import {
  type GarmentLifeApiPayload,
  isValidGarmentLifeResponse,
  normalizeIsoDateKey,
} from '../services/garmentLife.ts';
import {
  LAUNDRY_BASKET_EVENT,
  loadLaundryBasket,
  syncLaundryBasketWithServer,
} from '../services/laundryBasketStore.ts';
import { buildResaleListingProof } from '../shared/resaleListingProof.js';
import {
  apiFetch,
  getStoredToken,
  isCookieSessionActive,
  isSampleDemoMode,
} from '../utils/api.ts';
import {
  type OotdCardRatio,
  renderOotdShareCardPng,
  shareOrDownloadCardBlob,
} from '../utils/ootdShareCard.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import {
  type ResaleGarmentInput,
  type ResalePlatformKey,
  computeConditionGrade,
  extractResaleMeasurementRows,
  formatResaleColorLabel,
  formatResaleFabricLabel,
  generateResaleListingCopy,
  getResaleSpecCardEditedLabel,
  getResaleSpecCardHeaderLabel,
  hasStaleReceiptMentionInDraft,
  renderResaleSpecCardPng,
  stripGeneratedLinesFromDraft,
  syncEditedDraftWithGenerated,
} from '../utils/resaleListingKit.ts';
import { resolveBrandLogoSources } from '../utils/brandLogoSources.ts';
import { localizeGarmentName, tx } from '../utils/i18n.ts';
import { pushBackHandler, triggerHaptic } from '../utils/nativeBridge.ts';
import ResaleDonateTab from './ResaleDonateTab.tsx';
import AiPictureNotice from './common/AiPictureNotice.tsx';
import './ResaleListingKitModal.css';

export interface ResaleListingKitModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: 'resale' | 'ootd' | 'donate';
  garment?: ResaleGarmentInput | null;
  outfitGarments?: GarmentRecord[];
  closetGarments?: GarmentRecord[];
  outfitTitle?: string;
  weatherLabel?: string;
  /** Generated fitting snapshot only. Supply original photos via outfitGarments. */
  snapshotUrl?: string;
  lang?: 'ko' | 'en' | string;
  showToast?: (message: string) => void;
  onGarmentsUpdated?: (garments: GarmentRecord[]) => void;
}

interface LoadedLifeProofState {
  careEvents: Array<{ type: string; date: string }>;
  repairs: Array<{ date: string }>;
  lastWashedDate: string | null;
}

function mapLifeEventsToResaleProof(payload: GarmentLifeApiPayload): LoadedLifeProofState {
  const careEvents: Array<{ type: string; date: string }> = [];
  const repairs: Array<{ date: string }> = [];
  for (const ev of payload.events) {
    if (!ev) continue;
    const date = normalizeIsoDateKey(ev.eventDate);
    if (!date) continue;
    if (ev.kind === 'repair') {
      repairs.push({ date });
    } else if (ev.kind === 'wash') {
      const token = String(ev.method ?? '').trim().toLowerCase();
      // garmentLife의 세탁 방식 값을 buildResaleListingProof가 인식하는 키로 맞춥니다.
      const type = token === 'dry_clean' ? 'dry_clean' : token === 'hand' ? 'hand_wash' : 'wash';
      careEvents.push({ type, date });
    }
  }
  return {
    careEvents,
    repairs,
    lastWashedDate: normalizeIsoDateKey(payload.lastWashedDate),
  };
}

function pickLatestDateKey(a: string | null, b: string | null): string | null {
  const isoA = normalizeIsoDateKey(a);
  const isoB = normalizeIsoDateKey(b);
  if (isoA && isoB) return isoA >= isoB ? isoA : isoB;
  return isoA || isoB || a || b || null;
}

function formatWearCountHeader(wearCount: number | null | undefined): string {
  if (typeof wearCount === 'number' && Number.isInteger(wearCount) && wearCount >= 0) {
    return `WEAR ${String(wearCount).padStart(2, '0')}`;
  }
  return 'WEAR --';
}

export default function ResaleListingKitModal({
  open,
  onClose,
  initialTab = 'resale',
  garment = null,
  outfitGarments = [],
  closetGarments = [],
  outfitTitle = '',
  weatherLabel = '',
  snapshotUrl = '',
  lang = 'ko',
  showToast,
  onGarmentsUpdated,
}: ResaleListingKitModalProps) {
  const titleId = useId();
  const [activeTab, setActiveTab] = useState<'resale' | 'ootd' | 'donate'>(initialTab);
  const [platform, setPlatform] = useState<ResalePlatformKey>('danggeun');
  const [ratio, setRatio] = useState<OotdCardRatio>('9:16');
  const [showWeather, setShowWeather] = useState(true);
  const [showTags, setShowTags] = useState(true);
  const [includePurchaseProof, setIncludePurchaseProof] = useState(true);
  const [includeCareHistory, setIncludeCareHistory] = useState(true);
  const [lastWashedByGarmentId, setLastWashedByGarmentId] = useState<Record<string, string>>(
    () => loadLaundryBasket().lastWashedByGarmentId
  );
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);

  const targetGarment: ResaleGarmentInput | null = garment || outfitGarments[0] || null;
  const targetClosetKey = String(targetGarment?.closet_owner || '').trim();
  const targetGarmentId = Number(targetGarment?.id || 0);
  const storedLastWashed =
    targetGarment?.id != null ? lastWashedByGarmentId[String(targetGarment.id)] || null : null;

  const lifeRequestSeqRef = useRef(0);
  const [lifeProofState, setLifeProofState] = useState<{
    garmentId: number;
    data: LoadedLifeProofState | null;
    failed: boolean;
  }>({ garmentId: 0, data: null, failed: false });
  const activeLifeProof =
    lifeProofState.garmentId === targetGarmentId ? lifeProofState.data : null;
  const lifeLoadFailed =
    lifeProofState.garmentId === targetGarmentId && lifeProofState.failed;
  const effectiveLastWashed = useMemo(
    () => pickLatestDateKey(storedLastWashed, activeLifeProof?.lastWashedDate ?? null),
    [storedLastWashed, activeLifeProof]
  );

  const proofBundle = useMemo(
    () =>
      targetGarment
        ? buildResaleListingProof(targetGarment, {
            lang,
            lastWashedDate: effectiveLastWashed,
            careEvents: activeLifeProof?.careEvents ?? null,
            repairs: activeLifeProof?.repairs ?? null,
          })
        : null,
    [targetGarment, lang, effectiveLastWashed, activeLifeProof]
  );

  const generated = useMemo(
    () =>
      targetGarment
        ? generateResaleListingCopy(targetGarment, platform, lang, {
            includePurchaseProof,
            includeCareHistory,
            lastWashedDate: effectiveLastWashed,
            careEvents: activeLifeProof?.careEvents ?? null,
            repairs: activeLifeProof?.repairs ?? null,
          })
        : { title: '', body: '', recommendedPrice: 0 },
    [
      targetGarment,
      platform,
      lang,
      includePurchaseProof,
      includeCareHistory,
      effectiveLastWashed,
      activeLifeProof,
    ]
  );
  const [editableCopy, setEditableCopy] = useState(generated.body);
  const [draftEdited, setDraftEdited] = useState(false);
  const [leftoverFlags, setLeftoverFlags] = useState({ purchase: false, care: false });
  const leftoverWarning = leftoverFlags.purchase || leftoverFlags.care;
  const [draftDetailsChanged, setDraftDetailsChanged] = useState(false);
  const editableCopyRef = useRef(editableCopy);
  editableCopyRef.current = editableCopy;
  // 화면 선택과 상관없는 옷 자체의 값입니다. 선택과 값이 한꺼번에 바뀌어도 안내를 놓치지 않게 견줍니다.
  const garmentFacts = JSON.stringify([
    targetGarment?.price ?? null,
    targetGarment?.purchase_date ?? null,
    targetGarment?.wear_count ?? null,
    targetGarment?.authenticity_status ?? null,
    targetGarment?.authenticity_edited ?? null,
    targetGarment?.authenticity_edited_at ?? null,
    proofBundle?.purchase.receiptTotalKrw ?? null,
    proofBundle?.purchase.hasReceipt ?? null,
  ]);
  const prevGeneratedRef = useRef({
    body: generated.body,
    garmentFacts,
    open,
    garmentId: targetGarmentId,
    platform,
    lang,
    includePurchaseProof,
    includeCareHistory,
  });
  const staleReceiptMention =
    draftEdited &&
    hasStaleReceiptMentionInDraft(editableCopy, Boolean(proofBundle?.purchase.hasReceipt));

  useEffect(() => {
    if (!draftEdited) {
      setEditableCopy(generated.body);
    }
  }, [generated.body, draftEdited]);

  useEffect(() => {
    const prev = prevGeneratedRef.current;
    prevGeneratedRef.current = {
      body: generated.body,
      garmentFacts,
      open,
      garmentId: targetGarmentId,
      platform,
      lang,
      includePurchaseProof,
      includeCareHistory,
    };

    if (!open || !prev.open || prev.garmentId !== targetGarmentId) {
      return;
    }
    // 판매처, 언어, 포함 여부를 바꾼 것은 옷 정보가 바뀐 것이 아닙니다.
    if (
      prev.platform !== platform ||
      prev.lang !== lang ||
      prev.includePurchaseProof !== includePurchaseProof ||
      prev.includeCareHistory !== includeCareHistory
    ) {
      if (draftEdited && prev.garmentFacts !== garmentFacts) {
        setDraftDetailsChanged(true);
      }
      return;
    }
    if (draftEdited && prev.body !== generated.body) {
      const result = syncEditedDraftWithGenerated(
        editableCopyRef.current,
        prev.body,
        generated.body
      );
      if (result.text !== editableCopyRef.current) {
        editableCopyRef.current = result.text;
        setEditableCopy(result.text);
      }
      if (result.unmatchedChange) {
        setDraftDetailsChanged(true);
      }
    }
  }, [open, targetGarmentId, generated.body, garmentFacts, platform, lang, includePurchaseProof, includeCareHistory, draftEdited]);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setCopied(false);
      setIncludePurchaseProof(true);
      setIncludeCareHistory(true);
      setDraftEdited(false);
      setDraftDetailsChanged(false);
      setLeftoverFlags({ purchase: false, care: false });
    }
  }, [open, initialTab, targetGarment?.id]);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setLastWashedByGarmentId(loadLaundryBasket().lastWashedByGarmentId);

    const onLaundryChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ lastWashedByGarmentId?: Record<string, string> }>)
        .detail;
      if (detail?.lastWashedByGarmentId) {
        setLastWashedByGarmentId(detail.lastWashedByGarmentId);
      } else {
        setLastWashedByGarmentId(loadLaundryBasket().lastWashedByGarmentId);
      }
    };
    window.addEventListener(LAUNDRY_BASKET_EVENT, onLaundryChange);

    const canSyncRemote =
      Boolean(targetClosetKey) &&
      targetClosetKey !== 'sample' &&
      !isSampleDemoMode() &&
      Boolean(getStoredToken() || isCookieSessionActive());

    if (canSyncRemote) {
      void syncLaundryBasketWithServer(targetClosetKey, (path, init) =>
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
          if (active && synced?.lastWashedByGarmentId) {
            setLastWashedByGarmentId(synced.lastWashedByGarmentId);
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      window.removeEventListener(LAUNDRY_BASKET_EVENT, onLaundryChange);
    };
  }, [open, targetClosetKey]);

  useEffect(() => {
    if (!open) {
      lifeRequestSeqRef.current += 1;
      setLifeProofState({ garmentId: 0, data: null, failed: false });
      return undefined;
    }

    const canLoadLife =
      Number.isSafeInteger(targetGarmentId) &&
      targetGarmentId > 0 &&
      targetClosetKey !== 'sample' &&
      !isSampleDemoMode() &&
      Boolean(getStoredToken() || isCookieSessionActive());

    if (!canLoadLife) {
      lifeRequestSeqRef.current += 1;
      setLifeProofState({ garmentId: 0, data: null, failed: false });
      return undefined;
    }

    const seq = ++lifeRequestSeqRef.current;
    let active = true;
    setLifeProofState({ garmentId: targetGarmentId, data: null, failed: false });

    void apiFetch<unknown>(`/garments/${targetGarmentId}/life`)
      .then((res) => {
        if (!active || seq !== lifeRequestSeqRef.current) return;
        if (!isValidGarmentLifeResponse(res)) {
          setLifeProofState({ garmentId: targetGarmentId, data: null, failed: true });
          return;
        }
        setLifeProofState({
          garmentId: targetGarmentId,
          data: mapLifeEventsToResaleProof(res),
          failed: false,
        });
      })
      .catch(() => {
        if (!active || seq !== lifeRequestSeqRef.current) return;
        setLifeProofState({ garmentId: targetGarmentId, data: null, failed: true });
      });

    return () => {
      active = false;
      lifeRequestSeqRef.current += 1;
    };
  }, [open, targetGarmentId, targetClosetKey]);

  const sheetRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open, containerRef: sheetRef, onClose });

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      onClose();
      return true;
    });
  }, [open, onClose]);

  const metrics = useMemo(
    () => (targetGarment ? extractResaleMeasurementRows(targetGarment, lang) : []),
    [targetGarment, lang]
  );
  const condition = useMemo(
    () => computeConditionGrade(targetGarment?.wear_count),
    [targetGarment]
  );

  const ootdItems = useMemo(() => {
    if (outfitGarments.length > 0) return outfitGarments;
    return targetGarment ? [targetGarment] : [];
  }, [outfitGarments, targetGarment]);

  const garmentTags = useMemo(
    () =>
      ootdItems
        .slice(0, 4)
        .map((g) => {
          const name = localizeGarmentName(g.name, lang);
          return g.brand ? `${name} · ${g.brand}` : name;
        }),
    [ootdItems, lang]
  );

  const handleResetGeneratedCopy = () => {
    triggerHaptic('selection');
    setDraftEdited(false);
    setDraftDetailsChanged(false);
    setLeftoverFlags({ purchase: false, care: false });
    setEditableCopy(generated.body);
  };

  const handleDismissLeftoverWarning = () => {
    triggerHaptic('selection');
    setLeftoverFlags({ purchase: false, care: false });
  };

  const handleCopyListing = async () => {
    try {
      await navigator.clipboard.writeText(editableCopy);
      setCopied(true);
      triggerHaptic('medium');
      trackProductEvent('resale_kit_exported', { action: 'copy', platform });
      showToast?.(tx(lang, '판매글을 클립보드에 복사했어요.', 'Copied resale listing to clipboard.'));
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast?.(tx(lang, '복사 권한을 확인해 주세요.', 'Could not copy text.'));
    }
  };

  const handleExportResaleCard = async () => {
    if (!targetGarment || exporting) return;
    setExporting(true);
    try {
      const blob = await renderResaleSpecCardPng(targetGarment, { lang });
      if (!blob) throw new Error('render_failed');
      const mode = await shareOrDownloadCardBlob(blob, `invtry-spec-${targetGarment.id || 'item'}.png`, {
        title: generated.title,
      });
      if (mode === 'cancelled') return;
      triggerHaptic('medium');
      trackProductEvent('resale_kit_exported', { action: mode, platform });
      showToast?.(
        mode === 'shared'
          ? tx(lang, '스펙 카드를 공유했어요.', 'Shared spec card.')
          : tx(lang, '정사각 공식 치수 스펙 카드를 저장했어요.', 'Saved square official size chart card PNG.')
      );
    } catch {
      showToast?.(tx(lang, '스펙 카드를 만들지 못했어요.', 'Could not export spec card.'));
    } finally {
      setExporting(false);
    }
  };

  const handleExportOotdCard = async (preferShare: boolean) => {
    if (exporting) return;
    setExporting(true);
    try {
      const blob = await renderOotdShareCardPng({
        ratio,
        title: outfitTitle || tx(lang, '오늘의 착장', 'TODAY LOOK'),
        weatherLabel: weatherLabel || '',
        showWeather,
        showTags,
        garmentTags,
        snapshotUrl,
        garmentImages: ootdItems.map((g) => String(g.image_url || '')).filter(Boolean),
        lang,
      });
      if (!blob) throw new Error('ootd_render_failed');
      const filename = `invtry-ootd-${ratio === '4:5' ? '4x5' : '9x16'}.png`;
      if (preferShare) {
        const mode = await shareOrDownloadCardBlob(blob, filename, {
          title: outfitTitle || 'iNVTRY OOTD',
          text: garmentTags.join(' · '),
        });
        if (mode === 'cancelled') return;
        trackProductEvent('ootd_card_shared', { ratio, mode });
        showToast?.(
          mode === 'shared'
            ? tx(lang, 'OOTD 공유 카드를 전송했어요.', 'Shared your OOTD card.')
            : tx(lang, 'OOTD 공유 카드를 저장했어요.', 'Saved OOTD card image.')
        );
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        trackProductEvent('ootd_card_shared', { ratio, mode: 'downloaded' });
        showToast?.(tx(lang, 'OOTD 이미지를 저장했어요.', 'Saved OOTD card image.'));
      }
      triggerHaptic('medium');
    } catch {
      showToast?.(tx(lang, 'OOTD 카드를 만들지 못했어요.', 'Could not render OOTD card.'));
    } finally {
      setExporting(false);
    }
  };

  if (!open) return null;

  const modalNode = (
    <div className="resale-kit-backdrop" data-resale-ootd-modal="true" onClick={onClose}>
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="resale-kit-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="resale-kit-header">
          <h2 id={titleId} className="resale-kit-title">
            {tx(lang, '판매 · 공유 카드 만들기', 'Resale & OOTD Card Studio')}
          </h2>
          <button
            type="button"
            className="resale-kit-close"
            aria-label={tx(lang, '닫기', 'Close')}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="resale-kit-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'resale'}
            data-resale-tab="resale"
            className={`resale-kit-tab-btn ${activeTab === 'resale' ? 'is-active' : ''}`}
            onClick={() => {
              triggerHaptic('selection');
              setActiveTab('resale');
            }}
          >
            {tx(lang, '중고 판매 키트', 'Resale Listing Kit')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'donate'}
            data-resale-tab="donate"
            className={`resale-kit-tab-btn ${activeTab === 'donate' ? 'is-active' : ''}`}
            onClick={() => {
              triggerHaptic('selection');
              setActiveTab('donate');
            }}
          >
            {tx(lang, '기부', 'Donate')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ootd'}
            data-resale-tab="ootd"
            className={`resale-kit-tab-btn ${activeTab === 'ootd' ? 'is-active' : ''}`}
            onClick={() => {
              triggerHaptic('selection');
              setActiveTab('ootd');
            }}
          >
            {tx(lang, 'OOTD 공유 카드', 'OOTD Share Card')}
          </button>
        </div>

        {activeTab === 'donate' && (
          <ResaleDonateTab
            garment={targetGarment as unknown as GarmentRecord | null}
            closetGarments={closetGarments}
            outfitGarments={outfitGarments}
            lang={lang}
            showToast={showToast}
            onGarmentsUpdated={onGarmentsUpdated}
          />
        )}

        {activeTab !== 'donate' && (
        <div className="resale-kit-body">
          {activeTab === 'resale' && targetGarment ? (
            <>
              <div className="resale-spec-card" data-resale-spec-card="true">
                <div className="resale-spec-head">
                  <div className="resale-spec-head-left">
                    <span>{getResaleSpecCardHeaderLabel(targetGarment)}</span>
                    {getResaleSpecCardEditedLabel(targetGarment, lang) ? (
                      <span className="resale-spec-edited" data-auth-edited-note="true">
                        {getResaleSpecCardEditedLabel(targetGarment, lang)}
                      </span>
                    ) : null}
                  </div>
                  <span>{formatWearCountHeader(targetGarment.wear_count)}</span>
                </div>
                <div className="resale-spec-stage">
                  {targetGarment.image_url ? (
                    <img
                      src={targetGarment.image_url}
                      alt={localizeGarmentName(targetGarment.name, lang)}
                    />
                  ) : null}
                  <div className="resale-spec-badges">
                    <span className="resale-spec-chip">
                      {[
                        formatResaleFabricLabel(targetGarment.fabric, lang),
                        formatResaleColorLabel(targetGarment.color_name, lang),
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'ARCHIVE'}
                    </span>
                    <span className="resale-spec-chip is-dark">{tx(lang, condition.ko, condition.en)}</span>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <strong style={{ fontSize: '0.96rem' }}>
                    {localizeGarmentName(targetGarment.name, lang)}
                  </strong>
                  {targetGarment.size ? (
                    <span style={{ fontSize: '0.76rem', opacity: 0.72 }}>
                      {tx(lang, `사이즈 ${targetGarment.size}`, `Size ${targetGarment.size}`)}
                    </span>
                  ) : null}
                </div>

                {metrics.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span className="resale-metric-lbl">{tx(lang, '공식 치수', 'Official size chart')}</span>
                    <div className="resale-metrics-grid">
                      {metrics.map((m) => (
                        <div key={m.key} className="resale-metric-cell">
                          <span className="resale-metric-lbl">{m.label}</span>
                          <strong className="resale-metric-val">{m.valueCm}cm</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="resale-platform-row">
                <div className="resale-pill-group">
                  {[
                    { key: 'danggeun', ko: '당근', en: 'Karrot' },
                    { key: 'bunjang', ko: '번개장터', en: 'Bunjang' },
                    { key: 'kream', ko: '크림', en: 'KREAM' },
                  ].map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      data-resale-platform={p.key}
                      className={`resale-pill-btn ${platform === p.key ? 'is-active' : ''}`}
                      onClick={() => setPlatform(p.key as ResalePlatformKey)}
                    >
                      {lang === 'en' ? p.en : p.ko}
                    </button>
                  ))}
                </div>
                {generated.recommendedPrice > 0 ? (
                  <span className="resale-spec-chip is-dark tabular-nums">
                    {tx(
                      lang,
                      `추천가 ${generated.recommendedPrice.toLocaleString('ko-KR')}원`,
                      `Est. ₩${generated.recommendedPrice.toLocaleString('en-US')}`
                    )}
                  </span>
                ) : null}
              </div>

              {((proofBundle && (proofBundle.purchase.hasData || proofBundle.care.hasData || proofBundle.purchase.receiptConflict)) || lifeLoadFailed || draftDetailsChanged || staleReceiptMention) ? (
                <div className="resale-proof-options" data-resale-proof-options="true">
                  {proofBundle && proofBundle.purchase.hasData ? (
                    <label
                      className="resale-proof-option"
                      data-resale-proof-option="purchase"
                    >
                      <input
                        type="checkbox"
                        className="resale-proof-checkbox"
                        checked={includePurchaseProof}
                        onChange={(e) => {
                          const nextChecked = e.target.checked;
                          triggerHaptic('selection');
                          setIncludePurchaseProof(nextChecked);
                          if (nextChecked) {
                            setLeftoverFlags((prev) => ({ ...prev, purchase: false }));
                          } else if (draftEdited) {
                            const purchaseLine = proofBundle?.purchase.bulletLine;
                            if (purchaseLine) {
                              const result = stripGeneratedLinesFromDraft(editableCopy, [
                                purchaseLine,
                              ]);
                              setEditableCopy(result.text);
                              setLeftoverFlags((prev) => ({
                                ...prev,
                                purchase: true,
                              }));
                            }
                          }
                        }}
                      />
                      <span className="resale-proof-copy">
                        <span className="resale-proof-label">
                          {proofBundle.purchase.hasReceipt
                            ? tx(lang, '구매 영수증 정보 포함', 'Include purchase receipt')
                            : tx(lang, '구매 이력 포함', 'Include purchase details')}
                        </span>
                        {proofBundle.purchase.summary ? (
                          <span className="resale-proof-preview tabular-nums">
                            {proofBundle.purchase.summary}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ) : null}

                  {proofBundle && proofBundle.purchase.receiptDateMismatch ? (
                    <p
                      className="resale-proof-preview"
                      role="status"
                      data-resale-receipt-date-mismatch="true"
                      style={{ margin: 0, padding: '0 4px' }}
                    >
                      {tx(
                        lang,
                        '구매일이 영수증 날짜와 달라 영수증 표시를 뺐어요.',
                        'Receipt left out because the purchase date differs from it.'
                      )}
                    </p>
                  ) : null}

                  {proofBundle && proofBundle.purchase.receiptConflict ? (
                    <p
                      className="resale-proof-preview"
                      role="status"
                      data-resale-receipt-conflict="true"
                      style={{ margin: 0, padding: '0 4px' }}
                    >
                      {tx(
                        lang,
                        '영수증 기록끼리 달라 영수증 표시를 뺐어요.',
                        'Receipt left out because its records disagree.'
                      )}
                    </p>
                  ) : null}

                  {draftDetailsChanged ? (
                    <p
                      className="resale-proof-preview"
                      role="status"
                      data-resale-draft-details-changed="true"
                      style={{ margin: 0, padding: '0 4px' }}
                    >
                      {tx(
                        lang,
                        '옷 정보가 바뀌었어요. 직접 고친 글을 확인해 주세요.',
                        "This garment's details changed. Please check your edited text."
                      )}
                    </p>
                  ) : staleReceiptMention ? (
                    <p
                      className="resale-proof-preview"
                      role="status"
                      data-resale-stale-receipt-mention="true"
                      style={{ margin: 0, padding: '0 4px' }}
                    >
                      {tx(
                        lang,
                        '직접 고친 글에 영수증 이야기가 남아 있어요. 확인해 주세요.',
                        'Your edited text still mentions a receipt. Please check it.'
                      )}
                    </p>
                  ) : null}

                  {proofBundle && proofBundle.care.hasData ? (
                    <label
                      className="resale-proof-option"
                      data-resale-proof-option="care"
                    >
                      <input
                        type="checkbox"
                        className="resale-proof-checkbox"
                        checked={includeCareHistory}
                        onChange={(e) => {
                          const nextChecked = e.target.checked;
                          triggerHaptic('selection');
                          setIncludeCareHistory(nextChecked);
                          if (nextChecked) {
                            setLeftoverFlags((prev) => ({ ...prev, care: false }));
                          } else if (draftEdited) {
                            const careLines = proofBundle?.care.bulletLines ?? [];
                            if (careLines.length > 0) {
                              const result = stripGeneratedLinesFromDraft(editableCopy, [
                                ...careLines,
                              ]);
                              setEditableCopy(result.text);
                              setLeftoverFlags((prev) => ({
                                ...prev,
                                care: true,
                              }));
                            }
                          }
                        }}
                      />
                      <span className="resale-proof-copy">
                        <span className="resale-proof-label">
                          {tx(lang, '관리 · 세탁 이력 포함', 'Include care history')}
                        </span>
                        {proofBundle.care.lines.length > 0 ? (
                          <span className="resale-proof-preview tabular-nums">
                            {proofBundle.care.lines.join(' · ')}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ) : null}

                  {lifeLoadFailed ? (
                    <p
                      className="resale-proof-preview"
                      role="status"
                      data-resale-life-error="true"
                      style={{ margin: 0, padding: '0 4px' }}
                    >
                      {effectiveLastWashed?.trim()
                        ? tx(
                            lang,
                            '관리 기록을 불러오지 못해 마지막 세탁만 넣었어요.',
                            'Care records could not be loaded, so only the last wash is included.'
                          )
                        : tx(
                            lang,
                            '관리 기록을 불러오지 못해 판매 글에 넣지 못했어요.',
                            'Care records could not be loaded, so none are included.'
                          )}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {draftEdited ? (
                <div className="resale-draft-notice" data-resale-draft-edited="true">
                  <span className="resale-draft-notice-text">
                    {tx(lang, '직접 수정한 문구를 유지 중이에요.', 'Keeping your edited draft.')}
                  </span>
                  <button
                    type="button"
                    className="resale-draft-reset-btn"
                    data-resale-reset-copy-btn="true"
                    onClick={handleResetGeneratedCopy}
                  >
                    {tx(lang, '자동 문구 다시 넣기', 'Restore auto copy')}
                  </button>
                </div>
              ) : null}

              <textarea
                className="resale-copy-textarea"
                aria-label={tx(lang, '중고 판매글 초안', 'Resale listing draft')}
                value={editableCopy}
                onChange={(e) => {
                  const nextValue = e.target.value;
                  setEditableCopy(nextValue);
                  const isEdited = nextValue !== generated.body;
                  setDraftEdited(isEdited);
                  if (!isEdited) {
                    setLeftoverFlags({ purchase: false, care: false });
                    setDraftDetailsChanged(false);
                  }
                }}
              />
            </>
          ) : (
            <>
              <div
                className={`ootd-preview-frame ${ratio === '4:5' ? 'is-feed' : 'is-story'}`}
                data-ootd-preview-card="true"
              >
                <div className="ootd-preview-top">
                  {showWeather && weatherLabel ? (
                    <span className="ootd-weather-pill">{weatherLabel}</span>
                  ) : (
                    <span />
                  )}
                </div>

                <div className="ootd-preview-visual">
                  {snapshotUrl ? (
                    <img src={snapshotUrl} alt={outfitTitle || 'OOTD'} />
                  ) : (
                    <div className="ootd-collage-grid">
                      {ootdItems.slice(0, 4).map((it, idx) => (
                        <div key={it.id || idx} className="ootd-collage-cell">
                          {it.image_url ? <img src={it.image_url} alt={it.name || ''} /> : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  {showTags && garmentTags.length > 0 ? (
                    <div className="ootd-tags-row">
                      {garmentTags.map((tag, idx) => (
                        <span key={idx} className="ootd-tag-chip">
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="ootd-preview-foot">
                    <span>{outfitTitle || 'TODAY LOOK'}</span>
                    <img
                      className="ootd-preview-logo"
                      {...resolveBrandLogoSources('dark', 'ootd-preview-logo')}
                      alt="iNVTRY"
                      width={1120}
                      height={394}
                    />
                  </div>
                </div>
              </div>
              {snapshotUrl ? (
                <AiPictureNotice lang={lang} className="ootd-ai-picture-notice" />
              ) : null}

              {/* Stitch UI-3 Variant B ratio & chip controls */}
              <div className="resale-platform-row" style={{ justifyContent: 'center' }}>
                <div className="resale-pill-group">
                  <button
                    type="button"
                    data-ootd-ratio="9:16"
                    className={`resale-pill-btn ${ratio === '9:16' ? 'is-active' : ''}`}
                    onClick={() => setRatio('9:16')}
                  >
                    {tx(lang, '9:16 스토리', '9:16 Story')}
                  </button>
                  <button
                    type="button"
                    data-ootd-ratio="4:5"
                    className={`resale-pill-btn ${ratio === '4:5' ? 'is-active' : ''}`}
                    onClick={() => setRatio('4:5')}
                  >
                    {tx(lang, '4:5 피드', '4:5 Feed')}
                  </button>
                  <button
                    type="button"
                    className={`resale-pill-btn ${showWeather ? 'is-active' : ''}`}
                    onClick={() => setShowWeather((v) => !v)}
                  >
                    {tx(lang, '날씨 표시', 'Weather')}
                  </button>
                  <button
                    type="button"
                    className={`resale-pill-btn ${showTags ? 'is-active' : ''}`}
                    onClick={() => setShowTags((v) => !v)}
                  >
                    {tx(lang, '아이템 태그', 'Item Tags')}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
        )}

        {activeTab !== 'donate' && (
        <footer className="resale-kit-footer">
          <p
            className="resale-proof-preview"
            data-resale-export-warning="true"
            style={{ gridColumn: '1 / -1', margin: 0 }}
          >
            {tx(
              lang,
              '저장하거나 공유한 그림은 나중에 회수할 수 없어요. 그림에 공식 치수와 가격이 들어 있는지 확인해 주세요.',
              'A picture you save or share cannot be taken back. Check whether it shows the official size chart and price.'
            )}
          </p>
          {activeTab === 'resale' && leftoverWarning ? (
            <div
              className="resale-draft-notice"
              role="status"
              data-resale-leftover-warning="true"
              style={{ gridColumn: '1 / -1' }}
            >
              <span className="resale-draft-notice-text">
                {tx(
                  lang,
                  '직접 고친 글이라 뺀 정보가 남아 있을 수 있어요. 복사하기 전에 확인해 주세요.',
                  'You edited this text, so the removed details may still be in it. Check before you copy.'
                )}
              </span>
              <button
                type="button"
                className="resale-draft-reset-btn"
                data-resale-leftover-dismiss-btn="true"
                onClick={handleDismissLeftoverWarning}
              >
                {tx(lang, '확인했어요', 'I checked it')}
              </button>
            </div>
          ) : null}
          {activeTab === 'resale' ? (
            <>
              <button
                type="button"
                className="resale-btn-secondary"
                data-resale-export-png-btn="true"
                disabled={exporting || !targetGarment}
                onClick={() => void handleExportResaleCard()}
              >
                <Download size={15} aria-hidden="true" />
                <span>{tx(lang, '스펙 카드 저장', 'Save Spec Card')}</span>
              </button>
              <button
                type="button"
                className="resale-btn-primary"
                data-resale-copy-btn="true"
                disabled={!targetGarment}
                onClick={() => void handleCopyListing()}
              >
                {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                <span>
                  {copied
                    ? tx(lang, '복사 완료', 'Copied')
                    : tx(lang, '판매글 한 번에 복사', 'Copy Listing')}
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="resale-btn-secondary"
                data-ootd-download-btn="true"
                disabled={exporting}
                onClick={() => void handleExportOotdCard(false)}
              >
                <Download size={15} aria-hidden="true" />
                <span>{tx(lang, '이미지 저장', 'Save Image')}</span>
              </button>
              <button
                type="button"
                className="resale-btn-primary"
                data-ootd-share-btn="true"
                disabled={exporting}
                onClick={() => void handleExportOotdCard(true)}
              >
                <Share2 size={15} aria-hidden="true" />
                <span>{tx(lang, '바로 공유하기', 'Share Now')}</span>
              </button>
            </>
          )}
        </footer>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalNode;
  return createPortal(modalNode, document.body);
}
