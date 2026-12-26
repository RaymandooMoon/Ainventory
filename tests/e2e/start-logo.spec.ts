import { expect, test } from '@playwright/test';

const STILL_RE = /\/assets\/logo3d\/v1\/first-(?:dark|light)-680\.webp(?:\?|$)/;
const PAINT_RE = /\/assets\/logo3d\/v1\/paint-(?:dark|light)-s\.webp(?:\?|$)/;

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.removeItem('ainventory_auth_token');
    window.localStorage.removeItem('ainventory_sample_demo_mode');
  });
});

test('signed-out /app shows one still picture and lets the intro button be pressed right away', async ({
  page,
}) => {
  const stillRequests: string[] = [];
  page.on('request', (req) => {
    if (STILL_RE.test(req.url())) {
      stillRequests.push(req.url());
    }
  });

  await page.goto('/app', { waitUntil: 'domcontentloaded' });

  const still = page.locator('.atelier-auth-root .l3d-still');
  const startBtn = page.locator('#intro-get-started-btn');
  await expect(still).toBeVisible();
  await expect(startBtn).toBeVisible();

  await expect
    .poll(() =>
      still.evaluate((img) => (img instanceof HTMLImageElement ? img.naturalWidth : 0))
    )
    .toBeGreaterThan(0);

  await startBtn.click();
  await expect(page.locator('#auth-tab-login')).toBeVisible();
  // Loading screen and sign-in show the very same file, so the browser has it already.
  expect(new Set(stillRequests).size).toBe(1);
});

test('reducedMotion reduce makes no request for paint-*-s.webp', async ({ page }) => {
  const paintRequests: string[] = [];
  page.on('request', (req) => {
    if (PAINT_RE.test(req.url())) {
      paintRequests.push(req.url());
    }
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/app', { waitUntil: 'domcontentloaded' });

  await expect(page.locator('.atelier-auth-root .l3d-still')).toBeVisible();
  await expect(page.locator('#intro-get-started-btn')).toBeVisible();
  await page.waitForTimeout(2000);

  expect(paintRequests).toEqual([]);
});

test('boot with /api/auth/me held 2500ms keeps the still in the same spot into sign-in', async ({
  page,
}) => {
  await page.route('**/api/auth/me*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'unauthorized' }),
    });
  });

  await page.goto('/app', { waitUntil: 'domcontentloaded' });

  const bootStill = page.locator('.hig-boot-screen--logo .l3d-still');
  await expect(bootStill).toBeVisible();
  await expect
    .poll(() =>
      bootStill.evaluate((img) => (img instanceof HTMLImageElement ? img.naturalWidth : 0))
    )
    .toBeGreaterThan(0);
  const bootSrc = await bootStill.getAttribute('src');
  const bootBox = await bootStill.boundingBox();
  expect(bootBox, 'Boot still bounding box missing').not.toBeNull();

  const loginStill = page.locator('.atelier-auth-root .l3d-still');
  await expect(loginStill).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#intro-get-started-btn')).toBeVisible();
  const loginSrc = await loginStill.getAttribute('src');
  const loginBox = await loginStill.boundingBox();
  expect(loginBox, 'Login still bounding box missing').not.toBeNull();

  expect(loginSrc).toBe(bootSrc);
  expect(Math.abs(loginBox!.x - bootBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(loginBox!.y - bootBox!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(loginBox!.width - bootBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(loginBox!.height - bootBox!.height)).toBeLessThanOrEqual(1);
});
