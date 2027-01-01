
/**
 * Perspective of each catalog picture, read off the 896 x 1200 file itself.
 * Every number is a fraction of the picture (0,0 = top left), never of the stage.
 */
export interface StageBackgroundScene {
  /** Height where the floor lines meet. */
  readonly horizonY: number;
  /** Farthest visible floor edge; nothing wet or snowy is drawn above it. */
  readonly floorTop: number;
  /** Where the floor lines meet sideways. */
  readonly vanishX: number;
  /** Distance from `vanishX` to the left and right floor edge at `SCENE_FLOOR_ROW`. */
  readonly floorHalf: readonly [number, number];
}

/** Picture row at which `floorHalf` is measured (the sole row of the figure). */
export const SCENE_FLOOR_ROW = 0.9;

export const STAGE_BACKGROUND_SCENES: Readonly<Record<string, StageBackgroundScene>> = {
  s_grand_paris_atelier: { horizonY: 0.62, floorTop: 0.655, vanishX: 0.5, floorHalf: [0.54, 0.54] },
  s_cyber_neon_atelier: { horizonY: 0.51, floorTop: 0.55, vanishX: 0.5, floorHalf: [0.94, 0.94] },
  s_palais_royal_outdoor: { horizonY: 0.612, floorTop: 0.638, vanishX: 0.53, floorHalf: [3, 1.3] },
  s_cyber_megacity_plaza: { horizonY: 0.527, floorTop: 0.579, vanishX: 0.508, floorHalf: [0.53, 0.53] },
  a_hannam_flagship: { horizonY: 0.5, floorTop: 0.565, vanishX: 0.51, floorHalf: [1.48, 1.32] },
  a_cyber_arcade_lounge: { horizonY: 0.47, floorTop: 0.61, vanishX: 0.48, floorHalf: [0.52, 0.58] },
  a_sunset_rooftop: { horizonY: 0.485, floorTop: 0.578, vanishX: 0.5, floorHalf: [0.8, 0.87] },
  a_hannam_terrace_outdoor: { horizonY: 0.49, floorTop: 0.632, vanishX: 0.53, floorHalf: [0.64, 0.78] },
  a_cyber_neon_alley: { horizonY: 0.649, floorTop: 0.669, vanishX: 0.51, floorHalf: [0.58, 0.58] },
  b_seoul_cafe_terrace: { horizonY: 0.515, floorTop: 0.585, vanishX: 0.55, floorHalf: [1.9, 0.82] },
  b_brick_courtyard: { horizonY: 0.545, floorTop: 0.573, vanishX: 0.52, floorHalf: [4, 2.5] },
  b_minimal_loft_window: { horizonY: 0.515, floorTop: 0.648, vanishX: 0.5, floorHalf: [0.68, 0.68] },
  b_stone_courtyard_outdoor: { horizonY: 0.528, floorTop: 0.585, vanishX: 0.5, floorHalf: [0.82, 0.83] },
  b_seoul_plaza_outdoor: { horizonY: 0.544, floorTop: 0.56, vanishX: 0.48, floorHalf: [1.3, 4] },
  c_atelier_plaster: { horizonY: 0.515, floorTop: 0.642, vanishX: 0.525, floorHalf: [0.87, 1.04] },
  c_concrete_gallery: { horizonY: 0.505, floorTop: 0.545, vanishX: 0.495, floorHalf: [1.02, 1.13] },
  c_oak_dressing_room: { horizonY: 0.53, floorTop: 0.653, vanishX: 0.48, floorHalf: [0.5, 0.68] },
  c_stone_boutique: { horizonY: 0.56, floorTop: 0.7, vanishX: 0.38, floorHalf: [0.31, 0.62] },
};

/** A picture nobody measured (a member's own place): only the strip by the feet counts as floor. */
export const UNKNOWN_BACKGROUND_SCENE: StageBackgroundScene = {
  horizonY: 0.5,
  floorTop: 0.74,
  vanishX: 0.5,
  floorHalf: [1.6, 1.6],
};

export function getStageBackgroundScene(id: string | null | undefined): StageBackgroundScene {
  return (id && STAGE_BACKGROUND_SCENES[id]) || UNKNOWN_BACKGROUND_SCENE;
}


export interface FractionRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Scene in stage fractions, for a picture that covers `picture` of the stage. */
export function projectSceneToStage(
  scene: StageBackgroundScene,
  picture: FractionRect,
  soleY: number
): { horizonY: number; floorTop: number; vanishX: number; floorHalf: [number, number] } {
  const horizonY = picture.y + picture.h * scene.horizonY;
  // Half width grows in a straight line from the horizon, so it is carried over to the sole row.
  const grow =
    ((soleY - horizonY) / (picture.h * (SCENE_FLOOR_ROW - scene.horizonY))) * picture.w;
  const half = (v: number) => Math.max(0.2, v * Math.max(0.1, grow));
  return {
    horizonY: Math.min(horizonY, soleY - 0.08),
    floorTop: Math.min(picture.y + picture.h * scene.floorTop, soleY - 0.02),
    vanishX: picture.x + picture.w * scene.vanishX,
    floorHalf: [half(scene.floorHalf[0]), half(scene.floorHalf[1])],
  };
}
