/**
 * vtonBodyFitDirective.js — short, plain-language body-type and garment-fit directives for the
 * Gemini try-on prompt.
 *
 * Why: the editorial prompt already carries every body number, but they sit at the very end of a
 * very long prompt as raw scale values (shoulder=1.04, hip=0.97 ...). In practice different testers
 * came back with near-identical bodies, and the fixed pose-blueprint mannequin pulled every figure
 * toward the same build. These helpers put the person's build first, in words the image model
 * weights more reliably, tell it that the blueprint is for pose only, and spell out how each
 * equipped garment should sit on this particular body so two people in the same outfit look
 * visibly different.
 *
 * Pure functions with no I/O, so they are cheap to unit test and safe to call per request.
 */

/** Korean adult average stature (cm) used to phrase "tall" / "petite" relative to the wearer's gender. */
const AVERAGE_HEIGHT_CM = Object.freeze({ male: 173, female: 160, unisex: 167 });

const UPPER_BODY_SLOTS = new Set(['outer', 'outer_mid', 'top', 'top_mid']);

function toFiniteNumber(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Describes the build implied by BMI in words (Asia-Pacific friendly bands).
 * @param {number} bmi
 */
export function describeBmiBuild(bmi) {
  const value = toFiniteNumber(bmi, 21.6);
  if (value < 18.5) return 'very lean, light frame with thin arms and legs';
  if (value < 21) return 'slim frame';
  if (value < 23) return 'average, balanced build';
  if (value < 25) return 'solid build, slightly fuller than average through the waist and thighs';
  if (value < 30) return 'heavier-set, visibly fuller build with a rounder midsection, fuller arms and thighs';
  return 'plus-size, clearly full-figured build with a full midsection, wide hips and thick arms and thighs';
}

/**
 * @param {number} heightCm
 * @param {string} [gender]
 */
export function describeStature(heightCm, gender = 'unisex') {
  const key = gender === 'male' || gender === 'female' ? gender : 'unisex';
  const avg = AVERAGE_HEIGHT_CM[key];
  const h = toFiniteNumber(heightCm, avg);
  const diff = h - avg;
  if (diff >= 12) return 'very tall';
  if (diff >= 6) return 'tall';
  if (diff <= -12) return 'very petite, short';
  if (diff <= -6) return 'petite';
  return 'average height';
}

/**
 * Turns a proportion scale (1.0 = average) into words, or null when it is close to average.
 * @param {number} scale
 * @param {string} region
 * @param {{ wide: string, narrow: string }} words
 */
function describeScale(scale, region, words) {
  const value = toFiniteNumber(scale, 1);
  if (value >= 1.12) return `much ${words.wide} ${region}`;
  if (value >= 1.05) return `slightly ${words.wide} ${region}`;
  if (value <= 0.88) return `much ${words.narrow} ${region}`;
  if (value <= 0.95) return `slightly ${words.narrow} ${region}`;
  return null;
}

/**
 * @param {Record<string, any>} profile normalized VTON profile
 * @returns {string[]}
 */
export function describeProportionTraits(profile = {}) {
  const width = { wide: 'broader', narrow: 'narrower' };
  const volume = { wide: 'fuller', narrow: 'slimmer' };
  const traits = [
    describeScale(profile.shoulderScale, 'shoulders', width),
    describeScale(profile.chestScale, 'chest', volume),
    describeScale(profile.waistScale, 'waist', volume),
    describeScale(profile.abdomenScale, 'stomach', volume),
    describeScale(profile.hipScale, 'hips', width),
    describeScale(profile.armMassScale, 'arms', volume),
    describeScale(profile.legMassScale, 'thighs and legs', volume),
    describeScale(profile.legLengthScale, 'legs (length)', { wide: 'longer', narrow: 'shorter' }),
  ].filter(Boolean);
  return traits;
}

/**
 * Short body-type block placed near the top of the prompt.
 * @param {Record<string, any>} profile normalized VTON profile
 */
export function buildBodyTypePriorityDirective(profile = {}) {
  const heightCm = toFiniteNumber(profile.heightCm, 170);
  const weightKg = toFiniteNumber(profile.weightKg, 64);
  const bmi = toFiniteNumber(profile.bmi, weightKg / (heightCm / 100) ** 2);
  const gender = profile.gender === 'male' || profile.gender === 'female' ? profile.gender : 'person';
  const traits = describeProportionTraits(profile);
  const traitLine = traits.length
    ? `Compared with an average ${gender === 'person' ? 'adult' : gender}: ${traits.join(', ')}.`
    : 'Proportions are close to average in every region; keep them natural rather than model-idealized.';
  const scaleNote = traits.length
    ? ' Where these regional proportions differ from what the BMI alone suggests, follow the regional proportions.'
    : '';
  const inbodyLine = profile.inbodyProfile?.labelEn
    ? ` Body composition: ${profile.inbodyProfile.labelEn}.`
    : '';

  return [
    'BODY-TYPE PRIORITY (apply before any styling choice — this is what makes each person look like themselves):',
    `- This ${gender} is ${heightCm} cm and ${weightKg} kg (BMI ${Math.round(bmi * 10) / 10}): ${describeStature(heightCm, gender)}, ${describeBmiBuild(bmi)}.${inbodyLine}`,
    `- ${traitLine}${scaleNote}`,
    '- Two people with different height, weight or proportions must come out with clearly different silhouettes, even in the same outfit. Never normalize the body toward a generic slim fashion-model figure. Within one image or turnaround sheet, keep this one person at the same height and scale in every view.',
    '- Any pose blueprint or mannequin reference image is for pose, camera angle and framing ONLY: ignore its body width, height, waist and limb thickness completely.',
  ].join('\n');
}

/**
 * @param {Record<string, any>} profile
 */
function resolveFitBand(profile) {
  const heightCm = toFiniteNumber(profile.heightCm, 170);
  const weightKg = toFiniteNumber(profile.weightKg, 64);
  const bmi = toFiniteNumber(profile.bmi, weightKg / (heightCm / 100) ** 2);
  if (bmi >= 25 || toFiniteNumber(profile.abdomenScale, 1) >= 1.1) return 'full';
  if (bmi < 19.5) return 'lean';
  return 'average';
}

function garmentLabel(item = {}) {
  const name = String(item.name || item.subcategory || item.category || 'garment').trim().slice(0, 80);
  const color = String(item.colorName || '').trim().slice(0, 40);
  return color && !name.toLowerCase().includes(color.toLowerCase()) ? `${color} ${name}` : name;
}

/**
 * Garment-fit block for composite looks: lists exactly what is worn and how each piece should sit
 * on this specific body.
 * @param {Record<string, any>} profile normalized VTON profile
 * @param {Record<string, any>} resolvedSlots slot -> resolved garment
 * @param {string[]} [slotOrder] slot keys in prompt order
 */
export function buildGarmentFitDirective(profile = {}, resolvedSlots = {}, slotOrder = null) {
  const keys = (Array.isArray(slotOrder) ? slotOrder : Object.keys(resolvedSlots)).filter(
    (slot) => Boolean(resolvedSlots?.[slot])
  );
  if (keys.length === 0) return '';

  const band = resolveFitBand(profile);
  const hipWide = toFiniteNumber(profile.hipScale, 1) >= 1.05 || toFiniteNumber(profile.legMassScale, 1) >= 1.05;
  const shoulderWide = toFiniteNumber(profile.shoulderScale, 1) >= 1.05;

  const lines = [
    'GARMENT FIT ON THIS BODY (same garments, different body = different fit):',
    `- Equipped items, each of which must appear as itself: ${keys
      .map((slot) => `${garmentLabel(resolvedSlots[slot])} [${slot}]`)
      .join('; ')}. Never swap any of them for a different or default house outfit, and copy each item's real color, length and cut from its reference photo.`,
    '- These fit notes describe how a regular cut sits on this body. If a reference garment is clearly cut oversized, cropped or slim, keep that intended cut and apply the notes on top of it.',
  ];

  const hasUpper = keys.some((slot) => UPPER_BODY_SLOTS.has(slot));
  const hasSeparateBottom = keys.includes('bottom');
  const hasDress = keys.includes('dress') || keys.includes('onepiece');

  if (hasUpper) {
    if (band === 'full') {
      lines.push(
        '- Upper garments: show real tension across the chest and stomach — closed fronts sit taut with small horizontal pull lines at buttons or zips, sleeves fill out around the upper arms, and coat or jacket hems sit wider around the hips.'
      );
    } else if (band === 'lean') {
      lines.push(
        '- Upper garments: show extra ease on this lean frame — fabric hangs straight with visible air between body and garment, shoulder seams may sit slightly past the natural shoulder, and sleeves look roomy.'
      );
    } else {
      lines.push(
        '- Upper garments: natural regular fit that follows this body’s own shoulder and waist line, not a pinned catalog silhouette.'
      );
    }
    if (shoulderWide) {
      lines.push('- Shoulder seams sit on the broad shoulder line; jackets and coats look filled-out across the upper back.');
    }
  }

  if (hasDress && !hasSeparateBottom) {
    if (band === 'full' || hipWide) {
      lines.push(
        '- Dress or one-piece: the skirt drapes over fuller hips and thighs, sitting closer at the hip and swinging out below it; the bodice shows gentle tension at the bust and waist.'
      );
    } else if (band === 'lean') {
      lines.push('- Dress or one-piece: fabric falls straight from the shoulders with visible ease at the waist and hip.');
    } else {
      lines.push('- Dress or one-piece: natural drape following this body’s own waist and hip line.');
    }
  }

  if (hasSeparateBottom) {
    if (band === 'full' || hipWide) {
      lines.push(
        '- Bottoms: trousers or skirts fill out through the hips and thighs with soft horizontal creases at the hip and lap; wide or straight legs drape from the widest point of the thigh.'
      );
    } else if (band === 'lean') {
      lines.push(
        '- Bottoms: leg openings and seat look roomy on this lean frame, with straight vertical folds and visible slack at the thigh.'
      );
    } else {
      lines.push('- Bottoms: regular fit through hips and thighs with natural gravity folds at the knee and hem.');
    }
  }

  lines.push(
    '- Keep each garment the same real-world size from its reference; change how it sits on the body, never the body to fit the garment.'
  );
  return lines.join('\n');
}
