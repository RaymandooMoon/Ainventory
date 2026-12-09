#!/usr/bin/env node
/**
 * ARO Ironclad Visual QC Capture for /dev-compare (Prototype ① Tilemap vs Prototype ② Three.js 3D)
 * Captures Full View + 260% Zoom Boardroom + 260% Zoom Doors + 260% Zoom Desks + Daylight White!
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const repoRoot = path.resolve(import.meta.dirname, '..');
const distDir = path.join(repoRoot, 'dist-site');
const outIdx = process.argv.indexOf('--out-dir');
const outDir = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : path.join(repoRoot, 'tmp-compare-qc');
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
  let rel = urlPath === '/dev-compare' || urlPath === '/dev-compare/' ? '/dev-compare/index.html' : urlPath;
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
const baseUrl = `http://127.0.0.1:${port}/dev-compare/`;

const chromeCandidates = [
  '/usr/bin/google-chrome',
  '/opt/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
];
const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});

const shots = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1800);

  const capture = async (name) => {
    const file = path.join(outDir, name);
    await page.screenshot({ path: file });
    shots.push(file);
  };

  await capture('01_split_full_noir.png');

  await page.click('[data-testid="preset-BOARDROOM"]');
  await page.waitForTimeout(800);
  await capture('02_split_boardroom_260.png');

  await page.click('[data-testid="preset-DOORS"]');
  await page.waitForTimeout(800);
  await capture('03_split_doors_260.png');

  await page.click('[data-testid="preset-DESKS"]');
  await page.waitForTimeout(800);
  await capture('04_split_desks_260.png');

  await page.click('[data-testid="preset-ALL"]');
  await page.click('[data-testid="toggle-noir"]');
  await page.waitForTimeout(800);
  await capture('05_split_full_daylight.png');

  console.log(JSON.stringify({ ok: true, outDir, shots }));
} finally {
  await browser.close();
  server.close();
}
