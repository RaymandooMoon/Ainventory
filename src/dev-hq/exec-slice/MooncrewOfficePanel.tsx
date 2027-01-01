/**
 * Mooncrew customer panel over the executive suite: pending approvals with approve/reject,
 * the live-connection state and a way back to /hq. Shown only in `?source=mooncrew`.
 */
import React, { useState } from 'react';
import { mayBeCutApproval } from '../../hq/charm/charmModel.ts';
import { charmDecisionError, decideCharmApproval } from '../../hq/charm/charmApi.ts';
import { MOONCREW_PANEL_APPROVAL_LIMIT, approvalTime, isLongApprovalDetail, mooncrewHiddenApprovalsCount } from './mooncrewOfficeBridge.ts';
import type { MooncrewOfficeApproval } from './mooncrewOfficeBridge.ts';
import type { MooncrewOfficeLoad } from './useMooncrewOfficeSource.ts';
import { MooncrewCharacterPicker } from './MooncrewCharacterPicker.tsx';
import './mooncrewOffice.css';

const DECISION_ERROR_KO = {
  role: '승인 권한이 없는 계정이에요. 워크스페이스 관리자에게 부탁해 주세요.',
  'already-decided': '이미 처리된 요청이에요.',
  other: '처리하지 못했어요. 잠시 뒤 다시 눌러 주세요.',
} as const;

const DECISION_ERROR_EN = {
  role: 'This account cannot approve requests. Ask a workspace admin.',
  'already-decided': 'This request was already handled.',
  other: 'Could not process this. Please try again in a moment.',
} as const;

const EMPTY_KO: Record<Exclude<MooncrewOfficeLoad['kind'], 'ready'>, { text: string; cta: string }> = {
  closed: { text: 'Mooncrew 베타가 아직 열리지 않았어요.', cta: 'Mooncrew 소개' },
  'signed-out': { text: '로그인하면 내 AI 동료들이 이 사무실에 앉아요.', cta: '로그인하러 가기' },
  error: { text: '사무실을 불러오지 못했어요. 잠시 뒤 다시 시도할게요.', cta: 'AI 연결 관리' },
};

const EMPTY_EN: Record<Exclude<MooncrewOfficeLoad['kind'], 'ready'>, { text: string; cta: string }> = {
  closed: { text: 'Mooncrew beta is not open yet.', cta: 'About Mooncrew' },
  'signed-out': { text: 'Sign in to seat your AI crew in this office.', cta: 'Go to sign-in' },
  error: { text: 'Could not load the office. Retrying shortly.', cta: 'Manage AI connections' },
};

type Decision = 'approved' | 'rejected';
const DONE_KO: Record<Decision | 'already-decided', string> = { approved: '승인했어요.', rejected: '거절했어요.', 'already-decided': DECISION_ERROR_KO['already-decided'] };
const DONE_EN: Record<Decision | 'already-decided', string> = { approved: 'Approved.', rejected: 'Declined.', 'already-decided': DECISION_ERROR_EN['already-decided'] };

type ItemProps = {
  readonly approval: MooncrewOfficeApproval;
  readonly who: string;
  readonly busy: boolean;
  readonly done: keyof typeof DONE_KO | undefined;
  readonly locale?: 'ko' | 'en';
  readonly onDecide: (decision: Decision) => void;
};

/** One request with everything the AI wrote: nobody approves words that are not on the screen. */
export function MooncrewApprovalItem({ approval, who, busy, done, locale = 'ko', onDecide }: ItemProps) {
  const en = locale === 'en';
  const detail = approval.detail ?? '';
  const [open, setOpen] = useState(!isLongApprovalDetail(detail));
  const time = approvalTime(approval.createdAt, locale);
  const doneLabels = en ? DONE_EN : DONE_KO;
  return (
    <li className="mc-office-item" data-testid="mooncrew-approval">
      <span className="mc-office-who">{time ? `${who} · ${time}` : who}</span>
      <strong className="mc-office-title">{approval.title}</strong>
      {detail && open ? <p className="mc-office-detail" data-testid="mooncrew-approval-detail">{detail}</p> : null}
      {mayBeCutApproval(approval) ? (
        <p className="mc-office-notice">
          {en
            ? 'This text may be cut off. Decline it and ask the AI to send a shorter version.'
            : '글이 길어서 끝이 잘렸을 수 있어요. 거절하고 AI에게 짧게 다시 요청하게 해 주세요.'}
        </p>
      ) : null}
      {done ? (
        <span className="mc-office-actions" role="status">{doneLabels[done]}</span>
      ) : (
        <span className="mc-office-actions">
          {open ? (
            <button type="button" className="mc-office-btn" disabled={busy} onClick={() => onDecide('approved')}>
              {en ? 'Approve' : '승인'}
            </button>
          ) : (
            <button type="button" className="mc-office-btn" data-testid="mooncrew-approval-open" onClick={() => setOpen(true)}>
              {en ? 'Show details' : '내용 보기'}
            </button>
          )}
          <button type="button" className="mc-office-btn is-ghost" disabled={busy} onClick={() => onDecide('rejected')}>
            {en ? 'Decline' : '거절'}
          </button>
        </span>
      )}
    </li>
  );
}

type Props = {
  readonly office: MooncrewOfficeLoad | null;
  readonly live: boolean;
  readonly locale?: 'ko' | 'en';
  readonly onChanged: () => void;
  readonly onOpenCastingStudio?: () => void;
};

export function MooncrewOfficePanel({ office, live, locale = 'ko', onChanged, onOpenCastingStudio }: Props) {
  const en = locale === 'en';
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
  // What was decided from this screen, shown until the next read takes the request off the list.
  const [done, setDone] = useState<Readonly<Record<string, keyof typeof DONE_KO>>>({});
  const [showAll, setShowAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<boolean>(false);
  if (!office) return null;

  if (office.kind !== 'ready') {
    const empty = (en ? EMPTY_EN : EMPTY_KO)[office.kind];
    return (
      <aside className="mc-office-panel" data-testid="mooncrew-office-panel" aria-label="Mooncrew">
        <p className="mc-office-text">{empty.text}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {office.kind === 'signed-out' ? (
            <a className="mc-office-btn" href="/api/hq/v1/auth/google/start" data-testid="mooncrew-office-signin-google">
              {en ? 'Sign in with Google' : 'Google로 로그인'}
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
  const shown = showAll ? office.approvals : office.approvals.slice(0, MOONCREW_PANEL_APPROVAL_LIMIT);
  const decide = async (approvalId: string, decision: Decision) => {
    setBusyIds((prev) => new Set(prev).add(approvalId));
    setNotice(null);
    try {
      await decideCharmApproval(office.workspaceId, approvalId, decision);
      setDone((prev) => ({ ...prev, [approvalId]: decision }));
    } catch (error) {
      const kind = charmDecisionError(error);
      if (kind === 'already-decided') setDone((prev) => ({ ...prev, [approvalId]: kind }));
      else setNotice((en ? DECISION_ERROR_EN : DECISION_ERROR_KO)[kind]);
    } finally {
      setBusyIds((prev) => new Set([...prev].filter((id) => id !== approvalId)));
      onChanged();
    }
  };

  return (
    <aside
      className={collapsed ? 'mc-office-panel is-collapsed' : 'mc-office-panel'}
      data-testid="mooncrew-office-panel"
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label={en ? 'Mooncrew approval requests' : 'Mooncrew 승인 요청'}
    >
      <header className="mc-office-head">
        <div className="mc-office-head-meta">
          <strong className="mc-office-title-num">
            {en
              ? `${office.approvals.length} approval request${office.approvals.length === 1 ? '' : 's'}`
              : `승인 요청 ${office.approvals.length}건`}
          </strong>
          <span className={live ? 'mc-office-live is-on' : 'mc-office-live'}>
            {live ? (en ? 'Live' : '실시간') : (en ? 'Updates every 15s' : '15초마다 갱신')}
          </span>
        </div>
        <button
          type="button"
          className="mc-office-toggle"
          data-testid="mooncrew-panel-toggle"
          aria-expanded={!collapsed}
          aria-label={
            collapsed
              ? (en ? 'Expand Mooncrew panel' : 'Mooncrew 패널 펼치기')
              : (en ? 'Collapse Mooncrew panel' : 'Mooncrew 패널 접기')
          }
          onClick={() => setCollapsed((prev) => !prev)}
        >
          {collapsed ? (en ? 'Expand' : '펼치기') : (en ? 'Collapse' : '접기')}
        </button>
      </header>
      {!collapsed ? (
        <>
          {office.agents.length === 0 ? (
            <p className="mc-office-text">{en ? 'No AI connected yet.' : '아직 연결된 AI가 없어요.'}</p>
          ) : office.approvals.length === 0 ? (
            <p className="mc-office-text">{en ? 'No requests waiting right now.' : '지금은 기다리는 요청이 없어요.'}</p>
          ) : (
            <>
              <ul className="mc-office-list">
                {shown.map((ap) => (
                  <MooncrewApprovalItem
                    key={ap.id}
                    approval={ap}
                    who={names.get(ap.agentId) ?? 'AI'}
                    busy={busyIds.has(ap.id)}
                    done={done[ap.id]}
                    locale={locale}
                    onDecide={(decision) => void decide(ap.id, decision)}
                  />
                ))}
              </ul>
              {hiddenApprovals > 0 ? (
                <button type="button" className="mc-office-btn is-ghost" data-testid="mooncrew-approvals-more" aria-expanded={showAll} style={{ marginTop: 8 }} onClick={() => setShowAll((prev) => !prev)}>
                  {showAll
                    ? (en ? 'Show recent only' : '최근 요청만 보기')
                    : (en ? `Show ${hiddenApprovals} more` : `나머지 ${hiddenApprovals}건 보기`)}
                </button>
              ) : null}
            </>
          )}
          {notice ? <p className="mc-office-notice" role="status">{notice}</p> : null}
          {office.agents.length > 0 ? (
            <MooncrewCharacterPicker workspaceId={office.workspaceId} agents={office.agents} locale={locale} onSaved={onChanged} />
          ) : null}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 10 }}>
            {onOpenCastingStudio ? (
              <button
                type="button"
                className="mc-office-btn"
                data-testid="mooncrew-open-casting-studio"
                onClick={onOpenCastingStudio}
              >
                {office.agents.length === 0
                  ? (en ? 'Choose avatars to seat' : '아바타 고르고 앉히기')
                  : (en ? 'Avatar studio (up to 3)' : '아바타 스튜디오 (최대 3명)')}
              </button>
            ) : null}
            <a className="mc-office-link" href="/hq/">{en ? 'Manage AI connections' : 'AI 연결 관리'}</a>
          </div>
        </>
      ) : null}
    </aside>
  );
}
