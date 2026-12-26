import { DEFAULT_CITIES } from '../components/studio/outfitStudioConstants.ts';
import { resolveStudioCityDisplayLabel } from '../components/studio/outfitStudioFormatters.ts';
import { PERSONAL_COLOR_CATALOG } from '../shared/garmentTaxonomy.js';
import type {
  SelectedTpoPlace,
  StylingDensityPreference,
} from '../services/stylingPreferenceStore.ts';
import { isBagGarmentItem } from '../services/vtonQualityControl.ts';
import { localizeColorName } from './i18n.ts';

export interface OutfitRationaleItem {
  key: 'tpo' | 'weather' | 'density' | 'color';
  label: string;
  summary: string;
}

export interface OutfitRationaleNote {
  headline: string;
  equippedCount: number;
  items: OutfitRationaleItem[];
}

const DENSITY_KO: Record<string, string> = {
  minimal: '미니멀',
  balanced: '밸런스',
  layered: '레이어드',
};

const DENSITY_EN: Record<string, string> = {
  minimal: 'Minimal',
  balanced: 'Balanced',
  layered: 'Layered',
};

const HANGUL = /\p{Script=Hangul}/u;

const THERMAL_CHECK_SLOTS = new Set([
  'outer',
  'outer_mid',
  'top',
  'top_mid',
  'bottom',
  'onepiece',
  'dress',
  'shoes',
]);

const ENGLISH_SLOT_LABELS: Record<string, string> = {
  outer: 'outerwear',
  outer_mid: 'mid-layer jacket',
  top: 'top',
  top_mid: 'mid-layer top',
  bottom: 'bottom',
  onepiece: 'one-piece',
  dress: 'dress',
  shoes: 'shoes',
};

function readFiniteMinTemp(garment: Record<string, any>): number | null {
  const raw = garment?.min_temp;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const num = Number(raw);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function resolveGarmentDisplayName(
  garment: Record<string, any>,
  slotKey: string,
  lang: string
): string {
  const koName = String(garment?.name || '').trim();
  const enName = String(garment?.name_en || '').trim();
  if (lang === 'en') {
    if (enName && !HANGUL.test(enName)) return enName;
    if (koName && !HANGUL.test(koName)) return koName;
    return ENGLISH_SLOT_LABELS[slotKey] || 'item';
  }
  return koName || enName || '이 옷';
}

function findColdestRatedGarment(
  entries: Array<{ slotKey: string; garment: Record<string, any> }>,
  refTemp: number | null,
  lang: string
): { name: string; minTemp: number } | null {
  if (refTemp === null) return null;
  let picked: { slotKey: string; garment: Record<string, any>; minTemp: number } | null = null;
  for (const entry of entries) {
    if (!THERMAL_CHECK_SLOTS.has(entry.slotKey)) continue;
    const minTemp = readFiniteMinTemp(entry.garment);
    if (minTemp === null || minTemp < refTemp + 5) continue;
    if (!picked || minTemp > picked.minTemp) {
      picked = { slotKey: entry.slotKey, garment: entry.garment, minTemp };
    }
  }
  if (!picked) return null;
  return {
    name: resolveGarmentDisplayName(picked.garment, picked.slotKey, lang),
    minTemp: picked.minTemp,
  };
}

interface WarmthInput {
  readonly lang: string;
  readonly coldItem: { name: string; minTemp: number } | null;
  readonly isOuterMissing: boolean;
  readonly isWarmthKnown: boolean;
  readonly hasOuter: boolean;
  /** 실제 기온이 없어 체감온도로 비교했는지 */
  readonly comparedFeelsLike: boolean;
}

// 옷에 적힌 최저 기온으로 확인되는 만큼만 말해요.
function describeWarmth({ lang, coldItem, isOuterMissing, isWarmthKnown, hasOuter, comparedFeelsLike }: WarmthInput): string {
  const en = lang === 'en';
  const basis = en
    ? `the ${comparedFeelsLike ? 'feels-like' : 'actual'} temperature`
    : comparedFeelsLike ? '체감온도와' : '실제 기온과';
  if (coldItem) {
    return en
      ? `may feel cold: the ${coldItem.name} is listed down to ${coldItem.minTemp}°C.`
      : `기준으로는 추울 수 있어요. ${coldItem.name}에 적힌 최저 기온은 ${coldItem.minTemp}°C예요.`;
  }
  if (isOuterMissing) {
    return en ? 'may feel cold without outerwear.' : '기준으로는 추울 수 있어요. 겉옷이 빠져 있어요.';
  }
  if (!isWarmthKnown) {
    return en
      ? 'some of these clothes list no temperature range, so warmth is not checked.'
      : '기준이에요. 적정 기온이 적혀 있지 않은 옷이 있어 따뜻한 정도는 확인하지 못했어요.';
  }
  if (hasOuter) {
    return en
      ? `outerwear included, checked against ${basis}.`
      : `기준이에요. ${basis} 옷에 적힌 최저 기온을 비교해 겉옷까지 챙겼어요.`;
  }
  return en
    ? `light layering, checked against ${basis}.`
    : `기준이에요. ${basis} 옷에 적힌 최저 기온을 비교해 겉옷 없이 가볍게 구성했어요.`;
}

// 예전에 한글 이름으로 저장된 퍼스널 컬러도 영어로 바꿔요. 모르는 한글 이름은 영어 노트에 쓰지 않아요.
function englishSeasonLabel(label: string): string {
  const known = Object.values(PERSONAL_COLOR_CATALOG).find(({ ko }) => ko === label);
  if (known) return known.en;
  return HANGUL.test(label) ? 'your personal color' : label.replaceAll('_', ' ');
}

function englishPlaceName(name: string): string {
  if (!HANGUL.test(name)) return name;
  const normalize = (value: string) => value.replace(/\s*·\s*/g, ' ').trim();
  const city = DEFAULT_CITIES.find(({ name: label }) => normalize(label) === normalize(name));
  const result = resolveStudioCityDisplayLabel({
    cityKey: city?.key ?? '',
    cities: DEFAULT_CITIES,
    weather: { cityName: name },
    lang: 'en',
  });
  return !result.trim() || HANGUL.test(result) ? 'Your area' : result;
}

// 오른쪽 착장 칩과 개수가 일치하도록 양말과 이너를 포함한 모든 착용 의류를 집계합니다.
function collectEquippedEntries(
  slots: Record<string, any> | null | undefined
): Array<{ slotKey: string; garment: Record<string, any> }> {
  if (!slots || typeof slots !== 'object') return [];
  const seen = new Set<string>();
  const out: Array<{ slotKey: string; garment: Record<string, any> }> = [];
  for (const [k, g] of Object.entries(slots)) {
    if (!g || typeof g !== 'object') continue;
    const key = String(g.id ?? `${k}:${g.name}`);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ slotKey: k, garment: g });
  }
  return out;
}

/**
 * Generates a deterministic 0ms stylist rationale note explaining WHY
 * the current outfit was composed (Place/TPO, Weather, Layering Density, Color/Skin Harmony).
 */
export function buildOutfitRationaleNote({
  slots,
  weather,
  selectedPlace,
  stylingPref,
  skinProfile,
  lang = 'ko',
}: {
  slots: Record<string, any> | null | undefined;
  weather?: Record<string, any> | null;
  selectedPlace?: SelectedTpoPlace | null;
  stylingPref?: StylingDensityPreference | null;
  skinProfile?: Record<string, any> | null;
  lang?: string;
}): OutfitRationaleNote {
  const equippedEntries = collectEquippedEntries(slots);
  const equipped = equippedEntries.map((entry) => entry.garment);
  const count = equipped.length;
  // 실제로 가방 아이템을 착용한 경우에만 가방 포함으로 표시합니다.
  const hasEquippedBag = equippedEntries.some(({ slotKey, garment }) =>
    isBagGarmentItem({
      slot: slotKey,
      category: garment.category,
      subcategory: garment.subcategory,
      name: garment.name,
    })
  );
  const densityKey = stylingPref?.density || 'balanced';
  const densityLabel = lang === 'en' ? DENSITY_EN[densityKey] : DENSITY_KO[densityKey];

  const isWeatherUnknown =
    weather?.reading === 'pending' || weather?.reading === 'unavailable';
  const actualTemp =
    !isWeatherUnknown && typeof weather?.currentTemp === 'number' && Number.isFinite(weather.currentTemp)
      ? Math.round(weather.currentTemp)
      : !isWeatherUnknown && typeof weather?.tempMin === 'number' && typeof weather?.tempMax === 'number'
        ? Math.round((weather.tempMin + weather.tempMax) / 2)
        : null;
  const feelsLikeTemp =
    !isWeatherUnknown && typeof weather?.feelsLikeTemp === 'number' && Number.isFinite(weather.feelsLikeTemp)
      ? Math.round(weather.feelsLikeTemp)
      : !isWeatherUnknown && typeof weather?.feelsLikeMin === 'number' && typeof weather?.feelsLikeMax === 'number'
        ? Math.round((weather.feelsLikeMin + weather.feelsLikeMax) / 2)
        : null;
  const uvIndex =
    !isWeatherUnknown && typeof weather?.uvIndex === 'number' && Number.isFinite(weather.uvIndex)
      ? Math.round(weather.uvIndex)
      : null;
  const primaryAlert =
    !isWeatherUnknown && Array.isArray(weather?.alerts) && weather.alerts.length > 0
      ? weather.alerts[0]
      : null;
  const isRainy = !isWeatherUnknown && Boolean(weather?.isRainy || weather?.isRaining);
  const isWindy = !isWeatherUnknown && Boolean(weather?.isWindy);

  // 1. Place & TPO rationale
  const rawPlace = selectedPlace?.name || weather?.cityName || (lang === 'en' ? 'Daily' : '데일리');
  const placeName = lang === 'en' ? englishPlaceName(rawPlace) : rawPlace;
  const tpoText = selectedPlace
    ? lang === 'en'
      ? `${placeName} (${(selectedPlace.tpoLabelEn || 'Daily')}) — matched formality & silhouette to the destination.`
      : `${selectedPlace.name} · ${selectedPlace.tpoLabelKo} 분위기에 맞춰 실루엣과 포멀도를 조율했습니다.`
    : lang === 'en'
      ? `${placeName} daily schedule — balanced clean lines for versatile movement.`
      : `${placeName} 일정에 맞춰 부담 없이 소화할 수 있는 균형 잡힌 실루엣으로 구성했습니다.`;

  // 2. Weather rationale (Actual + Feels-Like + UV + Active Alert)
  const hasOuter = Boolean(slots?.outer || slots?.outer_mid);
  const feelsPartKo =
    feelsLikeTemp !== null && actualTemp !== null && feelsLikeTemp !== actualTemp
      ? `(체감 ${feelsLikeTemp}°C)`
      : feelsLikeTemp !== null && actualTemp === null
        ? `체감 ${feelsLikeTemp}°C`
        : '';
  const feelsPartEn =
    feelsLikeTemp !== null && actualTemp !== null && feelsLikeTemp !== actualTemp
      ? ` (feels like ${feelsLikeTemp}°C)`
      : feelsLikeTemp !== null && actualTemp === null
        ? `Feels like ${feelsLikeTemp}°C`
        : '';
  const uvPartKo = uvIndex !== null && uvIndex >= 6 ? ` · 자외선 높음(UV ${uvIndex})` : '';
  const uvPartEn = uvIndex !== null && uvIndex >= 6 ? ` · High UV (${uvIndex})` : '';
  const alertPartKo = primaryAlert?.title ? ` · ${primaryAlert.title} 보정 반영` : '';
  const alertTitle = primaryAlert?.titleEn || primaryAlert?.title;
  const alertPartEn = alertTitle
    ? ` · Adjusted for ${HANGUL.test(alertTitle) ? 'Weather Advisory' : alertTitle}`
    : '';

  const refTemp = actualTemp ?? feelsLikeTemp;
  const coldItem = findColdestRatedGarment(equippedEntries, refTemp, lang);
  const isOuterMissing = !hasOuter && refTemp !== null && refTemp <= 5 && count > 0;
  const thermalEntries = equippedEntries.filter(({ slotKey }) => THERMAL_CHECK_SLOTS.has(slotKey));
  const isWarmthKnown =
    thermalEntries.length > 0 &&
    thermalEntries.every(({ garment }) => readFiniteMinTemp(garment) !== null);
  const weatherPrefixKo =
    `${actualTemp !== null ? `${actualTemp}°C` : ''}${feelsPartKo}` +
    `${isRainy ? ' · 강수' : ''}${isWindy ? ' · 바람' : ''}${uvPartKo}${alertPartKo}`;
  const weatherPrefixEn =
    `${actualTemp !== null ? `${actualTemp}°C` : ''}${feelsPartEn}` +
    `${isRainy ? ' · Rain' : ''}${isWindy ? ' · Windy' : ''}${uvPartEn}${alertPartEn}`;

  const warmthInput = { lang, coldItem, isOuterMissing, isWarmthKnown, hasOuter, comparedFeelsLike: actualTemp === null };

  const weatherSummary =
    actualTemp !== null || feelsLikeTemp !== null
      ? lang === 'en'
        ? `${weatherPrefixEn} — ${describeWarmth(warmthInput)}`
        : `${weatherPrefixKo} ${describeWarmth(warmthInput)}`
      : lang === 'en'
        ? 'The weather is not available, so warmth is not checked.'
        : '날씨를 읽지 못해 따뜻한 정도는 확인하지 못했어요.';

  // 3. Density & Accessories rationale
  const bagNote = hasEquippedBag
    ? lang === 'en'
      ? 'Bag included'
      : '가방 포함'
    : lang === 'en'
      ? 'No bag'
      : '가방 제외';
  const accNote = stylingPref?.includeAccessory
    ? lang === 'en'
      ? 'Accessories on'
      : '액세서리 포함'
    : lang === 'en'
      ? 'Minimal accessories'
      : '액세서리 절제';
  const densitySummary =
    lang === 'en'
      ? `${densityLabel} density (${count} pcs · ${bagNote} · ${accNote}) applied to avoid over-layering.`
      : `${densityLabel} 밀도(${count}종 · ${bagNote} · ${accNote}) 설정을 반영해 불필요한 껴입기를 줄였습니다.`;

  // 4. Color & Skin Tone Harmony
  const colorNames = Array.from(
    new Set(
      equipped
        .map((g) => localizeColorName(String(g.color_name || '').trim(), lang))
        .filter(Boolean)
    )
  ).slice(0, 3);
  const seasonCode = String(
    skinProfile?.seasonLabel || skinProfile?.subType || skinProfile?.personalColor || ''
  ).trim();
  const season = PERSONAL_COLOR_CATALOG[seasonCode as keyof typeof PERSONAL_COLOR_CATALOG];
  const seasonLabel = lang === 'en'
    ? season?.en ?? englishSeasonLabel(seasonCode)
    : season?.ko ?? seasonCode;
  const colorSummary =
    lang === 'en'
      ? `${colorNames.length > 0 ? colorNames.join(' · ') : 'Neutral'} palette${
          seasonLabel ? ` harmonized with ${seasonLabel}` : ''
        } for clean visual balance.`
      : `${colorNames.length > 0 ? colorNames.join(' · ') : '뉴트럴'} 컬러 조합${
          seasonLabel ? `을 ${seasonLabel} 피부톤에 맞춰` : '으로'
        } 얼굴 톤이 또렷해 보이도록 배색했습니다.`;

  const shortPlace = selectedPlace
    ? `${lang === 'en' ? placeName : selectedPlace.name} (${lang === 'en' ? (selectedPlace.tpoLabelEn || 'Daily') : selectedPlace.tpoLabelKo})`
    : lang === 'en'
      ? 'Daily Look'
      : '데일리 코디';
  const headlineTemp = feelsLikeTemp ?? actualTemp;
  const tempToken =
    actualTemp !== null && feelsLikeTemp !== null && feelsLikeTemp !== actualTemp
      ? lang === 'en'
        ? `${actualTemp}°C (Feels ${feelsLikeTemp}°C)`
        : `${actualTemp}°C(체감 ${feelsLikeTemp}°C)`
      : headlineTemp !== null
        ? `${headlineTemp}°C`
        : '';
  // 기온만 적어요. 충분한지는 날씨 줄에서 말해요.
  const headline = [
    shortPlace,
    lang === 'en' ? `${densityLabel} ${count} pcs` : `${densityLabel} ${count}종`,
    tempToken,
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    headline,
    equippedCount: count,
    items: [
      {
        key: 'tpo',
        label: lang === 'en' ? 'Place · TPO' : '장소 · TPO',
        summary: tpoText,
      },
      {
        key: 'weather',
        label: lang === 'en' ? 'Temp · Weather' : '기온 · 날씨',
        summary: weatherSummary,
      },
      {
        key: 'density',
        label: lang === 'en' ? 'Layer Density' : '착장 밀도',
        summary: densitySummary,
      },
      {
        key: 'color',
        label: lang === 'en' ? 'Color · Tone' : '컬러 · 피부톤',
        summary: colorSummary,
      },
    ],
  };
}
