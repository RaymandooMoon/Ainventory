import { costPerWear } from '../src/shared/costPerWear.js';
import { buildAlertWeatherTip } from '../src/shared/alertWeatherTip.js';
import { buildHeatWeatherTip } from '../src/shared/heatWeatherTip.js';
import { buildWetWeatherTip, isSnowWeatherCode, resolveWetWeatherKind } from '../src/shared/wetWeatherTip.js';
import {
  HOURLY_FORECAST_PARAM,
  hasSameClockTimeZonesForDate,
  pickHourlyFeelsLikeMax,
  pickHourlyForecastSlots,
  widenRangeToHours,
} from '../src/shared/hourlyForecast.js';
import {
  COLOR_PALETTE,
  colorSimilarityScore,
  deltaE76,
  parseHexToRgb,
  rgbToCieLab,
} from '../src/shared/colorMath.js';
import {
  CITY_COORDS as SHARED_CITY_COORDS,
  STUDIO_SEED_BY_SUBCATEGORY,
  WEAR_SLOTS_11,
  getPersonalColorLabels,
  getStudioSeedImageForGarment,
  resolveMacroPersonalColor,
  resolveManifestSlotAndGlb,
} from '../src/shared/garmentTaxonomy.js';
import {
  LOOK_STYLE_PRESETS,
  applyPaywallToRecommendations,
  buildLookRecommendationPayload,
  extractCooldownContext,
  generateStyledLookCandidates,
  isBottomBeltCompatible,
  parseGarmentDetails,
  resolveLookStylePresetKey,
  selectDistinctVariantsFromCandidates,
} from '../src/shared/outfitStylingEngine.js';
import { doesGarmentMatchProfileGender } from '../src/shared/underwearStylingEngine.js';
import { computeBodyMetrics } from './wardrobeStatsAndGenerator.js';
import {
  classifyUvLevel,
  estimateFeelsLikeTemp,
  fetchGoogleWeatherSnapshot,
  formatDateKeyInTimeZone,
} from './googleWeatherService.js';
import { getServerGoogleMapsApiKey } from './mapsProxyService.js';

export {
  COLOR_PALETTE,
  LOOK_STYLE_PRESETS,
  STUDIO_SEED_BY_SUBCATEGORY,
  WEAR_SLOTS_11,
  applyPaywallToRecommendations,
  colorSimilarityScore,
  getStudioSeedImageForGarment,
  isBottomBeltCompatible,
  parseGarmentDetails,
  resolveManifestSlotAndGlb,
};

const CITY_MAP = {
  ...Object.fromEntries(
    SHARED_CITY_COORDS.map((c) => [c.key, { name: c.name, nameEn: c.nameEn, lat: c.lat, lon: c.lon }])
  ),
  bundang: { name: '성남 · 분당', nameEn: 'Seongnam · Bundang', lat: 37.3827, lon: 127.1189 },
  incheon: { name: '인천 · 송도', nameEn: 'Incheon · Songdo', lat: 37.3886, lon: 126.643 },
  daejeon: { name: '대전', nameEn: 'Daejeon', lat: 36.3504, lon: 127.3845 },
  daegu: { name: '대구', nameEn: 'Daegu', lat: 35.8714, lon: 128.6014 },
};

const ORDERED_CITY_KEYS = [
  'seoul',
  'gangnam_yeoksam',
  'mapo_yeonnam',
  'seongdong_seongsu',
  'jongno_samcheong',
  'yongsan_hannam',
  'bundang_jeongja',
  'busan_haeundae',
  'jeju_aewol',
  'bundang',
  'incheon',
  'daejeon',
  'daegu',
  'busan',
  'jeju',
  'tokyo',
  'newyork',
  'paris',
];

const WEATHER_SCENARIOS = {
  crisp_autumn: {
    label: '선선한 가을 맑음',
    condition: '맑음',
    weatherCode: 1,
    tempMin: 7,
    tempMax: 16,
    feelsLikeMin: 6,
    feelsLikeMax: 15,
    feelsLikeTemp: 11,
    uvIndex: 4,
    uvLevel: 'moderate',
    precipitationType: 'NONE',
    precipProb: 10,
    windSpeed: 11,
    humidity: 48,
    alerts: [],
    alertStylingDirectives: [],
    isSimulated: true,
  },
  cloudy_overcast: {
    label: '구름 낀 흐린 날',
    condition: '흐림',
    weatherCode: 3,
    tempMin: 10,
    tempMax: 16,
    feelsLikeMin: 9,
    feelsLikeMax: 15,
    feelsLikeTemp: 12,
    uvIndex: 2,
    uvLevel: 'low',
    precipitationType: 'NONE',
    precipProb: 25,
    windSpeed: 10,
    humidity: 66,
    alerts: [],
    alertStylingDirectives: [],
    isSimulated: true,
  },
  rainy_cool: {
    label: '비 오는 쌀쌀한 날',
    condition: '비 예보',
    weatherCode: 61,
    tempMin: 9,
    tempMax: 13,
    feelsLikeMin: 6,
    feelsLikeMax: 10,
    feelsLikeTemp: 8,
    uvIndex: 1,
    uvLevel: 'low',
    precipitationType: 'RAIN',
    precipProb: 80,
    windSpeed: 19,
    humidity: 82,
    alerts: [
      {
        alertId: 'sim-rain-advisory',
        title: '호우주의보 (시뮬레이션)',
        eventType: 'RAIN',
        severity: 'MODERATE',
        areaName: '서울권',
        description: '시간당 강한 비가 예상되어 방수 아우터와 젖지 않는 신발 착용을 권장합니다.',
        instructions: ['외출 시 우산과 방수 아우터를 챙기세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'rain_storm',
      },
    ],
    alertStylingDirectives: ['rain_storm'],
    isSimulated: true,
  },
  snowy_winter: {
    label: '함박눈 내리는 겨울날',
    condition: '눈 예보',
    weatherCode: 73,
    tempMin: -4,
    tempMax: 1,
    feelsLikeMin: -8,
    feelsLikeMax: -3,
    feelsLikeTemp: -5,
    uvIndex: 2,
    uvLevel: 'low',
    precipitationType: 'SNOW',
    precipProb: 85,
    windSpeed: 12,
    humidity: 76,
    isSnowy: true,
    alerts: [
      {
        alertId: 'sim-snow-advisory',
        title: '대설주의보 (시뮬레이션)',
        eventType: 'SNOW',
        severity: 'MODERATE',
        areaName: '수도권',
        description: '적설 및 결빙이 예상되어 방한 아우터와 미끄럼 방지 부츠를 추천합니다.',
        instructions: ['보온성이 높은 아우터와 방수 부츠를 착용하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'snow_ice',
      },
    ],
    alertStylingDirectives: ['snow_ice'],
    isSimulated: true,
  },
  windy_gale: {
    label: '강풍 부는 날',
    condition: '강풍 주의보',
    weatherCode: 2,
    tempMin: 8,
    tempMax: 15,
    feelsLikeMin: 3,
    feelsLikeMax: 10,
    feelsLikeTemp: 6,
    uvIndex: 5,
    uvLevel: 'moderate',
    precipitationType: 'NONE',
    precipProb: 15,
    windSpeed: 32,
    windGust: 48,
    humidity: 52,
    alerts: [
      {
        alertId: 'sim-wind-advisory',
        title: '강풍주의보 (시뮬레이션)',
        eventType: 'GALE',
        severity: 'MODERATE',
        areaName: '도심 전역',
        description: '강한 바람으로 체감온도가 실제보다 4~5°C 낮아집니다.',
        instructions: ['방풍 아우터나 목을 감싸는 아이템을 함께 착용하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'cold_wind',
      },
    ],
    alertStylingDirectives: ['cold_wind'],
    isSimulated: true,
  },
  warm_spring: {
    label: '포근한 봄 · 초여름',
    condition: '구름 조금',
    weatherCode: 2,
    tempMin: 14,
    tempMax: 24,
    feelsLikeMin: 14,
    feelsLikeMax: 25,
    feelsLikeTemp: 20,
    uvIndex: 7,
    uvLevel: 'high',
    precipitationType: 'NONE',
    precipProb: 15,
    windSpeed: 9,
    humidity: 54,
    alerts: [],
    alertStylingDirectives: [],
    isSimulated: true,
  },
  summer_heatwave: {
    label: '한여름 폭염 주의보',
    condition: '폭염 주의보',
    weatherCode: 0,
    tempMin: 26,
    tempMax: 34,
    feelsLikeMin: 28,
    feelsLikeMax: 37,
    feelsLikeTemp: 35,
    uvIndex: 9,
    uvLevel: 'very_high',
    precipitationType: 'NONE',
    precipProb: 10,
    windSpeed: 8,
    humidity: 68,
    alerts: [
      {
        alertId: 'sim-heat-advisory',
        title: '폭염주의보 (시뮬레이션)',
        eventType: 'HEAT',
        severity: 'SEVERE',
        areaName: '도심 전역',
        description: '최고 체감온도 35°C 이상으로 통기성이 좋은 경량 소재와 자외선 차단이 필요합니다.',
        instructions: ['린넨·코튼 등 얇고 통기성 좋은 옷과 선글라스·모자를 착용하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'extreme_heat',
      },
    ],
    alertStylingDirectives: ['extreme_heat'],
    isSimulated: true,
  },
  winter_cold: {
    label: '영하권 겨울 한파',
    condition: '한파 주의보',
    weatherCode: 0,
    tempMin: -10,
    tempMax: -4,
    feelsLikeMin: -16,
    feelsLikeMax: -9,
    feelsLikeTemp: -13,
    uvIndex: 2,
    uvLevel: 'low',
    precipitationType: 'NONE',
    precipProb: 10,
    windSpeed: 28,
    windGust: 40,
    humidity: 34,
    alerts: [
      {
        alertId: 'sim-cold-advisory',
        title: '한파주의보 (시뮬레이션)',
        eventType: 'COLD',
        severity: 'SEVERE',
        areaName: '수도권 전역',
        description: '강한 찬바람으로 체감온도가 영하 13°C 이하로 떨어집니다.',
        instructions: ['헤비 패딩·울 코트와 방한 액세서리로 체온을 유지하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'cold_wind',
      },
    ],
    alertStylingDirectives: ['cold_wind'],
    isSimulated: true,
  },
  sunshower: {
    label: '해 뜨는 여우비',
    condition: '여우비',
    weatherCode: 80,
    tempMin: 16,
    tempMax: 23,
    feelsLikeMin: 16,
    feelsLikeMax: 23,
    feelsLikeTemp: 20,
    uvIndex: 6,
    uvLevel: 'high',
    precipitationType: 'RAIN',
    precipProb: 62,
    windSpeed: 12,
    humidity: 72,
    cloudCover: 38,
    directRadiation: 360,
    alerts: [],
    alertStylingDirectives: [],
    isSimulated: true,
  },
  thunderstorm: {
    label: '천둥번개 동반 폭우',
    condition: '뇌우 · 천둥번개',
    weatherCode: 95,
    tempMin: 14,
    tempMax: 19,
    feelsLikeMin: 12,
    feelsLikeMax: 17,
    feelsLikeTemp: 15,
    uvIndex: 1,
    uvLevel: 'low',
    precipitationType: 'THUNDERSTORM',
    precipProb: 95,
    windSpeed: 29,
    windGust: 46,
    humidity: 90,
    alerts: [
      {
        alertId: 'sim-thunderstorm-advisory',
        title: '뇌우·낙뢰 주의보 (시뮬레이션)',
        eventType: 'THUNDERSTORM',
        severity: 'SEVERE',
        areaName: '수도권 전역',
        description: '불규칙한 낙뢰와 돌풍을 동반한 강한 비가 내리고 있습니다.',
        instructions: ['야외 활동을 줄이고 방수 아우터와 미끄럼 방지 신발을 착용하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'rain_storm',
      },
    ],
    alertStylingDirectives: ['rain_storm'],
    isSimulated: true,
  },
  dry_lightning: {
    label: '마른 하늘 번개 (건뇌)',
    condition: '마른 번개',
    weatherCode: 1,
    tempMin: 18,
    tempMax: 26,
    feelsLikeMin: 18,
    feelsLikeMax: 26,
    feelsLikeTemp: 22,
    uvIndex: 5,
    uvLevel: 'moderate',
    precipitationType: 'NONE',
    precipProb: 8,
    windSpeed: 16,
    humidity: 36,
    alerts: [
      {
        alertId: 'sim-dry-lightning-advisory',
        title: '마른 하늘 낙뢰 주의 (시뮬레이션)',
        eventType: 'LIGHTNING',
        severity: 'MODERATE',
        areaName: '도심·산간',
        description: '강수 없이도 대기 불안정으로 불규칙한 마른 번개가 발생할 수 있습니다.',
        instructions: ['개활지·높은 나무 아래를 피하고 금속 액세서리 착용을 최소화하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'advisory',
      },
    ],
    alertStylingDirectives: ['advisory'],
    isSimulated: true,
  },
  mud_rain: {
    label: '황사 동반 흙비',
    condition: '황사비',
    weatherCode: 61,
    tempMin: 12,
    tempMax: 18,
    feelsLikeMin: 11,
    feelsLikeMax: 17,
    feelsLikeTemp: 14,
    uvIndex: 2,
    uvLevel: 'low',
    precipitationType: 'RAIN',
    precipProb: 75,
    windSpeed: 21,
    humidity: 74,
    alerts: [
      {
        alertId: 'sim-mud-rain-advisory',
        title: '황사비·미세먼지 주의보 (시뮬레이션)',
        eventType: 'DUST_RAIN',
        severity: 'MODERATE',
        areaName: '수도권 전역',
        description: '고농도 황사 먼지와 비가 복합적으로 내려 의류 오염 위험이 높습니다.',
        instructions: ['어두운 톤 발수 아우터와 세탁이 쉬운 소재, 마스크를 준비하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'rain_storm',
      },
    ],
    alertStylingDirectives: ['rain_storm'],
    isSimulated: true,
  },
  sleet_freezing: {
    label: '눈과 비가 섞인 진눈깨비',
    condition: '진눈깨비',
    weatherCode: 68,
    tempMin: -1,
    tempMax: 3,
    feelsLikeMin: -5,
    feelsLikeMax: 0,
    feelsLikeTemp: -2,
    uvIndex: 1,
    uvLevel: 'low',
    precipitationType: 'SLEET',
    precipProb: 85,
    windSpeed: 17,
    humidity: 86,
    isSnowy: true,
    isRainy: true,
    alerts: [
      {
        alertId: 'sim-sleet-advisory',
        title: '진눈깨비·도로 결빙 주의 (시뮬레이션)',
        eventType: 'SLEET',
        severity: 'MODERATE',
        areaName: '수도권',
        description: '눈과 비가 동시에 섞여 내려 노면이 매우 미끄럽고 체온이 급격히 떨어집니다.',
        instructions: ['방수·방한 아우터와 미끄럼 방지 방수 부츠를 착용하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'snow_ice',
      },
    ],
    alertStylingDirectives: ['snow_ice'],
    isSimulated: true,
  },
  typhoon: {
    label: '태풍 특보 (재해 시뮬레이션)',
    condition: '태풍 경보',
    weatherCode: 99,
    tempMin: 18,
    tempMax: 23,
    feelsLikeMin: 14,
    feelsLikeMax: 19,
    feelsLikeTemp: 16,
    uvIndex: 1,
    uvLevel: 'low',
    precipitationType: 'TYPHOON',
    precipProb: 100,
    windSpeed: 76,
    windGust: 112,
    humidity: 96,
    alerts: [
      {
        alertId: 'sim-typhoon-warning',
        title: '태풍 경보 · 재해 시뮬레이션',
        eventType: 'TYPHOON',
        severity: 'EXTREME',
        areaName: '전국 해안·도심',
        description: '순간 최대 풍속 30m/s 이상의 폭풍우와 비산물이 예상됩니다.',
        instructions: ['외출을 자제하고, 이동 시 우산 대신 방수 레인코트와 미끄럼 방지 신발을 착용하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'disaster_typhoon',
      },
    ],
    alertStylingDirectives: ['disaster_typhoon'],
    isSimulated: true,
  },
  earthquake: {
    label: '지진 발생 (재해 시뮬레이션)',
    condition: '지진 재난 경보',
    weatherCode: 2,
    tempMin: 14,
    tempMax: 20,
    feelsLikeMin: 14,
    feelsLikeMax: 20,
    feelsLikeTemp: 17,
    uvIndex: 4,
    uvLevel: 'moderate',
    precipitationType: 'NONE',
    precipProb: 5,
    windSpeed: 12,
    humidity: 48,
    alerts: [
      {
        alertId: 'sim-earthquake-warning',
        title: '지진 재난 경보 · 재해 시뮬레이션',
        eventType: 'EARTHQUAKE',
        severity: 'EXTREME',
        areaName: '발생 지역 일대',
        description: '불규칙한 P·S파 진동과 여진 가능성이 감지되었습니다.',
        instructions: ['낙하물을 피해 안전한 곳으로 대피하고, 굽 낮은 운동화와 활동성 높은 복장을 착용하세요.'],
        dataSource: {
          name: '기상청 (KMA)',
          authorityUri: 'https://www.weather.go.kr/',
        },
        stylingDirective: 'disaster_earthquake',
      },
    ],
    alertStylingDirectives: ['disaster_earthquake'],
    isSimulated: true,
  },
  yellow_dust: {
    label: '황사 · 미세먼지',
    condition: '황사 · 미세먼지',
    weatherCode: 2,
    tempMin: 10,
    tempMax: 19,
    feelsLikeMin: 9,
    feelsLikeMax: 19,
    feelsLikeTemp: 16,
    uvIndex: 4,
    uvLevel: 'moderate',
    precipitationType: 'NONE',
    precipProb: 5,
    windSpeed: 14,
    humidity: 38,
    alerts: [],
    alertStylingDirectives: [],
    isSimulated: true,
  },
  fog_mist: {
    label: '안개 · 습기',
    condition: '안개',
    weatherCode: 45,
    tempMin: 9,
    tempMax: 15,
    feelsLikeMin: 8,
    feelsLikeMax: 15,
    feelsLikeTemp: 12,
    uvIndex: 1,
    uvLevel: 'low',
    precipitationType: 'NONE',
    precipProb: 20,
    windSpeed: 5,
    humidity: 95,
    alerts: [],
    alertStylingDirectives: [],
    isSimulated: true,
  },
  golden_hour: {
    label: '노을 · 골든아워',
    condition: '맑음',
    weatherCode: 0,
    tempMin: 13,
    tempMax: 22,
    feelsLikeMin: 13,
    feelsLikeMax: 22,
    feelsLikeTemp: 20,
    uvIndex: 2,
    uvLevel: 'low',
    precipitationType: 'NONE',
    precipProb: 0,
    windSpeed: 7,
    humidity: 48,
    alerts: [],
    alertStylingDirectives: [],
    isSimulated: true,
  },
};

const PERSONAL_COLOR_INFO = {
  spring_warm: {
    labelKo: '봄 웜톤 (Spring Warm)',
    bestHexes: ['#EDE3D2', '#D4B895', '#E38C74', '#C18F59', '#889667', '#F6F0E4', '#DDD3C2'],
    adviceKo: '아이보리·웜베이지·코랄·카멜 등 명도와 채도가 따뜻한 컬러가 혈색을 가장 화사하게 밝혀줍니다.',
  },
  summer_cool: {
    labelKo: '여름 쿨톤 (Summer Cool)',
    bestHexes: ['#F3F4F6', '#94B8D7', '#ABA9BC', '#C695A0', '#283852', '#969CA6', '#F2F1EC'],
    adviceKo: '소프트 화이트·스카이블루·라벤더 그레이·네이비 등 청량하고 부드러운 뮤트 톤이 피부 결을 깨끗하게 정돈해줍니다.',
  },
  autumn_warm: {
    labelKo: '가을 웜톤 (Autumn Warm)',
    bestHexes: ['#C4B193', '#A64B2A', '#6F7759', '#684934', '#DDD3C2', '#C49A45', '#7D836D'],
    adviceKo: '베이지·테라코타·올리브 카키·딥 브라운 등 깊이감 있는 얼씨(Earthy) 톤이 지적인 분위기를 극대화합니다.',
  },
  winter_cool: {
    labelKo: '겨울 쿨톤 (Winter Cool)',
    bestHexes: ['#1B1C1E', '#F4F5F7', '#34373D', '#1A2438', '#253D63', '#681F2B', '#1C2538'],
    adviceKo: '선명한 블랙·퓨어 화이트·차콜·다크 네이비·버건디 등 대비감이 뚜렷한 컬러가 도시적인 윤곽을 살려줍니다.',
  },
};

const weatherCache = new Map();
const weatherInFlight = new Map();
const WEATHER_CACHE_MAX = 120;
const WEATHER_SUCCESS_TTL_MS = 20 * 60 * 1000;
const GOOGLE_ANSWER_TTL_MS = 30 * 60 * 1000; // as long as the official alerts inside it are kept
const WEATHER_FALLBACK_TTL_MS = 15 * 1000;
const STALE_WEATHER_DATE = Symbol('staleWeatherDate');
const OPEN_METEO_TIMEOUT_MS = 6500;
const OPEN_METEO_HOURLY_TIMEOUT_MS = 1500;

/**
 * Fetches Open-Meteo hourly fields only with a hard timeout race so slow or broken
 * responses (or mocks ignoring AbortSignal) never delay or break Google weather answers.
 */
function fetchOpenMeteoHourlyJson(lat, lon, outerSignal) {
  if (outerSignal?.aborted) return Promise.resolve(null);
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=${HOURLY_FORECAST_PARAM}&timezone=auto&forecast_days=3`;
  const controller = new AbortController();
  let timer = null;
  let onOuterAbort = null;
  const abortRace = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, OPEN_METEO_HOURLY_TIMEOUT_MS);
    if (outerSignal) {
      onOuterAbort = () => {
        controller.abort();
        resolve(null);
      };
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  });
  let fetchTask;
  try {
    fetchTask = Promise.resolve(fetch(url, { signal: controller.signal }))
      .then((res) => (res && res.ok ? res.json() : null))
      .catch(() => null);
  } catch {
    fetchTask = Promise.resolve(null);
  }
  return Promise.race([fetchTask, abortRace]).finally(() => {
    if (timer !== null) clearTimeout(timer);
    if (outerSignal && onOuterAbort) {
      outerSignal.removeEventListener('abort', onOuterAbort);
    }
  });
}

function computeColorSimilarityRatio(hexA, hexB, nameA = '', nameB = '') {
  const rgbA = parseHexToRgb(hexA);
  const rgbB = parseHexToRgb(hexB);
  let ratio = null;
  if (rgbA && rgbB) {
    const de = deltaE76(rgbToCieLab(rgbA.r, rgbA.g, rgbA.b), rgbToCieLab(rgbB.r, rgbB.g, rgbB.b));
    const score = colorSimilarityScore(hexA, hexB);
    ratio = Math.max((score ?? 0) / 100, Math.max(0, 1 - de / 48));
  }

  const normA = String(nameA || '').trim();
  const normB = String(nameB || '').trim();
  if (normA && normB && normA === normB) {
    ratio = Math.max(ratio ?? 0, 0.88);
  } else if (
    (normA.includes('네이비') && normB.includes('인디고')) ||
    (normA.includes('인디고') && normB.includes('네이비')) ||
    (normA.includes('화이트') && normB.includes('크림')) ||
    (normA.includes('크림') && normB.includes('화이트')) ||
    (normA.includes('차콜') && normB.includes('블랙')) ||
    (normA.includes('블랙') && normB.includes('차콜'))
  ) {
    ratio = Math.max(ratio ?? 0, 0.65);
  }
  return ratio === null ? null : Math.min(1, ratio);
}

const RELATED_SUBCATEGORIES = {
  knit: ['cardigan', 'sweatshirt', 'hoodie'],
  cardigan: ['knit', 'jacket', 'fleece'],
  shirt: ['blouse', 'short_shirt', 'tshirt'],
  short_shirt: ['shirt', 'tshirt', 'sleeveless'],
  tshirt: ['short_shirt', 'tank_top', 'sleeveless', 'sweatshirt'],
  tank_top: ['sleeveless', 'tshirt'],
  sleeveless: ['tank_top', 'tshirt', 'blouse'],
  sweatshirt: ['hoodie', 'knit', 'tshirt'],
  hoodie: ['sweatshirt', 'fleece', 'windbreaker'],
  trench: ['coat', 'field_jacket', 'windbreaker'],
  coat: ['trench', 'blazer', 'long_padding', 'mustang'],
  blazer: ['jacket', 'coat', 'leather_jacket'],
  jacket: ['windbreaker', 'denim_jacket', 'field_jacket', 'leather_jacket', 'blazer'],
  windbreaker: ['jacket', 'field_jacket', 'trench'],
  denim_jacket: ['jacket', 'field_jacket', 'leather_jacket'],
  leather_jacket: ['jacket', 'mustang', 'blazer'],
  field_jacket: ['jacket', 'windbreaker', 'trench'],
  padding: ['short_padding', 'long_padding', 'fleece'],
  short_padding: ['padding', 'long_padding', 'fleece', 'mustang'],
  long_padding: ['padding', 'short_padding', 'coat'],
  fleece: ['padding', 'short_padding', 'cardigan'],
  mustang: ['leather_jacket', 'coat', 'short_padding'],
  slacks: ['chinos', 'denim'],
  denim: ['chinos', 'cargo', 'slacks'],
  chinos: ['slacks', 'cargo', 'denim'],
  cargo: ['chinos', 'jogger', 'denim'],
  jogger: ['cargo', 'shorts'],
  shorts: ['skirt', 'jogger'],
  swimsuit: ['bikini', 'rashguard'],
  bikini: ['swimsuit', 'rashguard'],
  rashguard: ['swim_trunks', 'swimsuit'],
  swim_trunks: ['rashguard', 'shorts'],
  sneakers: ['loafers', 'derby', 'slides'],
  loafers: ['derby', 'sneakers', 'boots'],
  derby: ['loafers', 'boots'],
  boots: ['long_boots', 'snow_boots', 'derby', 'loafers'],
  long_boots: ['boots', 'snow_boots'],
  snow_boots: ['long_boots', 'boots'],
  sandals: ['slides', 'flip_flops'],
  slides: ['sandals', 'flip_flops'],
  flip_flops: ['slides', 'sandals'],
  sunglasses: ['glasses'],
  glasses: ['sunglasses'],
};

const NEUTRAL_COLORS = new Set(['블랙', '화이트', '크림', '그레이', '차콜', '베이지', '네이비', '인디고']);

function isColorHarmonious(colorA, colorB) {
  const a = String(colorA ?? '').trim();
  const b = String(colorB ?? '').trim();
  if (!a || !b) return null;
  if (NEUTRAL_COLORS.has(a) || NEUTRAL_COLORS.has(b)) {
    if ((a === '네이비' && b === '블랙') || (a === '블랙' && b === '네이비')) {
      return 0.72;
    }
    return 0.95;
  }
  if (a === b) return 0.78;
  return 0.84;
}

export function analyzeShoppingCandidate(candidate, closetGarments, partnerGarments = []) {
  const {
    name = '오프라인 매장 촬영 아이템',
    category = '',
    subcategory = '',
    color_name = '',
    color_hex = '',
    price = 0,
  } = candidate || {};
  const cleanCategory = String(category || '').trim();
  const cleanSubcategory = String(subcategory || '').trim();
  const cleanColorName = String(color_name || '').trim();
  const activeCloset = (Array.isArray(closetGarments) ? closetGarments : []).filter(
    (g) => g && g.status === 'active'
  );

  if (!cleanCategory) {
    return {
      verdict: 'unknown',
      confidenceLabel: '',
      headline: '',
      summary: '',
      similarCount: 0,
      maxSimilarity: 0,
      similarItems: [],
      closestOtherItems: [],
      compatibleCount: 0,
      pairingOutfits: [],
      partnerInsight: null,
      estimatedCpw10Wears: price > 0 ? Math.round(price / 10) : null,
    };
  }

  const sameCategoryItems = activeCloset.filter((g) => g.category === cleanCategory);

  const scored = sameCategoryItems
    .map((item) => {
      let subScore = 14;
      const relatedSubs =
        cleanSubcategory && Object.hasOwn(RELATED_SUBCATEGORIES, cleanSubcategory)
          ? RELATED_SUBCATEGORIES[cleanSubcategory]
          : [];
      if (cleanSubcategory && item.subcategory && item.subcategory === cleanSubcategory) {
        subScore = 45;
      } else if (cleanSubcategory && relatedSubs.includes(item.subcategory)) {
        subScore = 28;
      }

      const cRatio = computeColorSimilarityRatio(
        color_hex,
        item.color_hex,
        cleanColorName,
        item.color_name
      );
      const colorCompared = cRatio !== null;
      const similarity = colorCompared
        ? Math.min(98, subScore + Math.round(cRatio * 53))
        : Math.round((subScore / 45) * 80);

      const cpw = costPerWear(item.price, item.wear_count);

      return {
        ...item,
        similarity,
        colorCompared,
        cpw,
      };
    })
    .sort((a, b) => b.similarity - a.similarity);

  const similarItems = scored.filter((i) => i.similarity >= 68);
  const nearDuplicates = scored.filter((i) => i.colorCompared && i.similarity >= 83);
  const maxSimilarity = scored.length > 0 ? scored[0].similarity : 0;
  const unwornSimilar = similarItems.filter((i) => i.wear_count <= 2);

  let verdict = 'buy';
  let headline = '';
  let summary = '';
  let confidenceLabel = '';

  if (nearDuplicates.length >= 1 && similarItems.length >= 2) {
    verdict = 'skip';
    confidenceLabel = '중복 구매 주의 · 보유 아이템 활용 권장';
    headline = `내 옷장에 비슷한 옷이 ${similarItems.length}벌 있습니다`;
    const primaryCompared = Boolean(similarItems[0]?.colorCompared && cleanColorName);
    const sleepingText =
      unwornSimilar.length > 0
        ? ` 특히 보유 중인 '${unwornSimilar[0].name}'은(는) 착용 횟수가 ${unwornSimilar[0].wear_count}회뿐이라, 새 옷 구매 대신 기존 옷을 먼저 꺼내 입으시는 걸 추천합니다.`
        : primaryCompared
          ? ` '${similarItems[0].name}'(유사도 ${similarItems[0].similarity}%)과 색감·카테고리가 크게 겹쳐 구매 보류를 지지합니다.`
          : ` '${similarItems[0].name}'(유사도 ${similarItems[0].similarity}%)과 카테고리가 크게 겹쳐 구매 보류를 지지합니다.`;
    summary = primaryCompared
      ? `촬영하신 ${cleanColorName} 톤 ${getCategoryLabel(cleanCategory)} 아이템은 이미 옷장에 충분한 대안이 있습니다.${sleepingText}`
      : `촬영하신 ${getCategoryLabel(cleanCategory)} 아이템은 이미 옷장에 충분한 대안이 있습니다.${sleepingText}`;
  } else if (nearDuplicates.length === 1 || similarItems.length >= 1) {
    const match = similarItems[0];
    const matchColorCompared = Boolean(match?.colorCompared);
    if (matchColorCompared && match.similarity >= 86) {
      verdict = 'skip';
      confidenceLabel = '거의 동일한 아이템 보유 중';
      headline = `내 옷장에 거의 같은 옷이 1벌 있습니다 (유사도 ${match.similarity}%)`;
      summary = `'${match.name}'과(와) 컬러·실루엣이 매우 흡사합니다. 핏이나 두께감이 완전히 다른 대체 목적이 아니라면 패스하셔도 후회 없을 선택입니다.`;
    } else {
      verdict = 'consider';
      confidenceLabel =
        similarItems.length > 1
          ? `비슷한 무드 ${similarItems.length}벌 보유 · 디테일 비교 권장`
          : '비슷한 무드 1벌 보유 · 디테일 비교 권장';
      headline =
        similarItems.length > 1
          ? matchColorCompared
            ? `비슷한 계열의 옷이 ${similarItems.length}벌 있습니다 (최대 유사도 ${match.similarity}%)`
            : `비슷한 종류의 옷이 ${similarItems.length}벌 있습니다 (최대 유사도 ${match.similarity}%)`
          : matchColorCompared
            ? `비슷한 계열의 옷이 1벌 있습니다 (유사도 ${match.similarity}%)`
            : `비슷한 종류의 옷이 1벌 있습니다 (유사도 ${match.similarity}%)`;
      summary = matchColorCompared
        ? `보유 중인 '${match.name}'과 같은 계열이지만 소재감이나 디테일에 차이가 있다면 교차 착용용으로 고려해볼 만합니다.`
        : `보유 중인 '${match.name}'과 같은 종류이지만 소재감이나 디테일에 차이가 있다면 교차 착용용으로 고려해볼 만합니다.`;
    }
  } else {
    verdict = 'buy';
    confidenceLabel = '옷장 빈틈 채우기 · 구매 적극 지지';
    headline = '내 옷장에 비슷한 옷이 없습니다. 사셔도 좋습니다!';
    const targetKindLabel = getSubcategoryLabel(cleanSubcategory) || getCategoryLabel(cleanCategory);
    summary = cleanColorName
      ? `현재 옷장에 ${cleanColorName} 계열의 ${targetKindLabel} 아이템이 0벌입니다. 중복 걱정 없이 옷장 스펙트럼을 넓혀주는 현명한 소비입니다.`
      : `현재 옷장에 ${targetKindLabel} 아이템이 0벌입니다. 중복 걱정 없이 옷장 스펙트럼을 넓혀주는 현명한 소비입니다.`;
  }

  const pairingOutfits = buildCandidatePairings(
    { name, category: cleanCategory, subcategory: cleanSubcategory, color_name: cleanColorName, color_hex },
    activeCloset
  );

  let partnerInsight = null;
  const partnerColorMatch = partnerGarments.find((pg) => {
    const r = computeColorSimilarityRatio(color_hex, pg.color_hex, cleanColorName, pg.color_name);
    return r !== null && r >= 0.76;
  });
  if (partnerColorMatch) {
    partnerInsight = `배우자 옷장의 '${partnerColorMatch.name}'(${partnerColorMatch.color_name})과 톤온톤 커플 시밀러룩 연출도 가능한 컬러입니다.`;
  }

  const complementaryItems = activeCloset.filter((g) => {
    if (g.category === cleanCategory) return false;
    const score = isColorHarmonious(cleanColorName, g.color_name);
    return score !== null && score >= 0.78;
  });

  return {
    verdict,
    confidenceLabel,
    headline,
    summary,
    similarCount: similarItems.length,
    maxSimilarity,
    similarItems: similarItems.slice(0, 4),
    closestOtherItems: similarItems.length === 0 ? scored.slice(0, 2) : [],
    compatibleCount: complementaryItems.length,
    pairingOutfits,
    partnerInsight,
    estimatedCpw10Wears: price > 0 ? Math.round(price / 10) : null,
  };
}

function buildCandidatePairings(candidate, closetItems) {
  const tops = closetItems.filter((g) => g.category === 'top');
  const bottoms = closetItems.filter((g) => g.category === 'bottom');
  const outers = closetItems.filter((g) => g.category === 'outer');
  const shoes = closetItems.filter((g) => g.category === 'shoes');

  const sortHarmonious = (list) =>
    [...list].sort(
      (a, b) =>
        (isColorHarmonious(candidate.color_name, b.color_name) ?? -1) -
        (isColorHarmonious(candidate.color_name, a.color_name) ?? -1)
    );

  const hTops = sortHarmonious(tops);
  const hBottoms = sortHarmonious(bottoms);
  const hOuters = sortHarmonious(outers);
  const hShoes = sortHarmonious(shoes);

  const combos = [];
  for (let i = 0; i < 3; i++) {
    const items = [];
    if (candidate.category === 'outer') {
      if (hTops[i % Math.max(1, hTops.length)]) items.push(hTops[i % hTops.length]);
      if (hBottoms[i % Math.max(1, hBottoms.length)]) items.push(hBottoms[i % hBottoms.length]);
      if (hShoes[i % Math.max(1, hShoes.length)]) items.push(hShoes[i % hShoes.length]);
    } else if (candidate.category === 'top') {
      if (i > 0 && hOuters[(i - 1) % Math.max(1, hOuters.length)]) {
        items.push(hOuters[(i - 1) % hOuters.length]);
      }
      if (hBottoms[i % Math.max(1, hBottoms.length)]) items.push(hBottoms[i % hBottoms.length]);
      if (hShoes[i % Math.max(1, hShoes.length)]) items.push(hShoes[i % hShoes.length]);
    } else if (candidate.category === 'bottom') {
      if (i === 0 && hOuters[0]) items.push(hOuters[0]);
      if (hTops[i % Math.max(1, hTops.length)]) items.push(hTops[i % hTops.length]);
      if (hShoes[i % Math.max(1, hShoes.length)]) items.push(hShoes[i % hShoes.length]);
    } else {
      if (hTops[i % Math.max(1, hTops.length)]) items.push(hTops[i % hTops.length]);
      if (hBottoms[i % Math.max(1, hBottoms.length)]) items.push(hBottoms[i % hBottoms.length]);
    }
    if (items.length >= 2) {
      const key = items.map((x) => x.id).join('-');
      if (!combos.some((c) => c.key === key)) {
        combos.push({
          key,
          label:
            i === 0
              ? '즉시 활용 데일리 조합'
              : i === 1
                ? '출근 · 스마트 매칭'
                : '주말 캐주얼 매칭',
          existingItems: items,
        });
      }
    }
  }
  return combos;
}

function weatherCodeToKorean(code) {
  if (code === 0) return '쾌청함';
  if (code === 1 || code === 2) return '대체로 맑음';
  if (code === 3) return '흐림';
  if (code >= 45 && code <= 48) return '안개';
  if (code >= 51 && code <= 67) return '비 예보';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '눈 예보';
  if (code >= 80 && code <= 82) return '소나기 가능성';
  if (code >= 95) return '뇌우 동반 비';
  return '구름 조금';
}

function toFiniteOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function inferWeatherMotion(code, precipProb, windSpeed, condition = '') {
  if (
    (precipProb !== null && precipProb !== undefined && Number(precipProb) >= 45) ||
    (code >= 51 && code <= 99) ||
    /비|눈|소나기|우산|뇌우/.test(String(condition))
  ) {
    return 'umbrella';
  }
  if (
    (windSpeed !== null && windSpeed !== undefined && Number(windSpeed) >= 22) ||
    /강풍|돌풍|칼바람|바람|gale|windy/i.test(String(condition))
  ) {
    return 'wind';
  }
  if (windSpeed !== null && windSpeed !== undefined && Number(windSpeed) >= 15) {
    return 'walk';
  }
  return 'idle';
}

/** @param {{ lat: number, lon: number, label?: string } | null} [customCoords] */
export async function fetchTomorrowWeather(
  cityKey = 'seoul',
  scenario = 'live',
  customCoords = null,
  dayTarget = 'today'
) {
  return fetchTomorrowWeatherWithRetry(cityKey, scenario, customCoords, dayTarget, true);
}

async function fetchTomorrowWeatherWithRetry(
  cityKey,
  scenario,
  customCoords,
  dayTarget,
  allowDateRetry
) {
  const resolvedDayTarget = dayTarget === 'tomorrow' ? 'tomorrow' : 'today';
  const hasCustom =
    customCoords &&
    Number.isFinite(Number(customCoords.lat)) &&
    Number.isFinite(Number(customCoords.lon)) &&
    Math.abs(Number(customCoords.lat)) <= 90 &&
    Math.abs(Number(customCoords.lon)) <= 180;
  const safeCityKey = Object.hasOwn(CITY_MAP, cityKey) ? cityKey : 'seoul';
  const city = hasCustom
    ? {
        name: String(customCoords.label || '현재 위치').slice(0, 48),
        lat: Number(customCoords.lat),
        lon: Number(customCoords.lon),
      }
    : CITY_MAP[safeCityKey] || CITY_MAP.seoul;

  const requestNowMs = Date.now();
  const targetDateStr =
    formatDateKeyInTimeZone(requestNowMs, 'Asia/Seoul', resolvedDayTarget) || '';

  // 'sleet' is the older name of the sleet preview; the answer keeps the name that was asked for.
  const presetKey = scenario === 'sleet' ? 'sleet_freezing' : scenario;
  if (presetKey && presetKey !== 'live' && Object.hasOwn(WEATHER_SCENARIOS, presetKey)) {
    const preset = WEATHER_SCENARIOS[presetKey];
    return {
      cityKey: hasCustom ? 'gps' : safeCityKey,
      cityName: city.name,
      date: targetDateStr,
      dayTarget: resolvedDayTarget,
      scenarioKey: scenario,
      ...preset,
      recommendedMotion: inferWeatherMotion(
        preset.weatherCode,
        preset.precipProb,
        preset.windSpeed,
        preset.condition
      ),
    };
  }

  const cacheKey = `${hasCustom ? `${city.lat.toFixed(2)},${city.lon.toFixed(2)}` : safeCityKey}:${resolvedDayTarget}:${targetDateStr}`;
  // The cache is shared by everyone near the same place. Weather may be shared, but the place name and
  // exact coordinates belong to whoever asked, so each answer carries only the requester's own.
  const forRequester = (data) => ({
    ...data,
    cityKey: hasCustom ? 'gps' : safeCityKey,
    cityName: city.name,
    latitude: city.lat,
    longitude: city.lon,
  });
  const cached = weatherCache.get(cacheKey);
  if (cached) {
    const now = Date.now();
    const expectedCachedDate = cached.data?.timezone
      ? formatDateKeyInTimeZone(now, cached.data.timezone, resolvedDayTarget)
      : targetDateStr;
    if (
      now - cached.fetchedAt < (cached.ttlMs || WEATHER_SUCCESS_TTL_MS) &&
      expectedCachedDate !== null &&
      cached.data?.date === expectedCachedDate
    ) {
      return forRequester(cached.data);
    }
    weatherCache.delete(cacheKey);
  }

  const isCurrentPlaceDate = (data) => {
    if (!data || typeof data !== 'object' || typeof data.date !== 'string') return false;
    const nowMs = Date.now();
    const expectedDate = data.timezone
      ? formatDateKeyInTimeZone(nowMs, data.timezone, resolvedDayTarget)
      : formatDateKeyInTimeZone(nowMs, 'Asia/Seoul', resolvedDayTarget);
    return expectedDate !== null && data.date === expectedDate;
  };
  const buildFallbackWeather = (dateStr) => ({
    cityKey: hasCustom ? 'gps' : safeCityKey,
    cityName: city.name,
    latitude: city.lat,
    longitude: city.lon,
    date: dateStr,
    dayTarget: resolvedDayTarget,
    scenarioKey: 'live',
    condition: resolvedDayTarget === 'tomorrow' ? '내일 예보 · 구름 조금' : '오늘 예보 · 구름 조금',
    weatherCode: 2,
    tempMin: 9,
    tempMax: 18,
    precipProb: 15,
    windSpeed: 12,
    humidity: 50,
    isSimulated: false,
    fallbackUsed: true,
    weatherUnavailable: true,
    recommendedMotion: 'idle',
  });
  const retryOrFallback = () => {
    if (allowDateRetry) {
      return fetchTomorrowWeatherWithRetry(cityKey, scenario, customCoords, dayTarget, false);
    }
    const currentDateStr =
      formatDateKeyInTimeZone(Date.now(), 'Asia/Seoul', resolvedDayTarget) || targetDateStr;
    return buildFallbackWeather(currentDateStr);
  };

  const pending = weatherInFlight.get(cacheKey);
  if (pending) {
    const pendingData = await pending;
    if (pendingData !== STALE_WEATHER_DATE && isCurrentPlaceDate(pendingData)) {
      return forRequester(pendingData);
    }
    return retryOrFallback();
  }

  const airQualityPromise = (async () => {
    try {
      const aqUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${Number(city.lat).toFixed(4)}&longitude=${Number(city.lon).toFixed(4)}&current=pm10,pm2_5,dust&timezone=auto`;
      const aqRes = await fetch(aqUrl, { signal: AbortSignal.timeout(3000) });
      if (!aqRes.ok) return null;
      const aqJson = await aqRes.json();
      const aqCur = aqJson?.current;
      if (!aqCur || typeof aqCur !== 'object') return null;
      const toAqNum = (val) =>
        val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val))
          ? Math.round(Number(val))
          : undefined;
      const pm10 = toAqNum(aqCur.pm10);
      const pm25 = toAqNum(aqCur.pm2_5);
      const dust = toAqNum(aqCur.dust);
      if (pm10 === undefined && pm25 === undefined && dust === undefined) return null;
      const grade =
        (dust !== undefined && dust >= 150) ||
        (pm10 !== undefined && pm10 >= 151) ||
        (pm25 !== undefined && pm25 >= 76)
          ? 'very_bad'
          : (dust !== undefined && dust >= 80) ||
              (pm10 !== undefined && pm10 >= 81) ||
              (pm25 !== undefined && pm25 >= 36)
            ? 'bad'
            : (pm10 !== undefined && pm10 >= 31) || (pm25 !== undefined && pm25 >= 16)
              ? 'moderate'
              : 'good';
      return {
        ...(pm10 !== undefined ? { pm10 } : {}),
        ...(pm25 !== undefined ? { pm25 } : {}),
        ...(dust !== undefined ? { dust } : {}),
        grade,
      };
    } catch {
      return null;
    }
  })();

  const job = (async () => {
    const storeCache = (data, ttlMs) => {
      const now = Date.now();
      if (weatherCache.size >= WEATHER_CACHE_MAX) {
        for (const [k, v] of weatherCache.entries()) {
          if (now - v.fetchedAt >= (v.ttlMs || WEATHER_SUCCESS_TTL_MS)) {
            weatherCache.delete(k);
          }
        }
      }
      if (weatherCache.size >= WEATHER_CACHE_MAX) {
        const oldestKey = weatherCache.keys().next().value;
        if (oldestKey !== undefined) weatherCache.delete(oldestKey);
      }
      weatherCache.set(cacheKey, { fetchedAt: now, ttlMs, data });
    };

    // Priority 1: Google Maps Platform Weather API v1 (current + 2-day forecast + official KMA alerts)
    // Ask Open-Meteo for hours only in parallel (never calling the paid Google hourly endpoint).
    let googleQuotaTriggered = false;
    const hourlyAbort = getServerGoogleMapsApiKey() ? new AbortController() : null;
    const openMeteoHourlyPromise = hourlyAbort
      ? fetchOpenMeteoHourlyJson(city.lat, city.lon, hourlyAbort.signal)
      : null;
    try {
      const googleRes = await fetchGoogleWeatherSnapshot({
        lat: city.lat,
        lon: city.lon,
        cityKey: hasCustom ? 'gps' : safeCityKey,
        cityName: city.name,
        dayTarget: resolvedDayTarget,
        targetDateStr,
        languageCode: 'ko',
      });
      if (googleRes?.quotaExceeded) {
        googleQuotaTriggered = true;
      }
      if (googleRes?.weather) {
        const [airQuality, hourlyJson] = await Promise.all([
          airQualityPromise,
          openMeteoHourlyPromise ?? Promise.resolve(null),
        ]);
        const googleTz =
          typeof googleRes.weather.timezone === 'string' ? googleRes.weather.timezone.trim() : '';
        const hourlyTz =
          typeof hourlyJson?.timezone === 'string' ? hourlyJson.timezone.trim() : '';
        const hourlyOptions =
          googleTz &&
          hourlyTz &&
          hasSameClockTimeZonesForDate(googleTz, hourlyTz, googleRes.weather.date)
            ? { date: googleRes.weather.date, timezone: googleTz, sourceTimezone: hourlyTz }
            : null;
        const hourlySlots = hourlyOptions
          ? pickHourlyForecastSlots(hourlyJson?.hourly, hourlyOptions)
          : [];
        const hourlyFeelsLikeMax = hourlyOptions
          ? pickHourlyFeelsLikeMax(hourlyJson?.hourly, hourlyOptions)
          : null;
        const widenedRange =
          hourlySlots.length > 0
            ? widenRangeToHours({ ...googleRes.weather, dayTarget: resolvedDayTarget }, hourlySlots)
            : {};
        const gData = {
          ...googleRes.weather,
          ...widenedRange,
          source: 'google',
          ...(hourlySlots.length > 0 ? { hourlySlots, hourlySource: 'open-meteo' } : {}),
          ...(hourlyFeelsLikeMax !== null ? { hourlyFeelsLikeMax } : {}),
          ...(airQuality ? { airQuality } : {}),
          recommendedMotion: inferWeatherMotion(
            googleRes.weather.weatherCode,
            googleRes.weather.precipProb,
            googleRes.weather.windSpeed,
            googleRes.weather.condition
          ),
        };
        if (!isCurrentPlaceDate(gData)) {
          return STALE_WEATHER_DATE;
        }
        storeCache(gData, GOOGLE_ANSWER_TTL_MS);
        return gData;
      }
    } catch {
      // Fall through cleanly to Open-Meteo fallback
    } finally {
      hourlyAbort?.abort();
    }

    // Priority 2: Open-Meteo automatic seamless fallback
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset,shortwave_radiation_sum&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,cloud_cover,visibility,is_day,precipitation,direct_radiation,diffuse_radiation&hourly=${HOURLY_FORECAST_PARAM}&timezone=auto&forecast_days=3`;
      let res = null;
      let lastFetchErr = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          res = await fetch(url, { signal: AbortSignal.timeout(OPEN_METEO_TIMEOUT_MS) });
          if (res.ok) break;
          lastFetchErr = new Error(`HTTP ${res.status}`);
          if (res.status < 500 && res.status !== 429) break;
        } catch (fetchErr) {
          lastFetchErr = fetchErr;
        }
      }
      if (!res || !res.ok) throw lastFetchErr || new Error('Open-Meteo request failed');
      const json = await res.json();
      const dailyTimes = Array.isArray(json.daily?.time) ? json.daily.time : [];
      if (dailyTimes.length === 0) {
        throw new Error('Missing Open-Meteo daily forecast');
      }
      const idx = resolvedDayTarget === 'tomorrow' ? 1 : 0;
      const forecastDate = typeof dailyTimes[idx] === 'string' ? dailyTimes[idx].trim() : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(forecastDate)) {
        throw new Error('Missing Open-Meteo forecast date');
      }
      const responseTimeZone =
        typeof json.timezone === 'string' && json.timezone.trim() ? json.timezone.trim() : '';
      const expectedDate = responseTimeZone
        ? formatDateKeyInTimeZone(Date.now(), responseTimeZone, resolvedDayTarget)
        : targetDateStr;
      if (!expectedDate || forecastDate !== expectedDate) {
        throw new Error(
          `Open-Meteo forecast date mismatch: got ${forecastDate}, expected ${expectedDate || 'unknown'}`
        );
      }
      const cur =
        resolvedDayTarget === 'today' && json.current && typeof json.current === 'object'
          ? json.current
          : null;
      const currentTempNum = cur ? toFiniteOrNull(cur.temperature_2m) : null;
      const currentTemp = currentTempNum !== null ? Math.round(currentTempNum) || 0 : undefined;
      const currentWeatherCodeNum = cur ? toFiniteOrNull(cur.weather_code) : null;
      const currentWeatherCode = currentWeatherCodeNum !== null ? currentWeatherCodeNum : undefined;
      const currentWindNum = cur ? toFiniteOrNull(cur.wind_speed_10m) : null;
      const currentWindSpeed = currentWindNum !== null ? Math.round(currentWindNum) : undefined;
      const currentHumidityNum = cur ? toFiniteOrNull(cur.relative_humidity_2m) : null;
      const currentHumidity = currentHumidityNum !== null ? Math.round(currentHumidityNum) : undefined;

      const dailyCodeNum = toFiniteOrNull(json.daily?.weather_code?.[idx]);
      const code = currentWeatherCodeNum !== null ? currentWeatherCodeNum : dailyCodeNum;
      if (code === null) {
        throw new Error('Missing Open-Meteo weather code');
      }
      const condition = weatherCodeToKorean(code);
      const minRaw = toFiniteOrNull(json.daily?.temperature_2m_min?.[idx]);
      const maxRaw = toFiniteOrNull(json.daily?.temperature_2m_max?.[idx]);
      if (minRaw === null || maxRaw === null) {
        throw new Error('Invalid Open-Meteo temperature payload');
      }
      const precipProbNum = toFiniteOrNull(json.daily?.precipitation_probability_max?.[idx]);
      const precipProb = precipProbNum !== null ? Math.round(precipProbNum) : null;
      const dailyWindNum = toFiniteOrNull(json.daily?.wind_speed_10m_max?.[idx]);
      const windSpeed =
        dailyWindNum !== null
          ? Math.round(dailyWindNum)
          : currentWindSpeed !== undefined
            ? currentWindSpeed
            : null;
      const sunrise =
        typeof json.daily?.sunrise?.[idx] === 'string' ? json.daily.sunrise[idx] : null;
      const sunset =
        typeof json.daily?.sunset?.[idx] === 'string' ? json.daily.sunset[idx] : null;
      const shortwaveRadiationSumNum = toFiniteOrNull(json.daily?.shortwave_radiation_sum?.[idx]);
      const shortwaveRadiationSum =
        shortwaveRadiationSumNum !== null ? shortwaveRadiationSumNum : undefined;
      const cloudCoverNum = cur ? toFiniteOrNull(cur.cloud_cover) : null;
      const cloudCover = cloudCoverNum !== null ? Math.round(cloudCoverNum) : undefined;
      const visibilityMNum = cur ? toFiniteOrNull(cur.visibility) : null;
      const visibilityM = visibilityMNum !== null ? Math.round(visibilityMNum) : undefined;
      const directRadiationNum = cur ? toFiniteOrNull(cur.direct_radiation) : null;
      const directRadiation = directRadiationNum !== null ? Math.round(directRadiationNum) : undefined;
      const diffuseRadiationNum = cur ? toFiniteOrNull(cur.diffuse_radiation) : null;
      const diffuseRadiation = diffuseRadiationNum !== null ? Math.round(diffuseRadiationNum) : undefined;
      const currentPrecipitationNum = cur ? toFiniteOrNull(cur.precipitation) : null;
      const currentPrecipitation = currentPrecipitationNum !== null ? currentPrecipitationNum : undefined;
      const isDay = cur && (cur.is_day === 0 || cur.is_day === 1) ? Boolean(cur.is_day) : undefined;
      const resolvedHumidity = currentHumidity !== undefined ? currentHumidity : null;
      const roundedMin = Math.round(minRaw) || 0;
      const roundedMax = Math.round(maxRaw) || 0;
      const feelsLikeMin =
        windSpeed !== null && resolvedHumidity !== null
          ? estimateFeelsLikeTemp({
              tempC: roundedMin,
              windSpeedKmh: windSpeed,
              humidity: resolvedHumidity,
            })
          : null;
      const feelsLikeMax =
        windSpeed !== null && resolvedHumidity !== null
          ? estimateFeelsLikeTemp({
              tempC: roundedMax,
              windSpeedKmh: windSpeed,
              humidity: resolvedHumidity,
            })
          : null;
      const effectiveWindForFeels = currentWindSpeed ?? windSpeed;
      const feelsLikeTemp =
        effectiveWindForFeels !== null && resolvedHumidity !== null
          ? estimateFeelsLikeTemp({
              tempC: currentTemp !== undefined ? currentTemp : roundedMin * 0.45 + roundedMax * 0.55,
              windSpeedKmh: effectiveWindForFeels,
              humidity: resolvedHumidity,
            })
          : null;
      const estimatedUv =
        typeof directRadiation === 'number' && directRadiation > 0
          ? Math.min(11, Math.max(1, Math.round(directRadiation / 85)))
          : isDay === false
            ? 0
            : Math.min(8, Math.max(1, Math.round((shortwaveRadiationSum || 10) / 3.2)));

      const airQuality = await airQualityPromise;
      const hourlySlots = pickHourlyForecastSlots(json.hourly, {
        date: forecastDate,
        timezone: responseTimeZone || undefined,
      });
      const hourlyFeelsLikeMax = pickHourlyFeelsLikeMax(json.hourly, {
        date: forecastDate,
        timezone: responseTimeZone || undefined,
      });
      const data = {
        cityKey: hasCustom ? 'gps' : safeCityKey,
        cityName: city.name,
        latitude: city.lat,
        longitude: city.lon,
        date: forecastDate,
        ...(responseTimeZone ? { timezone: responseTimeZone } : {}),
        dayTarget: resolvedDayTarget,
        scenarioKey: 'live',
        source: 'open-meteo',
        weatherProvider: 'open_meteo',
        condition,
        weatherCode: code,
        tempMin: roundedMin,
        tempMax: roundedMax,
        ...(currentTemp !== undefined ? { currentTemp } : {}),
        ...(feelsLikeTemp !== null ? { feelsLikeTemp } : {}),
        ...(feelsLikeMin !== null ? { feelsLikeMin } : {}),
        ...(feelsLikeMax !== null ? { feelsLikeMax } : {}),
        uvIndex: estimatedUv,
        uvLevel: classifyUvLevel(estimatedUv),
        precipitationType:
          isSnowWeatherCode(code)
            ? 'SNOW'
            : (precipProb !== null && precipProb >= 45) ||
                (code >= 51 && code <= 69) ||
                (code >= 80 && code <= 82)
              ? 'RAIN'
              : 'NONE',
        ...(currentWeatherCode !== undefined ? { currentWeatherCode } : {}),
        ...(currentWindSpeed !== undefined ? { currentWindSpeed } : {}),
        precipProb,
        windSpeed,
        humidity: resolvedHumidity,
        sunrise,
        sunset,
        ...(hourlySlots.length > 0 ? { hourlySlots } : {}),
        ...(hourlyFeelsLikeMax !== null ? { hourlyFeelsLikeMax } : {}),
        shortwaveRadiationSum,
        cloudCover,
        visibilityM,
        directRadiation,
        diffuseRadiation,
        currentPrecipitation,
        isDay,
        ...(airQuality ? { airQuality } : {}),
        alerts: [],
        alertStylingDirectives: [],
        quotaFallbackTriggered: googleQuotaTriggered,
        isSimulated: false,
        fallbackUsed: false,
        weatherUnavailable: false,
        recommendedMotion: inferWeatherMotion(code, precipProb, windSpeed, condition),
      };
      if (!isCurrentPlaceDate(data)) {
        return STALE_WEATHER_DATE;
      }
      storeCache(data, WEATHER_SUCCESS_TTL_MS);
      return data;
    } catch (err) {
      console.warn(
        '[Weather] Open-Meteo forecast fetch degraded to local fallback:',
        err instanceof Error ? err.message : String(err)
      );
      const fallbackData = buildFallbackWeather(targetDateStr);
      if (!isCurrentPlaceDate(fallbackData)) {
        return STALE_WEATHER_DATE;
      }
      storeCache(fallbackData, WEATHER_FALLBACK_TTL_MS);
      return fallbackData;
    }
  })();

  weatherInFlight.set(cacheKey, job);
  // On every way out. A Google answer used to stay here after it was done, so once the
  // cache ran out the same weather was served for the rest of the day.
  const leave = () => {
    if (weatherInFlight.get(cacheKey) === job) weatherInFlight.delete(cacheKey);
  };
  job.then(leave, leave);
  const result = await job;
  if (result !== STALE_WEATHER_DATE && isCurrentPlaceDate(result)) {
    return result;
  }
  return retryOrFallback();
}

/**
 * Stage 1-3 preparation for daily weather outfit recommendations.
 * Shared by synchronous `buildWeatherRecommendations` and async LLM Director route in `server/api.js`.
 */
export function prepareWeatherRecommendationPlan(
  weather,
  closetGarments,
  recentLogs = [],
  userProfile = null,
  options = {}
) {
  const rawActive = (Array.isArray(closetGarments) ? closetGarments : []).filter(
    (g) => g && (!g.status || g.status === 'active')
  );
  const rawGender = String(options?.gender || userProfile?.gender || '')
    .trim()
    .toLowerCase();
  const profileGender = rawGender === 'female' ? 'female' : rawGender === 'male' ? 'male' : null;
  const genderFiltered = profileGender
    ? rawActive.filter((g) => doesGarmentMatchProfileGender(g, profileGender))
    : rawActive;
  const active = genderFiltered.length > 0 ? genderFiltered : rawActive;
  const alertDirectives = new Set([
    ...(Array.isArray(weather.alertStylingDirectives) ? weather.alertStylingDirectives : []),
    ...(Array.isArray(weather.alerts)
      ? weather.alerts.map((a) => String(a?.stylingDirective || '')).filter(Boolean)
      : []),
  ]);
  const hasColdWindAlert = alertDirectives.has('cold_wind');
  const hasRainStormAlert = alertDirectives.has('rain_storm');
  const hasSnowIceAlert = alertDirectives.has('snow_ice');
  const hasExtremeHeatAlert = alertDirectives.has('extreme_heat');

  const rawFeelsTemp =
    typeof weather.feelsLikeTemp === 'number' && Number.isFinite(weather.feelsLikeTemp)
      ? Math.round(weather.feelsLikeTemp)
      : typeof weather.feelsLikeMin === 'number' &&
          typeof weather.feelsLikeMax === 'number' &&
          Number.isFinite(weather.feelsLikeMin) &&
          Number.isFinite(weather.feelsLikeMax)
        ? Math.round(weather.feelsLikeMin * 0.45 + weather.feelsLikeMax * 0.55)
        : Math.round(weather.tempMin * 0.45 + weather.tempMax * 0.55) || 0;
  const avgTemp = hasColdWindAlert ? rawFeelsTemp - 2 : rawFeelsTemp;
  const diurnalSwing = weather.tempMax - weather.tempMin;
  const isRainy =
    hasRainStormAlert ||
    Boolean(weather.isRainy) ||
    weather.precipProb >= 45 ||
    (weather.weatherCode >= 51 && weather.weatherCode <= 82);
  const isSnowy = Boolean(
    hasSnowIceAlert ||
      weather.isSnowy ||
      isSnowWeatherCode(weather.weatherCode)
  );
  const isWindy =
    hasColdWindAlert ||
    Number(weather.windSpeed) >= 22 ||
    Number(weather.windGust) >= 32 ||
    /강풍|돌풍|칼바람|gale|windy/i.test(String(weather.condition || ''));
  const needOuter =
    !hasExtremeHeatAlert &&
    ((weather.tempMax < 23 && (avgTemp <= 19 || diurnalSwing >= 8)) ||
      isRainy ||
      isWindy ||
      isSnowy);
  const needWarmAcc =
    avgTemp <= 9 || (isWindy && avgTemp <= 15) || hasColdWindAlert || hasSnowIceAlert;

  const weatherCtx = {
    avgTemp,
    tempMin: weather.tempMin,
    tempMax: weather.tempMax,
    diurnalSwing,
    precipProb: weather.precipProb,
    windSpeed: weather.windSpeed,
    cityKey: weather.cityKey || 'seoul',
    cityName: weather.cityName || '서울',
    condition: weather.condition || '맑음',
    isRainy,
    isSnowy,
    isWindy,
    needOuter,
    needWarmAcc,
    hasColdWindAlert,
    hasRainStormAlert,
    hasSnowIceAlert,
    hasExtremeHeatAlert,
  };

  const look1StyleKey = resolveLookStylePresetKey(
    options?.look1Style ?? options?.look1_style,
    'business_casual'
  );
  const look2StyleKey = resolveLookStylePresetKey(
    options?.look2Style ?? options?.look2_style,
    'comfortable_casual'
  );
  const targetDateStr = options?.targetDate || weather?.date || null;
  const closetOwner = String(options?.closetOwner || 'sample');
  const tpoCategory = String(options?.tpoCategory || options?.tpo_category || 'daily');
  const isPremium = options?.isPremium !== false;

  const bodyMetrics = computeBodyMetrics(userProfile || {});
  const personalColorKey = userProfile?.personal_color || userProfile?.personalColor || 'autumn_warm';
  const macroPersonalColor = resolveMacroPersonalColor(personalColorKey);
  const pcLabels = getPersonalColorLabels(personalColorKey);
  const pcInfo = PERSONAL_COLOR_INFO[macroPersonalColor] || PERSONAL_COLOR_INFO.autumn_warm;
  const pcDisplayLabel =
    pcLabels.ko && pcLabels.en ? `${pcLabels.ko} (${pcLabels.en})` : pcInfo.labelKo;

  const cooldownCtx = extractCooldownContext(recentLogs, targetDateStr, {
    extraHardPrevIds: options?.previousDayItemIds,
  });

  const look1Pool = generateStyledLookCandidates({
    weatherCtx,
    garments: active,
    presetKey: look1StyleKey,
    lookId: 'commute',
    lookIdx: 0,
    cooldownCtx,
    personalColorKey,
    targetDateStr,
    closetOwner,
    tpoCategory,
    maxCandidates: 8,
  });

  const look1PrimaryPreview = selectDistinctVariantsFromCandidates(look1Pool.candidates, {
    targetDateStr,
    closetOwner,
    presetKey: look1StyleKey,
    cityKey: weatherCtx.cityKey,
    count: 1,
  })[0];
  const look1ChosenIds = new Set((look1PrimaryPreview?.items || []).map((g) => Number(g.id)));

  const look2Pool = generateStyledLookCandidates({
    weatherCtx,
    garments: active,
    presetKey: look2StyleKey,
    lookId: 'daily',
    lookIdx: 1,
    cooldownCtx,
    crossLookExcludeIds: look1ChosenIds,
    personalColorKey,
    targetDateStr,
    closetOwner,
    tpoCategory,
    maxCandidates: 8,
  });

  const dayLabelKo = weather?.dayTarget === 'tomorrow' ? '내일' : '오늘';
  const dayLabelEn = weather?.dayTarget === 'tomorrow' ? 'tomorrow' : 'today';
  const rawCityName = String(weather?.cityName || '').trim();
  const normalizedCityName = rawCityName.replace(/\s*·\s*/g, ' ').trim();
  const matchedCityEn =
    (weather?.cityKey && CITY_MAP[weather.cityKey]?.nameEn) ||
    Object.values(CITY_MAP).find(
      (c) => c.name === rawCityName || c.name.replace(/\s*·\s*/g, ' ').trim() === normalizedCityName
    )?.nameEn ||
    '';
  const cityLabelEn =
    weather?.cityNameEn ||
    matchedCityEn ||
    (rawCityName && !/[가-힣]/.test(rawCityName) ? rawCityName : 'your area');
  const heatTip = buildHeatWeatherTip({
    dayTarget: weather?.dayTarget,
    tempMin: weather.tempMin,
    tempMax: weather.tempMax,
    hourlyFeelsLikeMax: weather.hourlyFeelsLikeMax,
    feelsLikeMax: weather.feelsLikeMax,
    feelsLikeTemp: weather.feelsLikeTemp,
  });
  const wetKind = resolveWetWeatherKind({
    isRainy,
    isSnowy,
    weatherCode: weather.weatherCode,
    precipitationType: weather.precipitationType,
  });
  const alertTip = buildAlertWeatherTip({
    alertStylingDirectives: Array.from(alertDirectives),
    scenarioKey: weather?.scenarioKey,
  });
  let weatherTip = '';
  let weatherTipEn = '';
  if (alertTip) {
    weatherTip = alertTip.ko;
    weatherTipEn = alertTip.en;
  } else if (wetKind) {
    const wetTip = buildWetWeatherTip({
      dayTarget: weather?.dayTarget,
      precipProb: weather.precipProb,
      kind: wetKind,
    });
    weatherTip = wetTip.ko;
    weatherTipEn = wetTip.en;
  } else if (heatTip) {
    weatherTip = heatTip.ko;
    weatherTipEn = heatTip.en;
  } else if (isWindy) {
    const hasWind = typeof weather.windSpeed === 'number' && Number.isFinite(weather.windSpeed);
    const windPart = hasWind ? `(풍속 ${Math.round(weather.windSpeed)}km/h)` : '';
    const windPartEn = hasWind ? ` (${Math.round(weather.windSpeed)} km/h)` : '';
    weatherTip = `강한 바람${windPart}이 예보되어 있습니다. 바람을 막아주는 트렌치·오버코트와 머플러 레이어드를 추천합니다.`;
    weatherTipEn = `Strong winds${windPartEn} are forecast. Layer a wind-blocking trench or overcoat with a scarf.`;
  } else if (diurnalSwing >= 9 && avgTemp > 4) {
    weatherTip = `${dayLabelKo} 최저(${weather.tempMin}°C)와 최고(${weather.tempMax}°C) 기온 차가 ${diurnalSwing}°C로 큽니다. 얇은 옷 위에 입고 벗기 편한 겉옷이 있으면 좋습니다.`;
    weatherTipEn = `There is a wide ${diurnalSwing}°C swing ${dayLabelEn} between a low of ${weather.tempMin}°C and a high of ${weather.tempMax}°C. An easy-to-remove layer over a thin base helps.`;
  } else if (avgTemp <= 4) {
    weatherTip = `${dayLabelKo}은 최저 ${weather.tempMin}°C, 최고 ${weather.tempMax}°C로 춥습니다. 캐시미어·울 니트와 머플러·장갑 레이어드로 체온을 지켜 주세요.`;
    weatherTipEn = `It will be cold ${dayLabelEn} with a low of ${weather.tempMin}°C and a high of ${weather.tempMax}°C. Stay warm with cashmere or wool knits, a scarf, and gloves.`;
  } else {
    weatherTip = `${dayLabelKo} ${weather.cityName} 기온은 ${weather.tempMin}°C ~ ${weather.tempMax}°C로 활동하기 쾌적합니다.`;
    weatherTipEn = `Temperatures in ${cityLabelEn} ${dayLabelEn} range from ${weather.tempMin}°C to ${weather.tempMax}°C, comfortable for being out.`;
  }

  return {
    weatherCtx,
    bodyMetrics,
    personalColorKey,
    macroPersonalColor,
    pcInfo,
    pcDisplayLabel,
    look1StyleKey,
    look2StyleKey,
    targetDateStr,
    closetOwner,
    tpoCategory,
    isPremium,
    cooldownCtx,
    look1Candidates: look1Pool.candidates,
    look2Candidates: look2Pool.candidates,
    forcedWeatherRepeatSlots: Array.from(
      new Set([...look1Pool.forcedWeatherRepeatSlots, ...look2Pool.forcedWeatherRepeatSlots])
    ),
    weatherTip,
    weatherTipEn,
  };
}

/**
 * Formats the final `/api/weather/recommendations` response envelope from a prepared plan
 * and selected Look 1 / Look 2 variant arrays (from either Stage 3 rules or Stage 4 LLM Director).
 */
export function assembleWeatherRecommendationsResponse(
  plan,
  weather,
  userProfile,
  { look1Variants, look2Variants, directorMeta = null }
) {
  const recommendations = [];

  const rec1 = buildLookRecommendationPayload({
    lookId: 'commute',
    lookIdx: 0,
    presetKey: plan.look1StyleKey,
    selectedVariants: look1Variants,
    weatherCtx: plan.weatherCtx,
    personalColorKey: plan.personalColorKey,
    pcDisplayLabel: plan.pcDisplayLabel,
    bodyMetrics: plan.bodyMetrics,
    isPremium: plan.isPremium,
    directorMeta,
  });
  if (rec1) recommendations.push(rec1);

  const rec2 = buildLookRecommendationPayload({
    lookId: 'daily',
    lookIdx: 1,
    presetKey: plan.look2StyleKey,
    selectedVariants: look2Variants,
    weatherCtx: plan.weatherCtx,
    personalColorKey: plan.personalColorKey,
    pcDisplayLabel: plan.pcDisplayLabel,
    bodyMetrics: plan.bodyMetrics,
    isPremium: plan.isPremium,
    directorMeta,
  });
  if (rec2) recommendations.push(rec2);

  return {
    weather: {
      ...weather,
      dayTarget: weather?.dayTarget === 'tomorrow' ? 'tomorrow' : 'today',
      avgTemp: plan.weatherCtx.avgTemp,
      tempC: plan.weatherCtx.avgTemp,
      diurnalSwing: plan.weatherCtx.diurnalSwing,
      isRainy: plan.weatherCtx.isRainy,
      isRaining: plan.weatherCtx.isRainy,
      isSnowy: plan.weatherCtx.isSnowy,
      isWindy: plan.weatherCtx.isWindy,
      humidity: weather.humidity ?? null,
      summary: plan.weatherTip,
      weatherTip: plan.weatherTip,
      weatherTipEn: plan.weatherTipEn,
    },
    stylingProfile: {
      personalColor: plan.personalColorKey,
      personalColorMacro: plan.macroPersonalColor,
      personalColorLabel: plan.pcDisplayLabel,
      personalColorAdvice: plan.pcInfo.adviceKo,
      skinToneHex: userProfile?.skin_tone_hex || userProfile?.skinToneHex || '#E2C6AE',
      ...plan.bodyMetrics,
    },
    cities: ORDERED_CITY_KEYS.filter((k) => CITY_MAP[k]).map((key) => ({
      key,
      name: CITY_MAP[key].name,
    })),
    scenarios: [
      { key: 'live', label: weather?.dayTarget === 'tomorrow' ? '실시간 내일 예보' : '실시간 오늘 예보' },
      ...Object.entries(WEATHER_SCENARIOS).map(([key, val]) => ({ key, label: val.label })),
    ],
    lookStylePresets: Object.values(LOOK_STYLE_PRESETS).map((p) => ({
      key: p.key,
      badge: p.badge,
      badgeEn: p.badgeEn,
      title: p.title,
      titleEn: p.titleEn,
    })),
    recommendations,
    directorMeta: directorMeta || {
      directorUsed: false,
      cacheHit: false,
      providerUsed: 'ensemble_rules',
      modelUsed: 'ensemble-v1',
    },
  };
}

export function buildWeatherRecommendations(
  weather,
  closetGarments,
  recentLogs = [],
  userProfile = null,
  options = {}
) {
  const plan = prepareWeatherRecommendationPlan(
    weather,
    closetGarments,
    recentLogs,
    userProfile,
    options
  );
  const look1Variants = selectDistinctVariantsFromCandidates(plan.look1Candidates, {
    targetDateStr: plan.targetDateStr,
    closetOwner: plan.closetOwner,
    presetKey: plan.look1StyleKey,
    cityKey: plan.weatherCtx.cityKey,
    count: 3,
  });
  const look2Variants = selectDistinctVariantsFromCandidates(plan.look2Candidates, {
    targetDateStr: plan.targetDateStr,
    closetOwner: plan.closetOwner,
    presetKey: plan.look2StyleKey,
    cityKey: plan.weatherCtx.cityKey,
    count: 3,
  });

  return assembleWeatherRecommendationsResponse(plan, weather, userProfile, {
    look1Variants,
    look2Variants,
  });
}

export function getCategoryLabel(cat) {
  const slot = WEAR_SLOTS_11.find((s) => s.key === cat);
  if (slot) return slot.shortKo || slot.labelKo;
  if (cat === 'bag') return '가방 · 액세서리';
  return cat;
}

export function getSubcategoryLabel(sub) {
  const map = {
    beanie: '비니 · 니트모자',
    cap: '볼캡 · 캡모자',
    beret: '베레모',
    bucket_hat: '버킷햇',
    scarf: '머플러 · 스카프',
    muffler: '니트 스카프',
    necktie: '실크 타이',
    trench: '트렌치 · 맥코트',
    coat: '울 · 캐시미어 코트',
    blazer: '블레이저',
    jacket: '자켓 · 점퍼',
    windbreaker: '윈드브레이커 · 바람막이',
    denim_jacket: '데님 · 트러커 자켓',
    leather_jacket: '레더 · 라이더 자켓',
    field_jacket: '필드 · 사파리 자켓',
    padding: '경량 패딩 · 다운',
    short_padding: '숏패딩 · 푸퍼',
    long_padding: '롱패딩 · 벤치파카',
    fleece: '보아 플리스 · 양털',
    mustang: '무스탕 · 시어링',
    knit: '니트 · 스웨터',
    cardigan: '가디건',
    vest: '조끼 · 베스트',
    shirt: '셔츠',
    short_shirt: '반팔 셔츠',
    blouse: '블라우스',
    tshirt: '티셔츠',
    tank_top: '탱크탑',
    sleeveless: '슬리브리스 · 민소매',
    sweatshirt: '맨투맨',
    hoodie: '후드 스웨트',
    slacks: '슬랙스 · 팬츠',
    denim: '데님 · 청바지',
    chinos: '치노 · 면바지',
    cargo: '카고 · 유틸리티 팬츠',
    jogger: '조거 · 스웨트 팬츠',
    skirt: '스커트',
    shorts: '쇼츠 · 하프팬츠',
    dress: '원피스',
    onepiece: '롱 원피스',
    swimsuit: '원피스 수영복',
    bikini: '비키니 수영복',
    rashguard: '래시가드',
    swim_trunks: '보드쇼츠 · 스윔트렁크',
    gloves: '니트 장갑',
    leather_gloves: '가죽 장갑',
    inner_top: '발열 이너탑',
    underwear: '언더웨어',
    crew_socks: '크루 삭스',
    socks: '앵클 삭스',
    sneakers: '스니커즈',
    loafers: '로퍼 · 구두',
    derby: '더비 · 옥스포드화',
    boots: '부츠',
    long_boots: '롱부츠 · 라이딩부츠',
    snow_boots: '방한화 · 스노우부츠',
    heels: '힐 · 펌프스',
    sandals: '스트랩 샌들',
    slides: '슬라이드 · 슬리퍼',
    flip_flops: '플립플랍',
    briefcase: '서류가방 · 브리프케이스',
    backpack: '백팩 · 데이팩',
    messenger: '메신저백 · 플랩백',
    clutch: '클러치 · 포트폴리오백',
    duffel: '더플백 · 위켄더백',
    hobo: '호보백 · 커브드 숄더백',
    tote: '토트백 · 쇼퍼백',
    bag: '가방 · 크로스백',
    sunglasses: '선글라스',
    watch: '시계 · 워치',
    belt: '레더 벨트',
    glasses: '아이웨어 · 안경',
  };
  return Object.hasOwn(map, sub) ? map[sub] : sub;
}

/**
 * @param {{ destination?: string, startDate?: string, endDate?: string, climate?: string, garments?: Array<Record<string, any>> }} params
 */
export function buildTripPackingList({
  destination = '도쿄',
  startDate,
  endDate,
  climate = 'mild',
  garments = [],
}) {
  const s = startDate ? new Date(startDate) : new Date();
  const e = endDate ? new Date(endDate) : new Date(Date.now() + 2 * 86400000);
  const days = Math.max(1, Math.min(21, Math.round((e.getTime() - s.getTime()) / 86400000) + 1));

  const targetTemp =
    climate === 'cold'
      ? 3
      : climate === 'cool'
        ? 10
        : climate === 'warm'
          ? 25
          : climate === 'rainy'
            ? 13
            : 16;
  const active = garments.filter((g) => g.status === 'active');

  const pickByCat = (cat, limit) => {
    return [...active]
      .filter((g) => g.category === cat)
      .sort((a, b) => {
        const fitA =
          Math.abs((a.min_temp + a.max_temp) / 2 - targetTemp) -
          (climate === 'rainy' && a.water_resistant ? 8 : 0);
        const fitB =
          Math.abs((b.min_temp + b.max_temp) / 2 - targetTemp) -
          (climate === 'rainy' && b.water_resistant ? 8 : 0);
        return fitA - fitB;
      })
      .slice(0, limit);
  };

  const chosen = [
    ...pickByCat('outer', climate === 'warm' ? 1 : Math.min(2, Math.ceil(days / 3))),
    ...pickByCat('top', Math.min(5, Math.max(2, days))),
    ...pickByCat('bottom', Math.min(3, Math.max(1, Math.ceil(days / 2)))),
    ...pickByCat('shoes', Math.min(2, days >= 3 ? 2 : 1)),
    ...pickByCat('underwear', Math.min(3, days)),
    ...pickByCat('socks', Math.min(3, days)),
    ...pickByCat('accessory', 1),
  ];

  if (climate === 'cold') {
    chosen.push(...pickByCat('neckwear', 1), ...pickByCat('gloves', 1));
  }

  const seen = new Set();
  const items = [];
  for (const g of chosen) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    items.push({
      key: `g-${g.id}`,
      garment_id: g.id,
      name: g.name,
      category: g.category,
      image_url: g.image_url,
      qty: g.category === 'socks' || g.category === 'underwear' ? Math.min(days, 4) : 1,
      checked: false,
      packed: false,
    });
  }

  // Always include essential travel care items
  items.push(
    {
      key: 'essential-pouch',
      garment_id: null,
      name: `${destination} 여행 워시 파우치 · 충전 키트`,
      category: 'essential',
      image_url: null,
      qty: 1,
      checked: false,
      packed: false,
    },
    ...(climate === 'rainy'
      ? [
          {
            key: 'essential-umbrella',
            garment_id: null,
            name: '초경량 방풍 우산',
            category: 'essential',
            image_url: null,
            qty: 1,
            checked: false,
            packed: false,
          },
        ]
      : [])
  );

  return { days, items };
}
