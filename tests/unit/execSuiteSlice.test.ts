// [UPM-OPS-06] Spatial AI HQ Multi-Room Walkmask, A* Routing & 1-6 Dynamic Agent Autonomous Life Unit Tests
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARDROOM_EXTRA_SEATS,
  BOARDROOM_OBSTACLE_POLYS,
  BOARDROOM_OUTSIDE_LANDING_UV,
  BOARDROOM_SEATS,
  BOARDROOM_WINDOW_CURTAIN_SPOT_UV,
  buildBoardroomWalkmaskGrid,
  isBoardroomPointWalkable,
  resolveBoardroomSeat,
  type RoomId,
} from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import {
  createAgentFromBlueprint,
  createInitialExecutiveAgents,
  dispatchExecutiveAction,
  recallAllToExecSuite,
  stepExecutiveAutonomousLife,
  triggerBoardroomCouncilAll,
  type MultiRoomNavGrids,
} from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import {
  buildSuiteWalkmaskGrid,
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_HUDDLE_SPOTS,
  EXEC_OUTSIDE_LANDING_UV,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  EXEC_WINDOW_CURTAIN_SPOT_UV,
  findWalkmaskPath,
  isPointWalkable,
  pointInPolygon,
  SUITE_OBSTACLE_POLYS,
} from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

test('[UPM-OPS-06] ExecSuiteSlice: all stand points, window curtain spot, espresso bar, huddle spots, and outside landing are strictly walkable', () => {
  for (const bp of EXEC_TRIUMVIRATE_BLUEPRINTS) {
    assert.equal(isPointWalkable(bp.standUV.u, bp.standUV.v), true, `${bp.nickname} standUV must be walkable`);
    assert.equal(isPointWalkable(bp.visitUV.u, bp.visitUV.v), true, `${bp.nickname} visitUV must be walkable`);
  }
  assert.equal(isPointWalkable(EXEC_ESPRESSO_SPOT_UV.u, EXEC_ESPRESSO_SPOT_UV.v), true, 'Espresso bar spot must be walkable');
  assert.equal(isPointWalkable(EXEC_WINDOW_CURTAIN_SPOT_UV.u, EXEC_WINDOW_CURTAIN_SPOT_UV.v), true, 'Window curtain spot must be walkable');
  assert.equal(isPointWalkable(EXEC_OUTSIDE_LANDING_UV.u, EXEC_OUTSIDE_LANDING_UV.v), true, 'Outside landing must be walkable');
  for (const spot of EXEC_HUDDLE_SPOTS) {
    assert.equal(isPointWalkable(spot.u, spot.v), true, `Huddle spot (${spot.u}, ${spot.v}) must be walkable`);
  }
});

test('[UPM-OPS-06] BoardroomSlice: all 3 executive stand points, window spot, and doorway landing are walkable and A* routes never cross the travertine table', () => {
  const brGrid = buildBoardroomWalkmaskGrid();
  assert.equal(
    isBoardroomPointWalkable(BOARDROOM_OUTSIDE_LANDING_UV.u, BOARDROOM_OUTSIDE_LANDING_UV.v),
    true,
    'Boardroom outside landing must be walkable'
  );
  assert.equal(
    isBoardroomPointWalkable(BOARDROOM_WINDOW_CURTAIN_SPOT_UV.u, BOARDROOM_WINDOW_CURTAIN_SPOT_UV.v),
    true,
    'Boardroom curtain spot must be walkable'
  );
  for (const [execId, spec] of Object.entries(BOARDROOM_SEATS)) {
    assert.equal(
      isBoardroomPointWalkable(spec.standUV.u, spec.standUV.v),
      true,
      `Boardroom ${execId} standUV must be walkable`
    );
    const path = findWalkmaskPath(brGrid, BOARDROOM_OUTSIDE_LANDING_UV, spec.standUV);
    assert.ok(path.length >= 2, `Boardroom door -> ${execId} must produce a valid path`);
    for (let i = 0; i < path.length - 1; i += 1) {
      const a = path[i];
      const b = path[i + 1];
      for (let s = 1; s < 10; s += 1) {
        const u = a.u + ((b.u - a.u) * s) / 10;
        const v = a.v + ((b.v - a.v) * s) / 10;
        for (const obs of BOARDROOM_OBSTACLE_POLYS) {
          assert.equal(
            pointInPolygon(u, v, obs),
            false,
            `Boardroom route to ${execId} crossed the conference table at (${u.toFixed(3)}, ${v.toFixed(3)})`
          );
        }
      }
    }
  }
});

test('[UPM-OPS-06] ExecSuiteSlice: A* walkmask routes NEVER intersect any baked desk or espresso counter', () => {
  const grid = buildSuiteWalkmaskGrid();
  const routes = [
    { name: 'CEO->Espresso', from: EXEC_TRIUMVIRATE_BLUEPRINTS[0].standUV, to: EXEC_ESPRESSO_SPOT_UV },
    { name: 'ARO->DoorOutside', from: EXEC_TRIUMVIRATE_BLUEPRINTS[1].standUV, to: EXEC_OUTSIDE_LANDING_UV },
    { name: 'CTO->WindowCurtain', from: EXEC_TRIUMVIRATE_BLUEPRINTS[2].standUV, to: EXEC_WINDOW_CURTAIN_SPOT_UV },
    { name: 'CTO->CEO', from: EXEC_TRIUMVIRATE_BLUEPRINTS[2].standUV, to: EXEC_TRIUMVIRATE_BLUEPRINTS[0].standUV },
  ];

  for (const r of routes) {
    const path = findWalkmaskPath(grid, r.from, r.to);
    assert.ok(path.length >= 2, `${r.name} must produce valid path`);
    for (let i = 0; i < path.length - 1; i += 1) {
      const a = path[i];
      const b = path[i + 1];
      for (let s = 1; s < 10; s += 1) {
        const u = a.u + ((b.u - a.u) * s) / 10;
        const v = a.v + ((b.v - a.v) * s) / 10;
        for (const obs of SUITE_OBSTACLE_POLYS) {
          assert.equal(
            pointInPolygon(u, v, obs),
            false,
            `${r.name} crossed a baked furniture obstacle at (${u.toFixed(3)}, ${v.toFixed(3)})`
          );
        }
      }
    }
  }
});

test('[UPM-OPS-06] AutonomousLife: cross-room laptop meeting walks exec-suite -> boardroom-suite (seated) -> back to exec-suite restoring laptop', () => {
  const grids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };
  const agents = createInitialExecutiveAgents(42);
  const aro = agents[1];
  const transfers: string[] = [];

  dispatchExecutiveAction(
    aro,
    grids,
    resolveBoardroomSeat(aro.bp.id).standUV,
    'MEETING_LAPTOP_OUT',
    '대회의실 다녀올게요',
    '노트북 지참 이동',
    { carryingLaptop: true, targetRoomId: 'boardroom-suite', holdSec: 2.0 }
  );
  assert.equal(aro.deskState, 'nolaptop', 'Desk must switch to empty mat when laptop is carried out');
  assert.equal(aro.carryingLaptop, true);

  let curtains = false;
  let reachedBoardroomSeat = false;
  for (let i = 0; i < 650; i += 1) {
    stepExecutiveAutonomousLife(
      agents,
      grids,
      0.05,
      {
        weather: 'clear',
        solarHour: 14,
        curtainsClosed: curtains,
        setCurtainsClosed: (c) => {
          curtains = c;
        },
        pushLog: () => {},
        onRoomTransfer: (ag, from: RoomId, to: RoomId) => {
          transfers.push(`${ag.bp.nickname}:${from}->${to}`);
        },
      },
      () => 0.9
    );
    if (aro.roomId === 'boardroom-suite' && aro.seatedInBoardroom) {
      reachedBoardroomSeat = true;
    }
    if (reachedBoardroomSeat && aro.roomId === 'exec-suite' && aro.activity === 'SEATED') {
      break;
    }
  }

  assert.equal(reachedBoardroomSeat, true, 'Executive must enter boardroom-suite and sit in their assigned boardroom chair');
  assert.ok(transfers.includes('Mirror:exec-suite->boardroom-suite'), 'Portal handoff to boardroom-suite must fire');
  assert.ok(transfers.includes('Mirror:boardroom-suite->exec-suite'), 'Portal handoff back to exec-suite must fire');
  assert.equal(aro.roomId, 'exec-suite');
  assert.equal(aro.activity, 'SEATED');
  assert.notEqual(aro.deskState, 'nolaptop', 'Laptop must be restored back onto desk after returning');
  assert.equal(aro.deskProps.notebook, true, 'Returning from a boardroom meeting should place meeting notebook on desk');
});

test('[UPM-OPS-06] AutonomousLife: Triumvirate Boardroom Council dispatches all 3 executives to boardroom seats and recall returns all 3', () => {
  const grids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };
  const agents = createInitialExecutiveAgents(99);
  triggerBoardroomCouncilAll(agents, grids, () => {});

  for (let i = 0; i < 360; i += 1) {
    stepExecutiveAutonomousLife(
      agents,
      grids,
      0.05,
      {
        weather: 'clear',
        solarHour: 20,
        curtainsClosed: false,
        setCurtainsClosed: () => {},
        pushLog: () => {},
      },
      () => 0.9
    );
  }
  assert.equal(
    agents.every((a) => a.roomId === 'boardroom-suite' && a.seatedInBoardroom),
    true,
    'All 3 executives must arrive and seat themselves in the Grand Boardroom'
  );

  recallAllToExecSuite(agents, grids, () => {});
  for (let i = 0; i < 380; i += 1) {
    stepExecutiveAutonomousLife(
      agents,
      grids,
      0.05,
      {
        weather: 'clear',
        solarHour: 20,
        curtainsClosed: false,
        setCurtainsClosed: () => {},
        pushLog: () => {},
      },
      () => 0.9
    );
  }
  assert.equal(
    agents.every((a) => a.roomId === 'exec-suite' && a.activity === 'SEATED' && a.deskState !== 'nolaptop'),
    true,
    'All 3 executives must walk back to exec-suite and restore their desk laptops'
  );
});

test('[UPM-OPS-06] AutonomousLife: executives autonomously close curtains when severe yellow_dust arrives', () => {
  const grid = buildSuiteWalkmaskGrid();
  const agents = createInitialExecutiveAgents(7);
  agents[0].timer = 0.01;
  let curtains = false;
  const logs: string[] = [];
  for (let i = 0; i < 350; i += 1) {
    stepExecutiveAutonomousLife(
      agents,
      grid,
      0.05,
      {
        weather: 'yellow_dust',
        solarHour: 14,
        curtainsClosed: curtains,
        setCurtainsClosed: (c) => {
          curtains = c;
        },
        pushLog: (_nick, reason) => logs.push(reason),
      },
      () => 0.1
    );
  }
  assert.equal(curtains, true, 'An executive should autonomously walk to the window and close curtains during yellow_dust');
  assert.ok(logs.some((l) => l.includes('커튼')), 'Decision log should record autonomous curtain action');
});

test('[UPM-OPS-06] Dynamic 1-6 Agents: BOARDROOM_EXTRA_SEATS stand points are walkable and 6 agents step safely across both rooms', () => {
  for (const [idx, seat] of BOARDROOM_EXTRA_SEATS.entries()) {
    assert.equal(
      isBoardroomPointWalkable(seat.standUV.u, seat.standUV.v),
      true,
      `BOARDROOM_EXTRA_SEATS[${idx}].standUV must be walkable`
    );
  }

  const grids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };
  const core = createInitialExecutiveAgents(21);
  const extraBlueprints = [
    {
      ...EXEC_TRIUMVIRATE_BLUEPRINTS[0],
      id: 'exec-ops',
      deskId: 'none' as const,
      nickname: 'Flux',
      roleBadge: 'OPS',
      slotType: 'boardroom-seat' as const,
      seatUV: BOARDROOM_EXTRA_SEATS[0].seatUV,
      standUV: BOARDROOM_EXTRA_SEATS[0].standUV,
      visitUV: BOARDROOM_EXTRA_SEATS[0].standUV,
    },
    {
      ...EXEC_TRIUMVIRATE_BLUEPRINTS[1],
      id: 'exec-data',
      deskId: 'none' as const,
      nickname: 'Lumen',
      roleBadge: 'DATA',
      slotType: 'boardroom-seat' as const,
      seatUV: BOARDROOM_EXTRA_SEATS[1].seatUV,
      standUV: BOARDROOM_EXTRA_SEATS[1].standUV,
      visitUV: BOARDROOM_EXTRA_SEATS[1].standUV,
    },
    {
      ...EXEC_TRIUMVIRATE_BLUEPRINTS[2],
      id: 'exec-roam',
      deskId: 'none' as const,
      nickname: 'Shield',
      roleBadge: 'QA',
      slotType: 'lounge-roam' as const,
      seatUV: EXEC_HUDDLE_SPOTS[3],
      standUV: EXEC_HUDDLE_SPOTS[3],
      visitUV: EXEC_HUDDLE_SPOTS[4],
    },
  ];
  const extras = extraBlueprints.map((bp, i) => createAgentFromBlueprint(bp, 3 + i, () => 0.55));
  const sixAgents = [...core, ...extras];
  assert.equal(sixAgents.length, 6);
  assert.equal(extras[0].roomId, 'boardroom-suite');
  assert.equal(extras[0].seatedInBoardroom, true);
  assert.equal(extras[2].roomId, 'exec-suite');

  for (let step = 0; step < 240; step += 1) {
    stepExecutiveAutonomousLife(
      sixAgents,
      grids,
      0.05,
      {
        weather: 'clear',
        solarHour: 15,
        curtainsClosed: false,
        setCurtainsClosed: () => {},
        pushLog: () => {},
      },
      () => 0.45
    );
  }
  for (const ag of sixAgents) {
    assert.ok(Number.isFinite(ag.u) && Number.isFinite(ag.v), `${ag.bp.id} position must stay finite`);
    assert.ok(ag.u >= 0 && ag.u <= 1 && ag.v >= 0 && ag.v <= 1);
  }
});

import {
  clampCameraFocus,
  computeAnchoredZoom,
  computeBaseScale,
  computePinchUpdate,
  computeStageRect,
  type StageContentBounds,
} from '../../src/office-platform/stageCameraMath.ts';

const SLICE_BOUNDS: StageContentBounds = {
  stageW: 1344,
  stageH: 756,
  contentWFrac: 0.70,
  contentHFrac: 0.94,
  defaultFocusU: 0.50,
  defaultFocusV: 0.51,
  padX: 0.96,
  padY: 0.94,
};

test('[UPM-OPS-06] StageCameraMath: content-aware mobile fit centers room ~1.4x larger than naive width fit without clipping', () => {
  const vpW = 393;
  const vpH = 670;
  const naiveScale = Math.min((vpW * 0.98) / 1344, (vpH * 0.94) / 756);
  const contentScale = computeBaseScale(vpW, vpH, SLICE_BOUNDS);
  assert.ok(contentScale > naiveScale * 1.35, `Portrait contentScale (${contentScale}) should be >1.35x naive (${naiveScale})`);

  const rect = computeStageRect(vpW, vpH, { zoom: 1.0, focusU: 0.50, focusV: 0.51 }, SLICE_BOUNDS);
  const roomCenterX = rect.ox + 0.50 * rect.drawW;
  assert.ok(Math.abs(roomCenterX - vpW * 0.5) < 0.5, 'Room must stay horizontally centered');
  // Architectural building content occupies u in [0.187, 0.818] -> must fit completely inside [0, vpW]
  const buildingLeft = rect.ox + 0.187 * rect.drawW;
  const buildingRight = rect.ox + 0.818 * rect.drawW;
  assert.ok(buildingLeft > 8 && buildingRight < vpW - 8, `Building [${buildingLeft.toFixed(1)}, ${buildingRight.toFixed(1)}] must stay unclipped inside 0..${vpW}`);
});

test('[UPM-OPS-06] StageCameraMath: zero-size viewports and near-zero pinch distance never produce NaN or Infinity', () => {
  assert.ok(Number.isFinite(computeBaseScale(0, 0, SLICE_BOUNDS)));
  assert.ok(Number.isFinite(computeBaseScale(-10, Number.NaN, SLICE_BOUNDS)));

  const zeroRect = computeStageRect(0, 0, { zoom: 1, focusU: 0.5, focusV: 0.51 }, SLICE_BOUNDS);
  assert.ok(Number.isFinite(zeroRect.ox) && Number.isFinite(zeroRect.oy) && Number.isFinite(zeroRect.drawW));

  const zeroClamp = clampCameraFocus(0.2, 0.2, 0, 0, 1.0, SLICE_BOUNDS);
  assert.equal(zeroClamp.focusU, 0.5);
  assert.equal(zeroClamp.focusV, 0.51);

  const zeroPinch = computePinchUpdate(
    393,
    670,
    { zoom: 1.2, focusU: 0.5, focusV: 0.51 },
    196,
    335,
    0,
    200,
    340,
    120,
    SLICE_BOUNDS,
    0.85,
    3.6
  );
  assert.ok(Number.isFinite(zeroPinch.zoom) && Number.isFinite(zeroPinch.focusU) && Number.isFinite(zeroPinch.focusV));
  assert.equal(zeroPinch.zoom, 1.2);
});

test('[UPM-OPS-06] StageCameraMath: dynamic pan clamping prevents corner shove at 1.0x and unlocks proportional panning when zoomed in', () => {
  // At 1.0x on portrait phone, dragging wildly toward (0.2, 0.2) stays centered (cannot shove room off-screen!)
  const atOneX = clampCameraFocus(0.2, 0.2, 393, 670, 1.0, SLICE_BOUNDS);
  assert.equal(atOneX.focusU, 0.50);
  assert.equal(atOneX.focusV, 0.51);

  // At 2.5x, horizontal panning unlocks smoothly to inspect both sides of the room
  const atZoomLeft = clampCameraFocus(0.1, 0.51, 393, 670, 2.5, SLICE_BOUNDS);
  const atZoomRight = clampCameraFocus(0.9, 0.51, 393, 670, 2.5, SLICE_BOUNDS);
  assert.ok(atZoomLeft.focusU < 0.35, `Zoomed-in left pan should unlock (got ${atZoomLeft.focusU})`);
  assert.ok(atZoomRight.focusU > 0.65, `Zoomed-in right pan should unlock (got ${atZoomRight.focusU})`);

  // Zooming back out to 1.0x via computeAnchoredZoom immediately re-centers focus
  const zoomedOut = computeAnchoredZoom(
    393,
    670,
    { zoom: 2.5, focusU: atZoomLeft.focusU, focusV: 0.51 },
    1.0,
    196,
    335,
    SLICE_BOUNDS,
    0.85,
    3.6
  );
  assert.equal(zoomedOut.zoom, 1.0);
  assert.equal(zoomedOut.focusU, 0.50);
  assert.equal(zoomedOut.focusV, 0.51);
});

test('[UPM-OPS-06] StageCameraMath: anchored zoom and two-finger pinch keep focal UV locked and respect bounds', () => {
  const vpW = 393;
  const vpH = 670;
  const startCam = { zoom: 1.0, focusU: 0.50, focusV: 0.51 };
  const anchorX = 270;
  const anchorY = 360;

  // Spread fingers 80px -> 200px (2.5x zoom)
  const spread = computePinchUpdate(
    vpW,
    vpH,
    startCam,
    anchorX,
    anchorY,
    80,
    anchorX,
    anchorY,
    200,
    SLICE_BOUNDS,
    0.85,
    3.6
  );
  assert.ok(Math.abs(spread.zoom - 2.5) < 1e-6, `Expected 2.5x zoom after 2.5x spread, got ${spread.zoom}`);

  // Verify world UV originally under (anchorX, anchorY) stays close to anchorX after spread
  const beforeRect = computeStageRect(vpW, vpH, startCam, SLICE_BOUNDS);
  const afterRect = computeStageRect(vpW, vpH, spread, SLICE_BOUNDS);
  const worldUBefore = (anchorX - beforeRect.ox) / beforeRect.drawW;
  const screenXAfter = afterRect.ox + worldUBefore * afterRect.drawW;
  assert.ok(Math.abs(screenXAfter - anchorX) < 1.5, `Pinch anchor X drifted: expected ~${anchorX}, got ${screenXAfter}`);

  // Pinch inward 200px -> 60px -> clamps cleanly at minZoom (0.85) and re-centers!
  const pinchedIn = computePinchUpdate(
    vpW,
    vpH,
    spread,
    anchorX,
    anchorY,
    200,
    anchorX,
    anchorY,
    60,
    SLICE_BOUNDS,
    0.85,
    3.6
  );
  assert.equal(pinchedIn.zoom, 0.85);
  assert.equal(pinchedIn.focusU, 0.50);
  assert.equal(pinchedIn.focusV, 0.51);

  // Overspread clamps cleanly at maxZoom (3.6)
  const maxSpread = computePinchUpdate(
    vpW,
    vpH,
    spread,
    anchorX,
    anchorY,
    50,
    anchorX,
    anchorY,
    400,
    SLICE_BOUNDS,
    0.85,
    3.6
  );
  assert.equal(maxSpread.zoom, 3.6);
});
