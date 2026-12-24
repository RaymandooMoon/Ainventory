import { GARMENT_COLOR_SWATCHES } from '../shared/garmentMetadata.js';
import { localizeColorName, tx } from './i18n.ts';

export interface ColorSpectrumSwatch {
  key: string;
  name: string;
  hex: string;
  count: number;
  pct: number;
}

const VALID_HEX_RE = /^#[0-9A-F]{6}$/i;

function normalizeSpectrumColorName(rawColor: string | null | undefined, lang: string): string {
  const raw = String(rawColor ?? '').trim();
  if (!raw) return tx(lang, '뉴트럴 톤', 'Neutral Tone');
  const lower = raw.toLowerCase();
  const swatch = GARMENT_COLOR_SWATCHES.find(
    (entry) => entry.nameKo.toLowerCase() === lower || entry.nameEn.toLowerCase() === lower
  );
  if (swatch) {
    return lang === 'en' ? swatch.nameEn : swatch.nameKo;
  }
  return localizeColorName(raw, lang) || tx(lang, '뉴트럴 톤', 'Neutral Tone');
}

// 색상 이름당 스와치 하나씩 묶고, 그 안에서 가장 많이 쓰인 색조(hex)를 대표로 고릅니다.
export function aggregateColorSpectrumSwatches(
  garments: ReadonlyArray<{ color_name?: string | null; color_hex?: string | null }> = [],
  lang: string = 'ko',
  limit: number = 8
): ColorSpectrumSwatch[] {
  if (!Array.isArray(garments) || garments.length === 0) return [];

  const groups = new Map<
    string,
    {
      key: string;
      name: string;
      count: number;
      shadeCounts: Map<string, number>;
    }
  >();

  for (const item of garments) {
    const localizedName = normalizeSpectrumColorName(item?.color_name, lang);
    const groupKey = localizedName.toLowerCase();
    const rawHex = String(item?.color_hex ?? '').trim().toUpperCase();
    const validHex = VALID_HEX_RE.test(rawHex) ? rawHex : '';

    let entry = groups.get(groupKey);
    if (!entry) {
      entry = {
        key: groupKey,
        name: localizedName,
        count: 0,
        shadeCounts: new Map(),
      };
      groups.set(groupKey, entry);
    }
    entry.count += 1;
    if (validHex) {
      entry.shadeCounts.set(validHex, (entry.shadeCounts.get(validHex) || 0) + 1);
    }
  }

  const total = garments.length;
  return Array.from(groups.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map((group) => {
      let bestHex = 'var(--stats-tone-1)';
      let bestCount = -1;
      for (const [hex, shadeCount] of group.shadeCounts.entries()) {
        if (shadeCount > bestCount) {
          bestCount = shadeCount;
          bestHex = hex;
        }
      }
      return {
        key: group.key,
        name: group.name,
        hex: bestHex,
        count: group.count,
        pct: Math.max(1, Math.round((group.count / total) * 100)),
      };
    });
}
