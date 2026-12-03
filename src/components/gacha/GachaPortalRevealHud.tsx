import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Check, Gem, Gift, Layers, RotateCw, Sparkles } from 'lucide-react';
import {
  type GachaRollOutcome,
  type GuaranteedPrismTier,
  STORE_MULTI_DRAW_COST_I,
  SYNTHESIS_STACK_REQUIRED,
  resolveSynthesisPrismTier,
  tierToCssSlug,
} from '../../utils/stageBackgroundCatalog.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import {
  type GachaTierPalette,
  getPrismTierMeta,
  resolveGachaTierPalette,
} from '../../three/gacha/gachaTierPalette.ts';
import GachaMultiRevealGrid from './GachaMultiRevealGrid.tsx';
import './GachaHoloCard.css';

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function resolveDrawSourceKicker(outcome: GachaRollOutcome, lang: string, isMulti: boolean): string {
  if (isMulti) {
    return tx(lang, '10연속 뽑기 · 90 i', '10× Multi-Draw · 90 i');
  }
  if (outcome.usedPrismTier) {
    const meta = getPrismTierMeta(outcome.usedPrismTier);
    return tx(lang, `${meta.nameKo} 확정`, `${meta.nameEn} Draw`);
  }
  if (outcome.usedFreeDraw) {
    return tx(lang, '오늘의 무료 뽑기', 'Daily Free Draw');
  }
  return tx(lang, '스테이지 배경 뽑기', 'Stage Draw');
}

function resolveBalanceSummaryText(
  lang: string,
  iBalance: number,
  drawCostI: number,
  multiDrawCostI: number,
  freeDrawAvailable: boolean
): string {
  if (freeDrawAvailable) {
    return tx(
      lang,
      `남은 재화 ${iBalance} i · 오늘 무료 1회 남음 · 10연속 ${multiDrawCostI} i (10% 할인)`,
      `Balance ${iBalance} i · 1 free draw ready · 10× ${multiDrawCostI} i (10% OFF)`
    );
  }
  if (iBalance >= multiDrawCostI) {
    return tx(
      lang,
      `남은 재화 ${iBalance} i · 10연속 뽑기 10% 할인 적용`,
      `Balance ${iBalance} i · 10× multi-draw saves 10%`
    );
  }
  if (iBalance >= drawCostI) {
    const needed = Math.max(0, multiDrawCostI - iBalance);
    return tx(
      lang,
      `남은 재화 ${iBalance} i · 10연속까지 ${needed} i 더 필요`,
      `Balance ${iBalance} i · ${needed} i more for 10× draw`
    );
  }
  return tx(
    lang,
    `남은 재화 ${iBalance} i · 1회 ${drawCostI} i / 10연속 ${multiDrawCostI} i 필요`,
    `Balance ${iBalance} i · Need ${drawCostI} i (1×) / ${multiDrawCostI} i (10×)`
  );
}

export interface GachaPortalRevealHudProps {
  lang: string;
  outcome: GachaRollOutcome;
  batchResults?: readonly GachaRollOutcome[] | null;
  craftedPrismsSummary?: Record<GuaranteedPrismTier, number> | null;
  newUnlockCount?: number;
  palette: GachaTierPalette;
  tierSlug: string;
  equippedBackgroundId: string;
  iBalance: number;
  freeDrawAvailable: boolean;
  drawCostI: number;
  multiDrawCostI?: number;
  onEquipBackground: (backgroundId: string) => void;
  onKeepInVault: () => void;
  onRedraw: () => void;
  onRedrawMulti?: () => void;
}

interface PortalTiltCardProps {
  imageUrl: string;
  title: string;
  tierSlug: string;
  tierCode: string;
  isOutdoor: boolean;
  isRainbowPrism: boolean;
  lang: string;
}

function PortalTiltCard({
  imageUrl,
  title,
  tierSlug,
  tierCode,
  isOutdoor,
  isRainbowPrism,
  lang,
}: PortalTiltCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);

  const handlePointerMove = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el || prefersReducedMotionNow()) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    el.style.setProperty('--tilt-rx', `${((0.5 - ny) * 16).toFixed(2)}deg`);
    el.style.setProperty('--tilt-ry', `${((nx - 0.5) * 18).toFixed(2)}deg`);
    el.style.setProperty('--glare-x', `${(nx * 100).toFixed(1)}%`);
    el.style.setProperty('--glare-y', `${(ny * 100).toFixed(1)}%`);
  }, []);

  const handlePointerLeave = useCallback(() => {
    const el = cardRef.current;
    if (!el) return;
    el.style.setProperty('--tilt-rx', '0deg');
    el.style.setProperty('--tilt-ry', '0deg');
    el.style.setProperty('--glare-x', '50%');
    el.style.setProperty('--glare-y', '32%');
  }, []);

  return (
    <div className="gacha-portal-card-stage">
      <div
        ref={cardRef}
        className={`gacha-portal-card is-flip-reveal is-tier-${tierSlug}${isRainbowPrism ? ' is-rainbow-prism' : ''}`}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        <div className="gacha-portal-card-bevel" aria-hidden="true" />
        <img
          src={withPublicBaseUrl(imageUrl)}
          alt={title}
          className="gacha-portal-card-img"
          draggable={false}
        />
        <div className="gacha-portal-card-holo" aria-hidden="true" />
        <div className="gacha-portal-card-sparkle" aria-hidden="true" />
        <div className="gacha-portal-card-glare" aria-hidden="true" />
        {isOutdoor ? (
          <span className="gacha-portal-outdoor-pill">
            {tx(lang, '날씨 연동 오픈 스카이', 'Weather-Active Open Sky')}
          </span>
        ) : null}
        <span className="gacha-portal-card-corner-tier tabular-nums" aria-hidden="true">
          {tierCode}
        </span>
      </div>
    </div>
  );
}

export default function GachaPortalRevealHud({
  lang,
  outcome,
  batchResults = null,
  craftedPrismsSummary = null,
  newUnlockCount = 0,
  palette,
  tierSlug,
  equippedBackgroundId,
  iBalance,
  freeDrawAvailable,
  drawCostI,
  multiDrawCostI = STORE_MULTI_DRAW_COST_I,
  onEquipBackground,
  onKeepInVault,
  onRedraw,
  onRedrawMulti,
}: GachaPortalRevealHudProps) {
  const isMulti = Boolean(batchResults && batchResults.length > 1);
  const defaultIndex = useMemo(() => {
    if (!batchResults || batchResults.length === 0) return 0;
    const found = batchResults.indexOf(outcome);
    return found >= 0 ? found : 0;
  }, [batchResults, outcome]);

  const [selectionState, setSelectionState] = useState<{
    batchRef: readonly GachaRollOutcome[] | null;
    index: number;
  }>({ batchRef: batchResults, index: defaultIndex });

  const selectedIndex =
    selectionState.batchRef === batchResults ? selectionState.index : defaultIndex;

  const activeEntry =
    isMulti && batchResults && batchResults[selectedIndex] ? batchResults[selectedIndex] : outcome;
  const bg = activeEntry.background;
  const activePalette = isMulti ? resolveGachaTierPalette(bg.tier) : palette;
  const activeTierSlug = isMulti ? tierToCssSlug(bg.tier) : tierSlug;
  const title = lang === 'en' ? bg.nameEn : bg.nameKo;
  const subtitle = lang === 'en' ? bg.subtitleEn : bg.subtitleKo;
  const isSynthesized = activeEntry.craftedPrismTier !== null;
  const displayCount = isSynthesized ? SYNTHESIS_STACK_REQUIRED : activeEntry.newStackCount;
  const fillPct = Math.min(100, Math.round((displayCount / SYNTHESIS_STACK_REQUIRED) * 100));
  const nextPrismTier = resolveSynthesisPrismTier(bg.tier);
  const craftedMeta = activeEntry.craftedPrismTier
    ? getPrismTierMeta(activeEntry.craftedPrismTier)
    : null;
  const isAlreadyEquipped = equippedBackgroundId === bg.id;
  const canSingleRedraw = freeDrawAvailable || iBalance >= drawCostI;
  const canMultiRedraw = Boolean(onRedrawMulti) && iBalance >= multiDrawCostI;

  return (
    <div
      className={`gacha-portal-reveal-layer${isMulti ? ' is-multi-reveal' : ''}`}
      data-store-draw-result="true"
      data-gacha-multi-result={isMulti ? 'true' : undefined}
    >
      {isMulti && batchResults ? (
        <GachaMultiRevealGrid
          lang={lang}
          results={batchResults}
          selectedIndex={selectedIndex}
          craftedPrismsSummary={craftedPrismsSummary ?? { B: 0, A: 0, S: 0 }}
          newUnlockCount={newUnlockCount}
          onSelectIndex={(idx) => setSelectionState({ batchRef: batchResults, index: idx })}
        />
      ) : (
        <PortalTiltCard
          imageUrl={bg.imageUrl}
          title={title}
          tierSlug={activeTierSlug}
          tierCode={bg.tier}
          isOutdoor={bg.isOutdoor}
          isRainbowPrism={activePalette.isRainbowPrism}
          lang={lang}
        />
      )}

      <div className={`gacha-portal-dock${isMulti ? ' is-multi-dock' : ''}`}>
        <div className="gacha-portal-dock-header">
          <span className={`stage-tier-badge is-large is-tier-${activeTierSlug}`}>
            {bg.tier} TIER
          </span>
          <span className="gacha-portal-kicker">
            {resolveDrawSourceKicker(activeEntry, lang, isMulti)}
          </span>
          {activeEntry.isNewUnlock ? (
            <span className="gacha-portal-new-pill">
              <Sparkles size={12} aria-hidden="true" />
              <span>{tx(lang, '신규 공간 해금', 'New Stage Unlocked')}</span>
            </span>
          ) : null}
        </div>

        <h2 className="gacha-portal-title">{title}</h2>
        <p className="gacha-portal-subtitle">{subtitle}</p>

        <div
          className={`gacha-stack-gauge${isSynthesized ? ' is-synthesized' : ''}`}
          data-gacha-stack-gauge="true"
        >
          <div className="gacha-stack-gauge-row tabular-nums">
            <span className="gacha-stack-gauge-label">
              <Layers size={13} aria-hidden="true" />
              <span>
                {tx(
                  lang,
                  `보유 ${displayCount} / ${SYNTHESIS_STACK_REQUIRED}`,
                  `Owned ${displayCount} / ${SYNTHESIS_STACK_REQUIRED}`
                )}
              </span>
            </span>
            <span className="gacha-stack-gauge-hint">
              {isSynthesized
                ? tx(lang, '10 / 10 합성 완료', '10 / 10 Synthesis Complete')
                : tx(
                    lang,
                    `10개 모이면 ${nextPrismTier}등급 프리즘 변환`,
                    `10 copies craft a ${nextPrismTier}-Tier Prism`
                  )}
            </span>
          </div>
          <div className="gacha-stack-gauge-track" aria-hidden="true">
            <div
              className="gacha-stack-gauge-fill"
              style={{
                width: `${fillPct}%`,
                background:
                  isSynthesized && craftedMeta ? craftedMeta.cssHex : activePalette.cssPrimary,
              }}
            />
          </div>
        </div>

        {!isMulti && craftedMeta && activeEntry.craftedPrismTier ? (
          <div
            className="gacha-synthesis-banner"
            data-gacha-synthesis-banner="true"
            style={
              {
                '--prism-accent': craftedMeta.cssHex,
                '--prism-accent-secondary': craftedMeta.cssSecondaryHex,
              } as CSSProperties
            }
          >
            <span className="gacha-synthesis-icon" aria-hidden="true">
              <Gem size={16} />
            </span>
            <div className="gacha-synthesis-copy">
              <strong>
                {tx(
                  lang,
                  `${activeEntry.craftedPrismTier}등급 확정 공간 프리즘 획득!`,
                  `${activeEntry.craftedPrismTier}-Tier Guaranteed Prism Crafted!`
                )}
              </strong>
              <span>
                {tx(
                  lang,
                  `${craftedMeta.nameKo} 1개가 보관함에 추가되었습니다.`,
                  `1 ${craftedMeta.nameEn} added to your vault.`
                )}
              </span>
            </div>
          </div>
        ) : null}

        <div className="gacha-portal-actions">
          <button
            type="button"
            className="gacha-portal-btn is-primary tabular-nums"
            data-store-equip-drawn="true"
            data-gacha-equip-btn="true"
            onClick={() => {
              void triggerHaptic('selection');
              onEquipBackground(bg.id);
            }}
          >
            <Check size={16} strokeWidth={2.6} aria-hidden="true" />
            <span>
              {isAlreadyEquipped
                ? tx(lang, '현재 착용 중', 'Currently Equipped')
                : isMulti
                  ? tx(lang, '선택 배경 착용하기', 'Equip Selected')
                  : tx(lang, '바로 착용하기', 'Equip Now')}
            </span>
          </button>

          <button
            type="button"
            className="gacha-portal-btn is-secondary"
            data-gacha-keep-btn="true"
            onClick={() => {
              void triggerHaptic('light');
              onKeepInVault();
            }}
          >
            <span>
              {isMulti
                ? tx(lang, '모두 보관함에 넣기', 'Keep All in Vault')
                : tx(lang, '보관함에 넣기', 'Keep in Vault')}
            </span>
          </button>

          <button
            type="button"
            className="gacha-portal-btn is-redraw tabular-nums"
            data-gacha-redraw-btn="true"
            disabled={!canSingleRedraw}
            onClick={() => {
              if (!canSingleRedraw) return;
              void triggerHaptic('medium');
              onRedraw();
            }}
          >
            {freeDrawAvailable ? (
              <Gift size={15} aria-hidden="true" />
            ) : (
              <RotateCw size={15} aria-hidden="true" />
            )}
            <span>
              {freeDrawAvailable
                ? tx(lang, '무료 뽑기 · 0 i', 'Free Draw · 0 i')
                : tx(lang, `1회 더 뽑기 · ${drawCostI} i`, `Draw 1× · ${drawCostI} i`)}
            </span>
          </button>

          {onRedrawMulti ? (
            <button
              type="button"
              className="gacha-portal-btn is-redraw-multi tabular-nums"
              data-gacha-redraw-multi-btn="true"
              disabled={!canMultiRedraw}
              onClick={() => {
                if (!canMultiRedraw) return;
                void triggerHaptic('heavy');
                onRedrawMulti();
              }}
            >
              <Sparkles size={15} aria-hidden="true" />
              <span>
                {tx(lang, `10연속 뽑기 · ${multiDrawCostI} i`, `Draw 10× · ${multiDrawCostI} i`)}
              </span>
              <span className="gacha-discount-pill">{tx(lang, '10% 할인', '10% OFF')}</span>
            </button>
          ) : null}
        </div>

        <p className="gacha-portal-balance-summary tabular-nums" data-gacha-balance-summary="true">
          {resolveBalanceSummaryText(lang, iBalance, drawCostI, multiDrawCostI, freeDrawAvailable)}
        </p>
      </div>
    </div>
  );
}
