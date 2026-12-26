import type { DevHqLocale } from '../devHqTypes.ts';
import type { ExecutiveActivityRecord, FilePreviewState, RealProjectSnapshotDto } from './LiveProjectMonitorDrawer.tsx';
import { officeReadHeaders, readOfficeReadToken } from './officeReadToken.ts';

export type MonitorTab = 'board' | 'movements' | 'project';

export function monitorTab(selected: MonitorTab, hasBoard: boolean): MonitorTab {
  return selected === 'board' && !hasBoard ? 'movements' : selected;
}

export function previewRequest(tenantId: string, path: string, access = readOfficeReadToken()): [string, RequestInit] {
  return [
    `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/project/file?path=${encodeURIComponent(path)}`,
    { cache: 'no-store', headers: officeReadHeaders(access) },
  ];
}

export function finishPreview(current: FilePreviewState | null, request: FilePreviewState, result: FilePreviewState) {
  // A new loading object marks each click, even when reopening the same path.
  return current === request ? result : current;
}

export interface ProjectRead {
  tenantId: string;
  snapshot: RealProjectSnapshotDto | null;
  refreshing: boolean;
}

export interface ProjectSnapshotPayload {
  ok?: boolean;
  tenantId?: string;
  snapshot?: RealProjectSnapshotDto;
  activityLog?: ExecutiveActivityRecord[];
}

export function parseProjectSnapshotResponse(
  requestedTenantId: string,
  data: ProjectSnapshotPayload | null | undefined,
):
  | { matched: true; snapshot: RealProjectSnapshotDto | null; activityLog: ExecutiveActivityRecord[] | null }
  | { matched: false } {
  const expected = requestedTenantId.trim().toLowerCase();
  const received = typeof data?.tenantId === 'string' ? data.tenantId.trim().toLowerCase() : '';
  if (!data?.ok || !received || received !== expected) return { matched: false };
  return {
    matched: true,
    snapshot: data.snapshot ?? null,
    activityLog: Array.isArray(data.activityLog) ? data.activityLog : null,
  };
}

export function settleProjectRead(tenantId: string, snapshot: RealProjectSnapshotDto | null): ProjectRead {
  return { tenantId, snapshot, refreshing: false };
}

export function projectReadForTenant(read: ProjectRead | null, tenantId: string): ProjectRead {
  return read?.tenantId === tenantId ? read : { tenantId, snapshot: null, refreshing: true };
}

export function missionP0Label(
  secrets: Pick<RealProjectSnapshotDto['secrets'], 'available' | 'pendingP0Count'>,
  locale: DevHqLocale,
) {
  return secrets.available ? `P0 ${secrets.pendingP0Count}${locale === 'en' ? '' : '건'}` : 'P0 –';
}

export function projectStatus(hasSnapshot: boolean, refreshing: boolean, locale: DevHqLocale) {
  const en = locale === 'en';
  if (!hasSnapshot && !refreshing) {
    return {
      message: en ? 'Could not load project status.' : '프로젝트 현황을 불러오지 못했어요.',
      button: en ? 'Retry' : '다시 시도',
    };
  }
  return {
    message: en ? 'Loading project status…' : '프로젝트 현황을 불러오는 중이에요.',
    button: refreshing ? (en ? 'Refreshing…' : '새로고침 중…') : (en ? 'Refresh' : '새로고침'),
  };
}

export function projectMetrics(
  secrets: Pick<RealProjectSnapshotDto['secrets'], 'available' | 'readinessPct' | 'pendingP0Count' | 'registered' | 'total'>,
  cbt: Pick<RealProjectSnapshotDto['cbt'], 'available' | 'openCount'>,
  locale: DevHqLocale,
) {
  const en = locale === 'en';
  const unread = en ? 'Could not read the checklist.' : '체크리스트를 읽지 못했어요.';
  return {
    readiness: secrets.available ? `${secrets.readinessPct}%` : '–',
    detail: !secrets.available ? unread : en
      ? `Missing P0 entries ${secrets.pendingP0Count} · Registered ${secrets.registered}/${secrets.total}`
      : `P0 미등록 ${secrets.pendingP0Count}건 · 전체 ${secrets.registered}/${secrets.total}`,
    emptyChecklist: !secrets.available ? unread : en
      ? 'All P0 secrets are registered.' : '모든 P0 운영 시크릿이 등록되어 있습니다.',
    feedback: cbt.available
      ? (en ? `Open reports ${cbt.openCount}` : `CBT 오픈 ${cbt.openCount}건`)
      : (en ? 'Open reports – · Could not read feedback.' : 'CBT 오픈 – · 피드백을 읽지 못했어요.'),
  };
}
