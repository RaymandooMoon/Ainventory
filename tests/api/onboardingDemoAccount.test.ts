import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-onboarding-demo-test-'));
process.env.AINVENTORY_DB_PATH = path.join(tmpDir, 'test-onboarding-demo.db');

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

type DemoUser = {
  username?: string;
  role?: string;
  profileCompleted?: boolean;
  onboarding?: { status?: string; currentStep?: string };
};

describe('onboarding_demo account (POST /api/auth/onboarding-demo)', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;

  const enterDemo = async () => {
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
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server?.close(() => resolve()));
    const mod = dbMod as { closeAndFlushDatabase?: () => void };
    mod.closeAndFlushDatabase?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('issues a member session whose onboarding starts unfinished at step 1', async () => {
    const { token, user } = await enterDemo();
    assert.ok(token.length > 10);
    assert.equal(user.username, 'onboarding_demo');
    assert.equal(user.role, 'member');
    assert.equal(user.profileCompleted, false);
    assert.equal(user.onboarding?.status, 'in_progress');
    assert.equal(user.onboarding?.currentStep, 'photo_capture');
  });

  it('resets onboarding and clears starter garments on every demo login', async () => {
    const first = await enterDemo();
    const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${first.token}` };
    const doneRes = await fetch(`${baseUrl}/api/auth/onboarding/complete`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        steps: { photo_capture: 'manual', identity_body: true, closet_seed: 'empty', first_tryon: true },
      }),
    });
    assert.equal(doneRes.status, 200);

    const db = (dbMod as { default: { prepare: (sql: string) => { run: (...a: unknown[]) => unknown; get: (...a: unknown[]) => unknown } } }).default;
    const row = (await db.prepare('SELECT default_closet FROM users WHERE username = ?').get('onboarding_demo')) as {
      default_closet: string;
    };
    await db
      .prepare("INSERT INTO garments (name, category, subcategory, color_name, color_hex, closet_owner, image_url) VALUES ('demo tee', 'top', 'tshirt', 'white', '#FFFFFF', ?, '/seed/x.webp')")
      .run(row.default_closet);

    const second = await enterDemo();
    assert.equal(second.user.onboarding?.status, 'in_progress');
    assert.equal(second.user.onboarding?.currentStep, 'photo_capture');
    const left = (await db
      .prepare('SELECT COUNT(*) AS n FROM garments WHERE closet_owner = ?')
      .get(row.default_closet)) as { n: number };
    assert.equal(Number(left.n), 0);
  });

  it('gives the shared demo account 20 AI fittings a day instead of the free-tier cap', async () => {
    const { token } = await enterDemo();
    const res = await fetch(`${baseUrl}/api/auth/quota`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { tier?: string; vton?: { limit?: number; period?: string } };
    assert.equal(body.vton?.limit, 20);
    assert.equal(body.vton?.period, 'daily');
    assert.equal(body.tier, 'free');
  });

  it('keeps password login locked for onboarding_demo', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'onboarding_demo', password: 'anything-at-all' }),
    });
    assert.equal(res.status, 401);
  });
});
