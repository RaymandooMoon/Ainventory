/**
 * Routes: onboarding kit, test signal, public status + badge, agent brain profiles and agent think.
 */
import { ALLOWED_AGENT_BRAIN_MODELS } from '../officeAgentBrainService.js';
import { buildOnboardingKit, buildPublicStatusPayload, renderPublicStatusBadgeSvg } from '../officePlatformSaasHelpers.js';
import { sanitizeText } from './guards.js';

export function registerSaasRoutes(router, ctx) {
  const {
    appendAudit,
    authorizeRead,
    authorizeWrite,
    brainRegistry,
    getGeminiClient,
    getStoredPackRecord,
    getTenantStore,
    githubRepo,
    ingestOfficeEvent,
    persistTenant,
    projectTelemetry,
    recordActivity,
    resolveAgentMeta,
    validateTenantParam,
    workerCoordinator,
  } = ctx;

  // 12. SaaS Stage 1 — 30-Second Self-Serve Onboarding Kit (MCP JSON, 1-line curl, GitHub Webhook)
  router.get('/tenants/:tenantId/onboarding-kit', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;

    const packRec = await getStoredPackRecord(tenantId);
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'ainvtry.com').split(',')[0].trim();
    const safeOrigin = /^https?$/i.test(proto) && /^[A-Za-z0-9.:-]+$/.test(host) ? `${proto}://${host}` : 'https://ainvtry.com';

    res.setHeader('Cache-Control', 'no-store');
    res.json(
      buildOnboardingKit({
        tenantId,
        brandName: packRec?.pack?.tenant?.brandName || (tenantId === 'invtry-hq' ? 'iNVTRY' : tenantId.toUpperCase()),
        githubRepo: packRec?.pack?.tenant?.githubRepo || (tenantId === 'invtry-hq' ? githubRepo : `${tenantId}/workspace`),
        origin: safeOrigin,
      })
    );
  });

  // 13. SaaS Stage 1 — 30-Second Instant Connection Test Signal
  router.post('/tenants/:tenantId/test-signal', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const startedAt = Date.now();
    const body = req.body || {};
    const agentId = sanitizeText(body.agentId || 'exec-cto', 64) || 'exec-cto';
    const note = sanitizeText(body.note || '30초 온보딩 연동 신호 수신 완료 · 실시간 관제 준비됨', 140);
    const result = await ingestOfficeEvent(
      tenantId,
      {
        agentId,
        action: 'WORKING',
        sourceApp: 'onboarding-test',
        title: note,
        summary: 'Self-Serve 30s Onboarding Verification',
        workIntensity: 92,
        deskProps: { notebook: true, tablet: true },
      },
      {
        id: 'antigravity',
        status: 'ok',
        summary: '온보딩 테스트 신호 정상 수신됨',
        metric: '연결 확인 완료',
      }
    );

    if (result.error) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }

    res.status(202).json({
      ok: true,
      tenantId,
      event: result.ev,
      latencyMs: Math.max(1, Date.now() - startedAt),
    });
  });

  // 14. SaaS Stage 3 — Public Privacy-Masked Live Status (Intentionally Public, Zero Private Data)
  router.get('/tenants/:tenantId/public-status', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;

    const [store, packRec] = await Promise.all([getTenantStore(tenantId), getStoredPackRecord(tenantId)]);
    res.setHeader('Cache-Control', 'public, max-age=15');
    res.json(
      buildPublicStatusPayload({
        tenantId,
        brandName: packRec?.pack?.tenant?.brandName || (tenantId === 'invtry-hq' ? 'iNVTRY' : tenantId.toUpperCase()),
        store,
        pack: packRec?.pack || null,
      })
    );
  });

  // 15. SaaS Stage 3 — Public XSS-Safe Live SVG Badge for GitHub README / Portfolio
  router.get('/tenants/:tenantId/badge.svg', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;

    const [store, packRec] = await Promise.all([getTenantStore(tenantId), getStoredPackRecord(tenantId)]);
    const status = buildPublicStatusPayload({
      tenantId,
      brandName: packRec?.pack?.tenant?.brandName || (tenantId === 'invtry-hq' ? 'iNVTRY' : tenantId.toUpperCase()),
      store,
      pack: packRec?.pack || null,
    });
    const svg = renderPublicStatusBadgeSvg(status);

    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.send(svg);
  });

  // 16. Track 1 — Per-Agent Autonomous LLM Brain Profiles, Subscription OAuth Engines & Worker Status
  router.get('/tenants/:tenantId/agent-brains', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    await getTenantStore(tenantId);
    const profiles = brainRegistry.getProfiles(tenantId);
    const workerStatus = workerCoordinator.isTenantAllowedForWorker(tenantId)
      ? await workerCoordinator.getWorkerStatus(tenantId)
      : { online: false, mode: 'disabled', engines: {}, lastHeartbeatIso: null };
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tenantId,
      models: ALLOWED_AGENT_BRAIN_MODELS,
      profiles,
      workerStatus,
    });
  });

  // 17. Track 1 — Update Individual Agent Model / Subscription Engine / Autonomy Toggle (DB-Persisted)
  router.put('/tenants/:tenantId/agent-brains/:agentId', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const agentId = sanitizeText(String(req.params.agentId || ''), 64);
    if (!agentId || !/^[a-z0-9][a-z0-9_-]{1,47}$/i.test(agentId)) {
      res.status(400).json({ ok: false, error: 'Invalid agentId format' });
      return;
    }
    const store = await getTenantStore(tenantId, { fresh: true });
    const updated = brainRegistry.updateProfile(tenantId, agentId, req.body || {});
    appendAudit(store, 'human-owner', 'AGENT_BRAIN_CONFIG', `${agentId} -> ${updated.modelId} (auto=${updated.autonomyEnabled})`);
    await persistTenant(tenantId, store);
    res.json({
      ok: true,
      tenantId,
      profile: updated,
      profiles: brainRegistry.getProfiles(tenantId),
    });
  });

  // 18. Track 1 — Autonomous Per-Agent Think / Peer Reply Tick (Server-Side @google/genai)
  router.post('/tenants/:tenantId/agents/:agentId/think', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const agentId = sanitizeText(String(req.params.agentId || ''), 64);
    if (!agentId || !/^[a-z0-9][a-z0-9_-]{1,47}$/i.test(agentId)) {
      res.status(400).json({ ok: false, error: 'Invalid agentId format' });
      return;
    }

    const [store, packRec] = await Promise.all([getTenantStore(tenantId), getStoredPackRecord(tenantId)]);
    const body = req.body || {};
    const geminiClient = getGeminiClient ? getGeminiClient() : null;
    const projectSnapshot = await projectTelemetry.collectSnapshot({
      integrations: store.integrations,
      approvals: store.approvals,
      commands: store.commands,
    });
    const result = await brainRegistry.thinkForAgent({
      tenantId,
      agentId,
      brandName: packRec?.pack?.tenant?.brandName || 'iNVTRY',
      roomId: typeof body.roomId === 'string' ? body.roomId : 'exec-suite',
      solarHour: typeof body.solarHour === 'number' ? body.solarHour : 14,
      weather: typeof body.weather === 'string' ? body.weather : 'clear',
      curtainsClosed: Boolean(body.curtainsClosed),
      selfState: body.selfState && typeof body.selfState === 'object' ? body.selfState : {},
      peers: Array.isArray(body.peers) ? body.peers : [],
      recentEvents: store.events.slice(0, 5),
      integrations: store.integrations,
      projectSnapshot,
      incomingPeerMessage: body.incomingPeerMessage && typeof body.incomingPeerMessage === 'object' ? body.incomingPeerMessage : null,
      overrideModelId:
        typeof body.modelId === 'string'
          ? body.modelId
          : typeof body.overrideModelId === 'string'
            ? body.overrideModelId
            : null,
      geminiClient,
    });

    if (!result.ok) {
      const status = result.code === 'BRAIN_RATE_LIMITED' ? 429 : result.code === 'GEMINI_API_KEY_MISSING' ? 503 : 502;
      res.status(status).json(result);
      return;
    }

    const actorMeta = resolveAgentMeta(packRec?.pack, agentId);
    const activityEntry = recordActivity(store, {
      agentId,
      agentName: actorMeta.name,
      role: actorMeta.role,
      source: 'brain',
      action: result.decision.action,
      targetZone: result.decision.targetZone,
      projectArea: result.decision.projectArea,
      targetRef: result.decision.targetRef,
      meaningKo: result.decision.meaningKo || result.decision.thought,
      modelId: result.modelId,
    });
    appendAudit(
      store,
      `brain:${agentId}`,
      `BRAIN_${result.decision.action}`,
      `[${result.modelId}] ${result.decision.meaningKo || result.decision.thought}`
    );
    await persistTenant(tenantId, store);
    res.json({ ...result, activityEntry });
  });
}
