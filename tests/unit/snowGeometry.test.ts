import assert from 'node:assert/strict';
import { it } from 'node:test';
import { capLimits, tailDip, flakeAlpha } from '../../src/site/snow/snowScene.js';

it('reserves two pixels at the screen and three before content', () => {
  assert.deepEqual(capLimits(6, 12, true), { peak: 4, front: 3, rim: false });
  assert.deepEqual(capLimits(5, 17, true), { peak: 4, front: 4, rim: true });
  assert.deepEqual(capLimits(3, 8, true), { peak: 2, front: 2, rim: true });
  assert.deepEqual(capLimits(500, 510, false), { peak: Infinity, front: 7, rim: false });
});

it('dips smoothly and symmetrically under the arrow over 26px', () => {
  assert.equal(tailDip(0), .45);
  assert.equal(tailDip(-6), tailDip(6));
  assert.ok(tailDip(6) > .45 && tailDip(6) < 1);
  assert.equal(tailDip(13), 1);
  assert.equal(tailDip(-20), 1);
});

it('fades by the nearest distance from the flake edge, including corners', () => {
  const boxes = [{ left: 0, right: 10, top: 0, bottom: 10 },
    { left: 40, right: 50, top: 40, bottom: 50 }];
  assert.equal(flakeAlpha(45, 45, 1, boxes), 0);
  assert.equal(flakeAlpha(12, 5, 2, boxes), 0);
  assert.equal(flakeAlpha(17, 5, 2, boxes), .5);
  assert.equal(flakeAlpha(16, 18, 0, boxes), 1);
  assert.equal(flakeAlpha(5, -12, 2, boxes), 1);
});
