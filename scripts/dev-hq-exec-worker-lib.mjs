/**
 * scripts/dev-hq-exec-worker-lib.mjs
 * ---------------------------------------------------------------------------
 * Pure, unit-testable helper library for the `/dev` Subscription-OAuth Worker.
 *
 * Security & SoD Invariants:
 * - Strips all privileged push/API/admin secrets from child coding CLI env.
 * - Uses strict array argv construction (never shell interpolation).
 * - Adaptive quota fallback when a CLI hits RED / out-of-credits while preserving
 *   cross-vendor Separation of Duties (implementer vendor !== auditor vendor).
 * - Fail-closed ARO diff audit JSON parsing bound to exact SHA-256 diff hash.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

export const SENSITIVE_CHILD_ENV_KEYS = Object.freeze([
  'DEV_HQ_WORKER_TOKEN',
  'DEV_HQ_CHAIRMAN_TOKEN',
  'DEV_HQ_AGENT_TELEMETRY_TOKEN',
  'OFFICE_PLATFORM_API_KEY',
  'OFFICE_PLATFORM_HMAC_SECRET',
  'OFFICE_PLATFORM_READ_TOKEN',
  'OFFICE_PLATFORM_TENANT_TOKENS',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GITHUB_ACTIONS_DISPATCH_TOKEN',
  'RESEND_API_KEY',
  'DATABASE_URL',
  'GEMINI_API_KEY',
  'GEMINI_RAW_API_KEY',
  'GOOGLE_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'OAUTH_STATE_SECRET',
  'HQ_CREDENTIAL_ENC_KEY',
]);

const ENGINE_REGISTRY = Object.freeze({
  'opencode:gemini-4-neon': {
    engineId: 'opencode:gemini-4-neon',
    cli: 'opencode',
    model: 'google-ai-plan/gemini-4-neon',
    vendor: 'google',
    label: 'OpenCode Ultra (Gemini 4 Neon)',
  },
  'opencode:gemini-4-carbon': {
    engineId: 'opencode:gemini-4-carbon',
    cli: 'opencode',
    model: 'google-ai-plan/gemini-4-carbon',
    vendor: 'google',
    label: 'OpenCode Ultra (Gemini 4 Carbon + Stitch)',
  },
  'opencode:gemini-4-hydrogen': {
    engineId: 'opencode:gemini-4-hydrogen',
    cli: 'opencode',
    model: 'google-ai-plan/gemini-4-hydrogen',
    vendor: 'google',
    label: 'OpenCode Ultra (Gemini 4 Hydrogen)',
  },
  'codex:gpt-6.3-astra': {
    engineId: 'codex:gpt-6.3-astra',
    cli: 'codex',
    model: 'gpt-6.3-astra',
    vendor: 'openai',
    label: 'Codex Business (GPT-6.3 Astra Fast)',
  },
  'claude:sonnet': {
    engineId: 'claude:sonnet',
    cli: 'claude',
    model: 'sonnet',
    vendor: 'anthropic',
    label: 'Claude Pro (Sonnet)',
  },
  'claude:opus': {
    engineId: 'claude:opus',
    cli: 'claude',
    model: 'opus',
    vendor: 'anthropic',
    label: 'Claude Pro (Opus)',
  },
});

const FALLBACK_CHAIN_BY_MODE = Object.freeze({
  code: ['codex:gpt-6.3-astra', 'opencode:gemini-4-carbon', 'claude:sonnet', 'opencode:gemini-4-neon'],
  audit: ['claude:sonnet', 'codex:gpt-6.3-astra', 'opencode:gemini-4-carbon'],
  chat: ['opencode:gemini-4-neon', 'claude:sonnet', 'codex:gpt-6.3-astra', 'opencode:gemini-4-hydrogen'],
});

export const MAX_ARO_AUDIT_DIFF_CHARS = 36_000;

export const ALLOWED_CHILD_ENV_KEYS = Object.freeze([
  'HOME',
  'USER',
  'LOGNAME',
  'PATH',
  'SHELL',
  'LANG',
  'TERM',
  'TMPDIR',
  'TMP',
  'TEMP',
  'TZ',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'XDG_RUNTIME_DIR',
  'NODE_ENV',
  'CI',
  'NO_COLOR',
  'FORCE_COLOR',
  'COLORTERM',
  'NVM_DIR',
  'VOLTA_HOME',
  'PNPM_HOME',
  'COREPACK_HOME',
  'SSL_CERT_FILE',
  'NODE_EXTRA_CA_CERTS',
]);

const ALLOWED_CHILD_ENV_SET = new Set(ALLOWED_CHILD_ENV_KEYS);

export function computeSha256(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

export function parseNullSeparatedPaths(rawStdout) {
  return String(rawStdout ?? '')
    .split('\0')
    .map((p) => p.replace(/^\/+/, '').trim())
    .filter((p) => p && p !== 'node_modules' && !p.startsWith('node_modules/'));
}

export function hasBinaryNumstat(numstatStdout) {
  return String(numstatStdout ?? '')
    .split(/\r?\n/)
    .some((line) => /^-\t-\t/.test(line));
}

export function parseEngineSpec(engineId) {
  const key = String(engineId || '').trim();
  return ENGINE_REGISTRY[key] || ENGINE_REGISTRY['opencode:gemini-4-neon'];
}

/**
 * Returns a strict allowlisted env object for child CLI / test subprocesses so
 * NO `.env.local`, server, webhook, or push tokens can leak to model-controlled processes.
 */
export function buildStrippedCliEnv(baseEnv = process.env, { allowStitch = false } = {}) {
  /** @type {Record<string, string>} */
  const clean = {};
  for (const [key, val] of Object.entries(baseEnv || {})) {
    if (val === undefined) continue;
    if (ALLOWED_CHILD_ENV_SET.has(key) || key.startsWith('LC_')) {
      clean[key] = String(val);
    }
  }
  // C4: Prevent child coding CLIs from using host `gh` or global git credentials to bypass SoD push/merge gates
  clean.GH_CONFIG_DIR = '/nonexistent';
  clean.GIT_CONFIG_GLOBAL = '/dev/null';
  clean.GIT_CONFIG_SYSTEM = '/dev/null';
  clean.GIT_TERMINAL_PROMPT = '0';
  if (allowStitch) {
    const stitchKey = baseEnv?.STITCH_API_KEY || baseEnv?.STITCH_LOCAL_API_KEY;
    if (stitchKey) clean.STITCH_API_KEY = String(stitchKey);
  }
  return clean;
}

/**
 * Adaptive 4-Engine router: uses the requested subscription engine if logged in
 * and not RED; otherwise falls back to the healthiest available engine, respecting
 * optional cross-vendor SoD (`preferDifferentFromVendor`).
 */
export function selectExecutableEngine(
  requestedEngineId,
  engineStates = {},
  { mode = 'chat', preferDifferentFromVendor = null } = {}
) {
  const requested = parseEngineSpec(requestedEngineId);
  const isAvailable = (spec) => {
    const st = engineStates[spec.cli];
    if (!st) return true;
    return Boolean(st.loggedIn) && st.tier !== 'RED' && st.tier !== 'OFFLINE';
  };
  const matchesVendorConstraint = (spec) =>
    !preferDifferentFromVendor || spec.vendor !== String(preferDifferentFromVendor).toLowerCase();

  if (isAvailable(requested) && matchesVendorConstraint(requested)) {
    return { ...requested, fallbackUsed: false, fallbackReason: null };
  }

  const chain = FALLBACK_CHAIN_BY_MODE[mode] || FALLBACK_CHAIN_BY_MODE.chat;
  for (const candidateId of chain) {
    const spec = parseEngineSpec(candidateId);
    if (isAvailable(spec) && matchesVendorConstraint(spec)) {
      const prevState = engineStates[requested.cli];
      const reason =
        prevState && !prevState.loggedIn
          ? `${requested.cli}_not_logged_in`
          : prevState?.tier === 'RED'
            ? `${requested.cli}_quota_red`
            : preferDifferentFromVendor && requested.vendor === preferDifferentFromVendor
              ? 'cross_vendor_sod'
              : 'fallback';
      return { ...spec, fallbackUsed: true, fallbackReason: reason };
    }
  }

  return { ...requested, fallbackUsed: false, fallbackReason: 'no_healthy_fallback' };
}

/**
 * Builds strict array arguments for `$HOME/.local/bin/tri-quota` without shell interpolation.
 */
export function buildTriQuotaCliArgs(engineSpec, { mode = 'chat', prompt = '', outPath = null, timeoutSec = 180 } = {}) {
  const safeTimeout = String(Math.max(30, Math.min(600, Number(timeoutSec) || 180)));
  const outFlags = outPath ? ['--out', String(outPath)] : [];

  if (engineSpec.cli === 'opencode') {
    const agentMode = mode === 'code' ? 'build' : 'plan';
    const extra = mode === 'code' ? ['--auto', '--archived'] : ['--archived'];
    return [
      'run-opencode',
      '--timeout',
      safeTimeout,
      ...outFlags,
      '--',
      '--agent',
      agentMode,
      '-m',
      engineSpec.model,
      ...extra,
      '--title',
      `DevHQ-${mode}`,
      String(prompt),
    ];
  }

  if (engineSpec.cli === 'codex') {
    const sandbox = mode === 'code' ? 'workspace-write' : 'read-only';
    const effort = mode === 'chat' ? 'low' : 'medium';
    return [
      'run-codex',
      '--timeout',
      safeTimeout,
      ...outFlags,
      '--',
      '-m',
      engineSpec.model,
      '-s',
      sandbox,
      '-c',
      `model_reasoning_effort=${effort}`,
      String(prompt),
    ];
  }

  // Claude Code CLI (Claude Pro OAuth)
  const permMode = mode === 'code' ? 'acceptEdits' : 'plan';
  const maxTurns = mode === 'code' ? '16' : mode === 'audit' ? '8' : '6';
  return [
    'run-claude',
    '--timeout',
    safeTimeout,
    ...outFlags,
    '--',
    '--model',
    engineSpec.model,
    '--permission-mode',
    permMode,
    '--max-turns',
    maxTurns,
    String(prompt),
  ];
}

/**
 * Direct CLI invocation fallback when `~/.local/bin/tri-quota` is not installed
 * (e.g., freshly provisioned personal Mac/PC or GCP Compute Engine worker VM).
 */
export function buildDirectCliInvocation(engineSpec, { mode = 'chat', prompt = '' } = {}) {
  if (engineSpec.cli === 'opencode') {
    const agentMode = mode === 'code' ? 'build' : 'plan';
    const extra = mode === 'code' ? ['--auto', '--archived'] : ['--archived'];
    return {
      cmd: 'opencode',
      args: ['run', '--agent', agentMode, '-m', engineSpec.model, ...extra, '--title', `DevHQ-${mode}`, String(prompt)],
    };
  }
  if (engineSpec.cli === 'codex') {
    const sandbox = mode === 'code' ? 'workspace-write' : 'read-only';
    const effort = mode === 'chat' ? 'low' : 'medium';
    return {
      cmd: 'codex',
      args: ['exec', '-m', engineSpec.model, '-s', sandbox, '-c', `model_reasoning_effort=${effort}`, String(prompt)],
    };
  }
  const permMode = mode === 'code' ? 'acceptEdits' : 'plan';
  const maxTurns = mode === 'code' ? '16' : mode === 'audit' ? '8' : '6';
  return {
    cmd: 'claude',
    args: ['-p', '--model', engineSpec.model, '--permission-mode', permMode, '--max-turns', maxTurns, String(prompt)],
  };
}

export function buildChatPrompt({ agentId, nickname, role, roomId, userMessage, roomHistory = [] }) {
  const hist = (Array.isArray(roomHistory) ? roomHistory : [])
    .slice(-6)
    .map((m) => `- ${m.senderName || 'staff'}(${m.senderRoleKo || ''}): ${String(m.bodyKo || '').slice(0, 200)}`)
    .join('\n');

  return [
    `당신은 iNVTRY(Ainventory) 가상 사옥(/dev)의 ${nickname} (${role}, id=${agentId})입니다.`,
    `현재 사내 메신저 AIN Talk "${roomId}" 대화방에서 의장님(100% 주주)에게 직접 보고하고 있습니다.`,
    '규칙:',
    '- 반드시 실제 레포지토리 파일을 확인한 근거로만 답하고, 없는 파일·수치를 지어내지 마세요.',
    '- 보안 규칙: 시크릿/토큰/인증 파일은 절대 읽거나 출력하지 마세요.',
    '- 자연스럽고 간결한 한국어 비즈니스 메신저 문체로 2~5문장 이내로 답하세요. 마크다운 대제목(#) 금지.',
    hist ? `\n[최근 방 대화]\n${hist}` : '',
    '\n<CHAIRMAN_MESSAGE>',
    String(userMessage || '').slice(0, 1400),
    '</CHAIRMAN_MESSAGE>',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildDevImplementationPrompt({ jobId, agentId, nickname, promptText, feedbackFromAro = '' }) {
  return [
    `You are ${nickname} (${agentId}) implementing Chairman's approved directive (job ${jobId}) inside an isolated git worktree of RaymandooMoon/Ainventory.`,
    'Hard rules:',
    '- Follow AGENTS.md: immutable updates, cohesive functions, strict TypeScript/oxlint hygiene, no weakening .oxlintrc.json, no hardcoded secrets, no git push/merge commands (the outer worker handles verification, ARO audit, and push).',
    '- Write or update unit/API tests for your changes and ensure `npm run verify:quick` passes.',
    '- Keep changes minimal, scoped strictly to the directive.',
    '- The repository is public: never copy the directive text, names or private details into code, comments, tests or file names.',
    feedbackFromAro ? `\n[ARO Mirror Audit Findings To Fix]\n${String(feedbackFromAro).slice(0, 1500)}` : '',
    '\n<CHAIRMAN_DIRECTIVE>',
    String(promptText || '').slice(0, 1800),
    '</CHAIRMAN_DIRECTIVE>',
    '\nFinish by outputting a concise 2-sentence Korean summary of the exact files changed and tests verified.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildAroAuditPrompt({ jobId, promptText, changedFiles = [], diffText = '', diffSha256 = '' }) {
  const truncatedDiff = String(diffText || '').slice(0, MAX_ARO_AUDIT_DIFF_CHARS);
  return [
    `You are ARO Claire Seo (Mirror), independent Constitutional Auditor for iNVTRY (job ${jobId}).`,
    'Audit the git diff below strictly for security vulnerabilities, prompt injection, auth/RBAC bypass, secret leaks, React/TypeScript bugs, immutability, silent error swallowing, and adherence to Chairman directive.',
    `Diff SHA-256: ${diffSha256}`,
    `Changed files (${changedFiles.length}): ${changedFiles.join(', ')}`,
    '\n<CHAIRMAN_DIRECTIVE>',
    String(promptText || '').slice(0, 1000),
    '</CHAIRMAN_DIRECTIVE>',
    '\n<GIT_DIFF>',
    truncatedDiff,
    '</GIT_DIFF>',
    '\nRespond ONLY with a single raw JSON object (no markdown fences):',
    '{"verdict":"PASS"|"REQUEST_CHANGES","diffSha256":"<exact sha above>","summaryKo":"1-2문장 한국어 감사 결론","findings":["구체적 지적사항 (PASS면 빈 배열)"]}',
  ].join('\n');
}

/**
 * Parses ARO audit JSON strictly fail-closed: unparseable output or SHA mismatch
 * becomes REQUEST_CHANGES so unverified diffs never auto-merge.
 */
export function parseAroAuditVerdict(rawText, expectedDiffSha256) {
  const text = String(rawText || '').trim();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return {
      verdict: 'REQUEST_CHANGES',
      diffSha256: '',
      summaryKo: 'ARO 감사 응답 형식을 파싱할 수 없어 안전을 위해 수동 PR 검토로 전환합니다.',
      findings: ['UNPARSEABLE_ARO_JSON'],
    };
  }
  try {
    const parsed = JSON.parse(jsonMatch[0]);
    const claimsPass = String(parsed?.verdict || '').toUpperCase() === 'PASS';
    // A PASS counts only with every field of the requested JSON and no open finding.
    const isCompletePass =
      parsed?.verdict === 'PASS' &&
      typeof parsed.diffSha256 === 'string' &&
      typeof parsed.summaryKo === 'string' &&
      parsed.summaryKo.trim() !== '' &&
      Array.isArray(parsed.findings) &&
      parsed.findings.length === 0;
    const verdict = isCompletePass ? 'PASS' : 'REQUEST_CHANGES';
    const returnedSha = String(parsed?.diffSha256 || '').trim();
    const findings = Array.isArray(parsed?.findings)
      ? parsed.findings.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 10)
      : [];
    const summaryKo = String(parsed?.summaryKo || '').trim().slice(0, 300) || (verdict === 'PASS' ? 'ARO 독립 감사 통과' : 'ARO 수정 요청');
    const shaMatches = Boolean(expectedDiffSha256 && returnedSha === expectedDiffSha256);
    if (verdict === 'PASS' && !shaMatches) {
      return {
        verdict: 'REQUEST_CHANGES',
        diffSha256: returnedSha,
        summaryKo: 'ARO 감사 응답의 Diff SHA가 일치하지 않아 자동 머지를 차단했습니다.',
        findings: [...findings, 'DIFF_SHA_MISMATCH'],
      };
    }
    if (claimsPass && !isCompletePass) findings.push('INCOMPLETE_OR_CONTRADICTORY_PASS');
    return { verdict, diffSha256: returnedSha, summaryKo, findings };
  } catch {
    return {
      verdict: 'REQUEST_CHANGES',
      diffSha256: '',
      summaryKo: 'ARO 감사 JSON 파싱 오류로 수동 PR 검토로 전환합니다.',
      findings: ['INVALID_ARO_JSON'],
    };
  }
}

export function detectQuotaError(outputText) {
  const txt = String(outputText || '');
  return /out of credits|rate[ _-]?limit|429|RESOURCE_EXHAUSTED|quota exceeded/i.test(txt);
}

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const ANSI_OSC_RE = new RegExp(`${ESC}\\][^${BEL}]*(?:${BEL}|${ESC}\\\\)`, 'g');
const ANSI_CSI_RE = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
const CTRL_CHAR_RE = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(11)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`, 'g');
const NOISE_LINE_RE = /^[-=_*•·⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏|/\\.:,~`+\s]+$/;
const REPO_PATH_RE =
  /(?<![A-Za-z0-9_/-])((?:src|server|scripts|docs|tests|\.stitch)\/[A-Za-z0-9._/-]+\.[A-Za-z0-9]{1,8}|package\.json|README\.md|AGENTS\.md)\b/;

/**
 * Sanitizes a single stdout/stderr line from an internal VM CLI session before
 * streaming it to `/dev`: strips ANSI escapes, drops spinner/blank noise,
 * redacts bearer/API/OAuth tokens & URL credentials, and extracts safe repo paths.
 */
export function sanitizeVmSessionLine(rawLine, maxLen = 132) {
  const stripped = String(rawLine ?? '')
    .replace(ANSI_OSC_RE, '')
    .replace(ANSI_CSI_RE, '')
    .replace(CTRL_CHAR_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped.length < 4 || NOISE_LINE_RE.test(stripped)) {
    return null;
  }

  const redacted = stripped
    .replace(/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[REDACTED]:[REDACTED]@')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|re_[A-Za-z0-9_]{12,})\b/g,
      '[REDACTED]'
    )
    .replace(
      /((?:token|secret|password|passwd|api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|client_secret|oauth[_-]?code)\s*[:=]\s*["']?)([^\s"'&;,]{6,})/gi,
      '$1[REDACTED]'
    )
    .replace(/([?&]code=)(?:4\/[^\s&"']+|[^\s&"']{20,})/gi, '$1[REDACTED]');

  const pathMatch = REPO_PATH_RE.exec(redacted);
  const candidatePath = pathMatch ? pathMatch[1] : null;
  const targetRef = candidatePath && !candidatePath.includes('..') ? candidatePath.slice(0, 96) : null;

  const limit = Math.max(24, Math.min(140, Number(maxLen) || 132));
  const text = redacted.length > limit ? `${redacted.slice(0, limit - 1)}…` : redacted;
  return { text, targetRef };
}

// Public titles and activity use fixed labels only. Even a single output line
// can contain credentials, private conversation history or a full patch.
export function startJobTelemetry(job, emit) {
  const [ko, en] = job.kind === 'dev' ? ['구현 및 검증', 'Implementation and verification']
    : job.kind === 'review' ? ['검토', 'Review'] : ['응답 작성', 'Preparing reply'];
  const actors = job.kind === 'dev' ? 'exec-cto,exec-aro' : job.agentId;
  const base = ['--session', job.id, '--actors', actors, '--title-ko', ko, '--title-en', en];
  const startedAt = Date.now();
  let lastOutputAt = null;
  let lastActivity = '';
  let lines = 0;
  function track(child, stage = '') {
    const label = ['code', 'audit', 'review', 'chat', 'git', 'npm', 'gh'].includes(stage) ? stage : 'worker';
    for (const stream of ['stdout', 'stderr']) {
      const reader = createInterface({ input: child[stream], crlfDelay: Infinity });
      reader.on('line', () => {
        lastOutputAt = Date.now();
        lastActivity = `${label} ${stream}`;
        lines += 1;
      });
      reader.on('error', () => reader.close());
    }
  }

  // Serialize sends so a slow heartbeat cannot reopen a completed session.
  let pending = Promise.resolve();
  function pulse(status, details = []) {
    pending = pending.then(() => emit(['--status', status, ...base, ...details])).catch(() => {
      // Best effort, including synchronous spawn errors.
    });
    return pending;
  }
  pulse('START');
  const timer = setInterval(() => {
    const now = Date.now();
    const elapsed = Math.floor((now - startedAt) / 1000);
    const age = lastOutputAt === null ? null : Math.floor((now - lastOutputAt) / 1000);
    pulse('HEARTBEAT', [
      '--detail-ko', `${ko} · ${elapsed}초 경과 · ${age === null ? '출력 대기 중' : `${lines}줄 · ${lastActivity} ${age}초 전`}`,
      '--detail-en', `${en} · ${elapsed}s elapsed · ${age === null ? 'Waiting for output' : `${lines} lines · ${lastActivity} ${age}s ago`}`,
    ]);
  }, 45_000);
  timer.unref();
  function complete() {
    clearInterval(timer);
    return pulse('COMPLETE');
  }
  return { track, complete };
}

/**
 * Fingerprint-only token descriptor (inspired by muse-gadget-sdk token_fp.h).
 * Never returns or exposes any character of the raw secret.
 */
export function formatTokenFingerprint(rawToken) {
  const token = String(rawToken ?? '').trim();
  if (!token) {
    return { present: false, length: 0, sha256Prefix: null, label: 'missing' };
  }
  const sha256Prefix = computeSha256(token).slice(0, 12);
  return {
    present: true,
    length: token.length,
    sha256Prefix,
    label: `present len=${token.length} sha256=${sha256Prefix}`,
  };
}

/**
 * Writes a redacted, size-bounded crash report atomically (0600 temp file + fsync + rename).
 * Inspired by muse-gadget-sdk linux/error_report.py (`protocols/ERROR_REPORT.md`).
 * @param {string} reportPath
 * @param {{ reason?: string, message?: string, activeJobId?: string | null, now?: Date | string }} [opts]
 */
export function writeCrashReportAtomic(reportPath, { reason, message = '', activeJobId = null, now = new Date() } = {}) {
  const target = path.resolve(String(reportPath));
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sanitized = sanitizeVmSessionLine(String(message || reason || 'unclean_exit'), 140);
  const payload = {
    version: 1,
    reason: String(reason || 'unclean_exit').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 64) || 'unclean_exit',
    message: sanitized?.text || 'unclean_exit',
    activeJobId: activeJobId ? String(activeJobId).replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48) : null,
    at: now instanceof Date ? now.toISOString() : String(now),
  };
  const tmpPath = `${target}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(payload)}\n`, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, target);
  try {
    const dirFd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch {
    // Directory fsync is best-effort on filesystems that disallow dir fds
  }
  return payload;
}

/** Reads and validates a pending crash report without throwing on corrupt or missing files. */
export function readPendingCrashReport(reportPath) {
  try {
    const target = path.resolve(String(reportPath));
    if (!fs.existsSync(target)) return null;
    const raw = fs.readFileSync(target, 'utf8');
    if (raw.length > 4096) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.version !== 1 || typeof parsed.reason !== 'string') return null;
    const sanitized = sanitizeVmSessionLine(String(parsed.message || parsed.reason), 140);
    return {
      reason: parsed.reason.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 64) || 'unclean_exit',
      message: sanitized?.text || 'unclean_exit',
      activeJobId: typeof parsed.activeJobId === 'string'
        ? parsed.activeJobId.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48) || null
        : null,
      at: typeof parsed.at === 'string' ? parsed.at.slice(0, 40) : null,
    };
  } catch {
    return null;
  }
}

/** Clears a pending crash report once acknowledged by the server. */
export function clearCrashReport(reportPath) {
  try {
    const target = path.resolve(String(reportPath));
    if (fs.existsSync(target)) fs.unlinkSync(target);
    return true;
  } catch {
    return false;
  }
}

