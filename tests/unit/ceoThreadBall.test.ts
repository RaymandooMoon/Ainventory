import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classicThreadBall } from '../../scripts/ceo-3d/thread-ball.mjs';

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

  it('comes from the source that the home page uses', () => {
    const source = readFileSync(new URL('../../src/shared/threadBall.js', import.meta.url), 'utf8');
    assert.equal(read('js/thread-ball.js'), classicThreadBall(source), 'run node scripts/ceo-3d/build.mjs');
    const site = (f: string) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');
    for (const f of ['components/auth/loginThreeScenes.ts', 'three/stages/stageMaterials.ts']) assert.match(site(f), /shared\/threadBall\.js/);
    assert.match(site('site/SiteMarbleHero.tsx'), /marbleLook: 'thread'/);
    assert.ok(!/marbleLook/.test(site('components/auth/LoginBackdropCanvas.tsx')), 'the app keeps its glass marble');
  });

  it('is loaded before the scripts that draw it, and the old bead is gone', () => {
    const html = read('index.html');
    const at = (f: string) => html.indexOf(`src="js/${f}"`);
    assert.ok(at('thread-ball.js') > 0 && at('thread-ball.js') < at('metal-shaders.js') && at('thread-ball.js') < at('gold.js') && at('thread-ball.js') < at('finale.js'));
    assert.ok(!html.includes('img/gold.webp'));
  });
});

describe('the hanger of /ceo/', () => {
  const js = read('js/metal.js');

  it('is wound on by the page itself and not by the clock', () => {
    assert.match(js, /wp=p;/);
    assert.ok(js.includes('const p=vf>0&&past('), 'a flick back up must unwind it');
    assert.match(js, /clamp\(\(ph-G\.c0\)\/\(G\.c1-G\.c0\),0,1\)/);
    assert.ok(js.includes('G.c1=Math.min(G.fy-vh*.6,'), 'whole while it is still in the lower half of the window');
  });

  it('gets its shape before the other letters', () => {
    assert.match(js, /let jobs=\[5,7,/);
  });
});

describe('heavy work on /ceo/', () => {
  it('waits for a page that stands or runs slowly', () => {
    const html = read('index.html');
    assert.ok(html.includes('window.__rest=f=>'));
    assert.match(html, /rest\(\)\.then\(\(\)=>import\('\.\/js\/logo3d\.js'\)\)/);
    assert.ok(read('js/finale.js').includes('window.__rest?window.__rest(start):start()'));
  });
});

describe('the last card of /ceo/', () => {
  it('starts the show when the reader jumped there before it was ready', () => {
    const js = read('js/finale.js');
    assert.match(js, /const look=\(\)=>\{if\([^)]*!ready/, 'a card seen before the show is ready must not count as shown');
    assert.match(js, /look\(\);go\(\)/, 'start() must ask for the first frame itself');
  });

  it('draws the threads of the still ball with a style, or the page rule for every svg path makes them thick and gold', () => {
    assert.match(ball.svg(0.235), /<path[^>]* style="fill:none;stroke:#5a3600;stroke-width:\.07/);
  });
});

describe('the closet of /ceo/', () => {
  const js = read('js/closet.js');
  const metal = read('js/metal.js');

  it('has no surface and no texture, only lines', () => {
    assert.ok(!/createTexture|texImage2D|shadowMap/.test(js));
    assert.ok(!js.includes('glass'), 'the doors are drawn as lines');
  });

  it('lays every silver bead once along the frame and keeps the gold one for the doors', () => {
    const edges = metal.slice(metal.indexOf('const edges=C=>'), metal.indexOf('const edge=(C'));
    const N = 124;
    const run = new Function('N', 'RP', 'C', `let CB=[],CR=0,CL=0;${edges};edges(C);return{CB,CR,CL}`);
    const { CB } = run(N, 0.083, { w: 148, top: 0, floor: 400, u: 78, gy: 150, bar: 3 });
    assert.equal(CB.length, N - 1);
    assert.match(metal, /gold\?\[1,C\.w\]:CB/);
    assert.match(js, /goldThread\(/, 'the doors are of the same gold thread');
    assert.ok(CB.every((b: number[]) => Number.isFinite(b[1]) && b[1] >= 0));
  });

  it('gives way to the hanger of beads when it cannot be drawn', () => {
    assert.match(metal, /window\.__closet\?\.ready&&qStep<5/);
    assert.ok(js.includes("webglcontextlost"));
  });
});
