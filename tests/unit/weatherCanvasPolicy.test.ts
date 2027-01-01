import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APP_STAGE_ICY_WEATHER_ENABLED,
  resolveAppStageWeather,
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

test('[UPM-STUDIO-02] active outdoor weather keeps its canvas', () => {
  for (const mode of ['rain', 'snow', 'coldwave', 'wind', 'cloudy', 'heatwave', 'mild', 'forecast', 'realtime'] as const) {
    assert.equal(shouldMountWeatherCanvas(resolveOverlayWeather(mode, false)), true, mode);
  }
});

test('snow, sleet and cold over the outfit picture hang on one switch', () => {
  assert.equal(APP_STAGE_ICY_WEATHER_ENABLED, true);
  for (const mode of ['snow', 'coldwave', 'sleet', 'rain', 'wind'] as const) {
    assert.equal(resolveAppStageWeather(mode), mode);
  }
  assert.equal(resolveAppStageWeather('snow', false), 'clear');
  assert.equal(resolveAppStageWeather('coldwave', false), 'clear');
  assert.equal(resolveAppStageWeather('sleet', false), 'rain');
  assert.equal(resolveAppStageWeather('rain', false), 'rain');
});

test('[UPM-STUDIO-02] the 2D weather overlay is only a fallback when the three.js stage is unavailable', () => {
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: false, stageWeatherAvailable: true }), false);
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: false, stageWeatherAvailable: false }), true);
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: true, stageWeatherAvailable: false }), false);
});
