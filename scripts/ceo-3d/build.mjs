// Builds the two three.js scripts of the résumé page into site/public/ceo/js with one shared copy of three.
// Run after changing site-background.ts, src/shared/logo3d or the homepage background: node scripts/ceo-3d/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { rolldown } from 'rolldown';
import { classicThreadBall } from './thread-ball.mjs';

const here = import.meta.dirname;
const js = path.join(here, '../../site/public/ceo/js');
const bundle = await rolldown({
  input: {
    'site-background': path.join(here, 'site-background.ts'),
    logo3d: path.join(here, '../../src/shared/logo3d/logo3d.js'),
  },
  platform: 'browser',
  preserveEntrySignatures: 'allow-extension',
});
const { output } = await bundle.write({
  dir: js,
  format: 'esm',
  minify: true,
  entryFileNames: '[name].js',
  chunkFileNames: 'three-shared.js',
  comments: { legal: true },
  codeSplitting: { groups: [{ name: 'three-shared', test: /node_modules[\\/]three[\\/]/ }] },
});
writeFileSync(path.join(js, 'thread-ball.js'), classicThreadBall(readFileSync(path.join(here, '../../src/shared/threadBall.js'), 'utf8')));
for (const file of output) console.log(file.fileName, Math.round(file.code.length / 1024), 'KB');
