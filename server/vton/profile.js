// Avatar profile, style mode, weather mood and ISO angle normalization.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import { normalizeCanonicalAvatarGender } from '../../src/services/weatherPromptBuilder.ts';
import { normalizeHandedness } from '../../src/services/vtonQualityControl.ts';
import { classifyInBodyType } from '../../src/shared/inbodyBodyType.js';
import { normalizeTopTuckMode } from '../../src/shared/topTuckMode.js';
import {
  ALL_ISO_VIEW_ANGLES,
  DEFAULT_ISO_VIEW_ANGLE,
  DEFAULT_SCALES_BY_SHAPE,
  MAX_DATA_URL_BYTES,
  VALID_ARCHETYPES,
  VALID_BODY_SHAPES,
  VALID_CHEST_FORMS,
  VALID_EYE_SHAPES,
  VALID_FACIAL_HAIR,
  VALID_FRAME_PRESETS,
  VALID_HAIR_STYLES,
  VALID_HEAD_SHAPES,
  VALID_PERSONAL_COLORS,
  VALID_UNDERTONES,
} from './constants.js';
import {
  clampNumber,
  normalizeEnumToken,
  normalizeHexColor,
  roundToStep,
} from './utils.js';
import { decodeValidatedDataUrl } from './packshot.js';

export function normalizeVtonStyleMode(rawStyle) {
  const cleaned = String(rawStyle || '')
    .trim()
    .toLowerCase();
  if (
    cleaned === 'stylized_isometric' ||
    cleaned === 'stylized-isometric' ||
    cleaned === 'stylized' ||
    cleaned === 'isometric' ||
    cleaned === 'character'
  ) {
    return 'stylized_isometric';
  }
  return 'photorealistic';
}

const WEATHER_POSE_DIRECTIVES = Object.freeze({
  rain: {
    key: 'rainy',
    effectiveWeather: 'rain',
    description:
      'cool overcast rainy-day editorial softbox illumination (6200K) with fine rainwater droplets beaded atop the open umbrella canopy and a subtle damp water-repellent sheen on outerwear shoulders',
    poseBlock: [
      'RAINY DAY POSE (MANDATORY WIDE-OPEN UMBRELLA OVERHEAD): The upright 7.5-head adult model MUST hold a WIDE-OPEN full-canopy umbrella high above their head with one hand, tilting the open umbrella canopy slightly backward (~15 degrees) so the model’s entire face, locked haircut length, and full-body 7.5-head outfit remain 100% unobstructed, brightly illuminated, and clearly visible. Maintain >=14% headroom clearance above the top dome/tip of the open umbrella so the open umbrella is NEVER cropped.',
      'RAIN PHYSICAL TRACE: Render realistic fine glistening rainwater droplets beaded across the top surface of the open umbrella canopy and a subtle water-repellent damp sheen on outerwear shoulders and sleeves while keeping the locked haircut neat.',
      'STRICT RAIN NEGATIVE: NEVER hold a closed umbrella, NEVER hold a folded or rolled-up umbrella, NEVER use an umbrella as a walking cane/stick pointing downward, NEVER shrink into a short-legged chibi figure, NEVER shadow/obscure the face, and NEVER draw falling rain streaks in the #94A3B8 background.',
    ].join('\n'),
  },
  coldwave: {
    key: 'cold',
    effectiveWeather: 'coldwave',
    description:
      'crisp sub-zero (-10°C) winter key lighting (6500K) with natural cold-flushed cheeks/nose tip and visible white snow crystals and icy frost accumulated on winter hat/beanie and coat shoulders',
    poseBlock: [
      'BITING SUB-ZERO COLDWAVE POSE (-10°C FREEZING ARCTIC WIND): Render an upright, poised 7.5-head adult winter stance — spine tall, neck elongated, and legs full-length with elbows drawn neatly close to the torso and hands tucked into coat pockets or clasping the coat lapels/muffler snugly close to the chest for warmth (strictly preserve full 7.5-head adult stature — NEVER hunch, crouch, or compress into a stocky chibi figure).',
      'COLDWAVE SNOW & FROST TRACE (MANDATORY ON HAT & SHOULDERS): Render distinct white snow crystals and fine icy frost visibly accumulated on the crown/cuff/brim of the beanie or winter hat, along the upper folds of the scarf/muffler, and across both coat/puffer shoulders ("snow crystals and frost accumulated on beanie and shoulders"), plus a subtle natural cold-flushed rosiness on the cheeks and tip of the nose.',
      'STRICT COLDWAVE NEGATIVE: NEVER hunch shoulders up to the ears or compress into a stocky/chubby chibi silhouette, NEVER generate a warm relaxed indoor studio pose, NEVER leave the winter hat/beanie or coat shoulders completely clean and free of snow crystals/frost, and NEVER draw flying blizzard streaks across the #94A3B8 background.',
    ].join('\n'),
  },
  snow: {
    key: 'snowy',
    effectiveWeather: 'snow',
    description:
      'soft 6000K winter snowfall daylight with fluffy white snow visibly settled atop the hat/hair crown and upper coat shoulders',
    poseBlock: [
      'WINTER SNOWFALL POSE: Upright 7.5-head adult cozy winter lookbook full-body stance (one hand relaxed in coat pocket or lightly near scarf) with calm winter expression.',
      'SNOW PHYSICAL TRACE (MANDATORY ON HAT & SHOULDERS): Render soft, fluffy white snow visibly settled and accumulated atop the hat/beanie/hair crown and across the upper coat shoulders ("fluffy white snow settled on hat/hair and coat shoulders").',
      'STRICT SNOW NEGATIVE: NEVER draw airborne snowflakes or snow streaks in the #94A3B8 background air.',
    ].join('\n'),
  },
  wind: {
    key: 'windy',
    effectiveWeather: 'wind',
    description:
      'crisp directional daylight studio key light with dynamic lateral wind physics across outer hems and scarf ends while preserving locked short hair length',
    poseBlock: [
      'STRONG WINDY GALE POSE: Upright 7.5-head adult wind-bracing editorial full-body stance — one hand lightly steadying the hat brim or coat lapel while maintaining tall, poised adult balance against a brisk lateral gust.',
      'WIND PHYSICAL TRACE: Render realistic lateral wind physics across the coat hem, lapels, trousers, and muffler/scarf ends sweeping consistently to one side, with only subtle crown movement strictly within the character’s locked haircut length (keep short ear-length haircuts strictly above the shirt collar — NEVER grow shoulder-length or long billowing hair locks).',
      'STRICT WIND NEGATIVE: NEVER lengthen short hair into shoulder-length or flowing locks, NEVER obscure the face with hair, NEVER shorten 7.5-head leg proportions, and NEVER draw dust clouds or flying debris on the #94A3B8 background.',
    ].join('\n'),
  },
  heatwave: {
    key: 'heatwave',
    effectiveWeather: 'heatwave',
    description:
      'bright crisp high-summer sunlit highlights (5200K) with vibrant warm skin luminosity and airy summer fabric clarity',
    poseBlock: [
      'MIDSUMMER HEATWAVE POSE: Breezy, upright 7.5-head adult high-summer lookbook full-body stance (lightly shading the brow from bright overhead sunlight or relaxed airy summer posture).',
      'HEATWAVE PHYSICAL TRACE: Bright crisp sunlit highlights (5200K) along hair and shoulders with crisp breathable summer fabric texture.',
      'STRICT HEATWAVE NEGATIVE: NEVER draw lens flare circles or sun orbs on the #94A3B8 background.',
    ].join('\n'),
  },
  cloudy: {
    key: 'cloudy',
    effectiveWeather: 'cloudy',
    description:
      'soft diffused overcast 5800K illumination with gentle wrap-around tonal transitions',
    poseBlock: [
      'OVERCAST CLOUDY POSE: Calm, upright 7.5-head adult editorial lookbook full-body stance with natural relaxed posture under soft 5800K diffused overcast illumination.',
      'STRICT CLOUDY NEGATIVE: NEVER draw fog or clouds on the #94A3B8 background.',
    ].join('\n'),
  },
  clear: {
    key: 'clear',
    effectiveWeather: 'clear',
    description:
      'crisp balanced 5400K studio daylight illumination showcasing true-to-life garment color, matte fabric weave, and locked avatar skin shading',
    poseBlock: [
      'CLEAR DAYLIGHT POSE: Confident, upright 7.5-head adult full-body studio stance under balanced 5400K daylight while strictly preserving the locked avatar art style and haircut silhouette.',
      'STRICT CLEAR NEGATIVE: NEVER drift into photorealistic catalog-photo skin/faces in stylized character mode, NEVER shrink into chibi proportions, and NEVER draw cast floor shadows or cyclorama gradients on the #94A3B8 background.',
    ].join('\n'),
  },
});

export function normalizeWeatherMood(rawWeather) {
  if (!rawWeather) {
    return WEATHER_POSE_DIRECTIVES.clear;
  }
  if (typeof rawWeather === 'string') {
    const token = rawWeather.trim().toLowerCase();
    if (token.includes('rain') || token.includes('비')) return WEATHER_POSE_DIRECTIVES.rain;
    if (token.includes('cold') || token.includes('freeze') || token.includes('한파')) {
      return WEATHER_POSE_DIRECTIVES.coldwave;
    }
    if (token.includes('snow') || token.includes('눈')) return WEATHER_POSE_DIRECTIVES.snow;
    if (token.includes('wind') || token.includes('강풍') || token.includes('바람')) {
      return WEATHER_POSE_DIRECTIVES.wind;
    }
    if (token.includes('heat') || token.includes('hot') || token.includes('폭염')) {
      return WEATHER_POSE_DIRECTIVES.heatwave;
    }
    if (token.includes('cloud') || token.includes('overcast') || token.includes('흐림')) {
      return WEATHER_POSE_DIRECTIVES.cloudy;
    }
    return WEATHER_POSE_DIRECTIVES.clear;
  }

  if (typeof rawWeather === 'object') {
    const scenario = String(
      rawWeather.mode || rawWeather.scenarioKey || rawWeather.condition || rawWeather.mood || ''
    ).toLowerCase();
    const minTemp = Number(rawWeather.tempMin ?? rawWeather.temperatureMin ?? NaN);
    const maxTemp = Number(rawWeather.tempMax ?? rawWeather.temperatureMax ?? rawWeather.temp ?? NaN);
    const directTemp = Number(rawWeather.temperature ?? rawWeather.avgTemp ?? NaN);
    const feelsLike = Number(rawWeather.feelsLike ?? NaN);
    const code = Number(rawWeather.weatherCode ?? rawWeather.code ?? NaN);

    if (scenario === 'coldwave' || scenario === 'winter_cold' || scenario.includes('한파') || scenario.includes('강추위')) {
      return WEATHER_POSE_DIRECTIVES.coldwave;
    }
    if (scenario === 'heatwave' || scenario === 'summer_heatwave' || scenario.includes('폭염')) {
      return WEATHER_POSE_DIRECTIVES.heatwave;
    }
    if (
      rawWeather.isSnowy ||
      rawWeather.isSnowing ||
      scenario === 'snow' ||
      scenario === 'snowy_winter' ||
      scenario.includes('눈') ||
      (Number.isFinite(code) && ((code >= 71 && code <= 77) || code === 85 || code === 86))
    ) {
      return WEATHER_POSE_DIRECTIVES.snow;
    }
    if (
      rawWeather.isRainy ||
      rawWeather.isRaining ||
      scenario.includes('rain') ||
      scenario.includes('비') ||
      (Number.isFinite(code) && ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95))
    ) {
      return WEATHER_POSE_DIRECTIVES.rain;
    }

    // Realtime sub-zero / heatwave temperature escalation
    if (
      (Number.isFinite(minTemp) && minTemp <= -5) ||
      (Number.isFinite(directTemp) && directTemp <= -5) ||
      (Number.isFinite(feelsLike) && feelsLike <= -10) ||
      (Number.isFinite(maxTemp) && maxTemp <= 0)
    ) {
      return WEATHER_POSE_DIRECTIVES.coldwave;
    }
    if (
      (Number.isFinite(maxTemp) && maxTemp >= 31) ||
      (Number.isFinite(directTemp) && directTemp >= 31) ||
      (Number.isFinite(feelsLike) && feelsLike >= 33)
    ) {
      return WEATHER_POSE_DIRECTIVES.heatwave;
    }

    if (
      rawWeather.isWindy ||
      Number(rawWeather.windSpeed) >= 25 ||
      scenario.includes('wind') ||
      scenario.includes('강풍') ||
      scenario.includes('바람')
    ) {
      return WEATHER_POSE_DIRECTIVES.wind;
    }
    if (
      code === 3 ||
      code === 45 ||
      code === 48 ||
      scenario.includes('cloud') ||
      scenario.includes('overcast') ||
      scenario.includes('흐림') ||
      scenario.includes('안개')
    ) {
      return WEATHER_POSE_DIRECTIVES.cloudy;
    }
  }

  return WEATHER_POSE_DIRECTIVES.clear;
}

/**
 * Normalizes any numeric angle in degrees to one of the 8 canonical angles
 * (`45, 0, -45, -90, -135, 180, 135, 90`), defaulting to `45`.
 */
export function normalizeIsoViewAngleDeg(rawAngle, fallback = DEFAULT_ISO_VIEW_ANGLE) {
  if (rawAngle === null || rawAngle === undefined || rawAngle === '') {
    return fallback;
  }
  const num = Number(rawAngle);
  if (!Number.isFinite(num)) return fallback;
  let wrapped = ((num + 180) % 360 + 360) % 360 - 180;
  let snapped = Math.round(wrapped / 45) * 45;
  if (snapped === -180) snapped = 180;
  if (Object.is(snapped, -0)) snapped = 0;
  return ALL_ISO_VIEW_ANGLES.includes(snapped) ? snapped : fallback;
}

function estimateMstFromHex(hexColor, personalColor = 'autumn_warm') {
  const hex = normalizeHexColor(hexColor, '#DFBA9B');
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  let mstLevel = 5;
  if (lum >= 0.83) mstLevel = 1;
  else if (lum >= 0.76) mstLevel = 2;
  else if (lum >= 0.68) mstLevel = 3;
  else if (lum >= 0.6) mstLevel = 4;
  else if (lum >= 0.51) mstLevel = 5;
  else if (lum >= 0.41) mstLevel = 6;
  else if (lum >= 0.31) mstLevel = 7;
  else if (lum >= 0.22) mstLevel = 8;
  else if (lum >= 0.14) mstLevel = 9;
  else mstLevel = 10;

  let mstUndertone = 'neutral';
  if (g > r * 0.91 && b < g * 0.84) {
    mstUndertone = 'olive';
  } else if (r - b > 0.19) {
    mstUndertone = 'warm';
  } else if (r - b < 0.11 || personalColor.endsWith('_cool')) {
    mstUndertone = 'cool';
  }
  return { mstLevel, mstUndertone, lum };
}

function normalizePersonalColor(rawPc) {
  const key = String(rawPc || '')
    .trim()
    .toLowerCase();
  if (VALID_PERSONAL_COLORS.has(key)) return key;
  if (key.startsWith('spring')) return 'spring_warm';
  if (key.startsWith('summer')) return 'summer_cool';
  if (key.startsWith('autumn') || key.startsWith('fall')) return 'autumn_warm';
  if (key.startsWith('winter')) return 'winter_cool';
  return 'autumn_warm';
}

function normalizeBodyShape(rawShape, bmi = 21.6) {
  const key = String(rawShape || '')
    .trim()
    .toLowerCase();
  if (VALID_BODY_SHAPES.has(key)) return key;
  if (key === 'slender' || key === 'ectomorph' || key === 'petite') return 'slim';
  if (key === 'athletic' || key === 'mesomorph') return 'muscular';
  if (key === 'inverted_triangle' || key === 'top_heavy') return 'upper_developed';
  if (key === 'pear' || key === 'bottom_heavy' || key === 'plus_size') return 'lower_developed';
  if (bmi < 18.8) return 'slim';
  return 'standard_balanced';
}

/**
 * Normalizes physical proportion, inclusive MST complexion, coupled soft-tissue, and camera angle
 * in an anti-bias, parametric AvatarSpec-aware manner.
 */
export function normalizeVtonProfile(
  rawProfile = {},
  fallbackPortraitDataUrl = null,
  extraOptions = {}
) {
  const src = rawProfile && typeof rawProfile === 'object' ? rawProfile : {};
  const morph = src.morph && typeof src.morph === 'object' ? src.morph : {};
  const rawAvatarSpec =
    extraOptions?.avatarSpec && typeof extraOptions.avatarSpec === 'object'
      ? extraOptions.avatarSpec
      : src.avatarSpec && typeof src.avatarSpec === 'object'
        ? src.avatarSpec
        : {};
  const anthro =
    rawAvatarSpec.anthropometrics && typeof rawAvatarSpec.anthropometrics === 'object'
      ? rawAvatarSpec.anthropometrics
      : {};
  const soft =
    rawAvatarSpec.coupledSoftTissue && typeof rawAvatarSpec.coupledSoftTissue === 'object'
      ? rawAvatarSpec.coupledSoftTissue
      : {};
  const app =
    rawAvatarSpec.appearance && typeof rawAvatarSpec.appearance === 'object'
      ? rawAvatarSpec.appearance
      : {};

  const skinToneHex = normalizeHexColor(
    src.skinToneHex ?? src.skin_tone_hex ?? app.skinToneHex,
    '#DFBA9B'
  );
  const personalColor = normalizePersonalColor(
    src.personalColor ?? src.personal_color ?? app.personalColor
  );
  const estimatedMst = estimateMstFromHex(skinToneHex, personalColor);
  const mstLevel = Math.round(clampNumber(app.mstLevel, 1, 10, estimatedMst.mstLevel));
  const mstUndertone = normalizeEnumToken(
    app.mstUndertone,
    VALID_UNDERTONES,
    estimatedMst.mstUndertone
  );

  const heightCm = roundToStep(
    clampNumber(src.heightCm ?? src.height_cm ?? anthro.heightCm, 100, 230, 172),
    0.5
  );
  const weightKg = roundToStep(
    clampNumber(src.weightKg ?? src.weight_kg ?? anthro.weightKg, 35, 160, 64),
    0.5
  );
  const bmi = roundToStep(weightKg / (heightCm / 100) ** 2, 0.1);
  const rawBodyFat = src.bodyFatPct ?? src.body_fat_pct ?? anthro.bodyFatPct;
  const bodyFatPct =
    rawBodyFat !== null && rawBodyFat !== undefined && rawBodyFat !== '' && Number.isFinite(Number(rawBodyFat))
      ? roundToStep(clampNumber(rawBodyFat, 4, 55, 18), 0.1)
      : null;
  const rawInbodyKey = src.inbodyType ?? src.inbody_type ?? null;
  const bodyShape = normalizeBodyShape(
    src.bodyShape ?? src.body_shape ?? rawAvatarSpec.archetypePreset,
    bmi
  );
  const framePreset = normalizeEnumToken(
    rawAvatarSpec.framePreset,
    VALID_FRAME_PRESETS,
    'androgynous'
  );
  const gender = normalizeCanonicalAvatarGender(
    src.gender ?? extraOptions?.gender,
    framePreset
  );
  const inbodyProfile =
    bodyFatPct !== null || rawInbodyKey
      ? classifyInBodyType({
          gender,
          heightCm,
          weightKg,
          bodyFatPct,
          explicitInBodyKey: rawInbodyKey,
        })
      : null;
  const shapeDefaults =
    inbodyProfile?.morphScales ||
    DEFAULT_SCALES_BY_SHAPE[bodyShape] ||
    DEFAULT_SCALES_BY_SHAPE.standard_balanced;
  const archetypePreset = normalizeEnumToken(
    rawAvatarSpec.archetypePreset,
    VALID_ARCHETYPES,
    inbodyProfile?.archetypePreset ||
      (bmi >= 30 ? 'plus_size' : bodyShape === 'muscular' ? 'athletic' : 'rectangle')
  );
  const dominantHand = normalizeHandedness(
    extraOptions?.dominantHand ??
      src.handedness ??
      rawAvatarSpec.dominantHand ??
      src.dominantHand ??
      'right',
    'right'
  );
  const chestForm = normalizeEnumToken(
    anthro.chestForm,
    VALID_CHEST_FORMS,
    framePreset === 'feminine' || gender === 'female'
      ? 'contoured'
      : framePreset === 'masculine' || gender === 'male'
        ? 'pectoral'
        : 'flat'
  );

  const shoulderScale = roundToStep(
    clampNumber(
      src.shoulderScale ??
        src.shoulder_scale ??
        morph.shoulderWidthScale ??
        morph.shoulderScale ??
        anthro.shoulderScale,
      0.75,
      1.35,
      shapeDefaults.shoulderScale
    ),
    0.01
  );
  const waistScale = roundToStep(
    clampNumber(
      src.waistScale ??
        src.waist_scale ??
        morph.waistWidthScale ??
        morph.waistScale ??
        anthro.waistScale,
      0.7,
      1.35,
      shapeDefaults.waistScale
    ),
    0.01
  );
  const hipScale = roundToStep(
    clampNumber(
      src.hipScale ??
        src.hip_scale ??
        morph.hipWidthScale ??
        morph.hipScale ??
        anthro.hipScale,
      0.8,
      1.38,
      shapeDefaults.hipScale
    ),
    0.01
  );
  const chestScale = roundToStep(clampNumber(anthro.chestScale, 0.75, 1.4, 1), 0.01);
  const abdomenScale = roundToStep(clampNumber(anthro.abdomenScale, 0.75, 1.45, 1), 0.01);
  const gluteScale = roundToStep(clampNumber(anthro.gluteScale, 0.75, 1.4, 1), 0.01);
  const armMassScale = roundToStep(clampNumber(anthro.armMassScale, 0.75, 1.45, 1), 0.01);
  const legMassScale = roundToStep(clampNumber(anthro.legMassScale, 0.75, 1.45, 1), 0.01);
  const legLengthScale = roundToStep(clampNumber(anthro.legLengthScale, 0.88, 1.12, 1), 0.01);
  const muscleDefinition = roundToStep(clampNumber(anthro.muscleDefinition, 0, 1, 0.3), 0.01);

  const autoCoupleWithBmi =
    typeof soft.autoCoupleWithBmi === 'boolean' ? soft.autoCoupleWithBmi : true;
  const faceSoftnessBias = roundToStep(clampNumber(soft.faceSoftnessBias, -0.5, 0.8, 0), 0.01);
  const neckThicknessBias = roundToStep(clampNumber(soft.neckThicknessBias, -0.4, 0.6, 0), 0.01);
  const torsoSoftnessBias = roundToStep(clampNumber(soft.torsoSoftnessBias, -0.5, 0.8, 0), 0.01);
  const limbSoftnessBias = roundToStep(clampNumber(soft.limbSoftnessBias, -0.5, 0.8, 0), 0.01);
  const extremityPlumpnessBias = roundToStep(
    clampNumber(soft.extremityPlumpnessBias, -0.4, 0.7, 0),
    0.01
  );

  const headShape = normalizeEnumToken(app.headShape, VALID_HEAD_SHAPES, 'oval');
  const eyeShape = normalizeEnumToken(app.eyeShape, VALID_EYE_SHAPES, 'almond');
  const eyeSizeScale = roundToStep(clampNumber(app.eyeSizeScale, 0.8, 1.25, 1), 0.01);
  const noseWidthScale = roundToStep(clampNumber(app.noseWidthScale, 0.8, 1.3, 1), 0.01);
  const lipFullnessScale = roundToStep(clampNumber(app.lipFullnessScale, 0.8, 1.35, 1), 0.01);
  const browStrength = roundToStep(clampNumber(app.browStrength, 0.6, 1.4, 1), 0.01);
  const hairStyle = normalizeEnumToken(app.hairStyle, VALID_HAIR_STYLES, 'soft_wavy');
  const hairColorHex = normalizeHexColor(app.hairColorHex, '#2B211B');
  const facialHair = normalizeEnumToken(app.facialHair, VALID_FACIAL_HAIR, 'none');

  const viewAngleDeg = normalizeIsoViewAngleDeg(
    extraOptions?.viewAngleDeg ?? src.viewAngleDeg,
    DEFAULT_ISO_VIEW_ANGLE
  );
  const styleMode = normalizeVtonStyleMode(
    extraOptions?.styleMode ?? src.styleMode ?? src.vtonStyle ?? src.stylePreset
  );
  const weatherMood = normalizeWeatherMood(
    extraOptions?.weather ?? extraOptions?.weatherMood ?? src.weather ?? src.weatherMood
  );
  const turnaroundSheet = Boolean(
    extraOptions?.turnaroundSheet ?? src.turnaroundSheet ?? false
  );
  const rawAvatarHash = String(
    extraOptions?.avatarConfigHash ?? src.avatarConfigHash ?? ''
  )
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);

  const rawPortrait =
    src.portraitDataUrl ??
    src.faceDataUrl ??
    src.avatarFaceDataUrl ??
    app.facePhotoUrl ??
    fallbackPortraitDataUrl ??
    null;
  const portraitPart = rawPortrait
    ? decodeValidatedDataUrl(rawPortrait, MAX_DATA_URL_BYTES)
    : null;
  const rawCharacterAnchor =
    !portraitPart && styleMode === 'stylized_isometric'
      ? (src.characterAnchorDataUrl ?? extraOptions?.characterAnchorDataUrl ?? null)
      : null;
  const characterAnchorPart = rawCharacterAnchor
    ? decodeValidatedDataUrl(rawCharacterAnchor, 256 * 1024)
    : null;
  const rawMasterAnchor =
    !turnaroundSheet && viewAngleDeg !== 0
      ? (extraOptions?.masterAnchorDataUrl ?? src.masterAnchorDataUrl ?? null)
      : null;
  const masterAnchorPart = rawMasterAnchor
    ? decodeValidatedDataUrl(rawMasterAnchor, MAX_DATA_URL_BYTES)
    : null;
  const rawSecondaryAnchor =
    !turnaroundSheet && viewAngleDeg !== 0
      ? (extraOptions?.secondaryAnchorDataUrl ?? src.secondaryAnchorDataUrl ?? null)
      : null;
  const secondaryAnchorPart = rawSecondaryAnchor
    ? decodeValidatedDataUrl(rawSecondaryAnchor, MAX_DATA_URL_BYTES)
    : null;
  const rawSecondaryAngle = Number(
    extraOptions?.secondaryAnchorAngleDeg ?? src.secondaryAnchorAngleDeg ?? NaN
  );
  const secondaryAnchorAngleDeg =
    secondaryAnchorPart && Number.isFinite(rawSecondaryAngle)
      ? ((Math.round(rawSecondaryAngle) % 360) + 360) % 360
      : null;

  const rawTurnaroundLayout = String(
    extraOptions?.turnaroundLayout ?? src.turnaroundLayout ?? ''
  ).trim();
  const turnaroundLayout = turnaroundSheet
    ? rawTurnaroundLayout === 'turnaround_3x2'
      ? 'turnaround_3x2'
      : 'turnaround_4x2'
    : 'single';

  const saggingFit = Boolean(extraOptions?.saggingFit ?? src.saggingFit ?? false);
  const topTuckMode = normalizeTopTuckMode(
    extraOptions?.topTuckMode ?? src.topTuckMode ?? 'auto'
  );

  return {
    viewAngleDeg,
    styleMode,
    weatherMood,
    turnaroundSheet,
    turnaroundLayout,
    saggingFit,
    topTuckMode,
    avatarConfigHash: rawAvatarHash || null,
    gender,
    framePreset,
    archetypePreset,
    dominantHand,
    chestForm,
    mstLevel,
    mstUndertone,
    skinToneHex,
    personalColor,
    heightCm,
    weightKg,
    bmi,
    bodyFatPct,
    inbodyType: inbodyProfile?.key || null,
    inbodyProfile,
    bodyShape,
    shoulderScale,
    chestScale,
    waistScale,
    abdomenScale,
    hipScale,
    gluteScale,
    armMassScale,
    legMassScale,
    legLengthScale,
    muscleDefinition,
    autoCoupleWithBmi,
    faceSoftnessBias,
    neckThicknessBias,
    torsoSoftnessBias,
    limbSoftnessBias,
    extremityPlumpnessBias,
    headShape,
    eyeShape,
    eyeSizeScale,
    noseWidthScale,
    lipFullnessScale,
    browStrength,
    hairStyle,
    hairColorHex,
    facialHair,
    portraitPart: portraitPart
      ? {
          mimeType: portraitPart.mimeType,
          base64Data: portraitPart.base64Data,
        }
      : null,
    portraitHash: portraitPart ? portraitPart.sha256.slice(0, 32) : null,
    characterAnchorPart: characterAnchorPart
      ? {
          mimeType: characterAnchorPart.mimeType,
          base64Data: characterAnchorPart.base64Data,
        }
      : null,
    masterAnchorPart: masterAnchorPart
      ? {
          mimeType: masterAnchorPart.mimeType,
          base64Data: masterAnchorPart.base64Data,
        }
      : null,
    masterAnchorHash: masterAnchorPart ? masterAnchorPart.sha256.slice(0, 32) : null,
    secondaryAnchorPart: secondaryAnchorPart
      ? {
          mimeType: secondaryAnchorPart.mimeType,
          base64Data: secondaryAnchorPart.base64Data,
        }
      : null,
    secondaryAnchorAngleDeg,
    qcCorrectionHint: (() => {
      const rawHint =
        typeof extraOptions?.qcCorrectionHint === 'string' && extraOptions.qcCorrectionHint.trim()
          ? extraOptions.qcCorrectionHint
          : typeof src?.qcCorrectionHint === 'string' && src.qcCorrectionHint.trim()
            ? src.qcCorrectionHint
            : '';
      return rawHint ? rawHint.trim().slice(0, 600) : '';
    })(),
  };
}

// Internal to the VTON modules (not re-exported by server/vtonService.js).
export {
  WEATHER_POSE_DIRECTIVES,
};
