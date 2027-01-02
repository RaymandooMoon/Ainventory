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
    assert.ok(!js.includes('glass'), 'the door is drawn as lines');
  });

  it('lays every silver bead once along the frame and keeps the gold one for the door', () => {
    const edges = metal.slice(metal.indexOf('const edges=C=>'), metal.indexOf('const edge=(C'));
    const N = 124;
    const run = new Function('N', 'RP', 'C', `let CB=[],CR=0,CL=0;${edges};edges(C);return{CB,CR,CL}`);
    const { CB } = run(N, 0.083, { w: 148, top: 0, floor: 400, u: 78, gy: 150, bar: 3 });
    assert.equal(CB.length, N - 1);
    assert.match(metal, /gold\?\[1,2\*C\.w\]:CB/);
    assert.match(js, /goldThread\(/, 'the door is of the same gold thread');
    assert.ok(CB.every((b: number[]) => Number.isFinite(b[1]) && b[1] >= 0));
  });

  it('gives way to the hanger of beads when it cannot be drawn', () => {
    assert.match(metal, /window\.__closet\?\.ready&&qStep<5/);
    assert.ok(js.includes("webglcontextlost"));
    assert.match(js, /if\(!o2\)return fail\(\)/, 'no flat canvas either');
    assert.match(js, /try\{draw\(\.\.\.a\)\}catch/);
    assert.match(metal, /dead=true;own=yields=false;window\.__closet\?\.drop\(\)/, 'it goes when the show stops');
    assert.match(metal, /Math\.min\(G\.fb\[1\],C\.y0-C\.u\*\.5\)/, 'the falling ball is not cut off');
    assert.match(js, /deleteProgram[^\n]*loseContext/);
  });

  const src = js.slice(js.indexOf('const clamp='), js.indexOf('const VS='));
  const room = (W: number, back: string, more: object = {}) => {
    const u = Math.min(480 * 0.31, W * 0.84 * 0.95 * 0.225);
    return new Function('G', 'W', 'more', `${src};const C=plan(G,W,1032);return(${back})`)({ fu: u, fx: W / 2, fb: [0, 500] }, W, more);
  };
  const from = metal.indexOf('acts=(p,C)=>');
  const acts = new Function('p', 'C', `const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),sm=t=>{t=clamp(t,0,1);return t*t*(3-2*t)},${metal.slice(from, metal.indexOf('\n', from)).replace(/;$/, '')};return acts(p,C)`);

  it('has one gold ball: it falls, holds the door, goes in when the door is open, and the hanger rises last', () => {
    for (const land of [0.546, 0.66]) {
      const C = { land, H: 180, bar: 3, rr: 3, rail: 130, u: 60 };
      for (let p = 0; p <= 1.0001; p += 0.005) {
        const a = acts(p, C);
        if (a.yarn > 0) assert.ok(a.fall >= 0.5 - 1e-6, 'the thread runs on once the ball has landed');
        if (a.open > 0) assert.equal(a.fall, 1, 'the ball holds the door before it opens');
        if (a.in > 0) assert.equal(a.open, 1);
        if (a.up > 1e-9) assert.equal(a.in, 1);
      }
      assert.equal(acts(1, C).t, 1);
    }
    assert.ok(!/K>5\.5&&K<6\.5/.test(js), 'the door has no ball of its own');
  });

  it('moves the ball without a jump and keeps it in a phone window', () => {
    for (const W of [360, 375, 390, 412, 430]) {
      const path: number[][] = room(W, '(()=>{const o=[];for(let k=0;k<=300;k++){const f=clamp(k/100,0,1),open=clamp(k/100-1,0,1),n=clamp(k/100-2,0,1),b=ball(C,{fall:f,yarn:f,open});o.push(n?enter(C,b,[C.cx,C.my,10],n):b)}return o})()');
      path.forEach((b, i) => {
        assert.ok(b[0] - b[2] > 0 && b[0] + b[2] < W, `${W}: ${b}`);
        if (i) assert.ok(Math.hypot(b[0] - path[i - 1][0], b[1] - path[i - 1][1]) < 22, `${W}: jump at ${i}`);
      });
    }
  });

  it('turns the closet by 30 degrees and keeps it with its open door inside a phone window', () => {
    for (const W of [360, 375, 390, 412, 430]) {
      const C = room(W, '{x0:C.x0,x1:C.x1,y0:C.y0,y1:C.y1,YAW,near:at(C,C.w,0,C.d)[3],far:at(C,-C.w,0,-C.d)[3]}');
      assert.ok(Math.abs(C.YAW + Math.PI / 6) < 1e-9);
      assert.ok(C.x0 >= 12 && C.x1 <= W - 12, `${W}: ${C.x0} ${C.x1}`);
      assert.ok(C.y1 <= 1032 - 8 && C.y0 > 490, `${W}: ${C.y0} ${C.y1}`);
      assert.ok(C.near > C.far);
    }
  });

  it('shows the small ball in the bar only while no other is in the window', () => {
    const at = metal.indexOf('const clear=(y,vh,hero)=>');
    const clear = new Function('o', 'G', 'vf', `const one=()=>o;${metal.slice(at, metal.indexOf('\n', at))};return clear(1000,800,false)`);
    const G = { bh: 76 };
    assert.equal(clear(null, G, 0), 1);
    assert.equal(clear([10, 1400, 10], G, 0), -1, 'one is in the window');
    assert.equal(clear([10, 1830, 10], G, 0), 0, 'one is about to come in');
    assert.equal(clear([10, 2400, 10], G, 0), 1);
    assert.equal(clear([10, 900, 10], G, 0), 1);
    assert.match(metal, /small\(metal\(q0\.width\/2/);
    assert.ok(!/gold\(reflect/.test(read('js/inv-b-m.js')), 'the ends of the rail of clothes are silver');
  });
});
