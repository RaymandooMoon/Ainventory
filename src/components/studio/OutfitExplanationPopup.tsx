import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, Sparkles, X } from 'lucide-react';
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
  overallSummaryKo: string;
  overallSummaryEn: string;
  highlights: OutfitExplanationHighlight[];
  itemReasons: OutfitExplanationItemReason[];
}

interface OutfitExplanationPopupProps {
  open: boolean;
  data: OutfitExplanationData | null;
  lang?: 'ko' | 'en';
  onClose: () => void;
  onRestoreOriginal?: () => void;
}

export default function OutfitExplanationPopup({
  open,
  data,
  lang = 'ko',
  onClose,
  onRestoreOriginal,
}: OutfitExplanationPopupProps) {
  const isEn = lang === 'en';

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

  if (!open || !data) return null;

  const overallSummary = isEn ? data.overallSummaryEn : data.overallSummaryKo;
  const styleLabel = isEn ? data.styleLabelEn : data.styleLabelKo;
  const slotTag = isEn ? data.slotTagEn : data.slotTagKo;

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
        role="dialog"
        aria-modal="true"
        aria-label={isEn ? 'Outfit Styling Notes' : '코디 선정 이유'}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="outfit-explain-header">
          <div className="outfit-explain-title-group">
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
            <h3 className="outfit-explain-title">{data.title}</h3>
          </div>

          <button
            type="button"
            className="outfit-explain-close-btn"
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
              <Sparkles size={13} strokeWidth={2.1} aria-hidden="true" />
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
