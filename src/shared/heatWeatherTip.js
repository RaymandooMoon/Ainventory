/**
 * Heat level and advice sentence, shared by the server and the web client.
 */

/**
 * @typedef {{
 *   dayTarget?: string | null,
 *   tempMin?: number | null,
 *   tempMax?: number | null,
 *   hourlyFeelsLikeMax?: number | null,
 *   feelsLikeMax?: number | null,
 *   feelsLikeTemp?: number | null,
 * }} HeatReading
 */

/**
 * @param {unknown} value
 * @returns {value is number}
 */
const isReading = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * Highest feels-like temperature of the day. `feelsLikeMax` can be an estimate made from the
 * humidity of the moment, so it counts only when no hourly forecast is there.
 * @param {HeatReading} reading
 * @returns {number | null}
 */
function highestFeelsLike({ hourlyFeelsLikeMax, feelsLikeMax, feelsLikeTemp }) {
  const values = [
    isReading(hourlyFeelsLikeMax) ? hourlyFeelsLikeMax : feelsLikeMax,
    feelsLikeTemp,
  ].filter(isReading);
  return values.length > 0 ? Math.round(Math.max(...values)) : null;
}

/**
 * 3 (>= 35°C), 2 (>= 33°C), 1 (>= 28°C) or 0, by the higher of the day's maximum and feels-like.
 * @param {HeatReading} [reading]
 * @returns {0 | 1 | 2 | 3}
 */
export function resolveHeatLevel(reading = {}) {
  const values = [reading.tempMax, highestFeelsLike(reading)].filter(isReading);
  if (values.length === 0) return 0;
  const peak = Math.max(...values);
  if (peak >= 35) return 3;
  if (peak >= 33) return 2;
  if (peak >= 28) return 1;
  return 0;
}

const KO_FEELING = { 1: '덥습니다', 2: '매우 덥습니다', 3: '위험할 만큼 덥습니다' };
const KO_ADVICE = {
  1: '얇고 바람이 잘 통하는 반팔이나 민소매를 추천합니다.',
  2: '통기성 좋은 린넨·코튼 옷을 입고 물을 자주 마셔 주세요.',
  3: '통기성 좋은 린넨·코튼 옷을 입고 한낮 야외 활동은 줄여 주세요.',
};
const EN_OPENING = { 1: 'It will be hot', 2: 'It will be very hot', 3: 'Dangerous heat' };
const EN_ADVICE = {
  1: 'Go for thin, breathable short sleeves or sleeveless tops.',
  2: 'Wear breathable linen or cotton and drink water often.',
  3: 'Wear breathable linen or cotton and limit time outdoors at midday.',
};

/**
 * Advice in both languages from level 1 up, or null. Missing readings are left out of the text.
 * @param {HeatReading} [reading]
 * @returns {{ ko: string, en: string } | null}
 */
export function buildHeatWeatherTip(reading = {}) {
  const level = resolveHeatLevel(reading);
  if (level === 0) return null;

  const { tempMin, tempMax } = reading;
  const feels = highestFeelsLike(reading);
  const showFeels = feels !== null && (!isReading(tempMax) || feels > tempMax);
  const ko = [
    ...(isReading(tempMin) ? [`최저 ${Math.round(tempMin)}°C`] : []),
    ...(isReading(tempMax) ? [`최고 ${Math.round(tempMax)}°C`] : []),
    ...(showFeels ? [`체감 최고 ${feels}°C`] : []),
  ].join(', ');
  const en = [
    ...(isReading(tempMin) ? [`low ${Math.round(tempMin)}°C`] : []),
    ...(isReading(tempMax) ? [`high ${Math.round(tempMax)}°C`] : []),
    ...(showFeels ? [`feels like up to ${feels}°C`] : []),
  ].join(', ');
  const isTomorrow = reading.dayTarget === 'tomorrow';
  return {
    ko: `${isTomorrow ? '내일' : '오늘'} ${ko}로 ${KO_FEELING[level]}. ${KO_ADVICE[level]}`,
    en: `${EN_OPENING[level]} ${isTomorrow ? 'tomorrow' : 'today'} (${en}). ${EN_ADVICE[level]}`,
  };
}
