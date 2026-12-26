import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { buildExecutiveProjectFocus, createRealProjectTelemetryService } from '../../server/realProjectTelemetryService.js';
import {
  monitorTab,
  previewRequest,
  finishPreview,
  projectStatus,
  projectMetrics,
  missionP0Label,
  projectReadForTenant,
  parseProjectSnapshotResponse,
  settleProjectRead,
} from '../../src/dev-hq/exec-slice/liveProjectMonitor.ts';


it('HQ-015 sends viewer access only in preview headers for files and the checklist', () => {
  const access = randomUUID();
  for (const path of ['src/a.ts', 'docs/PRODUCTION_SECRETS_CHECKLIST.json']) {
    const [url, options] = previewRequest('tenant', path, access);
    assert.equal(new URL(url, 'https://example.invalid').searchParams.get('path'), path);
    assert.equal(url.includes(access), false);
    assert.equal(new Headers(options.headers).get('x-office-read-token'), access);
  }
  assert.equal(new Headers(previewRequest('tenant', 'README.md', '')[1].headers).has('x-office-read-token'), false);
});

it('HQ-016 falls back only when the selected tab disappears', () => {
  assert.equal(monitorTab('board', true), 'board');
  assert.equal(monitorTab('board', false), 'movements');
  assert.equal(monitorTab('project', false), 'project');
});

it('HQ-021 ignores closed, superseded and same-path stale preview results', () => {
  const request = { loading: true, path: 'README.md', content: null };
  const next = { ...request, path: 'src/a.ts' };
  const reopened = { ...request };
  const result = { ...request, loading: false, content: 'first' };
  assert.equal(finishPreview(null, request, result), null);
  assert.equal(finishPreview(next, request, result), next);
  assert.equal(finishPreview(reopened, request, { ...result, error: 'failed' }), reopened);
  assert.equal(finishPreview(request, request, result), result);
});

it('HQ-023 offers retry after a failed first read and shows loading during retry', () => {
  for (const locale of ['ko', 'en'] as const) {
    const failed = projectStatus(false, false, locale);
    assert.equal(failed.button, locale === 'ko' ? '다시 시도' : 'Retry');
    assert.match(failed.message, /불러오지 못했어요|Could not load/);
    assert.match(projectStatus(false, true, locale).message, /불러오는 중|Loading/);
    assert.notEqual(projectStatus(true, false, locale).button, failed.button);
  }
});

it('HQ-017 hides unavailable readings but preserves measured zero and full registration', () => {
  const secrets = { available: false, readinessPct: 100, pendingP0Count: 0, registered: 0, total: 0 };
  const cbt = { available: false, openCount: 0 };
  for (const locale of ['ko', 'en'] as const) {
    const unread = projectMetrics(secrets, cbt, locale);
    assert.equal(unread.readiness, '–');
    assert.match(unread.feedback, /–/);
    for (const label of [unread.feedback, unread.detail, unread.emptyChecklist]) {
      assert.match(label, /읽지 못했어요|Could not read/);
      assert.doesNotMatch(label, /0|등록|registered/);
    }
    const read = projectMetrics({ ...secrets, available: true }, { ...cbt, available: true }, locale);
    assert.equal(read.readiness, '100%');
    assert.match(read.feedback, /0/);
    assert.match(read.emptyChecklist, /등록|registered/);
  }
});

it('HQ-022 counts all open reports while keeping recent reports bounded', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE cbt_feedback_reports (id INTEGER PRIMARY KEY, category, severity, message, route, status, created_at)');
    const service = createRealProjectTelemetryService({ db, workspaceRoot: 'tests/unit' });
    assert.equal((await service.collectSnapshot()).cbt.openCount, 0);
    const insert = db.prepare('INSERT INTO cbt_feedback_reports (status, created_at) VALUES (?, ?)');
    ['new', 'triaged', 'needs_founder', 'new', 'new', 'new', 'new', 'closed'].forEach((s, i) => insert.run(s, i));
    db.exec("UPDATE cbt_feedback_reports SET severity = 'p0_crash' WHERE created_at IN (0, 7)");
    db.exec("UPDATE cbt_feedback_reports SET severity = 'p0_crash' WHERE created_at = 6");
    const { cbt } = await service.collectSnapshot({ forceRefresh: true });
    assert.equal(cbt.openCount, 7);
    assert.equal(cbt.p0Count, 2);
    assert.equal(cbt.recentOpen.length, 4);
  } finally {
    db.close();
  }
});

it('HQ-017 shows a dash for unread P0 counts in the mission strip', () => {
  const secrets = { available: false, pendingP0Count: 0 };
  for (const locale of ['ko', 'en'] as const) {
    assert.equal(missionP0Label(secrets, locale), 'P0 –');
    assert.equal(missionP0Label({ ...secrets, available: true }, locale), locale === 'ko' ? 'P0 0건' : 'P0 0');
  }
});

it('HQ-017 keeps absent and unavailable readings out of executive claims and priorities', () => {
  for (const snapshot of [{}, {
    secrets: { available: false, readinessPct: 100, pendingP0Count: 2 },
    cbt: { available: false, openCount: 3 },
  }]) {
    const focus = buildExecutiveProjectFocus({ snapshot });
    assert.match(focus['exec-ceo'].briefKo, /출시 준비율 – .*P0 미등록 –.*CBT 오픈 –/);
    assert.doesNotMatch(focus['exec-ceo'].briefKo, /전부 등록됨/);
    assert.match(focus['exec-aro'].briefKo, /P0 시크릿 –.*CBT –/);
    assert.match(focus['exec-cto'].briefKo, /GCP 대기/);
    assert.equal(focus['exec-ceo'].focusArea, 'infra');
    assert.equal(focus['exec-aro'].focusArea, 'stitch');
  }
});

it('HQ-017 uses full checklist totals and preserves measured zeroes and GCP metrics', () => {
  const cbt = { available: true, openCount: 0 };
  const secrets = { available: true, readinessPct: 0, pendingP0Count: 11,
    pendingP0Items: Array.from({ length: 8 }, (_, i) => ({ key: String(i) })) };
  const focus = buildExecutiveProjectFocus({ snapshot: { secrets, cbt }, integrations: { gcp: { metric: 'OK' } } });
  assert.match(focus['exec-ceo'].briefKo, /출시 준비율 0% \(P0 미등록 11건: 0, 1, 2\).*CBT 오픈 0건/);
  assert.match(focus['exec-aro'].briefKo, /P0 시크릿 11건.*CBT 0건/);
  assert.match(focus['exec-cto'].briefKo, /GCP OK/);
  const complete = buildExecutiveProjectFocus({ snapshot: {
    secrets: { available: true, readinessPct: 100, pendingP0Count: 0, pendingP0Items: [] },
  } });
  assert.match(complete['exec-ceo'].briefKo, /출시 준비율 100% \(P0 미등록 0건: 전부 등록됨\).*CBT 오픈 –/);
});

it('HQ-023 waits for the current tenant’s first request before showing retry', () => {
  const failed = { tenantId: 'previous', snapshot: null, refreshing: false };
  for (const prior of [null, failed]) {
    const read = projectReadForTenant(prior, 'current');
    assert.equal(read.snapshot, null);
    assert.match(projectStatus(false, read.refreshing, 'en').message, /Loading/);
  }
  assert.equal(projectReadForTenant(failed, 'previous').refreshing, false);
});

it('rejects mismatched or failed project snapshots and clears stale data to null', () => {
  const sample = { collectedAtIso: '2026-12-26T00:00:00Z' } as Parameters<typeof settleProjectRead>[1];
  assert.equal(parseProjectSnapshotResponse('tenant-b', { ok: true, tenantId: 'tenant-a', snapshot: sample! }).matched, false);
  assert.equal(parseProjectSnapshotResponse('tenant-b', { ok: true, snapshot: sample! }).matched, false);
  assert.equal(parseProjectSnapshotResponse('tenant-b', { ok: false, tenantId: 'tenant-b', snapshot: sample! }).matched, false);
  const ok = parseProjectSnapshotResponse('tenant-b', { ok: true, tenantId: 'TENANT-B', snapshot: sample!, activityLog: [] });
  assert.equal(ok.matched, true);
  if (ok.matched) {
    assert.equal(ok.snapshot, sample);
    assert.deepEqual(ok.activityLog, []);
  }
  const cleared = settleProjectRead('tenant-b', null);
  assert.deepEqual(cleared, { tenantId: 'tenant-b', snapshot: null, refreshing: false });
  assert.equal(projectStatus(Boolean(cleared.snapshot), cleared.refreshing, 'ko').button, '다시 시도');
});
