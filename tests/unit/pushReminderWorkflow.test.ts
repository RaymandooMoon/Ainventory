import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowPath = path.join(repoRoot, '.github/workflows/daily-weather-push.yml');
const workflowText = fs.readFileSync(workflowPath, 'utf8');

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

describe('daily-weather-push.yml safety guards', () => {
  it('gates scheduled runs behind PUSH_SCHEDULE_ENABLED == true while allowing manual dispatch', () => {
    assert.match(
      workflowText,
      /^\s*if:\s*github\.event_name\s*==\s*'workflow_dispatch'\s*\|\|\s*vars\.PUSH_SCHEDULE_ENABLED\s*==\s*'true'\s*$/m
    );
    assert.match(workflowText, /EVENT_NAME:\s*\$\{\{\s*github\.event_name\s*\}\}/);
    assert.match(workflowText, /PUSH_SCHEDULE_ENABLED:\s*\$\{\{\s*vars\.PUSH_SCHEDULE_ENABLED\s*\}\}/);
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

  it('passes inputs via env, keeps manual runs on owner, reads VAPID_SUBJECT from secrets first, and keeps ${{ inputs. out of run blocks', () => {
    const runBlocks = extractRunBlocks(workflowText);
    assert.ok(runBlocks.length > 0);
    for (const block of runBlocks) {
      assert.equal(block.includes('${{ inputs.'), false);
      assert.equal(block.includes('${{'), false);
    }
    const combinedRun = runBlocks.join('\n');
    assert.match(combinedRun, /AUDIENCE="all"/);
    assert.match(combinedRun, /AUDIENCE="owner"/);
    assert.match(combinedRun, /PUSH_SCHEDULE_ENABLED.*!=.*"true"/);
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
});
