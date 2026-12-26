import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-onboarding-first-start-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-onboarding-first-start.db');

const [{ default: express }, { createApiRouter }, dbMod, onboardingRoutesMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
  import('../../server/onboardingRoutes.js'),
]);

type Stmt = {
  run: (...a: unknown[]) => Promise<unknown>;
  get: (...a: unknown[]) => Promise<unknown>;
  all: (...a: unknown[]) => Promise<unknown[]>;
};
const db = (dbMod as unknown as { default: { prepare: (sql: string) => Stmt } }).default;

type DemoUser = { id: number; username: string; role: string; defaultCloset: string };
type UserRow = {
  id: number;
  gender: string | null;
  gender_locked: number;
  personal_color: string | null;
  skin_tone_hex: string | null;
  onboarding_status: string;
};
type GarmentOwnerRow = { id: number; owner_user_id: number | null; closet_owner: string };

const PHOTO_1X1_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function getUserRow(id: number): Promise<UserRow> {
  return (await db
    .prepare(
      'SELECT id, gender, gender_locked, personal_color, skin_tone_hex, onboarding_status FROM users WHERE id = ?'
    )
    .get(id)) as UserRow;
}

describe('onboarding first start: saves only what the member chose', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let miniBaseUrl = '';
  let miniServer: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  let miniUser: { id: number; role: string; defaultCloset: string } = {
    id: 0,
    role: 'member',
    defaultCloset: '',
  };
  const analyzerInputs: Array<{ hintGender?: string | null; hintAgeGroup?: string | null }> = [];

  const createMember = async () => {
    const res = await fetch(`${baseUrl}/api/auth/onboarding-demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(res.status, 200);
    return (await res.json()) as { token: string; user: DemoUser };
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

    const miniApp = express();
    miniApp.use(express.json());
    const miniRouter = express.Router();
    onboardingRoutesMod.mountOnboardingRoutes(miniRouter, {
      db,
      saveServerProfileConfig: async () => ({}),
      formatUserPayload: (u: unknown) => u,
      requireStrictUserAuth: (
        req: { user?: { id: number; role: string; defaultCloset: string } },
        _res: unknown,
        next: () => void
      ) => {
        req.user = miniUser;
        next();
      },
      requirePermission: () => (_req: unknown, _res: unknown, next: () => void) => next(),
      resolveAuthorizedClosets: () => ({ ok: true, primaryCloset: miniUser.defaultCloset }),
      resolveManifestSlotAndGlb: () => ({
        slotKey: 'top',
        baseGlb: 'top',
        physicsPreset: 'rigid_fitted',
      }),
      parseGarmentRow: (r: unknown) => r,
      onboardingPhotoAnalyzer: async (input: {
        hintGender?: string | null;
        hintAgeGroup?: string | null;
      }) => {
        analyzerInputs.push({
          hintGender: input.hintGender,
          hintAgeGroup: input.hintAgeGroup,
        });
        return { photoScope: 'face_only', confidence: 0.2 };
      },
    });
    miniApp.use('/api', miniRouter);
    await new Promise<void>((resolve) => {
      miniServer = miniApp.listen(0, '127.0.0.1', () => {
        miniBaseUrl = `http://127.0.0.1:${(miniServer?.address() as AddressInfo).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (miniServer) await new Promise<void>((resolve) => miniServer?.close(() => resolve()));
    const mod = dbMod as { closeAndFlushDatabase?: () => void };
    mod.closeAndFlushDatabase?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('does not invent or lock gender when PATCH /auth/onboarding omits gender', async () => {
    const { token, user } = await createMember();
    const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    const nullRes = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ status: 'in_progress', currentStep: 'closet_seed', lockGender: true }),
    });
    assert.equal(nullRes.status, 200);
    let row = await getUserRow(user.id);
    assert.equal(row.gender, null);
    assert.equal(Number(row.gender_locked), 0);

    await db.prepare("UPDATE users SET gender = 'unspecified', gender_locked = 0 WHERE id = ?").run(user.id);
    const unspecRes = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ lockGender: true }),
    });
    assert.equal(unspecRes.status, 200);
    row = await getUserRow(user.id);
    assert.equal(Number(row.gender_locked), 0);

    await db.prepare("UPDATE users SET gender = 'male', gender_locked = 0 WHERE id = ?").run(user.id);
    const unconfirmedMaleRes = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ lockGender: true }),
    });
    assert.equal(unconfirmedMaleRes.status, 200);
    row = await getUserRow(user.id);
    assert.equal(Number(row.gender_locked), 0);

    const confirmRes = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ gender: 'female', lockGender: true }),
    });
    assert.equal(confirmRes.status, 200);
    row = await getUserRow(user.id);
    assert.equal(row.gender, 'female');
    assert.equal(Number(row.gender_locked), 1);

    const changeLockedRes = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ gender: 'male', lockGender: true }),
    });
    assert.equal(changeLockedRes.status, 403);
  });

  it('accepts analyze-photo with no hintGender when the member has no gender', async () => {
    const { user } = await createMember();
    await db
      .prepare('UPDATE users SET ai_processing_consent_at = ?, gender = NULL, gender_locked = 0 WHERE id = ?')
      .run(new Date().toISOString(), user.id);
    miniUser = { id: user.id, role: user.role, defaultCloset: user.defaultCloset };
    analyzerInputs.length = 0;

    const res = await fetch(`${miniBaseUrl}/api/auth/onboarding/analyze-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl: PHOTO_1X1_PNG, hintAgeGroup: '30s' }),
    });
    assert.equal(res.status, 200);
    assert.equal(analyzerInputs.length, 1);
    assert.equal(analyzerInputs[0]?.hintGender, null);

    const row = await getUserRow(user.id);
    assert.equal(row.gender, null);
    assert.equal(Number(row.gender_locked), 0);
  });

  it('locks gender on /complete only when gender_locked was already 1', async () => {
    const unconfirmed = await createMember();
    await db
      .prepare("UPDATE users SET gender = 'male', gender_locked = 0 WHERE id = ?")
      .run(unconfirmed.user.id);

    const resUnconfirmed = await fetch(`${baseUrl}/api/auth/onboarding/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${unconfirmed.token}` },
      body: JSON.stringify({ stepsPatch: { identity_body: true, closet_seed: 'empty' } }),
    });
    assert.equal(resUnconfirmed.status, 200);
    const rowUnconfirmed = await getUserRow(unconfirmed.user.id);
    assert.equal(rowUnconfirmed.onboarding_status, 'completed');
    assert.equal(Number(rowUnconfirmed.gender_locked), 0);

    const confirmed = await createMember();
    const confirmedAuth = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${confirmed.token}`,
    };
    const lockRes = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: confirmedAuth,
      body: JSON.stringify({ gender: 'female', lockGender: true }),
    });
    assert.equal(lockRes.status, 200);

    const resConfirmed = await fetch(`${baseUrl}/api/auth/onboarding/complete`, {
      method: 'POST',
      headers: confirmedAuth,
      body: JSON.stringify({ stepsPatch: { identity_body: true, closet_seed: 'empty' } }),
    });
    assert.equal(resConfirmed.status, 200);
    const rowConfirmed = await getUserRow(confirmed.user.id);
    assert.equal(rowConfirmed.onboarding_status, 'completed');
    assert.equal(rowConfirmed.gender, 'female');
    assert.equal(Number(rowConfirmed.gender_locked), 1);
  });

  it('keeps personal_color and skin_tone_hex null when step 1 is skipped without season fields', async () => {
    const { token, user } = await createMember();
    const res = await fetch(`${baseUrl}/api/auth/onboarding`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        status: 'in_progress',
        currentStep: 'identity_body',
        stepsPatch: { photo_capture: 'manual' },
      }),
    });
    assert.equal(res.status, 200);
    const row = await getUserRow(user.id);
    assert.equal(row.personal_color, null);
    assert.equal(row.skin_tone_hex, null);
  });

  it('saves starter capsule garments with owner_user_id set to the member', async () => {
    const { token, user } = await createMember();
    const res = await fetch(`${baseUrl}/api/auth/onboarding/starter-capsule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ style: 'business_casual', gender: 'female', personalColor: 'summer_cool' }),
    });
    assert.equal(res.status, 201);

    const garments = (await db
      .prepare('SELECT id, owner_user_id, closet_owner FROM garments WHERE closet_owner = ?')
      .all(user.defaultCloset)) as GarmentOwnerRow[];
    assert.equal(garments.length, 6);
    for (const g of garments) {
      assert.equal(Number(g.owner_user_id), user.id);
    }
  });
});
