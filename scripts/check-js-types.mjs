#!/usr/bin/env node
/**
 * scripts/check-js-types.mjs — JS type checking, step 1 (ratchet).
 *
 * Type-checks every .js/.jsx file under src/ and server/ with `tsconfig.checkjs.json`
 * (checkJs on, strict options off so annotation gaps are not reported, only real
 * mismatches such as undefined names, wrong argument counts and missing properties).
 *
 * The existing errors are frozen per file in `scripts/checkjs-baseline.json`.
 * The check fails when a file gains errors or a new file has any, so the count can
 * only go down. After fixing errors, run `npm run typecheck:js -- --update` to lower
 * the baseline. Raising it needs a reviewer to accept the new count on purpose.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE_PATH = path.join(ROOT, 'scripts', 'checkjs-baseline.json');
const ERROR_LINE = /^(?<file>[^\s(][^(]*)\(\d+,\d+\): error (?<code>TS\d+):/;

/**
 * @param {string} output tsc --pretty false output
 * @returns {Record<string, number>} error count per file
 */
export function countErrorsByFile(output) {
  /** @type {Record<string, number>} */
  const counts = {};
  for (const line of String(output || '').split(/\r?\n/)) {
    const m = ERROR_LINE.exec(line.trim());
    if (!m?.groups) continue;
    const file = m.groups.file.replace(/\\/g, '/');
    counts[file] = (counts[file] || 0) + 1;
  }
  return counts;
}

/**
 * @param {Record<string, number>} current
 * @param {Record<string, number>} baseline
 */
export function compareWithBaseline(current, baseline) {
  const regressions = [];
  const improvements = [];
  for (const [file, count] of Object.entries(current)) {
    const allowed = baseline[file] || 0;
    if (count > allowed) regressions.push({ file, count, allowed });
    else if (count < allowed) improvements.push({ file, count, allowed });
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    if (!(file in current) && allowed > 0) improvements.push({ file, count: 0, allowed });
  }
  const total = Object.values(current).reduce((a, b) => a + b, 0);
  const baselineTotal = Object.values(baseline).reduce((a, b) => a + b, 0);
  return { ok: regressions.length === 0, regressions, improvements, total, baselineTotal };
}

function sortObject(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
}

function runTsc() {
  const tscBin = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  const res = spawnSync(process.execPath, [tscBin, '--noEmit', '--pretty', 'false', '-p', 'tsconfig.checkjs.json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  const output = `${res.stdout || ''}${res.stderr || ''}`;
  if (res.status !== 0 && Object.keys(countErrorsByFile(output)).length === 0) {
    // tsc failed for a reason other than type errors (bad config, crash).
    throw new Error(`tsc exited with ${res.status} without type errors:\n${output.slice(0, 2000)}`);
  }
  return output;
}

function main() {
  const update = process.argv.includes('--update');
  const current = countErrorsByFile(runTsc());
  const baseline = fs.existsSync(BASELINE_PATH)
    ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')).files || {}
    : {};

  if (update) {
    fs.writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify({ note: 'Frozen JS type errors per file. Lower with `npm run typecheck:js -- --update`; never raise to pass CI.', files: sortObject(current) }, null, 2)}\n`
    );
    const total = Object.values(current).reduce((a, b) => a + b, 0);
    console.log(`[typecheck:js] baseline written: ${total} errors in ${Object.keys(current).length} files`);
    return;
  }

  const result = compareWithBaseline(current, baseline);
  for (const r of result.regressions) {
    console.error(`[typecheck:js] ${r.file}: ${r.count} errors (baseline ${r.allowed})`);
  }
  if (!result.ok) {
    console.error(
      `[typecheck:js] FAIL: new JS type errors. Run \`npx tsc --noEmit -p tsconfig.checkjs.json\` to see them and fix them.`
    );
    process.exit(1);
  }
  const lowered = result.improvements.length
    ? ` (${result.improvements.length} files below baseline: run \`npm run typecheck:js -- --update\`)`
    : '';
  console.log(`[typecheck:js] OK: ${result.total} errors, baseline ${result.baselineTotal}${lowered}`);
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCliEntry) main();
