import { useModalA11y } from '../hooks/useModalA11y.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Sparkles,
  X,
} from 'lucide-react';
import A2uiSurfaceRenderer, {
  type AuthorizedGarmentLookup,
} from '../a2ui/A2uiSurfaceRenderer.tsx';
import { canInvokeAtelierFunction, isSafeA2uiUrl } from '../a2ui/a2uiCatalogSpec.ts';
import type { A2uiActionEvent } from '../a2ui/AtelierCatalog.tsx';
import type { GarmentRecord } from '../contracts/carbonDesignContract.ts';
import {
  buildGapAffiliateA2uiMessages,
  type GapFilterSelection,
} from '../services/a2uiDecisionSurfaces.ts';
import {
  BODY_SHAPE_OPTIONS,
  type BodyMorphSpec,
} from '../services/parametricAvatar3D.ts';
import {
  getLocalizedSubTypeLabel,
  type StoredSkinProfile,
} from '../services/skinToneAnalyzer.ts';
import {
  filterWardrobeGapRecommendations,
  isSafeAffiliateStoreUrl,
  type WardrobeGapRecommendation,
} from '../services/wardrobeGapEngine.ts';
import { formatKRW } from '../utils/api.ts';
import { englishGarmentName, tx } from '../utils/i18n.ts';
import { pushBackHandler, triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { trackProductEvent } from '../utils/productTelemetry.ts';
import '../styles/a2uiEditorialDecision.css';
import './GapAffiliateSheet.css';

export interface GapAffiliateSheetProps {
  open: boolean;
  onClose: () => void;
  recommendations: WardrobeGapRecommendation[];
  garments?: GarmentRecord[];
  skinProfile?: Partial<StoredSkinProfile> | null;
  bodySpec?: Partial<BodyMorphSpec> | null;
  initialKey?: string | null;
  savedGapKeys?: Record<string, boolean>;
  queuedGapKeys?: Record<string, boolean>;
  savingGapKey?: string | null;
  saveError?: { key: string; message: string } | null;
  lang?: 'ko' | 'en' | string;
  onSaveAndTry?: (
    rec: WardrobeGapRecommendation
  ) => void | Promise<void | 'saved' | 'queued' | 'failed'>;
  onOpenOutfits?: () => void;
}

/**
 * Wave 3 Track 3C — Variant B Editorial Maison Wardrobe Gap Advisor Sheet (`UPM-STATS-01/02`)
 * - Interactive personal-color (`StoredSkinProfile`) / body-silhouette (`BodyMorphSpec`) / budget filters
 * - Real owned-item unlock matrix & 40-wear CPW tabular showcase
 * - Strictly allowlisted HTTPS store links (Musinsa, 29CM, SSG, Web Search)
 * - Read-only Studio preview vs user-activated Wishlist Save + Try On separation (`M-04`)
 */
export default function GapAffiliateSheet({
  open,
  onClose,
  recommendations,
  garments = [],
  skinProfile = null,
  bodySpec = null,
  initialKey = null,
  savedGapKeys = {},
  queuedGapKeys = {},
  savingGapKey = null,
  saveError = null,
  lang = 'ko',
  onSaveAndTry,
  onOpenOutfits,
}: GapAffiliateSheetProps) {
  const resolvedLang: 'ko' | 'en' = lang === 'en' ? 'en' : 'ko';
  const [selectedKey, setSelectedKey] = useState<string>(
    () => initialKey || recommendations[0]?.key || ''
  );
  const [filter, setFilter] = useState<GapFilterSelection>({
    budget: 'all',
    focus: 'all',
  });
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(true);
  const [storesDrawerOpen, setStoresDrawerOpen] = useState(true);
  const saveInFlightRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setSelectedKey(initialKey || recommendations[0]?.key || '');
    setFilter({ budget: 'all', focus: 'all' });
  }, [open, initialKey, recommendations]);

  const dialogOpen = open && recommendations.length > 0;
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open: dialogOpen, containerRef: dialogRef, onClose });

  useEffect(() => {
    if (!dialogOpen) return undefined;
    return pushBackHandler(() => {
      onClose();
      return true;
    });
  }, [dialogOpen, onClose]);

  const skinToneLabel = useMemo(() => {
    if (!skinProfile) return null;
    if (skinProfile.subTypeLabelKo) {
      return getLocalizedSubTypeLabel(
        skinProfile.subTypeLabelKo,
        skinProfile.personalColor,
        resolvedLang
      );
    }
    if (skinProfile.personalColorLabelKo && resolvedLang === 'ko') {
      return skinProfile.personalColorLabelKo;
    }
    return skinProfile.personalColor || null;
  }, [skinProfile, resolvedLang]);

  const bodySummaryLabel = useMemo(() => {
    if (!bodySpec) return null;
    if (bodySpec.bodyShape) {
      const opt = BODY_SHAPE_OPTIONS.find((o) => o.key === bodySpec.bodyShape);
      if (opt) return resolvedLang === 'en' ? opt.labelEn : opt.labelKo;
    }
    return bodySpec.heightCm ? `${bodySpec.heightCm}cm` : null;
  }, [bodySpec, resolvedLang]);

  const skinToneSeasonKey = skinProfile?.personalColor || skinProfile?.subTypeLabelKo || null;
  const bodyShapeKey = bodySpec?.bodyShape || null;

  const filteredRecommendations = useMemo(
    () =>
      filterWardrobeGapRecommendations(recommendations, {
        budget: filter.budget,
        focus: filter.focus,
        skinToneSeason: skinToneSeasonKey,
        bodyBuild: bodyShapeKey,
      }),
    [recommendations, filter, skinToneSeasonKey, bodyShapeKey]
  );

  const authorizedGarmentMap = useMemo(() => {
    const map = new Map<number, AuthorizedGarmentLookup>();
    for (const g of garments) {
      const id = Number(g.id);
      if (Number.isSafeInteger(id) && id > 0) {
        map.set(id, {
          id,
          name: g.name,
          brand: g.brand,
          category: g.category,
          image_url: g.image_url,
          wear_count: g.wear_count,
        });
      }
    }
    return map;
  }, [garments]);

  const activeRec =
    filteredRecommendations.find((r) => r.key === selectedKey) ||
    filteredRecommendations[0] ||
    recommendations[0];

  const surfaceMessages = useMemo(() => {
    if (!activeRec) return [];
    return buildGapAffiliateA2uiMessages({
      activeRec,
      filter,
      skinToneLabel,
      bodySummaryLabel,
      lang: resolvedLang,
    });
  }, [activeRec, filter, skinToneLabel, bodySummaryLabel, resolvedLang]);

  if (!open || !activeRec || recommendations.length === 0) return null;

  const isSaved =
    Object.prototype.hasOwnProperty.call(savedGapKeys, activeRec.key) &&
    Boolean(savedGapKeys[activeRec.key]);
  const isQueued =
    !isSaved &&
    Object.prototype.hasOwnProperty.call(queuedGapKeys, activeRec.key) &&
    Boolean(queuedGapKeys[activeRec.key]);
  const isSaving = savingGapKey === activeRec.key;
  const activeSaveError =
    !isSaved && !isQueued && saveError?.key === activeRec.key ? saveError.message : null;
  const safeAffiliateLinks = activeRec.affiliateLinks.filter((mall) =>
    isSafeAffiliateStoreUrl(mall.url)
  );

  const handleSurfaceAction = (event: A2uiActionEvent) => {
    const gate = canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated));
    if (!gate.ok) return { ok: false };

    if (event.name === 'selectDecisionOption') {
      const choiceId = String(event.payload?.choiceId || '');
      triggerHaptic('selection');
      if (choiceId.startsWith('budget:')) {
        const nextBudget = choiceId.slice('budget:'.length) as GapFilterSelection['budget'];
        if (
          nextBudget === 'all' ||
          nextBudget === 'under100k' ||
          nextBudget === 'under200k' ||
          nextBudget === 'signature'
        ) {
          setFilter((prev) => ({ ...prev, budget: nextBudget }));
          const nextList = filterWardrobeGapRecommendations(recommendations, {
            budget: nextBudget,
            focus: filter.focus,
            skinToneSeason: skinToneSeasonKey,
            bodyBuild: bodyShapeKey,
          });
          if (nextList[0]) setSelectedKey(nextList[0].key);
        }
      } else if (choiceId.startsWith('focus:')) {
        const nextFocus = choiceId.slice('focus:'.length) as GapFilterSelection['focus'];
        if (nextFocus === 'all' || nextFocus === 'tone' || nextFocus === 'silhouette') {
          setFilter((prev) => ({ ...prev, focus: nextFocus }));
          const nextList = filterWardrobeGapRecommendations(recommendations, {
            budget: filter.budget,
            focus: nextFocus,
            skinToneSeason: skinToneSeasonKey,
            bodyBuild: bodyShapeKey,
          });
          if (nextList[0]) setSelectedKey(nextList[0].key);
        }
      }
      return { ok: true };
    }

    // Security invariant (M-04): `equipOutfitInStudio` is strictly read-only Studio preview navigation;
    // backend wishlist writes occur solely via explicit user click on `[data-gap-sheet-save-try-btn]`.
    if (event.name === 'equipOutfitInStudio') {
      triggerHaptic('selection');
      onClose();
      onOpenOutfits?.();
      return { ok: true };
    }

    return { ok: false };
  };

  const sheet = (
    <div
      className="gap-sheet-backdrop"
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={tx(lang, '옷장 빈틈 채우기', 'Fill Wardrobe Gaps')}
      data-gap-affiliate-sheet="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="gap-sheet-panel">
        <div className="gap-sheet-drag-handle" aria-hidden="true" />
        <header className="gap-sheet-header">
          <div style={{ minWidth: 0 }}>
            <span className="editorial-kicker">
              {tx(lang, '빈틈 추천', 'WARDROBE GAP BRIEF')}
            </span>
            <h2 className="gap-sheet-title editorial-headline">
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
            className="gap-sheet-close editorial-close-circle"
            aria-label={tx(lang, '닫기', 'Close')}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        {/* Variant B Editorial Showcase Card */}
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

          {/* Horizontal Owned-Item Unlock Story Rail (Fail-closed re-hydrated from authorizedGarmentMap) */}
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
                {activeRec.matchedOwnedItems.map((owned, idx) => {
                  const authItem =
                    typeof owned.id === 'number' ? authorizedGarmentMap.get(owned.id) : undefined;
                  const rawImg = authItem?.image_url ?? (authorizedGarmentMap.size === 0 ? owned.imageUrl : '');
                  const safeImg = rawImg && isSafeA2uiUrl(rawImg) ? rawImg : '';
                  const rawName = authItem?.name || owned.name;
                  const rawGarment =
                    typeof owned.id === 'number'
                      ? garments.find((g) => Number(g.id) === owned.id)
                      : undefined;
                  const displayName =
                    lang === 'en'
                      ? englishGarmentName({ name: rawName, name_en: rawGarment?.name_en })
                      : rawName;
                  return (
                    <div key={`${owned.id ?? owned.name}-${idx}`} className="gap-matched-item">
                      {safeImg ? (
                        <img
                          src={withPublicBaseUrl(safeImg)}
                          alt={displayName}
                          className="gap-matched-thumb"
                          loading="lazy"
                        />
                      ) : (
                        <div className="gap-matched-thumb" aria-hidden="true" />
                      )}
                      <span className="gap-matched-name">{displayName}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Variant B Collapsible Accordion Stack: Filters + Owned Matrix + Store Links */}
          <div className="editorial-accordion-stack">
            <div className="editorial-accordion-item">
              <button
                type="button"
                className="editorial-accordion-trigger"
                aria-expanded={filterDrawerOpen}
                data-gap-filter-accordion="true"
                onClick={() => setFilterDrawerOpen((prev) => !prev)}
              >
                <span className="editorial-accordion-title">
                  {tx(lang, '예산 · 퍼스널 컬러 · 체형 맞춤', 'Budget, Tone & Silhouette Filters')}
                </span>
                {filterDrawerOpen ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
              </button>
              {filterDrawerOpen ? (
                <div className="editorial-accordion-body">
                  <A2uiSurfaceRenderer
                    messages={surfaceMessages}
                    garmentMap={authorizedGarmentMap}
                    lang={resolvedLang}
                    busy={isSaving}
                    onAction={handleSurfaceAction}
                  />
                </div>
              ) : null}
            </div>

            <div className="editorial-accordion-item">
              <button
                type="button"
                className="editorial-accordion-trigger"
                aria-expanded={storesDrawerOpen}
                onClick={() => setStoresDrawerOpen((prev) => !prev)}
              >
                <span className="editorial-accordion-title">
                  {tx(lang, '쇼핑몰에서 바로 찾아보기', 'Explore in Stores')}
                </span>
                {storesDrawerOpen ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
              </button>
              {storesDrawerOpen ? (
                <div className="editorial-accordion-body">
                  <div className="gap-mall-row" data-gap-affiliate-links="true">
                    {safeAffiliateLinks.map((mall) => (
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
              ) : null}
            </div>
          </div>

          {activeSaveError ? (
            <p
              role="alert"
              data-gap-save-error="true"
              style={{
                margin: 0,
                fontSize: 12.5,
                lineHeight: 1.45,
                fontWeight: 600,
                wordBreak: 'keep-all',
              }}
            >
              {activeSaveError}
            </p>
          ) : null}

          {/* Variant B Calm Primary Footer Action */}
          <button
            type="button"
            className="gap-primary-cta"
            data-gap-sheet-save-try-btn="true"
            disabled={isSaving || isQueued}
            onClick={() => {
              if (saveInFlightRef.current || isSaving || isQueued) return;
              saveInFlightRef.current = true;
              triggerHaptic('medium');
              void (async () => {
                try {
                  await onSaveAndTry?.(activeRec);
                } finally {
                  saveInFlightRef.current = false;
                }
              })();
            }}
          >
            {isSaved ? <Check size={15} aria-hidden="true" /> : <Bookmark size={15} aria-hidden="true" />}
            <span>
              {isSaved
                ? tx(lang, '위시리스트에 담김 · 스튜디오에서 입어보기', 'Saved · Try on in Studio')
                : isQueued
                  ? tx(lang, '전송 대기 중 · 연결되면 저장돼요', 'Waiting to send · Saves when online')
                  : isSaving
                    ? tx(lang, '위시리스트에 담는 중...', 'Saving to wishlist...')
                    : tx(lang, '위시리스트 저장 · 바로 입어보기', 'Save to Wishlist & Try On')}
            </span>
          </button>
        </article>

        {filteredRecommendations.length > 1 ? (
          <div className="gap-runnerup-list">
            {filteredRecommendations.map((rec) => {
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
