/**
 * src/utils/cbtFeedbackExport.ts
 * ---------------------------------------------------------------------------
 * Pure serializers and summary helpers for Admin CBT Feedback Inbox exports.
 * - CSV: RFC 4180 + UTF-8 BOM + spreadsheet formula-injection sanitization.
 * - JSON: structured summary + sanitized report payload (never emits signed
 *   HMAC screenshot/attachment URLs or tokens).
 */

import { sanitizeCsvCell } from './newsletterCsv.ts';

export interface CbtFeedbackImprovementPlan {
  readonly rootCauseKo?: string;
  readonly proposedFixKo?: string;
  readonly implementationSteps?: readonly string[];
  readonly targetFiles?: readonly string[];
  readonly deployImpactKo?: string;
  readonly riskLevel?: 'low' | 'medium' | 'high' | string;
}

export interface CbtFeedbackExportReport {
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
  readonly triage_plan?: CbtFeedbackImprovementPlan | null;
  readonly triagePlan?: CbtFeedbackImprovementPlan | null;
  readonly approval_status?: string | null;
  readonly approval_mode?: string | null;
  readonly workflow_run_url?: string | null;
  readonly deploy_commit_sha?: string | null;
  readonly github_issue_url?: string | null;
  readonly github_pr_url?: string | null;
  readonly notified_immediately?: boolean;
  readonly created_at?: string | null;
  readonly updated_at?: string | null;
}

export interface CbtFeedbackExportSummary {
  readonly total: number;
  readonly byCategory: Readonly<Record<'bug' | 'improvement' | 'crash' | 'other', number>>;
  readonly bySeverity: Readonly<Record<'p0_crash' | 'high' | 'normal', number>>;
  readonly byStatus: Readonly<Record<string, number>>;
  readonly byBucket: Readonly<Record<string, number>>;
}

export interface CbtFeedbackJsonExportOptions {
  readonly filter?: string;
  readonly searchQuery?: string;
  readonly totalCount?: number;
  readonly exportedAt?: string;
}

const MAX_EXTRA_ATTACHMENTS = 3;

export function hasFeedbackScreenshot(report: CbtFeedbackExportReport): boolean {
  return Boolean(report.hasScreenshot || report.screenshot_key || report.screenshotKey);
}

export function getFeedbackExtraAttachmentCount(report: CbtFeedbackExportReport): number {
  if (typeof report.attachmentCount === 'number' && Number.isFinite(report.attachmentCount)) {
    return Math.max(0, Math.min(MAX_EXTRA_ATTACHMENTS, Math.floor(report.attachmentCount)));
  }
  if (Array.isArray(report.attachmentKeys)) {
    return Math.min(MAX_EXTRA_ATTACHMENTS, report.attachmentKeys.length);
  }
  if (Array.isArray(report.attachment_keys)) {
    return Math.min(MAX_EXTRA_ATTACHMENTS, report.attachment_keys.length);
  }
  return 0;
}

export function summarizeCbtFeedbackReports(
  reports: readonly CbtFeedbackExportReport[]
): CbtFeedbackExportSummary {
  const byCategory: Record<'bug' | 'improvement' | 'crash' | 'other', number> = {
    bug: 0,
    improvement: 0,
    crash: 0,
    other: 0,
  };
  const bySeverity: Record<'p0_crash' | 'high' | 'normal', number> = {
    p0_crash: 0,
    high: 0,
    normal: 0,
  };
  const byStatus: Record<string, number> = {};
  const byBucket: Record<string, number> = {};

  for (const report of reports) {
    const cat = String(report.category || 'other').toLowerCase();
    if (cat === 'bug' || cat === 'improvement' || cat === 'crash' || cat === 'other') {
      byCategory[cat] += 1;
    } else {
      byCategory.other += 1;
    }

    const sev = String(report.severity || 'normal').toLowerCase();
    if (sev === 'p0_crash' || sev === 'high' || sev === 'normal') {
      bySeverity[sev] += 1;
    } else {
      bySeverity.normal += 1;
    }

    const status = String(report.status || 'new').toLowerCase();
    byStatus[status] = (byStatus[status] || 0) + 1;

    const bucket = String(report.triage_bucket || '').toLowerCase();
    if (bucket) {
      byBucket[bucket] = (byBucket[bucket] || 0) + 1;
    }
  }

  return {
    total: reports.length,
    byCategory,
    bySeverity,
    byStatus,
    byBucket,
  };
}

const CSV_HEADER = [
  'id',
  'category',
  'severity',
  'status',
  'triage_bucket',
  'user_display_name',
  'user_email',
  'route',
  'viewport',
  'device_info',
  'app_version',
  'message',
  'triage_summary',
  'triage_recommendation',
  'has_screenshot',
  'extra_attachment_count',
  'github_issue_url',
  'github_pr_url',
  'created_at',
  'updated_at',
] as const;

export function buildCbtFeedbackCsv(reports: readonly CbtFeedbackExportReport[]): string {
  const lines: string[] = [CSV_HEADER.join(',')];
  for (const report of reports) {
    const cells = [
      report.id,
      report.category || 'other',
      report.severity || 'normal',
      report.status || 'new',
      report.triage_bucket || '',
      report.user_display_name || '',
      report.user_email || '',
      report.route || '',
      report.viewport || '',
      report.device_info || '',
      report.app_version || '',
      report.message || '',
      report.triage_summary || '',
      report.triage_recommendation || '',
      hasFeedbackScreenshot(report) ? 'yes' : 'no',
      getFeedbackExtraAttachmentCount(report),
      report.github_issue_url || '',
      report.github_pr_url || '',
      report.created_at || '',
      report.updated_at || '',
    ];
    lines.push(cells.map(sanitizeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildCbtFeedbackJson(
  reports: readonly CbtFeedbackExportReport[],
  options: CbtFeedbackJsonExportOptions = {}
): string {
  const exportedAt = options.exportedAt || new Date().toISOString();
  const summary = summarizeCbtFeedbackReports(reports);
  const sanitizedReports = reports.map((report) => ({
    id: report.id,
    category: report.category || 'other',
    severity: report.severity || 'normal',
    status: report.status || 'new',
    triageBucket: report.triage_bucket || null,
    userDisplayName: report.user_display_name || null,
    userEmail: report.user_email || null,
    route: report.route || null,
    viewport: report.viewport || null,
    deviceInfo: report.device_info || null,
    appVersion: report.app_version || null,
    message: report.message || '',
    triageSummary: report.triage_summary || null,
    triageRecommendation: report.triage_recommendation || null,
    hasScreenshot: hasFeedbackScreenshot(report),
    extraAttachmentCount: getFeedbackExtraAttachmentCount(report),
    githubIssueUrl: report.github_issue_url || null,
    githubPrUrl: report.github_pr_url || null,
    createdAt: report.created_at || null,
    updatedAt: report.updated_at || null,
  }));

  return `${JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt,
      filter: options.filter || 'all',
      searchQuery: options.searchQuery || '',
      totalAvailable:
        typeof options.totalCount === 'number' && Number.isFinite(options.totalCount)
          ? options.totalCount
          : reports.length,
      exportedCount: sanitizedReports.length,
      summary,
      reports: sanitizedReports,
    },
    null,
    2
  )}\n`;
}

export function buildCbtFeedbackExportFilename(ext: 'csv' | 'json', now: Date = new Date()): string {
  const safeDate = Number.isNaN(now.getTime()) ? new Date() : now;
  const dateStamp = safeDate.toISOString().slice(0, 10);
  return `ainvtry-cbt-feedback-${dateStamp}.${ext}`;
}

export type CbtFeedbackFilterId =
  | 'all'
  | 'new'
  | 'needs_founder'
  | 'agent_auto'
  | 'pr_opened'
  | 'resolved';

export function formatCbtDateCompact(raw: string | null | undefined): string {
  if (!raw) return '—';
  const parsed = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  if (Number.isNaN(parsed.getTime())) return String(raw).slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

export function matchesCbtFeedbackFilter(
  report: Pick<CbtFeedbackExportReport, 'status' | 'triage_bucket'>,
  filter: CbtFeedbackFilterId
): boolean {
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

export function downloadCbtFeedbackFile(content: string, mimeType: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  try {
    document.body.appendChild(link);
    link.click();
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  } finally {
    link.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
