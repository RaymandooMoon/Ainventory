import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  MARBLE_HOLLOW_LIGHT_GLSL,
  MARBLE_RIM_FLOOR_DARK,
  MARBLE_RIM_FLOOR_LIGHT,
  MARBLE_RIM_LIGHT_SIDE_DARK,
  MARBLE_RIM_PEAK,
  MARBLE_WALL_FLOOR_LIGHT,
  MARBLE_WALL_PEAK,
  marbleRimLight,
  marbleWallShade,
} from '../../src/components/auth/marbleClothLight.ts';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const sceneSource = fs.readFileSync(
  path.join(repoRoot, 'src/components/auth/loginThreeScenes.ts'),
  'utf8'
);

// 화면에서 본 빛 방향이에요 (SILK_CLOTH_FRAG의 L1.xy).
const LIGHT_LEN = Math.hypot(-2.6, 3.8);
const LIGHT_X = -2.6 / LIGHT_LEN;
const LIGHT_Y = 3.8 / LIGHT_LEN;

/** 구슬 둘레를 한 바퀴 돌며 잰 세기의 중심이에요. 반지름 1인 원 위에서 구슬 중심까지의 거리(0 ~ 1). */
function ringCentre(strength: (along: number) => number): { x: number; y: number; dist: number } {
  let sum = 0;
  let sx = 0;
  let sy = 0;
  const steps = 720;
  for (let i = 0; i < steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const s = strength(dx * LIGHT_X + dy * LIGHT_Y);
    sum += s;
    sx += s * dx;
    sy += s * dy;
  }
  return { x: sx / sum, y: sy / sum, dist: Math.hypot(sx, sy) / sum };
}

describe('오목한 자리의 빛은 구슬 둘레에 놓여요', () => {
  it('예전 식은 밝은 자리의 중심이 구슬 오른쪽 아래로 밀려요', () => {
    for (const dark of [0, 1]) {
      const old = ringCentre(
        (along) => 0.5 * dark + (1 - 0.5 * dark) * Math.pow(Math.max(0.0001, Math.min(1, Math.max(0, -along))), 1.25)
      );
      assert.ok(old.dist > 0.15, `dark ${dark}: ${old.dist}`);
      assert.ok(old.x > 0 && old.y < 0, '오른쪽 아래');
    }
  });

  it('가장자리 빛의 중심은 구슬에서 반지름의 5% 안에 있어요', () => {
    for (const dark of [0, 0.5, 1]) {
      const now = ringCentre((along) => marbleRimLight(along, dark));
      assert.ok(now.dist < 0.05, `dark ${dark}: ${now.dist}`);
    }
  });

  it('마주 보는 두 점의 빛은 6% 넘게 다르지 않고, 밝은 화면에서는 같아요', () => {
    for (let along = 0; along <= 1.0001; along += 0.05) {
      assert.equal(marbleRimLight(along, 0), marbleRimLight(-along, 0));
      const near = marbleRimLight(along, 1);
      const far = marbleRimLight(-along, 1);
      assert.ok(near >= far);
      assert.ok(near - far <= 2 * MARBLE_RIM_LIGHT_SIDE_DARK * MARBLE_RIM_PEAK + 1e-9);
    }
  });

  it('마주 보는 두 점의 그늘은 같아요', () => {
    for (const dark of [0, 0.5, 1]) {
      for (let along = 0; along <= 1.0001; along += 0.05) {
        assert.equal(marbleWallShade(along, dark), marbleWallShade(-along, dark));
      }
      assert.ok(ringCentre((along) => marbleWallShade(along, dark)).dist < 1e-9);
    }
  });

  it('고른 고리가 아니에요: 빛 축 위가 가장 밝고, 그늘은 그 옆이 가장 짙어요', () => {
    for (const dark of [0, 1]) {
      assert.ok(marbleRimLight(1, dark) > marbleRimLight(0, dark) + 0.1);
      assert.ok(marbleRimLight(-1, dark) > marbleRimLight(0, dark) + 0.1);
      assert.ok(marbleWallShade(0, dark) > marbleWallShade(1, dark) + 0.05);
      for (let along = -1; along <= 1.0001; along += 0.1) {
        const rim = marbleRimLight(along, dark);
        const wall = marbleWallShade(along, dark);
        assert.ok(rim >= 0 && rim <= 1, `rim ${rim}`);
        assert.ok(wall >= 0 && wall <= 1, `wall ${wall}`);
      }
    }
    assert.equal(marbleRimLight(0, 1), MARBLE_RIM_FLOOR_DARK);
    assert.equal(marbleRimLight(0, 0), MARBLE_RIM_FLOOR_LIGHT);
    // 옆쪽 빛이 축 위의 절반보다 어두우면 두 덩어리로 갈라져 보여요.
    for (const dark of [0, 1]) assert.ok(marbleRimLight(0, dark) > marbleRimLight(1, dark) * 0.55);
    assert.equal(marbleWallShade(1, 0), MARBLE_WALL_FLOOR_LIGHT);
    assert.equal(marbleWallShade(0, 1), MARBLE_WALL_PEAK);
  });

  it('셰이더가 같은 식을 써요', () => {
    assert.ok(sceneSource.includes('${MARBLE_HOLLOW_LIGHT_GLSL}'));
    assert.ok(sceneSource.includes('pitRimCatch = pitRimRing * marbleRimLight(alongLight, uThemeDark);'));
    assert.ok(sceneSource.includes('marbleWallShade(alongLight, uThemeDark) *'));
    assert.ok(sceneSource.includes('float alongLight = dot(mDir, lightDir2D);'));
    assert.ok(sceneSource.includes('vec3 L1 = normalize(vec3(-2.6 + lightMove.x, 3.8 + lightMove.y, 4.6));'));
    assert.ok(
      MARBLE_HOLLOW_LIGHT_GLSL.includes(
        `mix(mix(${MARBLE_RIM_FLOOR_LIGHT}, ${MARBLE_RIM_FLOOR_DARK}, themeDark), ${MARBLE_RIM_PEAK}, along * along)`
      )
    );
    assert.ok(MARBLE_HOLLOW_LIGHT_GLSL.includes(`(1.0 + ${MARBLE_RIM_LIGHT_SIDE_DARK} * themeDark * along)`));
    assert.ok(
      MARBLE_HOLLOW_LIGHT_GLSL.includes(
        `mix(${MARBLE_WALL_FLOOR_LIGHT} * (1.0 - themeDark), ${MARBLE_WALL_PEAK}, 1.0 - along * along)`
      )
    );
  });

  it('한쪽으로 밀린 빛과 그늘이 셰이더에 남아 있지 않아요', () => {
    for (const gone of ['rimFacingLight', 'wallAwayFromLight', 'causticOffset', 'shadowOffset']) {
      assert.ok(!sceneSource.includes(gone), gone);
    }
    assert.ok(sceneSource.includes('float shadowMask = exp(-mDist2 / (mR2 * 1.48)) * min(1.5, mPress);'));
    assert.ok(sceneSource.includes('float causticCore = exp(-mDist2 / (mR2 * 0.78)) * uMarbleOpacity * uMarbleGlass;'));
  });
});
