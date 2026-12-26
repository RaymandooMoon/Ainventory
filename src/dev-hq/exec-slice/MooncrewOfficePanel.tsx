/**
 * Mooncrew customer panel over the executive suite: pending approvals with approve/reject,
 * the live-connection state and a way back to /hq. Shown only in `?source=mooncrew`.
 */
import React, { useState } from 'react';
import { charmDecisionError, decideCharmApproval } from '../../hq/charm/charmApi.ts';
import { MOONCREW_PANEL_APPROVAL_LIMIT, mooncrewHiddenApprovalsCount } from './mooncrewOfficeBridge.ts';
import type { MooncrewOfficeLoad } from './useMooncrewOfficeSource.ts';
import { MooncrewCharacterPicker } from './MooncrewCharacterPicker.tsx';
import './mooncrewOffice.css';

const DECISION_ERROR_KO = {
  role: '승인 권한이 없는 계정이에요. 워크스페이스 관리자에게 부탁해 주세요.',
  'already-decided': '이미 처리된 요청이에요.',
  other: '처리하지 못했어요. 잠시 뒤 다시 눌러 주세요.',
} as const;

const EMPTY_KO: Record<Exclude<MooncrewOfficeLoad['kind'], 'ready'>, { text: string; cta: string }> = {
  closed: { text: 'Mooncrew 베타가 아직 열리지 않았어요.', cta: 'Mooncrew 소개' },
  'signed-out': { text: '로그인하면 내 AI 동료들이 이 사무실에 앉아요.', cta: '로그인하러 가기' },
  error: { text: '사무실을 불러오지 못했어요. 잠시 뒤 다시 시도할게요.', cta: 'AI 연결 관리' },
};

type Props = {
  readonly office: MooncrewOfficeLoad | null;
  readonly live: boolean;
  readonly onChanged: () => void;
  readonly onOpenCastingStudio?: () => void;
};

export function MooncrewOfficePanel({ office, live, onChanged, onOpenCastingStudio }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<boolean>(false);
  if (!office) return null;

  if (office.kind !== 'ready') {
    const empty = EMPTY_KO[office.kind];
    return (
      <aside className="mc-office-panel" data-testid="mooncrew-office-panel" aria-label="Mooncrew">
        <p className="mc-office-text">{empty.text}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {office.kind === 'signed-out' ? (
            <a className="mc-office-btn" href="/api/hq/v1/auth/google/start" data-testid="mooncrew-office-signin-google">
              Google로 로그인
            </a>
          ) : null}
          <a
            className={office.kind === 'signed-out' ? 'mc-office-btn is-ghost' : 'mc-office-btn'}
            href="/hq/"
            data-testid="mooncrew-office-cta"
          >
            {empty.cta}
          </a>
        </div>
      </aside>
    );
  }

  const names = new Map(office.agents.map((a) => [a.id, a.displayName]));
  const hiddenApprovals = mooncrewHiddenApprovalsCount(office.approvals.length);
  const decide = async (approvalId: string, decision: 'approved' | 'rejected') => {
    setBusyId(approvalId);
    setNotice(null);
    try {
      await decideCharmApproval(office.workspaceId, approvalId, decision);
      setNotice(decision === 'approved' ? '승인했어요.' : '거절했어요.');
    } catch (error) {
      setNotice(DECISION_ERROR_KO[charmDecisionError(error)]);
    } finally {
      setBusyId(null);
      onChanged();
    }
  };

  return (
    <aside
      className={collapsed ? 'mc-office-panel is-collapsed' : 'mc-office-panel'}
      data-testid="mooncrew-office-panel"
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label="Mooncrew 승인 요청"
    >
      <header className="mc-office-head">
        <div className="mc-office-head-meta">
          <strong className="mc-office-title-num">승인 요청 {office.approvals.length}건</strong>
          <span className={live ? 'mc-office-live is-on' : 'mc-office-live'}>{live ? '실시간' : '15초마다 갱신'}</span>
        </div>
        <button
          type="button"
          className="mc-office-toggle"
          data-testid="mooncrew-panel-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Mooncrew 패널 펼치기' : 'Mooncrew 패널 접기'}
          onClick={() => setCollapsed((prev) => !prev)}
        >
          {collapsed ? '펼치기' : '접기'}
        </button>
      </header>
      {!collapsed ? (
        <>
          {office.agents.length === 0 ? (
            <p className="mc-office-text">아직 연결된 AI가 없어요.</p>
          ) : office.approvals.length === 0 ? (
            <p className="mc-office-text">지금은 기다리는 요청이 없어요.</p>
          ) : (
            <>
              <ul className="mc-office-list">
                {office.approvals.slice(0, MOONCREW_PANEL_APPROVAL_LIMIT).map((ap) => (
                  <li key={ap.id} className="mc-office-item" data-testid="mooncrew-approval">
                    <span className="mc-office-who">{names.get(ap.agentId) ?? 'AI'}</span>
                    <span className="mc-office-title">{ap.title}</span>
                    <span className="mc-office-actions">
                      <button type="button" className="mc-office-btn" disabled={busyId === ap.id} onClick={() => void decide(ap.id, 'approved')}>승인</button>
                      <button type="button" className="mc-office-btn is-ghost" disabled={busyId === ap.id} onClick={() => void decide(ap.id, 'rejected')}>거절</button>
                    </span>
                  </li>
                ))}
              </ul>
              {hiddenApprovals > 0 ? (
                <p className="mc-office-text" data-testid="mooncrew-approvals-more" style={{ marginTop: 8, marginBottom: 0 }}>
                  외 {hiddenApprovals}건이 더 있어요.{' '}
                  <a className="mc-office-link" href="/hq/">나머지 요청 보기</a>
                </p>
              ) : null}
            </>
          )}
          {notice ? <p className="mc-office-notice" role="status">{notice}</p> : null}
          {office.agents.length > 0 ? (
            <MooncrewCharacterPicker workspaceId={office.workspaceId} agents={office.agents} onSaved={onChanged} />
          ) : null}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 10 }}>
            {onOpenCastingStudio ? (
              <button
                type="button"
                className="mc-office-btn"
                data-testid="mooncrew-open-casting-studio"
                onClick={onOpenCastingStudio}
              >
                {office.agents.length === 0 ? '아바타 고르고 앉히기' : '아바타 스튜디오 (최대 3명)'}
              </button>
            ) : null}
            <a className="mc-office-link" href="/hq/">AI 연결 관리</a>
          </div>
        </>
      ) : null}
    </aside>
  );
}
