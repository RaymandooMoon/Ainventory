/**
 * Routes: human -> AI command bus, confirmed approval execution, live approval sync, command list/ack.
 */
import { REPO_SLUG_RE, isSafeOutboundCallbackUrl, sanitizeDeskProps, sanitizeText } from './guards.js';
import { collectLiveApprovalCandidates } from '../officePlatformAdapters.js';
import { createServerLogger } from '../serverLogger.js';
import crypto from 'node:crypto';
import { describeDispatchForBrief } from '../officeCommandDispatch.js';
import { executeApprovedAction, generateExecutiveQuickBrief } from '../officePlatformExecutor.js';
import { parseServerSlashDirective } from '../officePlatformSaasHelpers.js';

const serverLog = createServerLogger('officePlatformRouter');

export function registerCommandRoutes(router, ctx) {
  const {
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
  } = ctx;

  // 5. Bi-Directional Human -> AI Command & Approval Bus (SSRF-Safe Push + Pull Command Queue)
  router.post('/tenants/:tenantId/commands', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId, { fresh: true });
    const body = req.body || {};
    const kind = String(body.kind || 'message').toLowerCase();
    const agentId = sanitizeText(body.agentId || 'exec-ceo', 64);
    const note = sanitizeText(body.note || body.message || '', 240);

    let updatedApproval = null;
    let queuedCommand = null;
    let callbackTarget = typeof body.callbackUrl === 'string' ? body.callbackUrl.trim() : '';

    if (kind === 'approve' || kind === 'reject') {
      const approvalId = sanitizeText(body.approvalId || '', 64);
      const item = store.approvals.find((a) => a.id === approvalId);
      if (!item) {
        res.status(404).json({ ok: false, error: 'Approval item not found' });
        return;
      }
      item.status = kind === 'approve' ? 'approved' : 'rejected';
      item.decidedAtIso = new Date().toISOString();
      item.decisionNote = note || (kind === 'approve' ? '의장님 승인 완료' : '의장님 반려');
      updatedApproval = item;
      if (!callbackTarget && item.callbackUrl) callbackTarget = item.callbackUrl;

      queuedCommand = await queueCommand(tenantId, store, {
        agentId: item.agentId,
        kind,
        note: `${item.title} — ${item.decisionNote}`,
        approvalId: item.id,
        externalUrl: item.externalUrl ?? null,
      });

      broadcastSse(store, 'approval_update', item);
      broadcastSse(store, 'office_event', {
        id: `evt_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId: item.agentId,
        action: kind === 'approve' ? 'WORKING' : 'COMPLETE',
        sourceApp: 'human-command',
        title: kind === 'approve' ? `승인 확인! "${item.title}" 즉시 실행합니다.` : `"${item.title}" 반려 확인했습니다.`,
        externalUrl: item.externalUrl ?? null,
        deskProps: { documents: false },
        createdAtIso: item.decidedAtIso,
      });
      appendAudit(store, 'human-owner', `APPROVAL_${item.status.toUpperCase()}`, `${item.title} (${item.id})`);
    } else {
      const parsedSlash = parseServerSlashDirective(note, agentId);
      const effectiveAgentId = parsedSlash.primaryAgentId || agentId;
      const directiveText = note || '직접 지시 수신 · 즉시 처리 중';
      queuedCommand = await queueCommand(tenantId, store, {
        agentId: effectiveAgentId,
        kind: parsedSlash.commandKind || 'message',
        note: directiveText,
        externalUrl:
          typeof body.externalUrl === 'string' && /^https?:\/\//i.test(body.externalUrl.trim())
            ? body.externalUrl.trim().slice(0, 320)
            : null,
      });
      const ev = {
        id: `evt_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId: effectiveAgentId,
        action: parsedSlash.officeAction || 'WORKING',
        sourceApp: parsedSlash.commandKind === 'goal' ? 'slash-goal' : 'human-command',
        title: parsedSlash.decomposedPlan ? parsedSlash.decomposedPlan[0].task : directiveText,
        externalUrl: queuedCommand.externalUrl,
        workIntensity: 94,
        deskProps: sanitizeDeskProps(body.deskProps) || { notebook: true },
        createdAtIso: queuedCommand.createdAtIso,
      };
      store.events.unshift(ev);
      if (Array.isArray(parsedSlash.decomposedPlan) && parsedSlash.decomposedPlan.length > 1) {
        for (const step of parsedSlash.decomposedPlan.slice(1)) {
          const stepEv = {
            id: `evt_${crypto.randomUUID().slice(0, 10)}`,
            tenantId,
            agentId: step.agentId,
            action: 'WORKING',
            sourceApp: parsedSlash.commandKind === 'goal' ? 'slash-goal' : 'human-command',
            title: step.task,
            externalUrl: queuedCommand.externalUrl,
            workIntensity: 90,
            deskProps: { notebook: true, tablet: true },
            createdAtIso: new Date().toISOString(),
          };
          store.events.unshift(stepEv);
          broadcastSse(store, 'office_event', stepEv);
        }
      }
      if (store.events.length > 60) store.events.length = 60;
      broadcastSse(store, 'office_event', ev);
      appendAudit(
        store,
        'human-owner',
        parsedSlash.commandKind === 'goal' ? 'SLASH_GOAL' : 'DIRECT_COMMAND',
        `${effectiveAgentId}: ${ev.title}`
      );
      req._slashMeta = {
        commandKind: parsedSlash.commandKind,
        decomposedPlan: parsedSlash.decomposedPlan,
      };

      // Track 1: hand the directive to the subscription-OAuth worker when this tenant/session/engine allows it
      const packRec = await getStoredPackRecord(tenantId);
      await dispatchCommandToWorker(tenantId, store, queuedCommand, {
        isOperator: await isVerifiedOperator(req),
      });

      // Track 2 (Hybrid): Immediate server-side Gemini first-pass persona briefing grounded in live 6-system telemetry
      const persona = resolveAgentMeta(packRec?.pack, effectiveAgentId);
      const runBriefTask = async () => {
        try {
          const geminiClient = getGeminiClient ? getGeminiClient() : null;
          const brief = await generateExecutiveQuickBrief({
            geminiClient,
            tenantId,
            brandName: packRec?.pack?.tenant?.brandName || 'iNVTRY',
            agentId: effectiveAgentId,
            agentName: persona.name,
            agentRole: persona.role,
            directive: directiveText,
            integrations: store.integrations,
            recentEvents: store.events.slice(0, 5),
            rateLimitState: briefRateLimits,
            dispatchSummary: describeDispatchForBrief(queuedCommand),
          });
          if (brief?.ok && brief.text) {
            queuedCommand.aiBrief = brief.text;
            queuedCommand.briefMode = brief.mode || 'gemini-live';
            queuedCommand.briefFallbackReason = brief.fallbackReason ?? null;
            queuedCommand.briefedAtIso = new Date().toISOString();
            const briefEv = {
              id: `evt_${crypto.randomUUID().slice(0, 10)}`,
              tenantId,
              agentId,
              action: 'WORKING',
              sourceApp: 'gemini-brief',
              title: brief.text,
              summary: `1차 브리핑 (${queuedCommand.briefMode}) · 명령 ${queuedCommand.id}`,
              externalUrl: queuedCommand.externalUrl,
              workIntensity: 90,
              deskProps: { notebook: true, tablet: true },
              createdAtIso: queuedCommand.briefedAtIso,
            };
            store.events.unshift(briefEv);
            if (store.events.length > 60) store.events.length = 60;
            broadcastSse(store, 'command_update', queuedCommand);
            broadcastSse(store, 'office_event', briefEv);
            await persistTenant(tenantId, store, queuedCommand);
          }
        } catch (err) {
          serverLog.warn('quick_brief_failed', err);
          // Strictly fail-open: Pull queue remains unaffected
        }
      };

      if (body.awaitBrief === true) {
        await runBriefTask();
      } else {
        void runBriefTask();
      }
    }

    // Optional SSRF-safe signed outbound webhook dispatch back to public HTTPS AI runtime
    let outboundDispatch = { attempted: false, ok: false, blockedReason: null };
    if (callbackTarget) {
      if (!isSafeOutboundCallbackUrl(callbackTarget)) {
        outboundDispatch = { attempted: false, ok: false, blockedReason: 'SSRF_BLOCKED_UNSAFE_URL' };
      } else {
        const payloadStr = JSON.stringify({
          tenantId,
          kind,
          agentId,
          note,
          commandId: queuedCommand?.id ?? null,
          approval: updatedApproval,
          sentAtIso: new Date().toISOString(),
        });
        const sig = hmacSecret
          ? `sha256=${crypto.createHmac('sha256', hmacSecret).update(payloadStr).digest('hex')}`
          : '';
        try {
          if (outboundDispatcher) {
            await outboundDispatcher(callbackTarget, payloadStr, sig);
          } else {
            await fetch(callbackTarget, {
              method: 'POST',
              redirect: 'manual',
              headers: {
                'Content-Type': 'application/json',
                ...(sig ? { 'X-Office-Signature-256': sig } : {}),
              },
              body: payloadStr,
              signal: AbortSignal.timeout(4000),
            });
          }
          outboundDispatch = { attempted: true, ok: true, blockedReason: null };
        } catch (err) {
          outboundDispatch = { attempted: true, ok: false, blockedReason: String(err?.message || 'DISPATCH_FAILED') };
        }
      }
    }

    await persistTenant(tenantId, store, queuedCommand);
    res.json({
      ok: true,
      approval: updatedApproval,
      command: queuedCommand,
      commandKind: req._slashMeta?.commandKind || kind,
      decomposedPlan: req._slashMeta?.decomposedPlan || null,
      outboundDispatch,
    });
  });

  // 5a. 2-Step Confirmed Real Production Action Executor (GitHub PR Merge / Actions Dispatch / CBT Triage)
  router.post('/tenants/:tenantId/approvals/:approvalId/execute', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const body = req.body || {};
    if (body.confirm !== true) {
      res.status(400).json({
        ok: false,
        code: 'CONFIRMATION_REQUIRED',
        error: '2단계 안전 확인(confirm: true)이 필요합니다.',
      });
      return;
    }

    const store = await getTenantStore(tenantId, { fresh: true });
    const approvalId = sanitizeText(req.params.approvalId || '', 64);
    const item = store.approvals.find((a) => a.id === approvalId);
    if (!item) {
      res.status(404).json({ ok: false, error: 'Approval item not found' });
      return;
    }
    if (item.status === 'rejected') {
      res.status(409).json({
        ok: false,
        code: 'ALREADY_REJECTED',
        error: '이미 반려된 결재 항목은 실행할 수 없습니다.',
        approval: item,
      });
      return;
    }
    if (item.executionStatus === 'executed') {
      res.status(409).json({
        ok: false,
        code: 'ALREADY_EXECUTED',
        error: '이미 실행 완료된 결재 항목입니다.',
        approval: item,
      });
      return;
    }
    if (item.executionStatus === 'executing') {
      res.status(409).json({
        ok: false,
        code: 'EXECUTION_IN_PROGRESS',
        error: '동일 결재 항목이 이미 실행 중입니다.',
        approval: item,
      });
      return;
    }

    // Atomic cross-instance claim before async external execution to prevent concurrent double-execution
    const claimedExec = await acquireApprovalExecutionClaim(tenantId, approvalId);
    if (!claimedExec) {
      res.status(409).json({
        ok: false,
        code: 'EXECUTION_IN_PROGRESS',
        error: '동일 결재 항목이 이미 실행 중이거나 실행 완료되었습니다.',
        approval: item,
      });
      return;
    }

    item.executionStatus = 'executing';
    const actionType = String(body.actionType || item.actionType || 'standard').toLowerCase();
    let execResult;
    try {
      execResult = await executeApprovedAction({
        tenantId,
        approval: item,
        actionType,
        payload: body.payload && typeof body.payload === 'object' ? body.payload : body,
        db,
        env,
        fetchImpl: fetchImpl || fetch,
        cbtTriageUpdater,
      });
    } catch (err) {
      item.executionStatus = 'failed';
      execResult = { ok: false, code: 'EXECUTION_UNEXPECTED_ERROR', error: String(err?.message || 'Execution failed') };
    } finally {
      await finalizeApprovalExecutionClaim(approvalId, Boolean(execResult?.ok)).catch(() => {});
    }

    const nowIso = new Date().toISOString();
    item.executionResult = execResult;
    if (execResult.ok) {
      item.status = 'approved';
      item.executionStatus = 'executed';
      item.decidedAtIso = nowIso;
      item.decisionNote = sanitizeText(execResult.summary || body.note || '2단계 승인 실행 완료', 200);

      const ev = {
        id: `evt_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId: item.agentId || 'exec-cto',
        action: 'COMPLETE',
        sourceApp: actionType.startsWith('github') ? 'github' : item.sourceApp || 'human-command',
        title: item.decisionNote,
        summary: `2단계 실행 완료 (${actionType})`,
        externalUrl: execResult.externalUrl || item.externalUrl || null,
        workIntensity: 84,
        deskProps: { documents: false, notebook: true },
        createdAtIso: nowIso,
      };
      store.events.unshift(ev);
      if (store.events.length > 60) store.events.length = 60;
      broadcastSse(store, 'approval_update', item);
      broadcastSse(store, 'office_event', ev);
      appendAudit(store, 'human-owner', `EXECUTE_${actionType.toUpperCase()}_OK`, item.decisionNote);
      await persistTenant(tenantId, store);
      res.json({ ok: true, approval: item, execution: execResult });
      return;
    }

    item.executionStatus = 'failed';
    appendAudit(
      store,
      'human-owner',
      `EXECUTE_${actionType.toUpperCase()}_FAIL`,
      `${execResult.code || 'ERROR'}: ${execResult.error || '실행 실패'}`
    );
    broadcastSse(store, 'approval_update', item);
    await persistTenant(tenantId, store);
    res.status(422).json({
      ok: false,
      code: execResult.code || 'EXECUTION_FAILED',
      error: execResult.error || '실행에 실패했습니다.',
      manualUrl: execResult.manualUrl || item.externalUrl || null,
      approval: item,
      execution: execResult,
    });
  });

  // 5a-2. Sync Live Open GitHub PRs & Pending CBT Feedback Reports into Approval Inbox (Idempotent)
  router.post('/tenants/:tenantId/sync-live-approvals', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const store = await getTenantStore(tenantId);
    const packRec = await getStoredPackRecord(tenantId);
    const reqRepo = typeof req.body?.githubRepo === 'string' ? req.body.githubRepo.trim() : '';
    const resolvedRepo =
      (REPO_SLUG_RE.test(reqRepo) && reqRepo) ||
      packRec?.pack?.tenant?.githubRepo ||
      (tenantId === 'invtry-hq' ? githubRepo : '');
    const includeCbt = tenantId === 'invtry-hq' && req.body?.includeCbt !== false;

    const candidates = await collectLiveApprovalCandidates({
      db,
      env,
      fetchImpl,
      githubRepo: resolvedRepo,
      includeCbt,
    });

    const existingKeys = new Set(store.approvals.map((a) => a.externalKey).filter(Boolean));
    const added = [];
    for (const c of candidates) {
      if (c.externalKey && existingKeys.has(c.externalKey)) continue;
      const nowIso = new Date().toISOString();
      const item = {
        id: `apr_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId: c.agentId || 'exec-aro',
        sourceApp: c.sourceApp || 'github',
        actionType: c.actionType || 'standard',
        externalKey: c.externalKey || null,
        meta: c.meta || null,
        title: c.title,
        summary: c.summary || '',
        externalUrl: c.externalUrl || null,
        callbackUrl: null,
        status: 'pending',
        executionStatus: null,
        executionResult: null,
        createdAtIso: nowIso,
        decidedAtIso: null,
        decisionNote: null,
      };
      store.approvals.unshift(item);
      existingKeys.add(c.externalKey);
      added.push(item);
      broadcastSse(store, 'approval_update', item);
    }

    if (store.approvals.length > 40) store.approvals.length = 40;
    if (added.length > 0) {
      appendAudit(store, 'live-sync', 'SYNC_APPROVALS', `실데이터 결재 항목 ${added.length}건 동기화 (${resolvedRepo || tenantId})`);
      await persistTenant(tenantId, store);
    }

    res.json({
      ok: true,
      tenantId,
      addedCount: added.length,
      totalScanned: candidates.length,
      added,
      approvals: store.approvals.slice(0, 25),
    });
  });

  // 5b. Pull Command Queue Polling (for firewalled local Antigravity / Claude Code / Cursor)
  router.get('/tenants/:tenantId/commands', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId);
    const agentFilter = sanitizeText(String(req.query?.agentId || ''), 64);
    const includeAcked = String(req.query?.includeAcked || '') === 'true';
    const limit = Math.max(1, Math.min(25, Number(req.query?.limit || 10) || 10));
    const filtered = store.commands
      .filter((c) => (includeAcked ? true : c.status === 'pending'))
      .filter((c) => (!agentFilter ? true : c.agentId === agentFilter))
      .slice(0, limit);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, tenantId, commands: filtered });
  });

  // 5c. Acknowledge / Complete Pulled Command
  router.post('/tenants/:tenantId/commands/:commandId/ack', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const commandId = sanitizeText(req.params.commandId || '', 64);
    const result = await ackQueuedCommand(tenantId, commandId, req.body || {});
    if (result.error) {
      res.status(result.statusCode || 400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, command: result.command, event: result.event });
  });
}
