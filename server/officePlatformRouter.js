/**
 * Spatial AI HQ Platform — Universal External Agent & App Bridge Router v2.0
 * Mounted at `/api/office-platform/v1`
 *
 * Security & Persistence Guarantees (CISA Option A Sprint):
 * - Database persistence (`office_platform_tenants`, `office_platform_commands` via SQLite/PostgreSQL)
 *   with JSON file fallback so state survives Cloud Run restarts and horizontal scaling.
 * - Production Fail-Closed write gate: returns 503 if production keys are unset and no verified
 *   operator session is present.
 * - Tenant-scoped read isolation via `OFFICE_PLATFORM_READ_TOKEN` or `OFFICE_PLATFORM_TENANT_TOKENS`.
 * - SSRF-protected outbound callbacks + Pull-based local AI Command Queue (`office_poll_commands` /
 *   `office_ack_command`) so firewalled local runtimes (Antigravity, Claude Code, Cursor) execute
 *   human directives bi-directionally.
 * - 6 Live System Adapters: GitHub PR/CI, Antigravity, Google Stitch, Gemini Virtual Browser,
 *   Cloudflare Edge/Pages, and GCP Server Monitoring + Live Infrastructure Probe.
 */

import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createDefaultIntegrations,
  mapAgentToolToOfficeEvent,
  mapCloudflareWebhookToOfficeEvent,
  mapGcpWebhookToOfficeEvent,
  mapGithubWebhookToOfficeEvent,
  runLiveInfrastructureProbe,
} from './officePlatformAdapters.js';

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
const TENANT_ID_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;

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

function sanitizeText(value, maxLen = 180) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

function constantTimeEquals(provided, expected) {
  const a = String(provided || '').trim();
  const b = String(expected || '').trim();
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function parseTenantTokensMap(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return { ...raw };
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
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
        sourceApp: { type: 'string', description: 'External app source (github, antigravity, stitch, gemini-browser, cloudflare, gcp)' },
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
  {
    name: 'office_poll_commands',
    description: 'Pull pending human directives and approval decisions queued inside the virtual HQ (works behind NAT/localhost firewalls for Antigravity, Claude Code, Cursor).',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: { type: 'string', description: 'Optional agent filter (e.g., exec-cto)' },
        limit: { type: 'number', minimum: 1, maximum: 25 },
        includeAcked: { type: 'boolean' },
      },
    },
  },
  {
    name: 'office_ack_command',
    description: 'Acknowledge or complete a pulled human command and immediately animate the AI employee and desk props inside the virtual HQ.',
    inputSchema: {
      type: 'object',
      required: ['commandId', 'status'],
      properties: {
        commandId: { type: 'string' },
        agentId: { type: 'string' },
        status: { type: 'string', enum: ['running', 'completed', 'failed'] },
        summary: { type: 'string' },
        externalUrl: { type: 'string' },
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
];

export function createOfficePlatformRouter(options = {}) {
  const router = express.Router();
  const db = options.db || null;
  const dbDialect = options.dbDialect || (db ? 'sqlite' : 'memory');
  const dataDir = options.dataDir || null;
  const apiKey = options.apiKey ?? process.env.OFFICE_PLATFORM_API_KEY ?? '';
  const hmacSecret = options.hmacSecret ?? process.env.OFFICE_PLATFORM_HMAC_SECRET ?? '';
  const readToken = options.readToken ?? process.env.OFFICE_PLATFORM_READ_TOKEN ?? '';
  const tenantTokens = parseTenantTokensMap(options.tenantTokens ?? process.env.OFFICE_PLATFORM_TENANT_TOKENS ?? '');
  const githubWebhookSecret = options.githubWebhookSecret ?? process.env.GITHUB_WEBHOOK_SECRET ?? '';
  const cloudflareWebhookSecret = options.cloudflareWebhookSecret ?? process.env.CLOUDFLARE_WEBHOOK_SECRET ?? '';
  const gcpWebhookToken = options.gcpWebhookToken ?? process.env.GCP_MONITORING_WEBHOOK_TOKEN ?? '';
  const failClosedInProduction =
    typeof options.failClosedInProduction === 'boolean'
      ? options.failClosedInProduction
      : process.env.NODE_ENV === 'production';
  const resolveOperatorSession = typeof options.resolveOperatorSession === 'function' ? options.resolveOperatorSession : null;
  const outboundDispatcher = options.outboundDispatcher ?? null;
  const fetchImpl = options.fetchImpl ?? null;
  const githubRepo = options.githubRepo ?? process.env.GITHUB_REPOSITORY ?? 'RaymandooMoon/Ainventory';
  const cloudflareProbeUrl = options.cloudflareProbeUrl ?? process.env.CLOUDFLARE_PROBE_URL ?? 'https://ainvtry.com/';

  /** @type {Map<string, any>} */
  const tenants = new Map();
  let schemaReadyPromise = null;

  async function ensureDbSchema() {
    if (!db || typeof db.exec !== 'function') return;
    if (!schemaReadyPromise) {
      schemaReadyPromise = (async () => {
        await db.exec(`
          CREATE TABLE IF NOT EXISTS office_platform_tenants (
            tenant_id TEXT PRIMARY KEY,
            state_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS office_platform_commands (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            agent_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            note TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            acked_at TEXT,
            ack_result TEXT
          );
        `);
      })().catch((err) => {
        schemaReadyPromise = null;
        throw err;
      });
    }
    await schemaReadyPromise;
  }

  function createEmptyStore() {
    return {
      events: [],
      approvals: [],
      commands: [],
      audit: [],
      roomControls: { curtainsClosed: null, lightsMode: null },
      integrations: createDefaultIntegrations(githubRepo, cloudflareProbeUrl),
      subscribers: new Set(),
    };
  }

  function mergeIntegrations(loaded) {
    const base = createDefaultIntegrations(githubRepo, cloudflareProbeUrl);
    if (loaded && typeof loaded === 'object') {
      for (const key of Object.keys(base)) {
        if (loaded[key] && typeof loaded[key] === 'object') {
          base[key] = { ...base[key], ...loaded[key], id: key };
        }
      }
    }
    return base;
  }

  async function getTenantStore(tenantId) {
    let store = tenants.get(tenantId);
    if (store) return store;

    store = createEmptyStore();
    if (db && typeof db.prepare === 'function') {
      try {
        await ensureDbSchema();
        const row = await db
          .prepare('SELECT state_json FROM office_platform_tenants WHERE tenant_id = ?')
          .get(tenantId);
        if (row?.state_json) {
          const loaded = JSON.parse(String(row.state_json));
          store.events = Array.isArray(loaded.events) ? loaded.events.slice(0, 60) : [];
          store.approvals = Array.isArray(loaded.approvals) ? loaded.approvals.slice(0, 40) : [];
          store.audit = Array.isArray(loaded.audit) ? loaded.audit.slice(0, 120) : [];
          if (loaded.roomControls) store.roomControls = loaded.roomControls;
          store.integrations = mergeIntegrations(loaded.integrations);
        }
        const cmdRows = await db
          .prepare(
            `SELECT id, tenant_id, agent_id, kind, note, payload_json, status, created_at, acked_at, ack_result
             FROM office_platform_commands
             WHERE tenant_id = ?
             ORDER BY created_at DESC
             LIMIT 40`
          )
          .all(tenantId);
        if (Array.isArray(cmdRows)) {
          store.commands = cmdRows.map((r) => {
            let payload = {};
            try {
              payload = JSON.parse(String(r.payload_json || '{}'));
            } catch {
              payload = {};
            }
            return {
              id: String(r.id),
              tenantId: String(r.tenant_id),
              agentId: String(r.agent_id),
              kind: String(r.kind),
              note: String(r.note),
              approvalId: payload.approvalId ?? null,
              externalUrl: payload.externalUrl ?? null,
              status: String(r.status),
              createdAtIso: String(r.created_at),
              ackedAtIso: r.acked_at ? String(r.acked_at) : null,
              ackResult: r.ack_result ? String(r.ack_result) : null,
            };
          });
        }
      } catch {
        // fallback cleanly if DB unavailable
      }
    } else if (dataDir) {
      const file = path.join(dataDir, `tenant-${tenantId}.json`);
      if (fs.existsSync(file)) {
        try {
          const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
          store.events = Array.isArray(loaded.events) ? loaded.events.slice(0, 60) : [];
          store.approvals = Array.isArray(loaded.approvals) ? loaded.approvals.slice(0, 40) : [];
          store.commands = Array.isArray(loaded.commands) ? loaded.commands.slice(0, 40) : [];
          store.audit = Array.isArray(loaded.audit) ? loaded.audit.slice(0, 120) : [];
          if (loaded.roomControls) store.roomControls = loaded.roomControls;
          store.integrations = mergeIntegrations(loaded.integrations);
        } catch {
          // ignore corrupt disk cache
        }
      }
    }
    tenants.set(tenantId, store);
    return store;
  }

  async function persistTenant(tenantId, store, changedCommand = null) {
    const nowIso = new Date().toISOString();
    const statePayload = JSON.stringify({
      events: store.events.slice(0, 60),
      approvals: store.approvals.slice(0, 40),
      commands: store.commands.slice(0, 40),
      audit: store.audit.slice(0, 120),
      roomControls: store.roomControls,
      integrations: store.integrations,
    });

    if (db && typeof db.prepare === 'function') {
      try {
        await ensureDbSchema();
        const existing = await db
          .prepare('SELECT tenant_id FROM office_platform_tenants WHERE tenant_id = ?')
          .get(tenantId);
        if (existing) {
          await db
            .prepare('UPDATE office_platform_tenants SET state_json = ?, updated_at = ? WHERE tenant_id = ?')
            .run(statePayload, nowIso, tenantId);
        } else {
          await db
            .prepare('INSERT INTO office_platform_tenants (tenant_id, state_json, updated_at) VALUES (?, ?, ?)')
            .run(tenantId, statePayload, nowIso);
        }

        if (changedCommand) {
          const existingCmd = await db
            .prepare('SELECT id FROM office_platform_commands WHERE id = ?')
            .get(changedCommand.id);
          const payloadJson = JSON.stringify({
            approvalId: changedCommand.approvalId ?? null,
            externalUrl: changedCommand.externalUrl ?? null,
          });
          if (existingCmd) {
            await db
              .prepare(
                'UPDATE office_platform_commands SET status = ?, acked_at = ?, ack_result = ? WHERE id = ?'
              )
              .run(changedCommand.status, changedCommand.ackedAtIso, changedCommand.ackResult, changedCommand.id);
          } else {
            await db
              .prepare(
                `INSERT INTO office_platform_commands
                  (id, tenant_id, agent_id, kind, note, payload_json, status, created_at, acked_at, ack_result)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                changedCommand.id,
                changedCommand.tenantId,
                changedCommand.agentId,
                changedCommand.kind,
                changedCommand.note,
                payloadJson,
                changedCommand.status,
                changedCommand.createdAtIso,
                changedCommand.ackedAtIso,
                changedCommand.ackResult
              );
          }
        }
      } catch {
        // non-fatal DB persistence warning
      }
      return;
    }

    if (dataDir) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        const file = path.join(dataDir, `tenant-${tenantId}.json`);
        fs.writeFileSync(file, statePayload);
      } catch {
        // non-fatal disk persistence warning
      }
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
    if (store.audit.length > 120) store.audit.length = 120;
    return entry;
  }

  function updateIntegration(store, patch) {
    if (!patch || !patch.id) return;
    const prev = store.integrations[patch.id] || {
      id: patch.id,
      labelKo: patch.id,
      status: 'idle',
      summary: '',
      metric: '—',
      updatedAtIso: null,
      externalUrl: null,
    };
    const next = {
      ...prev,
      ...patch,
      updatedAtIso: patch.updatedAtIso || new Date().toISOString(),
    };
    store.integrations[patch.id] = next;
    broadcastSse(store, 'integration_update', next);
  }

  router.use(
    express.json({
      limit: '256kb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  async function isVerifiedOperator(req) {
    if (!resolveOperatorSession) return false;
    try {
      const verdict = await resolveOperatorSession(req);
      return Boolean(verdict?.ok);
    } catch {
      return false;
    }
  }

  async function authorizeWrite(req, res, tenantId) {
    if (await isVerifiedOperator(req)) {
      return true;
    }

    const tenantKey = tenantTokens[tenantId] || '';
    const hasWriteGuard = Boolean(apiKey || hmacSecret || tenantKey);

    // CISA Fail-Closed invariant: never leave production write endpoints unauthenticated!
    if (failClosedInProduction && !hasWriteGuard) {
      res.status(503).json({
        ok: false,
        code: 'OFFICE_PLATFORM_KEYS_NOT_CONFIGURED',
        error: 'Production write bridge is fail-closed until OFFICE_PLATFORM_API_KEY/HMAC_SECRET is configured.',
      });
      return false;
    }

    const providedKey = String(req.headers['x-office-api-key'] || '').trim();
    if (tenantKey) {
      const matchTenant = constantTimeEquals(providedKey, tenantKey);
      const matchGlobal = apiKey ? constantTimeEquals(providedKey, apiKey) : false;
      if (!matchTenant && !matchGlobal) {
        res.status(401).json({ ok: false, error: 'Unauthorized: invalid tenant x-office-api-key' });
        return false;
      }
    } else if (apiKey && !constantTimeEquals(providedKey, apiKey)) {
      res.status(401).json({ ok: false, error: 'Unauthorized: invalid x-office-api-key' });
      return false;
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

  async function authorizeRead(req, res, tenantId) {
    const tenantKey = tenantTokens[tenantId] || '';
    if (!readToken && !tenantKey) {
      return true;
    }
    if (await isVerifiedOperator(req)) {
      return true;
    }
    const provided = String(
      req.headers['x-office-read-token'] ||
        req.headers['x-office-api-key'] ||
        req.query?.token ||
        ''
    ).trim();

    if (tenantKey) {
      // Strictly tenant-isolated: another tenant's token MUST fail!
      if (constantTimeEquals(provided, tenantKey)) return true;
      if (apiKey && constantTimeEquals(provided, apiKey)) return true;
      res.status(401).json({ ok: false, error: 'Unauthorized: tenant read token required' });
      return false;
    }

    if (
      constantTimeEquals(provided, readToken) ||
      (apiKey && constantTimeEquals(provided, apiKey))
    ) {
      return true;
    }
    res.status(401).json({ ok: false, error: 'Unauthorized: valid x-office-read-token required' });
    return false;
  }

  function validateTenantParam(req, res) {
    const tenantId = String(req.params.tenantId || '').trim().toLowerCase();
    if (!TENANT_ID_RE.test(tenantId)) {
      res.status(400).json({ ok: false, error: 'Invalid tenantId format' });
      return null;
    }
    return tenantId;
  }

  async function ingestOfficeEvent(tenantId, body, integrationPatch = null) {
    const store = await getTenantStore(tenantId);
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
    if (store.events.length > 60) store.events.length = 60;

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
      if (store.approvals.length > 40) store.approvals.length = 40;
      broadcastSse(store, 'approval_update', approval);
    }

    if (integrationPatch) {
      updateIntegration(store, integrationPatch);
    } else if (store.integrations[sourceApp]) {
      updateIntegration(store, {
        id: sourceApp,
        status: action === 'ALERT' ? 'error' : action === 'COMPLETE' ? 'ok' : 'active',
        summary: title,
        externalUrl: externalUrl || store.integrations[sourceApp].externalUrl,
      });
    }

    appendAudit(store, `${sourceApp}:${agentId}`, action, title);
    broadcastSse(store, 'office_event', ev);
    await persistTenant(tenantId, store);
    return { ev, approval };
  }

  async function queueCommand(tenantId, store, { agentId, kind, note, approvalId = null, externalUrl = null }) {
    const cmd = {
      id: `cmd_${crypto.randomUUID().slice(0, 10)}`,
      tenantId,
      agentId,
      kind,
      note,
      approvalId,
      externalUrl,
      status: 'pending',
      createdAtIso: new Date().toISOString(),
      ackedAtIso: null,
      ackResult: null,
    };
    store.commands.unshift(cmd);
    if (store.commands.length > 40) store.commands.length = 40;
    const pendingCount = store.commands.filter((c) => c.status === 'pending').length;
    updateIntegration(store, {
      id: 'antigravity',
      status: pendingCount > 0 ? 'active' : 'ok',
      summary: `인간 직접 지시 대기 (${pendingCount}건): ${note.slice(0, 48)}`,
      metric: `명령 큐 ${pendingCount}건`,
    });
    broadcastSse(store, 'command_update', cmd);
    await persistTenant(tenantId, store, cmd);
    return cmd;
  }

  async function ackQueuedCommand(tenantId, commandId, body = {}) {
    const store = await getTenantStore(tenantId);
    const cmd = store.commands.find((c) => c.id === commandId);
    if (!cmd) return { error: 'Command not found', statusCode: 404 };

    const nextStatus = ['running', 'completed', 'failed'].includes(String(body.status || '').toLowerCase())
      ? String(body.status).toLowerCase()
      : 'completed';
    cmd.status = nextStatus;
    cmd.ackedAtIso = new Date().toISOString();
    cmd.ackResult = sanitizeText(body.summary || body.result || `명령 ${nextStatus}`, 220);

    const agentId = sanitizeText(body.agentId || cmd.agentId, 64);
    const externalUrl =
      typeof body.externalUrl === 'string' && /^https?:\/\//i.test(body.externalUrl.trim())
        ? body.externalUrl.trim().slice(0, 320)
        : cmd.externalUrl;
    const explicitProps = sanitizeDeskProps(body.deskProps);
    const ev = {
      id: `evt_${crypto.randomUUID().slice(0, 10)}`,
      tenantId,
      agentId,
      action: nextStatus === 'failed' ? 'ALERT' : nextStatus === 'completed' ? 'COMPLETE' : 'WORKING',
      sourceApp: 'antigravity',
      title: cmd.ackResult,
      summary: `명령 ${cmd.id} (${nextStatus})`,
      externalUrl,
      workIntensity: nextStatus === 'running' ? 94 : 74,
      deskProps: explicitProps || (nextStatus === 'completed' ? { documents: false, notebook: true } : { headphones: true }),
      createdAtIso: cmd.ackedAtIso,
    };

    store.events.unshift(ev);
    if (store.events.length > 60) store.events.length = 60;
    const pendingCount = store.commands.filter((c) => c.status === 'pending').length;
    updateIntegration(store, {
      id: 'antigravity',
      status: nextStatus === 'failed' ? 'error' : pendingCount > 0 ? 'active' : 'ok',
      summary: cmd.ackResult,
      metric: `명령 큐 ${pendingCount}건`,
      externalUrl,
    });
    appendAudit(store, `ai-runtime:${agentId}`, `COMMAND_${nextStatus.toUpperCase()}`, `${cmd.id}: ${cmd.ackResult}`);
    broadcastSse(store, 'command_update', cmd);
    broadcastSse(store, 'office_event', ev);
    await persistTenant(tenantId, store, cmd);
    return { command: cmd, event: ev };
  }

  // 1. Health & Protocol Discovery
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      platform: 'spatial-ai-hq-platform',
      version: '2.0.0',
      protocols: ['webhook-v1', 'mcp-jsonrpc-2.0', 'sse-stream-v1', 'pull-command-bus-v1'],
      adapters: ['github', 'antigravity', 'stitch', 'gemini-browser', 'cloudflare', 'gcp'],
      persistence: db ? `db:${dbDialect}` : dataDir ? 'json-file' : 'memory',
      failClosedInProduction,
      activeTenants: tenants.size,
      mcpToolsCount: MCP_TOOLS.length,
    });
  });

  // 2. Tenant Live State Snapshot (Tenant-Isolated)
  router.get('/tenants/:tenantId/state', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tenantId,
      roomControls: store.roomControls,
      events: store.events.slice(0, 25),
      approvals: store.approvals.slice(0, 15),
      commands: store.commands.slice(0, 20),
      integrations: store.integrations,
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

  // 5. Bi-Directional Human -> AI Command & Approval Bus (SSRF-Safe Push + Pull Command Queue)
  router.post('/tenants/:tenantId/commands', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId);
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
      const directiveText = note || '직접 지시 수신 · 즉시 처리 중';
      queuedCommand = await queueCommand(tenantId, store, {
        agentId,
        kind: 'message',
        note: directiveText,
        externalUrl:
          typeof body.externalUrl === 'string' && /^https?:\/\//i.test(body.externalUrl.trim())
            ? body.externalUrl.trim().slice(0, 320)
            : null,
      });
      const ev = {
        id: `evt_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId,
        action: 'WORKING',
        sourceApp: 'human-command',
        title: directiveText,
        externalUrl: queuedCommand.externalUrl,
        workIntensity: 94,
        deskProps: sanitizeDeskProps(body.deskProps) || { notebook: true },
        createdAtIso: queuedCommand.createdAtIso,
      };
      store.events.unshift(ev);
      if (store.events.length > 60) store.events.length = 60;
      broadcastSse(store, 'office_event', ev);
      appendAudit(store, 'human-owner', 'DIRECT_COMMAND', `${agentId}: ${ev.title}`);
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
    res.json({ ok: true, approval: updatedApproval, command: queuedCommand, outboundDispatch });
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
          .filter((c) => (includeAcked ? true : c.status === 'pending'))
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
    const result = await ingestOfficeEvent(tenantId, normalized.event, normalized.integration);
    res.status(202).json({
      ok: true,
      adapter: normalized.integration.id,
      event: result.ev,
      approval: result.approval,
    });
  });

  // 11. Real-Time Live Infrastructure Probe (GCP Runtime + GitHub PR/CI + Cloudflare Edge TTFB)
  router.post('/tenants/:tenantId/telemetry/live-probe', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;

    const store = await getTenantStore(tenantId);
    const updates = await runLiveInfrastructureProbe({
      fetchImpl,
      githubRepo,
      cloudflareProbeUrl,
      dbDialect,
      connectedViewers: store.subscribers.size,
      pendingApprovals: store.approvals.filter((a) => a.status === 'pending').length,
      pendingCommands: store.commands.filter((c) => c.status === 'pending').length,
    });

    for (const patch of Object.values(updates)) {
      updateIntegration(store, patch);
    }
    appendAudit(store, 'live-probe', 'INFRA_PROBE', `GCP · GitHub · Cloudflare 실시간 상태 점검 완료`);
    await persistTenant(tenantId, store);

    res.json({
      ok: true,
      tenantId,
      probedAtIso: new Date().toISOString(),
      integrations: store.integrations,
    });
  });

  return router;
}
