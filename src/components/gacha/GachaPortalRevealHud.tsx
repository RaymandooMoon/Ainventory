import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useRef,
} from 'react';
import { Check, Gem, Gift, Layers, RotateCw, Sparkles } from 'lucide-react';
import {
  type GachaRollOutcome,
  SYNTHESIS_STACK_REQUIRED,
  resolveSynthesisPrismTier,
} from '../../utils/stageBackgroundCatalog.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import {
  type GachaTierPalette,
  getPrismTierMeta,
} from '../../three/gacha/gachaTierPalette.ts';

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function resolveDrawSourceKicker(outcome: GachaRollOutcome, lang: string): string {
  if (outcome.usedPrismTier) {
    const meta = getPrismTierMeta(outcome.usedPrismTier);
    return tx(lang, `${meta.nameKo} 확정`, `${meta.nameEn} Draw`);
  }
  if (outcome.usedFreeDraw) {
    return tx(lang, '오늘의 무료 뽑기', 'Daily Free Draw');
  }
  return tx(lang, '스테이지 배경 뽑기', 'Stage Draw');
}

export interface GachaPortalRevealHudProps {
  lang: string;
  outcome: GachaRollOutcome;
  palette: GachaTierPalette;
  tierSlug: string;
  equippedBackgroundId: string;
  iBalance: number;
  freeDrawAvailable: boolean;
  drawCostI: number;
  onEquipBackground: (backgroundId: string) => void;
  onKeepInVault: () => void;
  onRedraw: () => void;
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
    el.style.setProperty('--tilt-rx', `${((0.5 - ny) * 14).toFixed(2)}deg`);
    el.style.setProperty('--tilt-ry', `${((nx - 0.5) * 16).toFixed(2)}deg`);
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
        className={`gacha-portal-card is-tier-${tierSlug}${isRainbowPrism ? ' is-rainbow-prism' : ''}`}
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
  palette,
  tierSlug,
  equippedBackgroundId,
  iBalance,
  freeDrawAvailable,
  drawCostI,
  onEquipBackground,
  onKeepInVault,
  onRedraw,
}: GachaPortalRevealHudProps) {
  const bg = outcome.background;
  const title = lang === 'en' ? bg.nameEn : bg.nameKo;
  const subtitle = lang === 'en' ? bg.subtitleEn : bg.subtitleKo;
  const isSynthesized = outcome.craftedPrismTier !== null;
  const displayCount = isSynthesized ? SYNTHESIS_STACK_REQUIRED : outcome.newStackCount;
  const fillPct = Math.min(100, Math.round((displayCount / SYNTHESIS_STACK_REQUIRED) * 100));
  const nextPrismTier = resolveSynthesisPrismTier(bg.tier);
  const craftedMeta = outcome.craftedPrismTier ? getPrismTierMeta(outcome.craftedPrismTier) : null;
  const isAlreadyEquipped = equippedBackgroundId === bg.id;
  const canRedraw = freeDrawAvailable || iBalance >= drawCostI;

  return (
    <div className="gacha-portal-reveal-layer" data-store-draw-result="true">
      <PortalTiltCard
        imageUrl={bg.imageUrl}
        title={title}
        tierSlug={tierSlug}
        tierCode={bg.tier}
        isOutdoor={bg.isOutdoor}
        isRainbowPrism={palette.isRainbowPrism}
        lang={lang}
      />

      <div className="gacha-portal-dock">
        <div className="gacha-portal-dock-header">
          <span className={`stage-tier-badge is-large is-tier-${tierSlug}`}>{bg.tier} TIER</span>
          <span className="gacha-portal-kicker">{resolveDrawSourceKicker(outcome, lang)}</span>
          {outcome.isNewUnlock ? (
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
                background: isSynthesized && craftedMeta ? craftedMeta.cssHex : palette.cssPrimary,
              }}
            />
          </div>
        </div>

        {craftedMeta && outcome.craftedPrismTier ? (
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
                  `${outcome.craftedPrismTier}등급 확정 공간 프리즘 획득!`,
                  `${outcome.craftedPrismTier}-Tier Guaranteed Prism Crafted!`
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
            <span>{tx(lang, '보관함에 넣기', 'Keep in Vault')}</span>
          </button>

          {canRedraw ? (
            <button
              type="button"
              className="gacha-portal-btn is-redraw tabular-nums"
              data-gacha-redraw-btn="true"
              onClick={() => {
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
                  ? tx(lang, '무료 뽑기 (0 i)', 'Free Draw (0 i)')
                  : tx(lang, `한 번 더 뽑기 · ${drawCostI} i`, `Draw Again · ${drawCostI} i`)}
              </span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
