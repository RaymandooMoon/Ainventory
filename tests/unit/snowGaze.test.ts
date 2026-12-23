import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import {
  createSnowScene, gazeDirection, gazePose, lookAroundPose, projectFacePoint,
  stepDamped, waveEnvelope, GAZE_SMOOTH_TIME, WAVE_DURATION, LOOK_AROUND_DURATION,
} from '../../src/site/snow/snowScene.js';

it('saturates radially and stays finite at the origin', () => {
  const out = gazeDirection(0, 0);
  assert.deepEqual(out, { x: 0, y: 0 });
  assert.equal(gazeDirection(132, -176, 220, out), out);
  assert.ok(Math.abs(out.x - .6 * Math.tanh(1)) < 1e-9);
  assert.ok(Math.abs(out.y + .8 * Math.tanh(1)) < 1e-9);
  assert.equal(gazeDirection(1e6, 0).x, 1);
});

it('damps independently of frame rate and clamps overshoot on retarget', () => {
  const s = { value: 0, velocity: 0 };
  for (let i = 0; i < 60; i++) {
    const before = s.value;
    stepDamped(s.value, s.velocity, 1, GAZE_SMOOTH_TIME, 1 / 60, s);
    assert.ok(s.value >= before && s.value <= 1);
  }
  assert.ok(Math.abs(s.value - stepDamped(0, 0, 1, .18, 1).value) < 1e-9);
  assert.deepEqual(stepDamped(.9, 10, .91, .18, .02), { value: .91, velocity: 0 });
});

it('projects both eyes inside the head and above the scarf at full travel', () => {
  const right = gazePose(1, 0);
  assert.equal(right.yaw, .26);
  assert.equal(right.eyeX, 1.3);
  assert.equal(right.glintX, .5);
  assert.equal(gazePose(0, 1).pitch, .16);
  for (const [r, clearance] of [[20.2, 8.6], [21.6, 12]]) {
    for (let i = 0; i < 360; i++) {
      const p = gazePose(Math.cos(i), Math.sin(i));
      for (const side of [-1, 1]) {
        const eye = projectFacePoint((side * 6.9 + p.eyeX) * r / 15, .4 + p.eyeY * r / 15, r, p.yaw, p.pitch);
        assert.ok(eye.z > 0 && Math.hypot(eye.x, eye.y) + 3.4 < r);
        assert.ok(eye.y + 3.4 * eye.scaleY < clearance);
      }
    }
  }
});

it('holds a glance each way and waves three times, returning to neutral', () => {
  assert.deepEqual(lookAroundPose(0), lookAroundPose(LOOK_AROUND_DURATION));
  assert.ok(lookAroundPose(.5).gazeX < 0 && lookAroundPose(1.5).gazeX > 0);
  assert.equal(lookAroundPose(.5).tilt, -lookAroundPose(1.5).tilt);
  const samples = Array.from({ length: 151 }, (_, i) => waveEnvelope(i / 100));
  assert.equal(samples[0], 0);
  assert.equal(waveEnvelope(WAVE_DURATION), 0);
  assert.equal(samples.filter((v, i) => v > 1.2 && v >= samples[i - 1] && v > samples[i + 1]).length, 3);
});

function scene(t: TestContext) {
  const events = new EventTarget();
  const gradient = () => ({ addColorStop() {} });
  const ctx = new Proxy({ createLinearGradient: gradient, createRadialGradient: gradient }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  });
  const rect = { left: 170, top: 130, width: 390, height: 800, bottom: 930 };
  const element = () => Object.assign(new EventTarget(), {
    style: {}, isConnected: true, getBoundingClientRect: () => rect, getContext: () => ctx,
  });
  const tray = {
    querySelector: () => ({ querySelectorAll: () => [] }),
    getBoundingClientRect: () => ({ ...rect, right: 560, top: 860, height: 70 }),
  };
  const stage = Object.assign(element(), {
    querySelector: (selector: string) => selector === '.site-bottombar-tray' ? tray : null,
  });
  const button = element();
  const doc = { createElement: element, hidden: false };
  let frame: FrameRequestCallback | undefined;
  const globals = {
    window: globalThis, document: doc, devicePixelRatio: 1,
    getComputedStyle: () => ({
      visibility: 'visible', opacity: '1', paddingLeft: '0', paddingRight: '0', paddingTop: '0',
      paddingBottom: '0', borderTopWidth: '0', borderBottomWidth: '0',
    }),
    requestAnimationFrame(cb: FrameRequestCallback) { frame = cb; return 1; },
    cancelAnimationFrame() { frame = undefined; },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  let dispose: (() => void) | undefined;
  t.after(() => dispose?.());
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const point = t.mock.fn((): { x: number; y: number } | null => ({ x: 0, y: 0 }));
  const ctrl = createSnowScene({
    canvas: element() as unknown as HTMLCanvasElement, stage: stage as unknown as HTMLElement,
    manButton: button as unknown as HTMLButtonElement, dock: null,
    getCapElements: () => [], getDockButtons: () => [], getGazePoint: point,
    onFailure: assert.fail, reducedMotion: false, level: 3, theme: 'light', showFlakes: true,
  });
  assert.ok(ctrl);
  dispose = ctrl.dispose;
  const { man, advance } = ctrl.debug;
  ctrl.start();
  ctrl.showAdult();
  const move = (x: number, y: number) => events.dispatchEvent(Object.assign(new Event('pointermove'), {
    pointerType: 'mouse', clientX: rect.left + man.x + x, clientY: rect.top - man.y - 59.4 + y,
  }));
  return { ctrl, man, advance, button, events, stage, move, point, doc, getFrame: () => frame };
}

it('uses client coordinates, expires a resting mouse and resumes marble tracking on touch', t => {
  const { ctrl, man, advance, move, point, stage, events } = scene(t);
  assert.ok(man.waveTimer > 0);
  advance(2.5);
  assert.ok(man.gazeX < 0 && point.mock.callCount() <= 51);
  assert.equal(ctrl.busy(), false);
  move(-30, -30);
  advance(1);
  assert.ok(man.gazeX < 0 && man.gazeY < 0);
  move(300, 300);
  advance(1);
  assert.ok(man.gazeX > 0 && man.gazeY > 0);
  advance(5);
  assert.ok(Math.abs(man.gazeX) < .001);
  move(300, 0);
  advance(.5);
  events.dispatchEvent(Object.assign(new Event('pointerout'), { pointerType: 'mouse', relatedTarget: null }));
  advance(1);
  assert.ok(Math.abs(man.gazeX) < .001);
  stage.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
  advance(1);
  assert.ok(man.gazeX < 0);
});

it('prioritizes a high-five over hover and click, then waves once after impact', t => {
  const { ctrl, man, advance, button } = scene(t);
  advance(2);
  button.dispatchEvent(Object.assign(new Event('pointerenter'), { pointerType: 'mouse' }));
  advance(.4);
  assert.ok(man.waveAngle > 0);
  button.dispatchEvent(new Event('click'));
  ctrl.expectHit(3);
  assert.equal(man.waveAngle, 0);
  advance(.3);
  assert.ok(man.armLift > 0);
  ctrl.hitDock(3, 0, 600);
  advance(.8);
  assert.equal(man.waveTimer, 0);
  advance(.2);
  assert.ok(man.waveTimer > 0);
  advance(2);
  button.dispatchEvent(new Event('click'));
  assert.equal(man.waveTimer, 0);
  advance(2);
  button.dispatchEvent(new Event('click'));
  assert.ok(man.waveTimer > 0);
  ctrl.setReducedMotion(true);
  advance(1);
  assert.equal(man.waveAngle, 0);
  assert.equal(man.headYaw, 0);
});

it('freezes simulation and ignores input while stopped or hidden', t => {
  const { ctrl, man, advance, move, doc, point } = scene(t);
  ctrl.stop();
  move(300, 0);
  advance(3);
  ctrl.start();
  doc.hidden = true;
  advance(3);
  assert.equal(point.mock.callCount(), 0);
  assert.equal(man.headYaw, 0);
});

it('sleeps in the footer, wakes for a glance or mouse, and clears its alarm on stop', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ctrl, point, move, getFrame, man } = scene(t);
  point.mock.mockImplementation(() => null);
  ctrl.setManVisible(false);
  ctrl.setShowFlakes(false);
  let now = 1;
  function frames(count: number) {
    for (let i = 0; i < count; i++) getFrame()?.(now += 34);
  }
  frames(90);
  assert.equal(getFrame(), undefined);
  assert.equal(man.blink, 1);
  // Layout measurements while asleep keep the pending wake-up.
  for (let i = 0; i < 16; i++) {
    ctrl.measure();
    t.mock.timers.tick(1000);
  }
  assert.ok(getFrame());
  frames(18);
  assert.ok(man.headYaw < -.1);
  assert.equal(ctrl.busy(), false);
  frames(110);
  assert.equal(getFrame(), undefined);
  move(300, 0);
  frames(45);
  assert.ok(man.headYaw > .2);
  assert.equal(getFrame(), undefined);
  t.mock.timers.tick(5000);
  frames(45);
  assert.ok(Math.abs(man.headYaw) < .002);
  assert.equal(getFrame(), undefined);
  ctrl.stop();
  t.mock.timers.tick(70000);
  assert.equal(getFrame(), undefined);
});

it('schedules repeatable glances for children and occasional waves for adults', t => {
  const { man, advance, point, ctrl } = scene(t);
  point.mock.mockImplementation(() => null);
  ctrl.setLevel(2);
  advance(3);
  let left = false;
  let right = false;
  for (let i = 0; i < 180; i++) {
    advance(.1);
    if (man.headYaw < -.1) left = true;
    if (left && man.headYaw > .1) right = true;
  }
  assert.ok(left && right);
  ctrl.setLevel(3);
  let waved = false;
  for (let i = 0; i < 72; i++) {
    advance(1);
    if (man.waveTimer > 0) waved = true;
  }
  assert.ok(waved);
});

it('keeps an eye on a resting marble between idle glances', t => {
  const { man, advance, point } = scene(t);
  point.mock.mockImplementation(() => ({ x: 0, y: 900 }));
  advance(4);
  assert.ok(man.gazeX < -.5);
  let right = false;
  for (let i = 0; i < 180; i++) {
    advance(.1);
    if (man.headYaw > .1) right = true;
  }
  assert.ok(right);
  let watching = 0;
  for (let i = 0; i < 100; i++) {
    advance(.1);
    if (man.gazeX < -.5) watching++;
  }
  assert.ok(watching > 40);
});
