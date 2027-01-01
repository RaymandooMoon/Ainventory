import type { OutfitKind } from '../../services/firstFortyQuest.ts';

const LABELS: Record<OutfitKind, { ko: string; en: string }> = {
  top: { ko: '상의', en: 'Tops' },
  bottom: { ko: '하의', en: 'Bottoms' },
  outer: { ko: '아우터', en: 'Outer' },
  shoes: { ko: '신발', en: 'Shoes' },
};

export function kindLabel(kind: OutfitKind, lang: string): string {
  return lang === 'en' ? LABELS[kind].en : LABELS[kind].ko;
}

/** "신발이 아직 없어요", "상의와 신발이 아직 없어요": says what an outfit still lacks. */
export function missingKindsText(missing: readonly OutfitKind[], lang: string): string {
  if (missing.length === 0) return '';
  const names = missing.map((kind) => kindLabel(kind, lang));
  if (lang === 'en') {
    const list = names.map((name) => name.toLowerCase());
    const last = list.pop();
    return `No ${list.length > 0 ? `${list.join(', ')} or ` : ''}${last} yet`;
  }
  const subject = missing[missing.length - 1] === 'shoes' ? '이' : '가';
  return `${names.join(names.length === 2 ? '와 ' : ', ')}${subject} 아직 없어요`;
}
