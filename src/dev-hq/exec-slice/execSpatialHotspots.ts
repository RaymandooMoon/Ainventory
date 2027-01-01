/**
 * Track C — Direct spatial affordance hit-testing on the pre-rendered 2-room canvas.
 * Lets users click directly on the panoramic window (toggle curtains), espresso coffee bar
 * (trigger break / focus), or the Boardroom OLED War Room wall (open live monitor).
 */
import type { RoomId } from './boardroomSceneData.ts';
import type { UVPoint, UVRect } from './execSuiteSceneData.ts';

export type SpatialInteractiveZone = 'window' | 'coffee-bar' | 'oled-wall';

const EXEC_WINDOW_POLY: readonly UVPoint[] = [
  { u: 0.242, v: 0.366 },
  { u: 0.466, v: 0.132 },
  { u: 0.466, v: 0.365 },
  { u: 0.242, v: 0.562 },
];

const EXEC_COFFEE_BAR_RECT: UVRect = {
  u1: 0.655,
  v1: 0.410,
  u2: 0.770,
  v2: 0.580,
};

const BOARDROOM_OLED_RECT: UVRect = {
  u1: 0.555,
  v1: 0.245,
  u2: 0.710,
  v2: 0.480,
};

function pointInPoly(u: number, v: number, poly: readonly UVPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].u;
    const yi = poly[i].v;
    const xj = poly[j].u;
    const yj = poly[j].v;
    const intersect =
      yi > v !== yj > v && u < ((xj - xi) * (v - yi)) / ((yj - yi) || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInRect(u: number, v: number, rect: UVRect): boolean {
  return u >= rect.u1 && u <= rect.u2 && v >= rect.v1 && v <= rect.v2;
}

export function hitTestSpatialInteractiveZone(
  roomId: RoomId,
  u: number,
  v: number
): SpatialInteractiveZone | null {
  if (pointInPoly(u, v, EXEC_WINDOW_POLY)) return 'window';
  if (roomId === 'exec-suite' && pointInRect(u, v, EXEC_COFFEE_BAR_RECT)) return 'coffee-bar';
  if (roomId === 'boardroom-suite' && pointInRect(u, v, BOARDROOM_OLED_RECT)) return 'oled-wall';
  return null;
}

export const SPATIAL_ZONE_HINT_KO: Readonly<Record<SpatialInteractiveZone, string>> = Object.freeze({
  window: '창문 클릭 · 커튼 열기/닫기',
  'coffee-bar': '커피바 클릭 · 임원 커피 브레이크',
  'oled-wall': 'OLED 워룸 클릭 · 모니터 열기',
});

export const SPATIAL_ZONE_HINT_EN: Readonly<Record<SpatialInteractiveZone, string>> = Object.freeze({
  window: 'Click window · open/close curtains',
  'coffee-bar': 'Click coffee bar · coffee break',
  'oled-wall': 'Click OLED wall · open monitor',
});

export function spatialZoneHint(zone: SpatialInteractiveZone, locale: 'ko' | 'en' = 'ko'): string {
  return locale === 'en' ? SPATIAL_ZONE_HINT_EN[zone] : SPATIAL_ZONE_HINT_KO[zone];
}
