import { hexToRgb, rgbToCieLab } from '../shared/colorMath.js';
import { isGuestOnMemberDevice, matchesExpectedDeviceOwner } from './deviceOwner.ts';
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
  genderConfirmed?: boolean;
  presetKey: string;
  mstLevel?: MstLevel;
  mstUndertone?: MstUndertone;
  mstCode?: string;
  portraitDataUrl?: string | null;
}

export function getConfirmedSkinGender(
  profile?: Pick<StoredSkinProfile, 'gender' | 'genderConfirmed'> | null
): 'male' | 'female' | undefined {
  if (!profile?.genderConfirmed) return undefined;
  return profile.gender === 'female'
    ? 'female'
    : profile.gender === 'male'
      ? 'male'
      : undefined;
}

export interface SkinProfileUpdateInput
  extends Omit<Partial<StoredSkinProfile>, 'personalColor' | 'gender'> {
  personalColor?: PersonalColorSeasonKey | string | null;
  gender?: 'male' | 'female' | string | null;
}

const SKIN_PROFILE_STORAGE_KEY = 'ainventory_skin_profile_v1';

const SEASON_SUBTYPE_PREFIXES: Record<PersonalColorSeasonKey, readonly string[]> = {
  spring_warm: ['봄', 'spring'],
  summer_cool: ['여름', 'summer'],
  autumn_warm: ['가을', 'autumn'],
  winter_cool: ['겨울', 'winter'],
};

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

// 서브타입 문구가 지정한 퍼스널 컬러 계절과 같은 계열인지 확인합니다.
export function isSubTypeCompatibleWithSeason(
  subTypeLabelKo?: string | null,
  season?: PersonalColorSeasonKey | string | null
): boolean {
  const label = String(subTypeLabelKo || '')
    .trim()
    .toLowerCase();
  if (!label) return false;
  const normalizedSeason = normalizeSeasonKey(season);
  return SEASON_SUBTYPE_PREFIXES[normalizedSeason].some((prefix) => label.startsWith(prefix));
}

function isPresetCompatibleWithSeason(
  presetKey: string | null | undefined,
  season: PersonalColorSeasonKey
): boolean {
  if (!presetKey) return false;
  const found = SKIN_TONE_MANNEQUIN_PRESETS.find((preset) => preset.key === presetKey);
  return Boolean(found && found.personalColor === season);
}

// 같은 계절 프리셋 가운데 피부톤과 가장 가까운 항목을 고릅니다.
export function findClosestPresetForSeason(
  skinToneHex: string,
  personalColor: PersonalColorSeasonKey | string
): SkinTonePreset {
  const season = normalizeSeasonKey(personalColor);
  const seasonPresets = SKIN_TONE_MANNEQUIN_PRESETS.filter(
    (preset) => preset.personalColor === season
  );
  const pool = seasonPresets.length > 0 ? seasonPresets : SKIN_TONE_MANNEQUIN_PRESETS;
  const targetRgb = hexToRgb(skinToneHex || '#DFBA9B');
  const targetLab = rgbToCieLab(targetRgb.r, targetRgb.g, targetRgb.b);

  let best = pool[0];
  let bestDist = Number.POSITIVE_INFINITY;

  for (const preset of pool) {
    const pRgb = hexToRgb(preset.skinToneHex);
    const pLab = rgbToCieLab(pRgb.r, pRgb.g, pRgb.b);
    const dL = targetLab.L - pLab.L;
    const da = targetLab.a - pLab.a;
    const db = targetLab.b - pLab.b;
    const dist = Math.sqrt(dL * dL + da * da * 1.4 + db * db * 1.4);
    if (dist < bestDist) {
      bestDist = dist;
      best = preset;
    }
  }
  return best;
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

// 저장소를 쓰지 않고 계절과 서브타입이 일치하는 피부 프로필을 계산합니다.
export function resolveSkinProfile(
  profile: SkinProfileUpdateInput,
  base: StoredSkinProfile = DEFAULT_SKIN_PROFILE
): StoredSkinProfile {
  const nextPc = profile.personalColor
    ? normalizeSeasonKey(profile.personalColor)
    : base.personalColor;
  const nextHex =
    profile.skinToneHex && /^#[0-9a-fA-F]{6}$/.test(profile.skinToneHex)
      ? profile.skinToneHex.toUpperCase()
      : base.skinToneHex;
  const seasonPreset = findClosestPresetForSeason(nextHex, nextPc);

  const hexChanged = nextHex !== base.skinToneHex;
  const autoMst = findClosestMstFromHex(nextHex);
  const mstLevel = isMstLevel(profile.mstLevel)
    ? profile.mstLevel
    : hexChanged || !isMstLevel(base.mstLevel)
      ? autoMst.level
      : base.mstLevel;
  const mstUndertone = profile.mstUndertone
    ? normalizeMstUndertone(profile.mstUndertone, autoMst.undertone)
    : hexChanged || !base.mstUndertone
      ? autoMst.undertone
      : base.mstUndertone;
  const mstSwatch = getMstSwatch(mstLevel, mstUndertone);

  // 같은 계절의 피부 분석 서브타입은 유지하고, 계절이 바뀌면 새 계절 기준으로 다시 맞춥니다.
  const candidateSubType = profile.subTypeLabelKo || base.subTypeLabelKo;
  const resolvedSubType = isSubTypeCompatibleWithSeason(candidateSubType, nextPc)
    ? candidateSubType
    : seasonPreset.subTypeLabelKo;

  const candidateSeasonLabel = profile.personalColorLabelKo || base.personalColorLabelKo;
  const resolvedSeasonLabel = isSubTypeCompatibleWithSeason(candidateSeasonLabel, nextPc)
    ? candidateSeasonLabel
    : SEASON_BEST_SWATCHES[nextPc].labelKo;

  const candidatePresetKey = profile.presetKey || base.presetKey;
  const resolvedPresetKey = isPresetCompatibleWithSeason(candidatePresetKey, nextPc)
    ? candidatePresetKey
    : seasonPreset.key;

  const hasExplicitBinaryGender =
    profile.gender === 'female' || profile.gender === 'male';
  const resolvedGender: 'male' | 'female' | undefined =
    profile.gender === 'female'
      ? 'female'
      : profile.gender === 'male'
        ? 'male'
        : profile.gender === null
          ? undefined
          : base.gender === 'female' || base.gender === 'male'
            ? base.gender
            : undefined;
  const resolvedGenderConfirmed: true | undefined =
    resolvedGender &&
    (profile.genderConfirmed === true ||
      (profile.genderConfirmed !== false &&
        base.genderConfirmed === true &&
        (!hasExplicitBinaryGender || profile.gender === base.gender)))
      ? true
      : undefined;

  const resolvedMstCode =
    profile.mstCode && (!hexChanged || profile.mstCode !== base.mstCode)
      ? profile.mstCode
      : mstSwatch.code;

  const nextPortraitDataUrl =
    'portraitDataUrl' in profile
      ? typeof profile.portraitDataUrl === 'string' && profile.portraitDataUrl.trim()
        ? profile.portraitDataUrl.trim()
        : null
      : base.portraitDataUrl ?? null;

  return {
    skinToneHex: nextHex,
    personalColor: nextPc,
    personalColorLabelKo: resolvedSeasonLabel,
    subTypeLabelKo: resolvedSubType,
    ...(resolvedGender ? { gender: resolvedGender } : {}),
    ...(resolvedGenderConfirmed ? { genderConfirmed: true } : {}),
    presetKey: resolvedPresetKey,
    mstLevel,
    mstUndertone,
    mstCode: resolvedMstCode,
    portraitDataUrl: nextPortraitDataUrl,
  };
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
    const preset = findClosestPresetForSeason(hex, pc);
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

    const resolvedSeasonLabel = isSubTypeCompatibleWithSeason(parsed.personalColorLabelKo, pc)
      ? parsed.personalColorLabelKo!
      : SEASON_BEST_SWATCHES[pc].labelKo;
    const resolvedSubType = isSubTypeCompatibleWithSeason(parsed.subTypeLabelKo, pc)
      ? parsed.subTypeLabelKo!
      : preset.subTypeLabelKo;
    const resolvedPresetKey = isPresetCompatibleWithSeason(parsed.presetKey, pc)
      ? parsed.presetKey!
      : preset.key;

    const storedGender: 'male' | 'female' | undefined =
      parsed.gender === 'female'
        ? 'female'
        : parsed.gender === 'male'
          ? 'male'
          : undefined;
    const storedGenderConfirmed: true | undefined =
      storedGender && parsed.genderConfirmed === true ? true : undefined;

    return {
      skinToneHex: hex,
      personalColor: pc,
      personalColorLabelKo: resolvedSeasonLabel,
      subTypeLabelKo: resolvedSubType,
      ...(storedGender ? { gender: storedGender } : {}),
      ...(storedGenderConfirmed ? { genderConfirmed: true } : {}),
      presetKey: resolvedPresetKey,
      mstLevel,
      mstUndertone,
      mstCode: parsed.mstCode || mstSwatch.code,
      portraitDataUrl,
    };
  } catch {
    return DEFAULT_SKIN_PROFILE;
  }
}

export interface SaveStoredSkinProfileOptions {
  expectedOwnerId?: string;
}

export function saveStoredSkinProfile(profile: SkinProfileUpdateInput): StoredSkinProfile;
export function saveStoredSkinProfile(
  profile: SkinProfileUpdateInput,
  options?: SaveStoredSkinProfileOptions
): StoredSkinProfile | null;
export function saveStoredSkinProfile(
  profile: SkinProfileUpdateInput,
  options?: SaveStoredSkinProfileOptions
): StoredSkinProfile | null {
  // 비동기 작업 시작 시점의 회원과 다르면 피부 프로필을 저장하지 않는다.
  if (!matchesExpectedDeviceOwner(options?.expectedOwnerId)) {
    return null;
  }

  // 회원이 쓰던 기기의 샘플 화면에서는 값만 계산하고 저장하지 않는다.
  if (isGuestOnMemberDevice()) {
    return resolveSkinProfile(profile, DEFAULT_SKIN_PROFILE);
  }

  const merged = resolveSkinProfile(profile, getStoredSkinProfile());

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SKIN_PROFILE_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore storage quota errors
    }
  }
  return merged;
}
