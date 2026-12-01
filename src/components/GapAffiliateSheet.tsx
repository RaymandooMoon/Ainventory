import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bookmark, Check, ExternalLink, Sparkles, X } from 'lucide-react';
import type { WardrobeGapRecommendation } from '../services/wardrobeGapEngine.ts';
import { formatKRW } from '../utils/api.ts';
import { tx } from '../utils/i18n.ts';
import { pushBackHandler, triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import './GapAffiliateSheet.css';

export interface GapAffiliateSheetProps {
  open: boolean;
  onClose: () => void;
  recommendations: WardrobeGapRecommendation[];
  initialKey?: string | null;
  savedGapKeys?: Record<string, boolean>;
  savingGapKey?: string | null;
  lang?: 'ko' | 'en' | string;
  onSaveAndTry?: (rec: WardrobeGapRecommendation) => void | Promise<void>;
}

/**
 * Stitch UI-7 Variant A: Editorial Wardrobe Gap Explorer & Affiliate Shopping Sheet
 * - Shows why 1 missing staple unlocks +N outfits using the user's real owned items
 * - Provides 1-tap affiliate search links (Musinsa, 29CM, SSG, Official Web) with telemetry
 * - 1-tap "위시리스트 저장 · 바로 입어보기" CTA
 */
export default function GapAffiliateSheet({
  open,
  onClose,
  recommendations,
  initialKey = null,
  savedGapKeys = {},
  savingGapKey = null,
  lang = 'ko',
  onSaveAndTry,
}: GapAffiliateSheetProps) {
  const [selectedKey, setSelectedKey] = useState<string>(
    () => initialKey || recommendations[0]?.key || ''
  );

  useEffect(() => {
    if (!open) return;
    setSelectedKey(initialKey || recommendations[0]?.key || '');
  }, [open, initialKey, recommendations]);

  useEffect(() => {
    if (!open) return undefined;
    const pop = pushBackHandler(() => {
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
      pop();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open || recommendations.length === 0) return null;

  const activeRec =
    recommendations.find((r) => r.key === selectedKey) || recommendations[0];
  const isSaved = Boolean(savedGapKeys[activeRec.key]);
  const isSaving = savingGapKey === activeRec.key;

  const sheet = (
    <div
      className="gap-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tx(lang, '옷장 빈틈 채우기', 'Fill Wardrobe Gaps')}
      data-gap-affiliate-sheet="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="gap-sheet-panel">
        <header className="gap-sheet-header">
          <div>
            <h2 className="gap-sheet-title">
              {tx(lang, '옷장 빈틈 채우기', 'Fill Wardrobe Gaps')}
            </h2>
            <p className="gap-sheet-sub">
              {tx(
                lang,
                '지금 가진 옷과 가장 많은 새 조합을 만드는 1벌을 먼저 골랐어요.',
                'The single missing staple that unlocks the most outfits with your current closet.'
              )}
            </p>
          </div>
          <button
            type="button"
            className="gap-sheet-close"
            aria-label={tx(lang, '닫기', 'Close')}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <article className="gap-hero-card" data-gap-active-key={activeRec.key}>
          <div className="gap-hero-top">
            <span className="gap-hero-badge">
              {lang === 'en' ? activeRec.colorNameEn : activeRec.colorNameKo} · {activeRec.fabric}
            </span>
            <span className="gap-hero-unlock">
              <Sparkles size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} aria-hidden="true" />
              {tx(lang, `+${activeRec.unlockOutfitsCount} 코디`, `+${activeRec.unlockOutfitsCount} outfits`)}
            </span>
          </div>

          <div className="gap-hero-main">
            <div className="gap-swatch-box" aria-hidden="true">
              <span
                className="gap-swatch-dot"
                style={{ backgroundColor: activeRec.colorHex }}
              />
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="gap-item-name">
                {lang === 'en' ? activeRec.titleEn : activeRec.titleKo}
              </div>
              <div className="gap-item-price">
                {tx(lang, '예상 가격대 ', 'Est. ')}
                {formatKRW(activeRec.estimatedPriceKrw)}
              </div>
              <div className="gap-item-cpw">
                {tx(
                  lang,
                  `40회 착용 기준 1회 약 ${formatKRW(activeRec.estimatedCpwKrw)}`,
                  `~${formatKRW(activeRec.estimatedCpwKrw)} per wear (40 wears)`
                )}
              </div>
            </div>
          </div>

          <p className="gap-item-reason">
            {lang === 'en' ? activeRec.reasonEn : activeRec.reasonKo}
          </p>

          {activeRec.matchedOwnedItems.length > 0 ? (
            <div className="gap-matched-block" data-gap-matched-owned="true">
              <div className="gap-section-label">
                <span>{tx(lang, '내 옷장 매칭 아이템', 'Pairs with your closet')}</span>
                <span className="tabular-nums">
                  {tx(
                    lang,
                    `${activeRec.matchedOwnedItems.length}벌 보유 중`,
                    `${activeRec.matchedOwnedItems.length} owned`
                  )}
                </span>
              </div>
              <div className="gap-matched-grid">
                {activeRec.matchedOwnedItems.map((owned, idx) => (
                  <div key={`${owned.id ?? owned.name}-${idx}`} className="gap-matched-item">
                    {owned.imageUrl ? (
                      <img
                        src={withPublicBaseUrl(owned.imageUrl)}
                        alt={owned.name}
                        className="gap-matched-thumb"
                        loading="lazy"
                      />
                    ) : (
                      <div className="gap-matched-thumb" aria-hidden="true" />
                    )}
                    <span className="gap-matched-name">{owned.name}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="gap-matched-block">
            <div className="gap-section-label">
              <span>{tx(lang, '쇼핑몰에서 바로 찾아보기', 'Explore in stores')}</span>
            </div>
            <div className="gap-mall-row" data-gap-affiliate-links="true">
              {activeRec.affiliateLinks.map((mall) => (
                <a
                  key={mall.id}
                  href={mall.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gap-mall-pill"
                  data-affiliate-mall={mall.id}
                  onClick={() => {
                    triggerHaptic('selection');
                    trackProductEvent('affiliate_gap_clicked', {
                      gapKey: activeRec.key,
                      mall: mall.id,
                      category: activeRec.category,
                    });
                  }}
                >
                  <span>{lang === 'en' ? mall.labelEn : mall.labelKo}</span>
                  <ExternalLink size={11} aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="gap-primary-cta"
            data-gap-sheet-save-try-btn="true"
            disabled={isSaving}
            onClick={() => {
              triggerHaptic('medium');
              void onSaveAndTry?.(activeRec);
            }}
          >
            {isSaved ? <Check size={15} aria-hidden="true" /> : <Bookmark size={15} aria-hidden="true" />}
            <span>
              {isSaved
                ? tx(lang, '위시리스트에 담김 · 스튜디오에서 입어보기', 'Saved · Try on in Studio')
                : isSaving
                  ? tx(lang, '위시리스트에 담는 중...', 'Saving to wishlist...')
                  : tx(lang, '위시리스트 저장 · 바로 입어보기', 'Save to Wishlist & Try On')}
            </span>
          </button>
        </article>

        {recommendations.length > 1 ? (
          <div className="gap-runnerup-list">
            {recommendations.map((rec) => {
              const active = rec.key === activeRec.key;
              return (
                <button
                  key={rec.key}
                  type="button"
                  className={`gap-runnerup-btn ${active ? 'is-active' : ''}`}
                  data-gap-switcher={rec.key}
                  onClick={() => {
                    triggerHaptic('selection');
                    setSelectedKey(rec.key);
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 640, wordBreak: 'keep-all' }}>
                    {lang === 'en' ? rec.titleEn : rec.titleKo}
                  </span>
                  <span className="tabular-nums" style={{ fontSize: 12, fontWeight: 700, opacity: 0.78 }}>
                    {tx(lang, `+${rec.unlockOutfitsCount} 코디`, `+${rec.unlockOutfitsCount} looks`)}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(sheet, document.body) : sheet;
}
