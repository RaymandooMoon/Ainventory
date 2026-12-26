#!/usr/bin/env node
/**
 * scripts/dev-hq-exec-worker.mjs
 * ---------------------------------------------------------------------------
 * Persistent Subscription-OAuth AI Worker for `ainvtry.com/dev`.
 *
 * Runs identically on:
 *   - Local Mac / PC (`scripts/setup-dev-hq-oauth-worker-local.sh`)
 *   - GCP 24/7 Compute Engine VM (`scripts/setup-dev-hq-oauth-worker-gcp.sh`)
 *   - Antigravity cloud VM (immediate live demo)
 *
 * How it works (ZERO API key billing — 100% official subscription OAuth CLIs):
 *   1. Sends periodic heartbeats + live `tri-quota` 5h/7d telemetry & CLI auth
 *      status to `/api/office-platform/v1/tenants/invtry-hq/worker/heartbeat`
 *      using dedicated `DEV_HQ_WORKER_TOKEN` (never shares `OFFICE_PLATFORM_API_KEY`).
 *   2. Claims pending AIN Talk chat/review/dev jobs atomically via `/worker/claim`.
 *   3. Chat/Review jobs: executes the assigned member's subscription CLI
 *      (CEO=OpenCode Ultra, Prism=OpenCode Ultra+Stitch, CTO=Codex Business,
 *      ARO=Claude Pro) with stripped sensitive env vars and posts the reply!
 *   4. Dev jobs:
 *      a) Creates isolated `git worktree` on `feat/ain-talk-<id>`
 *      b) CTO implements inside worktree (sensitive tokens stripped from child env)
 *      c) Runs `npm run verify:quick` + `npm run verify:secrets`
 *      d) ARO (Claude Pro, different vendor) independently audits exact `git diff` (SHA-256 bound)
 *      e) Retries CTO fix up to 2x on `REQUEST_CHANGES`
 *      f) Pushes branch + opens PR (`gh pr create`)
 *      g) Auto-merges to `main` ONLY when `evaluateAutoMergePolicy` passes (ARO PASS +
 *         diff SHA match + cross-vendor SoD + verify PASS + zero sensitive paths);
 *         otherwise raises a `/dev` 1-click Chairman approval card (`github_merge`).
 *
 * Flags:
 *   --base-url <url>        Default: DEV_HQ_BASE_URL or https://ainvtry.com
 *   --tenant <id>           Default: invtry-hq
 *   --worker-id <id>        Default: worker-<hostname>
 *   --host-label <label>    Human label shown in /dev inspector
 *   --poll-ms <ms>          Poll interval (default 3000)
 *   --once                  Process at most 1 job after heartbeat, then exit
 *   --pr-only               Never auto-merge to main (always create PR + approval card)
 *   --dry-run               Skip git push / PR / merge (for local testing)
 */

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateAutoMergePolicy } from '../server/officeWorkerCoordinator.js';
import {
  MAX_ARO_AUDIT_DIFF_CHARS,
  buildAroAuditPrompt,
  buildChatPrompt,
  buildDevImplementationPrompt,
  buildDirectCliInvocation,
  buildStrippedCliEnv,
  buildTriQuotaCliArgs,
  clearCrashReport,
  computeSha256,
  detectQuotaError,
  formatTokenFingerprint,
  hasBinaryNumstat,
  parseAroAuditVerdict,
  parseNullSeparatedPaths,
  readPendingCrashReport,
  sanitizeVmSessionLine,
  selectExecutableEngine,
  startJobTelemetry,
  writeCrashReportAtomic,
} from './dev-hq-exec-worker-lib.mjs';
import { describePrivateText, findPrivateText, gitKnownTextArgs, parsePrivateNames } from './public-text-guard.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const TRI_QUOTA_BIN = path.join(os.homedir(), '.local', 'bin', 'tri-quota');
const CRASH_REPORT_PATH = path.join(os.homedir(), '.cache', 'ainvtry-dev-hq-worker-crash.json');

function loadLocalEnvSafe() {
  for (const candidate of [path.join(REPO_ROOT, '.env.local'), path.join(os.homedir(), '.config', 'ainvtry-worker.env')]) {
    try {
      if (!fs.existsSync(candidate)) continue;
      for (const rawLine of fs.readFileSync(candidate, 'utf8').split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const k = line.slice(0, eq).trim();
        const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (k && !(k in process.env)) process.env[k] = v;
      }
    } catch {
      // ignore unreadable optional env file
    }
  }
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

loadLocalEnvSafe();
const FLAGS = parseFlags(process.argv.slice(2));
const BASE_URL = String(FLAGS['base-url'] || process.env.DEV_HQ_BASE_URL || 'https://ainvtry.com').replace(/\/+$/, '');
const TENANT_ID = String(FLAGS.tenant || process.env.DEV_HQ_TENANT_ID || 'invtry-hq').trim();
const WORKER_TOKEN = String(process.env.DEV_HQ_WORKER_TOKEN || '').trim();
const WORKER_ID = String(FLAGS['worker-id'] || process.env.DEV_HQ_WORKER_ID || `worker-${os.hostname().slice(0, 20)}`).replace(/[^a-zA-Z0-9_-]/g, '-');
const HOST_LABEL = String(FLAGS['host-label'] || process.env.DEV_HQ_WORKER_LABEL || `${os.hostname()} (OAuth)`).slice(0, 60);
const POLL_MS = Math.max(1000, Math.min(30_000, Number(FLAGS['poll-ms'] || process.env.DEV_HQ_WORKER_POLL_MS || 3000) || 3000));
const RUN_ONCE = Boolean(FLAGS.once);
const PR_ONLY = Boolean(FLAGS['pr-only'] || process.env.DEV_HQ_WORKER_PR_ONLY === '1');
const DRY_RUN = Boolean(FLAGS['dry-run']);
const ENABLE_DEV_JOBS = Boolean(FLAGS['enable-dev-jobs'] || process.env.DEV_HQ_WORKER_ENABLE_DEV === '1');
const CODER_USER = String(FLAGS['coder-user'] || process.env.DEV_HQ_WORKER_CODER_USER || '')
  .replace(/[^a-zA-Z0-9_-]/g, '')
  .slice(0, 32);

if (!WORKER_TOKEN) {
  console.error('ERROR: DEV_HQ_WORKER_TOKEN is required in environment or .env.local.');
  process.exit(1);
}

const runtimeEngineOverrides = {};
let activeJobId = null;
let stopRequested = false;

process.on('SIGINT', () => {
  stopRequested = true;
});
process.on('SIGTERM', () => {
  stopRequested = true;
});

function workerApi(subPath, body = null) {
  const url = `${BASE_URL}/api/office-platform/v1/tenants/${encodeURIComponent(TENANT_ID)}${subPath}`;
  const headers = {
    Accept: 'application/json',
    'x-dev-hq-worker-token': WORKER_TOKEN,
  };
  const init = { method: body ? 'POST' : 'GET', headers };
  if (body) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  // A result that the server could not save (503) is sent again; the server never records it twice.
  const send = async (triesLeft) => {
    const res = await fetch(url, init);
    if (res.status !== 503 || triesLeft === 0) return res;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return send(triesLeft - 1);
  };
  return send(subPath.endsWith('/complete') ? 3 : 0).then(async (res) => {
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Worker API ${subPath} HTTP ${res.status}: ${json.error || json.code || 'error'}`);
    }
    return json;
  });
}

// The claim loop executes one job at a time.
let jobTelemetry = null;

function emitAgentPulse(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(REPO_ROOT, 'scripts', 'agent-pulse.mjs'), ...args],
      { cwd: REPO_ROOT, stdio: 'ignore', timeout: 8000 });
    child.once('error', resolve);
    child.once('close', resolve);
  });
}

function probeLocalAuthAndQuota() {
  const engines = {
    opencode: { loggedIn: false, tier: 'OFFLINE', fiveHourRemainingPct: null, sevenDayRemainingPct: null, resetLabel: null, note: null },
    codex: { loggedIn: false, tier: 'OFFLINE', fiveHourRemainingPct: null, sevenDayRemainingPct: null, resetLabel: null, note: null },
    claude: { loggedIn: false, tier: 'OFFLINE', fiveHourRemainingPct: null, sevenDayRemainingPct: null, resetLabel: null, note: null },
  };

  try {
    const oc = spawnSync('opencode', ['auth', 'list'], { encoding: 'utf8', timeout: 6000 });
    const ocOut = `${oc.stdout || ''}\n${oc.stderr || ''}`;
    engines.opencode.loggedIn = oc.status === 0 && /Google AI Ultra|stored/i.test(ocOut);
    engines.opencode.tier = engines.opencode.loggedIn ? 'GREEN' : 'OFFLINE';
  } catch {
    engines.opencode.loggedIn = false;
  }

  try {
    const cc = execFileSync('claude', ['auth', 'status'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 6000 });
    const parsed = JSON.parse(cc || '{}');
    engines.claude.loggedIn = Boolean(parsed.loggedIn);
    engines.claude.tier = engines.claude.loggedIn ? 'UNPROBED' : 'OFFLINE';
  } catch {
    engines.claude.loggedIn = false;
  }

  try {
    const cx = spawnSync('codex', ['login', 'status'], { encoding: 'utf8', timeout: 6000 });
    const cxOut = `${cx.stdout || ''}\n${cx.stderr || ''}`;
    engines.codex.loggedIn = cx.status === 0 && /Logged in/i.test(cxOut);
    engines.codex.tier = engines.codex.loggedIn ? 'UNPROBED' : 'OFFLINE';
  } catch {
    engines.codex.loggedIn = false;
  }

  if (fs.existsSync(TRI_QUOTA_BIN)) {
    try {
      const raw = execFileSync(TRI_QUOTA_BIN, ['report', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 });
      const report = JSON.parse(raw || '{}');
      if (engines.claude.loggedIn && report.claude) {
        engines.claude.tier = report.claude.tier || engines.claude.tier;
        engines.claude.fiveHourRemainingPct = report.claude.fiveHour?.remainingPct ?? null;
        engines.claude.sevenDayRemainingPct = report.claude.sevenDay?.remainingPct ?? null;
        engines.claude.resetLabel = report.claude.fiveHour?.resetLabel || null;
      }
      if (engines.codex.loggedIn && report.codex) {
        engines.codex.tier = report.codex.tier || engines.codex.tier;
        engines.codex.fiveHourRemainingPct = report.codex.fiveHour?.remainingPct ?? null;
        engines.codex.sevenDayRemainingPct = report.codex.sevenDay?.remainingPct ?? null;
        engines.codex.resetLabel = report.codex.fiveHour?.resetLabel || null;
      }
      if (engines.opencode.loggedIn && report.opencode) {
        engines.opencode.tier = report.opencode.tier || engines.opencode.tier;
      }
    } catch {
      // keep auth-only probe
    }
  }

  // Apply recent runtime RED overrides (e.g., Codex out-of-credits within last 15m)
  const now = Date.now();
  for (const [cli, ov] of Object.entries(runtimeEngineOverrides)) {
    if (engines[cli] && ov && now < ov.untilMs) {
      engines[cli].tier = ov.tier;
      engines[cli].note = ov.note;
    }
  }

  return engines;
}

function wrapCommandForUser(cmd, args, runAsUser) {
  if (!runAsUser) return { cmd, args };
  return { cmd: 'sudo', args: ['-n', '-u', runAsUser, '--', cmd, ...args] };
}

function createLineForwarder(onLine) {
  if (typeof onLine !== 'function') {
    return { push: () => {}, flush: () => {} };
  }
  let buf = '';
  return {
    push(chunkText) {
      buf += chunkText;
      const parts = buf.split(/\r\n|\n|\r/);
      buf = parts.pop() ?? '';
      for (const line of parts) {
        if (line) onLine(line);
      }
      if (buf.length > 1024) {
        onLine(buf);
        buf = '';
      }
    },
    flush() {
      if (buf.trim()) {
        onLine(buf);
      }
      buf = '';
    },
  };
}

function createSessionLogStreamer({
  jobId,
  agentId,
  engineId,
  action = 'VM_SESSION',
  projectArea = 'codebase',
  minIntervalMs = 2200,
}) {
  let lastSentAt = 0;
  let lastSentText = '';
  let pendingItem = null;
  let timer = null;
  let closed = false;
  let chain = Promise.resolve();

  const enqueuePost = (item) => {
    if (!item || !item.text || item.text === lastSentText) return;
    lastSentAt = Date.now();
    lastSentText = item.text;
    chain = chain
      .then(() =>
        workerApi(`/worker/jobs/${encodeURIComponent(jobId)}/progress`, {
          workerId: WORKER_ID,
          agentId: item.agentId || agentId,
          phase: `vm-${Date.now().toString(36)}`,
          stepLabel: item.stepLabel || item.text.slice(0, 76),
          bodyKo: item.text,
          postToAinTalk: false,
          source: 'vm-session',
          activityAction: item.action || action,
          modelId: item.engineId || engineId,
          projectArea: item.projectArea || projectArea,
          targetRef: item.targetRef || null,
        })
      )
      .catch(() => {
        // Non-fatal: live VM log streaming never interrupts job execution
      });
  };

  const drainPending = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!pendingItem) return;
    const item = pendingItem;
    pendingItem = null;
    enqueuePost(item);
  };

  return {
    emit(rawLine, overrides = {}) {
      if (closed) return;
      const clean = sanitizeVmSessionLine(rawLine);
      if (!clean) return;
      const item = {
        text: clean.text,
        targetRef: overrides.targetRef ?? clean.targetRef,
        stepLabel: overrides.stepLabel || clean.text.slice(0, 76),
        agentId: overrides.agentId || agentId,
        engineId: overrides.engineId || engineId,
        action: overrides.action || action,
        projectArea: overrides.projectArea || projectArea,
      };
      const elapsed = Date.now() - lastSentAt;
      if (elapsed >= minIntervalMs) {
        pendingItem = null;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        enqueuePost(item);
      } else {
        pendingItem = item;
        if (!timer) {
          timer = setTimeout(drainPending, Math.max(250, minIntervalMs - elapsed));
          timer.unref();
        }
      }
    },
    emitStatus(stepLabel, bodyKo, overrides = {}) {
      if (closed) return;
      const clean = sanitizeVmSessionLine(bodyKo || stepLabel);
      if (!clean) return;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      pendingItem = null;
      enqueuePost({
        text: clean.text,
        targetRef: overrides.targetRef ?? clean.targetRef,
        stepLabel: String(stepLabel || clean.text).slice(0, 76),
        agentId: overrides.agentId || agentId,
        engineId: overrides.engineId || engineId,
        action: overrides.action || action,
        projectArea: overrides.projectArea || projectArea,
      });
    },
    async flush() {
      drainPending();
      closed = true;
      await chain;
    },
  };
}

function runTriQuotaEngine(
  engineSpec,
  { mode, prompt, cwd, timeoutSec = 180, allowStitch = false, runAsUser = '', onStreamLine = null }
) {
  return new Promise((resolve) => {
    const useTriQuota = !runAsUser && fs.existsSync(TRI_QUOTA_BIN);
    const tmpOut = useTriQuota
      ? path.join(os.tmpdir(), `ainvtry-wout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`)
      : null;
    const direct = useTriQuota ? null : buildDirectCliInvocation(engineSpec, { mode, prompt });
    const rawCmd = useTriQuota ? TRI_QUOTA_BIN : direct.cmd;
    const rawArgs = useTriQuota
      ? buildTriQuotaCliArgs(engineSpec, { mode, prompt, outPath: tmpOut, timeoutSec })
      : direct.args;
    const wrapped = wrapCommandForUser(rawCmd, rawArgs, runAsUser);
    const env = buildStrippedCliEnv(process.env, { allowStitch });
    const child = spawn(wrapped.cmd, wrapped.args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    jobTelemetry?.track(child, mode);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const outFwd = createLineForwarder(onStreamLine);
    const errFwd = createLineForwarder(onStreamLine);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    }, Math.max(30, timeoutSec) * 1000);
    child.stdout.on('data', (c) => {
      const chunk = c.toString('utf8');
      stdout += chunk;
      outFwd.push(chunk);
    });
    child.stderr.on('data', (c) => {
      const chunk = c.toString('utf8');
      stderr += chunk;
      errFwd.push(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, code: 127, text: '', stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      outFwd.flush();
      errFwd.flush();
      let text = '';
      try {
        if (tmpOut && fs.existsSync(tmpOut)) {
          text = fs.readFileSync(tmpOut, 'utf8').trim();
          fs.unlinkSync(tmpOut);
        }
      } catch {
        // ignore temp cleanup failure
      }
      if (!text) text = stdout.trim();
      const combined = `${text}\n${stderr}`;
      const exitCode = timedOut ? 124 : (code ?? 1);
      if (exitCode !== 0 && detectQuotaError(combined)) {
        runtimeEngineOverrides[engineSpec.cli] = {
          tier: 'RED',
          note: 'quota_or_credits_exhausted',
          untilMs: Date.now() + 15 * 60_000,
        };
      }
      resolve({ ok: exitCode === 0, code: exitCode, text, stderr: stderr.trim() });
    });
  });
}

function runCommandAsync(
  cmd,
  args,
  { cwd, timeoutMs = 180_000, stripSecrets = false, trimStdout = true, runAsUser = '', onStreamLine = null } = {}
) {
  return new Promise((resolve) => {
    const wrapped = wrapCommandForUser(cmd, args, runAsUser);
    const child = spawn(wrapped.cmd, wrapped.args, {
      cwd,
      env: stripSecrets ? buildStrippedCliEnv(process.env, { allowStitch: false }) : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    jobTelemetry?.track(child, cmd);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const outFwd = createLineForwarder(onStreamLine);
    const errFwd = createLineForwarder(onStreamLine);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    }, Math.max(5000, timeoutMs));
    child.stdout.on('data', (c) => {
      const chunk = c.toString('utf8');
      stdout += chunk;
      outFwd.push(chunk);
    });
    child.stderr.on('data', (c) => {
      const chunk = c.toString('utf8');
      stderr += chunk;
      errFwd.push(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, code: 127, stdout: '', stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      outFwd.flush();
      errFwd.flush();
      const exitCode = timedOut ? 124 : (code ?? 1);
      resolve({
        ok: exitCode === 0,
        code: exitCode,
        stdout: trimStdout ? stdout.trim() : stdout,
        stderr: stderr.trim(),
      });
    });
  });
}

function runGitNoHooks(args, opts = {}) {
  return runCommandAsync(
    'git',
    ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.sshCommand=/bin/false', ...args],
    opts
  );
}

// Keep the DB job lease and the online state fresh every 20s while a job runs.
function startLeaseHeartbeat() {
  const timer = setInterval(() => {
    void sendHeartbeat().catch(() => {});
  }, 20_000);
  timer.unref();
  return timer;
}

async function handleChatOrReviewJob(job, engineStates) {
  const nicknameMap = {
    'exec-ceo': { nickname: 'Anchor', role: 'CEO' },
    'exec-aro': { nickname: 'Mirror', role: 'ARO' },
    'exec-cto': { nickname: 'Forge', role: 'CTO' },
    'dept-cto-stitch': { nickname: 'Prism', role: 'DESIGN' },
  };
  const meta = nicknameMap[job.agentId] || { nickname: job.agentId, role: 'AI' };
  const allowStitch = job.agentId === 'dept-cto-stitch' || job.agentId === 'exec-ceo';
  const projectArea = job.agentId === 'dept-cto-stitch' ? 'stitch' : 'codebase';
  const prompt = buildChatPrompt({
    agentId: job.agentId,
    nickname: meta.nickname,
    role: meta.role,
    roomId: job.roomId,
    userMessage: job.promptText,
    roomHistory: job.payload?.roomHistory || [],
  });

  let selected = selectExecutableEngine(job.assignedEngine, engineStates, { mode: job.kind === 'review' ? 'audit' : 'chat' });
  const streamer = createSessionLogStreamer({
    jobId: job.id,
    agentId: job.agentId,
    engineId: selected.engineId,
    action: job.kind === 'review' ? 'VM_AUDIT' : 'VM_CHAT',
    projectArea,
  });

  jobTelemetry = startJobTelemetry(job, emitAgentPulse);
  const leaseHeartbeatTimer = startLeaseHeartbeat();
  try {
    streamer.emitStatus(
      `${meta.nickname} VM 세션 시작`,
      `${meta.nickname}가 ${selected.label} 세션으로 요청을 확인 중입니다.`,
      { engineId: selected.engineId }
    );
    let run = await runTriQuotaEngine(selected, {
      mode: job.kind === 'review' ? 'review' : 'chat',
      prompt,
      cwd: REPO_ROOT,
      timeoutSec: 150,
      allowStitch,
      onStreamLine: (line) => streamer.emit(line, { engineId: selected.engineId }),
    });

    // Immediate automatic fallback if first choice hit RED / out of credits
    if (!run.ok && detectQuotaError(`${run.text}\n${run.stderr}`)) {
      const refreshed = probeLocalAuthAndQuota();
      const retryEngine = selectExecutableEngine(job.assignedEngine, refreshed, {
        mode: job.kind === 'review' ? 'audit' : 'chat',
        preferDifferentFromVendor: selected.vendor,
      });
      if (retryEngine.engineId !== selected.engineId) {
        selected = retryEngine;
        streamer.emitStatus(
          `${meta.nickname} 엔진 폴백`,
          `쿼터 한도로 ${selected.label} 세션으로 자동 전환해 재실행합니다.`,
          { engineId: selected.engineId }
        );
        run = await runTriQuotaEngine(selected, {
          mode: job.kind === 'review' ? 'review' : 'chat',
          prompt,
          cwd: REPO_ROOT,
          timeoutSec: 150,
          allowStitch,
          onStreamLine: (line) => streamer.emit(line, { engineId: selected.engineId }),
        });
      }
    }

    await streamer.flush();

    if (!run.ok || !run.text) {
      await workerApi(`/worker/jobs/${encodeURIComponent(job.id)}/complete`, {
        workerId: WORKER_ID,
        status: 'failed',
        result: {
          agentId: job.agentId,
          engineUsed: selected.engineId,
          replyKo: `${meta.nickname} 구독 CLI(${selected.engineId}) 실행 중 일시 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.`,
          headlineKo: `구독 CLI 응답 오류 (${selected.engineId})`,
        },
      });
      return;
    }

    const prefix = selected.fallbackUsed ? `[${selected.label} 자동 폴백] ` : '';
    const replyKo = `${prefix}${run.text}`.slice(0, 1380);
    await workerApi(`/worker/jobs/${encodeURIComponent(job.id)}/complete`, {
      workerId: WORKER_ID,
      status: 'completed',
      result: {
        agentId: job.agentId,
        engineUsed: selected.engineId,
        replyKo,
        replyEn: replyKo,
        headlineKo: `${meta.nickname} (${selected.label}) 응답 완료`,
      },
    });
  } finally {
    clearInterval(leaseHeartbeatTimer);
    await streamer.flush().catch(() => {});
    await jobTelemetry.complete();
    jobTelemetry = null;
  }
}

async function handleDevJob(job, engineStates) {
  const allowUnsafeSingleUser = Boolean(FLAGS['unsafe-single-user-dev']);
  if (!ENABLE_DEV_JOBS || (!CODER_USER && !allowUnsafeSingleUser)) {
    await workerApi(`/worker/jobs/${encodeURIComponent(job.id)}/complete`, {
      workerId: WORKER_ID,
      status: 'failed',
      result: {
        agentId: 'exec-aro',
        engineUsed: 'policy-guard',
        replyKo:
          '개발 작업을 시작하지 못했습니다. 보안 격리 정책상 현재 워커는 채팅·리뷰 전용 모드입니다. 실개발·Push를 활성화하려면 격리된 GCP VM에서 `--enable-dev-jobs --coder-user=ainvtry-coder`로 실행해 주세요.',
        replyEn:
          'The development task did not start. This worker only handles chat and reviews. To turn development on, run it on the isolated GCP VM with `--enable-dev-jobs --coder-user=ainvtry-coder`.',
        headlineKo: '개발 작업 시작 못 함 (격리 coder 계정 필요)',
      },
    });
    return;
  }

  const branchName = `feat/ain-talk-${job.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const untrustedBase = path.join(os.tmpdir(), 'ainvtry-coder-jobs');
  const untrustedDir = path.join(untrustedBase, job.id);
  const trustedBase = path.join(os.tmpdir(), 'ainvtry-trusted-stage');
  const trustedDir = path.join(trustedBase, job.id);
  const emptyAuditDir = path.join(os.tmpdir(), `ainvtry-aro-empty-${job.id}`);
  fs.mkdirSync(untrustedBase, { recursive: true, mode: 0o1777 });
  fs.mkdirSync(trustedBase, { recursive: true, mode: 0o700 });
  fs.mkdirSync(emptyAuditDir, { recursive: true, mode: 0o700 });

  const profiles = job.payload?.profiles || {};
  const ctoAssigned = profiles['exec-cto']?.modelId || 'codex:gpt-6.3-astra';
  const aroAssigned = profiles['exec-aro']?.modelId || 'claude:sonnet';

  const postProgress = async (
    agentId,
    phase,
    stepLabel,
    bodyKo,
    { activityAction = 'VM_SESSION', modelId = null, projectArea = 'codebase', targetRef = null } = {}
  ) => {
    try {
      await workerApi(`/worker/jobs/${encodeURIComponent(job.id)}/progress`, {
        workerId: WORKER_ID,
        agentId,
        phase,
        stepLabel,
        bodyKo,
        source: 'vm-session',
        activityAction,
        modelId,
        projectArea,
        targetRef,
      });
    } catch {
      // non-fatal progress log
    }
  };

  jobTelemetry = startJobTelemetry(job, emitAgentPulse);
  const leaseHeartbeatTimer = startLeaseHeartbeat();

  try {
    // 1. Fetch latest main in REPO_ROOT and export a clean git bundle (zero .env/secrets) for the isolated coder
    await runGitNoHooks(['fetch', 'origin', 'main'], { cwd: REPO_ROOT, timeoutMs: 30_000 });
    const originUrlRes = await runGitNoHooks(['remote', 'get-url', 'origin'], { cwd: REPO_ROOT });
    const trustedOriginUrl = originUrlRes.ok ? originUrlRes.stdout : '';
    const hasOriginMain = (await runGitNoHooks(['rev-parse', '--verify', 'origin/main'], { cwd: REPO_ROOT })).ok;
    const baseRef = hasOriginMain ? 'origin/main' : 'HEAD';
    const baseShaRes = await runGitNoHooks(['rev-parse', baseRef], { cwd: REPO_ROOT });
    if (!baseShaRes.ok || !baseShaRes.stdout) {
      throw new Error(`Failed to resolve base SHA: ${baseShaRes.stderr}`);
    }
    const baseSha = baseShaRes.stdout;

    const bundlePath = path.join(untrustedBase, `${job.id}.bundle`);
    const bundleRes = await runGitNoHooks(['bundle', 'create', bundlePath, baseRef], {
      cwd: REPO_ROOT,
      timeoutMs: 60_000,
    });
    if (!bundleRes.ok) {
      throw new Error(`Failed to create isolated git bundle: ${bundleRes.stderr}`);
    }
    fs.chmodSync(bundlePath, 0o644);

    // Clone untrusted workspace AS CODER_USER (never as ainvtry-worker) directly from the clean bundle
    const cloneUntrusted = await runGitNoHooks(['clone', bundlePath, untrustedDir], {
      cwd: untrustedBase,
      timeoutMs: 60_000,
      stripSecrets: true,
      runAsUser: CODER_USER,
    });
    if (!cloneUntrusted.ok) {
      throw new Error(`Isolated coder clone failed: ${cloneUntrusted.stderr}`);
    }
    await runGitNoHooks(['checkout', '-B', branchName, baseSha], {
      cwd: untrustedDir,
      stripSecrets: true,
      runAsUser: CODER_USER,
    });
    await runGitNoHooks(['remote', 'remove', 'origin'], {
      cwd: untrustedDir,
      stripSecrets: true,
      runAsUser: CODER_USER,
    });
    try {
      fs.unlinkSync(bundlePath);
    } catch {
      // non-fatal bundle cleanup
    }

    // Install dependencies inside coder-owned workspace (or shared read-only /opt/ainvtry-coder-deps if provisioned)
    const sharedDeps = '/opt/ainvtry-coder-deps/node_modules';
    if (fs.existsSync(sharedDeps)) {
      await runCommandAsync('ln', ['-s', sharedDeps, path.join(untrustedDir, 'node_modules')], {
        cwd: untrustedDir,
        stripSecrets: true,
        runAsUser: CODER_USER,
      });
    } else if (!CODER_USER && fs.existsSync(path.join(REPO_ROOT, 'node_modules'))) {
      fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(untrustedDir, 'node_modules'), 'dir');
    } else {
      await runCommandAsync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
        cwd: untrustedDir,
        timeoutMs: 180_000,
        stripSecrets: true,
        runAsUser: CODER_USER,
      });
    }

    let aroFeedback = '';
    let implementerSpec = selectExecutableEngine(ctoAssigned, engineStates, { mode: 'code' });
    let auditorSpec = selectExecutableEngine(aroAssigned, engineStates, {
      mode: 'audit',
      preferDifferentFromVendor: implementerSpec.vendor,
    });
    let aroAudit = null;
    let verifyPassed = false;
    let secretsPassed = false;
    let changedFiles = [];
    let actualDiffSha256 = '';
    let headSha = baseSha;
    let diffTruncated = false;
    let hasBinaryFiles = false;
    // The repository is public and chairman messages never are, whatever the room.
    // The model summaries can echo the directive, so they stay out of GitHub too.
    const commitMsg = `feat(dev-hq): 개발 작업 / Development task [job:${job.id}]`;

    // 2. Untrusted CTO implements -> exports plain-text patch -> Trusted worker applies patch to fresh clean clone -> ARO audits from EMPTY dir
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const freshStates = probeLocalAuthAndQuota();
      implementerSpec = selectExecutableEngine(ctoAssigned, freshStates, { mode: 'code' });
      await postProgress(
        'exec-cto',
        `implement-${attempt}`,
        `CTO 구현 #${attempt} (${implementerSpec.label})`,
        `[${attempt}/2] Forge(CTO)가 ${implementerSpec.label} 엔진으로 격리 클론(\`${branchName}\`)에서 구현을 진행 중입니다.`,
        { activityAction: 'VM_CODE', modelId: implementerSpec.engineId }
      );

      const devPrompt = buildDevImplementationPrompt({
        jobId: job.id,
        agentId: 'exec-cto',
        nickname: 'Forge',
        promptText: job.promptText,
        feedbackFromAro: aroFeedback,
      });
      const codeStreamer = createSessionLogStreamer({
        jobId: job.id,
        agentId: 'exec-cto',
        engineId: implementerSpec.engineId,
        action: 'VM_CODE',
        projectArea: 'codebase',
      });
      await runTriQuotaEngine(implementerSpec, {
        mode: 'code',
        prompt: devPrompt,
        cwd: untrustedDir,
        timeoutSec: 420,
        allowStitch: false,
        runAsUser: CODER_USER,
        onStreamLine: (line) => codeStreamer.emit(line),
      });
      await codeStreamer.flush();

      // Run untrusted git add + diff extraction STRICTLY as CODER_USER with stripped env (worker never runs git with secrets in untrustedDir!)
      const uAdd = await runGitNoHooks(['add', '-A'], {
        cwd: untrustedDir,
        stripSecrets: true,
        runAsUser: CODER_USER,
      });
      if (!uAdd.ok) throw new Error(`Untrusted git add failed: ${uAdd.stderr}`);
      await runGitNoHooks(['reset', '--', 'node_modules'], {
        cwd: untrustedDir,
        stripSecrets: true,
        runAsUser: CODER_USER,
      });

      const uNumstat = await runGitNoHooks(['diff', '--numstat', '--no-renames', baseSha], {
        cwd: untrustedDir,
        stripSecrets: true,
        runAsUser: CODER_USER,
        trimStdout: false,
      });
      if (!uNumstat.ok) throw new Error(`Untrusted diff numstat failed: ${uNumstat.stderr}`);
      hasBinaryFiles = hasBinaryNumstat(uNumstat.stdout);

      const uPatchRes = await runGitNoHooks(['diff', '--no-ext-diff', '--no-textconv', '--no-renames', baseSha], {
        cwd: untrustedDir,
        timeoutMs: 30_000,
        stripSecrets: true,
        runAsUser: CODER_USER,
        trimStdout: false,
      });
      if (!uPatchRes.ok || !uPatchRes.stdout) {
        throw new Error('구현 단계에서 변경된 패치가 없습니다.');
      }

      // Run verify:quick + verify:secrets STRICTLY as CODER_USER with stripped env
      await postProgress(
        'exec-cto',
        `verify-${attempt}`,
        `정적/단위 검증 #${attempt}`,
        `격리 환경에서 \`npm run verify:quick\` 및 \`verify:secrets\` 검증을 실행합니다.`,
        { activityAction: 'VM_VERIFY', modelId: implementerSpec.engineId }
      );
      const verifyStreamer = createSessionLogStreamer({
        jobId: job.id,
        agentId: 'exec-cto',
        engineId: implementerSpec.engineId,
        action: 'VM_VERIFY',
        projectArea: 'codebase',
      });
      const verifyQuick = await runCommandAsync('npm', ['run', 'verify:quick'], {
        cwd: untrustedDir,
        timeoutMs: 180_000,
        stripSecrets: true,
        runAsUser: CODER_USER,
        onStreamLine: (line) => verifyStreamer.emit(line),
      });
      verifyPassed = verifyQuick.ok;
      const verifySecrets = await runCommandAsync('npm', ['run', 'verify:secrets'], {
        cwd: untrustedDir,
        timeoutMs: 60_000,
        stripSecrets: true,
        runAsUser: CODER_USER,
        onStreamLine: (line) => verifyStreamer.emit(line),
      });
      secretsPassed = verifySecrets.ok;
      await verifyStreamer.flush();

      // C4 Patch-Only Clean-Repo Handoff: rebuild a brand-new trusted clone from REPO_ROOT & apply ONLY the plain-text patch
      if (fs.existsSync(trustedDir)) {
        fs.rmSync(trustedDir, { recursive: true, force: true });
      }
      const tClone = await runGitNoHooks(['clone', '--no-hardlinks', '--no-tags', REPO_ROOT, trustedDir], {
        cwd: trustedBase,
        timeoutMs: 60_000,
      });
      if (!tClone.ok) throw new Error(`Trusted staging clone failed: ${tClone.stderr}`);
      const tCheckout = await runGitNoHooks(['checkout', '-B', branchName, baseSha], { cwd: trustedDir });
      if (!tCheckout.ok) throw new Error(`Trusted checkout failed: ${tCheckout.stderr}`);

      const patchFile = path.join(trustedBase, `${job.id}-attempt-${attempt}.patch`);
      fs.writeFileSync(patchFile, uPatchRes.stdout, { encoding: 'utf8', mode: 0o600 });
      const applyRes = await runGitNoHooks(['apply', '--index', '--whitespace=nowarn', patchFile], {
        cwd: trustedDir,
        timeoutMs: 30_000,
      });
      try {
        fs.unlinkSync(patchFile);
      } catch {
        // non-fatal cleanup
      }
      if (!applyRes.ok) {
        throw new Error(`Trusted git apply rejected patch (possible malformed/binary/.git path): ${applyRes.stderr}`);
      }

      const tCommit = await runGitNoHooks(
        [
          '-c',
          'user.name=iNVTRY CTO Forge',
          '-c',
          'user.email=dev-hq@ainvtry.com',
          'commit',
          '--no-verify',
          '-m',
          commitMsg,
        ],
        { cwd: trustedDir }
      );
      if (!tCommit.ok) throw new Error(`Trusted commit failed: ${tCommit.stderr}`);

      const headRes = await runGitNoHooks(['rev-parse', 'HEAD'], { cwd: trustedDir });
      if (!headRes.ok || !headRes.stdout) throw new Error('Failed to resolve trusted HEAD SHA');
      headSha = headRes.stdout;

      const isAncestor = (await runGitNoHooks(['merge-base', '--is-ancestor', baseSha, headSha], { cwd: trustedDir })).ok;
      if (!isAncestor) throw new Error('Trusted commit is not a clean descendant of baseSha');

      const namesRes = await runGitNoHooks(
        ['diff', '--name-only', '-z', '--no-renames', `${baseSha}..${headSha}`],
        { cwd: trustedDir, trimStdout: false }
      );
      if (!namesRes.ok) throw new Error(`Trusted diff --name-only failed: ${namesRes.stderr}`);
      changedFiles = parseNullSeparatedPaths(namesRes.stdout);
      if (changedFiles.length === 0) throw new Error('구현 단계에서 변경된 파일이 없습니다.');

      const trustedDiffRes = await runGitNoHooks(
        ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', `${baseSha}..${headSha}`],
        { cwd: trustedDir, timeoutMs: 30_000, trimStdout: false }
      );
      if (!trustedDiffRes.ok) throw new Error(`Trusted diff extraction failed: ${trustedDiffRes.stderr}`);
      actualDiffSha256 = computeSha256(trustedDiffRes.stdout);
      diffTruncated = trustedDiffRes.stdout.length > MAX_ARO_AUDIT_DIFF_CHARS;

      // C4: Run independent ARO Mirror audit strictly inside EMPTY temp dir (never inside model-controlled clone!)
      const auditStates = probeLocalAuthAndQuota();
      auditorSpec = selectExecutableEngine(aroAssigned, auditStates, {
        mode: 'audit',
        preferDifferentFromVendor: implementerSpec.vendor,
      });
      await postProgress(
        'exec-aro',
        `audit-${attempt}`,
        `ARO 독립 감사 #${attempt} (${auditorSpec.label})`,
        `Mirror(ARO)가 격리 빈 디렉토리에서 ${auditorSpec.label}로 커밋 Diff(${actualDiffSha256.slice(0, 10)}) 독립 보안·품질 감사를 수행 중입니다.`,
        { activityAction: 'VM_AUDIT', modelId: auditorSpec.engineId, targetRef: changedFiles[0] || null }
      );
      const auditPrompt = buildAroAuditPrompt({
        jobId: job.id,
        promptText: job.promptText,
        changedFiles,
        diffText: trustedDiffRes.stdout,
        diffSha256: actualDiffSha256,
      });
      const auditStreamer = createSessionLogStreamer({
        jobId: job.id,
        agentId: 'exec-aro',
        engineId: auditorSpec.engineId,
        action: 'VM_AUDIT',
        projectArea: 'codebase',
      });
      const auditRun = await runTriQuotaEngine(auditorSpec, {
        mode: 'audit',
        prompt: auditPrompt,
        cwd: emptyAuditDir,
        timeoutSec: 180,
        allowStitch: false,
        onStreamLine: (line) => auditStreamer.emit(line),
      });
      await auditStreamer.flush();
      // A run that failed or timed out may still have printed a PASS.
      aroAudit = auditRun.ok
        ? parseAroAuditVerdict(auditRun.text, actualDiffSha256)
        : {
            verdict: 'REQUEST_CHANGES',
            diffSha256: '',
            summaryKo: '감사를 마치지 못했습니다. / The audit did not finish.',
            findings: ['AUDIT_RUN_FAILED'],
          };

      if (verifyPassed && secretsPassed && aroAudit.verdict === 'PASS') {
        break;
      }

      aroFeedback = [
        !verifyPassed ? `verify:quick FAILED:\n${verifyQuick.stderr.slice(-800)}` : '',
        !secretsPassed ? `verify:secrets FAILED:\n${verifySecrets.stderr.slice(-400)}` : '',
        aroAudit.verdict !== 'PASS' ? `ARO(${auditorSpec.label}) findings:\n${aroAudit.summaryKo}\n${aroAudit.findings.join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }

    // C3: Verify trusted HEAD & committed diff match audited SHA byte-for-byte
    const finalHeadRes = await runGitNoHooks(['rev-parse', 'HEAD'], { cwd: trustedDir });
    const finalDirtyRes = await runGitNoHooks(['status', '--porcelain'], { cwd: trustedDir, trimStdout: false });
    const finalDiffRes = await runGitNoHooks(
      ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', `${baseSha}..${headSha}`],
      { cwd: trustedDir, timeoutMs: 30_000, trimStdout: false }
    );
    if (!finalHeadRes.ok || finalHeadRes.stdout !== headSha || finalDirtyRes.stdout.length > 0 || !finalDiffRes.ok) {
      throw new Error('Post-audit trusted clone integrity check failed.');
    }
    const finalDiffSha256 = computeSha256(finalDiffRes.stdout);

    const policy = evaluateAutoMergePolicy({
      changedFiles,
      implementerVendor: implementerSpec.vendor,
      auditorVendor: auditorSpec.vendor,
      aroVerdict: aroAudit?.verdict || 'REQUEST_CHANGES',
      aroDiffSha256: aroAudit?.diffSha256 || '',
      actualDiffSha256: finalDiffSha256,
      verifyPassed,
      secretsPassed,
      diffTruncated,
      hasBinaryFiles,
      allowAutoMergeFlag: job.payload?.autoMergeRequested === true && !PR_ONLY && !DRY_RUN,
    });
    const shortSha = headSha.slice(0, 7);

    if (DRY_RUN) {
      await workerApi(`/worker/jobs/${encodeURIComponent(job.id)}/complete`, {
        workerId: WORKER_ID,
        status: 'completed',
        result: {
          agentId: 'exec-ceo',
          engineUsed: `${implementerSpec.engineId} + ${auditorSpec.engineId}`,
          replyKo: `[DRY-RUN 완료] 브랜치 \`${branchName}\` (${shortSha}) · 변경 ${changedFiles.length}건 · verify=${verifyPassed ? 'PASS' : 'FAIL'} · ARO=${aroAudit?.verdict} · 자동머지 판정=${policy.allowAutoMerge ? 'ALLOW' : `PR승인(${policy.reasons.join(',')})`}`,
          headlineKo: `DRY-RUN 완료 (${shortSha})`,
        },
      });
      return;
    }

    if (!trustedOriginUrl) {
      throw new Error('Trusted origin remote URL is not configured in REPO_ROOT.');
    }

    // The repository is public: the patch must not carry the directive's words, an address or a signed link.
    const privateKinds = await findPrivateText({
      diffText: finalDiffRes.stdout,
      paths: changedFiles,
      ownerNames: parsePrivateNames(process.env.PRIVATE_NAMES),
      privateTexts: [job.promptText],
      isKnown: async (text) => (await runGitNoHooks(gitKnownTextArgs(text, baseSha), { cwd: trustedDir })).ok,
    });
    if (privateKinds.length > 0) {
      const reason = describePrivateText(privateKinds);
      await workerApi(`/worker/jobs/${encodeURIComponent(job.id)}/complete`, {
        workerId: WORKER_ID,
        status: 'failed',
        result: {
          agentId: 'exec-cto',
          engineUsed: implementerSpec.engineId,
          replyKo: reason,
          replyEn: reason,
          headlineKo: `Push 안 함 (${job.id})`,
        },
      });
      return;
    }

    // 3. Fetch exact audited commit from TRUSTED clone into REPO_ROOT and push ONLY from REPO_ROOT
    const fetchAudited = await runGitNoHooks(['fetch', trustedDir, `${headSha}:refs/heads/${branchName}`], {
      cwd: REPO_ROOT,
      timeoutMs: 30_000,
    });
    if (!fetchAudited.ok) {
      throw new Error(`Failed to fetch audited commit from trusted clone: ${fetchAudited.stderr}`);
    }
    const pushRes = await runGitNoHooks(['push', '--no-verify', trustedOriginUrl, `${headSha}:refs/heads/${branchName}`], {
      cwd: REPO_ROOT,
      timeoutMs: 60_000,
    });
    if (!pushRes.ok) {
      throw new Error(`git push failed: ${pushRes.stderr}`);
    }

    const prBody = [
      `## AIN Talk Autonomous Dev Job \`${job.id}\``,
      '- **Directive**: 공개하지 않습니다. AIN Talk에서 작업 번호로 확인하세요. / Not public. Look it up in AIN Talk by the job number.',
      `- **Commit SHA**: \`${headSha}\``,
      `- **Implementer**: \`${implementerSpec.engineId}\` (${implementerSpec.vendor})`,
      `- **ARO Auditor**: \`${auditorSpec.engineId}\` (${auditorSpec.vendor}) — **${aroAudit?.verdict || 'UNKNOWN'}**`,
      `- **Diff SHA-256**: \`${finalDiffSha256}\``,
      `- **Verification**: \`verify:quick\`=${verifyPassed ? 'PASS' : 'FAIL'} · \`verify:secrets\`=${secretsPassed ? 'PASS' : 'FAIL'}`,
      `- **Auto-Merge Gate**: ${policy.allowAutoMerge ? 'ELIGIBLE' : `MANUAL_APPROVAL (${policy.reasons.join(', ')})`}`,
    ].join('\n');

    const prCreate = await runCommandAsync(
      'gh',
      ['pr', 'create', '--base', 'main', '--head', branchName, '--title', commitMsg, '--body', prBody],
      { cwd: REPO_ROOT, timeoutMs: 45_000 }
    );
    if (!prCreate.ok) {
      throw new Error(`gh pr create failed: ${prCreate.stderr}`);
    }
    const prUrl = prCreate.stdout.split('\n').pop()?.trim() || '';
    const prNumMatch = /\/pull\/(\d+)/.exec(prUrl);
    const parsedNumber = Number(prNumMatch?.[1]);
    const pullNumber = Number.isSafeInteger(parsedNumber) && parsedNumber > 0 ? parsedNumber : null;

    // 4. Auto-merge ONLY if policy.allowAutoMerge === true, SHA-bound via --match-head-commit!
    let merged = false;
    if (policy.allowAutoMerge && pullNumber !== null) {
      const mergeRes = await runCommandAsync(
        'gh',
        ['pr', 'merge', String(pullNumber), '--squash', '--delete-branch', '--match-head-commit', headSha],
        { cwd: REPO_ROOT, timeoutMs: 45_000 }
      );
      merged = mergeRes.ok;
    }

    const prLabel = `PR #${pullNumber ?? '–'}`;
    const engines = [implementerSpec.label, auditorSpec.label];
    const holdCodes = policy.reasons.length > 0
      ? policy.reasons.join(', ')
      : pullNumber === null ? 'pr_number_unread' : 'merge_command_failed';
    const sensitive = policy.sensitiveFiles.slice(0, 3).join(', ');
    // Replies in public rooms can be read by visitors, so the audit summary goes to private rooms only.
    const auditNote = ['ceo-dm', 'finance', 'audit'].includes(job.roomId) && aroAudit?.summaryKo
      ? `\nARO: ${aroAudit.summaryKo}`
      : '';
    const finalReplyKo = merged
      ? `실개발 및 자동 머지 완료했습니다! ${prLabel} (${prUrl}) — 구현(${engines[0]}) + ARO 감사(${engines[1]}, PASS) + verify 통과 후 main 머지·배포 파이프라인이 시작되었습니다.`
      : `${prLabel} (${prUrl}) 생성 및 Push 완료했습니다. [${sensitive ? `민감 경로(${sensitive}) 포함 · ` : ''}${holdCodes}] 사유로 자동 머지를 보류했습니다.${
          pullNumber === null ? ' PR 번호를 읽지 못해 결재 카드는 올리지 못했습니다.' : ' /dev 결재함에 원클릭 머지 승인 카드를 올렸습니다.'
        }${auditNote}`;
    const finalReplyEn = merged
      ? `Built and merged ${prLabel} (${prUrl}) — built by ${engines[0]}, audited by ${engines[1]} (PASS), checks passed. The deploy pipeline has started.`
      : `Opened and pushed ${prLabel} (${prUrl}). Auto-merge is on hold: [${sensitive ? `sensitive paths (${sensitive}) · ` : ''}${holdCodes}].${
          pullNumber === null ? ' The PR number could not be read, so there is no approval card.' : ' A one-click merge approval card is in the /dev inbox.'
        }${auditNote}`;

    await workerApi(`/worker/jobs/${encodeURIComponent(job.id)}/complete`, {
      workerId: WORKER_ID,
      status: 'completed',
      result: {
        agentId: 'exec-ceo',
        engineUsed: `${implementerSpec.engineId} + ${auditorSpec.engineId}`,
        replyKo: finalReplyKo,
        replyEn: finalReplyEn,
        headlineKo: merged ? `${prLabel} 자동 머지·배포 시작` : `${prLabel} 생성 · ${pullNumber === null ? '번호 확인 필요' : '의장님 승인 대기'}`,
        externalUrl: prUrl || null,
        ...(!merged && pullNumber !== null
          ? {
              approvalRequest: {
                actionType: 'github_merge',
                pullNumber,
                branch: branchName,
                headSha,
                externalUrl: prUrl,
                sensitiveFiles: policy.sensitiveFiles,
                aroVerdict: aroAudit?.verdict || 'REQUEST_CHANGES',
                title: `PR #${pullNumber} 머지 승인 (${branchName})`,
                summary: `ARO=${aroAudit?.verdict || 'HOLD'} · SHA=${shortSha} · 사유: ${holdCodes}`,
              },
            }
          : {}),
      },
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await workerApi(`/worker/jobs/${encodeURIComponent(job.id)}/complete`, {
      workerId: WORKER_ID,
      status: 'failed',
      result: {
        agentId: 'exec-cto',
        engineUsed: ctoAssigned,
        replyKo: `실개발 작업(${job.id}) 처리 중 중단되었습니다: ${errMsg.slice(0, 260)}`,
        headlineKo: `실개발 중단 (${job.id})`,
      },
    }).catch(() => {});
  } finally {
    clearInterval(leaseHeartbeatTimer);
    await jobTelemetry.complete();
    jobTelemetry = null;
    if (CODER_USER && fs.existsSync(untrustedDir)) {
      await runCommandAsync('rm', ['-rf', untrustedDir], { cwd: untrustedBase, stripSecrets: true, runAsUser: CODER_USER });
    } else if (fs.existsSync(untrustedDir)) {
      fs.rmSync(untrustedDir, { recursive: true, force: true });
    }
    if (fs.existsSync(trustedDir)) {
      fs.rmSync(trustedDir, { recursive: true, force: true });
    }
    if (fs.existsSync(emptyAuditDir)) {
      fs.rmSync(emptyAuditDir, { recursive: true, force: true });
    }
  }
}

let pendingCrashReport = readPendingCrashReport(CRASH_REPORT_PATH);

process.on('uncaughtException', (err) => {
  try {
    writeCrashReportAtomic(CRASH_REPORT_PATH, {
      reason: 'uncaught_exception',
      message: err instanceof Error ? err.message : String(err),
      activeJobId,
    });
  } catch {
    // Best-effort crash journal
  }
  console.error(`[dev-hq-worker] Fatal uncaught exception: ${sanitizeVmSessionLine(err instanceof Error ? err.message : String(err), 140)?.text || 'error'}`);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  try {
    writeCrashReportAtomic(CRASH_REPORT_PATH, {
      reason: 'unhandled_rejection',
      message: reason instanceof Error ? reason.message : String(reason),
      activeJobId,
    });
  } catch {
    // Best-effort crash journal
  }
  console.error(`[dev-hq-worker] Fatal unhandled rejection: ${sanitizeVmSessionLine(reason instanceof Error ? reason.message : String(reason), 140)?.text || 'error'}`);
  process.exit(1);
});

async function sendHeartbeat() {
  const engines = probeLocalAuthAndQuota();
  const crashToSend = pendingCrashReport;
  await workerApi('/worker/heartbeat', {
    workerId: WORKER_ID,
    hostLabel: HOST_LABEL,
    mode: 'subscription-oauth',
    activeJobId,
    autoMergeEnabled: !PR_ONLY && !DRY_RUN,
    engines,
    ...(crashToSend ? { lastCrash: crashToSend } : {}),
  });
  if (crashToSend) {
    clearCrashReport(CRASH_REPORT_PATH);
    pendingCrashReport = null;
  }
  return engines;
}

async function main() {
  const tokenFp = formatTokenFingerprint(WORKER_TOKEN);
  console.log(
    `[dev-hq-worker] Starting ${WORKER_ID} (${HOST_LABEL}) -> ${BASE_URL} (tenant=${TENANT_ID}, token=${tokenFp.label}, autoMerge=${!PR_ONLY && !DRY_RUN}, dryRun=${DRY_RUN}${pendingCrashReport ? `, pendingCrash=${pendingCrashReport.reason}` : ''})`
  );
  let lastHeartbeatMs = 0;
  let cachedEngines = await sendHeartbeat();
  lastHeartbeatMs = Date.now();
  console.log(
    `[dev-hq-worker] Connected. Engines: ${Object.entries(cachedEngines)
      .map(([k, v]) => `${k}=${v.loggedIn ? v.tier : 'OFFLINE'}`)
      .join(', ')}`
  );

  while (!stopRequested) {
    try {
      if (Date.now() - lastHeartbeatMs >= 20_000) {
        cachedEngines = await sendHeartbeat();
        lastHeartbeatMs = Date.now();
      }

      const claimed = await workerApi('/worker/claim', { workerId: WORKER_ID });
      if (claimed?.job) {
        const job = claimed.job;
        activeJobId = job.id;
        console.log(`[dev-hq-worker] Claimed ${job.kind} job ${job.id} (${job.agentId} -> ${job.assignedEngine})`);
        await sendHeartbeat().catch(() => {});
        if (job.kind === 'dev') {
          await handleDevJob(job, cachedEngines);
        } else {
          await handleChatOrReviewJob(job, cachedEngines);
        }
        activeJobId = null;
        cachedEngines = await sendHeartbeat().catch(() => cachedEngines);
        lastHeartbeatMs = Date.now();
        if (RUN_ONCE) break;
        continue;
      }

      if (RUN_ONCE) break;
    } catch (err) {
      console.error(`[dev-hq-worker] Loop warning: ${err instanceof Error ? err.message : err}`);
      if (RUN_ONCE) process.exit(1);
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  console.log('[dev-hq-worker] Exited cleanly.');
}

await main();
