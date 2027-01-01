import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { installWeatherMocks } from './helpers/firstScreenChecks.ts';
import { grantAiConsentForE2e } from './helpers/liveAuth.ts';
import { pureDomLaunchOptions } from './helpers/processMap.ts';

test.use({
  deviceScaleFactor: 1,
  serviceWorkers: 'block',
  launchOptions: pureDomLaunchOptions(),
  viewport: { width: 390, height: 844 },
});

type Kind = readonly [category: string, subcategory: string, name: string];
const NINE: readonly Kind[] = [
  ['top', 'knit', '네이비 니트'],
  ['top', 'shirt', '흰 셔츠'],
  ['top', 'tshirt', '회색 티셔츠'],
  ['bottom', 'slacks', '검정 슬랙스'],
  ['bottom', 'denim', '청바지'],
  ['bottom', 'chinos', '베이지 면바지'],
  ['outer', 'coat', '회색 코트'],
  ['outer', 'jacket', '남색 자켓'],
  ['shoes', 'sneakers', '흰 스니커즈'],
];
const TENTH: Kind = ['shoes', 'loafers', '검정 로퍼'];

async function createMember(page: Page, request: APIRequestContext) {
  const email = `first-forty-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const otp = await (await request.post('/api/auth/send-verification', { data: { email } })).json();
  const signUp = await request.post('/api/auth/register-email', {
    data: {
      email,
      code: String(otp.devPreviewCode || otp.code || ''),
      password: ['Password', '123!'].join(''),
      displayName: 'FirstForty',
      gender: 'male',
    },
  });
  expect(signUp.ok()).toBeTruthy();
  const { token, user } = await signUp.json();
  const headers = { Authorization: `Bearer ${token}` };
  await request.post('/api/auth/onboarding/complete', {
    headers,
    data: {
      steps: { photo_capture: 'manual', identity_body: true, closet_seed: 'empty', first_tryon: true },
    },
  });
  await grantAiConsentForE2e(request, token);
  await page.addInitScript((authToken) => {
    localStorage.setItem('ainventory_auth_token', authToken);
    localStorage.setItem('ainventory_sample_demo_mode', '0');
    localStorage.setItem('ainventory_lang_v1', 'ko');
    localStorage.setItem('ainventory_studio_tutorial_seen', '1');
  }, token);
  const add = async ([category, subcategory, name]: Kind) => {
    const res = await request.post('/api/garments', {
      headers,
      data: {
        closet_owner: user.defaultCloset,
        name,
        category,
        subcategory,
        color_name: '블랙',
        color_hex: '#1C1C1E',
        min_temp: -15,
        max_temp: 38,
        seasons: ['봄', '여름', '가을', '겨울'],
      },
    });
    expect(res.ok()).toBeTruthy();
  };
  return { add, headers, closet: String(user.defaultCloset) };
}

test('a new member fills the places of tomorrow’s outfit from 0 to 10 garments', async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'ios-notch', 'one project sets both widths');
  const member = await createMember(page, request);
  await installWeatherMocks(page, 'finished', 'cold');
  const card = page.getByTestId('first-forty-card');
  const title = card.getByRole('heading', { level: 2 });

  // 0: the stage shows four places, and no second guide stands next to the card.
  await page.goto('/outfits');
  await expect(title).toHaveText('내일 코디까지 10벌 남았어요', { timeout: 20_000 });
  await expect(page.getByTestId('first-forty-places').getByRole('button')).toHaveCount(4);
  await expect(page.locator('#studio-25d-canvas')).toHaveCount(0);
  await expect(page.getByTestId('first-guide-bar')).toHaveCount(0);
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '10벌 중 0벌');
  await expect(card).toContainText('앞 1칸은 이미 한 일이에요');
  await expect(card.getByText(/처음 40회까지 하루 한도에 포함되지 않아요/)).toBeVisible();

  // "Several photos" opens the closet tab's own bulk sheet.
  await card.getByRole('button', { name: '사진 여러 장' }).click();
  await expect(page).toHaveURL(/\/closet/);
  await expect(page.locator('.batch-upload-sheet')).toBeVisible();

  // 9: the stage is back at its place, the card under it.
  for (const garment of NINE) await member.add(garment);
  await page.goto('/outfits');
  await expect(title).toHaveText('내일 코디까지 1벌 남았어요', { timeout: 20_000 });
  await expect(card.getByRole('button', { name: '상의 넣기, 지금 3벌' })).toBeVisible();
  await expect(card.getByRole('button', { name: '신발 넣기, 2벌 중 1벌' })).toBeVisible();
  const stage = page.locator('#studio-25d-canvas');
  const [stageBox, cardBox] = [(await stage.boundingBox())!, (await card.boundingBox())!];
  expect(cardBox.y).toBeGreaterThanOrEqual(stageBox.y + stageBox.height);

  // Closed by the member, it comes back from the closet tab's count.
  await card.getByRole('button', { name: '나중에 할게요' }).click();
  await expect(card).toHaveCount(0);
  await page.goto('/closet');
  await page.getByTestId('first-forty-reopen').click();
  await expect(title).toHaveText('내일 코디까지 1벌 남았어요');

  // 10: tomorrow's outfit comes by itself and goes into the calendar as a plan.
  await member.add(TENTH);
  await page.goto('/outfits');
  await expect(title).toHaveText('10벌로 만든 내일 코디예요', { timeout: 20_000 });
  await expect(card).toContainText('넣은 옷으로만 골랐어요.');
  const saved = page.waitForRequest((r) => r.url().endsWith('/api/calendar') && r.method() === 'POST');
  await card.getByRole('button', { name: '내일 예정에 추가' }).click();
  const plan = (await saved).postDataJSON() as { status: string; worn_date: string; item_ids: number[] };
  const tomorrow = await page.evaluate(() => {
    const day = new Date();
    day.setDate(day.getDate() + 1);
    return day.toLocaleDateString('sv-SE');
  });
  expect(plan.status).toBe('planned');
  expect(plan.worn_date).toBe(tomorrow);
  expect(plan.item_ids.length).toBeGreaterThan(1);
  await expect(card.getByRole('button', { name: '추가했어요' })).toBeDisabled();

  // Wide window: the card moves into the side panel.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('#studio-slot-picker').getByTestId('first-forty-card')).toBeVisible();
  await expect(card).toHaveCount(1);
});

test('visitors of the sample closet never see the card', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'ios-notch', 'one project is enough');
  await installWeatherMocks(page, 'first-run', 'cold');
  await page.goto('/outfits?try=sample');
  await expect(page.getByTestId('first-guide-bar')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('first-forty-card')).toHaveCount(0);
});
