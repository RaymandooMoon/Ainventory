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
    assert.ok(source.includes('<meta property="og:image" content="https://ainvtry.com/ceo/img/og.jpg?v=20270102">'));
    assert.equal(source.match(/\{\{[A-Z_]+\}\}/g)?.length, 2);
    const wrangler = fs.readFileSync(path.join(ROOT, 'wrangler.jsonc'), 'utf8');
    for (const route of ['"/ceo"', '"/ceo/"', '"/ceo/index.html"']) assert.ok(wrangler.includes(route));
  });

  it('defaults to dark mode with a theme switch and no system-setting rules', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    assert.match(source, /<html lang="en" data-lang="en" data-theme="dark" data-month="\{\{M:month\}\}">/);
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

  it('starts no moving background on phones and tablets, and does on a computer', () => {
    const flag = source.match(/window\.STILL=[^;]+;/)?.[0] ?? '';
    const probe = source.match(/window\.GL2=.*?return !!g\};/)?.[0] ?? '';
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const background = source.match(/if\(!STILL&&![\s\S]*?addEventListener\('load',go,\{once:true\}\)\}/)?.[0] ?? '';
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const starts = new Function('coarse', 'navigator', `
      let asked=0;const CEO_MONTHS={apply:()=>null},window={BEADS:null},matchMedia=q=>({matches:q.includes('coarse')&&coarse});
      const document={readyState:'loading',createElement:()=>({getContext:()=>{asked++;return {getExtension:()=>null}}})},addEventListener=()=>{};
      ${probe}${flag}const STILL=window.STILL,{GL2}=window;${background}
      return [STILL,asked]`) as (coarse: boolean, nav: object) => [boolean, number];
    assert.deepEqual(starts(true, { platform: 'iPhone', maxTouchPoints: 5 }), [true, 0]);
    assert.deepEqual(starts(false, { platform: 'MacIntel', maxTouchPoints: 5 }), [true, 0], 'an iPad with a trackpad');
    assert.deepEqual(starts(false, { platform: 'MacIntel', maxTouchPoints: 0 }), [false, 1]);
    assert.deepEqual(starts(false, { platform: 'Win32', maxTouchPoints: 10 }), [false, 1], 'a laptop with a touch screen');
    assert.match(metal, /if\(!D\|\|STILL\|\|/);
  });

  it('lowers quality only when that makes frames faster, and leaves a capped device alone', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    assert.ok(metal.includes('const FLOOR=V2&&coarse?41.7:90;'));
    const steps = metal.slice(metal.indexOf('const stats=()'), metal.indexOf('const loop=n'));
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const run = new Function(
      'frameMs',
      'seconds',
      'V2',
      `const FLOOR=V2?41.7:90,sessionStorage={setItem(){}};let qStep=0,qMed=0,qLong=0,dead=false,iv=[],probe=null,capped=0,goodSince=0,upWait=20000,upAt=0,t=0,zone=1,scene=1,again=2,cntOn=false;
       const QMAX=6,window={},root={classList:{remove(){}}},applyStep=s=>{qStep=s},stop=()=>{dead=true};${steps};
       while(t<seconds*1000&&!dead){zone=t<20000?1:2;const d=frameMs(qStep,t);t+=d;stepQ(t,d)}return {qStep,dead};`
    ) as (frameMs: (step: number, t: number) => number, seconds: number, V2?: boolean) => { qStep: number; dead: boolean };
    assert.deepEqual(run(() => 16.7, 30), { qStep: 0, dead: false });
    assert.deepEqual(run(() => 33.3, 45), { qStep: 0, dead: false }, 'Low Power Mode keeps the full picture');
    assert.deepEqual(run((step) => (step < 3 ? 33.3 : 16.7), 15), { qStep: 3, dead: false });
    assert.deepEqual(run((step) => (step < 5 ? 33.3 : 16.7), 20), { qStep: 5, dead: false }, 'a late step still counts');
    assert.equal(run((step, t) => (t > 20000 && step >= 3 ? 16.7 : 33.3), 40).qStep, 3, 'a new scene is tested again');
    assert.equal(run(() => 400, 200).dead, true, 'the still picture takes over when no step helps');
    assert.equal(run(() => 60, 200).dead, false);
    // phones: under 24 a second at the last step, twice in a row
    assert.equal(run(() => 60, 60, true).dead, true);
    assert.deepEqual(run(() => 33.3, 45, true), { qStep: 0, dead: false }, 'Low Power Mode keeps the full picture');
    assert.equal(run((step) => (step < 6 ? 60 : 33.3), 60, true).dead, false, 'the last step is enough');
  });

  it('counts along with the beads and pours the rain on computers too', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    assert.ok(metal.includes("CNT=CARD!=='a'"));
    assert.ok(metal.includes('if(CNT){cntOn=true;'));
    assert.ok(metal.includes('G.p0=Math.min(G.t0,G.tb-vh*.3);'));
    // every page dims the beads that pass behind the words
    assert.ok(metal.includes(':{3:[.87,.22]},'));
    // the thin plates stay with ?card=b and the phones
    assert.ok(source.includes("if(c==='a'||c==='b')R.classList.add('c'+c)"));
    assert.ok(metal.includes("addEventListener('beforeprint'"));
  });

  it('shows the cloth logo as a still picture first and one copy of three.js', () => {
    const host = source.slice(source.indexOf('<div class="l3d" id="cloth"'), source.indexOf('<h2>', source.indexOf('id="cloth"')));
    assert.match(host, /role="img" aria-label="iNVTRY"/);
    const files = [...host.matchAll(/\/assets\/logo3d\/v2\/[\w-]+\.webp/g)].map((m) => m[0]);
    assert.equal(new Set(files).size, 6);
    for (const file of files) assert.ok(fs.existsSync(path.join(DIR, '..', file)), file);
    // the live one: near the window only, never over a page that keeps its stills
    assert.ok(source.includes('no=()=>!near||logo||busy||STILL||calm.matches||window.__metal?.own'));
    assert.ok(source.includes('logo?.freeze(!!window.__metal?.own)') && source.includes('if(!no())logo=m.mount('));
    assert.ok(source.includes('logo?.destroy()'));
    assert.ok(source.includes("type:'module',src:'js/site-background.js'"));
    for (const file of ['logo3d.js', 'site-background.js']) {
      const code = fs.readFileSync(path.join(DIR, 'js', file), 'utf8');
      assert.ok(code.includes('from"./three-shared.js"'), `${file} shares three`);
      assert.ok(code.length < 200_000, `${file} has no copy of three`);
    }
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

  it('shows the bead count of every company on computers too, not only on phones', () => {
    assert.equal(/\.cnt\{[^}]*display:none/.test(source), false);
    assert.equal(/\.cb \.(pre \.)?cnt/.test(source), false, 'no count rule waits for the phone look');
    // 2023.09 to the running month, which counts from its first day
    const page = fillCeoPage(source, WORDS, Date.parse('2027-01-01T00:00:00+09:00')) ?? '';
    const counts = [...page.matchAll(/data-cnt="(\d)"[^>]*><b aria-hidden="true">(\d+)<\/b>/g)].map((m) => Number(m[2]));
    assert.deepEqual(counts, [16, 19, 16, 13, 41, 19]);
    assert.doesNotMatch(source, /진행 중입니다|still in progress/);
  });
  it('draws short canvases on phones and at ?3d=1&card=b&v=2, and nowhere else', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const fps = fs.readFileSync(path.join(DIR, 'js', 'fps.js'), 'utf8');
    const flag = metal.match(/const V2=([^,]+),/)?.[1] ?? '';
    assert.equal(flag, "WORLD&&root.classList.contains('cb')&&!!window.BEADV2");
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
    // one scene at a time: the clothes scenes wait while beads or the big metal move, and the metal keeps its picture while they draw
    assert.ok(metal.includes('own=flowOn||(heroOn||forgeOn)&&!window.__cloth?.first();yields=!own&&others();if(yields&&!h||o&&!own)wake()'));
    assert.ok(metal.includes("t.j=j;t.e=0;t.k='';") && metal.includes("t.e=1;t.k=''}continue}") && metal.includes('if(yields&&!mv&&t.k===look)continue;'), 'a canvas laid anew is always drawn');
    assert.match(metal, /t\.c\.height=h\}t\.k='';/, 'a canvas of a new size is drawn again');
    assert.ok(metal.includes('const coarse=!!window.TOUCH||') && source.includes('P=window.TOUCH=window.STILL'), 'a tablet with a trackpad gets the limits of a tablet');
    for (const f of ['inv-a-m.js', 'inv-b-m.js']) assert.ok(fs.readFileSync(path.join(DIR, 'js', f), 'utf8').includes('!window.__metal?.own'));
    assert.ok(metal.includes("QKEY=V2?'ceo:qstepv2':"), 'the step B fell to is not carried over');
    assert.ok(metal.includes('if(WORLD&&!V2){const w=root.clientWidth'), 'no height limit');
    assert.ok(fps.includes('i.tiles') && fps.includes('i.K'));
  });

  it('gates the optional ?inv=a/?inv=b 3D views (PC and phone) and keeps them in sync with the page shaders', () => {
    assert.equal(source.match(/js\/inv-/g)?.length, 1);
    const bootScript = source.match(/<script>(\/\* Phones and tablets[\s\S]*?)<\/script>/)?.[1] ?? '';
    assert.ok(bootScript.includes('URLSearchParams(location.search)'));
    assert.ok(bootScript.includes("window.INV=''") && bootScript.includes('window.INV=v'));
    assert.ok(bootScript.includes('prefers-reduced-motion:reduce'));
    assert.ok(bootScript.includes("getContext('webgl2')"));
    assert.ok(bootScript.includes("iq==null?'ab'") && bootScript.includes('hardwareConcurrency') && bootScript.includes('deviceMemory'));
    assert.ok(source.includes('.invb .st3{align-self:end;margin-top:190px}'));
    assert.ok(source.includes('@media(max-width:899px){.invb .st3{margin-top:246px}}'));
    const invLoader = source.match(/<script>[^<]*js\/inv-[^<]*<\/script>/)?.[0] ?? '';
    assert.doesNotMatch(invLoader, /location\.search|URLSearchParams|exec\(/);
    assert.ok(invLoader.includes('window.INV'));
    const invIf = invLoader.match(/if\(v&&[\s\S]*?\)\{/)?.[0] ?? '';
    assert.ok(!invIf.includes('!STILL'));
    assert.ok(!invIf.includes('!window.WORLD'));
    assert.ok(invIf.includes('prefers-reduced-motion:reduce'));
    assert.ok(invLoader.indexOf(invIf) < invLoader.indexOf('js/inv-'));
    assert.ok(source.includes('.shots.on3d img{opacity:0}'));

    const loaderCode = invLoader.replace(/^<script>|<\/script>$/g, '');
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const route = new Function(
      'search',
      'coarse',
      'reduced',
      'hasWebgl2',
      'theme',
      'device',
      'wasSlow',
      `const classes=new Set(),preloads=[],scripts=[];
       const CEO_MONTHS={apply:()=>null},window={BEADS:null},sessionStorage={getItem:()=>wasSlow?'1':null};
       const matchMedia=q=>({matches:(q.includes('coarse')&&coarse)||(q.includes('reduced-motion')&&reduced)});
       const navigator={platform:coarse?'iPhone':'MacIntel',maxTouchPoints:coarse?5:0,...device};
       const location={search};
       const document={
         documentElement:{dataset:{theme},classList:{add:(...a)=>a.forEach(c=>classes.add(c)),remove:(...a)=>a.forEach(c=>classes.delete(c)),contains:c=>classes.has(c)}},
         head:{append:el=>el.rel==='preload'?preloads.push(el.href):scripts.push(el.src)},
         createElement:tag=>tag==='canvas'?{getContext:k=>k==='webgl2'&&hasWebgl2?{getExtension:()=>null}:null}:{}
       };
       const addEventListener=(ev,fn)=>{if(ev==='load')fn()};
       ${bootScript}
       const STILL=window.STILL;
       ${loaderCode}
       return {classes:[...classes].sort(),preloads,scripts,world:window.WORLD,still:STILL,inv:window.INV,short:!!window.BEADV2};`
    ) as (search: string, coarse: boolean, reduced: boolean, hasWebgl2: boolean, theme?: string, device?: Record<string, unknown>, wasSlow?: boolean) => {
      classes: string[];
      preloads: string[];
      scripts: string[];
      world: boolean;
      still: boolean;
      inv: string;
      short: boolean;
    };

    // phones and tablets draw the beads on the plain address; everything that says no leaves the still pictures
    const beads = { world: true, still: false, short: true };
    const stills = { world: false, still: true, short: false };
    const how = (...a: Parameters<typeof route>) => (({ world, still, short }) => ({ world, still, short }))(route(...a));
    for (const search of ['', '?fps=1', '?theme=light', '?inv=0', '?3d=1&card=b&v=2']) assert.deepEqual(how(search, true, false, true), beads, search);
    for (const search of ['?3d=0', '?card=b']) assert.deepEqual(how(search, true, false, true), stills, search);
    assert.deepEqual(how('', true, true, true), stills, 'reduced motion');
    assert.deepEqual(how('', true, false, false), stills, 'no WebGL2');
    assert.deepEqual(how('', true, false, true, 'dark', { connection: { saveData: true } }), stills, 'data saver');
    assert.deepEqual(how('', true, false, true, 'dark', { deviceMemory: 2, hardwareConcurrency: 8 }), stills, 'a small device');
    assert.deepEqual(how('', true, false, true, 'dark', { hardwareConcurrency: 2 }), beads, 'an iPhone');
    assert.deepEqual(how('', true, false, true, 'dark', {}, true), stills, 'it was too slow before in this tab');
    assert.deepEqual(how('?3d=1&card=b&v=2', true, false, true, 'dark', {}, true), beads, 'asked for by address');
    for (const search of ['?3d=2&card=b&v=2', '?3d=1&card=b', '?3d=1&card=b&v=20', '?3d=1&card=a&v=2', '?3d=1&v=2']) assert.equal(how(search, true, false, true).short, false, search);
    assert.deepEqual(how('', false, false, true), { world: false, still: false, short: false }, 'a computer keeps its own drawing');
    assert.deepEqual(how('?card=b&v=2', false, false, true), { world: false, still: false, short: false });

    assert.deepEqual(route('', false, false, true), { classes: ['invb'], preloads: ['img/b-atlas-d.webp'], scripts: ['js/inv-a.js', 'js/inv-b-m.js'], world: false, still: false, inv: 'ab', short: false });
    assert.deepEqual(route('', true, false, true), { classes: ['cb', 'invb', 'invm', 'world'], preloads: ['img/b-atlas-d.webp'], scripts: ['js/inv-a-m.js', 'js/inv-b-m.js'], world: true, still: false, inv: 'ab', short: true });
    // Safari reports 2 cores on every iPhone and no deviceMemory: that is not a slow device
    assert.equal(route('', true, false, true, 'dark', { hardwareConcurrency: 2 }).inv, 'ab');
    assert.equal(route('', true, false, true, 'dark', { deviceMemory: 2, hardwareConcurrency: 8 }).inv, '');
    assert.equal(route('', true, false, true, 'dark', { deviceMemory: 8, hardwareConcurrency: 2 }).inv, '');
    assert.equal(route('', true, false, true, 'dark', { deviceMemory: 8, hardwareConcurrency: 8 }).inv, 'ab');
    assert.deepEqual(route('', true, false, true, 'dark', { connection: { saveData: true } }).scripts, []);
    assert.deepEqual(route('?inv=a', false, false, true), { classes: [], preloads: [], scripts: ['js/inv-a.js'], world: false, still: false, inv: 'a', short: false });
    assert.deepEqual(route('?inv=b', false, false, true), { classes: ['invb'], preloads: ['img/b-atlas-d.webp'], scripts: ['js/inv-b-m.js'], world: false, still: false, inv: 'b', short: false });
    assert.deepEqual(route('?inv=a', true, false, true), { classes: ['cb', 'invm', 'world'], preloads: [], scripts: ['js/inv-a-m.js'], world: true, still: false, inv: 'a', short: true });
    assert.deepEqual(route('?inv=b', true, false, true, 'dark'), {
      classes: ['cb', 'invb', 'invm', 'world'],
      preloads: ['img/b-atlas-d.webp'],
      scripts: ['js/inv-b-m.js'],
      world: true,
      still: false,
      inv: 'b', short: true,
    });
    assert.deepEqual(route('?inv=b', true, false, true, 'light'), {
      classes: ['cb', 'invb', 'invm', 'world'],
      preloads: ['img/b-atlas-l.webp'],
      scripts: ['js/inv-b-m.js'],
      world: true,
      still: false,
      inv: 'b', short: true,
    });
    assert.deepEqual(route('?inv=%62', true, false, true, 'dark'), {
      classes: ['cb', 'invb', 'invm', 'world'],
      preloads: ['img/b-atlas-d.webp'],
      scripts: ['js/inv-b-m.js'],
      world: true,
      still: false,
      inv: 'b', short: true,
    });
    assert.deepEqual(route('?inv=%61', true, false, true), {
      classes: ['cb', 'invm', 'world'],
      preloads: [],
      scripts: ['js/inv-a-m.js'],
      world: true,
      still: false,
      inv: 'a', short: true,
    });
    assert.deepEqual(route('?inv=c', true, false, true), { classes: ['cb', 'world'], preloads: [], scripts: [], world: true, still: false, inv: '', short: true });
    assert.deepEqual(route('?inv=%63', true, false, true), { classes: ['cb', 'world'], preloads: [], scripts: [], world: true, still: false, inv: '', short: true });
    assert.deepEqual(route('?3d=1&inv=a', true, false, true), {
      classes: ['invm', 'world'],
      preloads: [],
      scripts: ['js/inv-a-m.js'],
      world: true,
      still: false,
      inv: 'a', short: false,
    });
    assert.deepEqual(route('?3d=1&inv=b', true, false, true, 'light'), {
      classes: ['invb', 'invm', 'world'],
      preloads: ['img/b-atlas-l.webp'],
      scripts: ['js/inv-b-m.js'],
      world: true,
      still: false,
      inv: 'b', short: false,
    });
    assert.deepEqual(route('?inv=b', true, true, true), { classes: [], preloads: [], scripts: [], world: false, still: true, inv: '', short: false });
    assert.deepEqual(route('?inv=b', true, false, false), { classes: [], preloads: [], scripts: [], world: false, still: true, inv: '', short: false });
    assert.deepEqual(route('?inv=0', false, false, true), { classes: [], preloads: [], scripts: [], world: false, still: false, inv: '', short: false });
    assert.deepEqual(route('', false, true, true), { classes: [], preloads: [], scripts: [], world: false, still: false, inv: '', short: false });
    assert.deepEqual(route('', true, false, false), { classes: [], preloads: [], scripts: [], world: false, still: true, inv: '', short: false });
    assert.deepEqual(route('?card=b', true, false, true, 'light'), { classes: ['cb', 'invb', 'invm'], preloads: ['img/b-atlas-l.webp'], scripts: ['js/inv-a-m.js', 'js/inv-b-m.js'], world: false, still: true, inv: 'ab', short: false });
    assert.deepEqual(route('?3d=1', true, false, true), { classes: ['invb', 'invm', 'world'], preloads: ['img/b-atlas-d.webp'], scripts: ['js/inv-a-m.js', 'js/inv-b-m.js'], world: true, still: false, inv: 'ab', short: false });
    const aM = fs.readFileSync(path.join(DIR, 'js', 'inv-a-m.js'), 'utf8');
    const bM = fs.readFileSync(path.join(DIR, 'js', 'inv-b-m.js'), 'utf8');
    assert.ok(aM.includes('ok&&(frozen||!mine())') && aM.includes('if(bad>=30&&stepped>1){frozen=true;window.__invB?.kick?.()}'));
    assert.ok(aM.includes('live:()=>!dead&&vis&&ready&&!frozen,kick') && bM.includes('if(dead||!vis||!ready||frozen)return false'), 'a view that stands still never holds the other one back');
    const limit = 'w<356||w>=900&&w<1080';
    assert.ok(bM.includes(limit) && source.includes(limit.replaceAll('w<', 'iw<').replaceAll('w>', 'iw>')), 'the rail has the same width limits at load and on resize');
    assert.ok(bM.includes('ok&&(frozen||!mine())') && bM.includes("list.classList.add('frz');window.__invA?.kick?.()") && bM.includes('?220:240'));

    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const loaderCase = new Function(
      'mode',
      `const classes=new Set(),scripts=[];let red=false,onLoad=()=>{};
       const CEO_MONTHS={apply:()=>null},window={BEADS:null};
       const sessionStorage={getItem:()=>null},matchMedia=q=>({matches:(q.includes('coarse'))||(q.includes('reduced-motion')&&red)});
       const navigator={platform:'iPhone',maxTouchPoints:5},location={search:'?inv=b'};
       const document={
         documentElement:{dataset:{theme:'dark'},classList:{add:(...a)=>a.forEach(c=>classes.add(c)),remove:(...a)=>a.forEach(c=>classes.delete(c)),contains:c=>classes.has(c)}},
         head:{append:el=>{if(el.rel!=='preload')scripts.push(el)}},
         createElement:tag=>tag==='canvas'?{getContext:k=>k==='webgl2'?{getExtension:()=>null}:null}:{}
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
       return {before,classes:[...classes].sort(),scripts:scripts.length,inv:window.INV};`
    ) as (mode: 'err' | 'early' | 'load') => { before: string[]; classes: string[]; scripts: number; inv: string };
    assert.deepEqual(loaderCase('err'), { before: ['cb', 'invb', 'invm', 'world'], classes: ['cb', 'world'], scripts: 1, inv: '' });
    assert.deepEqual(loaderCase('early'), { before: ['cb', 'world'], classes: ['cb', 'world'], scripts: 0, inv: '' });
    assert.deepEqual(loaderCase('load'), { before: ['cb', 'world'], classes: ['cb', 'world'], scripts: 0, inv: '' });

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
    const invAM = fs.readFileSync(path.join(DIR, 'js', 'inv-a-m.js'), 'utf8');
    const invBM = fs.readFileSync(path.join(DIR, 'js', 'inv-b-m.js'), 'utf8');
    assert.ok(!invBM.includes('marginTop'), 'inv-b-m.js must not set inline marginTop');
    assert.ok(invBM.includes('CW=220,CH=400,N=28,COLS=16'), 'inv-b-m.js must use the 220x400 N=28 atlas');
    assert.ok(invBM.includes('28*K'), 'inv-b-m.js must fade outer 28 css px');
    assert.equal(invBM.match(/root\.classList\.remove\('invb','invm'\)/g)?.length, 5);
    const aSize = invAM.slice(invAM.indexOf('const size=()=>'), invAM.indexOf('/* ---- motion:'));
    const aDraw = invAM.slice(invAM.indexOf('const draw=()=>'), invAM.indexOf('/* ---- frame clock'));
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const runA = new Function(
      'maxW',
      'lazy',
      `let w=360,h=160,ready=true,ok=false,dead=false,K=0,KMAX=3,geo=null,U={M:0,C:1,RES:2,SC:3,DK:4,SH:5,S:6},err=0,draws=0;
       const PAD=20,NB=6,P={},va={},tex=[{},{}],cur=[[0,0],[0,0]],root={dataset:{theme:'dark'}};
       const cls=new Set(),box={classList:{contains:c=>cls.has(c),add:c=>cls.add(c)},getBoundingClientRect:()=>({left:0,top:0,width:w,height:h})};
       const imgs=[0,1].map(()=>({getBoundingClientRect:()=>({left:0,top:0,width:w/2,height:h,bottom:h})}));
       const cv={width:0,height:0,style:{width:'',height:'',visibility:'hidden'}};
       const rot=()=>[],stop=()=>{dead=true},noop=()=>{};
       const gl={NO_ERROR:0,COLOR_BUFFER_BIT:1,DEPTH_BUFFER_BIT:2,TEXTURE0:0,TEXTURE_2D:0,BLEND:0,ONE:0,ONE_MINUS_SRC_ALPHA:0,CULL_FACE:0,DEPTH_TEST:0,TRIANGLES:0,UNSIGNED_SHORT:0,
         get drawingBufferWidth(){return !lazy||draws>0?Math.min(cv.width,maxW):cv.width},
         get drawingBufferHeight(){return cv.height},
         getError:()=>err,viewport:noop,useProgram:noop,bindVertexArray:noop,clearColor:noop,clear:noop,uniform2f:noop,uniform1f:noop,uniform1i:noop,activeTexture:noop,enable:noop,disable:noop,blendFunc:noop,uniformMatrix3fv:noop,uniform2fv:noop,bindTexture:noop,
         drawElements:()=>{draws++}};
       ${aSize}
       ${aDraw}
       size();
       const first=draw();
       const afterFirst={first,ok,dead,K,w:cv.width,h:cv.height,vis:cv.style.visibility,on:cls.has('on3d')};
       w=340;size();
       const afterResize={ok,vis:cv.style.visibility,on:cls.has('on3d')};
       const second=draw();
       const afterSecond={second,ok,dead,vis:cv.style.visibility,on:cls.has('on3d')};
       w=320;size();err=1;
       const third=draw();
       return {afterFirst,afterResize,afterSecond,third,deadAfterErr:dead};`
    ) as (maxW: number, lazy: boolean) => {
      afterFirst: { first: boolean; ok: boolean; dead: boolean; K: number; w: number; h: number; vis: string; on: boolean };
      afterResize: { ok: boolean; vis: string; on: boolean };
      afterSecond: { second: boolean; ok: boolean; dead: boolean; vis: string; on: boolean };
      third: boolean;
      deadAfterErr: boolean;
    };
    const bSize = invBM.slice(invBM.indexOf('const size=()=>'), invBM.indexOf('const ss='));
    const bDraw = invBM.slice(invBM.indexOf('const ss='), invBM.indexOf('const iv=[];'));
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const runB = new Function(
      'maxW',
      'lazy',
      `const gs=[0,0,0],gx=[-1,-1,-1];let w=400,h=200,ready=true,ok=false,dead=false,K=0,uc=0,sw=0,xf=1,stage=-1,idle=false,err=0,draws=0;
       const devicePixelRatio=2,T0=0,CW=220,CH=400,N=28,COLS=16,ROWS=2,AW=CW*COLS,AH=CH*ROWS,RY=.90,VC=.22,RR=.028;
       const PS={},PR={},US={Q:0,RES:1,PV:2,RO:3,S:4,A:5,B:6,MX:7,SIM:8,EF:9},UR={RES:0,SC:1,DK:2,AX:3,CY:4,FG:5};
       const tex={},window={},root={dataset:{theme:'dark'}},cls=new Set(),items=[0,1,2].map(()=>({classList:{toggle(){}}}));
       const list={classList:{contains:c=>cls.has(c),add:c=>cls.add(c)},getBoundingClientRect:()=>({top:0,height:h})};
       const cv={get clientWidth(){return w},get clientHeight(){return h},width:0,height:0,style:{visibility:'hidden'}};
       const stop=()=>{dead=true},noop=()=>{};
       const gl={NO_ERROR:0,COLOR_BUFFER_BIT:1,TEXTURE_2D:0,BLEND:0,ONE:0,ONE_MINUS_SRC_ALPHA:0,SCISSOR_TEST:0,TRIANGLES:0,TRIANGLE_STRIP:0,
         get drawingBufferWidth(){return !lazy||draws>0?Math.min(cv.width,maxW):cv.width},
         get drawingBufferHeight(){return cv.height},
         getError:()=>err,viewport:noop,clearColor:noop,clear:noop,enable:noop,disable:noop,blendFunc:noop,useProgram:noop,
         uniform2f:noop,uniform1f:noop,uniform1i:noop,uniform4f:noop,uniform4fv:noop,scissor:noop,bindTexture:noop,
         drawArrays:()=>{draws++}};
       ${bSize}
       ${bDraw}
       size();
       const first=draw(0);
       const afterFirst={first,ok,dead,K,w:cv.width,h:cv.height,vis:cv.style.visibility,on:cls.has('rail3d')};
       w=380;size();
       const afterResize={ok,vis:cv.style.visibility,on:cls.has('rail3d')};
       const second=draw(0);
       const afterSecond={second,ok,dead,vis:cv.style.visibility,on:cls.has('rail3d')};
       w=360;size();err=1;
       const third=draw(0);
       return {afterFirst,afterResize,afterSecond,third,deadAfterErr:dead};`
    ) as (maxW: number, lazy: boolean) => {
      afterFirst: { first: boolean; ok: boolean; dead: boolean; K: number; w: number; h: number; vis: string; on: boolean };
      afterResize: { ok: boolean; vis: string; on: boolean };
      afterSecond: { second: boolean; ok: boolean; dead: boolean; vis: string; on: boolean };
      third: boolean;
      deadAfterErr: boolean;
    };
    assert.match(invAM, /K=2;stepped=1;size\(\);if\(!draw\(\)\)/, 'a lower quality step must redraw in the same frame');
    assert.match(invBM, /K=1\.5;size\(\);if\(!draw\(now\)\)/, 'a lower quality step must redraw in the same frame');
    for (const body of [invAM, invBM]) assert.match(body, /new ResizeObserver\(\(\)=>\{size\(\);if\(!ok&&(?:!off&&)?ready&&vis&&[^;]*\)draw\(/);
    for (const lazy of [false, true]) {
      const a = runA(600, lazy);
      assert.deepEqual(a.afterFirst, { first: true, ok: true, dead: false, K: 1.5, w: 600, h: 300, vis: '', on: true });
      assert.deepEqual(a.afterResize, { ok: false, vis: '', on: true });
      assert.deepEqual(a.afterSecond, { second: true, ok: true, dead: false, vis: '', on: true });
      assert.equal(a.third, false);
      assert.equal(a.deadAfterErr, true);
      const b = runB(600, lazy);
      assert.deepEqual(b.afterFirst, { first: true, ok: true, dead: false, K: 1.5, w: 600, h: 300, vis: '', on: true });
      assert.deepEqual(b.afterResize, { ok: false, vis: '', on: true });
      assert.deepEqual(b.afterSecond, { second: true, ok: true, dead: false, vis: '', on: true });
      assert.equal(b.third, false);
      assert.equal(b.deadAfterErr, true);
    }
    assert.deepEqual(runA(300, false).afterFirst, { first: false, ok: false, dead: true, K: 1, w: 400, h: 200, vis: 'hidden', on: false });
    assert.deepEqual(runB(300, false).afterFirst, { first: false, ok: false, dead: true, K: 1, w: 400, h: 200, vis: 'hidden', on: false });

    for (const atlas of ['b-atlas-d.webp', 'b-atlas-l.webp']) {
      const atlasPath = path.join(DIR, 'img', atlas);
      assert.ok(fs.existsSync(atlasPath), `${atlas} is missing`);
      assert.ok(fs.statSync(atlasPath).size < 250 * 1024, `${atlas} must be under 250 KB`);
    }

    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    assert.ok(metal.includes('get running(){return !dead&&!document.hidden&&!(V2&&yields)}'));
    const fps = fs.readFileSync(path.join(DIR, 'js', 'fps.js'), 'utf8');
    assert.ok(fps.includes('sts.find(v=>v.on)||sts[0]'), 'whichever scene is drawing');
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
    assert.ok(css.includes('.invb .st3{align-self:end;margin-top:190px}'));
    assert.ok(css.includes('@media(max-width:899px){.invb .st3{margin-top:246px}}'));
    assert.ok(css.includes('.st3.rail3d h3{position:relative;padding-left:18px}'));
    for (const rule of css.match(/[^}]*\.invb[^{]*\{/g) ?? []) {
      assert.ok(rule.includes('.st3'), `CSS rule with .invb must also include .st3: ${rule}`);
    }
    for (const rule of css.match(/[^}]*margin-top\s*:\s*246px[^}]*/g) ?? []) {
      assert.ok(rule.includes('.invb .st3'), `246px top margin must only apply while the rail is on: ${rule}`);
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
