// [UPM-OPS-06][UPM-HQ-06] TDD suite for /dev Executive Suite Upgrades A–E
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExecutiveStatusChips,
  mapLiveTelemetrySessionsToExecUpdates,
} from '../../src/dev-hq/exec-slice/execLiveTelemetryBridge.ts';
import { hitTestSpatialInteractiveZone } from '../../src/dev-hq/exec-slice/execSpatialHotspots.ts';
import {
  classifyAssetPriority,
  resolveSolarTimeBucket,
} from '../../src/dev-hq/exec-slice/execAssetPriority.ts';

describe('Track A — Real-time /api/dev-hq/state telemetry bridge to /dev executive suite', () => {
  it('routes department/executive active telemetry pulses to CEO/ARO/CTO and boardroom Prism with clean Korean chips', () => {
    const mapped = mapLiveTelemetrySessionsToExecUpdates([
      { actorId: 'dept-cto-stitch', taskKo: 'Stitch 시안 검증 중', status: 'START' },
      { actorId: 'dept-cto-backend', taskKo: 'Cloud Run API 점검', status: 'START' },
      { actorId: 'exec-aro', taskKo: 'UPM 품질 게이트 점검', status: 'START' },
      { actorId: 'dept-ceo-growth', taskKo: '런칭 지표 검토', status: 'START' },
      { actorId: 'unknown', taskKo: '', status: 'START' },
    ]);
    assert.equal(mapped.chipsByExec['dept-cto-stitch']?.tone, 'working');
    assert.match(mapped.chipsByExec['dept-cto-stitch']?.text || '', /Stitch 시안/);
    assert.equal(mapped.chipsByExec['exec-cto']?.tone, 'working');
    assert.match(mapped.chipsByExec['exec-cto']?.text || '', /Cloud Run API/);
    assert.equal(mapped.chipsByExec['exec-aro']?.tone, 'working');
    assert.equal(mapped.chipsByExec['exec-ceo']?.tone, 'working');
    assert.equal(mapped.events.length, 4);
  });

  it('builds executive overhead status chips respecting thinking > live telemetry > approval > activity priority', () => {
    const chips = buildExecutiveStatusChips({
      actors: [
        { id: 'exec-ceo', activity: 'SEATED', statusKo: '대기', carryingCoffee: false, seatedInBoardroom: false },
        { id: 'exec-aro', activity: 'WALKING', statusKo: '이동', carryingCoffee: true, seatedInBoardroom: false },
        { id: 'exec-cto', activity: 'SEATED', statusKo: '코드 점검', carryingCoffee: false, seatedInBoardroom: false },
      ],
      telemetryChips: {
        'exec-cto': { tone: 'working', text: 'PR #86 빌드 점검' },
      },
      pendingApprovalsByActor: { 'exec-ceo': 2 },
      thinkingAgentId: 'exec-aro',
    });

    assert.equal(chips['exec-aro']?.tone, 'working');
    assert.match(chips['exec-aro']?.text || '', /판단 중/);
    assert.equal(chips['exec-cto']?.text, 'PR #86 빌드 점검');
    assert.equal(chips['exec-ceo']?.tone, 'approval');
    assert.match(chips['exec-ceo']?.text || '', /결재 2건/);
  });
});

describe('Track C — Spatial direct-click hotspots (window, coffee bar, boardroom OLED wall)', () => {
  it('detects window and coffee bar hits in exec-suite and OLED wall + window in boardroom-suite', () => {
    assert.equal(hitTestSpatialInteractiveZone('exec-suite', 0.35, 0.34), 'window');
    assert.equal(hitTestSpatialInteractiveZone('exec-suite', 0.71, 0.49), 'coffee-bar');
    assert.equal(hitTestSpatialInteractiveZone('exec-suite', 0.50, 0.75), null);
    assert.equal(hitTestSpatialInteractiveZone('boardroom-suite', 0.62, 0.35), 'oled-wall');
    assert.equal(hitTestSpatialInteractiveZone('boardroom-suite', 0.35, 0.34), 'window');
    assert.equal(hitTestSpatialInteractiveZone('boardroom-suite', 0.50, 0.72), null);
  });
});

describe('Track E — Priority / deferred asset loading for /dev 2-room canvas', () => {
  it('marks only the active room and current solar lighting bucket eager, deferring inactive rooms and opposite lighting', () => {
    assert.equal(resolveSolarTimeBucket(21), 'noir');
    assert.equal(resolveSolarTimeBucket(17.5), 'golden');
    assert.equal(resolveSolarTimeBucket(13), 'day');

    assert.equal(classifyAssetPriority('exec-suite', 21, 'exec-suite', 'noir'), 'eager');
    assert.equal(classifyAssetPriority('exec-suite', 21, 'exec-suite', 'day'), 'deferred');
    assert.equal(classifyAssetPriority('exec-suite', 21, 'exec-suite', 'golden'), 'deferred');
    assert.equal(classifyAssetPriority('exec-suite', 21, 'boardroom-suite', 'noir'), 'deferred');
    assert.equal(classifyAssetPriority('boardroom-suite', 13, 'boardroom-suite', 'day'), 'eager');
    assert.equal(classifyAssetPriority('exec-suite', 21, 'exec-suite', 'shared'), 'eager');
  });
});
