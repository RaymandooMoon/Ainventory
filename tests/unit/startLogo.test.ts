import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  START_LOGO_FILES,
  resolveStartLogoGround,
  resolveStartLogoStillUrl,
  shouldStartLogo3d,
  isSlowStart,
  isStartLogoForced,
} from '../../src/components/auth/useStartLogo3d.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');
const sha256 = (absPath: string) =>
  crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');

const STATIC_3D_IMPORT_RE =
  /(?:^|\n)\s*(?:import(?!\s+type\b)(?:[\s\S]*?\bfrom\s*)?|export\s+(?:\*|\{[^}]*\})\s*from\s*)['"](?:three(?:\/[^'"]*)?|[^'"]*logo3d(?:\.js)?)['"]/g;

test('start logo picks a single still per ground and reuses the same URL in boot and login', () => {
  assert.equal(resolveStartLogoGround('dark'), 'dark');
  assert.equal(resolveStartLogoGround('light'), 'light');
  assert.equal(resolveStartLogoGround(undefined), 'light');

  assert.equal(resolveStartLogoStillUrl('dark'), '/assets/logo3d/v1/first-dark-680.webp');
  assert.equal(resolveStartLogoStillUrl('light'), '/assets/logo3d/v1/first-light-680.webp');

  const startLogo = read('src/components/auth/StartLogo.tsx');
  const bootScreen = read('src/components/common/BootScreen.tsx');
  const indexHtml = read('index.html');
  const loginView = read('src/components/LoginView.jsx');
  const app = read('src/App.jsx');

  for (const [name, source, expectedPriority] of [
    ['StartLogo.tsx', startLogo, 'high'],
    ['BootScreen.tsx', bootScreen, 'low'],
  ] as const) {
    assert.equal((source.match(/<img\b/g) || []).length, 1, `${name} must render only one img`);
    assert.match(source, /key=\{ground\}/, `${name} must key img by ground`);
    assert.match(source, /src=\{resolveStartLogoStillUrl\(ground\)\}/, `${name} still src`);
    assert.match(source, /width=\{1220\}/, `${name} width`);
    assert.match(source, /height=\{526\}/, `${name} height`);
    assert.match(source, /loading="eager"/, `${name} loading`);
    assert.match(source, /decoding="async"/, `${name} decoding`);
    assert.match(source, new RegExp(`fetchPriority="${expectedPriority}"`), `${name} priority`);
    assert.match(source, /className=\{`l3d-still l3d-\$\{ground\}`\}/, `${name} still class`);
  }

  assert.match(startLogo, /data-brand-logo="true"/);
  assert.match(startLogo, /data-logo-theme=\{ground\}/);
  assert.match(startLogo, /data-logo-visible-theme=\{ground\}/);
  assert.match(startLogo, /atelier-logo-frame/);
  assert.doesNotMatch(startLogo, /tabIndex=/);

  assert.match(bootScreen, /minWaitMs:\s*1500/);
  assert.match(bootScreen, /if \(embed\)\s*\{\s*return <div className="hig-boot-screen" aria-busy="true" \/>;/);
  assert.doesNotMatch(indexHtml, /logo3d|first-(?:dark|light)-680/);

  assert.doesNotMatch(loginView, /<BrandLogo\b/);
  assert.match(loginView, /<StartLogo\b/);
  assert.equal((app.match(/<BootScreen\b/g) || []).length, 2);
  assert.match(app, /<Suspense\s+fallback=\{<BootScreen [^>]*loadingFiles \/>\}/);
  assert.match(
    app,
    /shouldRenderInviteOverlay && pendingInviteToken && \(\s*<Suspense fallback=\{<div className="hig-boot-screen" aria-busy="true" \/>\}>/
  );
  assert.match(
    app,
    /isOnboardingLoginGate && \(\s*<Suspense fallback=\{<div className="hig-boot-screen" aria-busy="true" \/>\}>/
  );
});

test('App, LoginView, main, and start logo modules have no static import of logo3d.js or three', () => {
  const checkedFiles = [
    'src/App.jsx',
    'src/components/LoginView.jsx',
    'src/main.jsx',
    'src/components/auth/StartLogo.tsx',
    'src/components/common/BootScreen.tsx',
    'src/components/auth/useStartLogo3d.ts',
  ];

  for (const relPath of checkedFiles) {
    const source = read(relPath);
    assert.deepEqual(
      source.match(STATIC_3D_IMPORT_RE) || [],
      [],
      `${relPath} must not statically import logo3d.js or three`
    );
  }

  const hookSource = read('src/components/auth/useStartLogo3d.ts');
  assert.match(hookSource, /import\('\.\.\/\.\.\/shared\/logo3d\/logo3d\.js'\)/);
});

test('public/assets/logo3d/v1 holds the eight allowed files, the moving parts byte for byte as on the site', () => {
  const srcDir = path.join(ROOT, 'site/public/assets/logo3d/v1');
  const dstDir = path.join(ROOT, 'public/assets/logo3d/v1');

  assert.equal(START_LOGO_FILES.length, 8);
  assert.ok(fs.existsSync(dstDir), 'public/assets/logo3d/v1 directory is missing');

  const actualFiles = fs.readdirSync(dstDir).sort();
  const expectedFiles = [...START_LOGO_FILES].sort();
  assert.deepEqual(actualFiles, expectedFiles);

  for (const filename of START_LOGO_FILES) {
    // The first picture is packed smaller here: it loads while the app itself still does.
    if (filename.startsWith('first-')) continue;
    const srcHash = sha256(path.join(srcDir, filename));
    const dstHash = sha256(path.join(dstDir, filename));
    assert.equal(dstHash, srcHash, `sha256 mismatch for ${filename}`);
  }
});

test('shouldStartLogo3d enforces every gate condition case by case', () => {
  const open = {
    embed: false,
    reducedMotion: false,
    saveData: false,
    hidden: false,
    weakDevice: false,
    waitedMs: 0,
    minWaitMs: 0,
  };

  assert.equal(shouldStartLogo3d(), true);
  assert.equal(shouldStartLogo3d(open), true);
  assert.equal(shouldStartLogo3d({ ...open, embed: true }), false);
  assert.equal(shouldStartLogo3d({ ...open, reducedMotion: true }), false);
  assert.equal(shouldStartLogo3d({ ...open, saveData: true }), false);
  assert.equal(shouldStartLogo3d({ ...open, hidden: true }), false);
  assert.equal(shouldStartLogo3d({ ...open, weakDevice: true }), false);
  assert.equal(shouldStartLogo3d({ ...open, waitedMs: 1499, minWaitMs: 1500 }), false);
  assert.equal(shouldStartLogo3d({ ...open, waitedMs: 1500, minWaitMs: 1500 }), true);
  assert.equal(shouldStartLogo3d({ ...open, waitedMs: 2500, minWaitMs: 1500 }), true);
  assert.equal(
    shouldStartLogo3d({ ...open, hidden: true, waitedMs: 5000, minWaitMs: 1500 }),
    false
  );
  assert.equal(
    shouldStartLogo3d({ ...open, weakDevice: true, waitedMs: 5000, minWaitMs: 1500 }),
    false
  );
});

test('the logo is forced on only by its own address option', () => {
  assert.equal(isStartLogoForced('?logo3d=1'), true);
  assert.equal(isStartLogoForced('?logo3d=0'), false);
  assert.equal(isStartLogoForced(''), false);
});

test('the loading screen fetches nothing but its picture while files are on their way or the start is slow', () => {
  assert.equal(isSlowStart(900), false);
  assert.equal(isSlowStart(7300), true);
  const bootScreen = read('src/components/common/BootScreen.tsx');
  assert.match(bootScreen, /!loadingFiles && !isSlowStart\(performance\.now\(\)\)/);
  for (const ground of ['dark', 'light']) {
    const bytes = fs.statSync(path.join(ROOT, `public/assets/logo3d/v1/first-${ground}-680.webp`)).size;
    assert.ok(bytes < 45_000, `first-${ground}-680.webp ${bytes}`);
  }
});
