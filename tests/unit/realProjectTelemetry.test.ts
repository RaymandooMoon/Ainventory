import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createRealProjectTelemetryService,
  readSafeProjectFilePreview,
} from '../../server/realProjectTelemetryService.js';
import { createAgentBrainRegistry } from '../../server/officeAgentBrainService.js';

test('RealProjectTelemetry: collects live Ainventory workspace, P0 secrets metadata, Stitch screens, and UPM flows', async () => {
  const svc = createRealProjectTelemetryService({ workspaceRoot: process.cwd() });
  const snap = await svc.collectSnapshot({ forceRefresh: true });

  assert.equal(snap.project.name, 'ainventory');
  assert.equal(snap.workspace.totalTrackedFiles > 50, true);
  assert.equal(snap.workspace.recentFiles.length > 0, true);
  assert.equal(snap.secrets.available, true);
  assert.equal(snap.secrets.total > 0, true);
  assert.equal(snap.stitch.available, true);
  assert.equal(snap.stitch.screenCount > 0, true);
  assert.equal(snap.upm.available, true);
  assert.equal(snap.upm.flowCount > 0, true);
  assert.ok(snap.executiveFocus['exec-ceo'].briefKo);
  assert.ok(snap.executiveFocus['exec-aro'].briefKo);
  assert.ok(snap.executiveFocus['exec-cto'].briefKo);
});

test('RealProjectTelemetry: readSafeProjectFilePreview enforces strict workspace confinement and blocks secrets/env files', () => {
  // Allowed real project file
  const okPkg = readSafeProjectFilePreview('package.json');
  assert.equal(okPkg.ok, true);
  assert.match(okPkg.content || '', /"ainventory"/);

  const okChecklist = readSafeProjectFilePreview('docs/PRODUCTION_SECRETS_CHECKLIST.json');
  assert.equal(okChecklist.ok, true);
  assert.match(okChecklist.content || '', /RaymandooMoon\/Ainventory/);

  // Blocked traversal and sensitive targets
  assert.equal(readSafeProjectFilePreview('../etc/passwd').ok, false);
  assert.equal(readSafeProjectFilePreview('.env').ok, false);
  assert.equal(readSafeProjectFilePreview('.env.production').ok, false);
  assert.equal(readSafeProjectFilePreview('server/.env.local').ok, false);
  assert.equal(readSafeProjectFilePreview('server/private.pem').ok, false);
  assert.equal(readSafeProjectFilePreview('node_modules/react/package.json').ok, false);
});

test('RealProjectBrain: thinkForAgent & replyInAinTalk ground movements and officeDirective in real project telemetry', async () => {
  const svc = createRealProjectTelemetryService({ workspaceRoot: process.cwd() });
  const projectSnapshot = await svc.collectSnapshot({ forceRefresh: true });
  const registry = createAgentBrainRegistry();

  let capturedThinkPrompt = '';
  const thinkRes = await registry.thinkForAgent({
    tenantId: 'invtry-hq',
    agentId: 'exec-cto',
    projectSnapshot,
    geminiClient: {
      models: {
        generateContent: async (req: { contents?: string }) => {
          capturedThinkPrompt = String(req?.contents || '');
          return {
            text: JSON.stringify({
              action: 'BOARDROOM',
              targetZone: 'boardroom',
              projectArea: 'codebase',
              targetRef: 'server/officePlatformRouter.js',
              meaningKo: '최근 수정된 서버 라우터와 배포 안정성을 대회의실에서 검토',
              freeU: 0,
              freeV: 0,
              holdSec: 12,
              mood: 'focused',
              speech: '',
              thought: '대회의실로 이동해 서버 코드 점검',
              nextThinkSec: 22,
            }),
          };
        },
      },
    },
  });

  assert.equal(thinkRes.ok, true);
  assert.match(capturedThinkPrompt, /PRODUCTION_SECRETS_CHECKLIST\.json/);
  assert.equal(thinkRes.decision?.projectArea, 'codebase');
  assert.equal(thinkRes.decision?.targetRef, 'server/officePlatformRouter.js');
  assert.match(thinkRes.decision?.meaningKo || '', /대회의실/);
  assert.equal(thinkRes.decision?.speech, '');

  const talkRes = await registry.replyInAinTalk({
    tenantId: 'invtry-hq',
    roomId: 'product',
    agentId: 'exec-cto',
    userMessage: '@Forge 최근 수정 파일 점검하고 대회의실로 이동해서 작업 큐에 올려줘',
    projectSnapshot,
    geminiClient: {
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            replyKo: 'server/officePlatformRouter.js 최신 변경분을 확인했습니다. 대회의실로 이동해 점검을 진행하고 실행 큐에 등록하겠습니다.',
            replyEn: 'Reviewed latest server/officePlatformRouter.js changes. Moving to the boardroom and queuing the task.',
            moveAction: 'BOARDROOM',
            projectArea: 'codebase',
            targetRef: 'server/officePlatformRouter.js',
            meaningKo: 'AIN Talk 지시: 서버 라우터 변경분 대회의실 점검',
            enqueueCommand: 'server/officePlatformRouter.js 최신 변경분 통합 테스트 실행',
          }),
        }),
      },
    },
  });

  assert.equal(talkRes.ok, true);
  assert.equal(talkRes.officeDirective?.moveAction, 'BOARDROOM');
  assert.equal(talkRes.officeDirective?.targetRef, 'server/officePlatformRouter.js');
  assert.match(talkRes.officeDirective?.enqueueCommand || '', /officePlatformRouter\.js/);
});
