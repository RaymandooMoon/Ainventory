/**
 * Office platform tenant store: in-memory tenant cache with DB/JSON persistence, merge rules for
 * concurrent writers, SSE frame writes and cross-instance broadcast through the event bus.
 */
import { buildCommandPayload } from '../officeCommandDispatch.js';
import { createDefaultIntegrations } from '../officePlatformAdapters.js';
import { createRealProjectTelemetryService } from '../realProjectTelemetryService.js';
import { createServerLogger } from '../serverLogger.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeText } from './guards.js';

const serverLog = createServerLogger('officePlatformRouter');

export function createOfficePlatformTenantStore(ctx) {
  const {
    brainRegistry,
    cloudflareProbeUrl,
    dataDir,
    db,
    ensureDbSchema,
    eventBus,
    getStoredPackRecord,
    githubRepo,
    log,
    tenants,
  } = ctx;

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

  const projectTelemetry = createRealProjectTelemetryService({ workspaceRoot: process.cwd(), db });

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
      id: `act_${crypto.randomUUID().slice(0, 8)}`,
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
    };
    store.activityLog.unshift(record);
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
    return fromEnd ? merged.slice(-limit) : merged.slice(0, limit);
  }

  function mergeApprovalsPreferSettled(localList, remoteList) {
    const rank = (a) => {
      if (!a) return 0;
      if (a.executionStatus === 'executed') return 4;
      if (a.status === 'approved' || a.status === 'rejected') return 3;
      if (a.executionStatus === 'executing') return 2;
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
    return [...map.values()]
      .sort((a, b) => String(b?.createdAtIso || '').localeCompare(String(a?.createdAtIso || '')))
      .slice(0, 40);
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
    const mustReload = fresh || Boolean(previousStore?._remoteDirty);
    if (previousStore && (!mustReload || !db || typeof db.prepare !== 'function')) return previousStore;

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

  async function persistTenant(tenantId, store, changedCommand = null) {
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
        for (let attempt = 0; attempt < 3 && !persisted; attempt += 1) {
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
              } catch {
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
          const fallbackStamp = `${new Date().toISOString()}#${crypto.randomUUID().slice(0, 6)}`;
          await db
            .prepare('UPDATE office_platform_tenants SET state_json = ?, updated_at = ? WHERE tenant_id = ?')
            .run(JSON.stringify(buildStateObj(store)), fallbackStamp, tenantId);
          store._dbUpdatedAt = fallbackStamp;
        }

        if (changedCommand) {
          const existingCmd = await db
            .prepare('SELECT id FROM office_platform_commands WHERE id = ?')
            .get(changedCommand.id);
          const payloadJson = JSON.stringify(buildCommandPayload(changedCommand));
          if (existingCmd) {
            await db
              .prepare(
                'UPDATE office_platform_commands SET payload_json = ?, status = ?, acked_at = ?, ack_result = ? WHERE id = ?'
              )
              .run(
                payloadJson,
                changedCommand.status,
                changedCommand.ackedAtIso,
                changedCommand.ackResult,
                changedCommand.id
              );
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
      } catch (err) {
        serverLog.warn('db_persistence_warning', err);
        // non-fatal DB persistence warning
      }
      return;
    }

    if (dataDir) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        const file = path.join(dataDir, `tenant-${tenantId}.json`);
        fs.writeFileSync(file, JSON.stringify(buildStateObj(store)));
      } catch (err) {
        serverLog.warn('disk_persistence_warning', err);
        // non-fatal disk persistence warning
      }
    }
  }

  function writeSseFrame(store, eventName, payload) {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of store.subscribers) {
      try {
        res.write(frame);
      } catch (err) {
        store.subscribers.delete(res);
        log.warn('sse_write_failed', err, { event: eventName, tenantId: store.tenantId });
      }
    }
  }

  function broadcastSse(store, eventName, payload) {
    writeSseFrame(store, eventName, payload);
    if (store.tenantId) void eventBus.publish(store.tenantId, eventName, payload);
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

  return { resolveAgentMeta, projectTelemetry, recordActivity, getTenantStore, persistTenant, writeSseFrame, broadcastSse, appendAudit, updateIntegration };
}
