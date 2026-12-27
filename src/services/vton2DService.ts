/**
 * vton2DService.ts — public barrel for the 2D VTON service.
 *
 * The implementation lives in responsibility-scoped modules under ./vton2d/*.ts.
 * This file re-exports exactly the original public surface so every existing
 * import path (app, components, server middleware, tests) keeps working unchanged.
 */
export type {
  CanonicalViewerMode,
  ViewerStageMode,
  VtonStyleMode,
  TurnaroundAngleDeg,
  Turnaround360AngleDeg,
  Turnaround360RenderSpec,
  VtonProviderId,
  VtonCacheLayer,
  WeatherMoodKey,
  NormalizedVtonProfile,
  PortraitLookupSources,
  GenderNeutralProfileInput,
  AiVtonSynthesisRequest,
  CachedAiVtonSlice,
  AiVtonHistoryEntry,
  VtonNotificationPopup,
  AiVtonSynthesisOutcome,
  ProgressiveAngleReadyPayload,
  ProgressiveVtonCallbacks,
} from './vton2d/types.ts';
export {
  normalizeViewerMode,
  VTON_STYLE_PREF_STORAGE_KEY,
  VTON_STYLE_PREF_EVENT,
  normalizeVtonStyleMode,
  getStoredVtonStylePreference,
  setStoredVtonStylePreference,
  resolveEffectiveVtonStyleMode,
  normalizeWeatherMoodKey,
} from './vton2d/viewerPreferences.ts';
export {
  TURNAROUND_ANGLES,
  TURNAROUND_360_ANGLES,
  DEFAULT_TURNAROUND_ANGLE,
  normalizeTurnaround360Angle,
  angle360ToSignedScrollDeg,
  resolveSignedAngleScrollState,
  resolve360AngleRenderSpec,
  normalizeTurnaroundAngleDeg,
} from './vton2d/turnaroundAngles.ts';
export type {
  MannequinFloorPlacement,
} from './vton2d/stageGeometry.ts';
export {
  CANONICAL_HUMAN_STATURE_RATIO,
  CANONICAL_FLOOR_BASELINE_RATIO,
  CANONICAL_PORTRAIT_ASPECT_RATIO,
  computeIdealDeviceMannequinScale,
  computeMannequinFloorPlacement,
} from './vton2d/stageGeometry.ts';
export {
  resolveReadOnlyUserPortrait,
  normalizeGenderNeutralProfile,
  computeOutfitComboId,
  resolveGarmentCanonicalImageUrl,
} from './vton2d/profile.ts';
export {
  buildAiVtonCacheKey,
  resolveFittingBodyEstimated,
  trackFlatLayComboVisit,
  peekMemoryAiVtonSlice,
  readCachedAiVtonSlice,
  listCachedAiVtonOutfits,
  deleteCachedAiVtonOutfit,
} from './vton2d/sliceCache.ts';
export type {
  TouchingTwinSplitResult,
} from './vton2d/silhouetteIsolation.ts';
export {
  splitTouchingTwinSilhouettesInBuffer,
  isolateSingleSubjectInSlice,
} from './vton2d/silhouetteIsolation.ts';
export type {
  TurnaroundSliceIntegrityReason,
  TurnaroundSliceIntegrityReport,
} from './vton2d/sliceIntegrity.ts';
export {
  measureOpaqueVerticalBoundsInBuffer,
  computeCoreAnatomicalCenterXInBuffer,
  inspectTurnaroundSliceIntegrityInBuffer,
} from './vton2d/sliceIntegrity.ts';
export type {
  CoreHumanVerticalBounds,
  UniformStaturePlacement,
} from './vton2d/floorBaseline.ts';
export {
  detectCoreHumanVerticalBoundsInBuffer,
  computeUniformStaturePlacement,
} from './vton2d/floorBaseline.ts';
export {
  eraseSheetGridDividerLinesInBuffer,
  scrubCutoutArtifactsInBuffer,
} from './vton2d/artifactScrub.ts';
export type {
  LateralFacingDirection,
  SlicedTurnaroundQcResult,
  LocalTurnaroundRecoveryPlan,
} from './vton2d/lateralFacing.ts';
export {
  detectLateralFacingDirectionInBuffer,
  shouldSwapMirroredAnglePair,
  planLocalTurnaroundDirectionalRecovery,
  evaluateSlicedTurnaroundOrientationQc,
  detectDataUrlLateralFacingDirection,
} from './vton2d/lateralFacing.ts';
export type {
  HorizontalSpan,
  TurnaroundSheetGridDecision,
} from './vton2d/sheetGrid.ts';
export {
  detectRowSubjectClustersInBuffer,
  detectRowHeadClustersInBuffer,
  measureRowCenterForegroundDensityInBuffer,
  resolveTurnaroundRowSplitYInBuffer,
  resolveTurnaroundSheetGridDecisionInBuffer,
} from './vton2d/sheetGrid.ts';
export {
  sliceTurnaround2x2Sheet,
} from './vton2d/sheetSlicer.ts';
export {
  mirrorImageDataUrlHorizontally,
  fetchServerGeminiConfigured,
} from './vton2d/imagePayload.ts';
export type {
  ShowcaseDemoVtonOptions,
} from './vton2d/showcaseDemo.ts';
export {
  INITIAL_DEMO_VTON_ENABLED,
  isDemoVtonShowcaseActive,
  resolveShowcaseCacheKey,
  getShowcaseDemoSheetUrl,
  getShowcaseDemoSliceUrls,
  peekShowcaseDemoVtonSlice,
  loadShowcaseDemoVtonSlices,
} from './vton2d/showcaseDemo.ts';
export {
  buildTurnaround3x2LayoutGuideDataUrl,
} from './vton2d/layoutGuide.ts';
export {
  CHARACTER_IDENTITY_ANCHOR_STORAGE_KEY,
  computeCharacterIdentityAnchorKey,
  getStoredCharacterIdentityAnchor,
} from './vton2d/characterAnchor.ts';
export {
  synthesizeGeminiMultiAngleVton,
} from './vton2d/geminiSynthesis.ts';
export {
  injectGarmentDetailPreservationPrompt,
} from './vton2d/geminiSynthesis.ts';
export {
  synthesizeProgressiveMultiAngleVton,
} from './vton2d/progressiveSynthesis.ts';
export {
  repairSingleVtonAngle,
} from './vton2d/angleRepair.ts';
export type {
  AsyncVtonJobSnapshot,
} from './vton2d/asyncJobQueue.ts';
export {
  getActiveVtonJobFromSession,
  clearActiveVtonJobSession,
  submitAsyncVtonJob,
  pollVtonJobStatus,
  requestVtonViaAsyncQueue,
  resumeActiveVtonJobIfAny,
} from './vton2d/asyncJobQueue.ts';
export type {
  VtonRenderTier,
} from './vton2d/types.ts';
export type {
  VtonSafetyMode,
  VtonPreviewRequest,
  VtonPreviewOutcome,
  VtonPhase0GateMetrics,
  PreviewSynthesisDeps,
} from './vton2d/previewSynthesis.ts';
export {
  resolveVtonRenderTier,
  synthesizeFastVtonPreview,
} from './vton2d/previewSynthesis.ts';
