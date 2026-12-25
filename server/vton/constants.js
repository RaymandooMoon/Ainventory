// Shared VTON constants: modes, slots, enum vocabularies, limits, model ids.
// Split out of server/vtonService.js (W3); server/vtonService.js re-exports the public API.

import path from 'node:path';
import { DATA_DIR, ROOT_DIR } from '../db.js';
import { NANO_BANANA_3_MODEL } from '../geminiClient.js';
import { FOOTWEAR_PAIR_SYMMETRY_LOCK } from '../../src/services/weatherPromptBuilder.ts';

export const VTON_MODE = '2d-vton';

export const VTON_STYLE_PRESET = 'photorealistic';

export const VALID_VTON_STYLE_MODES = new Set(['photorealistic', 'stylized_isometric']);

export const TURNAROUND_ANGLES = Object.freeze([0, 45, 90, 135, 180, 225, 270, 315]);

const LEGACY_SHEET_6_ANGLES = Object.freeze([0, 45, 90, 135, 180, 225]);

const rawVtonCacheDir = process.env.VTON_CACHE_DIR ? process.env.VTON_CACHE_DIR.trim() : '';
export const VTON_CACHE_DIR = rawVtonCacheDir
  ? path.resolve(rawVtonCacheDir)
  : path.join(DATA_DIR, 'vton-cache');

export const SEED_DIR = path.join(ROOT_DIR, 'public', 'seed');

export const VTON_SLOTS = Object.freeze([
  'outer',
  'outer_mid',
  'top',
  'top_mid',
  'onepiece',
  'dress',
  'bottom',
  'shoes',
  'accessory',
  'acc_umbrella',
  'acc_belt',
  'acc_head',
  'acc_eyes',
  'acc_neck',
  'acc_hand_left',
  'acc_hand_right',
  'acc_wrist_left',
  'acc_wrist_right',
  'jwl_neck',
  'jwl_ear_left',
  'jwl_ear_right',
  'jwl_wrist_left',
  'jwl_wrist_right',
  'jwl_ring_left',
  'jwl_ring_right',
  'jwl_brooch',
  'headwear',
  'neckwear',
  'gloves',
  'socks',
  'underwear_top',
  'underwear',
]);

const VTON_SLOT_SET = new Set(VTON_SLOTS);

export const ALL_ISO_VIEW_ANGLES = Object.freeze([45, 0, -45, -90, -135, 180, 135, 90]);

export const DEFAULT_ISO_VIEW_ANGLE = 0;

// Layering order for prompt clarity (from head/inner to outer/extremities/jewelry)
const PROMPT_SLOT_ORDER = Object.freeze([
  'headwear',
  'acc_head',
  'acc_eyes',
  'jwl_ear_left',
  'jwl_ear_right',
  'onepiece',
  'underwear_top',
  'underwear',
  'top',
  'top_mid',
  'dress',
  'acc_belt',
  'bottom',
  'outer_mid',
  'outer',
  'jwl_brooch',
  'neckwear',
  'acc_neck',
  'jwl_neck',
  'acc_wrist_left',
  'acc_wrist_right',
  'jwl_wrist_left',
  'jwl_wrist_right',
  'gloves',
  'acc_hand_left',
  'acc_hand_right',
  'jwl_ring_left',
  'jwl_ring_right',
  'socks',
  'shoes',
  'accessory',
  'acc_umbrella',
]);

const STANDALONE_TOP_PLACEMENT_DIRECTIVE =
  'worn as the SOLE OUTERMOST upper-body garment over the torso with FULL shoulders, chest, sleeves, and cuffs 100% uncovered and directly visible — ZERO jacket, ZERO blazer, ZERO cardigan, ZERO coat, and ZERO extra layer worn over it';

const ANATOMICAL_SLOT_PLACEMENT_DIRECTIVES = Object.freeze({
  top: 'worn as the innermost base top over the torso (collar/cuffs peeking cleanly beneath any mid-layer or outerwear)',
  top_mid:
    'worn as the 2nd mid-layer cardigan or tailored vest/knit cleanly OVER [TOP] and UNDER [OUTER_MID]/[OUTER]',
  outer_mid:
    'worn as the 3rd mid-outerwear blazer/blouson/jacket cleanly OVER [TOP]/[TOP_MID] (and beneath [OUTER] coat if also equipped)',
  outer:
    'worn as the outermost overcoat/trench/padding cleanly OVER all inner [TOP], [TOP_MID], and [OUTER_MID] layers',
  shoes: `worn cleanly on BOTH feet with full soles visible on the floor. ${FOOTWEAR_PAIR_SYMMETRY_LOCK}`,
  accessory: 'carried naturally in hand or slung cleanly over the shoulder',
  acc_umbrella:
    'WIDE-OPEN full-canopy umbrella held high above the model’s head with one hand and tilted ~15° backward so the entire face, hairstyle, and full-body outfit remain 100% unobstructed and brightly lit (NEVER hold a closed, folded, or rolled-up umbrella; keep >=14% headroom clearance above the open canopy top)',
  acc_belt: 'threaded neatly through the waist belt loops at the natural waistline',
  acc_head: 'worn naturally atop the crown of the head',
  acc_eyes: 'worn cleanly across the bridge of the nose and eyes',
  acc_neck: 'draped or tied neatly around the neck and collar',
  acc_hand_left:
    'worn specifically on the model’s LEFT hand ONLY (respecting left/right glove asymmetry if a different glove or bare hand is on the right)',
  acc_hand_right:
    'worn specifically on the model’s RIGHT hand ONLY (respecting left/right glove asymmetry if a different glove or bare hand is on the left)',
  acc_wrist_left:
    'strapped specifically around the model’s LEFT wrist (allowing a different watch or bracelet on the right wrist)',
  acc_wrist_right:
    'strapped specifically around the model’s RIGHT wrist (allowing a different watch or bracelet on the left wrist)',
  jwl_neck: 'resting naturally along the collarbone and neckline',
  jwl_ear_left: 'worn specifically on the model’s LEFT earlobe/helix',
  jwl_ear_right: 'worn specifically on the model’s RIGHT earlobe/helix',
  jwl_wrist_left: 'worn specifically around the model’s LEFT wrist',
  jwl_wrist_right: 'worn specifically around the model’s RIGHT wrist',
  jwl_ring_left: 'worn specifically on a finger of the model’s LEFT hand',
  jwl_ring_right: 'worn specifically on a finger of the model’s RIGHT hand',
  jwl_brooch: 'pinned cleanly onto the left chest lapel or upper bodice',
  socks: 'worn cleanly on BOTH ankles/calves peeking naturally above the shoe collar and beneath the trouser hem',
  underwear_top:
    'worn neatly as the upper intimates / inner-top layer over the bust/chest (displayed directly as a tasteful fashion editorial lookbook piece when no outer top/dress covers it)',
  underwear:
    'worn neatly as the lower intimates / foundation layer at the hips (displayed directly as a tasteful luxury intimates editorial lookbook piece when no outer bottom/dress covers it, or showing contrast waistband when sagging fit is active)',
});

const SLOT_ALIAS_MAP = Object.freeze({
  coat: 'outer',
  jacket: 'outer',
  outerwear: 'outer',
  blazer: 'outer',
  mid_outer: 'outer_mid',
  outermid: 'outer_mid',
  mid_top: 'top_mid',
  topmid: 'top_mid',
  shirt: 'top',
  knit: 'top',
  upper: 'top',
  swimwear: 'onepiece',
  swimsuit: 'onepiece',
  bikini: 'onepiece',
  rashguard: 'onepiece',
  swim_trunks: 'onepiece',
  jumpsuit: 'onepiece',
  gown: 'onepiece',
  skirt: 'bottom',
  pants: 'bottom',
  trousers: 'bottom',
  lower: 'bottom',
  footwear: 'shoes',
  sneakers: 'shoes',
  bag: 'accessory',
  bags: 'accessory',
  acc: 'accessory',
  umbrella: 'acc_umbrella',
  parasol: 'acc_umbrella',
  innerwear: 'underwear',
  lingerie: 'underwear',
  boxers: 'underwear',
  boxer_briefs: 'underwear',
  woven_boxers: 'underwear',
  briefs: 'underwear',
  seamless_underwear: 'underwear',
  lace_underwear: 'underwear',
  thong_underwear: 'underwear',
  underwear_top: 'underwear_top',
  inner_top: 'underwear_top',
  camisole: 'underwear_top',
  nubra: 'underwear_top',
  adhesive_bra: 'underwear_top',
  street_crew_socks: 'socks',
  sheer_socks: 'socks',
  no_show_socks: 'socks',
  belt: 'acc_belt',
  eyewear: 'acc_eyes',
  sunglasses: 'acc_eyes',
  glasses: 'acc_eyes',
  watch: 'acc_wrist_left',
  jewelry: 'jwl_neck',
  necklace: 'jwl_neck',
  earring: 'jwl_ear_left',
  bracelet: 'jwl_wrist_left',
  ring: 'jwl_ring_left',
  brooch: 'jwl_brooch',
  hat: 'headwear',
  cap: 'headwear',
  scarf: 'neckwear',
  muffler: 'neckwear',
  tie: 'neckwear',
  glove: 'gloves',
  sock: 'socks',
  legwear: 'socks',
});

const VALID_PERSONAL_COLORS = new Set([
  'spring_warm',
  'summer_cool',
  'autumn_warm',
  'winter_cool',
]);

const VALID_BODY_SHAPES = new Set([
  'slim',
  'standard_balanced',
  'upper_developed',
  'lower_developed',
  'muscular',
]);

const VALID_FRAME_PRESETS = new Set(['feminine', 'masculine', 'androgynous', 'custom']);

const VALID_ARCHETYPES = new Set([
  'hourglass',
  'inverted_triangle',
  'pear',
  'apple',
  'rectangle',
  'athletic',
  'petite',
  'plus_size',
]);

const VALID_CHEST_FORMS = new Set(['flat', 'pectoral', 'contoured', 'full_bust']);

const VALID_UNDERTONES = new Set(['cool', 'neutral', 'warm', 'olive']);

const VALID_HAIR_STYLES = new Set([
  'buzz_shaved',
  'pixie_short',
  'straight_bob',
  'long_straight',
  'soft_wavy',
  'loose_curly',
  'type4_coily_afro',
  'box_braids_locs',
  'hijab_headwrap',
]);

const VALID_FACIAL_HAIR = new Set([
  'none',
  'stubble',
  'mustache',
  'goatee',
  'short_boxed_beard',
  'full_beard',
]);

const VALID_HEAD_SHAPES = new Set(['oval', 'round', 'square', 'heart', 'long']);

const VALID_EYE_SHAPES = new Set([
  'almond',
  'monolid',
  'hooded',
  'deep_set',
  'upturned',
  'round',
]);

const DEFAULT_SCALES_BY_SHAPE = Object.freeze({
  slim: { shoulderScale: 0.94, waistScale: 0.88, hipScale: 0.94 },
  standard_balanced: { shoulderScale: 1.0, waistScale: 1.0, hipScale: 1.0 },
  upper_developed: { shoulderScale: 1.1, waistScale: 0.97, hipScale: 0.97 },
  lower_developed: { shoulderScale: 0.96, waistScale: 0.98, hipScale: 1.09 },
  muscular: { shoulderScale: 1.12, waistScale: 0.94, hipScale: 1.02 },
});

const PERSONAL_COLOR_DESCRIPTIONS = Object.freeze({
  spring_warm: 'warm golden-ivory luminous undertone (Spring Warm palette harmony)',
  summer_cool: 'soft rose-neutral cool muted undertone (Summer Cool palette harmony)',
  autumn_warm: 'calm warm beige-ochre rich undertone (Autumn Warm palette harmony)',
  winter_cool: 'crisp neutral-cool clear high-contrast undertone (Winter Cool palette harmony)',
});

const BODY_SHAPE_DESCRIPTIONS = Object.freeze({
  slim: 'lean, slender vertical frame with narrow waist and light limb volume',
  standard_balanced: 'balanced, natural classic editorial proportions across shoulders, waist, and hips',
  upper_developed: 'structured broader shoulder line tapering cleanly toward a neat waist and straight hip line',
  lower_developed: 'relaxed narrower shoulder line with fuller grounded hip and thigh silhouette',
  muscular: 'athletic toned frame with defined shoulder structure, firm torso, and tapered waist',
});

const MAX_PACKSHOT_FILE_BYTES = 4 * 1024 * 1024;

 // 4MB max for disk garment packshots
const MAX_DATA_URL_BYTES = 5 * 1024 * 1024;

 // 5MB max for inline data URLs
const GEMINI_TIMEOUT_MS = 90000;

const MAX_TOTAL_SYNTHESIS_MS = 120000;

const MAX_MEM_CACHE = 32;

const MAX_DISK_CACHE = 120;

const DEFAULT_LOCAL_VTON_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export const LOCAL_VTON_CACHE_TTL_MS =
  Number(process.env.VTON_LOCAL_CACHE_TTL_MS) > 0
    ? Number(process.env.VTON_LOCAL_CACHE_TTL_MS)
    : DEFAULT_LOCAL_VTON_CACHE_TTL_MS;

const CACHE_SCHEMA_VERSION = 'v30-nano-banana-3-native-alpha';

export const DEFAULT_GEMINI_VTON_MODEL = NANO_BANANA_3_MODEL;

export const LEGACY_GEMINI_VTON_MODEL = 'gemini-nano-banana-2.1';

export const FALLBACK_GEMINI_VTON_MODEL = 'gemini-3.1-flash-lite-image';

const CUTOUT_STAGE_HEX = '#94A3B8';

const VALID_SHEET_IMAGE_SIZES = new Set(['1K', '2K', '4K', '8K']);

const VALID_THINKING_LEVELS = new Set(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']);

// Internal to the VTON modules (not re-exported by server/vtonService.js).
export {
  ANATOMICAL_SLOT_PLACEMENT_DIRECTIVES,
  BODY_SHAPE_DESCRIPTIONS,
  CACHE_SCHEMA_VERSION,
  CUTOUT_STAGE_HEX,
  DEFAULT_SCALES_BY_SHAPE,
  GEMINI_TIMEOUT_MS,
  LEGACY_SHEET_6_ANGLES,
  MAX_DATA_URL_BYTES,
  MAX_DISK_CACHE,
  MAX_MEM_CACHE,
  MAX_PACKSHOT_FILE_BYTES,
  MAX_TOTAL_SYNTHESIS_MS,
  PERSONAL_COLOR_DESCRIPTIONS,
  PROMPT_SLOT_ORDER,
  SLOT_ALIAS_MAP,
  STANDALONE_TOP_PLACEMENT_DIRECTIVE,
  VALID_ARCHETYPES,
  VALID_BODY_SHAPES,
  VALID_CHEST_FORMS,
  VALID_EYE_SHAPES,
  VALID_FACIAL_HAIR,
  VALID_FRAME_PRESETS,
  VALID_HAIR_STYLES,
  VALID_HEAD_SHAPES,
  VALID_PERSONAL_COLORS,
  VALID_SHEET_IMAGE_SIZES,
  VALID_THINKING_LEVELS,
  VALID_UNDERTONES,
  VTON_SLOT_SET,
};
