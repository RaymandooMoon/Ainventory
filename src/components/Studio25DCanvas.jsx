import { memo } from 'react';
import { normalizeViewerMode } from '../services/vton2DService.ts';
import Studio2DFittingViewer from './Studio2DFittingViewer.jsx';
import './Studio2DFittingViewer.css';

/**
 * Compatibility wrapper delegating `#studio-25d-canvas` directly to `Studio2DFittingViewer`.
 * Defensively normalizes any legacy 3D / 2.5D props (`mode`, `viewMode`, `renderMode`,
 * `cameraPreset`, `presetNonce`, `onUserOrbit`, `gender`) to `'2d-vton'`.
 */
const Studio25DCanvas = memo(
  /** @param {{ isDemoShowcaseOutfitEquipped?: boolean, onLookAlbumNotice?: (message: string) => void, [key: string]: unknown }} props */
  function Studio25DCanvas({
  slots,
  renderResult,
  theme = 'light',
  skinProfile,
  bodySpec,
  user = null,
  avatarSpec = null,
  avatarConfigHash = null,
  viewAngleDeg,
  onViewAngleChange,
  weather,
  dayTarget = 'today',
  scenarioKey,
  weatherLookNonce = 0,
  stageFooter = null,
  locationLabel,
  onOpenWeatherPopup,
  weatherPopupOpen = false,
  recommendations = [],
  activeRecId = null,
  activeLookIdx = 0,
  lookStyleConfig = null,
  selectedVariantByLook = null,
  isActiveVariantCustomEdited = false,
  onApplyRecommendation,
  onSelectLookVariant,
  onAiLookGenerated,
  activeSlotKey,
  onSelectSlot,
  onUnequipSlot,
  onRestoreHistorySlots,
  onQuickSelectPreset,
  onOpenSkinToneModal,
  onOpenBodyModal,
  stageBackgroundId,
  lightingPreset,
  lightingIntensity,
  placeBackdrop = null,
  onUpdatePlaceBackdropBlur,
  placeMapAdjusterOpen = false,
  onTogglePlaceMapAdjuster,
  onClosePlaceMapAdjuster,
  onSelectPlaceMapSpot,
  onChangePlaceBackdropHeading,
  onResetPlaceMapSpot,
  onOpenBackgroundPicker,
  onRequestPremiumFeature,
  onOpenMobileDrawer,
  onOpenAddGarment,
  mobileDrawerOpen = false,
  lang,
  forceRefresh = false,
  forceRefreshNonce = 0,
  mode,
  viewMode,
  renderMode,
  legacyMode,
  cameraPreset,
  presetNonce,
  onUserOrbit,
  gender,
  saggingFit = false,
  topTuckMode = 'auto',
  onTopTuckModeChange,
  stylingPref = null,
  onUpdateStylingPref,
  selectedPlace = null,
  outfitSaveBar = null,
  isProvisionalInitialSlots = false,
  isDemoShowcaseOutfitEquipped = true,
  isSharedCloset = false,
  openableClosetKeys = null,
  onLookAlbumNotice = undefined,
}) {
  const normalizedMode = normalizeViewerMode(legacyMode ?? mode ?? viewMode ?? renderMode);

  return (
    <Studio2DFittingViewer
      slots={slots}
      renderResult={renderResult}
      theme={theme}
      skinProfile={skinProfile}
      bodySpec={bodySpec}
      user={user}
      avatarSpec={avatarSpec}
      avatarConfigHash={avatarConfigHash}
      viewAngleDeg={viewAngleDeg}
      onViewAngleChange={onViewAngleChange}
      weather={weather}
      dayTarget={dayTarget}
      scenarioKey={scenarioKey}
      weatherLookNonce={weatherLookNonce}
      stageFooter={stageFooter}
      locationLabel={locationLabel}
      onOpenWeatherPopup={onOpenWeatherPopup}
      weatherPopupOpen={weatherPopupOpen}
      recommendations={recommendations}
      activeRecId={activeRecId}
      activeLookIdx={activeLookIdx}
      lookStyleConfig={lookStyleConfig}
      selectedVariantByLook={selectedVariantByLook}
      isActiveVariantCustomEdited={isActiveVariantCustomEdited}
      onApplyRecommendation={onApplyRecommendation}
      onSelectLookVariant={onSelectLookVariant}
      onAiLookGenerated={onAiLookGenerated}
      activeSlotKey={activeSlotKey}
      onSelectSlot={onSelectSlot}
      onUnequipSlot={onUnequipSlot}
      onRestoreHistorySlots={onRestoreHistorySlots}
      onQuickSelectPreset={onQuickSelectPreset}
      onOpenSkinToneModal={onOpenSkinToneModal}
      onOpenBodyModal={onOpenBodyModal}
      stageBackgroundId={stageBackgroundId}
      lightingPreset={lightingPreset}
      lightingIntensity={lightingIntensity}
      placeBackdrop={placeBackdrop}
      onUpdatePlaceBackdropBlur={onUpdatePlaceBackdropBlur}
      placeMapAdjusterOpen={placeMapAdjusterOpen}
      onTogglePlaceMapAdjuster={onTogglePlaceMapAdjuster}
      onClosePlaceMapAdjuster={onClosePlaceMapAdjuster}
      onSelectPlaceMapSpot={onSelectPlaceMapSpot}
      onChangePlaceBackdropHeading={onChangePlaceBackdropHeading}
      onResetPlaceMapSpot={onResetPlaceMapSpot}
      onOpenBackgroundPicker={onOpenBackgroundPicker}
      onRequestPremiumFeature={onRequestPremiumFeature}
      onOpenMobileDrawer={onOpenMobileDrawer}
      onOpenAddGarment={onOpenAddGarment}
      mobileDrawerOpen={mobileDrawerOpen}
      lang={lang}
      forceRefresh={forceRefresh}
      forceRefreshNonce={forceRefreshNonce}
      legacyMode={normalizedMode}
      cameraPreset={cameraPreset}
      presetNonce={presetNonce}
      onUserOrbit={onUserOrbit}
      gender={gender}
      saggingFit={saggingFit}
      topTuckMode={topTuckMode}
      onTopTuckModeChange={onTopTuckModeChange}
      stylingPref={stylingPref}
      onUpdateStylingPref={onUpdateStylingPref}
      selectedPlace={selectedPlace}
      outfitSaveBar={outfitSaveBar}
      isProvisionalInitialSlots={isProvisionalInitialSlots}
      isDemoShowcaseOutfitEquipped={isDemoShowcaseOutfitEquipped}
      isSharedCloset={isSharedCloset}
      openableClosetKeys={openableClosetKeys}
      onLookAlbumNotice={onLookAlbumNotice}
    />
  );
});

export default Studio25DCanvas;
