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

import { isProductionRuntime } from './authenticity/partnerRegistry.js';
import express from 'express';
import { AIN_TALK_MAX_LENGTH, ainTalkLengthError } from '../src/shared/ainTalkLength.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  collectLiveApprovalCandidates,
  createDefaultIntegrations,
  mapAgentToolToOfficeEvent,
  mapCloudflareWebhookToOfficeEvent,
  mapGcpWebhookToOfficeEvent,
  mapGithubWebhookToOfficeEvent,
  runLiveInfrastructureProbe,
} from './officePlatformAdapters.js';
import { createOfficeRealtimeBridge } from './officeRealtimeBridge.js';
import { createOfficeStreamTickets, deriveOfficeStreamTicketKey } from './officeStreamTicket.js';
import { resolveOfficeReadToken } from './officeReadLock.js';
import { bindExecutionToApproval, executeApprovedAction, generateExecutiveQuickBrief } from './officePlatformExecutor.js';
import {
  buildOnboardingKit,
  buildPublicStatusPayload,
  parseServerSlashDirective,
  renderPublicStatusBadgeSvg,
} from './officePlatformSaasHelpers.js';
import {
  ALLOWED_AGENT_BRAIN_MODELS,
  createAgentBrainRegistry,
  isSubscriptionOAuthModel,
} from './officeAgentBrainService.js';
import {
  classifyAinTalkIntent,
  constantTimeTokenMatch,
  createOfficeWorkerCoordinator,
} from './officeWorkerCoordinator.js';
import {
  buildCommandAckFromJob,
  buildCommandPayload,
  describeDispatchForBrief,
  planCommandDispatch,
} from './officeCommandDispatch.js';
import { createDevBoardService } from './devBoardService.js';
import { AIN_TALK_PRIVATE_SET, isPrivateOfficeItem, isPrivateWorkerJob, isPrivateTalkMessage, toViewerIntegration, toViewerItem, toViewerWorkerStatus } from './officePrivateItems.js';
import { createRealProjectTelemetryService, createUnlinkedProjectTelemetryService, isSecretsChecklistPath } from './realProjectTelemetryService.js';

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

const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}

function constantTimeEquals(provided, expected) {
  const a = String(provided || '').trim();
  const b = String(expected || '').trim();
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function constantTimeMatchesHash(provided, expectedHex) {
  const cleanProvided = String(provided || '').trim();
  const cleanExpected = String(expectedHex || '').trim().toLowerCase();
  if (!cleanProvided || !/^[0-9a-f]{64}$/.test(cleanExpected)) return false;
  const actualBuf = Buffer.from(sha256Hex(cleanProvided), 'hex');
  const expectedBuf = Buffer.from(cleanExpected, 'hex');
  return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function validatePackManifestPayload(raw, expectedTenantId) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Pack manifest JSON object is required' };
  }
  if (typeof raw.packId !== 'string' || !raw.packId.trim()) {
    return { ok: false, error: 'packId is required' };
  }
  if (!raw.tenant || typeof raw.tenant !== 'object') {
    return { ok: false, error: 'tenant config is required' };
  }
  const packTenantId = String(raw.tenant.tenantId || '').trim().toLowerCase();
  if (!TENANT_ID_RE.test(packTenantId) || packTenantId !== expectedTenantId) {
    return { ok: false, error: `tenant.tenantId must match route tenantId (${expectedTenantId})` };
  }
  if (typeof raw.tenant.brandName !== 'string' || !raw.tenant.brandName.trim()) {
    return { ok: false, error: 'tenant.brandName is required' };
  }
  if (raw.tenant.githubRepo && !REPO_SLUG_RE.test(String(raw.tenant.githubRepo).trim())) {
    return { ok: false, error: 'tenant.githubRepo must match owner/repo format' };
  }
  if (raw.tenant.probeUrl && !isSafeOutboundCallbackUrl(String(raw.tenant.probeUrl).trim())) {
    return { ok: false, error: 'tenant.probeUrl must be a safe public HTTP(S) URL' };
  }
  if (!Array.isArray(raw.rooms) || raw.rooms.length < 1 || raw.rooms.length > 12) {
    return { ok: false, error: 'rooms must contain 1..12 rooms' };
  }
  if (!Array.isArray(raw.agents) || raw.agents.length < 1 || raw.agents.length > 6) {
    return { ok: false, error: 'agents must contain 1..6 dynamic agents' };
  }
  for (const ag of raw.agents) {
    if (!ag || typeof ag !== 'object' || typeof ag.id !== 'string' || !ag.id.trim() || typeof ag.name !== 'string' || !ag.name.trim()) {
      return { ok: false, error: 'Each agent must define id and name' };
    }
  }
  const serialized = JSON.stringify(raw);
  if (serialized.length > 180_000) {
    return { ok: false, error: 'Pack manifest exceeds maximum allowed size (180KB)' };
  }
  return { ok: true, serialized };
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
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.metadata.google.internal') ||
    host === 'metadata.goog' ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  if (host.includes(':')) {
    if (
      host === '::' ||
      host === '::1' ||
      host === '0:0:0:0:0:0:0:0' ||
      host === '0:0:0:0:0:0:0:1' ||
      host.startsWith('::ffff:') ||
      host.startsWith('0:0:0:0:0:ffff:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    ) {
      return false;
    }
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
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
  const env = options.env || process.env;
  const apiKey = options.apiKey ?? env.OFFICE_PLATFORM_API_KEY ?? '';
  const hmacSecret = options.hmacSecret ?? env.OFFICE_PLATFORM_HMAC_SECRET ?? '';
  // Production locks office reads by default (server/officeReadLock.js); tests and local dev stay open.
  const readToken = options.readToken ?? resolveOfficeReadToken(env);
  const workerToken = String(options.workerToken ?? env.DEV_HQ_WORKER_TOKEN ?? '').trim();
  const workerChatWaitMs = Math.max(
    400,
    Math.min(30_000, Number(options.workerChatWaitMs ?? env.DEV_HQ_WORKER_CHAT_WAIT_MS ?? 22_000) || 22_000)
  );
  /** How often an open stream with private rooms checks that its reader may still see them. */
  const privateRecheckMs = Number(options.privateRecheckMs) || 60_000;
  const tenantTokens = parseTenantTokensMap(options.tenantTokens ?? env.OFFICE_PLATFORM_TENANT_TOKENS ?? '');
  const githubWebhookSecret = options.githubWebhookSecret ?? env.GITHUB_WEBHOOK_SECRET ?? '';
  const cloudflareWebhookSecret = options.cloudflareWebhookSecret ?? env.CLOUDFLARE_WEBHOOK_SECRET ?? '';
  const gcpWebhookToken = options.gcpWebhookToken ?? env.GCP_MONITORING_WEBHOOK_TOKEN ?? '';
  const failClosedInProduction =
    typeof options.failClosedInProduction === 'boolean'
      ? options.failClosedInProduction
      : env.NODE_ENV === 'production';
  const resolveOperatorSession = typeof options.resolveOperatorSession === 'function' ? options.resolveOperatorSession : null;
  const resolveBoardReader = typeof options.resolveBoardReader === 'function' ? options.resolveBoardReader : null;
  const outboundDispatcher = options.outboundDispatcher ?? null;
  const fetchImpl = options.fetchImpl ?? null;
  const getGeminiClient =
    typeof options.getGeminiClient === 'function'
      ? options.getGeminiClient
      : options.geminiClient
        ? () => options.geminiClient
        : null;
  const cbtTriageUpdater = typeof options.cbtTriageUpdater === 'function' ? options.cbtTriageUpdater : null;
  const stitchDir = options.stitchDir ?? path.resolve(process.cwd(), '.stitch');
  const githubRepo = options.githubRepo ?? env.GITHUB_REPOSITORY ?? 'RaymandooMoon/Ainventory';
  const cloudflareProbeUrl = options.cloudflareProbeUrl ?? env.CLOUDFLARE_PROBE_URL ?? 'https://ainvtry.com/';

  /** @type {Map<string, any>} */
  const tenants = new Map();
  /** @type {Map<string, any>} */
  const packRecords = new Map();
  /** @type {Map<string, string>} */
  const packRawJsons = new Map();
  /** @type {Map<string, number[]>} */
  const briefRateLimits = new Map();
  const brainRegistry = createAgentBrainRegistry();
  const workerCoordinator = createOfficeWorkerCoordinator({ db, env });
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
          CREATE TABLE IF NOT EXISTS office_platform_packs (
            tenant_id TEXT PRIMARY KEY,
            pack_json TEXT NOT NULL,
            api_key_hash TEXT,
            read_token_hash TEXT,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS office_platform_approval_claims (
            approval_id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL,
            status TEXT NOT NULL,
            claimed_at TEXT NOT NULL
          );
        `);
      })().catch((err) => {
        schemaReadyPromise = null;
        throw err;
      });
    }
    await schemaReadyPromise;
  }

  /** Approval id -> the ownership value of the claim this instance holds. @type {Map<string, string>} */
  const inFlightApprovalClaims = new Map();
  /** Claims taken over from a run whose outcome nobody knows. */
  const unknownExecutionOwners = new Set();

  /** 'deciding' 표시는 외부 실행이 없으므로, 처리 도중 서버가 꺼져 2분 넘게 남은 것은 다시 잡을 수 있습니다. */
  const STALE_DECISION_CLAIM_MS = 2 * 60 * 1000;
  /** An 'executing' claim this old belongs to a stopped server. Its outcome is unknown, so it is never run again. */
  const STALE_EXECUTION_CLAIM_MS = 10 * 60 * 1000;

  /**
   * Returns the ownership value of the claim, or null when someone else holds it.
   * @param {string} tenantId
   * @param {string} approvalId
   * @param {'executing' | 'deciding'} [claimStatus]
   * @param {{ closesUnknownExecution?: boolean }} [options] A rejection may close an approval whose execution was cut off.
   */
  async function acquireApprovalExecutionClaim(tenantId, approvalId, claimStatus = 'executing', { closesUnknownExecution = false } = {}) {
    if (inFlightApprovalClaims.has(approvalId)) return null;
    // Starts with the time, so that ages still compare as text.
    const owner = `${new Date().toISOString()}#${crypto.randomUUID()}`;
    inFlightApprovalClaims.set(approvalId, owner);
    if (db && typeof db.prepare === 'function') {
      try {
        await ensureDbSchema();
        const res = await db
          .prepare(
            `INSERT OR IGNORE INTO office_platform_approval_claims (approval_id, tenant_id, status, claimed_at)
             VALUES (?, ?, ?, ?)`
          )
          .run(approvalId, tenantId, claimStatus, owner);
        if (Number(res?.changes || 0) !== 1) {
          // 'executing'은 외부에서 이미 실행됐을 수 있어 자동으로 다시 잡지 않습니다.
          const retake = (heldStatus, ageMs, nextStatus = claimStatus) =>
            db
              .prepare(
                `UPDATE office_platform_approval_claims SET status = ?, claimed_at = ?
                 WHERE approval_id = ? AND status = ? AND claimed_at < ?`
              )
              .run(nextStatus, owner, approvalId, heldStatus, new Date(Date.now() - ageMs).toISOString());
          let retaken = await retake('deciding', STALE_DECISION_CLAIM_MS);
          if (Number(retaken?.changes || 0) !== 1 && closesUnknownExecution) {
            // It stays 'executing': if this rejection fails or stops too, the action still must not run again.
            retaken = await retake('executing', STALE_EXECUTION_CLAIM_MS, 'executing');
            if (Number(retaken?.changes || 0) === 1) unknownExecutionOwners.add(owner);
          }
          if (Number(retaken?.changes || 0) !== 1) {
            inFlightApprovalClaims.delete(approvalId);
            return null;
          }
        }
      } catch (err) {
        inFlightApprovalClaims.delete(approvalId);
        throw err;
      }
    }
    return owner;
  }

  /** Settles or releases a claim, but only while `owner` still holds it. */
  async function finalizeApprovalExecutionClaim(approvalId, succeeded, owner) {
    try {
      if (db && typeof db.prepare === 'function') {
        await ensureDbSchema();
        if (succeeded) {
          const result = await db
            .prepare(`UPDATE office_platform_approval_claims SET status = 'executed' WHERE approval_id = ? AND claimed_at = ?`)
            .run(approvalId, owner);
          if (Number(result?.changes) !== 1) throw new Error('APPROVAL_CLAIM_NOT_SAVED');
        } else if (unknownExecutionOwners.has(owner)) {
          // Back to "outcome unknown", old enough to be closed at the next try.
          await db
            .prepare('UPDATE office_platform_approval_claims SET claimed_at = ? WHERE approval_id = ? AND claimed_at = ?')
            .run(new Date(0).toISOString(), approvalId, owner);
        } else {
          await db.prepare('DELETE FROM office_platform_approval_claims WHERE approval_id = ? AND claimed_at = ?').run(approvalId, owner);
        }
      }
    } finally {
      unknownExecutionOwners.delete(owner);
      if (inFlightApprovalClaims.get(approvalId) === owner) inFlightApprovalClaims.delete(approvalId);
    }
  }

  /** True when an execution of this approval was cut off and nobody knows whether it went through. */
  async function executionOutcomeUnknown(approvalId) {
    if (inFlightApprovalClaims.has(approvalId) || !db || typeof db.prepare !== 'function') return false;
    const row = await db
      .prepare('SELECT status, claimed_at FROM office_platform_approval_claims WHERE approval_id = ?')
      .get(approvalId);
    return row?.status === 'executing' && String(row.claimed_at) < new Date(Date.now() - STALE_EXECUTION_CLAIM_MS).toISOString();
  }

  async function getStoredPackRecord(tenantId) {
    if (db && typeof db.prepare === 'function') {
      const cached = packRecords.get(tenantId) || null;
      try {
        await ensureDbSchema();
        const row = await db
          .prepare(
            'SELECT tenant_id, pack_json, api_key_hash, read_token_hash, updated_at FROM office_platform_packs WHERE tenant_id = ?'
          )
          .get(tenantId);
        if (!row?.pack_json) {
          packRecords.delete(tenantId);
          packRawJsons.delete(tenantId);
          return null;
        }
        const rawPackJson = String(row.pack_json);
        const apiKeyHash = row.api_key_hash ? String(row.api_key_hash) : null;
        const readTokenHash = row.read_token_hash ? String(row.read_token_hash) : null;
        const updatedAtIso = String(row.updated_at || '');
        if (
          cached &&
          packRawJsons.get(tenantId) === rawPackJson &&
          cached.apiKeyHash === apiKeyHash &&
          cached.readTokenHash === readTokenHash &&
          cached.updatedAtIso === updatedAtIso
        ) {
          return cached;
        }
        const rec = {
          tenantId: String(row.tenant_id),
          pack: JSON.parse(rawPackJson),
          apiKeyHash,
          readTokenHash,
          updatedAtIso: updatedAtIso || new Date().toISOString(),
        };
        packRecords.set(tenantId, rec);
        packRawJsons.set(tenantId, rawPackJson);
        return rec;
      } catch {
        // non-fatal DB pack lookup warning — keep last known pack so a DB blip never fails open
        return cached;
      }
    }
    if (packRecords.has(tenantId)) return packRecords.get(tenantId);
    if (dataDir) {
      const file = path.join(dataDir, `pack-${tenantId}.json`);
      if (fs.existsSync(file)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (parsed?.pack) {
            packRecords.set(tenantId, parsed);
            return parsed;
          }
        } catch {
          // ignore corrupt pack cache
        }
      }
    }
    return null;
  }

  async function saveStoredPackRecord(tenantId, { pack, apiKeyHash = null, readTokenHash = null }) {
    const existing = await getStoredPackRecord(tenantId);
    const nowIso = new Date().toISOString();
    const rec = {
      tenantId,
      pack,
      apiKeyHash: apiKeyHash !== undefined && apiKeyHash !== null ? apiKeyHash : existing?.apiKeyHash ?? null,
      readTokenHash:
        readTokenHash !== undefined && readTokenHash !== null ? readTokenHash : existing?.readTokenHash ?? null,
      updatedAtIso: nowIso,
    };
    const packJson = JSON.stringify(pack);
    packRecords.set(tenantId, rec);
    packRawJsons.set(tenantId, packJson);

    if (db && typeof db.prepare === 'function') {
      await ensureDbSchema();
      const row = await db
        .prepare('SELECT tenant_id FROM office_platform_packs WHERE tenant_id = ?')
        .get(tenantId);
      if (row) {
        await db
          .prepare(
            'UPDATE office_platform_packs SET pack_json = ?, api_key_hash = ?, read_token_hash = ?, updated_at = ? WHERE tenant_id = ?'
          )
          .run(packJson, rec.apiKeyHash, rec.readTokenHash, nowIso, tenantId);
      } else {
        await db
          .prepare(
            'INSERT INTO office_platform_packs (tenant_id, pack_json, api_key_hash, read_token_hash, updated_at) VALUES (?, ?, ?, ?, ?)'
          )
          .run(tenantId, packJson, rec.apiKeyHash, rec.readTokenHash, nowIso);
      }
      return rec;
    }

    if (dataDir) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(path.join(dataDir, `pack-${tenantId}.json`), JSON.stringify(rec));
      } catch {
        // non-fatal disk write warning
      }
    }
    return rec;
  }

  function resolveAgentMeta(pack, agentId) {
    const fallbackMap = {
      'exec-ceo': { name: 'Julian Vance (Anchor)', role: 'CEO' },
      'exec-aro': { name: 'Claire Seo (Mirror)', role: 'ARO' },
      'exec-cto': { name: 'Marcus Han (Forge)', role: 'CTO' },
      'dept-cto-stitch': { name: 'Director-CTO-01 (Prism)', role: 'DESIGN' },
    };
    const found = Array.isArray(pack?.agents) ? pack.agents.find((a) => a.id === agentId) : null;
    if (found) {
      const nick = found.nickname ? ` (${found.nickname})` : '';
      return {
        name: `${found.name}${nick}`,
        role: found.roleBadge || found.role || 'AI',
      };
    }
    return fallbackMap[agentId] || { name: agentId, role: 'AI Agent' };
  }

  // The files and the CBT ledger on this server belong to invtry-hq; no other tenant may read them.
  const projectTelemetry = createRealProjectTelemetryService({ workspaceRoot: process.cwd(), db });
  const unlinkedProjectTelemetry = createUnlinkedProjectTelemetryService();
  const projectTelemetryFor = (tenantId) => (tenantId === 'invtry-hq' ? projectTelemetry : unlinkedProjectTelemetry);
  const devBoard = createDevBoardService({ env, fetchImpl });
  // Shared secrets → same ticket key on every instance; a random key only when no secret exists (single instance).
  const streamTickets = createOfficeStreamTickets(
    deriveOfficeStreamTicketKey([env.OFFICE_PLATFORM_STREAM_TICKET_SECRET, env.OAUTH_STATE_SECRET, hmacSecret, apiKey, readToken]) ||
      crypto.randomBytes(32)
  );
  const officeRealtime =
    options.officeRealtime || createOfficeRealtimeBridge({ env, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });

  function createEmptyStore(repoOverride = githubRepo, siteOverride = cloudflareProbeUrl) {
    return {
      events: [],
      approvals: [],
      commands: [],
      audit: [],
      ainTalkMessages: [],
      activityLog: [],
      roomControls: { curtainsClosed: null, lightsMode: null },
      integrations: createDefaultIntegrations(repoOverride, siteOverride),
      subscribers: new Set(),
    };
  }

  function recordActivity(store, entry) {
    if (!Array.isArray(store.activityLog)) store.activityLog = [];
    const nowIso = new Date().toISOString();
    const record = {
      id: entry.id || `act_${crypto.randomUUID().slice(0, 8)}`,
      timestampIso: nowIso,
      agentId: sanitizeText(String(entry.agentId || 'exec-ceo'), 48),
      agentName: sanitizeText(String(entry.agentName || entry.agentId || 'Anchor'), 48),
      role: sanitizeText(String(entry.role || 'EXEC'), 24),
      source: sanitizeText(String(entry.source || 'brain'), 32),
      action: sanitizeText(String(entry.action || 'WORK_FOCUS'), 32),
      targetZone: sanitizeText(String(entry.targetZone || 'desk'), 32),
      projectArea: sanitizeText(String(entry.projectArea || 'codebase'), 32),
      targetRef: entry.targetRef ? sanitizeText(String(entry.targetRef), 96) : null,
      meaningKo: sanitizeText(String(entry.meaningKo || entry.thought || ''), 140),
      modelId: entry.modelId ? sanitizeText(String(entry.modelId), 48) : null,
      isPrivate: entry.isPrivate !== false,
    };
    store.activityLog = [record, ...store.activityLog.filter((a) => a.id !== record.id)];
    if (store.activityLog.length > 80) store.activityLog.length = 80;
    broadcastSse(store, 'activity_log', record);
    return record;
  }

  function mergeIntegrations(loaded, repoOverride = githubRepo, siteOverride = cloudflareProbeUrl) {
    const base = createDefaultIntegrations(repoOverride, siteOverride);
    if (loaded && typeof loaded === 'object') {
      for (const key of Object.keys(base)) {
        if (loaded[key] && typeof loaded[key] === 'object') {
          base[key] = { ...base[key], ...loaded[key], id: key };
        }
      }
    }
    return base;
  }

  function mergeUniqueByKey(primaryList, secondaryList, keyFn, limit, { fromEnd = false } = {}) {
    const map = new Map();
    for (const item of Array.isArray(secondaryList) ? secondaryList : []) {
      const k = keyFn(item);
      if (k) map.set(k, item);
    }
    for (const item of Array.isArray(primaryList) ? primaryList : []) {
      const k = keyFn(item);
      if (k) map.set(k, item);
    }
    const merged = [...map.values()];
    if (fromEnd) return merged.slice(-limit);
    // Newest first, so that a full list drops the oldest line and not the one that is being saved.
    const timeOf = (item) => String(item.timestampIso || item.createdAtIso || '');
    return merged.sort((a, b) => timeOf(b).localeCompare(timeOf(a))).slice(0, limit);
  }

  function mergeApprovalsPreferSettled(localList, remoteList) {
    const rank = (a) => {
      if (!a) return 0;
      if (a.executionStatus === 'executed') return 4;
      if (a.status === 'approved' || a.status === 'rejected') return 3;
      if (a.executionStatus === 'executing') return 2;
      if (a.executionStatus === 'failed') return 1.5;
      return 1;
    };
    const map = new Map();
    for (const item of Array.isArray(remoteList) ? remoteList : []) {
      if (item?.id) map.set(String(item.id), item);
    }
    for (const item of Array.isArray(localList) ? localList : []) {
      if (!item?.id) continue;
      const id = String(item.id);
      const prev = map.get(id);
      if (!prev || rank(item) >= rank(prev)) {
        map.set(id, item);
      }
    }
    return dropRepeatedRequests([...map.values()])
      .sort((a, b) => String(b?.createdAtIso || '').localeCompare(String(a?.createdAtIso || '')))
      .slice(0, 40);
  }

  /** Which outside item a request is about. Requests made by the worker used to carry `pr:N` without the repository. */
  function requestKeyOf(approval) {
    const old = /^pr:(\d+)$/.exec(String(approval?.externalKey || ''));
    return old && approval.meta?.repo ? `gh-pr:${approval.meta.repo}#${old[1]}` : approval?.externalKey || null;
  }

  /**
   * The same request gets the same id on every instance, so only one of two decisions made at once can win its claim.
   * An id that was already used for an earlier round (closed, or settled and no longer listed) is passed over.
   */
  async function requestIdFor(tenantId, candidate, priors) {
    if (!candidate.externalKey) return `apr_${crypto.randomUUID().slice(0, 10)}`;
    const used = new Set(priors.map((a) => a.id));
    for (let round = 0; ; round += 1) {
      const text = JSON.stringify([tenantId, candidate.externalKey, candidate.meta?.headSha || '', round]);
      const id = `apr_${crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
      if (used.has(id)) continue;
      if (!db || typeof db.prepare !== 'function') return id;
      const settled = await db.prepare("SELECT status FROM office_platform_approval_claims WHERE approval_id = ? AND status = 'executed'").get(id);
      if (!settled) return id;
    }
  }

  /** Two instances can ask for the same PR commit at once: a settled request wins, then the oldest one. */
  function dropRepeatedRequests(approvals) {
    // A request closed by a sync says nothing about its commit: the PR may come back to it.
    // A tester's report has no commit: it is asked about once.
    const keyOf = (a) => {
      if (!a.externalKey || a.closedBySync || !(a.meta?.headSha || a.actionType === 'cbt_approve')) return null;
      return `${requestKeyOf(a)}@${a.meta?.headSha || ''}`;
    };
    const kept = new Map();
    const isBetter = (a, b) => {
      if ((a.status === 'pending') !== (b.status === 'pending')) return b.status === 'pending';
      return `${a.createdAtIso}|${a.id}` < `${b.createdAtIso}|${b.id}`;
    };
    for (const a of approvals) {
      const key = keyOf(a);
      if (key && (!kept.has(key) || isBetter(a, kept.get(key)))) kept.set(key, a);
    }
    return approvals.filter((a) => {
      const key = keyOf(a);
      return !key || a.status !== 'pending' || kept.get(key) === a;
    });
  }

  function mergeAinTalkMessages(localList, remoteList) {
    const keyOf = (m) => {
      if (!m) return '';
      if (m.workerJobId && m.workerPhase) return `wj:${m.workerJobId}:${m.workerPhase}`;
      return `m:${m.roomId || ''}:${m.senderId || ''}:${m.createdAtMs || ''}:${String(m.bodyKo || '').slice(0, 80)}`;
    };
    const merged = mergeUniqueByKey(localList, remoteList, keyOf, 80, { fromEnd: true });
    merged.sort((a, b) => Number(a?.createdAtMs || 0) - Number(b?.createdAtMs || 0));
    return merged.slice(-80);
  }

  async function getTenantStore(tenantId, { fresh = false } = {}) {
    const previousStore = tenants.get(tenantId);
    if (previousStore && (!fresh || !db || typeof db.prepare !== 'function')) return previousStore;

    const packRec = await getStoredPackRecord(tenantId);
    const tenantRepo =
      packRec?.pack?.tenant?.githubRepo || (tenantId === 'invtry-hq' ? githubRepo : `${tenantId}/workspace`);
    const tenantSite =
      packRec?.pack?.tenant?.probeUrl ||
      (tenantId === 'invtry-hq' ? cloudflareProbeUrl : `https://${tenantId}.example/`);

    const existingSubscribers = previousStore?.subscribers;
    const store = createEmptyStore(tenantRepo, tenantSite);
    store.tenantId = tenantId;
    store._dbUpdatedAt = null;
    if (existingSubscribers instanceof Set) {
      store.subscribers = existingSubscribers;
    }
    if (db && typeof db.prepare === 'function') {
      try {
        await ensureDbSchema();
        const row = await db
          .prepare('SELECT state_json, updated_at FROM office_platform_tenants WHERE tenant_id = ?')
          .get(tenantId);
        if (row?.state_json) {
          const loaded = JSON.parse(String(row.state_json));
          store._dbUpdatedAt = row.updated_at ? String(row.updated_at) : null;
          store.events = Array.isArray(loaded.events) ? loaded.events.slice(0, 60) : [];
          store.approvals = Array.isArray(loaded.approvals) ? loaded.approvals.slice(0, 40) : [];
          store.audit = Array.isArray(loaded.audit) ? loaded.audit.slice(0, 120) : [];
          store.ainTalkMessages = Array.isArray(loaded.ainTalkMessages) ? loaded.ainTalkMessages.slice(-80) : [];
          store.activityLog = Array.isArray(loaded.activityLog) ? loaded.activityLog.slice(0, 80) : [];
          if (loaded.roomControls) store.roomControls = loaded.roomControls;
          if (loaded.agentBrains && typeof loaded.agentBrains === 'object') {
            brainRegistry.hydrateProfiles(tenantId, loaded.agentBrains);
          }
          store.integrations = mergeIntegrations(loaded.integrations, tenantRepo, tenantSite);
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
              ...buildCommandPayload(payload),
              status: String(r.status),
              createdAtIso: String(r.created_at),
              ackedAtIso: r.acked_at ? String(r.acked_at) : null,
              ackResult: r.ack_result ? String(r.ack_result) : null,
            };
          });
        }
      } catch (err) {
        // Reload-error safety: NEVER wipe cached tenant state with an empty store on transient DB/JSON failure
        if (fresh) {
          const reloadErr = new Error(
            `Tenant state reload failed for ${tenantId}: ${err instanceof Error ? err.message : String(err)}`
          );
          reloadErr.code = 'TENANT_STATE_RELOAD_FAILED';
          throw reloadErr;
        }
        if (previousStore) return previousStore;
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
          store.ainTalkMessages = Array.isArray(loaded.ainTalkMessages) ? loaded.ainTalkMessages.slice(-80) : [];
          store.activityLog = Array.isArray(loaded.activityLog) ? loaded.activityLog.slice(0, 80) : [];
          if (loaded.roomControls) store.roomControls = loaded.roomControls;
          if (loaded.agentBrains && typeof loaded.agentBrains === 'object') {
            brainRegistry.hydrateProfiles(tenantId, loaded.agentBrains);
          }
          store.integrations = mergeIntegrations(loaded.integrations, tenantRepo, tenantSite);
        } catch {
          // ignore corrupt disk cache
        }
      }
    }
    tenants.set(tenantId, store);
    return store;
  }

  /** Resolves to false when the state or the command could not be saved. A decision throws instead. */
  async function persistTenant(tenantId, store, changedCommand = null, { decision = false } = {}) {
    const buildStateObj = (src) => ({
      events: (src.events || []).slice(0, 60),
      approvals: (src.approvals || []).slice(0, 40),
      commands: (src.commands || []).slice(0, 40),
      audit: (src.audit || []).slice(0, 120),
      ainTalkMessages: (src.ainTalkMessages || []).slice(-80),
      activityLog: (src.activityLog || []).slice(0, 80),
      roomControls: src.roomControls,
      agentBrains: brainRegistry.getProfiles(tenantId),
      integrations: src.integrations,
    });

    if (db && typeof db.prepare === 'function') {
      try {
        await ensureDbSchema();
        // H5: Optimistic compare-and-swap with concurrent state merge so multi-instance Cloud Run never overwrites replies/approvals
        let persisted = false;
        for (let attempt = 0; attempt < 6 && !persisted; attempt += 1) {
          // Inside a decision's transaction a wait would only hold the lock longer.
          if (attempt > 1 && !decision) await new Promise((resolve) => setTimeout(resolve, 10 * attempt + Math.random() * 20));
          const stamp = `${new Date().toISOString()}#${crypto.randomUUID().slice(0, 6)}`;
          const existing = await db
            .prepare('SELECT state_json, updated_at FROM office_platform_tenants WHERE tenant_id = ?')
            .get(tenantId);
          if (existing) {
            const remoteUpdatedAt = String(existing.updated_at || '');
            if (remoteUpdatedAt && remoteUpdatedAt !== store._dbUpdatedAt && existing.state_json) {
              try {
                const remote = JSON.parse(String(existing.state_json));
                store.events = mergeUniqueByKey(store.events, remote.events, (e) => e?.id, 60);
                store.approvals = mergeApprovalsPreferSettled(store.approvals, remote.approvals);
                store.audit = mergeUniqueByKey(store.audit, remote.audit, (a) => a?.id, 120);
                store.ainTalkMessages = mergeAinTalkMessages(store.ainTalkMessages, remote.ainTalkMessages);
                store.activityLog = mergeUniqueByKey(store.activityLog, remote.activityLog, (a) => a?.id, 80);
              } catch (err) {
                if (decision) throw err;
                // Keep local state if remote JSON is malformed
              }
            }
            const statePayload = JSON.stringify(buildStateObj(store));
            const res = await db
              .prepare(
                'UPDATE office_platform_tenants SET state_json = ?, updated_at = ? WHERE tenant_id = ? AND updated_at = ?'
              )
              .run(statePayload, stamp, tenantId, remoteUpdatedAt);
            if (Number(res?.changes || 0) === 1) {
              store._dbUpdatedAt = stamp;
              persisted = true;
            }
          } else {
            if (decision) throw new Error('APPROVAL_TENANT_MISSING');
            const statePayload = JSON.stringify(buildStateObj(store));
            try {
              await db
                .prepare('INSERT INTO office_platform_tenants (tenant_id, state_json, updated_at) VALUES (?, ?, ?)')
                .run(tenantId, statePayload, stamp);
              store._dbUpdatedAt = stamp;
              persisted = true;
            } catch {
              // Concurrent first insert -> loop will merge on retry
            }
          }
        }
        if (!persisted) {
          if (decision) throw new Error('APPROVAL_STATE_CONFLICT');
          // Writing anyway would put this copy over a decision saved by another instance. The next save merges it.
          console.warn(`[office-platform] ${tenantId}: state not saved after repeated conflicts`);
          return false;
        }

        if (changedCommand) {
          const existingCmd = await db
            .prepare('SELECT id FROM office_platform_commands WHERE id = ?')
            .get(changedCommand.id);
          const payloadJson = JSON.stringify(buildCommandPayload(changedCommand));
          if (existingCmd) {
            if (decision) throw new Error('APPROVAL_COMMAND_CONFLICT');
            await db
              .prepare(
                // Progress columns belong to saveCommandProgress: this copy may be older than a worker's result.
                'UPDATE office_platform_commands SET payload_json = ? WHERE id = ?'
              )
              .run(payloadJson, changedCommand.id);
          } else {
            const inserted = await db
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
            if (decision && Number(inserted?.changes) !== 1) throw new Error('APPROVAL_COMMAND_NOT_SAVED');
          }
        }
        return true;
      } catch (err) {
        if (decision) throw err;
        console.warn(`[office-platform] ${tenantId}: save failed: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    }

    if (dataDir) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        const file = path.join(dataDir, `tenant-${tenantId}.json`);
        fs.writeFileSync(file, JSON.stringify(buildStateObj(store)));
      } catch (err) {
        if (decision) throw err;
        console.warn(`[office-platform] ${tenantId}: save failed: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    }
    return true;
  }

  /**
   * Saves what a worker or agent reported on a command. A finished command stays as it was reported first.
   * 'saved', 'finished' (someone else already reported the end), 'no-row' (no database, or not saved there) or 'failed'.
   */
  async function saveCommandProgress(cmd) {
    if (!db || typeof db.prepare !== 'function') return 'no-row';
    try {
      await ensureDbSchema();
      const res = await db
        .prepare(
          `UPDATE office_platform_commands SET status = ?, acked_at = ?, ack_result = ?
           WHERE id = ? AND status NOT IN ('completed', 'failed')`
        )
        .run(cmd.status, cmd.ackedAtIso, cmd.ackResult, cmd.id);
      if (Number(res?.changes || 0) === 1) return 'saved';
      return (await db.prepare('SELECT id FROM office_platform_commands WHERE id = ?').get(cmd.id)) ? 'finished' : 'no-row';
    } catch {
      return 'failed';
    }
  }

  /** Open streams whose reader may see private rooms; the others get the view-only form of an item. */
  const privateStreams = new WeakSet();

  /** What a view-only reader gets of a live update; null sends nothing. */
  function toViewerPayload(eventName, payload) {
    if (eventName === 'integration_update') return toViewerIntegration(payload);
    if (eventName === 'ain_talk_message') return isPrivateTalkMessage(payload) ? null : payload;
    if (eventName === 'worker_status') return toViewerWorkerStatus(payload);
    // Ids and states only.
    if (eventName === 'worker_job_update') return payload;
    return toViewerItem(payload);
  }

  /** The same store, but what is sent to open pages waits for `send()`: a page never shows a line that was not saved. */
  function holdBroadcasts(shared) {
    const held = [];
    const store = new Proxy(shared, { get: (target, key) => (key === 'heldBroadcasts' ? held : Reflect.get(target, key)) });
    return { store, send: () => held.splice(0).forEach(([name, payload]) => broadcastSse(shared, name, payload)) };
  }

  /** After a failed save the cached copy holds lines that were never saved: read the saved state again. */
  async function forgetUnsaved(tenantId) {
    if (db && typeof db.prepare === 'function') await getTenantStore(tenantId, { fresh: true }).catch(() => null);
  }

  function broadcastSse(store, eventName, payload) {
    if (store.heldBroadcasts) {
      store.heldBroadcasts.push([eventName, payload]);
      return;
    }
    const viewerPayload = toViewerPayload(eventName, payload);
    // Same event to the Durable Object room (all instances, all tabs) when realtime is configured.
    if (store.tenantId) void officeRealtime.publish(store.tenantId, eventName, payload, viewerPayload);
    const frameOf = (item) => `event: ${eventName}\ndata: ${JSON.stringify(item)}\n\n`;
    const frame = frameOf(payload);
    const viewerFrame = viewerPayload === null ? null : frameOf(viewerPayload);
    for (const res of store.subscribers) {
      const own = privateStreams.has(res) ? frame : viewerFrame;
      if (own === null) continue;
      try {
        res.write(own);
      } catch {
        store.subscribers.delete(res);
      }
    }
  }

  /** `isPrivate`: only an explicit false lets a view-only reader see the line. */
  function appendAudit(store, actor, action, detail, isPrivate, id = `aud_${crypto.randomUUID().slice(0, 10)}`) {
    const entry = {
      id,
      timestampIso: new Date().toISOString(),
      actor: sanitizeText(actor, 64),
      action: sanitizeText(action, 48),
      detail: sanitizeText(detail, 240),
      isPrivate: isPrivate !== false,
    };
    store.audit = [entry, ...store.audit.filter((a) => a.id !== id)];
    if (store.audit.length > 120) store.audit.length = 120;
    return entry;
  }

  function updateIntegration(store, patch, notify = true) {
    if (!patch || !patch.id) return;
    const prev = store.integrations[patch.id] || {
      id: patch.id,
      labelKo: patch.id,
      status: 'idle',
      connection: 'unknown',
      connectionCheckedAtIso: null,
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
    if (notify) broadcastSse(store, 'integration_update', next);
  }

  router.use(
    express.json({
      limit: '256kb',
      verify: (req, _res, buf) => {
        // The exact bytes: a signature covers them, not a decoded copy.
        req.rawBody = buf;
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

  async function checkWriteAccess(req, tenantId) {
    if (await isVerifiedOperator(req)) {
      return { ok: true };
    }

    const packRec = await getStoredPackRecord(tenantId);
    const tenantKey = tenantTokens[tenantId] || '';
    const storedApiKeyHash = packRec?.apiKeyHash || '';
    const hasWriteGuard = Boolean(apiKey || hmacSecret || tenantKey || storedApiKeyHash);

    // CISA Fail-Closed invariant: never leave production write endpoints unauthenticated!
    if (failClosedInProduction && !hasWriteGuard) {
      return {
        ok: false,
        status: 503,
        body: {
          ok: false,
          code: 'OFFICE_PLATFORM_KEYS_NOT_CONFIGURED',
          error: 'Production write bridge is fail-closed until OFFICE_PLATFORM_API_KEY/HMAC_SECRET is configured.',
        },
      };
    }

    const providedKey = String(req.headers['x-office-api-key'] || '').trim();
    let matchedStoredTenant = false;
    if (tenantKey || storedApiKeyHash) {
      const matchEnvTenant = tenantKey ? constantTimeEquals(providedKey, tenantKey) : false;
      matchedStoredTenant = storedApiKeyHash ? constantTimeMatchesHash(providedKey, storedApiKeyHash) : false;
      const matchGlobal = apiKey ? constantTimeEquals(providedKey, apiKey) : false;
      if (!matchEnvTenant && !matchedStoredTenant && !matchGlobal) {
        return { ok: false, status: 401, body: { ok: false, error: 'Unauthorized: invalid tenant x-office-api-key' } };
      }
    } else if (apiKey && !constantTimeEquals(providedKey, apiKey)) {
      return { ok: false, status: 401, body: { ok: false, error: 'Unauthorized: invalid x-office-api-key' } };
    }

    if (hmacSecret) {
      const sig = req.headers['x-office-signature'];
      if (!matchedStoredTenant || (typeof sig === 'string' && sig.trim().length > 0)) {
        if (!verifyHmacSignature(req.rawBody || '', sig, hmacSecret)) {
          return { ok: false, status: 401, body: { ok: false, error: 'Unauthorized: invalid HMAC-SHA256 x-office-signature' } };
        }
      }
    }

    return { ok: true };
  }

  async function authorizeWrite(req, res, tenantId) {
    const verdict = await checkWriteAccess(req, tenantId);
    if (!verdict.ok) {
      res.status(verdict.status).json(verdict.body);
      return false;
    }
    return true;
  }

  /** Never true on a hosted server, with any key set, or when the stored keys could not be read. */
  async function isLocalOfficeWithoutKeys(tenantId) {
    if (failClosedInProduction || isProductionRuntime(env)) return false;
    if (apiKey || hmacSecret || readToken || Object.keys(tenantTokens).length > 0) return false;
    if (!db || typeof db.prepare !== 'function') return !(await getStoredPackRecord(tenantId))?.apiKeyHash;
    try {
      await ensureDbSchema();
      const row = await db.prepare('SELECT api_key_hash FROM office_platform_packs WHERE tenant_id = ?').get(tenantId);
      return !row?.api_key_hash;
    } catch {
      return false;
    }
  }

  /**
   * Deciding is the operator's own act. A key lets a tool ask for a decision, so it must not also give one.
   * A local office has no sign-in or no keys at all; there the write check that ran before stays the only one.
   */
  async function authorizeDecision(req, res, tenantId) {
    if (!resolveOperatorSession || (await isVerifiedOperator(req))) return true;
    if (await isLocalOfficeWithoutKeys(tenantId)) return true;
    res.status(403).json({
      ok: false,
      code: 'OPERATOR_SIGN_IN_REQUIRED',
      error: '결재는 로그인한 운영자만 결정할 수 있어요.',
      errorEn: 'Only a signed-in operator can decide on approvals.',
    });
    return false;
  }

  // Never made from the read token itself: everybody with our own office's link knows that one.
  const tenantLinkKey =
    deriveOfficeStreamTicketKey([env.OAUTH_STATE_SECRET, hmacSecret, apiKey].map((v) => v && `tenant-link:${v}`)) || crypto.randomBytes(32);

  /** A view-only link opens one office. Our own office keeps the links that are already shared. */
  function readTokenFor(tenantId) {
    if (!readToken || tenantId === 'invtry-hq') return readToken;
    return crypto.createHmac('sha256', tenantLinkKey).update(`office-read-token.tenant.${tenantId}`).digest('hex');
  }

  async function authorizeRead(req, res, tenantId) {
    const packRec = await getStoredPackRecord(tenantId);
    const tenantKey = tenantTokens[tenantId] || '';
    const storedReadHash = packRec?.readTokenHash || '';
    const storedApiKeyHash = packRec?.apiKeyHash || '';
    if (!readToken && !tenantKey && !storedReadHash) {
      return true;
    }
    if (await isVerifiedOperator(req)) {
      return true;
    }
    const provided = String(
      req.headers['x-office-read-token'] ||
        req.headers['x-office-api-key'] ||
        ''
    ).trim();

    if (tenantKey || storedReadHash) {
      // Strictly tenant-isolated: another tenant's token MUST fail!
      if (tenantKey && constantTimeEquals(provided, tenantKey)) return true;
      if (storedReadHash && constantTimeMatchesHash(provided, storedReadHash)) return true;
      if (readToken && constantTimeEquals(provided, readTokenFor(tenantId))) return true;
      if (storedApiKeyHash && constantTimeMatchesHash(provided, storedApiKeyHash)) return true;
      if (apiKey && constantTimeEquals(provided, apiKey)) return true;
      res.status(401).json({ ok: false, error: 'Unauthorized: tenant read token required' });
      return false;
    }

    if (
      constantTimeEquals(provided, readTokenFor(tenantId)) ||
      (apiKey && constantTimeEquals(provided, apiKey))
    ) {
      return true;
    }
    res.status(401).json({ ok: false, error: 'Unauthorized: valid x-office-read-token required' });
    return false;
  }

  async function isVerifiedPrivateReader(req, tenantId) {
    if (await isVerifiedOperator(req)) return true;
    const provided = String(
      req.headers['x-office-read-token'] ||
        req.headers['x-office-api-key'] ||
        ''
    ).trim();
    if (!provided) return false;
    // Read tokens are view-only (the share link carries one), whether derived, set by the operator
    // or issued per tenant: they never open private rooms. Only write-capable keys below do.
    if (readToken && constantTimeEquals(provided, readToken)) return false;
    const packRec = await getStoredPackRecord(tenantId);
    const tenantKey = tenantTokens[tenantId] || '';
    const storedApiKeyHash = packRec?.apiKeyHash || '';
    if (tenantKey && constantTimeEquals(provided, tenantKey)) return true;
    if (storedApiKeyHash && constantTimeMatchesHash(provided, storedApiKeyHash)) return true;
    if (apiKey && constantTimeEquals(provided, apiKey)) return true;
    return false;
  }

  /** May this reader get items that come from private rooms? Always yes on a local office without a read lock. */
  async function canSeePrivateItems(req, tenantId) {
    if (await isVerifiedPrivateReader(req, tenantId)) return true;
    // A key that was sent is judged as that key, also there: a view-only one stays view-only.
    const sentKey = req.headers['x-office-read-token'] || req.headers['x-office-api-key'];
    return !failClosedInProduction && !readToken && !sentKey;
  }

  function itemsFor(list, seesPrivate) {
    const items = Array.isArray(list) ? list : [];
    return seesPrivate ? items : items.map(toViewerItem).filter((item) => item !== null);
  }

  function integrationsFor(store, seesPrivate) {
    if (seesPrivate) return store.integrations;
    return Object.fromEntries(Object.entries(store.integrations).map(([id, card]) => [id, toViewerIntegration(card)]));
  }

  /**
   * What an answer or a page may be built from. An AI answer that lands in a public place
   * gets the same view-only form a view-only reader gets, so nothing private can be repeated in it.
   */
  async function readableContext(tenantId, store, seesPrivate, { forceRefresh = false } = {}) {
    const integrations = integrationsFor(store, seesPrivate);
    return {
      integrations,
      recentEvents: itemsFor(store.events, seesPrivate).slice(0, 5),
      recentActivity: itemsFor(store.activityLog, seesPrivate),
      projectSnapshot: await projectTelemetryFor(tenantId).collectSnapshot({
        integrations,
        approvals: itemsFor(store.approvals, seesPrivate),
        commands: itemsFor(store.commands, seesPrivate),
        countsOnly: !seesPrivate,
        forceRefresh,
      }),
    };
  }

  /** Our own GitHub token reads only our own configured repository; anything else is read as public data. */
  function mayUseServerGithubToken(tenantId, repo, packRec) {
    return tenantId === 'invtry-hq' && [githubRepo, packRec?.pack?.tenant?.githubRepo].includes(repo);
  }

  function authorizeWorker(req, res, tenantId) {
    if (!workerCoordinator.isTenantAllowedForWorker(tenantId)) {
      res.status(403).json({
        ok: false,
        code: 'WORKER_TENANT_NOT_ALLOWED',
        error: '이 테넌트는 구독 OAuth 워커 브리지 대상이 아닙니다.',
      });
      return false;
    }
    if (!workerToken || (failClosedInProduction && workerToken.length < 16)) {
      res.status(503).json({
        ok: false,
        code: 'DEV_HQ_WORKER_TOKEN_NOT_CONFIGURED',
        error: 'DEV_HQ_WORKER_TOKEN이 설정되지 않아 구독 OAuth 워커 연결이 차단되었습니다.',
      });
      return false;
    }
    const authHeader = String(req.headers.authorization || '').trim();
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const provided = String(req.headers['x-dev-hq-worker-token'] || bearer || '').trim();
    if (!constantTimeTokenMatch(provided, workerToken)) {
      res.status(401).json({
        ok: false,
        code: 'WORKER_UNAUTHORIZED',
        error: 'Unauthorized: valid x-dev-hq-worker-token required',
      });
      return false;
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

  async function ingestOfficeEvent(tenantId, body, integrationPatch = null) {
    const { store, send } = holdBroadcasts(await getTenantStore(tenantId));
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
      // The reporter may have read a private order, and nothing links its words to one.
      isPrivate: true,
      showMotion: true,
    };

    if (typeof ev.curtainsClosed === 'boolean') store.roomControls.curtainsClosed = ev.curtainsClosed;
    if (ev.lightsMode) store.roomControls.lightsMode = ev.lightsMode;

    store.events.unshift(ev);
    if (store.events.length > 60) store.events.length = 60;

    let approval = null;
    if (action === 'APPROVAL_REQUEST' || body.requiresApproval === true) {
      const cb = typeof body.callbackUrl === 'string' ? body.callbackUrl.trim() : '';
      const actionType = ['github_merge', 'github_workflow', 'cbt_approve', 'standard'].includes(
        String(body.actionType || '').toLowerCase()
      )
        ? String(body.actionType).toLowerCase()
        : 'standard';
      const externalKey = typeof body.externalKey === 'string' ? sanitizeText(body.externalKey, 96) : null;
      const meta = body.meta && typeof body.meta === 'object' ? body.meta : null;
      approval = {
        id: `apr_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId,
        sourceApp,
        actionType,
        externalKey,
        meta,
        title,
        summary,
        externalUrl,
        callbackUrl: cb && isSafeOutboundCallbackUrl(cb) ? cb : null,
        status: 'pending',
        executionStatus: null,
        executionResult: null,
        createdAtIso: ev.createdAtIso,
        decidedAtIso: null,
        decisionNote: null,
        isPrivate: true,
      };
      store.approvals.unshift(approval);
      if (store.approvals.length > 40) store.approvals.length = 40;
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

    appendAudit(store, `${sourceApp}:${agentId}`, action, title, true);
    if (!(await persistTenant(tenantId, store))) {
      store.events = store.events.filter((e) => e !== ev);
      store.approvals = store.approvals.filter((a) => a !== approval);
      await forgetUnsaved(tenantId);
      return { error: 'EVENT_NOT_SAVED', status: 503 };
    }
    if (approval) broadcastSse(store, 'approval_update', approval);
    broadcastSse(store, 'office_event', ev);
    send();
    return { ev, approval };
  }

  async function queueCommand(tenantId, store, { agentId, kind, note, approvalId = null, externalUrl = null, isPrivate }) {
    const cmd = {
      id: `cmd_${crypto.randomUUID().slice(0, 10)}`,
      tenantId,
      agentId,
      kind,
      note,
      approvalId,
      externalUrl,
      aiBrief: null,
      briefMode: null,
      briefedAtIso: null,
      status: 'pending',
      createdAtIso: new Date().toISOString(),
      ackedAtIso: null,
      ackResult: null,
      isPrivate,
    };
    store.commands.unshift(cmd);
    if (store.commands.length > 40) store.commands.length = 40;
    const pendingCount = store.commands.filter((c) => c.status === 'pending').length;
    updateIntegration(store, {
      id: 'antigravity',
      status: 'unknown',
      connection: 'unknown',
      connectionCheckedAtIso: null,
      waitingCount: pendingCount,
      waitingTruncated: false,
      waitingLabel: pendingCount > 0 ? `Pull 명령 ${pendingCount}건 대기` : null,
      summary: `연결은 확인 전 · Pull 명령 ${pendingCount}건 대기${isPrivate ? '' : `: ${note.slice(0, 48)}`}`,
      metric: `명령 큐 ${pendingCount}건`,
    }, !approvalId);
    // Decisions publish only after the approval, command and claim commit together.
    if (approvalId) return cmd;
    if (!(await persistTenant(tenantId, store, cmd))) {
      store.commands = store.commands.filter((c) => c.id !== cmd.id);
      return null;
    }
    broadcastSse(store, 'command_update', cmd);
    return cmd;
  }

  async function ackQueuedCommand(tenantId, commandId, body = {}) {
    const shared = await getTenantStore(tenantId);
    const { store, send } = holdBroadcasts(shared);
    const cmd = store.commands.find((c) => c.id === commandId);
    if (!cmd) return { error: 'Command not found', statusCode: 404 };

    if (cmd.status === 'completed' || cmd.status === 'failed') return { command: cmd, event: null };
    const nextStatus = ['running', 'completed', 'failed'].includes(String(body.status || '').toLowerCase())
      ? String(body.status).toLowerCase()
      : 'completed';
    const progress = {
      status: nextStatus,
      ackedAtIso: new Date().toISOString(),
      ackResult: sanitizeText(body.summary || body.result || `명령 ${nextStatus}`, 220),
    };
    const saved = await saveCommandProgress({ ...cmd, ...progress });
    if (saved === 'failed') return { error: 'COMMAND_PROGRESS_NOT_SAVED', statusCode: 503 };
    if (saved === 'finished') {
      // Another worker reported the end first: answer with that result and leave it as it is.
      const latest = await getTenantStore(tenantId, { fresh: true });
      return { command: latest.commands.find((c) => c.id === commandId) || cmd, event: null };
    }
    Object.assign(cmd, progress);

    const agentId = sanitizeText(body.agentId || cmd.agentId, 64);
    const externalUrl =
      typeof body.externalUrl === 'string' && /^https?:\/\//i.test(body.externalUrl.trim())
        ? body.externalUrl.trim().slice(0, 320)
        : cmd.externalUrl;
    const explicitProps = sanitizeDeskProps(body.deskProps);
    const isPrivate = isPrivateOfficeItem(cmd);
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
      isPrivate,
    };

    store.events.unshift(ev);
    if (store.events.length > 60) store.events.length = 60;
    const pendingCount = store.commands.filter((c) => c.status === 'pending').length;
    updateIntegration(store, {
      id: 'antigravity',
      status: nextStatus === 'failed' ? 'warn' : 'ok',
      connection: 'ok',
      connectionCheckedAtIso: cmd.ackedAtIso,
      waitingCount: pendingCount,
      waitingTruncated: false,
      waitingLabel: pendingCount > 0 ? `Pull 명령 ${pendingCount}건 대기` : null,
      summary: isPrivate ? `비공개 명령 ${nextStatus}` : cmd.ackResult,
      metric: `명령 큐 ${pendingCount}건`,
      externalUrl: isPrivate ? null : externalUrl,
    });
    appendAudit(store, `ai-runtime:${agentId}`, `COMMAND_${nextStatus.toUpperCase()}`, `${cmd.id}: ${cmd.ackResult}`, isPrivate);
    // With a database the progress itself is saved above; this saves its event and board line.
    const recordSaved = await persistTenant(tenantId, store, saved === 'saved' ? null : cmd);
    if (!recordSaved) {
      store.events = store.events.filter((e) => e !== ev);
      await forgetUnsaved(tenantId);
      if (saved !== 'saved') return { error: 'COMMAND_PROGRESS_NOT_SAVED', statusCode: 503 };
    }
    if (recordSaved) {
      broadcastSse(store, 'office_event', ev);
      send();
    }
    broadcastSse(shared, 'command_update', cmd);
    return { command: cmd, event: recordSaved ? ev : null, recordSaved };
  }

  async function dispatchCommandToWorker(tenantId, store, cmd, { isOperator = false } = {}) {
    const workerAllowed = workerCoordinator.isTenantAllowedForWorker(tenantId);
    const profiles = brainRegistry.getProfiles(tenantId);
    const assignedEngine = profiles[cmd.agentId]?.modelId || null;
    const workerStatus = workerAllowed ? await workerCoordinator.getWorkerStatus(tenantId) : { online: false };
    const plan = planCommandDispatch({
      agentId: cmd.agentId,
      note: cmd.note,
      workerAllowed,
      isOperator,
      assignedEngine,
      isOAuthEngine: isSubscriptionOAuthModel(assignedEngine),
      workerOnline: Boolean(workerStatus.online),
      workerHostLabel: workerStatus.hostLabel || null,
    });
    cmd.dispatchMode = plan.mode;
    cmd.dispatchReason = plan.reason;
    cmd.dispatchReasonKo = plan.reasonKo;
    cmd.assignedEngine = assignedEngine;
    cmd.workerOnlineAtDispatch = Boolean(workerStatus.online);
    cmd.workerHostLabel = workerStatus.hostLabel || null;
    cmd.roomId = plan.roomId;

    if (plan.mode === 'oauth-worker') {
      const job = await workerCoordinator.createJob({
        tenantId,
        kind: plan.jobKind,
        roomId: plan.roomId,
        agentId: cmd.agentId,
        assignedEngine,
        promptText: plan.promptText,
        payload: {
          commandId: cmd.id,
          source: 'office-command',
          autoMergeRequested: false,
          trigger: 'office-command',
          publicInputsOnly: !isPrivateOfficeItem(cmd),
          profiles,
          roomHistory: [],
        },
      });
      cmd.workerJobId = job.id;
      cmd.workerJobKind = job.kind;
      broadcastSse(store, 'worker_job_update', { jobId: job.id, status: job.status, kind: job.kind, agentId: cmd.agentId });
      appendAudit(store, `oauth-worker:${cmd.agentId}`, 'COMMAND_DISPATCHED_TO_WORKER', `${cmd.id} -> ${job.id} (${assignedEngine})`, isPrivateOfficeItem(cmd));
    } else {
      appendAudit(store, `command:${cmd.agentId}`, 'COMMAND_LEFT_FOR_MCP_PULL', `${cmd.id}: ${plan.reason}`, isPrivateOfficeItem(cmd));
    }
    broadcastSse(store, 'command_update', cmd);
    await persistTenant(tenantId, store, cmd);
    return cmd;
  }

  async function syncCommandFromWorkerJob(tenantId, job, phase, { hostLabel = null } = {}) {
    const commandId = job?.payload?.commandId;
    if (!commandId) return null;
    const store = await getTenantStore(tenantId, { fresh: true });
    const cmd = store.commands.find((c) => c.id === commandId);
    if (!cmd || cmd.status === 'completed' || cmd.status === 'failed') return null;
    const packRec = await getStoredPackRecord(tenantId);
    const profile = brainRegistry.getProfiles(tenantId)[job.agentId];
    const agentName = profile?.nickname || resolveAgentMeta(packRec?.pack, job.agentId).name;
    const next = buildCommandAckFromJob(job, phase, { agentName, hostLabel });
    const progress = { status: next.status, ackResult: sanitizeText(next.ackResult, 220), ackedAtIso: new Date().toISOString() };
    const saved = await saveCommandProgress({ ...cmd, ...progress });
    if (saved === 'failed') throw new Error('COMMAND_PROGRESS_NOT_SAVED');
    if (saved === 'finished') return null;
    Object.assign(cmd, progress);
    const pendingCount = store.commands.filter((c) => c.status === 'pending').length;
    updateIntegration(store, {
      id: 'antigravity',
      status: next.status === 'failed' ? 'warn' : 'ok',
      connection: 'ok',
      connectionCheckedAtIso: cmd.ackedAtIso,
      waitingCount: pendingCount,
      waitingTruncated: false,
      waitingLabel: pendingCount > 0 ? `Pull 명령 ${pendingCount}건 대기` : null,
      summary: isPrivateOfficeItem(cmd) ? `비공개 명령 ${next.status}` : cmd.ackResult,
      metric: `명령 큐 ${pendingCount}건`,
      ...(isPrivateOfficeItem(cmd) ? { externalUrl: null } : {}),
    });
    if (!(await persistTenant(tenantId, store, saved === 'saved' ? null : cmd))) {
      if (saved !== 'saved') throw new Error('COMMAND_PROGRESS_NOT_SAVED');
      console.warn(`[office-platform] ${tenantId}: ${cmd.id} is ${cmd.status}, but its board line was not saved`);
    }
    broadcastSse(store, 'command_update', cmd);
    return cmd;
  }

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
      `${manifest.tenant.brandName} (${manifest.agents.length}명) 라이브 발행`,
      false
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
    const seesPrivate = await canSeePrivateItems(req, tenantId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tenantId,
      roomControls: store.roomControls,
      events: itemsFor(store.events, seesPrivate).slice(0, 25),
      approvals: itemsFor(store.approvals, seesPrivate),
      commands: itemsFor(store.commands, seesPrivate).slice(0, 20),
      integrations: integrationsFor(store, seesPrivate),
      activityLog: itemsFor(store.activityLog, seesPrivate).slice(0, 60),
      audit: itemsFor(store.audit, seesPrivate).slice(0, 30),
      connectedViewers: store.subscribers.size,
      // true when the Durable Object room is set up; the page then moves from SSE to the room.
      realtime: officeRealtime.isConfigured(),
    });
  });

  // 2b. Live Integrations Status Snapshot
  router.get('/tenants/:tenantId/integrations', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId);
    const seesPrivate = await canSeePrivateItems(req, tenantId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tenantId,
      integrations: integrationsFor(store, seesPrivate),
    });
  });

  // 3. Real-Time SSE Push Stream (<100ms browser sync, Tenant-Isolated)
  // Share link for the locked office. Only a signed-in chairman/admin gets it; the page shows a copy button.
  router.get('/tenants/:tenantId/read-link', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    res.set('Cache-Control', 'no-store');
    if (!(await isVerifiedOperator(req))) {
      res.status(403).json({ ok: false, error: 'CHAIRMAN_SESSION_REQUIRED' });
      return;
    }
    const origin = String(env.APP_PUBLIC_ORIGIN || 'https://ainvtry.com').replace(/\/+$/, '');
    const page = tenantId === 'invtry-hq' ? '/dev' : `/dev-slice/?tenant=${encodeURIComponent(tenantId)}`;
    if (!readToken) {
      res.json({ ok: true, locked: false, url: `${origin}${page}` });
      return;
    }
    const joiner = page.includes('?') ? '&' : '?';
    res.json({ ok: true, locked: true, url: `${origin}${page}${joiner}token=${encodeURIComponent(readTokenFor(tenantId))}` });
  });

  // The read token never goes in this URL: EventSource cannot send headers, so the page trades the token
  // (sent as a header) for a 60-second single-use ticket at /stream-ticket and opens /stream?ticket=….
  router.post('/tenants/:tenantId/stream-ticket', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, ticket: streamTickets.issue(tenantId, { seesPrivate: await canSeePrivateItems(req, tenantId) }), expiresInSeconds: 60 });
  });

  router.get('/tenants/:tenantId/stream', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    const ticket = typeof req.query?.ticket === 'string' ? req.query.ticket : '';
    let seesPrivate = false;
    if (ticket) {
      const verdict = streamTickets.redeem(ticket, tenantId);
      if (verdict !== 'OK' && verdict !== 'OK_PRIVATE') {
        res.status(401).json({ ok: false, error: verdict });
        return;
      }
      seesPrivate = verdict === 'OK_PRIVATE';
    } else {
      if (!(await authorizeRead(req, res, tenantId))) return;
      seesPrivate = await canSeePrivateItems(req, tenantId);
    }
    const store = await getTenantStore(tenantId);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(
      `event: connected\ndata: ${JSON.stringify({
        tenantId,
        pendingApprovals: itemsFor(store.approvals, seesPrivate).filter((a) => a.status === 'pending').length,
        pendingCommands: itemsFor(store.commands, seesPrivate).filter((c) => c.status === 'pending').length,
        roomControls: store.roomControls,
        integrations: integrationsFor(store, seesPrivate),
      })}\n\n`
    );

    if (seesPrivate) privateStreams.add(res);
    store.subscribers.add(res);
    // A page can stay open for days. When its sign-in or key no longer opens private rooms, the stream ends
    // and the page opens a new one with what it may read now. A key sent for a ticket is not on this request,
    // so such a stream ends after ten minutes and asks again.
    const signedIn = seesPrivate && (await canSeePrivateItems(req, tenantId));
    const openedAt = Date.now();
    const recheck = !seesPrivate ? null : setInterval(async () => {
      const keep = signedIn
        ? await canSeePrivateItems(req, tenantId).catch(() => true)
        : Date.now() - openedAt < 10 * 60 * 1000;
      if (keep) return;
      clearInterval(recheck);
      privateStreams.delete(res);
      store.subscribers.delete(res);
      res.end();
    }, privateRecheckMs);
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
      clearInterval(recheck);
      store.subscribers.delete(res);
    });
  });

  // 3b. Durable Object realtime ticket (same read check as /stream). When the realtime worker is not
  // configured this answers 200 { realtime: false } so the page stays on SSE without error noise.
  router.post('/tenants/:tenantId/ws-ticket', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    res.set('Cache-Control', 'no-store');
    const seesPrivate = await canSeePrivateItems(req, tenantId);
    const issued = await officeRealtime.issueTicket(tenantId, { seesPrivate }).catch(() => null);
    if (!issued) {
      res.json({ ok: true, realtime: false, reason: 'REALTIME_DISABLED', fallback: 'sse' });
      return;
    }
    res.status(201).json({ ok: true, realtime: true, ...issued });
  });

  // 4. Universal Inbound Webhook Ingest API
  router.post('/tenants/:tenantId/events', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const result = await ingestOfficeEvent(tenantId, req.body || {});
    if (result.error) {
      res.status(result.status || 400).json({ ok: false, error: result.error });
      return;
    }
    res.status(202).json({ ok: true, event: result.ev, approval: result.approval });
  });

  // 5. Bi-Directional Human -> AI Command & Approval Bus (SSRF-Safe Push + Pull Command Queue)
  router.post('/tenants/:tenantId/commands', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId, { fresh: true });
    return submitCommand(req, res, tenantId, store, req.body || {});
  });

  async function submitCommand(req, res, tenantId, store, body, execution = null) {
    const kind = String(body.kind || 'message').toLowerCase();
    const agentId = sanitizeText(body.agentId || 'exec-ceo', 64);
    const rawNote = body.note || body.message || '';
    if (typeof rawNote === 'string' && rawNote.length > 240) {
      res.status(400).json({ ok: false, error: '지시는 240자까지 보낼 수 있어요. / Commands can be up to 240 characters.' });
      return;
    }
    const note = sanitizeText(rawNote, 240);

    let updatedApproval = null;
    let queuedCommand = null;
    let callbackTarget = typeof body.callbackUrl === 'string' ? body.callbackUrl.trim() : '';

    if (kind === 'approve' || kind === 'reject') {
      if (!(await authorizeDecision(req, res, tenantId))) return;
      const approvalId = sanitizeText(body.approvalId || '', 64);
      const pending = store.approvals.find((a) => a.id === approvalId);
      if (!pending) {
        res.status(404).json({ ok: false, error: 'Approval item not found' });
        return;
      }
      // 한 결재는 한 번만 결정합니다. 두 번 누르거나 두 기기에서 동시에 눌러도 명령은 하나만 쌓입니다.
      const refuse = (error) =>
        res.status(409).json(
          execution
            ? { ok: false, code: 'EXECUTION_IN_PROGRESS', error: '동일 결재 항목이 이미 실행 중이거나 실행 완료되었습니다.', approval: pending }
            : { ok: false, error, approval: pending }
        );
      if (pending.status !== 'pending') {
        refuse('APPROVAL_ALREADY_DECIDED');
        return;
      }
      const owner = await acquireApprovalExecutionClaim(tenantId, approvalId, 'deciding', {
        closesUnknownExecution: kind === 'reject',
      });
      if (!owner) {
        refuse('APPROVAL_IN_PROGRESS');
        return;
      }
      // Keep the uncommitted decision out of polling, SSE and unrelated tenant saves.
      const item = {
        ...pending,
        status: kind === 'approve' ? 'approved' : 'rejected',
        decidedAtIso: new Date().toISOString(),
        decisionNote: note || execution?.summary || (kind === 'approve' ? '의장님 승인 완료' : '의장님 반려'),
        ...(execution ? { executionStatus: 'executed', executionResult: execution } : {}),
      };
      const draft = {
        ...store,
        approvals: store.approvals.map((a) => a === pending ? item : a),
        commands: [...store.commands],
        integrations: { ...store.integrations },
        audit: [...store.audit],
      };
      const isPrivate = isPrivateOfficeItem(item);
      try {
        queuedCommand = await queueCommand(tenantId, draft, {
          agentId: item.agentId,
          kind,
          note: `${item.title} — ${item.decisionNote}`,
          approvalId: item.id,
          externalUrl: item.externalUrl ?? null,
          isPrivate,
        });

        appendAudit(draft, 'human-owner', `APPROVAL_${item.status.toUpperCase()}`, `${item.title} (${item.id})`, isPrivate);
        const save = async () => {
          await persistTenant(tenantId, draft, queuedCommand, { decision: true });
          await finalizeApprovalExecutionClaim(approvalId, true, owner);
        };
        if (typeof db?.transaction === 'function') await db.transaction(save);
        else await save();
      } catch {
        // If even the release fails, the 'deciding' claim can be retaken after STALE_DECISION_CLAIM_MS.
        await finalizeApprovalExecutionClaim(approvalId, false, owner).catch(() => {});
        res.status(503).json({
          ok: false,
          code: 'APPROVAL_SAVE_FAILED',
          error: '결재를 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
          errorEn: 'Could not save the decision. Please try again later.',
        });
        return;
      }

      // Other requests may have changed the shared store while this one was saving: add to it, don't replace it.
      store._dbUpdatedAt = draft._dbUpdatedAt;
      store.events = mergeUniqueByKey(draft.events, store.events, (e) => e?.id, 60);
      store.approvals = mergeApprovalsPreferSettled(draft.approvals, store.approvals);
      // Newest first: at the limit the oldest command drops out, not the one just queued.
      store.commands = [queuedCommand, ...store.commands.filter((c) => c.id !== queuedCommand.id)].slice(0, 40);
      store.audit = mergeUniqueByKey(draft.audit, store.audit, (a) => a?.id, 120);
      store.ainTalkMessages = mergeAinTalkMessages(draft.ainTalkMessages, store.ainTalkMessages);
      store.activityLog = mergeUniqueByKey(draft.activityLog, store.activityLog, (a) => a?.id, 80);
      store.integrations.antigravity = draft.integrations.antigravity;
      updatedApproval = item;
      if (!callbackTarget && item.callbackUrl) callbackTarget = item.callbackUrl;
      broadcastSse(store, 'integration_update', store.integrations.antigravity);
      broadcastSse(store, 'command_update', queuedCommand);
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
        isPrivate,
      });
    } else {
      const parsedSlash = parseServerSlashDirective(note, agentId);
      const effectiveAgentId = parsedSlash.primaryAgentId || agentId;
      const directiveText = note || '직접 지시 수신 · 즉시 처리 중';
      queuedCommand = await queueCommand(tenantId, store, {
        agentId: effectiveAgentId,
        kind: parsedSlash.commandKind || 'message',
        note: directiveText,
        externalUrl:
          typeof body.externalUrl === 'string' && /^https?:\/\//i.test(body.externalUrl.trim())
            ? body.externalUrl.trim().slice(0, 320)
            : null,
        isPrivate: false,
      });
      if (!queuedCommand) {
        res.status(503).json({
          ok: false,
          code: 'COMMAND_NOT_SAVED',
          error: '지시를 저장하지 못했어요. 잠시 뒤 다시 보내 주세요.',
          errorEn: 'Could not save the command. Please send it again later.',
        });
        return;
      }
      const ev = {
        id: `evt_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId: effectiveAgentId,
        action: parsedSlash.officeAction || 'WORKING',
        sourceApp: parsedSlash.commandKind === 'goal' ? 'slash-goal' : 'human-command',
        title: parsedSlash.decomposedPlan ? parsedSlash.decomposedPlan[0].task : directiveText,
        externalUrl: queuedCommand.externalUrl,
        workIntensity: 94,
        deskProps: sanitizeDeskProps(body.deskProps) || { notebook: true },
        createdAtIso: queuedCommand.createdAtIso,
        isPrivate: false,
      };
      store.events.unshift(ev);
      if (Array.isArray(parsedSlash.decomposedPlan) && parsedSlash.decomposedPlan.length > 1) {
        for (const step of parsedSlash.decomposedPlan.slice(1)) {
          const stepEv = {
            id: `evt_${crypto.randomUUID().slice(0, 10)}`,
            tenantId,
            agentId: step.agentId,
            action: 'WORKING',
            sourceApp: parsedSlash.commandKind === 'goal' ? 'slash-goal' : 'human-command',
            title: step.task,
            externalUrl: queuedCommand.externalUrl,
            workIntensity: 90,
            deskProps: { notebook: true, tablet: true },
            createdAtIso: new Date().toISOString(),
            isPrivate: false,
          };
          store.events.unshift(stepEv);
          broadcastSse(store, 'office_event', stepEv);
        }
      }
      if (store.events.length > 60) store.events.length = 60;
      broadcastSse(store, 'office_event', ev);
      appendAudit(
        store,
        'human-owner',
        parsedSlash.commandKind === 'goal' ? 'SLASH_GOAL' : 'DIRECT_COMMAND',
        `${effectiveAgentId}: ${ev.title}`,
        false
      );
      req._slashMeta = {
        commandKind: parsedSlash.commandKind,
        decomposedPlan: parsedSlash.decomposedPlan,
      };

      // Track 1: hand the directive to the subscription-OAuth worker when this tenant/session/engine allows it
      const packRec = await getStoredPackRecord(tenantId);
      await dispatchCommandToWorker(tenantId, store, queuedCommand, {
        isOperator: await isVerifiedOperator(req),
      });

      // Track 2 (Hybrid): Immediate server-side Gemini first-pass persona briefing grounded in live 6-system telemetry
      const persona = resolveAgentMeta(packRec?.pack, effectiveAgentId);
      const runBriefTask = async () => {
        try {
          const geminiClient = getGeminiClient ? getGeminiClient() : null;
          const brief = await generateExecutiveQuickBrief({
            geminiClient,
            tenantId,
            brandName: packRec?.pack?.tenant?.brandName || 'iNVTRY',
            agentId: effectiveAgentId,
            agentName: persona.name,
            agentRole: persona.role,
            directive: directiveText,
            // The brief is public, so it is written from what a view-only reader may see.
            integrations: integrationsFor(store, false),
            recentEvents: itemsFor(store.events, false).slice(0, 5),
            rateLimitState: briefRateLimits,
            dispatchSummary: describeDispatchForBrief(queuedCommand),
          });
          if (brief?.ok && brief.text) {
            queuedCommand.aiBrief = brief.text;
            queuedCommand.briefMode = brief.mode || 'gemini-live';
            queuedCommand.briefFallbackReason = brief.fallbackReason ?? null;
            queuedCommand.briefedAtIso = new Date().toISOString();
            // The worker may have finished while the brief was written: keep its progress, add only the brief.
            const latest = await getTenantStore(tenantId, { fresh: true });
            const current = latest.commands.find((c) => c.id === queuedCommand.id);
            if (current) {
              const { status, ackedAtIso, ackResult } = current;
              Object.assign(current, Object.assign(queuedCommand, { status, ackedAtIso, ackResult }));
            }
            store.integrations = latest.integrations;
            const briefEv = {
              id: `evt_${crypto.randomUUID().slice(0, 10)}`,
              tenantId,
              agentId,
              action: 'WORKING',
              sourceApp: 'gemini-brief',
              title: brief.text,
              summary: `1차 브리핑 (${queuedCommand.briefMode}) · 명령 ${queuedCommand.id}`,
              externalUrl: queuedCommand.externalUrl,
              workIntensity: 90,
              deskProps: { notebook: true, tablet: true },
              createdAtIso: queuedCommand.briefedAtIso,
              isPrivate: false,
            };
            latest.events.unshift(briefEv);
            if (latest.events.length > 60) latest.events.length = 60;
            broadcastSse(latest, 'command_update', queuedCommand);
            broadcastSse(latest, 'office_event', briefEv);
            await persistTenant(tenantId, latest, queuedCommand);
          }
        } catch {
          // Strictly fail-open: Pull queue remains unaffected
        }
      };

      if (body.awaitBrief === true) {
        await runBriefTask();
      } else {
        void runBriefTask();
      }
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
            const customRes = await outboundDispatcher(callbackTarget, payloadStr, sig);
            if (customRes === false || (customRes && typeof customRes === 'object' && customRes.ok === false)) {
              const status = Number(customRes?.status);
              outboundDispatch = {
                attempted: true,
                ok: false,
                blockedReason:
                  (customRes && typeof customRes === 'object' && customRes.blockedReason) ||
                  (Number.isFinite(status) && status > 0 ? `HTTP_${status}` : 'DISPATCH_FAILED'),
              };
            } else {
              outboundDispatch = { attempted: true, ok: true, blockedReason: null };
            }
          } else {
            const dispatchRes = await fetch(callbackTarget, {
              method: 'POST',
              redirect: 'manual',
              headers: {
                'Content-Type': 'application/json',
                ...(sig ? { 'X-Office-Signature-256': sig } : {}),
              },
              body: payloadStr,
              signal: AbortSignal.timeout(4000),
            });
            try {
              await dispatchRes?.body?.cancel?.();
            } catch {
              // ignore body cancel error
            }
            const status = Number(dispatchRes?.status ?? 0);
            const ok = Boolean(dispatchRes?.ok);
            outboundDispatch = {
              attempted: true,
              ok,
              blockedReason: ok ? null : status > 0 ? `HTTP_${status}` : 'DISPATCH_FAILED',
            };
          }
        } catch (err) {
          outboundDispatch = { attempted: true, ok: false, blockedReason: String(err?.message || 'DISPATCH_FAILED') };
        }
      }
    }

    if (!updatedApproval) await persistTenant(tenantId, store, queuedCommand);
    res.json({
      ok: true,
      approval: updatedApproval,
      ...(execution ? { execution } : {}),
      command: queuedCommand,
      commandKind: req._slashMeta?.commandKind || kind,
      decomposedPlan: req._slashMeta?.decomposedPlan || null,
      outboundDispatch,
    });
  }

  // 5a. 2-Step Confirmed Real Production Action Executor (GitHub PR Merge / Actions Dispatch / CBT Triage)
  router.post('/tenants/:tenantId/approvals/:approvalId/execute', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;
    if (!(await authorizeDecision(req, res, tenantId))) return;

    const body = req.body || {};
    if (body.confirm !== true) {
      res.status(400).json({
        ok: false,
        code: 'CONFIRMATION_REQUIRED',
        error: '2단계 안전 확인(confirm: true)이 필요합니다.',
      });
      return;
    }

    const store = await getTenantStore(tenantId, { fresh: true });
    const approvalId = sanitizeText(req.params.approvalId || '', 64);
    const item = store.approvals.find((a) => a.id === approvalId);
    if (!item) {
      res.status(404).json({ ok: false, error: 'Approval item not found' });
      return;
    }
    if (item.status === 'rejected') {
      res.status(409).json({
        ok: false,
        code: 'ALREADY_REJECTED',
        error: '이미 반려된 결재 항목은 실행할 수 없습니다.',
        approval: item,
      });
      return;
    }
    if (item.executionStatus === 'executed') {
      res.status(409).json({
        ok: false,
        code: 'ALREADY_EXECUTED',
        error: '이미 실행 완료된 결재 항목입니다.',
        approval: item,
      });
      return;
    }
    if (item.executionStatus === 'executing') {
      res.status(409).json({
        ok: false,
        code: 'EXECUTION_IN_PROGRESS',
        error: '동일 결재 항목이 이미 실행 중입니다.',
        approval: item,
      });
      return;
    }

    // Approval-execution boundary: the kind and target are the ones the human approved, not the request's.
    const binding = bindExecutionToApproval({
      approval: item,
      requestedActionType: body.actionType,
      payload: body.payload && typeof body.payload === 'object' ? body.payload : {},
    });
    if (!binding.ok) {
      appendAudit(store, 'human-owner', 'EXECUTE_REFUSED', `${binding.code}: ${item.id}`, isPrivateOfficeItem(item));
      await persistTenant(tenantId, store);
      res.status(409).json({ ok: false, code: binding.code, error: binding.error, approval: item });
      return;
    }

    if (binding.actionType === 'standard') {
      // Preserve the inbox execution response, but deliver through the same decision queue as /commands.
      const plainApproval = { tenantId, approval: item, actionType: binding.actionType };
      const execution = await executeApprovedAction(plainApproval);
      return submitCommand(req, res, tenantId, store, {
        kind: 'approve', approvalId, agentId: item.agentId, note: body.note,
      }, execution);
    }

    // Atomic cross-instance claim before async external execution to prevent concurrent double-execution
    const execOwner = await acquireApprovalExecutionClaim(tenantId, approvalId);
    if (!execOwner) {
      if (await executionOutcomeUnknown(approvalId)) {
        res.status(409).json({
          ok: false,
          code: 'EXECUTION_OUTCOME_UNKNOWN',
          error: '지난 실행이 중간에 끊겨 결과를 알 수 없어요. 원래 페이지에서 결과를 확인한 뒤 이 결재를 반려로 닫아 주세요.',
          errorEn: 'The last run was cut off and its result is unknown. Check the original page, then close this request by rejecting it.',
          manualUrl: item.externalUrl || null,
          approval: item,
        });
        return;
      }
      res.status(409).json({
        ok: false,
        code: 'EXECUTION_IN_PROGRESS',
        error: '동일 결재 항목이 이미 실행 중이거나 실행 완료되었습니다.',
        approval: item,
      });
      return;
    }

    item.executionStatus = 'executing';
    const actionType = binding.actionType;
    let execResult;
    try {
      execResult = await executeApprovedAction({
        tenantId,
        approval: item,
        actionType,
        payload: {
          ...binding.payload,
          ...(body.note !== undefined ? { note: body.note } : {}),
          ...(body.actor !== undefined ? { actor: body.actor } : {}),
          ...(binding.payload.mergeMethod === undefined && body.mergeMethod !== undefined ? { mergeMethod: body.mergeMethod } : {}),
        },
        db,
        env,
        fetchImpl: fetchImpl || fetch,
        cbtTriageUpdater,
      });
    } catch (err) {
      item.executionStatus = 'failed';
      execResult = { ok: false, outcomeUnknown: true, code: 'EXECUTION_UNEXPECTED_ERROR', error: String(err?.message || 'Execution failed') };
    }

    const nowIso = new Date().toISOString();
    const isPrivate = isPrivateOfficeItem(item);
    item.executionResult = execResult;
    if (execResult.ok) {
      item.status = 'approved';
      item.executionStatus = 'executed';
      item.decidedAtIso = nowIso;
      const noteText = sanitizeText(body.note, 200);
      const summaryText = sanitizeText(execResult.summary || '', 200);
      const decisionBase =
        summaryText && noteText ? `${summaryText} · ${noteText}` : summaryText || noteText || '2단계 승인 실행 완료';
      item.decisionNote = sanitizeText(decisionBase, 200);

      const ev = {
        id: `evt_${crypto.randomUUID().slice(0, 10)}`,
        tenantId,
        agentId: item.agentId || 'exec-cto',
        action: 'COMPLETE',
        sourceApp: actionType.startsWith('github') ? 'github' : item.sourceApp || 'human-command',
        title: item.decisionNote,
        summary: `2단계 실행 완료 (${actionType})`,
        externalUrl: execResult.externalUrl || item.externalUrl || null,
        workIntensity: 84,
        deskProps: { documents: false, notebook: true },
        createdAtIso: nowIso,
        isPrivate,
      };
      store.events.unshift(ev);
      if (store.events.length > 60) store.events.length = 60;
      broadcastSse(store, 'approval_update', item);
      broadcastSse(store, 'office_event', ev);
      appendAudit(store, 'human-owner', `EXECUTE_${actionType.toUpperCase()}_OK`, decisionBase, isPrivate);
      const saved = await persistTenant(tenantId, store);
      // Settled only once the result is saved. Otherwise the claim stays: it is never run twice, and a rejection can close it.
      if (saved) await finalizeApprovalExecutionClaim(approvalId, true, execOwner).catch(() => {});
      else inFlightApprovalClaims.delete(approvalId);
      res.json({
        ok: true,
        saved,
        approval: item,
        execution: saved
          ? execResult
          : { ...execResult, summary: `${execResult.summary || '실행 완료'} · 결재 기록은 저장하지 못해 목록에 다시 대기로 보일 수 있어요.` },
      });
      return;
    }

    // No clear refusal: it may have run. The claim stays, so it is not run again, and a rejection can close it later.
    if (execResult.outcomeUnknown) inFlightApprovalClaims.delete(approvalId);
    else await finalizeApprovalExecutionClaim(approvalId, false, execOwner).catch(() => {});
    item.executionStatus = 'failed';
    appendAudit(
      store,
      'human-owner',
      `EXECUTE_${actionType.toUpperCase()}_FAIL`,
      `${execResult.code || 'ERROR'}: ${execResult.error || '실행 실패'}`,
      isPrivate
    );
    broadcastSse(store, 'approval_update', item);
    await persistTenant(tenantId, store);
    res.status(422).json({
      ok: false,
      code: execResult.code || 'EXECUTION_FAILED',
      error: execResult.error || '실행에 실패했습니다.',
      manualUrl: execResult.manualUrl || item.externalUrl || null,
      approval: item,
      execution: execResult,
    });
  });

  // 5a-2. Sync Live Open GitHub PRs & Pending CBT Feedback Reports into Approval Inbox (Idempotent)
  router.post('/tenants/:tenantId/sync-live-approvals', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const packRec = await getStoredPackRecord(tenantId);
    const reqRepo = typeof req.body?.githubRepo === 'string' ? req.body.githubRepo.trim() : '';
    const resolvedRepo =
      (REPO_SLUG_RE.test(reqRepo) && reqRepo) ||
      packRec?.pack?.tenant?.githubRepo ||
      (tenantId === 'invtry-hq' ? githubRepo : '');
    const includeCbt = tenantId === 'invtry-hq' && req.body?.includeCbt !== false;

    const { candidates, sources } = await collectLiveApprovalCandidates({
      db,
      env,
      fetchImpl,
      githubRepo: resolvedRepo,
      useServerToken: mayUseServerGithubToken(tenantId, resolvedRepo, packRec),
      includeCbt,
    });

    // Read after the sources: another instance may have synced while they were being fetched.
    const store = await getTenantStore(tenantId, { fresh: true });
    const before = store.approvals.map((a) => ({ ...a }));
    const added = [];
    const closed = [];
    try {
      for (const c of candidates) {
        const priors = c.externalKey ? store.approvals.filter((a) => requestKeyOf(a) === c.externalKey) : [];
        if (priors.length > 0) {
          // A PR approval holds for one commit: when the head moved (or was never recorded), close it and ask again.
          const headSha = c.meta?.headSha;
          if (!headSha || priors.some((a) => a.executionStatus === 'executed' || (a.meta?.headSha === headSha && !a.closedBySync))) continue;
          if (priors.every((a) => !a.meta?.headSha && a.status === 'rejected')) continue;
        }
        const nowIso = new Date().toISOString();
        const item = {
          id: await requestIdFor(tenantId, c, priors),
          tenantId,
          agentId: c.agentId || 'exec-aro',
          sourceApp: c.sourceApp || 'github',
          actionType: c.actionType || 'standard',
          externalKey: c.externalKey || null,
          meta: c.meta || null,
          title: c.title,
          summary: c.summary || '',
          externalUrl: c.externalUrl || null,
          callbackUrl: null,
          status: 'pending',
          executionStatus: null,
          executionResult: null,
          createdAtIso: nowIso,
          decidedAtIso: null,
          decisionNote: null,
          // It quotes a tester, or a pull request of a repository that may be private.
          isPrivate: true,
        };
        store.approvals.unshift(item);
        added.push(item);
        for (const prior of priors) {
          if (prior.status !== 'pending') continue;
          // The claim keeps a decision or merge already under way on the old approval untouched.
          const owner = await acquireApprovalExecutionClaim(tenantId, prior.id, 'deciding').catch(() => null);
          if (!owner) continue;
          prior.status = 'rejected';
          prior.closedBySync = true;
          prior.decidedAtIso = nowIso;
          prior.decisionNote =
            '검토한 커밋이 PR의 지금 커밋과 같은지 확인되지 않아 닫았습니다. 새 결재에서 다시 검토해 주세요. / Closed: the reviewed commit is not confirmed as the current PR head. Please review the new approval.';
          closed.push({ prior, owner });
        }
      }
    } catch (err) {
      for (const { prior, owner } of closed) await finalizeApprovalExecutionClaim(prior.id, false, owner).catch(() => {});
      store.approvals = before;
      throw err;
    }

    if (store.approvals.length > 40) store.approvals.length = 40;
    if (added.length > 0) {
      appendAudit(store, 'live-sync', 'SYNC_APPROVALS', `실데이터 결재 항목 ${added.length}건 동기화 (${resolvedRepo || tenantId})`, true);
      const saved = await persistTenant(tenantId, store);
      // Settle the claims only once the closing is saved: a stop in between leaves nothing pending behind a settled claim.
      for (const { prior, owner } of closed) {
        await finalizeApprovalExecutionClaim(prior.id, saved, owner).catch(() => {});
      }
      if (!saved) {
        store.approvals = before;
        res.status(503).json({
          ok: false,
          code: 'APPROVALS_NOT_SAVED',
          error: '읽은 결재를 저장하지 못했어요. 잠시 뒤 다시 동기화해 주세요.',
          errorEn: 'Could not save the approval requests. Please sync again later.',
        });
        return;
      }
      // Closed cards first, so that a full list does not drop a card that still waits.
      for (const { prior } of closed) broadcastSse(store, 'approval_update', prior);
      for (const item of added.filter((a) => store.approvals.includes(a))) broadcastSse(store, 'approval_update', item);
    }

    res.json({
      ok: true,
      tenantId,
      complete: Object.values(sources).every(count => count !== null),
      sources,
      addedCount: added.length,
      totalScanned: candidates.length,
      added,
      approvals: store.approvals,
    });
  });

  // 5b. Pull Command Queue Polling (for firewalled local Antigravity / Claude Code / Cursor)
  router.get('/tenants/:tenantId/commands', async (req, res) => {
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId);
    const seesPrivate = await canSeePrivateItems(req, tenantId);
    const agentFilter = sanitizeText(String(req.query?.agentId || ''), 64);
    const includeAcked = String(req.query?.includeAcked || '') === 'true';
    const limit = Math.max(1, Math.min(25, Number(req.query?.limit || 10) || 10));
    const filtered = itemsFor(store.commands, seesPrivate)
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
    res.json({ ok: true, command: result.command, event: result.event, recordSaved: result.recordSaved !== false });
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
                text: JSON.stringify({ ok: true, tool: toolName, command: acked.command, eventId: acked.event?.id ?? null }),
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
    if (result.status) return res.status(result.status).json({ ok: false, error: result.error });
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
    if (result.status) return res.status(result.status).json({ ok: false, error: result.error });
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
    if (result.status) return res.status(result.status).json({ ok: false, error: result.error });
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
    if (result.status) return res.status(result.status).json({ ok: false, error: result.error });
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
    const canWrite = (await checkWriteAccess(req, tenantId)).ok;
    const rawReqRepo = typeof req.body?.githubRepo === 'string' ? req.body.githubRepo.trim() : '';
    const rawReqProbeUrl = typeof req.body?.probeUrl === 'string' ? req.body.probeUrl.trim() : '';
    const rawReqBrowserUrl = typeof req.body?.browserProbeUrl === 'string' ? req.body.browserProbeUrl.trim() : '';

    if (rawReqProbeUrl && !isSafeOutboundCallbackUrl(rawReqProbeUrl)) {
      res.status(400).json({
        ok: false,
        code: 'SSRF_BLOCKED_UNSAFE_URL',
        error: '허용되지 않는 내부/메타데이터 probeUrl입니다.',
      });
      return;
    }
    if (rawReqBrowserUrl && !isSafeOutboundCallbackUrl(rawReqBrowserUrl)) {
      res.status(400).json({
        ok: false,
        code: 'SSRF_BLOCKED_UNSAFE_URL',
        error: '허용되지 않는 내부/메타데이터 browserProbeUrl입니다.',
      });
      return;
    }

    const reqRepo = canWrite ? rawReqRepo : '';
    const reqProbeUrl = canWrite ? rawReqProbeUrl : '';
    const reqBrowserUrl = canWrite ? rawReqBrowserUrl : '';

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
    const workerStatus = workerCoordinator.isTenantAllowedForWorker(tenantId)
      ? await workerCoordinator.getWorkerStatus(tenantId)
      : null;

    const updates = await runLiveInfrastructureProbe({
      fetchImpl,
      env,
      tenantId,
      githubRepo: resolvedRepo,
      useServerToken: mayUseServerGithubToken(tenantId, resolvedRepo, packRec),
      cloudflareProbeUrl: resolvedProbeUrl,
      browserProbeUrl: resolvedBrowserUrl,
      stitchDir,
      dbDialect,
      connectedViewers: store.subscribers.size,
      pendingApprovals: store.approvals.filter((a) => a.status === 'pending').length,
      pendingCommands: store.commands.filter((c) => c.status === 'pending').length,
      existingIntegrations: store.integrations,
      workerStatus,
    });

    for (const patch of Object.values(updates)) {
      updateIntegration(store, patch);
    }
    if (canWrite) {
      appendAudit(
        store,
        'live-probe',
        'INFRA_PROBE',
        `6대 커넥터 실시간 상태 점검 완료 (${resolvedRepo || tenantId})`,
        true
      );
    }
    await persistTenant(tenantId, store);

    const seesPrivate = await canSeePrivateItems(req, tenantId);
    const resultIntegrations = integrationsFor(store, seesPrivate);

    res.json({
      ok: true,
      tenantId,
      probedAtIso: new Date().toISOString(),
      integrations: resultIntegrations,
    });
  });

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
        status: 'unknown',
        connection: 'unknown',
        connectionCheckedAtIso: null,
        summary: '온보딩 연습 신호 수신 (외부 에이전트 연결 확인 전)',
        metric: '확인 전',
      }
    );

    if (result.error) {
      res.status(result.status || 400).json({ ok: false, error: result.error });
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
      workerStatus: (await canSeePrivateItems(req, tenantId)) ? workerStatus : toViewerWorkerStatus(workerStatus),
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
    appendAudit(store, 'human-owner', 'AGENT_BRAIN_CONFIG', `${agentId} -> ${updated.modelId} (auto=${updated.autonomyEnabled})`, false);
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
    // What an agent decides on its own shows to every reader.
    const context = await readableContext(tenantId, store, false);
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
      ...context,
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
      isPrivate: false,
    });
    appendAudit(
      store,
      `brain:${agentId}`,
      `BRAIN_${result.decision.action}`,
      `[${result.modelId}] ${result.decision.meaningKo || result.decision.thought}`,
      false
    );
    await persistTenant(tenantId, store);
    res.json({ ...result, activityEntry });
  });

  // 19. AIN Talk Live Messenger Bridge (Tenant-Scoped, Subscription-OAuth Worker First + Cloud Gemini Fallback)
  const AIN_TALK_ROOMS_SET = new Set(['all-hands', 'product', 'design', 'finance', 'audit', 'ceo-dm']);
  const AIN_TALK_ROOM_RESPONDER = {
    'all-hands': 'exec-ceo',
    product: 'exec-cto',
    design: 'dept-cto-stitch',
    finance: 'exec-ceo',
    audit: 'exec-aro',
    'ceo-dm': 'exec-ceo',
  };

  function sanitizeTalkAttachment(rawUrl, rawName) {
    const url = String(rawUrl || '').trim();
    if (!url || url.length > 680_000) return { url: null, name: null, mime: null };
    const match = url.match(
      /^data:(image\/(?:png|jpeg|jpg|webp|gif)|application\/pdf|text\/(?:plain|markdown|csv)|application\/json);base64,[A-Za-z0-9+/=]+$/i
    );
    if (!match) return { url: null, name: null, mime: null };
    return {
      url,
      name: sanitizeText(String(rawName || 'attachment'), 120) || 'attachment',
      mime: match[1].toLowerCase(),
    };
  }

  function resolveAinTalkTargetAgent(rawBody, roomId, pack) {
    const mentionMatch = String(rawBody || '').match(/@([A-Za-z0-9가-힣_-]{2,24})/);
    if (mentionMatch) {
      const token = mentionMatch[1].toLowerCase();
      if (token === 'anchor' || token === 'ceo' || token === 'julian') return 'exec-ceo';
      if (token === 'mirror' || token === 'aro' || token === 'claire') return 'exec-aro';
      if (token === 'forge' || token === 'cto' || token === 'marcus') return 'exec-cto';
      if (token === 'prism' || token === 'design' || token === 'stitch') return 'dept-cto-stitch';
      const dynamicMatch = Array.isArray(pack?.agents)
        ? pack.agents.find(
            (a) =>
              String(a?.nickname || '').toLowerCase() === token ||
              String(a?.id || '').toLowerCase() === token
          )
        : null;
      if (dynamicMatch?.id) return String(dynamicMatch.id);
    }
    return AIN_TALK_ROOM_RESPONDER[roomId] || 'exec-ceo';
  }

  function appendAinTalkMessage(store, msg) {
    if (!Array.isArray(store.ainTalkMessages)) store.ainTalkMessages = [];
    if (msg.workerJobId && store.ainTalkMessages.some((m) => m.workerJobId === msg.workerJobId && m.workerPhase === msg.workerPhase)) {
      return store.ainTalkMessages.find((m) => m.workerJobId === msg.workerJobId && m.workerPhase === msg.workerPhase);
    }
    const nextId =
      store.ainTalkMessages.reduce((max, m) => (Number(m.id) > max ? Number(m.id) : max), 0) + 1;
    // Answers in public rooms are written from public notes only (`readableContext`).
    const created = { id: nextId, ...msg, fromPublicOnly: !msg.isPrivate };
    store.ainTalkMessages.push(created);
    if (store.ainTalkMessages.length > 80) {
      store.ainTalkMessages = store.ainTalkMessages.slice(-80);
    }
    // H1: Never broadcast private rooms (finance, audit, ceo-dm) over unauthenticated SSE
    if (!created.isPrivate) {
      broadcastSse(store, 'ain_talk_message', created);
    }
    return created;
  }

  async function waitForWorkerJobResult(jobId, maxWaitMs) {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      const latest = await workerCoordinator.getJob(jobId);
      if (!latest) return null;
      if (latest.status === 'completed' || latest.status === 'failed' || latest.status === 'cancelled') {
        return latest;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return workerCoordinator.getJob(jobId);
  }

  async function runTenantAinTalkTurn({
    tenantId,
    roomId,
    rawBody,
    attachment,
    lang,
    isChairmanOperator = false,
  }) {
    const [shared, packRec] = await Promise.all([
      getTenantStore(tenantId, { fresh: true }),
      getStoredPackRecord(tenantId),
    ]);
    const { store, send } = holdBroadcasts(shared);
    if (!Array.isArray(store.ainTalkMessages)) store.ainTalkMessages = [];
    const targetAgentId = resolveAinTalkTargetAgent(rawBody, roomId, packRec?.pack);
    const nowMs = Date.now();
    const isPrivate = AIN_TALK_PRIVATE_SET.has(roomId);
    const intent = classifyAinTalkIntent(rawBody);
    const workerAllowed = workerCoordinator.isTenantAllowedForWorker(tenantId);

    if (intent.kind === 'dev' && workerAllowed && !isChairmanOperator) {
      return {
        ok: false,
        status: 403,
        code: 'DEV_JOB_REQUIRES_CHAIRMAN_SESSION',
        error: '실개발 및 Push 작업은 의장님 인증 세션에서만 지시할 수 있습니다.',
      };
    }

    const chairmanMessage = appendAinTalkMessage(store, {
      roomId,
      senderId: 'chairman',
      senderName: '의장님',
      senderRoleKo: 'Chairman',
      senderKind: 'chairman',
      recipientId: targetAgentId,
      bodyKo: rawBody,
      bodyEn: rawBody,
      isPrivate,
      attachmentUrl: attachment.url,
      attachmentName: attachment.name,
      attachmentMime: attachment.mime,
      createdAtMs: nowMs,
      createdAt: new Date(nowMs).toISOString(),
    });

    const profiles = brainRegistry.getProfiles(tenantId);
    const targetProfile = profiles[targetAgentId] || brainRegistry.updateProfile(tenantId, targetAgentId, {});
    const assignedEngine = targetProfile.modelId;
    const roomHistory = store.ainTalkMessages.filter((m) => m.roomId === roomId && (isPrivate || !isPrivateTalkMessage(m)));
    const workerStatus = workerAllowed ? await workerCoordinator.getWorkerStatus(tenantId) : { online: false };
    const actorMeta = resolveAgentMeta(packRec?.pack, targetAgentId);

    // The worker reports into a freshly loaded store, so the question must be saved before a job exists.
    if (workerAllowed && isChairmanOperator && !(await persistTenant(tenantId, store))) {
      store.ainTalkMessages = store.ainTalkMessages.filter((m) => m !== chairmanMessage);
      return {
        ok: false,
        status: 503,
        code: 'MESSAGE_NOT_SAVED',
        error: '메시지를 저장하지 못했어요. 잠시 뒤 다시 보내 주세요.',
      };
    }
    if (workerAllowed && isChairmanOperator) send();

    // Track A: Real Dev / Push pipeline via Subscription OAuth Worker (Chairman-only)
    if (intent.kind === 'dev' && workerAllowed && isChairmanOperator) {
      const devJob = await workerCoordinator.createJob({
        tenantId,
        kind: 'dev',
        roomId,
        agentId: targetAgentId,
        assignedEngine,
        promptText: intent.cleanPrompt,
        payload: {
          chairmanMessageId: chairmanMessage.id,
          publicInputsOnly: !isPrivate,
          autoMergeRequested: intent.autoMergeRequested,
          trigger: intent.trigger,
          profiles,
          roomHistory: roomHistory.slice(-6).map((m) => ({
            senderName: m.senderName,
            senderRoleKo: m.senderRoleKo,
            bodyKo: sanitizeText(m.bodyKo || '', 240),
          })),
        },
        nowMs,
      });

      const ackBodyKo = workerStatus.online
        ? `실개발 파이프라인(${devJob.id})을 즉시 착수합니다. [CTO 구현 → ARO(Claude) 독립 감사 → 검증 → 브랜치 Push/머지 게이트] 순으로 진행 상황을 이 대화방에 실시간 보고하겠습니다.`
        : `실개발 지시(${devJob.id})를 구독 OAuth 실행 큐에 등록했습니다. 워커(${workerStatus.hostLabel || '로컬/VM'})가 연결되는 즉시 착수해 이 방에 진행 보고를 올리겠습니다.`;
      const ackBodyEn = workerStatus.online
        ? `Starting real dev pipeline (${devJob.id}): CTO implement -> ARO (Claude) independent audit -> verify -> push/merge gate. Live progress will stream here.`
        : `Queued dev directive (${devJob.id}) for the subscription OAuth worker. Execution will begin automatically once the worker is online.`;

      const replyMs = Date.now();
      const execReplyMessage = appendAinTalkMessage(store, {
        roomId,
        senderId: targetAgentId,
        senderName: targetProfile.nickname || actorMeta.name,
        senderRoleKo: targetProfile.role || actorMeta.role,
        senderKind: 'employee',
        recipientId: 'chairman',
        bodyKo: ackBodyKo,
        bodyEn: ackBodyEn,
        isPrivate,
        workerJobId: devJob.id,
        workerPhase: 'queued',
        createdAtMs: replyMs,
        createdAt: new Date(replyMs).toISOString(),
      });

      const visualEvent = {
        id: `evt_dev_${crypto.randomUUID().slice(0, 8)}`,
        tenantId,
        agentId: targetAgentId,
        action: 'WORKING',
        moveAction: 'WORK_FOCUS',
        projectArea: 'codebase',
        targetRef: devJob.id,
        meaningKo: `구독 OAuth 실개발 착수 (${devJob.id})`,
        sourceApp: 'oauth-worker',
        title: isPrivate ? `비공개 실개발 착수 (${devJob.id})` : `실개발 착수 (${devJob.id})`,
        workIntensity: 96,
        deskProps: { notebook: true, tablet: true },
        timestampIso: new Date(replyMs).toISOString(),
        createdAtIso: new Date(replyMs).toISOString(),
        isPrivate,
      };
      store.events.unshift(visualEvent);
      if (store.events.length > 60) store.events.length = 60;
      broadcastSse(store, 'office_event', visualEvent);
      broadcastSse(store, 'worker_job_update', { jobId: devJob.id, status: devJob.status, kind: 'dev', agentId: targetAgentId });
      appendAudit(store, `oauth-worker:${targetAgentId}`, 'WORKER_DEV_JOB_QUEUED', `${devJob.id} (${assignedEngine})`, isPrivate);
      // The job itself exists either way; only its line in the room may be missing.
      const recordSaved = await persistTenant(tenantId, store);
      if (recordSaved) send();
      else await forgetUnsaved(tenantId);

      return {
        ok: true,
        recordSaved,
        modelUsed: assignedEngine,
        executionMode: workerStatus.online ? 'subscription-oauth-dev' : 'subscription-oauth-dev-queued',
        aiPowered: true,
        workerJobId: devJob.id,
        approvalEmailSent: false,
        officeDirective: {
          moveAction: 'WORK_FOCUS',
          projectArea: 'codebase',
          targetRef: devJob.id,
          meaningKo: `구독 OAuth 실개발 착수 (${devJob.id})`,
          enqueueCommand: null,
        },
        message: chairmanMessage,
        reply: execReplyMessage,
      };
    }

    // Track B: Subscription OAuth Worker Chat/Review (Chairman-only + online worker + OAuth engine assigned)
    if (isChairmanOperator && workerAllowed && workerStatus.online && isSubscriptionOAuthModel(assignedEngine)) {
      const chatJob = await workerCoordinator.createJob({
        tenantId,
        kind: intent.kind === 'review' ? 'review' : 'chat',
        roomId,
        agentId: targetAgentId,
        assignedEngine,
        promptText: intent.cleanPrompt,
        payload: {
          chairmanMessageId: chairmanMessage.id,
          publicInputsOnly: !isPrivate,
          lang,
          profiles,
          roomHistory: roomHistory.slice(-8).map((m) => ({
            senderName: m.senderName,
            senderRoleKo: m.senderRoleKo,
            bodyKo: sanitizeText(m.bodyKo || '', 240),
          })),
        },
        nowMs,
      });
      broadcastSse(shared, 'worker_job_update', { jobId: chatJob.id, status: 'pending', kind: chatJob.kind, agentId: targetAgentId });

      const buildSettledWorkerResponse = async (jobSnap) => {
        const { store: latestStore, send: sendLatest } = holdBroadcasts(await getTenantStore(tenantId, { fresh: true }));
        if (jobSnap.status === 'completed' && jobSnap.result?.replyKo) {
          const replyMs = Date.now();
          const engineUsed = sanitizeText(String(jobSnap.result.engineUsed || assignedEngine), 64);
          const existingCompletedMsg = (latestStore.ainTalkMessages || []).find(
            (m) => m.workerJobId === chatJob.id && m.workerPhase === 'completed'
          );
          const execReplyMessage =
            existingCompletedMsg ||
            appendAinTalkMessage(latestStore, {
              roomId,
              senderId: targetAgentId,
              senderName: targetProfile.nickname || actorMeta.name,
              senderRoleKo: targetProfile.role || actorMeta.role,
              senderKind: 'employee',
              recipientId: 'chairman',
              bodyKo: sanitizeText(String(jobSnap.result.replyKo), 1400),
              bodyEn: sanitizeText(String(jobSnap.result.replyEn || jobSnap.result.replyKo), 1400),
              isPrivate,
              workerJobId: chatJob.id,
              workerPhase: 'completed',
              createdAtMs: replyMs,
              createdAt: new Date(replyMs).toISOString(),
            });
          brainRegistry.pushMemory(tenantId, targetAgentId, {
            action: 'AIN_TALK_REPLY',
            targetZone: roomId,
            projectArea: 'codebase',
            meaningKo: `구독 OAuth(${engineUsed}) 응답 완료`,
            thought: `AIN Talk(${roomId}) 구독 OAuth 응답`,
            speech: '',
          });
          const recordSaved = await persistTenant(tenantId, latestStore);
          if (recordSaved) sendLatest();
          return {
            ok: true,
            recordSaved,
            modelUsed: engineUsed,
            executionMode: 'subscription-oauth-cli',
            aiPowered: true,
            workerJobId: chatJob.id,
            approvalEmailSent: false,
            officeDirective: {
              moveAction: 'WORK_FOCUS',
              projectArea: 'codebase',
              targetRef: null,
              meaningKo: `구독 OAuth(${engineUsed}) 응답 완료`,
              enqueueCommand: null,
            },
            message: chairmanMessage,
            reply: execReplyMessage,
          };
        }

        if (jobSnap.status === 'failed') {
          const replyMs = Date.now();
          const engineUsed = sanitizeText(String(jobSnap.result?.engineUsed || assignedEngine), 64);
          const existingErrMsg = (latestStore.ainTalkMessages || []).find(
            (m) => m.workerJobId === chatJob.id && m.workerPhase === 'completed'
          );
          const errKo = sanitizeText(
            String(jobSnap.result?.replyKo || '구독 OAuth 워커 응답 처리 중 일시 오류가 발생했습니다.'),
            1400
          );
          const execReplyMessage =
            existingErrMsg ||
            appendAinTalkMessage(latestStore, {
              roomId,
              senderId: targetAgentId,
              senderName: targetProfile.nickname || actorMeta.name,
              senderRoleKo: targetProfile.role || actorMeta.role,
              senderKind: 'employee',
              recipientId: 'chairman',
              bodyKo: errKo,
              bodyEn: errKo,
              isPrivate,
              workerJobId: chatJob.id,
              workerPhase: 'completed',
              createdAtMs: replyMs,
              createdAt: new Date(replyMs).toISOString(),
            });
          const recordSaved = await persistTenant(tenantId, latestStore);
          if (recordSaved) sendLatest();
          return {
            ok: true,
            recordSaved,
            modelUsed: engineUsed,
            executionMode: 'subscription-oauth-failed',
            aiPowered: false,
            workerJobId: chatJob.id,
            approvalEmailSent: false,
            message: chairmanMessage,
            reply: execReplyMessage,
          };
        }

        if (jobSnap.status === 'claimed') {
          const replyMs = Date.now();
          const pendingKo = `${targetProfile.nickname || actorMeta.name} 담당자가 구독 OAuth 엔진(${assignedEngine})으로 코드베이스를 확인 중입니다. 완료되는 대로 이 대화방에 이어서 보고하겠습니다.`;
          const pendingEn = `${targetProfile.nickname || actorMeta.name} is checking the codebase via subscription OAuth (${assignedEngine}) and will post the reply here shortly.`;
          const execReplyMessage = appendAinTalkMessage(latestStore, {
            roomId,
            senderId: targetAgentId,
            senderName: targetProfile.nickname || actorMeta.name,
            senderRoleKo: targetProfile.role || actorMeta.role,
            senderKind: 'employee',
            recipientId: 'chairman',
            bodyKo: pendingKo,
            bodyEn: pendingEn,
            isPrivate,
            workerJobId: chatJob.id,
            workerPhase: 'claimed',
            createdAtMs: replyMs,
            createdAt: new Date(replyMs).toISOString(),
          });
          const recordSaved = await persistTenant(tenantId, latestStore);
          if (recordSaved) sendLatest();
          return {
            ok: true,
            recordSaved,
            modelUsed: assignedEngine,
            executionMode: 'subscription-oauth-async',
            aiPowered: true,
            workerJobId: chatJob.id,
            approvalEmailSent: false,
            message: chairmanMessage,
            reply: execReplyMessage,
          };
        }

        return null;
      };

      const settled = await waitForWorkerJobResult(chatJob.id, workerChatWaitMs);
      if (settled && (settled.status === 'completed' || settled.status === 'failed' || settled.status === 'claimed')) {
        const directReply = await buildSettledWorkerResponse(settled);
        if (directReply) return directReply;
      }

      // Still pending after wait: atomically cancel BEFORE Cloud Run Gemini fallback so worker never double-replies!
      const cancelled = await workerCoordinator.cancelPendingJob(chatJob.id);
      if (!cancelled) {
        const afterCancel = await workerCoordinator.getJob(chatJob.id);
        if (afterCancel && (afterCancel.status === 'completed' || afterCancel.status === 'failed' || afterCancel.status === 'claimed')) {
          const racedReply = await buildSettledWorkerResponse(afterCancel);
          if (racedReply) return racedReply;
        }
      }
    }

    // Track C: Cloud Run Gemini Fallback (worker offline or cloud model selected)
    const geminiClient = getGeminiClient ? getGeminiClient() : null;
    const context = await readableContext(tenantId, store, isPrivate);
    const aiReply = await brainRegistry.replyInAinTalk({
      tenantId,
      roomId,
      agentId: targetAgentId,
      brandName: packRec?.pack?.tenant?.brandName || 'iNVTRY',
      userMessage: rawBody,
      recentRoomMessages: roomHistory,
      ...context,
      lang,
      geminiClient,
    });

    if (!aiReply.ok) {
      if (await persistTenant(tenantId, store)) send();
      else await forgetUnsaved(tenantId);
      return {
        ok: false,
        status: aiReply.code === 'BRAIN_RATE_LIMITED' ? 429 : aiReply.code === 'GEMINI_API_KEY_MISSING' ? 503 : 502,
        error: aiReply.error,
        code: aiReply.code,
        message: chairmanMessage,
      };
    }

    const replyMs = Date.now();
    const directive = aiReply.officeDirective || {
      moveAction: 'NONE',
      projectArea: 'codebase',
      targetRef: null,
      meaningKo: `AIN Talk(${roomId}) 지시 응답`,
      enqueueCommand: null,
    };

    const execReplyMessage = appendAinTalkMessage(store, {
      roomId,
      senderId: targetAgentId,
      senderName: aiReply.responder?.name || targetAgentId,
      senderRoleKo: aiReply.responder?.roleKo || 'EXEC',
      senderKind: 'employee',
      recipientId: 'chairman',
      bodyKo: aiReply.replyKo,
      bodyEn: aiReply.replyEn,
      isPrivate,
      createdAtMs: replyMs,
      createdAt: new Date(replyMs).toISOString(),
    });

    let queuedCmd = null;
    if (directive.enqueueCommand) {
      queuedCmd = {
        id: `cmd_talk_${crypto.randomUUID().slice(0, 8)}`,
        tenantId,
        agentId: targetAgentId,
        kind: 'ain-talk',
        note: directive.enqueueCommand,
        approvalId: null,
        externalUrl: null,
        aiBrief: aiReply.replyKo,
        briefMode: 'ain-talk-live',
        briefedAtIso: new Date(replyMs).toISOString(),
        status: 'pending',
        createdAtIso: new Date(replyMs).toISOString(),
        ackedAtIso: null,
        ackResult: null,
        isPrivate,
      };
      store.commands.unshift(queuedCmd);
      if (store.commands.length > 40) store.commands.length = 40;
      broadcastSse(store, 'command_update', queuedCmd);
    }

    const mappedOfficeAction =
      directive.moveAction === 'BOARDROOM'
        ? 'MEETING'
        : directive.moveAction === 'COFFEE'
          ? 'BREAK'
          : 'WORKING';

    const visualEvent = {
      id: `evt_talk_${crypto.randomUUID().slice(0, 8)}`,
      tenantId,
      agentId: targetAgentId,
      action: mappedOfficeAction,
      moveAction: directive.moveAction,
      projectArea: directive.projectArea,
      targetRef: directive.targetRef,
      meaningKo: directive.meaningKo,
      sourceApp: 'ain-talk',
      title: directive.meaningKo || `AIN Talk(${roomId}): ${rawBody.slice(0, 48)}`,
      workIntensity: 88,
      deskProps: { notebook: true, tablet: directive.projectArea === 'stitch' || directive.projectArea === 'cbt' },
      timestampIso: new Date(replyMs).toISOString(),
      createdAtIso: new Date(replyMs).toISOString(),
      isPrivate,
    };
    store.events.unshift(visualEvent);
    if (store.events.length > 60) store.events.length = 60;
    broadcastSse(store, 'office_event', visualEvent);

    const activityEntry = recordActivity(store, {
      agentId: targetAgentId,
      agentName: actorMeta.name,
      role: actorMeta.role,
      source: 'ain-talk',
      action: directive.moveAction !== 'NONE' ? directive.moveAction : 'WORK_FOCUS',
      targetZone:
        directive.moveAction === 'BOARDROOM'
          ? 'boardroom'
          : directive.moveAction === 'WINDOW'
            ? 'window'
            : directive.moveAction === 'COFFEE'
              ? 'espresso'
              : 'desk',
      projectArea: directive.projectArea,
      targetRef: directive.targetRef,
      meaningKo: directive.meaningKo,
      modelId: aiReply.modelId,
      isPrivate,
    });

    appendAudit(store, `ain-talk:${targetAgentId}`, 'AIN_TALK_REPLY', `[${aiReply.modelId}] ${roomId} · ${directive.moveAction}`, isPrivate);
    if (!(await persistTenant(tenantId, store, queuedCmd))) {
      store.ainTalkMessages = store.ainTalkMessages.filter((m) => m !== execReplyMessage);
      if (queuedCmd) store.commands = store.commands.filter((c) => c !== queuedCmd);
      await forgetUnsaved(tenantId);
      return {
        ok: false,
        status: 503,
        code: 'REPLY_NOT_SAVED',
        error: '답을 저장하지 못했어요. 대화를 새로 고쳐 확인한 뒤 다시 보내 주세요.',
      };
    }
    send();

    return {
      ok: true,
      modelUsed: aiReply.modelId,
      executionMode: 'cloud-gemini-fallback',
      aiPowered: true,
      approvalEmailSent: false,
      officeDirective: directive,
      queuedCommand: queuedCmd,
      activityEntry,
      message: chairmanMessage,
      reply: execReplyMessage,
    };
  }

  router.get('/tenants/:tenantId/ain-talk/messages', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId, { fresh: true });
    const allowPrivate = await canSeePrivateItems(req, tenantId);
    const rawMessages = Array.isArray(store.ainTalkMessages) ? store.ainTalkMessages : [];
    const messages = allowPrivate ? rawMessages : rawMessages.filter((m) => !isPrivateTalkMessage(m));
    res.json({
      ok: true,
      tenantId,
      chairmanAuthenticated: allowPrivate,
      messages,
    });
  });

  router.post('/tenants/:tenantId/ain-talk/messages', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const roomId = String(req.body?.roomId || 'all-hands').trim();
    if (!AIN_TALK_ROOMS_SET.has(roomId)) {
      res.status(400).json({ ok: false, error: '유효하지 않은 대화방입니다.' });
      return;
    }
    const attachment = sanitizeTalkAttachment(req.body?.attachmentUrl, req.body?.attachmentName);
    const lengthError = ainTalkLengthError(req.body?.body, req.body?.lang);
    if (lengthError) return res.status(400).json({ ok: false, error: lengthError });
    const rawBody =
      sanitizeText(String(req.body?.body || ''), AIN_TALK_MAX_LENGTH) ||
      (attachment.name ? `[첨부 파일] ${attachment.name}` : '');
    if (!rawBody) {
      res.status(400).json({ ok: false, error: '메시지를 입력해 주세요.' });
      return;
    }
    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const isChairmanOperator = await isVerifiedOperator(req);
    const turn = await runTenantAinTalkTurn({
      tenantId,
      roomId,
      rawBody,
      attachment,
      lang,
      isChairmanOperator,
    });
    if (!turn.ok) {
      res.status(turn.status || 502).json({ ok: false, code: turn.code, error: turn.error });
      return;
    }
    res.status(201).json(turn);
  });

  router.post('/tenants/:tenantId/ain-talk/stream', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeWrite(req, res, tenantId))) return;

    const roomId = String(req.body?.roomId || 'all-hands').trim();
    if (!AIN_TALK_ROOMS_SET.has(roomId)) {
      res.status(400).json({ ok: false, error: '유효하지 않은 대화방입니다.' });
      return;
    }
    const attachment = sanitizeTalkAttachment(req.body?.attachmentUrl, req.body?.attachmentName);
    const lengthError = ainTalkLengthError(req.body?.body, req.body?.lang);
    if (lengthError) return res.status(400).json({ ok: false, error: lengthError });
    const rawBody =
      sanitizeText(String(req.body?.body || ''), AIN_TALK_MAX_LENGTH) ||
      (attachment.name ? `[첨부 파일] ${attachment.name}` : '');
    if (!rawBody) {
      res.status(400).json({ ok: false, error: '메시지를 입력해 주세요.' });
      return;
    }
    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const isChairmanOperator = await isVerifiedOperator(req);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const writeEvent = (eventName, payload) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      writeEvent('meta', { roomId, tenantId });
      const turn = await runTenantAinTalkTurn({
        tenantId,
        roomId,
        rawBody,
        attachment,
        lang,
        isChairmanOperator,
      });
      if (!turn.ok) {
        writeEvent('error', { ok: false, code: turn.code, error: turn.error });
        res.end();
        return;
      }
      const streamText = lang === 'en' ? turn.reply.bodyEn : turn.reply.bodyKo;
      for (let i = 0; i < streamText.length; i += 32) {
        writeEvent('text_delta', { delta: streamText.slice(i, i + 32) });
      }
      writeEvent('done', turn);
      res.end();
    } catch {
      writeEvent('error', { ok: false, error: '메시지 처리 중 일시적인 오류가 발생했습니다.' });
      res.end();
    }
  });

  // 20. Real Project Telemetry Snapshot & Safe Read-Only File Inspector (Movement Monitoring Bridge)
  router.get('/tenants/:tenantId/project/snapshot', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const store = await getTenantStore(tenantId, { fresh: true });
    const seesPrivate = await canSeePrivateItems(req, tenantId);
    const forceRefresh = String(req.query?.refresh || '') === '1';
    const context = await readableContext(tenantId, store, seesPrivate, { forceRefresh });
    res.json({
      ok: true,
      tenantId,
      snapshot: context.projectSnapshot,
      integrations: context.integrations,
      activityLog: context.recentActivity.slice(0, 60),
    });
  });

  // [UPM-OPS-06] Only the verified owner session qualifies. Board operator privileges are broader.
  router.get('/page-opens', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    try {
      const reader = await resolveBoardReader?.(req);
      if (reader?.ok !== true) return res.status(403).end();
      res.setHeader('X-Page-Owner', 'verified');
      return res.status(204).end();
    } catch {
      return res.status(503).end();
    }
  });

  // 20b. The edge adds private activity and tasks to any 200 response, so every environment
  // requires a verified operator or chairman session, even when the office read lock is off.
  router.get('/tenants/:tenantId/dev-board', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (tenantId !== 'invtry-hq') {
      res.status(404).json({ ok: false, error: 'DEV_BOARD_NOT_AVAILABLE' });
      return;
    }
    if (!(await isVerifiedOperator(req))) {
      let reader = null;
      try {
        reader = resolveBoardReader ? await resolveBoardReader(req) : null;
      } catch {
        // Stays closed, but a failed lookup is not the visitor's sign-in problem.
        res.status(503).json({ ok: false, error: 'BOARD_READER_CHECK_FAILED' });
        return;
      }
      if (reader?.ok !== true) {
        const reason = reader?.reason || 'NOT_SIGNED_IN';
        res.status(reason === 'NOT_CHAIRMAN_ACCOUNT' ? 403 : 401).json({
          ok: false,
          error: 'CHAIRMAN_SESSION_REQUIRED',
          reason,
          account: reader?.account || null,
        });
        return;
      }
    }
    const [github, store] = await Promise.all([
      devBoard.getGithubBoard({ force: String(req.query?.refresh || '') === '1' }),
      getTenantStore(tenantId, { fresh: true }),
    ]);
    // Open PRs are already on the board from GitHub itself; the inbox keeps its own copies after a merge.
    const pending = store.approvals.filter(
      (a) => a.status === 'pending' && !(a.sourceApp === 'github' && String(a.externalKey || '').startsWith('gh-pr:'))
    );
    res.json({
      ok: true,
      generatedAtIso: new Date().toISOString(),
      github,
      approvals: {
        measuredAtIso: new Date().toISOString(),
        count: pending.length,
        items: pending.slice(0, 5).map((a) => ({ id: a.id, title: sanitizeText(a.title || '', 120), createdAtIso: a.createdAtIso || null })),
      },
    });
  });

  router.get('/tenants/:tenantId/project/file', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const relPath = typeof req.query?.path === 'string' ? req.query.path : '';
    const preview =
      isSecretsChecklistPath(relPath) && !(await canSeePrivateItems(req, tenantId))
        ? { ok: false, code: 'PATH_NOT_ALLOWED', error: '이 파일은 보기 전용으로 열 수 없어요.', errorEn: 'This file is not open to view-only readers.' }
        : projectTelemetryFor(tenantId).readFilePreview(relPath);
    if (!preview.ok) {
      const status =
        preview.code === 'FILE_NOT_FOUND' || preview.code === 'PROJECT_NOT_LINKED'
          ? 404
          : preview.code === 'SENSITIVE_FILE_BLOCKED' || preview.code === 'PATH_TRAVERSAL_BLOCKED' || preview.code === 'PATH_NOT_ALLOWED'
            ? 403
            : 400;
      res.status(status).json(preview);
      return;
    }
    res.json(preview);
  });

  // 21. Subscription-OAuth Worker Bridge (Dedicated DEV_HQ_WORKER_TOKEN, Allowlisted invtry-hq Only)
  router.get('/tenants/:tenantId/worker/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!(await authorizeRead(req, res, tenantId))) return;
    const status = workerCoordinator.isTenantAllowedForWorker(tenantId)
      ? await workerCoordinator.getWorkerStatus(tenantId)
      : { online: false, mode: 'disabled', engines: {}, lastHeartbeatIso: null };
    const recentJobs = workerCoordinator.isTenantAllowedForWorker(tenantId)
      ? await workerCoordinator.listRecentJobs(tenantId, 10)
      : [];
    const seesPrivate = await canSeePrivateItems(req, tenantId);
    res.json({
      ok: true,
      tenantId,
      workerStatus: seesPrivate ? status : toViewerWorkerStatus(status),
      recentJobs: recentJobs.map((j) => ({
        id: j.id,
        kind: j.kind,
        roomId: seesPrivate || !AIN_TALK_PRIVATE_SET.has(j.roomId) ? j.roomId : null,
        agentId: j.agentId,
        assignedEngine: j.assignedEngine,
        status: j.status,
        createdAtMs: j.createdAtMs,
        updatedAtMs: j.updatedAtMs,
      })),
    });
  });

  router.post('/tenants/:tenantId/worker/heartbeat', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWorker(req, res, tenantId)) return;
    const store = await getTenantStore(tenantId);
    const workerStatus = await workerCoordinator.recordHeartbeat(tenantId, req.body || {});
    broadcastSse(store, 'worker_status', workerStatus);
    updateIntegration(store, {
      id: 'antigravity',
      status: 'active',
      connection: 'ok',
      connectionCheckedAtIso: workerStatus.lastHeartbeatIso || new Date().toISOString(),
      summary: `${workerStatus.hostLabel || 'OAuth Worker'} 연결됨`,
      metric: Object.entries(workerStatus.engines || {})
        .map(([k, v]) => `${k}:${v?.tier || '—'}`)
        .join(' · ') || 'OAuth LIVE',
    });
    await persistTenant(tenantId, store);
    res.json({
      ok: true,
      tenantId,
      workerStatus,
      profiles: brainRegistry.getProfiles(tenantId),
    });
  });

  router.post('/tenants/:tenantId/worker/claim', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWorker(req, res, tenantId)) return;
    const workerId = sanitizeText(String(req.body?.workerId || 'worker-default'), 48);
    const leaseMs = Number(req.body?.leaseMs || 0) || undefined;
    const cancelledJobs = [];
    const job = await workerCoordinator.claimNextJob(tenantId, workerId, {
      leaseMs,
      onStaleCancelled: (list) => {
        cancelledJobs.push(...list);
      },
    });
    let workerStatus = null;
    if (cancelledJobs.length > 0 || job) {
      workerStatus = await workerCoordinator.getWorkerStatus(tenantId).catch(() => null);
    }
    if (cancelledJobs.length > 0) {
      const shared = await getTenantStore(tenantId, { fresh: true }).catch(() => null);
      if (shared) {
        for (const staleJob of cancelledJobs) {
          broadcastSse(shared, 'worker_job_update', {
            jobId: staleJob.id,
            status: 'cancelled',
            kind: staleJob.kind,
            agentId: staleJob.agentId,
          });
        }
        const { store, send } = holdBroadcasts(shared);
        const packRec = await getStoredPackRecord(tenantId);
        const profiles = brainRegistry.getProfiles(tenantId);
        const nowMs = Date.now();
        for (const staleJob of cancelledJobs) {
          const actorMeta = resolveAgentMeta(packRec?.pack, staleJob.agentId);
          const profile = profiles[staleJob.agentId];
          const isPrivate = isPrivateWorkerJob(staleJob);
          appendAinTalkMessage(store, {
            roomId: staleJob.roomId,
            senderId: staleJob.agentId,
            senderName: profile?.nickname || actorMeta.name,
            senderRoleKo: profile?.role || actorMeta.role,
            senderKind: 'employee',
            recipientId: 'chairman',
            bodyKo: `개발 지시(${staleJob.id})가 30분 동안 워커에 연결되지 않아 자동으로 취소됐어요. 필요하면 다시 보내 주세요.`,
            bodyEn: `Dev job (${staleJob.id}) was automatically cancelled after waiting 30 minutes without a worker. Please send it again if needed.`,
            isPrivate,
            workerJobId: staleJob.id,
            workerPhase: 'cancelled',
            createdAtMs: nowMs,
            createdAt: new Date(nowMs).toISOString(),
          });
          appendAudit(store, `oauth-worker:${staleJob.agentId}`, 'WORKER_DEV_JOB_EXPIRED', staleJob.id, isPrivate);
        }
        if (await persistTenant(tenantId, store)) send();
        else await forgetUnsaved(tenantId);
      }
      for (const staleJob of cancelledJobs) {
        await syncCommandFromWorkerJob(tenantId, staleJob, 'cancelled', {
          hostLabel: workerStatus?.hostLabel || workerId,
        }).catch(() => null);
      }
    }
    if (job) {
      const store = await getTenantStore(tenantId);
      broadcastSse(store, 'worker_job_update', { jobId: job.id, status: 'claimed', kind: job.kind, agentId: job.agentId });
      await syncCommandFromWorkerJob(tenantId, job, 'claimed', { hostLabel: workerStatus?.hostLabel || workerId }).catch(
        () => null
      );
    }
    res.json({ ok: true, tenantId, job });
  });

  router.post('/tenants/:tenantId/worker/jobs/:jobId/progress', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWorker(req, res, tenantId)) return;
    const jobId = sanitizeText(String(req.params.jobId || ''), 64);
    const workerId = sanitizeText(String(req.body?.workerId || ''), 48);
    const job = await workerCoordinator.getJob(jobId);
    if (!job || job.tenantId !== tenantId) {
      res.status(404).json({ ok: false, code: 'JOB_NOT_FOUND', error: 'Worker job not found' });
      return;
    }
    if (job.status !== 'claimed') {
      res.status(409).json({ ok: false, code: 'JOB_NOT_ACTIVE', error: 'Worker job is not actively claimed' });
      return;
    }
    if (workerId && job.workerId && job.workerId !== workerId) {
      res.status(409).json({ ok: false, code: 'JOB_OWNED_BY_OTHER_WORKER', error: 'Worker does not own this job' });
      return;
    }
    if (job.workerId) {
      await workerCoordinator.renewJobLease(tenantId, job.id, job.workerId).catch(() => {});
    }
    const { store, send } = holdBroadcasts(await getTenantStore(tenantId, { fresh: true }));
    const packRec = await getStoredPackRecord(tenantId);
    const agentId = sanitizeText(String(req.body?.agentId || job.agentId), 48);
    const stepLabel = sanitizeText(String(req.body?.stepLabel || '진행 중'), 80);
    const bodyKo = sanitizeText(String(req.body?.bodyKo || stepLabel), 600);
    const bodyEn = sanitizeText(String(req.body?.bodyEn || bodyKo), 600);
    const phase = sanitizeText(String(req.body?.phase || `step-${Date.now()}`), 48);
    const actorMeta = resolveAgentMeta(packRec?.pack, agentId);
    const profile = brainRegistry.getProfiles(tenantId)[agentId];
    const nowMs = Date.now();
    const isPrivate = isPrivateWorkerJob(job);

    let message = null;
    if (req.body?.postToAinTalk !== false) {
      message = appendAinTalkMessage(store, {
        roomId: job.roomId,
        senderId: agentId,
        senderName: profile?.nickname || actorMeta.name,
        senderRoleKo: profile?.role || actorMeta.role,
        senderKind: 'employee',
        recipientId: 'chairman',
        bodyKo,
        bodyEn,
        isPrivate,
        workerJobId: job.id,
        workerPhase: phase,
        createdAtMs: nowMs,
        createdAt: new Date(nowMs).toISOString(),
      });
    }

    const ev = {
      id: `evt_wprog_${crypto.randomUUID().slice(0, 8)}`,
      tenantId,
      agentId,
      action: req.body?.action === 'MEETING' ? 'MEETING' : 'WORKING',
      sourceApp: 'oauth-worker',
      title: isPrivate ? `비공개 작업 진행 (${job.id})` : stepLabel,
      meaningKo: isPrivate ? `비공개 작업 진행 (${job.id})` : stepLabel,
      workIntensity: 94,
      deskProps: { notebook: true, tablet: agentId === 'dept-cto-stitch' || agentId === 'exec-aro' },
      timestampIso: new Date(nowMs).toISOString(),
      createdAtIso: new Date(nowMs).toISOString(),
      isPrivate,
    };
    store.events.unshift(ev);
    if (store.events.length > 60) store.events.length = 60;

    const rawActivityAction = String(req.body?.activityAction || 'VM_SESSION')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '')
      .slice(0, 24);
    const activityAction = rawActivityAction || 'VM_SESSION';
    const activityModelId = sanitizeText(String(req.body?.modelId || job.assignedEngine || ''), 48) || null;
    const activityArea = sanitizeText(
      String(req.body?.projectArea || (agentId === 'dept-cto-stitch' ? 'stitch' : 'codebase')),
      32
    );
    const safeTargetRef = isPrivate
      ? job.id
      : sanitizeText(String(req.body?.targetRef || job.id), 96) || job.id;
    const safeMeaningKo = isPrivate
      ? `비공개 VM 세션 진행 중 (${activityModelId || 'OAuth'})`
      : sanitizeText(String(bodyKo || stepLabel), 140);
    const activity = recordActivity(store, {
      agentId,
      agentName: profile?.nickname || actorMeta.name,
      role: profile?.role || actorMeta.role,
      source: req.body?.source === 'vm-session' ? 'vm-session' : 'oauth-worker',
      action: activityAction,
      targetZone: job.roomId,
      projectArea: activityArea,
      targetRef: safeTargetRef,
      meaningKo: safeMeaningKo,
      modelId: activityModelId,
      isPrivate,
    });
    if (!(await persistTenant(tenantId, store))) {
      await forgetUnsaved(tenantId);
      res.status(503).json({ ok: false, code: 'PROGRESS_NOT_SAVED', error: '진행 상황을 저장하지 못했어요. 다시 보내 주세요.' });
      return;
    }
    broadcastSse(store, 'office_event', ev);
    send();

    res.json({ ok: true, jobId: job.id, message, event: ev, activity });
  });

  router.post('/tenants/:tenantId/worker/jobs/:jobId/complete', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = validateTenantParam(req, res);
    if (!tenantId) return;
    if (!authorizeWorker(req, res, tenantId)) return;
    const jobId = sanitizeText(String(req.params.jobId || ''), 64);
    const workerId = sanitizeText(String(req.body?.workerId || 'worker-default'), 48);
    let status = req.body?.status === 'failed' ? 'failed' : 'completed';
    let rawResult = req.body?.result && typeof req.body.result === 'object' ? { ...req.body.result } : {};
    delete rawResult.recordedAtMs; // Only the server sets this mark.
    // Load tenant store BEFORE marking job complete so transient DB reload failures leave job retryable
    const { store, send } = holdBroadcasts(await getTenantStore(tenantId, { fresh: true }));
    const completion = await workerCoordinator.completeJob(tenantId, jobId, workerId, { status, result: rawResult });
    if (!completion.ok) {
      res.status(completion.statusCode || 400).json(completion);
      return;
    }

    const job = completion.job;
    if (completion.idempotent) {
      // The first report counts, not what a repeated one says.
      status = job.status;
      rawResult = job.result && typeof job.result === 'object' ? job.result : {};
    }
    const packRec = await getStoredPackRecord(tenantId);
    const replyAgentId = sanitizeText(String(rawResult.agentId || job.agentId), 48);
    const actorMeta = resolveAgentMeta(packRec?.pack, replyAgentId);
    const profile = brainRegistry.getProfiles(tenantId)[replyAgentId];
    const isPrivate = isPrivateWorkerJob(job);
    const nowMs = Date.now();
    let postedMessage = null;
    let approval = null;

    const alreadyPosted = (store.ainTalkMessages || []).some(
      (m) => m.workerJobId === job.id && m.workerPhase === 'completed'
    );
    // A repeated report writes again what the first one could not save. Every line it writes has an id made from
    // the job, so two reports at the same moment leave one of each.
    const isNew = !completion.idempotent || (status !== 'cancelled' && !job.result?.recordedAtMs);
    if (isNew && !alreadyPosted && rawResult.replyKo) {
      postedMessage = appendAinTalkMessage(store, {
        roomId: job.roomId,
        senderId: replyAgentId,
        senderName: profile?.nickname || actorMeta.name,
        senderRoleKo: profile?.role || actorMeta.role,
        senderKind: 'employee',
        recipientId: 'chairman',
        bodyKo: sanitizeText(String(rawResult.replyKo), 1400),
        bodyEn: sanitizeText(String(rawResult.replyEn || rawResult.replyKo), 1400),
        isPrivate,
        workerJobId: job.id,
        workerPhase: 'completed',
        createdAtMs: nowMs,
        createdAt: new Date(nowMs).toISOString(),
      });
    }

    // If sensitive files blocked auto-merge, worker requests a Chairman 1-click approval card (SoD: worker cannot execute it)
    if (isNew && rawResult.approvalRequest && typeof rawResult.approvalRequest === 'object') {
      const reqApr = rawResult.approvalRequest;
      const prUrl =
        typeof reqApr.externalUrl === 'string' && /^https?:\/\//i.test(reqApr.externalUrl.trim())
          ? reqApr.externalUrl.trim().slice(0, 320)
          : null;
      const pinnedRepo = sanitizeText(String(packRec?.pack?.tenant?.githubRepo || githubRepo), 96);
      const headSha =
        typeof reqApr.headSha === 'string' && /^[a-f0-9]{7,40}$/i.test(reqApr.headSha.trim())
          ? reqApr.headSha.trim().toLowerCase()
          : undefined;
      approval = {
        id: `apr_${job.id}`,
        tenantId,
        agentId: replyAgentId,
        sourceApp: 'oauth-worker',
        actionType: reqApr.actionType === 'github_merge' ? 'github_merge' : 'standard',
        externalKey: reqApr.pullNumber ? `gh-pr:${pinnedRepo}#${Number(reqApr.pullNumber)}` : null,
        meta: {
          repo: pinnedRepo,
          pullNumber: Number(reqApr.pullNumber || 0) || undefined,
          branch: sanitizeText(String(reqApr.branch || ''), 96) || undefined,
          headSha,
          sensitiveFiles: Array.isArray(reqApr.sensitiveFiles) ? reqApr.sensitiveFiles.slice(0, 20) : [],
          aroVerdict: sanitizeText(String(reqApr.aroVerdict || ''), 32) || undefined,
          workerJobId: job.id,
        },
        title: sanitizeText(String(reqApr.title || `PR #${reqApr.pullNumber || ''} 머지 승인 요청`), 140),
        summary: sanitizeText(String(reqApr.summary || '민감 경로 변경이 포함되어 의장님 1-클릭 승인이 필요합니다.'), 240),
        externalUrl: prUrl,
        callbackUrl: null,
        status: 'pending',
        executionStatus: null,
        executionResult: null,
        createdAtIso: new Date(nowMs).toISOString(),
        decidedAtIso: null,
        decisionNote: null,
        isPrivate,
      };
      // A sync may already have asked about this commit: one waiting card is enough.
      const waiting = store.approvals.find(
        (a) =>
          a.meta?.workerJobId === job.id ||
          (a.status === 'pending' && headSha && a.meta?.headSha === headSha && requestKeyOf(a) === approval.externalKey)
      );
      if (waiting) {
        approval = waiting;
      } else {
        if (approval.externalKey) {
          const priors = store.approvals.filter((a) => requestKeyOf(a) === approval.externalKey);
          approval.id = await requestIdFor(tenantId, approval, priors);
        }
        store.approvals.unshift(approval);
        if (store.approvals.length > 40) store.approvals.length = 40;
      }
    }

    if (isNew) {
      const doneModelId = sanitizeText(String(rawResult.engineUsed || job.assignedEngine || ''), 48) || null;
      const safeDoneTitle = isPrivate
        ? `비공개 VM 세션 ${status === 'failed' ? '중단' : '완료'} (${job.id})`
        : sanitizeText(String(rawResult.headlineKo || `구독 OAuth 작업 완료 (${job.id})`), 140);
      const doneEv = {
        id: `evt_wdone_${job.id}`,
        tenantId,
        agentId: replyAgentId,
        action: status === 'failed' ? 'ALERT' : approval ? 'APPROVAL_REQUEST' : 'COMPLETE',
        sourceApp: 'oauth-worker',
        title: safeDoneTitle,
        externalUrl:
          !isPrivate && typeof rawResult.externalUrl === 'string' && /^https?:\/\//i.test(rawResult.externalUrl.trim())
            ? rawResult.externalUrl.trim().slice(0, 320)
            : null,
        deskProps: { documents: Boolean(approval) },
        timestampIso: new Date(nowMs).toISOString(),
        createdAtIso: new Date(nowMs).toISOString(),
        isPrivate,
      };
      store.events = [doneEv, ...store.events.filter((e) => e.id !== doneEv.id)];
      if (store.events.length > 60) store.events.length = 60;
      recordActivity(store, {
        id: `act_${job.id}`,
        agentId: replyAgentId,
        agentName: profile?.nickname || actorMeta.name,
        role: profile?.role || actorMeta.role,
        source: 'vm-session',
        action: status === 'failed' ? 'VM_ERROR' : 'VM_DONE',
        targetZone: job.roomId,
        projectArea: replyAgentId === 'dept-cto-stitch' ? 'stitch' : approval ? 'approvals' : 'codebase',
        targetRef: job.id,
        meaningKo: isPrivate
          ? `비공개 VM 세션 ${status === 'failed' ? '중단' : '완료'} (${doneModelId || 'OAuth'})`
          : safeDoneTitle,
        modelId: doneModelId,
        isPrivate,
      });
      appendAudit(
        store,
        `oauth-worker:${replyAgentId}`,
        status === 'failed' ? 'WORKER_JOB_FAILED' : 'WORKER_JOB_COMPLETED',
        `${job.id} · ${sanitizeText(String(rawResult.engineUsed || job.assignedEngine), 48)}`,
        isPrivate,
        `aud_${job.id}`
      );
      if (!(await persistTenant(tenantId, store))) {
        await forgetUnsaved(tenantId);
        res.status(503).json({ ok: false, code: 'WORKER_RESULT_NOT_SAVED', error: '작업 결과를 저장하지 못했어요. 다시 보내 주세요.' });
        return;
      }
      if (approval) broadcastSse(store, 'approval_update', approval);
      broadcastSse(store, 'office_event', doneEv);
      broadcastSse(store, 'worker_job_update', { jobId: job.id, status: job.status, kind: job.kind, agentId: replyAgentId });
      send();
      try {
        await workerCoordinator.markResultRecorded(tenantId, job.id);
      } catch {
        // Asked for again at once: the same lines get the same ids, and the mark is tried again.
        res.status(503).json({ ok: false, code: 'WORKER_RESULT_NOT_SAVED', error: '작업 결과를 저장하지 못했어요. 다시 보내 주세요.' });
        return;
      }
    }
    // Also on a repeated report: the first one may have finished the job but not the command.
    try {
      if (status !== 'cancelled') await syncCommandFromWorkerJob(tenantId, job, status);
    } catch {
      res.status(503).json({ ok: false, code: 'COMMAND_PROGRESS_NOT_SAVED', error: '작업 결과를 지시에 저장하지 못했어요. 다시 보내 주세요.' });
      return;
    }

    res.json({
      ok: true,
      idempotent: completion.idempotent,
      job,
      message: postedMessage,
      approval,
    });
  });

  // eslint-disable-next-line no-unused-vars
  router.use((err, _req, res, next) => {
    if (err && err.code === 'TENANT_STATE_RELOAD_FAILED') {
      res.status(503).json({
        ok: false,
        code: 'TENANT_STATE_RELOAD_FAILED',
        error: '테넌트 상태 저장소 동기화에 일시 실패했습니다. 데이터 보호를 위해 요청을 중단했습니다.',
      });
      return;
    }
    next(err);
  });

  return router;
}
