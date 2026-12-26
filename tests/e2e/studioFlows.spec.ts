import { expect, test, type Page, type Route } from '@playwright/test';
import { build } from 'vite';

let fixture: string;
test.beforeAll(async () => {
  const built = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      assetsInlineLimit: 0,
      rolldownOptions: {
        input: 'tests/fixtures/studioFlows.tsx',
        output: { format: 'iife', codeSplitting: false },
      },
    },
  });
  const result = Array.isArray(built) ? built[0] : built;
  const chunk = 'output' in result && result.output.find(item => item.type === 'chunk');
  if (!chunk) throw new Error('Expected a fixture bundle');
  fixture = chunk.code;
});

async function mount(page: Page, mode: string) {
  await page.route('**/fixture?*', route => route.fulfill({
    contentType: 'text/html', body: '<body></body>',
  }));
  await page.goto('http://localhost/fixture?' + mode);
  await page.addScriptTag({ content: fixture });
}

async function submitPickup(page: Page, preview: boolean) {
  const next = page.locator('.pickup-step-actions .btn-primary');
  const garment = page.locator('.pickup-garment-row');
  await garment.click();
  await expect(next).toBeDisabled();
  await garment.click();
  await next.click();
  await page.locator('#pickup-preferred-date').fill('2001-01-01');
  await expect(next).toBeDisabled();
  await page.getByText('Tomorrow', { exact: true }).click();
  await next.click();
  await expect(next).toBeDisabled();
  await page.locator('#pickup-consent-checkbox').check();
  await next.click();
  if (!preview) {
    await expect(next).toBeDisabled();
    await page.locator('#pickup-address-input').fill('Test Road 123');
    await expect(next).toBeDisabled();
    await page.locator('#pickup-phone-input').fill('010-0000-0000');
  }
  await next.click();
  await expect(page.getByText('Review your pickup request')).toBeVisible();
  await next.click();
}

test('preview validates all steps and handles submission and cancellation locally', async ({ page }) => {
  const calls: string[] = [];
  await page.route('**/pickup/**', route => {
    calls.push(route.request().url());
    return route.abort();
  });
  await mount(page, 'preview');
  await submitPickup(page, true);
  await page.locator('.pickup-cancel-btn').click();
  await expect(page).toHaveTitle('Cancelled the preview request.');
  expect(calls).toEqual([]);
});

for (const pending of ['POST', 'PATCH']) {
  test('closing live pickup aborts pending ' + pending, async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.fetch;
      window.fetch = (input, init) => {
        if (String(input).includes('/pickup/requests') && ['POST', 'PATCH'].includes(init?.method || '')) {
          init?.signal?.addEventListener('abort', () => { document.title = 'aborted ' + init.method; });
        }
        return original(input, init);
      };
    });
    const requests: object[] = [];
    const methods: string[] = [];
    await page.route('**/pickup/**', route => {
      const method = route.request().method();
      methods.push(method);
      if (method === pending && route.request().url().includes('/requests')) return;
      if (method === 'POST' && route.request().url().endsWith('/requests')) {
        requests.push({ id: 'req', partnerStatus: 'received', ...route.request().postDataJSON() });
      }
      return route.fulfill({ json: { requests, request: requests[0] } });
    });
    await mount(page, 'live');
    await submitPickup(page, false);
    if (pending === 'PATCH') await page.locator('.pickup-cancel-btn').click();
    await expect.poll(() => methods.filter(m => m === 'POST').length).toBe(2);
    await expect.poll(() => methods.at(-1)).toBe(pending);
    await page.keyboard.press('Escape');
    await expect(page).toHaveTitle('aborted ' + pending);
  });
}

for (const switchAccount of [false, true]) {
  test('refused draw changes nothing and tells only the original account, switch=' + switchAccount, async ({ page }) => {
    let hydrations = 0;
    await page.route('**/user/economy', route => {
      hydrations++;
      return route.fulfill({ json: {} });
    });
    let transaction: Route | undefined;
    await page.route('**/user/economy/tx', route => { transaction = route; });
    await mount(page, 'economy');
    await page.getByText('Draw').click();
    await expect.poll(() => Boolean(transaction)).toBe(true);
    // The result counts only after the server accepted it.
    await expect(page.locator('output')).toHaveText('1-free');
    if (switchAccount) await page.getByText('Switch account').click();
    await transaction!.fulfill({ status: 400, json: {} });
    if (switchAccount) {
      await expect.poll(() => hydrations).toBe(2);
      await expect(page.locator('output')).toHaveText('2-free');
      await expect(page).toHaveTitle('');
    } else {
      await expect(page.locator('output')).toHaveText('1-free');
      await expect(page).toHaveTitle(/nothing was used/);
    }
  });
}
