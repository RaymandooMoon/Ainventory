/**
 * Shared heat level and weather tip helpers for server and client.
 */

/**
 * Picks the highest finite reading among tempMax, feelsLikeMax, and feelsLikeTemp.
 * Returns 3 (>=35), 2 (>=33), 1 (>=28), or 0 otherwise.
 * @param {{ tempMax?: number | null, feelsLikeMax?: number | null, feelsLikeTemp?: number | null }} [input]
 * @returns {0 | 1 | 2 | 3}
 */
export function resolveHeatLevel({ tempMax, feelsLikeMax, feelsLikeTemp } = {}) {
  const values = [tempMax, feelsLikeMax, feelsLikeTemp].filter(
    (value) => typeof value === 'number' && Number.isFinite(value)
  );
  if (values.length === 0) return 0;
  const peak = Math.max(...values);
  if (peak >= 35) return 3;
  if (peak >= 33) return 2;
  if (peak >= 28) return 1;
  return 0;
}

/**
 * Builds bilingual heat advice for level >= 1, or null for level 0.
 * @param {{
 *   dayTarget?: string | null,
 *   tempMin?: number | null,
 *   tempMax?: number | null,
 *   feelsLikeMax?: number | null,
 *   feelsLikeTemp?: number | null,
 * }} [input]
 * @returns {{ ko: string, en: string } | null}
 */
export function buildHeatWeatherTip({
  dayTarget,
  tempMin,
  tempMax,
  feelsLikeMax,
  feelsLikeTemp,
} = {}) {
  const level = resolveHeatLevel({ tempMax, feelsLikeMax, feelsLikeTemp });
  if (level === 0) return null;

  const isTomorrow = dayTarget === 'tomorrow';
  const dayKo = isTomorrow ? '내일' : '오늘';
  const dayEn = isTomorrow ? 'tomorrow' : 'today';
  const min =
    typeof tempMin === 'number' && Number.isFinite(tempMin) ? Math.round(tempMin) : tempMin;
  const max =
    typeof tempMax === 'number' && Number.isFinite(tempMax) ? Math.round(tempMax) : tempMax;

  if (level === 3) {
    return {
      ko: `${dayKo} 최저 ${min}°C, 최고 ${max}°C이고 체감 더위가 매우 심합니다. 통기성 좋은 린넨·코튼 옷을 입고 한낮 야외 활동은 줄여 주세요.`,
      en: `Dangerous heat ${dayEn}, from ${min}°C to ${max}°C. Wear breathable linen or cotton and limit time outdoors at midday.`,
    };
  }
  if (level === 2) {
    return {
      ko: `${dayKo} 최저 ${min}°C, 최고 ${max}°C로 매우 덥습니다. 통기성 좋은 린넨·코튼 옷을 입고 물을 자주 마셔 주세요.`,
      en: `It will be very hot ${dayEn}, from ${min}°C to ${max}°C. Wear breathable linen or cotton and drink water often.`,
    };
  }
  return {
    ko: `${dayKo} 최저 ${min}°C, 최고 ${max}°C로 덥습니다. 얇고 바람이 잘 통하는 반팔이나 민소매를 추천합니다.`,
    en: `It will be hot ${dayEn}, from ${min}°C to ${max}°C. Go for thin, breathable short sleeves or sleeveless tops.`,
  };
}
