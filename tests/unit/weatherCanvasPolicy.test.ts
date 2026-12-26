import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isSuppressedIcyStageWeather,
  resolveAppStageWeatherMode,
  resolveOverlayWeather,
  shouldMountWeatherCanvas,
  shouldRenderWeatherOverlay,
} from '../../src/utils/weatherCanvasPolicy.ts';

test('[UPM-STUDIO-02] clear weather mounts no foreground weather canvas', () => {
  assert.equal(shouldMountWeatherCanvas('clear'), false);
});

test('[UPM-STUDIO-02] indoor stages resolve to clear and therefore mount no weather canvas', () => {
  assert.equal(resolveOverlayWeather('rain', true), 'clear');
  assert.equal(shouldMountWeatherCanvas(resolveOverlayWeather('snow', true)), false);
});

test('[UPM-STUDIO-02] non-icy outdoor weather keeps its canvas while snow and coldwave stay clear and sleet becomes rain', () => {
  for (const mode of ['rain', 'wind', 'cloudy', 'heatwave', 'mild', 'forecast', 'realtime'] as const) {
    assert.equal(shouldMountWeatherCanvas(resolveOverlayWeather(mode, false)), true, mode);
  }
  assert.equal(resolveOverlayWeather('snow', false), 'clear');
  assert.equal(resolveOverlayWeather('coldwave', false), 'clear');
  assert.equal(shouldMountWeatherCanvas(resolveOverlayWeather('snow', false)), false);
  assert.equal(shouldMountWeatherCanvas(resolveOverlayWeather('coldwave', false)), false);
  assert.equal(resolveOverlayWeather('sleet', false), 'rain');
  assert.equal(shouldMountWeatherCanvas(resolveOverlayWeather('sleet', false)), true);
});

test('app stage weather policy suppresses icy aliases and maps sleet_freezing to rain', () => {
  assert.equal(isSuppressedIcyStageWeather('snow'), true);
  assert.equal(isSuppressedIcyStageWeather('coldwave'), true);
  assert.equal(isSuppressedIcyStageWeather('blizzard_coldwave'), true);
  assert.equal(isSuppressedIcyStageWeather('frost_morning'), true);
  assert.equal(isSuppressedIcyStageWeather('rain'), false);
  assert.equal(resolveAppStageWeatherMode('snowy_winter'), 'clear');
  assert.equal(resolveAppStageWeatherMode('winter_cold'), 'clear');
  assert.equal(resolveAppStageWeatherMode('sleet_freezing'), 'rain');
  assert.equal(resolveAppStageWeatherMode('typhoon'), 'typhoon');
});

test('[UPM-STUDIO-02] the 2D weather overlay is only a fallback when the three.js stage is unavailable', () => {
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: false, threeStageAvailable: true }), false);
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: false, threeStageAvailable: false }), true);
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: true, threeStageAvailable: false }), false);
});
