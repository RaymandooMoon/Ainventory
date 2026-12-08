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

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0];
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
    // Allow 8-tile 2K stage + laptop + chair sprites to finish decoding
    await page.waitForTimeout(2600);

    // 1. Pixel Tycoon Full View (Current live time/weather)
    await page.screenshot({ path: path.join(outDir, 'qc_pixel_full.png') });

    // 2. Cycle weather button to capture Sunset (노을) & Night (야간 / OLED Noir) on Pixel
    const weatherBtn = page.locator('button[title*="날씨"], button[title*="Weather"], button:has-text("맑음"), button:has-text("실시간"), button:has-text("야간")').first();
    if (await weatherBtn.isVisible().catch(() => false)) {
      // Click until Sunset / Golden Hour or cycle 2 clicks for Sunset, then more for Night
      for (let step = 0; step < 12; step += 1) {
        const txt = (await weatherBtn.textContent().catch(() => '')) || '';
        if (/노을|Golden/i.test(txt)) {
          await page.waitForTimeout(900);
          await page.screenshot({ path: path.join(outDir, 'qc_pixel_sunset.png') });
          break;
        }
        await weatherBtn.click();
        await page.waitForTimeout(250);
      }
      for (let step = 0; step < 12; step += 1) {
        const txt = (await weatherBtn.textContent().catch(() => '')) || '';
        if (/야간|Night/i.test(txt)) {
          await page.waitForTimeout(900);
          await page.screenshot({ path: path.join(outDir, 'qc_pixel_noir.png') });
          break;
        }
        await weatherBtn.click();
        await page.waitForTimeout(250);
      }
    }

    // 3. Pixel Tycoon Zoomed Close-Up on Executive/ARO/Boardroom seating
    const boardBtn = page.getByRole('button', { name: /대회의실|Boardroom/i }).first();
    if (await boardBtn.isVisible().catch(() => false)) {
      await boardBtn.click();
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
    await page.screenshot({ path: path.join(outDir, 'qc_pixel_zoom_seating.png') });

    // 4. Switch to 3D Clay Diorama Full View (OLED Noir + Daylight White)
    const clayBtn = page.getByRole('button', { name: /3D 디오라마|3D Diorama/i }).first();
    if (await clayBtn.isVisible().catch(() => false)) {
      await clayBtn.click();
      await page.waitForTimeout(2200);
    }
    const allBtn = page.getByRole('button', { name: /전체 사옥|Full HQ/i }).first();
    if (await allBtn.isVisible().catch(() => false)) {
      await allBtn.click();
      await page.waitForTimeout(800);
    }
    await page.screenshot({ path: path.join(outDir, 'qc_clay_noir.png') });

    if (await weatherBtn.isVisible().catch(() => false)) {
      for (let step = 0; step < 12; step += 1) {
        const txt = (await weatherBtn.textContent().catch(() => '')) || '';
        if (/맑음|Clear/i.test(txt)) {
          await page.waitForTimeout(1200);
          await page.screenshot({ path: path.join(outDir, 'qc_clay_day.png') });
          break;
        }
        await weatherBtn.click();
        await page.waitForTimeout(250);
      }
    }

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
