import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ceo = new URL('../../site/public/ceo/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, ceo), 'utf8');
type Ball = { glsl: string; wgsl: string; roll: (m: number[], az: number, ax: number) => number[]; svg: (r: number) => string };
const ball = (() => {
  const window: { THREAD_BALL?: Ball } = {};
  new Function('window', 'document', read('js/thread-ball.js'))(window, {});
  return window.THREAD_BALL!;
})();

describe('the ball of thread on /ceo/', () => {
  it('stays a pure turn however far it rolls', () => {
    const m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    for (let i = 0; i < 20000; i++) ball.roll(m, Math.sin(i) * 0.3, Math.cos(i * 1.7) * 0.3);
    for (let a = 0; a < 3; a++) for (let b = a; b < 3; b++) {
      const dot = m[a * 3] * m[b * 3] + m[a * 3 + 1] * m[b * 3 + 1] + m[a * 3 + 2] * m[b * 3 + 2];
      assert.ok(Math.abs(dot - (a === b ? 1 : 0)) < 1e-6, `${a},${b}: ${dot}`);
    }
  });

  it('is one recipe in both shader languages', () => {
    const numbers = (s: string) => (s.match(/\d*\.\d+/g) || []).map(Number).filter((n) => n !== 0);
    assert.deepEqual(numbers(ball.glsl).slice(0, 23), numbers(ball.wgsl).slice(0, 23));
    assert.match(ball.glsl, /vec3 wind\(vec3 p,float fine,out float lit\)/);
    assert.match(ball.wgsl, /fn wind\(p:vec3f,fine:f32\)->vec4f/);
  });

  it('is loaded before the scripts that draw it, and the old bead is gone', () => {
    const html = read('index.html');
    const at = (f: string) => html.indexOf(`src="js/${f}"`);
    assert.ok(at('thread-ball.js') > 0 && at('thread-ball.js') < at('metal-shaders.js') && at('thread-ball.js') < at('gold.js') && at('thread-ball.js') < at('finale.js'));
    assert.ok(!html.includes('img/gold.webp'));
  });
});
