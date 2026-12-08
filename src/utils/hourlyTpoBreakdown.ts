/**
 * Pure Hourly Feels-Like Weather & High-Precision TPO Styling Breakdown Engine.
 * Produces the 3-slot daily timeline (Morning / Afternoon / Evening), layering advisory,
 * and concise bilingual styling rationale for the Track B Hybrid A+B Studio Sheet.
 */

import {
  buildThreeSlotHourlyTimeline,
  type HourlyWeatherSlot,
} from './liveWeatherClient.ts';

export type StudioTpoKey = 'office' | 'formal_dining' | 'cafe_casual' | 'travel';
export type StudioTweakKey = 'warmer' | 'relaxed' | 'color_shift';
export type StudioPinSlotKey = 'outer' | 'top' | 'bottom' | 'shoes';

export interface HourlyTpoBreakdownInput {
  readonly weather?: {
    readonly date?: string;
    readonly tempMin?: number;
    readonly tempMax?: number;
    readonly avgTemp?: number;
    readonly precipProb?: number;
    readonly windSpeed?: number;
    readonly humidity?: number;
    readonly uvIndexMax?: number;
    readonly hourlySlots?: readonly HourlyWeatherSlot[];
  } | null;
  readonly tpoCategory?: string | null;
  readonly equippedNames?: Partial<Record<StudioPinSlotKey, string | null | undefined>>;
  readonly tweakMode?: StudioTweakKey | null;
  readonly pinnedSlots?: ReadonlySet<StudioPinSlotKey> | readonly StudioPinSlotKey[];
}

export interface HourlyTpoBreakdownResult {
  readonly slots: readonly HourlyWeatherSlot[];
  readonly diurnalSwingC: number;
  readonly maxPrecipProb: number;
  readonly layeringAlertKo: string;
  readonly layeringAlertEn: string;
  readonly rationaleKo: string;
  readonly rationaleEn: string;
}

const TPO_LABELS: Record<StudioTpoKey, { ko: string; en: string }> = {
  office: { ko: '오피스 일정', en: 'office schedule' },
  formal_dining: { ko: '포멀 모임', en: 'formal occasion' },
  cafe_casual: { ko: '캐주얼 외출', en: 'casual outing' },
  travel: { ko: '이동 · 여행', en: 'travel itinerary' },
};

const TWEAK_NOTES: Record<StudioTweakKey, { ko: string; en: string }> = {
  warmer: {
    ko: '보온 비중을 높여 초저녁 체감온도 하락까지 안정적으로 막아줍니다.',
    en: 'Boosted thermal warmth covers the evening feels-like drop comfortably.',
  },
  relaxed: {
    ko: '긴장감을 덜어낸 여유로운 실루엣으로 장시간 이동에도 부담이 적습니다.',
    en: 'A more relaxed silhouette keeps long hours comfortable without losing structure.',
  },
  color_shift: {
    ko: '톤온톤 명도 대비를 미세 조정해 단정하면서도 선명한 인상을 남깁니다.',
    en: 'Adjusted tonal contrast keeps the monochrome palette crisp and balanced.',
  },
};

export function normalizeStudioTpo(raw?: string | null): StudioTpoKey {
  const key = String(raw || '').trim().toLowerCase();
  if (key === 'formal_dining' || key === 'formal') return 'formal_dining';
  if (key === 'travel') return 'travel';
  if (key === 'cafe_casual' || key === 'casual' || key === 'date' || key === 'daily') {
    return 'cafe_casual';
  }
  return 'office';
}

export function buildHourlyTpoBreakdown(
  input: HourlyTpoBreakdownInput
): HourlyTpoBreakdownResult {
  const weather = input.weather ?? {};
  const slots: readonly HourlyWeatherSlot[] =
    Array.isArray(weather.hourlySlots) && weather.hourlySlots.length === 3
      ? weather.hourlySlots
      : buildThreeSlotHourlyTimeline({
          date: weather.date,
          tempMin: weather.tempMin,
          tempMax: weather.tempMax,
          avgTemp: weather.avgTemp,
          precipProb: weather.precipProb,
          windSpeed: weather.windSpeed,
          humidity: weather.humidity,
          uvIndexMax: weather.uvIndexMax,
        });

  const morning = slots[0];
  const afternoon = slots[1];
  const evening = slots[2];
  const temps = slots.map((s) => s.tempC);
  const minT = Math.min(...temps);
  const maxT = Math.max(...temps);
  const diurnalSwingC = Math.max(0, maxT - minT);
  const maxPrecipProb = Math.max(...slots.map((s) => s.precipProb));

  let layeringAlertKo = `오늘 기온 ${minT}°C–${maxT}°C · 실내외 온도 변화에 맞춘 가벼운 레이어링`;
  let layeringAlertEn = `Today ${minT}°C–${maxT}°C · Light layering for indoor-outdoor balance`;
  if (diurnalSwingC >= 8 && maxPrecipProb >= 45) {
    layeringAlertKo = `일교차 ${diurnalSwingC}°C · 퇴근길 비(${evening.precipProb}%) 예보로 발수 아우터 권장`;
    layeringAlertEn = `${diurnalSwingC}°C swing · Evening rain (${evening.precipProb}%) favors a water-repellent outer`;
  } else if (diurnalSwingC >= 8) {
    layeringAlertKo = `일교차 ${diurnalSwingC}°C · 출근(${morning.feelsLikeC}°C)과 오후(${afternoon.tempC}°C) 대비 탈착 아우터 권장`;
    layeringAlertEn = `${diurnalSwingC}°C swing · Removable outer recommended from morning (${morning.feelsLikeC}°C) to afternoon (${afternoon.tempC}°C)`;
  } else if (maxPrecipProb >= 45) {
    layeringAlertKo = `강수 확률 ${maxPrecipProb}% · 밑단 오염이 적은 하의와 방수 슈즈 매치 권장`;
    layeringAlertEn = `${maxPrecipProb}% rain chance · Pair dark hems with weather-safe footwear`;
  } else if (afternoon.uvIndex >= 6) {
    layeringAlertKo = `오후 ${afternoon.uvLabelKo} · 통기성 좋은 이너와 가벼운 겉옷 조합 권장`;
    layeringAlertEn = `Afternoon ${afternoon.uvLabelEn} · Breathable base layer recommended`;
  }

  const tpo = normalizeStudioTpo(input.tpoCategory);
  const tpoLabel = TPO_LABELS[tpo];
  const outerName = input.equippedNames?.outer?.trim();
  const topName = input.equippedNames?.top?.trim();

  const garmentLeadKo =
    outerName && topName
      ? `${topName} 위에 ${outerName}을(를) 매치했습니다.`
      : outerName
        ? `${outerName} 중심으로 실루엣을 잡았습니다.`
        : topName
          ? `${topName} 중심의 단정한 레이어 구성입니다.`
          : '통기성 좋은 이너 위에 탈착하기 편한 아우터를 매치했습니다.';

  const garmentLeadEn =
    outerName && topName
      ? `Paired ${outerName} over ${topName}.`
      : outerName
        ? `Anchored the look around ${outerName}.`
        : topName
          ? `Built a clean silhouette around ${topName}.`
          : 'Layered an easy-to-remove outer over a breathable base.';

  const pinnedList = Array.isArray(input.pinnedSlots)
    ? input.pinnedSlots
    : input.pinnedSlots
      ? Array.from(input.pinnedSlots)
      : [];
  const pinClauseKo =
    pinnedList.length > 0 ? ` 고정한 ${pinnedList.length}개 슬롯을 기준으로 균형을 유지합니다.` : '';
  const pinClauseEn =
    pinnedList.length > 0 ? ` Preserves your ${pinnedList.length} pinned slot(s).` : '';

  const tweakClauseKo = input.tweakMode ? ` ${TWEAK_NOTES[input.tweakMode].ko}` : '';
  const tweakClauseEn = input.tweakMode ? ` ${TWEAK_NOTES[input.tweakMode].en}` : '';

  const rationaleKo =
    `${minT}°C–${maxT}°C 기온 흐름과 ${tpoLabel.ko}에 맞춰 ${garmentLeadKo}` +
    ` 오후 실내외 온도 변화에 유연하게 대응하며, 퇴근 시간대(${evening.tempC}°C)에도 단정한 실루엣을 유지합니다.` +
    `${pinClauseKo}${tweakClauseKo}`;

  const rationaleEn =
    `For today's ${minT}°C–${maxT}°C range and ${tpoLabel.en}: ${garmentLeadEn}` +
    ` Adapts cleanly across afternoon warmth and the ${evening.tempC}°C evening commute.` +
    `${pinClauseEn}${tweakClauseEn}`;

  return {
    slots,
    diurnalSwingC,
    maxPrecipProb,
    layeringAlertKo,
    layeringAlertEn,
    rationaleKo,
    rationaleEn,
  };
}
