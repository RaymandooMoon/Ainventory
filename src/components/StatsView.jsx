import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Moon, Palette, ShieldCheck, SlidersHorizontal, Sparkles, Sun } from 'lucide-react';
import { normalizeWardrobeCategoryKey } from '../contracts/carbonDesignContract.ts';
import { translateSubTypeLabel } from '../services/skinToneAnalyzer.ts';
import { apiFetch, formatKRW } from '../utils/api.ts';
import { guardUserPermission } from '../utils/accessControl.ts';
import { tx } from '../utils/i18n.ts';
import AppHeaderBrand from './common/AppHeaderBrand.tsx';
import { TopRightUtilityActions } from './common/AppUI.jsx';
import {
  MostWornRankingCard,
  UnwornSleeperCard,
} from './stats/StatsEditorialRankings.jsx';
import {
  ColorSpectrumWidget,
  InteractiveCompositionWidget,
  WardrobeHeroSummaryCard,
} from './stats/StatsSvgWidgets.jsx';
import ResaleListingKitModal from './ResaleListingKitModal.tsx';
import './stats/statsBento.css';

export default function StatsView({
  user,
  activeCloset,
  garments = [],
  theme,
  lang = 'ko',
  skinProfile,
  bodySpec,
  onOpenProfile,
  onOpenSkinToneModal,
  onToggleTheme,
  onOpenAccount,
  onSelectGarment,
  onStyleGarment,
  onOpenResaleKit,
  onRequestPremiumFeature,
}) {
  const handleGuardedSelectGarment = (garment) => {
    if (!guardUserPermission(user, 'btn:stats:detail')) return;
    onSelectGarment?.(garment);
  };
  const handlePremiumSleeperSelect = (garment) => {
    if (!guardUserPermission(user, 'btn:stats:detail')) return;
    if (onRequestPremiumFeature) {
      onRequestPremiumFeature('wardrobe_analytics', () => onSelectGarment?.(garment));
      return;
    }
    onSelectGarment?.(garment);
  };
  const [activeOutfitCount, setActiveOutfitCount] = useState(0);
  const [wearLogCount, setWearLogCount] = useState(0);
  const [analytics, setAnalytics] = useState(null);
  const [resaleGarment, setResaleGarment] = useState(null);

  const closetOwner = activeCloset || garments[0]?.closet_owner || 'sample';

  useEffect(() => {
    let cancelled = false;
    const q = encodeURIComponent(closetOwner);
    (async () => {
      try {
        const [outRes, calRes, analyticsRes] = await Promise.all([
          apiFetch(`/outfits?closet=${q}`),
          apiFetch(`/calendar?closet=${q}`),
          apiFetch(`/analytics?closet=${q}`).catch(() => null),
        ]);
        if (cancelled) return;
        setActiveOutfitCount(Array.isArray(outRes?.outfits) ? outRes.outfits.length : 0);
        setWearLogCount(Array.isArray(calRes?.logs) ? calRes.logs.length : 0);
        setAnalytics(analyticsRes || null);
      } catch {
        if (!cancelled) {
          setActiveOutfitCount(0);
          setWearLogCount(0);
          setAnalytics(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [closetOwner, garments.length]);

  const savedMoney = Math.max(0, Number(analytics?.savedMoney) || 0);
  const passedCount = Math.max(0, Number(analytics?.passedCount) || 0);
  const wornItemsCount = useMemo(
    () => garments.filter((g) => (Number(g.wear_count) || 0) > 0).length,
    [garments]
  );
  const utilizationPct =
    garments.length > 0 ? Math.round((wornItemsCount / garments.length) * 100) : 0;
  const ringRadius = 34;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - Math.max(0, Math.min(1, utilizationPct / 100)));

  const gapHintText = useMemo(() => {
    const counts = { top: 0, bottom: 0, outer: 0, shoes: 0, accessory: 0 };
    for (const g of garments) {
      const k = normalizeWardrobeCategoryKey(g.category);
      if (Object.hasOwn(counts, k)) counts[k] += 1;
    }
    if (counts.shoes === 0) {
      return tx(lang, '뉴트럴 로퍼나 스니커즈를 더하면 코디 조합이 크게 늘어나요', 'Add neutral loafers or sneakers to unlock more outfits');
    }
    if (counts.outer === 0) {
      return tx(lang, '간절기 아우터 1벌을 더하면 계절별 활용도가 높아져요', 'Adding 1 transitional jacket boosts seasonal outfits');
    }
    if (counts.bottom < 2) {
      return tx(lang, '베이직 하의 1벌을 보강하면 상의 매칭 폭이 넓어져요', 'Add 1 versatile bottom to multiply top pairings');
    }
    return tx(
      lang,
      `현재 보유 ${garments.length}벌 기준 · 잠자는 옷부터 오늘 코디에 연결해 보세요`,
      `Based on ${garments.length} items · Start styling your unworn pieces today`
    );
  }, [garments, lang]);

  const diagnosisLabel =
    lang === 'en'
      ? translateSubTypeLabel(skinProfile?.subTypeLabelKo, skinProfile?.personalColor)
      : skinProfile?.subTypeLabelKo || '가을 웜 뮤트';

  const swatchHex = skinProfile?.skinToneHex || '#DFBA9B';

  return (
    <section className="hig-screen-container" aria-label="Stats">
      <header className="hig-top-bar">
        <div className="hig-top-bar-left ui-nav-utility-group">
          <button
            type="button"
            className="hig-circle-icon-btn is-subtle"
            onClick={onToggleTheme}
            aria-label={
              theme === 'dark'
                ? tx(lang, '라이트 모드로 전환', 'Switch to Light Mode')
                : tx(lang, '다크 모드로 전환', 'Switch to Dark Mode')
            }
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
        <div className="hig-top-bar-titles">
          <AppHeaderBrand effectiveTheme={theme} lang={lang} />
        </div>
        <div className="hig-top-bar-actions">
          <TopRightUtilityActions
            skinProfile={skinProfile}
            lang={lang}
            onOpenProfile={onOpenProfile}
            onOpenAccount={onOpenAccount}
          />
        </div>
      </header>

      <div className="hig-sub-header-row">
        <h1 className="hig-screen-title hig-sub-screen-title">
          {tx(lang, '내 옷장 리포트', 'WARDROBE REPORT')}
        </h1>
        <span className="hig-item-count tabular-nums">
          {tx(lang, `${garments.length}벌 보유`, `${garments.length} ITEMS`)}
        </span>
      </div>

      <div className="stats-bento-grid">
        {/* 0. Stitch UI-2 Variant B: Split Mindful Savings KPI + Utilization Ring + Gap Teaser */}
        <div className="stats-span-12 stats-mindful-wrap" data-stats-mindful-bento="true">
          <div className="stats-mindful-split">
            <article className="stats-mindful-card" data-stats-savings-card="true">
              <span className="stats-mindful-label">
                {tx(lang, '중복 방지 절약액', 'Mindful Savings')}
              </span>
              <strong className="stats-mindful-value" data-stats-saved-money="true">
                {savedMoney > 0 ? formatKRW(savedMoney) : tx(lang, '0원', '₩0')}
              </strong>
              <span className="stats-mindful-note">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>
                  {passedCount > 0
                    ? tx(lang, `매장 패스 ${passedCount}건 방어`, `${passedCount} duplicates avoided`)
                    : tx(lang, '매장 빠른 확인 연동 중', 'Synced with Store Check')}
                </span>
              </span>
            </article>

            <article className="stats-mindful-card" data-stats-utilization-card="true">
              <span className="stats-mindful-label">
                {tx(lang, '옷장 활용률', 'Closet Utilization')}
              </span>
              <div className="stats-mini-ring-wrap">
                <svg className="stats-mini-ring-svg" viewBox="0 0 84 84" aria-hidden="true">
                  <circle
                    cx="42"
                    cy="42"
                    r={ringRadius}
                    fill="none"
                    stroke="var(--bg-tertiary)"
                    strokeWidth="7"
                  />
                  <circle
                    cx="42"
                    cy="42"
                    r={ringRadius}
                    fill="none"
                    stroke="var(--ink-primary)"
                    strokeWidth="7"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                  />
                </svg>
                <strong className="stats-mini-ring-pct">{utilizationPct}%</strong>
              </div>
              <span className="stats-mindful-note" style={{ justifyContent: 'center' }}>
                {tx(
                  lang,
                  `${wornItemsCount} / ${garments.length}벌 착용 완료`,
                  `${wornItemsCount} / ${garments.length} worn`
                )}
              </span>
            </article>
          </div>

          <button
            type="button"
            className="stats-gap-teaser-strip"
            data-stats-gap-teaser="true"
            onClick={() => {
              const sleeperEl = document.querySelector('[data-stats-sleeper-gallery="true"]');
              sleeperEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
          >
            <span className="stats-gap-teaser-left">
              <Sparkles size={15} aria-hidden="true" />
              <span className="stats-gap-teaser-tag">{tx(lang, '옷장 진단', 'Audit')}</span>
              <span>{gapHintText}</span>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>

        {/* 1. Wardrobe Vitality Hero Card + Utilization Gauge Ring (Span 7) */}
        <WardrobeHeroSummaryCard
          garments={garments}
          activeOutfitCount={activeOutfitCount}
          wearLogCount={wearLogCount}
          lang={lang}
          bentoIndex={0}
        />

        {/* 2. Personal Palette & Body Profile Card (Span 5 — preserves .hig-stats-skin-card contract) */}
        <div
          className="hig-stats-skin-card stats-bento-profile stats-span-5"
          style={{ '--bento-idx': 1 }}
        >
          <div className="stats-card-head">
            <div className="stats-title-stack">
              <span className="stats-eyebrow">
                {tx(lang, '퍼스널 톤 · 체형 스펙', 'PERSONAL PALETTE & FIT')}
              </span>
              <h2 className="stats-card-title">
                {tx(lang, '아틀리에 피팅 프로필', 'Atelier Fitting Profile')}
              </h2>
            </div>
            <span className="stats-glass-pill tabular-nums">{swatchHex}</span>
          </div>

          <div className="hig-stats-skin-info">
            <span
              className="hig-stats-skin-swatch"
              style={{ backgroundColor: swatchHex }}
            />
            <div>
              <strong className="hig-stats-skin-title">{diagnosisLabel}</strong>
              <span className="hig-stats-skin-sub tabular-nums">
                {swatchHex}
                {bodySpec ? ` · ${bodySpec.heightCm}cm · ${bodySpec.weightKg}kg` : ''}
              </span>
            </div>
          </div>

          {bodySpec && (
            <div className="stats-profile-specs">
              <span className="stats-spec-chip">{bodySpec.heightCm} cm</span>
              <span className="stats-spec-chip">{bodySpec.weightKg} kg</span>
              {bodySpec.chestCm ? (
                <span className="stats-spec-chip">
                  {tx(lang, `가슴 ${bodySpec.chestCm}`, `Chest ${bodySpec.chestCm}`)}
                </span>
              ) : null}
              {bodySpec.waistCm ? (
                <span className="stats-spec-chip">
                  {tx(lang, `허리 ${bodySpec.waistCm}`, `Waist ${bodySpec.waistCm}`)}
                </span>
              ) : null}
            </div>
          )}

          <div className="hig-stats-skin-actions">
            <button
              type="button"
              className="hig-secondary-btn"
              onClick={() => {
                if (onOpenProfile) onOpenProfile('skin');
                else onOpenSkinToneModal?.();
              }}
            >
              <Palette size={15} />
              <span>{tx(lang, '사진 · 피부톤', 'Photo & Skin')}</span>
            </button>
            <button
              type="button"
              className="hig-secondary-btn"
              onClick={() => {
                if (onOpenProfile) onOpenProfile('body');
                else onOpenSkinToneModal?.();
              }}
            >
              <SlidersHorizontal size={15} />
              <span>{tx(lang, '체형 설정', 'Body Profile')}</span>
            </button>
          </div>
        </div>

        {/* 3. Interactive Category & Season Donut + Bar Chart (Span 7) */}
        <InteractiveCompositionWidget
          garments={garments}
          lang={lang}
          bentoIndex={2}
        />

        {/* 4. Chromatic Color Palette Spectrum Bar (Span 5) */}
        <ColorSpectrumWidget
          garments={garments}
          lang={lang}
          bentoIndex={3}
        />

        {/* 5. Most Worn Signature Pieces Ranking (Span 6) */}
        <MostWornRankingCard
          garments={garments}
          lang={lang}
          onSelectGarment={handleGuardedSelectGarment}
          bentoIndex={4}
        />

        {/* 6. Unworn Sleeper Horizontal Gallery (Span 6) */}
        <UnwornSleeperCard
          garments={garments}
          sleepingGarments={analytics?.sleepingGarments || analytics?.sleepingItems || []}
          lang={lang}
          onSelectGarment={handlePremiumSleeperSelect}
          onStyleGarment={onStyleGarment}
          onOpenResaleKit={(g) => {
            if (onOpenResaleKit) onOpenResaleKit(g);
            else setResaleGarment(g);
          }}
          bentoIndex={5}
        />
      </div>

      <ResaleListingKitModal
        open={Boolean(resaleGarment)}
        onClose={() => setResaleGarment(null)}
        initialTab="resale"
        garment={resaleGarment}
        lang={lang}
      />
    </section>
  );
}
