import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSuiteWalkmaskGrid,
  EXEC_ESPRESSO_SPOT_UV,
  EXEC_HUDDLE_SPOTS,
  EXEC_OUTSIDE_LANDING_UV,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  findWalkmaskPath,
  isPointWalkable,
  pointInPolygon,
  SUITE_OBSTACLE_POLYS,
} from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

test('ExecSuiteSlice: all 3 executive stand points, espresso bar, huddle spots, and outside landing are strictly walkable', () => {
  for (const bp of EXEC_TRIUMVIRATE_BLUEPRINTS) {
    assert.equal(isPointWalkable(bp.standUV.u, bp.standUV.v), true, `${bp.nickname} standUV must be walkable`);
  }
  assert.equal(isPointWalkable(EXEC_ESPRESSO_SPOT_UV.u, EXEC_ESPRESSO_SPOT_UV.v), true, 'Espresso bar spot must be walkable');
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
    { name: 'CTO->DoorOutside', from: EXEC_TRIUMVIRATE_BLUEPRINTS[2].standUV, to: EXEC_OUTSIDE_LANDING_UV },
    { name: 'CTO->CEO', from: EXEC_TRIUMVIRATE_BLUEPRINTS[2].standUV, to: EXEC_TRIUMVIRATE_BLUEPRINTS[0].standUV },
  ];

  for (const r of routes) {
    const path = findWalkmaskPath(grid, r.from, r.to);
    assert.ok(path.length >= 2, `${r.name} must produce valid path`);
    // Sample every 10% along each segment to verify ZERO obstacle clipping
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
