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

  it('gates the optional ?inv=a/?inv=b 3D views (PC and phone) and keeps them in sync with the page shaders', () => {
    assert.equal(source.match(/js\/inv-/g)?.length, 1);
    const invLoader = source.match(/<script>[^<]*js\/inv-[^<]*<\/script>/)?.[0] ?? '';
    assert.match(invLoader, /\[\?&\]inv=\(\[ab\]\)/);
    const invIf = invLoader.match(/if\(m&&[\s\S]*?\)\{/)?.[0] ?? '';
    assert.ok(!invIf.includes('!STILL'));
    assert.ok(!invIf.includes('!window.WORLD'));
    assert.ok(invIf.includes('prefers-reduced-motion:reduce'));
    assert.ok(invIf.includes("getContext('webgl2')"));
    assert.ok(invLoader.indexOf(invIf) < invLoader.indexOf('js/inv-'));
    assert.ok(source.includes('.shots.on3d img{opacity:0}'));

    const bootScript = source.match(/<script>(\/\* Phones and tablets[\s\S]*?)<\/script>/)?.[1] ?? '';
    const loaderCode = invLoader.replace(/^<script>|<\/script>$/g, '');
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const route = new Function(
      'search',
      'coarse',
      'reduced',
      'hasWebgl2',
      'theme',
      `const classes=new Set(),preloads=[],scripts=[];
       const window={BEADS:null};
       const matchMedia=q=>({matches:(q.includes('coarse')&&coarse)||(q.includes('reduced-motion')&&reduced)});
       const navigator={platform:coarse?'iPhone':'MacIntel',maxTouchPoints:coarse?5:0};
       const location={search};
       const document={
         documentElement:{dataset:{theme},classList:{add:(...a)=>a.forEach(c=>classes.add(c)),remove:(...a)=>a.forEach(c=>classes.delete(c)),contains:c=>classes.has(c)}},
         head:{append:el=>el.rel==='preload'?preloads.push(el.href):scripts.push(el.src)},
         createElement:tag=>tag==='canvas'?{getContext:k=>k==='webgl2'&&hasWebgl2?{}:null}:{}
       };
       const addEventListener=(ev,fn)=>{if(ev==='load')fn()};
       ${bootScript}
       const STILL=window.STILL;
       ${loaderCode}
       return {classes:[...classes].sort(),preloads,scripts,world:window.WORLD,still:STILL};`
    ) as (search: string, coarse: boolean, reduced: boolean, hasWebgl2: boolean, theme?: string) => {
      classes: string[];
      preloads: string[];
      scripts: string[];
      world: boolean;
      still: boolean;
    };

    assert.deepEqual(route('', false, false, true), { classes: [], preloads: [], scripts: [], world: false, still: false });
    assert.deepEqual(route('', true, false, true), { classes: [], preloads: [], scripts: [], world: false, still: true });
    assert.deepEqual(route('?inv=a', false, false, true), { classes: [], preloads: [], scripts: ['js/inv-a.js'], world: false, still: false });
    assert.deepEqual(route('?inv=b', false, false, true), { classes: ['invb'], preloads: [], scripts: ['js/inv-b.js'], world: false, still: false });
    assert.deepEqual(route('?inv=a', true, false, true), { classes: ['invm'], preloads: [], scripts: ['js/inv-a-m.js'], world: false, still: true });
    assert.deepEqual(route('?inv=b', true, false, true, 'dark'), {
      classes: ['invb', 'invm'],
      preloads: ['img/b-atlas-d.webp'],
      scripts: ['js/inv-b-m.js'],
      world: false,
      still: true,
    });
    assert.deepEqual(route('?inv=b', true, false, true, 'light'), {
      classes: ['invb', 'invm'],
      preloads: ['img/b-atlas-l.webp'],
      scripts: ['js/inv-b-m.js'],
      world: false,
      still: true,
    });
    assert.deepEqual(route('?3d=1&inv=a', true, false, true), {
      classes: ['invm', 'world'],
      preloads: [],
      scripts: ['js/inv-a-m.js'],
      world: true,
      still: false,
    });
    assert.deepEqual(route('?3d=1&inv=b', true, false, true, 'light'), {
      classes: ['invb', 'invm', 'world'],
      preloads: ['img/b-atlas-l.webp'],
      scripts: ['js/inv-b-m.js'],
      world: true,
      still: false,
    });
    assert.deepEqual(route('?inv=b', true, true, true), { classes: [], preloads: [], scripts: [], world: false, still: true });
    assert.deepEqual(route('?inv=b', true, false, false), { classes: [], preloads: [], scripts: [], world: false, still: true });

    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const loaderCase = new Function(
      'mode',
      `const classes=new Set(),scripts=[];let red=false,onLoad=()=>{};
       const window={BEADS:null};
       const matchMedia=q=>({matches:(q.includes('coarse'))||(q.includes('reduced-motion')&&red)});
       const navigator={platform:'iPhone',maxTouchPoints:5},location={search:'?inv=b'};
       const document={
         documentElement:{dataset:{theme:'dark'},classList:{add:(...a)=>a.forEach(c=>classes.add(c)),remove:(...a)=>a.forEach(c=>classes.delete(c)),contains:c=>classes.has(c)}},
         head:{append:el=>{if(el.rel!=='preload')scripts.push(el)}},
         createElement:tag=>tag==='canvas'?{getContext:k=>k==='webgl2'?{}:null}:{}
       };
       const addEventListener=(ev,fn)=>{if(ev==='load')onLoad=fn};
       ${bootScript}
       const STILL=window.STILL;
       if(mode==='early')red=true;
       ${loaderCode}
       if(mode==='load')red=true;
       onLoad();
       const before=[...classes].sort();
       if(mode==='err')scripts[0]?.onerror?.();
       return {before,classes:[...classes].sort(),scripts:scripts.length};`
    ) as (mode: 'err' | 'early' | 'load') => { before: string[]; classes: string[]; scripts: number };
    assert.deepEqual(loaderCase('err'), { before: ['invb', 'invm'], classes: [], scripts: 1 });
    assert.deepEqual(loaderCase('early'), { before: [], classes: [], scripts: 0 });
    assert.deepEqual(loaderCase('load'), { before: [], classes: [], scripts: 0 });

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

    for (const file of ['inv-a-m.js', 'inv-b-m.js']) {
      const fullPath = path.join(DIR, 'js', file);
      assert.ok(fs.existsSync(fullPath), `${file} is missing`);
      const body = fs.readFileSync(fullPath, 'utf8');
      assert.ok(Buffer.byteLength(body, 'utf8') < 16 * 1024, `${file} must be under 16 KB`);
      assert.doesNotMatch(body, /\bimport\b|http|\beval\b/);
      assert.equal(envLine(body), envLine(shaders));
      assert.ok(body.includes("touchAction='pan-y pinch-zoom'"), `${file} must keep vertical scrolling and pinch zoom`);
      assert.ok(body.includes('passive:true'), `${file} must use passive listeners`);
      for (const token of ['MAX_TEXTURE_SIZE', 'gl.getError()', 'drawingBufferWidth', 'drawingBufferHeight', 'performance.now()-lastDraw<500', 'reset']) {
        assert.ok(body.includes(token), `${file} must include ${token}`);
      }
    }
    const invBM = fs.readFileSync(path.join(DIR, 'js', 'inv-b-m.js'), 'utf8');
    assert.ok(!invBM.includes('marginTop'), 'inv-b-m.js must not set inline marginTop');
    assert.ok(invBM.includes('CW=220,CH=400,N=28,COLS=16'), 'inv-b-m.js must use the 220x400 N=28 atlas');
    assert.ok(invBM.includes('28*K'), 'inv-b-m.js must fade outer 28 css px');
    assert.equal(invBM.match(/root\.classList\.remove\('invb','invm'\)/g)?.length, 5);

    for (const atlas of ['b-atlas-d.webp', 'b-atlas-l.webp']) {
      const atlasPath = path.join(DIR, 'img', atlas);
      assert.ok(fs.existsSync(atlasPath), `${atlas} is missing`);
      assert.ok(fs.statSync(atlasPath).size < 250 * 1024, `${atlas} must be under 250 KB`);
    }

    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    assert.ok(metal.includes('get running(){return !dead&&!document.hidden}'));
    const fps = fs.readFileSync(path.join(DIR, 'js', 'fps.js'), 'utf8');
    assert.ok(fps.includes('(window.__invA||window.__invB)?.stats?.()'));
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const runFps = new Function(
      'lang',
      'on',
      `let tick=()=>{},onClick=()=>{},resets=0;
       const el={style:{},textContent:'',addEventListener:(e,f)=>{if(e==='click')onClick=f}};
       const document={hidden:false,documentElement:{dataset:lang?{lang}:{},lang:''},body:{append(){}},createElement:()=>el,querySelector:()=>null};
       const window={__invB:{stats:()=>({on,fps:60,med:16.7,worst:33,px:100,K:2}),reset:()=>{resets++}}};
       const requestAnimationFrame=()=>0,setInterval=f=>{tick=f},performance={now:()=>1000},devicePixelRatio=2;
       ${fps};tick();onClick();return {text:el.textContent,resets};`
    ) as (lang: string, on: boolean) => { text: string; resets: number };
    assert.deepEqual(runFps('ko', false), { text: 'iNVTRY 멈춤\n누르면 다시 잽니다', resets: 1 });
    assert.deepEqual(runFps('', false), { text: 'iNVTRY 멈춤\n누르면 다시 잽니다', resets: 1 });
    assert.deepEqual(runFps('en', false), { text: 'iNVTRY paused\n누르면 다시 잽니다', resets: 1 });
    assert.match(runFps('en', true).text, /^iNVTRY 60회\/초/);

    const css = source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
    assert.ok(css.includes('.invb .st3{align-self:end}'));
    assert.ok(css.includes('.invb.invm .st3{margin-top:246px}'));
    assert.ok(css.includes('.st3.rail3d h3{position:relative;padding-left:18px}'));
    for (const rule of css.match(/[^}]*\.invb[^{]*\{/g) ?? []) {
      assert.ok(rule.includes('.st3'), `CSS rule with .invb must also include .st3: ${rule}`);
    }
    for (const rule of css.match(/[^}]*margin-top\s*:\s*246px[^}]*/g) ?? []) {
      assert.ok(rule.includes('.invb.invm'), `246px top margin must only apply to .invb.invm: ${rule}`);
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
