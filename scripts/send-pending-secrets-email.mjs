#!/usr/bin/env node
/**
 * scripts/send-pending-secrets-email.mjs
 * ---------------------------------------------------------------------------
 * Canonical Production Secrets Checklist Sync & Automated Founder Emailer.
 *
 * Capabilities:
 *  1. `--sync-md`  : Regenerates `docs/PRODUCTION_SECRETS_CHECKLIST.md` from
 *                    `docs/PRODUCTION_SECRETS_CHECKLIST.json` so Markdown & JSON
 *                    never drift.
 *  2. `--check-md` : Verifies Markdown matches JSON (exits non-zero on drift).
 *  3. Default / `--dry-run` / `--diff-base <sha>`:
 *                    Collects all `status === "pending"` secrets, highlights any
 *                    items newly added since `--diff-base`, renders a crisp Apple
 *                    HIG monochrome HTML + plain-text checklist email, and sends
 *                    via Resend HTTPS API (`RESEND_API_KEY`) to `CBT_FOUNDER_EMAIL`
 *                    (default: `raymond@ainvtry.com`).
 *                    Exits 0 cleanly with setup notice if `RESEND_API_KEY` is unset.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..');
const DEFAULT_JSON_PATH = path.join(REPO_ROOT, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.json');
const DEFAULT_MD_PATH = path.join(REPO_ROOT, 'docs', 'PRODUCTION_SECRETS_CHECKLIST.md');
const RESEND_API_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM_EMAIL = 'iNVTRY Ops <newsletter@ainvtry.com>';
const DEFAULT_RECIPIENT = 'raymond@ainvtry.com';
const PRIORITY_ORDER = ['P0', 'P1', 'P2'];

const PRIORITY_META = {
  P0: {
    titleKo: 'P0 · 자동 이메일 및 CBT 일일 배치 (가장 먼저 등록 추천)',
    badgeBg: '#111111',
    badgeFg: '#ffffff',
    descKo: '이 항목들을 등록하면 새 시크릿 자동 알림과 매일 08:00 KST CBT 브리핑이 바로 동작합니다.',
  },
  P1: {
    titleKo: 'P1 · 실서비스 핵심 기능 활성화 (결제 · Apple 로그인 · 푸시 · 지도)',
    badgeBg: '#f4f4f5',
    badgeFg: '#18181b',
    descKo: '미등록 상태에서도 앱·CBT는 정상 작동하며, 실결제/정식 오픈 시점에 맞춰 차례대로 등록하시면 됩니다.',
  },
  P2: {
    titleKo: 'P2 · 네이티브 스토어 배포 · 글로벌 결제 · 운영 튜닝',
    badgeBg: '#fafafa',
    badgeFg: '#52525b',
    descKo: 'iOS TestFlight 자동 업로드, 해외 Stripe 결제, AI 쿼터 커스터마이징 등 확장 시점에 등록하는 선택 키입니다.',
  },
};

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function maskEmail(addr) {
  const cleaned = String(addr || '').trim();
  const at = cleaned.indexOf('@');
  if (at === -1) return '***';
  const local = cleaned.slice(0, at);
  const domain = cleaned.slice(at + 1);
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}

export function parseRecipients(raw, fallback = DEFAULT_RECIPIENT) {
  const source = String(raw || '').trim() || fallback;
  const out = [];
  for (const part of source.replace(/;/g, ',').split(',')) {
    const cleaned = part.trim();
    if (cleaned && cleaned.includes('@') && !out.includes(cleaned)) {
      out.push(cleaned);
    }
  }
  return out;
}

export function formatKstDate(date = new Date()) {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const yyyy = kst.getUTCFullYear();
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Loads and validates the production secrets checklist JSON registry.
 * @param {string} [jsonPath]
 */
export function loadChecklistRegistry(jsonPath = DEFAULT_JSON_PATH) {
  const raw = fs.readFileSync(jsonPath, 'utf8');
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.items)) {
    throw new Error(`Invalid checklist JSON at ${jsonPath}`);
  }
  return data;
}

/**
 * Detects item IDs that were newly added or changed to pending compared to a base Git SHA.
 * @param {Record<string, any>} currentRegistry
 * @param {string} diffBaseSha
 * @param {string} [cwd]
 * @returns {string[]}
 */
export function detectNewlyAddedPendingIds(currentRegistry, diffBaseSha, cwd = REPO_ROOT) {
  const cleanBase = String(diffBaseSha || '').trim();
  if (!cleanBase || /^0+$/.test(cleanBase)) return [];
  try {
    const prevRaw = execFileSync(
      'git',
      ['show', `${cleanBase}:docs/PRODUCTION_SECRETS_CHECKLIST.json`],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const prev = JSON.parse(prevRaw);
    const prevIds = new Set(
      (Array.isArray(prev?.items) ? prev.items : []).map((item) => String(item.id || ''))
    );
    return currentRegistry.items
      .filter((item) => item.status === 'pending' && !prevIds.has(String(item.id || '')))
      .map((item) => String(item.id));
  } catch {
    // First commit introducing the file -> treat all pending items as newly collected
    return currentRegistry.items
      .filter((item) => item.status === 'pending')
      .map((item) => String(item.id));
  }
}

/**
 * Generates canonical human-readable Markdown from the JSON registry.
 * @param {Record<string, any>} registry
 * @returns {string}
 */
export function renderChecklistMarkdown(registry) {
  const items = Array.isArray(registry.items) ? registry.items : [];
  const pending = items.filter((item) => item.status === 'pending');
  const registered = items.filter((item) => item.status === 'registered');
  const repo = registry.repository || 'RaymandooMoon/Ainventory';
  const gcpProject = registry.gcpProjectId || 'ainventory-514018';
  const lines = [];

  lines.push('# iNVTRY 운영 환경 시크릿 · 환경변수 설정 체크리스트');
  lines.push('');
  lines.push(
    '> 이 문서는 [`docs/PRODUCTION_SECRETS_CHECKLIST.json`](PRODUCTION_SECRETS_CHECKLIST.json)에서 자동 생성됩니다(`npm run secrets:sync`).'
  );
  lines.push(
    '> 새로운 운영 시크릿이 추가되어 `main`에 반영될 때마다 GitHub Actions([`pending-secrets-notify.yml`](../.github/workflows/pending-secrets-notify.yml))가 미등록 항목을 모아 대표님 이메일(`raymond@ainvtry.com`)로 자동 발송합니다.'
  );
  lines.push('');
  lines.push(`- **최종 갱신일**: \`${registry.updatedAt || formatKstDate()}\``);
  lines.push(`- **미등록(대기) 항목**: **${pending.length}건** (P0: ${pending.filter((i) => i.priority === 'P0').length}건 · P1: ${pending.filter((i) => i.priority === 'P1').length}건 · P2: ${pending.filter((i) => i.priority === 'P2').length}건)`);
  lines.push(`- **체크리스트 내 완료 항목**: ${registered.length}건`);
  lines.push(`- **GitHub Secrets 설정 경로**: https://github.com/${repo}/settings/secrets/actions`);
  lines.push(`- **GCP Secret Manager 경로**: https://console.cloud.google.com/security/secret-manager?project=${gcpProject}`);
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 10초 빠른 시작: 자동 이메일부터 먼저 켜기');
  lines.push('');
  lines.push(
    '현재 Cloud Run에 이미 연결된 **Resend API 키**(`AINVENTORY_RESEND_API_KEY`) 1개만 GitHub Actions Secret에 복사하면, 앞으로 새 시크릿이 생길 때마다 모아서 이메일로 받아보실 수 있고 매일 08:00 KST CBT 브리핑 메일도 활성화됩니다.'
  );
  lines.push('');
  lines.push('```bash');
  lines.push('# 1) GitHub Actions Secret에 Resend API 키 등록 (자동 이메일 활성화)');
  lines.push(`gh secret set RESEND_API_KEY --repo ${repo}`);
  lines.push('');
  lines.push('# 2) 등록 직후 체크리스트 이메일 즉시 시험 발송');
  lines.push(`gh workflow run pending-secrets-notify.yml --repo ${repo}`);
  lines.push('```');
  lines.push('');

  for (const prio of PRIORITY_ORDER) {
    const group = items.filter((item) => item.priority === prio);
    if (group.length === 0) continue;
    const meta = PRIORITY_META[prio];
    lines.push('---');
    lines.push('');
    lines.push(`## ${meta.titleKo}`);
    lines.push('');
    lines.push(meta.descKo);
    lines.push('');
    lines.push('| 상태 | 키 이름 | 등록 위치 | 용도 및 활성화 기능 | 발급 / 설정 방법 |');
    lines.push('| :---: | :--- | :--- | :--- | :--- |');
    for (const item of group) {
      const box = item.status === 'registered' ? '✅ 완료' : '⬜ 미등록';
      const targets = (Array.isArray(item.targets) ? item.targets : []).join(', ');
      const purpose = String(item.purposeKo || '').replace(/\|/g, '\\|');
      const how = String(item.whereToGetKo || '').replace(/\|/g, '\\|');
      lines.push(
        `| ${box} | \`${item.key}\` | ${targets} | ${purpose} | ${how} |`
      );
    }
    lines.push('');
  }

  const already = registry.alreadyRegistered || {};
  lines.push('---');
  lines.push('');
  lines.push('## 이미 등록 완료되어 동작 중인 운영 설정 (참고)');
  lines.push('');
  lines.push(
    `- **GitHub Actions Secrets (${(already.githubSecrets || []).length}개)**: ${(already.githubSecrets || []).map((k) => `\`${k}\``).join(', ') || '없음'}`
  );
  lines.push(
    `- **GitHub Actions Variables (${(already.githubVars || []).length}개)**: ${(already.githubVars || []).map((k) => `\`${k}\``).join(', ') || '없음'}`
  );
  lines.push(
    `- **GCP Cloud Run Secret Manager (${(already.cloudRunSecrets || []).length}개)**: ${(already.cloudRunSecrets || []).map((k) => `\`${k}\``).join(', ') || '없음'}`
  );
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 등록 완료 처리 방법');
  lines.push('');
  lines.push(
    '시크릿을 등록하신 뒤 [`docs/PRODUCTION_SECRETS_CHECKLIST.json`](PRODUCTION_SECRETS_CHECKLIST.json)에서 해당 항목의 `"status"`를 `"registered"`로 바꾸고 `npm run secrets:sync`를 실행하거나, Antigravity에게 "방금 OO 키 등록했어"라고 말씀해 주시면 즉시 완료 처리해 드립니다.'
  );
  lines.push('');

  return `${lines.join('\n')}`;
}

/**
 * Renders the consolidated pending secrets HTML + plain-text email.
 * @param {{
 *   registry: Record<string, any>;
 *   newlyAddedIds?: string[];
 *   dateKst?: string;
 *   triggerReason?: string;
 * }} params
 */
export function renderPendingSecretsEmail({
  registry,
  newlyAddedIds = [],
  dateKst = formatKstDate(),
  triggerReason = 'checklist_updated',
}) {
  const items = Array.isArray(registry?.items) ? registry.items : [];
  const pending = items.filter((item) => item.status === 'pending');
  const newIdSet = new Set(newlyAddedIds.map(String));
  const newlyAdded = pending.filter((item) => newIdSet.has(String(item.id)));
  const repo = registry?.repository || 'RaymandooMoon/Ainventory';
  const gcpProject = registry?.gcpProjectId || 'ainventory-514018';
  const ghSecretsUrl = `https://github.com/${repo}/settings/secrets/actions`;
  const gcpSecretsUrl = `https://console.cloud.google.com/security/secret-manager?project=${gcpProject}`;

  const subject =
    newlyAdded.length > 0
      ? `[iNVTRY] 신규 운영 시크릿 +${newlyAdded.length}건 포함 미등록 총 ${pending.length}건 (${dateKst})`
      : `[iNVTRY] 미등록 운영 시크릿 체크리스트 모음 · 총 ${pending.length}건 (${dateKst})`;

  const renderCard = (item, highlightNew = false) => {
    const targets = (Array.isArray(item.targets) ? item.targets : []).join(' · ');
    const badge = highlightNew
      ? '<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#111111;color:#ffffff;font-size:11px;font-weight:700;margin-right:6px;">NEW</span>'
      : '';
    return `
      <div style="border:1px solid #e4e4e7;border-radius:12px;padding:14px 16px;margin-bottom:10px;background:#ffffff;">
        <div style="margin-bottom:6px;">
          ${badge}<code style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;font-weight:700;color:#111111;">${escapeHtml(item.key)}</code>
        </div>
        <div style="font-size:12px;color:#52525b;margin-bottom:6px;">
          <strong>등록 위치:</strong> ${escapeHtml(targets)} &nbsp;·&nbsp; <strong>분류:</strong> ${escapeHtml(item.category || '-')} (${escapeHtml(item.addedIn || '-')})
        </div>
        <div style="font-size:13px;color:#18181b;line-height:1.55;margin-bottom:6px;">
          ${escapeHtml(item.purposeKo)}
        </div>
        <div style="font-size:12px;color:#52525b;line-height:1.5;">
          <strong>발급·설정:</strong> ${escapeHtml(item.whereToGetKo)}
        </div>
      </div>`;
  };

  const newSectionHtml =
    newlyAdded.length > 0
      ? `
        <div style="margin:20px 0 24px 0;">
          <div style="font-size:13px;font-weight:700;letter-spacing:-0.01em;color:#111111;margin-bottom:10px;">
            이번 업데이트에서 새로 생긴 미등록 시크릿 (${newlyAdded.length}건)
          </div>
          ${newlyAdded.map((item) => renderCard(item, true)).join('')}
        </div>`
      : '';

  const groupedSectionsHtml = PRIORITY_ORDER.map((prio) => {
    const group = pending.filter((item) => item.priority === prio);
    if (group.length === 0) return '';
    const meta = PRIORITY_META[prio];
    return `
      <div style="margin:22px 0;">
        <div style="margin-bottom:8px;">
          <span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${meta.badgeBg};color:${meta.badgeFg};font-size:11px;font-weight:700;margin-right:8px;">${prio}</span>
          <span style="font-size:14px;font-weight:700;color:#111111;">${escapeHtml(meta.titleKo.replace(/^P\d\s*·\s*/, ''))} (${group.length}건)</span>
        </div>
        <div style="font-size:12px;color:#71717a;margin-bottom:10px;">${escapeHtml(meta.descKo)}</div>
        ${group.map((item) => renderCard(item, newIdSet.has(String(item.id)))).join('')}
      </div>`;
  }).join('');

  const html = `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:24px 12px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard','Noto Sans KR',sans-serif;color:#111111;">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:16px;padding:28px 24px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#71717a;text-transform:uppercase;">iNVTRY OPS · PRODUCTION SECRETS CHECKLIST</div>
    <h1 style="font-size:20px;line-height:1.35;margin:8px 0 8px 0;color:#111111;">미등록 운영 시크릿 모음 (${pending.length}건)</h1>
    <p style="font-size:13px;color:#52525b;line-height:1.6;margin:0 0 18px 0;">
      ${escapeHtml(dateKst)} 기준 아직 등록되지 않은 선택 운영 시크릿과 환경변수를 한곳에 모았습니다.
      미등록 상태에서도 기존 CBT 앱과 배포는 안전하게 작동하며, 필요한 기능을 여실 때 아래 링크에서 등록하시면 됩니다.
    </p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px;">
      <a href="${ghSecretsUrl}" style="display:inline-block;padding:9px 14px;border-radius:999px;background:#111111;color:#ffffff;text-decoration:none;font-size:12px;font-weight:600;">GitHub Actions Secrets 열기</a>
      <a href="${gcpSecretsUrl}" style="display:inline-block;padding:9px 14px;border-radius:999px;background:#f4f4f5;color:#111111;border:1px solid #d4d4d8;text-decoration:none;font-size:12px;font-weight:600;">GCP Secret Manager 열기</a>
    </div>
    ${newSectionHtml}
    ${groupedSectionsHtml}
    <div style="margin-top:24px;padding-top:14px;border-top:1px solid #e4e4e7;font-size:11.5px;color:#71717a;line-height:1.6;">
      Trigger: ${escapeHtml(triggerReason)} · 원본 체크리스트: <code>docs/PRODUCTION_SECRETS_CHECKLIST.md</code><br/>
      등록을 마치신 키는 Antigravity에게 알려주시거나 JSON의 <code>status</code>를 <code>registered</code>로 바꾸면 다음 안내에서 제외됩니다.
    </div>
  </div>
</body>
</html>`;

  const textLines = [
    `[iNVTRY] 미등록 운영 시크릿 체크리스트 모음 (${dateKst}) — 총 ${pending.length}건`,
    `GitHub Secrets: ${ghSecretsUrl}`,
    `GCP Secret Manager: ${gcpSecretsUrl}`,
    '',
  ];
  if (newlyAdded.length > 0) {
    textLines.push(`== 이번에 새로 추가된 시크릿 (${newlyAdded.length}건) ==`);
    for (const item of newlyAdded) {
      textLines.push(`- [NEW][${item.priority}] ${item.key} (${(item.targets || []).join(', ')})`);
      textLines.push(`  용도: ${item.purposeKo}`);
      textLines.push(`  설정: ${item.whereToGetKo}`);
    }
    textLines.push('');
  }
  for (const prio of PRIORITY_ORDER) {
    const group = pending.filter((item) => item.priority === prio);
    if (group.length === 0) continue;
    textLines.push(`== ${PRIORITY_META[prio].titleKo} (${group.length}건) ==`);
    for (const item of group) {
      textLines.push(`- [ ] ${item.key} (${(item.targets || []).join(', ')})`);
      textLines.push(`  용도: ${item.purposeKo}`);
      textLines.push(`  설정: ${item.whereToGetKo}`);
    }
    textLines.push('');
  }

  return {
    subject,
    html,
    text: textLines.join('\n'),
    pendingCount: pending.length,
    newlyAddedCount: newlyAdded.length,
  };
}

/**
 * Dispatches the consolidated pending secrets email via Resend HTTPS API.
 */
export async function sendPendingSecretsEmail(options = {}) {
  const env = process.env;
  const jsonPath = options.jsonPath || DEFAULT_JSON_PATH;
  const registry = options.registry || loadChecklistRegistry(jsonPath);
  const newlyAddedIds = Array.isArray(options.newlyAddedIds)
    ? options.newlyAddedIds
    : options.diffBaseSha
      ? detectNewlyAddedPendingIds(registry, options.diffBaseSha)
      : [];

  const rendered = renderPendingSecretsEmail({
    registry,
    newlyAddedIds,
    dateKst: options.dateKst || formatKstDate(),
    triggerReason: options.triggerReason || 'manual_or_push',
  });

  if (options.outHtmlPath) {
    const resolved = path.resolve(options.outHtmlPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, rendered.html, 'utf8');
  }

  if (options.onlyIfPending && rendered.pendingCount === 0) {
    return {
      sent: false,
      dryRun: Boolean(options.dryRun),
      skipped: true,
      skipReason: 'no_pending_secrets',
      pendingCount: 0,
      newlyAddedCount: 0,
      subject: rendered.subject,
      recipients: [],
    };
  }

  const recipients = parseRecipients(
    options.toEmail ?? env.CBT_FOUNDER_EMAIL ?? env.NOTIFY_TO_EMAIL ?? '',
    registry.recipientDefault || DEFAULT_RECIPIENT
  );
  const fromEmail =
    String(options.fromEmail ?? env.RESEND_FROM_EMAIL ?? DEFAULT_FROM_EMAIL).trim() ||
    DEFAULT_FROM_EMAIL;
  const resendApiKey = String(options.resendApiKey ?? env.RESEND_API_KEY ?? '').trim();
  const fetchImpl = options.fetchImpl || fetch;

  if (options.dryRun) {
    return {
      sent: false,
      dryRun: true,
      skipped: false,
      pendingCount: rendered.pendingCount,
      newlyAddedCount: rendered.newlyAddedCount,
      subject: rendered.subject,
      recipients: recipients.map(maskEmail),
      html: rendered.html,
      text: rendered.text,
    };
  }

  if (!resendApiKey) {
    return {
      sent: false,
      dryRun: false,
      skipped: true,
      skipReason: 'missing_resend_api_key',
      pendingCount: rendered.pendingCount,
      newlyAddedCount: rendered.newlyAddedCount,
      subject: rendered.subject,
      recipients: recipients.map(maskEmail),
    };
  }

  const sendWithFrom = async (sender) => {
    const res = await fetchImpl(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': 'ainventory-ops/1.0',
      },
      body: JSON.stringify({
        from: sender,
        to: recipients,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (res.ok) return { ok: true, status: res.status, message: '' };
    let detail = '';
    try {
      const errBody = await res.json();
      detail = String(errBody?.message || errBody?.name || '').slice(0, 240);
    } catch {
      detail = '';
    }
    return { ok: false, status: res.status, message: detail };
  };

  let delivery = await sendWithFrom(fromEmail);
  let usedFrom = fromEmail;

  // Automatic fallback to Resend's built-in onboarding sender if custom domain isn't verified yet
  if (
    !delivery.ok &&
    delivery.status === 403 &&
    !fromEmail.toLowerCase().includes('onboarding@resend.dev') &&
    /domain|verify|verified/i.test(delivery.message)
  ) {
    usedFrom = 'iNVTRY Ops <onboarding@resend.dev>';
    delivery = await sendWithFrom(usedFrom);
  }

  if (!delivery.ok) {
    throw new Error(
      `Resend API delivery failed with HTTP ${delivery.status}${delivery.message ? `: ${delivery.message}` : ''}`
    );
  }

  return {
    sent: true,
    dryRun: false,
    skipped: false,
    usedFrom,
    pendingCount: rendered.pendingCount,
    newlyAddedCount: rendered.newlyAddedCount,
    subject: rendered.subject,
    recipients: recipients.map(maskEmail),
  };
}

export function parseCliArgs(argv = []) {
  const args = {
    syncMd: false,
    checkMd: false,
    dryRun: false,
    onlyIfPending: false,
    diffBaseSha: '',
    outHtmlPath: '',
    triggerReason: 'cli',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--sync-md') args.syncMd = true;
    else if (a === '--check-md') args.checkMd = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--only-if-pending') args.onlyIfPending = true;
    else if (a === '--diff-base' && argv[i + 1]) {
      args.diffBaseSha = argv[i + 1];
      i += 1;
    } else if (a === '--out-html' && argv[i + 1]) {
      args.outHtmlPath = argv[i + 1];
      i += 1;
    } else if (a === '--trigger' && argv[i + 1]) {
      args.triggerReason = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function appendStepSummary(markdown) {
  const summaryPath = String(process.env.GITHUB_STEP_SUMMARY || '').trim();
  if (!summaryPath) return;
  try {
    fs.appendFileSync(summaryPath, `${markdown}\n`, 'utf8');
  } catch {
    // ignore outside GitHub Actions
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const registry = loadChecklistRegistry(DEFAULT_JSON_PATH);

  if (args.syncMd) {
    const md = renderChecklistMarkdown(registry);
    fs.writeFileSync(DEFAULT_MD_PATH, md, 'utf8');
    process.stdout.write(
      `[secrets-checklist] Synced docs/PRODUCTION_SECRETS_CHECKLIST.md (${registry.items.filter((i) => i.status === 'pending').length} pending).\n`
    );
    return;
  }

  if (args.checkMd) {
    const expected = renderChecklistMarkdown(registry);
    const actual = fs.existsSync(DEFAULT_MD_PATH) ? fs.readFileSync(DEFAULT_MD_PATH, 'utf8') : '';
    if (actual !== expected) {
      process.stderr.write(
        '[secrets-checklist] docs/PRODUCTION_SECRETS_CHECKLIST.md is out of sync with JSON. Run `npm run secrets:sync`.\n'
      );
      process.exit(1);
    }
    process.stdout.write('[secrets-checklist] Markdown and JSON checklist are in sync.\n');
    return;
  }

  const outcome = await sendPendingSecretsEmail({
    registry,
    dryRun: args.dryRun,
    onlyIfPending: args.onlyIfPending,
    diffBaseSha: args.diffBaseSha,
    outHtmlPath: args.outHtmlPath || undefined,
    triggerReason: args.triggerReason,
  });

  if (outcome.skipped) {
    process.stdout.write(
      `::notice::Pending secrets email skipped cleanly (${outcome.skipReason}; pending=${outcome.pendingCount}).\n`
    );
    appendStepSummary(
      `## Pending Secrets Checklist Email (Skipped)\n\n- **Reason:** \`${outcome.skipReason}\`\n- **Pending Items:** ${outcome.pendingCount}\n- **Next Step:** Register \`RESEND_API_KEY\` in GitHub Actions Secrets to enable automatic emails.\n`
    );
    return;
  }

  if (outcome.dryRun) {
    process.stdout.write(
      `[secrets-checklist] DRY-RUN Subject: ${outcome.subject} | Recipients: ${outcome.recipients.length}\n`
    );
    appendStepSummary(
      `## Pending Secrets Checklist Email (Dry Run)\n\n- **Subject:** ${outcome.subject}\n- **Pending Items:** ${outcome.pendingCount} (Newly Added: ${outcome.newlyAddedCount})\n`
    );
    return;
  }

  process.stdout.write(
    `[secrets-checklist] Sent "${outcome.subject}" to ${outcome.recipients.length} recipient(s)\n`
  );
  appendStepSummary(
    `## Pending Secrets Checklist Email Sent\n\n- **Subject:** ${outcome.subject}\n- **Recipients:** ${outcome.recipients.length}\n- **Pending Items:** ${outcome.pendingCount} (Newly Added: ${outcome.newlyAddedCount})\n`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    // The mail service can repeat an address in its error text.
    process.stderr.write(`[secrets-checklist] ERROR: ${err?.code || /\bHTTP \d{3}\b/.exec(String(err?.message))?.[0] || err?.name || 'UNKNOWN'}\n`);
    process.exit(1);
  });
}
