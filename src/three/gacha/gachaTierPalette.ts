import * as THREE from 'three';
import type {
  GuaranteedPrismTier,
  StageBackgroundTier,
} from '../../utils/stageBackgroundCatalog.ts';

export type GachaRarityKey =
  | 'normal'
  | 'magic'
  | 'magic_plus'
  | 'set'
  | 'set_plus'
  | 'unique'
  | 'transcendent';

export interface GachaTierPalette {
  readonly tier: StageBackgroundTier;
  readonly rarityKey: GachaRarityKey;
  readonly labelKo: string;
  readonly labelEn: string;
  readonly primaryHex: number;
  readonly secondaryHex: number;
  readonly metalHex: number;
  readonly cssPrimary: string;
  readonly cssSecondary: string;
  readonly cssGlowRgba: string;
  readonly glowIntensity: number;
  readonly particleCount: number;
  readonly isRainbowPrism: boolean;
  readonly spectralStops?: readonly number[];
}

export interface GachaFakeoutDecision {
  readonly isFakeout: boolean;
  readonly disguiseTier: StageBackgroundTier | null;
  readonly hasThirdStageAwakening: boolean;
}

export interface PrismTierMeta {
  readonly tier: GuaranteedPrismTier;
  readonly nameKo: string;
  readonly nameEn: string;
  readonly shortKo: string;
  readonly shortEn: string;
  readonly cssHex: string;
  readonly cssSecondaryHex: string;
  readonly primaryHex: number;
}

/** 7-color spectral stops for Transcendent (`S+`) rainbow prism dispersion. */
export const RAINBOW_PRISM_HEX_STOPS = Object.freeze([
  0xff4d6d, 0xff9f1c, 0xf5d06b, 0x4ade80, 0x38bdf8, 0x818cf8, 0xe879f9,
] as const);

function freezePalette(spec: GachaTierPalette): GachaTierPalette {
  return Object.freeze(spec);
}

/** Unified 7-Tier Rarity Color Spectrum aligned with `src/shared/inventoryRarityEngine.js`. */
export const GACHA_TIER_PALETTES: Readonly<Record<StageBackgroundTier, GachaTierPalette>> =
  Object.freeze({
    C: freezePalette({
      tier: 'C', rarityKey: 'normal', labelKo: '스톤 그레이', labelEn: 'Stone Gray',
      primaryHex: 0xa1a1aa, secondaryHex: 0xe4e0d8, metalHex: 0xc8c3ba,
      cssPrimary: '#A1A1AA', cssSecondary: '#E4E0D8', cssGlowRgba: 'rgba(161, 161, 170, 0.38)',
      glowIntensity: 1.0, particleCount: 48, isRainbowPrism: false,
    }),
    B: freezePalette({
      tier: 'B', rarityKey: 'magic', labelKo: '사파이어 블루', labelEn: 'Sapphire Blue',
      primaryHex: 0x60a5fa, secondaryHex: 0x2563eb, metalHex: 0x7cb5fb,
      cssPrimary: '#60A5FA', cssSecondary: '#2563EB', cssGlowRgba: 'rgba(96, 165, 250, 0.48)',
      glowIntensity: 1.3, particleCount: 72, isRainbowPrism: false,
    }),
    'B+': freezePalette({
      tier: 'B+', rarityKey: 'magic_plus', labelKo: '시안 오로라', labelEn: 'Cyan Aurora',
      primaryHex: 0x38bdf8, secondaryHex: 0x60a5fa, metalHex: 0x67d3fc,
      cssPrimary: '#38BDF8', cssSecondary: '#60A5FA', cssGlowRgba: 'rgba(56, 189, 248, 0.54)',
      glowIntensity: 1.45, particleCount: 84, isRainbowPrism: false,
    }),
    A: freezePalette({
      tier: 'A', rarityKey: 'set', labelKo: '에메랄드 그린', labelEn: 'Emerald Green',
      primaryHex: 0x4ade80, secondaryHex: 0x15803d, metalHex: 0x6ee7a0,
      cssPrimary: '#4ADE80', cssSecondary: '#15803D', cssGlowRgba: 'rgba(74, 222, 128, 0.54)',
      glowIntensity: 1.7, particleCount: 108, isRainbowPrism: false,
    }),
    'A+': freezePalette({
      tier: 'A+', rarityKey: 'set_plus', labelKo: '제이드 네온', labelEn: 'Jade Neon',
      primaryHex: 0x34d399, secondaryHex: 0x4ade80, metalHex: 0x5eead4,
      cssPrimary: '#34D399', cssSecondary: '#4ADE80', cssGlowRgba: 'rgba(52, 211, 153, 0.6)',
      glowIntensity: 1.85, particleCount: 120, isRainbowPrism: false,
    }),
    S: freezePalette({
      tier: 'S', rarityKey: 'unique', labelKo: '오뜨 솔라 골드', labelEn: 'Haute Solar Gold',
      primaryHex: 0xf5d06b, secondaryHex: 0xd8b27a, metalHex: 0xe5bf62,
      cssPrimary: '#F5D06B', cssSecondary: '#D8B27A', cssGlowRgba: 'rgba(245, 208, 107, 0.64)',
      glowIntensity: 2.25, particleCount: 156, isRainbowPrism: false,
    }),
    'S+': freezePalette({
      tier: 'S+', rarityKey: 'transcendent', labelKo: '홀로그래픽 프리즘', labelEn: 'Holographic Prism',
      primaryHex: 0xf5d06b, secondaryHex: 0xe879f9, metalHex: 0xf8e29c,
      cssPrimary: '#F5D06B', cssSecondary: '#E879F9', cssGlowRgba: 'rgba(232, 121, 249, 0.66)',
      glowIntensity: 2.65, particleCount: 180, isRainbowPrism: true,
      spectralStops: RAINBOW_PRISM_HEX_STOPS,
    }),
  });

const PRISM_TIER_META_MAP: Readonly<Record<GuaranteedPrismTier, PrismTierMeta>> = Object.freeze({
  B: Object.freeze({
    tier: 'B',
    nameKo: '사파이어 공간 프리즘',
    nameEn: 'Sapphire Spatial Prism',
    shortKo: 'B 프리즘',
    shortEn: 'B Prism',
    cssHex: '#60A5FA',
    cssSecondaryHex: '#2563EB',
    primaryHex: 0x60a5fa,
  }),
  A: Object.freeze({
    tier: 'A',
    nameKo: '에메랄드 공간 프리즘',
    nameEn: 'Emerald Spatial Prism',
    shortKo: 'A 프리즘',
    shortEn: 'A Prism',
    cssHex: '#4ADE80',
    cssSecondaryHex: '#15803D',
    primaryHex: 0x4ade80,
  }),
  S: Object.freeze({
    tier: 'S',
    nameKo: '오뜨 골드 공간 프리즘',
    nameEn: 'Haute Gold Spatial Prism',
    shortKo: 'S 프리즘',
    shortEn: 'S Prism',
    cssHex: '#F5D06B',
    cssSecondaryHex: '#D8B27A',
    primaryHex: 0xf5d06b,
  }),
});

// Pre-allocated scratch colors (zero per-frame GC)
const _spectrumA = new THREE.Color();
const _spectrumB = new THREE.Color();

export function resolveGachaTierPalette(tier: StageBackgroundTier): GachaTierPalette {
  return GACHA_TIER_PALETTES[tier] ?? GACHA_TIER_PALETTES.C;
}

export function getRainbowSpectrumColor(t: number, outColor: THREE.Color): THREE.Color {
  const count = RAINBOW_PRISM_HEX_STOPS.length;
  const wrapped = ((t % 1) + 1) % 1;
  const scaled = wrapped * count;
  const idxA = Math.floor(scaled) % count;
  const idxB = (idxA + 1) % count;
  const frac = scaled - Math.floor(scaled);

  _spectrumA.setHex(RAINBOW_PRISM_HEX_STOPS[idxA]);
  _spectrumB.setHex(RAINBOW_PRISM_HEX_STOPS[idxB]);
  outColor.copy(_spectrumA).lerp(_spectrumB, frac);
  return outColor;
}

export function decideGachaFakeout(
  tier: StageBackgroundTier,
  usedPrismTier: GuaranteedPrismTier | null,
  rng: () => number = Math.random
): GachaFakeoutDecision {
  const hasThirdStageAwakening = tier === 'S+';
  if (usedPrismTier !== null) {
    return { isFakeout: false, disguiseTier: null, hasThirdStageAwakening };
  }

  const fakeoutChance =
    tier === 'S' || tier === 'S+' ? 0.65 : tier === 'A' || tier === 'A+' ? 0.35 : 0;
  if (fakeoutChance <= 0) {
    return { isFakeout: false, disguiseTier: null, hasThirdStageAwakening };
  }

  const roll = Math.min(0.999999999, Math.max(0, rng()));
  if (roll < fakeoutChance) {
    const disguiseTier: StageBackgroundTier = roll < fakeoutChance * 0.5 ? 'C' : 'B';
    return { isFakeout: true, disguiseTier, hasThirdStageAwakening };
  }
  return { isFakeout: false, disguiseTier: null, hasThirdStageAwakening };
}

export function getPrismTierMeta(tier: GuaranteedPrismTier): PrismTierMeta {
  return PRISM_TIER_META_MAP[tier];
}
