import { expect, test, type Page } from '@playwright/test';
import { CARBON_DOM_CONTRACT } from '../../src/contracts/carbonDesignContract.ts';

const START_BEFORE_MIDNIGHT_KST_ISO = '2026-12-31T14:59:30.000Z';
const MIDNIGHT_ROLLOVER_ADVANCE_MS = 60_000;
const GUEST_ECONOMY_STORAGE_KEY = 'ainventory_stage_economy_v1:guest';

async function mockStaticOpenMeteo(page: Page): Promise<void> {
  const days = ['2026-12-31', '2027-01-01', '2027-01-02'];
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        latitude: 37.5665,
        longitude: 126.978,
        timezone: 'Asia/Seoul',
        current: {
          temperature_2m: 2,
          relative_humidity_2m: 55,
          weather_code: 1,
          wind_speed_10m: 6,
          cloud_cover: 20,
          visibility: 20000,
          is_day: 0,
          precipitation: 0,
          direct_radiation: 0,
          diffuse_radiation: 0,
        },
        daily: {
          time: days,
          sunrise: days.map((day) => `${day}T07:47`),
          sunset: days.map((day) => `${day}T17:23`),
          weather_code: [1, 0, 1],
          temperature_2m_max: [4, 3, 5],
          temperature_2m_min: [-4, -5, -3],
          precipitation_probability_max: [10, 0, 10],
          wind_speed_10m_max: [8, 7, 9],
          shortwave_radiation_sum: [8, 9, 8],
        },
      }),
    })
  );
  await page.route('https://air-quality-api.open-meteo.com/v1/air-quality*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ current: { pm10: 25, pm2_5: 10, dust: 4 } }),
    })
  );
}

async function openSampleCalendar(page: Page): Promise<void> {
  await page.goto('/');
  const tabs = page.locator(`#${CARBON_DOM_CONTRACT.floatingTabBarId} button`);
  await expect(tabs).toHaveCount(4);
  await tabs.nth(2).click();
  await expect(page).toHaveURL(/\/calendar$/);
}

test.describe('Sample Calendar KST Midnight Rollover E2E', () => {
  test.beforeEach(async ({ page }) => {
    await mockStaticOpenMeteo(page);
  });

  test('preserves open drawer memo across KST midnight and moves selected date on close', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.clock.install({ time: new Date(START_BEFORE_MIDNIGHT_KST_ISO) });
    await openSampleCalendar(page);

    const prevTodayCell = page.locator('[data-calendar-date="2026-12-31"]');
    const nextTodayCell = page.locator('[data-calendar-date="2027-01-01"]');
    await expect(prevTodayCell).toHaveClass(/\bis-today\b/);

    await prevTodayCell.click();

    const drawerBackdrop = page.getByTestId('calendar-slideover-backdrop');
    const dateInput = page.locator('#calendar-date-input');
    const noteInput = page.locator('#calendar-note-input');
    const memoText = '연말 자정 넘김 메모 확인';

    await expect(drawerBackdrop).toBeVisible();
    await expect(dateInput).toHaveValue('2026-12-31');
    await noteInput.fill(memoText);
    await expect(noteInput).toHaveValue(memoText);

    await page.clock.fastForward(MIDNIGHT_ROLLOVER_ADVANCE_MS);

    await expect(nextTodayCell).toHaveClass(/\bis-today\b/);
    await expect(prevTodayCell).not.toHaveClass(/\bis-today\b/);
    await expect(drawerBackdrop).toBeVisible();
    await expect(dateInput).toHaveValue('2026-12-31');
    await expect(noteInput).toHaveValue(memoText);

    await page.getByRole('button', { name: /드로어 닫기|Close Drawer/ }).click();

    await expect(drawerBackdrop).toBeHidden();
    await expect(nextTodayCell).toHaveClass(/\bis-today\b/);
    await expect(nextTodayCell).toHaveClass(/\bis-selected\b/);
    expect(pageErrors).toEqual([]);
  });

  test('advances today across KST midnight without drawer open and re-enables attendance if shown', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.addInitScript((storageKey) => {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({
          ownerId: 'guest',
          iBalance: 10,
          attendanceDates: ['2026-12-31'],
          lastAttendanceDate: '2026-12-31',
          attendanceStreak: 1,
        })
      );
    }, GUEST_ECONOMY_STORAGE_KEY);

    await page.clock.install({ time: new Date(START_BEFORE_MIDNIGHT_KST_ISO) });
    await openSampleCalendar(page);

    const prevTodayCell = page.locator('[data-calendar-date="2026-12-31"]');
    const nextTodayCell = page.locator('[data-calendar-date="2027-01-01"]');
    const attendanceBtn = page.locator('[data-calendar-attendance-btn="true"]');

    await expect(prevTodayCell).toHaveClass(/\bis-today\b/);
    await expect(prevTodayCell).toHaveClass(/\bis-selected\b/);

    const hasAttendanceBtn = (await attendanceBtn.count()) > 0;
    if (hasAttendanceBtn) {
      await expect(attendanceBtn).toBeDisabled();
    }

    await page.clock.fastForward(MIDNIGHT_ROLLOVER_ADVANCE_MS);

    await expect(nextTodayCell).toHaveClass(/\bis-today\b/);
    await expect(nextTodayCell).toHaveClass(/\bis-selected\b/);
    await expect(prevTodayCell).not.toHaveClass(/\bis-today\b/);

    if (hasAttendanceBtn) {
      await expect(attendanceBtn).toBeEnabled();
    }
    expect(pageErrors).toEqual([]);
  });
});
