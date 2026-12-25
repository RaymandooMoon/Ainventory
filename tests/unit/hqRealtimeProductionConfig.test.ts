import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveHqRealtimeConfig } from '../../server/hq/hqRealtime.js';

const toml = readFileSync(new URL('../../workers/hq-realtime/wrangler.toml', import.meta.url), 'utf8');

function section(header: string) {
  const block = toml.split(/^(?=\[)/m).find(part => part.startsWith(header + '\n'));
  assert.ok(block, `Missing ${header}`);
  return block;
}

test('[UPM-HQ-03] production uses the custom domain, room binding and HTTPS origins', () => {
  const production = section('[env.production]');
  assert.match(production, /^name = "ainvtry-hq-realtime"$/m);
  assert.match(production, /^workers_dev = false$/m);
  assert.match(production, /^routes = \[\s*\{\s*pattern = "hq-realtime\.ainvtry\.com", custom_domain = true\s*\}\s*\]$/m);
  const binding = section('[[env.production.durable_objects.bindings]]');
  assert.match(binding, /^name = "WORKSPACE_ROOM"$/m);
  assert.match(binding, /^class_name = "WorkspaceRoom"$/m);
  const origins = section('[env.production.vars]').match(/^HQ_REALTIME_ALLOWED_ORIGINS = "([^"]+)"$/m);
  assert.deepEqual(origins?.[1]?.split(','), ['https://hq.ainvtry.com', 'https://ainvtry.com']);
});

test('[UPM-HQ-03] Wrangler never assigns the signing key in configuration', () => {
  assert.ok(!/^[^#\n]*\bHQ_DO_INTERNAL_SIGNING_KEY\b["']?\s*=/m.test(toml));
});

test('[UPM-HQ-03] only confirmed manual runs deploy with the shared GitHub secret', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/deploy-hq-realtime-production.yml', import.meta.url), 'utf8');
  const triggers = workflow.split(/^(?=\S)/m).filter(block => block.startsWith('on:'));
  assert.equal(triggers.length, 1);
  assert.deepEqual(triggers[0]?.match(/^  \S.*$/gm), ['  workflow_dispatch:']);
  assert.doesNotMatch(workflow, /^\s*(push|schedule|workflow_run):/m);
  assert.match(workflow, /inputs\.confirm/);
  assert.match(workflow, /"\$CONFIRM" != "deploy-production"/);
  assert.doesNotMatch(workflow, /openssl\s+rand/);
  assert.match(workflow, /secrets\.HQ_DO_INTERNAL_SIGNING_KEY/);
});

test('[UPM-HQ-03] production resolves secure socket and publisher URLs and rejects HTTP', () => {
  const env = {
    NODE_ENV: 'production',
    HQ_DO_INTERNAL_SIGNING_KEY: 'x'.repeat(40),
    HQ_REALTIME_ORIGIN: 'https://hq-realtime.ainvtry.com',
  };
  const config = resolveHqRealtimeConfig(env);
  assert.equal(config?.socketUrl, 'wss://hq-realtime.ainvtry.com/ws');
  assert.equal(config?.httpOrigin, env.HQ_REALTIME_ORIGIN);
  assert.equal(resolveHqRealtimeConfig({ ...env, HQ_REALTIME_ORIGIN: 'http://hq-realtime.ainvtry.com' }), null);
});

test('[UPM-HQ-03] runbook ends with owner instructions for the edge worker origin', () => {
  const runbook = readFileSync(new URL('../../docs/hq-realtime-production.md', import.meta.url), 'utf8');
  const lastSection = runbook.split(/^## /m).at(-1);
  assert.ok(lastSection);
  assert.equal(lastSection.split(/\r?\n/)[0], '의장님만 하실 일 (Owner-only steps)');
  assert.match(lastSection, /wrangler\.jsonc/);
  assert.match(lastSection, /HQ_REALTIME_ORIGIN/);
});
