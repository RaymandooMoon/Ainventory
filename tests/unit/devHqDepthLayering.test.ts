import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getStageFurnitureOccluders,
  sortUnifiedDepthQueue,
} from '../../src/dev-hq/officeDepthLayering.ts';
import { getActorDeskAnchor } from '../../src/dev-hq/officeStageAssets.ts';

describe('Wave 2 Dev HQ Separated Furniture Occluders & Unified Y-Sorting', () => {
  it('provides valid normalized isometric occluder polygons for both Pixel and Clay skins', () => {
    for (const skin of ['pixel-tycoon', 'clay-diorama'] as const) {
      const occluders = getStageFurnitureOccluders(skin);
      assert.ok(occluders.length >= 5, `${skin} should define at least 5 furniture occluders`);
      for (const occ of occluders) {
        assert.ok(occ.sortV > 0 && occ.sortV < 1, `${occ.id} sortV must be in (0,1)`);
        assert.ok(occ.polygonUV.length >= 3, `${occ.id} must have a closed polygon`);
        for (const [u, v] of occ.polygonUV) {
          assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1, `${occ.id} UV (${u}, ${v}) out of bounds`);
        }
      }
    }
  });

  it('sorts actors, monitors, furniture occluders, and desk props in authentic back-to-front Y order', () => {
    const sorted = sortUnifiedDepthQueue([
      { id: 'prop', sortV: 0.25, tieBreaker: 3 as const },
      { id: 'occ', sortV: 0.25, tieBreaker: 2 as const },
      { id: 'actor', sortV: 0.25, tieBreaker: 1 as const },
      { id: 'mon', sortV: 0.25, tieBreaker: 0 as const },
      { id: 'north-actor', sortV: 0.14, tieBreaker: 1 as const },
      { id: 'south-actor', sortV: 0.62, tieBreaker: 1 as const },
    ]);

    assert.deepEqual(
      sorted.map((x) => x.id),
      ['north-actor', 'mon', 'actor', 'occ', 'prop', 'south-actor']
    );
  });

  it('places Pixel CEO behind the mahogany executive desk and props on top of the desk', () => {
    const ceoAnchor = getActorDeskAnchor('exec-ceo', 'pixel-tycoon');
    const ceoDesk = getStageFurnitureOccluders('pixel-tycoon').find(
      (o) => o.id === 'pixel-ceo-exec-desk'
    );
    assert.ok(ceoDesk, 'pixel-ceo-exec-desk occluder must exist');
    assert.ok(ceoAnchor.v < ceoDesk.sortV, 'CEO must render behind the mahogany desk');
    assert.ok(ceoAnchor.monitorV + 0.024 > ceoDesk.sortV, 'CEO personal props must render on top of the desk');
  });

  it('splits Clay double-sided engineering islands so north staff sit behind and south staff sit in front', () => {
    const voxelAnchor = getActorDeskAnchor('dept-cto-3d-ai', 'clay-diorama');
    const frameAnchor = getActorDeskAnchor('dept-cto-client', 'clay-diorama');
    const pod1b = getStageFurnitureOccluders('clay-diorama').find(
      (o) => o.id === 'clay-eng-pod-1b'
    );
    assert.ok(pod1b, 'clay-eng-pod-1b occluder must exist');
    assert.ok(voxelAnchor.v < pod1b.sortV, 'North-side engineer (Voxel) must render behind desk pod 1b');
    assert.ok(frameAnchor.v > pod1b.sortV, 'South-side engineer (Frame) must render in front of desk pod 1b');
  });
});
