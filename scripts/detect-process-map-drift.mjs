#!/usr/bin/env node
/**
 * scripts/detect-process-map-drift.mjs
 * ---------------------------------------------------------------------------
 * Fast (<0.2s) deterministic 2-tier signal detector for User Process Map updates.
 * Prevents unnecessary subagent invocations (~90% cost/latency reduction) by
 * flagging `UPM_UPDATE_REQUIRED` ONLY when git diff introduces genuine new
 * user-facing process signals without updating `src/contracts/userProcessMap.ts`:
 *   1. New View / Modal / Sheet / Wizard / Overlay component under `src/components/`
 *   2. New app route/tab entry in `src/App.jsx` or `src/utils/appRouter.ts`
 *   3. New Express endpoint (`router.get|post|put|patch|delete`) in `server/*.js`
 *   4. New permission entry in `src/utils/accessControl.ts`
 *   5. New product telemetry event in `src/utils/productTelemetry.ts`
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const UPM_CONTRACT_PATH = 'src/contracts/userProcessMap.ts';

const NEW_UI_SURFACE_RE =
  /^src\/components\/.*(?:View|Modal|Sheet|Wizard|Overlay)\.(jsx|tsx)$/;

/**
 * @param {{
 *   addedFiles?: string[],
 *   modifiedFiles?: string[],
 *   addedLinesByFile?: Record<string, string[]>,
 * }} [diff]
 */
export function analyzeDiffForProcessSignals({
  addedFiles = [],
  modifiedFiles = [],
  addedLinesByFile = {},
} = {}) {
  const signals = [];
  const allTouched = new Set([...addedFiles, ...modifiedFiles]);
  const upmTouched = allTouched.has(UPM_CONTRACT_PATH);

  // Signal 1: New UI View/Modal/Sheet/Wizard/Overlay file
  for (const file of addedFiles) {
    if (NEW_UI_SURFACE_RE.test(file)) {
      signals.push({
        kind: 'new_ui_surface',
        file,
        detail: `신규 사용자 화면/시트 컴포넌트 추가: ${file}`,
      });
    }
  }

  for (const [file, lines] of Object.entries(addedLinesByFile)) {
    const added = Array.isArray(lines) ? lines : [];

    // Signal 2: New app route or bottom tab
    if (file === 'src/App.jsx' || file === 'src/utils/appRouter.ts') {
      for (const line of added) {
        if (/(?:activeTab\s*===\s*['"][a-z0-9_-]+['"]|path:\s*['"]\/[a-z0-9_/-]+['"])/i.test(line)) {
          signals.push({
            kind: 'new_route_or_tab',
            file,
            detail: `라우트/탭 변경 감지: ${line.trim().slice(0, 90)}`,
          });
          break;
        }
      }
    }

    // Signal 3: New Express API route
    if (/^server\/[A-Za-z0-9_/-]+\.js$/.test(file) && !file.includes('.test.')) {
      for (const line of added) {
        const m = line.match(/router\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/i);
        if (m) {
          signals.push({
            kind: 'new_api_endpoint',
            file,
            detail: `신규 API 엔드포인트: ${m[1].toUpperCase()} /api${m[2]}`,
          });
        }
      }
    }

    // Signal 4: New RBAC menu/button permission
    if (file === 'src/utils/accessControl.ts') {
      for (const line of added) {
        const m = line.match(/code:\s*['"]((?:menu|btn):[^'"]+)['"]/);
        if (m) {
          signals.push({
            kind: 'new_permission',
            file,
            detail: `신규 메뉴/버튼 권한: ${m[1]}`,
          });
        }
      }
    }

    // Signal 5: New product telemetry funnel event
    if (file === 'src/utils/productTelemetry.ts') {
      for (const line of added) {
        const m = line.match(/^\s*\|\s*['"]([a-z0-9_]+)['"]/);
        if (m) {
          signals.push({
            kind: 'new_telemetry_event',
            file,
            detail: `신규 퍼널 이벤트: ${m[1]}`,
          });
        }
      }
    }
  }

  return {
    signals,
    upmTouched,
    updateRequired: signals.length > 0 && !upmTouched,
  };
}

function collectGitDiffData({ stagedOnly = true, baseRef = '' } = {}) {
  const rangeArgs = baseRef ? [`${baseRef}...HEAD`] : stagedOnly ? ['--cached'] : ['HEAD'];
  const statusRes = spawnSync('git', ['diff', '--name-status', ...rangeArgs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const addedFiles = [];
  const modifiedFiles = [];
  for (const raw of (statusRes.stdout || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const [status, ...rest] = line.split(/\s+/);
    const file = rest[rest.length - 1];
    if (!file) continue;
    if (status.startsWith('A')) addedFiles.push(file);
    else if (status.startsWith('M') || status.startsWith('R')) modifiedFiles.push(file);
  }

  const watchFiles = [...addedFiles, ...modifiedFiles].filter(
    (f) =>
      f === 'src/App.jsx' ||
      f === 'src/utils/appRouter.ts' ||
      f === 'src/utils/accessControl.ts' ||
      f === 'src/utils/productTelemetry.ts' ||
      /^server\/[A-Za-z0-9_/-]+\.js$/.test(f)
  );

  const addedLinesByFile = {};
  if (watchFiles.length > 0) {
    const diffRes = spawnSync('git', ['diff', '-U0', ...rangeArgs, '--', ...watchFiles], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    let currentFile = '';
    for (const line of (diffRes.stdout || '').split('\n')) {
      if (line.startsWith('+++ b/')) {
        currentFile = line.slice(6).trim();
        if (!addedLinesByFile[currentFile]) addedLinesByFile[currentFile] = [];
      } else if (currentFile && line.startsWith('+') && !line.startsWith('+++')) {
        addedLinesByFile[currentFile].push(line.slice(1));
      }
    }
  }

  return { addedFiles, modifiedFiles, addedLinesByFile };
}

function main() {
  const argv = process.argv.slice(2);
  const strict = argv.includes('--strict');
  const baseIdx = argv.indexOf('--base');
  const baseRef = baseIdx >= 0 ? String(argv[baseIdx + 1] || '') : '';
  const stagedOnly = !baseRef;

  const diffData = collectGitDiffData({ stagedOnly, baseRef });
  const analysis = analyzeDiffForProcessSignals(diffData);

  if (!analysis.updateRequired) {
    if (analysis.signals.length > 0 && analysis.upmTouched) {
      console.log(
        `[upm:drift] OK — ${analysis.signals.length} process signal(s) detected and userProcessMap.ts was updated.`
      );
    } else {
      console.log('[upm:drift] OK — no new user process signals detected (0 subagent calls needed).');
    }
    return;
  }

  console.warn(
    `[upm:drift] UPM_UPDATE_REQUIRED — ${analysis.signals.length} new user-process signal(s) detected without updating ${UPM_CONTRACT_PATH}:`
  );
  for (const s of analysis.signals.slice(0, 10)) {
    console.warn(`  - [${s.kind}] ${s.detail}`);
  }
  console.warn(
    '  -> Invoke subagent `process-map-curator` to update src/contracts/userProcessMap.ts + run `npm run upm:sync`, then have QC `pr-test-analyzer` verify Entry/Exit coverage.'
  );

  if (strict) {
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main();
}
