#!/usr/bin/env node
/**
 * Wave 2 ARO Visual QC for Spatial AI HQ OS (`UPM-OPS-06`):
 * Captures mobile (`393x852`, `717x841`, `852x393`) + desktop (`1440x900`)
 * screenshots of `/dev-slice/` and `/office-studio/` (default, zoomed-in,
 * pinch-zoomed, drawer open) into gitignored `test-results/aro-mobile-qc/`.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright';
import { createOfficePlatformRouter } from '../server/officePlatformRouter.js';

const repoRoot = path.resolve(import.meta.dirname, '..');
const distDir = path.join(repoRoot, 'dist-site');
const outIdx = process.argv.indexOf('--out-dir');
const outDir =
  outIdx >= 0 && process.argv[outIdx + 1]
    ? process.argv[outIdx + 1]
    : path.join(repoRoot, 'test-results', 'aro-mobile-qc');
fs.mkdirSync(outDir, { recursive: true });

const app = express();
app.use('/api/office-platform/v1', createOfficePlatformRouter({}));
app.use((req, res, next) => {
  if (req.url === '/office-studio' || req.url === '/office-studio/') req.url = '/office-studio/index.html';
  if (req.url === '/dev-slice' || req.url === '/dev-slice/') req.url = '/dev-slice/index.html';
  next();
});
app.use(express.static(distDir));
app.use(express.static(path.join(repoRoot, 'public')));

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const origin = `http://127.0.0.1:${port}`;

const chromeCandidates = [
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/opt/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
];
const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const shots = [];

async function capture(page, filename) {
  const fullPath = path.join(outDir, filename);
  await page.screenshot({ path: fullPath });
  shots.push(fullPath);
}

try {
  // --- 1. Mobile Portrait (393x852 iOS Notch) — /dev-slice/ ---
  const mobileCtx = await browser.newContext({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const mPage = await mobileCtx.newPage();

  await mPage.goto(`${origin}/dev-slice/`, { waitUntil: 'networkidle' });
  await mPage.waitForTimeout(900);
  await capture(mPage, '01_dev_slice_mobile_393_default.png');

  // Zoom in (~156% -> ~195%) using floating zoom pill
  await mPage.click('[data-testid="slice-zoom-in"]');
  await mPage.click('[data-testid="slice-zoom-in"]');
  await mPage.click('[data-testid="slice-zoom-in"]');
  await mPage.waitForTimeout(600);
  await capture(mPage, '02_dev_slice_mobile_393_zoomed.png');

  // Synthesize 2-finger pinch inward back toward ~100% + verify clean framing
  await mPage.evaluate(() => {
    const el = document.querySelector('[data-testid="slice-canvas"]');
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width * 0.5;
    const cy = r.top + r.height * 0.5;
    const emit = (type, id, x, y, primary) => {
      el.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
          isPrimary: primary,
          bubbles: true,
          cancelable: true,
        })
      );
    };
    emit('pointerdown', 11, cx - 100, cy, true);
    emit('pointerdown', 12, cx + 100, cy, false);
    emit('pointermove', 11, cx - 50, cy, true);
    emit('pointermove', 12, cx + 50, cy, false);
    emit('pointerup', 12, cx + 50, cy, false);
    emit('pointerup', 11, cx - 50, cy, true);
  });
  await mPage.waitForTimeout(500);
  await capture(mPage, '03_dev_slice_mobile_393_after_pinch.png');

  // Open mobile bottom-sheet Integrations Drawer + trigger MCP approval
  await mPage.click('[data-testid="slice-zoom-reset"]');
  await mPage.click('[data-testid="slice-toggle-integrations"]');
  await mPage.waitForTimeout(450);
  await capture(mPage, '04_dev_slice_mobile_393_drawer.png');

  // --- 2. Mobile Portrait (393x852) — /office-studio/ ---
  await mPage.goto(`${origin}/office-studio/`, { waitUntil: 'networkidle' });
  await mPage.waitForTimeout(900);
  await capture(mPage, '05_office_studio_mobile_393_default.png');

  await mPage.click('[data-testid="studio-layer-agents"]');
  await mPage.click('[data-testid="studio-zoom-in"]');
  await mPage.click('[data-testid="studio-zoom-in"]');
  await mPage.waitForTimeout(600);
  await capture(mPage, '06_office_studio_mobile_393_zoomed.png');
  await mobileCtx.close();

  // --- 3. Android Foldable (717x841) — /dev-slice/ & /office-studio/ ---
  const foldCtx = await browser.newContext({
    viewport: { width: 717, height: 841 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const fPage = await foldCtx.newPage();
  await fPage.goto(`${origin}/dev-slice/`, { waitUntil: 'networkidle' });
  await fPage.waitForTimeout(800);
  await capture(fPage, '07_dev_slice_foldable_717.png');

  await fPage.goto(`${origin}/office-studio/`, { waitUntil: 'networkidle' });
  await fPage.waitForTimeout(800);
  await capture(fPage, '08_office_studio_foldable_717.png');
  await foldCtx.close();

  // --- 4. Landscape Phone (852x393) — /dev-slice/ ---
  const landCtx = await browser.newContext({
    viewport: { width: 852, height: 393 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const lPage = await landCtx.newPage();
  await lPage.goto(`${origin}/dev-slice/`, { waitUntil: 'networkidle' });
  await lPage.waitForTimeout(800);
  await capture(lPage, '09_dev_slice_landscape_852x393.png');
  await landCtx.close();

  // --- 5. Desktop Regression (1440x900) — /dev-slice/ & /office-studio/ ---
  const dPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await dPage.goto(`${origin}/office-studio/`, { waitUntil: 'networkidle' });
  await dPage.waitForTimeout(900);
  await capture(dPage, '10_office_studio_desktop_1440.png');

  await dPage.goto(`${origin}/dev-slice/`, { waitUntil: 'networkidle' });
  await dPage.waitForTimeout(900);
  // Open Wave 2 sandbox panel before triggering live MCP approval test
  await dPage.click('[data-testid="slice-mode-toggle"]');
  await dPage.click('[data-testid="slice-event-mcp-approval"]');
  await dPage.click('[data-testid="slice-toggle-logs"]');
  await dPage.waitForTimeout(700);
  await capture(dPage, '11_dev_slice_desktop_1440.png');
  await dPage.close();

  console.log(JSON.stringify({ ok: true, outDir, count: shots.length, shots }));
} finally {
  await browser.close();
  server.close();
}
