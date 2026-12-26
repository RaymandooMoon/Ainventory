/**
 * Spatial AI HQ Platform — SaaS Stage 1~3 Pure Helpers
 *
 * - Stage 1: 30-second self-serve onboarding kit (MCP JSON, 1-line curl heartbeat, GitHub Webhook)
 * - Stage 2: Slash command (`/goal`, `/meeting`, `/deploy`, `/status`) server decomposition
 * - Stage 3: Strictly privacy-masked public status payload + XSS-safe SVG live badge
 */

export function escapeXml(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanPublicLabel(raw, maxLen = 36, fallback = 'AI HQ') {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function deriveMaskedActivityCategory(events = []) {
  const latest = Array.isArray(events) && events.length > 0 ? events[0] : null;
  if (!latest) return 'Standby';
  const action = String(latest.action || '').toUpperCase();
  const src = String(latest.sourceApp || '').toLowerCase();

  if (action === 'MEETING') return 'Boardroom Sync';
  if (action === 'APPROVAL_REQUEST') return 'Reviewing';
  if (action === 'BREAK') return 'Coffee Break';
  if (src === 'stitch') return 'Design Studio';
  if (src === 'gemini-browser') return 'Visual QA';
  if (src === 'github' || src === 'cloudflare' || src === 'gcp') return 'Engineering';
  if (action === 'WORKING' || action === 'START') return 'Active Build';
  return 'Standby';
}

/**
 * Strictly allowlisted public telemetry payload.
 * Security invariant: NEVER returns raw event titles, PR URLs, commit messages,
 * approval details, commands, audit logs, repo slugs, or credentials.
 */
export function buildPublicStatusPayload({ tenantId, brandName, store, pack }) {
  const events = Array.isArray(store?.events) ? store.events : [];
  const integrations = store?.integrations && typeof store.integrations === 'object' ? store.integrations : {};
  const totalAgents = Math.max(1, Math.min(6, Array.isArray(pack?.agents) ? pack.agents.length : 3));

  const nowMs = Date.now();
  const recentCutoffMs = nowMs - 30 * 60 * 1000;
  const recentAgentIds = new Set();
  for (const ev of events) {
    const ts = Date.parse(ev?.createdAtIso || ev?.timestampIso || '');
    if (!Number.isNaN(ts) && ts >= recentCutoffMs && ev?.agentId) {
      recentAgentIds.add(String(ev.agentId));
    }
  }

  const healthyConnectors = Object.values(integrations).filter(
    (item) => item && (item.status === 'ok' || item.status === 'active')
  ).length;
  const totalConnectors = Math.max(6, Object.keys(integrations).length || 6);
  const connectedViewers =
    store?.subscribers && typeof store.subscribers.size === 'number' ? store.subscribers.size : 0;

  const isLive = recentAgentIds.size > 0 || healthyConnectors > 0 || connectedViewers > 0;
  const activeAgents = recentAgentIds.size > 0 ? Math.min(totalAgents, recentAgentIds.size) : isLive ? totalAgents : 0;
  const activityCategory = deriveMaskedActivityCategory(events);
  const updatedAtIso = events[0]?.createdAtIso || events[0]?.timestampIso || new Date().toISOString();
  const safeTenantId = encodeURIComponent(String(tenantId || 'invtry-hq'));

  return {
    ok: true,
    privacyMasked: true,
    tenantId: String(tenantId || 'invtry-hq'),
    brandName: cleanPublicLabel(brandName || pack?.tenant?.brandName, 32, 'iNVTRY'),
    status: isLive ? 'live' : 'standby',
    activeAgents,
    totalAgents,
    activityCategory,
    healthyConnectors,
    totalConnectors,
    connectedViewers,
    updatedAtIso,
    publicSharePath: `/dev-slice/?tenant=${safeTenantId}&view=public`,
    badgePath: `/api/office-platform/v1/tenants/${safeTenantId}/badge.svg`,
  };
}

function estimateTextWidth(text) {
  let width = 0;
  for (const ch of String(text || '')) {
    width += ch.charCodeAt(0) > 127 ? 10.5 : 6.4;
  }
  return Math.ceil(width);
}

/**
 * Renders a crisp Apple HIG monochrome live status SVG badge.
 * All dynamic text is strictly XML-escaped to prevent SVG/XSS injection.
 */
export function renderPublicStatusBadgeSvg({
  brandName = 'iNVTRY',
  status = 'live',
  activeAgents = 3,
  totalAgents = 3,
  activityCategory = 'Active Build',
}) {
  const leftLabel = cleanPublicLabel(`${brandName} AI HQ`, 28, 'AI HQ');
  const safeActive = Math.max(0, Math.min(99, Number(activeAgents) || 0));
  const safeTotal = Math.max(1, Math.min(99, Number(totalAgents) || 3));
  const rightLabel =
    status === 'live'
      ? `${safeActive}/${safeTotal} Active · ${cleanPublicLabel(activityCategory, 20, 'Live')}`
      : `Standby · ${safeTotal} Agents`;

  const dotColor = status === 'live' ? '#4ADE80' : '#A1A1AA';
  const leftWidth = Math.max(82, estimateTextWidth(leftLabel) + 22);
  const rightWidth = Math.max(118, estimateTextWidth(rightLabel) + 32);
  const totalWidth = leftWidth + rightWidth;

  const escapedLeft = escapeXml(leftLabel);
  const escapedRight = escapeXml(rightLabel);
  const ariaTitle = escapeXml(`${leftLabel}: ${rightLabel}`);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="24" role="img" aria-label="${ariaTitle}">`,
    `<title>${ariaTitle}</title>`,
    `<clipPath id="r"><rect width="${totalWidth}" height="24" rx="6" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#r)">`,
    `<rect width="${leftWidth}" height="24" fill="#18181B"/>`,
    `<rect x="${leftWidth}" width="${rightWidth}" height="24" fill="#0E0F12"/>`,
    `<rect x="${leftWidth}" width="1" height="24" fill="#27272A"/>`,
    `<rect width="${totalWidth}" height="24" rx="6" fill="none" stroke="#3F3F46" stroke-width="1"/>`,
    `</g>`,
    `<g font-family="Inter,-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11" font-weight="600">`,
    `<text x="${Math.round(leftWidth / 2)}" y="15.5" fill="#F4F4F5" text-anchor="middle">${escapedLeft}</text>`,
    `<circle cx="${leftWidth + 13}" cy="12" r="3.5" fill="${dotColor}"/>`,
    `<text x="${leftWidth + 23}" y="15.5" fill="#E4E4E7" text-anchor="start">${escapedRight}</text>`,
    `</g>`,
    `</svg>`,
  ].join('');
}

export function buildOnboardingKit({ tenantId, brandName, githubRepo, origin }) {
  const safeOrigin = String(origin || 'https://ainvtry.com').replace(/\/+$/, '');
  const encTenant = encodeURIComponent(tenantId);
  const mcpUrl = `${safeOrigin}/api/office-platform/v1/tenants/${encTenant}/mcp`;
  const eventsUrl = `${safeOrigin}/api/office-platform/v1/tenants/${encTenant}/events`;
  const githubWebhookUrl = `${safeOrigin}/api/office-platform/v1/tenants/${encTenant}/adapters/github`;
  const publicUrl = `${safeOrigin}/dev-slice/?tenant=${encTenant}&view=public`;
  const liveUrl = `${safeOrigin}/dev-slice/?tenant=${encTenant}`;
  const badgeUrl = `${safeOrigin}/api/office-platform/v1/tenants/${encTenant}/badge.svg`;

  const mcpConfig = {
    mcpServers: {
      [`${tenantId}-ai-hq`]: {
        url: mcpUrl,
        headers: {
          'x-office-api-key': '<OFFICE_PLATFORM_API_KEY>',
        },
      },
    },
  };

  const curlHeartbeat = [
    `curl -sS -X POST "${eventsUrl}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -H "x-office-api-key: $OFFICE_PLATFORM_API_KEY" \\`,
    `  -d '{"agentId":"exec-cto","action":"WORKING","sourceApp":"cli-heartbeat","title":"로컬 개발 세션 실시간 연결됨"}'`,
  ].join('\n');

  const safeBrand = cleanPublicLabel(brandName, 32, 'iNVTRY');
  const readmeMarkdown = `[![${safeBrand} AI HQ Live](${badgeUrl})](${publicUrl})`;
  const iframeEmbed = `<iframe src="${publicUrl}" width="720" height="420" style="border:0;border-radius:12px;" loading="lazy" title="${escapeXml(safeBrand)} Spatial AI HQ"></iframe>`;

  return {
    ok: true,
    tenantId,
    brandName: safeBrand,
    githubRepo: githubRepo || `${tenantId}/workspace`,
    mcpJson: JSON.stringify(mcpConfig, null, 2),
    curlHeartbeat,
    githubWebhook: {
      url: githubWebhookUrl,
      contentType: 'application/json',
      recommendedEvents: ['pull_request', 'workflow_run', 'push'],
    },
    shareLinks: {
      liveUrl,
      publicUrl,
      badgeUrl,
      readmeMarkdown,
      iframeEmbed,
    },
  };
}

/**
 * Parses slash directives (`/goal`, `/meeting`, `/deploy`, `/status`) on the server
 * so both the browser HUD and MCP Pull agents receive structured delegation metadata.
 */
export function parseServerSlashDirective(rawNote, fallbackAgentId = 'exec-ceo') {
  const trimmed = String(rawNote || '').trim();
  const match = /^\/(goal|meeting|deploy|status)\b\s*(.*)$/i.exec(trimmed);
  if (!match) {
    return {
      commandKind: 'message',
      subject: trimmed,
      primaryAgentId: fallbackAgentId,
      officeAction: 'WORKING',
      decomposedPlan: null,
    };
  }

  const cmd = match[1].toLowerCase();
  const subject = match[2].trim();

  if (cmd === 'goal') {
    const goalText = subject || '신규 핵심 마일스톤 실행 계획 수립';
    return {
      commandKind: 'goal',
      subject: goalText,
      primaryAgentId: 'exec-ceo',
      officeAction: 'MEETING',
      decomposedPlan: [
        {
          agentId: 'exec-ceo',
          role: 'CEO',
          task: `[목표 분해] ${goalText} — 우선순위·스코프 확정`,
        },
        {
          agentId: 'exec-cto',
          role: 'CTO',
          task: `[구현 설계] ${goalText} — 아키텍처·API·코드 실행`,
        },
        {
          agentId: 'exec-aro',
          role: 'ARO',
          task: `[검증·QA] ${goalText} — 테스트·보안·릴리스 판정`,
        },
      ],
    };
  }

  if (cmd === 'meeting') {
    const topic = subject || '긴급 임원진 동기화 회의';
    return {
      commandKind: 'meeting',
      subject: topic,
      primaryAgentId: 'exec-ceo',
      officeAction: 'MEETING',
      decomposedPlan: [
        {
          agentId: 'exec-ceo',
          role: 'CEO',
          task: `[회의 소집] ${topic}`,
        },
      ],
    };
  }

  if (cmd === 'deploy') {
    const target = subject || '프로덕션 릴리스 체크';
    return {
      commandKind: 'deploy',
      subject: target,
      primaryAgentId: 'exec-cto',
      officeAction: 'WORKING',
      decomposedPlan: [
        {
          agentId: 'exec-cto',
          role: 'CTO',
          task: `[배포 점검] ${target} — 빌드·헬스체크 검증`,
        },
        {
          agentId: 'exec-aro',
          role: 'ARO',
          task: `[릴리스 감사] ${target} — 보안·모바일 QC 최종 확인`,
        },
      ],
    };
  }

  return {
    commandKind: 'status',
    subject: subject || '전사 6대 커넥터·임원 현황 브리핑',
    primaryAgentId: fallbackAgentId,
    officeAction: 'WORKING',
    decomposedPlan: null,
  };
}
