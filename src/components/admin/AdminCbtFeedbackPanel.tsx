import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Inbox,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { apiFetch, getConfiguredApiBaseUrl, getStoredToken } from '../../utils/api.ts';
import {
  buildCbtFeedbackCsv,
  buildCbtFeedbackExportFilename,
  buildCbtFeedbackJson,
  downloadCbtFeedbackFile,
  formatCbtDateCompact,
  getFeedbackExtraAttachmentCount,
  matchesCbtFeedbackFilter,
  type CbtFeedbackExportReport,
  type CbtFeedbackFilterId,
} from '../../utils/cbtFeedbackExport.ts';
import { tx } from '../../utils/i18n.ts';
import { triggerHaptic } from '../../utils/nativeBridge.ts';
import AdminCbtApprovalBlock from './AdminCbtApprovalBlock.tsx';
import { CBT_FEEDBACK_STYLES as STYLES } from './adminCbtFeedbackStyles.ts';

export type CbtFeedbackStatus =
  | 'new'
  | 'needs_founder'
  | 'triaged'
  | 'approved_for_dev'
  | 'in_progress'
  | 'pr_opened'
  | 'deployed'
  | 'resolved'
  | 'dismissed';

export interface CbtFeedbackReport extends CbtFeedbackExportReport {
  readonly screenshotUrl?: string | null;
  readonly attachmentCount?: number;
  readonly attachmentKeys?: readonly string[];
  readonly attachment_keys?: readonly string[];
}

interface CbtFeedbackListResponse {
  readonly ok?: boolean;
  readonly total?: number;
  readonly reports?: readonly CbtFeedbackReport[];
}

interface CbtFeedbackPatchResponse {
  readonly ok?: boolean;
  readonly alreadyApproved?: boolean;
  readonly dispatched?: boolean;
  readonly dispatchReason?: string | null;
  readonly report?: CbtFeedbackReport;
}

export interface AdminCbtFeedbackPanelProps {
  readonly lang?: string;
  readonly refreshKey?: number;
  readonly showToast?: (msg: string) => void;
  readonly onCountChange?: (total: number) => void;
}

interface ScreenshotLightboxState {
  readonly reportId: number;
  readonly attachmentIndex: number | null;
  readonly loading: boolean;
  readonly objectUrl: string | null;
  readonly error: string;
}

function isSafeGithubHref(raw: string | null | undefined): raw is string {
  if (!raw || typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'github.com'
      && !parsed.username && !parsed.password && (!parsed.port || parsed.port === '443')
      && parsed.pathname.toLowerCase().startsWith('/raymandoomoon/ainventory/');
  } catch {
    return false;
  }
}

function hasAttachedScreenshot(report: CbtFeedbackReport): boolean {
  return Boolean(report.hasScreenshot || report.screenshot_key || report.screenshotKey);
}

function getExtraAttachmentCount(report: CbtFeedbackReport): number {
  return getFeedbackExtraAttachmentCount(report);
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
  approved_for_dev: ['승인됨', 'Approved'],
  in_progress: ['안티 개발 중', 'In Progress'],
  pr_opened: ['PR 생성', 'PR Opened'],
  deployed: ['배포 완료', 'Deployed'],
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

export default function AdminCbtFeedbackPanel({
  lang = 'ko',
  refreshKey = 0,
  showToast,
  onCountChange,
}: AdminCbtFeedbackPanelProps) {
  const [reports, setReports] = useState<readonly CbtFeedbackReport[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<CbtFeedbackFilterId>('all');
  const [busyReportId, setBusyReportId] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<ScreenshotLightboxState | null>(null);

  const activeObjectUrlRef = useRef<string | null>(null);
  const screenshotAbortRef = useRef<AbortController | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const closeLightboxBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCountChangeRef = useRef(onCountChange);
  const langRef = useRef(lang);

  useEffect(() => {
    onCountChangeRef.current = onCountChange;
    langRef.current = lang;
  }, [onCountChange, lang]);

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
    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && typeof prev.focus === 'function' && prev.isConnected) {
      prev.focus();
    }
  }, [revokeActiveObjectUrl]);

  useEffect(() => {
    return () => {
      listAbortRef.current?.abort();
      listAbortRef.current = null;
      screenshotAbortRef.current?.abort();
      screenshotAbortRef.current = null;
      revokeActiveObjectUrl();
    };
  }, [revokeActiveObjectUrl]);

  const isLightboxOpen = lightbox !== null;
  useEffect(() => {
    if (!isLightboxOpen) return undefined;
    closeLightboxBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeLightbox();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLightboxOpen, closeLightbox]);

  const fetchReportsPayload = useCallback(async (signal?: AbortSignal) => {
    const res = await apiFetch<CbtFeedbackListResponse>('/admin/cbt-feedback?limit=200', { signal });
    const nextReports = Array.isArray(res?.reports) ? res.reports : [];
    const total = typeof res?.total === 'number' ? res.total : nextReports.length;
    return { nextReports, total };
  }, []);

  const resolveLoadError = useCallback(
    (err: unknown) =>
      err instanceof Error && err.message
        ? err.message
        : tx(langRef.current, 'CBT 피드백 목록을 불러오지 못했습니다.', 'Could not load CBT feedback.'),
    []
  );

  const loadReports = useCallback(async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    setLoading(true);
    setErrorMsg('');
    try {
      const { nextReports, total } = await fetchReportsPayload(controller.signal);
      if (controller.signal.aborted) return;
      setReports(nextReports);
      setTotalCount(total);
      onCountChangeRef.current?.(total);
    } catch (err) {
      if (controller.signal.aborted) return;
      setErrorMsg(resolveLoadError(err));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [fetchReportsPayload, resolveLoadError]);

  useEffect(() => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    fetchReportsPayload(controller.signal)
      .then(({ nextReports, total }) => {
        if (controller.signal.aborted) return;
        setErrorMsg('');
        setReports(nextReports);
        setTotalCount(total);
        onCountChangeRef.current?.(total);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErrorMsg(resolveLoadError(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      if (listAbortRef.current === controller) listAbortRef.current = null;
    };
  }, [fetchReportsPayload, resolveLoadError, refreshKey]);

  const filterCounts = useMemo(
    () => ({
      all: reports.length,
      new: reports.filter((r) => matchesCbtFeedbackFilter(r, 'new')).length,
      needs_founder: reports.filter((r) => matchesCbtFeedbackFilter(r, 'needs_founder')).length,
      agent_auto: reports.filter((r) => matchesCbtFeedbackFilter(r, 'agent_auto')).length,
      pr_opened: reports.filter((r) => matchesCbtFeedbackFilter(r, 'pr_opened')).length,
      resolved: reports.filter((r) => matchesCbtFeedbackFilter(r, 'resolved')).length,
    }),
    [reports]
  );

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((report) => {
      if (!matchesCbtFeedbackFilter(report, statusFilter)) return false;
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

  const handleExportFeedback = (format: 'csv' | 'json') => {
    if (filteredReports.length === 0) return;
    triggerHaptic('selection');
    try {
      const content =
        format === 'csv'
          ? buildCbtFeedbackCsv(filteredReports)
          : buildCbtFeedbackJson(filteredReports, {
              filter: statusFilter,
              searchQuery,
              totalCount: totalCount || reports.length,
            });
      const mime = format === 'csv' ? 'text/csv;charset=utf-8;' : 'application/json;charset=utf-8;';
      downloadCbtFeedbackFile(content, mime, buildCbtFeedbackExportFilename(format));
      const label = format.toUpperCase();
      const count = filteredReports.length;
      const reportWord = count === 1 ? 'report' : 'reports';
      showToast?.(
        tx(
          lang,
          `CBT 피드백 ${count}건을 ${label} 파일로 저장했습니다.`,
          `Saved ${count} CBT feedback ${reportWord} as ${label}.`
        )
      );
    } catch {
      showToast?.(tx(lang, '피드백 파일을 저장하지 못했습니다.', 'Could not save the feedback file.'));
    }
  };

  const handleStatusChange = async (report: CbtFeedbackReport, nextStatus: CbtFeedbackStatus) => {
    if (busyReportId !== null || report.status === nextStatus) return;
    setBusyReportId(report.id);
    triggerHaptic('selection');
    try {
      const res = await apiFetch<CbtFeedbackPatchResponse>(`/admin/cbt-feedback/${report.id}/triage`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      const updated = res?.report || { ...report, status: nextStatus };
      setReports((prev) => prev.map((item) => (item.id === report.id ? updated : item)));
      showToast?.(tx(lang, `피드백 #${report.id} 상태를 '${formatStatusLabel(nextStatus, lang)}'(으)로 변경했습니다.`, `Updated report #${report.id} to ${formatStatusLabel(nextStatus, lang)}.`));
    } catch (err) {
      showToast?.(err instanceof Error && err.message ? err.message : tx(lang, '피드백 상태를 변경하지 못했습니다.', 'Could not update feedback status.'));
    } finally {
      setBusyReportId(null);
    }
  };

  const handleApproveReport = async (
    report: CbtFeedbackReport,
    mode: 'auto_deploy' | 'pr_only',
    decision: 'approve' | 'reject' = 'approve'
  ): Promise<{ readonly approvalStatus?: string } | void> => {
    if (busyReportId !== null) throw new Error('BUSY');
    setBusyReportId(report.id);
    triggerHaptic('selection');
    const shouldForceRetry =
      decision === 'approve' &&
      (report.approval_status === 'approved_pending_token' || report.approval_status === 'failed');
    try {
      const res = await apiFetch<CbtFeedbackPatchResponse>(`/admin/cbt-feedback/${report.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ decision, mode, ...(shouldForceRetry ? { forceRetry: true } : {}) }),
      });
      if (decision === 'reject') {
        if (res?.report) setReports((prev) => prev.map((item) => (item.id === report.id ? res.report! : item)));
        showToast?.(tx(lang, `#${report.id} 항목을 보류 처리했습니다.`, `Marked #${report.id} as held.`));
        return;
      }
      if (res?.alreadyApproved) {
        if (res.report) setReports((prev) => prev.map((item) => (item.id === report.id ? res.report! : item)));
        showToast?.(tx(lang, `#${report.id} 항목은 이미 승인되어 처리 중입니다.`, `#${report.id} is already approved and running.`));
        return { approvalStatus: res.report?.approval_status || 'approved' };
      }
      if (res?.report?.approval_status === 'failed') {
        setReports((prev) => prev.map((item) => (item.id === report.id ? res.report! : item)));
        showToast?.(tx(lang, `#${report.id} 자동 호출에 실패했습니다. 다시 시도해 주세요.`, `Dispatch failed for #${report.id}. Please retry.`));
        throw new Error('DISPATCH_FAILED');
      }
      if (!res?.dispatched) {
        const pendingReport = { ...(res?.report || report), approval_status: 'approved_pending_token' };
        setReports((prev) => prev.map((item) => (item.id === report.id ? pendingReport : item)));
        showToast?.(tx(lang, `#${report.id} 승인을 저장했습니다 (자동 호출 토큰 설정 필요).`, `Saved approval for #${report.id} (dispatch token needed).`));
        return { approvalStatus: 'approved_pending_token' };
      }
      if (res.report) setReports((prev) => prev.map((item) => (item.id === report.id ? res.report! : item)));
      showToast?.(tx(lang, `#${report.id} 승인 완료 — 안티그라비티 개발·배포를 시작했습니다.`, `Approved #${report.id} — Antigravity pipeline started.`));
    } catch (err) {
      if (!(err instanceof Error && err.message === 'DISPATCH_FAILED')) {
        showToast?.(err instanceof Error && err.message ? err.message : tx(lang, '처리에 실패했습니다.', 'Could not update approval.'));
      }
      throw err;
    } finally {
      setBusyReportId(null);
    }
  };

  const handleOpenScreenshot = async (report: CbtFeedbackReport, attachmentIndex: number | null = null) => {
    if (attachmentIndex === null && !hasAttachedScreenshot(report)) return;
    if (attachmentIndex !== null && (attachmentIndex < 0 || attachmentIndex >= getExtraAttachmentCount(report))) return;
    triggerHaptic('selection');
    if (!lightbox && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
    screenshotAbortRef.current?.abort();
    revokeActiveObjectUrl();
    const controller = new AbortController();
    screenshotAbortRef.current = controller;
    setLightbox({ reportId: report.id, attachmentIndex, loading: true, objectUrl: null, error: '' });
    try {
      const token = getStoredToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const baseUrl = `${getConfiguredApiBaseUrl()}/admin/cbt-feedback/${report.id}/screenshot`;
      const targetUrl = attachmentIndex === null ? baseUrl : `${baseUrl}?att=${attachmentIndex}`;
      const response = await fetch(targetUrl, { method: 'GET', credentials: 'same-origin', headers, signal: controller.signal });
      if (!response.ok) {
        throw new Error(tx(lang, `이미지를 불러오지 못했습니다. (${response.status})`, `Could not load image (${response.status}).`));
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(blob);
      activeObjectUrlRef.current = objectUrl;
      setLightbox({ reportId: report.id, attachmentIndex, loading: false, objectUrl, error: '' });
    } catch (err) {
      if (controller.signal.aborted) return;
      setLightbox({
        reportId: report.id,
        attachmentIndex,
        loading: false,
        objectUrl: null,
        error: err instanceof Error && err.message ? err.message : tx(lang, '이미지를 불러오지 못했습니다.', 'Could not load image.'),
      });
    }
  };

  const statusOptions: ReadonlyArray<{ value: CbtFeedbackStatus; label: string }> = [
    { value: 'new', label: tx(lang, '신규', 'New') },
    { value: 'needs_founder', label: tx(lang, '대표님 확인', 'Founder Review') },
    { value: 'triaged', label: tx(lang, '안티 처리', 'Auto Triage') },
    { value: 'approved_for_dev', label: tx(lang, '승인됨', 'Approved') },
    { value: 'in_progress', label: tx(lang, '안티 개발 중', 'In Progress') },
    { value: 'pr_opened', label: tx(lang, 'PR 생성', 'PR Opened') },
    { value: 'deployed', label: tx(lang, '배포 완료', 'Deployed') },
    { value: 'resolved', label: tx(lang, '해결됨', 'Resolved') },
    { value: 'dismissed', label: tx(lang, '보류', 'Dismissed') },
  ];

  const filterPills: ReadonlyArray<{ id: CbtFeedbackFilterId; label: string }> = [
    { id: 'all', label: tx(lang, `전체 (${filterCounts.all})`, `All (${filterCounts.all})`) },
    { id: 'new', label: tx(lang, `신규 (${filterCounts.new})`, `New (${filterCounts.new})`) },
    { id: 'needs_founder', label: tx(lang, `대표님 확인 (${filterCounts.needs_founder})`, `Founder Review (${filterCounts.needs_founder})`) },
    { id: 'agent_auto', label: tx(lang, `안티 처리 (${filterCounts.agent_auto})`, `Auto Triage (${filterCounts.agent_auto})`) },
    { id: 'pr_opened', label: tx(lang, `PR 생성 (${filterCounts.pr_opened})`, `PR Opened (${filterCounts.pr_opened})`) },
    { id: 'resolved', label: tx(lang, `해결됨 (${filterCounts.resolved})`, `Resolved (${filterCounts.resolved})`) },
  ];

  const visibleCount = filteredReports.length;
  const visibleReportWord = visibleCount === 1 ? 'report' : 'reports';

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

        <div className="admin-console-nl-head-actions">
          <button
            type="button"
            className="admin-console-outline-btn admin-console-nl-export-btn"
            data-cbt-feedback-export-csv="true"
            disabled={loading || visibleCount === 0}
            aria-label={tx(lang, `CSV 내보내기, 현재 표시된 CBT 피드백 ${visibleCount}건`, `Export CSV, ${visibleCount} visible CBT feedback ${visibleReportWord}`)}
            onClick={() => handleExportFeedback('csv')}
          >
            <Download size={14} aria-hidden="true" />
            <span>{tx(lang, `CSV 내보내기 (${visibleCount})`, `Export CSV (${visibleCount})`)}</span>
          </button>
          <button
            type="button"
            className="admin-console-outline-btn admin-console-nl-export-btn"
            data-cbt-feedback-export-json="true"
            disabled={loading || visibleCount === 0}
            aria-label={tx(lang, `JSON 내보내기, 현재 표시된 CBT 피드백 ${visibleCount}건`, `Export JSON, ${visibleCount} visible CBT feedback ${visibleReportWord}`)}
            onClick={() => handleExportFeedback('json')}
          >
            <Download size={14} aria-hidden="true" />
            <span>{tx(lang, `JSON 내보내기 (${visibleCount})`, `Export JSON (${visibleCount})`)}</span>
          </button>
          <button
            type="button"
            className="admin-console-outline-btn admin-console-nl-export-btn"
            disabled={loading}
            onClick={() => { triggerHaptic('selection'); void loadReports(); }}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{tx(lang, '새로고침', 'Refresh')}</span>
          </button>
        </div>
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

      {errorMsg && <div className="admin-console-error" role="alert">{errorMsg}</div>}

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
                    disabled={busyReportId !== null}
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
                  <span className="admin-console-nl-date">{formatCbtDateCompact(report.created_at)}</span>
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

                <AdminCbtApprovalBlock
                  report={report}
                  lang={lang}
                  busy={busyReportId !== null}
                  onApprove={(target, mode) => handleApproveReport(target, mode, 'approve')}
                  onReject={(target) => handleApproveReport(target, 'auto_deploy', 'reject')}
                />

                {(hasShot || extraAttachmentCount > 0 || issueHref || prHref) && (
                  <div style={STYLES.footerRow}>
                    {hasShot && (
                      <button type="button" data-cbt-screenshot-btn={report.id} onClick={() => void handleOpenScreenshot(report, null)} className="admin-console-outline-btn" style={STYLES.actionBtn}>
                        <ImageIcon size={13} aria-hidden="true" />
                        <span>{tx(lang, '스크린샷 보기', 'View Screenshot')}</span>
                      </button>
                    )}
                    {Array.from({ length: extraAttachmentCount }, (_, idx) => (
                      <button key={`${report.id}-att-${idx}`} type="button" data-cbt-attachment-btn={`${report.id}-${idx}`} onClick={() => void handleOpenScreenshot(report, idx)} className="admin-console-outline-btn" style={STYLES.actionBtnTabular}>
                        <ImageIcon size={13} aria-hidden="true" />
                        <span>{tx(lang, `추가 이미지 ${idx + 1}`, `Image ${idx + 1}`)}</span>
                      </button>
                    ))}
                    {issueHref && (
                      <a href={issueHref} target="_blank" rel="noopener noreferrer" className="admin-console-outline-btn" style={STYLES.linkBtn}>
                        <ExternalLink size={13} aria-hidden="true" />
                        <span>{tx(lang, 'GitHub 이슈', 'GitHub Issue')}</span>
                      </a>
                    )}
                    {prHref && (
                      <a href={prHref} target="_blank" rel="noopener noreferrer" className="admin-console-outline-btn" style={STYLES.linkBtn}>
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
          onClick={(e) => { if (e.target === e.currentTarget) closeLightbox(); }}
        >
          <div style={STYLES.lightboxCard}>
            <div style={STYLES.lightboxHead}>
              <span style={{ fontSize: '0.88rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {lightbox.attachmentIndex === null
                  ? tx(lang, `피드백 #${lightbox.reportId} 첨부 스크린샷`, `Report #${lightbox.reportId} Screenshot`)
                  : tx(lang, `피드백 #${lightbox.reportId} 추가 이미지 ${lightbox.attachmentIndex + 1}`, `Report #${lightbox.reportId} Image ${lightbox.attachmentIndex + 1}`)}
              </span>
              <button
                ref={closeLightboxBtnRef}
                type="button"
                className="admin-console-outline-btn"
                style={STYLES.actionBtn}
                onClick={closeLightbox}
                aria-label={tx(lang, '닫기, 미리보기 닫기', 'Close, close preview')}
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
                <div className="admin-console-error" role="alert">{lightbox.error}</div>
              ) : lightbox.objectUrl ? (
                <img
                  src={lightbox.objectUrl}
                  alt={lightbox.attachmentIndex === null ? tx(lang, `피드백 #${lightbox.reportId} 첨부 스크린샷`, `Report #${lightbox.reportId} screenshot`) : tx(lang, `피드백 #${lightbox.reportId} 추가 이미지 ${lightbox.attachmentIndex + 1}`, `Report #${lightbox.reportId} image ${lightbox.attachmentIndex + 1}`)}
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
