import { expect, test } from '@playwright/test';
import { CARBON_DOM_CONTRACT } from '../../src/contracts/carbonDesignContract.ts';
import { pureDomLaunchOptions } from './helpers/processMap.ts';

test.use({ serviceWorkers: 'block', launchOptions: pureDomLaunchOptions() });

test('[UPM-ACCT-04] public deletion link stays in the browser through sign-in and confirmation', async ({
  page, request, baseURL,
}, info) => {
  test.skip(!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(baseURL ?? ''), 'Local fixtures only');
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:|localhost:)/, route => route.abort());
  const email = `browser-delete-${Date.now()}@example.com`;
  const password = 'TestFixture123!';
  const otp = await request.post('/api/auth/send-verification', { data: { email } });
  const { devOtpCode, devPreviewCode } = await otp.json();
  const registration = await request.post('/api/auth/register-email', {
    data: { email, code: devOtpCode || devPreviewCode, password, displayName: 'Fixture', gender: 'female' },
  });
  expect(registration.status()).toBe(201);
  const { user } = await registration.json();

  // The API test server serves the app build. Load the site's real guide for the entry click.
  await page.route('**/account-deletion/', route =>
    route.fulfill({ path: 'site/public/account-deletion/index.html', contentType: 'text/html' }));
  await page.goto('/account-deletion/');
  await page.locator('a.cta').nth(info.project.name === 'ios-notch' ? 1 : 0).click();
  const entry = new URL('/account/delete', baseURL).href;
  await expect(page).toHaveURL(entry);
  const line = page.locator('.atelier-web-deletion-line');
  await expect(line.last()).toBeVisible();
  await expect(line.last()).toHaveText(/로그인하면 계정 삭제 화면이 열립니다\.|Sign in to open account deletion\./);
  await page.locator('#intro-get-started-btn').click();
  await expect(line.first()).toBeVisible();
  await page.locator('#login-username').fill(email);
  await page.locator('#login-password').fill(password);
  await expect(page).toHaveURL(entry);
  await page.locator('#login-submit-btn').click();
  const card = page.locator('[data-account-delete-card]');
  await expect(card).toBeVisible();
  await expect(page).toHaveURL(entry);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(card).toBeVisible();
  await expect(page).toHaveURL(entry);
  await card.locator('#' + CARBON_DOM_CONTRACT.initiateDeleteAccountBtnId).click();
  const deletion = page.waitForResponse(r =>
    r.request().method() === 'DELETE' && r.url().endsWith('/api/auth/account'));
  await card.locator('#' + CARBON_DOM_CONTRACT.confirmPermanentDeleteBtnId).click();
  const result = await deletion;
  expect(result.request().postDataJSON().expectedMemberId).toBe(user.id);
  expect(result.status()).toBe(200);
  await expect(card).toHaveCount(0);
  await expect(page.locator('#' + CARBON_DOM_CONTRACT.loginMotionStageId)).toBeVisible();
  await expect(page).toHaveURL(entry);
});
