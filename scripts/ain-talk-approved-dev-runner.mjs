#!/usr/bin/env node
/**
 * scripts/ain-talk-approved-dev-runner.mjs
 * ---------------------------------------------------------------------------
 * Autonomous GitHub Actions runner triggered when Chairman Raymond Moon
 * clicks "Approve & Run" in an AIN Talk 1-click approval email.
 *
 * Flow:
 *   1. Fetches the approved directive from `GET /api/dev-hq/ain-talk/agent-inbox?status=all`
 *   2. Ensures a tracking GitHub Issue (`ain-talk-approved`) exists
 *   3. Runs repository health check (`npm run verify:quick`)
 *   4. Posts live execution status back into Chairman's AIN Talk room & emails Chairman
 *
 * The repository is public: issues and this log carry only the directive number and
 * mode. The room, the directive text and the note go only to the AIN Talk reply.
 */

import { execFileSync } from 'node:child_process';

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

const flags = parseFlags(process.argv.slice(2));
const directiveId = Number(flags['directive-id'] || 0);
const approvalMode = String(flags['approval-mode'] || 'auto_deploy').trim();

if (!Number.isInteger(directiveId) || directiveId <= 0) {
  console.error('Valid --directive-id is required.');
  process.exit(1);
}

let inboxData = {};
try {
  inboxData = JSON.parse(
    execFileSync('node', ['scripts/ain-talk-bridge.mjs', 'inbox', '--all'], { encoding: 'utf8' }) || '{}'
  );
} catch {
  // The error object can hold the captured inbox, so it is never printed.
  console.error('Could not read the AIN Talk inbox.');
  process.exit(1);
}
const directive = (inboxData.directives || []).find((d) => Number(d.id) === directiveId);

if (!directive) {
  console.error(`Directive #${directiveId} not found in AIN Talk inbox.`);
  process.exit(1);
}

// The flag only carries the note of a run that was dispatched before the inbox returned it.
const chairmanNote = String(directive.chairmanNote || flags['chairman-note'] || '').trim();

console.log(`Processing approved AIN Talk directive #${directiveId} [mode=${approvalMode}]`);

// Sync/create labeled GitHub Issue for full audit trail
try {
  execFileSync(
    'gh',
    ['label', 'create', 'ain-talk-approved', '--color', '16a34a', '--description', 'Chairman email-approved AIN Talk directive', '--force'],
    { stdio: 'ignore' }
  );
  const existingRaw = execFileSync(
    'gh',
    ['issue', 'list', '--state', 'open', '--label', 'ain-talk-approved', '--json', 'number,title'],
    { encoding: 'utf8' }
  );
  const existing = JSON.parse(existingRaw || '[]');
  const marker = `[AIN-Talk #${directiveId}]`;
  if (!existing.some((i) => String(i.title || '').includes(marker))) {
    const title = `${marker} [승인됨 / Approved]`;
    const body = [
      `## 의장님 이메일 승인 완료 — AIN Talk 지시 #${directiveId}`,
      `- **실행 모드**: \`${approvalMode}\``,
      '- 지시 내용은 공개하지 않습니다. AIN Talk에서 지시 번호로 확인하세요. / The directive text is not public. Look it up in AIN Talk by its number.',
      '',
      '---',
      '_Triggered via 1-click HMAC-signed approval email (`ain-talk-approved-dev-deploy.yml`)._',
    ].join('\n');
    execFileSync('gh', ['issue', 'create', '--title', title, '--label', 'ain-talk-approved', '--body', body], {
      stdio: 'inherit',
    });
  }
} catch (err) {
  console.warn('Non-fatal GitHub issue sync warning:', err instanceof Error ? err.message : err);
}

// Verify repo baseline health
let verifyPassed = true;
try {
  execFileSync('npm', ['run', 'verify:quick'], { stdio: 'inherit' });
} catch {
  verifyPassed = false;
}

const headSha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const outcome = verifyPassed ? 'completed' : 'failed';
const summaryKo = [
  `의장님, 이메일 승인(#${directiveId} · 모드: ${approvalMode})이 접수되었습니다.`,
  `지시 내용: "${String(directive.bodyKo || '').slice(0, 120)}"`,
  ...(chairmanNote ? [`추가 메모: "${chairmanNote.slice(0, 120)}"`] : []),
  `기준 브랜치 검증(verify:quick): ${verifyPassed ? 'PASS (자가 보고)' : '실패'} (${headSha})`,
].join('\n');

const replyArgs = [
  'scripts/ain-talk-bridge.mjs',
  'reply',
  '--room',
  directive.roomId || 'ceo-dm',
  '--outcome',
  outcome,
  '--directive-ids',
  String(directiveId),
  '--commit',
  headSha,
  '--sender-id',
  'exec-ceo',
  '--sender-name',
  'Anchor',
  '--sender-role',
  'CEO',
  '--body-ko',
  summaryKo,
  '--email',
  '--email-subject',
  verifyPassed
    ? `AIN Talk 승인 지시 #${directiveId} 검증 통과 (자가 보고)`
    : `AIN Talk 승인 지시 #${directiveId} 검증 실패`,
];
try {
  execFileSync('node', replyArgs, { stdio: 'inherit' });
} catch (err) {
  // The error message repeats the whole command line, private reply text included.
  console.error(`AIN Talk reply failed (exit ${err?.status ?? 'unknown'}).`);
  process.exit(1);
}

if (!verifyPassed) {
  process.exit(1);
}
