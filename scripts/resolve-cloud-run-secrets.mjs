#!/usr/bin/env node
/**
 * scripts/resolve-cloud-run-secrets.mjs
 * ---------------------------------------------------------------------------
 * Resolves the Cloud Run `--set-secrets` specification safely so deployments:
 *   1. Always bind the 9 required core secrets.
 *   2. Automatically preserve any secret bindings already mounted on the live
 *      Cloud Run service (preventing `--set-secrets` from accidentally erasing
 *      `CBT_BATCH_API_TOKEN` or Wave 3-4 secrets added via `gcloud run services update`).
 *   3. Automatically bind optional secrets (starting with `CBT_BATCH_API_TOKEN`)
 *      when an enabled version is detected in GCP Secret Manager or explicitly enabled.
 *   4. Never fail deployment before optional secrets are provisioned.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

export const BASE_CLOUD_RUN_SECRETS = Object.freeze([
  { envName: 'DATABASE_URL', secretName: 'AINVENTORY_DATABASE_URL', version: 'latest' },
  { envName: 'GOOGLE_CLIENT_ID', secretName: 'AINVENTORY_GOOGLE_CLIENT_ID', version: 'latest' },
  { envName: 'GOOGLE_CLIENT_SECRET', secretName: 'AINVENTORY_GOOGLE_CLIENT_SECRET', version: 'latest' },
  { envName: 'OAUTH_STATE_SECRET', secretName: 'AINVENTORY_OAUTH_STATE_SECRET', version: 'latest' },
  { envName: 'GEMINI_API_KEY', secretName: 'AINVENTORY_GEMINI_API_KEY', version: 'latest' },
  { envName: 'GOOGLE_MAPS_API_KEY', secretName: 'AINVENTORY_GOOGLE_MAPS_API_KEY', version: 'latest' },
  { envName: 'RESEND_API_KEY', secretName: 'AINVENTORY_RESEND_API_KEY', version: 'latest' },
  { envName: 'SITE_DEMO_PASSWORD', secretName: 'AINVENTORY_SITE_DEMO_PASSWORD', version: 'latest' },
  { envName: 'ADMIN_INITIAL_PASSWORD', secretName: 'AINVENTORY_ADMIN_INITIAL_PASSWORD', version: 'latest' },
]);

export const OPTIONAL_CLOUD_RUN_SECRETS = Object.freeze([
  { envName: 'CBT_BATCH_API_TOKEN', secretName: 'AINVENTORY_CBT_BATCH_API_TOKEN', version: 'latest' },
  { envName: 'GITHUB_ACTIONS_DISPATCH_TOKEN', secretName: 'AINVENTORY_GITHUB_ACTIONS_DISPATCH_TOKEN', version: 'latest' },
  { envName: 'GITHUB_DEV_BOARD_TOKEN', secretName: 'AINVENTORY_GITHUB_DEV_BOARD_TOKEN', version: 'latest' },
  { envName: 'TOSS_CLIENT_KEY', secretName: 'AINVENTORY_TOSS_CLIENT_KEY', version: 'latest' },
  { envName: 'TOSS_SECRET_KEY', secretName: 'AINVENTORY_TOSS_SECRET_KEY', version: 'latest' },
  { envName: 'PORTONE_STORE_ID', secretName: 'AINVENTORY_PORTONE_STORE_ID', version: 'latest' },
  { envName: 'PORTONE_API_SECRET', secretName: 'AINVENTORY_PORTONE_API_SECRET', version: 'latest' },
  { envName: 'PORTONE_WEBHOOK_SECRET', secretName: 'AINVENTORY_PORTONE_WEBHOOK_SECRET', version: 'latest' },
  { envName: 'APPLE_CLIENT_ID', secretName: 'AINVENTORY_APPLE_CLIENT_ID', version: 'latest' },
  { envName: 'APPLE_TEAM_ID', secretName: 'AINVENTORY_APPLE_TEAM_ID', version: 'latest' },
  { envName: 'APPLE_KEY_ID', secretName: 'AINVENTORY_APPLE_KEY_ID', version: 'latest' },
  { envName: 'APPLE_PRIVATE_KEY', secretName: 'AINVENTORY_APPLE_PRIVATE_KEY', version: 'latest' },
  { envName: 'VAPID_PUBLIC_KEY', secretName: 'AINVENTORY_VAPID_PUBLIC_KEY', version: 'latest' },
  { envName: 'VAPID_PRIVATE_KEY', secretName: 'AINVENTORY_VAPID_PRIVATE_KEY', version: 'latest' },
  { envName: 'DEV_HQ_AGENT_TELEMETRY_TOKEN', secretName: 'AINVENTORY_DEV_HQ_AGENT_TELEMETRY_TOKEN', version: 'latest' },
  { envName: 'DEV_HQ_WORKER_TOKEN', secretName: 'AINVENTORY_DEV_HQ_WORKER_TOKEN', version: 'latest' },
  { envName: 'HQ_OAUTH_STATE_SECRET', secretName: 'AINVENTORY_HQ_OAUTH_STATE_SECRET', version: 'latest' },
  { envName: 'HQ_CREDENTIAL_ENC_KEY', secretName: 'AINVENTORY_HQ_CREDENTIAL_ENC_KEY', version: 'latest' },
  { envName: 'HQ_AUDIT_HASH_SALT', secretName: 'AINVENTORY_HQ_AUDIT_HASH_SALT', version: 'latest' },
  { envName: 'HQ_DO_INTERNAL_SIGNING_KEY', secretName: 'AINVENTORY_HQ_DO_INTERNAL_SIGNING_KEY', version: 'latest' },
  { envName: 'HQ_GITHUB_OAUTH_CLIENT_SECRET', secretName: 'AINVENTORY_HQ_GITHUB_OAUTH_CLIENT_SECRET', version: 'latest' },
  { envName: 'HQ_GOOGLE_OAUTH_CLIENT_SECRET', secretName: 'AINVENTORY_HQ_GOOGLE_OAUTH_CLIENT_SECRET', version: 'latest' },
]);

const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const SECRET_NAME_RE = /^[A-Za-z0-9_-]{1,128}$/;
const VERSION_RE = /^(latest|[0-9]+)$/;

function normalizeSecretBinding(entry) {
  const envName = String(entry?.envName || '').trim();
  const rawSecret = String(entry?.secretName || '').trim();
  const secretName = rawSecret.includes('/secrets/')
    ? rawSecret.split('/secrets/').pop().split('/')[0]
    : rawSecret;
  const version = String(entry?.version || 'latest').trim() || 'latest';

  if (!ENV_NAME_RE.test(envName) || !SECRET_NAME_RE.test(secretName) || !VERSION_RE.test(version)) {
    return null;
  }
  return { envName, secretName, version };
}

/**
 * Extract existing `secretKeyRef` env bindings from `gcloud run services describe --format=json`.
 * @param {unknown} serviceJson
 */
export function extractMountedSecretBindings(serviceJson) {
  if (!serviceJson || typeof serviceJson !== 'object') return [];
  const containers = serviceJson?.spec?.template?.spec?.containers;
  if (!Array.isArray(containers)) return [];

  const bindings = [];
  for (const container of containers) {
    const envs = Array.isArray(container?.env) ? container.env : [];
    for (const envEntry of envs) {
      const secretRef = envEntry?.valueFrom?.secretKeyRef;
      if (!secretRef) continue;
      const normalized = normalizeSecretBinding({
        envName: envEntry?.name,
        secretName: secretRef?.name,
        version: secretRef?.key || 'latest',
      });
      if (normalized) bindings.push(normalized);
    }
  }
  return bindings;
}

/**
 * Merge base, mounted, and detected enabled optional secret bindings cleanly.
 * @param {{
 *   existingServiceJson?: unknown,
 *   enabledSecretNames?: readonly string[],
 *   explicitEnableCbtBatch?: boolean
 * }} [options]
 */
export function resolveCloudRunSecretBindings(options = {}) {
  const byEnv = new Map();
  for (const base of BASE_CLOUD_RUN_SECRETS) {
    byEnv.set(base.envName, base);
  }

  const mounted = extractMountedSecretBindings(options.existingServiceJson);
  const preservedOptional = [];
  for (const entry of mounted) {
    if (!byEnv.has(entry.envName)) {
      byEnv.set(entry.envName, entry);
      preservedOptional.push(entry.envName);
    }
  }

  const enabledSet = new Set(
    (Array.isArray(options.enabledSecretNames) ? options.enabledSecretNames : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean)
  );
  if (options.explicitEnableCbtBatch) {
    enabledSet.add('AINVENTORY_CBT_BATCH_API_TOKEN');
  }

  const addedOptional = [];
  for (const opt of OPTIONAL_CLOUD_RUN_SECRETS) {
    if (!byEnv.has(opt.envName) && enabledSet.has(opt.secretName)) {
      byEnv.set(opt.envName, opt);
      addedOptional.push(opt.envName);
    }
  }

  const bindings = Array.from(byEnv.values());
  const spec = bindings.map((b) => `${b.envName}=${b.secretName}:${b.version}`).join(',');

  return {
    bindings,
    spec,
    cbtBatchBound: byEnv.has('CBT_BATCH_API_TOKEN'),
    preservedOptional,
    addedOptional,
  };
}

function parseArgs(argv) {
  const args = {
    serviceJsonFile: '',
    enabledSecrets: '',
    explicitEnableCbtBatch: false,
    listOptional: false,
    format: 'spec',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--service-json-file' && argv[i + 1]) {
      args.serviceJsonFile = argv[i + 1];
      i += 1;
    } else if (token === '--enabled-secrets' && argv[i + 1]) {
      args.enabledSecrets = argv[i + 1];
      i += 1;
    } else if (token === '--enable-cbt-batch') {
      args.explicitEnableCbtBatch = true;
    } else if (token === '--list-optional') {
      args.listOptional = true;
    } else if (token === '--format' && argv[i + 1]) {
      args.format = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.listOptional) {
    process.stdout.write(`${OPTIONAL_CLOUD_RUN_SECRETS.map((s) => s.secretName).join('\n')}\n`);
    return;
  }

  let existingServiceJson = null;
  if (args.serviceJsonFile && fs.existsSync(args.serviceJsonFile)) {
    const raw = fs.readFileSync(args.serviceJsonFile, 'utf8').trim();
    if (raw) {
      try {
        existingServiceJson = JSON.parse(raw);
      } catch {
        existingServiceJson = null;
      }
    }
  }

  const enabledSecretNames = args.enabledSecrets
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const resolved = resolveCloudRunSecretBindings({
    existingServiceJson,
    enabledSecretNames,
    explicitEnableCbtBatch: args.explicitEnableCbtBatch,
  });

  if (args.format === 'json') {
    process.stdout.write(`${JSON.stringify(resolved, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${resolved.spec}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
