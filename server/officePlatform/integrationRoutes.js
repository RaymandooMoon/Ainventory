/**
 * Routes: MCP JSON-RPC endpoint, GitHub/Cloudflare/GCP/agent-tool webhook adapters and live probe.
 */
import { MCP_TOOLS } from './mcpTools.js';
import { REPO_SLUG_RE, constantTimeEquals, isSafeOutboundCallbackUrl, sanitizeText, verifyHmacSignature } from './guards.js';
import { mapAgentToolToOfficeEvent, mapCloudflareWebhookToOfficeEvent, mapGcpWebhookToOfficeEvent, mapGithubWebhookToOfficeEvent, runLiveInfrastructureProbe } from '../officePlatformAdapters.js';

export function registerIntegrationRoutes(router, ctx) {
  const {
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
  } = ctx;

  // 6. Native Model Context Protocol (MCP) JSON-RPC 2.0 Endpoint (8 Tools)
  router.post('/tenants/:tenantId/mcp', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const rpc = req.body || {};
    const id = rpc.id ?? null;
    const method = String(rpc.method || '');

    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'spatial-ai-hq-mcp', version: '2.0.0' },
          capabilities: { tools: {} },
        },
      });
      return;
    }

    if (method === 'tools/list') {
      res.json({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
      return;
    }

    if (method === 'tools/call') {
      const params = rpc.params || {};
      const toolName = String(params.name || '');
      const args = params.arguments || {};

      if (toolName === 'office_poll_commands') {
        const store = await getTenantStore(tenantId);
        const agentFilter = sanitizeText(String(args.agentId || ''), 64);
        const includeAcked = Boolean(args.includeAcked);
        const limit = Math.max(1, Math.min(25, Number(args.limit || 10) || 10));
        const commands = store.commands
          .filter((c) => (includeAcked ? true : c.status === 'pending' && c.dispatchMode !== 'oauth-worker'))
          .filter((c) => (!agentFilter ? true : c.agentId === agentFilter))
          .slice(0, limit);
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: true, tool: toolName, commands }) }],
          },
        });
        return;
      }

      if (toolName === 'office_ack_command') {
        const acked = await ackQueuedCommand(tenantId, sanitizeText(String(args.commandId || ''), 64), args);
        if (acked.error) {
          res.status(acked.statusCode || 404).json({
            jsonrpc: '2.0',
            id,
            error: { code: -32004, message: acked.error },
          });
          return;
        }
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ ok: true, tool: toolName, command: acked.command, eventId: acked.event.id }),
              },
            ],
          },
        });
        return;
      }

      let mapped = null;
      if (toolName === 'office_report_work') {
        mapped = {
          agentId: args.agentId,
          action: 'WORKING',
          sourceApp: args.sourceApp || 'antigravity',
          title: args.title || 'MCP 작업 진행 중',
          externalUrl: args.externalUrl,
          workIntensity: args.workIntensity ?? 90,
          deskProps: args.deskProps,
        };
      } else if (toolName === 'office_set_desk_props') {
        mapped = {
          agentId: args.agentId,
          action: 'DESK_PROPS',
          sourceApp: 'antigravity',
          title: args.title || '책상 위 소품 실시간 배치 업데이트',
          deskProps: args.deskProps,
        };
      } else if (toolName === 'office_attend_meeting') {
        mapped = {
          agentId: args.agentId,
          action: 'MEETING',
          sourceApp: 'antigravity',
          title: args.title || '노트북 챙겨 외부 회의 이동',
        };
      } else if (toolName === 'office_take_break') {
        mapped = {
          agentId: args.agentId,
          action: 'BREAK',
          sourceApp: 'antigravity',
          title: args.note || '에스프레소 바 잠시 다녀옵니다.',
        };
      } else if (toolName === 'office_control_environment') {
        mapped = {
          agentId: args.agentId,
          action: typeof args.curtainsClosed === 'boolean' ? 'CURTAIN' : 'LIGHTS',
          sourceApp: 'antigravity',
          title: args.reason || '임원실 환경 자동 조절',
          curtainsClosed: args.curtainsClosed,
          lightsMode: args.lightsMode,
        };
      } else if (toolName === 'office_request_approval') {
        mapped = {
          agentId: args.agentId,
          action: 'APPROVAL_REQUEST',
          sourceApp: args.sourceApp || 'antigravity',
          title: args.title || '인간 승인 요청',
          summary: args.summary || '',
          externalUrl: args.externalUrl,
          callbackUrl: args.callbackUrl,
          requiresApproval: true,
        };
      } else {
        res.status(404).json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
        });
        return;
      }

      const result = await ingestOfficeEvent(tenantId, mapped);
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: true,
                tool: toolName,
                eventId: result.ev?.id,
                approvalId: result.approval?.id ?? null,
              }),
            },
          ],
        },
      });
      return;
    }

    res.status(400).json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported JSON-RPC method: ${method}` },
    });
  });

  // 7. Live Production Adapter — GitHub PR / CI / Push Webhook
  router.post('/tenants/:tenantId/adapters/github', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;

    const ghSig = req.headers['x-hub-signature-256'];
    const ghAuthed = Boolean(githubWebhookSecret && verifyHmacSignature(req.rawBody || '', ghSig, githubWebhookSecret));
    if (!ghAuthed && !(await authorizeWrite(req, res, tenantId))) return;

    const ghEvent = String(req.headers['x-github-event'] || req.body?.event || 'push');
    const normalized = mapGithubWebhookToOfficeEvent(ghEvent, req.body || {});
    const result = await ingestOfficeEvent(tenantId, normalized.event, normalized.integration);
    res.status(202).json({ ok: true, adapter: 'github', event: result.ev, approval: result.approval });
  });

  // 8. Live Production Adapter — Cloudflare Edge / Pages / WAF Notification Webhook
  router.post('/tenants/:tenantId/adapters/cloudflare', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;

    const cfToken = String(req.headers['cf-webhook-auth'] || '').trim();
    const cfAuthed = Boolean(cloudflareWebhookSecret && constantTimeEquals(cfToken, cloudflareWebhookSecret));
    if (!cfAuthed && !(await authorizeWrite(req, res, tenantId))) return;

    const normalized = mapCloudflareWebhookToOfficeEvent(req.body || {});
    const result = await ingestOfficeEvent(tenantId, normalized.event, normalized.integration);
    res.status(202).json({ ok: true, adapter: 'cloudflare', event: result.ev, approval: result.approval });
  });

  // 9. Live Production Adapter — GCP Cloud Monitoring / Cloud Run Alerting Webhook
  router.post('/tenants/:tenantId/adapters/gcp', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;

    const gcpToken = String(req.headers['x-gcp-webhook-token'] || req.query?.token || '').trim();
    const gcpAuthed = Boolean(gcpWebhookToken && constantTimeEquals(gcpToken, gcpWebhookToken));
    if (!gcpAuthed && !(await authorizeWrite(req, res, tenantId))) return;

    const normalized = mapGcpWebhookToOfficeEvent(req.body || {});
    const result = await ingestOfficeEvent(tenantId, normalized.event, normalized.integration);
    res.status(202).json({ ok: true, adapter: 'gcp', event: result.ev, approval: result.approval });
  });

  // 10. Live Production Adapter — Antigravity Session / Google Stitch / Gemini Virtual Browser
  router.post('/tenants/:tenantId/adapters/agent-tool', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const normalized = mapAgentToolToOfficeEvent(req.body || {});
    if (String(req.body?.phase || req.body?.action).toUpperCase() === 'HEARTBEAT') {
      // Refresh integration state over SSE without appending a WORKING event on every tick.
      const store = await getTenantStore(tenantId);
      updateIntegration(store, normalized.integration);
      await persistTenant(tenantId, store);
      return res.status(202).json({ ok: true, adapter: normalized.integration.id, event: null, approval: null });
    }
    const result = await ingestOfficeEvent(tenantId, normalized.event, normalized.integration);
    res.status(202).json({
      ok: true,
      adapter: normalized.integration.id,
      event: result.ev,
      approval: result.approval,
    });
  });

  // 11. Real-Time 6/6 Live Infrastructure Probe (Tenant-Isolated Repo/Domain + Stitch + Gemini Browser)
  router.post('/tenants/:tenantId/telemetry/live-probe', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;

    const store = await getTenantStore(tenantId);
    const packRec = await getStoredPackRecord(tenantId);
    const reqRepo = typeof req.body?.githubRepo === 'string' ? req.body.githubRepo.trim() : '';
    const reqProbeUrl = typeof req.body?.probeUrl === 'string' ? req.body.probeUrl.trim() : '';
    const reqBrowserUrl = typeof req.body?.browserProbeUrl === 'string' ? req.body.browserProbeUrl.trim() : '';

    if (reqProbeUrl && !isSafeOutboundCallbackUrl(reqProbeUrl)) {
      res.status(400).json({
        ok: false,
        code: 'SSRF_BLOCKED_UNSAFE_URL',
        error: '허용되지 않는 내부/메타데이터 probeUrl입니다.',
      });
      return;
    }
    if (reqBrowserUrl && !isSafeOutboundCallbackUrl(reqBrowserUrl)) {
      res.status(400).json({
        ok: false,
        code: 'SSRF_BLOCKED_UNSAFE_URL',
        error: '허용되지 않는 내부/메타데이터 browserProbeUrl입니다.',
      });
      return;
    }

    const resolvedRepo =
      (REPO_SLUG_RE.test(reqRepo) && reqRepo) ||
      packRec?.pack?.tenant?.githubRepo ||
      (tenantId === 'invtry-hq' ? githubRepo : `${tenantId}/workspace`);
    const resolvedProbeUrl =
      reqProbeUrl ||
      (packRec?.pack?.tenant?.probeUrl && isSafeOutboundCallbackUrl(packRec.pack.tenant.probeUrl)
        ? packRec.pack.tenant.probeUrl
        : '') ||
      (tenantId === 'invtry-hq' ? cloudflareProbeUrl : '');
    const resolvedBrowserUrl = reqBrowserUrl || '';

    const updates = await runLiveInfrastructureProbe({
      fetchImpl,
      env,
      tenantId,
      githubRepo: resolvedRepo,
      cloudflareProbeUrl: resolvedProbeUrl,
      browserProbeUrl: resolvedBrowserUrl,
      stitchDir,
      dbDialect,
      connectedViewers: store.subscribers.size,
      pendingApprovals: store.approvals.filter((a) => a.status === 'pending').length,
      pendingCommands: store.commands.filter((c) => c.status === 'pending').length,
      existingIntegrations: store.integrations,
    });

    for (const patch of Object.values(updates)) {
      updateIntegration(store, patch);
    }
    appendAudit(
      store,
      'live-probe',
      'INFRA_PROBE',
      `6대 커넥터 실시간 상태 점검 완료 (${resolvedRepo || tenantId})`
    );
    await persistTenant(tenantId, store);

    res.json({
      ok: true,
      tenantId,
      probedAtIso: new Date().toISOString(),
      integrations: store.integrations,
    });
  });
}
