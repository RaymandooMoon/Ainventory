import { expect, type Page } from '@playwright/test';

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
