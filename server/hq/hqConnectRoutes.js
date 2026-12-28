/**
 * Workstream C routes: agent MCP tokens, appearance proposals, approvals,
 * usage and usage-API connectors. All require a signed-in member; changes
 * require owner/admin.
 */
import { createHash } from 'node:crypto';
import { HQ_ACCOUNT_HEADER, HQ_BRAND } from './hqConfig.js';
import { issueHqAgentToken } from './hqAgentTokens.js';
import { decideHqApproval, listHqApprovals } from './hqApprovals.js';
import { confirmHqConnectorAge, deleteHqConnector, listHqConnectors, saveHqConnector } from './hqConnectors.js';
import { asyncRoute, loadWorkspace } from './hqHttp.js';
import { listHqUsage } from './hqUsage.js';
import { HqError, listAgents, setAgentAppearance } from './hqWorkspaceService.js';
import { setHqAgentCharacter } from './hqAgentCharacter.js';

async function findAgent(db, workspaceId, agentId) {
  const agent = (await listAgents(db, workspaceId)).find((a) => a.id === String(agentId || ''));
  if (!agent) throw new HqError('HQ_AGENT_NOT_FOUND', 404);
  return agent;
}

function buildAvatarPackManifest(workspaceId, agent) {
  const manifest = {
    version: 1,
    ownerId: `${workspaceId}:${agent.id}`,
    agentId: agent.id,
    width: 32,
    height: 48,
    maxBytes: 65_536,
    chunkBytes: 600,
    capabilities: ['alpha', 'state_tint'],
    appearance: agent.appearance ?? null,
    character: agent.character ?? null,
  };
  const etag = `"pxm1-${createHash('sha256').update(JSON.stringify(manifest)).digest('hex').slice(0, 16)}"`;
  return { manifest, etag };
}

function registerAgentRoutes(router, { db, publish }) {
  router.get('/workspaces/:workspaceId/agents/:agentId/avatar-pack', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req);
    const agent = await findAgent(db, ws.id, req.params.agentId);
    const { manifest, etag } = buildAvatarPackManifest(ws.id, agent);
    res.set('ETag', etag);
    res.set('Cache-Control', 'private, max-age=60');
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    res.json({ ok: true, pack: manifest });
  }));
  router.post('/workspaces/:workspaceId/agents/:agentId/token', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    const agent = await findAgent(db, ws.id, req.params.agentId);
    const token = await issueHqAgentToken(db, ws.id, agent.id, undefined, { auditActor: req.hqUser.id });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ ok: true, token, mcpPath: `${HQ_BRAND.apiBase}/mcp`, serverName: HQ_BRAND.mcpServerName });
  }));
  router.post('/workspaces/:workspaceId/agents/:agentId/appearance/accept', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    const result = await setAgentAppearance(db, ws.id, req.params.agentId, undefined, { auditActor: req.hqUser.id });
    void publish(ws.id, 'appearance.accepted', { agentId: result.agent.id });
    res.json({ ok: true, agent: result.agent, verdict: result.verdict });
  }));
  // Mooncrew office: which crew character this AI appears as; `null` goes back to automatic.
  router.put('/workspaces/:workspaceId/agents/:agentId/character', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    const agent = await findAgent(db, ws.id, req.params.agentId);
    const requested = req.body?.character === null ? null : String(req.body?.character ?? '');
    const character = await setHqAgentCharacter(db, ws.id, agent.id, requested, undefined, { auditActor: req.hqUser.id });
    void publish(ws.id, 'appearance.accepted', { agentId: agent.id });
    res.json({ ok: true, agentId: agent.id, character });
  }));
}

function registerApprovalRoutes(router, { db, publish }) {
  router.get('/workspaces/:workspaceId/approvals', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req);
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : undefined;
    res.json({ ok: true, approvals: await listHqApprovals(db, ws.id, { status }) });
  }));
  router.post('/workspaces/:workspaceId/approvals/:approvalId/decision', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    const body = req.body || {};
    const approval = await decideHqApproval(db, ws.id, req.params.approvalId, {
      decision: body.decision,
      note: body.note,
      actor: req.hqUser.id,
      auditActor: req.hqUser.id,
    });
    void publish(ws.id, 'approval.decided', { approvalId: approval.id, status: approval.status });
    res.json({ ok: true, approval });
  }));
  router.get('/workspaces/:workspaceId/usage', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req);
    res.json({ ok: true, usage: await listHqUsage(db, ws.id, req.query.days) });
  }));
}

/** A key is changed only from a page that says whose it is; requireHqUser has compared the name with the session. */
function requireShownAccount(req) {
  if (!req.headers[HQ_ACCOUNT_HEADER]) throw new HqError('HQ_ACCOUNT_CHANGED', 409);
}

function registerConnectorRoutes(router, { db, env }) {
  router.get('/workspaces/:workspaceId/connectors', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req);
    res.json({ ok: true, connectors: await listHqConnectors(db, ws.id) });
  }));
  router.post('/workspaces/:workspaceId/connectors', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    const { provider, adminKey, age16Confirmed } = req.body || {};
    const connector = await saveHqConnector(db, ws.id, { provider, adminKey, age16Confirmed }, env, undefined, { auditActor: req.hqUser.id });
    res.status(201).json({ ok: true, connector });
  }));
  router.post('/workspaces/:workspaceId/connectors/:connectorId/confirm-age', asyncRoute(async (req, res) => {
    requireShownAccount(req);
    const ws = await loadWorkspace(db, req, { manage: true });
    await confirmHqConnectorAge(db, ws.id, req.params.connectorId, req.hqUser.id, req.body?.age16Confirmed, env);
    res.json({ ok: true });
  }));
  router.delete('/workspaces/:workspaceId/connectors/:connectorId', asyncRoute(async (req, res) => {
    requireShownAccount(req);
    const ws = await loadWorkspace(db, req, { manage: true });
    await deleteHqConnector(db, ws.id, req.params.connectorId, { auditActor: req.hqUser.id });
    res.json({ ok: true });
  }));
}

export function registerHqConnectRoutes(router, ctx) {
  registerAgentRoutes(router, ctx);
  registerApprovalRoutes(router, ctx);
  registerConnectorRoutes(router, ctx);
}
