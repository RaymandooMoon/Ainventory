import { useMemo, useRef, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import {
  STARTER_STYLE_PRESETS,
  getStarterStyleMeta,
  selectStarterCapsule6,
} from '../../shared/onboardingStarterCapsule.js';
import { type StarterStyleKey, formatStarterSlotLabel } from '../../services/onboardingService.ts';
import { tx } from '../../utils/i18n.ts';
import { useModalA11y } from '../../hooks/useModalA11y.ts';
import { triggerHaptic, withPublicBaseUrl } from '../../utils/nativeBridge.ts';

interface StarterStylePickerModalProps {
  selectedStyle: StarterStyleKey;
  personalColor: string;
  gender: 'male' | 'female';
  ageGroup: string;
  heightCm?: number;
  weightKg?: number;
  bodyShape?: string;
  theme?: 'light' | 'dark' | string;
  lang?: string;
  confirmLabelMode?: 'select' | 'continue';
  submitting?: boolean;
  onConfirm: (style: StarterStyleKey) => void;
  onClose: () => void;
}

export default function StarterStylePickerModal({
  selectedStyle,
  personalColor,
  gender,
  ageGroup,
  heightCm,
  weightKg,
  bodyShape,
  theme = 'dark',
  lang = 'ko',
  confirmLabelMode = 'select',
  submitting = false,
  onConfirm,
  onClose,
}: StarterStylePickerModalProps) {
  const [draftStyle, setDraftStyle] = useState<StarterStyleKey>(selectedStyle);
  const isEn = lang === 'en';
  const effectiveTheme = theme === 'light' ? 'light' : 'dark';

  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open: true, containerRef: dialogRef, onClose, closeDisabled: submitting });

  const activePreset = useMemo(() => getStarterStyleMeta(draftStyle), [draftStyle]);

  const previewItems = useMemo(
    () =>
      selectStarterCapsule6({
        style: draftStyle,
        personalColor,
        gender,
        ageGroup,
        heightCm,
        weightKg,
        bodyShape,
      }),
    [draftStyle, personalColor, gender, ageGroup, heightCm, weightKg, bodyShape]
  );

  const activeStyleName = isEn ? activePreset.en : activePreset.ko;
  const ctaLabel = submitting
    ? tx(lang, '기본 옷 담는 중...', 'Adding starter wardrobe...')
    : confirmLabelMode === 'continue'
      ? tx(lang, `${activePreset.ko} 6벌 담고 계속`, `Add ${activePreset.en} (6) & Continue`)
      : tx(lang, `${activePreset.ko} 6벌로 선택하기`, `Select ${activePreset.en} (6 Pieces)`);

  return (
    <div
      ref={dialogRef}
      className="ob-style-modal-backdrop"
      data-theme={effectiveTheme}
      data-starter-style-picker="true"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ob-style-picker-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="ob-style-modal-sheet">
        <div className="ob-style-modal-head">
          <div className="ob-style-modal-head-copy">
            <span className="ob-kicker">
              {tx(lang, 'STEP 03 · 기본 옷 스타일', 'STEP 03 · STARTER STYLE')}
            </span>
            <h3 id="ob-style-picker-title" className="ob-style-modal-title">
              {tx(lang, '어떤 스타일의 기본 옷을 담아드릴까요?', 'Choose Your Starter Style')}
            </h3>
            <p className="ob-subtitle ob-style-modal-sub">
              {tx(
                lang,
                '고른 스타일에 맞는 스튜디오 기본 옷 6벌을 채워 드려요.',
                'Add 6 studio-grade starter garments matched to your style.'
              )}
            </p>
          </div>
          <button
            type="button"
            className="ob-style-close-btn"
            aria-label={tx(lang, '닫기', 'Close')}
            disabled={submitting}
            onClick={() => {
              triggerHaptic('selection');
              onClose();
            }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="ob-style-modal-body">
          {/* Approved Variant A: 2x3 Editorial Style Card Grid */}
          <div
            className="ob-style-card-grid"
            role="radiogroup"
            aria-label={tx(lang, '기본 옷 스타일 선택', 'Starter wardrobe style')}
          >
            {STARTER_STYLE_PRESETS.map((preset) => {
              const isSelected = preset.key === draftStyle;
              return (
                <button
                  key={preset.key}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-starter-style={preset.key}
                  className={`ob-style-card ${isSelected ? 'is-selected' : ''}`}
                  disabled={submitting}
                  onClick={() => {
                    triggerHaptic('selection');
                    setDraftStyle(preset.key as StarterStyleKey);
                  }}
                >
                  <div className="ob-style-card-top">
                    <span className="ob-style-card-name">
                      {isEn ? preset.en : preset.ko}
                    </span>
                    <span className={`ob-style-check ${isSelected ? 'is-checked' : ''}`}>
                      {isSelected && <Check size={11} strokeWidth={3} />}
                    </span>
                  </div>
                  <span className="ob-style-card-short">
                    {isEn ? preset.shortEn : preset.shortKo}
                  </span>
                  <div className="ob-style-swatch-row" aria-hidden="true">
                    {preset.swatches.map((hex) => (
                      <span
                        key={`${preset.key}-${hex}`}
                        className="ob-style-swatch"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Live 6-Piece High-Resolution Preview Dock */}
          <div className="ob-style-dock" aria-live="polite">
            <div className="ob-style-dock-head">
              <span className="ob-style-dock-title">
                {tx(lang, `${activeStyleName} 6벌 미리보기`, `${activeStyleName} Preview`)}
              </span>
              <span className="ob-style-dock-ratio">
                {tx(lang, '아우터 1 · 상의 2 · 하의 2 · 신발 1', '1 Outer · 2 Tops · 2 Bottoms · 1 Shoes')}
              </span>
            </div>
            <p className="ob-style-dock-desc">
              {isEn ? activePreset.descEn : activePreset.descKo}
            </p>
            <div className="ob-style-dock-grid">
              {previewItems.map((item) => {
                const itemName = isEn ? item.name_en : item.name;
                return (
                  <div
                    key={`${draftStyle}-${item.key}`}
                    className="ob-style-dock-tile"
                    title={itemName}
                  >
                    <div className="ob-style-dock-thumb">
                      <img
                        src={withPublicBaseUrl(item.image_url)}
                        alt={itemName}
                        loading="eager"
                        decoding="async"
                      />
                    </div>
                    <span className="ob-style-dock-slot">
                      {formatStarterSlotLabel(item.category, lang)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="ob-style-modal-foot">
          <button
            id="onboarding-style-confirm-btn"
            type="button"
            className="ob-primary-cta"
            disabled={submitting}
            onClick={() => {
              triggerHaptic('medium');
              onConfirm(draftStyle);
            }}
          >
            {submitting && <Loader2 size={16} className="hig-spin" aria-hidden="true" />}
            <span>{ctaLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
