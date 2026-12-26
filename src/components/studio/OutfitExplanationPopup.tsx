import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, RotateCcw, Sparkles, X } from 'lucide-react';
import A2uiSurfaceRenderer, {
  type AuthorizedGarmentLookup,
} from '../../a2ui/A2uiSurfaceRenderer.tsx';
import { canInvokeAtelierFunction, isSafeSwapSlotKey } from '../../a2ui/a2uiCatalogSpec.ts';
import type { A2uiActionEvent } from '../../a2ui/AtelierCatalog.tsx';
import type { GarmentRecord } from '../../contracts/carbonDesignContract.ts';
import {
  buildOutfitNotesA2uiMessages,
  buildStudioSwapSuggestions,
} from '../../services/a2uiDecisionSurfaces.ts';
import '../../styles/a2uiEditorialDecision.css';
import './OutfitExplanationPopup.css';

export interface OutfitExplanationHighlight {
  key: string;
  ko: string;
  en: string;
}

export interface OutfitExplanationItemReason {
  slotKey: string;
  slotLabelKo: string;
  slotLabelEn: string;
  garmentId: number;
  name: string;
  nameEn: string;
  imageUrl: string;
  colorName: string;
  colorHex: string;
  brand: string;
  isUserPicked: boolean;
  reasonKo: string;
  reasonEn: string;
}

export interface OutfitExplanationData {
  lookNumber: number;
  slotNumber: number;
  slotTagKo: string;
  slotTagEn: string;
  styleKey: string;
  styleLabelKo: string;
  styleLabelEn: string;
  title: string;
  isCustomEdited: boolean;
  aiSkippedReason?: string | null;
  overallSummaryKo: string;
  overallSummaryEn: string;
  highlights: OutfitExplanationHighlight[];
  itemReasons: OutfitExplanationItemReason[];
}

export interface OutfitExplanationWeatherContext {
  reading?: string;
  avgTemp?: number;
  isRainy?: boolean;
  isRaining?: boolean;
  precipProb?: number | null;
}

interface OutfitExplanationPopupProps {
  open: boolean;
  data: OutfitExplanationData | null;
  garments?: GarmentRecord[];
  weather?: OutfitExplanationWeatherContext | null;
  lang?: 'ko' | 'en';
  onClose: () => void;
  onRestoreOriginal?: () => void;
  onSwapSlotGarment?: (slotKey: string, replacement: GarmentRecord) => void;
}

export default function OutfitExplanationPopup({
  open,
  data,
  garments = [],
  weather = null,
  lang = 'ko',
  onClose,
  onRestoreOriginal,
  onSwapSlotGarment,
}: OutfitExplanationPopupProps) {
  const isEn = lang === 'en';
  const [swapAccordionOpen, setSwapAccordionOpen] = useState(true);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const garmentById = useMemo(() => {
    const map = new Map<number, GarmentRecord>();
    for (const g of garments) {
      const id = Number(g.id);
      if (Number.isSafeInteger(id) && id > 0) map.set(id, g);
    }
    return map;
  }, [garments]);

  const authorizedGarmentMap = useMemo(() => {
    const map = new Map<number, AuthorizedGarmentLookup>();
    for (const [id, g] of garmentById.entries()) {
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
  }, [garmentById]);

  const swapSuggestions = useMemo(() => {
    if (!data || garments.length === 0) return [];
    return buildStudioSwapSuggestions({ data, garments, weather });
  }, [data, garments, weather]);

  const notesSurfaceMessages = useMemo(() => {
    if (!data) return [];
    return buildOutfitNotesA2uiMessages({
      data,
      suggestions: swapSuggestions,
      lang: isEn ? 'en' : 'ko',
    });
  }, [data, swapSuggestions, isEn]);

  if (!open || !data) return null;

  const overallSummary = isEn ? data.overallSummaryEn : data.overallSummaryKo;
  const styleLabel = isEn ? data.styleLabelEn : data.styleLabelKo;
  const slotTag = isEn ? data.slotTagEn : data.slotTagKo;

  const handleSurfaceAction = (event: A2uiActionEvent) => {
    const gate = canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated));
    if (!gate.ok) return;
    if (event.name === 'swapOutfitSlot' && onSwapSlotGarment) {
      const slotKey = String(event.payload?.slotKey || '');
      if (!isSafeSwapSlotKey(slotKey)) return;
      const replacementId = Number(event.payload?.replacementGarmentId || 0);
      const replacement = garmentById.get(replacementId);
      if (replacement) {
        onSwapSlotGarment(slotKey, replacement);
      }
    }
  };

  const modalNode = (
    <div
      className="outfit-explain-backdrop"
      data-outfit-explanation-backdrop="true"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="outfit-explain-dialog"
        data-outfit-explanation-popup="true"
        data-custom-edited={data.isCustomEdited ? 'true' : 'false'}
        data-ai-skipped-reason={data.aiSkippedReason || undefined}
        role="dialog"
        aria-modal="true"
        aria-label={isEn ? 'Outfit Styling Notes' : '코디 선정 이유'}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="outfit-explain-drag-handle" aria-hidden="true" />
        <div className="outfit-explain-header">
          <div className="outfit-explain-title-group">
            <span className="editorial-kicker">STYLING NOTES BRIEF</span>
            <div className="outfit-explain-kicker-row tabular-nums">
              <span className="outfit-explain-kicker">
                {isEn
                  ? `Look ${data.lookNumber} · Option ${data.slotNumber}`
                  : `Look ${data.lookNumber} · ${data.slotNumber}번 ${slotTag}`}
              </span>
              <span className="outfit-explain-style-pill">{styleLabel}</span>
              {data.isCustomEdited && (
                <span
                  className="outfit-explain-edited-pill"
                  data-outfit-explanation-edited-badge="true"
                >
                  {isEn ? 'Edited' : '직접 편집'}
                </span>
              )}
            </div>
            <h3 className="outfit-explain-title editorial-headline">{data.title}</h3>
          </div>

          <button
            type="button"
            className="outfit-explain-close-btn editorial-close-circle"
            data-outfit-explanation-close="true"
            aria-label={isEn ? 'Close outfit notes' : '코디 해설 닫기'}
            title={isEn ? 'Close' : '닫기'}
            onClick={onClose}
          >
            <X size={16} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        {data.isCustomEdited && onRestoreOriginal && (
          <div className="outfit-explain-restore-banner" data-outfit-explanation-restore-banner="true">
            <span className="outfit-explain-restore-copy">
              {isEn
                ? `Edited from Look ${data.lookNumber}, Option ${data.slotNumber}.`
                : `Look ${data.lookNumber}의 ${data.slotNumber}번 추천을 바탕으로 직접 편집했어요.`}
            </span>
            <button
              type="button"
              className="outfit-explain-restore-btn"
              data-outfit-explanation-restore="true"
              onClick={onRestoreOriginal}
            >
              <RotateCcw size={12} strokeWidth={2.2} aria-hidden="true" />
              <span>
                {isEn ? `Restore #${data.slotNumber}` : `원래 ${data.slotNumber}번으로 되돌리기`}
              </span>
            </button>
          </div>
        )}

        <div className="outfit-explain-scroll-body">
          <section className="outfit-explain-section" aria-label={isEn ? 'Why this look' : '전체 코디 이유'}>
            <div className="outfit-explain-section-head">
              {!data.aiSkippedReason && (
                <Sparkles size={13} strokeWidth={2.1} aria-hidden="true" />
              )}
              <span>{isEn ? 'Why this look works today' : '전체 코디를 이렇게 고른 이유'}</span>
            </div>

            {data.highlights.length > 0 && (
              <div className="outfit-explain-highlights tabular-nums">
                {data.highlights.map((chip) => (
                  <span key={chip.key} className="outfit-explain-highlight-chip">
                    {isEn ? chip.en : chip.ko}
                  </span>
                ))}
              </div>
            )}

            <p className="outfit-explain-overall-text" data-outfit-explanation-overall="true">
              {overallSummary}
            </p>
          </section>

          {/* Variant B Collapsible 1-Tap Swap & Styling Check Accordion (A2UI 1.0, ₩0 LLM cost) */}
          <div className="editorial-accordion-stack" data-outfit-explanation-swap-accordion="true">
            <div className="editorial-accordion-item">
              <button
                type="button"
                className="editorial-accordion-trigger"
                aria-expanded={swapAccordionOpen}
                onClick={() => setSwapAccordionOpen((prev) => !prev)}
              >
                <span className="editorial-accordion-title">
                  {isEn
                    ? `1-Tap Swap & Check Proposals (${swapSuggestions.length})`
                    : `코디 1탭 교체 & 체크 제안 (${swapSuggestions.length})`}
                </span>
                {swapAccordionOpen ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
              </button>
              {swapAccordionOpen ? (
                <div className="editorial-accordion-body">
                  <A2uiSurfaceRenderer
                    messages={notesSurfaceMessages}
                    garmentMap={authorizedGarmentMap}
                    lang={isEn ? 'en' : 'ko'}
                    onAction={handleSurfaceAction}
                  />
                </div>
              ) : null}
            </div>
          </div>

          <section
            className="outfit-explain-section"
            aria-label={isEn ? 'Item-by-item breakdown' : '아이템별 선정 이유'}
          >
            <div className="outfit-explain-section-head tabular-nums">
              <span>
                {isEn
                  ? `Why each piece was chosen (${data.itemReasons.length})`
                  : `아이템별 선정 이유 (${data.itemReasons.length})`}
              </span>
            </div>

            <ul className="outfit-explain-item-list" data-outfit-explanation-items="true">
              {data.itemReasons.map((item) => (
                <li
                  key={`${item.slotKey}-${item.garmentId}`}
                  className="outfit-explain-item-card"
                  data-outfit-explanation-item={item.slotKey}
                  data-user-picked={item.isUserPicked ? 'true' : 'false'}
                >
                  <div className="outfit-explain-item-thumb" aria-hidden="true">
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt="" loading="lazy" />
                    ) : (
                      <span
                        className="outfit-explain-item-swatch"
                        style={{ backgroundColor: item.colorHex || '#888888' }}
                      />
                    )}
                  </div>
                  <div className="outfit-explain-item-copy">
                    <div className="outfit-explain-item-meta">
                      <span className="outfit-explain-slot-badge">
                        {isEn ? item.slotLabelEn : item.slotLabelKo}
                      </span>
                      {item.isUserPicked && (
                        <span className="outfit-explain-user-pick-badge">
                          {isEn ? 'Your Pick' : '직접 선택'}
                        </span>
                      )}
                      {item.colorName && !isEn && (
                        <span className="outfit-explain-color-meta">{item.colorName}</span>
                      )}
                    </div>
                    <strong className="outfit-explain-item-name">
                      {isEn ? item.nameEn || item.name : item.name}
                    </strong>
                    <p className="outfit-explain-item-reason">
                      {isEn ? item.reasonEn : item.reasonKo}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}
