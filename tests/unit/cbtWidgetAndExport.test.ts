import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  buildCbtFeedbackCsv, buildCbtFeedbackJson, summarizeCbtFeedbackReports,
} from '../../src/utils/cbtFeedbackExport.ts';
import {
  BASE_CLOUD_RUN_SECRETS, extractMountedSecretBindings, resolveCloudRunSecretBindings,
} from '../../scripts/resolve-cloud-run-secrets.mjs';
import {
  DEFAULT_CLOUD_POS_RATIO, MAX_DIAGNOSTICS_ENTRIES, MAX_EXTRA_FEEDBACK_ATTACHMENTS,
  captureInstantViewportSnapshot, clampCloudPosition, clearDiagnosticsForTests,
  compressImageFileToDataUrl, getRecentDiagnostics, installDiagnosticsCollector,
  isDragExceeded, recordDiagnosticEntry, resolveCloudPositionFromRatio,
  scrubSecretText, shouldIncludeNodeInCapture, toCloudPositionRatio,
} from '../../src/utils/screenCaptureService.ts';
import {
  LIVE_CLOUD_RUN_SERVICE, SAMPLE_EXPORT_REPORTS, readText, withGlobals,
} from '../helpers/cbtFixtures.ts';

describe('CBT feedback export, Cloud Run secrets & floating cloud widget', () => {
  beforeEach(() => clearDiagnosticsForTests());

  it('builds UTF-8 BOM RFC-4180 CSV with formula-injection protection and no signed URL leaks', () => {
    const csv = buildCbtFeedbackCsv(SAMPLE_EXPORT_REPORTS);
    assert.ok(csv.startsWith('\uFEFFid,category,severity,status,triage_bucket,') && csv.endsWith('\r\n'));
    assert.ok(csv.includes('"\'=cmd|') && csv.includes("'+Admin") && csv.includes('""저장""'));
    assert.ok(csv.includes(',yes,2,') && csv.includes(',no,0,') && csv.includes(',/app?tab=studio,') && !csv.includes('SECRET_SIG'));
    const rawJson = buildCbtFeedbackJson(SAMPLE_EXPORT_REPORTS, { filter: 'all', totalCount: 2, exportedAt: '2026-12-02T13:00:00.000Z' });
    const parsed = JSON.parse(rawJson) as {
      schemaVersion: number;
      exportedAt: string;
      exportedCount: number;
      reports: Array<{ hasScreenshot: boolean; extraAttachmentCount: number; screenshotUrl?: string }>;
    };
    assert.equal(rawJson.includes('SECRET_SIG'), false);
    assert.deepEqual(
      [parsed.schemaVersion, parsed.exportedAt, parsed.exportedCount, parsed.reports[0].hasScreenshot, parsed.reports[0].extraAttachmentCount, parsed.reports[0].screenshotUrl],
      [1, '2026-12-02T13:00:00.000Z', 2, true, 2, undefined],
    );

    const hardenedCsv = buildCbtFeedbackCsv([
      {
        id: 103,
        category: 'other',
        status: 'new',
        user_display_name: '\u0000=1+1',
        route: '\u200b=SUM(A1)',
        message: '\t=HYPERLINK("https://evil.example")',
      },
    ]);
    assert.ok(hardenedCsv.includes("'\u0000=1+1"), 'C0 control prefix before = must be neutralized');
    assert.ok(hardenedCsv.includes("'\u200b=SUM(A1)"), 'Zero-width prefix before = must be neutralized');
    assert.ok(hardenedCsv.includes('"\'\t=HYPERLINK('), 'Tab-prefixed formula cell must be both neutralized and quoted');
  });

  it('summarizes report categories and buckets unknown categories into other', () => {
    const summary = summarizeCbtFeedbackReports([
      ...SAMPLE_EXPORT_REPORTS,
      ...(['crash', 'other', 'unknown'] as const).map((category, i) => ({
        ...SAMPLE_EXPORT_REPORTS[1],
        id: 103 + i,
        category,
      })),
    ]);
    assert.deepEqual(summary.byCategory, { bug: 1, improvement: 1, crash: 1, other: 2 });
  });

  it('auto-preserves Cloud Run secrets and binds optional CBT_BATCH_API_TOKEN', () => {
    const base = resolveCloudRunSecretBindings({ existingServiceJson: null, enabledSecretNames: [], explicitEnableCbtBatch: false });
    assert.deepEqual([base.bindings.length, base.cbtBatchBound, base.spec.includes('CBT_BATCH_API_TOKEN=')], [BASE_CLOUD_RUN_SECRETS.length, false, false]);
    assert.equal(extractMountedSecretBindings(LIVE_CLOUD_RUN_SERVICE).length, 2);
    const kept = resolveCloudRunSecretBindings({ existingServiceJson: LIVE_CLOUD_RUN_SERVICE, enabledSecretNames: [] });
    assert.ok(kept.cbtBatchBound && kept.spec.includes('CBT_BATCH_API_TOKEN=AINVENTORY_CBT_BATCH_API_TOKEN:latest') && kept.spec.includes('TOSS_SECRET_KEY=AINVENTORY_TOSS_SECRET_KEY:latest'));
    const bySm = resolveCloudRunSecretBindings({
      enabledSecretNames: [
        'AINVENTORY_CBT_BATCH_API_TOKEN',
        'AINVENTORY_HQ_OAUTH_STATE_SECRET',
        'AINVENTORY_HQ_CREDENTIAL_ENC_KEY',
        'AINVENTORY_HQ_AUDIT_HASH_SALT',
        'AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY',
      ],
    });
    assert.ok(bySm.cbtBatchBound);
    assert.ok(bySm.spec.includes('HQ_OAUTH_STATE_SECRET=AINVENTORY_HQ_OAUTH_STATE_SECRET:latest'));
    assert.ok(bySm.spec.includes('HQ_CREDENTIAL_ENC_KEY=AINVENTORY_HQ_CREDENTIAL_ENC_KEY:latest'));
    assert.ok(bySm.spec.includes('HQ_AUDIT_HASH_SALT=AINVENTORY_HQ_AUDIT_HASH_SALT:latest'));
    assert.ok(bySm.spec.includes('HQ_DO_INTERNAL_SIGNING_KEY=AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY:latest'));
    assert.equal(resolveCloudRunSecretBindings({ explicitEnableCbtBatch: true }).cbtBatchBound, true);

    const deployYml = readText('.github/workflows/deploy-cloud-run.yml');
    assert.match(deployYml, /scripts\/resolve-cloud-run-secrets\.mjs/);
    assert.match(deployYml, /--list-optional/);
    assert.match(deployYml, /--update-secrets="\$\{SECRETS_SPEC\}"/);
    assert.match(deployYml, /AINVENTORY_CBT_BATCH_API_TOKEN/);

    const workerSrc = readText('worker/index.js');
    assert.match(workerSrc, /'x-cbt-batch-token'/);
    assert.match(workerSrc, /'x-ops-token'/);
  });

  it('clamps floating cloud position, round-trips ratio, and enforces strict 8px drag threshold', () => {
    const mobile = { viewportWidth: 390, viewportHeight: 844, buttonWidth: 88, buttonHeight: 44 };
    assert.deepEqual(clampCloudPosition(-120, -40, mobile), { x: 8, y: 56 });
    assert.deepEqual(clampCloudPosition(999, 999, mobile), { x: 294, y: 714 });
    const defaultPos = resolveCloudPositionFromRatio(DEFAULT_CLOUD_POS_RATIO, mobile);
    const desktop = { viewportWidth: 1440, viewportHeight: 900, buttonWidth: 88, buttonHeight: 44 };
    assert.deepEqual([defaultPos, resolveCloudPositionFromRatio(toCloudPositionRatio(defaultPos, mobile), desktop)], [{ x: 8, y: 714 }, { x: 8, y: 770 }]);
    const drags: Array<[number, number, number, number, boolean]> = [
      [100, 100, 108, 100, false], [100, 100, 104.8, 106.4, false],
      [100, 100, 108.1, 100, true], [Number.NaN, 100, 200, 200, false],
    ];
    for (const [x1, y1, x2, y2, expected] of drags) assert.equal(isDragExceeded(x1, y1, x2, y2), expected);
  });

  it('scrubs Bearer tokens, JWTs, passwords, token params, and api_key secrets', async () => {
    const gKey = ['AIza', 'SyA1234567890abcdef'].join('');
    const rKey = ['re', 'live', '1234567890abcd'].join('_');
    const jwt = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'abcDEF12345'].join('.');
    const out = scrubSecretText(`recommendation renderTarget Bearer btok1234 jwt=${jwt} ?token=tok999&api_key=${gKey} ${rKey} {"password":"pw!","refresh_token":"rt_live_987"}`, 1000);
    assert.ok(out.includes('recommendation renderTarget') && out.includes('Bearer [REDACTED]') && out.includes('[REDACTED_JWT]'));
    for (const s of ['btok1234', jwt, 'tok999', gKey, rKey, 'pw!', 'rt_live_987']) assert.equal(out.includes(s), false);
    for (let i = 1; i <= 25; i += 1) recordDiagnosticEntry({ kind: 'error', message: `E${i} Bearer s${i}_val`, source: `https://ainvtry.com/a.js?token=t${i}`, line: i });
    const entries = getRecentDiagnostics();
    assert.deepEqual([entries.length, entries[0].message, entries[19].message, entries[19].source], [MAX_DIAGNOSTICS_ENTRIES, 'E6 Bearer [REDACTED]', 'E25 Bearer [REDACTED]', 'https://ainvtry.com/a.js']);
    entries.pop();
    assert.equal(getRecentDiagnostics().length, MAX_DIAGNOSTICS_ENTRIES);

    clearDiagnosticsForTests();
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const mockWindow = {
      addEventListener(type: string, fn: (ev: unknown) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    await withGlobals({ window: mockWindow }, () => {
      const dispose = installDiagnosticsCollector();
      const fakeSk = ['sk', 'test', '123456789012345'].join('_');
      for (const fn of listeners.get('error') ?? []) {
        fn({ message: `Boom api_key=${fakeSk}`, filename: 'https://ainvtry.com/bundle.js?token=abc', lineno: 42, colno: 7 });
      }
      for (const fn of listeners.get('unhandledrejection') ?? []) {
        fn({ reason: new Error('Reject password=hunter2_secret') });
      }
      const captured = getRecentDiagnostics();
      assert.equal(captured.length, 2);
      assert.equal(captured[0].message.includes(fakeSk), false);
      assert.equal(captured[0].source, 'https://ainvtry.com/bundle.js');
      assert.equal(captured[1].message.includes('hunter2_secret'), false);
      dispose();
      assert.deepEqual([listeners.get('error')?.size, listeners.get('unhandledrejection')?.size], [0, 0]);
    });
  });

  it('filters sensitive nodes from capture and defaults screenshot consent to off', () => {
    const makeEl = (tagName: string, attrs: Record<string, string> = {}, classes: string[] = []) =>
      ({
        nodeType: 1,
        tagName,
        getAttribute: (name: string) => attrs[name] ?? null,
        classList: { contains: (cls: string) => classes.includes(cls) },
      }) as unknown as Node;
    assert.equal(shouldIncludeNodeInCapture(makeEl('DIV', { 'data-feedback-capture-ignore': 'true' })), false);
    assert.equal(shouldIncludeNodeInCapture(makeEl('DIV', { 'data-cbt-feedback-sheet': 'true' })), false);
    assert.equal(shouldIncludeNodeInCapture(makeEl('DIV', {}, ['gm-style'])), false);
    assert.equal(shouldIncludeNodeInCapture(makeEl('IFRAME')), false);
    assert.equal(shouldIncludeNodeInCapture(makeEl('IMG', { src: 'https://maps.googleapis.com/maps/vt?pb=123' })), false);
    assert.equal(shouldIncludeNodeInCapture(makeEl('IMG', { src: '/seed/cyber-black-moto-jacket.webp' })), true);
    assert.equal(MAX_EXTRA_FEEDBACK_ATTACHMENTS, 3);

    const widgetSrc = readText('src/components/CbtFloatingCloudWidget.tsx');
    assert.match(widgetSrc, /const \[includeScreenshot, setIncludeScreenshot\] = useState\(false\);/);
    assert.match(widgetSrc, /data-feedback-capture-ignore="true"/);
    assert.match(widgetSrc, /data-cbt-feedback-sheet="true"/);
    assert.match(widgetSrc, /maxLength=\{MAX_MESSAGE_LENGTH\}/);
    assert.match(widgetSrc, /isLiveAppEmbedSession\(\)/);
    assert.match(widgetSrc, /handleToggleIncludeScreenshot/);
    assert.match(widgetSrc, /triggerViewportCapture\(\)/);
    const openStart = widgetSrc.indexOf('const openFeedbackSheet = useCallback');
    const openBody = widgetSrc.slice(openStart, widgetSrc.indexOf('}, []);', openStart));
    assert.ok(openBody.includes('setIncludeScreenshot(false)'));
    assert.equal(openBody.includes('captureAppViewportScreenshot'), false);
  });

  it('enforces safe GitHub links, Bearer Blob screenshots, and encoded delete params in admin CBT panels', () => {
    const fb = readText('src/components/admin/AdminCbtFeedbackPanel.tsx');
    assert.match(fb, /parsed\.hostname\.toLowerCase\(\) === 'github\.com'/);
    assert.match(fb, /!parsed\.username && !parsed\.password && \(!parsed\.port \|\| parsed\.port === '443'\)/);
    assert.match(fb, /parsed\.pathname\.toLowerCase\(\)\.startsWith\('\/raymandoomoon\/ainventory\/'\)/);
    assert.match(fb, /rel="noopener noreferrer"/);
    assert.match(fb, /headers\.Authorization = `Bearer \$\{token\}`/);
    assert.match(fb, /credentials:\s*'same-origin'/);
    assert.match(fb, /await response\.blob\(\)/);
    assert.match(fb, /URL\.createObjectURL\(blob\)/);
    assert.match(fb, /URL\.revokeObjectURL\(/);

    const gate = readText('src/components/admin/AdminCbtGatePanel.tsx');
    assert.match(gate, /\/admin\/cbt\/invites\/\$\{encodeURIComponent\(code\)\}/);
    assert.match(gate, /\/admin\/cbt\/allowlist\/\$\{encodeURIComponent\(email\)\}/);
  });

  it('always revokes object URLs in compressImageFileToDataUrl even on decode failure', async () => {
    assert.equal(await compressImageFileToDataUrl(new Blob(['x'], { type: 'image/png' })), null);
    const revoked: string[] = [];
    class MockImage {
      decoding = '';
      onerror: (() => void) | null = null;
      set src(_v: string) { queueMicrotask(() => this.onerror?.()); }
    }
    const globals = { window: { setTimeout, clearTimeout }, document: { documentElement: { getAttribute: () => 'light' } }, createImageBitmap: undefined, Image: MockImage };
    await withGlobals(globals, () => withGlobals(
      { createObjectURL: () => 'blob:mock-upload-1', revokeObjectURL: (u: string) => revoked.push(u) },
      async () => {
        assert.equal(await compressImageFileToDataUrl(new Blob(['bad'], { type: 'image/png' })), null);
        assert.deepEqual(revoked, ['blob:mock-upload-1']);
      },
      URL as unknown as Record<string, unknown>,
    ));
  });

  it('aligns left/top and right/bottom objectPosition in captureInstantViewportSnapshot', async () => {
    const drawn: number[][] = [];
    const ctx = {
      fillStyle: '', fillRect() {}, scale() {}, save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
      drawImage: (_s: unknown, x: number, y: number) => drawn.push([x, y]),
    };
    const outCanvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:image/webp;base64,AAAA' };
    const nodes = ['left top', 'right bottom'].map((objectPosition) => ({
      nodeType: 1, tagName: 'CANVAS', width: 100, height: 100, objectPosition,
      getAttribute: () => null,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200 }),
    }));
    const globals = {
      window: { innerWidth: 400, innerHeight: 400, getComputedStyle: (el: { objectPosition?: string }) => ({ objectFit: 'none', objectPosition: el.objectPosition, opacity: '1', backgroundColor: '#ffffff' }) },
      document: { body: {}, documentElement: { getAttribute: () => 'light' }, createElement: () => outCanvas, querySelectorAll: () => nodes },
    };
    await withGlobals(globals, () => {
      captureInstantViewportSnapshot();
      assert.deepEqual(drawn, [[0, 0], [100, 100]]);
    });
  });
});
