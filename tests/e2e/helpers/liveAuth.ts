import { expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Records Google Gemini processing consent (UPM-ACCT-05) for an E2E member so specs that
 * aren't about consent can reach AI flows without the one-time consent modal. Returns the
 * stored consent time.
 */
export async function grantAiConsentForE2e(request: APIRequestContext, token: string): Promise<string> {
  const res = await request.post('/api/auth/ai-consent', {
    headers: { Authorization: `Bearer ${token}` },
    data: { granted: true },
  });
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { user?: { aiProcessingConsentAt?: string | null } };
  return String(body.user?.aiProcessingConsentAt || new Date().toISOString());
}

const LIVE_ACCOUNTS = {
  husband: {
    username: 'husband',
    password: ['husband', '1234'].join(''),
    profile: {
      gender: 'male',
      height_cm: 178,
      weight_kg: 73,
      personal_color: 'autumn_warm',
      skin_tone_hex: '#DEC2A7',
      body_shape: 'upper_developed',
      handedness: 'right',
    },
  },
  wife: {
    username: 'wife',
    password: ['wife', '1234'].join(''),
    profile: {
      gender: 'female',
      height_cm: 165,
      weight_kg: 52,
      personal_color: 'spring_warm',
      skin_tone_hex: '#EED4BE',
      body_shape: 'standard_balanced',
      handedness: 'right',
    },
  },
} as const;

type LiveAccountKey = keyof typeof LIVE_ACCOUNTS;

const cachedLiveTokens: Partial<Record<LiveAccountKey, string>> = {};

export interface LiveAuthOptions {
  account?: LiveAccountKey;
  lang?: 'ko' | 'en';
  resetProfile?: boolean;
  ensurePremium?: boolean;
  forceSyncVton?: boolean;
  /** Record Google Gemini processing consent (UPM-ACCT-05) so AI try-on flows run. Default true. */
  grantAiConsent?: boolean;
}

/**
 * Authenticates a Playwright browser context as a real live member (`husband` or `wife`,
 * `isDemoVtonAccount === false`) with full RBAC permissions (`closet:write`,
 * `vton:synthesize`, `btn:outfits:store`, `btn:calendar:attendance`, etc.)
 * and ensures server profile state (`handedness`, anthropometrics, skin tone)
 * is clean before navigating.
 *
 * Unauthenticated sessions intentionally boot into the read-only Cyberpunk
 * Female Demo Showcase (`isSampleDemo: true`, `s_cyber_megacity_plaza`,
 * pre-rendered `/seed/demo-cyber-female-*.webp`), so tests exercising live
 * member features (Flat-Lay fallback, Gemini VTON synthesis, garment CRUD,
 * Stage Store gacha, Calendar attendance) should call `loginAsLiveMember`.
 */
export async function loginAsLiveMember(
  page: Page,
  options: LiveAuthOptions = {}
): Promise<string> {
  const {
    account = 'husband',
    lang = 'ko',
    resetProfile = true,
    ensurePremium = true,
    forceSyncVton = true,
    grantAiConsent = true,
  } = options;
  const accountSpec = LIVE_ACCOUNTS[account];
  const defaultProfile = accountSpec.profile;

  let token = cachedLiveTokens[account] || '';
  let userPayload: Record<string, unknown> | null = null;

  if (token) {
    const meRes = await page.request.get('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (meRes.ok()) {
      const meJson = (await meRes.json()) as { user?: Record<string, unknown> };
      userPayload = meJson?.user || null;
    } else {
      token = '';
      cachedLiveTokens[account] = '';
    }
  }

  if (!token) {
    const loginRes = await page.request.post('/api/auth/login', {
      data: { username: accountSpec.username, password: accountSpec.password },
    });
    expect(loginRes.ok()).toBeTruthy();
    const loginJson = (await loginRes.json()) as {
      token?: string;
      user?: Record<string, unknown>;
    };
    token = String(loginJson.token || '');
    expect(token.length).toBeGreaterThan(10);
    cachedLiveTokens[account] = token;
    userPayload = loginJson.user || null;
  }

  if (ensurePremium && userPayload?.isPremium !== true) {
    await page.request.post('/api/auth/cbt-upgrade-premium', {
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  if (grantAiConsent && !userPayload?.aiProcessingConsentAt) {
    await grantAiConsentForE2e(page.request, token);
  }

  if (resetProfile) {
    const needsProfileReset =
      !userPayload ||
      userPayload.gender !== defaultProfile.gender ||
      Number(userPayload.heightCm) !== defaultProfile.height_cm ||
      Number(userPayload.weightKg) !== defaultProfile.weight_kg ||
      userPayload.personalColor !== defaultProfile.personal_color ||
      userPayload.skinToneHex !== defaultProfile.skin_tone_hex ||
      userPayload.bodyShape !== defaultProfile.body_shape ||
      (userPayload.handedness || userPayload.dominantHand || 'right') !==
        defaultProfile.handedness;

    if (needsProfileReset) {
      await page.request.post('/api/auth/profile', {
        headers: { Authorization: `Bearer ${token}` },
        data: defaultProfile,
      });
    }

    const cfgRes = await page.request.get('/api/profile/config', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (cfgRes.ok()) {
      const cfgJson = (await cfgRes.json()) as {
        config?: { handedness?: string; dominantHand?: string };
      };
      const curHand = cfgJson?.config?.handedness || cfgJson?.config?.dominantHand || 'right';
      if (curHand !== defaultProfile.handedness) {
        await page.request.put('/api/profile/config', {
          headers: { Authorization: `Bearer ${token}` },
          data: { handedness: defaultProfile.handedness },
        });
      }
    }
  }

  await page.addInitScript(
    ({ authToken, initialLang, useSyncVton }) => {
      window.localStorage.setItem('ainventory_auth_token', authToken);
      window.localStorage.setItem('ainventory_sample_demo_mode', '0');
      if (!window.localStorage.getItem('ainventory_lang_v1')) {
        window.localStorage.setItem('ainventory_lang_v1', initialLang);
      }
      if (useSyncVton) {
        (window as unknown as { __ainventoryForceSyncVton?: boolean }).__ainventoryForceSyncVton = true;
      }
    },
    { authToken: token, initialLang: lang, useSyncVton: forceSyncVton }
  );

  return token;
}

export interface E2eEconomySeedPatch {
  iBalance?: number;
  unlockedIds?: string[];
  ownedCounts?: Record<string, number>;
  guaranteedPrisms?: { B: number; A: number; S: number };
}

/**
 * Test-only helper that seeds `user_economy_state` directly in the local Playwright
 * SQLite database so E2E specs for 10-stack prism synthesis and 10x multi-draw
 * exercise the real server-authoritative `POST /api/user/economy/tx` ledger
 * without exposing any production balance-minting API.
 */
export async function seedMemberEconomyForE2e(
  account: LiveAccountKey,
  patch: E2eEconomySeedPatch
): Promise<{
  iBalance: number;
  unlockedIds: string[];
  ownedCounts: Record<string, number>;
  guaranteedPrisms: { B: number; A: number; S: number };
  version: number;
}> {
  const remoteBase = process.env.PLAYWRIGHT_BASE_URL || '';
  if (remoteBase && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(remoteBase)) {
    throw new Error(`seedMemberEconomyForE2e only supports local E2E runs (got ${remoteBase})`);
  }
  const [{ default: fs }, { DatabaseSync }] = await Promise.all([
    import('node:fs'),
    import('node:sqlite'),
  ]);
  const dbPath = process.env.AINVENTORY_DB_PATH || '/tmp/ainventory-e2e.sqlite';
  if (!fs.existsSync(dbPath)) {
    throw new Error(`E2E SQLite database not found at ${dbPath}`);
  }
  const db = new DatabaseSync(dbPath);
  try {
    const userRow = db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(LIVE_ACCOUNTS[account].username) as { id?: number } | undefined;
    const uid = Number(userRow?.id || 0);
    if (!uid) throw new Error(`E2E user not found: ${account}`);

    const existing = db
      .prepare('SELECT * FROM user_economy_state WHERE user_id = ?')
      .get(uid) as Record<string, unknown> | undefined;
    const curBgs = existing?.owned_backgrounds_json
      ? (JSON.parse(String(existing.owned_backgrounds_json)) as string[])
      : ['c_atelier_plaster'];
    const curCounts = existing?.owned_background_counts_json
      ? (JSON.parse(String(existing.owned_background_counts_json)) as Record<string, number>)
      : { c_atelier_plaster: 1 };
    const curPrisms = existing?.guaranteed_prisms_json
      ? (JSON.parse(String(existing.guaranteed_prisms_json)) as { B: number; A: number; S: number })
      : { B: 0, A: 0, S: 0 };

    const nextBalance =
      patch.iBalance !== undefined ? patch.iBalance : Number(existing?.i_balance || 0);
    const nextBgs = patch.unlockedIds
      ? Array.from(new Set([...curBgs, ...patch.unlockedIds]))
      : curBgs;
    const nextCounts = patch.ownedCounts ? { ...curCounts, ...patch.ownedCounts } : curCounts;
    const nextPrisms = patch.guaranteedPrisms ?? curPrisms;
    const nextVersion = Math.max(1, Number(existing?.version || 0)) + 1;
    const nowIso = new Date().toISOString();

    if (existing) {
      db.prepare(
        `UPDATE user_economy_state
            SET i_balance = ?,
                owned_backgrounds_json = ?,
                owned_background_counts_json = ?,
                guaranteed_prisms_json = ?,
                version = ?,
                updated_at = ?
          WHERE user_id = ?`
      ).run(
        nextBalance,
        JSON.stringify(nextBgs),
        JSON.stringify(nextCounts),
        JSON.stringify(nextPrisms),
        nextVersion,
        nowIso,
        uid
      );
    } else {
      db.prepare(
        `INSERT INTO user_economy_state (
           user_id, i_balance, attendance_streak, attendance_dates_json,
           owned_backgrounds_json, owned_background_counts_json, guaranteed_prisms_json,
           version, migrated_at, updated_at
         ) VALUES (?, ?, 0, '[]', ?, ?, ?, ?, ?, ?)`
      ).run(
        uid,
        nextBalance,
        JSON.stringify(nextBgs),
        JSON.stringify(nextCounts),
        JSON.stringify(nextPrisms),
        nextVersion,
        nowIso,
        nowIso
      );
    }

    return {
      iBalance: nextBalance,
      unlockedIds: nextBgs,
      ownedCounts: nextCounts,
      guaranteedPrisms: nextPrisms,
      version: nextVersion,
    };
  } finally {
    db.close();
  }
}
