import { useModalA11y } from '../hooks/useModalA11y.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  Image as ImageIcon,
  MapPin,
  Truck,
  X,
} from 'lucide-react';
import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import {
  CARE_PICKUP_PARTNERS,
  FABRIC_CARE_GUIDES,
  type FabricCareKey,
  SEASONAL_STORAGE_CHECKLIST,
  buildWardrobeCsvExport,
  buildWardrobeJsonBackup,
  formatJsonBackupSuccessMessage,
  loadSeasonalChecklistState,
  renderSeasonalLookbookPngDataUrl,
  resolveFabricCareGuide,
  saveSeasonalChecklistState,
} from '../services/garmentCareAndExport.ts';
import { apiFetch } from '../utils/api.ts';
import { englishGarmentName, localizeApiMessage, tx } from '../utils/i18n.ts';
import { emitStatusCapsule, pushBackHandler, triggerHaptic } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import './WardrobeCareArchiveSheet.css';

export interface WardrobeCareArchiveSheetProps {
  open: boolean;
  initialTab?: 'care' | 'backup';
  onClose: () => void;
  // oxlint-disable-next-line typescript/no-explicit-any
  user?: Record<string, any> | null;
  garments?: Array<Partial<GarmentRecord>>;
  lang?: 'ko' | 'en' | string;
  onOpenCareMap?: () => void;
  showToast?: (message: string) => void;
}

function triggerBrowserDownload(blobOrDataUrl: Blob | string, filename: string) {
  if (typeof document === 'undefined') return;
  const url =
    typeof blobOrDataUrl === 'string'
      ? blobOrDataUrl
      : URL.createObjectURL(blobOrDataUrl);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (typeof blobOrDataUrl !== 'string') {
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}

/**
 * Stitch UI-8 Variant B: 2-Tab Wardrobe Care & Archive Hub Sheet
 * - Tab 1 ("의류 케어"): Seasonal storage checklist + fabric care guide + closet fabric tags + pickup links + Nearby Care Map CTA
 * - Tab 2 ("데이터 백업"): Portable JSON backup (via GET /api/account/export or local snapshot), UTF-8 CSV, and Seasonal Lookbook PNG
 */
export default function WardrobeCareArchiveSheet({
  open,
  initialTab = 'care',
  onClose,
  user = null,
  garments = [],
  lang = 'ko',
  onOpenCareMap,
  showToast,
}: WardrobeCareArchiveSheetProps) {
  const [activeTab, setActiveTab] = useState<'care' | 'backup'>(initialTab);
  const [selectedFabric, setSelectedFabric] = useState<FabricCareKey>('wool');
  const [checklist, setChecklist] = useState<Record<string, boolean>>(() =>
    loadSeasonalChecklistState()
  );
  const [exportingKind, setExportingKind] = useState<'json' | 'csv' | 'lookbook' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setExportError(null);
    setExportNotice(null);
  }, [open, initialTab]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open, containerRef: dialogRef, onClose });

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      onClose();
      return true;
    });
  }, [open, onClose]);

  const completedChecklistCount = useMemo(
    () => SEASONAL_STORAGE_CHECKLIST.filter((item) => Boolean(checklist[item.id])).length,
    [checklist]
  );

  const activeCareGuide = useMemo(
    () => FABRIC_CARE_GUIDES.find((g) => g.key === selectedFabric) || FABRIC_CARE_GUIDES[0],
    [selectedFabric]
  );

  const closetItemsForFabric = useMemo(
    () =>
      garments
        .filter((g) => resolveFabricCareGuide(g.fabric || g.name, g.category).key === selectedFabric)
        .slice(0, 4),
    [garments, selectedFabric]
  );

  if (!open) return null;

  const toggleChecklistItem = (id: string) => {
    triggerHaptic('selection');
    setChecklist((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveSeasonalChecklistState(next);
      return next;
    });
  };

  const handleExportJson = async () => {
    if (exportingKind) return;
    setExportingKind('json');
    setExportError(null);
    setExportNotice(null);
    triggerHaptic('selection');
    try {
      const isSampleAccount = !user?.id || Boolean(user?.isSampleDemo);
      // oxlint-disable-next-line typescript/no-explicit-any
      let payload: Record<string, any> | null = null;
      // oxlint-disable-next-line typescript/no-explicit-any
      let messagePayload: Record<string, any> | null = null;
      let failureMessage: string | null = null;
      if (!isSampleAccount) {
        try {
          const res = await apiFetch<{
            ok?: boolean;
            backup?: Record<string, unknown>;
            unknownOwnerGarmentsNotIncluded?: unknown;
            offlineQueued?: boolean;
            _fromOfflineCache?: boolean;
          }>('/account/export', { timeoutMs: 10000 });
          // An answer kept from an earlier export is not a backup of today.
          if (res?.backup && !res.offlineQueued && !res._fromOfflineCache) {
            const summaryObj =
              res.backup.summary && typeof res.backup.summary === 'object'
                ? (res.backup.summary as Record<string, unknown>)
                : null;
            const hasTopLevelUnknown =
              res.unknownOwnerGarmentsNotIncluded !== undefined &&
              res.backup.unknownOwnerGarmentsNotIncluded === undefined &&
              summaryObj?.unknownOwnerGarmentsNotIncluded === undefined;
            payload = hasTopLevelUnknown
              ? {
                  ...res.backup,
                  unknownOwnerGarmentsNotIncluded: res.unknownOwnerGarmentsNotIncluded,
                }
              : res.backup;
            messagePayload = payload;
          }
        } catch (err: unknown) {
          payload = null;
          const status = Number((err as { status?: number })?.status || 0);
          const isUnavailable =
            status === 0 || Boolean((err as { isBackendUnavailable?: boolean })?.isBackendUnavailable);
          if (!isUnavailable) {
            const localized = localizeApiMessage((err as { message?: string })?.message, lang);
            if (localized) failureMessage = localized;
          }
        }
        if (!payload) {
          const msg =
            failureMessage ||
            tx(
              lang,
              '전체 백업을 받지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.',
              "Couldn't get the full backup. Check your connection and try again."
            );
          triggerHaptic('warning');
          setExportError(msg);
          emitStatusCapsule(msg);
          showToast?.(msg);
          return;
        }
      } else {
        payload = buildWardrobeJsonBackup({
          user,
          garments,
          notIncluded: ['outfits', 'wearLogs', 'packingLists', 'archivedGarments'],
        });
        messagePayload = payload;
      }
      const dateStamp = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      triggerBrowserDownload(blob, `invtry-wardrobe-backup-${dateStamp}.json`);
      trackProductEvent('wardrobe_data_exported', { format: 'json' });
      const { message: msg, isPartial } = formatJsonBackupSuccessMessage(messagePayload, {
        isSampleAccount,
        lang,
      });
      if (isPartial) {
        setExportNotice(msg);
      }
      emitStatusCapsule(msg);
      showToast?.(msg);
    } finally {
      setExportingKind(null);
    }
  };

  const handleExportCsv = () => {
    if (exportingKind) return;
    setExportingKind('csv');
    triggerHaptic('selection');
    try {
      const csv = buildWardrobeCsvExport(garments, lang);
      const dateStamp = new Date().toISOString().slice(0, 10);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      triggerBrowserDownload(blob, `invtry-wardrobe-${dateStamp}.csv`);
      trackProductEvent('wardrobe_data_exported', { format: 'csv' });
      const msg = tx(
        lang,
        '지금 보는 옷장 목록 표(CSV)를 저장했어요',
        'Saved current closet list (CSV)'
      );
      emitStatusCapsule(msg);
      showToast?.(msg);
    } finally {
      setExportingKind(null);
    }
  };

  const handleExportLookbook = () => {
    if (exportingKind) return;
    setExportingKind('lookbook');
    triggerHaptic('selection');
    try {
      const dataUrl = renderSeasonalLookbookPngDataUrl({
        garments,
        userDisplayName: user?.displayName || '',
        lang,
      });
      if (dataUrl) {
        const dateStamp = new Date().toISOString().slice(0, 10);
        triggerBrowserDownload(dataUrl, `invtry-seasonal-lookbook-${dateStamp}.png`);
        trackProductEvent('wardrobe_data_exported', { format: 'lookbook_png' });
        const msg = tx(
          lang,
          '지금 보는 옷장의 시즌 룩북 카드를 저장했어요',
          'Saved current closet seasonal lookbook card'
        );
        emitStatusCapsule(msg);
        showToast?.(msg);
      }
    } finally {
      setExportingKind(null);
    }
  };

  const sheet = (
    <div
      className="care-archive-backdrop"
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={tx(lang, '의류 케어 · 내 옷장 백업', 'Wardrobe Care & Backup')}
      data-care-archive-sheet="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="care-archive-panel">
        <header className="care-archive-head">
          <div className="care-archive-head-row">
            <div>
              <h2 className="care-archive-title">
                {tx(lang, '케어 · 아카이브', 'Care & Archive')}
              </h2>
              <p className="care-archive-sub">
                {tx(
                  lang,
                  '옷을 오래 입는 관리 방법과 내 데이터 백업을 한곳에 모았어요.',
                  'Fabric care guides, storage checklist, and portable wardrobe backups.'
                )}
              </p>
            </div>
            <button
              type="button"
              className="care-archive-close"
              aria-label={tx(lang, '닫기', 'Close')}
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="care-archive-segmented" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'care'}
              data-care-archive-tab="care"
              className={`care-archive-seg-btn ${activeTab === 'care' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setActiveTab('care');
              }}
            >
              {tx(lang, '의류 케어', 'Wardrobe Care')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'backup'}
              data-care-archive-tab="backup"
              className={`care-archive-seg-btn ${activeTab === 'backup' ? 'is-active' : ''}`}
              onClick={() => {
                triggerHaptic('selection');
                setActiveTab('backup');
              }}
            >
              {tx(lang, '데이터 백업', 'Data Backup')}
            </button>
          </div>
        </header>

        <div className="care-archive-body">
          {activeTab === 'care' ? (
            <>
              <div className="care-card" data-seasonal-checklist-card="true">
                <div className="care-card-head">
                  <span className="care-card-title">
                    {tx(lang, '환절기 보관 체크리스트', 'Seasonal Storage Checklist')}
                  </span>
                  <span className="care-progress-pill" data-seasonal-checklist-progress="true">
                    {completedChecklistCount}/{SEASONAL_STORAGE_CHECKLIST.length}{' '}
                    {tx(lang, '완료', 'done')}
                  </span>
                </div>
                {SEASONAL_STORAGE_CHECKLIST.map((item) => {
                  const done = Boolean(checklist[item.id]);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`care-check-row ${done ? 'is-done' : ''}`}
                      data-seasonal-check-id={item.id}
                      aria-pressed={done}
                      onClick={() => toggleChecklistItem(item.id)}
                    >
                      <span className="care-check-circle" aria-hidden="true">
                        {done ? <Check size={12} /> : null}
                      </span>
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <span
                          style={{
                            display: 'block',
                            fontSize: 13,
                            fontWeight: 660,
                            wordBreak: 'keep-all',
                          }}
                        >
                          {lang === 'en' ? item.titleEn : item.titleKo}
                        </span>
                        <span
                          style={{
                            display: 'block',
                            marginTop: 2,
                            fontSize: 11.5,
                            opacity: 0.72,
                            lineHeight: 1.45,
                            wordBreak: 'keep-all',
                          }}
                        >
                          {lang === 'en' ? item.descEn : item.descKo}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="care-card" data-fabric-care-guide-card="true">
                <div className="care-card-head">
                  <span className="care-card-title">
                    {tx(lang, '소재별 세탁 · 보관 가이드', 'Fabric Care Guide')}
                  </span>
                </div>
                <div className="care-fabric-pills">
                  {FABRIC_CARE_GUIDES.map((guide) => (
                    <button
                      key={guide.key}
                      type="button"
                      data-fabric-pill={guide.key}
                      className={`care-fabric-pill ${selectedFabric === guide.key ? 'is-active' : ''}`}
                      onClick={() => {
                        triggerHaptic('selection');
                        setSelectedFabric(guide.key);
                      }}
                    >
                      {lang === 'en' ? guide.labelEn : guide.labelKo}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: 13, fontWeight: 680, wordBreak: 'keep-all' }}>
                  {lang === 'en' ? activeCareGuide.shortTagEn : activeCareGuide.shortTagKo}
                </div>
                <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.52, opacity: 0.86, wordBreak: 'keep-all' }}>
                  {lang === 'en' ? activeCareGuide.washSummaryEn : activeCareGuide.washSummaryKo}
                </p>
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, opacity: 0.72, wordBreak: 'keep-all' }}>
                  {lang === 'en' ? activeCareGuide.storageTipEn : activeCareGuide.storageTipKo}
                </p>
                {closetItemsForFabric.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                    {closetItemsForFabric.map((g, idx) => (
                      <span
                        key={`${g.id ?? g.name}-${idx}`}
                        style={{
                          fontSize: 11.5,
                          padding: '4px 9px',
                          borderRadius: 999,
                          background: 'rgba(128,128,128,0.12)',
                          fontWeight: 600,
                        }}
                      >
                        {/* 영어 화면에서는 의류 이름을 영어로 표시합니다. */}
                        {lang === 'en' ? englishGarmentName(g) : g.name}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="care-card" data-pickup-partners-card="true">
                <div className="care-card-head">
                  <span className="care-card-title">
                    <Truck size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
                    {tx(lang, '비대면 방문수거 연결', 'Doorstep Laundry Pickup')}
                  </span>
                </div>
                <div className="care-pickup-row">
                  {CARE_PICKUP_PARTNERS.map((partner) => (
                    <a
                      key={partner.id}
                      href={partner.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="care-pickup-link"
                      data-pickup-partner={partner.id}
                      onClick={() => {
                        trackProductEvent('care_pickup_clicked', { partner: partner.id });
                      }}
                    >
                      <span>
                        <strong style={{ display: 'block', fontSize: 13 }}>
                          {lang === 'en' ? partner.nameEn : partner.nameKo}
                        </strong>
                        <span style={{ display: 'block', fontSize: 11.5, opacity: 0.7 }}>
                          {lang === 'en' ? partner.descEn : partner.descKo}
                        </span>
                      </span>
                      <ExternalLink size={14} aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="care-card" data-wardrobe-backup-panel="true">
              <div className="care-card-head">
                <span className="care-card-title">
                  {tx(lang, '내 옷장 데이터 백업 · 룩북', 'Wardrobe Backup & Lookbook')}
                </span>
                <span className="care-progress-pill">
                  {tx(lang, `지금 보는 옷장 · ${garments.length}벌`, `Current closet · ${garments.length} items`)}
                </span>
              </div>

              <button
                type="button"
                className="care-export-row"
                data-export-btn="json"
                disabled={Boolean(exportingKind)}
                onClick={() => void handleExportJson()}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <FileJson size={18} aria-hidden="true" />
                  <span>
                    <strong style={{ display: 'block', fontSize: 13.5 }}>
                      {tx(lang, '전체 데이터 백업 (JSON)', 'Full Data Backup (JSON)')}
                    </strong>
                    <span style={{ display: 'block', fontSize: 11.5, opacity: 0.7, wordBreak: 'keep-all' }}>
                      {tx(
                        lang,
                        '보유 의류, 코디, 착용 기록을 원본 구조 그대로 기기에 저장해요.',
                        'Download garments, outfits, and wear logs in portable JSON.'
                      )}
                    </span>
                  </span>
                </span>
                <Download size={16} aria-hidden="true" />
              </button>

              {exportError ? (
                <div
                  role="alert"
                  data-export-error="true"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'rgba(220, 38, 38, 0.08)',
                  }}
                >
                  <span style={{ fontSize: 12, lineHeight: 1.45, color: '#dc2626', wordBreak: 'keep-all' }}>
                    {exportError}
                  </span>
                  <button
                    type="button"
                    data-export-retry-btn="true"
                    disabled={Boolean(exportingKind)}
                    onClick={() => void handleExportJson()}
                    style={{
                      flexShrink: 0,
                      padding: '6px 10px',
                      borderRadius: 8,
                      border: '1px solid rgba(220, 38, 38, 0.35)',
                      background: 'transparent',
                      color: '#dc2626',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {tx(lang, '다시 시도', 'Retry')}
                  </button>
                </div>
              ) : null}

              {exportNotice ? (
                <p
                  data-export-notice="true"
                  style={{ margin: 0, fontSize: 12, lineHeight: 1.45, opacity: 0.85, wordBreak: 'keep-all' }}
                >
                  {exportNotice}
                </p>
              ) : null}

              <button
                type="button"
                className="care-export-row"
                data-export-btn="csv"
                disabled={Boolean(exportingKind)}
                onClick={handleExportCsv}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <FileSpreadsheet size={18} aria-hidden="true" />
                  <span>
                    <strong style={{ display: 'block', fontSize: 13.5 }}>
                      {tx(lang, '지금 보는 옷장 목록 표 (CSV)', 'Current Closet Spreadsheet (CSV)')}
                    </strong>
                    <span style={{ display: 'block', fontSize: 11.5, opacity: 0.7, wordBreak: 'keep-all' }}>
                      {tx(
                        lang,
                        '브랜드, 구매가, 착용 횟수, 1회 착용비를 엑셀·넘버스에서 열어보세요.',
                        'Open brand, price, wears, and cost-per-wear in Excel or Numbers.'
                      )}
                    </span>
                  </span>
                </span>
                <Download size={16} aria-hidden="true" />
              </button>

              <button
                type="button"
                className="care-export-row"
                data-export-btn="lookbook"
                disabled={Boolean(exportingKind)}
                onClick={handleExportLookbook}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <ImageIcon size={18} aria-hidden="true" />
                  <span>
                    <strong style={{ display: 'block', fontSize: 13.5 }}>
                      {tx(lang, '지금 보는 옷장 시즌 룩북 카드 (PNG)', 'Current Closet Seasonal Lookbook Card (PNG)')}
                    </strong>
                    <span style={{ display: 'block', fontSize: 11.5, opacity: 0.7, wordBreak: 'keep-all' }}>
                      {tx(
                        lang,
                        '가장 자주 입은 핵심 아이템 요약을 한 장의 이미지로 보관해요.',
                        'Save a clean summary card of your top-worn seasonal pieces.'
                      )}
                    </span>
                  </span>
                </span>
                <Download size={16} aria-hidden="true" />
              </button>

              <p style={{ margin: '4px 0 0', fontSize: 11.5, lineHeight: 1.5, opacity: 0.7, wordBreak: 'keep-all' }}>
                {tx(
                  lang,
                  '모든 옷장 데이터는 언제든 내 기기에 안전하게 보관하거나 계정 설정에서 지울 수 있어요.',
                  'Keep a local copy of your wardrobe anytime, or delete everything from Account Settings.'
                )}
              </p>
            </div>
          )}
        </div>

        {activeTab === 'care' && onOpenCareMap ? (
          <footer className="care-archive-foot">
            <button
              type="button"
              className="care-primary-cta"
              data-care-open-map-btn="true"
              onClick={() => {
                triggerHaptic('selection');
                onClose();
                onOpenCareMap();
              }}
            >
              <MapPin size={15} aria-hidden="true" />
              <span>{tx(lang, '주변 세탁 · 수선 지도 열기', 'Open Nearby Care & Tailors Map')}</span>
            </button>
          </footer>
        ) : null}
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(sheet, document.body) : sheet;
}
