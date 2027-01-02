import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { SITE_COPY } from '../../src/data/content.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Public /overview/ one-page overview', () => {
  it('links the hero pill in the same tab and tags each Blueprint helper as AI', () => {
    const app = read('src/site/AinvtrySiteApp.tsx');
    assert.ok(app.includes('<HeroIrMenu'));
    const menu = read('src/site/hud/HeroIrMenu.tsx');
    const link = menu.match(/<a\s[^>]*data-testid="site-hero-overview-link"[\s\S]*?<\/a>/)?.[0];
    assert.ok(link?.includes('href={`/overview/?lang=${lang}&theme=${theme}`}'));
    assert.doesNotMatch(link ?? '', /\starget=|window\.open/);
    assert.ok(app.includes('{copy.hero.heroTech}'));
    // centred by its transform: the rule that stops hover movement must leave it alone
    const landing = read('src/site/styles/landing.css');
    assert.match(landing, /\.site-hero-cta:not\(\.site-hero-ir\):is\(:hover, :active\) \{\s*transform: none;/);
    assert.doesNotMatch(landing, /\.site-hero-cta:is\(:hover, :active\) \{\s*transform: none;/);
    // the marble rests below the last line that shows, the motion switch included
    assert.ok(read('src/site/SiteMarbleHero.tsx').includes("restBelowSelector: '.site-hero-inception-label, .site-hero-motion-strip'"));
    const hud = read('src/site/hud/SpecsAboutHud.tsx');
    // the status line stands alone: no list of helpers explains its α anywhere
    for (const file of ['src/site/hud/SpecsAboutHud.tsx', 'src/site/hud/StudioArchitectureHud.tsx', 'src/data/content.ts']) {
      assert.doesNotMatch(read(file), /aiTeam|hud-ai-tag|>AI<\/span>/);
    }
    assert.ok(hud.includes('{vision.founderStatus}'));
  });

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
      /<meta\b(?=[^>]*\bproperty="og:image")(?=[^>]*\bcontent="https:\/\/ainvtry\.com\/assets\/og\/og-en-v3\.png")[^>]*>/i
    );

    assert.doesNotMatch(html, /Live Web App|Live Today|라이브 제공|라이브 웹 앱/);
    assert.match(html, /Working MVP · Try it without signing in · Preparing for official launch/);
    assert.match(html, /작동하는 MVP · 로그인 없이 체험 가능 · 정식 출시 준비 중/);
    assert.doesNotMatch(html, /linkedin/i);
    for (const lang of ['en', 'ko'] as const) {
      const team = html.split(`id="${lang}-team"`)[1].split('</section>')[0];
      const vision = SITE_COPY[lang].vision;
      assert.ok(team.includes(vision.founderBio));
      assert.ok(team.includes(vision.founderStatus));
      assert.equal(vision.founderStatus, lang === 'en'
        ? 'Solo developer + α (AI team), preparing to incorporate'
        : '1인 개발 + α(AI 팀), 법인 설립 준비 중');
      assert.ok(html.split(`id="${lang}-tech"`)[1].split('</section>')[0].includes(`id="${lang}-arch"`));
    }

    assert.doesNotMatch(html, /ai-team|>AI<\/span>/);
    assert.ok(!html.includes('/mnt/'), 'overview page must not contain /mnt/');
    assert.ok(!html.includes('docs/'), 'overview page must not contain docs/');
    assert.doesNotMatch(html, /passcode/i, 'overview page must not contain passcode');
    assert.ok(!html.includes('http://'), 'overview page must not contain http://');
  });

  it('offers a silent, user-started demo in each language', () => {
    const html = read('site/public/overview/index.html');
    for (const lang of ['en', 'ko']) {
      const main = html.split(`<main id="content-${lang}"`)[1].split('</main>')[0];
      const videos = main.match(/<video\b[^>]*>/gi) ?? [];
      assert.equal(videos.length, 1);
      const [video] = videos;
      assert.match(video, /\spreload="none"/);
      assert.match(video, /\smuted\b/);
      assert.match(video, /\splaysinline\b/);
      assert.ok(video.includes('poster="/assets/demo/studio-demo-poster.webp"'));
      assert.doesNotMatch(video, /\sautoplay\b/i);
    }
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
