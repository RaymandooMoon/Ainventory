import { expect, test, type Page } from '@playwright/test';

async function openMorning(page: Page, known: boolean) {
  await page.route('**/api/weather/recommendations**', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json?.weather) {
      Object.assign(
        json.weather,
        known
          ? {
              weatherUnavailable: false,
              fallbackUsed: false,
              cityName: '서울',
              condition: '구름 조금',
              currentTemp: 4,
              tempC: 4,
              tempMin: 1,
              tempMax: 7,
            }
          : { weatherUnavailable: true, fallbackUsed: true }
      );
    }
    await route.fulfill({ response, json });
  });
  // 날씨를 직접 다시 받는 경로는 막아, 못 읽은 상태가 그대로 남게 합니다.
  await page.route('**/api.open-meteo.com/**', (route) => route.abort());
  await page.route('**/air-quality-api.open-meteo.com/**', (route) => route.abort());
  await page.goto('/?try=sample');
  const capsule = page.locator('[data-atelier-weather-capsule="true"]');
  await expect(capsule).toBeVisible({ timeout: 30_000 });
  // 샘플 옷장에서는 아침 화면이 저절로 열리지 않습니다.
  await expect(page.locator('[data-morning-look-sheet="true"]')).toHaveCount(0);
  await capsule.click();
  await page.locator('[data-open-morning-look-btn="true"]').click();
  const sheet = page.locator('[data-morning-look-sheet="true"]');
  await expect(sheet).toBeVisible();
  return sheet;
}

const readLogs = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('ainventory_demo_calendar_v1') || '[]') as { item_ids: number[]; temp_c: number | null; status: string }[]);

test.describe('[UPM-STUDIO-06] Morning look', () => {
  test('[UPM-STUDIO-06] records the shown outfit once, undoes it, and shows it again on reopening', async ({ page }) => {
    const sheet = await openMorning(page, true);
    await expect(sheet).toContainText('4°');
    await sheet.getByRole('button', { name: '오늘 입었어요' }).click();
    await expect(sheet.locator('[data-morning-look-recorded="true"]')).toContainText('오늘 입은 옷으로 기록했어요');
    let logs = await readLogs(page);
    expect(logs).toHaveLength(1);
    expect(logs[0].status).toBe('worn');
    expect(logs[0].temp_c).toBe(4);
    await expect(sheet).toContainText(`${logs[0].item_ids.length}벌 기록됨`);

    await sheet.getByRole('button', { name: '되돌리기' }).click();
    await expect(sheet.getByRole('button', { name: '오늘 입었어요' })).toBeVisible();
    expect(await readLogs(page)).toHaveLength(0);

    await sheet.getByRole('button', { name: '오늘 입었어요' }).click();
    await expect(sheet.locator('[data-morning-look-recorded="true"]')).toBeVisible();
    await sheet.getByRole('button', { name: '닫기' }).click();
    await page.locator('[data-atelier-weather-capsule="true"]').click();
    await page.locator('[data-open-morning-look-btn="true"]').click();
    await expect(sheet).toContainText('오늘 기록이 있어요');
    await expect(sheet.getByRole('button', { name: '되돌리기' })).toHaveCount(0);
    logs = await readLogs(page);
    expect(logs).toHaveLength(1);
  });

  test('[UPM-STUDIO-06] shows and saves no temperature when the weather could not be read', async ({ page }) => {
    const sheet = await openMorning(page, false);
    await expect(sheet).toContainText('날씨를 읽지 못했어요');
    await expect(sheet).not.toContainText('°');
    await sheet.getByRole('button', { name: '오늘 입었어요' }).click();
    await expect(sheet.locator('[data-morning-look-recorded="true"]')).toBeVisible();
    const logs = await readLogs(page);
    expect(logs[0].temp_c).toBeNull();
  });
});
