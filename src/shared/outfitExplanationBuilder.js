/**
 * Isomorphic Outfit Styling Explanation Builder
 * ---------------------------------------------------------------------------
 * Produces human-natural, Humanizer-clean Korean & English explanations for:
 *   1. Why the whole outfit was styled this way (weather survival, style mood,
 *      color palette balance, silhouette, and rotation freshness).
 *   2. Why EACH individual equipped garment was selected (thermal range,
 *      waterproof/wind protection, fabric & style role, color balance, wear frequency).
 *   3. Real-time re-evaluation when a user edits an AI-recommended outfit
 *      (`isCustomEdited: true`), preserving AI reasons for kept items while
 *      generating live harmony & weather feedback for newly picked items.
 */

import {
  MISSING_OUTER_RATIONALE_EN,
  MISSING_OUTER_RATIONALE_KO,
} from './outfitStylingEngine.js';
import {
  LOOK_STYLE_PRESETS,
  VARIANT_SLOT_META,
  resolveLookStylePresetKey,
} from './outfitStylingPresets.js';
import {
  classifyItemThermalTier,
  computePaletteBalanceScore,
  resolveGarmentTempRange,
} from './outfitStylingScoring.js';
import { englishGarmentName } from '../utils/i18n.ts';

const DISPLAY_SLOT_ORDER = [
  'outer',
  'outer_mid',
  'onepiece',
  'top',
  'top_mid',
  'bottom',
  'underwear_top',
  'underwear',
  'shoes',
  'acc_bag',
  'acc_head',
  'acc_neck',
  'acc_gloves',
  'acc_belt',
  'socks',
  'acc_umbrella',
];

const SLOT_LABELS = {
  outer: { ko: '아우터', en: 'OUTER' },
  outer_mid: { ko: '미드 아우터', en: 'MID OUTER' },
  onepiece: { ko: '원피스', en: 'ONE-PIECE' },
  top: { ko: '상의', en: 'TOP' },
  top_mid: { ko: '미드 탑', en: 'MID TOP' },
  bottom: { ko: '하의', en: 'BOTTOM' },
  underwear_top: { ko: '이너 탑', en: 'INNER TOP' },
  underwear: { ko: '언더웨어', en: 'UNDERWEAR' },
  shoes: { ko: '슈즈', en: 'SHOES' },
  acc_bag: { ko: '가방', en: 'BAG' },
  acc_head: { ko: '모자', en: 'HEAD' },
  acc_neck: { ko: '넥웨어', en: 'NECK' },
  jwl_neck: { ko: '목걸이', en: 'NECKLACE' },
  acc_gloves: { ko: '장갑', en: 'GLOVES' },
  acc_belt: { ko: '벨트', en: 'BELT' },
  socks: { ko: '양말', en: 'SOCKS' },
  acc_umbrella: { ko: '우산', en: 'UMBRELLA' },
  acc_eye: { ko: '아이웨어', en: 'EYEWEAR' },
  acc_watch: { ko: '시계', en: 'WATCH' },
  accessory: { ko: '액세서리', en: 'ACCESSORY' },
  jewelry: { ko: '주얼리', en: 'JEWELRY' },
};

/**
 * The studio also keeps bags, gloves and jewelry in slots of its own. Describe them by what they
 * are, so the note explains every worn piece and its count matches the studio and the calendar.
 */
function resolveReasonSlotKey(slotKey, garment) {
  if (DISPLAY_SLOT_ORDER.includes(slotKey)) return slotKey;
  const kind = `${garment?.category || ''} ${garment?.subcategory || ''}`.toLowerCase();
  if (/\bbag\b|tote|briefcase|crossbody|backpack|messenger|clutch|duffel|hobo/.test(kind)) return 'acc_bag';
  if (/glove/.test(kind)) return 'acc_gloves';
  if (/watch/.test(kind)) return 'acc_watch';
  if (/eyewear|glasses/.test(kind)) return 'acc_eye';
  if (SLOT_LABELS[slotKey]) return slotKey;
  return /^jwl_|jewel/.test(`${slotKey} ${kind}`) ? 'jewelry' : 'accessory';
}

const THERMAL_UNDERWEAR_RE =
  /발열|기모|내복|보온|써멀|메리노|(?:^|[^가-힣])울(?:(?![가-힣])|(?=(?:니트|혼방|소재|원단|이너|티셔츠|내의|블렌드)))|thermal|fleece|wool|merino/i;

const STYLE_GRAMMAR_SUMMARIES = {
  business_casual: {
    ko: '단정한 테일러링과 편안한 소재를 섞어 출근과 모임 모두 자연스럽게 소화하도록 구성했어요.',
    en: 'Balances tailored structure with comfortable fabrics so it transitions easily from work to dinner.',
  },
  comfortable_casual: {
    ko: '부담 없는 핏과 활동성 좋은 소재 위주로 하루 종일 편하게 입기 좋게 맞췄어요.',
    en: 'Focuses on relaxed proportions and easy-moving fabrics built for all-day comfort.',
  },
  formal_office: {
    ko: '군더더기 없는 실루엣과 정제된 톤으로 중요한 미팅과 격식 있는 자리에 어울리게 정돈했어요.',
    en: 'Uses clean silhouettes and refined tones suited to meetings and formal occasions.',
  },
  minimal_daily: {
    ko: '장식을 덜어내고 차분한 뉴트럴 톤의 명도 대비로 깔끔한 데일리 무드를 살렸어요.',
    en: 'Strips back excess detail and relies on quiet neutral tonal contrast for a clean everyday silhouette.',
  },
  street: {
    ko: '유틸리티 디테일과 박시·와이드 비율에 톤 대비를 더해 도시적인 스트릿 균형을 잡았어요.',
    en: 'Pairs utility details and boxy-wide proportions with sharp color contrast for a balanced street silhouette.',
  },
  hiphop: {
    ko: '볼륨감 있는 상·하의 실루엣과 존재감 있는 슈즈·헤드웨어로 여유로운 힙합 무드를 완성했어요.',
    en: 'Anchors the look with generous top-and-bottom volume and statement footwear for a relaxed hip-hop silhouette.',
  },
};

function cleanShortColor(garment, isEn) {
  const ko = String(garment?.color_name || '').trim();
  if (!isEn && ko) return ko;
  const map = {
    블랙: 'black',
    화이트: 'white',
    아이보리: 'ivory',
    크림: 'cream',
    베이지: 'beige',
    카멜: 'camel',
    브라운: 'brown',
    그레이: 'grey',
    차콜: 'charcoal',
    네이비: 'navy',
    올리브: 'olive',
    카키: 'khaki',
    그린: 'green',
    버건디: 'burgundy',
    인디고: 'indigo',
    테라코타: 'terracotta',
  };
  const parts = ko.includes('/') ? ko.split('/') : [ko];
  for (const part of parts) {
    for (const [k, v] of Object.entries(map)) {
      if (part.includes(k)) return v;
    }
  }
  return isEn ? 'neutral' : ko || '뉴트럴';
}

function describeFabric(garment, isEn) {
  const f = String(garment?.fabric || '').trim().toLowerCase();
  const koMap = {
    wool: '울',
    cashmere: '캐시미어',
    down: '다운 충전재',
    fleece: '플리스',
    nylon: '나일론',
    leather: '가죽',
    suede: '스웨이드',
    denim: '데님',
    cotton: '코튼',
    linen: '린넨',
    silk: '실크',
    corduroy: '코듀로이',
    mesh: '메쉬',
    poly: '기능성 원단',
  };
  const enMap = {
    wool: 'wool',
    cashmere: 'cashmere',
    down: 'down fill',
    fleece: 'fleece',
    nylon: 'nylon',
    leather: 'leather',
    suede: 'suede',
    denim: 'denim',
    cotton: 'cotton',
    linen: 'linen',
    silk: 'silk',
    corduroy: 'corduroy',
    mesh: 'breathable mesh',
    poly: 'technical weave',
  };
  for (const key of Object.keys(koMap)) {
    if (f.includes(key)) return isEn ? enMap[key] : koMap[key];
  }
  return '';
}

function prependMissingOuterNotice(text, notice) {
  const raw = String(text || '').trim();
  if (!raw) return notice;
  const withoutNotice = raw.replaceAll(notice, '').replace(/\s+/g, ' ').trim();
  return withoutNotice ? `${notice} ${withoutNotice}` : notice;
}

function getDistinctColorsSummary(items) {
  const seen = [];
  for (const it of items) {
    const c = String(it?.color_name || '').trim();
    if (c && !seen.includes(c)) seen.push(c);
  }
  return seen;
}

/**
 * Generates a concrete, garment-specific 1–2 sentence reason for why a single item
 * was chosen (or how a user-edited item harmonizes with today's weather & outfit).
 * @param {{
 *   garment: Record<string, any>,
 *   slotKey: string,
 *   weather?: Record<string, any> | null,
 *   styleKey?: string,
 *   allEquipped?: Array<Record<string, any>>,
 *   isUserPicked?: boolean,
 *   directorNote?: { ko?: string, en?: string } | null,
 * }} params
 */
export function buildItemSelectionReason({
  garment,
  slotKey,
  weather,
  styleKey = 'business_casual',
  allEquipped = [],
  isUserPicked = false,
  directorNote = null,
}) {
  const isWeatherUnknown =
    weather?.reading === 'pending' || weather?.reading === 'unavailable';
  const hasKnownTemp =
    !isWeatherUnknown &&
    typeof weather?.avgTemp === 'number' &&
    Number.isFinite(weather.avgTemp);
  const avgTemp = hasKnownTemp ? Math.round(weather.avgTemp) : null;
  const hasKnownRange =
    hasKnownTemp &&
    typeof weather?.tempMax === 'number' &&
    Number.isFinite(weather.tempMax) &&
    typeof weather?.tempMin === 'number' &&
    Number.isFinite(weather.tempMin);
  const diurnalSwing = hasKnownRange ? Math.round(weather.tempMax - weather.tempMin) : null;
  const isRainy = !isWeatherUnknown && Boolean(weather?.isRainy || weather?.isRaining);
  const isSnowy = !isWeatherUnknown && Boolean(weather?.isSnowy);
  const isWindy = !isWeatherUnknown && Boolean(weather?.isWindy);
  const precipProb =
    !isWeatherUnknown &&
    typeof weather?.precipProb === 'number' &&
    Number.isFinite(weather.precipProb)
      ? Math.round(weather.precipProb)
      : null;
  const preset = LOOK_STYLE_PRESETS[resolveLookStylePresetKey(styleKey)] || LOOK_STYLE_PRESETS.business_casual;
  const fabricKo = describeFabric(garment, false);
  const fabricEn = describeFabric(garment, true);
  const colorKo = cleanShortColor(garment, false);
  const colorEn = cleanShortColor(garment, true);
  const { minTemp, maxTemp } = resolveGarmentTempRange(garment);
  const tier =
    avgTemp !== null
      ? classifyItemThermalTier(garment, {
          avgTemp,
          isRainy,
          isSnowy,
          isWindy,
        })
      : null;
  const wearCount = Number(garment?.wear_count || 0);

  // If unchanged AI pick and 1x/day LLM Director provided both locales, honor directly;
  // if only one locale is populated, merge with deterministic per-locale fallback below.
  if (!isUserPicked && directorNote && directorNote.ko && directorNote.en) {
    return {
      reasonKo: directorNote.ko,
      reasonEn: directorNote.en,
    };
  }
  const mergeWithDirector = (fallback) => {
    if (isUserPicked || !directorNote) return fallback;
    return {
      reasonKo: directorNote.ko || fallback.reasonKo,
      reasonEn: directorNote.en || fallback.reasonEn,
    };
  };

  const fallback = (() => {
  // If user swapped/added this item manually -> give live weather & harmony feedback
  if (isUserPicked) {
    if (tier !== null && avgTemp !== null && tier >= 3 && avgTemp <= 6) {
      return {
        reasonKo: `직접 고르신 ${colorKo} 아이템이에요. 현재 체감 ${avgTemp}°C에는 다소 얇을 수 있어 이너나 아우터 보온을 함께 챙기면 좋아요.`,
        reasonEn: `Your ${colorEn} pick. It may feel light at ${avgTemp}°C, so pair it with a warmer layer.`,
      };
    }
    if (tier !== null && avgTemp !== null && tier >= 3 && avgTemp >= 25) {
      return {
        reasonKo: `직접 고르신 ${colorKo} 아이템이에요. 기온 ${avgTemp}°C에서는 조금 더울 수 있으니 실내외 온도 차에 맞춰 활용해 보세요.`,
        reasonEn: `Your ${colorEn} pick. It can run warm at ${avgTemp}°C, best kept for air-conditioned spaces.`,
      };
    }
    if (avgTemp === null) {
      return {
        reasonKo: `직접 선택하신 ${colorKo}${fabricKo ? ` ${fabricKo}` : ''} 아이템이에요. 전체 톤과 자연스럽게 이어집니다.`,
        reasonEn: `Your ${colorEn}${fabricEn ? ` ${fabricEn}` : ''} pick blends cleanly with the rest of the look.`,
      };
    }
    return {
      reasonKo: `직접 선택하신 ${colorKo}${fabricKo ? ` ${fabricKo}` : ''} 아이템이에요. 체감 ${avgTemp}°C 날씨에 무리 없이 어울리며 전체 톤과 자연스럽게 이어집니다.`,
      reasonEn: `Your ${colorEn}${fabricEn ? ` ${fabricEn}` : ''} pick fits today's ${avgTemp}°C weather and blends cleanly with the rest of the look.`,
    };
  }

  // Deterministic, rich slot-specific selection reasons for untouched AI items
  if (slotKey === 'outer') {
    if (avgTemp !== null && avgTemp <= -6) {
      return {
        reasonKo: `영하 ${Math.abs(avgTemp)}°C 한파에서 체온을 지키는 핵심 보온 아우터(${minTemp}°C~${maxTemp}°C 대응)라 최우선으로 선택했어요.`,
        reasonEn: `Prioritized for thermal protection at ${avgTemp}°C (rated ${minTemp}°C–${maxTemp}°C) to keep the look weather-safe.`,
      };
    }
    if ((isRainy || isSnowy) && garment?.water_resistant) {
      return {
        reasonKo: `강수 예보에 대비해 발수 기능이 있는 ${colorKo}${fabricKo ? ` ${fabricKo}` : ''} 아우터로 젖음 걱정 없이 ${preset.ko} 실루엣을 잡았어요.`,
        reasonEn: `Water-resistant ${colorEn}${fabricEn ? ` ${fabricEn}` : ''} outer keeps rain off while anchoring the ${preset.en} silhouette.`,
      };
    }
    if (isWindy) {
      return {
        reasonKo: `바람이 강한 날 체감온도 하락을 막아주는 ${fabricKo || colorKo} 아우터로 ${preset.ko} 무드의 중심을 세웠어요.`,
        reasonEn: `Wind-blocking ${fabricEn || colorEn} outer shields against gusts and defines the ${preset.en} silhouette.`,
      };
    }
    if (diurnalSwing !== null && diurnalSwing >= 8) {
      return {
        reasonKo: `일교차(${diurnalSwing}°C)가 큰 오늘 아침·저녁에 입고 벗기 편하면서 ${preset.ko} 톤을 잡아주는 아우터로 골랐어요.`,
        reasonEn: `Easy to layer across today's ${diurnalSwing}°C temperature swing while setting the ${preset.en} tone.`,
      };
    }
    if (avgTemp === null) {
      return {
        reasonKo: `${preset.ko} 스타일 균형을 맞춰주는 핵심 아우터예요.`,
        reasonEn: `Tailored to anchor the ${preset.en} silhouette.`,
      };
    }
    return {
      reasonKo: `체감 ${avgTemp}°C에 알맞은 보온감(${minTemp}°C~${maxTemp}°C)과 ${preset.ko} 스타일 균형을 맞춰주는 핵심 아우터예요.`,
      reasonEn: `Matched to ${avgTemp}°C comfort (${minTemp}°C–${maxTemp}°C) and tailored to anchor the ${preset.en} silhouette.`,
    };
  }

  if (slotKey === 'outer_mid' || slotKey === 'top_mid') {
    return {
      reasonKo: `아우터와 이너 사이에 ${colorKo}${fabricKo ? ` ${fabricKo}` : ''} 미드 레이어를 더해 보온과 깊이감을 동시에 살렸어요.`,
      reasonEn: `Adds a ${colorEn}${fabricEn ? ` ${fabricEn}` : ''} mid-layer between outer and base for warmth and visual depth.`,
    };
  }

  if (slotKey === 'top' || slotKey === 'onepiece') {
    const outerColor = allEquipped.find((g) => g.category === 'outer')?.color_name || '';
    const isContrast = outerColor && outerColor !== garment?.color_name;
    const contrastKo = isContrast
      ? `${outerColor} 아우터와 자연스러운 명도·컬러 대비를 만들어 답답하지 않게`
      : `얼굴 톤과 차분하게 어우러지는 ${colorKo} 컬러로`;
    const contrastEn = isContrast
      ? `creates crisp contrast against the outer layer`
      : `keeps a clean ${colorEn} tone near the face`;
    const freshNoteKo = wearCount <= 1 ? ' 자주 안 입은 옷을 우선 배치했어요.' : ` ${preset.ko} 무드에 맞게 골랐어요.`;
    const freshNoteEn = wearCount <= 1 ? ' and highlights an under-worn piece.' : ` for the ${preset.en} mood.`;
    return {
      reasonKo: `${contrastKo} 상체 중심을 잡아주며,${freshNoteKo}`,
      reasonEn: `${fabricEn ? `${fabricEn[0].toUpperCase() + fabricEn.slice(1)} piece that ` : 'Piece that '}${contrastEn}${freshNoteEn}`,
    };
  }

  if (slotKey === 'bottom') {
    const fit = String(garment?.fit || '').toLowerCase();
    const fitKo =
      fit === 'wide' || fit === 'oversized' || fit === 'relaxed'
        ? '여유 있는 핏으로 상의 실루엣과 균형을 맞추고'
        : '깔끔하게 떨어지는 라인으로 전체 비율을 정리하고';
    const fitEn =
      fit === 'wide' || fit === 'oversized' || fit === 'relaxed'
        ? 'relaxed leg line balances the upper silhouette'
        : 'clean straight line keeps the overall proportions sharp';
    return {
      reasonKo: `${fitKo}, ${colorKo}${fabricKo ? ` ${fabricKo}` : ''} 소재로 ${preset.ko} 분위기를 안정감 있게 받쳐줘요.`,
      reasonEn: `Its ${fitEn} in ${colorEn}${fabricEn ? ` ${fabricEn}` : ''} to ground the ${preset.en} look.`,
    };
  }

  if (slotKey === 'shoes') {
    if (isRainy || isSnowy) {
      return {
        reasonKo: `비·눈길에서도 미끄럼과 오염 부담이 적은 ${colorKo}${fabricKo ? ` ${fabricKo}` : ''} 슈즈로 마무리했어요.`,
        reasonEn: `Weather-ready ${colorEn}${fabricEn ? ` ${fabricEn}` : ''} footwear handles wet pavement cleanly.`,
      };
    }
    return {
      reasonKo: `하의 밑단과 자연스럽게 이어지는 ${colorKo} 톤 슈즈로 ${preset.ko} 룩의 발끝 밸런스를 맞췄어요.`,
      reasonEn: `${colorEn[0].toUpperCase() + colorEn.slice(1)} footwear grounds the hem and finishes the ${preset.en} proportions.`,
    };
  }

  if (slotKey === 'acc_bag') {
    return {
      reasonKo: `실용적인 수납과 함께 ${colorKo}${fabricKo ? ` ${fabricKo}` : ''} 텍스처로 전체 코디에 은은한 포인트를 더했어요.`,
      reasonEn: `Brings everyday carry utility while adding ${colorEn}${fabricEn ? ` ${fabricEn}` : ''} texture to the palette.`,
    };
  }

  if (slotKey === 'acc_head') {
    const reasonKo =
      avgTemp !== null && avgTemp <= 9
        ? `쌀쌀한 ${avgTemp}°C 기온에서 체온을 보완하면서 ${preset.ko} 실루엣의 상단 밸런스를 채워줘요.`
        : `햇빛을 가려주면서 ${colorKo} 톤으로 ${preset.ko} 무드를 자연스럽게 끌어올려요.`;
    const reasonEn =
      avgTemp !== null && avgTemp <= 9
        ? `Adds light warmth at ${avgTemp}°C while balancing the top of the ${preset.en} silhouette.`
        : `Frames the top of the outfit in ${colorEn} to reinforce the ${preset.en} mood.`;
    return { reasonKo, reasonEn };
  }

  if (slotKey === 'acc_neck') {
    return {
      reasonKo: `바람과 냉기가 들어오기 쉬운 목선을 ${colorKo}${fabricKo ? ` ${fabricKo}` : ''} 소재로 감싸 보온과 컬러 포인트를 더했어요.`,
      reasonEn: `Protects the neckline against chill in ${colorEn}${fabricEn ? ` ${fabricEn}` : ''} while adding soft tonal depth.`,
    };
  }

  if (slotKey === 'acc_gloves') {
    return {
      reasonKo:
        avgTemp !== null && avgTemp <= 10
          ? `기온이 ${avgTemp}°C로 낮아 외출 시 손 보온을 챙기면서 전체 ${colorKo} 톤과 어우러지게 매치했어요.`
          : `외출 시 손 보온을 챙기면서 전체 ${colorKo} 톤과 어우러지게 매치했어요.`,
      reasonEn:
        avgTemp !== null && avgTemp <= 10
          ? `Keeps hands warm at ${avgTemp}°C in a coordinated ${colorEn} finish.`
          : `Keeps hands warm in a coordinated ${colorEn} finish.`,
    };
  }

  if (slotKey === 'acc_belt') {
    return {
      reasonKo: `허리선을 또렷하게 정리해 상·하의 비율을 깔끔하게 나눠주는 ${colorKo} 벨트예요.`,
      reasonEn: `Defines the waistline in ${colorEn} to keep top-and-bottom proportions crisp.`,
    };
  }

  if (slotKey === 'socks') {
    return {
      reasonKo: `신발과 하의 사이에 ${colorKo} 컬러를 더했어요.`,
      reasonEn: `Adds ${colorEn} between hem and footwear.`,
    };
  }

  if (slotKey === 'underwear' || slotKey === 'underwear_top') {
    const garmentText = [
      garment?.name,
      garment?.name_en,
      garment?.fabric,
      garment?.subcategory,
      garment?.notes,
    ]
      .filter(Boolean)
      .join(' ');
    const useWarmthClaim =
      avgTemp !== null && avgTemp <= 8 && THERMAL_UNDERWEAR_RE.test(garmentText);
    return {
      reasonKo: useWarmthClaim
        ? `체감 ${avgTemp}°C 추위에서 겉옷 핏을 해치지 않으면서 속보온을 챙겨주는 이너 레이어예요.`
        : '겉옷 실루엣이 깔끔하게 떨어지도록 받쳐주는 기본 이너예요.',
      reasonEn: useWarmthClaim
        ? `Adds invisible base warmth at ${avgTemp}°C without adding bulk under outer layers.`
        : "Base layer that keeps the drape clean under today's outfit.",
    };
  }

  if (slotKey === 'acc_umbrella') {
    return {
      reasonKo:
        precipProb !== null
          ? `강수 예보(${precipProb}%)에 맞춰 외출 시 바로 챙길 수 있도록 우산을 함께 준비했어요.`
          : '비에 대비해 외출 시 바로 챙길 수 있도록 우산을 함께 준비했어요.',
      reasonEn:
        precipProb !== null
          ? `Included for today's rain forecast (${precipProb}% chance of precipitation).`
          : 'Included so an umbrella is ready if rain arrives.',
    };
  }

  return {
    reasonKo:
      avgTemp !== null
        ? `오늘 ${avgTemp}°C 날씨와 ${preset.ko} 무드의 전체 밸런스를 보완하도록 선택했어요.`
        : `${preset.ko} 무드의 전체 밸런스를 보완하도록 선택했어요.`,
    reasonEn:
      avgTemp !== null
        ? `Selected to support today's ${avgTemp}°C weather and ${preset.en} balance.`
        : `Selected to support the ${preset.en} balance.`,
  };
  })();

  return mergeWithDirector(fallback);
}

/**
 * Builds the complete structured explanation payload for the Outfit Explanation Popup.
 * @param {{
 *   rec?: Record<string, any> | null,
 *   variant?: Record<string, any> | null,
 *   equippedSlots?: Record<string, any> | null,
 *   weather?: Record<string, any> | null,
 *   lookIdx?: number,
 *   variantIdx?: number,
 *   styleKey?: string,
 *   outfitTitle?: string,
 *   isCustomEdited?: boolean,
 *   isShowcase?: boolean,
 *   originalVariantItemIds?: ReadonlySet<number> | null,
 * }} params
 */
export function buildOutfitExplanation({
  rec = null,
  variant = null,
  equippedSlots = {},
  weather = null,
  lookIdx = 0,
  variantIdx = 0,
  styleKey = 'business_casual',
  outfitTitle = '',
  isCustomEdited = false,
  isShowcase = false,
  originalVariantItemIds = null,
}) {
  const safeStyleKey = resolveLookStylePresetKey(
    styleKey || rec?.styleKey || rec?.presetKey || rec?.stylePreset,
    'business_casual'
  );
  const preset = LOOK_STYLE_PRESETS[safeStyleKey] || LOOK_STYLE_PRESETS.business_casual;
  const slotMeta = VARIANT_SLOT_META[Math.max(0, Math.min(2, Number(variantIdx) || 0))] || VARIANT_SLOT_META[0];
  const isWeatherUnknown =
    weather?.reading === 'pending' || weather?.reading === 'unavailable';
  const hasKnownTemp =
    !isWeatherUnknown &&
    typeof weather?.avgTemp === 'number' &&
    Number.isFinite(weather.avgTemp);
  const avgTemp = hasKnownTemp ? Math.round(weather.avgTemp) : null;
  const tempMin =
    hasKnownTemp && typeof weather?.tempMin === 'number' && Number.isFinite(weather.tempMin)
      ? Math.round(weather.tempMin)
      : null;
  const tempMax =
    hasKnownTemp && typeof weather?.tempMax === 'number' && Number.isFinite(weather.tempMax)
      ? Math.round(weather.tempMax)
      : null;
  const isRainy = !isWeatherUnknown && Boolean(weather?.isRainy || weather?.isRaining);
  const isSnowy = !isWeatherUnknown && Boolean(weather?.isSnowy);
  const isWindy = !isWeatherUnknown && Boolean(weather?.isWindy);

  const equippedEntries = [];
  const seenGarmentIds = new Set();
  const displaySlots = [...new Set([...DISPLAY_SLOT_ORDER, ...Object.keys(equippedSlots || {})])];
  for (const slotKey of displaySlots) {
    const garment = equippedSlots?.[slotKey];
    if (!garment || typeof garment !== 'object') continue;
    const gid = Number(garment.id);
    if (Number.isFinite(gid) && gid > 0 && seenGarmentIds.has(gid)) continue;
    if (Number.isFinite(gid) && gid > 0) seenGarmentIds.add(gid);
    equippedEntries.push({ slotKey, garment });
  }
  const allEquipped = equippedEntries.map((e) => e.garment);

  // Evaluate thermal suitability & color palette harmony on the CURRENT equipped outfit
  const coreItems = equippedEntries
    .filter((e) => ['outer', 'onepiece', 'top', 'bottom', 'shoes'].includes(e.slotKey))
    .map((e) => e.garment);
  const paletteScore = computePaletteBalanceScore(coreItems.length >= 2 ? coreItems : allEquipped, safeStyleKey);
  const distinctColors = getDistinctColorsSummary(coreItems.length > 0 ? coreItems : allEquipped);
  const hasColdRisk =
    avgTemp !== null &&
    avgTemp <= 5 &&
    !equippedSlots?.outer &&
    !equippedEntries.some((e) => classifyItemThermalTier(e.garment, { avgTemp, isRainy, isSnowy, isWindy }) === 1 && e.slotKey === 'outer');
  const hasEquippedOuter = equippedEntries.some(({ slotKey, garment }) => {
    if (slotKey === 'outer' || slotKey === 'outer_mid') return true;
    const cat = String(garment?.category || '').trim().toLowerCase();
    return cat === 'outer' || cat === 'outerwear';
  });
  const recOuterMissing =
    variant && typeof variant.outerMissing === 'boolean'
      ? variant.outerMissing
      : variantIdx === 0
        ? rec?.outerMissing === true
        : false;
  const isOuterMissing = recOuterMissing && !hasEquippedOuter;
  const hasHeatRisk =
    avgTemp !== null &&
    avgTemp >= 26 &&
    Boolean(equippedSlots?.outer) &&
    classifyItemThermalTier(equippedSlots.outer, { avgTemp, isRainy, isSnowy, isWindy }) >= 3;

  const styleGrammar = STYLE_GRAMMAR_SUMMARIES[safeStyleKey] || STYLE_GRAMMAR_SUMMARIES.business_casual;
  const aiSkippedReason = variant?.aiSkippedReason || rec?.aiSkippedReason || null;
  const directorItemNotes = aiSkippedReason
    ? null
    : variant?.directorItemNotes || (variantIdx === 0 ? rec?.directorItemNotes : null) || null;
  const tempRangeKo =
    avgTemp !== null
      ? tempMin !== null && tempMax !== null
        ? `${avgTemp}°C(${tempMin}°~${tempMax}°)`
        : `${avgTemp}°C`
      : '';
  const tempRangeEn =
    avgTemp !== null
      ? tempMin !== null && tempMax !== null
        ? `${avgTemp}°C (${tempMin}°–${tempMax}°)`
        : `${avgTemp}°C`
      : '';

  // Build overall summary (custom-edited real-time re-evaluation vs AI pick)
  let overallSummaryKo = '';
  let overallSummaryEn = '';

  if (isCustomEdited || isShowcase) {
    const colorLineKo =
      distinctColors.length >= 2
        ? `${distinctColors.slice(0, 3).join(' · ')} 중심으로 전체 톤 균형이 ${paletteScore >= 4 ? '안정적이에요.' : '무난하게 이어져요.'}`
        : '단일 톤 중심으로 차분하게 정리된 조합이에요.';
    const colorLineEn =
      distinctColors.length >= 2
        ? `The ${distinctColors.length}-tone palette stays ${paletteScore >= 4 ? 'well balanced' : 'cohesive'}.`
        : 'A quiet monochrome balance holds the look together.';
    if (isOuterMissing) {
      overallSummaryKo = `${MISSING_OUTER_RATIONALE_KO} ${colorLineKo}`;
      overallSummaryEn = `${MISSING_OUTER_RATIONALE_EN} ${colorLineEn}`;
    } else {
      const weatherAssessKo = hasColdRisk
        ? `현재 체감 ${tempRangeKo}에는 아우터 보온이 부족할 수 있어 겉옷을 더하면 더 든든해요.`
        : hasHeatRisk
          ? `오늘 기온 ${tempRangeKo}에는 아우터가 조금 더울 수 있어요.`
          : avgTemp !== null
            ? `${isShowcase ? '이 코디는' : '직접 바꾸신 조합도'} 오늘 체감 ${tempRangeKo} 날씨에 무리 없이 잘 맞아요.`
            : `${isShowcase ? '이 코디의' : '직접 바꾸신 조합의'} 컬러와 아이템 균형을 정리했어요.`;
      const weatherAssessEn = hasColdRisk
        ? `At ${tempRangeEn}, adding an outer layer will keep you warmer.`
        : hasHeatRisk
          ? `At ${tempRangeEn}, this outer layer may feel warm outdoors.`
          : avgTemp !== null
            ? `${isShowcase ? 'This outfit' : 'Your custom mix still'} fits today's ${tempRangeEn} weather comfortably.`
            : `Summarized the palette and piece balance for ${isShowcase ? 'this outfit' : 'your custom mix'}.`;
      overallSummaryKo = `${weatherAssessKo} ${colorLineKo}`;
      overallSummaryEn = `${weatherAssessEn} ${colorLineEn}`;
    }
  } else {
    const directorSummaryKo = aiSkippedReason
      ? ''
      : String(variant?.directorRationaleKo || (variantIdx === 0 ? rec?.directorRationaleKo : null) || '').trim();
    const directorSummaryEn = aiSkippedReason
      ? ''
      : String(variant?.directorRationaleEn || (variantIdx === 0 ? rec?.directorRationaleEn : null) || '').trim();
    const paletteLineKo =
      distinctColors.length >= 2
        ? `${distinctColors.slice(0, 3).join(' · ')} 컬러 조합으로 단조로움을 피했어요.`
        : '차분한 톤온톤 밸런스로 정리했어요.';

    if (isOuterMissing) {
      overallSummaryKo = directorSummaryKo
        ? `${prependMissingOuterNotice(directorSummaryKo, MISSING_OUTER_RATIONALE_KO)} ${styleGrammar.ko}`
        : `${MISSING_OUTER_RATIONALE_KO} ${styleGrammar.ko} ${paletteLineKo}`;
      overallSummaryEn = directorSummaryEn
        ? `${prependMissingOuterNotice(directorSummaryEn, MISSING_OUTER_RATIONALE_EN)} ${styleGrammar.en}`
        : `${MISSING_OUTER_RATIONALE_EN} ${styleGrammar.en}`;
    } else {
      const weatherLeadKo =
        avgTemp === null
          ? '날씨 정보가 확인되지 않아 실루엣과 컬러 균형 중심으로 정리한 조합이에요.'
          : isSnowy
            ? `눈·추위(${avgTemp}°C)에 대비해 보온이 확실한 아우터와 안정감 있는 슈즈를 최우선으로 맞췄어요.`
            : isRainy
              ? `강수 예보와 체감 ${tempRangeKo}에 맞춰 비 걱정 없는 실용 레이어드로 구성했어요.`
              : isWindy
                ? `바람이 부는 체감 ${avgTemp}°C 날씨에 방풍 레이어드를 중심으로 체온을 지키게 조합했어요.`
                : `오늘 체감 ${tempRangeKo} 기온에 가장 쾌적한 보온감으로 맞춘 조합이에요.`;
      const weatherLeadEn =
        avgTemp === null
          ? 'Built around silhouette and palette balance while live weather is unavailable.'
          : isSnowy
            ? `Prioritizes warm insulation and sturdy footwear for snowy ${avgTemp}°C conditions.`
            : isRainy
              ? `Built for rain and ${tempRangeEn} with weather-ready layers.`
              : isWindy
                ? `Centered on wind-shielding layers to stay comfortable at ${avgTemp}°C.`
                : `Tuned for comfortable layering across today's ${tempRangeEn} forecast.`;

      if (directorSummaryKo) {
        overallSummaryKo = `${directorSummaryKo} ${styleGrammar.ko}`;
      } else {
        overallSummaryKo = `${weatherLeadKo} ${styleGrammar.ko} ${paletteLineKo}`;
      }

      if (directorSummaryEn) {
        overallSummaryEn = `${directorSummaryEn} ${styleGrammar.en}`;
      } else {
        overallSummaryEn = `${weatherLeadEn} ${styleGrammar.en}`;
      }
    }
  }

  const highlights = [
    {
      key: 'weather',
      ko:
        avgTemp === null
          ? weather?.reading === 'pending'
            ? '날씨 불러오는 중'
            : '날씨를 읽지 못했어요'
          : hasColdRisk
            ? `${avgTemp}°C · 보온 보완 권장`
            : isOuterMissing
              ? `${avgTemp}°C · 겉옷 없음`
              : hasHeatRisk
                ? `${avgTemp}°C · 가벼운 착장 권장`
                : `체감 ${avgTemp}°C 적정`,
      en:
        avgTemp === null
          ? weather?.reading === 'pending'
            ? 'Loading weather'
            : 'Weather unavailable'
          : hasColdRisk
            ? `${avgTemp}°C · Add Warmth`
            : isOuterMissing
              ? `${avgTemp}°C · No coat`
              : hasHeatRisk
                ? `${avgTemp}°C · Runs Warm`
                : `${avgTemp}°C Weather Fit`,
    },
    {
      key: 'style',
      ko: preset.ko,
      en: preset.en,
    },
    {
      key: 'palette',
      ko: distinctColors.length >= 2 ? `${Math.min(distinctColors.length, 4)}톤 밸런스` : '톤온톤 밸런스',
      en: distinctColors.length >= 2 ? `${Math.min(distinctColors.length, 4)}-Tone Balance` : 'Tonal Balance',
    },
    {
      key: 'variant',
      ko: isCustomEdited ? `직접 편집 (${slotMeta.slotNumber}번 기반)` : `${slotMeta.slotNumber}번 · ${slotMeta.tagKo}`,
      en: isCustomEdited ? `Edited (from #${slotMeta.slotNumber})` : `#${slotMeta.slotNumber} · ${slotMeta.tagEn}`,
    },
  ];

  const itemReasons = equippedEntries.map(({ slotKey, garment }) => {
    const gid = Number(garment.id);
    const reasonSlotKey = resolveReasonSlotKey(slotKey, garment);
    const isUserPicked = Boolean(
      isCustomEdited &&
        originalVariantItemIds &&
        originalVariantItemIds.size > 0 &&
        !originalVariantItemIds.has(gid)
    );
    const rawDirNote =
      directorItemNotes && (directorItemNotes[String(gid)] || directorItemNotes[gid])
        ? directorItemNotes[String(gid)] || directorItemNotes[gid]
        : null;
    const { reasonKo, reasonEn } = buildItemSelectionReason({
      garment,
      slotKey: reasonSlotKey,
      weather,
      styleKey: safeStyleKey,
      allEquipped,
      isUserPicked,
      directorNote: rawDirNote,
    });
    const labels = SLOT_LABELS[reasonSlotKey] || { ko: slotKey.toUpperCase(), en: slotKey.toUpperCase() };
    return {
      slotKey,
      slotLabelKo: labels.ko,
      slotLabelEn: labels.en,
      garmentId: gid,
      name: String(garment.name || garment.name_en || ''),
      nameEn: englishGarmentName(garment),
      imageUrl: String(garment.cutout_url || garment.image_url || ''),
      colorName: String(garment.color_name || ''),
      colorHex: String(garment.color_hex || ''),
      brand: String(garment.brand || ''),
      isUserPicked,
      reasonKo,
      reasonEn,
    };
  });

  return {
    lookNumber: lookIdx + 1,
    slotNumber: slotMeta.slotNumber,
    slotTagKo: slotMeta.tagKo,
    slotTagEn: slotMeta.tagEn,
    styleKey: safeStyleKey,
    styleLabelKo: preset.ko,
    styleLabelEn: preset.en,
    title: outfitTitle || variant?.title || rec?.title || preset.title,
    isCustomEdited: Boolean(isCustomEdited),
    aiSkippedReason,
    overallSummaryKo,
    overallSummaryEn,
    highlights,
    itemReasons,
  };
}
