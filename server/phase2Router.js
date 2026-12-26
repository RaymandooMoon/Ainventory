/**
 * server/phase2Router.js
 * ---------------------------------------------------------------------------
 * Modular Express API route registration for Phase 2 — Always-On Closet AI:
 *  - `GET  /api/ai/status`              (OpenRouter PKCE + Managed Credits + MCP summary)
 *  - `POST /api/ai/openrouter/start`    (Track A 1-Click OpenRouter PKCE URL)
 *  - `POST /api/ai/openrouter/exchange` (Exchange PKCE code -> AES-256-GCM encrypted key)
 *  - `PATCH /api/ai/openrouter/model`   (Update preferred OpenRouter model)
 *  - `DELETE /api/ai/openrouter`        (Disconnect & wipe encrypted key)
 *  - `POST /api/ai/closet-chat`         (Always-On Closet AI conversational stylist + A2UI 1.0)
 *  - `POST /api/ai/closet-chat/stream`  (Always-On Closet AI SSE A2UI 1.0 stream)
 *  - `GET  /api/ai/closet-chat/sessions`      (List saved Closet AI chat sessions)
 *  - `GET  /api/ai/closet-chat/sessions/:id`  (Load saved Closet AI session messages)
 *  - `DELETE /api/ai/closet-chat/sessions/:id`(Delete a saved Closet AI session)
 *  - `POST /api/ai/mcp/authorize`       (Approve OAuth 2.1 PKCE consent for ChatGPT/Claude MCP)
 *  - `GET  /api/ai/mcp/clients`         (List connected external AI clients)
 *  - `DELETE /api/ai/mcp/clients/:id`   (Revoke external AI client token)
 */

import { ATELIER_CATALOG_ID } from './a2uiClosetBuilder.js';
import {
  decryptUserOpenRouterKey,
  disconnectOpenRouter,
  exchangeOpenRouterPkceCode,
  getUserAiConnectionSummary,
  issueOpenRouterPkceSession,
  updateOpenRouterPreferredModel,
} from './aiCredentialService.js';
import {
  AI_CONSENT_REQUIRED_CODE,
  AI_CONSENT_REQUIRED_STATUS,
  buildAiConsentRequiredBody,
  hasLiveAiProcessingConsent,
} from './aiProcessingConsent.js';
import {
  deleteClosetAiSession,
  getClosetAiSessionWithMessages,
  listClosetAiSessions,
  runAlwaysOnClosetChat,
  streamAlwaysOnClosetChat,
} from './closetAiChatService.js';
import { getAuthorizedClosetsForUser } from './closetService.js';
import {
  consumeMcpConsentRequest,
  getMcpConsentRequest,
  issueMcpAuthorizationCode,
  listUserMcpTokens,
  revokeUserMcpToken,
} from './mcpRemoteServer.js';
import { getProgressionSnapshot } from './progressionService.js';
import { SITE_DEMO_ROLE_CODE } from './rbac.js';

export function registerPhase2Routes(
  router,
  {
    db,
    requireStrictUserAuth,
    checkRateLimit = null,
    resolvePublicOrigin = (req) => `${req.protocol}://${req.get('host')}`,
    fetchImpl = globalThis.fetch,
  }
) {
  const rejectSiteDemo = (req, res, next) => {
    if (req.user?.role === SITE_DEMO_ROLE_CODE) {
      return res.status(403).json({
        ok: false,
        code: 'SITE_DEMO_FORBIDDEN',
        error: '사이트 데모 계정에서는 AI 연동 기능을 사용할 수 없습니다. 회원 로그인 후 이용해 주세요.',
      });
    }
    return next();
  };

  const enforceRate = (bucket, maxPerWindow) => async (req, res, next) => {
    if (typeof checkRateLimit !== 'function') return next();
    const outcome = await Promise.resolve(
      checkRateLimit(`phase2:${bucket}:${req.user?.id || req.ip || 'anon'}`, maxPerWindow)
    );
    if (outcome && !outcome.allowed) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec: outcome.retryAfterSec,
        error: `요청이 너무 많습니다. ${outcome.retryAfterSec}초 후 다시 시도해 주세요.`,
      });
    }
    return next();
  };

  // 1. Unified Always-On AI status (Track A + Managed Credits + Track D MCP)
  router.get('/ai/status', requireStrictUserAuth, rejectSiteDemo, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    let bonusMonthlyAiCredits = 0;
    try {
      const prog = await getProgressionSnapshot(db, req.user.id);
      bonusMonthlyAiCredits = prog.activePerks?.bonusMonthlyAiCredits || 0;
    } catch {
      bonusMonthlyAiCredits = 0;
    }

    const [summary, mcpClients] = await Promise.all([
      getUserAiConnectionSummary(db, {
        userId: req.user.id,
        subscriptionTier: req.user.subscriptionTier || req.user.subscription_tier || 'free',
        role: req.user.role || 'member',
        bonusMonthlyAiCredits,
      }),
      listUserMcpTokens(db, req.user.id),
    ]);

    const origin = resolvePublicOrigin(req);
    return res.json({
      ok: true,
      ...summary,
      mcp: {
        endpointUrl: `${origin}/mcp`,
        connectedClients: mcpClients,
      },
    });
  });

  // 2. Track A: OpenRouter 1-Click OAuth PKCE start (pinned to canonical server origin)
  router.post(
    '/ai/openrouter/start',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('or_start', 20),
    async (req, res) => {
      const origin = resolvePublicOrigin(req);
      const callbackUrl = String(req.body?.callbackUrl || `${origin}/app`).trim();
      const outcome = await issueOpenRouterPkceSession(db, {
        userId: req.user.id,
        callbackUrl,
        allowedOrigin: origin,
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(outcome);
    }
  );

  // 3. Track A: OpenRouter PKCE code exchange -> AES-256-GCM encrypted key
  router.post(
    '/ai/openrouter/exchange',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('or_exchange', 20),
    async (req, res) => {
      const outcome = await exchangeOpenRouterPkceCode(db, {
        userId: req.user.id,
        stateId: req.body?.stateId,
        code: req.body?.code,
        fetchImpl,
      });
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(outcome);
    }
  );

  // 4. Track A: Update preferred OpenRouter model
  router.patch(
    '/ai/openrouter/model',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('or_model', 30),
    async (req, res) => {
      const outcome = await updateOpenRouterPreferredModel(db, req.user.id, req.body?.modelId);
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      return res.status(200).json(outcome);
    }
  );

  // 5. Track A: Disconnect & wipe encrypted OpenRouter key
  router.delete(
    '/ai/openrouter',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('or_disconnect', 20),
    async (req, res) => {
      await disconnectOpenRouter(db, req.user.id);
      return res.status(200).json({ ok: true });
    }
  );

  // 6. Always-On 옷장 AI Chat (strict closetKey authorization — 403 on cross-tenant access)
  router.post(
    '/ai/closet-chat',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('closet_chat', 30),
    async (req, res) => {
      const requestedCloset = String(req.body?.closetKey || '').trim();
      const authz = await getAuthorizedClosetsForUser(db, req.user, req.user.role);
      if (requestedCloset && !authz.allReadable.includes(requestedCloset)) {
        return res.status(403).json({
          ok: false,
          code: 'CLOSET_FORBIDDEN',
          error: '접근 권한이 없는 옷장입니다.',
        });
      }
      const closetKey =
        requestedCloset || authz.realClosets?.[0] || req.user.defaultCloset;

      const outcome = await runAlwaysOnClosetChat(db, {
        user: req.user,
        closetKey,
        sessionId: req.body?.sessionId || null,
        message: req.body?.message,
        history: req.body?.history,
        weather: req.body?.weather || null,
        lang: req.body?.lang === 'en' ? 'en' : 'ko',
        fetchImpl,
      });
      if (!outcome.ok) {
        if (
          outcome.status === AI_CONSENT_REQUIRED_STATUS ||
          outcome.code === AI_CONSENT_REQUIRED_CODE
        ) {
          res.setHeader('Cache-Control', 'no-store');
          return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
        }
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(outcome);
    }
  );

  // 6a. Always-On 옷장 AI SSE A2UI 1.0 Stream (identical RBAC & cross-tenant isolation)
  router.post(
    '/ai/closet-chat/stream',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('closet_chat', 30),
    async (req, res) => {
      const requestedCloset = String(req.body?.closetKey || '').trim();
      const authz = await getAuthorizedClosetsForUser(db, req.user, req.user.role);
      if (requestedCloset && !authz.allReadable.includes(requestedCloset)) {
        return res.status(403).json({
          ok: false,
          code: 'CLOSET_FORBIDDEN',
          error: '접근 권한이 없는 옷장입니다.',
        });
      }

      const rawMessage = String(req.body?.message || '').trim();
      if (!rawMessage) {
        return res.status(400).json({
          ok: false,
          code: 'EMPTY_MESSAGE',
          error: '질문 내용을 입력해 주세요.',
        });
      }

      const closetKey =
        requestedCloset || authz.realClosets?.[0] || req.user.defaultCloset;

      // Return HTTP 428 before flushing SSE headers unless the member uses their own connected key.
      let openRouterCred = null;
      try {
        openRouterCred = await decryptUserOpenRouterKey(db, req.user.id);
      } catch {
        openRouterCred = null;
      }
      if (!openRouterCred?.apiKey && !(await hasLiveAiProcessingConsent(db, req.user.id))) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(AI_CONSENT_REQUIRED_STATUS).json(buildAiConsentRequiredBody());
      }

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('X-A2UI-Catalog', ATELIER_CATALOG_ID);
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      let closed = false;
      req.on('close', () => {
        closed = true;
      });

      const writeEvent = (eventName, payload) => {
        if (closed || res.writableEnded) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
        if (typeof res.flush === 'function') {
          res.flush();
        }
      };

      try {
        await streamAlwaysOnClosetChat(
          db,
          {
            user: req.user,
            closetKey,
            sessionId: req.body?.sessionId || null,
            message: rawMessage,
            history: req.body?.history,
            weather: req.body?.weather || null,
            lang: req.body?.lang === 'en' ? 'en' : 'ko',
            fetchImpl,
          },
          writeEvent
        );
      } finally {
        if (!closed && !res.writableEnded) {
          res.end();
        }
      }
    }
  );

  // 6b. Always-On 옷장 AI Chat History (user-scoped sessions & messages)
  router.get(
    '/ai/closet-chat/sessions',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('closet_chat_history', 60),
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const requestedCloset = String(req.query?.closetKey || '').trim();
      if (requestedCloset) {
        const authz = await getAuthorizedClosetsForUser(db, req.user, req.user.role);
        if (!authz.allReadable.includes(requestedCloset)) {
          return res.status(403).json({
            ok: false,
            code: 'CLOSET_FORBIDDEN',
            error: '접근 권한이 없는 옷장입니다.',
          });
        }
      }
      const limit = Number(req.query?.limit || 40);
      const sessions = await listClosetAiSessions(db, req.user.id, {
        closetKey: requestedCloset,
        limit,
      });
      return res.status(200).json({ ok: true, sessions });
    }
  );

  router.get(
    '/ai/closet-chat/sessions/:sessionId',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('closet_chat_history', 60),
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const result = await getClosetAiSessionWithMessages(db, req.user.id, req.params.sessionId);
      if (!result) {
        return res.status(404).json({
          ok: false,
          code: 'CLOSET_AI_SESSION_NOT_FOUND',
          error: '저장된 대화 기록을 찾을 수 없습니다.',
        });
      }
      return res.status(200).json({ ok: true, ...result });
    }
  );

  router.delete(
    '/ai/closet-chat/sessions/:sessionId',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('closet_chat_delete', 30),
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const outcome = await deleteClosetAiSession(db, req.user.id, req.params.sessionId);
      if (!outcome.deleted) {
        return res.status(404).json({
          ok: false,
          code: 'CLOSET_AI_SESSION_NOT_FOUND',
          error: '삭제할 대화 기록을 찾을 수 없습니다.',
        });
      }
      return res.status(200).json({ ok: true, deleted: true, sessionId: outcome.sessionId });
    }
  );

  // 7a. Track D: Fetch server-verified MCP OAuth consent request details (anti-spoofing)
  router.get(
    '/ai/mcp/consent/:requestId',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('mcp_consent_get', 40),
    async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      const consent = await getMcpConsentRequest(db, req.params.requestId);
      if (!consent) {
        return res.status(404).json({
          ok: false,
          code: 'MCP_CONSENT_NOT_FOUND',
          error: '유효하지 않거나 만료된 연결 승인 요청입니다.',
        });
      }
      return res.status(200).json({ ok: true, consent });
    }
  );

  // 7b. Track D: Authenticated user approves OAuth 2.1 PKCE consent for an MCP client
  router.post(
    '/ai/mcp/authorize',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('mcp_auth', 20),
    async (req, res) => {
      const body = req.body || {};
      const consentRequestId = String(body.consentRequestId || body.request_id || '').trim();
      let authParams;
      if (consentRequestId) {
        const verifiedConsent = await consumeMcpConsentRequest(db, consentRequestId);
        if (!verifiedConsent) {
          return res.status(400).json({
            ok: false,
            error: 'invalid_request',
            error_description: 'Consent request is invalid, already used, or expired.',
          });
        }
        authParams = {
          clientId: verifiedConsent.client_id,
          userId: req.user.id,
          redirectUri: verifiedConsent.redirect_uri,
          codeChallenge: verifiedConsent.code_challenge,
          codeChallengeMethod: 'S256',
          scope: verifiedConsent.scope,
        };
      } else {
        authParams = {
          clientId: body.client_id || body.clientId,
          userId: req.user.id,
          redirectUri: body.redirect_uri || body.redirectUri,
          codeChallenge: body.code_challenge || body.codeChallenge,
          codeChallengeMethod: body.code_challenge_method || body.codeChallengeMethod || 'S256',
          scope: body.scope,
        };
      }

      const outcome = await issueMcpAuthorizationCode(db, authParams);
      if (!outcome.ok) {
        return res.status(outcome.status || 400).json(outcome);
      }
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(outcome);
    }
  );

  // 8. Track D: List & Revoke connected external AI clients (ChatGPT / Claude)
  router.get('/ai/mcp/clients', requireStrictUserAuth, rejectSiteDemo, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const clients = await listUserMcpTokens(db, req.user.id);
    return res.json({ ok: true, clients });
  });

  router.delete(
    '/ai/mcp/clients/:tokenId',
    requireStrictUserAuth,
    rejectSiteDemo,
    enforceRate('mcp_revoke', 30),
    async (req, res) => {
      const outcome = await revokeUserMcpToken(db, {
        userId: req.user.id,
        tokenId: req.params.tokenId,
      });
      if (!outcome.ok) {
        return res.status(404).json({ ok: false, code: 'MCP_TOKEN_NOT_FOUND', error: '연결된 AI 클라이언트를 찾을 수 없습니다.' });
      }
      return res.status(200).json({ ok: true });
    }
  );
}
