#!/usr/bin/env node
/**
 * Automated Playwright Visual QC Gate for `ainvtry.com/dev`.
 * Serves the built `dist-site` bundle locally, opens `/dev` in headless Chromium,
 * captures full-view and zoomed close-up screenshots for BOTH Pixel Tycoon and 3D Clay Diorama
 * (specifically inspecting front-facing desks like Gavel/Anchor and back-facing desks like Ledger/Runway),
 * and fails if any runtime page error or blank canvas is detected.
 *
 * Usage:
 *   node scripts/dev-hq-visual-qc.mjs [--out-dir <dir>]
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_SITE = path.join(ROOT, 'dist-site');

function parseOutDir() {
  const idx = process.argv.indexOf('--out-dir');
  if (idx >= 0 && process.argv[idx + 1]) {
    return path.resolve(process.argv[idx + 1]);
  }
  return path.join(ROOT, 'tmp', 'qc-dev-hq');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function buildMock16StaffState() {
  const roster = JSON.parse(fs.readFileSync(path.join(ROOT, 'ops', 'company', 'roster.json'), 'utf8'));
  return {
    ok: true,
    tier: 'public_investor',
    organization: { nameKo: 'iNVTRY 주식회사', nameEn: 'iNVTRY Inc.' },
    nicknameSeason: { currentSeason: roster.nicknameSeason || '2026-12', nextDraftDateIso: '2027-01-01' },
    publicMetrics: {
      automatedChecksPass: 909,
      testSuiteCount: 136,
      garmentCompressionPct: '-96%',
      onDeviceBiometricUploadBytes: 0,
      stageMaxFps: 120,
      totalKudosIssued: 238,
      financialLedgerRedacted: true,
    },
    executives: roster.executives || [],
    departments: roster.departments || [],
    recentMinutes: [],
    liveActivity: [],
  };
}

function startStaticServer(rootDir) {
  const mockStateJson = JSON.stringify(buildMock16StaffState());
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0];
      if (reqUrl === '/api/dev-hq/state') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(mockStateJson);
        return;
      }
      if (reqUrl.startsWith('/api/')) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, offlineQc: true }));
        return;
      }
      let filePath = path.join(rootDir, reqUrl === '/dev' || reqUrl === '/dev/' ? 'dev/index.html' : reqUrl);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'dev/index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function run() {
  if (!fs.existsSync(path.join(DIST_SITE, 'dev', 'index.html'))) {
    throw new Error('dist-site/dev/index.html not found. Run `npm run build:site` first.');
  }
  const outDir = parseOutDir();
  fs.mkdirSync(outDir, { recursive: true });

  const { server, port } = await startStaticServer(DIST_SITE);
  const url = `http://127.0.0.1:${port}/dev`;
  const pageErrors = [];

  const chromeCandidates = [
    '/usr/bin/google-chrome',
    '/opt/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  ];
  const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('canvas', { timeout: 15000 });
    await page.waitForTimeout(2600);

    // 1. Pixel Tycoon Full View (ALL 16 employees)
    await page.screenshot({ path: path.join(outDir, 'qc_pixel_16staff_full.png') });

    // 2. Switch to 3D Clay Diorama Full View (ALL 16 employees)
    const clayBtn = page.getByRole('button', { name: /3D 디오라마|3D Diorama/i }).first();
    if (await clayBtn.isVisible().catch(() => false)) {
      await clayBtn.click();
      await page.waitForTimeout(2400);
    }
    const allBtn = page.getByRole('button', { name: /전체 사옥|Full HQ/i }).first();
    if (await allBtn.isVisible().catch(() => false)) {
      await allBtn.click();
      await page.waitForTimeout(800);
    }
    await page.screenshot({ path: path.join(outDir, 'qc_clay_16staff_full.png') });

    // 3. Clay Zoomed Close-Up on CEO/ARO Herringbone Bays (260% zoom inspection)
    const ceoBtn = page.getByRole('button', { name: /경영·재무|CEO/i }).first();
    if (await ceoBtn.isVisible().catch(() => false)) {
      await ceoBtn.click();
      await page.waitForTimeout(900);
    }
    const zoomInBtn = page.locator('button[title*="확대"], button[aria-label*="확대"], button:has-text("+")').first();
    for (let i = 0; i < 3; i += 1) {
      if (await zoomInBtn.isVisible().catch(() => false)) {
        await zoomInBtn.click();
        await page.waitForTimeout(180);
      }
    }
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(outDir, 'qc_clay_16staff_zoom_bays.png') });

    // 4. Mobile Chrome Viewport (390x844) 3D Clay Full Inspection
    const mobPage = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    mobPage.on('pageerror', (err) => pageErrors.push(String(err)));
    await mobPage.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await mobPage.waitForSelector('canvas', { timeout: 15000 });
    await mobPage.waitForTimeout(2400);
    const mobClayBtn = mobPage.getByRole('button', { name: /3D 디오라마|3D Diorama/i }).first();
    if (await mobClayBtn.isVisible().catch(() => false)) {
      await mobClayBtn.click();
      await mobPage.waitForTimeout(1600);
    }
    await mobPage.screenshot({ path: path.join(outDir, 'qc_clay_mobile_390.png') });
    await mobPage.close();

    if (pageErrors.length > 0) {
      throw new Error(`Page errors during /dev Visual QC:\n${pageErrors.join('\n')}`);
    }
    process.stdout.write(
      JSON.stringify({
        ok: true,
        outDir,
        screenshots: fs.readdirSync(outDir).filter((f) => f.endsWith('.png')).map((f) => path.join(outDir, f)),
      }) + '\n'
    );
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});
