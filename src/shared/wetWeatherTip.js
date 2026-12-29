// Wet weather kind and advice sentence, shared by the server and the web client.

/**
 * @typedef {'rain' | 'snow' | 'sleet' | 'ice'} WetWeatherKind
 */

/**
 * @typedef {{
 *   isRainy?: boolean,
 *   isSnowy?: boolean,
 *   weatherCode?: number | null,
 *   precipitationType?: string | null,
 * }} WetWeatherKindInput
 */

/**
 * @typedef {{
 *   dayTarget?: string | null,
 *   precipProb?: number | null,
 *   kind?: WetWeatherKind,
 * }} WetWeatherTipInput
 */

/**
 * @param {unknown} value
 * @returns {value is number}
 */
const isReading = (value) => typeof value === 'number' && Number.isFinite(value);

const SLEET_CODES = new Set([66, 67, 68, 69]);
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);

/**
 * True for WMO snow codes; 80 to 82 are rain showers.
 * @param {number | null | undefined} code
 * @returns {boolean}
 */
export function isSnowWeatherCode(code) {
  return isReading(code) && SNOW_CODES.has(code);
}

/**
 * @param {number} code
 * @returns {boolean}
 */
const isRainWeatherCode = (code) => (code >= 51 && code <= 65) || (code >= 80 && code <= 82) || code >= 95;

/**
 * Returns 'sleet', 'snow', 'rain', 'ice', or null from precipitation flags and code.
 * @param {WetWeatherKindInput} [input]
 * @returns {WetWeatherKind | null}
 */
export function resolveWetWeatherKind(input = {}) {
  const { isRainy, isSnowy, weatherCode, precipitationType } = input;
  const type = typeof precipitationType === 'string' ? precipitationType.trim().toUpperCase() : '';
  const isSleetType = type === 'SLEET' || type === 'RAIN_AND_SNOW';
  const isSleetCode = isReading(weatherCode) && SLEET_CODES.has(weatherCode);
  if (isSleetCode || (isSleetType && (isRainy || isSnowy))) return 'sleet';
  const isSnowSignal = type.includes('SNOW') || isSnowWeatherCode(weatherCode);
  if (isSnowSignal) return 'snow';
  const isRainSignal = type === 'RAIN' || (isReading(weatherCode) && isRainWeatherCode(weatherCode));
  if (isRainSignal && isRainy) return 'rain';
  // Only a snow or ice advisory is left when isSnowy is on without any sign of snowfall.
  if (isSnowy) return 'ice';
  if (isRainy) return 'rain';
  return null;
}

/**
 * The kind of snowfall, or null when none falls. The precipitation type and the weather code decide;
 * isSnowy also comes from an ice advisory, so it counts only when neither of them is known.
 * @param {WetWeatherKindInput} [input]
 * @returns {'snow' | 'sleet' | null}
 */
export function resolveSnowfallKind(input = {}) {
  const kind = resolveWetWeatherKind(input);
  if (kind === 'snow' || kind === 'sleet') return kind;
  const isUnknown = !isReading(input.weatherCode) && !input.precipitationType;
  return isUnknown && input.isSnowy ? 'snow' : null;
}

/**
 * Builds wet weather advice in Korean and English for rain, snow, sleet, or a snow or ice advisory.
 * @param {WetWeatherTipInput} [input]
 * @returns {{ ko: string, en: string }}
 */
export function buildWetWeatherTip(input = {}) {
  const { dayTarget, precipProb, kind } = input;
  const dayKo = dayTarget === 'tomorrow' ? '내일' : '오늘';
  const dayEn = dayTarget === 'tomorrow' ? 'tomorrow' : 'today';
  const probKo = isReading(precipProb) ? `(${Math.round(precipProb)}%)` : '';
  const probEn = isReading(precipProb) ? ` (${Math.round(precipProb)}%)` : '';

  if (kind === 'snow') {
    return {
      ko: `${dayKo} 눈 소식${probKo}이 있습니다. 스웨이드 슈즈는 피하고 보온이 되는 아우터와 미끄럽지 않은 신발을 준비하세요.`,
      en: `Snow is in the forecast ${dayEn}${probEn}. Avoid suede shoes, and go with warm outerwear and shoes with good grip.`,
    };
  }
  if (kind === 'ice') {
    return {
      ko: `${dayKo} 눈이나 결빙 특보가 있습니다. 길이 미끄러울 수 있으니 미끄럽지 않은 신발과 보온이 되는 아우터를 준비하세요.`,
      en: `A snow or ice advisory is in place ${dayEn}. Roads can be slippery, so go with shoes with good grip and warm outerwear.`,
    };
  }
  if (kind === 'sleet') {
    return {
      ko: `${dayKo} 눈이나 비 소식${probKo}이 있습니다. 스웨이드 슈즈는 피하고 물에 강한 아우터와 미끄럽지 않은 신발을 준비하세요.`,
      en: `Snow or rain is in the forecast ${dayEn}${probEn}. Avoid suede shoes, and go with water-resistant outerwear and shoes with good grip.`,
    };
  }
  return {
    ko: `${dayKo} 비 소식${probKo}이 있습니다. 밝은 밑단 바지나 스웨이드 슈즈는 피하고 발수 아우터·가죽 슈즈 위주로 준비하세요.`,
    en: `Rain is in the forecast ${dayEn}${probEn}. Avoid light-colored hems and suede shoes, and go with water-resistant outerwear and leather shoes.`,
  };
}
