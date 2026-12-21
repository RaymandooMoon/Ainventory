import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { compareWithBaseline, countErrorsByFile } from '../../scripts/check-js-types.mjs';

describe('JS type checking step 1 (ratchet)', () => {
  it('counts tsc errors per file', () => {
    const out = [
      "src/a.jsx(1,2): error TS2339: Property 'x' does not exist on type '{}'.",
      'src/a.jsx(3,4): error TS2554: Expected 1 arguments, but got 2.',
      "server/b.js(9,1): error TS2304: Cannot find name 'y'.",
      'Found 3 errors.',
    ].join('\n');
    assert.deepEqual(countErrorsByFile(out), { 'src/a.jsx': 2, 'server/b.js': 1 });
  });

  it('fails only when a file gains errors and reports files that got better', () => {
    const res = compareWithBaseline({ 'src/a.jsx': 3, 'src/c.js': 1 }, { 'src/a.jsx': 2, 'server/b.js': 4 });
    assert.equal(res.ok, false);
    assert.deepEqual(
      res.regressions.map((r) => r.file),
      ['src/a.jsx', 'src/c.js']
    );
    assert.deepEqual(res.improvements, [{ file: 'server/b.js', count: 0, allowed: 4 }]);
    assert.equal(compareWithBaseline({ 'src/a.jsx': 1 }, { 'src/a.jsx': 2 }).ok, true);
  });

  it('runs in CI and in verify, with checkJs on and the fixed files kept clean', () => {
    const cfg = JSON.parse(fs.readFileSync('tsconfig.checkjs.json', 'utf8'));
    assert.equal(cfg.compilerOptions.checkJs, true);
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    assert.match(pkg.scripts.verify, /typecheck:js/);
    assert.match(fs.readFileSync('.github/workflows/ci-verify-ftl.yml', 'utf8'), /npm run typecheck:js/);
    const baseline = JSON.parse(fs.readFileSync('scripts/checkjs-baseline.json', 'utf8')).files;
    for (const file of ['src/shared/inbodyBodyType.js']) {
      assert.equal(baseline[file] ?? 0, 0, `${file} should stay free of JS type errors`);
    }
  });
});
