import { hexToRgb, rgbToCieLab } from '../shared/colorMath.js';
import {
  type MstLevel,
  type MstUndertone,
  findClosestMstFromHex,
  getMstSwatch,
  isMstLevel,
  normalizeMstUndertone,
} from './monkSkinTone.ts';

export type PersonalColorSeasonKey =
  | 'spring_warm'
  | 'summer_cool'
  | 'autumn_warm'
  | 'winter_cool';

export interface ColorSwatchItem {
  name: string;
  nameEn: string;
  hex: string;
}

export interface SkinTonePreset {
  key: string;
  labelKo: string;
  labelEn: string;
  shortKo: string;
  shortEn: string;
  skinToneHex: string;
  personalColor: PersonalColorSeasonKey;
  subTypeLabelKo: string;
  subTypeLabelEn: string;
  undertone: 'warm' | 'cool';
  bestColors: ReadonlyArray<ColorSwatchItem>;
  adviceKo: string;
  adviceEn: string;
}

export interface StoredSkinProfile {
  skinToneHex: string;
  personalColor: PersonalColorSeasonKey;
  personalColorLabelKo: string;
  subTypeLabelKo: string;
  gender?: 'male' | 'female';
  presetKey: string;
  mstLevel?: MstLevel;
  mstUndertone?: MstUndertone;
  mstCode?: string;
  portraitDataUrl?: string | null;
}

const SKIN_PROFILE_STORAGE_KEY = 'ainventory_skin_profile_v1';

export const SEASON_BEST_SWATCHES: Record<
  PersonalColorSeasonKey,
  {
    labelKo: string;
    labelEn: string;
    adviceKo: string;
    adviceEn: string;
    colors: ReadonlyArray<ColorSwatchItem>;
  }
> = {
  spring_warm: {
    labelKo: '봄 웜톤',
    labelEn: 'Spring Warm',
    adviceKo:
      '웜 아이보리·버터 크림·피치 코랄·라이트 카멜 컬러가 피부 혈색을 가장 화사하게 밝혀줍니다.',
    adviceEn:
      'Warm ivory, butter cream, peach coral, and light camel brighten your complexion effortlessly.',
    colors: [
      { name: '웜 아이보리', nameEn: 'Warm Ivory', hex: '#F6EFE2' },
      { name: '버터 크림', nameEn: 'Butter Cream', hex: '#F3E3BE' },
      { name: '피치 코랄', nameEn: 'Peach Coral', hex: '#EE9B82' },
      { name: '애프리콧 베이지', nameEn: 'Apricot Beige', hex: '#E3BA95' },
      { name: '라이트 세이지', nameEn: 'Light Sage', hex: '#A4C288' },
    ],
  },
  summer_cool: {
    labelKo: '여름 쿨톤',
    labelEn: 'Summer Cool',
    adviceKo:
      '소프트 화이트·파우더 블루·라벤더 그레이·뮤트 네이비 톤이 피부 결을 맑고 깨끗하게 정돈합니다.',
    adviceEn:
      'Soft white, powder blue, lavender mist, and muted navy keep your skin clear and refined.',
    colors: [
      { name: '소프트 화이트', nameEn: 'Soft White', hex: '#F2F4F7' },
      { name: '파우더 블루', nameEn: 'Powder Blue', hex: '#99BBD9' },
      { name: '라벤더 미스트', nameEn: 'Lavender Mist', hex: '#B9B3CC' },
      { name: '더스티 로즈', nameEn: 'Dusty Rose', hex: '#CC9AA6' },
      { name: '뮤트 네이비', nameEn: 'Muted Navy', hex: '#2B3D5B' },
    ],
  },
  autumn_warm: {
    labelKo: '가을 웜톤',
    labelEn: 'Autumn Warm',
    adviceKo:
      '트렌치 베이지·카멜·올리브 카키·딥 브라운 등 깊이감 있는 얼씨(Earthy) 톤이 세련된 분위기를 살립니다.',
    adviceEn:
      'Oatmeal sand, camel brown, olive khaki, and rich espresso bring warm depth and balance.',
    colors: [
      { name: '오트밀 샌드', nameEn: 'Oatmeal Sand', hex: '#D8C7AE' },
      { name: '카멜 브라운', nameEn: 'Camel Brown', hex: '#BE8B58' },
      { name: '테라코타', nameEn: 'Terracotta', hex: '#B25538' },
      { name: '올리브 카키', nameEn: 'Olive Khaki', hex: '#77805D' },
      { name: '에스프레소', nameEn: 'Espresso', hex: '#583E2E' },
    ],
  },
  winter_cool: {
    labelKo: '겨울 쿨톤',
    labelEn: 'Winter Cool',
    adviceKo:
      '선명한 블랙·아이시 화이트·차콜·로열 네이비·버건디 등 고대비 컬러가 이목구비를 또렷하게 강조합니다.',
    adviceEn:
      'Crisp black, icy white, charcoal slate, royal navy, and burgundy create sharp definition.',
    colors: [
      { name: '퓨어 블랙', nameEn: 'Pure Black', hex: '#1B1C20' },
      { name: '아이시 화이트', nameEn: 'Icy White', hex: '#F6F8FC' },
      { name: '차콜 슬레이트', nameEn: 'Charcoal Slate', hex: '#373B44' },
      { name: '로열 네이비', nameEn: 'Royal Navy', hex: '#1D2E57' },
      { name: '딥 버건디', nameEn: 'Deep Burgundy', hex: '#6D1F31' },
    ],
  },
};

export const SKIN_TONE_MANNEQUIN_PRESETS: readonly SkinTonePreset[] = [
  {
    key: 'porcelain_cool',
    labelKo: '포슬린 페어 · 여름 쿨 라이트',
    labelEn: 'Porcelain Fair · Summer Cool Light',
    shortKo: '포슬린 쿨',
    shortEn: 'Porcelain Cool',
    skinToneHex: '#F5E0DC',
    personalColor: 'summer_cool',
    subTypeLabelKo: '여름 쿨 라이트',
    subTypeLabelEn: 'Summer Cool Light',
    undertone: 'cool',
    bestColors: SEASON_BEST_SWATCHES.summer_cool.colors,
    adviceKo: SEASON_BEST_SWATCHES.summer_cool.adviceKo,
    adviceEn: SEASON_BEST_SWATCHES.summer_cool.adviceEn,
  },
  {
    key: 'spring_ivory',
    labelKo: '웜 아이보리 · 봄 웜 라이트',
    labelEn: 'Warm Ivory · Spring Warm Light',
    shortKo: '봄 웜 아이보리',
    shortEn: 'Spring Ivory',
    skinToneHex: '#F4D5BD',
    personalColor: 'spring_warm',
    subTypeLabelKo: '봄 웜 라이트',
    subTypeLabelEn: 'Spring Warm Light',
    undertone: 'warm',
    bestColors: SEASON_BEST_SWATCHES.spring_warm.colors,
    adviceKo: SEASON_BEST_SWATCHES.spring_warm.adviceKo,
    adviceEn: SEASON_BEST_SWATCHES.spring_warm.adviceEn,
  },
  {
    key: 'summer_rose',
    labelKo: '로즈 아이보리 · 여름 쿨 뮤트',
    labelEn: 'Rose Ivory · Summer Cool Mute',
    shortKo: '여름 쿨 로즈',
    shortEn: 'Summer Rose',
    skinToneHex: '#EAC9C8',
    personalColor: 'summer_cool',
    subTypeLabelKo: '여름 쿨 뮤트',
    subTypeLabelEn: 'Summer Cool Mute',
    undertone: 'cool',
    bestColors: SEASON_BEST_SWATCHES.summer_cool.colors,
    adviceKo: SEASON_BEST_SWATCHES.summer_cool.adviceKo,
    adviceEn: SEASON_BEST_SWATCHES.summer_cool.adviceEn,
  },
  {
    key: 'warm_vanilla',
    labelKo: '내추럴 바닐라 · 봄 웜 브라이트',
    labelEn: 'Natural Vanilla · Spring Warm Bright',
    shortKo: '봄 웜 바닐라',
    shortEn: 'Warm Vanilla',
    skinToneHex: '#EBC5A6',
    personalColor: 'spring_warm',
    subTypeLabelKo: '봄 웜 브라이트',
    subTypeLabelEn: 'Spring Warm Bright',
    undertone: 'warm',
    bestColors: SEASON_BEST_SWATCHES.spring_warm.colors,
    adviceKo: SEASON_BEST_SWATCHES.spring_warm.adviceKo,
    adviceEn: SEASON_BEST_SWATCHES.spring_warm.adviceEn,
  },
  {
    key: 'autumn_beige',
    labelKo: '내추럴 베이지 · 가을 웜 뮤트',
    labelEn: 'Natural Beige · Autumn Warm Mute',
    shortKo: '가을 웜 베이지',
    shortEn: 'Autumn Beige',
    skinToneHex: '#DFBA9B',
    personalColor: 'autumn_warm',
    subTypeLabelKo: '가을 웜 뮤트',
    subTypeLabelEn: 'Autumn Warm Mute',
    undertone: 'warm',
    bestColors: SEASON_BEST_SWATCHES.autumn_warm.colors,
    adviceKo: SEASON_BEST_SWATCHES.autumn_warm.adviceKo,
    adviceEn: SEASON_BEST_SWATCHES.autumn_warm.adviceEn,
  },
  {
    key: 'winter_neutral',
    labelKo: '뉴트럴 샌드 · 겨울 쿨 브라이트',
    labelEn: 'Neutral Sand · Winter Cool Bright',
    shortKo: '겨울 쿨 뉴트럴',
    shortEn: 'Winter Neutral',
    skinToneHex: '#D8B6B4',
    personalColor: 'winter_cool',
    subTypeLabelKo: '겨울 쿨 브라이트',
    subTypeLabelEn: 'Winter Cool Bright',
    undertone: 'cool',
    bestColors: SEASON_BEST_SWATCHES.winter_cool.colors,
    adviceKo: SEASON_BEST_SWATCHES.winter_cool.adviceKo,
    adviceEn: SEASON_BEST_SWATCHES.winter_cool.adviceEn,
  },
  {
    key: 'honey_tan',
    labelKo: '허니 브론즈 · 가을 웜 딥',
    labelEn: 'Honey Bronze · Autumn Warm Deep',
    shortKo: '가을 웜 브론즈',
    shortEn: 'Honey Bronze',
    skinToneHex: '#C28E68',
    personalColor: 'autumn_warm',
    subTypeLabelKo: '가을 웜 딥',
    subTypeLabelEn: 'Autumn Warm Deep',
    undertone: 'warm',
    bestColors: SEASON_BEST_SWATCHES.autumn_warm.colors,
    adviceKo: SEASON_BEST_SWATCHES.autumn_warm.adviceKo,
    adviceEn: SEASON_BEST_SWATCHES.autumn_warm.adviceEn,
  },
  {
    key: 'deep_espresso',
    labelKo: '딥 에스프레소 · 겨울 쿨 딥',
    labelEn: 'Deep Espresso · Winter Cool Deep',
    shortKo: '겨울 쿨 딥',
    shortEn: 'Deep Espresso',
    skinToneHex: '#8E5C40',
    personalColor: 'winter_cool',
    subTypeLabelKo: '겨울 쿨 딥',
    subTypeLabelEn: 'Winter Cool Deep',
    undertone: 'cool',
    bestColors: SEASON_BEST_SWATCHES.winter_cool.colors,
    adviceKo: SEASON_BEST_SWATCHES.winter_cool.adviceKo,
    adviceEn: SEASON_BEST_SWATCHES.winter_cool.adviceEn,
  },
] as const;

const DEFAULT_MST_SWATCH = findClosestMstFromHex('#DFBA9B');

export const DEFAULT_SKIN_PROFILE: StoredSkinProfile = {
  skinToneHex: '#DFBA9B',
  personalColor: 'autumn_warm',
  personalColorLabelKo: '가을 웜톤',
  subTypeLabelKo: '가을 웜 뮤트',
  gender: 'male',
  presetKey: 'autumn_beige',
  mstLevel: DEFAULT_MST_SWATCH.level,
  mstUndertone: DEFAULT_MST_SWATCH.undertone,
  mstCode: DEFAULT_MST_SWATCH.code,
};

export function normalizeSeasonKey(raw?: string | null): PersonalColorSeasonKey {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s.startsWith('spring')) return 'spring_warm';
  if (s.startsWith('summer')) return 'summer_cool';
  if (s.startsWith('winter')) return 'winter_cool';
  return 'autumn_warm';
}

export function findClosestSkinPreset(
  skinToneHex: string,
  personalColor?: string | null
): SkinTonePreset {
  const targetRgb = hexToRgb(skinToneHex || '#DFBA9B');
  const targetLab = rgbToCieLab(targetRgb.r, targetRgb.g, targetRgb.b);
  const preferredSeason = personalColor ? normalizeSeasonKey(personalColor) : null;

  let best = SKIN_TONE_MANNEQUIN_PRESETS[4];
  let bestDist = Number.POSITIVE_INFINITY;

  for (const preset of SKIN_TONE_MANNEQUIN_PRESETS) {
    const pRgb = hexToRgb(preset.skinToneHex);
    const pLab = rgbToCieLab(pRgb.r, pRgb.g, pRgb.b);
    const dL = targetLab.L - pLab.L;
    const da = targetLab.a - pLab.a;
    const db = targetLab.b - pLab.b;
    let dist = Math.sqrt(dL * dL + da * da * 1.4 + db * db * 1.4);
    if (preferredSeason && preset.personalColor === preferredSeason) {
      dist -= 2.5;
    }
    if (dist < bestDist) {
      bestDist = dist;
      best = preset;
    }
  }
  return best;
}

export function getStoredSkinProfile(): StoredSkinProfile {
  if (typeof localStorage === 'undefined') return DEFAULT_SKIN_PROFILE;
  try {
    const raw = localStorage.getItem(SKIN_PROFILE_STORAGE_KEY);
    if (!raw) return DEFAULT_SKIN_PROFILE;
    const parsed = JSON.parse(raw) as Partial<StoredSkinProfile>;
    const pc = normalizeSeasonKey(parsed.personalColor);
    const hex =
      typeof parsed.skinToneHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.skinToneHex)
        ? parsed.skinToneHex.toUpperCase()
        : DEFAULT_SKIN_PROFILE.skinToneHex;
    const preset = findClosestSkinPreset(hex, pc);
    const autoMst = findClosestMstFromHex(hex);
    const mstLevel = isMstLevel(parsed.mstLevel) ? parsed.mstLevel : autoMst.level;
    const mstUndertone = parsed.mstUndertone
      ? normalizeMstUndertone(parsed.mstUndertone, autoMst.undertone)
      : autoMst.undertone;
    const mstSwatch = getMstSwatch(mstLevel, mstUndertone);

    const portraitDataUrl =
      typeof parsed.portraitDataUrl === 'string' &&
      (parsed.portraitDataUrl.startsWith('data:image/') ||
        parsed.portraitDataUrl.startsWith('blob:') ||
        parsed.portraitDataUrl.startsWith('http://') ||
        parsed.portraitDataUrl.startsWith('https://') ||
        parsed.portraitDataUrl.startsWith('/'))
        ? parsed.portraitDataUrl
        : null;

    return {
      skinToneHex: hex,
      personalColor: pc,
      personalColorLabelKo: parsed.personalColorLabelKo || SEASON_BEST_SWATCHES[pc].labelKo,
      subTypeLabelKo: parsed.subTypeLabelKo || preset.subTypeLabelKo,
      gender: parsed.gender === 'female' ? 'female' : 'male',
      presetKey: parsed.presetKey || preset.key,
      mstLevel,
      mstUndertone,
      mstCode: parsed.mstCode || mstSwatch.code,
      portraitDataUrl,
    };
  } catch {
    return DEFAULT_SKIN_PROFILE;
  }
}

export function saveStoredSkinProfile(profile: Partial<StoredSkinProfile>): StoredSkinProfile {
  const current = getStoredSkinProfile();
  const nextPc = profile.personalColor
    ? normalizeSeasonKey(profile.personalColor)
    : current.personalColor;
  const nextHex =
    profile.skinToneHex && /^#[0-9a-fA-F]{6}$/.test(profile.skinToneHex)
      ? profile.skinToneHex.toUpperCase()
      : current.skinToneHex;
  const matched = findClosestSkinPreset(nextHex, nextPc);

  const hexChanged = nextHex !== current.skinToneHex;
  const autoMst = findClosestMstFromHex(nextHex);
  const mstLevel = isMstLevel(profile.mstLevel)
    ? profile.mstLevel
    : hexChanged || !isMstLevel(current.mstLevel)
      ? autoMst.level
      : current.mstLevel;
  const mstUndertone = profile.mstUndertone
    ? normalizeMstUndertone(profile.mstUndertone, autoMst.undertone)
    : hexChanged || !current.mstUndertone
      ? autoMst.undertone
      : current.mstUndertone;
  const mstSwatch = getMstSwatch(mstLevel, mstUndertone);

  const nextPortraitDataUrl =
    'portraitDataUrl' in profile
      ? typeof profile.portraitDataUrl === 'string' && profile.portraitDataUrl.trim()
        ? profile.portraitDataUrl.trim()
        : null
      : current.portraitDataUrl ?? null;

  const merged: StoredSkinProfile = {
    skinToneHex: nextHex,
    personalColor: nextPc,
    personalColorLabelKo: profile.personalColorLabelKo || SEASON_BEST_SWATCHES[nextPc].labelKo,
    subTypeLabelKo: profile.subTypeLabelKo || matched.subTypeLabelKo,
    gender: profile.gender || current.gender || 'male',
    presetKey: profile.presetKey || matched.key,
    mstLevel,
    mstUndertone,
    mstCode: profile.mstCode || mstSwatch.code,
    portraitDataUrl: nextPortraitDataUrl,
  };

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SKIN_PROFILE_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore storage quota errors
    }
  }
  return merged;
}
