import React, { useEffect, useState } from 'react';
import type { DevHqLocale } from './devHqTypes';
import { HqRetentionDryRunPanel } from './HqRetentionDryRunPanel';

interface DevMonitorWorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  branch: string;
  url: string;
  createdAt: string;
}

interface DevMonitorPr {
  number: number;
  title: string;
  url: string;
  updatedAt: string;
}

interface DevMonitorCommit {
  sha: string;
  message: string;
  author: string;
  url: string;
  date: string;
}

interface DevMonitorDirective {
  id: number;
  roomId: string;
  bodyKo: string;
  status: string;
  commitSha: string;
  createdAt: string;
}

interface DevMonitorSourceStatus {
  runs: 'ok' | 'error' | 'skipped';
  prs: 'ok' | 'error' | 'skipped';
  commits: 'ok' | 'error' | 'skipped';
}

interface DevMonitorResponse {
  ok: boolean;
  chairmanAuthenticated: boolean;
  polledAt: string;
  sourceStatus?: DevMonitorSourceStatus;
  summary: {
    pendingDirectives: number;
    runningWorkflows: number | null;
    failedWorkflows: number | null;
    openPrs: number | null;
    openPrsTruncated?: boolean;
    openPrsLabelKo?: string | null;
    openPrsLabelEn?: string | null;
    runsSampleSize?: number | null;
  };
  workflowRuns: DevMonitorWorkflowRun[];
  openPrs: DevMonitorPr[];
  recentCommits: DevMonitorCommit[];
  directives: DevMonitorDirective[];
}

export interface ChairmanDevDashboardProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  locale: DevHqLocale;
  chairmanAuthenticated: boolean;
  chairmanToken: string;
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(
      d.getHours()
    ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

export const ChairmanDevDashboard: React.FC<ChairmanDevDashboardProps> = ({
  open,
  onOpen,
  onClose,
  locale,
  chairmanAuthenticated,
  chairmanToken,
}) => {
  const isKo = locale === 'ko';
  const [tab, setTab] = useState<'runs' | 'directives' | 'commits' | 'retention'>('runs');
  const [data, setData] = useState<DevMonitorResponse | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  // Signed out while on the retention tab → show 'runs' (derived, no extra effect).
  const activeTab = !chairmanAuthenticated && tab === 'retention' ? 'runs' : tab;

  const loadMonitor = async () => {
    setLoading(true);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (chairmanToken) headers['X-Chairman-Token'] = chairmanToken;
      const res = await fetch('/api/dev-hq/dev-monitor', {
        credentials: 'include',
        headers,
      });
      if (!res.ok) {
        setReadFailed(true);
        setData(null);
        return;
      }
      const json = (await res.json()) as DevMonitorResponse;
      if (json.ok) {
        setData(json);
        setReadFailed(false);
      } else {
        setReadFailed(true);
        setData(null);
      }
    } catch {
      setReadFailed(true);
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMonitor();
    const timer = window.setInterval(loadMonitor, open ? 15000 : 30000);
    return () => window.clearInterval(timer);
  }, [open, chairmanAuthenticated, chairmanToken]);

  const canShowCounts = chairmanAuthenticated && !readFailed && data !== null;
  const runsOk =
    canShowCounts &&
    data !== null &&
    (data.sourceStatus ? data.sourceStatus.runs === 'ok' : data.summary.runningWorkflows !== null);
  const prsOk =
    canShowCounts &&
    data !== null &&
    (data.sourceStatus ? data.sourceStatus.prs === 'ok' : data.summary.openPrs !== null);
  const commitsOk =
    canShowCounts &&
    data !== null &&
    (data.sourceStatus ? data.sourceStatus.commits === 'ok' : true);
  const runningCount =
    runsOk && data !== null && typeof data.summary.runningWorkflows === 'number'
      ? data.summary.runningWorkflows
      : null;
  const failedCount =
    runsOk && data !== null && typeof data.summary.failedWorkflows === 'number'
      ? data.summary.failedWorkflows
      : null;
  const pendingCount = canShowCounts && data !== null ? data.summary.pendingDirectives : null;
  const openPrsCount =
    prsOk && data !== null && typeof data.summary.openPrs === 'number'
      ? data.summary.openPrs
      : null;
  const openPrsTruncated = Boolean(
    prsOk && data !== null && data.summary.openPrsTruncated === true
  );
  const runningLabel = runningCount !== null ? String(runningCount) : '–';
  const pendingLabel = pendingCount !== null ? String(pendingCount) : '–';
  const openPrsLabel =
    openPrsCount !== null
      ? openPrsTruncated
        ? isKo
          ? `${openPrsCount}개 이상`
          : `${openPrsCount} or more`
        : String(openPrsCount)
      : '–';
  const openPrsCountWithUnit =
    openPrsCount !== null
      ? openPrsTruncated
        ? isKo
          ? `${openPrsCount}개 이상`
          : `${openPrsCount} or more`
        : isKo
          ? `${openPrsCount}건`
          : String(openPrsCount)
      : '–';
  const anySourceUnavailable = !canShowCounts || !runsOk || !prsOk || !commitsOk;

  if (!open) {
    const dotClass = anySourceUnavailable
      ? 'devhq-devmon-dot is-muted'
      : runningCount !== null && runningCount > 0
        ? 'devhq-devmon-dot is-running'
        : failedCount !== null && failedCount > 0
          ? 'devhq-devmon-dot is-error'
          : 'devhq-devmon-dot is-ok';
    return (
      <button
        type="button"
        className="devhq-devmon-fab"
        data-devhq-devmon-fab="true"
        aria-label={isKo ? '의장 개발 모니터링 대시보드 열기' : 'Open Chairman Dev Monitor'}
        onClick={onOpen}
      >
        <span className={dotClass} aria-hidden="true" />
        <svg
          viewBox="0 0 24 24"
          width="17"
          height="17"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
        <span>{isKo ? '개발 모니터' : 'Dev Monitor'}</span>
        {runningCount !== null && runningCount > 0 && (
          <span className="devhq-devmon-pill-count">{runningCount}</span>
        )}
      </button>
    );
  }

  return (
    <aside
      className="devhq-devmon-window"
      data-devhq-devmon="true"
      role="dialog"
      aria-label={isKo ? '의장 실시간 개발 대시보드' : 'Chairman Live Dev Dashboard'}
    >
      <div className="devhq-aintalk-head">
        <div className="devhq-aintalk-title-wrap">
          <span className="devhq-aintalk-title">
            {isKo ? '의장 개발 모니터' : 'Chairman Dev Monitor'}
          </span>
          <span className="devhq-aintalk-sub">
            {isKo
              ? `${runningCount !== null ? `최근 8건 중 진행 ${runningLabel}` : `진행 ${runningLabel}`} · 대기 지시 ${pendingLabel} · PR ${openPrsLabel}`
              : `${runningCount !== null ? `Running ${runningLabel} (latest 8)` : `Running ${runningLabel}`} · Pending ${pendingLabel} · PRs ${openPrsLabel}`}
          </span>
        </div>
        <div className="devhq-aintalk-head-actions">
          <button
            type="button"
            className="devhq-aintalk-close-btn"
            aria-label={isKo ? '새로고침' : 'Refresh'}
            title={isKo ? '지금 새로고침' : 'Refresh now'}
            onClick={() => void loadMonitor()}
          >
            {loading ? '…' : '↻'}
          </button>
          <button
            type="button"
            className="devhq-aintalk-close-btn"
            aria-label={isKo ? '대시보드 닫기' : 'Close dashboard'}
            onClick={onClose}
          >
            ✕
          </button>
        </div>
      </div>

      <div className="devhq-devmon-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'runs'}
          className={`devhq-devmon-tab ${activeTab === 'runs' ? 'is-active' : ''}`}
          onClick={() => setTab('runs')}
        >
          {isKo ? '배포 · CI' : 'CI / Deploy'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'directives'}
          className={`devhq-devmon-tab ${activeTab === 'directives' ? 'is-active' : ''}`}
          onClick={() => setTab('directives')}
        >
          {isKo ? '지시 현황' : 'Directives'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'commits'}
          className={`devhq-devmon-tab ${activeTab === 'commits' ? 'is-active' : ''}`}
          onClick={() => setTab('commits')}
        >
          {isKo ? '커밋 · PR' : 'Commits & PR'}
        </button>
        {chairmanAuthenticated && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'retention'}
            className={`devhq-devmon-tab ${activeTab === 'retention' ? 'is-active' : ''}`}
            onClick={() => setTab('retention')}
          >
            {isKo ? '보관 정리' : 'Retention'}
          </button>
        )}
      </div>

      <div className="devhq-devmon-body">
        {activeTab === 'runs' && (
          <div className="devhq-devmon-list">
            {readFailed || data?.sourceStatus?.runs === 'error' ? (
              <div className="devhq-devmon-empty" role="alert">
                {isKo ? '불러오지 못했어요.' : "Couldn't load."}
              </div>
            ) : !data ? (
              <div className="devhq-devmon-empty">
                {isKo ? '최근 실행 내역을 불러오는 중입니다.' : 'Loading recent workflow runs...'}
              </div>
            ) : data.sourceStatus?.runs === 'skipped' ? (
              <div className="devhq-devmon-empty">
                {isKo ? '확인 전' : 'Not checked'}
              </div>
            ) : (data.workflowRuns || []).length === 0 ? (
              <div className="devhq-devmon-empty">
                {isKo ? '최근 실행 내역이 없습니다.' : 'No recent workflow runs.'}
              </div>
            ) : (
              (data?.workflowRuns || []).map((run) => {
                const badgeKind =
                  run.status !== 'completed'
                    ? 'is-running'
                    : run.conclusion === 'success'
                      ? 'is-ok'
                      : run.conclusion === 'skipped'
                        ? 'is-muted'
                        : 'is-error';
                const badgeText =
                  run.status !== 'completed'
                    ? isKo
                      ? '진행 중'
                      : 'Running'
                    : run.conclusion === 'success'
                      ? isKo
                        ? '성공'
                        : 'Pass'
                      : run.conclusion === 'skipped'
                        ? isKo
                          ? '건너뜀'
                          : 'Skipped'
                        : isKo
                          ? '실패'
                          : 'Failed';
                return (
                  <a
                    key={run.id}
                    href={run.url}
                    target="_blank"
                    rel="noreferrer"
                    className="devhq-devmon-row"
                  >
                    <div className="devhq-devmon-row-top">
                      <span className={`devhq-devmon-badge ${badgeKind}`}>{badgeText}</span>
                      <span className="devhq-devmon-time">{formatShortTime(run.createdAt)}</span>
                    </div>
                    <div className="devhq-devmon-row-title">{run.name}</div>
                  </a>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'directives' && (
          <div className="devhq-devmon-list">
            {!chairmanAuthenticated ? (
              <div className="devhq-devmon-empty">
                {isKo
                  ? '의장 로그인 후 지시 상세 현황을 확인할 수 있습니다.'
                  : 'Sign in as Chairman to view directive details.'}
              </div>
            ) : readFailed ? (
              <div className="devhq-devmon-empty" role="alert">
                {isKo ? '불러오지 못했어요.' : "Couldn't load."}
              </div>
            ) : (data?.directives || []).length === 0 ? (
              <div className="devhq-devmon-empty">
                {isKo ? '등록된 AIN Talk 지시가 없습니다.' : 'No AIN Talk directives yet.'}
              </div>
            ) : (
              (data?.directives || []).map((dir) => {
                const hasCommit = Boolean(dir.commitSha);
                const badgeKind =
                  dir.status === 'completed' && hasCommit
                    ? 'is-ok'
                    : dir.status === 'failed'
                      ? 'is-error'
                      : dir.status === 'approved_dispatched'
                        ? 'is-running'
                        : 'is-muted';
                const statusLabel =
                  dir.status === 'completed'
                    ? hasCommit
                      ? isKo
                        ? '완료 (자가 보고)'
                        : 'Done (self-reported)'
                      : isKo
                        ? '보고됨, 확인 전'
                        : 'Reported, not checked'
                    : dir.status === 'reported'
                      ? isKo
                        ? '보고됨, 확인 전'
                        : 'Reported, not checked'
                      : dir.status === 'failed'
                        ? isKo
                          ? '실패'
                          : 'Failed'
                        : dir.status === 'approved_dispatched'
                          ? isKo
                            ? '승인·실행중'
                            : 'Approved'
                          : isKo
                            ? '대기'
                            : 'Pending';
                return (
                  <div key={dir.id} className="devhq-devmon-row">
                    <div className="devhq-devmon-row-top">
                      <span className={`devhq-devmon-badge ${badgeKind}`}>
                        #{dir.id} · {statusLabel}
                      </span>
                      <span className="devhq-devmon-time">
                        {dir.commitSha ? dir.commitSha.slice(0, 7) : dir.roomId}
                      </span>
                    </div>
                    <div className="devhq-devmon-row-title">{dir.bodyKo}</div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'commits' && (
          <div className="devhq-devmon-list">
            {(readFailed ||
              data?.sourceStatus?.prs === 'error' ||
              data?.sourceStatus?.commits === 'error') && (
              <div className="devhq-devmon-empty" role="alert">
                {isKo ? '불러오지 못했어요.' : "Couldn't load."}
              </div>
            )}
            {!readFailed &&
              data?.sourceStatus?.prs === 'skipped' &&
              data?.sourceStatus?.commits === 'skipped' && (
                <div className="devhq-devmon-empty">
                  {isKo ? '확인 전' : 'Not checked'}
                </div>
              )}
            {prsOk && openPrsCount !== null && (openPrsTruncated || openPrsCount > (data?.openPrs || []).length) && (
              <div className="devhq-devmon-empty">
                {isKo
                  ? `열린 PR ${openPrsCountWithUnit} 중 ${(data?.openPrs || []).length}건 표시`
                  : `Showing ${(data?.openPrs || []).length} of ${openPrsCountWithUnit} open PRs`}
              </div>
            )}
            {(data?.openPrs || []).map((pr) => (
              <a
                key={`pr-${pr.number}`}
                href={pr.url}
                target="_blank"
                rel="noreferrer"
                className="devhq-devmon-row"
              >
                <div className="devhq-devmon-row-top">
                  <span className="devhq-devmon-badge is-running">PR #{pr.number}</span>
                  <span className="devhq-devmon-time">{formatShortTime(pr.updatedAt)}</span>
                </div>
                <div className="devhq-devmon-row-title">{pr.title}</div>
              </a>
            ))}
            {(data?.recentCommits || []).map((c) => (
              <a
                key={c.sha}
                href={c.url}
                target="_blank"
                rel="noreferrer"
                className="devhq-devmon-row"
              >
                <div className="devhq-devmon-row-top">
                  <span className="devhq-devmon-badge is-ok">{c.sha.slice(0, 7)}</span>
                  <span className="devhq-devmon-time">{formatShortTime(c.date)}</span>
                </div>
                <div className="devhq-devmon-row-title">{c.message}</div>
              </a>
            ))}
          </div>
        )}

        {activeTab === 'retention' && chairmanAuthenticated && (
          <HqRetentionDryRunPanel locale={locale} chairmanToken={chairmanToken} />
        )}
      </div>
    </aside>
  );
};

export default ChairmanDevDashboard;
