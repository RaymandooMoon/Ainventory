import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

type Place = { x: number; y: number; r: number; kind: string };
type Path = { s0: number; s1: number; legs: [number, number, string, unknown][]; at: (s: number) => Place };

const source = readFileSync('site/public/ceo/js/gold.js', 'utf8');
/** Only the path function: without a <main> the script stops right after it. */
const makePath = (() => {
  const window: { GOLD_PATH?: (g: unknown) => Path } = {};
  vm.runInNewContext(source, { window, document: { documentElement: {}, querySelector: () => null }, matchMedia: () => ({ matches: false }), Math });
  return window.GOLD_PATH!;
})();

/** Places measured on the page at four widths. */
const page = (width: number, rail: boolean) => {
  const phone = width < 900, w = Math.min(width - 20, 1208), left = (width - w) / 2, k = phone ? (w - 12) / 1120 : 470 / 1120;
  const rodY = 4950;
  return {
    vh: 860, max: 7054, hang: [width / 2, 4699, phone ? 17 : 37, phone ? 87 : 186], r: 8, R: 12,
    rod: [left + 30 + 229 * k, left + 30 + 1040 * k, rodY], rail: rail ? [left + 25, phone ? left + w - 25 : 560, 5715] : null,
    left: left + 9, right: left + w - 9, mid: phone ? left + w - 9 : 592, gap: 6640, edge: 7487, stop: [left + 226, 7594, 3.6],
  };
};

describe('the gold bead on its way down the résumé page', () => {
  for (const width of [360, 412, 1000, 1280]) {
    for (const rail of [true, false]) {
      it(`is one unbroken line inside the page at ${width}px ${rail ? 'with' : 'without'} the rail`, () => {
        const path = makePath(page(width, rail));
        let last = path.at(path.s0);
        for (let s = path.s0; s <= path.s1; s += 1) {
          const p = path.at(s);
          assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && p.r > 0);
          assert.ok(p.x - p.r >= 0);
          assert.ok(p.x + p.r <= width);
          assert.ok(Math.hypot(p.x - last.x, p.y - last.y) < 24, `a jump at ${s}`);
          last = p;
        }
        for (let i = 1; i < path.legs.length; i++) assert.equal(path.legs[i][0], path.legs[i - 1][1]);
      });
    }
  }

  it('starts in the hanger, ends as the full stop before the page does, and is the same on the way up', () => {
    const g = page(412, true), path = makePath(g);
    const start = path.at(-1e6);
    assert.deepEqual([start.x, start.y, start.r], g.hang.slice(0, 3));
    const end = path.at(1e6);
    [end.x, end.y, end.r].forEach((v, i) => assert.ok(Math.abs(v - g.stop[i]) < 1e-4));
    assert.ok(path.s1 <= g.max);
    const at = [4300, 4600, 5300, 6000, 7000], down = at.map(s => path.at(s)), up = [...at].reverse().map(s => path.at(s)).reverse();
    assert.deepEqual(up, down);
  });

  it('stays in the window while it travels', () => {
    const g = page(412, true), path = makePath(g);
    for (let s = path.s0; s <= path.s1; s += 10) {
      const y = path.at(s).y - s;
      assert.ok(y > g.vh * 0.1 && y < g.vh * 0.9, `${y} at ${s}`);
    }
  });
});

describe('the page around the gold bead', () => {
  const html = readFileSync('site/public/ceo/index.html', 'utf8'), metal = readFileSync('site/public/ceo/js/metal.js', 'utf8');
  it('keeps the full stop as text in both languages', () => {
    assert.ok(html.includes('편하게 메일 주세요<i class="dot">.</i></span><span lang="en">Email me anytime<i class="dot">.</i></span></h2>'));
    assert.match(html, /\.goldb\{[^}]*pointer-events:none/);
    assert.ok(source.includes("el.setAttribute('aria-hidden','true')"));
  });
  it('is one bead, without a graphics context of its own', () => {
    assert.doesNotMatch(source, /getContext|createElement\('canvas'\)/);
    assert.ok(metal.includes('const away=()=>zone===4&&!!window.__gold?.away'));
    assert.ok(metal.includes('!(gone&&i===N-1)'));
  });
});

describe('the hand-over between the hanger and the bead', () => {
  it('hides the travelling bead only after the hanger was drawn with its own again', () => {
    assert.ok(source.includes('if(api.seen&&left-->0)requestAnimationFrame(hide)'));
    assert.ok(readFileSync('site/public/ceo/js/metal.js', 'utf8').includes('if(window.__gold)window.__gold.seen=a'));
  });
  it('measures the window without making the page longer', () => {
    assert.ok(source.includes('position:absolute;left:0;top:0;visibility:hidden'));
  });
});
