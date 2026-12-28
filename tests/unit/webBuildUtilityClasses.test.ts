import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { build, type Rollup } from 'vite';

const repoRoot = path.resolve(import.meta.dirname, '../..');

test('a build that starts from site/ keeps the utility classes used in src/', async () => {
  const result = (await build({
    root: path.join(repoRoot, 'site'),
    configFile: false,
    logLevel: 'silent',
    plugins: [tailwindcss()],
    build: { write: false, rollupOptions: { input: path.join(repoRoot, 'src/index.css') } },
  })) as Rollup.RollupOutput;
  const css = result.output
    .map((file) => (file.type === 'asset' && file.fileName.endsWith('.css') ? String(file.source) : ''))
    .join('\n');
  // Used by SmartLaundryBasketModal and ItemDetailSheet, and by no page under site/.
  for (const name of ['.min-h-\\[44px\\]', '.rounded-2xl', '.space-y-3', '.max-h-\\[260px\\]']) {
    assert.ok(css.includes(name), `${name} is missing from the web build`);
  }
});
