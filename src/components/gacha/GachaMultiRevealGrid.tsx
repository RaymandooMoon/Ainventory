import type { CSSProperties } from 'react';
import { Gem, Sparkles } from 'lucide-react';
import {
  GUARANTEED_PRISM_TIERS,
  SYNTHESIS_STACK_REQUIRED,
  type GachaRollOutcome,
  type GuaranteedPrismTier,
  tierToCssSlug,
} from '../../utils/stageBackgroundCatalog.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic, withPublicBaseUrl } from '../../utils/nativeBridge.ts';
import { getPrismTierMeta, resolveGachaTierPalette } from '../../three/gacha/gachaTierPalette.ts';

export interface GachaMultiRevealGridProps {
  lang: string;
  results: readonly GachaRollOutcome[];
  selectedIndex: number;
  craftedPrismsSummary: Record<GuaranteedPrismTier, number>;
  newUnlockCount: number;
  onSelectIndex: (index: number) => void;
}

function summarizeCraftedPrisms(
  summary: Record<GuaranteedPrismTier, number>
): Array<{ tier: GuaranteedPrismTier; count: number }> {
  return GUARANTEED_PRISM_TIERS.filter((tier) => (summary[tier] ?? 0) > 0).map((tier) => ({
    tier,
    count: summary[tier],
  }));
}

export default function GachaMultiRevealGrid({
  lang,
  results,
  selectedIndex,
  craftedPrismsSummary,
  newUnlockCount,
  onSelectIndex,
}: GachaMultiRevealGridProps) {
  const craftedList = summarizeCraftedPrisms(craftedPrismsSummary);
  const topCraftedTier = craftedList.length > 0 ? craftedList[craftedList.length - 1].tier : null;
  const topCraftedMeta = topCraftedTier ? getPrismTierMeta(topCraftedTier) : null;

  return (
    <div className="gacha-multi-stage" data-gacha-multi-stage="true">
      <div className="gacha-multi-summary-bar tabular-nums">
        <span className="gacha-multi-count-pill">
          <Sparkles size={13} aria-hidden="true" />
          <span>{tx(lang, `${results.length}연속 뽑기 결과`, `${results.length}× Draw Results`)}</span>
        </span>
        {newUnlockCount > 0 ? (
          <span className="gacha-multi-new-summary">
            {tx(lang, `신규 해금 ${newUnlockCount}종`, `${newUnlockCount} New Unlocked`)}
          </span>
        ) : (
          <span className="gacha-multi-stack-summary">
            {tx(lang, '카드를 눌러 바로 착용할 배경 선택', 'Tap any stage to equip')}
          </span>
        )}
      </div>

      <div
        className="gacha-multi-grid"
        role="listbox"
        aria-label={tx(lang, '10연속 뽑기 획득 배경 목록', '10-draw stage results')}
        data-gacha-multi-grid="true"
      >
        {results.map((entry, idx) => {
          const bg = entry.background;
          const title = lang === 'en' ? bg.nameEn : bg.nameKo;
          const tierSlug = tierToCssSlug(bg.tier);
          const palette = resolveGachaTierPalette(bg.tier);
          const isSelected = idx === selectedIndex;
          const crafted = entry.craftedPrismTier !== null;
          const stackLabel = crafted
            ? `${SYNTHESIS_STACK_REQUIRED}/${SYNTHESIS_STACK_REQUIRED}`
            : `${entry.newStackCount}/${SYNTHESIS_STACK_REQUIRED}`;

          return (
            <button
              key={`${bg.id}-${idx}`}
              type="button"
              role="option"
              aria-selected={isSelected}
              data-gacha-multi-card-index={String(idx)}
              data-gacha-multi-card-id={bg.id}
              data-gacha-multi-card-tier={bg.tier}
              className={[
                'gacha-multi-card',
                `is-tier-${tierSlug}`,
                palette.isRainbowPrism ? 'is-rainbow-prism' : '',
                isSelected ? 'is-selected' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={
                {
                  '--card-idx': idx,
                  '--card-tier-color': palette.cssPrimary,
                  '--card-tier-glow': palette.cssGlowRgba,
                } as CSSProperties
              }
              onClick={() => {
                void triggerHaptic('selection');
                onSelectIndex(idx);
              }}
            >
              <div className="gacha-multi-card-media">
                <img
                  src={withPublicBaseUrl(bg.imageUrl)}
                  alt={title}
                  className="gacha-multi-card-img"
                  draggable={false}
                />
                <span className={`stage-tier-badge is-mini is-tier-${tierSlug}`}>{bg.tier}</span>
                {entry.isNewUnlock ? (
                  <span className="gacha-multi-card-new">NEW</span>
                ) : null}
                {crafted ? (
                  <span
                    className="gacha-multi-card-prism-pill tabular-nums"
                    title={tx(
                      lang,
                      `${entry.craftedPrismTier}등급 프리즘 획득`,
                      `${entry.craftedPrismTier}-Tier Prism Crafted`
                    )}
                  >
                    <Gem size={10} aria-hidden="true" />
                    <span>{entry.craftedPrismTier}</span>
                  </span>
                ) : null}
              </div>
              <div className="gacha-multi-card-meta">
                <span className="gacha-multi-card-name">{title}</span>
                <span className="gacha-multi-card-stack tabular-nums">{stackLabel}</span>
              </div>
            </button>
          );
        })}
      </div>

      {craftedList.length > 0 && topCraftedMeta ? (
        <div
          className="gacha-synthesis-banner is-multi-banner"
          data-gacha-synthesis-banner="true"
          style={
            {
              '--prism-accent': topCraftedMeta.cssHex,
              '--prism-accent-secondary': topCraftedMeta.cssSecondaryHex,
            } as CSSProperties
          }
        >
          <span className="gacha-synthesis-icon" aria-hidden="true">
            <Gem size={16} />
          </span>
          <div className="gacha-synthesis-copy tabular-nums">
            <strong>
              {tx(lang, '10스택 확정 공간 프리즘 획득!', 'Guaranteed Spatial Prisms Crafted!')}
            </strong>
            <span>
              {craftedList
                .map(({ tier, count }) =>
                  tx(lang, `${tier}등급 프리즘 +${count}`, `${tier}-Tier Prism +${count}`)
                )
                .join(' · ')}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
