// Alert advice sentence shared by the server and the web client.

/**
 * @typedef {{
 *   alertStylingDirectives?: unknown,
 *   scenarioKey?: string | null,
 * }} AlertWeatherTipInput
 */

/**
 * Advice in both languages for earthquake, typhoon, or dry lightning, or null.
 * @param {AlertWeatherTipInput | null} [input]
 * @returns {{ ko: string, en: string } | null}
 */
export function buildAlertWeatherTip(input = {}) {
  const directives = Array.isArray(input?.alertStylingDirectives)
    ? input.alertStylingDirectives
    : [];
  if (directives.includes('disaster_earthquake')) {
    return {
      ko: '지진 재난 경보입니다. 옷보다 대피가 먼저입니다. 낙하물을 피해 안전한 곳으로 이동하고, 신발은 굽 낮은 운동화가 좋습니다.',
      en: 'Earthquake warning. Getting to safety comes before clothes. Keep away from falling objects, and choose low-heeled sneakers.',
    };
  }
  if (directives.includes('disaster_typhoon')) {
    return {
      ko: '강풍과 폭우가 동반된 태풍 경보입니다. 외출을 자제하고, 꼭 나가야 하면 우산 대신 방수 레인코트와 젖지 않는 신발을 챙기세요.',
      en: 'Typhoon warning with strong winds and heavy rain. Avoid going out. If you must, take a waterproof raincoat and water-resistant shoes instead of an umbrella.',
    };
  }
  if (input?.scenarioKey === 'dry_lightning') {
    return {
      ko: '비는 없지만 마른 하늘에 낙뢰 위험이 있습니다. 트인 곳을 피하고 실내로 들어가 주세요.',
      en: 'There is no rain, but lightning is possible. Avoid open areas and go indoors.',
    };
  }
  return null;
}
