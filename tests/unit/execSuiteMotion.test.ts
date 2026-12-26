import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createInitialExecutiveAgents, dispatchExecutiveAction, returnExecutiveToDesk, stepExecutiveAutonomousLife } from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import { buildSuiteWalkmaskGrid, EXEC_SUITE_H, EXEC_SUITE_W } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';
import { CREW_SPRITE_KEYS, crewFrameFlip, resolveCrewFrame } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';
import { walkCycle } from '../../src/dev-hq/exec-slice/execWalk.ts';

test('site and app use the same chair-free plates in every light', () => {
  for (const light of ['day', 'golden', 'noir']) {
    for (const room of ['exec-slice/suite', 'boardroom-slice/boardroom']) {
      const path = `public/assets/dev-hq/${room}-${light}-closed.webp`;
      assert.ok(readFileSync(path).equals(readFileSync('site/' + path)), `${room} ${light}`);
    }
  }
});

test('the lit wall sign is the same picture on site and app', () => {
  for (const room of ['exec-slice', 'boardroom-slice']) {
    const path = `public/assets/dev-hq/${room}/light-logo-noir.webp`;
    assert.ok(readFileSync(path).equals(readFileSync('site/' + path)), room);
  }
});

test('site desk layers match the chair-free source assets when duplicated', () => {
  const dir = 'public/assets/dev-hq/exec-slice';
  for (const name of readdirSync(dir)) {
    if (!/^(desk|occ)-(aro|cto|ceo)-.*\.webp$/.test(name)) continue;
    const file = dir + '/' + name;
    if (existsSync('site/' + file)) {
      assert.ok(readFileSync(file).equals(readFileSync('site/' + file)), name);
    }
  }
});

test('crew keep the same inventory through every stride', () => {
  for (const key of CREW_SPRITE_KEYS) {
    for (const carrying of [false, true]) {
      for (const stride of [0, 1, 2, 3]) {
        const pose = { seated: false, walking: true, deskId: 'aro', stride, carrying };
        assert.equal(resolveCrewFrame(key, pose), key + (carrying ? '-walk' : '-walk-handsfree'));
      }
    }
  }
});

function walk(du: number, dv: number, fps: number, segments: number) {
  const [agent] = createInitialExecutiveAgents(1);
  const { u, v } = agent;
  const grid = buildSuiteWalkmaskGrid();
  agent.activity = 'WALKING';
  agent.path = Array.from({ length: segments + 1 }, (_, i) => ({
    u: u + du * i / segments, v: v + dv * i / segments,
  }));
  agent.pathIdx = 0;
  for (let i = 0; i < fps; i++) {
    stepExecutiveAutonomousLife([agent], grid, 1 / fps, {
      solarHour: 12, weather: 'clear', curtainsClosed: false,
      setCurtainsClosed() {}, pushLog() {},
    });
  }
  return Math.hypot((agent.u - u) * EXEC_SUITE_W, (agent.v - v) * EXEC_SUITE_H);
}

test('screen speed is independent of axis, path subdivision and frame rate', () => {
  const horizontal = walk(0.25, 0, 60, 1);
  assert.ok(horizontal > 80 && horizontal < 125);
  for (const fps of [30, 60, 120]) {
    assert.ok(Math.abs(walk(0, 0.25, fps, 30) - horizontal) < 0.001);
    assert.ok(Math.abs(walk(-0.2, 0.2, fps, 40) - horizontal) < 0.001);
  }
});

test('native frame direction is compensated for both travel directions', () => {
  for (const key of ['conduit', 'ledger', 'pulse', 'runway']) {
    for (const left of [true, false]) {
      assert.equal(crewFrameFlip(key + '-walk', left), !left);
      assert.equal(crewFrameFlip(key + '-walk-handsfree', left), left);
      assert.equal(crewFrameFlip('aegis-walk', left), left);
    }
  }
  const frames = (key: string) => [0, 1, 2, 3, 4].map(i => walkCycle(key, i * 0.018).frame);
  assert.deepEqual(frames('forge'), [0, 1, 2, 1, 0]);
  assert.deepEqual(frames('mirror'), [0, 1, 2, 3, 0]);
});

test('boardroom round trip completes both portal transitions and restores the desk', () => {
  const grid = buildSuiteWalkmaskGrid();
  const [agent] = createInitialExecutiveAgents(3);
  const transfers: string[] = [];
  const tick = () => stepExecutiveAutonomousLife([agent], grid, 1 / 30, {
    weather: 'clear', solarHour: 12, curtainsClosed: false,
    setCurtainsClosed() {}, pushLog() {},
    onRoomTransfer: (_, from, to) => transfers.push(from + '>' + to),
  });
  dispatchExecutiveAction(agent, grid, agent.bp.standUV, 'MEETING_LAPTOP_OUT', '', '');
  for (let i = 0; i < 1800 && !agent.seatedInBoardroom; i++) tick();
  assert.ok(agent.seatedInBoardroom);
  assert.equal(agent.carryingLaptop, false);
  returnExecutiveToDesk(agent, grid, null);
  for (let i = 0; i < 1800 && agent.activity !== 'SEATED'; i++) tick();
  assert.deepEqual(transfers, ['exec-suite>boardroom-suite', 'boardroom-suite>exec-suite']);
  assert.equal(agent.activity, 'SEATED');
  assert.equal(agent.u, agent.bp.seatUV.u);
  assert.equal(agent.v, agent.bp.seatUV.v);
  assert.equal(agent.carryingLaptop, false);
});
