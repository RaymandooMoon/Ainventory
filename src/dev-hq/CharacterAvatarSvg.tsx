import React from 'react';
import type { CharacterAvatarStyle, DevHqSkinMode } from './devHqTypes';

const HAIR_MAP: Record<string, string> = {
  'obsidian-silver-streak': '#22242A',
  'obsidian-black': '#18181B',
  'silver-ash': '#A1A1AA',
  'deep-chestnut': '#5C3A28',
  'warm-espresso': '#432C20',
  'graphite-grey': '#52525B',
  'midnight-navy-tint': '#1E293B',
  'dark-walnut': '#3F2E23',
  'deep-espresso-charcoal': '#2B2625',
  'platinum-ash': '#D4D4D8',
  'smoky-taupe': '#78716C',
  'ink-slate': '#334155',
  'warm-chestnut-ash': '#6D4C3D',
  'silver-graphite': '#94A3B8',
  'salt-and-pepper-steel': '#64748B',
};

const OUTFIT_MAP: Record<string, string> = {
  'charcoal-double-breasted-blazer': '#1F2937',
  'ivory-lapel-trench-blazer': '#EAE6DF',
  'charcoal-mockneck-atelier-blazer': '#27272A',
  'linen-ivory-draped-cardigan': '#E7E2D8',
  'slate-utility-overshirt': '#475569',
  'monochrome-knit-polo': '#3F3F46',
  'jet-black-high-collar-jacket': '#111827',
  'heather-grey-hooded-workshirt': '#6B7280',
  'pinstripe-graphite-waistcoat': '#334155',
  'stone-grey-merino-crewneck': '#78716C',
  'structured-midnight-turtleneck-suit': '#1E2430',
  'monochrome-bomber-over-mockneck': '#374151',
  'light-stone-tailored-jacket': '#D6D0C4',
  'slate-cardigan-over-crisp-shirt': '#4B5563',
  'charcoal-mandarin-collar-vest': '#2E3440',
  'double-breasted-onyx-suit': '#18181B',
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
  const hair = HAIR_MAP[styleSpec.hairTone] || '#18181B';
  const outfit = OUTFIT_MAP[styleSpec.outfit] || '#27272A';
  const hasGlasses =
    styleSpec.accessory.includes('glasses') || styleSpec.accessory.includes('frames');
  const hasHeadphones = styleSpec.accessory.includes('headphones');
  const hasLongSides =
    styleSpec.hairStyle.includes('bob') ||
    styleSpec.hairStyle.includes('lob') ||
    styleSpec.hairStyle.includes('ponytail');

  if (skin === 'pixel-tycoon') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
        style={{ borderRadius: 12, background: '#EFECE6', flexShrink: 0 }}
      >
        <rect x="3" y="10" width="10" height="6" fill="#111827" />
        <rect x="4" y="11" width="8" height="5" fill={outfit} />
        <rect x="7" y="11" width="2" height="3" fill="#F8FAFC" />
        <rect x="4" y="3" width="8" height="7" fill="#111827" />
        <rect x="5" y="4" width="6" height="6" fill="#F5D0B5" />
        <rect x="4" y="2" width="8" height="3" fill={hair} />
        {hasLongSides && (
          <>
            <rect x="3" y="4" width="2" height="5" fill={hair} />
            <rect x="11" y="4" width="2" height="5" fill={hair} />
          </>
        )}
        <rect x="6" y="6" width="1" height="2" fill="#111827" />
        <rect x="9" y="6" width="1" height="2" fill="#111827" />
        {hasGlasses && (
          <>
            <rect x="5" y="6" width="3" height="2" fill="none" stroke="#64748B" strokeWidth="0.6" />
            <rect x="8" y="6" width="3" height="2" fill="none" stroke="#64748B" strokeWidth="0.6" />
          </>
        )}
        {hasHeadphones && (
          <>
            <rect x="3" y="5" width="1" height="3" fill="#0F172A" />
            <rect x="12" y="5" width="1" height="3" fill="#0F172A" />
          </>
        )}
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={label}
      style={{ borderRadius: 14, background: '#EFECE6', flexShrink: 0 }}
    >
      <rect x="16" y="38" width="32" height="22" rx="11" fill={outfit} stroke="rgba(29,29,31,0.16)" />
      <path d="M29 38 L32 45 L35 38 Z" fill="#F8FAFC" />
      {hasLongSides && <rect x="16" y="18" width="32" height="22" rx="10" fill={hair} />}
      <circle cx="32" cy="25" r="13" fill="#F3DAC6" stroke="rgba(29,29,31,0.14)" />
      <path d="M19 24 C19 13, 45 13, 45 24 C40 19, 24 19, 19 24 Z" fill={hair} />
      <circle cx="27" cy="26" r="1.8" fill="#1D1D1F" />
      <circle cx="37" cy="26" r="1.8" fill="#1D1D1F" />
      {hasGlasses && (
        <>
          <circle cx="27" cy="26" r="4.2" fill="none" stroke="#52525B" strokeWidth="1.4" />
          <circle cx="37" cy="26" r="4.2" fill="none" stroke="#52525B" strokeWidth="1.4" />
          <line x1="31.2" y1="26" x2="32.8" y2="26" stroke="#52525B" strokeWidth="1.4" />
        </>
      )}
    </svg>
  );
};
