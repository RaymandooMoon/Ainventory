import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ainventory-shopping-faults-test-'));
const isolatedDbPath = path.join(tmpDir, 'shopping-faults.db');
process.env.AINVENTORY_DB_PATH = isolatedDbPath;
process.env.FORCE_SQLJS = '1';
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEV_OTP_PREVIEW = 'true';

const [{ default: express }, { createApiRouter }, dbMod] = await Promise.all([
  import('express'),
  import('../../server/api.js'),
  import('../../server/db.js'),
]);

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface TestUser {
  id: number;
  token: string;
  email: string;
  defaultCloset: string;
}

describe('Shopping Check Privacy & Decision Validation', () => {
  let baseUrl = '';
  let server: ReturnType<ReturnType<typeof express>['listen']> | null = null;
  const db = dbMod.default;

  async function registerEmailUser(email: string, displayName: string): Promise<TestUser> {
    const otpRes = await fetch(`${baseUrl}/api/auth/send-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assert.equal(otpRes.status, 200);
    const otpBody = (await otpRes.json()) as {
      devPreviewCode?: string;
      devCode?: string;
      code?: string;
    };
    const code = String(otpBody.devPreviewCode || otpBody.devCode || otpBody.code || '');
    assert.ok(code.length >= 4);

    const regRes = await fetch(`${baseUrl}/api/auth/register-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        code,
        password: 'Password123!',
        displayName,
        gender: 'male',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      token: string;
      user: { id: number; email: string; defaultCloset: string };
    };
    return {
      id: regBody.user.id,
      token: regBody.token,
      email: regBody.user.email,
      defaultCloset: regBody.user.defaultCloset,
    };
  }

  async function createGarment(
    token: string,
    closetOwner: string,
    name: string,
    extra: Record<string, unknown> = {}
  ) {
    const res = await fetch(`${baseUrl}/api/garments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        closet_owner: closetOwner,
        name,
        category: 'outer',
        subcategory: 'coat',
        color_name: '차콜',
        color_hex: '#2F3136',
        price: 250000,
        image_data: TINY_PNG_DATA_URL,
        ...extra,
      }),
    });
    assert.equal(res.status, 201);
    return (await res.json()) as { garment: { id: number; name: string } };
  }

  async function analyzeCandidate(
    token: string,
    closetOwner: string,
    extra: Record<string, unknown> = {}
  ) {
    const res = await fetch(`${baseUrl}/api/shopping/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        closet_owner: closetOwner,
        candidate_name: '매장 후보 코트',
        category: 'outer',
        subcategory: 'coat',
        color_name: '차콜',
        color_hex: '#2F3136',
        price: 190000,
        image_data: TINY_PNG_DATA_URL,
        ...extra,
      }),
    });
    assert.equal(res.status, 200);
    return (await res.json()) as {
      checkId: number;
      analysis: { verdict?: string; partnerInsight?: string | null };
    };
  }

  async function postDecision(token: string, payload: Record<string, unknown>) {
    const res = await fetch(`${baseUrl}/api/shopping/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const body = (await res.json()) as {
      ok?: boolean;
      code?: string;
      error?: string;
      errorEn?: string;
      createdGarment?: { id: number } | null;
      xpAward?: { awarded?: boolean; xpDelta?: number } | null;
    };
    return { status: res.status, body };
  }

  async function getAnalytics(token: string, closetOwner: string) {
    const res = await fetch(
      `${baseUrl}/api/analytics?closet=${encodeURIComponent(closetOwner)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(res.status, 200);
    return (await res.json()) as { passedCount: number; savedMoney: number };
  }

  before(async () => {
    await dbMod.initDb();
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
    if (typeof dbMod.closeAndFlushDatabase === 'function') {
      dbMod.closeAndFlushDatabase();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race
    }
  });

  it('never leaks garments from a co-member private default closet and keeps shared closet hints working', async () => {
    const memberA = await registerEmailUser('privacy-a@example.com', '회원A');
    const memberB = await registerEmailUser('privacy-b@example.com', '회원B');

    // Member B creates a dedicated shared closet and invites Member A so both keep private default closets
    const sharedRes = await fetch(`${baseUrl}/api/closets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberB.token}`,
      },
      body: JSON.stringify({ name: '공동 옷장 테스트' }),
    });
    assert.equal(sharedRes.status, 201);
    const sharedBody = (await sharedRes.json()) as { closet: { closetKey: string } };
    const sharedKey = sharedBody.closet.closetKey;

    const inviteRes = await fetch(`${baseUrl}/api/closets/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberB.token}`,
      },
      body: JSON.stringify({
        closetKey: sharedKey,
        mode: 'invite',
        channel: 'link',
      }),
    });
    assert.equal(inviteRes.status, 201);
    const inviteBody = (await inviteRes.json()) as { inviteUrl: string };
    const inviteToken = inviteBody.inviteUrl.split('/invite/')[1] || '';
    assert.ok(inviteToken.length > 10);

    const acceptRes = await fetch(
      `${baseUrl}/api/closets/invitations/${encodeURIComponent(inviteToken)}/accept`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${memberA.token}`,
        },
      }
    );
    assert.equal(acceptRes.status, 200);

    await createGarment(memberB.token, memberB.defaultCloset, '비공개 개인 코트', {
      color_name: '차콜',
      color_hex: '#2F3136',
    });
    await createGarment(memberA.token, sharedKey, '회원A 본인 코트', {
      color_name: '차콜',
      color_hex: '#2F3136',
      ownership_scope: 'shared',
    });

    const privateCheck = await analyzeCandidate(memberA.token, memberA.defaultCloset, {
      color_name: '차콜',
      color_hex: '#2F3136',
    });
    assert.equal(privateCheck.analysis.partnerInsight, null);
    assert.equal(JSON.stringify(privateCheck).includes('비공개 개인 코트'), false);
    assert.equal(JSON.stringify(privateCheck).includes('회원A 본인 코트'), false);

    // Garment inside the shared closet still produces a partner hint when analyzing from personal closet
    await createGarment(memberB.token, sharedKey, '공유 울 자켓', {
      subcategory: 'jacket',
      color_name: '네이비',
      color_hex: '#1E273B',
      ownership_scope: 'shared',
    });
    const sharedCheck = await analyzeCandidate(memberA.token, memberA.defaultCloset, {
      candidate_name: '매장 네이비 자켓',
      subcategory: 'jacket',
      color_name: '네이비',
      color_hex: '#1E273B',
    });
    assert.ok(
      sharedCheck.analysis.partnerInsight?.includes('공유 울 자켓'),
      `Expected shared closet hint, got: ${sharedCheck.analysis.partnerInsight}`
    );

    // After Member A leaves the shared closet, co-member garments must no longer appear
    const leaveRes = await fetch(`${baseUrl}/api/closets/${encodeURIComponent(sharedKey)}/leave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberA.token}`,
      },
      body: JSON.stringify({ reclaimOwnedItems: true }),
    });
    assert.equal(leaveRes.status, 200);

    const afterLeaveCheck = await analyzeCandidate(memberA.token, memberA.defaultCloset, {
      candidate_name: '매장 네이비 자켓',
      subcategory: 'jacket',
      color_name: '네이비',
      color_hex: '#1E273B',
    });
    assert.equal(afterLeaveCheck.analysis.partnerInsight, null);
    assert.equal(JSON.stringify(afterLeaveCheck).includes('공유 울 자켓'), false);
  });

  it('rejects contradictory skip/passed decisions with addToCloset, without saved money or XP', async () => {
    const user = await registerEmailUser('conflict-user@example.com', '중복판독회원');

    const checkCombo = await analyzeCandidate(user.token, user.defaultCloset, { price: 150000 });
    for (const badDecision of ['skip', 'passed', ' PASSED ']) {
      const res = await postDecision(user.token, {
        checkId: checkCombo.checkId,
        decision: badDecision,
        addToCloset: true,
      });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'SHOPPING_DECISION_CONFLICT');
      assert.ok(res.body.error && /[\uAC00-\uD7A3]/.test(res.body.error));
      assert.ok(res.body.errorEn && /[A-Za-z]/.test(res.body.errorEn));
    }

    const garmentCountAfterCombo = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
      .get(user.defaultCloset)) as { cnt: number };
    assert.equal(Number(garmentCountAfterCombo.cnt), 0);

    const analyticsBeforeSkip = await getAnalytics(user.token, user.defaultCloset);
    assert.equal(analyticsBeforeSkip.passedCount, 0);
    assert.equal(analyticsBeforeSkip.savedMoney, 0);

    const xpEventsBeforeSkip = (await db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM user_progression_events WHERE user_id = ? AND action_type = 'impulse_defend'"
      )
      .get(user.id)) as { cnt: number };
    assert.equal(Number(xpEventsBeforeSkip.cnt), 0);

    // Non-contradictory skip still awards XP and counts toward saved money
    const checkSkip = await analyzeCandidate(user.token, user.defaultCloset, { price: 80000 });
    const skipRes = await postDecision(user.token, {
      checkId: checkSkip.checkId,
      decision: 'skip',
    });
    assert.equal(skipRes.status, 200);
    assert.equal(skipRes.body.xpAward?.awarded, true);
    assert.equal(skipRes.body.xpAward?.xpDelta, 35);

    const analyticsAfterSkip = await getAnalytics(user.token, user.defaultCloset);
    assert.equal(analyticsAfterSkip.passedCount, 1);
    assert.equal(analyticsAfterSkip.savedMoney, 80000);

    // "Bought" is only an answer, not proof of a garment: a member can correct it.
    const checkCorrected = await analyzeCandidate(user.token, user.defaultCloset, { price: 99000 });
    // It earns nothing, also when it is sent again or goes through "undecided".
    for (const answer of ['bought', 'skip', 'skip', 'undecided', 'passed']) {
      const res = await postDecision(user.token, { checkId: checkCorrected.checkId, decision: answer });
      assert.equal(res.status, 200);
      assert.equal(res.body.xpAward ?? null, null);
    }

    // Adding the garment of one check works once.
    const checkAdded = await analyzeCandidate(user.token, user.defaultCloset, { price: 50000 });
    const add = () =>
      postDecision(user.token, { checkId: checkAdded.checkId, decision: 'bought', addToCloset: true });
    assert.equal((await add()).status, 200);
    const again = await add();
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'SHOPPING_ALREADY_BOUGHT');
    const garmentCount = (await db
      .prepare('SELECT COUNT(*) AS cnt FROM garments WHERE closet_owner = ?')
      .get(user.defaultCloset)) as { cnt: number };
    assert.equal(Number(garmentCount.cnt), 1);
  });

  it('returns 400 INVALID_CHECK_ID for missing or invalid checkId values', async () => {
    const user = await registerEmailUser('bad-checkid@example.com', '검증회원');
    const invalidBodies: Array<Record<string, unknown>> = [
      {},
      { checkId: null },
      { checkId: '' },
      { checkId: '   ' },
      { checkId: 'abc' },
      { checkId: '1.5' },
      { checkId: '0x10' },
      { checkId: '1e2' },
      { checkId: 0 },
      { checkId: -1 },
      { checkId: 1.5 },
      { checkId: true },
      { checkId: false },
      { checkId: [1] },
      { checkId: { id: 1 } },
      { checkId: Number.MAX_SAFE_INTEGER + 1 },
      { checkId: '9007199254740992' },
    ];

    for (const payload of invalidBodies) {
      const res = await postDecision(user.token, { decision: 'skip', ...payload });
      assert.equal(res.status, 400, `Expected 400 for payload ${JSON.stringify(payload)}`);
      assert.equal(res.body.code, 'INVALID_CHECK_ID');
      assert.ok(res.body.error && /[\uAC00-\uD7A3]/.test(res.body.error));
      assert.ok(res.body.errorEn && /[A-Za-z]/.test(res.body.errorEn));
    }

    const validMissing = await postDecision(user.token, { checkId: '999999', decision: 'skip' });
    assert.equal(validMissing.status, 404);
  });

  it('returns xpAward null when skipping an unknown verdict check and awards XP for buy', async () => {
    const user = await registerEmailUser('verdict-xp-user@example.com', '판정XP회원');

    const buyCheck = await analyzeCandidate(user.token, user.defaultCloset, {
      category: 'top',
      subcategory: '',
      color_name: '',
      color_hex: '',
      price: 70000,
    });
    assert.equal(buyCheck.analysis.verdict, 'buy');
    const buySkipRes = await postDecision(user.token, {
      checkId: buyCheck.checkId,
      decision: 'skip',
    });
    assert.equal(buySkipRes.status, 200);
    assert.equal(buySkipRes.body.xpAward?.awarded, true);
    assert.equal(buySkipRes.body.xpAward?.xpDelta, 35);

    await createGarment(user.token, user.defaultCloset, '미분류 상의', {
      category: 'top',
      subcategory: '',
      color_name: '',
      color_hex: '',
    });
    const unknownCheck = await analyzeCandidate(user.token, user.defaultCloset, {
      category: 'top',
      subcategory: '',
      color_name: '',
      color_hex: '',
      price: 70000,
    });
    assert.equal(unknownCheck.analysis.verdict, 'unknown');
    const unknownSkipRes = await postDecision(user.token, {
      checkId: unknownCheck.checkId,
      decision: 'skip',
    });
    assert.equal(unknownSkipRes.status, 200);
    assert.equal(unknownSkipRes.body.xpAward, null);
  });
});
