import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createLogoWaveLink } from '../../src/components/auth/logoWaveLink.ts';
import { START_LOGO_BASE_PATH } from '../../src/components/auth/useStartLogo3d.ts';
import {
  createHeroLogoSession,
  type HeroLogoSessionDeps,
} from '../../src/site/heroLogo/heroLogoSession.ts';
import { heroLogoPlace, heroLogoSnow } from '../../src/site/heroLogo/heroLogoPlace.ts';
import {
  SITE_WEBGL_CONTEXT_LIMIT,
  countSiteWebglHolders,
  glassOverlayMayRun,
  heroLogoMayStart,
  resolveSiteWebglHolders,
  type SnowRenderer,
} from '../../src/site/heroLogo/webglBudget.ts';
import type { Logo3DHandle, Logo3DOptions } from '../../src/shared/logo3d/logo3d.d.ts';
import { SITE_COPY } from '../../src/site/siteContent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test('the first screen never holds more than three WebGL contexts', () => {
  assert.equal(SITE_WEBGL_CONTEXT_LIMIT, 3);
  const renderers: SnowRenderer[] = ['pending', '3d', 'flat'];
  for (const baseFrame of [null, 1200, 'base fallback', 'software GPU']) {
    for (const marbleMounted of [false, true]) {
      for (const snowExpected of [false, true]) {
        for (const snowRenderer of renderers) {
          for (const logoHolds of [false, true]) {
            const holders = resolveSiteWebglHolders({
              baseFrame,
              marbleMounted,
              snowExpected,
              snowRenderer,
              logoHolds,
            });
            const total = countSiteWebglHolders(holders) + Number(glassOverlayMayRun(holders));
            assert.ok(total <= SITE_WEBGL_CONTEXT_LIMIT, JSON.stringify({ holders, total }));
            // The glass weather waits only when all three other places are taken.
            assert.equal(glassOverlayMayRun(holders), countSiteWebglHolders(holders) < 3);
          }
        }
      }
    }
  }
});

test('the snow counts while it may still take a context, and stops counting once it is flat for good', () => {
  const base = { baseFrame: 1200, marbleMounted: true, snowExpected: true, logoHolds: true } as const;
  assert.equal(glassOverlayMayRun(resolveSiteWebglHolders({ ...base, snowRenderer: 'pending' })), false);
  assert.equal(glassOverlayMayRun(resolveSiteWebglHolders({ ...base, snowRenderer: '3d' })), false);
  assert.equal(glassOverlayMayRun(resolveSiteWebglHolders({ ...base, snowRenderer: 'flat' })), true);
  assert.equal(
    glassOverlayMayRun(resolveSiteWebglHolders({ ...base, snowExpected: false, snowRenderer: 'pending' })),
    true
  );
  assert.equal(
    glassOverlayMayRun(resolveSiteWebglHolders({ ...base, logoHolds: false, snowRenderer: '3d' })),
    true
  );
  // A marble that fell back to its picture holds nothing.
  assert.equal(
    resolveSiteWebglHolders({ ...base, baseFrame: 'software GPU', snowRenderer: '3d' }).marble,
    false
  );
});

test('the logo starts last: after the marble has drawn and the snow has settled', () => {
  const settled = { snowExpected: true, snowRenderer: '3d', snowWaitOver: false } as const;
  assert.equal(heroLogoMayStart({ ...settled, baseFrame: null }), false);
  assert.equal(heroLogoMayStart({ ...settled, baseFrame: 'software GPU' }), false);
  assert.equal(heroLogoMayStart({ ...settled, baseFrame: 'base fallback' }), false);
  assert.equal(heroLogoMayStart({ ...settled, baseFrame: 900 }), true);
  assert.equal(heroLogoMayStart({ ...settled, baseFrame: 900, snowRenderer: 'flat' }), true);
  assert.equal(heroLogoMayStart({ ...settled, baseFrame: 900, snowRenderer: 'pending' }), false);
  // A snow layer that never answers does not hold the logo back for ever.
  assert.equal(
    heroLogoMayStart({ ...settled, baseFrame: 900, snowRenderer: 'pending', snowWaitOver: true }),
    true
  );
  // No snow in season: nothing to wait for.
  assert.equal(
    heroLogoMayStart({ baseFrame: 900, snowExpected: false, snowRenderer: 'pending', snowWaitOver: false }),
    true
  );
});

interface FakeLogo {
  readonly handle: Logo3DHandle;
  readonly options: Logo3DOptions;
  readonly calls: string[];
}

function fakeLogoModule() {
  const logos: FakeLogo[] = [];
  return {
    logos,
    mount(_host: object, options: Logo3DOptions = {}) {
      const calls: string[] = [];
      const handle = {
        status: '' as const,
        live: true,
        stats: { fps: 60, pixelRatio: 1, simMs: 1 },
        setGround: (dark: boolean) => void calls.push(`ground:${dark}`),
        setWeather: (w: object) => void calls.push(`weather:${JSON.stringify(w)}`),
        emit: (u: number, v: number, s?: number) => void calls.push(`emit:${u},${v},${s}`),
        nudge: () => void calls.push('nudge'),
        setWaveSpeed: (a: number, b: number) => void calls.push(`speed:${a},${b}`),
        freeze: () => void calls.push('freeze'),
        pause: () => void calls.push('pause'),
        resume: () => void calls.push('resume'),
        destroy: () => void calls.push('destroy'),
      } satisfies Logo3DHandle;
      const logo = { handle, options, calls };
      logos.push(logo);
      return handle;
    },
  };
}

function sessionDeps(overrides: Partial<HeroLogoSessionDeps<object>> = {}) {
  const mod = fakeLogoModule();
  const log: string[] = [];
  let idle: (() => void) | null = null;
  const deps: HeroLogoSessionDeps<object> = {
    load: async () => {
      log.push('load');
      return mod;
    },
    host: () => ({}),
    options: () => ({ fall: false, weather: { snow: 2 } }),
    whenIdle: (task) => {
      idle = task;
      return () => {
        log.push('idle cancelled');
        idle = null;
      };
    },
    onGiveUp: () => log.push('gave up'),
    ...overrides,
  };
  return { deps, mod, log, runIdle: () => idle?.() };
}

test('the logo code is fetched only after the session starts and the page is idle', async () => {
  const { deps, mod, log, runIdle } = sessionDeps();
  const session = createHeroLogoSession(deps);
  await tick();
  assert.deepEqual(log, []);
  session.start();
  await tick();
  assert.deepEqual(log, [], 'waits for the idle task');
  runIdle();
  await tick();
  assert.deepEqual(log, ['load']);
  assert.equal(mod.logos.length, 1);
  assert.equal(session.mounted, true);
  assert.equal(mod.logos[0].options.fall, false, 'the page lets its own snow fall');
  assert.deepEqual(mod.logos[0].options.weather, { snow: 2 });
  session.start();
  runIdle();
  await tick();
  assert.equal(mod.logos.length, 1, 'a session mounts once');
});

test('stopping takes the canvas down once and unhooks the waves', async () => {
  const waveLink = createLogoWaveLink();
  waveLink.speed = () => ({ across: 0.4, up: 0.3 });
  const pulses: number[][] = [];
  waveLink.pulseAt = (u, v, s) => void pulses.push([u, v, s]);
  const { deps, mod, runIdle } = sessionDeps({ waveLink });
  const session = createHeroLogoSession(deps);
  session.start();
  runIdle();
  await tick();
  const logo = mod.logos[0];
  assert.equal(logo.options.touchRipple, true);
  logo.options.onRipple?.(0.1, 0.2, 0.5);
  assert.deepEqual(pulses, [[0.1, 0.2, 0.5]], 'a touch on the logo starts a wave in the scene');
  assert.equal(typeof waveLink.onWave, 'function');
  waveLink.onWave?.(0.5, 0.25, 0.7);
  assert.deepEqual(logo.calls, ['speed:0.4,0.3', 'emit:0.5,0.25,0.7'], 'a wave of the scene reaches the clothes');
  session.setGround(false);
  session.setWeather({ snow: 3 });
  session.stop();
  session.stop();
  assert.deepEqual(logo.calls.slice(2), ['ground:false', 'weather:{"snow":3}', 'destroy']);
  assert.equal(waveLink.onWave, null);
  assert.equal(session.mounted, false);
});

test('a logo that leaves while it is being built gives its context back at once', () => {
  const module = read('src/shared/logo3d/logo3d.js');
  assert.match(module, /else if \(logo\) \{ logo\.gone = true; logo\.renderer\.forceContextLoss\(\);/);
});

test('a session stopped before its code arrives never mounts', async () => {
  const early = sessionDeps();
  const a = createHeroLogoSession(early.deps);
  a.start();
  a.stop();
  early.runIdle();
  await tick();
  assert.deepEqual(early.log, ['idle cancelled']);
  assert.equal(early.mod.logos.length, 0);

  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const late = sessionDeps();
  const lateDeps = { ...late.deps, load: async () => { await gate; return late.mod; } };
  const b = createHeroLogoSession(lateDeps);
  b.start();
  late.runIdle();
  await tick();
  b.stop();
  release();
  await tick();
  assert.equal(late.mod.logos.length, 0, 'the module arrived after the stop');
});

test('a logo that settles for its picture gives its context back and says so once', async () => {
  // Still at once: less motion, or a device remembered as slow.
  const atMount = sessionDeps();
  const original = atMount.mod.mount;
  atMount.mod.mount = (host, options = {}) => {
    options.onStatus?.('still');
    return original(host, options);
  };
  const a = createHeroLogoSession(atMount.deps);
  a.start();
  atMount.runIdle();
  await tick();
  assert.deepEqual(atMount.mod.logos[0].calls, ['destroy']);
  assert.deepEqual(atMount.log, ['load', 'gave up']);
  assert.equal(a.mounted, false);

  // Still later: a lost context, or frames that stay too slow.
  const waveLink = createLogoWaveLink();
  const later = sessionDeps({ waveLink });
  const b = createHeroLogoSession(later.deps);
  b.start();
  later.runIdle();
  await tick();
  const logo = later.mod.logos[0];
  logo.options.onStatus?.('live');
  assert.deepEqual(later.log, ['load']);
  logo.options.onStatus?.('still');
  logo.options.onStatus?.('gone');
  logo.options.onStatus?.('still');
  assert.deepEqual(logo.calls, ['destroy']);
  assert.deepEqual(later.log, ['load', 'gave up']);
  assert.equal(waveLink.onWave, null);
  b.stop();
  assert.deepEqual(logo.calls, ['destroy'], 'nothing is destroyed twice');
});

test('a logo that cannot be fetched or built leaves the picture and gives its place back', async () => {
  const noCode = sessionDeps({ load: async () => { throw new Error('offline'); } });
  const a = createHeroLogoSession(noCode.deps);
  a.start();
  noCode.runIdle();
  await tick();
  assert.deepEqual(noCode.log, ['gave up']);

  const noGl = sessionDeps();
  noGl.mod.mount = () => { throw new Error('no webgl2'); };
  const b = createHeroLogoSession(noGl.deps);
  b.start();
  noGl.runIdle();
  await tick();
  assert.deepEqual(noGl.log, ['load', 'gave up']);
  assert.equal(b.mounted, false);
});

test('the big logo stands under the English title and above the Korean one, and speaks for the brand', () => {
  assert.equal(heroLogoPlace('en'), 'below');
  assert.equal(heroLogoPlace('ko'), 'above');
  assert.equal(SITE_COPY.en.hero.titleAccent, 'iNVTRY');

  const app = read('src/site/AinvtrySiteApp.tsx');
  assert.match(app, /label=\{copy\.hero\.titleAccent\}/);
  assert.match(app, /const brandPillHidden = !isIrCoverEmbed && activeStage === 'hero';/);
  assert.match(app, /data-marble-target=\{brandPillHidden \? undefined : 'true'\}/);
});

test('the snow on the logo is the thinnest whenever it snows on the page', () => {
  assert.deepEqual(([0, 1, 2, 3] as const).map(heroLogoSnow), [0, 1, 1, 1]);
});

test('the first screen wires the budget: the glass waits, the logo asks first and loads its code lazily', () => {
  const app = read('src/site/AinvtrySiteApp.tsx');
  assert.match(app, /<WeatherGlassThreeHost ready=\{heroThreeReady && glassMayRun\} \/>/);
  assert.match(app, /granted=\{heroLogoHolds\}/);
  assert.match(app, /onHold=\{setHeroLogoHolds\}/);
  assert.match(app, /canStart=\{heroLogoCanStart\}/);
  assert.match(app, /onRendererChange=\{setSnowRenderer\}/);
  assert.match(app, /waveLink=\{heroWaveLink\}/);

  const logo = read('src/site/heroLogo/SiteHeroLogo.tsx');
  const session = read('src/site/heroLogo/heroLogoSession.ts');
  for (const source of [logo, session, read('src/site/heroLogo/webglBudget.ts')]) {
    assert.doesNotMatch(source, /^import (?!type\b)[^;]*from ['"](?:three|[^'"]*logo3d\.js)['"]/m);
  }
  assert.match(logo, /load: \(\) => import\('\.\.\/\.\.\/shared\/logo3d\/logo3d\.js'\)/);
  assert.match(logo, /fall: false/);
  assert.match(logo, /weather: \{ rain: 0, snow: snowRef\.current, wind: 0 \}/);
  // The place is given back only after the session has stopped.
  assert.match(logo, /sessionRef\.current\?\.stop\(\);\s*sessionRef\.current = null;\s*onHold\(false\);/);
  assert.equal((logo.match(/<img\b/g) || []).length, 1);
  // The picture of the old ground stays up until the new one has arrived.
  assert.match(logo, /\(arrived && arrived !== ground \? \[arrived, ground\] : \[ground\]\)\.map/);
  assert.match(logo, /loading="eager"/);
  assert.match(logo, /fetchPriority="high"/);

  // A context that is given back is lost at once, not when the browser collects the canvas.
  const glass = read('src/components/ui/WeatherGlassThreeOverlay.tsx');
  assert.match(glass, /if \(!canvas\.isConnected\) renderer\.forceContextLoss\?\.\(\);/);

  const marble = read('src/site/SiteMarbleHero.tsx');
  assert.match(marble, /ignorePointerDownSelector: '[^']*\.l3d\.is-live'/);
  assert.match(marble, /onWave: \(u, v, strength\) => waveLink\?\.onWave\?\.\(u, v, strength\)/);
});

test('the page asks early for the very picture the first screen shows', () => {
  const logo = read('src/site/heroLogo/SiteHeroLogo.tsx');
  const sizes = logo.match(/HERO_LOGO_SIZES = '([^']+)'/)?.[1];
  const early = read('site/index.html').match(/<link\s+rel="preload"\s+as="image"[^>]*>/g) ?? [];
  assert.equal(early.length, 1, 'one early picture: the page opens in the dark ground');
  const attr = (name: string) => early[0].match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

  // The picture on the page is built from these three lines; a change in one of them must reach the early request.
  assert.match(logo, /withPublicBaseUrl\(`\$\{START_LOGO_BASE_PATH\}first-\$\{ground\}-\$\{width\}\.webp`\)/);
  assert.match(logo, /srcSet=\{`\$\{stillUrl\(of, 680\)\} 680w, \$\{stillUrl\(of, 1220\)\} 1220w`\}/);
  assert.match(logo, /sizes=\{HERO_LOGO_SIZES\}/);
  const picture = (width: number) => `${START_LOGO_BASE_PATH}first-dark-${width}.webp`;
  assert.equal(attr('imagesrcset'), `${picture(680)} 680w, ${picture(1220)} 1220w`);
  assert.equal(attr('imagesizes'), sizes);
  for (const width of [680, 1220]) {
    assert.ok(['public', 'site/public'].some((dir) => fs.existsSync(path.join(ROOT, dir, picture(width)))));
  }

  // Without imagesrcset a browser would take the href, and then another picture for the page. And the text goes first.
  assert.equal(attr('href'), undefined);
  assert.equal(attr('fetchpriority'), undefined);
});
