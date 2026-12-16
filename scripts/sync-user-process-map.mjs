#!/usr/bin/env node
/**
 * scripts/sync-user-process-map.mjs
 * ---------------------------------------------------------------------------
 * Deterministic 80% Engine for iNVTRY's Executable User Process Map (UPM).
 *
 * Usage:
 *   node --experimental-strip-types scripts/sync-user-process-map.mjs           # sync docs/USER_PROCESS_MAP.md + docs/user-process-map.html
 *   node --experimental-strip-types scripts/sync-user-process-map.mjs --check   # verify zero drift, real files, real DOM selectors & implanted UPM-IDs
 *   node --experimental-strip-types scripts/sync-user-process-map.mjs --affected-grep [--base HEAD~1]
 *   node --experimental-strip-types scripts/sync-user-process-map.mjs --json
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  USER_PROCESS_DOMAINS,
  USER_PROCESS_MAP,
  findAffectedJourneyIds,
  summarizeUserProcessCoverage,
} from '../src/contracts/userProcessMap.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const OUT_MD_PATH = path.join(REPO_ROOT, 'docs', 'USER_PROCESS_MAP.md');
const OUT_HTML_PATH = path.join(REPO_ROOT, 'docs', 'user-process-map.html');
const OUT_SUMMARY_JSON_PATH = path.join(REPO_ROOT, 'docs', 'user-process-map.summary.json');

function extractDataAttrName(selector) {
  if (!selector) return null;
  const m = String(selector).match(/\[(data-[a-z0-9-]+)(?:=|\])/i);
  return m ? m[1] : null;
}

function collectSourceTextCache(rootDir) {
  const chunks = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name === 'dist') continue;
        walk(full);
      } else if (/\.(jsx|tsx|js|ts)$/.test(ent.name)) {
        if (ent.name === 'userProcessMap.ts') continue;
        chunks.push(fs.readFileSync(full, 'utf8'));
      }
    }
  };
  walk(path.join(rootDir, 'src'));
  return chunks.join('\n');
}

export function renderUserProcessMapMarkdown(
  journeys = USER_PROCESS_MAP,
  domains = USER_PROCESS_DOMAINS
) {
  const summary = summarizeUserProcessCoverage(journeys);
  const lines = [];
  lines.push('# iNVTRY 실행형 유저 프로세스 맵 (User Process Map)');
  lines.push('');
  lines.push(
    '> **자동 생성 정본 문서** — 원본은 [`src/contracts/userProcessMap.ts`](../src/contracts/userProcessMap.ts) 입니다. 직접 편집하지 말고 `npm run upm:sync`로 갱신하세요.'
  );
  lines.push(
    '> **인터랙티브 시각화 뷰어**: [`docs/user-process-map.html`](./user-process-map.html) · **검증 명령**: `npm run upm:check` · **영향 E2E 타깃**: `npm run upm:affected`'
  );
  lines.push('');
  lines.push('## 1. 실시간 커버리지 요약');
  lines.push('');
  lines.push('| 지표 | 현황 | 비고 |');
  lines.push('| :--- | :---: | :--- |');
  lines.push(`| **전체 유저 여정** | **${summary.total}개** | ${domains.length}개 서비스 도메인 |`);
  lines.push(
    `| **Playwright 브라우저 E2E 커버리지** | **${summary.e2eCovered} / ${summary.total} (${summary.e2ePct}%)** | P0 핵심 여정 ${summary.p0E2eCovered}/${summary.p0Total} E2E 완료 |`
  );
  lines.push(
    `| **API · 단위 테스트 커버리지** | **${summary.apiOrUnitCovered} / ${summary.total} (${Math.round((summary.apiOrUnitCovered / Math.max(1, summary.total)) * 100)}%)** | 전 도메인 계약 검증 |`
  );
  lines.push(
    `| **E2E 추가 보강 후보** | **${summary.uncoveredE2eIds.length}개** | ${summary.uncoveredE2eIds.length > 0 ? summary.uncoveredE2eIds.map((id) => `\`${id}\``).join(', ') : '없음 (100%)'} |`
  );
  lines.push('');
  lines.push('## 2. 전체 서비스 유저 프로세스 다이어그램');
  lines.push('');
  lines.push('```mermaid');
  lines.push('flowchart TD');
  lines.push('    START(["서비스 진입 (ainvtry.com / iOS · Android)"])');
  lines.push('    HUB{"메인 4탭 허브 (Outfits · Closet · Calendar · Stats)"}');
  for (const d of domains) {
    const list = journeys.filter((j) => j.domain === d.key);
    lines.push(`    subgraph DOM_${d.code}["${d.code}. ${d.labelKo} (${list.length}개)"]`);
    for (const j of list) {
      const tag = j.coverage.e2e.length > 0 ? 'E2E' : 'API';
      const nodeId = j.id.replace(/[^A-Za-z0-9_]/g, '_');
      lines.push(`        ${nodeId}["${j.id} [${tag}] ${j.titleKo.replace(/"/g, "'")}"]`);
    }
    lines.push('    end');
  }
  lines.push('    START --> DOM_A');
  lines.push('    DOM_A --> HUB');
  lines.push('    HUB --> DOM_B');
  lines.push('    HUB --> DOM_C');
  lines.push('    HUB --> DOM_D');
  lines.push('    HUB --> DOM_E');
  lines.push('    DOM_B --> DOM_F');
  lines.push('    DOM_E --> DOM_C');
  lines.push('    HUB --> DOM_G');
  lines.push('    HUB --> DOM_H');
  lines.push('```');
  lines.push('');
  lines.push('## 3. 도메인별 시작점(Entry) · 끝점(Exit) · 테스트 임플란트 매트릭스');
  lines.push('');

  for (const d of domains) {
    const list = journeys.filter((j) => j.domain === d.key);
    const e2eCnt = list.filter((j) => j.coverage.e2e.length > 0).length;
    lines.push(`### ${d.code}. ${d.labelKo} (${e2eCnt}/${list.length} E2E)`);
    lines.push('');
    lines.push('| UPM-ID | 우선순위 | 여정 | 시작점 (Entry) | 끝점 (Exit) | 임플란트 테스트 |');
    lines.push('| :--- | :---: | :--- | :--- | :--- | :--- |');
    for (const j of list) {
      const entryDesc = `\`${j.entry.route}\`<br/>${j.entry.triggerLabelKo}${j.entry.selector ? `<br/>\`${j.entry.selector}\`` : ''}`;
      const exitDesc = `${j.exit.outcomeKo}${j.exit.selector ? `<br/>\`${j.exit.selector}\`` : ''}`;
      const e2eLinks =
        j.coverage.e2e.length > 0
          ? `**E2E**: ${j.coverage.e2e.map((f) => `\`${path.basename(f)}\``).join(', ')}`
          : '**E2E**: _미커버_';
      const backendLinks = [...j.coverage.api, ...j.coverage.unit]
        .slice(0, 2)
        .map((f) => `\`${path.basename(f)}\``)
        .join(', ');
      const testCell = backendLinks ? `${e2eLinks}<br/>API/Unit: ${backendLinks}` : e2eLinks;
      lines.push(`| \`${j.id}\` | **${j.priority}** | ${j.titleKo} | ${entryDesc} | ${exitDesc} | ${testCell} |`);
    }
    lines.push('');
  }

  lines.push('## 4. 자동 유지보수 · QC 거버넌스');
  lines.push('');
  lines.push('- **0.2초 사전 감지기**: `scripts/detect-process-map-drift.mjs`가 신규 화면·라우트·API·권한·이벤트 변경 시에만 업데이트 필요 경고를 발생시킵니다.');
  lines.push('- **전담 큐레이터 (Maker)**: `.agent/agents/process-map-curator.md`가 `git diff` 기반으로 `src/contracts/userProcessMap.ts` 갱신 및 `UPM-ID` 임플란트를 수행합니다.');
  lines.push('- **기존 QC 감사 (Checker)**: `.agent/agents/pr-test-analyzer.md` (Section 5: UPM QC Audit) 및 `.agent/agents/agent-evaluator.md`가 시작·끝점 실존성과 테스트 행동 검증 품질을 교차 검사합니다.');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

export function renderUserProcessMapHtml(
  journeys = USER_PROCESS_MAP,
  domains = USER_PROCESS_DOMAINS
) {
  const summary = summarizeUserProcessCoverage(journeys);
  const dataJson = JSON.stringify({ summary, domains, journeys }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>iNVTRY · Executable User Process Map</title>
  <style>
    :root {
      --bg: #f5f5f7;
      --surface: #ffffff;
      --ink: #1d1d1f;
      --muted: #6e6e73;
      --border: rgba(29, 29, 31, 0.1);
      --pill-bg: #1d1d1f;
      --pill-fg: #ffffff;
      --ok: #16a34a;
      --warn: #d97706;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #000000;
        --surface: #1c1c1e;
        --ink: #f5f5f7;
        --muted: #98989d;
        --border: rgba(245, 245, 247, 0.14);
        --pill-bg: #f5f5f7;
        --pill-fg: #111111;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 18px 56px;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Pretendard', sans-serif;
      word-break: keep-all;
    }
    .wrap { max-width: 1120px; margin: 0 auto; }
    .hero {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 22px;
      padding: 24px 26px;
      margin-bottom: 18px;
    }
    .eyebrow { font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); font-weight: 700; }
    h1 { margin: 8px 0 6px; font-size: 24px; letter-spacing: -0.02em; }
    .sub { margin: 0; font-size: 13.5px; color: var(--muted); line-height: 1.55; }
    .kpis {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 10px;
      margin-top: 18px;
    }
    .kpi {
      padding: 14px 16px;
      border-radius: 16px;
      background: var(--bg);
      border: 1px solid var(--border);
    }
    .kpi-label { font-size: 11.5px; color: var(--muted); font-weight: 600; }
    .kpi-val { font-size: 22px; font-weight: 750; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 16px 0 18px;
      align-items: center;
    }
    .pill {
      padding: 7px 13px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      font-size: 12.5px;
      font-weight: 640;
      cursor: pointer;
    }
    .pill.active { background: var(--pill-bg); color: var(--pill-fg); border-color: transparent; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
      gap: 12px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .card-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .id-tag { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; font-weight: 700; }
    .badge {
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      background: var(--pill-bg);
      color: var(--pill-fg);
    }
    .badge.missing { background: transparent; color: var(--warn); border: 1px solid var(--warn); }
    .card-title { font-size: 15px; font-weight: 720; margin: 0; }
    .flow-box {
      padding: 10px 12px;
      border-radius: 12px;
      background: var(--bg);
      font-size: 12.5px;
      line-height: 1.5;
    }
    .flow-label { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11.5px; }
    .cmd-btn {
      margin-top: auto;
      padding: 8px 11px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--ink);
      font-size: 11.5px;
      font-family: ui-monospace, SFMono-Regular, monospace;
      text-align: left;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <section class="hero">
      <div class="eyebrow">iNVTRY · Executable User Process Map</div>
      <h1>전체 서비스 유저 프로세스 맵 &amp; 테스트 시작·끝점 지도</h1>
      <p class="sub">단일 코드 정본(<code>src/contracts/userProcessMap.ts</code>)에서 자동 생성되었습니다. 각 카드의 명령을 클릭하면 해당 유저 여정 E2E만 즉시 타깃 실행할 수 있는 명령어가 복사됩니다.</p>
      <div class="kpis" id="kpis"></div>
    </section>
    <div class="controls" id="filters"></div>
    <section class="grid" id="grid"></section>
  </div>
  <script>
    const DATA = ${dataJson};
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    let activeDomain = 'all';
    let onlyUncovered = false;

    const kpiEl = document.getElementById('kpis');
    kpiEl.innerHTML = [
      ['전체 유저 여정', DATA.summary.total + '개'],
      ['Playwright E2E 커버', DATA.summary.e2eCovered + ' / ' + DATA.summary.total + ' (' + DATA.summary.e2ePct + '%)'],
      ['P0 핵심 E2E', DATA.summary.p0E2eCovered + ' / ' + DATA.summary.p0Total],
      ['API · Unit 커버', DATA.summary.apiOrUnitCovered + ' / ' + DATA.summary.total],
    ].map(([l, v]) => '<div class="kpi"><div class="kpi-label">' + esc(l) + '</div><div class="kpi-val">' + esc(v) + '</div></div>').join('');

    function renderFilters() {
      const el = document.getElementById('filters');
      const pills = [{ key: 'all', label: '전체 (' + DATA.summary.total + ')' }].concat(
        DATA.domains.map((d) => ({ key: d.key, label: d.code + '. ' + d.labelKo }))
      );
      el.innerHTML = pills.map((p) =>
        '<button type="button" class="pill ' + (activeDomain === p.key ? 'active' : '') + '" data-domain="' + esc(p.key) + '">' + esc(p.label) + '</button>'
      ).join('') +
        '<button type="button" class="pill ' + (onlyUncovered ? 'active' : '') + '" data-uncovered="1">E2E 미커버만 보기 (' + esc(DATA.summary.uncoveredE2eIds.length) + ')</button>';
      el.querySelectorAll('[data-domain]').forEach((btn) => {
        btn.onclick = () => { activeDomain = btn.getAttribute('data-domain'); renderFilters(); renderGrid(); };
      });
      el.querySelector('[data-uncovered]').onclick = () => {
        onlyUncovered = !onlyUncovered; renderFilters(); renderGrid();
      };
    }

    function renderGrid() {
      const el = document.getElementById('grid');
      const items = DATA.journeys.filter((j) => {
        if (activeDomain !== 'all' && j.domain !== activeDomain) return false;
        if (onlyUncovered && j.coverage.e2e.length > 0) return false;
        return true;
      });
      el.innerHTML = items.map((j) => {
        const hasE2e = j.coverage.e2e.length > 0;
        const cmd = 'npx playwright test --grep "' + j.id + '"';
        return '<article class="card">' +
          '<div class="card-top"><span class="id-tag">' + esc(j.id + ' · ' + j.priority) + '</span>' +
          '<span class="badge ' + (hasE2e ? '' : 'missing') + '">' + (hasE2e ? 'E2E 연결됨' : 'E2E 보강 필요') + '</span></div>' +
          '<h2 class="card-title">' + esc(j.titleKo) + '</h2>' +
          '<div class="flow-box"><div class="flow-label">START · 시작점</div><code>' + esc(j.entry.route) + '</code> — ' + esc(j.entry.triggerLabelKo) + (j.entry.selector ? '<br/><code>' + esc(j.entry.selector) + '</code>' : '') + '</div>' +
          '<div class="flow-box"><div class="flow-label">END · 끝점</div>' + esc(j.exit.outcomeKo) + (j.exit.selector ? '<br/><code>' + esc(j.exit.selector) + '</code>' : '') + '</div>' +
          '<button type="button" class="cmd-btn" data-copy="' + esc(cmd) + '">$ ' + esc(cmd) + '</button>' +
          '</article>';
      }).join('');
      el.querySelectorAll('[data-copy]').forEach((btn) => {
        btn.onclick = () => {
          const text = btn.getAttribute('data-copy');
          if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
          btn.textContent = '복사됨: ' + text;
          setTimeout(() => { btn.textContent = '$ ' + text; }, 1600);
        };
      });
    }
    renderFilters();
    renderGrid();
  </script>
</body>
</html>
`;
}

function collectServerApiRoutes(rootDir) {
  const routes = new Set();
  const serverDir = path.join(rootDir, 'server');
  if (!fs.existsSync(serverDir)) return routes;

  // Detect mounted sub-router prefixes (e.g. `app.use('/api/vton', createVtonRouter())` in server/start.js
  // and `router.use('/office-platform/v1', createOfficePlatformRouter(...))` in server/api.js)
  const mountPrefixByFile = new Map();
  for (const hostFile of ['start.js', 'api.js']) {
    const hostPath = path.join(serverDir, hostFile);
    if (!fs.existsSync(hostPath)) continue;
    const hostSrc = fs.readFileSync(hostPath, 'utf8');
    const importMap = new Map();
    const impRe = /import\s+\{([^}]+)\}\s+from\s+['"]\.\/([^'"]+\.js)['"]/g;
    let im;
    while ((im = impRe.exec(hostSrc)) !== null) {
      for (const sym of im[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim())) {
        if (sym) importMap.set(sym, im[2]);
      }
    }
    const useRe = /(?:app|router)\.use\(\s*['"]([^'"]+)['"]\s*,\s*([A-Za-z0-9_]+)\s*\(/g;
    let um;
    while ((um = useRe.exec(hostSrc)) !== null) {
      const targetFile = importMap.get(um[2]);
      if (targetFile) {
        const prefix = um[1].replace(/^\/api(?=\/|$)/, '').replace(/\/+$/, '');
        mountPrefixByFile.set(targetFile, prefix);
      }
    }
  }

  const normalizeRoute = (target, method, rawPath, mountPrefix = '') => {
    const trimmed = String(rawPath || '').trim().replace(/\/+$/, '') || '/';
    const upperMethod = String(method || '').toUpperCase();
    // Root-mounted Express `app.*` routes outside `/api` (e.g. `/.well-known/*`, `/oauth/*`, `/mcp`)
    if (String(target || '').toLowerCase() === 'app' && !mountPrefix && !/^\/api(\/|$)/.test(trimmed)) {
      const withParamWildcard = trimmed.replace(/:[A-Za-z0-9_]+/g, ':param');
      return `${upperMethod} ${withParamWildcard}`;
    }
    const sub = trimmed.replace(/^\/api(?=\/|$)/, '').replace(/\/+$/, '');
    const joined = `${mountPrefix}${sub.startsWith('/') || !sub ? sub : `/${sub}`}` || '/';
    const withParamWildcard = joined.replace(/:[A-Za-z0-9_]+/g, ':param');
    return `${upperMethod} /api${withParamWildcard === '/' ? '' : withParamWildcard}`;
  };
  const routeRe =
    /(router|app)\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/gi;
  // Product sub-packages (e.g. server/hq/*) share the prefix of the router their package mounts.
  const packagePrefix = (subdir) => {
    for (const [file, prefix] of mountPrefixByFile) {
      if (file.startsWith(`${subdir}/`)) return prefix;
    }
    return '';
  };
  // Route modules split out of a mounted router (e.g. server/officePlatform/*Routes.js, server/devHq/*Routes.js registered by
  // server/officePlatformRouter.js) share that router's mount prefix.
  const splitRouterHosts = new Map([
    ['officePlatform', 'officePlatformRouter.js'],
    ['devHq', 'devHqRouter.js'],
  ]);
  const scanDirs = [
    serverDir,
    path.join(serverDir, 'routes'),
    path.join(serverDir, 'hq'),
    ...[...splitRouterHosts.keys()].map((sub) => path.join(serverDir, sub)),
  ];
  const subdirPrefix = (subdir) => {
    if (subdir === 'hq') return packagePrefix('hq');
    const host = splitRouterHosts.get(subdir);
    return host ? mountPrefixByFile.get(host) || '' : '';
  };
  for (const dir of scanDirs) {
    if (!fs.existsSync(dir)) continue;
    const subdir = path.relative(serverDir, dir);
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.js') || ent.name.includes('.test.')) continue;
      const content = fs.readFileSync(path.join(dir, ent.name), 'utf8');
      const mountPrefix = dir === serverDir ? mountPrefixByFile.get(ent.name) || '' : subdirPrefix(subdir);
      let m;
      while ((m = routeRe.exec(content)) !== null) {
        routes.add(normalizeRoute(m[1], m[2], m[3], mountPrefix));
      }
    }
  }
  return routes;
}

function normalizeDeclaredApiEndpoint(rawEndpoint) {
  const m = String(rawEndpoint || '')
    .trim()
    .match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\S+)$/i);
  if (!m) return null;
  const method = m[1].toUpperCase();
  const clean = m[2].replace(/\/+$/, '').replace(/:[A-Za-z0-9_]+/g, ':param');
  return `${method} ${clean}`;
}

function collectValidTelemetryEvents(rootDir) {
  const events = new Set();
  const filePath = path.join(rootDir, 'src', 'utils', 'productTelemetry.ts');
  if (!fs.existsSync(filePath)) return events;
  const content = fs.readFileSync(filePath, 'utf8');
  const blockMatch = content.match(/export\s+type\s+ProductEventName\s*=([\s\S]*?);/);
  if (!blockMatch) return events;
  const re = /['"]([a-z0-9_]+)['"]/g;
  let m;
  while ((m = re.exec(blockMatch[1])) !== null) {
    events.add(m[1]);
  }
  return events;
}

function hasImplantedTestTitleId(e2eSource, upmId) {
  const escaped = upmId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match either `test('...[UPM-ID]...'` or `journeyTitle('UPM-ID'` / `journeyTitle(['UPM-ID', ...]`
  const titleRe = new RegExp(
    `(?:test(?:\\.(?:only|skip|fixme))?\\s*\\(\\s*['"\`][^'"\`]*${escaped}|journeyTitle\\s*\\([^)]*['"\`]${escaped}['"\`])`,
    's'
  );
  return titleRe.test(e2eSource);
}

export function validateUserProcessMap({
  repoRoot = REPO_ROOT,
  journeys = USER_PROCESS_MAP,
  domains = USER_PROCESS_DOMAINS,
  checkDocSync = true,
} = {}) {
  const errors = [];
  const seenIds = new Set();
  const domainKeys = new Set(domains.map((d) => d.key));
  const srcTextCache = collectSourceTextCache(repoRoot);
  const serverRoutes = collectServerApiRoutes(repoRoot);
  const validTelemetryEvents = collectValidTelemetryEvents(repoRoot);

  for (const j of journeys) {
    if (seenIds.has(j.id)) {
      errors.push(`Duplicate journey id: ${j.id}`);
    }
    seenIds.add(j.id);
    if (!domainKeys.has(j.domain)) {
      errors.push(`${j.id}: unknown domain "${j.domain}"`);
    }
    if (!j.entry?.route || !j.entry?.triggerLabelKo) {
      errors.push(`${j.id}: missing entry.route or entry.triggerLabelKo`);
    }
    if (!j.exit?.outcomeKo) {
      errors.push(`${j.id}: missing exit.outcomeKo`);
    }

    // Verify DOM data-* selector anchors exist in real src/ code (zero hallucinated selectors)
    for (const [label, sel] of [
      ['entry.selector', j.entry?.selector],
      ['exit.selector', j.exit?.selector],
    ]) {
      const attr = extractDataAttrName(sel);
      if (attr && !srcTextCache.includes(attr)) {
        errors.push(`${j.id}: ${label} attribute "${attr}" not found anywhere in src/`);
      }
    }

    // Verify every declared exit.apiEndpoints matches a real Express route in server/*.js
    if (Array.isArray(j.exit?.apiEndpoints) && serverRoutes.size > 0) {
      for (const ep of j.exit.apiEndpoints) {
        const normalized = normalizeDeclaredApiEndpoint(ep);
        if (!normalized || !serverRoutes.has(normalized)) {
          errors.push(`${j.id}: exit.apiEndpoints "${ep}" does not match any registered route in server/*.js`);
        }
      }
    }

    // Verify declared telemetryEvent exists in src/utils/productTelemetry.ts
    if (j.exit?.telemetryEvent && validTelemetryEvents.size > 0) {
      if (!validTelemetryEvents.has(j.exit.telemetryEvent)) {
        errors.push(
          `${j.id}: exit.telemetryEvent "${j.exit.telemetryEvent}" is not in ProductEventName (src/utils/productTelemetry.ts)`
        );
      }
    }

    // Verify sourceFiles exist on disk
    for (const sf of j.sourceFiles) {
      const abs = path.join(repoRoot, sf);
      if (!fs.existsSync(abs)) {
        errors.push(`${j.id}: sourceFile missing on disk: ${sf}`);
      }
    }

    // Verify test coverage file paths exist AND E2E files implant UPM-ID inside a real test title
    for (const group of ['e2e', 'api', 'unit']) {
      for (const tf of j.coverage[group]) {
        const abs = path.join(repoRoot, tf);
        if (!fs.existsSync(abs)) {
          errors.push(`${j.id}: coverage.${group} file missing on disk: ${tf}`);
        } else if (group === 'e2e') {
          const content = fs.readFileSync(abs, 'utf8');
          if (!hasImplantedTestTitleId(content, j.id)) {
            errors.push(
              `${j.id}: E2E file "${tf}" does not implant "${j.id}" in a test() or journeyTitle() call`
            );
          }
        }
      }
    }
  }

  if (checkDocSync) {
    const expectedMd = renderUserProcessMapMarkdown(journeys, domains);
    const mdPath = path.join(repoRoot, 'docs', 'USER_PROCESS_MAP.md');
    if (!fs.existsSync(mdPath)) {
      errors.push('docs/USER_PROCESS_MAP.md missing — run `npm run upm:sync`');
    } else if (fs.readFileSync(mdPath, 'utf8') !== expectedMd) {
      errors.push('docs/USER_PROCESS_MAP.md drifted from src/contracts/userProcessMap.ts — run `npm run upm:sync`');
    }

    const expectedHtml = renderUserProcessMapHtml(journeys, domains);
    const htmlPath = path.join(repoRoot, 'docs', 'user-process-map.html');
    if (!fs.existsSync(htmlPath)) {
      errors.push('docs/user-process-map.html missing — run `npm run upm:sync`');
    } else if (fs.readFileSync(htmlPath, 'utf8') !== expectedHtml) {
      errors.push('docs/user-process-map.html drifted from src/contracts/userProcessMap.ts — run `npm run upm:sync`');
    }
    const expectedSummaryJson = `${JSON.stringify(summarizeUserProcessCoverage(journeys), null, 2)}\n`;
    const summaryPath = path.join(repoRoot, 'docs', 'user-process-map.summary.json');
    if (!fs.existsSync(summaryPath)) {
      errors.push('docs/user-process-map.summary.json missing — run `npm run upm:sync`');
    } else if (fs.readFileSync(summaryPath, 'utf8') !== expectedSummaryJson) {
      errors.push('docs/user-process-map.summary.json drifted from src/contracts/userProcessMap.ts — run `npm run upm:sync`');
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: summarizeUserProcessCoverage(journeys),
  };
}

function getChangedFilesFromGit(baseRef = '') {
  const args = baseRef
    ? ['diff', '--name-only', `${baseRef}...HEAD`]
    : ['diff', '--name-only', 'HEAD'];
  const res = spawnSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' });
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const combined = `${res.stdout || ''}\n${staged.stdout || ''}`
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(combined));
}

function main() {
  const argv = process.argv.slice(2);
  const checkOnly = argv.includes('--check');
  const jsonOnly = argv.includes('--json');
  const affectedGrep = argv.includes('--affected-grep');
  const baseIdx = argv.indexOf('--base');
  const baseRef = baseIdx >= 0 ? String(argv[baseIdx + 1] || '') : '';

  if (jsonOnly) {
    console.log(JSON.stringify(summarizeUserProcessCoverage(), null, 2));
    return;
  }

  if (affectedGrep) {
    const files = getChangedFilesFromGit(baseRef);
    const ids = findAffectedJourneyIds(files);
    console.log(ids.join('|'));
    return;
  }

  if (!checkOnly) {
    const md = renderUserProcessMapMarkdown();
    const html = renderUserProcessMapHtml();
    const summary = summarizeUserProcessCoverage();
    const summaryJson = `${JSON.stringify(summary, null, 2)}\n`;
    fs.mkdirSync(path.dirname(OUT_MD_PATH), { recursive: true });
    fs.writeFileSync(OUT_MD_PATH, md, 'utf8');
    fs.writeFileSync(OUT_HTML_PATH, html, 'utf8');
    fs.writeFileSync(OUT_SUMMARY_JSON_PATH, summaryJson, 'utf8');
    console.log(
      `[upm:sync] Generated docs/USER_PROCESS_MAP.md, docs/user-process-map.html & docs/user-process-map.summary.json (${summary.total} journeys, E2E ${summary.e2eCovered}/${summary.total} = ${summary.e2ePct}%)`
    );
    return;
  }

  const result = validateUserProcessMap({ checkDocSync: true });
  if (!result.ok) {
    console.error(`[upm:check] FAILED with ${result.errors.length} error(s):`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `[upm:check] PASS (${result.summary.total} journeys · E2E ${result.summary.e2eCovered}/${result.summary.total} [${result.summary.e2ePct}%] · P0 E2E ${result.summary.p0E2eCovered}/${result.summary.p0Total} · zero drift)`
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main();
}
