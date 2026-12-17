import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXEC_LOGO_LIGHT_UV } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';
import { BOARDROOM_LOGO_LIGHT_UV } from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import { logoEmitter, logoRimAt } from '../../src/dev-hq/exec-slice/logoLighting.ts';

const common = { lights: 1, noir: 1, boardroom: false, uv: EXEC_LOGO_LIGHT_UV };

test('wall emission follows the room dimmer, with no residual light at zero', () => {
  const off = logoEmitter({ ...common, lights: 0 });
  assert.equal(off.power, 0);
  assert.equal(logoRimAt(off, 0.558, 0.487), undefined);
  const night = logoEmitter(common);
  const half = logoEmitter({ ...common, lights: 0.5 });
  assert.equal(half.power, night.power / 2);
  assert.ok(logoEmitter({ ...common, noir: 0 }).power < night.power);
  assert.equal(logoEmitter({ ...common, lights: 2 }).power, 1);
});

test('character highlights track distance and direction on the stage, independent of camera zoom', () => {
  const light = logoEmitter(common);
  const ceo = logoRimAt(light, 0.558, 0.487);
  assert.ok(ceo && ceo.fromRight);
  const opposite = logoRimAt(light, 0.653, 0.49);
  assert.ok(opposite && !opposite.fromRight);
  assert.equal(logoRimAt(light, 0.302, 0.785), undefined);
  const further = logoRimAt(light, 0.558, 0.56);
  assert.ok(further && further.alpha < ceo.alpha);
});

test('boardroom and tenant lights use their own geometry and validated hue', () => {
  const light = logoEmitter({ ...common, boardroom: true, uv: BOARDROOM_LOGO_LIGHT_UV, accent: '#50A0fF' });
  assert.equal(light.rgb, '80, 160, 255');
  assert.ok(light.u > logoEmitter(common).u);
  assert.ok(logoRimAt(light, 0.555, 0.606));
  assert.equal(logoEmitter({ ...common, accent: 'invalid' }).rgb, logoEmitter(common).rgb);
});
