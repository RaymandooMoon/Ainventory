/**
 * `/api/hq/v1` — Spatial AI HQ product API (workstream A).
 * Disabled unless `HQ_ENABLED=1`: every path answers 404 and no `hq_*`
 * table is created, so production is untouched until the flag flips.
 */
import express from 'express';
import { HQ_FRESH_SIGNIN_MS, hqSessionCookieName, isHqEnabled } from './hqConfig.js';
import { listHqAudit } from './hqAuditLog.js';
import { listHqWorkLog } from './hqAgentStatus.js';
import { deleteHqAccount, exportHqAccount, summarizeHqAccount } from './hqAccountService.js';
import { registerHqAuthRoutes } from './hqAuthRoutes.js';
import {
  asyncRoute,
  cookieOptions,
  hqErrorHandler,
  loadWorkspace,
  rateLimitHqByIp,
  rateLimitHqWrites,
  readCookie,
  requireCsrfHeader,
  requireHqUser,
} from './hqHttp.js';
import { registerHqConnectRoutes } from './hqConnectRoutes.js';
import { registerHqMaintenanceRoutes } from './hqMaintenance.js';
import { forgetMemberToClose, forgetRoomToClose } from './hqRoomClosures.js';
import { createHqMcpHandler } from './hqMcp.js';
import { createHqRealtimePublisher, registerHqRealtimeRoutes } from './hqRealtime.js';
import { isHqSessionFresh } from './hqUserStore.js';
import {
  HqError,
  createAgent,
  createWorkspace,
  getEntitlements,
  listAgents,
  listWorkspacesForUser,
} from './hqWorkspaceService.js';

function registerWorkspaceRoutes(router, { db, publish }) {
  const member = (req) => loadWorkspace(db, req);
  const manager = (req) => loadWorkspace(db, req, { manage: true });

  router.get('/me', asyncRoute(async (req, res) => {
    res.json({ ok: true, user: req.hqUser, workspaces: await listWorkspacesForUser(db, req.hqUser.id) });
  }));
  router.post('/workspaces', asyncRoute(async (req, res) => {
    const workspace = await createWorkspace(db, req.hqUser.id, req.body || {}, undefined, { auditActor: req.hqUser.id });
    res.status(201).json({ ok: true, workspace });
  }));
  router.get('/workspaces/:workspaceId', asyncRoute(async (req, res) => {
    const workspace = await member(req);
    res.json({ ok: true, workspace, entitlements: await getEntitlements(db, workspace.id), agents: await listAgents(db, workspace.id) });
  }));
  router.get('/workspaces/:workspaceId/agents', asyncRoute(async (req, res) => {
    const workspace = await member(req);
    res.json({ ok: true, agents: await listAgents(db, workspace.id) });
  }));
  router.post('/workspaces/:workspaceId/agents', asyncRoute(async (req, res) => {
    const workspace = await manager(req);
    const agent = await createAgent(db, workspace.id, req.body || {}, undefined, { auditActor: req.hqUser.id });
    void publish(workspace.id, 'agent.created', { agentId: agent.id });
    res.status(201).json({ ok: true, agent });
  }));
  router.get('/workspaces/:workspaceId/audit', asyncRoute(async (req, res) => {
    const workspace = await manager(req);
    res.json({ ok: true, entries: await listHqAudit(db, workspace.id, req.query.limit) });
  }));
  router.get('/workspaces/:workspaceId/work-log', asyncRoute(async (req, res) => {
    const workspace = await member(req);
    res.json({
      ok: true,
      entries: await listHqWorkLog(db, workspace.id, {
        limit: req.query.limit,
        before: req.query.before,
        agentId: req.query.agentId,
      }),
    });
  }));
}

function registerAccountRoutes(router, { db, env, publish }) {
  const signedInJustNow = (req) => isHqSessionFresh(db, readCookie(req, hqSessionCookieName(env)), HQ_FRESH_SIGNIN_MS);
  router.get('/account/summary', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, user: req.hqUser, counts: await summarizeHqAccount(db, req.hqUser.id), freshSignIn: await signedInJustNow(req) });
  }));
  router.get('/account/export', asyncRoute(async (req, res) => {
    if (req.query.account !== undefined) showsThisAccount(req, req.query.account);
    const data = await exportHqAccount(db, req.hqUser.id);
    res.set('Cache-Control', 'no-store');
    res.set('Content-Disposition', 'attachment; filename="hq-account-export.json"');
    res.json(data);
  }));
  // The session decides whose account it is. The screen also says which account it shows, so a tab left open
  // while another account signed in elsewhere cannot export or delete the other one.
  const showsThisAccount = (req, shown) => {
    if (String(shown ?? '') !== req.hqUser.id) throw new HqError('HQ_ACCOUNT_CHANGED', 409);
  };
  router.delete('/account', asyncRoute(async (req, res) => {
    showsThisAccount(req, req.body?.accountId);
    if (req.body?.confirm !== 'DELETE') return res.status(400).json({ ok: false, error: 'HQ_CONFIRM_REQUIRED' });
    if (!(await signedInJustNow(req))) return res.status(403).json({ ok: false, error: 'HQ_FRESH_SIGNIN_REQUIRED' });
    const { deletedWorkspaces, deletedWorkspaceIds, revokedWorkspaceIds } = await deleteHqAccount(db, req.hqUser.id, env);
    // A deleted workspace closes its live room for everyone; elsewhere only this person's sockets close.
    for (const workspaceId of revokedWorkspaceIds) {
      if (deletedWorkspaceIds.includes(workspaceId)) {
        // Until this succeeds the id stays in hq_room_closures, and the maintenance pass tries again.
        void publish
          .closeRoom(workspaceId, req.hqUser.id)
          .then((closed) => (closed ? forgetRoomToClose(db, workspaceId) : undefined))
          .catch(() => console.warn('[hq-realtime] closed room not cleared'));
      }
      else {
        // The same for this person in an office of somebody else, in hq_member_closures.
        void publish
          .revokeUser(workspaceId, req.hqUser.id)
          .then((closed) => (closed ? forgetMemberToClose(db, workspaceId, req.hqUser.id) : undefined))
          .catch(() => console.warn('[hq-realtime] closed member not cleared'));
      }
    }
    res.clearCookie(hqSessionCookieName(env), cookieOptions(env));
    return res.json({ ok: true, deletedWorkspaces });
  }));
}

/**
 * @param {{ db: any, env?: Record<string, string|undefined>, fetchImpl?: typeof fetch, verifyIdToken?: Function,
 *   extend?: (router: import('express').Router, ctx: object) => void }} options
 */
export function createHqRouter({ db, env = process.env, fetchImpl, verifyIdToken, extend } = {}) {
  const router = express.Router();
  if (!isHqEnabled(env)) {
    router.use((req, res) => res.status(404).json({ ok: false, error: 'HQ_DISABLED' }));
    return router;
  }
  router.use(express.json({ limit: '32kb' }));
  router.use(requireCsrfHeader);
  router.get('/health', (req, res) => res.json({ ok: true, enabled: true }));
  router.use(rateLimitHqByIp(db, env));
  const publish = createHqRealtimePublisher({ env, ...(fetchImpl ? { fetchImpl } : {}) });
  registerHqMaintenanceRoutes(router, { db, env, fetchImpl, publish });
  registerHqAuthRoutes(router, { db, env, fetchImpl, verifyIdToken, publish });
  router.post('/mcp', createHqMcpHandler(db, { publish, env }));
  // JSON-only Streamable HTTP: no server-initiated SSE stream and no sessions to delete. Clients
  // (Claude Code, mcp-remote, Cursor) treat 405 as "not offered"; 401 here would start an OAuth flow.
  router.all('/mcp', (req, res) => res.set('Allow', 'POST').status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed' } }));
  router.use(requireHqUser(db, env));
  router.use(rateLimitHqWrites(db));
  registerWorkspaceRoutes(router, { db, publish });
  registerAccountRoutes(router, { db, env, publish });
  registerHqConnectRoutes(router, { db, env, publish });
  registerHqRealtimeRoutes(router, { db, env });
  if (typeof extend === 'function') extend(router, { db, env });
  router.use((req, res) => res.status(404).json({ ok: false, error: 'HQ_NOT_FOUND' }));
  router.use(hqErrorHandler);
  return router;
}
