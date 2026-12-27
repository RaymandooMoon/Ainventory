// [UPM-CAL-02] The signed-out sample closet can log a wear entry and export it.
// The entry stays in the visitor's browser: no calendar write reaches the server.
import { expect, test } from '@playwright/test';

test.describe('[UPM-CAL-02] sample closet calendar export', () => {
  test('a sample visitor logs a wear entry, then the .ics and Google Calendar link carry its date', async ({
    page,
    context,
  }) => {
    const serverCalendarWrites: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/calendar') && req.method() !== 'GET') {
        serverCalendarWrites.push(`${req.method()} ${req.url()}`);
      }
    });
    // Never reach Google from CI: answer the popup with an empty page.
    await context.route('https://calendar.google.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html></html>' })
    );

    await page.goto('/?try=sample', { waitUntil: 'domcontentloaded' });
    await page.goto('/calendar', { waitUntil: 'domcontentloaded' });

    const todayCell = page.locator('[data-calendar-date].is-today').first();
    await expect(todayCell).toBeVisible({ timeout: 20000 });
    const todayIso = String(await todayCell.getAttribute('data-calendar-date'));
    await todayCell.click();

    const drawer = page.locator('[data-testid="calendar-slideover-backdrop"]');
    await expect(drawer).toBeVisible({ timeout: 10000 });
    // A new entry no longer picks clothes on the visitor's behalf: choose one when nothing is worn yet.
    if ((await drawer.locator('[data-calendar-studio-look-hint]').count()) === 0) {
      const firstPiece = drawer.locator('.cal-ed-garment-pick-tile').first();
      await expect(firstPiece).toBeVisible({ timeout: 10000 });
      await firstPiece.click();
    }
    await drawer.locator('.cal-ed-save-btn').click();
    // No "Access Denied" sheet for the sample visitor.
    await expect(page.getByText('권한이 없습니다.')).toHaveCount(0);

    // Saving closes the sheet; the export buttons live in the top bar for the selected date.
    await expect(drawer).toBeHidden({ timeout: 10000 });
    const googleLink = page.locator('[data-calendar-google-link="true"]').first();
    await expect(googleLink).toBeVisible({ timeout: 10000 });

    const popupPromise = page.waitForEvent('popup');
    await googleLink.click();
    const popup = await popupPromise;
    const googleUrl = new URL(popup.url());
    expect(googleUrl.hostname).toBe('calendar.google.com');
    expect(googleUrl.searchParams.get('action')).toBe('TEMPLATE');
    expect(googleUrl.searchParams.get('text') || '').not.toBe('');
    expect(googleUrl.searchParams.get('dates') || '').toContain(todayIso.replaceAll('-', ''));
    await popup.close();

    const downloadPromise = page.waitForEvent('download');
    await page.locator('[aria-label="캘린더 내보내기"], [aria-label="Export Calendar (.ics)"]').first().click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    let ics = '';
    for await (const chunk of stream) ics += chunk.toString();
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain(todayIso.replaceAll('-', ''));

    expect(serverCalendarWrites, 'sample entries stay in the browser').toEqual([]);
  });
});

for (const [path, mode] of [
  ['/stats', 'direct'],
  ['/app/stats', 'demo login'],
  ['/app/stats', 'local fallback'],
]) {
  test(`a fresh visitor follows the ${path} sample link once with ${mode}`, async ({ page }) => {
    if (mode === 'local fallback') {
      await page.route('**/api/auth/site-demo', (route) => route.fulfill({ status: 503 }));
    }
    await page.route('**/sample-origin', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<p>Start</p>' })
    );
    await page.goto('/sample-origin');
    await page.goto(`${path}?try=sample&lang=en&theme=dark`, { waitUntil: 'domcontentloaded' });

    await expect(page.locator('[data-stats-mindful-bento="true"]')).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(`${path}?lang=en&theme=dark`);
    await page.goBack();
    await expect(page).toHaveURL('/sample-origin');
  });
}
