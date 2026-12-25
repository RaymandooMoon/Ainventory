import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createSnowScene } from '../../src/site/snow/snowScene.js';
import * as three from '../../src/site/snow/snowThree.ts';

// Exercise the installed Three.js program cache and shadow passes. Only the
// driver is a stub. A late program cannot have a completion check before use.
function instrumentGL(canvas: HTMLCanvasElement) {
  const completed = new Set<WebGLProgram>();
  const completion = 0x91b1;
  let links = 0;
  let id = 0;
  const gl: WebGL2RenderingContext = new Proxy({
    canvas,
    getContextAttributes: () => ({ alpha: true, antialias: true }),
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    isContextLost: () => false,
    getParameter(key: number) {
      if (key === gl.VERSION) return 'WebGL 2.0';
      if (key === gl.SCISSOR_BOX || key === gl.VIEWPORT) return [0, 0, 390, 800];
      return key === gl.MAX_TEXTURE_SIZE ? 16384 : 16;
    },
    getExtension(name: string) {
      if (name === 'KHR_parallel_shader_compile') return { COMPLETION_STATUS_KHR: completion };
      if (name === 'WEBGL_lose_context') return { loseContext() {} };
      return name === 'EXT_color_buffer_float' ? {} : null;
    },
    linkProgram() { links++; },
    getProgramParameter(program: WebGLProgram, key: number) {
      if (key === completion) {
        completed.add(program);
        return true;
      }
      assert.ok(completed.has(program), 'blocking query before completion');
      return key === gl.LINK_STATUS;
    },
  } as unknown as WebGL2RenderingContext, {
    get(target, key: string) {
      if (key in target) return Reflect.get(target, key);
      if (/^[A-Z_0-9]+$/.test(key)) {
        Reflect.set(target, key, ++id);
        return id;
      }
      return key.startsWith('create') ? () => ({}) : () => {};
    },
  });
  return { gl, count: () => links };
}

it('links only in warmup, including grown, transparent and compact/wide shadow variants', async t => {
  const rect = { width: 390, height: 800, top: 0, left: 0 };
  const gradient = () => ({ addColorStop() {} });
  const ctx = new Proxy({ createLinearGradient: gradient, createRadialGradient: gradient }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  });
  const canvas = () => Object.assign(new EventTarget(), {
    style: {}, isConnected: true, setAttribute() {},
    getBoundingClientRect: () => rect, getContext: () => ctx,
  }) as unknown as HTMLCanvasElement;
  const globals = {
    window: globalThis, self: globalThis, devicePixelRatio: 2, innerWidth: 390,
    document: { createElement: canvas, createElementNS: canvas },
    getComputedStyle: () => ({ opacity: '1' }),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {},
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
  const dock = Array.from({ length: 4 }, () => canvas());
  const { gl, count } = instrumentGL(canvas());
  const ctrl = createSnowScene({
    canvas: canvas(), stage: canvas(), dock: canvas(), manButton: null,
    getCapElements: () => dock.map(el => ({ el, kind: 'dock' })), getDockButtons: () => dock,
    onFailure: assert.fail, reducedMotion: false, level: 1, theme: 'light', showFlakes: true,
  });
  assert.ok(ctrl);
  dispose = ctrl.dispose;
  const { advance } = ctrl.debug as { advance: (seconds: number) => void };
  ctrl.start();
  ctrl.playIntro();
  advance(0.2);
  assert.ok(ctrl.busy());
  advance(1);
  assert.equal(ctrl.busy(), false);
  assert.equal(count(), 0);
  await ctrl.prepare3d(three, gl, new AbortController().signal);
  const warmed = count();
  assert.ok(warmed > 0);
  ctrl.swap();
  ctrl.setLevel(3);
  advance(4);
  ctrl.hitDock(3, 120, 500);
  advance(0.05);
  ctrl.setTheme('dark');
  ctrl.setManVisible(false);
  advance(0.15);
  ctrl.setManVisible(true);
  advance(0.3);
  ctrl.setTheme('light');
  rect.width = 950;
  ctrl.measure();
  advance(0.1);
  assert.equal(count(), warmed);
  ctrl.fallback();
  advance(0.1);
  assert.deepEqual(ctrl.info(), { triangles: 0, calls: 0 });
});
