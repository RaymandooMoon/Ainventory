/**
 * Spatial AI HQ Platform — Universal External Agent & App Bridge Router v2.0
 * Mounted at `/api/office-platform/v1`
 *
 * Security & Persistence Guarantees (CISA Option A Sprint):
 * - Database persistence (`office_platform_tenants`, `office_platform_commands` via SQLite/PostgreSQL)
 *   with JSON file fallback so state survives Cloud Run restarts and horizontal scaling.
 * - Production Fail-Closed write gate: returns 503 if production keys are unset and no verified
 *   operator session is present.
 * - Tenant-scoped read isolation via `OFFICE_PLATFORM_READ_TOKEN` or `OFFICE_PLATFORM_TENANT_TOKENS`.
 * - SSRF-protected outbound callbacks + Pull-based local AI Command Queue (`office_poll_commands` /
 *   `office_ack_command`) so firewalled local runtimes (Antigravity, Claude Code, Cursor) execute
 *   human directives bi-directionally.
 * - 6 Live System Adapters: GitHub PR/CI, Antigravity, Google Stitch, Gemini Virtual Browser,
 *   Cloudflare Edge/Pages, and GCP Server Monitoring + Live Infrastructure Probe.
 */

import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { createAgentBrainRegistry, isSubscriptionOAuthModel } from './officeAgentBrainService.js';
import { createOfficeWorkerCoordinator } from './officeWorkerCoordinator.js';
import { buildCommandAckFromJob, planCommandDispatch } from './officeCommandDispatch.js';
import { createOfficeEventBus } from './officeEventBus.js';
import { createServerLogger } from './serverLogger.js';
import {
  ALLOWED_ACTIONS,
  isSafeOutboundCallbackUrl,
  parseTenantTokensMap,
  sanitizeDeskProps,
  sanitizeText,
} from './officePlatform/guards.js';
import { createOfficePlatformPersistence } from './officePlatform/persistence.js';
import { createOfficePlatformTenantStore } from './officePlatform/tenantStore.js';
import { createOfficePlatformAuth } from './officePlatform/auth.js';
import { registerTenantStateRoutes } from './officePlatform/tenantStateRoutes.js';
import { registerCommandRoutes } from './officePlatform/commandRoutes.js';
import { registerIntegrationRoutes } from './officePlatform/integrationRoutes.js';
import { registerSaasRoutes } from './officePlatform/saasRoutes.js';
import { registerAinTalkRoutes } from './officePlatform/ainTalkRoutes.js';
import { registerWorkerRoutes } from './officePlatform/workerRoutes.js';

export { isSafeOutboundCallbackUrl, verifyHmacSignature } from './officePlatform/guards.js';

export function createOfficePlatformRouter(options = {}) {
  const router = express.Router();
  const db = options.db || null;
  const dbDialect = options.dbDialect || (db ? 'sqlite' : 'memory');
  const dataDir = options.dataDir || null;
  const env = options.env || process.env;
  const apiKey = options.apiKey ?? env.OFFICE_PLATFORM_API_KEY ?? '';
  const hmacSecret = options.hmacSecret ?? env.OFFICE_PLATFORM_HMAC_SECRET ?? '';
  const readToken = options.readToken ?? env.OFFICE_PLATFORM_READ_TOKEN ?? '';
  const workerToken = String(options.workerToken ?? env.DEV_HQ_WORKER_TOKEN ?? '').trim();
  const workerChatWaitMs = Math.max(
    400,
    Math.min(30_000, Number(options.workerChatWaitMs ?? env.DEV_HQ_WORKER_CHAT_WAIT_MS ?? 22_000) || 22_000)
  );
  const tenantTokens = parseTenantTokensMap(options.tenantTokens ?? env.OFFICE_PLATFORM_TENANT_TOKENS ?? '');
  const githubWebhookSecret = options.githubWebhookSecret ?? env.GITHUB_WEBHOOK_SECRET ?? '';
  const cloudflareWebhookSecret = options.cloudflareWebhookSecret ?? env.CLOUDFLARE_WEBHOOK_SECRET ?? '';
  const gcpWebhookToken = options.gcpWebhookToken ?? env.GCP_MONITORING_WEBHOOK_TOKEN ?? '';
  const failClosedInProduction =
    typeof options.failClosedInProduction === 'boolean'
      ? options.failClosedInProduction
      : env.NODE_ENV === 'production';
  const resolveOperatorSession = typeof options.resolveOperatorSession === 'function' ? options.resolveOperatorSession : null;
  const outboundDispatcher = options.outboundDispatcher ?? null;
  const fetchImpl = options.fetchImpl ?? null;
  const getGeminiClient =
    typeof options.getGeminiClient === 'function'
      ? options.getGeminiClient
      : options.geminiClient
        ? () => options.geminiClient
        : null;
  const cbtTriageUpdater = typeof options.cbtTriageUpdater === 'function' ? options.cbtTriageUpdater : null;
  const stitchDir = options.stitchDir ?? path.resolve(process.cwd(), '.stitch');
  const githubRepo = options.githubRepo ?? env.GITHUB_REPOSITORY ?? 'RaymandooMoon/Ainventory';
  const cloudflareProbeUrl = options.cloudflareProbeUrl ?? env.CLOUDFLARE_PROBE_URL ?? 'https://ainvtry.com/';

  /** @type {Map<string, any>} */
  const tenants = new Map();
  /** @type {Map<string, any>} */
  const packRecords = new Map();
  /** @type {Map<string, number[]>} */
  const briefRateLimits = new Map();
  const brainRegistry = createAgentBrainRegistry();
  const workerCoordinator = createOfficeWorkerCoordinator({ db, env });
  const log = options.logger ?? createServerLogger('office-platform', { env });
  // Cross-instance SSE fan-out: Postgres LISTEN/NOTIFY when a pg pool exists, local-only otherwise
  const eventBus = options.eventBus ?? createOfficeEventBus({ pool: db?.pgPool ?? null, db });
  const {
    ensureDbSchema,
    acquireApprovalExecutionClaim,
    finalizeApprovalExecutionClaim,
    getStoredPackRecord,
    saveStoredPackRecord,
  } = createOfficePlatformPersistence({
    dataDir,
    db,
    packRecords,
  });

  const {
    resolveAgentMeta,
    projectTelemetry,
    recordActivity,
    getTenantStore,
    persistTenant,
    writeSseFrame,
    broadcastSse,
    appendAudit,
    updateIntegration,
  } = createOfficePlatformTenantStore({
    brainRegistry,
    cloudflareProbeUrl,
    dataDir,
    db,
    ensureDbSchema,
    eventBus,
    getStoredPackRecord,
    githubRepo,
    log,
    tenants,
  });

  eventBus.subscribe(({ tenantId, event, payload }) => {
    const cached = tenants.get(tenantId);
    if (!cached) return;
    // Another instance changed this tenant: write the frame locally and reload state on next read
    cached._remoteDirty = true;
    writeSseFrame(cached, event, payload);
  });

  router.use(
    express.json({
      limit: '256kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  const {
    isVerifiedOperator,
    authorizeWrite,
    authorizeRead,
    isVerifiedPrivateReader,
    authorizeWorker,
    validateTenantParam,
  } = createOfficePlatformAuth({
    apiKey,
    failClosedInProduction,
    getStoredPackRecord,
    hmacSecret,
    readToken,
    resolveOperatorSession,
    tenantTokens,
    workerCoordinator,
    workerToken,
  });

  async function ingestOfficeEvent(tenantId, body, integrationPatch = null) {
    const store = await getTenantStore(tenantId);
    const action = String(body.action || 'WORKING').toUpperCase();
    if (!ALLOWED_ACTIONS.has(action)) {
      return { error: `Unsupported action: ${action}` };
    }
    const agentId = sanitizeText(body.agentId || 'exec-cto', 64);
    const sourceApp = sanitizeText(body.sourceApp || 'external-app', 48);
    const title = sanitizeText(body.title || body.summary || `${sourceApp} 작업 업데이트`, 140);
    const summary = sanitizeText(body.summary || '', 240);
    const externalUrl =
      typeof body.externalUrl === 'string' && /^https?:\/\//i.test(body.externalUrl.trim())
        ? body.externalUrl.trim().slice(0, 320)
        : null;

    const explicitProps = sanitizeDeskProps(body.deskProps);
    const deskProps =
      action === 'APPROVAL_REQUEST' || body.requiresApproval === true
        ? { ...(explicitProps || {}), documents: true }
        : explicitProps;

    const ev = {
      id: `evt_${crypto.randomUUID().slice(0, 10)}`,
      tenantId,
      agentId,
      action,
      sourceApp,
      title,
      summary,
      externalUrl,
      workIntensity: typeof body.workIntensity === 'number' ? Math.max(0, Math.min(100, body.workIntensity)) : 86,
      curtainsClosed: typeof body.curtainsClosed === 'boolean' ? body.curtainsClosed : undefined,
      lightsMode:
        body.lightsMode === 'auto' || body.lightsMode === 'on' || body.lightsMode === 'off'
          ? body.lightsMode
          : undefined,
      deskProps,
      createdAtIso: new Date().toISOString(),
    };

    if (typeof ev.curtainsClosed === 'boolean') store.roomControls.curtainsClosed = ev.curtainsClosed;
    if (ev.lightsMode) store.roomControls.lightsMode = ev.lightsMode;

    store.events.unshift(ev);
    if (store.events.length > 60) store.events.length = 60;

    let approval = null;
    if (action === 'APPROVAL_REQUEST' || body.requiresApproval === true) {
      const cb = typeof body.callbackUrl === 'string' ? body.callbackUrl.trim() : '';
      const actionType = ['github_merge', 'github_workflow', 'cbt_approve', 'standard'].includes(
        String(body.actionType || '').toLowerCase()
      )
        ? String(body.actionType).toLowerCase()
        : 'standard';
      const externalKey = typeof body.externalKey === 'string' ? sanitizeText(body.externalKey, 96) : null;
      const meta = body.meta && typeof body.meta === 'object' ? body.meta : null;
      approval = {
        id: `apr_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId,
        sourceApp,
        actionType,
        externalKey,
        meta,
        title,
        summary,
        externalUrl,
        callbackUrl: cb && isSafeOutboundCallbackUrl(cb) ? cb : null,
        status: 'pending',
        executionStatus: null,
        executionResult: null,
        createdAtIso: ev.createdAtIso,
        decidedAtIso: null,
        decisionNote: null,
      };
      store.approvals.unshift(approval);
      if (store.approvals.length > 40) store.approvals.length = 40;
      broadcastSse(store, 'approval_update', approval);
    }

    if (integrationPatch) {
      updateIntegration(store, integrationPatch);
    } else if (store.integrations[sourceApp]) {
      updateIntegration(store, {
        id: sourceApp,
        status: action === 'ALERT' ? 'error' : action === 'COMPLETE' ? 'ok' : 'active',
        summary: title,
        externalUrl: externalUrl || store.integrations[sourceApp].externalUrl,
      });
    }

    appendAudit(store, `${sourceApp}:${agentId}`, action, title);
    broadcastSse(store, 'office_event', ev);
    await persistTenant(tenantId, store);
    return { ev, approval };
  }

  async function queueCommand(tenantId, store, { agentId, kind, note, approvalId = null, externalUrl = null }) {
    const cmd = {
      id: `cmd_${crypto.randomUUID().slice(0, 10)}`,
      tenantId,
      agentId,
      kind,
      note,
      approvalId,
      externalUrl,
      aiBrief: null,
      briefMode: null,
      briefedAtIso: null,
      status: 'pending',
      createdAtIso: new Date().toISOString(),
      ackedAtIso: null,
      ackResult: null,
    };
    store.commands.unshift(cmd);
    if (store.commands.length > 40) store.commands.length = 40;
    const pendingCount = store.commands.filter((c) => c.status === 'pending').length;
    updateIntegration(store, {
      id: 'antigravity',
      status: pendingCount > 0 ? 'active' : 'ok',
      summary: `인간 직접 지시 대기 (${pendingCount}건): ${note.slice(0, 48)}`,
      metric: `명령 큐 ${pendingCount}건`,
    });
    broadcastSse(store, 'command_update', cmd);
    await persistTenant(tenantId, store, cmd);
    return cmd;
  }

  async function ackQueuedCommand(tenantId, commandId, body = {}) {
    const store = await getTenantStore(tenantId);
    const cmd = store.commands.find((c) => c.id === commandId);
    if (!cmd) return { error: 'Command not found', statusCode: 404 };

    const nextStatus = ['running', 'completed', 'failed'].includes(String(body.status || '').toLowerCase())
      ? String(body.status).toLowerCase()
      : 'completed';
    cmd.status = nextStatus;
    cmd.ackedAtIso = new Date().toISOString();
    cmd.ackResult = sanitizeText(body.summary || body.result || `명령 ${nextStatus}`, 220);

    const agentId = sanitizeText(body.agentId || cmd.agentId, 64);
    const externalUrl =
      typeof body.externalUrl === 'string' && /^https?:\/\//i.test(body.externalUrl.trim())
        ? body.externalUrl.trim().slice(0, 320)
        : cmd.externalUrl;
    const explicitProps = sanitizeDeskProps(body.deskProps);
    const ev = {
      id: `evt_${crypto.randomUUID().slice(0, 10)}`,
      tenantId,
      agentId,
      action: nextStatus === 'failed' ? 'ALERT' : nextStatus === 'completed' ? 'COMPLETE' : 'WORKING',
      sourceApp: 'antigravity',
      title: cmd.ackResult,
      summary: `명령 ${cmd.id} (${nextStatus})`,
      externalUrl,
      workIntensity: nextStatus === 'running' ? 94 : 74,
      deskProps: explicitProps || (nextStatus === 'completed' ? { documents: false, notebook: true } : { headphones: true }),
      createdAtIso: cmd.ackedAtIso,
    };

    store.events.unshift(ev);
    if (store.events.length > 60) store.events.length = 60;
    const pendingCount = store.commands.filter((c) => c.status === 'pending').length;
    updateIntegration(store, {
      id: 'antigravity',
      status: nextStatus === 'failed' ? 'error' : pendingCount > 0 ? 'active' : 'ok',
      summary: cmd.ackResult,
      metric: `명령 큐 ${pendingCount}건`,
      externalUrl,
    });
    appendAudit(store, `ai-runtime:${agentId}`, `COMMAND_${nextStatus.toUpperCase()}`, `${cmd.id}: ${cmd.ackResult}`);
    broadcastSse(store, 'command_update', cmd);
    broadcastSse(store, 'office_event', ev);
    await persistTenant(tenantId, store, cmd);
    return { command: cmd, event: ev };
  }

  async function dispatchCommandToWorker(tenantId, store, cmd, { isOperator = false } = {}) {
    const workerAllowed = workerCoordinator.isTenantAllowedForWorker(tenantId);
    const profiles = brainRegistry.getProfiles(tenantId);
    const assignedEngine = profiles[cmd.agentId]?.modelId || null;
    const workerStatus = workerAllowed ? await workerCoordinator.getWorkerStatus(tenantId) : { online: false };
    const plan = planCommandDispatch({
      agentId: cmd.agentId,
      note: cmd.note,
      workerAllowed,
      isOperator,
      assignedEngine,
      isOAuthEngine: isSubscriptionOAuthModel(assignedEngine),
      workerOnline: Boolean(workerStatus.online),
      workerHostLabel: workerStatus.hostLabel || null,
    });
    cmd.dispatchMode = plan.mode;
    cmd.dispatchReason = plan.reason;
    cmd.dispatchReasonKo = plan.reasonKo;
    cmd.assignedEngine = assignedEngine;
    cmd.workerOnlineAtDispatch = Boolean(workerStatus.online);
    cmd.workerHostLabel = workerStatus.hostLabel || null;
    cmd.roomId = plan.roomId;

    if (plan.mode === 'oauth-worker') {
      const job = await workerCoordinator.createJob({
        tenantId,
        kind: plan.jobKind,
        roomId: plan.roomId,
        agentId: cmd.agentId,
        assignedEngine,
        promptText: plan.promptText,
        payload: {
          commandId: cmd.id,
          source: 'office-command',
          autoMergeRequested: false,
          trigger: 'office-command',
          profiles,
          roomHistory: [],
        },
      });
      cmd.workerJobId = job.id;
      cmd.workerJobKind = job.kind;
      broadcastSse(store, 'worker_job_update', { jobId: job.id, status: job.status, kind: job.kind, agentId: cmd.agentId });
      appendAudit(store, `oauth-worker:${cmd.agentId}`, 'COMMAND_DISPATCHED_TO_WORKER', `${cmd.id} -> ${job.id} (${assignedEngine})`);
    } else {
      appendAudit(store, `command:${cmd.agentId}`, 'COMMAND_LEFT_FOR_MCP_PULL', `${cmd.id}: ${plan.reason}`);
    }
    broadcastSse(store, 'command_update', cmd);
    await persistTenant(tenantId, store, cmd);
    return cmd;
  }

  async function syncCommandFromWorkerJob(tenantId, job, phase, { hostLabel = null } = {}) {
    const commandId = job?.payload?.commandId;
    if (!commandId) return null;
    const store = await getTenantStore(tenantId, { fresh: true });
    const cmd = store.commands.find((c) => c.id === commandId);
    if (!cmd || cmd.status === 'completed' || cmd.status === 'failed') return null;
    const packRec = await getStoredPackRecord(tenantId);
    const profile = brainRegistry.getProfiles(tenantId)[job.agentId];
    const agentName = profile?.nickname || resolveAgentMeta(packRec?.pack, job.agentId).name;
    const next = buildCommandAckFromJob(job, phase, { agentName, hostLabel });
    cmd.status = next.status;
    cmd.ackResult = sanitizeText(next.ackResult, 220);
    cmd.ackedAtIso = new Date().toISOString();
    const pendingCount = store.commands.filter((c) => c.status === 'pending').length;
    updateIntegration(store, {
      id: 'antigravity',
      status: next.status === 'failed' ? 'error' : 'active',
      summary: cmd.ackResult,
      metric: `명령 큐 ${pendingCount}건`,
    });
    broadcastSse(store, 'command_update', cmd);
    await persistTenant(tenantId, store, cmd);
    return cmd;
  }

  registerTenantStateRoutes(router, {
    appendAudit,
    authorizeRead,
    authorizeWrite,
    dataDir,
    db,
    dbDialect,
    failClosedInProduction,
    getStoredPackRecord,
    getTenantStore,
    ingestOfficeEvent,
    packRecords,
    persistTenant,
    saveStoredPackRecord,
    tenants,
    validateTenantParam,
  });

  registerCommandRoutes(router, {
    ackQueuedCommand,
    acquireApprovalExecutionClaim,
    appendAudit,
    authorizeRead,
    authorizeWrite,
    briefRateLimits,
    broadcastSse,
    cbtTriageUpdater,
    db,
    dispatchCommandToWorker,
    env,
    fetchImpl,
    finalizeApprovalExecutionClaim,
    getGeminiClient,
    getStoredPackRecord,
    getTenantStore,
    githubRepo,
    hmacSecret,
    isVerifiedOperator,
    outboundDispatcher,
    persistTenant,
    queueCommand,
    resolveAgentMeta,
    validateTenantParam,
  });

  registerIntegrationRoutes(router, {
    ackQueuedCommand,
    appendAudit,
    authorizeRead,
    authorizeWrite,
    cloudflareProbeUrl,
    cloudflareWebhookSecret,
    dbDialect,
    env,
    fetchImpl,
    gcpWebhookToken,
    getStoredPackRecord,
    getTenantStore,
    githubRepo,
    githubWebhookSecret,
    ingestOfficeEvent,
    persistTenant,
    stitchDir,
    updateIntegration,
    validateTenantParam,
  });

  registerSaasRoutes(router, {
    appendAudit,
    authorizeRead,
    authorizeWrite,
    brainRegistry,
    getGeminiClient,
    getStoredPackRecord,
    getTenantStore,
    githubRepo,
    ingestOfficeEvent,
    persistTenant,
    projectTelemetry,
    recordActivity,
    resolveAgentMeta,
    validateTenantParam,
    workerCoordinator,
  });

  const { AIN_TALK_PRIVATE_SET, appendAinTalkMessage } = registerAinTalkRoutes(router, {
    appendAudit,
    authorizeRead,
    authorizeWrite,
    brainRegistry,
    broadcastSse,
    failClosedInProduction,
    getGeminiClient,
    getStoredPackRecord,
    getTenantStore,
    isVerifiedOperator,
    isVerifiedPrivateReader,
    persistTenant,
    projectTelemetry,
    recordActivity,
    resolveAgentMeta,
    validateTenantParam,
    workerChatWaitMs,
    workerCoordinator,
  });

  registerWorkerRoutes(router, {
    AIN_TALK_PRIVATE_SET,
    appendAinTalkMessage,
    appendAudit,
    authorizeRead,
    authorizeWorker,
    brainRegistry,
    broadcastSse,
    getStoredPackRecord,
    getTenantStore,
    githubRepo,
    persistTenant,
    projectTelemetry,
    recordActivity,
    resolveAgentMeta,
    syncCommandFromWorkerJob,
    updateIntegration,
    validateTenantParam,
    workerCoordinator,
  });

  // eslint-disable-next-line no-unused-vars
  router.use((err, _req, res, next) => {
    if (err && err.code === 'TENANT_STATE_RELOAD_FAILED') {
      res.status(503).json({
        ok: false,
        code: 'TENANT_STATE_RELOAD_FAILED',
        error: '테넌트 상태 저장소 동기화에 일시 실패했습니다. 데이터 보호를 위해 요청을 중단했습니다.',
      });
      return;
    }
    next(err);
  });

  return router;
}
