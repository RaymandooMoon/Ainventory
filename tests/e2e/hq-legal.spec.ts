// [UPM-HQ-05] Mooncrew privacy policy and terms are reachable from /connect (decision D12)
import { expect, test } from '@playwright/test';

test.describe('[UPM-HQ-05] HQ legal pages', () => {
  test('[UPM-HQ-05] /connect links to the privacy policy, which switches language', async ({ page }) => {
    await page.goto('/hq/');
    await page.getByTestId('hq-connect-privacy').click();
    const privacy = page.getByTestId('hq-legal-privacy');
    await expect(privacy).toBeVisible();
    await expect(privacy.getByRole('heading', { level: 1 })).toContainText('Mooncrew');
    await expect(privacy).not.toContainText('{{');

    await page.goto('/hq/?view=terms&lang=ko');
    await expect(page.getByTestId('hq-legal-terms').getByRole('heading', { level: 1 })).toHaveText('Mooncrew 이용약관 (베타)');
  });
});

for (const lang of ['ko', 'en'] as const) {
  test(`[UPM-HQ-05] /hq/ separates the policy and admin key dates (${lang})`, async ({ page }) => {
    const ko = lang === 'ko';
    const policy = ko ? '2027년 1월 4일' : '4 January 2027';
    const keyDate = ko ? '2027년 1월 27일' : '27 January 2027';
    const termsDate = ko ? '2027년 2월 2일' : '2 February 2027';
    const notice = page.getByTestId('hq-policy-notice');
    const retention = page.getByTestId('hq-retention-notice');
    await page.route('**/api/hq/v1/me', route => route.fulfill({ status: 401, json: {} }));
    await page.clock.setFixedTime(new Date('2027-01-03T14:59:59.999Z'));
    await page.goto(`/hq/?lang=${lang}`);
    await expect(notice).toContainText(policy);
    await expect(notice).toContainText(keyDate);
    await expect(retention).toContainText(termsDate);
    await expect(retention).toContainText(ko ? 'AI별 지난 일 기록은 90일 보관합니다.' : 'past work logs for 90 days.');
    await notice.locator('a[href*="view=terms"]').click();
    await expect(page.getByTestId('hq-legal-version')).toContainText(policy);
    await expect(page.getByTestId('hq-legal-terms')).toContainText('GitHub');
    await expect(page.getByTestId('hq-legal-following')).toContainText(keyDate);
    await page.getByTestId('hq-legal-following').getByRole('link').click();
    await expect(page.getByTestId('hq-legal-version')).toContainText(keyDate);
    await expect(page.getByTestId('hq-legal-following')).toContainText(termsDate);
    await expect(page.getByTestId('hq-legal-terms')).toContainText(ko ? 'Google 계정으로 가입합니다.' : 'You sign up with a Google account.');
    await expect(page.getByTestId('hq-legal-terms')).not.toContainText('GitHub');

    await page.clock.setFixedTime(new Date('2027-01-03T15:00:00Z'));
    await page.goto(`/hq/?lang=${lang}`);
    await expect(notice).toContainText(keyDate);
    await expect(notice).not.toContainText(policy);
    await notice.locator('a[href*="view=privacy"]').click();
    await expect(page.getByTestId('hq-legal-version')).toContainText(keyDate);
    await expect(page.getByTestId('hq-legal-privacy')).toContainText(ko ? '계정과 키를 잇는 기록이 없어' : 'we keep no lasting record of who added it');
    await page.goto(`/hq/?view=privacy&lang=${lang}`);
    await expect(page.getByTestId('hq-legal-privacy')).toContainText(ko ? `시행일: ${policy}` : `Effective date: ${policy}`);
    await expect(page.getByTestId('hq-legal-version')).toHaveCount(0);
    await expect(page.getByTestId('hq-legal-following')).toContainText(keyDate);
    await page.goto(`/hq/?lang=${lang}&signup=age`);
    await expect(page.getByTestId('hq-connect-confirm-age')).toContainText('14');
    await page.locator('a[href*="view=terms"][href*="version="]').first().click();
    await expect(page.getByTestId('hq-legal-terms')).toContainText(ko ? `시행일: ${policy}` : `Effective date: ${policy}`);

    await page.clock.setFixedTime(new Date('2027-01-26T15:00:00Z'));
    await page.goto(`/hq/?lang=${lang}`);
    await expect(page.getByTestId('hq-connect-page')).toBeVisible();
    await expect(notice).toHaveCount(0);
    await page.goto(`/hq/?view=terms&lang=${lang}&version=2027-01-04`);
    await expect(page.getByTestId('hq-legal-terms')).toContainText(ko ? `시행일: ${keyDate}` : `Effective date: ${keyDate}`);
    await expect(page.getByTestId('hq-legal-version')).toHaveCount(0);
    await page.goto(`/hq/?lang=${lang}`);
    await retention.getByRole('link').click();
    await expect(page.getByTestId('hq-legal-version')).toContainText(termsDate);
    await expect(page.getByTestId('hq-legal-terms')).toContainText(ko ? 'AI별 지난 일 기록은 90일 보관합니다.' : 'past work logs for 90 days.');

    await page.clock.setFixedTime(new Date('2027-02-01T15:00:00Z'));
    await page.goto(`/hq/?lang=${lang}`);
    await expect(page.getByTestId('hq-connect-page')).toBeVisible();
    await expect(retention).toHaveCount(0);
    await page.goto(`/hq/?view=terms&lang=${lang}&version=2027-01-27`);
    await expect(page.getByTestId('hq-legal-terms')).toContainText(ko ? `시행일: ${termsDate}` : `Effective date: ${termsDate}`);
    await expect(page.locator('.hq-legal-note a')).toHaveCount(0);
  });
}

test('[UPM-HQ-05] an open account page offers existing-key confirmation at midnight KST on 27 January', async ({ page }) => {
  const user = { id: 'owner', provider: 'google', displayName: 'Test owner' };
  const office = { id: 'office', role: 'owner', name: 'Test office' };
  const key = { id: 'key', provider: 'openai', maskedPrefix: '…', ageConfirmed: false };
  const answers: unknown[] = [];
  await page.route('**/api/hq/v1/**', route => {
    const req = route.request();
    if (req.url().endsWith('/account/summary')) return route.fulfill({ json: { user } });
    if (req.url().endsWith('/me')) return route.fulfill({ json: { user, workspaces: [office] } });
    if (req.url().endsWith('/connectors')) return route.fulfill({ json: { connectors: [key] } });
    if (req.url().endsWith('/connectors/key/confirm-age')) {
      answers.push(req.postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.clock.install({ time: new Date('2027-01-26T14:59:00Z') });
  await page.goto('/hq/?view=account&lang=en');
  await expect(page.getByTestId('hq-account-who')).toBeVisible();
  await page.clock.pauseAt(new Date('2027-01-26T14:59:59.999Z'));
  const confirm = page.getByRole('checkbox', { name: 'I am 16 or older' });
  await expect(confirm).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(confirm).toBeVisible();
  await page.clock.resume();
  await confirm.click();
  await expect(confirm).toHaveCount(0);
  expect(answers).toEqual([{ age16Confirmed: true }]);
});

test('[UPM-HQ-05] an open terms page switches on visibilitychange after the policy date', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-03T14:00:00Z'));
  await page.goto('/hq/?view=terms&lang=en');
  await expect(page.getByTestId('hq-legal-following')).toContainText('changes on 4 January 2027');
  await expect(page.getByTestId('hq-legal-terms')).not.toContainText('27 January 2027');

  await page.clock.setFixedTime(new Date('2027-01-03T15:00:01Z'));
  await expect(page.getByTestId('hq-legal-following')).toContainText('changes on 4 January 2027');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByTestId('hq-legal-following')).toContainText('changes on 27 January 2027');
  await expect(page.getByTestId('hq-legal-terms')).toContainText('Effective date: 4 January 2027');
});
