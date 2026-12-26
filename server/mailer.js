/**
 * server/mailer.js
 * ---------------------------------------------------------------------------
 * Shared Resend email dispatcher for iNVTRY (A inventory) transactional mail:
 *   - Email verification OTP
 *   - Password reset OTP
 *   - Immediate P0 crash / critical CBT feedback alerts to founder
 *   - Daily 8 AM CBT founder digest emails
 *
 * Zero external npm dependencies (uses native Fetch API).
 * - In non-production when RESEND_API_KEY is unset, writes a local HTML preview
 *   to `data/outbox/` and returns `{ delivered: false, provider: 'outbox', outboxPath }`.
 * - In production when RESEND_API_KEY is missing, fails safely without throwing
 *   and returns `{ delivered: false, provider: 'missing_key', error: 'RESEND_API_KEY_NOT_CONFIGURED' }`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mailLogoHtml } from './mailBrand.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUTBOX_DIR = path.resolve(__dirname, '..', 'data', 'outbox');
const RESEND_API_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM_EMAIL = 'iNVTRY <noreply@ainvtry.com>';
const DEFAULT_FOUNDER_EMAIL = 'raymond@ainvtry.com';
const MAIL_TIMEOUT_MS = 8000;

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveFromEmail(env = process.env) {
  const from = String(
    env?.RESEND_FROM_EMAIL || env?.NEWSLETTER_FROM_EMAIL || DEFAULT_FROM_EMAIL
  ).trim();
  return from || DEFAULT_FROM_EMAIL;
}

export function resolveFounderEmail(env = process.env) {
  const founder = String(
    env?.CBT_FOUNDER_EMAIL || env?.NEWSLETTER_NOTIFY_EMAIL || DEFAULT_FOUNDER_EMAIL
  ).trim();
  return founder || DEFAULT_FOUNDER_EMAIL;
}

function sanitizeOutboxSlug(raw, fallback = 'mail') {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return cleaned || fallback;
}

function isSafeLinkUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return false;
  if (value.startsWith('/')) return !value.startsWith('//');
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs = MAIL_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Low-level email sender backed by Resend REST API with non-production outbox fallback.
 * Never throws on provider or filesystem errors.
 */
export async function sendEmail(
  { to, subject, html = '', text = '', from = undefined, replyTo = undefined, headers = undefined },
  options = {}
) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const recipients = (Array.isArray(to) ? to : [to])
    .map((addr) => String(addr || '').trim())
    .filter(Boolean);

  if (recipients.length === 0) {
    return {
      delivered: false,
      provider: 'invalid_recipient',
      error: 'RECIPIENT_REQUIRED',
    };
  }

  const resolvedFrom = String(from || '').trim() || resolveFromEmail(env);
  const resolvedReplyTo = String(replyTo || '').trim() || undefined;
  const cleanSubject = String(subject || '').trim() || '[iNVTRY] 알림';
  const cleanHtml = String(html || '');
  const cleanText = String(text || '');

  const apiKey = String(env?.RESEND_API_KEY || '').trim();
  const isProduction = String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';

  if (!apiKey) {
    if (isProduction) {
      return {
        delivered: false,
        provider: 'missing_key',
        error: 'RESEND_API_KEY_NOT_CONFIGURED',
      };
    }

    const outboxRoot = path.resolve(
      options.outboxDir || env?.AINVENTORY_OUTBOX_DIR || DEFAULT_OUTBOX_DIR
    );
    let outboxPath = null;
    try {
      fs.mkdirSync(outboxRoot, { recursive: true });
      const slug = sanitizeOutboxSlug(recipients[0], 'recipient');
      const fileName = `mail-${slug}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}.html`;
      const fullPath = path.resolve(outboxRoot, fileName);
      if (fullPath.startsWith(`${outboxRoot}${path.sep}`)) {
        const previewHtml = `<!--
To: ${recipients.join(', ')}
From: ${resolvedFrom}
Subject: ${cleanSubject}
-->\n${cleanHtml || `<pre>${escapeHtml(cleanText)}</pre>`}`;
        fs.writeFileSync(fullPath, previewHtml, 'utf8');
        outboxPath = fullPath;
      }
    } catch {
      outboxPath = null;
    }

    return {
      delivered: false,
      provider: 'outbox',
      outboxPath,
    };
  }

  if (typeof fetchImpl !== 'function') {
    return {
      delivered: false,
      provider: 'resend',
      error: 'FETCH_UNAVAILABLE',
    };
  }

  const cleanHeaders =
    headers && typeof headers === 'object' && !Array.isArray(headers)
      ? Object.fromEntries(
          Object.entries(headers)
            .filter(
              ([k, v]) =>
                typeof k === 'string' &&
                k.trim() &&
                typeof v === 'string' &&
                v.trim() &&
                !/[\r\n]/.test(k) &&
                !/[\r\n]/.test(v)
            )
            .map(([k, v]) => [k.trim(), v.trim()])
        )
      : null;

  const body = {
    from: resolvedFrom,
    to: recipients,
    subject: cleanSubject,
    html: cleanHtml,
    text: cleanText,
    ...(resolvedReplyTo ? { reply_to: resolvedReplyTo } : {}),
    ...(cleanHeaders && Object.keys(cleanHeaders).length > 0 ? { headers: cleanHeaders } : {}),
  };

  try {
    const res = await fetchWithTimeout(fetchImpl, RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        delivered: false,
        provider: 'resend',
        status: res.status,
        error: `RESEND_HTTP_${res.status}:${errText.slice(0, 160)}`,
      };
    }

    const parsed = await res.json().catch(() => ({}));
    return {
      delivered: true,
      provider: 'resend',
      status: res.status,
      id: parsed?.id || null,
    };
  } catch (err) {
    return {
      delivered: false,
      provider: 'resend',
      status: 0,
      error: String(err?.message || 'RESEND_NETWORK_ERROR'),
    };
  }
}

function renderMonochromeCard({ lang = 'ko', eyebrow, title, bodyHtml, footerHtml }) {
  const isEn = lang === 'en';
  return `<!doctype html>
<html lang="${isEn ? 'en' : 'ko'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:32px 16px;background:#0b0b0d;color:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard','Helvetica Neue',sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#141417;border:1px solid rgba(255,255,255,0.12);border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:28px 28px 22px;">
        ${mailLogoHtml()}
        <p style="margin:0 0 10px;font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#a1a1a6;">${escapeHtml(eyebrow)}</p>
        <h1 style="margin:0 0 12px;font-size:20px;line-height:1.35;font-weight:600;color:#f5f5f7;">${escapeHtml(title)}</h1>
        ${bodyHtml}
      </td>
    </tr>
    <tr>
      <td style="padding:16px 28px;border-top:1px solid rgba(255,255,255,0.08);font-size:12px;line-height:1.55;color:#8e8e93;">
        ${footerHtml}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendVerificationOtpEmail(
  { to, code, lang = 'ko', expiresMinutes = 10, verifyUrl = null },
  options = {}
) {
  const isEn = lang === 'en';
  const cleanCode = String(code || '').trim();
  const safeCode = escapeHtml(cleanCode);
  const spacedCode =
    safeCode.length === 6 ? `${safeCode.slice(0, 3)} ${safeCode.slice(3)}` : safeCode;
  const safeVerifyUrl = isSafeLinkUrl(verifyUrl) ? String(verifyUrl).trim() : '';

  const subject = isEn
    ? `[iNVTRY] Verification code: ${cleanCode}`
    : `[iNVTRY] 이메일 인증 코드: ${cleanCode}`;

  const textLines = isEn
    ? [
        'Enter this 6-digit code in iNVTRY to verify your email.',
        '',
        `Code: ${cleanCode}`,
        `Valid for: ${expiresMinutes} minutes`,
        ...(safeVerifyUrl ? ['', `Verification link: ${safeVerifyUrl}`] : []),
        '',
        'If you did not sign up for iNVTRY, you can ignore this email.',
      ]
    : [
        'iNVTRY 이메일 인증을 마치려면 아래 6자리 코드를 입력해 주세요.',
        '',
        `인증 코드: ${cleanCode}`,
        `유효 시간: ${expiresMinutes}분`,
        ...(safeVerifyUrl ? ['', `인증 링크: ${safeVerifyUrl}`] : []),
        '',
        '본인이 가입을 요청하지 않았다면 이 메일은 무시하셔도 됩니다.',
      ];

  const ctaHtml = safeVerifyUrl
    ? `<div style="margin-top:18px;text-align:center;">
        <a href="${escapeHtml(safeVerifyUrl)}" style="display:inline-block;padding:11px 22px;border-radius:999px;background:#f5f5f7;color:#0b0b0d;font-size:13px;font-weight:600;text-decoration:none;">${
          isEn ? 'Verify email' : '링크로 바로 인증하기'
        }</a>
      </div>`
    : '';

  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#d1d1d6;">${
      isEn
        ? `Enter the 6-digit code below to confirm <strong>${escapeHtml(to)}</strong>. It expires in ${expiresMinutes} minutes.`
        : `<strong>${escapeHtml(to)}</strong> 주소를 확인하려면 아래 6자리 코드를 입력해 주세요. 코드는 ${expiresMinutes}분 동안 유효합니다.`
    }</p>
    <div style="padding:18px 20px;background:#1c1c20;border:1px solid rgba(255,255,255,0.12);border-radius:12px;text-align:center;">
      <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#a1a1a6;margin-bottom:6px;">${
        isEn ? `VERIFICATION CODE · ${expiresMinutes} MIN` : `인증 코드 · ${expiresMinutes}분 유효`
      }</div>
      <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:0.2em;font-variant-numeric:tabular-nums;color:#f5f5f7;">${spacedCode}</div>
    </div>
    ${ctaHtml}`;

  const html = renderMonochromeCard({
    lang,
    eyebrow: isEn ? 'EMAIL VERIFICATION' : '이메일 인증',
    title: isEn ? 'Verify your email address' : '이메일 주소를 인증해 주세요',
    bodyHtml,
    footerHtml: isEn
      ? 'If you did not request this code, no action is needed.'
      : '본인이 요청하지 않았다면 별도로 조치하지 않으셔도 됩니다.',
  });

  return sendEmail(
    {
      to,
      subject,
      html,
      text: textLines.join('\n'),
      replyTo: resolveFounderEmail(options.env || process.env),
    },
    options
  );
}

export async function sendPasswordResetEmail(
  { to, code, lang = 'ko', expiresMinutes = 15 },
  options = {}
) {
  const isEn = lang === 'en';
  const cleanCode = String(code || '').trim();
  const safeCode = escapeHtml(cleanCode);
  const spacedCode =
    safeCode.length === 6 ? `${safeCode.slice(0, 3)} ${safeCode.slice(3)}` : safeCode;

  const subject = isEn
    ? `[iNVTRY] Password reset code: ${cleanCode}`
    : `[iNVTRY] 비밀번호 재설정 코드: ${cleanCode}`;

  const textLines = isEn
    ? [
        'Use this 6-digit code to set a new iNVTRY password.',
        '',
        `Reset code: ${cleanCode}`,
        `Valid for: ${expiresMinutes} minutes`,
        '',
        'After changing your password, all signed-in devices will be signed out for security.',
        'If you did not ask to reset your password, you can safely ignore this email.',
      ]
    : [
        '새 비밀번호를 설정하려면 아래 6자리 코드를 입력해 주세요.',
        '',
        `재설정 코드: ${cleanCode}`,
        `유효 시간: ${expiresMinutes}분`,
        '',
        '비밀번호 변경이 완료되면 보안을 위해 기존 로그인 세션은 모두 해제됩니다.',
        '본인이 요청하지 않았다면 이 메일을 무시해 주세요.',
      ];

  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#d1d1d6;">${
      isEn
        ? `Enter the 6-digit code below to choose a new password for <strong>${escapeHtml(to)}</strong>. The code expires in ${expiresMinutes} minutes.`
        : `<strong>${escapeHtml(to)}</strong> 계정의 비밀번호를 새로 설정하려면 아래 6자리 코드를 입력해 주세요. 코드는 ${expiresMinutes}분 동안 유효합니다.`
    }</p>
    <div style="padding:18px 20px;background:#1c1c20;border:1px solid rgba(255,255,255,0.12);border-radius:12px;text-align:center;">
      <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#a1a1a6;margin-bottom:6px;">${
        isEn ? `RESET CODE · ${expiresMinutes} MIN` : `재설정 코드 · ${expiresMinutes}분 유효`
      }</div>
      <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:0.2em;font-variant-numeric:tabular-nums;color:#f5f5f7;">${spacedCode}</div>
    </div>`;

  const html = renderMonochromeCard({
    lang,
    eyebrow: isEn ? 'PASSWORD RESET' : '비밀번호 재설정',
    title: isEn ? 'Reset your password' : '비밀번호를 재설정해 주세요',
    bodyHtml,
    footerHtml: isEn
      ? 'If you did not request a password reset, your current password remains unchanged.'
      : '본인이 요청하지 않았다면 기존 비밀번호는 그대로 유지됩니다.',
  });

  return sendEmail(
    {
      to,
      subject,
      html,
      text: textLines.join('\n'),
      replyTo: resolveFounderEmail(options.env || process.env),
    },
    options
  );
}

export async function sendCbtImmediateAlertEmail(
  { report, screenshotUrl = null, to = null },
  options = {}
) {
  const env = options.env || process.env;
  const recipient = String(to || '').trim() || resolveFounderEmail(env);
  const reportId = report?.id ?? 'unknown';
  const category = String(report?.category || 'crash');
  const severity = String(report?.severity || 'p0_crash');
  const route = String(report?.route || '-');
  const viewport = String(report?.viewport || '-');
  const deviceInfo = String(report?.device_info || report?.deviceInfo || '-');
  const appVersion = String(report?.app_version || report?.appVersion || '-');
  const reporter =
    [report?.user_display_name || report?.userDisplayName, report?.user_email || report?.userEmail]
      .filter(Boolean)
      .join(' · ') || 'Guest / Anonymous';
  const message = String(report?.message || '').trim();
  const createdAt = String(report?.created_at || report?.createdAt || new Date().toISOString());
  const safeScreenshotUrl = isSafeLinkUrl(screenshotUrl) ? String(screenshotUrl).trim() : '';

  let diagnosticsSnippet = '';
  const rawDiag = report?.diagnostics_json ?? report?.diagnostics;
  if (rawDiag) {
    diagnosticsSnippet =
      typeof rawDiag === 'string' ? rawDiag.slice(0, 1200) : JSON.stringify(rawDiag, null, 2).slice(0, 1200);
  }

  const subject = `[iNVTRY CBT P0] #${reportId} ${category.toUpperCase()} (${route})`;

  const text = [
    `iNVTRY CBT 즉시 알림 (#${reportId})`,
    `- 분류/심각도: ${category} / ${severity}`,
    `- 제보자: ${reporter}`,
    `- 경로: ${route}`,
    `- 화면/기기: ${viewport} / ${deviceInfo}`,
    `- 앱 버전: ${appVersion}`,
    `- 접수 시각(UTC): ${createdAt}`,
    '',
    '내용:',
    message,
    ...(safeScreenshotUrl ? ['', `스크린샷(7일 유효): ${safeScreenshotUrl}`] : []),
    ...(diagnosticsSnippet ? ['', '진단 정보:', diagnosticsSnippet] : []),
  ].join('\n');

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 16px;background:#1c1c20;border:1px solid rgba(255,255,255,0.08);border-radius:12px;font-size:13px;">
      <tr><td style="padding:10px 14px;color:#a1a1a6;">분류 / 심각도</td><td style="padding:10px 14px;color:#f5f5f7;text-align:right;font-weight:600;">${escapeHtml(category)} / ${escapeHtml(severity)}</td></tr>
      <tr><td style="padding:10px 14px;border-top:1px solid rgba(255,255,255,0.06);color:#a1a1a6;">제보자</td><td style="padding:10px 14px;border-top:1px solid rgba(255,255,255,0.06);color:#f5f5f7;text-align:right;">${escapeHtml(reporter)}</td></tr>
      <tr><td style="padding:10px 14px;border-top:1px solid rgba(255,255,255,0.06);color:#a1a1a6;">경로</td><td style="padding:10px 14px;border-top:1px solid rgba(255,255,255,0.06);color:#f5f5f7;text-align:right;">${escapeHtml(route)}</td></tr>
      <tr><td style="padding:10px 14px;border-top:1px solid rgba(255,255,255,0.06);color:#a1a1a6;">뷰포트 / 기기</td><td style="padding:10px 14px;border-top:1px solid rgba(255,255,255,0.06);color:#f5f5f7;text-align:right;">${escapeHtml(viewport)} · ${escapeHtml(deviceInfo)}</td></tr>
      <tr><td style="padding:10px 14px;border-top:1px solid rgba(255,255,255,0.06);color:#a1a1a6;">앱 버전</td><td style="padding:10px 14px;border-top:1px solid rgba(255,255,255,0.06);color:#f5f5f7;text-align:right;">${escapeHtml(appVersion)}</td></tr>
    </table>
    <div style="margin:0 0 16px;padding:14px 16px;background:#1c1c20;border-radius:12px;font-size:14px;line-height:1.6;color:#f5f5f7;white-space:pre-wrap;">${escapeHtml(message)}</div>
    ${
      safeScreenshotUrl
        ? `<div style="margin:0 0 16px;">
            <a href="${escapeHtml(safeScreenshotUrl)}" style="display:inline-block;padding:10px 18px;border-radius:999px;background:#f5f5f7;color:#0b0b0d;font-size:13px;font-weight:600;text-decoration:none;">첨부 스크린샷 열기 (7일 유효)</a>
          </div>`
        : ''
    }
    ${
      diagnosticsSnippet
        ? `<pre style="margin:0;padding:12px 14px;background:#0f0f12;border:1px solid rgba(255,255,255,0.08);border-radius:10px;font-size:11px;line-height:1.5;color:#aeaeb2;overflow-x:auto;white-space:pre-wrap;">${escapeHtml(diagnosticsSnippet)}</pre>`
        : ''
    }`;

  const html = renderMonochromeCard({
    lang: 'ko',
    eyebrow: 'CBT · P0 CRASH ALERT',
    title: `긴급 CBT 리포트 #${reportId}`,
    bodyHtml,
    footerHtml: `접수 시각(UTC): ${escapeHtml(createdAt)}`,
  });

  return sendEmail(
    {
      to: recipient,
      subject,
      html,
      text,
      replyTo: report?.user_email || report?.userEmail || undefined,
    },
    options
  );
}

export async function sendCbtDailyDigestEmail(
  { to = undefined, subject = undefined, html = '', text = '' },
  options = {}
) {
  const env = options.env || process.env;
  const recipient = to || resolveFounderEmail(env);
  const cleanSubject =
    String(subject || '').trim() ||
    `[iNVTRY CBT] 일일 피드백 요약 (${new Date().toISOString().slice(0, 10)})`;

  return sendEmail(
    {
      to: recipient,
      subject: cleanSubject,
      html: String(html || ''),
      text: String(text || ''),
      replyTo: resolveFounderEmail(env),
    },
    options
  );
}
