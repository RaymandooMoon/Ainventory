/**
 * Bakes src/site/snow/stills/: the live 3D snowman, standing still, as pictures.
 * Run after a change to its shape, light or colors:
 *   npx vite --config vite.site.config.ts --port 5199
 *   node scripts/snowman-stills/bake.mjs http://localhost:5199
 * GROW must match the cells of GROW_STEPS in snowScene.js; the sizes it prints
 * go there too.
 */
import fs from 'node:fs';
import { chromium } from '@playwright/test';

const GROW = [0.2, 0.45, 0.7, 1, 1.3, 1.6, 2, 2.25, 2.5, 2.75];
const out = new URL('../../src/site/snow/stills/', import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
await page.goto(`${process.argv[2]}/scripts/snowman-stills/bake.html`);
await page.waitForFunction('window.ready');

// Written at the end: the dev server reloads the page when a source file changes.
const files = new Map();
for (const theme of ['dark', 'light']) {
  const sheets = {
    '': [[3, 'body'], [3, 'left'], [3, 'right']],
    '-grow': GROW.map(growth => [growth, 'body']),
  };
  for (const [name, cells] of Object.entries(sheets)) {
    const { url, sizes } = await page.evaluate(([t, list]) => window.sheet(t, list), [theme, cells]);
    files.set(`snowman-${theme}${name}.webp`, Buffer.from(url.split(',')[1], 'base64'));
    console.log(theme, name || 'adult', JSON.stringify(sizes));
  }
}
await browser.close();
for (const [name, data] of files) fs.writeFileSync(new URL(name, out), data);
