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

  it('lowers quality only when that makes frames faster, and leaves a capped device alone', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const steps = metal.slice(metal.indexOf('const stats=()'), metal.indexOf('const loop=n'));
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const run = new Function(
      'frameMs',
      'seconds',
      `let qStep=0,qMed=0,qLong=0,dead=false,iv=[],probe=null,capped=0,goodSince=0,upWait=20000,upAt=0,t=0,zone=1,scene=1,again=2;
       const QMAX=6,window={},root={classList:{remove(){}}},applyStep=s=>{qStep=s};${steps};
       while(t<seconds*1000&&!dead){zone=t<20000?1:2;const d=frameMs(qStep,t);t+=d;stepQ(t,d)}return {qStep,dead};`
    ) as (frameMs: (step: number, t: number) => number, seconds: number) => { qStep: number; dead: boolean };
    assert.deepEqual(run(() => 16.7, 30), { qStep: 0, dead: false });
    assert.deepEqual(run(() => 33.3, 45), { qStep: 0, dead: false }, 'Low Power Mode keeps the full picture');
    assert.deepEqual(run((step) => (step < 3 ? 33.3 : 16.7), 15), { qStep: 3, dead: false });
    assert.deepEqual(run((step) => (step < 5 ? 33.3 : 16.7), 20), { qStep: 5, dead: false }, 'a late step still counts');
    assert.equal(run((step, t) => (t > 20000 && step >= 3 ? 16.7 : 33.3), 40).qStep, 3, 'a new scene is tested again');
    assert.equal(run(() => 400, 200).dead, true, 'the still picture takes over when no step helps');
  });

  it('places .gl absolutely inside main so the canvas scrolls with the page', () => {
    const glRule = source.match(/\.gl\{([^}]+)\}/)?.[1] ?? '';
    assert.match(glRule, /\bposition:absolute\b/);
    assert.doesNotMatch(glRule, /\bposition:fixed\b/);
    assert.match(glRule, /\bwidth:100%;/);
    assert.match(glRule, /\bheight:0\b/);
    assert.match(glRule, /\boverflow:hidden\b/);
    assert.match(glRule, /\bwill-change:transform\b/);
    const main = source.match(/<main>[\s\S]*?<\/main>/)?.[0] ?? '';
    assert.ok(main.includes('<div class="gl" aria-hidden="true"><canvas id="cv"></canvas></div>'));
  });

  it('clamps place() inside main and skips redundant moves', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const placeSrc = metal.slice(metal.indexOf('const place='), metal.indexOf('/* a bead of the letters'));
    assert.ok(placeSrc.includes('const lo=G.m0'), 'place() source should be extracted');
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const runPlace = new Function(
      'G',
      'CH',
      'Mg',
      'mvTest',
      `let T=-1,vs=0,moves=0,mvN=0,mvFlip=true;
       const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
       const box={style:{transform:''}};
       ${placeSrc}
       return (y,vh,nextVs=0)=>{vs=nextVs;place(y,vh);return {T,moves,transform:box.style.transform}};`
    ) as (
      G: { m0: number; mh: number },
      CH: number,
      Mg: number,
      mvTest: boolean
    ) => (y: number, vh: number, nextVs?: number) => { T: number; moves: number; transform: string };
    const step = runPlace({ m0: 77, mh: 5000 }, 1147, 164, false);
    const top = step(-120, 819, -500);
    assert.deepEqual(top, { T: 77, moves: 1, transform: 'translate3d(0,0px,0)' });
    const mid = step(2000, 819, 0);
    assert.deepEqual(mid, { T: 1836, moves: 2, transform: 'translate3d(0,1759px,0)' });
    const small = step(2080, 819, 200);
    assert.deepEqual(small, { T: 1836, moves: 2, transform: 'translate3d(0,1759px,0)' });
    const bot = step(6000, 819, 500);
    assert.deepEqual(bot, { T: 3930, moves: 3, transform: 'translate3d(0,3853px,0)' });
    const shortStep = runPlace({ m0: 77, mh: 600 }, 1147, 164, false);
    assert.equal(shortStep(300, 819, 0).T, 77);
    const mv = runPlace({ m0: 77, mh: 5000 }, 1147, 164, true);
    assert.equal(mv(2000, 819, 0).T, 1836);
    for (let i = 0; i < 29; i++) assert.equal(mv(2000, 819, 0).T, 1836);
    assert.deepEqual(mv(2000, 819, 0), { T: 1876, moves: 2, transform: 'translate3d(0,1799px,0)' });
  });

  it('draws objects from the canvas top and keeps silk sampling in viewport space', () => {
    const metal = fs.readFileSync(path.join(DIR, 'js', 'metal.js'), 'utf8');
    const shaders = fs.readFileSync(path.join(DIR, 'js', 'metal-shaders.js'), 'utf8');
    const fillLine = metal.match(/const fill=[^\n]+/)?.[0] ?? '';
    assert.ok(fillLine.includes('(CT-o.y)*K'));
    assert.ok(!fillLine.includes('(H-o.y)*K'));
    assert.ok(fillLine.includes('u[60]=o.vb??cv.height-(yv-T+H)*K;u[61]=H*K;'));
    const drawBody = metal.slice(metal.indexOf('const oy=T;'), metal.indexOf('window.__metalDraw='));
    assert.ok(drawBody.length > 0);
    assert.ok(drawBody.includes('metal(hx,G.hy-oy,G.u,'));
    assert.ok(drawBody.includes('rect(hx-G.hw/2,G.hy-oy-G.hh/2,hx+G.hw/2,Math.min(CH,G.hy-oy+G.hh/2))'));
    assert.ok(drawBody.includes('metal(G.fx,G.fy-oy,G.fu,'));
    assert.ok(drawBody.includes('rect(G.fb[0],G.fb[1]-oy,G.fb[2],Math.min(CH,G.fb[3]-oy))'));
    assert.ok(drawBody.includes('const Y=B.Y[i]-oy;if(Y>-60&&Y<CH+60)'));
    assert.ok(drawBody.includes('(CT-B.Y[i]+oy)*K'));
    assert.ok(drawBody.includes('o.vb=(CT-cy)*K-(H-q0.top-q0.height/2)*K'));
    assert.ok(drawBody.includes('be.draw(us,cuts,pos,nb,Math.round(CH*K))'));
    assert.ok(!drawBody.includes('metal(hx,G.hy-y,'));
    assert.ok(!drawBody.includes('metal(G.fx,G.fy-y,'));
    assert.ok(!drawBody.includes('B.Y[i]-y'));
    assert.ok(!drawBody.includes('(H-B.Y[i]+y)*K'));
    assert.ok(!drawBody.includes('Math.max(G.bh,'));
    assert.ok(shaders.includes('1.-(p.y-pad[0].x)/pad[0].y'));
    assert.ok(shaders.includes('1.-(p.y-F.pad[0].x)/F.pad[0].y'));
    assert.ok(!shaders.includes('1.-p.y/size.y'));
    assert.ok(!shaders.includes('1.-p.y/F.size.y'));
  });
});
