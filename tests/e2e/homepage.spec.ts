import fs from 'node:fs';
import { expect, test } from '@playwright/test';

for (const { lang, theme, width, reducedMotion } of [
  { lang: 'ko', theme: 'dark', width: 360, reducedMotion: 'no-preference' },
  { lang: 'en', theme: 'light', width: 1900, reducedMotion: 'reduce' },
] as const) {
  test(`homepage IR choices stay in place at ${width}px (${lang}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 360 ? 800 : 1080 });
    await page.emulateMedia({ reducedMotion });
    // The default E2E server serves the site's assets but maps / to the app.
    if (!process.env.PLAYWRIGHT_BASE_URL && fs.existsSync('dist-site/index.html')) {
      await page.route(/\/\?site=1&/, (route) => route.fulfill({ path: 'dist-site/index.html' }));
    }
    await page.goto(`/?site=1&lang=${lang}&theme=${theme}&mood=aurora&visual=clay`);

    const ko = lang === 'ko';
    const trigger = page.getByTestId('site-hero-ir');
    const badge = page.getByTestId('site-hero-nvidia-inception');
    const group = page.getByRole('group', { name: ko ? 'IR 자료 고르기' : 'Choose an IR document' });
    const overview = page.getByTestId('site-hero-overview-link');
    const deck = page.getByTestId('site-hero-ir-deck');
    await expect(trigger).toHaveAccessibleName(ko ? 'IR 열기' : 'Open IR');
    await expect(trigger).toHaveText('IR');
    await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(group).toHaveCount(0);
    await page.locator('.site-landing').evaluate(async (el) => {
      await document.fonts.ready;
      await Promise.all(el.getAnimations().map((animation) => animation.finished));
    });
    const before = await badge.boundingBox();
    expect(before).not.toBeNull();

    await trigger.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('dialog', { name: 'IR' })).toHaveAttribute(
      'id', (await trigger.getAttribute('aria-controls'))!
    );
    await expect(overview).toBeFocused();
    await expect(group.getByRole('link')).toHaveText(ko ? ['공개', '비공개'] : ['Public', 'Private']);
    await expect(group.locator(':scope > *')).toHaveCount(2);
    await expect(overview).toHaveAccessibleName(ko ? '공개' : 'Public');
    await expect(deck).toHaveAccessibleName(ko ? '비공개' : 'Private');
    await expect(overview).toHaveAttribute('href', `/overview/?lang=${lang}&theme=${theme}`);
    await expect(overview).not.toHaveAttribute('target');
    await expect(deck).toHaveAttribute('href', `/ir/?lang=${lang}&theme=${theme}&mood=aurora&visual=clay`);
    await expect(deck).toHaveAttribute('target', '_blank');

    const surface = page.locator('.site-hero-cta[data-ir-open="true"]');
    if (reducedMotion === 'reduce') await expect(surface).toHaveCSS('transition-property', 'none');
    await surface.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished));
    });
    await expect(surface).toBeInViewport({ ratio: 1 });
    expect(await badge.boundingBox()).toEqual(before);
    for (const choice of [overview, deck]) {
      const box = await choice.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(group).toHaveCount(0);
    await trigger.click();
    await expect(group).toBeVisible();
    await badge.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await trigger.press('Space');
    await expect(overview).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(deck).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await trigger.press('Enter');
    await page.keyboard.press('Shift+Tab');
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Space');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    const home = page.url();
    await page.context().route(/\/ir\/\?lang=/, (route) => route.fulfill({ body: 'IR' }));
    await trigger.click();
    // A press this soon after opening counts as the second half of a double press.
    await page.waitForTimeout(400);
    const popup = page.waitForEvent('popup');
    await deck.click();
    const tab = await popup;
    await expect(tab).toHaveURL(new URL((await deck.getAttribute('href'))!, home).href);
    await expect(page).toHaveURL(home);
    await tab.close();
  });
}
