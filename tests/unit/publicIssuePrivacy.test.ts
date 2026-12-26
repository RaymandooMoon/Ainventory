import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { PUBLIC_APP_TABS, buildAutoPrMarkdown, buildIssueMarkdown, runTriageBatch } from '../../scripts/cbt-triage-batch.mjs';
import { runApprovedDevPipeline } from '../../scripts/cbt-approved-dev-runner.mjs';

// Every call is mocked; the value only has to be present.
const UNUSED = 'mock';

// The repository, its issues, its pull requests and its Actions logs are public.
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const PRIVATE = /PRIVATE|private-|sig=|tester@example/;

const report = {
  aiProcessingConsent: true,
  id: 12,
  userEmail: 'tester@example.com',
  userDisplayName: 'PRIVATE-NAME',
  category: 'bug',
  severity: 'high',
  message: 'PRIVATE-WORDS 버튼이 겹쳐요 src/private-file.ts',
  route: '/app?invite=PRIVATE-TOKEN#closet',
  viewport: '393x852',
  deviceInfo: 'PRIVATE-DEVICE',
  appVersion: '0.1.0-cbt',
  diagnostics: { consoleErrors: ['PRIVATE-CONSOLE'] },
  screenshotSignedUrl: 'https://ainvtry.com/api/admin/cbt-feedback/12/screenshot?exp=1&sig=abc',
  attachmentSignedUrls: ['https://ainvtry.com/api/admin/cbt-feedback/12/screenshot?att=0&exp=1&sig=def'],
  triageBucket: 'agent_auto',
  triageSummary: 'PRIVATE-SUMMARY',
  triageRecommendation: 'PRIVATE-RECOMMENDATION',
  triagePlan: {
    rootCauseKo: 'PRIVATE-CAUSE',
    proposedFixKo: 'PRIVATE-FIX',
    implementationSteps: ['PRIVATE-STEP'],
    targetFiles: ['src/components/WardrobeView.jsx', 'src/private-file.ts'],
    riskLevel: 'low',
  },
  founderNote: 'PRIVATE-NOTE',
  approvalStatus: 'approved',
  githubIssueUrl: null as string | null,
};

function tempDir(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'public-issue-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(args: string[], env: Record<string, string>) {
  return new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: REPO_ROOT,
      env: { PATH: String(process.env.PATH), HOME: String(process.env.HOME), ...env },
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('close', (code) => resolve({ code, output }));
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const gemini = (answer: unknown) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });

// Without this list no automatic patch is pushed.
process.env.PRIVATE_NAMES = 'Hong Gil-dong';

describe('CBT reports on GitHub', () => {
  test('the issue holds number, category, severity, route, version and real files only', () => {
    const body = buildIssueMarkdown(report, {
      bucket: 'agent_auto',
      suspectedFiles: ['src/components/WardrobeView.jsx', 'src/private-file.ts'],
    });
    assert.doesNotMatch(body, PRIVATE);
    for (const shown of ['#12', '`bug`', '`high`', '`/app#closet`', '`0.1.0-cbt`', 'WardrobeView.jsx']) {
      assert.ok(body.includes(shown), shown);
    }
    const typed = buildIssueMarkdown({ ...report, route: '/홍길동 010-0000', appVersion: 'my name is' }, { bucket: 'agent_auto' });
    assert.doesNotMatch(typed, /홍길동|010|my name/);
    // Words that look like a path or a version are still the member's words.
    for (const [route, shown] of [
      ['/app/jane-roe', '–'], ['/jane#closet', '–'], ['/app/invite/abc', '–'], ['/app#jane-roe', '/app'],
      ['/app/calendar/', '/app/calendar'], ['/', '/'], ['/dev-office#dev-hq:x', '/dev-office'],
    ]) {
      assert.ok(buildIssueMarkdown({ ...report, route }, { bucket: 'agent_auto' }).includes(`| \`${shown}\` |`), route);
    }
    for (const appVersion of ['jane-roe', '0.1.0-jane', '010-1234-5678', '6b5a8df', '0.1.0 cbt']) {
      assert.ok(!buildIssueMarkdown({ ...report, appVersion }, { bucket: 'agent_auto' }).includes(appVersion), appVersion);
    }
    // The list must follow the app's own tabs.
    const app = fs.readFileSync(path.join(REPO_ROOT, 'src/App.jsx'), 'utf8');
    const tabs = [...(/const FLOATING_TABS = \[([\s\S]*?)\];/.exec(app)?.[1] || '').matchAll(/key: '([a-z-]+)'/g)].map((m) => m[1]);
    assert.deepEqual([...PUBLIC_APP_TABS], [...tabs, 'admin']);
    assert.doesNotMatch(buildAutoPrMarkdown(12, 'Closes #888'), PRIVATE);
    assert.match(buildAutoPrMarkdown(12, 'Closes #888'), /^Closes #888$/m);
  });

  test('the created issue keeps the title marker and labels, while the digest data keeps the full report', async () => {
    let posted = { title: '', body: '', labels: [] as string[] };
    const result = await runTriageBatch({
      apiBaseUrl: 'https://ainvtry.com',
      batchApiToken: UNUSED,
      geminiApiKey: '',
      githubToken: UNUSED,
      githubRepository: 'o/r',
      enableAutoPr: false,
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        if (String(url).includes('/batch')) return json({ ok: true, reports: [report] });
        if (String(url).endsWith('/issues')) {
          posted = JSON.parse(String(init?.body));
          return json({ number: 888, html_url: 'https://github.com/o/r/issues/888' }, 201);
        }
        return json({ ok: true });
      }) as typeof fetch,
    });
    assert.doesNotMatch(JSON.stringify(posted), PRIVATE);
    // Same pattern as the "Resolve approved CBT report ID" step.
    assert.equal(/.*\[CBT #([0-9]+)\].*/.exec(posted.title)?.[1], '12');
    assert.deepEqual(posted.labels, ['cbt-feedback', 'triage:agent-auto']);
    assert.equal(result.agentAutoItems[0].message, report.message);
    assert.equal(result.agentAutoItems[0].userDisplayName, report.userDisplayName);
  });

  test('the approved fix keeps the report out of commits, PR, merge title and comment, and in the owner e-mail', async (t) => {
    const dir = tempDir(t);
    const origin = path.join(dir, 'origin.git');
    const repoRoot = path.join(dir, 'work');
    const file = 'src/components/Demo.tsx';
    execFileSync('git', ['init', '-q', '--bare', origin]);
    execFileSync('git', ['init', '-q', '-b', 'main', repoRoot]);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    fs.mkdirSync(path.join(repoRoot, 'src/components'), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, file), "export const A = 'old';\n");
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'base');
    git('remote', 'add', 'origin', origin);

    const github: string[] = [];
    const stored: string[] = [];
    let email = '';
    const outcome = await runApprovedDevPipeline({
      repoRoot,
      report: { ...report, githubIssueUrl: 'https://github.com/o/r/issues/888', triagePlan: { ...report.triagePlan, targetFiles: [file] } },
      approvalMode: 'auto_deploy',
      founderNote: 'PRIVATE-NOTE',
      batchApiToken: UNUSED,
      geminiApiKey: UNUSED,
      githubToken: UNUSED,
      githubRepository: 'o/r',
      resendApiKey: UNUSED,
      toEmail: 'owner@example.com',
      runVerificationGate: () => ({ ok: true, failedStep: null, errorOutput: '' }),
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        const target = String(url);
        const body = String(init?.body || '');
        if (target.endsWith('/api/admin/cbt-feedback/12')) {
          return json({ ok: true, report: { id: 12, aiProcessingConsent: true } });
        }
        if (target.includes('generativelanguage')) {
          return json(gemini({
            files: [file],
            canImplement: true,
            summaryKo: 'PRIVATE-SUMMARY',
            commitMessage: 'fix(cbt): PRIVATE-WORDS',
            edits: [{ file, find: "'old'", replace: "'new'" }],
          }));
        }
        if (target.includes('api.github.com')) {
          github.push(body);
          if (target.endsWith('/pulls')) return json({ number: 99, html_url: 'https://github.com/o/r/pull/99' }, 201);
          return json({ merged: true, sha: 'a'.repeat(40) });
        }
        if (target.includes('resend')) email = body;
        if (target.endsWith('/triage')) stored.push(body);
        return json({ ok: true });
      }) as typeof fetch,
    });

    // The deploy jobs run after this step, so a merge must not read as deployed anywhere.
    assert.equal(outcome.status, 'merged');
    assert.equal(outcome.merged, true);
    // On GitHub the run adds its own link.
    const { workflowRunUrl: _runLink, ...lastState } = JSON.parse(stored[stored.length - 1]);
    assert.deepEqual(lastState, {
      status: 'in_progress',
      approvalStatus: 'running',
      githubPrUrl: 'https://github.com/o/r/pull/99',
    });
    assert.match(JSON.parse(email).subject, /병합 완료 \(배포 확인 전\)/);
    assert.match(github[2], /배포는 아직 확인되지 않았습니다/);
    assert.equal(github.length, 4, 'PR, merge, comment, close');
    assert.equal(JSON.parse(github[1]).sha, git('rev-parse', 'antigravity/cbt-12').trim(), 'merges only the checked commit');
    assert.doesNotMatch(github.join('\n'), PRIVATE);
    assert.match(github[0], /Closes #888/);
    assert.doesNotMatch(git('log', '--format=%B', 'antigravity/cbt-12'), PRIVATE);
    assert.match(email, /PRIVATE-SUMMARY/);
  });

  test('an approved fix that copies the note is not pushed; only the owner e-mail says why', async (t) => {
    const dir = tempDir(t);
    const origin = path.join(dir, 'origin.git');
    const repoRoot = path.join(dir, 'work');
    const file = 'src/components/Demo.tsx';
    execFileSync('git', ['init', '-q', '--bare', origin]);
    execFileSync('git', ['init', '-q', '-b', 'main', repoRoot]);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    fs.mkdirSync(path.join(repoRoot, 'src/components'), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, file), "export const A = 'old';\n");
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'base');
    git('remote', 'add', 'origin', origin);

    const calls: string[] = [];
    let email = '';
    const outcome = await runApprovedDevPipeline({
      repoRoot,
      report: { ...report, triagePlan: { ...report.triagePlan, targetFiles: [file] }, founderNote: '다음 달 발표 전까지 이 화면을 꼭 바꿔 주세요' },
      approvalMode: 'auto_deploy',
      batchApiToken: UNUSED,
      geminiApiKey: UNUSED,
      githubToken: UNUSED,
      githubRepository: 'o/r',
      resendApiKey: UNUSED,
      toEmail: 'owner@example.com',
      runVerificationGate: () => ({ ok: true, failedStep: null, errorOutput: '' }),
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        calls.push(String(url));
        if (String(url).endsWith('/api/admin/cbt-feedback/12')) {
          return json({ ok: true, report: { id: 12, aiProcessingConsent: true } });
        }
        if (String(url).includes('generativelanguage')) {
          return json(gemini({
            files: [file],
            canImplement: true,
            edits: [{ file, find: "'old';", replace: "'new'; // 다음 달 발표 전까지 이 화면을 꼭 바꿔" }],
          }));
        }
        if (String(url).includes('resend')) email = String(init?.body || '');
        return json({ ok: true });
      }) as typeof fetch,
    });

    assert.equal(outcome.status, 'failed');
    assert.ok(!calls.some((url) => url.includes('api.github.com')));
    assert.equal(execFileSync('git', ['branch', '--list'], { cwd: origin, encoding: 'utf8' }), '');
    assert.equal(git('status', '--porcelain'), '');
    assert.match(email, /공개 저장소에 올릴 수 없는/);
    assert.doesNotMatch(String(outcome.publicReason), /발표/);
  });

  test('an automatic fix that names the tester is not pushed; the digest says why', async (t) => {
    const dir = tempDir(t);
    const origin = path.join(dir, 'origin.git');
    const repo = path.join(dir, 'work');
    const file = 'src/components/WardrobeView.jsx';
    const write = (name: string, text: string, mode?: number) => {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), text, { mode });
    };
    execFileSync('git', ['init', '-q', '--bare', origin]);
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
    // The script works on the repository it lies in, so it runs from a copy.
    for (const name of ['cbt-triage-batch.mjs', 'public-text-guard.mjs']) {
      write(`work/scripts/${name}`, fs.readFileSync(path.join(REPO_ROOT, 'scripts', name), 'utf8'));
    }
    write(`work/${file}`, "export const A = 'old';\n");
    write('bin/npm', '#!/bin/sh\nexit 0\n', 0o755);
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'base');
    git('remote', 'add', 'origin', origin);
    write('run.mjs', `
      import { runTriageBatch } from ${JSON.stringify(path.join(repo, 'scripts/cbt-triage-batch.mjs'))};
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
      const unused = '${UNUSED}';
      for (const comment of ['', ' // 가나다님 제보']) {
        const result = await runTriageBatch({
          apiBaseUrl: 'https://ainvtry.com', batchApiToken: unused, geminiApiKey: unused, githubToken: unused,
          githubRepository: 'o/r', enableAutoPr: true,
          fetchImpl: async (url) => {
            if (String(url).includes('/batch')) return json({ ok: true, reports: [${JSON.stringify({
              ...report,
              id: 0,
              userDisplayName: '가나다',
              githubIssueUrl: 'https://github.com/o/r/issues/888',
              triagePlan: { ...report.triagePlan, targetFiles: [file] },
            })}].map((r) => ({ ...r, id: comment ? 14 : 13 })) });
            if (String(url).endsWith('/api/admin/cbt-feedback/13') || String(url).endsWith('/api/admin/cbt-feedback/14')) {
              return json({ ok: true, report: { id: comment ? 14 : 13, aiProcessingConsent: true } });
            }
            if (String(url).includes('generativelanguage')) {
              return json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ canFix: true, edits: [{ file: '${file}', find: "'old';", replace: "'new';" + comment }] }) }] } }] });
            }
            return json({ ok: true, html_url: 'https://github.com/o/r/pull/99' });
          },
        });
        console.log(JSON.stringify([...result.prItems, ...result.agentAutoItems].map((i) => [i.id, i.githubPrUrl, i.triageRecommendation])));
      }`);
    const { code, output } = await run([path.join(dir, 'run.mjs')], { PATH: `${dir}/bin:${process.env.PATH}`, PRIVATE_NAMES: 'Hong Gil-dong' });
    assert.equal(code, 0, output);
    assert.match(output, /\[\[13,"https:\/\/github\.com\/o\/r\/pull\/99","PRIVATE-RECOMMENDATION"\]/);
    assert.match(output, /\[\[14,null,"PRIVATE-RECOMMENDATION 공개 저장소에 올릴 수 없는/);
    assert.match(output, /#14 was not pushed: private_text_in_patch/);
    assert.equal(execFileSync('git', ['branch', '--format=%(refname:short)'], { cwd: origin, encoding: 'utf8' }).trim(), 'fix/cbt-13');
    assert.equal(git('status', '--porcelain'), '');
  });

  test('a held fix prints no quoted reason in the log or the step summary', async (t) => {
    const dir = tempDir(t);
    const stub = path.join(dir, 'fetch.mjs');
    const fixture = path.join(dir, 'report.json');
    const summary = path.join(dir, 'summary.md');
    const answer = JSON.stringify(gemini({ files: ['src/components/WardrobeView.jsx'], canImplement: false, reasonKo: 'PRIVATE-WORDS' }));
    fs.writeFileSync(stub, `globalThis.fetch = async () => new Response(${JSON.stringify(answer)}, { status: 200 });`);
    fs.writeFileSync(fixture, JSON.stringify(report));
    const outPath = path.join(dir, 'out.json');
    const { code, output } = await run(
      ['--import', stub, 'scripts/cbt-approved-dev-runner.mjs', '--fixture', fixture, '--dry-run', '--out', outPath],
      { GEMINI_API_KEY: UNUSED, GITHUB_STEP_SUMMARY: summary }
    );
    assert.equal(code, 1, 'a failed fix is a red run');
    assert.match(JSON.parse(fs.readFileSync(outPath, 'utf8')).failureReason, /PRIVATE-WORDS/);
    assert.match(output, /Report #12 -> status=failed/);
    assert.doesNotMatch(output + fs.readFileSync(summary, 'utf8'), PRIVATE);
  });

  test('a real run that fails is red, a report that is not approved is only skipped', async (t) => {
    const dir = tempDir(t);
    const stub = path.join(dir, 'fetch.mjs');
    const fixture = path.join(dir, 'report.json');
    const answer = JSON.stringify(gemini({ files: ['src/components/WardrobeView.jsx'], canImplement: false, reasonKo: 'PRIVATE-WORDS' }));
    fs.writeFileSync(stub, `globalThis.fetch = async () => new Response(${JSON.stringify(answer)}, { status: 200 });`);
    for (const [approvalStatus, code, status] of [['approved', 1, 'failed'], ['pending', 0, 'skipped_unapproved']] as const) {
      fs.writeFileSync(fixture, JSON.stringify({ ...report, approvalStatus }));
      const result = await run(['--import', stub, 'scripts/cbt-approved-dev-runner.mjs', '--fixture', fixture], { GEMINI_API_KEY: UNUSED });
      assert.match(result.output, new RegExp(`status=${status}`));
      assert.equal(result.code, code, status);
      assert.doesNotMatch(result.output, PRIVATE);
    }
  });

  test('the digest log and step summary leave out the subject, which quotes the report', async (t) => {
    const dir = tempDir(t);
    const input = path.join(dir, 'in.json');
    const summary = path.join(dir, 'summary.md');
    const html = path.join(dir, 'out.html');
    fs.writeFileSync(input, JSON.stringify({ mode: 'instant', dateKst: '2026-12-02', founderItems: [report], agentAutoItems: [], prItems: [] }));
    const { code, output } = await run(
      ['scripts/cbt-daily-digest.mjs', '--in', input, '--out-html', html, '--dry-run'],
      { CBT_FOUNDER_EMAIL: 'tester@example.com', GITHUB_STEP_SUMMARY: summary }
    );
    assert.equal(code, 0, output);
    assert.match(fs.readFileSync(html, 'utf8'), /PRIVATE/);
    assert.doesNotMatch(output + fs.readFileSync(summary, 'utf8'), PRIVATE);
  });
});

describe('approved AIN Talk directives on GitHub', () => {
  async function runDirective(t: TestContext, replyStatus: number) {
    const dir = tempDir(t);
    const ghLog = path.join(dir, 'gh.log');
    fs.writeFileSync(path.join(dir, 'gh'), `#!/bin/sh\nprintf '%s\\n' "$@" >> '${ghLog}'\n[ "$2" = list ] && echo '[]'\nexit 0\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    let reply = '';
    const server = createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') {
        res.end(JSON.stringify({ ok: true, count: 1, directives: [{ id: 7, roomId: 'private-room', bodyKo: 'PRIVATE-DIRECTIVE', chairmanNote: 'PRIVATE-NOTE' }] }));
        return;
      }
      for await (const chunk of req) reply += chunk;
      res.statusCode = replyStatus;
      res.end(JSON.stringify({ ok: replyStatus === 201, messageId: 9, outcome: 'completed', emailDispatched: true, echoed: reply }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const result = await run(
      ['scripts/ain-talk-approved-dev-runner.mjs', '--directive-id', '7'],
      {
        PATH: `${dir}:${process.env.PATH}`,
        DEV_HQ_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        DEV_HQ_AGENT_TELEMETRY_TOKEN: 'mock',
      }
    );
    return { ...result, reply, gh: fs.readFileSync(ghLog, 'utf8') };
  }

  test('issue and log carry the number only; the reply keeps the text', async (t) => {
    const { code, output, reply, gh } = await runDirective(t, 201);
    assert.equal(code, 0, output);
    assert.match(gh, /\[AIN-Talk #7\]/);
    assert.doesNotMatch(gh + output, PRIVATE);
    assert.match(output, /\{"ok":true,"messageId":9,"directiveIds":\[7\],"outcome":"completed","emailDispatched":true\}/);
    assert.match(reply, /private-room.*PRIVATE-DIRECTIVE.*PRIVATE-NOTE/);
  });

  test('a failed reply does not print the reply text', async (t) => {
    const { code, output } = await runDirective(t, 500);
    assert.equal(code, 1);
    assert.match(output, /AIN Talk reply failed/);
    assert.doesNotMatch(output, PRIVATE);
  });
});

test('workflows neither print the owner note as a step env value nor publish the digest preview', () => {
  const read = (name: string) => fs.readFileSync(path.join(REPO_ROOT, '.github/workflows', name), 'utf8');
  for (const [name, input] of [
    ['ain-talk-approved-dev-deploy.yml', 'chairman_note'],
    ['cbt-approved-dev-deploy.yml', 'founder_note'],
  ]) {
    const yml = read(name);
    assert.ok(!yml.includes(input), name);
  }
  assert.doesNotMatch(read('cbt-daily-triage.yml'), /upload-artifact/);
  assert.doesNotMatch(read('ain-talk-directive-monitor.yml'), /dir\.(?:bodyKo|roomId)/);
  assert.doesNotMatch(read('founder-briefing.yml'), /upload-artifact/);
  assert.doesNotMatch(read('dev-hq-hourly-ceo-report.yml'), /upload-artifact|cat \/tmp/);
});

test('no workflow puts an issue title or an unmasked recipient address in a printed value', () => {
  const dir = path.join(REPO_ROOT, '.github/workflows');
  for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.yml'))) {
    const yml = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.doesNotMatch(yml, /\$\{\{[^}]*event\.issue\.(?:title|body)/, name);
    // Repository variables are printed as they are; secrets are masked.
    assert.doesNotMatch(yml, /vars\.(?:CBT_FOUNDER_EMAIL|NOTIFY_TO_EMAIL|GMAIL_USER|HQ_OPS_ALERT_EMAIL)/, name);
  }
});

test('the founder mail script logs no title, subject or address', async (t) => {
  const stub = path.join(tempDir(t), 'fetch.mjs');
  for (const status of [200, 422]) {
    fs.writeFileSync(stub, `globalThis.fetch = async () => new Response(JSON.stringify({ id: 'x', message: 'cannot send to tester@example.com' }), { status: ${status} });`);
    const { code, output } = await run(
      ['--import', stub, 'scripts/send-founder-briefing-email.mjs', '--mode', 'critical-alert', '--alert-kind', 'critical_issue', '--issue-number', '5', '--title', 'PRIVATE-TITLE'],
      { RESEND_API_KEY: UNUSED, CBT_FOUNDER_EMAIL: 'tester@example.com' }
    );
    assert.equal(code, status === 200 ? 0 : 1, output);
    assert.match(output, status === 200 ? /Sent kind=critical_issue recipients=1/ : /HTTP 422/);
    assert.doesNotMatch(output, /PRIVATE|tester@/);
  }
});
