#!/usr/bin/env node
/**
 * Visual QC for Spatial AI HQ Platform MVP:
 * 1. /office-studio/ — Visual Pin & Walkmask Delivery Editor + Live A* Path Test
 * 2. /dev-slice/ — Live Universal Bridge MCP Approval Card & 1-Click Approve flow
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
const outDir = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : path.join(repoRoot, 'tmp-platform-qc');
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

  // 1. Office Studio Editor — Walkmask + Agent Pins
  await page.goto(`${origin}/office-studio/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  const f1 = path.join(outDir, '01_office_studio_walkmask.png');
  await page.screenshot({ path: f1 });
  shots.push(f1);

  // Switch to Agent Pins view
  await page.click('[data-testid="studio-layer-agents"]');
  await page.waitForTimeout(450);
  const f2 = path.join(outDir, '02_office_studio_agent_pins.png');
  await page.screenshot({ path: f2 });
  shots.push(f2);

  // 2. Live /dev-slice connected to real /api/office-platform/v1 SSE & MCP Server!
  await page.goto(`${origin}/dev-slice/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  // Trigger real HTTP POST /api/office-platform/v1/tenants/invtry-hq/mcp!
  await page.click('[data-testid="slice-event-mcp-approval"]');
  await page.click('[data-testid="slice-toggle-logs"]');
  await page.waitForTimeout(900);
  const f3 = path.join(outDir, '03_slice_live_mcp_approval.png');
  await page.screenshot({ path: f3 });
  shots.push(f3);

  console.log(JSON.stringify({ ok: true, outDir, shots }));
} finally {
  await browser.close();
  server.close();
}
