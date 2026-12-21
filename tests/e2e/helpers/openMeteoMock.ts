import type { Page } from '@playwright/test';

/**
 * CI runners share IPs, and Open-Meteo answers them with 429 often enough to break tests that
 * only need *a* forecast. Specs that don't test a specific weather case call this so the page
 * gets a fixed, valid forecast and air-quality reply instead of the live API.
 */
export function buildOpenMeteoForecast() {
  return {
    latitude: 37.5665,
    longitude: 126.978,
    timezone: 'Asia/Seoul',
    current: {
      temperature_2m: 12,
      relative_humidity_2m: 60,
      weather_code: 1,
      wind_speed_10m: 8,
      cloud_cover: 30,
      visibility: 20000,
      is_day: 1,
      precipitation: 0,
      direct_radiation: 220,
      diffuse_radiation: 60,
    },
    daily: {
      time: ['2026-12-05', '2026-12-06', '2026-12-07'],
      weather_code: [1, 2, 0],
      temperature_2m_max: [15, 14, 15],
      temperature_2m_min: [6, 6, 5],
      precipitation_probability_max: [10, 10, 0],
      wind_speed_10m_max: [10, 10, 8],
      sunrise: ['2026-12-05T07:30', '2026-12-06T07:31', '2026-12-07T07:32'],
      sunset: ['2026-12-05T17:15', '2026-12-06T17:15', '2026-12-07T17:15'],
      shortwave_radiation_sum: [10, 12, 14],
    },
  };
}

export async function mockOpenMeteo(page: Page): Promise<void> {
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(buildOpenMeteoForecast()) })
  );
  await page.route('https://air-quality-api.open-meteo.com/v1/air-quality*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ current: { pm10: 30, pm2_5: 12, dust: 5 } }),
    })
  );
}
