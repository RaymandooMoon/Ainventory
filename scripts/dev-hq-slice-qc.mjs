#!/usr/bin/env node
/**
 * ARO Ironclad Phase 2 Visual QC Capture for `/dev-slice/`:
 * 1. Night 21:00 OLED Noir — Glowing iNVTRY wall logo, lit brass lamps, dual-monitor Forge, busy lived-in desks
 * 2. 240% Zoom Open Auto-Door — Mirror carrying Starlight White laptop + EMPTY desk mat behind her!
 * 3. Golden Hour 18:00 Sunset + Window-Clipped Rain + Autonomous Decision Log
 * 4. Midday 13:30 Daylight White + Curtains CLOSED
 * 5. Narrow Desktop 950x1080 (Chairman's window shape)
 * 6. Mobile 390x844
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const repoRoot = path.resolve(import.meta.dirname, '..');
const distDir = path.join(repoRoot, 'dist-site');
const outIdx = process.argv.indexOf('--out-dir');
const outDir = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : path.join(repoRoot, 'tmp-slice-p2-qc');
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
  const save = async (p, name) => {
    const file = path.join(outDir, name);
    await p.screenshot({ path: file });
    shots.push(file);
  };

  // 1. Night 21:00 OLED Noir + Busy Sprint (glowing iNVTRY logo + dual monitor + coffee steam)
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  await page.click('[data-testid="slice-event-busy-sprint"]');
  await page.waitForTimeout(700);
  await save(page, '01_night_lit_logo_busy_dual.png');

  // 2. Laptop Carry through Open Automatic Door (240% zoom + empty ARO desk mat!)
  await page.click('[data-testid="slice-event-meeting-laptop"]');
  await page.click('[data-testid="slice-preset-DOOR"]');
  await page.waitForTimeout(1600);
  await save(page, '02_laptop_carry_door_240.png');

  // 3. Golden Hour Sunset (18:00) + Window Rain + Autonomous Decision Log
  await page.click('[data-testid="slice-preset-ALL"]');
  await page.click('[data-testid="slice-time-18"]');
  await page.click('[data-testid="slice-weather-rain"]');
  await page.click('[data-testid="slice-toggle-logs"]');
  await page.waitForTimeout(900);
  await save(page, '03_golden_sunset_rain.png');

  // 4. Midday 13:30 Daylight White + Curtains CLOSED
  await page.click('[data-testid="slice-toggle-logs"]');
  await page.click('[data-testid="slice-time-14"]');
  await page.click('[data-testid="slice-weather-yellow_dust"]');
  await page.click('[data-testid="slice-toggle-curtain"]');
  await page.waitForTimeout(1100);
  await save(page, '04_daylight_curtains_closed.png');
  await page.close();

  // 5. Narrow Desktop 950x1080
  const narrow = await browser.newPage({ viewport: { width: 950, height: 1080 }, deviceScaleFactor: 2 });
  await narrow.goto(baseUrl, { waitUntil: 'networkidle' });
  await narrow.waitForTimeout(900);
  await save(narrow, '05_narrow_desktop_950.png');
  await narrow.close();

  // 6. Mobile 390x844
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await mobile.goto(baseUrl, { waitUntil: 'networkidle' });
  await mobile.waitForTimeout(900);
  await save(mobile, '06_mobile_390.png');
  await mobile.close();

  console.log(JSON.stringify({ ok: true, outDir, shots }));
} finally {
  await browser.close();
  server.close();
}
