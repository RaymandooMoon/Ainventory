// Public API of the VTON service. The implementation lives in server/vton/*.js;
// this file only re-exports it so existing imports keep working.

export {
  VTON_MODE,
  VTON_STYLE_PRESET,
  VALID_VTON_STYLE_MODES,
  TURNAROUND_ANGLES,
  VTON_CACHE_DIR,
  SEED_DIR,
  VTON_SLOTS,
  ALL_ISO_VIEW_ANGLES,
  DEFAULT_ISO_VIEW_ANGLE,
  LOCAL_VTON_CACHE_TTL_MS,
  DEFAULT_GEMINI_VTON_MODEL,
  LEGACY_GEMINI_VTON_MODEL,
  FALLBACK_GEMINI_VTON_MODEL,
} from './vton/constants.js';
export {
  resolveTurnaroundSheetImageSize,
  resolveVtonNativeAlphaEnabled,
  resolveTurnaroundThinkingLevel,
  resolveGeminiApiKey,
  resolveVertexAiConfig,
  resolveGeminiModelChain,
} from './vton/config.js';
export {
  normalizeVtonStyleMode,
  normalizeWeatherMood,
  normalizeIsoViewAngleDeg,
  normalizeVtonProfile,
} from './vton/profile.js';
export {
  detectImageMimeType,
  decodeValidatedDataUrl,
  loadGarmentPackshot,
} from './vton/packshot.js';
export {
  resolveEquippedVtonSlots,
} from './vton/slots.js';
export {
  computeVtonHashes,
  sweepLocalVtonDiskCache,
  invalidateVtonCacheEntry,
  invalidateVtonCacheByOwnerPrefix,
  resolveVtonCacheOwnerPrefix,
} from './vton/cache.js';
export {
  resolveGarmentNeckline,
} from './vton/promptParts.js';
export {
  buildCompositeLookParts,
  buildGeminiTryOnPrompt,
} from './vton/compositeLook.js';
export {
  buildServerPoseBlueprintPart,
  buildServerBagPositionGuidePngPart,
} from './vton/guideImages.js';
export {
  resolveEffectiveThinkingLevelForModel,
  buildGeminiImageRequestConfigs,
} from './vton/gemini.js';
export {
  getVtonServiceStatus,
  synthesizeVtonLook,
} from './vton/synthesize.js';
