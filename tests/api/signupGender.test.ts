import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import {
  getInitialOnboardingGender,
  resolveOnboardingGenderPatch,
} from '../../src/components/onboarding/onboardingBodyEstimate.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-signup-gender-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-signup-gender.db');
const prevMockApple = process.env.ALLOW_MOCK_APPLE_AUTH;
const prevCbtGate = process.env.CBT_INVITE_GATE_ENABLED;
process.env.ALLOW_MOCK_APPLE_AUTH = 'true';
process.env.CBT_INVITE_GATE_ENABLED = 'false';

const [
  { default: express },
  { createApiRouter },
  dbMod,
  cbtGateMod,
  googleOAuthMod,
  rbacMod,
] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/cbtGateService.js'),
  import('../../server/googleOAuthService.js'),
  import('../../server/rbac.js'),
]);

type Stmt = {
  get: (...a: unknown[]) => Promise<unknown>;
};
type DbHandle = {
  prepare: (sql: string) => Stmt;
  transaction: <T>(fn: () => Promise<T>) => Promise<T>;
};
type UserRow = {
  id: number;
  gender: string | null;
  gender_locked: number;
};
type AuthPayload = {
  ok: boolean;
  token: string;
  user: { id: number; gender?: string | null; genderLocked?: boolean };
};

const db = (dbMod as unknown as { default: DbHandle }).default;
const { computeVerificationHash, hashPassword } = dbMod as unknown as {
  computeVerificationHash: (username: string, email: string, nowIso: string) => string;
  hashPassword: (pw: string) => string;
};
const { createEmailOtp } = cbtGateMod as unknown as {
  createEmailOtp: (
    dbHandle: DbHandle,
    opts: { email: string; purpose?: string }
  ) => Promise<{ code: string }>;
};
const { resolveOrCreateGoogleUser } = googleOAuthMod as unknown as {
  resolveOrCreateGoogleUser: (
    dbHandle: DbHandle,
    claims: { sub: string; email: string; email_verified: boolean; name: string },
    opts: {
      hashPassword: (pw: string) => string;
      computeVerificationHash: (username: string, email: string, nowIso: string) => string;
      assignUserRole: (dbHandle: DbHandle, userId: number, role: string) => Promise<unknown>;
      peopleProfile: { gender?: string | null } | null;
    }
  ) => Promise<{ ok: boolean; user?: { id: number } }>;
};
const { assignUserRole } = rbacMod as unknown as {
  assignUserRole: (dbHandle: DbHandle, userId: number, role: string) => Promise<unknown>;
};

async function getUserRow(id: number): Promise<UserRow> {
  return (await db
    .prepare('SELECT id, gender, gender_locked FROM users WHERE id = ?')
    .get(id)) as UserRow;
}

describe('sign-up gender handling across email, Apple, Google, and wizard confirmation', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  const registerEmail = async (email: string, extraBody: Record<string, unknown> = {}) => {
    const otp = await createEmailOtp(db, { email, purpose: 'register' });
    const res = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code: otp.code,
        password: 'TestPassword1!',
        displayName: 'Test Member',
        ...extraBody,
      }),
    });
    assert.equal(res.status, 201);
    return (await res.json()) as AuthPayload;
  };

  before(async () => {
    const app = express();
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server?.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (prevMockApple === undefined) delete process.env.ALLOW_MOCK_APPLE_AUTH;
    else process.env.ALLOW_MOCK_APPLE_AUTH = prevMockApple;
    if (prevCbtGate === undefined) delete process.env.CBT_INVITE_GATE_ENABLED;
    else process.env.CBT_INVITE_GATE_ENABLED = prevCbtGate;
    const mod = dbMod as { closeAndFlushDatabase?: () => void };
    mod.closeAndFlushDatabase?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stores no gender on email sign-up without a tap and leaves wizard asking for a choice', async () => {
    const { token, user } = await registerEmail('no-gender@example.com');
    const row = await getUserRow(user.id);
    assert.equal(row.gender, null);
    assert.equal(Number(row.gender_locked), 0);

    const prefilled = getInitialOnboardingGender(user.gender);
    assert.equal(prefilled, null);
    assert.equal(resolveOnboardingGenderPatch(prefilled, Boolean(prefilled)), null);

    const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const step1Res = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({
        status: 'in_progress',
        currentStep: 'identity_body',
        stepsPatch: { photo_capture: 'manual' },
      }),
    });
    assert.equal(step1Res.status, 200);
    const afterStep1 = await getUserRow(user.id);
    assert.equal(afterStep1.gender, null);
    assert.equal(Number(afterStep1.gender_locked), 0);

    const chosenPatch = resolveOnboardingGenderPatch('male', true);
    assert.deepEqual(chosenPatch, { gender: 'male', lockGender: true });
    if (!chosenPatch) assert.fail('Expected chosen gender patch');
    const step2Res = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({
        status: 'in_progress',
        currentStep: 'closet_seed',
        ...chosenPatch,
        stepsPatch: { identity_body: true },
      }),
    });
    assert.equal(step2Res.status, 200);
    const afterStep2 = await getUserRow(user.id);
    assert.equal(afterStep2.gender, 'male');
    assert.equal(Number(afterStep2.gender_locked), 1);
  });

  it('keeps email sign-up choice unlocked until the wizard step is confirmed', async () => {
    const { token, user } = await registerEmail('picked-female@example.com', { gender: 'female' });
    const row = await getUserRow(user.id);
    assert.equal(row.gender, 'female');
    assert.equal(Number(row.gender_locked), 0);

    const prefilled = getInitialOnboardingGender(user.gender);
    assert.equal(prefilled, 'female');
    assert.equal(resolveOnboardingGenderPatch(prefilled, false), null);

    const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const step1Res = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({
        status: 'in_progress',
        currentStep: 'identity_body',
        stepsPatch: { photo_capture: 'manual' },
      }),
    });
    assert.equal(step1Res.status, 200);
    const beforeConfirm = await getUserRow(user.id);
    assert.equal(beforeConfirm.gender, 'female');
    assert.equal(Number(beforeConfirm.gender_locked), 0);

    const confirmPatch = resolveOnboardingGenderPatch(prefilled, Boolean(prefilled));
    assert.deepEqual(confirmPatch, { gender: 'female', lockGender: true });
    if (!confirmPatch) assert.fail('Expected confirmed gender patch');
    const step2Res = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({
        status: 'in_progress',
        currentStep: 'closet_seed',
        ...confirmPatch,
        stepsPatch: { identity_body: true },
      }),
    });
    assert.equal(step2Res.status, 200);
    const afterConfirm = await getUserRow(user.id);
    assert.equal(afterConfirm.gender, 'female');
    assert.equal(Number(afterConfirm.gender_locked), 1);
  });

  it('stores null instead of male for non-binary or unknown email sign-up gender values', async () => {
    const { user } = await registerEmail('unspecified@example.com', { gender: 'unspecified' });
    const row = await getUserRow(user.id);
    assert.equal(row.gender, null);
    assert.equal(Number(row.gender_locked), 0);
  });

  it('stores no default gender on Apple sign-up', async () => {
    const res = await fetch(`${baseUrl}/api/auth/apple`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appleSub: 'apple-sub-no-gender-test',
        email: 'apple-no-gender@example.com',
        fullName: 'Apple Test',
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as AuthPayload;
    const row = await getUserRow(body.user.id);
    assert.equal(row.gender, null);
    assert.equal(Number(row.gender_locked), 0);
  });

  it('stores no default gender on Google sign-up when People API provides none or other', async () => {
    const opts = { hashPassword, computeVerificationHash, assignUserRole };

    const missing = await resolveOrCreateGoogleUser(
      db,
      {
        sub: 'google-sub-no-gender',
        email: 'google-no-gender@example.com',
        email_verified: true,
        name: 'Google Missing',
      },
      { ...opts, peopleProfile: null }
    );
    assert.equal(missing.ok, true);
    const missingRow = await getUserRow(Number(missing.user?.id));
    assert.equal(missingRow.gender, null);
    assert.equal(Number(missingRow.gender_locked), 0);

    const other = await resolveOrCreateGoogleUser(
      db,
      {
        sub: 'google-sub-other-gender',
        email: 'google-other-gender@example.com',
        email_verified: true,
        name: 'Google Other',
      },
      { ...opts, peopleProfile: { gender: 'other' } }
    );
    assert.equal(other.ok, true);
    const otherRow = await getUserRow(Number(other.user?.id));
    assert.equal(otherRow.gender, null);
    assert.equal(Number(otherRow.gender_locked), 0);

    const chosen = await resolveOrCreateGoogleUser(
      db,
      {
        sub: 'google-sub-female',
        email: 'google-female@example.com',
        email_verified: true,
        name: 'Google Female',
      },
      { ...opts, peopleProfile: { gender: 'female' } }
    );
    assert.equal(chosen.ok, true);
    const chosenRow = await getUserRow(Number(chosen.user?.id));
    assert.equal(chosenRow.gender, 'female');
    assert.equal(Number(chosenRow.gender_locked), 0);
  });
});
