import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { registerDailyReminderRoutes } from '../../server/dailyReminderRoutes.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowPath = path.join(repoRoot, '.github/workflows/daily-weather-push.yml');
const deployWorkflowPath = path.join(repoRoot, '.github/workflows/deploy-cloud-run.yml');
const schedulerPath = path.join(repoRoot, 'scripts/setup-gcp-scheduler.sh');
const workflowText = fs.readFileSync(workflowPath, 'utf8');
const deployWorkflowText = fs.readFileSync(deployWorkflowPath, 'utf8');
const schedulerText = fs.readFileSync(schedulerPath, 'utf8');

function extractRunBlocks(yaml: string): string[] {
  const lines = yaml.split(/\r?\n/);
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)run:\s*(\|[-+]?|>[-+]?|)(.*)$/.exec(lines[i]);
    if (!match) continue;
    const baseIndent = match[1].length;
    const indicator = match[2];
    const inlineBody = match[3].trim();
    if (!indicator) {
      blocks.push(inlineBody);
      continue;
    }
    const bodyLines: string[] = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (line.trim() === '') {
        bodyLines.push('');
        continue;
      }
      const indent = /^(\s*)/.exec(line)?.[1].length ?? 0;
      if (indent <= baseIndent) break;
      bodyLines.push(line);
    }
    blocks.push(bodyLines.join('\n'));
  }
  return blocks;
}

describe('daily-weather-push.yml and Cloud Scheduler safety guards', () => {
  it('removes the schedule trigger, runs only by hand, and gates the Cloud Scheduler job on exact true', () => {
    assert.match(workflowText, /^\s*workflow_dispatch:\s*$/m);
    assert.doesNotMatch(workflowText, /^\s*schedule:/m);
    assert.doesNotMatch(workflowText, /30 22 \* \* \*/);
    assert.match(workflowText, /^\s*if:\s*github\.event_name\s*==\s*'workflow_dispatch'\s*$/m);

    assert.match(deployWorkflowText, /--timeout=120/);
    const varLines = deployWorkflowText.match(/PUSH_SCHEDULE_ENABLED:\s*\$\{\{\s*vars\.PUSH_SCHEDULE_ENABLED\s*\}\}/g) || [];
    assert.equal(varLines.length, 2);
    assert.match(
      deployWorkflowText,
      /PUSH_SCHEDULE_FLAG="false"\s*\n\s*if \[\[ "\$\{PUSH_SCHEDULE_ENABLED:-\}" == "true" \]\]; then\s*\n\s*PUSH_SCHEDULE_FLAG="true"\s*\n\s*fi/
    );
    assert.match(deployWorkflowText, /\|PUSH_SCHEDULE_ENABLED=\$\{PUSH_SCHEDULE_FLAG\}/);
    assert.match(
      deployWorkflowText,
      /if \[\[ "\$\{PUSH_SCHEDULE_ENABLED:-\}" == "true" \]\]; then\s*\n\s*export PUSH_SCHEDULE_ENABLED="true"\s*\n\s*else\s*\n\s*export PUSH_SCHEDULE_ENABLED="false"\s*\n\s*fi/
    );

    assert.match(
      schedulerText,
      /if \[\[ "\$\{PUSH_SCHEDULE_ENABLED:-\}" == "true" \]\]; then[\s\S]*?"ainventory-daily-weather-push"[\s\S]*?"30 7 \* \* \*"[\s\S]*?"\/api\/ops\/daily-reminders"[\s\S]*?'\{"kind":"daily_weather"\}'[\s\S]*?"120s"[\s\S]*?else[\s\S]*?gcloud scheduler jobs delete "ainventory-daily-weather-push"/
    );
  });

  it('defaults manual dispatch to dry_run true and owner-only audience without an all option', () => {
    assert.match(
      workflowText,
      /dry_run:[\s\S]*?type:\s*boolean[\s\S]*?default:\s*true/
    );
    assert.match(
      workflowText,
      /audience:[\s\S]*?type:\s*choice[\s\S]*?default:\s*'owner'[\s\S]*?options:\s*\n\s*-\s*'owner'(?!\s*\n\s*-\s*'all')/
    );
    assert.equal(/-\s*'all'/.test(workflowText), false);
  });

  it('passes inputs via env, keeps manual runs on owner only, reads VAPID_SUBJECT from secrets first, and keeps ${{ inputs. out of run blocks', () => {
    const runBlocks = extractRunBlocks(workflowText);
    assert.ok(runBlocks.length > 0);
    for (const block of runBlocks) {
      assert.equal(block.includes('${{ inputs.'), false);
      assert.equal(block.includes('${{'), false);
    }
    const combinedRun = runBlocks.join('\n');
    assert.doesNotMatch(combinedRun, /AUDIENCE="all"/);
    assert.match(combinedRun, /AUDIENCE="owner"/);
    assert.match(combinedRun, /--audience "\$\{AUDIENCE\}"/);
    assert.equal(workflowText.includes('INPUT_AUDIENCE'), false);
    assert.equal(combinedRun.includes('INPUT_AUDIENCE'), false);
    assert.match(workflowText, /INPUT_DRY_RUN:\s*\$\{\{\s*inputs\.dry_run\s*\}\}/);
    assert.match(workflowText, /INPUT_KIND:\s*\$\{\{\s*inputs\.kind\s*\}\}/);
    assert.match(
      workflowText,
      /PUSH_TEST_RECIPIENT_EMAIL:\s*\$\{\{\s*secrets\.PUSH_TEST_RECIPIENT_EMAIL\s*\}\}/
    );
    assert.equal(combinedRun.includes('PUSH_TEST_RECIPIENT_EMAIL'), false);
    assert.match(
      workflowText,
      /VAPID_SUBJECT:\s*\$\{\{\s*secrets\.VAPID_SUBJECT\s*\|\|\s*vars\.VAPID_SUBJECT\s*\|\|\s*'mailto:raymond@ainvtry\.com'\s*\}\}/
    );
  });

  it('keeps POST /api/ops/daily-reminders off for TRUE, True, 1, and empty PUSH_SCHEDULE_ENABLED', async () => {
    const opsToken = ['ops', 'workflow', 'unit', 'token'].join('_');
    const envState: Record<string, string | undefined> = {
      OPS_CRON_TOKEN: opsToken,
      VAPID_PUBLIC_KEY: 'unit-pub',
      VAPID_PRIVATE_KEY: 'unit-priv',
      PUSH_SCHEDULE_ENABLED: '',
    };
    const untouchedDb = {
      exec: async () => {},
      prepare: () => {
        throw new Error('DB must not be queried while PUSH_SCHEDULE_ENABLED is not exact true');
      },
    };
    const app = express();
    app.use(express.json());
    const router = express.Router();
    registerDailyReminderRoutes(router, { db: untouchedDb, env: envState });
    app.use('/api', router);
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind test server');
      for (const value of ['TRUE', 'True', '1', '']) {
        envState.PUSH_SCHEDULE_ENABLED = value;
        const res: Response = await fetch(`http://127.0.0.1:${addr.port}/api/ops/daily-reminders`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${opsToken}`,
          },
          body: JSON.stringify({ kind: 'daily_weather' }),
        });
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { ok: true, skipped: true, reason: 'schedule_off' });
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
