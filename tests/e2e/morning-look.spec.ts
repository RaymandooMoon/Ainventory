import { expect, test, type Page } from '@playwright/test';
import { loginAsLiveMember } from './helpers/liveAuth.ts';

async function openMorning(
  page: Page,
  known: boolean,
  getWeatherOverride?: () => Promise<Record<string, unknown>>
) {
  await page.route('**/api/weather/recommendations**', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json?.weather) {
      Object.assign(
        json.weather,
        getWeatherOverride
          ? await getWeatherOverride()
          : known
            ? {
                weatherUnavailable: false,
                fallbackUsed: false,
                cityName: '서울',
                condition: '구름 조금',
                currentTemp: 4,
                tempC: 4,
                tempMin: 1,
                tempMax: 7,
                // 서버는 서울 날짜와 시간대로 답하므로, 시험 기기의 것과 맞춥니다.
                date: await page.evaluate(() => new Date().toLocaleDateString('en-CA')),
                timezone: await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
              }
            : { weatherUnavailable: true, fallbackUsed: true }
      );
    }
    await route.fulfill({ response, json });
  });
  // 날씨를 직접 다시 받는 경로는 막아, 못 읽은 상태가 그대로 남게 합니다.
  await page.route('**/api.open-meteo.com/**', (route) => route.abort());
  await page.route('**/air-quality-api.open-meteo.com/**', (route) => route.abort());
  await page.goto('/outfits?try=sample');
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
  page.evaluate(() => JSON.parse(localStorage.getItem('ainventory_demo_calendar_v1') || '[]') as { item_ids: number[]; temp_c: number | null; weather_summary: string; status: string }[]);

test.describe('[UPM-STUDIO-06] Morning look', () => {
  test.setTimeout(90_000);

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

  test('[UPM-STUDIO-06] opens by itself once in the morning for a member, and the switch turns it off', async ({ page }) => {
    // 브라우저는 한국 시간으로 돕니다. 시험 컴퓨터의 시간대와 상관없이 한국 오전 7시 30분으로 둡니다.
    const koreanDay = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' });
    const morning = new Date(`${koreanDay}T07:30:00+09:00`);
    await page.clock.install({ time: morning });
    await loginAsLiveMember(page);
    // 다른 시험이 남긴 오늘 기록과 상관없이, 읽기는 빈 캘린더로 답합니다.
    await page.route('**/api/calendar?**', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: { logs: [] } }) : route.continue()
    );
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('morning_e2e_on')) {
        sessionStorage.setItem('morning_e2e_on', '1');
        localStorage.setItem('ainventory_morning_auto_open', 'on');
      }
    });
    await page.goto('/outfits');
    const sheet = page.locator('[data-morning-look-sheet="true"]');
    await expect(sheet).toBeVisible({ timeout: 30_000 });
    await sheet.getByLabel('아침마다 저절로 열기').uncheck();
    await sheet.getByRole('button', { name: '닫기' }).click();
    await expect(sheet).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('ainventory_morning_auto_open'))).toBe('off');
    expect(
      await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('ainventory_morning_shown_')))
    ).toBe(true);
  });

  test.describe('device day differs from place day', () => {
    test.use({ timezoneId: 'America/Los_Angeles' });

    test('[UPM-STUDIO-06] shows Seoul weather and omits it from the log when the device day differs', async ({ page }) => {
      const dayInfo = { seoulDate: '', deviceDate: '' };
      const sheet = await openMorning(page, true, async () => {
        const current = await page.evaluate(() => {
          const now = new Date();
          return {
            seoulDate: now.toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' }),
            deviceDate: now.toLocaleDateString('en-CA'),
          };
        });
        dayInfo.seoulDate = current.seoulDate;
        dayInfo.deviceDate = current.deviceDate;
        return {
          weatherUnavailable: false,
          fallbackUsed: false,
          isSimulated: false,
          scenarioKey: 'live',
          dayTarget: 'today',
          cityName: '서울',
          condition: '흐림',
          currentTemp: 1,
          tempC: 1,
          avgTemp: 1,
          tempMin: -2,
          tempMax: 4,
          date: current.seoulDate,
          timezone: 'Asia/Seoul',
        };
      });

      const [, seoulMonth, seoulDay] = dayInfo.seoulDate.split('-').map(Number);
      const seoulDateLabel = `${seoulMonth}월 ${seoulDay}일`;
      const daysDiffer = dayInfo.seoulDate !== dayInfo.deviceDate;

      await expect(page.locator('[data-atelier-weather-capsule="true"]')).toContainText('1°');
      await expect(sheet).toContainText('1°');
      await expect(sheet).not.toContainText('날씨를 읽지 못했어요');

      const note = sheet.locator('[data-morning-weather-day-note="true"]');
      if (daysDiffer) {
        await expect(note).toBeVisible();
        await expect(note).toContainText(
          `그곳은 지금 ${seoulDateLabel}이에요. 기온은 오늘 기록에 적지 않아요.`
        );
      } else {
        await expect(note).toHaveCount(0);
      }

      await sheet.getByRole('button', { name: '오늘 입었어요' }).click();
      const recorded = sheet.locator('[data-morning-look-recorded="true"]');
      await expect(recorded).toBeVisible();
      const logs = await readLogs(page);
      expect(logs).toHaveLength(1);
      if (daysDiffer) {
        await expect(recorded).not.toContainText('°');
        expect(logs[0].temp_c).toBeNull();
        expect(logs[0].weather_summary).toBe('');
      } else {
        await expect(recorded).toContainText('1°');
        expect(logs[0].temp_c).toBe(1);
        expect(logs[0].weather_summary).toBe('흐림');
      }
    });
  });
});
