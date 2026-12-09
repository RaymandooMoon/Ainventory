/**
 * Spatial AI HQ Platform — Universal External Agent & App Bridge Router
 * Mounted at `/api/office-platform/v1`
 *
 * Enables ANY external client's AI workforce (Claude Code, Gemini, OpenAI Agents, LangGraph,
 * CrewAI, n8n, GitHub Actions, Linear, Slack, Stripe) to connect bi-directionally to a
 * delivered white-label 2D Pre-Rendered Virtual Headquarters:
 *
 * - GET  /health                         — Protocol capabilities & active tenant metrics
 * - GET  /tenants/:tenantId/state        — Live tenant room state, events, approvals & audit log
 * - GET  /tenants/:tenantId/stream       — Real-time SSE push stream (<100ms live movement)
 * - POST /tenants/:tenantId/events       — Universal Inbound Webhook API (API key / HMAC-SHA256)
 * - POST /tenants/:tenantId/commands     — Human -> AI bi-directional command & approval bus (SSRF-safe)
 * - POST /tenants/:tenantId/mcp          — Native Model Context Protocol (MCP) JSON-RPC 2.0 Server
 */

import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_ACTIONS = new Set([
  'START',
  'WORKING',
  'MEETING',
  'BREAK',
  'ALERT',
  'CURTAIN',
  'LIGHTS',
  'DESK_PROPS',
  'APPROVAL_REQUEST',
  'COMPLETE',
]);

const ALLOWED_DESK_PROPS = ['coffee', 'notebook', 'tablet', 'documents', 'headphones'];

function sanitizeDeskProps(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  /** @type {Record<string, boolean>} */
  const out = {};
  let hasAny = false;
  for (const key of ALLOWED_DESK_PROPS) {
    if (typeof raw[key] === 'boolean') {
      out[key] = raw[key];
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

const TENANT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;

function sanitizeText(value, maxLen = 180) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

/**
 * Strict SSRF guard for outbound human->agent webhook callbacks.
 * Blocks loopback, RFC1918 private networks, link-local metadata IPs, and non-HTTP(S) schemes.
 */
export function isSafeOutboundCallbackUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '::1' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80')
  ) {
    return false;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return false;
    }
  }
  return true;
}

export function verifyHmacSignature(rawBody, signatureHeader, secret) {
  if (!secret) return true;
  if (typeof signatureHeader !== 'string' || !signatureHeader.trim()) return false;
  const clean = signatureHeader.trim().replace(/^sha256=/i, '');
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    const a = Buffer.from(clean, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

const MCP_TOOLS = [
  {
    name: 'office_report_work',
    description: 'Report active work in an external project; turns on agent desk screens/dual-monitor and updates live office status.',
    inputSchema: {
      type: 'object',
      required: ['agentId', 'title'],
      properties: {
        agentId: { type: 'string', description: 'Target AI employee id (e.g., exec-ceo, exec-aro, exec-cto)' },
        sourceApp: { type: 'string', description: 'External app source (github, linear, slack, stripe, custom)' },
        title: { type: 'string', description: 'Short status headline displayed in speech bubble and inspector' },
        externalUrl: { type: 'string', description: 'Optional deep link to external PR, ticket, or dashboard' },
        workIntensity: { type: 'number', minimum: 0, maximum: 100 },
        deskProps: {
          type: 'object',
          description: 'Optional live modular desk objects to place/remove (coffee, notebook, tablet, documents, headphones)',
          properties: {
            coffee: { type: 'boolean' },
            notebook: { type: 'boolean' },
            tablet: { type: 'boolean' },
            documents: { type: 'boolean' },
            headphones: { type: 'boolean' },
          },
        },
      },
    },
  },
  {
    name: 'office_attend_meeting',
    description: 'Agent picks up their personal laptop (emptying desk mat) and walks out through the automatic sliding glass door into the Grand Boardroom.',
    inputSchema: {
      type: 'object',
      required: ['agentId', 'title'],
      properties: {
        agentId: { type: 'string' },
        title: { type: 'string' },
      },
    },
  },
  {
    name: 'office_take_break',
    description: 'Agent walks hands-free to the espresso bar, brews coffee, and brings a steaming mug back to their desk.',
    inputSchema: {
      type: 'object',
      required: ['agentId'],
      properties: {
        agentId: { type: 'string' },
        note: { type: 'string' },
      },
    },
  },
  {
    name: 'office_control_environment',
    description: 'Autonomously open/close window curtains or adjust office architectural lighting.',
    inputSchema: {
      type: 'object',
      required: ['agentId'],
      properties: {
        agentId: { type: 'string' },
        curtainsClosed: { type: 'boolean' },
        lightsMode: { type: 'string', enum: ['auto', 'on', 'off'] },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'office_set_desk_props',
    description: 'Live-place or clear modular physical items on an AI employee desk (coffee mug, notebook, tablet, approval documents, headphones).',
    inputSchema: {
      type: 'object',
      required: ['agentId', 'deskProps'],
      properties: {
        agentId: { type: 'string' },
        title: { type: 'string' },
        deskProps: {
          type: 'object',
          properties: {
            coffee: { type: 'boolean' },
            notebook: { type: 'boolean' },
            tablet: { type: 'boolean' },
            documents: { type: 'boolean' },
            headphones: { type: 'boolean' },
          },
        },
      },
    },
  },
  {
    name: 'office_request_approval',
    description: 'Create an interactive Approve/Reject card for the human owner inside the virtual HQ and place an approval dossier on the agent desk.',
    inputSchema: {
      type: 'object',
      required: ['agentId', 'title'],
      properties: {
        agentId: { type: 'string' },
        sourceApp: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        externalUrl: { type: 'string' },
        callbackUrl: { type: 'string', description: 'Optional HTTPS callback invoked when human approves/rejects' },
      },
    },
  },
];

export function createOfficePlatformRouter(options = {}) {
  const router = express.Router();
  const dataDir = options.dataDir || null;
  const apiKey = options.apiKey ?? process.env.OFFICE_PLATFORM_API_KEY ?? '';
  const hmacSecret = options.hmacSecret ?? process.env.OFFICE_PLATFORM_HMAC_SECRET ?? '';
  const outboundDispatcher = options.outboundDispatcher ?? null;

  /** @type {Map<string, { events: any[], approvals: any[], audit: any[], roomControls: { curtainsClosed: boolean | null, lightsMode: string | null }, subscribers: Set<import('express').Response> }>} */
  const tenants = new Map();

  function getTenantStore(tenantId) {
    let store = tenants.get(tenantId);
    if (!store) {
      store = {
        events: [],
        approvals: [],
        audit: [],
        roomControls: { curtainsClosed: null, lightsMode: null },
        subscribers: new Set(),
      };
      if (dataDir) {
        const file = path.join(dataDir, `tenant-${tenantId}.json`);
        if (fs.existsSync(file)) {
          try {
            const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
            store.events = Array.isArray(loaded.events) ? loaded.events.slice(0, 50) : [];
            store.approvals = Array.isArray(loaded.approvals) ? loaded.approvals.slice(0, 30) : [];
            store.audit = Array.isArray(loaded.audit) ? loaded.audit.slice(0, 100) : [];
            if (loaded.roomControls) store.roomControls = loaded.roomControls;
          } catch {
            // ignore corrupt disk cache
          }
        }
      }
      tenants.set(tenantId, store);
    }
    return store;
  }

  function persistTenant(tenantId, store) {
    if (!dataDir) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const file = path.join(dataDir, `tenant-${tenantId}.json`);
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            events: store.events.slice(0, 50),
            approvals: store.approvals.slice(0, 30),
            audit: store.audit.slice(0, 100),
            roomControls: store.roomControls,
          },
          null,
          2
        )
      );
    } catch {
      // non-fatal disk persistence warning
    }
  }

  function broadcastSse(store, eventName, payload) {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of store.subscribers) {
      try {
        res.write(frame);
      } catch {
        store.subscribers.delete(res);
      }
    }
  }

  function appendAudit(store, actor, action, detail) {
    const entry = {
      id: `aud_${crypto.randomUUID().slice(0, 10)}`,
      timestampIso: new Date().toISOString(),
      actor: sanitizeText(actor, 64),
      action: sanitizeText(action, 48),
      detail: sanitizeText(detail, 240),
    };
    store.audit.unshift(entry);
    if (store.audit.length > 100) store.audit.length = 100;
    return entry;
  }

  // Raw-body capture JSON parser so HMAC-SHA256 verification works cleanly
  router.use(
    express.json({
      limit: '256kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  function authorizeWrite(req, res) {
    if (apiKey) {
      const provided = String(req.headers['x-office-api-key'] || '').trim();
      const a = Buffer.from(provided);
      const b = Buffer.from(apiKey);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ ok: false, error: 'Unauthorized: invalid x-office-api-key' });
        return false;
      }
    }
    if (hmacSecret) {
      const sig = req.headers['x-office-signature'];
      if (!verifyHmacSignature(req.rawBody || '', sig, hmacSecret)) {
        res.status(401).json({ ok: false, error: 'Unauthorized: invalid HMAC-SHA256 x-office-signature' });
        return false;
      }
    }
    return true;
  }

  function validateTenantParam(req, res) {
    const tenantId = String(req.params.tenantId || '').trim().toLowerCase();
    if (!TENANT_ID_RE.test(tenantId)) {
      res.status(400).json({ ok: false, error: 'Invalid tenantId format' });
      return null;
    }
    return tenantId;
  }

  function ingestOfficeEvent(tenantId, body) {
    const store = getTenantStore(tenantId);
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
    if (store.events.length > 50) store.events.length = 50;

    let approval = null;
    if (action === 'APPROVAL_REQUEST' || body.requiresApproval === true) {
      const cb = typeof body.callbackUrl === 'string' ? body.callbackUrl.trim() : '';
      approval = {
        id: `apr_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId,
        sourceApp,
        title,
        summary,
        externalUrl,
        callbackUrl: cb && isSafeOutboundCallbackUrl(cb) ? cb : null,
        status: 'pending',
        createdAtIso: ev.createdAtIso,
        decidedAtIso: null,
        decisionNote: null,
      };
      store.approvals.unshift(approval);
      if (store.approvals.length > 30) store.approvals.length = 30;
      broadcastSse(store, 'approval_update', approval);
    }

    appendAudit(store, `${sourceApp}:${agentId}`, action, title);
    broadcastSse(store, 'office_event', ev);
    persistTenant(tenantId, store);
    return { ev, approval };
  }

  // 1. Health & Protocol Discovery
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      platform: 'spatial-ai-hq-platform',
      version: '1.0.0',
      protocols: ['webhook-v1', 'mcp-jsonrpc-2.0', 'sse-stream-v1'],
      activeTenants: tenants.size,
      mcpToolsCount: MCP_TOOLS.length,
    });
  });

  // 2. Tenant Live State Snapshot
  router.get('/tenants/:tenantId/state', (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    const store = getTenantStore(tenantId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tenantId,
      roomControls: store.roomControls,
      events: store.events.slice(0, 20),
      approvals: store.approvals.slice(0, 15),
      audit: store.audit.slice(0, 30),
      connectedViewers: store.subscribers.size,
    });
  });

  // 3. Real-Time SSE Push Stream (<100ms browser sync)
  router.get('/tenants/:tenantId/stream', (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    const store = getTenantStore(tenantId);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(
      `event: connected\ndata: ${JSON.stringify({
        tenantId,
        pendingApprovals: store.approvals.filter((a) => a.status === 'pending').length,
        roomControls: store.roomControls,
      })}\n\n`
    );

    store.subscribers.add(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
        store.subscribers.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      store.subscribers.delete(res);
    });
  });

  // 4. Universal Inbound Webhook Ingest API
  router.post('/tenants/:tenantId/events', (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWrite(req, res)) return;
    const result = ingestOfficeEvent(tenantId, req.body || {});
    if (result.error) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.status(202).json({ ok: true, event: result.ev, approval: result.approval });
  });

  // 5. Bi-Directional Human -> AI Command & Approval Bus (SSRF-Protected Outbound Dispatch)
  router.post('/tenants/:tenantId/commands', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWrite(req, res)) return;
    const store = getTenantStore(tenantId);
    const body = req.body || {};
    const kind = String(body.kind || 'message').toLowerCase();
    const agentId = sanitizeText(body.agentId || 'exec-ceo', 64);
    const note = sanitizeText(body.note || body.message || '', 240);

    let updatedApproval = null;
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

      broadcastSse(store, 'approval_update', item);
      broadcastSse(store, 'office_event', {
        id: `evt_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId: item.agentId,
        action: kind === 'approve' ? 'WORKING' : 'COMPLETE',
        sourceApp: 'human-command',
        title: kind === 'approve' ? `승인 확인! "${item.title}" 즉시 실행합니다.` : `"${item.title}" 반려 확인했습니다.`,
        deskProps: { documents: false },
        createdAtIso: item.decidedAtIso,
      });
      appendAudit(store, 'human-owner', `APPROVAL_${item.status.toUpperCase()}`, `${item.title} (${item.id})`);
    } else {
      const ev = {
        id: `evt_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId,
        action: 'WORKING',
        sourceApp: 'human-command',
        title: note || '직접 지시 수신 · 즉시 처리 중',
        workIntensity: 92,
        deskProps: sanitizeDeskProps(body.deskProps),
        createdAtIso: new Date().toISOString(),
      };
      store.events.unshift(ev);
      broadcastSse(store, 'office_event', ev);
      appendAudit(store, 'human-owner', 'DIRECT_COMMAND', `${agentId}: ${ev.title}`);
    }

    // Optional SSRF-safe signed outbound webhook dispatch back to client's AI runtime!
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

    persistTenant(tenantId, store);
    res.json({ ok: true, approval: updatedApproval, outboundDispatch });
  });

  // 6. Native Model Context Protocol (MCP) JSON-RPC 2.0 Endpoint
  router.post('/tenants/:tenantId/mcp', (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWrite(req, res)) return;

    const rpc = req.body || {};
    const id = rpc.id ?? null;
    const method = String(rpc.method || '');

    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'spatial-ai-hq-mcp', version: '1.0.0' },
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

      let mapped = null;
      if (toolName === 'office_report_work') {
        mapped = {
          agentId: args.agentId,
          action: 'WORKING',
          sourceApp: args.sourceApp || 'mcp-agent',
          title: args.title || 'MCP 작업 진행 중',
          externalUrl: args.externalUrl,
          workIntensity: args.workIntensity ?? 90,
          deskProps: args.deskProps,
        };
      } else if (toolName === 'office_set_desk_props') {
        mapped = {
          agentId: args.agentId,
          action: 'DESK_PROPS',
          sourceApp: 'mcp-agent',
          title: args.title || '책상 위 소품 실시간 배치 업데이트',
          deskProps: args.deskProps,
        };
      } else if (toolName === 'office_attend_meeting') {
        mapped = {
          agentId: args.agentId,
          action: 'MEETING',
          sourceApp: 'mcp-agent',
          title: args.title || '노트북 챙겨 외부 회의 이동',
        };
      } else if (toolName === 'office_take_break') {
        mapped = {
          agentId: args.agentId,
          action: 'BREAK',
          sourceApp: 'mcp-agent',
          title: args.note || '에스프레소 바 잠시 다녀옵니다.',
        };
      } else if (toolName === 'office_control_environment') {
        mapped = {
          agentId: args.agentId,
          action: typeof args.curtainsClosed === 'boolean' ? 'CURTAIN' : 'LIGHTS',
          sourceApp: 'mcp-agent',
          title: args.reason || '임원실 환경 자동 조절',
          curtainsClosed: args.curtainsClosed,
          lightsMode: args.lightsMode,
        };
      } else if (toolName === 'office_request_approval') {
        mapped = {
          agentId: args.agentId,
          action: 'APPROVAL_REQUEST',
          sourceApp: args.sourceApp || 'mcp-agent',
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

      const result = ingestOfficeEvent(tenantId, mapped);
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ok: true, tool: toolName, eventId: result.ev?.id, approvalId: result.approval?.id ?? null }),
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

  return router;
}
