/**
 * Routes: signed 1-click directive approval (confirmation page, POST approve, email links).
 */
import express from 'express';
import crypto from 'node:crypto';
import { deliverResendEmail } from '../../scripts/send-founder-briefing-email.mjs';
import { resolveChairmanRecipient } from '../devHqReportMailer.js';
import { consumeDistributedRateLimit } from '../rateLimitStore.js';
import {
  ensureDevHqTables,
  extractClientIp,
  isRateBucketExhausted,
  resolveDevHqAccessTier,
  scrubTelemetryText,
  verifyConstantTimeToken,
} from './devHqShared.js';

export function registerDirectiveApprovalRoutes(router, ctx) {
  const {
    db,
    env,
    fetchImpl,
    resolveOptionalSessionUser,
  } = ctx;

  function resolveApprovalSecret(runtimeEnv) {
    const configured = String(
      runtimeEnv.DEV_HQ_APPROVAL_SIGNING_SECRET ||
        runtimeEnv.DEV_HQ_CHAIRMAN_TOKEN ||
        runtimeEnv.CBT_APPROVAL_SECRET ||
        runtimeEnv.SESSION_SECRET ||
        ''
    ).trim();
    if (configured.length >= 24) return configured;
    const nodeEnv = String(runtimeEnv.NODE_ENV || process.env.NODE_ENV || '').trim().toLowerCase();
    const isCloudRun = Boolean(String(runtimeEnv.K_SERVICE || process.env.K_SERVICE || '').trim());
    if (!isCloudRun && (nodeEnv === 'test' || nodeEnv === 'development')) {
      return 'dev-local-ain-talk-approval-secret-do-not-use-in-prod';
    }
    return '';
  }

  function signAinTalkApprovalToken(directiveId, expMs, runtimeEnv) {
    const secret = resolveApprovalSecret(runtimeEnv);
    if (secret.length < 24) return '';
    return crypto
      .createHmac('sha256', secret)
      .update(`ain-talk-approve-v1:${directiveId}:${expMs}`)
      .digest('hex');
  }

  function verifyAinTalkApprovalToken(directiveId, sig, exp, runtimeEnv) {
    const secret = resolveApprovalSecret(runtimeEnv);
    if (secret.length < 24) return false;
    const expMs = Number(exp);
    if (!Number.isFinite(expMs) || expMs < Date.now()) return false;
    const expected = signAinTalkApprovalToken(directiveId, expMs, runtimeEnv);
    if (!expected) return false;
    return verifyConstantTimeToken(String(sig || '').trim(), expected);
  }

  function buildAinTalkApprovalUrl(directiveId, runtimeEnv) {
    const base = String(runtimeEnv.PUBLIC_APP_URL || 'https://ainvtry.com').replace(/\/+$/, '');
    const expMs = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const sig = signAinTalkApprovalToken(directiveId, expMs, runtimeEnv);
    if (!sig) return null;
    return `${base}/api/dev-hq/ain-talk/directives/${directiveId}/approve?sig=${encodeURIComponent(sig)}&exp=${expMs}`;
  }

  function sanitizeDevHqRepoSlug(raw) {
    const trimmed = String(raw || '').trim();
    return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed) && !trimmed.includes('..')
      ? trimmed
      : 'RaymandooMoon/Ainventory';
  }

  function applyStrictDevHqApprovalHeaders(res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
    );
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }

  function isSameOriginApprovalRequest(req, runtimeEnv) {
    const secFetchSite = String(req.headers?.['sec-fetch-site'] || '').trim().toLowerCase();
    if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return false;
    }
    const rawOrigin = String(req.headers?.origin || '').trim();
    const rawReferer = String(req.headers?.referer || '').trim();
    const candidate = rawOrigin || rawReferer;
    if (!candidate) {
      return secFetchSite === 'same-origin';
    }
    try {
      const candidateOrigin = new URL(candidate).origin.toLowerCase();
      const publicUrl = String(runtimeEnv.PUBLIC_APP_URL || 'https://ainvtry.com').trim();
      const publicOrigin = new URL(publicUrl).origin.toLowerCase();
      if (candidateOrigin === publicOrigin) return true;
      const requestHost = String(req.headers?.host || '').trim().toLowerCase();
      if (requestHost) {
        const forwardedProto = String(req.headers?.['x-forwarded-proto'] || '')
          .split(',')[0]
          .trim()
          .toLowerCase();
        const reqProto = forwardedProto === 'https' || req.secure ? 'https' : 'http';
        if (candidateOrigin === `${reqProto}://${requestHost}`) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function escapeHtmlSafe(raw) {
    return String(raw ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function sendAinTalkApprovalEmail({
    directiveId,
    roomId,
    responderName,
    responderRoleKo,
    bodyKo,
    replyKo,
    approvalUrl,
    env: runtimeEnv,
    fetchImpl: customFetch,
  }) {
    const apiKey = String(runtimeEnv.RESEND_API_KEY || '').trim();
    if (!apiKey) return { delivered: false, reason: 'RESEND_API_KEY_NOT_CONFIGURED' };
    const to = resolveChairmanRecipient(runtimeEnv);
    const from = String(runtimeEnv.HQ_REPORT_FROM_EMAIL || 'iNVTRY HQ <hq@ainvtry.com>').trim();
    const subject = `[iNVTRY AIN Talk 승인 요청 #${directiveId}] ${String(bodyKo || '').slice(0, 46)}`;
    const html = `<!doctype html><html lang="ko"><body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;color:#1d1d1f;">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;border:1px solid #e5e5ea;padding:24px;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#6e6e73;">iNVTRY AIN Talk · 1클릭 개발 승인 요청 (#${directiveId})</p>
        <h2 style="margin:0 0 14px;font-size:18px;line-height:1.4;color:#18181b;">의장님 지시 건 개발 실행을 승인하시겠습니까?</h2>
        <div style="background:#f5f5f7;border-radius:12px;padding:14px;margin-bottom:14px;font-size:14px;line-height:1.6;">
          <div style="font-size:11px;font-weight:700;color:#6e6e73;margin-bottom:4px;">대화방: ${escapeHtmlSafe(roomId)}</div>
          <div>${escapeHtmlSafe(bodyKo)}</div>
        </div>
        <div style="background:#fafafa;border-left:3px solid #18181b;padding:10px 12px;margin-bottom:18px;font-size:13px;line-height:1.55;color:#3a3a3c;">
          <strong>${escapeHtmlSafe(responderName)} (${escapeHtmlSafe(responderRoleKo)})</strong>: ${escapeHtmlSafe(replyKo)}
        </div>
        <a href="${escapeHtmlSafe(approvalUrl)}" style="display:inline-block;background:#18181b;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:9999px;">승인 페이지 열기 (1클릭 실행)</a>
        <p style="margin:14px 0 0;font-size:11.5px;color:#86868b;">본 링크는 7일간 유효하며, 확인 페이지에서 버튼을 직접 누르기 전까지 배포가 실행되지 않습니다.</p>
      </div>
    </body></html>`;
    const text = `iNVTRY AIN Talk 승인 요청 (#${directiveId})\n대화방: ${roomId}\n지시: ${bodyKo}\n${responderName}: ${replyKo}\n승인 링크: ${approvalUrl}`;
    try {
      const result = await deliverResendEmail({
        resendApiKey: apiKey,
        fromEmail: from,
        toEmail: to,
        subject,
        html,
        text,
        fetchImpl: customFetch,
      });
      return { delivered: Boolean(result?.sent || result?.ok), reason: result?.reason || null };
    } catch (err) {
      return { delivered: false, reason: err instanceof Error ? err.message : 'RESEND_ERROR' };
    }
  }

  const approvalFormParser = express.urlencoded({ extended: false, limit: '16kb' });

  // Read-only 1-click confirmation page (Gmail prefetcher safe, zero inline <script>)
  router.get('/dev-hq/ain-talk/directives/:id/approve', async (req, res) => {
    applyStrictDevHqApprovalHeaders(res);
    await ensureDevHqTables(db);
    const ip = extractClientIp(req);
    if (db) {
      const [ipRate, globalRate, failLocked, globalFailLocked] = await Promise.all([
        consumeDistributedRateLimit(db, `devhq-approve-get:ip:${ip}`, {
          maxCount: 30,
          windowMs: 10 * 60 * 1000,
        }),
        consumeDistributedRateLimit(db, 'devhq-approve-get:global', {
          maxCount: 120,
          windowMs: 10 * 60 * 1000,
        }),
        isRateBucketExhausted(db, `devhq-approve-fail:${ip}`, 10),
        isRateBucketExhausted(db, 'devhq-approve-fail:global', 50),
      ]);
      if (!ipRate.allowed || !globalRate.allowed || failLocked || globalFailLocked) {
        return res
          .status(429)
          .type('html')
          .send('<!doctype html><html lang="ko"><body style="font-family:sans-serif;padding:32px;"><h2>요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.</h2></body></html>');
      }
    }

    const directiveId = Number(req.params.id);
    const sig = String(req.query?.sig || '').trim();
    const exp = String(req.query?.exp || '').trim();

    if (!Number.isInteger(directiveId) || directiveId <= 0 || !verifyAinTalkApprovalToken(directiveId, sig, exp, env)) {
      if (db) {
        await Promise.all([
          consumeDistributedRateLimit(db, `devhq-approve-fail:${ip}`, {
            maxCount: 10,
            windowMs: 10 * 60 * 1000,
          }),
          consumeDistributedRateLimit(db, 'devhq-approve-fail:global', {
            maxCount: 50,
            windowMs: 10 * 60 * 1000,
          }),
        ]);
      }
      return res
        .status(403)
        .type('html')
        .send('<!doctype html><html lang="ko"><body style="font-family:sans-serif;padding:32px;"><h2>유효하지 않거나 만료된 승인 링크입니다.</h2></body></html>');
    }

    const row = await db
      .prepare('SELECT id, room_id, body_ko, created_at FROM dev_hq_ain_talk_messages WHERE id = ? AND sender_kind = \'chairman\'')
      .get(directiveId);
    if (!row) {
      return res
        .status(404)
        .type('html')
        .send('<!doctype html><html lang="ko"><body style="font-family:sans-serif;padding:32px;"><h2>지시 메시지를 찾을 수 없습니다.</h2></body></html>');
    }

    const actionUrl = `/api/dev-hq/ain-talk/directives/${directiveId}/approve`;
    return res
      .status(200)
      .type('html')
      .send(`<!doctype html><html lang="ko"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>AIN Talk 개발 승인 #${directiveId}</title></head>
      <body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;color:#1d1d1f;">
        <main style="max-width:540px;margin:24px auto;background:#ffffff;border-radius:20px;border:1px solid #e5e5ea;padding:24px;box-shadow:0 12px 32px rgba(0,0,0,0.08);">
          <p style="margin:0 0 6px;font-size:12px;font-weight:700;color:#6e6e73;">iNVTRY · AIN Talk 지시 #${directiveId} (${escapeHtmlSafe(row.room_id)})</p>
          <h1 style="margin:0 0 14px;font-size:20px;color:#18181b;">자율 개발 파이프라인을 승인할까요?</h1>
          <div style="background:#f5f5f7;border-radius:14px;padding:14px;margin-bottom:16px;font-size:14px;line-height:1.6;">${escapeHtmlSafe(row.body_ko)}</div>
          <form method="POST" action="${actionUrl}">
            <input type="hidden" name="sig" value="${escapeHtmlSafe(sig)}"/>
            <input type="hidden" name="exp" value="${escapeHtmlSafe(exp)}"/>
            <label style="display:block;font-size:12px;font-weight:700;margin-bottom:6px;">실행 모드</label>
            <select name="approval_mode" style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid #d1d1d6;margin-bottom:12px;font-size:14px;">
              <option value="auto_deploy">검증 통과 시 자동 배포 (auto_deploy)</option>
              <option value="pr_only">PR만 생성 후 검토 (pr_only)</option>
            </select>
            <label style="display:block;font-size:12px;font-weight:700;margin-bottom:6px;">추가 지시사항 (선택)</label>
            <textarea name="chairman_note" rows="3" placeholder="추가로 강조할 사항이 있으면 적어주세요..." style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #d1d1d6;margin-bottom:16px;font-size:14px;"></textarea>
            <button type="submit" style="width:100%;padding:13px 18px;border:none;border-radius:9999px;background:#18181b;color:#ffffff;font-size:15px;font-weight:700;cursor:pointer;">승인하고 자율 개발 실행</button>
          </form>
        </main>
      </body></html>`);
  });

  // POST execution endpoint: verifies HMAC token or Chairman auth, enforces CSRF/rate-limit, claims row atomically, and dispatches GitHub Actions
  router.post('/dev-hq/ain-talk/directives/:id/approve', approvalFormParser, async (req, res) => {
    applyStrictDevHqApprovalHeaders(res);
    await ensureDevHqTables(db);
    const ip = extractClientIp(req);
    if (db) {
      const [ipRate, globalRate, failLocked, globalFailLocked] = await Promise.all([
        consumeDistributedRateLimit(db, `devhq-approve-post:ip:${ip}`, {
          maxCount: 20,
          windowMs: 10 * 60 * 1000,
        }),
        consumeDistributedRateLimit(db, 'devhq-approve-post:global', {
          maxCount: 60,
          windowMs: 10 * 60 * 1000,
        }),
        isRateBucketExhausted(db, `devhq-approve-fail:${ip}`, 10),
        isRateBucketExhausted(db, 'devhq-approve-fail:global', 50),
      ]);
      if (!ipRate.allowed || !globalRate.allowed || failLocked || globalFailLocked) {
        return res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        });
      }
    }

    const directiveId = Number(req.params.id);
    const sig = String(req.body?.sig || req.query?.sig || '').trim();
    const exp = String(req.body?.exp || req.query?.exp || '').trim();
    const access = await resolveDevHqAccessTier(req, { db, env, resolveOptionalSessionUser });

    const viaEmailLink =
      Number.isInteger(directiveId) &&
      directiveId > 0 &&
      verifyAinTalkApprovalToken(directiveId, sig, exp, env);
    const authorized = viaEmailLink || access.authenticated;

    if (!authorized) {
      if (db) {
        await Promise.all([
          consumeDistributedRateLimit(db, `devhq-approve-fail:${ip}`, {
            maxCount: 10,
            windowMs: 10 * 60 * 1000,
          }),
          consumeDistributedRateLimit(db, 'devhq-approve-fail:global', {
            maxCount: 50,
            windowMs: 10 * 60 * 1000,
          }),
        ]);
      }
      return res.status(403).json({
        ok: false,
        code: 'APPROVAL_AUTH_REQUIRED',
        error: '유효한 승인 서명 또는 의장 인증이 필요합니다.',
      });
    }

    if (!Number.isInteger(directiveId) || directiveId <= 0) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_DIRECTIVE_ID',
        error: '유효한 지시 번호가 아닙니다.',
      });
    }

    // CSRF protection for cookie-authenticated inline approvals (H-4, LOW-1)
    if (!viaEmailLink && access.via !== 'chairman_token') {
      if (!req.is('application/json') || !isSameOriginApprovalRequest(req, env)) {
        return res.status(403).json({
          ok: false,
          code: 'CSRF_CHECK_FAILED',
          error: '보안 검증에 실패했습니다. 동일 출처 JSON 요청만 허용됩니다.',
        });
      }
    }

    const row = await db
      .prepare('SELECT id, room_id, body_ko, is_private FROM dev_hq_ain_talk_messages WHERE id = ? AND sender_kind = \'chairman\'')
      .get(directiveId);
    if (!row) {
      return res.status(404).json({ ok: false, code: 'DIRECTIVE_NOT_FOUND', error: '지시 메시지를 찾을 수 없습니다.' });
    }

    const approvalMode = String(req.body?.approval_mode || req.body?.approvalMode || 'auto_deploy').trim() === 'pr_only' ? 'pr_only' : 'auto_deploy';
    const chairmanNote = scrubTelemetryText(req.body?.chairman_note ?? req.body?.chairmanNote, 500)
      .replace(/[`$"\\;|&<>]/g, '')
      .trim();
    const forceRetry = req.body?.forceRetry === true && access.authenticated;
    const nowMs = Date.now();
    const sourceLabelKo = viaEmailLink && !access.authenticated ? '이메일' : 'AIN Talk';

    // Atomic DB claim BEFORE external GitHub Actions dispatch to eliminate TOCTOU race (H-2)
    let claimed = false;
    if (forceRetry) {
      await db
        .prepare(
          `INSERT INTO dev_hq_ain_talk_directive_runs (message_id, status, summary_ko, commit_sha, processed_at_ms)
           VALUES (?, 'dispatching', ?, '', ?)
           ON CONFLICT(message_id) DO UPDATE SET
             status = 'dispatching',
             summary_ko = excluded.summary_ko,
             processed_at_ms = excluded.processed_at_ms`
        )
        .run(directiveId, `의장님 ${sourceLabelKo} 승인 실행 중 (${approvalMode})`, nowMs);
      claimed = true;
    } else {
      const insertClaim = await db
        .prepare(
          `INSERT INTO dev_hq_ain_talk_directive_runs (message_id, status, summary_ko, commit_sha, processed_at_ms)
           VALUES (?, 'dispatching', ?, '', ?)
           ON CONFLICT(message_id) DO NOTHING`
        )
        .run(directiveId, `의장님 ${sourceLabelKo} 승인 실행 중 (${approvalMode})`, nowMs);
      if (Number(insertClaim?.changes || 0) > 0) {
        claimed = true;
      } else {
        const retryClaim = await db
          .prepare(
            `UPDATE dev_hq_ain_talk_directive_runs
             SET status = 'dispatching', summary_ko = ?, processed_at_ms = ?
             WHERE message_id = ? AND status IN ('failed', 'approved_pending_token')`
          )
          .run(`의장님 ${sourceLabelKo} 재시도 실행 중 (${approvalMode})`, nowMs, directiveId);
        claimed = Number(retryClaim?.changes || 0) > 0;
      }
    }

    if (!claimed) {
      const existingRun = await db
        .prepare('SELECT status FROM dev_hq_ain_talk_directive_runs WHERE message_id = ?')
        .get(directiveId);
      if (req.accepts('html') && !req.is('application/json')) {
        return res
          .status(200)
          .type('html')
          .send(`<!doctype html><html lang="ko"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>이미 승인됨</title></head>
          <body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;color:#1d1d1f;">
            <main style="max-width:520px;margin:32px auto;background:#ffffff;border-radius:20px;border:1px solid #e5e5ea;padding:24px;">
              <h1 style="margin:0 0 10px;font-size:20px;">이미 승인된 지시입니다 (#${directiveId})</h1>
              <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">중복 실행을 방지하기 위해 추가 워크플로우를 실행하지 않았습니다.</p>
              <a href="https://ainvtry.com/dev-office" style="display:inline-block;padding:10px 18px;border-radius:9999px;background:#18181b;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">사옥(/dev-office)으로 돌아가기</a>
            </main>
          </body></html>`);
      }
      return res.status(200).json({
        ok: true,
        directiveId,
        approvalMode,
        alreadyApproved: true,
        status: existingRun?.status || 'approved_dispatched',
        workflowDispatched: false,
        dispatchReason: 'ALREADY_APPROVED',
      });
    }

    const dispatchToken = String(env.GITHUB_ACTIONS_DISPATCH_TOKEN || env.GITHUB_TOKEN || '').trim();
    const repoSlug = sanitizeDevHqRepoSlug(env.GITHUB_REPOSITORY);
    let workflowDispatched = false;
    let dispatchReason = null;

    if (dispatchToken) {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), 12_000);
      try {
        const ghRes = await fetchImpl(
          `https://api.github.com/repos/${repoSlug}/actions/workflows/ain-talk-approved-dev-deploy.yml/dispatches`,
          {
            method: 'POST',
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${dispatchToken}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'X-GitHub-Api-Version': '2022-11-28',
              'User-Agent': 'iNVTRY-AIN-Talk-Approval/1.0',
            },
            body: JSON.stringify({
              ref: 'main',
              inputs: {
                directive_id: String(directiveId),
                approval_mode: approvalMode,
                chairman_note: chairmanNote,
              },
            }),
          }
        );
        workflowDispatched = ghRes.ok || ghRes.status === 204;
        if (!workflowDispatched) dispatchReason = `HTTP_${ghRes.status}`;
      } catch (err) {
        dispatchReason = err?.name === 'AbortError' ? 'DISPATCH_TIMEOUT' : 'DISPATCH_ERROR';
      } finally {
        clearTimeout(timeoutHandle);
      }
    } else {
      dispatchReason = 'MISSING_GITHUB_DISPATCH_TOKEN';
    }

    const finalRunStatus = workflowDispatched
      ? 'approved_dispatched'
      : dispatchReason === 'MISSING_GITHUB_DISPATCH_TOKEN'
        ? 'approved_pending_token'
        : 'failed';
    const summaryText = workflowDispatched
      ? `의장님 ${sourceLabelKo} 승인 완료 (${approvalMode})`
      : dispatchReason === 'MISSING_GITHUB_DISPATCH_TOKEN'
        ? `의장님 ${sourceLabelKo} 승인 기록됨 — 배포 토큰 대기 (${approvalMode})`
        : `의장님 ${sourceLabelKo} 승인 호출 실패 — 재시도 가능 (${dispatchReason})`;

    await db
      .prepare(
        `UPDATE dev_hq_ain_talk_directive_runs
         SET status = ?, summary_ko = ?, processed_at_ms = ?
         WHERE message_id = ?`
      )
      .run(finalRunStatus, summaryText, nowMs, directiveId);

    const statusKo = workflowDispatched
      ? `의장님 ${sourceLabelKo} 승인 확인(#${directiveId} · ${approvalMode}) — 자율 개발 파이프라인을 시작했습니다.`
      : dispatchReason === 'MISSING_GITHUB_DISPATCH_TOKEN'
        ? `의장님 ${sourceLabelKo} 승인을 기록했습니다(#${directiveId} · ${approvalMode}) — 자동 호출 토큰 연결 후 실행됩니다.`
        : `의장님 ${sourceLabelKo} 승인 후 자동 호출에 실패했습니다(#${directiveId} · ${dispatchReason}) — 재시도할 수 있습니다.`;
    const statusEn = workflowDispatched
      ? `Chairman approval confirmed via ${sourceLabelKo} (#${directiveId} · ${approvalMode}) — autonomous pipeline started.`
      : dispatchReason === 'MISSING_GITHUB_DISPATCH_TOKEN'
        ? `Chairman approval saved via ${sourceLabelKo} (#${directiveId} · ${approvalMode}) — awaiting dispatch token.`
        : `Dispatch failed after Chairman approval (#${directiveId} · ${dispatchReason}) — retry available.`;

    // Always persist approval confirmation privately (is_private = 1) so directive IDs/modes never leak to Tier-1 (H-1)
    await db
      .prepare(
        `INSERT INTO dev_hq_ain_talk_messages
         (room_id, sender_id, sender_name, sender_role_ko, sender_kind, recipient_id, body_ko, body_en, is_private, created_at_ms)
         VALUES (?, 'exec-ceo', 'Anchor', 'CEO', 'employee', 'chairman', ?, ?, 1, ?)`
      )
      .run(row.room_id, statusKo, statusEn, nowMs);

    if (req.accepts('html') && !req.is('application/json')) {
      return res
        .status(200)
        .type('html')
        .send(`<!doctype html><html lang="ko"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>승인 완료</title></head>
        <body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;color:#1d1d1f;">
          <main style="max-width:520px;margin:32px auto;background:#ffffff;border-radius:20px;border:1px solid #e5e5ea;padding:24px;">
            <h1 style="margin:0 0 10px;font-size:20px;color:#16a34a;">✓ 승인 처리 완료</h1>
            <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">${escapeHtmlSafe(statusKo)}</p>
            <a href="https://ainvtry.com/dev-office" style="display:inline-block;padding:10px 18px;border-radius:9999px;background:#18181b;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;">사옥(/dev-office)으로 돌아가기</a>
          </main>
        </body></html>`);
    }

    return res.status(200).json({
      ok: true,
      directiveId,
      approvalMode,
      status: finalRunStatus,
      workflowDispatched,
      dispatchReason,
    });
  });

  return { buildAinTalkApprovalUrl, sendAinTalkApprovalEmail };
}
