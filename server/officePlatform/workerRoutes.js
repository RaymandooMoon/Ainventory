/**
 * Routes: real project telemetry snapshot/file inspector and the OAuth worker job protocol
 * (status, heartbeat, claim, progress, complete).
 */
import crypto from 'node:crypto';
import { sanitizeText } from './guards.js';

export function registerWorkerRoutes(router, ctx) {
  const {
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
  } = ctx;

  // 20. Real Project Telemetry Snapshot & Safe Read-Only File Inspector (Movement Monitoring Bridge)
  router.get('/tenants/:tenantId/project/snapshot', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId, { fresh: true });
    const forceRefresh = String(req.query?.refresh || '') === '1';
    const snapshot = await projectTelemetry.collectSnapshot({
      integrations: store.integrations,
      approvals: store.approvals,
      commands: store.commands,
      forceRefresh,
    });
    res.json({
      ok: true,
      tenantId,
      snapshot,
      integrations: store.integrations,
      activityLog: Array.isArray(store.activityLog) ? store.activityLog.slice(0, 60) : [],
    });
  });

  router.get('/tenants/:tenantId/project/file', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const relPath = typeof req.query?.path === 'string' ? req.query.path : '';
    const preview = projectTelemetry.readFilePreview(relPath);
    if (!preview.ok) {
      const status =
        preview.code === 'FILE_NOT_FOUND'
          ? 404
          : preview.code === 'SENSITIVE_FILE_BLOCKED' || preview.code === 'PATH_TRAVERSAL_BLOCKED' || preview.code === 'PATH_NOT_ALLOWED'
            ? 403
            : 400;
      res.status(status).json(preview);
      return;
    }
    res.json(preview);
  });

  // 21. Subscription-OAuth Worker Bridge (Dedicated DEV_HQ_WORKER_TOKEN, Allowlisted invtry-hq Only)
  router.get('/tenants/:tenantId/worker/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const status = workerCoordinator.isTenantAllowedForWorker(tenantId)
      ? await workerCoordinator.getWorkerStatus(tenantId)
      : { online: false, mode: 'disabled', engines: {}, lastHeartbeatIso: null };
    const recentJobs = workerCoordinator.isTenantAllowedForWorker(tenantId)
      ? await workerCoordinator.listRecentJobs(tenantId, 10)
      : [];
    res.json({
      ok: true,
      tenantId,
      workerStatus: status,
      recentJobs: recentJobs.map((j) => ({
        id: j.id,
        kind: j.kind,
        roomId: j.roomId,
        agentId: j.agentId,
        assignedEngine: j.assignedEngine,
        status: j.status,
        createdAtMs: j.createdAtMs,
        updatedAtMs: j.updatedAtMs,
      })),
    });
  });

  router.post('/tenants/:tenantId/worker/heartbeat', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWorker(req, res, tenantId)) return;
    const store = await getTenantStore(tenantId);
    const workerStatus = await workerCoordinator.recordHeartbeat(tenantId, req.body || {});
    broadcastSse(store, 'worker_status', workerStatus);
    updateIntegration(store, {
      id: 'antigravity',
      status: 'active',
      summary: `${workerStatus.hostLabel || 'OAuth Worker'} 연결됨`,
      metric: Object.entries(workerStatus.engines || {})
        .map(([k, v]) => `${k}:${v?.tier || '—'}`)
        .join(' · ') || 'OAuth LIVE',
    });
    res.json({
      ok: true,
      tenantId,
      workerStatus,
      profiles: brainRegistry.getProfiles(tenantId),
    });
  });

  router.post('/tenants/:tenantId/worker/claim', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWorker(req, res, tenantId)) return;
    const workerId = sanitizeText(String(req.body?.workerId || 'worker-default'), 48);
    const leaseMs = Number(req.body?.leaseMs || 0) || undefined;
    const job = await workerCoordinator.claimNextJob(tenantId, workerId, { leaseMs });
    if (job) {
      const store = await getTenantStore(tenantId);
      broadcastSse(store, 'worker_job_update', { jobId: job.id, status: 'claimed', kind: job.kind, agentId: job.agentId });
      const workerStatus = await workerCoordinator.getWorkerStatus(tenantId).catch(() => null);
      await syncCommandFromWorkerJob(tenantId, job, 'claimed', { hostLabel: workerStatus?.hostLabel || workerId }).catch(
        () => null
      );
    }
    res.json({ ok: true, tenantId, job });
  });

  router.post('/tenants/:tenantId/worker/jobs/:jobId/progress', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWorker(req, res, tenantId)) return;
    const jobId = sanitizeText(String(req.params.jobId || ''), 64);
    const workerId = sanitizeText(String(req.body?.workerId || ''), 48);
    const job = await workerCoordinator.getJob(jobId);
    if (!job || job.tenantId !== tenantId) {
      res.status(404).json({ ok: false, code: 'JOB_NOT_FOUND', error: 'Worker job not found' });
      return;
    }
    if (job.status !== 'claimed') {
      res.status(409).json({ ok: false, code: 'JOB_NOT_ACTIVE', error: 'Worker job is not actively claimed' });
      return;
    }
    if (workerId && job.workerId && job.workerId !== workerId) {
      res.status(409).json({ ok: false, code: 'JOB_OWNED_BY_OTHER_WORKER', error: 'Worker does not own this job' });
      return;
    }
    if (job.workerId) {
      await workerCoordinator.renewJobLease(tenantId, job.id, job.workerId).catch(() => {});
    }
    const store = await getTenantStore(tenantId, { fresh: true });
    const packRec = await getStoredPackRecord(tenantId);
    const agentId = sanitizeText(String(req.body?.agentId || job.agentId), 48);
    const stepLabel = sanitizeText(String(req.body?.stepLabel || '진행 중'), 80);
    const bodyKo = sanitizeText(String(req.body?.bodyKo || stepLabel), 600);
    const bodyEn = sanitizeText(String(req.body?.bodyEn || bodyKo), 600);
    const phase = sanitizeText(String(req.body?.phase || `step-${Date.now()}`), 48);
    const actorMeta = resolveAgentMeta(packRec?.pack, agentId);
    const profile = brainRegistry.getProfiles(tenantId)[agentId];
    const nowMs = Date.now();
    const isPrivate = AIN_TALK_PRIVATE_SET.has(job.roomId);

    let message = null;
    if (req.body?.postToAinTalk !== false) {
      message = appendAinTalkMessage(store, {
        roomId: job.roomId,
        senderId: agentId,
        senderName: profile?.nickname || actorMeta.name,
        senderRoleKo: profile?.role || actorMeta.role,
        senderKind: 'employee',
        recipientId: 'chairman',
        bodyKo,
        bodyEn,
        isPrivate,
        workerJobId: job.id,
        workerPhase: phase,
        createdAtMs: nowMs,
        createdAt: new Date(nowMs).toISOString(),
      });
    }

    const ev = {
      id: `evt_wprog_${crypto.randomUUID().slice(0, 8)}`,
      tenantId,
      agentId,
      action: req.body?.action === 'MEETING' ? 'MEETING' : 'WORKING',
      sourceApp: 'oauth-worker',
      title: isPrivate ? `비공개 작업 진행 (${job.id})` : stepLabel,
      meaningKo: isPrivate ? `비공개 작업 진행 (${job.id})` : stepLabel,
      workIntensity: 94,
      deskProps: { notebook: true, tablet: agentId === 'dept-cto-stitch' || agentId === 'exec-aro' },
      timestampIso: new Date(nowMs).toISOString(),
    };
    store.events.unshift(ev);
    if (store.events.length > 60) store.events.length = 60;
    broadcastSse(store, 'office_event', ev);

    const rawActivityAction = String(req.body?.activityAction || 'VM_SESSION')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '')
      .slice(0, 24);
    const activityAction = rawActivityAction || 'VM_SESSION';
    const activityModelId = sanitizeText(String(req.body?.modelId || job.assignedEngine || ''), 48) || null;
    const activityArea = sanitizeText(
      String(req.body?.projectArea || (agentId === 'dept-cto-stitch' ? 'stitch' : 'codebase')),
      32
    );
    const safeTargetRef = isPrivate
      ? job.id
      : sanitizeText(String(req.body?.targetRef || job.id), 96) || job.id;
    const safeMeaningKo = isPrivate
      ? `비공개 VM 세션 진행 중 (${activityModelId || 'OAuth'})`
      : sanitizeText(String(bodyKo || stepLabel), 140);
    const activity = recordActivity(store, {
      agentId,
      agentName: profile?.nickname || actorMeta.name,
      role: profile?.role || actorMeta.role,
      source: req.body?.source === 'vm-session' ? 'vm-session' : 'oauth-worker',
      action: activityAction,
      targetZone: job.roomId,
      projectArea: activityArea,
      targetRef: safeTargetRef,
      meaningKo: safeMeaningKo,
      modelId: activityModelId,
    });
    await persistTenant(tenantId, store);

    res.json({ ok: true, jobId: job.id, message, event: ev, activity });
  });

  router.post('/tenants/:tenantId/worker/jobs/:jobId/complete', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWorker(req, res, tenantId)) return;
    const jobId = sanitizeText(String(req.params.jobId || ''), 64);
    const workerId = sanitizeText(String(req.body?.workerId || 'worker-default'), 48);
    const status = req.body?.status === 'failed' ? 'failed' : 'completed';
    const rawResult = req.body?.result && typeof req.body.result === 'object' ? req.body.result : {};
    // Load tenant store BEFORE marking job complete so transient DB reload failures leave job retryable
    const store = await getTenantStore(tenantId, { fresh: true });
    const completion = await workerCoordinator.completeJob(tenantId, jobId, workerId, { status, result: rawResult });
    if (!completion.ok) {
      res.status(completion.statusCode || 400).json(completion);
      return;
    }

    const job = completion.job;
    const packRec = await getStoredPackRecord(tenantId);
    const replyAgentId = sanitizeText(String(rawResult.agentId || job.agentId), 48);
    const actorMeta = resolveAgentMeta(packRec?.pack, replyAgentId);
    const profile = brainRegistry.getProfiles(tenantId)[replyAgentId];
    const isPrivate = AIN_TALK_PRIVATE_SET.has(job.roomId);
    const nowMs = Date.now();
    let postedMessage = null;
    let approval = null;

    const alreadyPosted = (store.ainTalkMessages || []).some(
      (m) => m.workerJobId === job.id && m.workerPhase === 'completed'
    );
    if (!completion.idempotent && !alreadyPosted && rawResult.replyKo) {
      postedMessage = appendAinTalkMessage(store, {
        roomId: job.roomId,
        senderId: replyAgentId,
        senderName: profile?.nickname || actorMeta.name,
        senderRoleKo: profile?.role || actorMeta.role,
        senderKind: 'employee',
        recipientId: 'chairman',
        bodyKo: sanitizeText(String(rawResult.replyKo), 1400),
        bodyEn: sanitizeText(String(rawResult.replyEn || rawResult.replyKo), 1400),
        isPrivate,
        workerJobId: job.id,
        workerPhase: 'completed',
        createdAtMs: nowMs,
        createdAt: new Date(nowMs).toISOString(),
      });
    }

    // If sensitive files blocked auto-merge, worker requests a Chairman 1-click approval card (SoD: worker cannot execute it)
    if (!completion.idempotent && rawResult.approvalRequest && typeof rawResult.approvalRequest === 'object') {
      const reqApr = rawResult.approvalRequest;
      const prUrl =
        typeof reqApr.externalUrl === 'string' && /^https?:\/\//i.test(reqApr.externalUrl.trim())
          ? reqApr.externalUrl.trim().slice(0, 320)
          : null;
      const pinnedRepo = sanitizeText(String(packRec?.pack?.tenant?.githubRepo || githubRepo), 96);
      const headSha =
        typeof reqApr.headSha === 'string' && /^[a-f0-9]{7,40}$/i.test(reqApr.headSha.trim())
          ? reqApr.headSha.trim().toLowerCase()
          : undefined;
      approval = {
        id: `apr_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId: replyAgentId,
        sourceApp: 'oauth-worker',
        actionType: reqApr.actionType === 'github_merge' ? 'github_merge' : 'standard',
        externalKey: reqApr.pullNumber ? `pr:${Number(reqApr.pullNumber)}` : null,
        meta: {
          repo: pinnedRepo,
          pullNumber: Number(reqApr.pullNumber || 0) || undefined,
          branch: sanitizeText(String(reqApr.branch || ''), 96) || undefined,
          headSha,
          sensitiveFiles: Array.isArray(reqApr.sensitiveFiles) ? reqApr.sensitiveFiles.slice(0, 20) : [],
          aroVerdict: sanitizeText(String(reqApr.aroVerdict || ''), 32) || undefined,
        },
        title: sanitizeText(String(reqApr.title || `PR #${reqApr.pullNumber || ''} 머지 승인 요청`), 140),
        summary: sanitizeText(String(reqApr.summary || '민감 경로 변경이 포함되어 의장님 1-클릭 승인이 필요합니다.'), 240),
        externalUrl: prUrl,
        callbackUrl: null,
        status: 'pending',
        executionStatus: null,
        executionResult: null,
        createdAtIso: new Date(nowMs).toISOString(),
        decidedAtIso: null,
        decisionNote: null,
      };
      store.approvals.unshift(approval);
      if (store.approvals.length > 40) store.approvals.length = 40;
      broadcastSse(store, 'approval_update', approval);
    }

    if (!completion.idempotent) {
      const doneModelId = sanitizeText(String(rawResult.engineUsed || job.assignedEngine || ''), 48) || null;
      const safeDoneTitle = isPrivate
        ? `비공개 VM 세션 ${status === 'failed' ? '중단' : '완료'} (${job.id})`
        : sanitizeText(String(rawResult.headlineKo || `구독 OAuth 작업 완료 (${job.id})`), 140);
      const doneEv = {
        id: `evt_wdone_${crypto.randomUUID().slice(0, 8)}`,
        tenantId,
        agentId: replyAgentId,
        action: status === 'failed' ? 'ALERT' : approval ? 'APPROVAL_REQUEST' : 'COMPLETE',
        sourceApp: 'oauth-worker',
        title: safeDoneTitle,
        externalUrl:
          !isPrivate && typeof rawResult.externalUrl === 'string' && /^https?:\/\//i.test(rawResult.externalUrl.trim())
            ? rawResult.externalUrl.trim().slice(0, 320)
            : null,
        deskProps: { documents: Boolean(approval) },
        timestampIso: new Date(nowMs).toISOString(),
      };
      store.events.unshift(doneEv);
      if (store.events.length > 60) store.events.length = 60;
      broadcastSse(store, 'office_event', doneEv);
      recordActivity(store, {
        agentId: replyAgentId,
        agentName: profile?.nickname || actorMeta.name,
        role: profile?.role || actorMeta.role,
        source: 'vm-session',
        action: status === 'failed' ? 'VM_ERROR' : 'VM_DONE',
        targetZone: job.roomId,
        projectArea: replyAgentId === 'dept-cto-stitch' ? 'stitch' : approval ? 'approvals' : 'codebase',
        targetRef: job.id,
        meaningKo: isPrivate
          ? `비공개 VM 세션 ${status === 'failed' ? '중단' : '완료'} (${doneModelId || 'OAuth'})`
          : safeDoneTitle,
        modelId: doneModelId,
      });
      broadcastSse(store, 'worker_job_update', { jobId: job.id, status: job.status, kind: job.kind, agentId: replyAgentId });
      appendAudit(
        store,
        `oauth-worker:${replyAgentId}`,
        status === 'failed' ? 'WORKER_JOB_FAILED' : 'WORKER_JOB_COMPLETED',
        `${job.id} · ${sanitizeText(String(rawResult.engineUsed || job.assignedEngine), 48)}`
      );
      await persistTenant(tenantId, store);
      await syncCommandFromWorkerJob(tenantId, job, status).catch(() => null);
    }

    res.json({
      ok: true,
      idempotent: completion.idempotent,
      job,
      message: postedMessage,
      approval,
    });
  });
}
