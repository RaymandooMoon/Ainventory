import assert from 'node:assert/strict';
import test from 'node:test';
import {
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

test('[UPM-STUDIO-02] the 2D weather overlay is only a fallback when the three.js stage is unavailable', () => {
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: false, threeStageAvailable: true }), false);
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: false, threeStageAvailable: false }), true);
  assert.equal(shouldRenderWeatherOverlay({ canReturnToCharacter: true, threeStageAvailable: false }), false);
});
