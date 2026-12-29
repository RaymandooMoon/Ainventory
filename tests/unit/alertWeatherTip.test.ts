import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWeatherRecommendations, fetchTomorrowWeather } from '../../server/engine.js';
import { buildAlertWeatherTip } from '../../src/shared/alertWeatherTip.js';

const EARTHQUAKE_TIP = {
  ko: '지진 재난 경보입니다. 옷보다 대피가 먼저입니다. 낙하물을 피해 안전한 곳으로 이동하고, 신발은 굽 낮은 운동화가 좋습니다.',
  en: 'Earthquake warning. Getting to safety comes before clothes. Keep away from falling objects, and choose low-heeled sneakers.',
};

const TYPHOON_TIP = {
  ko: '강풍과 폭우가 동반된 태풍 경보입니다. 외출을 자제하고, 꼭 나가야 하면 우산 대신 방수 레인코트와 젖지 않는 신발을 챙기세요.',
  en: 'Typhoon warning with strong winds and heavy rain. Avoid going out. If you must, take a waterproof raincoat and water-resistant shoes instead of an umbrella.',
};

const DRY_LIGHTNING_TIP = {
  ko: '비는 없지만 마른 하늘에 낙뢰 위험이 있습니다. 트인 곳을 피하고 실내로 들어가 주세요.',
  en: 'There is no rain, but lightning is possible. Avoid open areas and go indoors.',
};

describe('alertWeatherTip', () => {
  it('returns exact tips for earthquake, typhoon, and dry lightning', () => {
    assert.deepEqual(
      buildAlertWeatherTip({ alertStylingDirectives: ['disaster_earthquake'] }),
      EARTHQUAKE_TIP
    );
    assert.deepEqual(
      buildAlertWeatherTip({ alertStylingDirectives: ['disaster_typhoon'] }),
      TYPHOON_TIP
    );
    assert.deepEqual(
      buildAlertWeatherTip({ alertStylingDirectives: ['advisory'], scenarioKey: 'dry_lightning' }),
      DRY_LIGHTNING_TIP
    );
  });

  it('prefers earthquake, then typhoon, then dry lightning', () => {
    assert.deepEqual(
      buildAlertWeatherTip({
        alertStylingDirectives: ['disaster_typhoon', 'disaster_earthquake'],
        scenarioKey: 'dry_lightning',
      }),
      EARTHQUAKE_TIP
    );
    assert.deepEqual(
      buildAlertWeatherTip({
        alertStylingDirectives: ['disaster_typhoon'],
        scenarioKey: 'dry_lightning',
      }),
      TYPHOON_TIP
    );
  });

  it('returns null for normal weather and for missing or non-array directives', () => {
    assert.equal(buildAlertWeatherTip({ alertStylingDirectives: [], scenarioKey: 'live' }), null);
    assert.equal(
      buildAlertWeatherTip({ alertStylingDirectives: ['rain_storm', 'cold_wind'], scenarioKey: 'rainy_cool' }),
      null
    );
    assert.equal(buildAlertWeatherTip(), null);
    assert.equal(buildAlertWeatherTip(null), null);
    assert.equal(buildAlertWeatherTip({}), null);
    assert.equal(buildAlertWeatherTip({ alertStylingDirectives: 'disaster_typhoon' }), null);
    assert.equal(buildAlertWeatherTip({ alertStylingDirectives: 123, scenarioKey: null }), null);
  });

  it('puts alert tips ahead of wet weather tips in server recommendations', async () => {
    for (const [scenario, expected] of [
      ['earthquake', EARTHQUAKE_TIP],
      ['typhoon', TYPHOON_TIP],
      ['dry_lightning', DRY_LIGHTNING_TIP],
    ] as const) {
      const weather = await fetchTomorrowWeather('seoul', scenario);
      const res = buildWeatherRecommendations(weather, [], [], null, { isPremium: true });
      assert.equal(res.weather.weatherTip, expected.ko);
      assert.equal(res.weather.weatherTipEn, expected.en);
    }
  });
});
