import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  applySiteSeoToHtml,
  buildSiteSeoJsonLd,
  collectSiteSeoSnapshot,
  MARKERS,
} from '../../scripts/sync-site-seo.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const SITE_INDEX_PATH = path.join(REPO_ROOT, 'site', 'index.html');
const SUPPORT_HTML_PATH = path.join(REPO_ROOT, 'site', 'public', 'support', 'index.html');
const ROBOTS_TXT_PATH = path.join(REPO_ROOT, 'site', 'public', 'robots.txt');
const HEADERS_PATH = path.join(REPO_ROOT, 'site', 'public', '_headers');

describe('Official site SEO, JSON-LD & bot prerender auto-sync', () => {
  test('collectSiteSeoSnapshot derives NVIDIA Inception membership, live capabilities, privacy shields, and versions from SSOT', async () => {
    const snapshot = await collectSiteSeoSnapshot(REPO_ROOT);

    assert.equal(snapshot.meta.domain, 'ainvtry.com');
    assert.equal(snapshot.meta.contactEmail, 'raymond@ainvtry.com');
    assert.equal(snapshot.meta.founderName, 'Raymond Moon');
    assert.match(snapshot.versions.threeBadge, /^Three\.js \d+\.\d+$/);
    assert.equal(snapshot.coreSteps.length, 6);
    assert.equal(snapshot.privacyShields.length, 4);
    assert.equal(snapshot.revenuePillars.length, 4);
    assert.equal(snapshot.milestones.length, 3);

    const inception = snapshot.memberships.find((m) => m.id === 'nvidia-inception');
    assert.ok(inception, 'NVIDIA Inception membership must be collected from content.ts');
    assert.equal(inception.programName, 'NVIDIA Inception');
    assert.equal(inception.hostingOrganization, 'NVIDIA Corporation');
    assert.equal(inception.syncedWithIrDeck, true, 'IR deck and site content must agree on NVIDIA Inception');
  });

  test('committed site/index.html is in zero-drift sync with live site content, package.json, and IR snapshot', async () => {
    const snapshot = await collectSiteSeoSnapshot(REPO_ROOT);
    const currentHtml = fs.readFileSync(SITE_INDEX_PATH, 'utf8');

    for (const marker of Object.values(MARKERS)) {
      assert.ok(currentHtml.includes(marker), `site/index.html must contain ${marker}`);
    }

    const syncedHtml = applySiteSeoToHtml(currentHtml, snapshot);
    assert.equal(
      syncedHtml,
      currentHtml,
      'site/index.html drifted from src/data/content.ts / package.json — run `npm run site:seo:sync` (or `npm run ir:sync`)'
    );
  });

  test('publishes valid Schema.org JSON-LD Organization.memberOf and NVIDIA-compliant static bot summary', async () => {
    const snapshot = await collectSiteSeoSnapshot(REPO_ROOT);
    const html = fs.readFileSync(SITE_INDEX_PATH, 'utf8');

    const jsonLdMatch = html.match(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/
    );
    assert.ok(jsonLdMatch, 'site/index.html must include JSON-LD script block');
    const parsed = JSON.parse(jsonLdMatch[1]) as {
      '@context': string;
      '@graph': Array<Record<string, unknown>>;
    };
    assert.equal(parsed['@context'], 'https://schema.org');
    assert.deepEqual(parsed, buildSiteSeoJsonLd(snapshot));

    const org = parsed['@graph'].find((node) => node['@type'] === 'Organization') as
      | (Record<string, unknown> & {
          memberOf?: Array<{
            '@type': string;
            programName: string;
            hostingOrganization?: { name?: string };
          }>;
        })
      | undefined;
    assert.ok(org, 'JSON-LD must include Organization node');
    assert.ok(Array.isArray(org.memberOf) && org.memberOf.length > 0, 'Organization must declare memberOf');
    assert.equal(org.memberOf[0]['@type'], 'ProgramMembership');
    assert.equal(org.memberOf[0].programName, 'NVIDIA Inception');
    assert.equal(org.memberOf[0].hostingOrganization?.name, 'NVIDIA Corporation');

    // Static HTML visibility for non-JS crawlers + official NVIDIA writing rules
    assert.ok(html.includes('id="prerender-membership"'), 'Prerender summary must include Program Membership section');
    assert.ok(html.includes('NVIDIA Inception program'), 'Static HTML must use official lowercase "NVIDIA Inception program" in prose');
    assert.ok(
      html.includes('trademarks and/or registered trademarks of NVIDIA Corporation'),
      'Static HTML must include required NVIDIA trademark attribution'
    );
    assert.doesNotMatch(
      html,
      /\b(?:NVIDIA\s+partner|partnered\s+with\s+NVIDIA|endorsed\s+by\s+NVIDIA|backed\s+by\s+NVIDIA)\b/i,
      'Must follow NVIDIA Inception writing guidelines (no partner/endorsement/backing claims)'
    );

    // Public leak guardrails (never expose confidential IR figures or vendor names)
    for (const forbidden of ['Gemini', '6,900', 'Musinsa', '무신사', '29CM', '2027 H2', '누끼', 'H100', 'MILANO']) {
      assert.ok(!html.includes(forbidden), `site/index.html must never expose "${forbidden}"`);
    }

    // Pre-launch guardrails: no /app links or sign-in copy on site/index.html or /support/
    const appNode = parsed['@graph'].find((node) => node['@type'] === 'SoftwareApplication');
    assert.ok(appNode, 'JSON-LD must include SoftwareApplication node');
    assert.equal(appNode.url, 'https://ainvtry.com/');
    assert.equal((appNode as { creativeWorkStatus?: string }).creativeWorkStatus, 'In development');
    assert.equal('offers' in appNode, false, 'SoftwareApplication must omit offers before launch');
    assert.ok(
      typeof appNode.description === 'string' && appNode.description.endsWith('Preparing for launch.'),
      'SoftwareApplication description must end with "Preparing for launch."'
    );
    assert.ok(
      html.includes('Digital closet and multi-angle virtual try-on platform for mobile and web, preparing for launch.'),
      'Prerender header must state preparing for launch'
    );
    assert.ok(!html.includes('ainvtry.com/app'), 'site/index.html must not contain ainvtry.com/app');

    const supportHtml = fs.readFileSync(SUPPORT_HTML_PATH, 'utf8');
    assert.ok(!supportHtml.includes('ainvtry.com/app'), 'site/public/support/index.html must not contain ainvtry.com/app');
    assert.ok(!supportHtml.includes('로그인'), 'site/public/support/index.html must not contain "로그인"');
    assert.doesNotMatch(supportHtml, /sign[\s-]in/i, 'site/public/support/index.html must not contain "sign in"');
    assert.ok(supportHtml.includes('지금 써 볼 수 있나요?') && supportHtml.includes('Can I try it now?'));
    assert.ok(supportHtml.includes('<a href="/">홈페이지</a>') && supportHtml.includes('<a href="/">homepage</a>'));
  });

  test('shares the English preview with alt text and ships both landscape PNGs', () => {
    const html = fs.readFileSync(SITE_INDEX_PATH, 'utf8');
    const url = 'https://ainvtry.com/assets/og/og-en-v3.png';
    assert.ok(html.includes('<meta property="og:locale" content="en_US" />'));
    assert.ok(html.includes('<meta property="og:locale:alternate" content="ko_KR" />'));
    assert.ok(html.includes(`<meta property="og:image" content="${url}" />`));
    assert.ok(html.includes(`<meta name="twitter:image" content="${url}" />`));
    const alt = 'iNVTRY logo above the words “A digital wardrobe to try on your own clothes”';
    assert.ok(html.includes(`<meta property="og:image:alt" content="${alt}" />`));
    assert.ok(html.includes(`<meta name="twitter:image:alt" content="${alt}" />`));
    assert.ok(html.includes('<meta property="og:image:width" content="1200" />'));
    assert.ok(html.includes('<meta property="og:image:height" content="630" />'));
    for (const lang of ['ko', 'en']) {
      const png = fs.readFileSync(path.join(REPO_ROOT, 'site/public/assets/og', `og-${lang}.png`));
      assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
      assert.equal(png.readUInt32BE(16), 1200);
      assert.equal(png.readUInt32BE(20), 630);
      assert.ok(png.length < 500000);
    }
  });

  test('preserves strict AI training & scraper blocking across robots.txt, _headers, and site/index.html', () => {
    const html = fs.readFileSync(SITE_INDEX_PATH, 'utf8');
    const robots = fs.readFileSync(ROBOTS_TXT_PATH, 'utf8');
    const headers = fs.readFileSync(HEADERS_PATH, 'utf8');

    assert.ok(html.includes('<meta name="robots" content="noai, noimageai" />'));
    assert.ok(headers.includes('X-Robots-Tag: noai, noimageai'));
    for (const aiBot of ['GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) {
      assert.ok(robots.includes(`User-agent: ${aiBot}`), `robots.txt must keep blocking ${aiBot}`);
    }
    assert.match(
      robots,
      /User-agent: OAI-SearchBot\nUser-agent: ChatGPT-User\nUser-agent: PerplexityBot\nUser-agent: Perplexity-User\nAllow: \/\$\nDisallow: \/\n/,
      'AI search bots may read the home page only'
    );
    assert.ok(robots.includes('User-agent: *') && robots.includes('Allow: /'), 'General search & verification crawlers must remain allowed on /');
  });
});
