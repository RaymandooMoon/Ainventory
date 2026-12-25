/**
 * server/devHqReportMailer.js
 * ---------------------------------------------------------------------------
 * Strict Dual-Channel Executive Email Reporter for ainvtry Autonomous HQ.
 *
 * Constitutional Mandate (ops/company/charter.json):
 *   Only TWO reporting channels are ever permitted to contact Chairman Raymond Moon
 *   (raymond@ainvtry.com):
 *     1) `CEO_DIRECT_REPORT`        -> `[iNVTRY CEO 직보]` (Julian "Anchor" Vance, 2.0x)
 *     2) `ALL_HANDS_MINUTES_REPORT` -> `[iNVTRY 전사 회의록]` (Audited by ARO Claire "Mirror" Seo, 1.5x)
 *
 * Security invariants:
 *   - Recipient is hard-locked to `env.CHAIRMAN_EMAIL || 'raymond@ainvtry.com'`.
 *   - Never prints, logs, or embeds raw API keys or secret values.
 *   - Prints an ARO audit signature line ONLY when a complete attestation record
 *     with auditor, timestamp, evidenceId, and sodCompliance === true is passed.
 *   - Blocks minutes explicitly marked `sodCompliance === false` (`ARO_ATTESTATION_REQUIRED`);
 *     minutes without a complete attestation record may go out only labeled as
 *     `감사 확인 전 (초안) / Not audited yet (draft)`.
 */

import { deliverResendEmail, getKstNowParts } from '../scripts/send-founder-briefing-email.mjs';

export const DEFAULT_CHAIRMAN_EMAIL = 'raymond@ainvtry.com';
export const DEFAULT_HQ_FROM_EMAIL = 'iNVTRY HQ <newsletter@ainvtry.com>';

export const PERMITTED_REPORT_CHANNELS = Object.freeze({
  CEO_DIRECT_REPORT: Object.freeze({
    id: 'CEO_DIRECT_REPORT',
    subjectPrefix: '[iNVTRY CEO 직보]',
    senderLabel: 'Julian "Anchor" Vance · CEO (2.0x)',
  }),
  ALL_HANDS_MINUTES_REPORT: Object.freeze({
    id: 'ALL_HANDS_MINUTES_REPORT',
    subjectPrefix: '[iNVTRY 전사 회의록]',
    senderLabel: 'iNVTRY Board Secretariat',
  }),
});

export function hasVerifiedAuditAttestation(attestation) {
  if (!attestation || typeof attestation !== 'object') return false;
  if (attestation.sodCompliance !== true) return false;
  const stripCtl = (val) => String(val || '').replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
  const auditor = stripCtl(attestation.auditor);
  const attestedAt = stripCtl(attestation.attestedAt || attestation.time);
  const evidenceId = stripCtl(attestation.evidenceId);
  return Boolean(auditor && attestedAt && evidenceId);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function resolveChairmanRecipient(env = process.env) {
  const candidate = String(env.CHAIRMAN_EMAIL || '').trim().toLowerCase();
  if (candidate && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(candidate)) {
    return candidate;
  }
  return DEFAULT_CHAIRMAN_EMAIL;
}

export function validateDualChannelReportPayload(payload = {}) {
  const channel = String(payload.channel || '').trim();
  if (!Object.prototype.hasOwnProperty.call(PERMITTED_REPORT_CHANNELS, channel)) {
    return {
      ok: false,
      code: 'FORBIDDEN_REPORT_CHANNEL',
      error: '헌법상 허용된 2개 보고 채널(CEO 직보 / 전사 회의록)만 발송할 수 있습니다.',
    };
  }

  const stripCtl = (val) => String(val || '').replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
  const headline = stripCtl(payload.headline);
  if (!headline || headline.length > 160) {
    return {
      ok: false,
      code: 'INVALID_REPORT_HEADLINE',
      error: '보고 제목은 1~160자 이내여야 합니다.',
    };
  }

  const summaryLines = Array.isArray(payload.summaryLines)
    ? payload.summaryLines.map((line) => stripCtl(line)).filter(Boolean).slice(0, 12)
    : [];
  if (summaryLines.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_REPORT_BODY',
      error: '최소 1줄 이상의 보고 본문이 필요합니다.',
    };
  }

  const rawAttestation = payload.aroAuditAttestation;
  if (
    channel === 'ALL_HANDS_MINUTES_REPORT' &&
    rawAttestation &&
    typeof rawAttestation === 'object' &&
    rawAttestation.sodCompliance === false
  ) {
    return {
      ok: false,
      code: 'ARO_ATTESTATION_REQUIRED',
      error: '직무분리(SoD) 감찰 미적합 회의록은 발송할 수 없습니다.',
    };
  }
  const verifiedAttestation = hasVerifiedAuditAttestation(rawAttestation)
    ? {
        auditor: stripCtl(rawAttestation.auditor).slice(0, 120),
        attestedAt: stripCtl(rawAttestation.attestedAt || rawAttestation.time).slice(0, 64),
        evidenceId: stripCtl(rawAttestation.evidenceId).slice(0, 80),
        sodCompliance: true,
      }
    : null;

  return {
    ok: true,
    normalized: {
      channel,
      headline,
      summaryLines,
      minutesId: payload.minutesId ? stripCtl(payload.minutesId).slice(0, 48) : null,
      quorumSummary: payload.quorumSummary ? stripCtl(payload.quorumSummary).slice(0, 80) : null,
      aroAuditAttestation: verifiedAttestation,
    },
  };
}

export function buildDualChannelReportEmail(payload, { now = new Date(), env = process.env } = {}) {
  const checked = validateDualChannelReportPayload(payload);
  if (!checked.ok) {
    const err = new Error(checked.error);
    err.code = checked.code;
    throw err;
  }

  const { channel, headline, summaryLines, minutesId, quorumSummary, aroAuditAttestation } =
    checked.normalized;
  const spec = PERMITTED_REPORT_CHANNELS[channel];
  const kst = getKstNowParts(now);
  const dateLabel = kst.dateStr || now.toISOString().slice(0, 10);
  const recipient = resolveChairmanRecipient(env);

  const hasAttestation = hasVerifiedAuditAttestation(aroAuditAttestation);
  const draftSuffix =
    channel === 'ALL_HANDS_MINUTES_REPORT' && !hasAttestation && !headline.includes('감사 확인 전')
      ? ' · 감사 확인 전 (초안)'
      : '';
  const subjectTag =
    channel === 'ALL_HANDS_MINUTES_REPORT' && minutesId
      ? `${spec.subjectPrefix} ${minutesId} · ${headline}${draftSuffix}`
      : `${spec.subjectPrefix} ${dateLabel} · ${headline}${draftSuffix}`;

  const itemsHtml = summaryLines
    .map(
      (line) =>
        `<li style="margin:0 0 8px 0;color:#1d1d1f;font-size:14px;line-height:1.6;">${escapeHtml(line)}</li>`
    )
    .join('');

  const auditBlockHtml =
    channel === 'ALL_HANDS_MINUTES_REPORT'
      ? hasAttestation
        ? `<div style="margin-top:16px;padding:12px 14px;border-radius:12px;background:#f5f5f7;border:1px solid #e5e5ea;font-size:12px;color:#515154;">
             <strong style="color:#1d1d1f;">ARO 내부통제 감찰 서명:</strong> ${escapeHtml(
               aroAuditAttestation.auditor
             )} · 시각 ${escapeHtml(aroAuditAttestation.attestedAt)} · 근거 ${escapeHtml(
               aroAuditAttestation.evidenceId
             )} · 직무분리(SoD) 적합${
               quorumSummary ? ` · 의결 정족수 ${escapeHtml(quorumSummary)}` : ''
             }
           </div>`
        : `<div style="margin-top:16px;padding:12px 14px;border-radius:12px;background:#f5f5f7;border:1px solid #e5e5ea;font-size:12px;color:#515154;">
             감사 확인 전 (초안) / Not audited yet (draft)
           </div>`
      : '';

  const html = `<!doctype html>
<html lang="ko">
<body style="margin:0;padding:24px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Pretendard',sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e5e5ea;border-radius:18px;padding:24px;">
    <div style="font-size:11px;font-weight:600;letter-spacing:0.06em;color:#636366;text-transform:uppercase;">
      ${escapeHtml(spec.senderLabel)}
    </div>
    <h1 style="margin:8px 0 4px 0;font-size:18px;color:#1d1d1f;line-height:1.35;">
      ${escapeHtml(headline)}
    </h1>
    <div style="font-size:12px;color:#8e8e93;margin-bottom:18px;font-variant-numeric:tabular-nums;">
      발신 시각: ${escapeHtml(dateLabel)} KST · 수신: Raymond Moon 의장님 단독 보고
    </div>
    <ul style="margin:0;padding-left:18px;">
      ${itemsHtml}
    </ul>
    ${auditBlockHtml}
    <div style="margin-top:20px;padding-top:14px;border-top:1px solid #e5e5ea;font-size:12px;color:#636366;">
      가상 사옥 실시간 관제: <a href="https://ainvtry.com/dev-office" style="color:#1d1d1f;font-weight:600;">https://ainvtry.com/dev-office</a>
    </div>
  </div>
</body>
</html>`;

  const text = [
    `${spec.subjectPrefix} ${headline}${draftSuffix}`,
    `발신: ${spec.senderLabel}`,
    `일시: ${dateLabel} KST`,
    '',
    ...summaryLines.map((line, i) => `${i + 1}. ${line}`),
    channel === 'ALL_HANDS_MINUTES_REPORT'
      ? hasAttestation
        ? `\nARO 내부통제 감찰 서명: ${aroAuditAttestation.auditor} · 시각 ${aroAuditAttestation.attestedAt} · 근거 ${aroAuditAttestation.evidenceId} · 직무분리(SoD) 적합`
        : '\n감사 확인 전 (초안) / Not audited yet (draft)'
      : '',
    quorumSummary ? `\n정족수: ${quorumSummary}` : '',
    '\n사옥 관제: https://ainvtry.com/dev-office',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    to: [recipient],
    from: String(env.HQ_REPORT_FROM_EMAIL || DEFAULT_HQ_FROM_EMAIL).trim(),
    subject: subjectTag,
    html,
    text,
    channel,
  };
}

export async function dispatchDualChannelReportEmail(
  payload,
  { env = process.env, fetchImpl = fetch, now = new Date(), dryRun = false } = {}
) {
  const built = buildDualChannelReportEmail(payload, { now, env });
  if (dryRun) {
    return {
      ok: true,
      delivered: false,
      dryRun: true,
      reason: 'DRY_RUN',
      channel: built.channel,
      subject: built.subject,
      recipientCount: built.to.length,
    };
  }
  const apiKey = String(env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      delivered: false,
      dryRun: false,
      reason: 'RESEND_API_KEY_NOT_CONFIGURED',
      channel: built.channel,
      subject: built.subject,
      recipientCount: built.to.length,
    };
  }

  try {
    const delivery = await deliverResendEmail({
      resendApiKey: apiKey,
      fromEmail: built.from,
      toEmail: built.to.join(','),
      subject: built.subject,
      html: built.html,
      text: built.text,
      fetchImpl,
    });
    const sent = Boolean(delivery?.sent);
    return {
      ok: sent,
      delivered: sent,
      dryRun: false,
      ...(sent ? {} : { reason: delivery?.reason || 'DELIVERY_FAILED' }),
      messageId: delivery?.messageId || delivery?.id || null,
      channel: built.channel,
      subject: built.subject,
      recipientCount: built.to.length,
    };
  } catch {
    return {
      ok: false,
      delivered: false,
      dryRun: false,
      reason: 'DELIVERY_FAILED',
      channel: built.channel,
      subject: built.subject,
      recipientCount: built.to.length,
    };
  }
}
