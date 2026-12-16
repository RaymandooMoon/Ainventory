/**
 * Routes: /dev HQ state, minutes, chairman commands and agent telemetry sessions.
 */
import { getCbtDailyHealthStats } from '../cbtFeedbackService.js';
import { dispatchDualChannelReportEmail, validateDualChannelReportPayload } from '../devHqReportMailer.js';
import { consumeDistributedRateLimit } from '../rateLimitStore.js';
import { createServerLogger } from '../serverLogger.js';
import {
  ALLOWED_COMMAND_TYPES,
  ALLOWED_TARGET_WINGS,
  ALLOWED_TELEMETRY_ACTIONS,
  ALLOWED_TELEMETRY_SOURCES,
  CHARTER_PATH,
  ROSTER_PATH,
  collectRealCompanyOperations,
  ensureDevHqTables,
  loadAllMinutesFiles,
  loadPendingSecretsCountsSafe,
  projectTier1PublicMinutes,
  projectTier1PublicState,
  readJsonFileSafe,
  resolveDevHqAccessTier,
  scrubTelemetryText,
  verifyConstantTimeToken,
} from './devHqShared.js';

const serverLog = createServerLogger('devHqRouter');

export function registerDevHqStateRoutes(router, ctx) {
  const {
    db,
    env,
    fetchImpl,
    resolveOptionalSessionUser,
  } = ctx;

  router.get('/dev-hq/state', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    await ensureDevHqTables(db);

    const charter = readJsonFileSafe(CHARTER_PATH, {});
    const roster = readJsonFileSafe(ROSTER_PATH, {});
    const basePublic = projectTier1PublicState({ charter, roster });
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    const liveOperations = await collectRealCompanyOperations({
      db,
      env,
      fetchImpl,
      isChairman: Boolean(access.authenticated),
    });

    if (!access.authenticated) {
      return res.json({
        ...basePublic,
        liveOperations,
      });
    }

    let cbtStats = null;
    try {
      cbtStats = await getCbtDailyHealthStats(db, {});
    } catch {
      cbtStats = null;
    }

    let recentCommands = [];
    try {
      recentCommands = await db
        .prepare(
          `SELECT id, command_type, target_wing, directive, report_channel, issued_by_email, email_dispatched, created_at
           FROM dev_hq_chairman_commands
           ORDER BY id DESC
           LIMIT 10`
        )
        .all();
    } catch {
      recentCommands = [];
    }

    const secretsSummary = loadPendingSecretsCountsSafe();

    return res.json({
      ...basePublic,
      liveOperations,
      tier: 'chairman',
      chairmanAuthenticated: true,
      chairmanSession: {
        actorEmail: access.actorEmail,
        authMethod: access.via,
      },
      chairmanLedger: {
        uscpaMarginGuardTargetPct: 65,
        proMonthlyPlanNetEstimateKrw: 6053,
        proYearlyMonthlyEqNetEstimateKrw: 4313,
        freeTierDailyVtonCap: 3,
        proTierMonthlyVtonCap: 60,
        cbtFeedbackSummary: cbtStats
          ? {
              totalOpen: Number(cbtStats.openCount ?? cbtStats.totalOpen ?? 0),
              p0Open: Number(cbtStats.p0OpenCount ?? cbtStats.criticalOpen ?? 0),
            }
          : { totalOpen: 0, p0Open: 0 },
        secretsReadiness: secretsSummary,
        recentChairmanCommands: recentCommands,
      },
    });
  });

  router.get('/dev-hq/minutes', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const rawMinutes = loadAllMinutesFiles();
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });

    if (!access.authenticated) {
      return res.json({
        ok: true,
        tier: 'public_investor',
        minutes: projectTier1PublicMinutes(rawMinutes),
      });
    }

    return res.json({
      ok: true,
      tier: 'chairman',
      minutes: rawMinutes,
    });
  });

  router.post('/dev-hq/chairman-command', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);

    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    if (!access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: 'Byungoh Moon 의장님 전용 관제 권한이 필요합니다.',
      });
    }

    if (db) {
      const cmdRl = await consumeDistributedRateLimit(
        db,
        `devhq-cmd:${access.actorEmail || 'chairman'}`,
        { maxCount: 15, windowMs: 10 * 60 * 1000 }
      );
      if (cmdRl && cmdRl.allowed === false) {
        return res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: '잠시 후 다시 시도해 주세요.',
        });
      }
    }

    const rawCmdType = String(req.body?.commandType || 'STRATEGIC_DIRECTIVE').trim();
    const commandType = ALLOWED_COMMAND_TYPES.has(rawCmdType)
      ? rawCmdType
      : 'STRATEGIC_DIRECTIVE';
    const rawWing = String(req.body?.targetWing || 'ALL_WINGS').trim();
    if (!ALLOWED_TARGET_WINGS.has(rawWing)) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_TARGET_WING',
        error: '허용되지 않은 대상 부문입니다.',
      });
    }
    const targetWing = rawWing;
    const directive = String(req.body?.directive || '')
      .replace(/\p{Cc}+/gu, ' ')
      .trim();
    const reportChannel = String(req.body?.reportChannel || 'CEO_DIRECT_REPORT').trim();
    const sendEmailNow = Boolean(req.body?.sendEmailNow);

    if (!directive || directive.length > 500) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_DIRECTIVE',
        error: '의장 지시사항은 1~500자 이내로 입력해 주세요.',
      });
    }

    const reportCheck = validateDualChannelReportPayload({
      channel: reportChannel,
      headline: `의장 하달 지시 접수 (${targetWing})`,
      summaryLines: [directive],
      aroAuditAttestation:
        reportChannel === 'ALL_HANDS_MINUTES_REPORT'
          ? { auditor: 'Claire "Mirror" Seo (ARO · 1.5x)', sodCompliance: true }
          : null,
    });
    if (!reportCheck.ok) {
      return res.status(400).json(reportCheck);
    }

    let emailResult = null;
    if (sendEmailNow) {
      try {
        emailResult = await dispatchDualChannelReportEmail(
          {
            channel: reportChannel,
            headline: `의장 지시 집행 착수 보고 (${targetWing})`,
            summaryLines: [
              `전달 지시: ${directive}`,
              `집행 구분: ${commandType}`,
              '전 임직원 시뮬레이션 보드 및 회의록 원장에 즉시 반영되었습니다.',
            ],
            quorumSummary: '18.0x / 18.0x',
            aroAuditAttestation:
              reportChannel === 'ALL_HANDS_MINUTES_REPORT'
                ? { auditor: 'Claire "Mirror" Seo (ARO · 1.5x)', sodCompliance: true }
                : null,
          },
          { env, fetchImpl }
        );
      } catch {
        emailResult = {
          ok: true,
          delivered: false,
          dryRun: false,
          reason: 'DELIVERY_FAILED',
          channel: reportChannel,
        };
      }
    }

    const inserted = await db
      .prepare(
        `INSERT INTO dev_hq_chairman_commands
         (command_type, target_wing, directive, report_channel, issued_by_email, email_dispatched)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        commandType,
        targetWing,
        directive,
        reportChannel,
        access.actorEmail,
        emailResult?.delivered ? 1 : 0
      );

    return res.status(201).json({
      ok: true,
      commandId: Number(inserted?.lastInsertRowid || 0),
      commandType,
      targetWing,
      directive,
      reportChannel,
      emailResult,
    });
  });

  // Real-time Agent & MCP Telemetry Ingest Endpoint (RES-006 ~ RES-008, CISA Fail-Closed)
  router.post('/dev-hq/agent-telemetry', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);

    const configuredTelemetryToken = String(env.DEV_HQ_AGENT_TELEMETRY_TOKEN || '').trim();
    const configuredChairmanToken = String(env.DEV_HQ_CHAIRMAN_TOKEN || '').trim();
    const headerToken = String(req.headers?.['x-agent-telemetry-token'] || '').trim();
    const authHeader = String(req.headers?.authorization || '').trim();
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const providedToken = headerToken || bearerToken;

    const tokenValid =
      (configuredTelemetryToken.length >= 24 &&
        verifyConstantTimeToken(providedToken, configuredTelemetryToken)) ||
      (configuredChairmanToken.length >= 24 &&
        verifyConstantTimeToken(providedToken, configuredChairmanToken));

    if (!tokenValid) {
      return res.status(403).json({
        ok: false,
        code: 'TELEMETRY_AUTH_REQUIRED',
        error: '유효한 에이전트 텔레메트리 인증 토큰이 필요합니다.',
      });
    }

    if (db) {
      const rl = await consumeDistributedRateLimit(db, 'devhq-telemetry:global', {
        maxCount: 120,
        windowMs: 10 * 60 * 1000,
      });
      if (rl && rl.allowed === false) {
        return res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: '텔레메트리 요청 한도를 초과했습니다.',
        });
      }
    }

    const sessionId = String(req.body?.sessionId || '')
      .replace(/[^a-zA-Z0-9._:-]/g, '')
      .slice(0, 64);
    const action = String(req.body?.action || 'START').trim().toUpperCase();
    const source = String(req.body?.source || 'AGENT_TASK').trim().toUpperCase();

    if (!sessionId || !ALLOWED_TELEMETRY_ACTIONS.has(action) || !ALLOWED_TELEMETRY_SOURCES.has(source)) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_TELEMETRY_PAYLOAD',
        error: '유효하지 않은 텔레메트리 요청 형식입니다.',
      });
    }

    const nowMs = Date.now();
    if (action === 'COMPLETE') {
      await db
        .prepare(
          `UPDATE dev_hq_live_sessions
           SET status = 'COMPLETED', updated_at_ms = ?, expires_at_ms = ?
           WHERE session_id = ?`
        )
        .run(nowMs, nowMs, sessionId);
      return res.status(200).json({ ok: true, sessionId, status: 'COMPLETED' });
    }

    const rawActors = Array.isArray(req.body?.actorIds) ? req.body.actorIds : [];
    const actorIds = rawActors
      .map((id) => String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32))
      .filter(Boolean)
      .slice(0, 8);
    if (actorIds.length === 0) {
      return res.status(400).json({
        ok: false,
        code: 'ACTOR_IDS_REQUIRED',
        error: '최소 1명 이상의 담당자 ID가 필요합니다.',
      });
    }

    const collaboratorId = req.body?.collaboratorId
      ? String(req.body.collaboratorId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)
      : null;
    const ttlSec = Math.min(300, Math.max(30, Number(req.body?.ttlSec) || 180));
    const expiresAtMs = nowMs + ttlSec * 1000;

    const titlePublicKo =
      scrubTelemetryText(req.body?.titlePublicKo, 64) || '부서 실무 자동화 작업 수행 중';
    const titlePublicEn =
      scrubTelemetryText(req.body?.titlePublicEn, 64) || 'Department live task in progress';
    const detailChairmanKo =
      scrubTelemetryText(req.body?.detailKo || req.body?.titlePublicKo, 120) || titlePublicKo;
    const detailChairmanEn =
      scrubTelemetryText(req.body?.detailEn || req.body?.titlePublicEn, 120) || titlePublicEn;

    // A delayed heartbeat must never reopen a completed session or announce a new start.
    if (action === 'HEARTBEAT') {
      const result = await db.prepare(
        `UPDATE dev_hq_live_sessions
         SET updated_at_ms = ?, expires_at_ms = ?,
             detail_chairman_ko = COALESCE(?, detail_chairman_ko),
             detail_chairman_en = COALESCE(?, detail_chairman_en)
         WHERE session_id = ? AND status = 'ACTIVE'`
      ).run(
        nowMs, expiresAtMs,
        req.body?.detailKo ? detailChairmanKo : null,
        req.body?.detailEn ? detailChairmanEn : null,
        sessionId
      );
      if (!result.changes) return res.status(200).json({ ok: true, sessionId, status: 'INACTIVE' });
      return res.status(200).json({
        ok: true, sessionId, status: 'ACTIVE', actorIds, expiresAt: new Date(expiresAtMs).toISOString(),
      });
    }

    await db
      .prepare(
        `INSERT INTO dev_hq_live_sessions
         (session_id, actor_ids_json, collaborator_id, source, status,
          title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
          updated_at_ms, expires_at_ms)
         VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           actor_ids_json = excluded.actor_ids_json,
           collaborator_id = excluded.collaborator_id,
           source = excluded.source,
           status = 'ACTIVE',
           title_public_ko = excluded.title_public_ko,
           title_public_en = excluded.title_public_en,
           detail_chairman_ko = excluded.detail_chairman_ko,
           detail_chairman_en = excluded.detail_chairman_en,
           updated_at_ms = excluded.updated_at_ms,
           expires_at_ms = excluded.expires_at_ms`
      )
      .run(
        sessionId,
        JSON.stringify(actorIds),
        collaboratorId,
        source,
        titlePublicKo,
        titlePublicEn,
        detailChairmanKo,
        detailChairmanEn,
        nowMs,
        expiresAtMs
      );

    // Mirror real-time task start into AIN Talk room stream
    try {
      const leadId = actorIds[0] || 'exec-cto';
      const roomId = leadId === 'dept-cto-stitch'
        ? 'design'
        : leadId.startsWith('dept-cto-') || leadId === 'exec-cto'
          ? 'product'
          : 'all-hands';
      const roster = readJsonFileSafe(ROSTER_PATH, { executives: [], departments: [] });
      const execMatch = (roster.executives || []).find((e) => e.id === leadId);
      const deptMatch = (roster.departments || []).find((d) => d.id === leadId);
      const senderName = execMatch?.nickname || deptMatch?.headNickname || 'Forge';
      const senderRoleKo = execMatch?.office || deptMatch?.nameKo || 'CTO';
      await db
        .prepare(
          `INSERT INTO dev_hq_ain_talk_messages
           (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, created_at_ms)
           VALUES (?, ?, ?, ?, 'employee', ?, ?, ?, 0, ?)`
        )
        .run(
          roomId,
          leadId,
          senderName,
          senderRoleKo,
          collaboratorId || 'ALL',
          `${titlePublicKo} 작업을 시작했습니다.`,
          `Started: ${titlePublicEn}`,
          nowMs
        );
    } catch (err) {
      serverLog.warn('message_log_failed', err);
      // Non-fatal if message log fails
    }

    return res.status(200).json({
      ok: true,
      sessionId,
      status: 'ACTIVE',
      actorIds,
      expiresAt: new Date(expiresAtMs).toISOString(),
    });
  });
}
