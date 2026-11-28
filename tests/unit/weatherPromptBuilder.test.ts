import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { disposeMediaPipeLandmarker } from '../../src/services/skinToneAnalyzer.ts';
import {
  CUTOUT_STAGE_BACKDROP_HEX,
  buildTurnaroundAnglePromptDirective,
  buildWeatherPosePromptDirectives,
  normalizeRawWeatherToContext,
  resolveEffectiveWeather,
  selectOptimalStudioKeyHex,
} from '../../src/services/weatherPromptBuilder.ts';

describe('Phase 6: Weather Prompt Builder, Studio Key Hex & MediaPipe Lifecycle', () => {
  it('selects collision-safe studio backdrop hex when equipped garments match #94A3B8', () => {
    assert.equal(selectOptimalStudioKeyHex([]), CUTOUT_STAGE_BACKDROP_HEX);
    assert.equal(selectOptimalStudioKeyHex(['#1D1D1F', '#FFFFFF']), CUTOUT_STAGE_BACKDROP_HEX);
    const shifted = selectOptimalStudioKeyHex(['#94A3B8']);
    assert.notEqual(shifted, CUTOUT_STAGE_BACKDROP_HEX);
    assert.notEqual(shifted, '#B38368');
    assert.match(shifted, /^#[0-9A-Fa-f]{6}$/);

    // Classic grey blazer + white shirt + blue denim + white sneakers must NEVER pick skin-adjacent terracotta (#B38368)
    const classicOutfitKey = selectOptimalStudioKeyHex([
      { slot: 'outer', category: 'outer', colorHex: '#9A9EA4', colorName: '라이트 그레이', name: '라이트 그레이 울 싱글 블레이저' },
      { slot: 'top', category: 'top', colorHex: '#F7F7F5', colorName: '화이트', name: '화이트 크리스프 포플린 셔츠' },
      { slot: 'bottom', category: 'bottom', colorHex: '#6F8BA4', colorName: '미드 블루', name: '미드 블루 워시드 스트레이트 데님' },
      { slot: 'shoes', category: 'shoes', colorHex: '#F5F5F3', colorName: '화이트', name: '화이트 풀그레인 레더 코트 스니커즈' },
    ]);
    assert.equal(classicOutfitKey, '#8E6F9E');
  });

  it('normalizes raw weather inputs and resolves coldwave, heatwave, rain, and snow accurately', () => {
    const coldCtx = normalizeRawWeatherToContext({ mode: 'realtime', temperature: -7, windSpeed: 24 });
    assert.equal(resolveEffectiveWeather(coldCtx), 'coldwave');

    const hotCtx = normalizeRawWeatherToContext({ mode: 'realtime', temperature: 33 });
    assert.equal(resolveEffectiveWeather(hotCtx), 'heatwave');

    const rainCtx = normalizeRawWeatherToContext({ weatherCode: 63, temperature: 14 });
    assert.equal(resolveEffectiveWeather(rainCtx), 'rain');

    const snowCtx = normalizeRawWeatherToContext('눈');
    assert.equal(resolveEffectiveWeather(snowCtx), 'snow');
  });

  it('locks 45° and all turnaround angles to horizontal eye-to-waist full-body framing', () => {
    const rainDirectives = buildWeatherPosePromptDirectives('rain');
    assert.match(rainDirectives.poseDirective, /WIDE-OPEN/);
    assert.match(
      rainDirectives.headroomPrompt,
      /Eye-to-waist level, straight-on horizontal camera, zero tilt/
    );
    assert.match(rainDirectives.headroomPrompt, /10% bottom margin/);

    const angle45 = buildTurnaroundAnglePromptDirective(45);
    const angle135 = buildTurnaroundAnglePromptDirective(135);
    const angle180 = buildTurnaroundAnglePromptDirective(180);
    const angle225 = buildTurnaroundAnglePromptDirective(225);
    assert.match(angle45, /45/);
    assert.match(angle135, /135/);
    assert.match(angle135, /BACK-RIGHT/i);
    assert.match(angle225, /225/);
    assert.match(angle225, /BACK-LEFT/i);
    assert.notEqual(angle135, angle180);
    assert.notEqual(angle225, angle180);
    assert.notEqual(angle135, angle225);
  });

  it('exports disposeMediaPipeLandmarker and safely resets singleton state when idle', async () => {
    await assert.doesNotReject(async () => {
      await disposeMediaPipeLandmarker();
    });
  });
});
