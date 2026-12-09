import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  CLAY_MODULAR_WORKSTATIONS,
  computeExpandableBoardroomSeats,
  PIXEL_MODULAR_WORKSTATIONS,
} from '../../src/dev-hq/isometricModularHqRenderer.ts';
import { computeShellNoirAlpha } from '../../src/dev-hq/officeWeatherShadowOverlay.ts';
import type { WeatherSurfaceState } from '../../src/utils/weatherSurfaceTheme.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function makeWeather(overrides: Partial<WeatherSurfaceState>): WeatherSurfaceState {
  return {
    surface: 'clear_day',
    rim: 'soft-matte',
    veil: 'crystal-clear',
    particles: 'none',
    accent: 'none',
    dustOverlay: 'none',
    severity: 'light',
    timePhase: 'day',
    labelKo: '맑음',
    labelEn: 'Clear',
    tempC: 21,
    cityName: 'Seoul',
    pm10: 25,
    dustUgM3: 12,
    disabled: false,
    updatedAt: 1733659200000,
    ...overrides,
  };
}

test('computeShellNoirAlpha transitions smoothly from Daylight-White (0.0) to Sunset to OLED Noir (1.0)', () => {
  const noon = new Date('2026-12-08T12:30:00');
  const sunsetMid = new Date('2026-12-08T18:05:00');
  const lateNight = new Date('2026-12-08T21:30:00');

  assert.equal(computeShellNoirAlpha(makeWeather({ surface: 'clear_day', timePhase: 'day' }), noon), 0);
  const sunsetAlpha = computeShellNoirAlpha(makeWeather({ surface: 'clear_day', timePhase: 'day' }), sunsetMid);
  assert.ok(sunsetAlpha > 0.2 && sunsetAlpha < 0.8, `Expected mid-sunset alpha, got ${sunsetAlpha}`);
  assert.equal(computeShellNoirAlpha(makeWeather({ surface: 'clear_day', timePhase: 'day' }), lateNight), 1);
  assert.equal(computeShellNoirAlpha(makeWeather({ surface: 'golden_hour', timePhase: 'golden' }), noon), 0.56);
  assert.equal(computeShellNoirAlpha(makeWeather({ surface: 'clear_night', timePhase: 'night' }), noon), 1);
});

test('computeExpandableBoardroomSeats scales cleanly across 16 -> 24 -> 32+ seats for Pixel and 3D Clay', () => {
  for (const skin of ['pixel-tycoon', 'clay-diorama'] as const) {
    const s16 = computeExpandableBoardroomSeats(16, skin);
    const s24 = computeExpandableBoardroomSeats(24, skin);
    const s32 = computeExpandableBoardroomSeats(32, skin);

    assert.equal(s16.length, 16);
    assert.equal(s24.length, 24);
    assert.equal(s32.length, 32);
    assert.ok(s16.every((s) => s.ring === 'primary'));
    assert.equal(s32.filter((s) => s.ring === 'outer').length, 8);
  }
  assert.equal(PIXEL_MODULAR_WORKSTATIONS.length, 16);
  assert.equal(CLAY_MODULAR_WORKSTATIONS.length, 16);
});

test('ops/company/roster.json persists unique self-authored appearance rationales for all 16 AI employees', () => {
  const roster = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'ops/company/roster.json'), 'utf8'));
  const all = [...(roster.executives || []), ...(roster.departments || [])];
  assert.equal(all.length, 16);

  const seenKo = new Set<string>();
  for (const member of all) {
    assert.equal(member.character?.selfAuthoredAppearance, true);
    assert.equal(typeof member.character?.appearanceChoiceKo, 'string');
    assert.ok(member.character.appearanceChoiceKo.length > 40);
    assert.equal(typeof member.character?.appearanceChoiceEn, 'string');
    assert.ok(member.character.appearanceChoiceEn.length > 40);
    assert.equal(seenKo.has(member.character.appearanceChoiceKo), false);
    seenKo.add(member.character.appearanceChoiceKo);
  }
});

test('all 64 Dual-Shell 2K tiles, 32 portraits, and 160 dual-walk bespoke sprites exist on disk', () => {
  for (const shellKey of ['pixel-day', 'pixel-night', 'clay-day', 'clay-night']) {
    assert.equal(
      fs.existsSync(path.join(REPO_ROOT, `public/assets/dev-hq/shell-16/${shellKey}/preview.webp`)),
      true
    );
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        assert.equal(
          fs.existsSync(path.join(REPO_ROOT, `public/assets/dev-hq/shell-16/${shellKey}/tile_r${r}_c${c}.webp`)),
          true
        );
      }
    }
  }

  const slugs = [
    'anchor', 'mirror', 'forge', 'prism', 'aegis', 'canvas', 'vault', 'voxel',
    'ledger', 'conduit', 'runway', 'pulse', 'bridge', 'spark', 'weaver', 'gavel',
  ];
  for (const skin of ['pixel', 'clay']) {
    for (const slug of slugs) {
      assert.equal(fs.existsSync(path.join(REPO_ROOT, `public/assets/dev-hq/portraits/${skin}/${slug}.webp`)), true);
      for (const suffix of ['', '-seated', '-seated-back', '-walk', '-walk-handsfree']) {
        assert.equal(
          fs.existsSync(path.join(REPO_ROOT, `public/assets/dev-hq/sprites/${skin}/${slug}${suffix}.webp`)),
          true
        );
      }
    }
  }
});

test('officeDoorsAndRouting routes inter-room trips strictly through doorway portals and opens doors on proximity', async () => {
  const { buildDoorwayWaypoints, computeDoorOpenRatios, getOfficeDoorsForSkin, sampleDoorwayPolyline } =
    await import('../../src/dev-hq/officeDoorsAndRouting.ts');

  for (const skin of ['pixel-tycoon', 'clay-diorama'] as const) {
    const doors = getOfficeDoorsForSkin(skin);
    assert.ok(doors.some((d) => d.kind === 'auto-sliding'), 'expected automatic sliding doors');
    assert.ok(doors.some((d) => d.kind === 'manual-swing'), 'expected manual hinged swing doors');

    const route = buildDoorwayWaypoints({ u: 0.33, v: 0.71 }, 'EXEC_ARO', { u: 0.79, v: 0.69 }, 'PANTRY', skin);
    assert.ok(route.length >= 7, `expected multi-segment doorway route, got ${route.length}`);

    const mid = sampleDoorwayPolyline(route, 0.5);
    assert.ok(mid.u > 0 && mid.u < 1 && mid.v > 0 && mid.v < 1);

    const ratiosAtDoor = computeDoorOpenRatios(doors, [{ u: doors[0].u, v: doors[0].v }]);
    assert.equal(ratiosAtDoor.get(doors[0].id), 1);

    const ratiosFar = computeDoorOpenRatios(doors, [{ u: 0.01, v: 0.01 }]);
    assert.equal(ratiosFar.get(doors[0].id), 0);
  }
});
