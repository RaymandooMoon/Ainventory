import assert from 'node:assert/strict';
import { it } from 'node:test';
import * as office from '../../src/dev-hq/officeWeatherShadowOverlay.ts';
import {
  getCurrentWeatherSurfaceState,
  previewScenarioWeatherSurface,
  syncLiveWeatherSurface,
} from '../../src/utils/weatherSurfaceTheme.ts';

it('shows clear night after a storm and restores the live reading', () => {
  const live = syncLiveWeatherSurface({ weatherCode: 3, isDay: true, tempC: 9 });
  previewScenarioWeatherSurface('thunderstorm');
  const night = previewScenarioWeatherSurface('clear_night');
  assert.equal(night.surface, 'clear_night');
  assert.equal(night.timePhase, 'night');
  assert.equal(night.labelKo, '맑은 밤');
  assert.equal(night.labelEn, 'Clear Night');
  const restored = previewScenarioWeatherSurface('live');
  assert.equal(restored.surface, live.surface);
  assert.equal(restored.tempC, 9);
});

it('cycles through distinct office surfaces and labels without replacing live weather', () => {
  const live = syncLiveWeatherSurface({ weatherCode: 3, isDay: true, tempC: 9 });
  const states = office.officeWeatherPresets.map(key => office.resolveOfficeWeather(key, live));
  assert.deepEqual(states.map(state => state.surface), [
    'cloudy_overcast', 'clear_day', 'golden_hour', 'yellow_dust', 'rain',
    'sunshower', 'snow', 'fog_mist', 'thunderstorm', 'clear_night',
  ]);
  assert.equal(new Set(states.map(state => state.labelKo)).size, 10);
  assert.equal(new Set(states.map(state => state.labelEn)).size, 10);
  assert.equal(getCurrentWeatherSurfaceState(), live);

  const updated = syncLiveWeatherSurface({ weatherCode: 3, isDay: true, tempC: 12 });
  assert.equal(office.resolveOfficeWeather(office.officeWeatherPresets[9], updated).surface, 'clear_night');
  assert.equal(office.resolveOfficeWeather(office.officeWeatherPresets[0], updated), updated);
});
