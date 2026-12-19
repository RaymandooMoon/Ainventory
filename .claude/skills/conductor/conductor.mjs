#!/usr/bin/env node
// Claude-led multi-engine conductor. One command per wave; full JSON goes to a file, stdout stays short.
//
//   node .claude/skills/conductor/conductor.mjs preflight [--probe]
//   node .claude/skills/conductor/conductor.mjs delegate --engine codex --task task.md [--verify "npm run verify:quick"] [--keep]
//   node .claude/skills/conductor/conductor.mjs bench --spec .claude/skills/conductor/bench/dup-matcher/bench.json [--engines claude:opus,codex,gemini] [--keep]
//   node .claude/skills/conductor/conductor.mjs review --patch run/x.patch --task task.md --author codex [--judges claude,gemini]
//
// Exit codes: 0 ok, 1 usage or internal error, 3 a delegated patch failed verification.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const SKILL_DIR = path.dirname(new URL(import.meta.url).pathname);
const SKILL_REL = '.claude/skills/conductor';
const PLACEHOLDER_KEY = 'proxy-injected-placeholder';

// ---------------------------------------------------------------- utilities
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i += 1; }
  }
  return out;
}

// node:test treats any NODE_TEST_CONTEXT (even empty) as "already inside a test run" and skips files.
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT;
  // An adapter sets a key to undefined to remove it (e.g. drop a placeholder API key for OAuth logins).
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return env;
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

// Subscription (OAuth) logins win over the proxy placeholder key: a placeholder API key would force
// API-key auth and hide the login. Real keys in the environment are still passed through.
function codexUsesOAuth() {
  const home = process.env.CODEX_HOME || path.join(homedir(), '.codex');
  return readJson(path.join(home, 'auth.json'))?.auth_mode === 'chatgpt';
}

function geminiUsesOAuth() {
  const dir = path.join(homedir(), '.gemini');
  const type = readJson(path.join(dir, 'settings.json'))?.security?.auth?.selectedType;
  return type === 'oauth-personal' && existsSync(path.join(dir, 'oauth_creds.json'));
}

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function redact(text) {
  return String(text)
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, 'sk-***')
    .replace(/AIza[0-9A-Za-z_-]{30,}/g, 'AIza***')
    .replace(/(Bearer|x-goog-api-key:?)\s+[A-Za-z0-9._-]{12,}/gi, '$1 ***');
}

function repoRoot() {
  const r = sh('git', ['rev-parse', '--show-toplevel']);
  if (r.code !== 0) throw new Error('not inside a git repository');
  return r.stdout.trim();
}

function runId(prefix) {
  const d = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  return `${prefix}-${d}`;
}

function hashSeed(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

function seededShuffle(list, seed) {
  const a = [...list];
  let s = seed || 1;
  for (let i = a.length - 1; i > 0; i -= 1) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function lastJsonObject(text) {
  const fenced = [...String(text).matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidates = [...fenced.reverse(), String(text)];
  for (const c of candidates) {
    const start = c.indexOf('{');
    const end = c.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try { return JSON.parse(c.slice(start, end + 1)); } catch { /* try next */ }
  }
  return null;
}

// ---------------------------------------------------------------- engines
// Each adapter turns (mode, model, cwd, files) into a command. The prompt always arrives on stdin, then EOF.
const ENGINES = {
  claude: {
    bin: 'claude',
    host: 'api.anthropic.com (session-provided)',
    defaultModel: 'opus',
    command({ mode, model }) {
      const args = ['-p', '--model', model, '--output-format', 'json'];
      if (mode === 'build') args.push('--dangerously-skip-permissions', '--max-turns', '80');
      else args.push('--max-turns', '1', '--disallowedTools', 'Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Agent');
      return { args, env: { IS_SANDBOX: '1' } };
    },
    parse(stdout) {
      const j = lastJsonObject(stdout) ?? {};
      const models = Object.keys(j.modelUsage ?? {});
      const u = j.usage ?? {};
      return {
        text: j.result ?? stdout,
        model: models.join(',') || null,
        costUsd: typeof j.total_cost_usd === 'number' ? j.total_cost_usd : null,
        inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) || null,
        outputTokens: u.output_tokens ?? null,
        turns: j.num_turns ?? null,
      };
    },
  },
  codex: {
    bin: 'codex',
    host: 'api.openai.com',
    defaultModel: null,
    command({ mode, model, cwd, lastFile }) {
      const args = ['exec', '--skip-git-repo-check', '--json', '-C', cwd, '-o', lastFile];
      if (mode === 'build') args.push('--dangerously-bypass-approvals-and-sandbox');
      else args.push('--sandbox', 'read-only');
      if (model) args.push('-m', model);
      args.push('-');
      if (codexUsesOAuth()) return { args, env: { OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined } };
      return { args, env: { OPENAI_API_KEY: process.env.OPENAI_API_KEY || PLACEHOLDER_KEY, CODEX_API_KEY: process.env.CODEX_API_KEY || PLACEHOLDER_KEY } };
    },
    parse(stdout, lastFile) {
      let inputTokens = 0; let outputTokens = 0; let model = null; let turns = 0;
      for (const line of stdout.split('\n')) {
        const ev = (() => { try { return JSON.parse(line); } catch { return null; } })();
        if (!ev) continue;
        if (ev.type === 'turn.completed' && ev.usage) {
          turns += 1;
          inputTokens += ev.usage.input_tokens ?? 0;
          outputTokens += ev.usage.output_tokens ?? 0;
        }
        model = ev.model ?? ev.thread?.model ?? model;
      }
      const text = existsSync(lastFile) ? readFileSync(lastFile, 'utf8') : stdout.slice(-4000);
      return { text, model, costUsd: null, inputTokens: inputTokens || null, outputTokens: outputTokens || null, turns: turns || null };
    },
  },
  gemini: {
    bin: 'gemini',
    host: 'generativelanguage.googleapis.com',
    defaultModel: null,
    command({ mode, model }) {
      const args = ['-p', 'Follow the instructions given above.', '-o', 'json', '--skip-trust'];
      args.push('--approval-mode', mode === 'build' ? 'yolo' : 'plan');
      if (model) args.push('-m', model);
      if (geminiUsesOAuth()) return { args, env: { GEMINI_API_KEY: undefined, GOOGLE_API_KEY: undefined } };
      return { args, env: { GEMINI_API_KEY: process.env.GEMINI_API_KEY || PLACEHOLDER_KEY } };
    },
    parse(stdout) {
      const j = lastJsonObject(stdout) ?? {};
      const models = j.stats?.models ?? {};
      let inputTokens = 0; let outputTokens = 0;
      for (const m of Object.values(models)) {
        inputTokens += m?.tokens?.prompt ?? 0;
        outputTokens += m?.tokens?.candidates ?? 0;
      }
      return { text: j.response ?? stdout, model: Object.keys(models).join(',') || null, costUsd: null, inputTokens: inputTokens || null, outputTokens: outputTokens || null, turns: null };
    },
  },
};

function parseEngineRef(ref) {
  const [name, ...rest] = String(ref).split(':');
  const engine = ENGINES[name];
  if (!engine) throw new Error(`unknown engine "${name}" (known: ${Object.keys(ENGINES).join(', ')})`);
  const model = rest.join(':') || engine.defaultModel;
  return { name, model, label: model ? `${name}:${model}` : name, engine };
}

function runEngine({ ref, mode, cwd, prompt, logDir, timeoutSec }) {
  mkdirSync(logDir, { recursive: true });
  const tag = `${ref.label.replace(/[^\w.-]+/g, '_')}-${mode}`;
  const lastFile = path.join(logDir, `${tag}.last.md`);
  const { args, env } = ref.engine.command({ mode, model: ref.model, cwd, lastFile });
  writeFileSync(path.join(logDir, `${tag}.prompt.md`), prompt);
  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = ''; let stderr = ''; let timedOut = false;
    const child = spawn(ref.engine.bin, args, {
      cwd, env: cleanEnv({ ...env, CI: '1', NO_COLOR: '1' }), stdio: ['pipe', 'pipe', 'pipe'], detached: true,
    });
    const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, timeoutSec * 1000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => { stderr += `\n[spawn error] ${err.message}`; });
    child.stdin.on('error', () => { /* engine exited before reading */ });
    child.stdin.end(prompt);
    child.on('close', (code) => {
      clearTimeout(timer);
      writeFileSync(path.join(logDir, `${tag}.stdout.log`), redact(stdout));
      writeFileSync(path.join(logDir, `${tag}.stderr.log`), redact(stderr));
      const parsed = ref.engine.parse(stdout, lastFile);
      const errLine = redact((stderr.trim().split('\n').filter(Boolean).pop() ?? '')).slice(0, 200);
      resolve({ exitCode: code, timedOut, seconds: Math.round((Date.now() - started) / 1000), ...parsed, error: code === 0 ? null : (timedOut ? 'timeout' : errLine || `exit ${code}`) });
    });
  });
}

// ---------------------------------------------------------------- worktrees and checks
function createWorktree(root, dir) {
  mkdirSync(path.dirname(dir), { recursive: true });
  const r = sh('git', ['-C', root, 'worktree', 'add', '--detach', dir, 'HEAD']);
  if (r.code !== 0) throw new Error(`worktree add failed: ${r.stderr.trim()}`);
  // Engines must not see the conductor's hidden tests or reference solutions.
  rmSync(path.join(dir, SKILL_REL), { recursive: true, force: true });
  if (existsSync(path.join(root, 'node_modules'))) symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
}

function removeWorktree(root, dir) {
  rmSync(path.join(dir, 'node_modules'), { force: true });
  sh('git', ['-C', root, 'worktree', 'remove', '--force', dir]);
}

function collectDiff(dir) {
  sh('git', ['-C', dir, 'add', '-A', '--', '.', `:!${SKILL_REL}`, ':!node_modules']);
  const patch = sh('git', ['-C', dir, 'diff', '--cached', 'HEAD', '--', '.', `:!${SKILL_REL}`]).stdout;
  const files = sh('git', ['-C', dir, 'diff', '--cached', '--name-only', 'HEAD', '--', '.', `:!${SKILL_REL}`]).stdout.split('\n').filter(Boolean);
  let added = 0; let removed = 0;
  for (const line of sh('git', ['-C', dir, 'diff', '--cached', '--numstat', 'HEAD', '--', '.', `:!${SKILL_REL}`]).stdout.split('\n')) {
    const [a, d] = line.split('\t');
    added += Number(a) || 0; removed += Number(d) || 0;
  }
  return { patch, files, added, removed };
}

function nodeTest(dir, file) {
  if (!existsSync(path.join(dir, file))) return { ran: false, pass: 0, fail: 0, total: 0 };
  const r = sh('node', ['--experimental-strip-types', '--test', '--test-reporter=tap', file], { cwd: dir, env: cleanEnv(), timeout: 180000 });
  const pass = Number(/^# pass (\d+)/m.exec(r.stdout)?.[1] ?? 0);
  const fail = Number(/^# fail (\d+)/m.exec(r.stdout)?.[1] ?? 0);
  const failed = [...r.stdout.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]).filter((n) => !/^hidden:/.test(n));
  return { ran: true, pass, fail, total: pass + fail, failed: failed.slice(0, 12) };
}

function staticChecks(dir, files) {
  const lintable = files.filter((f) => /^(src|server|tests|workers)\/.*\.(t|j)sx?$/.test(f) && existsSync(path.join(dir, f)));
  const lint = lintable.length ? sh('npx', ['oxlint', '--deny-warnings', ...lintable], { cwd: dir }) : { code: 0, stdout: '' };
  const tsc = sh('npx', ['tsc', '--noEmit'], { cwd: dir, timeout: 300000 });
  return {
    lintOk: lint.code === 0,
    lintSummary: redact((lint.stdout.match(/Found \d+ warnings? and \d+ errors?/) ?? [''])[0]),
    tscOk: tsc.code === 0,
    tscErrors: tsc.stdout.split('\n').filter((l) => /error TS/.test(l)).slice(0, 5),
  };
}

// ---------------------------------------------------------------- prompts
function buildPrompt(task, label) {
  return [
    `You are the "${label}" engine working alone in an isolated git worktree (your current directory).`,
    'Complete the task below end to end: write the code, write the tests, run them, and fix failures.',
    'Rules: change files only inside this directory; do not commit or push; do not install packages;',
    'ignore repository process gates (telemetry pulse, UPM sync, humanizer, Stitch) because they are not part of this task.',
    'When you are done, reply with a summary of at most five lines.',
    '',
    '---',
    task,
  ].join('\n');
}

function judgePrompt(task, submissions) {
  const blocks = submissions.map((s) => `### Submission ${s.letter}\n\n\`\`\`diff\n${s.patch.slice(0, 60000)}\n\`\`\``).join('\n\n');
  return [
    'You are a blind code reviewer. Several engines solved the same task; their identities are hidden.',
    'Read the task spec, then review every submission strictly against it. Look for spec violations, edge cases,',
    'type-safety problems, readability, and how well the submitted tests cover the rules.',
    'Score each submission with integers 0-10 for: correctness, quality, tests.',
    'Reply with JSON only, no prose, in exactly this shape:',
    '{"scores":{"A":{"correctness":0,"quality":0,"tests":0,"issues":["short issue"]}}}',
    '',
    '## Task spec',
    task,
    '',
    '## Submissions',
    blocks,
  ].join('\n');
}

async function judgeAll({ task, entries, judges, logDir, timeoutSec, seed }) {
  // entries: [{ label, patch }]. A judge never sees a submission from its own engine family.
  const scored = Object.fromEntries(entries.map((e) => [e.label, []]));
  const judgeRuns = await Promise.all(judges.map(async (judge) => {
    const pool = entries.filter((e) => e.label.split(':')[0] !== judge.name && e.patch.trim());
    if (!pool.length) return { judge: judge.label, skipped: 'nothing to review' };
    const shuffled = seededShuffle(pool, hashSeed(`${seed}:${judge.label}`));
    const lettered = shuffled.map((e, i) => ({ ...e, letter: String.fromCharCode(65 + i) }));
    const dir = path.join(tmpdir(), `conductor-judge-${process.pid}-${judge.name}`);
    mkdirSync(dir, { recursive: true });
    const res = await runEngine({ ref: judge, mode: 'judge', cwd: dir, prompt: judgePrompt(task, lettered), logDir, timeoutSec });
    rmSync(dir, { recursive: true, force: true });
    const json = lastJsonObject(res.text);
    const map = {};
    for (const s of lettered) {
      const v = json?.scores?.[s.letter];
      if (!v) continue;
      const clamp = (n) => Math.max(0, Math.min(10, Number(n) || 0));
      const row = { judge: judge.label, correctness: clamp(v.correctness), quality: clamp(v.quality), tests: clamp(v.tests), issues: (v.issues ?? []).slice(0, 5) };
      scored[s.label].push(row);
      map[s.letter] = s.label;
    }
    return { judge: judge.label, letters: map, ok: Boolean(json), error: res.error, seconds: res.seconds };
  }));
  return { scored, judgeRuns };
}

// ---------------------------------------------------------------- commands
function cmdPreflight(args) {
  const rows = [];
  for (const [name, e] of Object.entries(ENGINES)) {
    const v = sh(e.bin, ['--version']);
    rows.push({ name, installed: v.code === 0, version: v.stdout.trim().split('\n').pop() || null, host: e.host });
  }
  if (!args.probe) return printPreflight(rows);
  return Promise.all(rows.filter((r) => r.installed).map(async (r) => {
    const ref = parseEngineRef(r.name);
    const dir = path.join(tmpdir(), `conductor-probe-${r.name}`);
    mkdirSync(dir, { recursive: true });
    const res = await runEngine({ ref, mode: 'judge', cwd: dir, prompt: 'Reply with exactly: PONG', logDir: path.join(dir, 'logs'), timeoutSec: 90 });
    r.probe = /PONG/.test(res.text) ? 'ok' : `fail: ${res.error ?? 'no PONG'}`;
    r.model = res.model;
  })).then(() => printPreflight(rows));
}

function printPreflight(rows) {
  for (const r of rows) {
    console.log(`${r.name.padEnd(7)} ${r.installed ? 'installed' : 'MISSING  '} ${String(r.version ?? '-').padEnd(22)} ${r.probe ? `probe=${r.probe}` : ''}${r.model ? ` model=${r.model}` : ''}  host=${r.host}`);
  }
  return 0;
}

async function cmdDelegate(args) {
  if (!args.engine || !args.task) throw new Error('delegate needs --engine and --task');
  const root = repoRoot();
  const ref = parseEngineRef(args.engine);
  const id = runId(`delegate-${ref.name}`);
  const runDir = path.join(root, '.conductor', 'runs', id);
  const wt = path.join(tmpdir(), 'conductor-wt', id);
  mkdirSync(runDir, { recursive: true });
  createWorktree(root, wt);
  try {
    const task = readFileSync(args.task, 'utf8');
    const res = await runEngine({ ref, mode: 'build', cwd: wt, prompt: buildPrompt(task, ref.label), logDir: runDir, timeoutSec: Number(args.timeout ?? 1800) });
    const diff = collectDiff(wt);
    writeFileSync(path.join(runDir, 'patch.diff'), diff.patch);
    const verifyCmd = String(args.verify ?? 'npm run verify:quick');
    const v = sh('bash', ['-lc', verifyCmd], { cwd: wt, env: cleanEnv(), timeout: 900000 });
    writeFileSync(path.join(runDir, 'verify.log'), redact(v.stdout + v.stderr));
    const result = { id, engine: ref.label, ...res, text: undefined, files: diff.files, added: diff.added, removed: diff.removed, verify: { cmd: verifyCmd, ok: v.code === 0 } };
    writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({ ...result, summary: res.text }, null, 2));
    console.log(`delegate ${ref.label}: ${res.error ? `ERROR ${res.error}` : 'done'} in ${res.seconds}s, ${diff.files.length} files (+${diff.added}/-${diff.removed}), verify ${v.code === 0 ? 'PASS' : 'FAIL'}`);
    console.log(`patch:  ${path.relative(root, path.join(runDir, 'patch.diff'))}`);
    console.log(`detail: ${path.relative(root, path.join(runDir, 'result.json'))}`);
    console.log(`apply:  git apply --index ${path.relative(root, path.join(runDir, 'patch.diff'))}   (after your review)`);
    return v.code === 0 && !res.error ? 0 : 3;
  } finally {
    if (!args.keep) removeWorktree(root, wt);
  }
}

function scoreEntry(e) {
  const hidden = e.hidden.total ? (50 * e.hidden.pass) / e.hidden.total : 0;
  const own = e.own.ran && e.own.total > 0 ? (e.own.fail === 0 ? 10 : 10 * (e.own.pass / e.own.total)) : 0;
  const lint = e.checks.lintOk ? 5 : 0;
  const tsc = e.checks.tscOk ? 5 : 0;
  const peers = e.review.length ? e.review.reduce((s, r) => s + (r.correctness + r.quality + r.tests) / 3, 0) / e.review.length : null;
  const peer = peers === null ? null : 3 * peers;
  const scope = e.outOfScope.length ? -5 : 0;
  const total = hidden + own + lint + tsc + (peer ?? 0) + scope;
  return { hidden: +hidden.toFixed(1), own: +own.toFixed(1), lint, tsc, peer: peer === null ? null : +peer.toFixed(1), scope, total: +Math.max(0, total).toFixed(1), maxWithoutPeer: peer === null ? 70 : 100 };
}

async function cmdBench(args) {
  if (!args.spec) throw new Error('bench needs --spec');
  const root = repoRoot();
  const specPath = path.resolve(args.spec);
  const specDir = path.dirname(specPath);
  const spec = JSON.parse(readFileSync(specPath, 'utf8'));
  const refs = String(args.engines ?? spec.engines.join(',')).split(',').filter(Boolean).map(parseEngineRef);
  const id = runId(`bench-${spec.id}`);
  const runDir = path.join(root, '.conductor', 'runs', id);
  mkdirSync(runDir, { recursive: true });
  const task = readFileSync(path.join(specDir, spec.taskFile), 'utf8');
  const timeoutSec = Number(args.timeout ?? spec.timeoutSec ?? 1800);

  const entries = await Promise.all(refs.map(async (ref) => {
    const wt = path.join(tmpdir(), 'conductor-wt', id, ref.label.replace(/[^\w.-]+/g, '_'));
    createWorktree(root, wt);
    try {
      const res = await runEngine({ ref, mode: 'build', cwd: wt, prompt: buildPrompt(task, ref.label), logDir: runDir, timeoutSec });
      const diff = collectDiff(wt);
      writeFileSync(path.join(runDir, `${ref.label.replace(/[^\w.-]+/g, '_')}.patch`), diff.patch);
      const outOfScope = diff.files.filter((f) => !spec.allowedFiles.includes(f));
      const own = nodeTest(wt, spec.ownTestFile);
      const checks = staticChecks(wt, diff.files);
      const hiddenDest = path.join('tests', 'unit', '__hidden__');
      mkdirSync(path.join(wt, hiddenDest), { recursive: true });
      const hidden = { pass: 0, fail: 0, total: 0, failed: [] };
      for (const f of spec.hiddenTests) {
        copyFileSync(path.join(specDir, f), path.join(wt, hiddenDest, path.basename(f)));
        const r = nodeTest(wt, path.join(hiddenDest, path.basename(f)));
        hidden.pass += r.pass; hidden.fail += r.fail; hidden.total += r.total; hidden.failed.push(...(r.failed ?? []));
      }
      if (!hidden.total) hidden.total = spec.hiddenTestCount ?? 0;
      return { label: ref.label, run: { ...res, text: res.text?.slice(0, 1500) }, files: diff.files, added: diff.added, removed: diff.removed, outOfScope, own, checks, hidden, patch: diff.patch, review: [] };
    } finally {
      if (!args.keep) removeWorktree(root, wt);
    }
  }));

  if (spec.judge !== false && !args['no-judge']) {
    const judges = (args.judges ? String(args.judges).split(',') : refs.map((r) => r.label)).map(parseEngineRef);
    const { scored, judgeRuns } = await judgeAll({ task, entries, judges, logDir: runDir, timeoutSec: 600, seed: id });
    for (const e of entries) e.review = scored[e.label] ?? [];
    writeFileSync(path.join(runDir, 'judges.json'), JSON.stringify(judgeRuns, null, 2));
  }
  for (const e of entries) e.score = scoreEntry(e);
  entries.sort((a, b) => b.score.total - a.score.total);

  const results = { id, spec: spec.id, at: new Date().toISOString(), entries: entries.map(({ patch, ...rest }) => rest) };
  writeFileSync(path.join(runDir, 'results.json'), JSON.stringify(results, null, 2));
  writeFileSync(path.join(runDir, 'summary.md'), renderSummary(results));

  console.log(`bench ${spec.id}  run=${id}`);
  console.log('rank engine               total hidden own lint tsc peer  time  tokens(in/out)   error');
  entries.forEach((e, i) => {
    const s = e.score;
    const tok = `${e.run.inputTokens ?? '-'}/${e.run.outputTokens ?? '-'}`;
    console.log(`${String(i + 1).padEnd(4)} ${e.label.padEnd(20)} ${String(s.total).padStart(5)} ${`${e.hidden.pass}/${e.hidden.total}`.padStart(6)} ${String(s.own).padStart(3)} ${String(s.lint).padStart(4)} ${String(s.tsc).padStart(3)} ${String(s.peer ?? '-').padStart(4)} ${`${e.run.seconds}s`.padStart(5)}  ${tok.padEnd(15)}  ${e.run.error ?? ''}`.slice(0, 160));
  });
  console.log(`summary: ${path.relative(root, path.join(runDir, 'summary.md'))}`);
  return 0;
}

function renderSummary(results) {
  const lines = [`# Bench ${results.spec} (${results.id})`, '', '| Rank | Engine | Total | Hidden | Own tests | Lint | Types | Peer review | Time | Files |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  results.entries.forEach((e, i) => {
    const s = e.score;
    lines.push(`| ${i + 1} | ${e.label}${e.run.model ? ` (${e.run.model})` : ''} | ${s.total} | ${e.hidden.pass}/${e.hidden.total} | ${e.own.ran ? `${e.own.pass}/${e.own.total}` : 'none'} | ${s.lint ? 'pass' : 'fail'} | ${s.tsc ? 'pass' : 'fail'} | ${s.peer ?? '-'} | ${e.run.seconds}s | ${e.files.length} |`);
  });
  lines.push('', 'Scoring: hidden tests 50, own tests 10, lint 5, typecheck 5, blind peer review 30 (judges never see their own engine), -5 for files outside scope.', '');
  for (const e of results.entries) {
    lines.push(`## ${e.label}`, '');
    if (e.run.error) lines.push(`- Run error: ${e.run.error}`);
    if (e.hidden.failed?.length) lines.push(`- Failed hidden tests: ${e.hidden.failed.join('; ')}`);
    if (e.outOfScope.length) lines.push(`- Out-of-scope files: ${e.outOfScope.join(', ')}`);
    if (e.checks.tscErrors?.length) lines.push(`- Type errors: ${e.checks.tscErrors.join(' / ')}`);
    for (const r of e.review) lines.push(`- ${r.judge}: correctness ${r.correctness}, quality ${r.quality}, tests ${r.tests}${r.issues.length ? ` — ${r.issues.join('; ')}` : ''}`);
    lines.push('');
  }
  return lines.join('\n');
}

async function cmdReview(args) {
  if (!args.patch || !args.task || !args.author) throw new Error('review needs --patch, --task and --author');
  const root = repoRoot();
  const author = String(args.author).split(':')[0];
  const judges = String(args.judges ?? Object.keys(ENGINES).join(',')).split(',').map(parseEngineRef).filter((j) => j.name !== author);
  if (!judges.length) throw new Error('every judge is the author; pick another engine');
  const id = runId('review');
  const runDir = path.join(root, '.conductor', 'runs', id);
  const entries = [{ label: `${author}:submission`, patch: readFileSync(args.patch, 'utf8') }];
  const { scored, judgeRuns } = await judgeAll({ task: readFileSync(args.task, 'utf8'), entries, judges, logDir: runDir, timeoutSec: 600, seed: id });
  writeFileSync(path.join(runDir, 'review.json'), JSON.stringify({ scored, judgeRuns }, null, 2));
  for (const r of scored[entries[0].label]) console.log(`${r.judge.padEnd(18)} correctness ${r.correctness} quality ${r.quality} tests ${r.tests}  ${r.issues.slice(0, 2).join('; ')}`.slice(0, 200));
  for (const j of judgeRuns) if (!j.ok) console.log(`${j.judge}: no verdict (${j.error ?? j.skipped ?? 'unparseable'})`);
  console.log(`detail: ${path.relative(root, path.join(runDir, 'review.json'))}`);
  return 0;
}

const COMMANDS = { preflight: cmdPreflight, delegate: cmdDelegate, bench: cmdBench, review: cmdReview };

const args = parseArgs(process.argv.slice(2));
const cmd = COMMANDS[args._[0]];
if (!cmd) {
  console.error(`usage: conductor.mjs <${Object.keys(COMMANDS).join('|')}> [options]  (see ${SKILL_DIR}/SKILL.md)`);
  process.exit(1);
}
Promise.resolve(cmd(args)).then((code) => process.exit(code ?? 0)).catch((err) => {
  console.error(`conductor: ${redact(err.message)}`);
  process.exit(1);
});
