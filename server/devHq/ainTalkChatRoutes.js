/**
 * Routes: AIN Talk chairman chat (message history, send, SSE stream) with rate limits.
 */
import {
  A2UI_OPS_CATALOG_ID,
  buildAinTalkA2uiMessages,
  sanitizeAinTalkA2uiForTier,
  scrubTier1PublicText,
  splitBilingualExecutiveReply,
} from '../a2uiOpsBuilder.js';
import { getServerGeminiClient } from '../geminiClient.js';
import { consumeDistributedRateLimit } from '../rateLimitStore.js';
import { createServerLogger } from '../serverLogger.js';
import {
  ROSTER_PATH,
  ensureDevHqTables,
  extractClientIp,
  readJsonFileSafe,
  resolveDevHqAccessTier,
  scrubTelemetryText,
} from './devHqShared.js';

const serverLog = createServerLogger('devHqRouter');

export function registerAinTalkChatRoutes(router, ctx) {
  const {
    buildAinTalkApprovalUrl,
    db,
    env,
    fetchImpl,
    resolveOptionalSessionUser,
    sendAinTalkApprovalEmail,
  } = ctx;

  const AIN_TALK_PRIVATE_ROOMS = new Set(['finance', 'audit', 'ceo-dm']);
  const AIN_TALK_ALLOWED_ROOMS = new Set([
    'all-hands',
    'product',
    'design',
    'finance',
    'audit',
    'ceo-dm',
  ]);
  const ROOM_DEFAULT_RESPONDER = {
    'all-hands': { id: 'exec-ceo', name: 'Anchor', roleKo: 'CEO' },
    product: { id: 'exec-cto', name: 'Forge', roleKo: 'CTO' },
    design: { id: 'dept-cto-stitch', name: 'Prism', roleKo: '디자인' },
    finance: { id: 'dept-ceo-finance', name: 'Ledger', roleKo: '재무' },
    audit: { id: 'exec-aro', name: 'Mirror', roleKo: 'ARO' },
    'ceo-dm': { id: 'exec-ceo', name: 'Anchor', roleKo: 'CEO' },
  };

  router.get('/dev-hq/ain-talk/messages', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    const roomFilter = String(req.query?.roomId || '').trim();

    if (roomFilter && !AIN_TALK_ALLOWED_ROOMS.has(roomFilter)) {
      return res.status(400).json({ ok: false, code: 'INVALID_ROOM_ID', error: '존재하지 않는 대화방입니다.' });
    }
    if (roomFilter && AIN_TALK_PRIVATE_ROOMS.has(roomFilter) && !access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: '의장 로그인 후 열람할 수 있는 비공개 대화방입니다.',
      });
    }

    let rows = [];
    /** @type {Map<string, string>} */
    const directiveStatusMap = new Map();
    if (db && typeof db.prepare === 'function') {
      try {
        if (roomFilter) {
          rows = await db
            .prepare(
              access.authenticated
                ? `SELECT id, room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, a2ui_messages_json, created_at_ms, created_at
                   FROM dev_hq_ain_talk_messages
                   WHERE room_id = ?
                   ORDER BY created_at_ms DESC, id DESC
                   LIMIT 80`
                : `SELECT id, room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, a2ui_messages_json, created_at_ms, created_at
                   FROM dev_hq_ain_talk_messages
                   WHERE room_id = ? AND is_private = 0 AND sender_kind != 'chairman' AND room_id NOT IN ('finance', 'audit', 'ceo-dm')
                   ORDER BY created_at_ms DESC, id DESC
                   LIMIT 80`
            )
            .all(roomFilter);
        } else {
          rows = await db
            .prepare(
              access.authenticated
                ? `SELECT id, room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, a2ui_messages_json, created_at_ms, created_at
                   FROM dev_hq_ain_talk_messages
                   ORDER BY created_at_ms DESC, id DESC
                   LIMIT 120`
                : `SELECT id, room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, a2ui_messages_json, created_at_ms, created_at
                   FROM dev_hq_ain_talk_messages
                   WHERE is_private = 0 AND sender_kind != 'chairman' AND room_id NOT IN ('finance', 'audit', 'ceo-dm')
                   ORDER BY created_at_ms DESC, id DESC
                   LIMIT 120`
            )
            .all();
        }
        if (access.authenticated) {
          const runRows = await db
            .prepare('SELECT message_id, status FROM dev_hq_ain_talk_directive_runs ORDER BY processed_at_ms DESC LIMIT 120')
            .all();
          for (const rr of runRows) {
            directiveStatusMap.set(String(rr.message_id), String(rr.status || 'completed'));
          }
        }
      } catch {
        rows = [];
      }
    }

    return res.json({
      ok: true,
      chairmanAuthenticated: Boolean(access.authenticated),
      a2uiCatalogId: A2UI_OPS_CATALOG_ID,
      messages: rows.reverse().map((r) => {
        let parsedA2ui = [];
        if (typeof r.a2ui_messages_json === 'string' && r.a2ui_messages_json.trim()) {
          try {
            parsedA2ui = JSON.parse(r.a2ui_messages_json);
          } catch {
            parsedA2ui = [];
          }
        }
        const linkedDirectiveId = parsedA2ui?.[0]?.createSurface?.dataModel?.approval?.directiveId;
        const directiveStatus = linkedDirectiveId
          ? directiveStatusMap.get(String(linkedDirectiveId)) || null
          : null;
        const safeA2ui = sanitizeAinTalkA2uiForTier(parsedA2ui, {
          authenticated: Boolean(access.authenticated),
          isPrivate: Boolean(r.is_private),
          roomId: r.room_id,
          directiveStatus,
        });
        const isChairmanAddressed = String(r.recipient_id || '').trim().toLowerCase() === 'chairman';
        const validatedAttachment = access.authenticated
          ? sanitizeAinTalkAttachment(r.attachment_url, r.attachment_name, r.attachment_mime)
          : { url: null, name: null, mime: null };
        const bodyKo = access.authenticated
          ? r.body_ko
          : isChairmanAddressed
            ? `${r.sender_role_ko || '담당'} 부서에서 공개 채널 요청을 검토하고 있습니다.`
            : scrubTier1PublicText(r.body_ko);
        const bodyEn = access.authenticated
          ? r.body_en
          : isChairmanAddressed
            ? `${r.sender_name || 'Team'} is reviewing an active workspace update.`
            : scrubTier1PublicText(r.body_en);
        return {
          id: Number(r.id),
          roomId: r.room_id,
          senderId: r.sender_id,
          senderName: r.sender_name,
          senderRoleKo: r.sender_role_ko || '',
          senderKind: r.sender_kind || 'employee',
          recipientId: access.authenticated ? r.recipient_id || null : isChairmanAddressed ? null : r.recipient_id || null,
          bodyKo,
          bodyEn,
          isPrivate: Boolean(r.is_private),
          attachmentUrl: validatedAttachment.url,
          attachmentName: validatedAttachment.name,
          attachmentMime: validatedAttachment.mime,
          ...(safeA2ui.length > 0 ? { a2uiMessages: safeA2ui } : {}),
          createdAtMs: Number(r.created_at_ms || 0),
          createdAt: r.created_at,
        };
      }),
    });
  });

  function sanitizeAinTalkAttachment(rawUrl, rawName) {
    const url = String(rawUrl || '').trim();
    if (!url) return { url: null, name: null, mime: null };
    if (url.length > 680_000) return { url: null, name: null, mime: null };
    const match = url.match(
      /^data:(image\/(?:png|jpeg|jpg|webp|gif)|application\/pdf|text\/(?:plain|markdown|csv)|application\/json);base64,[A-Za-z0-9+/=]+$/i
    );
    if (!match) return { url: null, name: null, mime: null };
    const name = scrubTelemetryText(rawName, 120) || 'attachment';
    const mime = match[1].toLowerCase();
    return { url, name, mime };
  }

  async function executeAinTalkChairmanTurn({
    roomId,
    rawBody,
    attachment,
    requestApprovalEmail,
    lang = 'ko',
  }) {
    const nowMs = Date.now();
    const isPrivate = AIN_TALK_PRIVATE_ROOMS.has(roomId) ? 1 : 0;

    // Resolve @Mention target or fall back to room lead responder
    const roster = readJsonFileSafe(ROSTER_PATH, { executives: [], departments: [] });
    const allStaff = [
      ...(roster.executives || []).map((e) => ({
        id: e.id,
        name: e.nickname,
        roleKo: e.office,
        avatarStyle: e.character?.avatarStyle || null,
        appearanceChoiceKo: e.character?.appearanceChoiceKo || '',
      })),
      ...(roster.departments || []).map((d) => ({
        id: d.id,
        name: d.headNickname,
        roleKo: d.nameKo,
        avatarStyle: d.character?.avatarStyle || null,
        appearanceChoiceKo: d.character?.appearanceChoiceKo || '',
      })),
    ];
    const mentionMatch = rawBody.match(/@([A-Za-z0-9_-]{2,20})/);
    const mentionedStaff = mentionMatch
      ? allStaff.find((s) => s.name.toLowerCase() === mentionMatch[1].toLowerCase())
      : null;
    const baseResponder = mentionedStaff || ROOM_DEFAULT_RESPONDER[roomId] || ROOM_DEFAULT_RESPONDER['all-hands'];
    const responderProfile = allStaff.find((s) => s.id === baseResponder.id) || baseResponder;
    const responder = {
      ...baseResponder,
      avatarStyle: responderProfile.avatarStyle || null,
      appearanceChoiceKo: responderProfile.appearanceChoiceKo || '',
    };

    const chairInsert = await db
      .prepare(
        `INSERT INTO dev_hq_ain_talk_messages
         (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, attachment_url, attachment_name, attachment_mime, created_at_ms)
         VALUES (?, 'chairman', '의장님', 'Chairman', 'chairman', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        roomId,
        responder.id,
        rawBody,
        rawBody,
        isPrivate,
        attachment.url,
        attachment.name,
        attachment.mime,
        nowMs
      );

    // Fetch recent room context for Gemini AI executive brain
    let recentHistory = [];
    try {
      const histRows = await db
        .prepare(
          `SELECT sender_name, sender_role_ko, body_ko
           FROM dev_hq_ain_talk_messages
           WHERE room_id = ?
           ORDER BY created_at_ms DESC, id DESC
           LIMIT 8`
        )
        .all(roomId);
      recentHistory = histRows.reverse();
    } catch {
      recentHistory = [];
    }

    const fallbackKo = `확인했습니다, 의장님. "${rawBody.slice(0, 48)}${rawBody.length > 48 ? '…' : ''}" 건 바로 검토해 실행 큐에 접수했습니다.`;
    const fallbackEn = `Understood, Chairman. Queued "${rawBody.slice(0, 48)}${rawBody.length > 48 ? '...' : ''}" for immediate execution.`;
    let replyKo = fallbackKo;
    let replyEn = fallbackEn;
    let aiPowered = false;
    let modelUsed = null;

    const isTestEnv = String(env.NODE_ENV || process.env.NODE_ENV || '').toLowerCase() === 'test';
    const ceoPrimaryModel = String(env.DEV_HQ_CEO_MODEL || 'gemini-4-neon').trim();
    const execPrimaryModel = String(env.DEV_HQ_EXEC_MODEL || 'gemini-4-hydrogen').trim();
    const candidateModels =
      responder.id === 'exec-ceo'
        ? [ceoPrimaryModel, execPrimaryModel, 'gemini-3.1-flash-lite']
        : [execPrimaryModel, 'gemini-3.1-flash-lite'];
    const uniqueCandidateModels = [...new Set(candidateModels.filter(Boolean))];

    if (!isTestEnv) {
      const aiClient = getServerGeminiClient();
      if (aiClient) {
        const historyText = recentHistory
          .map((h) => `${h.sender_name}(${h.sender_role_ko || 'staff'}): ${h.body_ko}`)
          .join('\n');
        const appearanceMemoryBlock = responder.appearanceChoiceKo
          ? [
              '\n[나의 외형과 내가 이 모습을 직접 고른 이유 (의장님이 외형/옷차림 이유를 물어보시면 아래 기억을 바탕으로 1인칭으로 자연스럽게 답변하세요)]',
              responder.avatarStyle
                ? `- 외형 요소: 헤어(${responder.avatarStyle.hairStyle}/${responder.avatarStyle.hairTone}), 액세서리(${responder.avatarStyle.accessory}), 복장(${responder.avatarStyle.outfit})`
                : '',
              `- 내가 고른 이유: ${responder.appearanceChoiceKo}`,
            ]
              .filter(Boolean)
              .join('\n')
          : '';
        const prompt = [
          `당신은 iNVTRY(Ainventory)의 ${responder.name} (${responder.roleKo})입니다.`,
          `현재 AIN Talk "${roomId}" 대화방에서 의장님(Byungoh Moon, 100% 주주)과 대화 중입니다.`,
          '규칙:',
          '- 자연스럽고 간결한 비즈니스 메신저 톤으로 한국어와 영어를 각각 2문장 이내로 작성하세요.',
          '- 반드시 아래 두 줄 형식으로만 답하세요:',
          'KO: <자연스러운 한국어 답변>',
          'EN: <concise English reply>',
          '- 마크다운 제목(#), 장황한 서론, 과장된 표현은 쓰지 마세요.',
          appearanceMemoryBlock,
          historyText ? `\n[최근 대화]\n${historyText}` : '',
          `\n[의장님 최신 메시지]\n${rawBody}`,
        ].join('\n');

        for (const modelName of uniqueCandidateModels) {
          try {
            const aiResult = await Promise.race([
              aiClient.models.generateContent({
                model: modelName,
                contents: prompt,
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error('AI_TIMEOUT')), 9000)),
            ]);
            const generated = String(aiResult?.text || '').trim().slice(0, 1400);
            if (generated) {
              const split = splitBilingualExecutiveReply(generated, { fallbackKo, fallbackEn });
              replyKo = split.replyKo;
              replyEn = split.replyEn;
              aiPowered = true;
              modelUsed = modelName;
              break;
            }
          } catch {
            // Try next fallback model
          }
        }
      }
    }

    const directiveId = Number(chairInsert?.lastInsertRowid || 0);
    const a2uiMessages = buildAinTalkA2uiMessages({
      roomId,
      responder,
      directiveId,
      rawBody,
      replyKo,
      replyEn,
      accessTier: 'chairman',
      approvalStatus: 'pending',
      isPrivate: Boolean(isPrivate),
      lang: lang === 'en' ? 'en' : 'ko',
    });
    const a2uiJson = a2uiMessages.length > 0 ? JSON.stringify(a2uiMessages) : null;

    const replyInsert = await db
      .prepare(
        `INSERT INTO dev_hq_ain_talk_messages
         (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, a2ui_messages_json, created_at_ms)
         VALUES (?, ?, ?, ?, 'employee', 'chairman', ?, ?, ?, ?, ?)`
      )
      .run(
        roomId,
        responder.id,
        responder.name,
        responder.roleKo,
        replyKo,
        replyEn,
        isPrivate,
        a2uiJson,
        nowMs + 250
      );

    // Wake up responder on the live /dev floor for 120s
    try {
      const sessionId = `aintalk-${roomId}-${nowMs}`;
      await db
        .prepare(
          `INSERT INTO dev_hq_live_sessions
           (session_id, actor_ids_json, collaborator_id, source, status,
            title_public_ko, title_public_en, detail_chairman_ko, detail_chairman_en,
            updated_at_ms, expires_at_ms)
           VALUES (?, ?, 'exec-ceo', 'CHAIRMAN_DIRECTIVE', 'ACTIVE', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          sessionId,
          JSON.stringify([responder.id]),
          'AIN Talk 의장님 지시 처리 중',
          'Handling Chairman message via AIN Talk',
          rawBody.slice(0, 120),
          rawBody.slice(0, 120),
          nowMs,
          nowMs + 120_000
        );
    } catch (err) {
      serverLog.warn('ain_talk_task_log_failed', err);
    }

    let approvalEmailSent = false;
    let approvalUrl = null;

    if (requestApprovalEmail && directiveId > 0) {
      approvalUrl = buildAinTalkApprovalUrl(directiveId, env);
      if (approvalUrl) {
        const sent = await sendAinTalkApprovalEmail({
          directiveId,
          roomId,
          responderName: responder.name,
          responderRoleKo: responder.roleKo,
          bodyKo: rawBody,
          replyKo,
          approvalUrl,
          env,
          fetchImpl,
        });
        approvalEmailSent = sent.delivered;
      }
    }

    return {
      aiPowered,
      modelUsed,
      approvalEmailSent,
      approvalUrl,
      a2uiCatalogId: A2UI_OPS_CATALOG_ID,
      a2uiMessages,
      message: {
        id: directiveId,
        roomId,
        senderId: 'chairman',
        senderName: '의장님',
        senderRoleKo: 'Chairman',
        senderKind: 'chairman',
        recipientId: responder.id,
        bodyKo: rawBody,
        bodyEn: rawBody,
        isPrivate: Boolean(isPrivate),
        attachmentUrl: attachment.url,
        attachmentName: attachment.name,
        attachmentMime: attachment.mime,
        createdAtMs: nowMs,
      },
      reply: {
        id: Number(replyInsert?.lastInsertRowid || 0),
        roomId,
        senderId: responder.id,
        senderName: responder.name,
        senderRoleKo: responder.roleKo,
        senderKind: 'employee',
        recipientId: 'chairman',
        bodyKo: replyKo,
        bodyEn: replyEn,
        isPrivate: Boolean(isPrivate),
        ...(a2uiMessages.length > 0 ? { a2uiMessages } : {}),
        createdAtMs: nowMs + 250,
      },
    };
  }

  async function enforceAinTalkSendRateLimit(req, access) {
    if (!db) return { allowed: true };
    const ip = extractClientIp(req);
    const actorKey = String(access?.actorEmail || 'chairman').toLowerCase().slice(0, 80);
    const [ipRate, actorRate] = await Promise.all([
      consumeDistributedRateLimit(db, `devhq-aintalk-send:ip:${ip}`, {
        maxCount: 40,
        windowMs: 5 * 60 * 1000,
      }),
      consumeDistributedRateLimit(db, `devhq-aintalk-send:actor:${actorKey}`, {
        maxCount: 60,
        windowMs: 5 * 60 * 1000,
      }),
    ]);
    return { allowed: Boolean(ipRate.allowed && actorRate.allowed) };
  }

  router.post('/dev-hq/ain-talk/messages', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    if (!access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: 'AIN Talk 메시지 전송은 의장 로그인 후 이용할 수 있습니다.',
      });
    }

    const rate = await enforceAinTalkSendRateLimit(req, access);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      });
    }

    const roomId = String(req.body?.roomId || 'all-hands').trim();
    const attachment = sanitizeAinTalkAttachment(
      req.body?.attachmentUrl,
      req.body?.attachmentName,
      req.body?.attachmentMime
    );
    const rawBody =
      scrubTelemetryText(req.body?.body, 1000) ||
      (attachment.name ? `[첨부 파일] ${attachment.name}` : '');
    if (!AIN_TALK_ALLOWED_ROOMS.has(roomId)) {
      return res.status(400).json({ ok: false, code: 'INVALID_ROOM_ID', error: '유효하지 않은 대화방입니다.' });
    }
    if (!rawBody) {
      return res.status(400).json({ ok: false, code: 'EMPTY_MESSAGE', error: '메시지를 입력해 주세요.' });
    }

    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';
    const turn = await executeAinTalkChairmanTurn({
      roomId,
      rawBody,
      attachment,
      requestApprovalEmail: req.body?.requestApprovalEmail === true,
      lang,
    });

    const isTestEnv = String(env.NODE_ENV || process.env.NODE_ENV || '').toLowerCase() === 'test';
    const { approvalUrl, ...safeTurn } = turn;
    return res.status(201).json({
      ok: true,
      ...safeTurn,
      ...(isTestEnv && approvalUrl ? { approvalUrl } : {}),
    });
  });

  // Wave 2 A2UI 1.0 SSE streaming route for `/dev` AIN Talk (UPM-OPS-05, Tier-2 Chairman guarded)
  router.post('/dev-hq/ain-talk/stream', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    await ensureDevHqTables(db);
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });
    if (!access.authenticated) {
      return res.status(403).json({
        ok: false,
        code: 'CHAIRMAN_AUTH_REQUIRED',
        error: 'AIN Talk 스트리밍 전송은 의장 로그인 후 이용할 수 있습니다.',
      });
    }

    const rate = await enforceAinTalkSendRateLimit(req, access);
    if (!rate.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
      });
    }

    const roomId = String(req.body?.roomId || 'all-hands').trim();
    const attachment = sanitizeAinTalkAttachment(
      req.body?.attachmentUrl,
      req.body?.attachmentName,
      req.body?.attachmentMime
    );
    const rawBody =
      scrubTelemetryText(req.body?.body, 1000) ||
      (attachment.name ? `[첨부 파일] ${attachment.name}` : '');
    if (!AIN_TALK_ALLOWED_ROOMS.has(roomId)) {
      return res.status(400).json({ ok: false, code: 'INVALID_ROOM_ID', error: '유효하지 않은 대화방입니다.' });
    }
    if (!rawBody) {
      return res.status(400).json({ ok: false, code: 'EMPTY_MESSAGE', error: '메시지를 입력해 주세요.' });
    }

    const lang = String(req.body?.lang || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-A2UI-Catalog', A2UI_OPS_CATALOG_ID);
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const writeEvent = (eventName, payload) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      writeEvent('meta', {
        roomId,
        a2uiCatalogId: A2UI_OPS_CATALOG_ID,
        tier: 'chairman',
      });

      const turn = await executeAinTalkChairmanTurn({
        roomId,
        rawBody,
        attachment,
        requestApprovalEmail: req.body?.requestApprovalEmail === true,
        lang,
      });

      const streamText = lang === 'en' ? turn.reply.bodyEn : turn.reply.bodyKo;
      for (let i = 0; i < streamText.length; i += 36) {
        writeEvent('text_delta', { delta: streamText.slice(i, i + 36) });
      }
      for (const a2uiEnvelope of turn.a2uiMessages || []) {
        writeEvent('a2ui', a2uiEnvelope);
      }
      writeEvent('done', {
        ok: true,
        aiPowered: turn.aiPowered,
        modelUsed: turn.modelUsed,
        approvalEmailSent: turn.approvalEmailSent,
        a2uiCatalogId: A2UI_OPS_CATALOG_ID,
        message: turn.message,
        reply: turn.reply,
      });
    } catch (err) {
      console.error(
        '[dev-hq/ain-talk/stream] unexpected failure:',
        err instanceof Error ? err.message : 'UNKNOWN_ERROR'
      );
      writeEvent('error', {
        ok: false,
        code: 'AIN_TALK_STREAM_ERROR',
        error: lang === 'en'
          ? 'Temporary error while processing your message.'
          : '메시지 처리 중 일시적인 오류가 발생했습니다.',
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  return { AIN_TALK_ALLOWED_ROOMS };
}
