import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function extractBlockByHeader(css: string, headerText: string): string {
  const start = css.indexOf(headerText);
  assert.ok(start >= 0, `Could not find CSS header: ${headerText}`);
  const openBrace = css.indexOf('{', start + headerText.length);
  assert.ok(openBrace >= 0, `Could not find opening brace for: ${headerText}`);
  let depth = 0;
  for (let i = openBrace; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openBrace + 1, i);
      }
    }
  }
  assert.fail(`Unclosed CSS block for: ${headerText}`);
}

function extractRuleBody(css: string, exactSelector: string): string {
  const clean = stripCssComments(css);
  const escaped = exactSelector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`);
  const match = clean.match(pattern);
  assert.ok(match, `Could not find CSS rule body for selector: ${exactSelector}`);
  return match[1];
}

function selectorSpecificity(selector: string): [number, number, number] {
  const withoutPseudoNot = selector.replace(/:not\(([^)]*)\)/g, ' $1 ');
  const ids = (withoutPseudoNot.match(/#[a-zA-Z0-9_-]+/g) ?? []).length;
  const classes = (withoutPseudoNot.match(/\.[a-zA-Z0-9_-]+/g) ?? []).length;
  const attrs = (withoutPseudoNot.match(/\[[^\]]+\]/g) ?? []).length;
  const pseudoClasses = (withoutPseudoNot.match(/(?<!:):[a-zA-Z-]+(?:\([^)]*\))?/g) ?? []).length;
  const stripped = withoutPseudoNot
    .replace(/#[a-zA-Z0-9_-]+/g, ' ')
    .replace(/\.[a-zA-Z0-9_-]+/g, ' ')
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/::[a-zA-Z-]+/g, ' ')
    .replace(/:[a-zA-Z-]+(?:\([^)]*\))?/g, ' ');
  const elements = (stripped.match(/\b[a-zA-Z][a-zA-Z0-9-]*\b/g) ?? []).length;
  return [ids, classes + attrs + pseudoClasses, elements];
}

function compareSpecificity(
  a: [number, number, number],
  b: [number, number, number]
): number {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

describe('Homepage fixes (Points 4, 5, 7, 12, 13, 15)', () => {
  it('Point 4: replaces every [data-theme="light"] selector in stageHud.css with [data-site-theme="light"] without raising specificity over state rules', () => {
    const stageHudCss = stripCssComments(readText('src/site/styles/stageHud.css'));
    const entryCss = readText('src/site/ainvtrySite.css');
    const siteMain = readText('src/site/main.tsx');
    const siteHtml = readText('site/index.html');
    const siteApp = readText('src/site/AinvtrySiteApp.tsx');
    const overviewHtml = readText('site/public/overview/index.html');

    assert.ok(!stageHudCss.includes('[data-theme='), 'stageHud.css must not contain [data-theme=]');
    assert.match(siteHtml, /data-site-theme="/);
    assert.match(siteApp, /document\.documentElement\.dataset\.siteTheme = theme/);
    assert.match(siteApp, /data-site-theme=\{theme\}/);
    assert.match(entryCss, /@import '\.\/styles\/stageHud\.css';/);
    assert.match(siteMain, /import '\.\/ainvtrySite\.css';/);
    assert.ok(!overviewHtml.includes('stageHud.css'), 'overview must stay standalone from stageHud.css');
    assert.ok(!overviewHtml.includes('hud-node-pill'), 'overview must not reuse stageHud classes');

    const lightSelectors = Array.from(
      stageHudCss.matchAll(/([^{}]*\[data-site-theme='light'\][^{},]*)/g),
      (m) => m[1].trim()
    );
    assert.equal(lightSelectors.length, 16, 'Expected all 16 light-mode selectors (15 rule blocks, including .hud-cf-step-card)');

    const interactiveStates: ReadonlyArray<readonly [string, string]> = [
      ['.hud-node-pill', '.hud-node-pill.is-active'],
      ['.hud-tech-icon-btn', '.hud-tech-icon-btn.is-focused'],
      ['.hud-loop-pill', '.hud-loop-pill.is-active'],
      ['.hud-cf-step-card', '.hud-cf-step-card.is-active'],
      ['.hud-peer-card', '.hud-peer-card.is-active'],
    ];

    for (const [baseCls, activeCls] of interactiveStates) {
      const lightSel = `[data-site-theme='light'] ${baseCls}`;
      const lightIdx = stageHudCss.indexOf(lightSel);
      const activeIdx = stageHudCss.indexOf(`${activeCls} {`);
      assert.ok(lightIdx >= 0, `Missing light selector: ${lightSel}`);
      assert.ok(activeIdx > lightIdx, `${activeCls} must come after ${lightSel} so source order keeps active state winning`);
      assert.ok(
        compareSpecificity(selectorSpecificity(activeCls), selectorSpecificity(lightSel)) >= 0,
        `${activeCls} specificity must be >= ${lightSel}`
      );
    }

    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-cf-visual-frame"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-explain-status.is-live"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-explain-limit.is-alert"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-cf-status--live"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-peer-kpi-card--danger .hud-peer-kpi-icon"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-peer-kpi-card--danger .hud-peer-kpi-val"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-peer-mono--pink"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-peer-mono--violet"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-peer-mono--blue"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-peer-mono--red"));
    assert.ok(stageHudCss.includes("[data-site-theme='light'] .hud-peer-card.is-alert .hud-peer-limit"));
  });

  it('Point 5: moves the reduced-motion banner inline inside SiteStageHud with wrapping pill CSS instead of fixed overlay', () => {
    const tokensCss = readText('src/site/styles/tokensAndShell.css');
    const bannerRule = extractRuleBody(tokensCss, '.site-stage-motion-banner');
    const pillRule = extractRuleBody(tokensCss, '.site-stage-motion-banner .site-motion-pill');
    const appSrc = readText('src/site/AinvtrySiteApp.tsx');
    const hudSrc = readText('src/site/SiteStageHud.tsx');

    assert.ok(!/position:\s*fixed/.test(bannerRule), 'Banner must not use position: fixed');
    assert.ok(!/z-index:\s*28/.test(bannerRule), 'Banner must not float above subtabs with z-index: 28');
    assert.match(bannerRule, /position:\s*static/);
    assert.match(pillRule, /max-width:\s*100%/);
    assert.match(pillRule, /white-space:\s*normal/);

    assert.match(appSrc, /motionBanner=\{[\s\S]*?data-testid="site-stage-enable-3d-motion-btn"[\s\S]*?onClick=\{handleEnableSite3dMotion\}/);
    assert.match(appSrc, /동작 줄이기 · 3D 모션 켜기/);
    assert.match(appSrc, /Reduced Motion · Enable 3D/);
    assert.equal(
      (appSrc.match(/site-stage-enable-3d-motion-btn/g) ?? []).length,
      1,
      'Banner button must be rendered in a single inline location'
    );
    assert.match(hudSrc, /readonly motionBanner\?:\s*ReactNode;/);
    assert.match(hudSrc, /className="site-hud-scroll"[\s\S]*?>\s*\{motionBanner\}/);
  });

  it('Point 7: marks collapsed HudSpotlightDeck bodies inert and visibility:hidden so hidden buttons cannot take focus', () => {
    const deckSrc = readText('src/site/hud/HudSpotlightDeck.tsx');
    const archSrc = readText('src/site/hud/StudioArchitectureHud.tsx');
    const stageHudCss = readText('src/site/styles/stageHud.css');

    assert.match(
      deckSrc,
      /<div className="hud-spot-body-wrap" aria-hidden=\{!isActive\} inert=\{!isActive\}>/
    );

    const collapsedBodyRule = extractRuleBody(stageHudCss, '.hud-spot-body-wrap');
    const activeBodyRule = extractRuleBody(stageHudCss, '.hud-spot-card.is-active .hud-spot-body-wrap');
    assert.match(collapsedBodyRule, /visibility:\s*hidden/);
    assert.match(activeBodyRule, /visibility:\s*visible/);

    assert.match(archSrc, /hud-local-sync-btn/);
    assert.match(archSrc, /hud-metrics-pair-btn/);
  });

  it('Point 12: lets the Privacy cutout mode header and tab group wrap cleanly on narrow split drawers', () => {
    const parallaxCss = readText('src/site/styles/nanoParallax.css');
    const headRule = extractRuleBody(parallaxCss, '.hud-privacy-mode-head');
    const tabsRule = extractRuleBody(parallaxCss, '.hud-privacy-mode-tabs');
    const btnRule = extractRuleBody(parallaxCss, '.hud-privacy-mode-btn');

    assert.match(headRule, /flex-wrap:\s*wrap/);
    assert.match(tabsRule, /flex-wrap:\s*wrap/);
    assert.match(tabsRule, /max-width:\s*100%/);
    assert.match(btnRule, /white-space:\s*nowrap/);
  });

  it('Point 13: wraps About 4-tab bottom-sheet dock, guards subtab overflow, and matches specificity at <= 359px', () => {
    const stageHudCss = readText('src/site/styles/stageHud.css');
    const responsiveCss = stripCssComments(readText('src/site/styles/responsive.css'));

    const segBtnRule = extractRuleBody(stageHudCss, '.hud-seg-btn');
    assert.ok(!segBtnRule.includes('text-overflow: ellipsis'), '.hud-seg-btn must stay untouched');

    const subtabBtnRule = extractRuleBody(stageHudCss, '.site-hud-subtab-btn');
    assert.match(subtabBtnRule, /overflow:\s*hidden/);
    assert.match(subtabBtnRule, /text-overflow:\s*ellipsis/);

    const mobile859 = extractBlockByHeader(responsiveCss, '@media (max-width: 859px)');
    const fourTab859Rule = extractRuleBody(
      mobile859,
      ".site-hud-footer-dock[data-tab-count='4'] .site-hud-subtab-btn"
    );
    assert.match(fourTab859Rule, /font-size:\s*0\.72rem/);

    const sheet520 = extractBlockByHeader(responsiveCss, '@media (max-width: 520px)');
    const sheetFourTabs = extractRuleBody(
      sheet520,
      ".site-hud-panel[data-layout-mode='sheet'] .site-hud-footer-dock[data-tab-count='4'] .site-hud-subtabs"
    );
    const sheetFourTabBtn = extractRuleBody(
      sheet520,
      ".site-hud-panel[data-layout-mode='sheet'] .site-hud-footer-dock[data-tab-count='4'] .site-hud-subtab-btn"
    );
    assert.match(sheetFourTabs, /display:\s*flex/);
    assert.match(sheetFourTabs, /flex-wrap:\s*wrap/);
    assert.match(sheetFourTabBtn, /max-width:\s*100%/);
    assert.ok(!/font-size:/.test(sheetFourTabBtn), '520px rule must not override the <= 359px font-size');

    const compact359 = extractBlockByHeader(responsiveCss, '@media (max-width: 359px)');
    const fourTab359Sel = ".site-hud-footer-dock[data-tab-count='4'] .site-hud-subtab-btn";
    assert.ok(compact359.includes(fourTab359Sel), '359px rule must match 4-tab specificity');
    assert.match(compact359, /\.site-hud-footer-dock\[data-tab-count='4'\] \.site-hud-subtab-btn\s*\{[^}]*font-size:\s*0\.68rem/);
    assert.ok(
      compareSpecificity(
        selectorSpecificity(fourTab359Sel),
        selectorSpecificity(".site-hud-footer-dock[data-tab-count='4'] .site-hud-subtab-btn")
      ) >= 0
    );
  });

  it('Point 15: points /overview/ homepage links to canonical https://ainvtry.com/ while keeping visible text unchanged', () => {
    const overviewHtml = readText('site/public/overview/index.html');

    assert.ok(
      !/href="https?:\/\/www\.ainvtry\.com/.test(overviewHtml),
      'overview must not link to non-canonical www.ainvtry.com'
    );
    assert.equal(
      (overviewHtml.match(/<a href="https:\/\/ainvtry\.com\/" rel="noopener noreferrer">https:\/\/www\.ainvtry\.com<\/a>/g) ?? [])
        .length,
      2,
      'EN and KO meta-strip links must keep visible text and use https://ainvtry.com/'
    );
    assert.equal(
      (overviewHtml.match(/<span>iNVTRY · <a href="https:\/\/ainvtry\.com\/" rel="noopener noreferrer">ainvtry\.com<\/a><\/span>/g) ?? [])
        .length,
      1,
      'Footer link must keep visible text and use https://ainvtry.com/'
    );
  });
});
