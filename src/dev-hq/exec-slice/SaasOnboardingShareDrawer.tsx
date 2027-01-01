import React, { useEffect, useState } from 'react';
import { currentPublicStatus, useCopyFeedback } from './drawerFeedback.ts';
import { OFFICE_SKINS, type OfficeSkinId } from './officeSkins.ts';
import {
  WORKSPACE_PAIR_GRID_STYLE,
  WORKSPACE_PAIR_INPUT_STYLE,
  WORKSPACE_PAIR_LABEL_STYLE,
  onboardingNoticeColor,
  shouldRefreshBadgeNonce,
  type OnboardingNotice,
} from './saasOnboardingHelpers.ts';

export type SaasDrawerTab = 'onboard' | 'share' | 'skins';

interface PublicStatusSnapshot {
  readonly tenantId: string;
  readonly brandName: string;
  readonly status: 'live' | 'standby';
  readonly activeAgents: number;
  readonly totalAgents: number;
  readonly activityCategory: string;
  readonly healthyConnectors: number;
  readonly totalConnectors: number;
  readonly privacyMasked: boolean;
}

interface SaasOnboardingShareDrawerProps {
  readonly locale: 'ko' | 'en';
  readonly isNoir: boolean;
  readonly tenantId: string;
  readonly brandName: string;
  readonly githubRepo: string;
  readonly activeSkinId: OfficeSkinId;
  readonly initialTab?: SaasDrawerTab;
  readonly onSelectSkin: (skinId: OfficeSkinId) => void;
  readonly onQuickWorkspaceApply: (next: { tenantId: string; brandName: string; githubRepo: string }) => Promise<{ ok: boolean; message: string }>;
  readonly onSendTestSignal: () => Promise<{ ok: boolean; latencyMs?: number; message: string }>;
  readonly onOpenPublicPreview: () => void;
  readonly onClose: () => void;
}

const TENANT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const SaasOnboardingShareDrawer: React.FC<SaasOnboardingShareDrawerProps> = ({
  locale,
  isNoir,
  tenantId,
  brandName,
  githubRepo,
  activeSkinId,
  initialTab = 'onboard',
  onSelectSkin,
  onQuickWorkspaceApply,
  onSendTestSignal,
  onOpenPublicPreview,
  onClose,
}) => {
  const en = locale === 'en';
  const [tab, setTab] = useState<SaasDrawerTab>(initialTab);
  const [draftBrand, setDraftBrand] = useState(brandName);
  const [draftTenant, setDraftTenant] = useState(tenantId);
  const [draftRepo, setDraftRepo] = useState(githubRepo);
  const [applyingWorkspace, setApplyingWorkspace] = useState(false);
  const [workspaceNotice, setWorkspaceNotice] = useState<OnboardingNotice | null>(null);
  const [sendingSignal, setSendingSignal] = useState(false);
  const [signalNotice, setSignalNotice] = useState<OnboardingNotice | null>(null);
  const { copy: copyValue, copiedKey, copyLabel } = useCopyFeedback(tenantId, locale);
  const [snapshot, setPublicStatus] = useState<PublicStatusSnapshot | null>(null);
  const publicStatus = currentPublicStatus(tenantId, snapshot);
  const [badgeNonce, setBadgeNonce] = useState<number>(() => Date.now());

  useEffect(() => {
    setDraftBrand(brandName);
    setDraftTenant(tenantId);
    setDraftRepo(githubRepo);
  }, [brandName, tenantId, githubRepo]);

  useEffect(() => {
    setPublicStatus(null);
    if (tab !== 'share') return;
    let cancelled = false;
    void fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/public-status`, {
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicStatusSnapshot | null) => {
        if (!cancelled) setPublicStatus(currentPublicStatus(tenantId, data));
      })
      .catch(() => {
        // Keep local fallback preview
      });
    return () => {
      cancelled = true;
    };
  }, [tab, tenantId]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://ainvtry.com';
  const encTenant = encodeURIComponent(tenantId);
  const mcpUrl = `${origin}/api/office-platform/v1/tenants/${encTenant}/mcp`;
  const eventsUrl = `${origin}/api/office-platform/v1/tenants/${encTenant}/events`;
  const githubWebhookUrl = `${origin}/api/office-platform/v1/tenants/${encTenant}/adapters/github`;
  const badgeUrl = `${origin}/api/office-platform/v1/tenants/${encTenant}/badge.svg`;
  const publicUrl = `${origin}/dev-slice/?tenant=${encTenant}&view=public`;

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        [`${tenantId}-ai-hq`]: {
          url: mcpUrl,
          headers: { 'x-office-api-key': '<OFFICE_PLATFORM_API_KEY>' },
        },
      },
    },
    null,
    2
  );

  const curlSnippet = [
    `curl -sS -X POST "${eventsUrl}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -H "x-office-api-key: $OFFICE_PLATFORM_API_KEY" \\`,
    `  -d '{"agentId":"exec-cto","action":"WORKING","sourceApp":"cli-heartbeat","title":"개발 세션 연결 완료"}'`,
  ].join('\n');

  const readmeBadgeMarkdown = `[![${brandName} AI HQ](${badgeUrl})](${publicUrl})`;
  const iframeEmbedSnippet = `<iframe src="${publicUrl}" width="720" height="420" style="border:0;border-radius:12px;" loading="lazy" title="${brandName} Spatial AI HQ"></iframe>`;

  const handleApplyWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTenant = draftTenant.trim().toLowerCase();
    const cleanBrand = draftBrand.trim();
    const cleanRepo = draftRepo.trim();

    if (!TENANT_SLUG_RE.test(cleanTenant)) {
      setWorkspaceNotice({
        ok: false,
        text: en
          ? 'Workspace ID must be 2–48 lowercase letters, numbers, or hyphens.'
          : '워크스페이스 ID는 영문 소문자·숫자·하이픈(2~48자)만 가능해요.',
      });
      return;
    }
    if (!cleanBrand) {
      setWorkspaceNotice({
        ok: false,
        text: en ? 'Enter a brand or project name.' : '브랜드/프로젝트 이름을 입력해 주세요.',
      });
      return;
    }
    if (cleanRepo && !REPO_SLUG_RE.test(cleanRepo)) {
      setWorkspaceNotice({
        ok: false,
        text: en ? 'GitHub repository must be in owner/repo format.' : 'GitHub 저장소는 owner/repo 형식이어야 해요.',
      });
      return;
    }

    setApplyingWorkspace(true);
    setWorkspaceNotice(null);
    const result = await onQuickWorkspaceApply({
      tenantId: cleanTenant,
      brandName: cleanBrand,
      githubRepo: cleanRepo || `${cleanTenant}/workspace`,
    });
    setApplyingWorkspace(false);
    setWorkspaceNotice({ ok: result.ok, text: result.message });
    if (shouldRefreshBadgeNonce(result.ok)) {
      setBadgeNonce(Date.now());
    }
  };

  const handleTestSignal = async () => {
    setSendingSignal(true);
    setSignalNotice(null);
    const result = await onSendTestSignal();
    setSendingSignal(false);
    setSignalNotice({
      ok: result.ok,
      text: result.ok
        ? `✓ ${result.message}${result.latencyMs ? ` (${result.latencyMs}ms)` : ''}`
        : result.message,
    });
    if (shouldRefreshBadgeNonce(result.ok)) {
      setBadgeNonce(Date.now());
    }
  };

  const cardBg = isNoir ? 'rgba(255,255,255,0.045)' : 'rgba(24,24,27,0.04)';
  const subtleBorder = isNoir ? '1px solid rgba(255,255,255,0.11)' : '1px solid rgba(24,24,27,0.11)';

  return (
    <aside
      data-testid="slice-saas-drawer"
      className="exec-slice-mobile-sheet"
      style={{
        position: 'absolute',
        top: 14,
        right: 14,
        width: 372,
        maxWidth: 'calc(100vw - 28px)',
        maxHeight: 'calc(100% - 28px)',
        overflowY: 'auto',
        overflowX: 'hidden',
        boxSizing: 'border-box',
        padding: 13,
        borderRadius: 14,
        background: isNoir ? 'rgba(15, 17, 22, 0.96)' : 'rgba(255, 255, 255, 0.97)',
        border: isNoir ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(24,24,27,0.14)',
        backdropFilter: 'blur(14px)',
        boxShadow: '0 16px 40px rgba(0,0,0,0.34)',
        zIndex: 21,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 800, letterSpacing: '-0.01em' }}>
            {en ? 'Setup · Share · Skins' : '설정 · 공유 · 스킨'}
          </div>
          <div style={{ fontSize: 10.5, opacity: 0.65 }}>
            {en ? 'Project setup · Public badge · Themes' : '프로젝트 설정 · 공개 배지 · 테마'}
          </div>
        </div>
        <button
          type="button"
          aria-label={en ? 'Close' : '닫기'}
          onClick={onClose}
          style={{ border: 'none', background: 'transparent', color: 'inherit', opacity: 0.65, cursor: 'pointer', fontSize: 14 }}
        >
          ✕
        </button>
      </div>

      {/* Segmented Tabs */}
      <div
        role="tablist"
        aria-label={en ? 'Setup tabs' : 'SaaS 설정 탭'}
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 4,
          padding: 3,
          borderRadius: 10,
          background: cardBg,
          border: subtleBorder,
        }}
      >
        {(
          [
            { id: 'onboard', label: en ? '1. Setup' : '1. 설정' },
            { id: 'share', label: en ? '2. Share' : '2. 공유·배지' },
            { id: 'skins', label: en ? '3. Skins' : '3. 스킨' },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`saas-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              style={{
                padding: '6px 4px',
                borderRadius: 7,
                border: 'none',
                background: active ? (isNoir ? '#FFFFFF' : '#18181B') : 'transparent',
                color: active ? (isNoir ? '#0E0F12' : '#FFFFFF') : 'inherit',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Stage 1 — 30-Second Self-Serve Onboarding */}
      {tab === 'onboard' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <form
            onSubmit={handleApplyWorkspace}
            style={{
              padding: 10,
              borderRadius: 10,
              background: cardBg,
              border: subtleBorder,
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700 }}>{en ? '① Set your project workspace' : '① 내 프로젝트 워크스페이스 지정'}</div>
            <div style={WORKSPACE_PAIR_GRID_STYLE}>
              <label style={WORKSPACE_PAIR_LABEL_STYLE}>
                <span style={{ opacity: 0.7 }}>{en ? 'Brand name' : '브랜드명'}</span>
                <input
                  type="text"
                  value={draftBrand}
                  onChange={(e) => setDraftBrand(e.target.value)}
                  placeholder={en ? 'e.g. MyStudio' : '예: MyStudio'}
                  style={{
                    ...WORKSPACE_PAIR_INPUT_STYLE,
                    border: subtleBorder,
                    background: isNoir ? 'rgba(0,0,0,0.35)' : '#FFFFFF',
                    color: 'inherit',
                  }}
                />
              </label>
              <label style={WORKSPACE_PAIR_LABEL_STYLE}>
                <span style={{ opacity: 0.7 }}>{en ? 'Tenant ID' : '테넌트 ID'}</span>
                <input
                  type="text"
                  value={draftTenant}
                  onChange={(e) => setDraftTenant(e.target.value)}
                  placeholder="my-studio-hq"
                  style={{
                    ...WORKSPACE_PAIR_INPUT_STYLE,
                    border: subtleBorder,
                    background: isNoir ? 'rgba(0,0,0,0.35)' : '#FFFFFF',
                    color: 'inherit',
                  }}
                />
              </label>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
              <span style={{ opacity: 0.7 }}>{en ? 'GitHub repository (owner/repo)' : 'GitHub 저장소 (owner/repo)'}</span>
              <input
                type="text"
                value={draftRepo}
                onChange={(e) => setDraftRepo(e.target.value)}
                placeholder="owner/repo"
                style={{
                  padding: '6px 8px',
                  borderRadius: 7,
                  border: subtleBorder,
                  background: isNoir ? 'rgba(0,0,0,0.35)' : '#FFFFFF',
                  color: 'inherit',
                  fontSize: 11,
                  outline: 'none',
                }}
              />
            </label>
            <button
              type="submit"
              data-testid="saas-apply-workspace-btn"
              disabled={applyingWorkspace}
              style={{
                padding: '7px 10px',
                borderRadius: 8,
                border: 'none',
                background: isNoir ? '#FFFFFF' : '#18181B',
                color: isNoir ? '#0E0F12' : '#FFFFFF',
                fontSize: 11,
                fontWeight: 700,
                cursor: applyingWorkspace ? 'wait' : 'pointer',
              }}
            >
              {applyingWorkspace ? (en ? 'Applying…' : '워크스페이스 반영 중...') : en ? 'Apply to project' : '내 프로젝트에 적용'}
            </button>
            {workspaceNotice && (
              <div
                role={workspaceNotice.ok ? 'status' : 'alert'}
                style={{ fontSize: 10.5, color: onboardingNoticeColor(workspaceNotice.ok, isNoir), fontWeight: 600 }}
              >
                {workspaceNotice.text}
              </div>
            )}
          </form>

          {/* Step 2: Copy Snippets */}
          <div
            style={{
              padding: 10,
              borderRadius: 10,
              background: cardBg,
              border: subtleBorder,
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11, fontWeight: 700 }}>② Claude Code · Cursor · Antigravity MCP</span>
              <button
                type="button"
                data-testid="saas-copy-mcp-btn"
                onClick={() => copyValue('mcp', mcpSnippet)}
                style={{
                  padding: '3.5px 8px',
                  borderRadius: 6,
                  border: subtleBorder,
                  background: copiedKey === 'mcp' ? '#4ADE80' : 'transparent',
                  color: copiedKey === 'mcp' ? '#0E0F12' : 'inherit',
                  fontSize: 10,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {copyLabel('mcp', en ? 'Copy MCP JSON' : 'MCP JSON 복사')}
              </button>
            </div>
            <pre
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 7,
                background: isNoir ? 'rgba(0,0,0,0.45)' : 'rgba(24,24,27,0.06)',
                fontSize: 9.8,
                lineHeight: 1.4,
                overflowX: 'auto',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              }}
            >
              {mcpSnippet}
            </pre>

            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                data-testid="saas-copy-curl-btn"
                onClick={() => copyValue('curl', curlSnippet)}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  borderRadius: 8,
                  border: subtleBorder,
                  background: copiedKey === 'curl' ? '#4ADE80' : 'transparent',
                  color: copiedKey === 'curl' ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {copyLabel('curl', en ? 'Copy 1-line heartbeat' : '1줄 Heartbeat 복사')}
              </button>
              <button
                type="button"
                data-testid="saas-copy-gh-webhook-btn"
                onClick={() => copyValue('webhook', githubWebhookUrl)}
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  borderRadius: 8,
                  border: subtleBorder,
                  background: copiedKey === 'webhook' ? '#4ADE80' : 'transparent',
                  color: copiedKey === 'webhook' ? '#0E0F12' : 'inherit',
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {copyLabel('webhook', en ? 'Copy GitHub webhook' : 'GitHub 웹훅 복사')}
              </button>
            </div>
          </div>

          {/* Step 3: Practice signal */}
          <div
            style={{
              padding: 10,
              borderRadius: 10,
              background: 'rgba(74, 222, 128, 0.08)',
              border: '1px solid rgba(74, 222, 128, 0.35)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700 }}>③ {en ? 'Practice signal' : '연습 신호'}</div>
            <div style={{ fontSize: 10.2, opacity: 0.78, lineHeight: 1.4 }}>
              {en
                ? 'This checks only whether the server accepts a practice signal. It doesn’t check the AI connection or screen updates.'
                : '서버가 연습 신호를 받는지만 확인해요. AI 연결이나 화면 갱신은 확인하지 않아요.'}
            </div>
            <button
              type="button"
              data-testid="saas-test-signal-btn"
              disabled={sendingSignal}
              onClick={() => void handleTestSignal()}
              style={{
                padding: '7.5px 10px',
                borderRadius: 8,
                border: 'none',
                background: '#4ADE80',
                color: '#0E0F12',
                fontSize: 11.5,
                fontWeight: 800,
                cursor: sendingSignal ? 'wait' : 'pointer',
              }}
            >
              {sendingSignal ? (en ? 'Sending…' : '보내는 중…') : (en ? 'Send practice signal' : '연습 신호 보내기')}
            </button>
            {signalNotice && (
              <div
                data-testid="saas-test-signal-result"
                role={signalNotice.ok ? 'status' : 'alert'}
                style={{ fontSize: 10.5, fontWeight: 700, color: onboardingNoticeColor(signalNotice.ok, isNoir) }}
              >
                {signalNotice.text}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Stage 3 — Privacy-Safe Public Share & GitHub README Badge */}
      {tab === 'share' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Live SVG Badge Preview */}
          <div
            style={{
              padding: 10,
              borderRadius: 10,
              background: cardBg,
              border: subtleBorder,
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700 }}>GitHub README · {en ? 'Portfolio badge' : '포트폴리오 배지'}</div>
            <div
              style={{
                padding: 10,
                borderRadius: 8,
                background: isNoir ? 'rgba(0,0,0,0.4)' : 'rgba(24,24,27,0.06)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: 38,
              }}
            >
              <img
                src={`${badgeUrl}?v=${badgeNonce}`}
                alt={`${brandName} AI HQ ${en ? 'status badge' : '상태 배지'}`}
                style={{ height: 24, display: 'block' }}
              />
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                data-testid="saas-copy-badge-md-btn"
                onClick={() => copyValue('badge-md', readmeBadgeMarkdown)}
                style={{
                  flex: 1,
                  padding: '6.5px 8px',
                  borderRadius: 8,
                  border: 'none',
                  background: copiedKey === 'badge-md' ? '#4ADE80' : isNoir ? '#FFFFFF' : '#18181B',
                  color: copiedKey === 'badge-md' ? '#0E0F12' : isNoir ? '#0E0F12' : '#FFFFFF',
                  fontSize: 10.8,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {copyLabel('badge-md', en ? 'Copy README badge' : 'README 배지 복사')}
              </button>
              <button
                type="button"
                data-testid="saas-copy-embed-btn"
                onClick={() => copyValue('embed', iframeEmbedSnippet)}
                style={{
                  flex: 1,
                  padding: '6.5px 8px',
                  borderRadius: 8,
                  border: subtleBorder,
                  background: copiedKey === 'embed' ? '#4ADE80' : 'transparent',
                  color: copiedKey === 'embed' ? '#0E0F12' : 'inherit',
                  fontSize: 10.8,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {copyLabel('embed', en ? 'Copy iframe embed' : 'iframe 임베드 복사')}
              </button>
            </div>
          </div>

          {/* Privacy Masking Guarantee Card */}
          <div
            style={{
              padding: 10,
              borderRadius: 10,
              background: cardBg,
              border: subtleBorder,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11, fontWeight: 700 }}>
                {en ? 'Automatic privacy masking preview' : '프라이버시 자동 마스킹 미리보기'}
              </span>
              <span
                style={{
                  fontSize: 9.5,
                  fontWeight: 700,
                  padding: '2px 6px',
                  borderRadius: 999,
                  background: 'rgba(74, 222, 128, 0.16)',
                  color: '#4ADE80',
                }}
              >
                SAFE PUBLIC
              </span>
            </div>
            <div style={{ fontSize: 10.5, lineHeight: 1.45, fontVariantNumeric: 'tabular-nums' }}>
              <div>
                <strong>{en ? 'Public:' : '공개:'}</strong> {publicStatus?.brandName || brandName} ·{' '}
                {publicStatus
                  ? en
                    ? `${publicStatus.activeAgents}/${publicStatus.totalAgents} active`
                    : `${publicStatus.activeAgents}/${publicStatus.totalAgents}명 활동`
                  : '–'}{' '}
                ·{' '}
                {publicStatus?.activityCategory || (en ? 'Not checked' : '확인 전 / Not checked')}
              </div>
              <div style={{ opacity: 0.68, marginTop: 3 }}>
                <strong>{en ? 'Hidden:' : '차단됨:'}</strong>{' '}
                {en
                  ? 'Commit messages, PR titles/URLs, approvals, internal commands, and API keys are never included in the public API.'
                  : '커밋 메시지, PR 제목·URL, 결재 내역, 내부 명령, API 키는 공개 API에서 원천 제외됩니다.'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
              <button
                type="button"
                data-testid="saas-copy-public-link-btn"
                onClick={() => copyValue('public-url', publicUrl)}
                style={{
                  flex: 1,
                  padding: '6.5px 8px',
                  borderRadius: 8,
                  border: subtleBorder,
                  background: copiedKey === 'public-url' ? '#4ADE80' : 'transparent',
                  color: copiedKey === 'public-url' ? '#0E0F12' : 'inherit',
                  fontSize: 10.8,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {copyLabel('public-url', en ? 'Copy public link' : '공개 링크 복사')}
              </button>
              <button
                type="button"
                data-testid="saas-open-public-preview-btn"
                onClick={onOpenPublicPreview}
                style={{
                  flex: 1,
                  padding: '6.5px 8px',
                  borderRadius: 8,
                  border: '1px solid rgba(56, 189, 248, 0.5)',
                  background: 'rgba(56, 189, 248, 0.14)',
                  color: isNoir ? '#7DD3FC' : '#0369A1',
                  fontSize: 10.8,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {en ? 'Preview public view →' : '공개 뷰 미리보기 →'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Stage 3 — Office Theme Skins */}
      {tab === 'skins' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ fontSize: 10.5, opacity: 0.72, lineHeight: 1.4 }}>
            {en
              ? 'Switch the office mood and HUD tone instantly. Every skin keeps an 8pt grid and high text contrast.'
              : '오피스 분위기와 HUD 톤을 즉시 전환합니다. 모든 스킨은 8pt 그리드와 높은 텍스트 대비를 유지합니다.'}
          </div>
          {OFFICE_SKINS.map((skin) => {
            const active = activeSkinId === skin.id;
            return (
              <button
                key={skin.id}
                type="button"
                data-testid={`saas-skin-${skin.id}`}
                onClick={() => onSelectSkin(skin.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '9px 10px',
                  borderRadius: 10,
                  border: active ? `1.5px solid ${skin.accentHex}` : subtleBorder,
                  background: active ? (isNoir ? 'rgba(255,255,255,0.09)' : 'rgba(24,24,27,0.08)') : cardBg,
                  color: 'inherit',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 700 }}>{en ? skin.nameEn : skin.nameKo}</span>
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 800,
                        padding: '1.5px 5px',
                        borderRadius: 999,
                        background: skin.tier === 'PRO' ? 'rgba(214, 184, 137, 0.22)' : 'rgba(74, 222, 128, 0.16)',
                        color: skin.tier === 'PRO' ? '#D6B889' : '#4ADE80',
                      }}
                    >
                      {skin.tier}
                    </span>
                  </div>
                  <div style={{ fontSize: 10, opacity: 0.68, marginTop: 2 }}>{en ? skin.taglineEn : skin.taglineKo}</div>
                </div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                  {skin.previewSwatches.map((hex) => (
                    <span
                      key={hex}
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 999,
                        background: hex,
                        border: '1px solid rgba(128,128,138,0.45)',
                      }}
                    />
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
};
