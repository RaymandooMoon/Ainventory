import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OPTIONAL_CLOUD_RUN_SECRETS,
  resolveCloudRunSecretBindings,
} from '../../scripts/resolve-cloud-run-secrets.mjs';

const APPLE_ENVS = ['APPLE_CLIENT_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'];

test('Apple sign-in and revocation secrets are optional Cloud Run bindings', () => {
  const envs = OPTIONAL_CLOUD_RUN_SECRETS.map((s) => s.envName);
  for (const env of APPLE_ENVS) {
    assert.ok(envs.includes(env), `${env} should be an optional Cloud Run secret`);
  }
});

test('Apple secrets bind once their Secret Manager entries have an enabled version', () => {
  const result = resolveCloudRunSecretBindings({
    enabledSecretNames: APPLE_ENVS.map((env) => `AINVENTORY_${env}`),
  });
  const spec = JSON.stringify(result);
  for (const env of APPLE_ENVS) {
    assert.ok(spec.includes(`${env}=AINVENTORY_${env}:latest`), `${env} binding missing`);
  }
});

test('Apple secrets are not bound before they exist', () => {
  const spec = JSON.stringify(resolveCloudRunSecretBindings({ enabledSecretNames: [] }));
  for (const env of APPLE_ENVS) {
    assert.ok(!spec.includes(`${env}=`), `${env} should not bind yet`);
  }
});
