import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { buildAutoPrMarkdown, buildIssueMarkdown, runTriageBatch } from '../../scripts/cbt-triage-batch.mjs';
import { runApprovedDevPipeline } from '../../scripts/cbt-approved-dev-runner.mjs';

// Every call is mocked; the value only has to be present.
const UNUSED = 'mock';

// The repository, its issues, its pull requests and its Actions logs are public.
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const PRIVATE = /PRIVATE|private-|sig=|tester@example/;

const report = {
  id: 12,
  userEmail: 'tester@example.com',
  userDisplayName: 'PRIVATE-NAME',
  category: 'bug',
  severity: 'high',
  message: 'PRIVATE-WORDS 버튼이 겹쳐요 src/private-file.ts',
  route: '/app?invite=PRIVATE-TOKEN#closet',
  viewport: '393x852',
  deviceInfo: 'PRIVATE-DEVICE',
  appVersion: '6b5a8df',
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

describe('CBT reports on GitHub', () => {
  test('the issue holds number, category, severity, route, version and real files only', () => {
    const body = buildIssueMarkdown(report, {
      bucket: 'agent_auto',
      suspectedFiles: ['src/components/WardrobeView.jsx', 'src/private-file.ts'],
    });
    assert.doesNotMatch(body, PRIVATE);
    for (const shown of ['#12', '`bug`', '`high`', '`/app#closet`', '`6b5a8df`', 'WardrobeView.jsx']) {
      assert.ok(body.includes(shown), shown);
    }
    const typed = buildIssueMarkdown({ ...report, route: '/홍길동 010-0000', appVersion: 'my name is' }, { bucket: 'agent_auto' });
    assert.doesNotMatch(typed, /홍길동|010|my name/);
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
        return json({ ok: true });
      }) as typeof fetch,
    });

    assert.equal(outcome.status, 'deployed');
    assert.equal(github.length, 4, 'PR, merge, comment, close');
    assert.doesNotMatch(github.join('\n'), PRIVATE);
    assert.match(github[0], /Closes #888/);
    assert.doesNotMatch(git('log', '--format=%B', 'antigravity/cbt-12'), PRIVATE);
    assert.match(email, /PRIVATE-SUMMARY/);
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
    const { output } = await run(
      ['--import', stub, 'scripts/cbt-approved-dev-runner.mjs', '--fixture', fixture, '--dry-run', '--out', outPath],
      { GEMINI_API_KEY: UNUSED, GITHUB_STEP_SUMMARY: summary }
    );
    assert.match(JSON.parse(fs.readFileSync(outPath, 'utf8')).failureReason, /PRIVATE-WORDS/);
    assert.match(output, /Report #12 -> status=failed/);
    assert.doesNotMatch(output + fs.readFileSync(summary, 'utf8'), PRIVATE);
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
        res.end(JSON.stringify({ ok: true, count: 1, directives: [{ id: 7, roomId: 'private-room', bodyKo: 'PRIVATE-DIRECTIVE' }] }));
        return;
      }
      for await (const chunk of req) reply += chunk;
      res.statusCode = replyStatus;
      res.end(JSON.stringify(replyStatus === 201 ? { ok: true } : { echoed: reply }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const result = await run(
      ['scripts/ain-talk-approved-dev-runner.mjs', '--directive-id', '7', '--chairman-note', 'PRIVATE-NOTE'],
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
    assert.ok(!yml.includes(`\${{ inputs.${input}`), name);
    assert.ok(yml.includes(`jq -r '.inputs.${input} // ""' "$GITHUB_EVENT_PATH"`), name);
  }
  assert.doesNotMatch(read('cbt-daily-triage.yml'), /upload-artifact/);
  assert.doesNotMatch(read('ain-talk-directive-monitor.yml'), /dir\.(?:bodyKo|roomId)/);
});
