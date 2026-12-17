import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildSuiteWalkmaskGrid, EXEC_ESPRESSO_SPOT_UV, EXEC_HUDDLE_SPOTS, EXEC_OUTSIDE_LANDING_UV,
  EXEC_TRIUMVIRATE_BLUEPRINTS, EXEC_WINDOW_CURTAIN_SPOT_UV, findWalkmaskPath, isGridCellWalkable,
  isPointWalkable, SUITE_DOORWAY_CORRIDOR_POLY, SUITE_INTERIOR_FLOOR_POLY, SUITE_OBSTACLE_POLYS,
  type WalkmaskNavGrid, type UVPoint,
} from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';
import {
  BOARDROOM_OUTSIDE_LANDING_UV, BOARDROOM_HUDDLE_SPOTS, BOARDROOM_INSIDE_FOYER_UV, BOARDROOM_WINDOW_CURTAIN_SPOT_UV, buildBoardroomWalkmaskGrid,
  isBoardroomPointWalkable, BOARDROOM_OBSTACLE_POLYS, BOARDROOM_DOORWAY_CORRIDOR_POLY,
  BOARDROOM_INTERIOR_FLOOR_POLY,
} from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import { buildWalkmaskGridFromPolys } from '../../src/dev-hq/exec-slice/officeCanvasOverlays.ts';
import { createInitialExecutiveAgents, dispatchExecutiveAction, returnExecutiveToDesk, stepExecutiveAutonomousLife, type AutonomousEnvContext } from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';

const a = { u: 0.1, v: 0.1 };
const b = { u: 0.9, v: 0.9 };

test('disconnected rooms cannot be crossed, including diagonal corners', () => {
  const grid = { cols: 2, rows: 2, cells: Uint8Array.of(1, 0, 0, 1) };
  assert.deepEqual(findWalkmaskPath(grid, a, b), []);
  const [agent] = createInitialExecutiveAgents(10);
  const previous = structuredClone(agent);
  dispatchExecutiveAction(agent, { ...grid, cells: new Uint8Array(4) }, b, 'ESPRESSO', '', '');
  assert.deepEqual(agent, previous);
});

test('blocked endpoints are projected to safe cells even for same-cell routes', () => {
  const grid = { cols: 2, rows: 2, cells: Uint8Array.of(0, 0, 0, 1) };
  const path = findWalkmaskPath(grid, a, {u: 0.2, v: 0.2});
  assert.ok(path.length > 0 && path.every(p => isGridCellWalkable(grid, p.u, p.v)));
});

function checkPath(grid: WalkmaskNavGrid, start: UVPoint, end: UVPoint, walkable: typeof isPointWalkable) {
  const route = findWalkmaskPath(grid, start, end);
  assert.ok(route.length > 0, JSON.stringify({ start, end }));
  assert.deepEqual(route[0], start);
  assert.deepEqual(route.at(-1), end);
  for (let i = 1; i < route.length; i++) {
    const p = route[i-1];
    const q = route[i];
    for (let step = 0; step <= 500; step++) {
      const u = p.u + (q.u - p.u) * step / 500;
      const v = p.v + (q.v - p.v) * step / 500;
      assert.ok(isGridCellWalkable(grid, u, v) && walkable(u, v), JSON.stringify({ start, end, u, v }));
    }
  }
}

test('default and manifest grids agree and every working position is reachable', () => {
  const suite = buildSuiteWalkmaskGrid();
  const board = buildBoardroomWalkmaskGrid();
  assert.deepEqual(suite, buildWalkmaskGridFromPolys(
    [SUITE_INTERIOR_FLOOR_POLY, SUITE_DOORWAY_CORRIDOR_POLY], SUITE_OBSTACLE_POLYS));
  assert.deepEqual(board, buildWalkmaskGridFromPolys(
    [BOARDROOM_INTERIOR_FLOOR_POLY, BOARDROOM_DOORWAY_CORRIDOR_POLY], BOARDROOM_OBSTACLE_POLYS));
  const goals = [EXEC_OUTSIDE_LANDING_UV, EXEC_ESPRESSO_SPOT_UV, EXEC_WINDOW_CURTAIN_SPOT_UV,
    ...EXEC_HUDDLE_SPOTS, ...EXEC_TRIUMVIRATE_BLUEPRINTS.flatMap(bp => [bp.standUV, bp.visitUV])];
  for (const start of goals) {
    for (const end of goals) checkPath(suite, start, end, isPointWalkable);
  }
  for (const seat of [...BOARDROOM_HUDDLE_SPOTS, BOARDROOM_INSIDE_FOYER_UV, BOARDROOM_WINDOW_CURTAIN_SPOT_UV]) {
    checkPath(board, BOARDROOM_OUTSIDE_LANDING_UV, seat, isBoardroomPointWalkable);
    checkPath(board, seat, BOARDROOM_OUTSIDE_LANDING_UV, isBoardroomPointWalkable);
  }
});

const env: AutonomousEnvContext = {
  weather: 'clear', solarHour: 12, curtainsClosed: false,
  setCurtainsClosed() {}, pushLog() {},
};

test('employees stay on the floor on a full meeting round trip, including low frame rates', () => {
  const grids = { 'exec-suite': buildSuiteWalkmaskGrid(), 'boardroom-suite': buildBoardroomWalkmaskGrid() };
  for (const agent of createInitialExecutiveAgents(10)) {
    const walk = () => {
      assert.equal(agent.activity, 'WALKING');
      for (let i = 0; i < 1500 && agent.activity === 'WALKING'; i++) {
        const check = agent.roomId === 'exec-suite' ? isPointWalkable : isBoardroomPointWalkable;
        assert.ok(check(agent.u, agent.v));
        stepExecutiveAutonomousLife([agent], grids, i % 7 === 0 ? 0.25 : 1 / 60, env);
      }
    };
    dispatchExecutiveAction(agent, grids, BOARDROOM_OUTSIDE_LANDING_UV, 'MEETING_LAPTOP_OUT', '', '');
    walk();
    assert.ok(agent.seatedInBoardroom);
    returnExecutiveToDesk(agent, grids, null);
    walk();
    assert.equal(agent.roomId, 'exec-suite');
    assert.equal(agent.activity, 'SEATED');
  }
});

test('a changed floor plan stops an active walk before the next step', () => {
  const [agent] = createInitialExecutiveAgents(10);
  const grid = buildSuiteWalkmaskGrid();
  dispatchExecutiveAction(agent, grid, EXEC_ESPRESSO_SPOT_UV, 'ESPRESSO', '', '');
  const { u, v } = agent;
  stepExecutiveAutonomousLife([agent], { ...grid, cells: new Uint8Array(grid.cells.length) }, 1, env);
  assert.equal(agent.u, u);
  assert.equal(agent.v, v);
  assert.equal(agent.activity, 'ACTIVITY');
});
