import assert from 'node:assert/strict';
import test from 'node:test';
import { createAgentFromBlueprint, getAgentBoardroomSeat } from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import { EXEC_TRIUMVIRATE_BLUEPRINTS } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';
import { boardroomActorDepth, BOARDROOM_TABLE_OCCLUSION_DEPTH_V } from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';

test('Prism and both additional employees use their own chair, laptop and depth plane without an executive desk', () => {
  const laptops = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const bp = EXEC_TRIUMVIRATE_BLUEPRINTS[i] ?? {
      ...EXEC_TRIUMVIRATE_BLUEPRINTS[0], id: 'staff-' + i, slotType: 'boardroom-seat' as const,
      deskId: 'none' as const, spriteKey: 'prism' as const,
    };
    const agent = createAgentFromBlueprint(bp, i, () => 0.5);
    const seat = getAgentBoardroomSeat(agent);
    laptops.add(JSON.stringify(seat.laptopUV));
    if (i < 3) continue;
    assert.ok(agent.seatedInBoardroom);
    assert.equal(agent.u, seat.seatUV.u);
    assert.equal(agent.v, seat.seatUV.v);
    assert.equal(!!seat.backrest, boardroomActorDepth(seat) > BOARDROOM_TABLE_OCCLUSION_DEPTH_V);
    const center = (seat.laptopUV.u1 + seat.laptopUV.u2) / 2;
    assert.ok(Math.abs(center - agent.u) < 0.035);
    assert.ok(seat.laptopUV.v2 < agent.v);
    if (i === 3) assert.ok(Math.abs(agent.u * 1344 - 685) < 9);
  }
  assert.equal(laptops.size, 6);
});
