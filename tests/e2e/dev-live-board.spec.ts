// [UPM-OPS-06] /dev live development board: closed without a sign-in, real numbers with their measured time after it
import { expect, test, type Page } from '@playwright/test';

const BOARD_URL = '**/api/office-platform/v1/tenants/invtry-hq/dev-board*';
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function board() {
  return {
    ok: true,
    generatedAtIso: ago(0),
    github: {
      auth: 'token',
      refreshSeconds: 45,
      repos: [
        {
          id: 'invtry', repo: 'o/r', labelKo: 'iNVTRY', status: 'ok', reason: null, stale: false, measuredAtIso: ago(0),
          openPrs: [
            { number: 143, title: '홈페이지 정리: 팝업, 화면 설정, 언어 기억, 모바일 겹침, 로고 용량', url: 'https://github.com/o/r/pull/143', draft: false, updatedAtIso: ago(6), checks: { state: 'running', failed: [], atIso: ago(1) } },
            { number: 145, title: '스토어 S1: Apple 키 Cloud Run 자동 연결', url: 'https://github.com/o/r/pull/145', draft: false, updatedAtIso: ago(9), checks: { state: 'failed', failed: ['CI Verify'], atIso: ago(2) } },
          ],
          merged: [
            { number: 144, title: '홈페이지 얼굴 사진 안내, 기능 상태, 예시 숫자 바로잡기', url: 'https://github.com/o/r/pull/144', mergedAtIso: ago(12), deploy: [{ target: 'web', labelKo: '웹', state: 'waiting' }, { target: 'api', labelKo: '서버', state: 'not_needed' }] },
            { number: 142, title: '이메일 인증 코드 해시 저장', url: 'https://github.com/o/r/pull/142', mergedAtIso: ago(40), deploy: [{ target: 'web', labelKo: '웹', state: 'live' }, { target: 'api', labelKo: '서버', state: 'live' }] },
          ],
          mergedReason: null,
          production: [
            { target: 'web', labelKo: '웹', ok: true, reason: null, sha: '7c75f76cdf28', title: '이메일 인증 코드 해시 저장 (#142)', deployedAtIso: ago(20) },
            { target: 'api', labelKo: '서버', ok: true, reason: null, sha: '7c75f76cdf28', title: '이메일 인증 코드 해시 저장 (#142)', deployedAtIso: ago(18) },
          ],
          mainChecks: { state: 'running', failed: [], atIso: ago(1) },
          failures: [{ name: 'CI Verify', where: 'PR #145', url: 'https://github.com/o/r/pull/145', failedAtIso: ago(2), retrying: false }],
          failuresReason: null,
          failuresSinceIso: ago(200),
        },
        { id: 'chemi', repo: 'o/c', labelKo: '케미', status: 'error', reason: 'NO_ACCESS', stale: false, measuredAtIso: ago(0) },
      ],
    },
    approvals: { measuredAtIso: ago(0), count: 1, items: [{ id: 'a1', title: '테스트 결재', createdAtIso: ago(60) }] },
    claude: {
      status: 'ok',
      writtenAtIso: ago(4),
      tasks: [
        { title: '스토어 출시 준비', project: 'iNVTRY', state: 'needs_you', step: '', needs: 'Apple 키 넣기', updatedAtIso: ago(4) },
        { title: '날씨 효과 새로 그리기', project: 'HQ', state: 'working', step: '황사 표현을 다시 그리는 중', needs: '', updatedAtIso: ago(4) },
      ],
      engines: [{ name: 'Gemini', fiveHourLeftPct: 100, weeklyLeftPct: null, measuredAtIso: ago(70) }],
    },
  };
}

async function openDev(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto('/dev', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('dev-board-strip')).toBeVisible();
}

test('[UPM-OPS-06] without a sign-in the board shows only the sign-in line', async ({ page }) => {
  await page.route(BOARD_URL, (route) => route.fulfill({ status: 401, json: { ok: false } }));
  await page.route('**/api/dev-hq/state', route => route.fulfill({ status: 401, json: {} }));
  await openDev(page, 1440, 900);
  await expect(page.getByTestId('dev-board-locked')).toBeVisible();
  await expect(page.getByTestId('slice-slash-command-bar').getByText('로그인한 운영자만 쓸 수 있어요')).toBeVisible();
  await expect(page.getByTestId('slice-toggle-roam')).toHaveText('캐릭터 자동 움직임');
  await expect(page.getByTestId('slice-mode-toggle')).toContainText('연출 시험 조작');
  await expect(page.getByTestId('dev-board-counts')).toHaveCount(0);
  await page.getByTestId('slice-toggle-monitor').click();
  await expect(page.getByTestId('dev-board-panel')).toContainText('의장 로그인');
  await expect(page.getByTestId('dev-board-panel').locator('table')).toHaveCount(0);
});

test('[UPM-OPS-06] a refused sign-in says why, on a phone', async ({ page }) => {
  let refusal: object = { reason: 'NOT_CHAIRMAN_ACCOUNT', account: 'so***@mail.test' };
  await page.route(BOARD_URL, (route) => route.fulfill({ status: 403, json: { ok: false, ...refusal } }));
  await page.setViewportSize({ width: 393, height: 852 });
  const locked = page.getByTestId('dev-board-locked');

  await page.goto('/dev?auth_result=google_ok', { waitUntil: 'domcontentloaded' });
  await expect(locked).toContainText('so***@mail.test 계정으로 로그인했어요');
  await expect(locked.getByRole('link', { name: '다른 계정으로 로그인' })).toHaveAttribute('href', /google\/start\?returnTo=%2Fdev/);
  await expect(page).not.toHaveURL(/auth_result/);
  const box = await page.getByTestId('dev-board-strip').boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(393);

  refusal = { reason: 'NOT_SIGNED_IN', account: null };
  await page.goto('/dev?auth_result=google_ok', { waitUntil: 'domcontentloaded' });
  await expect(locked).toContainText('로그인 상태를 확인하지 못했어요');
});

for (const [name, width, height] of [['desktop', 1440, 900], ['phone', 393, 852]] as const) {
  test(`[UPM-OPS-06] signed in, the board shows the measured state and unread parts say why (${name})`, async ({ page }) => {
    await page.route(BOARD_URL, (route) => route.fulfill({ json: board() }));
    await page.route('**/api/dev-hq/state', route => route.fulfill({ json: { chairmanAuthenticated: true } }));
    await openDev(page, width, height);
    await expect(page.getByTestId('slice-slash-command-bar')).not.toContainText('로그인한 운영자만 쓸 수 있어요');
    if (name === 'phone') await page.getByTestId('dev-board-strip').getByRole('button', { name: '개발 현황판' }).click();
    await expect(page.getByTestId('dev-board-counts')).toHaveText(
      // 숫자마다 어디서 온 값인지(AI가 보고 / 실제 측정)가 붙어야 합니다.
      /^AI가 보고[^측]*작업 중1AI가 보고.*내 확인2실제 측정.*열린 PR2건 이상실제 측정.*실패한 검사1$/
    );
    await expect(page.getByTestId('dev-board-partial')).toContainText('케미');

    await page.getByTestId('dev-board-open').click();
    const panel = page.getByTestId('dev-board-panel');
    await expect(panel).toContainText('Apple 키 넣기');
    await expect(panel.getByTestId('dev-board-merged-invtry')).toContainText('웹 배포 대기');
    await expect(panel.getByTestId('dev-board-merged-invtry')).toContainText('라이브');
    await expect(panel.getByTestId('dev-board-unreadable-chemi')).toContainText('권한이 없어요');
    await expect(panel.getByTestId('dev-board-engines')).toContainText('읽지 못함');
    const drawer = page.getByTestId('slice-project-monitor-drawer');
    expect(await drawer.evaluate((el) => el.scrollWidth - el.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1);
  });
}
