/**
 * server/closetInviteEmail.js
 * ---------------------------------------------------------------------------
 * Dispatches shared-closet invitation emails via Resend API when configured,
 * with a safe local outbox fallback for offline/dev environments.
 * Never throws or leaks secrets on transient mail errors.
 */

import fs from 'node:fs';
import path from 'node:path';
import { mailLogoHtml } from './mailBrand.js';
import { escapeHtml } from './newsletterNotifications.js';

const RESEND_API_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM_EMAIL = 'A inventory <invite@ainvtry.com>';
const DEFAULT_REPLY_TO = 'raymond@ainvtry.com';
const MAIL_TIMEOUT_MS = 8000;

export function buildClosetInviteEmailPayload({
  inviteeEmail,
  inviterName,
  closetName,
  mode,
  inviteUrl,
  expiresInDays = 7,
  lang = 'ko',
  fromEmail = undefined,
  replyToEmail = undefined,
}) {
  const isEn = lang === 'en';
  const isMerge = mode === 'merge';
  const safeInviter = escapeHtml(inviterName || (isEn ? 'A member' : '멤버'));
  const safeCloset = escapeHtml(closetName || (isEn ? 'Shared Closet' : '공유 옷장'));
  const safeUrl = escapeHtml(inviteUrl);

  const modeLabelKo = isMerge ? '서로의 옷장 합치기' : '내 옷장에 초대';
  const modeLabelEn = isMerge ? 'Merge two closets' : 'Join shared closet';

  const subject = isEn
    ? `[A inventory] ${inviterName} invited you to share "${closetName}"`
    : `[A inventory] ${inviterName}님이 "${closetName}" 옷장에 초대했어요`;

  const bodyCopyKo = isMerge
    ? `${inviterName}님이 서로의 옷장을 하나로 합쳐 "${closetName}"에서 함께 쓰자고 초대했어요. 옷마다 원래 주인이 표시되어 편하게 구분할 수 있어요.`
    : `${inviterName}님이 "${closetName}" 옷장을 함께 보고 정리하자고 초대했어요.`;

  const bodyCopyEn = isMerge
    ? `${inviterName} invited you to merge your wardrobes into "${closetName}". Each item keeps its owner tag so you can filter or separate items anytime.`
    : `${inviterName} invited you to share and manage "${closetName}" together.`;

  const text = isEn
    ? [
        `${inviterName} invited you to A inventory.`,
        '',
        bodyCopyEn,
        '',
        `Mode: ${modeLabelEn}`,
        `Open invitation: ${inviteUrl}`,
        '',
        `This link expires in ${expiresInDays} days. Sign up or sign in after opening the link to access the shared closet right away.`,
      ].join('\n')
    : [
        `${inviterName}님이 A inventory 공유 옷장에 초대했어요.`,
        '',
        bodyCopyKo,
        '',
        `방식: ${modeLabelKo}`,
        `초대 링크 열기: ${inviteUrl}`,
        '',
        `이 링크는 ${expiresInDays}일 동안 유효해요. 링크를 누르면 가입 또는 로그인 후 바로 공유 옷장을 열 수 있어요.`,
      ].join('\n');

  const html = `<!doctype html>
<html lang="${isEn ? 'en' : 'ko'}">
<body style="margin:0;padding:32px 16px;background:#09090b;color:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard',sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#161618;border:1px solid rgba(255,255,255,0.12);border-radius:20px;overflow:hidden;">
    <tr>
      <td style="padding:28px 28px 22px;">
        ${mailLogoHtml()}
        <p style="margin:0 0 10px;font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#aeaeb2;">${isEn ? 'SHARED CLOSET' : '공유 옷장 초대'}</p>
        <h1 style="margin:0 0 12px;font-size:20px;line-height:1.35;color:#f5f5f7;">${
          isEn
            ? `${safeInviter} invited you to share a closet`
            : `${safeInviter}님이 옷장을 함께 쓰자고 초대했어요`
        }</h1>
        <p style="margin:0 0 18px;font-size:14px;line-height:1.65;color:#d1d1d6;">${escapeHtml(
          isEn ? bodyCopyEn : bodyCopyKo
        )}</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 20px;background:#1c1c1e;border:1px solid rgba(255,255,255,0.08);border-radius:12px;">
          <tr>
            <td style="padding:12px 16px;font-size:13px;color:#aeaeb2;">${isEn ? 'Closet' : '옷장 이름'}</td>
            <td style="padding:12px 16px;font-size:13px;font-weight:600;color:#f5f5f7;text-align:right;">${safeCloset}</td>
          </tr>
          <tr>
            <td style="padding:10px 16px 12px;border-top:1px solid rgba(255,255,255,0.06);font-size:13px;color:#aeaeb2;">${isEn ? 'Mode' : '연결 방식'}</td>
            <td style="padding:10px 16px 12px;border-top:1px solid rgba(255,255,255,0.06);font-size:13px;font-weight:600;color:#f5f5f7;text-align:right;">${escapeHtml(
              isEn ? modeLabelEn : modeLabelKo
            )}</td>
          </tr>
        </table>
        <a href="${safeUrl}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#ffffff;color:#000000;font-size:14px;font-weight:600;text-decoration:none;">${
          isEn ? 'Accept invitation' : '초대 수락하고 시작하기'
        }</a>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 28px;border-top:1px solid rgba(255,255,255,0.08);font-size:12px;line-height:1.5;color:#8e8e93;">
        ${
          isEn
            ? `This link expires in ${expiresInDays} days. If the button does not work, copy this link: ${safeUrl}`
            : `이 초대 링크는 ${expiresInDays}일 후 만료돼요. 버튼이 열리지 않으면 아래 주소를 복사해 열어 주세요: ${safeUrl}`
        }
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    from:
      fromEmail ||
      process.env.CLOSET_INVITE_FROM_EMAIL ||
      process.env.RESEND_FROM_EMAIL ||
      process.env.NEWSLETTER_FROM_EMAIL ||
      DEFAULT_FROM_EMAIL,
    to: [inviteeEmail],
    reply_to: replyToEmail || DEFAULT_REPLY_TO,
    subject,
    text,
    html,
  };
}

export async function sendClosetInviteEmail(params, options = {}) {
  const { outboxDir = '', fetchImpl = globalThis.fetch } = options;
  const payload = buildClosetInviteEmailPayload(params);
  const apiKey = String(process.env.RESEND_API_KEY || '').trim();

  if (apiKey && typeof fetchImpl === 'function') {
    try {
      const res = await fetchImpl(RESEND_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
      });
      if (res.ok) {
        return { sent: true, configured: true, delivery: 'email', outboxFile: null };
      }
      const errText = await res.text().catch(() => '');
      return {
        sent: false,
        configured: true,
        delivery: 'link_fallback',
        error: `mail_http_${res.status}:${errText.slice(0, 120)}`,
        outboxFile: null,
      };
    } catch (err) {
      return {
        sent: false,
        configured: true,
        delivery: 'link_fallback',
        error: String(err?.message || 'mail_network_error'),
        outboxFile: null,
      };
    }
  }

  let outboxFile = null;
  if (outboxDir) {
    try {
      fs.mkdirSync(outboxDir, { recursive: true });
      const safeSlug = String(params.inviteeEmail || 'invite')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 40);
      const fileName = `closet-invite-${safeSlug}-${Date.now()}.html`;
      const fullPath = path.resolve(outboxDir, fileName);
      if (fullPath.startsWith(`${path.resolve(outboxDir)}${path.sep}`)) {
        fs.writeFileSync(fullPath, payload.html, 'utf8');
        outboxFile = fileName;
      }
    } catch {
      outboxFile = null;
    }
  }

  return {
    sent: false,
    configured: false,
    delivery: 'dev_preview',
    outboxFile,
  };
}
