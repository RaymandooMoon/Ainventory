import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import tailwindcss from '@tailwindcss/vite';
import { build, type Plugin, type Rollup } from 'vite';
import { appStyleCheck, classNamesInCss } from '../../scripts/viteAppStyleCheck.mjs';

const repoRoot = path.resolve(import.meta.dirname, '../..');

async function runGenerateBundle(plugin: Plugin, bundle: Rollup.OutputBundle): Promise<string[]> {
  const hook = plugin.generateBundle;
  if (!hook || typeof hook !== 'object' || !('handler' in hook)) {
    assert.fail('expected generateBundle object hook');
  }
  assert.equal(hook.order, 'post');
  const errors: string[] = [];
  const ctx = {
    error(err: string | { message: string }): never {
      const message = typeof err === 'string' ? err : err.message;
      errors.push(message);
      throw new Error(message);
    },
  };
  try {
    await hook.handler.call(
      ctx as unknown as Rollup.PluginContext,
      {} as Rollup.NormalizedOutputOptions,
      bundle,
      false
    );
  } catch {
    // Rollup stops on the first this.error call.
  }
  return errors;
}

function makeFakeBundle(cssByFile: Record<string, string | Uint8Array>, extra?: Record<string, unknown>): Rollup.OutputBundle {
  const bundle: Record<string, unknown> = {
    'assets/appFull.js': {
      type: 'chunk',
      isEntry: true,
      name: 'appFull',
      fileName: 'assets/appFull.js',
      imports: ['assets/shared.js', 'assets/removed-static-css.js'],
      dynamicImports: ['assets/lazy.js', 'assets/removed-dynamic-css.js'],
      viteMetadata: { importedCss: new Set(['assets/appFull.css']) },
    },
    'assets/shared.js': {
      type: 'chunk',
      isEntry: false,
      name: 'shared',
      fileName: 'assets/shared.js',
      imports: [],
      dynamicImports: [],
      viteMetadata: { importedCss: new Set(['assets/shared.css']) },
    },
    'assets/lazy.js': {
      type: 'chunk',
      isEntry: false,
      name: 'lazy',
      fileName: 'assets/lazy.js',
      imports: ['assets/shared.js'],
      dynamicImports: [],
      viteMetadata: { importedCss: new Set(['assets/lazy.css']) },
    },
    ...extra,
  };
  for (const [fileName, source] of Object.entries(cssByFile)) {
    bundle[fileName] = { type: 'asset', fileName, source };
  }
  return bundle as unknown as Rollup.OutputBundle;
}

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
  // The button reset must stay in a layer below the utilities, or bg-*, text-* and border-* do nothing on buttons.
  const base = css.indexOf('@layer base{');
  const utilities = css.indexOf('@layer utilities{');
  const reset = css.search(/\bbutton\{[^}]*background:/);
  assert.ok(base >= 0 && reset > base && reset < utilities, 'button reset left the base layer');
});

test('classNamesInCss unescapes selectors and ignores values, comments, strings and urls', () => {
  const css = `
    /* .in-comment { color: red; } */
    .min-h-\\[44px\\] { min-height: 44px; content: ".in-string"; }
    .sm\\:w-1\\/2 { width: 50%; background: url("https://example.test/a.b.png"); }
    .w-\\[50\\%\\], .gap-0\\.5 { padding: .5rem; transition: opacity 0.5s; }
    .\\32 xl\\:text-lg { font-size: 1.125rem; }
    .before\\:content-\\[\\'\\.\\'\\]::before { content: '.'; }
    [data-x=".in-attr"]:is(.a,.b) { margin: 0.25rem; }
    @media (min-width: 64rem) and (min-resolution: 1.5dppx) {
      .lg\\:flex { display: flex; }
    }
    @keyframes pulse {
      0% { opacity: 0.5; }
      50.5% { opacity: .8; }
      100% { opacity: 1; }
    }
    .card {
      color: inherit;
      &:where(.dark, .dark *) {
        background: #000;
      }
    }
  `;
  assert.deepEqual(
    classNamesInCss(css),
    new Set([
      'min-h-[44px]',
      'sm:w-1/2',
      'w-[50%]',
      'gap-0.5',
      '2xl:text-lg',
      "before:content-['.']",
      'a',
      'b',
      'lg:flex',
      'card',
      'dark',
    ])
  );
  assert.deepEqual(classNamesInCss('div { transition: opacity 0.5s; margin: .5rem; }'), new Set());
  assert.deepEqual(classNamesInCss('.5rem { color: red; } 0.5s { color: blue; }'), new Set());
});

test('appStyleCheck passes when imported CSS covers every expected class', async () => {
  const plugin = appStyleCheck({
    repoRoot,
    entries: ['appFull'],
    expected: new Set(['flex', 'rounded-2xl', 'min-h-[44px]']),
  });
  assert.equal(plugin.apply, 'build');
  assert.equal(plugin.enforce, 'post');

  const bundle = makeFakeBundle({
    'assets/appFull.css': '.flex { display: flex; }',
    'assets/shared.css': Buffer.from('.rounded-2xl { border-radius: 1rem; }'),
    'assets/lazy.css': '.min-h-\\[44px\\] { min-height: 44px; }',
  });
  const errors = await runGenerateBundle(plugin, bundle);
  assert.deepEqual(errors, []);
});

test('appStyleCheck errors when an entry misses an expected class, entry chunk or CSS asset', async () => {
  const expected = new Set(['flex', 'rounded-2xl', 'min-h-[44px]']);
  const missingClassPlugin = appStyleCheck({ repoRoot, entries: ['appFull'], expected });
  const missingClassErrors = await runGenerateBundle(
    missingClassPlugin,
    makeFakeBundle({
      'assets/appFull.css': '.flex { display: flex; }',
      'assets/shared.css': '.rounded-2xl { border-radius: 1rem; }',
      'assets/lazy.css': '',
    })
  );
  assert.equal(missingClassErrors.length, 1);
  assert.match(missingClassErrors[0], /appFull/);
  assert.match(missingClassErrors[0], /\b1\b/);
  assert.match(missingClassErrors[0], /min-h-\[44px\]/);

  const missingEntryErrors = await runGenerateBundle(
    appStyleCheck({ repoRoot, entries: ['app'], expected }),
    makeFakeBundle({
      'assets/appFull.css': '.flex {}',
      'assets/shared.css': '.rounded-2xl {}',
      'assets/lazy.css': '.min-h-\\[44px\\] {}',
    })
  );
  assert.equal(missingEntryErrors.length, 1);
  assert.match(missingEntryErrors[0], /app/);

  const missingAssetErrors = await runGenerateBundle(
    missingClassPlugin,
    makeFakeBundle({
      'assets/appFull.css': '.flex {}',
      'assets/shared.css': '.rounded-2xl {}',
    })
  );
  assert.equal(missingAssetErrors.length, 1);
  assert.match(missingAssetErrors[0], /assets\/lazy\.css/);
});
