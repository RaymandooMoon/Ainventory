import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHqGridBlueprint,
  findGridPath,
  isWallBlockingStep,
} from '../../src/dev-hq/hqTileGridBlueprint.ts';

test('HqGridBlueprint: all 16 boardroom chairs sit strictly inside boardroom floor (zero window overlap)', () => {
  const bp = buildHqGridBlueprint();
  assert.equal(bp.boardroom.seats.length, 16);
  for (const seat of bp.boardroom.seats) {
    assert.ok(seat.x > 1.0 && seat.x < 10.0, `seat.x ${seat.x} must be inside boardroom`);
    assert.ok(seat.y >= 1.5 && seat.y <= 5.5, `seat.y ${seat.y} must stay clear of north window (y=0) and south wall (y=7)`);
  }
});

test('HqGridBlueprint: all 16 workstations sit cleanly inside interior rooms with zero wall overlap', () => {
  const bp = buildHqGridBlueprint();
  assert.equal(bp.workstations.length, 16);
  for (const ws of bp.workstations) {
    assert.ok(ws.deskX > 1.0 && ws.deskX < 23.2, `${ws.actorId} deskX out of bounds`);
    assert.ok(ws.chairX > 1.0 && ws.chairX < 23.2, `${ws.actorId} chairX out of bounds`);
    assert.notEqual(Math.floor(ws.deskY), 7, `${ws.actorId} desk must not sit on corridor wall y=7`);
    assert.notEqual(Math.floor(ws.deskY), 10, `${ws.actorId} desk must not sit on corridor wall y=10`);
  }
});

test('HqGridBlueprint: BFS pathfinder strictly routes through doorway cutouts (0% wall clipping)', () => {
  const bp = buildHqGridBlueprint();
  // Route from CTO Hall (17.6, 2.2) to Espresso Pantry (20.5, 13.4)
  const path = findGridPath(bp, 17.6, 2.2, 20.5, 13.4);
  assert.ok(path.length >= 6, 'Inter-room path must traverse corridor & doorways');
  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    const ax = Math.floor(a.x);
    const ay = Math.floor(a.y);
    const bx = Math.floor(b.x);
    const by = Math.floor(b.y);
    if (Math.abs(ax - bx) + Math.abs(ay - by) === 1) {
      assert.equal(isWallBlockingStep(bp, ax, ay, bx, by), false, `Step (${ax},${ay})->(${bx},${by}) crossed a solid wall!`);
    }
  }
});
