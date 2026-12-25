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
});
