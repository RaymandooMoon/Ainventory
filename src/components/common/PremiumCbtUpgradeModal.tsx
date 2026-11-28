import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Calendar,
  Check,
  Image as ImageIcon,
  Loader2,
  MapPin,
  RotateCw,
  WashingMachine,
  X,
} from 'lucide-react';
import {
  CBT_FREE_UPGRADE_COPY,
  getPremiumFeatureCopy,
} from '../../shared/premiumFeatures.js';
import '../../styles/premiumCbtModal.css';

export interface PremiumCbtUpgradeModalProps {
  open: boolean;
  featureKey: string;
  lang?: 'ko' | 'en';
  theme?: 'light' | 'dark';
  upgrading?: boolean;
  errorMessage?: string | null;
  onConfirmUpgrade: () => void;
  onClose: () => void;
}

function renderFeatureIcon(featureKey: string) {
  switch (featureKey) {
    case 'turnaround_360':
      return <RotateCw size={22} strokeWidth={1.75} />;
    case 'place_backdrop':
      return <MapPin size={22} strokeWidth={1.75} />;
    case 'original_hd':
      return <ImageIcon size={22} strokeWidth={1.75} />;
    case 'smart_care':
      return <WashingMachine size={22} strokeWidth={1.75} />;
    case 'calendar_export':
      return <Calendar size={22} strokeWidth={1.75} />;
    case 'wardrobe_analytics':
      return <BarChart3 size={22} strokeWidth={1.75} />;
    default:
      return <Check size={22} strokeWidth={1.75} />;
  }
}

export default function PremiumCbtUpgradeModal({
  open,
  featureKey,
  lang = 'ko',
  theme = 'light',
  upgrading = false,
  errorMessage = null,
  onConfirmUpgrade,
  onClose,
}: PremiumCbtUpgradeModalProps) {
  const isEn = lang === 'en';
  const copy = getPremiumFeatureCopy(featureKey);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !upgrading) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, upgrading, onClose]);

  if (!open) return null;

  const modalNode = (
    <div
      className="premium-cbt-backdrop"
      data-theme={theme}
      data-premium-cbt-modal="true"
      data-premium-feature={copy.key}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !upgrading) {
          onClose();
        }
      }}
    >
      <section
        className="premium-cbt-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="premium-cbt-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="premium-cbt-top">
          <span className="premium-cbt-pill">
            {isEn ? CBT_FREE_UPGRADE_COPY.pillEn : CBT_FREE_UPGRADE_COPY.pillKo}
          </span>
          <button
            type="button"
            className="premium-cbt-close"
            onClick={onClose}
            disabled={upgrading}
            aria-label={isEn ? 'Close' : '닫기'}
          >
            <X size={15} strokeWidth={1.9} />
          </button>
        </div>

        <div className="premium-cbt-icon-ring" aria-hidden="true">
          {renderFeatureIcon(copy.key)}
        </div>

        <h2 id="premium-cbt-modal-title" className="premium-cbt-title">
          {isEn ? copy.titleEn : copy.titleKo}
        </h2>

        <p className="premium-cbt-desc">{isEn ? copy.descEn : copy.descKo}</p>

        <div className="premium-cbt-offer-card">
          <div className="premium-cbt-offer-head">
            <span>
              {isEn ? CBT_FREE_UPGRADE_COPY.cardTitleEn : CBT_FREE_UPGRADE_COPY.cardTitleKo}
            </span>
            <span className="premium-cbt-free-tag">
              {isEn ? CBT_FREE_UPGRADE_COPY.freeTagEn : CBT_FREE_UPGRADE_COPY.freeTagKo}
            </span>
          </div>
          <div className="premium-cbt-offer-sub">
            {isEn ? CBT_FREE_UPGRADE_COPY.cardSubEn : CBT_FREE_UPGRADE_COPY.cardSubKo}
          </div>
        </div>

        {errorMessage && (
          <p className="premium-cbt-error" role="alert">
            {errorMessage}
          </p>
        )}

        <div className="premium-cbt-actions">
          <button
            type="button"
            className="premium-cbt-btn-primary"
            data-premium-cbt-confirm-btn="true"
            disabled={upgrading}
            onClick={onConfirmUpgrade}
          >
            {upgrading ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>
                  {isEn ? CBT_FREE_UPGRADE_COPY.upgradingEn : CBT_FREE_UPGRADE_COPY.upgradingKo}
                </span>
              </>
            ) : (
              <span>{isEn ? copy.ctaEn : copy.ctaKo}</span>
            )}
          </button>
          <button
            type="button"
            className="premium-cbt-btn-secondary"
            data-premium-cbt-dismiss-btn="true"
            disabled={upgrading}
            onClick={onClose}
          >
            {isEn ? copy.dismissEn : copy.dismissKo}
          </button>
        </div>

        <p className="premium-cbt-footnote">
          {isEn ? CBT_FREE_UPGRADE_COPY.footnoteEn : CBT_FREE_UPGRADE_COPY.footnoteKo}
        </p>
      </section>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}
