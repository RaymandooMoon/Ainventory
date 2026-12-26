import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, Gem, Gift, Lock, Sparkles, Store } from 'lucide-react';
import {
  GUARANTEED_PRISM_TIERS,
  STAGE_BACKGROUNDS,
  STORE_DRAW_COST_I,
  STORE_MULTI_DRAW_COST_I,
  SYNTHESIS_STACK_REQUIRED,
  TIER_DROP_RATES,
  getBackgroundStackCount,
  getBaseStageTier,
  getStageBackgroundById,
  getTotalGuaranteedPrisms,
  hasFreeDailyDrawRemaining,
  isPlusStageTier,
  isPlusTierEligibleForDraw,
  tierToCssSlug,
} from '../utils/stageBackgroundCatalog.ts';
import { tx } from '../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../utils/nativeBridge.ts';
import { lazyWithChunkRetry } from '../utils/lazyWithChunkRetry.ts';
import { ResponsiveSheetModal } from './common/AppUI.jsx';
import {
  GachaPortalErrorBoundary,
  GachaPortalLoadingBackdrop,
  SilentStageErrorBoundary,
} from './gacha/GachaPortalFallback2D.tsx';
import { unlockGachaAudio } from '../three/gacha/gachaSoundEngine.ts';

const GachaFullScreenPortal = lazyWithChunkRetry(
  () => import('./gacha/GachaFullScreenPortal.tsx')
);
const StoreThreeGachaStage = lazyWithChunkRetry(
  () => import('./three/StoreThreeGachaStage.tsx')
);

const PRISM_SLOT_META = {
  B: {
    nameKo: '사파이어 공간 프리즘',
    nameEn: 'Sapphire Spatial Prism',
    subKo: 'B등급 기본 배경 확정',
    subEn: 'Guaranteed Base B-Tier',
  },
  A: {
    nameKo: '에메랄드 공간 프리즘',
    nameEn: 'Emerald Spatial Prism',
    subKo: 'A등급 기본 배경 확정',
    subEn: 'Guaranteed Base A-Tier',
  },
  S: {
    nameKo: '오뜨 골드 공간 프리즘',
    nameEn: 'Haute Gold Spatial Prism',
    subKo: '미보유 기본 S 우선 확정',
    subEn: 'Prioritizes Unowned Base S',
  },
};

function filterAndSortInventory(filterKey, unlockedSet, ownedCounts) {
  const withCounts = STAGE_BACKGROUNDS.map((bg, index) => ({
    bg,
    index,
    unlocked: unlockedSet.has(bg.id),
    count: Math.max(0, Math.floor(Number(ownedCounts?.[bg.id]) || 0)),
  }));

  if (filterKey === 'owned') {
    return withCounts.filter((entry) => entry.unlocked).map((entry) => entry.bg);
  }
  if (filterKey === 'near') {
    return [...withCounts]
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
        return a.index - b.index;
      })
      .map((entry) => entry.bg);
  }
  if (filterKey === 'S' || filterKey === 'A' || filterKey === 'B' || filterKey === 'C') {
    return withCounts
      .filter((entry) => getBaseStageTier(entry.bg.tier) === filterKey)
      .map((entry) => entry.bg);
  }
  return withCounts.map((entry) => entry.bg);
}

function SynthesisPrismVault({ lang, guaranteedPrisms, disabled, pendingAction, onUsePrism }) {
  return (
    <section
      className="stage-prism-vault"
      data-prism-vault="true"
      aria-label={tx(lang, '확정 프리즘 보관함', 'Guaranteed Prism Vault')}
    >
      <div className="stage-prism-vault-head">
        <div className="stage-prism-vault-title-row">
          <Gem size={15} aria-hidden="true" />
          <strong>{tx(lang, '확정 프리즘 보관함', 'Synthesis Prism Vault')}</strong>
        </div>
        <span className="stage-prism-vault-note">
          {tx(
            lang,
            '같은 배경 10개마다 상위 기본 등급 프리즘 1개가 생겨요 (S, S+는 S 프리즘)',
            'Every 10 copies of a stage craft 1 higher base-tier prism (S and S+ give an S prism)'
          )}
        </span>
      </div>

      <div className="stage-prism-vault-grid">
        {GUARANTEED_PRISM_TIERS.map((tier) => {
          const count = Math.max(0, Math.floor(Number(guaranteedPrisms?.[tier]) || 0));
          const hasStock = count > 0;
          const isThisPending = pendingAction === `prism:${tier}`;
          const meta = PRISM_SLOT_META[tier];
          const tierSlug = tier.toLowerCase();
          return (
            <div
              key={tier}
              data-prism-slot={tier}
              data-prism-has-stock={hasStock ? 'true' : 'false'}
              className={`stage-prism-slot is-tier-${tierSlug} ${hasStock ? 'has-stock' : ''}`.trim()}
            >
              <div className="stage-prism-slot-top">
                <span className={`stage-tier-badge is-tier-${tierSlug}`}>{tier}</span>
                <strong
                  className="stage-prism-slot-count tabular-nums"
                  data-prism-count={tier}
                >
                  ×{count}
                </strong>
              </div>

              <div className="stage-prism-slot-copy">
                <strong className="stage-prism-slot-name">
                  {lang === 'en' ? meta.nameEn : meta.nameKo}
                </strong>
                <span className="stage-prism-slot-sub">
                  {lang === 'en' ? meta.subEn : meta.subKo}
                </span>
              </div>

              <button
                type="button"
                data-prism-use-btn={tier}
                disabled={disabled || !hasStock}
                aria-busy={isThisPending ? 'true' : undefined}
                className={`btn ${hasStock ? 'btn-primary' : 'btn-secondary'} btn-sm stage-prism-use-btn`}
                onClick={() => onUsePrism(tier)}
              >
                <span>
                  {isThisPending
                    ? tx(lang, '확인 중...', 'Confirming...')
                    : tx(lang, '사용하기', 'Use Prism')}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function StoreInventoryCard({
  bg,
  lang,
  unlocked,
  stackCount,
  isEquipped,
  isPlusLocked,
  onSelect,
}) {
  const title = lang === 'en' ? bg.nameEn : bg.nameKo;
  const baseTierLabel = getBaseStageTier(bg.tier);
  const tierSlug = tierToCssSlug(bg.tier);
  const progressPct = Math.min(100, Math.round((stackCount / SYNTHESIS_STACK_REQUIRED) * 100));

  return (
    <button
      type="button"
      data-store-collection-item={bg.id}
      data-bg-tier={bg.tier}
      data-bg-unlocked={unlocked ? 'true' : 'false'}
      data-bg-stack-count={String(stackCount)}
      className={[
        'stage-bg-card',
        `is-tier-${tierSlug}`,
        isEquipped ? 'is-equipped' : '',
        !unlocked ? 'is-locked' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={onSelect}
    >
      <div className="stage-bg-card-media">
        <img src={withPublicBaseUrl(bg.imageUrl)} alt={title} loading="lazy" />
        <span className={`stage-tier-badge is-tier-${tierSlug}`}>{bg.tier}</span>
        {unlocked && (
          <span
            className={`stage-bg-stack-badge tabular-nums ${
              stackCount >= 7 ? 'is-near-synthesis' : ''
            }`.trim()}
            data-store-stack-badge={bg.id}
          >
            ×{stackCount}
          </span>
        )}
        {isEquipped && (
          <span className="stage-bg-equipped-pill">
            <Check size={11} strokeWidth={2.8} aria-hidden="true" />
            <span>{tx(lang, '적용 중', 'Active')}</span>
          </span>
        )}
        {!unlocked && (
          <span className="stage-bg-lock-overlay is-compact" aria-hidden="true">
            <Lock size={14} />
          </span>
        )}
      </div>

      <div className="stage-bg-card-meta">
        <strong className="stage-bg-card-title">{title}</strong>
        <span className="stage-bg-card-sub">
          {unlocked
            ? isEquipped
              ? tx(lang, '현재 스테이지에 적용 중', 'Currently equipped')
              : tx(lang, '보유 중 · 탭해 바로 적용', 'Owned · Tap to equip')
            : isPlusLocked
              ? tx(
                  lang,
                  `${baseTierLabel}등급을 모두 모으면 등장`,
                  `Collect all base ${baseTierLabel}-Tier to unlock`
                )
              : tx(lang, '뽑기에서 획득 가능', 'Available in draw')}
        </span>

        <div className="stage-bg-stack-meter-wrap" data-store-stack-meter={bg.id}>
          <div className="stage-bg-stack-meter-head tabular-nums">
            <span>{tx(lang, '합성 스택', 'Synthesis')}</span>
            <span>
              {stackCount}/{SYNTHESIS_STACK_REQUIRED}
            </span>
          </div>
          <div className="stage-bg-stack-meter-track" aria-hidden="true">
            <div
              className={`stage-bg-stack-meter-fill is-tier-${tierSlug}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>
    </button>
  );
}

/**
 * In-App Stage Background Store, Synthesis Prism Vault & Inventory Stack Drawer (`StoreModal`)
 * - Launches Fullscreen 3D 4-Act Cinematic Portal (`GachaFullScreenPortal`) on draw or prism use
 * - Free Daily Draw (`0 i`), Paid Draw (`10 i`), Guaranteed Base-Tier Prism Draws (`0 i`)
 * - 10 identical copies automatically craft a higher base-tier Guaranteed Prism (no coin refund)
 */
export default function StoreModal({
  open,
  onClose,
  lang = 'ko',
  economyState,
  onPerformDraw,
  onPerformMultiDraw,
  onConsumePrism,
  onSelectBackground,
  onGoCalendar,
}) {
  const [portalOpen, setPortalOpen] = useState(false);
  const [activeOutcome, setActiveOutcome] = useState(null);
  const [activeBatch, setActiveBatch] = useState(null);
  const [lastOutcome, setLastOutcome] = useState(null);
  const [inventoryFilter, setInventoryFilter] = useState('all');
  const [pendingAction, setPendingAction] = useState(null);
  const [storeError, setStoreError] = useState('');
  const drawInFlightRef = useRef(false);
  const openRef = useRef(open);
  const isBusy = pendingAction !== null;

  useEffect(() => {
    openRef.current = open;
    if (!open) {
      setPortalOpen(false);
      setActiveOutcome(null);
      setActiveBatch(null);
      setStoreError('');
    }
  }, [open]);

  const iBalance = economyState?.iBalance ?? 0;
  const freeAvailable = hasFreeDailyDrawRemaining(economyState);
  const canPaidDraw = iBalance >= STORE_DRAW_COST_I;
  const canMultiDraw = iBalance >= STORE_MULTI_DRAW_COST_I;
  const unlockedSet = useMemo(
    () => new Set(economyState?.unlockedIds || ['c_atelier_plaster']),
    [economyState?.unlockedIds]
  );
  const equippedId = economyState?.equippedBackgroundId || 'c_atelier_plaster';
  const equippedBg = getStageBackgroundById(equippedId);
  const guaranteedPrisms = economyState?.guaranteedPrisms || { B: 0, A: 0, S: 0 };
  const totalPrisms = getTotalGuaranteedPrisms(economyState);

  const visibleBackgrounds = useMemo(
    () => filterAndSortInventory(inventoryFilter, unlockedSet, economyState?.ownedCounts),
    [inventoryFilter, unlockedSet, economyState?.ownedCounts]
  );

  const applySingleOutcome = (res) => {
    triggerHaptic('selection');
    setActiveBatch(null);
    setActiveOutcome(res);
    setLastOutcome(res);
    setPortalOpen(true);
  };

  const applyMultiOutcome = (res) => {
    if (!res.highlightOutcome) {
      triggerHaptic('warning');
      return;
    }
    triggerHaptic('heavy');
    setActiveBatch({
      results: res.results,
      craftedPrismsSummary: res.craftedPrismsSummary,
      newUnlockCount: res.newUnlockCount,
    });
    setActiveOutcome(res.highlightOutcome);
    setLastOutcome(res.highlightOutcome);
    setPortalOpen(true);
  };

  const handleActionFailure = (res) => {
    triggerHaptic('warning');
    setPortalOpen(false);
    setActiveOutcome(null);
    setActiveBatch(null);
    if (res?.errorMessage) {
      setStoreError(res.errorMessage);
    } else if (res?.txStatus === 'unreachable') {
      setStoreError(
        tx(
          lang,
          '서버에 연결하지 못해 결과를 확인하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.',
          'Could not reach the server to confirm this result. Please check your connection and try again.'
        )
      );
    } else if (res?.txStatus === 'refused') {
      setStoreError(
        tx(
          lang,
          '서버가 요청을 받아들이지 않아 아무것도 쓰지 않았어요. 최신 상태로 되돌렸어요.',
          'The server did not accept this request, so nothing was used. Your state has been restored to the server state.'
        )
      );
    }
  };

  const runStoreAction = (actionKey, invokeAction, onAccepted) => {
    if (drawInFlightRef.current) return;
    unlockGachaAudio();
    const maybeResult = invokeAction?.();
    if (!maybeResult) return;
    if (typeof maybeResult.then !== 'function') {
      setStoreError('');
      if (!maybeResult.ok) {
        handleActionFailure(maybeResult);
        return;
      }
      onAccepted(maybeResult);
      return;
    }
    drawInFlightRef.current = true;
    setPendingAction(actionKey);
    setStoreError('');
    Promise.resolve(maybeResult)
      .then((res) => {
        if (!openRef.current || !res) return;
        if (!res.ok) {
          handleActionFailure(res);
          return;
        }
        onAccepted(res);
      })
      .catch(() => {
        if (!openRef.current) return;
        handleActionFailure({ txStatus: 'unreachable' });
      })
      .finally(() => {
        drawInFlightRef.current = false;
        setPendingAction(null);
      });
  };

  const handleTriggerDraw = () =>
    runStoreAction('single', () => onPerformDraw?.(), applySingleOutcome);

  const handleTriggerMultiDraw = () =>
    runStoreAction('multi', () => onPerformMultiDraw?.(), applyMultiOutcome);

  const handleUsePrism = (prismTier) =>
    runStoreAction(`prism:${prismTier}`, () => onConsumePrism?.(prismTier), applySingleOutcome);

  const handleEquipFromPortal = (backgroundId) => {
    triggerHaptic('selection');
    onSelectBackground?.(backgroundId);
    setPortalOpen(false);
  };

  const handleKeepInVault = () => {
    triggerHaptic('selection');
    setPortalOpen(false);
  };

  const showcaseBg = lastOutcome?.background || equippedBg;
  const resolvedModalTheme =
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-theme') === 'light'
      ? 'light'
      : 'dark';

  const filterChips = [
    {
      key: 'all',
      label: tx(lang, `전체 (${STAGE_BACKGROUNDS.length})`, `All (${STAGE_BACKGROUNDS.length})`),
    },
    {
      key: 'owned',
      label: tx(lang, `보유 인벤토리 (${unlockedSet.size})`, `Owned (${unlockedSet.size})`),
    },
    {
      key: 'near',
      label: tx(lang, '합성 임박 순', 'Near Synthesis'),
    },
    { key: 'S', label: 'S / S+' },
    { key: 'A', label: 'A / A+' },
    { key: 'B', label: 'B / B+' },
    { key: 'C', label: 'C' },
  ];

  return (
    <>
      <ResponsiveSheetModal
        id="stage-store-modal"
        open={open}
        onClose={() => {
          if (!portalOpen) {
            onClose?.();
          }
        }}
        lang={lang}
        eyebrow={tx(lang, '아틀리에 스토어 · 스테이지 배경 뽑기', 'ATELIER STORE · STAGE GACHA')}
        title={tx(lang, '배경 스토어', 'Backdrop Store')}
        maxWidth={680}
      >
        <div
          className="stage-store-root"
          data-store-modal="true"
          data-store-phase={portalOpen ? 'cinematic' : lastOutcome ? 'revealed' : 'idle'}
        >
          {/* Currency Balance & Collection Summary Bar */}
          <div className="stage-store-balance-bar">
            <div className="stage-store-balance-pill" data-store-balance-pill="true">
              <span className="stage-currency-icon" aria-hidden="true">
                i
              </span>
              <div className="stage-store-balance-text">
                <span className="stage-store-balance-label">
                  {tx(lang, '보유 재화', 'Balance')}
                </span>
                <strong
                  className="stage-store-balance-value tabular-nums"
                  data-store-balance="true"
                >
                  {iBalance} i
                </strong>
              </div>
            </div>

            <div className="stage-store-owned-meta tabular-nums">
              <span>
                {tx(
                  lang,
                  `수집 ${unlockedSet.size}/${STAGE_BACKGROUNDS.length}종`,
                  `${unlockedSet.size}/${STAGE_BACKGROUNDS.length} Collected`
                )}
              </span>
              <span className="stage-store-dot-sep" aria-hidden="true">
                ·
              </span>
              <span>
                {tx(
                  lang,
                  `적용 중: ${equippedBg.tier} · ${equippedBg.nameKo}`,
                  `Equipped: ${equippedBg.tier} · ${equippedBg.nameEn}`
                )}
              </span>
            </div>
          </div>

          {storeError ? (
            <div
              role="alert"
              aria-live="assertive"
              data-store-error="true"
              style={{
                padding: '10px 12px',
                borderRadius: '12px',
                fontSize: '0.82rem',
                lineHeight: 1.45,
                color: 'var(--ink-primary, #f5f5f7)',
                background: 'rgba(220, 38, 38, 0.12)',
                border: '1px solid rgba(220, 38, 38, 0.4)',
              }}
            >
              {storeError}
            </div>
          ) : null}

          {/* Guaranteed Synthesis Prism Vault */}
          <SynthesisPrismVault
            lang={lang}
            guaranteedPrisms={guaranteedPrisms}
            disabled={portalOpen || isBusy}
            pendingAction={pendingAction}
            onUsePrism={handleUsePrism}
          />

          {/* Hero 3D Showcase Capsule + Draw Controls */}
          <div className="stage-store-hero-card is-phase-idle">
            <SilentStageErrorBoundary
              fallback={<div className="store-three-gacha-stage" aria-hidden="true" />}
            >
              <Suspense fallback={<div className="store-three-gacha-stage" aria-hidden="true" />}>
                <StoreThreeGachaStage
                  phase={lastOutcome ? 'revealed' : 'idle'}
                  activeTier={showcaseBg.tier}
                  isOutdoor={Boolean(showcaseBg.isOutdoor)}
                  theme={resolvedModalTheme}
                />
              </Suspense>
            </SilentStageErrorBoundary>

            <div className="stage-store-idle-content">
              <div className="stage-store-idle-icon" aria-hidden="true">
                <Store size={22} />
              </div>
              <div className="stage-store-idle-copy">
                <strong>
                  {tx(
                    lang,
                    '건축 스테이지 배경 뽑기',
                    'Collect Architectural Studio Stages'
                  )}
                </strong>
                <p>
                  {tx(
                    lang,
                    `매일 1회 무료 뽑기와 출석으로 모은 i 코인으로 ${STAGE_BACKGROUNDS.length}종의 배경을 모아 보세요. 10연속 뽑기는 10% 할인된 ${STORE_MULTI_DRAW_COST_I} i로 이용할 수 있고, 같은 배경 10개마다 상위 기본 등급 확정 프리즘이 생겨요 (S, S+는 S 프리즘).`,
                    `Claim 1 free draw each day or spend i coins to collect all ${STAGE_BACKGROUNDS.length} backdrops. Draw 10× for ${STORE_MULTI_DRAW_COST_I} i (10% off), and every 10 copies of a stage craft a higher base-tier Guaranteed Prism (S and S+ give an S prism).`
                  )}
                </p>
              </div>
            </div>

            <div className="stage-store-action-footer">
              <div className="stage-store-odds-row tabular-nums" aria-label="Drop rates">
                {(['S', 'A', 'B', 'C']).map((t) => {
                  const plusTier =
                    t === 'S' ? 'S+' : t === 'A' ? 'A+' : t === 'B' ? 'B+' : null;
                  const plusEligible =
                    plusTier !== null && isPlusTierEligibleForDraw(plusTier, unlockedSet);
                  return (
                    <span key={t} className={`stage-odds-chip is-tier-${t.toLowerCase()}`}>
                      <strong>{plusEligible ? `${t}/${t}+` : t}</strong> {TIER_DROP_RATES[t]}%
                    </span>
                  );
                })}
              </div>

              <div className="stage-store-cta-row">
                <button
                  type="button"
                  data-store-draw-btn="true"
                  disabled={portalOpen || isBusy || (!freeAvailable && !canPaidDraw)}
                  aria-busy={pendingAction === 'single' ? 'true' : undefined}
                  className={`btn btn-primary stage-store-draw-btn tabular-nums ${
                    freeAvailable ? 'is-free-draw' : ''
                  }`}
                  onClick={handleTriggerDraw}
                >
                  {pendingAction === 'single' ? (
                    <>
                      <Sparkles size={16} aria-hidden="true" />
                      <span>{tx(lang, '확인 중...', 'Confirming...')}</span>
                    </>
                  ) : freeAvailable ? (
                    <>
                      <Gift size={16} aria-hidden="true" />
                      <span>{tx(lang, '오늘의 무료 뽑기 (0 i)', 'Free Daily Draw (0 i)')}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} aria-hidden="true" />
                      <span>
                        {tx(
                          lang,
                          `1회 뽑기 · ${STORE_DRAW_COST_I} i`,
                          `Draw 1× · ${STORE_DRAW_COST_I} i`
                        )}
                      </span>
                    </>
                  )}
                </button>

                {onPerformMultiDraw ? (
                  <button
                    type="button"
                    data-store-multi-draw-btn="true"
                    disabled={portalOpen || isBusy || !canMultiDraw}
                    aria-busy={pendingAction === 'multi' ? 'true' : undefined}
                    className="btn btn-secondary stage-store-multi-draw-btn tabular-nums"
                    onClick={handleTriggerMultiDraw}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    <span>
                      {pendingAction === 'multi'
                        ? tx(lang, '확인 중...', 'Confirming...')
                        : tx(
                            lang,
                            `10연속 뽑기 · ${STORE_MULTI_DRAW_COST_I} i`,
                            `Draw 10× · ${STORE_MULTI_DRAW_COST_I} i`
                          )}
                    </span>
                    {pendingAction !== 'multi' ? (
                      <span className="stage-store-discount-badge">
                        {tx(lang, '10% 할인', '10% OFF')}
                      </span>
                    ) : null}
                  </button>
                ) : null}

                {!portalOpen && !isBusy && !freeAvailable && !canPaidDraw && (
                  <button
                    type="button"
                    data-store-go-calendar="true"
                    className="btn btn-secondary btn-sm stage-store-calendar-btn"
                    onClick={() => {
                      triggerHaptic('selection');
                      onClose?.();
                      onGoCalendar?.();
                    }}
                  >
                    <Calendar size={14} aria-hidden="true" />
                    <span>{tx(lang, '출석 체크로 i 받기', 'Earn i via Check-In')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Stage Inventory Stack Grid & Filter Bar */}
          <div className="stage-store-catalog-head">
            <strong>
              {tx(
                lang,
                `배경 인벤토리 (${STAGE_BACKGROUNDS.length}종)`,
                `Stage Inventory (${STAGE_BACKGROUNDS.length})`
              )}
            </strong>
            <span className="tabular-nums">
              {tx(
                lang,
                '같은 배경 10개를 모으면 상위 기본 등급 확정 프리즘으로 바뀌어요 (S, S+는 S 프리즘)',
                '10 copies of a stage craft a higher base-tier Guaranteed Prism (S and S+ give an S prism)'
              )}
            </span>
          </div>

          <div
            className="stage-inventory-filter-bar"
            role="tablist"
            data-store-inventory-filters="true"
            aria-label={tx(lang, '배경 인벤토리 필터', 'Stage inventory filters')}
          >
            {filterChips.map((chip) => {
              const active = inventoryFilter === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-store-filter={chip.key}
                  className={`stage-inventory-filter-chip tabular-nums ${
                    active ? 'is-active' : ''
                  }`.trim()}
                  onClick={() => {
                    triggerHaptic('selection');
                    setInventoryFilter(chip.key);
                  }}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {visibleBackgrounds.length === 0 ? (
            <div className="stage-inventory-empty">
              {tx(
                lang,
                '조건에 맞는 스테이지 배경이 아직 없습니다.',
                'No stage backdrops match this filter yet.'
              )}
            </div>
          ) : (
            <div className="stage-bg-grid is-store-grid">
              {visibleBackgrounds.map((bg) => {
                const unlocked = unlockedSet.has(bg.id);
                const stackCount = getBackgroundStackCount(economyState, bg.id);
                const isEquipped = bg.id === equippedId;
                const isPlusLocked =
                  !unlocked &&
                  isPlusStageTier(bg.tier) &&
                  !isPlusTierEligibleForDraw(bg.tier, unlockedSet);
                return (
                  <StoreInventoryCard
                    key={bg.id}
                    bg={bg}
                    lang={lang}
                    unlocked={unlocked}
                    stackCount={stackCount}
                    isEquipped={isEquipped}
                    isPlusLocked={isPlusLocked}
                    onSelect={() => {
                      if (unlocked) {
                        triggerHaptic('selection');
                        onSelectBackground?.(bg.id);
                      } else {
                        triggerHaptic('warning');
                      }
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>
      </ResponsiveSheetModal>

      {portalOpen && activeOutcome ? (
        <GachaPortalErrorBoundary
          lang={lang}
          outcome={activeOutcome}
          batchResults={activeBatch?.results ?? null}
          craftedPrismsSummary={activeBatch?.craftedPrismsSummary ?? null}
          onEquipBackground={handleEquipFromPortal}
          onKeepInVault={handleKeepInVault}
        >
          <Suspense fallback={<GachaPortalLoadingBackdrop lang={lang} onClose={handleKeepInVault} />}>
            <GachaFullScreenPortal
              open
              lang={lang}
              outcome={activeOutcome}
              batchResults={activeBatch?.results ?? null}
              craftedPrismsSummary={activeBatch?.craftedPrismsSummary ?? null}
              newUnlockCount={activeBatch?.newUnlockCount ?? 0}
              equippedBackgroundId={equippedId}
              iBalance={iBalance}
              totalPrisms={totalPrisms}
              freeDrawAvailable={freeAvailable}
              drawCostI={STORE_DRAW_COST_I}
              multiDrawCostI={STORE_MULTI_DRAW_COST_I}
              onEquipBackground={handleEquipFromPortal}
              onKeepInVault={handleKeepInVault}
              onRedraw={handleTriggerDraw}
              onRedrawMulti={onPerformMultiDraw ? handleTriggerMultiDraw : undefined}
            />
          </Suspense>
        </GachaPortalErrorBoundary>
      ) : null}
    </>
  );
}
