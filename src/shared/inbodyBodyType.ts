/**
 * InBody 2D Body Type Matrix (BMI × Body Fat %) — Shared Client & Server Module.
 *
 * Implements the canonical InBody Body Type chart geometry:
 *   Y-axis: BMI (kg/m²) — thresholds 18.5, 21.5, 25.0
 *   X-axis: Body Fat %  — Male (10.0 / 15.0 / 20.0%), Female (18.0 / 23.0 / 28.0%)
 *
 * Consumed by:
 *   - Onboarding 2.0 Photo AI Pre-Analysis & Interactive InBody Matrix UI
 *   - Body Anthropometrics & 3D Parametric Avatar morphing
 *   - AI VTON / Character Identity prompt generation
 */

export type InBodyTypeKey =
  | 'athlete'
  | 'muscular'
  | 'muscular_slim'
  | 'slim'
  | 'lean'
  | 'slightly_lean'
  | 'balanced'
  | 'chubby'
  | 'skinny_fat'
  | 'obese';

export type InBodyCellId =
  | 'athlete'
  | 'chubby_top'
  | 'obese'
  | 'muscular'
  | 'balanced'
  | 'chubby_right'
  | 'muscular_slim'
  | 'slim'
  | 'skinny_fat'
  | 'lean'
  | 'slightly_lean';

export const INBODY_TYPE_KEYS = Object.freeze([
  'athlete',
  'muscular',
  'muscular_slim',
  'slim',
  'lean',
  'slightly_lean',
  'balanced',
  'chubby',
  'skinny_fat',
  'obese',
]);

/**
 * Rich metadata, 3D/anthropometric mapping, and AI character generation prompt guidance
 * for every InBody Body Type.
 */
export const INBODY_TYPE_META = Object.freeze({
  athlete: {
    key: 'athlete',
    labelKo: '운동선수',
    labelEn: 'Athlete',
    summaryKo: '근육량이 매우 높고 체지방이 낮은 탄탄한 역삼각형 실루엣',
    summaryEn: 'High lean muscle mass, low body fat, broad athletic V-taper silhouette',
    canonicalBodyShape: 'muscular_athletic',
    parametricBodyShape: 'muscular',
    archetypePreset: 'athletic',
    morphScales: {
      shoulderScale: 1.18,
      chestScale: 1.15,
      waistScale: 0.91,
      abdomenScale: 0.88,
      hipScale: 1.03,
      armMassScale: 1.18,
      legMassScale: 1.15,
    },
    vtonPromptDescriptor:
      'InBody Athlete build (운동선수): high lean muscle density, broad structured shoulders, firm muscular chest and limbs, low body fat, pronounced athletic V-taper waist',
  },
  muscular: {
    key: 'muscular',
    labelKo: '근육형',
    labelEn: 'Muscular',
    summaryKo: '표준~상위 체중 대비 체지방이 낮고 어깨와 상체가 탄탄한 실루엣',
    summaryEn: 'Toned athletic upper frame with defined shoulders and low body fat',
    canonicalBodyShape: 'muscular_athletic',
    parametricBodyShape: 'muscular',
    archetypePreset: 'athletic',
    morphScales: {
      shoulderScale: 1.13,
      chestScale: 1.11,
      waistScale: 0.93,
      abdomenScale: 0.91,
      hipScale: 1.01,
      armMassScale: 1.12,
      legMassScale: 1.09,
    },
    vtonPromptDescriptor:
      'InBody Muscular build (근육형): toned athletic shoulders and chest, firm defined limbs, low body fat, clean tapered waist',
  },
  muscular_slim: {
    key: 'muscular_slim',
    labelKo: '근육형 날씬',
    labelEn: 'Lean Athletic',
    summaryKo: '체지방이 매우 낮고 잔근육과 슬림한 허리선이 또렷한 러너 실루엣',
    summaryEn: 'Wiry, low-body-fat lean runner physique with crisp slim lines',
    canonicalBodyShape: 'muscular_athletic',
    parametricBodyShape: 'muscular',
    archetypePreset: 'athletic',
    morphScales: {
      shoulderScale: 1.04,
      chestScale: 1.01,
      waistScale: 0.86,
      abdomenScale: 0.85,
      hipScale: 0.94,
      armMassScale: 0.99,
      legMassScale: 0.98,
    },
    vtonPromptDescriptor:
      'InBody Lean-Athletic build (근육형 날씬): wiry defined runner physique, very low body fat, crisp shoulder line, taut narrow waist and trim limbs',
  },
  slim: {
    key: 'slim',
    labelKo: '날씬',
    labelEn: 'Slim',
    summaryKo: '군살 없이 가볍고 깔끔하게 떨어지는 슬림 스탠다드 실루엣',
    summaryEn: 'Slender, trim fashion-editorial proportions with clean straight drape',
    canonicalBodyShape: 'ectomorph_thin',
    parametricBodyShape: 'slim',
    archetypePreset: 'petite',
    morphScales: {
      shoulderScale: 0.95,
      chestScale: 0.93,
      waistScale: 0.88,
      abdomenScale: 0.88,
      hipScale: 0.93,
      armMassScale: 0.91,
      legMassScale: 0.92,
    },
    vtonPromptDescriptor:
      'InBody Slim build (날씬): slender vertical frame, trim waist, light graceful limb volume with clean tailored drape',
  },
  lean: {
    key: 'lean',
    labelKo: '마름',
    labelEn: 'Very Lean',
    summaryKo: '골격과 팔다리가 가늘고 체지방이 매우 낮은 초슬림 실루엣',
    summaryEn: 'Ultra-slender ectomorph frame with narrow shoulders and minimal volume',
    canonicalBodyShape: 'ectomorph_thin',
    parametricBodyShape: 'slim',
    archetypePreset: 'petite',
    morphScales: {
      shoulderScale: 0.89,
      chestScale: 0.86,
      waistScale: 0.82,
      abdomenScale: 0.81,
      hipScale: 0.87,
      armMassScale: 0.83,
      legMassScale: 0.84,
    },
    vtonPromptDescriptor:
      'InBody Very-Lean build (마름): ultra-slender ectomorph stature, narrow shoulders, very low body fat, delicate slim arms and legs',
  },
  slightly_lean: {
    key: 'slightly_lean',
    labelKo: '약간 마름',
    labelEn: 'Slightly Lean',
    summaryKo: '체중은 가벼운 편이며 자연스럽고 가느다란 슬림 라인',
    summaryEn: 'Light slender stature with soft narrow waist and relaxed slim line',
    canonicalBodyShape: 'ectomorph_thin',
    parametricBodyShape: 'slim',
    archetypePreset: 'petite',
    morphScales: {
      shoulderScale: 0.92,
      chestScale: 0.90,
      waistScale: 0.87,
      abdomenScale: 0.88,
      hipScale: 0.91,
      armMassScale: 0.87,
      legMassScale: 0.88,
    },
    vtonPromptDescriptor:
      'InBody Slightly-Lean build (약간 마름): light slim adult frame, narrow collar and waist, relaxed slender limbs',
  },
  balanced: {
    key: 'balanced',
    labelKo: '적정',
    labelEn: 'Balanced',
    summaryKo: 'BMI와 체지방률이 모두 표준 범위에 있는 가장 균형 잡힌 실루엣',
    summaryEn: 'Harmonious standard proportions across shoulders, torso, and hips',
    canonicalBodyShape: 'standard_balanced',
    parametricBodyShape: 'standard_balanced',
    archetypePreset: 'rectangle',
    morphScales: {
      shoulderScale: 1.0,
      chestScale: 1.0,
      waistScale: 1.0,
      abdomenScale: 1.0,
      hipScale: 1.0,
      armMassScale: 1.0,
      legMassScale: 1.0,
    },
    vtonPromptDescriptor:
      'InBody Balanced Standard build (적정): natural harmonious adult proportions across shoulders, chest, waist, and hips with classic tailoring balance',
  },
  chubby: {
    key: 'chubby',
    labelKo: '통통',
    labelEn: 'Soft Full',
    summaryKo: '상·하체 전반에 부드럽고 여유 있는 볼륨감이 느껴지는 실루엣',
    summaryEn: 'Sturdy soft-full silhouette with fuller torso, chest, and limb presence',
    canonicalBodyShape: 'plus_curvy',
    parametricBodyShape: 'lower_developed',
    archetypePreset: 'plus_size',
    morphScales: {
      shoulderScale: 1.07,
      chestScale: 1.12,
      waistScale: 1.14,
      abdomenScale: 1.16,
      hipScale: 1.11,
      armMassScale: 1.10,
      legMassScale: 1.09,
    },
    vtonPromptDescriptor:
      'InBody Soft-Full build (통통): fuller sturdy torso, soft rounded chest/waist/hip contours, natural fuller upper arms and thighs — NEVER artificially slimmed',
  },
  skinny_fat: {
    key: 'skinny_fat',
    labelKo: '마른 비만',
    labelEn: 'Skinny-Fat',
    summaryKo: '팔다리와 어깨는 가는 편이나 복부·허리 중심에 부드러운 볼륨이 있는 체형',
    summaryEn: 'Slender shoulders and limbs with softer central midsection volume',
    canonicalBodyShape: 'skinny_fat',
    parametricBodyShape: 'standard_balanced',
    archetypePreset: 'apple',
    morphScales: {
      shoulderScale: 0.94,
      chestScale: 0.97,
      waistScale: 1.11,
      abdomenScale: 1.20,
      hipScale: 0.99,
      armMassScale: 0.90,
      legMassScale: 0.91,
    },
    vtonPromptDescriptor:
      'InBody Skinny-Fat build (마른 비만): narrower shoulders and slender arms/legs paired with a softer, gently fuller central waist and midsection',
  },
  obese: {
    key: 'obese',
    labelKo: '비만',
    labelEn: 'Full Volume',
    summaryKo: 'BMI와 체지방률이 모두 높아 가슴·복부·힙 전반에 넉넉한 볼륨이 있는 체형',
    summaryEn: 'Dignified full-volume plus proportions across torso, midsection, hips, and limbs',
    canonicalBodyShape: 'plus_curvy',
    parametricBodyShape: 'lower_developed',
    archetypePreset: 'plus_size',
    morphScales: {
      shoulderScale: 1.12,
      chestScale: 1.19,
      waistScale: 1.24,
      abdomenScale: 1.28,
      hipScale: 1.19,
      armMassScale: 1.18,
      legMassScale: 1.17,
    },
    vtonPromptDescriptor:
      'InBody Full-Volume Plus build (비만): dignified full-volume plus-size adult proportions across cheeks, neck, chest, midsection, hips, arms, and thighs — NEVER fashion-mannequin slimmed',
  },
});

/**
 * Exact 11 geometric cells on the InBody 2D matrix (coordinates normalized 0..100
 * matching `x = bodyFatPct` left->right and `y = BMI` bottom->top).
 *
 * Column proportions (0..100):
 *   Col 1 (bf < lowBf):        0  -> 25
 *   Col 2 (lowBf .. midBf):   25  -> 50
 *   Col 3 (midBf .. highBf):  50  -> 75
 *   Col 4 (bf >= highBf):     75  -> 100
 *
 * Row proportions (0..100, top=0 is highest BMI, bottom=100 is lowest BMI):
 *   Row 1 (BMI >= 25.0):       0  -> 26
 *   Row 2 (21.5 .. 25.0):     26  -> 52
 *   Row 3 (18.5 .. 21.5):     52  -> 76
 *   Row 4 (BMI < 18.5):       76  -> 100
 */
export const INBODY_MATRIX_CELLS = Object.freeze([
  { id: 'athlete', key: 'athlete', labelKo: '운동선수', labelEn: 'Athlete', x: 0, y: 0, w: 50, h: 26 },
  { id: 'chubby_top', key: 'chubby', labelKo: '통통', labelEn: 'Soft Full', x: 50, y: 0, w: 25, h: 26 },
  { id: 'obese', key: 'obese', labelKo: '비만', labelEn: 'Full', x: 75, y: 0, w: 25, h: 26 },
  { id: 'muscular', key: 'muscular', labelKo: '근육형', labelEn: 'Muscular', x: 0, y: 26, w: 50, h: 26 },
  { id: 'balanced', key: 'balanced', labelKo: '적정', labelEn: 'Balanced', x: 50, y: 26, w: 25, h: 50 },
  { id: 'chubby_right', key: 'chubby', labelKo: '통통', labelEn: 'Soft Full', x: 75, y: 26, w: 25, h: 26 },
  { id: 'muscular_slim', key: 'muscular_slim', labelKo: '근육형\n날씬', labelEn: 'Lean\nAthletic', x: 0, y: 52, w: 25, h: 24 },
  { id: 'slim', key: 'slim', labelKo: '날씬', labelEn: 'Slim', x: 25, y: 52, w: 25, h: 24 },
  { id: 'skinny_fat', key: 'skinny_fat', labelKo: '마른\n비만', labelEn: 'Skinny\nFat', x: 75, y: 52, w: 25, h: 48 },
  { id: 'lean', key: 'lean', labelKo: '마름', labelEn: 'Lean', x: 0, y: 76, w: 25, h: 24 },
  { id: 'slightly_lean', key: 'slightly_lean', labelKo: '약간 마름', labelEn: 'Slender', x: 25, y: 76, w: 50, h: 24 },
]);

/**
 * @param {string | null | undefined} [gender='male']
 * @returns {{
 *   lowBf: number;
 *   midBf: number;
 *   highBf: number;
 *   minBf: number;
 *   maxBf: number;
 *   lowBmi: number;
 *   midBmi: number;
 *   highBmi: number;
 *   minBmi: number;
 *   maxBmi: number;
 * }}
 */
export function getInBodyThresholds(gender: string|null|undefined = 'male'): {
lowBf: number;
midBf: number;
highBf: number;
minBf: number;
maxBf: number;
lowBmi: number;
midBmi: number;
highBmi: number;
minBmi: number;
maxBmi: number;
} {
  const isFemale = String(gender || '').toLowerCase() === 'female';
  return {
    lowBf: isFemale ? 18.0 : 10.0,
    midBf: isFemale ? 23.0 : 15.0,
    highBf: isFemale ? 28.0 : 20.0,
    minBf: isFemale ? 13.0 : 5.0,
    maxBf: isFemale ? 35.0 : 27.0,
    lowBmi: 18.5,
    midBmi: 21.5,
    highBmi: 25.0,
    minBmi: 15.5,
    maxBmi: 29.0,
  };
}

/**
 * @param {number} heightCm
 * @param {number} weightKg
 * @returns {number}
 */
export function computeBmi(heightCm: number, weightKg: number): number {
  const h = Math.max(100, Math.min(230, Number(heightCm) || 172));
  const w = Math.max(30, Math.min(180, Number(weightKg) || 66));
  return Number((w / (h / 100) ** 2).toFixed(1));
}

/**
 * @param {string | null | undefined} [gender='male']
 * @param {string | null | undefined} [ageGroup='30s']
 * @returns {number}
 */
export function getDefaultBodyFatPctForDemographic(gender: string|null|undefined = 'male', ageGroup: string|null|undefined = '30s'): number {
  const isFemale = String(gender || '').toLowerCase() === 'female';
  const ag = String(ageGroup || '30s').toLowerCase();
  if (isFemale) {
    if (ag === '10s') return 22.5;
    if (ag === '20s') return 23.5;
    if (ag === '30s') return 25.0;
    if (ag === '40s') return 26.0;
    if (ag === '50s') return 27.0;
    return 27.5;
  }
  if (ag === '10s') return 14.5;
  if (ag === '20s') return 16.0;
  if (ag === '30s') return 17.5;
  if (ag === '40s') return 18.5;
  if (ag === '50s') return 19.0;
  return 19.5;
}

/**
 * @param {string | null | undefined} rawKey
 * @returns {InBodyTypeKey | null}
 */
export function normalizeInBodyTypeKey(rawKey: string|null|undefined): InBodyTypeKey|null {
  const token = String(rawKey || '')
    .trim()
    .toLowerCase();
  if (!token) return null;
  if (Object.hasOwn(INBODY_TYPE_META, token)) {
    return (token as InBodyTypeKey);
  }
  if (token === 'chubby_top' || token === 'chubby_right' || token === 'overweight') return 'chubby';
  if (token === 'standard_balanced' || token === 'standard' || token === 'normal') return 'balanced';
  if (token === 'muscular_athletic' || token === 'athletic') return 'muscular';
  if (token === 'ectomorph_thin' || token === 'thin') return 'slim';
  if (token === 'plus_curvy' || token === 'plus_size') return 'chubby';
  return null;
}

/**
 * Maps a continuous value into the piecewise-linear visual coordinate axis (0..100)
 * matching `INBODY_MATRIX_CELLS` boundaries so the crosshair aligns accurately
 * with every cell boundary line.
 *
 * @param {number} val
 * @param {number} minVal
 * @param {number} b1
 * @param {number} b2
 * @param {number} b3
 * @param {number} maxVal
 * @param {readonly [number, number, number, number, number]} stops
 * @returns {number}
 */
function piecewiseMap(val: number, minVal: number, b1: number, b2: number, b3: number, maxVal: number, stops: readonly [number,number,number,number,number]): number {
  const [s0, s1, s2, s3, s4] = stops;
  if (val <= minVal) return s0 + 2;
  if (val < b1) return s0 + ((val - minVal) / Math.max(0.01, b1 - minVal)) * (s1 - s0);
  if (val < b2) return s1 + ((val - b1) / Math.max(0.01, b2 - b1)) * (s2 - s1);
  if (val < b3) return s2 + ((val - b2) / Math.max(0.01, b3 - b2)) * (s3 - s2);
  if (val < maxVal) return s3 + ((val - b3) / Math.max(0.01, maxVal - b3)) * (s4 - s3);
  return s4 - 2;
}

/**
 * Classifies height, weight, body fat %, and gender into the exact InBody Body Type
 * cell and returns normalized 0..100 crosshair coordinates + 3D/VTON prompt guidance.
 *
 * @param {{
 *   gender?: string | null;
 *   heightCm?: number | null;
 *   weightKg?: number | null;
 *   bodyFatPct?: number | null;
 *   ageGroup?: string | null;
 *   explicitInBodyKey?: string | null;
 * }} [params]
 */
export function classifyInBodyType({
  gender = 'male',
  heightCm = 174,
  weightKg = 74,
  bodyFatPct = null,
  ageGroup = '30s',
  explicitInBodyKey = null,
}: {
gender?: string|null;
heightCm?: number|null;
weightKg?: number|null;
bodyFatPct?: number|string|null;
ageGroup?: string|null;
explicitInBodyKey?: string|null;
} = {}) {
  const thresholds = getInBodyThresholds(gender);
  const bmi = computeBmi(heightCm ?? 174, weightKg ?? 74);
  const parsedBf =
    bodyFatPct !== null && bodyFatPct !== undefined && bodyFatPct !== '' && Number.isFinite(Number(bodyFatPct))
      ? Math.max(4, Math.min(55, Number(bodyFatPct)))
      : getDefaultBodyFatPctForDemographic(gender, ageGroup);
  const bf = Number(parsedBf.toFixed(1));

  let cellId: InBodyCellId = 'balanced';
  let key: InBodyTypeKey = 'balanced';

  if (bmi >= thresholds.highBmi) {
    if (bf < thresholds.midBf) {
      key = 'athlete';
      cellId = 'athlete';
    } else if (bf < thresholds.highBf) {
      key = 'chubby';
      cellId = 'chubby_top';
    } else {
      key = 'obese';
      cellId = 'obese';
    }
  } else if (bmi >= thresholds.midBmi) {
    if (bf < thresholds.midBf) {
      key = 'muscular';
      cellId = 'muscular';
    } else if (bf < thresholds.highBf) {
      key = 'balanced';
      cellId = 'balanced';
    } else {
      key = 'chubby';
      cellId = 'chubby_right';
    }
  } else if (bmi >= thresholds.lowBmi) {
    if (bf < thresholds.lowBf) {
      key = 'muscular_slim';
      cellId = 'muscular_slim';
    } else if (bf < thresholds.midBf) {
      key = 'slim';
      cellId = 'slim';
    } else if (bf < thresholds.highBf) {
      key = 'balanced';
      cellId = 'balanced';
    } else {
      key = 'skinny_fat';
      cellId = 'skinny_fat';
    }
  } else {
    if (bf < thresholds.lowBf) {
      key = 'lean';
      cellId = 'lean';
    } else if (bf < thresholds.highBf) {
      key = 'slightly_lean';
      cellId = 'slightly_lean';
    } else {
      key = 'skinny_fat';
      cellId = 'skinny_fat';
    }
  }

  const normalizedExplicit = normalizeInBodyTypeKey(explicitInBodyKey);
  if (normalizedExplicit && bodyFatPct === null) {
    key = normalizedExplicit;
    const matchedCell = INBODY_MATRIX_CELLS.find((c) => c.key === key);
    if (matchedCell) {
      cellId = (matchedCell.id as InBodyCellId);
    }
  }

  const meta = INBODY_TYPE_META[key] || INBODY_TYPE_META.balanced;

  // Crosshair X (0..100 left->right matching bf thresholds: 0, 25, 50, 75, 100)
  const coordX = Number(
    piecewiseMap(
      bf,
      thresholds.minBf,
      thresholds.lowBf,
      thresholds.midBf,
      thresholds.highBf,
      thresholds.maxBf,
      [0, 25, 50, 75, 100]
    ).toFixed(1)
  );

  // Crosshair Y (0..100 top->bottom where high BMI is near 0 and low BMI is near 100)
  const bmiBottomToTop = piecewiseMap(
    bmi,
    thresholds.minBmi,
    thresholds.lowBmi,
    thresholds.midBmi,
    thresholds.highBmi,
    thresholds.maxBmi,
    [0, 24, 48, 74, 100]
  );
  const coordY = Number(Math.max(4, Math.min(96, 100 - bmiBottomToTop)).toFixed(1));

  return {
    key: meta.key,
    cellId,
    labelKo: meta.labelKo,
    labelEn: meta.labelEn,
    summaryKo: meta.summaryKo,
    summaryEn: meta.summaryEn,
    bmi,
    bodyFatPct: bf,
    canonicalBodyShape: meta.canonicalBodyShape,
    parametricBodyShape: meta.parametricBodyShape,
    archetypePreset:
      String(gender || '').toLowerCase() === 'female' && meta.key === 'balanced'
        ? 'hourglass'
        : meta.archetypePreset,
    morphScales: meta.morphScales,
    vtonPromptDescriptor: meta.vtonPromptDescriptor,
    coordX,
    coordY,
    thresholds,
  };
}

/**
 * Returns representative weightKg & bodyFatPct that land cleanly in the center of a
 * tapped InBody matrix cell, preserving the user's current heightCm.
 *
 * @param {string} cellId
 * @param {string | null | undefined} [gender='male']
 * @param {number} [heightCm=174]
 * @returns {{ weightKg: number; bodyFatPct: number; key: InBodyTypeKey }}
 */
export function getRepresentativeMetricsForInBodyCell(cellId: string, gender: string|null|undefined = 'male', heightCm: number = 174): { weightKg: number; bodyFatPct: number; key: InBodyTypeKey; } {
  const t = getInBodyThresholds(gender);
  const hM = Math.max(1.0, Math.min(2.3, (Number(heightCm) || 174) / 100));

  /** @type {Record<string, { targetBmi: number; targetBf: number; key: InBodyTypeKey }>} */
  const targets: Record<string,{ targetBmi: number; targetBf: number; key: InBodyTypeKey; }> = {
    athlete: { targetBmi: 26.2, targetBf: t.midBf - 3.5, key: 'athlete' },
    chubby_top: { targetBmi: 26.2, targetBf: (t.midBf + t.highBf) / 2, key: 'chubby' },
    obese: { targetBmi: 27.2, targetBf: t.highBf + 4.5, key: 'obese' },
    muscular: { targetBmi: 23.4, targetBf: t.midBf - 2.8, key: 'muscular' },
    balanced: { targetBmi: 22.0, targetBf: (t.midBf + t.highBf) / 2, key: 'balanced' },
    chubby_right: { targetBmi: 23.5, targetBf: t.highBf + 3.5, key: 'chubby' },
    muscular_slim: { targetBmi: 20.1, targetBf: t.lowBf - 1.8, key: 'muscular_slim' },
    slim: { targetBmi: 20.1, targetBf: (t.lowBf + t.midBf) / 2, key: 'slim' },
    skinny_fat: { targetBmi: 20.0, targetBf: t.highBf + 3.0, key: 'skinny_fat' },
    lean: { targetBmi: 17.4, targetBf: t.lowBf - 2.0, key: 'lean' },
    slightly_lean: { targetBmi: 17.6, targetBf: t.midBf - 0.5, key: 'slightly_lean' },
    chubby: { targetBmi: 25.8, targetBf: t.highBf + 1.0, key: 'chubby' },
  };

  const target = targets[cellId] || targets.balanced;
  const weightKg = Math.max(35, Math.min(160, Math.round(target.targetBmi * hM * hM)));
  const bodyFatPct = Number(Math.max(5, Math.min(48, target.targetBf)).toFixed(1));
  return { weightKg, bodyFatPct, key: target.key };
}
