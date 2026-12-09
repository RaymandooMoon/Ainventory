import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARDROOM_OBSTACLE_POLYS,
  BOARDROOM_OUTSIDE_LANDING_UV,
  BOARDROOM_SEATS,
  BOARDROOM_WINDOW_CURTAIN_SPOT_UV,
  buildBoardroomWalkmaskGrid,
  isBoardroomPointWalkable,
  type RoomId,
} from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import {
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

test('ExecSuiteSlice: all stand points, window curtain spot, espresso bar, huddle spots, and outside landing are strictly walkable', () => {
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

test('BoardroomSlice: all 3 executive stand points, window spot, and doorway landing are walkable and A* routes never cross the travertine table', () => {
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

test('ExecSuiteSlice: A* walkmask routes NEVER intersect any baked desk or espresso counter', () => {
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

test('AutonomousLife: cross-room laptop meeting walks exec-suite -> boardroom-suite (seated) -> back to exec-suite restoring laptop', () => {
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
    BOARDROOM_SEATS[aro.bp.id].standUV,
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

test('AutonomousLife: Triumvirate Boardroom Council dispatches all 3 executives to boardroom seats and recall returns all 3', () => {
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

test('AutonomousLife: executives autonomously close curtains when severe yellow_dust arrives', () => {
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
