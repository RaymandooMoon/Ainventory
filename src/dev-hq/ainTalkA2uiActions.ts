/**
 * src/dev-hq/ainTalkA2uiActions.ts
 * ---------------------------------------------------------------------------
 * Wave 2 — SSE streaming client for `POST /api/dev-hq/ain-talk/stream` and
 * fail-closed A2UI 1.0 action dispatcher for `/dev` AIN Talk (`UPM-OPS-05`).
 *
 * Security Invariants:
 *   - Enforces `canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated))`
 *     before any UI or backend action executes.
 *   - Enforces shared 650,000-byte SSE/attachment cap and clean `reader.cancel()` on abort/overflow.
 *   - Re-checks `chairmanAuthenticated` before invoking Tier-2 directive approval.
 */

import {
  canInvokeAtelierFunction,
  validateA2uiMessage,
  type A2uiAgentToRendererMessage,
} from '../a2ui/index.ts';
import type { A2uiActionEvent, A2uiActionResult } from '../a2ui/AtelierCatalog.tsx';
import type { AinTalkRoomId, AinTalkServerMessage } from './ainTalkTypes.ts';
import {
  AIN_TALK_MAX_ATTACHMENT_DATA_URL_CHARS,
  AIN_TALK_MAX_ATTACHMENT_FILE_BYTES,
  AIN_TALK_MAX_SSE_BUFFER_BYTES,
  AIN_TALK_MAX_SSE_TOTAL_BYTES,
} from '../shared/ainTalkAttachment.js';
import type { DevHqLocale } from './devHqTypes.ts';

const MAX_SSE_BUFFER_BYTES = AIN_TALK_MAX_SSE_BUFFER_BYTES;
const MAX_SSE_TOTAL_BYTES = AIN_TALK_MAX_SSE_TOTAL_BYTES;
const MAX_SSE_TEXT_CHARS = 16 * 1024;
const MAX_SSE_A2UI_FRAMES = 16;
const ALLOWED_NON_IMAGE_DATA_RE =
  /^data:(?:application\/pdf|text\/(?:plain|markdown|csv)|application\/json);base64,[A-Za-z0-9+/=]+$/i;

export interface StreamAinTalkParams {
  readonly roomId: AinTalkRoomId;
  readonly body: string;
  readonly requestApprovalEmail: boolean;
  readonly attachmentUrl?: string | null;
  readonly attachmentName?: string | null;
  readonly attachmentMime?: string | null;
  readonly lang: DevHqLocale;
  readonly chairmanToken: string;
  readonly apiBasePath?: string;
  readonly signal?: AbortSignal;
  readonly onTextDelta?: (accumulatedText: string) => void;
  readonly onA2uiMessage?: (msg: A2uiAgentToRendererMessage) => void;
}

export interface AinTalkSendOutcome {
  readonly ok: boolean;
  readonly error?: string;
  readonly approvalEmailSent?: boolean;
  /** false: the work was accepted, but this conversation was not saved. */
  readonly recordSaved?: boolean;
  readonly message?: AinTalkServerMessage;
  readonly reply?: AinTalkServerMessage;
}

function buildAuthHeaders(chairmanToken: string, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: accept,
  };
  if (chairmanToken) headers['X-Chairman-Token'] = chairmanToken;
  return headers;
}

/**
 * Streams a Chairman message via `POST /api/dev-hq/ain-talk/stream` (SSE),
 * falling back cleanly to `POST /api/dev-hq/ain-talk/messages` when needed.
 */
export async function streamAinTalkMessage(
  params: StreamAinTalkParams
): Promise<AinTalkSendOutcome> {
  const payload = JSON.stringify({
    roomId: params.roomId,
    body: params.body,
    requestApprovalEmail: params.requestApprovalEmail,
    attachmentUrl: params.attachmentUrl || null,
    attachmentName: params.attachmentName || null,
    attachmentMime: params.attachmentMime || null,
    lang: params.lang,
  });

  const basePath = (params.apiBasePath || '/api/dev-hq/ain-talk').replace(/\/+$/, '');
  const res = await fetch(`${basePath}/stream`, {
    method: 'POST',
    credentials: 'include',
    headers: buildAuthHeaders(params.chairmanToken, 'text/event-stream, application/json'),
    body: payload,
    signal: params.signal,
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok) {
    try {
      const errJson = (await res.json()) as { error?: string };
      return { ok: false, error: errJson.error || `HTTP ${res.status}` };
    } catch {
      return { ok: false, error: `HTTP ${res.status}` };
    }
  }

  if (!contentType.includes('text/event-stream') || !res.body) {
    const fallbackRes = await fetch(`${basePath}/messages`, {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders(params.chairmanToken, 'application/json'),
      body: payload,
      signal: params.signal,
    });
    const fallbackData = (await fallbackRes.json()) as AinTalkSendOutcome;
    return fallbackRes.ok && fallbackData.ok
      ? fallbackData
      : { ok: false, error: fallbackData.error || `HTTP ${fallbackRes.status}` };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let totalDecodedBytes = 0;
  let a2uiFrameCount = 0;
  let accumulatedText = '';
  let finalOutcome: AinTalkSendOutcome | null = null;
  let streamError: string | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalDecodedBytes += value ? value.byteLength : 0;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_SSE_BUFFER_BYTES || totalDecodedBytes > MAX_SSE_TOTAL_BYTES) {
        streamError =
          params.lang === 'ko'
            ? '응답 스트림 크기가 제한을 초과했습니다.'
            : 'Response stream exceeded safety limit.';
        break;
      }

      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';

      for (const frame of frames) {
        let eventName = 'message';
        const dataLines: string[] = [];
        for (const line of frame.split(/\r?\n/)) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }
        if (dataLines.length === 0) continue;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
        } catch {
          continue;
        }

        if (eventName === 'text_delta' && typeof parsed.delta === 'string') {
          if (accumulatedText.length < MAX_SSE_TEXT_CHARS) {
            accumulatedText = (accumulatedText + parsed.delta).slice(0, MAX_SSE_TEXT_CHARS);
            params.onTextDelta?.(accumulatedText);
          }
        } else if (eventName === 'a2ui') {
          if (a2uiFrameCount < MAX_SSE_A2UI_FRAMES) {
            const check = validateA2uiMessage(parsed);
            if (check.ok && check.message) {
              a2uiFrameCount += 1;
              params.onA2uiMessage?.(check.message);
            }
          }
        } else if (eventName === 'done') {
          finalOutcome = parsed as unknown as AinTalkSendOutcome;
        } else if (eventName === 'error') {
          streamError =
            typeof parsed.error === 'string'
              ? parsed.error
              : params.lang === 'ko'
                ? '스트림 처리 중 오류가 발생했습니다.'
                : 'Stream error occurred.';
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore stream close errors
    }
  }

  if (streamError) {
    return { ok: false, error: streamError };
  }
  if (finalOutcome && finalOutcome.ok) {
    return finalOutcome;
  }
  return {
    ok: false,
    error: params.lang === 'ko' ? '응답을 완료하지 못했습니다.' : 'Incomplete response stream.',
  };
}

export interface AinTalkA2uiActionDeps {
  readonly locale: DevHqLocale;
  readonly chairmanAuthenticated: boolean;
  readonly chairmanToken: string;
  readonly onFocusActor: (actorId: string) => void;
  readonly onRequestChairmanLogin: () => void;
  readonly onSendQuickPrompt: (prompt: string) => Promise<void> | void;
  readonly onRefreshMessages: () => Promise<void> | void;
  readonly onNotify: (message: string) => void;
  readonly onError: (message: string) => void;
}

/**
 * Fail-closed action dispatcher for A2UI 1.0 surfaces rendered inside `/dev` AIN Talk.
 */
export async function dispatchAinTalkA2uiAction(
  event: A2uiActionEvent,
  deps: AinTalkA2uiActionDeps
): Promise<A2uiActionResult | void> {
  const isKo = deps.locale === 'ko';
  const gate = canInvokeAtelierFunction(event.name, 'renderer', Boolean(event.userActivated));
  if (!gate.ok) {
    deps.onError(
      isKo
        ? '허용되지 않은 카드 액션이 차단되었습니다.'
        : 'Blocked an unsupported card action.'
    );
    throw new Error(gate.code || 'ACTION_BLOCKED');
  }

  if (event.name === 'focusDevHqActor') {
    const actorId = typeof event.payload.actorId === 'string' ? event.payload.actorId.trim() : '';
    if (actorId) {
      deps.onFocusActor(actorId);
    }
    return;
  }

  if (event.name === 'refineOutfit') {
    const prompt = typeof event.payload.prompt === 'string' ? event.payload.prompt.trim() : '';
    if (!prompt) return;
    if (!deps.chairmanAuthenticated) {
      deps.onRequestChairmanLogin();
      return;
    }
    await deps.onSendQuickPrompt(prompt);
    return;
  }

  if (event.name === 'approveDirective') {
    if (!deps.chairmanAuthenticated) {
      deps.onRequestChairmanLogin();
      throw new Error('CHAIRMAN_AUTH_REQUIRED');
    }
    if (event.payload.decision !== 'approve') {
      deps.onError(
        isKo ? '지원하지 않는 승인 요청 유형입니다.' : 'Unsupported directive decision.'
      );
      throw new Error('UNSUPPORTED_DECISION');
    }
    if (event.payload.approvalTarget && event.payload.approvalTarget !== 'ain_talk') {
      throw new Error('INVALID_APPROVAL_TARGET');
    }
    const rawMode = event.payload.approvalMode;
    if (rawMode !== 'auto_deploy' && rawMode !== 'pr_only') {
      deps.onError(isKo ? '실행 모드가 올바르지 않습니다.' : 'Invalid approval mode.');
      throw new Error('INVALID_APPROVAL_MODE');
    }
    const directiveId = Number(event.payload.directiveId || 0);
    if (!Number.isInteger(directiveId) || directiveId <= 0) {
      deps.onError(isKo ? '유효한 지시 번호가 아닙니다.' : 'Invalid directive ID.');
      throw new Error('INVALID_DIRECTIVE_ID');
    }

    const res = await fetch(`/api/dev-hq/ain-talk/directives/${directiveId}/approve`, {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders(deps.chairmanToken, 'application/json'),
      body: JSON.stringify({ approval_mode: rawMode }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      status?: string;
      dispatchReason?: string | null;
      alreadyApproved?: boolean;
      workflowDispatched?: boolean;
    };
    if (!res.ok || !data.ok) {
      const errMsg =
        data.error ||
        (isKo ? '지시 승인 처리에 실패했습니다.' : 'Failed to approve directive.');
      deps.onError(errMsg);
      throw new Error(errMsg);
    }

    if (data.status === 'failed') {
      await deps.onRefreshMessages();
      const failMsg = isKo
        ? `지시 #${directiveId} 자동 호출에 실패했습니다. 다시 시도해 주세요.`
        : `Dispatch failed for directive #${directiveId}. You can retry.`;
      deps.onError(failMsg);
      throw new Error(data.dispatchReason || 'DISPATCH_FAILED');
    }

    if (data.status === 'approved_pending_token') {
      deps.onNotify(
        isKo
          ? `지시 #${directiveId} 승인을 기록했습니다 (자동 호출 토큰 필요).`
          : `Approval saved for directive #${directiveId} (dispatch token needed).`
      );
      await deps.onRefreshMessages();
      return { approvalStatus: 'approved_pending_token' };
    }

    const modeLabel =
      rawMode === 'pr_only'
        ? isKo
          ? 'PR 생성 모드'
          : 'PR Only'
        : isKo
          ? '자동 배포 모드'
          : 'Auto Deploy';
    deps.onNotify(
      data.alreadyApproved
        ? isKo
          ? `지시 #${directiveId}는 이미 승인되어 처리 중입니다.`
          : `Directive #${directiveId} was already approved.`
        : isKo
          ? `✓ 지시 #${directiveId} 승인 완료 (${modeLabel})`
          : `✓ Directive #${directiveId} approved (${modeLabel})`
    );
    await deps.onRefreshMessages();
  }
}

export interface EncodedAinTalkAttachment {
  readonly url: string;
  readonly name: string;
  readonly mime: string;
}

/**
 * Encodes an image (resized to <=960px WebP/JPEG) or allowlisted file (<=380KB) into a data URL.
 */
export async function readAinTalkAttachmentFile(
  file: File,
  isKo: boolean
): Promise<{ readonly ok: true; readonly attachment: EncodedAinTalkAttachment } | { readonly ok: false; readonly error: string }> {
  try {
    if (file.type.startsWith('image/')) {
      if (file.type.toLowerCase().includes('svg') || /\.svgz?$/i.test(file.name)) {
        return {
          ok: false,
          error: isKo ? 'SVG 이미지는 보안상 첨부할 수 없습니다.' : 'SVG images are not supported.',
        };
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const maxDim = 960;
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas unavailable'));
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            const webp = canvas.toDataURL('image/webp', 0.8);
            resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.82));
          };
          img.onerror = () => reject(new Error('Image decode error'));
          img.src = String(reader.result || '');
        };
        reader.onerror = () => reject(new Error('File read error'));
        reader.readAsDataURL(file);
      });
      if (dataUrl.length > AIN_TALK_MAX_ATTACHMENT_DATA_URL_CHARS) {
        return {
          ok: false,
          error: isKo ? '이미지 크기가 너무 큽니다. 더 작은 이미지를 선택해 주세요.' : 'Image is too large.',
        };
      }
      return {
        ok: true,
        attachment: { url: dataUrl, name: file.name, mime: file.type || 'image/webp' },
      };
    }

    if (file.size > AIN_TALK_MAX_ATTACHMENT_FILE_BYTES) {
      return {
        ok: false,
        error: isKo ? '첨부 파일은 380KB 이하만 지원합니다.' : 'Attachments must be under 380KB.',
      };
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('File read error'));
      reader.readAsDataURL(file);
    });
    if (dataUrl.length > AIN_TALK_MAX_ATTACHMENT_DATA_URL_CHARS) {
      return {
        ok: false,
        error: isKo ? '첨부 파일 크기가 너무 큽니다.' : 'Attachment is too large.',
      };
    }
    if (!ALLOWED_NON_IMAGE_DATA_RE.test(dataUrl)) {
      return {
        ok: false,
        error: isKo
          ? 'PDF, 텍스트, 마크다운, CSV, JSON 파일만 첨부할 수 있습니다.'
          : 'Only PDF, plain text, Markdown, CSV, and JSON files are allowed.',
      };
    }
    return {
      ok: true,
      attachment: {
        url: dataUrl,
        name: file.name,
        mime: file.type || 'application/octet-stream',
      },
    };
  } catch {
    return {
      ok: false,
      error: isKo ? '첨부 파일을 읽지 못했습니다.' : 'Failed to read attachment.',
    };
  }
}
