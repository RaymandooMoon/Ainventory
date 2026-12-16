/**
 * Routes: AIN Talk messenger (tenant scoped; subscription-OAuth worker first, Gemini fallback).
 */
import { classifyAinTalkIntent } from '../officeWorkerCoordinator.js';
import crypto from 'node:crypto';
import { isSubscriptionOAuthModel } from '../officeAgentBrainService.js';
import { sanitizeText } from './guards.js';

export function registerAinTalkRoutes(router, ctx) {
  const {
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
  } = ctx;

  // 19. AIN Talk Live Messenger Bridge (Tenant-Scoped, Subscription-OAuth Worker First + Cloud Gemini Fallback)
  const AIN_TALK_ROOMS_SET = new Set(['all-hands', 'product', 'design', 'finance', 'audit', 'ceo-dm']);
  const AIN_TALK_PRIVATE_SET = new Set(['finance', 'audit', 'ceo-dm']);
  const AIN_TALK_ROOM_RESPONDER = {
    'all-hands': 'exec-ceo',
    product: 'exec-cto',
    design: 'dept-cto-stitch',
    finance: 'exec-ceo',
    audit: 'exec-aro',
    'ceo-dm': 'exec-ceo',
  };

  function sanitizeTalkAttachment(rawUrl, rawName) {
    const url = String(rawUrl || '').trim();
    if (!url || url.length > 680_000) return { url: null, name: null, mime: null };
    const match = url.match(
      /^data:(image\/(?:png|jpeg|jpg|webp|gif)|application\/pdf|text\/(?:plain|markdown|csv)|application\/json);base64,[A-Za-z0-9+/=]+$/i
    );
    if (!match) return { url: null, name: null, mime: null };
    return {
      url,
      name: sanitizeText(String(rawName || 'attachment'), 120) || 'attachment',
      mime: match[1].toLowerCase(),
    };
  }

  function resolveAinTalkTargetAgent(rawBody, roomId, pack) {
    const mentionMatch = String(rawBody || '').match(/@([A-Za-z0-9가-힣_-]{2,24})/);
    if (mentionMatch) {
      const token = mentionMatch[1].toLowerCase();
      if (token === 'anchor' || token === 'ceo' || token === 'julian') return 'exec-ceo';
      if (token === 'mirror' || token === 'aro' || token === 'claire') return 'exec-aro';
      if (token === 'forge' || token === 'cto' || token === 'marcus') return 'exec-cto';
      if (token === 'prism' || token === 'design' || token === 'stitch') return 'dept-cto-stitch';
      const dynamicMatch = Array.isArray(pack?.agents)
        ? pack.agents.find(
            (a) =>
              String(a?.nickname || '').toLowerCase() === token ||
              String(a?.id || '').toLowerCase() === token
          )
        : null;
      if (dynamicMatch?.id) return String(dynamicMatch.id);
    }
    return AIN_TALK_ROOM_RESPONDER[roomId] || 'exec-ceo';
  }

  function appendAinTalkMessage(store, msg) {
    if (!Array.isArray(store.ainTalkMessages)) store.ainTalkMessages = [];
    if (msg.workerJobId && store.ainTalkMessages.some((m) => m.workerJobId === msg.workerJobId && m.workerPhase === msg.workerPhase)) {
      return store.ainTalkMessages.find((m) => m.workerJobId === msg.workerJobId && m.workerPhase === msg.workerPhase);
    }
    const nextId =
      store.ainTalkMessages.reduce((max, m) => (Number(m.id) > max ? Number(m.id) : max), 0) + 1;
    const created = { id: nextId, ...msg };
    store.ainTalkMessages.push(created);
    if (store.ainTalkMessages.length > 80) {
      store.ainTalkMessages = store.ainTalkMessages.slice(-80);
    }
    // H1: Never broadcast private rooms (finance, audit, ceo-dm) over unauthenticated SSE
    if (!created.isPrivate) {
      broadcastSse(store, 'ain_talk_message', created);
    }
    return created;
  }

  async function waitForWorkerJobResult(jobId, maxWaitMs) {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const latest = await workerCoordinator.getJob(jobId);
      if (!latest) return null;
      if (latest.status === 'completed' || latest.status === 'failed' || latest.status === 'cancelled') {
        return latest;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return workerCoordinator.getJob(jobId);
  }

  async function runTenantAinTalkTurn({
    tenantId,
    roomId,
    rawBody,
    attachment,
    lang,
    isChairmanOperator = false,
  }) {
    const [store, packRec] = await Promise.all([
      getTenantStore(tenantId, { fresh: true }),
      getStoredPackRecord(tenantId),
    ]);
    if (!Array.isArray(store.ainTalkMessages)) store.ainTalkMessages = [];
    const targetAgentId = resolveAinTalkTargetAgent(rawBody, roomId, packRec?.pack);
    const nowMs = Date.now();
    const isPrivate = AIN_TALK_PRIVATE_SET.has(roomId);
    const intent = classifyAinTalkIntent(rawBody);
    const workerAllowed = workerCoordinator.isTenantAllowedForWorker(tenantId);

    if (intent.kind === 'dev' && workerAllowed && !isChairmanOperator) {
      return {
        ok: false,
        status: 403,
        code: 'DEV_JOB_REQUIRES_CHAIRMAN_SESSION',
        error: '실개발 및 Push 작업은 의장님 인증 세션에서만 지시할 수 있습니다.',
      };
    }

    const chairmanMessage = appendAinTalkMessage(store, {
      roomId,
      senderId: 'chairman',
      senderName: '의장님',
      senderRoleKo: 'Chairman',
      senderKind: 'chairman',
      recipientId: targetAgentId,
      bodyKo: rawBody,
      bodyEn: rawBody,
      isPrivate,
      attachmentUrl: attachment.url,
      attachmentName: attachment.name,
      attachmentMime: attachment.mime,
      createdAtMs: nowMs,
      createdAt: new Date(nowMs).toISOString(),
    });

    const profiles = brainRegistry.getProfiles(tenantId);
    const targetProfile = profiles[targetAgentId] || brainRegistry.updateProfile(tenantId, targetAgentId, {});
    const assignedEngine = targetProfile.modelId;
    const roomHistory = store.ainTalkMessages.filter((m) => m.roomId === roomId);
    const workerStatus = workerAllowed ? await workerCoordinator.getWorkerStatus(tenantId) : { online: false };
    const actorMeta = resolveAgentMeta(packRec?.pack, targetAgentId);

    // Track A: Real Dev / Push pipeline via Subscription OAuth Worker (Chairman-only)
    if (intent.kind === 'dev' && workerAllowed && isChairmanOperator) {
      const devJob = await workerCoordinator.createJob({
        tenantId,
        kind: 'dev',
        roomId,
        agentId: targetAgentId,
        assignedEngine,
        promptText: intent.cleanPrompt,
        payload: {
          chairmanMessageId: chairmanMessage.id,
          autoMergeRequested: intent.autoMergeRequested,
          trigger: intent.trigger,
          profiles,
          roomHistory: roomHistory.slice(-6).map((m) => ({
            senderName: m.senderName,
            senderRoleKo: m.senderRoleKo,
            bodyKo: sanitizeText(m.bodyKo || '', 240),
          })),
        },
        nowMs,
      });

      const ackBodyKo = workerStatus.online
        ? `실개발 파이프라인(${devJob.id})을 즉시 착수합니다. [CTO 구현 → ARO(Claude) 독립 감사 → 검증 → 브랜치 Push/머지 게이트] 순으로 진행 상황을 이 대화방에 실시간 보고하겠습니다.`
        : `실개발 지시(${devJob.id})를 구독 OAuth 실행 큐에 등록했습니다. 워커(${workerStatus.hostLabel || '로컬/VM'})가 연결되는 즉시 착수해 이 방에 진행 보고를 올리겠습니다.`;
      const ackBodyEn = workerStatus.online
        ? `Starting real dev pipeline (${devJob.id}): CTO implement -> ARO (Claude) independent audit -> verify -> push/merge gate. Live progress will stream here.`
        : `Queued dev directive (${devJob.id}) for the subscription OAuth worker. Execution will begin automatically once the worker is online.`;

      const replyMs = Date.now();
      const execReplyMessage = appendAinTalkMessage(store, {
        roomId,
        senderId: targetAgentId,
        senderName: targetProfile.nickname || actorMeta.name,
        senderRoleKo: targetProfile.role || actorMeta.role,
        senderKind: 'employee',
        recipientId: 'chairman',
        bodyKo: ackBodyKo,
        bodyEn: ackBodyEn,
        isPrivate,
        workerJobId: devJob.id,
        workerPhase: 'queued',
        createdAtMs: replyMs,
        createdAt: new Date(replyMs).toISOString(),
      });

      const visualEvent = {
        id: `evt_dev_${crypto.randomUUID().slice(0, 8)}`,
        tenantId,
        agentId: targetAgentId,
        action: 'WORKING',
        moveAction: 'WORK_FOCUS',
        projectArea: 'codebase',
        targetRef: devJob.id,
        meaningKo: `구독 OAuth 실개발 착수 (${devJob.id})`,
        sourceApp: 'oauth-worker',
        title: isPrivate ? `비공개 실개발 착수 (${devJob.id})` : `실개발 착수 (${devJob.id})`,
        workIntensity: 96,
        deskProps: { notebook: true, tablet: true },
        timestampIso: new Date(replyMs).toISOString(),
      };
      store.events.unshift(visualEvent);
      if (store.events.length > 60) store.events.length = 60;
      broadcastSse(store, 'office_event', visualEvent);
      broadcastSse(store, 'worker_job_update', { jobId: devJob.id, status: devJob.status, kind: 'dev', agentId: targetAgentId });
      appendAudit(store, `oauth-worker:${targetAgentId}`, 'WORKER_DEV_JOB_QUEUED', `${devJob.id} (${assignedEngine})`);
      await persistTenant(tenantId, store);

      return {
        ok: true,
        modelUsed: assignedEngine,
        executionMode: workerStatus.online ? 'subscription-oauth-dev' : 'subscription-oauth-dev-queued',
        aiPowered: true,
        workerJobId: devJob.id,
        approvalEmailSent: false,
        officeDirective: {
          moveAction: 'WORK_FOCUS',
          projectArea: 'codebase',
          targetRef: devJob.id,
          meaningKo: `구독 OAuth 실개발 착수 (${devJob.id})`,
          enqueueCommand: null,
        },
        message: chairmanMessage,
        reply: execReplyMessage,
      };
    }

    // Track B: Subscription OAuth Worker Chat/Review (Chairman-only + online worker + OAuth engine assigned)
    if (isChairmanOperator && workerAllowed && workerStatus.online && isSubscriptionOAuthModel(assignedEngine)) {
      const chatJob = await workerCoordinator.createJob({
        tenantId,
        kind: intent.kind === 'review' ? 'review' : 'chat',
        roomId,
        agentId: targetAgentId,
        assignedEngine,
        promptText: intent.cleanPrompt,
        payload: {
          chairmanMessageId: chairmanMessage.id,
          lang,
          profiles,
          roomHistory: roomHistory.slice(-8).map((m) => ({
            senderName: m.senderName,
            senderRoleKo: m.senderRoleKo,
            bodyKo: sanitizeText(m.bodyKo || '', 240),
          })),
        },
        nowMs,
      });
      broadcastSse(store, 'worker_job_update', { jobId: chatJob.id, status: 'pending', kind: chatJob.kind, agentId: targetAgentId });

      const buildSettledWorkerResponse = async (jobSnap) => {
        const latestStore = await getTenantStore(tenantId, { fresh: true });
        if (jobSnap.status === 'completed' && jobSnap.result?.replyKo) {
          const replyMs = Date.now();
          const engineUsed = sanitizeText(String(jobSnap.result.engineUsed || assignedEngine), 64);
          const existingCompletedMsg = (latestStore.ainTalkMessages || []).find(
            (m) => m.workerJobId === chatJob.id && m.workerPhase === 'completed'
          );
          const execReplyMessage =
            existingCompletedMsg ||
            appendAinTalkMessage(latestStore, {
              roomId,
              senderId: targetAgentId,
              senderName: targetProfile.nickname || actorMeta.name,
              senderRoleKo: targetProfile.role || actorMeta.role,
              senderKind: 'employee',
              recipientId: 'chairman',
              bodyKo: sanitizeText(String(jobSnap.result.replyKo), 1400),
              bodyEn: sanitizeText(String(jobSnap.result.replyEn || jobSnap.result.replyKo), 1400),
              isPrivate,
              workerJobId: chatJob.id,
              workerPhase: 'completed',
              createdAtMs: replyMs,
              createdAt: new Date(replyMs).toISOString(),
            });
          brainRegistry.pushMemory(tenantId, targetAgentId, {
            action: 'AIN_TALK_REPLY',
            targetZone: roomId,
            projectArea: 'codebase',
            meaningKo: `구독 OAuth(${engineUsed}) 응답 완료`,
            thought: `AIN Talk(${roomId}) 구독 OAuth 응답`,
            speech: '',
          });
          await persistTenant(tenantId, latestStore);
          return {
            ok: true,
            modelUsed: engineUsed,
            executionMode: 'subscription-oauth-cli',
            aiPowered: true,
            workerJobId: chatJob.id,
            approvalEmailSent: false,
            officeDirective: {
              moveAction: 'WORK_FOCUS',
              projectArea: 'codebase',
              targetRef: null,
              meaningKo: `구독 OAuth(${engineUsed}) 응답 완료`,
              enqueueCommand: null,
            },
            message: chairmanMessage,
            reply: execReplyMessage,
          };
        }

        if (jobSnap.status === 'failed') {
          const replyMs = Date.now();
          const engineUsed = sanitizeText(String(jobSnap.result?.engineUsed || assignedEngine), 64);
          const existingErrMsg = (latestStore.ainTalkMessages || []).find(
            (m) => m.workerJobId === chatJob.id && m.workerPhase === 'completed'
          );
          const errKo = sanitizeText(
            String(jobSnap.result?.replyKo || '구독 OAuth 워커 응답 처리 중 일시 오류가 발생했습니다.'),
            1400
          );
          const execReplyMessage =
            existingErrMsg ||
            appendAinTalkMessage(latestStore, {
              roomId,
              senderId: targetAgentId,
              senderName: targetProfile.nickname || actorMeta.name,
              senderRoleKo: targetProfile.role || actorMeta.role,
              senderKind: 'employee',
              recipientId: 'chairman',
              bodyKo: errKo,
              bodyEn: errKo,
              isPrivate,
              workerJobId: chatJob.id,
              workerPhase: 'completed',
              createdAtMs: replyMs,
              createdAt: new Date(replyMs).toISOString(),
            });
          await persistTenant(tenantId, latestStore);
          return {
            ok: true,
            modelUsed: engineUsed,
            executionMode: 'subscription-oauth-failed',
            aiPowered: false,
            workerJobId: chatJob.id,
            approvalEmailSent: false,
            message: chairmanMessage,
            reply: execReplyMessage,
          };
        }

        if (jobSnap.status === 'claimed') {
          const replyMs = Date.now();
          const pendingKo = `${targetProfile.nickname || actorMeta.name} 담당자가 구독 OAuth 엔진(${assignedEngine})으로 코드베이스를 확인 중입니다. 완료되는 대로 이 대화방에 이어서 보고하겠습니다.`;
          const pendingEn = `${targetProfile.nickname || actorMeta.name} is checking the codebase via subscription OAuth (${assignedEngine}) and will post the reply here shortly.`;
          const execReplyMessage = appendAinTalkMessage(latestStore, {
            roomId,
            senderId: targetAgentId,
            senderName: targetProfile.nickname || actorMeta.name,
            senderRoleKo: targetProfile.role || actorMeta.role,
            senderKind: 'employee',
            recipientId: 'chairman',
            bodyKo: pendingKo,
            bodyEn: pendingEn,
            isPrivate,
            workerJobId: chatJob.id,
            workerPhase: 'claimed',
            createdAtMs: replyMs,
            createdAt: new Date(replyMs).toISOString(),
          });
          await persistTenant(tenantId, latestStore);
          return {
            ok: true,
            modelUsed: assignedEngine,
            executionMode: 'subscription-oauth-async',
            aiPowered: true,
            workerJobId: chatJob.id,
            approvalEmailSent: false,
            message: chairmanMessage,
            reply: execReplyMessage,
          };
        }

        return null;
      };

      const settled = await waitForWorkerJobResult(chatJob.id, workerChatWaitMs);
      if (settled && (settled.status === 'completed' || settled.status === 'failed' || settled.status === 'claimed')) {
        const directReply = await buildSettledWorkerResponse(settled);
        if (directReply) return directReply;
      }

      // Still pending after wait: atomically cancel BEFORE Cloud Run Gemini fallback so worker never double-replies!
      const cancelled = await workerCoordinator.cancelPendingJob(chatJob.id);
      if (!cancelled) {
        const afterCancel = await workerCoordinator.getJob(chatJob.id);
        if (afterCancel && (afterCancel.status === 'completed' || afterCancel.status === 'failed' || afterCancel.status === 'claimed')) {
          const racedReply = await buildSettledWorkerResponse(afterCancel);
          if (racedReply) return racedReply;
        }
      }
    }

    // Track C: Cloud Run Gemini Fallback (worker offline or cloud model selected)
    const geminiClient = getGeminiClient ? getGeminiClient() : null;
    const projectSnapshot = await projectTelemetry.collectSnapshot({
      integrations: store.integrations,
      approvals: store.approvals,
      commands: store.commands,
    });
    const aiReply = await brainRegistry.replyInAinTalk({
      tenantId,
      roomId,
      agentId: targetAgentId,
      brandName: packRec?.pack?.tenant?.brandName || 'iNVTRY',
      userMessage: rawBody,
      recentRoomMessages: roomHistory,
      integrations: store.integrations,
      projectSnapshot,
      recentActivity: store.activityLog || [],
      lang,
      geminiClient,
    });

    if (!aiReply.ok) {
      await persistTenant(tenantId, store);
      return {
        ok: false,
        status: aiReply.code === 'BRAIN_RATE_LIMITED' ? 429 : aiReply.code === 'GEMINI_API_KEY_MISSING' ? 503 : 502,
        error: aiReply.error,
        code: aiReply.code,
        message: chairmanMessage,
      };
    }

    const replyMs = Date.now();
    const directive = aiReply.officeDirective || {
      moveAction: 'NONE',
      projectArea: 'codebase',
      targetRef: null,
      meaningKo: `AIN Talk(${roomId}) 지시 응답`,
      enqueueCommand: null,
    };

    const execReplyMessage = appendAinTalkMessage(store, {
      roomId,
      senderId: targetAgentId,
      senderName: aiReply.responder?.name || targetAgentId,
      senderRoleKo: aiReply.responder?.roleKo || 'EXEC',
      senderKind: 'employee',
      recipientId: 'chairman',
      bodyKo: aiReply.replyKo,
      bodyEn: aiReply.replyEn,
      isPrivate,
      createdAtMs: replyMs,
      createdAt: new Date(replyMs).toISOString(),
    });

    let queuedCmd = null;
    if (directive.enqueueCommand) {
      queuedCmd = {
        id: `cmd_talk_${crypto.randomUUID().slice(0, 8)}`,
        tenantId,
        agentId: targetAgentId,
        kind: 'ain-talk',
        note: directive.enqueueCommand,
        approvalId: null,
        externalUrl: null,
        aiBrief: aiReply.replyKo,
        briefMode: 'ain-talk-live',
        briefedAtIso: new Date(replyMs).toISOString(),
        status: 'pending',
        createdAtIso: new Date(replyMs).toISOString(),
        ackedAtIso: null,
        ackResult: null,
      };
      store.commands.unshift(queuedCmd);
      if (store.commands.length > 40) store.commands.length = 40;
      broadcastSse(store, 'command_update', queuedCmd);
    }

    const mappedOfficeAction =
      directive.moveAction === 'BOARDROOM'
        ? 'MEETING'
        : directive.moveAction === 'COFFEE'
          ? 'BREAK'
          : 'WORKING';

    const visualEvent = {
      id: `evt_talk_${crypto.randomUUID().slice(0, 8)}`,
      tenantId,
      agentId: targetAgentId,
      action: mappedOfficeAction,
      moveAction: directive.moveAction,
      projectArea: directive.projectArea,
      targetRef: directive.targetRef,
      meaningKo: directive.meaningKo,
      sourceApp: 'ain-talk',
      title: directive.meaningKo || `AIN Talk(${roomId}): ${rawBody.slice(0, 48)}`,
      workIntensity: 88,
      deskProps: { notebook: true, tablet: directive.projectArea === 'stitch' || directive.projectArea === 'cbt' },
      timestampIso: new Date(replyMs).toISOString(),
    };
    store.events.unshift(visualEvent);
    if (store.events.length > 60) store.events.length = 60;
    broadcastSse(store, 'office_event', visualEvent);

    const activityEntry = recordActivity(store, {
      agentId: targetAgentId,
      agentName: actorMeta.name,
      role: actorMeta.role,
      source: 'ain-talk',
      action: directive.moveAction !== 'NONE' ? directive.moveAction : 'WORK_FOCUS',
      targetZone:
        directive.moveAction === 'BOARDROOM'
          ? 'boardroom'
          : directive.moveAction === 'WINDOW'
            ? 'window'
            : directive.moveAction === 'COFFEE'
              ? 'espresso'
              : 'desk',
      projectArea: directive.projectArea,
      targetRef: directive.targetRef,
      meaningKo: directive.meaningKo,
      modelId: aiReply.modelId,
    });

    appendAudit(store, `ain-talk:${targetAgentId}`, 'AIN_TALK_REPLY', `[${aiReply.modelId}] ${roomId} · ${directive.moveAction}`);
    await persistTenant(tenantId, store, queuedCmd);

    return {
      ok: true,
      modelUsed: aiReply.modelId,
      executionMode: 'cloud-gemini-fallback',
      aiPowered: true,
      approvalEmailSent: false,
      officeDirective: directive,
      queuedCommand: queuedCmd,
      activityEntry,
      message: chairmanMessage,
      reply: execReplyMessage,
    };
  }

  router.get('/tenants/:tenantId/ain-talk/messages', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId, { fresh: true });
    const allowPrivate = !failClosedInProduction || (await isVerifiedPrivateReader(req, tenantId));
    const rawMessages = Array.isArray(store.ainTalkMessages) ? store.ainTalkMessages : [];
    const messages = allowPrivate ? rawMessages : rawMessages.filter((m) => !m?.isPrivate);
    res.json({
      ok: true,
      tenantId,
      chairmanAuthenticated: allowPrivate,
      messages,
    });
  });

  router.post('/tenants/:tenantId/ain-talk/messages', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const roomId = String(req.body?.roomId || 'all-hands').trim();
    if (!AIN_TALK_ROOMS_SET.has(roomId)) {
      res.status(400).json({ ok: false, error: '유효하지 않은 대화방입니다.' });
      return;
    }
    const attachment = sanitizeTalkAttachment(req.body?.attachmentUrl, req.body?.attachmentName);
    const rawBody =
      sanitizeText(String(req.body?.body || ''), 1000) ||
      (attachment.name ? `[첨부 파일] ${attachment.name}` : '');
    if (!rawBody) {
      res.status(400).json({ ok: false, error: '메시지를 입력해 주세요.' });
      return;
    }
    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const isChairmanOperator = await isVerifiedOperator(req);
    const turn = await runTenantAinTalkTurn({
      tenantId,
      roomId,
      rawBody,
      attachment,
      lang,
      isChairmanOperator,
    });
    if (!turn.ok) {
      res.status(turn.status || 502).json({ ok: false, code: turn.code, error: turn.error });
      return;
    }
    res.status(201).json(turn);
  });

  router.post('/tenants/:tenantId/ain-talk/stream', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const roomId = String(req.body?.roomId || 'all-hands').trim();
    if (!AIN_TALK_ROOMS_SET.has(roomId)) {
      res.status(400).json({ ok: false, error: '유효하지 않은 대화방입니다.' });
      return;
    }
    const attachment = sanitizeTalkAttachment(req.body?.attachmentUrl, req.body?.attachmentName);
    const rawBody =
      sanitizeText(String(req.body?.body || ''), 1000) ||
      (attachment.name ? `[첨부 파일] ${attachment.name}` : '');
    if (!rawBody) {
      res.status(400).json({ ok: false, error: '메시지를 입력해 주세요.' });
      return;
    }
    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const isChairmanOperator = await isVerifiedOperator(req);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const writeEvent = (eventName, payload) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      writeEvent('meta', { roomId, tenantId });
      const turn = await runTenantAinTalkTurn({
        tenantId,
        roomId,
        rawBody,
        attachment,
        lang,
        isChairmanOperator,
      });
      if (!turn.ok) {
        writeEvent('error', { ok: false, code: turn.code, error: turn.error });
        res.end();
        return;
      }
      const streamText = lang === 'en' ? turn.reply.bodyEn : turn.reply.bodyKo;
      for (let i = 0; i < streamText.length; i += 32) {
        writeEvent('text_delta', { delta: streamText.slice(i, i + 32) });
      }
      writeEvent('done', turn);
      res.end();
    } catch {
      writeEvent('error', { ok: false, error: '메시지 처리 중 일시적인 오류가 발생했습니다.' });
      res.end();
    }
  });

  return { AIN_TALK_PRIVATE_SET, appendAinTalkMessage };
}
