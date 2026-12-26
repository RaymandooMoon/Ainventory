import { expect, test } from '@playwright/test';

/**
 * Prints how long a cold, signed-out start takes at phone speed (1.6 Mbit/s, 150 ms, CPU 4x slower).
 * No limit on the time: the numbers are compared between two builds of a pull request.
 */
test.use({ serviceWorkers: 'block' });

test('cold signed-out start at phone speed', async ({ browser }, testInfo) => {
  test.skip(process.env.START_MEASURE !== '1', 'Set START_MEASURE=1 to measure the cold start');
  test.setTimeout(240_000);
  const { baseURL, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = testInfo.project.use;
  const runs: Array<Record<string, number>> = [];
  for (let run = 0; run < 4; run += 1) {
    const context = await browser.newContext({
      baseURL,
      viewport,
      deviceScaleFactor,
      isMobile,
      hasTouch,
      userAgent,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    let bytes = 0;
    cdp.on('Network.loadingFinished', (event) => {
      bytes += event.encodedDataLength || 0;
    });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1000 * 1000) / 8,
      uploadThroughput: (0.75 * 1000 * 1000) / 8,
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const startMs = Date.now();
    await page.goto('/app', { waitUntil: 'commit' });
    await page.locator('#intro-get-started-btn').click({ trial: true, timeout: 50_000 });
    const clickableMs = Date.now() - startMs;
    const bytesAtClickable = Math.round(bytes);
    await page.waitForFunction(
      () => {
        const picture = Array.from(document.querySelectorAll('[data-brand-logo="true"] img')).find(
          (img) => img instanceof HTMLImageElement && img.getClientRects().length > 0 && img.naturalWidth > 0
        );
        return Boolean(picture);
      },
      undefined,
      { timeout: 50_000 }
    );
    const logoMs = Date.now() - startMs;
    const paints = await page.evaluate(() =>
      Object.fromEntries(performance.getEntriesByType('paint').map((p) => [p.name, Math.round(p.startTime)]))
    );
    await page.waitForTimeout(3000);
    runs.push({
      firstPaintMs: paints['first-paint'] ?? -1,
      fcpMs: paints['first-contentful-paint'] ?? -1,
      logoMs,
      clickableMs,
      kbAtClickable: Math.round(bytesAtClickable / 1024),
      kb3sLater: Math.round(bytes / 1024),
    });
    await context.close();
  }
  // The first run also warms the server up, so it stays out of the median.
  const measured = runs.slice(1);
  const median = Object.fromEntries(
    Object.keys(measured[0]).map((key) => [
      key,
      measured.map((r) => r[key]).sort((a, b) => a - b)[1],
    ])
  );
  console.log(`START ${testInfo.project.name} ${JSON.stringify({ median, runs })}`);
  expect(runs).toHaveLength(4);
});
