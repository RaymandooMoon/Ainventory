#!/usr/bin/env node
/**
 * Living Official Site SEO, JSON-LD & Bot Prerender Auto-Sync Engine (`npm run site:seo:sync`)
 *
 * Syncs public Ainventory site metadata & non-JS bot summary directly into `site/index.html`
 * from single sources of truth:
 *   1. `src/data/content.ts`        (SITE_META, BRAND_LOGO_ASSETS, SITE_COPY.en — hero,
 *                                    NVIDIA Inception membership, core features, privacy shields,
 *                                    revenue pillars, and roadmap milestones)
 *   2. `package.json`               (live React, TypeScript, Vite, Three.js, Capacitor versions)
 *   3. `docs/ir-deck/ir-deck.data.json` & `docs/ir-deck/index.html`
 *                                   (live garment WebP compression & cross-deck credential parity;
 *                                    strictly excludes private IR financials/pricing)
 *
 * Preserves AI scraper / training blocks (`<meta name="robots" content="noai, noimageai" />`,
 * `site/public/robots.txt`, and `site/public/_headers`) untouched.
 *
 * Usage:
 *   node --experimental-strip-types scripts/sync-site-seo.mjs
 *   node --experimental-strip-types scripts/sync-site-seo.mjs --check
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const SITE_INDEX_PATH = path.join(REPO_ROOT, 'site', 'index.html');

export const MARKERS = {
  metaStart: '<!-- AUTO-SYNC:SITE-SEO:META:START -->',
  metaEnd: '<!-- AUTO-SYNC:SITE-SEO:META:END -->',
  jsonLdStart: '<!-- AUTO-SYNC:SITE-SEO:JSONLD:START -->',
  jsonLdEnd: '<!-- AUTO-SYNC:SITE-SEO:JSONLD:END -->',
  prerenderStart: '<!-- AUTO-SYNC:SITE-SEO:PRERENDER:START -->',
  prerenderEnd: '<!-- AUTO-SYNC:SITE-SEO:PRERENDER:END -->',
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeJsonScript(jsonString) {
  return jsonString.replace(/<\//g, '<\\/');
}

function cleanSemver(raw) {
  return String(raw || '').replace(/^[~^>=<\s]+/, '');
}

function majorMinor(raw) {
  const cleaned = cleanSemver(raw);
  const parts = cleaned.split('.');
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : cleaned;
}

function majorOnly(raw) {
  return cleanSemver(raw).split('.')[0] || '';
}

function normalizeProseListTitle(title) {
  const parts = String(title || '')
    .split(/\s*·\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

function formatPrivacyShieldSummary(shield) {
  switch (shield.id) {
    case 'biometric':
      return 'Skin tone is analyzed only on your device via MediaPipe WebAssembly. Body estimates and realistic try-on send photos for AI processing only with your consent.';
    case 'oidc':
      return 'Google sign-in is available on the web. Apple sign-in is in preparation. Stateless Google OIDC verification stores zero third-party identity tokens and expires sessions automatically.';
    case 'vault':
      return 'Strict per-user closet isolation, upload validation, and short-lived virtual try-on scratch storage.';
    case 'exif':
      return 'GPS and EXIF metadata are stripped on-device. Onboarding estimation photos are not stored on our servers, try-on results made from December 25, 2026 are cleaned up regularly once they are 24 hours old, and account deletion follows the exceptions in the Privacy Policy.';
    default:
      return `${shield.devStatus} ${shield.retention}`
        .replace(/\s*·\s*/g, '; ')
        .replace(/\s+/g, ' ')
        .trim();
  }
}

function collectGarmentCompressionFallback(repoRoot, garmentAssets) {
  const irDataPath = path.join(repoRoot, 'docs', 'ir-deck', 'ir-deck.data.json');
  if (fs.existsSync(irDataPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(irDataPath, 'utf8'));
      if (parsed?.garment?.pairShort && parsed?.garment?.compressionPct) {
        return {
          pairShort: String(parsed.garment.pairShort),
          compressionPct: String(parsed.garment.compressionPct),
        };
      }
    } catch {
      // Fall back to live file sizes below
    }
  }

  const jpgPath = path.join(
    repoRoot,
    'site',
    'public',
    String(garmentAssets.trenchOriginalJpg).replace(/^\/+/, '')
  );
  const webpPath = path.join(
    repoRoot,
    'site',
    'public',
    String(garmentAssets.trenchWebp).replace(/^\/+/, '')
  );
  const jpgBytes = fs.statSync(jpgPath).size;
  const webpBytes = fs.statSync(webpPath).size;
  const jpgKb = Math.round(jpgBytes / 1000);
  const webpKb = Math.round(webpBytes / 1000);
  const savedPct = Math.round((1 - webpBytes / jpgBytes) * 100);
  return {
    pairShort: `${jpgKb}KB → ${webpKb}KB WebP`,
    compressionPct: `-${savedPct}%`,
  };
}

export async function collectSiteSeoSnapshot(repoRoot = REPO_ROOT) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };

  const contentUrl = pathToFileURL(path.join(repoRoot, 'src', 'data', 'content.ts')).href;
  const { SITE_META, BRAND_LOGO_ASSETS, STUDIO_GARMENT_ASSETS, SITE_COPY } = await import(
    contentUrl
  );
  const en = SITE_COPY.en;

  const badgeRelPath = String(BRAND_LOGO_ASSETS.nvidiaInceptionBadge || '').replace(/^\/+/, '');
  const badgeExists = Boolean(
    badgeRelPath && fs.existsSync(path.join(repoRoot, 'site', 'public', badgeRelPath))
  );

  const irHtmlPath = path.join(repoRoot, 'docs', 'ir-deck', 'index.html');
  const irHtml = fs.existsSync(irHtmlPath) ? fs.readFileSync(irHtmlPath, 'utf8') : '';
  const irDeckHasInception = irHtml.includes('nvidia-inception-program-badge.svg');

  const garment = collectGarmentCompressionFallback(repoRoot, STUDIO_GARMENT_ASSETS);

  const versions = {
    reactMajor: majorOnly(deps.react),
    tsMajor: majorOnly(deps.typescript),
    viteMajor: majorOnly(deps.vite),
    threeBadge: `Three.js ${majorMinor(deps.three)}`,
    capacitorMajor: majorOnly(deps['@capacitor/core']),
  };

  const siteUrl = `https://${SITE_META.domain}/`;
  const appUrl = `https://${SITE_META.domain}/app`;
  // Link previews and structured data keep the PNG: some preview bots do not read WebP.
  const logoUrl = `https://${SITE_META.domain}/icons/iv-512.png`;

  const memberships = [];
  if (en.inception?.cardTitle && badgeExists) {
    memberships.push({
      id: 'nvidia-inception',
      programName: 'NVIDIA Inception',
      displayTitle: en.inception.cardTitle,
      memberLabel: en.inception.heroLabel,
      hostingOrganization: 'NVIDIA Corporation',
      hostingUrl: 'https://www.nvidia.com/en-us/startups/',
      description: en.inception.cardBody,
      legalAttribution: en.inception.legalAttribution,
      syncedWithIrDeck: irDeckHasInception,
    });
  }

  return {
    meta: {
      brandName: SITE_META.brandName,
      logoMark: SITE_META.logoMark,
      productName: SITE_META.productName,
      domain: SITE_META.domain,
      siteUrl,
      appUrl,
      logoUrl,
      // New filename forces chat apps to drop the cached og-en.png preview.
      shareImageUrl: `https://${SITE_META.domain}/assets/og/og-en-v2.png`,
      contactEmail: SITE_META.contactEmail,
      founderName: SITE_META.founderName,
      location: SITE_META.location,
      copyrightYear: SITE_META.copyrightYear,
    },
    hero: {
      subtitle: en.hero.subtitle,
    },
    memberships,
    coreSteps: en.coreFeatures.steps.map((step) => ({
      step: step.step,
      title: normalizeProseListTitle(step.title),
      statusLabel: step.statusLabel,
      detail: step.detail,
    })),
    privacyShields: en.architecture.privacyShields.map((shield) => ({
      id: shield.id,
      title: shield.title,
      statusTag: shield.statusTag,
      summary: formatPrivacyShieldSummary(shield),
    })),
    team: {
      title: en.vision.teamTitle,
      founderRole: en.vision.founderRole,
      founderBio: en.vision.founderBio,
      hiringTitle: en.vision.hiringTitle,
      hiringRoles: en.vision.hiringRoles.map((role) => ({ title: role.title, focus: role.focus })),
    },
    revenuePillars: en.vision.revenuePillars.map((pillar) => ({
      title: pillar.title,
      mechanism: pillar.mechanism,
      detail: pillar.detail,
    })),
    milestones: en.vision.milestones.map((m) => ({
      phase: m.phase,
      title: normalizeProseListTitle(m.title),
      detail: m.detail,
    })),
    garment,
    versions,
  };
}

export function renderSiteSeoMetaBlock(snapshot) {
  const hasNvidiaInception = snapshot.memberships.some((m) => m.id === 'nvidia-inception');
  const title = `${snapshot.meta.brandName} — Digital Closet & Multi-Angle Virtual Try-On`;
  const metaDesc = hasNvidiaInception
    ? `${snapshot.meta.brandName} (${snapshot.meta.logoMark}), an NVIDIA Inception program member, digitizes your real closet for weather-aware layered virtual try-on and private on-device skin-tone analysis.`
    : `${snapshot.meta.brandName} (${snapshot.meta.logoMark}) digitizes your real closet for weather-aware layered virtual try-on and private on-device skin-tone analysis.`;
  const imageAlt = 'iNVTRY logo above the words “A digital wardrobe to try on your own clothes”';
  const socialDesc = hasNvidiaInception
    ? `${snapshot.meta.brandName} is a member of the NVIDIA Inception program. Organize your real closet, preview layered outfits from multiple angles with live weather and ${snapshot.versions.threeBadge} 3D, and get skin-tone analysis that stays on your device.`
    : `Organize your real closet, preview layered outfits from multiple angles with live weather and ${snapshot.versions.threeBadge} 3D, and get skin-tone analysis that stays on your device.`;

  return [
    `    <title>${escapeHtml(title)}</title>`,
    '    <meta',
    '      name="description"',
    `      content="${escapeHtml(metaDesc)}"`,
    '    />',
    `    <link rel="canonical" href="${escapeHtml(snapshot.meta.siteUrl)}" />`,
    '    <link',
    '      rel="stylesheet"',
    '      as="style"',
    '      crossorigin',
    '      href="/assets/fonts/pretendard/pretendard.css"',
    '    />',
    // The logo picture of the first screen. No high priority, so that the first text comes before it, and no
    // href: a browser that cannot read imagesrcset would fetch one picture here and another in the page.
    '    <link',
    '      rel="preload"',
    '      as="image"',
    '      imagesrcset="/assets/logo3d/v1/first-dark-680.webp 680w, /assets/logo3d/v1/first-dark-1220.webp 1220w"',
    '      imagesizes="min(77vw, 523px)"',
    '    />',
    '    <meta property="og:type" content="website" />',
    '    <meta property="og:locale" content="en_US" />',
    '    <meta property="og:locale:alternate" content="ko_KR" />',
    `    <meta property="og:url" content="${escapeHtml(snapshot.meta.siteUrl)}" />`,
    `    <meta property="og:site_name" content="${escapeHtml(snapshot.meta.brandName)}" />`,
    `    <meta property="og:title" content="${escapeHtml(title)}" />`,
    '    <meta',
    '      property="og:description"',
    `      content="${escapeHtml(socialDesc)}"`,
    '    />',
    `    <meta property="og:image" content="${escapeHtml(snapshot.meta.shareImageUrl)}" />`,
    `    <meta property="og:image:alt" content="${escapeHtml(imageAlt)}" />`,
    '    <meta property="og:image:width" content="1200" />',
    '    <meta property="og:image:height" content="630" />',
    '    <meta name="twitter:card" content="summary_large_image" />',
    `    <meta name="twitter:title" content="${escapeHtml(title)}" />`,
    '    <meta',
    '      name="twitter:description"',
    `      content="${escapeHtml(socialDesc)}"`,
    '    />',
    `    <meta name="twitter:image" content="${escapeHtml(snapshot.meta.shareImageUrl)}" />`,
    `    <meta name="twitter:image:alt" content="${escapeHtml(imageAlt)}" />`,
  ].join('\n');
}

export function buildSiteSeoJsonLd(snapshot) {
  const hasNvidiaInception = snapshot.memberships.some((m) => m.id === 'nvidia-inception');
  const orgDescription = hasNvidiaInception
    ? `Ainventory (${snapshot.meta.brandName} / ${snapshot.meta.logoMark}) is a member of the NVIDIA Inception program building a digital closet and multi-angle virtual try-on platform that helps consumers catalog real garments, preview layered outfits for local weather, and reduce duplicate clothing purchases.`
    : `Ainventory (${snapshot.meta.brandName} / ${snapshot.meta.logoMark}) builds a digital closet and multi-angle virtual try-on platform that helps consumers catalog real garments, preview layered outfits for local weather, and reduce duplicate clothing purchases.`;

  const organizationNode = {
    '@type': 'Organization',
    name: 'Ainventory',
    alternateName: [snapshot.meta.brandName, snapshot.meta.logoMark],
    url: snapshot.meta.siteUrl,
    logo: snapshot.meta.logoUrl,
    email: snapshot.meta.contactEmail,
    founder: {
      '@type': 'Person',
      name: snapshot.meta.founderName,
      jobTitle: snapshot.team.founderRole,
      description: snapshot.team.founderBio,
    },
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Seoul',
      addressCountry: 'KR',
    },
    ...(snapshot.memberships.length > 0
      ? {
          memberOf: snapshot.memberships.map((membership) => ({
            '@type': 'ProgramMembership',
            programName: membership.programName,
            hostingOrganization: {
              '@type': 'Organization',
              name: membership.hostingOrganization,
              url: membership.hostingUrl,
            },
            description: membership.description,
          })),
        }
      : {}),
    description: orgDescription,
  };

  const appNode = {
    '@type': 'SoftwareApplication',
    name: `${snapshot.meta.brandName} (${snapshot.meta.logoMark})`,
    applicationCategory: 'LifestyleApplication',
    operatingSystem: 'Web, iOS, Android',
    creativeWorkStatus: 'In development',
    url: snapshot.meta.siteUrl,
    description: `Digital closet management, weather-aware layered outfit planning, multi-angle virtual try-on, ${snapshot.versions.threeBadge} 3D garment previews, and privacy-first on-device facial skin-tone analysis. Preparing for launch.`,
  };

  return {
    '@context': 'https://schema.org',
    '@graph': [organizationNode, appNode],
  };
}

export function renderSiteSeoJsonLdBlock(snapshot) {
  const jsonText = escapeJsonScript(JSON.stringify(buildSiteSeoJsonLd(snapshot), null, 2));
  const indented = jsonText
    .split('\n')
    .map((line) => `      ${line}`)
    .join('\n');

  return ['    <script type="application/ld+json">', indented, '    </script>'].join('\n');
}

export function renderSitePrerenderSummaryBlock(snapshot) {
  const membershipSection =
    snapshot.memberships.length > 0
      ? [
          '',
          '        <section aria-labelledby="prerender-membership">',
          '          <h2 id="prerender-membership">Program Membership</h2>',
          '          <ul>',
          ...snapshot.memberships.map(
            (m) =>
              `            <li><strong>${escapeHtml(m.displayTitle)} (${escapeHtml(m.memberLabel)}):</strong> ${escapeHtml(m.description)}</li>`
          ),
          '          </ul>',
          ...snapshot.memberships
            .filter((m) => m.legalAttribution)
            .map(
              (m) =>
                `          <p><small>${escapeHtml(m.legalAttribution)}</small></p>`
            ),
          '        </section>',
        ].join('\n')
      : '';

  const productItems = snapshot.coreSteps
    .map(
      (step) =>
        `            <li><strong>${escapeHtml(step.title)} (${escapeHtml(step.statusLabel)}):</strong> ${escapeHtml(step.detail)}</li>`
    )
    .join('\n');

  const privacyItems = snapshot.privacyShields
    .map(
      (shield) =>
        `            <li><strong>${escapeHtml(shield.title)} (${escapeHtml(shield.statusTag)}):</strong> ${escapeHtml(shield.summary)}</li>`
    )
    .join('\n');

  const businessItems = snapshot.revenuePillars
    .map(
      (pillar) =>
        `            <li><strong>${escapeHtml(pillar.title)}:</strong> ${escapeHtml(pillar.detail)}</li>`
    )
    .join('\n');

  const roadmapItems = snapshot.milestones
    .map(
      (m) =>
        `            <li><strong>${escapeHtml(m.phase)} — ${escapeHtml(m.title)}:</strong> ${escapeHtml(m.detail)}</li>`
    )
    .join('\n');

  return [
    '      <main',
    '        id="site-prerender-summary"',
    '        style="background:#000000;color:#e5e5e7;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif;min-height:100vh;padding:48px 24px;max-width:860px;margin:0 auto;line-height:1.65;"',
    '      >',
    '        <header>',
    `          <h1>${escapeHtml(snapshot.meta.brandName)} (${escapeHtml(snapshot.meta.logoMark)})</h1>`,
    '          <p>',
    `            ${escapeHtml(snapshot.hero.subtitle)}`,
    '            Digital closet and multi-angle virtual try-on platform for mobile and web, preparing for launch.',
    '          </p>',
    '        </header>' + membershipSection,
    '',
    '        <section aria-labelledby="prerender-product">',
    '          <h2 id="prerender-product">Product and Core Capabilities</h2>',
    '          <ul>',
    productItems,
    '          </ul>',
    '        </section>',
    '',
    '        <section aria-labelledby="prerender-tech">',
    '          <h2 id="prerender-tech">Technology, Cloud and Privacy Architecture</h2>',
    '          <ul>',
    '            <li><strong>Google Cloud Backend:</strong> Runs on Google Cloud Run, Cloud SQL (PostgreSQL), and Google Cloud Storage with stateless OIDC authentication and per-user data isolation.</li>',
    `            <li><strong>Client-Side WebP Compression:</strong> Garment cutouts are normalized on-device (1 sample photo: ${escapeHtml(snapshot.garment.pairShort)}, ${escapeHtml(snapshot.garment.compressionPct)}) with GPS and EXIF metadata stripped before upload.</li>`,
    `            <li><strong>Cross-Platform Client:</strong> Built with React ${escapeHtml(snapshot.versions.reactMajor)}, TypeScript ${escapeHtml(snapshot.versions.tsMajor)}, Vite ${escapeHtml(snapshot.versions.viteMajor)}, ${escapeHtml(snapshot.versions.threeBadge)} 3D rendering, offline-first IndexedDB sync, and Capacitor ${escapeHtml(snapshot.versions.capacitorMajor)} wrappers for iOS and Android.</li>`,
    privacyItems,
    '          </ul>',
    '        </section>',
    '',
    '        <section aria-labelledby="prerender-business">',
    '          <h2 id="prerender-business">Business Model and Roadmap</h2>',
    '          <ul>',
    businessItems,
    '          </ul>',
    '          <ul>',
    roadmapItems,
    '          </ul>',
    '        </section>',
    '',
    '        <section aria-labelledby="prerender-team">',
    `          <h2 id="prerender-team">${escapeHtml(snapshot.team.title)}</h2>`,
    `          <h3>${escapeHtml(snapshot.meta.founderName)} — ${escapeHtml(snapshot.team.founderRole)}</h3>`,
    `          <p>${escapeHtml(snapshot.team.founderBio)}</p>`,
    `          <p><strong>${escapeHtml(snapshot.team.hiringTitle)}:</strong></p>`,
    '          <ul>',
    snapshot.team.hiringRoles
      .map((role) => `            <li><strong>${escapeHtml(role.title)}:</strong> ${escapeHtml(role.focus)}</li>`)
      .join('\n'),
    '          </ul>',
    '        </section>',
    '',
    '        <footer aria-labelledby="prerender-company">',
    '          <h2 id="prerender-company">Company and Contact</h2>',
    '          <p>',
    `            Created by ${escapeHtml(snapshot.meta.founderName)} in ${escapeHtml(snapshot.meta.location)}.`,
    `            Contact: <a href="mailto:${escapeHtml(snapshot.meta.contactEmail)}" style="color:#ffffff;">${escapeHtml(snapshot.meta.contactEmail)}</a>`,
    '          </p>',
    '        </footer>',
    '      </main>',
  ].join('\n');
}

function replaceBetweenMarkers(html, startMarker, endMarker, replacement) {
  const startIdx = html.indexOf(startMarker);
  const endIdx = html.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing auto-sync markers: ${startMarker} ... ${endMarker}`);
  }
  const before = html.slice(0, startIdx + startMarker.length);
  const after = html.slice(endIdx);
  const indentMatch = html.slice(0, endIdx).match(/\n([ \t]*)$/);
  const endIndent = indentMatch ? indentMatch[1] : '';
  return `${before}\n${replacement}\n${endIndent}${after}`;
}

export function applySiteSeoToHtml(html, snapshot) {
  let next = html;
  next = replaceBetweenMarkers(
    next,
    MARKERS.metaStart,
    MARKERS.metaEnd,
    renderSiteSeoMetaBlock(snapshot)
  );
  next = replaceBetweenMarkers(
    next,
    MARKERS.jsonLdStart,
    MARKERS.jsonLdEnd,
    renderSiteSeoJsonLdBlock(snapshot)
  );
  next = replaceBetweenMarkers(
    next,
    MARKERS.prerenderStart,
    MARKERS.prerenderEnd,
    renderSitePrerenderSummaryBlock(snapshot)
  );
  return next;
}

export async function syncSiteSeo({ repoRoot = REPO_ROOT, checkOnly = false } = {}) {
  const indexPath = path.join(repoRoot, 'site', 'index.html');
  const snapshot = await collectSiteSeoSnapshot(repoRoot);
  const currentHtml = fs.readFileSync(indexPath, 'utf8');
  const nextHtml = applySiteSeoToHtml(currentHtml, snapshot);
  const changed = nextHtml !== currentHtml;

  if (!checkOnly && changed) {
    fs.writeFileSync(indexPath, nextHtml, 'utf8');
  }

  return {
    changed,
    snapshot,
    indexPath,
  };
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const { changed, snapshot } = await syncSiteSeo({ repoRoot: REPO_ROOT, checkOnly });
  const membershipNames =
    snapshot.memberships.map((m) => m.programName).join(', ') || 'none';

  if (checkOnly) {
    if (changed) {
      process.stderr.write(
        '[site:seo:check] DRIFT DETECTED in site/index.html. Run `npm run site:seo:sync` to update.\n'
      );
      process.exit(1);
    }
    process.stdout.write(
      `[site:seo:check] OK — site/index.html SEO, JSON-LD & bot summary are in sync (${snapshot.coreSteps.length} capabilities, memberships: ${membershipNames}).\n`
    );
    return;
  }

  process.stdout.write(
    `[site:seo:sync] ${changed ? 'Updated' : 'Already up to date'} site/index.html (${snapshot.coreSteps.length} capabilities, memberships: ${membershipNames}, ${snapshot.versions.threeBadge}).\n`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  await main();
}
