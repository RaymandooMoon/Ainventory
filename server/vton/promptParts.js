// Prompt fragment builders: editorial style/body, portrait, camera, lighting, neckline.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import { FOOTWEAR_PAIR_SYMMETRY_LOCK, SOLO_SINGLE_PERSON_PER_CELL_LOCK, buildCanonicalCharacterIdentityPromptBlock } from '../../src/services/weatherPromptBuilder.ts';
import { resolveBagCarryAnatomy } from '../../src/services/vtonQualityControl.ts';
import { buildBodyTypePriorityDirective } from '../vtonBodyFitDirective.js';
import {
  BODY_SHAPE_DESCRIPTIONS,
  CUTOUT_STAGE_HEX,
  DEFAULT_ISO_VIEW_ANGLE,
  PERSONAL_COLOR_DESCRIPTIONS,
} from './constants.js';
import { WEATHER_POSE_DIRECTIVES, normalizeIsoViewAngleDeg } from './profile.js';
import { buildServerPoseBlueprintPart } from './guideImages.js';

const HAIR_STYLE_DESCRIPTIONS = Object.freeze({
  buzz_shaved: 'clean close-cropped buzz/shaved cranial silhouette',
  pixie_short: 'modern textured short pixie/cropped salon cut',
  straight_bob: 'sleek chin-to-jawline straight architectural bob',
  long_straight: 'smooth flowing shoulder-past-chest straight hair',
  soft_wavy: 'relaxed natural S-wave editorial hair silhouette',
  loose_curly: 'defined bouncy loose-curl ringlets with natural volume',
  type4_coily_afro:
    'authentic textured Type-4 coily Afro crown with rich sculptural halo volume (never flatten or straighten)',
  box_braids_locs:
    'neat articulated box braids / locs with distinct woven strand geometry draping naturally over shoulders',
  hijab_headwrap:
    'elegantly draped modest fabric hijab / headwrap framing the face cleanly and covering hair and neck modestly',
});

const FACIAL_HAIR_DESCRIPTIONS = Object.freeze({
  none: 'clean-shaven face with zero beard or mustache',
  stubble: 'subtle fine close-trimmed facial stubble along jaw and upper lip',
  mustache: 'neatly groomed defined mustache above upper lip',
  goatee: 'structured goatee framing chin and mustache line',
  short_boxed_beard: 'cleanly contoured short boxed beard along jawline, chin, and upper lip',
  full_beard: 'full, dense, well-shaped natural beard with dimensional volume',
});

function describeIsoCameraAngle(
  viewAngleDeg,
  backdropHex = CUTOUT_STAGE_HEX,
  nativeAlpha = false
) {
  const angle = normalizeIsoViewAngleDeg(viewAngleDeg, DEFAULT_ISO_VIEW_ANGLE);
  const backdropPhrase = nativeAlpha
    ? 'on a 100% transparent alpha background'
    : `on a flat ${backdropHex} backdrop`;
  switch (angle) {
    case 45:
      return "Strict RIGID FULL-BODY 45° THREE-QUARTER POSE FACING TOWARD THE RIGHT BORDER OF THE PHOTO (-> 3 O'CLOCK ON SCREEN, NEVER TOWARD THE LEFT BORDER!). Eye-to-waist level, straight-on horizontal camera, zero tilt. Full-body head-to-shoe shot with 8–10% bottom margin. MANDATORY IMAGE-SPACE ORIENTATION & FULL-SKELETON 45° ROTATION: (1) NOSE, GAZE, CHEST BUTTONS, COAT LAPELS, PELVIS, AND BOTH SHOE TOES point unmistakably ~45° toward the RIGHT EDGE of the image frame (-> looking right across the photo toward the right border); (2) the shoulder on the LEFT side of the image (wearer's right shoulder/arm) is CLOSER to the camera in the foreground, while the shoulder on the RIGHT side of the image (wearer's left shoulder) recedes backward toward the right edge, narrowing torso width to ~78% of 0°; (3) staggered diagonal stance with BOTH boots/shoes pointing diagonally toward the RIGHT EDGE (->). [ABSOLUTE NEGATIVE: STRICTLY FORBIDDEN to face or point nose/toes toward the LEFT edge of the photo (<-)! NEVER turn only the head while leaving shoulders flat 0°! NEVER crop shoes or show back view].";
    case 0:
      return 'Strict 0-degree direct front-facing full-body view. Eye-to-waist level, straight-on horizontal camera, zero tilt; symmetrical frontal stance, full face looking straight ahead, entire front of outfit, and both shoes completely visible with 8–10% bottom margin.';
    case -45:
      return "Strict RIGID FULL-BODY 315° (-45°) THREE-QUARTER POSE FACING TOWARD THE LEFT BORDER OF THE PHOTO (<- 9 O'CLOCK ON SCREEN, NEVER TOWARD THE RIGHT BORDER!). Eye-to-waist level, straight-on horizontal camera, zero tilt. Full-body head-to-shoe shot with 8–10% bottom margin. MANDATORY IMAGE-SPACE ORIENTATION & FULL-SKELETON 45° ROTATION: (1) NOSE, GAZE, CHEST BUTTONS, COAT LAPELS, PELVIS, AND BOTH SHOE TOES point unmistakably ~45° toward the LEFT EDGE of the image frame (<- looking left across the photo toward the left border); (2) the shoulder on the RIGHT side of the image (wearer's left shoulder/arm) is CLOSER to the camera in the foreground, while the shoulder on the LEFT side of the image (wearer's right shoulder) recedes backward toward the left edge, narrowing torso width to ~78% of 0°; (3) staggered diagonal stance with BOTH boots/shoes pointing diagonally toward the LEFT EDGE (<-). [ABSOLUTE NEGATIVE: STRICTLY FORBIDDEN to face or point nose/toes toward the RIGHT edge of the photo (->)! NEVER turn only the head while leaving shoulders flat 0°! NEVER crop shoes or show back view].";
    case 90:
      return "Strict 90-degree PURE ORTHOGRAPHIC SIDE-PROFILE full-body view FACING STRAIGHT TOWARD THE RIGHT BORDER OF THE PHOTO (-> 3 O'CLOCK ON SCREEN, NEVER LEFT!). Camera strictly perpendicular (90.0°) to shoulder axis (~50% of front width); show EXACTLY ONE eye, nose tip protruding straight toward the RIGHT EDGE of the image (->), wearer's right arm/shoulder closest to camera, and both shoes in pure horizontal side profile pointing straight toward the RIGHT BORDER (->) with 8–10% bottom margin (NEVER face left border, NEVER show broad back of coat).";
    case -90:
      return "Strict 270-degree (-90°) PURE ORTHOGRAPHIC SIDE-PROFILE full-body view FACING STRAIGHT TOWARD THE LEFT BORDER OF THE PHOTO (<- 9 O'CLOCK ON SCREEN, NEVER RIGHT!). Camera strictly perpendicular (90.0°) to shoulder axis (~50% of front width); show EXACTLY ONE eye, nose tip protruding straight toward the LEFT EDGE of the image (<-), wearer's left arm/shoulder closest to camera, and both shoes in pure horizontal side profile pointing straight toward the LEFT BORDER (<-) with 8–10% bottom margin (NEVER face right border, NEVER show broad back of coat).";
    case 135:
      return `Strict 135-degree BACK-RIGHT THREE-QUARTER REAR VIEW (MODEL TURNED AWAY FROM CAMERA FACING BACK-RIGHT ->). Eye-to-waist level, straight-on horizontal camera, zero tilt, full-body shot from head crown to shoe soles with 8–10% bottom margin showing ONLY: (1) rear 3/4 back of head and hair silhouette + back of right ear turned away toward SCREEN-RIGHT -> (STRICTLY ZERO eyes, ZERO nose, ZERO mouth, ZERO front torso/chest!), (2) diagonal rear back of outer coat/top with right shoulder blade and outer right sleeve prominent, and (3) rear heels & staggered shoes pointing away toward SCREEN-RIGHT -> ${backdropPhrase}.`;
    case -135:
      return `Strict 225-degree (-135°) BACK-LEFT THREE-QUARTER REAR VIEW (MODEL TURNED AWAY FROM CAMERA FACING BACK-LEFT <-). Eye-to-waist level, straight-on horizontal camera, zero tilt, full-body shot from head crown to shoe soles with 8–10% bottom margin showing ONLY: (1) rear 3/4 back of head and hair silhouette + back of left ear turned away toward SCREEN-LEFT <- (STRICTLY ZERO eyes, ZERO nose, ZERO mouth, ZERO front torso/chest!), (2) diagonal rear back of outer coat/top with left shoulder blade and outer left sleeve prominent, and (3) rear heels & staggered shoes pointing away toward SCREEN-LEFT <- ${backdropPhrase}.`;
    case 180:
      return 'Strict symmetrical 180-degree PURE STRAIGHT REAR BACK-FACING full-body view. Eye-to-waist level, straight-on horizontal camera, zero tilt; model standing with perpendicular shoulders and back 100% turned directly toward camera (center-back seam vertical down spine) showing ONLY symmetrical back of hair, level back shoulders, rear garment back, and straight rear heels of both shoes with 8–10% bottom margin (STRICTLY ZERO eyes, ZERO nose, ZERO mouth, ZERO front buttons or collar).';
    default:
      return 'Strict 0-degree direct front-facing full-body view. Eye-to-waist level, straight-on horizontal camera, zero tilt; symmetrical frontal stance, full face, entire front of outfit, and both shoes completely visible with 8–10% bottom margin.';
  }
}

function describeMstLightingDirective(
  profile,
  backdropHex = CUTOUT_STAGE_HEX,
  nativeAlpha = false
) {
  const mst = profile.mstLevel ?? 5;
  const undertone = profile.mstUndertone || 'neutral';
  if (mst >= 8) {
    return [
      `Monk Skin Tone MST-${mst} (${undertone} undertone), exact base hex ${profile.skinToneHex} — STRICT ANTI-WHITEWASHING & DEEP-MELANIN LIGHTING LOCK:`,
      `Preserve rich, saturated deep melanin depth (${profile.skinToneHex}) across all exposed skin without lightening, bleaching, desaturating, or casting ashy gray.`,
      'Apply luminance-adaptive warm-neutral studio specular highlights along cheekbones, nose bridge, brow ridge, collarbones, knuckles, and subtle studio rim-light separation so facial features and limb edges remain crisp and dimensional without muddy shadow crush.',
    ].join(' ');
  }
  if (mst >= 5) {
    return [
      `Monk Skin Tone MST-${mst} (${undertone} undertone), exact base hex ${profile.skinToneHex} — TRUE-CHROMA COMPLEXION LOCK:`,
      `Maintain authentic warm/olive/tan/brown skin chroma (${profile.skinToneHex}) evenly across face, neck, hands, and legs without overexposing toward pale beige or dulling into gray.`,
    ].join(' ');
  }
  return [
    `Monk Skin Tone MST-${mst} (${undertone} undertone), exact base hex ${profile.skinToneHex} — FAIR-LUMINANCE EDGE LOCK:`,
    `Preserve delicate fair/light complexion (${profile.skinToneHex}) with subtle natural undertone warmth/coolness while keeping crisp contour separation ${
      nativeAlpha
        ? 'against a 100% transparent alpha background.'
        : `against the flat ${backdropHex} studio backdrop.`
    }`,
  ].join(' ');
}

const CHEST_FORM_EDITORIAL_LABELS = Object.freeze({
  flat: 'clean straight upper-torso tailoring line',
  pectoral: 'structured athletic upper-chest tailoring line',
  contoured: 'softly contoured upper-torso silhouette',
  full_bust: 'fuller curved upper-torso silhouette',
});

function describeCoupledSoftTissueDirective(profile) {
  const { bmi, abdomenScale, hipScale, armMassScale, legMassScale, chestForm, chestScale } =
    profile;
  const chestEditorial =
    CHEST_FORM_EDITORIAL_LABELS[chestForm] || CHEST_FORM_EDITORIAL_LABELS.flat;

  if (bmi >= 30 || abdomenScale >= 1.18 || profile.archetypePreset === 'plus_size') {
    return [
      `MANDATORY ANTI-SLIM-BIAS FULL-VOLUME CASTING LOCK (BMI ${bmi}, ${profile.heightCm} cm / ${profile.weightKg} kg):`,
      'NEVER revert or idealize toward a thin fashion-illustration mannequin.',
      `Render authentic, dignified full-body proportions consistently across every visible region: rounded fuller cheeks and softer lower-jawline/chin contour (faceSoftnessBias=${profile.faceSoftnessBias}), fuller cylindrical neck column (neckThicknessBias=${profile.neckThicknessBias}), fuller upper arms, forearms, wrists, and relaxed soft hands/fingers (armMassScale=${armMassScale}, extremityPlumpnessBias=${profile.extremityPlumpnessBias}), natural ${chestEditorial} (chestScale=${chestScale}), fuller rounded waist and midsection profile (abdomenScale=${abdomenScale}), generous hip, thigh, and calf circumference (hipScale=${hipScale}, legMassScale=${legMassScale}), grounded ankles, and wider foot/instep volume.`,
      'Drape every equipped garment realistically around this full 3D stature with authentic fabric ease and hem circumference — NEVER shrink the wearer to fit the garment.',
    ].join(' ');
  }
  if (bmi >= 25.5 || abdomenScale >= 1.08) {
    return [
      `ANTI-SLIM-BIAS MID-PLUS CASTING LOCK (BMI ${bmi}, ${profile.heightCm} cm / ${profile.weightKg} kg):`,
      `Preserve visibly fuller, grounded real-world proportions across cheeks/jawline, neck, upper arms (armMassScale=${armMassScale}), ${chestEditorial} (chestScale=${chestScale}), waist/midsection curve (abdomenScale=${abdomenScale}), and hips/thighs (hipScale=${hipScale}, legMassScale=${legMassScale}) — strictly forbid fashion-mannequin slimming.`,
    ].join(' ');
  }
  if (bmi <= 19.2) {
    return `SLENDER CASTING LOCK (BMI ${bmi}, ${profile.heightCm} cm / ${profile.weightKg} kg): Render genuinely lean, slender proportions with narrow waist and light wrist/ankle volume.`;
  }
  return `TRUE STATURE & PROPORTION LOCK (BMI ${bmi}, ${profile.heightCm} cm / ${profile.weightKg} kg): Honor exact tailoring proportions (${chestEditorial}, chestScale=${chestScale}, waistScale=${profile.waistScale}, hipScale=${hipScale}, armMassScale=${armMassScale}, legMassScale=${legMassScale}, athleticTone=${profile.muscleDefinition}) faithfully without generic mannequin distortion.`;
}

const NECKLINE_PROMPT_DESCRIPTIONS = Object.freeze({
  crew: 'strictly rounded crew-neck / round-neck collar curving smoothly and horizontally across the collarbone/base of the neck (NEVER reshape into a V-neck, sharp V-notch, or deep plunge)',
  v_neck: 'strictly V-shaped V-neck collar matching the exact depth and angle of the reference garment (NEVER close up into a round crew-neck)',
  turtle: 'high folded turtleneck collar wrapping neatly up the neck (NEVER open into a V-neck or low round neck)',
  mock: 'clean raised mock-neck / half-neck collar sitting neatly along the lower neck (NEVER drop into a V-neck or deep scoop)',
  collar: 'structured shirt/polo collar with exact placket/button opening matching the reference garment',
  square: 'clean horizontal square-cut neckline matching the reference garment',
  boat: 'wide shallow boat-neck / bateau neckline spanning cleanly across the collarbones (NEVER dip into a V-neck)',
  henley: 'round crew neckline with short front buttoned henley placket matching the reference garment',
  hood: 'attached hood and rounded neckline base matching the reference garment',
});

export function resolveGarmentNeckline(item, slot = '') {
  const rawNeck = String(item?.garmentDetails?.neckline || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (
    rawNeck === 'crew' ||
    rawNeck === 'crewneck' ||
    rawNeck === 'crew_neck' ||
    rawNeck === 'round' ||
    rawNeck === 'round_neck' ||
    rawNeck === 'roundneck' ||
    rawNeck === 'u_neck'
  ) {
    return 'crew';
  }
  if (rawNeck === 'v_neck' || rawNeck === 'vneck') return 'v_neck';
  if (
    rawNeck === 'turtle' ||
    rawNeck === 'turtleneck' ||
    rawNeck === 'turtle_neck' ||
    rawNeck === 'high_neck'
  ) {
    return 'turtle';
  }
  if (rawNeck === 'mock' || rawNeck === 'mock_neck' || rawNeck === 'half_neck') {
    return 'mock';
  }
  if (rawNeck === 'collar' || rawNeck === 'shirt_collar' || rawNeck === 'polo') {
    return 'collar';
  }
  if (rawNeck === 'square' || rawNeck === 'square_neck') return 'square';
  if (rawNeck === 'boat' || rawNeck === 'boat_neck') return 'boat';
  if (rawNeck === 'henley') return 'henley';
  if (rawNeck === 'hood' || rawNeck === 'hoodie') return 'hood';

  const normSlot = String(slot || '').toLowerCase();
  if (normSlot !== 'top' && normSlot !== 'onepiece' && normSlot !== 'dress') {
    return null;
  }

  const blob = `${item?.subcategory || ''} ${item?.name || ''} ${item?.fitNote || ''}`;
  if (/브이넥|v[\s_-]?넥|v[\s_-]?neck/i.test(blob)) return 'v_neck';
  if (/스퀘어\s*넥|square[\s_-]?neck/i.test(blob)) return 'square';
  if (/보트\s*넥|boat[\s_-]?neck/i.test(blob)) return 'boat';
  if (/헨리\s*넥|henley/i.test(blob)) return 'henley';
  if (/터틀\s*넥|목폴라|폴라티|turtle[\s_-]?neck/i.test(blob)) return 'turtle';
  if (/모크\s*넥|반폴라|하프\s*넥|mock[\s_-]?넥|mock[\s_-]?neck|half[\s_-]?neck/i.test(blob)) {
    return 'mock';
  }
  if (/후드|hoodie/i.test(blob)) return 'hood';
  if (
    /라운드|크루\s*넥|크루넥|u\s*넥|유넥|crew[\s_-]?neck|round[\s_-]?neck|맨투맨|스웨트\s*셔츠|sweatshirt/i.test(
      blob
    )
  ) {
    return 'crew';
  }
  const nonTeeBlob = blob.replace(/티셔츠|t[\s_-]?shirts?|sweatshirts?/gi, ' ');
  if (/카라|폴로|피케|블라우스|collar|polo|blouse|셔츠|shirt/i.test(nonTeeBlob)) {
    return 'collar';
  }
  return null;
}

function isResolvedSwimwearItem(item) {
  if (!item) return false;
  const cat = String(item.category || '').toLowerCase();
  const sub = String(item.subcategory || '').toLowerCase();
  const name = String(item.name || '');
  if (cat === 'swimwear') return true;
  if (['swimsuit', 'bikini', 'rashguard', 'swim_trunks', 'swimwear'].includes(sub)) {
    return true;
  }
  return /수영복|비키니|래시가드|스윔|swim|bikini|rashguard/i.test(name);
}

function buildEditorialStyleAndBodyPrompt(
  profile,
  hasEquippedUmbrella = false,
  backdropHex = CUTOUT_STAGE_HEX,
  hasEquippedBag = false,
  activeBagSpec = null,
  options = {}
) {
  const nativeAlpha = Boolean(options?.nativeAlpha);
  const pcDesc =
    PERSONAL_COLOR_DESCRIPTIONS[profile.personalColor] ||
    PERSONAL_COLOR_DESCRIPTIONS.autumn_warm;
  const shapeDesc =
    BODY_SHAPE_DESCRIPTIONS[profile.bodyShape] ||
    BODY_SHAPE_DESCRIPTIONS.standard_balanced;
  const chestEditorial =
    CHEST_FORM_EDITORIAL_LABELS[profile.chestForm] || CHEST_FORM_EDITORIAL_LABELS.flat;

  const statureCue =
    profile.heightCm >= 182
      ? 'tall elongated vertical stature'
      : profile.heightCm <= 160
        ? 'compact grounded vertical stature'
        : 'natural medium adult stature';

  const cameraLock = describeIsoCameraAngle(profile.viewAngleDeg, backdropHex, nativeAlpha);
  const mstLightingLock = describeMstLightingDirective(profile, backdropHex, nativeAlpha);
  const softTissueLock = describeCoupledSoftTissueDirective(profile);
  const isStylizedIso = profile.styleMode === 'stylized_isometric';
  const resolvedMood =
    hasEquippedUmbrella &&
    (!profile.weatherMood || profile.weatherMood.effectiveWeather === 'clear')
      ? WEATHER_POSE_DIRECTIVES.rain
      : profile.weatherMood || WEATHER_POSE_DIRECTIVES.clear;
  const weatherDesc = resolvedMood.description;
  const rawWeatherPoseBlock = resolvedMood.poseBlock || WEATHER_POSE_DIRECTIVES.clear.poseBlock;
  const weatherPoseBlock = nativeAlpha
    ? rawWeatherPoseBlock.replaceAll(CUTOUT_STAGE_HEX, 'transparent alpha')
    : backdropHex !== CUTOUT_STAGE_HEX
      ? rawWeatherPoseBlock.replaceAll(CUTOUT_STAGE_HEX, backdropHex)
      : rawWeatherPoseBlock;

  const canonicalCharacterBlock = buildCanonicalCharacterIdentityPromptBlock({
    heightCm: profile.heightCm,
    weightKg: profile.weightKg,
    bodyFatPct: profile.bodyFatPct,
    inbodyType: profile.inbodyType,
    gender: profile.gender,
    framePreset: profile.framePreset,
    dominantHand: profile.dominantHand || 'right',
    bodyShape: profile.bodyShape,
    skinToneHex: profile.skinToneHex,
    mstLevel: profile.mstLevel,
    mstUndertone: profile.mstUndertone,
    hairStyle: profile.hairStyle,
    hairColorHex: profile.hairColorHex,
    facialHair: profile.facialHair,
    styleMode: profile.styleMode,
    hasPortraitReference: Boolean(profile.portraitPart),
  });

  const styleHeader = isStylizedIso
    ? [
        'Generate a high-craft Stylized Isometric Simulation Character Virtual Try-On lookbook image (Unified Ainventory Signature Matte 3D-Stylized Studio Avatar aesthetic: smooth matte porcelain-vinyl skin shading with soft studio ambient occlusion, subtle refined facial features, calm neutral gaze, unified 7.5-head adult proportions, clean silhouette edges WITHOUT thick black comic outlines, and authentic matte fabric weave on clothing).',
        '- NEVER render photorealistic human photography, real human skin pores, or real catalog model faces; NEVER render chibi/super-deformed 5-head/6-head figures; NEVER draw crude flat 2D vector polygons.',
      ]
    : [
        'Generate a high-fashion Photorealistic Commercial Studio Virtual Try-On lookbook photograph (SSENSE / COS / Totême studio campaign photography shot on medium-format 85mm f/5.6 studio lens, natural skin texture, realistic hair strands, relaxed natural hands, and hyper-accurate real garment drape, seam thickness, and fabric weave).',
        '- Render a real, lifelike adult fashion model matching the exact casting profile below — ZERO CGI mannequin plastic sheen and ZERO cartoon outlines.',
      ];

  const is4x2Sheet =
    Boolean(profile.turnaroundSheet) && profile.turnaroundLayout !== 'turnaround_3x2';
  const sheetBagAnatomy = hasEquippedBag
    ? resolveBagCarryAnatomy(profile.dominantHand, activeBagSpec)
    : null;

  const cameraBlock = profile.turnaroundSheet
    ? is4x2Sheet
      ? [
          'CAMERA & 8-ANGLE 4x2 FULL-BODY TURNAROUND SHEET (4:3 BORDERLESS CANVAS — EQUAL-SCALE FULL-BODY BOTH-ROWS):',
          nativeAlpha
            ? '- Photograph one seamless, borderless 4:3 studio turnaround contact sheet containing 8 full-body views of the same solitary subject arranged in 4 equal columns by 2 equal rows on a 100% TRUE TRANSPARENT ALPHA BACKGROUND (RGBA alpha=0; ZERO solid backdrop color fill, ZERO checkerboard pattern, ZERO floor shadow, and completely transparent alpha inside every enclosed gap between arms, legs, and straps).'
            : `- Photograph one seamless, borderless 4:3 studio turnaround contact sheet containing 8 full-body views of the same solitary subject arranged in 4 equal columns by 2 equal rows on a completely flat, solid, shadow-free ${backdropHex} studio backdrop (with flat ${backdropHex} filling every enclosed gap between arms, legs, and straps).`,
          '- Reference Role Mapping [IMAGE 1 — 8-ANGLE 4x2 POSE, FACING & SCALE BLUEPRINT ONLY]: Use Image 1 (the 4x2 neutral grey retail fashion mannequin blueprint) exclusively for the 4x2 grid spacing, identical 1:1 head-to-shoe scale (~42% of total canvas height in both rows), camera angles, straight arms-down lookbook posture, and head/torso/foot facing directions. CRITICAL POSTURE LOCK (ZERO A-POSE): Both shoulders are relaxed and BOTH ARMS HANG STRAIGHT DOWN VERTICALLY FLUSH AGAINST THE SIDES OF THE TORSO AND HIPS (0° outward angle, elbows brushing the waist, palms turned INWARD facing the outer thighs, relaxed gently closed fingers resting lightly beside trouser side seams — NEVER flared outward in an A-pose, NEVER wide arm-body gap, NEVER open splayed fingers). Replace the grey mannequin entirely with the target character identity, skin tone, hair, and equipped garments from the garment reference photos. The mannequin defines pose and scale framing only — never its body build; render this person\'s own height, weight and proportions.',
          '- Framing & EQUAL-SCALE FULL-BODY BOTH-ROWS alignment: Use one uniform eye-to-waist straight-on horizontal studio camera across all 8 figures. Top Row (0°, 45°, 90°, 135°): head crowns align at y=4% and both shoe soles rest cleanly at y=46%. Bottom Row (180°, 225°, 270°, 315°): head crowns align at y=54% and both shoe soles rest cleanly at y=96%, leaving an open horizontal gutter between rows and clear vertical gutters between all 4 columns.',
          `- ${SOLO_SINGLE_PERSON_PER_CELL_LOCK}`,
          `- ${FOOTWEAR_PAIR_SYMMETRY_LOCK}`,
          '- TOP ROW (y=4%..46%, full-body head-to-shoes, rotating clockwise toward the RIGHT edge):',
          `  * [Row 1, Col 1 — 0° Direct Front]: Symmetrical frontal stance looking straight at the camera with full outfit front, legs, and both shoes grounded at y=46%.${sheetBagAnatomy ? ` [Bag: ${sheetBagAnatomy.perAngleScreenPrompt[0]}]` : ''}`,
          `  * [Row 1, Col 2 — 45° Front-Right Three-Quarter]: Whole body turned 45° clockwise so nose, gaze, coat lapels, torso, and both shoe toes point diagonally toward the RIGHT border (3 o'clock); the wearer's right shoulder stands closer in the foreground on the cell's left side, both shoes grounded at y=46%.${sheetBagAnatomy ? ` [Bag: ${sheetBagAnatomy.perAngleScreenPrompt[45]}]` : ''}`,
          `  * [Row 1, Col 3 — 90° Right Side Profile]: Pure perpendicular side profile facing straight toward the RIGHT border (3 o'clock) with one eye, nose tip, chest profile, and both shoes pointing straight right; the wearer's right shoulder and right arm face the camera directly at y=46%.${sheetBagAnatomy ? ` [Bag: ${sheetBagAnatomy.perAngleScreenPrompt[90]}]` : ''}`,
          `  * [Row 1, Col 4 — 135° Back-Right Three-Quarter Rear (DISTINCT FROM 180° BACK)]: Turned diagonally 135° away toward the RIGHT border (2 o'clock) — visibly rotated 45° off straight-back so the body silhouette is narrower in 3/4 rear perspective, showing the back-left 2/3 of the head/hair with the RIGHT EAR / CHEEK EDGE peeking on the right side of the head, the right shoulder closer to camera than the left shoulder, and both shoes staggered diagonally away toward the RIGHT border at y=46% (NEVER draw a symmetrical flat 180° straight back identical to Row 2 Col 1!).${sheetBagAnatomy ? ` [Bag: ${sheetBagAnatomy.perAngleScreenPrompt[135]}]` : ''}`,
          '- BOTTOM ROW (y=54%..96%, full-body head-to-shoes, continuing clockwise toward the LEFT edge):',
          `  * [Row 2, Col 1 — 180° Straight Rear Back (STRICTLY SYMMETRICAL, DISTINCT FROM 135°)]: Symmetrical pure back view facing directly away from camera with perfectly perpendicular level shoulders, centered vertical spine seam, both ears equally tucked behind the head, rear coat/trousers at the EXACT SAME HEM LENGTH as Row 1 Col 1 (0° Front), and both shoe heels aligned straight at y=96%.${sheetBagAnatomy ? ` [Bag: ${sheetBagAnatomy.perAngleScreenPrompt[180]}]` : ''}`,
          `  * [Row 2, Col 2 — 225° Back-Left Three-Quarter Rear]: Turned diagonally 45° off straight-back away toward the LEFT border (10 o'clock), showing the rear back-right 2/3 of the head/hair with the LEFT EAR / CHEEK EDGE peeking on the left edge of the head, the left shoulder closer to camera, and both shoes staggered away toward the LEFT border at y=96%.${sheetBagAnatomy ? ` [Bag: ${sheetBagAnatomy.perAngleScreenPrompt[225]}]` : ''}`,
          `  * [Row 2, Col 3 — 270° Left Side Profile]: Pure perpendicular side profile facing straight toward the LEFT border (9 o'clock) with one eye, nose tip, chest profile, exact same coat hem length as 0° Front, and both shoes pointing straight left; the wearer's left shoulder and left arm face the camera directly at y=96%.${sheetBagAnatomy ? ` [Bag: ${sheetBagAnatomy.perAngleScreenPrompt[270]}]` : ''}`,
          `  * [Row 2, Col 4 — 315° Front-Left Three-Quarter]: Whole body turned 45° counter-clockwise from front so nose, gaze, coat lapels, torso, exact same coat hem length as 0° Front, and both shoe toes point diagonally toward the LEFT border (9 o'clock); the wearer's left shoulder stands closer in the foreground on the cell's right side, both shoes grounded at y=96%.${sheetBagAnatomy ? ` [Bag: ${sheetBagAnatomy.perAngleScreenPrompt[315]}]` : ''}`,
          '- Keep the entire 4:3 canvas cleanly borderless and free of grid lines, divider bars, text, or numbers.',
        ]
      : [
          'CAMERA & 6-ANGLE 3x2 UNDIVIDED TURNAROUND STUDIO SHEET LOCK (3:2 LANDSCAPE — 3 COLUMNS BY 2 ROWS = 6 EQUAL PORTRAIT ZONES ON ONE CONTINUOUS BORDERLESS CANVAS):',
          nativeAlpha
            ? '- Compose ONE continuous, completely undivided 3:2 Turnaround Studio Sheet arranged in STRICTLY 3 EQUAL COLUMNS BY 2 EQUAL ROWS = EXACTLY 6 FIGURES TOTAL (3 on Top Row, 3 on Bottom Row — NEVER 4 columns, NEVER 8 figures) directly on a 100% TRUE TRANSPARENT ALPHA BACKGROUND (RGBA alpha=0), including 100% transparent alpha inside EVERY enclosed gap — STRICTLY ZERO solid background color fill, ZERO checkerboard pattern, ZERO white/grey/black vertical dividing lines, ZERO horizontal dividing lines, ZERO panel borders, ZERO frames, NO studio floor horizon line, NO wall-to-floor seam, NO vignette, NO cast floor shadow, and ZERO airborne weather particles in the background.'
            : `- Compose ONE continuous, completely undivided 3:2 Turnaround Studio Sheet arranged in STRICTLY 3 EQUAL COLUMNS BY 2 EQUAL ROWS = EXACTLY 6 FIGURES TOTAL (3 on Top Row, 3 on Bottom Row — NEVER 4 columns, NEVER 8 figures) directly on a 100% flat solid uniform chromakey-free studio (${backdropHex}) backdrop, including 100% flat shadowless ${backdropHex} inside EVERY enclosed gap — STRICTLY ZERO white/grey/black vertical dividing lines, ZERO horizontal dividing lines, ZERO panel borders, ZERO frames, NO studio floor horizon line, NO wall-to-floor seam, NO vignette, NO cast floor shadow, and ZERO airborne weather particles in the background.`,
          '- CAMERA HEIGHT & FULL-BODY FRAMING LOCK: Lock ALL 6 figures (0°, 45°, 90°, 135°, 180°, 225°) to the EXACT SAME eye-to-waist level, straight-on horizontal camera, zero tilt (NEVER half-body, NEVER waist-up, NEVER thigh-up, NEVER crop heads, ankles, or shoes). Top Row (0°, 45°, 90°) sits strictly within y=2%..46%; Bottom Row (135°, 180°, 225°) sits strictly within y=54%..98%, leaving a clean >=6% horizontal background gutter around y=50% so Row 1 shoes and Row 2 head crowns NEVER touch or get clipped! Mandatory full-body head-to-shoe silhouette (~80% of each row height), both shoes completely visible.',
          `- ${SOLO_SINGLE_PERSON_PER_CELL_LOCK}`,
          `- ${FOOTWEAR_PAIR_SYMMETRY_LOCK}`,
          '- STRICT SINGLE-SUBJECT RULE (CRITICAL — ZERO DUPLICATE/TWIN MODELS): Render EXACTLY ONE (1) solitary person centered horizontally in each of the 6 zones (total 6 figures in the entire image — NEVER place two models in one zone).',
          '- TOP ROW (y=2%..46%) = FRONT & PURE 90° LATERAL SIDE PROFILE ONLY (STRICTLY ZERO REAR VIEWS ON TOP ROW):',
          `  * [Top-Left (Row 1, Col 1) — 0° Direct Front]: Symmetrical frontal stance, full face looking straight ahead, entire front of outfit, both shoes with 8–10% bottom margin.${sheetBagAnatomy ? ` [BAG LOCK: ${sheetBagAnatomy.perAngleScreenPrompt[0]}]` : ''}`,
          `  * [Top-Center (Row 1, Col 2) — 45° Front-Right Quarter (FACING SCREEN-RIGHT ->)]: Turned 40–45° right; face, both eyes, nose, chin, front chest/lapels, and shoe toes angle clearly toward SCREEN-RIGHT (NEVER back view).${sheetBagAnatomy ? ` [BAG LOCK: ${sheetBagAnatomy.perAngleScreenPrompt[45]}]` : ''}`,
          `  * [Top-Right (Row 1, Col 3) — 90° STRICT PURE ORTHOGRAPHIC SIDE PROFILE (FACING SCREEN-RIGHT ->)]: Camera strictly perpendicular (90.0°) to shoulder axis (~55% of front shoulder width); show EXACTLY ONE (1) right eye, crisp side nose bridge & tip protruding right, single right sleeve centered vertically down torso dividing front chest/lapel edge on right from upper back edge on left, and both shoes in pure horizontal side profile pointing straight to SCREEN-RIGHT.${sheetBagAnatomy ? ` [BAG LOCK: ${sheetBagAnatomy.perAngleScreenPrompt[90]}]` : ''} [ABSOLUTE NEGATIVE ON 90°: NEVER show broad back of both shoulders, NEVER show center-back coat vent/seam, NEVER rotate past 90° into a rear view!]`,
          '- BOTTOM ROW (y=54%..98%) = REAR-QUARTER & SYMMETRICAL BACK VIEWS (100% FULL-BODY WITH FULL HEAD & SHOES INSIDE BOTTOM ROW):',
          `  * [Bottom-Left (Row 2, Col 1) — 135° Back-Right Three-Quarter Rear View (FACING AWAY RIGHT ->)]: Midway between 90° right profile and 180° straight back; show ONLY rear back-left 2/3 of head/hair and back of RIGHT EAR turned away toward SCREEN-RIGHT (ZERO eyes, ZERO nose, ZERO mouth), diagonal rear outfit with RIGHT SHOULDER & outer RIGHT SLEEVE prominent, and staggered shoes pointing away right.${sheetBagAnatomy ? ` [BAG LOCK: ${sheetBagAnatomy.perAngleScreenPrompt[135]}]` : ''}`,
          `  * [Bottom-Center (Row 2, Col 2) — 180° Strict Symmetrical Rear Back (ZERO FACE)]: Perpendicular shoulders, center-back seam vertical down spine, symmetrical back of head/hair, rear garment back, and straight rear shoe heels (ZERO eyes, ZERO nose, ZERO mouth, ZERO front buttons).${sheetBagAnatomy ? ` [BAG LOCK: ${sheetBagAnatomy.perAngleScreenPrompt[180]}]` : ''}`,
          `  * [Bottom-Right (Row 2, Col 3) — 225° Back-Left Three-Quarter Rear View (FACING AWAY LEFT <-, OPPOSITE OF COL 1)]: Midway between 270° left profile and 180° straight back; show ONLY rear back-right 2/3 of head/hair and back of LEFT EAR turned away toward SCREEN-LEFT (ZERO eyes, ZERO nose, ZERO mouth), diagonal rear outfit with LEFT SHOULDER & outer LEFT SLEEVE prominent on the left, and staggered shoes pointing away toward SCREEN-LEFT <- (NEVER facing right!).${sheetBagAnatomy ? ` [BAG LOCK: ${sheetBagAnatomy.perAngleScreenPrompt[225]}]` : ''}`,
          '- Render ZERO grid lines, ZERO white/grey divider bars, ZERO text, and ZERO angle numbers.',
        ]
    : [
        'CAMERA & MULTI-ANGLE STUDIO POSE LOCK (EYE-TO-WAIST ZERO-TILT FULL-BODY & ENCLOSED-HOLE RGBA CUTOUT BACKDROP RULE):',
        `- Exact View Angle (${profile.viewAngleDeg ?? DEFAULT_ISO_VIEW_ANGLE}°): ${cameraLock}`,
        '- CAMERA HEIGHT & FULL-BODY FRAMING LOCK: Eye-to-waist level, straight-on horizontal camera, zero tilt. Mandatory 100% full-body shot from head to toe — NEVER waist-up, NEVER thigh-up, NEVER headless, NEVER crop ankles or shoes; shoes and feet completely visible on the floor with 8–10% bottom margin and 8–12% top headroom (~78–83% frame height).',
        '- STRICT SINGLE-SUBJECT RULE: Render EXACTLY ONE (1) solitary full-body person centered in the frame — NEVER render twin/duplicate figures, side-by-side clones, or extra background models.',
        `- ${FOOTWEAR_PAIR_SYMMETRY_LOCK}`,
        "- For 90° lateral side views, face cleanly toward VIEWER'S RIGHT (screen-right) with authentic side head/jaw/ear profile, full dimensional hair volume at crown and back of head, natural relaxed hands/fingers, and true lateral garment thickness, side seams, and natural gravity folds.",
        nativeAlpha
          ? '- CRITICAL NATIVE RGBA ALPHA TRANSPARENCY RULE: Render the ENTIRE background behind, beneath, AND inside every enclosed negative-space gap of the model (underneath the open umbrella canopy around the shaft/head/shoulders, between bent arms and waist, between legs/ankles, beneath/between both shoes, and inside bag handles/straps) as 100% TRUE TRANSPARENT ALPHA (RGBA alpha=0) — STRICTLY ZERO solid background color fill, ZERO checkerboard pattern, NO studio floor horizon line, NO wall-to-floor seam, NO vignette, NO cast floor shadow, NO colored shadow pool or dark reflection beneath or between shoes/soles, ZERO shading inside enclosed loops, ZERO gradients, ZERO props, ZERO plinth tiles, and ZERO airborne rain/snow/mist particles in the background. Keep hands naturally relaxed with fingers softly closed together. Include ZERO text and ZERO UI labels.'
          : `- CRITICAL RGBA CUTOUT & ENCLOSED-HOLE BACKDROP RULE: Render the ENTIRE background behind, beneath, AND inside every enclosed negative-space gap of the model (underneath the open umbrella canopy around the shaft/head/shoulders, between bent arms and waist, between legs/ankles, beneath/between both shoes, and inside bag handles/straps) as a 100% flat solid uniform chromakey-free studio (${backdropHex}) backdrop, STRICTLY NO studio floor horizon line, NO wall-to-floor seam, NO vignette, NO cast floor shadow, NO colored shadow pool or dark reflection beneath or between shoes/soles, ZERO shading inside enclosed loops, ZERO gradients, ZERO props, ZERO plinth tiles, and ZERO airborne rain/snow/mist particles in the background. Keep hands naturally relaxed with fingers softly closed together (NO thin background slits trapped between spread fingers). Include ZERO text and ZERO UI labels.`,
      ];

  return [
    ...styleHeader,
    '',
    canonicalCharacterBlock,
    '',
    buildBodyTypePriorityDirective(profile),
    '',
    ...cameraBlock,
    '',
    `WEATHER-ADAPTIVE POSE, GARMENT PHYSICAL TRACES & LIGHTING (${resolvedMood.effectiveWeather.toUpperCase()}):`,
    nativeAlpha
      ? `- Lighting: ${weatherDesc} while keeping the transparent alpha background 100% clean, shadow-free, and crisp around both pure white garments/sneakers (#FFFFFF) and black coats (#111111).`
      : `- Lighting: ${weatherDesc} while keeping the ${backdropHex} background 100% flat and shadow-free ( high ΔE contrast from both pure white snow/sneakers #FFFFFF and black coats #111111 ).`,
    weatherPoseBlock,
    '',
    'INCLUSIVE CASTING, PROPORTION & COMPLEXION LOCK (ZERO MODEL BIAS):',
    `  * Stature & Mass: Exact Height ${profile.heightCm} cm (${statureCue}, legLengthScale=${profile.legLengthScale}), Exact Weight ${profile.weightKg} kg (BMI ${profile.bmi}${profile.bodyFatPct !== null && profile.bodyFatPct !== undefined ? `, Body Fat ${profile.bodyFatPct}%` : ''}), gender=${profile.gender || 'unisex'}`,
    ...(profile.inbodyProfile
      ? [
          `  * InBody Body Type: ${profile.inbodyProfile.labelEn} (${profile.inbodyProfile.labelKo}) — ${profile.inbodyProfile.vtonPromptDescriptor}`,
        ]
      : []),
    `  * Presentation & Silhouette: framePreset=${profile.framePreset}, archetypePreset=${profile.archetypePreset}, upperTorsoLine="${chestEditorial}", shape="${shapeDesc}"`,
    `  * Tailoring Proportions: shoulder=${profile.shoulderScale}, chest=${profile.chestScale}, waist=${profile.waistScale}, midsection=${profile.abdomenScale}, hip=${profile.hipScale}, armVolume=${profile.armMassScale}, legVolume=${profile.legMassScale}`,
    `  * ${softTissueLock}`,
    `  * ${mstLightingLock} (${pcDesc})`,
  ].join('\n');
}

function appendPortraitParts(parts, profile) {
  const angle = normalizeIsoViewAngleDeg(profile.viewAngleDeg, DEFAULT_ISO_VIEW_ANGLE);
  const isTurnaround = Boolean(profile.turnaroundSheet);
  const isPureBack = !isTurnaround && angle === 180;
  const isBackQuarter = !isTurnaround && Math.abs(angle) === 135;
  const hairDesc =
    HAIR_STYLE_DESCRIPTIONS[profile.hairStyle] || HAIR_STYLE_DESCRIPTIONS.soft_wavy;
  const facialHairDesc =
    FACIAL_HAIR_DESCRIPTIONS[profile.facialHair] || FACIAL_HAIR_DESCRIPTIONS.none;
  const mediumLabel =
    profile.styleMode === 'stylized_isometric'
      ? 'matte 3D-stylized studio character'
      : 'photorealistic studio fashion model';

  const featureSummary = `Gender: ${profile.gender || 'unisex'}; Head shape: ${profile.headShape}; Hair: ${hairDesc} in exact color ${profile.hairColorHex}; Facial hair: ${facialHairDesc}; Eye shape: ${profile.eyeShape} (scale ${profile.eyeSizeScale}); Nose width scale: ${profile.noseWidthScale}; Lip fullness scale: ${profile.lipFullnessScale}; Brow strength: ${profile.browStrength}.`;

  if (profile.portraitPart) {
    if (isPureBack || isBackQuarter) {
      parts.push({
        text: isPureBack
          ? `[REAR HEAD & HAIR SILHOUETTE LOCK — 180° PURE BACK VIEW]: Render ONLY the symmetrical back of the head, hair silhouette/color (${hairDesc}, ${profile.hairColorHex}), rear ears, and nape of neck with skin tone ${profile.skinToneHex} (MST-${profile.mstLevel}). STRICTLY ZERO front face, ZERO eyes, ZERO nose, ZERO lips!`
          : `[REAR-QUARTER HEAD & HAIR SILHOUETTE LOCK — ${angle === -135 ? 225 : 135}° BACK-QUARTER VIEW]: Model is turned strictly AWAY from camera. Render ONLY the rear 3/4 back of the head, hair silhouette/color (${hairDesc}, ${profile.hairColorHex}), and outer back ear with skin tone ${profile.skinToneHex} (MST-${profile.mstLevel}). STRICTLY ZERO eyes, ZERO nose, ZERO mouth, ZERO head-turn toward camera!`,
      });
    } else {
      parts.push({
        text: [
          '[CRITICAL USER FACE IDENTITY LOCK — REAL UPLOADED USER PORTRAIT ATTACHED IMMEDIATELY BELOW]:',
          'THE ATTACHED PORTRAIT PHOTO IS THE REAL USER. You MUST render the model\'s face with 100% recognizable likeness to this exact uploaded user face photo — do NOT replace their face with a generic fashion stock model!',
          'Reproduce their exact eye shape & spacing, nose bridge & tip, lip contour, jawline/cheekbone structure, brow arch, hairstyle & hair parting/length/color from the photo, facial hair (if present), and eyeglasses (if worn in the photo unless overridden by equipped eyewear).',
          isTurnaround
            ? `Maintain this exact user's unmistakable face likeness across 0° front, 45° screen-right quarter, and 90° screen-right side profile on the Top Row; on Bottom-Left (135° Back-Right), Bottom-Center (180° Back), and Bottom-Right (225° Back-Left) render ONLY the rear back of their head & hair silhouette facing away (ZERO front face on rear row), in ${mediumLabel} style with skin tone ${profile.skinToneHex} (MST-${profile.mstLevel}).`
            : `Render this exact user's unmistakable facial identity, expression warmth, and hair from the attached photo at ${angle}° in unified ${mediumLabel} style with skin tone ${profile.skinToneHex} (MST-${profile.mstLevel}).`,
        ].join(' '),
      });
      parts.push({
        inlineData: {
          mimeType: profile.portraitPart.mimeType,
          data: profile.portraitPart.base64Data,
        },
      });
    }
  } else {
    parts.push({
      text: isTurnaround
        ? profile.turnaroundLayout === 'turnaround_3x2'
          ? `[FACE & HAIR IDENTITY LOCK — 6-VIEW 3x2 TURNAROUND]: ${featureSummary} Maintain 100% identical facial features, cranial depth, and ${hairDesc} volume across 0°, 45°, 90° side profile, 135° back-right quarter, 180° straight back, and 225° back-left quarter views in ${mediumLabel} style with exact skin tone ${profile.skinToneHex} (MST-${profile.mstLevel}).`
          : `[FACE & HAIR IDENTITY LOCK — 8-VIEW 4x2 TURNAROUND]: ${featureSummary} Maintain 100% identical facial features, cranial depth, and ${hairDesc} volume across all 8 turnaround angles (0°, 45°, 90°, 135° on top row; 180°, 225°, 270°, 315° on bottom row) in ${mediumLabel} style with exact skin tone ${profile.skinToneHex} (MST-${profile.mstLevel}).`
        : isPureBack || isBackQuarter
          ? `[REAR HEAD & HAIR SILHOUETTE LOCK — ${isPureBack ? '180° BACK' : `${angle === -135 ? 225 : 135}° BACK-QUARTER`} VIEW]: Render ONLY the back of the head and ${hairDesc} in exact color ${profile.hairColorHex} above the nape/neck in skin tone ${profile.skinToneHex} (MST-${profile.mstLevel}). STRICTLY ZERO eyes, ZERO nose, ZERO mouth, ZERO front face!`
          : `[FACE & HAIR IDENTITY LOCK — ${angle}° VIEW]: ${featureSummary} Render calm, natural editorial lookbook expression matching camera angle ${angle}° in ${mediumLabel} style with exact skin tone ${profile.skinToneHex} (MST-${profile.mstLevel}).`,
    });
    if (profile.styleMode === 'stylized_isometric' && profile.characterAnchorPart && !isPureBack && !isBackQuarter) {
      parts.push({
        text: isTurnaround
          ? `[CHARACTER IDENTITY, BODY PROPORTION & ART-STYLE ANCHOR]: Keep the EXACT SAME character face, haircut/length, matte 3D-stylized art style, and ${profile.heightCm}cm/${profile.weightKg}kg 7.5-head full-body build from this reference across ALL 8 FULL-BODY HEAD-TO-SHOE figures on both rows of the 4x2 sheet — ONLY change the outfit to the newly equipped garments and NEVER zoom in or crop legs/shoes on the Top Row.`
          : `[CHARACTER IDENTITY, BODY PROPORTION & ART-STYLE ANCHOR]: Keep the EXACT SAME character face, haircut/length, matte 3D-stylized art style, and ${profile.heightCm}cm/${profile.weightKg}kg 7.5-head body build from this reference — ONLY change the outfit to the newly equipped garments and adjust stance for the weather.`,
      });
      parts.push({
        inlineData: {
          mimeType: profile.characterAnchorPart.mimeType,
          data: profile.characterAnchorPart.base64Data,
        },
      });
    }
  }
}

function buildBaseModelParts(profile, options = {}) {
  const nativeAlpha = Boolean(options?.nativeAlpha);
  const lowResBlueprint = Boolean(options?.lowResBlueprint);
  const parts = [
    {
      text: buildEditorialStyleAndBodyPrompt(
        profile,
        false,
        CUTOUT_STAGE_HEX,
        false,
        null,
        { nativeAlpha }
      ),
    },
  ];
  const poseBlueprintPart = buildServerPoseBlueprintPart(profile);
  if (poseBlueprintPart) {
    parts.push({
      text: '[IMAGE 1 — 8-ANGLE 4x2 POSE, FACING & SCALE BLUEPRINT ONLY]: Copy the exact 4-column × 2-row layout, equal full-body scale, standing posture, and head/torso/foot facing direction from Image 1 across all 8 cells. Discard the neutral grey mannequin appearance and render the specified character identity and studio base attire. Never copy the mannequin\'s body width, height, waist or limb thickness — the body build comes only from the BODY-TYPE PRIORITY block.',
    });
    parts.push({
      inlineData: poseBlueprintPart,
      ...(lowResBlueprint ? { mediaResolution: { level: 'MEDIA_RESOLUTION_LOW' } } : {}),
    });
  }
  appendPortraitParts(parts, profile);
  const viewLabel = profile.turnaroundSheet
    ? profile.turnaroundLayout === 'turnaround_3x2'
      ? 'all 6 turnaround views (3x2 grid: 0°, 45°, 90° on top row; 135°, 180°, 225° on bottom row) with ONE solitary person per panel'
      : 'all 8 turnaround views (4x2 grid: 0°, 45°, 90°, 135° on top row; 180°, 225°, 270°, 315° on bottom row) with ONE solitary person per panel'
    : `${profile.viewAngleDeg ?? DEFAULT_ISO_VIEW_ANGLE}°`;
  parts.push({
    text: [
      '[STUDIO BASE MODEL ATTIRE]:',
      `- Dress the figure (${viewLabel}) in a minimal neutral ecru (#EFECE6) fitted crew-neck cotton studio T-shirt, clean tailored stone-ecru (#DFDBD2) knee-length studio shorts with crisp side seams, and minimal off-white (#EAE7E1) low-profile studio slip-on canvas shoes.`,
      `- ${FOOTWEAR_PAIR_SYMMETRY_LOCK}`,
      '- Keep the silhouette clean and unobstructed so authentic body proportions and MST complexion are unmistakably legible.',
      ...(profile.qcCorrectionHint
        ? [`[MANDATORY CORRECTION DIRECTIVE — FIX DEFECT FROM PREVIOUS GENERATION]: ${profile.qcCorrectionHint}`]
        : []),
      '[OUTPUT DIRECTIVE]: Generate and output the final high-resolution studio lookbook image directly without asking follow-up questions.',
    ].join('\n'),
  });
  return parts;
}

// Internal to the VTON modules (not re-exported by server/vtonService.js).
export {
  NECKLINE_PROMPT_DESCRIPTIONS,
  appendPortraitParts,
  buildBaseModelParts,
  buildEditorialStyleAndBodyPrompt,
  isResolvedSwimwearItem,
};
