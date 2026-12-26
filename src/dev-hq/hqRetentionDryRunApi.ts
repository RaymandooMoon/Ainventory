export interface HqRetentionCategory {
  bucket: string;
  table: string;
  cutoff: string;
  rows: number;
  rules: number;
}

export interface HqRetentionDryRun {
  dryRun: true;
  generatedAt: string;
  workspaces: number;
  totalRows: number;
  buckets: {
    auditRows: number;
    usageRows: number;
    approvalRows: number;
    systemAuditRows: number;
    workLogRows: number;
    sessionRows: number;
  };
  categories: HqRetentionCategory[];
}

const BUCKET_LABELS: Record<string, { ko: string; en: string }> = {
  auditRows: { ko: '감사 기록', en: 'Audit log' },
  usageRows: { ko: '사용량(일별)', en: 'Daily usage' },
  approvalRows: { ko: '승인 요청', en: 'Approvals' },
  systemAuditRows: { ko: '시스템 감사 기록', en: 'System audit' },
  workLogRows: { ko: '지난 일 기록', en: 'Work log' },
  sessionRows: { ko: '만료된 세션', en: 'Expired sessions' },
};

export function hqRetentionBucketLabel(bucket: string, isKo: boolean): string {
  const entry = BUCKET_LABELS[bucket];
  if (!entry) return bucket;
  return isKo ? entry.ko : entry.en;
}

export async function fetchHqRetentionDryRun(
  chairmanToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; data: HqRetentionDryRun } | { ok: false; status: number }> {
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    const token = chairmanToken.trim();
    if (token) {
      headers['X-Chairman-Token'] = token;
    }
    const res = await fetchImpl('/api/dev-hq/hq-retention/dry-run', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers,
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const json = (await res.json()) as Partial<HqRetentionDryRun> & { ok?: boolean };
    if (!json || json.ok !== true || json.dryRun !== true || !Array.isArray(json.categories)) {
      return { ok: false, status: res.status };
    }
    return {
      ok: true,
      data: {
        dryRun: true,
        generatedAt: String(json.generatedAt || ''),
        workspaces: Number(json.workspaces || 0),
        totalRows: Number(json.totalRows || 0),
        buckets: {
          auditRows: Number(json.buckets?.auditRows || 0),
          usageRows: Number(json.buckets?.usageRows || 0),
          approvalRows: Number(json.buckets?.approvalRows || 0),
          systemAuditRows: Number(json.buckets?.systemAuditRows || 0),
          workLogRows: Number(json.buckets?.workLogRows || 0),
          sessionRows: Number(json.buckets?.sessionRows || 0),
        },
        categories: json.categories,
      },
    };
  } catch {
    return { ok: false, status: 0 };
  }
}
