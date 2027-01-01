export type OfficeSkinId = 'apple-mono' | 'oled-noir' | 'atelier-gold' | 'midnight-cyan';

export interface OfficeSkinDefinition {
  readonly id: OfficeSkinId;
  readonly nameKo: string;
  readonly nameEn: string;
  readonly taglineKo: string;
  readonly taglineEn: string;
  readonly tier: 'FREE' | 'PRO';
  readonly accentHex: string;
  readonly surfaceTintNoir: string;
  readonly surfaceTintDay: string;
  readonly borderAccent: string;
  readonly canvasFilter: string;
  readonly previewSwatches: readonly [string, string, string];
}

export const OFFICE_SKIN_STORAGE_KEY = 'spatial_ai_hq_office_skin_v1';

export const OFFICE_SKINS: readonly OfficeSkinDefinition[] = [
  {
    id: 'apple-mono',
    nameKo: 'Apple 모노크롬',
    nameEn: 'Apple Monochrome',
    taglineKo: '기본 무채색 미니멀 · 높은 가독성',
    taglineEn: 'Minimal neutral tones · high readability',
    tier: 'FREE',
    accentHex: '#FFFFFF',
    surfaceTintNoir: 'rgba(14, 15, 18, 0.90)',
    surfaceTintDay: 'rgba(241, 242, 237, 0.92)',
    borderAccent: 'rgba(255, 255, 255, 0.14)',
    canvasFilter: 'none',
    previewSwatches: ['#0E0F12', '#F1F2ED', '#4ADE80'],
  },
  {
    id: 'atelier-gold',
    nameKo: '아틀리에 골드',
    nameEn: 'Atelier Gold',
    taglineKo: '따뜻한 임원실 샴페인 브라스 톤',
    taglineEn: 'Warm executive champagne brass tones',
    tier: 'FREE',
    accentHex: '#D6B889',
    surfaceTintNoir: 'rgba(20, 17, 14, 0.92)',
    surfaceTintDay: 'rgba(246, 242, 234, 0.94)',
    borderAccent: 'rgba(214, 184, 137, 0.42)',
    canvasFilter: 'sepia(0.08) saturate(1.06)',
    previewSwatches: ['#14110E', '#D6B889', '#F6F2EA'],
  },
  {
    id: 'oled-noir',
    nameKo: 'OLED 워룸 누아르',
    nameEn: 'OLED Warroom Noir',
    taglineKo: '퓨어 블랙 고대비 관제실 분위기',
    taglineEn: 'Pure black high-contrast control room',
    tier: 'PRO',
    accentHex: '#E4E4E7',
    surfaceTintNoir: 'rgba(6, 7, 10, 0.95)',
    surfaceTintDay: 'rgba(20, 22, 26, 0.94)',
    borderAccent: 'rgba(255, 255, 255, 0.18)',
    canvasFilter: 'contrast(1.08) brightness(0.94)',
    previewSwatches: ['#06070A', '#27272A', '#E4E4E7'],
  },
  {
    id: 'midnight-cyan',
    nameKo: '미드나잇 시안',
    nameEn: 'Midnight Cyan',
    taglineKo: '차분한 네이비 · 사이버 관제 포인트',
    taglineEn: 'Calm navy · cyber ops accent',
    tier: 'PRO',
    accentHex: '#38BDF8',
    surfaceTintNoir: 'rgba(9, 16, 26, 0.93)',
    surfaceTintDay: 'rgba(235, 243, 249, 0.94)',
    borderAccent: 'rgba(56, 189, 248, 0.42)',
    canvasFilter: 'hue-rotate(-6deg) saturate(1.08)',
    previewSwatches: ['#09101A', '#38BDF8', '#7DD3FC'],
  },
];

export function getOfficeSkin(id: string | null | undefined): OfficeSkinDefinition {
  return OFFICE_SKINS.find((s) => s.id === id) || OFFICE_SKINS[0];
}

/** Forces dark HUD chrome for OLED Warroom Noir even during daytime solar hours. */
export function resolveOfficeIsNoir(solarHour: number, officeSkinId: OfficeSkinId): boolean {
  return officeSkinId === 'oled-noir' || solarHour >= 18.2 || solarHour < 6.2;
}
