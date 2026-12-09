#!/usr/bin/env node
/**
 * ARO Ironclad 4-Viewport Visual QC Capture for `/dev-slice/` (Executive Triumvirate 1-Room Slice).
 * Captures:
 *   1. Desktop 1440x900 (OLED Noir — 3 executives seated behind baked desks)
 *   2. Narrow Desktop 950x1080 (Chairman's exact narrow window aspect ratio — zero clipping!)
 *   3. Mobile 390x844 (iPhone vertical viewport — zero clipping!)
 *   4. Automatic Sliding Door 240% Zoom (live Mirror walking through OPEN door + emerald LED)
 *   5. Daylight White + Walkmask & Live A* Route (Espresso Break)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const repoRoot = path.resolve(import.meta.dirname, '..');
const distDir = path.join(repoRoot, 'dist-site');
const outIdx = process.argv.indexOf('--out-dir');
const outDir = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : path.join(repoRoot, 'tmp-slice-qc');
fs.mkdirSync(outDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/api/dev-hq/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, liveActivity: [] }));
    return;
  }
  const rel = urlPath === '/dev-slice' || urlPath === '/dev-slice/' ? '/dev-slice/index.html' : urlPath;
  let fullPath = path.join(distDir, rel);
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    fullPath = path.join(repoRoot, 'public', rel);
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}/dev-slice/`;

const chromeCandidates = [
  '/usr/bin/google-chrome',
  '/opt/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
];
const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args: ['--no-sandbox'],
});

const shots = [];
try {
  // 1. Wide Desktop 1440x900
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const save = async (p, name) => {
    const file = path.join(outDir, name);
    await p.screenshot({ path: file });
    shots.push(file);
  };
  await save(page, '01_desktop_1440_noir.png');

  // 2. Live Auto-Door Open 240% Close-Up (trigger audit-errand and capture mid-doorway!)
  await page.click('[data-testid="slice-event-audit-errand"]');
  await page.click('[data-testid="slice-preset-DOOR"]');
  await page.waitForTimeout(1650);
  await save(page, '02_door_open_zoom_240.png');

  // 3. Daylight White + Espresso Break + Walkmask proof
  await page.click('[data-testid="slice-preset-ALL"]');
  await page.click('[data-testid="slice-toggle-theme"]');
  await page.click('[data-testid="slice-event-espresso-break"]');
  await page.click('[data-testid="slice-toggle-walkmask"]');
  await page.waitForTimeout(950);
  await save(page, '03_daylight_walkmask.png');
  await page.close();

  // 4. Narrow Desktop 950x1080 (exact Chairman window aspect ratio!)
  const narrow = await browser.newPage({ viewport: { width: 950, height: 1080 }, deviceScaleFactor: 2 });
  await narrow.goto(baseUrl, { waitUntil: 'networkidle' });
  await narrow.waitForTimeout(1000);
  await save(narrow, '04_narrow_desktop_950.png');
  await narrow.close();

  // 5. Mobile 390x844
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await mobile.goto(baseUrl, { waitUntil: 'networkidle' });
  await mobile.waitForTimeout(1000);
  await save(mobile, '05_mobile_390.png');
  await mobile.close();

  console.log(JSON.stringify({ ok: true, outDir, shots }));
} finally {
  await browser.close();
  server.close();
}
