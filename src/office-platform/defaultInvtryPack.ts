/**
 * Default Reference OfficePackManifest (`invtry-exec-pack`) built from our verified
 * 1-Room Executive Triumvirate 2D Pre-Rendered Vertical Slice.
 *
 * Serves both as the live default for `/dev-slice` and as the editable template
 * inside `/office-studio` (Visual Pin & Walkmask Delivery Editor).
 */

import {
  EXEC_CURTAIN_PATCH_UV,
  EXEC_DESK_COFFEE_STEAM_UV,
  EXEC_DESK_PATCH_UVS,
  EXEC_DOOR_PATCH_UV,
  EXEC_DOOR_THRESHOLD_UV,
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_HUDDLE_SPOTS,
  EXEC_INSIDE_FOYER_UV,
  EXEC_LOGO_LIGHT_UV,
  EXEC_OCCLUSION_LAYERS,
  EXEC_OUTSIDE_LANDING_UV,
  EXEC_SCREEN_QUADS,
  EXEC_SUITE_H,
  EXEC_SUITE_W,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  EXEC_WINDOW_CURTAIN_SPOT_UV,
  SUITE_DOORWAY_CORRIDOR_POLY,
  SUITE_INTERIOR_FLOOR_POLY,
  SUITE_OBSTACLE_POLYS,
  SUITE_WINDOW_GLASS_POLY,
} from '../dev-hq/exec-slice/execSuiteSceneData.ts';
import type { OfficePackManifest } from './officePackSchema.ts';

const ASSET_ROOT = '/assets/dev-hq/exec-slice';

export function createDefaultInvtryOfficePack(): OfficePackManifest {
  const depthMap = new Map(EXEC_OCCLUSION_LAYERS.map((o) => [o.id, o.depthV]));

  return {
    schemaVersion: '1.0',
    packId: 'invtry-exec-suite-v1',
    updatedAtIso: '2026-12-09T04:10:00Z',
    tenant: {
      tenantId: 'invtry-hq',
      brandName: 'iNVTRY',
      taglineKo: '임원실 자율 AI 스튜디오',
      taglineEn: 'Executive Autonomous AI Studio',
      cityKey: 'seoul',
      cityNameKo: '서울',
      lat: 37.5665,
      lon: 126.978,
      accentHex: '#D6B889',
    },
    defaultRoomId: 'exec-suite',
    rooms: [
      {
        id: 'exec-suite',
        labelKo: '임원실 (Executive Suite)',
        labelEn: 'Executive Suite',
        width: EXEC_SUITE_W,
        height: EXEC_SUITE_H,
        backdropHex: {
          day: '#F1F2ED',
          noir: '#0E0F12',
        },
        layers: {
          bgDay: `${ASSET_ROOT}/suite-day-closed.webp`,
          bgGolden: `${ASSET_ROOT}/suite-golden-closed.webp`,
          bgNoir: `${ASSET_ROOT}/suite-noir-closed.webp`,
          doorOpenNoir: `${ASSET_ROOT}/door-open-noir.webp`,
          doorOpenDay: `${ASSET_ROOT}/door-open-day.webp`,
          curtainNoir: `${ASSET_ROOT}/curtain-noir.webp`,
          curtainDay: `${ASSET_ROOT}/curtain-day.webp`,
          logoLightNoir: `${ASSET_ROOT}/light-logo-noir.webp`,
          occDoorClosedNoir: `${ASSET_ROOT}/occ-door-wall-closed-noir.webp`,
          occDoorClosedDay: `${ASSET_ROOT}/occ-door-wall-closed-day.webp`,
          occDoorOpenNoir: `${ASSET_ROOT}/occ-door-wall-open-noir.webp`,
          occDoorOpenDay: `${ASSET_ROOT}/occ-door-wall-open-day.webp`,
        },
        windowGlassPoly: SUITE_WINDOW_GLASS_POLY,
        curtainPatchUV: EXEC_CURTAIN_PATCH_UV,
        logoLightUV: EXEC_LOGO_LIGHT_UV,
        walkablePolys: [SUITE_INTERIOR_FLOOR_POLY, SUITE_DOORWAY_CORRIDOR_POLY],
        obstaclePolys: SUITE_OBSTACLE_POLYS,
        activitySpots: {
          espressoUV: EXEC_ESPRESSO_SPOT_UV,
          windowCurtainUV: EXEC_WINDOW_CURTAIN_SPOT_UV,
          huddleUVs: EXEC_HUDDLE_SPOTS,
        },
        portal: {
          id: 'main-auto-door',
          labelKo: '대회의실 연결 자동문',
          targetRoomId: 'boardroom-hallway',
          thresholdUV: EXEC_DOOR_THRESHOLD_UV,
          outsideUV: EXEC_OUTSIDE_LANDING_UV,
          insideUV: EXEC_INSIDE_FOYER_UV,
          doorPatchUV: EXEC_DOOR_PATCH_UV,
          occlusionDepthV: depthMap.get('door-wall') ?? 0.752,
        },
        desks: (['ceo', 'aro', 'cto'] as const).map((did) => ({
          id: did,
          patchUV: EXEC_DESK_PATCH_UVS[did],
          coffeeSteamUV: EXEC_DESK_COFFEE_STEAM_UV[did],
          occlusionDepthV: depthMap.get(`${did}-desk`) ?? 0.58,
          assets: {
            busyNoir: `${ASSET_ROOT}/desk-${did}-busy-noir.webp`,
            busyDay: `${ASSET_ROOT}/desk-${did}-busy-day.webp`,
            nolaptopNoir: `${ASSET_ROOT}/desk-${did}-nolaptop-noir.webp`,
            nolaptopDay: `${ASSET_ROOT}/desk-${did}-nolaptop-day.webp`,
            litNoir: `${ASSET_ROOT}/desk-${did}-lit-noir.webp`,
            occCleanNoir: `${ASSET_ROOT}/occ-${did}-desk-noir.webp`,
            occCleanDay: `${ASSET_ROOT}/occ-${did}-desk-day.webp`,
            occBusyNoir: `${ASSET_ROOT}/occ-${did}-busy-noir.webp`,
            occBusyDay: `${ASSET_ROOT}/occ-${did}-busy-day.webp`,
            occNolaptopNoir: `${ASSET_ROOT}/occ-${did}-nolaptop-noir.webp`,
            occNolaptopDay: `${ASSET_ROOT}/occ-${did}-nolaptop-day.webp`,
          },
        })),
        screenQuads: EXEC_SCREEN_QUADS.map((sq, idx) => ({
          id: `screen-${sq.deskId}-${idx}`,
          deskId: sq.deskId,
          kind: sq.kind,
          quad: sq.quad,
          accentRgb: sq.accentRgb,
        })),
      },
    ],
    agents: EXEC_TRIUMVIRATE_BLUEPRINTS.map((bp) => ({
      id: bp.id,
      deskId: bp.deskId,
      roomId: 'exec-suite',
      spriteKey: bp.spriteKey,
      spriteBasePath: `${ASSET_ROOT}/sprites-v2`,
      name: bp.name,
      nickname: bp.nickname,
      roleKo: bp.roleKo,
      roleEn: bp.roleEn,
      laptopModelKo: bp.laptopModelKo,
      hasDualMonitor: bp.hasDualMonitor,
      portraitSrc: bp.portraitSrc,
      seatUV: bp.seatUV,
      standUV: bp.standUV,
      visitUV: bp.visitUV,
      heightRatio: bp.heightRatio,
      defaultStatusKo: bp.defaultStatusKo,
    })),
  };
}
