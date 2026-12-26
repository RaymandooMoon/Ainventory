import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fillCeoPage } from '../../worker/ceoPage.js';
import { createWorkerHandler } from '../../worker/index.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DIR = path.join(ROOT, 'site', 'public', 'ceo');
const source = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const WORDS = { CEO_EMPLOYER_KO: '가나 & 다라', CEO_EMPLOYER_EN: 'Example $& Company' };

const envWith = (words: unknown) => ({
  ASSETS: {
    fetch: async (request: Request) =>
      new URL(request.url).pathname === '/ceo/'
        ? new Response(source, { headers: { 'Content-Type': 'text/html', ETag: '"unfilled"' } })
        : new Response('missing', { status: 404 }),
  },
  DEV_BOARD_KV: { get: async () => words },
});
const get = (url: string, words: unknown = WORDS, init: RequestInit = {}) =>
  createWorkerHandler().fetch(new Request(`https://ainvtry.com${url}`, init), envWith(words), { waitUntil() {} });

describe('Resume page at /ceo/', () => {
  it('fills the private words in and never keeps the unfilled page\'s ETag', async () => {
    const response = await get('/ceo/', WORDS, { headers: { 'If-None-Match': '"unfilled"' } });
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('etag'), null);
    assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
    assert.ok(html.includes('<span lang="ko">가나 &amp; 다라</span>'));
    assert.ok(html.includes('<span lang="en">Example $&amp; Company</span>'));
    assert.doesNotMatch(html, /\{\{|CEO_EMPLOYER/);
  });

  it('answers 503 instead of showing a placeholder', async () => {
    for (const words of [null, {}, { ...WORDS, CEO_EMPLOYER_KO: ' ' }]) {
      const response = await get('/ceo/', words);
      assert.equal(response.status, 503);
      assert.doesNotMatch(await response.text(), /CEO_EMPLOYER/);
    }
    assert.equal(fillCeoPage(`${source}{{OTHER_WORD}}`, WORDS), null);
  });

  it('keeps one address and lets link preview bots in', async () => {
    const redirect = await get('/ceo?ref=1');
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('location'), '/ceo/?ref=1');
    const bot = await get('/ceo/', WORDS, { headers: { 'User-Agent': 'LinkedInBot/1.0 (compatible; Mozilla/5.0)' } });
    assert.equal(bot.status, 200);
  });

  it('ships every file it asks for, from our own domain only, with a preview card', () => {
    for (const [, file] of source.matchAll(/(?:src="|url\()((?:img|js)\/[^")]+)/g)) {
      assert.ok(fs.existsSync(path.join(DIR, file)), `${file} is missing`);
    }
    assert.doesNotMatch(source, /cdn\.|claude:search/);
    assert.ok(source.includes('<link rel="canonical" href="https://ainvtry.com/ceo/">'));
    assert.ok(source.includes('<meta property="og:image" content="https://ainvtry.com/ceo/img/og.jpg">'));
    assert.equal(source.match(/\{\{[A-Z_]+\}\}/g)?.length, 2);
    const wrangler = fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8');
    for (const route of ['"/ceo"', '"/ceo/"', '"/ceo/index.html"']) assert.ok(wrangler.includes(route));
  });

  it('defaults to dark mode with a theme switch and no system-setting rules', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    assert.match(source, /<html lang="en" data-lang="en" data-theme="dark">/);
    const metaThemeAt = source.indexOf('<meta name="theme-color" content="#08080b">');
    const themeScriptAt = source.indexOf('invtry-site-theme');
    const firstStylesheetAt = source.search(/<link\b[^>]*rel="stylesheet"|<style\b/);
    assert.ok(metaThemeAt > 0 && themeScriptAt > metaThemeAt, 'theme-color meta must precede theme script');
    assert.ok(firstStylesheetAt > themeScriptAt, 'theme script must precede the first stylesheet');
    assert.doesNotMatch(source, /prefers-color-scheme/);
    assert.doesNotMatch(metal, /prefers-color-scheme/);
    const bar = source.match(/<nav class="bar"><div class="wrap">([\s\S]*?)<\/div><\/nav>/)?.[1] ?? '';
    assert.ok(bar.startsWith('<button type="button" class="mode" id="mode">'), 'mode switch must be first in bar');
    assert.match(bar, /<span class="seg" role="group" aria-label="Language"><button[^>]*>한국어<\/button><button[^>]*>EN<\/button><\/span>$/);
  });

  it('starts no 3D on phones and tablets, and does on a computer', () => {
    const flag = source.match(/window\.STILL=[^;]+;/)?.[0] ?? '';
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const background = source.match(/if\(!STILL&&![\s\S]*?addEventListener\('load',go,\{once:true\}\)\}/)?.[0] ?? '';
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const starts = new Function('coarse', 'navigator', `
      let asked=0;const window={BEADS:null},matchMedia=q=>({matches:q.includes('coarse')&&coarse});
      const document={readyState:'loading',createElement:()=>({getContext:()=>{asked++;return {}}})},addEventListener=()=>{};
      ${flag}const STILL=window.STILL;${background}
      return [STILL,asked]`) as (coarse: boolean, nav: object) => [boolean, number];
    assert.deepEqual(starts(true, { platform: 'iPhone', maxTouchPoints: 5 }), [true, 0]);
    assert.deepEqual(starts(false, { platform: 'MacIntel', maxTouchPoints: 5 }), [true, 0], 'an iPad with a trackpad');
    assert.deepEqual(starts(false, { platform: 'MacIntel', maxTouchPoints: 0 }), [false, 1]);
    assert.deepEqual(starts(false, { platform: 'Win32', maxTouchPoints: 10 }), [false, 1], 'a laptop with a touch screen');
    assert.match(metal, /if\(!D\|\|STILL\|\|/);
  });

  it('lowers quality only when that makes frames faster, and leaves a capped device alone', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const steps = metal.slice(metal.indexOf('const stats=()'), metal.indexOf('const loop=n'));
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const run = new Function(
      'frameMs',
      'seconds',
      `let qStep=0,qMed=0,qLong=0,dead=false,iv=[],probe=null,capped=0,goodSince=0,upWait=20000,upAt=0,t=0,zone=1,scene=1,again=2,cntOn=false;
       const QMAX=6,window={},root={classList:{remove(){}}},applyStep=s=>{qStep=s},stop=()=>{dead=true};${steps};
       while(t<seconds*1000&&!dead){zone=t<20000?1:2;const d=frameMs(qStep,t);t+=d;stepQ(t,d)}return {qStep,dead};`
    ) as (frameMs: (step: number, t: number) => number, seconds: number) => { qStep: number; dead: boolean };
    assert.deepEqual(run(() => 16.7, 30), { qStep: 0, dead: false });
    assert.deepEqual(run(() => 33.3, 45), { qStep: 0, dead: false }, 'Low Power Mode keeps the full picture');
    assert.deepEqual(run((step) => (step < 3 ? 33.3 : 16.7), 15), { qStep: 3, dead: false });
    assert.deepEqual(run((step) => (step < 5 ? 33.3 : 16.7), 20), { qStep: 5, dead: false }, 'a late step still counts');
    assert.equal(run((step, t) => (t > 20000 && step >= 3 ? 16.7 : 33.3), 40).qStep, 3, 'a new scene is tested again');
    assert.equal(run(() => 400, 200).dead, true, 'the still picture takes over when no step helps');
  });

  it('keeps the tall canvas flags and shader guards wired across the 3D files', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const shaders = fs.readFileSync(path.join(DIR, 'js', 'metal-shaders.js'), 'utf8');
    assert.ok(source.includes('.world .gl{position:absolute'));
    assert.ok(source.includes('window.WORLD='));
    assert.ok(metal.includes('if(cv.width!==w)cv.width=w'));
    assert.ok(!metal.includes('style.transform'));
    assert.ok(!metal.includes('will-change'));
    assert.equal(shaders.match(/pad\[0\]\.x/g)?.length, 2);
    assert.equal(shaders.match(/(?:vec3f\(lm\.x\)|lm\.x)\+\(lm\.y-lm\.x\)/g)?.length, 2);
  });

  it('cuts the tall canvas into short ones only at ?3d=1&card=b&v=2', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const fps = fs.readFileSync(path.join(DIR, 'js', 'fps.js'), 'utf8');
    const flag = metal.match(/const V2=([^,]+),/)?.[1] ?? '';
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const on = new Function('WORLD', 'cb', 'search', `const root={classList:{contains:()=>cb}},location={search};return ${flag}`) as (
      world: boolean,
      cb: boolean,
      search: string
    ) => boolean;
    assert.equal(on(true, true, '?3d=1&card=b&v=2'), true);
    assert.equal(on(true, true, '?3d=1&card=b&v=2&fps=1'), true);
    assert.equal(on(true, true, '?3d=2&card=b&v=2'), false, '3d=2 stays off');
    assert.equal(on(true, true, '?3d=10&card=b&v=2'), false);
    assert.equal(on(true, true, '?3d=1&card=b'), false);
    assert.equal(on(true, true, '?3d=1&card=b&v=20'), false);
    assert.equal(on(true, true, '?3d=1&card=a&v=2'), false);
    assert.equal(on(true, false, '?3d=1&v=2'), false, 'only on B');
    assert.equal(on(false, true, '?3d=1&card=b&v=2'), false, 'never on the plain page or a computer');
    assert.equal(on(false, true, '?card=b&v=2'), false, 'never on the plain page or a computer');
    // the cuts fall on whole pixels: heights in fours, densities in quarters
    const lay = metal.match(/const lay=vh=>\{const ts=([^,]+),n=([^,]+),/);
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const size = new Function('vh', `const ts=${lay?.[1]},n=${lay?.[2]};return [ts,n]`) as (vh: number) => [number, number];
    for (const vh of [420, 667, 874, 912, 1366]) {
      const [ts, n] = size(vh);
      assert.equal(ts % 4, 0);
      assert.ok(ts * (n - 1) >= vh + ts, 'the window and half a canvas each side are covered');
      assert.ok(ts * n * 430 * 2.5 * 2.5 * 4 < 20e6 * Math.max(1, vh / 912), 'a few megabytes, not a page');
    }
    assert.match(metal, /Math\.round\(Math\.min\(KV,devicePixelRatio\|\|1,maxPx\/cw\)\*vq\*4\)\/4/);
    assert.ok(
      metal.includes(
        'if(WORLD&&K&&cw===W&&performance.now()-movedAt<400){if(V2){if(k!==K||ch!==CH)busy=true;k=K;ch=CH}else{k=K;ch=CH;scr=SCR;ct=CT}}'
      ),
      'V2 keeps K and CH fixed while scrolling and marks busy while a resize waits'
    );
    assert.ok(metal.includes("QKEY=V2?'ceo:qstepv2':"), 'the step B fell to is not carried over');
    assert.ok(metal.includes('if(WORLD&&!V2){const w=root.clientWidth'), 'no height limit');
    assert.ok(fps.includes('i.tiles') && fps.includes('i.K'));
  });

  it('gates the optional ?inv=a 3D phone view and keeps it in sync with the page shaders', () => {
    assert.equal(source.match(/js\/inv-/g)?.length, 1);
    const invLoader = source.match(/<script>[^<]*js\/inv-[^<]*<\/script>/)?.[0] ?? '';
    assert.match(invLoader, /\[\?&\]inv=\(\[ab\]\)/);
    const invIf = invLoader.match(/if\(m&&[\s\S]*?\)\{/)?.[0] ?? '';
    assert.ok(invIf.includes('!STILL'));
    assert.ok(invIf.includes('!window.WORLD'));
    assert.ok(invIf.includes('prefers-reduced-motion:reduce'));
    assert.ok(invIf.includes("getContext('webgl2')"));
    assert.ok(invLoader.indexOf(invIf) < invLoader.indexOf('js/inv-'));
    assert.ok(source.includes('.shots.on3d img{opacity:0}'));

    const invAPath = path.join(DIR, 'js', 'inv-a.js');
    assert.ok(fs.existsSync(invAPath), 'inv-a.js is missing');
    const invA = fs.readFileSync(invAPath, 'utf8');
    assert.ok(Buffer.byteLength(invA, 'utf8') < 14 * 1024, 'inv-a.js must be under 14 KB');
    assert.doesNotMatch(invA, /\bimport\b|http|\beval\b/);

    const shaders = fs.readFileSync(path.join(DIR, 'js', 'metal-shaders.js'), 'utf8');
    const envLine = (text: string) => text.split('\n').find((line) => line.startsWith('vec3 env('));
    assert.ok(envLine(shaders), 'metal-shaders.js must define vec3 env(');
    assert.equal(envLine(invA), envLine(shaders));

    const invBPath = path.join(DIR, 'js', 'inv-b.js');
    assert.ok(fs.existsSync(invBPath), 'inv-b.js is missing');
    const invB = fs.readFileSync(invBPath, 'utf8');
    assert.ok(Buffer.byteLength(invB, 'utf8') < 24 * 1024, 'inv-b.js must be under 24 KB');
    assert.doesNotMatch(invB, /\bimport\b|http|\beval\b|texImage2D|img\//);
    assert.equal(envLine(invB), envLine(shaders));

    const css = source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
    assert.ok(css.includes('.invb .st3{align-self:end}'));
    assert.ok(css.includes('.st3.rail3d h3{position:relative;padding-left:18px}'));
    for (const rule of css.match(/[^}]*\.invb[^{]*\{/g) ?? []) {
      assert.ok(rule.includes('.st3'), `CSS rule with .invb must also include .st3: ${rule}`);
    }
    const st3 = source.match(/<ol class="st3">([\s\S]*?)<\/ol>/)?.[1] ?? '';
    assert.deepEqual(
      [...st3.matchAll(/<h3>([\s\S]*?)<\/h3>/g)].map((m) => m[1]),
      [
        '<span lang="ko">사기 전</span><span lang="en">Before buying</span>',
        '<span lang="ko">입기 전</span><span lang="en">Before wearing</span>',
        '<span lang="ko">팔기 전</span><span lang="en">Before selling</span>',
      ]
    );

    assert.equal(source.match(/<img\b[^>]*\bsrc="img\/p-[^"]+\.webp"[^>]*>/g)?.length, 8);
    assert.equal(source.match(/<figcaption>[\s\S]*?<\/figcaption>/g)?.length, 2);
  });
});
