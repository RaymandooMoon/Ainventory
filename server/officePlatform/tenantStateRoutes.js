/**
 * Routes: health/discovery, tenant pack read/write, state snapshot, integrations, SSE stream and
 * inbound event ingest.
 */
import { MCP_TOOLS } from './mcpTools.js';
import crypto from 'node:crypto';
import { sha256Hex, validatePackManifestPayload } from './guards.js';

export function registerTenantStateRoutes(router, ctx) {
  const {
    appendAudit,
    authorizeRead,
    authorizeWrite,
    dataDir,
    db,
    dbDialect,
    failClosedInProduction,
    getStoredPackRecord,
    getTenantStore,
    ingestOfficeEvent,
    packRecords,
    persistTenant,
    saveStoredPackRecord,
    tenants,
    validateTenantParam,
  } = ctx;

  // 1. Health & Protocol Discovery
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      platform: 'spatial-ai-hq-platform',
      version: '3.0.0',
      protocols: [
        'webhook-v1',
        'mcp-jsonrpc-2.0',
        'sse-stream-v1',
        'pull-command-bus-v1',
        'hybrid-gemini-brief-v1',
        'two-step-executor-v1',
      ],
      adapters: ['github', 'antigravity', 'stitch', 'gemini-browser', 'cloudflare', 'gcp'],
      persistence: db ? `db:${dbDialect}` : dataDir ? 'json-file' : 'memory',
      failClosedInProduction,
      activeTenants: tenants.size,
      publishedPacks: packRecords.size,
      mcpToolsCount: MCP_TOOLS.length,
    });
  });

  // 1b. Published White-Label Tenant Pack Retrieval (DB-backed)
  router.get('/tenants/:tenantId/pack', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const rec = await getStoredPackRecord(tenantId);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'Published tenant pack not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tenantId,
      pack: rec.pack,
      updatedAtIso: rec.updatedAtIso,
      hasTenantKeys: Boolean(rec.apiKeyHash || rec.readTokenHash),
    });
  });

  // 1c. 1-Click White-Label Tenant Pack Publish (+ Optional Per-Tenant API Key Issuance)
  router.post('/tenants/:tenantId/pack', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const body = req.body || {};
    const manifest = body.pack && typeof body.pack === 'object' ? body.pack : body;
    const verdict = validatePackManifestPayload(manifest, tenantId);
    if (!verdict.ok) {
      res.status(400).json({ ok: false, error: verdict.error });
      return;
    }

    let issuedCredentials = null;
    let apiKeyHash = null;
    let readTokenHash = null;
    if (body.issueTenantCredentials === true) {
      const nextApiKey = `off_live_${crypto.randomBytes(20).toString('hex')}`;
      const nextReadToken = `off_read_${crypto.randomBytes(16).toString('hex')}`;
      apiKeyHash = sha256Hex(nextApiKey);
      readTokenHash = sha256Hex(nextReadToken);
      issuedCredentials = {
        apiKey: nextApiKey,
        readToken: nextReadToken,
      };
    }

    const saved = await saveStoredPackRecord(tenantId, {
      pack: manifest,
      apiKeyHash,
      readTokenHash,
    });

    // Refresh tenant store integrations metadata if tenant has custom repo/probeUrl
    const store = await getTenantStore(tenantId);
    if (manifest.tenant?.githubRepo) {
      store.integrations.github = {
        ...store.integrations.github,
        summary: `${manifest.tenant.githubRepo} 연동 준비`,
        externalUrl: `https://github.com/${manifest.tenant.githubRepo}`,
      };
    }
    if (manifest.tenant?.probeUrl) {
      store.integrations.cloudflare = {
        ...store.integrations.cloudflare,
        externalUrl: manifest.tenant.probeUrl,
      };
    }
    appendAudit(
      store,
      'office-studio',
      'PACK_PUBLISHED',
      `${manifest.tenant.brandName} (${manifest.agents.length}명) 라이브 발행`
    );
    await persistTenant(tenantId, store);

    res.status(201).json({
      ok: true,
      tenantId,
      packId: manifest.packId,
      updatedAtIso: saved.updatedAtIso,
      sharePath: `/dev-slice/?tenant=${encodeURIComponent(tenantId)}`,
      issuedCredentials,
    });
  });

  // 2. Tenant Live State Snapshot (Tenant-Isolated)
  router.get('/tenants/:tenantId/state', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId, { fresh: true });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tenantId,
      roomControls: store.roomControls,
      events: store.events.slice(0, 25),
      approvals: store.approvals.slice(0, 25),
      commands: store.commands.slice(0, 20),
      integrations: store.integrations,
      activityLog: Array.isArray(store.activityLog) ? store.activityLog.slice(0, 60) : [],
      audit: store.audit.slice(0, 30),
      connectedViewers: store.subscribers.size,
    });
  });

  // 2b. Live Integrations Status Snapshot
  router.get('/tenants/:tenantId/integrations', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tenantId,
      integrations: store.integrations,
    });
  });

  // 3. Real-Time SSE Push Stream (<100ms browser sync, Tenant-Isolated)
  router.get('/tenants/:tenantId/stream', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(
      `event: connected\ndata: ${JSON.stringify({
        tenantId,
        pendingApprovals: store.approvals.filter((a) => a.status === 'pending').length,
        pendingCommands: store.commands.filter((c) => c.status === 'pending').length,
        roomControls: store.roomControls,
        integrations: store.integrations,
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
  router.post('/tenants/:tenantId/events', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const result = await ingestOfficeEvent(tenantId, req.body || {});
    if (result.error) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.status(202).json({ ok: true, event: result.ev, approval: result.approval });
  });
}
