/**
 * Workstream C routes: agent MCP tokens, appearance proposals, approvals,
 * usage and usage-API connectors. All require a signed-in member; changes
 * require owner/admin.
 */
import { createHash } from 'node:crypto';
import { HQ_BRAND } from './hqConfig.js';
import { appendHqAudit } from './hqAuditLog.js';
import { issueHqAgentToken } from './hqAgentTokens.js';
import { decideHqApproval, listHqApprovals } from './hqApprovals.js';
import { deleteHqConnector, listHqConnectors, saveHqConnector } from './hqConnectors.js';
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
    const token = await issueHqAgentToken(db, ws.id, agent.id);
    await appendHqAudit(db, { workspaceId: ws.id, actor: req.hqUser.id, action: 'agent.token.issue', meta: { agentId: agent.id } });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ ok: true, token, mcpPath: `${HQ_BRAND.apiBase}/mcp`, serverName: HQ_BRAND.mcpServerName });
  }));
  router.post('/workspaces/:workspaceId/agents/:agentId/appearance/accept', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    const agent = await findAgent(db, ws.id, req.params.agentId);
    if (!agent.appearanceProposal) throw new HqError('HQ_APPEARANCE_NO_PROPOSAL', 409);
    const result = await setAgentAppearance(db, ws.id, agent.id, agent.appearanceProposal);
    await appendHqAudit(db, { workspaceId: ws.id, actor: req.hqUser.id, action: 'appearance.accept', meta: { agentId: agent.id, reason: result.verdict.reason } });
    void publish(ws.id, 'appearance.accepted', { agentId: agent.id });
    res.json({ ok: true, agent: result.agent, verdict: result.verdict });
  }));
  // Mooncrew office: which crew character this AI appears as; `null` goes back to automatic.
  router.put('/workspaces/:workspaceId/agents/:agentId/character', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    const agent = await findAgent(db, ws.id, req.params.agentId);
    const requested = req.body?.character === null ? null : String(req.body?.character ?? '');
    const character = await setHqAgentCharacter(db, ws.id, agent.id, requested);
    await appendHqAudit(db, { workspaceId: ws.id, actor: req.hqUser.id, action: 'agent.character', meta: { agentId: agent.id, character } });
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
    const approval = await decideHqApproval(db, ws.id, req.params.approvalId, { decision: body.decision, note: body.note, actor: req.hqUser.id });
    await appendHqAudit(db, { workspaceId: ws.id, actor: req.hqUser.id, action: `approval.${approval.status}`, meta: { approvalId: approval.id } });
    void publish(ws.id, 'approval.decided', { approvalId: approval.id, status: approval.status });
    res.json({ ok: true, approval });
  }));
  router.get('/workspaces/:workspaceId/usage', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req);
    res.json({ ok: true, usage: await listHqUsage(db, ws.id, req.query.days) });
  }));
}

function registerConnectorRoutes(router, { db, env }) {
  router.get('/workspaces/:workspaceId/connectors', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req);
    res.json({ ok: true, connectors: await listHqConnectors(db, ws.id) });
  }));
  router.post('/workspaces/:workspaceId/connectors', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    const connector = await saveHqConnector(db, ws.id, { provider: req.body?.provider, adminKey: req.body?.adminKey }, env);
    await appendHqAudit(db, { workspaceId: ws.id, actor: req.hqUser.id, action: 'connector.save', meta: { provider: connector.provider } });
    res.status(201).json({ ok: true, connector });
  }));
  router.delete('/workspaces/:workspaceId/connectors/:connectorId', asyncRoute(async (req, res) => {
    const ws = await loadWorkspace(db, req, { manage: true });
    await deleteHqConnector(db, ws.id, req.params.connectorId);
    await appendHqAudit(db, { workspaceId: ws.id, actor: req.hqUser.id, action: 'connector.delete', meta: { connectorId: req.params.connectorId } });
    res.json({ ok: true });
  }));
}

export function registerHqConnectRoutes(router, ctx) {
  registerAgentRoutes(router, ctx);
  registerApprovalRoutes(router, ctx);
  registerConnectorRoutes(router, ctx);
}
