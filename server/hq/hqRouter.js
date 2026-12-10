/**
 * `/api/hq/v1` — Spatial AI HQ product API (workstream A).
 * Disabled unless `HQ_ENABLED=1`: every path answers 404 and no `hq_*`
 * table is created, so production is untouched until the flag flips.
 */
import express from 'express';
import { hqSessionCookieName, isHqEnabled } from './hqConfig.js';
import { appendHqAudit, listHqAudit } from './hqAuditLog.js';
import { deleteHqAccount, exportHqAccount } from './hqAccountService.js';
import { registerHqAuthRoutes } from './hqAuthRoutes.js';
import {
  asyncRoute,
  cookieOptions,
  hasWorkspaceRole,
  hqErrorHandler,
  rateLimitHqWrites,
  requireCsrfHeader,
  requireHqUser,
} from './hqHttp.js';
import { HqError } from './hqWorkspaceService.js';
import {
  createAgent,
  createWorkspace,
  getEntitlements,
  getWorkspaceForMember,
  listAgents,
  listWorkspacesForUser,
} from './hqWorkspaceService.js';

function registerWorkspaceRoutes(router, { db }) {
  const member = async (req) => getWorkspaceForMember(db, req.hqUser.id, req.params.workspaceId);
  const manager = async (req) => {
    const workspace = await member(req);
    if (!hasWorkspaceRole(workspace, ['owner', 'admin'])) throw new HqError('HQ_ROLE_REQUIRED', 403);
    return workspace;
  };

  router.get('/me', asyncRoute(async (req, res) => {
    res.json({ ok: true, user: req.hqUser, workspaces: await listWorkspacesForUser(db, req.hqUser.id) });
  }));
  router.post('/workspaces', asyncRoute(async (req, res) => {
    const workspace = await createWorkspace(db, req.hqUser.id, req.body || {});
    await appendHqAudit(db, { workspaceId: workspace.id, actor: req.hqUser.id, action: 'workspace.create', meta: { templateId: workspace.templateId } });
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
    const agent = await createAgent(db, workspace.id, req.body || {});
    await appendHqAudit(db, { workspaceId: workspace.id, actor: req.hqUser.id, action: 'agent.create', meta: { agentId: agent.id, toolKind: agent.toolKind } });
    res.status(201).json({ ok: true, agent });
  }));
  router.get('/workspaces/:workspaceId/audit', asyncRoute(async (req, res) => {
    const workspace = await manager(req);
    res.json({ ok: true, entries: await listHqAudit(db, workspace.id, req.query.limit) });
  }));
}

function registerAccountRoutes(router, { db, env }) {
  router.get('/account/export', asyncRoute(async (req, res) => {
    const data = await exportHqAccount(db, req.hqUser.id);
    res.set('Content-Disposition', 'attachment; filename="hq-account-export.json"');
    res.json(data);
  }));
  router.delete('/account', asyncRoute(async (req, res) => {
    const result = await deleteHqAccount(db, req.hqUser.id, env);
    res.clearCookie(hqSessionCookieName(env), cookieOptions(env));
    res.json({ ok: true, ...result });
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
  registerHqAuthRoutes(router, { db, env, fetchImpl, verifyIdToken });
  router.use(requireHqUser(db, env));
  router.use(rateLimitHqWrites(db));
  registerWorkspaceRoutes(router, { db });
  registerAccountRoutes(router, { db, env });
  if (typeof extend === 'function') extend(router, { db, env });
  router.use((req, res) => res.status(404).json({ ok: false, error: 'HQ_NOT_FOUND' }));
  router.use(hqErrorHandler);
  return router;
}
