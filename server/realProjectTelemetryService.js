/**
 * Real Project Telemetry Service — Grounded Workspace & Production State Bridge
 *
 * Connects the Virtual Executive Suite (`/dev-slice/`) and AIN Talk directly to
 * real operational facts from the live Ainventory workspace and database:
 *   - Real workspace metadata (`package.json`, file counts, recently modified files)
 *   - Production secrets readiness (`docs/PRODUCTION_SECRETS_CHECKLIST.json` — key names/status ONLY, never values)
 *   - Google Stitch design workspace (`.stitch/metadata.json`, `DESIGN.md`, `UX_AUDIT.md`)
 *   - User Process Map (`src/contracts/userProcessMap.ts` UPM flow coverage)
 *   - Live database CBT feedback ledger (`cbt_feedback_reports`, parameterized queries)
 *   - Safe, strictly path-confined read-only file inspection (blocks `.env*`, keys, binaries)
 */

import fs from 'node:fs';
import path from 'node:path';

const CACHE_TTL_MS = 10_000;
const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-site',
  'build',
  'coverage',
  'tmp-qc',
  '.cache',
  'android',
  'ios',
  '.vite',
]);

const ALLOWED_PREVIEW_PREFIXES = ['src/', 'server/', 'docs/', '.stitch/', 'tests/'];
const ALLOWED_PREVIEW_ROOT_FILES = new Set(['package.json', 'README.md', 'AGENTS.md']);
const BLOCKED_FILE_RE = /(?:^|\/)(?:\.env(?:\..+)?|.*\.(?:pem|key|p12|pfx|jks|sqlite|sqlite3|db|png|jpg|jpeg|webp|gif|ico|woff2?|ttf|mp4|mp3|zip))$/i;

function cleanStr(raw, maxLen = 160) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Recursively collects file counts and recent modified source files within safe directories.
 * Pure Node fs traversal — zero shell execution.
 */
function scanWorkspaceFiles(rootDir) {
  const counts = { src: 0, server: 0, tests: 0, docs: 0 };
  /** @type {Array<{ path: string; mtimeMs: number; sizeBytes: number; area: string }>} */
  const allFiles = [];

  const rootsToWalk = [
    { dir: 'src', area: 'src' },
    { dir: 'server', area: 'server' },
    { dir: 'tests', area: 'tests' },
    { dir: 'docs', area: 'docs' },
  ];

  const MAX_VISITED = 2500;
  let visited = 0;

  function walk(absDir, relPrefix, area, depth) {
    if (depth > 6 || visited >= MAX_VISITED) return;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_VISITED) break;
      const name = entry.name;
      if (!name || name.startsWith('.env') || IGNORED_DIRS.has(name)) continue;
      const absPath = path.join(absDir, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      if (entry.isDirectory()) {
        walk(absPath, relPath, area, depth + 1);
      } else if (entry.isFile()) {
        visited += 1;
        counts[area] = (counts[area] || 0) + 1;
        if (/\.(?:ts|tsx|js|jsx|mjs|css|json|md)$/i.test(name) && !BLOCKED_FILE_RE.test(relPath)) {
          try {
            const st = fs.statSync(absPath);
            allFiles.push({
              path: relPath,
              mtimeMs: st.mtimeMs,
              sizeBytes: st.size,
              area,
            });
          } catch {
            // skip unreadable file
          }
        }
      }
    }
  }

  for (const item of rootsToWalk) {
    const abs = path.join(rootDir, item.dir);
    if (fs.existsSync(abs)) {
      walk(abs, item.dir, item.area, 0);
    }
  }

  allFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const recentFiles = allFiles.slice(0, 10).map((f) => ({
    path: f.path,
    area: f.area,
    sizeKb: Number((f.sizeBytes / 1024).toFixed(1)),
    updatedAtIso: new Date(f.mtimeMs).toISOString(),
  }));

  return { counts, recentFiles };
}

const SECRETS_CHECKLIST_PATH = 'docs/PRODUCTION_SECRETS_CHECKLIST.json';

/** Does this preview path open the checklist that names every secret? */
export function isSecretsChecklistPath(rawRelPath) {
  return path.posix.normalize(String(rawRelPath || '').replace(/\\/g, '/').trim()).replace(/^\/+/, '') === SECRETS_CHECKLIST_PATH;
}

/** The snapshot for a view-only reader: how many, never which secret or what a tester wrote. */
function toCountsOnly(base) {
  return {
    ...base,
    secrets: { ...base.secrets, pendingP0Items: [], repository: '', gcpProjectId: '' },
    cbt: { ...base.cbt, recentOpen: [] },
  };
}

function readPackageSummary(rootDir) {
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return {
      name: cleanStr(pkg?.name || 'ainventory', 64),
      version: cleanStr(pkg?.version || '0.1.0', 32),
      scriptCount: pkg?.scripts && typeof pkg.scripts === 'object' ? Object.keys(pkg.scripts).length : 0,
      dependencyCount:
        pkg?.dependencies && typeof pkg.dependencies === 'object' ? Object.keys(pkg.dependencies).length : 0,
    };
  } catch {
    return { name: 'ainventory', version: '0.1.0', scriptCount: 0, dependencyCount: 0 };
  }
}

/**
 * Reads ONLY key names, priority, category, and registration status from
 * `docs/PRODUCTION_SECRETS_CHECKLIST.json`. Never reads `.env` or secret values.
 */
function readSecretsChecklistSummary(rootDir) {
  try {
    const filePath = path.join(rootDir, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.json');
    if (!fs.existsSync(filePath)) {
      return {
        available: false,
        total: 0,
        registered: 0,
        pending: 0,
        pendingP0Count: 0,
        readinessPct: 100,
        pendingP0Items: [],
        repository: 'RaymandooMoon/Ainventory',
        gcpProjectId: '',
      };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    // A file without a list was not read: the catch below answers, so it never counts as 100%.
    if (!Array.isArray(parsed?.items)) throw new Error('No item list in the secrets checklist.');
    const items = parsed.items;
    const registered = items.filter((i) => String(i?.status || '').toLowerCase() === 'registered').length;
    const pendingItems = items.filter((i) => String(i?.status || '').toLowerCase() !== 'registered');
    const pendingP0 = pendingItems
      .filter((i) => String(i?.priority || '').toUpperCase() === 'P0')
      .map((i) => ({
        key: cleanStr(i?.key || i?.id || '', 64),
        priority: 'P0',
        category: cleanStr(i?.category || '', 48),
        targets: Array.isArray(i?.targets) ? i.targets.slice(0, 3).map((t) => cleanStr(t, 40)) : [],
      }));
    const total = items.length;
    const readinessPct = total > 0 ? Math.round((registered / total) * 100) : 100;
    return {
      available: true,
      total,
      registered,
      pending: pendingItems.length,
      pendingP0Count: pendingP0.length,
      readinessPct,
      pendingP0Items: pendingP0.slice(0, 8),
      repository: cleanStr(parsed?.repository || 'RaymandooMoon/Ainventory', 80),
      gcpProjectId: cleanStr(parsed?.gcpProjectId || '', 64),
    };
  } catch {
    return {
      available: false,
      total: 0,
      registered: 0,
      pending: 0,
      pendingP0Count: 0,
      readinessPct: 0,
      pendingP0Items: [],
      repository: 'RaymandooMoon/Ainventory',
      gcpProjectId: '',
    };
  }
}

function readStitchSummary(rootDir) {
  try {
    const stitchDir = path.join(rootDir, '.stitch');
    const metaPath = path.join(stitchDir, 'metadata.json');
    const designMdPath = path.join(stitchDir, 'DESIGN.md');
    const uxAuditPath = path.join(stitchDir, 'UX_AUDIT.md');
    const hasDesignMd = fs.existsSync(designMdPath);
    const hasUxAudit = fs.existsSync(uxAuditPath);
    let screenCount = 0;
    let title = 'Ainventory Stitch';
    if (fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      screenCount =
        Number(meta?.screenCount) ||
        (Array.isArray(meta?.screens)
          ? meta.screens.length
          : meta?.screens && typeof meta.screens === 'object'
            ? Object.keys(meta.screens).length
            : 0);
      title = cleanStr(meta?.title || title, 64);
    }
    return {
      available: hasDesignMd || screenCount > 0,
      title,
      screenCount,
      hasDesignMd,
      hasUxAudit,
    };
  } catch {
    return { available: false, title: 'Stitch', screenCount: 0, hasDesignMd: false, hasUxAudit: false };
  }
}

function readUpmSummary(rootDir) {
  try {
    const upmPath = path.join(rootDir, 'src', 'contracts', 'userProcessMap.ts');
    if (!fs.existsSync(upmPath)) {
      return { available: false, flowCount: 0 };
    }
    const content = fs.readFileSync(upmPath, 'utf8');
    const ids = new Set(content.match(/UPM-[A-Z]+-\d+/g) || []);
    return { available: true, flowCount: ids.size };
  } catch {
    return { available: false, flowCount: 0 };
  }
}

async function readCbtLedgerSummary(db) {
  if (!db || typeof db.prepare !== 'function') {
    return { available: false, openCount: 0, p0Count: 0, recentOpen: [] };
  }
  try {
    const rows = await db
      .prepare(
        `SELECT id, category, severity, message, route, status, created_at,
                COUNT(*) OVER () AS open_count,
                COUNT(CASE WHEN severity = 'p0_crash' THEN 1 END) OVER () AS p0_count
         FROM cbt_feedback_reports
         WHERE status NOT IN ('deployed', 'resolved', 'dismissed', 'closed', 'wontfix')
         ORDER BY created_at DESC
         LIMIT 6`
      )
      .all();
    const list = Array.isArray(rows) ? rows : [];
    return {
      available: true,
      openCount: list.length ? Number(list[0].open_count) : 0,
      p0Count: list.length ? Number(list[0].p0_count) : 0,
      recentOpen: list.slice(0, 4).map((r) => ({
        id: Number(r?.id) || 0,
        severity: cleanStr(r?.severity || 'normal', 24),
        category: cleanStr(r?.category || 'bug', 24),
        route: cleanStr(r?.route || '/', 48),
        summary: cleanStr(r?.message || '', 84),
      })),
    };
  } catch {
    return { available: false, openCount: 0, p0Count: 0, recentOpen: [] };
  }
}

/**
 * Safe read-only preview of a workspace source/doc file.
 * Strictly confined inside `workspaceRoot`, allowlisted prefixes only, sensitive files blocked.
 */
export function readSafeProjectFilePreview(rawRelPath, workspaceRoot = process.cwd()) {
  const normalizedInput = String(rawRelPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();

  if (!normalizedInput || normalizedInput.length > 220 || normalizedInput.includes('..') || normalizedInput.includes('\0')) {
    return { ok: false, code: 'INVALID_PATH', error: '유효하지 않은 프로젝트 파일 경로입니다.' };
  }

  const allowedByPrefix = ALLOWED_PREVIEW_PREFIXES.some((prefix) => normalizedInput.startsWith(prefix));
  const allowedRootFile = ALLOWED_PREVIEW_ROOT_FILES.has(normalizedInput);
  if (!allowedByPrefix && !allowedRootFile) {
    return { ok: false, code: 'PATH_NOT_ALLOWED', error: '허용된 프로젝트 소스/문서 디렉터리만 열람할 수 있습니다.' };
  }
  if (BLOCKED_FILE_RE.test(normalizedInput)) {
    return { ok: false, code: 'SENSITIVE_FILE_BLOCKED', error: '보안 정책상 환경변수·키·바이너리 파일은 열람할 수 없습니다.' };
  }

  const resolvedRoot = path.resolve(workspaceRoot);
  const resolvedTarget = path.resolve(resolvedRoot, normalizedInput);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    return { ok: false, code: 'PATH_TRAVERSAL_BLOCKED', error: '워크스페이스 경계를 벗어나는 경로입니다.' };
  }
  if (!fs.existsSync(resolvedTarget)) {
    return { ok: false, code: 'FILE_NOT_FOUND', error: '파일을 찾을 수 없습니다.' };
  }

  try {
    const stat = fs.statSync(resolvedTarget);
    if (!stat.isFile()) {
      return { ok: false, code: 'NOT_A_FILE', error: '디렉터리가 아닌 파일 경로를 지정해 주세요.' };
    }
    const raw = fs.readFileSync(resolvedTarget, 'utf8');
    const allLines = raw.split(/\r?\n/);
    const maxLines = 110;
    const excerpt = allLines.slice(0, maxLines).join('\n').slice(0, 7500);
    return {
      ok: true,
      path: normalizedInput,
      lineCount: allLines.length,
      truncated: allLines.length > maxLines || raw.length > 7500,
      sizeKb: Number((stat.size / 1024).toFixed(1)),
      updatedAtIso: new Date(stat.mtimeMs).toISOString(),
      content: excerpt,
    };
  } catch {
    return { ok: false, code: 'FILE_READ_ERROR', error: '파일을 읽는 중 오류가 발생했습니다.' };
  }
}

/**
 * Builds role-specific live operational focus items so each executive's physical
 * movement and AIN Talk responses stay grounded in real workspace & infra signals.
 */
export function buildExecutiveProjectFocus({
  snapshot,
  integrations = {},
  pendingApprovals = [],
  pendingCommands = [],
}) {
  const latestFile = snapshot?.workspace?.recentFiles?.[0]?.path || 'src/dev-hq/exec-slice/ExecSuiteSlicePage.tsx';
  const latestServerFile =
    snapshot?.workspace?.recentFiles?.find((f) => f.area === 'server')?.path || 'server/officePlatformRouter.js';
  const secrets = snapshot?.secrets?.available === false ? null : snapshot?.secrets;
  const p0Count = secrets?.pendingP0Count;
  const p0Total = p0Count == null ? '–' : `${p0Count}건`;
  // A counts-only snapshot says how many are missing but not which.
  const p0Names = (secrets?.pendingP0Items || []).slice(0, 3).map((s) => s.key).join(', ');
  const p0SecretLabel = p0Count === 0 ? '전부 등록됨' : p0Names || (p0Count > 0 ? '항목 이름 비공개' : '');
  const readiness = secrets?.readinessPct == null ? '–' : `${secrets.readinessPct}%`;
  const openCount = snapshot?.cbt?.available === false ? null : snapshot?.cbt?.openCount;
  const cbtTotal = openCount == null ? '–' : `${openCount}건`;
  const gh = integrations?.github;
  const cf = integrations?.cloudflare;
  const gcp = integrations?.gcp;
  const browser = integrations?.['gemini-browser'];

  return {
    'exec-ceo': {
      focusArea: pendingApprovals.length > 0 ? 'approvals' : p0Count > 0 ? 'secrets' : 'infra',
      primaryRef:
        pendingApprovals.length > 0
          ? `결재 대기 ${pendingApprovals.length}건`
          : p0Count > 0
            ? 'docs/PRODUCTION_SECRETS_CHECKLIST.json'
            : 'package.json',
      briefKo: `출시 준비율 ${readiness} (P0 미등록 ${p0Total}${p0SecretLabel ? `: ${p0SecretLabel}` : ''}), 결재 대기 ${pendingApprovals.length}건, CBT 오픈 ${cbtTotal}, 도메인 ${cf?.metric || '측정 대기'}`,
    },
    'exec-aro': {
      focusArea: openCount > 0 ? 'cbt' : p0Count > 0 ? 'secrets' : 'stitch',
      primaryRef:
        openCount > 0
          ? `CBT 피드백 ${cbtTotal}`
          : p0Count > 0
            ? 'docs/PRODUCTION_SECRETS_CHECKLIST.json'
            : '.stitch/DESIGN.md',
      briefKo: `Stitch ${snapshot?.stitch?.screenCount ?? 0}스크린(DESIGN.md ${snapshot?.stitch?.hasDesignMd ? 'OK' : '확인'}), UPM ${snapshot?.upm?.flowCount ?? 0}개 플로우, P0 시크릿 ${p0Total}, 가상브라우저 ${browser?.metric || '대기'}, CBT ${cbtTotal}`,
    },
    'exec-cto': {
      focusArea: pendingCommands.length > 0 ? 'commands' : gh?.status === 'error' ? 'github' : 'codebase',
      primaryRef: pendingCommands.length > 0 ? `명령 큐 ${pendingCommands.length}건` : latestServerFile || latestFile,
      briefKo: `최근 수정 파일 ${latestFile} 외 ${Math.max(0, (snapshot?.workspace?.recentFiles?.length || 1) - 1)}건, GitHub ${gh?.metric || '대기'}, GCP ${gcp?.metric || '대기'}, Cloudflare ${cf?.metric || '대기'}, 로컬 에이전트 명령 큐 ${pendingCommands.length}건`,
    },
  };
}

/** @param {{ workspaceRoot?: string, db?: { prepare(sql: string): { all(): unknown } } | null }} [options] */
export function createRealProjectTelemetryService({ workspaceRoot = process.cwd(), db = null } = {}) {
  let cachedAtMs = 0;
  let cachedBase = null;

  async function collectSnapshot({
    integrations = {},
    approvals = [],
    commands = [],
    countsOnly = false,
    forceRefresh = false,
  } = {}) {
    const now = Date.now();
    if (forceRefresh || !cachedBase || now - cachedAtMs > CACHE_TTL_MS) {
      const pkg = readPackageSummary(workspaceRoot);
      const { counts, recentFiles } = scanWorkspaceFiles(workspaceRoot);
      const secrets = readSecretsChecklistSummary(workspaceRoot);
      const stitch = readStitchSummary(workspaceRoot);
      const upm = readUpmSummary(workspaceRoot);
      const cbt = await readCbtLedgerSummary(db);
      cachedBase = {
        collectedAtIso: new Date(now).toISOString(),
        project: pkg,
        workspace: {
          fileCounts: counts,
          totalTrackedFiles: counts.src + counts.server + counts.tests + counts.docs,
          recentFiles,
        },
        secrets,
        stitch,
        upm,
        cbt,
      };
      cachedAtMs = now;
    }

    const { pendingApprovals, pendingCommands, liveOps } = summarizeLiveOps(approvals, commands);
    const base = countsOnly ? toCountsOnly(cachedBase) : cachedBase;
    const executiveFocus = buildExecutiveProjectFocus({
      snapshot: base,
      integrations,
      pendingApprovals,
      pendingCommands,
    });

    return {
      ...base,
      liveOps,
      executiveFocus,
    };
  }

  return {
    collectSnapshot,
    readFilePreview: (relPath) => readSafeProjectFilePreview(relPath, workspaceRoot),
  };
}

/** The tenant's own approval and command queues, safe to show for any tenant. */
function summarizeLiveOps(approvals, commands) {
  const pendingApprovals = (Array.isArray(approvals) ? approvals : []).filter((a) => a?.status === 'pending');
  const pendingCommands = (Array.isArray(commands) ? commands : []).filter((c) => c?.status === 'pending');
  return {
    pendingApprovals,
    pendingCommands,
    liveOps: {
      pendingApprovalsCount: pendingApprovals.length,
      pendingApprovals: pendingApprovals.slice(0, 5).map((a) => ({
        id: a.id,
        title: cleanStr(a.title, 96),
        sourceApp: cleanStr(a.sourceApp || 'mcp', 32),
        agentId: cleanStr(a.agentId || 'exec-aro', 32),
      })),
      pendingCommandsCount: pendingCommands.length,
      pendingCommands: pendingCommands.slice(0, 5).map((c) => ({
        id: c.id,
        agentId: cleanStr(c.agentId || 'exec-cto', 32),
        note: cleanStr(c.note || '', 96),
        status: cleanStr(c.status || 'pending', 24),
      })),
    },
  };
}

/**
 * For a tenant with no project data of its own on this server. Same answer shape as the real
 * service, but nothing is read: numbers are null (not 0), lists are empty, files never open.
 */
export function createUnlinkedProjectTelemetryService() {
  async function collectSnapshot({ integrations = {}, approvals = [], commands = [] } = {}) {
    const { liveOps } = summarizeLiveOps(approvals, commands);
    const metric = (id) => integrations?.[id]?.metric || '확인 전';
    const queue = `결재 대기 ${liveOps.pendingApprovalsCount}건, 명령 큐 ${liveOps.pendingCommandsCount}건`;
    return {
      linked: false,
      collectedAtIso: null,
      project: { name: null, version: null, scriptCount: null, dependencyCount: null },
      workspace: {
        available: false,
        fileCounts: { src: null, server: null, tests: null, docs: null },
        totalTrackedFiles: null,
        recentFiles: [],
      },
      secrets: {
        available: false,
        total: null,
        registered: null,
        pending: null,
        pendingP0Count: null,
        readinessPct: null,
        pendingP0Items: [],
        repository: '',
        gcpProjectId: '',
      },
      stitch: { available: false, title: '', screenCount: null, hasDesignMd: null, hasUxAudit: null },
      upm: { available: false, flowCount: null },
      cbt: { available: false, openCount: null, p0Count: null, recentOpen: [] },
      liveOps,
      executiveFocus: {
        'exec-ceo': { focusArea: 'approvals', primaryRef: null, briefKo: `${queue}, 도메인 ${metric('cloudflare')}` },
        'exec-aro': { focusArea: 'approvals', primaryRef: null, briefKo: `${queue}, 가상브라우저 ${metric('gemini-browser')}` },
        'exec-cto': { focusArea: 'commands', primaryRef: null, briefKo: `${queue}, GitHub ${metric('github')}, GCP ${metric('gcp')}` },
      },
    };
  }

  return {
    collectSnapshot,
    readFilePreview: () => ({
      ok: false,
      code: 'PROJECT_NOT_LINKED',
      error: '이 회사에 연결된 프로젝트 자료가 없어요.',
      errorEn: 'No project is linked to this company.',
    }),
  };
}
