import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  buildApiRecommendationsPayload,
  buildOpenMeteoFixturePayload,
  WEATHER_FIXTURES,
  type FirstScreenWeatherFixture,
} from './helpers/firstScreenChecks.ts';
import { grantAiConsentForE2e } from './helpers/liveAuth.ts';
import { journeyTitle, pureDomLaunchOptions } from './helpers/processMap.ts';

test.use({
  deviceScaleFactor: 1,
  serviceWorkers: 'block',
  launchOptions: pureDomLaunchOptions(),
  timezoneId: 'Asia/Seoul',
  viewport: { width: 390, height: 844 },
});

const DAY_MS = 86_400_000;
const WARM: FirstScreenWeatherFixture = {
  ...WEATHER_FIXTURES.clear,
  temp: 27,
  tempMin: 23,
  tempMax: 31,
};

type GarmentKey = 'knitA' | 'knitB' | 'linenShirt' | 'woolSlacks' | 'linenPants' | 'loafers';

const GARMENTS: ReadonlyArray<
  readonly [GarmentKey, string, string, string, string, number, number]
> = [
  ['knitA', '차콜 울 니트', 'top', 'knit', 'wool', -15, 12],
  ['knitB', '네이비 울 니트', 'top', 'knit', 'wool', -15, 12],
  ['linenShirt', '화이트 린넨 셔츠', 'top', 'shirt', 'linen', 20, 38],
  ['woolSlacks', '블랙 울 슬랙스', 'bottom', 'slacks', 'wool', -15, 15],
  ['linenPants', '베이지 린넨 팬츠', 'bottom', 'pants', 'linen', 18, 38],
  ['loafers', '블랙 로퍼', 'shoes', 'loafers', 'leather', -15, 38],
];

interface Member {
  readonly token: string;
  readonly closet: string;
  readonly ids: Record<GarmentKey, number>;
}

async function createMember(page: Page, request: APIRequestContext): Promise<Member> {
  const email = `new-day-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const otp = await (await request.post('/api/auth/send-verification', { data: { email } })).json();
  const regRes = await request.post('/api/auth/register-email', {
    data: {
      email,
      code: String(otp.devPreviewCode || otp.code || ''),
      password: 'Password123!',
      displayName: 'NewDayTester',
      gender: 'male',
    },
  });
  expect(regRes.ok()).toBeTruthy();
  const reg = await regRes.json();
  const headers = { Authorization: `Bearer ${reg.token}` };
  const onboarding = await request.post('/api/auth/onboarding/complete', {
    headers,
    data: {
      steps: {
        photo_capture: 'manual',
        identity_body: true,
        closet_seed: 'empty',
        first_tryon: true,
      },
    },
  });
  expect(onboarding.ok()).toBeTruthy();
  const onboardingBody = await onboarding.json().catch(() => ({}));
  const aiProcessingConsentAt = await grantAiConsentForE2e(request, reg.token);
  const user = {
    ...reg.user,
    ...(onboardingBody?.user || {}),
    aiProcessingConsentAt,
    onboardingCompleted: true,
    profileCompleted: true,
  };

  const ids = {} as Record<GarmentKey, number>;
  for (const [key, name, category, subcategory, fabric, min_temp, max_temp] of GARMENTS) {
    const res = await request.post('/api/garments', {
      headers,
      data: {
        closet_owner: reg.user.defaultCloset,
        name,
        category,
        subcategory,
        fabric,
        min_temp,
        max_temp,
        color_name: '블랙',
        color_hex: '#1C1C1E',
        price: 10000,
        seasons: ['봄', '여름', '가을', '겨울'],
      },
    });
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    ids[key] = Number(body.garment?.id ?? body.id);
  }

  await page.addInitScript(
    ({ authToken, authUser }) => {
      localStorage.setItem('ainventory_auth_token', authToken);
      localStorage.setItem('ainventory_token', authToken);
      localStorage.setItem('ainventory_user', JSON.stringify(authUser));
      localStorage.setItem('ainventory_lang_v1', 'ko');
      localStorage.setItem('ainventory_onboarding_done', '1');
      localStorage.setItem('ainventory_onboarding_v2_done', '1');
      localStorage.setItem('ainventory_studio_tutorial_seen', '1');
      localStorage.setItem('ainventory_morning_auto_open', 'off');
    },
    { authToken: String(reg.token), authUser: user }
  );
  return { token: String(reg.token), closet: String(reg.user.defaultCloset), ids };
}

/** Weather the test can change; the looks come from the app's own rules, as when the server sends none. */
async function mockWeather(page: Page, day: string) {
  const state = {
    day,
    fixture: WEATHER_FIXTURES.cold as FirstScreenWeatherFixture,
    failing: false,
    basketUnavailable: false,
    savedBasket: null as number[] | null,
  };
  const requests: URL[] = [];
  const dates = () =>
    [0, 1, 2].map((o) => new Date(Date.parse(state.day) + o * DAY_MS).toISOString().slice(0, 10));
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) => {
    if (state.failing) return route.abort();
    const payload = buildOpenMeteoFixturePayload(state.fixture);
    return route.fulfill({
      json: {
        ...payload,
        daily: {
          ...payload.daily,
          time: dates(),
          sunrise: dates().map((d) => `${d}T07:30`),
          sunset: dates().map((d) => `${d}T17:15`),
        },
      },
    });
  });
  await page.route('https://air-quality-api.open-meteo.com/v1/air-quality*', (route) =>
    route.fulfill({ json: { current: { pm10: 25, pm2_5: 10, dust: 5 } } })
  );
  await page.route('**/api/weather/recommendations*', (route) => {
    requests.push(new URL(route.request().url()));
    if (state.failing) return route.abort();
    const payload = buildApiRecommendationsPayload(state.fixture, 'finished');
    return route.fulfill({
      json: {
        ...payload,
        weather: { ...payload.weather, date: state.day },
        ...(state.basketUnavailable ? { laundryBasketUnavailable: true } : {}),
        ...(state.savedBasket ? { laundryBasketIds: state.savedBasket } : {}),
      },
    });
  });
  return { state, requests };
}

const wornId = (page: Page, slot: string) =>
  page.locator(`[data-flatlay-item-slot="${slot}"]`).first();

test.describe('Outfit suggestions follow the laundry basket and the new day', () => {
  test.beforeEach(({ page: _page }, testInfo) => {
    test.skip(testInfo.project.name !== 'ios-notch', 'one phone width is enough');
  });

  test(
    journeyTitle(
      'UPM-STUDIO-03',
      'picks today’s outfit again after midnight, and keeps the one the member chose'
    ),
    async ({ page, request }) => {
      const { ids } = await createMember(page, request);
      const weather = await mockWeather(page, '2027-01-12');
      await page.clock.install({ time: new Date('2027-01-12T23:50:00+09:00') });
      await page.goto('/outfits', { waitUntil: 'domcontentloaded' });

      await expect(wornId(page, 'bottom')).toHaveAttribute(
        'data-flatlay-item-id',
        String(ids.woolSlacks),
        { timeout: 20_000 }
      );

      weather.state.day = '2027-01-13';
      weather.state.fixture = WARM;
      await page.clock.fastForward('15:00');
      await expect(wornId(page, 'top')).toHaveAttribute(
        'data-flatlay-item-id',
        String(ids.linenShirt),
        { timeout: 20_000 }
      );
      await expect(wornId(page, 'bottom')).toHaveAttribute(
        'data-flatlay-item-id',
        String(ids.linenPants)
      );

      // The member takes the trousers off: that outfit is theirs, and the next midnight leaves it alone.
      await wornId(page, 'bottom').getByRole('button').first().click();
      await expect(wornId(page, 'bottom')).toHaveCount(0);
      const before = weather.requests.length;
      weather.state.day = '2027-01-14';
      weather.state.fixture = WEATHER_FIXTURES.cold;
      await page.clock.fastForward('24:00:00');
      await expect.poll(() => weather.requests.length, { timeout: 20_000 }).toBeGreaterThan(before);
      await page.waitForTimeout(1500);
      await expect(wornId(page, 'top')).toHaveAttribute(
        'data-flatlay-item-id',
        String(ids.linenShirt)
      );
      await expect(wornId(page, 'bottom')).toHaveCount(0);
    }
  );

  test(
    journeyTitle(
      'UPM-STUDIO-03',
      'leaves out clothes that another device put in the laundry basket'
    ),
    async ({ page, request }) => {
      const { token, closet, ids } = await createMember(page, request);
      const put = await request.put('/api/laundry-basket', {
        headers: { Authorization: `Bearer ${token}` },
        data: { closet_owner: closet, garmentIds: [ids.knitA, ids.knitB], lastWashedByGarmentId: {} },
      });
      expect(put.ok()).toBeTruthy();
      const weather = await mockWeather(page, '2027-01-12');
      await page.clock.install({ time: new Date('2027-01-12T12:00:00+09:00') });
      await page.goto('/outfits', { waitUntil: 'domcontentloaded' });

      await expect(wornId(page, 'bottom')).toHaveAttribute(
        'data-flatlay-item-id',
        String(ids.woolSlacks),
        { timeout: 20_000 }
      );
      await expect
        .poll(() => weather.requests.at(-1)?.searchParams.get('exclude_ids') || '', {
          timeout: 20_000,
        })
        .toBe([ids.knitA, ids.knitB].sort((a, b) => a - b).join(','));
      for (const id of [ids.knitA, ids.knitB]) {
        await expect(page.locator(`[data-flatlay-item-id="${id}"]`)).toHaveCount(0);
      }
    }
  );

  test(
    journeyTitle(
      'UPM-STUDIO-03',
      'takes a garment off when it goes into the basket on another device while this screen is open'
    ),
    async ({ page, request }) => {
      const { token, closet, ids } = await createMember(page, request);
      await mockWeather(page, '2027-01-12');
      await page.clock.install({ time: new Date('2027-01-12T12:00:00+09:00') });
      await page.goto('/outfits', { waitUntil: 'domcontentloaded' });
      const top = wornId(page, 'top');
      await expect(top).toHaveAttribute('data-flatlay-item-id', /\d+/, { timeout: 20_000 });
      const first = Number(await top.getAttribute('data-flatlay-item-id'));
      expect([ids.knitA, ids.knitB]).toContain(first);
      const other = first === ids.knitA ? ids.knitB : ids.knitA;

      const put = await request.put('/api/laundry-basket', {
        headers: { Authorization: `Bearer ${token}` },
        data: { closet_owner: closet, garmentIds: [first], lastWashedByGarmentId: {} },
      });
      expect(put.ok()).toBeTruthy();
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(top).toHaveAttribute('data-flatlay-item-id', String(other), { timeout: 20_000 });
    }
  );

  test(
    journeyTitle(
      'UPM-STUDIO-03',
      'coming back from a tried-out weather after midnight keeps trying until today’s forecast is there'
    ),
    async ({ page, request }) => {
      const { ids } = await createMember(page, request);
      const weather = await mockWeather(page, '2027-01-12');
      await page.clock.install({ time: new Date('2027-01-12T23:50:00+09:00') });
      await page.goto('/outfits', { waitUntil: 'domcontentloaded' });
      await expect(wornId(page, 'bottom')).toHaveAttribute(
        'data-flatlay-item-id',
        String(ids.woolSlacks),
        { timeout: 20_000 }
      );

      await page.locator('[data-atelier-weather-capsule="true"]').first().click();
      const picker = page.locator('[data-weather-scenario-select="true"]');
      await expect(picker).toBeVisible({ timeout: 10_000 });
      const scenario = await picker
        .locator('option[data-weather-scenario]')
        .last()
        .getAttribute('value');
      await picker.selectOption(String(scenario));
      await expect(page.locator('[data-weather-scenario="live"]').first()).toBeVisible();

      weather.state.day = '2027-01-13';
      weather.state.fixture = WARM;
      weather.state.failing = true;
      await page.clock.fastForward('15:00');
      await page.locator('button[data-weather-scenario="live"]').click();
      const before = weather.requests.length;
      await page.waitForTimeout(800);
      weather.state.failing = false;
      await page.clock.fastForward('07:00');
      await expect.poll(() => weather.requests.length, { timeout: 20_000 }).toBeGreaterThan(before);
      await expect(wornId(page, 'top')).toHaveAttribute(
        'data-flatlay-item-id',
        String(ids.linenShirt),
        { timeout: 20_000 }
      );
      await expect(wornId(page, 'bottom')).toHaveAttribute(
        'data-flatlay-item-id',
        String(ids.linenPants)
      );
    }
  );

  test(
    journeyTitle(
      'UPM-STUDIO-03',
      'leaves out what the server holds even when the basket itself cannot be read, and waits when the server cannot read it'
    ),
    async ({ page, request }) => {
      const { closet, ids } = await createMember(page, request);
      const weather = await mockWeather(page, '2027-01-12');
      await page.clock.install({ time: new Date('2027-01-12T23:45:00+09:00') });
      await page.goto('/outfits', { waitUntil: 'domcontentloaded' });
      const top = wornId(page, 'top');
      await expect(top).toHaveAttribute('data-flatlay-item-id', /\d+/, { timeout: 20_000 });
      // From here on the app only has its stored, empty copy of the basket.
      await page.route('**/api/laundry-basket*', (route) => route.abort());
      weather.state.savedBasket = [ids.knitA];
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(top).toHaveAttribute('data-flatlay-item-id', String(ids.knitB), {
        timeout: 20_000,
      });

      // A basket change on this device must not bring back what only the server is known to hold.
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.evaluate(
        ({ closetKey, garmentId }) => {
          const member = JSON.parse(localStorage.getItem('ainventory_user') || '{}').id;
          localStorage.setItem(
            `ainventory_laundry_basket_v1:${encodeURIComponent(String(member))}:${encodeURIComponent(closetKey)}`,
            JSON.stringify({ garmentIds: [garmentId], lastWashedByGarmentId: {} })
          );
          window.dispatchEvent(new StorageEvent('storage'));
        },
        { closetKey: closet, garmentId: ids.linenPants }
      );
      await expect
        .poll(() => weather.requests.at(-1)?.searchParams.get('exclude_ids') || '', {
          timeout: 20_000,
        })
        .toBe([ids.knitA, ids.linenPants].sort((a, b) => a - b).join(','));
      await expect(top).toHaveAttribute('data-flatlay-item-id', String(ids.knitB));

      weather.state.day = '2027-01-13';
      weather.state.fixture = WARM;
      weather.state.basketUnavailable = true;
      const before = weather.requests.length;
      await page.clock.fastForward('15:00');
      await expect.poll(() => weather.requests.length, { timeout: 20_000 }).toBeGreaterThan(before);
      await page.waitForTimeout(1000);
      await expect(top).toHaveAttribute('data-flatlay-item-id', String(ids.knitB));

      weather.state.basketUnavailable = false;
      await page.clock.fastForward('07:00');
      await expect(top).toHaveAttribute('data-flatlay-item-id', String(ids.linenShirt), {
        timeout: 20_000,
      });
    }
  );

  test(
    journeyTitle(
      'UPM-STUDIO-03',
      'does not let a slow, older read of the basket undo what a newer answer says'
    ),
    async ({ page, request }) => {
      const { token, closet, ids } = await createMember(page, request);
      const put = await request.put('/api/laundry-basket', {
        headers: { Authorization: `Bearer ${token}` },
        data: { closet_owner: closet, garmentIds: [ids.knitA], lastWashedByGarmentId: {} },
      });
      expect(put.ok()).toBeTruthy();
      const weather = await mockWeather(page, '2027-01-12');
      weather.state.savedBasket = [ids.knitA];
      await page.clock.install({ time: new Date('2027-01-12T23:50:00+09:00') });
      await page.goto('/outfits', { waitUntil: 'domcontentloaded' });
      const top = wornId(page, 'top');
      await expect(top).toHaveAttribute('data-flatlay-item-id', String(ids.knitB), {
        timeout: 20_000,
      });

      // An old, empty basket answer is on its way while the new day's weather answer names the knit.
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let reads = 0;
      await page.route('**/api/laundry-basket*', async (route) => {
        reads += 1;
        if (reads > 1) return route.abort();
        await held;
        return route.fulfill({
          json: { ok: true, basket: { garmentIds: [], lastWashedByGarmentId: {}, version: 99 } },
        });
      });
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(() => reads).toBe(1);
      const before = weather.requests.length;
      weather.state.day = '2027-01-13';
      await page.clock.fastForward('15:00');
      await expect.poll(() => weather.requests.length, { timeout: 20_000 }).toBeGreaterThan(before);
      await page.waitForTimeout(500);
      release();
      await page.waitForTimeout(1000);
      const stored = await page.evaluate(() =>
        Object.keys(localStorage)
          .filter((key) => key.startsWith('ainventory_laundry_basket_v1:'))
          .map((key) => JSON.parse(localStorage.getItem(key) || '{}').garmentIds)
      );
      expect(stored).toEqual([[ids.knitA]]);
      await expect(top).toHaveAttribute('data-flatlay-item-id', String(ids.knitB));
    }
  );
});
