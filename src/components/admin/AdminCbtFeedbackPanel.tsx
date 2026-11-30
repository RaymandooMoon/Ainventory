import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Image as ImageIcon,
  Inbox,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { apiFetch, getConfiguredApiBaseUrl, getStoredToken } from '../../utils/api.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';

export type CbtFeedbackStatus =
  | 'new'
  | 'needs_founder'
  | 'triaged'
  | 'pr_opened'
  | 'resolved'
  | 'dismissed';

export interface CbtFeedbackReport {
  readonly id: number;
  readonly user_id?: string | null;
  readonly user_email?: string | null;
  readonly user_display_name?: string | null;
  readonly category: string;
  readonly severity?: string | null;
  readonly message: string;
  readonly screenshot_key?: string | null;
  readonly screenshotKey?: string | null;
  readonly hasScreenshot?: boolean;
  readonly screenshotUrl?: string | null;
  readonly attachmentCount?: number;
  readonly attachmentKeys?: readonly string[];
  readonly attachment_keys?: readonly string[];
  readonly route?: string | null;
  readonly viewport?: string | null;
  readonly device_info?: string | null;
  readonly app_version?: string | null;
  readonly status: string;
  readonly triage_bucket?: string | null;
  readonly triage_summary?: string | null;
  readonly triage_recommendation?: string | null;
  readonly github_issue_url?: string | null;
  readonly github_pr_url?: string | null;
  readonly notified_immediately?: boolean;
  readonly created_at?: string | null;
  readonly updated_at?: string | null;
}

interface CbtFeedbackListResponse {
  readonly ok?: boolean;
  readonly total?: number;
  readonly reports?: readonly CbtFeedbackReport[];
}

interface CbtFeedbackPatchResponse {
  readonly ok?: boolean;
  readonly report?: CbtFeedbackReport;
}

export interface AdminCbtFeedbackPanelProps {
  readonly lang?: string;
  readonly refreshKey?: number;
  readonly showToast?: (msg: string) => void;
  readonly onCountChange?: (total: number) => void;
}

type FeedbackFilterId = 'all' | 'new' | 'needs_founder' | 'agent_auto' | 'pr_opened' | 'resolved';

interface ScreenshotLightboxState {
  readonly reportId: number;
  readonly attachmentIndex: number | null;
  readonly loading: boolean;
  readonly objectUrl: string | null;
  readonly error: string;
}

const STYLES: Record<string, CSSProperties> = {
  card: {
    display: 'flex', flexDirection: 'column', gap: '10px', padding: '14px 16px',
    borderRadius: '16px', border: '1px solid var(--card-border)', background: 'var(--bg-elevated)',
  },
  cardHead: {
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
  },
  badgeGroup: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
  inlineChip: { display: 'inline-flex', alignItems: 'center', gap: '4px' },
  founderChip: { background: 'var(--accent-mono)', color: 'var(--accent-mono-ink)' },
  tabular: { fontVariantNumeric: 'tabular-nums' },
  messageBox: {
    margin: 0, padding: '10px 12px', borderRadius: '12px', background: 'var(--bg-surface)',
    border: '1px solid var(--card-border)', color: 'var(--ink-primary)',
    fontSize: '0.84rem', lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
  },
  triageBox: {
    display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', borderRadius: '12px',
    border: '1px solid var(--card-border)', background: 'var(--card-subtle)',
    fontSize: '0.78rem', lineHeight: 1.5, color: 'var(--ink-secondary)',
  },
  footerRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  linkBtn: { minHeight: '36px', textDecoration: 'none' },
  lightboxCard: {
    width: '100%', maxWidth: '760px', maxHeight: '88vh', borderRadius: '22px',
    border: '1px solid var(--card-border)', background: 'var(--bg-elevated)',
    color: 'var(--ink-primary)', boxShadow: 'var(--elevation-lg)',
    overflow: 'hidden', display: 'flex', flexDirection: 'column',
  },
  lightboxHead: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    gap: '12px', padding: '14px 18px', borderBottom: '1px solid var(--card-border)',
  },
  lightboxBody: {
    padding: '16px', overflow: 'auto', display: 'flex', alignItems: 'center',
    justifyContent: 'center', minHeight: '220px', background: 'var(--bg-surface)',
  },
  lightboxImg: {
    maxWidth: '100%', maxHeight: '72vh', objectFit: 'contain',
    borderRadius: '12px', border: '1px solid var(--card-border)',
  },
};

function formatDateCompact(raw: string | null | undefined): string {
  if (!raw) return '—';
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return String(raw).slice(0, 16);
  const yyyy = parsed.getFullYear();
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const dd = String(parsed.getDate()).padStart(2, '0');
  const hh = String(parsed.getHours()).padStart(2, '0');
  const min = String(parsed.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function isSafeGithubHref(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'github.com';
  } catch {
    return false;
  }
}

function hasAttachedScreenshot(report: CbtFeedbackReport): boolean {
  return Boolean(report.hasScreenshot || report.screenshot_key || report.screenshotKey);
}

function getExtraAttachmentCount(report: CbtFeedbackReport): number {
  if (typeof report.attachmentCount === 'number' && Number.isFinite(report.attachmentCount)) {
    return Math.max(0, Math.min(3, Math.floor(report.attachmentCount)));
  }
  if (Array.isArray(report.attachmentKeys)) return Math.min(3, report.attachmentKeys.length);
  if (Array.isArray(report.attachment_keys)) return Math.min(3, report.attachment_keys.length);
  return 0;
}

const CATEGORY_LABELS: Record<string, readonly [string, string]> = {
  bug: ['오류 신고', 'Bug Report'],
  improvement: ['개선 제안', 'Suggestion'],
  crash: ['크래시', 'Crash'],
  other: ['기타', 'Other'],
};

const BUCKET_LABELS: Record<string, readonly [string, string]> = {
  founder_required: ['대표님 확인', 'Founder Review'],
  agent_auto: ['안티 처리', 'Auto Triage'],
  needs_info: ['추가 정보 필요', 'Needs Info'],
};

const STATUS_LABELS: Record<string, readonly [string, string]> = {
  new: ['신규', 'New'],
  needs_founder: ['대표님 확인', 'Founder Review'],
  triaged: ['안티 처리', 'Auto Triage'],
  pr_opened: ['PR 생성', 'PR Opened'],
  resolved: ['해결됨', 'Resolved'],
  dismissed: ['보류', 'Dismissed'],
};

function formatCategoryLabel(category: string | undefined, lang: string): string {
  const pair = CATEGORY_LABELS[String(category || '').toLowerCase()] || CATEGORY_LABELS.other;
  return tx(lang, pair[0], pair[1]);
}

function formatTriageBucketLabel(bucket: string | null | undefined, lang: string): string {
  const pair = BUCKET_LABELS[String(bucket || '').toLowerCase()];
  return pair ? tx(lang, pair[0], pair[1]) : '';
}

function formatStatusLabel(status: string | undefined, lang: string): string {
  const key = String(status || '').toLowerCase();
  const pair = STATUS_LABELS[key];
  return pair ? tx(lang, pair[0], pair[1]) : status || tx(lang, '신규', 'New');
}

function matchesFeedbackFilter(report: CbtFeedbackReport, filter: FeedbackFilterId): boolean {
  const status = String(report.status || '').toLowerCase();
  const bucket = String(report.triage_bucket || '').toLowerCase();
  const isClosed = status === 'resolved' || status === 'dismissed';

  switch (filter) {
    case 'all':
      return true;
    case 'new':
      return status === 'new';
    case 'needs_founder':
      return status === 'needs_founder' || (bucket === 'founder_required' && !isClosed);
    case 'agent_auto':
      return (bucket === 'agent_auto' || status === 'triaged') && bucket !== 'founder_required' && !isClosed;
    case 'pr_opened':
      return status === 'pr_opened';
    case 'resolved':
      return isClosed;
    default:
      return true;
  }
}

export default function AdminCbtFeedbackPanel({
  lang = 'ko',
  refreshKey = 0,
  showToast,
  onCountChange,
}: AdminCbtFeedbackPanelProps) {
  const [reports, setReports] = useState<readonly CbtFeedbackReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FeedbackFilterId>('all');
  const [busyReportId, setBusyReportId] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<ScreenshotLightboxState | null>(null);

  const activeObjectUrlRef = useRef<string | null>(null);
  const screenshotAbortRef = useRef<AbortController | null>(null);
  const onCountChangeRef = useRef(onCountChange);

  useEffect(() => {
    onCountChangeRef.current = onCountChange;
  }, [onCountChange]);

  const revokeActiveObjectUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const closeLightbox = useCallback(() => {
    screenshotAbortRef.current?.abort();
    screenshotAbortRef.current = null;
    revokeActiveObjectUrl();
    setLightbox(null);
  }, [revokeActiveObjectUrl]);

  useEffect(() => {
    return () => {
      screenshotAbortRef.current?.abort();
      screenshotAbortRef.current = null;
      revokeActiveObjectUrl();
    };
  }, [revokeActiveObjectUrl]);

  useEffect(() => {
    if (!lightbox) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeLightbox();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox, closeLightbox]);

  const fetchReportsPayload = useCallback(async () => {
    const res = await apiFetch<CbtFeedbackListResponse>('/admin/cbt-feedback?limit=200');
    const nextReports = Array.isArray(res?.reports) ? res.reports : [];
    const total = typeof res?.total === 'number' ? res.total : nextReports.length;
    return { nextReports, total };
  }, []);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const { nextReports, total } = await fetchReportsPayload();
      setReports(nextReports);
      onCountChangeRef.current?.(total);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : tx(lang, 'CBT 피드백 목록을 불러오지 못했습니다.', 'Could not load CBT feedback.');
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, [fetchReportsPayload, lang]);

  useEffect(() => {
    let cancelled = false;
    fetchReportsPayload()
      .then(({ nextReports, total }) => {
        if (cancelled) return;
        setErrorMsg('');
        setReports(nextReports);
        onCountChangeRef.current?.(total);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : tx(lang, 'CBT 피드백 목록을 불러오지 못했습니다.', 'Could not load CBT feedback.');
        setErrorMsg(msg);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchReportsPayload, lang, refreshKey]);

  const filterCounts = useMemo(
    () => ({
      all: reports.length,
      new: reports.filter((r) => matchesFeedbackFilter(r, 'new')).length,
      needs_founder: reports.filter((r) => matchesFeedbackFilter(r, 'needs_founder')).length,
      agent_auto: reports.filter((r) => matchesFeedbackFilter(r, 'agent_auto')).length,
      pr_opened: reports.filter((r) => matchesFeedbackFilter(r, 'pr_opened')).length,
      resolved: reports.filter((r) => matchesFeedbackFilter(r, 'resolved')).length,
    }),
    [reports]
  );

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((report) => {
      if (!matchesFeedbackFilter(report, statusFilter)) return false;
      if (!q) return true;
      return (
        String(report.id).includes(q) ||
        String(report.message || '').toLowerCase().includes(q) ||
        String(report.user_display_name || '').toLowerCase().includes(q) ||
        String(report.user_email || '').toLowerCase().includes(q) ||
        String(report.route || '').toLowerCase().includes(q) ||
        String(report.device_info || '').toLowerCase().includes(q) ||
        String(report.triage_summary || '').toLowerCase().includes(q) ||
        String(report.triage_recommendation || '').toLowerCase().includes(q)
      );
    });
  }, [reports, searchQuery, statusFilter]);

  const handleStatusChange = async (report: CbtFeedbackReport, nextStatus: CbtFeedbackStatus) => {
    if (busyReportId !== null || report.status === nextStatus) return;
    setBusyReportId(report.id);
    triggerHaptic('selection');
    try {
      const res = await apiFetch<CbtFeedbackPatchResponse>(
        `/admin/cbt-feedback/${report.id}/triage`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      const updated = res?.report || { ...report, status: nextStatus };
      setReports((prev) => prev.map((item) => (item.id === report.id ? updated : item)));
      showToast?.(
        tx(
          lang,
          `피드백 #${report.id} 상태를 '${formatStatusLabel(nextStatus, lang)}'(으)로 변경했습니다.`,
          `Updated report #${report.id} to ${formatStatusLabel(nextStatus, lang)}.`
        )
      );
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : tx(lang, '피드백 상태를 변경하지 못했습니다.', 'Could not update feedback status.');
      showToast?.(msg);
    } finally {
      setBusyReportId(null);
    }
  };

  const handleOpenScreenshot = async (report: CbtFeedbackReport, attachmentIndex: number | null = null) => {
    if (attachmentIndex === null && !hasAttachedScreenshot(report)) return;
    if (attachmentIndex !== null && (attachmentIndex < 0 || attachmentIndex >= getExtraAttachmentCount(report))) {
      return;
    }
    triggerHaptic('selection');
    screenshotAbortRef.current?.abort();
    revokeActiveObjectUrl();

    const controller = new AbortController();
    screenshotAbortRef.current = controller;
    setLightbox({ reportId: report.id, attachmentIndex, loading: true, objectUrl: null, error: '' });

    try {
      const token = getStoredToken();
      const apiBase = getConfiguredApiBaseUrl();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const baseUrl = `${apiBase}/admin/cbt-feedback/${report.id}/screenshot`;
      const targetUrl = attachmentIndex === null ? baseUrl : `${baseUrl}?att=${attachmentIndex}`;
      const response = await fetch(targetUrl, {
        method: 'GET',
        credentials: 'same-origin',
        headers,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(
          tx(lang, `이미지를 불러오지 못했습니다. (${response.status})`, `Could not load image (${response.status}).`)
        );
      }

      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      activeObjectUrlRef.current = objectUrl;
      setLightbox({ reportId: report.id, attachmentIndex, loading: false, objectUrl, error: '' });
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg =
        err instanceof Error && err.message
          ? err.message
          : tx(lang, '이미지를 불러오지 못했습니다.', 'Could not load image.');
      setLightbox({ reportId: report.id, attachmentIndex, loading: false, objectUrl: null, error: msg });
    }
  };

  const statusOptions: ReadonlyArray<{ value: CbtFeedbackStatus; label: string }> = [
    { value: 'new', label: tx(lang, '신규', 'New') },
    { value: 'needs_founder', label: tx(lang, '대표님 확인', 'Founder Review') },
    { value: 'triaged', label: tx(lang, '안티 처리', 'Auto Triage') },
    { value: 'pr_opened', label: tx(lang, 'PR 생성', 'PR Opened') },
    { value: 'resolved', label: tx(lang, '해결됨', 'Resolved') },
    { value: 'dismissed', label: tx(lang, '보류', 'Dismissed') },
  ];

  const filterPills: ReadonlyArray<{ id: FeedbackFilterId; label: string }> = [
    { id: 'all', label: tx(lang, `전체 (${filterCounts.all})`, `All (${filterCounts.all})`) },
    { id: 'new', label: tx(lang, `신규 (${filterCounts.new})`, `New (${filterCounts.new})`) },
    { id: 'needs_founder', label: tx(lang, `대표님 확인 (${filterCounts.needs_founder})`, `Founder Review (${filterCounts.needs_founder})`) },
    { id: 'agent_auto', label: tx(lang, `안티 처리 (${filterCounts.agent_auto})`, `Auto Triage (${filterCounts.agent_auto})`) },
    { id: 'pr_opened', label: tx(lang, `PR 생성 (${filterCounts.pr_opened})`, `PR Opened (${filterCounts.pr_opened})`) },
    { id: 'resolved', label: tx(lang, `해결됨 (${filterCounts.resolved})`, `Resolved (${filterCounts.resolved})`) },
  ];

  return (
    <div className="admin-console-panel admin-console-nl-panel" data-admin-cbt-feedback-panel="true">
      <div className="admin-console-nl-head">
        <div>
          <h2 className="admin-console-panel-title">
            {tx(lang, 'CBT 피드백함', 'CBT Feedback Inbox')}
          </h2>
          <p className="admin-console-subtitle">
            {tx(
              lang,
              '베타 테스터가 보낸 오류 신고와 개선 제안을 확인하고 처리 상태를 관리합니다.',
              'Review bug reports and suggestions from beta testers and update their status.'
            )}
          </p>
        </div>

        <button
          type="button"
          className="admin-console-outline-btn admin-console-nl-export-btn"
          disabled={loading}
          onClick={() => {
            triggerHaptic('selection');
            void loadReports();
          }}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{tx(lang, '새로고침', 'Refresh')}</span>
        </button>
      </div>

      <div className="admin-console-nl-meta-strip">
        {(
          [
            [tx(lang, '전체', 'Total'), filterCounts.all],
            [tx(lang, '신규', 'New'), filterCounts.new],
            [tx(lang, '대표님 확인', 'Founder'), filterCounts.needs_founder],
            [tx(lang, '안티 처리', 'Auto Triage'), filterCounts.agent_auto],
            [tx(lang, 'PR 생성', 'PR Opened'), filterCounts.pr_opened],
            [tx(lang, '해결됨', 'Resolved'), filterCounts.resolved],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="admin-console-nl-stat">
            <span className="admin-console-kpi-label">{label}</span>
            <span className="admin-console-nl-stat-value">{value}</span>
          </div>
        ))}
      </div>

      {errorMsg && <div className="admin-console-error">{errorMsg}</div>}

      <div className="admin-console-nl-toolbar">
        <div className="admin-console-search-wrap admin-console-nl-search">
          <Search size={14} className="admin-console-search-icon" aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={tx(
              lang,
              '내용, 작성자, 화면 경로, 기기 검색...',
              'Search message, reporter, route, device...'
            )}
            aria-label={tx(lang, '피드백 검색', 'Search feedback')}
            className="hig-native-input admin-console-search-input"
          />
        </div>

        <div
          className="admin-console-nl-filters"
          role="group"
          aria-label={tx(lang, '피드백 상태 필터', 'Feedback status filter')}
        >
          {filterPills.map((pill) => (
            <button
              key={pill.id}
              type="button"
              data-cbt-feedback-filter={pill.id}
              aria-pressed={statusFilter === pill.id}
              onClick={() => setStatusFilter(pill.id)}
              className={`admin-console-nl-filter-pill ${statusFilter === pill.id ? 'is-active' : ''}`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {loading && reports.length === 0 ? (
        <div className="admin-console-loading">
          <div className="hig-spinner" />
          <span>{tx(lang, 'CBT 피드백을 불러오는 중입니다...', 'Loading CBT feedback...')}</span>
        </div>
      ) : filteredReports.length === 0 ? (
        <div className="admin-console-empty">
          <Inbox size={20} style={{ margin: '0 auto 8px', opacity: 0.6 }} aria-hidden="true" />
          <div>
            {reports.length === 0
              ? tx(
                  lang,
                  '아직 접수된 CBT 피드백이 없습니다. 테스터가 앱에서 의견을 보내면 이곳에 표시됩니다.',
                  'No CBT feedback yet. Reports submitted from the app will appear here.'
                )
              : tx(
                  lang,
                  '선택한 조건에 맞는 피드백이 없습니다.',
                  'No feedback matches the current search or filter.'
                )}
          </div>
        </div>
      ) : (
        <div className="admin-console-nl-list" role="list">
          {filteredReports.map((report) => {
            const isCrash = report.category === 'crash' || report.severity === 'p0_crash';
            const bucketLabel = formatTriageBucketLabel(report.triage_bucket, lang);
            const hasShot = hasAttachedScreenshot(report);
            const extraAttachmentCount = getExtraAttachmentCount(report);
            const issueHref = isSafeGithubHref(report.github_issue_url) ? report.github_issue_url : null;
            const prHref = isSafeGithubHref(report.github_pr_url) ? report.github_pr_url : null;
            const submitterLabel =
              report.user_display_name && report.user_email
                ? `${report.user_display_name} (${report.user_email})`
                : report.user_display_name || report.user_email || tx(lang, '익명 테스터', 'Anonymous Tester');

            return (
              <article key={report.id} role="listitem" data-cbt-feedback-row={report.id} style={STYLES.card}>
                <div style={STYLES.cardHead}>
                  <div style={STYLES.badgeGroup}>
                    <span className="admin-console-handle-tag" style={STYLES.tabular}>
                      #{report.id}
                    </span>

                    <span
                      className={`admin-console-status-chip ${isCrash ? 'is-blocked' : 'is-neutral'}`}
                      style={STYLES.inlineChip}
                    >
                      {isCrash && <AlertTriangle size={11} aria-hidden="true" />}
                      <span>{formatCategoryLabel(report.category, lang)}</span>
                    </span>

                    {report.severity === 'p0_crash' && (
                      <span className="admin-console-status-chip is-blocked">
                        {tx(lang, '긴급 크래시', 'Critical Crash')}
                      </span>
                    )}

                    {bucketLabel && (
                      <span
                        className={`admin-console-status-chip ${
                          report.triage_bucket === 'agent_auto' ? 'is-allowed' : 'is-neutral'
                        }`}
                        style={report.triage_bucket === 'founder_required' ? STYLES.founderChip : undefined}
                      >
                        {bucketLabel}
                      </span>
                    )}
                  </div>

                  <select
                    aria-label={tx(lang, `피드백 #${report.id} 상태 변경`, `Update status for report #${report.id}`)}
                    data-cbt-status-select={report.id}
                    value={report.status || 'new'}
                    disabled={busyReportId === report.id}
                    onChange={(e) => void handleStatusChange(report, e.target.value as CbtFeedbackStatus)}
                    className="hig-native-input admin-console-role-select"
                  >
                    {statusOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="admin-console-nl-meta" style={STYLES.tabular}>
                  <strong style={{ color: 'var(--ink-primary)', fontWeight: 650 }}>{submitterLabel}</strong>
                  {[report.route, report.viewport, report.device_info]
                    .filter((part): part is string => Boolean(part))
                    .map((part, idx) => (
                      <span key={`${idx}-${part}`}>
                        <span aria-hidden="true" style={{ marginRight: '6px' }}>·</span>
                        {part}
                      </span>
                    ))}
                  <span aria-hidden="true">·</span>
                  <span className="admin-console-nl-date">{formatDateCompact(report.created_at)}</span>
                </div>

                <p style={STYLES.messageBox}>{report.message}</p>

                {(report.triage_summary || report.triage_recommendation) && (
                  <div style={STYLES.triageBox}>
                    {report.triage_summary && (
                      <div>
                        <strong style={{ color: 'var(--ink-primary)', marginRight: '6px' }}>
                          {tx(lang, '요약', 'Summary')}
                        </strong>
                        <span>{report.triage_summary}</span>
                      </div>
                    )}
                    {report.triage_recommendation && (
                      <div>
                        <strong style={{ color: 'var(--ink-primary)', marginRight: '6px' }}>
                          {tx(lang, '권장 조치', 'Suggested Action')}
                        </strong>
                        <span>{report.triage_recommendation}</span>
                      </div>
                    )}
                  </div>
                )}

                {(hasShot || extraAttachmentCount > 0 || issueHref || prHref) && (
                  <div style={STYLES.footerRow}>
                    {hasShot && (
                      <button
                        type="button"
                        data-cbt-screenshot-btn={report.id}
                        onClick={() => void handleOpenScreenshot(report, null)}
                        className="admin-console-outline-btn"
                        style={{ minHeight: '36px' }}
                      >
                        <ImageIcon size={13} aria-hidden="true" />
                        <span>{tx(lang, '스크린샷 보기', 'View Screenshot')}</span>
                      </button>
                    )}

                    {Array.from({ length: extraAttachmentCount }, (_, idx) => (
                      <button
                        key={`${report.id}-att-${idx}`}
                        type="button"
                        data-cbt-attachment-btn={`${report.id}-${idx}`}
                        onClick={() => void handleOpenScreenshot(report, idx)}
                        className="admin-console-outline-btn"
                        style={{ minHeight: '36px', fontVariantNumeric: 'tabular-nums' }}
                      >
                        <ImageIcon size={13} aria-hidden="true" />
                        <span>{tx(lang, `추가 이미지 ${idx + 1}`, `Image ${idx + 1}`)}</span>
                      </button>
                    ))}

                    {issueHref && (
                      <a
                        href={issueHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="admin-console-outline-btn"
                        style={STYLES.linkBtn}
                      >
                        <ExternalLink size={13} aria-hidden="true" />
                        <span>{tx(lang, 'GitHub 이슈', 'GitHub Issue')}</span>
                      </a>
                    )}

                    {prHref && (
                      <a
                        href={prHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="admin-console-outline-btn"
                        style={STYLES.linkBtn}
                      >
                        <ExternalLink size={13} aria-hidden="true" />
                        <span>{tx(lang, 'GitHub PR', 'GitHub PR')}</span>
                      </a>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {lightbox && (
        <div
          className="perm-denied-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={tx(lang, '첨부 이미지 미리보기', 'Attached image preview')}
          data-cbt-screenshot-lightbox="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeLightbox();
          }}
        >
          <div style={STYLES.lightboxCard}>
            <div style={STYLES.lightboxHead}>
              <span style={{ fontSize: '0.88rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {lightbox.attachmentIndex === null
                  ? tx(lang, `피드백 #${lightbox.reportId} 첨부 스크린샷`, `Report #${lightbox.reportId} Screenshot`)
                  : tx(
                      lang,
                      `피드백 #${lightbox.reportId} 추가 이미지 ${lightbox.attachmentIndex + 1}`,
                      `Report #${lightbox.reportId} Image ${lightbox.attachmentIndex + 1}`
                    )}
              </span>
              <button
                type="button"
                className="admin-console-outline-btn"
                onClick={closeLightbox}
                aria-label={tx(lang, '미리보기 닫기', 'Close preview')}
              >
                <X size={14} aria-hidden="true" />
                <span>{tx(lang, '닫기', 'Close')}</span>
              </button>
            </div>

            <div style={STYLES.lightboxBody}>
              {lightbox.loading ? (
                <div className="admin-console-loading" style={{ padding: '32px 16px' }}>
                  <div className="hig-spinner" />
                  <span>{tx(lang, '이미지 불러오는 중...', 'Loading image...')}</span>
                </div>
              ) : lightbox.error ? (
                <div className="admin-console-error">{lightbox.error}</div>
              ) : lightbox.objectUrl ? (
                <img
                  src={lightbox.objectUrl}
                  alt={
                    lightbox.attachmentIndex === null
                      ? tx(lang, `피드백 #${lightbox.reportId} 첨부 스크린샷`, `Screenshot attached to report #${lightbox.reportId}`)
                      : tx(
                          lang,
                          `피드백 #${lightbox.reportId} 추가 이미지 ${lightbox.attachmentIndex + 1}`,
                          `Extra image ${lightbox.attachmentIndex + 1} attached to report #${lightbox.reportId}`
                        )
                  }
                  style={STYLES.lightboxImg}
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
