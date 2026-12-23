import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SITE_COPY } from '../../src/data/content.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Public /overview/ one-page overview', () => {
  it('ships canonical, EN/KO mains, site og:image, and no private/insecure strings', () => {
    const html = read('site/public/overview/index.html');

    assert.match(
      html,
      /<link\b(?=[^>]*\brel="canonical")(?=[^>]*\bhref="https:\/\/ainvtry\.com\/overview\/")[^>]*>/i
    );
    assert.match(html, /<main\b[^>]*\bdata-lang="en"[^>]*>/i);
    assert.match(html, /<main\b[^>]*\bdata-lang="ko"[^>]*>/i);
    assert.match(
      html,
      /<meta\b(?=[^>]*\bproperty="og:image")(?=[^>]*\bcontent="https:\/\/ainvtry\.com\/assets\/og\/og-en\.png")[^>]*>/i
    );

    assert.doesNotMatch(html, /Live Web App|Live Today|라이브 제공|라이브 웹 앱/);
    assert.match(html, /Working MVP · Try it without signing in · Preparing for official launch/);
    assert.match(html, /작동하는 MVP · 로그인 없이 체험 가능 · 정식 출시 준비 중/);
    assert.doesNotMatch(html, /linkedin/i);
    for (const lang of ['en', 'ko'] as const) {
      assert.ok(html.includes(SITE_COPY[lang].vision.founderBio));
    }

    assert.ok(!html.includes('/mnt/'), 'overview page must not contain /mnt/');
    assert.ok(!html.includes('docs/'), 'overview page must not contain docs/');
    assert.doesNotMatch(html, /passcode/i, 'overview page must not contain passcode');
    assert.ok(!html.includes('http://'), 'overview page must not contain http://');
  });

  it('serves /overview/ as a static asset outside wrangler.jsonc worker routes', () => {
    const wrangler = read('wrangler.jsonc');
    assert.ok(!wrangler.includes('/overview'), 'wrangler.jsonc must not contain /overview');
  });

  it('links to /overview/ from the About Team panel in SpecsAboutHud.tsx', () => {
    const hud = read('src/site/hud/SpecsAboutHud.tsx');
    assert.match(hud, /\/overview\/\?lang=\$\{lang\}&theme=\$\{theme\}/);
    assert.match(hud, /data-testid="site-about-overview-link"/);
  });
});
