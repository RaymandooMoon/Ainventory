import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  USER_PROCESS_DOMAINS,
  USER_PROCESS_MAP,
  findAffectedJourneyIds,
  getJourneyById,
  summarizeUserProcessCoverage,
} from '../../src/contracts/userProcessMap.ts';
import { analyzeDiffForProcessSignals } from '../../scripts/detect-process-map-drift.mjs';
import { validateUserProcessMap } from '../../scripts/sync-user-process-map.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

test('Executable User Process Map passes full SSOT, DOM anchor, file path, E2E implant, and doc-sync validation', () => {
  const result = validateUserProcessMap({ repoRoot: REPO_ROOT, checkDocSync: true });
  assert.equal(
    result.ok,
    true,
    `User Process Map validation failed:\n${result.errors.join('\n')}`
  );
  assert.equal(USER_PROCESS_DOMAINS.length, 8);
  assert.ok(USER_PROCESS_MAP.length >= 31, 'Expected at least 31 registered journeys');
});

test('User Process Map enforces 100% P0 E2E coverage and >= 77% overall E2E coverage', () => {
  const summary = summarizeUserProcessCoverage();
  assert.equal(summary.p0E2eCovered, summary.p0Total, 'Every P0 user journey must have E2E coverage');
  assert.ok(summary.e2eCovered >= 24, `Expected >= 24 E2E-covered journeys, got ${summary.e2eCovered}`);
  assert.ok(summary.e2ePct >= 77, `Expected >= 77% E2E coverage, got ${summary.e2ePct}%`);
  assert.equal(summary.apiOrUnitCovered, summary.total, 'Every journey must have API or Unit coverage');
  assert.ok(getJourneyById('UPM-CLOSET-04')?.entry.selector?.includes('data-store-quick-check-btn'));
});

test('findAffectedJourneyIds enables fast incremental E2E selection by changed source file', () => {
  assert.deepEqual(findAffectedJourneyIds(['src/components/GapAffiliateSheet.tsx']), ['UPM-STATS-02']);
  assert.deepEqual(findAffectedJourneyIds(['src/components/TravelPackingSheet.tsx']), ['UPM-CAL-03']);
  assert.deepEqual(findAffectedJourneyIds(['src/components/CbtFloatingCloudWidget.tsx']), ['UPM-OPS-01']);
  assert.deepEqual(findAffectedJourneyIds(['README.md']), []);
});

test('0.2s deterministic drift detector skips trivial CSS/copy edits and flags all 5 new-process signals', () => {
  // Zero subagent waste on CSS/copy/test-only edits
  const trivial = analyzeDiffForProcessSignals({
    modifiedFiles: ['src/styles/atelierTokens.css', 'src/utils/i18n.ts'],
    addedLinesByFile: {},
  });
  assert.equal(trivial.updateRequired, false);
  assert.equal(trivial.signals.length, 0);

  // Signal 1: New UI Modal/Sheet component
  const uiSignal = analyzeDiffForProcessSignals({
    addedFiles: ['src/components/NewGiftCardSheet.tsx'],
  });
  assert.equal(uiSignal.updateRequired, true);
  assert.equal(uiSignal.signals[0]?.kind, 'new_ui_surface');

  // Signal 2: New route/tab
  const routeSignal = analyzeDiffForProcessSignals({
    modifiedFiles: ['src/utils/appRouter.ts'],
    addedLinesByFile: {
      'src/utils/appRouter.ts': ["  { path: '/gift-cards', tab: 'gifts' },"],
    },
  });
  assert.equal(routeSignal.updateRequired, true);
  assert.equal(routeSignal.signals[0]?.kind, 'new_route_or_tab');

  // Signal 3: New Express API route
  const apiSignal = analyzeDiffForProcessSignals({
    modifiedFiles: ['server/billingAndAccountRouter.js'],
    addedLinesByFile: {
      'server/billingAndAccountRouter.js': ["router.post('/gifts/redeem', requireAuth, async (req, res) => {"],
    },
  });
  assert.equal(apiSignal.updateRequired, true);
  assert.equal(apiSignal.signals[0]?.kind, 'new_api_endpoint');

  // Signal 4: New RBAC permission
  const rbacSignal = analyzeDiffForProcessSignals({
    modifiedFiles: ['src/utils/accessControl.ts'],
    addedLinesByFile: {
      'src/utils/accessControl.ts': ["  { code: 'btn:gifts:redeem', label: 'Redeem Gift' },"],
    },
  });
  assert.equal(rbacSignal.updateRequired, true);
  assert.equal(rbacSignal.signals[0]?.kind, 'new_permission');

  // Signal 5: New product telemetry event
  const telemetrySignal = analyzeDiffForProcessSignals({
    modifiedFiles: ['src/utils/productTelemetry.ts'],
    addedLinesByFile: {
      'src/utils/productTelemetry.ts': ["  | 'gift_card_redeemed'"],
    },
  });
  assert.equal(telemetrySignal.updateRequired, true);
  assert.equal(telemetrySignal.signals[0]?.kind, 'new_telemetry_event');

  // Cleared as soon as userProcessMap.ts is updated in the same change
  const updated = analyzeDiffForProcessSignals({
    addedFiles: ['src/components/NewGiftCardSheet.tsx'],
    modifiedFiles: ['src/contracts/userProcessMap.ts'],
  });
  assert.equal(updated.upmTouched, true);
  assert.equal(updated.updateRequired, false);
});

test('Maker-Checker subagent governance files exist with separated Curator and QC Checker roles', () => {
  const curatorMd = fs.readFileSync(
    path.join(REPO_ROOT, '.agent', 'agents', 'process-map-curator.md'),
    'utf8'
  );
  const qcMd = fs.readFileSync(
    path.join(REPO_ROOT, '.agent', 'agents', 'pr-test-analyzer.md'),
    'utf8'
  );
  const ruleMd = fs.readFileSync(
    path.join(REPO_ROOT, '.agent', 'rules', 'common', 'user-process-map-gate.md'),
    'utf8'
  );

  assert.match(curatorMd, /name:\s*process-map-curator/);
  assert.match(curatorMd, /pr-test-analyzer/);
  assert.match(qcMd, /## 5\.\s*User Process Map \(UPM\) QC Audit/);
  assert.match(qcMd, /UPM QC VERDICT: PASS/);
  assert.match(qcMd, /UPM QC VERDICT: REJECT/);
  assert.match(ruleMd, /process-map-curator/);
  assert.match(ruleMd, /pr-test-analyzer/);
});

test('validateUserProcessMap rejects fabricated API endpoints and unknown telemetry events', () => {
  const sample = USER_PROCESS_MAP[0];
  const badJourney = {
    ...sample,
    id: 'UPM-AUTH-99',
    exit: {
      ...sample.exit,
      apiEndpoints: ['PUT /api/nonexistent-phantom-route'],
      telemetryEvent: 'nonexistent_phantom_event',
    },
    coverage: { e2e: [], api: [], unit: [] },
  };
  const res = validateUserProcessMap({
    repoRoot: REPO_ROOT,
    journeys: [badJourney],
    checkDocSync: false,
  });
  assert.equal(res.ok, false);
  assert.ok(
    res.errors.some((e) => e.includes('nonexistent-phantom-route')),
    'should flag unregistered server API endpoint'
  );
  assert.ok(
    res.errors.some((e) => e.includes('nonexistent_phantom_event')),
    'should flag unknown ProductEventName'
  );
});
