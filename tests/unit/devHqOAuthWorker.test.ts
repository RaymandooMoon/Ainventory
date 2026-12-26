// [UPM-OPS-06] Subscription-OAuth 4-Engine Worker, SoD Auto-Merge Policy & Grand Boardroom Prism Residency Tests
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { parsePulseArgs } from '../../scripts/agent-pulse.mjs';
import { startJobTelemetry } from '../../scripts/dev-hq-exec-worker-lib.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAinTalkIntent,
  evaluateAutoMergePolicy,
  isSensitiveAutoMergePath,
} from '../../server/officeWorkerCoordinator.js';
import {
  DEFAULT_AGENT_BRAIN_PROFILES,
  isSubscriptionOAuthModel,
  resolveCloudGeminiModel,
} from '../../server/officeAgentBrainService.js';
import { appendReturningIdIfNeeded } from '../../server/dbAdapter.js';
import {
  SENSITIVE_CHILD_ENV_KEYS,
  buildDirectCliInvocation,
  buildStrippedCliEnv,
  buildTriQuotaCliArgs,
  computeSha256,
  hasBinaryNumstat,
  parseAroAuditVerdict,
  parseNullSeparatedPaths,
  sanitizeVmSessionLine,
  selectExecutableEngine,
} from '../../scripts/dev-hq-exec-worker-lib.mjs';
import { createDefaultInvtryOfficePack } from '../../src/office-platform/defaultInvtryPack.ts';
import { resolveCrewFrame } from '../../src/dev-hq/exec-slice/execCrewSprites.ts';
import {
  applyBrainDecisionToAgent,
  createAgentFromBlueprint,
  stepExecutiveAutonomousLife,
  triggerHuddleAll,
  type MultiRoomNavGrids,
} from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import { buildBoardroomWalkmaskGrid } from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import { buildSuiteWalkmaskGrid } from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

test('[UPM-OPS-06] Subscription-OAuth defaults assign CEO=OpenCode, CTO=Codex, ARO=Claude, Prism=OpenCode+Stitch with safe Cloud Gemini fallback', () => {
  assert.equal(DEFAULT_AGENT_BRAIN_PROFILES['exec-ceo'].modelId, 'opencode:gemini-4-neon');
  assert.equal(DEFAULT_AGENT_BRAIN_PROFILES['exec-cto'].modelId, 'codex:gpt-6.3-astra');
  assert.equal(DEFAULT_AGENT_BRAIN_PROFILES['exec-aro'].modelId, 'claude:sonnet');
  assert.equal(DEFAULT_AGENT_BRAIN_PROFILES['dept-cto-stitch'].modelId, 'opencode:gemini-4-carbon');

  assert.equal(isSubscriptionOAuthModel('codex:gpt-6.3-astra'), true);
  assert.equal(isSubscriptionOAuthModel('claude:sonnet'), true);
  assert.equal(isSubscriptionOAuthModel('opencode:gemini-4-carbon'), true);
  assert.equal(isSubscriptionOAuthModel('gemini-4-hydrogen'), false);

  assert.equal(resolveCloudGeminiModel('codex:gpt-6.3-astra', 'exec-cto'), 'gemini-4-hydrogen');
  assert.equal(resolveCloudGeminiModel('claude:sonnet', 'exec-aro'), 'gemini-3.1-flash-lite');
  assert.equal(resolveCloudGeminiModel('gemini-2.5-flash', 'exec-ceo'), 'gemini-2.5-flash');
});

test('[UPM-OPS-06] AIN Talk intent classifier distinguishes chat, review, and dev/ship commands', () => {
  assert.equal(classifyAinTalkIntent('오늘 시크릿 현황 알려줘').kind, 'chat');
  assert.equal(classifyAinTalkIntent('/review 최근 PR diff 확인해줘').kind, 'review');

  const build = classifyAinTalkIntent('/build 다크모드 배지 문구 수정');
  assert.equal(build.kind, 'dev');
  assert.equal(build.autoMergeRequested, false);
  assert.equal(build.cleanPrompt, '다크모드 배지 문구 수정');

  const ship = classifyAinTalkIntent('/ship 버튼 오타 고쳐서 배포해줘');
  assert.equal(ship.kind, 'dev');
  assert.equal(ship.autoMergeRequested, true);

  const natural = classifyAinTalkIntent('프로필 카드 버그 고쳐서 푸시까지 해줘');
  assert.equal(natural.kind, 'dev');
  // A push is not a merge.
  assert.equal(natural.autoMergeRequested, false);

  for (const text of ['/ship-it', '/ship.json 읽어 줘']) assert.equal(classifyAinTalkIntent(text).autoMergeRequested, false, text);
  for (const [text, merge] of [
    ['/push 버튼 색 수정', false],
    ['/ship 버튼 색 수정', true],
    ['/ship 버튼 색 수정, 자동 머지 금지', false],
    ['/ship 버튼 색 수정. 머지는 하지 마', false],
    ['/ship 머지 버튼 색 수정', false],
    ['/build 버튼 색 고치고 머지해줘', false],
    ['버그 고쳐서 자동 머지해 주세요.', false],
    ['버그 고쳐서 main에 머지까지 해줘', false],
    ['fix the bug and merge it', false],
    ['/ship fix layout without changing colors', true],
    ['/fix 버튼 수정, merge the PR if the customer agrees', false],
    ['/fix 버튼 수정, 내일 병합해 주세요.', false],
    ['/ship 버튼 수정. 병합은 내일', false],
    ['/ship 버튼 수정, PR만 올려줘', false],
    ['/ship do not deploy, fix the button bug', false],
    ['/ship 버튼 수정, 배포하지 마', false],
    ['버그 고쳐줘. 자동 머지 금지', false],
    ['버그 고쳐줘, 자동 머지는 하지 말아줘', false],
    ['버그 고쳐줘. 머지 말고 PR만 올려줘', false],
    ['버그 고쳐서 배포해', false],
    ['버그 고쳐줘. 머지해도 돼?', false],
    ['버그 고쳐줘. 내가 확인 후 머지해줘', false],
    ["'머지해줘' 버튼 문구 버그 고쳐줘", false],
    ['fix the bug, do not merge it', false],
    ["fix the bug and don't auto-merge", false],
    ['fix the bug in the merge to main', false],
  ] as const) {
    assert.equal(classifyAinTalkIntent(text).kind, 'dev', text);
    assert.equal(classifyAinTalkIntent(text).autoMergeRequested, merge, text);
  }
});

test('[UPM-OPS-06] SoD Auto-Merge Policy blocks sensitive paths, same-vendor audits, SHA mismatches, and failed checks', () => {
  const diffSha = computeSha256('diff --git a/src/site/copy.ts b/src/site/copy.ts\n+hello');

  assert.equal(isSensitiveAutoMergePath('.github/workflows/ci.yml'), true);
  assert.equal(isSensitiveAutoMergePath('.oxlintrc.json'), true);
  assert.equal(isSensitiveAutoMergePath('package.json'), true);
  assert.equal(isSensitiveAutoMergePath('server/officePlatformRouter.js'), true);
  assert.equal(isSensitiveAutoMergePath('scripts/dev-hq-exec-worker.mjs'), true);
  assert.equal(isSensitiveAutoMergePath('src/utils/oauthHelper.ts'), true);
  assert.equal(isSensitiveAutoMergePath('docs/PRODUCTION_SECRETS_CHECKLIST.json'), true);
  assert.equal(isSensitiveAutoMergePath('src/site/landingCopy.ts'), false);

  // Eligible non-sensitive change with cross-vendor SoD + exact SHA + verify PASS
  const allowed = evaluateAutoMergePolicy({
    changedFiles: ['src/site/landingCopy.ts', 'tests/unit/siteContent.test.ts'],
    implementerVendor: 'openai',
    auditorVendor: 'anthropic',
    aroVerdict: 'PASS',
    aroDiffSha256: diffSha,
    actualDiffSha256: diffSha,
    verifyPassed: true,
    secretsPassed: true,
    allowAutoMergeFlag: true,
  });
  assert.equal(allowed.allowAutoMerge, true);
  assert.deepEqual(allowed.reasons, []);

  // Sensitive file forces manual PR approval
  const blockedSensitive = evaluateAutoMergePolicy({
    changedFiles: ['src/site/landingCopy.ts', 'server/api.js'],
    implementerVendor: 'openai',
    auditorVendor: 'anthropic',
    aroVerdict: 'PASS',
    aroDiffSha256: diffSha,
    actualDiffSha256: diffSha,
    verifyPassed: true,
    secretsPassed: true,
  });
  assert.equal(blockedSensitive.allowAutoMerge, false);
  assert.ok(blockedSensitive.reasons.includes('sensitive_paths_require_pr_approval'));
  assert.deepEqual(blockedSensitive.sensitiveFiles, ['server/api.js']);

  // Same vendor violates SoD
  const blockedSod = evaluateAutoMergePolicy({
    changedFiles: ['src/site/landingCopy.ts'],
    implementerVendor: 'google',
    auditorVendor: 'google',
    aroVerdict: 'PASS',
    aroDiffSha256: diffSha,
    actualDiffSha256: diffSha,
    verifyPassed: true,
    secretsPassed: true,
  });
  assert.equal(blockedSod.allowAutoMerge, false);
  assert.ok(blockedSod.reasons.includes('same_vendor_sod_violation'));

  // Diff SHA mismatch blocks post-audit tampering
  const blockedSha = evaluateAutoMergePolicy({
    changedFiles: ['src/site/landingCopy.ts'],
    implementerVendor: 'openai',
    auditorVendor: 'anthropic',
    aroVerdict: 'PASS',
    aroDiffSha256: 'deadbeef',
    actualDiffSha256: diffSha,
    verifyPassed: true,
    secretsPassed: true,
  });
  assert.equal(blockedSha.allowAutoMerge, false);
  assert.ok(blockedSha.reasons.includes('aro_diff_sha_mismatch'));
  // C1 Regression: PostgreSQL INSERT rewrite must NOT append RETURNING id to worker tables
  const hbPgSql = appendReturningIdIfNeeded(
    'INSERT INTO office_platform_worker_heartbeats (tenant_id, heartbeat_json, updated_at_ms) VALUES ($1, $2, $3) ON CONFLICT(tenant_id) DO UPDATE SET heartbeat_json = excluded.heartbeat_json'
  );
  assert.equal(/RETURNING\s+id/i.test(hbPgSql), false, 'office_platform_worker_heartbeats has no id column');
  const jobPgSql = appendReturningIdIfNeeded(
    'INSERT INTO office_platform_worker_jobs (id, tenant_id) VALUES ($1, $2)'
  );
  assert.equal(/RETURNING\s+id/i.test(jobPgSql), false, 'office_platform_worker_jobs uses text id, not SERIAL');

  // C2 Regression: NUL-separated paths preserve leading chars so server/ paths never escape sensitive check
  const parsedPaths = parseNullSeparatedPaths('server/api.js\0src/site/landingCopy.ts\0node_modules/pkg/index.js\0');
  assert.deepEqual(parsedPaths, ['server/api.js', 'src/site/landingCopy.ts']);
  assert.equal(isSensitiveAutoMergePath(parsedPaths[0]), true);

  // C3 Regression: truncated or binary diffs MUST block auto-merge even when ARO passed
  assert.equal(hasBinaryNumstat('-\t-\tpublic/assets/logo.png\n12\t2\tsrc/site/landingCopy.ts\n'), true);
  assert.equal(hasBinaryNumstat('12\t2\tsrc/site/landingCopy.ts\n'), false);
  const blockedTrunc = evaluateAutoMergePolicy({
    changedFiles: ['src/site/landingCopy.ts'],
    implementerVendor: 'openai',
    auditorVendor: 'anthropic',
    aroVerdict: 'PASS',
    aroDiffSha256: diffSha,
    actualDiffSha256: diffSha,
    verifyPassed: true,
    secretsPassed: true,
    diffTruncated: true,
  });
  assert.equal(blockedTrunc.allowAutoMerge, false);
  assert.ok(blockedTrunc.reasons.includes('diff_truncated_requires_pr_approval'));

  const blockedBin = evaluateAutoMergePolicy({
    changedFiles: ['src/site/landingCopy.ts'],
    implementerVendor: 'openai',
    auditorVendor: 'anthropic',
    aroVerdict: 'PASS',
    aroDiffSha256: diffSha,
    actualDiffSha256: diffSha,
    verifyPassed: true,
    secretsPassed: true,
    hasBinaryFiles: true,
  });
  assert.equal(blockedBin.allowAutoMerge, false);
  assert.ok(blockedBin.reasons.includes('binary_diff_requires_pr_approval'));
});

test('[UPM-OPS-06] Worker helper strips all sensitive env keys via strict allowlist, routes around RED Codex with SoD, and parses ARO JSON fail-closed', () => {
  const stitchKeyName = ['STITCH', 'LOCAL', 'API', 'KEY'].join('_');
  const dirtyEnv: Record<string, string> = {
    HOME: '/home/antigravity',
    PATH: '/usr/bin',
    LC_ALL: 'en_US.UTF-8',
    [stitchKeyName]: 'mock-stitch-fixture',
    // C4 Regression: unknown .env.local secrets not on old denylist MUST also be dropped by allowlist!
    [['HQ', 'OAUTH', 'STATE', 'SECRET'].join('_')]: 'mock-fixture-val',
    [['VAPID', 'PRIVATE', 'KEY'].join('_')]: 'mock-fixture-val',
    [['GITHUB', 'WEBHOOK', 'SECRET'].join('_')]: 'mock-fixture-val',
  };
  for (const k of SENSITIVE_CHILD_ENV_KEYS) {
    dirtyEnv[k] = 'mock-fixture-val';
  }
  const strippedNoStitch = buildStrippedCliEnv(dirtyEnv, { allowStitch: false });
  for (const k of SENSITIVE_CHILD_ENV_KEYS) {
    assert.equal(strippedNoStitch[k], undefined, `Child env must strip ${k}`);
  }
  assert.equal(strippedNoStitch.STITCH_LOCAL_API_KEY, undefined);
  assert.equal(strippedNoStitch.HQ_OAUTH_STATE_SECRET, undefined);
  assert.equal(strippedNoStitch.VAPID_PRIVATE_KEY, undefined);
  assert.equal(strippedNoStitch.GITHUB_WEBHOOK_SECRET, undefined);
  assert.equal(strippedNoStitch.HOME, '/home/antigravity');
  assert.equal(strippedNoStitch.LC_ALL, 'en_US.UTF-8');
  assert.equal(strippedNoStitch.GH_CONFIG_DIR, '/nonexistent');
  assert.equal(strippedNoStitch.GIT_CONFIG_GLOBAL, '/dev/null');
  assert.equal(strippedNoStitch.GIT_TERMINAL_PROMPT, '0');

  const strippedWithStitch = buildStrippedCliEnv(dirtyEnv, { allowStitch: true });
  assert.equal(strippedWithStitch.STITCH_API_KEY, 'mock-stitch-fixture');
  assert.equal(strippedWithStitch.GITHUB_TOKEN, undefined);

  // When Codex is RED (out of credits), CTO coding automatically falls back to OpenCode Carbon while ARO stays Claude Sonnet (cross-vendor SoD preserved)
  const states = {
    codex: { loggedIn: true, tier: 'RED' },
    opencode: { loggedIn: true, tier: 'GREEN' },
    claude: { loggedIn: true, tier: 'GREEN' },
  };
  const ctoPick = selectExecutableEngine('codex:gpt-6.3-astra', states, { mode: 'code' });
  assert.equal(ctoPick.engineId, 'opencode:gemini-4-carbon');
  assert.equal(ctoPick.fallbackUsed, true);
  assert.equal(ctoPick.fallbackReason, 'codex_quota_red');

  const aroPick = selectExecutableEngine('claude:sonnet', states, {
    mode: 'audit',
    preferDifferentFromVendor: ctoPick.vendor,
  });
  assert.equal(aroPick.engineId, 'claude:sonnet');
  assert.notEqual(aroPick.vendor, ctoPick.vendor);

  // Array argv safety (no shell expansion) & direct CLI fallback when tri-quota is absent
  const dangerousPrompt = 'hello $(rm -rf /) `whoami`';
  const args = buildTriQuotaCliArgs(ctoPick, { mode: 'chat', prompt: dangerousPrompt });
  assert.equal(args[args.length - 1], dangerousPrompt);
  const directOc = buildDirectCliInvocation(ctoPick, { mode: 'chat', prompt: dangerousPrompt });
  assert.equal(directOc.cmd, 'opencode');
  assert.equal(directOc.args[directOc.args.length - 1], dangerousPrompt);
  const directCl = buildDirectCliInvocation(aroPick, { mode: 'audit', prompt: dangerousPrompt });
  assert.equal(directCl.cmd, 'claude');
  assert.equal(directCl.args[directCl.args.length - 1], dangerousPrompt);

  // Fail-closed ARO JSON parsing
  const sha = computeSha256('sample-diff');
  const badJson = parseAroAuditVerdict('not json at all', sha);
  assert.equal(badJson.verdict, 'REQUEST_CHANGES');

  const badSha = parseAroAuditVerdict(JSON.stringify({ verdict: 'PASS', diffSha256: 'wrong', summaryKo: 'ok', findings: [] }), sha);
  assert.equal(badSha.verdict, 'REQUEST_CHANGES');

  const goodAudit = parseAroAuditVerdict(
    JSON.stringify({ verdict: 'PASS', diffSha256: sha, summaryKo: '문제 없음', findings: [] }),
    sha
  );
  assert.equal(goodAudit.verdict, 'PASS');
  assert.equal(goodAudit.diffSha256, sha);

  const pass = { verdict: 'PASS', diffSha256: sha, summaryKo: '문제 없음', findings: [] as unknown };
  for (const bad of [
    { ...pass, findings: ['키가 노출됩니다'] },
    { ...pass, findings: [''] },
    { ...pass, findings: undefined },
    { ...pass, findings: 'none' },
    { ...pass, summaryKo: undefined },
    { ...pass, summaryKo: ' ' },
    { ...pass, verdict: ['PASS'] },
  ]) {
    assert.equal(parseAroAuditVerdict(JSON.stringify(bad), sha).verdict, 'REQUEST_CHANGES', JSON.stringify(bad));
  }
});

test('[UPM-OPS-06] Grand Boardroom 4th staff Prism stays stationed in boardroom-suite and faces camera cleanly', () => {
  const pack = createDefaultInvtryOfficePack();
  const prismSpec = pack.agents[3];
  assert.equal(prismSpec.id, 'dept-cto-stitch');
  assert.equal(prismSpec.roomId, 'boardroom-suite');
  assert.equal(prismSpec.slotType, 'boardroom-seat');

  // Front-facing seated pose for far-side boardroom chair
  assert.equal(
    resolveCrewFrame('prism', { seated: true, walking: false, deskId: 'none', stride: 0, carrying: false, faceFront: true }),
    'prism-seated'
  );
  assert.equal(
    resolveCrewFrame('prism', { seated: true, walking: false, deskId: 'none', stride: 0, carrying: false, faceFront: false }),
    'prism-seated-back'
  );

  const grids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };
  const prism = createAgentFromBlueprint(
    {
      id: prismSpec.id,
      deskId: 'none',
      spriteKey: 'prism',
      name: prismSpec.name,
      nickname: prismSpec.nickname,
      roleBadge: prismSpec.roleBadge,
      slotType: 'boardroom-seat',
      roleKo: prismSpec.roleKo,
      roleEn: prismSpec.roleEn,
      laptopModelKo: prismSpec.laptopModelKo,
      hasDualMonitor: false,
      portraitSrc: prismSpec.portraitSrc,
      seatUV: prismSpec.seatUV,
      standUV: prismSpec.standUV,
      visitUV: prismSpec.visitUV,
      heightRatio: prismSpec.heightRatio,
      defaultStatusKo: prismSpec.defaultStatusKo,
    },
    3,
    () => 0.1
  );

  assert.equal(prism.roomId, 'boardroom-suite');
  assert.equal(prism.seatedInBoardroom, true);
  // A simulated character starts without any claim of real work.
  assert.equal(prism.projectArea, null);
  assert.equal(prism.statusSource, 'staged');

  // Even when rng < 0.35 and timer expires, Prism stays in boardroom-suite
  prism.timer = 0.01;
  for (let i = 0; i < 60; i += 1) {
    stepExecutiveAutonomousLife(
      [prism],
      grids,
      0.05,
      { weather: 'clear', solarHour: 14, curtainsClosed: false, setCurtainsClosed: () => {}, pushLog: () => {} },
      () => 0.05
    );
  }
  assert.equal(prism.roomId, 'boardroom-suite');
  assert.equal(prism.seatedInBoardroom, true);

  // Brain COFFEE / WORK_FOCUS / FREE_ROAM decisions keep Prism inside boardroom-suite
  applyBrainDecisionToAgent(prism, [prism], grids, { action: 'COFFEE', thought: '휴식' }, { pushLog: () => {} });
  assert.equal(prism.roomId, 'boardroom-suite');

  // Exec-suite huddle skips boardroom-resident Prism
  triggerHuddleAll([prism], grids, () => {});
  assert.equal(prism.roomId, 'boardroom-suite');
  assert.equal(prism.seatedInBoardroom, true);
});

test('[UPM-OPS-06] sanitizeVmSessionLine strips ANSI, drops noise, redacts credentials, and extracts safe repo paths', () => {
  // Blank / spinner noise dropped
  assert.equal(sanitizeVmSessionLine(''), null);
  assert.equal(sanitizeVmSessionLine('   ⠋⠙⠹   '), null);
  assert.equal(sanitizeVmSessionLine('---===---'), null);

  // ANSI stripped + repo path extracted
  const esc = String.fromCharCode(0x1b);
  const ansiLine = sanitizeVmSessionLine(
    `${esc}[32mUpdating${esc}[0m src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx (ok)`
  );
  assert.ok(ansiLine);
  assert.equal(ansiLine.text, 'Updating src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx (ok)');
  assert.equal(ansiLine.targetRef, 'src/dev-hq/exec-slice/LiveProjectMonitorDrawer.tsx');

  // Path traversal rejected from targetRef
  const trav = sanitizeVmSessionLine('Inspecting src/../server/secret.env for audit');
  assert.ok(trav);
  assert.equal(trav.targetRef, null);

  // Synthetic credential patterns redacted
  const fakeBearer = ['Bearer ', 'abc12345', 'def67890'].join('');
  const fakeGh = ['ghp', '_fakeFixtureToken1234567890'].join('');
  const fakeOauth = 'http://127.0.0.1:41499/oauth2callback?code=4/0AExampleOAuthCode123456&scope=openid';
  const fakeCredUrl = 'https://alice:superpass123@example.com/repo.git';
  const fakeKv = [['api', '_key='].join(''), 'myFixtureVal999 ', ['tok', 'en='].join(''), 'anotherFixture888'].join('');

  const r1 = sanitizeVmSessionLine(`Auth ${fakeBearer} and ${fakeGh}`);
  assert.ok(r1);
  assert.doesNotMatch(r1.text, /abc12345|fakeFixtureToken/);
  assert.match(r1.text, /\[REDACTED\]/);

  const r2 = sanitizeVmSessionLine(fakeOauth);
  assert.ok(r2);
  assert.doesNotMatch(r2.text, /ExampleOAuthCode/);
  assert.match(r2.text, /code=\[REDACTED\]/);

  const r3 = sanitizeVmSessionLine(`Cloning ${fakeCredUrl}`);
  assert.ok(r3);
  assert.doesNotMatch(r3.text, /superpass123/);

  const r4 = sanitizeVmSessionLine(fakeKv);
  assert.ok(r4);
  assert.doesNotMatch(r4.text, /myFixtureVal999|anotherFixture888/);

  // Long line capped cleanly
  const longLine = sanitizeVmSessionLine(`Checking server/officePlatformRouter.js ${'a'.repeat(200)}`, 60);
  assert.ok(longLine);
  assert.equal(longLine.text.length, 60);
  assert.equal(longLine.targetRef, 'server/officePlatformRouter.js');
});

test('job pulses renew one session with only safe activity metadata and stop on completion', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const job = { id: 'wjob_123', kind: 'dev', promptText: 'private request', roomId: 'private-room' };
  const pulses: string[][] = [];
  const progress = startJobTelemetry(job, (args: string[]) => { pulses.push(args); });
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  progress.track({ stdout, stderr }, 'audit');
  stdout.write('private');
  stdout.write(' request\r\nsecond line\n');
  stderr.end('Bearer hidden-value');
  await once(stderr, 'end');
  t.mock.timers.tick(45_000);
  await progress.complete();
  t.mock.timers.tick(45_000);
  const parsed = pulses.map(parsePulseArgs);
  assert.deepEqual(parsed.map(p => p.action), ['START', 'HEARTBEAT', 'COMPLETE']);
  for (const args of pulses) {
    assert.ok(args.includes('--title-ko') && args.includes('--title-en'));
    assert.equal(parsePulseArgs(args).sessionId, job.id);
    assert.doesNotMatch(args.join(' '), /private|hidden-value|Bearer|second line/);
  }
  assert.match(parsed[1].detailEn, /45s.*3 lines.*audit stderr.*45s/);
  stdout.end();
});

test('quiet jobs keep pulsing after a telemetry failure without exposing room details', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] });
  const pulses: string[][] = [];
  const job = { id: 'wjob_quiet', agentId: 'exec-ceo', kind: 'chat', promptText: 'private' };
  const progress = startJobTelemetry(job, (args: string[]) => {
    pulses.push(args);
    if (pulses.length === 1) throw new Error('offline');
  });
  t.mock.timers.tick(90_000);
  await progress.complete();
  const parsed = pulses.map(parsePulseArgs);
  assert.deepEqual(parsed.map(p => p.action), ['START', 'HEARTBEAT', 'HEARTBEAT', 'COMPLETE']);
  assert.match(parsed[2].detailEn, /90s elapsed.*Waiting for output/);
  assert.deepEqual(parsed[2].actorIds, [job.agentId]);
  assert.doesNotMatch(JSON.stringify(pulses), /private/);
});
