import { test, expect } from '@playwright/test';
import { CARBON_DOM_CONTRACT } from '../../src/contracts/carbonDesignContract.ts';
import { installSessionInitScript } from './helpers/firstScreenChecks.ts';
import { pureDomLaunchOptions } from './helpers/processMap.ts';

test.use({ serviceWorkers: 'block', launchOptions: pureDomLaunchOptions() });

test('[UPM-ACCT-04] deletion link requires a live count and renewed confirmation after a change', async ({
  page, request, baseURL,
}, testInfo) => {
  test.skip(!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(baseURL ?? ''), 'Local fixtures only');
  const email = `closure-${Date.now()}@example.com`;
  const otp = await request.post('/api/auth/send-verification', { data: { email } });
  expect(otp.ok()).toBeTruthy();
  const { devPreviewCode, code } = await otp.json();
  const registration = await request.post('/api/auth/register-email', {
    data: { email, code: devPreviewCode || code, password: 'TestFixture123!', displayName: 'Fixture', gender: 'female' },
  });
  expect(registration.ok()).toBeTruthy();
  const { token } = await registration.json();
  const headers = { Authorization: `Bearer ${token}` };
  const deferred = await request.patch('/api/auth/onboarding', { headers, data: { status: 'deferred' } });
  expect(deferred.ok()).toBeTruthy();
  const created = await request.post('/api/closets', { headers, data: { name: 'Test wardrobe' } });
  expect(created.status()).toBe(201);
  const { closet } = await created.json();
  const addGarment = async (name: string) => {
    const result = await request.post('/api/garments', {
      headers,
      data: {
        closet_owner: closet.closetKey, name, category: 'outer', subcategory: 'coat',
        color_name: 'Black', color_hex: '#111111', image_url: '/seed/st-01-black-oversized-bomber.webp',
      },
    });
    expect(result.status()).toBe(201);
  };
  await addGarment('First coat');

  const lang = testInfo.project.name === 'ios-notch' ? 'en' : 'ko';
  await installSessionInitScript(page, { state: 'first-run', token, initialLang: lang, initialTheme: 'light' });
  await page.route('**/api/auth/account/deletion-preview', (route) => route.fulfill({ status: 503, json: {} }));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/, (route) => route.abort());
  await page.goto('/app/account/delete', { waitUntil: 'domcontentloaded' });
  const card = page.locator('[data-account-delete-card]');
  const start = card.locator(`#${CARBON_DOM_CONTRACT.initiateDeleteAccountBtnId}`);
  const confirm = card.locator(`#${CARBON_DOM_CONTRACT.confirmPermanentDeleteBtnId}`);
  const count = card.locator('[data-account-delete-count]');
  const retry = card.getByRole('button', { name: lang === 'en' ? 'Retry count' : '다시 확인', exact: true });
  await expect(retry).toBeVisible();
  await expect(count).toHaveText('–');
  await expect(start).toBeDisabled();
  await page.unroute('**/api/auth/account/deletion-preview');
  await retry.click();
  await expect(count).toHaveText('1');
  await expect(card).toContainText('Test wardrobe · 1');
  await expect(card).toContainText(lang === 'en' ? 'The app doesn’t offer ownership transfers.' : '지금은 앱에서 소유권을 넘길 수 없어요.');
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await start.click();
  await addGarment('Second coat');
  const answer = () => page.waitForResponse((r) =>
    r.request().method() === 'DELETE' && r.url().endsWith('/api/auth/account'));
  const stale = answer();
  await confirm.click();
  expect((await stale).status()).toBe(409);
  await expect(count).toHaveText('2');
  await expect(confirm).toHaveCount(0);
  await start.click();
  const closed = answer();
  await confirm.click();
  expect((await closed).status()).toBe(200);
  await expect(card).toHaveCount(0);
  await expect(page.locator(`#${CARBON_DOM_CONTRACT.loginMotionStageId}`)).toBeVisible();
});
