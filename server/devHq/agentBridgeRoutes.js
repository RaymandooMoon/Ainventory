/**
 * Routes: token-guarded agent bridge (pending directive inbox and completion replies).
 */
import { dispatchDualChannelReportEmail } from '../devHqReportMailer.js';
import { ensureDevHqTables, scrubTelemetryText, verifyConstantTimeToken } from './devHqShared.js';

export function registerAgentBridgeRoutes(router, ctx) {
  const {
    AIN_TALK_ALLOWED_ROOMS,
    db,
    env,
    fetchImpl,
  } = ctx;

  function isAgentBridgeAuthorized(req) {
    const providedToken = String(
      req.headers?.['x-agent-telemetry-token'] ||
        req.headers?.['x-chairman-token'] ||
        (String(req.headers?.authorization || '').startsWith('Bearer ')
          ? String(req.headers.authorization).slice(7)
          : '')
    ).trim();
    const configuredTelemetryToken = String(env.DEV_HQ_AGENT_TELEMETRY_TOKEN || '').trim();
    const configuredChairmanToken = String(env.DEV_HQ_CHAIRMAN_TOKEN || '').trim();
    return Boolean(
      (configuredTelemetryToken && verifyConstantTimeToken(providedToken, configuredTelemetryToken)) ||
        (configuredChairmanToken && verifyConstantTimeToken(providedToken, configuredChairmanToken))
    );
  }

  // Autonomous Agent Bridge: read pending Chairman AIN Talk directives (CISA token-guarded)
  router.get('/dev-hq/ain-talk/agent-inbox', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    if (!isAgentBridgeAuthorized(req)) {
      return res.status(403).json({
        ok: false,
        code: 'AGENT_BRIDGE_AUTH_REQUIRED',
        error: '유효한 에이전트 브릿지 인증 토큰이 필요합니다.',
      });
    }

    const statusFilter = String(req.query?.status || 'pending').trim().toLowerCase();
    let rows = [];
    try {
      const sql =
        statusFilter === 'all'
          ? `SELECT m.id, m.room_id, m.sender_id, m.sender_name, m.recipient_id, m.body_ko, m.body_en, m.is_private, m.created_at_ms, m.created_at,
                    r.status AS run_status, r.commit_sha, r.processed_at_ms
             FROM dev_hq_ain_talk_messages m
             LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
             WHERE m.sender_kind = 'chairman'
             ORDER BY m.created_at_ms ASC, m.id ASC
             LIMIT 100`
          : `SELECT m.id, m.room_id, m.sender_id, m.sender_name, m.recipient_id, m.body_ko, m.body_en, m.is_private, m.created_at_ms, m.created_at,
                    r.status AS run_status, r.commit_sha, r.processed_at_ms
             FROM dev_hq_ain_talk_messages m
             LEFT JOIN dev_hq_ain_talk_directive_runs r ON r.message_id = m.id
             WHERE m.sender_kind = 'chairman' AND r.message_id IS NULL
             ORDER BY m.created_at_ms ASC, m.id ASC
             LIMIT 100`;
      rows = await db.prepare(sql).all();
    } catch {
      rows = [];
    }

    return res.json({
      ok: true,
      count: rows.length,
      directives: rows.map((r) => ({
        id: Number(r.id),
        roomId: r.room_id,
        recipientId: r.recipient_id || null,
        bodyKo: r.body_ko,
        bodyEn: r.body_en,
        isPrivate: Boolean(r.is_private),
        createdAtMs: Number(r.created_at_ms || 0),
        createdAt: r.created_at,
        status: r.run_status || 'pending',
        commitSha: r.commit_sha || '',
      })),
    });
  });

  // Autonomous Agent Bridge: post completion reply into AIN Talk, mark directives done, and optionally email Chairman
  router.post('/dev-hq/ain-talk/agent-reply', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    if (!isAgentBridgeAuthorized(req)) {
      return res.status(403).json({
        ok: false,
        code: 'AGENT_BRIDGE_AUTH_REQUIRED',
        error: '유효한 에이전트 브릿지 인증 토큰이 필요합니다.',
      });
    }

    const roomId = String(req.body?.roomId || 'ceo-dm').trim();
    if (!AIN_TALK_ALLOWED_ROOMS.has(roomId)) {
      return res.status(400).json({ ok: false, code: 'INVALID_ROOM_ID', error: '유효하지 않은 대화방입니다.' });
    }
    const bodyKo = scrubTelemetryText(req.body?.bodyKo, 1500);
    const bodyEn = scrubTelemetryText(req.body?.bodyEn || bodyKo, 1500);
    if (!bodyKo) {
      return res.status(400).json({ ok: false, code: 'EMPTY_MESSAGE', error: '회신 내용이 비어 있습니다.' });
    }

    const senderId = String(req.body?.senderId || 'exec-ceo').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'exec-ceo';
    const senderName = scrubTelemetryText(req.body?.senderName || 'Anchor', 32) || 'Anchor';
    const senderRoleKo = scrubTelemetryText(req.body?.senderRoleKo || 'CEO', 32) || 'CEO';
    const commitSha = String(req.body?.commitSha || '').replace(/[^a-fA-F0-9]/g, '').slice(0, 40);
    // Directive completion reports are always addressed to Chairman and must never expose internal commits/summaries to Tier-1 (HIGH-1)
    const isPrivate = 1;
    const nowMs = Date.now();

    const rawIds = Array.isArray(req.body?.directiveMessageIds)
      ? req.body.directiveMessageIds
      : req.body?.directiveMessageId
        ? [req.body.directiveMessageId]
        : [];
    const directiveIds = rawIds.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0);

    const inserted = await db
      .prepare(
        `INSERT INTO dev_hq_ain_talk_messages
         (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, created_at_ms)
         VALUES (?, ?, ?, ?, 'employee', 'chairman', ?, ?, ?, ?)`
      )
      .run(roomId, senderId, senderName, senderRoleKo, bodyKo, bodyEn, isPrivate, nowMs);

    for (const msgId of directiveIds) {
      await db
        .prepare(
          `INSERT INTO dev_hq_ain_talk_directive_runs (message_id, status, summary_ko, commit_sha, processed_at_ms)
           VALUES (?, 'completed', ?, ?, ?)
           ON CONFLICT(message_id) DO UPDATE SET
             status = 'completed',
             summary_ko = excluded.summary_ko,
             commit_sha = excluded.commit_sha,
             processed_at_ms = excluded.processed_at_ms`
        )
        .run(msgId, bodyKo.slice(0, 300), commitSha, nowMs);
    }

    let emailDispatched = false;
    let emailError = null;
    if (req.body?.sendEmail === true) {
      try {
        const subjectTitle =
          scrubTelemetryText(req.body?.emailSubject, 120) || 'AIN Talk 의장님 지시 처리 및 배포 완료 보고';
        const summaryLines = [
          `처리 채널: AIN Talk (${roomId})`,
          ...(commitSha ? [`배포 커밋: ${commitSha}`] : []),
          ...bodyKo
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 10),
        ];
        const delivery = await dispatchDualChannelReportEmail(
          {
            channel: 'CEO_DIRECT_REPORT',
            headline: subjectTitle,
            summaryLines,
          },
          { env, fetchImpl }
        );
        emailDispatched = Boolean(delivery?.delivered);
        if (!emailDispatched) emailError = delivery?.reason || 'SKIPPED';
      } catch (err) {
        emailError = err instanceof Error ? err.message : 'EMAIL_DISPATCH_FAILED';
      }
    }

    return res.status(201).json({
      ok: true,
      messageId: Number(inserted?.lastInsertRowid || 0),
      markedDirectiveIds: directiveIds,
      emailDispatched,
      emailError,
    });
  });
}
