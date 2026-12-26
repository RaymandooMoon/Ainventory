/**
 * 구슬 둘레의 오목한 자리에 드는 빛과 그늘의 세기예요. 순수 계산이에요.
 * 조각 셰이더(SILK_CLOTH_FRAG)는 MARBLE_HOLLOW_LIGHT_GLSL을 그대로 넣어 쓰고, 단위 테스트는 아래 함수를 써요.
 *
 * along = 구슬에서 그 점을 보는 방향과 화면에서 본 빛 방향의 내적이에요 (-1 ~ 1, 1 = 빛이 오는 쪽).
 * 예전에는 빛 반대쪽(오른쪽 아래)에만 밝은 빛을 넣어서, 밝은 자리가 구슬 옆으로 밀려 보였어요.
 * 지금은 along의 제곱을 써요. 마주 보는 두 점의 세기가 같아서 밝은 자리의 중심이 구슬에 놓여요.
 * 빛이 지나가는 축 위는 밝고 그 옆은 은은해서, 고른 고리가 아니라 비단에 비친 빛으로 보여요.
 */

/** 빛 축 위에서 가장자리 빛의 세기예요. */
export const MARBLE_RIM_PEAK = 0.9;
/** 빛 축을 벗어난 쪽에 남기는 빛이에요. 이 값이 작으면 양쪽에 두 덩어리로 갈라져 보여요. */
export const MARBLE_RIM_FLOOR_DARK = 0.72;
export const MARBLE_RIM_FLOOR_LIGHT = 0.55;
/**
 * 어두운 화면에서 빛이 오는 쪽을 조금 더 밝히는 양이에요.
 * 천의 실제 기울기 때문에 빛 반대쪽 벽이 조금 더 밝게 나와요. 그만큼만 되돌려요.
 */
export const MARBLE_RIM_LIGHT_SIDE_DARK = 0.06;
/** 안쪽 벽 그늘이 가장 짙은 곳(빛 축의 옆쪽)의 세기예요. */
export const MARBLE_WALL_PEAK = 0.8;
/** 밝은 화면에서 빛 축 위에 남기는 그늘이에요. 어두운 화면은 0이에요. */
export const MARBLE_WALL_FLOOR_LIGHT = 0.72;

/** 오목한 자리 가장자리에 걸리는 빛 (0 ~ 1). */
export function marbleRimLight(along: number, themeDark: number): number {
  const floor = MARBLE_RIM_FLOOR_LIGHT + (MARBLE_RIM_FLOOR_DARK - MARBLE_RIM_FLOOR_LIGHT) * themeDark;
  const even = floor + (MARBLE_RIM_PEAK - floor) * along * along;
  return even * (1 + MARBLE_RIM_LIGHT_SIDE_DARK * themeDark * along);
}

/** 오목한 자리 안쪽 벽의 그늘 (0 ~ 1). 마주 보는 두 점이 같아요. */
export function marbleWallShade(along: number, themeDark: number): number {
  const floor = MARBLE_WALL_FLOOR_LIGHT * (1 - themeDark);
  return floor + (MARBLE_WALL_PEAK - floor) * (1 - along * along);
}

const glslFloat = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/** 위 두 함수와 같은 계산이에요. 셰이더가 이 글자를 그대로 넣어요. */
export const MARBLE_HOLLOW_LIGHT_GLSL = /* glsl */ `
  float marbleRimLight(float along, float themeDark) {
    float even = mix(mix(${glslFloat(MARBLE_RIM_FLOOR_LIGHT)}, ${glslFloat(MARBLE_RIM_FLOOR_DARK)}, themeDark), ${glslFloat(MARBLE_RIM_PEAK)}, along * along);
    return even * (1.0 + ${glslFloat(MARBLE_RIM_LIGHT_SIDE_DARK)} * themeDark * along);
  }

  float marbleWallShade(float along, float themeDark) {
    return mix(${glslFloat(MARBLE_WALL_FLOOR_LIGHT)} * (1.0 - themeDark), ${glslFloat(MARBLE_WALL_PEAK)}, 1.0 - along * along);
  }
`;
