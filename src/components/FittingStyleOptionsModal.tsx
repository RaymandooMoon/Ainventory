import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Shirt, Sparkles, X } from 'lucide-react';
import StudioGarmentImage from './StudioGarmentImage.tsx';
import {
  TOP_TUCK_OPTIONS,
  getTopTuckOptionMeta,
  normalizeTopTuckMode,
} from '../shared/topTuckMode.ts';
import type { TopTuckMode } from '../shared/topTuckMode.ts';
import type { GarmentRecord } from '../types/records.ts';
import '../styles/fittingStyleModal.css';

export interface FittingStyleOptionsModalProps {
  open?: boolean;
  lang?: string;
  theme?: 'light' | 'dark' | string;
  initialMode?: TopTuckMode | string;
  topGarment?: GarmentRecord | null;
  bottomGarment?: GarmentRecord | null;
  isRegenerateContext?: boolean;
  onConfirm?: (mode: TopTuckMode) => void;
  onClose?: () => void;
}

export default function FittingStyleOptionsModal(props: FittingStyleOptionsModalProps) {
  if (!props.open || typeof document === 'undefined') return null;
  return <FittingStyleOptionsModalDialog {...props} />;
}

function FittingStyleOptionsModalDialog({
  lang = 'ko',
  theme = 'light',
  initialMode = 'auto',
  topGarment = null,
  bottomGarment = null,
  isRegenerateContext = false,
  onConfirm,
  onClose,
}: FittingStyleOptionsModalProps) {
  const isEn = lang === 'en';
  const [selectedMode, setSelectedMode] = useState(() => normalizeTopTuckMode(initialMode));

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const activeMeta = getTopTuckOptionMeta(selectedMode);
  const topName = topGarment?.name || (isEn ? 'Top' : '상의');
  const bottomName = bottomGarment?.name || (isEn ? 'Bottom' : '하의');
  const modeUnchangedOnExisting =
    Boolean(isRegenerateContext) && selectedMode === normalizeTopTuckMode(initialMode);

  const confirmLabel = modeUnchangedOnExisting
    ? isEn
      ? 'Regenerate with this style'
      : '이대로 다시 생성'
    : isEn
      ? 'Generate AI Try-On'
      : '이대로 AI 피팅 생성';

  return createPortal(
    <div
      className="fitting-style-backdrop"
      data-fitting-style-modal="true"
      data-theme={theme === 'dark' ? 'dark' : 'light'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="fitting-style-modal-title"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => onClose?.()}
    >
      <div
        className="fitting-style-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fitting-style-top">
          <span className="fitting-style-pill">
            <Shirt size={13} strokeWidth={2.1} aria-hidden="true" />
            <span>{isEn ? 'Fitting options' : '피팅 옵션'}</span>
          </span>
          <button
            type="button"
            className="fitting-style-close"
            data-fitting-style-close="true"
            aria-label={isEn ? 'Close fitting options' : '피팅 옵션 닫기'}
            onClick={() => onClose?.()}
          >
            <X size={15} strokeWidth={2.1} aria-hidden="true" />
          </button>
        </div>

        <div className="fitting-style-head">
          <h3 id="fitting-style-modal-title" className="fitting-style-title">
            {isEn ? 'How should the top be worn?' : '상의를 어떻게 입을까요?'}
          </h3>
          <p className="fitting-style-desc">
            {isEn
              ? 'Wear the top hem outside or tucked into your bottoms.'
              : '상의 밑단을 바지 밖으로 빼거나 안에 넣어 입혀볼 수 있어요.'}
          </p>
        </div>

        {(topGarment || bottomGarment) && (
          <div className="fitting-style-pair" data-fitting-style-pair="true">
            <div className="fitting-style-thumbs">
              {topGarment && (
                <div className="fitting-style-thumb">
                  <StudioGarmentImage
                    item={topGarment}
                    alt={topName}
                    eager
                    allowStorePhoto={Boolean(
                      topGarment.image_url &&
                        (topGarment.image_url.startsWith('data:') ||
                          topGarment.image_url.startsWith('/uploads/'))
                    )}
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
              )}
              {bottomGarment && (
                <div className="fitting-style-thumb">
                  <StudioGarmentImage
                    item={bottomGarment}
                    alt={bottomName}
                    eager
                    allowStorePhoto={Boolean(
                      bottomGarment.image_url &&
                        (bottomGarment.image_url.startsWith('data:') ||
                          bottomGarment.image_url.startsWith('/uploads/'))
                    )}
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
              )}
            </div>
            <div className="fitting-style-pair-copy">
              <span className="fitting-style-pair-label">
                {isEn ? 'Equipped pair' : '선택한 상의와 하의'}
              </span>
              <span className="fitting-style-pair-names">
                {topName} + {bottomName}
              </span>
            </div>
          </div>
        )}

        <div
          className="fitting-style-segment"
          role="radiogroup"
          aria-label={isEn ? 'Top hem styling' : '상의 연출 선택'}
        >
          {TOP_TUCK_OPTIONS.map((opt) => {
            const active = selectedMode === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                role="radio"
                aria-checked={active}
                data-top-tuck-option={opt.key}
                className={`fitting-style-opt ${active ? 'is-active' : ''}`.trim()}
                onClick={() => setSelectedMode(opt.key)}
              >
                {isEn ? opt.labelEn : opt.labelKo}
              </button>
            );
          })}
        </div>

        <p className="fitting-style-hint" data-top-tuck-hint="true">
          {isEn ? activeMeta.descEn : activeMeta.descKo}
        </p>

        <div className="fitting-style-actions">
          <button
            type="button"
            className="fitting-style-confirm"
            data-fitting-style-confirm="true"
            onClick={() => onConfirm?.(selectedMode)}
          >
            <Sparkles size={14} strokeWidth={2.1} aria-hidden="true" />
            <span>{confirmLabel}</span>
          </button>
          <button
            type="button"
            className="fitting-style-cancel"
            data-fitting-style-cancel="true"
            onClick={() => onClose?.()}
          >
            {isEn ? 'Cancel' : '취소'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
