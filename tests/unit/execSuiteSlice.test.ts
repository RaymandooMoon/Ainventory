import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialExecutiveAgents,
  dispatchExecutiveAction,
  stepExecutiveAutonomousLife,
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

test('AutonomousLife: taking laptop to meeting removes laptop from desk (nolaptop) and restores it on return', () => {
  const grid = buildSuiteWalkmaskGrid();
  const agents = createInitialExecutiveAgents(42);
  const aro = agents[1];
  dispatchExecutiveAction(
    aro,
    grid,
    EXEC_OUTSIDE_LANDING_UV,
    'MEETING_LAPTOP_OUT',
    '회의실 다녀올게요',
    '노트북 지참 이동',
    { carryingLaptop: true }
  );
  assert.equal(aro.deskState, 'nolaptop', 'Desk must switch to empty mat when laptop is carried out');
  assert.equal(aro.carryingLaptop, true);

  let curtains = false;
  for (let i = 0; i < 400; i += 1) {
    stepExecutiveAutonomousLife(agents, grid, 0.05, {
      weather: 'clear',
      solarHour: 14,
      curtainsClosed: curtains,
      setCurtainsClosed: (c) => {
        curtains = c;
      },
      pushLog: () => {},
    }, () => 0.9);
  }
  assert.equal(aro.activity, 'SEATED');
  assert.notEqual(aro.deskState, 'nolaptop', 'Laptop must be restored back onto desk after returning');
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
