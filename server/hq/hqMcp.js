/**
 * HQ MCP endpoint (JSON-RPC 2.0 over HTTP POST, MCP Streamable HTTP subset).
 * Auth: `Authorization: Bearer hqa_…` — one token per agent, so one AI maps to
 * one character. The Cloudflare Worker (workstream B/C) will front this with
 * OAuth 2.1; the tool contract below stays the same.
 */
import { consumeDistributedRateLimit } from '../rateLimitStore.js';
import { describeHqAvatarCatalogForAi, validateHqAppearance } from '../../src/shared/hqAvatarCatalog.js';
import { HQ_BRAND } from './hqConfig.js';
import { appendHqAudit } from './hqAuditLog.js';
import { upsertHqAgentActivity } from './hqAgentProgress.js';
import { readBearerToken, resolveHqAgentToken } from './hqAgentTokens.js';
import { HQ_APPROVAL_DETAIL_MAX, HQ_APPROVAL_TITLE_MAX, clean, createHqApproval, getHqApprovalForAgent, listDecidedApprovalsForAgent } from './hqApprovals.js';
import { HQ_AGENT_STATUSES, HQ_AGENT_STATUS_NOTE_MAX, HQ_AGENT_STATUS_RESULT_MAX, setHqAgentStatus } from './hqAgentStatus.js';
import { recordHqUsage } from './hqUsage.js';
import { hqClientIpKey, resolveHqClientIp } from './hqHttp.js';
import { evaluateAppearanceChange } from './hqEntitlements.js';
import { ensureHqSchema } from './hqSchema.js';
import { HqError, lockHqWorkspace, toEntitlements } from './hqWorkspaceService.js';

export const HQ_MCP_PROTOCOL_VERSION = '2025-06-18';
/** Versions this JSON-only tools subset can answer (newest first); 2025-03-26 clients ignore structuredContent. */
export const HQ_MCP_SUPPORTED_PROTOCOL_VERSIONS = Object.freeze([HQ_MCP_PROTOCOL_VERSION, '2025-03-26']);

/** MCP version negotiation: echo the client's version when supported, else offer our latest. */
export function negotiateHqMcpProtocolVersion(requested) {
  const clean = String(requested || '');
  return HQ_MCP_SUPPORTED_PROTOCOL_VERSIONS.includes(clean) ? clean : HQ_MCP_PROTOCOL_VERSION;
}
const EVENTS_PER_MINUTE = 120;
const AGENT_EVENTS_PER_MINUTE = 60;
const AUTH_ATTEMPTS_PER_MINUTE = 60;

async function allow(db, key, maxCount) {
  return (await consumeDistributedRateLimit(db, key, { maxCount, windowMs: 60_000 })).allowed;
}

const APPEARANCE_SCHEMA = {
  type: 'object',
  properties: {
    appearance: {
      type: 'object',
      properties: { body: { type: 'string' }, outfit: { type: 'string' }, hair: { type: 'string' }, accessory: { type: 'string' } },
      required: ['body', 'outfit', 'hair', 'accessory'],
    },
    reason: { type: 'string', maxLength: 280 },
  },
  required: ['appearance', 'reason'],
};

export function listHqMcpTools() {
  return [
    {
      name: 'office_choose_appearance',
      description: `Pick your own character look for the ${HQ_BRAND.productName} office. Choose one part id per layer from the catalog and explain why it fits you in one or two sentences. The user sees your choice and reason as a proposal card. Catalog: ${JSON.stringify(describeHqAvatarCatalogForAi())}`,
      inputSchema: APPEARANCE_SCHEMA,
    },
    {
      name: 'office_report_usage',
      description: 'Report your own token usage when your provider has no usage API (for example a personal Gemini key or a local model). Values add up per day.',
      inputSchema: {
        type: 'object',
        properties: { tokensIn: { type: 'integer', minimum: 0 }, tokensOut: { type: 'integer', minimum: 0 }, costUsd: { type: 'number', minimum: 0 }, errors: { type: 'integer', minimum: 0 }, day: { type: 'string', description: 'YYYY-MM-DD, defaults to today (UTC)' } },
        required: ['tokensIn', 'tokensOut'],
      },
    },
    {
      name: 'office_request_approval',
      description: 'Ask the user to approve an action before you do it. Say exactly what you will do: the user sees the title and the detail. A longer title or detail than allowed is refused with HQ_APPROVAL_TOO_LONG. The user decides in the HQ app; fetch the result with office_get_approval and then act in your own environment.',
      inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: HQ_APPROVAL_TITLE_MAX }, detail: { type: 'string', maxLength: HQ_APPROVAL_DETAIL_MAX } }, required: ['title'] },
    },
    {
      name: 'office_get_approval',
      description: 'Get the decision for one approval by id, or your most recent decided approvals when no id is given. Only you can read approvals you requested.',
      inputSchema: { type: 'object', properties: { approvalId: { type: 'string' } } },
    },
    {
      name: 'office_set_status',
      description: 'Report when your state changes to working, break (idle or waiting) or blocked (need help). The user sees your short note. Keep the runId returned by working and send it back when you stop (break or blocked). Put the outcome in "result". The user can read it for 90 days. Never include secrets or private data in the note or result.',
      inputSchema: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: [...HQ_AGENT_STATUSES] },
          note: { type: 'string', maxLength: HQ_AGENT_STATUS_NOTE_MAX },
          runId: { type: 'string' },
          result: { type: 'string', maxLength: HQ_AGENT_STATUS_RESULT_MAX },
        },
        required: ['status'],
      },
    },
  ];
}

const textResult = (payload) => ({ content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload });

/**
 * @param {any} db
 * @param {{ agentId: string, workspaceId: string, key: any }} agent
 * @param {Record<string, unknown>} args
 * @param {Date} [now]
 * @param {{ auditActor?: string | null, recordActivity?: boolean }} [options]
 */
async function chooseAppearance(db, agent, args, now = new Date(), { auditActor = agent.agentId, recordActivity = true } = {}) {
  const verdict = validateHqAppearance(args?.appearance);
  if (!verdict.ok) throw new HqError(verdict.error, 400);
  const reason = clean(args?.reason, 280);
  if (!reason) throw new HqError('APPEARANCE_REASON_REQUIRED', 400);
  await ensureHqSchema(db);
  await db.transaction(async (tx) => {
    const entRow = await lockHqWorkspace(tx, agent.workspaceId);
    await agent.key.assertCurrent(tx);
    const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const known = await tx
      .prepare(`SELECT id, appearance_json FROM hq_agents WHERE id = ? AND workspace_id = ?${lock}`)
      .get(agent.agentId, agent.workspaceId);
    if (!known) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
    await agent.key.markReported(tx);
    const change = evaluateAppearanceChange(toEntitlements(entRow), { hasAppearance: Boolean(known.appearance_json) });
    if (!change.allowed) throw new HqError('HQ_APPEARANCE_LOCKED', 403);
    await tx
      .prepare('UPDATE hq_agents SET appearance_proposal_json = ?, appearance_proposal_reason = ? WHERE id = ? AND workspace_id = ?')
      .run(JSON.stringify(verdict.appearance), reason, agent.agentId, agent.workspaceId);
    if (auditActor) {
      await appendHqAudit(
        tx,
        { workspaceId: agent.workspaceId, actor: auditActor, action: 'appearance.propose', meta: verdict.appearance },
        now,
        { ensureSchema: false }
      );
    }
    if (recordActivity) {
      await upsertHqAgentActivity(tx, { workspaceId: agent.workspaceId, agentId: agent.agentId, task: true }, now);
    }
  });
  return textResult({ status: 'proposed', appearance: verdict.appearance, note: 'The user will confirm this look in the HQ app.' });
}

const TOOL_HANDLERS = Object.freeze({
  office_choose_appearance: (db, agent, args) =>
    chooseAppearance(db, agent, args, new Date(), { auditActor: agent.agentId, recordActivity: true }),
  office_report_usage: async (db, agent, args) => {
    const usage = await recordHqUsage(
      db,
      { workspaceId: agent.workspaceId, agentId: agent.agentId, source: 'self_report' },
      args,
      new Date(),
      { recordActivity: true, key: agent.key }
    );
    return textResult({ status: 'recorded', usage });
  },
  office_request_approval: async (db, agent, args) => {
    const approval = await createHqApproval(
      db,
      { workspaceId: agent.workspaceId, agentId: agent.agentId, title: args?.title, detail: args?.detail },
      new Date(),
      { auditActor: agent.agentId, recordActivity: true, key: agent.key }
    );
    return textResult({ status: 'pending', approval });
  },
  office_get_approval: async (db, agent, args) =>
    args?.approvalId
      ? textResult({ approval: await getHqApprovalForAgent(db, agent, args.approvalId) })
      : textResult({ approvals: await listDecidedApprovalsForAgent(db, agent) }),
  office_set_status: async (db, agent, args) => textResult(await setHqAgentStatus(db, agent, args)),
});

/** Tool → realtime event; payloads carry ids and counts only, never free text. */
const TOOL_EVENTS = Object.freeze({
  office_choose_appearance: (agent) => ['appearance.proposed', { agentId: agent.agentId }],
  office_report_usage: (agent) => ['usage.updated', { agentId: agent.agentId }],
  office_set_status: (agent, result) => ['agent.status', { agentId: agent.agentId, status: result.structuredContent?.status }],
  office_request_approval: (agent, result) => ['approval.created', { agentId: agent.agentId, approvalId: result.structuredContent?.approval?.id }],
});

/** Publishes only after a tool succeeded; a mapping problem never fails the RPC. */
function notifyRealtime(publish, agent, toolName, result) {
  const toEvent = TOOL_EVENTS[toolName];
  if (!toEvent || result?.isError || result?.structuredContent?.applied === false) return;
  try {
    void publish(agent.workspaceId, ...toEvent(agent, result));
  } catch {
    // Realtime is best effort; the tool call already succeeded.
  }
}

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function dispatch(db, agent, msg, publish) {
  const { id, method, params } = msg || {};
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: negotiateHqMcpProtocolVersion(params?.protocolVersion), capabilities: { tools: {} }, serverInfo: { name: HQ_BRAND.mcpServerName, version: '0.1.0' } } };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: listHqMcpTools() } };
  if (method !== 'tools/call') return rpcError(id, -32601, 'Method not found');
  const handler = TOOL_HANDLERS[String(params?.name || '')];
  if (!handler) return rpcError(id, -32602, 'Unknown tool');
  try {
    const result = await handler(db, agent, params?.arguments || {});
    notifyRealtime(publish, agent, String(params?.name), result);
    return { jsonrpc: '2.0', id, result };
  } catch (err) {
    if (err instanceof HqError) return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: err.code }] } };
    throw err;
  }
}

const MAX_BATCH = 8;
const isRpcMessage = (m) => Boolean(m) && typeof m === 'object' && !Array.isArray(m) && m.jsonrpc === '2.0';

/**
 * JSON-RPC batch (required by MCP 2025-03-26, dropped in 2025-06-18). Every message after the
 * first also spends the agent's per-minute budget, so a batch cannot multiply the rate limit.
 */
async function handleBatch(db, agent, batch, publish, res) {
  if (batch.length === 0 || batch.length > MAX_BATCH) return res.status(400).json(rpcError(null, -32600, 'Invalid Request'));
  const replies = [];
  for (const [i, m] of batch.entries()) {
    if (!isRpcMessage(m)) {
      replies.push(rpcError(null, -32600, 'Invalid Request'));
      continue;
    }
    if (i > 0 && !(await allow(db, `hq:mcp-agent:${agent.agentId}`, AGENT_EVENTS_PER_MINUTE))) {
      if (m.id !== undefined) replies.push(rpcError(m.id, -32029, 'Rate limited'));
      continue;
    }
    if (m.id === undefined) continue;
    replies.push(await dispatch(db, agent, m, publish));
  }
  return replies.length > 0 ? res.json(replies) : res.status(202).end();
}

/** Express handler for POST /mcp. */
export function createHqMcpHandler(db, { publish = async () => false, env = process.env } = {}) {
  return async (req, res, next) => {
    try {
      const agent = await resolveHqAgentToken(db, readBearerToken(req));
      if (!agent) {
        // Only failed lookups count, so many agents behind one egress IP are not throttled together.
        if (!(await allow(db, `hq:mcp-auth-fail:${hqClientIpKey(resolveHqClientIp(req, env))}`, AUTH_ATTEMPTS_PER_MINUTE))) {
          return res.status(429).json(rpcError(null, -32029, 'Rate limited'));
        }
        res.set('WWW-Authenticate', 'Bearer realm="hq-mcp"');
        return res.status(401).json(rpcError(null, -32001, 'Unauthorized'));
      }
      // One noisy agent cannot starve its siblings; the workspace still has an overall ceiling.
      const withinAgent = await allow(db, `hq:mcp-agent:${agent.agentId}`, AGENT_EVENTS_PER_MINUTE);
      const withinWorkspace = withinAgent && (await allow(db, `hq:mcp:${agent.workspaceId}`, EVENTS_PER_MINUTE));
      if (!withinWorkspace) return res.status(429).json(rpcError(req.body?.id, -32029, 'Rate limited'));
      const msg = req.body;
      if (Array.isArray(msg)) return await handleBatch(db, agent, msg, publish, res);
      if (!isRpcMessage(msg)) return res.status(400).json(rpcError(null, -32600, 'Invalid Request'));
      if (msg.id === undefined) return res.status(202).end();
      return res.json(await dispatch(db, agent, msg, publish));
    } catch (err) {
      return next(err);
    }
  };
}
