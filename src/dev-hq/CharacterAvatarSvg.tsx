import React, { useState } from 'react';
import type { CharacterAvatarStyle, DevHqSkinMode } from './devHqTypes';
import { getPortraitUrl, hasPortraitAsset } from './officeStageAssets';

const HAIR_MAP: Record<string, string> = {
  'obsidian-silver-streak': '#252830',
  'obsidian-black': '#1D1E24',
  'silver-ash': '#A1A1AA',
  'deep-chestnut': '#5B3A29',
  'warm-espresso': '#442C20',
  'graphite-grey': '#52525B',
  'midnight-navy-tint': '#1E293B',
  'dark-walnut': '#3F2E23',
  'deep-espresso-charcoal': '#2C2624',
  'platinum-ash': '#D4D4D8',
  'smoky-taupe': '#78716C',
  'ink-slate': '#334155',
  'warm-chestnut-ash': '#6D4C3D',
  'silver-graphite': '#94A3B8',
  'salt-and-pepper-steel': '#64748B',
};

const OUTFIT_MAP: Record<string, string> = {
  'charcoal-double-breasted-blazer': '#2B3442',
  'ivory-lapel-trench-blazer': '#EAE4DA',
  'charcoal-mockneck-atelier-blazer': '#2A2B30',
  'linen-ivory-draped-cardigan': '#E5DFD4',
  'slate-utility-overshirt': '#4A596B',
  'monochrome-knit-polo': '#3F3F46',
  'jet-black-high-collar-jacket': '#1B202A',
  'heather-grey-hooded-workshirt': '#6E7480',
  'pinstripe-graphite-waistcoat': '#364152',
  'stone-grey-merino-crewneck': '#7C766E',
  'structured-midnight-turtleneck-suit': '#222938',
  'monochrome-bomber-over-mockneck': '#3A4350',
  'light-stone-tailored-jacket': '#D7D0C4',
  'slate-cardigan-over-crisp-shirt': '#4E5866',
  'charcoal-mandarin-collar-vest': '#303744',
  'double-breasted-onyx-suit': '#1F2026',
};

interface CharacterAvatarSvgProps {
  styleSpec: CharacterAvatarStyle;
  skin: DevHqSkinMode;
  size?: number;
  label: string;
}

export const CharacterAvatarSvg: React.FC<CharacterAvatarSvgProps> = ({
  styleSpec,
  skin,
  size = 64,
  label,
}) => {
  const canUsePortrait = hasPortraitAsset(label);
  const portraitSrc = canUsePortrait ? getPortraitUrl(label, skin) : '';
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (canUsePortrait && failedSrc !== portraitSrc) {
    return (
      <img
        src={portraitSrc}
        alt={label}
        width={size}
        height={size}
        loading="eager"
        decoding="async"
        onError={() => setFailedSrc(portraitSrc)}
        style={{
          width: size,
          height: size,
          borderRadius: skin === 'pixel-tycoon' ? 12 : 14,
          objectFit: 'cover',
          background: skin === 'pixel-tycoon' ? '#F4F1EA' : '#F3EFE7',
          border: '1px solid rgba(29,29,31,0.1)',
          flexShrink: 0,
          display: 'block',
        }}
      />
    );
  }

  const hair = HAIR_MAP[styleSpec.hairTone] || '#252830';
  const outfit = OUTFIT_MAP[styleSpec.outfit] || '#2B3442';
  const hasGlasses =
    styleSpec.accessory.includes('glasses') || styleSpec.accessory.includes('frames');
  const hasHeadphones = styleSpec.accessory.includes('headphones');
  const hasSilverStreak = styleSpec.hairTone.includes('silver-streak');
  const hasLongSides =
    styleSpec.hairStyle.includes('bob') ||
    styleSpec.hairStyle.includes('lob') ||
    styleSpec.hairStyle.includes('ponytail');
  const isLightOutfit =
    styleSpec.outfit.includes('ivory') || styleSpec.outfit.includes('light-stone');
  const gradSuffix = label.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'char';

  if (skin === 'pixel-tycoon') {
    // 32x32 Kairosoft-inspired chibi pixel-art portrait matching Stitch Variant C
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
        style={{
          borderRadius: 12,
          background: '#F4F1EA',
          border: '1px solid rgba(29,29,31,0.1)',
          flexShrink: 0,
        }}
      >
        {/* Warm studio backdrop */}
        <rect x="0" y="0" width="32" height="32" fill="#F4F1EA" />
        <rect x="2" y="2" width="28" height="28" fill="#EFEBE2" />

        {/* Back hair silhouette for bob/lob/ponytail */}
        {hasLongSides && (
          <>
            <rect x="7" y="10" width="18" height="12" fill="#1C1917" />
            <rect x="8" y="11" width="16" height="10" fill={hair} />
          </>
        )}

        {/* Shoulders & Blazer/Cardigan outline */}
        <rect x="7" y="21" width="18" height="11" fill="#1C1917" />
        <rect x="6" y="23" width="20" height="9" fill="#1C1917" />
        <rect x="8" y="22" width="16" height="10" fill={outfit} />
        <rect x="7" y="24" width="18" height="8" fill={outfit} />

        {/* Crisp white shirt & tie/lapel V-neck */}
        <rect x="13" y="22" width="6" height="5" fill="#FAFAFA" />
        <rect x="14" y="23" width="4" height="6" fill="#FAFAFA" />
        <rect x="15" y="24" width="2" height="6" fill={isLightOutfit ? '#52525B' : '#18181B'} />
        <rect x="12" y="23" width="1" height="5" fill="rgba(0,0,0,0.22)" />
        <rect x="19" y="23" width="1" height="5" fill="rgba(0,0,0,0.22)" />

        {/* Neck & chin shadow */}
        <rect x="14" y="19" width="4" height="3" fill="#E8B899" />
        <rect x="14" y="19" width="4" height="1" fill="#D49B7A" />

        {/* Chibi rounded head outline */}
        <rect x="9" y="6" width="14" height="14" fill="#1C1917" />
        <rect x="8" y="8" width="16" height="11" fill="#1C1917" />
        <rect x="10" y="20" width="12" height="1" fill="#1C1917" />

        {/* Face skin & ears */}
        <rect x="8" y="13" width="2" height="3" fill="#F2C6A7" />
        <rect x="22" y="13" width="2" height="3" fill="#F2C6A7" />
        <rect x="10" y="8" width="12" height="11" fill="#FAD7BE" />
        <rect x="9" y="10" width="14" height="8" fill="#FAD7BE" />
        <rect x="11" y="19" width="10" height="1" fill="#F0BE9D" />

        {/* Soft rosy cheeks */}
        <rect x="10" y="15" width="2" height="1" fill="#F2A79B" />
        <rect x="20" y="15" width="2" height="1" fill="#F2A79B" />

        {/* Sculpted pixel hair cap & bangs */}
        <rect x="9" y="4" width="14" height="4" fill="#1C1917" />
        <rect x="8" y="6" width="16" height="4" fill="#1C1917" />
        <rect x="10" y="5" width="12" height="5" fill={hair} />
        <rect x="9" y="7" width="14" height="4" fill={hair} />
        {/* Hair highlight & parted bangs */}
        <rect x="12" y="6" width="5" height="1" fill="rgba(255,255,255,0.22)" />
        {hasSilverStreak && <rect x="18" y="6" width="3" height="3" fill="#CBD5E1" />}
        <rect x="9" y="10" width="3" height="3" fill={hair} />
        <rect x="20" y="10" width="3" height="3" fill={hair} />
        <rect x="13" y="9" width="4" height="2" fill={hair} />

        {/* Expressive eyes with white catchlights & warm smile */}
        <rect x="11" y="13" width="2" height="3" fill="#18181B" />
        <rect x="19" y="13" width="2" height="3" fill="#18181B" />
        <rect x="11" y="13" width="1" height="1" fill="#FFFFFF" />
        <rect x="19" y="13" width="1" height="1" fill="#FFFFFF" />
        <rect x="15" y="17" width="2" height="1" fill="#B8745B" />

        {/* Glasses / Headphones */}
        {hasGlasses && (
          <>
            <rect x="10" y="12" width="5" height="4" fill="none" stroke="#475569" strokeWidth="1" />
            <rect x="17" y="12" width="5" height="4" fill="none" stroke="#475569" strokeWidth="1" />
            <rect x="15" y="13" width="2" height="1" fill="#475569" />
          </>
        )}
        {hasHeadphones && (
          <>
            <rect x="7" y="11" width="2" height="5" fill="#1E293B" />
            <rect x="23" y="11" width="2" height="5" fill="#1E293B" />
            <rect x="7" y="12" width="1" height="3" fill="#64748B" />
            <rect x="24" y="12" width="1" height="3" fill="#64748B" />
          </>
        )}
      </svg>
    );
  }

  // Variant D: Studio-Lit 2.5D Porcelain Clay Bust Portrait matching Stitch Variant D
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={label}
      style={{
        borderRadius: 14,
        background: '#F3EFE7',
        border: '1px solid rgba(29,29,31,0.08)',
        flexShrink: 0,
      }}
    >
      <defs>
        <radialGradient id={`skin-${gradSuffix}`} cx="38%" cy="32%" r="65%">
          <stop offset="0%" stopColor="#FCE4D1" />
          <stop offset="72%" stopColor="#F2CEB4" />
          <stop offset="100%" stopColor="#DFB396" />
        </radialGradient>
        <linearGradient id={`bg-${gradSuffix}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F7F4EE" />
          <stop offset="100%" stopColor="#E9E3D8" />
        </linearGradient>
      </defs>

      <rect x="0" y="0" width="64" height="64" rx="14" fill={`url(#bg-${gradSuffix})`} />

      {/* Back hair volume for bob/lob/ponytail */}
      {hasLongSides && <rect x="15" y="18" width="34" height="26" rx="13" fill={hair} />}

      {/* Soft clay torso & tailored blazer */}
      <path
        d="M12 64 C13 47, 20 41, 32 41 C44 41, 51 47, 52 64 Z"
        fill={outfit}
        stroke="rgba(29,29,31,0.12)"
        strokeWidth="1"
      />
      {/* White crisp collar & inner lapel */}
      <path d="M26 41 L32 52 L38 41 Z" fill="#FAFAFA" />
      <path d="M31 44 L33 44 L33.5 55 L30.5 55 Z" fill={isLightOutfit ? '#64748B' : '#18181B'} />

      {/* Neck & soft chin shadow */}
      <rect x="28" y="35" width="8" height="8" rx="3.5" fill="#E9BFA2" />

      {/* Porcelain clay head */}
      <circle
        cx="32"
        cy="26"
        r="13.5"
        fill={`url(#skin-${gradSuffix})`}
        stroke="rgba(29,29,31,0.09)"
        strokeWidth="1"
      />
      {/* Subtle warm cheeks */}
      <ellipse cx="23.5" cy="29.5" rx="2.4" ry="1.3" fill="rgba(235,148,136,0.38)" />
      <ellipse cx="40.5" cy="29.5" rx="2.4" ry="1.3" fill="rgba(235,148,136,0.38)" />

      {/* Sculpted clay hair cap */}
      <path
        d="M18 25 C17.5 12, 46.5 12, 46 25 C43 18.5, 36 17, 29 18.5 C24 19.5, 20.5 21.5, 18 25 Z"
        fill={hair}
      />
      {hasSilverStreak && (
        <path d="M36 15 C40 16, 42 18, 43 21" stroke="#CBD5E1" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      )}

      {/* Eyes with soft studio highlight & gentle smile */}
      <circle cx="27" cy="27" r="2" fill="#1D1D1F" />
      <circle cx="37" cy="27" r="2" fill="#1D1D1F" />
      <circle cx="26.3" cy="26.3" r="0.65" fill="#FFFFFF" />
      <circle cx="36.3" cy="26.3" r="0.65" fill="#FFFFFF" />
      <path d="M29.5 32.5 Q32 34.4 34.5 32.5" stroke="#B6775E" strokeWidth="1.3" fill="none" strokeLinecap="round" />

      {hasGlasses && (
        <>
          <circle cx="27" cy="27" r="4.4" fill="rgba(255,255,255,0.18)" stroke="#475569" strokeWidth="1.4" />
          <circle cx="37" cy="27" r="4.4" fill="rgba(255,255,255,0.18)" stroke="#475569" strokeWidth="1.4" />
          <line x1="31.4" y1="27" x2="32.6" y2="27" stroke="#475569" strokeWidth="1.4" />
        </>
      )}
      {hasHeadphones && (
        <>
          <rect x="16" y="22" width="3.5" height="9" rx="1.7" fill="#1E293B" />
          <rect x="44.5" y="22" width="3.5" height="9" rx="1.7" fill="#1E293B" />
        </>
      )}
    </svg>
  );
};
